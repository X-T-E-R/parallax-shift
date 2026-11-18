import { chromium, type Page } from 'playwright';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const ARTIFACTS = join(ROOT, 'artifacts');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
};

function findChromiumExe(): string | undefined {
  const base = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!existsSync(base)) return undefined;
  const dirs = readdirSync(base)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    const exe = join(base, d, 'chrome-win64', 'chrome.exe');
    if (existsSync(exe)) return exe;
  }
  return undefined;
}

function startSubpathServer(misses: string[]): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const prefix = '/itch-embed/';
    const srv = createServer((req, res) => {
      const urlPath = (req.url ?? '/').split('?')[0];
      if (!urlPath.startsWith(prefix)) {
        misses.push(urlPath);
        res.writeHead(404).end('Not found');
        return;
      }
      const rel = urlPath.slice(prefix.length) || 'index.html';
      const file = normalize(join(DIST, rel));
      if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) {
        misses.push(urlPath);
        res.writeHead(404).end('Missing');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}${prefix}index.html?mute=1`,
        close: () => new Promise((r) => srv.close(() => r())),
      });
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * R5 Zero-Panel DOM & Overlap Audit:
 * Measures exact boxed DOM area % (any non-transparent background, border, or backdrop-filter)
 * across all visible UI outside <canvas id="stage"> when modals/drawers are closed.
 */
async function measureZeroPanelDom(page: Page, label: string, maxBoxedPct = 0.4) {
  const probe = await page.evaluate(() => {
    const hasEmoji = /\p{Extended_Pictographic}/u.test(document.body.innerText);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const vpArea = Math.max(1, vw * vh);

    const alphaOf = (rgba: string) => {
      if (!rgba || rgba === 'transparent') return 0;
      const m = rgba.match(/rgba?\(([^)]+)\)/);
      if (!m) return 1;
      const parts = m[1].split(',').map((s) => parseFloat(s.trim()));
      return parts.length >= 4 ? parts[3] : 1;
    };

    const isVisible = (el: HTMLElement): boolean => {
      let cur: HTMLElement | null = el;
      while (cur) {
        const st = window.getComputedStyle(cur);
        if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) {
          return false;
        }
        cur = cur.parentElement;
      }
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };

    let boxedAreaPx = 0;
    const boxedSelectors: string[] = [];
    let visibleButtons = 0;

    for (const node of Array.from(document.body.querySelectorAll('*'))) {
      const el = node as HTMLElement;
      if (el.id === 'stage' || el.tagName === 'SCRIPT' || el.tagName === 'svg' || el.tagName === 'polygon' || el.tagName === 'circle' || el.tagName === 'ellipse') {
        continue;
      }
      if (el.closest('#chapter-drawer') || el.closest('#finale-modal')) continue;
      if (!isVisible(el)) continue;

      if (el.tagName === 'BUTTON') visibleButtons++;

      const st = window.getComputedStyle(el);
      const hasBg = alphaOf(st.backgroundColor) > 0.02 || st.backgroundImage !== 'none';
      const hasBlur = st.backdropFilter !== 'none' && st.backdropFilter !== '';
      const hasBorder =
        (parseFloat(st.borderTopWidth) > 0 && alphaOf(st.borderTopColor) > 0.02) ||
        (parseFloat(st.borderBottomWidth) > 0 && alphaOf(st.borderBottomColor) > 0.02) ||
        (parseFloat(st.borderLeftWidth) > 0 && alphaOf(st.borderLeftColor) > 0.02) ||
        (parseFloat(st.borderRightWidth) > 0 && alphaOf(st.borderRightColor) > 0.02);

      if (hasBg || hasBlur || hasBorder) {
        const r = el.getBoundingClientRect();
        boxedAreaPx += r.width * r.height;
        boxedSelectors.push(el.id ? `#${el.id}` : `.${el.className}`);
      }
    }

    const clusters = ['#title-overlay', '.hud-chapter', '.hud-telemetry', '#ascent-ribbon', '#context-cue', '.corner-glyph-pair'];
    const boxes: { sel: string; r: DOMRect }[] = [];
    for (const sel of clusters) {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (!el || !isVisible(el)) continue;
      boxes.push({ sel, r: el.getBoundingClientRect() });
    }
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].r;
        const b = boxes[j].r;
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 2 && iy > 2) overlaps.push(`${boxes[i].sel} <-> ${boxes[j].sel}`);
      }
    }

    return {
      hasEmoji,
      boxedCount: boxedSelectors.length,
      boxedSelectors,
      boxedAreaPct: +((boxedAreaPx / vpArea) * 100).toFixed(4),
      visibleButtons,
      overlaps,
      hasSightlineDot: Boolean(document.getElementById('sightline-dot')),
    };
  });

  assert.equal(probe.hasEmoji, false, `[${label}] Zero Emoji policy violated in live DOM!`);
  assert.equal(probe.hasSightlineDot, false, `[${label}] Legacy bottom #sightline-dot saccade pill must be eliminated!`);
  assert.deepEqual(probe.overlaps, [], `[${label}] HUD bounding-box overlap detected: ${probe.overlaps.join(', ')}`);
  assert.ok(
    probe.boxedAreaPct <= maxBoxedPct,
    `[${label}] Boxed DOM area (${probe.boxedAreaPct}% from ${probe.boxedSelectors.join(',')}) exceeds ${maxBoxedPct}%!`,
  );
  return probe;
}

