import {
  SIGHTLINE_LABELS,
  activeSpectrum,
  rankForShifts,
  type ChapterDef,
  type GameState,
  type Sightline,
} from '../core/types';
import {
  computeLedgerSummary,
  isChapterUnlocked,
  isSpectrumBadgeVisible,
  type ExpeditionProgress,
} from '../core/expeditionArc';
import { computeWeldsForSightline, resolveTiles } from '../core/topology';
import { CHAPTERS } from '../core/chaptersB';

export interface HudCallbacks {
  onFlattenTitle: () => void;
  onSelectChapter: (idx: number) => void;
  onToggleJudge: () => void;
  onShift: () => void;
  onOrbitDelta: (delta: -1 | 1) => void;
  onInteract: () => void;
  onHint: () => void;
  onUndo: () => void;
  onReset: () => void;
  onToggleSound: () => boolean;
}

export class HudController {
  private toastTimer: number | null = null;
  private ribbonTimer: number | null = null;
  private activeChapterIdx = 0;
  private wasSpecVisible = false;
  inTitle = true;

  private readonly titleEl = document.getElementById('title-overlay')!;
  private readonly hudTop = document.getElementById('hud-top')!;
  private readonly hudBot = document.getElementById('hud-bottom')!;
  private readonly drawerEl = document.getElementById('chapter-drawer')!;
  private readonly finaleEl = document.getElementById('finale-modal')!;
  private readonly toastEl = document.getElementById('hud-toast')!;
  private readonly ribbonEl = document.getElementById('ascent-ribbon')!;
  private readonly ribbonTextEl = document.getElementById('ascent-ribbon-text')!;

  constructor(private cb: HudCallbacks) {
    document.getElementById('btn-title-flatten')!.addEventListener('click', () => this.cb.onFlattenTitle());
    document.getElementById('btn-open-chapters-title')!.addEventListener('click', () => this.cb.onSelectChapter(-1));
    document.getElementById('btn-drawer')!.addEventListener('click', () => this.cb.onSelectChapter(-1));
    document.getElementById('btn-drawer-close')!.addEventListener('click', () => this.closeDrawer());
    this.drawerEl.addEventListener('click', (e) => {
      if (e.target === this.drawerEl) this.closeDrawer();
    });

    document.getElementById('btn-judge-top')!.addEventListener('click', () => this.cb.onToggleJudge());
    document.getElementById('btn-judge-drawer')!.addEventListener('click', () => this.cb.onToggleJudge());

    document.getElementById('btn-shift')!.addEventListener('click', () => this.cb.onShift());
    document.getElementById('btn-orbit-prev')!.addEventListener('click', () => this.cb.onOrbitDelta(-1));
    document.getElementById('btn-orbit-next')!.addEventListener('click', () => this.cb.onOrbitDelta(1));
    document.getElementById('btn-interact')!.addEventListener('click', () => this.cb.onInteract());
    document.getElementById('btn-hint')!.addEventListener('click', () => this.cb.onHint());
    document.getElementById('btn-undo')!.addEventListener('click', () => this.cb.onUndo());
    document.getElementById('btn-reset')!.addEventListener('click', () => this.cb.onReset());

    const syncSoundBtns = () => {
      const muted = this.cb.onToggleSound();
      document.getElementById('btn-sound')!.textContent = muted ? 'SOUND OFF' : 'SOUND ON';
      document.getElementById('btn-sound-title')!.textContent = muted ? 'Sound Off' : 'Sound On';
    };
    document.getElementById('btn-sound')!.addEventListener('click', syncSoundBtns);
    document.getElementById('btn-sound-title')!.addEventListener('click', syncSoundBtns);

    document.getElementById('btn-finale-chapters')!.addEventListener('click', () => {
      this.hideModals();
      this.cb.onSelectChapter(-1);
    });
    document.getElementById('btn-finale-close')!.addEventListener('click', () => this.hideModals());
  }

  dissolvePlayableTitle() {
    this.titleEl.classList.add('dissolving');
  }

  enterGameplay() {
    this.inTitle = false;
    this.titleEl.classList.remove('dissolving');
    this.titleEl.classList.add('hidden');
    this.hudTop.classList.remove('hidden');
    this.hudBot.classList.remove('hidden');
  }

