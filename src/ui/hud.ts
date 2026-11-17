import {
  SIGHTLINE_LABELS,
  activeSpectrum,
  rankForShifts,
  type ChapterDef,
  type GameState,
  type Sightline,
} from '../core/types';
import { computeWeldsForSightline, resolveTiles } from '../core/topology';
import { CHAPTERS } from '../core/chaptersB';

const STORAGE_KEY = 'parallax_shift_best_v1';

export interface HudCallbacks {
  onStart: () => void;
  onSelectChapter: (idx: number) => void;
  onShift: () => void;
  onOrbitDelta: (delta: -1 | 1) => void;
  onInteract: () => void;
  onHint: () => void;
  onUndo: () => void;
  onReset: () => void;
  onToggleSound: () => boolean;
  onNextChapter: () => void;
}

export class HudController {
  private bestShifts: Record<number, number> = {};
  private toastTimer: number | null = null;
  inTitle = true;

  private readonly titleEl = document.getElementById('title-overlay')!;
  private readonly hudTop = document.getElementById('hud-top')!;
  private readonly hudBot = document.getElementById('hud-bottom')!;
  private readonly drawerEl = document.getElementById('chapter-drawer')!;
  private readonly clearEl = document.getElementById('clear-modal')!;
  private readonly finaleEl = document.getElementById('finale-modal')!;
  private readonly toastEl = document.getElementById('hud-toast')!;

  constructor(private cb: HudCallbacks) {
    this.loadProgress();
    document.getElementById('btn-start')!.addEventListener('click', () => this.cb.onStart());
    document.getElementById('btn-open-chapters-title')!.addEventListener('click', () => this.openDrawer(0));
    document.getElementById('btn-drawer')!.addEventListener('click', () => this.openDrawer(this.activeChapterIdx));
    document.getElementById('btn-drawer-close')!.addEventListener('click', () => this.closeDrawer());
    this.drawerEl.addEventListener('click', (e) => { if (e.target === this.drawerEl) this.closeDrawer(); });

    document.getElementById('btn-shift')!.addEventListener('click', () => this.cb.onShift());
    document.getElementById('btn-orbit-prev')!.addEventListener('click', () => this.cb.onOrbitDelta(-1));
    document.getElementById('btn-orbit-next')!.addEventListener('click', () => this.cb.onOrbitDelta(1));
    document.getElementById('btn-interact')!.addEventListener('click', () => this.cb.onInteract());
    document.getElementById('btn-hint')!.addEventListener('click', () => this.cb.onHint());
    document.getElementById('btn-undo')!.addEventListener('click', () => this.cb.onUndo());
    document.getElementById('btn-reset')!.addEventListener('click', () => this.cb.onReset());
    document.getElementById('btn-sound')!.addEventListener('click', (e) => {
      const muted = this.cb.onToggleSound();
      (e.currentTarget as HTMLButtonElement).textContent = muted ? 'SOUND OFF' : 'SOUND ON';
    });

    document.getElementById('btn-clear-replay')!.addEventListener('click', () => {
      this.hideModals();
      this.cb.onReset();
    });
    document.getElementById('btn-clear-next')!.addEventListener('click', () => {
      this.hideModals();
      this.cb.onNextChapter();
    });
    document.getElementById('btn-finale-chapters')!.addEventListener('click', () => {
      this.hideModals();
      this.openDrawer(7);
    });
    document.getElementById('btn-finale-close')!.addEventListener('click', () => this.hideModals());
  }

  private activeChapterIdx = 0;

