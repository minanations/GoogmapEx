import * as THREE from 'three';
import {
  SPH_PARTICLE_COUNT,
  type SphFluidSystem,
  type TerrainHeightSampler,
} from './sphFluid';

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _slopeNormal = new THREE.Vector3();

/**
 * Unbreakable Dual-Layer Cohesive 3D Water Renderer:
 * 1) Terrain-hugging overlapping specular liquid lobes (always sits cleanly above slopes
 *    without cutting under terrain triangles or clipping on hills).
 * 2) Velocity-stretched airborne splash teardrops & shimmering meniscus foam crests.
 * 3) Translucent ripple sheen pool disc + pressurized vortex compression orb.
 */
export class SmoothWaterRenderer {
  public readonly group = new THREE.Group();

  private readonly lobeGeo: THREE.SphereGeometry;
  private readonly lobeMat: THREE.MeshPhysicalMaterial;
  private readonly lobeInstances: THREE.InstancedMesh;

  private readonly foamGeo: THREE.SphereGeometry;
  private readonly foamMat: THREE.MeshBasicMaterial;
  private readonly foamInstances: THREE.InstancedMesh;

  private readonly poolDiscGeo: THREE.CircleGeometry;
  private readonly poolDiscMat: THREE.MeshStandardMaterial;
  private readonly poolDiscMesh: THREE.Mesh;

  private readonly orbGeo: THREE.SphereGeometry;
  private readonly orbMat: THREE.MeshPhysicalMaterial;
  private readonly orbMesh: THREE.Mesh;

  private smoothCx = 0;
  private smoothCz = 0;
  private smoothSpread = 0.55;
  private initialized = false;

