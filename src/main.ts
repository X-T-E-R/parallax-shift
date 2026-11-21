import '@fontsource/fraunces/600.css';
import '@fontsource/fraunces/700.css';
import '@fontsource/readex-pro/400.css';
import '@fontsource/readex-pro/600.css';
import '@fontsource/readex-pro/700.css';
import './style.css';

import * as THREE from 'three';
import { CHAPTER_0, CHAPTERS } from './core/chaptersB';
import {
  SIGHTLINE_THETA,
  activeSpectrum,
  type ActionOutcome,
  type ChapterDef,
  type GameState,
  type Sightline,
} from './core/types';
import { clamp01, cubicInOut, cubicOut } from './core/easing';
import {
  advanceHintStage,
  chapterAltitude,
  computeArmillaryMilestones,
  createExpeditionProgress,
  isCinemaBeatActive,
  recordChapterClear,
  resetHintStage,
  retireOnboardingCue,
  setFlowState,
  setJudgeMode,
  type ArmillaryMilestones,
  type ExpeditionProgress,
} from './core/expeditionArc';
import { computeWeldsForSightline, resolveTiles } from './core/topology';
import {
  createInitialState,
  findShortestStepDirs,
  tryInteract,
  trySetSightline,
  tryShift,
  tryStep,
} from './core/actions';
import { applySolverAction, findNextHintSightline, solveChapter } from './core/solver';
import { DioramaStage, type IntroChoreographyParams } from './render/stage';
import { STEP_DURATION } from './render/courier';
import { ISO_PHI, SHIFT_MORPH_SEC, computeChapterFraming } from './render/camera';
import { rebuildStageOverlays } from './render/overlays';
import { HorologyAudio } from './audio/synth';
import { HudController } from './ui/hud';
import { bindGameInputs } from './ui/input';

const STORAGE_KEY_V2 = 'parallax_shift_expedition_v2';
const LEGACY_BEST_KEY = 'parallax_shift_best_v1';

// R8 Monument Valley Serene S-Curve Pacing + Snappy 0.16s Responsive Puzzle Step
const COLD_OPEN_TOTAL_SEC = 4.2;
const COLD_OPEN_FAST_SETTLE_SEC = 0.6;
const WALK_STEP_SEC = STEP_DURATION; // 0.16s snappy tile-to-tile step (0.15s-0.18s flow!)
const WELD_CHIME_HOLD_SEC = 0.09; // 90ms crisp kintsugi weld lock pause (0 screen shake!)
const PROLOGUE_FLATTEN_WAIT_SEC = WELD_CHIME_HOLD_SEC + SHIFT_MORPH_SEC + 0.05;
const LANTERN_HOLD_SEC = 0.95;
const ASCENT_DURATION = 2.4;
const FINALE_CLIMAX_SEC = 1.65;
// Exact point on the (+1,+1,+1) optical ray connecting c0_s2 (0.5,0,0) and c0_e0 (2.5,2,2)
// with s = -0.15 so the monument sits vertically centered in the 1920x1080 frame!
const CH0_SEAM_OPTICAL_CENTER = new THREE.Vector3(0.35, -0.15, -0.15);

const params = new URLSearchParams(window.location.search);
const judgeFromUrl = params.get('judge') === '1' || params.get('judge') === 'true';

function loadSavedExpedition(): ExpeditionProgress {
  let savedBest: Record<number, number> = {};
  let savedMax = 1;
  let savedCueRetired = false;
  try {
    const rawV2 = localStorage.getItem(STORAGE_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as {
        bestShifts?: Record<number, number>;
        maxUnlockedChapter?: number;
        onboardingCueRetired?: boolean;
      };
      if (parsed.bestShifts) savedBest = parsed.bestShifts;
      if (typeof parsed.maxUnlockedChapter === 'number') savedMax = parsed.maxUnlockedChapter;
      if (typeof parsed.onboardingCueRetired === 'boolean') savedCueRetired = parsed.onboardingCueRetired;
    } else {
      const rawV1 = localStorage.getItem(LEGACY_BEST_KEY);
      if (rawV1) savedBest = JSON.parse(rawV1) as Record<number, number>;
    }
  } catch {
    savedBest = {};
  }
  return createExpeditionProgress(judgeFromUrl, savedBest, savedMax, savedCueRetired);
}

let progress: ExpeditionProgress = loadSavedExpedition();

function persistProgress() {
  try {
    localStorage.setItem(
      STORAGE_KEY_V2,
      JSON.stringify({
        bestShifts: progress.bestShifts,
        maxUnlockedChapter: progress.maxUnlockedChapter,
        onboardingCueRetired: progress.onboardingCueRetired,
      }),
    );
  } catch {
    // Ignore storage errors in sandboxed iframes
  }
}

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const audio = new HorologyAudio(params.has('mute'));

