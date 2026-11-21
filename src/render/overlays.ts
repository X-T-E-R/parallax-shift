import * as THREE from 'three';
import { SIGHTLINE_RAYS, vecKey, type ChapterDef, type GameState, type Sightline, type Vec3 } from '../core/types';
import {
  computeWeldsForSightline,
  findBeamInterceptorTwin,
  findEclipsingPillar,
  resolveTiles,
} from '../core/topology';
import type { Palette } from './materials';

const CHANNEL_GEO = new THREE.BoxGeometry(0.078, 0.014, 0.88);
const KINTSUGI_VEIN_GEO = new THREE.BoxGeometry(0.024, 0.024, 0.155);
const CLASP_RIVET_GEO = new THREE.CylinderGeometry(0.056, 0.068, 0.032, 8);
const GHOST_SEAM_GEO = new THREE.BoxGeometry(0.068, 0.024, 0.15);
const GHOST_CORNER_GEO = new THREE.BoxGeometry(0.14, 0.024, 0.038);
const UMBRA_TILE_GEO = new THREE.PlaneGeometry(0.82, 0.82);
UMBRA_TILE_GEO.rotateX(-Math.PI / 2);

function foregroundAnchor(fromPos: Vec3, toPos: Vec3, dir: readonly [number, number], ray: Vec3) {
  const dFrom = fromPos[0] * ray[0] + fromPos[1] * ray[1] + fromPos[2] * ray[2];
  const dTo = toPos[0] * ray[0] + toPos[1] * ray[1] + toPos[2] * ray[2];
  if (dFrom >= dTo) {
    return new THREE.Vector3(fromPos[0] + dir[0] * 0.495, fromPos[1] + 0.01, fromPos[2] + dir[1] * 0.495);
  }
  return new THREE.Vector3(toPos[0] - dir[0] * 0.495, toPos[1] + 0.01, toPos[2] - dir[1] * 0.495);
}

