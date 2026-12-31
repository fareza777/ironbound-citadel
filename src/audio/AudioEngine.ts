import type { BiomeId } from '../types';

/**
 * Pure Non-Musical Web Audio API Engine.
 * Strictly ZERO musical instruments, ZERO melodies, ZERO pitched musical jingles/chords.
 * Uses only shaped ambient environmental airflow/water/steam noise and crisp tactile mechanical SFX.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private sfxGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private masterGain: GainNode | null = null;

  private ambientSource: AudioBufferSourceNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientLfo: OscillatorNode | null = null;
  private ambientLfoGain: GainNode | null = null;

  private sfxVolume = 0.72;
  private ambientVolume = 0.45;
  private systemMuted = false;
  private currentBiome: BiomeId = 'sandstone';
  private unlocked = false;
  private dripTimer = 0;

  public unlock(): void {
    if (this.unlocked && this.ctx && this.ctx.state === 'running') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.ambientGain = this.ctx.createGain();

      this.sfxGain.connect(this.masterGain);
      this.ambientGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createPinkNoiseBuffer(this.ctx, 3.0);
      this.applyVolumes();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    this.unlocked = true;
    if (!this.ambientSource) {
      this.startAmbientLoop(this.currentBiome);
    }
  }

  public setVolumes(sfx: number, ambient: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    this.ambientVolume = Math.max(0, Math.min(1, ambient));
    this.applyVolumes();
  }

  public setSystemMuted(muted: boolean): void {
    this.systemMuted = muted;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.systemMuted ? 0 : 1, now, 0.03);
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.03);
    this.ambientGain.gain.setTargetAtTime(this.ambientVolume * 0.22, now, 0.08);
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  public setBiomeAmbient(biome: BiomeId): void {
    this.currentBiome = biome;
    if (!this.ctx || !this.ambientFilter || !this.ambientLfo || !this.ambientLfoGain) return;
    const now = this.ctx.currentTime;
    if (biome === 'sandstone') {
      // Soft open desert stone-arch wind breeze
      this.ambientFilter.type = 'bandpass';
      this.ambientFilter.frequency.setTargetAtTime(420, now, 0.4);
      this.ambientFilter.Q.setTargetAtTime(1.4, now, 0.4);
      this.ambientLfo.frequency.setTargetAtTime(0.14, now, 0.4);
      this.ambientLfoGain.gain.setTargetAtTime(140, now, 0.4);
    } else if (biome === 'foundry') {
      // Distant industrial forge draft & low steam airflow
      this.ambientFilter.type = 'lowpass';
      this.ambientFilter.frequency.setTargetAtTime(240, now, 0.4);
      this.ambientFilter.Q.setTargetAtTime(0.9, now, 0.4);
      this.ambientLfo.frequency.setTargetAtTime(0.28, now, 0.4);
      this.ambientLfoGain.gain.setTargetAtTime(75, now, 0.4);
    } else if (biome === 'cistern') {
      // Hollow stone cavern airflow
      this.ambientFilter.type = 'bandpass';
      this.ambientFilter.frequency.setTargetAtTime(310, now, 0.4);
      this.ambientFilter.Q.setTargetAtTime(2.0, now, 0.4);
      this.ambientLfo.frequency.setTargetAtTime(0.11, now, 0.4);
      this.ambientLfoGain.gain.setTargetAtTime(60, now, 0.4);
    } else {
      // High-altitude obsidian wind draft
      this.ambientFilter.type = 'bandpass';
      this.ambientFilter.frequency.setTargetAtTime(580, now, 0.4);
      this.ambientFilter.Q.setTargetAtTime(1.8, now, 0.4);
      this.ambientLfo.frequency.setTargetAtTime(0.19, now, 0.4);
      this.ambientLfoGain.gain.setTargetAtTime(210, now, 0.4);
    }
  }

  private startAmbientLoop(biome: BiomeId): void {
    if (!this.ctx || !this.noiseBuffer || !this.ambientGain) return;
    try {
      this.ambientSource?.stop();
      this.ambientLfo?.stop();
    } catch {
      // ignore
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.type = 'sine';
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    src.connect(filter);
    filter.connect(this.ambientGain);

    this.ambientSource = src;
    this.ambientFilter = filter;
    this.ambientLfo = lfo;
    this.ambientLfoGain = lfoGain;

    this.setBiomeAmbient(biome);
    src.start();
    lfo.start();
  }

  public updateAmbient(dt: number): void {
    if (!this.ctx || this.systemMuted || this.ambientVolume <= 0.02) return;
    if (this.currentBiome === 'cistern' || this.currentBiome === 'foundry') {
      this.dripTimer -= dt;
      if (this.dripTimer <= 0) {
        this.dripTimer = this.currentBiome === 'cistern' ? 2.4 + Math.random() * 3.8 : 3.5 + Math.random() * 4.5;
        if (this.currentBiome === 'cistern') {
          this.playNoiseBurst(0.032, 1450, 2.8, 'bandpass', 0.05 * this.ambientVolume);
        } else {
          this.playNoiseBurst(0.22, 920, 1.2, 'highpass', 0.04 * this.ambientVolume);
        }
      }
    }
  }

  /** Helper: pure filtered noise burst (non-musical tactile transient). */
  private playNoiseBurst(
    duration: number,
    freqStart: number,
    q: number,
    filterType: BiquadFilterType,
    gainLevel: number,
    freqEnd?: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.noiseBuffer || !this.sfxGain || this.systemMuted || this.sfxVolume <= 0.01) return;
    const now = this.ctx.currentTime + delay;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, now);
    filter.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainLevel, now + Math.min(0.012, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    src.start(now, Math.random() * 1.5, duration + 0.02);
  }

  public playSwing(): void {
    this.playNoiseBurst(0.11, 1600, 1.1, 'bandpass', 0.36, 420);
  }

  public playHit(heavy = false): void {
    // Tactile iron/stone impact crunch + damped low air thud
    this.playNoiseBurst(heavy ? 0.14 : 0.085, heavy ? 520 : 860, 0.9, 'lowpass', heavy ? 0.62 : 0.42, 110);
    this.playNoiseBurst(0.045, 2200, 2.2, 'bandpass', heavy ? 0.32 : 0.22, 950);
  }

  public playShieldBlock(): void {
    // Crisp metallic clank transient (filtered noise only, no musical resonance)
    this.playNoiseBurst(0.06, 2600, 3.5, 'bandpass', 0.42, 1200);
    this.playNoiseBurst(0.09, 980, 1.8, 'bandpass', 0.32, 340, 0.01);
  }

  public playDash(): void {
    // Pneumatic air burst whoosh
    this.playNoiseBurst(0.16, 2200, 0.8, 'bandpass', 0.34, 480);
  }

  public playShoot(): void {
    // Mechanical spring snap + air release
    this.playNoiseBurst(0.055, 1900, 1.6, 'highpass', 0.26, 700);
    this.playNoiseBurst(0.07, 680, 1.1, 'bandpass', 0.24, 240);
  }

  public playHurt(): void {
    this.playNoiseBurst(0.18, 360, 0.7, 'lowpass', 0.58, 95);
    this.playNoiseBurst(0.09, 1300, 1.4, 'bandpass', 0.28, 420);
  }

  public playEnemyDie(): void {
    // Crumbling stone & rattling scrap metal
    this.playNoiseBurst(0.22, 720, 0.85, 'bandpass', 0.44, 150);
    this.playNoiseBurst(0.12, 1850, 1.8, 'highpass', 0.24, 650, 0.04);
  }

  public playBossTelegraph(): void {
    // Heavy pressurized steam-valve roar warning
    this.playNoiseBurst(0.32, 540, 1.2, 'bandpass', 0.48, 1280);
  }

  public playPickup(): void {
    // Two crisp brass mechanical ratchet clicks (zero pitch melody)
    this.playNoiseBurst(0.032, 2400, 2.4, 'bandpass', 0.28, 1600);
    this.playNoiseBurst(0.036, 3100, 2.2, 'bandpass', 0.25, 2200, 0.042);
  }

  public playDoorOpen(): void {
    // Heavy iron bolt unlatching & stone scrape
    this.playNoiseBurst(0.28, 380, 1.0, 'lowpass', 0.46, 140);
    this.playNoiseBurst(0.07, 1750, 2.0, 'bandpass', 0.28, 880, 0.05);
  }

  public playHazard(): void {
    this.playNoiseBurst(0.19, 1400, 1.1, 'highpass', 0.28, 620);
  }

  public playUiClick(): void {
    this.playNoiseBurst(0.025, 2200, 2.2, 'bandpass', 0.2, 1400);
  }

  public playStep(): void {
    this.playNoiseBurst(0.032, 520 + Math.random() * 160, 1.2, 'lowpass', 0.11, 180);
  }
}
