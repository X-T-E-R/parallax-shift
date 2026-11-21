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
import { findActiveInteractTile } from '../core/actions';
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

function plainRankText(rank: 'S' | 'A' | 'B' | '--'): string {
  if (rank === 'S') return '最优';
  if (rank === 'A' || rank === 'B') return '完成';
  return '待挑战';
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
    const label = muted ? '声音：关' : '声音：开';
    document.getElementById('btn-sound')!.textContent = label;
    document.getElementById('btn-sound-title')!.textContent = label;
  }

  setCinemaMode(active: boolean) {
    const val = active ? 'true' : 'false';
    if (document.body.dataset.cinema !== val) {
      document.body.dataset.cinema = val;
    }
  }

  /** Drives frame-exact 0.95s cubicInOut title plaque dissolve during the 4.2s 3D cold open. */
  setTitleIntroReveal(alpha: number) {
    if (!this.inTitle || this.titleEl.classList.contains('dissolving')) return;
    const isMobilePortrait = window.innerWidth <= 820;
    const baseLift = isMobilePortrait ? '0px' : '-50%';
    if (alpha <= 0.001) {
      this.titleEl.classList.add('intro-hidden');
      this.titleEl.style.transition = 'none';
      this.titleEl.style.opacity = '0';
      this.titleEl.style.transform = `translateY(calc(${baseLift} + 14px))`;
      this.titleEl.style.pointerEvents = 'none';
    } else if (alpha < 0.999) {
      this.titleEl.classList.remove('intro-hidden');
      const offsetPx = (1 - alpha) * 14;
      this.titleEl.style.transition = 'none';
      this.titleEl.style.opacity = alpha.toFixed(4);
      this.titleEl.style.transform = `translateY(calc(${baseLift} + ${offsetPx.toFixed(2)}px))`;
      this.titleEl.style.pointerEvents = alpha >= 0.45 ? 'auto' : 'none';
    } else {
      this.titleEl.classList.remove('intro-hidden');
      this.titleEl.style.transition = 'none';
      this.titleEl.style.opacity = '1';
      this.titleEl.style.transform = `translateY(${baseLift})`;
      this.titleEl.style.pointerEvents = 'auto';
    }
  }

  dissolvePlayableTitle() {
    const isMobilePortrait = window.innerWidth <= 820;
    this.titleEl.classList.remove('intro-hidden');
    this.titleEl.style.opacity = '1';
    this.titleEl.style.transform = isMobilePortrait ? 'translateY(0px)' : 'translateY(-50%)';
    this.titleEl.style.pointerEvents = 'none';
    void this.titleEl.offsetWidth;
    this.titleEl.style.transition = '';
    this.titleEl.style.opacity = '';
    this.titleEl.style.transform = '';
    this.titleEl.classList.add('dissolving');
    if (this.titleHideTimer !== null) window.clearTimeout(this.titleHideTimer);
    this.titleHideTimer = window.setTimeout(() => {
      this.titleEl.classList.add('hidden');
      this.titleHideTimer = null;
    }, 580);
  }

  enterGameplay() {
    if (this.titleHideTimer !== null) {
      window.clearTimeout(this.titleHideTimer);
      this.titleHideTimer = null;
    }
    this.inTitle = false;
    this.titleEl.classList.remove('intro-hidden', 'dissolving');
    this.titleEl.style.opacity = '';
    this.titleEl.style.transform = '';
    this.titleEl.style.pointerEvents = '';
    this.titleEl.style.transition = '';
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

  toast(msg: string, durationMs = 3600) {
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
    }, 4200);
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
    orbitTitle.textContent = this.fovealLocked ? '① 断桥已对齐' : '① 转动画面对齐断桥';
    shiftStep.classList.toggle('active', this.fovealLocked);
  }

  syncJudgeControls(progress: ExpeditionProgress) {
    const topBtn = document.getElementById('btn-drawer')!;
    topBtn.textContent = '选关';
    topBtn.classList.toggle('active', progress.judgeUnlocked);

    const drawerBtn = document.getElementById('btn-judge-drawer')!;
    drawerBtn.textContent = progress.judgeUnlocked
      ? '评委模式：已解锁全部关卡'
      : '评委模式：解锁全部关卡';
    drawerBtn.classList.toggle('active', progress.judgeUnlocked);
  }

  sync(chapter: ChapterDef, state: GameState, progress: ExpeditionProgress, canUndo: boolean) {
    this.syncJudgeControls(progress);
    if (chapter.index === 0) return;

    this.activeChapterIdx = chapter.index - 1;
    document.getElementById('hud-code')!.textContent = chapter.code;
    document.getElementById('hud-title')!.textContent = chapter.title;

    const projEl = document.getElementById('badge-proj')!;
    projEl.textContent = state.isOrtho ? '平面视角' : '立体视角';
    projEl.classList.toggle('ortho', state.isOrtho);

    const spec = activeSpectrum(state);
    const specEl = document.getElementById('badge-spec')!;
    const showSpec = isSpectrumBadgeVisible(progress, chapter.index);
    specEl.textContent = spec === 'cyan' ? '蓝光通道' : '黄光实桥';
    const justAwakened = showSpec && !this.wasSpecVisible && chapter.index === 4;
    this.wasSpecVisible = showSpec;
    specEl.className = `phase-badge ${spec}${showSpec ? '' : ' hidden'}${justAwakened ? ' spec-awaken' : ''}`;

    (document.getElementById('btn-undo') as HTMLButtonElement).disabled = !canUndo;

    const hintTop = document.getElementById('btn-hint-top')!;
    const hintDrawer = document.getElementById('btn-hint')!;
    const hintText = progress.hintStage === 1 ? '再点看解法' : '提示';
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
      ? '恢复立体 SHIFT'
      : '切换视角 SHIFT';

    const curTile = findActiveInteractTile(chapter, state);
    const actBtn = document.getElementById('btn-interact')!;
    if (curTile?.kind === 'prism') {
      actBtn.textContent = '切换光色';
      actBtn.classList.remove('hidden');
    } else if (curTile?.kind === 'lever') {
      actBtn.textContent = '转动石桥';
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

      const name = document.createElement('strong');
      name.textContent = `${ch.code} · ${ch.title}`;

      const seal = document.createElement('span');
      if (!unlocked) {
        seal.className = 'medal-stamp';
        seal.textContent = '未解锁';
      } else {
        const best = progress.bestShifts[ch.index];
        const rank = best !== undefined ? rankForShifts(best, ch.parShifts) : '--';
        seal.className = `medal-stamp rank-${rank}`;
        seal.textContent = plainRankText(rank);
      }

      row.append(name, seal);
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
      seal.className = `medal-stamp rank-${r.rank}`;
      seal.textContent = plainRankText(r.rank);
      cell.append(code, seal);
      ledger.appendChild(cell);
    }

    document.getElementById('finale-honorific')!.textContent = sum.honorific;
    document.getElementById('finale-summary')!.textContent =
      `8 个关卡全部通过 · 获得 ${sum.sCount} / ${CHAPTERS.length} 个最优评价`;
    this.finaleEl.classList.remove('hidden');
  }
}
