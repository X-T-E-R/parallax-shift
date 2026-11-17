import * as THREE from 'three';
import { SIGHTLINE_RAYS, type ChapterDef, type GameState, type Sightline, type Vec3 } from '../core/types';
import { computeWeldsForSightline, findEclipsingPillar, resolveTiles } from '../core/topology';
import type { Palette } from './materials';

const CHANNEL_GEO = new THREE.BoxGeometry(0.13, 0.018, 0.88);
const KINTSUGI_SEG_GEO = new THREE.BoxGeometry(0.044, 0.028, 0.31);
const PAWL_GEO = new THREE.BoxGeometry(0.16, 0.036, 0.08);
const GHOST_SEAM_GEO = new THREE.BoxGeometry(0.13, 0.026, 0.88);
const UMBRA_TILE_GEO = new THREE.PlaneGeometry(0.84, 0.84);
UMBRA_TILE_GEO.rotateX(-Math.PI / 2);

function foregroundAnchor(fromPos: Vec3, toPos: Vec3, dir: readonly [number, number], ray: Vec3) {
  const dFrom = fromPos[0] * ray[0] + fromPos[1] * ray[1] + fromPos[2] * ray[2];
  const dTo = toPos[0] * ray[0] + toPos[1] * ray[1] + toPos[2] * ray[2];
  if (dFrom >= dTo) {
    return new THREE.Vector3(fromPos[0] + dir[0] * 0.48, fromPos[1] + 0.012, fromPos[2] + dir[1] * 0.48);
  }
  return new THREE.Vector3(toPos[0] - dir[0] * 0.48, toPos[1] + 0.012, toPos[2] - dir[1] * 0.48);
}

function makeTubeBetween(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, mat: THREE.Material) {
  const len = Math.max(0.05, a.distanceTo(b));
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, len, 8), mat);
  m.position.copy(a).lerp(b, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

/**
 * Rebuilds 100% depth-tested Kintsugi weld seams, <=15 deg golden 3D ghost alignment bridges,
 * and Sentinel laser / total-eclipse corona + truncated stubs + umbra shadow corridors.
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

      const offsets = [
        { z: -0.27, x: -0.012, rot: 0.09 },
        { z: 0.0, x: 0.012, rot: -0.11 },
        { z: 0.27, x: -0.008, rot: 0.08 },
      ];
      for (const seg of offsets) {
        const vein = new THREE.Mesh(KINTSUGI_SEG_GEO, palette.kintsugiGold);
        vein.position.set(seg.x, 0.009, seg.z);
        vein.rotation.y = seg.rot;
        grp.add(vein);
      }

      for (const side of [-1, 1]) {
        const clasp = new THREE.Mesh(PAWL_GEO, palette.brass);
        clasp.position.set(0, 0.02, side * 0.41);
        clasp.name = side < 0 ? 'claspL' : 'claspR';
        grp.add(clasp);
      }
      weldOverlay.add(grp);
    } else {
      // Golden Ghost Bridge on both severed edges + 3D cylindrical sightline threads across the gap!
      const pA = new THREE.Vector3(w.fromPos[0] + w.dir[0] * 0.47, w.fromPos[1] + 0.016, w.fromPos[2] + w.dir[1] * 0.47);
      const pB = new THREE.Vector3(w.toPos[0] - w.dir[0] * 0.47, w.toPos[1] + 0.016, w.toPos[2] - w.dir[1] * 0.47);

      for (const pt of [pA, pB]) {
        const gSeam = new THREE.Mesh(GHOST_SEAM_GEO, palette.ghostBridge);
        gSeam.position.copy(pt);
        if (alongZ) gSeam.rotation.y = Math.PI / 2;
        ghostOverlay.add(gSeam);
      }

      const perp = alongZ ? new THREE.Vector3(0.36, 0, 0) : new THREE.Vector3(0, 0, 0.36);
      ghostOverlay.add(
        makeTubeBetween(pA.clone().sub(perp), pB.clone().sub(perp), 0.018, 0.018, palette.ghostBridge),
        makeTubeBetween(pA.clone().add(perp), pB.clone().add(perp), 0.018, 0.018, palette.ghostBridge),
      );
    }
  }

  // Crimson Sentinel Beams & Total Solar Eclipse Visualization (100% depthTest: true!)
  for (const em of chapter.emitters ?? []) {
    const start = new THREE.Vector3(em.pos[0], em.pos[1], em.pos[2]);
    const eclipsingPillar = findEclipsingPillar(state, resolved, em.pos);

    if (eclipsingPillar) {
      // 1. Fiery Solar-Eclipse Corona Ring centered at em.pos (depthTest: true naturally hides center behind obelisk while fiery rim peeks around!)
      const camDir = new THREE.Vector3(ray[0], ray[1], ray[2]).normalize();
      const corona = new THREE.Mesh(
        new THREE.RingGeometry(0.54, 0.72, 40),
        palette.laser,
      );
      corona.position.copy(start);
      corona.lookAt(start.clone().add(camDir));
      laserGroup.add(corona);

      // 2. Truncated crimson laser stub emerging partway toward beamTiles, severed at the obelisk's umbra edge + cool shadow ray to floor!
      for (const bt of em.beamTiles) {
        const end = new THREE.Vector3(bt[0], bt[1] + 0.05, bt[2]);
        const cutPt = start.clone().lerp(end, 0.38);
        laserGroup.add(makeTubeBetween(start, cutPt, 0.04, 0.05, palette.laser));

        const spark = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), palette.laserImpact);
        spark.position.copy(cutPt);
        laserGroup.add(spark);

        // Cool-cyan Umbra Shadow Ray from eclipse cut down onto protected floor tile
        laserGroup.add(makeTubeBetween(cutPt, end, 0.022, 0.042, palette.umbraFloor));

        const umbra = new THREE.Mesh(UMBRA_TILE_GEO, palette.umbraFloor);
        umbra.position.set(bt[0], bt[1] + 0.012, bt[2]);
        const border = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.38, 4), palette.brass);
        border.rotation.x = -Math.PI / 2;
        border.rotation.z = Math.PI / 4;
        border.position.set(bt[0], bt[1] + 0.015, bt[2]);
        laserGroup.add(umbra, border);
      }
      continue;
    }

    for (const bt of em.beamTiles) {
      const end = new THREE.Vector3(bt[0], bt[1] + 0.08, bt[2]);
      laserGroup.add(makeTubeBetween(start, end, 0.042, 0.065, palette.laser));

      const scorch = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.34, 24), palette.laserImpact);
      scorch.rotation.x = -Math.PI / 2;
      scorch.position.set(bt[0], bt[1] + 0.015, bt[2]);
      laserGroup.add(scorch);
    }
  }
}
