import * as THREE from 'three';
import type { TileScrambleCompass } from '../types/world';
import type { BuildingConstraintSampler, TerrainHeightSampler } from './sphFluid';
import type { ModeStateSummary, ModeUpdateContext, TreeConstraintSampler } from './characterModes';

export type ScrambleKey = 'W' | 'A' | 'S' | 'D';
type CardinalDir = 'N' | 'E' | 'S' | 'W';

const CARDINAL_DELTAS: Record<CardinalDir, { dx: number; dz: number }> = {
  N: { dx: 0, dz: -1 },
  E: { dx: 1, dz: 0 },
  S: { dx: 0, dz: 1 },
  W: { dx: -1, dz: 0 },
};

const ALL_DIRS: CardinalDir[] = ['N', 'E', 'S', 'W'];
const ALL_KEYS: ScrambleKey[] = ['W', 'A', 'S', 'D'];

export interface CastleKnightRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  plumeMesh: THREE.Mesh;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  capeMesh: THREE.Mesh;
}

export function buildCastleKnightRig(
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
): CastleKnightRig {
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const steelMat = track(
    new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.24, metalness: 0.72 }),
  );
  const darkSteelMat = track(
    new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.42, metalness: 0.45 }),
  );
  const tunicMat = track(
    new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.68, metalness: 0.06 }),
  );
  const goldMat = track(
    new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.26, metalness: 0.78 }),
  );
  const eyeGlowMat = track(new THREE.MeshBasicMaterial({ color: '#fef08a' }));
  const shieldMat = track(
    new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.35, metalness: 0.3 }),
  );

  // Stocky Castle Crashers knight torso & belt
  const torsoGeo = track(new THREE.CylinderGeometry(0.18, 0.2, 0.34, 12));
  const torso = new THREE.Mesh(torsoGeo, tunicMat);
  torso.position.y = 0.46;
  torso.castShadow = !isSoftwareGl;
  bodyGroup.add(torso);

  const beltGeo = track(new THREE.CylinderGeometry(0.205, 0.205, 0.075, 12));
  const belt = new THREE.Mesh(beltGeo, darkSteelMat);
  belt.position.y = 0.33;
  bodyGroup.add(belt);

  const chestCrestGeo = track(new THREE.BoxGeometry(0.16, 0.16, 0.04));
  const chestCrest = new THREE.Mesh(chestCrestGeo, goldMat);
  chestCrest.position.set(0, 0.48, 0.175);
  bodyGroup.add(chestCrest);

  // Iconic flat-top bucket knight helmet + glowing eyes + red feather plume
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.84, 0);
  const helmGeo = track(new THREE.CylinderGeometry(0.22, 0.23, 0.38, 16));
  const helm = new THREE.Mesh(helmGeo, steelMat);
  helm.castShadow = !isSoftwareGl;
  const visorSlitGeo = track(new THREE.BoxGeometry(0.28, 0.09, 0.06));
  const visorSlit = new THREE.Mesh(visorSlitGeo, darkSteelMat);
  visorSlit.position.set(0, 0.02, 0.2);
  const crossBarGeo = track(new THREE.BoxGeometry(0.045, 0.22, 0.04));
  const crossBar = new THREE.Mesh(crossBarGeo, steelMat);
  crossBar.position.set(0, -0.02, 0.22);

  const eyeGeo = track(new THREE.BoxGeometry(0.05, 0.032, 0.03));
  const eyeL = new THREE.Mesh(eyeGeo, eyeGlowMat);
  eyeL.position.set(-0.07, 0.02, 0.225);
  const eyeR = new THREE.Mesh(eyeGeo, eyeGlowMat);
  eyeR.position.set(0.07, 0.02, 0.225);

  const plumeGeo = track(new THREE.ConeGeometry(0.075, 0.28, 8));
  const plumeMesh = new THREE.Mesh(plumeGeo, tunicMat);
  plumeMesh.position.set(0, 0.28, -0.04);
  plumeMesh.rotation.x = -0.35;

  headGroup.add(helm, visorSlit, crossBar, eyeL, eyeR, plumeMesh);
  bodyGroup.add(headGroup);

  // Left arm + Kite Shield
  const pauldronGeo = track(new THREE.SphereGeometry(0.095, 10, 8));
  const armGeo = track(new THREE.CapsuleGeometry(0.05, 0.16, 4, 8));
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.24, 0.58, 0);
  const lPauldron = new THREE.Mesh(pauldronGeo, steelMat);
  const lArm = new THREE.Mesh(armGeo, steelMat);
  lArm.position.y = -0.11;
  const shieldGeo = track(new THREE.BoxGeometry(0.06, 0.34, 0.26));
  const shieldRimGeo = track(new THREE.BoxGeometry(0.07, 0.12, 0.12));
  const shield = new THREE.Mesh(shieldGeo, shieldMat);
  shield.position.set(-0.08, -0.14, 0.09);
  const shieldBoss = new THREE.Mesh(shieldRimGeo, goldMat);
  shieldBoss.position.set(-0.085, -0.14, 0.09);
  leftArmPivot.add(lPauldron, lArm, shield, shieldBoss);
  bodyGroup.add(leftArmPivot);

  // Right arm + Broadsword
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.24, 0.58, 0);
  const rPauldron = new THREE.Mesh(pauldronGeo, steelMat);
  const rArm = new THREE.Mesh(armGeo, steelMat);
  rArm.position.y = -0.11;
  const hiltGeo = track(new THREE.BoxGeometry(0.16, 0.04, 0.05));
  const bladeGeo = track(new THREE.BoxGeometry(0.05, 0.44, 0.08));
  const hilt = new THREE.Mesh(hiltGeo, goldMat);
  hilt.position.set(0.04, -0.22, 0.12);
  const blade = new THREE.Mesh(bladeGeo, steelMat);
  blade.position.set(0.04, -0.12, 0.34);
  blade.rotation.x = Math.PI * 0.42;
  rightArmPivot.add(rPauldron, rArm, hilt, blade);
  bodyGroup.add(rightArmPivot);

  // Stubby Knight Boots
  const legGeo = track(new THREE.CapsuleGeometry(0.058, 0.14, 4, 8));
  const bootGeo = track(new THREE.BoxGeometry(0.13, 0.1, 0.19));

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.1, 0.28, 0);
  const lLeg = new THREE.Mesh(legGeo, darkSteelMat);
  lLeg.position.y = -0.11;
  const lBoot = new THREE.Mesh(bootGeo, steelMat);
  lBoot.position.set(0, -0.22, 0.03);
  leftLegPivot.add(lLeg, lBoot);
  bodyGroup.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.1, 0.28, 0);
  const rLeg = new THREE.Mesh(legGeo, darkSteelMat);
  rLeg.position.y = -0.11;
  const rBoot = new THREE.Mesh(bootGeo, steelMat);
  rBoot.position.set(0, -0.22, 0.03);
  rightLegPivot.add(rLeg, rBoot);
  bodyGroup.add(rightLegPivot);

  // Short Knight Cape
  const capeGeo = track(new THREE.PlaneGeometry(0.32, 0.38));
  capeGeo.translate(0, -0.18, 0);
  const capeMesh = new THREE.Mesh(capeGeo, tunicMat);
  capeMesh.position.set(0, 0.58, -0.19);
  capeMesh.rotation.x = 0.22;
  bodyGroup.add(capeMesh);

  return {
    root,
    bodyGroup,
    headGroup,
    plumeMesh,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    capeMesh,
  };
}

