import type { DioramaStage } from '../render/stage';
import type { HudController } from './hud';

export interface InputActions {
  onShift: () => void;
  onOrbitDelta: (delta: -1 | 1) => void;
  onInteract: () => void;
  onHint: () => void;
  onAdvanceClearModal: () => boolean;
  onUndo: () => void;
  onReset: () => void;
  onStepScreen: (rx: number, uy: number) => void;
  onTileClick: (tileId: string) => void;
}

export function bindGameInputs(
  canvas: HTMLCanvasElement,
  stage: DioramaStage,
  hud: HudController,
  act: InputActions,
) {
  let consecutiveBareShifts = 0;

  // Right-click triggers projection SHIFT cleanly when no modal/drawer is open
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    consecutiveBareShifts = 0;
    if (hud.modalOpen) return;
    act.onShift();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (hud.modalOpen) {
      stage.updateHover(null);
      return;
    }
    stage.updateHover(stage.pickTile(e.clientX, e.clientY));
  });

  canvas.addEventListener('click', (e) => {
    consecutiveBareShifts = 0;
    if (stage.rig.wasDragging || hud.inTitle || hud.modalOpen) return;
    const picked = stage.pickTile(e.clientX, e.clientY);
    if (picked) act.onTileClick(picked);
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (hud.dismissOverlay()) e.preventDefault();
      return;
    }

    // Chapter Complete modal: Space / Enter / F advances cleanly to next chapter without leaking into Shift!
    if (hud.clearModalOpen) {
      if (!e.repeat && (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyF')) {
        e.preventDefault();
        act.onAdvanceClearModal();
      }
      return;
    }

    // Block all background gameplay inputs while Finale modal or Chapter Archive drawer is open
    if (hud.finaleModalOpen || hud.drawerOpen) return;

    // Ignore OS / browser / IME modifier combinations (Ctrl+Shift+I, Alt+Shift, Ctrl+R, etc.)
    if (e.ctrlKey || e.altKey || e.metaKey) return;

    if (e.repeat && (e.code === 'Space' || e.code === 'KeyX' || e.key === 'Shift')) return;

    if (e.key === 'Shift') {
      e.preventDefault();
      consecutiveBareShifts++;
      hud.toast('Tip: Use SPACE or Right-Click to Shift smoothly (avoids Windows Sticky Keys).');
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
