import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CHAPTER_0, CHAPTERS } from '../src/core/chaptersB';
import { applySolverAction, findNextHintSightline, solveChapter } from '../src/core/solver';
import { createInitialState, findShortestStepDirs, tryInteract, tryShift, tryStep } from '../src/core/actions';
import {
  advanceHintStage,
  chapterAltitude,
  computeArmillaryMilestones,
  computeLedgerSummary,
  createExpeditionProgress,
  evaluateNearPar,
  isChapterUnlocked,
  isCinemaBeatActive,
  isSpectrumBadgeVisible,
  recordChapterClear,
  resetHintStage,
  retireOnboardingCue,
  setJudgeMode,
} from '../src/core/expeditionArc';
import { computeWeldsForSightline, exposedHazardKeys, resolveTiles } from '../src/core/topology';
import { STEP_DURATION } from '../src/render/courier';
import { rankForShifts, vecKey, type Sightline } from '../src/core/types';
import { AngleTween, ScalarTween, cubicInOut } from '../src/core/easing';
import { ORBIT_TURN_SEC, ProjectionCameraRig, SHIFT_MORPH_SEC, computeChapterFraming } from '../src/render/camera';

const ROOT = process.cwd();
const EMOJI_RE = /\p{Extended_Pictographic}/u;

function walkFiles(dir: string, exts: string[], out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.git' || entry === 'public' || entry === 'artifacts') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, exts, out);
    else if (exts.some((e) => entry.endsWith(e))) out.push(full);
  }
  return out;
}

console.log('=== SHIFT · 视角移轴 · R8 Precision Polish Automated Suite ===\n');

// 0A. R8 Serene S-Curve Tween Invariants (Zero Frame-1 Velocity Spike!)
{
  assert.equal(SHIFT_MORPH_SEC, 1.35, 'Optical SHIFT morph must be 1,350ms cubicInOut');
  assert.equal(ORBIT_TURN_SEC, 1.15, '90-deg camera orbit transition must be 1,150ms cubicInOut');
  assert.ok(
    STEP_DURATION >= 0.15 && STEP_DURATION <= 0.18,
    `Single-tile puzzle step must be snappy 0.15s-0.18s, got ${STEP_DURATION}s`,
  );
  assert.equal(cubicInOut(0), 0);
  assert.equal(cubicInOut(0.5), 0.5);
  assert.equal(cubicInOut(1), 1);

  const st = new ScalarTween(0, 1.1);
  st.setTarget(100, 1.1);
  const frame1 = st.update(1 / 60);
  assert.ok(
    frame1 < 0.05,
    `Frame-1 displacement on 1.1s S-curve must have zero exponential snap (<0.05%), got ${frame1.toFixed(5)}`,
  );
  // Advance to exact midpoint (0.55s = 33 frames at 60fps -> total 33 frames)
  for (let i = 1; i < 33; i++) st.update(1 / 60);
  assert.ok(
    Math.abs(st.value - 50) < 0.6,
    `1.1s ScalarTween midpoint must pass smoothly through 50%, got ${st.value.toFixed(2)}`,
  );
  for (let i = 0; i < 40; i++) st.update(1 / 60);
  assert.equal(st.value, 100);

  const at = new AngleTween(0, 1.15);
  at.setTarget(Math.PI / 2, 1.15);
  const aFrame1 = at.update(1 / 60);
  assert.ok(aFrame1 < 0.001, `AngleTween Frame-1 step must be serene (<0.001 rad), got ${aFrame1}`);
  console.log('  PASS  R8 cubicInOut S-Curve ScalarTween & AngleTween zero-Frame-1-snap verified');
}