let chapterIdx = 0;
let chapter: ChapterDef = judgeFromUrl ? CHAPTERS[0] : CHAPTER_0;
let state: GameState = createInitialState(chapter);
let undoStack: GameState[] = [];
let walkQueue: (readonly [number, number])[] = [];
let walkTimer = 0;
let autoInteractTileId: string | null = null;
let prevMilestones: ArmillaryMilestones = [false, false, false];

type ProloguePhase = 'cold_open' | 'waiting' | 'dolly_wait' | 'auto_walk' | 'beacon_savor' | 'done';
let prologuePhase: ProloguePhase = judgeFromUrl ? 'done' : 'cold_open';
let prologueTimer = 0;

interface ColdOpenState {
  active: boolean;
  elapsed: number;
  fastSettling: boolean;
  fastElapsed: number;
  fastStartElapsed: number;
  chimePlayed: boolean;
  chordPlayed: boolean;
  titleAlpha: number;
}

const coldOpen: ColdOpenState = {
  active: !judgeFromUrl,
  elapsed: 0,
  fastSettling: false,
  fastElapsed: 0,
  fastStartElapsed: 0,
  chimePlayed: false,
  chordPlayed: false,
  titleAlpha: judgeFromUrl ? 1 : 0,
};

let pendingClearBeat: {
  targetIdx: number;
  timer: number;
  clearedChapter: ChapterDef;
  shiftsUsed: number;
} | null = null;

let ascentState: {
  targetIdx: number;
  elapsed: number;
  swapped: boolean;
  fromAlt: number;
  toAlt: number;
} | null = null;

let pendingFinaleTimer: number | null = null;

function syncCinemaGate() {
  hud.setCinemaMode(
    isCinemaBeatActive(
      progress.flowState,
      pendingClearBeat !== null,
      pendingFinaleTimer !== null,
    ),
  );
}

function cancelTransitions() {
  pendingClearBeat = null;
  pendingFinaleTimer = null;
  autoInteractTileId = null;
  if (coldOpen.active) {
    coldOpen.active = false;
    coldOpen.fastSettling = false;
    coldOpen.titleAlpha = 1;
    stage.applyIntroChoreography(null);
    hud.setTitleIntroReveal(1);
  }
  if (ascentState !== null) {
    ascentState = null;
    stage.setTransitionPose(0, 0);
  }
  if (prologuePhase !== 'waiting' && prologuePhase !== 'cold_open' && prologuePhase !== 'done') {
    prologuePhase = 'done';
  }
  stage.rig.orbitLocked = progress.flowState === 'playable_title';
  syncCinemaGate();
}

/**
 * Evaluates & applies the 4.2s real-time 3D Astral Astrolabe cold open at virtual timeline `t`:
 * - 0.0s–1.4s: Broken ivory stone piers rise out of golden clouds as brass astrolabe rings align.
 * - 1.2s–2.9s: 1.7s cubicInOut camera crane from broken-gap off-axis angle into exact optical sweet spot
 *              where the golden weld-seam ring flashes across the perspective chasm.
 * - 2.9s–4.2s: Camera glides to right-2/3 framing while the 3px stone-brass title plaque dissolves in over 0.95s.
 */
