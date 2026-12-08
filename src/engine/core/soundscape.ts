export type AmbientLayerType =
  | 'winterWind'
  | 'rainHiss'
  | 'riverLap'
  | 'oceanLap'
  | 'fireCrackle'
  | 'urbanHum'
  | 'autumnWind';

export type SoundEffectType =
  | 'woodenCreak'
  | 'waterPlop'
  | 'heronSwoosh'
  | 'metallicRicochet'
  | 'cannonBoom'
  | 'artilleryThud'
  | 'shrineChime'
  | 'fireCrack';

export interface AmbientLayerOptions {
  /** Initial linear gain `0..1` (default `0.35`). */
  gain?: number;
  /** Stereo pan `-1..1` (default `0`). */
  pan?: number;
  /** Optional filter center/cutoff frequency override in Hz. */
  filterHz?: number;
}

export interface AudioLoopOptions {
  /** Initial linear gain `0..1` (default `0.5`). */
  gain?: number;
  /** Whether the audio buffer loops continuously (default `true`). */
  loop?: boolean;
  /** Stereo pan `-1..1` (default `0`). */
  pan?: number;
}

export interface SoundEffectOptions {
  /** Linear gain `0..1` (default `0.6`). */
  gain?: number;
  /** Pitch multiplier (default `1.0`). */
  pitch?: number;
  /** Stereo pan `-1..1` (default `0`). */
  pan?: number;
}

export interface SoundscapeSnapshot {
  readonly muted: boolean;
  readonly ready: boolean;
  readonly volume: number;
}

interface ActiveLayerHandle {
  readonly id: string;
  gainNode: GainNode | null;
  targetGain: number;
  stop: () => void;
}

interface PendingAmbientSpec {
  readonly kind: 'procedural';
  readonly id: string;
  readonly type: AmbientLayerType;
  readonly options: AmbientLayerOptions;
}

interface PendingAudioLoopSpec {
  readonly kind: 'file';
  readonly id: string;
  readonly url: string;
  readonly options: AudioLoopOptions;
}

type PendingLayerSpec = PendingAmbientSpec | PendingAudioLoopSpec;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Generates a long, seamlessly crossfaded stereo noise buffer (zero loop clicks or audible period).
 */
function createSeamlessNoiseBuffer(
  ctx: AudioContext,
  durationSeconds: number,
  color: 'white' | 'pink' | 'brown',
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSeconds));
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.6), Math.floor(length * 0.15));
  const rawLength = length + fadeSamples;
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const raw = new Float32Array(rawLength);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let lastBrown = 0;

    for (let i = 0; i < rawLength; i += 1) {
      const white = Math.random() * 2 - 1;
      if (color === 'white') {
        raw[i] = white * 0.55;
      } else if (color === 'pink') {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.075;
        b6 = white * 0.115926;
      } else {
        lastBrown = (lastBrown + 0.018 * white) / 1.018;
        raw[i] = lastBrown * 2.6;
      }
    }

    // Equal-power overlap-add wrap so the loop point is completely imperceptible
    const out = buffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      if (i < fadeSamples) {
        const t = i / fadeSamples;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        out[i] = (raw[i] ?? 0) * fadeIn + (raw[length + i] ?? 0) * fadeOut;
      } else {
        out[i] = raw[i] ?? 0;
      }
    }
  }

  return buffer;
}

/**
 * Generates a natural stereo open-air acoustic impulse response with air-absorption
 * low-pass damping so foley events breathe in a believable physical environment.
 */
function createOutdoorReverbIR(ctx: AudioContext, durationSeconds = 1.65): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSeconds);
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let lp1 = 0;
    let lp2 = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / sampleRate;
      const frac = i / length;
      // Smooth pre-delay & natural diffuse outdoor decay (warm air absorption over time)
      const preDelay = Math.min(1, t / 0.016);
      const decay = Math.exp(-t * 2.95) * (1 - frac);
      const n = (Math.random() * 2 - 1) * preDelay * decay;
      // Progressive low-pass damping as reflections travel farther through cold/humid air
      const alpha = 0.04 + 0.24 * Math.exp(-t * 2.6);
      lp1 += (n - lp1) * alpha;
      lp2 += (lp1 - lp2) * (alpha * 0.85);
      data[i] = lp2 * 1.4;
    }
  }

  return buffer;
}

/** Soft saturation curve for realistic ballistic overpressure / impact transients. */
function createSoftClipCurve(drive = 2.6): Float32Array<ArrayBuffer> {
  const samples = 512;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive);
  }
  return curve;
}

/**
 * Physically-grounded acoustic Web Audio soundscape engine & optional audio-file mixer.
 *
 * Uses seamlessly crossfaded 12-second spectral noise beds, multi-irrational organic gust
 * modulation, stochastic granular foley (raindrops, ember snaps, river lap, stick-slip wood
 * creaks, ballistic blasts), and stereo open-air convolution reverb — zero arcade synth beeps.
 */
