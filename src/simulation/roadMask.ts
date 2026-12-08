import * as THREE from 'three';
import { getSatelliteTileMeters, localToLatLng } from '../types/world';
import { fetchMercatorCompositeCanvas } from './mapTileComposite';

export const ROAD_MASK_SIZE = 256;

export interface TileRoadData {
  size: number;
  mask: Uint8Array; // 1 = road, 0 = grass ground
  distGrid: Float32Array; // distance in normalized tile units (0 if on road)
  nearestX: Uint16Array; // nearest road col in 0..(size-1)
  nearestY: Uint16Array; // nearest road row in 0..(size-1)
  hasRoads: boolean;
  texture: THREE.CanvasTexture;
}

export interface RoadSampleResult {
  onRoad: boolean;
  pushX: number; // unit vector pointing back toward nearest road
  pushZ: number;
  depthMeters: number;
  roadOffsetX: number; // local offset to closest road center inside tile
  roadOffsetZ: number;
}

function buildDistanceAndGrassTexture(
  srcData: Uint8ClampedArray,
  size: number,
): TileRoadData {
  const total = size * size;
  const mask = new Uint8Array(total);
  const distPx = new Int16Array(total);
  const nearestX = new Uint16Array(total);
  const nearestY = new Uint16Array(total);
  const queueX = new Uint16Array(total);
  const queueY = new Uint16Array(total);

  let qHead = 0;
  let qTail = 0;
  let roadCount = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p4 = idx * 4;
      const r = srcData[p4];
      const g = srcData[p4 + 1];
      const b = srcData[p4 + 2];

      const isPureWhiteRoad = r > 246 && g > 246 && b > 246;
      const isWarmHighway = r > 218 && g > 130 && r - b > 30 && r >= g - 12;
      const isMotorwayRose = r > 215 && r - g > 50 && g > 120;
      const isRoad = isPureWhiteRoad || isWarmHighway || isMotorwayRose;
      if (isRoad) {
        mask[idx] = 1;
        distPx[idx] = 0;
        nearestX[idx] = x;
        nearestY[idx] = y;
        queueX[qTail] = x;
        queueY[qTail] = y;
        qTail++;
        roadCount++;
      } else {
        mask[idx] = 0;
        distPx[idx] = 32000;
      }
    }
  }

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (qHead < qTail) {
    const cx = queueX[qHead];
    const cy = queueY[qHead];
    qHead++;
    const cIdx = cy * size + cx;
    const nextDist = distPx[cIdx] + 1;
    const nrx = nearestX[cIdx];
    const nry = nearestY[cIdx];

    for (let d = 0; d < 4; d++) {
      const nx = cx + dirs[d][0];
      const ny = cy + dirs[d][1];
      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
      const nIdx = ny * size + nx;
      if (distPx[nIdx] > nextDist) {
        distPx[nIdx] = nextDist;
        nearestX[nIdx] = nrx;
        nearestY[nIdx] = nry;
        queueX[qTail] = nx;
        queueY[qTail] = ny;
        qTail++;
      }
    }
  }

  const distGrid = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    distGrid[i] = distPx[i] >= 30000 ? 1.0 : distPx[i] / size;
  }

  const visCanvas = document.createElement('canvas');
  visCanvas.width = size;
  visCanvas.height = size;
  const ctx = visCanvas.getContext('2d');
  if (ctx) {
    const out = ctx.createImageData(size, size);
    const od = out.data;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        const p4 = idx * 4;
        if (mask[idx] === 1) {
          const noise = ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;
          od[p4] = Math.round(38 + noise * 12);
          od[p4 + 1] = Math.round(52 + noise * 14);
          od[p4 + 2] = Math.round(68 + noise * 14);
          od[p4 + 3] = 255;
        } else {
          const grain = ((Math.sin(x * 41.2 + y * 19.7) * 19341.2) % 1 + 1) % 1;
          const curbFactor = distPx[idx] <= (size > 300 ? 3 : 2) ? 1.18 : 1.0;
          od[p4] = Math.min(255, Math.round((44 + grain * 18) * curbFactor));
          od[p4 + 1] = Math.min(255, Math.round((108 + grain * 32) * curbFactor));
          od[p4 + 2] = Math.min(255, Math.round((48 + grain * 16) * curbFactor));
          od[p4 + 3] = 255;
        }
      }
    }
    ctx.putImageData(out, 0, 0);
  }

  const texture = new THREE.CanvasTexture(visCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  return {
    size,
    mask,
    distGrid,
    nearestX,
    nearestY,
    hasRoads: roadCount > 8,
    texture,
  };
}

function getHighwayWidthMeters(hw: string): number {
  if (
    hw === 'motorway' ||
    hw === 'trunk' ||
    hw === 'primary' ||
    hw === 'motorway_link' ||
    hw === 'trunk_link'
  ) {
    return 10.5;
  }
  if (hw === 'secondary' || hw === 'tertiary' || hw === 'primary_link') {
    return 8.4;
  }
  if (hw === 'residential' || hw === 'unclassified' || hw === 'living_street') {
    return 6.4;
  }
  if (hw === 'service' || hw === 'pedestrian' || hw === 'track') {
    return 4.6;
  }
  if (hw === 'footway' || hw === 'cycleway' || hw === 'path' || hw === 'steps') {
    return 3.2;
  }
  return 6.2;
}

