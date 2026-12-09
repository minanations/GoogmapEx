import * as THREE from 'three';
import type { TileScrambleCompass } from '../types/world';
import type { BuildingConstraintSampler, TerrainHeightSampler } from './sphFluid';
import { soundFX } from './soundEffects';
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
  platformStreak?: number;
  platformLevelActive?: boolean;
  platformGoalReached?: boolean;
  pizzaMachTier?: number;
  pizzaWallClimbing?: boolean;
  pizzaDrifting?: boolean;
  knightTilesHopped?: number;
  knightCombo?: number;
  knightCoins?: number;
  knightCompass?: TileScrambleCompass;
  npcKnockouts?: number;
  marioJumpCombo?: number;
  marioCapturedNpc?: boolean;
  marioCappyOut?: boolean;
  planeAirspeed?: number;
  planeThrottle?: number;
  planeAltitudeAgl?: number;
  planePitchDeg?: number;
  planeRollDeg?: number;
  planeGrounded?: boolean;
  planeStalling?: boolean;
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
export { PizzaHeroManager } from './pizzaHero';
export { TileHopperManager, type ScrambleKey } from './tileHopperHero';
export { MarioHeroManager } from './marioHero';
export { PlaneHeroManager } from './planeHero';

// ============================================================================
// 2. INFINITE ANIMATED PLATFORM HERO + STREAMING TERRAIN COURSE GENERATOR
// ============================================================================
interface LevelPlatform {
  index: number;
  x: number;
  y: number;
  z: number;
  halfW: number;
  halfD: number;
  isMoving: boolean;
  baseX: number;
  baseZ: number;
  moveAmpX: number;
  moveSpeed: number;
  isBounce: boolean;
  visited: boolean;
  mesh: THREE.Group;
  disposePad: () => void;
}

interface LevelCoin {
  padIndex: number;
  x: number;
  y: number;
  z: number;
  collected: boolean;
  mesh: THREE.Mesh;
}

export interface PlatformHeroRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  capeMesh: THREE.Mesh;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

export function buildPlatformHeroRig(
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
): PlatformHeroRig {
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const suitMat = track(
    new THREE.MeshStandardMaterial({
      color: '#7c3aed',
      roughness: 0.36,
      metalness: 0.22,
    }),
  );
  const trimMat = track(
    new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      roughness: 0.35,
    }),
  );
  const visorMat = track(
    new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#0284c7',
      emissiveIntensity: 0.72,
      roughness: 0.12,
      metalness: 0.75,
    }),
  );
  const capeMat = track(
    new THREE.MeshStandardMaterial({
      color: '#f43f5e',
      roughness: 0.55,
      side: THREE.DoubleSide,
    }),
  );
  const boostMat = track(
    new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: '#06b6d4',
      emissiveIntensity: 0.7,
      roughness: 0.25,
    }),
  );

  // Chest & belt
  const torsoGeo = track(new THREE.CapsuleGeometry(0.17, 0.28, 6, 12));
  const torso = new THREE.Mesh(torsoGeo, suitMat);
  torso.position.y = 0.64;
  torso.castShadow = !isSoftwareGl;
  bodyGroup.add(torso);

  const beltGeo = track(new THREE.CylinderGeometry(0.18, 0.18, 0.08, 12));
  const belt = new THREE.Mesh(beltGeo, trimMat);
  belt.position.y = 0.48;
  bodyGroup.add(belt);

  // Helmeted Head + Glowing Visor + Fin Crest
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.04, 0);
  const headGeo = track(new THREE.SphereGeometry(0.2, 14, 12));
  const head = new THREE.Mesh(headGeo, trimMat);
  head.castShadow = !isSoftwareGl;
  const visorGeo = track(new THREE.BoxGeometry(0.28, 0.11, 0.14));
  const visor = new THREE.Mesh(visorGeo, visorMat);
  visor.position.set(0, 0.01, 0.14);
  const earGeo = track(new THREE.BoxGeometry(0.05, 0.13, 0.12));
  const earL = new THREE.Mesh(earGeo, suitMat);
  earL.position.set(-0.2, 0.02, 0);
  const earR = new THREE.Mesh(earGeo, suitMat);
  earR.position.set(0.2, 0.02, 0);
  const crestGeo = track(new THREE.BoxGeometry(0.05, 0.11, 0.22));
  const crest = new THREE.Mesh(crestGeo, visorMat);
  crest.position.set(0, 0.21, -0.02);
  headGroup.add(head, visor, earL, earR, crest);
  bodyGroup.add(headGroup);

  // Articulated Arms
  const armGeo = track(new THREE.CapsuleGeometry(0.055, 0.22, 5, 8));
  const gloveGeo = track(new THREE.SphereGeometry(0.075, 10, 8));
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.23, 0.78, 0);
  const lArm = new THREE.Mesh(armGeo, suitMat);
  lArm.position.y = -0.14;
  const lGlove = new THREE.Mesh(gloveGeo, trimMat);
  lGlove.position.y = -0.29;
  leftArmPivot.add(lArm, lGlove);
  bodyGroup.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.23, 0.78, 0);
  const rArm = new THREE.Mesh(armGeo, suitMat);
  rArm.position.y = -0.14;
  const rGlove = new THREE.Mesh(gloveGeo, trimMat);
  rGlove.position.y = -0.29;
  rightArmPivot.add(rArm, rGlove);
  bodyGroup.add(rightArmPivot);

  // Articulated Legs + Thruster Boots
  const legGeo = track(new THREE.CapsuleGeometry(0.064, 0.22, 5, 8));
  const bootGeo = track(new THREE.BoxGeometry(0.13, 0.12, 0.22));
  const soleGeo = track(new THREE.BoxGeometry(0.14, 0.035, 0.23));

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.1, 0.42, 0);
  const lLeg = new THREE.Mesh(legGeo, suitMat);
  lLeg.position.y = -0.16;
  const lBoot = new THREE.Mesh(bootGeo, trimMat);
  lBoot.position.set(0, -0.34, 0.04);
  const lSole = new THREE.Mesh(soleGeo, boostMat);
  lSole.position.set(0, -0.4, 0.04);
  leftLegPivot.add(lLeg, lBoot, lSole);
  bodyGroup.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.1, 0.42, 0);
  const rLeg = new THREE.Mesh(legGeo, suitMat);
  rLeg.position.y = -0.16;
  const rBoot = new THREE.Mesh(bootGeo, trimMat);
  rBoot.position.set(0, -0.34, 0.04);
  const rSole = new THREE.Mesh(soleGeo, boostMat);
  rSole.position.set(0, -0.4, 0.04);
  rightLegPivot.add(rLeg, rBoot, rSole);
  bodyGroup.add(rightLegPivot);

  // Flowing Hero Cape
  const capeGeo = track(new THREE.PlaneGeometry(0.38, 0.58));
  capeGeo.translate(0, -0.27, 0);
  const capeMesh = new THREE.Mesh(capeGeo, capeMat);
  capeMesh.position.set(0, 0.85, -0.17);
  capeMesh.rotation.x = 0.28;
  bodyGroup.add(capeMesh);

  return {
    root,
    bodyGroup,
    headGroup,
    capeMesh,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
  };
}

export class PlatformerManager {
  public readonly root = new THREE.Group();
  private readonly rig: PlatformHeroRig;
  private readonly shadowRing: THREE.Mesh;
  private readonly levelGroup = new THREE.Group();

