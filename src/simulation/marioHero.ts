import * as THREE from 'three';
import type { ModeStateSummary, ModeUpdateContext } from './characterModes';
import { soundFX } from './soundEffects';

export interface MarioHeroRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  headCapGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  cappyGroup: THREE.Group;
  shadowDisc: THREE.Mesh;
}

function wrapAngleDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function createDsPixelTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, s: number) => void,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    draw(ctx, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function buildCapVisual(
  capRedMat: THREE.Material,
  badgeMat: THREE.Material,
  whiteMat: THREE.Material,
  blackMat: THREE.Material,
  withCappyEyes: boolean,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const g = new THREE.Group();
  // Low-poly faceted SM64 DS cap silhouette
  const crownGeo = new THREE.SphereGeometry(0.248, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.58);
  crownGeo.scale(1.06, 0.88, 1.14);
  const peakTopGeo = new THREE.CylinderGeometry(0.14, 0.23, 0.08, 10);
  const brimGeo = new THREE.CylinderGeometry(0.275, 0.28, 0.032, 10, 1, false, -0.78, Math.PI * 0.94);
  const badgeGeo = new THREE.CircleGeometry(0.088, 12);
  disposables.push(crownGeo, peakTopGeo, brimGeo, badgeGeo);

  const crown = new THREE.Mesh(crownGeo, capRedMat);
  crown.position.y = 0.01;
  const peak = new THREE.Mesh(peakTopGeo, capRedMat);
  peak.position.set(0, 0.14, -0.01);
  const brim = new THREE.Mesh(brimGeo, capRedMat);
  brim.position.set(0, -0.018, 0.115);
  brim.rotation.y = Math.PI * 0.23;
  brim.rotation.x = 0.07;

  // Pixelated white circular badge with crisp DS red "M" emblem
  const badge = new THREE.Mesh(badgeGeo, badgeMat);
  badge.position.set(0, 0.105, 0.265);
  badge.rotation.x = -0.18;

  g.add(crown, peak, brim, badge);

  if (withCappyEyes) {
    const eyeGeo = new THREE.SphereGeometry(0.048, 8, 6);
    eyeGeo.scale(1.1, 0.85, 0.55);
    const pupGeo = new THREE.SphereGeometry(0.026, 6, 5);
    const ringGeo = new THREE.TorusGeometry(0.32, 0.026, 6, 18);
    ringGeo.rotateX(Math.PI / 2);
    disposables.push(eyeGeo, pupGeo, ringGeo);

    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, whiteMat);
      eye.position.set(side * 0.095, 0.025, 0.245);
      const pup = new THREE.Mesh(pupGeo, blackMat);
      pup.position.set(-side * 0.006, 0, 0.022);
      eye.add(pup);
      g.add(eye);
    }
    const spinRing = new THREE.Mesh(ringGeo, whiteMat);
    spinRing.position.y = 0.01;
    g.add(spinRing);
  }
  return g;
}

