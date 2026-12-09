export type HydroPhase = 'water' | 'ice' | 'cloud';

export type PlayableCharacterId =
  | 'human'
  | 'mario'
  | 'water'
  | 'cartoon'
  | 'platformer'
  | 'pikmin'
  | 'pizza'
  | 'knight'
  | 'plane'
  | 'mystery';

export type AppStageMode = 'title' | 'void' | 'world';
export type WorldEnvironmentMode = 'city' | 'custom_world';

export interface CharacterRingItem {
  id: PlayableCharacterId;
  name: string;
  subtitle: string;
  accentHex: string;
  controlsHint: string;
  specialFeature: string;
}

export const CHARACTER_RING_ITEMS: CharacterRingItem[] = [
  {
    id: 'human',
    name: 'Street Runner',
    subtitle: 'Fists · Stamina · Cars',
    accentHex: '#f59e0b',
    controlsHint: 'WASD move · Shift sprint · G / Click punch NPCs · Steep hills scramble/climb · F car',
    specialFeature:
      'Realistic stamina runner with melee punches that knock out NPCs, steep slope all-4s climbing & drivable 3D cars',
  },
  {
    id: 'mario',
    name: 'Mario',
    subtitle: 'Odyssey + Capture',
    accentHex: '#ef4444',
    controlsHint: 'Space Triple Jump/Wall Kick · C Crouch/Pound · G Dive · E/Click Cappy Capture · R Spin · Q Uncapture',
    specialFeature:
      'Full Super Mario Odyssey moveset: Triple Jump, Long Jump, Backflip, Dive, Ground Pound Jump, Cap Bounce & NPC Capture',
  },
  {
    id: 'water',
    name: 'Eddy',
    subtitle: 'Water · Ice · Cloud',
    accentHex: '#22d3ee',
    controlsHint: '1 Water · 2 Ice Block · 3 Storm Cloud · WASD move · Hold Left-Click compress/rain',
    specialFeature:
      'Shapeshift freely between cohesive SPH liquid water, a slippery solid ice block, and a rain/lightning storm cloud',
  },
  {
    id: 'cartoon',
    name: 'Toon Dash',
    subtitle: '2D Cel Cartoon',
    accentHex: '#fb7185',
    controlsHint: 'WASD move · Hold Shift wind-up peel-out · Run off cliffs · Space boing · F mallet slam NPCs',
    specialFeature:
      'Hand-inked cel-shaded toon with figure-8 wheel peel-out, cliff-edge air run, mallet smash against NPCs & squash-stretch',
  },
  {
    id: 'platformer',
    name: 'Nova',
    subtitle: 'Infinite Platformer',
    accentHex: '#a855f7',
    controlsHint: 'WASD run · Space double-jump · Shift air dash · G reset infinite course',
    specialFeature: 'Animated acrobatic runner generating endless terrain-hugging 3D platforms, bounce pads & coins forever',
  },
  {
    id: 'pikmin',
    name: 'Capt. Olimar',
    subtitle: 'Pikmin Squad',
    accentHex: '#84cc16',
    controlsHint: 'WASD lead · Left-Click/Space throw Pikmin at pellets, bugs & NPCs · E whistle rally',
    specialFeature: 'Command Red/Yellow/Blue sprouts to hurt NPCs & bugs, haul Pellets to flying Onions & recover Ship Parts',
  },
  {
    id: 'pizza',
    name: 'Peppino',
    subtitle: 'Mach Run & Climb',
    accentHex: '#f97316',
    controlsHint: 'Shift Mach 1-4 · G Grab/Throw NPC · Hold C Super Jump/Slide · R Uppercut · F Air Dive/Body Slam · E Taunt',
    specialFeature: 'Authentic Pizza Tower Mach 1-4 run, segmented whirl legs, turnaround drift, wall climb, dive, grab & super jump',
  },
  {
    id: 'knight',
    name: 'Sir Hop',
    subtitle: 'Tile Scramble (CC)',
    accentHex: '#dc2626',
    controlsHint: 'Press the random W/A/S/D or Arrow key shown on each tile to hop there · Space shield bash',
    specialFeature:
      'Castle Crashers–style tile hopper where each neighbor tile assigns a randomized WASD/Arrow key per step while dodging Barbarians',
  },
  {
    id: 'plane',
    name: 'Sky Ace',
    subtitle: 'Aerodynamic Flight',
    accentHex: '#0ea5e9',
    controlsHint: 'W/S Throttle · A/D Bank & Turn · Space Pull Up/Takeoff · C/F Nose Down · Shift Afterburner · G Barrel Roll',
    specialFeature:
      'Real 3D aerodynamic prop plane with runway taxi, rotation takeoff, banked turns, lift/stall physics, retracting gear & barrel rolls',
  },
  {
    id: 'mystery',
    name: 'Holo Bot',
    subtitle: 'Custom 3D Model',
    accentHex: '#38bdf8',
    controlsHint: 'WASD move · Shift sprint · Space jump/boost · Drag & drop .glb/.gltf/.obj/.fbx/.dae/.stl/.ply/.zip',
    specialFeature: 'Upload or drop .glb, .gltf, .obj+.mtl, .fbx, .dae, .stl, .ply or .zip models with textures & shaders',
  },
];

