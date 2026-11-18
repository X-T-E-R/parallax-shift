import '@fontsource/fraunces/600.css';
import '@fontsource/fraunces/700.css';
import '@fontsource/readex-pro/400.css';
import '@fontsource/readex-pro/600.css';
import '@fontsource/readex-pro/700.css';
import './style.css';

import { CHAPTER_0, CHAPTERS } from './core/chaptersB';
import {
  activeSpectrum,
  type ActionOutcome,
  type ChapterDef,
  type GameState,
  type Sightline,
} from './core/types';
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
import { DioramaStage } from './render/stage';
import { rebuildStageOverlays } from './render/overlays';
import { HorologyAudio } from './audio/synth';
import { HudController } from './ui/hud';
import { bindGameInputs } from './ui/input';

const STORAGE_KEY_V2 = 'parallax_shift_expedition_v2';
const LEGACY_BEST_KEY = 'parallax_shift_best_v1';
const ASCENT_DURATION = 1.1;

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

type ProloguePhase = 'waiting' | 'dolly_wait' | 'auto_walk' | 'beacon_savor' | 'done';
let prologuePhase: ProloguePhase = judgeFromUrl ? 'done' : 'waiting';
let prologueTimer = 0;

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
  if (ascentState !== null) {
    ascentState = null;
    stage.setTransitionPose(0, 0);
  }
  if (prologuePhase !== 'waiting' && prologuePhase !== 'done') {
    prologuePhase = 'done';
  }
  stage.rig.orbitLocked = progress.flowState === 'playable_title';
  syncCinemaGate();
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
    'Inner Ring I Locked · Eclipse Escapement Aligned',
    'Middle Ring II Locked · Spectral Ecliptic Refracted',
    'Outer Ring III Locked · Sovereign Summit Welded',
  ] as const;
  for (let i = 0; i < 3; i++) {
    if (nextM[i] && !prevMilestones[i]) {
      audio.armillaryLock(i as 0 | 1 | 2);
      hud.toast(labels[i], 3200);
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
    hud.toast('Cross onto stable stone before releasing orthographic lock.');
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
  prologuePhase = 'waiting';
  progress = setFlowState(progress, 'playable_title');
  stage.rig.orbitLocked = true;
  stage.loadChapter(CHAPTER_0, state);
  syncAll(true);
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
  if (prologuePhase !== 'waiting') return false;
  audio.unlock();
  const res = tryShift(CHAPTER_0, state);
  if (!res.ok) return false;
  state = res.state;
  prologuePhase = 'dolly_wait';
  prologueTimer = 0.44;
  stage.triggerHitstop(0.12, 1.0);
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
    stage.triggerHitstop(0.12, 1.0);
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
    hud.toast('Twin Resonance Seal unlocked.');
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
      prologueTimer = 0.28;
    } else if (chapter.index < CHAPTERS.length) {
      audio.win(false);
      pendingClearBeat = {
        targetIdx: chapterIdx + 1,
        timer: 0.24,
        clearedChapter: chapter,
        shiftsUsed: state.shiftsUsed,
      };
      syncCinemaGate();
    } else {
      audio.win(true);
      pendingFinaleTimer = 0.85;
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
  stage.triggerHitstop(0.085, 0.65);
  if (state.prismInverted !== prev.prismInverted) {
    audio.prism(state.prismInverted);
    if (chapter.index !== 8) {
      hud.toast(
        state.prismInverted
          ? 'Polarity refracted: Ortho is now Amber Matter.'
          : 'Polarity restored: Ortho is now Cyan Wave.',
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
    autoInteractTileId = null;
    performStep(...stage.rig.worldDirFromScreen(rx, uy));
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
      if (target.tileId === state.playerTileId) {
        performInteract();
        return;
      }
      const dirs = findShortestStepDirs(chapter, state, target.tileId);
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
    if (target.tileId === state.playerTileId) {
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
  // 1. Act 0 ActionTitleBreaker automated trot & cloud liftoff after gap-click or SPACE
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

  // 2. Pending 0.24s lantern-ignition beat on CH.01-07 (CinemaZoomGate active!)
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

  // 3. Seamless 1.1s vertical cloud-piercing ascent transition (CinemaZoomGate active!)
  if (ascentState !== null) {
    ascentState.elapsed += dt;
    const u = Math.min(1, ascentState.elapsed / ASCENT_DURATION);
    const cloudVeil = Math.sin(u * Math.PI);
    const smoothAlt =
      ascentState.fromAlt + (ascentState.toAlt - ascentState.fromAlt) * (u * u * (3 - 2 * u));

    if (u < 0.48) {
      const p = u / 0.48;
      stage.setTransitionPose(-6.2 * p * p, cloudVeil, smoothAlt);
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
      const q = (u - 0.48) / 0.52;
      const easeOut = 1 - Math.pow(1 - q, 3);
      stage.setTransitionPose(6.6 * (1 - easeOut), cloudVeil, smoothAlt);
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

  // 5. Pathfinding step queue + direct 3D prism/lever walk-and-act arrival trigger
  if (walkQueue.length > 0) {
    walkTimer -= dt;
    if (walkTimer <= 0) {
      const next = walkQueue.shift()!;
      const isPrologueAuto = progress.flowState === 'playable_title' && prologuePhase === 'auto_walk';
      if (!performStep(next[0], next[1], isPrologueAuto)) {
        walkQueue = [];
        autoInteractTileId = null;
      } else {
        walkTimer = isPrologueAuto ? 0.175 : 0.195;
        if (walkQueue.length === 0 && autoInteractTileId !== null) {
          const targetId = autoInteractTileId;
          autoInteractTileId = null;
          if (state.playerTileId === targetId && !state.won) {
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

let lastTime = performance.now();
function loop(now: number) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  advanceSimulation(dt);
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
  getState: () => ({
    chapterIndex: chapter.index,
    title: chapter.title,
    ...state,
    orthoBlend: stage.rig.orthoBlend,
  }),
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
