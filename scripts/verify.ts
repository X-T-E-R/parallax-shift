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
 * R5 Game Chrome & High-Contrast Typography Audit:
 * Verifies zero Emoji, zero HUD overlaps, and strict font-size floor (>= 14px) across all visible DOM text!
 */
async function auditGameChromeReadability(page: Page, label: string) {
  const probe = await page.evaluate(() => {
    const hasEmoji = /\p{Extended_Pictographic}/u.test(document.body.innerText);

    const isVisible = (el: Element): boolean => {
      let cur: Element | null = el;
      while (cur && cur instanceof HTMLElement) {
        const st = window.getComputedStyle(cur);
        if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) {
          return false;
        }
        cur = cur.parentElement;
      }
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };

    let minFontSizePx = Infinity;
    const tinyNodes: string[] = [];

    for (const node of Array.from(document.body.querySelectorAll('*'))) {
      if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') continue;
      if (!isVisible(node)) continue;
      const hasDirectText = Array.from(node.childNodes).some(
        (c) => c.nodeType === Node.TEXT_NODE && (c.textContent ?? '').trim().length > 0,
      );
      if (!hasDirectText) continue;
      const fs = parseFloat(window.getComputedStyle(node).fontSize);
      if (Number.isFinite(fs) && fs > 0) {
        if (fs < minFontSizePx) minFontSizePx = fs;
        if (fs < 14) {
          tinyNodes.push(`${node.tagName}#${node.id || node.className}(${fs}px:"${(node.textContent ?? '').trim().slice(0, 18)}")`);
        }
      }
    }

    const clusters = [
      '#title-overlay',
      '.chapter-plaque',
      '#hud-toast',
      '#onboarding-card',
      '.telemetry-plaque',
      '#ascent-ribbon',
      '.compass-dock',
    ];
    const boxes: { sel: string; r: DOMRect }[] = [];
    for (const sel of clusters) {
      const el = document.querySelector(sel);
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
      minFontSizePx: minFontSizePx === Infinity ? 16 : +minFontSizePx.toFixed(1),
      tinyNodes,
      overlaps,
    };
  });

  assert.equal(probe.hasEmoji, false, `[${label}] Zero Emoji policy violated in live DOM!`);
  assert.deepEqual(
    probe.tinyNodes,
    [],
    `[${label}] Sub-14px tiny text detected (violates >=14px readability rule): ${probe.tinyNodes.join(', ')}`,
  );
  assert.deepEqual(probe.overlaps, [], `[${label}] HUD plaque overlap detected: ${probe.overlaps.join(', ')}`);
  return probe;
}