function applyColdOpenAtTime(t: number) {
  const settled = computeChapterFraming(CHAPTER_0, stage.rig.aspect);
  stage.rig.baseHalfHeight = settled.halfHeight;

  const uA = clamp01(t / 1.38);
  const liftCurveA = 0.3 * cubicOut(uA) + 0.7 * cubicInOut(uA);
  const pierAY = -3.4 * (1 - liftCurveA);

  const uB = clamp01((t - 0.14) / 1.3);
  const liftCurveB = 0.3 * cubicOut(uB) + 0.7 * cubicInOut(uB);
  const pierBY = -4.5 * (1 - liftCurveB);

  const plinthSpinOffset = -0.95 * (1 - cubicInOut(clamp01(t / 1.55)));
  const mistOpacity = 0.95 * (1 - cubicInOut(clamp01((t - 1.25) / 1.65)));
  const cloudVeil = 0.22 * (1 - cubicInOut(clamp01(t / 1.55)));

  const uCrane = cubicInOut(clamp01((t - 1.2) / 1.7));
  const theta0 = SIGHTLINE_THETA[0] - 0.68;
  const theta1 = SIGHTLINE_THETA[0];
  const theta = theta0 + (theta1 - theta0) * uCrane;
  const phi = ISO_PHI + 0.11 * (1 - uCrane);
  const zoom = 1.02 + (1.0 - 1.02) * uCrane;

  const uRiseTrack = cubicInOut(clamp01(t / 1.45));
  const riseCenter = new THREE.Vector3(
    CH0_SEAM_OPTICAL_CENTER.x + 0.45 * (1 - uCrane),
    CH0_SEAM_OPTICAL_CENTER.y - 0.55 * (1 - uRiseTrack),
    CH0_SEAM_OPTICAL_CENTER.z + 0.35 * (1 - uCrane),
  );
  const uPan = cubicInOut(clamp01((t - 2.84) / 1.26));
  const camCenter = new THREE.Vector3().lerpVectors(riseCenter, settled.center, uPan);
  stage.rig.setCinematicPose(camCenter, theta, phi, zoom);

  const weldFlashBoost =
    t >= 2.15 && t <= 3.12 ? Math.sin(((t - 2.15) / 0.97) * Math.PI) : 0;

  if (!coldOpen.chimePlayed && t >= 2.42) {
    coldOpen.chimePlayed = true;
    audio.opticalIntroChime();
  }

  const introParams: IntroChoreographyParams = {
    pierAY,
    pierBY,
    plinthSpinOffset,
    mistOpacity,
    cloudVeil,
    weldFlashBoost,
  };
  stage.applyIntroChoreography(introParams);

  const titleAlpha = cubicInOut(clamp01((t - 2.9) / 0.95));
  coldOpen.titleAlpha = titleAlpha;
  hud.setTitleIntroReveal(titleAlpha);
}

function triggerColdOpenFastSettle(): boolean {
  if (!coldOpen.active || prologuePhase !== 'cold_open') return false;
  audio.unlock();
  if (!coldOpen.chordPlayed) {
    coldOpen.chordPlayed = true;
    audio.astralIntroChord();
  }
  if (coldOpen.elapsed >= 2.9) return false;
  if (!coldOpen.fastSettling) {
    coldOpen.fastSettling = true;
    coldOpen.fastElapsed = 0;
    coldOpen.fastStartElapsed = coldOpen.elapsed;
  }
  return true;
}

function syncAll(instant = false, stepOutcome?: ActionOutcome) {
  audio.setSpectrum(activeSpectrum(state));
  stage.syncState(chapter, state, instant, stepOutcome);
  hud.sync(chapter, state, progress, undoStack.length > 0);
  hud.syncFovealState(chapter, state, progress, stage.fovealTelemetry.locked);
  syncCinemaGate();
}

function checkArmillaryMilestones() {
  if (chapter.index !== 8) {
    prevMilestones = [false, false, false];
    return;
  }
  const nextM = computeArmillaryMilestones(chapter, state);
  const labels = [
    '第 1 道星环已点亮',
    '第 2 道星环已点亮',
    '第 3 道星环已点亮',
  ] as const;
  for (let i = 0; i < 3; i++) {
    if (nextM[i] && !prevMilestones[i]) {
      audio.armillaryLock(i as 0 | 1 | 2);
      hud.toast(labels[i], 3400);
    }
  }
  prevMilestones = nextM;
}

const stage = new DioramaStage(canvas, {
  onOrbitSightline: (nextSightline: Sightline) => {
    if (progress.flowState !== 'exploring') return false;
    const res = trySetSightline(chapter, state, nextSightline);
    if (!res.ok) return false;
    if (res.state !== state) {
      state = res.state;
      checkArmillaryMilestones();
      syncAll();
    }
    return true;
  },
  onDetentEnter: (s: Sightline) => {
    if (progress.flowState !== 'exploring') return;
    const hasWelds = computeWeldsForSightline(chapter, state, s, true).length > 0;
    audio.orbitTick(hasWelds);
  },
  onBlockedUnlock: () => {
    audio.denied();
    hud.toast('请先走到普通石砖上，再转动恢复立体视角。');
  },
});

const hud = new HudController({
  onFlattenTitle: () => {
    performShift();
  },
  onSelectChapter: (idx) => {
    if (idx < 0) {
      hud.toggleDrawer(chapterIdx, progress);
      return;
    }
    loadChapter(idx);
  },
  onToggleJudge: () => toggleJudge(),
  onShift: () => performShift(),
  onOrbitDelta: (delta) => orbitBy(delta),
  onInteract: () => performInteract(),
  onHint: () => handleHint(),
  onUndo: () => performUndo(),
  onReset: () => performReset(),
  onToggleSound: () => {
    audio.setMuted(!audio.muted);
    return audio.muted;
  },
});
hud.syncSoundLabel(audio.muted);