export type WorldNodeType = 'well' | 'phase_station';

export type WorldViewMode = 'fluid_3d' | 'road_2d' | 'maps_3d' | 'genie_live';

export type CameraAngleMode = 'chase' | 'overhead';

export interface WorldLocation {
  id: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  altitude: number;
  zoom: number;
  description: string;
}

export interface WorldNode {
  id: string;
  type: WorldNodeType;
  label: string;
  x: number; // local meters East (+) / West (-) from location origin
  z: number; // local meters South (+) / North (-) from location origin
  lat: number;
  lng: number;
  isStartingWell?: boolean;
}

export const CAMERA_ZOOM_MIN = 1.4; // close-up 1:1 puddle macro view
export const CAMERA_ZOOM_MAX = 36.0; // overhead tactical view

export interface TileScrambleCompass {
  upKey: 'W' | 'A' | 'S' | 'D';
  downKey: 'W' | 'A' | 'S' | 'D';
  leftKey: 'W' | 'A' | 'S' | 'D';
  rightKey: 'W' | 'A' | 'S' | 'D';
}

export interface PlayerTelemetry {
  x: number;
  y: number;
  z: number;
  lat: number;
  lng: number;
  speed: number;
  altitude: number;
  temperatureC: number;
  hydration: number;
  headingDeg: number;
  spreadMeters: number;
  chargeProgress: number; // 0..1 for water compression charge or cloud rain condensation
  phase: HydroPhase;
  characterId: PlayableCharacterId;
  activeStation: WorldNode | null;
  // Mode-specific telemetry fields
  inVehicle?: boolean;
  nearVehicle?: boolean;
  vehicleName?: string;
  isSprinting?: boolean;
  humanStamina?: number;
  humanExhausted?: boolean;
  humanSlopeDeg?: number;
  humanPosture?: string;
  cartoonState?: string;
  npcCount?: number;
  npcKnockouts?: number;
  pikminCount?: number;
  pikminCarried?: number;
  shipPartsCollected?: number;
  totalShipParts?: number;
  platformCoins?: number;
  platformTotalCoins?: number;
  platformStreak?: number;
  platformLevelActive?: boolean;
  platformGoalReached?: boolean;
  pizzaMachTier?: number;
  pizzaWallClimbing?: boolean;
  pizzaDrifting?: boolean;
  knightTilesHopped?: number;
  knightCombo?: number;
  knightCoins?: number;
  knightCompass?: TileScrambleCompass;
  marioJumpCombo?: number;
  marioCapturedNpc?: boolean;
  marioCappyOut?: boolean;
  planeAirspeed?: number;
  planeThrottle?: number;
  planeAltitudeAgl?: number;
  planePitchDeg?: number;
  planeRollDeg?: number;
  planeGrounded?: boolean;
  planeStalling?: boolean;
  dayNightHours?: number;
  customModelName?: string | null;
  customWorldName?: string | null;
}

export const RANDOM_CITY_SPAWNS: WorldLocation[] = [
  {
    id: 'tokyo-shibuya',
    name: 'Tokyo Shibuya Crossing',
    region: 'Tokyo, Japan',
    lat: 35.6595,
    lng: 139.7004,
    altitude: 32,
    zoom: 19,
    description: 'Bustling Tokyo downtown avenues, high-rises, and crosswalk plazas.',
  },
  {
    id: 'nyc-midtown',
    name: 'Manhattan Bryant Square',
    region: 'New York, USA',
    lat: 40.7536,
    lng: -73.9832,
    altitude: 22,
    zoom: 19,
    description: 'Midtown street grid with avenues, towers, trees, and city traffic.',
  },
  {
    id: 'sanfran-market',
    name: 'San Francisco Market St',
    region: 'California, USA',
    lat: 37.7897,
    lng: -122.4014,
    altitude: 18,
    zoom: 19,
    description: 'Hilly downtown blocks bordered by coastal peaks and parks.',
  },
  {
    id: 'london-soho',
    name: 'London Piccadilly & Soho',
    region: 'London, UK',
    lat: 51.5101,
    lng: -0.1342,
    altitude: 24,
    zoom: 19,
    description: 'Historic curving streets, courtyard trees, and central squares.',
  },
  {
    id: 'paris-opera',
    name: 'Paris Opera Boulevards',
    region: 'Paris, France',
    lat: 48.8707,
    lng: 2.3322,
    altitude: 35,
    zoom: 19,
    description: 'Grand radial boulevards lined with trees and classic blocks.',
  },
  {
    id: 'toronto-bay',
    name: 'Toronto Downtown Bay St',
    region: 'Ontario, Canada',
    lat: 43.6487,
    lng: -79.3817,
    altitude: 86,
    zoom: 19,
    description: 'Financial district streets, lakeside avenues, and city parks.',
  },
];

