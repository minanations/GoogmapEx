import { getSatelliteTileMeters } from '../types/world';
import type { RawBuildingFootprint } from './buildings3d';
import type { RawMapTree } from './trees3d';

export interface GeocodeResultItem {
  name: string;
  region: string;
  lat: number;
  lng: number;
}

export interface RoadVectorWay {
  highway: string;
  points: Array<{ lat: number; lon: number }>;
}

export interface RoadVectorsPayload {
  tileMeters: number;
  south: number;
  north: number;
  west: number;
  east: number;
  ways: RoadVectorWay[];
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
}

const ELEV_CACHE = new Map<string, { gridSize: number; spanDeg: number; elevations: number[] }>();
const OVERPASS_REGION_CACHE = new Map<string, OverpassElement[]>();
const IN_FLIGHT_OVERPASS = new Map<string, Promise<OverpassElement[]>>();
const GEOCODE_CACHE = new Map<string, GeocodeResultItem[]>();

let serverApiState: 'unknown' | 'available' | 'static' = 'unknown';

async function tryLocalApiJson<T>(url: string): Promise<{ ok: true; data: T; status: number } | { ok: false; status: number }> {
  if (serverApiState === 'static') {
    return { ok: false, status: 404 };
  }
  try {
    const resp = await fetch(url);
    const ctype = resp.headers.get('content-type') || '';
    if (!resp.ok || !ctype.includes('application/json')) {
      if (resp.status === 404 || ctype.includes('text/html')) {
        serverApiState = 'static';
      }
      return { ok: false, status: resp.status };
    }
    const data = (await resp.json()) as T;
    serverApiState = 'available';
    return { ok: true, data, status: resp.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

export function isStaticHostingDetected(): boolean {
  return serverApiState === 'static';
}

function getBoundsAround(lat: number, lng: number, zoom: number) {
  const tileMeters = getSatelliteTileMeters(lat, zoom);
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const halfLatDeg = (tileMeters * 0.62) / 111320;
  const halfLngDeg = (tileMeters * 0.62) / (111320 * cosLat);
  return {
    tileMeters,
    south: lat - halfLatDeg,
    north: lat + halfLatDeg,
    west: lng - halfLngDeg,
    east: lng + halfLngDeg,
  };
}

function estimateBuildingHeightMeters(tags: Record<string, string> | undefined, id: number): number {
  if (tags) {
    if (tags.height) {
      const parsed = parseFloat(String(tags.height).replace(/[^\d.]/g, ''));
      if (Number.isFinite(parsed) && parsed >= 2.5 && parsed <= 320) return parsed;
    }
    if (tags['building:levels']) {
      const levels = parseFloat(String(tags['building:levels']));
      if (Number.isFinite(levels) && levels >= 1 && levels <= 95) return levels * 3.4 + 1.2;
    }
    const kind = tags.building;
    if (kind === 'house' || kind === 'detached' || kind === 'residential') return 6.2 + (id % 4);
    if (kind === 'apartments') return 15 + (id % 9);
    if (kind === 'commercial' || kind === 'office') return 18 + (id % 16);
    if (kind === 'skyscraper' || kind === 'tower') return 42 + (id % 28);
  }
  return 8.5 + (Math.abs(id) % 10);
}

async function fetchDirectOverpassRegion(lat: number, lng: number): Promise<OverpassElement[]> {
  const qLat = Math.round(lat / 0.0025) * 0.0025;
  const qLng = Math.round(lng / 0.0025) * 0.0025;
  const key = `${qLat.toFixed(4)},${qLng.toFixed(4)}`;

  const cached = OVERPASS_REGION_CACHE.get(key);
  if (cached) return cached;

  const inflight = IN_FLIGHT_OVERPASS.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    const cosLat = Math.max(0.2, Math.cos((qLat * Math.PI) / 180));
    const padLat = 0.0026;
    const padLng = 0.0026 / cosLat;
    const south = (qLat - padLat).toFixed(6);
    const west = (qLng - padLng).toFixed(6);
    const north = (qLat + padLat).toFixed(6);
    const east = (qLng + padLng).toFixed(6);

    const query = `[out:json][timeout:14];(way["highway"](${south},${west},${north},${east});way["building"](${south},${west},${north},${east});node["natural"="tree"](${south},${west},${north},${east});way["natural"="wood"](${south},${west},${north},${east});way["landuse"="forest"](${south},${west},${north},${east}););out geom 700;`;

    for (const endpoint of [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ]) {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 9000);
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
        window.clearTimeout(timer);
        if (!resp.ok) continue;
        const json = (await resp.json()) as { elements?: OverpassElement[] };
        const elements = Array.isArray(json.elements) ? json.elements : [];
        if (OVERPASS_REGION_CACHE.size > 24) {
          const first = OVERPASS_REGION_CACHE.keys().next().value;
          if (first) OVERPASS_REGION_CACHE.delete(first);
        }
        OVERPASS_REGION_CACHE.set(key, elements);
        return elements;
      } catch {
        // Try next mirror
      }
    }
    return [];
  })().finally(() => {
    IN_FLIGHT_OVERPASS.delete(key);
  });

  IN_FLIGHT_OVERPASS.set(key, task);
  return task;
}