function toggleMute() {
  audio.setMuted(!audio.muted);
  hud.syncSoundLabel(audio.muted);
}

function toggleJudge(force?: boolean) {
  const nextJudge = force !== undefined ? force : !progress.judgeUnlocked;
  const wasTitle = progress.flowState === 'playable_title';
  progress = setJudgeMode(progress, nextJudge);
  if (wasTitle && nextJudge) {
    cancelTransitions();
    prologuePhase = 'done';
    hud.enterGameplay();
    loadChapter(0);
    return;
  }
  hud.refreshDrawerIfOpen(progress);
  syncAll(true);
}

function bootPlayableTitle() {
  cancelTransitions();
  chapter = CHAPTER_0;
  state = createInitialState(CHAPTER_0);
  undoStack = [];
  walkQueue = [];
  progress = setFlowState(progress, 'playable_title');
  stage.rig.orbitLocked = true;
  stage.loadChapter(CHAPTER_0, state);
  syncAll(true);

  prologuePhase = 'cold_open';
  coldOpen.active = true;
  coldOpen.elapsed = 0;
  coldOpen.fastSettling = false;
  coldOpen.fastElapsed = 0;
  coldOpen.fastStartElapsed = 0;
  coldOpen.chimePlayed = false;
  coldOpen.chordPlayed = false;
  coldOpen.titleAlpha = 0;
  applyColdOpenAtTime(0);
  stage.stepFrame(0.001);
}

function loadChapter(idx: number) {
  cancelTransitions();
  prologuePhase = 'done';
  progress = resetHintStage(setFlowState(progress, 'exploring'));
  stage.rig.orbitLocked = false;
  chapterIdx = Math.max(0, Math.min(CHAPTERS.length - 1, idx));
  chapter = CHAPTERS[chapterIdx];
  state = createInitialState(chapter);
  undoStack = [];
  walkQueue = [];
  prevMilestones = [false, false, false];
  hud.enterGameplay();
  hud.hideModals();
  hud.hideAscentRibbon();
  hud.clearToast();
  stage.loadChapter(chapter, state);
  syncAll(true);
}

function startTowerAscent(targetIdx: number) {
  const clampedIdx = Math.max(0, Math.min(CHAPTERS.length - 1, targetIdx));
  pendingClearBeat = null;
  pendingFinaleTimer = null;
  walkQueue = [];
  autoInteractTileId = null;
  progress = resetHintStage(setFlowState(progress, 'tower_ascending'));
  stage.setMeridianHint(null);
  stage.rig.orbitLocked = true;
  audio.cloudAscent();
  ascentState = {
    targetIdx: clampedIdx,
    elapsed: 0,
    swapped: false,
    fromAlt: stage.currentAltitude,
    toAlt: chapterAltitude(CHAPTERS[clampedIdx].index),
  };
  syncCinemaGate();
}

function triggerPlayableTitleFlatten(): boolean {
  if (coldOpen.active && coldOpen.elapsed < 2.9) {
    return triggerColdOpenFastSettle();
  }
  if (coldOpen.active) {
    // Finish any remaining fraction of the plaque dissolve cleanly before starting the SHIFT flatten
    coldOpen.active = false;
    coldOpen.fastSettling = false;
    coldOpen.titleAlpha = 1;
    const settled = computeChapterFraming(CHAPTER_0, stage.rig.aspect);
    stage.rig.frameChapter(settled.center, settled.halfHeight, state.sightline, true);
    stage.applyIntroChoreography(null);
    hud.setTitleIntroReveal(1);
    prologuePhase = 'waiting';
  }
  if (prologuePhase !== 'waiting') return false;
  audio.unlock();
  const res = tryShift(CHAPTER_0, state);
  if (!res.ok) return false;
  state = res.state;
  prologuePhase = 'dolly_wait';
  prologueTimer = PROLOGUE_FLATTEN_WAIT_SEC;
  stage.triggerHitstop(WELD_CHIME_HOLD_SEC, 1.0);
  audio.shift(true, activeSpectrum(state), 1);
  hud.dissolvePlayableTitle();
  syncAll();
  return true;
}