function buildBarbarianRig(
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };
  const g = new THREE.Group();
  const furMat = track(new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.85 }));
  const skinMat = track(new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.65 }));
  const hornMat = track(new THREE.MeshStandardMaterial({ color: '#fef3c7', roughness: 0.35 }));
  const axeMat = track(new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.25, metalness: 0.7 }));

  const body = new THREE.Mesh(track(new THREE.CylinderGeometry(0.2, 0.22, 0.4, 10)), furMat);
  body.position.y = 0.38;
  const head = new THREE.Mesh(track(new THREE.SphereGeometry(0.19, 10, 8)), skinMat);
  head.position.y = 0.72;
  const hornGeo = track(new THREE.ConeGeometry(0.055, 0.22, 7));
  const hornL = new THREE.Mesh(hornGeo, hornMat);
  hornL.position.set(-0.18, 0.84, 0);
  hornL.rotation.z = 0.7;
  const hornR = new THREE.Mesh(hornGeo, hornMat);
  hornR.position.set(0.18, 0.84, 0);
  hornR.rotation.z = -0.7;
  const axe = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.36, 0.18)), axeMat);
  axe.position.set(0.26, 0.56, 0.14);
  axe.rotation.x = 0.4;
  g.add(body, head, hornL, hornR, axe);
  return g;
}

