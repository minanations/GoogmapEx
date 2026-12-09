import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { buildToonDashRig } from '../simulation/cartoonHero';
import {
  buildAccuratePikminModel,
  buildOlimarRig,
  buildPlatformHeroRig,
} from '../simulation/characterModes';
import { buildPizzaHeroRig } from '../simulation/pizzaHero';
import { buildMarioHeroRig } from '../simulation/marioHero';
import { buildPlaneHeroRig } from '../simulation/planeHero';
import { buildArticulatedHumanRig } from '../simulation/realisticHumanAndCars';
import {
  buildCastleKnightRig,
  createKeyBadgeTexture,
} from '../simulation/tileHopperHero';
import {
  CHARACTER_RING_ITEMS,
  type CharacterRingItem,
  type PlayableCharacterId,
} from '../types/world';

interface CharacterRingModalProps {
  isOpen: boolean;
  activeCharacter: PlayableCharacterId;
  themeMode: 'light' | 'dark';
  onSelectCharacter: (id: PlayableCharacterId) => void;
  onClose: () => void;
}

const RING_RADIUS = 3.25;

// Pre-allocated math helpers (zero GC allocations inside renderLoop)
const _scaleVec = new THREE.Vector3();
const _hitCenter = new THREE.Vector3();

function createStudioFloorTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
    if (isDark) {
      grad.addColorStop(0, '#1e293b');
      grad.addColorStop(0.55, '#111a2e');
      grad.addColorStop(1, '#0b1120');
    } else {
      grad.addColorStop(0, '#e8f3ff');
      grad.addColorStop(0.55, '#f4f9ff');
      grad.addColorStop(1, '#ffffff');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawWavyPlate(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  amp: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + 22, y);
  ctx.quadraticCurveTo(x + w * 0.5, y - amp, x + w - 22, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + 22);
  ctx.quadraticCurveTo(x + w + amp, y + h * 0.5, x + w, y + h - 22);
  ctx.quadraticCurveTo(x + w, y + h, x + w - 22, y + h);
  ctx.quadraticCurveTo(x + w * 0.5, y + h + amp, x + 22, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - 22);
  ctx.quadraticCurveTo(x - amp, y + h * 0.5, x, y + 22);
  ctx.quadraticCurveTo(x, y, x + 22, y);
  ctx.closePath();
}

function createNameplateTexture(
  item: CharacterRingItem,
  isDark: boolean,
  isCurrent: boolean,
  isFocused: boolean,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 384, 128);

    const padX = 18;
    const padY = 18;
    const w = 384 - padX * 2;
    const h = 128 - padY * 2;

    ctx.save();
    ctx.shadowColor = isDark ? 'rgba(0,0,0,0.55)' : 'rgba(15,23,42,0.16)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;
    drawWavyPlate(ctx, padX, padY, w, h, 7);
    ctx.fillStyle = isDark ? '#131d33' : '#ffffff';
    ctx.fill();
    ctx.restore();

    drawWavyPlate(ctx, padX, padY, w, h, 7);
    const strokeGrad = ctx.createLinearGradient(padX, padY, padX + w, padY + h);
    if (isFocused) {
      strokeGrad.addColorStop(0, '#ff6b1a');
      strokeGrad.addColorStop(1, '#e11d48');
    } else if (isDark) {
      strokeGrad.addColorStop(0, '#64748b');
      strokeGrad.addColorStop(1, '#1e293b');
    } else {
      strokeGrad.addColorStop(0, '#cbd5e1');
      strokeGrad.addColorStop(1, '#ffffff');
    }
    ctx.strokeStyle = strokeGrad;
    ctx.lineWidth = isFocused ? 5.5 : 4;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
    ctx.font = '800 32px "Space Grotesk", system-ui, sans-serif';
    ctx.fillText(item.name, 192, 50);

    ctx.fillStyle = isCurrent ? '#f97316' : isDark ? '#38bdf8' : '#0284c7';
    ctx.font = '700 20px "Plus Jakarta Sans", system-ui, sans-serif';
    const sub = isCurrent ? `Active · ${item.subtitle}` : item.subtitle;
    ctx.fillText(sub, 192, 86);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function freezeStaticMeshes(root: THREE.Object3D, dynamicSet: Set<THREE.Object3D>) {
  root.traverse((obj) => {
    if (!dynamicSet.has(obj)) {
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    }
  });
}

