import * as THREE from 'three';
import type { WorldNode } from '../types/world';

export interface AnimatedFixtureRef {
  node: WorldNode;
  group: THREE.Group;
  spinner: THREE.Object3D;
  secondarySpinner?: THREE.Object3D;
  glowRing: THREE.Mesh;
}

/**
 * Builds 1:1 scale world fixtures:
 * - Starting Aquifer Well: Stone & brass origin wellhead where water begins.
 * - Phase Stations: Flush IN-GROUND octagonal transformer chambers set directly into
 *   the terrain (water rolls smoothly right into them to choose Water / Ice / Cloud).
 */
function createStoneMasonryTexture(
  baseHex: string,
  mortarHex: string,
  rows = 6,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = mortarHex;
  ctx.fillRect(0, 0, 128, 128);
  const rh = 128 / rows;
  const cols = 4;
  const cw = 128 / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const bx = col * cw + off + 2;
      const by = r * rh + 2;
      const shade = ((Math.sin(r * 13.7 + col * 29.3) * 43758.5) % 1 + 1) % 1;
      ctx.fillStyle = baseHex;
      ctx.fillRect(bx, by, cw - 4, rh - 4);
      ctx.fillStyle = shade > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.12)';
      ctx.fillRect(bx, by, cw - 4, rh - 4);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBrushedMetalTexture(baseHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 2) {
    const alpha = (Math.sin(y * 1.7) * 0.5 + 0.5) * 0.09;
    ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
    ctx.fillRect(0, y, 128, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const SHARED_MASONRY_TEX = createStoneMasonryTexture('#64748b', '#334155', 5);
const SHARED_SLATE_TEX = createStoneMasonryTexture('#334155', '#1e293b', 4);
const SHARED_STEEL_TEX = createBrushedMetalTexture('#cbd5e1');

export function buildCompositeFixtures(
  nodes: WorldNode[],
  targetGroup: THREE.Group,
  getTerrainHeight: (x: number, z: number) => number,
  isSoftwareGl: boolean,
): AnimatedFixtureRef[] {
  while (targetGroup.children.length > 0) {
    const child = targetGroup.children[0];
    targetGroup.remove(child);
  }

  const animated: AnimatedFixtureRef[] = [];

  const masonryMat = new THREE.MeshStandardMaterial({
    map: SHARED_MASONRY_TEX,
    color: '#cbd5e1',
    roughness: 0.88,
    metalness: 0.08,
  });
  const slateBaseMat = new THREE.MeshStandardMaterial({
    map: SHARED_SLATE_TEX,
    color: '#94a3b8',
    roughness: 0.72,
    metalness: 0.35,
  });
  const recessFloorMat = new THREE.MeshStandardMaterial({
    color: '#0b1322',
    roughness: 0.45,
    metalness: 0.65,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    map: SHARED_STEEL_TEX,
    color: '#d4a359',
    roughness: 0.28,
    metalness: 0.85,
  });
  const brushedSteelMat = new THREE.MeshStandardMaterial({
    map: SHARED_STEEL_TEX,
    color: '#94a3b8',
    roughness: 0.32,
    metalness: 0.82,
  });

  for (const node of nodes) {
    const g = new THREE.Group();
    const groundY = getTerrainHeight(node.x, node.z);
    g.position.set(node.x, groundY, node.z);

    if (node.type === 'well') {
      // Starting Aquifer Well (origin spawn only)
      const plinth = new THREE.Mesh(
        new THREE.CylinderGeometry(0.92, 1.02, 0.16, 24),
        slateBaseMat,
      );
      plinth.position.y = 0.08;
      plinth.receiveShadow = true;
      plinth.castShadow = true;
      g.add(plinth);

      const wall = new THREE.Mesh(
        new THREE.CylinderGeometry(0.76, 0.8, 0.56, 24, 1, true),
        masonryMat,
      );
      wall.position.y = 0.38;
      wall.castShadow = true;
      wall.receiveShadow = true;
      g.add(wall);

      const coping = new THREE.Mesh(
        new THREE.TorusGeometry(0.76, 0.09, 10, 28),
        masonryMat,
      );
      coping.rotation.x = Math.PI / 2;
      coping.position.y = 0.64;
      coping.castShadow = true;
      g.add(coping);

      const wellWater = new THREE.Mesh(
        new THREE.CircleGeometry(0.68, 24),
        new THREE.MeshPhysicalMaterial({
          color: '#22d3ee',
          emissive: '#0891b2',
          emissiveIntensity: 0.42,
          roughness: 0.06,
          metalness: 0.05,
          clearcoat: 1.0,
          envMapIntensity: 1.8,
          transmission: isSoftwareGl ? 0 : 0.35,
        }),
      );
      wellWater.rotation.x = -Math.PI / 2;
      wellWater.position.y = 0.52;
      g.add(wellWater);

      const postGeo = new THREE.CylinderGeometry(0.045, 0.055, 1.48, 10);
      const postL = new THREE.Mesh(postGeo, brassMat);
      postL.position.set(-0.72, 1.24, 0);
      postL.castShadow = true;
      const postR = postL.clone();
      postR.position.set(0.72, 1.24, 0);
      g.add(postL, postR);

      const beam = new THREE.Mesh(
        new THREE.BoxGeometry(1.66, 0.09, 0.11),
        brassMat,
      );
      beam.position.set(0, 1.96, 0);
      beam.castShadow = true;
      g.add(beam);

      const pulley = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.14, 0.06, 16),
        brushedSteelMat,
      );
      pulley.rotation.z = Math.PI / 2;
      pulley.position.set(0, 1.82, 0);
      g.add(pulley);

      const spinner = new THREE.Mesh(
        new THREE.TorusGeometry(0.42, 0.028, 10, 28),
        new THREE.MeshStandardMaterial({
          color: '#67e8f9',
          emissive: '#06b6d4',
          emissiveIntensity: 0.9,
          roughness: 0.2,
          metalness: 0.2,
        }),
      );
      spinner.rotation.x = Math.PI / 2;
      spinner.position.y = 0.78;
      g.add(spinner);

      const glowRing = new THREE.Mesh(
        new THREE.RingGeometry(1.06, 1.16, 32),
        new THREE.MeshBasicMaterial({
          color: '#22d3ee',
          transparent: true,
          opacity: 0.45,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        }),
      );
      glowRing.rotation.x = -Math.PI / 2;
      glowRing.position.y = 0.065;
      glowRing.renderOrder = 2;
      g.add(glowRing);

      animated.push({ node, group: g, spinner, glowRing });
    } else {
      // IN-GROUND PHASE STATION (flush with terrain, tri-phase selectable pad)
      // 1. Beveled octagonal ground collar embedded cleanly into terrain
      const outerCollar = new THREE.Mesh(
        new THREE.CylinderGeometry(1.38, 1.52, 0.14, 8),
        slateBaseMat,
      );
      outerCollar.position.y = 0.045;
      outerCollar.receiveShadow = true;
      g.add(outerCollar);

      // 2. Recessed dark steel chamber basin floor
      const basinFloor = new THREE.Mesh(
        new THREE.CylinderGeometry(1.12, 1.12, 0.04, 24),
        recessFloorMat,
      );
      basinFloor.position.y = 0.118;
      basinFloor.receiveShadow = true;
      g.add(basinFloor);

      // 3. Brushed steel beveled ground rim torus
      const groundRim = new THREE.Mesh(
        new THREE.TorusGeometry(1.24, 0.055, 10, 8),
        brushedSteelMat,
      );
      groundRim.rotation.x = Math.PI / 2;
      groundRim.rotation.z = Math.PI / 8;
      groundRim.position.y = 0.135;
      g.add(groundRim);

      // 4-6. Three inlaid ground phase conduit arcs: Water (Cyan), Ice (Sky), Cloud (White-Silver)
      const sectorColors = ['#06b6d4', '#7dd3fc', '#f1f5f9'];
      for (let s = 0; s < 3; s++) {
        const arc = new THREE.Mesh(
          new THREE.RingGeometry(0.45, 0.96, 14, 1, (s * Math.PI * 2) / 3 + 0.14, (Math.PI * 2) / 3 - 0.28),
          new THREE.MeshStandardMaterial({
            color: sectorColors[s],
            emissive: sectorColors[s],
            emissiveIntensity: 0.72,
            roughness: 0.25,
            metalness: 0.2,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
          }),
        );
        arc.rotation.x = -Math.PI / 2;
        arc.position.y = 0.148;
        g.add(arc);
      }

      // 7. Central flush inductive core disc
      const spinner = new THREE.Mesh(
        new THREE.TorusGeometry(0.32, 0.028, 8, 24),
        new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: '#0ea5e9',
          emissiveIntensity: 0.95,
          roughness: 0.2,
          metalness: 0.5,
        }),
      );
      spinner.rotation.x = Math.PI / 2;
      spinner.position.y = 0.16;
      g.add(spinner);

      // 8. Low-profile ground beacon ring
      const glowRing = new THREE.Mesh(
        new THREE.RingGeometry(1.42, 1.54, 32),
        new THREE.MeshBasicMaterial({
          color: '#38bdf8',
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        }),
      );
      glowRing.rotation.x = -Math.PI / 2;
      glowRing.position.y = 0.07;
      glowRing.renderOrder = 2;
      g.add(glowRing);

      animated.push({ node, group: g, spinner, glowRing });
    }

    targetGroup.add(g);
  }

  return animated;
}
