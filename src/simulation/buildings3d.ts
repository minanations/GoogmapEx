import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { latLngToLocal } from '../types/world';

export interface RawBuildingFootprint {
  id: number;
  height: number;
  category: string;
  points: Array<{ lat: number; lon: number }>;
}

export interface BuildingCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  topY: number;
  poly: Array<{ x: number; z: number }>;
}

export interface TileBuildingsBundle {
  mesh: THREE.Mesh;
  colliders: BuildingCollider[];
}

const PALETTE_COLORS = [
  new THREE.Color('#d6d3cb'), // limestone
  new THREE.Color('#94a3b8'), // glass curtain slate
  new THREE.Color('#c2a88c'), // sandstone
  new THREE.Color('#7c8ea3'), // steel tower
  new THREE.Color('#b88974'), // brick facade
  new THREE.Color('#cbd5e1'), // bright concrete
];

const ROOF_COLOR = new THREE.Color('#475569');
const SHARED_BUILDING_MAT = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.72,
  metalness: 0.14,
  envMapIntensity: 0.65,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});

export async function fetchTileBuildingFootprints(
  lat: number,
  lng: number,
  zoom = 19,
): Promise<RawBuildingFootprint[]> {
  try {
    const resp = await fetch(`/api/maps/buildings?lat=${lat}&lng=${lng}&zoom=${zoom}`);
    if (!resp.ok) return [];
    const data = (await resp.json()) as { buildings?: RawBuildingFootprint[] };
    return Array.isArray(data.buildings) ? data.buildings : [];
  } catch {
    return [];
  }
}

export function buildTileBuildingsBundle(
  buildings: RawBuildingFootprint[],
  tileLat: number,
  tileLng: number,
  centerX: number,
  centerZ: number,
  getTerrainHeight: (wx: number, wz: number) => number,
  isSoftwareGl: boolean,
): TileBuildingsBundle | null {
  if (!buildings || buildings.length === 0) return null;

  const geos: THREE.BufferGeometry[] = [];
  const colliders: BuildingCollider[] = [];

  for (let b = 0; b < buildings.length; b++) {
    const bld = buildings[b];
    if (!bld.points || bld.points.length < 3) continue;

    // Convert footprint into local tile coords (centered around tileLat/tileLng)
    const pts: Array<{ x: number; z: number }> = [];
    let sumX = 0;
    let sumZ = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < bld.points.length; i++) {
      const p = bld.points[i];
      // Skip duplicate closing vertex at the end
      if (
        i === bld.points.length - 1 &&
        pts.length > 0 &&
        Math.abs(p.lat - bld.points[0].lat) < 1e-7 &&
        Math.abs(p.lon - bld.points[0].lon) < 1e-7
      ) {
        continue;
      }
      const local = latLngToLocal(tileLat, tileLng, p.lat, p.lon);
      pts.push(local);
      sumX += local.x;
      sumZ += local.z;
      if (local.x < minX) minX = local.x;
      if (local.x > maxX) maxX = local.x;
      if (local.z < minZ) minZ = local.z;
      if (local.z > maxZ) maxZ = local.z;
    }

    if (pts.length < 3) continue;

    // Filter out tiny sheds (<1.5m) or malformed spikes
    if (maxX - minX < 1.4 || maxZ - minZ < 1.4) continue;

    const avgX = sumX / pts.length;
    const avgZ = sumZ / pts.length;
    const baseTerrainY = getTerrainHeight(centerX + avgX, centerZ + avgZ);
    const foundationDepth = 1.25; // embed base into sloped hills so buildings never float
    const microDelta = (((Math.abs(Math.round(bld.id)) % 19) - 9) * 0.005);
    const microX = (((Math.abs(Math.round(bld.id)) % 11) - 5) * 0.004);
    const microZ = (((Math.abs(Math.round(bld.id)) % 13) - 6) * 0.004);
    const extrudeDepth = bld.height + foundationDepth + microDelta;

    const shape = new THREE.Shape();
    shape.moveTo(pts[0].x, -pts[0].z);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i].x, -pts[i].z);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: extrudeDepth,
      bevelEnabled: false,
      curveSegments: 1,
    });
    // Rotate +Z extrusion upright to +Y: (x, y, z) -> (x, z, -y)
    geo.rotateX(-Math.PI / 2);
    geo.translate(microX, baseTerrainY - foundationDepth, microZ);

    const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
    if (nonIndexed !== geo) geo.dispose();

    const posAttr = nonIndexed.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = nonIndexed.getAttribute('normal') as THREE.BufferAttribute;
    const vCount = posAttr.count;
    const colors = new Float32Array(vCount * 3);

    const wallColor =
      PALETTE_COLORS[Math.abs(Math.round(bld.id)) % PALETTE_COLORS.length];
    const roofTopY = baseTerrainY + bld.height;

    for (let v = 0; v < vCount; v++) {
      const ny = normAttr ? normAttr.getY(v) : 0;
      const py = posAttr.getY(v);
      const isRoof = ny > 0.65;
      const heightShade = isRoof
        ? 1.0
        : THREE.MathUtils.clamp(
            0.74 + ((py - baseTerrainY) / Math.max(4, bld.height)) * 0.28,
            0.68,
            1.05,
          );
      const c = isRoof ? ROOF_COLOR : wallColor;
      colors[v * 3] = c.r * heightShade;
      colors[v * 3 + 1] = c.g * heightShade;
      colors[v * 3 + 2] = c.b * heightShade;
    }
    nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geos.push(nonIndexed);

    colliders.push({
      minX: centerX + minX,
      maxX: centerX + maxX,
      minZ: centerZ + minZ,
      maxZ: centerZ + maxZ,
      topY: roofTopY,
      poly: pts.map((p) => ({ x: centerX + p.x, z: centerZ + p.z })),
    });
  }

  if (geos.length === 0) return null;

  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return null;

  merged.computeBoundingSphere();
  const mesh = new THREE.Mesh(merged, SHARED_BUILDING_MAT);
  mesh.position.set(centerX, 0, centerZ);
  mesh.castShadow = !isSoftwareGl;
  mesh.receiveShadow = !isSoftwareGl;
  return { mesh, colliders };
}

