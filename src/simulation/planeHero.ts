import * as THREE from 'three';
import type { TerrainHeightSampler } from './sphFluid';
import type { BuildingConstraintSampler } from './sphFluid';
import type { ModeStateSummary, ModeUpdateContext, TreeConstraintSampler } from './characterModes';

export interface PlaneHeroRig {
  root: THREE.Group;
  airframePivot: THREE.Group;
  propellerPivot: THREE.Group;
  propBlurDisc: THREE.Mesh;
  leftAileronPivot: THREE.Group;
  rightAileronPivot: THREE.Group;
  elevatorPivot: THREE.Group;
  rudderPivot: THREE.Group;
  landingGearGroup: THREE.Group;
  beaconMesh: THREE.Mesh;
  shadowDisc: THREE.Mesh;
}

function createPlaneLiveryTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Glossy pearl-white fuselage aluminum base with riveted panel seams
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 512, 512);

    // Subtle aircraft aluminum plate tonal variations
    for (let y = 0; y < 512; y += 64) {
      ctx.fillStyle = y % 128 === 0 ? 'rgba(226, 232, 240, 0.45)' : 'rgba(241, 245, 249, 0.25)';
      ctx.fillRect(0, y, 512, 64);
    }

    // Crimson racing stripes & dark slate cheatline
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 180, 512, 76);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(0, 256, 512, 20);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 166, 512, 10);

    // Panel grid seams + micro rivets
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.28)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(71, 85, 105, 0.35)';
    for (let y = 16; y < 512; y += 32) {
      for (let x = 16; x < 512; x += 32) {
        ctx.fillRect(x, y, 2, 2);
      }
    }

    // Star emblem roundel
    ctx.fillStyle = '#0284c7';
    ctx.beginPath();
    ctx.arc(370, 96, 36, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a1 = (i * 2 * Math.PI) / 5 - Math.PI / 2;
      const a2 = a1 + Math.PI / 5;
      const x1 = 370 + Math.cos(a1) * 28;
      const y1 = 96 + Math.sin(a1) * 28;
      const x2 = 370 + Math.cos(a2) * 11;
      const y2 = 96 + Math.sin(a2) * 11;
      if (i === 0) ctx.moveTo(x1, y1);
      else ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createPropBlurTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    const grad = ctx.createRadialGradient(128, 128, 14, 128, 128, 124);
    grad.addColorStop(0, 'rgba(203, 213, 225, 0.05)');
    grad.addColorStop(0.65, 'rgba(148, 163, 184, 0.28)');
    grad.addColorStop(0.92, 'rgba(248, 250, 252, 0.52)');
    grad.addColorStop(1, 'rgba(248, 250, 252, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(128, 128, 124, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildPlaneHeroRig(
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
): PlaneHeroRig {
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  const root = new THREE.Group();
  const airframePivot = new THREE.Group();
  airframePivot.rotation.order = 'YXZ';
  root.add(airframePivot);

  const liveryTex = track(createPlaneLiveryTexture());
  const blurTex = track(createPropBlurTexture());

  const fuselageMat = track(
    new THREE.MeshStandardMaterial({
      map: liveryTex,
      roughness: 0.34,
      metalness: 0.28,
      envMapIntensity: 1.0,
    }),
  );
  const redAccentMat = track(
    new THREE.MeshStandardMaterial({
      color: '#dc2626',
      roughness: 0.3,
      metalness: 0.25,
    }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.38,
      metalness: 0.72,
    }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.18,
      metalness: 0.85,
    }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.88,
    }),
  );
  const canopyMat = track(
    new THREE.MeshPhysicalMaterial({
      color: '#38bdf8',
      roughness: 0.06,
      metalness: 0.08,
      transmission: isSoftwareGl ? 0 : 0.45,
      transparent: true,
      opacity: 0.76,
      clearcoat: 1.0,
    }),
  );
  const propBlurMat = track(
    new THREE.MeshBasicMaterial({
      map: blurTex,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const beaconMat = track(
    new THREE.MeshBasicMaterial({
      color: '#ef4444',
    }),
  );
  const greenNavMat = track(
    new THREE.MeshBasicMaterial({
      color: '#22c55e',
    }),
  );

  // Main contoured fuselage (+Z forward nose, -Z aft tail)
  const noseCowlGeo = track(new THREE.CylinderGeometry(0.18, 0.31, 0.56, 16));
  noseCowlGeo.rotateX(Math.PI / 2);
  const noseCowl = new THREE.Mesh(noseCowlGeo, redAccentMat);
  noseCowl.position.set(0, 0.04, 1.02);
  noseCowl.castShadow = !isSoftwareGl;

  const cabinBodyGeo = track(new THREE.CylinderGeometry(0.31, 0.28, 1.25, 16));
  cabinBodyGeo.rotateX(Math.PI / 2);
  cabinBodyGeo.scale(0.95, 1.04, 1);
  const cabinBody = new THREE.Mesh(cabinBodyGeo, fuselageMat);
  cabinBody.position.set(0, 0.04, 0.14);
  cabinBody.castShadow = !isSoftwareGl;

  const tailConeGeo = track(new THREE.CylinderGeometry(0.28, 0.085, 1.45, 14));
  tailConeGeo.rotateX(Math.PI / 2);
  const tailCone = new THREE.Mesh(tailConeGeo, fuselageMat);
  tailCone.position.set(0, 0.08, -1.16);
  tailCone.castShadow = !isSoftwareGl;

  // Tinted bubble cockpit canopy + pilot silhouette
  const canopyGeo = track(new THREE.CapsuleGeometry(0.24, 0.48, 8, 14));
  canopyGeo.rotateX(Math.PI / 2);
  canopyGeo.scale(0.94, 0.85, 1.15);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 0.28, 0.16);

  const seatGeo = track(new THREE.BoxGeometry(0.24, 0.22, 0.26));
  const pilotSeat = new THREE.Mesh(seatGeo, darkMetalMat);
  pilotSeat.position.set(0, 0.16, 0.12);
  const helmetGeo = track(new THREE.SphereGeometry(0.11, 10, 8));
  const pilotHelmet = new THREE.Mesh(helmetGeo, chromeMat);
  pilotHelmet.position.set(0, 0.3, 0.14);

  airframePivot.add(noseCowl, cabinBody, tailCone, canopy, pilotSeat, pilotHelmet);

  // Main Swept Cambered Wing Panels (with slight upward dihedral)
  const wingGeo = track(new THREE.BoxGeometry(1.72, 0.068, 0.72));
  const wingTipGeo = track(new THREE.BoxGeometry(0.26, 0.055, 0.56));
  const navGeo = track(new THREE.SphereGeometry(0.042, 8, 8));

  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeo, fuselageMat);
    wing.position.set(side * 1.04, -0.02, 0.22);
    wing.rotation.z = side * 0.06;
    wing.rotation.y = -side * 0.08;
    wing.castShadow = !isSoftwareGl;

    const tip = new THREE.Mesh(wingTipGeo, redAccentMat);
    tip.position.set(side * 1.94, 0.055, 0.15);
    tip.rotation.z = side * 0.22;

    const nav = new THREE.Mesh(navGeo, side > 0 ? beaconMat : greenNavMat);
    nav.position.set(side * 2.04, 0.085, 0.18);

    airframePivot.add(wing, tip, nav);
  }

  // Articulated Ailerons on wing trailing edges
  const aileronGeo = track(new THREE.BoxGeometry(0.74, 0.036, 0.18));
  const leftAileronPivot = new THREE.Group();
  leftAileronPivot.position.set(1.28, -0.01, -0.15);
  const lAil = new THREE.Mesh(aileronGeo, redAccentMat);
  lAil.position.z = -0.08;
  leftAileronPivot.add(lAil);

  const rightAileronPivot = new THREE.Group();
  rightAileronPivot.position.set(-1.28, -0.01, -0.15);
  const rAil = new THREE.Mesh(aileronGeo, redAccentMat);
  rAil.position.z = -0.08;
  rightAileronPivot.add(rAil);
  airframePivot.add(leftAileronPivot, rightAileronPivot);

  // Horizontal Tailplane + Elevator
  const hStabGeo = track(new THREE.BoxGeometry(1.36, 0.048, 0.36));
  const hStab = new THREE.Mesh(hStabGeo, fuselageMat);
  hStab.position.set(0, 0.12, -1.66);

  const elevatorGeo = track(new THREE.BoxGeometry(1.24, 0.032, 0.16));
  const elevatorPivot = new THREE.Group();
  elevatorPivot.position.set(0, 0.12, -1.84);
  const elevatorMesh = new THREE.Mesh(elevatorGeo, redAccentMat);
  elevatorMesh.position.z = -0.07;
  elevatorPivot.add(elevatorMesh);

  // Vertical Tail Fin + Rudder + Flashing Top Beacon
  const vFinGeo = track(new THREE.BoxGeometry(0.056, 0.62, 0.44));
  const vFin = new THREE.Mesh(vFinGeo, redAccentMat);
  vFin.position.set(0, 0.42, -1.64);
  vFin.rotation.x = -0.18;

  const rudderGeo = track(new THREE.BoxGeometry(0.042, 0.56, 0.18));
  const rudderPivot = new THREE.Group();
  rudderPivot.position.set(0, 0.42, -1.86);
  const rudderMesh = new THREE.Mesh(rudderGeo, fuselageMat);
  rudderMesh.position.z = -0.08;
  rudderPivot.add(rudderMesh);

  const beaconMesh = new THREE.Mesh(navGeo, beaconMat);
  beaconMesh.position.set(0, 0.74, -1.72);
  airframePivot.add(hStab, elevatorPivot, vFin, rudderPivot, beaconMesh);

  // Nose Spinner + 2-Blade Composite Propeller + High-RPM Blur Disc
  const propellerPivot = new THREE.Group();
  propellerPivot.position.set(0, 0.04, 1.34);

  const spinnerGeo = track(new THREE.ConeGeometry(0.145, 0.28, 14));
  spinnerGeo.rotateX(Math.PI / 2);
  const spinner = new THREE.Mesh(spinnerGeo, chromeMat);
  spinner.position.z = 0.08;

  const bladeGeo = track(new THREE.BoxGeometry(0.11, 0.92, 0.025));
  const tipPaintGeo = track(new THREE.BoxGeometry(0.115, 0.12, 0.028));
  const propBlade = new THREE.Mesh(bladeGeo, darkMetalMat);
  const tipTop = new THREE.Mesh(tipPaintGeo, redAccentMat);
  tipTop.position.y = 0.4;
  const tipBot = new THREE.Mesh(tipPaintGeo, redAccentMat);
  tipBot.position.y = -0.4;
  propellerPivot.add(spinner, propBlade, tipTop, tipBot);

  const propBlurGeo = track(new THREE.CircleGeometry(0.54, 24));
  const propBlurDisc = new THREE.Mesh(propBlurGeo, propBlurMat);
  propBlurDisc.position.set(0, 0.04, 1.36);

  airframePivot.add(propellerPivot, propBlurDisc);

  // Retractable Tricycle Landing Gear (struts + wheels)
  const landingGearGroup = new THREE.Group();
  const strutGeo = track(new THREE.CylinderGeometry(0.028, 0.024, 0.42, 8));
  const wheelGeo = track(new THREE.CylinderGeometry(0.135, 0.135, 0.08, 12));
  wheelGeo.rotateZ(Math.PI / 2);

  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(strutGeo, chromeMat);
    strut.position.set(side * 0.44, -0.24, 0.34);
    strut.rotation.z = side * 0.18;
    const wheel = new THREE.Mesh(wheelGeo, tireMat);
    wheel.position.set(side * 0.48, -0.44, 0.34);
    landingGearGroup.add(strut, wheel);
  }
  const noseStrut = new THREE.Mesh(strutGeo, chromeMat);
  noseStrut.position.set(0, -0.23, 0.95);
  const noseWheel = new THREE.Mesh(wheelGeo, tireMat);
  noseWheel.scale.setScalar(0.82);
  noseWheel.position.set(0, -0.44, 0.95);
  landingGearGroup.add(noseStrut, noseWheel);
  airframePivot.add(landingGearGroup);

  // Dynamic altitude-fading ground shadow
  const shadowGeo = track(new THREE.CircleGeometry(1.15, 20));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
  shadowDisc.renderOrder = 2;
  root.add(shadowDisc);

  return {
    root,
    airframePivot,
    propellerPivot,
    propBlurDisc,
    leftAileronPivot,
    rightAileronPivot,
    elevatorPivot,
    rudderPivot,
    landingGearGroup,
    beaconMesh,
    shadowDisc,
  };
}

