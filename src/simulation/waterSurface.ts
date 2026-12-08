import * as THREE from 'three';
import {
  SPH_PARTICLE_COUNT,
  type SphFluidSystem,
  type TerrainHeightSampler,
} from './sphFluid';

const GRID_SEG = 42;
const GRID_VERTS = (GRID_SEG + 1) * (GRID_SEG + 1);

const _dropPos = new THREE.Vector3();
const _dropVel = new THREE.Vector3();
const _dropUp = new THREE.Vector3(0, 1, 0);
const _dropQuat = new THREE.Quaternion();
const _dropScale = new THREE.Vector3();
const _dropMat = new THREE.Matrix4();

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Terrain-conforming Gaussian-metaball liquid surface + velocity-stretched airborne droplets
 * + trembling pressurized compression orb. Replaces coarse voxel MarchingCubes so water
 * flows smoothly over hills, roads, and curbs without stair-stepping or polygon popping.
 */
export class SmoothWaterRenderer {
  public readonly group = new THREE.Group();

  private readonly surfaceGeo: THREE.BufferGeometry;
  private readonly surfaceMat: THREE.MeshPhysicalMaterial;
  private readonly surfaceMesh: THREE.Mesh;

  private readonly posAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly foamAttr: THREE.BufferAttribute;
  private readonly densityField = new Float32Array(GRID_VERTS);

  private readonly dropletGeo: THREE.SphereGeometry;
  private readonly dropletMat: THREE.MeshPhysicalMaterial;
  private readonly dropletInstances: THREE.InstancedMesh;

  private readonly orbGeo: THREE.SphereGeometry;
  private readonly orbMat: THREE.MeshPhysicalMaterial;
  private readonly orbMesh: THREE.Mesh;

  private smoothHalfSpan = 0.85;
  private smoothCx = 0;
  private smoothCz = 0;
  private initializedCenter = false;