function performShift(): boolean {
  if (hud.modalOpen || progress.flowState === 'tower_ascending') return false;
  if (progress.flowState === 'playable_title') {
    return triggerPlayableTitleFlatten();
  }
  if (pendingClearBeat || pendingFinaleTimer !== null) return false;

  walkQueue = [];
  autoInteractTileId = null;
  const res = tryShift(chapter, state);
  if (!res.ok) {
    audio.denied();
    stage.rig.triggerBlockedTug(1);
    if (res.reason) hud.toast(res.reason);
    return false;
  }
  undoStack.push(state);
  state = res.state;
  progress = resetHintStage(progress);
  stage.setMeridianHint(null);
  const weldCount = computeWeldsForSightline(chapter, state, state.sightline, state.isOrtho).length;
  if (state.isOrtho && weldCount > 0) {
    stage.triggerHitstop(WELD_CHIME_HOLD_SEC, 1.0);
    if (!progress.onboardingCueRetired) {
      progress = retireOnboardingCue(progress);
      persistProgress();
    }
  }
  audio.shift(state.isOrtho, activeSpectrum(state), weldCount);
  checkArmillaryMilestones();
  syncAll();
  return true;
}

function orbitBy(delta: -1 | 1) {
  if (hud.modalOpen || progress.flowState !== 'exploring') return;
  if (pendingClearBeat || pendingFinaleTimer !== null) return;
  walkQueue = [];
  autoInteractTileId = null;
  const next = ((((state.sightline + delta) % 4) + 4) % 4) as Sightline;
  const res = trySetSightline(chapter, state, next);
  if (!res.ok) {
    audio.denied();
    stage.rig.triggerBlockedTug(delta);
    if (res.reason) hud.toast(res.reason);
    return;
  }
  state = res.state;
  const hasWelds = computeWeldsForSightline(chapter, state, state.sightline, true).length > 0;
  audio.orbitTick(hasWelds);
  checkArmillaryMilestones();
  syncAll();
}

function handleHint() {
  if (hud.modalOpen || progress.flowState !== 'exploring') return;
  progress = advanceHintStage(progress);
  const targetSightline = findNextHintSightline(chapter, state);
  stage.setMeridianHint(targetSightline);
  audio.meridianHint();
  if (progress.hintStage === 1) {
    hud.clearToast();
  } else {
    hud.toast(chapter.hint, 4800);
  }
  hud.sync(chapter, state, progress, undoStack.length > 0);
}

function performStep(dx: number, dz: number, allowPrologueAuto = false): boolean {
  if (hud.modalOpen || progress.flowState === 'tower_ascending') return false;
  if (progress.flowState === 'playable_title' && !allowPrologueAuto) return false;
  if (pendingClearBeat || pendingFinaleTimer !== null) return false;

  const res = tryStep(chapter, state, dx, dz);
  if (!res.ok) {
    if (res.reason && !allowPrologueAuto) hud.toast(res.reason);
    return false;
  }
  if (!allowPrologueAuto) undoStack.push(state);
  state = res.state;
  audio.step(!!res.weldedStep);
  if (res.justUnlockedSeal) {
    audio.sealUnlock();
    hud.toast('机关门已打开。');
  }
  checkArmillaryMilestones();
  syncAll(false, res);

  if (state.won) {
    walkQueue = [];
    autoInteractTileId = null;
    stage.actors.celebrate();
    if (chapter.index === 0) {
      audio.win(false);
      prologuePhase = 'beacon_savor';
      prologueTimer = LANTERN_HOLD_SEC;
    } else if (chapter.index < CHAPTERS.length) {
      audio.win(false);
      pendingClearBeat = {
        targetIdx: chapterIdx + 1,
        timer: LANTERN_HOLD_SEC,
        clearedChapter: chapter,
        shiftsUsed: state.shiftsUsed,
      };
      syncCinemaGate();
    } else {
      audio.win(true);
      pendingFinaleTimer = FINALE_CLIMAX_SEC;
      syncCinemaGate();
    }
  }
  return true;
}

function performInteract(): boolean {
  if (hud.modalOpen || progress.flowState !== 'exploring') return false;
  if (pendingClearBeat || pendingFinaleTimer !== null) return false;
  walkQueue = [];
  autoInteractTileId = null;
  const prev = state;
  const res = tryInteract(chapter, state);
  if (!res.ok) {
    if (res.reason) hud.toast(res.reason);
    return false;
  }
  undoStack.push(prev);
  state = res.state;
  if (state.prismInverted !== prev.prismInverted) {
    audio.prism(state.prismInverted);
    if (chapter.index !== 8) {
      hud.toast(
        state.prismInverted
          ? '光色已切换：平面视角变为黄光实桥'
          : '光色已切换：平面视角变为蓝光通道',
      );
    }
  } else {
    audio.turntable();
  }
  checkArmillaryMilestones();
  syncAll();
  return true;
}

function performUndo() {
  if (progress.flowState === 'playable_title' || progress.flowState === 'tower_ascending') return;
  cancelTransitions();
  walkQueue = [];
  const prev = undoStack.pop();
  if (!prev) return;
  hud.hideModals();
  progress = resetHintStage(setFlowState(progress, 'exploring'));
  stage.setMeridianHint(null);
  state = prev;
  prevMilestones = computeArmillaryMilestones(chapter, state);
  audio.undo();
  syncAll(true);
}