function pointInPolygonXZ(
  px: number,
  pz: number,
  poly: Array<{ x: number; z: number }>,
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function sampleCollidersPush(
  collidersList: BuildingCollider[][],
  px: number,
  py: number,
  pz: number,
  margin: number,
): { pushX: number; pushZ: number } | null {
  for (let t = 0; t < collidersList.length; t++) {
    const list = collidersList[t];
    for (let b = 0; b < list.length; b++) {
      const col = list[b];
      if (
        py > col.topY ||
        px < col.minX - margin ||
        px > col.maxX + margin ||
        pz < col.minZ - margin ||
        pz > col.maxZ + margin
      ) {
        continue;
      }

      const poly = col.poly;
      const inside = pointInPolygonXZ(px, pz, poly);
      let bestDistSq = Infinity;
      let bestClosestX = px;
      let bestClosestZ = pz;

      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const ax = poly[j].x;
        const az = poly[j].z;
        const bx = poly[i].x;
        const bz = poly[i].z;
        const abx = bx - ax;
        const abz = bz - az;
        const lenSq = abx * abx + abz * abz;
        const u =
          lenSq > 1e-8
            ? Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq))
            : 0;
        const cx = ax + abx * u;
        const cz = az + abz * u;
        const dx = px - cx;
        const dz = pz - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestClosestX = cx;
          bestClosestZ = cz;
        }
      }

      if (!inside && bestDistSq >= margin * margin) {
        continue;
      }

      const dist = Math.sqrt(bestDistSq);
      let nx = px - bestClosestX;
      let nz = pz - bestClosestZ;
      if (dist > 1e-5) {
        nx /= dist;
        nz /= dist;
      } else {
        nx = 1;
        nz = 0;
      }

      if (inside) {
        // Point is inside footprint -> push outward past edge by dist + margin
        const pushLen = dist + margin;
        return { pushX: -nx * pushLen, pushZ: -nz * pushLen };
      }

      const pushLen = margin - dist;
      return { pushX: nx * pushLen, pushZ: nz * pushLen };
    }
  }
  return null;
}