  private loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) this.bestShifts = JSON.parse(raw) as Record<number, number>;
    } catch {
      this.bestShifts = {};
    }
  }

  recordClear(chapter: ChapterDef, shiftsUsed: number) {
    const prev = this.bestShifts[chapter.index];
    if (prev === undefined || shiftsUsed < prev) {
      this.bestShifts[chapter.index] = shiftsUsed;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.bestShifts));
      } catch {
        // Ignore storage errors in sandboxed iframes
      }
    }
  }

  enterGameplay() {
    this.inTitle = false;
    this.titleEl.classList.add('hidden');
    this.hudTop.classList.remove('hidden');
    this.hudBot.classList.remove('hidden');
  }

  hideModals() {
    this.clearEl.classList.add('hidden');
    this.finaleEl.classList.add('hidden');
  }

  get clearModalOpen(): boolean {
    return !this.clearEl.classList.contains('hidden');
  }

  get finaleModalOpen(): boolean {
    return !this.finaleEl.classList.contains('hidden');
  }

  get drawerOpen(): boolean {
    return !this.drawerEl.classList.contains('hidden');
  }

  get modalOpen(): boolean {
    return this.clearModalOpen || this.finaleModalOpen || this.drawerOpen;
  }

  dismissOverlay(): boolean {
    if (this.drawerOpen) {
      this.closeDrawer();
      return true;
    }
    if (this.finaleModalOpen) {
      this.hideModals();
      return true;
    }
    return false;
  }

  clearToast() {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastEl.textContent = '';
  }

  toast(msg: string, durationMs = 3200) {
    this.toastEl.textContent = msg;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.textContent = '';
    }, durationMs);
  }

  /** Real-time sightline dot & label update driven by live camera theta <= 15 deg capture zone. */
  syncAlignment(chapter: ChapterDef, state: GameState, liveSightline: Sightline, strength: number) {
    const shownSightline = state.isOrtho ? state.sightline : liveSightline;
    document.getElementById('sightline-label')!.textContent = SIGHTLINE_LABELS[shownSightline];
    const hasWelds = computeWeldsForSightline(chapter, state, shownSightline, true).length > 0;
    const ready = state.isOrtho ? hasWelds : strength > 0.02 && hasWelds;
    document.getElementById('sightline-dot')!.classList.toggle('ready', ready);
  }

  sync(chapter: ChapterDef, state: GameState, canUndo: boolean) {
    this.activeChapterIdx = chapter.index - 1;
    document.getElementById('hud-code')!.textContent = chapter.code;
    document.getElementById('hud-title')!.textContent = chapter.title;
    document.getElementById('hud-subtitle')!.textContent = chapter.subtitle;

    const projEl = document.getElementById('badge-proj')!;
    projEl.textContent = state.isOrtho ? 'ORTHOGRAPHIC' : 'PERSPECTIVE';

    const spec = activeSpectrum(state);
    const specEl = document.getElementById('badge-spec')!;
    specEl.textContent = spec === 'cyan' ? 'CYAN WAVE' : 'AMBER MATTER';
    specEl.className = `state-pill ${spec}`;

    document.getElementById('badge-shifts')!.textContent = `SHIFTS ${state.shiftsUsed} · PAR ${chapter.parShifts[0]}`;
    (document.getElementById('btn-undo') as HTMLButtonElement).disabled = !canUndo;

    const shiftBtn = document.getElementById('btn-shift')!;
    shiftBtn.classList.toggle('ortho-cyan', state.isOrtho && spec === 'cyan');
    shiftBtn.classList.toggle('ortho-amber', state.isOrtho && spec === 'amber');
    document.getElementById('shift-btn-title')!.textContent = state.isOrtho
      ? 'RELEASE TO PERSPECTIVE'
      : 'SHIFT PROJECTION';

    const curTile = resolveTiles(chapter, state).find((t) => t.id === state.playerTileId);
    const actBtn = document.getElementById('btn-interact')!;
    if (curTile?.kind === 'prism') {
      actBtn.textContent = 'REFRACT PRISM [F]';
      actBtn.classList.remove('hidden');
    } else if (curTile?.kind === 'lever') {
      actBtn.textContent = 'CRANK GEAR [F]';
      actBtn.classList.remove('hidden');
    } else {
      actBtn.classList.add('hidden');
    }
  }

  openDrawer(currentIdx: number) {
    const list = document.getElementById('chapter-list')!;
    list.replaceChildren();
    CHAPTERS.forEach((ch, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `chapter-row${idx === currentIdx ? ' active' : ''}`;
      const info = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = `${ch.code} · ${ch.title}`;
      const meta = document.createElement('div');
      meta.className = 'chapter-row-meta';
      const best = this.bestShifts[ch.index];
      meta.textContent =
        best !== undefined
          ? `Best: ${best} Shift${best === 1 ? '' : 's'} (Par ${ch.parShifts[0]})`
          : `Par S <= ${ch.parShifts[0]} Shifts`;
      info.append(name, meta);

      const seal = document.createElement('span');
      const rank = best !== undefined ? rankForShifts(best, ch.parShifts) : '--';
      seal.className = `medal-pill rank-${rank}`;
      seal.textContent = rank;

      row.append(info, seal);
      row.addEventListener('click', () => {
        this.closeDrawer();
        this.enterGameplay();
        this.cb.onSelectChapter(idx);
      });
      list.appendChild(row);
    });
    this.drawerEl.classList.remove('hidden');
  }

  closeDrawer() {
    this.drawerEl.classList.add('hidden');
  }

  showChapterClear(chapter: ChapterDef, state: GameState) {
    this.recordClear(chapter, state.shiftsUsed);
    if (chapter.index === CHAPTERS.length) {
      this.showFinale();
      return;
    }
    const rank = rankForShifts(state.shiftsUsed, chapter.parShifts);
    document.getElementById('clear-code')!.textContent = `${chapter.code} HARMONIZED`;
    document.getElementById('clear-title')!.textContent = chapter.title;
    document.getElementById('clear-medal')!.textContent = rank;
    document.getElementById('clear-stats')!.textContent = `${state.shiftsUsed} Shift${state.shiftsUsed === 1 ? '' : 's'} Used · Par S <= ${chapter.parShifts[0]}`;
    this.clearEl.classList.remove('hidden');
  }

  showFinale() {
    const ledger = document.getElementById('finale-ledger')!;
    ledger.replaceChildren();
    let sCount = 0;
    for (const ch of CHAPTERS) {
      const best = this.bestShifts[ch.index];
      const rank = best !== undefined ? rankForShifts(best, ch.parShifts) : '-';
      if (rank === 'S') sCount++;
      const cell = document.createElement('div');
      cell.className = 'ledger-cell';
      const code = document.createElement('strong');
      code.textContent = ch.code;
      const seal = document.createElement('span');
      seal.className = `medal-pill rank-${rank}`;
      seal.textContent = rank;
      const sub = document.createElement('span');
      sub.textContent = best !== undefined ? `${best} Shift${best === 1 ? '' : 's'}` : `Par ${ch.parShifts[0]}`;
      cell.append(code, seal, sub);
      ledger.appendChild(cell);
    }
    document.getElementById('finale-summary')!.textContent =
      `Grand Astrolabe ignited · ${sCount} / ${CHAPTERS.length} Master Horologist S-Seals earned.`;
    this.finaleEl.classList.remove('hidden');
  }
}
