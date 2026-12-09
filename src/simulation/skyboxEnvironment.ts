import * as THREE from 'three';

function hash2D(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.04;
    amp *= 0.5;
  }
  return value;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface SunlitSkyboxHandle {
  skyDome: THREE.Mesh;
  cloudLayer: THREE.Group;
  update: (
    elapsedSec: number,
    timeOfDayHours: number,
    isWorldActive: boolean,
    cameraPos: THREE.Vector3,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    rimLight: THREE.DirectionalLight,
  ) => { nightFactor: number; sunElevation: number };
  dispose: () => void;
}

function createSoftCloudSpriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(256, 256);
    const data = img.data;
    for (let y = 0; y < 256; y++) {
      const ny = (y / 255) * 2 - 1;
      for (let x = 0; x < 256; x++) {
        const nx = (x / 255) * 2 - 1;
        const r = Math.hypot(nx, ny);
        const mask = clamp01(1 - r);
        const n = fbm2D(x * 0.025 + 4.1, y * 0.025 + 8.7, 4);
        const density = clamp01((mask * 0.95 + (n - 0.45) * 0.55) * mask);
        const alpha = Math.pow(density, 1.35);
        const idx = (y * 256 + x) * 4;
        data[idx] = 252;
        data[idx + 1] = 250;
        data[idx + 2] = 247;
        data[idx + 3] = Math.round(alpha * 215);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function bakePreBakedEnvTarget(
  pmrem: THREE.PMREMGenerator,
  zenithRgb: [number, number, number],
  horizonRgb: [number, number, number],
  groundRgb: [number, number, number],
  sunRgb: [number, number, number],
  sunDir: THREE.Vector3,
): THREE.WebGLRenderTarget {
  const width = 256;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(width, height);
    const data = img.data;
    for (let py = 0; py < height; py++) {
      const phi = (py / (height - 1)) * Math.PI;
      const sinPhi = Math.sin(phi);
      const dirY = Math.cos(phi);
      for (let px = 0; px < width; px++) {
        const theta = (px / width - 0.5) * Math.PI * 2;
        const dirX = sinPhi * Math.sin(theta);
        const dirZ = sinPhi * Math.cos(theta);
        const sunDot = clamp01(dirX * sunDir.x + dirY * sunDir.y + dirZ * sunDir.z);

        let r: number;
        let g: number;
        let b: number;
        if (dirY >= 0) {
          const t = Math.pow(dirY, 0.55);
          const halo = Math.pow(sunDot, 10) * 0.55 + Math.pow(sunDot, 48) * 0.85;
          r = lerp(horizonRgb[0], zenithRgb[0], t) + sunRgb[0] * halo;
          g = lerp(horizonRgb[1], zenithRgb[1], t) + sunRgb[1] * halo;
          b = lerp(horizonRgb[2], zenithRgb[2], t) + sunRgb[2] * halo;
        } else {
          const depth = Math.pow(-dirY, 0.65);
          r = lerp(horizonRgb[0] * 0.82, groundRgb[0], depth);
          g = lerp(horizonRgb[1] * 0.82, groundRgb[1], depth);
          b = lerp(horizonRgb[2] * 0.82, groundRgb[2], depth);
        }
        const idx = (py * width + px) * 4;
        data[idx] = Math.min(255, Math.max(0, Math.round(r)));
        data[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
        data[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  const rt = pmrem.fromEquirectangular(tex);
  tex.dispose();
  return rt;
}

const SKY_VERT_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SKY_FRAG_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform float uDayWeight;
  uniform float uSunsetWeight;
  uniform float uNightWeight;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundBounceColor;
  uniform vec3 uSunColor;
  varying vec3 vWorldDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p *= 2.05;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float y = dir.y;
    vec3 sunD = normalize(uSunDir);
    float sunDot = max(0.0, dot(dir, sunD));
    float moonDot = max(0.0, dot(dir, -sunD));

    vec3 col;
    if (y >= 0.0) {
      float elev = pow(y, 0.52);
      col = mix(uHorizonColor, uZenithColor, elev);

      // Golden sunset directional band near horizon
      float horizonRim = pow(1.0 - y, 3.8);
      col += vec3(0.95, 0.42, 0.16) * (uSunsetWeight * horizonRim * (0.45 + 0.55 * sunDot));

      // Sun Mie corona + crisp sun disc when sun is near/above horizon
      float sunVis = smoothstep(-0.12, 0.08, sunD.y);
      float mieHalo = pow(sunDot, 7.0) * 0.45 * sunVis;
      float corona = pow(sunDot, 64.0) * 0.85 * sunVis;
      float sunDisc = smoothstep(0.9986, 0.9994, sunDot) * sunVis;
      col += uSunColor * (mieHalo + corona + sunDisc * 2.4);

      // Moon disc & cool lunar glow on opposite side during dusk/night
      float moonVis = smoothstep(0.15, -0.05, sunD.y);
      float moonGlow = pow(moonDot, 16.0) * 0.25 * moonVis;
      float moonDisc = smoothstep(0.9991, 0.9995, moonDot) * moonVis;
      col += vec3(0.75, 0.86, 1.0) * (moonGlow + moonDisc * 1.45);

      // Procedural volumetric-feel cloud deck
      float invY = 1.0 / max(0.12, y + 0.12);
      vec2 cloudUv = dir.xz * invY * 1.25 + vec2(uTime * 0.012, uTime * 0.005);
      float cShape = fbm(cloudUv * 1.1) * 0.72 + fbm(cloudUv * 2.8 + 4.3) * 0.28;
      float hFade = smoothstep(0.01, 0.13, y) * clamp(1.15 - y * 0.6, 0.0, 1.0);
      float cAlpha = smoothstep(0.50, 0.74, cShape) * hFade * (0.85 - uNightWeight * 0.48);

      vec3 dayCloud = mix(vec3(0.72, 0.78, 0.86), vec3(1.0, 0.98, 0.95), 0.5 + 0.5 * sunDot);
      vec3 sunsetCloud = mix(vec3(0.45, 0.28, 0.36), vec3(1.0, 0.62, 0.32), pow(sunDot, 2.0) * 0.8 + 0.2);
      vec3 nightCloud = mix(vec3(0.06, 0.09, 0.16), vec3(0.24, 0.32, 0.48), pow(moonDot, 3.0));
      vec3 cloudCol = dayCloud * uDayWeight + sunsetCloud * uSunsetWeight + nightCloud * uNightWeight;
      col = mix(col, cloudCol, cAlpha);
    } else {
      float depth = pow(-y, 0.6);
      col = mix(uHorizonColor * 0.85, uGroundBounceColor, depth);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Scratch color instances (zero per-frame allocations)
const _zenithCol = new THREE.Color();
const _horizonCol = new THREE.Color();
const _groundBounceCol = new THREE.Color();
const _sunCol = new THREE.Color();
const _hemiSkyCol = new THREE.Color();
const _hemiGroundCol = new THREE.Color();
const _rimCol = new THREE.Color();
const _fogDayCol = new THREE.Color('#cfe5f5');
const _fogSunsetCol = new THREE.Color('#e89976');
const _fogNightCol = new THREE.Color('#0f1930');
const _sunVec = new THREE.Vector3();
const _moonVec = new THREE.Vector3();
const _cloudSpriteTint = new THREE.Color();

const _dayZenith = new THREE.Color('#1c60c6');
const _dayHorizon = new THREE.Color('#a8d6f5');
const _dayGround = new THREE.Color('#3e5262');
const _daySun = new THREE.Color('#fff5dd');

const _sunsetZenith = new THREE.Color('#2d255e');
const _sunsetHorizon = new THREE.Color('#f58e58');
const _sunsetGround = new THREE.Color('#2c2533');
const _sunsetSun = new THREE.Color('#ff8c3a');

const _nightZenith = new THREE.Color('#050914');
const _nightHorizon = new THREE.Color('#12203b');
const _nightGround = new THREE.Color('#060a14');
const _nightSun = new THREE.Color('#64748b');

export function createSunlitSkyboxAndEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  initialSunDirection: THREE.Vector3,
  isSoftwareGl: boolean,
): SunlitSkyboxHandle {
  // 1. Pre-bake 3 lightweight PMREM cubemaps (Day / Sunset / Night) once at startup
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const sunNorm = initialSunDirection.clone().normalize();
  const envDay = bakePreBakedEnvTarget(
    pmrem,
    [28, 96, 198],
    [168, 214, 245],
    [62, 82, 98],
    [130, 115, 85],
    sunNorm,
  );
  const envSunset = bakePreBakedEnvTarget(
    pmrem,
    [45, 37, 94],
    [245, 142, 88],
    [44, 37, 51],
    [155, 85, 35],
    new THREE.Vector3(-0.85, 0.14, 0.42).normalize(),
  );
  const envNight = bakePreBakedEnvTarget(
    pmrem,
    [5, 9, 20],
    [18, 32, 59],
    [6, 10, 20],
    [35, 50, 75],
    new THREE.Vector3(0.4, 0.65, -0.45).normalize(),
  );
  pmrem.dispose();

  scene.environment = envDay.texture;
  scene.environmentIntensity = 1.05;

  // 2. Dynamic GLSL Atmospheric Sky Dome
  const skyGeo = new THREE.SphereGeometry(1850, isSoftwareGl ? 24 : 32, isSoftwareGl ? 14 : 20);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT_SHADER,
    fragmentShader: SKY_FRAG_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunNorm.clone() },
      uTime: { value: 0 },
      uDayWeight: { value: 1 },
      uSunsetWeight: { value: 0 },
      uNightWeight: { value: 0 },
      uZenithColor: { value: _dayZenith.clone() },
      uHorizonColor: { value: _dayHorizon.clone() },
      uGroundBounceColor: { value: _dayGround.clone() },
      uSunColor: { value: _daySun.clone() },
    },
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  scene.add(skyDome);

  // 3. Starfield Dome (fades in during dusk/night)
  const starCount = isSoftwareGl ? 220 : 420;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = hash2D(i * 1.13, 3.7) * Math.PI * 2;
    const elev = 0.08 + Math.pow(hash2D(i * 2.41, 9.1), 0.72) * 1.42;
    const r = 1720;
    starPos[i * 3] = Math.cos(elev) * Math.sin(theta) * r;
    starPos[i * 3 + 1] = Math.sin(elev) * r;
    starPos[i * 3 + 2] = Math.cos(elev) * Math.cos(theta) * r;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: '#e2ecff',
    size: 7.5,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.frustumCulled = false;
  starPoints.renderOrder = -9;
  skyDome.add(starPoints);

  // 4. High-altitude parallax drifting clouds
  const cloudLayer = new THREE.Group();
  const spriteTex = createSoftCloudSpriteTexture();
  const cloudSprites: Array<{
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    baseX: number;
    baseZ: number;
    speed: number;
    baseOpacity: number;
  }> = [];

  const cloudPlaneGeo = new THREE.PlaneGeometry(1, 1);
  cloudPlaneGeo.rotateX(-Math.PI / 2);

  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2 + 0.3;
    const dist = 36 + (i % 4) * 26;
    const w = 24 + (i % 5) * 9;
    const d = 15 + (i % 3) * 6;
    const baseOpacity = 0.34 + (i % 3) * 0.08;
    const mat = new THREE.MeshBasicMaterial({
      map: spriteTex,
      color: '#ffffff',
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(cloudPlaneGeo, mat);
    const bx = Math.cos(angle) * dist;
    const bz = Math.sin(angle) * dist;
    mesh.position.set(bx, 48 + (i % 4) * 5.5, bz);
    mesh.scale.set(w, 1, d);
    mesh.rotation.y = angle * 0.5;
    cloudLayer.add(mesh);
    cloudSprites.push({
      mesh,
      mat,
      baseX: bx,
      baseZ: bz,
      speed: 0.45 + (i % 3) * 0.18,
      baseOpacity,
    });
  }
  scene.add(cloudLayer);

  let currentEnvTier: 'day' | 'sunset' | 'night' = 'day';

  return {
    skyDome,
    cloudLayer,
    update: (
      elapsedSec,
      timeOfDayHours,
      isWorldActive,
      cameraPos,
      sunLight,
      hemiLight,
      rimLight,
    ) => {
      // Orbit solar vector across 24-hour clock: 06:00 sunrise East, 12:00 zenith, 18:00 sunset West, 00:00 nadir
      const wrappedHour = ((timeOfDayHours % 24) + 24) % 24;
      const hourAngle = ((wrappedHour - 6) / 24) * Math.PI * 2;
      _sunVec.set(Math.cos(hourAngle) * 0.88, Math.sin(hourAngle), 0.42).normalize();
      _moonVec.copy(_sunVec).negate();

      const sunY = _sunVec.y;
      const sunsetWeight = Math.exp(-Math.pow((sunY - 0.04) / 0.21, 2));
      const nightWeight = clamp01((-sunY + 0.05) / 0.28);
      const dayWeight = clamp01(1 - nightWeight - sunsetWeight * 0.72);
      const weightSum = Math.max(0.001, dayWeight + sunsetWeight + nightWeight);
      const dw = dayWeight / weightSum;
      const sw = sunsetWeight / weightSum;
      const nw = nightWeight / weightSum;

      if (!isWorldActive) {
        skyDome.visible = false;
        cloudLayer.visible = false;
        sunLight.position.set(24, 34, 28);
        sunLight.color.set('#fff8eb');
        sunLight.intensity = 2.15;
        hemiLight.color.set('#ffffff');
        hemiLight.groundColor.set('#cbd5e1');
        hemiLight.intensity = 0.95;
        rimLight.color.set('#93c5fd');
        rimLight.intensity = 0.45;
        if (currentEnvTier !== 'day') {
          currentEnvTier = 'day';
          scene.environment = envDay.texture;
        }
        scene.environmentIntensity = 0.9;
        return { nightFactor: 0, sunElevation: 0.6 };
      }

      skyDome.visible = true;
      cloudLayer.visible = true;
      skyDome.position.set(cameraPos.x, 0, cameraPos.z);

      // Update GLSL sky uniforms
      skyMat.uniforms.uSunDir.value.copy(_sunVec);
      skyMat.uniforms.uTime.value = elapsedSec;
      skyMat.uniforms.uDayWeight.value = dw;
      skyMat.uniforms.uSunsetWeight.value = sw;
      skyMat.uniforms.uNightWeight.value = nw;

      _zenithCol
        .setRGB(
          _dayZenith.r * dw + _sunsetZenith.r * sw + _nightZenith.r * nw,
          _dayZenith.g * dw + _sunsetZenith.g * sw + _nightZenith.g * nw,
          _dayZenith.b * dw + _sunsetZenith.b * sw + _nightZenith.b * nw,
        );
      _horizonCol
        .setRGB(
          _dayHorizon.r * dw + _sunsetHorizon.r * sw + _nightHorizon.r * nw,
          _dayHorizon.g * dw + _sunsetHorizon.g * sw + _nightHorizon.g * nw,
          _dayHorizon.b * dw + _sunsetHorizon.b * sw + _nightHorizon.b * nw,
        );
      _groundBounceCol
        .setRGB(
          _dayGround.r * dw + _sunsetGround.r * sw + _nightGround.r * nw,
          _dayGround.g * dw + _sunsetGround.g * sw + _nightGround.g * nw,
          _dayGround.b * dw + _sunsetGround.b * sw + _nightGround.b * nw,
        );
      _sunCol
        .setRGB(
          _daySun.r * dw + _sunsetSun.r * sw + _nightSun.r * nw,
          _daySun.g * dw + _sunsetSun.g * sw + _nightSun.g * nw,
          _daySun.b * dw + _sunsetSun.b * sw + _nightSun.b * nw,
        );

      skyMat.uniforms.uZenithColor.value.copy(_zenithCol);
      skyMat.uniforms.uHorizonColor.value.copy(_horizonCol);
      skyMat.uniforms.uGroundBounceColor.value.copy(_groundBounceCol);
      skyMat.uniforms.uSunColor.value.copy(_sunCol);

      // Twinkling stars at night
      starMat.opacity = clamp01((nw - 0.25) / 0.6) * (0.86 + Math.sin(elapsedSec * 1.9) * 0.14);
      starPoints.visible = starMat.opacity > 0.02;

      // Directional sunlight (or cool moonlight when sun has set!)
      const followX = cameraPos.x;
      const followZ = cameraPos.z;
      if (sunY >= 0.02) {
        const sunElev = Math.max(0.08, sunY);
        sunLight.position.set(
          followX + _sunVec.x * 58,
          Math.max(8, sunElev * 65),
          followZ + _sunVec.z * 58,
        );
        sunLight.target.position.set(followX, 0, followZ);
        sunLight.target.updateMatrixWorld();
        sunLight.color.setRGB(
          lerp(1.0, 1.0, dw),
          lerp(0.62, 0.96, clamp01(sunY * 3.2)),
          lerp(0.36, 0.9, clamp01(sunY * 3.0)),
        );
        sunLight.intensity = lerp(1.35, 2.35, clamp01(sunY * 2.5));
      } else {
        const moonElev = Math.max(0.24, _moonVec.y);
        sunLight.position.set(
          followX + _moonVec.x * 54,
          moonElev * 58,
          followZ + _moonVec.z * 54,
        );
        sunLight.target.position.set(followX, 0, followZ);
        sunLight.target.updateMatrixWorld();
        sunLight.color.set('#8ab4f8');
        sunLight.intensity = lerp(0.55, 0.72, nw);
      }

      // Dynamic Hemisphere & Rim Lights
      _hemiSkyCol.setRGB(
        0.85 * dw + 0.96 * sw + 0.22 * nw,
        0.94 * dw + 0.65 * sw + 0.32 * nw,
        1.0 * dw + 0.56 * sw + 0.54 * nw,
      );
      _hemiGroundCol.setRGB(
        0.36 * dw + 0.32 * sw + 0.09 * nw,
        0.4 * dw + 0.24 * sw + 0.11 * nw,
        0.44 * dw + 0.28 * sw + 0.17 * nw,
      );
      hemiLight.color.copy(_hemiSkyCol);
      hemiLight.groundColor.copy(_hemiGroundCol);
      hemiLight.intensity = 0.88 * dw + 0.65 * sw + 0.42 * nw;

      _rimCol.setRGB(
        0.58 * dw + 1.0 * sw + 0.35 * nw,
        0.77 * dw + 0.58 * sw + 0.54 * nw,
        0.99 * dw + 0.44 * sw + 0.85 * nw,
      );
      rimLight.color.copy(_rimCol);
      rimLight.intensity = 0.48 * dw + 0.68 * sw + 0.36 * nw;

      // Sync fog color & scene environment IBL cubemap smoothly
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setRGB(
          _fogDayCol.r * dw + _fogSunsetCol.r * sw + _fogNightCol.r * nw,
          _fogDayCol.g * dw + _fogSunsetCol.g * sw + _fogNightCol.g * nw,
          _fogDayCol.b * dw + _fogSunsetCol.b * sw + _fogNightCol.b * nw,
        );
      }

      const desiredTier: 'day' | 'sunset' | 'night' =
        nw > 0.55 ? 'night' : sw > 0.36 ? 'sunset' : 'day';
      if (desiredTier !== currentEnvTier) {
        currentEnvTier = desiredTier;
        scene.environment =
          desiredTier === 'night'
            ? envNight.texture
            : desiredTier === 'sunset'
              ? envSunset.texture
              : envDay.texture;
      }
      scene.environmentIntensity = 1.08 * dw + 0.92 * sw + 0.55 * nw;

      // Animate & tint drifting 3D cloud deck
      _cloudSpriteTint.setRGB(
        1.0 * dw + 1.0 * sw + 0.24 * nw,
        1.0 * dw + 0.72 * sw + 0.31 * nw,
        1.0 * dw + 0.58 * sw + 0.48 * nw,
      );
      cloudLayer.position.set(cameraPos.x * 0.45, 0, cameraPos.z * 0.45);
      for (let i = 0; i < cloudSprites.length; i++) {
        const c = cloudSprites[i];
        const drift = ((elapsedSec * c.speed + 85) % 170) - 85;
        c.mesh.position.x = c.baseX + drift * 0.45;
        c.mat.color.copy(_cloudSpriteTint);
        c.mat.opacity = c.baseOpacity * (1.0 - nw * 0.52);
      }

      return { nightFactor: nw, sunElevation: sunY };
    },
    dispose: () => {
      skyGeo.dispose();
      skyMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      spriteTex.dispose();
      cloudPlaneGeo.dispose();
      for (const c of cloudSprites) c.mat.dispose();
      envDay.dispose();
      envSunset.dispose();
      envNight.dispose();
      scene.remove(skyDome);
      scene.remove(cloudLayer);
    },
  };
}
