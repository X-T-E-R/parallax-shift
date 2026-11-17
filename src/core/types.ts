export type Sightline = 0 | 1 | 2 | 3;
export type Spectrum = 'amber' | 'cyan';
export type MedalRank = 'S' | 'A' | 'B';
export type Vec3 = readonly [number, number, number];

export type TileKind =
  | 'stone'
  | 'start'
  | 'goal'
  | 'amber_bridge'
  | 'cyan_rail'
  | 'lattice_gate'
  | 'prism'
  | 'lever'
  | 'twin_plate'
  | 'seal_gate'
  | 'pillar';

export interface TileDef {
  id: string;
  pos: Vec3;
  kind: TileKind;
  turntableId?: number;
  leverTarget?: number;
  facing?: 'x' | 'z';
}

export interface TurntableDef {
  id: number;
  pivot: readonly [number, number];
  y: number;
  radius?: number;
}

export interface EmitterDef {
  id: string;
  pos: Vec3;
  beamTiles: readonly Vec3[];
}

export interface ChapterDef {
  index: number;
  code: string;
  title: string;
  subtitle: string;
  hint: string;
  initialSightline: Sightline;
  parShifts: readonly [number, number];
  tiles: readonly TileDef[];
  turntables?: readonly TurntableDef[];
  emitters?: readonly EmitterDef[];
  twinStartPos?: Vec3;
}

export interface ResolvedTile {
  id: string;
  pos: Vec3;
  kind: TileKind;
  turntableId?: number;
  leverTarget?: number;
  facing?: 'x' | 'z';
}

export interface WeldEdge {
  fromId: string;
  toId: string;
  fromPos: Vec3;
  toPos: Vec3;
  dir: readonly [number, number];
  depthSteps: number;
}

export interface GameState {
  playerTileId: string;
  twinTileId: string | null;
  sightline: Sightline;
  isOrtho: boolean;
  prismInverted: boolean;
  turntables: readonly number[];
  sealUnlocked: boolean;
  shiftsUsed: number;
  stepsTaken: number;
  won: boolean;
}

export interface ActionOutcome {
  ok: boolean;
  state: GameState;
  reason?: string;
  weldedStep?: boolean;
  justUnlockedSeal?: boolean;
  stepDir?: readonly [number, number];
  weldEdge?: WeldEdge;
  twinWeldEdge?: WeldEdge;
}

export const SIGHTLINE_RAYS: Record<Sightline, Vec3> = {
  0: [1, 1, 1],
  1: [1, 1, -1],
  2: [-1, 1, -1],
  3: [-1, 1, 1],
};

export const SIGHTLINE_LABELS: Record<Sightline, string> = {
  0: 'SE · 045°',
  1: 'NE · 135°',
  2: 'NW · 225°',
  3: 'SW · 315°',
};

export const SIGHTLINE_THETA: Record<Sightline, number> = {
  0: Math.PI * 0.25,
  1: Math.PI * 0.75,
  2: Math.PI * 1.25,
  3: Math.PI * 1.75,
};

export const CARDINAL_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function activeSpectrum(state: Pick<GameState, 'isOrtho' | 'prismInverted'>): Spectrum {
  return state.isOrtho !== state.prismInverted ? 'cyan' : 'amber';
}

export function rankForShifts(shifts: number, par: readonly [number, number]): MedalRank {
  if (shifts <= par[0]) return 'S';
  if (shifts <= par[1]) return 'A';
  return 'B';
}

export function vecKey(p: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}`;
}