  private platforms: LevelPlatform[] = [];
  private coins: LevelCoin[] = [];
  private collectedCoins = 0;
  private platformsCleared = 0;

  // Infinite generation frontier cursor
  private nextPadIndex = 0;
  private frontierX = 0;
  private frontierZ = 0;
  private frontierHeading = 0.25;
  private frontierTopY = 0;
  private lastIsSoftwareGl = false;

  // Shared materials reused across streamed infinite pads
  private readonly deckMat: THREE.MeshStandardMaterial;
  private readonly trimMat: THREE.MeshStandardMaterial;
  private readonly bounceMat: THREE.MeshStandardMaterial;
  private readonly milestoneMat: THREE.MeshStandardMaterial;
  private readonly pillarMat: THREE.MeshStandardMaterial;
  private readonly coinMat: THREE.MeshStandardMaterial;
  private readonly coinGeo: THREE.CylinderGeometry;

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
  private animPhase = 0;
  private stepAccum = 0;
  private squashY = 1;
  private squashVel = 0;

  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(isSoftwareGl: boolean) {
    this.lastIsSoftwareGl = isSoftwareGl;
    this.root.add(this.levelGroup);

    const shadowGeo = new THREE.CircleGeometry(0.36, 18);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.shadowRing = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowRing.renderOrder = 2;
    this.root.add(this.shadowRing);
    this.disposables.push(shadowGeo, shadowMat);

    this.rig = buildPlatformHeroRig(isSoftwareGl, this.disposables);
    this.root.add(this.rig.root);

    this.deckMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.48,
      metalness: 0.25,
    });
    this.trimMat = new THREE.MeshStandardMaterial({
      color: '#a855f7',
      emissive: '#6b21a8',
      emissiveIntensity: 0.35,
      roughness: 0.3,
    });
    this.bounceMat = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: '#0891b2',
      emissiveIntensity: 0.65,
      roughness: 0.2,
    });
    this.milestoneMat = new THREE.MeshStandardMaterial({
      color: '#10b981',
      emissive: '#059669',
      emissiveIntensity: 0.45,
      roughness: 0.25,
    });
    this.pillarMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.8,
      metalness: 0.2,
    });
    this.coinMat = new THREE.MeshStandardMaterial({
      color: '#facc15',
      emissive: '#ca8a04',
      emissiveIntensity: 0.5,
      roughness: 0.2,
      metalness: 0.85,
    });
    this.coinGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.08, 16);
    this.coinGeo.rotateX(Math.PI / 2);

    this.disposables.push(
      this.deckMat,
      this.trimMat,
      this.bounceMat,
      this.milestoneMat,
      this.pillarMat,
      this.coinMat,
      this.coinGeo,
    );
    this.root.visible = false;
  }

  public clearLevel() {
    for (const p of this.platforms) {
      this.levelGroup.remove(p.mesh);
      p.disposePad();
    }
    for (const c of this.coins) {
      this.levelGroup.remove(c.mesh);
    }
    this.platforms = [];
    this.coins = [];
    this.collectedCoins = 0;
    this.platformsCleared = 0;
    this.nextPadIndex = 0;
  }

  private extendCourseAhead(
    batchCount: number,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
    isSoftwareGl: boolean,
  ) {
    for (let k = 0; k < batchCount; k++) {
      const i = this.nextPadIndex++;
      let stepX = this.frontierX + Math.sin(this.frontierHeading) * 4.2;
      let stepZ = this.frontierZ + Math.cos(this.frontierHeading) * 4.2;

      if (i > 0) {
        const stepDist = 3.8 + ((i * 7) % 4) * 0.38;
        for (let attempt = 0; attempt < 8; attempt++) {
          const tryAng =
            this.frontierHeading +
            (attempt === 0 ? 0 : (attempt % 2 === 0 ? 1 : -1) * attempt * 0.38);
          const tx = this.frontierX + Math.sin(tryAng) * stepDist;
          const tz = this.frontierZ + Math.cos(tryAng) * stepDist;
          const gy = getTerrainHeight(tx, tz);
          if (!sampleBuildings(tx, gy + 1.0, tz, 1.45)) {
            stepX = tx;
            stepZ = tz;
            this.frontierHeading = tryAng + Math.sin(i * 0.87) * 0.42;
            break;
          }
        }
      } else {
        stepX = this.frontierX;
        stepZ = this.frontierZ;
      }

      const groundY = getTerrainHeight(stepX, stepZ);
      const isMilestone = i > 0 && i % 12 === 0;
      const isBounce = !isMilestone && i > 1 && i % 5 === 3;
      const isMoving = !isMilestone && !isBounce && i > 2 && i % 6 === 5;
      const jumpGain = i % 5 === 4 ? 2.25 : 0.78;
      const padTopY =
        i === 0
          ? groundY + 0.45
          : Math.max(groundY + 0.7, Math.min(groundY + 6.8, this.frontierTopY + jumpGain));
      const w = isMilestone ? 3.4 : isBounce ? 2.15 : Math.max(1.9, 2.55 - Math.min(0.45, i * 0.008));
      const d = w;

      const padGroup = new THREE.Group();
      const topGeo = new THREE.BoxGeometry(w, 0.34, d);
      const topMesh = new THREE.Mesh(
        topGeo,
        isBounce ? this.bounceMat : isMilestone ? this.milestoneMat : this.deckMat,
      );
      topMesh.position.y = -0.17;
      topMesh.castShadow = !isSoftwareGl;
      topMesh.receiveShadow = !isSoftwareGl;

      const rimGeo = new THREE.BoxGeometry(w + 0.14, 0.1, d + 0.14);
      const rimMesh = new THREE.Mesh(
        rimGeo,
        isBounce ? this.bounceMat : isMilestone ? this.milestoneMat : this.trimMat,
      );
      rimMesh.position.y = -0.05;

      const pillarH = Math.max(0.6, padTopY - groundY + 0.6);
      const pillarGeo = new THREE.CylinderGeometry(0.24, 0.34, pillarH, 8);
      const pillar = new THREE.Mesh(pillarGeo, this.pillarMat);
      pillar.position.y = -0.25 - pillarH * 0.5;
      padGroup.add(topMesh, rimMesh, pillar);

      const extraGeos: THREE.BufferGeometry[] = [topGeo, rimGeo, pillarGeo];
      if (isMilestone) {
        const poleGeo = new THREE.CylinderGeometry(0.055, 0.07, 2.6, 8);
        const pole = new THREE.Mesh(poleGeo, this.pillarMat);
        pole.position.set(0, 1.3, 0);
        const flagGeo = new THREE.BoxGeometry(0.95, 0.55, 0.05);
        const flag = new THREE.Mesh(flagGeo, this.milestoneMat);
        flag.position.set(0.48, 2.25, 0);
        padGroup.add(pole, flag);
        extraGeos.push(poleGeo, flagGeo);
      }

      padGroup.position.set(stepX, padTopY, stepZ);
      this.levelGroup.add(padGroup);

      this.platforms.push({
        index: i,
        x: stepX,
        y: padTopY,
        z: stepZ,
        halfW: w * 0.5,
        halfD: d * 0.5,
        isMoving,
        baseX: stepX,
        baseZ: stepZ,
        moveAmpX: isMoving ? 1.85 : 0,
        moveSpeed: 1.55 + (i % 4) * 0.3,
        isBounce,
        visited: i === 0,
        mesh: padGroup,
        disposePad: () => {
          for (const g of extraGeos) g.dispose();
        },
      });

      if (i > 0) {
        const coinMesh = new THREE.Mesh(this.coinGeo, this.coinMat);
        coinMesh.position.set(stepX, padTopY + 0.95, stepZ);
        this.levelGroup.add(coinMesh);
        this.coins.push({
          padIndex: i,
          x: stepX,
          y: padTopY + 0.95,
          z: stepZ,
          collected: false,
          mesh: coinMesh,
        });
      }

      this.frontierX = stepX;
      this.frontierZ = stepZ;
      this.frontierTopY = padTopY;
    }
  }

  private trimBehind(minKeepIndex: number) {
    while (this.platforms.length > 0 && this.platforms[0].index < minKeepIndex) {
      const old = this.platforms.shift();
      if (old) {
        this.levelGroup.remove(old.mesh);
        old.disposePad();
      }
    }
    while (this.coins.length > 0 && this.coins[0].padIndex < minKeepIndex) {
      const oldC = this.coins.shift();
      if (oldC) {
        this.levelGroup.remove(oldC.mesh);
      }
    }
  }

  public generateTerrainLevel(
    anchorX: number,
    anchorZ: number,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
    isSoftwareGl: boolean,
  ) {
    this.clearLevel();
    this.lastIsSoftwareGl = isSoftwareGl;
    this.frontierX = anchorX;
    this.frontierZ = anchorZ;
    this.frontierHeading = 0.25;
    this.frontierTopY = getTerrainHeight(anchorX, anchorZ) + 0.45;

    this.extendCourseAhead(18, getTerrainHeight, sampleBuildings, isSoftwareGl);

    this.x = anchorX;
    this.z = anchorZ;
    this.y = getTerrainHeight(anchorX, anchorZ) + 0.6;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.jumpsRemaining = 2;
    this.squashY = 1;
    this.squashVel = 0;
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
      this.vy = 8.9;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpsRemaining = 1;
      this.squashY = 1.32;
      soundFX.playJump('platformer');
      return;
    }
    if (this.jumpsRemaining > 0) {
      this.vy = 8.4;
      this.jumpsRemaining--;
      this.spinFlip = Math.PI * 2;
      this.squashY = 1.28;
      soundFX.playJump('platformer');
    }
  }

  public airDash(cameraYaw: number) {
    if (this.dashTimer > 0) return;
    this.dashTimer = 0.46;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const useFwd = Math.hypot(this.vx, this.vz) > 0.4;
    const dx = useFwd ? fx : -Math.sin(cameraYaw);
    const dz = useFwd ? fz : -Math.cos(cameraYaw);
    this.vx = dx * 15.8;
    this.vz = dz * 15.8;
    this.vy = Math.max(this.vy, 2.4);
    this.squashY = 0.78;
    soundFX.playAction('dash');
  }

  public step(ctx: ModeUpdateContext): ModeStateSummary {
    const { dt, elapsedSec, getTerrainHeight, sampleBuildings, sampleTrees, onNotify } =
      ctx;

    // Stream infinite new platforms ahead and cull far-behind platforms cleanly
    const distToFrontier = Math.hypot(this.x - this.frontierX, this.z - this.frontierZ);
    if (this.platforms.length > 0 && distToFrontier < 34) {
      this.extendCourseAhead(10, getTerrainHeight, sampleBuildings, this.lastIsSoftwareGl);
      this.trimBehind(this.nextPadIndex - 44);
    }

    // Animate moving platforms & spinning coins
    for (let i = 0; i < this.platforms.length; i++) {
      const p = this.platforms[i];
      if (p.isMoving) {
        p.x = p.baseX + Math.sin(elapsedSec * p.moveSpeed + p.index) * p.moveAmpX;
        p.mesh.position.x = p.x;
      }
    }
    for (const c of this.coins) {
      if (!c.collected) {
        c.mesh.rotation.y += dt * 3.4;
        c.mesh.position.y = c.y + Math.sin(elapsedSec * 4.2 + c.x) * 0.14;
      }
    }

    this.dashTimer = Math.max(0, this.dashTimer - dt);
    const runSpeed = 9.0;
    if (this.dashTimer < 0.22) {
      this.vx = THREE.MathUtils.lerp(this.vx, ctx.wishX * runSpeed, Math.min(1, dt * 12));
      this.vz = THREE.MathUtils.lerp(this.vz, ctx.wishZ * runSpeed, Math.min(1, dt * 12));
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
        Math.abs(this.x - p.x) <= p.halfW + 0.24 &&
        Math.abs(this.z - p.z) <= p.halfD + 0.24
      ) {
        if (prevY >= p.y - 0.35 && this.y <= p.y + 0.1 && this.vy <= 0) {
          floorY = Math.max(floorY, p.y);
          if (!p.visited) {
            p.visited = true;
            this.platformsCleared++;
            if (p.index > 0 && p.index % 12 === 0) {
              onNotify(`Milestone Platform ${p.index}! Course keeps going infinitely!`);
            }
          }
          if (p.isBounce) landedBounce = true;
        }
      }
    }

    if (this.y <= floorY) {
      if (!this.grounded && this.vy < -6) {
        this.squashY = 0.68;
      }
      this.y = floorY;
      if (landedBounce) {
        this.vy = 14.2;
        this.grounded = false;
        this.jumpsRemaining = 1;
        this.spinFlip = Math.PI * 2;
        this.squashY = 1.38;
        soundFX.playAction('pad');
      } else {
        this.vy = 0;
        this.grounded = true;
        this.coyoteTimer = 0.16;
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
        if (d < 1.2) {
          c.collected = true;
          c.mesh.visible = false;
          this.collectedCoins++;
          soundFX.playAction('coin');
          onNotify(`Star Coin #${this.collectedCoins}!`);
        }
      }
    }

    const horizSpeed = Math.hypot(this.vx, this.vz);
    if (horizSpeed > 0.25) {
      const targetYaw = Math.atan2(this.vx, this.vz);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 14);
    }

    // Squash & stretch spring + articulated hero limbs animation
    const springF = (1 - this.squashY) * 140 - this.squashVel * 16;
    this.squashVel += springF * dt;
    this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVel * dt, 0.58, 1.42);
    const invXZ = 1 / Math.sqrt(Math.max(0.5, this.squashY));

    this.spinFlip = Math.max(0, this.spinFlip - dt * 13);
    this.animPhase += dt * (3.5 + horizSpeed * 1.45);

    this.rig.root.position.set(this.x, this.y, this.z);
    this.rig.root.rotation.set(this.spinFlip, this.yaw, 0);
    this.rig.bodyGroup.scale.set(invXZ, this.squashY, invXZ);
    this.rig.bodyGroup.rotation.x = this.dashTimer > 0.1 ? 0.55 : Math.min(0.24, horizSpeed * 0.025);

    if (this.dashTimer > 0.1) {
      this.rig.leftArmPivot.rotation.set(1.1, 0, -0.3);
      this.rig.rightArmPivot.rotation.set(1.1, 0, 0.3);
      this.rig.leftLegPivot.rotation.x = 0.65;
      this.rig.rightLegPivot.rotation.x = 0.35;
    } else if (!this.grounded) {
      this.rig.leftArmPivot.rotation.set(-2.1, 0, -0.35);
      this.rig.rightArmPivot.rotation.set(-2.1, 0, 0.35);
      this.rig.leftLegPivot.rotation.x = -0.65;
      this.rig.rightLegPivot.rotation.x = 0.45;
    } else if (horizSpeed > 0.25) {
      const swing = Math.sin(this.animPhase) * Math.min(1.05, 0.35 + horizSpeed * 0.085);
      this.rig.leftLegPivot.rotation.x = swing;
      this.rig.rightLegPivot.rotation.x = -swing;
      this.rig.leftArmPivot.rotation.set(-swing * 0.9, 0, -0.14);
      this.rig.rightArmPivot.rotation.set(swing * 0.9, 0, 0.14);
      this.rig.bodyGroup.position.y = Math.abs(Math.sin(this.animPhase)) * 0.06;
      this.stepAccum += horizSpeed * dt;
      if (this.stepAccum >= 2.05) {
        this.stepAccum = 0;
        soundFX.playFootstep('platformer', 1.0);
      }
    } else {
      const breathe = Math.sin(elapsedSec * 3.0) * 0.03;
      this.rig.bodyGroup.position.y = 0;
      this.rig.leftLegPivot.rotation.x = 0;
      this.rig.rightLegPivot.rotation.x = 0;
      this.rig.leftArmPivot.rotation.set(breathe, 0, -0.16);
      this.rig.rightArmPivot.rotation.set(-breathe, 0, 0.16);
    }

    this.rig.capeMesh.rotation.x =
      0.26 + Math.min(0.95, horizSpeed * 0.09) + Math.sin(elapsedSec * 9.5) * 0.09;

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
      platformTotalCoins: this.collectedCoins + this.coins.filter((c) => !c.collected).length,
      platformStreak: this.platformsCleared,
      platformLevelActive: this.platforms.length > 0,
      platformGoalReached: false,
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