export function createKeyBadgeTexture(key: ScrambleKey): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 160, 160);

    // Rounded orange-red glossy tile badge
    const grad = ctx.createLinearGradient(12, 12, 148, 148);
    grad.addColorStop(0, '#ff7828');
    grad.addColorStop(0.55, '#ef3b17');
    grad.addColorStop(1, '#c81212');

    ctx.beginPath();
    ctx.roundRect(14, 14, 132, 132, 26);
    ctx.fillStyle = grad;
    ctx.fill();

    // Opposite diagonal glossy rim stroke
    const strokeGrad = ctx.createLinearGradient(148, 148, 12, 12);
    strokeGrad.addColorStop(0, '#ffd4b8');
    strokeGrad.addColorStop(0.45, '#ff7828');
    strokeGrad.addColorStop(1, '#991b1b');
    ctx.lineWidth = 8;
    ctx.strokeStyle = strokeGrad;
    ctx.stroke();

    const arrowChar =
      key === 'W' ? '▲' : key === 'S' ? '▼' : key === 'A' ? '◀' : '▶';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 66px "Outfit", system-ui, sans-serif';
    ctx.fillText(key, 80, 66);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.font = '700 32px system-ui, sans-serif';
    ctx.fillText(arrowChar, 80, 118);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface GridTileSlot {
  gx: number;
  gz: number;
  blocked: boolean;
  mesh: THREE.Mesh;
}

interface BarbarianChaser {
  gx: number;
  gz: number;
  x: number;
  y: number;
  z: number;
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  hopProgress: number; // 1 = idle
  hopCooldown: number;
  stunTimer: number;
  yaw: number;
  mesh: THREE.Group;
}

interface TileCoin {
  gx: number;
  gz: number;
  x: number;
  y: number;
  z: number;
  mesh: THREE.Mesh;
}

const CELL_SIZE = 2.4;
const GRID_HALF = 3; // 7x7 streaming arena tiles

export class TileHopperManager {
  public readonly root = new THREE.Group();
  private readonly rig: CastleKnightRig;
  private readonly arenaGroup = new THREE.Group();
  private readonly shadowRing: THREE.Mesh;
  private readonly bashRing: THREE.Mesh;
  private readonly bashMat: THREE.MeshBasicMaterial;

  private readonly tileSlots: GridTileSlot[] = [];
  private readonly tileEvenMat: THREE.MeshStandardMaterial;
  private readonly tileOddMat: THREE.MeshStandardMaterial;
  private readonly tileActiveMat: THREE.MeshStandardMaterial;
  private readonly tileBlockedMat: THREE.MeshStandardMaterial;

  private readonly badgeTextures: Record<ScrambleKey, THREE.CanvasTexture>;
  private readonly badgeMeshes: Record<CardinalDir, THREE.Mesh>;

  private readonly barbarians: BarbarianChaser[] = [];
  private readonly coins: TileCoin[] = [];
  private readonly coinGeo: THREE.CylinderGeometry;
  private readonly coinMat: THREE.MeshStandardMaterial;

  public x = 0;
  public y = 0;
  public z = 1.4;
  private originX = 0;
  private originZ = 0;
  private gx = 0;
  private gz = 0;
  private scrambleSalt = 1;
  private currentMap: Record<CardinalDir, ScrambleKey> = {
    N: 'W',
    E: 'D',
    S: 'S',
    W: 'A',
  };

  private hopProgress = 1;
  private hopStartX = 0;
  private hopStartY = 0;
  private hopStartZ = 0;
  private hopTargetX = 0;
  private hopTargetY = 0;
  private hopTargetZ = 0;
  private yaw = 0;
  private squashY = 1;
  private squashVel = 0;
  private bashAge = 99;
  private bashCooldown = 0;

