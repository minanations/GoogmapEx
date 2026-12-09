import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { latLngToLocal } from '../types/world';
import { fetchBuildingsWithFallback } from './clientGeoApi';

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
  new THREE.Color('#dedbd2'), // limestone
  new THREE.Color('#a4b3c4'), // glass curtain slate
  new THREE.Color('#cbb194'), // sandstone
  new THREE.Color('#8c9db0'), // steel tower
  new THREE.Color('#c2917b'), // brick facade
  new THREE.Color('#d4dde8'), // bright concrete
];

const ROOF_COLOR = new THREE.Color('#64748b');

interface BuildingTexturesBundle {
  wallAlbedo: THREE.CanvasTexture;
  wallRoughness: THREE.CanvasTexture;
  wallEmissive: THREE.CanvasTexture;
  roofAlbedo: THREE.CanvasTexture;
}

function createArchitecturalTextures(): BuildingTexturesBundle {
  const size = 256;

  // 1. Wall Albedo: architectural window bays, spandrel bands, concrete mullions & fine grit
  const aCanvas = document.createElement('canvas');
  aCanvas.width = size;
  aCanvas.height = size;
  const aCtx = aCanvas.getContext('2d')!;

  // 2. Wall Roughness: smooth reflective window panes vs matte masonry piers
  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;

  // 3. Wall Night Emissive: randomized warm-gold & cool-white lit apartment/office panes
  const eCanvas = document.createElement('canvas');
  eCanvas.width = size;
  eCanvas.height = size;
  const eCtx = eCanvas.getContext('2d')!;

  aCtx.fillStyle = '#e5e7eb';
  aCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#d4d4d4'; // ~0.83 matte concrete/brick piers
  rCtx.fillRect(0, 0, size, size);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // Subtle stucco / masonry vertical noise & spandrel floor bands
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const n = ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;
      const v = Math.round(215 + n * 30);
      aCtx.fillStyle = `rgb(${v},${v},${v})`;
      aCtx.fillRect(x, y, 4, 4);
    }
  }

  // Horizontal concrete slab ledges separating stories (2 stories per vertical tile)
  const rows = 2;
  const cols = 3;
  const cellW = size / cols;
  const cellH = size / rows;

  for (let ry = 0; ry < rows; ry++) {
    const sy = ry * cellH;
    // Spandrel shadow trim
    aCtx.fillStyle = 'rgba(71, 85, 105, 0.28)';
    aCtx.fillRect(0, sy, size, 12);
    aCtx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    aCtx.fillRect(0, sy + 12, size, 5);

    for (let cx = 0; cx < cols; cx++) {
      const wx = cx * cellW + 14;
      const wy = sy + 24;
      const ww = cellW - 28;
      const wh = cellH - 42;

      // Outer dark window sill/frame
      aCtx.fillStyle = '#64748b';
      aCtx.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);

      // Tinted interior glass pane
      const glassGrad = aCtx.createLinearGradient(wx, wy, wx, wy + wh);
      glassGrad.addColorStop(0, '#475569');
      glassGrad.addColorStop(0.45, '#64748b');
      glassGrad.addColorStop(1, '#334155');
      aCtx.fillStyle = glassGrad;
      aCtx.fillRect(wx, wy, ww, wh);

      // Window vertical mullion bar
      aCtx.fillStyle = '#94a3b8';
      aCtx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);

      // Smooth reflective glass in roughnessMap
      rCtx.fillStyle = '#282828'; // ~0.16 roughness
      rCtx.fillRect(wx, wy, ww, wh);

      // Deterministic lit interior rooms for evening/night skyline glow
      const hash = ((Math.sin((ry * 7 + cx * 13 + 3.1) * 41.7) * 43758.5) % 1 + 1) % 1;
      if (hash > 0.36) {
        const isWarm = hash > 0.58;
        const glowGrad = eCtx.createLinearGradient(wx, wy, wx, wy + wh);
        glowGrad.addColorStop(0, isWarm ? '#fde68a' : '#dbeafe');
        glowGrad.addColorStop(1, isWarm ? '#f59e0b' : '#93c5fd');
        eCtx.fillStyle = glowGrad;
        eCtx.fillRect(wx + 2, wy + 2, ww * 0.5 - 4, wh - 4);
        if (hash > 0.5) {
          eCtx.fillRect(wx + ww * 0.5 + 2, wy + 2, ww * 0.5 - 4, wh - 4);
        }
      }
    }
  }

  // 4. Rooftop Tar / Concrete Aggregate Texture
  const roofCanvas = document.createElement('canvas');
  roofCanvas.width = 128;
  roofCanvas.height = 128;
  const rfCtx = roofCanvas.getContext('2d')!;
  rfCtx.fillStyle = '#94a3b8';
  rfCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 2) {
    for (let x = 0; x < 128; x += 2) {
      const n = ((Math.sin(x * 19.31 + y * 91.7) * 43758.5) % 1 + 1) % 1;
      const g = Math.round(115 + n * 52);
      rfCtx.fillStyle = `rgb(${g},${g},${g + 4})`;
      rfCtx.fillRect(x, y, 2, 2);
    }
  }
  rfCtx.strokeStyle = 'rgba(51,65,85,0.28)';
  rfCtx.lineWidth = 2;
  rfCtx.strokeRect(4, 4, 120, 120);

  const prepRepeat = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    wallAlbedo: prepRepeat(aCanvas, true),
    wallRoughness: prepRepeat(rCanvas, false),
    wallEmissive: prepRepeat(eCanvas, true),
    roofAlbedo: prepRepeat(roofCanvas, true),
  };
}

