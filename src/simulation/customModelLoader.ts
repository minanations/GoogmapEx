import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

export const SUPPORTED_3D_MODEL_EXTENSIONS = [
  'glb',
  'gltf',
  'obj',
  'fbx',
  'dae',
  'stl',
  'ply',
  'zip',
] as const;

export const SUPPORTED_FORMATS_LABEL =
  '.glb, .gltf (+ .bin/textures), .obj (+ .mtl/textures), .fbx, .dae, .stl, .ply, or .zip';

export interface LoadedCustomModel {
  name: string;
  object: THREE.Group;
  animations: THREE.AnimationClip[];
  shaderMaterials: THREE.ShaderMaterial[];
  baseScale: number;
  meshCount: number;
}

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');

interface VirtualAssetEntry {
  key: string;
  name: string;
  blobUrl: string;
  file: File;
}

function normalizeAssetPath(raw: string): string {
  let clean = raw.trim().replace(/\\/g, '/');
  // Strip blob:http://origin/ or http(s)://origin/ prefix that loaders prepend to relative URIs
  clean = clean.replace(/^blob:https?:\/\/[^/]+\//i, '');
  clean = clean.replace(/^https?:\/\/[^/]+\//i, '');
  clean = clean.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Keep original if malformed URI sequence
  }
  // Remove query/hash suffixes if any
  const qIdx = clean.indexOf('?');
  if (qIdx >= 0) clean = clean.slice(0, qIdx);
  const hIdx = clean.indexOf('#');
  if (hIdx >= 0) clean = clean.slice(0, hIdx);
  return clean.toLowerCase();
}

function getBaseName(pathStr: string): string {
  const norm = normalizeAssetPath(pathStr);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function configureTextureDefaults(tex: THREE.Texture | null | undefined, isColorMap: boolean) {
  if (!tex) return;
  tex.colorSpace = isColorMap ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.max(tex.anisotropy || 1, 8);
  tex.needsUpdate = true;
}

function normalizeMaterialTexturesAndShaders(
  mat: THREE.Material,
  geometry: THREE.BufferGeometry,
  shaderCollector: THREE.ShaderMaterial[],
) {
  if (mat instanceof THREE.ShaderMaterial) {
    if (!shaderCollector.includes(mat)) {
      shaderCollector.push(mat);
    }
    if (mat.uniforms) {
      for (const uniform of Object.values(mat.uniforms)) {
        if (uniform && uniform.value instanceof THREE.Texture) {
          uniform.value.anisotropy = Math.max(uniform.value.anisotropy || 1, 8);
          uniform.value.needsUpdate = true;
        }
      }
    }
    return;
  }

  const pbr = mat as THREE.MeshStandardMaterial & {
    specularMap?: THREE.Texture | null;
    gradientMap?: THREE.Texture | null;
  };

  configureTextureDefaults(pbr.map, true);
  configureTextureDefaults(pbr.emissiveMap, true);
  configureTextureDefaults(pbr.normalMap, false);
  configureTextureDefaults(pbr.roughnessMap, false);
  configureTextureDefaults(pbr.metalnessMap, false);
  configureTextureDefaults(pbr.aoMap, false);
  configureTextureDefaults(pbr.bumpMap, false);
  configureTextureDefaults(pbr.displacementMap, false);
  configureTextureDefaults(pbr.alphaMap, false);
  configureTextureDefaults(pbr.specularMap, false);

  if (!pbr.map && geometry.getAttribute('color')) {
    mat.vertexColors = true;
  }

  if ('envMapIntensity' in pbr && typeof pbr.envMapIntensity === 'number') {
    pbr.envMapIntensity = Math.max(0.85, pbr.envMapIntensity || 1.05);
  }

  if (pbr.alphaTest > 0 || pbr.alphaMap) {
    mat.side = THREE.DoubleSide;
  }

  mat.needsUpdate = true;
}

function computeSafeObjectBounds(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  box.getSize(size);
  if (
    !box.isEmpty() &&
    Number.isFinite(size.x) &&
    Number.isFinite(size.y) &&
    Number.isFinite(size.z) &&
    size.length() > 1e-5
  ) {
    return box;
  }

  // Fallback for SkinnedMesh / custom geometry where Box3.setFromObject reports empty
  const fallbackBox = new THREE.Box3();
  const v = new THREE.Vector3();
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry) {
      const pos = child.geometry.getAttribute('position');
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
        if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
          fallbackBox.expandByPoint(v);
        }
      }
    }
  });
  return fallbackBox;
}