function makeTubeBetween(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, mat: THREE.Material) {
  const len = Math.max(0.05, a.distanceTo(b));
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, len, 8), mat);
  m.position.copy(a).lerp(b, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

/**
 * Rebuilds 100% depth-tested 6-segment Kintsugi weld seams, <=15 deg golden 3D ghost bridges,
 * and Sentinel vermilion-gold beams / tight solar-eclipse prominence + real-tile umbra medallions.
 */
export function rebuildStageOverlays(
  weldOverlay: THREE.Group,
  ghostOverlay: THREE.Group,
  laserGroup: THREE.Group,
  palette: Palette,
  chapter: ChapterDef,
  state: GameState,
  resolved: ReturnType<typeof resolveTiles>,
  previewSightline: Sightline,
) {
  weldOverlay.clear();
  ghostOverlay.clear();
  laserGroup.clear();

  const targetSightline = state.isOrtho ? state.sightline : previewSightline;
  const ray = SIGHTLINE_RAYS[targetSightline];
  const welds = computeWeldsForSightline(chapter, state, targetSightline, true);
  const seenPairs = new Set<string>();

  for (const w of welds) {
    const key = w.fromId < w.toId ? `${w.fromId}:${w.toId}` : `${w.toId}:${w.fromId}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);

    const anchor = foregroundAnchor(w.fromPos, w.toPos, w.dir, ray);
    const alongZ = w.dir[1] !== 0;

    if (state.isOrtho) {
      const grp = new THREE.Group();
      grp.position.copy(anchor);
      if (alongZ) grp.rotation.y = Math.PI / 2;

      grp.add(new THREE.Mesh(CHANNEL_GEO, palette.weldChannel));

      // 6-segment fine zig-zag Kintsugi golden fracture vein centered on the stone joint
      const veins = [
        { z: -0.325, x: -0.008, rot: 0.14 },
        { z: -0.195, x: 0.009, rot: -0.16 },
        { z: -0.065, x: -0.007, rot: 0.12 },
        { z: 0.065, x: 0.008, rot: -0.15 },
        { z: 0.195, x: -0.009, rot: 0.17 },
        { z: 0.325, x: 0.006, rot: -0.13 },
      ];
      for (const seg of veins) {
        const vein = new THREE.Mesh(KINTSUGI_VEIN_GEO, palette.kintsugiGold);
        vein.position.set(seg.x, 0.008, seg.z);
        vein.rotation.y = seg.rot;
        grp.add(vein);
      }

      // Octagonal brass gear-rivet clasps locking both ends of the welded joint
      for (const side of [-1, 1]) {
        const clasp = new THREE.Mesh(CLASP_RIVET_GEO, palette.brass);
        clasp.position.set(0, 0.018, side * 0.415);
        clasp.name = side < 0 ? 'claspL' : 'claspR';
        grp.add(clasp);
      }
      weldOverlay.add(grp);
    } else {
      const pA = new THREE.Vector3(
        w.fromPos[0] + w.dir[0] * 0.48,
        w.fromPos[1] + 0.016,
        w.fromPos[2] + w.dir[1] * 0.48,
      );
      const pB = new THREE.Vector3(
        w.toPos[0] - w.dir[0] * 0.48,
        w.toPos[1] + 0.016,
        w.toPos[2] - w.dir[1] * 0.48,
      );

      for (const pt of [pA, pB]) {
        const lipGrp = new THREE.Group();
        lipGrp.position.copy(pt);
        if (alongZ) lipGrp.rotation.y = Math.PI / 2;
        for (const zOff of [-0.33, -0.11, 0.11, 0.33]) {
          const dash = new THREE.Mesh(GHOST_SEAM_GEO, palette.ghostBridge);
          dash.position.set(0, 0, zOff);
          lipGrp.add(dash);
        }
        for (const side of [-1, 1]) {
          const bracket = new THREE.Mesh(GHOST_CORNER_GEO, palette.ghostBridge);
          bracket.position.set(-0.04, 0.002, side * 0.43);
          lipGrp.add(bracket);
        }
        ghostOverlay.add(lipGrp);
      }

      const perp = alongZ ? new THREE.Vector3(0.36, 0, 0) : new THREE.Vector3(0, 0, 0.36);
      const dashCount = 5;
      for (const sign of [-1, 1]) {
        const sPt = pA.clone().addScaledVector(perp, sign);
        const ePt = pB.clone().addScaledVector(perp, sign);
        for (let di = 0; di < dashCount; di++) {
          const u0 = (di + 0.12) / dashCount;
          const u1 = (di + 0.72) / dashCount;
          ghostOverlay.add(
            makeTubeBetween(
              sPt.clone().lerp(ePt, u0),
              sPt.clone().lerp(ePt, u1),
              0.02,
              0.02,
              palette.ghostBridge,
            ),
          );
        }
      }
    }
  }

  // Strictly restrict floor markers to real existing non-pillar tiles (zero mid-air ghost pads/rings!)
  const realFloorKeys = new Set(resolved.filter((t) => t.kind !== 'pillar').map((t) => vecKey(t.pos)));

  for (const em of chapter.emitters ?? []) {
    const start = new THREE.Vector3(em.pos[0], em.pos[1], em.pos[2]);
    const eclipsingPillar = findEclipsingPillar(state, resolved, em.pos);

    if (eclipsingPillar) {
      // Tight solar-eclipse gold-vermilion prominence rim tucked directly behind the 0.82-wide stone obelisk shaft!
      const camDir = new THREE.Vector3(ray[0], ray[1], ray[2]).normalize();
      const coronaCenter = new THREE.Vector3(
        eclipsingPillar.pos[0] - ray[0],
        eclipsingPillar.pos[1] - 0.46 - ray[1],
        eclipsingPillar.pos[2] - ray[2],
      );
      const coronaGrp = new THREE.Group();
      coronaGrp.position.copy(coronaCenter);
      coronaGrp.lookAt(coronaCenter.clone().add(camDir));

      const rim = new THREE.Mesh(new THREE.RingGeometry(0.57, 0.64, 48), palette.eclipseCorona);
      coronaGrp.add(rim);

      const flareGeo = new THREE.BoxGeometry(0.034, 0.14, 0.02);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const f = new THREE.Mesh(flareGeo, palette.eclipseCorona);
        f.position.set(Math.cos(a) * 0.67, Math.sin(a) * 0.67, 0);
        f.rotation.z = a - Math.PI / 2;
        coronaGrp.add(f);
      }
      laserGroup.add(coronaGrp);

      // Crisp Astronomical Umbra Sanctuary Medallions ONLY on real walkable floor tiles
      for (const bt of em.beamTiles) {
        if (!realFloorKeys.has(vecKey(bt))) continue;
        const umbra = new THREE.Mesh(UMBRA_TILE_GEO, palette.umbraFloor);
        umbra.position.set(bt[0], bt[1] + 0.011, bt[2]);

        const frame = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.4, 4), palette.brass);
        frame.rotation.x = -Math.PI / 2;
        frame.rotation.z = Math.PI / 4;
        frame.position.set(bt[0], bt[1] + 0.013, bt[2]);

        const crescent = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.21, 24, 1, 0, Math.PI * 1.45), palette.brass);
        crescent.rotation.x = -Math.PI / 2;
        crescent.position.set(bt[0], bt[1] + 0.014, bt[2]);

        laserGroup.add(umbra, frame, crescent);
      }
      continue;
    }

    for (const bt of em.beamTiles) {
      if (!realFloorKeys.has(vecKey(bt))) continue;
      const fullEnd = new THREE.Vector3(bt[0], bt[1] + 0.05, bt[2]);
      const interceptorTwin = findBeamInterceptorTwin(state, resolved, em.pos, bt);

      if (interceptorTwin) {
        const horizTotal = Math.max(0.01, Math.hypot(fullEnd.x - start.x, fullEnd.z - start.z));
        const horizTwin = Math.hypot(interceptorTwin.pos[0] - start.x, interceptorTwin.pos[2] - start.z);
        const totalDist = start.distanceTo(fullEnd);
        const stopDist = Math.max(0.18, (horizTwin / horizTotal) * totalDist - 0.26);
        const beamDir = fullEnd.clone().sub(start).normalize();
        const impactPt = start.clone().addScaledVector(beamDir, stopDist);

        laserGroup.add(
          makeTubeBetween(start, impactPt, 0.024, 0.028, palette.laserCore),
          makeTubeBetween(start, impactPt, 0.052, 0.062, palette.laserSheath),
        );

        const shieldGrp = new THREE.Group();
        shieldGrp.position.copy(impactPt);
        shieldGrp.lookAt(start);
        shieldGrp.add(
          new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 32), palette.eclipseCorona),
          new THREE.Mesh(new THREE.RingGeometry(0.09, 0.14, 24), palette.brass),
        );
        laserGroup.add(shieldGrp);

        const umbra = new THREE.Mesh(UMBRA_TILE_GEO, palette.umbraFloor);
        umbra.position.set(bt[0], bt[1] + 0.011, bt[2]);
        const frame = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.4, 4), palette.brass);
        frame.rotation.x = -Math.PI / 2;
        frame.rotation.z = Math.PI / 4;
        frame.position.set(bt[0], bt[1] + 0.013, bt[2]);
        const crescent = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.21, 24, 1, 0, Math.PI * 1.45), palette.brass);
        crescent.rotation.x = -Math.PI / 2;
        crescent.position.set(bt[0], bt[1] + 0.014, bt[2]);
        laserGroup.add(umbra, frame, crescent);
        continue;
      }

      laserGroup.add(
        makeTubeBetween(start, fullEnd, 0.024, 0.03, palette.laserCore),
        makeTubeBetween(start, fullEnd, 0.052, 0.068, palette.laserSheath),
      );

      const reticle = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.29, 28), palette.laserCore);
      reticle.rotation.x = -Math.PI / 2;
      reticle.position.set(bt[0], bt[1] + 0.014, bt[2]);
      const bullseye = new THREE.Mesh(new THREE.CircleGeometry(0.08, 18), palette.eclipseCorona);
      bullseye.rotation.x = -Math.PI / 2;
      bullseye.position.set(bt[0], bt[1] + 0.015, bt[2]);
      laserGroup.add(reticle, bullseye);
    }
  }
}