function performReset() {
  if (progress.flowState === 'playable_title' || progress.flowState === 'tower_ascending') return;
  cancelTransitions();
  walkQueue = [];
  hud.hideModals();
  progress = resetHintStage(setFlowState(progress, 'exploring'));
  stage.setMeridianHint(null);
  undoStack.push(state);
  state = createInitialState(chapter);
  prevMilestones = [false, false, false];
  audio.undo();
  syncAll(true);
}

bindGameInputs(canvas, stage, hud, {
  onShift: () => performShift(),
  onOrbitDelta: (d) => orbitBy(d),
  onInteract: () => performInteract(),
  onHint: () => handleHint(),
  onUndo: () => performUndo(),
  onReset: () => performReset(),
  onToggleDrawer: () => hud.toggleDrawer(chapterIdx, progress),
  onToggleMute: () => toggleMute(),
  onStepScreen: (rx, uy) => {
    if (coldOpen.active && coldOpen.elapsed < 2.9) {
      triggerColdOpenFastSettle();
      return;
    }
    autoInteractTileId = null;
    performStep(...stage.rig.worldDirFromScreen(rx, uy));
  },
  onCanvasClick: () => {
    if (progress.flowState === 'playable_title' && coldOpen.active && coldOpen.elapsed < 2.9) {
      return triggerColdOpenFastSettle();
    }
    return false;
  },
  onWorldTargetClick: (target) => {
    if (!target) return;
    audio.unlock();

    if (progress.flowState === 'playable_title') {
      if (target.kind === 'seam') triggerPlayableTitleFlatten();
      return;
    }
    if (progress.flowState !== 'exploring') return;

    if (target.kind === 'seam') {
      performShift();
      return;
    }

    if (target.kind === 'interact') {
      autoInteractTileId = null;
      if (
        target.tileId === state.playerTileId ||
        (state.isOrtho && target.tileId === state.twinTileId)
      ) {
        performInteract();
        return;
      }
      const dirs = findShortestStepDirs(chapter, state, target.tileId, true);
      if (dirs && dirs.length > 0) {
        walkQueue = [...dirs];
        walkTimer = 0;
        autoInteractTileId = target.tileId;
      } else {
        audio.blockedTap();
      }
      return;
    }

    autoInteractTileId = null;
    if (
      target.tileId === state.playerTileId ||
      (state.isOrtho && target.tileId === state.twinTileId)
    ) {
      performInteract();
      return;
    }
    const dirs = findShortestStepDirs(chapter, state, target.tileId);
    if (dirs?.length) {
      walkQueue = [...dirs];
      walkTimer = 0;
    } else {
      audio.blockedTap();
    }
  },
});

if (judgeFromUrl) {
  hud.enterGameplay();
  loadChapter(0);
} else {
  bootPlayableTitle();
}

