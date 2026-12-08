import * as THREE from 'three';
import { latLngToLocal } from '../types/world';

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

// Shared multi-part procedural geometries (bottom-center rooted at y = 0, real 7m-13m tree scale)
const TRUNK_GEO = new THREE.CylinderGeometry(0.2, 0.36, 3.6, 8);
TRUNK_GEO.translate(0, 1.8, 0);

const BROADLEAF_LOWER_GEO = new THREE.DodecahedronGeometry(2.25, 1);
BROADLEAF_LOWER_GEO.scale(1.08, 0.86, 1.05);
BROADLEAF_LOWER_GEO.translate(0, 4.9, 0);

const BROADLEAF_UPPER_GEO = new THREE.DodecahedronGeometry(1.68, 1);
BROADLEAF_UPPER_GEO.scale(1.0, 0.9, 0.96);
BROADLEAF_UPPER_GEO.translate(0.35, 6.5, -0.22);

const PINE_LOWER_GEO = new THREE.ConeGeometry(2.15, 3.4, 8);
PINE_LOWER_GEO.translate(0, 4.1, 0);

const PINE_MID_GEO = new THREE.ConeGeometry(1.68, 3.1, 8);
PINE_MID_GEO.translate(0, 5.9, 0);

const PINE_TOP_GEO = new THREE.ConeGeometry(1.12, 2.6, 8);
PINE_TOP_GEO.translate(0, 7.6, 0);

const SHARED_TRUNK_MAT = new THREE.MeshStandardMaterial({
  color: '#5c4028',
  roughness: 0.94,
  metalness: 0.02,
  envMapIntensity: 0.35,
});

const SHARED_BROADLEAF_MAT = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  roughness: 0.8,
  metalness: 0.02,
  envMapIntensity: 0.45,
});

const SHARED_PINE_MAT = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  roughness: 0.84,
  metalness: 0.02,
  envMapIntensity: 0.4,
});

const BROADLEAF_TINTS = [
  new THREE.Color('#3b7a38'),
  new THREE.Color('#4d8b3c'),
  new THREE.Color('#2f6a34'),
  new THREE.Color('#5b9441'),
  new THREE.Color('#3f7f45'),
];

const PINE_TINTS = [
  new THREE.Color('#1f4e36'),
  new THREE.Color('#275c3e'),
  new THREE.Color('#1a422e'),
  new THREE.Color('#2f6845'),
];

const _dummy = new THREE.Object3D();

export async function fetchTileTrees(
  lat: number,
  lng: number,
  zoom = 19,
): Promise<RawMapTree[]> {
  try {
    const resp = await fetch(`/api/maps/trees?lat=${lat}&lng=${lng}&zoom=${zoom}`);
    if (!resp.ok) return [];
    const data = (await resp.json()) as { trees?: RawMapTree[] };
    return Array.isArray(data.trees) ? data.trees : [];
  } catch {
    return [];
  }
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
    const wy = getTerrainHeight(wx, wz) - 0.14;
    const yaw = ((Math.abs(t.lat * 10000 + t.lon * 10000) * 1.618) % 1) * Math.PI * 2;
    const scale = Math.max(0.65, Math.min(1.5, t.scale || 1));

    // Automatically favor pine conifers at alpine elevation (>950m) unless explicitly broadleaf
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

  // Shared trunks across both tree archetypes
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
