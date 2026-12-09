import * as THREE from 'three';
import type { BuildingConstraintSampler, TerrainHeightSampler } from './sphFluid';
import type { ModeStateSummary, ModeUpdateContext, TreeConstraintSampler } from './characterModes';

function pushOutFromObstacles(
  px: number,
  py: number,
  pz: number,
  vx: number,
  vz: number,
  radius: number,
  sampleBuildings: BuildingConstraintSampler,
  sampleTrees: TreeConstraintSampler,
): { x: number; z: number; vx: number; vz: number; hit: boolean } {
  let x = px;
  let z = pz;
  let nvx = vx;
  let nvz = vz;
  let hit = false;

  const bp = sampleBuildings(x, py, z, radius);
  if (bp) {
    hit = true;
    x += bp.pushX;
    z += bp.pushZ;
    const len = Math.hypot(bp.pushX, bp.pushZ) || 1;
    const nx = bp.pushX / len;
    const nz = bp.pushZ / len;
    const vn = nvx * nx + nvz * nz;
    if (vn < 0) {
      nvx -= 1.2 * vn * nx;
      nvz -= 1.2 * vn * nz;
    }
  }

  const tp = sampleTrees(x, py, z, radius * 0.72);
  if (tp) {
    hit = true;
    x += tp.pushX;
    z += tp.pushZ;
    const len = Math.hypot(tp.pushX, tp.pushZ) || 1;
    const nx = tp.pushX / len;
    const nz = tp.pushZ / len;
    const vn = nvx * nx + nvz * nz;
    if (vn < 0) {
      nvx -= 1.18 * vn * nx;
      nvz -= 1.18 * vn * nz;
    }
  }

  return { x, z, vx: nvx, vz: nvz, hit };
}

function wrapAngleDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

// ============================================================================
// ARTICULATED MULTI-JOINTED 3D HUMAN RIG BUILDER (Zero primitives-only boxy look)
// ============================================================================
export interface ArticulatedHumanRig {
  root: THREE.Group;
  pelvis: THREE.Group;
  spine: THREE.Group;
  headGroup: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  shadowDisc: THREE.Mesh;
}

export interface HumanPalette {
  skin: string;
  jacket: string;
  shirt: string;
  pants: string;
  shoes: string;
  hair: string;
  hasSunglasses?: boolean;
}

