import type { HydroPhase, WorldNode } from '../types/world';

export const SPH_PARTICLE_COUNT = 96;
export const DROPLET_BASE_RADIUS = 0.044;

const HASH_TABLE_SIZE = 256;
const HASH_MASK = HASH_TABLE_SIZE - 1;

export type TerrainHeightSampler = (x: number, z: number) => number;

export interface RoadConstraintSample {
  onRoad: boolean;
  pushX: number;
  pushZ: number;
  depthMeters: number;
}

export type RoadConstraintSampler = (x: number, z: number) => RoadConstraintSample | null;

export interface BuildingPushSample {
  pushX: number;
  pushZ: number;
}

export type BuildingConstraintSampler = (
  x: number,
  y: number,
  z: number,
  margin: number,
) => BuildingPushSample | null;

export interface SphSummary {
  cx: number;
  cy: number;
  cz: number;
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  spreadMeters: number;
  maxRadiusMeters: number;
  groundedRatio: number;
  chargeProgress: number;
}

/**
 * Cohesive Hydroventure-style SPH Fluid / Slippery Ice / Storm Cloud Physics.
 * - Eliminates micro-bounce jitter on terrain contact via smooth XSPH velocity blending
 *   and damped floor cushioning.
 * - Preserves momentum-driven slosh waves when accelerating, braking, or carving turns.
 * - Supports 10-second inward pressure compression -> explosion -> smooth re-coalescence.
 */
export class SphFluidSystem {
  public readonly count = SPH_PARTICLE_COUNT;

  public readonly px = new Float32Array(SPH_PARTICLE_COUNT);
  public readonly py = new Float32Array(SPH_PARTICLE_COUNT);
  public readonly pz = new Float32Array(SPH_PARTICLE_COUNT);

  public readonly vx = new Float32Array(SPH_PARTICLE_COUNT);
  public readonly vy = new Float32Array(SPH_PARTICLE_COUNT);
  public readonly vz = new Float32Array(SPH_PARTICLE_COUNT);

  private readonly ax = new Float32Array(SPH_PARTICLE_COUNT);
  private readonly ay = new Float32Array(SPH_PARTICLE_COUNT);
  private readonly az = new Float32Array(SPH_PARTICLE_COUNT);

  private readonly density = new Float32Array(SPH_PARTICLE_COUNT);
  private readonly xsphVx = new Float32Array(SPH_PARTICLE_COUNT);
  private readonly xsphVy = new Float32Array(SPH_PARTICLE_COUNT);
  private readonly xsphVz = new Float32Array(SPH_PARTICLE_COUNT);

  public readonly grounded = new Uint8Array(SPH_PARTICLE_COUNT);
  public readonly seed = new Float32Array(SPH_PARTICLE_COUNT);

  // Single solid rigid block state for Ice mode
  public iceBlockX = 0;
  public iceBlockY = 0.5;
  public iceBlockZ = 0;
  public iceBlockVx = 0;
  public iceBlockVy = 0;
  public iceBlockVz = 0;
  public iceBlockYaw = 0;
  public iceSlopePitch = 0;
  public iceSlopeRoll = 0;

  // Compression & Explosion state (Water hold-click ability)
  public compressionCharge = 0; // 0..1 over 10s hold
  private postExplosionAdhesionCooldown = 0;
  private postPullRelax = 0;
  private wasPulling = false;
  private prevWishX = 0;
  private prevWishZ = 0;
  private sloshImpulseX = 0;
  private sloshImpulseZ = 0;

  private readonly cellHead = new Int32Array(HASH_TABLE_SIZE);
  private readonly nextInCell = new Int32Array(SPH_PARTICLE_COUNT);

  private cloudAltitudeBias = 4.6;

  public readonly summary: SphSummary = {
    cx: 0,
    cy: 0.4,
    cz: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    speed: 0,
    spreadMeters: 0.34,
    maxRadiusMeters: 0.55,
    groundedRatio: 1,
    chargeProgress: 0,
  };

  constructor() {
    for (let i = 0; i < this.count; i++) {
      this.seed[i] = (i * 0.61803398875) % 1;
    }
  }

