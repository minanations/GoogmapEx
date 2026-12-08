import * as THREE from 'three';
import type { BuildingConstraintSampler, TerrainHeightSampler } from './sphFluid';
import {
  disposeObject3DTree,
  type LoadedCustomModel,
} from './customModelLoader';

export type TreeConstraintSampler = (
  x: number,
  y: number,
  z: number,
  margin: number,
) => { pushX: number; pushZ: number } | null;

export interface ModeUpdateContext {
  dt: number;
  elapsedSec: number;
  wishX: number;
  wishZ: number;
  cameraYaw: number;
  getTerrainHeight: TerrainHeightSampler;
  sampleBuildings: BuildingConstraintSampler;
  sampleTrees: TreeConstraintSampler;
  onNotify: (msg: string) => void;
}

export interface ModeStateSummary {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  inVehicle?: boolean;
  nearVehicle?: boolean;
  vehicleName?: string;
  isSprinting?: boolean;
  humanStamina?: number;
  humanExhausted?: boolean;
  humanSlopeDeg?: number;
  humanPosture?: string;
  cartoonState?: string;
  npcCount?: number;
  pikminCount?: number;
  pikminCarried?: number;
  shipPartsCollected?: number;
  totalShipParts?: number;
  platformCoins?: number;
  platformTotalCoins?: number;
  platformLevelActive?: boolean;
  platformGoalReached?: boolean;
}

function clampSafeMoveWithObstacles(
  px: number,
  py: number,
  pz: number,
  vx: number,
  vz: number,
  radius: number,
  sampleBuildings: BuildingConstraintSampler,
  sampleTrees: TreeConstraintSampler,
): { x: number; z: number; vx: number; vz: number } {
  let x = px;
  let z = pz;
  let nvx = vx;
  let nvz = vz;

  const bp = sampleBuildings(x, py, z, radius);
  if (bp) {
    x += bp.pushX;
    z += bp.pushZ;
    const len = Math.hypot(bp.pushX, bp.pushZ) || 1;
    const nx = bp.pushX / len;
    const nz = bp.pushZ / len;
    const vn = nvx * nx + nvz * nz;
    if (vn < 0) {
      nvx -= 1.25 * vn * nx;
      nvz -= 1.25 * vn * nz;
    }
  }

  const tp = sampleTrees(x, py, z, radius * 0.72);
  if (tp) {
    x += tp.pushX;
    z += tp.pushZ;
    const len = Math.hypot(tp.pushX, tp.pushZ) || 1;
    const nx = tp.pushX / len;
    const nz = tp.pushZ / len;
    const vn = nvx * nx + nvz * nz;
    if (vn < 0) {
      nvx -= 1.2 * vn * nx;
      nvz -= 1.2 * vn * nz;
    }
  }

  return { x, z, vx: nvx, vz: nvz };
}

export { HumanAndCarsManager, CityNpcManager } from './realisticHumanAndCars';
export { CartoonHeroManager } from './cartoonHero';

// ============================================================================
// 2. PLATFORM HERO + TERRAIN-CONFINED PLATFORMER LEVEL GENERATOR
// ============================================================================
interface LevelPlatform {
  x: number;
  y: number;
  z: number;
  halfW: number;
  halfD: number;
  topThickness: number;
  isMoving: boolean;
  baseX: number;
  baseZ: number;
  moveAmpX: number;
  moveSpeed: number;
  isBounce: boolean;
  mesh: THREE.Group;
}

interface LevelCoin {
  x: number;
  y: number;
  z: number;
  collected: boolean;
  mesh: THREE.Mesh;
}

export class PlatformerManager {
  public readonly root = new THREE.Group();
  private readonly heroGroup = new THREE.Group();
  private readonly capeMesh: THREE.Mesh;
  private readonly shadowRing: THREE.Mesh;
  private readonly levelGroup = new THREE.Group();

  private platforms: LevelPlatform[] = [];
  private coins: LevelCoin[] = [];
  private goalGroup: THREE.Group | null = null;
  private goalPos = new THREE.Vector3();
  private goalReached = false;
  private collectedCoins = 0;

  public x = 0;
  public y = 0;
  public z = 1.4;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private yaw = 0;
  private grounded = true;
  private coyoteTimer = 0;
  private jumpsRemaining = 2;
  private dashTimer = 0;
  private spinFlip = 0;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly levelDisposables: Array<{ dispose: () => void }> = [];