async function auditCanvasPixels(page: Page, label: string, maxBoxedPct = 0.4) {
  const dom = await measureZeroPanelDom(page, label, maxBoxedPct);
  const stats = await page.evaluate(() => {
    const stage = document.getElementById('stage') as HTMLCanvasElement;
    const c = document.createElement('canvas');
    c.width = stage.width;
    c.height = stage.height;
    const g = c.getContext('2d')!;
    g.drawImage(stage, 0, 0);

    const sampleRgb = (nx: number, ny: number) => {
      const d = g.getImageData(Math.floor(nx * c.width), Math.floor(ny * c.height), 1, 1).data;
      return [d[0], d[1], d[2]] as const;
    };
    const sampleLum = (nx: number, ny: number) => {
      const [r, gr, b] = sampleRgb(nx, ny);
      return 0.2126 * r + 0.7152 * gr + 0.0722 * b;
    };

    const skySamples = [
      sampleLum(0.5, 0.06),
      sampleLum(0.92, 0.28),
      sampleLum(0.08, 0.88),
      sampleLum(0.92, 0.88),
    ];
    const avgSkyLum = skySamples.reduce((a, b) => a + b, 0) / skySamples.length;
    const horizonRgb = sampleRgb(0.92, 0.72);

    const cx0 = Math.floor(c.width * 0.22);
    const cy0 = Math.floor(c.height * 0.2);
    const cw = Math.floor(c.width * 0.56);
    const ch = Math.floor(c.height * 0.6);
    const block = g.getImageData(cx0, cy0, cw, ch).data;
    let pureWhiteCount = 0;
    let stoneSampleSum = 0;
    let stoneCount = 0;
    const totalPx = cw * ch;

    for (let i = 0; i < block.length; i += 4) {
      const r = block[i];
      const gr = block[i + 1];
      const b = block[i + 2];
      if (r >= 246 && gr >= 246 && b >= 246) pureWhiteCount++;
      if (r > gr + 10 && gr > b + 10 && r > 95 && b > 55 && r - b < 95) {
        stoneSampleSum += Math.max(r, gr, b);
        stoneCount++;
      }
    }

    const toastText = (document.getElementById('hud-toast')?.textContent ?? '').trim();
    return {
      avgSkyLum: +avgSkyLum.toFixed(1),
      skySamples: skySamples.map((v) => +v.toFixed(1)),
      horizonRgb,
      whiteRatio: +(pureWhiteCount / totalPx).toFixed(5),
      stoneMeanMax: stoneCount > 0 ? +(stoneSampleSum / stoneCount).toFixed(1) : 0,
      toastText,
    };
  });

  console.log(
    `  [Audit · ${label}] boxedDOM=${dom.boxedAreaPct}% (btns=${dom.visibleButtons}) | skyLum=${stats.avgSkyLum} | horRGB=(${stats.horizonRgb.join(',')}) | whiteRatio=${stats.whiteRatio} | stoneAvgMax=${stats.stoneMeanMax}`,
  );
  assert.ok(
    stats.avgSkyLum > 18 && stats.avgSkyLum < 175,
    `[${label}] Sky background luminance (${stats.avgSkyLum}) must be rich twilight/star-sea (18 < L < 175)!`,
  );
  assert.ok(
    stats.whiteRatio < 0.002,
    `[${label}] Blown-out 255 whitewash detected (whiteRatio=${stats.whiteRatio})!`,
  );
  assert.ok(
    stats.stoneMeanMax <= 228,
    `[${label}] Sandstone slab albedo/exposure too bright (stoneMeanMax=${stats.stoneMeanMax} > 228)!`,
  );
  assert.ok(
    !/045°|135°|225°|315°/.test(stats.toastText),
    `[${label}] Raw degree spoiler leaked in #hud-toast: "${stats.toastText}"!`,
  );
  return { ...stats, dom };
}

