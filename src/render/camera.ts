import * as THREE from 'three';
import { CARDINAL_DIRS, SIGHTLINE_THETA, type Sightline } from '../core/types';

/** Exact isometric polar angle acos(1 / sqrt(3)) so (±1, 1, ±1) rays align to sub-pixel precision. */
export const ISO_PHI = Math.acos(1 / Math.sqrt(3));
export const PERSP_FOV_DEG = 56;
export const TAN_HALF_FOV = Math.tan(THREE.MathUtils.degToRad(PERSP_FOV_DEG * 0.5));
export const ALIGN_CAPTURE_RAD = 0.262; // ~15.0 deg magnetic capture & ghost preview zone
const SNAP_RELEASE_RAD = 0.29; // ~16.6 deg snap on pointer release
const NEAR = 1.0;
const FAR = 220;

export function shortestAngleDelta(from: number, to: number): number {
  let d = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function nearestSightlineFromTheta(theta: number): Sightline {
  let best: Sightline = 0;
  let bestDist = Infinity;
  for (const s of [0, 1, 2, 3] as const) {
    const dist = Math.abs(shortestAngleDelta(theta, SIGHTLINE_THETA[s]));
    if (dist < bestDist) {
      bestDist = dist;
      best = s;
    }
  }
  return best;
}

/** Horological 360ms easing with subtle 1.5% mechanical ratchet detent settle. */
function dollyDetentEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c1 = 0.65;
  const c3 = c1 + 1;
  return Math.min(1.015, 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2));
}

export interface CameraRigCallbacks {
  onOrbitSightline: (s: Sightline) => boolean;
  onDetentEnter?: (s: Sightline) => void;
  onBlockedUnlock?: () => void;
}

export class ProjectionCameraRig {
  readonly camera = new THREE.PerspectiveCamera(PERSP_FOV_DEG, 16 / 9, NEAR, FAR);
  readonly target = new THREE.Vector3(0, 0.6, 0);
  private desiredTarget = new THREE.Vector3(0, 0.6, 0);

  theta = SIGHTLINE_THETA[3];
  private desiredTheta = SIGHTLINE_THETA[3];
  phi = ISO_PHI;
  private desiredPhi = ISO_PHI;
  zoom = 1;
  private desiredZoom = 1;

  /** 0 = pure 52-deg Perspective, 1 = pure parallel Orthographic. */
  orthoBlend = 0;
  private blendStart = 0;
  private desiredBlend = 0;
  private blendProgress = 1;

  baseHalfHeight = 5.0;
  aspect = 16 / 9;
  wasDragging = false;

  private tugOffset = 0;
  private tugVel = 0;
  private lastDetentSightline: Sightline | null = null;
  private drag: {
    x: number;
    y: number;
    theta0: number;
    phi0: number;
    moved: boolean;
    blockedNotified: boolean;
  } | null = null;

  private readonly perspMat = new THREE.Matrix4();
  private readonly orthoMat = new THREE.Matrix4();