  public spawnAtWell(
    wx: number,
    wz: number,
    sampleHeight: TerrainHeightSampler,
    phase: HydroPhase = 'water',
  ): void {
    const spawnX = wx;
    const spawnZ = wz + (phase === 'cloud' ? 0 : 1.24);
    const baseGround = sampleHeight(spawnX, spawnZ);
    this.cloudAltitudeBias = 4.6;
    this.compressionCharge = 0;
    this.postExplosionAdhesionCooldown = 0;
    this.postPullRelax = 0;
    this.wasPulling = false;
    this.sloshImpulseX = 0;
    this.sloshImpulseZ = 0;

    for (let i = 0; i < this.count; i++) {
      const goldenAngle = i * 2.39996323;
      const radial = 0.03 + Math.sqrt((i + 0.5) / this.count) * (phase === 'cloud' ? 0.85 : 0.56);
      const ox = Math.cos(goldenAngle) * radial;
      const oz = Math.sin(goldenAngle) * radial;
      const layer = (i % 3) * 0.014;

      this.px[i] = spawnX + ox;
      this.pz[i] = spawnZ + oz;
      const gy = sampleHeight(this.px[i], this.pz[i]);
      this.py[i] =
        phase === 'cloud'
          ? gy + 4.6 + layer * 2.0
          : Math.max(baseGround, gy) + 0.045 + layer;

      this.vx[i] = 0;
      this.vz[i] = 0;
      this.vy[i] = 0;
      this.grounded[i] = phase === 'cloud' ? 0 : 1;
    }

    this.iceBlockX = spawnX;
    this.iceBlockZ = spawnZ;
    this.iceBlockY = baseGround + 0.11;
    this.iceBlockVx = 0;
    this.iceBlockVy = 0;
    this.iceBlockVz = 0;
    this.computeSummary(phase);
  }

  public moveTo(
    targetX: number,
    targetZ: number,
    sampleHeight: TerrainHeightSampler,
    phase: HydroPhase,
  ): void {
    this.compressionCharge = 0;
    this.postExplosionAdhesionCooldown = 0;
    const baseGround = sampleHeight(targetX, targetZ);

    for (let i = 0; i < this.count; i++) {
      const goldenAngle = i * 2.39996323;
      const radialScale = phase === 'cloud' ? 0.88 : 0.56;
      const radial = 0.03 + Math.sqrt((i + 0.5) / this.count) * radialScale;
      const ox = Math.cos(goldenAngle) * radial;
      const oz = Math.sin(goldenAngle) * radial;

      this.px[i] = targetX + ox;
      this.pz[i] = targetZ + oz;
      const gy = sampleHeight(this.px[i], this.pz[i]);

      if (phase === 'cloud') {
        this.py[i] = gy + this.cloudAltitudeBias + (this.seed[i] - 0.5) * 0.55;
        this.vy[i] = 0.2;
      } else {
        this.py[i] = gy + 0.045 + (i % 3) * 0.012;
        this.vy[i] = 0;
      }
      this.vx[i] *= 0.12;
      this.vz[i] *= 0.12;
      this.grounded[i] = phase === 'cloud' ? 0 : 1;
    }

    this.iceBlockX = targetX;
    this.iceBlockZ = targetZ;
    this.iceBlockY = baseGround + 0.11;
    this.iceBlockVx *= 0.12;
    this.iceBlockVy = 0;
    this.iceBlockVz *= 0.12;
    this.computeSummary(phase);
  }

  public shiftOriginOffset(dx: number, dz: number): void {
    for (let i = 0; i < this.count; i++) {
      this.px[i] -= dx;
      this.pz[i] -= dz;
    }
    this.iceBlockX -= dx;
    this.iceBlockZ -= dz;
    this.summary.cx -= dx;
    this.summary.cz -= dz;
  }

