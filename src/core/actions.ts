import {
  CARDINAL_DIRS,
  vecKey,
  type ActionOutcome,
  type ChapterDef,
  type GameState,
  type ResolvedTile,
  type Sightline,
  type WeldEdge,
} from './types';
import { computeWeldsForSightline, exposedHazardKeys, isTileWalkable, resolveTiles } from './topology';

export function createInitialState(chapter: ChapterDef): GameState {
  const start = chapter.tiles.find((t) => t.kind === 'start') ?? chapter.tiles[0];
  let twinTileId: string | null = null;
  if (chapter.twinStartPos) {
    const k = vecKey(chapter.twinStartPos);
    twinTileId = chapter.tiles.find((t) => vecKey(t.pos) === k)?.id ?? null;
  }
  return {
    playerTileId: start.id,
    twinTileId,
    sightline: chapter.initialSightline,
    isOrtho: false,
    prismInverted: false,
    turntables: (chapter.turntables ?? []).map(() => 0),
    sealUnlocked: false,
    shiftsUsed: 0,
    stepsTaken: 0,
    won: false,
  };
}

function findNeighborInDir(
  fromId: string,
  dx: number,
  dz: number,
  tiles: readonly ResolvedTile[],
  state: GameState,
  hazards: ReadonlySet<string>,
  welds: readonly WeldEdge[],
): { to: ResolvedTile; welded: boolean; edge?: WeldEdge } | null {
  const from = tiles.find((t) => t.id === fromId);
  if (!from) return null;
  const direct = tiles.find(
    (t) => t.pos[0] === from.pos[0] + dx && t.pos[1] === from.pos[1] && t.pos[2] === from.pos[2] + dz,
  );
  if (direct && isTileWalkable(direct, state, hazards)) return { to: direct, welded: false };
  const w = welds.find((e) => e.fromId === fromId && e.dir[0] === dx && e.dir[1] === dz);
  if (!w) return null;
  const target = tiles.find((t) => t.id === w.toId);
  return target ? { to: target, welded: true, edge: w } : null;
}

export function tryStep(chapter: ChapterDef, state: GameState, dx: number, dz: number): ActionOutcome {
  if (state.won) return { ok: false, state, reason: 'Chapter complete.' };
  const tiles = resolveTiles(chapter, state);
  const hazards = exposedHazardKeys(chapter, state, tiles);
  const welds = computeWeldsForSightline(chapter, state, state.sightline);
  const pNext = findNeighborInDir(state.playerTileId, dx, dz, tiles, state, hazards, welds);
  if (!pNext) return { ok: false, state };

  let nextTwinId = state.twinTileId;
  let welded = pNext.welded;
  let twinEdge: WeldEdge | undefined;
  if (state.twinTileId && state.isOrtho) {
    const tNext = findNeighborInDir(state.twinTileId, -dx, dz, tiles, state, hazards, welds);
    if (!tNext || tNext.to.id === pNext.to.id) {
      return { ok: false, state, reason: 'Mirror Twin path obstructed in orthographic lock.' };
    }
    nextTwinId = tNext.to.id;
    welded = welded || tNext.welded;
    twinEdge = tNext.edge;
  }

  let sealUnlocked = state.sealUnlocked;
  let justUnlockedSeal = false;
  if (!sealUnlocked && state.isOrtho && nextTwinId) {
    const tTile = tiles.find((t) => t.id === nextTwinId);
    if (pNext.to.kind === 'twin_plate' && tTile?.kind === 'twin_plate' && pNext.to.id !== tTile.id) {
      sealUnlocked = true;
      justUnlockedSeal = true;
    }
  }

  return {
    ok: true,
    weldedStep: welded,
    justUnlockedSeal,
    stepDir: [dx, dz],
    weldEdge: pNext.edge,
    twinWeldEdge: twinEdge,
    state: {
      ...state,
      playerTileId: pNext.to.id,
      twinTileId: nextTwinId,
      sealUnlocked,
      stepsTaken: state.stepsTaken + 1,
      won: pNext.to.kind === 'goal',
    },
  };
}

function footingValid(chapter: ChapterDef, next: GameState): boolean {
  const tiles = resolveTiles(chapter, next);
  const hazards = exposedHazardKeys(chapter, next, tiles);
  const p = tiles.find((t) => t.id === next.playerTileId);
  if (!p || !isTileWalkable(p, next, hazards)) return false;
  if (next.twinTileId) {
    const tw = tiles.find((t) => t.id === next.twinTileId);
    if (!tw || !isTileWalkable(tw, next, hazards)) return false;
  }
  return true;
}

export function tryShift(chapter: ChapterDef, state: GameState): ActionOutcome {
  if (state.won) return { ok: false, state };
  const nextOrtho = !state.isOrtho;
  const next: GameState = {
    ...state,
    isOrtho: nextOrtho,
    shiftsUsed: nextOrtho ? state.shiftsUsed + 1 : state.shiftsUsed,
  };
  if (!footingValid(chapter, next)) {
    return { ok: false, state, reason: 'Stand on stable stone footing before shifting phase.' };
  }
  return { ok: true, state: next };
}

export function trySetSightline(chapter: ChapterDef, state: GameState, sightline: Sightline): ActionOutcome {
  if (state.sightline === sightline) return { ok: true, state };
  const next: GameState = { ...state, sightline, isOrtho: false };
  if (!footingValid(chapter, next)) {
    return { ok: false, state, reason: 'Cross onto stable stone before releasing orthographic lock.' };
  }
  return { ok: true, state: next };
}

export function tryInteract(chapter: ChapterDef, state: GameState): ActionOutcome {
  if (state.won) return { ok: false, state };
  const tiles = resolveTiles(chapter, state);
  const here = tiles.find((t) => t.id === state.playerTileId);
  if (!here) return { ok: false, state };
  if (here.kind === 'prism') {
    const next: GameState = { ...state, prismInverted: !state.prismInverted };
    if (!footingValid(chapter, next)) return { ok: false, state, reason: 'Twin stands on phase-sensitive rail.' };
    return { ok: true, state: next };
  }
  if (here.kind === 'lever' && here.leverTarget !== undefined) {
    const arr = [...state.turntables];
    arr[here.leverTarget] = ((arr[here.leverTarget] ?? 0) + 1) % 4;
    const next: GameState = { ...state, turntables: arr };
    if (!footingValid(chapter, next)) return { ok: false, state, reason: 'Turntable blocked by hazard.' };
    return { ok: true, state: next };
  }
  return { ok: false, state };
}

export function findShortestStepDirs(
  chapter: ChapterDef,
  state: GameState,
  targetTileId: string,
): (readonly [number, number])[] | null {
  if (state.playerTileId === targetTileId) return [];
  const queue: { st: GameState; dirs: (readonly [number, number])[] }[] = [{ st: state, dirs: [] }];
  const seen = new Set<string>([`${state.playerTileId}|${state.twinTileId ?? ''}|${state.sealUnlocked ? 1 : 0}`]);
  while (queue.length > 0 && queue.length < 256) {
    const cur = queue.shift()!;
    for (const d of CARDINAL_DIRS) {
      const res = tryStep(chapter, cur.st, d[0], d[1]);
      if (!res.ok) continue;
      const nextDirs = [...cur.dirs, d];
      if (res.state.playerTileId === targetTileId) return nextDirs;
      const key = `${res.state.playerTileId}|${res.state.twinTileId ?? ''}|${res.state.sealUnlocked ? 1 : 0}`;
      if (!seen.has(key)) {
        seen.add(key);
        queue.push({ st: res.state, dirs: nextDirs });
      }
    }
  }
  return null;
}