  constructor(
    canvas: HTMLElement,
    private readonly cb: CameraRigCallbacks,
  ) {
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.wasDragging = false;
      this.drag = {
        x: e.clientX,
        y: e.clientY,
        theta0: this.desiredTheta,
        phi0: this.desiredPhi,
        moved: false,
        blockedNotified: false,
      };
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      const distPx = Math.hypot(dx, dy);
      if (distPx > 6) {
        this.drag.moved = true;
        this.wasDragging = true;
      }
      if (!this.drag.moved) return;

      const rawTheta = this.drag.theta0 - dx * 0.0065;

      // Dragging past 18px while locked in Orthographic attempts smooth release back to Perspective
      if (this.desiredBlend > 0.5) {
        if (distPx > 18) {
          const nextS = nearestSightlineFromTheta(rawTheta - Math.sign(dx || 1) * 0.5);
          if (this.cb.onOrbitSightline(nextS)) {
            this.setTargetBlend(0);
            this.drag.theta0 = this.theta;
            this.drag.x = e.clientX;
            this.drag.y = e.clientY;
            this.desiredTheta = this.theta - dx * 0.002;
          } else if (!this.drag.blockedNotified) {
            this.drag.blockedNotified = true;
            this.triggerBlockedTug(dx >= 0 ? -1 : 1);
            this.cb.onBlockedUnlock?.();
          }
        }
        return;
      }

      const nearS = nearestSightlineFromTheta(rawTheta);
      const delta = shortestAngleDelta(rawTheta, SIGHTLINE_THETA[nearS]);
      const absD = Math.abs(delta);

      if (absD <= ALIGN_CAPTURE_RAD) {
        // Smooth magnetic detent damping inside the <=15 deg astrolabe capture zone
        const u = absD / ALIGN_CAPTURE_RAD;
        const damped = Math.sign(delta) * ALIGN_CAPTURE_RAD * (0.34 * u + 0.66 * u * u * u);
        this.desiredTheta = SIGHTLINE_THETA[nearS] - damped;
        const rawPhi = THREE.MathUtils.clamp(this.drag.phi0 - dy * 0.0045, 0.52, 1.32);
        this.desiredPhi = THREE.MathUtils.lerp(ISO_PHI, rawPhi, u * 0.55);

        if (this.lastDetentSightline !== nearS) {
          this.lastDetentSightline = nearS;
          this.cb.onOrbitSightline(nearS);
          this.cb.onDetentEnter?.(nearS);
        } else {
          this.cb.onOrbitSightline(nearS);
        }
      } else {
        this.lastDetentSightline = null;
        this.desiredTheta = rawTheta;
        this.desiredPhi = THREE.MathUtils.clamp(this.drag.phi0 - dy * 0.0045, 0.52, 1.32);
      }
    });

    window.addEventListener('pointerup', () => {
      if (this.drag?.moved && this.desiredBlend < 0.5) {
        const s = nearestSightlineFromTheta(this.desiredTheta);
        const diff = shortestAngleDelta(this.desiredTheta, SIGHTLINE_THETA[s]);
        if (Math.abs(diff) <= SNAP_RELEASE_RAD) {
          this.desiredTheta += diff;
          this.desiredPhi = ISO_PHI;
          this.cb.onOrbitSightline(s);
        }
      }
      this.drag = null;
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        this.desiredZoom = THREE.MathUtils.clamp(this.desiredZoom * (e.deltaY > 0 ? 1.07 : 0.93), 0.76, 1.32);
      },
      { passive: true },
    );
  }

  triggerBlockedTug(sign = 1) {
    this.tugVel = sign * 0.42;
  }

  private setTargetBlend(target: number) {
    if (Math.abs(this.desiredBlend - target) < 0.001) return;
    this.blendStart = this.orthoBlend;
    this.desiredBlend = target;
    this.blendProgress = 0;
  }

  /** Returns [nearestSightline, alignmentStrength 0..1] strictly gated to live camera angle <= 15 deg! */
  alignmentPreview(): { sightline: Sightline; strength: number } {
    const s = nearestSightlineFromTheta(this.theta);
    const dTheta = Math.abs(shortestAngleDelta(this.theta, SIGHTLINE_THETA[s]));
    const dPhi = Math.abs(this.phi - ISO_PHI);
    if (dTheta >= ALIGN_CAPTURE_RAD || dPhi >= 0.24) {
      return { sightline: s, strength: 0 };
    }
    const tFactor = 1 - dTheta / ALIGN_CAPTURE_RAD;
    const pFactor = 1 - dPhi / 0.24;
    return { sightline: s, strength: Math.pow(tFactor * pFactor, 1.2) };
  }

  frameChapter(center: THREE.Vector3, halfHeight: number, sightline: Sightline, instant = false) {
    this.desiredTarget.copy(center);
    this.baseHalfHeight = halfHeight;
    this.desiredTheta = SIGHTLINE_THETA[sightline];
    this.desiredPhi = ISO_PHI;
    this.desiredZoom = 1;
    this.blendStart = 0;
    this.desiredBlend = 0;
    this.blendProgress = 1;
    this.lastDetentSightline = sightline;
    if (instant) {
      this.target.copy(center);
      this.theta = this.desiredTheta;
      this.phi = ISO_PHI;
      this.zoom = 1;
      this.orthoBlend = 0;
      this.tugOffset = 0;
      this.tugVel = 0;
      this.update(0.016);
    }
  }

  syncState(sightline: Sightline, isOrtho: boolean, instant = false) {
    const targetAngle = SIGHTLINE_THETA[sightline];
    if (isOrtho) {
      this.desiredTheta = this.theta + shortestAngleDelta(this.theta, targetAngle);
      this.desiredPhi = ISO_PHI;
      this.desiredZoom = 1;
      this.setTargetBlend(1);
    } else {
      if (!this.drag?.moved) {
        this.desiredTheta = this.theta + shortestAngleDelta(this.theta, targetAngle);
        this.desiredPhi = ISO_PHI;
      }
      this.setTargetBlend(0);
    }
    if (instant) {
      this.theta = this.desiredTheta;
      this.phi = this.desiredPhi;
      this.orthoBlend = isOrtho ? 1 : 0;
      this.blendStart = this.orthoBlend;
      this.blendProgress = 1;
    }
  }

  setAspect(aspect: number) {
    this.aspect = Math.max(0.5, aspect);
  }

  /**
   * True Hitchcock Vertigo Dolly Zoom + Normalized Projection Matrix Blend:
   * Physically dollies camera along sightline from 52-deg FOV perspective out to long-focal parallel
   * while holding focal-plane halfHeight rock-steady and locking into exact Orthographic at s = 1.
   */
  update(dt: number) {
    const kAngle = Math.min(1, dt * 10.5);
    this.target.lerp(this.desiredTarget, kAngle);
    this.theta += shortestAngleDelta(this.theta, this.desiredTheta) * kAngle;
    this.phi += (this.desiredPhi - this.phi) * kAngle;
    this.zoom += (this.desiredZoom - this.zoom) * kAngle;

    // Damped spring for locked-phase elastic tug feedback
    this.tugVel += -this.tugOffset * 180 * dt;
    this.tugVel *= Math.exp(-14 * dt);
    this.tugOffset += this.tugVel * dt;

    if (this.blendProgress < 1) {
      this.blendProgress = Math.min(1, this.blendProgress + dt / 0.36);
      const eased = dollyDetentEase(this.blendProgress);
      this.orthoBlend = THREE.MathUtils.clamp(
        this.blendStart + (this.desiredBlend - this.blendStart) * eased,
        0,
        1,
      );
      if (this.blendProgress >= 1) this.orthoBlend = this.desiredBlend;
    }

    const portraitBoost = this.aspect < 1 ? 1 / Math.max(0.65, this.aspect) : 1;
    const halfH = this.baseHalfHeight * this.zoom * portraitBoost;
    const halfW = halfH * this.aspect;

    // Physical Hitchcock Dolly distance along sightline ray: 56-deg perspective -> 5.4x telephoto -> parallel ortho
    const distPersp = Math.max(7.6, halfH / TAN_HALF_FOV);
    const s = this.orthoBlend;
    const dollyDist = distPersp * (1 + s * 4.4);

    const sph = new THREE.Spherical(dollyDist, this.phi, this.theta + this.tugOffset);
    this.camera.position.setFromSpherical(sph).add(this.target);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();

    const nearScale = NEAR / dollyDist;
    this.perspMat.makePerspective(
      -halfW * nearScale,
      halfW * nearScale,
      halfH * nearScale,
      -halfH * nearScale,
      NEAR,
      FAR,
    );
    const pe = this.perspMat.elements;
    for (let i = 0; i < 16; i++) pe[i] /= dollyDist;

    this.orthoMat.makeOrthographic(-halfW, halfW, halfH, -halfH, NEAR, FAR);
    const oe = this.orthoMat.elements;
    const out = this.camera.projectionMatrix.elements;
    const mMix = s * s * (3 - 2 * s);
    for (let i = 0; i < 16; i++) out[i] = (1 - mMix) * pe[i] + mMix * oe[i];
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
  }

  screenToRay(ndcX: number, ndcY: number): THREE.Ray {
    const nearPt = new THREE.Vector3(ndcX, ndcY, -0.9)
      .applyMatrix4(this.camera.projectionMatrixInverse)
      .applyMatrix4(this.camera.matrixWorld);
    const farPt = new THREE.Vector3(ndcX, ndcY, 0.9)
      .applyMatrix4(this.camera.projectionMatrixInverse)
      .applyMatrix4(this.camera.matrixWorld);
    return new THREE.Ray(nearPt, farPt.sub(nearPt).normalize());
  }

  /** Maps screen input (rightX, upY) onto the 4 isometric world axes cleanly at any orbit angle. */
  worldDirFromScreen(rightX: number, upY: number): readonly [number, number] {
    const camRightX = Math.cos(this.theta);
    const camRightZ = -Math.sin(this.theta);
    const camFwdX = -Math.sin(this.theta);
    const camFwdZ = -Math.cos(this.theta);
    const bx = rightX * 0.92 + upY * 0.38;
    const by = -rightX * 0.38 + upY * 0.92;
    const wx = bx * camRightX + by * camFwdX;
    const wz = bx * camRightZ + by * camFwdZ;
    let best = CARDINAL_DIRS[0];
    let bestDot = -Infinity;
    for (const d of CARDINAL_DIRS) {
      const dot = d[0] * wx + d[1] * wz;
      if (dot > bestDot) {
        bestDot = dot;
        best = d;
      }
    }
    return best;
  }
}