const SHARED_CLOTH_WEAVE_TEX = (() => {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 2) {
    for (let x = 0; x < 64; x += 2) {
      const diag = ((x + y) % 4 === 0) ? 235 : 252;
      ctx.fillStyle = `rgb(${diag},${diag},${diag})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
})();

export function buildArticulatedHumanRig(
  palette: HumanPalette,
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
): ArticulatedHumanRig {
  const root = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: palette.skin, roughness: 0.6 });
  const jacketMat = new THREE.MeshStandardMaterial({
    map: SHARED_CLOTH_WEAVE_TEX,
    color: palette.jacket,
    roughness: 0.56,
    metalness: 0.06,
  });
  const shirtMat = new THREE.MeshStandardMaterial({
    map: SHARED_CLOTH_WEAVE_TEX,
    color: palette.shirt,
    roughness: 0.72,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    map: SHARED_CLOTH_WEAVE_TEX,
    color: palette.pants,
    roughness: 0.8,
  });
  const shoeMat = new THREE.MeshStandardMaterial({ color: palette.shoes, roughness: 0.42 });
  const soleMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.65 });
  const hairMat = new THREE.MeshStandardMaterial({ color: palette.hair, roughness: 0.86 });
  const metalMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    roughness: 0.14,
    metalness: 0.82,
  });
  const shadowMat = new THREE.MeshBasicMaterial({
    color: '#000000',
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const shadowGeo = new THREE.CircleGeometry(0.32, 18);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
  shadowDisc.position.y = 0.05;
  shadowDisc.renderOrder = 2;
  root.add(shadowDisc);

  // Sculpted anatomical segment geometries (shared within rig)
  const pelvisGeo = new THREE.CylinderGeometry(0.145, 0.135, 0.15, 12);
  const beltGeo = new THREE.CylinderGeometry(0.152, 0.152, 0.045, 12);
  const chestGeo = new THREE.CylinderGeometry(0.175, 0.135, 0.34, 12);
  chestGeo.scale(1.18, 1.0, 0.74);
  const collarGeo = new THREE.CylinderGeometry(0.08, 0.115, 0.09, 10);
  const neckGeo = new THREE.CylinderGeometry(0.052, 0.062, 0.09, 10);
  const headGeo = new THREE.SphereGeometry(0.128, 16, 14);
  headGeo.scale(0.92, 1.08, 0.96);
  const hairCapGeo = new THREE.SphereGeometry(0.132, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
  hairCapGeo.scale(0.96, 1.04, 1.0);
  const browHairGeo = new THREE.BoxGeometry(0.18, 0.055, 0.12);
  const shadesGeo = new THREE.BoxGeometry(0.19, 0.044, 0.06);

  const upperArmGeo = new THREE.CapsuleGeometry(0.048, 0.18, 4, 10);
  const forearmGeo = new THREE.CapsuleGeometry(0.041, 0.17, 4, 10);
  const handGeo = new THREE.SphereGeometry(0.045, 10, 8);
  handGeo.scale(0.85, 1.15, 0.75);

  const thighGeo = new THREE.CapsuleGeometry(0.068, 0.24, 5, 10);
  const shinGeo = new THREE.CapsuleGeometry(0.054, 0.24, 5, 10);
  const sneakerBodyGeo = new THREE.BoxGeometry(0.11, 0.08, 0.22);
  const sneakerSoleGeo = new THREE.BoxGeometry(0.116, 0.032, 0.232);

  disposables.push(
    skinMat,
    jacketMat,
    shirtMat,
    pantsMat,
    shoeMat,
    soleMat,
    hairMat,
    metalMat,
    shadowMat,
    shadowGeo,
    pelvisGeo,
    beltGeo,
    chestGeo,
    collarGeo,
    neckGeo,
    headGeo,
    hairCapGeo,
    browHairGeo,
    shadesGeo,
    upperArmGeo,
    forearmGeo,
    handGeo,
    thighGeo,
    shinGeo,
    sneakerBodyGeo,
    sneakerSoleGeo,
  );

  // Pelvis root at y = 0.86m (realistic ~1.74m human proportions)
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.86, 0);
  const pelvisMesh = new THREE.Mesh(pelvisGeo, pantsMat);
  pelvisMesh.scale.set(1.12, 1, 0.78);
  const beltMesh = new THREE.Mesh(beltGeo, metalMat);
  beltMesh.scale.set(1.14, 1, 0.8);
  beltMesh.position.y = 0.055;
  pelvis.add(pelvisMesh, beltMesh);
  root.add(pelvis);

  // Spine + Torso + Head
  const spine = new THREE.Group();
  spine.position.set(0, 0.09, 0);
  const chest = new THREE.Mesh(chestGeo, jacketMat);
  chest.position.y = 0.19;
  chest.castShadow = !isSoftwareGl;
  const lapelShirt = new THREE.Mesh(collarGeo, shirtMat);
  lapelShirt.position.set(0, 0.35, 0.015);
  spine.add(chest, lapelShirt);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.39, 0);
  const neck = new THREE.Mesh(neckGeo, skinMat);
  neck.position.y = 0.035;
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.y = 0.175;
  head.castShadow = !isSoftwareGl;
  const hairCap = new THREE.Mesh(hairCapGeo, hairMat);
  hairCap.position.set(0, 0.19, -0.012);
  hairCap.rotation.x = -0.22;
  const browHair = new THREE.Mesh(browHairGeo, hairMat);
  browHair.position.set(0, 0.255, 0.06);
  headGroup.add(neck, head, hairCap, browHair);

  if (palette.hasSunglasses) {
    const shades = new THREE.Mesh(shadesGeo, metalMat);
    shades.position.set(0, 0.19, 0.11);
    headGroup.add(shades);
  }
  spine.add(headGroup);
  pelvis.add(spine);

  // Left & Right Arms (Shoulder -> Upper Arm -> Elbow -> Forearm -> Hand)
  const buildArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.23, 0.33, 0);
    const upper = new THREE.Mesh(upperArmGeo, jacketMat);
    upper.position.y = -0.13;
    upper.castShadow = !isSoftwareGl;
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.26, 0);
    const fore = new THREE.Mesh(forearmGeo, skinMat);
    fore.position.y = -0.125;
    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.y = -0.255;
    elbow.add(fore, hand);
    shoulder.add(upper, elbow);
    spine.add(shoulder);
    return { shoulder, elbow };
  };
  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // Left & Right Legs (Hip -> Thigh -> Knee -> Shin -> Sneaker + White Sole)
  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.095, -0.04, 0);
    const thigh = new THREE.Mesh(thighGeo, pantsMat);
    thigh.position.y = -0.19;
    thigh.castShadow = !isSoftwareGl;
    const knee = new THREE.Group();
    knee.position.set(0, -0.39, 0);
    const shin = new THREE.Mesh(shinGeo, pantsMat);
    shin.position.y = -0.19;
    shin.castShadow = !isSoftwareGl;
    const shoe = new THREE.Mesh(sneakerBodyGeo, shoeMat);
    shoe.position.set(0, -0.39, 0.045);
    const sole = new THREE.Mesh(sneakerSoleGeo, soleMat);
    sole.position.set(0, -0.43, 0.045);
    knee.add(shin, shoe, sole);
    hip.add(thigh, knee);
    pelvis.add(hip);
    return { hip, knee };
  };
  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  return {
    root,
    pelvis,
    spine,
    headGroup,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    shadowDisc,
  };
}

export type HumanPosture =
  | 'idle'
  | 'walk'
  | 'run'
  | 'steep_hike'
  | 'all_fours'
  | 'climb'
  | 'airborne'
  | 'driving';

export function animateHumanLimbs(
  rig: ArticulatedHumanRig,
  horizSpeed: number,
  stridePhase: number,
  isGrounded: boolean,
  vy: number,
  isSprinting: boolean,
  dt: number,
  posture: HumanPosture = 'walk',
  slopeRad = 0,
  exhausted = false,
  elapsedSec = 0,
) {
  const speedRatio = THREE.MathUtils.clamp(horizSpeed / 5.5, 0, 1);
  const blend = Math.min(1, dt * 11);

  if (!isGrounded && posture !== 'all_fours' && posture !== 'climb') {
    // Realistic mid-air athletic hop pose
    const airSwing = THREE.MathUtils.clamp(vy * 0.1, -0.4, 0.45);
    rig.leftHip.rotation.x = THREE.MathUtils.lerp(rig.leftHip.rotation.x, -0.58 - airSwing * 0.35, blend);
    rig.leftKnee.rotation.x = THREE.MathUtils.lerp(rig.leftKnee.rotation.x, 0.88, blend);
    rig.rightHip.rotation.x = THREE.MathUtils.lerp(rig.rightHip.rotation.x, 0.28, blend);
    rig.rightKnee.rotation.x = THREE.MathUtils.lerp(rig.rightKnee.rotation.x, 0.48, blend);
    rig.leftShoulder.rotation.x = THREE.MathUtils.lerp(rig.leftShoulder.rotation.x, -0.65, blend);
    rig.rightShoulder.rotation.x = THREE.MathUtils.lerp(rig.rightShoulder.rotation.x, 0.42, blend);
    rig.leftShoulder.rotation.z = THREE.MathUtils.lerp(rig.leftShoulder.rotation.z, -0.1, blend);
    rig.rightShoulder.rotation.z = THREE.MathUtils.lerp(rig.rightShoulder.rotation.z, 0.1, blend);
    rig.leftElbow.rotation.x = THREE.MathUtils.lerp(rig.leftElbow.rotation.x, -0.75, blend);
    rig.rightElbow.rotation.x = THREE.MathUtils.lerp(rig.rightElbow.rotation.x, -0.75, blend);
    rig.pelvis.rotation.x = THREE.MathUtils.lerp(rig.pelvis.rotation.x, 0, blend);
    rig.spine.rotation.x = THREE.MathUtils.lerp(rig.spine.rotation.x, 0.12, blend);
    rig.spine.rotation.y = THREE.MathUtils.lerp(rig.spine.rotation.y, 0, blend);
    rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, -0.06, blend);
    rig.pelvis.position.y = THREE.MathUtils.lerp(rig.pelvis.position.y, 0.86, blend);
    return;
  }

  if (posture === 'climb') {
    // Steep rock / mountain face climbing: upright hand-over-hand reaches & high knee steps
    const s = Math.sin(stridePhase);
    rig.pelvis.position.y = THREE.MathUtils.lerp(rig.pelvis.position.y, 0.78 + Math.abs(s) * 0.03, blend);
    rig.pelvis.rotation.x = THREE.MathUtils.lerp(rig.pelvis.rotation.x, -0.14, blend);
    rig.spine.rotation.x = THREE.MathUtils.lerp(rig.spine.rotation.x, 0.24, blend);
    rig.spine.rotation.y = THREE.MathUtils.lerp(rig.spine.rotation.y, s * 0.14, blend);
    rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, -0.38, blend);

    rig.leftShoulder.rotation.x = THREE.MathUtils.lerp(rig.leftShoulder.rotation.x, -2.22 + s * 0.56, blend);
    rig.rightShoulder.rotation.x = THREE.MathUtils.lerp(rig.rightShoulder.rotation.x, -2.22 - s * 0.56, blend);
    rig.leftShoulder.rotation.z = THREE.MathUtils.lerp(rig.leftShoulder.rotation.z, -0.22, blend);
    rig.rightShoulder.rotation.z = THREE.MathUtils.lerp(rig.rightShoulder.rotation.z, 0.22, blend);
    rig.leftElbow.rotation.x = THREE.MathUtils.lerp(rig.leftElbow.rotation.x, -0.52 - Math.max(0, s) * 0.85, blend);
    rig.rightElbow.rotation.x = THREE.MathUtils.lerp(rig.rightElbow.rotation.x, -0.52 - Math.max(0, -s) * 0.85, blend);

    rig.leftHip.rotation.x = THREE.MathUtils.lerp(rig.leftHip.rotation.x, -0.92 - s * 0.44, blend);
    rig.rightHip.rotation.x = THREE.MathUtils.lerp(rig.rightHip.rotation.x, -0.92 + s * 0.44, blend);
    rig.leftKnee.rotation.x = THREE.MathUtils.lerp(rig.leftKnee.rotation.x, 1.15 + Math.max(0, -s) * 0.42, blend);
    rig.rightKnee.rotation.x = THREE.MathUtils.lerp(rig.rightKnee.rotation.x, 1.15 + Math.max(0, s) * 0.42, blend);
    return;
  }

  if (posture === 'all_fours') {
    // Quadrupedal all-4s hillside scramble: low pelvis, deep forward torso, alternating hand/knee drive
    const s = Math.sin(stridePhase);
    const c = Math.cos(stridePhase);
    rig.pelvis.position.y = THREE.MathUtils.lerp(rig.pelvis.position.y, 0.43 + Math.abs(c) * 0.025, blend);
    rig.pelvis.rotation.x = THREE.MathUtils.lerp(rig.pelvis.rotation.x, 0.2, blend);
    rig.spine.rotation.x = THREE.MathUtils.lerp(rig.spine.rotation.x, 0.92, blend);
    rig.spine.rotation.y = THREE.MathUtils.lerp(rig.spine.rotation.y, s * 0.1, blend);
    rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, -0.82, blend);

    rig.leftShoulder.rotation.x = THREE.MathUtils.lerp(rig.leftShoulder.rotation.x, -1.28 + s * 0.46, blend);
    rig.rightShoulder.rotation.x = THREE.MathUtils.lerp(rig.rightShoulder.rotation.x, -1.28 - s * 0.46, blend);
    rig.leftShoulder.rotation.z = THREE.MathUtils.lerp(rig.leftShoulder.rotation.z, -0.14, blend);
    rig.rightShoulder.rotation.z = THREE.MathUtils.lerp(rig.rightShoulder.rotation.z, 0.14, blend);
    rig.leftElbow.rotation.x = THREE.MathUtils.lerp(rig.leftElbow.rotation.x, -0.26 - Math.max(0, -s) * 0.28, blend);
    rig.rightElbow.rotation.x = THREE.MathUtils.lerp(rig.rightElbow.rotation.x, -0.26 - Math.max(0, s) * 0.28, blend);

    rig.leftHip.rotation.x = THREE.MathUtils.lerp(rig.leftHip.rotation.x, -1.16 - s * 0.42, blend);
    rig.rightHip.rotation.x = THREE.MathUtils.lerp(rig.rightHip.rotation.x, -1.16 + s * 0.42, blend);
    rig.leftKnee.rotation.x = THREE.MathUtils.lerp(rig.leftKnee.rotation.x, 1.04 + Math.max(0, c) * 0.4, blend);
    rig.rightKnee.rotation.x = THREE.MathUtils.lerp(rig.rightKnee.rotation.x, 1.04 + Math.max(0, -c) * 0.4, blend);
    return;
  }

  if (horizSpeed > 0.14) {
    const s = Math.sin(stridePhase);
    const c = Math.cos(stridePhase);
    const isHike = posture === 'steep_hike';
    const runBlend = isSprinting && !isHike
      ? THREE.MathUtils.clamp((horizSpeed - 1.7) / 3.4, 0, 1)
      : 0;
    const hikeLean = isHike ? 0.24 + THREE.MathUtils.clamp(slopeRad, 0, 0.55) * 0.55 : 0;

    const hipAmp = isHike
      ? 0.62
      : THREE.MathUtils.lerp(0.36 + speedRatio * 0.22, 0.84, runBlend);
    const armAmp = isHike
      ? 0.58
      : THREE.MathUtils.lerp(0.3 + speedRatio * 0.25, 0.96, runBlend);
    const kneeFlexBase = isHike ? 0.34 : THREE.MathUtils.lerp(0.14, 0.36, runBlend);
    const kneeSwingAmp = isHike ? 0.88 : THREE.MathUtils.lerp(0.54, 1.18, runBlend);

    rig.leftHip.rotation.x = THREE.MathUtils.lerp(rig.leftHip.rotation.x, -s * hipAmp - (isHike ? 0.2 : 0), blend);
    rig.rightHip.rotation.x = THREE.MathUtils.lerp(rig.rightHip.rotation.x, s * hipAmp - (isHike ? 0.2 : 0), blend);
    rig.leftKnee.rotation.x = THREE.MathUtils.lerp(
      rig.leftKnee.rotation.x,
      Math.max(0.08, c * kneeSwingAmp + kneeFlexBase),
      blend,
    );
    rig.rightKnee.rotation.x = THREE.MathUtils.lerp(
      rig.rightKnee.rotation.x,
      Math.max(0.08, -c * kneeSwingAmp + kneeFlexBase),
      blend,
    );

    rig.leftShoulder.rotation.x = THREE.MathUtils.lerp(rig.leftShoulder.rotation.x, s * armAmp, blend);
    rig.rightShoulder.rotation.x = THREE.MathUtils.lerp(rig.rightShoulder.rotation.x, -s * armAmp, blend);
    rig.leftShoulder.rotation.z = THREE.MathUtils.lerp(rig.leftShoulder.rotation.z, -0.06, blend);
    rig.rightShoulder.rotation.z = THREE.MathUtils.lerp(rig.rightShoulder.rotation.z, 0.06, blend);

    const elbowTargetL = isHike
      ? -0.95
      : THREE.MathUtils.lerp(-0.28 - speedRatio * 0.28, -1.42 - Math.max(0, s) * 0.32, runBlend);
    const elbowTargetR = isHike
      ? -0.95
      : THREE.MathUtils.lerp(-0.28 - speedRatio * 0.28, -1.42 - Math.max(0, -s) * 0.32, runBlend);
    rig.leftElbow.rotation.x = THREE.MathUtils.lerp(rig.leftElbow.rotation.x, elbowTargetL, blend);
    rig.rightElbow.rotation.x = THREE.MathUtils.lerp(rig.rightElbow.rotation.x, elbowTargetR, blend);

    const strideBob = Math.abs(c) * THREE.MathUtils.lerp(0.025, 0.062, runBlend) - (isHike ? 0.045 : runBlend * 0.03);
    rig.pelvis.position.y = THREE.MathUtils.lerp(rig.pelvis.position.y, 0.86 + strideBob, blend);
    rig.pelvis.rotation.x = THREE.MathUtils.lerp(rig.pelvis.rotation.x, isHike ? 0.08 : 0, blend);

    const targetSpineX = isHike
      ? hikeLean
      : THREE.MathUtils.lerp(0.03 + speedRatio * 0.06, 0.24, runBlend);
    rig.spine.rotation.x = THREE.MathUtils.lerp(rig.spine.rotation.x, targetSpineX, blend);
    rig.spine.rotation.y = THREE.MathUtils.lerp(rig.spine.rotation.y, s * (0.06 + runBlend * 0.09), blend);
    rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, -targetSpineX * 0.72, blend);
  } else {
    // Relaxed breathing idle stance (or catching breath when exhausted)
    const relax = Math.min(1, dt * 8);
    const breath = Math.sin(elapsedSec * (exhausted ? 5.8 : 2.1));
    const tiredHunch = exhausted ? 0.24 + breath * 0.04 : 0;
    rig.leftHip.rotation.x = THREE.MathUtils.lerp(rig.leftHip.rotation.x, exhausted ? -0.1 : 0, relax);
    rig.rightHip.rotation.x = THREE.MathUtils.lerp(rig.rightHip.rotation.x, exhausted ? -0.1 : 0, relax);
    rig.leftKnee.rotation.x = THREE.MathUtils.lerp(rig.leftKnee.rotation.x, exhausted ? 0.2 : 0.06, relax);
    rig.rightKnee.rotation.x = THREE.MathUtils.lerp(rig.rightKnee.rotation.x, exhausted ? 0.2 : 0.06, relax);
    rig.leftShoulder.rotation.x = THREE.MathUtils.lerp(rig.leftShoulder.rotation.x, exhausted ? -0.18 : 0.04, relax);
    rig.rightShoulder.rotation.x = THREE.MathUtils.lerp(rig.rightShoulder.rotation.x, exhausted ? -0.18 : -0.04, relax);
    rig.leftShoulder.rotation.z = THREE.MathUtils.lerp(rig.leftShoulder.rotation.z, -0.05, relax);
    rig.rightShoulder.rotation.z = THREE.MathUtils.lerp(rig.rightShoulder.rotation.z, 0.05, relax);
    rig.leftElbow.rotation.x = THREE.MathUtils.lerp(rig.leftElbow.rotation.x, exhausted ? -0.62 : -0.18, relax);
    rig.rightElbow.rotation.x = THREE.MathUtils.lerp(rig.rightElbow.rotation.x, exhausted ? -0.62 : -0.18, relax);
    rig.pelvis.rotation.x = THREE.MathUtils.lerp(rig.pelvis.rotation.x, 0, relax);
    rig.spine.rotation.x = THREE.MathUtils.lerp(rig.spine.rotation.x, tiredHunch, relax);
    rig.spine.rotation.y = THREE.MathUtils.lerp(rig.spine.rotation.y, 0, relax);
    rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, exhausted ? -0.12 : 0, relax);
    rig.pelvis.position.y = THREE.MathUtils.lerp(rig.pelvis.position.y, exhausted ? 0.82 : 0.86 + breath * 0.006, relax);
  }
}

// ============================================================================
// SCULPTED REALISTIC 3D CAR BUILDER (Extruded Chassis Profile + Steering Wheels)
// ============================================================================
interface StreetVehicle {
  name: string;
  group: THREE.Group;
  bodyPivot: THREE.Group;
  frontSteerPivots: THREE.Group[];
  wheels: THREE.Mesh[];
  driverSilhouette: THREE.Group;
  brakeLightMat: THREE.MeshStandardMaterial;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  speed: number;
  steerAngle: number;
  pitchSpring: number;
  rollSpring: number;
  cruiseDir: number;
}

const VEHICLE_SPECS = [
  { name: 'Comet GT Coupe', color: '#dc2626', trim: '#111827', kind: 'sport' },
  { name: 'Metro Yellow Cab', color: '#eab308', trim: '#0f172a', kind: 'taxi' },
  { name: 'Cobalt Turbo', color: '#2563eb', trim: '#e2e8f0', kind: 'sport' },
  { name: 'Highland SUV', color: '#059669', trim: '#1e293b', kind: 'suv' },
  { name: 'Graphite Interceptor', color: '#334155', trim: '#f97316', kind: 'sedan' },
  { name: 'Pearl Executive', color: '#e2e8f0', trim: '#0f172a', kind: 'sedan' },
] as const;

function createCarBodyGeometry(kind: 'sport' | 'taxi' | 'suv' | 'sedan'): THREE.ExtrudeGeometry {
  // Side profile curve along X = Z_car (-2.05 rear to +2.05 front), Y = height above ground
  const s = new THREE.Shape();
  if (kind === 'suv') {
    s.moveTo(-2.02, 0.34);
    s.lineTo(-2.05, 0.96);
    s.lineTo(-1.82, 1.56);
    s.lineTo(0.45, 1.58);
    s.lineTo(1.05, 1.06);
    s.lineTo(1.98, 0.94);
    s.lineTo(2.06, 0.42);
    s.lineTo(1.92, 0.3);
    s.lineTo(-1.92, 0.3);
    s.closePath();
  } else if (kind === 'sport') {
    s.moveTo(-2.06, 0.28);
    s.lineTo(-2.08, 0.82);
    s.lineTo(-1.45, 0.9);
    s.lineTo(-0.78, 1.24);
    s.lineTo(0.28, 1.25);
    s.lineTo(1.02, 0.86);
    s.lineTo(2.02, 0.72);
    s.lineTo(2.08, 0.3);
    s.lineTo(1.9, 0.24);
    s.lineTo(-1.92, 0.24);
    s.closePath();
  } else {
    // Sedan / Taxi
    s.moveTo(-2.06, 0.3);
    s.lineTo(-2.06, 0.88);
    s.lineTo(-1.55, 0.94);
    s.lineTo(-0.98, 1.38);
    s.lineTo(0.42, 1.38);
    s.lineTo(1.05, 0.94);
    s.lineTo(2.0, 0.82);
    s.lineTo(2.06, 0.34);
    s.lineTo(1.92, 0.26);
    s.lineTo(-1.92, 0.26);
    s.closePath();
  }

  const width = 1.72;
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 3,
    curveSegments: 8,
  });
  // Rotate so X-profile maps to car Z-axis (+Z = front) and extrusion depth centers on X=0
  geo.translate(0, 0, -width * 0.5);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

// ============================================================================
// HUMAN + REALISTIC CARS MANAGER
// ============================================================================
export class HumanAndCarsManager {
  public readonly root = new THREE.Group();
  private readonly rig: ArticulatedHumanRig;
  private readonly vehicles: StreetVehicle[] = [];

  public x = 0;
  public y = 0;
  public z = 1.4;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private yaw = 0;
  private grounded = true;
  private stridePhase = 0;
  private activeVehicleIdx = -1;
  private isSprinting = false;
  private stamina = 100;
  private exhausted = false;
  private staminaRecoveryDelay = 0;
  private sprintRamp = 0;
  private posture: HumanPosture = 'idle';
  private currentSlopeDeg = 0;
  private slopeTiltPitch = 0;
  private lastSlopeNotice = '';
  private lastExhaustNoticeAt = -99;
  private punchTimer = 0;
  private punchHand: 1 | -1 = 1;
  private punchHitDone = false;
  private punchHitCb: ((hx: number, hz: number) => void) | null = null;
  private headlightMatRef: THREE.MeshStandardMaterial | null = null;
  private headlightBeamMatRef: THREE.MeshBasicMaterial | null = null;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(isSoftwareGl: boolean) {
    this.rig = buildArticulatedHumanRig(
      {
        skin: '#eab696',
        jacket: '#c2410c',
        shirt: '#f8fafc',
        pants: '#1e293b',
        shoes: '#0f172a',
        hair: '#1c1917',
        hasSunglasses: true,
      },
      isSoftwareGl,
      this.disposables,
    );
    // Grounded ~1.60m athletic human stature relative to full-size cars & urban trees
    this.rig.root.scale.setScalar(0.92);
    this.root.add(this.rig.root);
    this.buildRealisticCars(isSoftwareGl);
    this.root.visible = false;
  }

  public setNightFactor(night01: number): void {
    const n = Math.max(0, Math.min(1, night01));
    if (this.headlightMatRef) {
      this.headlightMatRef.emissiveIntensity = 0.75 + n * 2.35;
    }
    if (this.headlightBeamMatRef) {
      this.headlightBeamMatRef.opacity = n * 0.24;
    }
  }

  private buildRealisticCars(isSoftwareGl: boolean) {
    const tireMat = new THREE.MeshStandardMaterial({ color: '#0b0f17', roughness: 0.9 });
    const alloyMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.2,
      metalness: 0.9,
    });
    const caliperMat = new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.35 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#0f172a',
      roughness: 0.05,
      metalness: 0.15,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.72,
    });
    const grilleMat = new THREE.MeshStandardMaterial({
      color: '#090d16',
      roughness: 0.65,
      metalness: 0.45,
    });
    const headlightMat = new THREE.MeshStandardMaterial({
      color: '#fef9c3',
      emissive: '#fef08a',
      emissiveIntensity: 0.9,
      roughness: 0.1,
    });
    this.headlightMatRef = headlightMat;
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#fef3c7',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.headlightBeamMatRef = beamMat;
    const beamGeo = new THREE.ConeGeometry(1.15, 5.4, 14, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    this.disposables.push(beamMat, beamGeo);
    const chromeMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.12,
      metalness: 0.95,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 20);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.255, 14);
    rimGeo.rotateZ(Math.PI / 2);
    const spokeGeo = new THREE.BoxGeometry(0.265, 0.36, 0.045);
    const caliperGeo = new THREE.BoxGeometry(0.06, 0.14, 0.1);
    const floorShadowGeo = new THREE.PlaneGeometry(2.35, 4.55);
    floorShadowGeo.rotateX(-Math.PI / 2);

    this.disposables.push(
      tireMat,
      alloyMat,
      caliperMat,
      glassMat,
      grilleMat,
      headlightMat,
      chromeMat,
      shadowMat,
      tireGeo,
      rimGeo,
      spokeGeo,
      caliperGeo,
      floorShadowGeo,
    );

    const bodyGeos: Record<'sport' | 'taxi' | 'suv' | 'sedan', THREE.ExtrudeGeometry> = {
      sport: createCarBodyGeometry('sport'),
      taxi: createCarBodyGeometry('taxi'),
      suv: createCarBodyGeometry('suv'),
      sedan: createCarBodyGeometry('sedan'),
    };
    this.disposables.push(bodyGeos.sport, bodyGeos.taxi, bodyGeos.suv, bodyGeos.sedan);

    const windshieldGeo = new THREE.BoxGeometry(1.52, 0.38, 1.55);
    const grilleGeo = new THREE.BoxGeometry(1.16, 0.24, 0.1);
    const bumperGeo = new THREE.BoxGeometry(1.88, 0.18, 0.2);
    const mirrorGeo = new THREE.BoxGeometry(0.18, 0.1, 0.14);
    const lightGeo = new THREE.BoxGeometry(0.34, 0.12, 0.09);
    const exhaustGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.2, 10);
    exhaustGeo.rotateX(Math.PI / 2);
    const plateGeo = new THREE.BoxGeometry(0.46, 0.13, 0.04);
    const seatGeo = new THREE.BoxGeometry(0.45, 0.55, 0.35);
    const driverHeadGeo = new THREE.SphereGeometry(0.14, 10, 8);
    this.disposables.push(
      windshieldGeo,
      grilleGeo,
      bumperGeo,
      mirrorGeo,
      lightGeo,
      exhaustGeo,
      plateGeo,
      seatGeo,
      driverHeadGeo,
    );

    for (let i = 0; i < VEHICLE_SPECS.length; i++) {
      const spec = VEHICLE_SPECS[i];
      const car = new THREE.Group();
      const bodyPivot = new THREE.Group();

      const bodyMat = new THREE.MeshPhysicalMaterial({
        color: spec.color,
        roughness: 0.18,
        metalness: 0.58,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: spec.trim,
        roughness: 0.52,
        metalness: 0.35,
      });
      const brakeLightMat = new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#b91c1c',
        emissiveIntensity: 0.5,
        roughness: 0.2,
      });
      this.disposables.push(bodyMat, trimMat, brakeLightMat);

      const floorShadow = new THREE.Mesh(floorShadowGeo, shadowMat);
      floorShadow.position.y = 0.02;
      car.add(floorShadow);

      const hull = new THREE.Mesh(bodyGeos[spec.kind], bodyMat);
      hull.castShadow = !isSoftwareGl;
      hull.receiveShadow = !isSoftwareGl;
      bodyPivot.add(hull);

      // Greenhouse tinted windshield & side windows
      const winY = spec.kind === 'suv' ? 1.28 : spec.kind === 'sport' ? 1.04 : 1.13;
      const winZ = spec.kind === 'suv' ? -0.45 : -0.26;
      const glass = new THREE.Mesh(windshieldGeo, glassMat);
      glass.position.set(0, winY, winZ);
      glass.scale.set(1, spec.kind === 'sport' ? 0.78 : 1, spec.kind === 'suv' ? 1.28 : 1);
      bodyPivot.add(glass);

      // Front grille, splitter/bumper, side mirrors, exhausts, headlights & brake bar
      const grille = new THREE.Mesh(grilleGeo, grilleMat);
      grille.position.set(0, 0.52, 2.08);
      const frontBumper = new THREE.Mesh(bumperGeo, trimMat);
      frontBumper.position.set(0, 0.33, 2.04);
      const rearBumper = new THREE.Mesh(bumperGeo, trimMat);
      rearBumper.position.set(0, 0.34, -2.04);

      const mirL = new THREE.Mesh(mirrorGeo, bodyMat);
      mirL.position.set(-0.98, 0.96, 0.55);
      const mirR = new THREE.Mesh(mirrorGeo, bodyMat);
      mirR.position.set(0.98, 0.96, 0.55);

      const hlL = new THREE.Mesh(lightGeo, headlightMat);
      hlL.position.set(-0.64, 0.64, 2.06);
      const hlR = new THREE.Mesh(lightGeo, headlightMat);
      hlR.position.set(0.64, 0.64, 2.06);

      const beamL = new THREE.Mesh(beamGeo, beamMat);
      beamL.position.set(-0.62, 0.48, 4.7);
      const beamR = new THREE.Mesh(beamGeo, beamMat);
      beamR.position.set(0.62, 0.48, 4.7);

      const tlL = new THREE.Mesh(lightGeo, brakeLightMat);
      tlL.position.set(-0.64, 0.7, -2.07);
      const tlR = new THREE.Mesh(lightGeo, brakeLightMat);
      tlR.position.set(0.64, 0.7, -2.07);

      const exL = new THREE.Mesh(exhaustGeo, chromeMat);
      exL.position.set(-0.52, 0.27, -2.08);
      const exR = new THREE.Mesh(exhaustGeo, chromeMat);
      exR.position.set(0.52, 0.27, -2.08);

      const plate = new THREE.Mesh(plateGeo, chromeMat);
      plate.position.set(0, 0.5, -2.11);

      bodyPivot.add(
        grille,
        frontBumper,
        rearBumper,
        mirL,
        mirR,
        hlL,
        hlR,
        beamL,
        beamR,
        tlL,
        tlR,
        exL,
        exR,
        plate,
      );

      if (spec.kind === 'sport') {
        const wingGeo = new THREE.BoxGeometry(1.66, 0.06, 0.28);
        const wing = new THREE.Mesh(wingGeo, trimMat);
        wing.position.set(0, 1.0, -1.84);
        bodyPivot.add(wing);
        this.disposables.push(wingGeo);
      } else if (spec.kind === 'taxi') {
        const cabGeo = new THREE.BoxGeometry(0.52, 0.16, 0.24);
        const cabSign = new THREE.Mesh(cabGeo, headlightMat);
        cabSign.position.set(0, 1.5, -0.15);
        bodyPivot.add(cabSign);
        this.disposables.push(cabGeo);
      }

      // Interior seat + visible driver silhouette when occupied
      const driverSilhouette = new THREE.Group();
      const seat = new THREE.Mesh(seatGeo, grilleMat);
      seat.position.set(-0.36, 0.74, -0.15);
      const dHead = new THREE.Mesh(driverHeadGeo, trimMat);
      dHead.position.set(-0.36, 1.12, -0.05);
      driverSilhouette.add(seat, dHead);
      driverSilhouette.visible = false;
      bodyPivot.add(driverSilhouette);

      car.add(bodyPivot);

      // 4 Realistic wheels (front pair inside steering pivots!)
      const wheels: THREE.Mesh[] = [];
      const frontSteerPivots: THREE.Group[] = [];
      const wheelSpecs: Array<{ x: number; z: number; isFront: boolean }> = [
        { x: -0.92, z: 1.28, isFront: true },
        { x: 0.92, z: 1.28, isFront: true },
        { x: -0.92, z: -1.26, isFront: false },
        { x: 0.92, z: -1.26, isFront: false },
      ];

      for (const ws of wheelSpecs) {
        const steerPivot = new THREE.Group();
        steerPivot.position.set(ws.x, 0.34, ws.z);

        const tire = new THREE.Mesh(tireGeo, tireMat);
        const rim = new THREE.Mesh(rimGeo, alloyMat);
        const spoke1 = new THREE.Mesh(spokeGeo, alloyMat);
        const spoke2 = new THREE.Mesh(spokeGeo, alloyMat);
        spoke2.rotation.x = Math.PI / 2;
        const cal = new THREE.Mesh(caliperGeo, caliperMat);
        cal.position.set(ws.x > 0 ? -0.04 : 0.04, 0, -0.1);
        tire.add(rim, spoke1, spoke2);

        steerPivot.add(tire, cal);
        car.add(steerPivot);
        wheels.push(tire);
        if (ws.isFront) {
          frontSteerPivots.push(steerPivot);
        }
      }

      this.root.add(car);
      this.vehicles.push({
        name: spec.name,
        group: car,
        bodyPivot,
        frontSteerPivots,
        wheels,
        driverSilhouette,
        brakeLightMat,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vz: 0,
        yaw: 0,
        speed: 0,
        steerAngle: 0,
        pitchSpring: 0,
        rollSpring: 0,
        cruiseDir: i % 2 === 0 ? 1 : -1,
      });
    }
  }

  public spawnAround(
    anchorX: number,
    anchorZ: number,
    getTerrainHeight: TerrainHeightSampler,
  ) {
    this.x = anchorX;
    this.z = anchorZ;
    this.y = getTerrainHeight(anchorX, anchorZ);
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.activeVehicleIdx = -1;
    this.stamina = 100;
    this.exhausted = false;
    this.staminaRecoveryDelay = 0;
    this.sprintRamp = 0;
    this.posture = 'idle';
    this.currentSlopeDeg = 0;
    this.slopeTiltPitch = 0;
    this.lastSlopeNotice = '';
    this.rig.root.visible = true;

    const ringOffsets = [
      [4.5, 4.0, 0.2],
      [-6.5, 6.5, -1.1],
      [9.0, -7.0, 1.57],
      [-11.0, -8.5, 0.45],
      [15.0, 11.0, 2.3],
      [-16.0, 12.0, -0.7],
    ];
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      const off = ringOffsets[i % ringOffsets.length];
      v.x = anchorX + off[0];
      v.z = anchorZ + off[1];
      v.y = getTerrainHeight(v.x, v.z);
      v.yaw = off[2];
      v.vx = 0;
      v.vz = 0;
      v.speed = 0;
      v.steerAngle = 0;
      v.driverSilhouette.visible = false;
      v.group.position.set(v.x, v.y, v.z);
      v.group.rotation.set(0, v.yaw, 0);
    }
  }

  public jumpOrHandbrake() {
    if (this.activeVehicleIdx >= 0) {
      const car = this.vehicles[this.activeVehicleIdx];
      // Handbrake drift / hard brake
      car.speed *= 0.65;
      car.yaw += Math.sign(car.steerAngle || 1) * 0.18;
      car.brakeLightMat.emissiveIntensity = 2.2;
      return;
    }
    if (this.grounded && this.stamina >= 6 && this.posture !== 'climb') {
      this.vy = this.sprintRamp > 0.45 ? 5.05 : 4.45;
      this.grounded = false;
      this.stamina = Math.max(0, this.stamina - 8);
      this.staminaRecoveryDelay = 0.55;
      if (this.stamina <= 0) {
        this.exhausted = true;
      }
    }
  }

  public punchFists(onPunchHit?: (hx: number, hz: number) => void): boolean {
    if (this.activeVehicleIdx >= 0 || this.punchTimer > 0.08) return false;
    this.punchHand = this.punchHand === 1 ? -1 : 1;
    this.punchTimer = 0.28;
    this.punchHitDone = false;
    this.punchHitCb = onPunchHit || null;
    // Slight forward step lunge
    this.vx += Math.sin(this.yaw) * 2.2;
    this.vz += Math.cos(this.yaw) * 2.2;
    return true;
  }

  public toggleVehicle(
    getTerrainHeight: TerrainHeightSampler,
    onNotify: (msg: string) => void,
  ) {
    if (this.activeVehicleIdx >= 0) {
      const car = this.vehicles[this.activeVehicleIdx];
      car.driverSilhouette.visible = false;
      this.activeVehicleIdx = -1;
      this.x = car.x - Math.cos(car.yaw) * 1.55;
      this.z = car.z + Math.sin(car.yaw) * 1.55;
      this.y = getTerrainHeight(this.x, this.z);
      this.vx = car.vx * 0.2;
      this.vz = car.vz * 0.2;
      this.rig.root.visible = true;
      onNotify(`Exited ${car.name}`);
      return;
    }

    let bestIdx = -1;
    let bestDist = 4.2;
    for (let i = 0; i < this.vehicles.length; i++) {
      const d = Math.hypot(this.vehicles[i].x - this.x, this.vehicles[i].z - this.z);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      this.activeVehicleIdx = bestIdx;
      this.rig.root.visible = false;
      this.vehicles[bestIdx].driverSilhouette.visible = true;
      onNotify(`Driving ${this.vehicles[bestIdx].name} · Hold Shift turbo · F exit`);
    } else {
      let nearestIdx = 0;
      let nearestD = Infinity;
      for (let i = 0; i < this.vehicles.length; i++) {
        const d = Math.hypot(this.vehicles[i].x - this.x, this.vehicles[i].z - this.z);
        if (d < nearestD) {
          nearestD = d;
          nearestIdx = i;
        }
      }
      const car = this.vehicles[nearestIdx];
      car.x = this.x + 2.4;
      car.z = this.z + 1.2;
      car.y = getTerrainHeight(car.x, car.z);
      car.speed = 0;
      car.driverSilhouette.visible = true;
      this.activeVehicleIdx = nearestIdx;
      this.rig.root.visible = false;
      onNotify(`Entered ${car.name} · Hold Shift turbo · F exit`);
    }
  }

  public getVehicleHazards(): Array<{ x: number; z: number; vx: number; vz: number }> {
    return this.vehicles.map((v) => ({ x: v.x, z: v.z, vx: v.vx, vz: v.vz }));
  }

  public step(
    ctx: ModeUpdateContext,
    forwardInput: number,
    rightInput: number,
    sprintHeld: boolean,
  ): ModeStateSummary {
    const { dt, getTerrainHeight, sampleBuildings, sampleTrees } = ctx;
    this.isSprinting = sprintHeld;

    for (let i = 0; i < this.vehicles.length; i++) {
      const car = this.vehicles[i];
      if (i === this.activeVehicleIdx) {
        const turboMult = sprintHeld ? 1.55 : 1.0;
        const targetAccel = forwardInput * 18.5 * turboMult;
        const maxFwd = sprintHeld ? 36.0 : 26.0;
        const maxRev = -11.0;

        // Braking intensity vs accelerating
        const isBraking =
          (forwardInput < -0.1 && car.speed > 0.6) ||
          (forwardInput > 0.1 && car.speed < -0.6);
        car.brakeLightMat.emissiveIntensity = THREE.MathUtils.lerp(
          car.brakeLightMat.emissiveIntensity,
          isBraking ? 2.4 : 0.45,
          dt * 12,
        );

        car.speed += (isBraking ? targetAccel * 1.65 : targetAccel) * dt;
        car.speed = THREE.MathUtils.clamp(car.speed, maxRev, maxFwd);
        if (Math.abs(forwardInput) < 0.05) {
          car.speed *= Math.exp(-1.7 * dt);
        }

        // Smooth front-wheel steering angle & realistic Ackermann yaw rate
        const targetSteer = -rightInput * 0.48;
        car.steerAngle = THREE.MathUtils.lerp(car.steerAngle, targetSteer, Math.min(1, dt * 11));
        for (const p of car.frontSteerPivots) {
          p.rotation.y = car.steerAngle;
        }

        const speedFactor = THREE.MathUtils.clamp(Math.abs(car.speed) / 6.5, 0, 1);
        const turnDir = car.speed >= -0.05 ? 1 : -1;
        car.yaw += car.steerAngle * 4.4 * speedFactor * turnDir * dt;

        car.vx = Math.sin(car.yaw) * car.speed;
        car.vz = Math.cos(car.yaw) * car.speed;

        const safe = pushOutFromObstacles(
          car.x + car.vx * dt,
          car.y + 0.5,
          car.z + car.vz * dt,
          car.vx,
          car.vz,
          1.18,
          sampleBuildings,
          sampleTrees,
        );
        car.x = safe.x;
        car.z = safe.z;
        car.speed = Math.hypot(safe.vx, safe.vz) * Math.sign(car.speed || 1);

        // Realistic suspension squat / dive & corner body roll
        const targetPitch = -forwardInput * 0.038;
        const targetRoll = -car.steerAngle * speedFactor * 0.11;
        car.pitchSpring = THREE.MathUtils.lerp(car.pitchSpring, targetPitch, Math.min(1, dt * 8));
        car.rollSpring = THREE.MathUtils.lerp(car.rollSpring, targetRoll, Math.min(1, dt * 9));
      } else {
        // City traffic cars cruising around streets
        const distPlayer = Math.hypot(car.x - this.x, car.z - this.z);
        if (distPlayer > 140) {
          const ang = i * 1.15;
          car.x = this.x + Math.cos(ang) * 24;
          car.z = this.z + Math.sin(ang) * 24;
        }
        car.speed = THREE.MathUtils.lerp(car.speed, 4.4, dt * 1.8);
        const gentleTurn = Math.sin(ctx.elapsedSec * 0.35 + i * 2.1) * 0.22 * car.cruiseDir;
        car.steerAngle = THREE.MathUtils.lerp(car.steerAngle, gentleTurn * 0.5, dt * 4);
        for (const p of car.frontSteerPivots) p.rotation.y = car.steerAngle;

        car.yaw += gentleTurn * dt;
        car.vx = Math.sin(car.yaw) * car.speed;
        car.vz = Math.cos(car.yaw) * car.speed;
        const safe = pushOutFromObstacles(
          car.x + car.vx * dt,
          car.y + 0.5,
          car.z + car.vz * dt,
          car.vx,
          car.vz,
          1.22,
          sampleBuildings,
          sampleTrees,
        );
        if (safe.hit) {
          car.yaw += Math.PI * 0.45 * car.cruiseDir;
        }
        car.x = safe.x;
        car.z = safe.z;
        car.pitchSpring *= Math.exp(-6 * dt);
        car.rollSpring *= Math.exp(-6 * dt);
        car.brakeLightMat.emissiveIntensity = 0.45;
      }

      const gy = getTerrainHeight(car.x, car.z);
      car.y = gy;
      const fx = Math.sin(car.yaw) * 1.3;
      const fz = Math.cos(car.yaw) * 1.3;
      const rx = Math.cos(car.yaw) * 0.88;
      const rz = -Math.sin(car.yaw) * 0.88;
      const slopePitch =
        (getTerrainHeight(car.x - fx, car.z - fz) - getTerrainHeight(car.x + fx, car.z + fz)) *
        0.38;
      const slopeRoll =
        (getTerrainHeight(car.x - rx, car.z - rz) - getTerrainHeight(car.x + rx, car.z + rz)) *
        0.44;
      car.group.position.set(car.x, car.y, car.z);
      car.group.rotation.set(slopePitch, car.yaw, slopeRoll);
      car.bodyPivot.rotation.set(car.pitchSpring, 0, car.rollSpring);

      const spin = (car.speed / 0.34) * dt;
      for (const w of car.wheels) {
        w.rotation.x += spin;
      }
    }

    if (this.activeVehicleIdx >= 0) {
      const car = this.vehicles[this.activeVehicleIdx];
      this.x = car.x;
      this.y = car.y + 0.72;
      this.z = car.z;
      this.vx = car.vx;
      this.vz = car.vz;
      this.stamina = Math.min(100, this.stamina + 16 * dt);
      if (this.exhausted && this.stamina >= 25) this.exhausted = false;
      this.posture = 'driving';
      this.currentSlopeDeg = 0;
      return {
        x: this.x,
        y: this.y,
        z: this.z,
        vx: this.vx,
        vz: this.vz,
        speed: Math.abs(car.speed),
        inVehicle: true,
        nearVehicle: false,
        vehicleName: car.name,
        isSprinting: sprintHeld,
        humanStamina: this.stamina,
        humanExhausted: this.exhausted,
        humanSlopeDeg: 0,
        humanPosture: 'driving',
      };
    }

    // Measure local slope steepness & directional uphill grade
    const probeDist = 0.45;
    const hXPos = getTerrainHeight(this.x + probeDist, this.z);
    const hXNeg = getTerrainHeight(this.x - probeDist, this.z);
    const hZPos = getTerrainHeight(this.x, this.z + probeDist);
    const hZNeg = getTerrainHeight(this.x, this.z - probeDist);
    const gradX = (hXPos - hXNeg) / (probeDist * 2);
    const gradZ = (hZPos - hZNeg) / (probeDist * 2);
    const maxTerrainDeg = (Math.atan(Math.hypot(gradX, gradZ)) * 180) / Math.PI;

    const wishMag = Math.hypot(ctx.wishX, ctx.wishZ);
    const hasMove = wishMag > 0.05;
    let moveSlopeDeg = 0;
    let moveSlopeRad = 0;
    if (hasMove) {
      const dirX = ctx.wishX / wishMag;
      const dirZ = ctx.wishZ / wishMag;
      const hFwd = getTerrainHeight(this.x + dirX * probeDist, this.z + dirZ * probeDist);
      const hBack = getTerrainHeight(this.x - dirX * probeDist, this.z - dirZ * probeDist);
      const dirGrade = (hFwd - hBack) / (probeDist * 2);
      moveSlopeRad = Math.atan(dirGrade);
      moveSlopeDeg = (moveSlopeRad * 180) / Math.PI;
    }
    this.currentSlopeDeg = hasMove ? moveSlopeDeg : maxTerrainDeg;

    // Uphill slope tier: Normal -> Steep Hike (12-26 deg) -> All-4s Scramble (26-42 deg) -> Climb (42+ deg)
    const uphillDeg = hasMove ? moveSlopeDeg : 0;
    const wantsAllFours = uphillDeg >= 26 && uphillDeg < 42;
    const wantsClimb = uphillDeg >= 42;
    const wantsSteepHike = uphillDeg >= 12 && uphillDeg < 26;

    // Sprint ramp builds briskly (~0.85s to top speed 5.8 m/s) & requires non-exhausted stamina
    const canSprint = sprintHeld && hasMove && !this.exhausted && uphillDeg < 18 && this.grounded;
    if (canSprint) {
      this.sprintRamp = Math.min(1, this.sprintRamp + dt * 1.15);
    } else {
      const decay = uphillDeg >= 14 ? 1.7 : sprintHeld ? 0.65 : 1.25;
      this.sprintRamp = Math.max(0, this.sprintRamp - dt * decay);
    }

    // Bleed run momentum when cutting sharp corners
    const curSpd = Math.hypot(this.vx, this.vz);
    if (hasMove && curSpd > 0.4) {
      const curYaw = Math.atan2(this.vx, this.vz);
      const wishYaw = Math.atan2(ctx.wishX, ctx.wishZ);
      const turnAmt = Math.abs(wrapAngleDiff(wishYaw, curYaw));
      if (turnAmt > 1.1) {
        this.sprintRamp = Math.max(0, this.sprintRamp - dt * 0.65);
      }
    }

    // Stamina drain & recovery
    let staminaDrainRate = 0;
    if (wantsClimb) {
      staminaDrainRate = 16.0;
    } else if (wantsAllFours) {
      staminaDrainRate = 11.5;
    } else if (wantsSteepHike && hasMove) {
      staminaDrainRate = canSprint ? 13.5 : 4.2;
    } else if (canSprint && this.sprintRamp > 0.08) {
      staminaDrainRate = (11.5 + this.sprintRamp * 4.5) * (1 + Math.max(0, uphillDeg) * 0.035);
    }

    if (staminaDrainRate > 0) {
      this.stamina = Math.max(0, this.stamina - staminaDrainRate * dt);
      this.staminaRecoveryDelay = 0.6;
      if (this.stamina <= 0.1 && !this.exhausted) {
        this.exhausted = true;
        this.sprintRamp = 0;
        if (ctx.elapsedSec - this.lastExhaustNoticeAt > 6) {
          this.lastExhaustNoticeAt = ctx.elapsedSec;
          ctx.onNotify('Out of stamina — catching breath');
        }
      }
    } else {
      if (this.staminaRecoveryDelay > 0) {
        this.staminaRecoveryDelay = Math.max(0, this.staminaRecoveryDelay - dt);
      } else {
        const recovRate = hasMove ? 9.5 : 21.0;
        this.stamina = Math.min(100, this.stamina + recovRate * dt);
        if (this.exhausted && this.stamina >= 25) {
          this.exhausted = false;
        }
      }
    }

    // Responsive Walk (1.95 m/s) -> Sprint (5.8 m/s max) with realistic uphill penalties
    let targetSpeed = 1.95 + (5.8 - 1.95) * Math.pow(this.sprintRamp, 0.72);
    if (wantsClimb) {
      targetSpeed = this.exhausted ? 0.35 : sprintHeld ? 1.15 : 0.85;
    } else if (wantsAllFours) {
      targetSpeed = this.exhausted ? 0.75 : sprintHeld ? 1.62 : 1.25;
    } else if (wantsSteepHike) {
      const t = (uphillDeg - 12) / 14;
      const walkCap = THREE.MathUtils.lerp(1.65, 1.2, t);
      const hikeSprintCap = THREE.MathUtils.lerp(2.9, 1.65, t);
      targetSpeed = Math.min(targetSpeed, canSprint ? hikeSprintCap : walkCap);
    } else if (uphillDeg > 4) {
      targetSpeed *= 1 - ((uphillDeg - 4) / 8) * 0.14;
    } else if (uphillDeg < -24) {
      // Cautious braking descent on very steep downhill slopes
      targetSpeed = Math.min(targetSpeed, 2.45);
    }
    if (this.exhausted && !wantsAllFours && !wantsClimb) {
      targetSpeed = Math.min(targetSpeed, 1.45);
    }

    const activeSprint = canSprint && this.sprintRamp > 0.1;
    const accelRate = hasMove
      ? this.grounded
        ? wantsAllFours || wantsClimb
          ? 7.0
          : activeSprint
            ? 6.8
            : 8.5
        : 3.0
      : this.grounded
        ? 10.5
        : 1.6;

    this.vx = THREE.MathUtils.lerp(this.vx, ctx.wishX * targetSpeed, Math.min(1, dt * accelRate));
    this.vz = THREE.MathUtils.lerp(this.vz, ctx.wishZ * targetSpeed, Math.min(1, dt * accelRate));

    // If exhausted on a >48 deg cliff, lose grip slightly downslope
    if (wantsClimb && this.exhausted && uphillDeg > 48 && hasMove) {
      this.vx = -ctx.wishX * 0.25;
      this.vz = -ctx.wishZ * 0.25;
    }

    this.vy -= 19.6 * dt;

    const safe = pushOutFromObstacles(
      this.x + this.vx * dt,
      this.y + 0.45,
      this.z + this.vz * dt,
      this.vx,
      this.vz,
      0.32,
      sampleBuildings,
      sampleTrees,
    );
    this.x = safe.x;
    this.z = safe.z;
    this.y += this.vy * dt;

    const gy = getTerrainHeight(this.x, this.z);
    if (this.y <= gy || ((wantsAllFours || wantsClimb) && this.y <= gy + 0.35 && this.vy <= 1.2)) {
      this.y = gy;
      this.vy = 0;
      this.grounded = true;
    }

    const horizSpeed = Math.hypot(this.vx, this.vz);
    if (!this.grounded) {
      this.posture = 'airborne';
    } else if (wantsClimb && horizSpeed > 0.08) {
      this.posture = 'climb';
    } else if (wantsAllFours && horizSpeed > 0.08) {
      this.posture = 'all_fours';
    } else if (wantsSteepHike && horizSpeed > 0.12) {
      this.posture = 'steep_hike';
    } else if (horizSpeed > 2.05) {
      this.posture = 'run';
    } else if (horizSpeed > 0.14) {
      this.posture = 'walk';
    } else {
      this.posture = 'idle';
    }

    if (this.posture === 'all_fours' && this.lastSlopeNotice !== 'all_fours') {
      this.lastSlopeNotice = 'all_fours';
      ctx.onNotify('Steep slope — scrambling on all 4s');
    } else if (this.posture === 'climb' && this.lastSlopeNotice !== 'climb') {
      this.lastSlopeNotice = 'climb';
      ctx.onNotify('Cliff face — climbing!');
    } else if (this.posture === 'walk' || this.posture === 'run' || this.posture === 'idle') {
      if (uphillDeg < 18) this.lastSlopeNotice = '';
    }

    let bankRoll = 0;
    if (horizSpeed > 0.12) {
      const targetYaw = Math.atan2(this.vx, this.vz);
      const diff = wrapAngleDiff(targetYaw, this.yaw);
      this.yaw += diff * Math.min(1, dt * 9.5);
      bankRoll =
        this.posture === 'run'
          ? THREE.MathUtils.clamp(-diff * 0.16 * (horizSpeed / 5.5), -0.16, 0.16)
          : 0;
      const cadenceMult =
        this.posture === 'climb'
          ? 5.2
          : this.posture === 'all_fours'
            ? 4.6
            : this.posture === 'steep_hike'
              ? 3.1
              : activeSprint
                ? 2.25
                : 3.1;
      this.stridePhase += dt * cadenceMult * Math.max(0.25, horizSpeed);
    }

    const targetTiltPitch =
      this.posture === 'all_fours'
        ? -THREE.MathUtils.clamp(moveSlopeRad * 0.55, 0, 0.42)
        : this.posture === 'climb'
          ? -THREE.MathUtils.clamp(moveSlopeRad * 0.25, 0, 0.22)
          : 0;
    this.slopeTiltPitch = THREE.MathUtils.lerp(this.slopeTiltPitch, targetTiltPitch, Math.min(1, dt * 9));

    animateHumanLimbs(
      this.rig,
      horizSpeed,
      this.stridePhase,
      this.grounded,
      this.vy,
      activeSprint,
      dt,
      this.posture,
      moveSlopeRad,
      this.exhausted,
      ctx.elapsedSec,
    );

    // Punch combo pose overlay when throwing left/right fists
    if (this.punchTimer > 0) {
      this.punchTimer = Math.max(0, this.punchTimer - dt);
      const pProgress = 1 - this.punchTimer / 0.28;
      const thrust = Math.sin(Math.min(1, pProgress) * Math.PI);
      if (!this.punchHitDone && pProgress >= 0.28) {
        this.punchHitDone = true;
        const hitX = this.x + Math.sin(this.yaw) * 1.15;
        const hitZ = this.z + Math.cos(this.yaw) * 1.15;
        this.punchHitCb?.(hitX, hitZ);
      }
      if (this.punchHand === 1) {
        this.rig.rightShoulder.rotation.x = -1.62 * thrust;
        this.rig.rightElbow.rotation.x = -0.15;
        this.rig.leftShoulder.rotation.x = -0.55;
        this.rig.leftElbow.rotation.x = -1.45;
        this.rig.spine.rotation.y = -0.42 * thrust;
      } else {
        this.rig.leftShoulder.rotation.x = -1.62 * thrust;
        this.rig.leftElbow.rotation.x = -0.15;
        this.rig.rightShoulder.rotation.x = -0.55;
        this.rig.rightElbow.rotation.x = -1.45;
        this.rig.spine.rotation.y = 0.42 * thrust;
      }
    }

    this.rig.root.position.set(this.x, this.y, this.z);
    this.rig.root.rotation.order = 'YXZ';
    this.rig.root.rotation.set(this.slopeTiltPitch, this.yaw, bankRoll);
    this.rig.shadowDisc.position.y = Math.max(0.05, gy - this.y + 0.05);
    this.rig.shadowDisc.scale.setScalar(Math.max(0.45, 1 - Math.max(0, this.y - gy) * 0.14));

    let nearCarName: string | undefined;
    let bestCarDist = 4.2;
    for (const v of this.vehicles) {
      const d = Math.hypot(v.x - this.x, v.z - this.z);
      if (d < bestCarDist) {
        bestCarDist = d;
        nearCarName = v.name;
      }
    }

    return {
      x: this.x,
      y: this.y + 0.85,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      speed: horizSpeed,
      inVehicle: false,
      nearVehicle: Boolean(nearCarName),
      vehicleName: nearCarName,
      isSprinting: activeSprint,
      humanStamina: this.stamina,
      humanExhausted: this.exhausted,
      humanSlopeDeg: this.currentSlopeDeg,
      humanPosture: this.posture,
    };
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
  }
}

// ============================================================================
// AUTONOMOUS CITY NPC PEDESTRIANS (Combat, Knockback, Grab & Mario Capture)
// ============================================================================
interface CityNpc {
  rig: ArticulatedHumanRig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  baseSpeed: number;
  stridePhase: number;
  wanderTimer: number;
  targetYaw: number;
  startleTimer: number;
  hp: number;
  maxHp: number;
  hurtTimer: number;
  koTimer: number;
  captured: boolean;
  grabbedByPlayer: boolean;
  grounded: boolean;
}

const NPC_PALETTES: HumanPalette[] = [
  { skin: '#f1c29b', jacket: '#2563eb', shirt: '#ffffff', pants: '#1e293b', shoes: '#0f172a', hair: '#271a12' },
  { skin: '#d89b6f', jacket: '#0d9488', shirt: '#f8fafc', pants: '#334155', shoes: '#18181b', hair: '#09090b' },
  { skin: '#8d5524', jacket: '#db2777', shirt: '#fef2f2', pants: '#0f172a', shoes: '#f8fafc', hair: '#111827' },
  { skin: '#f5cfa8', jacket: '#4f46e5', shirt: '#f1f5f9', pants: '#475569', shoes: '#1c1917', hair: '#92400e' },
  { skin: '#c68642', jacket: '#d97706', shirt: '#fffbeb', pants: '#1e293b', shoes: '#0f172a', hair: '#18181b' },
  { skin: '#eac096', jacket: '#16a34a', shirt: '#ffffff', pants: '#1f2937', shoes: '#111827', hair: '#78350f' },
];

export class CityNpcManager {
  public readonly root = new THREE.Group();
  public readonly npcs: CityNpc[] = [];
  public totalKnockouts = 0;

  private readonly captureHatGroup = new THREE.Group();
  private capturedIdx = -1;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(isSoftwareGl: boolean, count = 18) {
    for (let i = 0; i < count; i++) {
      const pal = NPC_PALETTES[i % NPC_PALETTES.length];
      const rig = buildArticulatedHumanRig(pal, isSoftwareGl && i > 8, this.disposables);
      const scaleVar = 0.86 + (i % 5) * 0.03;
      rig.root.scale.setScalar(scaleVar);
      this.root.add(rig.root);
      this.npcs.push({
        rig,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: (i * 1.7) % (Math.PI * 2),
        baseSpeed: 1.55 + (i % 4) * 0.32,
        stridePhase: i * 1.1,
        wanderTimer: 2 + (i % 5),
        targetYaw: (i * 1.7) % (Math.PI * 2),
        startleTimer: 0,
        hp: 3,
        maxHp: 3,
        hurtTimer: 0,
        koTimer: 0,
        captured: false,
        grabbedByPlayer: false,
        grounded: true,
      });
    }

    // Shared Mario Cappy Capture Hat + Mustache overlay (mounted on captured NPC head)
    const capRedMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.42 });
    const whiteMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const eyeBlackMat = new THREE.MeshBasicMaterial({ color: '#09090b' });
    const crownGeo = new THREE.SphereGeometry(0.148, 14, 10);
    crownGeo.scale(1.06, 0.72, 1.12);
    const brimGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.025, 14, 1, false, -0.7, Math.PI * 0.9);
    const badgeGeo = new THREE.CircleGeometry(0.048, 12);
    const eyeGeo = new THREE.SphereGeometry(0.024, 8, 6);
    const pupGeo = new THREE.SphereGeometry(0.013, 6, 6);
    const stacheGeo = new THREE.CapsuleGeometry(0.02, 0.08, 4, 8);
    stacheGeo.rotateZ(Math.PI / 2);

    const crown = new THREE.Mesh(crownGeo, capRedMat);
    crown.position.set(0, 0.25, 0);
    const brim = new THREE.Mesh(brimGeo, capRedMat);
    brim.position.set(0, 0.205, 0.055);
    brim.rotation.y = Math.PI * 0.25;
    const badge = new THREE.Mesh(badgeGeo, whiteMat);
    badge.position.set(0, 0.26, 0.162);
    const cEyeL = new THREE.Mesh(eyeGeo, whiteMat);
    cEyeL.position.set(-0.06, 0.23, 0.145);
    const cEyeR = new THREE.Mesh(eyeGeo, whiteMat);
    cEyeR.position.set(0.06, 0.23, 0.145);
    const cPupL = new THREE.Mesh(pupGeo, eyeBlackMat);
    cPupL.position.z = 0.018;
    cEyeL.add(cPupL);
    const cPupR = new THREE.Mesh(pupGeo, eyeBlackMat);
    cPupR.position.z = 0.018;
    cEyeR.add(cPupR);
    const stache = new THREE.Mesh(stacheGeo, eyeBlackMat);
    stache.position.set(0, 0.135, 0.128);

    this.captureHatGroup.add(crown, brim, badge, cEyeL, cEyeR, stache);
    this.captureHatGroup.visible = false;
    this.disposables.push(
      capRedMat,
      whiteMat,
      eyeBlackMat,
      crownGeo,
      brimGeo,
      badgeGeo,
      eyeGeo,
      pupGeo,
      stacheGeo,
    );
  }

  public scatterAround(
    centerX: number,
    centerZ: number,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
    sampleTrees: TreeConstraintSampler,
  ) {
    this.releaseCapture();
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const angle = (i / this.npcs.length) * Math.PI * 2 + (i % 3) * 0.35;
      const dist = 5.5 + (i % 6) * 6.5;
      let px = centerX + Math.cos(angle) * dist;
      let pz = centerZ + Math.sin(angle) * dist;
      const py = getTerrainHeight(px, pz);
      const safe = pushOutFromObstacles(px, py + 0.4, pz, 0, 0, 0.5, sampleBuildings, sampleTrees);
      px = safe.x;
      pz = safe.z;
      npc.x = px;
      npc.z = pz;
      npc.y = getTerrainHeight(px, pz);
      npc.vy = 0;
      npc.grounded = true;
      npc.yaw = (angle + Math.PI * 0.5) % (Math.PI * 2);
      npc.targetYaw = npc.yaw;
      npc.startleTimer = 0;
      npc.hp = npc.maxHp;
      npc.hurtTimer = 0;
      npc.koTimer = 0;
      npc.captured = false;
      npc.grabbedByPlayer = false;
      npc.rig.root.position.set(npc.x, npc.y, npc.z);
      npc.rig.root.rotation.set(0, npc.yaw, 0);
    }
  }

  public startleNear(sx: number, sz: number, radius = 9.0) {
    for (const npc of this.npcs) {
      if (npc.captured || npc.grabbedByPlayer || npc.koTimer > 0) continue;
      const dx = npc.x - sx;
      const dz = npc.z - sz;
      const d = Math.hypot(dx, dz);
      if (d < radius) {
        npc.startleTimer = 2.6;
        npc.targetYaw = Math.atan2(dx, dz);
      }
    }
  }

  public damageNear(
    hx: number,
    hz: number,
    radius: number,
    damage: number,
    srcX: number,
    srcZ: number,
  ): { hits: number; knockouts: number } {
    let hits = 0;
    let knockouts = 0;
    for (const npc of this.npcs) {
      if (npc.captured || npc.grabbedByPlayer || npc.koTimer > 0 || npc.hurtTimer > 0.05) {
        continue;
      }
      const d = Math.hypot(npc.x - hx, npc.z - hz);
      if (d <= radius) {
        hits++;
        npc.hp = Math.max(0, npc.hp - damage);
        npc.hurtTimer = 0.28;
        npc.startleTimer = 3.2;

        let dx = npc.x - srcX;
        let dz = npc.z - srcZ;
        const dLen = Math.hypot(dx, dz);
        if (dLen > 0.01) {
          dx /= dLen;
          dz /= dLen;
        } else {
          dx = Math.sin(npc.yaw);
          dz = Math.cos(npc.yaw);
        }

        const knockForce = npc.hp <= 0 ? 11.5 : 7.2;
        npc.vx = dx * knockForce;
        npc.vz = dz * knockForce;
        npc.vy = npc.hp <= 0 ? 7.2 : 4.4;
        npc.grounded = false;
        npc.targetYaw = Math.atan2(dx, dz);

        if (npc.hp <= 0) {
          npc.koTimer = 3.6;
          knockouts++;
          this.totalKnockouts++;
        }
      }
    }
    return { hits, knockouts };
  }

  public findGrabCandidate(px: number, pz: number, radius = 1.65): number {
    let bestIdx = -1;
    let bestD = radius;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.captured || npc.grabbedByPlayer || npc.koTimer > 0) continue;
      const d = Math.hypot(npc.x - px, npc.z - pz);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      this.npcs[bestIdx].grabbedByPlayer = true;
    }
    return bestIdx;
  }

  public positionGrabbedNpc(idx: number, x: number, y: number, z: number, yaw: number) {
    const npc = this.npcs[idx];
    if (!npc) return;
    npc.x = x;
    npc.y = y;
    npc.z = z;
    npc.yaw = yaw;
    npc.rig.root.position.set(x, y, z);
    npc.rig.root.rotation.set(0, yaw, Math.PI * 0.45);
  }

  public throwGrabbedNpc(idx: number, vx: number, vy: number, vz: number) {
    const npc = this.npcs[idx];
    if (!npc) return;
    npc.grabbedByPlayer = false;
    npc.vx = vx;
    npc.vy = vy;
    npc.vz = vz;
    npc.grounded = false;
    npc.hp = 0;
    npc.hurtTimer = 0.4;
    npc.koTimer = 3.8;
    this.totalKnockouts++;
  }

  public captureNear(
    cx: number,
    cz: number,
    radius = 1.45,
  ): { idx: number; x: number; y: number; z: number; yaw: number } | null {
    if (this.capturedIdx >= 0) return null;
    let bestIdx = -1;
    let bestD = radius;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.koTimer > 0 || npc.grabbedByPlayer) continue;
      const d = Math.hypot(npc.x - cx, npc.z - cz);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return null;
    const npc = this.npcs[bestIdx];
    npc.captured = true;
    this.capturedIdx = bestIdx;
    this.captureHatGroup.visible = true;
    npc.rig.headGroup.add(this.captureHatGroup);
    return {
      idx: bestIdx,
      x: npc.x,
      y: npc.y,
      z: npc.z,
      yaw: npc.yaw,
    };
  }

  public driveCapturedNpc(
    idx: number,
    ctx: ModeUpdateContext,
    jumpTriggered: boolean,
    sprintHeld: boolean,
  ): { x: number; y: number; z: number; vx: number; vz: number; yaw: number; speed: number } | null {
    const npc = this.npcs[idx];
    if (!npc || !npc.captured) return null;
    const { dt, getTerrainHeight, sampleBuildings, sampleTrees } = ctx;
    const targetSpeed = sprintHeld ? 10.2 : 6.6;
    npc.vx = THREE.MathUtils.lerp(npc.vx, ctx.wishX * targetSpeed, Math.min(1, dt * 11));
    npc.vz = THREE.MathUtils.lerp(npc.vz, ctx.wishZ * targetSpeed, Math.min(1, dt * 11));

    if (jumpTriggered && npc.grounded) {
      npc.vy = 9.4;
      npc.grounded = false;
    }
    npc.vy -= 23.0 * dt;

    const safe = pushOutFromObstacles(
      npc.x + npc.vx * dt,
      npc.y + 0.45,
      npc.z + npc.vz * dt,
      npc.vx,
      npc.vz,
      0.34,
      sampleBuildings,
      sampleTrees,
    );
    npc.x = safe.x;
    npc.z = safe.z;
    npc.y += npc.vy * dt;

    const gy = getTerrainHeight(npc.x, npc.z);
    if (npc.y <= gy) {
      npc.y = gy;
      npc.vy = 0;
      npc.grounded = true;
    }

    const spd = Math.hypot(npc.vx, npc.vz);
    if (spd > 0.25) {
      const targetYaw = Math.atan2(npc.vx, npc.vz);
      npc.yaw += wrapAngleDiff(targetYaw, npc.yaw) * Math.min(1, dt * 13);
      npc.stridePhase += dt * spd * 2.5;
    }

    animateHumanLimbs(
      npc.rig,
      spd,
      npc.stridePhase,
      npc.grounded,
      npc.vy,
      sprintHeld,
      dt,
      sprintHeld && spd > 4 ? 'run' : spd > 0.2 ? 'walk' : 'idle',
      0,
      false,
      ctx.elapsedSec,
    );
    npc.rig.root.position.set(npc.x, npc.y, npc.z);
    npc.rig.root.rotation.set(0, npc.yaw, 0);
    npc.rig.shadowDisc.position.y = Math.max(0.05, gy - npc.y + 0.05);

    return {
      x: npc.x,
      y: npc.y,
      z: npc.z,
      vx: npc.vx,
      vz: npc.vz,
      yaw: npc.yaw,
      speed: spd,
    };
  }

  public releaseCapture(): { x: number; y: number; z: number; yaw: number } | null {
    if (this.capturedIdx < 0) return null;
    const npc = this.npcs[this.capturedIdx];
    this.captureHatGroup.visible = false;
    this.captureHatGroup.parent?.remove(this.captureHatGroup);
    this.capturedIdx = -1;
    if (!npc) return null;
    npc.captured = false;
    npc.startleTimer = 1.2;
    return { x: npc.x, y: npc.y, z: npc.z, yaw: npc.yaw };
  }

  public step(
    dt: number,
    anchorX: number,
    anchorZ: number,
    getTerrainHeight: TerrainHeightSampler,
    sampleBuildings: BuildingConstraintSampler,
    sampleTrees: TreeConstraintSampler,
    carHazards: Array<{ x: number; z: number; vx: number; vz: number }>,
  ) {
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.captured || npc.grabbedByPlayer) continue;

      if (npc.hurtTimer > 0) npc.hurtTimer = Math.max(0, npc.hurtTimer - dt);

      // Knocked-out / tumbling airborne or flat recovery
      if (npc.koTimer > 0 || !npc.grounded) {
        if (npc.koTimer > 0) {
          npc.koTimer = Math.max(0, npc.koTimer - dt);
          if (npc.koTimer === 0) {
            npc.hp = npc.maxHp;
            npc.rig.root.rotation.x = 0;
            npc.rig.root.rotation.z = 0;
          }
        }
        npc.vy -= 21.0 * dt;
        const safeKo = pushOutFromObstacles(
          npc.x + npc.vx * dt,
          npc.y + 0.4,
          npc.z + npc.vz * dt,
          npc.vx,
          npc.vz,
          0.35,
          sampleBuildings,
          sampleTrees,
        );
        npc.x = safeKo.x;
        npc.z = safeKo.z;
        npc.y += npc.vy * dt;
        const gyKo = getTerrainHeight(npc.x, npc.z);
        if (npc.y <= gyKo) {
          npc.y = gyKo;
          npc.vy = 0;
          npc.grounded = true;
          npc.vx *= Math.exp(-9 * dt);
          npc.vz *= Math.exp(-9 * dt);
        }
        npc.rig.root.position.set(npc.x, npc.y + (npc.koTimer > 0 && npc.grounded ? 0.18 : 0), npc.z);
        npc.rig.root.rotation.set(npc.koTimer > 0 ? -Math.PI * 0.48 : 0, npc.yaw, 0);
        if (npc.koTimer > 0) continue;
      }

      // Keep pedestrian crowd clustered seamlessly within ~55m of active player
      const distAnchor = Math.hypot(npc.x - anchorX, npc.z - anchorZ);
      if (distAnchor > 62) {
        const ang = i * 2.3999 + anchorX * 0.1;
        npc.x = anchorX + Math.cos(ang) * 34;
        npc.z = anchorZ + Math.sin(ang) * 34;
        npc.y = getTerrainHeight(npc.x, npc.z);
      }

      npc.wanderTimer -= dt;
      if (npc.wanderTimer <= 0) {
        npc.wanderTimer = 2.5 + ((i * 1.37) % 4.0);
        const turnStep = i % 2 === 0 ? Math.PI * 0.5 : (Math.random() - 0.5) * 1.6;
        npc.targetYaw = npc.yaw + turnStep;
      }

      let dodgeX = 0;
      let dodgeZ = 0;
      for (const h of carHazards) {
        const dx = npc.x - h.x;
        const dz = npc.z - h.z;
        const d = Math.hypot(dx, dz);
        if (d < 4.5 && d > 0.01) {
          const flee = (4.5 - d) * 1.4;
          dodgeX += (dx / d) * flee;
          dodgeZ += (dz / d) * flee;
          if (Math.hypot(h.vx, h.vz) > 4.0) {
            npc.startleTimer = Math.max(npc.startleTimer, 1.5);
          }
        }
      }

      if (npc.startleTimer > 0) {
        npc.startleTimer = Math.max(0, npc.startleTimer - dt);
      }
      const isFleeing = npc.startleTimer > 0;
      const moveSpeed = isFleeing ? 4.4 : npc.baseSpeed;

      const diff = wrapAngleDiff(npc.targetYaw, npc.yaw);
      npc.yaw += diff * Math.min(1, dt * 4.5);

      const desVx = Math.sin(npc.yaw) * moveSpeed + dodgeX;
      const desVz = Math.cos(npc.yaw) * moveSpeed + dodgeZ;
      npc.vx = THREE.MathUtils.lerp(npc.vx, desVx, Math.min(1, dt * 6));
      npc.vz = THREE.MathUtils.lerp(npc.vz, desVz, Math.min(1, dt * 6));

      const safe = pushOutFromObstacles(
        npc.x + npc.vx * dt,
        npc.y + 0.4,
        npc.z + npc.vz * dt,
        npc.vx,
        npc.vz,
        0.35,
        sampleBuildings,
        sampleTrees,
      );
      if (safe.hit) {
        npc.targetYaw += Math.PI * 0.65;
      }
      npc.x = safe.x;
      npc.z = safe.z;
      npc.y = getTerrainHeight(npc.x, npc.z);

      const spd = Math.hypot(npc.vx, npc.vz);
      npc.stridePhase += dt * spd * 2.3;
      animateHumanLimbs(npc.rig, spd, npc.stridePhase, true, 0, isFleeing, dt);
      npc.rig.root.position.set(npc.x, npc.y, npc.z);
      npc.rig.root.rotation.set(0, Math.atan2(npc.vx, npc.vz), 0);
    }
  }

  public dispose() {
    this.releaseCapture();
    for (const d of this.disposables) d.dispose();
  }
}
