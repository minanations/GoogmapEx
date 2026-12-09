// Procedural Web Audio API sound effects (zero external assets required)
import type { HydroPhase, PlayableCharacterId } from '../types/world';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  // Continuous water murmur nodes
  private waterSource: AudioBufferSourceNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private waterGain: GainNode | null = null;
  private lastBubbleAt = 0;

  // Continuous prop plane engine nodes
  private planeOsc: OscillatorNode | null = null;
  private planeFilter: BiquadFilterNode | null = null;
  private planeGain: GainNode | null = null;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer && this.ctx) {
      const sampleRate = this.ctx.sampleRate;
      const len = sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    return this.ctx;
  }

  public unlock() {
    this.ensureContext();
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (muted && this.ctx) {
      if (this.waterGain) {
        this.waterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
      if (this.planeGain) {
        this.planeGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public playFootstep(charId: PlayableCharacterId, intensity = 1) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    // Platformer has a special arcade step sound!
    if (charId === 'platformer') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const base = 175 + Math.random() * 45;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.048);
      gain.gain.setValueAtTime(0.08 * intensity, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.055);
      return;
    }

    // Filtered noise burst for all other characters
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const baseFreq =
      charId === 'pikmin'
        ? 1100
        : charId === 'knight'
          ? 420
          : charId === 'cartoon' || charId === 'pizza'
            ? 740
            : 560;
    filter.frequency.setValueAtTime(baseFreq * (0.88 + Math.random() * 0.25), now);
    filter.Q.setValueAtTime(charId === 'knight' ? 1.8 : 1.2, now);

    const gain = ctx.createGain();
    const vol = (charId === 'pikmin' ? 0.05 : 0.09) * Math.min(1.4, intensity);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now, Math.random() * 1.4, 0.065);
  }

  public playJump(charId: PlayableCharacterId) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    // Platformer has a special arcade jump sound!
    if (charId === 'platformer') {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc1.type = 'square';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(240, now);
      osc1.frequency.exponentialRampToValueAtTime(640, now + 0.15);
      osc2.frequency.setValueAtTime(360, now);
      osc2.frequency.exponentialRampToValueAtTime(860, now + 0.15);

      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.19);
      osc2.stop(now + 0.19);
      return;
    }

    // Swept noise whoosh jump for standard characters
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1450, now + 0.13);
    filter.Q.setValueAtTime(1.4, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.13, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now, Math.random() * 1.2, 0.18);
  }

  public playWaterSplash(intensity = 1) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(980, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.22);
    filter.Q.setValueAtTime(1.1, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.min(0.22, 0.14 * intensity), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now, Math.random(), 0.27);

    // Subtle droplet plip
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sine';
    const f0 = 460 + Math.random() * 240;
    osc.frequency.setValueAtTime(f0, now + 0.02);
    osc.frequency.exponentialRampToValueAtTime(f0 * 1.85, now + 0.1);
    og.gain.setValueAtTime(0.055 * Math.min(1.4, intensity), now + 0.02);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(og);
    og.connect(ctx.destination);
    osc.start(now + 0.02);
    osc.stop(now + 0.12);
  }

  public updateWaterLoop(
    activeWater: boolean,
    phase: HydroPhase,
    speed: number,
    chargeProgress: number,
  ) {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;

    if (!this.waterSource && activeWater && this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(480, now);
      filter.Q.setValueAtTime(1.6, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0, now);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();

      this.waterSource = src;
      this.waterFilter = filter;
      this.waterGain = gain;
    }

    if (!this.waterGain || !this.waterFilter) return;

    if (!activeWater) {
      this.waterGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const speedNorm = Math.min(1, speed / 9.5);
    if (phase === 'water') {
      const targetVol = 0.018 + speedNorm * 0.085 + chargeProgress * 0.06;
      const targetFreq = 380 + speedNorm * 620 + chargeProgress * 550;
      this.waterFilter.Q.setTargetAtTime(1.5, now, 0.08);
      this.waterFilter.frequency.setTargetAtTime(targetFreq, now, 0.08);
      this.waterGain.gain.setTargetAtTime(targetVol, now, 0.08);

      // Gentle liquid bubble chirps when moving
      if (speed > 1.2 && now - this.lastBubbleAt > Math.max(0.09, 0.28 - speedNorm * 0.18)) {
        this.lastBubbleAt = now;
        const osc = this.ctx.createOscillator();
        const og = this.ctx.createGain();
        osc.type = 'sine';
        const base = 360 + Math.random() * 520;
        osc.frequency.setValueAtTime(base, now);
        osc.frequency.exponentialRampToValueAtTime(base * 1.55, now + 0.065);
        og.gain.setValueAtTime(0.025 + speedNorm * 0.02, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
        osc.connect(og);
        og.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.08);
      }
    } else if (phase === 'ice') {
      // Subtle crisp ice slide scrape when moving fast
      const targetVol = speed > 0.6 ? Math.min(0.06, speedNorm * 0.055) : 0;
      this.waterFilter.Q.setTargetAtTime(3.2, now, 0.08);
      this.waterFilter.frequency.setTargetAtTime(1600 + speedNorm * 1200, now, 0.08);
      this.waterGain.gain.setTargetAtTime(targetVol, now, 0.08);
    } else {
      // Soft high-altitude wind rush for Cloud
      const targetVol = 0.015 + speedNorm * 0.05;
      this.waterFilter.Q.setTargetAtTime(0.9, now, 0.1);
      this.waterFilter.frequency.setTargetAtTime(260 + speedNorm * 320, now, 0.1);
      this.waterGain.gain.setTargetAtTime(targetVol, now, 0.1);
    }
  }

  public playAction(kind: 'coin' | 'pad' | 'slam' | 'dash' | 'whistle' | 'throw' | 'bash') {
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (kind === 'coin') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(987.77, now);
      osc.frequency.setValueAtTime(1318.5, now + 0.055);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    } else if (kind === 'pad') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(780, now + 0.16);
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
    } else if (kind === 'whistle') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1350, now);
      osc.frequency.linearRampToValueAtTime(1760, now + 0.12);
      osc.frequency.linearRampToValueAtTime(1420, now + 0.24);
      g.gain.setValueAtTime(0.075, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.27);
    } else if (kind === 'throw') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(940, now + 0.09);
      g.gain.setValueAtTime(0.065, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    } else if (kind === 'slam' || kind === 'bash' || kind === 'dash') {
      if (this.noiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(kind === 'dash' ? 1200 : 480, now);
        filter.frequency.exponentialRampToValueAtTime(120, now + 0.18);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.18, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        src.connect(filter);
        filter.connect(g);
        g.connect(ctx.destination);
        src.start(now, Math.random(), 0.21);
      }
    }
  }

  public updatePlaneLoop(activePlane: boolean, throttle: number, airspeed: number) {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) {
      if (this.planeGain && this.ctx) {
        this.planeGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
      return;
    }
    const now = this.ctx.currentTime;

    if (!this.planeOsc && activePlane) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(52, now);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(220, now);
      filter.Q.setValueAtTime(1.4, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0, now);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();

      this.planeOsc = osc;
      this.planeFilter = filter;
      this.planeGain = gain;
    }

    if (!this.planeOsc || !this.planeFilter || !this.planeGain) return;

    if (!activePlane) {
      this.planeGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const thr = Math.max(0, Math.min(1.2, throttle));
    const spdNorm = Math.min(1, airspeed / 45);
    const freq = 46 + thr * 64 + spdNorm * 28;
    const cutoff = 180 + thr * 440 + spdNorm * 320;
    const vol = 0.025 + thr * 0.055 + spdNorm * 0.025;

    this.planeOsc.frequency.setTargetAtTime(freq, now, 0.08);
    this.planeFilter.frequency.setTargetAtTime(cutoff, now, 0.08);
    this.planeGain.gain.setTargetAtTime(vol, now, 0.08);
  }

  public dispose() {
    try {
      this.waterSource?.stop();
      this.waterSource?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.planeOsc?.stop();
      this.planeOsc?.disconnect();
    } catch {
      // ignore
    }
    this.waterSource = null;
    this.waterFilter = null;
    this.waterGain = null;
    this.planeOsc = null;
    this.planeFilter = null;
    this.planeGain = null;
  }
}

export const soundFX = new SoundEngine();