  constructor(isSoftwareGl: boolean) {
    this.root.add(this.levelGroup);

    const suitMat = new THREE.MeshStandardMaterial({
      color: '#7c3aed',
      roughness: 0.42,
      metalness: 0.15,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#0284c7',
      emissiveIntensity: 0.55,
      roughness: 0.12,
      metalness: 0.8,
    });
    const whiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4 });
    const capeMat = new THREE.MeshStandardMaterial({
      color: '#f43f5e',
      roughness: 0.6,
      side: THREE.DoubleSide,
    });
    const shadowGeo = new THREE.CircleGeometry(0.36, 18);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.shadowRing = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowRing.renderOrder = 2;
    this.root.add(this.shadowRing);

    const torsoGeo = new THREE.CapsuleGeometry(0.2, 0.36, 6, 12);
    const torso = new THREE.Mesh(torsoGeo, suitMat);
    torso.position.y = 0.62;
    torso.castShadow = !isSoftwareGl;

    const headGeo = new THREE.SphereGeometry(0.21, 14, 12);
    const head = new THREE.Mesh(headGeo, whiteMat);
    head.position.y = 1.06;

    const visorGeo = new THREE.BoxGeometry(0.28, 0.11, 0.14);
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 1.06, 0.14);

    const shoeGeo = new THREE.BoxGeometry(0.14, 0.14, 0.24);
    const shoeL = new THREE.Mesh(shoeGeo, whiteMat);
    shoeL.position.set(-0.11, 0.08, 0.03);
    const shoeR = new THREE.Mesh(shoeGeo, whiteMat);
    shoeR.position.set(0.11, 0.08, 0.03);

    const capeGeo = new THREE.PlaneGeometry(0.36, 0.56);
    capeGeo.translate(0, -0.26, 0);
    this.capeMesh = new THREE.Mesh(capeGeo, capeMat);
    this.capeMesh.position.set(0, 0.88, -0.18);
    this.capeMesh.rotation.x = 0.28;

    this.heroGroup.add(torso, head, visor, shoeL, shoeR, this.capeMesh);
    this.root.add(this.heroGroup);

    this.disposables.push(
      suitMat,
      visorMat,
      whiteMat,
      capeMat,
      shadowGeo,
      shadowMat,
      torsoGeo,
      headGeo,
      visorGeo,
      shoeGeo,
      capeGeo,
    );
    this.root.visible = false;
  }

  public clearLevel() {
    while (this.levelGroup.children.length > 0) {
      this.levelGroup.remove(this.levelGroup.children[0]);
    }
    for (const d of this.levelDisposables) d.dispose();
    this.levelDisposables.length = 0;
    this.platforms = [];
    this.coins = [];
    this.goalGroup = null;
    this.collectedCoins = 0;
    this.goalReached = false;
  }

  public generateTerrainLevel(
    anchorX: number,
    anchorZ: number,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
    isSoftwareGl: boolean,
  ) {
    this.clearLevel();

    const deckMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.48,
      metalness: 0.25,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#a855f7',
      emissive: '#6b21a8',
      emissiveIntensity: 0.35,
      roughness: 0.3,
    });
    const bounceMat = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: '#0891b2',
      emissiveIntensity: 0.65,
      roughness: 0.2,
    });
    const pillarMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.8,
      metalness: 0.2,
    });
    const coinMat = new THREE.MeshStandardMaterial({
      color: '#facc15',
      emissive: '#ca8a04',
      emissiveIntensity: 0.45,
      roughness: 0.2,
      metalness: 0.85,
    });
    const coinGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.08, 16);
    coinGeo.rotateX(Math.PI / 2);

    this.levelDisposables.push(deckMat, trimMat, bounceMat, pillarMat, coinMat, coinGeo);

    // Build 14 terrain-conforming platforms weaving smoothly around nearby hills while avoiding building footprints
    let curX = anchorX;
    let curZ = anchorZ;
    let heading = 0.25;
    let prevTopY = getTerrainHeight(curX, curZ) + 0.55;

    const totalPads = 14;
    for (let i = 0; i < totalPads; i++) {
      // Pick next step outside any building collider and within local terrain ridge
      let stepX = curX + Math.sin(heading) * 4.4;
      let stepZ = curZ + Math.cos(heading) * 4.4;
      for (let attempt = 0; attempt < 6; attempt++) {
        const tryAng = heading + (attempt === 0 ? 0 : (attempt % 2 === 0 ? 1 : -1) * attempt * 0.42);
        const tx = curX + Math.sin(tryAng) * 4.4;
        const tz = curZ + Math.cos(tryAng) * 4.4;
        const gy = getTerrainHeight(tx, tz);
        if (!sampleBuildings(tx, gy + 1.0, tz, 1.4)) {
          stepX = tx;
          stepZ = tz;
          heading = tryAng + Math.sin(i * 1.15) * 0.35;
          break;
        }
      }

      const groundY = getTerrainHeight(stepX, stepZ);
      const isBounce = i === 3 || i === 8;
      const isMoving = !isBounce && (i === 5 || i === 10);
      const jumpGain = i === 4 || i === 9 ? 2.4 : 0.85;
      const padTopY = Math.max(groundY + 0.7, Math.min(groundY + 5.2, prevTopY + jumpGain));
      const w = i === totalPads - 1 ? 3.2 : isBounce ? 2.1 : 2.5;
      const d = i === totalPads - 1 ? 3.2 : isBounce ? 2.1 : 2.5;

      const padGroup = new THREE.Group();
      const topGeo = new THREE.BoxGeometry(w, 0.34, d);
      const topMesh = new THREE.Mesh(topGeo, isBounce ? bounceMat : deckMat);
      topMesh.position.y = -0.17;
      topMesh.castShadow = !isSoftwareGl;
      topMesh.receiveShadow = !isSoftwareGl;

      const rimGeo = new THREE.BoxGeometry(w + 0.14, 0.1, d + 0.14);
      const rimMesh = new THREE.Mesh(rimGeo, isBounce ? bounceMat : trimMat);
      rimMesh.position.y = -0.05;

      const pillarH = Math.max(0.6, padTopY - groundY + 0.5);
      const pillarGeo = new THREE.CylinderGeometry(0.24, 0.34, pillarH, 8);
      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      pillar.position.y = -0.25 - pillarH * 0.5;

      padGroup.add(topMesh, rimMesh, pillar);
      padGroup.position.set(stepX, padTopY, stepZ);
      this.levelGroup.add(padGroup);
      this.levelDisposables.push(topGeo, rimGeo, pillarGeo);

      this.platforms.push({
        x: stepX,
        y: padTopY,
        z: stepZ,
        halfW: w * 0.5,
        halfD: d * 0.5,
        topThickness: 0.4,
        isMoving,
        baseX: stepX,
        baseZ: stepZ,
        moveAmpX: isMoving ? 1.8 : 0,
        moveSpeed: 1.6 + (i % 3) * 0.35,
        isBounce,
        mesh: padGroup,
      });

      if (i > 0 && i < totalPads - 1) {
        const coinMesh = new THREE.Mesh(coinGeo, coinMat);
        coinMesh.position.set(stepX, padTopY + 0.95, stepZ);
        this.levelGroup.add(coinMesh);
        this.coins.push({
          x: stepX,
          y: padTopY + 0.95,
          z: stepZ,
          collected: false,
          mesh: coinMesh,
        });
      }

      curX = stepX;
      curZ = stepZ;
      prevTopY = padTopY;
    }

    // Summit Goal Flag on final terrain-anchored pad
    const goalGroup = new THREE.Group();
    const poleGeo = new THREE.CylinderGeometry(0.06, 0.08, 3.2, 10);
    const poleMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.25,
      metalness: 0.8,
    });
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 1.6;
    const flagGeo = new THREE.BoxGeometry(1.1, 0.65, 0.06);
    const flagMat = new THREE.MeshStandardMaterial({
      color: '#10b981',
      emissive: '#059669',
      emissiveIntensity: 0.5,
    });
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(0.55, 2.75, 0);
    const finialGeo = new THREE.SphereGeometry(0.16, 12, 10);
    const finial = new THREE.Mesh(finialGeo, coinMat);
    finial.position.y = 3.25;
    goalGroup.add(pole, flag, finial);
    goalGroup.position.set(curX, prevTopY, curZ);
    this.levelGroup.add(goalGroup);
    this.levelDisposables.push(poleGeo, poleMat, flagGeo, flagMat, finialGeo);

    this.goalGroup = goalGroup;
    this.goalPos.set(curX, prevTopY, curZ);
    this.goalReached = false;
    this.collectedCoins = 0;

    // Place hero right at start pad
    this.x = anchorX;
    this.z = anchorZ;
    this.y = getTerrainHeight(anchorX, anchorZ) + 0.2;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.jumpsRemaining = 2;
  }

  public spawnAt(
    anchorX: number,
    anchorZ: number,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
    isSoftwareGl: boolean,
  ) {
    this.x = anchorX;
    this.z = anchorZ;
    this.y = getTerrainHeight(anchorX, anchorZ);
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    if (this.platforms.length === 0) {
      this.generateTerrainLevel(
        anchorX,
        anchorZ,
        getTerrainHeight,
        sampleBuildings,
        isSoftwareGl,
      );
    }
  }

  public jumpOrDoubleJump() {
    if (this.grounded || this.coyoteTimer > 0) {
      this.vy = 8.4;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpsRemaining = 1;
      return;
    }
    if (this.jumpsRemaining > 0) {
      this.vy = 7.9;
      this.jumpsRemaining--;
      this.spinFlip = Math.PI * 2;
    }
  }

  public airDash(cameraYaw: number) {
    if (this.dashTimer > 0) return;
    this.dashTimer = 0.5;
    const fx = -Math.sin(cameraYaw);
    const fz = -Math.cos(cameraYaw);
    this.vx = fx * 15.0;
    this.vz = fz * 15.0;
    this.vy = Math.max(this.vy, 2.2);
  }

  public step(ctx: ModeUpdateContext): ModeStateSummary {
    const { dt, elapsedSec, getTerrainHeight, sampleBuildings, sampleTrees, onNotify } =
      ctx;

    // Animate moving platforms & spinning coins
    for (let i = 0; i < this.platforms.length; i++) {
      const p = this.platforms[i];
      if (p.isMoving) {
        p.x = p.baseX + Math.sin(elapsedSec * p.moveSpeed + i) * p.moveAmpX;
        p.mesh.position.x = p.x;
      }
    }
    for (const c of this.coins) {
      if (!c.collected) {
        c.mesh.rotation.y += dt * 3.2;
        c.mesh.position.y = c.y + Math.sin(elapsedSec * 4.0 + c.x) * 0.14;
      }
    }

    this.dashTimer = Math.max(0, this.dashTimer - dt);
    const runSpeed = 8.6;
    if (this.dashTimer < 0.25) {
      this.vx = THREE.MathUtils.lerp(this.vx, ctx.wishX * runSpeed, Math.min(1, dt * 11));
      this.vz = THREE.MathUtils.lerp(this.vz, ctx.wishZ * runSpeed, Math.min(1, dt * 11));
    }
    this.vy -= 22.0 * dt;

    const safe = clampSafeMoveWithObstacles(
      this.x + this.vx * dt,
      this.y + 0.45,
      this.z + this.vz * dt,
      this.vx,
      this.vz,
      0.34,
      sampleBuildings,
      sampleTrees,
    );
    this.x = safe.x;
    this.z = safe.z;
    const prevY = this.y;
    this.y += this.vy * dt;

    let floorY = getTerrainHeight(this.x, this.z);
    let landedBounce = false;

    for (const p of this.platforms) {
      if (
        Math.abs(this.x - p.x) <= p.halfW + 0.22 &&
        Math.abs(this.z - p.z) <= p.halfD + 0.22
      ) {
        if (prevY >= p.y - 0.35 && this.y <= p.y + 0.08 && this.vy <= 0) {
          floorY = Math.max(floorY, p.y);
          if (p.isBounce) landedBounce = true;
        }
      }
    }

    if (this.y <= floorY) {
      this.y = floorY;
      if (landedBounce) {
        this.vy = 13.8;
        this.grounded = false;
        this.jumpsRemaining = 1;
        this.spinFlip = Math.PI * 2;
      } else {
        this.vy = 0;
        this.grounded = true;
        this.coyoteTimer = 0.15;
        this.jumpsRemaining = 2;
      }
    } else {
      this.grounded = false;
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    // Coin pickup checks
    for (const c of this.coins) {
      if (!c.collected) {
        const d = Math.hypot(this.x - c.x, this.y + 0.65 - c.y, this.z - c.z);
        if (d < 1.15) {
          c.collected = true;
          c.mesh.visible = false;
          this.collectedCoins++;
          onNotify(`Star Coin ${this.collectedCoins} / ${this.coins.length}!`);
        }
      }
    }

    // Goal Flag reach check
    if (this.goalGroup && !this.goalReached) {
      const dg = Math.hypot(
        this.x - this.goalPos.x,
        this.y - this.goalPos.y,
        this.z - this.goalPos.z,
      );
      if (dg < 1.75) {
        this.goalReached = true;
        onNotify(
          `Course Complete! Collected ${this.collectedCoins}/${this.coins.length} Coins! Press G for a new course.`,
        );
      }
    }

    const horizSpeed = Math.hypot(this.vx, this.vz);
    if (horizSpeed > 0.25) {
      const targetYaw = Math.atan2(this.vx, this.vz);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 13);
    }

    this.spinFlip = Math.max(0, this.spinFlip - dt * 14);
    this.heroGroup.position.set(this.x, this.y, this.z);
    this.heroGroup.rotation.set(this.spinFlip, this.yaw, 0);
    this.capeMesh.rotation.x = 0.28 + Math.min(0.85, horizSpeed * 0.09) + Math.sin(elapsedSec * 9) * 0.08;

    this.shadowRing.position.set(this.x, floorY + 0.055, this.z);
    const heightGap = Math.max(0, this.y - floorY);
    this.shadowRing.scale.setScalar(Math.max(0.45, 1 - heightGap * 0.09));

    return {
      x: this.x,
      y: this.y + 0.65,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      speed: horizSpeed,
      platformCoins: this.collectedCoins,
      platformTotalCoins: this.coins.length,
      platformLevelActive: this.platforms.length > 0,
      platformGoalReached: this.goalReached,
    };
  }

  public dispose() {
    this.clearLevel();
    for (const d of this.disposables) d.dispose();
  }
}

