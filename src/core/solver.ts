import {
  CARDINAL_DIRS,
  type ChapterDef,
  type GameState,
  type Sightline,
} from './types';
import {
  createInitialState,
  tryInteract,
  trySetSightline,
  tryShift,
  tryStep,
} from './actions';

export type SolverAction =
  | { kind: 'step'; dx: number; dz: number }
  | { kind: 'shift' }
  | { kind: 'sightline'; sightline: Sightline }
  | { kind: 'interact' };

export interface SolutionResult {
  solvable: boolean;
  minShifts: number;
  totalActions: number;
  actions: SolverAction[];
  exploredStates: number;
}

function stateKey(s: GameState): string {
  return [
    s.playerTileId,
    s.twinTileId ?? '-',
    s.sightline,
    s.isOrtho ? 1 : 0,
    s.prismInverted ? 1 : 0,
    s.sealUnlocked ? 1 : 0,
    s.turntables.join(','),
  ].join('|');
}

export function applySolverAction(chapter: ChapterDef, state: GameState, act: SolverAction) {
  if (act.kind === 'step') return tryStep(chapter, state, act.dx, act.dz);
  if (act.kind === 'shift') return tryShift(chapter, state);
  if (act.kind === 'sightline') return trySetSightline(chapter, state, act.sightline);
  return tryInteract(chapter, state);
}

export function findNextHintSightline(chapter: ChapterDef, state: GameState): Sightline {
  const sol = solveFromState(chapter, state, 6);
  if (sol.solvable) {
    let simSightline = state.sightline;
    for (const act of sol.actions) {
      if (act.kind === 'sightline') simSightline = act.sightline;
      else if (act.kind === 'shift') return simSightline;
    }
  }
  return state.sightline;
}

/**
 * 0-1 BFS (lexicographic shortest path minimizing shiftsUsed first, then action count).
 * Zero-shift actions push to current-shift bucket; +1 shift pushes to next bucket.
 */
export function solveFromState(chapter: ChapterDef, init: GameState, maxMoreShifts = 8): SolutionResult {
  const baseShifts = init.shiftsUsed;
  const buckets: { state: GameState; actions: SolverAction[] }[][] = Array.from(
    { length: maxMoreShifts + 1 },
    () => [],
  );
  buckets[0].push({ state: init, actions: [] });

  const bestCost = new Map<string, [number, number]>();
  bestCost.set(stateKey(init), [baseShifts, 0]);
  let explored = 0;

  const candidateActions: SolverAction[] = [
    ...CARDINAL_DIRS.map(([dx, dz]) => ({ kind: 'step' as const, dx, dz })),
    { kind: 'interact' },
    { kind: 'sightline', sightline: 0 },
    { kind: 'sightline', sightline: 1 },
    { kind: 'sightline', sightline: 2 },
    { kind: 'sightline', sightline: 3 },
    { kind: 'shift' },
  ];

  for (let s = 0; s <= maxMoreShifts; s++) {
    let head = 0;
    const queue = buckets[s];
    while (head < queue.length) {
      const cur = queue[head++];
      explored++;
      if (cur.state.won) {
        return {
          solvable: true,
          minShifts: cur.state.shiftsUsed,
          totalActions: cur.actions.length,
          actions: cur.actions,
          exploredStates: explored,
        };
      }
      const curKey = stateKey(cur.state);
      const known = bestCost.get(curKey);
      if (
        known &&
        (known[0] < cur.state.shiftsUsed ||
          (known[0] === cur.state.shiftsUsed && known[1] < cur.actions.length))
      ) {
        continue;
      }

      for (const act of candidateActions) {
        const res = applySolverAction(chapter, cur.state, act);
        if (!res.ok) continue;
        const ns = res.state;
        const deltaShifts = ns.shiftsUsed - baseShifts;
        if (deltaShifts > maxMoreShifts) continue;
        const nk = stateKey(ns);
        const nLen = cur.actions.length + 1;
        const prev = bestCost.get(nk);
        if (prev && (prev[0] < ns.shiftsUsed || (prev[0] === ns.shiftsUsed && prev[1] <= nLen))) {
          continue;
        }
        bestCost.set(nk, [ns.shiftsUsed, nLen]);
        buckets[deltaShifts].push({ state: ns, actions: [...cur.actions, act] });
      }
    }
  }

  return { solvable: false, minShifts: -1, totalActions: -1, actions: [], exploredStates: explored };
}

export function solveChapter(chapter: ChapterDef, maxShifts = 8): SolutionResult {
  return solveFromState(chapter, createInitialState(chapter), maxShifts);
}
