import { useCallback, useEffect, useRef, useState } from 'react';
import { GoogleGenAI } from '@google/genai';
import {
  AlertCircle,
  Cloud,
  Droplets,
  Loader2,
  Play,
  Snowflake,
  Square,
  Waves,
} from 'lucide-react';
import {
  PHASE_META,
  type HydroPhase,
  type WorldLocation,
} from '../types/world';

interface GenieLiveWorldProps {
  location: WorldLocation;
  activePhase: HydroPhase;
  onPhaseChange: (phase: HydroPhase, sourceLabel?: string) => void;
}

type TrainedKey =
  | 'key_w'
  | 'key_a'
  | 'key_s'
  | 'key_d'
  | 'arrow_up'
  | 'arrow_down'
  | 'arrow_left'
  | 'arrow_right';

const KEY_CODE_MAP: Record<string, TrainedKey> = {
  KeyW: 'key_w',
  KeyA: 'key_a',
  KeyS: 'key_s',
  KeyD: 'key_d',
  ArrowUp: 'arrow_up',
  ArrowDown: 'arrow_down',
  ArrowLeft: 'arrow_left',
  ArrowRight: 'arrow_right',
};

async function fetchCompressedSatelliteSeedBase64(
  lat: number,
  lng: number,
  zoom: number,
): Promise<string | null> {
  try {
    const resp = await fetch(
      `/api/maps/satellite?lat=${lat}&lng=${lng}&zoom=${zoom}&maptype=satellite&format=genie`,
    );
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const imgBitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(imgBitmap, 0, 0, 640, 360);
    imgBitmap.close();

    // Compress under ~45 KB raw bytes for WebRTC DataChannel 64 KB cap
    for (const quality of [0.65, 0.5, 0.35, 0.25]) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const base64 = dataUrl.split(',')[1] ?? '';
      const approxBytes = (base64.length * 3) / 4;
      if (approxBytes < 44 * 1024) {
        return base64;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function GenieLiveWorld({
  location,
  activePhase,
  onPhaseChange,
}: GenieLiveWorldProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sessionRef = useRef<Awaited<
    ReturnType<GoogleGenAI['interactions']['connect']>
  > | null>(null);
  const cooldownUntilRef = useRef(0);
  const pressedKeysRef = useRef(new Set<TrainedKey>());

  const [status, setStatus] = useState<
    'idle' | 'connecting' | 'live' | 'ended' | 'error'
  >('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(120);

  const stopSession = useCallback(async () => {
    const active = sessionRef.current;
    sessionRef.current = null;
    pressedKeysRef.current.clear();
    if (!active) return;

    try {
      await active.complete();
    } catch {
      try {
        active.detach();
      } catch {
        // Ignore cleanup errors
      }
    }
  }, []);

  // Ensure session.complete() is always called on unmount
  useEffect(() => {
    return () => {
      void stopSession();
    };
  }, [stopSession]);

  // Countdown timer for 120s Genie 4 session cap
  useEffect(() => {
    if (status !== 'live') return;
    setRemainingSeconds(120);
    const id = window.setInterval(() => {
      setRemainingSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [status]);

  const steerWorld = useCallback(async (text: string) => {
    const session = sessionRef.current;
    if (!session) return;
    if (Date.now() < cooldownUntilRef.current) return;
    cooldownUntilRef.current = Date.now() + 2000;

    for (let i = 0; i < 10; i++) {
      if (!sessionRef.current) break;
      await session.send(text);
      await new Promise((r) => setTimeout(r, 150));
    }
  }, []);

  const handlePhaseTransform = useCallback(
    (phase: HydroPhase) => {
      onPhaseChange(phase, 'Genie 4 Phase Transformer');
      if (status !== 'live') return;
      if (phase === 'ice') {
        void steerWorld(
          'Pass through a glowing blue Cryo Transformer gate, instantly freezing the rushing water stream into refractive crystalline solid ice gliding across the terrain with frost mist and crisp ice crackle foley.',
        );
      } else if (phase === 'cloud') {
        void steerWorld(
          'Enter a shimmering amber Thermal Evaporator tower, vaporizing into a buoyant white cumulus cloud rising skyward above the landscape with wind rush foley.',
        );
      } else {
        void steerWorld(
          'Pass through a silver Mist Condenser tower, condensing vapor into rushing crystal-clear liquid water cascading rapidly downhill through terrain channels with splashing water foley.',
        );
      }
    },
    [onPhaseChange, status, steerWorld],
  );

  const handleWellReturn = useCallback(() => {
    onPhaseChange('water', 'Aquifer Well Surge');
    if (status !== 'live') return;
    void steerWorld(
      'Erupt upward from a stone-and-brass Aquifer Well spring as a pressurized clear water torrent overflowing onto the sunlit map landscape.',
    );
  }, [onPhaseChange, status, steerWorld]);

  const startSession = useCallback(async () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    await stopSession();
    setStatus('connecting');
    setErrorMessage(null);

    try {
      const resp = await fetch('/api/genie/session', { method: 'POST' });
      const data = (await resp.json()) as {
        interactionId?: string;
        authToken?: string;
        error?: string;
      };

      if (!resp.ok || !data.interactionId || !data.authToken) {
        throw new Error(
          data.error ||
            'Unable to mint Genie 4 ephemeral token. Ensure a billing-enabled Gemini API key is configured in Settings > Secrets.',
        );
      }

      const clientAi = new GoogleGenAI({
        apiKey: data.authToken,
        apiVersion: 'v1beta',
      });

      const session = await clientAi.interactions.connect(data.interactionId, {
        transport: 'webrtc',
      });
      sessionRef.current = session;
      session.transport.setVideoElement(videoEl);

      // Drain server events continuously
      void (async () => {
        try {
          for await (const event of session.receive()) {
            if (event.event_type === 'error') {
              setErrorMessage(
                event.error?.message ?? 'Genie 4 streaming session error.',
              );
              setStatus('error');
            } else if (event.event_type === 'interaction.completed') {
              sessionRef.current = null;
              setStatus('ended');
            }
          }
        } catch (err: unknown) {
          if (sessionRef.current) {
            setErrorMessage(
              err instanceof Error ? err.message : String(err),
            );
            setStatus('error');
          }
        }
      })();

      const seedBase64 = await fetchCompressedSatelliteSeedBase64(
        location.lat,
        location.lng,
        location.zoom,
      );

      const phaseDesc =
        activePhase === 'ice'
          ? 'refractive sliding crystalline ice stream'
          : activePhase === 'cloud'
            ? 'buoyant drifting cumulus vapor cloud floating above the terrain'
            : 'continuous rushing clear liquid water stream with specular sunlight ripples';

      const worldPrompt = `Continuous first-person POV moving forward smoothly as a ${phaseDesc} emerging from a stone Aquifer Well at ${location.name} (${location.region}). Realistic sunlit photorealistic satellite terrain with stone channels, glowing blue Cryo Ice Transformer gates, amber Thermal Cloud Evaporator towers, and silver Mist Condenser spires. Crisp physical water splashing, ice cracking, and wind foley audio.`;

      await session.send({
        event_type: 'world_setup',
        world_prompt: { text: worldPrompt },
        ...(seedBase64
          ? {
              reference_image: {
                mime_type: 'image/jpeg',
                data: seedBase64,
              },
            }
          : {}),
      });

      setStatus('live');
    } catch (err: unknown) {
      await stopSession();
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to connect Genie 4 world.',
      );
      setStatus('error');
    }
  }, [activePhase, location.lat, location.lng, location.name, location.region, location.zoom, stopSession]);

  // Bind WASD / Arrows to Genie 4 user_action, and E/Q/Space to phase/well steering
  useEffect(() => {
    if (status !== 'live') return;

    const sendKey = (action: 'key_down' | 'key_up', input: TrainedKey) => {
      const session = sessionRef.current;
      if (!session) return;
      void session.send({
        event_type: 'user_action',
        action,
        input,
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.repeat
      ) {
        return;
      }
      const mapped = KEY_CODE_MAP[e.code];
      if (mapped) {
        pressedKeysRef.current.add(mapped);
        sendKey('key_down', mapped);
        return;
      }

      if (e.code === 'Digit1') {
        handlePhaseTransform('water');
      } else if (e.code === 'Digit2' || e.code === 'KeyE') {
        handlePhaseTransform('ice');
      } else if (e.code === 'Digit3' || e.code === 'KeyQ') {
        handlePhaseTransform('cloud');
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleWellReturn();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const mapped = KEY_CODE_MAP[e.code];
      if (mapped && pressedKeysRef.current.has(mapped)) {
        pressedKeysRef.current.delete(mapped);
        sendKey('key_up', mapped);
      }
    };

    const onBlur = () => {
      for (const k of pressedKeysRef.current) {
        sendKey('key_up', k);
      }
      pressedKeysRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      onBlur();
    };
  }, [status, handlePhaseTransform, handleWellReturn]);

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-slate-950">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className={`h-full w-full object-cover ${status === 'live' ? 'block' : 'hidden'}`}
      />

      {status !== 'live' && (
        <div className="mx-auto max-w-lg rounded-2xl border border-white/10 bg-slate-900/90 p-8 text-center shadow-2xl backdrop-blur-xl">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-300">
            <Waves className="h-7 w-7" />
          </div>
          <h2 className="font-display text-2xl font-semibold text-white">
            Genie 4 Live World Stream
          </h2>
          <p className="mt-2 text-sm text-slate-300">
            Streams an interactive 720p world seeded directly from{' '}
            <span className="font-medium text-white">{location.name}</span>{' '}
            satellite imagery. Steer with WASD and trigger phase transformers in
            real time.
          </p>

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-950/60 p-3.5 text-left text-xs text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <div className="font-semibold text-rose-100">
                  Genie 4 Session Unavailable
                </div>
                <div className="mt-0.5 leading-relaxed">{errorMessage}</div>
                <div className="mt-1.5 text-rose-300/90">
                  Genie 4 requires a paid Gemini API key in Settings &gt; Secrets.
                  You can continue playing immediately in the 3D Fluid World or
                  Google Maps 3D modes.
                </div>
              </div>
            </div>
          )}

          {status === 'ended' && !errorMessage && (
            <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-slate-300">
              Live world session completed (120s limit reached). Start a fresh
              session anytime.
            </div>
          )}

          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              disabled={status === 'connecting'}
              onClick={() => void startSession()}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-400 disabled:opacity-60"
            >
              {status === 'connecting' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Connecting WebRTC...
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  Start Live World
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {status === 'live' && (
        <div className="pointer-events-auto absolute bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-white/15 bg-slate-950/85 px-3 py-2 shadow-2xl backdrop-blur-xl">
          <span className="font-mono-tabular px-2 text-xs text-cyan-300">
            {remainingSeconds}s
          </span>
          <span className="h-4 w-px bg-white/15" />
          <button
            type="button"
            onClick={() => handlePhaseTransform('water')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              activePhase === 'water'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            <Droplets className="h-3.5 w-3.5" />
            {PHASE_META.water.label}
          </button>
          <button
            type="button"
            onClick={() => handlePhaseTransform('ice')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              activePhase === 'ice'
                ? 'bg-sky-300 text-slate-950'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            <Snowflake className="h-3.5 w-3.5" />
            Cryo Ice
          </button>
          <button
            type="button"
            onClick={() => handlePhaseTransform('cloud')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              activePhase === 'cloud'
                ? 'bg-slate-200 text-slate-950'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            <Cloud className="h-3.5 w-3.5" />
            Cloud Vapor
          </button>
          <button
            type="button"
            onClick={handleWellReturn}
            className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-cyan-200 hover:bg-white/20"
          >
            Well Surge
          </button>
          <button
            type="button"
            onClick={() => {
              void stopSession();
              setStatus('ended');
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/30"
          >
            <Square className="h-3.5 w-3.5" />
            Stop
          </button>
        </div>
      )}
    </div>
  );
}
