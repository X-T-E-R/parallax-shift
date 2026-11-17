import '@fontsource/fraunces/600.css';
import '@fontsource/fraunces/700.css';
import '@fontsource/readex-pro/400.css';
import '@fontsource/readex-pro/600.css';
import '@fontsource/readex-pro/700.css';
import './style.css';

import { CHAPTERS } from './core/chaptersB';
import {
  activeSpectrum,
  type ActionOutcome,
  type ChapterDef,
  type GameState,
  type Sightline,
} from './core/types';
import { computeWeldsForSightline, resolveTiles } from './core/topology';
import {
  createInitialState,
  findShortestStepDirs,
  tryInteract,
  trySetSightline,
  tryShift,
  tryStep,
} from './core/actions';
import { applySolverAction, solveChapter } from './core/solver';
import { DioramaStage } from './render/stage';
import { rebuildStageOverlays } from './render/overlays';
import { HorologyAudio } from './audio/synth';
import { HudController } from './ui/hud';
import { bindGameInputs } from './ui/input';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const audio = new HorologyAudio(new URLSearchParams(window.location.search).has('mute'));

let chapterIdx = 0;
let chapter: ChapterDef = CHAPTERS[0];
let state: GameState = createInitialState(chapter);
let undoStack: GameState[] = [];
let walkQueue: (readonly [number, number])[] = [];
let walkTimer = 0;
let clearTimerId: number | null = null;

function cancelClearTimer() {
  if (clearTimerId !== null) {
    window.clearTimeout(clearTimerId);
    clearTimerId = null;
  }
}

function syncAll(instant = false, stepOutcome?: ActionOutcome) {
  audio.setSpectrum(activeSpectrum(state));
  stage.syncState(chapter, state, instant, stepOutcome);
  hud.sync(chapter, state, undoStack.length > 0);
  const align = stage.rig.alignmentPreview();
  hud.syncAlignment(chapter, state, align.sightline, align.strength);
}

const stage = new DioramaStage(canvas, {
  onOrbitSightline: (nextSightline: Sightline) => {
    const res = trySetSightline(chapter, state, nextSightline);
    if (!res.ok) return false;
    if (res.state !== state) {
      state = res.state;
      syncAll();
    }
    return true;
  },
  onDetentEnter: (s: Sightline) => {
    const hasWelds = computeWeldsForSightline(chapter, state, s, true).length > 0;
    audio.orbitTick(hasWelds);
  },
  onBlockedUnlock: () => {
    audio.denied();
    hud.toast('Cross onto stable stone before releasing orthographic lock.');
  },
});

const hud = new HudController({
  onStart: () => {
    audio.unlock();
    hud.enterGameplay();
    hud.clearToast();
  },
  onSelectChapter: (idx) => loadChapter(idx),
  onShift: () => performShift(),
  onOrbitDelta: (delta) => orbitBy(delta),
  onInteract: () => performInteract(),
  onHint: () => hud.toast(chapter.hint, 4600),
  onUndo: () => performUndo(),
  onReset: () => performReset(),
  onToggleSound: () => {
    audio.setMuted(!audio.muted);
    return audio.muted;
  },
  onNextChapter: () => {
    if (chapterIdx + 1 < CHAPTERS.length) loadChapter(chapterIdx + 1);
  },
});

function loadChapter(idx: number) {
  cancelClearTimer();
  chapterIdx = Math.max(0, Math.min(CHAPTERS.length - 1, idx));
  chapter = CHAPTERS[chapterIdx];
  state = createInitialState(chapter);
  undoStack = [];
  walkQueue = [];
  hud.hideModals();
  hud.clearToast();
  stage.loadChapter(chapter, state);
  syncAll(true);
}

function performShift(): boolean {
  if (hud.modalOpen) return false;
  if (hud.inTitle) hud.enterGameplay();
  walkQueue = [];
  const res = tryShift(chapter, state);
  if (!res.ok) {
    audio.denied();
    stage.rig.triggerBlockedTug(1);
    if (res.reason) hud.toast(res.reason);
    return false;
  }
  undoStack.push(state);
  state = res.state;
  const weldCount = computeWeldsForSightline(chapter, state, state.sightline, state.isOrtho).length;
  audio.shift(state.isOrtho, activeSpectrum(state), weldCount);
  syncAll();
  return true;
}

function orbitBy(delta: -1 | 1) {
  if (hud.modalOpen) return;
  if (hud.inTitle) hud.enterGameplay();
  walkQueue = [];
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
  syncAll();
}