export function buildMarioHeroRig(
  isSoftwareGl: boolean,
  disposables?: Array<{ dispose: () => void }>,
): MarioHeroRig {
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables?.push(d);
    return d;
  };

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Crisp 32x32 NearestFilter SM64 DS pixel textures
  const capBadgeTex = track(
    createDsPixelTexture(24, (ctx, s) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, s, s);
      // Shaded white pixel rim
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(0, s - 3, s, 3);
      // Chunky red DS "M"
      ctx.fillStyle = '#dc0a0a';
      ctx.fillRect(4, 6, 3, 13);
      ctx.fillRect(17, 6, 3, 13);
      ctx.fillRect(7, 8, 3, 4);
      ctx.fillRect(14, 8, 3, 4);
      ctx.fillRect(10, 11, 4, 4);
    }),
  );

  const redClothTex = track(
    createDsPixelTexture(32, (ctx, s) => {
      ctx.fillStyle = '#d90f0f';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#b90909';
      for (let i = 0; i < 6; i++) {
        ctx.fillRect((i * 7) % s, (i * 5) % s, 6, 3);
      }
      ctx.fillStyle = '#f03025';
      for (let i = 0; i < 4; i++) {
        ctx.fillRect((i * 9 + 2) % s, (i * 7 + 1) % s, 5, 2);
      }
    }),
  );

  const overallBlueTex = track(
    createDsPixelTexture(32, (ctx, s) => {
      ctx.fillStyle = '#1547c8';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#0f349c';
      ctx.fillRect(0, 0, 4, s);
      ctx.fillRect(s - 4, 0, 4, s);
      ctx.fillRect(0, s - 5, s, 5);
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(6, 4, 8, 10);
      ctx.fillRect(18, 6, 7, 9);
    }),
  );

  const gloveTex = track(
    createDsPixelTexture(24, (ctx, s) => {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, s, s);
      // DS pixelated gray palm & finger creases
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(4, 8, 12, 2);
      ctx.fillRect(6, 13, 10, 2);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(0, s - 4, s, 4);
    }),
  );

  const bootTex = track(
    createDsPixelTexture(24, (ctx, s) => {
      ctx.fillStyle = '#9c521b';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#b46525';
      ctx.fillRect(3, 3, 14, 8);
      ctx.fillStyle = '#5c2d0c';
      ctx.fillRect(0, s - 5, s, 5);
    }),
  );

  const dsEyeTex = track(
    createDsPixelTexture(20, (ctx) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 20, 20);
      // Bright sky-blue DS iris + black pupil + pixel glint
      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(4, 3, 12, 14);
      ctx.fillStyle = '#09090b';
      ctx.fillRect(7, 5, 6, 10);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(5, 4, 3, 3);
    }),
  );

  const redMat = track(
    new THREE.MeshStandardMaterial({
      map: redClothTex,
      roughness: 0.52,
      flatShading: true,
    }),
  );
  const badgeMat = track(
    new THREE.MeshStandardMaterial({
      map: capBadgeTex,
      roughness: 0.4,
      flatShading: true,
    }),
  );
  const overallBlueMat = track(
    new THREE.MeshStandardMaterial({
      map: overallBlueTex,
      roughness: 0.56,
      flatShading: true,
    }),
  );
  const skinMat = track(
    new THREE.MeshStandardMaterial({
      color: '#f8be95',
      roughness: 0.58,
      flatShading: true,
    }),
  );
  const earInnerMat = track(
    new THREE.MeshStandardMaterial({
      color: '#d98f66',
      roughness: 0.65,
      flatShading: true,
    }),
  );
  const hairMat = track(
    new THREE.MeshStandardMaterial({
      color: '#4a2006',
      roughness: 0.72,
      flatShading: true,
    }),
  );
  const blackMat = track(new THREE.MeshBasicMaterial({ color: '#0a0a0a' }));
  const whiteMat = track(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.42,
      flatShading: true,
    }),
  );
  const gloveMat = track(
    new THREE.MeshStandardMaterial({
      map: gloveTex,
      roughness: 0.44,
      flatShading: true,
    }),
  );
  const eyePatchMat = track(
    new THREE.MeshStandardMaterial({
      map: dsEyeTex,
      roughness: 0.35,
    }),
  );
  const goldMat = track(
    new THREE.MeshStandardMaterial({
      color: '#fde047',
      roughness: 0.28,
      metalness: 0.25,
      flatShading: true,
    }),
  );
  const bootMat = track(
    new THREE.MeshStandardMaterial({
      map: bootTex,
      roughness: 0.6,
      flatShading: true,
    }),
  );

  // Stocky faceted SM64 DS Overalls Torso + Red Shirt Chest
  const torsoGeo = track(new THREE.CylinderGeometry(0.195, 0.225, 0.32, 8));
  const torso = new THREE.Mesh(torsoGeo, overallBlueMat);
  torso.position.y = 0.5;
  torso.scale.set(1.1, 1.0, 0.96);
  torso.castShadow = !isSoftwareGl;
  bodyPivot.add(torso);

  const bellyGeo = track(new THREE.DodecahedronGeometry(0.225, 0));
  const belly = new THREE.Mesh(bellyGeo, overallBlueMat);
  belly.position.set(0, 0.49, 0.03);
  belly.scale.set(1.04, 0.88, 0.96);
  bodyPivot.add(belly);

  const chestGeo = track(new THREE.CylinderGeometry(0.205, 0.205, 0.19, 8));
  const chest = new THREE.Mesh(chestGeo, redMat);
  chest.position.set(0, 0.71, -0.01);
  chest.scale.set(1.08, 1.0, 0.92);
  bodyPivot.add(chest);

  // Blue Overalls Shoulder Straps & Pixelated Yellow Buttons
  const strapGeo = track(new THREE.BoxGeometry(0.068, 0.22, 0.24));
  const btnGeo = track(new THREE.CylinderGeometry(0.042, 0.042, 0.025, 8));
  btnGeo.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    const strap = new THREE.Mesh(strapGeo, overallBlueMat);
    strap.position.set(side * 0.11, 0.7, 0.03);
    const btn = new THREE.Mesh(btnGeo, goldMat);
    btn.position.set(side * 0.11, 0.65, 0.205);
    bodyPivot.add(strap, btn);
  }

  // Faceted Head Group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.98, 0.02);
  bodyPivot.add(headGroup);

  const headGeo = track(new THREE.CylinderGeometry(0.21, 0.195, 0.35, 9));
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.y = 0.04;
  head.scale.set(1.08, 1.0, 1.06);
  head.castShadow = !isSoftwareGl;
  headGroup.add(head);

  // Chunky low-poly back hair + jagged sideburns
  const hairBackGeo = track(new THREE.DodecahedronGeometry(0.215, 0));
  const hairBack = new THREE.Mesh(hairBackGeo, hairMat);
  hairBack.position.set(0, 0.06, -0.065);
  hairBack.scale.set(1.04, 0.92, 0.94);

  const sideburnGeo = track(new THREE.BoxGeometry(0.055, 0.125, 0.1));
  const sbL = new THREE.Mesh(sideburnGeo, hairMat);
  sbL.position.set(-0.225, 0.04, 0.015);
  const sbR = new THREE.Mesh(sideburnGeo, hairMat);
  sbR.position.set(0.225, 0.04, 0.015);
  headGroup.add(hairBack, sbL, sbR);

  // Chunky protruding DS ears
  const earGeo = track(new THREE.CylinderGeometry(0.068, 0.052, 0.045, 6));
  earGeo.rotateZ(Math.PI / 2);
  const earInGeo = track(new THREE.CircleGeometry(0.042, 6));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(side * 0.245, 0.03, -0.02);
    const earIn = new THREE.Mesh(earInGeo, earInnerMat);
    earIn.position.set(side * 0.27, 0.03, -0.02);
    earIn.rotation.y = side * Math.PI * 0.5;
    headGroup.add(ear, earIn);
  }

  // Pixelated DS Oval Blue Eyes & Thick Arched Eyebrows
  const eyeGeo = track(new THREE.PlaneGeometry(0.072, 0.105));
  const browGeo = track(new THREE.BoxGeometry(0.075, 0.026, 0.03));
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyePatchMat);
    eye.position.set(side * 0.078, 0.095, 0.22);
    eye.rotation.y = side * 0.16;
    const brow = new THREE.Mesh(browGeo, blackMat);
    brow.position.set(side * 0.082, 0.168, 0.215);
    brow.rotation.z = -side * 0.24;
    brow.rotation.y = side * 0.16;
    headGroup.add(eye, brow);
  }

  // Large iconic low-poly bulbous DS nose + angular stepped black mustache
  const noseGeo = track(new THREE.DodecahedronGeometry(0.082, 0));
  const nose = new THREE.Mesh(noseGeo, skinMat);
  nose.position.set(0, 0.025, 0.258);
  nose.scale.set(1.12, 0.9, 1.15);
  headGroup.add(nose);

  const stacheSegGeo = track(new THREE.BoxGeometry(0.054, 0.048, 0.045));
  const stacheLayout: Array<[number, number, number]> = [
    [-0.092, -0.04, 0.195],
    [-0.042, -0.052, 0.222],
    [0.0, -0.055, 0.228],
    [0.042, -0.052, 0.222],
    [0.092, -0.04, 0.195],
  ];
  for (const [sx, sy, sz] of stacheLayout) {
    const seg = new THREE.Mesh(stacheSegGeo, blackMat);
    seg.position.set(sx, sy, sz);
    headGroup.add(seg);
  }

  // Iconic Red DS Cap (hides cleanly when Cappy is thrown)
  const headCapGroup = buildCapVisual(redMat, badgeMat, whiteMat, blackMat, false, disposables || []);
  headCapGroup.position.set(0, 0.21, 0);
  headGroup.add(headCapGroup);

  // Red Arms + Chunky Angular DS White Gloves
  const armGeo = track(new THREE.CylinderGeometry(0.056, 0.062, 0.24, 7));
  const gloveGeo = track(new THREE.DodecahedronGeometry(0.095, 0));
  gloveGeo.scale(1.05, 0.92, 1.18);
  const thumbGeo = track(new THREE.BoxGeometry(0.045, 0.065, 0.055));

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.27, 0.74, 0);
  const lArm = new THREE.Mesh(armGeo, redMat);
  lArm.position.y = -0.11;
  const lGlove = new THREE.Mesh(gloveGeo, gloveMat);
  lGlove.position.set(0, -0.25, 0.02);
  const lThumb = new THREE.Mesh(thumbGeo, gloveMat);
  lThumb.position.set(0.055, -0.22, 0.065);
  leftArmPivot.add(lArm, lGlove, lThumb);
  bodyPivot.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.27, 0.74, 0);
  const rArm = new THREE.Mesh(armGeo, redMat);
  rArm.position.y = -0.11;
  const rGlove = new THREE.Mesh(gloveGeo, gloveMat);
  rGlove.position.set(0, -0.25, 0.02);
  const rThumb = new THREE.Mesh(thumbGeo, gloveMat);
  rThumb.position.set(-0.055, -0.22, 0.065);
  rightArmPivot.add(rArm, rGlove, rThumb);
  bodyPivot.add(rightArmPivot);

  // Blue Overalls Legs + Chunky Faceted Brown DS Boots
  const legGeo = track(new THREE.CylinderGeometry(0.076, 0.068, 0.22, 7));
  const bootGeo = track(new THREE.DodecahedronGeometry(0.112, 0));
  bootGeo.scale(0.96, 0.68, 1.44);
  const soleGeo = track(new THREE.BoxGeometry(0.17, 0.032, 0.27));

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.115, 0.34, 0);
  const lLeg = new THREE.Mesh(legGeo, overallBlueMat);
  lLeg.position.y = -0.11;
  const lBoot = new THREE.Mesh(bootGeo, bootMat);
  lBoot.position.set(0, -0.26, 0.045);
  const lSole = new THREE.Mesh(soleGeo, hairMat);
  lSole.position.set(0, -0.32, 0.045);
  leftLegPivot.add(lLeg, lBoot, lSole);
  bodyPivot.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.115, 0.34, 0);
  const rLeg = new THREE.Mesh(legGeo, overallBlueMat);
  rLeg.position.y = -0.11;
  const rBoot = new THREE.Mesh(bootGeo, bootMat);
  rBoot.position.set(0, -0.26, 0.045);
  const rSole = new THREE.Mesh(soleGeo, hairMat);
  rSole.position.set(0, -0.32, 0.045);
  rightLegPivot.add(rLeg, rBoot, rSole);
  bodyPivot.add(rightLegPivot);

  // Detached Flying Cappy with Odyssey Eyes
  const cappyGroup = buildCapVisual(redMat, badgeMat, whiteMat, blackMat, true, disposables || []);
  cappyGroup.visible = false;
  root.add(cappyGroup);

  const shadowGeo = track(new THREE.CircleGeometry(0.38, 14));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      color: '#0f172a',
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
  shadowDisc.position.y = 0.03;
  root.add(shadowDisc);

  track(torsoGeo);
  track(bellyGeo);
  track(chestGeo);
  track(strapGeo);
  track(btnGeo);
  track(headGeo);
  track(hairBackGeo);
  track(sideburnGeo);
  track(earGeo);
  track(earInGeo);
  track(eyeGeo);
  track(browGeo);
  track(noseGeo);
  track(stacheSegGeo);
  track(armGeo);
  track(gloveGeo);
  track(thumbGeo);
  track(legGeo);
  track(bootGeo);
  track(soleGeo);

  return {
    root,
    bodyPivot,
    headGroup,
    headCapGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    cappyGroup,
    shadowDisc,
  };
}

