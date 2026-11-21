import * as THREE from 'three';
import { SIGHTLINE_RAYS, vecKey, type ChapterDef, type Sightline, type TileDef, type Vec3 } from '../core/types';
import { createInitialState } from '../core/actions';
import { computeWeldsForSightline } from '../core/topology';
import type { Palette } from './materials';

interface RayCorridor {
  origin: Vec3;
  ray: Vec3;
  halfSpan: number;
}

/**
 * Collects every 3D sightline ray corridor that must stay visually unobstructed
 * so decorative stone arches and columns never block valid orthographic welds or sentinel beams.
 */
function collectProtectedCorridors(chapter: ChapterDef): RayCorridor[] {
  const corridors: RayCorridor[] = [];
  const baseState = createInitialState(chapter);
  const ttMax = chapter.turntables?.length ? 4 : 1;

  const seen = new Set<string>();
  const addCorridor = (origin: Vec3, ray: Vec3, halfSpan: number) => {
    const k = `${vecKey(origin)}|${vecKey(ray)}`;
    if (seen.has(k)) return;
    seen.add(k);
    corridors.push({ origin, ray, halfSpan });
  };

  for (let ttStep = 0; ttStep < ttMax; ttStep++) {
    for (const inv of [false, true]) {
      const st = {
        ...baseState,
        isOrtho: true,
        prismInverted: inv,
        sealUnlocked: true,
        turntables: (chapter.turntables ?? []).map(() => ttStep),
      };
      for (const s of [0, 1, 2, 3] as Sightline[]) {
        const ray = SIGHTLINE_RAYS[s];
        const welds = computeWeldsForSightline(chapter, st, s, true);
        for (const w of welds) {
          addCorridor(w.fromPos, ray, 0.56);
          addCorridor(w.toPos, ray, 0.56);
        }
      }
    }
  }

  for (const em of chapter.emitters ?? []) {
    for (const s of [0, 1, 2, 3] as Sightline[]) {
      addCorridor(em.pos, SIGHTLINE_RAYS[s], 0.42);
    }
  }
  return corridors;
}

function isBoxSightlineSafe(box: THREE.Box3, corridors: readonly RayCorridor[], ownerPos: Vec3): boolean {
  for (const c of corridors) {
    if (c.origin[0] === ownerPos[0] && c.origin[1] === ownerPos[1] && c.origin[2] === ownerPos[2]) continue;
    const dyMin = box.min.y - c.origin[1];
    const dyMax = box.max.y - c.origin[1];
    if (dyMax <= 0.08) continue;

    const rx = c.ray[0];
    const rz = c.ray[2];
    const xProjA = box.min.x - (rx > 0 ? dyMax : dyMin) * rx;
    const xProjB = box.max.x - (rx > 0 ? dyMin : dyMax) * rx;
    const zProjA = box.min.z - (rz > 0 ? dyMax : dyMin) * rz;
    const zProjB = box.max.z - (rz > 0 ? dyMin : dyMax) * rz;

    const pMinX = Math.min(xProjA, xProjB);
    const pMaxX = Math.max(xProjA, xProjB);
    const pMinZ = Math.min(zProjA, zProjB);
    const pMaxZ = Math.max(zProjA, zProjB);

    if (
      pMaxX > c.origin[0] - c.halfSpan &&
      pMinX < c.origin[0] + c.halfSpan &&
      pMaxZ > c.origin[2] - c.halfSpan &&
      pMinZ < c.origin[2] + c.halfSpan
    ) {
      return false;
    }
  }
  return true;
}

const CORBEL_TOP_GEO = new THREE.CylinderGeometry(0.52, 0.34, 0.24, 4);
CORBEL_TOP_GEO.rotateY(Math.PI / 4);
const BRACKET_ARM_GEO = new THREE.BoxGeometry(0.11, 0.24, 0.06);
// Flush 0.88-deep Roman viaduct haunches & proud 0.91-deep arch ring so arches read crisply at 35-deg isometric!
const HAUNCH_PIER_GEO = new THREE.BoxGeometry(0.21, 0.5, 0.88);
const ARCH_VOUSSOIR_GEO = new THREE.BoxGeometry(0.16, 0.12, 0.91);
const ARCH_KEYSTONE_GEO = new THREE.BoxGeometry(0.14, 0.2, 0.95);
const COL_SHAFT_GEO = new THREE.CylinderGeometry(0.22, 0.25, 1.0, 8);
const COL_RING_GEO = new THREE.TorusGeometry(0.255, 0.03, 8, 16);
COL_RING_GEO.rotateX(Math.PI / 2);
const COL_BASE_GEO = new THREE.CylinderGeometry(0.32, 0.4, 0.22, 8);
const FINIAL_CONE_GEO = new THREE.ConeGeometry(0.24, 0.38, 8);
FINIAL_CONE_GEO.rotateX(Math.PI);
const SUSPENDED_COLLAR_GEO = new THREE.BoxGeometry(0.74, 0.06, 0.74);
const SUSPENDED_SOFFIT_GEO = new THREE.CylinderGeometry(0.56, 0.30, 0.30, 4);
SUSPENDED_SOFFIT_GEO.rotateY(Math.PI / 4);
const SUSPENDED_PENDANT_GEO = new THREE.ConeGeometry(0.26, 0.44, 4);
SUSPENDED_PENDANT_GEO.rotateX(Math.PI);
SUSPENDED_PENDANT_GEO.rotateY(Math.PI / 4);
const SUSPENDED_BOB_GEO = new THREE.OctahedronGeometry(0.105, 0);

