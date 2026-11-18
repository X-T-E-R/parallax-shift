import { rankForShifts, type ChapterDef, type GameState, type MedalRank } from './types';
import { computeWeldsForSightline } from './topology';

export type ShiftFlowState =
  | 'playable_title'
  | 'exploring'
  | 'tower_ascending'
  | 'grand_finale';

export type HintStage = 0 | 1 | 2;

export type ArmillaryMilestones = readonly [boolean, boolean, boolean];

export interface ExpeditionProgress {
  flowState: ShiftFlowState;
  judgeUnlocked: boolean;
  maxUnlockedChapter: number;
  bestShifts: Record<number, number>;
  hintStage: HintStage;
  onboardingCueRetired: boolean;
}

export interface NearParFeedback {
  rank: MedalRank;
  par: number;
  shiftsUsed: number;
  deltaOverPar: number;
  isNearPar: boolean;
  ribbonLabel: string;
}

export interface LedgerChapterRow {
  index: number;
  code: string;
  title: string;
  best: number | undefined;
  par: number;
  rank: MedalRank | '--';
}

export interface HorologistLedgerSummary {
  sCount: number;
  clearedCount: number;
  totalShifts: number;
  totalPar: number;
  honorific: string;
  rows: LedgerChapterRow[];
}

export function createExpeditionProgress(
  judgeFromUrl: boolean,
  savedBest: Record<number, number> = {},
  savedMaxUnlocked = 1,
  savedCueRetired = false,
): ExpeditionProgress {
  let highestCleared = 0;
  for (const key of Object.keys(savedBest)) {
    const idx = Number(key);
    if (Number.isFinite(idx) && idx >= 1 && idx <= 8 && savedBest[idx] !== undefined) {
      highestCleared = Math.max(highestCleared, idx);
    }
  }
  const maxUnlockedChapter = Math.max(1, Math.min(8, Math.max(savedMaxUnlocked, highestCleared + 1)));

  return {
    flowState: judgeFromUrl ? 'exploring' : 'playable_title',
    judgeUnlocked: judgeFromUrl,
    maxUnlockedChapter,
    bestShifts: { ...savedBest },
    hintStage: 0,
    onboardingCueRetired: judgeFromUrl || savedCueRetired || highestCleared >= 1,
  };
}

export function retireOnboardingCue(progress: ExpeditionProgress): ExpeditionProgress {
  if (progress.onboardingCueRetired) return progress;
  return { ...progress, onboardingCueRetired: true };
}

export function evaluateNearPar(chapter: ChapterDef, shiftsUsed: number): NearParFeedback {
  const par = chapter.parShifts[0];
  const rank = rankForShifts(shiftsUsed, chapter.parShifts);
  const deltaOverPar = Math.max(0, shiftsUsed - par);
  const isNearPar = deltaOverPar > 0 && deltaOverPar <= 2;
  const ribbonLabel =
    deltaOverPar === 0
      ? `${chapter.code} HARMONIZED · ${rank} SEAL (${shiftsUsed} Shift${shiftsUsed === 1 ? '' : 's'})`
      : `${chapter.code} HARMONIZED · ${rank} SEAL (+${deltaOverPar} Shift${deltaOverPar === 1 ? '' : 's'})`;
  return {
    rank,
    par,
    shiftsUsed,
    deltaOverPar,
    isNearPar,
    ribbonLabel,
  };
}

export function isCinemaBeatActive(
  flowState: ShiftFlowState,
  hasPendingClearBeat: boolean,
  hasPendingFinaleClimax: boolean,
): boolean {
  return flowState === 'tower_ascending' || hasPendingClearBeat || hasPendingFinaleClimax;
}

export function isChapterUnlocked(progress: ExpeditionProgress, chapterIndex: number): boolean {
  if (chapterIndex <= 1) return true;
  return progress.judgeUnlocked || chapterIndex <= progress.maxUnlockedChapter;
}

/**
 * Single-DOF onboarding: CH.01-CH.03 physically hide the dual-spectrum phase badge
 * until CH.04 Spectral Prism formally introduces phase refraction (unless Judge Mode is active).
 */