  hideModals() {
    this.finaleEl.classList.add('hidden');
  }

  get finaleModalOpen(): boolean {
    return !this.finaleEl.classList.contains('hidden');
  }

  get drawerOpen(): boolean {
    return !this.drawerEl.classList.contains('hidden');
  }

  get modalOpen(): boolean {
    return this.finaleModalOpen || this.drawerOpen;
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

  toast(msg: string, durationMs = 3400) {
    this.toastEl.textContent = msg;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.textContent = '';
    }, durationMs);
  }

  showAscentRibbon(chapter: ChapterDef, shiftsUsed: number) {
    const rank = rankForShifts(shiftsUsed, chapter.parShifts);
    this.ribbonTextEl.textContent = `${chapter.code} HARMONIZED · ${rank} SEAL (${shiftsUsed} Shift${shiftsUsed === 1 ? '' : 's'})`;
    this.ribbonEl.classList.add('visible');
    if (this.ribbonTimer !== null) window.clearTimeout(this.ribbonTimer);
    this.ribbonTimer = window.setTimeout(() => {
      this.ribbonEl.classList.remove('visible');
      this.ribbonTimer = null;
    }, 2400);
  }

  hideAscentRibbon() {
    if (this.ribbonTimer !== null) {
      window.clearTimeout(this.ribbonTimer);
      this.ribbonTimer = null;
    }
    this.ribbonEl.classList.remove('visible');
  }

  /** Real-time sightline dot & label update driven by live camera theta <= 15 deg capture zone. */
  syncAlignment(chapter: ChapterDef, state: GameState, liveSightline: Sightline, strength: number) {
    const shownSightline = state.isOrtho ? state.sightline : liveSightline;
    document.getElementById('sightline-label')!.textContent = SIGHTLINE_LABELS[shownSightline];
    const hasWelds = computeWeldsForSightline(chapter, state, shownSightline, true).length > 0;
    const ready = state.isOrtho ? hasWelds : strength > 0.02 && hasWelds;
    document.getElementById('sightline-dot')!.classList.toggle('ready', ready);
  }

  syncJudgeControls(progress: ExpeditionProgress) {
    const topBtn = document.getElementById('btn-judge-top')!;
    topBtn.textContent = progress.judgeUnlocked ? 'JUDGE ON' : 'JUDGE';
    topBtn.classList.toggle('active', progress.judgeUnlocked);

    const drawerBtn = document.getElementById('btn-judge-drawer')!;
    drawerBtn.textContent = progress.judgeUnlocked
      ? 'JUDGE MODE ACTIVE · ALL 8 CHAPTERS UNLOCKED'
      : 'JUDGE MODE: UNLOCK ALL 8 CHAPTERS';
    drawerBtn.classList.toggle('active', progress.judgeUnlocked);
  }

  sync(chapter: ChapterDef, state: GameState, progress: ExpeditionProgress, canUndo: boolean) {
    this.syncJudgeControls(progress);
    if (chapter.index === 0) return;

    this.activeChapterIdx = chapter.index - 1;
    document.getElementById('hud-code')!.textContent = chapter.code;
    document.getElementById('hud-title')!.textContent = chapter.title;
    document.getElementById('hud-subtitle')!.textContent = chapter.subtitle;

    const projEl = document.getElementById('badge-proj')!;
    projEl.textContent = state.isOrtho ? 'ORTHOGRAPHIC' : 'PERSPECTIVE';

    const spec = activeSpectrum(state);
    const specEl = document.getElementById('badge-spec')!;
    const showSpec = isSpectrumBadgeVisible(progress, chapter.index);
    specEl.textContent = spec === 'cyan' ? 'CYAN WAVE' : 'AMBER MATTER';
    const justAwakened = showSpec && !this.wasSpecVisible && chapter.index === 4;
    this.wasSpecVisible = showSpec;
    specEl.className = `state-pill ${spec}${showSpec ? '' : ' hidden'}${justAwakened ? ' spec-awaken' : ''}`;

    document.getElementById('badge-shifts')!.textContent = `SHIFTS ${state.shiftsUsed} · PAR ${chapter.parShifts[0]}`;
    (document.getElementById('btn-undo') as HTMLButtonElement).disabled = !canUndo;

    const hintBtn = document.getElementById('btn-hint')!;
    hintBtn.textContent = progress.hintStage === 1 ? 'HINT [H] · 2/2' : 'HINT [H]';
    hintBtn.classList.toggle('hint-stage-1', progress.hintStage === 1);

    // Single-DOF onboarding cue on CH.01: gently highlight [Q] ORBIT [E] until player rotates
    const orbitCluster = document.getElementById('orbit-cluster')!;
    orbitCluster.classList.toggle(
      'orbit-cue',
      chapter.index === 1 && state.sightline === chapter.initialSightline && state.shiftsUsed === 0,
    );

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

  openDrawer(currentIdx: number, progress: ExpeditionProgress) {
    this.activeChapterIdx = Math.max(0, currentIdx);
    this.renderDrawerRows(progress);
    this.drawerEl.classList.remove('hidden');
  }

  refreshDrawerIfOpen(progress: ExpeditionProgress) {
    this.syncJudgeControls(progress);
    if (this.drawerOpen) {
      this.renderDrawerRows(progress);
    }
  }

  private renderDrawerRows(progress: ExpeditionProgress) {
    this.syncJudgeControls(progress);
    const list = document.getElementById('chapter-list')!;
    list.replaceChildren();

    CHAPTERS.forEach((ch, idx) => {
      const unlocked = isChapterUnlocked(progress, ch.index);
      const row = document.createElement('button');
      row.type = 'button';
      row.disabled = !unlocked;
      row.className = `chapter-row${idx === this.activeChapterIdx && !this.inTitle ? ' active' : ''}${unlocked ? '' : ' locked'}`;

      const info = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = `${ch.code} · ${ch.title}`;
      const meta = document.createElement('div');
      meta.className = 'chapter-row-meta';
      const best = progress.bestShifts[ch.index];
      meta.textContent = !unlocked
        ? 'Ascend previous tier to unlock'
        : best !== undefined
          ? `Best: ${best} Shift${best === 1 ? '' : 's'} (Par ${ch.parShifts[0]})`
          : `Par S <= ${ch.parShifts[0]} Shifts`;
      info.append(name, meta);

      const seal = document.createElement('span');
      if (!unlocked) {
        seal.className = 'medal-pill rank-LOCK';
        seal.textContent = 'LOCK';
      } else {
        const rank = best !== undefined ? rankForShifts(best, ch.parShifts) : '--';
        seal.className = `medal-pill rank-${rank}`;
        seal.textContent = rank;
      }

      row.append(info, seal);
      if (unlocked) {
        row.addEventListener('click', () => {
          this.closeDrawer();
          this.enterGameplay();
          this.cb.onSelectChapter(idx);
        });
      }
      list.appendChild(row);
    });
  }

  closeDrawer() {
    this.drawerEl.classList.add('hidden');
  }

  showFinale(progress: ExpeditionProgress) {
    const sum = computeLedgerSummary(CHAPTERS, progress.bestShifts);
    const ledger = document.getElementById('finale-ledger')!;
    ledger.replaceChildren();

    for (const r of sum.rows) {
      const cell = document.createElement('div');
      cell.className = 'ledger-cell';
      const code = document.createElement('strong');
      code.textContent = r.code;
      const seal = document.createElement('span');
      seal.className = `medal-pill rank-${r.rank}`;
      seal.textContent = r.rank;
      const sub = document.createElement('span');
      sub.textContent = r.best !== undefined ? `${r.best} Shift${r.best === 1 ? '' : 's'}` : `Par ${r.par}`;
      cell.append(code, seal, sub);
      ledger.appendChild(cell);
    }

    document.getElementById('finale-honorific')!.textContent = sum.honorific;
    document.getElementById('finale-summary')!.textContent =
      `Total Shifts: ${sum.totalShifts} vs Par ${sum.totalPar} · ${sum.sCount} / ${CHAPTERS.length} Master Horologist S-Seals earned.`;
    this.finaleEl.classList.remove('hidden');
  }
}