  constructor(isSoftwareGl: boolean) {
    // 1. Build 42x42 dynamic terrain-hugging liquid surface mesh
    const plane = new THREE.PlaneGeometry(1, 1, GRID_SEG, GRID_SEG);
    plane.rotateX(-Math.PI / 2);
    this.surfaceGeo = plane;

    this.posAttr = this.surfaceGeo.attributes.position as THREE.BufferAttribute;
    const alphas = new Float32Array(GRID_VERTS);
    const foams = new Float32Array(GRID_VERTS);
    this.alphaAttr = new THREE.BufferAttribute(alphas, 1);
    this.foamAttr = new THREE.BufferAttribute(foams, 1);
    this.surfaceGeo.setAttribute('aWaterAlpha', this.alphaAttr);
    this.surfaceGeo.setAttribute('aWaterFoam', this.foamAttr);

    this.surfaceMat = new THREE.MeshPhysicalMaterial({
      color: '#0ea5e9',
      emissive: '#0284c7',
      emissiveIntensity: 0.24,
      roughness: 0.04,
      metalness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      ior: 1.333,
      reflectivity: 0.98,
      envMapIntensity: 2.35,
      transparent: true,
      opacity: 0.92,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });

    this.surfaceMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aWaterAlpha;
           attribute float aWaterFoam;
           varying float vWaterAlpha;
           varying float vWaterFoam;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vWaterAlpha = aWaterAlpha;
           vWaterFoam = aWaterFoam;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying float vWaterAlpha;
           varying float vWaterFoam;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           if (vWaterAlpha < 0.02) discard;
           vec3 deepAqua = vec3(0.02, 0.56, 0.88);
           vec3 shallowCyan = vec3(0.26, 0.88, 0.98);
           vec3 meniscusRim = vec3(0.76, 0.97, 1.0);
           diffuseColor.rgb = mix(deepAqua, shallowCyan, clamp(vWaterFoam * 1.15, 0.0, 1.0));
           diffuseColor.rgb = mix(diffuseColor.rgb, meniscusRim, smoothstep(0.58, 0.95, vWaterFoam) * 0.52);
           diffuseColor.a *= vWaterAlpha;`,
        );
    };

    this.surfaceMesh = new THREE.Mesh(this.surfaceGeo, this.surfaceMat);
    this.surfaceMesh.frustumCulled = false;
    this.surfaceMesh.receiveShadow = !isSoftwareGl;
    this.surfaceMesh.renderOrder = 3;
    this.group.add(this.surfaceMesh);

    // 2. Airborne velocity-stretched splash droplets
    this.dropletGeo = new THREE.SphereGeometry(0.044, 12, 10);
    this.dropletMat = new THREE.MeshPhysicalMaterial({
      color: '#38bdf8',
      emissive: '#0284c7',
      emissiveIntensity: 0.32,
      roughness: 0.04,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      ior: 1.333,
      envMapIntensity: 2.35,
      transparent: true,
      opacity: 0.9,
    });
    this.dropletInstances = new THREE.InstancedMesh(
      this.dropletGeo,
      this.dropletMat,
      SPH_PARTICLE_COUNT,
    );
    this.dropletInstances.frustumCulled = false;
    this.dropletInstances.castShadow = !isSoftwareGl;
    this.group.add(this.dropletInstances);

    // 3. Smooth 3D Pressurized Compression Orb (Hold Left-Click)
    this.orbGeo = new THREE.SphereGeometry(0.22, 24, 18);
    this.orbMat = new THREE.MeshPhysicalMaterial({
      color: '#67e8f9',
      emissive: '#0ea5e9',
      emissiveIntensity: 0.55,
      roughness: 0.04,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      ior: 1.333,
      envMapIntensity: 2.5,
      transparent: true,
      opacity: 0.93,
    });
    this.orbMesh = new THREE.Mesh(this.orbGeo, this.orbMat);
    this.orbMesh.visible = false;
    this.orbMesh.castShadow = !isSoftwareGl;
    this.group.add(this.orbMesh);
  }

  public update(
    sph: SphFluidSystem,
    getTerrainHeight: TerrainHeightSampler,
    elapsedSec: number,
    dt: number,
  ): void {
    const summary = sph.summary;

    if (!this.initializedCenter) {
      this.smoothCx = summary.cx;
      this.smoothCz = summary.cz;
      this.initializedCenter = true;
    } else {
      const followAlpha = 1 - Math.exp(-18 * dt);
      this.smoothCx = THREE.MathUtils.lerp(this.smoothCx, summary.cx, followAlpha);
      this.smoothCz = THREE.MathUtils.lerp(this.smoothCz, summary.cz, followAlpha);
    }

    const targetHalfSpan = THREE.MathUtils.clamp(
      summary.maxRadiusMeters + 0.42,
      0.78,
      2.85,
    );
    this.smoothHalfSpan = THREE.MathUtils.lerp(
      this.smoothHalfSpan,
      targetHalfSpan,
      1 - Math.exp(-9 * dt),
    );

    const cx = this.smoothCx;
    const cz = this.smoothCz;
    const span = this.smoothHalfSpan * 2;
    const startX = cx - this.smoothHalfSpan;
    const startZ = cz - this.smoothHalfSpan;
    const step = span / GRID_SEG;

    // Kernel radius scales slightly so a puddle keeps an unbroken, glossy liquid pool
    const kernelR = THREE.MathUtils.lerp(0.27, 0.22, sph.compressionCharge);
    const kernelR2 = kernelR * kernelR;
    const isoLow = 1.15;
    const isoFull = 2.65;

    this.densityField.fill(0);

    // Deposit Gaussian/quartic kernels onto the local surface grid (fast bounding box per particle)
    let splashCount = 0;
    for (let i = 0; i < sph.count; i++) {
      const ppx = sph.px[i];
      const ppy = sph.py[i];
      const ppz = sph.pz[i];
      const pvx = sph.vx[i];
      const pvy = sph.vy[i];
      const pvz = sph.vz[i];

      const gyP = getTerrainHeight(ppx, ppz);
      const heightAbove = ppy - gyP;

      // Grounded & near-ground particles feed the terrain-hugging continuous water sheet
      const sheetWeight = 1 - smoothstep(0.14, 0.42, heightAbove);
      if (sheetWeight > 0.02) {
        const minC = Math.max(0, Math.floor((ppx - kernelR - startX) / step));
        const maxC = Math.min(GRID_SEG, Math.ceil((ppx + kernelR - startX) / step));
        const minR = Math.max(0, Math.floor((ppz - kernelR - startZ) / step));
        const maxR = Math.min(GRID_SEG, Math.ceil((ppz + kernelR - startZ) / step));

        for (let r = minR; r <= maxR; r++) {
          const wz = startZ + r * step;
          const dz = wz - ppz;
          const dz2 = dz * dz;
          const rowOff = r * (GRID_SEG + 1);
          for (let c = minC; c <= maxC; c++) {
            const wx = startX + c * step;
            const dx = wx - ppx;
            const d2 = dx * dx + dz2;
            if (d2 < kernelR2) {
              const q = 1 - d2 / kernelR2;
              this.densityField[rowOff + c] += q * q * sheetWeight;
            }
          }
        }
      }

      // Airborne droplets (splashes, jumps, explosions) render as velocity-stretched teardrops
      const speed3D = Math.hypot(pvx, pvy, pvz);
      const isAirborne = heightAbove > 0.14 || (sph.grounded[i] === 0 && speed3D > 2.2);
      const outsideWindow =
        Math.abs(ppx - cx) > this.smoothHalfSpan - 0.1 ||
        Math.abs(ppz - cz) > this.smoothHalfSpan - 0.1;

      if ((isAirborne || outsideWindow) && splashCount < SPH_PARTICLE_COUNT) {
        _dropPos.set(ppx, Math.max(gyP + 0.03, ppy), ppz);
        if (speed3D > 0.6) {
          _dropVel.set(pvx / speed3D, pvy / speed3D, pvz / speed3D);
          _dropQuat.setFromUnitVectors(_dropUp, _dropVel);
          const stretch = Math.min(2.3, 1.0 + speed3D * 0.14);
          const squash = 1 / Math.sqrt(stretch);
          _dropScale.set(squash, stretch, squash);
        } else {
          _dropQuat.identity();
          _dropScale.set(1, 1, 1);
        }
        _dropMat.compose(_dropPos, _dropQuat, _dropScale);
        this.dropletInstances.setMatrixAt(splashCount++, _dropMat);
      }
    }

    // Displace vertices strictly over exact local terrain elevation
    for (let r = 0; r <= GRID_SEG; r++) {
      const wz = startZ + r * step;
      const rowOff = r * (GRID_SEG + 1);
      for (let c = 0; c <= GRID_SEG; c++) {
        const idx = rowOff + c;
        const wx = startX + c * step;
        const d = this.densityField[idx];
        const gy = getTerrainHeight(wx, wz);

        if (d <= isoLow * 0.58) {
          this.posAttr.setXYZ(idx, wx, gy - 0.16, wz);
          this.alphaAttr.setX(idx, 0);
          this.foamAttr.setX(idx, 1);
        } else {
          const alpha = smoothstep(isoLow * 0.65, isoLow * 1.28, d);
          const depthT = THREE.MathUtils.clamp((d - isoLow) / (isoFull * 3.0), 0, 1);
          const ripple =
            Math.sin(wx * 13.0 + elapsedSec * 5.2) *
            Math.cos(wz * 12.5 - elapsedSec * 4.6) *
            (0.006 + Math.min(0.012, summary.speed * 0.0022)) *
            alpha;
          const bulge =
            (0.064 + depthT * (0.095 + sph.compressionCharge * 0.08)) * alpha + ripple;
          this.posAttr.setXYZ(idx, wx, gy + bulge, wz);
          this.alphaAttr.setX(idx, alpha * 0.9);
          this.foamAttr.setX(idx, 1 - depthT);
        }
      }
    }

    this.posAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.foamAttr.needsUpdate = true;
    this.surfaceGeo.computeVertexNormals();

    this.surfaceMat.emissiveIntensity =
      0.24 + Math.min(0.24, summary.speed * 0.024) + sph.compressionCharge * 0.7;

    this.dropletInstances.visible = splashCount > 0;
    this.dropletInstances.count = splashCount;
    if (splashCount > 0) {
      this.dropletInstances.instanceMatrix.needsUpdate = true;
    }

    // Smooth trembling pressurized core orb during 10s hold-click compression
    if (sph.compressionCharge > 0.04) {
      const gyCenter = getTerrainHeight(summary.cx, summary.cz);
      const c = sph.compressionCharge;
      this.orbMesh.visible = true;
      this.orbMesh.position.set(
        summary.cx,
        gyCenter + 0.16 + c * 0.18,
        summary.cz,
      );
      const pulse = 1 + Math.sin(elapsedSec * (14 + c * 22)) * (0.04 + c * 0.07);
      const orbScale = THREE.MathUtils.lerp(0.35, 1.42, Math.sqrt(c)) * pulse;
      this.orbMesh.scale.set(orbScale, orbScale * (0.86 + c * 0.14), orbScale);
      this.orbMat.emissiveIntensity = 0.45 + c * 1.4;
      this.orbMat.color.set(c > 0.72 ? '#e0f2fe' : '#38bdf8');
    } else {
      this.orbMesh.visible = false;
    }
  }

  public dispose(): void {
    this.surfaceGeo.dispose();
    this.surfaceMat.dispose();
    this.dropletGeo.dispose();
    this.dropletMat.dispose();
    this.orbGeo.dispose();
    this.orbMat.dispose();
  }
}
