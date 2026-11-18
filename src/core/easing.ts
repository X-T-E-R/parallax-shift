/**
 * Pure S-curve easing & stateful tween primitives.
 * Eliminates first-order exponential `x += (target - x) * dt * k` Frame-1 velocity spikes
 * in favor of serene, symmetrical Monument Valley `cubicInOut` motion.
 */

export function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

export function smoothstep01(t: number): number {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
}

export function cubicOut(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

export function cubicInOut(t: number): number {
  const u = clamp01(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function shortestAngleRad(from: number, to: number): number {
  let d = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class ScalarTween {
  value: number;
  target: number;
  private start: number;
  private elapsed: number;
  private duration: number;

  constructor(initial = 0, private readonly defaultDuration = 1.1) {
    this.value = initial;
    this.target = initial;
    this.start = initial;
    this.duration = Math.max(0.001, defaultDuration);
    this.elapsed = this.duration;
  }

  get active(): boolean {
    return this.elapsed < this.duration;
  }

  snap(val: number) {
    this.value = val;
    this.target = val;
    this.start = val;
    this.elapsed = this.duration;
  }

  setTarget(nextTarget: number, duration = this.defaultDuration) {
    if (Math.abs(nextTarget - this.target) <= 1e-5) return;
    this.start = this.value;
    this.target = nextTarget;
    this.duration = Math.max(0.001, duration);
    this.elapsed = 0;
  }

  update(dt: number): number {
    if (this.elapsed >= this.duration) {
      this.value = this.target;
      return this.value;
    }
    this.elapsed = Math.min(this.duration, this.elapsed + Math.max(0, dt));
    const u = cubicInOut(this.elapsed / this.duration);
    this.value = this.start + (this.target - this.start) * u;
    if (this.elapsed >= this.duration) this.value = this.target;
    return this.value;
  }
}

export class AngleTween {
  value: number;
  target: number;
  private start: number;
  private delta: number;
  private elapsed: number;
  private duration: number;

  constructor(initialRad = 0, private readonly defaultDuration = 1.15) {
    this.value = initialRad;
    this.target = initialRad;
    this.start = initialRad;
    this.delta = 0;
    this.duration = Math.max(0.001, defaultDuration);
    this.elapsed = this.duration;
  }

  snap(rad: number) {
    this.value = rad;
    this.target = rad;
    this.start = rad;
    this.delta = 0;
    this.elapsed = this.duration;
  }

  setTarget(nextRad: number, duration = this.defaultDuration) {
    const diffToCurrentTarget = shortestAngleRad(this.target, nextRad);
    if (Math.abs(diffToCurrentTarget) <= 1e-5) return;
    this.start = this.value;
    this.delta = shortestAngleRad(this.value, nextRad);
    this.target = this.value + this.delta;
    this.duration = Math.max(0.001, duration);
    this.elapsed = 0;
  }

  update(dt: number): number {
    if (this.elapsed >= this.duration) {
      this.value = this.target;
      return this.value;
    }
    this.elapsed = Math.min(this.duration, this.elapsed + Math.max(0, dt));
    const u = cubicInOut(this.elapsed / this.duration);
    this.value = this.start + this.delta * u;
    if (this.elapsed >= this.duration) this.value = this.target;
    return this.value;
  }
}
