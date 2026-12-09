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
  Flame,
  Gamepad2,
  Globe,
  Layers,
  Moon,
  Plane,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Route,
  Shield,
  Shuffle,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sprout,
  Sun,
  Sunrise,
  Sunset,
  Upload,
  Users,
  Volume2,
  VolumeX,
  Zap,
  ZoomIn,
} from 'lucide-react';
import { soundFX } from './simulation/soundEffects';
import { multiplayerManager, type RemotePlayer } from './simulation/multiplayerClient';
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
  type AppStageMode,
  type CameraAngleMode,
  type HydroPhase,
  type PlayableCharacterId,
  type PlayerTelemetry,
  type WorldEnvironmentMode,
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
  const [appStage, setAppStage] = useState<AppStageMode>('title');
  const [worldEnvMode, setWorldEnvMode] = useState<WorldEnvironmentMode>('city');
  const [activePhase, setActivePhase] = useState<HydroPhase>('water');
  const [activeCharacter, setActiveCharacter] = useState<PlayableCharacterId>('human');
  const [characterMenuOpen, setCharacterMenuOpen] = useState<boolean>(false);
  const [hiResMapEnabled, setHiResMapEnabled] = useState<boolean>(false);
  const [onlineModalOpen, setOnlineModalOpen] = useState(false);
  const [onlineUsername, setOnlineUsername] = useState(() => {
    try {
      return localStorage.getItem('map_explorer_username') || 'Explorer';
    } catch {
      return 'Explorer';
    }
  });
  const [onlineRoomCode, setOnlineRoomCode] = useState('map-room-1');
  const [isOnlineConnected, setIsOnlineConnected] = useState(false);
  const [onlinePlayers, setOnlinePlayers] = useState<RemotePlayer[]>([]);

  useEffect(() => {
    multiplayerManager.onPlayersChanged = (players) => {
      setOnlinePlayers(players);
    };
    return () => {
      multiplayerManager.onPlayersChanged = undefined;
    };
  }, []);
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>(() => {
    try {
      return window.localStorage.getItem('hydroflow-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [zoomDistance, setZoomDistance] = useState<number>(3.6);
  const [timeOfDayHours, setTimeOfDayHours] = useState<number>(13.5);
  const [autoDayNight, setAutoDayNight] = useState<boolean>(false);
  const [controlsOpen, setControlsOpen] = useState<boolean>(true);
  const [soundMuted, setSoundMuted] = useState<boolean>(false);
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
    characterId: 'human',
    activeStation: null,
    npcCount: 18,
    npcKnockouts: 0,
  }));

  const [customModelScale, setCustomModelScale] = useState<number>(1.0);
  const commandRef = useRef<FluidCommandRef | null>(null);
  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const worldInputRef = useRef<HTMLInputElement | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    try {
      window.localStorage.setItem('hydroflow-theme', themeMode);
    } catch {
      // Ignore storage failures
    }
  }, [themeMode]);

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
          ? `Pads ${telemetry.platformStreak ?? 0} · Coins ${telemetry.platformCoins ?? 0}`
          : activeCharacter === 'pikmin'
            ? `Pikmin ${telemetry.pikminCount ?? 15} · Parts ${telemetry.shipPartsCollected ?? 0}/${telemetry.totalShipParts ?? 3}`
            : activeCharacter === 'pizza'
              ? telemetry.pizzaWallClimbing
                ? 'Wall Climbing'
                : telemetry.pizzaDrifting
                  ? 'Mach Drift'
                  : `Mach ${telemetry.pizzaMachTier ?? 0}`
              : activeCharacter === 'mario'
                ? telemetry.marioCapturedNpc
                  ? 'Captured NPC (Q)'
                  : telemetry.marioCappyOut
                    ? 'Cappy Thrown'
                    : (telemetry.marioJumpCombo ?? 0) >= 3
                      ? 'Triple Jump!'
                      : (telemetry.marioJumpCombo ?? 0) === 2
                        ? 'Double Jump'
                        : 'Odyssey Ready'
                : activeCharacter === 'plane'
                  ? telemetry.planeStalling
                    ? 'STALL ALERT!'
                    : telemetry.planeGrounded
                      ? 'Runway Taxi'
                      : `Flying · ${Math.round(telemetry.planeAltitudeAgl ?? 0)}m AGL`
                  : activeCharacter === 'knight'
                    ? `Tiles ${telemetry.knightTilesHopped ?? 0} · Coins ${telemetry.knightCoins ?? 0}`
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
    <div className="app-surface relative flex h-screen w-screen flex-col overflow-hidden">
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

      {/* Clean Single-Row Top Header (shown once user clicks Start) */}
      {appStage !== 'title' && (
        <header className="app-header pointer-events-auto z-30 flex items-center justify-between gap-4 border-b px-4 py-2.5 shadow-sm">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              if (appStage === 'world') {
                setAppStage('void');
              } else {
                commandRef.current?.resetToWell();
              }
            }}
            title={appStage === 'world' ? 'Return to White Void Hub' : 'Reset Position'}
            className="font-display app-text-main shrink-0 whitespace-nowrap text-lg font-extrabold tracking-tight"
          >
            Map Explorer
          </a>

          {appStage === 'world' && worldEnvMode === 'city' ? (
            <div className="hidden flex-1 justify-center md:flex">
              <PlaceSearchBar
                activeLocation={activeLocation}
                presets={PRESET_LOCATIONS}
                onSelectLocation={handleSelectLocation}
              />
            </div>
          ) : (
            <div className="hidden flex-1 items-center justify-center md:flex">
              <span className="font-display app-text-muted text-xs font-bold tracking-wide">
                {appStage === 'void'
                  ? 'White Void Hub · Choose Join World or Import Custom World'
                  : `Custom World: ${telemetry.customWorldName || 'Imported 3D Mesh'}`}
              </span>
            </div>
          )}

          {appStage === 'world' && worldEnvMode === 'city' && (
            <nav className="tomodachi-box-tight flex shrink-0 items-center gap-1 p-1">
              <button
                type="button"
                onClick={() => {
                  setViewMode('fluid_3d');
                  setCameraAngle('chase');
                }}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold ${
                  viewMode === 'fluid_3d'
                    ? 'btn-glass-orange-active'
                    : 'btn-glass-orange-soft'
                }`}
              >
                World 3D
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('road_2d');
                  setCameraAngle('overhead');
                }}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold ${
                  viewMode === 'road_2d'
                    ? 'btn-glass-orange-active'
                    : 'btn-glass-orange-soft'
                }`}
              >
                2D Roads
              </button>
              <button
                type="button"
                onClick={() => setViewMode('maps_3d')}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold ${
                  viewMode === 'maps_3d'
                    ? 'btn-glass-orange-active'
                    : 'btn-glass-orange-soft'
                }`}
              >
                Maps 3D
              </button>
              <button
                type="button"
                onClick={() => setViewMode('genie_live')}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold ${
                  viewMode === 'genie_live'
                    ? 'btn-glass-orange-active'
                    : 'btn-glass-orange-soft'
                }`}
              >
                Genie Live
              </button>
            </nav>
          )}

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                soundFX.unlock();
                const next = !soundMuted;
                soundFX.setMuted(next);
                setSoundMuted(next);
              }}
              aria-label={soundMuted ? 'Unmute Sound Effects' : 'Mute Sound Effects'}
              title={soundMuted ? 'Sound Off' : 'Sound On'}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-2 text-xs font-bold ${
                soundMuted ? 'btn-glass-orange-soft' : 'btn-glass-orange'
              }`}
            >
              {soundMuted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setThemeMode((m) => (m === 'light' ? 'dark' : 'light'))}
              aria-label={themeMode === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
              title={themeMode === 'light' ? 'Dark Mode' : 'Light Mode'}
              className="btn-glass-orange inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-2 text-xs font-bold"
            >
              {themeMode === 'light' ? (
                <Moon className="h-3.5 w-3.5" />
              ) : (
                <Sun className="h-3.5 w-3.5" />
              )}
              <span className="hidden 2xl:inline">
                {themeMode === 'light' ? 'Dark' : 'Light'}
              </span>
            </button>

            {appStage === 'world' && worldEnvMode === 'city' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const next = !hiResMapEnabled;
                    setHiResMapEnabled(next);
                    showNotification(
                      next
                        ? 'High-Res Near-Player Map Overlay Enabled'
                        : 'High-Res Map Overlay Off (Standard Map)',
                    );
                  }}
                  title="Optional high-resolution local ground map overlay"
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold ${
                    hiResMapEnabled ? 'btn-glass-orange-active' : 'btn-glass-orange-soft'
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">
                    {hiResMapEnabled ? 'Hi-Res: On' : 'Hi-Res Map'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectLocation(pickRandomCityLocation(activeLocation.id))}
                  title="Spawn in another random city"
                  className="btn-glass-orange inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Random City</span>
                </button>
              </>
            )}

            {appStage === 'world' && worldEnvMode === 'custom_world' && (
              <button
                type="button"
                onClick={() => {
                  commandRef.current?.clearCustomWorld();
                  setWorldEnvMode('city');
                  setViewMode('fluid_3d');
                }}
                className="btn-glass-orange inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Join Real World</span>
              </button>
            )}

            {appStage === 'world' && (
              <button
                type="button"
                onClick={() => {
                  setViewMode('fluid_3d');
                  setCameraAngle('chase');
                  setAppStage('void');
                }}
                className="btn-glass-orange-soft inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold"
              >
                <span>Void Hub</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setCharacterMenuOpen(true)}
              className="btn-glass-orange inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold"
            >
              <Users className="h-3.5 w-3.5" />
              <span>Characters</span>
            </button>

            <button
              type="button"
              onClick={() => commandRef.current?.resetToWell()}
              className="btn-glass-orange inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-bold"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {isRoad2DMode ? 'Closest Road' : 'Spawn'}
            </button>
          </div>
        </header>
      )}

      {/* Main Full-Viewport 3D World Stage */}
      <main
        className="relative flex-1 overflow-hidden"
        onDragOver={(e) => {
          if (isFluidCanvasView) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!isFluidCanvasView) return;
          const files = e.dataTransfer?.files;
          if (
            files &&
            files.length > 0 &&
            Array.from(files).some((f) =>
              /\.(glb|gltf|obj|fbx|dae|stl|ply|zip)$/i.test(f.name),
            )
          ) {
            e.preventDefault();
            void commandRef.current?.loadCustomModelFile(files);
          }
        }}
      >
        <input
          ref={modelInputRef}
          type="file"
          multiple
          accept=".glb,.gltf,.obj,.mtl,.fbx,.dae,.stl,.ply,.bin,.zip,.png,.jpg,.jpeg,.webp,.tga"
          className="hidden"
          onChange={(e) => {
            const files = e.target.files;
            if (files && files.length > 0) {
              void commandRef.current?.loadCustomModelFile(files);
            }
            e.target.value = '';
          }}
        />
        <input
          ref={worldInputRef}
          type="file"
          multiple
          accept=".glb,.gltf,.obj,.mtl,.fbx,.dae,.stl,.ply,.bin,.zip,.png,.jpg,.jpeg,.webp,.tga"
          className="hidden"
          onChange={(e) => {
            const files = e.target.files;
            if (files && files.length > 0) {
              void commandRef.current?.importCustomWorldFile(files).then(() => {
                setWorldEnvMode('custom_world');
                setAppStage('world');
                setViewMode('fluid_3d');
                setCameraAngle('chase');
              });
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
            hiResMapEnabled={hiResMapEnabled}
            appStage={appStage}
            worldEnvMode={worldEnvMode}
            timeOfDayHours={timeOfDayHours}
            autoDayNight={autoDayNight}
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
          <div className="tomodachi-box-tight ui-squish-in app-text-main pointer-events-none absolute left-1/2 top-4 z-30 -translate-x-1/2 px-4 py-1.5 text-xs font-bold">
            {phaseBanner}
          </div>
        )}

        {/* Hold Charge / Condense Progress Indicator */}
        {isFluidCanvasView && telemetry.chargeProgress > 0.02 && (
          <div className="tomodachi-box-tight ui-squish-in pointer-events-none absolute left-1/2 top-16 z-30 w-56 -translate-x-1/2 px-3 py-2">
            <div className="app-text-main mb-1 flex items-center justify-between text-[11px] font-bold">
              <span>
                {activePhase === 'cloud'
                  ? 'Raining into Water...'
                  : 'Compressing Pressure...'}
              </span>
              <span className="font-mono-tabular text-sky-500">
                {activePhase === 'cloud'
                  ? `${Math.round(telemetry.chargeProgress * 100)}%`
                  : `${(telemetry.chargeProgress * 10).toFixed(1)}s / 10s`}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-sky-200/80">
              <div
                className="h-full bg-gradient-to-r from-orange-400 to-orange-600 transition-[width] duration-75"
                style={{ width: `${Math.min(100, telemetry.chargeProgress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Interactive In-Ground Phase Station Chooser */}
        {isFluidCanvasView && telemetry.activeStation && (
          <div className="tomodachi-box ui-squish-in pointer-events-auto absolute bottom-8 left-1/2 z-30 -translate-x-1/2 p-3">
            <div className="mb-2 text-center">
              <div className="font-display app-text-main text-xs font-bold">
                {telemetry.activeStation.label}
              </div>
              <div className="app-text-muted text-[11px] font-medium">
                Choose your matter formation (or press 1 · 2 · 3)
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() =>
                  handlePhaseChange('water', telemetry.activeStation?.label)
                }
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold ${
                  activePhase === 'water'
                    ? 'btn-glass-orange-active'
                    : 'btn-glass-orange-soft'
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
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold ${
                  activePhase === 'ice'
                    ? 'btn-glass-orange-active'
                    : 'btn-glass-orange-soft'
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
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold ${
                  activePhase === 'cloud'
                    ? 'btn-glass-orange-active'
                    : 'btn-glass-orange-soft'
                }`}
              >
                <Cloud className="h-3.5 w-3.5" />
                Cloud
              </button>
            </div>
          </div>
        )}

        {/* Title Start Screen Overlay (3D character spotlight in white void) */}
        {appStage === 'title' && (
          <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-end pb-14">
            <div className="tomodachi-box ui-squish-in pointer-events-auto mx-4 flex max-w-md flex-col items-center px-8 py-6 text-center">
              <span className="font-mono-tabular text-xs font-bold uppercase tracking-widest text-orange-500">
                3D Real-World Sandbox
              </span>
              <h1 className="font-display app-text-main mt-1 text-3xl font-extrabold tracking-tight">
                Map Explorer
              </h1>
              <p className="app-text-muted mt-1.5 text-xs font-medium leading-relaxed">
                Explore real-world 3D cities or custom imported worlds as 10 distinct playable characters.
              </p>
              <button
                type="button"
                onClick={() => {
                  soundFX.unlock();
                  setAppStage('void');
                }}
                className="btn-glass-orange mt-5 inline-flex items-center gap-2 rounded-2xl px-8 py-3 text-sm font-extrabold tracking-wide"
              >
                <Play className="h-4 w-4 fill-current" />
                Start
              </button>
            </div>
          </div>
        )}

        {/* White Void Hub Floating Destination Chooser */}
        {appStage === 'void' && !characterMenuOpen && (
          <div className="pointer-events-none absolute left-1/2 top-5 z-20 -translate-x-1/2 px-4">
            <div className="tomodachi-box ui-squish-in pointer-events-auto flex flex-wrap items-center justify-center gap-3 px-5 py-3">
              <div className="text-center sm:text-left">
                <h2 className="font-display app-text-main text-sm font-extrabold">
                  White Void Hub
                </h2>
                <p className="app-text-muted text-[11px] font-medium">
                  Roam freely, switch characters (Tab), or pick a destination:
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.unlock();
                    setWorldEnvMode('city');
                    setViewMode('fluid_3d');
                    setCameraAngle('chase');
                    setAppStage('world');
                    window.setTimeout(() => commandRef.current?.resetToWell(), 20);
                  }}
                  className="btn-glass-orange inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-bold"
                >
                  <Globe className="h-3.5 w-3.5" />
                  Join the World
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.unlock();
                    worldInputRef.current?.click();
                  }}
                  className="btn-glass-orange-soft inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-bold"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Custom World
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.unlock();
                    setOnlineModalOpen(true);
                  }}
                  className="btn-glass-orange-soft inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-bold"
                >
                  <Users className="h-3.5 w-3.5" />
                  Join Online World
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Search Bar */}
        {appStage === 'world' && worldEnvMode === 'city' && viewMode !== 'genie_live' && (
          <div className="pointer-events-auto absolute left-4 right-4 top-4 z-20 md:hidden">
            <PlaceSearchBar
              activeLocation={activeLocation}
              presets={PRESET_LOCATIONS}
              onSelectLocation={handleSelectLocation}
            />
          </div>
        )}

        {/* Consolidated Collapsible Bottom-Left HUD Dock */}
        {appStage !== 'title' && viewMode !== 'genie_live' && (
          <section
            data-collapsed={!controlsOpen}
            className="tomodachi-box hud-dock-shell pointer-events-auto absolute bottom-4 left-4 z-20 w-[24rem] max-w-[calc(100vw-2rem)] overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 px-3.5 py-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-display app-text-main truncate text-sm font-bold">
                    {appStage === 'void'
                      ? 'White Void'
                      : worldEnvMode === 'custom_world'
                        ? telemetry.customWorldName || 'Custom World'
                        : activeLocation.name}
                  </span>
                  <span className="font-mono-tabular shrink-0 text-[11px] font-bold text-orange-500">
                    {activeCharMeta.name}
                  </span>
                </div>
                <div className="font-mono-tabular app-text-muted mt-0.5 flex items-center gap-2 text-[11px] font-medium">
                  <span>
                    {(activeCharacter === 'human' && telemetry.inVehicle) ||
                    activeCharacter === 'plane'
                      ? `${Math.round(telemetry.speed * 3.6)} km/h`
                      : `${telemetry.speed.toFixed(1)} m/s`}
                  </span>
                  {appStage === 'world' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {telemetry.npcCount ?? 18} NPCs
                        {(telemetry.npcKnockouts ?? 0) > 0 ? ` (${telemetry.npcKnockouts} KO)` : ''}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="text-sky-500">{puddleStateLabel}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setControlsOpen((open) => !open)}
                className="btn-glass-orange inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{controlsOpen ? 'Hide' : 'Controls'}</span>
                {controlsOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            <div className="hud-squish-grid" data-collapsed={!controlsOpen}>
              <div className="hud-squish-inner">
                <div className="space-y-2.5 border-t border-[var(--app-divider)] px-3.5 pb-3 pt-2.5">
                {/* Decoupled Camera Angle */}
                <div>
                  <div className="app-text-muted mb-1 flex items-center justify-between text-xs font-semibold">
                    <span className="inline-flex items-center gap-1">
                      <Eye className="h-3.5 w-3.5 text-sky-500" />
                      Camera Angle
                    </span>
                    <span className="font-mono-tabular text-[11px] text-sky-500">
                      {cameraAngle === 'overhead' ? 'Top-Down' : '3D Chase'}
                    </span>
                  </div>
                  <div className="app-subpanel grid grid-cols-2 gap-1.5 rounded-xl border p-1">
                    <button
                      type="button"
                      onClick={() => setCameraAngle('chase')}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold ${
                        cameraAngle === 'chase'
                          ? 'btn-glass-orange-active'
                          : 'btn-glass-orange-soft'
                      }`}
                    >
                      <Compass className="h-3.5 w-3.5" />
                      Chase 3D
                    </button>
                    <button
                      type="button"
                      onClick={() => setCameraAngle('overhead')}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold ${
                        cameraAngle === 'overhead'
                          ? 'btn-glass-orange-active'
                          : 'btn-glass-orange-soft'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Overhead
                    </button>
                  </div>
                </div>

                {/* 1:1 Puddle Scale Camera Zoom */}
                <div>
                  <div className="app-text-muted mb-1 flex items-center justify-between text-xs font-semibold">
                    <span className="inline-flex items-center gap-1">
                      <ZoomIn className="h-3.5 w-3.5 text-sky-500" />
                      Camera Zoom (1:1 Scale)
                    </span>
                    <span className="font-mono-tabular app-text-main">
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
                    className="h-1.5 w-full cursor-pointer accent-orange-500"
                  />
                  <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleZoomSelect(1.5)}
                      className={`rounded-md px-2 py-1 text-[11px] font-bold ${
                        zoomDistance < 2.6
                          ? 'btn-glass-orange-active'
                          : 'btn-glass-orange-soft'
                      }`}
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => handleZoomSelect(3.6)}
                      className={`rounded-md px-2 py-1 text-[11px] font-bold ${
                        zoomDistance >= 2.6 && zoomDistance <= 10
                          ? 'btn-glass-orange-active'
                          : 'btn-glass-orange-soft'
                      }`}
                    >
                      Mid
                    </button>
                    <button
                      type="button"
                      onClick={() => handleZoomSelect(18.0)}
                      className={`rounded-md px-2 py-1 text-[11px] font-bold ${
                        zoomDistance > 10
                          ? 'btn-glass-orange-active'
                          : 'btn-glass-orange-soft'
                      }`}
                    >
                      Far
                    </button>
                  </div>
                </div>

                {/* Dynamic Day / Night Cycle Lighting Controls */}
                {appStage === 'world' && (
                  <div>
                    <div className="app-text-muted mb-1 flex items-center justify-between text-xs font-semibold">
                      <span className="inline-flex items-center gap-1">
                        <Sun className="h-3.5 w-3.5 text-amber-500" />
                        Time of Day
                      </span>
                      <span className="font-mono-tabular app-text-main">
                        {(() => {
                          const hRaw = telemetry.dayNightHours ?? timeOfDayHours;
                          const h = Math.floor(((hRaw % 24) + 24) % 24);
                          const m = Math.floor((hRaw - Math.floor(hRaw)) * 60);
                          return `${String(h).padStart(2, '0')}:${String(Math.max(0, m)).padStart(2, '0')}`;
                        })()}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={23.9}
                      step={0.1}
                      value={autoDayNight ? (telemetry.dayNightHours ?? timeOfDayHours) : timeOfDayHours}
                      onChange={(e) => {
                        setAutoDayNight(false);
                        setTimeOfDayHours(Number(e.target.value));
                      }}
                      aria-label="Time of day"
                      className="h-1.5 w-full cursor-pointer accent-orange-500"
                    />
                    <div className="mt-1.5 grid grid-cols-5 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAutoDayNight(false);
                          setTimeOfDayHours(6.25);
                        }}
                        className="btn-glass-orange-soft inline-flex items-center justify-center gap-0.5 rounded-md px-1 py-1 text-[10px] font-bold"
                      >
                        <Sunrise className="h-3 w-3" />
                        Dawn
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAutoDayNight(false);
                          setTimeOfDayHours(13.5);
                        }}
                        className="btn-glass-orange-soft inline-flex items-center justify-center gap-0.5 rounded-md px-1 py-1 text-[10px] font-bold"
                      >
                        <Sun className="h-3 w-3" />
                        Day
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAutoDayNight(false);
                          setTimeOfDayHours(18.25);
                        }}
                        className="btn-glass-orange-soft inline-flex items-center justify-center gap-0.5 rounded-md px-1 py-1 text-[10px] font-bold"
                      >
                        <Sunset className="h-3 w-3" />
                        Dusk
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAutoDayNight(false);
                          setTimeOfDayHours(22.5);
                        }}
                        className="btn-glass-orange-soft inline-flex items-center justify-center gap-0.5 rounded-md px-1 py-1 text-[10px] font-bold"
                      >
                        <Moon className="h-3 w-3" />
                        Night
                      </button>
                      <button
                        type="button"
                        onClick={() => setAutoDayNight((v) => !v)}
                        className={`rounded-md px-1 py-1 text-[10px] font-bold ${
                          autoDayNight
                            ? 'btn-glass-orange-active'
                            : 'btn-glass-orange-soft'
                        }`}
                      >
                        Auto
                      </button>
                    </div>
                  </div>
                )}

                {/* Character Ring Switcher Shortcut */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setCharacterMenuOpen(true)}
                    className="btn-glass-orange inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                  >
                    <Users className="h-3.5 w-3.5" />
                    Switch Character Ring (Tab)
                  </button>
                </div>

                {/* Water / Ice / Cloud Fluid Controls */}
                {isFluidCharacter && (
                  <>
                    <div>
                      <div className="app-text-muted mb-1 flex items-center justify-between text-xs font-semibold">
                        <span>Matter Formation</span>
                        <span className="font-mono-tabular text-sky-500">Keys 1 · 2 · 3</span>
                      </div>
                      <div className="app-subpanel grid grid-cols-3 gap-1.5 rounded-xl border p-1">
                        <button
                          type="button"
                          onClick={() => handlePhaseChange('water', 'Manual Shift')}
                          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-bold ${
                            activePhase === 'water'
                              ? 'btn-glass-orange-active'
                              : 'btn-glass-orange-soft'
                          }`}
                        >
                          <Droplets className="h-3.5 w-3.5" />
                          Water
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePhaseChange('ice', 'Manual Shift')}
                          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-bold ${
                            activePhase === 'ice'
                              ? 'btn-glass-orange-active'
                              : 'btn-glass-orange-soft'
                          }`}
                        >
                          <Snowflake className="h-3.5 w-3.5" />
                          Ice Block
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePhaseChange('cloud', 'Manual Shift')}
                          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-bold ${
                            activePhase === 'cloud'
                              ? 'btn-glass-orange-active'
                              : 'btn-glass-orange-soft'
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
                          className="btn-glass-orange inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-bold"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Hold: Compress (10s)
                        </button>
                      )}

                      {activePhase === 'ice' && (
                        <button
                          type="button"
                          onClick={() => commandRef.current?.pulseBoost()}
                          className="btn-glass-orange inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-bold"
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
                            className="btn-glass-orange inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-bold"
                          >
                            <CloudRain className="h-3.5 w-3.5" />
                            Rain to Water
                          </button>
                          <button
                            type="button"
                            onClick={() => commandRef.current?.triggerLightning()}
                            className="btn-glass-orange inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-bold"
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
                          className="btn-glass-orange-soft inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-bold"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Place Station
                        </button>
                      )}
                    </div>

                    {activePhase === 'cloud' && (
                      <button
                        type="button"
                        onClick={handlePlaceStationAtPlayer}
                        className="btn-glass-orange-soft inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Place Ground Station Here
                      </button>
                    )}
                  </>
                )}

                {/* Street Runner (Articulated Human + Realistic Drivable Cars) Controls */}
                {activeCharacter === 'human' && (
                  <div className="space-y-2">
                    <div className="app-subpanel rounded-lg border px-2.5 py-2">
                      <div className="mb-1 flex items-center justify-between text-[11px]">
                        <span className="app-text-muted font-semibold">
                          Stamina
                          {telemetry.humanExhausted ? ' · Recovering' : ''}
                        </span>
                        <span className="font-mono-tabular app-text-main font-bold">
                          {Math.round(telemetry.humanStamina ?? 100)}%
                          {Math.abs(telemetry.humanSlopeDeg ?? 0) >= 6
                            ? ` · Slope ${Math.round(telemetry.humanSlopeDeg ?? 0)}°`
                            : ''}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-sky-200">
                        <div
                          className={`h-full transition-[width] duration-75 ${
                            telemetry.humanExhausted
                              ? 'bg-rose-500'
                              : (telemetry.humanStamina ?? 100) < 30
                                ? 'bg-orange-500'
                                : 'bg-emerald-500'
                          }`}
                          style={{
                            width: `${Math.max(0, Math.min(100, telemetry.humanStamina ?? 100))}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => commandRef.current?.toggleVehicle()}
                        className="btn-glass-orange inline-flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-bold"
                      >
                        <Car className="h-3.5 w-3.5" />
                        {telemetry.inVehicle
                          ? 'Exit (F)'
                          : telemetry.nearVehicle
                            ? 'Drive (F)'
                            : 'Car (F)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.humanPunch()}
                        className="btn-glass-orange inline-flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-bold"
                      >
                        Punch (G)
                      </button>
                      <button
                        type="button"
                        onPointerDown={() => commandRef.current?.setHoldAction(true)}
                        onPointerUp={() => commandRef.current?.setHoldAction(false)}
                        onPointerCancel={() => commandRef.current?.setHoldAction(false)}
                        onPointerLeave={() => commandRef.current?.setHoldAction(false)}
                        className="btn-glass-orange-soft inline-flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-bold"
                      >
                        {telemetry.inVehicle ? 'Turbo' : 'Sprint'}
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
                      className="btn-glass-orange inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      Hold: Wind-Up Peel-Out (Shift)
                    </button>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => commandRef.current?.cartoonBoingJump()}
                        className="btn-glass-orange-soft inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold"
                      >
                        Boing Jump (Space)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.cartoonMalletSlam()}
                        className="btn-glass-orange inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold"
                      >
                        Mallet Slam (F)
                      </button>
                    </div>
                  </div>
                )}

                {/* Infinite Platformer Hero Controls */}
                {activeCharacter === 'platformer' && (
                  <div className="space-y-1.5">
                    <div className="app-text-muted flex items-center justify-between text-xs font-semibold">
                      <span>Infinite Terrain Course</span>
                      <span className="font-mono-tabular text-orange-500">
                        Pads {telemetry.platformStreak ?? 0} · {telemetry.platformCoins ?? 0} Coins
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => commandRef.current?.generatePlatformLevel()}
                      className="btn-glass-orange inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold"
                    >
                      <Gamepad2 className="h-3.5 w-3.5" />
                      Reset Infinite Course (G)
                    </button>
                  </div>
                )}

                {/* Captain & Pikmin Squad Controls */}
                {activeCharacter === 'pikmin' && (
                  <div className="space-y-1.5">
                    <div className="app-text-muted flex items-center justify-between text-xs font-semibold">
                      <span>Squad {telemetry.pikminCount ?? 15} · Carrying {telemetry.pikminCarried ?? 0}</span>
                      <span className="font-mono-tabular text-orange-500">
                        Ship Parts {telemetry.shipPartsCollected ?? 0}/{telemetry.totalShipParts ?? 3}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => commandRef.current?.throwPikmin()}
                        className="btn-glass-orange inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-bold"
                      >
                        <Sprout className="h-3.5 w-3.5" />
                        Throw (Space)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.whistlePikmin()}
                        className="btn-glass-orange-soft inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-bold"
                      >
                        Whistle (E)
                      </button>
                    </div>
                  </div>
                )}

                {/* Peppino (Pizza Tower Movement) Controls */}
                {activeCharacter === 'pizza' && (
                  <div className="space-y-1.5">
                    <div className="app-text-muted flex items-center justify-between text-xs font-semibold">
                      <span>Mach Speed Tier</span>
                      <span className="font-mono-tabular text-orange-500">
                        {telemetry.pizzaWallClimbing
                          ? 'WALL CLIMBING!'
                          : telemetry.pizzaDrifting
                            ? 'MACH DRIFT!'
                            : `Mach ${telemetry.pizzaMachTier ?? 0} / 4`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onPointerDown={() => commandRef.current?.setHoldAction(true)}
                      onPointerUp={() => commandRef.current?.setHoldAction(false)}
                      onPointerCancel={() => commandRef.current?.setHoldAction(false)}
                      onPointerLeave={() => commandRef.current?.setHoldAction(false)}
                      className="btn-glass-orange inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold"
                    >
                      <Flame className="h-3.5 w-3.5" />
                      Hold: Mach Run &amp; Wall Climb (Shift)
                    </button>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => commandRef.current?.pizzaGrabDash()}
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Grab Dash (G)
                      </button>
                      <button
                        type="button"
                        onPointerDown={() => commandRef.current?.pizzaSetSuperJumpHold(true)}
                        onPointerUp={() => commandRef.current?.pizzaSetSuperJumpHold(false)}
                        onPointerCancel={() => commandRef.current?.pizzaSetSuperJumpHold(false)}
                        onPointerLeave={() => commandRef.current?.pizzaSetSuperJumpHold(false)}
                        className="btn-glass-orange-soft rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Super Jump (C)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.pizzaUppercut()}
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Uppercut (R)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.pizzaJumpWallKick()}
                        className="btn-glass-orange-soft rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Jump / Kick
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.pizzaBodySlam()}
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Body Slam (F)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.pizzaTaunt()}
                        className="btn-glass-orange-soft rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Taunt (E)
                      </button>
                    </div>
                  </div>
                )}

                {/* Mario Odyssey (Triple Jump, Ground Pound, Dive, Cappy Capture) Controls */}
                {activeCharacter === 'mario' && (
                  <div className="space-y-1.5">
                    <div className="app-text-muted flex items-center justify-between text-xs font-semibold">
                      <span>Odyssey Moves &amp; Cappy Capture</span>
                      <span className="font-mono-tabular text-orange-500">
                        {telemetry.marioCapturedNpc
                          ? 'POSSESSING NPC!'
                          : `Jump ${(telemetry.marioJumpCombo ?? 0) || 1}/3 · ${telemetry.npcKnockouts ?? 0} KO`}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onPointerDown={() => commandRef.current?.marioThrowCappy(true)}
                        onPointerUp={() => commandRef.current?.marioReleaseCappy()}
                        onPointerCancel={() => commandRef.current?.marioReleaseCappy()}
                        onPointerLeave={() => commandRef.current?.marioReleaseCappy()}
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Cappy (E/Clk)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.marioJump()}
                        className="btn-glass-orange-soft rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Jump (Space)
                      </button>
                      <button
                        type="button"
                        onPointerDown={() => commandRef.current?.marioSetCrouch(true)}
                        onPointerUp={() => commandRef.current?.marioSetCrouch(false)}
                        onPointerCancel={() => commandRef.current?.marioSetCrouch(false)}
                        onPointerLeave={() => commandRef.current?.marioSetCrouch(false)}
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Crouch / GP (C)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.marioDive()}
                        className="btn-glass-orange-soft rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Dive / Roll (G)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.marioSpinThrow()}
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Spin Throw (R)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.marioUncapture()}
                        disabled={!telemetry.marioCapturedNpc}
                        className={`rounded-lg px-2 py-1.5 text-[11px] font-bold ${
                          telemetry.marioCapturedNpc
                            ? 'btn-glass-orange-active'
                            : 'btn-glass-orange-soft opacity-50'
                        }`}
                      >
                        Exit NPC (Q)
                      </button>
                    </div>
                  </div>
                )}

                {/* Sir Hop (Castle Crashers Tile-Scramble Knight) Controls */}
                {activeCharacter === 'knight' && (
                  <div className="space-y-2">
                    <div className="app-text-muted flex items-center justify-between text-xs font-semibold">
                      <span>Scrambled Tile Pattern</span>
                      <span className="font-mono-tabular text-orange-500">
                        Tiles {telemetry.knightTilesHopped ?? 0} · Combo x{telemetry.knightCombo ?? 0} · {telemetry.knightCoins ?? 0} Coins
                      </span>
                    </div>
                    <div className="app-subpanel grid grid-cols-3 gap-1.5 rounded-xl border p-1.5">
                      <div />
                      <button
                        type="button"
                        onClick={() =>
                          commandRef.current?.knightKeyPress(
                            (telemetry.knightCompass?.upKey ?? 'W') as 'W' | 'A' | 'S' | 'D',
                          )
                        }
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-center text-xs font-bold"
                      >
                        ↑ {telemetry.knightCompass?.upKey ?? 'W'}
                      </button>
                      <div />
                      <button
                        type="button"
                        onClick={() =>
                          commandRef.current?.knightKeyPress(
                            (telemetry.knightCompass?.leftKey ?? 'A') as 'W' | 'A' | 'S' | 'D',
                          )
                        }
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-center text-xs font-bold"
                      >
                        ← {telemetry.knightCompass?.leftKey ?? 'A'}
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.knightShieldBash()}
                        title="Shield Bash (Space)"
                        className="btn-glass-orange-active inline-flex items-center justify-center rounded-lg px-2 py-1.5 text-xs font-bold"
                      >
                        <Shield className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commandRef.current?.knightKeyPress(
                            (telemetry.knightCompass?.rightKey ?? 'D') as 'W' | 'A' | 'S' | 'D',
                          )
                        }
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-center text-xs font-bold"
                      >
                        {telemetry.knightCompass?.rightKey ?? 'D'} →
                      </button>
                      <div />
                      <button
                        type="button"
                        onClick={() =>
                          commandRef.current?.knightKeyPress(
                            (telemetry.knightCompass?.downKey ?? 'S') as 'W' | 'A' | 'S' | 'D',
                          )
                        }
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-center text-xs font-bold"
                      >
                        ↓ {telemetry.knightCompass?.downKey ?? 'S'}
                      </button>
                      <div />
                    </div>
                    <button
                      type="button"
                      onClick={() => commandRef.current?.knightShieldBash()}
                      className="btn-glass-orange inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold"
                    >
                      <Shield className="h-3.5 w-3.5" />
                      Shield Bash Barbarians (Space / F)
                    </button>
                  </div>
                )}

                {/* Sky Ace Aerodynamic Airplane Controls */}
                {activeCharacter === 'plane' && (
                  <div className="space-y-2">
                    <div className="app-subpanel space-y-1.5 rounded-lg border px-2.5 py-2">
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className="app-text-muted">Throttle &amp; Flight Instruments</span>
                        <span className="font-mono-tabular text-orange-500">
                          {Math.round((telemetry.planeThrottle ?? 0.25) * 100)}% THR · {Math.round(telemetry.planeAltitudeAgl ?? 0)}m AGL
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-sky-200">
                        <div
                          className={`h-full transition-[width] duration-75 ${
                            telemetry.planeStalling ? 'bg-rose-500' : 'bg-orange-500'
                          }`}
                          style={{
                            width: `${Math.round(Math.min(100, (telemetry.planeThrottle ?? 0) * 100))}%`,
                          }}
                        />
                      </div>
                      <div className="font-mono-tabular app-text-muted flex items-center justify-between text-[10px]">
                        <span>Pitch {telemetry.planePitchDeg ?? 0}° · Bank {telemetry.planeRollDeg ?? 0}°</span>
                        <span>{telemetry.planeGrounded ? 'ON GEAR' : 'GEAR UP'}</span>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => commandRef.current?.planeSetThrottle(1)}
                        className="btn-glass-orange rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Full Thrust
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.planeBarrelRoll()}
                        className="btn-glass-orange-soft inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        <Plane className="h-3 w-3" />
                        Roll (G/E)
                      </button>
                      <button
                        type="button"
                        onClick={() => commandRef.current?.planeResetFlight()}
                        className="btn-glass-orange-soft rounded-lg px-2 py-1.5 text-[11px] font-bold"
                      >
                        Level Wings
                      </button>
                    </div>
                  </div>
                )}

                {/* Custom 3D Model (.glb/.gltf/.obj/.fbx/.dae/.stl/.ply/.zip) Controls */}
                {activeCharacter === 'mystery' && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => modelInputRef.current?.click()}
                      className="btn-glass-orange inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {telemetry.customModelName
                        ? `Replace Model (${telemetry.customModelName})`
                        : 'Load 3D Model (.glb/.gltf/.obj/.fbx/.dae/.zip)'}
                    </button>

                    {telemetry.customModelName && (
                      <div className="app-subpanel space-y-1.5 rounded-lg border p-2">
                        <div className="app-text-muted flex items-center justify-between text-[11px] font-semibold">
                          <span>Model Scale</span>
                          <span className="font-mono-tabular app-text-main">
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
                          className="h-1.5 w-full cursor-pointer accent-orange-500"
                        />
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => commandRef.current?.rotateCustomModel90()}
                            className="btn-glass-orange-soft inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold"
                          >
                            <RotateCw className="h-3 w-3" />
                            Rotate 90°
                          </button>
                          <button
                            type="button"
                            onClick={() => commandRef.current?.clearCustomModel()}
                            className="btn-glass-orange inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold"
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
                    className="btn-glass-orange inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold"
                  >
                    <Route className="h-3.5 w-3.5" />
                    Find Nearest Road
                  </button>
                )}

                <div className="app-text-muted text-[11px] font-medium leading-snug">
                  {activeCharMeta.controlsHint}
                </div>
              </div>
              </div>
            </div>
          </section>
        )}

        {/* Bottom-Right Global Google Maps Explorer Minimap */}
        {MAPS_API_KEY &&
          appStage === 'world' &&
          worldEnvMode === 'city' &&
          viewMode !== 'genie_live' && (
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

        {/* Online Players HUD Panel */}
        {isOnlineConnected && appStage === 'world' && viewMode !== 'genie_live' && (
          <div className="pointer-events-auto absolute right-4 top-20 z-20 w-72 tomodachi-box p-3 shadow-xl space-y-2">
            <div className="flex items-center justify-between border-b border-[var(--app-divider)] pb-2">
              <span className="font-display text-xs font-extrabold app-text-main flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-orange-500" />
                Online Room: {onlineRoomCode}
              </span>
              <button
                type="button"
                onClick={() => {
                  multiplayerManager.disconnect();
                  setIsOnlineConnected(false);
                }}
                className="text-[10px] font-bold text-red-500 hover:underline"
              >
                Disconnect
              </button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              <div className="flex items-center justify-between text-xs bg-orange-500/10 px-2 py-1 rounded-lg">
                <span className="font-bold app-text-main">
                  {onlineUsername} (You)
                </span>
                <span className="text-[10px] font-mono text-orange-600 font-bold">
                  {activeCharacter}
                </span>
              </div>
              {onlinePlayers.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between text-xs bg-[var(--app-card-bg)] px-2 py-1 rounded-lg gap-2 border border-[var(--app-divider)]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold app-text-main truncate">
                      {p.name}
                    </div>
                    <div className="text-[10px] app-text-muted font-mono">
                      {p.character} · {Math.round(p.x)}, {Math.round(p.z)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      commandRef.current?.moveToPosition(p.x, p.z, `Teleported to ${p.name}`);
                    }}
                    className="btn-glass-orange px-2.5 py-1 text-[10px] font-bold whitespace-nowrap"
                  >
                    Teleport
                  </button>
                </div>
              ))}
              {onlinePlayers.length === 0 && (
                <div className="text-[11px] app-text-muted text-center py-2 font-medium">
                  Waiting for other players to join room...
                </div>
              )}
            </div>
          </div>
        )}

        {/* Online Join Modal */}
        {onlineModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="tomodachi-box w-full max-w-md p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-extrabold app-text-main flex items-center gap-2">
                  <Users className="h-5 w-5 text-orange-500" />
                  Join Online Multiplayer Room
                </h3>
                <button
                  type="button"
                  onClick={() => setOnlineModalOpen(false)}
                  className="app-text-muted hover:app-text-main text-sm font-bold"
                >
                  ✕
                </button>
              </div>
              <p className="text-xs app-text-muted">
                Connect with up to 10 players using Neonflume signaling. Enter your username and room code below:
              </p>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold app-text-main mb-1">
                    Your Username
                  </label>
                  <input
                    type="text"
                    value={onlineUsername}
                    onChange={(e) => setOnlineUsername(e.target.value)}
                    maxLength={20}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--app-divider)] bg-[var(--app-card-bg)] text-sm app-text-main font-medium focus:outline-none focus:ring-2 focus:ring-orange-500"
                    placeholder="Explorer"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold app-text-main mb-1">
                    Room Code
                  </label>
                  <input
                    type="text"
                    value={onlineRoomCode}
                    onChange={(e) => setOnlineRoomCode(e.target.value)}
                    maxLength={30}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--app-divider)] bg-[var(--app-card-bg)] text-sm app-text-main font-medium focus:outline-none focus:ring-2 focus:ring-orange-500"
                    placeholder="map-room-1"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOnlineModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold app-text-muted hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.unlock();
                    try {
                      localStorage.setItem('map_explorer_username', onlineUsername);
                    } catch {}
                    multiplayerManager.connect(onlineRoomCode, onlineUsername, activeCharacter);
                    setIsOnlineConnected(true);
                    setOnlineModalOpen(false);
                    setWorldEnvMode('city');
                    setViewMode('fluid_3d');
                    setCameraAngle('chase');
                    setAppStage('world');
                    window.setTimeout(() => commandRef.current?.resetToWell(), 20);
                  }}
                  className="btn-glass-orange px-5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Globe className="h-4 w-4" />
                  Connect & Join World ({onlinePlayers.length + 1}/10)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 360-Degree Radial Ring Character Select Modal */}
        <CharacterRingModal
          isOpen={characterMenuOpen}
          activeCharacter={activeCharacter}
          themeMode={themeMode}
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