export class SoundscapeController {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;
  private softClipCurve: Float32Array<ArrayBuffer> | null = null;
  private noiseCache: Partial<Record<'white' | 'pink' | 'brown', AudioBuffer>> = {};

  private readonly pendingLayers = new Map<string, PendingLayerSpec>();
  private readonly activeLayers = new Map<string, ActiveLayerHandle>();
  private readonly listeners = new Set<() => void>();
  private readonly pendingTimeouts = new Set<number>();

  private _muted = true;
  private _ready = false;
  private _volume = 0.72;
  private disposed = false;
  private snapshot: SoundscapeSnapshot = {
    muted: true,
    ready: false,
    volume: 0.72,
  };

  get muted(): boolean {
    return this._muted;
  }

  get ready(): boolean {
    return this._ready;
  }

  get volume(): number {
    return this._volume;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SoundscapeSnapshot => this.snapshot;

  /** Registers a continuous procedural ambient layer (starts automatically on unlock). */
  addAmbientLayer(id: string, type: AmbientLayerType, options: AmbientLayerOptions = {}): void {
    if (this.disposed) return;
    this.removeLayer(id);
    const spec: PendingAmbientSpec = { kind: 'procedural', id, type, options };
    this.pendingLayers.set(id, spec);
    if (this.ctx && this.masterGain) {
      this.startProceduralLayer(spec);
    }
  }

  /** Registers an optional looping audio file mixed into the same master bus. */
  async addAudioLoop(id: string, url: string, options: AudioLoopOptions = {}): Promise<void> {
    if (this.disposed) return;
    this.removeLayer(id);
    const spec: PendingAudioLoopSpec = { kind: 'file', id, url, options };
    this.pendingLayers.set(id, spec);
    if (this.ctx && this.masterGain) {
      await this.startFileLayer(spec);
    }
  }

  /** Smoothly adjusts a layer's gain in real time (ideal for portal-angle crossfades). */
  setLayerGain(id: string, gain: number, rampSeconds = 0.22): void {
    const clamped = Math.max(0, Math.min(2, gain));
    const pending = this.pendingLayers.get(id);
    if (pending) {
      pending.options.gain = clamped;
    }

    const active = this.activeLayers.get(id);
    if (active && active.gainNode && this.ctx) {
      active.targetGain = clamped;
      const now = this.ctx.currentTime;
      active.gainNode.gain.cancelScheduledValues(now);
      active.gainNode.gain.setTargetAtTime(clamped, now, Math.max(0.02, rampSeconds / 3));
    }
  }

  removeLayer(id: string): void {
    this.pendingLayers.delete(id);
    const existing = this.activeLayers.get(id);
    if (existing) {
      existing.stop();
      this.activeLayers.delete(id);
    }
  }

  setVolume(volume: number, rampSeconds = 0.2): void {
    const clamped = Math.max(0, Math.min(1, volume));
    if (this._volume === clamped) return;
    this._volume = clamped;
    if (this.ctx && this.masterGain && !this._muted) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(clamped, now, Math.max(0.02, rampSeconds / 3));
    }
    this.emit();
  }

  async setMuted(muted: boolean): Promise<void> {
    if (this.disposed) return;
    if (this._muted === muted) return;

    if (!muted) {
      const unlocked = await this.unlock();
      if (!unlocked) return;
    }

    this._muted = muted;

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      if (muted) {
        this.masterGain.gain.setTargetAtTime(0.0001, now, 0.08);
      } else {
        this.masterGain.gain.setTargetAtTime(this._volume, now, 0.16);
      }
    }

