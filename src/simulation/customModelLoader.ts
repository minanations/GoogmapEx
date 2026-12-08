import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

export interface LoadedCustomModel {
  name: string;
  object: THREE.Group;
  animations: THREE.AnimationClip[];
  baseScale: number;
  meshCount: number;
}

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');

function prepareNormalizedWrapper(
  rawObj: THREE.Object3D,
  name: string,
  animations: THREE.AnimationClip[],
  targetHeightMeters = 1.78,
): LoadedCustomModel {
  let meshCount = 0;
  rawObj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshCount++;
      child.castShadow = true;
      child.receiveShadow = true;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (m && 'envMapIntensity' in m) {
          (m as THREE.MeshStandardMaterial).envMapIntensity = 1.1;
        }
      }
    }
  });

  rawObj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rawObj);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(0.001, size.y, Math.max(size.x, size.z) * 0.72);
  const baseScale = targetHeightMeters / maxDim;

  const wrapper = new THREE.Group();
  rawObj.scale.multiplyScalar(baseScale);
  rawObj.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(rawObj);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);

  // Center X/Z at origin and ground the lowest vertex cleanly at Y = 0
  rawObj.position.x -= scaledCenter.x;
  rawObj.position.z -= scaledCenter.z;
  rawObj.position.y -= scaledBox.min.y;

  wrapper.add(rawObj);

  return {
    name,
    object: wrapper,
    animations,
    baseScale,
    meshCount,
  };
}

export async function loadCustom3DModelFromFile(
  file: File,
  targetHeightMeters = 1.78,
): Promise<LoadedCustomModel> {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const blobUrl = URL.createObjectURL(file);

  try {
    if (ext === 'glb' || ext === 'gltf') {
      const loader = new GLTFLoader();
      loader.setDRACOLoader(dracoLoader);
      const gltf = await new Promise<{
        scene: THREE.Group;
        animations: THREE.AnimationClip[];
      }>((resolve, reject) => {
        loader.load(blobUrl, resolve, undefined, reject);
      });
      return prepareNormalizedWrapper(
        gltf.scene,
        file.name,
        gltf.animations || [],
        targetHeightMeters,
      );
    }

    if (ext === 'obj') {
      const loader = new OBJLoader();
      const obj = await new Promise<THREE.Group>((resolve, reject) => {
        loader.load(blobUrl, resolve, undefined, reject);
      });
      return prepareNormalizedWrapper(obj, file.name, [], targetHeightMeters);
    }

    if (ext === 'fbx') {
      const loader = new FBXLoader();
      const fbx = await new Promise<THREE.Group>((resolve, reject) => {
        loader.load(blobUrl, resolve, undefined, reject);
      });
      return prepareNormalizedWrapper(
        fbx,
        file.name,
        fbx.animations || [],
        targetHeightMeters,
      );
    }

    throw new Error('Unsupported format. Please upload a .glb, .gltf, .obj, or .fbx 3D model.');
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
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
        mat.dispose();
      }
    }
  });
}