export async function fetchTileRoadData(
  lat: number,
  lng: number,
  zoom = 19,
  maskSize = ROAD_MASK_SIZE,
): Promise<TileRoadData | null> {
  try {
    const resp = await fetch(`/api/maps/road-vectors?lat=${lat}&lng=${lng}&zoom=${zoom}`);
    if (resp.ok) {
      const data = (await resp.json()) as {
        tileMeters: number;
        south: number;
        north: number;
        west: number;
        east: number;
        ways?: Array<{ highway: string; points: Array<{ lat: number; lon: number }> }>;
      };

      if (Array.isArray(data.ways) && data.ways.length > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = maskSize;
        canvas.height = maskSize;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#2b5e30';
          ctx.fillRect(0, 0, maskSize, maskSize);
          ctx.strokeStyle = '#ffffff';
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          const pxPerMeter = maskSize / Math.max(10, data.tileMeters);

          for (const way of data.ways) {
            if (!way.points || way.points.length < 2) continue;
            const wMeters = getHighwayWidthMeters(way.highway);
            ctx.lineWidth = Math.max(3.2, Math.min(maskSize * 0.24, wMeters * pxPerMeter));
            ctx.beginPath();
            for (let i = 0; i < way.points.length; i++) {
              const pt = way.points[i];
              const x = ((pt.lon - data.west) / (data.east - data.west)) * maskSize;
              const y = ((data.north - pt.lat) / (data.north - data.south)) * maskSize;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          }

          const imgData = ctx.getImageData(0, 0, maskSize, maskSize);
          return buildDistanceAndGrassTexture(imgData.data, maskSize);
        }
      }
    }
  } catch {
    // Fall back to direct OSM binary raster tile composite
  }

  try {
    const osmCanvas = await fetchMercatorCompositeCanvas(
      lat,
      lng,
      zoom,
      'osm',
      maskSize,
    );
    if (!osmCanvas) return null;
    const ctx = osmCanvas.getContext('2d');
    if (!ctx) return null;
    const imgData = ctx.getImageData(0, 0, maskSize, maskSize);
    return buildDistanceAndGrassTexture(imgData.data, maskSize);
  } catch {
    return null;
  }
}

export function sampleTileRoadData(
  data: TileRoadData,
  u: number,
  v: number,
  tileMeters: number,
): RoadSampleResult {
  const size = data.size || ROAD_MASK_SIZE;
  const cu = Math.max(0, Math.min(0.999, u));
  const cv = Math.max(0, Math.min(0.999, v));
  const col = Math.floor(cu * size);
  const row = Math.floor(cv * size);
  const idx = row * size + col;

  if (!data.hasRoads) {
    return {
      onRoad: false,
      pushX: 0,
      pushZ: 0,
      depthMeters: tileMeters,
      roadOffsetX: 0,
      roadOffsetZ: 0,
    };
  }

  if (data.mask[idx] === 1) {
    return {
      onRoad: true,
      pushX: 0,
      pushZ: 0,
      depthMeters: 0,
      roadOffsetX: (cu - 0.5) * tileMeters,
      roadOffsetZ: (cv - 0.5) * tileMeters,
    };
  }

  const nCol = data.nearestX[idx];
  const nRow = data.nearestY[idx];
  const dx = nCol - col;
  const dy = nRow - row;
  const len = Math.hypot(dx, dy) || 1;

  return {
    onRoad: false,
    pushX: dx / len,
    pushZ: dy / len,
    depthMeters: data.distGrid[idx] * tileMeters,
    roadOffsetX: ((nCol + 0.5) / size - 0.5) * tileMeters,
    roadOffsetZ: ((nRow + 0.5) / size - 0.5) * tileMeters,
  };
}

/**
 * Searches zoom-19 and wider zoom-16 road masks centered on (lat, lng) to find the
 * closest real Google Maps road coordinate for spawning or snapping in 2D Road Mode.
 */
export async function findNearestRoadLatLng(
  lat: number,
  lng: number,
): Promise<{ lat: number; lng: number } | null> {
  for (const zoom of [19, 16]) {
    const data = await fetchTileRoadData(lat, lng, zoom);
    if (data && data.hasRoads) {
      const size = data.size || ROAD_MASK_SIZE;
      const tileM = getSatelliteTileMeters(lat, zoom);
      const centerIdx =
        Math.floor(size / 2) * size +
        Math.floor(size / 2);
      if (data.mask[centerIdx] === 1) {
        return { lat, lng };
      }
      const nCol = data.nearestX[centerIdx];
      const nRow = data.nearestY[centerIdx];
      const offsetX = ((nCol + 0.5) / size - 0.5) * tileM;
      const offsetZ = ((nRow + 0.5) / size - 0.5) * tileM;
      return localToLatLng(lat, lng, offsetX, offsetZ);
    }
  }
  return null;
}
