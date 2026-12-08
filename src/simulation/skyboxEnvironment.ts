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

function fbm2D(x: number, y: number, octaves = 5): number {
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
  skyTexture: THREE.CanvasTexture;
  envRenderTarget: THREE.WebGLRenderTarget;
  cloudLayer: THREE.Group;
  update: (elapsedSec: number) => void;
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
        data[idx + 3] = Math.round(alpha * 220);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a photorealistic sunlit equirectangular skybox with Rayleigh sky gradient,
 * solar corona, multi-octave cumulus & cirrus clouds, and ground bounce, then bakes
 * it via PMREMGenerator so water, ice, and brushed metal reflect the sky realistically.
 */
export function createSunlitSkyboxAndEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  sunDirection: THREE.Vector3,
  isSoftwareGl: boolean,
): SunlitSkyboxHandle {
  const width = isSoftwareGl ? 1024 : 1536;
  const height = isSoftwareGl ? 512 : 768;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const sunDir = sunDirection.clone().normalize();

  if (ctx) {
    const img = ctx.createImageData(width, height);
    const data = img.data;

    for (let py = 0; py < height; py++) {
      // Spherical theta (0 = zenith, PI = nadir)
      const v = py / (height - 1);
      const phi = v * Math.PI;
      const sinPhi = Math.sin(phi);
      const dirY = Math.cos(phi);

      for (let px = 0; px < width; px++) {
        const u = px / width;
        const theta = (u - 0.5) * Math.PI * 2;
        const dirX = sinPhi * Math.sin(theta);
        const dirZ = sinPhi * Math.cos(theta);

        const sunDot = clamp01(dirX * sunDir.x + dirY * sunDir.y + dirZ * sunDir.z);

        let r: number;
        let g: number;
        let b: number;

        if (dirY >= 0) {
          // Upper hemisphere: photorealistic daylight Rayleigh gradient
          const elev = Math.pow(dirY, 0.52);
          const horizonGlow = Math.pow(1 - dirY, 4.0);

          r = lerp(168, 28, elev) + horizonGlow * 55;
          g = lerp(214, 96, elev) + horizonGlow * 32;
          b = lerp(245, 198, elev) + horizonGlow * 10;

          // Warm solar Mie scattering near the sun azimuth
          const mieHalo = Math.pow(sunDot, 7) * 0.42;
          const corona = Math.pow(sunDot, 48) * 0.65;
          const sunDisc = sunDot > 0.9985 ? 1.0 : 0.0;
          r += mieHalo * 78 + corona * 90 + sunDisc * 120;
          g += mieHalo * 62 + corona * 82 + sunDisc * 115;
          b += mieHalo * 34 + corona * 60 + sunDisc * 95;

          // Seamless directional cloud projection in spherical space (no pole pinch seams)
          const invY = 1 / Math.max(0.14, dirY + 0.14);
          const cx = dirX * invY * 1.45;
          const cz = dirZ * invY * 1.45;

          // High wispy cirrus wisps
          const cirrusNoise = fbm2D(cx * 1.9 + 11.2, cz * 0.85 + 3.4, 4);
          const cirrusMask = clamp01((cirrusNoise - 0.56) * 3.1) * clamp01(dirY * 4.5);

          // Layered sunlit cumulus clouds across horizon & mid-sky
          const cumulusBase = fbm2D(cx * 0.92 + 2.5, cz * 0.92 + 7.1, 5);
          const cumulusDetail = fbm2D(cx * 2.6 + 15.0, cz * 2.6 + 1.8, 3);
          const cloudShape = cumulusBase * 0.78 + cumulusDetail * 0.22;
          const horizonFade = clamp01((dirY - 0.015) * 9.0) * clamp01(1.12 - dirY * 0.65);
          const cumulusAlpha = clamp01((cloudShape - 0.51) * 4.2) * horizonFade;

          // Cloud self-shadowing: lit sunward crown vs cool ambient underside
          const sunRim = clamp01(0.45 + sunDot * 0.55 + (cloudShape - 0.55) * 1.2);
          const cloudR = lerp(175, 255, sunRim) + mieHalo * 35;
          const cloudG = lerp(192, 252, sunRim) + mieHalo * 25;
          const cloudB = lerp(214, 248, sunRim) + mieHalo * 12;

          // Blend cirrus first, then dense cumulus
          r = lerp(r, 245, cirrusMask * 0.42);
          g = lerp(g, 248, cirrusMask * 0.42);
          b = lerp(b, 254, cirrusMask * 0.42);

          r = lerp(r, cloudR, cumulusAlpha * 0.88);
          g = lerp(g, cloudG, cumulusAlpha * 0.88);
          b = lerp(b, cloudB, cumulusAlpha * 0.88);
        } else {
          // Lower hemisphere ground bounce for realistic PBR reflections
          const depth = Math.pow(-dirY, 0.65);
          r = lerp(192, 62, depth);
          g = lerp(212, 82, depth);
          b = lerp(228, 98, depth);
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

  const skyTexture = new THREE.CanvasTexture(canvas);
  skyTexture.colorSpace = THREE.SRGBColorSpace;
  skyTexture.mapping = THREE.EquirectangularReflectionMapping;
  skyTexture.needsUpdate = true;

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
  const envRenderTarget = pmremGenerator.fromEquirectangular(skyTexture);
  pmremGenerator.dispose();

  scene.background = skyTexture;
  scene.environment = envRenderTarget.texture;
  scene.environmentIntensity = 1.15;

  // High-altitude drifting parallax cloud layer above the 1:1 terrain arena
  const cloudLayer = new THREE.Group();
  const spriteTex = createSoftCloudSpriteTexture();
  const cloudSprites: Array<{
    mesh: THREE.Mesh;
    baseX: number;
    baseZ: number;
    speed: number;
  }> = [];

  const cloudPlaneGeo = new THREE.PlaneGeometry(1, 1);
  cloudPlaneGeo.rotateX(-Math.PI / 2);

  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2 + 0.3;
    const dist = 28 + (i % 4) * 20;
    const w = 22 + (i % 5) * 8;
    const d = 14 + (i % 3) * 6;
    const mat = new THREE.MeshBasicMaterial({
      map: spriteTex,
      transparent: true,
      opacity: 0.38 + (i % 3) * 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(cloudPlaneGeo, mat);
    const bx = Math.cos(angle) * dist;
    const bz = Math.sin(angle) * dist;
    mesh.position.set(bx, 28 + (i % 4) * 3.5, bz);
    mesh.scale.set(w, 1, d);
    mesh.rotation.y = angle * 0.5;
    cloudLayer.add(mesh);
    cloudSprites.push({
      mesh,
      baseX: bx,
      baseZ: bz,
      speed: 0.45 + (i % 3) * 0.18,
    });
  }
  scene.add(cloudLayer);

  return {
    skyTexture,
    envRenderTarget,
    cloudLayer,
    update: (elapsedSec: number) => {
      for (let i = 0; i < cloudSprites.length; i++) {
        const c = cloudSprites[i];
        const drift = ((elapsedSec * c.speed + 85) % 170) - 85;
        c.mesh.position.x = c.baseX + drift * 0.45;
      }
    },
    dispose: () => {
      skyTexture.dispose();
      spriteTex.dispose();
      cloudPlaneGeo.dispose();
      envRenderTarget.dispose();
      scene.remove(cloudLayer);
    },
  };
}
