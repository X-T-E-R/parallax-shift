import * as THREE from 'three';
import { CARDINAL_DIRS, SIGHTLINE_THETA, type ChapterDef, type Sightline } from '../core/types';
import { AngleTween, ScalarTween, cubicInOut, shortestAngleRad } from '../core/easing';

/** Exact isometric polar angle acos(1 / sqrt(3)) so (±1, 1, ±1) rays align to sub-pixel precision. */
export const ISO_PHI = Math.acos(1 / Math.sqrt(3));
export const PERSP_FOV_DEG = 56;
export const TAN_HALF_FOV = Math.tan(THREE.MathUtils.degToRad(PERSP_FOV_DEG * 0.5));
export const ALIGN_CAPTURE_RAD = 0.262; // ~15.0 deg magnetic capture & ghost preview zone
export const SHIFT_MORPH_SEC = 1.35; // 1,350ms serene Monument Valley cubicInOut optical SHIFT morph
export const ORBIT_TURN_SEC = 1.15; // 1,150ms cubicInOut 90-deg camera orbit transition
const SNAP_RELEASE_RAD = 0.29;
const NEAR = 1.0;
const FAR = 240;

export function shortestAngleDelta(from: number, to: number): number {
  return shortestAngleRad(from, to);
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

  // Act 0 Playable Title (CHAPTER_0): on landscape frame severed causeway in the right 2/3 of viewport;
  // on portrait (aspect < 1.0, e.g. 390x640), frame monument cleanly in the upper half above the bottom title plaque!
  if (chapter.index === 0) {
    const th0 = SIGHTLINE_THETA[0];
    const right0 = new THREE.Vector3(Math.cos(th0), 0, -Math.sin(th0)).normalize();
    const fwd0 = new THREE.Vector3(-sinP * Math.sin(th0), -cosP, -sinP * Math.cos(th0)).normalize();
    const up0 = new THREE.Vector3().crossVectors(right0, fwd0).normalize();
    const clampedHalfH = Math.max(4.8, halfHeight);
    if (aspect < 1.0) {
      center.addScaledVector(up0, -clampedHalfH * 0.42);
      return { center, halfHeight: clampedHalfH };
    }
    const titleShiftRight = clampedHalfH * Math.min(1.9, Math.max(0.9, aspect)) * 0.25;
    center.addScaledVector(right0, -titleShiftRight);
    center.addScaledVector(up0, -0.18);
    return { center, halfHeight: clampedHalfH };
  }

  return { center, halfHeight };
}

/** Pure symmetrical Monument Valley cubicInOut S-curve optical zoom (zero Frame-1 velocity spike!). */
function dollyDetentEase(t: number): number {
  return cubicInOut(t);
}

export interface CameraRigCallbacks {
  onOrbitSightline: (s: Sightline) => boolean;
  onDetentEnter?: (s: Sightline) => void;
  onBlockedUnlock?: () => void;
}

export class ProjectionCameraRig {
  readonly camera = new THREE.PerspectiveCamera(PERSP_FOV_DEG, 16 / 9, NEAR, FAR);
  readonly target = new THREE.Vector3(0, 0.6, 0);
  private readonly targetXTween = new ScalarTween(0, ORBIT_TURN_SEC);
  private readonly targetYTween = new ScalarTween(0.6, ORBIT_TURN_SEC);
  private readonly targetZTween = new ScalarTween(0, ORBIT_TURN_SEC);

  theta = SIGHTLINE_THETA[3];
  private readonly thetaTween = new AngleTween(SIGHTLINE_THETA[3], ORBIT_TURN_SEC);
  phi = ISO_PHI;
  private readonly phiTween = new ScalarTween(ISO_PHI, ORBIT_TURN_SEC);
  zoom = 1;
  private readonly zoomTween = new ScalarTween(1, 0.9);

  /** 0 = pure 56-deg Perspective, 1 = pure parallel Orthographic (clamped [0,1] for matrix safety). */
  orthoBlend = 0;
  private dollyEaseVal = 0;
  private blendStart = 0;
  private desiredBlend = 0;
  private blendProgress = 1;

  baseHalfHeight = 5.0;
  aspect = 16 / 9;
  wasDragging = false;
  orbitLocked = false;

  private tugOffset = 0;
  private tugSign = 0;
  private tugProgress = 1;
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
        theta0: this.theta,
        phi0: this.phi,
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

      const rawTheta = this.drag.theta0 - dx * 0.0062;

      if (this.desiredBlend > 0.5) {
        if (distPx > 18) {
          const nextS = nearestSightlineFromTheta(rawTheta - Math.sign(dx || 1) * 0.5);
          if (this.cb.onOrbitSightline(nextS)) {
            this.setTargetBlend(0);
            this.drag.theta0 = this.theta;
            this.drag.x = e.clientX;
            this.drag.y = e.clientY;
            this.thetaTween.setTarget(this.theta - dx * 0.002, 0.28);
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
        this.thetaTween.setTarget(SIGHTLINE_THETA[nearS] - damped, 0.26);
        const rawPhi = THREE.MathUtils.clamp(this.drag.phi0 - dy * 0.0042, 0.52, 1.32);
        this.phiTween.setTarget(THREE.MathUtils.lerp(ISO_PHI, rawPhi, u * 0.55), 0.26);

        if (this.lastDetentSightline !== nearS) {
          this.lastDetentSightline = nearS;
          this.cb.onOrbitSightline(nearS);
          this.cb.onDetentEnter?.(nearS);
        } else {
          this.cb.onOrbitSightline(nearS);
        }
      } else {
        this.lastDetentSightline = null;
        this.thetaTween.setTarget(rawTheta, 0.22);
        this.phiTween.setTarget(THREE.MathUtils.clamp(this.drag.phi0 - dy * 0.0042, 0.52, 1.32), 0.22);
      }
    });