export interface MarioNpcBridge {
  onDamageNpc?: (hx: number, hz: number, radius: number, damage: number) => void;
  onCaptureNpc?: (cx: number, cz: number, radius: number) => {
    idx: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
  } | null;
  onDriveCapturedNpc?: (
    idx: number,
    ctx: ModeUpdateContext,
    jumpTriggered: boolean,
    sprintHeld: boolean,
  ) => { x: number; y: number; z: number; vx: number; vz: number; yaw: number; speed: number } | null;
  onReleaseCapture?: () => { x: number; y: number; z: number; yaw: number } | null;
}

type CappyMode = 'none' | 'out' | 'hold' | 'return' | 'spin';

export class MarioHeroManager {
  public readonly root = new THREE.Group();
  public readonly rig: MarioHeroRig;

  public x = 0;
  public y = 0;
  public z = 0;
  public vx = 0;
  public vy = 0;
  public vz = 0;
  public yaw = 0;
  public grounded = true;

  public jumpCombo = 0; // 1 = single, 2 = double, 3 = triple flip
  private jumpComboWindow = 0;
  private gpLandWindow = 0;
  private coyoteTimer = 0;

  private crouching = false;
  private rolling = false;
  private diving = false;
  private groundPounding = false;
  private gpHangTimer = 0;
  private gpLandedShock = false;
  private tripleFlipAngle = 0;
  private rollAngle = 0;
  private backflipping = false;
  private longJumping = false;

