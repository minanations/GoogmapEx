import * as THREE from 'three';
import type { ModeStateSummary, ModeUpdateContext } from './characterModes';
import { soundFX } from './soundEffects';

export interface PizzaHeroRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  machWheelGroup: THREE.Group;
  speedConeMesh: THREE.Mesh;
  flameAuraMesh: THREE.Mesh;
  superChargeAura: THREE.Mesh;
  shadowDisc: THREE.Mesh;
}

export interface PizzaNpcBridge {
  onAttackNpc?: (hx: number, hz: number, radius: number, damage: number) => void;
  onGrabNpc?: (px: number, pz: number, radius: number) => number;
  onPositionGrabbed?: (idx: number, x: number, y: number, z: number, yaw: number) => void;
  onThrowGrabbed?: (idx: number, vx: number, vy: number, vz: number) => void;
}

interface PuffParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  isSpark: boolean;
}

function wrapAngleDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function buildPizzaHeroRig(
  isSoftwareGl: boolean,
  disposables?: Array<{ dispose: () => void }>,
): PizzaHeroRig {
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables?.push(item);
    return item;
  };

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Authentic Peppino sprite palette with bold dark-ink cartoon outlines
  const skinMat = track(new THREE.MeshToonMaterial({ color: '#f4a27e' }));
  const shirtBlackMat = track(new THREE.MeshToonMaterial({ color: '#111114' }));
  const whiteTankMat = track(new THREE.MeshToonMaterial({ color: '#ffffff' }));
  const hairMat = track(new THREE.MeshToonMaterial({ color: '#09090b' }));
  const eyesMat = track(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const pupilMat = track(new THREE.MeshBasicMaterial({ color: '#09090b' }));
  const teethMat = track(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const lineMat = track(new THREE.MeshBasicMaterial({ color: '#09090b' }));
  const outlineMat = track(
    new THREE.MeshBasicMaterial({ color: '#070709', side: THREE.BackSide }),
  );

  const addInked = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number] = [0, 0, 0],
    scale: [number, number, number] = [1, 1, 1],
    outlineScale = 1.08,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.scale.set(scale[0], scale[1], scale[2]);
    m.castShadow = !isSoftwareGl;
    const out = new THREE.Mesh(geo, outlineMat);
    out.scale.setScalar(outlineScale);
    m.add(out);
    parent.add(m);
    return m;
  };

  // Stocky hunched torso: wide white chef tank/apron over black t-shirt sleeves & black pants
  const upperTorsoGeo = track(new THREE.SphereGeometry(0.27, 14, 12));
  addInked(bodyPivot, upperTorsoGeo, shirtBlackMat, [0, 0.7, -0.02], [1.14, 0.92, 0.96], 1.07);

  const tankBellyGeo = track(new THREE.SphereGeometry(0.28, 14, 12));
  addInked(bodyPivot, tankBellyGeo, whiteTankMat, [0, 0.56, 0.04], [1.08, 1.0, 1.0], 1.07);

  // Black short sleeves flanking upper chest
  const sleeveGeo = track(new THREE.CapsuleGeometry(0.095, 0.14, 5, 10));
  const lSleeve = addInked(bodyPivot, sleeveGeo, shirtBlackMat, [-0.28, 0.72, 0.02], [1.05, 1, 1.05], 1.09);
  lSleeve.rotation.z = 0.42;
  const rSleeve = addInked(bodyPivot, sleeveGeo, shirtBlackMat, [0.28, 0.72, 0.02], [1.05, 1, 1.05], 1.09);
  rSleeve.rotation.z = -0.42;

  // Black trousers pelvis
  const hipGeo = track(new THREE.CylinderGeometry(0.27, 0.24, 0.18, 12));
  addInked(bodyPivot, hipGeo, shirtBlackMat, [0, 0.36, 0.02], [1.08, 1, 0.95], 1.07);

  // Expressive Hunched Head (slightly forward like sprite)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.94, 0.09);
  bodyPivot.add(headGroup);

  // Rounded peach face & wide clenched jaw
  const headGeo = track(new THREE.SphereGeometry(0.245, 14, 12));
  addInked(headGroup, headGeo, skinMat, [0, 0.03, 0], [1.16, 0.98, 1.0], 1.07);

  // Black hair back & tufts
  const hairBackGeo = track(new THREE.SphereGeometry(0.23, 12, 10));
  addInked(headGroup, hairBackGeo, hairMat, [0, 0.12, -0.07], [1.06, 0.92, 0.92], 1.06);
  const sideburnGeo = track(new THREE.BoxGeometry(0.06, 0.13, 0.12));
  addInked(headGroup, sideburnGeo, hairMat, [-0.24, 0.08, 0.02], [1, 1, 1], 1.08);
  addInked(headGroup, sideburnGeo, hairMat, [0.24, 0.08, 0.02], [1, 1, 1], 1.08);

  // Giant vertical white oval cartoon eyes (sprite trademark!) + tiny worried pupils + thick eyebrows
  const eyeGeo = track(new THREE.CapsuleGeometry(0.062, 0.12, 6, 10));
  const pupGeo = track(new THREE.SphereGeometry(0.018, 7, 7));
  const browGeo = track(new THREE.BoxGeometry(0.11, 0.028, 0.04));
  for (const side of [-1, 1]) {
    const eye = addInked(
      headGroup,
      eyeGeo,
      eyesMat,
      [side * 0.078, 0.15, 0.19],
      [0.95, 1.05, 0.55],
      1.12,
    );
    const pup = new THREE.Mesh(pupGeo, pupilMat);
    pup.position.set(-side * 0.012, -0.01, 0.07);
    eye.add(pup);

    const brow = new THREE.Mesh(browGeo, hairMat);
    brow.position.set(side * 0.085, 0.275, 0.21);
    brow.rotation.z = side * 0.28;
    headGroup.add(brow);
  }

  // Big curved peach nose hanging between eyes
  const noseGeo = track(new THREE.CapsuleGeometry(0.056, 0.095, 6, 10));
  addInked(headGroup, noseGeo, skinMat, [0, 0.03, 0.275], [1.0, 1.0, 1.05], 1.1);

  // Wide white clenched-teeth grimace with crisp vertical black tooth lines
  const mouthGeo = track(new THREE.BoxGeometry(0.32, 0.105, 0.09));
  const mouth = addInked(headGroup, mouthGeo, teethMat, [0, -0.055, 0.2], [1, 1, 1], 1.1);
  const toothLineGeo = track(new THREE.BoxGeometry(0.012, 0.098, 0.096));
  for (const tx of [-0.1, -0.045, 0.045, 0.1]) {
    const line = new THREE.Mesh(toothLineGeo, lineMat);
    line.position.set(tx, 0, 0.004);
    mouth.add(line);
  }

  // Thick black mustache curving smoothly above mouth
  const stacheSegGeo = track(new THREE.BoxGeometry(0.135, 0.036, 0.06));
  const stL = addInked(headGroup, stacheSegGeo, hairMat, [-0.085, -0.005, 0.235], [1, 1, 1], 1.08);
  stL.rotation.z = 0.28;
  const stR = addInked(headGroup, stacheSegGeo, hairMat, [0.085, -0.005, 0.235], [1, 1, 1], 1.08);
  stR.rotation.z = -0.28;

  // Crooked white chef toque hat sitting askew on head
  const hatBandGeo = track(new THREE.CylinderGeometry(0.19, 0.19, 0.11, 12));
  const band = addInked(headGroup, hatBandGeo, whiteTankMat, [-0.02, 0.31, -0.02], [1, 1, 1], 1.07);
  band.rotation.z = 0.1;

  const hatPuffMainGeo = track(new THREE.SphereGeometry(0.22, 12, 10));
  addInked(
    headGroup,
    hatPuffMainGeo,
    whiteTankMat,
    [-0.07, 0.41, -0.03],
    [1.15, 0.72, 1.0],
    1.07,
  );
  addInked(
    headGroup,
    hatPuffMainGeo,
    whiteTankMat,
    [0.09, 0.43, -0.02],
    [0.95, 0.78, 0.95],
    1.07,
  );

  // Arms: black t-shirt top stub + bare peach forearms & fists bent nervously forward
  const armUpperGeo = track(new THREE.CapsuleGeometry(0.058, 0.14, 5, 8));
  const forearmGeo = track(new THREE.CapsuleGeometry(0.056, 0.15, 5, 8));
  const fistGeo = track(new THREE.SphereGeometry(0.084, 10, 8));

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.33, 0.68, 0.04);
  addInked(leftArmPivot, armUpperGeo, skinMat, [0, -0.1, 0]);
  const lFore = addInked(leftArmPivot, forearmGeo, skinMat, [0.06, -0.18, 0.1]);
  lFore.rotation.x = -1.15;
  addInked(leftArmPivot, fistGeo, skinMat, [0.1, -0.14, 0.2]);
  bodyPivot.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.33, 0.68, 0.04);
  addInked(rightArmPivot, armUpperGeo, skinMat, [0, -0.1, 0]);
  const rFore = addInked(rightArmPivot, forearmGeo, skinMat, [-0.06, -0.18, 0.1]);
  rFore.rotation.x = -1.15;
  addInked(rightArmPivot, fistGeo, skinMat, [-0.1, -0.14, 0.2]);
  bodyPivot.add(rightArmPivot);

  // Stubby bent black legs + pointed black cartoon shoes
  const legGeo = track(new THREE.CapsuleGeometry(0.075, 0.15, 5, 8));
  const shoeGeo = track(new THREE.ConeGeometry(0.095, 0.27, 8));
  shoeGeo.rotateX(Math.PI / 2);

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.15, 0.28, 0);
  addInked(leftLegPivot, legGeo, shirtBlackMat, [0, -0.1, 0]);
  addInked(leftLegPivot, shoeGeo, shirtBlackMat, [-0.02, -0.22, 0.09], [1.05, 0.65, 1.0]);
  bodyPivot.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.15, 0.28, 0);
  addInked(rightLegPivot, legGeo, shirtBlackMat, [0, -0.1, 0]);
  addInked(rightLegPivot, shoeGeo, shirtBlackMat, [0.02, -0.22, 0.09], [1.05, 0.65, 1.0]);
  bodyPivot.add(rightLegPivot);

  // Segmented Black & White Cartoon Whirl Legs matching Peppino sprite (rolls forward around X axis!)
  const machWheelGroup = new THREE.Group();
  machWheelGroup.position.set(0, 0.28, 0.03);
  const wheelBlackMat = track(new THREE.MeshBasicMaterial({ color: '#09090b', side: THREE.DoubleSide }));
  const wheelWhiteMat = track(new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide }));

  const outerArcGeo = track(new THREE.TorusGeometry(0.32, 0.072, 7, 16, Math.PI * 0.72));
  outerArcGeo.rotateY(Math.PI / 2);
  const midArcGeo = track(new THREE.TorusGeometry(0.22, 0.064, 7, 14, Math.PI * 0.8));
  midArcGeo.rotateY(Math.PI / 2);
  const innerHubGeo = track(new THREE.TorusGeometry(0.11, 0.048, 6, 12, Math.PI * 1.15));
  innerHubGeo.rotateY(Math.PI / 2);

  // Staggered black & white crescent segments across slight L/R depth like the multi-leg smear sprite
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2;
    const isBlack = s % 2 === 0;
    const xOff = (s % 2 === 0 ? -1 : 1) * 0.065;
    const outerSeg = new THREE.Mesh(outerArcGeo, isBlack ? wheelBlackMat : wheelWhiteMat);
    outerSeg.rotation.x = a;
    outerSeg.position.x = xOff;

    const midSeg = new THREE.Mesh(midArcGeo, isBlack ? wheelWhiteMat : wheelBlackMat);
    midSeg.rotation.x = a + 0.42;
    midSeg.position.x = -xOff * 0.75;

    machWheelGroup.add(outerSeg, midSeg);
  }
  const hubB = new THREE.Mesh(innerHubGeo, wheelBlackMat);
  const hubW = new THREE.Mesh(innerHubGeo, wheelWhiteMat);
  hubW.rotation.x = Math.PI;
  machWheelGroup.add(hubB, hubW);

  machWheelGroup.visible = false;
  bodyPivot.add(machWheelGroup);

  // Supersonic Mach 3+ forward energy cone
  const coneGeo = track(new THREE.ConeGeometry(0.56, 1.48, 14, 1, true));
  coneGeo.rotateX(Math.PI / 2);
  const coneMat = track(
    new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const speedConeMesh = new THREE.Mesh(coneGeo, coneMat);
  speedConeMesh.position.set(0, 0.62, 0.34);
  speedConeMesh.visible = false;
  bodyPivot.add(speedConeMesh);

  // Flame aura cone behind body at Mach 4
  const auraGeo = track(new THREE.ConeGeometry(0.42, 1.15, 12, 1, true));
  auraGeo.rotateX(-Math.PI / 2);
  const auraMat = track(
    new THREE.MeshBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const flameAuraMesh = new THREE.Mesh(auraGeo, auraMat);
  flameAuraMesh.position.set(0, 0.62, -0.34);
  flameAuraMesh.visible = false;
  bodyPivot.add(flameAuraMesh);

  // Super Jump crouch-charge aura dome
  const superGeo = track(new THREE.SphereGeometry(0.55, 14, 12));
  const superMat = track(
    new THREE.MeshBasicMaterial({
      color: '#f43f5e',
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const superChargeAura = new THREE.Mesh(superGeo, superMat);
  superChargeAura.position.set(0, 0.52, 0);
  superChargeAura.visible = false;
  bodyPivot.add(superChargeAura);

  const shadowGeo = track(new THREE.CircleGeometry(0.4, 16));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      color: '#0f172a',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
  shadowDisc.position.y = 0.03;
  root.add(shadowDisc);

  return {
    root,
    bodyPivot,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    machWheelGroup,
    speedConeMesh,
    flameAuraMesh,
    superChargeAura,
    shadowDisc,
  };
}

export class PizzaHeroManager {
  public root = new THREE.Group();
  public rig: PizzaHeroRig;
  public x = 0;
  public y = 0;
  public z = 0;
  public vx = 0;
  public vz = 0;
  public vy = 0;
  public yaw = 0;
  public grounded = true;

  public machCharge = 0; // 0 .. 4 tiers!
  public wallClimbing = false;
  public wallClimbNormalX = 0;
  public wallClimbNormalZ = 1;
  public drifting = false;
  public driftTimer = 0;
  public diving = false;
  public grabDashTimer = 0;
  public uppercutTimer = 0;
  public bellySliding = false;
  public bellySlideTimer = 0;
  public airDiving = false;
  public superJumpCharging = false;
  public superJumpCharge = 0;
  public superJumpRocketing = false;
  public tauntTimer = 0;
  public coyoteTimer = 0;
  public grabbedNpcIdx = -1;
  public stateLabel = 'Chef Ready';

  private disposables: Array<{ dispose: () => void }> = [];
  private puffs: PuffParticle[] = [];
  private puffGeo: THREE.SphereGeometry;
  private puffMatWhite: THREE.MeshBasicMaterial;
  private puffMatSpark: THREE.MeshBasicMaterial;
  private puffTimer = 0;
  private animPhase = 0;
  private stepAccum = 0;
  private squashY = 1;
  private squashVel = 0;

  constructor(isSoftwareGl: boolean) {
    this.rig = buildPizzaHeroRig(isSoftwareGl, this.disposables);
    this.root.add(this.rig.root);

    this.puffGeo = new THREE.SphereGeometry(0.14, 7, 6);
    this.puffMatWhite = new THREE.MeshBasicMaterial({
      color: '#f8fafc',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.puffMatSpark = new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.disposables.push(this.puffGeo, this.puffMatWhite, this.puffMatSpark);
    this.root.visible = false;
  }

  public spawnAt(x: number, z: number, getTerrainHeight: (wx: number, wz: number) => number) {
    this.x = x;
    this.z = z;
    this.y = getTerrainHeight(x, z);
    this.vx = 0;
    this.vz = 0;
    this.vy = 0;
    this.grounded = true;
    this.machCharge = 0;
    this.wallClimbing = false;
    this.drifting = false;
    this.diving = false;
    this.airDiving = false;
    this.grabDashTimer = 0;
    this.uppercutTimer = 0;
    this.bellySliding = false;
    this.bellySlideTimer = 0;
    this.superJumpCharging = false;
    this.superJumpCharge = 0;
    this.superJumpRocketing = false;
    this.tauntTimer = 0;
    this.grabbedNpcIdx = -1;
    this.stepAccum = 0;
    this.rig.root.position.set(x, this.y, z);
  }

  public jumpOrWallKick(onNotify?: (msg: string) => void) {
    this.superJumpCharging = false;
    this.superJumpCharge = 0;
    this.bellySliding = false;

    if (this.wallClimbing) {
      this.wallClimbing = false;
      this.vy = 12.2;
      const kickSpeed = Math.max(14.5, Math.hypot(this.vx, this.vz), 16.5);
      this.vx = this.wallClimbNormalX * kickSpeed;
      this.vz = this.wallClimbNormalZ * kickSpeed;
      this.yaw = Math.atan2(this.vx, this.vz);
      this.machCharge = Math.max(this.machCharge, 2.2);
      this.squashY = 1.42;
      this.spawnBurst(10, true);
      soundFX.playJump('pizza');
      onNotify?.('Wall Kick!');
      return;
    }

    if (this.grounded || this.coyoteTimer > 0) {
      this.vy = 11.4;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.diving = false;
      this.airDiving = false;
      this.squashY = 1.36;
      this.spawnBurst(6, false);
      soundFX.playJump('pizza');
    }
  }

  public triggerGrabDash(onNotify?: (msg: string) => void, npcBridge?: PizzaNpcBridge) {
    if (this.grabbedNpcIdx >= 0) {
      const idx = this.grabbedNpcIdx;
      this.grabbedNpcIdx = -1;
      const throwSpd = Math.max(16.0, Math.hypot(this.vx, this.vz) + 12.0);
      npcBridge?.onThrowGrabbed?.(idx, Math.sin(this.yaw) * throwSpd, 8.8, Math.cos(this.yaw) * throwSpd);
      this.squashY = 1.25;
      this.spawnBurst(10, true);
      soundFX.playAction('bash');
      onNotify?.('Hurled NPC!');
      return;
    }

    // Cancels Super Jump cleanly into horizontal Shoulder Bash just like Pizza Tower Wiki!
    const wasSuper = this.superJumpCharging || this.superJumpRocketing;
    this.superJumpCharging = false;
    this.superJumpCharge = 0;
    this.superJumpRocketing = false;
    this.bellySliding = false;
    this.diving = false;
    this.airDiving = false;
    this.grabDashTimer = 0.34;
    const spd = Math.max(19.5, Math.hypot(this.vx, this.vz) + (wasSuper ? 12.0 : 8.0));
    this.vx = Math.sin(this.yaw) * spd;
    this.vz = Math.cos(this.yaw) * spd;
    if (!this.grounded) {
      this.vy = Math.max(this.vy, 2.4);
    }
    this.machCharge = Math.max(this.machCharge, wasSuper ? 3.1 : 2.3);
    this.squashY = 0.78;
    this.spawnBurst(10, true);
    soundFX.playAction('dash');
    onNotify?.(wasSuper ? 'Shoulder Bash Cancel!' : 'Grab Dash!');
  }

  public triggerUppercut(onNotify?: (msg: string) => void, npcBridge?: PizzaNpcBridge) {
    this.superJumpCharging = false;
    this.superJumpCharge = 0;
    this.bellySliding = false;
    this.diving = false;
    this.airDiving = false;
    this.wallClimbing = false;
    this.uppercutTimer = 0.42;
    this.vy = 14.4;
    this.grounded = false;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    this.vx = fx * 5.2;
    this.vz = fz * 5.2;
    npcBridge?.onAttackNpc?.(this.x + fx * 0.9, this.z + fz * 0.9, 2.1, 3);
    this.squashY = 1.45;
    this.spawnBurst(12, true);
    soundFX.playAction('bash');
    onNotify?.('Rising Uppercut!');
  }

  public setSuperJumpHold(held: boolean, onNotify?: (msg: string) => void) {
    const speed = Math.hypot(this.vx, this.vz);
    if (held) {
      if (this.grounded && speed > 10.2 && !this.superJumpCharging) {
        // High-speed crouch key -> Belly Slide!
        this.bellySliding = true;
        this.bellySlideTimer = 0.58;
        const boost = Math.max(17.5, speed * 1.18);
        this.vx = Math.sin(this.yaw) * boost;
        this.vz = Math.cos(this.yaw) * boost;
        this.squashY = 0.62;
        this.spawnBurst(8, true);
        soundFX.playAction('dash');
        onNotify?.('Belly Slide!');
      } else if (!this.grounded && this.machCharge >= 1.5 && !this.diving && !this.airDiving) {
        // Crouch mid-air at Mach speed -> Mach Dive!
        this.airDiving = true;
        const diveSpd = Math.max(22.0, speed * 1.18);
        this.vx = Math.sin(this.yaw) * diveSpd;
        this.vz = Math.cos(this.yaw) * diveSpd;
        this.vy = -8.5;
        this.squashY = 0.72;
        soundFX.playAction('dash');
        onNotify?.('Mach Air Dive!');
      } else if (this.grounded) {
        this.superJumpCharging = true;
        this.superJumpCharge = 0;
      }
    } else if (this.superJumpCharging) {
      this.superJumpCharging = false;
      if (this.superJumpCharge >= 0.35 && this.grounded) {
        this.vy = 23.0 + this.superJumpCharge * 10.5;
        this.grounded = false;
        this.superJumpRocketing = true;
        this.squashY = 1.48;
        this.spawnBurst(16, true);
        soundFX.playJump('pizza');
        onNotify?.('SUPER JUMP!');
      }
      this.superJumpCharge = 0;
    }
  }

  public triggerBodySlam(onNotify?: (msg: string) => void, npcBridge?: PizzaNpcBridge) {
    if (this.grabbedNpcIdx >= 0) {
      const idx = this.grabbedNpcIdx;
      this.grabbedNpcIdx = -1;
      npcBridge?.onThrowGrabbed?.(idx, Math.sin(this.yaw) * 10.0, -14.0, Math.cos(this.yaw) * 10.0);
      this.squashY = 0.65;
      soundFX.playAction('slam');
      onNotify?.('Piledriver Slam!');
      return;
    }

    if (!this.grounded && this.machCharge >= 1.8 && !this.airDiving && !this.diving) {
      this.airDiving = true;
      const diveSpd = Math.max(23.5, Math.hypot(this.vx, this.vz) * 1.15);
      this.vx = Math.sin(this.yaw) * diveSpd;
      this.vz = Math.cos(this.yaw) * diveSpd;
      this.vy = -8.2;
      this.squashY = 0.72;
      soundFX.playAction('dash');
      onNotify?.('Mach Air Dive!');
    } else if (!this.grounded && !this.diving) {
      this.diving = true;
      this.airDiving = false;
      this.superJumpRocketing = false;
      this.grabDashTimer = 0;
      this.vy = -26.5;
      this.squashY = 1.38;
      soundFX.playAction('dash');
      onNotify?.('Super Body Slam!');
    } else if (this.grounded) {
      this.triggerGrabDash(onNotify, npcBridge);
    }
  }

  public triggerTaunt(onNotify?: (msg: string) => void) {
    this.tauntTimer = 0.42;
    this.vy = Math.max(this.vy, 3.0);
    this.squashY = 1.32;
    this.spawnBurst(10, true);
    soundFX.playAction('whistle');
    onNotify?.('TAUNT!');
  }

  private spawnBurst(count: number, spark: boolean) {
    for (let i = 0; i < count; i++) {
      if (this.puffs.length >= 44) break;
      const m = new THREE.Mesh(
        this.puffGeo,
        spark ? this.puffMatSpark : this.puffMatWhite,
      );
      m.position.set(
        this.x + (Math.random() - 0.5) * 0.45,
        this.y + 0.35 + Math.random() * 0.45,
        this.z + (Math.random() - 0.5) * 0.45,
      );
      this.root.add(m);
      this.puffs.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 6.5,
        vy: 1.5 + Math.random() * 4.5,
        vz: (Math.random() - 0.5) * 6.5,
        life: 0,
        maxLife: 0.35 + Math.random() * 0.25,
        isSpark: spark,
      });
    }
  }

  public step(
    ctx: ModeUpdateContext,
    shiftHeld: boolean,
    onStartleNpc?: (sx: number, sz: number) => void,
    npcBridge?: PizzaNpcBridge,
  ): ModeStateSummary {
    const { dt, wishX, wishZ, getTerrainHeight, sampleBuildings, sampleTrees } = ctx;
    const hasWish = Math.hypot(wishX, wishZ) > 0.05;

    // Comic Freeze-Frame Taunt
    if (this.tauntTimer > 0) {
      this.tauntTimer = Math.max(0, this.tauntTimer - dt);
      this.rig.bodyPivot.rotation.set(0, 0, Math.sin(this.tauntTimer * 24) * 0.2);
      this.rig.leftArmPivot.rotation.set(-2.6, 0, -0.5);
      this.rig.rightArmPivot.rotation.set(-2.6, 0, 0.5);
      this.rig.root.position.set(this.x, this.y, this.z);
      this.stepPuffs(dt);
      return {
        x: this.x,
        y: this.y,
        z: this.z,
        vx: 0,
        vz: 0,
        speed: 0,
        cartoonState: 'TAUNT!',
      };
    }

    this.grabDashTimer = Math.max(0, this.grabDashTimer - dt);
    this.uppercutTimer = Math.max(0, this.uppercutTimer - dt);
    if (this.bellySliding) {
      this.bellySlideTimer -= dt;
      if (this.bellySlideTimer <= 0 || !this.grounded) {
        this.bellySliding = false;
      }
    }

    // Grab NPC mid-dash if one is right in front of Peppino!
    if (this.grabDashTimer > 0.05 && this.grabbedNpcIdx < 0 && npcBridge?.onGrabNpc) {
      const gx = this.x + Math.sin(this.yaw) * 0.9;
      const gz = this.z + Math.cos(this.yaw) * 0.9;
      const caught = npcBridge.onGrabNpc(gx, gz, 1.55);
      if (caught >= 0) {
        this.grabbedNpcIdx = caught;
        this.grabDashTimer = 0;
        this.vx *= 0.45;
        this.vz *= 0.45;
        ctx.onNotify('Grabbed NPC! Press G or F to throw!');
      }
    }

    // Super Jump Charge crouch on ground
    if (this.superJumpCharging && this.grounded) {
      this.superJumpCharge = Math.min(1, this.superJumpCharge + dt * 1.9);
      this.vx *= Math.max(0, 1 - dt * 12);
      this.vz *= Math.max(0, 1 - dt * 12);
      this.squashY = 0.62 - this.superJumpCharge * 0.14;
      this.rig.superChargeAura.visible = true;
      this.rig.superChargeAura.scale.setScalar(0.85 + Math.sin(ctx.elapsedSec * 24) * 0.15 + this.superJumpCharge * 0.35);
    } else {
      this.rig.superChargeAura.visible = false;
    }

    const curSpeed = Math.hypot(this.vx, this.vz);
    const prevMoveYaw = curSpeed > 0.6 ? Math.atan2(this.vx, this.vz) : this.yaw;

    // Check turnaround Drift when reversing at Mach 1.4+
    if (
      hasWish &&
      this.machCharge >= 1.4 &&
      curSpeed > 8 &&
      !this.drifting &&
      !this.wallClimbing &&
      !this.superJumpCharging
    ) {
      const wishYaw = Math.atan2(wishX, wishZ);
      const revAngle = Math.abs(wrapAngleDiff(wishYaw, prevMoveYaw));
      if (revAngle > Math.PI * 0.62) {
        this.drifting = true;
        this.driftTimer = 0.28;
        this.spawnBurst(8, true);
        soundFX.playAction('dash');
        ctx.onNotify('Mach Turnaround Drift!');
      }
    }

    if (this.drifting) {
      this.driftTimer -= dt;
      this.vx *= Math.max(0, 1 - dt * 5.2);
      this.vz *= Math.max(0, 1 - dt * 5.2);
      this.puffTimer += dt;
      if (this.puffTimer > 0.03) {
        this.puffTimer = 0;
        this.spawnBurst(2, true);
      }
      if (this.driftTimer <= 0) {
        this.drifting = false;
        if (hasWish) {
          const boostSpd = Math.max(12, this.machCharge * 6.8);
          this.vx = wishX * boostSpd;
          this.vz = wishZ * boostSpd;
          this.yaw = Math.atan2(wishX, wishZ);
        }
      }
    }

    // Wall-Running vertically up buildings & steep cliffs!
    if (this.wallClimbing) {
      const forwardPush = hasWish ? 1 : shiftHeld ? 1 : 0;
      if (forwardPush > 0) {
        const climbSpeed = shiftHeld ? 15.8 : 8.8;
        this.vy = climbSpeed;
        this.machCharge = Math.min(4, Math.max(this.machCharge, 2.2) + dt * 0.8);
        const probeX = this.x - this.wallClimbNormalX * 0.72;
        const probeZ = this.z - this.wallClimbNormalZ * 0.72;
        const stillOnWall = sampleBuildings(probeX, this.y + 0.4, probeZ, 0.35);
        const gyNow = getTerrainHeight(this.x, this.z);
        const steepGroundSlope =
          (getTerrainHeight(probeX, probeZ) - gyNow) / 0.72 > 0.82;

        if (!stillOnWall && !steepGroundSlope) {
          this.wallClimbing = false;
          this.x -= this.wallClimbNormalX * 0.75;
          this.z -= this.wallClimbNormalZ * 0.75;
          this.y += 0.35;
          this.vy = 5.5;
          const runSpd = Math.max(13, this.machCharge * 6.5);
          this.vx = -this.wallClimbNormalX * runSpd;
          this.vz = -this.wallClimbNormalZ * runSpd;
          this.spawnBurst(6, false);
          ctx.onNotify('Roof Vault!');
        }
      } else {
        this.wallClimbing = false;
        this.vy = -2.0;
      }
    } else if (!this.drifting && !this.superJumpCharging) {
      if (shiftHeld || this.grabDashTimer > 0) {
        // Wiki Mach progression: instant Mach 1 floor, ramping briskly through Mach 2 -> Mach 3 -> Mach 4
        this.machCharge = Math.min(4.0, Math.max(this.machCharge, 0.45) + dt * (hasWish || curSpeed > 1 ? 1.65 : 2.1));
      } else if (!this.bellySliding && !this.airDiving) {
        this.machCharge = Math.max(0, this.machCharge - dt * 2.1);
      }

      const dirX = hasWish ? wishX : shiftHeld ? Math.sin(this.yaw) : 0;
      const dirZ = hasWish ? wishZ : shiftHeld ? Math.cos(this.yaw) : 0;
      const hasDrive = Math.hypot(dirX, dirZ) > 0.05;

      const machTierSpeed =
        this.machCharge >= 3.2
          ? 34.0
          : this.machCharge >= 2.2
            ? 26.5
            : this.machCharge >= 1.2
              ? 19.5
              : this.machCharge >= 0.3
                ? 12.5
                : 7.4;

      if (this.bellySliding) {
        // Belly slide coasts fast along yaw
        const sDamp = Math.exp(-0.9 * dt);
        this.vx *= sDamp;
        this.vz *= sDamp;
        this.puffTimer += dt;
        if (this.puffTimer > 0.04) {
          this.puffTimer = 0;
          this.spawnBurst(1, true);
        }
      } else if (this.grabDashTimer <= 0.14) {
        if (hasDrive) {
          const wishYaw = Math.atan2(dirX, dirZ);
          const turnRate = this.machCharge >= 2.2 ? 5.2 : 12.5;
          this.yaw += wrapAngleDiff(wishYaw, this.yaw) * Math.min(1, dt * turnRate);
          const accel = this.grounded ? 11.8 : 7.5;
          this.vx = THREE.MathUtils.lerp(this.vx, dirX * machTierSpeed, Math.min(1, dt * accel));
          this.vz = THREE.MathUtils.lerp(this.vz, dirZ * machTierSpeed, Math.min(1, dt * accel));
        } else {
          const decel = this.grounded ? 11.0 : 2.5;
          this.vx = THREE.MathUtils.lerp(this.vx, 0, Math.min(1, dt * decel));
          this.vz = THREE.MathUtils.lerp(this.vz, 0, Math.min(1, dt * decel));
        }
      }

      this.vy -= (this.diving ? 50.0 : 23.5) * dt;

      const nextX = this.x + this.vx * dt;
      const nextZ = this.z + this.vz * dt;

      const bPush = sampleBuildings(nextX, this.y + 0.5, nextZ, 0.38);
      if (bPush) {
        const pLen = Math.hypot(bPush.pushX, bPush.pushZ);
        if (pLen > 1e-4) {
          const nx = bPush.pushX / pLen;
          const nz = bPush.pushZ / pLen;
          const impactSpeed = Math.hypot(this.vx, this.vz);
          if ((shiftHeld || impactSpeed > 9.5 || this.grabDashTimer > 0) && !this.drifting) {
            this.wallClimbing = true;
            this.grabDashTimer = 0;
            this.wallClimbNormalX = nx;
            this.wallClimbNormalZ = nz;
            this.x = nextX + bPush.pushX;
            this.z = nextZ + bPush.pushZ;
            this.vx = 0;
            this.vz = 0;
            this.vy = Math.max(8, impactSpeed * 0.72);
            this.yaw = Math.atan2(-nx, -nz);
            this.grounded = false;
            this.spawnBurst(6, true);
          } else {
            this.x = nextX + bPush.pushX;
            this.z = nextZ + bPush.pushZ;
            this.vx *= 0.25;
            this.vz *= 0.25;
          }
        }
      } else {
        const tPush = sampleTrees(nextX, this.y + 0.5, nextZ, 0.35);
        if (tPush) {
          this.x = nextX + tPush.pushX;
          this.z = nextZ + tPush.pushZ;
        } else {
          this.x = nextX;
          this.z = nextZ;
        }
      }

      // Steep cliff climb
      if (!this.wallClimbing && (shiftHeld || curSpeed > 11)) {
        const fwdX = Math.sin(this.yaw);
        const fwdZ = Math.cos(this.yaw);
        const hHere = getTerrainHeight(this.x, this.z);
        const hAhead = getTerrainHeight(this.x + fwdX * 0.75, this.z + fwdZ * 0.75);
        const slope = (hAhead - hHere) / 0.75;
        if (slope > 0.95 && this.y <= hHere + 1.2) {
          this.y = Math.max(this.y, hAhead - 0.15);
          this.vy = Math.max(this.vy, slope * 6.5);
          this.squashY = 0.92;
        }
      }
    }

    this.y += this.vy * dt;
    const gy = getTerrainHeight(this.x, this.z);
    if (!this.wallClimbing && this.y <= gy) {
      if (!this.grounded && (this.diving || this.airDiving || this.vy < -14)) {
        this.squashY = 0.52;
        this.spawnBurst(this.diving || this.airDiving ? 16 : 6, this.diving || this.airDiving);
        soundFX.playAction('slam');
        if (this.diving) {
          onStartleNpc?.(this.x, this.z);
          npcBridge?.onAttackNpc?.(this.x, this.z, 2.8, 3);
        } else if (this.airDiving) {
          this.bellySliding = true;
          this.bellySlideTimer = 0.42;
        }
      }
      this.y = gy;
      this.vy = 0;
      this.grounded = true;
      this.diving = false;
      this.airDiving = false;
      this.superJumpRocketing = false;
      this.coyoteTimer = 0.14;
    } else if (!this.wallClimbing) {
      this.grounded = false;
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    const speedAfter = Math.hypot(this.vx, this.vz);
    if ((this.machCharge >= 2.2 && speedAfter > 16) || this.bellySliding || this.airDiving) {
      onStartleNpc?.(this.x, this.z);
      npcBridge?.onAttackNpc?.(this.x, this.z, 1.45, 2);
      this.puffTimer += dt;
      if (this.puffTimer > 0.055) {
        this.puffTimer = 0;
        this.spawnBurst(1, this.machCharge >= 3.0);
      }
    }

    // Carry grabbed NPC overhead smoothly
    if (this.grabbedNpcIdx >= 0) {
      npcBridge?.onPositionGrabbed?.(this.grabbedNpcIdx, this.x, this.y + 1.55, this.z, this.yaw);
    }

    // Footstep sound cadence
    if ((this.grounded || this.wallClimbing) && speedAfter > 1.2 && !this.bellySliding) {
      this.stepAccum += (speedAfter + (this.wallClimbing ? 10 : 0)) * dt;
      if (this.stepAccum >= 1.95) {
        this.stepAccum = 0;
        soundFX.playFootstep('pizza', Math.min(1.3, 0.7 + speedAfter * 0.03));
      }
    }

    // Elastic squash & stretch recovery
    if (!this.superJumpCharging) {
      const springF = (1 - this.squashY) * 145 - this.squashVel * 16;
      this.squashVel += springF * dt;
      this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVel * dt, 0.48, 1.5);
    }
    const invXZ = 1 / Math.sqrt(Math.max(0.42, this.squashY));

    const machTier =
      this.machCharge >= 3.2
        ? 4
        : this.machCharge >= 2.2
          ? 3
          : this.machCharge >= 1.2
            ? 2
            : this.machCharge >= 0.3
              ? 1
              : 0;

    this.animPhase += dt * (4.8 + speedAfter * 1.45);
    this.rig.root.position.set(this.x, this.y, this.z);
    this.rig.root.rotation.y = this.yaw + (this.uppercutTimer > 0 ? this.uppercutTimer * 26 : 0);

    this.rig.bodyPivot.scale.set(invXZ, this.squashY, invXZ);
    this.rig.shadowDisc.position.y = Math.max(0.03, gy - this.y + 0.03);
    this.rig.shadowDisc.visible = !this.wallClimbing && this.y - gy < 12;

    if (this.wallClimbing) {
      this.rig.bodyPivot.rotation.set(-Math.PI * 0.42, 0, 0);
      this.rig.machWheelGroup.visible = true;
      this.rig.machWheelGroup.rotation.x += dt * 30;
      this.rig.leftLegPivot.visible = false;
      this.rig.rightLegPivot.visible = false;
      this.rig.leftArmPivot.rotation.set(-2.3 + Math.sin(this.animPhase * 2) * 0.45, 0, 0);
      this.rig.rightArmPivot.rotation.set(-2.3 - Math.sin(this.animPhase * 2) * 0.45, 0, 0);
    } else if (this.bellySliding || this.airDiving) {
      this.rig.bodyPivot.rotation.set(1.25, 0, 0);
      this.rig.machWheelGroup.visible = false;
      this.rig.leftLegPivot.visible = true;
      this.rig.rightLegPivot.visible = true;
      this.rig.leftLegPivot.rotation.x = 0.2;
      this.rig.rightLegPivot.rotation.x = 0.2;
      this.rig.leftArmPivot.rotation.set(-1.3, 0, -0.35);
      this.rig.rightArmPivot.rotation.set(-1.3, 0, 0.35);
    } else if (this.grabDashTimer > 0) {
      this.rig.bodyPivot.rotation.set(0.68, 0, 0);
      this.rig.machWheelGroup.visible = true;
      this.rig.machWheelGroup.rotation.x += dt * 28;
      this.rig.leftLegPivot.visible = false;
      this.rig.rightLegPivot.visible = false;
      this.rig.leftArmPivot.rotation.set(-1.55, 0, -0.15);
      this.rig.rightArmPivot.rotation.set(-1.55, 0, 0.15);
    } else if (this.drifting) {
      this.rig.bodyPivot.rotation.set(-0.28, 0, 0.35);
      this.rig.machWheelGroup.visible = false;
      this.rig.leftLegPivot.visible = true;
      this.rig.rightLegPivot.visible = true;
      this.rig.leftLegPivot.rotation.x = -0.75;
      this.rig.rightLegPivot.rotation.x = 0.55;
      this.rig.leftArmPivot.rotation.set(0.35, 0, -0.8);
      this.rig.rightArmPivot.rotation.set(-0.35, 0, 0.8);
    } else {
      const lean = this.superJumpRocketing ? -0.12 : Math.min(0.68, speedAfter * 0.024);
      this.rig.bodyPivot.rotation.set(this.diving ? 1.4 : lean, 0, 0);

      const showWheel = machTier >= 2 && speedAfter > 10;
      this.rig.machWheelGroup.visible = showWheel;
      this.rig.leftLegPivot.visible = !showWheel;
      this.rig.rightLegPivot.visible = !showWheel;

      if (showWheel) {
        // Rotate around X axis so top (+Y) rolls forward (+Z) properly in YZ plane!
        this.rig.machWheelGroup.rotation.x += dt * (22 + machTier * 7);
        if (this.grabbedNpcIdx >= 0) {
          this.rig.leftArmPivot.rotation.set(-2.9, 0, -0.2);
          this.rig.rightArmPivot.rotation.set(-2.9, 0, 0.2);
        } else {
          this.rig.leftArmPivot.rotation.set(1.2, 0, -0.35);
          this.rig.rightArmPivot.rotation.set(1.2, 0, 0.35);
        }
      } else if (this.uppercutTimer > 0) {
        this.rig.rightArmPivot.rotation.set(-2.9, 0, 0.15);
        this.rig.leftArmPivot.rotation.set(0.6, 0, -0.3);
        this.rig.leftLegPivot.rotation.x = -0.45;
        this.rig.rightLegPivot.rotation.x = 0.35;
      } else if (!this.grounded) {
        this.rig.leftLegPivot.rotation.x = -0.65;
        this.rig.rightLegPivot.rotation.x = 0.45;
        this.rig.leftArmPivot.rotation.set(this.grabbedNpcIdx >= 0 ? -2.9 : -1.1, 0, -0.45);
        this.rig.rightArmPivot.rotation.set(this.grabbedNpcIdx >= 0 ? -2.9 : -1.1, 0, 0.45);
      } else if (speedAfter > 0.25) {
        const swing = Math.sin(this.animPhase) * Math.min(1.15, 0.45 + speedAfter * 0.08);
        this.rig.leftLegPivot.rotation.x = swing;
        this.rig.rightLegPivot.rotation.x = -swing;
        if (this.grabbedNpcIdx >= 0) {
          this.rig.leftArmPivot.rotation.set(-2.9, 0, -0.2);
          this.rig.rightArmPivot.rotation.set(-2.9, 0, 0.2);
        } else {
          this.rig.leftArmPivot.rotation.x = -swing * 0.9;
          this.rig.rightArmPivot.rotation.x = swing * 0.9;
        }
      } else {
        // Nervous comic idle shiver matching the attached Peppino sprite!
        const shiver = Math.sin(ctx.elapsedSec * 36) * 0.035;
        this.rig.bodyPivot.position.x = shiver * 0.35;
        this.rig.leftLegPivot.rotation.x = 0;
        this.rig.rightLegPivot.rotation.x = 0;
        if (this.grabbedNpcIdx >= 0) {
          this.rig.leftArmPivot.rotation.set(-2.9, 0, -0.2);
          this.rig.rightArmPivot.rotation.set(-2.9, 0, 0.2);
        } else {
          this.rig.leftArmPivot.rotation.set(0.08 + shiver, 0, -0.14);
          this.rig.rightArmPivot.rotation.set(-0.08 - shiver, 0, 0.14);
        }
      }
    }

    this.rig.speedConeMesh.visible = machTier >= 3 && speedAfter > 16;
    this.rig.flameAuraMesh.visible = machTier >= 4 && speedAfter > 22;
    if (this.rig.speedConeMesh.visible) {
      this.rig.speedConeMesh.rotation.z += dt * 16;
      const pulse = 0.92 + Math.sin(ctx.elapsedSec * 28) * 0.1;
      this.rig.speedConeMesh.scale.set(pulse, pulse, 1);
    }
    if (this.rig.flameAuraMesh.visible) {
      this.rig.flameAuraMesh.rotation.z -= dt * 22;
    }

    this.stepPuffs(dt);

    this.stateLabel = this.wallClimbing
      ? 'Wall Climbing!'
      : this.grabbedNpcIdx >= 0
        ? 'Carrying NPC!'
        : this.superJumpCharging
          ? 'Charging Super Jump!'
          : this.superJumpRocketing
            ? 'SUPER JUMP!'
            : this.airDiving
              ? 'Mach Air Dive!'
              : this.uppercutTimer > 0
                ? 'Rising Uppercut!'
                : this.grabDashTimer > 0
                  ? 'Grab Dash!'
                  : this.bellySliding
                    ? 'Belly Slide!'
                    : this.drifting
                      ? 'Mach Drift!'
                      : this.diving
                        ? 'Body Slam!'
                        : machTier > 0
                          ? `Mach ${machTier}`
                          : speedAfter > 0.4
                            ? 'Jogging'
                            : 'Chef Ready';

    return {
      x: this.x,
      y: this.y,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      speed: speedAfter,
      cartoonState: this.stateLabel,
      pizzaMachTier: machTier,
      pizzaWallClimbing: this.wallClimbing,
      pizzaDrifting: this.drifting,
    };
  }

  private stepPuffs(dt: number) {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.root.remove(p.mesh);
        this.puffs.splice(i, 1);
        continue;
      }
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      const s = 1 - p.life / p.maxLife;
      p.mesh.scale.setScalar(Math.max(0.05, s * (p.isSpark ? 0.65 : 1.15)));
    }
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }
}
