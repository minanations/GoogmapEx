import * as THREE from 'three';
import type { TerrainHeightSampler } from './sphFluid';
import type { ModeStateSummary, ModeUpdateContext } from './characterModes';

type CartoonPhase = 'normal' | 'windup' | 'peelout' | 'coyote_air' | 'cliff_panic' | 'squash';

const _cartoonDummy = new THREE.Object3D();
const _cartoonTargetScale = new THREE.Vector3(1, 1, 1);

/**
 * 3-band hard cel-shading ramp for genuine 2D hand-drawn cartoon look.
 */
export function createToonGradientMap(): THREE.DataTexture {
  const data = new Uint8Array([
    82, 82, 88, 255,
    172, 172, 178, 255,
    245, 245, 250, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Adds a crisp 2D comic ink silhouette shell (BackSide extruded mesh) around any mesh.
 */
function addInkOutline(
  mesh: THREE.Mesh,
  outlineMat: THREE.Material,
  scaleX = 1.07,
  scaleY = scaleX,
  scaleZ = scaleX,
): void {
  const outline = new THREE.Mesh(mesh.geometry, outlineMat);
  outline.scale.set(scaleX, scaleY, scaleZ);
  outline.castShadow = false;
  outline.receiveShadow = false;
  mesh.add(outline);
}

/**
 * Parametric Looney-Tunes Figure-8 (lemniscate) 3D curve for blurred cartoon running legs.
 */
class FigureEightWheelCurve extends THREE.Curve<THREE.Vector3> {
  private readonly radiusZ: number;
  private readonly radiusY: number;

  constructor(radiusZ = 0.34, radiusY = 0.25) {
    super();
    this.radiusZ = radiusZ;
    this.radiusY = radiusY;
  }

  public getPoint(t: number, optionalTarget = new THREE.Vector3()): THREE.Vector3 {
    const a = t * Math.PI * 2;
    const z = Math.sin(a) * this.radiusZ;
    const y = Math.sin(a * 2) * this.radiusY;
    const x = Math.cos(a) * 0.035;
    return optionalTarget.set(x, y, z);
  }
}

export interface ToonDashRig {
  root: THREE.Group;
  headGroup: THREE.Group;
  torsoGroup: THREE.Group;
  leftEyeMesh: THREE.Mesh;
  rightEyeMesh: THREE.Mesh;
  leftPupil: THREE.Mesh;
  rightPupil: THREE.Mesh;
  leftEarPivot: THREE.Group;
  rightEarPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  leftElbowPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  rightElbowPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  leftKneePivot: THREE.Group;
  rightLegPivot: THREE.Group;
  rightKneePivot: THREE.Group;
  spinWheelGroup: THREE.Group;
  spinSpeedRings: THREE.Mesh[];
  malletPivot: THREE.Group;
  sweatDrop: THREE.Mesh;
}

/**
 * Builds the 2D-cel-shaded, ink-outlined, articulated rubber-hose Toon Dash rig.
 * Reused in both live gameplay and the Dark-Room 3D Character Ring Selector.
 */
export function buildToonDashRig(
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
): ToonDashRig {
  const gradientMap = createToonGradientMap();
  const inkOutlineMat = new THREE.MeshBasicMaterial({
    color: '#07090e',
    side: THREE.BackSide,
  });

  const redMat = new THREE.MeshToonMaterial({ color: '#ef4444', gradientMap });
  const blueMat = new THREE.MeshToonMaterial({ color: '#2563eb', gradientMap });
  const gloveMat = new THREE.MeshToonMaterial({ color: '#ffffff', gradientMap });
  const skinMat = new THREE.MeshToonMaterial({ color: '#fde68a', gradientMap });
  const furMat = new THREE.MeshToonMaterial({ color: '#1e1f26', gradientMap });
  const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const pupilMat = new THREE.MeshBasicMaterial({ color: '#07090e' });
  const goldMat = new THREE.MeshToonMaterial({
    color: '#facc15',
    emissive: '#ca8a04',
    emissiveIntensity: 0.25,
    gradientMap,
  });
  const malletHeadMat = new THREE.MeshToonMaterial({ color: '#dc2626', gradientMap });
  const woodMat = new THREE.MeshToonMaterial({ color: '#b45309', gradientMap });
  const wheelBlurMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
  });
  const shoeBlurMat = new THREE.MeshBasicMaterial({
    color: '#ef4444',
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const speedStreakMat = new THREE.MeshBasicMaterial({
    color: '#fde047',
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
  });
  const sweatMat = new THREE.MeshBasicMaterial({ color: '#38bdf8' });

  const root = new THREE.Group();
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.72, 0);

  // Sculpted cartoon pear-shaped torso + shorts + bold golden overalls buttons
  const torsoGeo = new THREE.CapsuleGeometry(0.22, 0.28, 6, 14);
  const torsoMesh = new THREE.Mesh(torsoGeo, blueMat);
  torsoMesh.castShadow = !isSoftwareGl;
  addInkOutline(torsoMesh, inkOutlineMat, 1.07, 1.05, 1.07);

  const bellyGeo = new THREE.SphereGeometry(0.19, 12, 10);
  bellyGeo.scale(1.06, 0.92, 0.88);
  const belly = new THREE.Mesh(bellyGeo, blueMat);
  belly.position.set(0, -0.05, 0.07);
  addInkOutline(belly, inkOutlineMat, 1.07, 1.07, 1.07);

  const collarGeo = new THREE.TorusGeometry(0.14, 0.036, 8, 18);
  collarGeo.rotateX(Math.PI / 2);
  const collar = new THREE.Mesh(collarGeo, gloveMat);
  collar.position.set(0, 0.24, 0.01);
  addInkOutline(collar, inkOutlineMat, 1.08, 1.08, 1.15);

  const btnGeo = new THREE.SphereGeometry(0.044, 10, 8);
  btnGeo.scale(1, 1, 0.55);
  const btnL = new THREE.Mesh(btnGeo, goldMat);
  btnL.position.set(-0.088, 0.03, 0.22);
  addInkOutline(btnL, inkOutlineMat, 1.12);
  const btnR = new THREE.Mesh(btnGeo, goldMat);
  btnR.position.set(0.088, 0.03, 0.22);
  addInkOutline(btnR, inkOutlineMat, 1.12);

  // Cute wagging cartoon tail
  const tailGeo = new THREE.CapsuleGeometry(0.025, 0.24, 4, 8);
  const tail = new THREE.Mesh(tailGeo, furMat);
  tail.position.set(0, -0.1, -0.24);
  tail.rotation.x = -0.9;
  addInkOutline(tail, inkOutlineMat, 1.16, 1.05, 1.16);

  torsoGroup.add(torsoMesh, belly, collar, btnL, btnR, tail);
  root.add(torsoGroup);

  // Expressive oversized 2D cartoon head + pie-cut eyes + muzzle + smile + floppy ears
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.21, 0);

  const headGeo = new THREE.SphereGeometry(0.285, 16, 14);
  const head = new THREE.Mesh(headGeo, furMat);
  head.castShadow = !isSoftwareGl;
  addInkOutline(head, inkOutlineMat, 1.06);

  const faceGeo = new THREE.SphereGeometry(0.225, 14, 12);
  faceGeo.scale(1.12, 0.9, 0.68);
  const face = new THREE.Mesh(faceGeo, skinMat);
  face.position.set(0, -0.055, 0.14);
  addInkOutline(face, inkOutlineMat, 1.05);

  const cheekGeo = new THREE.SphereGeometry(0.11, 10, 8);
  cheekGeo.scale(1.15, 0.8, 0.72);
  const cheekL = new THREE.Mesh(cheekGeo, skinMat);
  cheekL.position.set(-0.125, -0.11, 0.18);
  const cheekR = new THREE.Mesh(cheekGeo, skinMat);
  cheekR.position.set(0.125, -0.11, 0.18);

  // Tall flat-front 2D comic eyes + bold brows + pie-cut highlight pupils
  const eyeGeo = new THREE.SphereGeometry(0.088, 12, 10);
  eyeGeo.scale(0.84, 1.38, 0.42);
  const leftEyeMesh = new THREE.Mesh(eyeGeo, eyeWhiteMat);
  leftEyeMesh.position.set(-0.082, 0.068, 0.255);
  addInkOutline(leftEyeMesh, inkOutlineMat, 1.08, 1.06, 1.18);

  const rightEyeMesh = new THREE.Mesh(eyeGeo, eyeWhiteMat);
  rightEyeMesh.position.set(0.082, 0.068, 0.255);
  addInkOutline(rightEyeMesh, inkOutlineMat, 1.08, 1.06, 1.18);

  const pupGeo = new THREE.SphereGeometry(0.04, 10, 8);
  pupGeo.scale(0.82, 1.25, 0.5);
  const leftPupil = new THREE.Mesh(pupGeo, pupilMat);
  leftPupil.position.set(0.01, -0.01, 0.038);
  leftEyeMesh.add(leftPupil);

  const rightPupil = new THREE.Mesh(pupGeo, pupilMat);
  rightPupil.position.set(-0.01, -0.01, 0.038);
  rightEyeMesh.add(rightPupil);

  const shineGeo = new THREE.SphereGeometry(0.014, 6, 6);
  const shineL = new THREE.Mesh(shineGeo, eyeWhiteMat);
  shineL.position.set(0.012, 0.018, 0.018);
  leftPupil.add(shineL);
  const shineR = new THREE.Mesh(shineGeo, eyeWhiteMat);
  shineR.position.set(0.012, 0.018, 0.018);
  rightPupil.add(shineR);

  const noseGeo = new THREE.SphereGeometry(0.07, 10, 8);
  noseGeo.scale(1.18, 0.85, 1.22);
  const nose = new THREE.Mesh(noseGeo, furMat);
  nose.position.set(0, -0.038, 0.315);
  addInkOutline(nose, inkOutlineMat, 1.1);

  const smileGeo = new THREE.TorusGeometry(0.095, 0.016, 6, 14, Math.PI * 0.78);
  const smile = new THREE.Mesh(smileGeo, pupilMat);
  smile.position.set(0, -0.105, 0.265);
  smile.rotation.z = Math.PI * 1.11;

  const earGeo = new THREE.SphereGeometry(0.145, 12, 10);
  earGeo.scale(0.84, 1.32, 0.28);
  const leftEarPivot = new THREE.Group();
  leftEarPivot.position.set(-0.21, 0.24, -0.01);
  const earL = new THREE.Mesh(earGeo, furMat);
  earL.position.set(-0.075, 0.095, 0);
  addInkOutline(earL, inkOutlineMat, 1.07, 1.06, 1.15);
  leftEarPivot.add(earL);

  const rightEarPivot = new THREE.Group();
  rightEarPivot.position.set(0.21, 0.24, -0.01);
  const earR = new THREE.Mesh(earGeo, furMat);
  earR.position.set(0.075, 0.095, 0);
  addInkOutline(earR, inkOutlineMat, 1.07, 1.06, 1.15);
  rightEarPivot.add(earR);

  const sweatGeo = new THREE.ConeGeometry(0.055, 0.16, 8);
  const sweatDrop = new THREE.Mesh(sweatGeo, sweatMat);
  sweatDrop.position.set(0.29, 0.28, 0.1);
  addInkOutline(sweatDrop, inkOutlineMat, 1.14);
  sweatDrop.visible = false;

  headGroup.add(
    head,
    face,
    cheekL,
    cheekR,
    leftEyeMesh,
    rightEyeMesh,
    nose,
    smile,
    leftEarPivot,
    rightEarPivot,
    sweatDrop,
  );
  root.add(headGroup);

  // Articulated 2-segment Rubber-Hose Arms (Shoulder -> Upper Arm -> Elbow -> Forearm -> Giant White Glove)
  const upperArmGeo = new THREE.CapsuleGeometry(0.042, 0.16, 4, 10);
  const forearmGeo = new THREE.CapsuleGeometry(0.04, 0.15, 4, 10);
  const cuffGeo = new THREE.TorusGeometry(0.068, 0.024, 8, 14);
  cuffGeo.rotateX(Math.PI / 2);
  const gloveGeo = new THREE.SphereGeometry(0.115, 12, 10);
  gloveGeo.scale(1.04, 0.85, 1.18);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.25, 0.91, 0);
  const upperArmL = new THREE.Mesh(upperArmGeo, furMat);
  upperArmL.position.y = -0.1;
  addInkOutline(upperArmL, inkOutlineMat, 1.14, 1.04, 1.14);
  const leftElbowPivot = new THREE.Group();
  leftElbowPivot.position.set(0, -0.2, 0);
  const forearmL = new THREE.Mesh(forearmGeo, furMat);
  forearmL.position.y = -0.095;
  addInkOutline(forearmL, inkOutlineMat, 1.14, 1.04, 1.14);
  const cuffL = new THREE.Mesh(cuffGeo, gloveMat);
  cuffL.position.y = -0.17;
  addInkOutline(cuffL, inkOutlineMat, 1.1);
  const gloveL = new THREE.Mesh(gloveGeo, gloveMat);
  gloveL.position.set(0, -0.22, 0.03);
  addInkOutline(gloveL, inkOutlineMat, 1.08);
  leftElbowPivot.add(forearmL, cuffL, gloveL);
  leftArmPivot.add(upperArmL, leftElbowPivot);
  root.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.25, 0.91, 0);
  const upperArmR = new THREE.Mesh(upperArmGeo, furMat);
  upperArmR.position.y = -0.1;
  addInkOutline(upperArmR, inkOutlineMat, 1.14, 1.04, 1.14);
  const rightElbowPivot = new THREE.Group();
  rightElbowPivot.position.set(0, -0.2, 0);
  const forearmR = new THREE.Mesh(forearmGeo, furMat);
  forearmR.position.y = -0.095;
  addInkOutline(forearmR, inkOutlineMat, 1.14, 1.04, 1.14);
  const cuffR = new THREE.Mesh(cuffGeo, gloveMat);
  cuffR.position.y = -0.17;
  addInkOutline(cuffR, inkOutlineMat, 1.1);
  const gloveR = new THREE.Mesh(gloveGeo, gloveMat);
  gloveR.position.set(0, -0.22, 0.03);
  addInkOutline(gloveR, inkOutlineMat, 1.08);

  // Giant Cartoon Squeaky Mallet — Properly oriented in the hand & vertical YZ swing plane!
  // Handle extends forward (+Z) out of the glove; cylindrical hammer head sits upright (Y)
  // perpendicular to the handle so the flat circular face strikes DOWN onto the ground!
  const malletPivot = new THREE.Group();
  malletPivot.position.set(0, -0.22, 0.03);
  const handleGeo = new THREE.CylinderGeometry(0.038, 0.042, 1.02, 10);
  handleGeo.rotateX(Math.PI / 2);
  const malletHandle = new THREE.Mesh(handleGeo, woodMat);
  malletHandle.position.set(0, 0, 0.36);
  addInkOutline(malletHandle, inkOutlineMat, 1.14, 1.14, 1.03);

  const malletBarrelGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.56, 16);
  const malletBarrel = new THREE.Mesh(malletBarrelGeo, malletHeadMat);
  malletBarrel.position.set(0, 0, 0.88);
  malletBarrel.castShadow = !isSoftwareGl;
  addInkOutline(malletBarrel, inkOutlineMat, 1.07, 1.05, 1.07);

  const malletCapGeo = new THREE.CylinderGeometry(0.265, 0.265, 0.075, 16);
  const capTop = new THREE.Mesh(malletCapGeo, goldMat);
  capTop.position.set(0, 0.28, 0.88);
  addInkOutline(capTop, inkOutlineMat, 1.07, 1.12, 1.07);
  const capBot = new THREE.Mesh(malletCapGeo, goldMat);
  capBot.position.set(0, -0.28, 0.88);
  addInkOutline(capBot, inkOutlineMat, 1.07, 1.12, 1.07);

  malletPivot.add(malletHandle, malletBarrel, capTop, capBot);
  malletPivot.visible = false;

  rightElbowPivot.add(forearmR, cuffR, gloveR, malletPivot);
  rightArmPivot.add(upperArmR, rightElbowPivot);
  root.add(rightArmPivot);

  // Articulated 2-segment Rubber-Hose Legs (Hip -> Thigh -> Knee -> Shin -> Oversized Red Sneaker)
  const thighGeo = new THREE.CapsuleGeometry(0.046, 0.15, 4, 10);
  const shinGeo = new THREE.CapsuleGeometry(0.044, 0.15, 4, 10);
  const sockGeo = new THREE.CylinderGeometry(0.072, 0.068, 0.07, 10);
  const shoeGeo = new THREE.SphereGeometry(0.14, 12, 10);
  shoeGeo.scale(0.92, 0.68, 1.56);
  const soleGeo = new THREE.CylinderGeometry(0.14, 0.145, 0.04, 12);
  soleGeo.scale(0.94, 1, 1.56);

  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.115, 0.5, 0);
    const thigh = new THREE.Mesh(thighGeo, furMat);
    thigh.position.y = -0.105;
    addInkOutline(thigh, inkOutlineMat, 1.14, 1.04, 1.14);

    const knee = new THREE.Group();
    knee.position.set(0, -0.21, 0);
    const shin = new THREE.Mesh(shinGeo, furMat);
    shin.position.y = -0.105;
    addInkOutline(shin, inkOutlineMat, 1.14, 1.04, 1.14);
    const sock = new THREE.Mesh(sockGeo, gloveMat);
    sock.position.y = -0.2;
    addInkOutline(sock, inkOutlineMat, 1.1);
    const shoe = new THREE.Mesh(shoeGeo, redMat);
    shoe.position.set(0, -0.245, 0.075);
    addInkOutline(shoe, inkOutlineMat, 1.07, 1.1, 1.06);
    const sole = new THREE.Mesh(soleGeo, gloveMat);
    sole.position.set(0, -0.275, 0.075);
    addInkOutline(sole, inkOutlineMat, 1.07, 1.15, 1.06);

    knee.add(shin, sock, shoe, sole);
    hip.add(thigh, knee);
    root.add(hip);
    return { hip, knee };
  };
  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  // Authentic Looney-Tunes Figure-8 Blurred Leg Wheel + Swirling Shoe Streaks + Comic Speed Rings!
  const spinWheelGroup = new THREE.Group();
  spinWheelGroup.position.set(0, 0.34, 0);
  const spinSpeedRings: THREE.Mesh[] = [];

  const fig8Curve = new FigureEightWheelCurve(0.36, 0.25);
  const fig8TubeGeo = new THREE.TubeGeometry(fig8Curve, 44, 0.075, 8, true);

  const fig8L = new THREE.Mesh(fig8TubeGeo, wheelBlurMat);
  fig8L.position.x = -0.13;
  fig8L.rotation.x = 0.25;
  addInkOutline(fig8L, inkOutlineMat, 1.12, 1.08, 1.08);

  const fig8R = new THREE.Mesh(fig8TubeGeo, wheelBlurMat);
  fig8R.position.x = 0.13;
  fig8R.rotation.x = Math.PI + 0.25;
  addInkOutline(fig8R, inkOutlineMat, 1.12, 1.08, 1.08);

  const outerBlurRingGeo = new THREE.TorusGeometry(0.34, 0.068, 8, 24);
  outerBlurRingGeo.rotateY(Math.PI / 2);
  const outerL = new THREE.Mesh(outerBlurRingGeo, wheelBlurMat);
  outerL.position.x = -0.13;
  const outerR = new THREE.Mesh(outerBlurRingGeo, wheelBlurMat);
  outerR.position.x = 0.13;

  // Crimson sneaker motion-arc crescents whirling around the bottom/back of the figure-8!
  const shoeArcGeo = new THREE.TorusGeometry(0.35, 0.064, 7, 16, Math.PI * 0.68);
  shoeArcGeo.rotateY(Math.PI / 2);
  const shoeArcL = new THREE.Mesh(shoeArcGeo, shoeBlurMat);
  shoeArcL.position.x = -0.135;
  const shoeArcR = new THREE.Mesh(shoeArcGeo, shoeBlurMat);
  shoeArcR.position.x = 0.135;
  shoeArcR.rotation.x = Math.PI;

  const goldSwirlGeo = new THREE.TorusGeometry(0.41, 0.022, 6, 22, Math.PI * 1.2);
  goldSwirlGeo.rotateY(Math.PI / 2);
  const swirlRing1 = new THREE.Mesh(goldSwirlGeo, speedStreakMat);
  const swirlRing2 = new THREE.Mesh(goldSwirlGeo, speedStreakMat);
  swirlRing2.rotation.x = Math.PI;
  swirlRing2.rotation.z = 0.2;

  spinWheelGroup.add(fig8L, fig8R, outerL, outerR, shoeArcL, shoeArcR, swirlRing1, swirlRing2);
  spinSpeedRings.push(fig8L, fig8R, shoeArcL, shoeArcR, swirlRing1, swirlRing2);
  spinWheelGroup.visible = false;
  root.add(spinWheelGroup);

  disposables.push(
    gradientMap,
    inkOutlineMat,
    redMat,
    blueMat,
    gloveMat,
    skinMat,
    furMat,
    eyeWhiteMat,
    pupilMat,
    goldMat,
    malletHeadMat,
    woodMat,
    wheelBlurMat,
    shoeBlurMat,
    speedStreakMat,
    sweatMat,
    torsoGeo,
    bellyGeo,
    collarGeo,
    btnGeo,
    tailGeo,
    headGeo,
    faceGeo,
    cheekGeo,
    eyeGeo,
    pupGeo,
    shineGeo,
    noseGeo,
    smileGeo,
    earGeo,
    sweatGeo,
    upperArmGeo,
    forearmGeo,
    cuffGeo,
    gloveGeo,
    handleGeo,
    malletBarrelGeo,
    malletCapGeo,
    thighGeo,
    shinGeo,
    sockGeo,
    shoeGeo,
    soleGeo,
    fig8TubeGeo,
    outerBlurRingGeo,
    shoeArcGeo,
    goldSwirlGeo,
  );

  return {
    root,
    headGroup,
    torsoGroup,
    leftEyeMesh,
    rightEyeMesh,
    leftPupil,
    rightPupil,
    leftEarPivot,
    rightEarPivot,
    leftArmPivot,
    leftElbowPivot,
    rightArmPivot,
    rightElbowPivot,
    leftLegPivot: leftLeg.hip,
    leftKneePivot: leftLeg.knee,
    rightLegPivot: rightLeg.hip,
    rightKneePivot: rightLeg.knee,
    spinWheelGroup,
    spinSpeedRings,
    malletPivot,
    sweatDrop,
  };
}

