import {
  activeSpectrum,
  rankForShifts,
  type ChapterDef,
  type GameState,
} from '../core/types';
import {
  computeLedgerSummary,
  evaluateNearPar,
  isChapterUnlocked,
  isSpectrumBadgeVisible,
  type ExpeditionProgress,
} from '../core/expeditionArc';
import { resolveTiles } from '../core/topology';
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
  private titleHideTimer: number | null = null;
  private activeChapterIdx = 0;
  private wasSpecVisible = false;
  private fovealLocked = false;
  inTitle = true;

  private readonly titleEl = document.getElementById('title-overlay')!;
  private readonly hudTop = document.getElementById('hud-top')!;
  private readonly hudBot = document.getElementById('hud-bottom')!;
  private readonly onboardingEl = document.getElementById('onboarding-card')!;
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

    document.getElementById('btn-judge-drawer')!.addEventListener('click', () => this.cb.onToggleJudge());
    document.getElementById('btn-shift')!.addEventListener('click', () => this.cb.onShift());
    document.getElementById('btn-orbit-prev')!.addEventListener('click', () => this.cb.onOrbitDelta(-1));
    document.getElementById('btn-orbit-next')!.addEventListener('click', () => this.cb.onOrbitDelta(1));
    document.getElementById('btn-interact')!.addEventListener('click', () => this.cb.onInteract());
    document.getElementById('btn-hint-top')!.addEventListener('click', () => this.cb.onHint());
    document.getElementById('btn-hint')!.addEventListener('click', () => {
      this.closeDrawer();
      this.cb.onHint();
    });
    document.getElementById('btn-undo')!.addEventListener('click', () => this.cb.onUndo());
    document.getElementById('btn-reset')!.addEventListener('click', () => this.cb.onReset());

    const handleSound = () => this.syncSoundLabel(this.cb.onToggleSound());
    document.getElementById('btn-sound')!.addEventListener('click', handleSound);
    document.getElementById('btn-sound-title')!.addEventListener('click', handleSound);

    document.getElementById('btn-finale-chapters')!.addEventListener('click', () => {
      this.hideModals();
      this.cb.onSelectChapter(-1);
    });
    document.getElementById('btn-finale-close')!.addEventListener('click', () => this.hideModals());
  }

  syncSoundLabel(muted: boolean) {
    const label = muted ? '音效：静音 [M]' : '音效：开启 [M]';
    document.getElementById('btn-sound')!.textContent = label;
    document.getElementById('btn-sound-title')!.textContent = label;
  }

  setCinemaMode(active: boolean) {
    const val = active ? 'true' : 'false';
    if (document.body.dataset.cinema !== val) {
      document.body.dataset.cinema = val;
    }
  }

  dissolvePlayableTitle() {
    this.titleEl.classList.add('dissolving');
    if (this.titleHideTimer !== null) window.clearTimeout(this.titleHideTimer);
    this.titleHideTimer = window.setTimeout(() => {
      this.titleEl.classList.add('hidden');
      this.titleHideTimer = null;
    }, 175);
  }

  enterGameplay() {
    if (this.titleHideTimer !== null) {
      window.clearTimeout(this.titleHideTimer);
      this.titleHideTimer = null;
    }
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

  toast(msg: string, durationMs = 3000) {
    this.toastEl.textContent = msg;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.textContent = '';
    }, durationMs);
  }

  showAscentRibbon(chapter: ChapterDef, shiftsUsed: number) {
    const feedback = evaluateNearPar(chapter, shiftsUsed);
    this.ribbonTextEl.textContent = feedback.ribbonLabel;
    this.ribbonEl.classList.add('visible');
    if (this.ribbonTimer !== null) window.clearTimeout(this.ribbonTimer);
    this.ribbonTimer = window.setTimeout(() => {
      this.ribbonEl.classList.remove('visible');
      this.ribbonTimer = null;
    }, 2800);
  }

  hideAscentRibbon() {
    if (this.ribbonTimer !== null) {
      window.clearTimeout(this.ribbonTimer);
      this.ribbonTimer = null;
    }
    this.ribbonEl.classList.remove('visible');
  }

  syncFovealState(
    chapter: ChapterDef,
    state: GameState,
    progress: ExpeditionProgress,
    locked: boolean,
  ) {
    this.fovealLocked = locked;
    const shiftBtn = document.getElementById('btn-shift')!;
    shiftBtn.classList.toggle('align-ready', !state.isOrtho && locked);
    this.syncOnboardingCard(chapter, state, progress);
  }

  private syncOnboardingCard(chapter: ChapterDef, state: GameState, progress: ExpeditionProgress) {
    const showGuide = chapter.index === 1 && !progress.onboardingCueRetired && !state.isOrtho;
    this.onboardingEl.classList.toggle('hidden', !showGuide);
    if (!showGuide) return;

    const orbitStep = document.getElementById('guide-step-orbit')!;
    const shiftStep = document.getElementById('guide-step-shift')!;
    const orbitTitle = document.getElementById('guide-orbit-title')!;

    orbitStep.classList.toggle('active', !this.fovealLocked);
    orbitStep.classList.toggle('done', this.fovealLocked);
    orbitTitle.textContent = this.fovealLocked ? '① 断桥已对齐' : '① 拖拽旋转视角';
    shiftStep.classList.toggle('active', this.fovealLocked);
  }

  syncJudgeControls(progress: ExpeditionProgress) {
    const topBtn = document.getElementById('btn-drawer')!;
    topBtn.textContent = progress.judgeUnlocked ? '星图 · 全解锁 [J]' : '星图 / 评委 [J]';
    topBtn.classList.toggle('active', progress.judgeUnlocked);

    const drawerBtn = document.getElementById('btn-judge-drawer')!;
    drawerBtn.textContent = progress.judgeUnlocked
      ? '评委模式已开启 · 全 8 章自由跳关'
      : '评委模式：一键解锁全部 8 章';
    drawerBtn.classList.toggle('active', progress.judgeUnlocked);
  }

  sync(chapter: ChapterDef, state: GameState, progress: ExpeditionProgress, canUndo: boolean) {
    this.syncJudgeControls(progress);
    if (chapter.index === 0) return;

    this.activeChapterIdx = chapter.index - 1;
    document.getElementById('hud-code')!.textContent = chapter.code;
    document.getElementById('hud-title')!.textContent = chapter.title;

    const projEl = document.getElementById('badge-proj')!;
    projEl.textContent = state.isOrtho ? '正交锁定' : '透视视角';
    projEl.classList.toggle('ortho', state.isOrtho);

    const spec = activeSpectrum(state);
    const specEl = document.getElementById('badge-spec')!;
    const showSpec = isSpectrumBadgeVisible(progress, chapter.index);
    specEl.textContent = spec === 'cyan' ? '青波虚相' : '琥珀实相';
    const justAwakened = showSpec && !this.wasSpecVisible && chapter.index === 4;
    this.wasSpecVisible = showSpec;
    specEl.className = `phase-badge ${spec}${showSpec ? '' : ' hidden'}${justAwakened ? ' spec-awaken' : ''}`;

    document.getElementById('badge-shifts')!.textContent = `压平 ${state.shiftsUsed} / 最优 ${chapter.parShifts[0]}`;
    (document.getElementById('btn-undo') as HTMLButtonElement).disabled = !canUndo;

    const hintTop = document.getElementById('btn-hint-top')!;
    const hintDrawer = document.getElementById('btn-hint')!;
    const hintText = progress.hintStage === 1 ? '提示 2/2 [H]' : '提示 [H]';
    hintTop.textContent = hintText;
    hintDrawer.textContent = hintText;
    hintTop.classList.toggle('hint-stage-1', progress.hintStage === 1);
    hintDrawer.classList.toggle('hint-stage-1', progress.hintStage === 1);

    const orbitCluster = document.getElementById('orbit-cluster')!;
    orbitCluster.classList.toggle(
      'orbit-cue',
      chapter.index === 1 && !progress.onboardingCueRetired && !this.fovealLocked && !state.isOrtho,
    );

    const shiftBtn = document.getElementById('btn-shift')!;
    shiftBtn.classList.toggle('ortho-cyan', state.isOrtho && spec === 'cyan');
    shiftBtn.classList.toggle('ortho-amber', state.isOrtho && spec === 'amber');
    shiftBtn.classList.toggle('align-ready', !state.isOrtho && this.fovealLocked);
    document.getElementById('shift-btn-title')!.textContent = state.isOrtho
      ? '解除正交 [空格]'
      : '压平视差 [空格]';

    const curTile = resolveTiles(chapter, state).find((t) => t.id === state.playerTileId);
    const actBtn = document.getElementById('btn-interact')!;
    if (curTile?.kind === 'prism') {
      actBtn.textContent = '折射棱镜 [F]';
      actBtn.classList.remove('hidden');
    } else if (curTile?.kind === 'lever') {
      actBtn.textContent = '旋动星盘 [F]';
      actBtn.classList.remove('hidden');
    } else {
      actBtn.classList.add('hidden');
    }

    this.syncOnboardingCard(chapter, state, progress);
  }

  toggleDrawer(currentIdx: number, progress: ExpeditionProgress) {
    if (this.drawerOpen) {
      this.closeDrawer();
    } else {
      this.openDrawer(currentIdx, progress);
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
        ? '通关上一章后解锁'
        : best !== undefined
          ? `最佳记录：${best} 次压平（最优 S <= ${ch.parShifts[0]} 次）`
          : `最优 S 印记 <= ${ch.parShifts[0]} 次压平`;
      info.append(name, meta);

      const seal = document.createElement('span');
      if (!unlocked) {
        seal.className = 'medal-pill rank-LOCK';
        seal.textContent = '未解锁';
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
      sub.textContent = r.best !== undefined ? `${r.best} 次压平` : `最优 ${r.par} 次`;
      cell.append(code, seal, sub);
      ledger.appendChild(cell);
    }

    document.getElementById('finale-honorific')!.textContent = sum.honorific;
    document.getElementById('finale-summary')!.textContent =
      `总压平次数：${sum.totalShifts}（最优基准 ${sum.totalPar}） · 已摘得 ${sum.sCount} / ${CHAPTERS.length} 枚 S 级司辰印记`;
    this.finaleEl.classList.remove('hidden');
  }
}