  private wallSliding = false;
  private wallNormalX = 0;
  private wallNormalZ = 1;

  // Cappy projectile state
  private cappyMode: CappyMode = 'none';
  private cappyX = 0;
  private cappyY = 0;
  private cappyZ = 0;
  private cappyStartX = 0;
  private cappyStartZ = 0;
  private cappyDirX = 0;
  private cappyDirZ = 1;
  private cappyTimer = 0;
  private cappySpinAngle = 0;
  private cappyHoldRequested = false;

  // Captured NPC index (-1 when Mario himself is out)
  public capturedNpcIdx = -1;
  private queuedCaptureJump = false;

  private stepAccum = 0;
  private animPhase = 0;
  private squashY = 1;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(isSoftwareGl: boolean) {
    this.rig = buildMarioHeroRig(isSoftwareGl, this.disposables);
    this.root.add(this.rig.root);
    this.root.visible = false;
  }

  public spawnAt(x: number, z: number, getTerrainHeight: (wx: number, wz: number) => number) {
    this.x = x;
    this.z = z;
    this.y = getTerrainHeight(x, z);
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.grounded = true;
    this.jumpCombo = 0;
    this.jumpComboWindow = 0;
    this.gpLandWindow = 0;
    this.crouching = false;
    this.rolling = false;
    this.diving = false;
    this.groundPounding = false;
    this.gpHangTimer = 0;
    this.backflipping = false;
    this.longJumping = false;
    this.wallSliding = false;
    this.cappyMode = 'none';
    this.cappyHoldRequested = false;
    this.rig.cappyGroup.visible = false;
    this.rig.headCapGroup.visible = true;
    this.rig.bodyPivot.visible = true;
    this.rig.shadowDisc.visible = true;
    this.capturedNpcIdx = -1;
    this.rig.root.position.set(x, this.y, z);
  }

  public isCapturing(): boolean {
    return this.capturedNpcIdx >= 0;
  }