function advanceSimulation(dt: number) {
  // 0. 4.2s Astral Astrolabe 3D Cold Open (rising ivory piers -> camera crane -> optical weld flash -> plaque dissolve)
  if (progress.flowState === 'playable_title' && coldOpen.active) {
    if (coldOpen.fastSettling) {
      coldOpen.fastElapsed = Math.min(COLD_OPEN_FAST_SETTLE_SEC, coldOpen.fastElapsed + dt);
      const uFast = cubicInOut(coldOpen.fastElapsed / COLD_OPEN_FAST_SETTLE_SEC);
      coldOpen.elapsed =
        coldOpen.fastStartElapsed + (COLD_OPEN_TOTAL_SEC - coldOpen.fastStartElapsed) * uFast;
    } else {
      coldOpen.elapsed = Math.min(COLD_OPEN_TOTAL_SEC, coldOpen.elapsed + dt);
    }

    applyColdOpenAtTime(coldOpen.elapsed);

    if (coldOpen.elapsed >= COLD_OPEN_TOTAL_SEC - 1e-4) {
      coldOpen.active = false;
      coldOpen.fastSettling = false;
      coldOpen.elapsed = COLD_OPEN_TOTAL_SEC;
      coldOpen.titleAlpha = 1;
      prologuePhase = 'waiting';
      const settled = computeChapterFraming(CHAPTER_0, stage.rig.aspect);
      stage.rig.frameChapter(settled.center, settled.halfHeight, state.sightline, true);
      stage.applyIntroChoreography(null);
      hud.setTitleIntroReveal(1);
    }
  }

  // 1. Act 0 ActionTitleBreaker serene walk & cloud liftoff after 1,350ms optical SHIFT flatten
  if (progress.flowState === 'playable_title') {
    if (prologuePhase === 'dolly_wait') {
      prologueTimer -= dt;
      if (prologueTimer <= 0) {
        prologuePhase = 'auto_walk';
        walkQueue = [
          [1, 0],
          [1, 0],
          [1, 0],
          [1, 0],
        ];
        walkTimer = 0.01;
      }
    } else if (prologuePhase === 'beacon_savor') {
      prologueTimer -= dt;
      if (prologueTimer <= 0) {
        prologuePhase = 'done';
        startTowerAscent(0);
      }
    }
  }

  // 2. Pending 950ms lantern-ignition hold on CH.01-07 (CinemaZoomGate active!)
  if (pendingClearBeat !== null) {
    pendingClearBeat.timer -= dt;
    if (pendingClearBeat.timer <= 0) {
      const { clearedChapter, shiftsUsed, targetIdx } = pendingClearBeat;
      pendingClearBeat = null;
      progress = recordChapterClear(progress, clearedChapter.index, shiftsUsed);
      persistProgress();
      hud.showAscentRibbon(clearedChapter, shiftsUsed);
      startTowerAscent(targetIdx);
    }
  }

  // 3. Serene 2.40s cubicInOut vertical cloud-piercing tower ascent (CinemaZoomGate active!)
  if (ascentState !== null) {
    ascentState.elapsed += dt;
    const u = Math.min(1, ascentState.elapsed / ASCENT_DURATION);
    const cloudVeil = Math.sin(u * Math.PI);
    const smoothAlt =
      ascentState.fromAlt + (ascentState.toAlt - ascentState.fromAlt) * cubicInOut(u);

    if (u < 0.5) {
      const p = cubicInOut(u / 0.5);
      stage.setTransitionPose(-6.4 * p, cloudVeil, smoothAlt);
    } else {
      if (!ascentState.swapped) {
        ascentState.swapped = true;
        chapterIdx = ascentState.targetIdx;
        chapter = CHAPTERS[chapterIdx];
        state = createInitialState(chapter);
        undoStack = [];
        walkQueue = [];
        prevMilestones = [false, false, false];
        hud.enterGameplay();
        hud.clearToast();
        stage.loadChapter(chapter, state, true);
        syncAll(true);
      }
      const q = cubicInOut((u - 0.5) / 0.5);
      stage.setTransitionPose(6.6 * (1 - q), cloudVeil, smoothAlt);
    }

    if (u >= 1) {
      const finalAlt = ascentState.toAlt;
      ascentState = null;
      stage.setTransitionPose(0, 0, finalAlt);
      stage.rig.orbitLocked = false;
      progress = setFlowState(progress, 'exploring');
      syncAll(true);
    }
  }

  // 4. CH.08 3-ring Grand Astrolabe ignition climax -> Grand Horologist Ledger
  if (pendingFinaleTimer !== null) {
    pendingFinaleTimer -= dt;
    if (pendingFinaleTimer <= 0) {
      pendingFinaleTimer = null;
      progress = recordChapterClear(progress, chapter.index, state.shiftsUsed);
      progress = setFlowState(progress, 'grand_finale');
      persistProgress();
      syncCinemaGate();
      hud.showFinale(progress);
    }
  }

  // 5. Pathfinding step queue (160ms/tile snappy stride) + direct 3D prism/lever walk-and-act arrival trigger
  if (walkQueue.length > 0) {
    walkTimer -= dt;
    if (walkTimer <= 0) {
      const next = walkQueue.shift()!;
      const isPrologueAuto = progress.flowState === 'playable_title' && prologuePhase === 'auto_walk';
      if (!performStep(next[0], next[1], isPrologueAuto)) {
        walkQueue = [];
        autoInteractTileId = null;
      } else {
        walkTimer = WALK_STEP_SEC;
        if (walkQueue.length === 0 && autoInteractTileId !== null) {
          const targetId = autoInteractTileId;
          autoInteractTileId = null;
          if (
            (state.playerTileId === targetId || (state.isOrtho && state.twinTileId === targetId)) &&
            !state.won
          ) {
            performInteract();
          }
        }
      }
    }
  }

  stage.stepFrame(dt);
  const fov = stage.fovealTelemetry;
  audio.updateAlignmentOvertone(fov.approach, fov.hasValidSeam, state.isOrtho, dt);
  hud.syncFovealState(chapter, state, progress, fov.locked);
  syncCinemaGate();
}