export class PlaneHeroManager {
  public readonly root = new THREE.Group();
  public readonly rig: PlaneHeroRig;

  public x = 0;
  public y = 0.58;
  public z = 1.4;
  public vx = 0;
  public vy = 0;
  public vz = 0;
  public yaw = 0;
  public pitch = 0; // +pitch = nose UP (radians)
  public roll = 0; // +roll = bank RIGHT (radians)
  public throttle = 0.25;
  public airspeed = 0;
  public grounded = true;
  public stalling = false;
  public altitudeAgl = 0;

  private barrelRollRemaining = 0;
  private gearRetractRatio = 0;
  private propSpinPhase = 0;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(isSoftwareGl: boolean) {
    this.rig = buildPlaneHeroRig(isSoftwareGl, this.disposables);
    this.root.add(this.rig.root);
    this.root.visible = false;
  }

  public spawnAt(ax: number, az: number, getTerrainHeight: TerrainHeightSampler) {
    const gy = getTerrainHeight(ax, az);
    this.x = ax;
    this.z = az;
    this.y = gy + 0.58;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.pitch = 0;
    this.roll = 0;
    this.throttle = 0.25;
    this.airspeed = 0;
    this.grounded = true;
    this.stalling = false;
    this.altitudeAgl = 0;
    this.barrelRollRemaining = 0;
    this.gearRetractRatio = 0;
  }