export async function fetchElevationGridWithFallback(
  lat: number,
  lng: number,
  spanDeg: number,
  gridSize: number,
): Promise<{
  gridSize: number;
  spanDeg: number;
  elevations: number[];
  quotaExceeded?: boolean;
} | null> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)},${spanDeg.toFixed(4)},${gridSize}`;
  const cached = ELEV_CACHE.get(key);
  if (cached) return cached;

  const apiRes = await tryLocalApiJson<{
    gridSize: number;
    spanDeg: number;
    elevations?: number[];
  }>(`/api/maps/elevation?lat=${lat}&lng=${lng}&span=${spanDeg}&grid=${gridSize}`);

  if (apiRes.status === 429) {
    return { gridSize, spanDeg, elevations: [], quotaExceeded: true };
  }
  if (apiRes.ok && Array.isArray(apiRes.data.elevations) && apiRes.data.elevations.length > 0) {
    const out = {
      gridSize: apiRes.data.gridSize || gridSize,
      spanDeg: apiRes.data.spanDeg || spanDeg,
      elevations: apiRes.data.elevations,
    };
    ELEV_CACHE.set(key, out);
    return out;
  }

  // Client-side CORS fallback via Open-Meteo Elevation API (free, CORS-friendly, batched 100 pts/req)
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const halfLat = spanDeg * 0.5;
  const halfLng = (spanDeg * 0.5) / cosLat;
  const coords: Array<{ lat: number; lng: number }> = [];
  for (let r = 0; r < gridSize; r++) {
    const v = r / Math.max(1, gridSize - 1);
    const pLat = lat - halfLat + v * spanDeg;
    for (let c = 0; c < gridSize; c++) {
      const u = c / Math.max(1, gridSize - 1);
      const pLng = lng - halfLng + u * (halfLng * 2);
      coords.push({ lat: pLat, lng: pLng });
    }
  }

  const allElevs: number[] = [];
  try {
    for (let start = 0; start < coords.length; start += 100) {
      const chunk = coords.slice(start, start + 100);
      const lats = chunk.map((p) => p.lat.toFixed(5)).join(',');
      const lngs = chunk.map((p) => p.lng.toFixed(5)).join(',');
      const resp = await fetch(
        `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`,
      );
      if (!resp.ok) throw new Error('Open-Meteo unavailable');
      const data = (await resp.json()) as { elevation?: number[] };
      if (!Array.isArray(data.elevation)) throw new Error('Malformed elevation');
      allElevs.push(...data.elevation);
    }
    if (allElevs.length === coords.length) {
      const out = { gridSize, spanDeg, elevations: allElevs };
      if (ELEV_CACHE.size > 20) {
        const first = ELEV_CACHE.keys().next().value;
        if (first) ELEV_CACHE.delete(first);
      }
      ELEV_CACHE.set(key, out);
      return out;
    }
  } catch {
    // Procedural hills remain active
  }
  return null;
}

export async function fetchBuildingsWithFallback(
  lat: number,
  lng: number,
  zoom = 19,
): Promise<RawBuildingFootprint[]> {
  const apiRes = await tryLocalApiJson<{ buildings?: RawBuildingFootprint[] }>(
    `/api/maps/buildings?lat=${lat}&lng=${lng}&zoom=${zoom}`,
  );
  if (apiRes.ok) {
    return Array.isArray(apiRes.data.buildings) ? apiRes.data.buildings : [];
  }

  const bounds = getBoundsAround(lat, lng, zoom);
  const elements = await fetchDirectOverpassRegion(lat, lng);
  const buildings: RawBuildingFootprint[] = [];
  for (const el of elements) {
    if (el.type !== 'way' || !el.tags?.building || !el.geometry || el.geometry.length < 3) {
      continue;
    }
    const inside = el.geometry.some(
      (pt) =>
        pt.lat >= bounds.south - 0.0005 &&
        pt.lat <= bounds.north + 0.0005 &&
        pt.lon >= bounds.west - 0.0005 &&
        pt.lon <= bounds.east + 0.0005,
    );
    if (!inside) continue;
    buildings.push({
      id: el.id || buildings.length + 1,
      height: estimateBuildingHeightMeters(el.tags, el.id || buildings.length),
      category: el.tags.building || 'yes',
      points: el.geometry,
    });
  }
  return buildings;
}

export async function fetchTreesWithFallback(
  lat: number,
  lng: number,
  zoom = 19,
): Promise<RawMapTree[]> {
  const apiRes = await tryLocalApiJson<{ trees?: RawMapTree[] }>(
    `/api/maps/trees?lat=${lat}&lng=${lng}&zoom=${zoom}`,
  );
  if (apiRes.ok) {
    return Array.isArray(apiRes.data.trees) ? apiRes.data.trees : [];
  }

  const bounds = getBoundsAround(lat, lng, zoom);
  const elements = await fetchDirectOverpassRegion(lat, lng);
  const trees: RawMapTree[] = [];

  for (const el of elements) {
    if (el.type === 'node' && el.tags?.natural === 'tree' && el.lat !== undefined && el.lon !== undefined) {
      if (
        el.lat >= bounds.south &&
        el.lat <= bounds.north &&
        el.lon >= bounds.west &&
        el.lon <= bounds.east
      ) {
        const leafType = el.tags.leaf_type || '';
        const isPine = leafType === 'needleleaved' || el.tags.genus === 'Pinus';
        trees.push({
          lat: el.lat,
          lon: el.lon,
          kind: isPine ? 'pine' : 'broadleaf',
          scale: 0.9 + ((Math.abs(el.id || 1) % 7) * 0.06),
        });
      }
    } else if (
      el.type === 'way' &&
      (el.tags?.natural === 'wood' || el.tags?.landuse === 'forest') &&
      el.geometry &&
      el.geometry.length >= 3
    ) {
      // Scatter a few canopy trees around woodland perimeter/centroid
      const pt = el.geometry[0];
      if (
        pt.lat >= bounds.south &&
        pt.lat <= bounds.north &&
        pt.lon >= bounds.west &&
        pt.lon <= bounds.east
      ) {
        for (let k = 0; k < Math.min(6, el.geometry.length); k++) {
          const gp = el.geometry[k];
          trees.push({
            lat: gp.lat,
            lon: gp.lon,
            kind: k % 2 === 0 ? 'pine' : 'broadleaf',
            scale: 0.95 + (k % 3) * 0.12,
          });
        }
      }
    }
  }
  return trees;
}

export async function fetchRoadVectorsWithFallback(
  lat: number,
  lng: number,
  zoom = 19,
): Promise<RoadVectorsPayload | null> {
  const apiRes = await tryLocalApiJson<RoadVectorsPayload>(
    `/api/maps/road-vectors?lat=${lat}&lng=${lng}&zoom=${zoom}`,
  );
  if (apiRes.ok) {
    return apiRes.data;
  }

  const bounds = getBoundsAround(lat, lng, zoom);
  const elements = await fetchDirectOverpassRegion(lat, lng);
  const ways: RoadVectorWay[] = [];
  for (const el of elements) {
    if (el.type !== 'way' || !el.tags?.highway || !el.geometry || el.geometry.length < 2) {
      continue;
    }
    const intersects = el.geometry.some(
      (pt) =>
        pt.lat >= bounds.south - 0.0008 &&
        pt.lat <= bounds.north + 0.0008 &&
        pt.lon >= bounds.west - 0.0008 &&
        pt.lon <= bounds.east + 0.0008,
    );
    if (!intersects) continue;
    ways.push({
      highway: el.tags.highway,
      points: el.geometry,
    });
  }
  return {
    tileMeters: bounds.tileMeters,
    south: bounds.south,
    north: bounds.north,
    west: bounds.west,
    east: bounds.east,
    ways,
  };
}

export async function fetchGeocodeWithFallback(query: string): Promise<GeocodeResultItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const cached = GEOCODE_CACHE.get(trimmed.toLowerCase());
  if (cached) return cached;

  // Handle direct "lat, lng" input immediately offline
  const latLngMatch = trimmed.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (latLngMatch) {
    const lat = Number(latLngMatch[1]);
    const lng = Number(latLngMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      const items = [
        {
          name: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          region: 'Coordinates',
          lat,
          lng,
        },
      ];
      GEOCODE_CACHE.set(trimmed.toLowerCase(), items);
      return items;
    }
  }

  const apiRes = await tryLocalApiJson<{ results?: GeocodeResultItem[] }>(
    `/api/maps/geocode?q=${encodeURIComponent(trimmed)}`,
  );
  if (apiRes.ok && Array.isArray(apiRes.data.results)) {
    GEOCODE_CACHE.set(trimmed.toLowerCase(), apiRes.data.results);
    return apiRes.data.results;
  }

  // Client-side CORS fallback via OpenStreetMap Nominatim
  try {
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=6&addressdetails=1&q=${encodeURIComponent(trimmed)}`,
    );
    if (!resp.ok) return [];
    const rows = (await resp.json()) as Array<{
      display_name?: string;
      name?: string;
      lat?: string;
      lon?: string;
    }>;
    const items: GeocodeResultItem[] = [];
    for (const r of rows) {
      const lat = Number(r.lat);
      const lng = Number(r.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const parts = (r.display_name || '').split(',').map((s) => s.trim());
      items.push({
        name: r.name || parts[0] || trimmed,
        region: parts.slice(1, 3).join(', ') || 'World Location',
        lat,
        lng,
      });
    }
    GEOCODE_CACHE.set(trimmed.toLowerCase(), items);
    return items;
  } catch {
    return [];
  }
}

export function getSlippyTileUrl(source: 'esri' | 'osm', oz: number, tx: number, ty: number): string {
  if (serverApiState === 'static') {
    return source === 'esri'
      ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${oz}/${ty}/${tx}`
      : `https://tile.openstreetmap.org/${oz}/${tx}/${ty}.png`;
  }
  return `/api/maps/tile?source=${source}&z=${oz}&x=${tx}&y=${ty}`;
}
