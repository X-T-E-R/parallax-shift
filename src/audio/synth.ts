import type { Spectrum } from '../core/types';
import {
  playFovealLockBell,
  playRatchetClick,
  playStoneTap,
  playTone,
  playWeldClasp,
} from './foley';

// D Lydian frequencies (Hz) — luminous, horological, warm yet celestial
const AMBER_NOTES = [293.66, 369.99, 440.0, 493.88, 554.37, 659.25, 587.33, 440.0];
const CYAN_NOTES = [587.33, 880.0, 739.99, 1108.73, 987.77, 1318.51, 880.0, 1174.66];
const STEP_SEC = 0.52;

export class HorologyAudio {
  private ctx: AudioContext | null = null;
  private compressor!: DynamicsCompressorNode;
  private master!: GainNode;
  private reverb!: ConvolverNode;
  private amberBus!: GainNode;
  private amberFilter!: BiquadFilterNode;
  private cyanBus!: GainNode;
  private cyanFilter!: BiquadFilterNode;
  private schedulerId: number | null = null;
  private nextNoteTime = 0;
  private stepIdx = 0;
  private spectrum: Spectrum = 'amber';
  private overtoneOsc: OscillatorNode | null = null;
  private overtoneHarm: OscillatorNode | null = null;
  private overtoneGain: GainNode | null = null;
  private wasCaptureLocked = false;
  private prevProximity = 0;
  private motionHold = 0;
  overtoneFreqHz = 0;
  captureLocked = false;
  muted = false;

