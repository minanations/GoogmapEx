import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function getMapsApiKey(): string {
  return (
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    ''
  );
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Mint ephemeral auth token for Genie 4 (models/genie-4) Live Interactions WebRTC
  app.post('/api/genie/session', async (_req, res) => {
    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      res.status(400).json({
        error: 'GEMINI_API_KEY is not configured in server secrets.',
        requiresPaidKey: true,
      });
      return;
    }

    try {
      const serverAi = new GoogleGenAI({
        apiKey: geminiKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });

      const interaction = await serverAi.interactions.create({
        model: 'models/genie-4',
        api_version: 'v1beta',
      });

      const tokenResp = await serverAi.interactions.authTokens.create(
        interaction.id,
        { api_version: 'v1beta' },
      );

      res.json({
        interactionId: interaction.id,
        authToken: tokenResp.auth_token,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to create Genie 4 session.';
      const lower = message.toLowerCase();
      const status =
        lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')
          ? 429
          : lower.includes('403') || lower.includes('permission') || lower.includes('paid')
            ? 403
            : 500;

      res.status(status).json({
        error: message,
        requiresPaidKey: status === 403 || status === 429,
      });
    }
  });

  // Server-side proxy for Maps Static API satellite imagery (avoids WebGL CORS tainting & supplies <45KB JPEG seed)
  app.get('/api/maps/satellite', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const zoom = Math.min(21, Math.max(10, Number(req.query.zoom) || 19));
    const maptype =
      req.query.maptype === 'hybrid' || req.query.maptype === 'terrain'
        ? String(req.query.maptype)
        : 'satellite';

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    const mapsKey = getMapsApiKey();
    if (!mapsKey) {
      res.status(503).json({ error: 'Google Maps API key is not configured.' });
      return;
    }

    try {
      const size = req.query.format === 'genie' ? '640x360' : '640x640';
      const scale = req.query.format === 'genie' ? '1' : '2';
      const params = new URLSearchParams({
        center: `${lat.toFixed(6)},${lng.toFixed(6)}`,
        zoom: String(Math.round(zoom)),
        size,
        scale,
        maptype,
        format: 'jpg',
        key: mapsKey,
        solution_id: 'gmp_mcp_codeassist_v1_aistudio',
      });

      const refererHeader = req.get('referer') || process.env.APP_URL || '';
      const upstream = await fetch(
        `https://maps.googleapis.com/maps/api/staticmap?${params.toString()}`,
        refererHeader ? { headers: { Referer: refererHeader } } : undefined,
      );

      if (upstream.status === 429) {
        res.status(429).json({
          error: 'Google Maps Static API quota exceeded.',
          status: 'RESOURCE_EXHAUSTED',
        });
        return;
      }

      if (!upstream.ok) {
        const errBody = await upstream.text().catch(() => '');
        res.status(upstream.status).json({
          error: `Maps Static API returned ${upstream.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`,
        });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      const arrayBuf = await upstream.arrayBuffer();
      const buf = Buffer.from(arrayBuf);

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(buf);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch satellite imagery.',
      });
    }
  });

  type OverpassWay = {
    id?: number;
    tags?: Record<string, string>;
    geometry?: Array<{ lat: number; lon: number }>;
  };

  const roadSvgCache = new Map<string, string>();
  const roadRegionCache = new Map<string, OverpassWay[]>();
  const inFlightRegions = new Map<string, Promise<OverpassWay[]>>();
  const elevationCache = new Map<string, { gridSize: number; spanDeg: number; elevations: number[] }>();
  const geocodeCache = new Map<string, Array<{ name: string; region: string; lat: number; lng: number }>>();
  const binaryTileCache = new Map<string, { buf: Buffer; contentType: string }>();
  let staticApiForbidden = false;
  let overpassBackoffUntil = 0;

  async function fetchBinarySlippyTile(
    source: 'esri' | 'osm',
    z: number,
    x: number,
    y: number,
  ): Promise<{ buf: Buffer; contentType: string } | null> {
    const key = `${source}/${z}/${x}/${y}`;
    const cached = binaryTileCache.get(key);
    if (cached) return cached;

    const url =
      source === 'esri'
        ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`
        : `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'HydroFlow3D/1.0 (https://hydroflow.app)' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) return null;
      const contentType =
        resp.headers.get('content-type') ||
        (source === 'esri' ? 'image/jpeg' : 'image/png');
      const buf = Buffer.from(await resp.arrayBuffer());
      if (binaryTileCache.size > 240) {
        const oldest = binaryTileCache.keys().next().value;
        if (oldest) binaryTileCache.delete(oldest);
      }
      const entry = { buf, contentType };
      binaryTileCache.set(key, entry);
      return entry;
    } catch {
      return null;
    }
  }

  // Binary proxy for Mercator satellite (ESRI World Imagery) and OSM street tiles
  app.get('/api/maps/tile', async (req, res) => {
    const source = req.query.source === 'esri' ? 'esri' : 'osm';
    const z = Math.min(20, Math.max(10, Math.round(Number(req.query.z) || 19)));
    const x = Math.round(Number(req.query.x));
    const y = Math.round(Number(req.query.y));

    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) {
      res.status(400).json({ error: 'Valid x, y, z tile coordinates are required.' });
      return;
    }

    const tile = await fetchBinarySlippyTile(source, z, x, y);
    if (!tile) {
      res.status(502).json({ error: 'Upstream map tile unavailable.' });
      return;
    }

    res.setHeader('Content-Type', tile.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(tile.buf);
  });

  async function renderSlippyRoadFallbackSvg(
    lat: number,
    lng: number,
    zoom: number,
  ): Promise<string> {
    const oz = Math.min(19, Math.max(12, zoom));
    const worldTiles = Math.pow(2, oz);
    const cxFloat = ((lng + 180) / 360) * worldTiles;
    const latRad = (lat * Math.PI) / 180;
    const cyFloat =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
      worldTiles;

    const spanTiles = (640 / 256) * Math.pow(2, oz - zoom);
    const leftF = cxFloat - spanTiles * 0.5;
    const topF = cyFloat - spanTiles * 0.5;
    const minTx = Math.floor(leftF);
    const maxTx = Math.floor(cxFloat + spanTiles * 0.5);
    const minTy = Math.floor(topF);
    const maxTy = Math.floor(cyFloat + spanTiles * 0.5);

    const tileCoords: Array<{ tx: number; ty: number }> = [];
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const wrappedTx = ((tx % worldTiles) + worldTiles) % worldTiles;
        if (ty >= 0 && ty < worldTiles) {
          tileCoords.push({ tx: wrappedTx, ty });
        }
      }
    }

    const tileSizeSvg = 256 / spanTiles;
    const results = await Promise.all(
      tileCoords.map(async ({ tx, ty }) => {
        const tile = await fetchBinarySlippyTile('osm', oz, tx, ty);
        return { tx, ty, b64: tile ? tile.buf.toString('base64') : null };
      }),
    );

    const images: string[] = [];
    let idx = 0;
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        if (ty < 0 || ty >= worldTiles) continue;
        const item = results[idx++];
        if (!item?.b64) continue;
        const sx = ((tx - leftF) / spanTiles) * 256;
        const sy = ((ty - topF) / spanTiles) * 256;
        images.push(
          `<image x="${sx.toFixed(2)}" y="${sy.toFixed(2)}" width="${(tileSizeSvg + 0.6).toFixed(2)}" height="${(tileSizeSvg + 0.6).toFixed(2)}" href="data:image/png;base64,${item.b64}"/>`,
        );
      }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="#2b5e30"/>${images.join('')}</svg>`;
  }

  async function fetchOsm06Region(
    s: string,
    w: string,
    n: string,
    e: string,
  ): Promise<OverpassWay[] | null> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7500);
      const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w},${s},${e},${n}`;
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'HydroFlow3D/1.0 (https://hydroflow.app)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) return null;

      type Osm06Element = {
        type: 'node' | 'way' | 'relation';
        id: number;
        lat?: number;
        lon?: number;
        nodes?: number[];
        tags?: Record<string, string>;
      };
      const json = (await resp.json()) as { elements?: Osm06Element[] };
      if (!Array.isArray(json.elements)) return null;

      const nodeCoords = new Map<number, { lat: number; lon: number }>();
      const ways: OverpassWay[] = [];

      for (const el of json.elements) {
        if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
          nodeCoords.set(el.id, { lat: el.lat, lon: el.lon });
          if (el.tags?.natural === 'tree') {
            ways.push({
              id: el.id,
              tags: el.tags,
              geometry: [{ lat: el.lat, lon: el.lon }],
            });
          }
        }
      }

      for (const el of json.elements) {
        if (el.type !== 'way' || !el.tags || !Array.isArray(el.nodes)) continue;
        const isRoadOrBld = Boolean(
          el.tags.highway || el.tags.building || el.tags['building:part'],
        );
        const isFoliage = Boolean(
          el.tags.natural === 'wood' ||
            el.tags.natural === 'tree_row' ||
            el.tags.natural === 'scrub' ||
            el.tags.landuse === 'forest' ||
            el.tags.landuse === 'orchard' ||
            el.tags.leisure === 'park',
        );
        if (!isRoadOrBld && !isFoliage) continue;
        const geometry: Array<{ lat: number; lon: number }> = [];
        for (const nid of el.nodes) {
          const pt = nodeCoords.get(nid);
          if (pt) geometry.push(pt);
        }
        if (geometry.length >= 2) {
          ways.push({
            id: el.id,
            tags: el.tags,
            geometry,
          });
        }
      }
      return ways;
    } catch {
      return null;
    }
  }

  async function fetchRegionalRoads(
    lat: number,
    lng: number,
    zoom: number,
  ): Promise<OverpassWay[]> {
    const isWide = zoom < 18;
    const step = isWide ? 0.006 : 0.0022;
    const halfDeg = isWide ? 0.0055 : 0.0024;
    const cLat = Math.round(lat / step) * step;
    const cLng = Math.round(lng / step) * step;
    const regionKey = `${isWide ? 'w' : 'd'}:${cLat.toFixed(4)},${cLng.toFixed(4)}`;

    const cached = roadRegionCache.get(regionKey);
    if (cached) return cached;

    const existingPromise = inFlightRegions.get(regionKey);
    if (existingPromise) return existingPromise;

    const s = (cLat - halfDeg).toFixed(6);
    const n = (cLat + halfDeg).toFixed(6);
    const w = (cLng - halfDeg).toFixed(6);
    const e = (cLng + halfDeg).toFixed(6);

    const promise = (async (): Promise<OverpassWay[]> => {
      // Primary: OpenStreetMap 0.6 map.json API (fast, authoritative, avoids Overpass 502 queues)
      const osmWays = await fetchOsm06Region(s, w, n, e);
      if (osmWays !== null) {
        if (roadRegionCache.size > 48) {
          const oldest = roadRegionCache.keys().next().value;
          if (oldest) roadRegionCache.delete(oldest);
        }
        roadRegionCache.set(regionKey, osmWays);
        return osmWays;
      }

      if (Date.now() < overpassBackoffUntil) {
        return [];
      }

      // Secondary fallback: Overpass mirrors for ultra-dense or wide bounding boxes
      const query = `[out:json][timeout:8];(way["highway"](${s},${w},${n},${e});way["building"](${s},${w},${n},${e});node["natural"="tree"](${s},${w},${n},${e});way["natural"~"wood|tree_row"](${s},${w},${n},${e});way["landuse"="forest"](${s},${w},${n},${e});way["leisure"="park"](${s},${w},${n},${e}););out geom;`;
      const endpoints = [
        'https://overpass-api.de/api/interpreter',
        'https://overpass.private.coffee/api/interpreter',
        'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
      ];

      for (const endpoint of endpoints) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 7500);
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'User-Agent': 'HydroFlow3D/1.0',
              Accept: 'application/json',
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: `data=${encodeURIComponent(query)}`,
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!resp.ok) continue;
          const text = await resp.text();
          if (!text.trim().startsWith('{')) continue;
          const json = JSON.parse(text) as { elements?: OverpassWay[] };
          if (Array.isArray(json.elements)) {
            if (roadRegionCache.size > 48) {
              const oldest = roadRegionCache.keys().next().value;
              if (oldest) roadRegionCache.delete(oldest);
            }
            roadRegionCache.set(regionKey, json.elements);
            return json.elements;
          }
        } catch {
          // Try next Overpass mirror
        }
      }
      overpassBackoffUntil = Date.now() + 8000;
      return [];
    })().finally(() => {
      inFlightRegions.delete(regionKey);
    });

    inFlightRegions.set(regionKey, promise);
    return promise;
  }

  // JSON endpoint for direct client-side canvas road-channel rasterization
  app.get('/api/maps/road-vectors', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const zoom = Math.min(21, Math.max(10, Number(req.query.zoom) || 19));

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const tileMeters = (640 * 156543.03392 * cosLat) / Math.pow(2, zoom);
    const halfMeters = tileMeters * 0.5;
    const dLatHalf = halfMeters / 111320;
    const dLngHalf = halfMeters / (111320 * cosLat);
    const south = lat - dLatHalf;
    const north = lat + dLatHalf;
    const west = lng - dLngHalf;
    const east = lng + dLngHalf;
    const padLat = dLatHalf * 0.35;
    const padLng = dLngHalf * 0.35;

    const elements = await fetchRegionalRoads(lat, lng, zoom);
    const ways: Array<{ highway: string; points: Array<{ lat: number; lon: number }> }> = [];

    for (const el of elements) {
      if (!el.tags?.highway || !el.geometry || el.geometry.length < 2) continue;
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLon = Infinity;
      let maxLon = -Infinity;
      for (let i = 0; i < el.geometry.length; i++) {
        const pt = el.geometry[i];
        if (pt.lat < minLat) minLat = pt.lat;
        if (pt.lat > maxLat) maxLat = pt.lat;
        if (pt.lon < minLon) minLon = pt.lon;
        if (pt.lon > maxLon) maxLon = pt.lon;
      }
      if (
        maxLat < south - padLat ||
        minLat > north + padLat ||
        maxLon < west - padLng ||
        minLon > east + padLng
      ) {
        continue;
      }
      ways.push({
        highway: el.tags.highway || 'residential',
        points: el.geometry,
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ tileMeters, south, north, west, east, ways });
  });

  function estimateBuildingHeightMeters(tags: Record<string, string> | undefined): number {
    if (!tags) return 8.0;
    const rawHeight = tags.height || tags['building:height'];
    if (rawHeight) {
      const parsed = parseFloat(rawHeight);
      if (Number.isFinite(parsed) && parsed > 1) {
        return Math.min(220, Math.max(2.5, rawHeight.includes('ft') ? parsed * 0.3048 : parsed));
      }
    }
    const rawLevels = tags['building:levels'];
    if (rawLevels) {
      const levels = parseFloat(rawLevels);
      if (Number.isFinite(levels) && levels >= 1) {
        return Math.min(220, Math.max(3.2, levels * 3.4));
      }
    }
    const kind = (tags.building || '').toLowerCase();
    if (['apartments', 'office', 'commercial', 'hotel', 'hospital', 'university'].includes(kind)) {
      return 18.5;
    }
    if (['industrial', 'warehouse', 'retail', 'supermarket', 'school'].includes(kind)) {
      return 11.5;
    }
    if (['house', 'detached', 'residential', 'bungalow', 'cabin', 'shed', 'garage'].includes(kind)) {
      return 7.0;
    }
    return 10.5;
  }

  // JSON endpoint returning 3D building footprint polygons + heights for a tile
  app.get('/api/maps/buildings', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const zoom = Math.min(21, Math.max(10, Number(req.query.zoom) || 19));

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const tileMeters = (640 * 156543.03392 * cosLat) / Math.pow(2, zoom);
    const halfMeters = tileMeters * 0.5;
    const dLatHalf = halfMeters / 111320;
    const dLngHalf = halfMeters / (111320 * cosLat);
    const south = lat - dLatHalf;
    const north = lat + dLatHalf;
    const west = lng - dLngHalf;
    const east = lng + dLngHalf;

    const elements = await fetchRegionalRoads(lat, lng, zoom);
    const buildings: Array<{
      id: number;
      height: number;
      category: string;
      points: Array<{ lat: number; lon: number }>;
    }> = [];

    for (let idx = 0; idx < elements.length; idx++) {
      const el = elements[idx];
      const buildingKind = el.tags?.building || el.tags?.['building:part'];
      if (!buildingKind || !el.geometry || el.geometry.length < 3) continue;

      let sumLat = 0;
      let sumLon = 0;
      for (let i = 0; i < el.geometry.length; i++) {
        sumLat += el.geometry[i].lat;
        sumLon += el.geometry[i].lon;
      }
      const cLat = sumLat / el.geometry.length;
      const cLon = sumLon / el.geometry.length;

      // Assign each building strictly to the tile holding its centroid so adjacent tiles never overlap
      if (cLat < south || cLat >= north || cLon < west || cLon >= east) {
        continue;
      }

      buildings.push({
        id: el.id ?? idx,
        height: estimateBuildingHeightMeters(el.tags),
        category: buildingKind || 'yes',
        points: el.geometry,
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ tileMeters, buildings });
  });

  function hashSeed2D(a: number, b: number): number {
    const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function pointInGeoPolygon(
    pLat: number,
    pLon: number,
    poly: Array<{ lat: number; lon: number }>,
  ): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const yi = poly[i].lat;
      const xi = poly[i].lon;
      const yj = poly[j].lat;
      const xj = poly[j].lon;
      const intersect =
        yi > pLat !== yj > pLat &&
        pLon < ((xj - xi) * (pLat - yi)) / (yj - yi + 1e-11) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  // JSON endpoint returning real-map trees (OSM tree nodes, tree_rows, woods, forests, parks)
  app.get('/api/maps/trees', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const zoom = Math.min(21, Math.max(10, Number(req.query.zoom) || 19));

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const tileMeters = (640 * 156543.03392 * cosLat) / Math.pow(2, zoom);
    const halfMeters = tileMeters * 0.5;
    const dLatHalf = halfMeters / 111320;
    const dLngHalf = halfMeters / (111320 * cosLat);
    const south = lat - dLatHalf;
    const north = lat + dLatHalf;
    const west = lng - dLngHalf;
    const east = lng + dLngHalf;

    const elements = await fetchRegionalRoads(lat, lng, zoom);
    const trees: Array<{
      lat: number;
      lon: number;
      kind: 'pine' | 'broadleaf';
      scale: number;
    }> = [];

    const MAX_TILE_TREES = 180;
    const resolveKind = (tags?: Record<string, string>): 'pine' | 'broadleaf' => {
      const leaf = (tags?.leaf_type || '').toLowerCase();
      const species = `${tags?.species || ''} ${tags?.genus || ''}`.toLowerCase();
      if (
        leaf === 'needleleaved' ||
        species.includes('pine') ||
        species.includes('spruce') ||
        species.includes('fir') ||
        species.includes('cedar')
      ) {
        return 'pine';
      }
      return 'broadleaf';
    };

    for (let idx = 0; idx < elements.length && trees.length < MAX_TILE_TREES; idx++) {
      const el = elements[idx];
      if (!el.tags || !el.geometry || el.geometry.length === 0) continue;

      // 1. Exact individual tree nodes
      if (el.tags.natural === 'tree' && el.geometry.length === 1) {
        const pt = el.geometry[0];
        if (pt.lat >= south && pt.lat < north && pt.lon >= west && pt.lon < east) {
          const h = hashSeed2D(pt.lat * 1000, pt.lon * 1000);
          trees.push({
            lat: pt.lat,
            lon: pt.lon,
            kind: resolveKind(el.tags),
            scale: 0.8 + h * 0.45,
          });
        }
        continue;
      }

      // 2. Tree rows along boulevards & paths
      if (el.tags.natural === 'tree_row' && el.geometry.length >= 2) {
        for (let s = 0; s < el.geometry.length - 1 && trees.length < MAX_TILE_TREES; s++) {
          const a = el.geometry[s];
          const b = el.geometry[s + 1];
          const segM = Math.hypot(
            (b.lat - a.lat) * 111320,
            (b.lon - a.lon) * 111320 * cosLat,
          );
          const steps = Math.max(1, Math.min(24, Math.floor(segM / 6.5)));
          for (let k = 0; k <= steps && trees.length < MAX_TILE_TREES; k++) {
            const t = steps === 0 ? 0.5 : k / steps;
            const tLat = a.lat + (b.lat - a.lat) * t;
            const tLon = a.lon + (b.lon - a.lon) * t;
            if (tLat >= south && tLat < north && tLon >= west && tLon < east) {
              const h = hashSeed2D(tLat * 1000, tLon * 1000);
              trees.push({
                lat: tLat,
                lon: tLon,
                kind: resolveKind(el.tags),
                scale: 0.82 + h * 0.36,
              });
            }
          }
        }
        continue;
      }

      // 3. Wooded areas, forests, parks, and orchards
      const isWood = el.tags.natural === 'wood' || el.tags.landuse === 'forest';
      const isPark = el.tags.leisure === 'park' || el.tags.landuse === 'orchard' || el.tags.natural === 'scrub';
      if ((isWood || isPark) && el.geometry.length >= 3) {
        let minLat = Infinity;
        let maxLat = -Infinity;
        let minLon = Infinity;
        let maxLon = -Infinity;
        for (const p of el.geometry) {
          if (p.lat < minLat) minLat = p.lat;
          if (p.lat > maxLat) maxLat = p.lat;
          if (p.lon < minLon) minLon = p.lon;
          if (p.lon > maxLon) maxLon = p.lon;
        }
        if (maxLat < south || minLat > north || maxLon < west || minLon > east) continue;

        const cMinLat = Math.max(south, minLat);
        const cMaxLat = Math.min(north, maxLat);
        const cMinLon = Math.max(west, minLon);
        const cMaxLon = Math.min(east, maxLon);
        const spacingMeters = isWood ? 9.5 : 16.5;
        const dLatStep = spacingMeters / 111320;
        const dLonStep = spacingMeters / (111320 * cosLat);

        const startRow = Math.floor(cMinLat / dLatStep);
        const endRow = Math.ceil(cMaxLat / dLatStep);
        const startCol = Math.floor(cMinLon / dLonStep);
        const endCol = Math.ceil(cMaxLon / dLonStep);

        for (let r = startRow; r <= endRow && trees.length < MAX_TILE_TREES; r++) {
          for (let c = startCol; c <= endCol && trees.length < MAX_TILE_TREES; c++) {
            const j1 = hashSeed2D(r, c);
            const j2 = hashSeed2D(c + 17, r - 31);
            if (isPark && j1 < 0.45) continue; // sparser grove inside city parks
            const pLat = (r + 0.15 + j1 * 0.7) * dLatStep;
            const pLon = (c + 0.15 + j2 * 0.7) * dLonStep;
            if (pLat < south || pLat >= north || pLon < west || pLon >= east) continue;
            if (pointInGeoPolygon(pLat, pLon, el.geometry)) {
              trees.push({
                lat: pLat,
                lon: pLon,
                kind: resolveKind(el.tags),
                scale: (isWood ? 0.85 : 0.78) + j1 * 0.52,
              });
            }
          }
        }
      }
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ tileMeters, trees });
  });

  // Global location geocoder supporting city/mountain/address names and raw "lat, lng" coordinates
  app.get('/api/maps/geocode', async (req, res) => {
    const rawQuery = String(req.query.q || '').trim();
    if (!rawQuery) {
      res.status(400).json({ error: 'Location query q is required.' });
      return;
    }

    const coordMatch = rawQuery.match(
      /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/,
    );
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -85 &&
        lat <= 85 &&
        lng >= -180 &&
        lng <= 180
      ) {
        res.json({
          results: [
            {
              name: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
              region: 'Direct Coordinates',
              lat,
              lng,
            },
          ],
        });
        return;
      }
    }

    const cacheKey = rawQuery.toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached) {
      res.json({ results: cached });
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&q=${encodeURIComponent(rawQuery)}`;
      const upstream = await fetch(url, {
        headers: {
          'User-Agent': 'HydroFlow3D/1.0 (https://hydroflow.app)',
          'Accept-Language': 'en',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!upstream.ok) {
        res.status(502).json({ error: `Geocoding upstream returned ${upstream.status}` });
        return;
      }

      const data = (await upstream.json()) as Array<{
        lat?: string;
        lon?: string;
        name?: string;
        display_name?: string;
      }>;

      const results = (Array.isArray(data) ? data : [])
        .map((item) => {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const display = item.display_name || rawQuery;
          const parts = display.split(',').map((s) => s.trim()).filter(Boolean);
          const name = item.name || parts[0] || rawQuery;
          const region = parts.slice(1, 4).join(', ') || display;
          return { name, region, lat, lng };
        })
        .filter((x): x is { name: string; region: string; lat: number; lng: number } => x !== null);

      if (geocodeCache.size > 120) {
        const oldest = geocodeCache.keys().next().value;
        if (oldest) geocodeCache.delete(oldest);
      }
      geocodeCache.set(cacheKey, results);
      res.json({ results });
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to geocode location.',
      });
    }
  });

  async function renderOverpassRoadMaskSvg(
    lat: number,
    lng: number,
    zoom: number,
  ): Promise<string> {
    const cacheKey = `${lat.toFixed(5)},${lng.toFixed(5)},${zoom}`;
    const cached = roadSvgCache.get(cacheKey);
    if (cached) return cached;

    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const tileMeters = (640 * 156543.03392 * cosLat) / Math.pow(2, zoom);
    const halfMeters = tileMeters * 0.5;
    const dLatHalf = halfMeters / 111320;
    const dLngHalf = halfMeters / (111320 * cosLat);

    const south = lat - dLatHalf;
    const north = lat + dLatHalf;
    const west = lng - dLngHalf;
    const east = lng + dLngHalf;

    const elements = await fetchRegionalRoads(lat, lng, zoom);
    if (elements.length === 0) {
      const slippySvg = await renderSlippyRoadFallbackSvg(lat, lng, zoom);
      if (roadSvgCache.size > 120) {
        const oldest = roadSvgCache.keys().next().value;
        if (oldest) roadSvgCache.delete(oldest);
      }
      roadSvgCache.set(cacheKey, slippySvg);
      return slippySvg;
    }

    const pxPerMeter = 256 / tileMeters;
    const polylines: string[] = [];

    const padLat = dLatHalf * 0.35;
    const padLng = dLngHalf * 0.35;

    for (const el of elements) {
      if (!el.geometry || el.geometry.length < 2) continue;
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLon = Infinity;
      let maxLon = -Infinity;
      for (let i = 0; i < el.geometry.length; i++) {
        const pt = el.geometry[i];
        if (pt.lat < minLat) minLat = pt.lat;
        if (pt.lat > maxLat) maxLat = pt.lat;
        if (pt.lon < minLon) minLon = pt.lon;
        if (pt.lon > maxLon) maxLon = pt.lon;
      }
      if (
        maxLat < south - padLat ||
        minLat > north + padLat ||
        maxLon < west - padLng ||
        minLon > east + padLng
      ) {
        continue;
      }

      const hw = el.tags?.highway || '';
      let widthMeters = 6.2;
      if (
        hw === 'motorway' ||
        hw === 'trunk' ||
        hw === 'primary' ||
        hw === 'motorway_link' ||
        hw === 'trunk_link'
      ) {
        widthMeters = 10.5;
      } else if (hw === 'secondary' || hw === 'tertiary' || hw === 'primary_link') {
        widthMeters = 8.4;
      } else if (hw === 'residential' || hw === 'unclassified' || hw === 'living_street') {
        widthMeters = 6.4;
      } else if (hw === 'service' || hw === 'pedestrian' || hw === 'track') {
        widthMeters = 4.6;
      } else if (hw === 'footway' || hw === 'cycleway' || hw === 'path' || hw === 'steps') {
        widthMeters = 3.2;
      }

      const strokeWidth = Math.max(3.2, Math.min(28, widthMeters * pxPerMeter));
      const pts = el.geometry
        .map((pt) => {
          const x = (((pt.lon - west) / (east - west)) * 256).toFixed(1);
          const y = (((north - pt.lat) / (north - south)) * 256).toFixed(1);
          return `${x},${y}`;
        })
        .join(' ');

      polylines.push(
        `<polyline points="${pts}" fill="none" stroke="#ffffff" stroke-width="${strokeWidth.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="#2b5e30"/>${polylines.join('')}</svg>`;

    if (roadSvgCache.size > 120) {
      const oldest = roadSvgCache.keys().next().value;
      if (oldest) roadSvgCache.delete(oldest);
    }
    roadSvgCache.set(cacheKey, svg);
    return svg;
  }

  // Server-side proxy for styled road-vs-grass mask (PNG via Maps Static API, with real OSM road SVG fallback)
  app.get('/api/maps/road-mask', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const zoom = Math.min(21, Math.max(10, Number(req.query.zoom) || 19));

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    const mapsKey = getMapsApiKey();
    if (mapsKey && !staticApiForbidden) {
      try {
        const params = new URLSearchParams({
          center: `${lat.toFixed(6)},${lng.toFixed(6)}`,
          zoom: String(Math.round(zoom)),
          size: '640x640',
          scale: '1',
          maptype: 'roadmap',
          format: 'png',
          key: mapsKey,
          solution_id: 'gmp_mcp_codeassist_v1_aistudio',
        });

        const styles = [
          'element:labels|visibility:off',
          'feature:all|element:geometry|color:0x2b5e30',
          'feature:landscape|element:geometry|color:0x2e6b35',
          'feature:poi|element:geometry|color:0x295d2e',
          'feature:water|element:geometry|color:0x1b4b6b',
          'feature:road|element:geometry|color:0xffffff',
          'feature:road|element:geometry.stroke|color:0xdce6f2',
        ];
        for (const s of styles) {
          params.append('style', s);
        }

        const refererHeader = req.get('referer') || process.env.APP_URL || '';
        const upstream = await fetch(
          `https://maps.googleapis.com/maps/api/staticmap?${params.toString()}`,
          refererHeader ? { headers: { Referer: refererHeader } } : undefined,
        );

        if (upstream.status === 429) {
          res.status(429).json({
            error: 'Google Maps Static API quota exceeded.',
            status: 'RESOURCE_EXHAUSTED',
          });
          return;
        }

        if (upstream.ok) {
          const contentType = upstream.headers.get('content-type') || 'image/png';
          const arrayBuf = await upstream.arrayBuffer();
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.send(Buffer.from(arrayBuf));
          return;
        }

        if (upstream.status === 403 || upstream.status === 401) {
          staticApiForbidden = true;
        }
      } catch {
        // Fall through to vector street mask
      }
    }

    try {
      const svg = await renderOverpassRoadMaskSvg(lat, lng, Math.round(zoom));
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(svg);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to build road mask.',
      });
    }
  });

  // Server-side proxy for Google Maps Elevation API (local & wide mountain panorama grids)
  app.get('/api/maps/elevation', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const spanDeg = Math.min(0.18, Math.max(0.0008, Number(req.query.span) || 0.004));
    const gridSize = Math.min(17, Math.max(5, Math.round(Number(req.query.grid) || 9)));

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)},${spanDeg.toFixed(4)},${gridSize}`;
    const cached = elevationCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const mapsKey = getMapsApiKey();
    if (!mapsKey) {
      res.status(503).json({ error: 'Google Maps API key is not configured.' });
      return;
    }

    const coords: string[] = [];
    for (let row = 0; row < gridSize; row++) {
      const dLat = ((row / (gridSize - 1)) - 0.5) * spanDeg;
      for (let col = 0; col < gridSize; col++) {
        const dLng = ((col / (gridSize - 1)) - 0.5) * spanDeg;
        coords.push(`${(lat + dLat).toFixed(6)},${(lng + dLng).toFixed(6)}`);
      }
    }

    try {
      const params = new URLSearchParams({
        locations: coords.join('|'),
        key: mapsKey,
      });

      const refererHeader = req.get('referer') || process.env.APP_URL || '';
      const upstream = await fetch(
        `https://maps.googleapis.com/maps/api/elevation/json?${params.toString()}`,
        refererHeader ? { headers: { Referer: refererHeader } } : undefined,
      );

      if (upstream.status === 429) {
        res.status(429).json({
          error: 'Google Maps Elevation API quota exceeded.',
          status: 'RESOURCE_EXHAUSTED',
        });
        return;
      }

      const data = (await upstream.json()) as {
        status?: string;
        error_message?: string;
        results?: Array<{
          elevation: number;
          location: { lat: number; lng: number };
          resolution?: number;
        }>;
      };

      if (data.status === 'OVER_QUERY_LIMIT' || data.status === 'OVER_DAILY_LIMIT') {
        res.status(429).json({
          error: data.error_message || 'Elevation API quota exceeded.',
          status: 'RESOURCE_EXHAUSTED',
        });
        return;
      }

      if (data.status !== 'OK' || !Array.isArray(data.results)) {
        res.status(400).json({
          error: data.error_message || `Elevation API status: ${data.status || 'UNKNOWN'}`,
          status: data.status,
        });
        return;
      }

      const payload = {
        gridSize,
        spanDeg,
        elevations: data.results.map((r) => r.elevation),
      };
      if (elevationCache.size > 60) {
        const oldest = elevationCache.keys().next().value;
        if (oldest) elevationCache.delete(oldest);
      }
      elevationCache.set(cacheKey, payload);
      res.json(payload);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch elevation data.',
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server });
  const rooms = new Map<string, Set<WebSocket>>();

  wss.on('connection', (ws) => {
    let currentRoom = '';
    let clientId = '';

    ws.on('message', (message) => {
      try {
        const data = JSON.parse(message.toString());
        const room = data.room || 'default';
        currentRoom = room;
        clientId = data.id;

        if (!rooms.has(room)) {
          rooms.set(room, new Set());
        }
        rooms.get(room)?.add(ws);

        const roomClients = rooms.get(room);
        if (roomClients) {
          for (const client of roomClients) {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              client.send(message.toString());
            }
          }
        }
      } catch {
        // ignore
      }
    });

    ws.on('close', () => {
      if (currentRoom && rooms.has(currentRoom)) {
        const roomClients = rooms.get(currentRoom);
        if (roomClients) {
          roomClients.delete(ws);
          for (const client of roomClients) {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify({ type: 'leave', room: currentRoom, id: clientId }));
            }
          }
          if (roomClients.size === 0) {
            rooms.delete(currentRoom);
          }
        }
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Map Explorer server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