// 0. R4 Act 0 Playable Title (CHAPTER_0) & Expedition Arc State Machine Verification
{
  assert.equal(CHAPTER_0.tiles.length, 5, 'CHAPTER_0 playable title must be a 5-tile severed span');
  assert.equal(CHAPTER_0.initialSightline, 0, 'CHAPTER_0 must start pre-aligned to SE · 045°');
  const sol0 = solveChapter(CHAPTER_0, 4);
  assert.equal(sol0.solvable, true, 'CHAPTER_0 must be deterministically solvable');
  assert.equal(sol0.minShifts, 1, 'CHAPTER_0 must solve in exactly 1 Shift');

  const init0 = createInitialState(CHAPTER_0);
  for (const s of [1, 2, 3] as Sightline[]) {
    assert.equal(computeWeldsForSightline(CHAPTER_0, init0, s, true).length, 0, `CHAPTER_0 must have 0 welds at sightline ${s}`);
  }
  const shifted0 = tryShift(CHAPTER_0, init0);
  assert.ok(shifted0.ok);
  let cur0 = shifted0.state;
  for (let i = 0; i < 4; i++) {
    const step = tryStep(CHAPTER_0, cur0, 1, 0);
    assert.ok(step.ok, `CHAPTER_0 auto-trot step ${i + 1} failed`);
    cur0 = step.state;
  }
  assert.equal(cur0.won, true, '4 straight steps across welded CHAPTER_0 must reach goal beacon');

  // Verify CHAPTER_0 right-2/3 framing keeps diorama clear of left-1/3 title plaque
  const rig0 = new ProjectionCameraRig(null, { onOrbitSightline: () => true });
  rig0.setAspect(1920 / 1080);
  const f0 = computeChapterFraming(CHAPTER_0, 1920 / 1080);
  rig0.frameChapter(f0.center, f0.halfHeight, 0, true);
  rig0.syncState(0, false, true);
  rig0.update(0.016);
  for (const t of CHAPTER_0.tiles) {
    const ndc = new THREE.Vector3(t.pos[0], t.pos[1], t.pos[2])
      .applyMatrix4(rig0.camera.matrixWorldInverse)
      .applyMatrix4(rig0.camera.projectionMatrix);
    assert.ok(
      ndc.x > -0.15 && ndc.x < 0.85,
      `CHAPTER_0 tile ${t.id} must sit in right 2/3 clear of left title panel, got NDC.x=${ndc.x.toFixed(3)}`,
    );
  }

  // Verify ExpeditionProgress pure state machine
  let prog = createExpeditionProgress(false);
  assert.equal(prog.flowState, 'playable_title');
  assert.equal(prog.judgeUnlocked, false);
  assert.equal(prog.maxUnlockedChapter, 1);
  assert.equal(isChapterUnlocked(prog, 1), true);
  assert.equal(isChapterUnlocked(prog, 2), false);
  assert.equal(isSpectrumBadgeVisible(prog, 1), false);
  assert.equal(isSpectrumBadgeVisible(prog, 3), false);
  assert.equal(isSpectrumBadgeVisible(prog, 4), true);
  assert.equal(chapterAltitude(0), 0);
  assert.equal(chapterAltitude(1), 0);
  assert.equal(chapterAltitude(8), 1);

  prog = advanceHintStage(prog);
  assert.equal(prog.hintStage, 1);
  prog = advanceHintStage(prog);
  assert.equal(prog.hintStage, 2);
  prog = resetHintStage(prog);
  assert.equal(prog.hintStage, 0);

  prog = recordChapterClear(prog, 1, 1);
  assert.equal(prog.maxUnlockedChapter, 2);
  assert.equal(isChapterUnlocked(prog, 2), true);
  assert.equal(isChapterUnlocked(prog, 3), false);

  const judgeProg = setJudgeMode(prog, true);
  assert.equal(judgeProg.judgeUnlocked, true);
  assert.equal(isChapterUnlocked(judgeProg, 8), true);
  assert.equal(isSpectrumBadgeVisible(judgeProg, 1), true);

  // R5 SelfDestructCue, NearParFeedback & CinemaZoomGate pure state predicates
  let freshProg = createExpeditionProgress(false);
  assert.equal(freshProg.onboardingCueRetired, false, 'Cold virgin boot keeps CH.01 onboarding whisper active');
  freshProg = retireOnboardingCue(freshProg);
  assert.equal(freshProg.onboardingCueRetired, true, 'SelfDestructCue permanently retires after first valid shift');
  assert.equal(createExpeditionProgress(true).onboardingCueRetired, true, 'Judge URL skips onboarding whisper');

  const exactPar = evaluateNearPar(CHAPTERS[0], 1);
  assert.equal(exactPar.rank, 'S');
  assert.equal(exactPar.deltaOverPar, 0);
  assert.equal(exactPar.isNearPar, false);
  assert.ok(exactPar.ribbonLabel.includes('最优步数'));

  const nearPar = evaluateNearPar(CHAPTERS[1], 3); // CH.02 Par S=2, shiftsUsed=3 -> 多用 1 步
  assert.equal(nearPar.rank, 'A');
  assert.equal(nearPar.deltaOverPar, 1);
  assert.equal(nearPar.isNearPar, true);
  assert.ok(nearPar.ribbonLabel.includes('多用 1 步'), `Expected 多用 1 步 near-par delta, got: ${nearPar.ribbonLabel}`);

  assert.equal(isCinemaBeatActive('exploring', false, false), false);
  assert.equal(isCinemaBeatActive('exploring', true, false), true, '0.24s lantern ignition enables CinemaZoomGate');
  assert.equal(isCinemaBeatActive('tower_ascending', false, false), true, '1.1s cloud ascent enables CinemaZoomGate');
  assert.equal(isCinemaBeatActive('exploring', false, true), true, 'CH.08 3-ring climax enables CinemaZoomGate');

  console.log('  PASS  CH.00 ActionTitleBreaker, SelfDestructCue, NearPar & CinemaZoomGate predicates verified');
}