  constructor(initialMute = false) {
    this.muted = initialMute;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();

      // Master bus limiter/compressor prevents clipping across overlapping chimes & reverb tails
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.18;

      this.master = this.ctx.createGain();
      this.master.gain.value = 0.68;
      this.master.connect(this.compressor).connect(this.ctx.destination);

      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = this.buildImpulse(2.2);
      const revGain = this.ctx.createGain();
      revGain.gain.value = 0.36;
      this.reverb.connect(revGain).connect(this.master);

      this.amberBus = this.ctx.createGain();
      this.amberFilter = this.ctx.createBiquadFilter();
      this.amberFilter.type = 'lowpass';
      this.amberFilter.frequency.value = this.spectrum === 'amber' ? 2200 : 680;
      this.amberFilter.Q.value = 0.8;

      this.cyanBus = this.ctx.createGain();
      this.cyanFilter = this.ctx.createBiquadFilter();
      this.cyanFilter.type = 'lowpass';
      this.cyanFilter.frequency.value = this.spectrum === 'cyan' ? 4200 : 820;
      this.cyanFilter.Q.value = 1.1;

      this.amberBus.gain.value = this.spectrum === 'amber' ? 0.24 : 0.025;
      this.cyanBus.gain.value = this.spectrum === 'cyan' ? 0.23 : 0.025;

      this.amberBus.connect(this.amberFilter);
      this.amberFilter.connect(this.master);
      this.amberFilter.connect(this.reverb);

      this.cyanBus.connect(this.cyanFilter);
      this.cyanFilter.connect(this.reverb);
      this.cyanFilter.connect(this.master);

      // Continuous foveal sightline harmonic overtone voice (rises D5 -> A5 as seam converges)
      this.overtoneGain = this.ctx.createGain();
      this.overtoneGain.gain.value = 0;
      const otFilter = this.ctx.createBiquadFilter();
      otFilter.type = 'lowpass';
      otFilter.frequency.value = 2600;
      this.overtoneOsc = this.ctx.createOscillator();
      this.overtoneOsc.type = 'sine';
      this.overtoneOsc.frequency.value = 587.33;
      this.overtoneHarm = this.ctx.createOscillator();
      this.overtoneHarm.type = 'triangle';
      this.overtoneHarm.frequency.value = 880.0;
      const harmScale = this.ctx.createGain();
      harmScale.gain.value = 0.28;
      this.overtoneOsc.connect(otFilter);
      this.overtoneHarm.connect(harmScale).connect(otFilter);
      otFilter.connect(this.overtoneGain);
      this.overtoneGain.connect(this.reverb);
      this.overtoneGain.connect(this.master);
      this.overtoneOsc.start();
      this.overtoneHarm.start();

      this.nextNoteTime = this.ctx.currentTime + 0.05;
      this.startLookaheadScheduler();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private buildImpulse(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 2.9);
        data[i] = (Math.random() * 2 - 1) * env * 0.48;
      }
    }
    return buf;
  }

  /** Precision 25ms WebAudio lookahead clock — zero main-thread rhythm jitter. */
  private startLookaheadScheduler() {
    if (this.schedulerId !== null) return;
    this.schedulerId = window.setInterval(() => {
      if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      if (this.nextNoteTime < now - 0.1) this.nextNoteTime = now + 0.02;

      while (this.nextNoteTime < now + 0.12) {
        this.scheduleStep(this.nextNoteTime, this.stepIdx++);
        this.nextNoteTime += STEP_SEC;
      }
    }, 25);
  }

  private scheduleStep(t: number, rawIdx: number) {
    if (!this.ctx) return;
    const idx = rawIdx % AMBER_NOTES.length;
    // Amber Matter: warm celesta/marimba + subtle horological escapement tick-tock
    playTone(this.ctx, this.amberBus, AMBER_NOTES[idx], 'triangle', t, 0.3, 0.25);
    playTone(this.ctx, this.amberBus, idx % 2 === 0 ? 1480 : 1180, 'sine', t, 0.018, 0.045);
    if (idx % 4 === 0) playTone(this.ctx, this.amberBus, AMBER_NOTES[idx] * 0.5, 'sine', t, 0.88, 0.22);

    // Cyan Wave: crystalline glass-harp fifths & shimmering overtones
    playTone(this.ctx, this.cyanBus, CYAN_NOTES[idx], 'sine', t, 0.62, 0.16);
    if (idx % 2 === 0) {
      playTone(this.ctx, this.cyanBus, CYAN_NOTES[idx] * 0.5, 'sine', t + 0.035, 1.05, 0.14);
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (!m) this.unlock();
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.68, this.ctx.currentTime, 0.06);
    }
  }

  setSpectrum(spec: Spectrum) {
    this.spectrum = spec;
    if (!this.ctx || !this.amberBus) return;
    const now = this.ctx.currentTime;
    this.amberBus.gain.setTargetAtTime(spec === 'amber' ? 0.24 : 0.025, now, 0.2);
    this.cyanBus.gain.setTargetAtTime(spec === 'cyan' ? 0.23 : 0.025, now, 0.2);
    this.amberFilter.frequency.setTargetAtTime(spec === 'amber' ? 2300 : 680, now, 0.18);
    this.cyanFilter.frequency.setTargetAtTime(spec === 'cyan' ? 4200 : 820, now, 0.18);
  }

  /**
   * Rising foveal sightline harmonic overtone: glides upward from D5 (587.33 Hz) to A5 (880 Hz)
   * as camera orbit approaches a valid orthographic seam, snapping crisp gold bell at lock!
   */
  updateAlignmentOvertone(proximity: number, hasValidSeam: boolean, isOrtho: boolean, dt: number) {
    const active = !isOrtho && hasValidSeam && proximity > 0.04;
    const targetHz = active ? +(587.33 * Math.pow(1.5, proximity)).toFixed(2) : 0;
    const locked = active && proximity >= 0.88;
    const delta = Math.abs(proximity - this.prevProximity);
    this.prevProximity = proximity;

    if (delta > 0.0025 && active) {
      this.motionHold = 0.28;
    } else {
      this.motionHold = Math.max(0, this.motionHold - dt);
    }

    this.overtoneFreqHz = targetHz;
    if (locked && !this.wasCaptureLocked && this.motionHold > 0) {
      if (this.ctx && !this.muted && this.ctx.state === 'running') {
        playFovealLockBell(this.ctx, this.master, this.reverb);
      }
    }
    this.wasCaptureLocked = locked;
    this.captureLocked = locked;

    if (!this.ctx || !this.overtoneGain || !this.overtoneOsc || !this.overtoneHarm) return;
    const now = this.ctx.currentTime;
    if (active && this.motionHold > 0 && !this.muted && this.ctx.state === 'running') {
      this.overtoneOsc.frequency.setTargetAtTime(targetHz, now, 0.035);
      this.overtoneHarm.frequency.setTargetAtTime(targetHz * 1.5, now, 0.035);
      const gainTarget = locked ? 0.015 : 0.078 * proximity * Math.min(1, this.motionHold * 5);
      this.overtoneGain.gain.setTargetAtTime(gainTarget, now, 0.045);
    } else {
      this.overtoneGain.gain.setTargetAtTime(0, now, 0.06);
    }
  }

  orbitTick(hasWeld: boolean) {
    this.unlock();
    if (!this.ctx || this.muted) return;
    playRatchetClick(this.ctx, this.master, this.reverb, hasWeld);
  }

  blockedTap() {
    this.unlock();
    if (!this.ctx || this.muted) return;
    playStoneTap(this.ctx, this.master);
  }

  step(welded: boolean) {
    this.unlock();
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    playTone(this.ctx, this.master, welded ? 660 : 415, 'triangle', t, 0.085, 0.2);
    if (welded) {
      playTone(this.ctx, this.reverb, 987.77, 'sine', t + 0.025, 0.26, 0.2);
    }
  }

  shift(toOrtho: boolean, spec: Spectrum, weldCount: number) {
    this.unlock();
    this.setSpectrum(spec);
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    playTone(this.ctx, this.reverb, toOrtho ? 220 : 440, 'sine', t, 0.28, 0.22, toOrtho ? 440 : 220);
    if (toOrtho && weldCount > 0) {
      playWeldClasp(this.ctx, this.master, this.reverb, weldCount);
    }
  }

  prism(inverted: boolean) {
    this.unlock();
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const notes = inverted ? [587.33, 739.99, 880, 1174.66] : [1174.66, 880, 739.99, 587.33];
    notes.forEach((f, i) => playTone(this.ctx!, this.reverb, f, 'sine', t + i * 0.055, 0.42, 0.21));
  }

  turntable() {
    this.unlock();
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    playTone(this.ctx, this.master, 165, 'sawtooth', t, 0.12, 0.13, 112);
    playTone(this.ctx, this.reverb, 330, 'triangle', t + 0.06, 0.18, 0.19);
  }

  sealUnlock() {
    this.unlock();
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    [440, 554.37, 659.25, 880].forEach((f, i) =>
      playTone(this.ctx!, this.reverb, f, 'sine', t + i * 0.05, 0.58, 0.23),
    );
  }

  denied() {
    this.unlock();
    if (!this.ctx || this.muted) return;
    playTone(this.ctx, this.master, 190, 'triangle', this.ctx.currentTime, 0.11, 0.18, 138);
  }

  undo() {
    this.unlock();
    if (!this.ctx || this.muted) return;
    playTone(this.ctx, this.master, 520, 'sine', this.ctx.currentTime, 0.08, 0.14, 340);
  }

  meridianHint() {
    this.unlock();
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    playTone(this.ctx, this.reverb, 739.99, 'sine', t, 0.48, 0.16);
    playTone(this.ctx, this.reverb, 1108.73, 'sine', t + 0.07, 0.56, 0.14);
  }

  cloudAscent() {
    this.unlock();
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    playTone(this.ctx, this.reverb, 293.66, 'sine', t, 1.15, 0.18, 587.33);
    playTone(this.ctx, this.reverb, 440.0, 'sine', t + 0.14, 1.25, 0.15, 880.0);
  }

  /** Warm harmonic bell chord as broken ivory piers rise out of golden clouds in the 3D cold open. */
  astralIntroChord() {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const chord = [146.83, 220.0, 293.66, 369.99, 440.0, 587.33];
    chord.forEach((f, i) => {
      playTone(this.ctx!, this.reverb, f, i < 2 ? 'sine' : 'triangle', t + i * 0.085, 1.45, 0.16);
    });
  }

  /** Luminous golden weld chime when the cold-open camera cranes into the optical sweet spot. */
  opticalIntroChime() {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    playFovealLockBell(this.ctx, this.master, this.reverb);
    playWeldClasp(this.ctx, this.master, this.reverb, 1);
  }

  armillaryLock(stageIdx: 0 | 1 | 2) {
    this.unlock();
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    playRatchetClick(this.ctx, this.master, this.reverb, true);
    const chords: readonly (readonly number[])[] = [
      [293.66, 440.0],
      [369.99, 554.37],
      [587.33, 880.0, 1174.66],
    ];
    chords[stageIdx].forEach((f, i) =>
      playTone(this.ctx!, this.reverb, f, 'triangle', t + 0.04 + i * 0.055, 0.68, 0.22),
    );
  }

  win(finale: boolean) {
    this.unlock();
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const fan = finale
      ? [293.66, 369.99, 440, 587.33, 739.99, 880, 1174.66]
      : [440, 554.37, 659.25, 880];
    fan.forEach((f, i) => playTone(this.ctx!, this.reverb, f, 'triangle', t + i * 0.08, 0.85, 0.25));
  }
}
