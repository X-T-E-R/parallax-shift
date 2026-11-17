import {
  CARDINAL_DIRS,
  SIGHTLINE_RAYS,
  activeSpectrum,
  vecKey,
  type ChapterDef,
  type GameState,
  type ResolvedTile,
  type Sightline,
  type Vec3,
  type WeldEdge,
} from './types';

function rotateOffsetCW(dx: number, dz: number, steps: number): [number, number] {
  const s = ((steps % 4) + 4) % 4;
  if (s === 1) return [-dz, dx];
  if (s === 2) return [-dx, -dz];
  if (s === 3) return [dz, -dx];
  return [dx, dz];
}

export function resolveTiles(chapter: ChapterDef, state: GameState): ResolvedTile[] {
  const tables = chapter.turntables ?? [];
  return chapter.tiles.map((t) => {
    if (t.turntableId === undefined) return { ...t };
    const tb = tables.find((x) => x.id === t.turntableId);
    if (!tb) return { ...t };
    const steps = state.turntables[t.turntableId] ?? 0;
    const [rx, rz] = rotateOffsetCW(t.pos[0] - tb.pivot[0], t.pos[2] - tb.pivot[1], steps);
    return { ...t, pos: [tb.pivot[0] + rx, t.pos[1], tb.pivot[1] + rz] };
  });
}

export function findEclipsingPillar(
  state: GameState,
  tiles: readonly ResolvedTile[],
  emitterPos: Vec3,
): ResolvedTile | null {
  if (!state.isOrtho) return null;
  const ray = SIGHTLINE_RAYS[state.sightline];
  const byPos = new Map<string, ResolvedTile>();
  for (const t of tiles) {
    if (t.kind === 'pillar') byPos.set(vecKey(t.pos), t);
  }
  for (let m = 1; m <= 8; m++) {
    const probe: Vec3 = [emitterPos[0] + m * ray[0], emitterPos[1] + m * ray[1], emitterPos[2] + m * ray[2]];
    const hit = byPos.get(vecKey(probe));
    if (hit) return hit;
  }
  return null;
}

export function eclipsedEmitterIds(chapter: ChapterDef, state: GameState, tiles: readonly ResolvedTile[]): Set<string> {
  const out = new Set<string>();
  if (!state.isOrtho || !chapter.emitters?.length) return out;
  for (const em of chapter.emitters) {
    if (findEclipsingPillar(state, tiles, em.pos)) out.add(em.id);
  }
  return out;
}

export function exposedHazardKeys(chapter: ChapterDef, state: GameState, tiles: readonly ResolvedTile[]): Set<string> {
  const eclipsed = eclipsedEmitterIds(chapter, state, tiles);
  const hazards = new Set<string>();
  for (const em of chapter.emitters ?? []) {
    if (eclipsed.has(em.id)) continue;
    for (const b of em.beamTiles) hazards.add(vecKey(b));
  }
  return hazards;
}

export function isTileWalkable(tile: ResolvedTile, state: GameState, hazards: ReadonlySet<string>): boolean {
  if (tile.kind === 'pillar') return false;
  const spec = activeSpectrum(state);
  if (tile.kind === 'amber_bridge' && spec !== 'amber') return false;
  if (tile.kind === 'cyan_rail' && spec !== 'cyan') return false;
  if (tile.kind === 'lattice_gate' && spec !== 'cyan') return false;
  if (tile.kind === 'seal_gate' && !state.sealUnlocked) return false;
  if (hazards.has(vecKey(tile.pos))) return false;
  return true;
}

function isOpaqueOccluder(tile: ResolvedTile, state: GameState): boolean {
  const spec = activeSpectrum(state);
  if (tile.kind === 'amber_bridge' && spec !== 'amber') return false;
  if (tile.kind === 'cyan_rail' && spec !== 'cyan') return false;
  return true;
}

function hasForegroundOcclusion(pos: Vec3, ray: Vec3, occSet: ReadonlySet<string>): boolean {
  for (let m = 1; m <= 8; m++) {
    if (occSet.has(`${pos[0] + m * ray[0]},${pos[1] + m * ray[1]},${pos[2] + m * ray[2]}`)) return true;
  }
  return false;
}

export function computeWeldsForSightline(
  chapter: ChapterDef,
  state: GameState,
  sightline: Sightline,
  assumeOrtho = state.isOrtho,
): WeldEdge[] {
  if (!assumeOrtho) return [];
  const probeState: GameState = { ...state, isOrtho: true, sightline };
  const tiles = resolveTiles(chapter, probeState);
  const hazards = exposedHazardKeys(chapter, probeState, tiles);
  const byPos = new Map<string, ResolvedTile>();
  const occSet = new Set<string>();
  for (const t of tiles) {
    byPos.set(vecKey(t.pos), t);
    if (isOpaqueOccluder(t, probeState)) occSet.add(vecKey(t.pos));
  }
  const ray = SIGHTLINE_RAYS[sightline];
  const edges: WeldEdge[] = [];
  for (const a of tiles) {
    if (!isTileWalkable(a, probeState, hazards) || hasForegroundOcclusion(a.pos, ray, occSet)) continue;
    for (const [dx, dz] of CARDINAL_DIRS) {
      const direct = byPos.get(`${a.pos[0] + dx},${a.pos[1]},${a.pos[2] + dz}`);
      if (direct && isTileWalkable(direct, probeState, hazards)) continue;
      for (let t = 8; t >= -8; t--) {
        if (t === 0) continue;
        const bp: Vec3 = [a.pos[0] + dx + t * ray[0], a.pos[1] + t * ray[1], a.pos[2] + dz + t * ray[2]];
        const b = byPos.get(vecKey(bp));
        if (!b || !isTileWalkable(b, probeState, hazards)) continue;
        if (hasForegroundOcclusion(b.pos, ray, occSet)) continue;
        edges.push({ fromId: a.id, toId: b.id, fromPos: a.pos, toPos: b.pos, dir: [dx, dz], depthSteps: t });
        break;
      }
    }
  }
  return edges;
}