// 1. Deterministic solvability, strict S-rank optimal Shift lock & real beamTiles check across all 8 chapters
assert.equal(CHAPTERS.length, 8, 'Must contain exactly 8 handcrafted chapters');

for (const ch of CHAPTERS) {
  const realWalkableKeys = new Set(ch.tiles.filter((t) => t.kind !== 'pillar').map((t) => vecKey(t.pos)));
  for (const em of ch.emitters ?? []) {
    for (const bt of em.beamTiles) {
      assert.ok(
        realWalkableKeys.has(vecKey(bt)),
        `[${ch.code}] Emitter ${em.id} targets phantom/non-floor coordinate ${vecKey(bt)}!`,
      );
    }
  }

  assert.ok(
    !/045°|135°|225°|315°/.test(ch.hint),
    `[${ch.code}] Stage-2 hint must use spatial imagery rather than raw degree spoilers: "${ch.hint}"`,
  );

  const sol = solveChapter(ch, 8);
  assert.ok(sol.solvable, `[${ch.code} ${ch.title}] Must have at least one deterministic solution!`);
  assert.ok(
    sol.minShifts > 0,
    `[${ch.code} ${ch.title}] Must require >= 1 SHIFT (no trivial walk-to-goal bypass)!`,
  );
  assert.equal(
    sol.minShifts,
    ch.parShifts[0],
    `[${ch.code} ${ch.title}] Exact optimal minShifts (${sol.minShifts}) must equal S-Rank par (${ch.parShifts[0]}) — zero shortcut bypasses allowed!`,
  );

  let st = createInitialState(ch);
  let sawRing1 = false;
  let sawRing2 = false;
  let sawRing3 = false;
  for (const act of sol.actions) {
    const out = applySolverAction(ch, st, act);
    assert.ok(out.ok, `[${ch.code}] Replay action failed: ${JSON.stringify(act)}`);
    st = out.state;
    if (ch.index === 8) {
      const m = computeArmillaryMilestones(ch, st);
      if (m[0] && !m[1] && !m[2]) sawRing1 = true;
      if (m[0] && m[1] && !m[2]) sawRing2 = true;
      if (m[0] && m[1] && m[2]) sawRing3 = true;
    }
  }
  assert.equal(st.won, true, `[${ch.code}] Replay did not reach won=true!`);
  assert.equal(rankForShifts(st.shiftsUsed, ch.parShifts), 'S', `[${ch.code}] Optimal replay must earn S medal!`);
  if (ch.index === 4 || ch.index === 7 || ch.index === 8) {
    assert.equal(st.prismInverted, true, `[${ch.code}] Must engage Spectral Prism (no shortcut bypass)!`);
  }
  if (ch.index === 5 || ch.index === 8) {
    assert.ok(
      st.turntables.every((v) => v !== 0),
      `[${ch.code}] Optimal solution must engage EVERY Clockwork Turntable in the chapter!`,
    );
  }
  if (ch.index === 6) {
    assert.equal(st.sealUnlocked, true, `[${ch.code}] Must unlock Mirror Twin Seal Gate!`);
  }
  if (ch.index === 8) {
    assert.ok(
      sawRing1 && sawRing2 && sawRing3,
      '[CH.08] Optimal playthrough must sequentially lock Ring I -> Ring II -> Ring III!',
    );
  }

  console.log(
    `  PASS  ${ch.code} · ${ch.title.padEnd(24)} | minShifts=${sol.minShifts} (Par S=${ch.parShifts[0]}) | actions=${sol.totalActions} | states=${sol.exploredStates}`,
  );
}