// ============================================================================
// 3. CAPTAIN & PIKMIN SQUAD (ONIONS, PELLETS, SHIP PARTS, WILD CREATURES)
// ============================================================================
type PikminColor = 'red' | 'yellow' | 'blue';
type PikminTask = 'follow' | 'thrown' | 'carry_pellet' | 'carry_part' | 'attack';

interface PikminUnit {
  color: PikminColor;
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  task: PikminTask;
  targetIdx: number;
  yaw: number;
}

interface PelletItem {
  value: number;
  color: PikminColor;
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  carriedByCount: number;
  delivered: boolean;
}

interface ShipPartItem {
  name: string;
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  weightNeeded: number;
  carriedByCount: number;
  collected: boolean;
}

interface GrubCreature {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  homeX: number;
  homeZ: number;
  yaw: number;
  hp: number;
  alive: boolean;
}

const PIKMIN_HEX: Record<PikminColor, string> = {
  red: '#ef4444',
  yellow: '#facc15',
  blue: '#3b82f6',
};

export class PikminWorldManager {
  public readonly root = new THREE.Group();
  private readonly captainGroup = new THREE.Group();
  private readonly whistleRing: THREE.Mesh;
  private whistleAge = 99;

  private readonly onions: Array<{ color: PikminColor; x: number; z: number; group: THREE.Group }> = [];
  private readonly shipPos = new THREE.Vector3();
  private readonly shipGroup = new THREE.Group();