  public shiftPhase(
    prevPhase: HydroPhase,
    newPhase: HydroPhase,
    sampleHeight: TerrainHeightSampler,
  ): void {
    this.compressionCharge = 0;

    if (prevPhase === 'ice' && newPhase !== 'ice') {
      for (let i = 0; i < this.count; i++) {
        const ang = i * 2.39996323;
        const rad = 0.03 + Math.sqrt((i + 0.5) / this.count) * 0.56;
        this.px[i] = this.iceBlockX + Math.cos(ang) * rad;
        this.pz[i] = this.iceBlockZ + Math.sin(ang) * rad;
        const gy = sampleHeight(this.px[i], this.pz[i]);
        this.py[i] =
          newPhase === 'cloud'
            ? gy + this.cloudAltitudeBias
            : Math.max(gy + 0.04, this.iceBlockY);
        this.vx[i] = this.iceBlockVx;
        this.vy[i] = newPhase === 'cloud' ? 2.4 : this.iceBlockVy;
        this.vz[i] = this.iceBlockVz;
      }
    }

    if (newPhase === 'ice') {
      this.iceBlockX = this.summary.cx;
      this.iceBlockZ = this.summary.cz;
      const gy = sampleHeight(this.iceBlockX, this.iceBlockZ);
      this.iceBlockY = Math.max(gy + 0.11, this.summary.cy);
      this.iceBlockVx = this.summary.vx * 1.12;
      this.iceBlockVy = Math.min(2.0, this.summary.vy);
      this.iceBlockVz = this.summary.vz * 1.12;
    } else if (newPhase === 'cloud') {
      this.cloudAltitudeBias = 4.6;
      for (let i = 0; i < this.count; i++) {
        this.vy[i] += 2.8 + this.seed[i] * 0.8;
        const dx = this.px[i] - this.summary.cx;
        const dz = this.pz[i] - this.summary.cz;
        this.vx[i] += dx * 1.1;
        this.vz[i] += dz * 1.1;
      }
    } else if (newPhase === 'water') {
      for (let i = 0; i < this.count; i++) {
        const gy = sampleHeight(this.px[i], this.pz[i]);
        if (this.py[i] > gy + 1.8) {
          this.vy[i] = -6.5 - this.seed[i] * 2.5;
        }
      }
    }
  }

  public triggerWaterExplosion(): void {
    const cx = this.summary.cx;
    const cy = this.summary.cy;
    const cz = this.summary.cz;
    this.compressionCharge = 0;
    this.postPullRelax = 0;
    this.wasPulling = false;
    this.postExplosionAdhesionCooldown = 1.45;

    for (let i = 0; i < this.count; i++) {
      let dx = this.px[i] - cx;
      let dy = this.py[i] - cy;
      let dz = this.pz[i] - cz;
      const d = Math.hypot(dx, dy, dz);
      if (d < 0.02) {
        const ang = i * 2.39996323;
        dx = Math.cos(ang);
        dz = Math.sin(ang);
        dy = 0.45;
      } else {
        dx /= d;
        dy /= d;
        dz /= d;
      }
      const blastSpeed = 7.8 + this.seed[i] * 4.8;
      this.vx[i] = dx * blastSpeed;
      this.vz[i] = dz * blastSpeed;
      this.vy[i] = 3.8 + Math.abs(dy) * 4.2 + (i % 4) * 0.55;
      this.grounded[i] = 0;
    }
  }

  public pulseBoost(forwardX: number, forwardZ: number, phase: HydroPhase): void {
    if (phase === 'ice') {
      this.iceBlockVx += forwardX * 5.2;
      this.iceBlockVz += forwardZ * 5.2;
      if (this.iceBlockVy <= 0.3) {
        this.iceBlockVy = 4.8;
      }
      return;
    }

    for (let i = 0; i < this.count; i++) {
      const ang = i * 2.39996323;
      const kick = phase === 'cloud' ? 1.5 : 0.95;
      this.vx[i] += forwardX * 4.5 + Math.cos(ang) * kick;
      this.vz[i] += forwardZ * 4.5 + Math.sin(ang) * kick;
      if (phase === 'cloud') {
        this.vy[i] += 2.2;
      } else if (this.grounded[i] || this.vy[i] <= 0.4) {
        this.vy[i] = Math.max(this.vy[i], 5.6 + (i % 4) * 0.35);
        this.grounded[i] = 0;
      }
    }
  }

  public adjustCloudAltitude(deltaBias: number): void {
    this.cloudAltitudeBias = Math.max(2.2, Math.min(12.5, this.cloudAltitudeBias + deltaBias));
  }

