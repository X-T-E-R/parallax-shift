import type { DioramaStage, PickedWorldTarget } from '../render/stage';
import type { HudController } from './hud';

export interface InputActions {
  onShift: () => void;
  onOrbitDelta: (delta: -1 | 1) => void;
  onInteract: () => void;
  onHint: () => void;
  onUndo: () => void;
  onReset: () => void;
  onToggleDrawer: () => void;
  onToggleMute: () => void;
  onStepScreen: (rx: number, uy: number) => void;
  onWorldTargetClick: (target: PickedWorldTarget) => void;
  onCanvasClick?: () => boolean;
}

export function bindGameInputs(
  canvas: HTMLCanvasElement,
  stage: DioramaStage,
  hud: HudController,
  act: InputActions,
) {
  let consecutiveBareShifts = 0;

  // Right-click triggers projection SHIFT (including Act 0 ActionTitleBreaker depth flatten!)
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    consecutiveBareShifts = 0;
    if (hud.modalOpen) return;
    act.onShift();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (hud.modalOpen) {
      stage.updateHoverTarget(null);
      return;
    }
    stage.updateHoverTarget(stage.pickWorldTarget(e.clientX, e.clientY));
  });

  canvas.addEventListener('click', (e) => {
    consecutiveBareShifts = 0;
    if (stage.rig.wasDragging || hud.modalOpen) return;
    if (act.onCanvasClick?.()) return;
    const picked = stage.pickWorldTarget(e.clientX, e.clientY);
    if (picked) act.onWorldTargetClick(picked);
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (hud.dismissOverlay()) e.preventDefault();
      return;
    }

    // Ignore OS / browser / IME modifier combinations (Ctrl+Shift+I, Alt+Shift, Ctrl+R, etc.)
    if (e.ctrlKey || e.altKey || e.metaKey) return;

    // [J] toggles Star Chart / Judge Archive from anywhere (unless Finale modal is open)
    if (e.code === 'KeyJ' && !e.repeat && !hud.finaleModalOpen) {
      e.preventDefault();
      act.onToggleDrawer();
      return;
    }

    if (e.code === 'KeyM' && !e.repeat) {
      e.preventDefault();
      act.onToggleMute();
      return;
    }

    // Block background gameplay inputs while Grand Horologist Ledger or Chapter Archive is open
    if (hud.modalOpen) return;

    if (e.repeat && (e.code === 'Space' || e.code === 'KeyX' || e.key === 'Shift')) return;

    if (e.key === 'Shift') {
      e.preventDefault();
      consecutiveBareShifts++;
      if (!hud.inTitle) {
        hud.toast('建议点下方按钮、按空格或鼠标右键来切换视角。');
      }
      if (consecutiveBareShifts <= 2) {
        act.onShift();
      }
      return;
    }

    consecutiveBareShifts = 0;
    if (e.code === 'Space' || e.code === 'KeyX') {
      e.preventDefault();
      act.onShift();
    } else if (e.code === 'KeyQ') act.onOrbitDelta(-1);
    else if (e.code === 'KeyE') act.onOrbitDelta(1);
    else if (e.code === 'KeyH') act.onHint();
    else if (e.code === 'KeyF' || e.code === 'Enter') act.onInteract();
    else if (e.code === 'KeyZ' || e.code === 'Backspace') act.onUndo();
    else if (e.code === 'KeyR') act.onReset();
    else if (e.code === 'KeyW' || e.code === 'ArrowUp') act.onStepScreen(0, 1);
    else if (e.code === 'KeyS' || e.code === 'ArrowDown') act.onStepScreen(0, -1);
    else if (e.code === 'KeyA' || e.code === 'ArrowLeft') act.onStepScreen(-1, 0);
    else if (e.code === 'KeyD' || e.code === 'ArrowRight') act.onStepScreen(1, 0);
  });
}