  public resetLevelFlight(getTerrainHeight: TerrainHeightSampler) {
    const gy = getTerrainHeight(this.x, this.z);
    if (this.grounded || this.y - gy < 3) {
      this.y = gy + 0.58;
      this.pitch = 0;
      this.roll = 0;
      this.vy = 0;
      return;
    }
    this.pitch = 0.04;
    this.roll = 0;
    this.throttle = Math.max(this.throttle, 0.72);
    if (this.airspeed < 18) {
      this.airspeed = 18;
      this.vx = Math.sin(this.yaw) * 18;
      this.vz = Math.cos(this.yaw) * 18;
      this.vy = 0;
    }
  }

  public setThrottleAbsolute(val: number) {
    this.throttle = THREE.MathUtils.clamp(val, 0, 1);
  }

  public adjustThrottle(delta: number) {
    this.throttle = THREE.MathUtils.clamp(this.throttle + delta, 0, 1);
  }

  public triggerBarrelRoll(onNotify: (msg: string) => void) {
    if (this.grounded) {
      this.throttle = 1.0;
      onNotify('Full Takeoff Throttle Engaged!');
      return;
    }
    if (this.barrelRollRemaining <= 0.1) {
      this.barrelRollRemaining = Math.PI * 2;
      onNotify('Aileron Barrel Roll!');
    }
  }