let lastTime: number | null = null;
let manualClockLocked = false;
function loop(now: number) {
  requestAnimationFrame(loop);
  if (lastTime === null || now < lastTime) {
    lastTime = now;
    return;
  }
  const dt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000));
  lastTime = now;
  if (!manualClockLocked) {
    advanceSimulation(dt);
  }
}
requestAnimationFrame(loop);

(window as unknown as Record<string, unknown>).__parallax = {
  ready: () => stage.actors.ready,
  start: () => {
    cancelTransitions();
    prologuePhase = 'done';
    hud.enterGameplay();
    if (chapter.index === 0) loadChapter(0);
  },
  loadChapter: (idx: number) => {
    loadChapter(idx);
  },
  setJudgeMode: (on: boolean) => {
    toggleJudge(on);
  },
  shift: () => performShift(),
  setSightline: (s: Sightline) => {
    const r = trySetSightline(chapter, state, s);
    if (r.ok) {
      state = r.state;
      checkArmillaryMilestones();
      syncAll();
    }
    return r.ok;
  },
  poseCamera: (theta: number, phi?: number) => {
    const nearS = stage.rig.alignmentPreview().sightline;
    stage.rig.setFreePose(theta, phi, true);
    const align = stage.rig.alignmentPreview();
    if (align.strength > 0) {
      const r = trySetSightline(chapter, state, align.sightline);
      if (r.ok) state = r.state;
    } else if (nearS !== undefined) {
      rebuildStageOverlays(
        (stage as any).weldOverlay,
        (stage as any).ghostOverlay,
        (stage as any).laserGroup,
        stage.palette,
        chapter,
        state,
        resolveTiles(chapter, state),
        align.sightline,
      );
    }
    stage.stepFrame(0.001);
    audio.updateAlignmentOvertone(
      stage.fovealTelemetry.approach,
      stage.fovealTelemetry.hasValidSeam,
      state.isOrtho,
      0.016,
    );
    hud.syncFovealState(chapter, state, progress, stage.fovealTelemetry.locked);
  },
  projectWorld: (x: number, y: number, z: number) => stage.projectWorldToScreen([x, y, z]),
  interact: () => performInteract(),
  hint: () => handleHint(),
  step: (dx: number, dz: number) => performStep(dx, dz),
  closeModals: () => hud.hideModals(),
  solveCurrent: () => {
    cancelTransitions();
    if (chapter.index === 0) {
      triggerPlayableTitleFlatten();
      return state;
    }
    for (const a of solveChapter(chapter).actions) {
      const r = applySolverAction(chapter, state, a);
      if (r.ok) {
        undoStack.push(state);
        state = r.state;
      }
    }
    prevMilestones = computeArmillaryMilestones(chapter, state);
    syncAll(true);
    if (state.won) {
      progress = recordChapterClear(progress, chapter.index, state.shiftsUsed);
      persistProgress();
      if (chapter.index === CHAPTERS.length) {
        progress = setFlowState(progress, 'grand_finale');
        syncCinemaGate();
        hud.showFinale(progress);
      } else {
        hud.showAscentRibbon(chapter, state.shiftsUsed);
        startTowerAscent(chapterIdx + 1);
      }
    }
    return state;
  },
  stepFrames: (n: number, dt = 1 / 60) => {
    for (let i = 0; i < n; i++) advanceSimulation(dt);
  },
  lockClock: (locked: boolean) => {
    manualClockLocked = locked;
  },
  resetColdOpen: () => {
    bootPlayableTitle();
  },
  getState: () => ({
    chapterIndex: chapter.index,
    title: chapter.title,
    ...state,
    orthoBlend: stage.rig.orthoBlend,
    theta: stage.rig.theta,
    phi: stage.rig.phi,
  }),
  getIntro: () => ({
    active: coldOpen.active,
    elapsed: +coldOpen.elapsed.toFixed(4),
    fastSettling: coldOpen.fastSettling,
    titleAlpha: +coldOpen.titleAlpha.toFixed(4),
    prologuePhase,
  }),
  fastSettleIntro: () => triggerColdOpenFastSettle(),
  getFoveal: () => ({
    ...stage.fovealTelemetry,
    overtoneFreqHz: audio.overtoneFreqHz,
    hitstopMs: stage.hitstopMs,
    cinema: document.body.dataset.cinema === 'true',
  }),
  getExpedition: () => ({
    flowState: progress.flowState,
    judgeUnlocked: progress.judgeUnlocked,
    maxUnlockedChapter: progress.maxUnlockedChapter,
    onboardingCueRetired: progress.onboardingCueRetired,
    hintStage: progress.hintStage,
    bestShifts: { ...progress.bestShifts },
    altitude: +stage.currentAltitude.toFixed(4),
    armillaryMilestones: computeArmillaryMilestones(chapter, state),
  }),
};