  private readonly pikmin: PikminUnit[] = [];
  private readonly pellets: PelletItem[] = [];
  private readonly shipParts: ShipPartItem[] = [];
  private readonly creatures: GrubCreature[] = [];

  public x = 0;
  public y = 0;
  public z = 1.4;
  private vx = 0;
  private vz = 0;
  private yaw = 0;
  private collectedParts = 0;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly isSoftwareGl: boolean;

  constructor(isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
    this.buildCaptainRig();
    this.buildDolphinShip();
    this.buildOnions();

    const wGeo = new THREE.RingGeometry(0.85, 1.0, 32);
    wGeo.rotateX(-Math.PI / 2);
    const wMat = new THREE.MeshBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.whistleRing = new THREE.Mesh(wGeo, wMat);
    this.whistleRing.visible = false;
    this.root.add(this.whistleRing);
    this.disposables.push(wGeo, wMat);

    this.root.visible = false;
  }

  private buildCaptainRig() {
    const suitMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.42 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.5 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#bae6fd',
      roughness: 0.08,
      transparent: true,
      opacity: 0.55,
    });
    const beaconMat = new THREE.MeshStandardMaterial({
      color: '#fde047',
      emissive: '#eab308',
      emissiveIntensity: 0.9,
    });
    const bodyGeo = new THREE.CapsuleGeometry(0.18, 0.34, 6, 12);
    const helmGeo = new THREE.SphereGeometry(0.24, 14, 12);
    const noseGeo = new THREE.SphereGeometry(0.07, 8, 8);
    const antGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.25, 6);
    const bulbGeo = new THREE.SphereGeometry(0.065, 10, 10);

    const body = new THREE.Mesh(bodyGeo, suitMat);
    body.position.y = 0.46;
    const packGeo = new THREE.BoxGeometry(0.24, 0.28, 0.14);
    const pack = new THREE.Mesh(packGeo, trimMat);
    pack.position.set(0, 0.52, -0.18);
    const helm = new THREE.Mesh(helmGeo, glassMat);
    helm.position.y = 0.9;
    const headCore = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), suitMat);
    headCore.position.y = 0.88;
    const nose = new THREE.Mesh(noseGeo, trimMat);
    nose.position.set(0, 0.88, 0.16);
    const ant = new THREE.Mesh(antGeo, suitMat);
    ant.position.set(0, 1.24, 0);
    const bulb = new THREE.Mesh(bulbGeo, beaconMat);
    bulb.position.set(0, 1.38, 0);

    this.captainGroup.add(body, pack, helm, headCore, nose, ant, bulb);
    this.root.add(this.captainGroup);
    this.disposables.push(
      suitMat,
      trimMat,
      glassMat,
      beaconMat,
      bodyGeo,
      helmGeo,
      noseGeo,
      antGeo,
      bulbGeo,
      packGeo,
    );
  }

  private buildDolphinShip() {
    const hullMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.28,
      metalness: 0.72,
    });
    const redMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.42 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#0369a1',
      emissiveIntensity: 0.35,
      roughness: 0.15,
    });
    const hullGeo = new THREE.CylinderGeometry(0.65, 0.92, 2.2, 16);
    const noseGeo = new THREE.ConeGeometry(0.65, 1.0, 16);
    const finGeo = new THREE.BoxGeometry(0.12, 0.95, 0.68);
    const domeGeo = new THREE.SphereGeometry(0.45, 12, 10);

    const hull = new THREE.Mesh(hullGeo, hullMat);
    hull.position.y = 1.25;
    hull.castShadow = !this.isSoftwareGl;
    const nose = new THREE.Mesh(noseGeo, redMat);
    nose.position.y = 2.85;
    const dome = new THREE.Mesh(domeGeo, glassMat);
    dome.position.set(0, 1.85, 0.42);
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      const fin = new THREE.Mesh(finGeo, redMat);
      fin.position.set(Math.sin(a) * 0.9, 0.55, Math.cos(a) * 0.9);
      fin.rotation.y = a;
      this.shipGroup.add(fin);
    }
    this.shipGroup.add(hull, nose, dome);
    this.root.add(this.shipGroup);
    this.disposables.push(hullMat, redMat, glassMat, hullGeo, noseGeo, finGeo, domeGeo);
  }

  private buildOnions() {
    const colors: PikminColor[] = ['red', 'yellow', 'blue'];
    const legGeo = new THREE.CylinderGeometry(0.04, 0.05, 1.9, 6);
    const bulbGeo = new THREE.SphereGeometry(0.68, 16, 12);
    const legMat = new THREE.MeshStandardMaterial({ color: '#d6d3d1', roughness: 0.6 });
    this.disposables.push(legGeo, bulbGeo, legMat);

    for (const color of colors) {
      const g = new THREE.Group();
      const domeMat = new THREE.MeshStandardMaterial({
        color: PIKMIN_HEX[color],
        emissive: PIKMIN_HEX[color],
        emissiveIntensity: 0.25,
        roughness: 0.35,
      });
      this.disposables.push(domeMat);

      const bulb = new THREE.Mesh(bulbGeo, domeMat);
      bulb.scale.set(1.15, 0.78, 1.15);
      bulb.position.y = 1.55;
      bulb.castShadow = !this.isSoftwareGl;
      g.add(bulb);

      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        const leg = new THREE.Mesh(legGeo, legMat);
        leg.position.set(Math.sin(a) * 0.52, 0.78, Math.cos(a) * 0.52);
        leg.rotation.z = -Math.sin(a) * 0.36;
        leg.rotation.x = Math.cos(a) * 0.36;
        g.add(leg);
      }
      this.root.add(g);
      this.onions.push({ color, x: 0, z: 0, group: g });
    }
  }

  private createPikminMesh(color: PikminColor): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: PIKMIN_HEX[color], roughness: 0.5 });
    const leafMat = new THREE.MeshStandardMaterial({ color: '#4ade80', roughness: 0.55 });
    const eyeMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const pupilMat = new THREE.MeshBasicMaterial({ color: '#0f172a' });

    const bodyGeo = new THREE.CapsuleGeometry(0.075, 0.18, 4, 8);
    const headGeo = new THREE.SphereGeometry(0.095, 10, 8);
    const stemGeo = new THREE.CylinderGeometry(0.012, 0.015, 0.18, 5);
    const leafGeo = new THREE.SphereGeometry(0.065, 6, 6);
    leafGeo.scale(1.3, 0.28, 0.75);
    const eyeGeo = new THREE.SphereGeometry(0.025, 6, 6);

    const body = new THREE.Mesh(bodyGeo, mat);
    body.position.y = 0.16;
    const head = new THREE.Mesh(headGeo, mat);
    head.position.y = 0.34;
    const stem = new THREE.Mesh(stemGeo, leafMat);
    stem.position.y = 0.49;
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.position.set(0.04, 0.58, 0);
    leaf.rotation.z = -0.35;

    const eL = new THREE.Mesh(eyeGeo, eyeMat);
    eL.position.set(-0.042, 0.35, 0.078);
    const eR = new THREE.Mesh(eyeGeo, eyeMat);
    eR.position.set(0.042, 0.35, 0.078);
    const pL = new THREE.Mesh(eyeGeo, pupilMat);
    pL.scale.setScalar(0.5);
    pL.position.set(-0.042, 0.35, 0.096);
    const pR = new THREE.Mesh(eyeGeo, pupilMat);
    pR.scale.setScalar(0.5);
    pR.position.set(0.042, 0.35, 0.096);

    g.add(body, head, stem, leaf, eL, eR, pL, pR);
    this.disposables.push(mat, leafMat, eyeMat, pupilMat, bodyGeo, headGeo, stemGeo, leafGeo, eyeGeo);
    return g;
  }

  public spawnExpedition(
    anchorX: number,
    anchorZ: number,
    getTerrainHeight: TerrainHeightSampler,
  ) {
    // Clear previous units/items
    for (const p of this.pikmin) this.root.remove(p.group);
    for (const pl of this.pellets) this.root.remove(pl.group);
    for (const sp of this.shipParts) this.root.remove(sp.group);
    for (const cr of this.creatures) this.root.remove(cr.group);
    this.pikmin.length = 0;
    this.pellets.length = 0;
    this.shipParts.length = 0;
    this.creatures.length = 0;

    this.x = anchorX;
    this.z = anchorZ;
    this.y = getTerrainHeight(anchorX, anchorZ);
    this.vx = 0;
    this.vz = 0;
    this.collectedParts = 0;

    // Position Dolphin Ship & 3 Onions around base camp
    this.shipPos.set(anchorX - 4.5, getTerrainHeight(anchorX - 4.5, anchorZ - 4.0), anchorZ - 4.0);
    this.shipGroup.position.copy(this.shipPos);

    const onionOffsets = [
      [4.5, -4.5],
      [6.2, 2.5],
      [-5.5, 4.5],
    ];
    for (let i = 0; i < this.onions.length; i++) {
      const ox = anchorX + onionOffsets[i][0];
      const oz = anchorZ + onionOffsets[i][1];
      this.onions[i].x = ox;
      this.onions[i].z = oz;
      this.onions[i].group.position.set(ox, getTerrainHeight(ox, oz), oz);
    }

    // Spawn starting 15 Pikmin squad (5 Red, 5 Yellow, 5 Blue)
    const colors: PikminColor[] = ['red', 'yellow', 'blue'];
    for (let i = 0; i < 15; i++) {
      this.addSinglePikmin(
        colors[i % 3],
        anchorX + (Math.random() - 0.5) * 2.2,
        anchorZ + (Math.random() - 0.5) * 2.2,
        getTerrainHeight,
      );
    }

    // Spawn 8 Collectible Nectar Pellets around the basin & hills
    const pelletOffsets: Array<[number, number, PikminColor, number]> = [
      [2.8, 4.2, 'red', 1],
      [-3.5, 5.5, 'blue', 1],
      [7.8, -1.5, 'yellow', 1],
      [-7.5, -1.0, 'red', 5],
      [9.5, 7.0, 'blue', 5],
      [-2.5, -8.5, 'yellow', 5],
      [12.5, -6.0, 'red', 1],
      [0.5, 11.5, 'blue', 1],
    ];
    for (const [dx, dz, col, val] of pelletOffsets) {
      this.spawnPellet(anchorX + dx, anchorZ + dz, col, val, getTerrainHeight);
    }

    // Spawn 3 Crashed Ship Parts uphill / across the terrain
    const partSpecs: Array<{ name: string; dx: number; dz: number; color: string; weight: number }> = [
      { name: 'Main Thruster', dx: 11.5, dz: -9.0, color: '#f59e0b', weight: 3 },
      { name: 'Chronos Reactor', dx: -12.0, dz: 8.0, color: '#a855f7', weight: 3 },
      { name: 'Ionium Radar', dx: 5.0, dz: 14.0, color: '#06b6d4', weight: 3 },
    ];
    for (const ps of partSpecs) {
      const px = anchorX + ps.dx;
      const pz = anchorZ + ps.dz;
      const py = getTerrainHeight(px, pz);
      const pg = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({
        color: ps.color,
        emissive: ps.color,
        emissiveIntensity: 0.35,
        roughness: 0.25,
        metalness: 0.78,
      });
      const coreGeo = new THREE.OctahedronGeometry(0.42, 0);
      const ringGeo = new THREE.TorusGeometry(0.55, 0.08, 8, 20);
      ringGeo.rotateX(Math.PI / 2);
      const core = new THREE.Mesh(coreGeo, mat);
      core.position.y = 0.45;
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.position.y = 0.45;
      pg.add(core, ring);
      pg.position.set(px, py, pz);
      this.root.add(pg);
      this.disposables.push(mat, coreGeo, ringGeo);

      this.shipParts.push({
        name: ps.name,
        group: pg,
        x: px,
        y: py,
        z: pz,
        weightNeeded: ps.weight,
        carriedByCount: 0,
        collected: false,
      });
    }

    // Spawn 4 Wild Grub-Beetle Creatures patrolling
    const creatureLocs = [
      [8.0, 8.5],
      [-9.5, -5.5],
      [14.0, 2.0],
      [-6.0, 12.5],
    ];
    for (const [dx, dz] of creatureLocs) {
      const cx = anchorX + dx;
      const cz = anchorZ + dz;
      const cy = getTerrainHeight(cx, cz);
      const cg = new THREE.Group();
      const shellMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.45 });
      const bellyMat = new THREE.MeshStandardMaterial({ color: '#fde68a', roughness: 0.75 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });
      const bodyGeo = new THREE.SphereGeometry(0.55, 14, 10);
      bodyGeo.scale(1.1, 0.78, 1.35);
      const body = new THREE.Mesh(bodyGeo, shellMat);
      body.position.y = 0.42;
      const faceGeo = new THREE.SphereGeometry(0.36, 12, 10);
      const face = new THREE.Mesh(faceGeo, bellyMat);
      face.position.set(0, 0.36, 0.45);
      const eGeo = new THREE.SphereGeometry(0.11, 8, 8);
      const eL = new THREE.Mesh(eGeo, eyeMat);
      eL.position.set(-0.2, 0.68, 0.56);
      const eR = new THREE.Mesh(eGeo, eyeMat);
      eR.position.set(0.2, 0.68, 0.56);
      cg.add(body, face, eL, eR);
      cg.position.set(cx, cy, cz);
      this.root.add(cg);
      this.disposables.push(shellMat, bellyMat, eyeMat, bodyGeo, faceGeo, eGeo);

      this.creatures.push({
        group: cg,
        x: cx,
        y: cy,
        z: cz,
        homeX: cx,
        homeZ: cz,
        yaw: 0,
        hp: 3,
        alive: true,
      });
    }
  }

  private addSinglePikmin(
    color: PikminColor,
    px: number,
    pz: number,
    getTerrainHeight: TerrainHeightSampler,
  ) {
    if (this.pikmin.length >= 34) return;
    const g = this.createPikminMesh(color);
    const py = getTerrainHeight(px, pz);
    g.position.set(px, py, pz);
    this.root.add(g);
    this.pikmin.push({
      color,
      group: g,
      x: px,
      y: py,
      z: pz,
      vx: 0,
      vy: 0,
      vz: 0,
      task: 'follow',
      targetIdx: -1,
      yaw: 0,
    });
  }

  private spawnPellet(
    px: number,
    pz: number,
    color: PikminColor,
    value: number,
    getTerrainHeight: TerrainHeightSampler,
  ) {
    const py = getTerrainHeight(px, pz);
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: PIKMIN_HEX[color],
      emissive: PIKMIN_HEX[color],
      emissiveIntensity: 0.2,
      roughness: 0.35,
    });
    const puckGeo = new THREE.CylinderGeometry(
      value >= 5 ? 0.48 : 0.32,
      value >= 5 ? 0.52 : 0.35,
      0.22,
      14,
    );
    const puck = new THREE.Mesh(puckGeo, mat);
    puck.position.y = 0.14;
    g.add(puck);
    g.position.set(px, py, pz);
    this.root.add(g);
    this.disposables.push(mat, puckGeo);
    this.pellets.push({
      value,
      color,
      group: g,
      x: px,
      y: py,
      z: pz,
      carriedByCount: 0,
      delivered: false,
    });
  }

  public throwPikmin(cameraYaw: number, onNotify: (msg: string) => void) {
    let closestIdx = -1;
    let bestD = Infinity;
    for (let i = 0; i < this.pikmin.length; i++) {
      const p = this.pikmin[i];
      if (p.task !== 'follow') continue;
      const d = Math.hypot(p.x - this.x, p.z - this.z);
      if (d < bestD) {
        bestD = d;
        closestIdx = i;
      }
    }
    if (closestIdx === -1) {
      onNotify('No idle Pikmin nearby — press E / Whistle to rally your squad!');
      return;
    }

    const unit = this.pikmin[closestIdx];
    const dirX = Math.sin(this.yaw) || -Math.sin(cameraYaw);
    const dirZ = Math.cos(this.yaw) || -Math.cos(cameraYaw);
    unit.x = this.x + dirX * 0.45;
    unit.z = this.z + dirZ * 0.45;
    unit.vx = dirX * 9.5;
    unit.vz = dirZ * 9.5;
    unit.vy = 6.2;
    unit.task = 'thrown';
    unit.targetIdx = -1;
  }

  public whistleRally(onNotify: (msg: string) => void) {
    this.whistleAge = 0;
    this.whistleRing.position.set(this.x, this.y + 0.06, this.z);
    this.whistleRing.scale.setScalar(0.5);
    this.whistleRing.visible = true;

    let rallied = 0;
    for (const p of this.pikmin) {
      if (p.task !== 'follow') {
        p.task = 'follow';
        p.targetIdx = -1;
        rallied++;
      }
    }
    onNotify(rallied > 0 ? `Whistled ${rallied} Pikmin back to squad` : 'Squad rallied!');
  }

  public step(ctx: ModeUpdateContext): ModeStateSummary {
    const { dt, elapsedSec, getTerrainHeight, sampleBuildings, sampleTrees, onNotify } = ctx;

    // Captain movement
    const walkSpeed = 6.8;
    this.vx = THREE.MathUtils.lerp(this.vx, ctx.wishX * walkSpeed, Math.min(1, dt * 11));
    this.vz = THREE.MathUtils.lerp(this.vz, ctx.wishZ * walkSpeed, Math.min(1, dt * 11));

    const safe = clampSafeMoveWithObstacles(
      this.x + this.vx * dt,
      this.y + 0.4,
      this.z + this.vz * dt,
      this.vx,
      this.vz,
      0.32,
      sampleBuildings,
      sampleTrees,
    );
    this.x = safe.x;
    this.z = safe.z;
    this.y = getTerrainHeight(this.x, this.z);

    const horizSpeed = Math.hypot(this.vx, this.vz);
    if (horizSpeed > 0.25) {
      const targetYaw = Math.atan2(this.vx, this.vz);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 12);
    }
    this.captainGroup.position.set(this.x, this.y, this.z);
    this.captainGroup.rotation.y = this.yaw;

    // Whistle ring fade
    if (this.whistleAge < 0.75) {
      this.whistleAge += dt;
      const t = this.whistleAge / 0.75;
      this.whistleRing.scale.setScalar(0.6 + t * 5.2);
      (this.whistleRing.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
      if (this.whistleAge >= 0.75) this.whistleRing.visible = false;
    }

    // Patrol wild creatures
    for (const cr of this.creatures) {
      if (!cr.alive) continue;
      cr.yaw += dt * 0.65;
      cr.x = cr.homeX + Math.sin(cr.yaw) * 2.2;
      cr.z = cr.homeZ + Math.cos(cr.yaw) * 2.2;
      cr.y = getTerrainHeight(cr.x, cr.z);
      cr.group.position.set(cr.x, cr.y, cr.z);
      cr.group.rotation.y = cr.yaw + Math.PI * 0.5;
    }

    // Reset carry counts before recounting
    for (const pl of this.pellets) pl.carriedByCount = 0;
    for (const sp of this.shipParts) sp.carriedByCount = 0;
    let activeWorkers = 0;

    for (let i = 0; i < this.pikmin.length; i++) {
      const p = this.pikmin[i];

      if (p.task === 'thrown') {
        p.vy -= 19.0 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const gy = getTerrainHeight(p.x, p.z);

        // Check collision with Creatures, Ship Parts, or Pellets mid-air/on landing!
        for (let ci = 0; ci < this.creatures.length; ci++) {
          const cr = this.creatures[ci];
          if (cr.alive && Math.hypot(p.x - cr.x, p.z - cr.z) < 1.15) {
            cr.hp--;
            p.vy = 3.5;
            p.vx = -p.vx * 0.3;
            p.vz = -p.vz * 0.3;
            if (cr.hp <= 0) {
              cr.alive = false;
              cr.group.visible = false;
              this.spawnPellet(cr.x, cr.z, p.color, 5, getTerrainHeight);
              onNotify('Defeated Wild Grub-Beetle! Dropped a 5-Pellet!');
            } else {
              onNotify(`Pikmin struck Grub-Beetle (${cr.hp} HP left)!`);
            }
            p.task = 'follow';
            break;
          }
        }

        if (p.task === 'thrown') {
          for (let si = 0; si < this.shipParts.length; si++) {
            const sp = this.shipParts[si];
            if (!sp.collected && Math.hypot(p.x - sp.x, p.z - sp.z) < 1.35) {
              p.task = 'carry_part';
              p.targetIdx = si;
              break;
            }
          }
        }

        if (p.task === 'thrown') {
          for (let pi = 0; pi < this.pellets.length; pi++) {
            const pl = this.pellets[pi];
            if (!pl.delivered && Math.hypot(p.x - pl.x, p.z - pl.z) < 1.25) {
              p.task = 'carry_pellet';
              p.targetIdx = pi;
              break;
            }
          }
        }

        if (p.y <= gy) {
          p.y = gy;
          p.vy = 0;
          if (p.task === 'thrown') {
            p.task = 'follow';
          }
        }
      } else if (p.task === 'carry_pellet') {
        const pl = this.pellets[p.targetIdx];
        if (!pl || pl.delivered) {
          p.task = 'follow';
        } else {
          pl.carriedByCount++;
          activeWorkers++;
          p.x = pl.x + Math.cos(i * 1.4) * 0.36;
          p.z = pl.z + Math.sin(i * 1.4) * 0.36;
          p.y = pl.y;
        }
      } else if (p.task === 'carry_part') {
        const sp = this.shipParts[p.targetIdx];
        if (!sp || sp.collected) {
          p.task = 'follow';
        } else {
          sp.carriedByCount++;
          activeWorkers++;
          p.x = sp.x + Math.cos(i * 1.6) * 0.55;
          p.z = sp.z + Math.sin(i * 1.6) * 0.55;
          p.y = sp.y;
        }
      } else {
        // Organic follow-the-captain swarm behind Captain
        const backX = this.x - Math.sin(this.yaw) * 1.15;
        const backZ = this.z - Math.cos(this.yaw) * 1.15;
        const ringAng = i * 2.39996;
        const ringRad = 0.45 + Math.sqrt((i % 16) + 1) * 0.36;
        const tx = backX + Math.cos(ringAng) * ringRad;
        const tz = backZ + Math.sin(ringAng) * ringRad;
        const dx = tx - p.x;
        const dz = tz - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.15) {
          const spd = Math.min(7.5, d * 5.2);
          p.x += (dx / d) * spd * dt;
          p.z += (dz / d) * spd * dt;
          p.yaw = Math.atan2(dx, dz);
        }
        p.y = getTerrainHeight(p.x, p.z) + Math.abs(Math.sin(elapsedSec * 12 + i)) * (d > 0.3 ? 0.08 : 0);
      }

      p.group.position.set(p.x, p.y, p.z);
      p.group.rotation.y = p.yaw;
    }

    // Move carried Pellets toward matching Onion
    for (const pl of this.pellets) {
      if (pl.delivered || pl.carriedByCount === 0) continue;
      const targetOnion =
        this.onions.find((o) => o.color === pl.color) || this.onions[0];
      const dx = targetOnion.x - pl.x;
      const dz = targetOnion.z - pl.z;
      const dist = Math.hypot(dx, dz);
      const speed = 2.4 + pl.carriedByCount * 0.65;
      if (dist < 1.25) {
        pl.delivered = true;
        pl.group.visible = false;
        const sprouts = pl.value >= 5 ? 4 : 2;
        for (let k = 0; k < sprouts; k++) {
          this.addSinglePikmin(
            pl.color,
            targetOnion.x + (Math.random() - 0.5) * 1.5,
            targetOnion.z + (Math.random() - 0.5) * 1.5,
            getTerrainHeight,
          );
        }
        onNotify(`Onion absorbed Pellet! Sprouted +${sprouts} Pikmin!`);
      } else {
        pl.x += (dx / dist) * speed * dt;
        pl.z += (dz / dist) * speed * dt;
        pl.y = getTerrainHeight(pl.x, pl.z) + 0.14;
        pl.group.position.set(pl.x, pl.y, pl.z);
      }
    }

    // Move carried Ship Parts toward Dolphin Ship
    for (const sp of this.shipParts) {
      sp.group.rotation.y += dt * 1.4;
      if (sp.collected || sp.carriedByCount === 0) continue;
      const dx = this.shipPos.x - sp.x;
      const dz = this.shipPos.z - sp.z;
      const dist = Math.hypot(dx, dz);
      const speed = 1.6 + sp.carriedByCount * 0.75;
      if (dist < 1.55) {
        sp.collected = true;
        sp.group.visible = false;
        this.collectedParts++;
        onNotify(
          `Recovered ${sp.name}! (${this.collectedParts}/${this.shipParts.length} Ship Parts)`,
        );
      } else {
        sp.x += (dx / dist) * speed * dt;
        sp.z += (dz / dist) * speed * dt;
        sp.y = getTerrainHeight(sp.x, sp.z) + 0.2;
        sp.group.position.set(sp.x, sp.y, sp.z);
      }
    }

    return {
      x: this.x,
      y: this.y + 0.65,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      speed: horizSpeed,
      pikminCount: this.pikmin.length,
      pikminCarried: activeWorkers,
      shipPartsCollected: this.collectedParts,
      totalShipParts: this.shipParts.length,
    };
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
  }
}