  public jumpOrAction(onNotify?: (msg: string) => void) {
    if (this.capturedNpcIdx >= 0) {
      this.queuedCaptureJump = true;
      soundFX.playJump('human');
      return;
    }

    if (this.wallSliding) {
      this.wallSliding = false;
      this.vy = 11.4;
      this.vx = this.wallNormalX * 10.2;
      this.vz = this.wallNormalZ * 10.2;
      this.yaw = Math.atan2(this.vx, this.vz);
      this.squashY = 1.32;
      this.jumpCombo = 1;
      soundFX.playJump('platformer');
      onNotify?.('Mario Wall Jump!');
      return;
    }

    const horizSpeed = Math.hypot(this.vx, this.vz);

    if (this.grounded || this.coyoteTimer > 0) {
      this.grounded = false;
      this.coyoteTimer = 0;
      this.diving = false;
      this.rolling = false;
      this.groundPounding = false;

      // Ground Pound Jump!
      if (this.gpLandWindow > 0) {
        this.gpLandWindow = 0;
        this.vy = 15.2;
        this.jumpCombo = 3;
        this.tripleFlipAngle = 0.01;
        this.squashY = 1.4;
        soundFX.playJump('platformer');
        onNotify?.('Ground Pound Super Jump!');
        return;
      }

      // Crouch + Jump -> Long Jump (if moving) or Backflip (if still)!
      if (this.crouching) {
        this.crouching = false;
        if (horizSpeed > 2.2) {
          this.longJumping = true;
          this.vy = 8.4;
          const spd = Math.max(13.5, horizSpeed * 1.45);
          this.vx = Math.sin(this.yaw) * spd;
          this.vz = Math.cos(this.yaw) * spd;
          this.squashY = 1.3;
          soundFX.playJump('platformer');
          onNotify?.('Long Jump!');
          return;
        }
        this.backflipping = true;
        this.tripleFlipAngle = 0.01;
        this.vy = 13.8;
        this.vx = -Math.sin(this.yaw) * 4.4;
        this.vz = -Math.cos(this.yaw) * 4.4;
        this.squashY = 1.36;
        soundFX.playJump('platformer');
        onNotify?.('Backflip!');
        return;
      }

      // Single -> Double -> Triple Jump combo
      if (this.jumpComboWindow > 0 && horizSpeed > 1.8) {
        this.jumpCombo = Math.min(3, this.jumpCombo + 1);
      } else {
        this.jumpCombo = 1;
      }
      this.jumpComboWindow = 0;

      if (this.jumpCombo === 3) {
        this.vy = 14.8;
        this.tripleFlipAngle = 0.01;
        soundFX.playJump('platformer');
        onNotify?.('YAHOO! Triple Jump!');
      } else if (this.jumpCombo === 2) {
        this.vy = 11.8;
        soundFX.playJump('platformer');
        onNotify?.('Double Jump!');
      } else {
        this.vy = 9.8;
        soundFX.playJump('platformer');
      }
      this.squashY = 1.28;
    }
  }

  public setCrouch(held: boolean, onNotify?: (msg: string) => void) {
    if (this.capturedNpcIdx >= 0) return;
    if (held && !this.grounded && !this.groundPounding) {
      // Mid-air Crouch -> Ground Pound!
      this.groundPounding = true;
      this.gpHangTimer = 0.16;
      this.gpLandedShock = false;
      this.diving = false;
      this.longJumping = false;
      this.vx *= 0.25;
      this.vz *= 0.25;
      this.vy = 1.2;
      soundFX.playAction('dash');
      onNotify?.('Ground Pound!');
      return;
    }
    this.crouching = held;
    if (!held) {
      this.rolling = false;
    }
  }

  public triggerDive(onNotify?: (msg: string) => void) {
    if (this.capturedNpcIdx >= 0) return;
    if (!this.grounded && !this.diving) {
      this.diving = true;
      this.groundPounding = false;
      this.longJumping = false;
      this.backflipping = false;
      this.tripleFlipAngle = 0;
      const spd = Math.max(12.2, Math.hypot(this.vx, this.vz) + 3.5);
      this.vx = Math.sin(this.yaw) * spd;
      this.vz = Math.cos(this.yaw) * spd;
      this.vy = 5.4;
      this.squashY = 0.78;
      soundFX.playAction('dash');
      onNotify?.('Odyssey Air Dive!');
    } else if (this.grounded && this.crouching && !this.rolling) {
      this.rolling = true;
      this.vx = Math.sin(this.yaw) * 14.5;
      this.vz = Math.cos(this.yaw) * 14.5;
      soundFX.playAction('dash');
      onNotify?.('Odyssey Roll!');
    }
  }

  public throwCappy(hold: boolean, onNotify?: (msg: string) => void) {
    if (this.capturedNpcIdx >= 0) return;
    this.cappyHoldRequested = hold;
    if (this.cappyMode !== 'none') return;
    this.cappyMode = 'out';
    this.cappyTimer = 0;
    this.cappyDirX = Math.sin(this.yaw);
    this.cappyDirZ = Math.cos(this.yaw);
    this.cappyX = this.x + this.cappyDirX * 0.65;
    this.cappyY = this.y + 0.95;
    this.cappyZ = this.z + this.cappyDirZ * 0.65;
    this.cappyStartX = this.x;
    this.cappyStartZ = this.z;
    this.rig.headCapGroup.visible = false;
    this.rig.cappyGroup.visible = true;
    soundFX.playAction('throw');
    onNotify?.('Cappy Throw!');
  }

  public releaseCappyHold() {
    this.cappyHoldRequested = false;
  }

  public triggerSpinThrow(onNotify?: (msg: string) => void) {
    if (this.capturedNpcIdx >= 0 || this.cappyMode !== 'none') return;
    this.cappyMode = 'spin';
    this.cappyTimer = 0;
    this.cappySpinAngle = 0;
    this.rig.headCapGroup.visible = false;
    this.rig.cappyGroup.visible = true;
    soundFX.playAction('throw');
    onNotify?.('Cappy Spin Throw!');
  }

  public uncapture(bridge: MarioNpcBridge, onNotify?: (msg: string) => void) {
    if (this.capturedNpcIdx < 0) return;
    const res = bridge.onReleaseCapture?.();
    this.capturedNpcIdx = -1;
    this.rig.bodyPivot.visible = true;
    this.rig.shadowDisc.visible = true;
    this.rig.headCapGroup.visible = true;
    if (res) {
      this.x = res.x;
      this.y = res.y + 0.25;
      this.z = res.z;
      this.yaw = res.yaw;
    }
    this.vy = 9.4;
    this.vx = -Math.sin(this.yaw) * 4.2;
    this.vz = -Math.cos(this.yaw) * 4.2;
    this.grounded = false;
    this.squashY = 1.32;
    soundFX.playJump('platformer');
    onNotify?.('Uncaptured NPC!');
  }

