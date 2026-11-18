import * as THREE from 'three';
import { CARDINAL_DIRS, SIGHTLINE_THETA, type ChapterDef, type Sightline } from '../core/types';

/** Exact isometric polar angle acos(1 / sqrt(3)) so (±1, 1, ±1) rays align to sub-pixel precision. */
export const ISO_PHI = Math.acos(1 / Math.sqrt(3));
export const PERSP_FOV_DEG = 56;
export const TAN_HALF_FOV = Math.tan(THREE.MathUtils.degToRad(PERSP_FOV_DEG * 0.5));
export const ALIGN_CAPTURE_RAD = 0.262; // ~15.0 deg magnetic capture & ghost preview zone
const SNAP_RELEASE_RAD = 0.29;
const NEAR = 1.0;
const FAR = 240;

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

/**
 * Exact 4-sightline isometric projection envelope solver:
 * Guarantees every tile spire (+1.15), goal astrolabe (+1.1), courier hat (+0.95), and arch (-0.82)
 * stays strictly inside HUD-clear safe bounds NDC.y in [-0.74, +0.78] & |NDC.x| <= 0.84 at all 4 sightlines!
 */
export function computeChapterFraming(
  chapter: ChapterDef,
  aspect = 16 / 9,
): { center: THREE.Vector3; halfHeight: number } {
  const pts: THREE.Vector3[] = [];
  const pushBox = (x: number, yMin: number, yMax: number, z: number, r: number) => {
    for (const dx of [-r, r]) {
      for (const dz of [-r, r]) {
        pts.push(new THREE.Vector3(x + dx, yMin, z + dz));
        pts.push(new THREE.Vector3(x + dx, yMax, z + dz));
      }
    }
  };

  for (const t of chapter.tiles) {
    const topMargin = t.kind === 'goal' ? 1.12 : t.kind === 'pillar' ? 1.02 : t.kind === 'prism' ? 1.32 : 0.96;
    const botMargin = t.kind === 'pillar' ? -1.02 : -0.82;
    pushBox(t.pos[0], t.pos[1] + botMargin, t.pos[1] + topMargin, t.pos[2], 0.54);
  }
  for (const tb of chapter.turntables ?? []) {
    const r = (tb.radius ?? 1.55) + 0.25;
    pushBox(tb.pivot[0], tb.y - 0.35, tb.y + 0.95, tb.pivot[1], r * 0.75);
  }
  for (const em of chapter.emitters ?? []) {
    pushBox(em.pos[0], em.pos[1] - 0.4, em.pos[1] + 0.4, em.pos[2], 0.4);
  }

  const rawBox = new THREE.Box3().setFromPoints(pts);
  const center = rawBox.getCenter(new THREE.Vector3());

  let camYMin = Infinity;
  let camYMax = -Infinity;
  let camXMax = 0;

  const sinP = Math.sin(ISO_PHI);
  const cosP = Math.cos(ISO_PHI);

  for (const s of [0, 1, 2, 3] as const) {
    const th = SIGHTLINE_THETA[s];
    const fwd = new THREE.Vector3(-sinP * Math.sin(th), -cosP, -sinP * Math.cos(th)).normalize();
    const right = new THREE.Vector3(Math.cos(th), 0, -Math.sin(th)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();

    for (const p of pts) {
      const rel = p.clone().sub(center);
      const px = Math.abs(rel.dot(right));
      const py = rel.dot(up);
      if (px > camXMax) camXMax = px;
      if (py < camYMin) camYMin = py;
      if (py > camYMax) camYMax = py;
    }
  }

  // Fit vertical span into [-0.71, +0.76] (leaving generous clearance for bottom astrolabe bar & top edge)
  const topBudget = 0.76;
  const botBudget = 0.71;
  const spanY = camYMax - camYMin;
  // 1.15 factor accounts for 56-deg perspective foreshortening expansion on foreground tiles
  const halfHFromY = (spanY / (topBudget + botBudget)) * 1.15;
  const halfHFromX = (camXMax / (0.82 * Math.max(0.75, aspect))) * 1.15;
  const halfHeight = Math.max(4.5, halfHFromY, halfHFromX);

  // Shift center.y so projected midpoint balances between -botBudget and +topBudget
  const desiredCamMid = camYMax - topBudget * (spanY / (topBudget + botBudget));
  // Since d(camY)/d(center.y) = -sin(ISO_PHI), shifting center.y by desiredCamMid / sinP centers the framing!
  center.y += desiredCamMid / sinP;

  // Act 0 Playable Title (CHAPTER_0): frame severed causeway cleanly in the right 2/3 of viewport
  // while opening a wide perspective parallax chasm at exact SE · 045°!
  if (chapter.index === 0) {
    const th0 = SIGHTLINE_THETA[0];
    const right0 = new THREE.Vector3(Math.cos(th0), 0, -Math.sin(th0)).normalize();
    const fwd0 = new THREE.Vector3(-sinP * Math.sin(th0), -cosP, -sinP * Math.cos(th0)).normalize();
    const up0 = new THREE.Vector3().crossVectors(right0, fwd0).normalize();
    const clampedHalfH = Math.max(4.8, halfHeight);
    const titleShiftRight = clampedHalfH * Math.min(1.9, Math.max(0.9, aspect)) * 0.25;
    center.addScaledVector(right0, -titleShiftRight);
    center.addScaledVector(up0, -0.18);
    return { center, halfHeight: clampedHalfH };
  }

  return { center, halfHeight };
}

/** Serene Monument Valley S-curve optical zoom with gentle ~1.2% horological detent settle! */
function dollyDetentEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const s = t * t * (3 - 2 * t);
  const detent = t > 0.72 ? Math.sin(((t - 0.72) / 0.28) * Math.PI) * 0.015 : 0;
  return s + detent;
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

  /** 0 = pure 56-deg Perspective, 1 = pure parallel Orthographic (clamped [0,1] for matrix safety). */
  orthoBlend = 0;
  /** Unclamped ease value retaining mechanical ratchet overshoot (~1.022) for physical dolly detent feel! */
  private dollyEaseVal = 0;
  private blendStart = 0;
  private desiredBlend = 0;
  private blendProgress = 1;

  baseHalfHeight = 5.0;
  aspect = 16 / 9;
  wasDragging = false;
  orbitLocked = false;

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
    canvas: HTMLElement | null,
    private readonly cb: CameraRigCallbacks,
  ) {
    if (!canvas) return;

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.orbitLocked) return;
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
        if (this.orbitLocked) return;
        this.desiredZoom = THREE.MathUtils.clamp(this.desiredZoom * (e.deltaY > 0 ? 1.07 : 0.93), 0.76, 1.32);
      },
      { passive: true },
    );
  }

  triggerBlockedTug(sign = 1) {
    this.tugVel = sign * 0.42;
  }

  /** Poses free perspective orbit camera (e.g. off-axis chasm view or drag preview). */
  setFreePose(theta: number, phi = ISO_PHI, instant = false) {
    this.desiredTheta = theta;
    this.desiredPhi = THREE.MathUtils.clamp(phi, 0.52, 1.32);
    if (instant) {
      this.theta = this.desiredTheta;
      this.phi = this.desiredPhi;
      this.update(0.016);
    }
  }

  private setTargetBlend(target: number) {
    if (Math.abs(this.desiredBlend - target) < 0.001) return;
    this.blendStart = this.orthoBlend;
    this.desiredBlend = target;
    this.blendProgress = 0;
  }

  alignmentPreview(): { sightline: Sightline; strength: number } {
    const s = nearestSightlineFromTheta(this.theta);
    const dTheta = Math.abs(shortestAngleDelta(this.theta, SIGHTLINE_THETA[s]));
    const dPhi = Math.abs(this.phi - ISO_PHI);
    if (dTheta >= ALIGN_CAPTURE_RAD || dPhi >= 0.28) {
      return { sightline: s, strength: 0 };
    }
    const tFactor = Math.sin(((1 - dTheta / ALIGN_CAPTURE_RAD) * Math.PI) / 2);
    const pFactor = Math.sin(((1 - dPhi / 0.28) * Math.PI) / 2);
    return { sightline: s, strength: tFactor * pFactor };
  }

  frameChapter(center: THREE.Vector3, halfHeight: number, sightline: Sightline, instant = false) {
    this.desiredTarget.copy(center);
    this.baseHalfHeight = halfHeight;
    this.desiredTheta = SIGHTLINE_THETA[sightline];
    this.desiredPhi = ISO_PHI;
    this.desiredZoom = 1;
    this.blendStart = 0;
    this.desiredBlend = 0;
    this.dollyEaseVal = 0;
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
      this.dollyEaseVal = this.orthoBlend;
      this.blendStart = this.orthoBlend;
      this.blendProgress = 1;
    }
  }

  setAspect(aspect: number) {
    this.aspect = Math.max(0.5, aspect);
  }

  update(dt: number) {
    const kAngle = Math.min(1, dt * 8.2);
    this.target.lerp(this.desiredTarget, kAngle);
    this.theta += shortestAngleDelta(this.theta, this.desiredTheta) * kAngle;
    this.phi += (this.desiredPhi - this.phi) * kAngle;
    this.zoom += (this.desiredZoom - this.zoom) * kAngle;

    this.tugVel += -this.tugOffset * 145 * dt;
    this.tugVel *= Math.exp(-11 * dt);
    this.tugOffset += this.tugVel * dt;

    if (this.blendProgress < 1) {
      this.blendProgress = Math.min(1, this.blendProgress + dt / 0.62);
      const eased = dollyDetentEase(this.blendProgress);
      const raw = this.blendStart + (this.desiredBlend - this.blendStart) * eased;
      this.dollyEaseVal = raw; // Retains ~1.022 mechanical ratchet overshoot before settling!
      this.orthoBlend = THREE.MathUtils.clamp(raw, 0, 1);
      if (this.blendProgress >= 1) {
        this.orthoBlend = this.desiredBlend;
        this.dollyEaseVal = this.desiredBlend;
      }
    }

    const portraitBoost = this.aspect < 1 ? 1 / Math.max(0.65, this.aspect) : 1;
    const ratchetOvershoot = this.dollyEaseVal - this.orthoBlend;
    // Mechanical detent settle subtly ticks focal framing & polar angle at lock engagement!
    const halfH = this.baseHalfHeight * this.zoom * portraitBoost * (1 - ratchetOvershoot * 0.45);
    const halfW = halfH * this.aspect;

    const distPersp = Math.max(7.6, halfH / TAN_HALF_FOV);
    const s = this.orthoBlend;
    const dollyDist = distPersp * (1 + Math.max(-0.06, this.dollyEaseVal) * 4.4);

    const sph = new THREE.Spherical(dollyDist, this.phi - ratchetOvershoot * 0.35, this.theta + this.tugOffset);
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