    this.emit();
  }

  async toggleMute(): Promise<boolean> {
    await this.setMuted(!this._muted);
    return this._muted;
  }

  /** Lazily initializes and resumes the Web Audio context after a user gesture. */
  async unlock(): Promise<boolean> {
    if (this.disposed) return false;
    const AudioCtor = getAudioContextConstructor();
    if (!AudioCtor) return false;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtor();

        // Master chain: dry/wet mix -> gentle acoustic tone shelf -> soft-knee compressor -> master gain -> output
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(0.0001, this.ctx.currentTime);

        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 3.2;
        this.compressor.attack.value = 0.008;
        this.compressor.release.value = 0.22;

        // Warm air high-shelf roll-off prevents harsh digital hiss
        const airShelf = this.ctx.createBiquadFilter();
        airShelf.type = 'highshelf';
        airShelf.frequency.value = 6200;
        airShelf.gain.value = -4.5;

        this.compressor.connect(airShelf).connect(this.masterGain).connect(this.ctx.destination);

        // Open-air stereo convolution reverb bus
        this.reverbNode = this.ctx.createConvolver();
        this.reverbNode.buffer = createOutdoorReverbIR(this.ctx, 1.65);
        this.reverbReturn = this.ctx.createGain();
        this.reverbReturn.gain.value = 0.42;
        this.reverbNode.connect(this.reverbReturn).connect(this.compressor);

        this.softClipCurve = createSoftClipCurve(2.6);
      }

      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      if (!this._ready) {
        this._ready = true;
        for (const spec of this.pendingLayers.values()) {
          if (this.activeLayers.has(spec.id)) continue;
          if (spec.kind === 'procedural') {
            this.startProceduralLayer(spec);
          } else {
            void this.startFileLayer(spec);
          }
        }
        this.emit();
      }

      return true;
    } catch {
      return false;
    }
  }

  /** Triggers an acoustic foley sound effect (no-ops cleanly while muted). */
  playEffect(type: SoundEffectType, options: SoundEffectOptions = {}): void {
    if (this.disposed || this._muted || !this.ctx || !this.compressor) return;
    if (this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const gainAmount = Math.max(0.01, Math.min(1.5, options.gain ?? 0.6));
    const pitch = Math.max(0.25, Math.min(3.0, options.pitch ?? 1.0));
    const pan = Math.max(-1, Math.min(1, options.pan ?? 0));

    // Organic micro-detune per trigger so repeated hits never sound identical
    const jitter = 0.92 + Math.random() * 0.16;
    const p = pitch * jitter;
    const out = this.createPannedOutput(
      ctx,
      pan,
      type === 'cannonBoom' || type === 'artilleryThud' ? 0.68 : 0.34,
    );

    switch (type) {
      case 'waterPlop': {
        // Real water-surface disturbance: soft 35ms filtered splash + delicate 18ms damped droplet body (no Mario sine beep!)
        const splash = ctx.createBufferSource();
        splash.buffer = this.getNoiseBuffer('pink');
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1650 * p, now);
        bp.frequency.exponentialRampToValueAtTime(620 * p, now + 0.065);
        bp.Q.value = 1.8;
        const sEnv = ctx.createGain();
        sEnv.gain.setValueAtTime(0.0001, now);
        sEnv.gain.linearRampToValueAtTime(0.14 * gainAmount, now + 0.006);
        sEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
        splash.connect(bp).connect(sEnv).connect(out.input);
        splash.start(now, Math.random() * 8.0, 0.1);

        // Soft low-mid water-displacement thump (surface dip)
        const body = ctx.createBufferSource();
        body.buffer = this.getNoiseBuffer('brown');
        const bodyBp = ctx.createBiquadFilter();
        bodyBp.type = 'bandpass';
        bodyBp.frequency.value = 260 * p;
        bodyBp.Q.value = 2.4;
        const bEnv = ctx.createGain();
        bEnv.gain.setValueAtTime(0.0001, now);
        bEnv.gain.linearRampToValueAtTime(0.11 * gainAmount, now + 0.01);
        bEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
        body.connect(bodyBp).connect(bEnv).connect(out.input);
        body.start(now, Math.random() * 8.0, 0.09);

        // Ultra-brief natural Minnaert micro-cavity resonance (~18ms, whisper-soft)
        const cavity = ctx.createOscillator();
        const cEnv = ctx.createGain();
        cavity.type = 'sine';
        cavity.frequency.setValueAtTime(620 * p, now + 0.008);
        cavity.frequency.exponentialRampToValueAtTime(980 * p, now + 0.032);
        cEnv.gain.setValueAtTime(0.0001, now + 0.008);
        cEnv.gain.linearRampToValueAtTime(0.038 * gainAmount, now + 0.014);
        cEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);
        cavity.connect(cEnv).connect(out.input);
        cavity.start(now + 0.008);
        cavity.stop(now + 0.048);
        break;
      }

      case 'heronSwoosh': {
        // Real heavy feathered bird wingbeats: chesty low-mid air displacement + airy feather rustle receding in space
        const beatOffsets = [0, 0.25, 0.54, 0.87];
        beatOffsets.forEach((offset, idx) => {
          const t0 = now + offset;
          const decayScale = Math.pow(0.74, idx);

          // Low air-displacement thump under wide wings
          const thump = ctx.createBufferSource();
          thump.buffer = this.getNoiseBuffer('brown');
          const lp = ctx.createBiquadFilter();
          lp.type = 'bandpass';
          lp.frequency.setValueAtTime(140 * p, t0);
          lp.frequency.exponentialRampToValueAtTime(240 * p, t0 + 0.07);
          lp.frequency.exponentialRampToValueAtTime(105 * p, t0 + 0.22);
          lp.Q.value = 1.1;
          const tEnv = ctx.createGain();
          tEnv.gain.setValueAtTime(0.0001, t0);
          tEnv.gain.linearRampToValueAtTime(0.28 * decayScale * gainAmount, t0 + 0.055);
          tEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.23);
          thump.connect(lp).connect(tEnv).connect(out.input);
          thump.start(t0, Math.random() * 8.0, 0.26);

          // Feathered air rush
          const rush = ctx.createBufferSource();
          rush.buffer = this.getNoiseBuffer('pink');
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(620 * p, t0);
          bp.frequency.exponentialRampToValueAtTime(1250 * p, t0 + 0.065);
          bp.frequency.exponentialRampToValueAtTime(480 * p, t0 + 0.2);
          bp.Q.value = 1.3;
          const rEnv = ctx.createGain();
          rEnv.gain.setValueAtTime(0.0001, t0);
          rEnv.gain.linearRampToValueAtTime(0.14 * decayScale * gainAmount, t0 + 0.06);
          rEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
          rush.connect(bp).connect(rEnv).connect(out.input);
          rush.start(t0, Math.random() * 8.0, 0.25);
        });
        break;
      }

      case 'woodenCreak': {
        // Real wet-hull cedar stick-slip timber groan: irregular micro-impulse train through dual wood-body resonators
        const body1 = ctx.createBiquadFilter();
        body1.type = 'bandpass';
        body1.frequency.value = 215 * p;
        body1.Q.value = 4.5;

        const body2 = ctx.createBiquadFilter();
        body2.type = 'bandpass';
        body2.frequency.value = 540 * p;
        body2.Q.value = 3.8;

        const sum = ctx.createGain();
        sum.gain.value = 0.55 * gainAmount;
        sum.connect(body1).connect(out.input);
        sum.connect(body2).connect(out.input);

        let cursor = 0;
        const pulses = 14 + Math.floor(Math.random() * 7);
        for (let i = 0; i < pulses; i += 1) {
          const frac = i / Math.max(1, pulses - 1);
          const spacing = 0.011 + frac * frac * 0.026 + Math.random() * 0.005;
          cursor += spacing;
          const tPulse = now + cursor;
          const envWeight = Math.sin(frac * Math.PI);

          const grain = ctx.createBufferSource();
          grain.buffer = this.getNoiseBuffer('pink');
          const gEnv = ctx.createGain();
          gEnv.gain.setValueAtTime(0.0001, tPulse);
          gEnv.gain.linearRampToValueAtTime(0.28 * (0.25 + envWeight), tPulse + 0.002);
          gEnv.gain.exponentialRampToValueAtTime(0.0001, tPulse + 0.012);
          grain.connect(gEnv).connect(sum);
          grain.start(tPulse, Math.random() * 8.0, 0.016);
        }

        this.scheduleTimeout(() => {
          sum.disconnect();
          body1.disconnect();
          body2.disconnect();
        }, 1200);
        break;
      }

      case 'metallicRicochet': {
        // Real grazing armor hit: crisp steel impact crack + narrow resonant filtered-noise shrapnel Doppler whine
        const crack = ctx.createBufferSource();
        crack.buffer = this.getNoiseBuffer('white');
        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.value = 2800 * p;
        hp.Q.value = 1.2;
        const cEnv = ctx.createGain();
        cEnv.gain.setValueAtTime(0.0001, now);
        cEnv.gain.linearRampToValueAtTime(0.42 * gainAmount, now + 0.002);
        cEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
        crack.connect(hp).connect(cEnv).connect(out.input);
        crack.start(now, Math.random() * 8.0, 0.045);

        // Armor plate dense thud
        const plate = ctx.createBufferSource();
        plate.buffer = this.getNoiseBuffer('brown');
        const pBp = ctx.createBiquadFilter();
        pBp.type = 'bandpass';
        pBp.frequency.value = 360 * p;
        pBp.Q.value = 3.2;
        const pEnv = ctx.createGain();
        pEnv.gain.setValueAtTime(0.0001, now);
        pEnv.gain.linearRampToValueAtTime(0.28 * gainAmount, now + 0.004);
        pEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
        plate.connect(pBp).connect(pEnv).connect(out.input);
        plate.start(now, Math.random() * 8.0, 0.12);

        // Realistic Doppler shrapnel air-whine using high-Q resonant filtered noise (NOT a raw triangle laser!)
        const whine = ctx.createBufferSource();
        whine.buffer = this.getNoiseBuffer('pink');
        const wBp = ctx.createBiquadFilter();
        wBp.type = 'bandpass';
        const startHz = (2400 + Math.random() * 1100) * p;
        wBp.frequency.setValueAtTime(startHz, now + 0.006);
        wBp.frequency.exponentialRampToValueAtTime(startHz * 0.34, now + 0.28);
        wBp.Q.value = 18;
        const wEnv = ctx.createGain();
        wEnv.gain.setValueAtTime(0.0001, now + 0.006);
        wEnv.gain.linearRampToValueAtTime(0.32 * gainAmount, now + 0.022);
        wEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.31);
        whine.connect(wBp).connect(wEnv).connect(out.input);
        whine.start(now + 0.006, Math.random() * 8.0, 0.34);
        break;
      }

      case 'cannonBoom': {
        // Real 120mm L/55 ballistic discharge: supersonic crack + waveshaped blast pressure wave + rolling rumble
        const snap = ctx.createBufferSource();
        snap.buffer = this.getNoiseBuffer('white');
        const snapShaper = ctx.createWaveShaper();
        if (this.softClipCurve) snapShaper.curve = this.softClipCurve;
        const snapBp = ctx.createBiquadFilter();
        snapBp.type = 'bandpass';
        snapBp.frequency.setValueAtTime(1950 * p, now);
        snapBp.frequency.exponentialRampToValueAtTime(420, now + 0.065);
        snapBp.Q.value = 0.7;
        const snapEnv = ctx.createGain();
        snapEnv.gain.setValueAtTime(0.0001, now);
        snapEnv.gain.linearRampToValueAtTime(0.72 * gainAmount, now + 0.003);
        snapEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
        snap.connect(snapShaper).connect(snapBp).connect(snapEnv).connect(out.input);
        snap.start(now, Math.random() * 6.0, 0.12);

        // Physical low-frequency overpressure shockwave (filtered waveshaped brown noise — zero 808 synth sine!)
        const blast = ctx.createBufferSource();
        blast.buffer = this.getNoiseBuffer('brown');
        const blastShaper = ctx.createWaveShaper();
        if (this.softClipCurve) blastShaper.curve = this.softClipCurve;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(920, now);
        lp.frequency.exponentialRampToValueAtTime(68, now + 0.95);
        lp.Q.value = 1.2;
        const bEnv = ctx.createGain();
        bEnv.gain.setValueAtTime(0.0001, now);
        bEnv.gain.linearRampToValueAtTime(0.88 * gainAmount, now + 0.012);
        bEnv.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);
        blast.connect(blastShaper).connect(lp).connect(bEnv).connect(out.input);
        blast.start(now, Math.random() * 6.0, 1.25);

        // Delayed distant urban echo swell
        const echo = ctx.createBufferSource();
        echo.buffer = this.getNoiseBuffer('brown');
        const eLp = ctx.createBiquadFilter();
        eLp.type = 'lowpass';
        eLp.frequency.setValueAtTime(280, now + 0.14);
        eLp.frequency.exponentialRampToValueAtTime(55, now + 1.6);
        const eEnv = ctx.createGain();
        eEnv.gain.setValueAtTime(0.0001, now + 0.14);
        eEnv.gain.linearRampToValueAtTime(0.34 * gainAmount, now + 0.24);
        eEnv.gain.exponentialRampToValueAtTime(0.0001, now + 1.7);
        echo.connect(eLp).connect(eEnv).connect(out.input);
        echo.start(now + 0.14, Math.random() * 6.0, 1.65);
        break;
      }

      case 'artilleryThud': {
        // Distant muffled urban shell impact — heavily air-absorbed low-end rumble + debris whisper
        const rumble = ctx.createBufferSource();
        rumble.buffer = this.getNoiseBuffer('brown');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(260 * p, now);
        lp.frequency.exponentialRampToValueAtTime(58, now + 1.45);
        lp.Q.value = 1.1;
        const rEnv = ctx.createGain();
        rEnv.gain.setValueAtTime(0.0001, now);
        rEnv.gain.linearRampToValueAtTime(0.68 * gainAmount, now + 0.045);
        rEnv.gain.exponentialRampToValueAtTime(0.0001, now + 1.65);
        rumble.connect(lp).connect(rEnv).connect(out.input);
        rumble.start(now, Math.random() * 6.0, 1.75);

        // Subtle falling masonry grit tail
        const grit = ctx.createBufferSource();
        grit.buffer = this.getNoiseBuffer('pink');
        const gBp = ctx.createBiquadFilter();
        gBp.type = 'bandpass';
        gBp.frequency.value = 950;
        gBp.Q.value = 0.9;
        const gEnv = ctx.createGain();
        gEnv.gain.setValueAtTime(0.0001, now + 0.08);
        gEnv.gain.linearRampToValueAtTime(0.11 * gainAmount, now + 0.16);
        gEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
        grit.connect(gBp).connect(gEnv).connect(out.input);
        grit.start(now + 0.08, Math.random() * 6.0, 0.85);
        break;
      }

      case 'shrineChime': {
        // Delicate distant Edo glass furin bell — quiet glass clapper tap + natural shimmering thin-glass partials
        const tap = ctx.createBufferSource();
        tap.buffer = this.getNoiseBuffer('white');
        const tapBp = ctx.createBiquadFilter();
        tapBp.type = 'bandpass';
        tapBp.frequency.value = 4600 * p;
        tapBp.Q.value = 4.0;
        const tapEnv = ctx.createGain();
        tapEnv.gain.setValueAtTime(0.0001, now);
        tapEnv.gain.linearRampToValueAtTime(0.06 * gainAmount, now + 0.0015);
        tapEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);
        tap.connect(tapBp).connect(tapEnv).connect(out.input);
        tap.start(now, Math.random() * 8.0, 0.02);

        const base = (1760 + Math.random() * 240) * pitch;
        const modes = [
          { ratio: 1.0, amp: 0.065, decay: 1.9 },
          { ratio: 1.004, amp: 0.042, decay: 1.65 }, // gentle natural glass beating shimmer
          { ratio: 2.31, amp: 0.028, decay: 1.05 },
          { ratio: 3.88, amp: 0.014, decay: 0.55 },
        ];
        for (const mode of modes) {
          const osc = ctx.createOscillator();
          const env = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(base * mode.ratio, now);
          env.gain.setValueAtTime(0.0001, now);
          env.gain.linearRampToValueAtTime(mode.amp * gainAmount, now + 0.005);
          env.gain.exponentialRampToValueAtTime(0.0001, now + mode.decay);
          osc.connect(env).connect(out.input);
          osc.start(now);
          osc.stop(now + mode.decay + 0.04);
        }
        break;
      }

      case 'fireCrack': {
        // Real dry wood-ember snap: ultra-crisp 2-8ms micro-pop + optional tiny secondary crackle
        const triggerPop = (delay: number, level: number, freqMul: number) => {
          const t0 = now + delay;
          const src = ctx.createBufferSource();
          src.buffer = this.getNoiseBuffer('white');
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = (2600 + Math.random() * 2400) * p * freqMul;
          bp.Q.value = 1.9;
          const env = ctx.createGain();
          env.gain.setValueAtTime(0.0001, t0);
          env.gain.linearRampToValueAtTime(level * gainAmount, t0 + 0.0012);
          env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.016 + Math.random() * 0.012);
          src.connect(bp).connect(env).connect(out.input);
          src.start(t0, Math.random() * 8.0, 0.038);
        };

        triggerPop(0, 0.16, 1.0);
        if (Math.random() < 0.45) {
          triggerPop(0.014 + Math.random() * 0.022, 0.09, 1.25);
        }
        break;
      }
    }

    this.scheduleTimeout(() => {
      out.disconnect();
    }, 2600);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of this.pendingTimeouts) {
      window.clearTimeout(id);
    }
    this.pendingTimeouts.clear();
    for (const active of this.activeLayers.values()) {
      active.stop();
    }
    this.activeLayers.clear();
    this.pendingLayers.clear();
    this.listeners.clear();
    this.noiseCache = {};
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.compressor = null;
      this.reverbNode = null;
      this.reverbReturn = null;
    }
  }

  private scheduleTimeout(fn: () => void, ms: number): number {
    const id = window.setTimeout(() => {
      this.pendingTimeouts.delete(id);
      if (!this.disposed) fn();
    }, ms);
    this.pendingTimeouts.add(id);
    return id;
  }

  private getNoiseBuffer(color: 'white' | 'pink' | 'brown'): AudioBuffer {
    const cached = this.noiseCache[color];
    if (cached) return cached;
    if (!this.ctx) {
      throw new Error('[SoundscapeController] AudioContext not initialized.');
    }
    const created = createSeamlessNoiseBuffer(this.ctx, 12.0, color);
    this.noiseCache[color] = created;
    return created;
  }

  private createPannedOutput(
    ctx: AudioContext,
    pan: number,
    reverbSend = 0.24,
  ): { input: AudioNode; disconnect: () => void } {
    if (!this.compressor) {
      const dummy = ctx.createGain();
      return { input: dummy, disconnect: () => dummy.disconnect() };
    }

    const dryTarget: AudioNode =
      typeof ctx.createStereoPanner === 'function'
        ? (() => {
            const p = ctx.createStereoPanner();
            p.pan.value = pan;
            p.connect(this.compressor!);
            return p;
          })()
        : (() => {
            const g = ctx.createGain();
            g.connect(this.compressor!);
            return g;
          })();

    let wetSend: GainNode | null = null;
    if (this.reverbNode && reverbSend > 0.01) {
      wetSend = ctx.createGain();
      wetSend.gain.value = reverbSend;
      dryTarget.connect(wetSend).connect(this.reverbNode);
    }

    return {
      input: dryTarget,
      disconnect: () => {
        try {
          dryTarget.disconnect();
        } catch {
          // ignore
        }
        if (wetSend) {
          try {
            wetSend.disconnect();
          } catch {
            // ignore
          }
        }
      },
    };
  }

  private startProceduralLayer(spec: PendingAmbientSpec): void {
    const ctx = this.ctx;
    if (!ctx || !this.compressor) return;

    const targetGain = Math.max(0, Math.min(2, spec.options.gain ?? 0.35));
    const pan = Math.max(-1, Math.min(1, spec.options.pan ?? 0));
    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(targetGain, ctx.currentTime);

    const out = this.createPannedOutput(ctx, pan, 0.22);
    gainNode.connect(out.input);

    const stops: (() => void)[] = [];
    let layerStopped = false;

    const attachChaoticNoise = (
      color: 'white' | 'pink' | 'brown',
      filterType: BiquadFilterType,
      freq: number,
      q: number,
      subGain: number,
      modSpec?: readonly [number, number][],
    ) => {
      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(color);
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.value = freq;
      filter.Q.value = q;

      const sub = ctx.createGain();
      sub.gain.value = subGain;

      src.connect(filter).connect(sub).connect(gainNode);
      src.start(0, Math.random() * 10.0);

      stops.push(() => {
        try {
          src.stop();
        } catch {
          // ignore
        }
        src.disconnect();
        filter.disconnect();
        sub.disconnect();
      });

      if (modSpec) {
        for (const [rate, depth] of modSpec) {
          const lfo = ctx.createOscillator();
          const lfoGain = ctx.createGain();
          lfo.type = 'sine';
          lfo.frequency.value = rate;
          lfoGain.gain.value = depth;
          lfo.connect(lfoGain).connect(filter.frequency);
          lfo.start();
          stops.push(() => {
            try {
              lfo.stop();
            } catch {
              // ignore
            }
            lfo.disconnect();
            lfoGain.disconnect();
          });
        }
      }
    };

    /** Schedules genuinely organic, non-periodic stochastic micro-events while this layer is active. */
    const scheduleStochastic = (minMs: number, maxMs: number, cb: (activeGain: number) => void) => {
      const loop = () => {
        if (layerStopped || this.disposed) return;
        const nextDelay = minMs + Math.random() * (maxMs - minMs);
        this.scheduleTimeout(() => {
          if (layerStopped || this.disposed) return;
          if (!this._muted && this.ctx && this.ctx.state === 'running') {
            const active = this.activeLayers.get(spec.id);
            if (active && active.targetGain > 0.015) {
              cb(active.targetGain);
            }
          }
          loop();
        }, nextDelay);
      };
      loop();
    };

    switch (spec.type) {
      case 'winterWind':
        // Spacious open-air cold breeze: warm low-mid air movement + whisper-faint high snow drift
        attachChaoticNoise('brown', 'lowpass', 180, 0.55, 0.72, [
          [0.063, 38],
          [0.117, 22],
        ]);
        attachChaoticNoise('pink', 'bandpass', spec.options.filterHz ?? 340, 0.72, 0.34, [
          [0.089, 95],
          [0.143, 52],
        ]);
        attachChaoticNoise('pink', 'highpass', 2400, 0.5, 0.045, [[0.071, 380]]);
        break;

      case 'autumnWind':
        // Dry valley breeze + soft rustling foliage band
        attachChaoticNoise('brown', 'lowpass', 210, 0.6, 0.52, [
          [0.073, 45],
          [0.131, 25],
        ]);
        attachChaoticNoise('pink', 'bandpass', spec.options.filterHz ?? 920, 0.85, 0.24, [
          [0.11, 260],
          [0.193, 140],
        ]);
        break;

      case 'rainHiss': {
        // 3-layer nocturnal rainfall: wet ground wash + soft rain sheet + granular micro-droplets on concrete/metal
        attachChaoticNoise('brown', 'lowpass', 420, 0.6, 0.48, [[0.083, 60]]);
        attachChaoticNoise('pink', 'bandpass', spec.options.filterHz ?? 1650, 0.42, 0.42, [
          [0.113, 210],
          [0.211, 110],
        ]);
        scheduleStochastic(35, 130, (activeGain) => {
          if (!this.ctx) return;
          const now = this.ctx.currentTime;
          const drop = this.ctx.createBufferSource();
          drop.buffer = this.getNoiseBuffer('pink');
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1350 + Math.random() * 3400;
          bp.Q.value = 2.6 + Math.random() * 2.2;
          const dEnv = this.ctx.createGain();
          dEnv.gain.setValueAtTime(0.0001, now);
          dEnv.gain.linearRampToValueAtTime(
            activeGain * (0.04 + Math.random() * 0.065),
            now + 0.002,
          );
          dEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.01 + Math.random() * 0.014);
          const dOut = this.createPannedOutput(
            this.ctx,
            Math.max(-1, Math.min(1, pan + (Math.random() - 0.5) * 1.3)),
            0.18,
          );
          drop.connect(bp).connect(dEnv).connect(dOut.input);
          drop.start(now, Math.random() * 8.0, 0.032);
          this.scheduleTimeout(() => dOut.disconnect(), 120);
        });
        break;
      }

      case 'riverLap': {
        // Quiet winter river current + irregular soft shoreline lapping washes
        attachChaoticNoise('brown', 'lowpass', spec.options.filterHz ?? 210, 0.65, 0.56, [
          [0.097, 36],
          [0.173, 22],
        ]);
        scheduleStochastic(1600, 4200, (activeGain) => {
          if (!this.ctx) return;
          const now = this.ctx.currentTime;
          const lap = this.ctx.createBufferSource();
          lap.buffer = this.getNoiseBuffer('pink');
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(360 + Math.random() * 180, now);
          bp.frequency.exponentialRampToValueAtTime(720 + Math.random() * 220, now + 0.28);
          bp.frequency.exponentialRampToValueAtTime(280, now + 0.72);
          bp.Q.value = 1.1;
          const lEnv = this.ctx.createGain();
          lEnv.gain.setValueAtTime(0.0001, now);
          lEnv.gain.linearRampToValueAtTime(activeGain * (0.08 + Math.random() * 0.06), now + 0.24);
          lEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
          const lOut = this.createPannedOutput(
            this.ctx,
            Math.max(-1, Math.min(1, pan + (Math.random() - 0.5) * 0.85)),
            0.26,
          );
          lap.connect(bp).connect(lEnv).connect(lOut.input);
          lap.start(now, Math.random() * 8.0, 0.95);
          this.scheduleTimeout(() => lOut.disconnect(), 1100);
        });
        break;
      }

      case 'oceanLap':
        attachChaoticNoise('brown', 'lowpass', spec.options.filterHz ?? 220, 0.7, 0.65, [
          [0.095, 78],
          [0.149, 40],
        ]);
        attachChaoticNoise('pink', 'lowpass', 540, 0.55, 0.26, [[0.095, 190]]);
        break;

      case 'fireCrackle': {
        // Warm uneven low flame rumble + truly irregular stochastic dry-wood ember pops
        attachChaoticNoise('brown', 'lowpass', spec.options.filterHz ?? 155, 0.65, 0.58, [
          [0.41, 28],
          [0.83, 18],
        ]);
        scheduleStochastic(110, 620, (activeGain) => {
          this.playEffect('fireCrack', {
            gain: activeGain * (0.32 + Math.random() * 0.45),
            pitch: 0.78 + Math.random() * 0.52,
            pan: Math.max(-1, Math.min(1, pan + (Math.random() - 0.5) * 0.35)),
          });
        });
        break;
      }

      case 'urbanHum': {
        // Distant muffled midnight city air bed (brown/pink filtered air + whisper-quiet mains transformer undertone)
        attachChaoticNoise('brown', 'lowpass', spec.options.filterHz ?? 145, 0.55, 0.62, [
          [0.053, 24],
        ]);
        attachChaoticNoise('pink', 'bandpass', 240, 0.6, 0.14, [[0.079, 45]]);
        const hum = ctx.createOscillator();
        const lp = ctx.createBiquadFilter();
        const hGain = ctx.createGain();
        hum.type = 'sine';
        hum.frequency.value = 50;
        lp.type = 'lowpass';
        lp.frequency.value = 95;
        hGain.gain.value = 0.045;
        hum.connect(lp).connect(hGain).connect(gainNode);
        hum.start();
        stops.push(() => {
          try {
            hum.stop();
          } catch {
            // ignore
          }
          hum.disconnect();
          lp.disconnect();
          hGain.disconnect();
        });
        break;
      }
    }

    this.activeLayers.set(spec.id, {
      id: spec.id,
      gainNode,
      targetGain,
      stop: () => {
        layerStopped = true;
        for (const fn of stops) fn();
        gainNode.disconnect();
        out.disconnect();
      },
    });
  }

  private async startFileLayer(spec: PendingAudioLoopSpec): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || !this.compressor) return;
    try {
      const response = await fetch(spec.url);
      if (!response.ok || this.disposed || !this.ctx) return;
      const data = await response.arrayBuffer();
      const buffer = await ctx.decodeAudioData(data);
      if (this.disposed || !this.pendingLayers.has(spec.id)) return;

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = spec.options.loop ?? true;

      const targetGain = Math.max(0, Math.min(2, spec.options.gain ?? 0.5));
      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(targetGain, ctx.currentTime);

      const out = this.createPannedOutput(ctx, spec.options.pan ?? 0, 0.15);
      src.connect(gainNode).connect(out.input);
      src.start();

      this.activeLayers.set(spec.id, {
        id: spec.id,
        gainNode,
        targetGain,
        stop: () => {
          try {
            src.stop();
          } catch {
            // ignore
          }
          src.disconnect();
          gainNode.disconnect();
          out.disconnect();
        },
      });
    } catch {
      // Fail silently if optional audio file is missing or offline
    }
  }

  private emit(): void {
    this.snapshot = {
      muted: this._muted,
      ready: this._ready,
      volume: this._volume,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }
}