  public step(
    ctx: ModeUpdateContext,
    sprintHeld: boolean,
    bridge: MarioNpcBridge,
  ): ModeStateSummary {
    const { dt, elapsedSec, wishX, wishZ, getTerrainHeight, sampleBuildings, sampleTrees, onNotify } =
      ctx;

    // 1. Captured NPC Possession Mode!
    if (this.capturedNpcIdx >= 0 && bridge.onDriveCapturedNpc) {
      const jumpTrig = this.queuedCaptureJump;
      this.queuedCaptureJump = false;
      const driven = bridge.onDriveCapturedNpc(this.capturedNpcIdx, ctx, jumpTrig, sprintHeld);
      if (driven) {
        this.x = driven.x;
        this.y = driven.y;
        this.z = driven.z;
        this.vx = driven.vx;
        this.vz = driven.vz;
        this.yaw = driven.yaw;
        this.rig.bodyPivot.visible = false;
        this.rig.shadowDisc.visible = false;
        this.rig.cappyGroup.visible = false;
        this.rig.root.position.set(this.x, this.y, this.z);
        return {
          x: this.x,
          y: this.y + 0.9,
          z: this.z,
          vx: this.vx,
          vz: this.vz,
          speed: driven.speed,
          marioJumpCombo: 0,
          marioCapturedNpc: true,
          marioCappyOut: false,
        };
      }
      this.capturedNpcIdx = -1;
      this.rig.bodyPivot.visible = true;
      this.rig.shadowDisc.visible = true;
      this.rig.headCapGroup.visible = true;
    }

    this.jumpComboWindow = Math.max(0, this.jumpComboWindow - dt);
    this.gpLandWindow = Math.max(0, this.gpLandWindow - dt);

    const hasWish = Math.hypot(wishX, wishZ) > 0.05;

    // Check Roll trigger when pressing Shift while crouching on ground
    if (this.crouching && sprintHeld && this.grounded && !this.rolling) {
      this.rolling = true;
      const dirX = hasWish ? wishX : Math.sin(this.yaw);
      const dirZ = hasWish ? wishZ : Math.cos(this.yaw);
      this.vx = dirX * 14.5;
      this.vz = dirZ * 14.5;
      this.yaw = Math.atan2(dirX, dirZ);
      soundFX.playAction('dash');
    }

    // 2. Horizontal velocity & movement states
    if (this.groundPounding) {
      if (this.gpHangTimer > 0) {
        this.gpHangTimer -= dt;
        this.vy = 0.8;
      } else {
        this.vy = -27.5;
      }
    } else if (this.wallSliding) {
      this.vy = Math.max(-3.6, this.vy - 9.0 * dt);
      const probeX = this.x - this.wallNormalX * 0.55;
      const probeZ = this.z - this.wallNormalZ * 0.55;
      if (!sampleBuildings(probeX, this.y + 0.4, probeZ, 0.32)) {
        this.wallSliding = false;
      }
    } else if (this.rolling) {
      if (hasWish) {
        this.yaw += wrapAngleDiff(Math.atan2(wishX, wishZ), this.yaw) * Math.min(1, dt * 6);
      }
      const rollSpd = sprintHeld ? 15.2 : 12.2;
      this.vx = Math.sin(this.yaw) * rollSpd;
      this.vz = Math.cos(this.yaw) * rollSpd;
      this.rollAngle += dt * 16;
      bridge.onDamageNpc?.(this.x, this.z, 1.35, 1);
      if (!this.crouching && !sprintHeld) {
        this.rolling = false;
      }
    } else if (!this.diving && !this.longJumping) {
      const topSpeed = this.crouching ? 3.2 : sprintHeld ? 11.4 : 7.8;
      if (hasWish) {
        const wishYaw = Math.atan2(wishX, wishZ);
        this.yaw += wrapAngleDiff(wishYaw, this.yaw) * Math.min(1, dt * 14);
        const accel = this.grounded ? 13.5 : 8.5;
        this.vx = THREE.MathUtils.lerp(this.vx, wishX * topSpeed, Math.min(1, dt * accel));
        this.vz = THREE.MathUtils.lerp(this.vz, wishZ * topSpeed, Math.min(1, dt * accel));
      } else {
        const decel = this.grounded ? 11.5 : 2.8;
        this.vx = THREE.MathUtils.lerp(this.vx, 0, Math.min(1, dt * decel));
        this.vz = THREE.MathUtils.lerp(this.vz, 0, Math.min(1, dt * decel));
      }
    }

    if (!this.groundPounding && !this.wallSliding) {
      this.vy -= (this.longJumping ? 18.5 : 24.5) * dt;
    }

    const nextX = this.x + this.vx * dt;
    const nextZ = this.z + this.vz * dt;
    const bp = sampleBuildings(nextX, this.y + 0.45, nextZ, 0.34);
    if (bp) {
      const pLen = Math.hypot(bp.pushX, bp.pushZ);
      if (pLen > 1e-4) {
        const nx = bp.pushX / pLen;
        const nz = bp.pushZ / pLen;
        this.x = nextX + bp.pushX;
        this.z = nextZ + bp.pushZ;
        if (!this.grounded && this.vy < 4.0) {
          this.wallSliding = true;
          this.wallNormalX = nx;
          this.wallNormalZ = nz;
          this.diving = false;
          this.longJumping = false;
          this.vx = 0;
          this.vz = 0;
        } else {
          this.vx *= 0.2;
          this.vz *= 0.2;
        }
      }
    } else {
      const tp = sampleTrees(nextX, this.y + 0.45, nextZ, 0.32);
      if (tp) {
        this.x = nextX + tp.pushX;
        this.z = nextZ + tp.pushZ;
      } else {
        this.x = nextX;
        this.z = nextZ;
      }
    }

    this.y += this.vy * dt;
    const gy = getTerrainHeight(this.x, this.z);
    if (this.y <= gy) {
      if (!this.grounded) {
        if (this.groundPounding && !this.gpLandedShock) {
          this.gpLandedShock = true;
          this.gpLandWindow = 0.28;
          this.squashY = 0.48;
          bridge.onDamageNpc?.(this.x, this.z, 2.75, 2);
          soundFX.playAction('slam');
        } else if (this.diving) {
          this.squashY = 0.68;
          bridge.onDamageNpc?.(this.x, this.z, 1.5, 1);
          soundFX.playFootstep('human', 1.1);
        } else {
          this.squashY = 0.78;
        }
        this.jumpComboWindow = 0.28;
      }
      this.y = gy;
      this.vy = 0;
      this.grounded = true;
      this.wallSliding = false;
      this.diving = false;
      this.groundPounding = false;
      this.backflipping = false;
      this.longJumping = false;
      this.tripleFlipAngle = 0;
      this.coyoteTimer = 0.14;
    } else {
      this.grounded = false;
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    // 3. Cappy Projectile + Cap Bounce + NPC Capture Update
    if (this.cappyMode !== 'none') {
      this.cappyTimer += dt;
      this.cappySpinAngle += dt * 26;

      if (this.cappyMode === 'out') {
        const travelSpd = 21.0;
        this.cappyX += this.cappyDirX * travelSpd * dt;
        this.cappyZ += this.cappyDirZ * travelSpd * dt;
        const cGy = getTerrainHeight(this.cappyX, this.cappyZ);
        this.cappyY = THREE.MathUtils.lerp(this.cappyY, Math.max(this.y + 0.85, cGy + 0.85), dt * 10);

        const cap = bridge.onCaptureNpc?.(this.cappyX, this.cappyZ, 1.45);
        if (cap) {
          this.capturedNpcIdx = cap.idx;
          this.cappyMode = 'none';
          this.rig.cappyGroup.visible = false;
          soundFX.playAction('whistle');
          onNotify?.('CAPTURED NPC! Press Q to uncapture');
        } else if (Math.hypot(this.cappyX - this.cappyStartX, this.cappyZ - this.cappyStartZ) >= 9.5) {
          this.cappyMode = 'hold';
          this.cappyTimer = 0;
        }
      } else if (this.cappyMode === 'hold') {
        // Hover in mid-air for Cap Bounce!
        const distPlayer = Math.hypot(this.x - this.cappyX, this.z - this.cappyZ);
        if (distPlayer < 1.1 && Math.abs(this.y + 0.3 - this.cappyY) < 1.15 && this.vy <= 2.5) {
          this.vy = 13.6;
          this.grounded = false;
          this.diving = false;
          this.cappyMode = 'return';
          this.squashY = 1.38;
          soundFX.playJump('platformer');
          onNotify?.('CAP BOUNCE!');
        } else {
          const cap = bridge.onCaptureNpc?.(this.cappyX, this.cappyZ, 1.35);
          if (cap) {
            this.capturedNpcIdx = cap.idx;
            this.cappyMode = 'none';
            this.rig.cappyGroup.visible = false;
            soundFX.playAction('whistle');
            onNotify?.('CAPTURED NPC! Press Q to uncapture');
          } else if (!this.cappyHoldRequested && this.cappyTimer > 0.72) {
            this.cappyMode = 'return';
          } else if (this.cappyTimer > 2.4) {
            this.cappyMode = 'return';
          }
        }
      } else if (this.cappyMode === 'return') {
        const tx = this.x;
        const ty = this.y + 0.95;
        const tz = this.z;
        const dx = tx - this.cappyX;
        const dy = ty - this.cappyY;
        const dz = tz - this.cappyZ;
        const d = Math.hypot(dx, dy, dz);
        if (d < 0.75 || this.cappyTimer > 4.0) {
          this.cappyMode = 'none';
          this.rig.cappyGroup.visible = false;
          this.rig.headCapGroup.visible = true;
        } else {
          const retSpd = 22.0;
          this.cappyX += (dx / d) * retSpd * dt;
          this.cappyY += (dy / d) * retSpd * dt;
          this.cappyZ += (dz / d) * retSpd * dt;
        }
      } else if (this.cappyMode === 'spin') {
        const radius = 2.6 * Math.sin(Math.min(1, this.cappyTimer / 0.55) * Math.PI);
        const orbitAng = this.yaw + this.cappyTimer * 18.0;
        this.cappyX = this.x + Math.sin(orbitAng) * radius;
        this.cappyZ = this.z + Math.cos(orbitAng) * radius;
        this.cappyY = this.y + 0.9;
        const cap = bridge.onCaptureNpc?.(this.cappyX, this.cappyZ, 1.4);
        if (cap) {
          this.capturedNpcIdx = cap.idx;
          this.cappyMode = 'none';
          this.rig.cappyGroup.visible = false;
          soundFX.playAction('whistle');
          onNotify?.('CAPTURED NPC! Press Q to uncapture');
        } else if (this.cappyTimer >= 0.55) {
          this.cappyMode = 'none';
          this.rig.cappyGroup.visible = false;
          this.rig.headCapGroup.visible = true;
        }
      }

      if (this.rig.cappyGroup.visible) {
        this.rig.cappyGroup.position.set(this.cappyX - this.x, this.cappyY - this.y, this.cappyZ - this.z);
        this.rig.cappyGroup.rotation.y = this.cappySpinAngle;
      }
    }

    const speedAfter = Math.hypot(this.vx, this.vz);
    if (this.grounded && speedAfter > 0.6 && !this.rolling) {
      this.stepAccum += speedAfter * dt;
      if (this.stepAccum >= 1.5) {
        this.stepAccum = 0;
        soundFX.playFootstep('human', Math.min(1.2, 0.7 + speedAfter * 0.05));
      }
    }

    // 4. Expressive Mario Pose & Squash-Stretch
    this.squashY = THREE.MathUtils.lerp(this.squashY, 1.0, Math.min(1, dt * 12));
    const invXZ = 1 / Math.sqrt(Math.max(0.45, this.squashY));
    const crouchScaleY = this.crouching && !this.rolling ? 0.65 : 1.0;

    this.rig.root.position.set(this.x, this.y, this.z);
    this.rig.bodyPivot.position.set(0, this.rolling ? 0.52 : 0, 0);
    this.rig.bodyPivot.rotation.set(0, this.yaw, 0);
    this.rig.bodyPivot.scale.set(invXZ, this.squashY * crouchScaleY, invXZ);
    this.rig.shadowDisc.position.y = Math.max(0.03, gy - this.y + 0.03);
    this.rig.shadowDisc.visible = !this.wallSliding;

    if (this.rolling) {
      this.rig.bodyPivot.rotation.order = 'YXZ';
      this.rig.bodyPivot.rotation.x = this.rollAngle;
    } else if (this.diving || this.longJumping) {
      this.rig.bodyPivot.rotation.order = 'YXZ';
      this.rig.bodyPivot.rotation.x = this.diving ? 1.25 : 0.42;
      this.rig.leftArmPivot.rotation.set(-2.6, 0, -0.2);
      this.rig.rightArmPivot.rotation.set(-2.6, 0, 0.2);
      this.rig.leftLegPivot.rotation.x = 0.45;
      this.rig.rightLegPivot.rotation.x = 0.25;
    } else if (this.tripleFlipAngle > 0 && !this.grounded) {
      this.tripleFlipAngle += dt * (this.backflipping ? -13.5 : 14.5);
      this.rig.bodyPivot.rotation.order = 'YXZ';
      this.rig.bodyPivot.rotation.x = this.tripleFlipAngle;
    } else if (this.groundPounding) {
      this.rig.bodyPivot.rotation.order = 'YXZ';
      this.rig.bodyPivot.rotation.x = this.gpHangTimer > 0 ? Math.PI * (1 - this.gpHangTimer / 0.16) * 2 : 0.15;
      this.rig.leftLegPivot.rotation.x = -0.9;
      this.rig.rightLegPivot.rotation.x = -0.9;
      this.rig.leftArmPivot.rotation.set(-2.2, 0, -0.4);
      this.rig.rightArmPivot.rotation.set(-2.2, 0, 0.4);
    } else if (this.wallSliding) {
      this.rig.bodyPivot.rotation.y = Math.atan2(this.wallNormalX, this.wallNormalZ);
      this.rig.leftArmPivot.rotation.set(-2.2, 0, -0.3);
      this.rig.rightArmPivot.rotation.set(-1.1, 0, 0.3);
      this.rig.leftLegPivot.rotation.x = -0.35;
      this.rig.rightLegPivot.rotation.x = 0.2;
    } else if (!this.grounded) {
      // Classic Mario fist-up jump pose!
      this.rig.rightArmPivot.rotation.set(-2.75, 0, 0.2);
      this.rig.leftArmPivot.rotation.set(0.45, 0, -0.3);
      this.rig.leftLegPivot.rotation.x = -0.85;
      this.rig.rightLegPivot.rotation.x = 0.38;
    } else if (speedAfter > 0.3) {
      this.animPhase += dt * (5.2 + speedAfter * 1.45);
      const sw = Math.sin(this.animPhase) * Math.min(1.05, 0.45 + speedAfter * 0.08);
      this.rig.leftLegPivot.rotation.x = sw;
      this.rig.rightLegPivot.rotation.x = -sw;
      this.rig.leftArmPivot.rotation.set(-sw * 0.95, 0, -0.2);
      this.rig.rightArmPivot.rotation.set(sw * 0.95, 0, 0.2);
      this.rig.bodyPivot.position.y = Math.abs(Math.sin(this.animPhase)) * 0.05;
    } else {
      const breath = Math.sin(elapsedSec * 2.8) * 0.04;
      this.rig.leftLegPivot.rotation.x = 0;
      this.rig.rightLegPivot.rotation.x = 0;
      this.rig.leftArmPivot.rotation.set(breath, 0, -0.18);
      this.rig.rightArmPivot.rotation.set(-breath, 0, 0.18);
    }

    return {
      x: this.x,
      y: this.y + 0.9,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      speed: speedAfter,
      marioJumpCombo: this.grounded ? 0 : this.jumpCombo,
      marioCapturedNpc: false,
      marioCappyOut: this.cappyMode !== 'none',
    };
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }
}