  private tilesHopped = 0;
  private combo = 0;
  private coinsCollected = 0;
  private lastCameraYaw = 0;

  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(isSoftwareGl: boolean) {
    this.root.add(this.arenaGroup);

    const shadowGeo = new THREE.CircleGeometry(0.38, 16);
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

    const bashGeo = new THREE.RingGeometry(0.5, 0.72, 24);
    bashGeo.rotateX(-Math.PI / 2);
    this.bashMat = new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bashRing = new THREE.Mesh(bashGeo, this.bashMat);
    this.bashRing.visible = false;
    this.root.add(this.bashRing);
    this.disposables.push(bashGeo, this.bashMat);

    this.rig = buildCastleKnightRig(isSoftwareGl, this.disposables);
    this.root.add(this.rig.root);

    const tileTex = (() => {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 128, 128);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.24)';
      ctx.lineWidth = 6;
      ctx.strokeRect(5, 5, 118, 118);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(12, 12, 104, 104);
      for (let i = 0; i < 42; i++) {
        const px = (((Math.sin(i * 19.3) * 43758.5) % 1 + 1) % 1) * 100 + 14;
        const py = (((Math.sin(i * 47.1) * 43758.5) % 1 + 1) % 1) * 100 + 14;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(15,23,42,0.08)' : 'rgba(255,255,255,0.12)';
        ctx.fillRect(px, py, 5, 4);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    })();

    // 7x7 tile board meshes
    const tileGeo = new THREE.BoxGeometry(CELL_SIZE * 0.88, 0.16, CELL_SIZE * 0.88);
    this.tileEvenMat = new THREE.MeshStandardMaterial({
      map: tileTex,
      color: '#f8fafc',
      roughness: 0.55,
      metalness: 0.12,
    });
    this.tileOddMat = new THREE.MeshStandardMaterial({
      map: tileTex,
      color: '#cbd5e1',
      roughness: 0.58,
      metalness: 0.12,
    });
    this.tileActiveMat = new THREE.MeshStandardMaterial({
      map: tileTex,
      color: '#fb923c',
      emissive: '#ea580c',
      emissiveIntensity: 0.35,
      roughness: 0.35,
    });
    this.tileBlockedMat = new THREE.MeshStandardMaterial({
      map: tileTex,
      color: '#334155',
      roughness: 0.85,
    });
    this.disposables.push(
      tileTex,
      tileGeo,
      this.tileEvenMat,
      this.tileOddMat,
      this.tileActiveMat,
      this.tileBlockedMat,
    );