const TEX_BUNDLE = createArchitecturalTextures();

const SHARED_ROOF_MAT = new THREE.MeshStandardMaterial({
  map: TEX_BUNDLE.roofAlbedo,
  vertexColors: true,
  roughness: 0.88,
  metalness: 0.08,
  envMapIntensity: 0.5,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});

const SHARED_WALL_MAT = new THREE.MeshStandardMaterial({
  map: TEX_BUNDLE.wallAlbedo,
  roughnessMap: TEX_BUNDLE.wallRoughness,
  emissiveMap: TEX_BUNDLE.wallEmissive,
  emissive: new THREE.Color('#ffffff'),
  emissiveIntensity: 0.03,
  vertexColors: true,
  roughness: 0.85,
  metalness: 0.22,
  envMapIntensity: 0.85,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});

export function setBuildingsNightFactor(night01: number): void {
  const clamped = Math.max(0, Math.min(1, night01));
  // Gentle daytime glass depth -> vibrant glowing lit skyline windows at dusk/night
  SHARED_WALL_MAT.emissiveIntensity = 0.02 + Math.pow(clamped, 0.8) * 1.45;
}

export async function fetchTileBuildingFootprints(
  lat: number,
  lng: number,
  zoom = 19,
): Promise<RawBuildingFootprint[]> {
  return fetchBuildingsWithFallback(lat, lng, zoom);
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

  const roofGeos: THREE.BufferGeometry[] = [];
  const wallGeos: THREE.BufferGeometry[] = [];
  const colliders: BuildingCollider[] = [];

  for (let b = 0; b < buildings.length; b++) {
    const bld = buildings[b];
    if (!bld.points || bld.points.length < 3) continue;

    const pts: Array<{ x: number; z: number }> = [];
    let sumX = 0;
    let sumZ = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < bld.points.length; i++) {
      const p = bld.points[i];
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
    if (maxX - minX < 1.4 || maxZ - minZ < 1.4) continue;

    const avgX = sumX / pts.length;
    const avgZ = sumZ / pts.length;
    const baseTerrainY = getTerrainHeight(centerX + avgX, centerZ + avgZ);
    const foundationDepth = 1.25;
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
    geo.rotateX(-Math.PI / 2);
    geo.translate(microX, baseTerrainY - foundationDepth, microZ);

    const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
    if (nonIndexed !== geo) geo.dispose();

    const posAttr = nonIndexed.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = nonIndexed.getAttribute('normal') as THREE.BufferAttribute;
    const vCount = posAttr.count;

    const wallColor =
      PALETTE_COLORS[Math.abs(Math.round(bld.id)) % PALETTE_COLORS.length];
    const roofTopY = baseTerrainY + bld.height;

    const rPos: number[] = [];
    const rNorm: number[] = [];
    const rUv: number[] = [];
    const rCol: number[] = [];

    const wPos: number[] = [];
    const wNorm: number[] = [];
    const wUv: number[] = [];
    const wCol: number[] = [];

    for (let t = 0; t + 2 < vCount; t += 3) {
      const ny0 = normAttr ? normAttr.getY(t) : 0;
      const nx0 = normAttr ? normAttr.getX(t) : 0;
      const nz0 = normAttr ? normAttr.getZ(t) : 0;

      // Discard underground bottom cap triangles
      if (ny0 < -0.65) continue;

      const isRoof = ny0 > 0.65;
      for (let k = 0; k < 3; k++) {
        const vi = t + k;
        const px = posAttr.getX(vi);
        const py = posAttr.getY(vi);
        const pz = posAttr.getZ(vi);
        const nx = normAttr ? normAttr.getX(vi) : 0;
        const ny = normAttr ? normAttr.getY(vi) : 0;
        const nz = normAttr ? normAttr.getZ(vi) : 0;

        if (isRoof) {
          rPos.push(px, py, pz);
          rNorm.push(nx, ny, nz);
          rUv.push(px * 0.16, pz * 0.16);
          rCol.push(ROOF_COLOR.r, ROOF_COLOR.g, ROOF_COLOR.b);
        } else {
          wPos.push(px, py, pz);
          wNorm.push(nx, ny, nz);
          // True architectural facade world UV projection (~3.6m horizontal bay, ~6.8m for 2 vertical stories)
          const u = Math.abs(nx0) > Math.abs(nz0) ? pz / 4.8 : px / 4.8;
          const v = (py - baseTerrainY) / 6.4;
          wUv.push(u, v);

          const heightShade = THREE.MathUtils.clamp(
            0.76 + ((py - baseTerrainY) / Math.max(4, bld.height)) * 0.26,
            0.7,
            1.04,
          );
          wCol.push(wallColor.r * heightShade, wallColor.g * heightShade, wallColor.b * heightShade);
        }
      }
    }

    nonIndexed.dispose();

    if (rPos.length > 0) {
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      rg.setAttribute('normal', new THREE.Float32BufferAttribute(rNorm, 3));
      rg.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
      rg.setAttribute('color', new THREE.Float32BufferAttribute(rCol, 3));
      roofGeos.push(rg);
    }

    if (wPos.length > 0) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wg.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));
      wg.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
      wg.setAttribute('color', new THREE.Float32BufferAttribute(wCol, 3));
      wallGeos.push(wg);
    }

    colliders.push({
      minX: centerX + minX,
      maxX: centerX + maxX,
      minZ: centerZ + minZ,
      maxZ: centerZ + maxZ,
      topY: roofTopY,
      poly: pts.map((p) => ({ x: centerX + p.x, z: centerZ + p.z })),
    });
  }

  if (roofGeos.length === 0 && wallGeos.length === 0) return null;

  const mergedRoof = roofGeos.length > 0 ? mergeGeometries(roofGeos, false) : null;
  const mergedWall = wallGeos.length > 0 ? mergeGeometries(wallGeos, false) : null;
  for (const g of roofGeos) g.dispose();
  for (const g of wallGeos) g.dispose();

  let mesh: THREE.Mesh;
  if (mergedRoof && mergedWall) {
    const combined = mergeGeometries([mergedRoof, mergedWall], true);
    mergedRoof.dispose();
    mergedWall.dispose();
    if (!combined) return null;
    combined.computeBoundingSphere();
    mesh = new THREE.Mesh(combined, [SHARED_ROOF_MAT, SHARED_WALL_MAT]);
  } else if (mergedWall) {
    mergedWall.computeBoundingSphere();
    mesh = new THREE.Mesh(mergedWall, SHARED_WALL_MAT);
  } else if (mergedRoof) {
    mergedRoof.computeBoundingSphere();
    mesh = new THREE.Mesh(mergedRoof, SHARED_ROOF_MAT);
  } else {
    return null;
  }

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
        const pushLen = dist + margin;
        return { pushX: -nx * pushLen, pushZ: -nz * pushLen };
      }

      const pushLen = margin - dist;
      return { pushX: nx * pushLen, pushZ: nz * pushLen };
    }
  }
  return null;
}