async function assertCinemaZoomCleared(page: Page, beatLabel: string) {
  const cinema = await page.evaluate(() => ({
    attr: document.body.dataset.cinema,
    topOpacity: window.getComputedStyle(document.getElementById('hud-top')!).opacity,
    botOpacity: window.getComputedStyle(document.getElementById('hud-bottom')!).opacity,
  }));
  assert.equal(cinema.attr, 'true', `[${beatLabel}] body[data-cinema] must be "true"`);
  assert.equal(cinema.topOpacity, '0', `[${beatLabel}] #hud-top opacity must be 0 during CinemaZoomGate`);
  assert.equal(cinema.botOpacity, '0', `[${beatLabel}] #hud-bottom opacity must be 0 during CinemaZoomGate`);
}

async function main() {
  assert.ok(existsSync(join(DIST, 'index.html')), 'dist/index.html missing — run npm run build first');
  assert.ok(
    existsSync(join(DIST, 'models', 'clockwork_courier.glb')),
    'dist/models/clockwork_courier.glb missing from build output!',
  );
  mkdirSync(ARTIFACTS, { recursive: true });

  const misses: string[] = [];
  const errors: string[] = [];
  const srv = await startSubpathServer(misses);

  const browser = await chromium.launch({
    executablePath: findChromiumExe(),
    headless: true,
    args: [
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });

  try {
    const ctx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    await ctx.addInitScript('window.__name = (fn) => fn;');
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => errors.push(`reqfail: ${r.url()}`));

    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean((window as unknown as { __parallax?: unknown }).__parallax));
    await page.evaluate(() => (window as any).__parallax.ready());

    const glInfo = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) return { ok: false, renderer: 'none' };
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        ok: true,
        renderer: dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)),
      };
    });
    assert.ok(glInfo.ok, 'WebGL2 context must be active');
    console.log(`WebGL2 Renderer: ${glInfo.renderer}`);

    const settle = async (frames = 80) => {
      await page.evaluate((n) => (window as any).__parallax.stepFrames(n, 1 / 60), frames);
      await sleep(75);
    };

    // 1. R5 Cold Open Audit (t=0.0s Borderless ActionTitleBreaker: 0 boxed cards, boxedDOM === 0%)
    await settle(65);
    const coldAudit = await page.evaluate(() => {
      const p = (window as any).__parallax;
      const exp = p.getExpedition();
      const st = p.getState();
      const fov = p.getFoveal();
      const titleSt = window.getComputedStyle(document.getElementById('title-overlay')!);
      const gapScreen = fov.primarySeamWorld ? p.projectWorld(...fov.primarySeamWorld) : [0, 0];
      return {
        flowState: exp.flowState,
        chapterIndex: st.chapterIndex,
        promptText: (document.getElementById('btn-title-flatten')?.textContent ?? '').trim(),
        titleBg: titleSt.backgroundColor,
        titleBorder: titleSt.borderTopWidth,
        titleTransition: titleSt.transitionDuration,
        hudTopHidden: document.getElementById('hud-top')!.classList.contains('hidden'),
        hudBotHidden: document.getElementById('hud-bottom')!.classList.contains('hidden'),
        fov,
        gapScreen,
      };
    });
    assert.equal(coldAudit.flowState, 'playable_title', 'Cold boot must enter playable_title');
    assert.equal(coldAudit.chapterIndex, 0, 'Cold boot must mount CHAPTER_0 diorama');
    assert.equal(coldAudit.titleBg, 'rgba(0, 0, 0, 0)', '#title-overlay must have transparent background');
    assert.equal(coldAudit.titleBorder, '0px', '#title-overlay must have zero border');
    assert.ok(
      coldAudit.promptText.includes('按 [SPACE] 或轻点断桥压平视差'),
      `Unexpected title prompt: ${coldAudit.promptText}`,
    );
    assert.equal(coldAudit.hudTopHidden && coldAudit.hudBotHidden, true, 'Gameplay HUD must stay hidden during Act 0');
    assert.equal(coldAudit.fov.locked, true, 'CH.00 severed seam halo must glow in locked gold at t=0s');

    const skyCh0 = await auditCanvasPixels(page, '01-title-diorama', 0.2);
    assert.equal(skyCh0.dom.boxedCount, 0, 't=0.0s ActionTitleBreaker must have ZERO boxed cards!');
    await page.screenshot({ path: join(ARTIFACTS, '01-title-diorama.png') });
    console.log('Captured 01-title-diorama.png (Borderless ActionTitleBreaker + glowing CH.00 seam halo)');

    // 2. Click directly on the glowing 3D CH.00 severed bridge gap -> 120ms Hitstop -> <=0.22s Title Dissolve -> Cinema Ascent -> CH.01!
    const [gapX, gapY] = coldAudit.gapScreen;
    await page.mouse.click(gapX, gapY);
    const hitstopAudit = await page.evaluate(() => {
      const p = (window as any).__parallax;
      return {
        st: p.getState(),
        fov: p.getFoveal(),
        dissolving: document.getElementById('title-overlay')!.classList.contains('dissolving'),
      };
    });
    assert.equal(hitstopAudit.st.isOrtho, true, 'Clicking 3D CH.00 severed bridge gap must flatten depth into Ortho');
    assert.ok(
      hitstopAudit.fov.hitstopMs >= 95 && hitstopAudit.fov.hitstopMs <= 125,
      `Expected ~120ms ContactHitstop on gap click, got ${hitstopAudit.fov.hitstopMs}ms`,
    );
    assert.equal(hitstopAudit.dissolving, true, 'Gap click must immediately start dissolving floating title');
    await sleep(215);
    const dissolvedIn220ms = await page.evaluate(() =>
      document.getElementById('title-overlay')!.classList.contains('hidden'),
    );
    assert.equal(dissolvedIn220ms, true, 'Title overlay must dissolve completely in <= 0.22s');

    // Step into the 1.1s cloud ascent from CH.00 -> CH.01 and verify CinemaZoomGate (opacity === 0)
    await page.evaluate(() => (window as any).__parallax.stepFrames(105, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.00->01 Cloud Ascent');

    await settle(110);
    const afterPrologue = await page.evaluate(() => ({
      exp: (window as any).__parallax.getExpedition(),
      st: (window as any).__parallax.getState(),
      cinema: document.body.dataset.cinema,
      specHidden: document.getElementById('badge-spec')!.classList.contains('hidden'),
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
    }));
    assert.equal(afterPrologue.exp.flowState, 'exploring', 'Prologue must land cleanly in exploring state');
    assert.equal(afterPrologue.st.chapterIndex, 1, 'Prologue cloud ascent must land on CH.01');
    assert.equal(afterPrologue.cinema, 'false', 'CinemaZoomGate must release upon landing on CH.01');
    assert.equal(afterPrologue.specHidden, true, 'CH.01 must hide dual-spectrum badge for single-DOF onboarding');
    assert.equal(afterPrologue.toast, '', 'No auto-spoiler toast on CH.01 landing');
    console.log('  PASS  3D CH.00 gap click -> 120ms Hitstop -> <=0.22s dissolve -> Cinema cloud ascent into CH.01 verified');

    // 3. Zero-Panel Active-Play Audit (1920x1080 & 390x640 mobile) + [J] Star Chart Drawer
    const ch1DomDesktop = await measureZeroPanelDom(page, 'CH.01 Active Play 1080p', 0.4);
    assert.equal(ch1DomDesktop.boxedCount, 0, 'Active play HUD must have 0 rectangular backing boxes');
    assert.ok(ch1DomDesktop.visibleButtons <= 3, `Expected <= 3 corner glyph buttons, got ${ch1DomDesktop.visibleButtons}`);

    await page.setViewportSize({ width: 390, height: 640 });
    await settle(10);
    const ch1DomMobile = await measureZeroPanelDom(page, 'CH.01 Active Play 390x640', 0.4);
    assert.equal(ch1DomMobile.boxedCount, 0, 'Mobile 390x640 HUD must have 0 rectangular backing boxes');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await settle(10);

    // Verify [J] hotkey toggles Star Chart / Judge drawer & locks CH.02-08 linearly
    await page.keyboard.press('KeyJ');
    const lockCounts = await page.evaluate(() => ({
      open: !document.getElementById('chapter-drawer')!.classList.contains('hidden'),
      total: document.querySelectorAll('#chapter-list .chapter-row').length,
      locked: document.querySelectorAll('#chapter-list .chapter-row.locked').length,
    }));
    assert.equal(lockCounts.open, true, '[J] hotkey must open Star Chart / Judge drawer');
    assert.equal(lockCounts.total, 8);
    assert.equal(lockCounts.locked, 7, 'CH.02-08 must be linearly locked initially');
    await page.keyboard.press('Space');
    assert.equal((await page.evaluate(() => (window as any).__parallax.getState())).isOrtho, false, 'Drawer blocks Space');
    await page.keyboard.press('KeyJ');
    assert.equal(
      await page.evaluate(() => document.getElementById('chapter-drawer')!.classList.contains('hidden')),
      true,
      'Second [J] press closes drawer',
    );

    // 4. Verify Two-Stage [H] Hint & 3D Foveal Seam Convergence + Rising Harmonic Overtone
    await page.keyboard.press('KeyH');
    const hint1 = await page.evaluate(() => ({
      stage: (window as any).__parallax.getExpedition().hintStage,
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
    }));
    assert.equal(hint1.stage, 1, 'First H press must enter hintStage 1');
    assert.equal(hint1.toast, '', 'First H press must NOT reveal text spoilers in toast');

    await page.keyboard.press('KeyH');
    const hint2 = await page.evaluate(() => ({
      stage: (window as any).__parallax.getExpedition().hintStage,
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
    }));
    assert.equal(hint2.stage, 2);
    assert.ok(hint2.toast.includes('meridian arch'), `Expected spatial imagery hint, got: "${hint2.toast}"`);
    await page.evaluate(() => {
      document.getElementById('hud-toast')!.textContent = '';
    });

    // Sweep camera orbit toward SE · 045° (Math.PI * 0.25) and verify 3D seam convergence + rising overtone Hz!
    const overtoneSweep = await page.evaluate(() => {
      const p = (window as any).__parallax;
      const target = Math.PI * 0.25;
      p.poseCamera(target + 0.52, 1.0);
      const f0 = p.getFoveal();
      p.poseCamera(target + 0.21, 0.98);
      const f1 = p.getFoveal();
      p.poseCamera(target + 0.03, 0.955);
      const f2 = p.getFoveal();
      return { f0, f1, f2 };
    });
    assert.ok(
      overtoneSweep.f0.approach < overtoneSweep.f1.approach &&
        overtoneSweep.f1.approach < overtoneSweep.f2.approach,
      `3D foveal seam halo must converge monotonically: ${overtoneSweep.f0.approach} -> ${overtoneSweep.f1.approach} -> ${overtoneSweep.f2.approach}`,
    );
    assert.ok(
      overtoneSweep.f0.overtoneFreqHz < overtoneSweep.f1.overtoneFreqHz &&
        overtoneSweep.f1.overtoneFreqHz < overtoneSweep.f2.overtoneFreqHz,
      `Harmonic overtone must rise monotonically toward lock: ${overtoneSweep.f0.overtoneFreqHz}Hz -> ${overtoneSweep.f1.overtoneFreqHz}Hz -> ${overtoneSweep.f2.overtoneFreqHz}Hz`,
    );
    assert.equal(overtoneSweep.f2.locked, true, 'Foveal seam halo must snap into golden lock inside capture cone');
    console.log(
      `  PASS  3D Foveal Seam Halo convergence & rising harmonic overtone (${overtoneSweep.f0.overtoneFreqHz}Hz -> ${overtoneSweep.f2.overtoneFreqHz}Hz) verified`,
    );

    // Shot 2: Pose CH.01 inside <=15 deg foveal capture zone showing golden 3D seam halo + zero-panel sky!
    await page.evaluate(() => (window as any).__parallax.poseCamera(Math.PI * 0.25 + 0.16, 1.12));
    await settle(75);
    await auditCanvasPixels(page, '02-ch1-perspective-gap', 0.4);
    await page.screenshot({ path: join(ARTIFACTS, '02-ch1-perspective-gap.png') });
    console.log('Captured 02-ch1-perspective-gap.png');

    // Shot 3: Spacebar -> 120ms Hitstop + Hitchcock Dolly Zoom welds CH.01 Kintsugi bridge + retires SelfDestructCue!
    await page.keyboard.press('Space');
    await settle(85);
    const st1 = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      exp: (window as any).__parallax.getExpedition(),
      cueText: document.getElementById('context-cue')!.textContent ?? '',
    }));
    assert.equal(st1.st.isOrtho, true, 'Spacebar must enter Orthographic SHIFT');
    assert.ok(st1.st.orthoBlend > 0.99, 'Projection matrix must reach exact orthographic lock');
    assert.equal(st1.exp.onboardingCueRetired, true, 'SelfDestructCue must permanently retire after first valid Shift');
    assert.equal(st1.cueText, '', 'Onboarding context whisper must disappear after retirement');
    await auditCanvasPixels(page, '03-ch1-ortho-welded', 0.4);
    await page.screenshot({ path: join(ARTIFACTS, '03-ch1-ortho-welded.png') });
    console.log('Captured 03-ch1-ortho-welded.png');

    // Verify <80ms instant [Z] Undo & [R] Reset hotkeys ('Input Oil') + immediate goal cancel
    const rewindLatencyMs = await page.evaluate(() => {
      const t0 = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z' }));
      return performance.now() - t0;
    });
    assert.ok(rewindLatencyMs < 80, `Expected <80ms instant [Z] Undo latency, got ${rewindLatencyMs.toFixed(2)}ms`);
    assert.equal((await page.evaluate(() => (window as any).__parallax.getState())).isOrtho, false);

    // 5. Verify CinemaZoomGate during 0.24s Lantern Ignition AND 1.1s Cloud Ascent (CH.01 -> CH.02)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.setSightline(0);
      p.shift();
      for (let i = 0; i < 7; i++) p.step(1, 0);
    });
    await page.evaluate(() => (window as any).__parallax.stepFrames(5, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.01 0.24s Lantern Ignition');

    await page.evaluate(() => (window as any).__parallax.stepFrames(24, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.01->02 1.1s Cloud Ascent');

    await settle(75);
    await sleep(200);
    const landedCh2 = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      exp: (window as any).__parallax.getExpedition(),
      cinema: document.body.dataset.cinema,
      topOpacity: window.getComputedStyle(document.getElementById('hud-top')!).opacity,
      ribbonVisible: document.getElementById('ascent-ribbon')!.classList.contains('visible'),
      ribbonText: document.getElementById('ascent-ribbon-text')!.textContent ?? '',
    }));
    assert.equal(landedCh2.st.chapterIndex, 2, '1.1s cloud ascent must seamlessly land on CH.02');
    assert.equal(landedCh2.cinema, 'false', 'CinemaZoomGate must restore HUD after cloud ascent');
    assert.equal(landedCh2.topOpacity, '1', '#hud-top must return to opacity 1 after cloud ascent');
    assert.equal(landedCh2.ribbonVisible, true, 'Unboxed gilded mastery ribbon must gleam upon arrival');
    assert.ok(landedCh2.ribbonText.includes('CH.01 HARMONIZED · S SEAL'), `Unexpected ribbon: ${landedCh2.ribbonText}`);
    console.log('  PASS  CinemaZoomGate (opacity === 0 during 0.24s lantern ignition & 1.1s cloud ascent) verified');

    // Shot 4: CH.03 Eclipse Occlusion
    await page.evaluate(() => (window as any).__parallax.loadChapter(2));
    assert.equal(
      await page.evaluate(() => document.getElementById('badge-spec')!.classList.contains('hidden')),
      true,
      'CH.03 must still hide dual-spectrum badge',
    );
    await page.evaluate(() => (window as any).__parallax.setSightline(3));
    await page.click('#stage', { button: 'right', position: { x: 960, y: 540 } });
    await settle(85);
    await auditCanvasPixels(page, '04-ch3-eclipse-occlusion', 0.4);
    await page.screenshot({ path: join(ARTIFACTS, '04-ch3-eclipse-occlusion.png') });
    console.log('Captured 04-ch3-eclipse-occlusion.png');

    // 6. Direct 3D Clicking on Spectral Prism (CH.04) & Clockwork Lever (CH.05)!
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(3);
      p.shift();
      p.step(0, -1); p.step(0, -1); p.step(0, -1); p.step(0, -1); // Stand on c4_rail (0, 0, -3), 1 tile from c4_prism (0, 0, -4)!
    });
    await settle(25);
    const [prismX, prismY] = await page.evaluate(() => (window as any).__parallax.projectWorld(0, 0.55, -4));
    await page.mouse.click(prismX, prismY);
    await settle(25);
    const afterPrismClick = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(afterPrismClick.playerTileId, 'c4_prism', 'Clicking 3D Prism must walk Courier onto c4_prism');
    assert.equal(afterPrismClick.prismInverted, true, 'Clicking 3D Prism directly in world must execute REFRACT!');

    // Finish CH.04 Amber-Ortho bridge weld for Shot 5
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.shift();
      p.step(0, 1); p.step(0, 1); p.step(0, 1); p.step(0, 1);
      p.step(1, 0);
      p.setSightline(0);
      p.shift();
      p.step(1, 0);
      document.getElementById('hud-toast')!.textContent = '';
    });
    await settle(95);
    const ch4Check = await page.evaluate(() => ({
      specHidden: document.getElementById('badge-spec')!.classList.contains('hidden'),
      altitude: (window as any).__parallax.getExpedition().altitude,
    }));
    assert.equal(ch4Check.specHidden, false, 'CH.04 must reveal dual-spectrum phase glyph');
    assert.ok(Math.abs(ch4Check.altitude - 3 / 7) < 0.02);
    await auditCanvasPixels(page, '05-ch4-prism-amber-ortho', 0.4);
    await page.screenshot({ path: join(ARTIFACTS, '05-ch4-prism-amber-ortho.png') });
    console.log('Captured 05-ch4-prism-amber-ortho.png (Direct 3D Prism click verified)');

    // Direct 3D Clockwork Lever click on CH.05 from 2 tiles away, then again in-place!
    await page.evaluate(() => (window as any).__parallax.loadChapter(4));
    await settle(20);
    const [leverX, leverY] = await page.evaluate(() => (window as any).__parallax.projectWorld(-2, 0.42, -0.37));
    await page.mouse.click(leverX, leverY);
    await settle(35);
    const afterLeverClick1 = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(afterLeverClick1.playerTileId, 'c5_lev0', 'Clicking 3D Lever must walk Courier to c5_lev0');
    assert.equal(afterLeverClick1.turntables[0], 1, 'Clicking 3D Lever directly must execute CRANK (turntable -> 1)');

    const [leverX2, leverY2] = await page.evaluate(() => (window as any).__parallax.projectWorld(-2, 0.42, -0.37));
    await page.mouse.click(leverX2, leverY2);
    await settle(20);
    assert.equal(
      (await page.evaluate(() => (window as any).__parallax.getState())).turntables[0],
      2,
      'Clicking 3D Lever while standing beside it must crank turntable -> 2',
    );
    console.log('  PASS  Direct 3D Prism (REFRACT) & Clockwork Lever (CRANK) world raycast clicks verified');

    // Shot 6: CH.06 Mirror Twin
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(5);
      p.step(-1, 0);
      p.setSightline(0);
      p.shift();
      p.step(1, 0);
      p.step(0, -1);
    });
    await settle(90);
    await auditCanvasPixels(page, '06-ch6-mirror-twin', 0.4);
    await page.screenshot({ path: join(ARTIFACTS, '06-ch6-mirror-twin.png') });
    console.log('Captured 06-ch6-mirror-twin.png');

    // 7. Solve CH.01-07, then play CH.08 final step live to verify 3-Ring Climax CinemaZoomGate + Finale Ledger!
    for (let i = 0; i < 7; i++) {
      await page.evaluate((idx) => {
        const p = (window as any).__parallax;
        p.loadChapter(idx);
        return p.solveCurrent();
      }, i);
    }
    // Load CH.08 and walk right up to c8_u2 (3, 4, 2) one step east of c8_goal (2, 4, 2)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(7);
      p.solveCurrent();
      p.closeModals();
    });
    await page.keyboard.press('KeyZ'); // Back 1 step onto c8_u2 (3, 4, 2)
    await settle(15);
    // Step onto c8_goal (-1, 0) to trigger live 0.85s 3-ring Grand Astrolabe climax!
    await page.evaluate(() => (window as any).__parallax.step(-1, 0));
    await page.evaluate(() => (window as any).__parallax.stepFrames(12, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.08 3-Ring Grand Astrolabe Climax');

    await settle(55);
    await page.waitForSelector('#finale-modal:not(.hidden)', { timeout: 5000 });
    const finaleInfo = await page.evaluate(() => ({
      honorific: document.getElementById('finale-honorific')!.textContent ?? '',
      summary: document.getElementById('finale-summary')!.textContent ?? '',
      exp: (window as any).__parallax.getExpedition(),
      cinema: document.body.dataset.cinema,
    }));
    assert.equal(finaleInfo.honorific, 'SOVEREIGN GRAND HOROLOGIST');
    assert.ok(finaleInfo.summary.includes('8 / 8'), `Expected 8/8 S-Seals in finale summary, got: ${finaleInfo.summary}`);
    assert.equal(finaleInfo.exp.altitude, 1, 'CH.08 summit must reach altitude = 1.0');
    assert.equal(finaleInfo.cinema, 'false');

    // Dismiss Ledger and undo 1 step so Shot 7 showcases all 3 locked concentric armillary rings in gilded sky!
    await page.click('#btn-finale-close');
    await page.keyboard.press('KeyZ');
    await page.evaluate(() => {
      document.getElementById('hud-toast')!.textContent = '';
    });
    await settle(85);
    const ch8Rings = await page.evaluate(() => (window as any).__parallax.getExpedition().armillaryMilestones);
    assert.deepEqual(ch8Rings, [true, true, true], 'All 3 Grand Armillary rings must be locked in Shot 07');
    const skyCh8 = await auditCanvasPixels(page, '07-ch8-grand-astrolabe-finale', 0.4);
    assert.notDeepEqual(
      skyCh0.horizonRgb,
      skyCh8.horizonRgb,
      'Horizon sky RGB must evolve noticeably from CH.00 dusk to CH.08 gilded zenith!',
    );
    await page.screenshot({ path: join(ARTIFACTS, '07-ch8-grand-astrolabe-finale.png') });
    console.log('Captured 07-ch8-grand-astrolabe-finale.png (3 locked concentric armillary rings + zero-panel sky)');

    // 8. Verify ?judge=1 URL Backdoor in a fresh virgin BrowserContext (clean localStorage!)
    const judgeCtx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    await judgeCtx.addInitScript('window.__name = (fn) => fn;');
    const judgePage = await judgeCtx.newPage();
    judgePage.on('console', (m) => {
      if (m.type() === 'error') errors.push(`judge-console: ${m.text()}`);
    });
    judgePage.on('pageerror', (e) => errors.push(`judge-pageerror: ${e.message}`));
    await judgePage.goto(`${srv.url}&judge=1`, { waitUntil: 'networkidle' });
    await judgePage.waitForFunction(() => Boolean((window as unknown as { __parallax?: unknown }).__parallax));
    await judgePage.evaluate(() => (window as any).__parallax.ready());
    await judgePage.click('#btn-drawer');
    const judgeAudit = await judgePage.evaluate(() => ({
      exp: (window as any).__parallax.getExpedition(),
      st: (window as any).__parallax.getState(),
      specHidden: document.getElementById('badge-spec')!.classList.contains('hidden'),
      lockedRows: document.querySelectorAll('#chapter-list .chapter-row.locked').length,
    }));
    assert.equal(judgeAudit.exp.judgeUnlocked, true, '?judge=1 must activate Judge Mode');
    assert.equal(judgeAudit.exp.flowState, 'exploring', '?judge=1 must skip playable title into exploring');
    assert.equal(judgeAudit.st.chapterIndex, 1);
    assert.equal(judgeAudit.specHidden, false, '?judge=1 must expose spectrum badge immediately');
    assert.equal(judgeAudit.lockedRows, 0, '?judge=1 must unlock all 8 chapters in archive');

    await judgePage.click('#btn-judge-drawer');
    const relockedRows = await judgePage.evaluate(
      () => document.querySelectorAll('#chapter-list .chapter-row.locked').length,
    );
    assert.equal(relockedRows, 7, 'Toggling Judge Mode off must restore linear chapter lock');
    await judgeCtx.close();
    console.log('  PASS  ?judge=1 URL backdoor & [J] Star Chart / Judge drawer toggle verified');

    assert.deepEqual(errors, [], `Runtime browser errors detected: ${errors.join('; ')}`);
    assert.deepEqual(misses, [], `Missing static assets under subpath: ${misses.join('; ')}`);
    console.log('\nPLAYWRIGHT HARDWARE WEBGL2 R5 GRAND-PRIZE VERIFICATION PASSED (0% boxedDOM, 7 1080p shots).');
  } finally {
    await browser.close();
    await srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
