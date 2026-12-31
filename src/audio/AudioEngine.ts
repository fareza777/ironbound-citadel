import type { BiomeId } from '../types';

/**
 * Overhauled Cinema-Grade Non-Musical Web Audio API Engine.
 *
 * STRICT COMPLIANCE:
 * - ZERO musical instruments, ZERO melodies, ZERO pitched musical chords/fanfares/arpeggios.
 * - Uses only multi-layered filtered noise (white/pink/brown), damped non-pitched sub-air thuds,
 *   and natural environmental textures (sandstone wind, forge draft & embers, cavern airflow & water drips,
 *   high-altitude basalt wind) routed through a mastering DynamicsCompressorNode for rich tactile punch.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private pinkBuffer: AudioBuffer | null = null;
  private whiteBuffer: AudioBuffer | null = null;
  private brownBuffer: AudioBuffer | null = null;

  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;

  private ambLowSrc: AudioBufferSourceNode | null = null;
  private ambLowFilter: BiquadFilterNode | null = null;
  private ambHighSrc: AudioBufferSourceNode | null = null;
  private ambHighFilter: BiquadFilterNode | null = null;
  private ambLfo: OscillatorNode | null = null;
  private ambLfoGain: GainNode | null = null;

  private sfxVolume = 0.78;
  private ambientVolume = 0.48;
  private systemMuted = false;
  private currentBiome: BiomeId = 'sandstone';
  private unlocked = false;
  private envEventTimer = 1.2;

  public unlock(): void {
    if (this.unlocked && this.ctx && this.ctx.state === 'running') return;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-14, this.ctx.currentTime);
      this.compressor.knee.setValueAtTime(16, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(4.5, this.ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.004, this.ctx.currentTime);
      this.compressor.release.setValueAtTime(0.14, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.ambientGain = this.ctx.createGain();

      this.sfxGain.connect(this.compressor);
      this.ambientGain.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.whiteBuffer = this.createWhiteNoiseBuffer(this.ctx, 2.0);
      this.pinkBuffer = this.createPinkNoiseBuffer(this.ctx, 3.5);
      this.brownBuffer = this.createBrownNoiseBuffer(this.ctx, 4.0);
      this.applyVolumes();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    this.unlocked = true;
    if (!this.ambLowSrc) {
      this.startAmbientLayers(this.currentBiome);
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
    this.masterGain.gain.setTargetAtTime(this.systemMuted ? 0 : 1, now, 0.025);
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.025);
    this.ambientGain.gain.setTargetAtTime(this.ambientVolume * 0.28, now, 0.08);
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.05;
      b6 = w * 0.115926;
    }
    return buf;
  }

  private createBrownNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = Math.max(-1, Math.min(1, last * 3.4));
    }
    return buf;
  }

  public setBiomeAmbient(biome: BiomeId): void {
    this.currentBiome = biome;
    if (!this.ctx || !this.ambLowFilter || !this.ambHighFilter || !this.ambLfo || !this.ambLfoGain) return;
    const now = this.ctx.currentTime;
    if (biome === 'sandstone') {
      // Open sunlit stone breeze + soft sand whisper
      this.ambLowFilter.frequency.setTargetAtTime(190, now, 0.45);
      this.ambHighFilter.frequency.setTargetAtTime(520, now, 0.45);
      this.ambHighFilter.Q.setTargetAtTime(1.5, now, 0.45);
      this.ambLfo.frequency.setTargetAtTime(0.13, now, 0.45);
      this.ambLfoGain.gain.setTargetAtTime(170, now, 0.45);
    } else if (biome === 'foundry') {
      // Deep forge furnace draft + rhythmic steam hiss texture
      this.ambLowFilter.frequency.setTargetAtTime(145, now, 0.45);
      this.ambHighFilter.frequency.setTargetAtTime(340, now, 0.45);
      this.ambHighFilter.Q.setTargetAtTime(1.1, now, 0.45);
      this.ambLfo.frequency.setTargetAtTime(0.24, now, 0.45);
      this.ambLfoGain.gain.setTargetAtTime(95, now, 0.45);
    } else if (biome === 'cistern') {
      // Echoing stone aqueduct air draft
      this.ambLowFilter.frequency.setTargetAtTime(160, now, 0.45);
      this.ambHighFilter.frequency.setTargetAtTime(380, now, 0.45);
      this.ambHighFilter.Q.setTargetAtTime(2.2, now, 0.45);
      this.ambLfo.frequency.setTargetAtTime(0.1, now, 0.45);
      this.ambLfoGain.gain.setTargetAtTime(80, now, 0.45);
    } else {
      // Crisp high-altitude spire wind gusts
      this.ambLowFilter.frequency.setTargetAtTime(220, now, 0.45);
      this.ambHighFilter.frequency.setTargetAtTime(690, now, 0.45);
      this.ambHighFilter.Q.setTargetAtTime(1.9, now, 0.45);
      this.ambLfo.frequency.setTargetAtTime(0.21, now, 0.45);
      this.ambLfoGain.gain.setTargetAtTime(260, now, 0.45);
    }
  }

  private startAmbientLayers(biome: BiomeId): void {
    if (!this.ctx || !this.brownBuffer || !this.pinkBuffer || !this.ambientGain) return;
    try {
      this.ambLowSrc?.stop();
      this.ambHighSrc?.stop();
      this.ambLfo?.stop();
    } catch {
      // ignore
    }

    // Layer 1: Deep environmental room airflow bed (brown noise)
    const lowSrc = this.ctx.createBufferSource();
    lowSrc.buffer = this.brownBuffer;
    lowSrc.loop = true;
    const lowFilter = this.ctx.createBiquadFilter();
    lowFilter.type = 'lowpass';
    const lowGain = this.ctx.createGain();
    lowGain.gain.value = 0.55;
    lowSrc.connect(lowFilter);
    lowFilter.connect(lowGain);
    lowGain.connect(this.ambientGain);

    // Layer 2: Modulated breeze / stone air draft (pink noise)
    const highSrc = this.ctx.createBufferSource();
    highSrc.buffer = this.pinkBuffer;
    highSrc.loop = true;
    const highFilter = this.ctx.createBiquadFilter();
    highFilter.type = 'bandpass';
    const highGain = this.ctx.createGain();
    highGain.gain.value = 0.65;
    highSrc.connect(highFilter);
    highFilter.connect(highGain);
    highGain.connect(this.ambientGain);

    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    const lfoGain = this.ctx.createGain();
    lfo.connect(lfoGain);
    lfoGain.connect(highFilter.frequency);

    this.ambLowSrc = lowSrc;
    this.ambLowFilter = lowFilter;
    this.ambHighSrc = highSrc;
    this.ambHighFilter = highFilter;
    this.ambLfo = lfo;
    this.ambLfoGain = lfoGain;

    this.setBiomeAmbient(biome);
    lowSrc.start();
    highSrc.start();
    lfo.start();
  }

  public updateAmbient(dt: number): void {
    if (!this.ctx || this.systemMuted || this.ambientVolume <= 0.02) return;
    this.envEventTimer -= dt;
    if (this.envEventTimer > 0) return;

    if (this.currentBiome === 'sandstone') {
      // Soft charcoal ember crackle from courtyard braziers
      this.envEventTimer = 1.6 + Math.random() * 2.8;
      this.playNoise('white', 0.022, 3200 + Math.random() * 1200, 3.0, 'bandpass', 0.045 * this.ambientVolume);
    } else if (this.currentBiome === 'foundry') {
      // Distant steam valve exhale + mechanical gear click
      this.envEventTimer = 2.2 + Math.random() * 3.2;
      this.playNoise('pink', 0.28, 1200, 1.1, 'highpass', 0.055 * this.ambientVolume, 650);
    } else if (this.currentBiome === 'cistern') {
      // Natural echoing cavern water droplet transient (non-musical short impulse)
      this.envEventTimer = 1.8 + Math.random() * 3.0;
      this.playNoise('white', 0.026, 1750 + Math.random() * 500, 4.0, 'bandpass', 0.055 * this.ambientVolume, 980);
    } else {
      // High-altitude gust & obsidian ember crack
      this.envEventTimer = 2.4 + Math.random() * 3.4;
      this.playNoise('pink', 0.42, 900, 1.8, 'bandpass', 0.06 * this.ambientVolume, 460);
    }
  }

  private playNoise(
    kind: 'white' | 'pink' | 'brown',
    duration: number,
    freqStart: number,
    q: number,
    filterType: BiquadFilterType,
    gainLevel: number,
    freqEnd?: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.sfxGain || this.systemMuted || this.sfxVolume <= 0.01) return;
    const buf = kind === 'white' ? this.whiteBuffer : kind === 'brown' ? this.brownBuffer : this.pinkBuffer;
    if (!buf) return;

    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, now);
    filter.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(35, freqEnd), now + duration);
    }

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainLevel, now + Math.min(0.008, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now, Math.random() * Math.max(0.1, buf.duration - duration - 0.1), duration + 0.02);
  }

  /** Damped ultra-short percussive sub-air thud (non-musical kinetic punch, drops below 45Hz in 45ms). */
  private playAirThump(strength: number, duration = 0.065, delay = 0): void {
    if (!this.ctx || !this.brownBuffer || !this.sfxGain || this.systemMuted || this.sfxVolume <= 0.01) return;
    this.playNoise('brown', duration, 175, 0.9, 'lowpass', strength, 48, delay);
  }

  // ============== LAYERED TACTILE GAMEPLAY SFX ==============

  public playSwing(comboStep = 0): void {
    if (comboStep === 2) {
      // Heavy finisher broad-blade gale slice!
      this.playNoise('pink', 0.17, 1350, 0.95, 'bandpass', 0.52, 260);
      this.playNoise('white', 0.09, 2800, 1.4, 'highpass', 0.22, 950, 0.015);
      this.playAirThump(0.32, 0.07);
    } else if (comboStep === 1) {
      // Crisp backhand slice
      this.playNoise('pink', 0.11, 2100, 1.25, 'bandpass', 0.42, 540);
      this.playNoise('white', 0.055, 3400, 1.6, 'highpass', 0.14, 1400);
    } else {
      // Primary sabre air-whip
      this.playNoise('pink', 0.12, 1750, 1.15, 'bandpass', 0.44, 420);
      this.playNoise('white', 0.06, 2900, 1.5, 'highpass', 0.15, 1100);
    }
  }

  public playHit(heavy = false, crit = false): void {
    // Layer 1: Tactile kinetic body thump
    this.playAirThump(heavy || crit ? 0.78 : 0.5, heavy || crit ? 0.095 : 0.065);
    // Layer 2: Mid-band stone/plate armor crunch
    this.playNoise('pink', heavy ? 0.13 : 0.085, heavy ? 680 : 940, 1.0, 'bandpass', heavy ? 0.56 : 0.4, 160);
    // Layer 3: Crisp forged-steel contact crackle
    this.playNoise('white', crit ? 0.08 : 0.042, crit ? 3200 : 2500, 2.0, 'highpass', crit ? 0.42 : 0.24, 1100);
  }

  public playShieldBlock(): void {
    // Heavy dull metallic deflection clang + air knock
    this.playAirThump(0.42, 0.055);
    this.playNoise('white', 0.065, 2950, 3.6, 'bandpass', 0.45, 1250);
    this.playNoise('pink', 0.11, 1150, 2.2, 'bandpass', 0.36, 380, 0.01);
  }

  public playDash(): void {
    // Pressurized pneumatic air-jet release + crisp wind rush
    this.playAirThump(0.36, 0.06);
    this.playNoise('pink', 0.18, 2400, 0.85, 'bandpass', 0.42, 420);
    this.playNoise('white', 0.11, 3600, 1.2, 'highpass', 0.18, 1200, 0.01);
  }

  public playShoot(variant: 'dart' | 'bolt' | 'rivet' | 'hydro' | 'rail' = 'bolt'): void {
    if (variant === 'hydro') {
      this.playNoise('white', 0.11, 2200, 1.2, 'bandpass', 0.34, 720);
      this.playAirThump(0.26, 0.05);
    } else if (variant === 'rivet') {
      this.playAirThump(0.45, 0.06);
      this.playNoise('white', 0.05, 1850, 2.0, 'bandpass', 0.34, 640);
    } else if (variant === 'rail') {
      this.playNoise('white', 0.09, 3800, 1.8, 'highpass', 0.38, 1100);
      this.playAirThump(0.42, 0.055);
    } else {
      // Crisp mechanical spring-snap release
      this.playNoise('white', 0.045, 2300, 1.8, 'highpass', 0.28, 900);
      this.playNoise('pink', 0.075, 760, 1.2, 'bandpass', 0.26, 260);
    }
  }

  public playHurt(): void {
    this.playAirThump(0.82, 0.13);
    this.playNoise('brown', 0.18, 380, 0.8, 'lowpass', 0.56, 90);
    this.playNoise('white', 0.08, 1650, 1.6, 'bandpass', 0.28, 520);
  }

  public playCrateBreak(): void {
    this.playAirThump(0.42, 0.07);
    this.playNoise('white', 0.09, 1500, 1.3, 'bandpass', 0.38, 340);
    this.playNoise('pink', 0.14, 620, 1.0, 'lowpass', 0.36, 180, 0.025);
  }

  public playEnemyDie(isBoss = false): void {
    if (isBoss) {
      // Colossal mechanical collapse: deep rumble + bursting steam + scattering plates
      this.playAirThump(0.95, 0.28);
      this.playNoise('brown', 0.55, 320, 0.7, 'lowpass', 0.72, 70);
      this.playNoise('pink', 0.42, 1600, 1.1, 'bandpass', 0.46, 360, 0.06);
      this.playNoise('white', 0.22, 2600, 1.6, 'highpass', 0.32, 850, 0.14);
    } else {
      this.playAirThump(0.5, 0.09);
      this.playNoise('pink', 0.22, 760, 0.9, 'bandpass', 0.46, 160);
      this.playNoise('white', 0.11, 2100, 1.8, 'highpass', 0.24, 720, 0.035);
    }
  }

  public playBossTelegraph(): void {
    // Thunderous pressurized steam-boiler roar + grinding stone
    this.playNoise('brown', 0.34, 240, 1.0, 'lowpass', 0.52, 420);
    this.playNoise('pink', 0.36, 620, 1.3, 'bandpass', 0.48, 1480);
  }

  public playPickup(): void {
    // Crisp double brass-ratchet mechanical click-clack (non-musical)
    this.playNoise('white', 0.026, 2600, 2.5, 'bandpass', 0.32, 1800);
    this.playNoise('white', 0.032, 3400, 2.4, 'bandpass', 0.3, 2400, 0.04);
  }

  public playDoorOpen(): void {
    // Heavy stone-and-iron mechanical bolt unlatching & counterweight slide
    this.playAirThump(0.58, 0.12);
    this.playNoise('brown', 0.32, 360, 0.9, 'lowpass', 0.52, 120);
    this.playNoise('white', 0.065, 1900, 2.2, 'bandpass', 0.3, 950, 0.06);
    this.playNoise('white', 0.05, 2400, 2.4, 'bandpass', 0.24, 1400, 0.14);
  }

  public playHazard(): void {
    this.playNoise('white', 0.2, 1800, 1.1, 'highpass', 0.32, 650);
    this.playAirThump(0.28, 0.06);
  }

  public playUiClick(): void {
    // Crisp engraved brass detent click
    this.playNoise('white', 0.022, 2500, 2.6, 'bandpass', 0.24, 1500);
  }

  public playStep(biome: BiomeId = this.currentBiome): void {
    if (biome === 'foundry') {
      this.playNoise('white', 0.028, 1350 + Math.random() * 240, 2.2, 'bandpass', 0.12, 520);
    } else if (biome === 'cistern') {
      this.playNoise('pink', 0.036, 980 + Math.random() * 200, 1.5, 'bandpass', 0.13, 380);
    } else if (biome === 'obsidian') {
      this.playNoise('white', 0.024, 1750 + Math.random() * 300, 2.0, 'bandpass', 0.11, 700);
    } else {
      this.playNoise('pink', 0.034, 620 + Math.random() * 180, 1.3, 'lowpass', 0.13, 220);
    }
  }

  public playBarrelBlast(): void {
    // Pressurized steam-boiler detonation + shrapnel air burst (100% non-musical!)
    this.playAirThump(0.95, 0.24);
    this.playNoise('brown', 0.44, 340, 0.75, 'lowpass', 0.72, 65);
    this.playNoise('pink', 0.34, 1800, 0.9, 'bandpass', 0.52, 320, 0.02);
    this.playNoise('white', 0.18, 3100, 1.4, 'highpass', 0.35, 900, 0.04);
  }

  public playSkillCast(heroId: string): void {
    if (heroId === 'bastion') {
      this.playAirThump(0.92, 0.22);
      this.playNoise('brown', 0.34, 420, 0.9, 'lowpass', 0.65, 85);
      this.playNoise('white', 0.12, 2400, 2.2, 'bandpass', 0.38, 900, 0.02);
    } else if (heroId === 'engineer') {
      // Mechanical turret deploy ratchet & latch click-clunk!
      this.playAirThump(0.45, 0.07);
      this.playNoise('white', 0.04, 2600, 2.6, 'bandpass', 0.34, 1500);
      this.playNoise('white', 0.05, 3200, 2.2, 'bandpass', 0.32, 1900, 0.06);
      this.playNoise('pink', 0.12, 1100, 1.2, 'bandpass', 0.3, 420, 0.11);
    } else {
      // Rapid steel whirl / fan blade gale!
      this.playNoise('pink', 0.24, 1900, 1.0, 'bandpass', 0.52, 380);
      this.playNoise('white', 0.14, 3400, 1.5, 'highpass', 0.28, 1200, 0.02);
      this.playAirThump(0.38, 0.08);
    }
  }

  public playPillarStun(): void {
    // Crumbling heavy masonry + iron crunch
    this.playAirThump(0.95, 0.26);
    this.playNoise('brown', 0.48, 290, 0.8, 'lowpass', 0.72, 72);
    this.playNoise('pink', 0.35, 920, 1.0, 'bandpass', 0.48, 210, 0.04);
  }

  public playSynergyUnlock(): void {
    // Triple crisp brass clockwork gear engagement clicks (zero musical melody!)
    this.playNoise('white', 0.03, 2400, 2.5, 'bandpass', 0.34, 1600, 0.0);
    this.playNoise('white', 0.03, 3000, 2.5, 'bandpass', 0.34, 2000, 0.055);
    this.playNoise('white', 0.045, 3700, 2.2, 'bandpass', 0.38, 2400, 0.11);
    this.playAirThump(0.45, 0.09, 0.11);
  }
}