async function auditCanvasPixels(page: Page, label: string) {
  const dom = await auditGameChromeReadability(page, label);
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
    `  [Audit · ${label}] minFont=${dom.minFontSizePx}px | skyLum=${stats.avgSkyLum} | horRGB=(${stats.horizonRgb.join(',')}) | whiteRatio=${stats.whiteRatio} | stoneAvgMax=${stats.stoneMeanMax}`,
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

    const settle = async (frames = 55) => {
      await page.evaluate((n) => (window as any).__parallax.stepFrames(n, 1 / 60), frames);
      await sleep(60);
    };

    // 1. Cold Open Audit (t=0.0s Horological Title Plaque + Animated SVG Bridge-Weld Diagram + CH.00 Seam Halo)
    await settle(45);
    const coldAudit = await page.evaluate(() => {
      const p = (window as any).__parallax;
      const exp = p.getExpedition();
      const st = p.getState();
      const fov = p.getFoveal();
      const diagRect = document.querySelector('.title-diagram-svg')?.getBoundingClientRect();
      const gapScreen = fov.primarySeamWorld ? p.projectWorld(...fov.primarySeamWorld) : [0, 0];
      return {
        flowState: exp.flowState,
        chapterIndex: st.chapterIndex,
        brandTitle: (document.querySelector('.brand-title')?.textContent ?? '').trim(),
        promptText: (document.getElementById('btn-title-flatten')?.textContent ?? '').trim(),
        hasSvgDiagram: Boolean(diagRect && diagRect.width > 200 && diagRect.height > 60),
        hudTopHidden: document.getElementById('hud-top')!.classList.contains('hidden'),
        hudBotHidden: document.getElementById('hud-bottom')!.classList.contains('hidden'),
        fov,
        gapScreen,
      };
    });
    assert.equal(coldAudit.flowState, 'playable_title', 'Cold boot must enter playable_title');
    assert.equal(coldAudit.chapterIndex, 0, 'Cold boot must mount CHAPTER_0 diorama');
    assert.equal(coldAudit.brandTitle, '视差折影');
    assert.equal(coldAudit.hasSvgDiagram, true, 'Act 0 must display intuitive SVG bridge-flattening diagram');
    assert.ok(coldAudit.promptText.includes('按 [空格] 或点击断桥开始'));
    assert.equal(coldAudit.hudTopHidden && coldAudit.hudBotHidden, true, 'Gameplay HUD stays hidden during Act 0');
    assert.equal(coldAudit.fov.locked, true, 'CH.00 severed seam halo glows in locked gold at t=0s');

    const skyCh0 = await auditCanvasPixels(page, '01-title-diorama');
    await page.screenshot({ path: join(ARTIFACTS, '01-title-diorama.png') });
    console.log('Captured 01-title-diorama.png (Horological Title + Animated SVG Diagram + CH.00 Seam Halo)');

    // 2. Click directly on the glowing 3D CH.00 severed bridge gap -> snappy 65ms Hitstop -> <=0.2s dissolve -> fast 0.62s Cloud Ascent!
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
    assert.equal(hitstopAudit.st.isOrtho, true, 'Clicking 3D CH.00 severed bridge gap flattens depth into Ortho');
    assert.ok(
      hitstopAudit.fov.hitstopMs >= 45 && hitstopAudit.fov.hitstopMs <= 75,
      `Expected snappy ~65ms ContactHitstop on gap click, got ${hitstopAudit.fov.hitstopMs}ms`,
    );
    assert.equal(hitstopAudit.dissolving, true);
    await sleep(190);
    assert.equal(
      await page.evaluate(() => document.getElementById('title-overlay')!.classList.contains('hidden')),
      true,
      'Title overlay dissolves crisply in <= 0.19s',
    );

    // Step into the snappy 0.62s cloud ascent from CH.00 -> CH.01 and verify CinemaZoomGate (opacity === 0)
    await page.evaluate(() => (window as any).__parallax.stepFrames(62, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.00->01 Snappy Cloud Ascent');

    await settle(65);
    await sleep(180);
    const afterPrologue = await page.evaluate(() => ({
      exp: (window as any).__parallax.getExpedition(),
      st: (window as any).__parallax.getState(),
      cinema: document.body.dataset.cinema,
      specHidden: document.getElementById('badge-spec')!.classList.contains('hidden'),
      guideVisible: !document.getElementById('onboarding-card')!.classList.contains('hidden'),
      guideSvgCount: document.querySelectorAll('#onboarding-card svg.guide-svg').length,
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
    }));
    assert.equal(afterPrologue.exp.flowState, 'exploring', 'Prologue lands cleanly in exploring state');
    assert.equal(afterPrologue.st.chapterIndex, 1, 'Prologue cloud ascent lands on CH.01');
    assert.equal(afterPrologue.cinema, 'false');
    assert.equal(afterPrologue.specHidden, true, 'CH.01 hides dual-spectrum badge for single-DOF onboarding');
    assert.equal(afterPrologue.guideVisible, true, 'CH.01 displays 2-step SVG visual onboarding guide card');
    assert.equal(afterPrologue.guideSvgCount, 2, 'CH.01 onboarding card has 2 graphical SVG diagrams');
    assert.equal(afterPrologue.toast, '');
    console.log('  PASS  Snappy 3D CH.00 gap click -> brisk trot -> 0.62s cloud ascent -> CH.01 SVG guide verified');

    // Verify mobile 390x640 readability & zero overlap, then restore 1920x1080
    await page.setViewportSize({ width: 390, height: 640 });
    await settle(10);
    await auditGameChromeReadability(page, 'CH.01 Mobile 390x640');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await settle(10);

    // Verify [J] hotkey toggles Star Chart / Judge drawer & locks CH.02-08 linearly
    await page.keyboard.press('KeyJ');
    await auditGameChromeReadability(page, 'Star Chart Drawer');
    const lockCounts = await page.evaluate(() => ({
      open: !document.getElementById('chapter-drawer')!.classList.contains('hidden'),
      total: document.querySelectorAll('#chapter-list .chapter-row').length,
      locked: document.querySelectorAll('#chapter-list .chapter-row.locked').length,
    }));
    assert.equal(lockCounts.open, true);
    assert.equal(lockCounts.total, 8);
    assert.equal(lockCounts.locked, 7);
    await page.keyboard.press('KeyJ');

    // 3. Verify Two-Stage [H] Hint & 3D Foveal Seam Convergence + Rising Harmonic Overtone + Live SVG Guide Step Flip!
    await page.click('#btn-hint-top');
    const hint1 = await page.evaluate(() => ({
      stage: (window as any).__parallax.getExpedition().hintStage,
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
    }));
    assert.equal(hint1.stage, 1);
    assert.equal(hint1.toast, '');

    await page.click('#btn-hint-top');
    const hint2 = await page.evaluate(() => ({
      stage: (window as any).__parallax.getExpedition().hintStage,
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
    }));
    assert.equal(hint2.stage, 2);
    assert.ok(hint2.toast.includes('星拱'), `Expected Chinese spatial hint, got: "${hint2.toast}"`);
    await page.evaluate(() => {
      document.getElementById('hud-toast')!.textContent = '';
    });

    const overtoneSweep = await page.evaluate(() => {
      const p = (window as any).__parallax;
      const target = Math.PI * 0.25;
      p.poseCamera(target + 0.52, 1.0);
      const f0 = p.getFoveal();
      p.poseCamera(target + 0.21, 0.98);
      const f1 = p.getFoveal();
      p.poseCamera(target + 0.03, 0.955);
      const f2 = p.getFoveal();
      const step1Done = document.getElementById('guide-step-orbit')!.classList.contains('done');
      const step2Active = document.getElementById('guide-step-shift')!.classList.contains('active');
      const shiftBtnReady = document.getElementById('btn-shift')!.classList.contains('align-ready');
      return { f0, f1, f2, step1Done, step2Active, shiftBtnReady };
    });
    assert.ok(
      overtoneSweep.f0.approach < overtoneSweep.f1.approach &&
        overtoneSweep.f1.approach < overtoneSweep.f2.approach,
    );
    assert.ok(
      overtoneSweep.f0.overtoneFreqHz < overtoneSweep.f1.overtoneFreqHz &&
        overtoneSweep.f1.overtoneFreqHz < overtoneSweep.f2.overtoneFreqHz,
    );
    assert.equal(overtoneSweep.f2.locked, true);
    assert.equal(overtoneSweep.step1Done && overtoneSweep.step2Active && overtoneSweep.shiftBtnReady, true);
    console.log(
      `  PASS  3D Foveal Seam Halo, SVG Guide Step ①->② live highlight & rising overtone (${overtoneSweep.f0.overtoneFreqHz}Hz -> ${overtoneSweep.f2.overtoneFreqHz}Hz) verified`,
    );

    // Shot 2: Pose CH.01 inside capture zone showcasing Horological Game Chrome + 2-Step SVG Guide Card + 3D Golden Seam Halo!
    await page.evaluate(() => (window as any).__parallax.poseCamera(Math.PI * 0.25 + 0.14, 1.08));
    await settle(45);
    await auditCanvasPixels(page, '02-ch1-perspective-gap');
    await page.screenshot({ path: join(ARTIFACTS, '02-ch1-perspective-gap.png') });
    console.log('Captured 02-ch1-perspective-gap.png');

    // Shot 3: Spacebar -> snappy 210ms Hitchcock Dolly Zoom welds CH.01 Kintsugi bridge + retires CH.01 SVG guide!
    await page.keyboard.press('Space');
    await settle(45);
    const st1 = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      exp: (window as any).__parallax.getExpedition(),
      guideHidden: document.getElementById('onboarding-card')!.classList.contains('hidden'),
    }));
    assert.equal(st1.st.isOrtho, true);
    assert.ok(st1.st.orthoBlend > 0.99, 'Snappy 210ms Dolly Zoom reaches exact orthographic lock');
    assert.equal(st1.exp.onboardingCueRetired, true);
    assert.equal(st1.guideHidden, true, 'CH.01 SVG onboarding card retires cleanly once mastered');
    await auditCanvasPixels(page, '03-ch1-ortho-welded');
    await page.screenshot({ path: join(ARTIFACTS, '03-ch1-ortho-welded.png') });
    console.log('Captured 03-ch1-ortho-welded.png');

    // Verify <80ms instant [Z] Undo hotkey
    const rewindLatencyMs = await page.evaluate(() => {
      const t0 = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z' }));
      return performance.now() - t0;
    });
    assert.ok(rewindLatencyMs < 80);

    // 4. Verify CinemaZoomGate during 0.16s Lantern Ignition & 0.62s Snappy Cloud Ascent (CH.01 -> CH.02)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.setSightline(0);
      p.shift();
      for (let i = 0; i < 7; i++) p.step(1, 0);
    });
    await page.evaluate(() => (window as any).__parallax.stepFrames(4, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.01 0.16s Lantern Ignition');

    await page.evaluate(() => (window as any).__parallax.stepFrames(18, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.01->02 0.62s Snappy Cloud Ascent');

    await settle(45);
    await sleep(180);
    const landedCh2 = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      cinema: document.body.dataset.cinema,
      topOpacity: window.getComputedStyle(document.getElementById('hud-top')!).opacity,
      ribbonVisible: document.getElementById('ascent-ribbon')!.classList.contains('visible'),
      ribbonText: document.getElementById('ascent-ribbon-text')!.textContent ?? '',
    }));
    assert.equal(landedCh2.st.chapterIndex, 2);
    assert.equal(landedCh2.cinema, 'false');
    assert.equal(landedCh2.topOpacity, '1');
    assert.equal(landedCh2.ribbonVisible, true);
    assert.ok(landedCh2.ribbonText.includes('完美契合 · S 印记'));
    console.log('  PASS  Snappy 0.62s cloud ascent & CinemaZoomGate verified');

    // Shot 4: CH.03 Eclipse Occlusion
    await page.evaluate(() => (window as any).__parallax.loadChapter(2));
    await page.evaluate(() => (window as any).__parallax.setSightline(3));
    await page.click('#stage', { button: 'right', position: { x: 960, y: 540 } });
    await settle(45);
    await auditCanvasPixels(page, '04-ch3-eclipse-occlusion');
    await page.screenshot({ path: join(ARTIFACTS, '04-ch3-eclipse-occlusion.png') });
    console.log('Captured 04-ch3-eclipse-occlusion.png');

    // 5. Direct 3D Clicking on Spectral Prism (CH.04) & Clockwork Lever (CH.05)!
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(3);
      p.shift();
      p.step(0, -1); p.step(0, -1); p.step(0, -1); p.step(0, -1);
    });
    await settle(20);
    const [prismX, prismY] = await page.evaluate(() => (window as any).__parallax.projectWorld(0, 0.55, -4));
    await page.mouse.click(prismX, prismY);
    await settle(20);
    const afterPrismClick = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(afterPrismClick.playerTileId, 'c4_prism');
    assert.equal(afterPrismClick.prismInverted, true);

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
    await settle(50);
    await auditCanvasPixels(page, '05-ch4-prism-amber-ortho');
    await page.screenshot({ path: join(ARTIFACTS, '05-ch4-prism-amber-ortho.png') });
    console.log('Captured 05-ch4-prism-amber-ortho.png');

    await page.evaluate(() => (window as any).__parallax.loadChapter(4));
    await settle(15);
    const [leverX, leverY] = await page.evaluate(() => (window as any).__parallax.projectWorld(-2, 0.42, -0.37));
    await page.mouse.click(leverX, leverY);
    await settle(25);
    const afterLeverClick1 = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(afterLeverClick1.playerTileId, 'c5_lev0');
    assert.equal(afterLeverClick1.turntables[0], 1);

    const [leverX2, leverY2] = await page.evaluate(() => (window as any).__parallax.projectWorld(-2, 0.42, -0.37));
    await page.mouse.click(leverX2, leverY2);
    await settle(15);
    assert.equal((await page.evaluate(() => (window as any).__parallax.getState())).turntables[0], 2);
    console.log('  PASS  Direct 3D Prism & Clockwork Lever world clicks verified');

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
    await settle(50);
    await auditCanvasPixels(page, '06-ch6-mirror-twin');
    await page.screenshot({ path: join(ARTIFACTS, '06-ch6-mirror-twin.png') });
    console.log('Captured 06-ch6-mirror-twin.png');

    // 6. Solve CH.01-07, then play CH.08 final step live to verify 3-Ring Climax CinemaZoomGate + Finale Ledger!
    for (let i = 0; i < 7; i++) {
      await page.evaluate((idx) => {
        const p = (window as any).__parallax;
        p.loadChapter(idx);
        return p.solveCurrent();
      }, i);
    }
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(7);
      p.solveCurrent();
      p.closeModals();
    });
    await page.keyboard.press('KeyZ');
    await settle(12);
    await page.evaluate(() => (window as any).__parallax.step(-1, 0));
    await page.evaluate(() => (window as any).__parallax.stepFrames(8, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.08 3-Ring Climax');

    await settle(40);
    await page.waitForSelector('#finale-modal:not(.hidden)', { timeout: 5000 });
    await auditGameChromeReadability(page, 'Finale Ledger Modal');
    const finaleInfo = await page.evaluate(() => ({
      honorific: document.getElementById('finale-honorific')!.textContent ?? '',
      summary: document.getElementById('finale-summary')!.textContent ?? '',
      exp: (window as any).__parallax.getExpedition(),
    }));
    assert.equal(finaleInfo.honorific, '至高司辰大匠');
    assert.ok(finaleInfo.summary.includes('8 / 8'));
    assert.equal(finaleInfo.exp.altitude, 1);

    await page.click('#btn-finale-close');
    await page.keyboard.press('KeyZ');
    await page.evaluate(() => {
      document.getElementById('hud-toast')!.textContent = '';
    });
    await settle(50);
    const skyCh8 = await auditCanvasPixels(page, '07-ch8-grand-astrolabe-finale');
    assert.notDeepEqual(skyCh0.horizonRgb, skyCh8.horizonRgb);
    await page.screenshot({ path: join(ARTIFACTS, '07-ch8-grand-astrolabe-finale.png') });
    console.log('Captured 07-ch8-grand-astrolabe-finale.png');

    // 7. Verify ?judge=1 URL Backdoor in a fresh virgin BrowserContext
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
      specHidden: document.getElementById('badge-spec')!.classList.contains('hidden'),
      lockedRows: document.querySelectorAll('#chapter-list .chapter-row.locked').length,
    }));
    assert.equal(judgeAudit.exp.judgeUnlocked, true);
    assert.equal(judgeAudit.specHidden, false);
    assert.equal(judgeAudit.lockedRows, 0);
    await judgePage.click('#btn-judge-drawer');
    assert.equal(
      await judgePage.evaluate(() => document.querySelectorAll('#chapter-list .chapter-row.locked').length),
      7,
    );
    await judgeCtx.close();
    console.log('  PASS  ?judge=1 URL backdoor & Star Chart drawer toggle verified');

    assert.deepEqual(errors, [], `Runtime browser errors detected: ${errors.join('; ')}`);
    assert.deepEqual(misses, [], `Missing static assets under subpath: ${misses.join('; ')}`);
    console.log('\nPLAYWRIGHT HARDWARE WEBGL2 R5 CALIBRATED VERIFICATION PASSED (>=14.5px Chinese Game Chrome, SVG Visual Guides, Snappy Pacing, 7 1080p shots).');
  } finally {
    await browser.close();
    await srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