// ============================================================================
// 4. OPEN CUSTOM SLOT 8: CUSTOM 3D MODEL / HOVER EXPLORER BOT
// ============================================================================
export class MysteryBotManager {
  public readonly root = new THREE.Group();
  private readonly defaultRig = new THREE.Group();
  private readonly customMount = new THREE.Group();
  private readonly gyroRing: THREE.Mesh;

  private customObject: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private idleAction: THREE.AnimationAction | null = null;
  private moveAction: THREE.AnimationAction | null = null;
  private activeAnimMode: 'idle' | 'move' | 'none' = 'none';

  public customModelName: string | null = null;
  public customScale = 1.0;
  public customYawOffset = 0;

  public x = 0;
  public y = 0;
  public z = 1.4;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private yaw = 0;
  private grounded = true;
  private boostTimer = 0;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor() {
    const coreMat = new THREE.MeshPhysicalMaterial({
      color: '#ec4899',
      emissive: '#9d174d',
      emissiveIntensity: 0.35,
      roughness: 0.16,
      metalness: 0.75,
      clearcoat: 1.0,
    });
    const haloMat = new THREE.MeshStandardMaterial({
      color: '#67e8f9',
      emissive: '#06b6d4',
      emissiveIntensity: 0.65,
      roughness: 0.25,
    });
    const coreGeo = new THREE.SphereGeometry(0.28, 18, 14);
    const ringGeo = new THREE.TorusGeometry(0.45, 0.045, 10, 28);
    ringGeo.rotateX(Math.PI / 2);

    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.y = 0.75;
    this.gyroRing = new THREE.Mesh(ringGeo, haloMat);
    this.gyroRing.position.y = 0.75;
    this.defaultRig.add(core, this.gyroRing);

    this.root.add(this.defaultRig);
    this.root.add(this.customMount);
    this.disposables.push(coreMat, haloMat, coreGeo, ringGeo);
    this.root.visible = false;
  }