  public step(
    dt: number,
    phase: HydroPhase,
    wishX: number,
    wishZ: number,
    sampleHeight: TerrainHeightSampler,
    nodes: WorldNode[],
    timeSec: number,
    isWaterPullHeld: boolean,
    roadSampler?: RoadConstraintSampler,
    buildingSampler?: BuildingConstraintSampler,
  ): { summary: SphSummary; explodedThisFrame: boolean; landedSplash: number } {
    if (this.postExplosionAdhesionCooldown > 0) {
      this.postExplosionAdhesionCooldown = Math.max(0, this.postExplosionAdhesionCooldown - dt);
    }

    // =========================================================================
    // PHASE 2: SOLID SLIPPERY ICE BLOCK PHYSICS
    // =========================================================================
    if (phase === 'ice') {
      this.compressionCharge = 0;
      const eps = 0.45;
      const hL = sampleHeight(this.iceBlockX - eps, this.iceBlockZ);
      const hR = sampleHeight(this.iceBlockX + eps, this.iceBlockZ);
      const hD = sampleHeight(this.iceBlockX, this.iceBlockZ - eps);
      const hU = sampleHeight(this.iceBlockX, this.iceBlockZ + eps);
      const slopeX = (hL - hR) / (2 * eps);
      const slopeZ = (hD - hU) / (2 * eps);

      this.iceBlockVx += (wishX * 11.5 + slopeX * 18.0) * dt;
      this.iceBlockVz += (wishZ * 11.5 + slopeZ * 18.0) * dt;
      this.iceBlockVy -= 24.0 * dt;

      this.iceBlockX += this.iceBlockVx * dt;
      this.iceBlockZ += this.iceBlockVz * dt;
      this.iceBlockY += this.iceBlockVy * dt;

      const groundY = sampleHeight(this.iceBlockX, this.iceBlockZ);
      const blockHalfH = 0.11;
      if (this.iceBlockY <= groundY + blockHalfH) {
        this.iceBlockY = groundY + blockHalfH;
        if (this.iceBlockVy < -1.5) {
          this.iceBlockVy = -this.iceBlockVy * 0.22;
        } else if (this.iceBlockVy < 0) {
          this.iceBlockVy = 0;
        }
        const slipDamp = Math.exp(-0.22 * dt);
        this.iceBlockVx *= slipDamp;
        this.iceBlockVz *= slipDamp;
      } else {
        this.iceBlockVx *= Math.exp(-0.08 * dt);
        this.iceBlockVz *= Math.exp(-0.08 * dt);
      }

      for (let k = 0; k < nodes.length; k++) {
        const node = nodes[k];
        if (node.type === 'well') {
          const dx = this.iceBlockX - node.x;
          const dz = this.iceBlockZ - node.z;
          const d = Math.hypot(dx, dz);
          const rimTop = sampleHeight(node.x, node.z) + 0.56;
          if (d > 0.45 && d < 1.0 && this.iceBlockY < rimTop) {
            const nx = dx / d;
            const nz = dz / d;
            this.iceBlockX = node.x + nx * 1.01;
            this.iceBlockZ = node.z + nz * 1.01;
            const vn = this.iceBlockVx * nx + this.iceBlockVz * nz;
            if (vn < 0) {
              this.iceBlockVx -= 1.45 * vn * nx;
              this.iceBlockVz -= 1.45 * vn * nz;
            }
          }
        }
      }

      if (buildingSampler) {
        const bp = buildingSampler(this.iceBlockX, this.iceBlockY, this.iceBlockZ, 0.28);
        if (bp) {
          this.iceBlockX += bp.pushX;
          this.iceBlockZ += bp.pushZ;
          const len = Math.hypot(bp.pushX, bp.pushZ) || 1;
          const nx = bp.pushX / len;
          const nz = bp.pushZ / len;
          const vn = this.iceBlockVx * nx + this.iceBlockVz * nz;
          if (vn < 0) {
            this.iceBlockVx -= 1.45 * vn * nx;
            this.iceBlockVz -= 1.45 * vn * nz;
          }
        }
      }

      if (roadSampler) {
        const rs = roadSampler(this.iceBlockX, this.iceBlockZ);
        if (rs && !rs.onRoad) {
          const pushDist = Math.min(0.85, rs.depthMeters + 0.08);
          this.iceBlockX += rs.pushX * pushDist;
          this.iceBlockZ += rs.pushZ * pushDist;
          const vn = this.iceBlockVx * rs.pushX + this.iceBlockVz * rs.pushZ;
          if (vn < 0) {
            this.iceBlockVx -= 1.35 * vn * rs.pushX;
            this.iceBlockVz -= 1.35 * vn * rs.pushZ;
          }
        }
      }

      const speed = Math.hypot(this.iceBlockVx, this.iceBlockVz);
      if (speed > 0.18) {
        const targetYaw = Math.atan2(this.iceBlockVx, this.iceBlockVz);
        let diff = targetYaw - this.iceBlockYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.iceBlockYaw += diff * Math.min(1, dt * 6.5);
      }
      this.iceSlopePitch = slopeZ * 0.65;
      this.iceSlopeRoll = -slopeX * 0.65;

      for (let i = 0; i < this.count; i++) {
        const ang = i * 2.39996323;
        const rad = Math.sqrt((i + 0.5) / this.count) * 0.22;
        this.px[i] = this.iceBlockX + Math.cos(ang) * rad;
        this.pz[i] = this.iceBlockZ + Math.sin(ang) * rad;
        this.py[i] = this.iceBlockY;
        this.vx[i] = this.iceBlockVx;
        this.vy[i] = this.iceBlockVy;
        this.vz[i] = this.iceBlockVz;
        this.grounded[i] = 1;
      }

      this.computeSummary(phase);
      return { summary: this.summary, explodedThisFrame: false, landedSplash: 0 };
    }

    if (this.postPullRelax > 0) {
      this.postPullRelax = Math.max(0, this.postPullRelax - dt);
    }

    // =========================================================================
    // PHASE 1 & 3: SMOOTH COHESIVE WATER SPH + STORM CLOUD
    // =========================================================================
    if (phase === 'water' && isWaterPullHeld) {
      this.wasPulling = true;
      this.compressionCharge += dt / 10.0;
      if (this.compressionCharge >= 1.0) {
        this.triggerWaterExplosion();
        this.computeSummary(phase);
        return { summary: this.summary, explodedThisFrame: true, landedSplash: 1.5 };
      }
    } else {
      if (this.wasPulling) {
        this.wasPulling = false;
        this.postPullRelax = 0.9;
      }
      this.compressionCharge = Math.max(0, this.compressionCharge - dt * 1.8);
    }

    const n = this.count;
    const h = phase === 'cloud' ? 0.96 : 0.46;
    const h2 = h * h;
    const invCellSize = 1 / h;

    this.cellHead.fill(-1);
    for (let i = 0; i < n; i++) {
      const ix = Math.floor(this.px[i] * invCellSize);
      const iy = Math.floor(this.py[i] * invCellSize);
      const iz = Math.floor(this.pz[i] * invCellSize);
      const bucket = ((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) & HASH_MASK;
      this.nextInCell[i] = this.cellHead[bucket];
      this.cellHead[bucket] = i;
    }

    for (let i = 0; i < n; i++) {
      let rho = 1.0;
      const x1 = this.px[i];
      const y1 = this.py[i];
      const z1 = this.pz[i];

      const cx = Math.floor(x1 * invCellSize);
      const cy = Math.floor(y1 * invCellSize);
      const cz = Math.floor(z1 * invCellSize);

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const bucket =
              (((cx + dx) * 73856093) ^ ((cy + dy) * 19349663) ^ ((cz + dz) * 83492791)) &
              HASH_MASK;
            let j = this.cellHead[bucket];
            while (j !== -1) {
              if (j !== i) {
                const rx = x1 - this.px[j];
                const ry = y1 - this.py[j];
                const rz = z1 - this.pz[j];
                const r2 = rx * rx + ry * ry + rz * rz;
                if (r2 < h2) {
                  const q = 1 - r2 / h2;
                  rho += q * q * q;
                }
              }
              j = this.nextInCell[j];
            }
          }
        }
      }
      this.density[i] = rho;
      this.ax[i] = 0;
      this.ay[i] = 0;
      this.az[i] = 0;
      this.xsphVx[i] = 0;
      this.xsphVy[i] = 0;
      this.xsphVz[i] = 0;
    }

    const adhesionScale = this.postExplosionAdhesionCooldown > 0 ? 0.14 : 1.0;
    const isPulling = phase === 'water' && isWaterPullHeld;
    const relaxFactor = this.postPullRelax > 0 ? this.postPullRelax / 0.9 : 0;
    const restDensity = isPulling
      ? 22.0 + this.compressionCharge * 24.0
      : phase === 'cloud'
        ? 2.4
        : 7.4 + relaxFactor * 9.0;
    const pressureStiffness = isPulling
      ? 2.0
      : phase === 'cloud'
        ? 5.0
        : 5.2 * (1 - relaxFactor * 0.55);
    const cohesionStrength = isPulling
      ? 18.0
      : phase === 'water'
        ? 7.2 * adhesionScale
        : 2.8;
    const targetBondDist = isPulling ? 0.05 : phase === 'water' ? 0.18 : 0.48;

    for (let i = 0; i < n; i++) {
      const x1 = this.px[i];
      const y1 = this.py[i];
      const z1 = this.pz[i];
      const vx1 = this.vx[i];
      const vy1 = this.vy[i];
      const vz1 = this.vz[i];
      const p1 = Math.max(0, this.density[i] - restDensity);

      const cx = Math.floor(x1 * invCellSize);
      const cy = Math.floor(y1 * invCellSize);
      const cz = Math.floor(z1 * invCellSize);

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const bucket =
              (((cx + dx) * 73856093) ^ ((cy + dy) * 19349663) ^ ((cz + dz) * 83492791)) &
              HASH_MASK;
            let j = this.cellHead[bucket];
            while (j !== -1) {
              if (j > i) {
                const rx = x1 - this.px[j];
                const ry = y1 - this.py[j];
                const rz = z1 - this.pz[j];
                const r2 = rx * rx + ry * ry + rz * rz;
                if (r2 < h2 && r2 > 1e-6) {
                  const r = Math.sqrt(r2);
                  const invR = 1 / r;
                  const nx = rx * invR;
                  const ny = ry * invR;
                  const nz = rz * invR;
                  const w = 1 - r / h;

                  const p2 = Math.max(0, this.density[j] - restDensity);
                  let forceMag = Math.min(16.0, pressureStiffness * (p1 + p2) * 0.5 * w);

                  if (r > targetBondDist) {
                    const pull = cohesionStrength * ((r - targetBondDist) / h) * w;
                    forceMag -= pull;
                  }

                  const fx = nx * forceMag;
                  const fy = ny * forceMag * (phase === 'water' && !isPulling ? 0.35 : 1.0);
                  const fz = nz * forceMag;

                  this.ax[i] += fx;
                  this.ay[i] += fy;
                  this.az[i] += fz;
                  this.ax[j] -= fx;
                  this.ay[j] -= fy;
                  this.az[j] -= fz;

                  const dvx = this.vx[j] - vx1;
                  const dvy = this.vy[j] - vy1;
                  const dvz = this.vz[j] - vz1;
                  const kw = w * w;
                  this.xsphVx[i] += dvx * kw;
                  this.xsphVy[i] += dvy * kw;
                  this.xsphVz[i] += dvz * kw;
                  this.xsphVx[j] -= dvx * kw;
                  this.xsphVy[j] -= dvy * kw;
                  this.xsphVz[j] -= dvz * kw;
                }
              }
              j = this.nextInCell[j];
            }
          }
        }
      }
    }

    const steerAccel = phase === 'water' ? 18.0 : 9.4;
    const xsphRate = phase === 'water' ? 0.24 : 0.12;
    const slopeGain = phase === 'water' ? 16.5 : 0;
    const slopeEps = 0.4;
    let landedSplash = 0;

    // Smooth slosh wave direction from steering changes (coherent wave without per-particle jitter)
    const dWishX = wishX - this.prevWishX;
    const dWishZ = wishZ - this.prevWishZ;
    this.prevWishX = wishX;
    this.prevWishZ = wishZ;
    this.sloshImpulseX = THREE.MathUtils.lerp(
      this.sloshImpulseX + dWishX * 1.4,
      0,
      Math.min(1, dt * 3.8),
    );
    this.sloshImpulseZ = THREE.MathUtils.lerp(
      this.sloshImpulseZ + dWishZ * 1.4,
      0,
      Math.min(1, dt * 3.8),
    );

    const centerGroundY = sampleHeight(this.summary.cx, this.summary.cz);

    for (let i = 0; i < n; i++) {
      let px = this.px[i];
      let py = this.py[i];
      let pz = this.pz[i];

      let vx = this.vx[i] + this.xsphVx[i] * xsphRate + (this.ax[i] + wishX * steerAccel) * dt;
      let vy = this.vy[i] + this.xsphVy[i] * xsphRate + this.ay[i] * dt;
      let vz = this.vz[i] + this.xsphVz[i] * xsphRate + (this.az[i] + wishZ * steerAccel) * dt;

      const groundY = sampleHeight(px, pz);

      if (phase === 'cloud') {
        const swirlAngle = timeSec * 0.9 + this.seed[i] * Math.PI * 2;
        const targetY = groundY + this.cloudAltitudeBias + Math.sin(swirlAngle) * 0.32;
        vy += (targetY - py) * 5.2 * dt;
        vx += (this.summary.cx - px) * 2.2 * dt + Math.cos(swirlAngle) * 0.85 * dt;
        vz += (this.summary.cz - pz) * 2.2 * dt + Math.sin(swirlAngle) * 0.85 * dt;

        const cloudDrag = Math.exp(-1.55 * dt);
        vx *= cloudDrag;
        vy *= Math.exp(-2.6 * dt);
        vz *= cloudDrag;

        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;
        if (py < groundY + 1.4) {
          py = groundY + 1.4;
          if (vy < 0) vy = 0.4;
        }
        this.grounded[i] = 0;
      } else {
        const toCenterX = this.summary.cx - px;
        const toCenterZ = this.summary.cz - pz;
        const distCenter = Math.hypot(toCenterX, toCenterZ);

        if (isPulling) {
          const pullTargetY = centerGroundY + 0.24 + this.compressionCharge * 0.2;
          const toCenterY = pullTargetY - py;
          const dist3D = Math.hypot(toCenterX, toCenterY, toCenterZ);
          if (dist3D > 0.015) {
            const pullForce = 30.0 + this.compressionCharge * 38.0;
            vx += (toCenterX / dist3D) * pullForce * dt;
            vy += (toCenterY / dist3D) * pullForce * dt;
            vz += (toCenterZ / dist3D) * pullForce * dt;
          }
          const pullDamp = Math.exp(-6.8 * dt);
          vx *= pullDamp;
          vy *= pullDamp;
          vz *= pullDamp;
        } else {
          vy -= 22.0 * dt;

          // Terrain slope gravity
          const hL = sampleHeight(px - slopeEps, pz);
          const hR = sampleHeight(px + slopeEps, pz);
          const hD = sampleHeight(px, pz - slopeEps);
          const hU = sampleHeight(px, pz + slopeEps);
          const slopeX = (hL - hR) / (2 * slopeEps);
          const slopeZ = (hD - hU) / (2 * slopeEps);
          vx += slopeX * slopeGain * dt;
          vz += slopeZ * slopeGain * dt;

          // Smooth directional slosh across puddle crest (based on position relative to center, NOT noisy seeds!)
          if (distCenter > 0.04) {
            const sloshDot = (-toCenterX * this.sloshImpulseX - toCenterZ * this.sloshImpulseZ) / distCenter;
            vx += this.sloshImpulseX * 3.4 * dt;
            vz += this.sloshImpulseZ * 3.4 * dt;
            if (sloshDot > 0.1 && this.grounded[i]) {
              vy += Math.min(0.9, sloshDot * 0.55) * dt * 4.0;
            }
          }

          // Smooth elastic surface-tension boundary tether keeps the puddle lush and coherent
          if (distCenter > 0.72) {
            const tether = Math.min(13.0, (distCenter - 0.72) * 5.2) * adhesionScale;
            vx += (toCenterX / distCenter) * tether * dt;
            vz += (toCenterZ / distCenter) * tether * dt;
          }
        }

        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        const floorY = sampleHeight(px, pz) + 0.04;
        if (py <= floorY) {
          py = floorY;
          if (vy < -2.2) {
            landedSplash = Math.max(landedSplash, Math.min(1.5, Math.abs(vy) / 6.5));
            vy = -vy * 0.26; // clean splash rebound on drops
          } else {
            vy = 0;
          }
          this.grounded[i] = 1;

          const damp = Math.exp(-(isPulling ? 3.8 : 1.15) * dt);
          vx *= damp;
          vz *= damp;
        } else {
          this.grounded[i] = 0;
          const airDamp = Math.exp(-0.18 * dt);
          vx *= airDamp;
          vz *= airDamp;
        }

        // Well stone curb deflection
        for (let k = 0; k < nodes.length; k++) {
          const node = nodes[k];
          if (node.type === 'well') {
            const dx = px - node.x;
            const dz = pz - node.z;
            const d = Math.hypot(dx, dz);
            const rimTop = sampleHeight(node.x, node.z) + 0.56;
            if (d > 0.52 && d < 0.88 && py < rimTop) {
              const pushOut = d >= 0.72;
              const targetR = pushOut ? 0.89 : 0.51;
              const nx = dx / d;
              const nz = dz / d;
              px = node.x + nx * targetR;
              pz = node.z + nz * targetR;
              const vn = vx * nx + vz * nz;
              if ((pushOut && vn < 0) || (!pushOut && vn > 0)) {
                vx -= 1.2 * vn * nx;
                vz -= 1.2 * vn * nz;
              }
            }
          }
        }

        // 3D building & tree obstacle collision
        if (buildingSampler) {
          const bp = buildingSampler(px, py, pz, 0.09);
          if (bp) {
            px += bp.pushX;
            pz += bp.pushZ;
            const len = Math.hypot(bp.pushX, bp.pushZ) || 1;
            const nx = bp.pushX / len;
            const nz = bp.pushZ / len;
            const vn = vx * nx + vz * nz;
            if (vn < 0) {
              vx -= 1.15 * vn * nx;
              vz -= 1.15 * vn * nz;
            }
          }
        }

        // 2D Road Mode curb constraint
        if (roadSampler) {
          const rs = roadSampler(px, pz);
          if (rs && !rs.onRoad) {
            const pushDist = Math.min(0.65, rs.depthMeters + 0.05);
            px += rs.pushX * pushDist;
            pz += rs.pushZ * pushDist;
            const vn = vx * rs.pushX + vz * rs.pushZ;
            if (vn < 0) {
              vx -= 1.15 * vn * rs.pushX;
              vz -= 1.15 * vn * rs.pushZ;
            }
          }
        }
      }

      this.px[i] = px;
      this.py[i] = py;
      this.pz[i] = pz;
      this.vx[i] = vx;
      this.vy[i] = vy;
      this.vz[i] = vz;
    }

    this.computeSummary(phase);
    return { summary: this.summary, explodedThisFrame: false, landedSplash };
  }

  public computeSummary(phase: HydroPhase = 'water'): SphSummary {
    if (phase === 'ice') {
      this.summary.cx = this.iceBlockX;
      this.summary.cy = this.iceBlockY;
      this.summary.cz = this.iceBlockZ;
      this.summary.vx = this.iceBlockVx;
      this.summary.vy = this.iceBlockVy;
      this.summary.vz = this.iceBlockVz;
      this.summary.speed = Math.hypot(this.iceBlockVx, this.iceBlockVz);
      this.summary.spreadMeters = 0.35;
      this.summary.maxRadiusMeters = 0.55;
      this.summary.groundedRatio = 1;
      this.summary.chargeProgress = 0;
      return this.summary;
    }

    const n = this.count;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let svx = 0;
    let svy = 0;
    let svz = 0;
    let groundedCount = 0;

    for (let i = 0; i < n; i++) {
      sx += this.px[i];
      sy += this.py[i];
      sz += this.pz[i];
      svx += this.vx[i];
      svy += this.vy[i];
      svz += this.vz[i];
      groundedCount += this.grounded[i];
    }

    const invN = 1 / n;
    const cx = sx * invN;
    const cy = sy * invN;
    const cz = sz * invN;
    const vx = svx * invN;
    const vy = svy * invN;
    const vz = svz * invN;

    let sumSq = 0;
    let maxR = 0;
    for (let i = 0; i < n; i++) {
      const dx = this.px[i] - cx;
      const dz = this.pz[i] - cz;
      const rSq = dx * dx + dz * dz;
      sumSq += rSq;
      const r = Math.sqrt(rSq);
      if (r > maxR) maxR = r;
    }

    this.summary.cx = cx;
    this.summary.cy = cy;
    this.summary.cz = cz;
    this.summary.vx = vx;
    this.summary.vy = vy;
    this.summary.vz = vz;
    this.summary.speed = Math.hypot(vx, vz);
    this.summary.spreadMeters = Math.sqrt(sumSq * invN);
    this.summary.maxRadiusMeters = maxR;
    this.summary.groundedRatio = groundedCount * invN;
    this.summary.chargeProgress = this.compressionCharge;

    return this.summary;
  }
}

// Re-export THREE helper if needed internally
const THREE = {
  MathUtils: {
    lerp(a: number, b: number, t: number): number {
      return a + (b - a) * t;
    },
  },
};
