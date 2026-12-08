import { useCallback, useEffect, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  type MapMouseEvent,
} from '@vis.gl/react-google-maps';
import type {
  HydroPhase,
  PlayerTelemetry,
  WorldLocation,
  WorldNode,
} from '../types/world';

interface GoogleMapsMinimapProps {
  location: WorldLocation;
  nodes: WorldNode[];
  telemetry: PlayerTelemetry;
  onSelectNode: (node: WorldNode) => void;
  onMoveToLatLng: (lat: number, lng: number) => void;
}

const NODE_PIN_STYLE: Record<
  WorldNode['type'],
  { bg: string; border: string; glyph: string }
> = {
  well: { bg: '#0891b2', border: '#a5f3fc', glyph: 'W' },
  phase_station: { bg: '#0284c7', border: '#bae6fd', glyph: 'S' },
};

const PLAYER_DOT_CLASS: Record<HydroPhase, string> = {
  water: 'bg-cyan-400 ring-cyan-200/80 shadow-cyan-400/60',
  ice: 'bg-sky-200 ring-white shadow-sky-200/60',
  cloud: 'bg-slate-100 ring-slate-300 shadow-white/50',
};

function MinimapCameraSync({
  lat,
  lng,
  followPlayer,
}: {
  lat: number;
  lng: number;
  followPlayer: boolean;
}) {
  const map = useMap('hydro-minimap');

  useEffect(() => {
    if (!map || !followPlayer) return;
    map.panTo({ lat, lng });
  }, [map, lat, lng, followPlayer]);

  return null;
}

export function GoogleMapsMinimap({
  location,
  nodes,
  telemetry,
  onSelectNode,
  onMoveToLatLng,
}: GoogleMapsMinimapProps) {
  const [mapTypeId, setMapTypeId] = useState<'satellite' | 'roadmap'>(
    'satellite',
  );
  const [followPlayer, setFollowPlayer] = useState(true);

  const handleMapClick = useCallback(
    (ev: MapMouseEvent) => {
      const latLng = ev.detail.latLng;
      if (!latLng) return;
      onMoveToLatLng(latLng.lat, latLng.lng);
      setFollowPlayer(true);
    },
    [onMoveToLatLng],
  );

  return (
    <div className="relative h-52 w-72 overflow-hidden rounded-xl border border-white/15 bg-[#091220] shadow-2xl">
      <GoogleMap
        id="hydro-minimap"
        mapId="DEMO_MAP_ID"
        defaultCenter={{ lat: location.lat, lng: location.lng }}
        defaultZoom={18}
        mapTypeId={mapTypeId}
        disableDefaultUI
        zoomControl
        gestureHandling="greedy"
        onDragstart={() => setFollowPlayer(false)}
        onClick={handleMapClick}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        <MinimapCameraSync
          lat={telemetry.lat}
          lng={telemetry.lng}
          followPlayer={followPlayer}
        />

        {nodes.map((node) => {
          const style = NODE_PIN_STYLE[node.type];
          return (
            <AdvancedMarker
              key={node.id}
              position={{ lat: node.lat, lng: node.lng }}
              title={node.label}
              onClick={() => onSelectNode(node)}
            >
              <Pin
                background={style.bg}
                borderColor={style.border}
                glyphColor="#ffffff"
                glyphText={style.glyph}
                scale={0.75}
              />
            </AdvancedMarker>
          );
        })}

        <AdvancedMarker
          position={{ lat: telemetry.lat, lng: telemetry.lng }}
          title="Active Hydro Entity"
        >
          <div
            className={`h-3.5 w-3.5 rounded-full ring-2 shadow-lg ${PLAYER_DOT_CLASS[telemetry.phase]}`}
          />
        </AdvancedMarker>
      </GoogleMap>

      <div className="pointer-events-auto absolute left-2 top-2 z-10 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() =>
            setMapTypeId((t) => (t === 'satellite' ? 'roadmap' : 'satellite'))
          }
          className="rounded-md border border-white/10 bg-[#091220]/90 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:text-cyan-300"
        >
          {mapTypeId === 'satellite' ? 'Satellite' : 'Map'}
        </button>
        <button
          type="button"
          onClick={() => setFollowPlayer((f) => !f)}
          className={`rounded-md border border-white/10 px-2 py-0.5 text-[11px] font-medium transition-colors ${
            followPlayer
              ? 'bg-cyan-500 text-slate-950'
              : 'bg-[#091220]/90 text-slate-200 hover:text-cyan-300'
          }`}
        >
          {followPlayer ? 'Following' : 'Free Pan'}
        </button>
      </div>

      <div className="pointer-events-none absolute right-2 top-2 z-10 rounded-md border border-white/10 bg-[#091220]/90 px-1.5 py-0.5 text-[10px] font-medium text-cyan-200">
        Click anywhere on Earth
      </div>
    </div>
  );
}