// Verify Stage-1 Hint sightline solver & Ledger honorific calculation
{
  const ch1 = CHAPTERS[0];
  assert.equal(findNextHintSightline(ch1, createInitialState(ch1)), 0, 'CH.01 Stage-1 hint must target SE · 045°');
  const perfectBest: Record<number, number> = {};
  for (const ch of CHAPTERS) perfectBest[ch.index] = ch.parShifts[0];
  const ledger = computeLedgerSummary(CHAPTERS, perfectBest);
  assert.equal(ledger.sCount, 8);
  assert.equal(ledger.totalShifts, ledger.totalPar);
  assert.equal(ledger.honorific, '全优通关');

  const BANNED_JARGON = /琥珀实相|青波虚相|司辰|浑天|擒纵|本影|双生共鸣|正交锁定/;
  for (const ch of [CHAPTER_0, ...CHAPTERS]) {
    const joined = `${ch.code} ${ch.title} ${ch.subtitle} ${ch.hint}`;
    assert.ok(!BANNED_JARGON.test(joined), `Obscure jargon detected in ${ch.code}: "${joined}"`);
  }
}

// 2. Verify 4-sightline camera framing envelope (zero top clipping & zero bottom HUD bar collision across all 8 chapters!)
{
  const rig = new ProjectionCameraRig(null, { onOrbitSightline: () => true });
  rig.setAspect(1920 / 1080);

  for (const ch of CHAPTERS) {
    const { center, halfHeight } = computeChapterFraming(ch, 1920 / 1080);
    for (const s of [0, 1, 2, 3] as Sightline[]) {
      for (const isOrtho of [false, true]) {
        rig.frameChapter(center, halfHeight, s, true);
        rig.syncState(s, isOrtho, true);
        rig.update(0.016);

        for (const t of ch.tiles) {
          const topY = t.pos[1] + (t.kind === 'goal' ? 0.96 : t.kind === 'pillar' ? 0.88 : 0.85);
          const botY = t.pos[1] - 0.35;
          for (const py of [botY, topY]) {
            const ndc = new THREE.Vector3(t.pos[0], py, t.pos[2])
              .applyMatrix4(rig.camera.matrixWorldInverse)
              .applyMatrix4(rig.camera.projectionMatrix);
            assert.ok(
              ndc.y <= 0.88 && ndc.y >= -0.81,
              `[${ch.code} sightline=${s} ortho=${isOrtho}] Tile ${t.id} (y=${py.toFixed(2)}) out of safe vertical viewport: NDC.y=${ndc.y.toFixed(3)}!`,
            );
            assert.ok(
              Math.abs(ndc.x) <= 0.92,
              `[${ch.code} sightline=${s} ortho=${isOrtho}] Tile ${t.id} out of horizontal viewport: NDC.x=${ndc.x.toFixed(3)}!`,
            );
          }
        }
      }
    }
  }
  console.log('\n  PASS  All 8 chapters x 4 sightlines x Persp/Ortho verified inside HUD-safe NDC envelope');
}

// 3. Verify CH.01 has NO off-axis bypass & click-to-walk works
{
  const ch1 = CHAPTERS[0];
  let st = createInitialState(ch1);
  assert.equal(findShortestStepDirs(ch1, st, 'c1_goal'), null, 'Ch.1 goal must not be reachable before SHIFT');
  for (const s of [1, 2, 3] as Sightline[]) {
    const w = computeWeldsForSightline(ch1, st, s, true);
    assert.equal(w.length, 0, `Ch.1 must have zero unintended welds at sightline ${s}`);
  }
  st = { ...st, sightline: 0 };
  const sh = tryShift(ch1, st);
  assert.ok(sh.ok);
  const path = findShortestStepDirs(ch1, sh.state, 'c1_goal');
  assert.ok(path && path.length > 0, 'Ch.1 goal must be reachable via click-to-walk after SE SHIFT');
  let cur = sh.state;
  for (const [dx, dz] of path) {
    const step = tryStep(ch1, cur, dx, dz);
    assert.ok(step.ok);
    cur = step.state;
  }
  assert.equal(cur.won, true);
  console.log('  PASS  CH.01 unique SE · 045° sightline lock & click-to-walk shortest path verified');
}