  public step(
    ctx: ModeUpdateContext,
    throttleInput: number, // +1 W/Up, -1 S/Down
    bankRightInput: number, // +1 D/Right, -1 A/Left
    pitchUpHeld: boolean, // Space
    pitchDownHeld: boolean, // C or F
    afterburnerHeld: boolean, // Shift
  ): ModeStateSummary {
    const {
      dt,
      elapsedSec,
      getTerrainHeight,
      sampleBuildings,
      sampleTrees,
      onNotify,
    } = ctx;

    // 1. Throttle & Engine Thrust
    if (Math.abs(throttleInput) > 0.05) {
      this.throttle = THREE.MathUtils.clamp(this.throttle + throttleInput * dt * 0.55, 0, 1);
    }
    if (afterburnerHeld) {
      this.throttle = Math.min(1, this.throttle + dt * 0.85);
    }
    const effectiveThrottle = afterburnerHeld ? Math.max(this.throttle, 1.28) : this.throttle;

    // 2. Aerodynamic Angular Controls
    const pitchCmd = (pitchUpHeld ? 1 : 0) - (pitchDownHeld ? 1 : 0);
    const groundHeight = getTerrainHeight(this.x, this.z);
    const agl = Math.max(0, this.y - (groundHeight + 0.58));

    if (this.grounded) {
      // On runway/terrain: A/D steers nose via rudder/nosewheel, Space rotates for takeoff!
      const groundSpeed = Math.hypot(this.vx, this.vz);
      const steerAuth = THREE.MathUtils.clamp(groundSpeed / 6, 0.25, 1.2);
      this.yaw -= bankRightInput * 1.45 * steerAuth * dt;
      this.roll = THREE.MathUtils.lerp(this.roll, 0, Math.min(1, dt * 10));

      const targetGroundPitch =
        pitchUpHeld && groundSpeed > 8.5 ? 0.26 : pitchUpHeld ? 0.06 : 0;
      this.pitch = THREE.MathUtils.lerp(this.pitch, targetGroundPitch, Math.min(1, dt * 6));

      const fx = Math.sin(this.yaw);
      const fz = Math.cos(this.yaw);
      const forwardSpd = this.vx * fx + this.vz * fz;
      const thrustAccel = effectiveThrottle * 24.5;
      const brakeDrag = throttleInput < 0 ? 11.5 : 0.45;
      const nextForward = THREE.MathUtils.clamp(
        forwardSpd + (thrustAccel - brakeDrag - forwardSpd * 0.34) * dt,
        0,
        52,
      );
      this.vx = fx * nextForward;
      this.vz = fz * nextForward;
      this.vy = 0;

      // Rotate & liftoff once airspeed builds past stall margin (~11.5 m/s)
      if ((pitchUpHeld && nextForward > 10.2) || nextForward > 23.0) {
        this.grounded = false;
        this.pitch = Math.max(this.pitch, 0.19);
        this.vy = Math.max(2.6, nextForward * Math.sin(this.pitch));
        onNotify('Airborne! Wheels up!');
      }
    } else {
      // Full 3D Airborne Aerodynamics
      const speedControlScale = THREE.MathUtils.clamp(this.airspeed / 12, 0.35, 1.15);

      // Roll via A/D + self-righting dihedral stability when released
      if (Math.abs(bankRightInput) > 0.05) {
        this.roll += bankRightInput * 2.35 * speedControlScale * dt;
      } else {
        this.roll = THREE.MathUtils.lerp(this.roll, 0, Math.min(1, dt * 1.85));
      }
      this.roll = THREE.MathUtils.clamp(this.roll, -1.28, 1.28);

      // Coordinated Banked Turn: lift horizontal component turns heading smoothly
      const turnRate = -Math.sin(this.roll) * 1.32 * speedControlScale;
      const rudderAssist = -bankRightInput * 0.22;
      this.yaw += (turnRate + rudderAssist) * dt;

      // Pitch control & natural stall nose-drop
      const stallThreshold = 9.2;
      this.stalling = this.airspeed < stallThreshold && agl > 2.2;

      if (Math.abs(pitchCmd) > 0.05) {
        this.pitch += pitchCmd * 1.48 * speedControlScale * dt;
      } else if (this.stalling) {
        // Automatic nose-down stall recovery dip
        this.pitch = THREE.MathUtils.lerp(this.pitch, -0.35, Math.min(1, dt * 1.9));
      } else {
        // Slight longitudinal stability
        this.pitch = THREE.MathUtils.lerp(this.pitch, 0.015, Math.min(1, dt * 0.45));
      }
      this.pitch = THREE.MathUtils.clamp(this.pitch, -1.15, 1.15);

      // Nose unit vector in world coords
      const cosP = Math.cos(this.pitch);
      const dirX = Math.sin(this.yaw) * cosP;
      const dirY = Math.sin(this.pitch);
      const dirZ = Math.cos(this.yaw) * cosP;

      // Thrust, Wing Lift, Induced + Parasitic Drag, Gravity
      const curSpd = Math.hypot(this.vx, this.vy, this.vz);
      const thrustAcc = effectiveThrottle * 26.5;
      const airbrakeExtra = throttleInput < -0.1 && this.throttle < 0.08 ? 8.5 : 0;

      // Wing lift fights gravity proportional to forward speed & cos(roll)
      const liftFactor =
        THREE.MathUtils.clamp(curSpd / 13.5, 0, 1.45) * Math.max(0.25, Math.cos(this.roll));
      const liftUp = 9.81 * liftFactor * (1.0 + Math.max(-0.3, this.pitch * 0.9));

      // Align velocity toward nose heading (weathercock directional stability)
      const alignRate = Math.min(1, dt * (2.6 + curSpd * 0.08));
      const targetVx = dirX * curSpd;
      const targetVy = dirY * curSpd;
      const targetVz = dirZ * curSpd;

      this.vx = THREE.MathUtils.lerp(this.vx, targetVx, alignRate);
      this.vy = THREE.MathUtils.lerp(this.vy, targetVy, alignRate * 0.85);
      this.vz = THREE.MathUtils.lerp(this.vz, targetVz, alignRate);

      const dragCoeff = 0.014 + Math.abs(Math.sin(this.roll)) * 0.008;
      this.vx += (dirX * thrustAcc - this.vx * (dragCoeff * curSpd + airbrakeExtra * 0.05)) * dt;
      this.vy += (dirY * thrustAcc + liftUp - 9.81 - this.vy * dragCoeff * curSpd) * dt;
      this.vz += (dirZ * thrustAcc - this.vz * (dragCoeff * curSpd + airbrakeExtra * 0.05)) * dt;

      // Speed floor/ceiling
      const nextSpd = Math.hypot(this.vx, this.vy, this.vz);
      if (nextSpd > 58) {
        const cap = 58 / nextSpd;
        this.vx *= cap;
        this.vy *= cap;
        this.vz *= cap;
      }
    }

    // Integrate Position
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;

    // Obstacle push on low ground taxi / low-altitude passes
    const terrainFloor = getTerrainHeight(this.x, this.z) + 0.58;
    const obsPush =
      sampleBuildings(this.x, this.y, this.z, 1.45) ||
      sampleTrees(this.x, this.y, this.z, 0.95);
    if (obsPush) {
      this.x += obsPush.pushX;
      this.z += obsPush.pushZ;
      this.vx *= 0.65;
      this.vz *= 0.65;
      if (this.grounded) {
        this.vy = 0;
      }
    }

    // Touchdown & Takeoff Ground Contact Check
    const newGround = getTerrainHeight(this.x, this.z) + 0.58;
    if (this.y <= newGround) {
      this.y = newGround;
      if (!this.grounded) {
        this.grounded = true;
        this.stalling = false;
        this.roll = 0;
        this.pitch = 0;
        if (this.vy < -8.5) {
          // Firm bounce landing flare
          this.vx *= 0.72;
          this.vz *= 0.72;
          onNotify('Hard Landing!');
        }
        this.vy = 0;
      } else {
        this.vy = 0;
      }
    } else if (this.y - newGround > 1.25) {
      this.grounded = false;
    }

    // Ceiling clamp so plane always stays in sky dome play space
    const ceilingY = groundHeight + 250;
    if (this.y > ceilingY) {
      this.y = ceilingY;
      this.vy = Math.min(0, this.vy);
      this.pitch = Math.min(0, this.pitch);
    }

    this.airspeed = Math.hypot(this.vx, this.vy, this.vz);
    this.altitudeAgl = Math.max(0, this.y - (groundHeight + 0.58));

    // Barrel Roll spin overlay
    if (this.barrelRollRemaining > 0) {
      this.barrelRollRemaining = Math.max(0, this.barrelRollRemaining - dt * 7.8);
    }

    // Gear retract above 3.5m AGL
    const targetGear = !this.grounded && this.altitudeAgl > 3.5 ? 1 : 0;
    this.gearRetractRatio = THREE.MathUtils.lerp(
      this.gearRetractRatio,
      targetGear,
      Math.min(1, dt * 4.5),
    );
    this.rig.landingGearGroup.scale.set(
      1,
      Math.max(0.01, 1 - this.gearRetractRatio),
      Math.max(0.01, 1 - this.gearRetractRatio * 0.5),
    );
    this.rig.landingGearGroup.visible = this.gearRetractRatio < 0.96;

    // Propeller RPM + high-speed blur disc alpha
    const propRpmRate = 12 + effectiveThrottle * 52 + this.airspeed * 0.8;
    this.propSpinPhase += propRpmRate * dt;
    this.rig.propellerPivot.rotation.z = this.propSpinPhase;
    const blurMat = this.rig.propBlurDisc.material as THREE.MeshBasicMaterial;
    blurMat.opacity = THREE.MathUtils.clamp((effectiveThrottle - 0.15) * 0.85, 0.08, 0.78);

    // Control Surface Animations (Ailerons, Elevator, Rudder)
    this.rig.leftAileronPivot.rotation.x = THREE.MathUtils.clamp(bankRightInput * 0.48, -0.5, 0.5);
    this.rig.rightAileronPivot.rotation.x = THREE.MathUtils.clamp(-bankRightInput * 0.48, -0.5, 0.5);
    this.rig.elevatorPivot.rotation.x = THREE.MathUtils.clamp(-pitchCmd * 0.45, -0.5, 0.5);
    this.rig.rudderPivot.rotation.y = THREE.MathUtils.clamp(-bankRightInput * 0.42, -0.45, 0.45);

    // Flashing tail anti-collision beacon
    this.rig.beaconMesh.visible = Math.sin(elapsedSec * 7.5) > 0.25;

    // Compose World Transform (note -this.pitch lifts +Z nose toward +Y)
    this.rig.root.position.set(this.x, this.y, this.z);
    this.rig.airframePivot.rotation.set(
      -this.pitch,
      this.yaw,
      this.roll + this.barrelRollRemaining,
      'YXZ',
    );

    // Terrain shadow scale fades gently at high altitude
    this.rig.shadowDisc.position.set(0, groundHeight - this.y + 0.055, 0);
    const shScale = Math.max(0.35, 1.35 - this.altitudeAgl * 0.025);
    this.rig.shadowDisc.scale.setScalar(shScale);
    (this.rig.shadowDisc.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(
      0.34 - this.altitudeAgl * 0.008,
      0.04,
      0.34,
    );

    return {
      x: this.x,
      y: this.y,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      speed: this.airspeed,
      planeAirspeed: this.airspeed,
      planeThrottle: this.throttle,
      planeAltitudeAgl: this.altitudeAgl,
      planePitchDeg: Math.round((this.pitch * 180) / Math.PI),
      planeRollDeg: Math.round((this.roll * 180) / Math.PI),
      planeGrounded: this.grounded,
      planeStalling: this.stalling,
    };
  }

  public dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
