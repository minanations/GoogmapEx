import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { buildToonDashRig } from '../simulation/cartoonHero';
import { buildArticulatedHumanRig } from '../simulation/realisticHumanAndCars';
import {
  CHARACTER_RING_ITEMS,
  type CharacterRingItem,
  type PlayableCharacterId,
} from '../types/world';

interface CharacterRingModalProps {
  isOpen: boolean;
  activeCharacter: PlayableCharacterId;
  onSelectCharacter: (id: PlayableCharacterId) => void;
  onClose: () => void;
}

const RING_RADIUS = 3.15;

function createDarkFloorOverlayTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(256, 256, 20, 256, 256, 256);
    grad.addColorStop(0, 'rgba(5, 8, 16, 0.56)');
    grad.addColorStop(0.55, 'rgba(4, 6, 12, 0.78)');
    grad.addColorStop(1, 'rgba(3, 5, 10, 0.98)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function CharacterRingModal({
  isOpen,
  activeCharacter,
  onSelectCharacter,
  onClose,
}: CharacterRingModalProps) {
  const [focusedId, setFocusedId] = useState<PlayableCharacterId>(activeCharacter);
  const focusedIdRef = useRef<PlayableCharacterId>(activeCharacter);
  focusedIdRef.current = focusedId;

  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<Record<string, HTMLButtonElement | null>>({});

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

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isSoftwareGl ? 1 : 2));
    renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#03050a');
    scene.fog = new THREE.FogExp2('#03050a', 0.055);

    const camera = new THREE.PerspectiveCamera(
      44,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.2,
      80,
    );
    camera.position.set(0, 2.35, 7.6);
    camera.lookAt(0, 0.92, 1.5);

    const disposables: Array<{ dispose: () => void }> = [];

    // Dark Studio Reflective Mirror Floor
    const mirrorGeo = new THREE.CircleGeometry(18, 64);
    const reflector = new Reflector(mirrorGeo, {
      clipBias: 0.003,
      textureWidth: isSoftwareGl ? 256 : 1024,
      textureHeight: isSoftwareGl ? 256 : 1024,
      color: 0x3b4860,
    });
    reflector.rotation.x = -Math.PI / 2;
    reflector.position.y = 0;
    scene.add(reflector);

    const floorOverlayTex = createDarkFloorOverlayTexture();
    const floorOverlayGeo = new THREE.CircleGeometry(18, 64);
    floorOverlayGeo.rotateX(-Math.PI / 2);
    const floorOverlayMat = new THREE.MeshBasicMaterial({
      map: floorOverlayTex,
      transparent: true,
      depthWrite: false,
    });
    const floorOverlay = new THREE.Mesh(floorOverlayGeo, floorOverlayMat);
    floorOverlay.position.y = 0.008;
    scene.add(floorOverlay);

    // Subtle dark ring track on the floor
    const ringTrackGeo = new THREE.RingGeometry(RING_RADIUS - 0.08, RING_RADIUS + 0.08, 72);
    ringTrackGeo.rotateX(-Math.PI / 2);
    const ringTrackMat = new THREE.MeshBasicMaterial({
      color: '#1e293b',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const ringTrack = new THREE.Mesh(ringTrackGeo, ringTrackMat);
    ringTrack.position.y = 0.015;
    scene.add(ringTrack);

    disposables.push(
      mirrorGeo,
      floorOverlayTex,
      floorOverlayGeo,
      floorOverlayMat,
      ringTrackGeo,
      ringTrackMat,
    );

    // Moody Dark Room Stage Lighting
    const hemi = new THREE.HemisphereLight('#94a3b8', '#020617', 0.45);
    const frontKeySpot = new THREE.SpotLight('#ffffff', 18, 22, Math.PI * 0.28, 0.65, 1.2);
    frontKeySpot.position.set(0, 5.8, RING_RADIUS + 2.8);
    frontKeySpot.target.position.set(0, 0.85, RING_RADIUS);
    const rimLight = new THREE.PointLight('#22d3ee', 9, 14, 1.4);
    rimLight.position.set(0, 2.6, RING_RADIUS - 1.4);
    const backFill = new THREE.DirectionalLight('#475569', 0.65);
    backFill.position.set(-4, 4, -6);
    scene.add(hemi, frontKeySpot, frontKeySpot.target, rimLight, backFill);

    // Ring Carousel Group
    const ringGroup = new THREE.Group();
    scene.add(ringGroup);

    const total = CHARACTER_RING_ITEMS.length;
    const hitTargets: Array<{ mesh: THREE.Object3D; id: PlayableCharacterId }> = [];

    interface SlotModelEntry {
      item: CharacterRingItem;
      slotGroup: THREE.Group;
      modelRoot: THREE.Group;
      padRing: THREE.Mesh;
      baseAngle: number;
      animate: (t: number, isFocused: boolean) => void;
    }

    const entries: SlotModelEntry[] = [];
    const hitCylinderGeo = new THREE.CylinderGeometry(0.75, 0.75, 2.3, 12);
    const padBaseGeo = new THREE.CylinderGeometry(0.68, 0.76, 0.05, 28);
    const padRingGeo = new THREE.RingGeometry(0.7, 0.82, 32);
    padRingGeo.rotateX(-Math.PI / 2);
    const invisibleMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const padBaseMat = new THREE.MeshStandardMaterial({
      color: '#0b1220',
      roughness: 0.3,
      metalness: 0.7,
    });
    disposables.push(hitCylinderGeo, padBaseGeo, padRingGeo, invisibleMat, padBaseMat);

    const buildSlotVisual = (
      item: CharacterRingItem,
    ): { root: THREE.Group; animate: (t: number, isFocused: boolean) => void } => {
      const g = new THREE.Group();

      if (item.id === 'water') {
        // EDDY: Glossy liquid sphere cluster + orbiting mini ice crystal & storm puff
        const waterMat = new THREE.MeshPhysicalMaterial({
          color: '#0ea5e9',
          emissive: '#0284c7',
          emissiveIntensity: 0.45,
          roughness: 0.06,
          metalness: 0.08,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          transparent: true,
          opacity: 0.94,
        });
        const eyeMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
        const pupMat = new THREE.MeshBasicMaterial({ color: '#09090b' });
        const bodyGeo = new THREE.SphereGeometry(0.42, 24, 18);
        const dropGeo = new THREE.SphereGeometry(0.18, 16, 12);
        const core = new THREE.Mesh(bodyGeo, waterMat);
        core.position.y = 0.52;
        core.scale.set(1.12, 0.88, 1.06);

        const eyeGeo = new THREE.SphereGeometry(0.065, 10, 8);
        const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
        eyeL.position.set(-0.12, 0.62, 0.36);
        const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
        eyeR.position.set(0.12, 0.62, 0.36);
        const pGeo = new THREE.SphereGeometry(0.032, 8, 8);
        const pL = new THREE.Mesh(pGeo, pupMat);
        pL.position.z = 0.048;
        eyeL.add(pL);
        const pR = new THREE.Mesh(pGeo, pupMat);
        pR.position.z = 0.048;
        eyeR.add(pR);

        // Orbiting Mini Ice Crystal & Mini Cloud Puff showing Eddy's 3 phases!
        const iceMat = new THREE.MeshPhysicalMaterial({
          color: '#7dd3fc',
          emissive: '#0284c7',
          emissiveIntensity: 0.3,
          roughness: 0.1,
          flatShading: true,
        });
        const iceShardGeo = new THREE.OctahedronGeometry(0.17, 0);
        const iceShard = new THREE.Mesh(iceShardGeo, iceMat);
        iceShard.position.set(-0.56, 0.86, 0.1);

        const cloudMat = new THREE.MeshStandardMaterial({
          color: '#f1f5f9',
          emissive: '#64748b',
          emissiveIntensity: 0.25,
          roughness: 0.9,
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
            if (isFocused) g.rotation.y = Math.sin(t * 0.8) * 0.22;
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
          isSoftwareGl,
          disposables,
        );
        rig.shadowDisc.visible = false;
        rig.root.scale.setScalar(0.88);
        rig.root.position.set(-0.22, 0, 0.08);
        rig.leftElbow.rotation.x = -0.35;
        rig.rightElbow.rotation.x = -0.5;

        // Sleek miniature sports car beside him
        const carGroup = new THREE.Group();
        const carMat = new THREE.MeshStandardMaterial({
          color: '#f59e0b',
          roughness: 0.2,
          metalness: 0.6,
        });
        const glassMat = new THREE.MeshStandardMaterial({
          color: '#0f172a',
          roughness: 0.1,
          metalness: 0.9,
        });
        const wheelMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.8 });
        const bodyGeo = new THREE.BoxGeometry(0.46, 0.16, 0.92);
        const cabGeo = new THREE.BoxGeometry(0.38, 0.14, 0.44);
        const wGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.07, 12);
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
        const toon = buildToonDashRig(isSoftwareGl, disposables);
        toon.malletPivot.visible = true;
        toon.rightArmPivot.rotation.x = -1.15;
        toon.rightElbowPivot.rotation.x = -0.35;
        toon.leftArmPivot.rotation.x = 0.25;
        toon.leftElbowPivot.rotation.x = -0.5;
        toon.root.scale.setScalar(0.96);
        g.add(toon.root);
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
        const suitMat = new THREE.MeshStandardMaterial({
          color: '#7c3aed',
          roughness: 0.35,
          metalness: 0.2,
        });
        const visorMat = new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: '#0284c7',
          emissiveIntensity: 0.85,
          roughness: 0.12,
        });
        const whiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4 });
        const capeMat = new THREE.MeshStandardMaterial({
          color: '#f43f5e',
          roughness: 0.55,
          side: THREE.DoubleSide,
        });
        const torsoGeo = new THREE.CapsuleGeometry(0.22, 0.38, 6, 12);
        const headGeo = new THREE.SphereGeometry(0.22, 14, 12);
        const visorGeo = new THREE.BoxGeometry(0.3, 0.12, 0.15);
        const shoeGeo = new THREE.BoxGeometry(0.15, 0.15, 0.26);
        const capeGeo = new THREE.PlaneGeometry(0.4, 0.62);
        capeGeo.translate(0, -0.3, 0);

        const torso = new THREE.Mesh(torsoGeo, suitMat);
        torso.position.y = 0.66;
        const head = new THREE.Mesh(headGeo, whiteMat);
        head.position.y = 1.12;
        const visor = new THREE.Mesh(visorGeo, visorMat);
        visor.position.set(0, 1.12, 0.15);
        const shoeL = new THREE.Mesh(shoeGeo, whiteMat);
        shoeL.position.set(-0.12, 0.08, 0.04);
        const shoeR = new THREE.Mesh(shoeGeo, whiteMat);
        shoeR.position.set(0.12, 0.08, 0.04);
        const cape = new THREE.Mesh(capeGeo, capeMat);
        cape.position.set(0, 0.94, -0.19);
        cape.rotation.x = 0.32;
        g.add(torso, head, visor, shoeL, shoeR, cape);
        disposables.push(
          suitMat,
          visorMat,
          whiteMat,
          capeMat,
          torsoGeo,
          headGeo,
          visorGeo,
          shoeGeo,
          capeGeo,
        );
        return {
          root: g,
          animate: (t) => {
            g.position.y = Math.sin(t * 2.8) * 0.08 + 0.08;
            cape.rotation.x = 0.34 + Math.sin(t * 5.2) * 0.14;
          },
        };
      }

      if (item.id === 'pikmin') {
        const suitMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.45 });
        const helmetMat = new THREE.MeshPhysicalMaterial({
          color: '#bae6fd',
          roughness: 0.08,
          transparent: true,
          opacity: 0.48,
        });
        const skinMat = new THREE.MeshStandardMaterial({ color: '#fed7aa', roughness: 0.65 });
        const trimMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.5 });
        const bodyGeo = new THREE.CapsuleGeometry(0.18, 0.32, 6, 12);
        const headGeo = new THREE.SphereGeometry(0.16, 12, 10);
        const domeGeo = new THREE.SphereGeometry(0.24, 14, 12);
        const antennaGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.18, 6);
        const beaconGeo = new THREE.SphereGeometry(0.045, 8, 8);
        const captain = new THREE.Group();
        const cBody = new THREE.Mesh(bodyGeo, suitMat);
        cBody.position.y = 0.42;
        const cHead = new THREE.Mesh(headGeo, skinMat);
        cHead.position.y = 0.84;
        const cDome = new THREE.Mesh(domeGeo, helmetMat);
        cDome.position.y = 0.84;
        const cAnt = new THREE.Mesh(antennaGeo, trimMat);
        cAnt.position.y = 1.12;
        const cBeacon = new THREE.Mesh(beaconGeo, trimMat);
        cBeacon.position.y = 1.22;
        captain.add(cBody, cHead, cDome, cAnt, cBeacon);
        g.add(captain);

        // Trio of Red, Yellow, Blue Pikmin sprouts at feet!
        const pikBodyGeo = new THREE.CapsuleGeometry(0.06, 0.14, 4, 8);
        const leafGeo = new THREE.SphereGeometry(0.055, 6, 6);
        leafGeo.scale(1.4, 0.35, 0.85);
        const pikColors = ['#ef4444', '#facc15', '#3b82f6'];
        const leafMat = new THREE.MeshStandardMaterial({ color: '#4ade80', roughness: 0.5 });
        const pikGroups: THREE.Group[] = [];
        for (let i = 0; i < 3; i++) {
          const pMat = new THREE.MeshStandardMaterial({ color: pikColors[i], roughness: 0.48 });
          disposables.push(pMat);
          const pg = new THREE.Group();
          const pb = new THREE.Mesh(pikBodyGeo, pMat);
          pb.position.y = 0.14;
          const ps = new THREE.Mesh(antennaGeo, leafMat);
          ps.scale.setScalar(0.55);
          ps.position.y = 0.3;
          const pl = new THREE.Mesh(leafGeo, leafMat);
          pl.position.set(0.04, 0.38, 0);
          pg.add(pb, ps, pl);
          pg.position.set((i - 1) * 0.28, 0, i === 1 ? 0.36 : 0.24);
          g.add(pg);
          pikGroups.push(pg);
        }
        disposables.push(
          suitMat,
          helmetMat,
          skinMat,
          trimMat,
          bodyGeo,
          headGeo,
          domeGeo,
          antennaGeo,
          beaconGeo,
          pikBodyGeo,
          leafGeo,
          leafMat,
        );
        return {
          root: g,
          animate: (t) => {
            for (let i = 0; i < pikGroups.length; i++) {
              pikGroups[i].position.y = Math.abs(Math.sin(t * 4.2 + i * 1.1)) * 0.08;
            }
          },
        };
      }

      // HOLO BOT (mystery / Custom .GLB Model)
      const coreMat = new THREE.MeshStandardMaterial({
        color: '#0ea5e9',
        emissive: '#0284c7',
        emissiveIntensity: 0.55,
        roughness: 0.22,
        metalness: 0.72,
      });
      const ringMat = new THREE.MeshStandardMaterial({
        color: '#7dd3fc',
        emissive: '#38bdf8',
        emissiveIntensity: 0.75,
        roughness: 0.18,
      });
      const hullGeo = new THREE.OctahedronGeometry(0.36, 1);
      const orbitGeo = new THREE.TorusGeometry(0.54, 0.036, 10, 32);
      const hull = new THREE.Mesh(hullGeo, coreMat);
      hull.position.y = 0.84;
      const orbit1 = new THREE.Mesh(orbitGeo, ringMat);
      orbit1.position.y = 0.84;
      orbit1.rotation.x = Math.PI * 0.36;
      const orbit2 = new THREE.Mesh(orbitGeo, ringMat);
      orbit2.position.y = 0.84;
      orbit2.rotation.y = Math.PI * 0.4;
      g.add(hull, orbit1, orbit2);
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
      const padRingMat = new THREE.MeshBasicMaterial({
        color: item.accentHex,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      disposables.push(padRingMat);
      const padRing = new THREE.Mesh(padRingGeo, padRingMat);
      padRing.position.y = 0.055;

      const hitMesh = new THREE.Mesh(hitCylinderGeo, invisibleMat);
      hitMesh.position.y = 1.15;
      hitTargets.push({ mesh: hitMesh, id: item.id });

      const built = buildSlotVisual(item);
      built.root.position.y = 0.05;

      slotGroup.add(pad, padRing, built.root, hitMesh);
      ringGroup.add(slotGroup);

      entries.push({
        item,
        slotGroup,
        modelRoot: built.root,
        padRing,
        baseAngle,
        animate: built.animate,
      });
    });

    // Raycast click onto 3D character models in the ring
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const onPointerDown = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(
        hitTargets.map((h) => h.mesh),
        false,
      );
      if (hits.length > 0) {
        const hit = hitTargets.find((h) => h.mesh === hits[0].object);
        if (hit) {
          if (hit.id === focusedIdRef.current) {
            onSelectCharacter(hit.id);
            onClose();
          } else {
            setFocusedId(hit.id);
          }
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
    const projVec = new THREE.Vector3();

    let rafId = 0;
    let prevTime = performance.now();
    const renderLoop = (now: number) => {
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
      currentRingYaw += diff * Math.min(1, dt * 8.5);
      ringGroup.rotation.y = currentRingYaw;

      const focusedEntry = entries[fIdx];
      if (focusedEntry) {
        rimLight.color.lerp(new THREE.Color(focusedEntry.item.accentHex), Math.min(1, dt * 8));
      }

      ringGroup.updateMatrixWorld(true);

      for (const entry of entries) {
        const isFocused = entry.item.id === focusedIdRef.current;
        // Face each character cleanly toward camera
        entry.slotGroup.rotation.y = -currentRingYaw;
        const targetScale = isFocused ? 1.18 : 0.88;
        entry.modelRoot.scale.lerp(
          new THREE.Vector3(targetScale, targetScale, targetScale),
          Math.min(1, dt * 8),
        );
        const padMat = entry.padRing.material as THREE.MeshBasicMaterial;
        padMat.opacity = isFocused ? 0.92 : 0.28;
        entry.animate(t, isFocused);

        // Project 3D head anchor to screen coordinates for crisp Character Name labels
        const btn = labelRefs.current[entry.item.id];
        if (btn) {
          projVec.set(0, isFocused ? 1.95 : 1.72, 0);
          entry.slotGroup.localToWorld(projVec);
          projVec.project(camera);
          const px = (projVec.x * 0.5 + 0.5) * 100;
          const py = (-projVec.y * 0.5 + 0.5) * 100;
          const clampedX = Math.max(8, Math.min(92, px));
          const clampedY = Math.max(12, Math.min(72, py));
          btn.style.left = `${clampedX}%`;
          btn.style.top = `${clampedY}%`;
          btn.style.opacity = projVec.z > 1 ? '0' : isFocused ? '1' : '0.78';
        }
      }

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(renderLoop);
    };
    rafId = requestAnimationFrame(renderLoop);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      reflector.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [isOpen, onSelectCharacter, onClose]);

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
      aria-label="Dark Room 3D Character Ring Selector"
      className="fixed inset-0 z-50 overflow-hidden bg-[#03050a]"
    >
      {/* Full-Screen Dark Studio 3D Scene with True Reflective Floor */}
      <div ref={canvasMountRef} className="absolute inset-0 h-full w-full cursor-pointer" />

      {/* Live 3D-Projected Character Name Labels above each 3D character */}
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {CHARACTER_RING_ITEMS.map((item) => {
          const isFocused = item.id === focusedItem.id;
          const isCurrent = item.id === activeCharacter;
          return (
            <button
              key={item.id}
              ref={(el) => {
                labelRefs.current[item.id] = el;
              }}
              type="button"
              onClick={() => {
                if (isFocused) {
                  onSelectCharacter(item.id);
                  onClose();
                } else {
                  setFocusedId(item.id);
                }
              }}
              style={{
                borderColor: isFocused ? item.accentHex : 'rgba(255,255,255,0.16)',
              }}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-full rounded-xl border px-3 py-1.5 text-center backdrop-blur-md transition-transform duration-150 ${
                isFocused
                  ? 'z-20 scale-110 bg-[#0b1322]/90 shadow-2xl'
                  : 'z-10 bg-[#050811]/75 hover:scale-105'
              }`}
            >
              <div className="font-display whitespace-nowrap text-xs font-bold text-white">
                {item.name}
              </div>
              <div
                style={{ color: isFocused ? item.accentHex : '#94a3b8' }}
                className="whitespace-nowrap text-[10px] font-medium"
              >
                {isCurrent ? 'Active · ' : ''}
                {item.subtitle}
              </div>
            </button>
          );
        })}
      </div>

      {/* Minimal Dark Studio Top Header */}
      <div className="pointer-events-none absolute left-0 right-0 top-0 z-20 flex items-center justify-between px-6 py-5">
        <div>
          <h2 className="font-display text-lg font-bold tracking-tight text-white">
            Select Character
          </h2>
          <p className="text-xs text-slate-400">
            Click any 3D character or press Left / Right arrows · Enter or click again to deploy
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close character select"
          className="pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-black/50 text-slate-300 backdrop-blur-md transition-colors hover:bg-white/15 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Sleek Bottom Spotlight Controls & Active Character Info */}
      <div className="pointer-events-none absolute bottom-6 left-1/2 z-20 flex w-full max-w-2xl -translate-x-1/2 flex-col items-center px-4">
        <div className="pointer-events-auto flex w-full items-center justify-between gap-4 rounded-2xl border border-white/12 bg-[#070b14]/88 px-5 py-4 shadow-2xl backdrop-blur-md">
          <button
            type="button"
            onClick={() => stepFocus(-1)}
            aria-label="Previous character"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-slate-200 transition-colors hover:bg-white/15"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1 text-center">
            <div className="flex items-center justify-center gap-2">
              <span className="font-display text-lg font-bold text-white">
                {focusedItem.name}
              </span>
              <span
                style={{ color: focusedItem.accentHex }}
                className="text-xs font-semibold"
              >
                {focusedItem.subtitle}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-300">{focusedItem.specialFeature}</p>
            <p className="mt-1 text-[11px] text-slate-400">{focusedItem.controlsHint}</p>
          </div>

          <button
            type="button"
            onClick={() => stepFocus(1)}
            aria-label="Next character"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-slate-200 transition-colors hover:bg-white/15"
          >
            <ChevronRight className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectCharacter(focusedItem.id);
              onClose();
            }}
            style={{ backgroundColor: focusedItem.accentHex }}
            className="shrink-0 whitespace-nowrap rounded-xl px-5 py-2.5 text-xs font-bold text-slate-950 transition-opacity hover:opacity-90"
          >
            Deploy {focusedItem.name}
          </button>
        </div>
      </div>
    </div>
  );
}
