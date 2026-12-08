import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { AltitudeMode, Pin, useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  Map3D,
  MapMode,
  Marker3D,
  Polyline3D,
  Popover,
  type Map3DRef,
} from '@vis.gl/react-google-maps/3d';
import {
  buildTileBuildingsBundle,
  fetchTileBuildingFootprints,
} from '../simulation/buildings3d';
import { fetchMercatorCompositeCanvas } from '../simulation/mapTileComposite';
import { fetchTileRoadData } from '../simulation/roadMask';
import { createSunlitSkyboxAndEnvironment } from '../simulation/skyboxEnvironment';
import { buildTileTreesBundle, fetchTileTrees } from '../simulation/trees3d';
import {
  getSatelliteTileMeters,
  latLngToLocal,
  type HydroPhase,
  type PlayerTelemetry,
  type WorldLocation,
  type WorldNode,
} from '../types/world';

interface GoogleMaps3DViewProps {
  hasMapsKey: boolean;
  location: WorldLocation;
  nodes: WorldNode[];
  telemetry: PlayerTelemetry;
  trail: Array<{ lat: number; lng: number; altitude: number }>;
  onSelectNode: (node: WorldNode) => void;
  onTriggerPhaseFromNode: (node: WorldNode) => void;
}

const NODE_COLORS: Record<
  WorldNode['type'],
  { bg: string; border: string; glyph: string }
> = {
  well: { bg: '#0891b2', border: '#67e8f9', glyph: 'W' },
  phase_station: { bg: '#0284c7', border: '#bae6fd', glyph: 'S' },
};

const PHASE_MARKER_COLORS: Record<
  HydroPhase,
  { bg: string; border: string; stroke: string; glyph: string }
> = {
  water: {
    bg: '#06b6d4',
    border: '#cffafe',
    stroke: '#22d3eecc',
    glyph: 'W',
  },
  ice: {
    bg: '#7dd3fc',
    border: '#f0f9ff',
    stroke: '#bae6fdcc',
    glyph: 'I',
  },
  cloud: {
    bg: '#cbd5e1',
    border: '#ffffff',
    stroke: '#f1f5f9bb',
    glyph: 'C',
  },
};

function sampleBilinear(grid: number[], size: number, u: number, v: number): number {
  const gx = THREE.MathUtils.clamp(u, 0, 1) * (size - 1);
  const gz = THREE.MathUtils.clamp(v, 0, 1) * (size - 1);
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  const x1 = Math.min(size - 1, x0 + 1);
  const z1 = Math.min(size - 1, z0 + 1);
  const tx = gx - x0;
  const tz = gz - z0;
  const h00 = grid[z0 * size + x0] ?? 0;
  const h10 = grid[z0 * size + x1] ?? 0;
  const h01 = grid[z1 * size + x0] ?? 0;
  const h11 = grid[z1 * size + x1] ?? 0;
  return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
}

/**
 * Interactive 3D Earth & Buildings Explorer built directly from real Elevation,
 * OpenStreetMap Buildings, Trees, and Satellite/Road tiles whenever Photorealistic 3D Tiles
 * are unavailable or no Google Maps API key is configured.
 */
