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
    // Project box back along -ray onto plane y = c.origin[1]
    // Any point (x, y, z) in box projects along c.ray to:
    // px = x - (y - oy) * rx, pz = z - (y - oy) * rz  (since ry === 1 for all 4 sightlines!)
    const dyMin = box.min.y - c.origin[1];
    const dyMax = box.max.y - c.origin[1];
    if (dyMax <= 0.08) continue; // Strictly behind/below origin in elevation -> cannot occlude from foreground!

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

const CORBEL_TOP_GEO = new THREE.CylinderGeometry(0.46, 0.31, 0.24, 4);
CORBEL_TOP_GEO.rotateY(Math.PI / 4);
const CORBEL_TIP_GEO = new THREE.CylinderGeometry(0.28, 0.09, 0.26, 4);
CORBEL_TIP_GEO.rotateY(Math.PI / 4);
const BRACKET_ARM_GEO = new THREE.BoxGeometry(0.11, 0.22, 0.05);
const VOUSSOIR_GEO = new THREE.BoxGeometry(0.22, 0.13, 0.62);
const KEYSTONE_GEO = new THREE.BoxGeometry(0.16, 0.19, 0.68);
const COL_SHAFT_GEO = new THREE.CylinderGeometry(0.21, 0.24, 1.0, 8);
const COL_RING_GEO = new THREE.TorusGeometry(0.245, 0.028, 8, 16);
COL_RING_GEO.rotateX(Math.PI / 2);
const COL_BASE_GEO = new THREE.CylinderGeometry(0.3, 0.38, 0.22, 8);
const FINIAL_CONE_GEO = new THREE.ConeGeometry(0.22, 0.38, 8);
FINIAL_CONE_GEO.rotateX(Math.PI);

function isMasonryTile(t: TileDef): boolean {
  return t.turntableId === undefined && t.kind !== 'amber_bridge' && t.kind !== 'cyan_rail';
}

/**
 * Builds Monument Valley stone viaduct arches, tapered corbels, octagonal load-bearing columns,
 * and burnished brass brackets beneath the floating walkways while guaranteeing 0 sightline occlusion.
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

  // 1. Tapered stone corbels + brass corner gusset brackets under every static stone tile
  for (const t of staticTiles) {
    if (t.kind === 'pillar') continue;
    const [tx, ty, tz] = t.pos;
    const corbelBox = new THREE.Box3(
      new THREE.Vector3(tx - 0.36, ty - 0.56, tz - 0.36),
      new THREE.Vector3(tx + 0.36, ty - 0.22, tz + 0.36),
    );
    if (!isBoxSightlineSafe(corbelBox, corridors, t.pos)) continue;

    const sub = new THREE.Group();
    sub.position.set(tx, ty, tz);

    const upper = new THREE.Mesh(CORBEL_TOP_GEO, p.stoneArch);
    upper.position.y = -0.34;
    upper.castShadow = true;
    upper.receiveShadow = true;
    sub.add(upper);

    // 4 burnished brass load-bearing corner brackets
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const br = new THREE.Mesh(BRACKET_ARM_GEO, p.brass);
      br.position.set(Math.cos(a) * 0.36, -0.32, Math.sin(a) * 0.36);
      br.rotation.y = -a;
      br.rotation.z = 0.32;
      sub.add(br);
    }
    group.add(sub);
  }

  // 2. Curved Roman masonry viaduct arches + brass keystones spanning adjacent walkway tiles
  for (const t of staticTiles) {
    if (t.kind === 'pillar') continue;
    const [tx, ty, tz] = t.pos;
    for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
      const nb = byKey.get(`${tx + dx},${ty},${tz + dz}`);
      if (!nb || nb.kind === 'pillar') continue;

      const mx = tx + dx * 0.5;
      const mz = tz + dz * 0.5;
      const archBox = new THREE.Box3(
        new THREE.Vector3(mx - 0.42, ty - 0.72, mz - 0.42),
        new THREE.Vector3(mx + 0.42, ty - 0.2, mz + 0.42),
      );
      if (!isBoxSightlineSafe(archBox, corridors, t.pos) || !isBoxSightlineSafe(archBox, corridors, nb.pos)) {
        continue;
      }

      const archGrp = new THREE.Group();
      archGrp.position.set(mx, ty, mz);
      if (dz !== 0) archGrp.rotation.y = Math.PI / 2;

      // 5 radial stone voussoirs forming a Roman semicircular arch soffit
      for (const frac of [-0.78, -0.4, 0, 0.4, 0.78]) {
        const ang = frac * 1.05;
        const vx = Math.sin(ang) * 0.42;
        const vy = -0.68 + Math.cos(ang) * 0.36;
        const mesh = new THREE.Mesh(frac === 0 ? KEYSTONE_GEO : VOUSSOIR_GEO, frac === 0 ? p.brass : p.stoneArch);
        mesh.position.set(vx, vy, 0);
        mesh.rotation.z = -ang;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        archGrp.add(mesh);
      }
      group.add(archGrp);
    }
  }

  // 3. Octagonal stone columns & suspended Monument finials at key structural anchors
  for (const t of staticTiles) {
    const [tx, ty, tz] = t.pos;
    // Skip upper blocks of stacked pillars (only anchor from the lowest block at each XZ)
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

    const startY = t.kind === 'pillar' ? ty - 0.96 : ty - 0.46;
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
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      if (segmentsBuilt % 2 === 0) {
        const ring = new THREE.Mesh(COL_RING_GEO, p.brass);
        ring.position.set(tx, curY - 0.04, tz);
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
      base.receiveShadow = true;
      group.add(base);
    } else if (segmentsBuilt > 0 || t.kind === 'pillar') {
      // Sightline passes underneath -> terminate cleanly in a sculpted Monument Valley pendant finial!
      const finBox = new THREE.Box3(
        new THREE.Vector3(tx - 0.24, curY - 0.42, tz - 0.24),
        new THREE.Vector3(tx + 0.24, curY, tz + 0.24),
      );
      if (isBoxSightlineSafe(finBox, corridors, t.pos)) {
        const cone = new THREE.Mesh(FINIAL_CONE_GEO, p.stoneArch);
        cone.position.set(tx, curY - 0.19, tz);
        const bob = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), p.brass);
        bob.position.set(tx, curY - 0.42, tz);
        group.add(cone, bob);
      }
    } else {
      // Compact corbel tip when column immediately yields to sightline
      const tipBox = new THREE.Box3(
        new THREE.Vector3(tx - 0.22, ty - 0.72, tz - 0.22),
        new THREE.Vector3(tx + 0.22, ty - 0.44, tz + 0.22),
      );
      if (isBoxSightlineSafe(tipBox, corridors, t.pos)) {
        const tip = new THREE.Mesh(CORBEL_TIP_GEO, p.stoneTrim);
        tip.position.set(tx, ty - 0.56, tz);
        group.add(tip);
      }
    }
  }

  return group;
}