  public setCustomModel(loaded: LoadedCustomModel): void {
    this.clearCustomModel();
    this.customObject = loaded.object;
    this.customModelName = loaded.name;
    this.customMount.add(loaded.object);
    this.defaultRig.visible = false;
    this.customMount.scale.setScalar(this.customScale);
    this.customMount.rotation.y = this.customYawOffset;

    if (loaded.animations.length > 0) {
      this.mixer = new THREE.AnimationMixer(loaded.object);
      const clips = loaded.animations;
      const moveClip =
        clips.find((c) => /walk|run|jog|move|locomotion/i.test(c.name)) ||
        clips[clips.length > 1 ? 1 : 0];
      const idleClip =
        clips.find((c) => /idle|stand|breath|wait/i.test(c.name)) || clips[0];

      this.idleAction = this.mixer.clipAction(idleClip);
      this.moveAction = this.mixer.clipAction(moveClip);
      this.idleAction.play();
      this.activeAnimMode = 'idle';
    }
  }

  public clearCustomModel(): void {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.idleAction = null;
    this.moveAction = null;
    this.activeAnimMode = 'none';
    if (this.customObject) {
      this.customMount.remove(this.customObject);
      disposeObject3DTree(this.customObject);
      this.customObject = null;
    }
    this.customModelName = null;
    this.defaultRig.visible = true;
  }