export function pickRandomCityLocation(excludeId?: string): WorldLocation {
  const pool = excludeId
    ? RANDOM_CITY_SPAWNS.filter((c) => c.id !== excludeId)
    : RANDOM_CITY_SPAWNS;
  const list = pool.length > 0 ? pool : RANDOM_CITY_SPAWNS;
  return list[Math.floor(Math.random() * list.length)];
}

export const PRESET_LOCATIONS: WorldLocation[] = [
  ...RANDOM_CITY_SPAWNS.slice(0, 4),
  {
    id: 'yosemite',
    name: 'Yosemite Falls Basin',
    region: 'California, USA',
    lat: 37.7459,
    lng: -119.5936,
    altitude: 1210,
    zoom: 19,
    description: 'Granite cliffs, valley streams, and alpine thermal updrafts.',
  },
  {
    id: 'matterhorn',
    name: 'Matterhorn Ridge',
    region: 'Valais, Switzerland',
    lat: 45.9766,
    lng: 7.6585,
    altitude: 3400,
    zoom: 19,
    description: 'Sub-zero glacial ridges suited for solid ice gliding and cloud drift.',
  },
];

const METERS_PER_DEG_LAT = 111320;

export function getSatelliteTileMeters(lat: number, zoom = 19): number {
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const metersPerPixel = (156543.03392 * cosLat) / Math.pow(2, zoom);
  return 640 * metersPerPixel;
}

export function localToLatLng(
  originLat: number,
  originLng: number,
  xMeters: number,
  zMeters: number,
): { lat: number; lng: number } {
  const cosLat = Math.max(0.15, Math.cos((originLat * Math.PI) / 180));
  const dLat = -zMeters / METERS_PER_DEG_LAT;
  const dLng = xMeters / (METERS_PER_DEG_LAT * cosLat);
  return {
    lat: originLat + dLat,
    lng: originLng + dLng,
  };
}

export function latLngToLocal(
  originLat: number,
  originLng: number,
  lat: number,
  lng: number,
): { x: number; z: number } {
  const cosLat = Math.max(0.15, Math.cos((originLat * Math.PI) / 180));
  const z = -(lat - originLat) * METERS_PER_DEG_LAT;
  const x = (lng - originLng) * (METERS_PER_DEG_LAT * cosLat);
  return { x, z };
}

export function createInitialNodesForLocation(loc: WorldLocation): WorldNode[] {
  const specs: Array<{
    id: string;
    type: WorldNodeType;
    label: string;
    x: number;
    z: number;
    isStartingWell?: boolean;
  }> = [
    {
      id: `${loc.id}-well-origin`,
      type: 'well',
      label: 'Starting Aquifer Well',
      x: 0,
      z: 0,
      isStartingWell: true,
    },
    {
      id: `${loc.id}-station-north`,
      type: 'phase_station',
      label: 'Phase Station · North',
      x: -7.5,
      z: -8.5,
    },
    {
      id: `${loc.id}-station-east`,
      type: 'phase_station',
      label: 'Phase Station · East',
      x: 9.5,
      z: -4.0,
    },
    {
      id: `${loc.id}-station-south`,
      type: 'phase_station',
      label: 'Phase Station · South',
      x: 3.5,
      z: 10.5,
    },
  ];

  return specs.map((spec) => {
    const coords = localToLatLng(loc.lat, loc.lng, spec.x, spec.z);
    return {
      ...spec,
      lat: coords.lat,
      lng: coords.lng,
    };
  });
}

export const PHASE_META: Record<
  HydroPhase,
  {
    label: string;
    tempTargetC: number;
    accentHex: string;
    description: string;
  }
> = {
  water: {
    label: 'Liquid Water',
    tempTargetC: 14,
    accentHex: '#06b6d4',
    description: 'Cohesive metaball puddle. Hold Left-Click to compress until it explodes.',
  },
  ice: {
    label: 'Solid Ice Block',
    tempTargetC: -12,
    accentHex: '#7dd3fc',
    description: 'Single solid crystalline ice block that carves and slides with low friction.',
  },
  cloud: {
    label: 'Storm Cloud',
    tempTargetC: 102,
    accentHex: '#e2e8f0',
    description: 'Buoyant cloud. Hold Left-Click to rain into Water; Right-Click or Space for Lightning.',
  },
};