export function CharacterRingModal({
  isOpen,
  activeCharacter,
  themeMode,
  onSelectCharacter,
  onClose,
}: CharacterRingModalProps) {
  const [focusedId, setFocusedId] = useState<PlayableCharacterId>(activeCharacter);
  const focusedIdRef = useRef<PlayableCharacterId>(activeCharacter);
  focusedIdRef.current = focusedId;

  const activeCharRef = useRef<PlayableCharacterId>(activeCharacter);
  activeCharRef.current = activeCharacter;

  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const themeRef = useRef<'light' | 'dark'>(themeMode);
  themeRef.current = themeMode;

  const onSelectCharRef = useRef(onSelectCharacter);
  onSelectCharRef.current = onSelectCharacter;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (isOpen) {
      setFocusedId(activeCharacter);
    }
  }, [isOpen, activeCharacter]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        onClose();
        return;
      }
      const idx = CHARACTER_RING_ITEMS.findIndex((c) => c.id === focusedId);
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = CHARACTER_RING_ITEMS[(idx + 1) % CHARACTER_RING_ITEMS.length];
        setFocusedId(next.id);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev =
          CHARACTER_RING_ITEMS[
            (idx - 1 + CHARACTER_RING_ITEMS.length) % CHARACTER_RING_ITEMS.length
          ];
        setFocusedId(prev.id);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onSelectCharacter(focusedId);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, focusedId, onSelectCharacter, onClose]);

  const sceneThemeUpdaterRef = useRef<((isDark: boolean) => void) | null>(null);

  useEffect(() => {
    sceneThemeUpdaterRef.current?.(themeMode === 'dark');
  }, [themeMode]);

  useEffect(() => {
    if (!isOpen) return;
    const container = canvasMountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const glStr = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(glStr);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isSoftwareGl ? 0.85 : 1.5));
    renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
    if (!isSoftwareGl) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.04;
    }
    container.appendChild(renderer.domElement);

    const isDarkInit = themeRef.current === 'dark';
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isDarkInit ? '#0b1120' : '#ffffff');
    scene.fog = new THREE.FogExp2(isDarkInit ? '#0b1120' : '#f4f9ff', 0.04);

    const camera = new THREE.PerspectiveCamera(
      44,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.2,
      60,
    );
    camera.position.set(0, 2.35, 7.65);
    camera.lookAt(0, 0.92, 1.5);

    const disposables: Array<{ dispose: () => void }> = [];

    const lightFloorTex = createStudioFloorTexture(false);
    const darkFloorTex = createStudioFloorTexture(true);
    const floorGeo = new THREE.CircleGeometry(14, 32);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshBasicMaterial({
      map: isDarkInit ? darkFloorTex : lightFloorTex,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.matrixAutoUpdate = false;
    floorMesh.updateMatrix();
    scene.add(floorMesh);

    const ringTrackGeo = new THREE.RingGeometry(RING_RADIUS - 0.055, RING_RADIUS + 0.055, 48);
    ringTrackGeo.rotateX(-Math.PI / 2);
    const ringTrackMat = new THREE.MeshBasicMaterial({
      color: isDarkInit ? '#38bdf8' : '#7dd3fc',
      transparent: true,
      opacity: isDarkInit ? 0.45 : 0.65,
      depthWrite: false,
    });
    const ringTrack = new THREE.Mesh(ringTrackGeo, ringTrackMat);
    ringTrack.position.y = 0.008;
    ringTrack.matrixAutoUpdate = false;
    ringTrack.updateMatrix();
    scene.add(ringTrack);

    const hemi = new THREE.HemisphereLight('#ffffff', isDarkInit ? '#1e293b' : '#cbd5e1', 1.25);
    const keyDir = new THREE.DirectionalLight('#ffffff', 1.45);
    keyDir.position.set(2.5, 6.5, 5.5);
    scene.add(hemi, keyDir);

    const padBaseGeo = new THREE.CylinderGeometry(0.66, 0.74, 0.048, 16);
    const padRingGeo = new THREE.RingGeometry(0.68, 0.8, 20);
    padRingGeo.rotateX(-Math.PI / 2);
    const padSheenGeo = new THREE.CircleGeometry(0.65, 16);
    padSheenGeo.rotateX(-Math.PI / 2);
    const padBaseMat = new THREE.MeshStandardMaterial({
      color: isDarkInit ? '#1e293b' : '#e2e8f0',
      roughness: 0.25,
      metalness: 0.22,
    });
    const padSheenMat = new THREE.MeshBasicMaterial({
      color: isDarkInit ? '#0f172a' : '#dbeafe',
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });

    disposables.push(
      lightFloorTex,
      darkFloorTex,
      floorGeo,
      floorMat,
      ringTrackGeo,
      ringTrackMat,
      padBaseGeo,
      padRingGeo,
      padSheenGeo,
      padBaseMat,
      padSheenMat,
    );

    const ringGroup = new THREE.Group();
    scene.add(ringGroup);

    const total = CHARACTER_RING_ITEMS.length;

    interface SlotModelEntry {
      item: CharacterRingItem;
      slotGroup: THREE.Group;
      modelRoot: THREE.Group;
      padRing: THREE.Mesh;
      labelSprite: THREE.Sprite;
      labelNormalTex: THREE.CanvasTexture;
      labelFocusedTex: THREE.CanvasTexture;
      baseAngle: number;
      animate: (t: number, isFocused: boolean) => void;
    }

    const entries: SlotModelEntry[] = [];

    const buildSlotVisual = (
      item: CharacterRingItem,
    ): { root: THREE.Group; animate: (t: number, isFocused: boolean) => void } => {
      const g = new THREE.Group();
      const dynamicNodes = new Set<THREE.Object3D>([g]);
      const markDynamic = (...objs: THREE.Object3D[]) => {
        for (const o of objs) dynamicNodes.add(o);
      };

      if (item.id === 'water') {
        const waterMat = new THREE.MeshStandardMaterial({
          color: '#0ea5e9',
          emissive: '#0284c7',
          emissiveIntensity: 0.35,
          roughness: 0.14,
          metalness: 0.12,
          transparent: true,
          opacity: 0.94,
        });
        const eyeMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
        const pupMat = new THREE.MeshBasicMaterial({ color: '#09090b' });
        const bodyGeo = new THREE.SphereGeometry(0.42, 14, 12);
        const dropGeo = new THREE.SphereGeometry(0.18, 10, 8);
        const core = new THREE.Mesh(bodyGeo, waterMat);
        core.position.y = 0.52;
        core.scale.set(1.12, 0.88, 1.06);

        const eyeGeo = new THREE.SphereGeometry(0.065, 8, 6);
        const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
        eyeL.position.set(-0.12, 0.62, 0.36);
        const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
        eyeR.position.set(0.12, 0.62, 0.36);
        const pGeo = new THREE.SphereGeometry(0.032, 6, 6);
        const pL = new THREE.Mesh(pGeo, pupMat);
        pL.position.z = 0.048;
        eyeL.add(pL);
        const pR = new THREE.Mesh(pGeo, pupMat);
        pR.position.z = 0.048;
        eyeR.add(pR);

        const iceMat = new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: '#0284c7',
          emissiveIntensity: 0.25,
          roughness: 0.16,
          flatShading: true,
        });
        const iceShardGeo = new THREE.OctahedronGeometry(0.17, 0);
        const iceShard = new THREE.Mesh(iceShardGeo, iceMat);
        iceShard.position.set(-0.56, 0.86, 0.1);

        const cloudMat = new THREE.MeshStandardMaterial({
          color: '#f1f5f9',
          roughness: 0.85,
        });
        const cloudGroup = new THREE.Group();
        const puffA = new THREE.Mesh(dropGeo, cloudMat);
        const puffB = new THREE.Mesh(dropGeo, cloudMat);
        puffB.scale.setScalar(0.75);
        puffB.position.set(0.14, 0.05, 0);
        const puffC = new THREE.Mesh(dropGeo, cloudMat);
        puffC.scale.setScalar(0.72);
        puffC.position.set(-0.14, 0.03, 0);
        cloudGroup.add(puffA, puffB, puffC);
        cloudGroup.position.set(0.56, 1.05, -0.08);

        const blob1 = new THREE.Mesh(dropGeo, waterMat);
        blob1.position.set(-0.28, 0.26, 0.2);
        const blob2 = new THREE.Mesh(dropGeo, waterMat);
        blob2.position.set(0.28, 0.24, -0.14);

        g.add(core, eyeL, eyeR, blob1, blob2, iceShard, cloudGroup);
        markDynamic(core, iceShard, cloudGroup);
        freezeStaticMeshes(g, dynamicNodes);
        disposables.push(
          waterMat,
          eyeMat,
          pupMat,
          bodyGeo,
          dropGeo,
          eyeGeo,
          pGeo,
          iceMat,
          iceShardGeo,
          cloudMat,
        );
        return {
          root: g,
          animate: (t, isFocused) => {
            core.scale.y = 0.86 + Math.sin(t * 3.8) * 0.08;
            core.scale.x = 1.12 - Math.sin(t * 3.8) * 0.05;
            iceShard.rotation.y = t * 1.4;
            iceShard.position.y = 0.85 + Math.sin(t * 2.5) * 0.1;
            cloudGroup.position.y = 1.05 + Math.cos(t * 2.2) * 0.1;
            g.rotation.y = isFocused ? Math.sin(t * 0.8) * 0.22 : 0;
          },
        };
      }

      if (item.id === 'human') {
        const rig = buildArticulatedHumanRig(
          {
            skin: '#e0ac84',
            jacket: '#1e293b',
            shirt: '#f8fafc',
            pants: '#1e3a5f',
            shoes: '#dc2626',
            hair: '#1c1917',
            hasSunglasses: true,
          },
          true,
          disposables,
        );
        rig.shadowDisc.visible = false;
        rig.root.scale.setScalar(0.88);
        rig.root.position.set(-0.22, 0, 0.08);
        rig.leftElbow.rotation.x = -0.35;
        rig.rightElbow.rotation.x = -0.5;

        const carGroup = new THREE.Group();
        const carMat = new THREE.MeshStandardMaterial({
          color: '#f97316',
          roughness: 0.24,
          metalness: 0.45,
        });
        const glassMat = new THREE.MeshStandardMaterial({
          color: '#0f172a',
          roughness: 0.15,
          metalness: 0.7,
        });
        const wheelMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.8 });
        const bodyGeo = new THREE.BoxGeometry(0.46, 0.16, 0.92);
        const cabGeo = new THREE.BoxGeometry(0.38, 0.14, 0.44);
        const wGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.07, 8);
        wGeo.rotateZ(Math.PI / 2);
        const body = new THREE.Mesh(bodyGeo, carMat);
        body.position.y = 0.13;
        const cab = new THREE.Mesh(cabGeo, glassMat);
        cab.position.set(0, 0.26, -0.04);
        carGroup.add(body, cab);
        for (const [wx, wz] of [
          [-0.22, 0.26],
          [0.22, 0.26],
          [-0.22, -0.26],
          [0.22, -0.26],
        ]) {
          const w = new THREE.Mesh(wGeo, wheelMat);
          w.position.set(wx, 0.09, wz);
          carGroup.add(w);
        }
        carGroup.position.set(0.35, 0, -0.18);
        carGroup.rotation.y = -0.32;
        g.add(rig.root, carGroup);
        markDynamic(rig.root, rig.rightShoulder, rig.leftShoulder, rig.headGroup);
        freezeStaticMeshes(g, dynamicNodes);
        disposables.push(carMat, glassMat, wheelMat, bodyGeo, cabGeo, wGeo);
        return {
          root: g,
          animate: (t) => {
            rig.rightShoulder.rotation.x = Math.sin(t * 2.1) * 0.08 - 0.12;
            rig.leftShoulder.rotation.x = -Math.sin(t * 2.1) * 0.08;
            rig.headGroup.rotation.y = Math.sin(t * 1.1) * 0.18;
          },
        };
      }

      if (item.id === 'cartoon') {
        const toon = buildToonDashRig(true, disposables);
        toon.malletPivot.visible = true;
        toon.rightArmPivot.rotation.x = -1.15;
        toon.rightElbowPivot.rotation.x = -0.35;
        toon.leftArmPivot.rotation.x = 0.25;
        toon.leftElbowPivot.rotation.x = -0.5;
        toon.root.scale.setScalar(0.96);
        g.add(toon.root);
        markDynamic(
          toon.root,
          toon.leftEarPivot,
          toon.rightEarPivot,
          toon.rightArmPivot,
        );
        freezeStaticMeshes(g, dynamicNodes);
        return {
          root: g,
          animate: (t) => {
            const bounce = Math.abs(Math.sin(t * 3.8));
            toon.root.position.y = bounce * 0.06;
            toon.root.scale.set(
              0.96 + (1 - bounce) * 0.05,
              0.96 - (1 - bounce) * 0.04,
              0.96 + (1 - bounce) * 0.05,
            );
            toon.leftEarPivot.rotation.z = 0.22 + Math.sin(t * 4.5) * 0.15;
            toon.rightEarPivot.rotation.z = -0.22 - Math.sin(t * 4.5) * 0.15;
            toon.rightArmPivot.rotation.x = -1.15 + Math.sin(t * 3.0) * 0.12;
          },
        };
      }

      if (item.id === 'platformer') {
        const rig = buildPlatformHeroRig(true, disposables);
        rig.root.scale.setScalar(1.0);
        g.add(rig.root);
        markDynamic(
          rig.root,
          rig.bodyGroup,
          rig.leftLegPivot,
          rig.rightLegPivot,
          rig.leftArmPivot,
          rig.rightArmPivot,
          rig.capeMesh,
        );
        freezeStaticMeshes(g, dynamicNodes);
        return {
          root: g,
          animate: (t) => {
            const stride = Math.sin(t * 5.2);
            rig.bodyGroup.position.y = Math.abs(stride) * 0.05 + 0.05;
            rig.leftLegPivot.rotation.x = stride * 0.65;
            rig.rightLegPivot.rotation.x = -stride * 0.65;
            rig.leftArmPivot.rotation.set(-stride * 0.65, 0, -0.2);
            rig.rightArmPivot.rotation.set(stride * 0.65, 0, 0.2);
            rig.capeMesh.rotation.x = 0.34 + Math.sin(t * 5.2) * 0.16;
          },
        };
      }

      if (item.id === 'pikmin') {
        const olimar = buildOlimarRig(true, disposables);
        olimar.root.scale.setScalar(0.96);
        g.add(olimar.root);

        const redP = buildAccuratePikminModel('red', 'flower', disposables);
        redP.position.set(-0.36, 0, 0.28);
        redP.scale.setScalar(1.0);

        const yelP = buildAccuratePikminModel('yellow', 'leaf', disposables);
        yelP.position.set(0, 0, 0.42);
        yelP.scale.setScalar(1.0);

        const bluP = buildAccuratePikminModel('blue', 'bud', disposables);
        bluP.position.set(0.36, 0, 0.28);
        bluP.scale.setScalar(1.0);

        g.add(redP, yelP, bluP);
        const pikGroups = [redP, yelP, bluP];
        markDynamic(olimar.root, olimar.leftArmPivot, olimar.rightArmPivot, redP, yelP, bluP);
        freezeStaticMeshes(g, dynamicNodes);
        return {
          root: g,
          animate: (t) => {
            olimar.rightArmPivot.rotation.x = -0.3 + Math.sin(t * 3.4) * 0.22;
            olimar.leftArmPivot.rotation.x = Math.cos(t * 3.4) * 0.14;
            for (let i = 0; i < pikGroups.length; i++) {
              pikGroups[i].position.y = Math.abs(Math.sin(t * 4.2 + i * 1.1)) * 0.08;
            }
          },
        };
      }

      if (item.id === 'mario') {
        const mario = buildMarioHeroRig(true, disposables);
        mario.shadowDisc.visible = false;
        mario.headCapGroup.visible = false;
        mario.cappyGroup.visible = true;
        mario.cappyGroup.position.set(0.56, 1.05, 0.35);
        mario.cappyGroup.scale.setScalar(0.92);
        mario.root.scale.setScalar(0.95);
        g.add(mario.root);
        markDynamic(
          mario.root,
          mario.bodyPivot,
          mario.leftArmPivot,
          mario.rightArmPivot,
          mario.cappyGroup,
        );
        freezeStaticMeshes(g, dynamicNodes);
        return {
          root: g,
          animate: (t, isFocused) => {
            mario.bodyPivot.position.y = Math.abs(Math.sin(t * 3.8)) * (isFocused ? 0.09 : 0.03);
            mario.rightArmPivot.rotation.set(-0.95 + Math.sin(t * 3.2) * 0.14, 0, 0.25);
            mario.leftArmPivot.rotation.set(0.32, 0, -0.2);
            mario.cappyGroup.rotation.y += 0.26;
            mario.cappyGroup.position.y = 1.05 + Math.sin(t * 3.2) * 0.08;
          },
        };
      }

      if (item.id === 'pizza') {
        const chef = buildPizzaHeroRig(true, disposables);
        chef.shadowDisc.visible = false;
        chef.machWheelGroup.visible = true;
        chef.leftLegPivot.visible = false;
        chef.rightLegPivot.visible = false;
        chef.root.scale.setScalar(0.95);
        g.add(chef.root);
        markDynamic(
          chef.root,
          chef.machWheelGroup,
          chef.bodyPivot,
          chef.leftArmPivot,
          chef.rightArmPivot,
        );
        freezeStaticMeshes(g, dynamicNodes);
        return {
          root: g,
          animate: (t, isFocused) => {
            chef.machWheelGroup.rotation.x += 0.32;
            chef.bodyPivot.rotation.x = isFocused ? 0.24 : 0.12;
            chef.bodyPivot.position.x = isFocused ? Math.sin(t * 32) * 0.015 : 0;
            chef.leftArmPivot.rotation.set(0.8, 0, -0.32);
            chef.rightArmPivot.rotation.set(0.8, 0, 0.32);
            chef.root.position.y = Math.abs(Math.sin(t * 4.6)) * 0.05;
          },
        };
      }

      if (item.id === 'knight') {
        const knight = buildCastleKnightRig(true, disposables);
        knight.root.position.y = 0.06;
        knight.root.scale.setScalar(1.0);
        g.add(knight.root);

        const tileGeo = new THREE.BoxGeometry(0.42, 0.055, 0.42);
        const tileLightMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.72 });
        const tileDarkMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.76 });
        for (let tx = 0; tx < 2; tx++) {
          for (let tz = 0; tz < 2; tz++) {
            const tile = new THREE.Mesh(
              tileGeo,
              (tx + tz) % 2 === 0 ? tileLightMat : tileDarkMat,
            );
            tile.position.set((tx - 0.5) * 0.43, 0.028, (tz - 0.5) * 0.43);
            g.add(tile);
          }
        }
        const badgeTex = createKeyBadgeTexture('W');
        const badgeMat = new THREE.SpriteMaterial({
          map: badgeTex,
          transparent: true,
          depthTest: false,
        });
        const badgeSprite = new THREE.Sprite(badgeMat);
        badgeSprite.position.set(0.42, 1.05, 0.22);
        badgeSprite.scale.set(0.36, 0.36, 1);
        g.add(badgeSprite);

        markDynamic(
          knight.root,
          knight.bodyGroup,
          knight.leftArmPivot,
          knight.rightArmPivot,
          badgeSprite,
        );
        freezeStaticMeshes(g, dynamicNodes);
        disposables.push(tileGeo, tileLightMat, tileDarkMat, badgeTex, badgeMat);
        return {
          root: g,
          animate: (t, isFocused) => {
            const hop = Math.abs(Math.sin(t * 4.2));
            knight.root.position.y = 0.06 + hop * (isFocused ? 0.14 : 0.05);
            knight.leftArmPivot.rotation.x = -0.35 - hop * 0.25;
            knight.rightArmPivot.rotation.x = -0.45 + hop * 0.35;
            badgeSprite.position.y = 1.05 + Math.sin(t * 3.0) * 0.08;
          },
        };
      }

      if (item.id === 'plane') {
        const plane = buildPlaneHeroRig(true, disposables);
        plane.shadowDisc.visible = false;
        plane.root.scale.setScalar(0.56);
        plane.airframePivot.position.y = 1.2;
        plane.airframePivot.rotation.set(-0.16, 0.38, 0.18, 'YXZ');
        (plane.propBlurDisc.material as THREE.MeshBasicMaterial).opacity = 0.52;
        g.add(plane.root);
        markDynamic(
          plane.root,
          plane.airframePivot,
          plane.propellerPivot,
          plane.leftAileronPivot,
          plane.rightAileronPivot,
          plane.beaconMesh,
        );
        freezeStaticMeshes(g, dynamicNodes);
        return {
          root: g,
          animate: (t, isFocused) => {
            plane.propellerPivot.rotation.z = t * 34;
            plane.airframePivot.position.y = 1.2 + Math.sin(t * 2.4) * 0.08;
            plane.airframePivot.rotation.z = (isFocused ? 0.24 : 0.12) + Math.sin(t * 1.9) * 0.12;
            plane.leftAileronPivot.rotation.x = Math.sin(t * 3.0) * 0.25;
            plane.rightAileronPivot.rotation.x = -Math.sin(t * 3.0) * 0.25;
            plane.beaconMesh.visible = Math.sin(t * 7.5) > 0.2;
          },
        };
      }

      const coreMat = new THREE.MeshStandardMaterial({
        color: '#0ea5e9',
        emissive: '#0284c7',
        emissiveIntensity: 0.45,
        roughness: 0.24,
        metalness: 0.6,
      });
      const ringMat = new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#0284c7',
        emissiveIntensity: 0.5,
        roughness: 0.22,
      });
      const hullGeo = new THREE.OctahedronGeometry(0.36, 1);
      const orbitGeo = new THREE.TorusGeometry(0.54, 0.036, 6, 20);
      const hull = new THREE.Mesh(hullGeo, coreMat);
      hull.position.y = 0.84;
      const orbit1 = new THREE.Mesh(orbitGeo, ringMat);
      orbit1.position.y = 0.84;
      orbit1.rotation.x = Math.PI * 0.36;
      const orbit2 = new THREE.Mesh(orbitGeo, ringMat);
      orbit2.position.y = 0.84;
      orbit2.rotation.y = Math.PI * 0.4;
      g.add(hull, orbit1, orbit2);
      markDynamic(hull, orbit1, orbit2);
      freezeStaticMeshes(g, dynamicNodes);
      disposables.push(coreMat, ringMat, hullGeo, orbitGeo);
      return {
        root: g,
        animate: (t) => {
          hull.position.y = 0.84 + Math.sin(t * 2.5) * 0.1;
          hull.rotation.y = t * 0.9;
          orbit1.rotation.z = t * 1.2;
          orbit2.rotation.x = t * -0.9;
        },
      };
    };

    const rebuildAllNameplateTextures = (isDark: boolean) => {
      for (const entry of entries) {
        entry.labelNormalTex.dispose();
        entry.labelFocusedTex.dispose();
        const isCurrent = entry.item.id === activeCharRef.current;
        entry.labelNormalTex = createNameplateTexture(entry.item, isDark, isCurrent, false);
        entry.labelFocusedTex = createNameplateTexture(entry.item, isDark, isCurrent, true);
        disposables.push(entry.labelNormalTex, entry.labelFocusedTex);
      }
    };

    sceneThemeUpdaterRef.current = (isDark: boolean) => {
      (scene.background as THREE.Color).set(isDark ? '#0b1120' : '#ffffff');
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.set(isDark ? '#0b1120' : '#f4f9ff');
      }
      floorMat.map = isDark ? darkFloorTex : lightFloorTex;
      floorMat.needsUpdate = true;
      ringTrackMat.color.set(isDark ? '#38bdf8' : '#7dd3fc');
      ringTrackMat.opacity = isDark ? 0.45 : 0.65;
      hemi.groundColor.set(isDark ? '#1e293b' : '#cbd5e1');
      padBaseMat.color.set(isDark ? '#1e293b' : '#e2e8f0');
      padSheenMat.color.set(isDark ? '#0f172a' : '#dbeafe');
      rebuildAllNameplateTextures(isDark);
    };

    CHARACTER_RING_ITEMS.forEach((item, idx) => {
      const baseAngle = (idx * Math.PI * 2) / total;
      const slotGroup = new THREE.Group();
      slotGroup.position.set(
        Math.sin(baseAngle) * RING_RADIUS,
        0,
        Math.cos(baseAngle) * RING_RADIUS,
      );

      const pad = new THREE.Mesh(padBaseGeo, padBaseMat);
      pad.position.y = 0.025;
      pad.matrixAutoUpdate = false;
      pad.updateMatrix();

      const sheen = new THREE.Mesh(padSheenGeo, padSheenMat);
      sheen.position.y = 0.052;
      sheen.matrixAutoUpdate = false;
      sheen.updateMatrix();

      const padRingMat = new THREE.MeshBasicMaterial({
        color: item.accentHex,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      disposables.push(padRingMat);
      const padRing = new THREE.Mesh(padRingGeo, padRingMat);
      padRing.position.y = 0.055;
      padRing.matrixAutoUpdate = false;
      padRing.updateMatrix();

      const built = buildSlotVisual(item);
      built.root.position.y = 0.05;

      // Native 3D billboard nameplate attached inside slotGroup -> zero DOM lag or drift!
      const isCurrent = item.id === activeCharRef.current;
      const labelNormalTex = createNameplateTexture(item, isDarkInit, isCurrent, false);
      const labelFocusedTex = createNameplateTexture(item, isDarkInit, isCurrent, true);
      const spriteMat = new THREE.SpriteMaterial({
        map: labelNormalTex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const labelSprite = new THREE.Sprite(spriteMat);
      labelSprite.position.set(0, 1.92, 0);
      labelSprite.scale.set(1.5, 0.5, 1);
      labelSprite.renderOrder = 6;
      disposables.push(labelNormalTex, labelFocusedTex, spriteMat);

      slotGroup.add(pad, sheen, padRing, built.root, labelSprite);
      ringGroup.add(slotGroup);

      entries.push({
        item,
        slotGroup,
        modelRoot: built.root,
        padRing,
        labelSprite,
        labelNormalTex,
        labelFocusedTex,
        baseAngle,
        animate: built.animate,
      });
    });

    // Zero-mesh O(N) ray-sphere click hit testing covering both character and its 3D nameplate
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const onPointerDown = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);

      let bestId: PlayableCharacterId | null = null;
      let bestScore = Infinity;
      for (const entry of entries) {
        _hitCenter.setFromMatrixPosition(entry.slotGroup.matrixWorld);
        _hitCenter.y += 1.05;
        const distSqBody = raycaster.ray.distanceSqToPoint(_hitCenter);
        _hitCenter.y += 0.85;
        const distSqLabel = raycaster.ray.distanceSqToPoint(_hitCenter);
        if (Math.min(distSqBody, distSqLabel) < 0.78) {
          const camDist = camera.position.distanceToSquared(_hitCenter);
          if (camDist < bestScore) {
            bestScore = camDist;
            bestId = entry.item.id;
          }
        }
      }
      if (bestId) {
        if (bestId === focusedIdRef.current) {
          onSelectCharRef.current(bestId);
          onCloseRef.current();
        } else {
          setFocusedId(bestId);
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);

    const resizeObs = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObs.observe(container);

    const initialIdx = Math.max(
      0,
      CHARACTER_RING_ITEMS.findIndex((c) => c.id === focusedIdRef.current),
    );
    let currentRingYaw = -((initialIdx * Math.PI * 2) / total);

    let rafId = 0;
    let prevTime = performance.now();
    let lastDrawEnd = 0;

    const renderLoop = (now: number) => {
      rafId = requestAnimationFrame(renderLoop);

      if (isSoftwareGl && now - lastDrawEnd < 32) {
        return;
      }

      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;
      const t = now * 0.001;

      const fIdx = Math.max(
        0,
        CHARACTER_RING_ITEMS.findIndex((c) => c.id === focusedIdRef.current),
      );

      const desiredYaw = -((fIdx * Math.PI * 2) / total);
      let diff = desiredYaw - currentRingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;

      if (Math.abs(diff) > 0.0012) {
        currentRingYaw += diff * Math.min(1, dt * 11.0);
      } else {
        currentRingYaw = desiredYaw;
      }
      ringGroup.rotation.y = currentRingYaw;

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const ringDist = Math.min(
          Math.abs(i - fIdx),
          total - Math.abs(i - fIdx),
        );
        const isFocused = i === fIdx;
        entry.slotGroup.rotation.y = -currentRingYaw;

        const targetScale = isFocused ? 1.18 : 0.86;
        _scaleVec.setScalar(targetScale);
        if (Math.abs(entry.modelRoot.scale.x - targetScale) > 0.002) {
          entry.modelRoot.scale.lerp(_scaleVec, Math.min(1, dt * 10));
        }

        const padMat = entry.padRing.material as THREE.MeshBasicMaterial;
        const targetOp = isFocused ? 0.95 : 0.32;
        if (padMat.opacity !== targetOp) padMat.opacity = targetOp;

        const sMat = entry.labelSprite.material as THREE.SpriteMaterial;
        const wantedTex = isFocused ? entry.labelFocusedTex : entry.labelNormalTex;
        if (sMat.map !== wantedTex) {
          sMat.map = wantedTex;
          sMat.needsUpdate = true;
        }
        const labelTargetScale = isFocused ? 1.66 : 1.24;
        entry.labelSprite.scale.set(labelTargetScale, labelTargetScale / 3, 1);
        entry.labelSprite.position.y = isFocused ? 2.02 : 1.72;
        sMat.opacity = isFocused ? 1.0 : 0.88;

        if (ringDist <= 1) {
          entry.animate(t, isFocused);
        }
      }

      renderer.render(scene, camera);
      lastDrawEnd = performance.now();
    };
    renderer.compile(scene, camera);
    rafId = requestAnimationFrame(renderLoop);

    return () => {
      cancelAnimationFrame(rafId);
      sceneThemeUpdaterRef.current = null;
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const focusedIdx = Math.max(
    0,
    CHARACTER_RING_ITEMS.findIndex((c) => c.id === focusedId),
  );
  const focusedItem = CHARACTER_RING_ITEMS[focusedIdx] || CHARACTER_RING_ITEMS[0];

  const stepFocus = (delta: number) => {
    const next =
      CHARACTER_RING_ITEMS[
        (focusedIdx + delta + CHARACTER_RING_ITEMS.length) % CHARACTER_RING_ITEMS.length
      ];
    setFocusedId(next.id);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="3D Character Ring Selector"
      className="app-surface fixed inset-0 z-50 overflow-hidden"
    >
      {/* Unified Single-Pass WebGL Character Select (Zero DOM Label Jitter) */}
      <div ref={canvasMountRef} className="absolute inset-0 h-full w-full cursor-pointer" />

      {/* Studio Top Header */}
      <div className="pointer-events-none absolute left-0 right-0 top-0 z-20 flex items-center justify-between px-6 py-5">
        <div className="tomodachi-box-static ui-squish-in px-4 py-2 shadow-sm">
          <h2 className="font-display app-text-main text-lg font-bold tracking-tight">
            Select Character
          </h2>
          <p className="app-text-muted text-xs font-medium">
            Click any 3D character or press Left / Right arrows · Enter or click again to deploy
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close character select"
          className="btn-glass-orange pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-xl"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Bottom Spotlight Controls & Active Character Info */}
      <div className="pointer-events-none absolute bottom-6 left-1/2 z-20 flex w-full max-w-2xl -translate-x-1/2 flex-col items-center px-4">
        <div className="tomodachi-box-static ui-squish-in pointer-events-auto flex w-full items-center justify-between gap-4 px-4 py-3 shadow-md">
          <button
            type="button"
            onClick={() => stepFocus(-1)}
            aria-label="Previous character"
            className="btn-glass-orange inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1 text-center">
            <div className="flex items-center justify-center gap-2">
              <span className="font-display app-text-main text-lg font-bold">
                {focusedItem.name}
              </span>
              <span className="text-xs font-bold text-orange-500">
                {focusedItem.subtitle}
              </span>
            </div>
            <p className="app-text-main mt-0.5 text-xs font-medium opacity-90">
              {focusedItem.specialFeature}
            </p>
            <p className="app-text-muted mt-0.5 text-[11px] font-medium">
              {focusedItem.controlsHint}
            </p>
          </div>

          <button
            type="button"
            onClick={() => stepFocus(1)}
            aria-label="Next character"
            className="btn-glass-orange inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
          >
            <ChevronRight className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectCharacter(focusedItem.id);
              onClose();
            }}
            className="btn-glass-orange shrink-0 whitespace-nowrap rounded-xl px-5 py-2.5 text-xs font-bold"
          >
            Deploy {focusedItem.name}
          </button>
        </div>
      </div>
    </div>
  );
}
