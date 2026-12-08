import { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  Car,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudLightning,
  CloudRain,
  Compass,
  Droplets,
  Eye,
  Gamepad2,
  Plus,
  RotateCcw,
  RotateCw,
  Route,
  Shuffle,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sprout,
  Upload,
  Users,
  Zap,
  ZoomIn,
} from 'lucide-react';
import { CharacterRingModal } from './components/CharacterRingModal';
import {
  FluidWorldCanvas,
  type FluidCommandRef,
} from './components/FluidWorldCanvas';
import { GenieLiveWorld } from './components/GenieLiveWorld';
import { GoogleMaps3DView } from './components/GoogleMaps3DView';
import { GoogleMapsMinimap } from './components/GoogleMapsMinimap';
import { PlaceSearchBar } from './components/PlaceSearchBar';
import {
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  CHARACTER_RING_ITEMS,
  createInitialNodesForLocation,
  PHASE_META,
  pickRandomCityLocation,
  PRESET_LOCATIONS,
  type CameraAngleMode,
  type HydroPhase,
  type PlayableCharacterId,
  type PlayerTelemetry,
  type WorldLocation,
  type WorldNode,
  type WorldViewMode,
} from './types/world';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '';

export default function App() {
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [viewMode, setViewMode] = useState<WorldViewMode>('fluid_3d');
  const [cameraAngle, setCameraAngle] = useState<CameraAngleMode>('chase');
  const [activeLocation, setActiveLocation] = useState<WorldLocation>(() =>
    pickRandomCityLocation(),
  );
  const [nodes, setNodes] = useState<WorldNode[]>(() =>
    createInitialNodesForLocation(activeLocation),
  );
  const [activePhase, setActivePhase] = useState<HydroPhase>('water');
  const [activeCharacter, setActiveCharacter] = useState<PlayableCharacterId>('water');
  const [characterMenuOpen, setCharacterMenuOpen] = useState<boolean>(false);
  const [zoomDistance, setZoomDistance] = useState<number>(3.6);
  const [controlsOpen, setControlsOpen] = useState<boolean>(true);
  const [phaseBanner, setPhaseBanner] = useState<string | null>(null);
  const [trail, setTrail] = useState<
    Array<{ lat: number; lng: number; altitude: number }>
  >([]);

  const [telemetry, setTelemetry] = useState<PlayerTelemetry>(() => ({
    x: 0,
    y: 0.4,
    z: 0,
    lat: activeLocation.lat,
    lng: activeLocation.lng,
    speed: 0,
    altitude: activeLocation.altitude,
    temperatureC: 14,
    hydration: 100,
    headingDeg: 0,
    spreadMeters: 0.34,
    chargeProgress: 0,
    phase: 'water',
    characterId: 'water',
    activeStation: null,
    npcCount: 18,
  }));

  const [customModelScale, setCustomModelScale] = useState<number>(1.0);
  const commandRef = useRef<FluidCommandRef | null>(null);
  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const showNotification = useCallback((message: string) => {
    setPhaseBanner(message);
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
    }
    bannerTimerRef.current = window.setTimeout(() => {
      setPhaseBanner(null);
    }, 2400);
  }, []);

  const handlePhaseChange = useCallback(
    (phase: HydroPhase, sourceLabel?: string) => {
      setActivePhase(phase);
      setActiveCharacter('water');
      commandRef.current?.setPhase(phase);
      const label = PHASE_META[phase].label;
      showNotification(
        sourceLabel ? `${sourceLabel} · Eddy (${label})` : `Eddy shifted to ${label}`,
      );
    },
    [showNotification],
  );

  const handleCharacterSelect = useCallback(
    (charId: PlayableCharacterId) => {
      setActiveCharacter(charId);
      if (charId === 'water') {
        commandRef.current?.setPhase(activePhase);
      }
      const meta = CHARACTER_RING_ITEMS.find((c) => c.id === charId);
      if (meta) {
        showNotification(`${meta.name} · ${meta.subtitle}`);
      }
    },
    [activePhase, showNotification],
  );

  const handleZoomSelect = useCallback((dist: number) => {
    const clamped = Math.max(CAMERA_ZOOM_MIN, Math.min(CAMERA_ZOOM_MAX, dist));
    setZoomDistance(clamped);
    commandRef.current?.setZoomDistance(clamped);
  }, []);

  const handleSelectLocation = useCallback(
    (loc: WorldLocation) => {
      setActiveLocation(loc);
      setNodes(createInitialNodesForLocation(loc));
      setActivePhase('water');
      setTrail([]);
      setTelemetry({
        x: 0,
        y: 0.4,
        z: 0,
        lat: loc.lat,
        lng: loc.lng,
        speed: 0,
        altitude: loc.altitude,
        temperatureC: 14,
        hydration: 100,
        headingDeg: 0,
        spreadMeters: 0.34,
        chargeProgress: 0,
        phase: 'water',
        characterId: activeCharacter,
        activeStation: null,
      });
      showNotification(`Starting Aquifer Well · ${loc.name}`);
    },
    [activeCharacter, showNotification],
  );

  const handleGlobalOriginShift = useCallback(
    (newLat: number, newLng: number) => {
      const shiftedLoc: WorldLocation = {
        ...activeLocation,
        id: `roam-${Date.now()}`,
        name: `${newLat.toFixed(3)}, ${newLng.toFixed(3)}`,
        region: 'Global Explorer',
        lat: newLat,
        lng: newLng,
      };
      setNodes(createInitialNodesForLocation(shiftedLoc));
      setTrail([]);
    },
    [activeLocation],
  );

  const handleTrailPoint = useCallback(
    (pt: { lat: number; lng: number; altitude: number }) => {
      setTrail((prev) => {
        const next = [...prev, pt];
        return next.length > 60 ? next.slice(next.length - 60) : next;
      });
    },
    [],
  );

  const handlePlaceStationAtPlayer = useCallback(() => {
    const newStation: WorldNode = {
      id: `custom-station-${Date.now()}`,
      type: 'phase_station',
      label: 'Custom Ground Station',
      x: telemetry.x,
      z: telemetry.z,
      lat: telemetry.lat,
      lng: telemetry.lng,
    };
    setNodes((prev) => [...prev, newStation]);
    showNotification('Embedded In-Ground Phase Station at current position');
  }, [telemetry.x, telemetry.z, telemetry.lat, telemetry.lng, showNotification]);

  const handleNodeInteract = useCallback((node: WorldNode) => {
    commandRef.current?.teleportToNode(node);
  }, []);

  const handleMinimapMoveLatLng = useCallback((lat: number, lng: number) => {
    commandRef.current?.moveToLatLng(lat, lng, 'Moved on World Map');
  }, []);

  const isRoad2DMode = viewMode === 'road_2d';
  const isFluidCanvasView = viewMode === 'fluid_3d' || viewMode === 'road_2d';
  const isFluidCharacter = activeCharacter === 'water';
  const activeCharMeta =
    CHARACTER_RING_ITEMS.find((c) => c.id === activeCharacter) ||
    CHARACTER_RING_ITEMS[0];

  const puddleStateLabel =
    activeCharacter === 'human'
      ? telemetry.inVehicle
        ? `Driving ${telemetry.vehicleName || 'Car'}`
        : telemetry.humanPosture === 'climb'
          ? 'Climbing'
          : telemetry.humanPosture === 'all_fours'
            ? 'All-4s Scramble'
            : telemetry.humanPosture === 'steep_hike'
              ? 'Steep Uphill'
              : telemetry.humanExhausted
                ? 'Exhausted'
                : telemetry.nearVehicle
                  ? `Press F: ${telemetry.vehicleName}`
                  : telemetry.isSprinting
                    ? 'Sprinting'
                    : telemetry.humanPosture === 'walk'
                      ? 'Walking'
                      : 'On Foot'
      : activeCharacter === 'cartoon'
        ? telemetry.cartoonState || 'Toon Ready'
        : activeCharacter === 'platformer'
          ? `Coins ${telemetry.platformCoins ?? 0}/${telemetry.platformTotalCoins ?? 12}`
          : activeCharacter === 'pikmin'
            ? `Pikmin ${telemetry.pikminCount ?? 15} · Parts ${telemetry.shipPartsCollected ?? 0}/${telemetry.totalShipParts ?? 3}`
            : activeCharacter === 'mystery'
              ? telemetry.customModelName || 'Hover Bot'
              : activePhase === 'cloud'
                ? telemetry.chargeProgress > 0.05
                  ? 'Raining'
                  : 'Cumulus'
                : activePhase === 'ice'
                  ? 'Solid Block'
                  : telemetry.chargeProgress > 0.05
                    ? 'Compressing'
                    : telemetry.spreadMeters > 1.15
                      ? 'Splashed'
                      : isRoad2DMode
                        ? 'Road Channel'
                        : 'Cohesive Pool';

  const content = (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#06111e] text-slate-100">
      {/* Case A Demo Key Quota Exceeded Top Notice */}
      {quotaExceeded && (
        <div className="sticky top-0 z-50 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-xs text-amber-900 shadow-sm md:text-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-amber-950 underline hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Clean Single-Row Top Header */}
      <header className="pointer-events-auto z-30 flex items-center justify-between gap-6 border-b border-white/10 bg-[#081322] px-5 py-3">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            commandRef.current?.resetToWell();
          }}
          className="font-display shrink-0 whitespace-nowrap text-lg font-bold tracking-tight text-white"
        >
          HydroFlow 3D
        </a>

        <div className="hidden flex-1 justify-center md:flex">
          <PlaceSearchBar
            activeLocation={activeLocation}
            presets={PRESET_LOCATIONS}
            onSelectLocation={handleSelectLocation}
          />
        </div>

        <nav className="flex shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-[#0d192b] p-1">
          <button
            type="button"
            onClick={() => {
              setViewMode('fluid_3d');
              setCameraAngle('chase');
            }}
            className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              viewMode === 'fluid_3d'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Fluid 3D
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('road_2d');
              setCameraAngle('overhead');
            }}
            className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              viewMode === 'road_2d'
                ? 'bg-emerald-400 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            2D Roads
          </button>
          <button
            type="button"
            onClick={() => setViewMode('maps_3d')}
            className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              viewMode === 'maps_3d'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Maps 3D
          </button>
          <button
            type="button"
            onClick={() => setViewMode('genie_live')}
            className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              viewMode === 'genie_live'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Genie Live
          </button>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => handleSelectLocation(pickRandomCityLocation(activeLocation.id))}
            title="Spawn in another random city"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Shuffle className="h-3.5 w-3.5 text-amber-300" />
            <span className="hidden lg:inline">Random City</span>
          </button>

          <button
            type="button"
            onClick={() => setCharacterMenuOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-500/25"
          >
            <Users className="h-3.5 w-3.5 text-cyan-300" />
            <span>Characters</span>
          </button>

          <button
            type="button"
            onClick={() => commandRef.current?.resetToWell()}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-white/10 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {isRoad2DMode ? 'Closest Road' : 'Spawn'}
          </button>
        </div>
      </header>

      {/* Main Full-Viewport 3D World Stage */}
      <main
        className="relative flex-1 overflow-hidden"
        onDragOver={(e) => {
          if (isFluidCanvasView) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!isFluidCanvasView) return;
          const file = e.dataTransfer?.files?.[0];
          if (file && /\.(glb|gltf|obj|fbx)$/i.test(file.name)) {
            e.preventDefault();
            void commandRef.current?.loadCustomModelFile(file);
          }
        }}
      >
        <input
          ref={modelInputRef}
          type="file"
          accept=".glb,.gltf,.obj,.fbx"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void commandRef.current?.loadCustomModelFile(file);
            }
            e.target.value = '';
          }}
        />
        <div
          className={`absolute inset-0 ${
            isFluidCanvasView
              ? 'pointer-events-auto visible opacity-100'
              : 'pointer-events-none invisible opacity-0'
          }`}
        >
          <FluidWorldCanvas
            location={activeLocation}
            nodes={nodes}
            activePhase={activePhase}
            activeCharacter={activeCharacter}
            zoomDistance={zoomDistance}
            cameraAngle={cameraAngle}
            isRoad2DMode={isRoad2DMode}
            isActiveView={isFluidCanvasView && !characterMenuOpen}
            commandRef={commandRef}
            onPhaseChange={handlePhaseChange}
            onSelectCharacter={handleCharacterSelect}
            onOpenCharacterRing={() => setCharacterMenuOpen((open) => !open)}
            onZoomChange={setZoomDistance}
            onMoveNotification={showNotification}
            onGlobalOriginShift={handleGlobalOriginShift}
            onTelemetry={setTelemetry}
            onTrailPoint={handleTrailPoint}
          />
        </div>

        {viewMode === 'maps_3d' && (
          <div className="absolute inset-0 z-10">
            <GoogleMaps3DView
              hasMapsKey={Boolean(MAPS_API_KEY)}
              location={activeLocation}
              nodes={nodes}
              telemetry={telemetry}
              trail={trail}
              onSelectNode={handleNodeInteract}
              onTriggerPhaseFromNode={handleNodeInteract}
            />
          </div>
        )}

        {viewMode === 'genie_live' && (
          <div className="absolute inset-0 z-20">
            <GenieLiveWorld
              location={activeLocation}
              activePhase={activePhase}
              onPhaseChange={handlePhaseChange}
            />
          </div>
        )}

        {/* Transient Notification */}
        {phaseBanner && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-30 -translate-x-1/2 rounded-xl border border-cyan-400/35 bg-[#091322]/95 px-4 py-2 text-xs font-medium text-cyan-100 shadow-xl">
            {phaseBanner}
          </div>
        )}

        {/* Hold Charge / Condense Progress Indicator */}
        {isFluidCanvasView && telemetry.chargeProgress > 0.02 && (
          <div className="pointer-events-none absolute left-1/2 top-16 z-30 w-56 -translate-x-1/2 rounded-xl border border-cyan-300/40 bg-[#091322]/95 px-3 py-2 shadow-xl">
            <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-cyan-100">
              <span>
                {activePhase === 'cloud'
                  ? 'Raining into Water...'
                  : 'Compressing Pressure...'}
              </span>
              <span className="font-mono-tabular">
                {activePhase === 'cloud'
                  ? `${Math.round(telemetry.chargeProgress * 100)}%`
                  : `${(telemetry.chargeProgress * 10).toFixed(1)}s / 10s`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-cyan-400 transition-[width] duration-75"
                style={{ width: `${Math.min(100, telemetry.chargeProgress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Interactive In-Ground Phase Station Chooser */}
        {isFluidCanvasView && telemetry.activeStation && (
          <div className="pointer-events-auto absolute bottom-8 left-1/2 z-30 -translate-x-1/2 rounded-2xl border border-cyan-400/40 bg-[#091322]/95 p-3 shadow-2xl">
            <div className="mb-2 text-center">
              <div className="font-display text-xs font-semibold text-white">
                {telemetry.activeStation.label}
              </div>
              <div className="text-[11px] text-slate-400">
                Choose your matter formation (or press 1 · 2 · 3)
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() =>
                  handlePhaseChange('water', telemetry.activeStation?.label)
                }
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                  activePhase === 'water'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'border border-white/10 bg-white/5 text-cyan-200 hover:bg-cyan-500/20'
                }`}
              >
                <Droplets className="h-3.5 w-3.5" />
                Water
              </button>
              <button
                type="button"
                onClick={() =>
                  handlePhaseChange('ice', telemetry.activeStation?.label)
                }
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                  activePhase === 'ice'
                    ? 'bg-sky-300 text-slate-950'
                    : 'border border-white/10 bg-white/5 text-sky-200 hover:bg-sky-400/20'
                }`}
              >
                <Snowflake className="h-3.5 w-3.5" />
                Ice Block
              </button>
              <button
                type="button"
                onClick={() =>
                  handlePhaseChange('cloud', telemetry.activeStation?.label)
                }
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                  activePhase === 'cloud'
                    ? 'bg-slate-200 text-slate-950'
                    : 'border border-white/10 bg-white/5 text-slate-100 hover:bg-white/15'
                }`}
              >
                <Cloud className="h-3.5 w-3.5" />
                Cloud
              </button>
            </div>
          </div>
        )}

        {/* Mobile Search Bar */}
        {viewMode !== 'genie_live' && (
          <div className="pointer-events-auto absolute left-4 right-4 top-4 z-20 md:hidden">
            <PlaceSearchBar
              activeLocation={activeLocation}
              presets={PRESET_LOCATIONS}
              onSelectLocation={handleSelectLocation}
            />
          </div>
        )}

        {/* Consolidated Collapsible Bottom-Left HUD Dock */}
        {viewMode !== 'genie_live' && (
          <section className="pointer-events-auto absolute bottom-4 left-4 z-20 w-[23.5rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-white/12 bg-[#091322]/94 shadow-2xl">
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-display truncate text-sm font-semibold text-white">
                    {activeLocation.name}
                  </span>
                  <span
                    style={{ color: activeCharMeta.accentHex }}
                    className="font-mono-tabular shrink-0 text-[11px] font-medium"
                  >
                    {activeCharMeta.name}
                  </span>
                </div>
                <div className="font-mono-tabular mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                  <span>
                    {activeCharacter === 'human' && telemetry.inVehicle
                      ? `${Math.round(telemetry.speed * 3.6)} km/h`
                      : `${telemetry.speed.toFixed(1)} m/s`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{telemetry.npcCount ?? 18} NPCs</span>
                  <span aria-hidden="true">·</span>
                  <span>{puddleStateLabel}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setControlsOpen((open) => !open)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400" />
                <span>{controlsOpen ? 'Hide' : 'Controls'}</span>
                {controlsOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {controlsOpen && (
              <div className="space-y-3 border-t border-white/10 px-4 pb-3.5 pt-3">
                {/* Decoupled Camera Angle (works at ANY zoom distance) */}
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Eye className="h-3.5 w-3.5 text-cyan-400" />
                      Camera Angle
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-300">
                      {cameraAngle === 'overhead' ? 'Top-Down' : '3D Chase'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#0e1b2f] p-1">
                    <button
                      type="button"
                      onClick={() => setCameraAngle('chase')}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                        cameraAngle === 'chase'
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Compass className="h-3.5 w-3.5" />
                      Chase 3D
                    </button>
                    <button
                      type="button"
                      onClick={() => setCameraAngle('overhead')}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                        cameraAngle === 'overhead'
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Overhead
                    </button>
                  </div>
                </div>

                {/* 1:1 Puddle Scale Camera Zoom (independent of overhead angle) */}
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <ZoomIn className="h-3.5 w-3.5 text-cyan-400" />
                      Camera Zoom (1:1 Scale)
                    </span>
                    <span className="font-mono-tabular text-slate-200">
                      {zoomDistance.toFixed(1)} m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={CAMERA_ZOOM_MIN}
                    max={CAMERA_ZOOM_MAX}
                    step={0.1}
                    value={zoomDistance}
                    onChange={(e) => handleZoomSelect(Number(e.target.value))}
                    aria-label="Camera zoom distance"
                    className="h-1.5 w-full cursor-pointer accent-cyan-400"
                  />
                  <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleZoomSelect(1.5)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        zoomDistance < 2.6
                          ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => handleZoomSelect(3.6)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        zoomDistance >= 2.6 && zoomDistance <= 10
                          ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      Mid
                    </button>
                    <button
                      type="button"
                      onClick={() => handleZoomSelect(18.0)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        zoomDistance > 10
                          ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      Far
                    </button>
                  </div>
                </div>

                {/* Character Ring Switcher Shortcut + Mode Controls */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setCharacterMenuOpen(true)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#0e1b2f] px-3 py-2 text-xs font-semibold text-white transition-colors hover:border-cyan-400/50 hover:bg-[#13233c]"
                  >
                    <Users className="h-3.5 w-3.5 text-cyan-400" />
                    Switch Character Ring (Tab)
                  </button>
                </div>

                {/* Water / Ice / Cloud Fluid Controls */}
                {isFluidCharacter && (
                  <>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                        <span>Matter Formation</span>
                        <span className="font-mono-tabular">Keys 1 · 2 · 3</span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#0e1b2f] p-1">
                        <button
                          type="button"
                          onClick={() => handlePhaseChange('water', 'Manual Shift')}
                          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                            activePhase === 'water'
                              ? 'bg-cyan-500 text-slate-950'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          <Droplets className="h-3.5 w-3.5" />
                          Water
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePhaseChange('ice', 'Manual Shift')}
                          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                            activePhase === 'ice'
                              ? 'bg-sky-300 text-slate-950'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          <Snowflake className="h-3.5 w-3.5" />
                          Ice Block
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePhaseChange('cloud', 'Manual Shift')}
                          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                            activePhase === 'cloud'
                              ? 'bg-slate-200 text-slate-950'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          <Cloud className="h-3.5 w-3.5" />
                          Cloud
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {activePhase === 'water' && (
                        <button
                          type="button"
                          onPointerDown={() => commandRef.current?.setHoldAction(true)}
                          onPointerUp={() => commandRef.current?.setHoldAction(false)}
                          onPointerCancel={() =>
                            commandRef.current?.setHoldAction(false)
                          }
                          onPointerLeave={() =>
                            commandRef.current?.setHoldAction(false)
                          }
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-2 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-500/25"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Hold: Compress (10s)
                        </button>
                      )}

                      {activePhase === 'ice' && (
                        <button
                          type="button"
                          onClick={() => commandRef.current?.pulseBoost()}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-300/35 bg-sky-400/15 px-2.5 py-2 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-400/25"
                        >
                          <Snowflake className="h-3.5 w-3.5" />
                          Ice Dash Slide
                        </button>
                      )}

                      {activePhase === 'cloud' && (
                        <>
                          <button
                            type="button"
                            onPointerDown={() =>
                              commandRef.current?.setHoldAction(true)
                            }
                            onPointerUp={() =>
                              commandRef.current?.setHoldAction(false)
                            }
                            onPointerLeave={() =>
                              commandRef.current?.setHoldAction(false)
                            }
                            onClick={() => {
                              if (telemetry.chargeProgress < 0.1) {
                                commandRef.current?.condenseRainToWater();
                              }
                            }}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-2 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-500/25"
                          >
                            <CloudRain className="h-3.5 w-3.5" />
                            Rain to Water
                          </button>
                          <button
                            type="button"
                            onClick={() => commandRef.current?.triggerLightning()}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300/40 bg-amber-400/15 px-2.5 py-2 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-400/25"
                          >
                            <CloudLightning className="h-3.5 w-3.5" />
                            Lightning Strike
                          </button>
                        </>
                      )}

                      {activePhase !== 'cloud' && (
                        <button
                          type="button"
                          onClick={handlePlaceStationAtPlayer}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10"
                        >
                          <Plus className="h-3.5 w-3.5 text-cyan-400" />
                          Place Ground Station
                        </button>
                      )}
                    </div>

                    {activePhase === 'cloud' && (
                      <button
                        type="button"
                        onClick={handlePlaceStationAtPlayer}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10"
                      >
                        <Plus className="h-3.5 w-3.5 text-cyan-400" />
                        Place Ground Station Here
                      </button>
                    )}
                  </>
                )}

                {/* Street Runner (Articulated Human + Realistic Drivable Cars) Controls */}
                {activeCharacter === 'human' && (
                  <div className="space-y-2">
                    <div className="rounded-lg border border-white/10 bg-[#0d192b] px-2.5 py-2">
                      <div className="mb-1 flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-300">
                          Stamina
                          {telemetry.humanExhausted ? ' · Recovering' : ''}
                        </span>
                        <span className="font-mono-tabular text-slate-200">
                          {Math.round(telemetry.humanStamina ?? 100)}%
                          {Math.abs(telemetry.humanSlopeDeg ?? 0) >= 6
                            ? ` · Slope ${Math.round(telemetry.humanSlopeDeg ?? 0)}°`
                            : ''}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full transition-[width] duration-75 ${
                            telemetry.humanExhausted
                              ? 'bg-rose-500'
                              : (telemetry.humanStamina ?? 100) < 30
                                ? 'bg-amber-400'
                                : 'bg-emerald-400'
                          }`}
                          style={{
                            width: `${Math.max(0, Math.min(100, telemetry.humanStamina ?? 100))}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => commandRef.current?.toggleVehicle()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-2 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/25"
                      >
                        <Car className="h-3.5 w-3.5" />
                        {telemetry.inVehicle
                          ? 'Exit Car (F)'
                          : telemetry.nearVehicle
                            ? `Drive (F)`
                            : 'Nearest Car (F)'}
                      </button>
                      <button
                        type="button"
                        onPointerDown={() => commandRef.current?.setHoldAction(true)}
                        onPointerUp={() => commandRef.current?.setHoldAction(false)}
                        onPointerCancel={() => commandRef.current?.setHoldAction(false)}
                        onPointerLeave={() => commandRef.current?.setHoldAction(false)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-white/20"
                      >
                        {telemetry.inVehicle ? 'Hold: Turbo (Shift)' : 'Hold: Sprint (Shift)'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Toon Dash (Cartoon Hero) Controls */}
                {activeCharacter === 'cartoon' && (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onPointerDown={() => commandRef.current?.setHoldAction(true)}
                      onPointerUp={() => commandRef.current?.setHoldAction(false)}
                      onPointerCancel={() => commandRef.current?.setHoldAction(false)}
                      onPointerLeave={() => commandRef.current?.setHoldAction(false)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-400/45 bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/30"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      Hold: Wind-Up Peel-Out (Shift)
                    </button>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => commandRef.current?.cartoonBoingJump()}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-white/12 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
                      >
                        Boing Jump (Space)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.cartoonMalletSlam()}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-300/40 bg-amber-400/15 px-2.5 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-400/25"
                      >
                        Mallet Slam (F)
                      </button>
                    </div>
                  </div>
                )}

                {/* Platform Hero + Terrain-Confined Level Generator Controls */}
                {activeCharacter === 'platformer' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span>Terrain Obstacle Course</span>
                      <span className="font-mono-tabular text-purple-300">
                        {telemetry.platformCoins ?? 0}/{telemetry.platformTotalCoins ?? 12} Coins
                        {telemetry.platformGoalReached ? ' · Cleared!' : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => commandRef.current?.generatePlatformLevel()}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-purple-400/40 bg-purple-500/20 px-3 py-2 text-xs font-semibold text-purple-100 transition-colors hover:bg-purple-500/30"
                    >
                      <Gamepad2 className="h-3.5 w-3.5" />
                      Generate Terrain Level Here (G)
                    </button>
                  </div>
                )}

                {/* Captain & Pikmin Squad Controls */}
                {activeCharacter === 'pikmin' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span>Squad {telemetry.pikminCount ?? 15} · Carrying {telemetry.pikminCarried ?? 0}</span>
                      <span className="font-mono-tabular text-lime-300">
                        Ship Parts {telemetry.shipPartsCollected ?? 0}/{telemetry.totalShipParts ?? 3}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => commandRef.current?.throwPikmin()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-lime-400/40 bg-lime-500/15 px-2.5 py-2 text-xs font-semibold text-lime-100 transition-colors hover:bg-lime-500/25"
                      >
                        <Sprout className="h-3.5 w-3.5" />
                        Throw (Space)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.whistlePikmin()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300/40 bg-amber-400/15 px-2.5 py-2 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-400/25"
                      >
                        Whistle (E)
                      </button>
                    </div>
                  </div>
                )}

                {/* Custom 3D Model (.glb / .gltf / .obj / .fbx) Controls */}
                {activeCharacter === 'mystery' && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => modelInputRef.current?.click()}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/20 px-3 py-2 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/30"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {telemetry.customModelName
                        ? `Replace Model (${telemetry.customModelName})`
                        : 'Load 3D Model (.glb / .gltf / .obj / .fbx)'}
                    </button>

                    {telemetry.customModelName && (
                      <div className="space-y-1.5 rounded-lg border border-white/10 bg-[#0d192b] p-2">
                        <div className="flex items-center justify-between text-[11px] text-slate-300">
                          <span>Model Scale</span>
                          <span className="font-mono-tabular">
                            {customModelScale.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.4}
                          max={3.0}
                          step={0.05}
                          value={customModelScale}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            setCustomModelScale(next);
                            commandRef.current?.setCustomModelScale(next);
                          }}
                          className="h-1.5 w-full cursor-pointer accent-sky-400"
                        />
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => commandRef.current?.rotateCustomModel90()}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                          >
                            <RotateCw className="h-3 w-3" />
                            Rotate 90°
                          </button>
                          <button
                            type="button"
                            onClick={() => commandRef.current?.clearCustomModel()}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/10"
                          >
                            Reset Bot
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {isRoad2DMode && (
                  <button
                    type="button"
                    onClick={() => commandRef.current?.snapToClosestRoad()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/25"
                  >
                    <Route className="h-3.5 w-3.5 text-emerald-300" />
                    Find Nearest Road
                  </button>
                )}

                <div className="text-[11px] leading-snug text-slate-400">
                  {activeCharMeta.controlsHint}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Bottom-Right Global Google Maps Explorer Minimap */}
        {MAPS_API_KEY && viewMode !== 'genie_live' && (
          <div className="pointer-events-auto absolute bottom-4 right-4 z-20 hidden flex-col items-end gap-2 sm:flex">
            <GoogleMapsMinimap
              location={activeLocation}
              nodes={nodes}
              telemetry={telemetry}
              onSelectNode={handleNodeInteract}
              onMoveToLatLng={handleMinimapMoveLatLng}
            />
          </div>
        )}

        {/* 360-Degree Radial Ring Character Select Modal */}
        <CharacterRingModal
          isOpen={characterMenuOpen}
          activeCharacter={activeCharacter}
          onSelectCharacter={handleCharacterSelect}
          onClose={() => setCharacterMenuOpen(false)}
        />
      </main>
    </div>
  );

  if (!MAPS_API_KEY) {
    return content;
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      version="alpha"
      libraries={['maps3d', 'marker', 'places']}
      language="en"
      region="US"
    >
      {content}
    </APIProvider>
  );
}
