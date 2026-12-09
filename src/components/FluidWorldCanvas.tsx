import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  getSatelliteTileMeters,
  latLngToLocal,
  localToLatLng,
  PHASE_META,
  type AppStageMode,
  type CameraAngleMode,
  type HydroPhase,
  type PlayableCharacterId,
  type PlayerTelemetry,
  type WorldEnvironmentMode,
  type WorldLocation,
  type WorldNode,
} from '../types/world';
import { SPH_PARTICLE_COUNT, SphFluidSystem } from '../simulation/sphFluid';
import { multiplayerManager } from '../simulation/multiplayerClient';
import { SmoothWaterRenderer } from '../simulation/waterSurface';
import {
  disposeObject3DTree,
  loadCustom3DModelsFromFiles,
} from '../simulation/customModelLoader';
import {
  fetchTileRoadData,
  findNearestRoadLatLng,
  sampleTileRoadData,
  type TileRoadData,
} from '../simulation/roadMask';
import { fetchMercatorCompositeCanvas } from '../simulation/mapTileComposite';
import {
  buildTileBuildingsBundle,
  fetchTileBuildingFootprints,
  sampleCollidersPush,
  setBuildingsNightFactor,
  type BuildingCollider,
  type RawBuildingFootprint,
} from '../simulation/buildings3d';
import {
  buildTileTreesBundle,
  fetchTileTrees,
  sampleTreeCollidersPush,
  type RawMapTree,
  type TileTreesBundle,
  type TreeCollider,
} from '../simulation/trees3d';
import {
  CartoonHeroManager,
  CityNpcManager,
  HumanAndCarsManager,
  MarioHeroManager,
  MysteryBotManager,
  PikminWorldManager,
  PizzaHeroManager,
  PlaneHeroManager,
  PlatformerManager,
  TileHopperManager,
  type ModeStateSummary,
  type ModeUpdateContext,
  type ScrambleKey,
} from '../simulation/characterModes';
import {
  fetchElevationGridWithFallback,
  isStaticHostingDetected,
} from '../simulation/clientGeoApi';
import { createSunlitSkyboxAndEnvironment } from '../simulation/skyboxEnvironment';
import {
  buildCompositeFixtures,
  type AnimatedFixtureRef,
} from '../simulation/worldFixtures';
import { soundFX } from '../simulation/soundEffects';

export interface FluidCommandRef {
  resetToWell: () => void;
  setPhase: (phase: HydroPhase) => void;
  teleportToNode: (node: WorldNode) => void;
  moveToLatLng: (lat: number, lng: number, reason?: string) => void;
  moveToPosition: (x: number, z: number, reason?: string) => void;
  snapToClosestRoad: () => void;
  setZoomDistance: (distance: number) => void;
  pulseBoost: () => void;
  triggerWaterExplosion: () => void;
  triggerLightning: () => void;
  condenseRainToWater: () => void;
  setHoldAction: (active: boolean) => void;
  toggleVehicle: () => void;
  cartoonBoingJump: () => void;
  cartoonMalletSlam: () => void;
  generatePlatformLevel: () => void;
  throwPikmin: () => void;
  whistlePikmin: () => void;
  pizzaJumpWallKick: () => void;
  pizzaGrabDash: () => void;
  pizzaUppercut: () => void;
  pizzaSetSuperJumpHold: (held: boolean) => void;
  pizzaBodySlam: () => void;
  pizzaTaunt: () => void;
  knightKeyPress: (key: ScrambleKey) => void;
  knightShieldBash: () => void;
  humanPunch: () => void;
  marioJump: () => void;
  marioSetCrouch: (held: boolean) => void;
  marioDive: () => void;
  marioThrowCappy: (hold: boolean) => void;
  marioReleaseCappy: () => void;
  marioSpinThrow: () => void;
  marioUncapture: () => void;
  planeBarrelRoll: () => void;
  planeSetThrottle: (val: number, isDelta?: boolean) => void;
  planeResetFlight: () => void;
  loadCustomModelFile: (fileOrFiles: File | FileList | File[]) => Promise<void>;
  setCustomModelScale: (scale: number) => void;
  rotateCustomModel90: () => void;
  clearCustomModel: () => void;
  importCustomWorldFile: (fileOrFiles: File | FileList | File[]) => Promise<void>;
  clearCustomWorld: () => void;
}

interface FluidWorldCanvasProps {
  location: WorldLocation;
  nodes: WorldNode[];
  activePhase: HydroPhase;
  activeCharacter: PlayableCharacterId;
  zoomDistance: number;
  cameraAngle: CameraAngleMode;
  isRoad2DMode: boolean;
  hiResMapEnabled?: boolean;
  appStage?: AppStageMode;
  worldEnvMode?: WorldEnvironmentMode;
  timeOfDayHours?: number;
  autoDayNight?: boolean;
  isActiveView: boolean;
  commandRef: React.MutableRefObject<FluidCommandRef | null>;
  onPhaseChange: (phase: HydroPhase, sourceLabel?: string) => void;
  onSelectCharacter: (charId: PlayableCharacterId) => void;
  onOpenCharacterRing: () => void;
  onZoomChange: (distance: number) => void;
  onMoveNotification: (message: string) => void;
  onGlobalOriginShift: (newLat: number, newLng: number) => void;
  onTelemetry: (telemetry: PlayerTelemetry) => void;
  onTrailPoint: (pt: { lat: number; lng: number; altitude: number }) => void;
}

const TILE_SEGMENTS = 44;
const HI_RES_TILE_SEGMENTS = 44;
const PRECIPITATION_COUNT = 84;
const RAIN_STREAK_COUNT = 90;

// Module-scope pre-allocated scratch math helpers (zero GC inside animation loop)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3Scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _mat4 = new THREE.Matrix4();
const _ndc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();
const _groundRaycaster = new THREE.Raycaster();
const _downVec = new THREE.Vector3(0, -1, 0);
const _rayOrigin = new THREE.Vector3();
const _whiteVoidColor = new THREE.Color('#ffffff');
const _sunDirection = new THREE.Vector3(0.52, 0.56, 0.64).normalize();

function sampleGridBilinear(
  grid: number[],
  gridSize: number,
  u: number,
  v: number,
): number {
  const gx = THREE.MathUtils.clamp(u, 0, 1) * (gridSize - 1);
  const gz = THREE.MathUtils.clamp(v, 0, 1) * (gridSize - 1);
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  const x1 = Math.min(gridSize - 1, x0 + 1);
  const z1 = Math.min(gridSize - 1, z0 + 1);
  const tx = gx - x0;
  const tz = gz - z0;

  const h00 = grid[z0 * gridSize + x0] ?? 0;
  const h10 = grid[z0 * gridSize + x1] ?? 0;
  const h01 = grid[z1 * gridSize + x0] ?? 0;
  const h11 = grid[z1 * gridSize + x1] ?? 0;

  const h0 = h00 * (1 - tx) + h10 * tx;
  const h1 = h01 * (1 - tx) + h11 * tx;
  return h0 * (1 - tz) + h1 * tz;
}

function createProceduralTerrainFallbackTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(256, 256, 20, 256, 256, 320);
    grad.addColorStop(0, '#5a6b5c');
    grad.addColorStop(0.5, '#47594e');
    grad.addColorStop(1, '#36453f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 512; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const rendererStr = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

export function FluidWorldCanvas({
  location,
  nodes,
  activePhase,
  activeCharacter,
  zoomDistance,
  cameraAngle,
  isRoad2DMode,
  hiResMapEnabled = false,
  appStage = 'world',
  worldEnvMode = 'city',
  timeOfDayHours = 13.5,
  autoDayNight = false,
  isActiveView,
  commandRef,
  onPhaseChange,
  onSelectCharacter,
  onOpenCharacterRing,
  onZoomChange,
  onMoveNotification,
  onGlobalOriginShift,
  onTelemetry,
  onTrailPoint,
}: FluidWorldCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  const activePhaseRef = useRef<HydroPhase>(activePhase);
  activePhaseRef.current = activePhase;

  const activeCharacterRef = useRef<PlayableCharacterId>(activeCharacter);
  activeCharacterRef.current = activeCharacter;

  const cameraAngleRef = useRef<CameraAngleMode>(cameraAngle);
  cameraAngleRef.current = cameraAngle;

  const isRoad2DModeRef = useRef<boolean>(isRoad2DMode);
  isRoad2DModeRef.current = isRoad2DMode;

  const hiResMapEnabledRef = useRef<boolean>(hiResMapEnabled);
  hiResMapEnabledRef.current = hiResMapEnabled;

  const appStageRef = useRef<AppStageMode>(appStage);
  appStageRef.current = appStage;

  const worldEnvModeRef = useRef<WorldEnvironmentMode>(worldEnvMode);
  worldEnvModeRef.current = worldEnvMode;

  const autoDayNightRef = useRef<boolean>(autoDayNight);
  autoDayNightRef.current = autoDayNight;

  const simDayHoursRef = useRef<number>(timeOfDayHours);
  useEffect(() => {
    simDayHoursRef.current = timeOfDayHours;
  }, [timeOfDayHours]);

  const isActiveViewRef = useRef(isActiveView);
  isActiveViewRef.current = isActiveView;

  const syncRoadModeRef = useRef<((enabled: boolean) => void) | null>(null);
  const syncHiResModeRef = useRef<((enabled: boolean) => void) | null>(null);
  const syncStageVisibilityRef = useRef<(() => void) | null>(null);

  const callbacksRef = useRef({
    onPhaseChange,
    onSelectCharacter,
    onOpenCharacterRing,
    onZoomChange,
    onMoveNotification,
    onGlobalOriginShift,
    onTelemetry,
    onTrailPoint,
  });
  callbacksRef.current = {
    onPhaseChange,
    onSelectCharacter,
    onOpenCharacterRing,
    onZoomChange,
    onMoveNotification,
    onGlobalOriginShift,
    onTelemetry,
    onTrailPoint,
  };

  const simRef = useRef({
    phase: 'water' as HydroPhase,
    characterId: activeCharacter as PlayableCharacterId,
    originLat: location.lat,
    originLng: location.lng,
    cameraYaw: 0.15,
    cameraPitch: 0.28,
    activePitch: cameraAngle === 'overhead' ? 1.46 : 0.28,
    cameraDistance: zoomDistance,
    targetCameraDistance: zoomDistance,
    temperatureC: 14,
    hydration: 100,
    headingRad: 0,
    boostPulse: 0,
    holdActionUi: false,
    holdLeftMouse: false,
    rainCondenseTimer: 0,
    lightningAge: 99,
    explosionShockAge: 99,
    rippleAge: 99,
    elevationGrid: null as number[] | null,
    elevationGridSize: 11,
    elevationSpanMetersLat: 580,
    elevationSpanMetersLng: 580,
    wideElevationGrid: null as number[] | null,
    wideGridSize: 17,
    wideSpanMetersLat: 8350,
    wideSpanMetersLng: 8350,
    wideCenterElev: 0,
    localCenterElev: 0,
    elevationScale: 0.55,
  });

  useEffect(() => {
    simRef.current.targetCameraDistance = THREE.MathUtils.clamp(
      zoomDistance,
      CAMERA_ZOOM_MIN,
      CAMERA_ZOOM_MAX,
    );
  }, [zoomDistance]);

  useEffect(() => {
    syncRoadModeRef.current?.(isRoad2DMode);
  }, [isRoad2DMode]);

  useEffect(() => {
    syncHiResModeRef.current?.(hiResMapEnabled);
  }, [hiResMapEnabled]);

  useEffect(() => {
    syncStageVisibilityRef.current?.();
  }, [appStage, worldEnvMode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    simRef.current.originLat = location.lat;
    simRef.current.originLng = location.lng;
    simRef.current.elevationGrid = null;
    simRef.current.wideElevationGrid = null;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(
        'WebGL2 is unavailable in this browser context. Use Maps 3D or switch to a hardware-accelerated browser.',
      );
      return;
    }

    const isSoftwareGl = detectSoftwareWebGL(renderer);
    const canvas = renderer.domElement;

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('3D graphics context was lost. Waiting to restore...');
    };
    const handleContextRestored = () => {
      setWebglError(null);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isSoftwareGl ? 1 : 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2('#cfe5f5', 0.00055);

    const remotePlayersGroup = new THREE.Group();
    scene.add(remotePlayersGroup);
    const remoteMeshes = new Map<
      string,
      { group: THREE.Group; labelSprite: THREE.Sprite; charType: string; limbs: THREE.Object3D[] }
    >();

    const camera = new THREE.PerspectiveCamera(
      52,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.35,
      2600,
    );

    // Photorealistic sunlit skybox + PMREM reflections
    const skyboxHandle = createSunlitSkyboxAndEnvironment(
      renderer,
      scene,
      _sunDirection,
      isSoftwareGl,
    );

    const hemiLight = new THREE.HemisphereLight('#d9f0ff', '#5b6770', 0.85);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight('#fff8eb', 2.25);
    sunLight.position.copy(_sunDirection).multiplyScalar(48);
    if (!isSoftwareGl) {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(2048, 2048);
      sunLight.shadow.camera.near = 6;
      sunLight.shadow.camera.far = 160;
      sunLight.shadow.camera.left = -38;
      sunLight.shadow.camera.right = 38;
      sunLight.shadow.camera.top = 38;
      sunLight.shadow.camera.bottom = -38;
      sunLight.shadow.bias = -0.0005;
    }
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight('#93c5fd', 0.45);
    rimLight.position.set(-28, 18, -26);
    scene.add(rimLight);

    // =========================================================================
    // CONTINUOUS TERRAIN HEIGHT + INFINITE 3x3 STREAMING GOOGLE MAPS TILES
    // =========================================================================
    const fallbackTex = createProceduralTerrainFallbackTexture();
    const tileCache = new Map<string, THREE.Texture>();
    const roadCache = new Map<string, TileRoadData>();
    const buildingCache = new Map<string, RawBuildingFootprint[]>();
    const treeCache = new Map<string, RawMapTree[]>();
    const tileLoader = new THREE.TextureLoader();

    interface TerrainTileSlot {
      gx: number;
      gz: number;
      key: string;
      lat: number;
      lng: number;
      mesh: THREE.Mesh;
      geo: THREE.PlaneGeometry;
      mat: THREE.MeshStandardMaterial;
      satTex: THREE.Texture | null;
      roadData: TileRoadData | null;
      buildingsRaw: RawBuildingFootprint[] | null;
      buildingsMesh: THREE.Mesh | null;
      buildingColliders: BuildingCollider[];
      treesRaw: RawMapTree[] | null;
      treesBundle: TileTreesBundle | null;
      treeColliders: TreeCollider[];
    }

    const terrainGroup = new THREE.Group();
    scene.add(terrainGroup);
    const hiResTerrainGroup = new THREE.Group();
    scene.add(hiResTerrainGroup);
    const buildingsGroup = new THREE.Group();
    scene.add(buildingsGroup);
    const treesGroup = new THREE.Group();
    scene.add(treesGroup);

    const maxAnisotropy = isSoftwareGl
      ? 1
      : Math.min(16, renderer.capabilities.getMaxAnisotropy() || 8);

    let tileMeters = getSatelliteTileMeters(simRef.current.originLat, 19);
    let hiResMeters = tileMeters / 4; // zoom=21 (~37m per micro-tile)
    const tileSlots: TerrainTileSlot[] = [];

    for (let i = 0; i < 9; i++) {
      const geo = new THREE.PlaneGeometry(1, 1, TILE_SEGMENTS, TILE_SEGMENTS);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        map: fallbackTex,
        roughness: 0.85,
        metalness: 0.04,
        envMapIntensity: 0.42,
        polygonOffset: true,
        polygonOffsetFactor: 3,
        polygonOffsetUnits: 3,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = !isSoftwareGl;
      terrainGroup.add(mesh);
      tileSlots.push({
        gx: 99999,
        gz: 99999,
        key: '',
        lat: location.lat,
        lng: location.lng,
        mesh,
        geo,
        mat,
        satTex: null,
        roadData: null,
        buildingsRaw: null,
        buildingsMesh: null,
        buildingColliders: [],
        treesRaw: null,
        treesBundle: null,
        treeColliders: [],
      });
    }

    // 2x2 High-Resolution Near-Player Overlay Tiles (zoom=21, ~37m each, 0.84m mesh resolution)
    interface HiResTileSlot {
      hx: number;
      hz: number;
      key: string;
      lat: number;
      lng: number;
      mesh: THREE.Mesh;
      geo: THREE.PlaneGeometry;
      mat: THREE.MeshStandardMaterial;
      satTex: THREE.Texture | null;
      roadData: TileRoadData | null;
    }

    const hiResCache = new Map<string, THREE.Texture>();
    const hiResRoadCache = new Map<string, TileRoadData>();
    const hiResSlots: HiResTileSlot[] = [];

    for (let i = 0; i < 4; i++) {
      const geo = new THREE.PlaneGeometry(1, 1, HI_RES_TILE_SEGMENTS, HI_RES_TILE_SEGMENTS);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        map: fallbackTex,
        roughness: 0.84,
        metalness: 0.04,
        envMapIntensity: 0.44,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = !isSoftwareGl;
      mesh.renderOrder = 1;
      mesh.visible = false;
      hiResTerrainGroup.add(mesh);
      hiResSlots.push({
        hx: 99999,
        hz: 99999,
        key: '',
        lat: location.lat,
        lng: location.lng,
        mesh,
        geo,
        mat,
        satTex: null,
        roadData: null,
      });
    }

    // White Void floor disc + Custom World root container
    const voidFloorGroup = new THREE.Group();
    const voidDiscGeo = new THREE.CircleGeometry(28, 48);
    voidDiscGeo.rotateX(-Math.PI / 2);
    const voidDiscMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.2,
    });
    const voidDisc = new THREE.Mesh(voidDiscGeo, voidDiscMat);
    voidDisc.position.y = -0.01;
    voidDisc.receiveShadow = !isSoftwareGl;
    const voidRingGeo = new THREE.RingGeometry(15.6, 15.85, 64);
    voidRingGeo.rotateX(-Math.PI / 2);
    const voidRingMat = new THREE.MeshBasicMaterial({
      color: '#e2e8f0',
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    const voidRing = new THREE.Mesh(voidRingGeo, voidRingMat);
    voidRing.position.y = 0.002;
    voidFloorGroup.add(voidDisc, voidRing);
    scene.add(voidFloorGroup);

    const customWorldGroup = new THREE.Group();
    customWorldGroup.visible = false;
    scene.add(customWorldGroup);
    let customWorldMeshes: THREE.Object3D[] = [];
    let customWorldMaxY = 30;
    let customWorldName = '';

    const activeBuildingColliders: BuildingCollider[][] = tileSlots.map(
      (s) => s.buildingColliders,
    );
    const activeTreeColliders: TreeCollider[][] = tileSlots.map(
      (s) => s.treeColliders,
    );
    const sampleBuildingsAt = (px: number, py: number, pz: number, margin: number) =>
      appStageRef.current !== 'world' || worldEnvModeRef.current !== 'city'
        ? null
        : sampleCollidersPush(activeBuildingColliders, px, py, pz, margin);
    const sampleTreesAt = (px: number, py: number, pz: number, margin: number) =>
      appStageRef.current !== 'world' || worldEnvModeRef.current !== 'city'
        ? null
        : sampleTreeCollidersPush(activeTreeColliders, px, py, pz, margin);
    const sampleObstaclesAt = (px: number, py: number, pz: number, margin: number) =>
      sampleBuildingsAt(px, py, pz, margin) || sampleTreesAt(px, py, pz, margin * 0.72);

    const findClearSpawnPosition = (startX: number, startZ: number): { x: number; z: number } => {
      let x = startX;
      let z = startZ;
      if (!sampleBuildingsAt(x, 0, z, 1.2)) {
        return { x, z };
      }
      const angles = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (5 * Math.PI) / 4, (3 * Math.PI) / 2, (7 * Math.PI) / 4];
      for (let r = 2; r <= 36; r += 3) {
        for (const angle of angles) {
          const nx = startX + Math.cos(angle) * r;
          const nz = startZ + Math.sin(angle) * r;
          if (!sampleBuildingsAt(nx, 0, nz, 1.0)) {
            return { x: nx, z: nz };
          }
        }
      }
      return { x: startX, z: startZ + 4 };
    };

    const createRemoteCharacterModel = (character: string, name: string) => {
      const g = new THREE.Group();
      const limbs: THREE.Object3D[] = [];

      const isMario = character === 'mario';
      const isPizza = character === 'pizza';
      const isPikmin = character === 'pikmin';
      const isKnight = character === 'knight';
      const isCartoon = character === 'cartoon';
      const isPlane = character === 'plane';

      if (isPlane) {
        const bodyGeo = new THREE.ConeGeometry(0.35, 1.4, 8);
        bodyGeo.rotateX(Math.PI * 0.5);
        const body = new THREE.Mesh(bodyGeo, new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.3 }));
        body.position.y = 0.6;
        g.add(body);

        const wing = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.5), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3 }));
        wing.position.set(0, 0.6, 0);
        g.add(wing);

        const prop = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.12, 0.04), new THREE.MeshBasicMaterial({ color: '#1e293b' }));
        prop.position.set(0, 0.6, 0.75);
        g.add(prop);
        limbs.push(prop);
      } else {
        const primaryCol = isMario ? '#dc2626' : isPizza ? '#f97316' : isPikmin ? '#facc15' : isKnight ? '#3b82f6' : isCartoon ? '#ec4899' : '#0ea5e9';

        const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.22, 0.7, 8), new THREE.MeshStandardMaterial({ color: primaryCol, roughness: 0.4 }));
        torso.position.y = 0.85;
        g.add(torso);

        const head = new THREE.Mesh(new THREE.SphereGeometry(isPikmin ? 0.35 : 0.28, 12, 12), new THREE.MeshStandardMaterial({ color: isPikmin ? '#ffffff' : '#fde047', roughness: 0.2 }));
        head.position.y = 1.42;
        g.add(head);

        if (isPikmin) {
          const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6), new THREE.MeshBasicMaterial({ color: '#22c55e' }));
          stalk.position.set(0, 1.8, 0);
          g.add(stalk);
          const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), new THREE.MeshBasicMaterial({ color: '#ec4899' }));
          bulb.position.set(0, 2.02, 0);
          g.add(bulb);
        } else if (isMario) {
          const cap = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), new THREE.MeshStandardMaterial({ color: '#dc2626' }));
          cap.position.set(0, 1.58, 0);
          g.add(cap);
        } else if (isPizza) {
          const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.25, 8), new THREE.MeshStandardMaterial({ color: '#ffffff' }));
          hat.position.set(0, 1.62, 0);
          g.add(hat);
        } else if (isKnight) {
          const helm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 0.4), new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.8, roughness: 0.2 }));
          helm.position.set(0, 1.45, 0);
          g.add(helm);
        }

        const armGeo = new THREE.CylinderGeometry(0.08, 0.07, 0.55, 6);
        const armMat = new THREE.MeshStandardMaterial({ color: primaryCol, roughness: 0.5 });

        const leftArmPivot = new THREE.Group();
        leftArmPivot.position.set(-0.35, 1.12, 0);
        const leftArm = new THREE.Mesh(armGeo, armMat);
        leftArm.position.y = -0.25;
        leftArmPivot.add(leftArm);
        g.add(leftArmPivot);
        limbs.push(leftArmPivot);

        const rightArmPivot = new THREE.Group();
        rightArmPivot.position.set(0.35, 1.12, 0);
        const rightArm = new THREE.Mesh(armGeo, armMat);
        rightArm.position.y = -0.25;
        rightArmPivot.add(rightArm);
        g.add(rightArmPivot);
        limbs.push(rightArmPivot);

        const legGeo = new THREE.CylinderGeometry(0.09, 0.08, 0.6, 6);
        const legMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.5 });

        const leftLegPivot = new THREE.Group();
        leftLegPivot.position.set(-0.16, 0.5, 0);
        const leftLeg = new THREE.Mesh(legGeo, legMat);
        leftLeg.position.y = -0.3;
        leftLegPivot.add(leftLeg);
        g.add(leftLegPivot);
        limbs.push(leftLegPivot);

        const rightLegPivot = new THREE.Group();
        rightLegPivot.position.set(0.16, 0.5, 0);
        const rightLeg = new THREE.Mesh(legGeo, legMat);
        rightLeg.position.y = -0.3;
        rightLegPivot.add(rightLeg);
        g.add(rightLegPivot);
        limbs.push(rightLegPivot);
      }

      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.fillRect(0, 0, 256, 64);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 22px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${name} [${character}]`, 128, 32);
      }
      const tex = new THREE.CanvasTexture(canvas);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
      sprite.position.y = isPlane ? 1.6 : 2.3;
      sprite.scale.set(2.4, 0.6, 1);
      g.add(sprite);

      return { group: g, labelSprite: sprite, limbs };
    };

    const sampleRoadAt = (wx: number, wz: number) => {
      const gx = Math.round(wx / tileMeters);
      const gz = Math.round(wz / tileMeters);
      const slot = tileSlots.find((s) => s.gx === gx && s.gz === gz);
      if (!slot || !slot.roadData) return null;
      const lx = wx - gx * tileMeters;
      const lz = wz - gz * tileMeters;
      const u = lx / tileMeters + 0.5;
      const v = lz / tileMeters + 0.5;
      return sampleTileRoadData(slot.roadData, u, v, tileMeters);
    };

    const getWideMountainHeight = (wx: number, wz: number): number => {
      const sim = simRef.current;
      if (!sim.wideElevationGrid || sim.wideElevationGrid.length === 0) {
        return 0;
      }
      const u = THREE.MathUtils.clamp(wx / sim.wideSpanMetersLng + 0.5, 0, 1);
      const v = THREE.MathUtils.clamp(wz / sim.wideSpanMetersLat + 0.5, 0, 1);
      const elev = sampleGridBilinear(sim.wideElevationGrid, sim.wideGridSize, u, 1 - v);
      return THREE.MathUtils.clamp((elev - sim.wideCenterElev) * 0.68, -140, 880);
    };

    const getTerrainHeight = (wx: number, wz: number): number => {
      if (appStageRef.current !== 'world') {
        return 0;
      }
      if (worldEnvModeRef.current === 'custom_world') {
        if (customWorldMeshes.length === 0) return 0;
        _rayOrigin.set(wx, customWorldMaxY + 14, wz);
        _groundRaycaster.set(_rayOrigin, _downVec);
        const hits = _groundRaycaster.intersectObjects(customWorldMeshes, false);
        return hits.length > 0 ? hits[0].point.y : 0;
      }
      const sim = simRef.current;
      let localH = 0;
      if (sim.elevationGrid && sim.elevationGrid.length > 0) {
        const u = THREE.MathUtils.clamp(wx / sim.elevationSpanMetersLng + 0.5, 0, 1);
        const v = THREE.MathUtils.clamp(wz / sim.elevationSpanMetersLat + 0.5, 0, 1);
        const sampled = sampleGridBilinear(
          sim.elevationGrid,
          sim.elevationGridSize,
          u,
          1 - v,
        );
        localH = THREE.MathUtils.clamp(
          (sampled - sim.localCenterElev) * sim.elevationScale,
          -80,
          180,
        );
      }

      const wideH = getWideMountainHeight(wx, wz);
      const radialDist = Math.max(Math.abs(wx), Math.abs(wz));
      const mountainBlend =
        sim.wideElevationGrid && sim.wideElevationGrid.length > 0
          ? THREE.MathUtils.smoothstep(radialDist, tileMeters * 0.95, tileMeters * 1.52)
          : 0;
      const realH = THREE.MathUtils.lerp(localH, wideH, mountainBlend);

      // Smooth continuous undulations anywhere on Earth + subtle origin well pocket
      const distCenter = Math.hypot(wx, wz);
      const wellDepression = distCenter < 4.0 ? -0.14 * (1 - distCenter / 4.0) : 0;
      const gentleHills =
        Math.sin(wx * 0.14) * Math.cos(wz * 0.13) * 0.24 +
        Math.sin(wx * 0.28 - wz * 0.24) * 0.08 +
        Math.cos(wx * 0.52 + wz * 0.48) * 0.02;

      if (isRoad2DModeRef.current) {
        const flatRoadLevel = realH * 0.2 + gentleHills * 0.05 + wellDepression * 0.35;
        const rs = sampleRoadAt(wx, wz);
        if (rs && !rs.onRoad) {
          const grassRise = THREE.MathUtils.clamp(rs.depthMeters / 0.85, 0.22, 1.0) * 0.46;
          return flatRoadLevel + grassRise;
        }
        return flatRoadLevel;
      }

      return realH + gentleHills * (1 - mountainBlend * 0.75) + wellDepression;
    };

    // Real 3D surrounding mountain panorama mesh driven by wide-area Google Elevation + ESRI imagery
    const MOUNTAIN_SPAN_METERS = 3800;
    const MOUNTAIN_SEGMENTS = isSoftwareGl ? 56 : 84;
    const mountainGeo = new THREE.PlaneGeometry(
      MOUNTAIN_SPAN_METERS,
      MOUNTAIN_SPAN_METERS,
      MOUNTAIN_SEGMENTS,
      MOUNTAIN_SEGMENTS,
    );
    mountainGeo.rotateX(-Math.PI / 2);
    {
      const vCount = mountainGeo.attributes.position.count;
      const initColors = new Float32Array(vCount * 3).fill(1);
      mountainGeo.setAttribute('color', new THREE.BufferAttribute(initColors, 3));
    }
    const mountainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.3,
      polygonOffset: true,
      polygonOffsetFactor: 5,
      polygonOffsetUnits: 5,
    });
    const mountainMesh = new THREE.Mesh(mountainGeo, mountainMat);
    mountainMesh.position.y = -0.85;
    mountainMesh.receiveShadow = !isSoftwareGl;
    scene.add(mountainMesh);
    let mountainTex: THREE.Texture | null = null;

    // Distant base skirt below mountain horizon
    const skirtGeo = new THREE.PlaneGeometry(5200, 5200);
    skirtGeo.rotateX(-Math.PI / 2);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: isRoad2DModeRef.current ? '#2b5e30' : '#5a6a60',
      roughness: 0.96,
      metalness: 0.01,
      envMapIntensity: 0.2,
    });
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.position.y = -45;
    scene.add(skirtMesh);

    const buildTileGeometry = (slot: TerrainTileSlot, gx: number, gz: number) => {
      const centerX = gx * tileMeters;
      const centerZ = gz * tileMeters;
      slot.mesh.position.set(centerX, 0, centerZ);

      const pos = slot.geo.attributes.position as THREE.BufferAttribute;
      const uv = slot.geo.attributes.uv as THREE.BufferAttribute;
      const innerHalf = hiResMeters * 0.5 - 2.4;

      for (let r = 0; r <= TILE_SEGMENTS; r++) {
        const tz = r / TILE_SEGMENTS - 0.5;
        for (let c = 0; c <= TILE_SEGMENTS; c++) {
          const tx = c / TILE_SEGMENTS - 0.5;
          const idx = r * (TILE_SEGMENTS + 1) + c;
          const lx = tx * tileMeters;
          const lz = tz * tileMeters;
          const wx = centerX + lx;
          const wz = centerZ + lz;
          let wy = getTerrainHeight(wx, wz);

          // Depress macro terrain vertices inside active visible hi-res tiles so coarse chords never poke through
          for (let h = 0; h < hiResSlots.length; h++) {
            const hs = hiResSlots[h];
            if (
              hs.mesh.visible &&
              Math.abs(wx - hs.mesh.position.x) < innerHalf &&
              Math.abs(wz - hs.mesh.position.z) < innerHalf
            ) {
              wy -= 0.55;
              break;
            }
          }

          pos.setXYZ(idx, lx, wy, lz);
          uv.setXY(idx, c / TILE_SEGMENTS, 1 - r / TILE_SEGMENTS);
        }
      }
      pos.needsUpdate = true;
      uv.needsUpdate = true;
      slot.geo.computeVertexNormals();
      slot.geo.computeBoundingSphere();
    };

    const rebuildMacroUnderHiRes = () => {
      const hiCenterX = (activeHiResX + 1) * hiResMeters;
      const hiCenterZ = (activeHiResZ + 1) * hiResMeters;
      const coverRange = tileMeters * 0.65 + hiResMeters;
      for (const slot of tileSlots) {
        if (slot.gx >= 9999) continue;
        const sx = slot.gx * tileMeters;
        const sz = slot.gz * tileMeters;
        if (Math.abs(sx - hiCenterX) < coverRange && Math.abs(sz - hiCenterZ) < coverRange) {
          buildTileGeometry(slot, slot.gx, slot.gz);
        }
      }
    };

    let cancelledLocationFetch = false;
    let useEsriSatFallback = false;

    const applyTileAppearance = (slot: TerrainTileSlot) => {
      if (isRoad2DModeRef.current) {
        slot.mat.map = slot.roadData ? slot.roadData.texture : fallbackTex;
        slot.mat.roughness = 0.92;
      } else {
        slot.mat.map = slot.satTex || fallbackTex;
        slot.mat.roughness = 0.85;
      }
      slot.mat.needsUpdate = true;
    };

    const ensureRoadDataForSlot = (slot: TerrainTileSlot) => {
      const cacheKey = slot.key;
      const cachedRoad = roadCache.get(cacheKey);
      if (cachedRoad) {
        slot.roadData = cachedRoad;
        applyTileAppearance(slot);
        buildTileGeometry(slot, slot.gx, slot.gz);
        return;
      }

      void fetchTileRoadData(slot.lat, slot.lng, 19).then((roadData) => {
        if (!roadData) return;
        if (cancelledLocationFetch) {
          roadData.texture.dispose();
          return;
        }
        if (roadCache.size > 28) {
          const oldestKey = roadCache.keys().next().value;
          if (oldestKey) {
            roadCache.get(oldestKey)?.texture.dispose();
            roadCache.delete(oldestKey);
          }
        }
        roadCache.set(cacheKey, roadData);
        if (slot.key === cacheKey) {
          slot.roadData = roadData;
          applyTileAppearance(slot);
          buildTileGeometry(slot, slot.gx, slot.gz);
        }
      });
    };

    const clearSlotBuildings = (slot: TerrainTileSlot) => {
      if (slot.buildingsMesh) {
        buildingsGroup.remove(slot.buildingsMesh);
        slot.buildingsMesh.geometry.dispose();
        slot.buildingsMesh = null;
      }
      slot.buildingColliders = [];
      const slotIdx = tileSlots.indexOf(slot);
      if (slotIdx !== -1) activeBuildingColliders[slotIdx] = slot.buildingColliders;
    };

    const rebuildSlotBuildings = (slot: TerrainTileSlot) => {
      clearSlotBuildings(slot);
      if (!slot.buildingsRaw || slot.buildingsRaw.length === 0) return;
      const bundle = buildTileBuildingsBundle(
        slot.buildingsRaw,
        slot.lat,
        slot.lng,
        slot.gx * tileMeters,
        slot.gz * tileMeters,
        getTerrainHeight,
        isSoftwareGl,
      );
      if (!bundle) return;
      slot.buildingsMesh = bundle.mesh;
      slot.buildingColliders = bundle.colliders;
      const slotIdx = tileSlots.indexOf(slot);
      if (slotIdx !== -1) activeBuildingColliders[slotIdx] = slot.buildingColliders;
      buildingsGroup.add(bundle.mesh);
    };

    const ensureBuildingsForSlot = (slot: TerrainTileSlot) => {
      const cacheKey = slot.key;
      const cachedBld = buildingCache.get(cacheKey);
      if (cachedBld) {
        slot.buildingsRaw = cachedBld;
        rebuildSlotBuildings(slot);
        return;
      }

      void fetchTileBuildingFootprints(slot.lat, slot.lng, 19).then((footprints) => {
        if (cancelledLocationFetch) return;
        if (buildingCache.size > 28) {
          const oldestKey = buildingCache.keys().next().value;
          if (oldestKey) buildingCache.delete(oldestKey);
        }
        buildingCache.set(cacheKey, footprints);
        if (slot.key === cacheKey) {
          slot.buildingsRaw = footprints;
          rebuildSlotBuildings(slot);
        }
      });
    };

    const clearSlotTrees = (slot: TerrainTileSlot) => {
      if (slot.treesBundle) {
        treesGroup.remove(slot.treesBundle.group);
        slot.treesBundle.dispose();
        slot.treesBundle = null;
      }
      slot.treeColliders = [];
      const slotIdx = tileSlots.indexOf(slot);
      if (slotIdx !== -1) activeTreeColliders[slotIdx] = slot.treeColliders;
    };

    const rebuildSlotTrees = (slot: TerrainTileSlot) => {
      clearSlotTrees(slot);
      if (!slot.treesRaw || slot.treesRaw.length === 0) return;
      const bundle = buildTileTreesBundle(
        slot.treesRaw,
        slot.lat,
        slot.lng,
        slot.gx * tileMeters,
        slot.gz * tileMeters,
        getTerrainHeight,
        location.altitude,
        isSoftwareGl,
      );
      if (!bundle) return;
      slot.treesBundle = bundle;
      slot.treeColliders = bundle.colliders;
      const slotIdx = tileSlots.indexOf(slot);
      if (slotIdx !== -1) activeTreeColliders[slotIdx] = slot.treeColliders;
      treesGroup.add(bundle.group);
    };

    const ensureTreesForSlot = (slot: TerrainTileSlot) => {
      const cacheKey = slot.key;
      const cachedTrees = treeCache.get(cacheKey);
      if (cachedTrees) {
        slot.treesRaw = cachedTrees;
        rebuildSlotTrees(slot);
        return;
      }

      void fetchTileTrees(slot.lat, slot.lng, 19).then((trees) => {
        if (cancelledLocationFetch) return;
        if (treeCache.size > 28) {
          const oldestKey = treeCache.keys().next().value;
          if (oldestKey) treeCache.delete(oldestKey);
        }
        treeCache.set(cacheKey, trees);
        if (slot.key === cacheKey) {
          slot.treesRaw = trees;
          rebuildSlotTrees(slot);
        }
      });
    };

    const assignSlotToTile = (slot: TerrainTileSlot, gx: number, gz: number) => {
      const sim = simRef.current;
      const tileCenter = localToLatLng(
        sim.originLat,
        sim.originLng,
        gx * tileMeters,
        gz * tileMeters,
      );
      const cacheKey = `${tileCenter.lat.toFixed(5)},${tileCenter.lng.toFixed(5)}`;
      slot.gx = gx;
      slot.gz = gz;
      slot.key = cacheKey;
      slot.lat = tileCenter.lat;
      slot.lng = tileCenter.lng;
      slot.satTex = tileCache.get(cacheKey) || null;
      slot.roadData = roadCache.get(cacheKey) || null;
      slot.buildingsRaw = buildingCache.get(cacheKey) || null;
      slot.treesRaw = treeCache.get(cacheKey) || null;

      buildTileGeometry(slot, gx, gz);
      applyTileAppearance(slot);
      if (slot.buildingsRaw) {
        rebuildSlotBuildings(slot);
      } else {
        clearSlotBuildings(slot);
        ensureBuildingsForSlot(slot);
      }
      if (slot.treesRaw) {
        rebuildSlotTrees(slot);
      } else {
        clearSlotTrees(slot);
        ensureTreesForSlot(slot);
      }

      if (isRoad2DModeRef.current && !slot.roadData) {
        ensureRoadDataForSlot(slot);
      }

      if (slot.satTex) {
        return;
      }

      const loadEsriTile = () => {
        void fetchMercatorCompositeCanvas(
          tileCenter.lat,
          tileCenter.lng,
          19,
          'esri',
          512,
        ).then((canvas) => {
          if (!canvas || cancelledLocationFetch) return;
          const tex = new THREE.CanvasTexture(canvas);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = isSoftwareGl ? 1 : 8;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.needsUpdate = true;

          if (tileCache.size > 28) {
            const oldestKey = tileCache.keys().next().value;
            if (oldestKey) {
              tileCache.get(oldestKey)?.dispose();
              tileCache.delete(oldestKey);
            }
          }
          tileCache.set(cacheKey, tex);

          if (slot.key === cacheKey) {
            slot.satTex = tex;
            applyTileAppearance(slot);
          }
        });
      };

      if (useEsriSatFallback || isStaticHostingDetected()) {
        loadEsriTile();
        return;
      }

      const satUrl = `/api/maps/satellite?lat=${tileCenter.lat}&lng=${tileCenter.lng}&zoom=19&maptype=satellite`;
      tileLoader.load(
        satUrl,
        (tex) => {
          if (cancelledLocationFetch) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = isSoftwareGl ? 1 : 8;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;

          if (tileCache.size > 28) {
            const oldestKey = tileCache.keys().next().value;
            if (oldestKey) {
              tileCache.get(oldestKey)?.dispose();
              tileCache.delete(oldestKey);
            }
          }
          tileCache.set(cacheKey, tex);

          if (slot.key === cacheKey) {
            slot.satTex = tex;
            applyTileAppearance(slot);
          }
        },
        undefined,
        () => {
          useEsriSatFallback = true;
          loadEsriTile();
        },
      );
    };

    let activeTileCenterX = 99999;
    let activeTileCenterZ = 99999;

    const updateStreamingTiles = (playerX: number, playerZ: number, force = false) => {
      const curGx = Math.round(playerX / tileMeters);
      const curGz = Math.round(playerZ / tileMeters);
      if (!force && curGx === activeTileCenterX && curGz === activeTileCenterZ) {
        return;
      }
      activeTileCenterX = curGx;
      activeTileCenterZ = curGz;

      const desired: Array<{ gx: number; gz: number }> = [];
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          desired.push({ gx: curGx + dx, gz: curGz + dz });
        }
      }

      const usedSlots = new Set<TerrainTileSlot>();
      const missingCoords: Array<{ gx: number; gz: number }> = [];

      for (const coord of desired) {
        const match = tileSlots.find(
          (s) => !force && s.gx === coord.gx && s.gz === coord.gz,
        );
        if (match) {
          usedSlots.add(match);
        } else {
          missingCoords.push(coord);
        }
      }

      let missIdx = 0;
      for (const slot of tileSlots) {
        if (!usedSlots.has(slot) && missIdx < missingCoords.length) {
          const coord = missingCoords[missIdx++];
          assignSlotToTile(slot, coord.gx, coord.gz);
        }
      }
    };

    const buildHiResGeometry = (slot: HiResTileSlot, hx: number, hz: number) => {
      const centerX = (hx + 0.5) * hiResMeters;
      const centerZ = (hz + 0.5) * hiResMeters;
      slot.mesh.position.set(centerX, 0, centerZ);

      const pos = slot.geo.attributes.position as THREE.BufferAttribute;
      const uv = slot.geo.attributes.uv as THREE.BufferAttribute;

      for (let r = 0; r <= HI_RES_TILE_SEGMENTS; r++) {
        const tz = r / HI_RES_TILE_SEGMENTS - 0.5;
        for (let c = 0; c <= HI_RES_TILE_SEGMENTS; c++) {
          const tx = c / HI_RES_TILE_SEGMENTS - 0.5;
          const idx = r * (HI_RES_TILE_SEGMENTS + 1) + c;
          const lx = tx * hiResMeters;
          const lz = tz * hiResMeters;
          const wy = getTerrainHeight(centerX + lx, centerZ + lz) + 0.045;
          pos.setXYZ(idx, lx, wy, lz);
          uv.setXY(idx, c / HI_RES_TILE_SEGMENTS, 1 - r / HI_RES_TILE_SEGMENTS);
        }
      }
      pos.needsUpdate = true;
      uv.needsUpdate = true;
      slot.geo.computeVertexNormals();
      slot.geo.computeBoundingSphere();
    };

    const applyHiResAppearance = (slot: HiResTileSlot) => {
      const wasVisible = slot.mesh.visible;
      if (isRoad2DModeRef.current) {
        if (slot.roadData) {
          slot.roadData.texture.anisotropy = maxAnisotropy;
          slot.mat.map = slot.roadData.texture;
          slot.mat.roughness = 0.9;
          slot.mesh.visible = true;
        } else {
          slot.mesh.visible = false;
        }
      } else if (slot.satTex) {
        slot.mat.map = slot.satTex;
        slot.mat.roughness = 0.84;
        slot.mesh.visible = true;
      } else {
        slot.mesh.visible = false;
      }
      slot.mat.needsUpdate = true;
      if (slot.mesh.visible && !wasVisible) {
        rebuildMacroUnderHiRes();
      }
    };

    const ensureHiResRoadForSlot = (slot: HiResTileSlot) => {
      const cacheKey = slot.key;
      const cached = hiResRoadCache.get(cacheKey);
      if (cached) {
        slot.roadData = cached;
        applyHiResAppearance(slot);
        return;
      }
      void fetchTileRoadData(slot.lat, slot.lng, 21, 512).then((roadData) => {
        if (!roadData) return;
        if (cancelledLocationFetch) {
          roadData.texture.dispose();
          return;
        }
        if (hiResRoadCache.size > 16) {
          const oldestKey = hiResRoadCache.keys().next().value;
          if (oldestKey) {
            hiResRoadCache.get(oldestKey)?.texture.dispose();
            hiResRoadCache.delete(oldestKey);
          }
        }
        roadData.texture.anisotropy = maxAnisotropy;
        hiResRoadCache.set(cacheKey, roadData);
        if (slot.key === cacheKey) {
          slot.roadData = roadData;
          applyHiResAppearance(slot);
        }
      });
    };

    const assignHiResSlot = (slot: HiResTileSlot, hx: number, hz: number) => {
      const sim = simRef.current;
      const tileCenter = localToLatLng(
        sim.originLat,
        sim.originLng,
        (hx + 0.5) * hiResMeters,
        (hz + 0.5) * hiResMeters,
      );
      const cacheKey = `hr:${tileCenter.lat.toFixed(6)},${tileCenter.lng.toFixed(6)}`;
      slot.hx = hx;
      slot.hz = hz;
      slot.key = cacheKey;
      slot.lat = tileCenter.lat;
      slot.lng = tileCenter.lng;
      slot.satTex = hiResCache.get(cacheKey) || null;
      slot.roadData = hiResRoadCache.get(cacheKey) || null;

      buildHiResGeometry(slot, hx, hz);
      applyHiResAppearance(slot);

      if (isRoad2DModeRef.current && !slot.roadData) {
        ensureHiResRoadForSlot(slot);
      }

      if (slot.satTex) return;

      const loadHiResEsri = () => {
        void fetchMercatorCompositeCanvas(
          tileCenter.lat,
          tileCenter.lng,
          21,
          'esri',
          1024,
        ).then((canvas) => {
          if (!canvas || cancelledLocationFetch) return;
          const tex = new THREE.CanvasTexture(canvas);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = maxAnisotropy;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.needsUpdate = true;

          if (hiResCache.size > 16) {
            const oldestKey = hiResCache.keys().next().value;
            if (oldestKey) {
              hiResCache.get(oldestKey)?.dispose();
              hiResCache.delete(oldestKey);
            }
          }
          hiResCache.set(cacheKey, tex);
          if (slot.key === cacheKey) {
            slot.satTex = tex;
            applyHiResAppearance(slot);
          }
        });
      };

      if (useEsriSatFallback || isStaticHostingDetected()) {
        loadHiResEsri();
        return;
      }

      const hiSatUrl = `/api/maps/satellite?lat=${tileCenter.lat}&lng=${tileCenter.lng}&zoom=21&maptype=satellite`;
      tileLoader.load(
        hiSatUrl,
        (tex) => {
          if (cancelledLocationFetch) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = maxAnisotropy;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;

          if (hiResCache.size > 16) {
            const oldestKey = hiResCache.keys().next().value;
            if (oldestKey) {
              hiResCache.get(oldestKey)?.dispose();
              hiResCache.delete(oldestKey);
            }
          }
          hiResCache.set(cacheKey, tex);
          if (slot.key === cacheKey) {
            slot.satTex = tex;
            applyHiResAppearance(slot);
          }
        },
        undefined,
        () => {
          useEsriSatFallback = true;
          loadHiResEsri();
        },
      );
    };

    let activeHiResX = 99999;
    let activeHiResZ = 99999;

    const updateHiResLocalTiles = (playerX: number, playerZ: number, force = false) => {
      if (!hiResMapEnabledRef.current) return;
      const ix = Math.floor(playerX / hiResMeters);
      const iz = Math.floor(playerZ / hiResMeters);
      const fx = playerX / hiResMeters - ix;
      const fz = playerZ / hiResMeters - iz;
      const startHx = ix + (fx >= 0.5 ? 0 : -1);
      const startHz = iz + (fz >= 0.5 ? 0 : -1);

      if (!force && startHx === activeHiResX && startHz === activeHiResZ) {
        return;
      }
      activeHiResX = startHx;
      activeHiResZ = startHz;

      const desired: Array<{ hx: number; hz: number }> = [
        { hx: startHx, hz: startHz },
        { hx: startHx + 1, hz: startHz },
        { hx: startHx, hz: startHz + 1 },
        { hx: startHx + 1, hz: startHz + 1 },
      ];

      const used = new Set<HiResTileSlot>();
      const missing: Array<{ hx: number; hz: number }> = [];

      for (const coord of desired) {
        const match = hiResSlots.find(
          (s) => !force && s.hx === coord.hx && s.hz === coord.hz,
        );
        if (match) used.add(match);
        else missing.push(coord);
      }

      let mIdx = 0;
      for (const slot of hiResSlots) {
        if (!used.has(slot) && mIdx < missing.length) {
          const coord = missing[mIdx++];
          assignHiResSlot(slot, coord.hx, coord.hz);
        }
      }
      rebuildMacroUnderHiRes();
    };

    const rebuildAllActiveTiles = () => {
      for (const slot of tileSlots) {
        if (slot.gx < 9999) {
          applyTileAppearance(slot);
          buildTileGeometry(slot, slot.gx, slot.gz);
          if (slot.buildingsRaw) {
            rebuildSlotBuildings(slot);
          }
          if (slot.treesRaw) {
            rebuildSlotTrees(slot);
          }
          if (isRoad2DModeRef.current && !slot.roadData) {
            ensureRoadDataForSlot(slot);
          }
        }
      }
      if (hiResMapEnabledRef.current) {
        for (const slot of hiResSlots) {
          if (slot.hx < 9999) {
            applyHiResAppearance(slot);
            buildHiResGeometry(slot, slot.hx, slot.hz);
            if (isRoad2DModeRef.current && !slot.roadData) {
              ensureHiResRoadForSlot(slot);
            }
          }
        }
      }
    };

    updateStreamingTiles(0, 0, true);
    if (hiResMapEnabledRef.current) {
      updateHiResLocalTiles(0, 0, true);
    }

    // =========================================================================
    // 1. SMOOTH HYDROVENTURE LIQUID SURFACE + TEARDROP SPLASHES + CHARGE ORB
    // =========================================================================
    const sph = new SphFluidSystem();
    const smoothWater = new SmoothWaterRenderer(isSoftwareGl);
    scene.add(smoothWater.group);

    // Water vortex compression charge ring
    const chargeRingGeo = new THREE.RingGeometry(0.18, 0.24, 36);
    chargeRingGeo.rotateX(-Math.PI / 2);
    const chargeRingMat = new THREE.MeshBasicMaterial({
      color: '#67e8f9',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const chargeRingMesh = new THREE.Mesh(chargeRingGeo, chargeRingMat);
    chargeRingMesh.renderOrder = 4;
    chargeRingMesh.visible = false;
    scene.add(chargeRingMesh);

    // Hydro Explosion shockwave torus
    const shockwaveGeo = new THREE.RingGeometry(0.2, 0.42, 40);
    shockwaveGeo.rotateX(-Math.PI / 2);
    const shockwaveMat = new THREE.MeshBasicMaterial({
      color: '#a5f3fc',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const shockwaveMesh = new THREE.Mesh(shockwaveGeo, shockwaveMat);
    shockwaveMesh.renderOrder = 4;
    shockwaveMesh.visible = false;
    scene.add(shockwaveMesh);

    // =========================================================================
    // 2. SINGLE SOLID SLIPPERY ICE BLOCK
    // =========================================================================
    const iceBlockGroup = new THREE.Group();
    const iceBlockMat = new THREE.MeshPhysicalMaterial({
      color: '#bae6fd',
      emissive: '#0284c7',
      emissiveIntensity: 0.2,
      roughness: 0.08,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      flatShading: true,
      envMapIntensity: 2.1,
      transparent: true,
      opacity: 0.91,
    });
    const iceCoreMat = new THREE.MeshStandardMaterial({
      color: '#e0f2fe',
      emissive: '#38bdf8',
      emissiveIntensity: 0.35,
      roughness: 0.25,
    });

    const iceSlab = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.45, 0.3, 6),
      iceBlockMat,
    );
    iceSlab.scale.set(1.02, 1.0, 1.24);
    iceSlab.rotation.y = Math.PI / 6;
    iceSlab.castShadow = !isSoftwareGl;
    iceBlockGroup.add(iceSlab);

    const iceCrown = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 0.16, 0.56),
      iceBlockMat,
    );
    iceCrown.position.y = 0.09;
    iceCrown.rotation.y = 0.25;
    iceBlockGroup.add(iceCrown);

    const iceInnerCore = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.18, 0),
      iceCoreMat,
    );
    iceInnerCore.scale.set(1.2, 0.7, 1.35);
    iceBlockGroup.add(iceInnerCore);

    iceBlockGroup.scale.setScalar(0.62);
    iceBlockGroup.visible = false;
    scene.add(iceBlockGroup);

    // =========================================================================
    // 3. STORM CLOUD + RAIN-TO-WATER CURTAIN + 3D LIGHTNING BOLT
    // =========================================================================
    const cloudPuffGeo = new THREE.IcosahedronGeometry(0.145, 2);
    const cloudPuffMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: '#94a3b8',
      emissiveIntensity: 0.18,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.7,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const cloudInstances = new THREE.InstancedMesh(
      cloudPuffGeo,
      cloudPuffMat,
      SPH_PARTICLE_COUNT,
    );
    cloudInstances.frustumCulled = false;
    cloudInstances.visible = false;
    scene.add(cloudInstances);

    // Dense animated rain curtain when Cloud rains down onto terrain
    const rainPositions = new Float32Array(RAIN_STREAK_COUNT * 6);
    const rainSeeds = new Float32Array(RAIN_STREAK_COUNT * 3);
    for (let i = 0; i < RAIN_STREAK_COUNT; i++) {
      rainSeeds[i * 3] = (Math.random() - 0.5) * 2.2;
      rainSeeds[i * 3 + 1] = Math.random();
      rainSeeds[i * 3 + 2] = (Math.random() - 0.5) * 2.2;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: '#7dd3fc',
      transparent: true,
      opacity: 0.85,
    });
    const rainLines = new THREE.LineSegments(rainGeo, rainMat);
    rainLines.frustumCulled = false;
    rainLines.visible = false;
    scene.add(rainLines);

    // Growing rain puddle preview beneath raining cloud
    const rainPoolGeo = new THREE.CircleGeometry(1, 28);
    rainPoolGeo.rotateX(-Math.PI / 2);
    const rainPoolMat = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      roughness: 0.05,
      metalness: 0.12,
      envMapIntensity: 1.9,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const rainPoolMesh = new THREE.Mesh(rainPoolGeo, rainPoolMat);
    rainPoolMesh.renderOrder = 4;
    rainPoolMesh.visible = false;
    scene.add(rainPoolMesh);

    // 3D Jagged Branching Lightning Bolt + Flash Light
    const lightningMaxSegs = 28;
    const lightningVerts = new Float32Array(lightningMaxSegs * 6);
    const lightningGeo = new THREE.BufferGeometry();
    lightningGeo.setAttribute('position', new THREE.BufferAttribute(lightningVerts, 3));
    const lightningMat = new THREE.LineBasicMaterial({
      color: '#e0f2fe',
      transparent: true,
      opacity: 1.0,
    });
    const lightningLines = new THREE.LineSegments(lightningGeo, lightningMat);
    lightningLines.frustumCulled = false;
    lightningLines.visible = false;
    scene.add(lightningLines);

    const lightningLight = new THREE.PointLight('#bae6fd', 0, 26);
    scene.add(lightningLight);

    const spawnLightningStrike = (cx: number, cy: number, cz: number) => {
      const groundY = getTerrainHeight(cx, cz);
      const targetX = cx + (Math.random() - 0.5) * 0.9;
      const targetZ = cz + (Math.random() - 0.5) * 0.9;

      let segIdx = 0;
      const steps = 10;
      let prevX = cx;
      let prevY = cy - 0.15;
      let prevZ = cz;

      for (let s = 1; s <= steps && segIdx < lightningMaxSegs; s++) {
        const t = s / steps;
        const jitter = s === steps ? 0 : 0.48 * (1 - t * 0.5);
        const nx = THREE.MathUtils.lerp(cx, targetX, t) + (Math.random() - 0.5) * jitter;
        const ny = THREE.MathUtils.lerp(cy - 0.15, groundY, t);
        const nz = THREE.MathUtils.lerp(cz, targetZ, t) + (Math.random() - 0.5) * jitter;

        lightningVerts[segIdx * 6] = prevX;
        lightningVerts[segIdx * 6 + 1] = prevY;
        lightningVerts[segIdx * 6 + 2] = prevZ;
        lightningVerts[segIdx * 6 + 3] = nx;
        lightningVerts[segIdx * 6 + 4] = ny;
        lightningVerts[segIdx * 6 + 5] = nz;
        segIdx++;

        // Add jagged fork branches mid-air
        if (s > 2 && s < 8 && Math.random() > 0.35 && segIdx + 2 < lightningMaxSegs) {
          const bx1 = nx + (Math.random() - 0.5) * 0.85;
          const by1 = ny - 0.55;
          const bz1 = nz + (Math.random() - 0.5) * 0.85;
          lightningVerts[segIdx * 6] = nx;
          lightningVerts[segIdx * 6 + 1] = ny;
          lightningVerts[segIdx * 6 + 2] = nz;
          lightningVerts[segIdx * 6 + 3] = bx1;
          lightningVerts[segIdx * 6 + 4] = by1;
          lightningVerts[segIdx * 6 + 5] = bz1;
          segIdx++;

          const bx2 = bx1 + (Math.random() - 0.5) * 0.65;
          const by2 = by1 - 0.45;
          const bz2 = bz1 + (Math.random() - 0.5) * 0.65;
          lightningVerts[segIdx * 6] = bx1;
          lightningVerts[segIdx * 6 + 1] = by1;
          lightningVerts[segIdx * 6 + 2] = bz1;
          lightningVerts[segIdx * 6 + 3] = bx2;
          lightningVerts[segIdx * 6 + 4] = by2;
          lightningVerts[segIdx * 6 + 5] = bz2;
          segIdx++;
        }

        prevX = nx;
        prevY = ny;
        prevZ = nz;
      }

      lightningGeo.setDrawRange(0, segIdx * 2);
      lightningGeo.attributes.position.needsUpdate = true;
      lightningLines.visible = true;

      lightningLight.position.set(targetX, groundY + 1.2, targetZ);
      lightningLight.intensity = 18;
      simRef.current.lightningAge = 0;

      // Ground shock ring at strike point
      shockwaveMesh.position.set(targetX, groundY + 0.05, targetZ);
      shockwaveMesh.scale.setScalar(1);
      shockwaveMat.color.set('#e0f2fe');
      shockwaveMesh.visible = true;
      simRef.current.explosionShockAge = 0;
    };

    // Secondary ambient sparks / ice dust / gentle cloud mist
    const fxPositions = new Float32Array(PRECIPITATION_COUNT * 3);
    const fxVelocities = new Float32Array(PRECIPITATION_COUNT * 3);
    const fxLife = new Float32Array(PRECIPITATION_COUNT);
    for (let i = 0; i < PRECIPITATION_COUNT; i++) {
      fxLife[i] = Math.random();
    }
    const fxGeo = new THREE.BufferGeometry();
    fxGeo.setAttribute('position', new THREE.BufferAttribute(fxPositions, 3));
    const fxMat = new THREE.PointsMaterial({
      color: '#a5f3fc',
      size: 0.055,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const fxSystem = new THREE.Points(fxGeo, fxMat);
    fxSystem.frustumCulled = false;
    scene.add(fxSystem);

    // Click-to-move arrival ripple ring
    const rippleRingGeo = new THREE.RingGeometry(0.18, 0.25, 32);
    rippleRingGeo.rotateX(-Math.PI / 2);
    const rippleRingMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const rippleRingMesh = new THREE.Mesh(rippleRingGeo, rippleRingMat);
    rippleRingMesh.renderOrder = 4;
    rippleRingMesh.visible = false;
    scene.add(rippleRingMesh);

    const triggerRippleAt = (x: number, z: number) => {
      const gy = getTerrainHeight(x, z);
      simRef.current.rippleAge = 0;
      rippleRingMesh.position.set(x, gy + 0.075, z);
      rippleRingMesh.scale.setScalar(1);
      rippleRingMesh.visible = true;
    };

    const trailMax = 90;
    const trailPoints = new Float32Array(trailMax * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPoints, 3));
    const trailMat = new THREE.LineBasicMaterial({
      color: '#22d3ee',
      transparent: true,
      opacity: 0.55,
    });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    trailLine.frustumCulled = false;
    scene.add(trailLine);
    let trailCount = 0;
    const lastTrailSample = new THREE.Vector3(0, 0, 0);

    // =========================================================================
    // COMPOSITE STARTING WELL & IN-GROUND PHASE STATIONS
    // =========================================================================
    const nodeObjectsGroup = new THREE.Group();
    scene.add(nodeObjectsGroup);
    let animatedNodes: AnimatedFixtureRef[] = buildCompositeFixtures(
      nodesRef.current,
      nodeObjectsGroup,
      getTerrainHeight,
      isSoftwareGl,
    );

    const startWell =
      nodesRef.current.find((n) => n.isStartingWell) || nodesRef.current[0];
    const initialPos = findClearSpawnPosition(startWell ? startWell.x : 0, startWell ? startWell.z : 0);
    sph.spawnAtWell(
      initialPos.x,
      initialPos.z,
      getTerrainHeight,
      activePhaseRef.current,
    );

    // =========================================================================
    // ADDITIONAL PLAYABLE CHARACTER MODES + CITY NPC PEDESTRIANS
    // =========================================================================
    const humanManager = new HumanAndCarsManager(isSoftwareGl);
    scene.add(humanManager.root);

    const cartoonManager = new CartoonHeroManager(isSoftwareGl);
    scene.add(cartoonManager.root);

    const platformerManager = new PlatformerManager(isSoftwareGl);
    scene.add(platformerManager.root);

    const pikminManager = new PikminWorldManager(isSoftwareGl);
    scene.add(pikminManager.root);

    const pizzaManager = new PizzaHeroManager(isSoftwareGl);
    scene.add(pizzaManager.root);

    const knightManager = new TileHopperManager(isSoftwareGl);
    scene.add(knightManager.root);

    const marioManager = new MarioHeroManager(isSoftwareGl);
    scene.add(marioManager.root);

    const planeManager = new PlaneHeroManager(isSoftwareGl);
    scene.add(planeManager.root);

    const mysteryBotManager = new MysteryBotManager();
    scene.add(mysteryBotManager.root);

    const npcManager = new CityNpcManager(isSoftwareGl, 18);
    scene.add(npcManager.root);
    npcManager.scatterAround(0, 0, getTerrainHeight, sampleBuildingsAt, sampleTreesAt);

    const marioNpcBridge = {
      onDamageNpc: (hx: number, hz: number, radius: number, damage: number) => {
        const res = npcManager.damageNear(hx, hz, radius, damage, marioManager.x, marioManager.z);
        if (res.knockouts > 0) callbacksRef.current.onMoveNotification('Knocked out NPC!');
        return res.hits > 0;
      },
      onCaptureNpc: (cx: number, cz: number, radius: number) =>
        npcManager.captureNear(cx, cz, radius),
      onDriveCapturedNpc: (
        idx: number,
        modeCtx: ModeUpdateContext,
        jumpTrig: boolean,
        sprintHeldArg: boolean,
      ) => npcManager.driveCapturedNpc(idx, modeCtx, jumpTrig, sprintHeldArg),
      onReleaseCapture: () => npcManager.releaseCapture(),
    };

    const pizzaNpcBridge = {
      onAttackNpc: (hx: number, hz: number, radius: number, damage: number) => {
        const res = npcManager.damageNear(hx, hz, radius, damage, pizzaManager.x, pizzaManager.z);
        if (res.knockouts > 0) callbacksRef.current.onMoveNotification("Peppino KO'd an NPC!");
      },
      onGrabNpc: (px: number, pz: number, radius: number) =>
        npcManager.findGrabCandidate(px, pz, radius),
      onPositionGrabbed: (idx: number, gx: number, gy: number, gz: number, yaw: number) =>
        npcManager.positionGrabbedNpc(idx, gx, gy, gz, yaw),
      onThrowGrabbed: (idx: number, vx: number, vy: number, vz: number) =>
        npcManager.throwGrabbedNpc(idx, vx, vy, vz),
    };

    const syncCharacterVisibility = (charId: PlayableCharacterId) => {
      const isFluidChar = charId === 'water';
      humanManager.root.visible = charId === 'human';
      cartoonManager.root.visible = charId === 'cartoon';
      platformerManager.root.visible = charId === 'platformer';
      pikminManager.root.visible = charId === 'pikmin';
      pizzaManager.root.visible = charId === 'pizza';
      knightManager.root.visible = charId === 'knight';
      marioManager.root.visible = charId === 'mario';
      planeManager.root.visible = charId === 'plane';
      mysteryBotManager.root.visible = charId === 'mystery';
      if (!isFluidChar) {
        smoothWater.group.visible = false;
        chargeRingMesh.visible = false;
        iceBlockGroup.visible = false;
        cloudInstances.visible = false;
        rainLines.visible = false;
        rainPoolMesh.visible = false;
      }
    };
    syncCharacterVisibility(activeCharacterRef.current);

    const syncStageVisibility = () => {
      const inWorld = appStageRef.current === 'world';
      const inCity = inWorld && worldEnvModeRef.current === 'city';
      const inCustom = inWorld && worldEnvModeRef.current === 'custom_world';
      terrainGroup.visible = inCity;
      hiResTerrainGroup.visible = inCity && hiResMapEnabledRef.current;
      buildingsGroup.visible = inCity;
      treesGroup.visible = inCity;
      mountainMesh.visible = inCity;
      skirtMesh.visible = inCity;
      nodeObjectsGroup.visible = inCity;
      npcManager.root.visible = inWorld;
      customWorldGroup.visible = inCustom;
      voidFloorGroup.visible = !inWorld;
      trailLine.visible = inWorld;

      if (!inWorld) {
        scene.background = _whiteVoidColor;
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.set('#ffffff');
          scene.fog.density = 0.002;
        }
        skyboxHandle.skyDome.visible = false;
        skyboxHandle.cloudLayer.visible = false;
      } else {
        scene.background = null;
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.set('#cfe5f5');
          scene.fog.density = 0.00055;
        }
        skyboxHandle.skyDome.visible = true;
        skyboxHandle.cloudLayer.visible = true;
      }
    };
    syncStageVisibilityRef.current = syncStageVisibility;
    syncStageVisibility();

    // =========================================================================
    // FETCH TWO-TIER ELEVATION (LOCAL RELIEF + WIDE 3D MOUNTAINS, WITH STATIC CORS FALLBACK)
    // =========================================================================
    const loadElevationAt = async (lat: number, lng: number) => {
      const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
      const localSpanDeg = 0.0052;
      const wideSpanDeg = 0.075;

      try {
        const [localPayload, widePayload, wideSatCanvas] = await Promise.all([
          fetchElevationGridWithFallback(lat, lng, localSpanDeg, 11),
          fetchElevationGridWithFallback(lat, lng, wideSpanDeg, 17),
          fetchMercatorCompositeCanvas(lat, lng, 14.3, 'esri', 1024),
        ]);

        if (cancelledLocationFetch) return;

        if (wideSatCanvas) {
          if (mountainTex) mountainTex.dispose();
          const tex = new THREE.CanvasTexture(wideSatCanvas);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = isSoftwareGl ? 1 : 4;
          tex.needsUpdate = true;
          mountainTex = tex;
          mountainMat.map = tex;
          mountainMat.needsUpdate = true;
        }

        if (localPayload?.quotaExceeded || widePayload?.quotaExceeded) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }

        if (localPayload && Array.isArray(localPayload.elevations) && localPayload.elevations.length > 0) {
          const gSize = localPayload.gridSize || 11;
          const minE = Math.min(...localPayload.elevations);
          const maxE = Math.max(...localPayload.elevations);
          const range = Math.max(0.5, maxE - minE);
          const centerElev = sampleGridBilinear(localPayload.elevations, gSize, 0.5, 0.5);

          simRef.current.elevationGrid = localPayload.elevations;
          simRef.current.elevationGridSize = gSize;
          simRef.current.elevationSpanMetersLat = (localPayload.spanDeg || localSpanDeg) * 111320;
          simRef.current.elevationSpanMetersLng =
            (localPayload.spanDeg || localSpanDeg) * 111320 * cosLat;
          simRef.current.localCenterElev = centerElev;
          simRef.current.elevationScale = range > 180 ? 180.0 / range : 0.92;

          rebuildAllActiveTiles();
          animatedNodes = buildCompositeFixtures(
            nodesRef.current,
            nodeObjectsGroup,
            getTerrainHeight,
            isSoftwareGl,
          );
        }

        if (widePayload && Array.isArray(widePayload.elevations) && widePayload.elevations.length > 0) {
          const wSize = widePayload.gridSize || 17;
          const wSpanLat = (widePayload.spanDeg || wideSpanDeg) * 111320;
          const wSpanLng = wSpanLat * cosLat;
          const wCenter = sampleGridBilinear(widePayload.elevations, wSize, 0.5, 0.5);
          const wMin = Math.min(...widePayload.elevations);
          const wMax = Math.max(...widePayload.elevations);
          const wRange = Math.max(1, wMax - wMin);
          const hasMountainRelief = wRange > 45;

          simRef.current.wideElevationGrid = widePayload.elevations;
          simRef.current.wideGridSize = wSize;
          simRef.current.wideSpanMetersLat = wSpanLat;
          simRef.current.wideSpanMetersLng = wSpanLng;
          simRef.current.wideCenterElev = wCenter;

          const pos = mountainGeo.attributes.position as THREE.BufferAttribute;
          const col = mountainGeo.attributes.color as THREE.BufferAttribute;
          const innerHalf = tileMeters * 1.54;

          for (let i = 0; i < pos.count; i++) {
            const vx = pos.getX(i);
            const vz = pos.getZ(i);
            const u = THREE.MathUtils.clamp(vx / wSpanLng + 0.5, 0, 1);
            const v = THREE.MathUtils.clamp(vz / wSpanLat + 0.5, 0, 1);
            const elev = sampleGridBilinear(widePayload.elevations, wSize, u, 1 - v);

            const rel = elev - wCenter;
            const radialDist = Math.max(Math.abs(vx), Math.abs(vz));
            const edgeFade = THREE.MathUtils.smoothstep(
              radialDist,
              innerHalf - 8,
              innerHalf + 26,
            );
            // Keep central playable tile footprint cleanly sunken below high-res & macro tiles so zero z-fighting occurs
            const realMountainY = THREE.MathUtils.clamp(rel * 0.68, -140, 880);
            const wy =
              edgeFade < 0.02
                ? -28
                : THREE.MathUtils.lerp(-26, realMountainY, edgeFade);
            pos.setY(i, wy);

            // Subtle atmospheric alpine coloration blended cleanly with satellite map texture
            if (hasMountainRelief) {
              const altRatio = THREE.MathUtils.clamp(wy / Math.max(120, (wMax - wCenter) * 0.65), 0, 1);
              const r = THREE.MathUtils.lerp(0.84, altRatio > 0.72 ? 0.96 : 0.78, altRatio);
              const g = THREE.MathUtils.lerp(0.9, altRatio > 0.72 ? 0.98 : 0.8, altRatio);
              const b = THREE.MathUtils.lerp(0.82, altRatio > 0.72 ? 1.0 : 0.84, altRatio);
              col.setXYZ(i, r, g, b);
            } else {
              col.setXYZ(i, 0.92, 0.94, 0.92);
            }
          }

          pos.needsUpdate = true;
          col.needsUpdate = true;
          mountainGeo.computeVertexNormals();
          mountainGeo.computeBoundingSphere();

          // Rebuild playable tile edge seams to seamlessly join the surrounding mountains
          rebuildAllActiveTiles();
        }
      } catch {
        // Procedural hills remain seamless
      }
    };
    void loadElevationAt(location.lat, location.lng);

    // =========================================================================
    // INPUT LISTENERS
    // - Hold Left-Click: Water Compress->Explode OR Cloud Rain->Water
    // - Quick Left-Click (<180ms & <5px): Click terrain to move there
    // - Right-Drag (or Q/E): Orbit camera
    // - Right-Click quick tap (or Space) in Cloud: Lightning Strike
    // - Scroll Wheel: 1:1 Macro to Overhead Zoom
    // =========================================================================
    const keys = new Set<string>();
    let pointerButton = -1;
    let pointerDownTime = 0;
    let pointerDownX = 0;
    let pointerDownY = 0;
    let lastPointerX = 0;
    let lastPointerY = 0;
    let maxPointerTravel = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      soundFX.unlock();
      if (e.code === 'Tab' || e.code === 'KeyM') {
        e.preventDefault();
        callbacksRef.current.onOpenCharacterRing();
        return;
      }
      keys.add(e.code);
      const charId = simRef.current.characterId;

      if (charId === 'knight' && !e.repeat) {
        const mappedKey: ScrambleKey | null =
          e.code === 'KeyW' || e.code === 'ArrowUp'
            ? 'W'
            : e.code === 'KeyA' || e.code === 'ArrowLeft'
              ? 'A'
              : e.code === 'KeyS' || e.code === 'ArrowDown'
                ? 'S'
                : e.code === 'KeyD' || e.code === 'ArrowRight'
                  ? 'D'
                  : null;
        if (mappedKey) {
          e.preventDefault();
          soundFX.playFootstep('knight', 0.9);
          knightManager.handleKeyPress(
            mappedKey,
            getTerrainHeight,
            sampleBuildingsAt,
            callbacksRef.current.onMoveNotification,
          );
          lastTelemetryPush = 0;
          return;
        }
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (charId === 'human') {
          humanManager.jumpOrHandbrake();
          soundFX.playJump('human');
        } else if (charId === 'cartoon') {
          cartoonManager.boingJump(callbacksRef.current.onMoveNotification);
          soundFX.playJump('cartoon');
        } else if (charId === 'platformer') {
          platformerManager.jumpOrDoubleJump();
        } else if (charId === 'pikmin') {
          pikminManager.throwPikmin(
            simRef.current.cameraYaw,
            callbacksRef.current.onMoveNotification,
          );
        } else if (charId === 'pizza') {
          pizzaManager.jumpOrWallKick(callbacksRef.current.onMoveNotification);
        } else if (charId === 'mario') {
          marioManager.jumpOrAction(callbacksRef.current.onMoveNotification);
        } else if (charId === 'plane') {
          // Pitch up (takeoff / climb) handled continuously via keys.has('Space')
        } else if (charId === 'knight') {
          knightManager.triggerShieldBash(callbacksRef.current.onMoveNotification);
          soundFX.playAction('bash');
        } else if (charId === 'mystery') {
          mysteryBotManager.thrusterBurst(simRef.current.cameraYaw);
          soundFX.playJump('mystery');
        } else if (charId === 'water' && simRef.current.phase === 'cloud') {
          spawnLightningStrike(sph.summary.cx, sph.summary.cy, sph.summary.cz);
          soundFX.playAction('slam');
          callbacksRef.current.onMoveNotification('Lightning Strike!');
        } else {
          simRef.current.boostPulse = 1.0;
          const forwardX = -Math.sin(simRef.current.cameraYaw);
          const forwardZ = -Math.cos(simRef.current.cameraYaw);
          sph.pulseBoost(forwardX, forwardZ, simRef.current.phase);
          if (simRef.current.phase === 'water') {
            soundFX.playWaterSplash(0.9);
          } else {
            soundFX.playJump('water');
          }
        }
      } else if (e.code === 'KeyF' && charId === 'human') {
        humanManager.toggleVehicle(
          getTerrainHeight,
          callbacksRef.current.onMoveNotification,
        );
      } else if (e.code === 'KeyG' && charId === 'human') {
        humanManager.punchFists((hx, hz) => {
          const r = npcManager.damageNear(hx, hz, 1.9, 1, humanManager.x, humanManager.z);
          soundFX.playAction('bash');
          if (r.knockouts > 0) callbacksRef.current.onMoveNotification('Knocked out NPC!');
        });
      } else if ((e.code === 'KeyG' || e.code === 'KeyE') && charId === 'plane' && !e.repeat) {
        planeManager.triggerBarrelRoll(callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyF' && charId === 'cartoon') {
        cartoonManager.malletSlam(callbacksRef.current.onMoveNotification, (sx, sz) => {
          npcManager.startleNear(sx, sz, 11);
          const r = npcManager.damageNear(sx, sz, 3.6, 2, cartoonManager.x, cartoonManager.z);
          if (r.knockouts > 0) callbacksRef.current.onMoveNotification('Mallet KO!');
        });
        soundFX.playAction('slam');
      } else if (e.code === 'KeyF' && charId === 'pizza') {
        pizzaManager.triggerBodySlam(callbacksRef.current.onMoveNotification, pizzaNpcBridge);
      } else if (e.code === 'KeyG' && charId === 'pizza') {
        pizzaManager.triggerGrabDash(callbacksRef.current.onMoveNotification, pizzaNpcBridge);
      } else if (e.code === 'KeyC' && charId === 'pizza' && !e.repeat) {
        pizzaManager.setSuperJumpHold(true, callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyR' && charId === 'pizza' && !e.repeat) {
        pizzaManager.triggerUppercut(callbacksRef.current.onMoveNotification, pizzaNpcBridge);
      } else if (e.code === 'KeyC' && charId === 'mario' && !e.repeat) {
        marioManager.setCrouch(true, callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyG' && charId === 'mario' && !e.repeat) {
        marioManager.triggerDive(callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyE' && charId === 'mario' && !e.repeat) {
        marioManager.throwCappy(true, callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyR' && charId === 'mario' && !e.repeat) {
        marioManager.triggerSpinThrow(callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyQ' && charId === 'mario' && !e.repeat && marioManager.isCapturing()) {
        marioManager.uncapture(marioNpcBridge, callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyF' && charId === 'knight') {
        knightManager.triggerShieldBash(callbacksRef.current.onMoveNotification);
        soundFX.playAction('bash');
      } else if (e.code === 'KeyE' && charId === 'pizza') {
        pizzaManager.triggerTaunt(callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyG' && charId === 'platformer') {
        platformerManager.generateTerrainLevel(
          platformerManager.x,
          platformerManager.z,
          getTerrainHeight,
          sampleBuildingsAt,
          isSoftwareGl,
        );
        callbacksRef.current.onMoveNotification(
          'Started new infinite Platformer course!',
        );
      } else if (
        (e.code === 'ShiftLeft' || e.code === 'ShiftRight') &&
        charId === 'platformer'
      ) {
        platformerManager.airDash(simRef.current.cameraYaw);
      } else if (e.code === 'KeyE' && charId === 'pikmin') {
        pikminManager.whistleRally(callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyL' && charId === 'water' && simRef.current.phase === 'cloud') {
        spawnLightningStrike(sph.summary.cx, sph.summary.cy, sph.summary.cz);
        soundFX.playAction('slam');
        callbacksRef.current.onMoveNotification('Lightning Strike!');
      } else if (e.code === 'Digit1') {
        callbacksRef.current.onPhaseChange('water', 'Manual Shift');
      } else if (e.code === 'Digit2') {
        callbacksRef.current.onPhaseChange('ice', 'Manual Shift');
      } else if (e.code === 'Digit3') {
        callbacksRef.current.onPhaseChange('cloud', 'Manual Shift');
      } else if (e.code === 'KeyR' && charId !== 'mario' && charId !== 'pizza') {
        commandRef.current?.resetToWell();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
      if (e.code === 'KeyC' && simRef.current.characterId === 'pizza') {
        pizzaManager.setSuperJumpHold(false, callbacksRef.current.onMoveNotification);
      } else if (e.code === 'KeyC' && simRef.current.characterId === 'mario') {
        marioManager.setCrouch(false);
      } else if (e.code === 'KeyE' && simRef.current.characterId === 'mario') {
        marioManager.releaseCappyHold();
      }
    };

    const onBlur = () => {
      keys.clear();
      pointerButton = -1;
      simRef.current.holdLeftMouse = false;
      simRef.current.holdActionUi = false;
      if (simRef.current.characterId === 'pizza') {
        pizzaManager.setSuperJumpHold(false, callbacksRef.current.onMoveNotification);
      } else if (simRef.current.characterId === 'mario') {
        marioManager.setCrouch(false);
        marioManager.releaseCappyHold();
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const onPointerDown = (e: PointerEvent) => {
      soundFX.unlock();
      pointerButton = e.button;
      pointerDownTime = performance.now();
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      maxPointerTravel = 0;

      if (e.button === 0 && !e.shiftKey) {
        simRef.current.holdLeftMouse = true;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (pointerButton === -1) return;
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      maxPointerTravel = Math.max(
        maxPointerTravel,
        Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY),
      );

      // Orbit with Right-Drag, Middle-Drag, or Shift+Left-Drag (or Left-Drag when not Eddy Water/Cloud)
      const isLeftHoldActionChar =
        simRef.current.characterId === 'water' &&
        (simRef.current.phase === 'water' || simRef.current.phase === 'cloud');
      if (
        pointerButton === 2 ||
        pointerButton === 1 ||
        e.shiftKey ||
        (pointerButton === 0 && !isLeftHoldActionChar)
      ) {
        simRef.current.cameraYaw -= dx * 0.0065;
        if (cameraAngleRef.current !== 'overhead') {
          simRef.current.cameraPitch = THREE.MathUtils.clamp(
            simRef.current.cameraPitch + dy * 0.0045,
            0.12,
            1.32,
          );
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (pointerButton === -1) return;
      const heldMs = performance.now() - pointerDownTime;
      const wasRightButton = pointerButton === 2;
      const wasLeftButton = pointerButton === 0;
      pointerButton = -1;
      simRef.current.holdLeftMouse = false;

      // Right-click quick tap fires Lightning in Cloud, Whistle Rally in Pikmin, Body Slam in Pizza, or Mallet Slam in Cartoon
      if (wasRightButton && maxPointerTravel < 6 && heldMs < 240) {
        if (simRef.current.characterId === 'water' && simRef.current.phase === 'cloud') {
          spawnLightningStrike(sph.summary.cx, sph.summary.cy, sph.summary.cz);
          soundFX.playAction('slam');
          callbacksRef.current.onMoveNotification('Lightning Strike!');
        } else if (simRef.current.characterId === 'pikmin') {
          pikminManager.whistleRally(callbacksRef.current.onMoveNotification);
        } else if (simRef.current.characterId === 'pizza') {
          pizzaManager.triggerBodySlam(callbacksRef.current.onMoveNotification, pizzaNpcBridge);
        } else if (simRef.current.characterId === 'mario') {
          marioManager.triggerDive(callbacksRef.current.onMoveNotification);
        } else if (simRef.current.characterId === 'knight') {
          knightManager.triggerShieldBash(callbacksRef.current.onMoveNotification);
          soundFX.playAction('bash');
        } else if (simRef.current.characterId === 'cartoon') {
          cartoonManager.malletSlam(callbacksRef.current.onMoveNotification, (sx, sz) => {
            npcManager.startleNear(sx, sz, 11);
            const r = npcManager.damageNear(sx, sz, 3.6, 2, cartoonManager.x, cartoonManager.z);
            if (r.knockouts > 0) callbacksRef.current.onMoveNotification('Mallet KO!');
          });
          soundFX.playAction('slam');
        }
        return;
      }

      // Quick Left-Click tap (<200ms and <5px drag)
      if (wasLeftButton && maxPointerTravel < 5 && heldMs < 200 && e.target === canvas) {
        if (simRef.current.characterId === 'pikmin') {
          pikminManager.throwPikmin(
            simRef.current.cameraYaw,
            callbacksRef.current.onMoveNotification,
          );
          return;
        }
        if (simRef.current.characterId === 'mario') {
          marioManager.throwCappy(false, callbacksRef.current.onMoveNotification);
          return;
        }
        if (
          simRef.current.characterId === 'human' &&
          npcManager.npcs.some(
            (n) => n.koTimer <= 0 && Math.hypot(n.x - humanManager.x, n.z - humanManager.z) < 3.0,
          )
        ) {
          humanManager.punchFists((hx, hz) => {
            const r = npcManager.damageNear(hx, hz, 1.9, 1, humanManager.x, humanManager.z);
            soundFX.playAction('bash');
            if (r.knockouts > 0) callbacksRef.current.onMoveNotification('Knocked out NPC!');
          });
          return;
        }

        if (appStageRef.current !== 'world') {
          return;
        }

        const rect = canvas.getBoundingClientRect();
        _ndc.set(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        _raycaster.setFromCamera(_ndc, camera);
        const targetMeshes =
          worldEnvModeRef.current === 'custom_world'
            ? customWorldMeshes
            : [
                ...tileSlots.map((s) => s.mesh),
                ...hiResSlots.filter((s) => s.mesh.visible).map((s) => s.mesh),
                mountainMesh,
              ];
        const hits = _raycaster.intersectObjects(targetMeshes, false);
        if (hits.length > 0) {
          const hitPt = hits[0].point;
          const hitMountain = hits[0].object === mountainMesh;
          if (
            isRoad2DModeRef.current &&
            !(simRef.current.characterId === 'water' && simRef.current.phase === 'cloud') &&
            !hitMountain
          ) {
            const rs = sampleRoadAt(hitPt.x, hitPt.z);
            if (rs && !rs.onRoad) {
              const gx = Math.round(hitPt.x / tileMeters);
              const gz = Math.round(hitPt.z / tileMeters);
              const snappedX = gx * tileMeters + rs.roadOffsetX;
              const snappedZ = gz * tileMeters + rs.roadOffsetZ;
              commandRef.current?.moveToPosition(snappedX, snappedZ, 'Moved onto Closest Road');
              return;
            }
          }
          if (hitMountain && Math.hypot(hitPt.x, hitPt.z) > tileMeters * 1.45) {
            const mll = localToLatLng(
              simRef.current.originLat,
              simRef.current.originLng,
              hitPt.x,
              hitPt.z,
            );
            commandRef.current?.moveToLatLng(mll.lat, mll.lng, 'Moved onto Mountain Slope');
            return;
          }
          commandRef.current?.moveToPosition(
            hitPt.x,
            hitPt.z,
            hitMountain ? 'Moved onto Mountain Slope' : 'Moved on Terrain',
          );
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const sim = simRef.current;
      const deltaFactor = 1 + Math.sign(e.deltaY) * Math.min(0.22, Math.abs(e.deltaY) * 0.0014);
      const nextZoom = THREE.MathUtils.clamp(
        sim.targetCameraDistance * deltaFactor,
        CAMERA_ZOOM_MIN,
        CAMERA_ZOOM_MAX,
      );
      sim.targetCameraDistance = nextZoom;
      callbacksRef.current.onZoomChange(nextZoom);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const recenterGlobalOrigin = (newLat: number, newLng: number, reason: string) => {
      const sim = simRef.current;
      sim.originLat = newLat;
      sim.originLng = newLng;
      tileMeters = getSatelliteTileMeters(newLat, 19);
      hiResMeters = tileMeters / 4;
      sim.elevationGrid = null;
      sim.wideElevationGrid = null;
      const clearPos = findClearSpawnPosition(0, 0);
      const cx = clearPos.x;
      const cz = clearPos.z;
      sph.moveTo(cx, cz, getTerrainHeight, sim.phase);
      if (sim.characterId === 'human') humanManager.spawnAround(cx, cz, getTerrainHeight);
      if (sim.characterId === 'cartoon') cartoonManager.spawnAt(cx, cz, getTerrainHeight);
      if (sim.characterId === 'platformer') {
        platformerManager.generateTerrainLevel(cx, cz, getTerrainHeight, sampleBuildingsAt, isSoftwareGl);
      }
      if (sim.characterId === 'pikmin') pikminManager.spawnExpedition(cx, cz, getTerrainHeight);
      if (sim.characterId === 'pizza') pizzaManager.spawnAt(cx, cz, getTerrainHeight);
      if (sim.characterId === 'mario') {
        npcManager.releaseCapture();
        marioManager.spawnAt(cx, cz, getTerrainHeight);
      }
      if (sim.characterId === 'plane') planeManager.spawnAt(cx, cz, getTerrainHeight);
      if (sim.characterId === 'knight') knightManager.spawnAt(cx, cz, getTerrainHeight, sampleBuildingsAt);
      if (sim.characterId === 'mystery') mysteryBotManager.spawnAt(cx, cz, getTerrainHeight);
      updateStreamingTiles(cx, cz, true);
      if (hiResMapEnabledRef.current) {
        updateHiResLocalTiles(cx, cz, true);
      }
      npcManager.scatterAround(cx, cz, getTerrainHeight, sampleBuildingsAt, sampleTreesAt);
      void loadElevationAt(newLat, newLng);
      triggerRippleAt(cx, cz);
      trailCount = 0;
      trailGeo.setDrawRange(0, 0);
      lastTrailSample.set(cx, getTerrainHeight(cx, cz), cz);
      callbacksRef.current.onGlobalOriginShift(newLat, newLng);
      callbacksRef.current.onMoveNotification(reason);
    };

    const snapCurrentOrCoordToRoad = async (
      lat: number,
      lng: number,
      label = 'Spawned on closest road',
    ) => {
      const nearest = await findNearestRoadLatLng(lat, lng);
      if (cancelledLocationFetch) return;
      if (nearest) {
        commandRef.current?.moveToLatLng(nearest.lat, nearest.lng, label);
      } else {
        callbacksRef.current.onMoveNotification(
          'No paved road detected nearby — move map to a street',
        );
      }
    };

    syncRoadModeRef.current = (enabled: boolean) => {
      skirtMat.color.set(enabled ? '#2b5e30' : '#5a6a60');
      rebuildAllActiveTiles();
      animatedNodes = buildCompositeFixtures(
        nodesRef.current,
        nodeObjectsGroup,
        getTerrainHeight,
        isSoftwareGl,
      );
      if (enabled) {
        const rs = sampleRoadAt(sph.summary.cx, sph.summary.cz);
        if (!rs || !rs.onRoad) {
          const curLl = localToLatLng(
            simRef.current.originLat,
            simRef.current.originLng,
            sph.summary.cx,
            sph.summary.cz,
          );
          void snapCurrentOrCoordToRoad(curLl.lat, curLl.lng, 'Snapped to closest road');
        }
      }
    };

    syncHiResModeRef.current = (enabled: boolean) => {
      hiResMapEnabledRef.current = enabled;
      if (!enabled) {
        for (const hs of hiResSlots) {
          hs.mesh.visible = false;
        }
        activeHiResX = 99999;
        activeHiResZ = 99999;
        rebuildMacroUnderHiRes();
      } else {
        const cid = simRef.current.characterId;
        const ax =
          cid === 'human'
            ? humanManager.x
            : cid === 'cartoon'
              ? cartoonManager.x
              : cid === 'platformer'
                ? platformerManager.x
                : cid === 'pikmin'
                  ? pikminManager.x
                  : cid === 'pizza'
                    ? pizzaManager.x
                    : cid === 'mario'
                      ? marioManager.x
                      : cid === 'knight'
                        ? knightManager.x
                        : cid === 'plane'
                          ? planeManager.x
                          : cid === 'mystery'
                            ? mysteryBotManager.x
                            : sph.summary.cx;
        const az =
          cid === 'human'
            ? humanManager.z
            : cid === 'cartoon'
              ? cartoonManager.z
              : cid === 'platformer'
                ? platformerManager.z
                : cid === 'pikmin'
                  ? pikminManager.z
                  : cid === 'pizza'
                    ? pizzaManager.z
                    : cid === 'mario'
                      ? marioManager.z
                      : cid === 'knight'
                        ? knightManager.z
                        : cid === 'plane'
                          ? planeManager.z
                          : cid === 'mystery'
                            ? mysteryBotManager.z
                            : sph.summary.cz;
        updateHiResLocalTiles(ax, az, true);
      }
    };

    if (isRoad2DModeRef.current && appStageRef.current === 'world') {
      void snapCurrentOrCoordToRoad(location.lat, location.lng, 'Spawned on closest road');
    }

    // Imperative commands exposed to App / Minimap / Maps 3D
    commandRef.current = {
      resetToWell: () => {
        if (isRoad2DModeRef.current && appStageRef.current === 'world' && worldEnvModeRef.current === 'city') {
          const curLl = localToLatLng(
            simRef.current.originLat,
            simRef.current.originLng,
            0,
            0,
          );
          void snapCurrentOrCoordToRoad(curLl.lat, curLl.lng, 'Spawned on closest road');
          simRef.current.hydration = 100;
          callbacksRef.current.onPhaseChange('water', 'Closest Road Spawn');
          return;
        }
        const clearPos = findClearSpawnPosition(0, 0);
        const wx = clearPos.x;
        const wz = clearPos.z;
        sph.spawnAtWell(wx, wz, getTerrainHeight, 'water');
        if (simRef.current.characterId === 'human') humanManager.spawnAround(wx, wz + 1.2, getTerrainHeight);
        if (simRef.current.characterId === 'cartoon') cartoonManager.spawnAt(wx, wz + 1.2, getTerrainHeight);
        if (simRef.current.characterId === 'platformer') {
          platformerManager.generateTerrainLevel(wx, wz + 1.2, getTerrainHeight, sampleBuildingsAt, isSoftwareGl);
        }
        if (simRef.current.characterId === 'pikmin') pikminManager.spawnExpedition(wx, wz + 1.2, getTerrainHeight);
        if (simRef.current.characterId === 'pizza') pizzaManager.spawnAt(wx, wz + 1.2, getTerrainHeight);
        if (simRef.current.characterId === 'mario') {
          npcManager.releaseCapture();
          marioManager.spawnAt(wx, wz + 1.2, getTerrainHeight);
        }
        if (simRef.current.characterId === 'knight') {
          knightManager.spawnAt(wx, wz + 1.2, getTerrainHeight, sampleBuildingsAt);
        }
        if (simRef.current.characterId === 'plane') planeManager.spawnAt(wx, wz + 1.2, getTerrainHeight);
        if (simRef.current.characterId === 'mystery') mysteryBotManager.spawnAt(wx, wz + 1.2, getTerrainHeight);
        npcManager.scatterAround(wx, wz, getTerrainHeight, sampleBuildingsAt, sampleTreesAt);
        triggerRippleAt(wx, wz);
        simRef.current.hydration = 100;
        simRef.current.boostPulse = 1.0;
        trailCount = 0;
        trailGeo.setDrawRange(0, 0);
        callbacksRef.current.onPhaseChange('water', 'Starting Aquifer Well');
      },
      setPhase: (phase: HydroPhase) => {
        if (simRef.current.phase !== phase) {
          const prev = simRef.current.phase;
          simRef.current.phase = phase;
          simRef.current.rainCondenseTimer = 0;
          sph.shiftPhase(prev, phase, getTerrainHeight);
        }
      },
      teleportToNode: (node: WorldNode) => {
        commandRef.current?.moveToPosition(node.x, node.z, `Entered ${node.label}`);
        if (node.type === 'well') {
          simRef.current.hydration = 100;
          callbacksRef.current.onPhaseChange('water', node.label);
        }
      },
      moveToLatLng: (lat: number, lng: number, reason = 'Traveled on Map') => {
        const sim = simRef.current;
        const local = latLngToLocal(sim.originLat, sim.originLng, lat, lng);
        const distFromOrigin = Math.hypot(local.x, local.z);
        if (distFromOrigin > tileMeters * 1.4) {
          recenterGlobalOrigin(lat, lng, reason);
        } else {
          commandRef.current?.moveToPosition(local.x, local.z, reason);
        }
      },
      moveToPosition: (x: number, z: number, reason = 'Moved on Terrain') => {
        sph.moveTo(x, z, getTerrainHeight, simRef.current.phase);
        const cid = simRef.current.characterId;
        if (cid === 'human') humanManager.spawnAround(x, z, getTerrainHeight);
        if (cid === 'cartoon') cartoonManager.spawnAt(x, z, getTerrainHeight);
        if (cid === 'platformer') {
          platformerManager.generateTerrainLevel(x, z, getTerrainHeight, sampleBuildingsAt, isSoftwareGl);
        }
        if (cid === 'pikmin') pikminManager.spawnExpedition(x, z, getTerrainHeight);
        if (cid === 'pizza') pizzaManager.spawnAt(x, z, getTerrainHeight);
        if (cid === 'mario') {
          npcManager.releaseCapture();
          marioManager.spawnAt(x, z, getTerrainHeight);
        }
        if (cid === 'plane') planeManager.spawnAt(x, z, getTerrainHeight);
        if (cid === 'knight') knightManager.spawnAt(x, z, getTerrainHeight, sampleBuildingsAt);
        if (cid === 'mystery') mysteryBotManager.spawnAt(x, z, getTerrainHeight);
        if (appStageRef.current === 'world' && worldEnvModeRef.current === 'city') {
          updateStreamingTiles(x, z);
          if (hiResMapEnabledRef.current) {
            updateHiResLocalTiles(x, z);
          }
        }
        npcManager.scatterAround(x, z, getTerrainHeight, sampleBuildingsAt, sampleTreesAt);
        triggerRippleAt(x, z);
        simRef.current.boostPulse = 0.55;
        trailCount = 0;
        trailGeo.setDrawRange(0, 0);
        lastTrailSample.set(x, getTerrainHeight(x, z), z);
        callbacksRef.current.onMoveNotification(reason);
      },
      snapToClosestRoad: () => {
        const curLl = localToLatLng(
          simRef.current.originLat,
          simRef.current.originLng,
          sph.summary.cx,
          sph.summary.cz,
        );
        void snapCurrentOrCoordToRoad(curLl.lat, curLl.lng, 'Snapped to closest road');
      },
      setZoomDistance: (distance: number) => {
        simRef.current.targetCameraDistance = THREE.MathUtils.clamp(
          distance,
          CAMERA_ZOOM_MIN,
          CAMERA_ZOOM_MAX,
        );
      },
      pulseBoost: () => {
        if (simRef.current.characterId === 'water' && simRef.current.phase === 'cloud') {
          spawnLightningStrike(sph.summary.cx, sph.summary.cy, sph.summary.cz);
          callbacksRef.current.onMoveNotification('Lightning Strike!');
          return;
        }
        simRef.current.boostPulse = 1.0;
        const forwardX = -Math.sin(simRef.current.cameraYaw);
        const forwardZ = -Math.cos(simRef.current.cameraYaw);
        sph.pulseBoost(forwardX, forwardZ, simRef.current.phase);
      },
      triggerWaterExplosion: () => {
        if (simRef.current.phase !== 'water') return;
        sph.triggerWaterExplosion();
        soundFX.playWaterSplash(1.6);
        const gy = getTerrainHeight(sph.summary.cx, sph.summary.cz);
        shockwaveMesh.position.set(sph.summary.cx, gy + 0.06, sph.summary.cz);
        shockwaveMesh.scale.setScalar(1);
        shockwaveMat.color.set('#67e8f9');
        shockwaveMesh.visible = true;
        simRef.current.explosionShockAge = 0;
        simRef.current.boostPulse = 1.0;
        npcManager.startleNear(sph.summary.cx, sph.summary.cz, 12);
        callbacksRef.current.onMoveNotification('Hydro Pressure Explosion!');
      },
      triggerLightning: () => {
        if (simRef.current.phase !== 'cloud') return;
        spawnLightningStrike(sph.summary.cx, sph.summary.cy, sph.summary.cz);
        soundFX.playAction('slam');
        callbacksRef.current.onMoveNotification('Lightning Strike!');
      },
      condenseRainToWater: () => {
        if (simRef.current.phase !== 'cloud') return;
        callbacksRef.current.onPhaseChange('water', 'Cloud Rain Condensed');
      },
      setHoldAction: (active: boolean) => {
        simRef.current.holdActionUi = active;
      },
      toggleVehicle: () => {
        humanManager.toggleVehicle(getTerrainHeight, callbacksRef.current.onMoveNotification);
      },
      cartoonBoingJump: () => {
        cartoonManager.boingJump(callbacksRef.current.onMoveNotification);
        soundFX.playJump('cartoon');
      },
      cartoonMalletSlam: () => {
        cartoonManager.malletSlam(callbacksRef.current.onMoveNotification, (sx, sz) => {
          npcManager.startleNear(sx, sz, 11);
          const r = npcManager.damageNear(sx, sz, 3.6, 2, cartoonManager.x, cartoonManager.z);
          if (r.knockouts > 0) callbacksRef.current.onMoveNotification('Mallet KO!');
        });
        soundFX.playAction('slam');
      },
      generatePlatformLevel: () => {
        platformerManager.generateTerrainLevel(
          platformerManager.x,
          platformerManager.z,
          getTerrainHeight,
          sampleBuildingsAt,
          isSoftwareGl,
        );
        callbacksRef.current.onMoveNotification('Started new infinite Platformer course!');
      },
      throwPikmin: () => {
        pikminManager.throwPikmin(
          simRef.current.cameraYaw,
          callbacksRef.current.onMoveNotification,
        );
      },
      whistlePikmin: () => {
        pikminManager.whistleRally(callbacksRef.current.onMoveNotification);
      },
      pizzaJumpWallKick: () => {
        pizzaManager.jumpOrWallKick(callbacksRef.current.onMoveNotification);
      },
      pizzaGrabDash: () => {
        pizzaManager.triggerGrabDash(callbacksRef.current.onMoveNotification, pizzaNpcBridge);
      },
      pizzaUppercut: () => {
        pizzaManager.triggerUppercut(callbacksRef.current.onMoveNotification, pizzaNpcBridge);
      },
      pizzaSetSuperJumpHold: (held: boolean) => {
        pizzaManager.setSuperJumpHold(held, callbacksRef.current.onMoveNotification);
      },
      pizzaBodySlam: () => {
        pizzaManager.triggerBodySlam(callbacksRef.current.onMoveNotification, pizzaNpcBridge);
      },
      pizzaTaunt: () => {
        pizzaManager.triggerTaunt(callbacksRef.current.onMoveNotification);
      },
      knightKeyPress: (key: ScrambleKey) => {
        soundFX.playFootstep('knight', 0.9);
        knightManager.handleKeyPress(
          key,
          getTerrainHeight,
          sampleBuildingsAt,
          callbacksRef.current.onMoveNotification,
        );
        lastTelemetryPush = 0;
      },
      knightShieldBash: () => {
        knightManager.triggerShieldBash(callbacksRef.current.onMoveNotification);
        soundFX.playAction('bash');
      },
      humanPunch: () => {
        humanManager.punchFists((hx, hz) => {
          const r = npcManager.damageNear(hx, hz, 1.9, 1, humanManager.x, humanManager.z);
          soundFX.playAction('bash');
          if (r.knockouts > 0) callbacksRef.current.onMoveNotification('Knocked out NPC!');
        });
      },
      marioJump: () => {
        marioManager.jumpOrAction(callbacksRef.current.onMoveNotification);
      },
      marioSetCrouch: (held: boolean) => {
        marioManager.setCrouch(held, callbacksRef.current.onMoveNotification);
      },
      marioDive: () => {
        marioManager.triggerDive(callbacksRef.current.onMoveNotification);
      },
      marioThrowCappy: (hold: boolean) => {
        marioManager.throwCappy(hold, callbacksRef.current.onMoveNotification);
      },
      marioReleaseCappy: () => {
        marioManager.releaseCappyHold();
      },
      marioSpinThrow: () => {
        marioManager.triggerSpinThrow(callbacksRef.current.onMoveNotification);
      },
      marioUncapture: () => {
        marioManager.uncapture(marioNpcBridge, callbacksRef.current.onMoveNotification);
      },
      planeBarrelRoll: () => {
        planeManager.triggerBarrelRoll(callbacksRef.current.onMoveNotification);
      },
      planeSetThrottle: (val: number, isDelta = false) => {
        if (isDelta) {
          planeManager.adjustThrottle(val);
        } else {
          planeManager.setThrottleAbsolute(val);
        }
      },
      planeResetFlight: () => {
        planeManager.resetLevelFlight(getTerrainHeight);
        callbacksRef.current.onMoveNotification('Wings Leveled!');
      },
      loadCustomModelFile: async (fileOrFiles: File | FileList | File[]) => {
        try {
          const list =
            fileOrFiles instanceof File ? [fileOrFiles] : Array.from(fileOrFiles);
          if (list.length === 0) return;
          callbacksRef.current.onMoveNotification(`Loading 3D model: ${list[0].name}...`);
          const loaded = await loadCustom3DModelsFromFiles(list);
          if (cancelledLocationFetch) return;
          mysteryBotManager.setCustomModel(loaded);
          callbacksRef.current.onSelectCharacter('mystery');
          const animInfo =
            loaded.animations.length > 0
              ? ` · ${loaded.animations.length} animation${loaded.animations.length > 1 ? 's' : ''}`
              : '';
          callbacksRef.current.onMoveNotification(
            `Loaded ${loaded.name} (${loaded.meshCount} meshes${animInfo})`,
          );
        } catch (err: unknown) {
          callbacksRef.current.onMoveNotification(
            err instanceof Error ? err.message : 'Failed to parse 3D model file.',
          );
        }
      },
      setCustomModelScale: (scale: number) => {
        mysteryBotManager.setScale(scale);
      },
      rotateCustomModel90: () => {
        mysteryBotManager.rotateYaw90();
        callbacksRef.current.onMoveNotification('Rotated custom 3D model 90°');
      },
      clearCustomModel: () => {
        mysteryBotManager.clearCustomModel();
        callbacksRef.current.onMoveNotification('Restored Hover Explorer default model');
      },
      importCustomWorldFile: async (fileOrFiles: File | FileList | File[]) => {
        try {
          const list =
            fileOrFiles instanceof File ? [fileOrFiles] : Array.from(fileOrFiles);
          if (list.length === 0) return;
          callbacksRef.current.onMoveNotification(`Importing 3D world: ${list[0].name}...`);
          const loaded = await loadCustom3DModelsFromFiles(list, 24);
          if (cancelledLocationFetch) return;

          while (customWorldGroup.children.length > 0) {
            const c = customWorldGroup.children[0];
            customWorldGroup.remove(c);
            disposeObject3DTree(c);
          }
          customWorldMeshes = [];

          // Ensure flat horizontal architectural/terrain imports span at least 48m across
          loaded.object.updateMatrixWorld(true);
          const initialBox = new THREE.Box3().setFromObject(loaded.object);
          const spanXZ = Math.max(
            initialBox.max.x - initialBox.min.x,
            initialBox.max.z - initialBox.min.z,
          );
          if (spanXZ > 0.01 && spanXZ < 46) {
            const boost = 48 / spanXZ;
            loaded.object.scale.multiplyScalar(boost);
            loaded.object.updateMatrixWorld(true);
          }

          const finalBox = new THREE.Box3().setFromObject(loaded.object);
          loaded.object.position.y -= finalBox.min.y;
          loaded.object.updateMatrixWorld(true);
          const groundedBox = new THREE.Box3().setFromObject(loaded.object);
          customWorldMaxY = Math.max(12, groundedBox.max.y);

          loaded.object.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = !isSoftwareGl;
              obj.receiveShadow = !isSoftwareGl;
              customWorldMeshes.push(obj);
            }
          });
          customWorldGroup.add(loaded.object);
          customWorldName = loaded.name;

          worldEnvModeRef.current = 'custom_world';
          appStageRef.current = 'world';
          syncStageVisibility();
          commandRef.current?.moveToPosition(0, 0, `Imported Custom World: ${loaded.name}`);
          lastTelemetryPush = 0;
        } catch (err: unknown) {
          callbacksRef.current.onMoveNotification(
            err instanceof Error ? err.message : 'Failed to parse 3D world file.',
          );
        }
      },
      clearCustomWorld: () => {
        while (customWorldGroup.children.length > 0) {
          const c = customWorldGroup.children[0];
          customWorldGroup.remove(c);
          disposeObject3DTree(c);
        }
        customWorldMeshes = [];
        customWorldMaxY = 30;
        customWorldName = '';
        worldEnvModeRef.current = 'city';
        syncStageVisibility();
        callbacksRef.current.onMoveNotification('Cleared custom 3D world');
      },
    };

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObs = new ResizeObserver(onResize);
    resizeObs.observe(container);

    // =========================================================================
    // SIMULATION & RENDER LOOP (Zero-GC)
    // =========================================================================
    let rafId = 0;
    let prevTime = performance.now();
    let lastTelemetryPush = 0;
    let lastSplashAudioAt = 0;
    let strideAudioAccum = 0;
    let lastNodesRef = nodesRef.current;
    const smoothCamPos = new THREE.Vector3(0, 3.2, 5.2);
    const smoothLookAt = new THREE.Vector3(0, 0.3, 0);

    const stepAndRender = (now: number) => {
      // Pause background world simulation & telemetry state churn when Character Select or external overlay is active!
      if (!isActiveViewRef.current) {
        prevTime = now;
        return;
      }

      const dt = Math.min(0.04, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      const elapsedSec = now * 0.001;

      const sim = simRef.current;

      // Sync active character selection cleanly at current player coordinates
      if (sim.characterId !== activeCharacterRef.current) {
        const prevChar = sim.characterId;
        const nextChar = activeCharacterRef.current;
        if (prevChar === 'mario' && marioManager.isCapturing()) {
          marioManager.uncapture(marioNpcBridge);
        }
        const curX =
          prevChar === 'human'
            ? humanManager.x
            : prevChar === 'cartoon'
              ? cartoonManager.x
              : prevChar === 'platformer'
                ? platformerManager.x
                : prevChar === 'pikmin'
                  ? pikminManager.x
                  : prevChar === 'pizza'
                    ? pizzaManager.x
                    : prevChar === 'mario'
                      ? marioManager.x
                      : prevChar === 'knight'
                        ? knightManager.x
                        : prevChar === 'plane'
                          ? planeManager.x
                          : prevChar === 'mystery'
                            ? mysteryBotManager.x
                            : sph.summary.cx;
        const curZ =
          prevChar === 'human'
            ? humanManager.z
            : prevChar === 'cartoon'
              ? cartoonManager.z
              : prevChar === 'platformer'
                ? platformerManager.z
                : prevChar === 'pikmin'
                  ? pikminManager.z
                  : prevChar === 'pizza'
                    ? pizzaManager.z
                    : prevChar === 'mario'
                      ? marioManager.z
                      : prevChar === 'knight'
                        ? knightManager.z
                        : prevChar === 'plane'
                          ? planeManager.z
                          : prevChar === 'mystery'
                            ? mysteryBotManager.z
                            : sph.summary.cz;

        sim.characterId = nextChar;
        strideAudioAccum = 0;
        syncCharacterVisibility(nextChar);

        if (nextChar === 'water') {
          sim.phase = activePhaseRef.current;
          sph.moveTo(curX, curZ, getTerrainHeight, sim.phase);
        } else if (nextChar === 'human') {
          humanManager.spawnAround(curX, curZ, getTerrainHeight);
        } else if (nextChar === 'cartoon') {
          cartoonManager.spawnAt(curX, curZ, getTerrainHeight);
        } else if (nextChar === 'platformer') {
          platformerManager.spawnAt(
            curX,
            curZ,
            getTerrainHeight,
            sampleBuildingsAt,
            isSoftwareGl,
          );
        } else if (nextChar === 'pikmin') {
          pikminManager.spawnExpedition(curX, curZ, getTerrainHeight);
        } else if (nextChar === 'pizza') {
          pizzaManager.spawnAt(curX, curZ, getTerrainHeight);
        } else if (nextChar === 'mario') {
          marioManager.spawnAt(curX, curZ, getTerrainHeight);
        } else if (nextChar === 'plane') {
          planeManager.spawnAt(curX, curZ, getTerrainHeight);
        } else if (nextChar === 'knight') {
          knightManager.spawnAt(curX, curZ, getTerrainHeight, sampleBuildingsAt);
        } else if (nextChar === 'mystery') {
          mysteryBotManager.spawnAt(curX, curZ, getTerrainHeight);
        }
      }

      if (sim.phase !== activePhaseRef.current) {
        const prev = sim.phase;
        sim.phase = activePhaseRef.current;
        sim.rainCondenseTimer = 0;
        sph.shiftPhase(prev, sim.phase, getTerrainHeight);
      }

      if (nodesRef.current !== lastNodesRef) {
        lastNodesRef = nodesRef.current;
        animatedNodes = buildCompositeFixtures(
          nodesRef.current,
          nodeObjectsGroup,
          getTerrainHeight,
          isSoftwareGl,
        );
      }

      let moveForward = 0;
      let moveRight = 0;
      const inTitleStage = appStageRef.current === 'title';
      if (!inTitleStage) {
        if (keys.has('KeyW') || keys.has('ArrowUp')) moveForward += 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) moveForward -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) moveRight += 1;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) moveRight -= 1;
      }
      if (keys.has('KeyQ') && !(sim.characterId === 'mario' && marioManager.isCapturing())) {
        sim.cameraYaw += 1.9 * dt;
      }
      if (
        keys.has('KeyE') &&
        sim.characterId !== 'pikmin' &&
        sim.characterId !== 'pizza' &&
        sim.characterId !== 'mario' &&
        sim.characterId !== 'plane'
      ) {
        sim.cameraYaw -= 1.9 * dt;
      }

      const sprintHeld =
        keys.has('ShiftLeft') || keys.has('ShiftRight') || sim.holdActionUi;

      if (sim.characterId === 'water' && sim.phase === 'cloud') {
        if (keys.has('ShiftLeft') || keys.has('ShiftRight')) {
          sph.adjustCloudAltitude(-4.2 * dt);
        }
        if (keys.has('KeyC')) {
          sph.adjustCloudAltitude(4.2 * dt);
        }
      }

      const sinY = Math.sin(sim.cameraYaw);
      const cosY = Math.cos(sim.cameraYaw);
      let wishX = -sinY * moveForward + cosY * moveRight;
      let wishZ = -cosY * moveForward - sinY * moveRight;
      const wishLen = Math.hypot(wishX, wishZ);
      if (wishLen > 0) {
        wishX /= wishLen;
        wishZ /= wishLen;
      }

      const isFluidCharacter = sim.characterId === 'water';

      const isHoldTriggered =
        sim.holdActionUi ||
        keys.has('KeyF') ||
        (sim.holdLeftMouse && performance.now() - pointerDownTime > 175 && maxPointerTravel < 22);

      const isWaterPullHeld =
        sim.characterId === 'water' && sim.phase === 'water' && isHoldTriggered;
      const isCloudRainHeld =
        sim.characterId === 'water' && sim.phase === 'cloud' && isHoldTriggered;

      let actorX = 0;
      let actorY = 0;
      let actorZ = 0;
      let actorVx = 0;
      let actorVz = 0;
      let actorSpeed = 0;
      let modeExtra: ModeStateSummary | null = null;

      if (isFluidCharacter) {
        const { summary, explodedThisFrame, landedSplash } = sph.step(
          dt,
          sim.phase,
          wishX,
          wishZ,
          getTerrainHeight,
          nodesRef.current,
          elapsedSec,
          isWaterPullHeld,
          isRoad2DModeRef.current ? sampleRoadAt : undefined,
          sampleObstaclesAt,
        );
        actorX = summary.cx;
        actorY = summary.cy;
        actorZ = summary.cz;
        actorVx = summary.vx;
        actorVz = summary.vz;
        actorSpeed = summary.speed;

        if (landedSplash > 0.25 && elapsedSec - lastSplashAudioAt > 0.16) {
          lastSplashAudioAt = elapsedSec;
          soundFX.playWaterSplash(landedSplash);
        }

        if (explodedThisFrame) {
          soundFX.playWaterSplash(1.6);
          const gy = getTerrainHeight(summary.cx, summary.cz);
          shockwaveMesh.position.set(summary.cx, gy + 0.06, summary.cz);
          shockwaveMesh.scale.setScalar(1);
          shockwaveMat.color.set('#67e8f9');
          shockwaveMesh.visible = true;
          sim.explosionShockAge = 0;
          sim.boostPulse = 1.0;
          sim.holdLeftMouse = false;
          sim.holdActionUi = false;
          npcManager.startleNear(summary.cx, summary.cz, 12);
          callbacksRef.current.onMoveNotification('Hydro Pressure Explosion!');
        }
      } else if (sim.characterId === 'human') {
        modeExtra = humanManager.step(
          {
            dt,
            elapsedSec,
            wishX,
            wishZ,
            cameraYaw: sim.cameraYaw,
            getTerrainHeight,
            sampleBuildings: sampleBuildingsAt,
            sampleTrees: sampleTreesAt,
            onNotify: callbacksRef.current.onMoveNotification,
          },
          moveForward,
          moveRight,
          sprintHeld,
        );
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      } else if (sim.characterId === 'cartoon') {
        modeExtra = cartoonManager.step(
          {
            dt,
            elapsedSec,
            wishX,
            wishZ,
            cameraYaw: sim.cameraYaw,
            getTerrainHeight,
            sampleBuildings: sampleBuildingsAt,
            sampleTrees: sampleTreesAt,
            onNotify: callbacksRef.current.onMoveNotification,
          },
          sprintHeld,
          (sx, sz) => {
            npcManager.startleNear(sx, sz, 11);
            const r = npcManager.damageNear(sx, sz, 3.6, 2, cartoonManager.x, cartoonManager.z);
            if (r.knockouts > 0) callbacksRef.current.onMoveNotification('Mallet KO!');
          },
        );
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      } else if (sim.characterId === 'platformer') {
        modeExtra = platformerManager.step({
          dt,
          elapsedSec,
          wishX,
          wishZ,
          cameraYaw: sim.cameraYaw,
          getTerrainHeight,
          sampleBuildings: sampleBuildingsAt,
          sampleTrees: sampleTreesAt,
          onNotify: callbacksRef.current.onMoveNotification,
        });
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      } else if (sim.characterId === 'pikmin') {
        modeExtra = pikminManager.step(
          {
            dt,
            elapsedSec,
            wishX,
            wishZ,
            cameraYaw: sim.cameraYaw,
            getTerrainHeight,
            sampleBuildings: sampleBuildingsAt,
            sampleTrees: sampleTreesAt,
            onNotify: callbacksRef.current.onMoveNotification,
          },
          (px, pz) => {
            const r = npcManager.damageNear(px, pz, 1.35, 1, pikminManager.x, pikminManager.z);
            if (r.knockouts > 0) callbacksRef.current.onMoveNotification('Pikmin swarm KO!');
            return r.hits > 0;
          },
        );
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      } else if (sim.characterId === 'pizza') {
        modeExtra = pizzaManager.step(
          {
            dt,
            elapsedSec,
            wishX,
            wishZ,
            cameraYaw: sim.cameraYaw,
            getTerrainHeight,
            sampleBuildings: sampleBuildingsAt,
            sampleTrees: sampleTreesAt,
            onNotify: callbacksRef.current.onMoveNotification,
          },
          sprintHeld,
          (sx, sz) => npcManager.startleNear(sx, sz, 10),
          pizzaNpcBridge,
        );
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      } else if (sim.characterId === 'mario') {
        modeExtra = marioManager.step(
          {
            dt,
            elapsedSec,
            wishX,
            wishZ,
            cameraYaw: sim.cameraYaw,
            getTerrainHeight,
            sampleBuildings: sampleBuildingsAt,
            sampleTrees: sampleTreesAt,
            onNotify: callbacksRef.current.onMoveNotification,
          },
          sprintHeld,
          marioNpcBridge,
        );
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      } else if (sim.characterId === 'knight') {
        modeExtra = knightManager.step(
          {
            dt,
            elapsedSec,
            wishX,
            wishZ,
            cameraYaw: sim.cameraYaw,
            getTerrainHeight,
            sampleBuildings: sampleBuildingsAt,
            sampleTrees: sampleTreesAt,
            onNotify: callbacksRef.current.onMoveNotification,
          },
          (sx, sz) => npcManager.startleNear(sx, sz, 9),
        );
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      } else if (sim.characterId === 'plane') {
        modeExtra = planeManager.step(
          {
            dt,
            elapsedSec,
            wishX,
            wishZ,
            cameraYaw: sim.cameraYaw,
            getTerrainHeight,
            sampleBuildings: sampleBuildingsAt,
            sampleTrees: sampleTreesAt,
            onNotify: callbacksRef.current.onMoveNotification,
          },
          moveForward,
          moveRight,
          keys.has('Space'),
          keys.has('KeyC') || keys.has('KeyF'),
          sprintHeld,
        );
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      } else {
        modeExtra = mysteryBotManager.step(
          {
            dt,
            elapsedSec,
            wishX,
            wishZ,
            cameraYaw: sim.cameraYaw,
            getTerrainHeight,
            sampleBuildings: sampleBuildingsAt,
            sampleTrees: sampleTreesAt,
            onNotify: callbacksRef.current.onMoveNotification,
          },
          sprintHeld,
        );
        actorX = modeExtra.x;
        actorY = modeExtra.y;
        actorZ = modeExtra.z;
        actorVx = modeExtra.vx;
        actorVz = modeExtra.vz;
        actorSpeed = modeExtra.speed;
      }

      // Procedural water loop + prop plane loop + filtered-noise footsteps for non-vehicle ground walkers
      soundFX.updateWaterLoop(
        isActiveViewRef.current && isFluidCharacter,
        sim.phase,
        actorSpeed,
        sph.compressionCharge,
      );
      soundFX.updatePlaneLoop(
        isActiveViewRef.current && sim.characterId === 'plane',
        planeManager.throttle,
        planeManager.airspeed,
      );
      if (
        isActiveViewRef.current &&
        (sim.characterId === 'human' ||
          sim.characterId === 'cartoon' ||
          sim.characterId === 'mystery' ||
          (sim.characterId === 'mario' && marioManager.grounded && !marioManager.isCapturing())) &&
        !modeExtra?.inVehicle
      ) {
        if (actorSpeed > 0.75) {
          strideAudioAccum += actorSpeed * dt;
          const stepLen = sim.characterId === 'cartoon' ? 1.8 : 1.45;
          if (strideAudioAccum >= stepLen) {
            strideAudioAccum = 0;
            soundFX.playFootstep(
              sim.characterId === 'mario' ? 'platformer' : sim.characterId,
              Math.min(1.25, 0.75 + actorSpeed * 0.05),
            );
          }
        }
      }

      // Autonomous city pedestrians walking sidewalks & dodging traffic (only active in World stage)
      if (appStageRef.current === 'world') {
        npcManager.step(
          dt,
          actorX,
          actorZ,
          getTerrainHeight,
          sampleBuildingsAt,
          sampleTreesAt,
          humanManager.getVehicleHazards(),
        );
      }

      // Cloud Rain-into-Water mechanic
      if (isCloudRainHeld) {
        sim.rainCondenseTimer += dt / 1.25;
        rainLines.visible = true;
        rainPoolMesh.visible = true;
        const groundBelow = getTerrainHeight(actorX, actorZ);
        rainPoolMesh.position.set(actorX, groundBelow + 0.065, actorZ);
        rainPoolMesh.scale.setScalar(0.25 + sim.rainCondenseTimer * 0.72);
        rainPoolMat.opacity = 0.4 + sim.rainCondenseTimer * 0.45;

        const rAttr = rainGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < RAIN_STREAK_COUNT; i++) {
          const sx = actorX + rainSeeds[i * 3];
          const sz = actorZ + rainSeeds[i * 3 + 2];
          const gy = getTerrainHeight(sx, sz);
          const fallSpan = Math.max(1.2, actorY - gy);
          rainSeeds[i * 3 + 1] = (rainSeeds[i * 3 + 1] + dt * 2.4) % 1;
          const ryTop = actorY - rainSeeds[i * 3 + 1] * fallSpan;
          const ryBot = Math.max(gy, ryTop - 0.38);

          rainPositions[i * 6] = sx;
          rainPositions[i * 6 + 1] = ryTop;
          rainPositions[i * 6 + 2] = sz;
          rainPositions[i * 6 + 3] = sx;
          rainPositions[i * 6 + 4] = ryBot;
          rainPositions[i * 6 + 5] = sz;
        }
        rAttr.needsUpdate = true;

        if (sim.rainCondenseTimer >= 1.0) {
          sim.rainCondenseTimer = 0;
          sim.holdLeftMouse = false;
          sim.holdActionUi = false;
          rainLines.visible = false;
          rainPoolMesh.visible = false;
          callbacksRef.current.onPhaseChange('water', 'Cloud Rained to Water');
        }
      } else {
        sim.rainCondenseTimer = Math.max(0, sim.rainCondenseTimer - dt * 2.2);
        rainLines.visible = false;
        rainPoolMesh.visible = false;
      }

      // Stream infinite Google Maps terrain tiles + optional high-res 2x2 near-player patch (city world only)
      if (appStageRef.current === 'world' && worldEnvModeRef.current === 'city') {
        updateStreamingTiles(actorX, actorZ);
        if (hiResMapEnabledRef.current) {
          updateHiResLocalTiles(actorX, actorZ);
        }
        skirtMesh.position.x = actorX;
        skirtMesh.position.z = actorZ;
      } else if (appStageRef.current !== 'world') {
        voidFloorGroup.position.set(actorX, 0, actorZ);
      }

      if (actorSpeed > 0.2) {
        sim.headingRad = Math.atan2(actorVx, actorVz);
      }

      const targetTemp = PHASE_META[sim.phase].tempTargetC;
      sim.temperatureC += (targetTemp - sim.temperatureC) * Math.min(1, dt * 2.8);
      sim.boostPulse = Math.max(0, sim.boostPulse - dt * 1.8);

      const curLl = localToLatLng(sim.originLat, sim.originLng, actorX, actorZ);
      multiplayerManager.updateInterpolation(dt);
      multiplayerManager.sendState(
        actorX,
        actorY,
        actorZ,
        curLl.lat,
        curLl.lng,
        sim.headingRad,
        actorSpeed > 0.4 ? 'moving' : 'idle',
        activeCharacter,
      );

      const activeRemoteIds = new Set<string>();
      for (const p of multiplayerManager.players.values()) {
        activeRemoteIds.add(p.id);
        let rm = remoteMeshes.get(p.id);
        if (!rm || rm.charType !== p.character) {
          if (rm) {
            remotePlayersGroup.remove(rm.group);
            rm.labelSprite.material.map?.dispose();
            rm.labelSprite.material.dispose();
          }
          const built = createRemoteCharacterModel(p.character, p.name);
          remotePlayersGroup.add(built.group);
          rm = { group: built.group, labelSprite: built.labelSprite, charType: p.character, limbs: built.limbs };
          remoteMeshes.set(p.id, rm);
        }
        if (rm) {
          const localPos = latLngToLocal(sim.originLat, sim.originLng, p.lat, p.lng);
          rm.group.position.set(localPos.x, p.y, localPos.z);
          rm.group.rotation.y = p.rotY;

          if (rm.limbs && rm.limbs.length > 0) {
            const isMoving = p.anim === 'moving';
            const t = elapsedSec * 12;
            if (rm.limbs.length === 1) {
              rm.limbs[0].rotation.z += dt * 25;
            } else if (rm.limbs.length === 4) {
              const swing = isMoving ? Math.sin(t) * 0.6 : 0;
              rm.limbs[0].rotation.x = swing;
              rm.limbs[1].rotation.x = -swing;
              rm.limbs[2].rotation.x = -swing;
              rm.limbs[3].rotation.x = swing;
            }
          }
        }
      }

      for (const [id, rm] of remoteMeshes.entries()) {
        if (!activeRemoteIds.has(id)) {
          remotePlayersGroup.remove(rm.group);
          rm.labelSprite.material.map?.dispose();
          rm.labelSprite.material.dispose();
          remoteMeshes.delete(id);
        }
      }

      if (autoDayNightRef.current && appStageRef.current === 'world') {
        simDayHoursRef.current = (simDayHoursRef.current + dt * 0.45) % 24;
      }
      const { nightFactor } = skyboxHandle.update(
        elapsedSec,
        simDayHoursRef.current,
        appStageRef.current === 'world',
        camera.position,
        sunLight,
        hemiLight,
        rimLight,
      );
      setBuildingsNightFactor(nightFactor);
      humanManager.setNightFactor(nightFactor);
      if (appStageRef.current === 'world') {
        skirtMat.color.setRGB(
          THREE.MathUtils.lerp(isRoad2DModeRef.current ? 0.17 : 0.35, 0.05, nightFactor),
          THREE.MathUtils.lerp(isRoad2DModeRef.current ? 0.37 : 0.41, 0.08, nightFactor),
          THREE.MathUtils.lerp(isRoad2DModeRef.current ? 0.19 : 0.38, 0.15, nightFactor),
        );
      }

      // Animate lightning flash decay
      if (sim.lightningAge < 0.3) {
        sim.lightningAge += dt;
        const fade = Math.max(0, 1 - sim.lightningAge / 0.3);
        lightningMat.opacity = fade;
        lightningLight.intensity = 18 * fade * fade;
        if (sim.lightningAge >= 0.3) {
          lightningLines.visible = false;
          lightningLight.intensity = 0;
        }
      }

      // Animate hydro explosion / lightning shockwave
      if (sim.explosionShockAge < 0.75) {
        sim.explosionShockAge += dt;
        const p = sim.explosionShockAge / 0.75;
        shockwaveMesh.scale.setScalar(1 + p * 12.0);
        shockwaveMat.opacity = (1 - p) * 0.85;
        if (sim.explosionShockAge >= 0.75) {
          shockwaveMesh.visible = false;
        }
      }

      // Animate terrain arrival ripple ring
      if (sim.rippleAge < 1.15) {
        sim.rippleAge += dt;
        const p = sim.rippleAge / 1.15;
        rippleRingMesh.scale.setScalar(1 + p * 4.2);
        rippleRingMat.opacity = (1 - p) * 0.78;
        if (sim.rippleAge >= 1.15) {
          rippleRingMesh.visible = false;
        }
      }

      // =======================================================================
      // IN-GROUND PHASE STATIONS & STARTING WELL INTERACTION
      // =======================================================================
      let activeStation: WorldNode | null = null;
      let closestStationDist = Infinity;

      for (let idx = 0; idx < animatedNodes.length; idx++) {
        const animNode = animatedNodes[idx];
        animNode.spinner.rotation.z += dt * 1.5;

        const dCentroid = Math.hypot(
          actorX - animNode.node.x,
          actorZ - animNode.node.z,
        );

        if (isFluidCharacter && animNode.node.type === 'phase_station') {
          const nodeGroundY = getTerrainHeight(animNode.node.x, animNode.node.z);
          const verticalOk =
            sim.phase === 'cloud'
              ? Math.abs(actorY - nodeGroundY) < 7.0
              : Math.abs(actorY - nodeGroundY) < 1.8;

          if (dCentroid < 1.48 && verticalOk && dCentroid < closestStationDist) {
            closestStationDist = dCentroid;
            activeStation = animNode.node;
          }
        } else if (dCentroid < 1.25) {
          sim.hydration = Math.min(100, sim.hydration + 50 * dt);
        }
      }

      // =======================================================================
      // RENDER PHASE VISUALS: SMOOTH LIQUID WATER / SOLID ICE BLOCK / CLOUD
      // =======================================================================
      const isWater = isFluidCharacter && sim.phase === 'water';
      const isIce = isFluidCharacter && sim.phase === 'ice';
      const isCloud = isFluidCharacter && sim.phase === 'cloud';

      smoothWater.group.visible = isWater;
      iceBlockGroup.visible = isIce;
      cloudInstances.visible = isCloud;

      if (isWater) {
        const summary = sph.summary;
        smoothWater.update(sph, getTerrainHeight, elapsedSec, dt);

        if (sph.compressionCharge > 0.02) {
          const gy = getTerrainHeight(summary.cx, summary.cz);
          chargeRingMesh.visible = true;
          chargeRingMesh.position.set(summary.cx, gy + 0.075, summary.cz);
          const ringScale = 1.85 - sph.compressionCharge * 1.4;
          chargeRingMesh.scale.setScalar(ringScale);
          chargeRingMat.opacity = 0.35 + sph.compressionCharge * 0.65;
          chargeRingMat.color.set(sph.compressionCharge > 0.75 ? '#f0f9ff' : '#38bdf8');
        } else {
          chargeRingMesh.visible = false;
        }

        fxMat.color.set('#a5f3fc');
        trailMat.color.set('#22d3ee');
      } else if (isIce) {
        chargeRingMesh.visible = false;
        iceBlockGroup.position.set(sph.iceBlockX, sph.iceBlockY, sph.iceBlockZ);
        iceBlockGroup.rotation.set(
          sph.iceSlopePitch,
          sph.iceBlockYaw,
          sph.iceSlopeRoll,
        );
        fxMat.color.set('#e0f2fe');
        trailMat.color.set('#93c5fd');
      } else if (isCloud) {
        chargeRingMesh.visible = false;
        for (let i = 0; i < sph.count; i++) {
          const billow = 0.88 + Math.sin(elapsedSec * 2.1 + sph.seed[i] * 12) * 0.16;
          _euler.set(0, sph.seed[i] * 6.28 + elapsedSec * 0.18, 0);
          _quat.setFromEuler(_euler);
          _vec3A.set(sph.px[i], sph.py[i], sph.pz[i]);
          _vec3Scale.set(billow * 1.25, billow * 0.82, billow * 1.25);
          _mat4.compose(_vec3A, _quat, _vec3Scale);
          cloudInstances.setMatrixAt(i, _mat4);
        }
        cloudInstances.instanceMatrix.needsUpdate = true;
        fxMat.color.set('#e2e8f0');
        trailMat.color.set('#f1f5f9');
      } else {
        chargeRingMesh.visible = false;
        trailMat.color.set(
          sim.characterId === 'human'
            ? '#f59e0b'
            : sim.characterId === 'cartoon'
              ? '#fb7185'
              : sim.characterId === 'platformer'
                ? '#a855f7'
                : sim.characterId === 'pikmin'
                  ? '#84cc16'
                  : sim.characterId === 'pizza'
                    ? '#f97316'
                    : sim.characterId === 'mario'
                      ? '#dc2626'
                      : sim.characterId === 'plane'
                        ? '#ef4444'
                        : sim.characterId === 'knight'
                          ? '#ef4444'
                          : '#38bdf8',
        );
      }

      // Secondary spray / frost / mist particles (active in Fluid modes)
      fxSystem.visible = isFluidCharacter;
      if (isFluidCharacter) {
        const fxAttr = fxGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < PRECIPITATION_COUNT; i++) {
          fxLife[i] -= dt * (isCloud ? 0.65 : 1.75);
          if (fxLife[i] <= 0) {
            fxLife[i] = 0.5 + Math.random() * 0.5;
            const srcIdx = i % sph.count;
            fxPositions[i * 3] = sph.px[srcIdx] + (Math.random() - 0.5) * (isCloud ? 0.4 : 0.14);
            fxPositions[i * 3 + 1] = sph.py[srcIdx] + (isCloud ? -0.1 : 0.03);
            fxPositions[i * 3 + 2] = sph.pz[srcIdx] + (Math.random() - 0.5) * (isCloud ? 0.4 : 0.14);

            fxVelocities[i * 3] = -sph.vx[srcIdx] * 0.2 + (Math.random() - 0.5) * 0.7;
            fxVelocities[i * 3 + 1] = isCloud
              ? -1.4 - Math.random() * 0.9
              : 0.45 + Math.min(1.2, actorSpeed * 0.18) + Math.random() * 0.6;
            fxVelocities[i * 3 + 2] = -sph.vz[srcIdx] * 0.2 + (Math.random() - 0.5) * 0.7;
          } else {
            fxPositions[i * 3] += fxVelocities[i * 3] * dt;
            fxPositions[i * 3 + 1] += fxVelocities[i * 3 + 1] * dt;
            fxPositions[i * 3 + 2] += fxVelocities[i * 3 + 2] * dt;
            if (!isCloud) {
              fxVelocities[i * 3 + 1] -= 4.5 * dt;
            }
          }
        }
        fxAttr.needsUpdate = true;
      }

      // Update 3D trail ribbon & Google Maps trail
      if (appStageRef.current === 'world') {
        _vec3A.set(actorX, actorY, actorZ);
        if (_vec3A.distanceTo(lastTrailSample) > 0.65) {
          lastTrailSample.copy(_vec3A);
          if (trailCount < trailMax) {
            trailPoints[trailCount * 3] = actorX;
            trailPoints[trailCount * 3 + 1] = actorY + 0.04;
            trailPoints[trailCount * 3 + 2] = actorZ;
            trailCount++;
          } else {
            trailPoints.copyWithin(0, 3);
            trailPoints[(trailMax - 1) * 3] = actorX;
            trailPoints[(trailMax - 1) * 3 + 1] = actorY + 0.04;
            trailPoints[(trailMax - 1) * 3 + 2] = actorZ;
          }
          trailGeo.setDrawRange(0, trailCount);
          trailGeo.attributes.position.needsUpdate = true;

          const ll = localToLatLng(sim.originLat, sim.originLng, actorX, actorZ);
          callbacksRef.current.onTrailPoint({
            lat: ll.lat,
            lng: ll.lng,
            altitude: actorY,
          });
        }
      }

      // Smooth adjustable zoom camera tracking active actor — adapts comfortably for cars/plane/platformer/pikmin/cartoon/mario too
      if (inTitleStage) {
        sim.cameraYaw += dt * 0.35;
      } else if (sim.characterId === 'plane' && pointerButton === -1) {
        const desiredTailYaw = planeManager.yaw + Math.PI;
        let diff = desiredTailYaw - sim.cameraYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        sim.cameraYaw += diff * Math.min(1, dt * 3.8);
      }
      sim.cameraDistance +=
        (sim.targetCameraDistance - sim.cameraDistance) * Math.min(1, dt * 8.5);
      const minModeDist =
        sim.characterId === 'plane'
          ? Math.max(sim.cameraDistance, 7.6)
          : modeExtra?.inVehicle
            ? Math.max(sim.cameraDistance, 6.8)
            : inTitleStage
              ? 3.8
              : !isFluidCharacter
                ? Math.max(sim.cameraDistance, 3.0)
                : sim.cameraDistance;
      const targetPitch =
        cameraAngleRef.current === 'overhead'
          ? 1.46
          : inTitleStage
            ? 0.22
            : sim.characterId === 'plane' && pointerButton === -1
              ? THREE.MathUtils.clamp(0.2 - planeManager.pitch * 0.55, 0.04, 0.65)
              : sim.cameraPitch;
      sim.activePitch += (targetPitch - sim.activePitch) * Math.min(1, dt * 8.5);
      const effectivePitch = sim.activePitch;

      const camVertBias =
        sim.characterId === 'plane'
          ? 0.65
          : !isFluidCharacter && !modeExtra?.inVehicle
            ? 0.22
            : 0.45;
      const lookVertBias =
        sim.characterId === 'plane'
          ? 0.15
          : !isFluidCharacter && !modeExtra?.inVehicle
            ? 0.35
            : 0.25;

      _vec3A.set(
        actorX + Math.sin(sim.cameraYaw) * Math.cos(effectivePitch) * minModeDist,
        actorY + Math.sin(effectivePitch) * minModeDist + camVertBias,
        actorZ + Math.cos(sim.cameraYaw) * Math.cos(effectivePitch) * minModeDist,
      );
      smoothCamPos.lerp(_vec3A, 1 - Math.exp(-9 * dt));

      _vec3B.set(actorX, actorY + lookVertBias, actorZ);
      smoothLookAt.lerp(_vec3B, 1 - Math.exp(-11 * dt));

      camera.position.copy(smoothCamPos);
      camera.lookAt(smoothLookAt);

      const targetFov = 48 + Math.min(14, actorSpeed * 0.42) + sim.boostPulse * 4.0;
      if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov += (targetFov - camera.fov) * 0.14;
        camera.updateProjectionMatrix();
      }

      renderer.render(scene, camera);

      if (now - lastTelemetryPush > 90) {
        lastTelemetryPush = now;
        const ll = localToLatLng(sim.originLat, sim.originLng, actorX, actorZ);
        const headingDeg =
          (((-sim.cameraYaw * 180) / Math.PI) % 360 + 360) % 360;
        const activeCharge =
          sim.characterId === 'water' && sim.phase === 'water'
            ? sph.compressionCharge
            : sim.characterId === 'water' && sim.phase === 'cloud'
              ? sim.rainCondenseTimer
              : 0;
        callbacksRef.current.onTelemetry({
          x: actorX,
          y: actorY,
          z: actorZ,
          lat: ll.lat,
          lng: ll.lng,
          speed: actorSpeed,
          altitude: location.altitude + actorY,
          temperatureC: sim.temperatureC,
          hydration: sim.hydration,
          headingDeg,
          spreadMeters: sph.summary.spreadMeters,
          chargeProgress: activeCharge,
          phase: sim.phase,
          characterId: sim.characterId,
          activeStation,
          inVehicle: modeExtra?.inVehicle,
          nearVehicle: modeExtra?.nearVehicle,
          vehicleName: modeExtra?.vehicleName,
          isSprinting: modeExtra?.isSprinting,
          humanStamina: modeExtra?.humanStamina,
          humanExhausted: modeExtra?.humanExhausted,
          humanSlopeDeg: modeExtra?.humanSlopeDeg,
          humanPosture: modeExtra?.humanPosture,
          cartoonState: modeExtra?.cartoonState,
          npcCount: npcManager.npcs.length,
          npcKnockouts: npcManager.totalKnockouts,
          pikminCount: modeExtra?.pikminCount,
          pikminCarried: modeExtra?.pikminCarried,
          shipPartsCollected: modeExtra?.shipPartsCollected,
          totalShipParts: modeExtra?.totalShipParts,
          platformCoins: modeExtra?.platformCoins,
          platformTotalCoins: modeExtra?.platformTotalCoins,
          platformStreak: modeExtra?.platformStreak,
          platformLevelActive: modeExtra?.platformLevelActive,
          platformGoalReached: modeExtra?.platformGoalReached,
          pizzaMachTier: modeExtra?.pizzaMachTier,
          pizzaWallClimbing: modeExtra?.pizzaWallClimbing,
          pizzaDrifting: modeExtra?.pizzaDrifting,
          knightTilesHopped: modeExtra?.knightTilesHopped,
          knightCombo: modeExtra?.knightCombo,
          knightCoins: modeExtra?.knightCoins,
          knightCompass: modeExtra?.knightCompass,
          marioJumpCombo: modeExtra?.marioJumpCombo,
          marioCapturedNpc: modeExtra?.marioCapturedNpc,
          marioCappyOut: modeExtra?.marioCappyOut,
          planeAirspeed: modeExtra?.planeAirspeed,
          planeThrottle: modeExtra?.planeThrottle,
          planeAltitudeAgl: modeExtra?.planeAltitudeAgl,
          planePitchDeg: modeExtra?.planePitchDeg,
          planeRollDeg: modeExtra?.planeRollDeg,
          planeGrounded: modeExtra?.planeGrounded,
          planeStalling: modeExtra?.planeStalling,
          dayNightHours: simDayHoursRef.current,
          customModelName: mysteryBotManager.customModelName,
          customWorldName: customWorldName || undefined,
        });
      }
    };

    const tick = (now: number) => {
      stepAndRender(now);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelledLocationFetch = true;
      soundFX.updateWaterLoop(false, 'water', 0, 0);
      soundFX.updatePlaneLoop(false, 0, 0);
      syncRoadModeRef.current = null;
      syncHiResModeRef.current = null;
      syncStageVisibilityRef.current = null;
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      tileCache.forEach((tex) => tex.dispose());
      tileCache.clear();
      hiResCache.forEach((tex) => tex.dispose());
      hiResCache.clear();
      roadCache.forEach((rd) => rd.texture.dispose());
      roadCache.clear();
      hiResRoadCache.forEach((rd) => rd.texture.dispose());
      hiResRoadCache.clear();
      hiResSlots.forEach((slot) => {
        slot.geo.dispose();
        slot.mat.dispose();
      });
      buildingCache.clear();
      treeCache.clear();
      tileSlots.forEach((slot) => {
        clearSlotBuildings(slot);
        clearSlotTrees(slot);
      });
      while (customWorldGroup.children.length > 0) {
        const c = customWorldGroup.children[0];
        customWorldGroup.remove(c);
        disposeObject3DTree(c);
      }
      voidDiscGeo.dispose();
      voidDiscMat.dispose();
      voidRingGeo.dispose();
      voidRingMat.dispose();
      smoothWater.dispose();
      humanManager.dispose();
      cartoonManager.dispose();
      npcManager.dispose();
      platformerManager.dispose();
      pikminManager.dispose();
      pizzaManager.dispose();
      marioManager.dispose();
      planeManager.dispose();
      knightManager.dispose();
      mysteryBotManager.dispose();
      if (mountainTex) mountainTex.dispose();
      mountainGeo.dispose();
      mountainMat.dispose();
      fallbackTex.dispose();
      skyboxHandle.dispose();
      renderer.dispose();
      if (canvas.parentNode === container) {
        container.removeChild(canvas);
      }
    };
  }, [location.id, location.lat, location.lng, location.zoom, location.altitude, commandRef]);

  if (webglError) {
    return (
      <div className="app-surface flex h-full w-full flex-col items-center justify-center p-6 text-center">
        <div className="tomodachi-box max-w-md px-5 py-4">
          <p className="app-text-main text-sm font-medium">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      className="h-full w-full cursor-crosshair active:cursor-grabbing"
    />
  );
}