function performStep(dx: number, dz: number): boolean {
  if (hud.inTitle || hud.modalOpen) return false;
  const res = tryStep(chapter, state, dx, dz);
  if (!res.ok) {
    if (res.reason) hud.toast(res.reason);
    return false;
  }
  undoStack.push(state);
  state = res.state;
  audio.step(!!res.weldedStep);
  if (res.justUnlockedSeal) {
    audio.sealUnlock();
    hud.toast('Twin Resonance Seal unlocked.');
  }
  syncAll(false, res);
  if (state.won) {
    walkQueue = [];
    audio.win(chapter.index === CHAPTERS.length);
    cancelClearTimer();
    const clearedChapter = chapter;
    clearTimerId = window.setTimeout(() => {
      clearTimerId = null;
      if (!state.won || hud.inTitle || chapter !== clearedChapter) return;
      hud.showChapterClear(clearedChapter, state);
    }, 320);
  }
  return true;
}

function performInteract(): boolean {
  if (hud.inTitle || hud.modalOpen) return false;
  walkQueue = [];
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
    hud.toast(
      state.prismInverted
        ? 'Polarity refracted: Ortho is now Amber Matter.'
        : 'Polarity restored: Ortho is now Cyan Wave.',
    );
  } else {
    audio.turntable();
  }
  syncAll();
  return true;
}

function performUndo() {
  cancelClearTimer();
  walkQueue = [];
  const prev = undoStack.pop();
  if (!prev) return;
  hud.hideModals();
  state = prev;
  audio.undo();
  syncAll(true);
}

function performReset() {
  cancelClearTimer();
  walkQueue = [];
  hud.hideModals();
  undoStack.push(state);
  state = createInitialState(chapter);
  audio.undo();
  syncAll(true);
}

bindGameInputs(canvas, stage, hud, {
  onShift: () => performShift(),
  onOrbitDelta: (d) => orbitBy(d),
  onInteract: () => performInteract(),
  onHint: () => hud.toast(chapter.hint, 4600),
  onAdvanceClearModal: () => {
    if (!hud.clearModalOpen) return false;
    hud.hideModals();
    if (chapterIdx + 1 < CHAPTERS.length) loadChapter(chapterIdx + 1);
    return true;
  },
  onUndo: () => performUndo(),
  onReset: () => performReset(),
  onStepScreen: (rx, uy) => performStep(...stage.rig.worldDirFromScreen(rx, uy)),
  onTileClick: (picked) => {
    audio.unlock();
    if (picked === state.playerTileId) {
      performInteract();
      return;
    }
    const dirs = findShortestStepDirs(chapter, state, picked);
    if (dirs?.length) {
      walkQueue = [...dirs];
      walkTimer = 0;
    } else {
      audio.blockedTap();
    }
  },
});

loadChapter(0);

let lastTime = performance.now();
function loop(now: number) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  if (walkQueue.length > 0) {
    walkTimer -= dt;
    if (walkTimer <= 0) {
      const next = walkQueue.shift()!;
      if (!performStep(next[0], next[1])) walkQueue = [];
      walkTimer = 0.195;
    }
  }
  stage.stepFrame(dt);
  const align = stage.rig.alignmentPreview();
  hud.syncAlignment(chapter, state, align.sightline, align.strength);
}
requestAnimationFrame(loop);

(window as unknown as Record<string, unknown>).__parallax = {
  ready: () => stage.actors.ready,
  start: () => hud.enterGameplay(),
  loadChapter: (idx: number) => {
    hud.enterGameplay();
    loadChapter(idx);
  },
  shift: () => performShift(),
  setSightline: (s: Sightline) => {
    const r = trySetSightline(chapter, state, s);
    if (r.ok) {
      state = r.state;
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
      // Refresh ghost overlay for posed angle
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
    hud.syncAlignment(chapter, state, align.sightline, align.strength);
  },
  interact: () => performInteract(),
  step: (dx: number, dz: number) => performStep(dx, dz),
  closeModals: () => hud.hideModals(),
  solveCurrent: () => {
    cancelClearTimer();
    for (const a of solveChapter(chapter).actions) {
      const r = applySolverAction(chapter, state, a);
      if (r.ok) {
        undoStack.push(state);
        state = r.state;
      }
    }
    syncAll(true);
    if (state.won) hud.showChapterClear(chapter, state);
    return state;
  },
  stepFrames: (n: number, dt = 1 / 60) => {
    for (let i = 0; i < n; i++) stage.stepFrame(dt);
    const align = stage.rig.alignmentPreview();
    hud.syncAlignment(chapter, state, align.sightline, align.strength);
  },
  getState: () => ({
    chapterIndex: chapter.index,
    title: chapter.title,
    ...state,
    orthoBlend: stage.rig.orthoBlend,
  }),
};