export function buildAccuratePikminModel(
  color: PikminColor,
  topStage: 'leaf' | 'bud' | 'flower',
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  const g = new THREE.Group();
  const bodyHex =
    color === 'red' ? '#ef4444' : color === 'yellow' ? '#facc15' : '#3b82f6';
  const bodyMat = track(new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.44 }));
  const stemMat = track(new THREE.MeshStandardMaterial({ color: '#84cc16', roughness: 0.52 }));
  const scleraMat = track(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const pupilMat = track(new THREE.MeshBasicMaterial({ color: '#09090b' }));
  const mouthMat = track(new THREE.MeshBasicMaterial({ color: '#0f172a' }));
  const flowerMat = track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35 }));
  const pollenMat = track(new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.4 }));

  // Slender pear-shaped Pikmin torso (narrow neck, gently flared belly)
  const torsoGeo = track(new THREE.CylinderGeometry(0.052, 0.088, 0.22, 10));
  const torso = new THREE.Mesh(torsoGeo, bodyMat);
  torso.position.y = 0.2;
  g.add(torso);

  // Cute stubby skinny legs & feet
  const legGeo = track(new THREE.CylinderGeometry(0.017, 0.015, 0.11, 6));
  const footGeo = track(new THREE.SphereGeometry(0.025, 6, 6));
  footGeo.scale(0.95, 0.55, 1.45);
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(legGeo, bodyMat);
    leg.position.set(side * 0.036, 0.06, 0);
    const foot = new THREE.Mesh(footGeo, bodyMat);
    foot.position.set(side * 0.038, 0.015, 0.018);
    g.add(leg, foot);
  }

  // Skinny outward arms with little round hands
  const armGeo = track(new THREE.CylinderGeometry(0.014, 0.012, 0.13, 6));
  const handGeo = track(new THREE.SphereGeometry(0.02, 6, 6));
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeo, bodyMat);
    arm.position.set(side * 0.09, 0.23, 0.01);
    arm.rotation.z = side * 0.65;
    const hand = new THREE.Mesh(handGeo, bodyMat);
    hand.position.set(side * 0.135, 0.18, 0.02);
    g.add(arm, hand);
  }

  // Prominent large bulbous Pikmin head
  const headGeo = track(new THREE.SphereGeometry(0.115, 14, 12));
  const head = new THREE.Mesh(headGeo, bodyMat);
  head.position.y = 0.36;
  head.scale.set(1.0, 0.96, 1.04);
  g.add(head);

  // Iconic large bulbous white sclera eyes + crisp dark pupils
  const eyeGeo = track(new THREE.SphereGeometry(0.032, 8, 8));
  const pupGeo = track(new THREE.SphereGeometry(0.017, 6, 6));
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, scleraMat);
    eye.position.set(side * 0.048, 0.375, 0.095);
    eye.scale.set(0.92, 1.08, 0.72);
    const pup = new THREE.Mesh(pupGeo, pupilMat);
    pup.position.set(0, 0, 0.024);
    eye.add(pup);
    g.add(eye);
  }

  // Species-authentic signature anatomy:
  if (color === 'red') {
    // Red Pikmin: distinct long pointed cone nose
    const noseGeo = track(new THREE.ConeGeometry(0.028, 0.095, 8));
    noseGeo.rotateX(Math.PI / 2);
    const nose = new THREE.Mesh(noseGeo, bodyMat);
    nose.position.set(0, 0.345, 0.142);
    g.add(nose);
  } else if (color === 'yellow') {
    // Yellow Pikmin: wide flared leaf-shaped ear lobes on both sides of head
    const earGeo = track(new THREE.ConeGeometry(0.048, 0.13, 6));
    earGeo.scale(0.45, 1.0, 0.95);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, bodyMat);
      ear.position.set(side * 0.125, 0.385, -0.005);
      ear.rotation.z = -side * 1.15;
      ear.rotation.y = side * 0.25;
      g.add(ear);
    }
  } else {
    // Blue Pikmin: iconic open oval mouth/gill opening on lower face
    const mouthRingGeo = track(new THREE.TorusGeometry(0.024, 0.007, 6, 12));
    const mouthInnerGeo = track(new THREE.CircleGeometry(0.021, 10));
    const mouthRing = new THREE.Mesh(mouthRingGeo, bodyMat);
    mouthRing.position.set(0, 0.325, 0.112);
    mouthRing.scale.set(1.25, 0.75, 1);
    const mouthInner = new THREE.Mesh(mouthInnerGeo, mouthMat);
    mouthInner.position.set(0, 0.325, 0.114);
    mouthInner.scale.set(1.2, 0.72, 1);
    g.add(mouthRing, mouthInner);
  }

  // Curved arched green sprout stem rising from crown
  const stem1Geo = track(new THREE.CylinderGeometry(0.011, 0.016, 0.12, 6));
  const stem1 = new THREE.Mesh(stem1Geo, stemMat);
  stem1.position.set(0, 0.51, -0.01);
  stem1.rotation.x = -0.22;
  const stem2Geo = track(new THREE.CylinderGeometry(0.009, 0.011, 0.11, 6));
  const stem2 = new THREE.Mesh(stem2Geo, stemMat);
  stem2.position.set(0, 0.6, -0.045);
  stem2.rotation.x = -0.78;
  g.add(stem1, stem2);

  // Leaf / Bud / 5-Petal White Blossom at tip
  if (topStage === 'leaf') {
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, 0);
    bladeShape.quadraticCurveTo(0.06, 0.04, 0, 0.13);
    bladeShape.quadraticCurveTo(-0.06, 0.04, 0, 0);
    const leafGeo = track(new THREE.ShapeGeometry(bladeShape, 8));
    const leafMatDouble = track(
      new THREE.MeshStandardMaterial({
        color: '#22c55e',
        roughness: 0.45,
        side: THREE.DoubleSide,
      }),
    );
    const leaf = new THREE.Mesh(leafGeo, leafMatDouble);
    leaf.position.set(0, 0.635, -0.08);
    leaf.rotation.x = -1.15;
    g.add(leaf);
  } else if (topStage === 'bud') {
    const budGeo = track(new THREE.SphereGeometry(0.036, 8, 8));
    budGeo.scale(0.85, 1.35, 0.85);
    const bud = new THREE.Mesh(budGeo, flowerMat);
    bud.position.set(0, 0.64, -0.085);
    g.add(bud);
  } else {
    const flowerGroup = new THREE.Group();
    flowerGroup.position.set(0, 0.64, -0.085);
    flowerGroup.rotation.x = -0.65;
    const petalGeo = track(new THREE.SphereGeometry(0.028, 7, 6));
    petalGeo.scale(0.85, 0.35, 1.35);
    for (let p = 0; p < 5; p++) {
      const a = (p * Math.PI * 2) / 5;
      const pet = new THREE.Mesh(petalGeo, flowerMat);
      pet.position.set(Math.sin(a) * 0.036, 0, Math.cos(a) * 0.036);
      pet.rotation.y = a;
      flowerGroup.add(pet);
    }
    const centerGeo = track(new THREE.SphereGeometry(0.022, 7, 7));
    const center = new THREE.Mesh(centerGeo, pollenMat);
    flowerGroup.add(center);
    g.add(flowerGroup);
  }

  return g;
}