// 3B. Verify Twin Mirror Interlock (CH.07 Live Beam Shield + Remote Prism & CH.08 Remote Lever Shield)
{
  const ch7 = CHAPTERS[6];
  let st7 = createInitialState(ch7);
  assert.equal(
    exposedHazardKeys(ch7, st7, resolveTiles(ch7, st7)).has('0,0,2'),
    true,
    'CH.07 (0,0,2) must initially be blocked by red laser beam',
  );
  st7 = { ...st7, sightline: 0 };
  st7 = tryShift(ch7, st7).state;
  const weldTwinStep = tryStep(ch7, st7, 1, 0);
  assert.equal(weldTwinStep.ok, true, 'CH.07 step (+1,0) in SE Ortho must weld Twin onto (0,0,0) beam shield');
  st7 = weldTwinStep.state;
  assert.equal(st7.twinTileId, 'c7_t_shield');
  assert.equal(
    exposedHazardKeys(ch7, st7, resolveTiles(ch7, st7)).has('0,0,2'),
    false,
    'CH.07 Twin standing on (0,0,0) must physically block red laser onto (0,0,2)',
  );
  // Decouple back to 3D Perspective: Twin stays parked blocking the beam while player crosses (0,0,2)!
  st7 = tryShift(ch7, st7).state;
  assert.equal(st7.isOrtho, false);
  st7 = tryStep(ch7, st7, 1, 0).state;
  assert.equal(st7.playerTileId, 'c7_s2', 'Player must safely step onto Twin-shielded (0,0,2) in Perspective');
  st7 = tryStep(ch7, st7, 1, 0).state;
  assert.equal(st7.playerTileId, 'c7_s3');
  // Re-enter Ortho at NE (sightline 1), step Twin onto remote c7_prism & refract!
  st7 = { ...st7, sightline: 1 };
  st7 = tryShift(ch7, st7).state;
  st7 = tryStep(ch7, st7, 0, -1).state;
  assert.equal(st7.twinTileId, 'c7_prism');
  const remPrism = tryInteract(ch7, st7);
  assert.equal(remPrism.ok, true, 'Twin standing on remote prism in Ortho must refract spectrum');
  assert.equal(remPrism.state.prismInverted, true);

  const ch8 = CHAPTERS[7];
  let st8 = createInitialState(ch8);
  st8 = tryStep(ch8, st8, -1, 0).state; // Offset left in 3D Perspective
  st8 = { ...st8, sightline: 0 };
  st8 = tryShift(ch8, st8).state;
  st8 = tryStep(ch8, st8, 1, 0).state; // Twin steps onto c8_lev (-1,0,0), blocking red beam & arming lever!
  assert.equal(st8.twinTileId, 'c8_lev');
  assert.equal(exposedHazardKeys(ch8, st8, resolveTiles(ch8, st8)).has('-1,0,2'), false);
  const remLever = tryInteract(ch8, st8);
  assert.equal(remLever.ok, true, 'Twin standing on remote lever in Ortho must rotate turntable');
  assert.equal(remLever.state.turntables[0], 1);
  console.log('  PASS  Twin Mirror Interlock (CH.07 Live Beam Shield + Remote Prism & CH.08 Remote Lever) verified');

  for (const ch of [CHAPTER_0, ...CHAPTERS]) {
    assert.ok(ch.subtitle.length <= 18, `${ch.code} subtitle too long (${ch.subtitle.length} > 18): ${ch.subtitle}`);
    assert.ok(ch.hint.length <= 18, `${ch.code} hint too long (${ch.hint.length} > 18): ${ch.hint}`);
  }
  console.log('  PASS  All 9 chapter subtitles & hints verified <= 18 chars single-line heuristic clues');
}

// 4. Enforce 0 UI Emoji & verify clockwork_courier.glb binary glTF 2.0 asset
const glbPath = join(ROOT, 'public', 'models', 'clockwork_courier.glb');
assert.ok(statSync(glbPath).size > 100_000, 'public/models/clockwork_courier.glb must exist and be valid');
assert.equal(readFileSync(glbPath).readUInt32LE(0), 0x46546c67, 'clockwork_courier.glb must have valid glTF 2.0 binary magic');
console.log('  PASS  public/models/clockwork_courier.glb binary glTF 2.0 PBR asset verified');

const uiFiles = walkFiles(ROOT, ['.ts', '.css', '.html']);
for (const f of uiFiles) {
  const rel = relative(ROOT, f);
  const text = readFileSync(f, 'utf8');
  assert.ok(!EMOJI_RE.test(text), `Emoji detected in ${rel}! Zero UI Emoji policy violated.`);
}
console.log(`  PASS  Zero Emoji verified across ${uiFiles.length} source/style/HTML files\n`);
console.log('ALL TESTS PASSED.');
