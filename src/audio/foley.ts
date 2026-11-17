/**
 * Procedural horological & mechanical foley primitives routed into the master compressor/reverb buses.
 */
export function playTone(
  ctx: AudioContext,
  dest: AudioNode,
  freq: number,
  type: OscillatorType,
  when: number,
  dur: number,
  peak: number,
  glideTo?: number,
) {
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, when);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, when + dur);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(6200, freq * 3.6), when);

  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(peak, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);

  osc.connect(filter).connect(gain).connect(dest);
  osc.start(when);
  osc.stop(when + dur + 0.02);
}

export function playRatchetClick(
  ctx: AudioContext,
  dryDest: AudioNode,
  wetDest: AudioNode,
  hasWeld: boolean,
) {
  const t = ctx.currentTime;
  // Crisp brass escapement pawl transient
  playTone(ctx, dryDest, 980, 'triangle', t, 0.032, 0.14, 420);
  playTone(ctx, dryDest, 2100, 'sine', t + 0.004, 0.022, 0.08, 1200);
  if (hasWeld) {
    // Luminous harmonic alignment bell when entering a weld-ready 15-deg sightline notch
    playTone(ctx, wetDest, 880, 'sine', t + 0.015, 0.28, 0.16);
    playTone(ctx, wetDest, 1318.51, 'sine', t + 0.045, 0.34, 0.13);
  }
}

export function playWeldClasp(
  ctx: AudioContext,
  dryDest: AudioNode,
  wetDest: AudioNode,
  weldCount: number,
) {
  const t = ctx.currentTime;
  playTone(ctx, dryDest, 310, 'triangle', t + 0.03, 0.07, 0.2, 185);
  const chord = weldCount > 1 ? [587.33, 880.0, 1174.66] : [587.33, 880.0];
  chord.forEach((f, idx) => {
    playTone(ctx, wetDest, f, 'sine', t + 0.05 + idx * 0.045, 0.38, 0.2);
  });
}

export function playStoneTap(ctx: AudioContext, dryDest: AudioNode) {
  const t = ctx.currentTime;
  playTone(ctx, dryDest, 240, 'sine', t, 0.065, 0.14, 135);
}