export interface OlimarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

export function buildOlimarRig(
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
): OlimarRig {
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const creamSuitMat = track(new THREE.MeshStandardMaterial({ color: '#f3f2c9', roughness: 0.48 }));
  const skinMat = track(new THREE.MeshStandardMaterial({ color: '#fbd1b0', roughness: 0.56 }));
  const noseMat = track(new THREE.MeshStandardMaterial({ color: '#f7a583', roughness: 0.48 }));
  const hairMat = track(new THREE.MeshStandardMaterial({ color: '#7c5338', roughness: 0.72 }));
  const gloveRedMat = track(new THREE.MeshStandardMaterial({ color: '#ea580c', roughness: 0.42 }));
  const darkCuffMat = track(new THREE.MeshStandardMaterial({ color: '#27272a', roughness: 0.55 }));
  const packRedMat = track(new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.4 }));
  const yellowTankMat = track(new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.35 }));
  const blueBtnMat = track(new THREE.MeshStandardMaterial({ color: '#2563eb', roughness: 0.3 }));
  const redBtnMat = track(new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.3 }));
  const silverMat = track(new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.25, metalness: 0.72 }));
  const lineEyeMat = track(new THREE.MeshBasicMaterial({ color: '#1e1b18' }));
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: '#e0f2fe',
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }),
  );
  const antGlowMat = track(
    new THREE.MeshStandardMaterial({
      color: '#f472b6',
      emissive: '#ec4899',
      emissiveIntensity: 1.1,
      roughness: 0.2,
    }),
  );

  // Stocky cream astronaut torso
  const torsoGeo = track(new THREE.CapsuleGeometry(0.19, 0.24, 6, 12));
  const torso = new THREE.Mesh(torsoGeo, creamSuitMat);
  torso.position.y = 0.44;
  torso.castShadow = !isSoftwareGl;
  bodyGroup.add(torso);

  // Two signature blue & red chest buttons
  const btnGeo = track(new THREE.SphereGeometry(0.032, 8, 8));
  const blueBtn = new THREE.Mesh(btnGeo, blueBtnMat);
  blueBtn.position.set(0.05, 0.51, 0.185);
  const redBtn = new THREE.Mesh(btnGeo, redBtnMat);
  redBtn.position.set(0.05, 0.42, 0.188);
  bodyGroup.add(blueBtn, redBtn);

  // Silver collar ring & silver whistle
  const collarGeo = track(new THREE.TorusGeometry(0.18, 0.035, 8, 16));
  collarGeo.rotateX(Math.PI / 2);
  const collar = new THREE.Mesh(collarGeo, silverMat);
  collar.position.set(0, 0.65, 0.01);
  const whistleGeo = track(new THREE.CylinderGeometry(0.032, 0.032, 0.085, 10));
  whistleGeo.rotateZ(Math.PI / 2);
  const whistle = new THREE.Mesh(whistleGeo, silverMat);
  whistle.position.set(0.02, 0.62, 0.21);
  bodyGroup.add(collar, whistle);

  // Red life-support backpack + yellow side capsule tank
  const packGeo = track(new THREE.BoxGeometry(0.28, 0.28, 0.16));
  const pack = new THREE.Mesh(packGeo, packRedMat);
  pack.position.set(0, 0.47, -0.2);
  const tankGeo = track(new THREE.CapsuleGeometry(0.052, 0.12, 6, 8));
  const tank = new THREE.Mesh(tankGeo, yellowTankMat);
  tank.position.set(-0.15, 0.49, -0.22);
  bodyGroup.add(pack, tank);

  // Articulated Cream Arms + Dark Cuffs + Orange-Red Gloves
  const armGeo = track(new THREE.CapsuleGeometry(0.058, 0.15, 5, 8));
  const cuffGeo = track(new THREE.CylinderGeometry(0.068, 0.068, 0.045, 10));
  const gloveGeo = track(new THREE.SphereGeometry(0.078, 10, 8));

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.22, 0.55, 0);
  const lArm = new THREE.Mesh(armGeo, creamSuitMat);
  lArm.position.y = -0.09;
  const lCuff = new THREE.Mesh(cuffGeo, darkCuffMat);
  lCuff.position.y = -0.18;
  const lGlove = new THREE.Mesh(gloveGeo, gloveRedMat);
  lGlove.position.y = -0.24;
  leftArmPivot.add(lArm, lCuff, lGlove);
  bodyGroup.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.22, 0.55, 0);
  const rArm = new THREE.Mesh(armGeo, creamSuitMat);
  rArm.position.y = -0.09;
  const rCuff = new THREE.Mesh(cuffGeo, darkCuffMat);
  rCuff.position.y = -0.18;
  const rGlove = new THREE.Mesh(gloveGeo, gloveRedMat);
  rGlove.position.y = -0.24;
  rightArmPivot.add(rArm, rCuff, rGlove);
  bodyGroup.add(rightArmPivot);

  // Stubby Cream Legs + Red-soled/trimmed Boots
  const legGeo = track(new THREE.CapsuleGeometry(0.068, 0.12, 5, 8));
  const shoeGeo = track(new THREE.BoxGeometry(0.135, 0.085, 0.21));
  const soleGeo = track(new THREE.BoxGeometry(0.142, 0.032, 0.22));

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.1, 0.24, 0);
  const lLeg = new THREE.Mesh(legGeo, creamSuitMat);
  lLeg.position.y = -0.09;
  const lShoe = new THREE.Mesh(shoeGeo, creamSuitMat);
  lShoe.position.set(0, -0.19, 0.04);
  const lSole = new THREE.Mesh(soleGeo, redBtnMat);
  lSole.position.set(0, -0.225, 0.04);
  leftLegPivot.add(lLeg, lShoe, lSole);
  bodyGroup.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.1, 0.24, 0);
  const rLeg = new THREE.Mesh(legGeo, creamSuitMat);
  rLeg.position.y = -0.09;
  const rShoe = new THREE.Mesh(shoeGeo, creamSuitMat);
  rShoe.position.set(0, -0.19, 0.04);
  const rSole = new THREE.Mesh(soleGeo, redBtnMat);
  rSole.position.set(0, -0.225, 0.04);
  rightLegPivot.add(rLeg, rShoe, rSole);
  bodyGroup.add(rightLegPivot);

  // Big Hocotate Head inside clear glass dome!
  const headCenterY = 0.87;
  const headGeo = track(new THREE.SphereGeometry(0.21, 14, 12));
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.y = headCenterY;
  head.scale.set(1.06, 0.94, 1.0);
  bodyGroup.add(head);

  // Pointed Hocotate Ears on both sides
  const earGeo = track(new THREE.ConeGeometry(0.068, 0.16, 6));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(side * 0.23, headCenterY - 0.01, -0.02);
    ear.rotation.z = -side * 1.25;
    ear.rotation.y = side * 0.32;
    bodyGroup.add(ear);
  }

  // Iconic Big Bulbous Peach Nose
  const bigNoseGeo = track(new THREE.SphereGeometry(0.115, 14, 12));
  bigNoseGeo.scale(0.95, 0.88, 1.18);
  const nose = new THREE.Mesh(bigNoseGeo, noseMat);
  nose.position.set(0, headCenterY - 0.02, 0.235);
  bodyGroup.add(nose);

  // Iconic Closed Horizontal Line Eyes (-  -)
  const eyeLineGeo = track(new THREE.CapsuleGeometry(0.014, 0.055, 4, 6));
  eyeLineGeo.rotateZ(Math.PI / 2);
  for (const side of [-1, 1]) {
    const eyeLine = new THREE.Mesh(eyeLineGeo, lineEyeMat);
    eyeLine.position.set(side * 0.085, headCenterY + 0.055, 0.195);
    eyeLine.rotation.y = side * 0.22;
    bodyGroup.add(eyeLine);
  }

  // Signature 3 little brown hair tufts on crown of head!
  const tuftGeo = track(new THREE.ConeGeometry(0.026, 0.095, 6));
  const tuftSpecs: Array<[number, number, number, number]> = [
    [-0.042, headCenterY + 0.22, 0.02, 0.32],
    [0.0, headCenterY + 0.235, 0.0, -0.06],
    [0.045, headCenterY + 0.22, -0.02, -0.35],
  ];
  for (const [tx, ty, tz, rz] of tuftSpecs) {
    const tuft = new THREE.Mesh(tuftGeo, hairMat);
    tuft.position.set(tx, ty, tz);
    tuft.rotation.z = rz;
    tuft.rotation.x = 0.22;
    bodyGroup.add(tuft);
  }

  // Wide Clear Glass Dome Helmet + Antenna + Glowing Pink Beacon Tip
  const domeGeo = track(new THREE.SphereGeometry(0.32, 16, 14));
  const dome = new THREE.Mesh(domeGeo, glassMat);
  dome.position.y = headCenterY + 0.02;
  dome.scale.set(1.06, 0.96, 1.06);

  const antStemGeo = track(new THREE.CylinderGeometry(0.012, 0.015, 0.34, 6));
  const antStem = new THREE.Mesh(antStemGeo, creamSuitMat);
  antStem.position.set(0, headCenterY + 0.44, -0.07);
  antStem.rotation.x = -0.35;

  const antTipGeo = track(new THREE.SphereGeometry(0.058, 10, 10));
  const antTip = new THREE.Mesh(antTipGeo, antGlowMat);
  antTip.position.set(0, headCenterY + 0.59, -0.14);

  bodyGroup.add(dome, antStem, antTip);

  return {
    root,
    bodyGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
  };
}