  public setScale(scale: number): void {
    this.customScale = Math.max(0.35, Math.min(3.5, scale));
    this.customMount.scale.setScalar(this.customScale);
  }

  public rotateYaw90(): void {
    this.customYawOffset = (this.customYawOffset + Math.PI / 2) % (Math.PI * 2);
    this.customMount.rotation.y = this.customYawOffset;
  }

  public spawnAt(ax: number, az: number, getTerrainHeight: TerrainHeightSampler) {
    this.x = ax;
    this.z = az;
    this.y = getTerrainHeight(ax, az);
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.grounded = true;
  }

  public thrusterBurst(cameraYaw: number) {
    if (this.customObject) {
      if (this.grounded) {
        this.vy = 8.4;
        this.grounded = false;
      }
      return;
    }
    this.boostTimer = 0.45;
    this.vx += -Math.sin(cameraYaw) * 12.0;
    this.vz += -Math.cos(cameraYaw) * 12.0;
  }

  public step(ctx: ModeUpdateContext, sprintHeld = false): ModeStateSummary {
    const { dt, elapsedSec, getTerrainHeight, sampleBuildings, sampleTrees } = ctx;
    this.boostTimer = Math.max(0, this.boostTimer - dt);
    const spd = this.customObject ? (sprintHeld ? 12.0 : 6.4) : 11.0;
    if (this.boostTimer < 0.2) {
      this.vx = THREE.MathUtils.lerp(this.vx, ctx.wishX * spd, Math.min(1, dt * 8.5));
      this.vz = THREE.MathUtils.lerp(this.vz, ctx.wishZ * spd, Math.min(1, dt * 8.5));
    }

    const safe = clampSafeMoveWithObstacles(
      this.x + this.vx * dt,
      this.y + 0.5,
      this.z + this.vz * dt,
      this.vx,
      this.vz,
      0.42,
      sampleBuildings,
      sampleTrees,
    );
    this.x = safe.x;
    this.z = safe.z;
    const gy = getTerrainHeight(this.x, this.z);

    if (this.customObject) {
      this.vy -= 22.0 * dt;
      this.y += this.vy * dt;
      if (this.y <= gy) {
        this.y = gy;
        this.vy = 0;
        this.grounded = true;
      }
    } else {
      this.y = THREE.MathUtils.lerp(
        this.y,
        gy + Math.sin(elapsedSec * 3.4) * 0.14,
        Math.min(1, dt * 10),
      );
    }

    const speed = Math.hypot(this.vx, this.vz);
    if (speed > 0.2) {
      const targetYaw = Math.atan2(this.vx, this.vz);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 11);
    }
    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.y = this.yaw;