function FallbackMaps3DCanvas({
  location,
  nodes,
  telemetry,
  trail,
  mapMode,
  followPlayer,
  onSelectNode,
  onTriggerPhaseFromNode,
}: Omit<GoogleMaps3DViewProps, 'hasMapsKey'> & {
  mapMode: MapMode;
  followPlayer: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const telemetryRef = useRef(telemetry);
  telemetryRef.current = telemetry;
  const trailRef = useRef(trail);
  trailRef.current = trail;
  const mapModeRef = useRef(mapMode);
  mapModeRef.current = mapMode;
  const followRef = useRef(followPlayer);
  followRef.current = followPlayer;
  const onSelectNodeRef = useRef(onSelectNode);
  onSelectNodeRef.current = onSelectNode;

  const [selectedNode, setSelectedNode] = useState<WorldNode | null>(null);

  useEffect(() => {
    setSelectedNode(null);
  }, [location.id]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      return;
    }

    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const glName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(glName);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isSoftwareGl ? 1 : 2));
    renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2('#c7dff2', 0.00075);

    const camera = new THREE.PerspectiveCamera(
      50,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.5,
      2400,
    );

    const sunDir = new THREE.Vector3(0.55, 0.65, 0.52).normalize();
    const skyHandle = createSunlitSkyboxAndEnvironment(renderer, scene, sunDir, isSoftwareGl);

    const hemi = new THREE.HemisphereLight('#e0f2fe', '#475569', 0.85);
    const dirLight = new THREE.DirectionalLight('#fffbeb', 2.0);
    dirLight.position.copy(sunDir).multiplyScalar(80);
    scene.add(hemi, dirLight);

    // Terrain 3D relief grid (~520m × 520m around active location)
    const tileMeters = getSatelliteTileMeters(location.lat, 19);
    const terrainSpan = Math.max(420, tileMeters * 3.1);
    const SEG = 64;
    const terrainGeo = new THREE.PlaneGeometry(terrainSpan, terrainSpan, SEG, SEG);
    terrainGeo.rotateX(-Math.PI / 2);

    const satFallback = new THREE.CanvasTexture(
      (() => {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 256;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#364a3e';
          ctx.fillRect(0, 0, 256, 256);
        }
        return c;
      })(),
    );
    const terrainMat = new THREE.MeshStandardMaterial({
      map: satFallback,
      roughness: 0.86,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    scene.add(terrainMesh);

    const buildingsGroup = new THREE.Group();
    const treesGroup = new THREE.Group();
    const markersGroup = new THREE.Group();
    scene.add(buildingsGroup, treesGroup, markersGroup);

    let elevGrid: number[] | null = null;
    let elevGridSize = 15;
    let elevCenter = 0;
    let elevScale = 0.72;
    let satTex: THREE.Texture | null = null;
    let hybridTex: THREE.Texture | null = null;
    let disposed = false;
    const disposables: Array<{ dispose: () => void }> = [terrainGeo, terrainMat, satFallback];

    const getHeightAt = (wx: number, wz: number): number => {
      if (!elevGrid || elevGrid.length === 0) return 0;
      const u = THREE.MathUtils.clamp(wx / terrainSpan + 0.5, 0, 1);
      const v = THREE.MathUtils.clamp(wz / terrainSpan + 0.5, 0, 1);
      return THREE.MathUtils.clamp(
        (sampleBilinear(elevGrid, elevGridSize, u, 1 - v) - elevCenter) * elevScale,
        -90,
        240,
      );
    };

    const rebuildTerrainVerts = () => {
      const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
      for (let r = 0; r <= SEG; r++) {
        const wz = (r / SEG - 0.5) * terrainSpan;
        for (let c = 0; c <= SEG; c++) {
          const wx = (c / SEG - 0.5) * terrainSpan;
          const idx = r * (SEG + 1) + c;
          pos.setXYZ(idx, wx, getHeightAt(wx, wz), wz);
        }
      }
      pos.needsUpdate = true;
      terrainGeo.computeVertexNormals();
      terrainGeo.computeBoundingSphere();
    };

    // Node 3D Pins
    const nodeHitTargets: Array<{ mesh: THREE.Object3D; node: WorldNode }> = [];
    const pinHeadGeo = new THREE.SphereGeometry(2.6, 16, 12);
    const pinStemGeo = new THREE.CylinderGeometry(0.42, 0.12, 11, 10);
    disposables.push(pinHeadGeo, pinStemGeo);

    const rebuildNodeMarkers = () => {
      while (markersGroup.children.length > 0) {
        markersGroup.remove(markersGroup.children[0]);
      }
      nodeHitTargets.length = 0;
      for (const node of nodes) {
        const local = latLngToLocal(location.lat, location.lng, node.lat, node.lng);
        const gy = getHeightAt(local.x, local.z);
        const color = node.type === 'well' ? '#06b6d4' : '#38bdf8';
        const pinMat = new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.45,
          roughness: 0.25,
        });
        disposables.push(pinMat);
        const g = new THREE.Group();
        g.position.set(local.x, gy, local.z);
        const stem = new THREE.Mesh(pinStemGeo, pinMat);
        stem.position.y = 5.5;
        const head = new THREE.Mesh(pinHeadGeo, pinMat);
        head.position.y = 12.2;
        g.add(stem, head);
        markersGroup.add(g);
        nodeHitTargets.push({ mesh: head, node });
        nodeHitTargets.push({ mesh: stem, node });
      }
    };
    rebuildNodeMarkers();

    // Player live marker & glowing 3D path ribbon
    const playerMarkerMat = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: '#0891b2',
      emissiveIntensity: 0.75,
      roughness: 0.2,
    });
    const playerBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(2.8, 1), playerMarkerMat);
    const playerRing = new THREE.Mesh(
      new THREE.RingGeometry(3.4, 4.6, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: '#67e8f9',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
    );
    scene.add(playerBeacon, playerRing);
    disposables.push(
      playerMarkerMat,
      playerBeacon.geometry,
      playerRing.geometry,
      playerRing.material as THREE.Material,
    );

    const maxTrail = 64;
    const trailBuf = new Float32Array(maxTrail * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailBuf, 3));
    const trailMat = new THREE.LineBasicMaterial({ color: '#38bdf8' });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    trailLine.frustumCulled = false;
    scene.add(trailLine);
    disposables.push(trailGeo, trailMat);

    // Fetch real 3D earth context around location
    void (async () => {
      const cosLat = Math.max(0.15, Math.cos((location.lat * Math.PI) / 180));
      const spanDeg = terrainSpan / (111320 * cosLat);
      try {
        const [elevResp, satCanvas, roadData, footprints, trees] = await Promise.all([
          fetch(`/api/maps/elevation?lat=${location.lat}&lng=${location.lng}&span=${spanDeg}&grid=15`),
          fetchMercatorCompositeCanvas(location.lat, location.lng, 17.5, 'esri', 1024),
          fetchTileRoadData(location.lat, location.lng, 18, 512),
          fetchTileBuildingFootprints(location.lat, location.lng, 18),
          fetchTileTrees(location.lat, location.lng, 18),
        ]);
        if (disposed) return;

        if (elevResp.ok) {
          const payload = (await elevResp.json()) as { elevations?: number[]; gridSize?: number };
          if (Array.isArray(payload.elevations) && payload.elevations.length > 0) {
            elevGrid = payload.elevations;
            elevGridSize = payload.gridSize || 15;
            const minE = Math.min(...elevGrid);
            const maxE = Math.max(...elevGrid);
            const range = Math.max(1, maxE - minE);
            elevCenter = sampleBilinear(elevGrid, elevGridSize, 0.5, 0.5);
            elevScale = range > 220 ? 220 / range : 0.85;
            rebuildTerrainVerts();
            rebuildNodeMarkers();
          }
        }

        if (satCanvas) {
          satTex = new THREE.CanvasTexture(satCanvas);
          satTex.colorSpace = THREE.SRGBColorSpace;
          satTex.anisotropy = isSoftwareGl ? 1 : 8;
          disposables.push(satTex);

          // Composite road/hybrid overlay canvas
          if (roadData?.texture?.image) {
            const hybCanvas = document.createElement('canvas');
            hybCanvas.width = 1024;
            hybCanvas.height = 1024;
            const hctx = hybCanvas.getContext('2d');
            if (hctx) {
              hctx.drawImage(satCanvas, 0, 0, 1024, 1024);
              hctx.globalAlpha = 0.52;
              hctx.drawImage(roadData.texture.image as CanvasImageSource, 0, 0, 1024, 1024);
              hybridTex = new THREE.CanvasTexture(hybCanvas);
              hybridTex.colorSpace = THREE.SRGBColorSpace;
              hybridTex.anisotropy = isSoftwareGl ? 1 : 8;
              disposables.push(hybridTex);
            }
            roadData.texture.dispose();
          }

          terrainMat.map =
            mapModeRef.current === MapMode.HYBRID && hybridTex ? hybridTex : satTex;
          terrainMat.needsUpdate = true;
        }

        const bBundle = buildTileBuildingsBundle(
          footprints,
          location.lat,
          location.lng,
          0,
          0,
          getHeightAt,
          isSoftwareGl,
        );
        if (bBundle && !disposed) {
          buildingsGroup.add(bBundle.mesh);
          disposables.push(bBundle.mesh.geometry);
        }

        const tBundle = buildTileTreesBundle(
          trees,
          location.lat,
          location.lng,
          0,
          0,
          getHeightAt,
          location.altitude,
          isSoftwareGl,
        );
        if (tBundle && !disposed) {
          treesGroup.add(tBundle.group);
          disposables.push(tBundle);
        }
      } catch {
        // Keep base grid
      }
    })();

    // Orbit camera controls
    let yaw = 0.35;
    let pitch = 0.62;
    let range = 165;
    const focusTarget = new THREE.Vector3(0, 0, 0);
    let dragging = false;
    let dragButton = -1;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;
    let dragDist = 0;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const onDown = (e: PointerEvent) => {
      dragging = true;
      dragButton = e.button;
      downX = e.clientX;
      downY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      dragDist = 0;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      dragDist = Math.max(dragDist, Math.hypot(e.clientX - downX, e.clientY - downY));
      if (dragButton === 2 || e.shiftKey || !followRef.current) {
        yaw -= dx * 0.0065;
        pitch = THREE.MathUtils.clamp(pitch + dy * 0.005, 0.18, 1.42);
      } else {
        yaw -= dx * 0.0065;
        pitch = THREE.MathUtils.clamp(pitch + dy * 0.005, 0.18, 1.42);
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (dragDist < 5 && e.button === 0) {
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.set(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(
          nodeHitTargets.map((h) => h.mesh),
          false,
        );
        if (hits.length > 0) {
          const found = nodeHitTargets.find((h) => h.mesh === hits[0].object);
          if (found) {
            setSelectedNode(found.node);
            onSelectNodeRef.current(found.node);
          }
        }
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      range = THREE.MathUtils.clamp(range * (1 + Math.sign(e.deltaY) * 0.12), 28, 460);
    };
    const onContext = (e: MouseEvent) => e.preventDefault();

    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('contextmenu', onContext);

    const resizeObs = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObs.observe(container);

    let raf = 0;
    let prevTime = performance.now();
    const renderLoop = (now: number) => {
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;
      const elapsed = now * 0.001;

      const activeTex =
        mapModeRef.current === MapMode.HYBRID && hybridTex ? hybridTex : satTex || satFallback;
      if (terrainMat.map !== activeTex) {
        terrainMat.map = activeTex;
        terrainMat.needsUpdate = true;
      }

      const tel = telemetryRef.current;
      const pLocal = latLngToLocal(location.lat, location.lng, tel.lat, tel.lng);
      const gyP = getHeightAt(pLocal.x, pLocal.z);
      const beaconY = gyP + (tel.phase === 'cloud' ? 18 : 4.2);
      playerBeacon.position.set(pLocal.x, beaconY + Math.sin(elapsed * 3) * 0.6, pLocal.z);
      playerBeacon.rotation.y += dt * 1.8;
      playerMarkerMat.color.set(PHASE_MARKER_COLORS[tel.phase].bg);
      playerRing.position.set(pLocal.x, gyP + 0.45, pLocal.z);
      playerRing.scale.setScalar(1 + Math.sin(elapsed * 3.5) * 0.15);

      const curTrail = trailRef.current;
      const tCount = Math.min(maxTrail, curTrail.length);
      for (let i = 0; i < tCount; i++) {
        const pt = curTrail[curTrail.length - tCount + i];
        const lp = latLngToLocal(location.lat, location.lng, pt.lat, pt.lng);
        trailBuf[i * 3] = lp.x;
        trailBuf[i * 3 + 1] = getHeightAt(lp.x, lp.z) + 1.4;
        trailBuf[i * 3 + 2] = lp.z;
      }
      trailGeo.setDrawRange(0, tCount);
      trailGeo.attributes.position.needsUpdate = true;

      if (followRef.current) {
        focusTarget.lerp(new THREE.Vector3(pLocal.x, gyP + 4, pLocal.z), 1 - Math.exp(-6 * dt));
      }
      camera.position.set(
        focusTarget.x + Math.sin(yaw) * Math.cos(pitch) * range,
        focusTarget.y + Math.sin(pitch) * range,
        focusTarget.z + Math.cos(yaw) * Math.cos(pitch) * range,
      );
      camera.lookAt(focusTarget);

      skyHandle.update(elapsed);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(renderLoop);
    };
    raf = requestAnimationFrame(renderLoop);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('contextmenu', onContext);
      for (const d of disposables) d.dispose();
      skyHandle.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [location.id, location.lat, location.lng, location.altitude, nodes]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

      {/* Station interactive selector when clicking a 3D pin */}
      {selectedNode && (
        <div className="pointer-events-auto absolute bottom-24 right-4 z-20 w-64 rounded-2xl border border-cyan-400/35 bg-[#091322]/95 p-3.5 shadow-2xl">
          <div className="text-sm font-semibold text-white">{selectedNode.label}</div>
          <div className="mt-1 text-xs text-slate-400">
            {selectedNode.type === 'well'
              ? 'Starting aquifer well point.'
              : 'In-ground tri-phase station (choose Water, Ice, or Cloud).'}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                onTriggerPhaseFromNode(selectedNode);
                setSelectedNode(null);
              }}
              className="flex-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              {selectedNode.type === 'well' ? 'Spawn at Well' : 'Enter Station'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedNode(null)}
              className="rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Google Photorealistic 3D Tiles view (with non-fighting imperative camera tracking
 * and automatic 3D Earth Explorer fallback if Photorealistic 3D Tiles are blocked or unavailable).
 */
function GooglePhotorealisticMap3D({
  location,
  nodes,
  telemetry,
  trail,
  mapMode,
  followPlayer,
  onSelectNode,
  onTriggerPhaseFromNode,
  onFallbackRequested,
}: Omit<GoogleMaps3DViewProps, 'hasMapsKey'> & {
  mapMode: MapMode;
  followPlayer: boolean;
  onFallbackRequested: () => void;
}) {
  const maps3dLib = useMapsLibrary('maps3d');
  const map3dRef = useRef<Map3DRef | null>(null);
  const [activePopoverNode, setActivePopoverNode] = useState<WorldNode | null>(null);
  const [anchorMarker, setAnchorMarker] =
    useState<google.maps.maps3d.Marker3DInteractiveElement | null>(null);
  const lastTrackedRef = useRef<{ lat: number; lng: number; phase: HydroPhase } | null>(
    null,
  );
  const userDraggingRef = useRef(false);

  // Watchdog: if Google Photorealistic 3D Tiles fail to become available, switch to 3D Earth Explorer
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!maps3dLib || !map3dRef.current) {
        onFallbackRequested();
      }
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [maps3dLib, onFallbackRequested]);

  const initialCenter = useMemo(
    () => ({
      lat: location.lat,
      lng: location.lng,
      altitude: location.altitude + 24,
    }),
    [location.lat, location.lng, location.altitude],
  );

  // Imperatively track player without fighting manual orbit gestures
  useEffect(() => {
    if (!followPlayer || userDraggingRef.current || !map3dRef.current) return;
    const prev = lastTrackedRef.current;
    const movedEnough =
      !prev ||
      Math.hypot(telemetry.lat - prev.lat, telemetry.lng - prev.lng) > 0.000018 ||
      prev.phase !== telemetry.phase;
    if (!movedEnough) return;

    lastTrackedRef.current = {
      lat: telemetry.lat,
      lng: telemetry.lng,
      phase: telemetry.phase,
    };

    const el = map3dRef.current as unknown as {
      center?: { lat: number; lng: number; altitude: number };
      range?: number;
      tilt?: number;
      heading?: number;
    };
    el.center = {
      lat: telemetry.lat,
      lng: telemetry.lng,
      altitude: location.altitude + Math.max(8, telemetry.y * 2.2),
    };
    el.range =
      telemetry.phase === 'cloud' ? 420 : telemetry.phase === 'ice' ? 240 : 210;
    el.tilt = telemetry.phase === 'cloud' ? 58 : 70;
    el.heading = telemetry.headingDeg;
  }, [
    followPlayer,
    telemetry.lat,
    telemetry.lng,
    telemetry.y,
    telemetry.phase,
    telemetry.headingDeg,
    location.altitude,
  ]);

  const phaseStyle = PHASE_MARKER_COLORS[telemetry.phase];

  const handleMarkerRef = useCallback(
    (
      nodeId: string,
      el: google.maps.maps3d.Marker3DInteractiveElement | null,
    ) => {
      if (activePopoverNode?.id === nodeId && el) {
        setAnchorMarker(el);
      }
    },
    [activePopoverNode?.id],
  );

  return (
    <div
      className="h-full w-full"
      onPointerDown={() => {
        userDraggingRef.current = true;
      }}
      onPointerUp={() => {
        userDraggingRef.current = false;
      }}
    >
      <Map3D
        ref={map3dRef}
        mode={mapMode}
        defaultCenter={initialCenter}
        defaultRange={260}
        defaultHeading={0}
        defaultTilt={68}
        defaultRoll={0}
        onError={() => onFallbackRequested()}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        {trail.length >= 2 && (
          <Polyline3D
            coordinates={trail.map((pt) => ({
              lat: pt.lat,
              lng: pt.lng,
              altitude: Math.max(2, pt.altitude * 2.2),
            }))}
            altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
            strokeColor={phaseStyle.stroke}
            strokeWidth={telemetry.phase === 'cloud' ? 14 : 8}
            drawsOccludedSegments
          />
        )}

        <Marker3D
          position={{
            lat: telemetry.lat,
            lng: telemetry.lng,
            altitude:
              telemetry.phase === 'cloud'
                ? Math.max(45, telemetry.y * 2.5)
                : 8,
          }}
          altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
          extruded={telemetry.phase !== 'cloud'}
          label={`You (${telemetry.phase.toUpperCase()})`}
        >
          <Pin
            background={phaseStyle.bg}
            borderColor={phaseStyle.border}
            glyphColor="#0f172a"
            glyphText={phaseStyle.glyph}
            scale={1.35}
          />
        </Marker3D>

        {nodes.map((node) => {
          const colors = NODE_COLORS[node.type];
          return (
            <Marker3D
              key={node.id}
              ref={(el) =>
                handleMarkerRef(
                  node.id,
                  el as google.maps.maps3d.Marker3DInteractiveElement | null,
                )
              }
              position={{
                lat: node.lat,
                lng: node.lng,
                altitude: node.type === 'well' ? 18 : 26,
              }}
              altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
              extruded
              label={node.label}
              onClick={(e) => {
                const target = e.currentTarget as
                  | google.maps.maps3d.Marker3DInteractiveElement
                  | null;
                setAnchorMarker(target);
                setActivePopoverNode(node);
                onSelectNode(node);
              }}
            >
              <Pin
                background={colors.bg}
                borderColor={colors.border}
                glyphColor="#ffffff"
                glyphText={colors.glyph}
                scale={1.15}
              />
            </Marker3D>
          );
        })}

        {activePopoverNode && anchorMarker && (
          <Popover
            open
            anchor={anchorMarker}
            onClose={() => setActivePopoverNode(null)}
          >
            <div className="min-w-48 rounded-lg bg-slate-950 p-3 text-slate-100">
              <div className="text-sm font-semibold">
                {activePopoverNode.label}
              </div>
              <div className="mt-1 text-xs text-slate-400">
                {activePopoverNode.type === 'well'
                  ? 'Starting aquifer well point.'
                  : 'In-ground tri-phase station (choose Water, Ice, or Cloud).'}
              </div>
              <button
                type="button"
                onClick={() => {
                  onTriggerPhaseFromNode(activePopoverNode);
                  setActivePopoverNode(null);
                }}
                className="mt-2.5 w-full rounded-md bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                {activePopoverNode.type === 'well'
                  ? 'Spawn at Starting Well'
                  : 'Enter Phase Station'}
              </button>
            </div>
          </Popover>
        )}
      </Map3D>
    </div>
  );
}