interface FlightState {
  active: boolean;
  t: number;
  duration: number;
  startX: number;
  startY: number;
  startZ: number;
  endX: number;
  endZ: number;
}

export class PikminWorldManager {
  public readonly root = new THREE.Group();
  private olimarRig!: OlimarRig;
  private readonly whistleRing: THREE.Mesh;
  private whistleAge = 99;

  private readonly onions: Array<{
    color: PikminColor;
    x: number;
    y: number;
    z: number;
    group: THREE.Group;
    rotor: THREE.Group;
    flight: FlightState;
  }> = [];
  private readonly shipPos = new THREE.Vector3();
  private readonly shipGroup = new THREE.Group();
  private shipThrusterL!: THREE.Mesh;
  private shipThrusterR!: THREE.Mesh;
  private shipFlight: FlightState = {
    active: false,
    t: 0,
    duration: 2.3,
    startX: 0,
    startY: 0,
    startZ: 0,
    endX: 0,
    endZ: 0,
  };
  private onionFlightCooldown = 0;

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
  private walkPhase = 0;
  private stepAccum = 0;
  private collectedParts = 0;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly isSoftwareGl: boolean;

  constructor(isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
    this.olimarRig = buildOlimarRig(isSoftwareGl, this.disposables);
    this.root.add(this.olimarRig.root);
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

  private buildDolphinShip() {
    const hullMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      roughness: 0.25,
      metalness: 0.55,
    });
    const redMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.36 });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.4,
      metalness: 0.8,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#0284c7',
      emissiveIntensity: 0.45,
      roughness: 0.12,
      metalness: 0.3,
    });
    const flameMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });

    // Bulbous S.S. Dolphin Rocket Fuselage + Red Nosecone
    const hullGeo = new THREE.CylinderGeometry(0.66, 0.96, 1.9, 18);
    const baseRingGeo = new THREE.CylinderGeometry(0.98, 0.72, 0.55, 18);
    const noseGeo = new THREE.ConeGeometry(0.68, 1.15, 18);
    const domeFrameGeo = new THREE.TorusGeometry(0.42, 0.065, 10, 20);
    const domeGeo = new THREE.SphereGeometry(0.39, 14, 12);
    const podGeo = new THREE.CylinderGeometry(0.24, 0.34, 1.15, 14);
    const nozzleGeo = new THREE.CylinderGeometry(0.24, 0.36, 0.32, 14);
    const dorsalGeo = new THREE.BoxGeometry(0.12, 0.85, 0.58);
    const flameGeo = new THREE.ConeGeometry(0.32, 1.25, 12);
    flameGeo.rotateX(Math.PI);

    const hull = new THREE.Mesh(hullGeo, hullMat);
    hull.position.y = 1.48;
    hull.castShadow = !this.isSoftwareGl;

    const baseSkirt = new THREE.Mesh(baseRingGeo, redMat);
    baseSkirt.position.y = 0.52;

    const nose = new THREE.Mesh(noseGeo, redMat);
    nose.position.y = 2.98;
    nose.castShadow = !this.isSoftwareGl;

    // Circular Blue Cockpit Porthole
    const domeFrame = new THREE.Mesh(domeFrameGeo, darkMetalMat);
    domeFrame.position.set(0, 1.65, 0.78);
    const dome = new THREE.Mesh(domeGeo, glassMat);
    dome.position.set(0, 1.65, 0.72);

    // Dorsal Tail Fin
    const dorsal = new THREE.Mesh(dorsalGeo, redMat);
    dorsal.position.set(0, 0.95, -0.95);
    dorsal.rotation.x = -0.35;

    // Twin Outrigger Retro Rocket Pods (Left & Right)
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(podGeo, hullMat);
      pod.position.set(side * 1.18, 0.88, 0);
      pod.rotation.z = side * 0.2;
      const bell = new THREE.Mesh(nozzleGeo, redMat);
      bell.position.set(side * 1.28, 0.25, 0);
      this.shipGroup.add(pod, bell);
    }

    this.shipThrusterL = new THREE.Mesh(flameGeo, flameMat);
    this.shipThrusterL.position.set(-1.28, -0.42, 0);
    this.shipThrusterL.visible = false;
    this.shipThrusterR = new THREE.Mesh(flameGeo, flameMat);
    this.shipThrusterR.position.set(1.28, -0.42, 0);
    this.shipThrusterR.visible = false;

    this.shipGroup.add(
      hull,
      baseSkirt,
      nose,
      domeFrame,
      dome,
      dorsal,
      this.shipThrusterL,
      this.shipThrusterR,
    );
    this.root.add(this.shipGroup);
    this.disposables.push(
      hullMat,
      redMat,
      darkMetalMat,
      glassMat,
      flameMat,
      hullGeo,
      baseRingGeo,
      noseGeo,
      domeFrameGeo,
      domeGeo,
      podGeo,
      nozzleGeo,
      dorsalGeo,
      flameGeo,
    );
  }

  private buildOnions() {
    const colors: PikminColor[] = ['red', 'yellow', 'blue'];
    const legUpperGeo = new THREE.CylinderGeometry(0.048, 0.04, 1.15, 8);
    const legLowerGeo = new THREE.CylinderGeometry(0.036, 0.055, 1.15, 8);
    const bulbGeo = new THREE.SphereGeometry(0.76, 18, 14);
    const bandGeo = new THREE.TorusGeometry(0.68, 0.09, 8, 20);
    bandGeo.rotateX(Math.PI / 2);
    const beamGeo = new THREE.CylinderGeometry(0.18, 0.42, 0.55, 14, 1, true);
    const petalGeo = new THREE.SphereGeometry(0.24, 10, 8);
    petalGeo.scale(1.65, 0.22, 0.72);

    const legMat = new THREE.MeshStandardMaterial({ color: '#e7e5e4', roughness: 0.48 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35 });
    const stemMat = new THREE.MeshStandardMaterial({ color: '#4d7c0f', roughness: 0.55 });
    this.disposables.push(
      legUpperGeo,
      legLowerGeo,
      bulbGeo,
      bandGeo,
      beamGeo,
      petalGeo,
      legMat,
      whiteMat,
      stemMat,
    );

    for (const color of colors) {
      const g = new THREE.Group();
      const domeMat = new THREE.MeshStandardMaterial({
        color: PIKMIN_HEX[color],
        emissive: PIKMIN_HEX[color],
        emissiveIntensity: 0.22,
        roughness: 0.34,
      });
      const beamMat = new THREE.MeshBasicMaterial({
        color: PIKMIN_HEX[color],
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.disposables.push(domeMat, beamMat);

      // Bulbous Teardrop Onion Dome + White Striated Collar Band
      const bulb = new THREE.Mesh(bulbGeo, domeMat);
      bulb.scale.set(1.16, 0.88, 1.16);
      bulb.position.y = 1.72;
      bulb.castShadow = !this.isSoftwareGl;
      const band = new THREE.Mesh(bandGeo, whiteMat);
      band.position.y = 1.48;
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = 0.85;
      g.add(bulb, band, beam);

      // Spinning 3-Petal Pinwheel Propeller on crown!
      const rotor = new THREE.Group();
      rotor.position.y = 2.46;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.22, 8), stemMat);
      stem.position.y = -0.1;
      rotor.add(stem);
      for (let p = 0; p < 3; p++) {
        const ang = (p * Math.PI * 2) / 3;
        const pet = new THREE.Mesh(petalGeo, whiteMat);
        pet.position.set(Math.cos(ang) * 0.34, 0, Math.sin(ang) * 0.34);
        pet.rotation.y = -ang;
        pet.rotation.z = 0.22;
        rotor.add(pet);
      }
      g.add(rotor);

      // 3 Slender Jointed Tripod Legs (hip knee + splayed foot)
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        const hipX = Math.sin(a) * 0.56;
        const hipZ = Math.cos(a) * 0.56;
        const kneeX = Math.sin(a) * 1.05;
        const kneeZ = Math.cos(a) * 1.05;

        const legU = new THREE.Mesh(legUpperGeo, legMat);
        legU.position.set((hipX + kneeX) * 0.5, 1.32, (hipZ + kneeZ) * 0.5);
        legU.rotation.z = -Math.sin(a) * 0.48;
        legU.rotation.x = Math.cos(a) * 0.48;

        const legL = new THREE.Mesh(legLowerGeo, legMat);
        legL.position.set(kneeX * 0.94, 0.52, kneeZ * 0.94);
        legL.rotation.z = Math.sin(a) * 0.14;
        legL.rotation.x = -Math.cos(a) * 0.14;

        g.add(legU, legL);
      }

      this.root.add(g);
      this.onions.push({
        color,
        x: 0,
        y: 0,
        z: 0,
        group: g,
        rotor,
        flight: {
          active: false,
          t: 0,
          duration: 2.1,
          startX: 0,
          startY: 0,
          startZ: 0,
          endX: 0,
          endZ: 0,
        },
      });
    }
  }

  private createPikminMesh(color: PikminColor): THREE.Group {
    const stages: Array<'leaf' | 'bud' | 'flower'> = ['leaf', 'bud', 'flower'];
    const stage = stages[this.pikmin.length % stages.length];
    return buildAccuratePikminModel(color, stage, this.disposables);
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
    this.shipFlight.active = false;
    this.shipThrusterL.visible = false;
    this.shipThrusterR.visible = false;
    this.shipGroup.rotation.set(0, 0, 0);

    // Position Dolphin Ship & 3 Onions around base camp
    this.shipPos.set(anchorX - 4.8, getTerrainHeight(anchorX - 4.8, anchorZ - 4.2), anchorZ - 4.2);
    this.shipGroup.position.copy(this.shipPos);

    const onionOffsets = [
      [4.8, -4.6],
      [6.4, 2.8],
      [-5.6, 4.8],
    ];
    for (let i = 0; i < this.onions.length; i++) {
      const ox = anchorX + onionOffsets[i][0];
      const oz = anchorZ + onionOffsets[i][1];
      const oy = getTerrainHeight(ox, oz);
      this.onions[i].x = ox;
      this.onions[i].y = oy;
      this.onions[i].z = oz;
      this.onions[i].flight.active = false;
      this.onions[i].group.position.set(ox, oy, oz);
      this.onions[i].group.rotation.set(0, 0, 0);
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
    soundFX.playAction('throw');
  }

  public whistleRally(onNotify: (msg: string) => void) {
    this.whistleAge = 0;
    this.whistleRing.position.set(this.x, this.y + 0.06, this.z);
    this.whistleRing.scale.setScalar(0.5);
    this.whistleRing.visible = true;
    soundFX.playAction('whistle');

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

  public step(
    ctx: ModeUpdateContext,
    onAttackNpc?: (px: number, pz: number) => boolean,
  ): ModeStateSummary {
    const { dt, elapsedSec, getTerrainHeight, sampleBuildings, sampleTrees, onNotify } = ctx;

    // Captain Olimar movement + articulated walk + footstep audio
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

      this.walkPhase += dt * (4.0 + horizSpeed * 1.4);
      const sw = Math.sin(this.walkPhase) * 0.72;
      this.olimarRig.leftLegPivot.rotation.x = sw;
      this.olimarRig.rightLegPivot.rotation.x = -sw;
      this.olimarRig.leftArmPivot.rotation.x = -sw * 0.85;
      this.olimarRig.rightArmPivot.rotation.x = sw * 0.85;
      this.olimarRig.bodyGroup.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.04;

      this.stepAccum += horizSpeed * dt;
      if (this.stepAccum >= 1.55) {
        this.stepAccum = 0;
        soundFX.playFootstep('pikmin', 0.9);
      }
    } else {
      this.olimarRig.leftLegPivot.rotation.x = 0;
      this.olimarRig.rightLegPivot.rotation.x = 0;
      this.olimarRig.leftArmPivot.rotation.x = 0;
      this.olimarRig.rightArmPivot.rotation.x = 0;
      this.olimarRig.bodyGroup.position.y = 0;
    }

    this.olimarRig.root.position.set(this.x, this.y, this.z);
    this.olimarRig.root.rotation.y = this.yaw;

    // Auto fly-to-player when S.S. Dolphin or Onions are left far behind!
    this.onionFlightCooldown = Math.max(0, this.onionFlightCooldown - dt);
    const shipDist = Math.hypot(this.x - this.shipPos.x, this.z - this.shipPos.z);
    if (!this.shipFlight.active && shipDist > 26.0) {
      this.shipFlight = {
        active: true,
        t: 0,
        duration: 2.4,
        startX: this.shipPos.x,
        startY: this.shipPos.y,
        startZ: this.shipPos.z,
        endX: this.x - 5.2,
        endZ: this.z - 4.8,
      };
      this.shipThrusterL.visible = true;
      this.shipThrusterR.visible = true;
      onNotify('S.S. Dolphin launched & flying near Olimar!');
    }

    if (this.shipFlight.active) {
      this.shipFlight.t += dt / this.shipFlight.duration;
      const p = Math.min(1, this.shipFlight.t);
      const ease = p * p * (3 - 2 * p);
      const endY = getTerrainHeight(this.shipFlight.endX, this.shipFlight.endZ);
      const cx = THREE.MathUtils.lerp(this.shipFlight.startX, this.shipFlight.endX, ease);
      const cz = THREE.MathUtils.lerp(this.shipFlight.startZ, this.shipFlight.endZ, ease);
      const cy =
        THREE.MathUtils.lerp(this.shipFlight.startY, endY, ease) +
        Math.sin(p * Math.PI) * 12.5;
      this.shipPos.set(cx, cy, cz);
      this.shipGroup.position.copy(this.shipPos);
      this.shipGroup.rotation.y = Math.atan2(
        this.shipFlight.endX - this.shipFlight.startX,
        this.shipFlight.endZ - this.shipFlight.startZ,
      );
      this.shipGroup.rotation.x = (1 - p) * 0.24 * Math.sin(p * Math.PI);
      this.shipThrusterL.scale.y = 0.8 + Math.sin(elapsedSec * 36) * 0.25;
      this.shipThrusterR.scale.y = 0.8 + Math.cos(elapsedSec * 36) * 0.25;

      if (p >= 1) {
        this.shipFlight.active = false;
        this.shipPos.y = endY;
        this.shipGroup.position.copy(this.shipPos);
        this.shipGroup.rotation.set(0, 0, 0);
        this.shipThrusterL.visible = false;
        this.shipThrusterR.visible = false;
      }
    }

    const onionLandOffsets: Array<[number, number]> = [
      [5.2, -4.6],
      [6.6, 2.8],
      [-5.6, 5.0],
    ];
    for (let i = 0; i < this.onions.length; i++) {
      const onion = this.onions[i];
      onion.rotor.rotation.y += dt * (onion.flight.active ? 18.0 : 2.2);
      const dist = Math.hypot(this.x - onion.x, this.z - onion.z);
      if (!onion.flight.active && dist > 28.0) {
        const [oxOff, ozOff] = onionLandOffsets[i] || [5.5, 0];
        onion.flight = {
          active: true,
          t: 0,
          duration: 2.1 + i * 0.15,
          startX: onion.x,
          startY: onion.y,
          startZ: onion.z,
          endX: this.x + oxOff,
          endZ: this.z + ozOff,
        };
        if (this.onionFlightCooldown <= 0) {
          this.onionFlightCooldown = 4.0;
          onNotify('Onions lifted off to fly near you!');
        }
      }

      if (onion.flight.active) {
        onion.flight.t += dt / onion.flight.duration;
        const p = Math.min(1, onion.flight.t);
        const ease = p * p * (3 - 2 * p);
        const endY = getTerrainHeight(onion.flight.endX, onion.flight.endZ);
        onion.x = THREE.MathUtils.lerp(onion.flight.startX, onion.flight.endX, ease);
        onion.z = THREE.MathUtils.lerp(onion.flight.startZ, onion.flight.endZ, ease);
        onion.y =
          THREE.MathUtils.lerp(onion.flight.startY, endY, ease) +
          Math.sin(p * Math.PI) * 10.5;
        onion.group.position.set(onion.x, onion.y, onion.z);
        onion.group.rotation.z = Math.sin(p * Math.PI * 2) * 0.12;
        if (p >= 1) {
          onion.flight.active = false;
          onion.y = endY;
          onion.group.position.set(onion.x, onion.y, onion.z);
          onion.group.rotation.set(0, 0, 0);
        }
      }
    }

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

        if (p.task === 'thrown' && onAttackNpc?.(p.x, p.z)) {
          p.vy = 3.8;
          p.vx = -p.vx * 0.35;
          p.vz = -p.vz * 0.35;
          p.task = 'follow';
          onNotify('Pikmin struck a citizen!');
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
  private shaderMaterials: THREE.ShaderMaterial[] = [];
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
    this.shaderMaterials = loaded.shaderMaterials || [];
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
    this.shaderMaterials = [];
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

    if (this.shaderMaterials.length > 0) {
      for (let i = 0; i < this.shaderMaterials.length; i++) {
        const sm = this.shaderMaterials[i];
        if (!sm.uniforms) continue;
        if (sm.uniforms.uTime) sm.uniforms.uTime.value = elapsedSec;
        if (sm.uniforms.time) sm.uniforms.time.value = elapsedSec;
        if (sm.uniforms.u_time) sm.uniforms.u_time.value = elapsedSec;
        if (sm.uniforms.iTime) sm.uniforms.iTime.value = elapsedSec;
      }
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