function prepareNormalizedWrapper(
  rawObj: THREE.Object3D,
  name: string,
  animations: THREE.AnimationClip[],
  targetHeightMeters = 1.78,
): LoadedCustomModel {
  let meshCount = 0;
  const shaderMaterials: THREE.ShaderMaterial[] = [];

  rawObj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshCount++;
      child.castShadow = true;
      child.receiveShadow = true;
      if (!child.geometry.getAttribute('normal')) {
        child.geometry.computeVertexNormals();
      }
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m) continue;
        normalizeMaterialTexturesAndShaders(m, child.geometry, shaderMaterials);
      }
    }
  });

  const box = computeSafeObjectBounds(rawObj);
  const size = new THREE.Vector3();
  box.getSize(size);

  const maxDim = Math.max(0.001, size.y, Math.max(size.x, size.z) * 0.72);
  const baseScale = Number.isFinite(targetHeightMeters / maxDim)
    ? targetHeightMeters / maxDim
    : 1;

  const wrapper = new THREE.Group();
  rawObj.scale.multiplyScalar(baseScale);
  rawObj.updateMatrixWorld(true);

  const scaledBox = computeSafeObjectBounds(rawObj);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);

  // Center X/Z at origin and ground the lowest vertex cleanly at Y = 0
  if (Number.isFinite(scaledCenter.x)) rawObj.position.x -= scaledCenter.x;
  if (Number.isFinite(scaledCenter.z)) rawObj.position.z -= scaledCenter.z;
  if (Number.isFinite(scaledBox.min.y)) rawObj.position.y -= scaledBox.min.y;

  wrapper.add(rawObj);

  return {
    name,
    object: wrapper,
    animations,
    shaderMaterials,
    baseScale,
    meshCount,
  };
}

function guessMimeType(filename: string): string {
  const ext = getBaseName(filename).split('.').pop() || '';
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gltf':
      return 'model/gltf+json';
    case 'glb':
      return 'model/gltf-binary';
    default:
      return 'application/octet-stream';
  }
}

async function expandSelectedFiles(rawFiles: File[]): Promise<VirtualAssetEntry[]> {
  const entries: VirtualAssetEntry[] = [];

  for (const file of rawFiles) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext === 'zip') {
      const buf = new Uint8Array(await file.arrayBuffer());
      const archive = unzipSync(buf);
      for (const [entryPath, bytes] of Object.entries(archive)) {
        if (entryPath.endsWith('/') || entryPath.startsWith('__MACOSX/')) continue;
        const mime = guessMimeType(entryPath);
        const copyBytes = new Uint8Array(bytes.byteLength);
        copyBytes.set(bytes);
        const innerFile = new File([copyBytes], entryPath, { type: mime });
        entries.push({
          key: normalizeAssetPath(entryPath),
          name: entryPath,
          blobUrl: URL.createObjectURL(innerFile),
          file: innerFile,
        });
      }
    } else {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      entries.push({
        key: normalizeAssetPath(rel),
        name: file.name,
        blobUrl: URL.createObjectURL(file),
        file,
      });
    }
  }

  return entries;
}

const MODEL_PRIORITY: Record<string, number> = {
  glb: 1,
  gltf: 2,
  fbx: 3,
  dae: 4,
  obj: 5,
  ply: 6,
  stl: 7,
};