    if (this.defaultRig.visible) {
      this.gyroRing.rotation.z = Math.sin(elapsedSec * 2.5) * 0.25;
      this.gyroRing.rotation.y += dt * 4.5;
    }

    if (this.mixer && this.idleAction && this.moveAction) {
      const wantsMove = speed > 0.45;
      if (wantsMove && this.activeAnimMode !== 'move') {
        this.moveAction.reset().play();
        if (this.idleAction !== this.moveAction) {
          this.moveAction.crossFadeFrom(this.idleAction, 0.2, false);
        }
        this.activeAnimMode = 'move';
      } else if (!wantsMove && this.activeAnimMode !== 'idle') {
        this.idleAction.reset().play();
        if (this.idleAction !== this.moveAction) {
          this.idleAction.crossFadeFrom(this.moveAction, 0.25, false);
        }
        this.activeAnimMode = 'idle';
      }
      if (this.activeAnimMode === 'move') {
        this.moveAction.timeScale = Math.max(0.75, Math.min(2.2, speed / 5.2));
      } else {
        this.idleAction.timeScale = 1.0;
      }
      this.mixer.update(dt);
    }

    return {
      x: this.x,
      y: this.y + (this.customObject ? 0.9 * this.customScale : 0.75),
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      speed,
    };
  }

  public dispose() {
    this.clearCustomModel();
    for (const d of this.disposables) d.dispose();
  }
}