    const count = (GRID_HALF * 2 + 1) * (GRID_HALF * 2 + 1);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(tileGeo, this.tileEvenMat);
      m.receiveShadow = !isSoftwareGl;
      this.arenaGroup.add(m);
      this.tileSlots.push({ gx: 0, gz: 0, blocked: false, mesh: m });
    }

    // Floating directional WASD/Arrow badges for N/E/S/W adjacent tiles
    this.badgeTextures = {
      W: createKeyBadgeTexture('W'),
      A: createKeyBadgeTexture('A'),
      S: createKeyBadgeTexture('S'),
      D: createKeyBadgeTexture('D'),
    };
    const badgeGeo = new THREE.PlaneGeometry(0.92, 0.92);
    this.disposables.push(
      badgeGeo,
      this.badgeTextures.W,
      this.badgeTextures.A,
      this.badgeTextures.S,
      this.badgeTextures.D,
    );

    this.badgeMeshes = {} as Record<CardinalDir, THREE.Mesh>;
    for (const dir of ALL_DIRS) {
      const bMat = new THREE.MeshBasicMaterial({
        map: this.badgeTextures.W,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const bMesh = new THREE.Mesh(badgeGeo, bMat);
      bMesh.renderOrder = 5;
      this.arenaGroup.add(bMesh);
      this.disposables.push(bMat);
      this.badgeMeshes[dir] = bMesh;
    }

    // Shared Gold Coin geometry & material
    this.coinGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.08, 12);
    this.coinGeo.rotateX(Math.PI / 2);
    this.coinMat = new THREE.MeshStandardMaterial({
      color: '#facc15',
      emissive: '#ca8a04',
      emissiveIntensity: 0.5,
      roughness: 0.2,
      metalness: 0.85,
    });
    this.disposables.push(this.coinGeo, this.coinMat);

    // Spawn 3 chasing Barbarians
    for (let i = 0; i < 3; i++) {
      const bMesh = buildBarbarianRig(this.disposables);
      this.arenaGroup.add(bMesh);
      this.barbarians.push({
        gx: 0,
        gz: 0,
        x: 0,
        y: 0,
        z: 0,
        startX: 0,
        startY: 0,
        startZ: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        hopProgress: 1,
        hopCooldown: 1.3 + i * 0.55,
        stunTimer: 0,
        yaw: 0,
        mesh: bMesh,
      });
    }

    // 5 Collectible Coins on tiles
    for (let i = 0; i < 5; i++) {
      const cm = new THREE.Mesh(this.coinGeo, this.coinMat);
      this.arenaGroup.add(cm);
      this.coins.push({ gx: 0, gz: 0, x: 0, y: 0, z: 0, mesh: cm });
    }

    this.root.visible = false;
  }

  private gridToWorld(gx: number, gz: number): { x: number; z: number } {
    return {
      x: this.originX + gx * CELL_SIZE,
      z: this.originZ + gz * CELL_SIZE,
    };
  }

  private rollScramblePattern(gx: number, gz: number) {
    const keys: ScrambleKey[] = [...ALL_KEYS];
    let seed =
      Math.abs(gx * 73856093 ^ gz * 19349663 ^ this.scrambleSalt * 83492791) + 17;
    for (let i = keys.length - 1; i > 0; i--) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const j = seed % (i + 1);
      const tmp = keys[i];
      keys[i] = keys[j];
      keys[j] = tmp;
    }
    this.currentMap = {
      N: keys[0],
      E: keys[1],
      S: keys[2],
      W: keys[3],
    };
  }

  private syncGridTiles(
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
  ) {
    let idx = 0;
    for (let dz = -GRID_HALF; dz <= GRID_HALF; dz++) {
      for (let dx = -GRID_HALF; dx <= GRID_HALF; dx++) {
        const slot = this.tileSlots[idx++];
        if (!slot) continue;
        const tgx = this.gx + dx;
        const tgz = this.gz + dz;
        const pos = this.gridToWorld(tgx, tgz);
        const gy = getTerrainHeight(pos.x, pos.z);
        const blocked = Boolean(sampleBuildings(pos.x, gy + 0.8, pos.z, 0.55));
        slot.gx = tgx;
        slot.gz = tgz;
        slot.blocked = blocked;
        slot.mesh.position.set(pos.x, gy + 0.04, pos.z);

        const isCenter = tgx === this.gx && tgz === this.gz;
        if (isCenter) {
          slot.mesh.material = this.tileActiveMat;
        } else if (blocked) {
          slot.mesh.material = this.tileBlockedMat;
        } else {
          slot.mesh.material = (tgx + tgz) % 2 === 0 ? this.tileEvenMat : this.tileOddMat;
        }
      }
    }

    // Sync the 4 floating directional key badges onto N / E / S / W adjacent tiles
    for (const dir of ALL_DIRS) {
      const d = CARDINAL_DELTAS[dir];
      const adjGx = this.gx + d.dx;
      const adjGz = this.gz + d.dz;
      const pos = this.gridToWorld(adjGx, adjGz);
      const gy = getTerrainHeight(pos.x, pos.z);
      const blocked = Boolean(sampleBuildings(pos.x, gy + 0.8, pos.z, 0.55));
      const badge = this.badgeMeshes[dir];
      const mat = badge.material as THREE.MeshBasicMaterial;
      const key = this.currentMap[dir];
      if (mat.map !== this.badgeTextures[key]) {
        mat.map = this.badgeTextures[key];
        mat.needsUpdate = true;
      }
      badge.visible = !blocked;
      badge.position.set(pos.x, gy + 0.72, pos.z);
    }
  }

  private placeCoinFar(
    coin: TileCoin,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
  ) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const rx = this.gx + Math.round((Math.random() - 0.5) * 6);
      const rz = this.gz + Math.round((Math.random() - 0.5) * 6);
      if (rx === this.gx && rz === this.gz) continue;
      const pos = this.gridToWorld(rx, rz);
      const gy = getTerrainHeight(pos.x, pos.z);
      if (!sampleBuildings(pos.x, gy + 0.8, pos.z, 0.55)) {
        coin.gx = rx;
        coin.gz = rz;
        coin.x = pos.x;
        coin.y = gy + 0.7;
        coin.z = pos.z;
        coin.mesh.position.set(coin.x, coin.y, coin.z);
        return;
      }
    }
  }

  public spawnAt(
    anchorX: number,
    anchorZ: number,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
  ) {
    this.originX = anchorX;
    this.originZ = anchorZ;
    this.gx = 0;
    this.gz = 0;
    this.scrambleSalt++;
    this.x = anchorX;
    this.z = anchorZ;
    this.y = getTerrainHeight(anchorX, anchorZ);
    this.hopProgress = 1;
    this.tilesHopped = 0;
    this.combo = 0;
    this.coinsCollected = 0;
    this.squashY = 1;
    this.squashVel = 0;

    this.rollScramblePattern(0, 0);
    this.syncGridTiles(getTerrainHeight, sampleBuildings);

    const bSpawns: Array<[number, number]> = [
      [-3, -2],
      [3, -2],
      [0, 3],
    ];
    for (let i = 0; i < this.barbarians.length; i++) {
      const b = this.barbarians[i];
      b.gx = bSpawns[i][0];
      b.gz = bSpawns[i][1];
      const bp = this.gridToWorld(b.gx, b.gz);
      const by = getTerrainHeight(bp.x, bp.z);
      b.x = bp.x;
      b.y = by;
      b.z = bp.z;
      b.hopProgress = 1;
      b.hopCooldown = 1.4 + i * 0.5;
      b.stunTimer = 0;
      b.mesh.position.set(bp.x, by, bp.z);
    }

    for (const c of this.coins) {
      this.placeCoinFar(c, getTerrainHeight, sampleBuildings);
    }
  }

  public handleKeyPress(
    key: ScrambleKey,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
    onNotify: (msg: string) => void,
  ): boolean {
    if (this.hopProgress < 0.72) return false;

    const matchedDir = ALL_DIRS.find((dir) => this.currentMap[dir] === key);
    if (!matchedDir) return false;

    const d = CARDINAL_DELTAS[matchedDir];
    const nextGx = this.gx + d.dx;
    const nextGz = this.gz + d.dz;
    const nextPos = this.gridToWorld(nextGx, nextGz);
    const nextGy = getTerrainHeight(nextPos.x, nextPos.z);

    if (sampleBuildings(nextPos.x, nextGy + 0.8, nextPos.z, 0.55)) {
      onNotify('Building wall blocking that tile!');
      return false;
    }

    this.gx = nextGx;
    this.gz = nextGz;
    this.hopStartX = this.x;
    this.hopStartY = this.y;
    this.hopStartZ = this.z;
    this.hopTargetX = nextPos.x;
    this.hopTargetY = nextGy;
    this.hopTargetZ = nextPos.z;
    this.hopProgress = 0;
    this.yaw = Math.atan2(this.hopTargetX - this.x, this.hopTargetZ - this.z);
    this.squashY = 1.3;

    this.tilesHopped++;
    this.combo++;
    this.scrambleSalt++;
    this.rollScramblePattern(this.gx, this.gz);
    this.syncGridTiles(getTerrainHeight, sampleBuildings);

    // Check coins at destination tile
    for (const c of this.coins) {
      if (c.gx === this.gx && c.gz === this.gz) {
        this.coinsCollected++;
        onNotify(`Knight Coin #${this.coinsCollected}! Combo x${this.combo}`);
        this.placeCoinFar(c, getTerrainHeight, sampleBuildings);
      }
    }
    return true;
  }

  public triggerShieldBash(onNotify: (msg: string) => void) {
    if (this.bashCooldown > 0) return;
    this.bashCooldown = 1.6;
    this.bashAge = 0;
    this.bashRing.position.set(this.x, this.y + 0.14, this.z);
    this.bashRing.scale.setScalar(1);
    this.bashRing.visible = true;
    this.squashY = 0.72;

    let hitCount = 0;
    for (const b of this.barbarians) {
      const distTiles = Math.abs(b.gx - this.gx) + Math.abs(b.gz - this.gz);
      if (distTiles <= 2) {
        b.stunTimer = 3.2;
        const pushDx = Math.sign(b.gx - this.gx) || 1;
        const pushDz = Math.sign(b.gz - this.gz) || 0;
        b.gx += pushDx;
        b.gz += pushDz;
        hitCount++;
      }
    }
    onNotify(hitCount > 0 ? `Shield Bash! Stunned ${hitCount} Barbarian${hitCount > 1 ? 's' : ''}!` : 'Shield Bash!');
  }

  private getScreenAlignedCompass(cameraYaw: number): TileScrambleCompass {
    // Find which cardinal axis corresponds closest to camera Forward, Back, Left, Right
    const fwdX = -Math.sin(cameraYaw);
    const fwdZ = -Math.cos(cameraYaw);
    const rightX = Math.cos(cameraYaw);
    const rightZ = -Math.sin(cameraYaw);

    const pickBest = (tx: number, tz: number): CardinalDir => {
      let best: CardinalDir = 'N';
      let bestDot = -999;
      for (const dir of ALL_DIRS) {
        const d = CARDINAL_DELTAS[dir];
        const dot = d.dx * tx + d.dz * tz;
        if (dot > bestDot) {
          bestDot = dot;
          best = dir;
        }
      }
      return best;
    };

    return {
      upKey: this.currentMap[pickBest(fwdX, fwdZ)],
      downKey: this.currentMap[pickBest(-fwdX, -fwdZ)],
      leftKey: this.currentMap[pickBest(-rightX, -rightZ)],
      rightKey: this.currentMap[pickBest(rightX, rightZ)],
    };
  }

  public step(
    ctx: ModeUpdateContext,
    onNpcStartle?: (sx: number, sz: number) => void,
  ): ModeStateSummary {
    const { dt, elapsedSec, cameraYaw, getTerrainHeight, sampleBuildings, onNotify } = ctx;
    this.lastCameraYaw = cameraYaw;
    this.bashCooldown = Math.max(0, this.bashCooldown - dt);

    // Orient 4 key badges cleanly toward camera yaw so letters are always readable
    for (const dir of ALL_DIRS) {
      const badge = this.badgeMeshes[dir];
      badge.rotation.set(-0.36, cameraYaw, 0, 'YXZ');
      badge.position.y =
        getTerrainHeight(badge.position.x, badge.position.z) +
        0.74 +
        Math.sin(elapsedSec * 4.2 + badge.position.x) * 0.06;
    }

    // Advance player hop arc
    if (this.hopProgress < 1) {
      this.hopProgress = Math.min(1, this.hopProgress + dt / 0.165);
      const t = this.hopProgress;
      this.x = THREE.MathUtils.lerp(this.hopStartX, this.hopTargetX, t);
      this.z = THREE.MathUtils.lerp(this.hopStartZ, this.hopTargetZ, t);
      const baseLineY = THREE.MathUtils.lerp(this.hopStartY, this.hopTargetY, t);
      this.y = baseLineY + Math.sin(t * Math.PI) * 0.92;
      if (t >= 1) {
        this.y = this.hopTargetY;
        this.squashY = 0.68;
      }
    } else {
      this.y = getTerrainHeight(this.x, this.z);
    }

    // Shield Bash wave visual
    if (this.bashAge < 0.35) {
      this.bashAge += dt;
      const p = this.bashAge / 0.35;
      this.bashRing.scale.setScalar(1 + p * 5.2);
      this.bashMat.opacity = (1 - p) * 0.9;
      if (this.bashAge >= 0.35) this.bashRing.visible = false;
    }

    // Spin coins
    for (const c of this.coins) {
      c.mesh.rotation.y += dt * 3.4;
      c.mesh.position.y = c.y + Math.sin(elapsedSec * 4.5 + c.x) * 0.12;
    }

    // Update chasing Barbarians tile-by-tile
    for (const b of this.barbarians) {
      if (b.stunTimer > 0) {
        b.stunTimer = Math.max(0, b.stunTimer - dt);
        b.mesh.rotation.z = Math.sin(elapsedSec * 22) * 0.18;
      } else {
        b.mesh.rotation.z = 0;
      }

      if (b.hopProgress < 1) {
        b.hopProgress = Math.min(1, b.hopProgress + dt / 0.24);
        const t = b.hopProgress;
        b.x = THREE.MathUtils.lerp(b.startX, b.targetX, t);
        b.z = THREE.MathUtils.lerp(b.startZ, b.targetZ, t);
        b.y =
          THREE.MathUtils.lerp(b.startY, b.targetY, t) + Math.sin(t * Math.PI) * 0.72;
        if (b.hopProgress >= 1 && b.gx === this.gx && b.gz === this.gz && b.stunTimer <= 0) {
          this.combo = 0;
          b.stunTimer = 1.6;
          onNpcStartle?.(this.x, this.z);
          onNotify('Barbarian tagged you! Combo reset — Shield Bash (Space) or hop away!');
        }
      } else if (b.stunTimer <= 0) {
        b.hopCooldown -= dt;
        if (b.hopCooldown <= 0) {
          b.hopCooldown = 1.75 + Math.random() * 0.6;
          const dx = this.gx - b.gx;
          const dz = this.gz - b.gz;
          if (Math.abs(dx) >= Math.abs(dz) && dx !== 0) {
            b.gx += Math.sign(dx);
          } else if (dz !== 0) {
            b.gz += Math.sign(dz);
          }
          const tp = this.gridToWorld(b.gx, b.gz);
          const ty = getTerrainHeight(tp.x, tp.z);
          if (!sampleBuildings(tp.x, ty + 0.8, tp.z, 0.5)) {
            b.startX = b.x;
            b.startY = b.y;
            b.startZ = b.z;
            b.targetX = tp.x;
            b.targetY = ty;
            b.targetZ = tp.z;
            b.hopProgress = 0;
            b.yaw = Math.atan2(tp.x - b.x, tp.z - b.z);
          }
        }
        // Keep Barbarian snapped cleanly to ground height when standing
        const bp = this.gridToWorld(b.gx, b.gz);
        b.x = THREE.MathUtils.lerp(b.x, bp.x, Math.min(1, dt * 8));
        b.z = THREE.MathUtils.lerp(b.z, bp.z, Math.min(1, dt * 8));
        b.y = getTerrainHeight(b.x, b.z);
      }

      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.rotation.y = b.yaw;
    }

    // Knight squash-stretch + idle/hop animation
    const springF = (1 - this.squashY) * 150 - this.squashVel * 17;
    this.squashVel += springF * dt;
    this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVel * dt, 0.56, 1.38);
    const invXZ = 1 / Math.sqrt(Math.max(0.5, this.squashY));

    this.rig.root.position.set(this.x, this.y, this.z);
    this.rig.root.rotation.y = this.yaw;
    this.rig.bodyGroup.scale.set(invXZ, this.squashY, invXZ);

    const hopping = this.hopProgress < 1;
    this.rig.leftArmPivot.rotation.set(hopping ? -1.4 : Math.sin(elapsedSec * 3.5) * 0.08, 0, -0.18);
    this.rig.rightArmPivot.rotation.set(hopping ? -1.1 : -Math.sin(elapsedSec * 3.5) * 0.08, 0, 0.18);
    this.rig.leftLegPivot.rotation.x = hopping ? -0.6 : 0;
    this.rig.rightLegPivot.rotation.x = hopping ? 0.5 : 0;
    this.rig.plumeMesh.rotation.x = -0.35 + (hopping ? -0.32 : Math.sin(elapsedSec * 5) * 0.08);
    this.rig.capeMesh.rotation.x = hopping ? 0.85 : 0.22 + Math.sin(elapsedSec * 4) * 0.05;

    const gy = getTerrainHeight(this.x, this.z);
    this.shadowRing.position.set(this.x, gy + 0.06, this.z);
    this.shadowRing.scale.setScalar(Math.max(0.48, 1 - Math.max(0, this.y - gy) * 0.25));

    return {
      x: this.x,
      y: this.y + 0.65,
      z: this.z,
      vx: hopping ? (this.hopTargetX - this.hopStartX) / 0.165 : 0,
      vz: hopping ? (this.hopTargetZ - this.hopStartZ) / 0.165 : 0,
      speed: hopping ? 14.5 : 0,
      knightTilesHopped: this.tilesHopped,
      knightCombo: this.combo,
      knightCoins: this.coinsCollected,
      knightCompass: this.getScreenAlignedCompass(this.lastCameraYaw),
    };
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