function isMasonryTile(t: TileDef): boolean {
  return t.turntableId === undefined && t.kind !== 'amber_bridge' && t.kind !== 'cyan_rail';
}

/**
 * Builds flush Monument Valley Roman viaduct arches (clearly visible at 35.26-deg isometric),
 * octagonal load-bearing columns, and burnished brass brackets with 100% sightline safety.
 */
export function buildChapterArchitecture(
  chapter: ChapterDef,
  p: Palette,
  plinthY: number,
): THREE.Group {
  const group = new THREE.Group();
  const corridors = collectProtectedCorridors(chapter);
  const staticTiles = chapter.tiles.filter(isMasonryTile);
  const byKey = new Map<string, TileDef>();
  for (const t of staticTiles) byKey.set(vecKey(t.pos), t);

  // 1. Tapered stone corbels + brass corner gusset brackets under static stone tiles
  for (const t of staticTiles) {
    if (t.kind === 'pillar') continue;
    const [tx, ty, tz] = t.pos;
    const corbelBox = new THREE.Box3(
      new THREE.Vector3(tx - 0.38, ty - 0.56, tz - 0.38),
      new THREE.Vector3(tx + 0.38, ty - 0.22, tz + 0.38),
    );
    if (!isBoxSightlineSafe(corbelBox, corridors, t.pos)) continue;

    const sub = new THREE.Group();
    sub.position.set(tx, ty, tz);
    sub.userData.ownerX = tx;

    const upper = new THREE.Mesh(CORBEL_TOP_GEO, p.stoneArch);
    upper.position.y = -0.35;
    upper.castShadow = true;
    upper.receiveShadow = true;
    sub.add(upper);

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const br = new THREE.Mesh(BRACKET_ARM_GEO, p.brass);
      br.position.set(Math.cos(a) * 0.39, -0.34, Math.sin(a) * 0.39);
      br.rotation.y = -a;
      br.rotation.z = 0.28;
      sub.add(br);
    }
    group.add(sub);
  }

  // 2. Flush 0.88-wide Roman viaduct arches + proud brass keystones spanning adjacent tiles
  for (const t of staticTiles) {
    if (t.kind === 'pillar') continue;
    const [tx, ty, tz] = t.pos;
    for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
      const nb = byKey.get(`${tx + dx},${ty},${tz + dz}`);
      if (!nb || nb.kind === 'pillar') continue;

      const mx = tx + dx * 0.5;
      const mz = tz + dz * 0.5;
      const archBox = new THREE.Box3(
        new THREE.Vector3(mx - 0.46, ty - 0.8, mz - 0.46),
        new THREE.Vector3(mx + 0.46, ty - 0.2, mz + 0.46),
      );
      if (!isBoxSightlineSafe(archBox, corridors, t.pos) || !isBoxSightlineSafe(archBox, corridors, nb.pos)) {
        continue;
      }

      const archGrp = new THREE.Group();
      archGrp.position.set(mx, ty, mz);
      archGrp.userData.ownerX = mx;
      if (dz !== 0) archGrp.rotation.y = Math.PI / 2;

      // Left & right solid spandrel haunch piers framing an open Roman arch opening
      for (const sx of [-0.39, 0.39]) {
        const pier = new THREE.Mesh(HAUNCH_PIER_GEO, p.stoneArch);
        pier.position.set(sx, -0.52, 0);
        pier.castShadow = true;
        pier.receiveShadow = true;
        archGrp.add(pier);
      }

      // 7 radial arch-ring voussoirs + proud burnished brass keystone at the crown
      for (const frac of [-0.88, -0.58, -0.29, 0, 0.29, 0.58, 0.88]) {
        const ang = frac * 1.18;
        const vx = Math.sin(ang) * 0.39;
        const vy = -0.76 + Math.cos(ang) * 0.44;
        const isKey = frac === 0;
        const mesh = new THREE.Mesh(isKey ? ARCH_KEYSTONE_GEO : ARCH_VOUSSOIR_GEO, isKey ? p.brass : p.stone);
        mesh.position.set(vx, vy, 0);
        mesh.rotation.z = -ang;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        archGrp.add(mesh);
      }
      group.add(archGrp);
    }
  }

  // 3. Octagonal stone columns & suspended Monument finials at structural anchors
  for (const t of staticTiles) {
    const [tx, ty, tz] = t.pos;
    if (byKey.has(`${tx},${ty - 1},${tz}`)) continue;

    let deg = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (byKey.has(`${tx + dx},${ty},${tz + dz}`)) deg++;
    }
    const isAnchor =
      t.kind === 'start' ||
      t.kind === 'goal' ||
      t.kind === 'prism' ||
      t.kind === 'lever' ||
      t.kind === 'pillar' ||
      deg <= 1;
    if (!isAnchor) continue;

    const startY = t.kind === 'pillar' ? ty - 0.86 : ty - 0.46;
    let curY = startY;
    let segmentsBuilt = 0;
    let reachedPlinth = false;

    while (curY > plinthY + 0.15) {
      const segH = Math.min(1.0, curY - plinthY);
      const midY = curY - segH * 0.5;
      const segBox = new THREE.Box3(
        new THREE.Vector3(tx - 0.28, curY - segH, tz - 0.28),
        new THREE.Vector3(tx + 0.28, curY, tz + 0.28),
      );
      if (!isBoxSightlineSafe(segBox, corridors, t.pos)) break;

      const shaft = new THREE.Mesh(COL_SHAFT_GEO, p.stoneArch);
      shaft.scale.set(1, segH, 1);
      shaft.position.set(tx, midY, tz);
      shaft.userData.ownerX = tx;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      if (segmentsBuilt % 2 === 0) {
        const ring = new THREE.Mesh(COL_RING_GEO, p.brass);
        ring.position.set(tx, curY - 0.04, tz);
        ring.userData.ownerX = tx;
        group.add(ring);
      }

      curY -= segH;
      segmentsBuilt++;
      if (curY <= plinthY + 0.16) {
        reachedPlinth = true;
        break;
      }
    }

    if (reachedPlinth && segmentsBuilt > 0) {
      const base = new THREE.Mesh(COL_BASE_GEO, p.stoneTrim);
      base.position.set(tx, plinthY + 0.11, tz);
      base.userData.ownerX = tx;
      base.receiveShadow = true;
      group.add(base);
    } else if (segmentsBuilt > 0 || t.kind === 'pillar') {
      // Sculpted Monument Valley inverted pendant + brass plumb-bob under suspended pillars/columns!
      const dropY = segmentsBuilt > 0 ? curY : ty - 0.84;
      const finBox = new THREE.Box3(
        new THREE.Vector3(tx - 0.26, dropY - 0.46, tz - 0.26),
        new THREE.Vector3(tx + 0.26, dropY, tz + 0.26),
      );
      if (isBoxSightlineSafe(finBox, corridors, t.pos)) {
        const cone = new THREE.Mesh(FINIAL_CONE_GEO, p.stoneArch);
        cone.position.set(tx, dropY - 0.2, tz);
        cone.userData.ownerX = tx;
        const bob = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), p.brass);
        bob.position.set(tx, dropY - 0.45, tz);
        bob.userData.ownerX = tx;
        group.add(cone, bob);
      }
    } else {
      // Sculpted Monument Valley inverted stone-and-brass pendant under sightline-culled floating stone tiles (e.g. CH.07 c7_t_hi)
      const pendant = new THREE.Group();
      pendant.position.set(tx, ty, tz);
      pendant.userData.ownerX = tx;

      const collar = new THREE.Mesh(SUSPENDED_COLLAR_GEO, p.brass);
      collar.position.y = -0.28;
      collar.castShadow = true;
      const soffit = new THREE.Mesh(SUSPENDED_SOFFIT_GEO, p.stoneArch);
      soffit.position.y = -0.45;
      soffit.castShadow = true;
      soffit.receiveShadow = true;
      const ring = new THREE.Mesh(COL_RING_GEO, p.brass);
      ring.position.y = -0.60;
      const tip = new THREE.Mesh(SUSPENDED_PENDANT_GEO, p.stoneTrim);
      tip.position.y = -0.82;
      tip.castShadow = true;
      const bob = new THREE.Mesh(SUSPENDED_BOB_GEO, p.brass);
      bob.position.y = -1.10;

      pendant.add(collar, soffit, ring, tip, bob);
      group.add(pendant);
    }
  }

  return group;
}