  constructor(isSoftwareGl: boolean) {
    // 1. Overlapping glossy water lobes (conform strictly to terrain slope & stretch with velocity)
    this.lobeGeo = new THREE.SphereGeometry(0.185, isSoftwareGl ? 10 : 14, isSoftwareGl ? 8 : 10);
    this.lobeMat = new THREE.MeshPhysicalMaterial({
      color: '#0ea5e9',
      emissive: '#0284c7',
      emissiveIntensity: 0.28,
      roughness: 0.05,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      ior: 1.333,
      envMapIntensity: 2.15,
      transparent: true,
      opacity: 0.88,
    });
    this.lobeInstances = new THREE.InstancedMesh(
      this.lobeGeo,
      this.lobeMat,
      SPH_PARTICLE_COUNT,
    );
    this.lobeInstances.frustumCulled = false;
    this.lobeInstances.castShadow = !isSoftwareGl;
    this.lobeInstances.receiveShadow = !isSoftwareGl;
    this.lobeInstances.renderOrder = 3;
    this.group.add(this.lobeInstances);

    // 2. White-cyan meniscus foam & specular crest droplets
    this.foamGeo = new THREE.SphereGeometry(0.068, 8, 6);
    this.foamMat = new THREE.MeshBasicMaterial({
      color: '#e0f7ff',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.foamInstances = new THREE.InstancedMesh(
      this.foamGeo,
      this.foamMat,
      SPH_PARTICLE_COUNT,
    );
    this.foamInstances.frustumCulled = false;
    this.foamInstances.renderOrder = 4;
    this.group.add(this.foamInstances);

    // 3. Soft reflective interior puddle sheen disc aligned to terrain normal
    this.poolDiscGeo = new THREE.CircleGeometry(1, 24);
    this.poolDiscGeo.rotateX(-Math.PI / 2);
    this.poolDiscMat = new THREE.MeshStandardMaterial({
      color: '#0284c7',
      emissive: '#0369a1',
      emissiveIntensity: 0.35,
      roughness: 0.04,
      metalness: 0.25,
      envMapIntensity: 2.0,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.poolDiscMesh = new THREE.Mesh(this.poolDiscGeo, this.poolDiscMat);
    this.poolDiscMesh.renderOrder = 2;
    this.group.add(this.poolDiscMesh);

    // 4. Pressurized compression orb (Hold Left-Click / F)
    this.orbGeo = new THREE.SphereGeometry(0.26, 20, 16);
    this.orbMat = new THREE.MeshPhysicalMaterial({
      color: '#67e8f9',
      emissive: '#0ea5e9',
      emissiveIntensity: 0.55,
      roughness: 0.04,
      metalness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      ior: 1.333,
      envMapIntensity: 2.4,
      transparent: true,
      opacity: 0.92,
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

    if (!this.initialized) {
      this.smoothCx = summary.cx;
      this.smoothCz = summary.cz;
      this.smoothSpread = summary.spreadMeters;
      this.initialized = true;
    } else {
      const follow = 1 - Math.exp(-16 * dt);
      this.smoothCx = THREE.MathUtils.lerp(this.smoothCx, summary.cx, follow);
      this.smoothCz = THREE.MathUtils.lerp(this.smoothCz, summary.cz, follow);
      this.smoothSpread = THREE.MathUtils.lerp(
        this.smoothSpread,
        Math.max(0.32, summary.spreadMeters),
        follow,
      );
    }

    const compShrink = 1 - sph.compressionCharge * 0.52;
    let foamCount = 0;

    for (let i = 0; i < sph.count; i++) {
      const ppx = sph.px[i];
      const ppy = sph.py[i];
      const ppz = sph.pz[i];
      const pvx = sph.vx[i];
      const pvy = sph.vy[i];
      const pvz = sph.vz[i];

      const gy = getTerrainHeight(ppx, ppz);
      const heightAbove = ppy - gy;
      const horizSpeed = Math.hypot(pvx, pvz);
      const speed3D = Math.hypot(pvx, pvy, pvz);
      const waveBob =
        Math.sin(ppx * 4.5 + elapsedSec * 5.2 + i * 0.25) *
        Math.cos(ppz * 4.2 - elapsedSec * 4.6) *
        0.018;

      if (heightAbove > 0.16) {
        // Airborne teardrop stretched along 3D velocity vector
        _pos.set(ppx, ppy, ppz);
        if (speed3D > 0.4) {
          _vel.set(pvx / speed3D, pvy / speed3D, pvz / speed3D);
          _quat.setFromUnitVectors(_up, _vel);
          const stretch = Math.min(2.1, 0.85 + speed3D * 0.12);
          const squash = 0.52 / Math.sqrt(stretch);
          _scale.set(squash, stretch * 0.55, squash);
        } else {
          _quat.identity();
          _scale.set(0.45, 0.45, 0.45);
        }
      } else {
        // Grounded flowing liquid lobe tilted flush to local terrain slope!
        const eps = 0.25;
        const hx = getTerrainHeight(ppx - eps, ppz) - getTerrainHeight(ppx + eps, ppz);
        const hz = getTerrainHeight(ppx, ppz - eps) - getTerrainHeight(ppx, ppz + eps);
        _slopeNormal.set(hx, 2 * eps, hz).normalize();
        _quat.setFromUnitVectors(_up, _slopeNormal);

        if (horizSpeed > 0.5) {
          // Rotate forward stretch around slope normal
          const flowYaw = Math.atan2(pvx, pvz);
          const stretch = Math.min(1.85, 1.0 + horizSpeed * 0.085);
          _vel.set(Math.sin(flowYaw), 0, Math.cos(flowYaw));
          // Stretch pancake along motion
          _scale.set(
            (1.18 / Math.sqrt(stretch)) * compShrink,
            (0.38 + waveBob * 1.4) * compShrink,
            1.18 * stretch * compShrink,
          );
        } else {
          _scale.set(
            (1.22 + waveBob) * compShrink,
            (0.36 + waveBob * 1.5) * compShrink,
            (1.22 - waveBob) * compShrink,
          );
        }
        _pos.set(ppx, Math.max(gy + 0.065, ppy + 0.025) + waveBob * 0.45, ppz);
      }

      _mat.compose(_pos, _quat, _scale);
      this.lobeInstances.setMatrixAt(i, _mat);

      // Add bright foam crests on leading splashes, fast streams, or half of droplets
      if ((heightAbove > 0.16 || horizSpeed > 1.8 || i % 3 === 0) && foamCount < SPH_PARTICLE_COUNT) {
        _pos.y += 0.055;
        const fSize = Math.min(1.3, 0.55 + horizSpeed * 0.08 + (heightAbove > 0.16 ? 0.35 : 0));
        _scale.set(fSize, fSize * 0.6, fSize);
        _mat.compose(_pos, _quat, _scale);
        this.foamInstances.setMatrixAt(foamCount++, _mat);
      }
    }

    this.lobeInstances.instanceMatrix.needsUpdate = true;
    this.foamInstances.count = foamCount;
    this.foamInstances.visible = foamCount > 0;
    if (foamCount > 0) {
      this.foamInstances.instanceMatrix.needsUpdate = true;
    }

    // Terrain-hugging center sheen disc
    const gyC = getTerrainHeight(this.smoothCx, this.smoothCz);
    const epsC = 0.45;
    _slopeNormal
      .set(
        getTerrainHeight(this.smoothCx - epsC, this.smoothCz) -
          getTerrainHeight(this.smoothCx + epsC, this.smoothCz),
        2 * epsC,
        getTerrainHeight(this.smoothCx, this.smoothCz - epsC) -
          getTerrainHeight(this.smoothCx, this.smoothCz + epsC),
      )
      .normalize();
    this.poolDiscMesh.position.set(this.smoothCx, gyC + 0.045, this.smoothCz);
    this.poolDiscMesh.quaternion.setFromUnitVectors(_up, _slopeNormal);
    const poolRadius = Math.max(0.45, this.smoothSpread * 1.15) * compShrink;
    this.poolDiscMesh.scale.set(poolRadius, 1, poolRadius);
    this.poolDiscMat.opacity = summary.groundedRatio * 0.45 * (1 - sph.compressionCharge * 0.7);
    this.poolDiscMesh.visible = summary.groundedRatio > 0.15;

    this.lobeMat.emissiveIntensity =
      0.26 + Math.min(0.28, summary.speed * 0.025) + sph.compressionCharge * 0.65;

    // Trembling pressurized compression orb
    if (sph.compressionCharge > 0.04) {
      const c = sph.compressionCharge;
      this.orbMesh.visible = true;
      this.orbMesh.position.set(summary.cx, gyC + 0.22 + c * 0.2, summary.cz);
      const pulse = 1 + Math.sin(elapsedSec * (14 + c * 22)) * (0.04 + c * 0.07);
      const orbScale = THREE.MathUtils.lerp(0.4, 1.55, Math.sqrt(c)) * pulse;
      this.orbMesh.scale.set(orbScale, orbScale * (0.86 + c * 0.14), orbScale);
      this.orbMat.emissiveIntensity = 0.45 + c * 1.4;
      this.orbMat.color.set(c > 0.72 ? '#e0f2fe' : '#38bdf8');
    } else {
      this.orbMesh.visible = false;
    }
  }

  public dispose(): void {
    this.lobeGeo.dispose();
    this.lobeMat.dispose();
    this.foamGeo.dispose();
    this.foamMat.dispose();
    this.poolDiscGeo.dispose();
    this.poolDiscMat.dispose();
    this.orbGeo.dispose();
    this.orbMat.dispose();
  }
}