export async function loadCustom3DModelsFromFiles(
  filesInput: FileList | File[],
  targetHeightMeters = 1.78,
): Promise<LoadedCustomModel> {
  const rawFiles = Array.from(filesInput || []);
  if (rawFiles.length === 0) {
    throw new Error(`No 3D file provided. Supported formats: ${SUPPORTED_FORMATS_LABEL}.`);
  }

  const assets = await expandSelectedFiles(rawFiles);
  const blobUrlSet = new Set<string>(assets.map((a) => a.blobUrl));
  const byExactPath = new Map<string, string>();
  const byBaseName = new Map<string, string>();

  for (const asset of assets) {
    byExactPath.set(asset.key, asset.blobUrl);
    byBaseName.set(getBaseName(asset.key), asset.blobUrl);
  }

  // Pick main 3D scene file
  const modelCandidates = assets
    .map((a) => {
      const ext = (getBaseName(a.key).split('.').pop() || '').toLowerCase();
      return { asset: a, ext, rank: MODEL_PRIORITY[ext] ?? 999 };
    })
    .filter((c) => c.rank < 999)
    .sort((a, b) => a.rank - b.rank);

  if (modelCandidates.length === 0) {
    for (const a of assets) URL.revokeObjectURL(a.blobUrl);
    throw new Error(`Unsupported file format. Supported 3D formats: ${SUPPORTED_FORMATS_LABEL}.`);
  }

  const primary = modelCandidates[0];
  const primaryExt = primary.ext;

  const manager = new THREE.LoadingManager();
  manager.addHandler(/\.tga$/i, new TGALoader(manager));
  manager.setURLModifier((url) => {
    if (blobUrlSet.has(url)) return url;
    const norm = normalizeAssetPath(url);
    if (byExactPath.has(norm)) {
      return byExactPath.get(norm)!;
    }
    const base = getBaseName(norm);
    if (byBaseName.has(base)) {
      return byBaseName.get(base)!;
    }
    return url;
  });

  // Track manager finish so async texture images finish decoding before blob URLs are revoked
  let resolveManagerDone: (() => void) | null = null;
  const managerDonePromise = new Promise<void>((resolve) => {
    resolveManagerDone = resolve;
  });
  let managerFinished = false;
  manager.onLoad = () => {
    managerFinished = true;
    resolveManagerDone?.();
  };
  manager.onError = () => {
    managerFinished = true;
    resolveManagerDone?.();
  };

  try {
    if (primaryExt === 'glb' || primaryExt === 'gltf') {
      const loader = new GLTFLoader(manager);
      loader.setDRACOLoader(dracoLoader);
      const gltf = await new Promise<{
        scene: THREE.Group;
        animations: THREE.AnimationClip[];
      }>((resolve, reject) => {
        loader.load(primary.asset.blobUrl, resolve, undefined, reject);
      });
      await Promise.race([
        managerDonePromise,
        new Promise<void>((r) => window.setTimeout(r, 1200)),
      ]);
      return prepareNormalizedWrapper(
        gltf.scene,
        getBaseName(primary.asset.name),
        gltf.animations || [],
        targetHeightMeters,
      );
    }

    if (primaryExt === 'obj') {
      const loader = new OBJLoader(manager);
      // Look for sibling .mtl file
      const mtlAsset =
        assets.find((a) => getBaseName(a.key).endsWith('.mtl')) || null;
      if (mtlAsset) {
        const mtlLoader = new MTLLoader(manager);
        const materials = await new Promise<MTLLoader.MaterialCreator>((resolve, reject) => {
          mtlLoader.load(mtlAsset.blobUrl, resolve, undefined, reject);
        });
        materials.preload();
        loader.setMaterials(materials);
      }
      const obj = await new Promise<THREE.Group>((resolve, reject) => {
        loader.load(primary.asset.blobUrl, resolve, undefined, reject);
      });
      await Promise.race([
        managerDonePromise,
        new Promise<void>((r) => window.setTimeout(r, 1200)),
      ]);
      return prepareNormalizedWrapper(
        obj,
        getBaseName(primary.asset.name),
        [],
        targetHeightMeters,
      );
    }

    if (primaryExt === 'fbx') {
      const loader = new FBXLoader(manager);
      const fbx = await new Promise<THREE.Group>((resolve, reject) => {
        loader.load(primary.asset.blobUrl, resolve, undefined, reject);
      });
      await Promise.race([
        managerDonePromise,
        new Promise<void>((r) => window.setTimeout(r, 1200)),
      ]);
      return prepareNormalizedWrapper(
        fbx,
        getBaseName(primary.asset.name),
        fbx.animations || [],
        targetHeightMeters,
      );
    }

    if (primaryExt === 'dae') {
      const loader = new ColladaLoader(manager);
      const dae = await new Promise<{
        scene: THREE.Scene;
        animations?: THREE.AnimationClip[];
      }>((resolve, reject) => {
        loader.load(primary.asset.blobUrl, resolve as (data: unknown) => void, undefined, reject);
      });
      await Promise.race([
        managerDonePromise,
        new Promise<void>((r) => window.setTimeout(r, 1200)),
      ]);
      const colladaScene = dae.scene;
      // Extract animations attached inside collada scene if any
      const clips =
        dae.animations ||
        (colladaScene as unknown as { animations?: THREE.AnimationClip[] }).animations ||
        [];
      return prepareNormalizedWrapper(
        colladaScene,
        getBaseName(primary.asset.name),
        clips,
        targetHeightMeters,
      );
    }

    if (primaryExt === 'stl') {
      const loader = new STLLoader(manager);
      const geo = await new Promise<THREE.BufferGeometry>((resolve, reject) => {
        loader.load(primary.asset.blobUrl, resolve, undefined, reject);
      });
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        roughness: 0.48,
        metalness: 0.18,
        vertexColors: Boolean(geo.getAttribute('color')),
      });
      const mesh = new THREE.Mesh(geo, mat);
      const group = new THREE.Group();
      group.add(mesh);
      return prepareNormalizedWrapper(
        group,
        getBaseName(primary.asset.name),
        [],
        targetHeightMeters,
      );
    }

    if (primaryExt === 'ply') {
      const loader = new PLYLoader(manager);
      const geo = await new Promise<THREE.BufferGeometry>((resolve, reject) => {
        loader.load(primary.asset.blobUrl, resolve, undefined, reject);
      });
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        roughness: 0.52,
        metalness: 0.14,
        vertexColors: Boolean(geo.getAttribute('color')),
      });
      const mesh = new THREE.Mesh(geo, mat);
      const group = new THREE.Group();
      group.add(mesh);
      return prepareNormalizedWrapper(
        group,
        getBaseName(primary.asset.name),
        [],
        targetHeightMeters,
      );
    }

    throw new Error(`Unsupported file format. Supported 3D formats: ${SUPPORTED_FORMATS_LABEL}.`);
  } finally {
    // Allow brief grace period if images are still decoding to GPU before revoking Blob URLs
    const delayMs = managerFinished ? 1500 : 4000;
    window.setTimeout(() => {
      for (const url of blobUrlSet) {
        URL.revokeObjectURL(url);
      }
    }, delayMs);
  }
}

export async function loadCustom3DModelFromFile(
  file: File,
  targetHeightMeters = 1.78,
): Promise<LoadedCustomModel> {
  return loadCustom3DModelsFromFiles([file], targetHeightMeters);
}

export function disposeObject3DTree(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry?.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (!mat) continue;
        const std = mat as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        std.metalnessMap?.dispose();
        std.emissiveMap?.dispose();
        std.aoMap?.dispose();
        std.bumpMap?.dispose();
        std.alphaMap?.dispose();
        if (mat instanceof THREE.ShaderMaterial && mat.uniforms) {
          for (const u of Object.values(mat.uniforms)) {
            if (u && u.value instanceof THREE.Texture) {
              u.value.dispose();
            }
          }
        }
        mat.dispose();
      }
    }
  });
}