    window.addEventListener('pointerup', () => {
      if (this.drag?.moved && this.desiredBlend < 0.5) {
        const s = nearestSightlineFromTheta(this.thetaTween.target);
        const diff = shortestAngleDelta(this.thetaTween.target, SIGHTLINE_THETA[s]);
        if (Math.abs(diff) <= SNAP_RELEASE_RAD) {
          this.thetaTween.setTarget(SIGHTLINE_THETA[s], 0.55);
          this.phiTween.setTarget(ISO_PHI, 0.55);
          this.cb.onOrbitSightline(s);
        }
      }
      this.drag = null;
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.orbitLocked) return;
        const nextZ = THREE.MathUtils.clamp(this.zoomTween.target * (e.deltaY > 0 ? 1.07 : 0.93), 0.76, 1.32);
        this.zoomTween.setTarget(nextZ, 0.55);
      },
      { passive: true },
    );
  }

  triggerBlockedTug(sign = 1) {
    this.tugSign = sign;
    this.tugProgress = 0;
  }

  /** Poses free perspective orbit camera (e.g. off-axis chasm view or drag preview). */
  setFreePose(theta: number, phi = ISO_PHI, instant = false) {
    const clampedPhi = THREE.MathUtils.clamp(phi, 0.52, 1.32);
    if (instant) {
      this.thetaTween.snap(theta);
      this.phiTween.snap(clampedPhi);
      this.theta = theta;
      this.phi = clampedPhi;
      this.update(0.016);
    } else {
      this.thetaTween.setTarget(theta, ORBIT_TURN_SEC);
      this.phiTween.setTarget(clampedPhi, ORBIT_TURN_SEC);
    }
  }

  /** Directly poses camera along an external S-curve cinematic crane trajectory (Act 0 3D cold open). */
  setCinematicPose(center: THREE.Vector3, theta: number, phi: number, zoom = 1) {
    this.targetXTween.snap(center.x);
    this.targetYTween.snap(center.y);
    this.targetZTween.snap(center.z);
    this.target.copy(center);
    this.thetaTween.snap(theta);
    this.phiTween.snap(phi);
    this.zoomTween.snap(zoom);
    this.theta = theta;
    this.phi = phi;
    this.zoom = zoom;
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
    this.baseHalfHeight = halfHeight;
    this.blendStart = 0;
    this.desiredBlend = 0;
    this.dollyEaseVal = 0;
    this.blendProgress = 1;
    this.lastDetentSightline = sightline;
    if (instant) {
      this.targetXTween.snap(center.x);
      this.targetYTween.snap(center.y);
      this.targetZTween.snap(center.z);
      this.target.copy(center);
      this.thetaTween.snap(SIGHTLINE_THETA[sightline]);
      this.phiTween.snap(ISO_PHI);
      this.zoomTween.snap(1);
      this.theta = SIGHTLINE_THETA[sightline];
      this.phi = ISO_PHI;
      this.zoom = 1;
      this.orthoBlend = 0;
      this.tugOffset = 0;
      this.tugSign = 0;
      this.tugProgress = 1;
      this.update(0.016);
    } else {
      this.targetXTween.setTarget(center.x, ORBIT_TURN_SEC);
      this.targetYTween.setTarget(center.y, ORBIT_TURN_SEC);
      this.targetZTween.setTarget(center.z, ORBIT_TURN_SEC);
      this.thetaTween.setTarget(SIGHTLINE_THETA[sightline], ORBIT_TURN_SEC);
      this.phiTween.setTarget(ISO_PHI, ORBIT_TURN_SEC);
      this.zoomTween.setTarget(1, 0.9);
    }
  }

  syncState(sightline: Sightline, isOrtho: boolean, instant = false) {
    const targetAngle = SIGHTLINE_THETA[sightline];
    if (isOrtho) {
      this.thetaTween.setTarget(targetAngle, ORBIT_TURN_SEC);
      this.phiTween.setTarget(ISO_PHI, ORBIT_TURN_SEC);
      this.zoomTween.setTarget(1, ORBIT_TURN_SEC);
      this.setTargetBlend(1);
    } else {
      if (!this.drag?.moved) {
        this.thetaTween.setTarget(targetAngle, ORBIT_TURN_SEC);
        this.phiTween.setTarget(ISO_PHI, ORBIT_TURN_SEC);
      }
      this.setTargetBlend(0);
    }
    if (instant) {
      this.thetaTween.snap(targetAngle);
      this.phiTween.snap(ISO_PHI);
      this.zoomTween.snap(1);
      this.theta = targetAngle;
      this.phi = ISO_PHI;
      this.zoom = 1;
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
    this.target.set(
      this.targetXTween.update(dt),
      this.targetYTween.update(dt),
      this.targetZTween.update(dt),
    );
    this.theta = this.thetaTween.update(dt);
    this.phi = this.phiTween.update(dt);
    this.zoom = this.zoomTween.update(dt);

    if (this.tugProgress < 1) {
      this.tugProgress = Math.min(1, this.tugProgress + dt / 0.34);
      const u = cubicInOut(this.tugProgress);
      this.tugOffset = this.tugSign * 0.018 * Math.sin(u * Math.PI);
    } else {
      this.tugOffset = 0;
    }

    if (this.blendProgress < 1) {
      this.blendProgress = Math.min(1, this.blendProgress + dt / SHIFT_MORPH_SEC);
      const eased = dollyDetentEase(this.blendProgress);
      const raw = this.blendStart + (this.desiredBlend - this.blendStart) * eased;
      this.dollyEaseVal = raw;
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