export class CartoonHeroManager {
  public readonly root = new THREE.Group();
  private readonly bodyScaleGroup = new THREE.Group();
  private readonly rig: ToonDashRig;
  private readonly shadowDisc: THREE.Mesh;

  private readonly burstRing: THREE.Mesh;
  private readonly dustPuffs: THREE.InstancedMesh;
  private readonly puffSeeds: Array<{
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
  }> = [];

  public x = 0;
  public y = 0;
  public z = 1.4;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private yaw = 0;
  private stridePhase = 0;

  private phase: CartoonPhase = 'normal';
  private windupCharge = 0;
  private peeloutTimer = 0;
  private coyoteRemaining = 0;
  private panicTimer = 0;
  private squashTimer = 0;
  private malletSwingAge = 99;
  private malletHitDone = false;
  private malletNotifyCb: ((msg: string) => void) | null = null;
  private malletShockCb: ((x: number, z: number) => void) | null = null;
  private wasGrounded = true;
  private hadCliffCoyote = false;
  private lastSafeGroundY = 0;

  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(isSoftwareGl: boolean) {
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const shadowGeo = new THREE.CircleGeometry(0.42, 22);
    shadowGeo.rotateX(-Math.PI / 2);
    this.shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowDisc.position.y = 0.05;
    this.shadowDisc.renderOrder = 2;
    this.root.add(this.shadowDisc);

    this.rig = buildToonDashRig(isSoftwareGl, this.disposables);
    this.bodyScaleGroup.add(this.rig.root);
    this.root.add(this.bodyScaleGroup);

    // Burst shock ring for mallet slams & landings
    const burstGeo = new THREE.RingGeometry(0.24, 0.5, 24);
    burstGeo.rotateX(-Math.PI / 2);
    const burstMat = new THREE.MeshBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.burstRing = new THREE.Mesh(burstGeo, burstMat);
    this.burstRing.renderOrder = 4;
    this.burstRing.visible = false;
    this.root.add(this.burstRing);

    // Instanced cartoon dust cloud puffs around spinning peel-out feet
    const puffGeo = new THREE.IcosahedronGeometry(0.18, 1);
    const puffMat = new THREE.MeshToonMaterial({
      color: '#f8fafc',
      transparent: true,
      opacity: 0.85,
    });
    this.dustPuffs = new THREE.InstancedMesh(puffGeo, puffMat, 28);
    this.dustPuffs.frustumCulled = false;
    for (let i = 0; i < 28; i++) {
      this.puffSeeds.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0 });
    }
    this.root.add(this.dustPuffs);

    this.disposables.push(shadowMat, shadowGeo, burstGeo, burstMat, puffGeo, puffMat);
    this.root.visible = false;
  }

  public spawnAt(ax: number, az: number, getTerrainHeight: TerrainHeightSampler) {
    this.x = ax;
    this.z = az;
    this.y = getTerrainHeight(ax, az);
    this.lastSafeGroundY = this.y;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.phase = 'normal';
    this.windupCharge = 0;
    this.peeloutTimer = 0;
    this.coyoteRemaining = 0;
    this.panicTimer = 0;
    this.squashTimer = 0;
    this.malletSwingAge = 99;
    this.malletHitDone = false;
    this.rig.malletPivot.visible = false;
    this.hadCliffCoyote = false;
    this.wasGrounded = true;
    this.bodyScaleGroup.scale.set(1, 1, 1);
    this.bodyScaleGroup.position.set(this.x, this.y, this.z);
    this.shadowDisc.position.set(this.x, this.y + 0.05, this.z);
  }

  public boingJump(onNotify: (msg: string) => void) {
    if (this.phase === 'coyote_air' || this.wasGrounded || this.coyoteRemaining > 0.05) {
      this.vy = 11.4;
      this.phase = 'normal';
      this.coyoteRemaining = 0;
      this.wasGrounded = false;
      this.hadCliffCoyote = false;
      this.bodyScaleGroup.scale.set(0.68, 1.48, 0.68);
      onNotify('BOING! Super Cartoon Spring Jump!');
    }
  }

  public malletSlam(
    onNotify: (msg: string) => void,
    onShockAt?: (x: number, z: number) => void,
  ) {
    if (this.malletSwingAge < 1.05) return;
    this.malletSwingAge = 0;
    this.malletHitDone = false;
    this.malletNotifyCb = onNotify;
    this.malletShockCb = onShockAt || null;
    this.rig.malletPivot.visible = true;
    this.rig.malletPivot.scale.setScalar(0.15);
    onNotify('Pulling out Giant Mallet...');
  }

  private spawnPuff(px: number, py: number, pz: number, spreadSpeed = 2.6) {
    for (const p of this.puffSeeds) {
      if (p.life <= 0) {
        p.life = 0.45 + Math.random() * 0.3;
        p.x = px + (Math.random() - 0.5) * 0.4;
        p.y = py + 0.14;
        p.z = pz + (Math.random() - 0.5) * 0.4;
        const ang = Math.random() * Math.PI * 2;
        p.vx = Math.cos(ang) * spreadSpeed * (0.4 + Math.random() * 0.6);
        p.vy = 1.2 + Math.random() * 2.2;
        p.vz = Math.sin(ang) * spreadSpeed * (0.4 + Math.random() * 0.6);
        return;
      }
    }
  }

  public step(
    ctx: ModeUpdateContext,
    sprintHeld: boolean,
    onShockAt?: (x: number, z: number) => void,
  ): ModeStateSummary {
    const { dt, elapsedSec, getTerrainHeight, sampleBuildings, sampleTrees, onNotify } = ctx;

    const hasWish = Math.hypot(ctx.wishX, ctx.wishZ) > 0.08;
    const gyUnder = getTerrainHeight(this.x, this.z);
    const onGround = this.y <= gyUnder + 0.12 && this.vy <= 0.1;

    // 1. Trigger Wind-Up Spinning Peel-Out when holding Shift from slow speed or standing
    if (
      sprintHeld &&
      onGround &&
      this.phase === 'normal' &&
      this.peeloutTimer <= 0 &&
      Math.hypot(this.vx, this.vz) < 7.5
    ) {
      this.phase = 'windup';
      this.windupCharge = 0;
      onNotify('Winding up Cartoon Peel-Out...');
    }

    if (this.phase === 'windup') {
      this.windupCharge += dt / 0.45;
      if (hasWish) {
        this.yaw = Math.atan2(ctx.wishX, ctx.wishZ);
      }
      this.vx *= Math.exp(-10 * dt);
      this.vz *= Math.exp(-10 * dt);
      if (Math.random() < 0.78) {
        this.spawnPuff(
          this.x - Math.sin(this.yaw) * 0.35,
          this.y,
          this.z - Math.cos(this.yaw) * 0.35,
          3.4,
        );
      }

      if (this.windupCharge >= 1.0 || (!sprintHeld && this.windupCharge >= 0.45)) {
        const dirX = hasWish ? ctx.wishX : Math.sin(this.yaw);
        const dirZ = hasWish ? ctx.wishZ : Math.cos(this.yaw);
        this.vx = dirX * 19.5;
        this.vz = dirZ * 19.5;
        this.phase = 'peelout';
        this.peeloutTimer = 1.65;
        for (let i = 0; i < 6; i++) {
          this.spawnPuff(this.x, this.y, this.z, 3.8);
        }
        onNotify('MEEP-MEEP! Cartoon Rocket Dash!');
      } else if (!sprintHeld) {
        this.phase = 'normal';
      }
    } else if (this.phase === 'cliff_panic') {
      this.panicTimer -= dt;
      this.vx *= Math.exp(-8 * dt);
      this.vz *= Math.exp(-8 * dt);
      this.rig.sweatDrop.visible = true;
      this.rig.leftEyeMesh.scale.setScalar(1.65);
      this.rig.rightEyeMesh.scale.setScalar(1.65);
      this.rig.headGroup.rotation.x = 0.65;
      if (this.panicTimer <= 0) {
        this.phase = 'normal';
        this.rig.sweatDrop.visible = false;
        this.vy = -4.5;
        this.hadCliffCoyote = false;
      }
    } else {
      this.rig.sweatDrop.visible = false;
      this.rig.leftEyeMesh.scale.setScalar(1.0);
      this.rig.rightEyeMesh.scale.setScalar(1.0);
      this.rig.headGroup.rotation.x = 0;

      if (this.peeloutTimer > 0) {
        this.peeloutTimer -= dt;
        if (Math.random() < 0.55) {
          this.spawnPuff(this.x, this.y, this.z, 1.8);
        }
      }

      const maxSpeed = this.peeloutTimer > 0 ? 18.5 : sprintHeld ? 13.5 : 7.8;
      this.vx = THREE.MathUtils.lerp(this.vx, ctx.wishX * maxSpeed, Math.min(1, dt * 8.5));
      this.vz = THREE.MathUtils.lerp(this.vz, ctx.wishZ * maxSpeed, Math.min(1, dt * 8.5));
    }

    // Move horizontally with obstacle bounds
    const nextX = this.x + this.vx * dt;
    const nextZ = this.z + this.vz * dt;
    const safe = ((): { x: number; z: number } => {
      const b = sampleBuildings(nextX, this.y + 0.45, nextZ, 0.36);
      if (b) {
        this.vx *= 0.25;
        this.vz *= 0.25;
        return { x: nextX + b.pushX, z: nextZ + b.pushZ };
      }
      const t = sampleTrees(nextX, this.y + 0.45, nextZ, 0.28);
      if (t) {
        return { x: nextX + t.pushX, z: nextZ + t.pushZ };
      }
      return { x: nextX, z: nextZ };
    })();
    this.x = safe.x;
    this.z = safe.z;

    // 2. Classic Wile E. Coyote Cliff-Edge Gravity Delay
    const newGy = getTerrainHeight(this.x, this.z);
    const horizSpeed = Math.hypot(this.vx, this.vz);
    const cliffDrop = this.y - newGy;

    if (this.wasGrounded && cliffDrop > 0.32 && horizSpeed > 2.2) {
      this.phase = 'coyote_air';
      this.coyoteRemaining = 1.35;
      this.hadCliffCoyote = true;
      this.vy = 0;
      this.wasGrounded = false;
      onNotify('Running on thin air!! (Cartoon Cliff Suspension)');
    }

    if (this.phase === 'coyote_air') {
      this.coyoteRemaining -= dt;
      this.vy = 0;
      if (this.y <= newGy) {
        this.y = newGy;
        this.phase = 'normal';
        this.wasGrounded = true;
        this.hadCliffCoyote = false;
      } else if (this.coyoteRemaining <= 0) {
        this.phase = 'cliff_panic';
        this.panicTimer = 0.42;
        onNotify('Uh-oh... *gulps*');
      }
    } else if (this.phase !== 'cliff_panic') {
      this.vy -= 22.0 * dt;
      this.y += this.vy * dt;
      if (this.y <= newGy) {
        const impactVel = Math.abs(this.vy);
        this.y = newGy;
        this.vy = 0;
        if (!this.wasGrounded && impactVel > 7.5) {
          this.squashTimer = 0.35;
          this.bodyScaleGroup.scale.set(1.65, 0.38, 1.65);
          this.burstRing.position.set(this.x, this.y + 0.06, this.z);
          this.burstRing.scale.setScalar(0.5);
          this.burstRing.visible = true;
          for (let i = 0; i < 6; i++) this.spawnPuff(this.x, this.y, this.z, 3.6);
          onShockAt?.(this.x, this.z);
        }
        this.wasGrounded = true;
        this.lastSafeGroundY = newGy;
        this.hadCliffCoyote = false;
      } else {
        this.wasGrounded = false;
      }
    }

    // 3. Expressive 2D-Style Cartoon Animation
    if (horizSpeed > 0.25 && this.phase !== 'windup' && this.phase !== 'cliff_panic') {
      const targetYaw = Math.atan2(this.vx, this.vz);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 13);
    }

    // Multi-stage Animated Mallet Slam (Pull Out -> Leap Wind-Up -> SLAM -> Impact Squash -> Rebound)
    const isMalletActive = this.malletSwingAge < 1.08;
    let malletHopY = 0;
    let malletRightArmX = 0;
    let malletRightElbowX = -0.35;
    let malletTorsoPitch = 0;
    let malletYawTwist = 0;

    if (isMalletActive) {
      this.malletSwingAge += dt;
      const t = this.malletSwingAge;
      this.rig.malletPivot.visible = true;

      if (t < 0.18) {
        // Stage 1: Reach behind back & whip out oversized mallet
        const p = t / 0.18;
        this.rig.malletPivot.scale.setScalar(THREE.MathUtils.lerp(0.15, 1.15, p));
        malletRightArmX = THREE.MathUtils.lerp(0.5, 1.1, p);
        malletRightElbowX = THREE.MathUtils.lerp(-0.4, -1.25, p);
        malletYawTwist = -0.45 * p;
        malletTorsoPitch = 0.18 * p;
      } else if (t < 0.46) {
        // Stage 2: Spring leap into air + wind hammer high overhead!
        const p = (t - 0.18) / 0.28;
        this.rig.malletPivot.scale.setScalar(1.18);
        malletHopY = Math.sin(p * Math.PI) * 1.15;
        malletRightArmX = THREE.MathUtils.lerp(1.1, -2.55, p);
        malletRightElbowX = THREE.MathUtils.lerp(-1.25, -0.25, p);
        malletYawTwist = THREE.MathUtils.lerp(-0.45, 0.22, p);
        malletTorsoPitch = THREE.MathUtils.lerp(0.18, -0.32, p);
        this.bodyScaleGroup.scale.set(0.82, 1.28, 0.82);
      } else if (t < 0.58) {
        // Stage 3: Blazing downward whip SLAM!
        const p = (t - 0.46) / 0.12;
        this.rig.malletPivot.scale.setScalar(1.22);
        malletHopY = (1 - p) * 0.15;
        malletRightArmX = THREE.MathUtils.lerp(-2.55, -0.34, p * p);
        malletRightElbowX = THREE.MathUtils.lerp(-0.25, -0.05, p);
        malletYawTwist = 0.12 * (1 - p);
        malletTorsoPitch = THREE.MathUtils.lerp(-0.32, 0.52, p);
      } else if (t < 0.82) {
        // Stage 4: KAPOW Ground Impact + Big Pancake Squash & Rebound!
        if (!this.malletHitDone) {
          this.malletHitDone = true;
          const hitX = this.x + Math.sin(this.yaw) * 1.15;
          const hitZ = this.z + Math.cos(this.yaw) * 1.15;
          const hitY = getTerrainHeight(hitX, hitZ);
          this.burstRing.position.set(hitX, hitY + 0.07, hitZ);
          this.burstRing.scale.setScalar(0.6);
          this.burstRing.visible = true;
          for (let i = 0; i < 10; i++) {
            this.spawnPuff(hitX, hitY, hitZ, 4.8);
          }
          this.squashTimer = 0.28;
          this.bodyScaleGroup.scale.set(1.72, 0.34, 1.72);
          this.malletShockCb?.(hitX, hitZ);
          this.malletNotifyCb?.('KABONK! Cartoon Mallet Slam!');
        }
        this.rig.malletPivot.scale.setScalar(1.16);
        malletRightArmX = -0.34;
        malletRightElbowX = -0.05;
        malletTorsoPitch = 0.46 * (1 - (t - 0.58) / 0.24);
      } else {
        // Stage 5: Elastic shrink back into pocket
        const p = THREE.MathUtils.clamp((t - 0.82) / 0.26, 0, 1);
        this.rig.malletPivot.scale.setScalar(Math.max(0.05, 1.16 * (1 - p)));
        malletRightArmX = THREE.MathUtils.lerp(-0.34, 0, p);
        malletRightElbowX = -0.35;
        malletTorsoPitch = 0;
        if (this.malletSwingAge >= 1.08) {
          this.rig.malletPivot.visible = false;
        }
      }
    }

    const showSpinWheel =
      !isMalletActive &&
      (this.phase === 'windup' ||
        this.phase === 'peelout' ||
        this.phase === 'coyote_air' ||
        (horizSpeed > 8.8 && onGround));

    this.rig.spinWheelGroup.visible = showSpinWheel;
    this.rig.leftLegPivot.visible = !showSpinWheel;
    this.rig.rightLegPivot.visible = !showSpinWheel;

    if (showSpinWheel) {
      this.rig.spinWheelGroup.rotation.x += dt * 42.0;
      this.rig.spinWheelGroup.rotation.z = Math.sin(elapsedSec * 28) * 0.14;
      for (let i = 0; i < this.rig.spinSpeedRings.length; i++) {
        this.rig.spinSpeedRings[i].rotation.x += dt * (i % 2 === 0 ? 18 : -24);
      }
      this.rig.leftArmPivot.rotation.x = -0.85 + Math.sin(elapsedSec * 30) * 0.42;
      this.rig.leftElbowPivot.rotation.x = -0.85;
      this.rig.rightArmPivot.rotation.x = -0.85 - Math.sin(elapsedSec * 30) * 0.42;
      this.rig.rightElbowPivot.rotation.x = -0.85;
      const stretch = this.phase === 'windup' ? 0.86 : 1.18;
      _cartoonTargetScale.set(0.92, stretch === 0.86 ? 0.85 : 0.94, stretch * 1.12);
      this.bodyScaleGroup.scale.lerp(_cartoonTargetScale, Math.min(1, dt * 12));
      this.bodyScaleGroup.rotation.x = this.phase === 'windup' ? -0.36 : 0.34;
    } else {
      const targetPitch = isMalletActive ? malletTorsoPitch : horizSpeed * 0.018;
      this.bodyScaleGroup.rotation.x = THREE.MathUtils.lerp(
        this.bodyScaleGroup.rotation.x,
        targetPitch,
        dt * 12,
      );
      this.stridePhase += dt * horizSpeed * 2.7;
      const swing = horizSpeed > 0.25 ? Math.sin(this.stridePhase) * 0.88 : 0;
      const kneeLiftL = horizSpeed > 0.25 ? Math.max(0, -Math.sin(this.stridePhase)) * 1.15 : 0;
      const kneeLiftR = horizSpeed > 0.25 ? Math.max(0, Math.sin(this.stridePhase)) * 1.15 : 0;

      this.rig.leftLegPivot.rotation.x = swing;
      this.rig.leftKneePivot.rotation.x = kneeLiftL;
      this.rig.rightLegPivot.rotation.x = -swing;
      this.rig.rightKneePivot.rotation.x = kneeLiftR;

      if (isMalletActive) {
        this.rig.leftArmPivot.rotation.x = 0.55;
        this.rig.leftElbowPivot.rotation.x = -0.6;
        this.rig.rightArmPivot.rotation.x = malletRightArmX;
        this.rig.rightElbowPivot.rotation.x = malletRightElbowX;
      } else {
        this.rig.leftArmPivot.rotation.x = -swing * 0.9;
        this.rig.leftElbowPivot.rotation.x = -0.32 - Math.max(0, swing) * 0.45;
        this.rig.rightArmPivot.rotation.x = swing * 0.9;
        this.rig.rightElbowPivot.rotation.x = -0.32 - Math.max(0, -swing) * 0.45;
      }

      if (this.squashTimer > 0) {
        this.squashTimer -= dt;
      } else if (!isMalletActive || this.malletSwingAge >= 0.46) {
        const stretchY =
          this.vy < -5.5
            ? 1.38
            : 1.0 + Math.sin(elapsedSec * 7) * (horizSpeed > 0.2 ? 0.05 : 0.02);
        const xzScale = 1 / Math.sqrt(Math.max(0.5, stretchY));
        this.bodyScaleGroup.scale.x = THREE.MathUtils.lerp(this.bodyScaleGroup.scale.x, xzScale, dt * 12);
        this.bodyScaleGroup.scale.y = THREE.MathUtils.lerp(this.bodyScaleGroup.scale.y, stretchY, dt * 12);
        this.bodyScaleGroup.scale.z = THREE.MathUtils.lerp(this.bodyScaleGroup.scale.z, xzScale, dt * 12);
      }
    }

    const earFlop = THREE.MathUtils.clamp(
      -this.vy * 0.06 + Math.sin(elapsedSec * 14) * (horizSpeed > 0.5 ? 0.28 : 0.05),
      -0.75,
      0.75,
    );
    this.rig.leftEarPivot.rotation.z = 0.22 + earFlop;
    this.rig.rightEarPivot.rotation.z = -0.22 - earFlop;

    if (this.burstRing.visible) {
      this.burstRing.scale.addScalar(dt * 11);
      const bMat = this.burstRing.material as THREE.MeshBasicMaterial;
      bMat.opacity = Math.max(0, 1 - this.burstRing.scale.x / 6.8);
      if (bMat.opacity <= 0.01) this.burstRing.visible = false;
    }

    for (let i = 0; i < this.puffSeeds.length; i++) {
      const p = this.puffSeeds[i];
      if (p.life > 0) {
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const sc = Math.max(0.01, Math.sin((p.life / 0.7) * Math.PI) * 1.4);
        _cartoonDummy.position.set(p.x, p.y, p.z);
        _cartoonDummy.scale.setScalar(sc);
      } else {
        _cartoonDummy.position.set(0, -999, 0);
        _cartoonDummy.scale.setScalar(0.001);
      }
      _cartoonDummy.updateMatrix();
      this.dustPuffs.setMatrixAt(i, _cartoonDummy.matrix);
    }
    this.dustPuffs.instanceMatrix.needsUpdate = true;

    this.bodyScaleGroup.position.set(this.x, this.y + malletHopY, this.z);
    this.bodyScaleGroup.rotation.y = this.yaw + malletYawTwist;
    this.shadowDisc.position.set(this.x, newGy + 0.055, this.z);
    this.shadowDisc.scale.setScalar(
      Math.max(0.35, 1 - Math.max(0, this.y + malletHopY - newGy) * 0.08),
    );

    const cartoonState = isMalletActive
      ? 'Mallet Slam!'
      : this.phase === 'windup'
        ? 'Winding Up!'
        : this.phase === 'peelout'
          ? 'Peel-Out!'
          : this.phase === 'coyote_air'
            ? `Air Run (${this.coyoteRemaining.toFixed(1)}s)`
            : this.phase === 'cliff_panic'
              ? 'Look Down!'
              : this.squashTimer > 0
                ? 'Pancaked!'
                : this.hadCliffCoyote
                  ? 'Airborne'
                  : `Drop ${Math.max(0, this.lastSafeGroundY - this.y).toFixed(0)}m`;

    return {
      x: this.x,
      y: this.y + malletHopY + 0.85,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      speed: horizSpeed,
      cartoonState,
      isSprinting: this.phase === 'peelout' || sprintHeld,
    };
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