export function isSpectrumBadgeVisible(progress: ExpeditionProgress, chapterIndex: number): boolean {
  return progress.judgeUnlocked || chapterIndex >= 4;
}

/** Normalized celestial tower altitude [0..1] across CH.00/01 (0.0) -> CH.08 (1.0). */
export function chapterAltitude(chapterIndex: number): number {
  if (chapterIndex <= 1) return 0;
  return Math.max(0, Math.min(1, (chapterIndex - 1) / 7));
}

export function advanceHintStage(progress: ExpeditionProgress): ExpeditionProgress {
  const nextStage: HintStage = progress.hintStage === 0 ? 1 : 2;
  return { ...progress, hintStage: nextStage };
}

export function resetHintStage(progress: ExpeditionProgress): ExpeditionProgress {
  if (progress.hintStage === 0) return progress;
  return { ...progress, hintStage: 0 };
}

export function setJudgeMode(progress: ExpeditionProgress, enabled: boolean): ExpeditionProgress {
  return {
    ...progress,
    judgeUnlocked: enabled,
    flowState: enabled && progress.flowState === 'playable_title' ? 'exploring' : progress.flowState,
  };
}

export function setFlowState(progress: ExpeditionProgress, flowState: ShiftFlowState): ExpeditionProgress {
  if (progress.flowState === flowState) return progress;
  return { ...progress, flowState };
}

export function recordChapterClear(
  progress: ExpeditionProgress,
  chapterIndex: number,
  shiftsUsed: number,
): ExpeditionProgress {
  if (chapterIndex < 1 || chapterIndex > 8) return progress;
  const prevBest = progress.bestShifts[chapterIndex];
  const nextBest =
    prevBest === undefined || shiftsUsed < prevBest
      ? { ...progress.bestShifts, [chapterIndex]: shiftsUsed }
      : progress.bestShifts;
  const nextUnlocked = Math.max(progress.maxUnlockedChapter, Math.min(8, chapterIndex + 1));
  return {
    ...progress,
    bestShifts: nextBest,
    maxUnlockedChapter: nextUnlocked,
    hintStage: 0,
  };
}

/**
 * Evaluates the 3 concentric Grand Astrolabe ring milestones in CH.08:
 * [0] Eclipse Escapement Gear cranked
 * [1] Spectral Prism refracted beyond Cyan Lattice
 * [2] Summit Sanctum welded in Amber-Ortho (or summit reached)
 */
export function computeArmillaryMilestones(
  chapter: ChapterDef,
  state: GameState,
): ArmillaryMilestones {
  if (chapter.index !== 8) return [false, false, false];
  const gearCranked = (state.turntables[0] ?? 0) !== 0;
  const prismRefracted = state.prismInverted;
  const sanctumWelded =
    state.won ||
    (state.prismInverted &&
      state.isOrtho &&
      computeWeldsForSightline(chapter, state, state.sightline, true).some(
        (w) => w.fromId === 'c8_prism' || w.toId === 'c8_prism',
      ));
  return [gearCranked, prismRefracted, sanctumWelded];
}

export function computeLedgerSummary(
  chapters: readonly ChapterDef[],
  bestShifts: Record<number, number>,
): HorologistLedgerSummary {
  let sCount = 0;
  let clearedCount = 0;
  let totalShifts = 0;
  let totalPar = 0;

  const rows: LedgerChapterRow[] = chapters.map((ch) => {
    const best = bestShifts[ch.index];
    const par = ch.parShifts[0];
    totalPar += par;
    if (best !== undefined) {
      clearedCount++;
      totalShifts += best;
    } else {
      totalShifts += par;
    }
    const rank = best !== undefined ? rankForShifts(best, ch.parShifts) : '--';
    if (rank === 'S') sCount++;
    return {
      index: ch.index,
      code: ch.code,
      title: ch.title,
      best,
      par,
      rank,
    };
  });

  const honorific =
    sCount === chapters.length
      ? 'SOVEREIGN GRAND HOROLOGIST'
      : sCount >= 5
        ? 'MASTER ASTROLABE ARCHITECT'
        : 'KEEPER OF THE EIGHT HORIZONS';

  return {
    sCount,
    clearedCount,
    totalShifts,
    totalPar,
    honorific,
    rows,
  };
}