export function GoogleMaps3DView(props: GoogleMaps3DViewProps) {
  const [mapMode, setMapMode] = useState<MapMode>(MapMode.SATELLITE);
  const [followPlayer, setFollowPlayer] = useState(true);
  const [useFallback3D, setUseFallback3D] = useState(!props.hasMapsKey);

  useEffect(() => {
    setUseFallback3D(!props.hasMapsKey);
  }, [props.hasMapsKey, props.location.id]);

  return (
    <div className="relative h-full w-full">
      {!useFallback3D && props.hasMapsKey ? (
        <GooglePhotorealisticMap3D
          {...props}
          mapMode={mapMode}
          followPlayer={followPlayer}
          onFallbackRequested={() => setUseFallback3D(true)}
        />
      ) : (
        <FallbackMaps3DCanvas
          {...props}
          mapMode={mapMode}
          followPlayer={followPlayer}
        />
      )}

      {/* Top-right 3D map layer & camera lock controls */}
      <div className="pointer-events-auto absolute right-4 top-20 z-20 flex items-center gap-2 rounded-xl border border-white/15 bg-slate-950/80 p-1.5 backdrop-blur-md">
        <button
          type="button"
          onClick={() =>
            setMapMode((m) =>
              m === MapMode.SATELLITE ? MapMode.HYBRID : MapMode.SATELLITE,
            )
          }
          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10"
        >
          {mapMode === MapMode.SATELLITE ? 'Satellite' : 'Hybrid'}
        </button>
        <button
          type="button"
          onClick={() => setFollowPlayer((f) => !f)}
          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
            followPlayer
              ? 'bg-cyan-500 text-slate-950'
              : 'text-slate-300 hover:bg-white/10'
          }`}
        >
          {followPlayer ? 'Camera Locked' : 'Free Orbit'}
        </button>
      </div>
    </div>
  );
}
