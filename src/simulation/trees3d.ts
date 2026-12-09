import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { latLngToLocal } from '../types/world';
import { fetchTreesWithFallback } from './clientGeoApi';

export interface RawMapTree {
  lat: number;
  lon: number;
  kind: 'pine' | 'broadleaf';
  scale: number;
}

export interface TreeCollider {
  x: number;
  z: number;
  topY: number;
  radius: number;
}

export interface TileTreesBundle {
  group: THREE.Group;
  colliders: TreeCollider[];
  dispose: () => void;
}

function hashSeed(n: number): number {
  const x = Math.sin(n * 127.1 + 31.7) * 43758.5453123;
  return x - Math.floor(x);
}

function createBarkTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const w = 128;
  const h = 256;
  const cCol = document.createElement('canvas');
  cCol.width = w;
  cCol.height = h;
  const ctxC = cCol.getContext('2d')!;

  const cBump = document.createElement('canvas');
  cBump.width = w;
  cBump.height = h;
  const ctxB = cBump.getContext('2d')!;

  ctxC.fillStyle = '#5c412b';
  ctxC.fillRect(0, 0, w, h);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, w, h);

  // Vertical furrowed bark ridges & dark crevices
  for (let i = 0; i < 48; i++) {
    const x = (i / 48) * w + (hashSeed(i * 3.1) - 0.5) * 4;
    const ridgeW = 2 + hashSeed(i * 7.3) * 4;
    const dark = hashSeed(i * 5.9) > 0.45;
    ctxC.strokeStyle = dark ? 'rgba(42, 26, 15, 0.7)' : 'rgba(122, 92, 65, 0.55)';
    ctxC.lineWidth = ridgeW;
    ctxC.beginPath();
    ctxC.moveTo(x, 0);
    ctxC.bezierCurveTo(
      x + (hashSeed(i + 1) - 0.5) * 9,
      h * 0.33,
      x + (hashSeed(i + 2) - 0.5) * 9,
      h * 0.66,
      x,
      h,
    );
    ctxC.stroke();

    ctxB.strokeStyle = dark ? '#303030' : '#d8d8d8';
    ctxB.lineWidth = ridgeW;
    ctxB.beginPath();
    ctxB.moveTo(x, 0);
    ctxB.bezierCurveTo(
      x + (hashSeed(i + 1) - 0.5) * 9,
      h * 0.33,
      x + (hashSeed(i + 2) - 0.5) * 9,
      h * 0.66,
      x,
      h,
    );
    ctxB.stroke();
  }

  // Subtle horizontal knots & moss flecks
  for (let k = 0; k < 28; k++) {
    const kx = hashSeed(k * 11.7) * w;
    const ky = hashSeed(k * 17.3) * h;
    ctxC.fillStyle = k % 3 === 0 ? 'rgba(72, 96, 52, 0.35)' : 'rgba(34, 21, 12, 0.5)';
    ctxC.beginPath();
    ctxC.ellipse(kx, ky, 4 + hashSeed(k) * 5, 2, 0.1, 0, Math.PI * 2);
    ctxC.fill();
  }

  const map = new THREE.CanvasTexture(cCol);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 3);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(cBump);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 3);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

function createBroadleafClusterTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Inner twigs holding leaf cluster together
  ctx.strokeStyle = '#5c432b';
  ctx.lineWidth = 4;
  for (let b = 0; b < 5; b++) {
    const ang = -Math.PI * 0.8 + (b / 4) * Math.PI * 0.6;
    ctx.beginPath();
    ctx.moveTo(128, 224);
    ctx.quadraticCurveTo(
      128 + Math.cos(ang) * 45,
      148,
      128 + Math.cos(ang) * 86,
      128 + Math.sin(ang) * 70,
    );
    ctx.stroke();
  }

  // Draw ~48 overlapping shaded leaves with bright sun-facing veins & deep inner shadow leaves
  for (let i = 0; i < 48; i++) {
    const r = Math.sqrt(hashSeed(i * 3.17 + 2)) * 96;
    const theta = hashSeed(i * 7.91 + 5) * Math.PI * 2;
    const cx = 128 + Math.cos(theta) * r;
    const cy = 122 + Math.sin(theta) * r * 0.9;
    const leafLen = 20 + hashSeed(i * 4.3) * 18;
    const leafW = leafLen * 0.6;
    const rot = theta + (hashSeed(i * 9.1) - 0.5) * 0.85;

    const shade = 148 + Math.round(hashSeed(i * 2.71) * 95);
    const green = Math.min(255, Math.round(shade * 1.06));
    const red = Math.round(shade * 0.86);
    const blue = Math.round(shade * 0.72);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);

    ctx.fillStyle = `rgb(${red},${green},${blue})`;
    ctx.beginPath();
    ctx.moveTo(-leafLen * 0.55, 0);
    ctx.quadraticCurveTo(0, -leafW, leafLen * 0.55, 0);
    ctx.quadraticCurveTo(0, leafW, -leafLen * 0.55, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 235, 0.25)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-leafLen * 0.4, 0);
    ctx.lineTo(leafLen * 0.42, 0);
    ctx.stroke();

    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createPineBoughTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Central woody branchlet
  ctx.strokeStyle = '#533b27';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 245);
  ctx.lineTo(128, 26);
  ctx.stroke();

  // Dense radiating evergreen needles
  for (let row = 0; row < 28; row++) {
    const y = 32 + (row / 27) * 204;
    const span = (0.28 + (row / 27) * 0.72) * 102;
    for (const side of [-1, 1]) {
      for (let n = 0; n < 4; n++) {
        const len = span * (0.45 + hashSeed(row * 11 + n + side * 3) * 0.55);
        const ang = side * (0.55 + hashSeed(row * 5 + n) * 0.52) - Math.PI * 0.5;
        const bright = 140 + Math.round(hashSeed(row * 17 + n * 3) * 105);
        ctx.strokeStyle = `rgb(${Math.round(bright * 0.78)},${bright},${Math.round(bright * 0.85)})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(128, y);
        ctx.lineTo(128 + Math.cos(ang) * len, y + Math.sin(ang) * len * 0.8);
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildBranchedTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Main slightly curved trunk base -> crown
  const main = new THREE.CylinderGeometry(0.14, 0.34, 4.1, 8, 2);
  main.translate(0, 2.05, 0);
  parts.push(main);

  // 3 flared ground roots
  for (let r = 0; r < 3; r++) {
    const ang = (r / 3) * Math.PI * 2 + 0.35;
    const root = new THREE.CylinderGeometry(0.08, 0.19, 0.9, 6);
    root.rotateZ(0.55);
    root.rotateY(ang);
    root.translate(Math.cos(ang) * 0.19, 0.32, Math.sin(ang) * 0.19);
    parts.push(root);
  }

  // 3 diverging upper branches supporting canopy
  const branchSpecs = [
    { rotZ: 0.58, rotY: 0.4, dx: 0.48, dy: 3.9, dz: 0.2 },
    { rotZ: -0.52, rotY: 2.3, dx: -0.45, dy: 4.1, dz: 0.35 },
    { rotZ: 0.48, rotY: 4.4, dx: 0.1, dy: 4.25, dz: -0.48 },
  ];
  for (const bs of branchSpecs) {
    const br = new THREE.CylinderGeometry(0.06, 0.14, 1.85, 6);
    br.rotateZ(bs.rotZ);
    br.rotateY(bs.rotY);
    br.translate(bs.dx, bs.dy, bs.dz);
    parts.push(br);
  }

  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

function buildBroadleafCanopyLayer(
  centerX: number,
  centerY: number,
  centerZ: number,
  radius: number,
  cardCount: number,
  seedOffset: number,
): THREE.BufferGeometry {
  const cards: THREE.BufferGeometry[] = [];
  for (let i = 0; i < cardCount; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / cardCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * (i + seedOffset);
    const rOff = radius * (0.25 + 0.55 * hashSeed(i * 4.7 + seedOffset));
    const px = centerX + Math.sin(phi) * Math.cos(theta) * rOff;
    const py = centerY + Math.cos(phi) * rOff * 0.65;
    const pz = centerZ + Math.sin(phi) * Math.sin(theta) * rOff;

    const cardSize = radius * (0.95 + 0.35 * hashSeed(i * 9.3 + seedOffset));
    const cardA = new THREE.PlaneGeometry(cardSize, cardSize);
    cardA.rotateX((hashSeed(i * 2.1 + seedOffset) - 0.5) * 1.1);
    cardA.rotateY(theta + (hashSeed(i * 5.2) - 0.5) * 0.8);
    cardA.rotateZ((hashSeed(i * 6.7) - 0.5) * 0.6);
    cardA.translate(px, py, pz);
    cards.push(cardA);
  }
  const merged = mergeGeometries(cards, false)!;
  for (const c of cards) c.dispose();
  merged.computeVertexNormals();
  return merged;
}

function buildPineBoughTier(
  baseY: number,
  radius: number,
  height: number,
  frondCount: number,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Inner solid evergreen core cone (provides full silhouette depth)
  const core = new THREE.ConeGeometry(radius * 0.72, height, 8);
  core.translate(0, baseY + height * 0.5, 0);
  parts.push(core);

  // Radiating textured needle bough cards around perimeter
  for (let i = 0; i < frondCount; i++) {
    const ang = (i / frondCount) * Math.PI * 2;
    const frond = new THREE.PlaneGeometry(radius * 1.15, height * 1.05);
    frond.rotateX(-0.55);
    frond.rotateY(ang);
    frond.translate(
      Math.sin(ang) * radius * 0.42,
      baseY + height * 0.36,
      Math.cos(ang) * radius * 0.42,
    );
    parts.push(frond);
  }

  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

const BARK_TEX = createBarkTextures();
const BROADLEAF_TEX = createBroadleafClusterTexture();
const PINE_TEX = createPineBoughTexture();

const TRUNK_GEO = buildBranchedTrunkGeometry();
const BROADLEAF_LOWER_GEO = buildBroadleafCanopyLayer(0, 4.9, 0, 2.35, 11, 1);
const BROADLEAF_UPPER_GEO = buildBroadleafCanopyLayer(0.28, 6.45, -0.18, 1.75, 8, 17);

const PINE_LOWER_GEO = buildPineBoughTier(2.6, 2.45, 3.3, 6);
const PINE_MID_GEO = buildPineBoughTier(4.6, 1.9, 2.9, 5);
const PINE_TOP_GEO = buildPineBoughTier(6.4, 1.25, 2.5, 4);

const SHARED_TRUNK_MAT = new THREE.MeshStandardMaterial({
  map: BARK_TEX.map,
  bumpMap: BARK_TEX.bumpMap,
  bumpScale: 0.04,
  color: '#ffffff',
  roughness: 0.94,
  metalness: 0.02,
  envMapIntensity: 0.35,
});

const SHARED_BROADLEAF_MAT = new THREE.MeshStandardMaterial({
  map: BROADLEAF_TEX,
  alphaTest: 0.42,
  side: THREE.DoubleSide,
  color: '#ffffff',
  roughness: 0.82,
  metalness: 0.02,
  envMapIntensity: 0.48,
});

const SHARED_PINE_MAT = new THREE.MeshStandardMaterial({
  map: PINE_TEX,
  alphaTest: 0.4,
  side: THREE.DoubleSide,
  color: '#ffffff',
  roughness: 0.84,
  metalness: 0.02,
  envMapIntensity: 0.42,
});

const BROADLEAF_TINTS = [
  new THREE.Color('#488c42'),
  new THREE.Color('#5a9c46'),
  new THREE.Color('#3b7a3c'),
  new THREE.Color('#6aa84b'),
  new THREE.Color('#4f8f52'),
];

const PINE_TINTS = [
  new THREE.Color('#275f40'),
  new THREE.Color('#316f4b'),
  new THREE.Color('#1e4f35'),
  new THREE.Color('#397b53'),
];

const _dummy = new THREE.Object3D();

export async function fetchTileTrees(
  lat: number,
  lng: number,
  zoom = 19,
): Promise<RawMapTree[]> {
  return fetchTreesWithFallback(lat, lng, zoom);
}

export function buildTileTreesBundle(
  trees: RawMapTree[],
  tileLat: number,
  tileLng: number,
  centerX: number,
  centerZ: number,
  getTerrainHeight: (wx: number, wz: number) => number,
  altitudeMeters: number,
  isSoftwareGl: boolean,
): TileTreesBundle | null {
  if (!trees || trees.length === 0) return null;

  const broadleafList: Array<{ wx: number; wy: number; wz: number; scale: number; yaw: number; idx: number }> = [];
  const pineList: Array<{ wx: number; wy: number; wz: number; scale: number; yaw: number; idx: number }> = [];
  const colliders: TreeCollider[] = [];

  for (let i = 0; i < trees.length; i++) {
    const t = trees[i];
    const local = latLngToLocal(tileLat, tileLng, t.lat, t.lon);
    const wx = centerX + local.x;
    const wz = centerZ + local.z;
    const wy = getTerrainHeight(wx, wz) - 0.16;
    const yaw = ((Math.abs(t.lat * 10000 + t.lon * 10000) * 1.618) % 1) * Math.PI * 2;
    const scale = Math.max(0.68, Math.min(1.52, t.scale || 1));

    const isPine = t.kind === 'pine' || (altitudeMeters > 950 && i % 3 !== 0);
    if (isPine) {
      pineList.push({ wx, wy, wz, scale, yaw, idx: i });
    } else {
      broadleafList.push({ wx, wy, wz, scale, yaw, idx: i });
    }

    colliders.push({
      x: wx,
      z: wz,
      topY: wy + 6.5 * scale,
      radius: 0.36 * scale,
    });
  }

  const group = new THREE.Group();
  const totalCount = broadleafList.length + pineList.length;
  if (totalCount === 0) return null;

  const instancedMeshes: THREE.InstancedMesh[] = [];

  const trunkInst = new THREE.InstancedMesh(TRUNK_GEO, SHARED_TRUNK_MAT, totalCount);
  trunkInst.castShadow = !isSoftwareGl;
  trunkInst.receiveShadow = !isSoftwareGl;

  let trunkIdx = 0;

  if (broadleafList.length > 0) {
    const bLower = new THREE.InstancedMesh(BROADLEAF_LOWER_GEO, SHARED_BROADLEAF_MAT, broadleafList.length);
    const bUpper = new THREE.InstancedMesh(BROADLEAF_UPPER_GEO, SHARED_BROADLEAF_MAT, broadleafList.length);
    bLower.castShadow = !isSoftwareGl;
    bLower.receiveShadow = !isSoftwareGl;
    bUpper.castShadow = !isSoftwareGl;

    for (let i = 0; i < broadleafList.length; i++) {
      const item = broadleafList[i];
      _dummy.position.set(item.wx, item.wy, item.wz);
      _dummy.rotation.set(0, item.yaw, 0);
      _dummy.scale.setScalar(item.scale);
      _dummy.updateMatrix();

      trunkInst.setMatrixAt(trunkIdx++, _dummy.matrix);
      bLower.setMatrixAt(i, _dummy.matrix);
      bUpper.setMatrixAt(i, _dummy.matrix);

      const tint = BROADLEAF_TINTS[(item.idx + i) % BROADLEAF_TINTS.length];
      bLower.setColorAt(i, tint);
      bUpper.setColorAt(i, tint);
    }

    bLower.instanceMatrix.needsUpdate = true;
    bUpper.instanceMatrix.needsUpdate = true;
    if (bLower.instanceColor) bLower.instanceColor.needsUpdate = true;
    if (bUpper.instanceColor) bUpper.instanceColor.needsUpdate = true;
    bLower.computeBoundingSphere();
    bUpper.computeBoundingSphere();
    group.add(bLower, bUpper);
    instancedMeshes.push(bLower, bUpper);
  }

  if (pineList.length > 0) {
    const pLow = new THREE.InstancedMesh(PINE_LOWER_GEO, SHARED_PINE_MAT, pineList.length);
    const pMid = new THREE.InstancedMesh(PINE_MID_GEO, SHARED_PINE_MAT, pineList.length);
    const pTop = new THREE.InstancedMesh(PINE_TOP_GEO, SHARED_PINE_MAT, pineList.length);
    pLow.castShadow = !isSoftwareGl;
    pMid.castShadow = !isSoftwareGl;
    pTop.castShadow = !isSoftwareGl;

    for (let i = 0; i < pineList.length; i++) {
      const item = pineList[i];
      _dummy.position.set(item.wx, item.wy, item.wz);
      _dummy.rotation.set(0, item.yaw, 0);
      _dummy.scale.setScalar(item.scale * 1.08);
      _dummy.updateMatrix();

      trunkInst.setMatrixAt(trunkIdx++, _dummy.matrix);
      pLow.setMatrixAt(i, _dummy.matrix);
      pMid.setMatrixAt(i, _dummy.matrix);
      pTop.setMatrixAt(i, _dummy.matrix);

      const tint = PINE_TINTS[(item.idx + i) % PINE_TINTS.length];
      pLow.setColorAt(i, tint);
      pMid.setColorAt(i, tint);
      pTop.setColorAt(i, tint);
    }

    pLow.instanceMatrix.needsUpdate = true;
    pMid.instanceMatrix.needsUpdate = true;
    pTop.instanceMatrix.needsUpdate = true;
    if (pLow.instanceColor) pLow.instanceColor.needsUpdate = true;
    if (pMid.instanceColor) pMid.instanceColor.needsUpdate = true;
    if (pTop.instanceColor) pTop.instanceColor.needsUpdate = true;
    pLow.computeBoundingSphere();
    pMid.computeBoundingSphere();
    pTop.computeBoundingSphere();
    group.add(pLow, pMid, pTop);
    instancedMeshes.push(pLow, pMid, pTop);
  }

  trunkInst.instanceMatrix.needsUpdate = true;
  trunkInst.computeBoundingSphere();
  group.add(trunkInst);
  instancedMeshes.push(trunkInst);

  return {
    group,
    colliders,
    dispose: () => {
      for (const m of instancedMeshes) {
        m.dispose();
      }
    },
  };
}

export function sampleTreeCollidersPush(
  collidersList: TreeCollider[][],
  px: number,
  py: number,
  pz: number,
  margin: number,
): { pushX: number; pushZ: number } | null {
  for (let t = 0; t < collidersList.length; t++) {
    const list = collidersList[t];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (py > c.topY) continue;
      const dx = px - c.x;
      const dz = pz - c.z;
      const r = c.radius + margin;
      const dSq = dx * dx + dz * dz;
      if (dSq < r * r) {
        const d = Math.sqrt(dSq);
        if (d < 1e-4) {
          return { pushX: r, pushZ: 0 };
        }
        const pushLen = r - d;
        return { pushX: (dx / d) * pushLen, pushZ: (dz / d) * pushLen };
      }
    }
  }
  return null;
}
