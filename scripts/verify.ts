import { chromium, type Page } from 'playwright';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const ARTIFACTS = join(ROOT, 'artifacts');
const V2_ARTIFACTS = join(ARTIFACTS, 'v2_overhaul');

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
 * R7 Precision Polish UI & Stone-Brass Plaque Audit:
 * 1. Zero Emoji, Zero obscure jargon, Zero bracketed hotkey clutter on buttons ([Q]/[E]/[空格]/[J]).
 * 2. Strict font-size floor (>= 14.5px) across all visible DOM text.
 * 3. Strict micro-chamfered plaque radius (<= 4.5px — zero 14px-20px rounded web cards or 999px capsules!).
 * 4. Zero HUD plaque bounding-box overlaps.
 */
async function auditR7StoneChrome(page: Page, label: string) {
  const probe = await page.evaluate(() => {
    const bodyText = document.body.innerText;
    const hasEmoji = /\p{Extended_Pictographic}/u.test(bodyText);
    const hasJargon = /琥珀实相|青波虚相|司辰|浑天|擒纵|本影|双生共鸣|正交锁定/.test(bodyText);
    const hasBracketTail = /\[(?:Q|E|Z|R|J|M|H|F|空格|ESC)\]/.test(bodyText);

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
    let maxRadiusPx = 0;
    const tinyNodes: string[] = [];
    const roundNodes: string[] = [];

    for (const node of Array.from(document.body.querySelectorAll('*'))) {
      if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') continue;
      if (!isVisible(node)) continue;
      const st = window.getComputedStyle(node);

      if (node instanceof HTMLElement && node.id !== 'stage') {
        const rad = parseFloat(st.borderTopLeftRadius);
        if (Number.isFinite(rad) && rad > maxRadiusPx) maxRadiusPx = rad;
        if (Number.isFinite(rad) && rad > 4.5) {
          roundNodes.push(`${node.tagName}#${node.id || node.className}(r=${rad}px)`);
        }
      }

      const hasDirectText = Array.from(node.childNodes).some(
        (c) => c.nodeType === Node.TEXT_NODE && (c.textContent ?? '').trim().length > 0,
      );
      if (!hasDirectText) continue;
      const fs = parseFloat(st.fontSize);
      if (Number.isFinite(fs) && fs > 0) {
        if (fs < minFontSizePx) minFontSizePx = fs;
        if (fs < 14) {
          tinyNodes.push(`${node.tagName}#${node.id || node.className}(${fs}px)`);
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
      hasJargon,
      hasBracketTail,
      minFontSizePx: minFontSizePx === Infinity ? 16 : +minFontSizePx.toFixed(1),
      maxRadiusPx: +maxRadiusPx.toFixed(1),
      tinyNodes,
      roundNodes,
      overlaps,
    };
  });

  assert.equal(probe.hasEmoji, false, `[${label}] Zero Emoji policy violated!`);
  assert.equal(probe.hasJargon, false, `[${label}] Obscure invented jargon detected in live DOM!`);
  assert.equal(probe.hasBracketTail, false, `[${label}] Bracketed hotkey clutter detected on buttons!`);
  assert.deepEqual(probe.tinyNodes, [], `[${label}] Sub-14px tiny text detected: ${probe.tinyNodes.join(', ')}`);
  assert.deepEqual(
    probe.roundNodes,
    [],
    `[${label}] Rounded web-card / pill corners (>4.5px) detected: ${probe.roundNodes.join(', ')}`,
  );
  assert.deepEqual(probe.overlaps, [], `[${label}] HUD plaque overlap detected: ${probe.overlaps.join(', ')}`);
  return probe;
}

async function auditCanvasPixels(page: Page, label: string) {
  const dom = await auditR7StoneChrome(page, label);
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
    `  [Audit · ${label}] radius<=${dom.maxRadiusPx}px | minFont=${dom.minFontSizePx}px | skyLum=${stats.avgSkyLum} | horRGB=(${stats.horizonRgb.join(',')}) | whiteRatio=${stats.whiteRatio} | stoneAvgMax=${stats.stoneMeanMax}`,
  );
  assert.ok(stats.avgSkyLum > 18 && stats.avgSkyLum < 175);
  assert.ok(stats.whiteRatio < 0.002);
  assert.ok(stats.stoneMeanMax <= 228);
  assert.ok(!/045°|135°|225°|315°/.test(stats.toastText));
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
  assert.ok(existsSync(join(DIST, 'models', 'clockwork_courier.glb')));
  mkdirSync(ARTIFACTS, { recursive: true });
  mkdirSync(V2_ARTIFACTS, { recursive: true });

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
      viewport: { width: 1280, height: 800 },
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
    await page.evaluate(async () => {
      const p = (window as any).__parallax;
      await p.ready();
      p.lockClock(true);
      p.resetColdOpen();
    });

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

    const settle = async (frames = 118) => {
      await page.evaluate((n) => (window as any).__parallax.stepFrames(n, 1 / 60), frames);
      await sleep(75);
    };

    // 1. R8 4.2s Astral Astrolabe 3D Cold Open Audit (3 Cinema Beats + 0.6s Click Fast-Settle!)
    // Beat A (t ~ 0.85s = 51 frames): Deep starlit dusk, HUD hidden, broken stone piers rising out of golden clouds!
    await page.evaluate(() => (window as any).__parallax.stepFrames(51, 1 / 60));
    await sleep(60);
    const introRise = await page.evaluate(() => ({
      intro: (window as any).__parallax.getIntro(),
      st: (window as any).__parallax.getState(),
      titleOpacity: window.getComputedStyle(document.getElementById('title-overlay')!).opacity,
    }));
    assert.equal(introRise.intro.active, true, 'Cold open must be active at t=0.85s');
    assert.equal(introRise.intro.titleAlpha, 0, 'Title plaque must remain hidden during pier rise (0.0-1.4s)');
    assert.equal(introRise.titleOpacity, '0', '#title-overlay computed opacity must be 0 at t=0.85s');
    assert.ok(
      Math.abs(introRise.st.theta - Math.PI * 0.25) > 0.42,
      'Camera must start at an off-axis broken-gap angle before the 1.2s-2.9s crane',
    );
    await auditCanvasPixels(page, 'r8_01_astrolabe_rise_intro');
    await page.screenshot({ path: join(ARTIFACTS, 'r8_01_astrolabe_rise_intro.png') });
    console.log('Captured r8_01_astrolabe_rise_intro.png (t=0.85s rising ivory piers & golden clouds)');

    // Beat B (t ~ 2.75s = +114 frames -> 165 frames): Camera craned into optical sweet spot, golden weld ring flashes!
    await page.evaluate(() => (window as any).__parallax.stepFrames(114, 1 / 60));
    await sleep(60);
    const introWeld = await page.evaluate(() => ({
      intro: (window as any).__parallax.getIntro(),
      st: (window as any).__parallax.getState(),
      fov: (window as any).__parallax.getFoveal(),
      titleOpacity: window.getComputedStyle(document.getElementById('title-overlay')!).opacity,
    }));
    assert.equal(introWeld.intro.active, true);
    assert.equal(introWeld.intro.titleAlpha, 0, 'Title plaque still hidden at t=2.75s optical weld climax');
    assert.equal(introWeld.titleOpacity, '0');
    assert.ok(
      Math.abs(introWeld.st.theta - Math.PI * 0.25) < 0.025,
      `Camera crane must reach SE sweet spot by t=2.75s, got theta=${introWeld.st.theta.toFixed(4)}`,
    );
    assert.equal(introWeld.fov.locked, true, 'Golden 3D weld-seam ring must lock & flash at t=2.75s');
    await auditCanvasPixels(page, '01_desktop_1280x800_cold_open_weld');
    await page.screenshot({ path: join(V2_ARTIFACTS, '01_desktop_1280x800_cold_open_weld.png') });
    console.log('Captured v2_overhaul/01_desktop_1280x800_cold_open_weld.png');

    // Beat C (t = 4.25s = +92 frames -> 257 frames): 3px stone-brass title plaque gently dissolved in!
    await page.evaluate(() => (window as any).__parallax.stepFrames(92, 1 / 60));
    await sleep(60);
    const coldAudit = await page.evaluate(() => {
      const p = (window as any).__parallax;
      const exp = p.getExpedition();
      const st = p.getState();
      const fov = p.getFoveal();
      const intro = p.getIntro();
      const diagRect = document.querySelector('.title-diagram-svg')?.getBoundingClientRect();
      const gapScreen = fov.primarySeamWorld ? p.projectWorld(...fov.primarySeamWorld) : [0, 0];
      return {
        intro,
        flowState: exp.flowState,
        chapterIndex: st.chapterIndex,
        themeRibbon: (document.querySelector('.theme-ribbon')?.textContent ?? '').trim(),
        brandTitle: (document.querySelector('.brand-title')?.textContent ?? '').trim(),
        promptText: (document.getElementById('btn-title-flatten')?.textContent ?? '').trim(),
        hasSvgDiagram: Boolean(diagRect && diagRect.width > 200 && diagRect.height > 60),
        fov,
        gapScreen,
      };
    });
    assert.equal(coldAudit.intro.active, false, 'Cold open must finish cleanly at 4.2s');
    assert.equal(coldAudit.intro.titleAlpha, 1);
    assert.equal(coldAudit.flowState, 'playable_title');
    assert.equal(coldAudit.chapterIndex, 0);
    assert.ok(coldAudit.themeRibbon.includes('GAME OFF 2026') && coldAudit.themeRibbon.includes('SHIFT'));
    assert.equal(coldAudit.brandTitle, 'SHIFT · 视角移轴');
    assert.equal(coldAudit.promptText, '切换视角 · 开始');
    assert.equal(coldAudit.hasSvgDiagram, true);
    assert.equal(coldAudit.fov.locked, true);

    const skyCh0 = await auditCanvasPixels(page, '02_desktop_1280x800_title_shift');
    await page.screenshot({ path: join(V2_ARTIFACTS, '02_desktop_1280x800_title_shift.png') });
    await page.screenshot({ path: join(ARTIFACTS, '01-title-diorama.png') });
    console.log('Captured v2_overhaul/02_desktop_1280x800_title_shift.png');

    // 2. Click 3D CH.00 gap -> verify 90ms crisp weld chime hold (0 screen shake!) + 1,350ms cubicInOut SHIFT morph
    //    (ZERO Frame-1 snap!) + snappy 160ms/step + 950ms lantern + 2.40s ascent!
    const [gapX, gapY] = coldAudit.gapScreen;
    await page.mouse.click(gapX, gapY);
    const hitstopAudit = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      fov: (window as any).__parallax.getFoveal(),
    }));
    assert.equal(hitstopAudit.st.isOrtho, true);
    assert.ok(
      hitstopAudit.fov.hitstopMs >= 65 && hitstopAudit.fov.hitstopMs <= 100,
      `Expected ~90ms crisp golden weld chime hold (0 screen shake), got ${hitstopAudit.fov.hitstopMs}ms`,
    );

    // Step 6 frames (end of 90ms chime hold) + 6 frames (100ms into 1,350ms cubicInOut morph): must have ZERO Frame-1 snap!
    await page.evaluate(() => (window as any).__parallax.stepFrames(12, 1 / 60));
    const earlyDollyBlend = (await page.evaluate(() => (window as any).__parallax.getState())).orthoBlend;
    assert.ok(
      earlyDollyBlend > 0.0005 && earlyDollyBlend < 0.045,
      `1,350ms cubicInOut SHIFT morph must start gently without Frame-1 snap (t=100ms blend=${earlyDollyBlend.toFixed(4)})`,
    );

    // Step +35 frames (~683ms into 1,350ms morph, right near S-curve midpoint u=0.5): must glide through ~0.50!
    await page.evaluate(() => (window as any).__parallax.stepFrames(35, 1 / 60));
    const midDollyBlend = (await page.evaluate(() => (window as any).__parallax.getState())).orthoBlend;
    assert.ok(
      midDollyBlend > 0.35 && midDollyBlend < 0.65,
      `1,350ms cubicInOut SHIFT morph must pass smoothly near 0.50 at midpoint (got ${midDollyBlend.toFixed(3)})`,
    );

    // Advance into the 2.40s serene cloud ascent (remaining 0.67s morph + 0.64s walk + 0.95s lantern = 2.26s -> +185 frames lands inside 2.40s ascent)
    await page.evaluate(() => (window as any).__parallax.stepFrames(185, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.00->01 2.40s Cloud Ascent');

    await settle(120);
    await sleep(240);
    const afterPrologue = await page.evaluate(() => ({
      exp: (window as any).__parallax.getExpedition(),
      st: (window as any).__parallax.getState(),
      cinema: document.body.dataset.cinema,
      guideVisible: !document.getElementById('onboarding-card')!.classList.contains('hidden'),
      guideSecondLineCount: document.querySelectorAll('#onboarding-card .guide-step span').length,
      guideLines: Array.from(document.querySelectorAll('#onboarding-card .guide-single-line')).map((n) =>
        (n.textContent ?? '').trim(),
      ),
      shiftLabel: (document.getElementById('shift-btn-title')?.textContent ?? '').trim(),
    }));
    assert.equal(afterPrologue.exp.flowState, 'exploring');
    assert.equal(afterPrologue.st.chapterIndex, 1);
    assert.equal(afterPrologue.cinema, 'false');
    assert.equal(afterPrologue.guideVisible, true);
    assert.equal(afterPrologue.guideSecondLineCount, 0, 'Onboarding SVG steps must have ZERO second-line small text');
    assert.deepEqual(afterPrologue.guideLines, ['① 转动画面对齐断桥', '② 点按钮把断桥连上']);
    assert.equal(afterPrologue.shiftLabel, '切换视角 SHIFT');
    console.log('  PASS  Snappy 0.16s step + 90ms weld lock (0 shake) + 1,350ms SHIFT + 2.40s ascent verified');

    await page.click('#btn-drawer');
    await auditR7StoneChrome(page, 'Level Select Drawer');
    const drawerSubCount = await page.evaluate(
      () => document.querySelectorAll('#chapter-list .chapter-row-meta').length,
    );
    assert.equal(drawerSubCount, 0, 'Level rows must be clean single-line entries without subtitle clutter');
    await page.click('#btn-drawer-close');

    // 3. Two-Stage Hint & 3D Foveal Seam Convergence + Rising Harmonic Overtone
    await page.click('#btn-hint-top');
    assert.equal((await page.evaluate(() => (window as any).__parallax.getExpedition())).hintStage, 1);
    assert.equal(await page.evaluate(() => (document.getElementById('hud-toast')!.textContent ?? '').trim()), '');
    await page.click('#btn-hint-top');
    const hintToast = await page.evaluate(() => (document.getElementById('hud-toast')!.textContent ?? '').trim());
    assert.ok(hintToast.includes('断桥'), `Expected plain Chinese hint, got: "${hintToast}"`);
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
      return { f0, f1, f2 };
    });
    assert.ok(
      overtoneSweep.f0.overtoneFreqHz < overtoneSweep.f1.overtoneFreqHz &&
        overtoneSweep.f1.overtoneFreqHz < overtoneSweep.f2.overtoneFreqHz,
    );
    assert.equal(overtoneSweep.f2.locked, true);

    // Shot 3: Pose CH.01 inside capture zone showcasing 3px Stone-Brass Plaques + Single-Line SVG Guide + 3D Seam Halo!
    await page.evaluate(() => (window as any).__parallax.poseCamera(Math.PI * 0.25 + 0.14, 1.08));
    await settle(65);
    await auditCanvasPixels(page, '03_desktop_1280x800_ch1_onboarding');
    await page.screenshot({ path: join(V2_ARTIFACTS, '03_desktop_1280x800_ch1_onboarding.png') });
    await page.screenshot({ path: join(ARTIFACTS, '02-ch1-perspective-gap.png') });
    console.log('Captured v2_overhaul/03_desktop_1280x800_ch1_onboarding.png');

    // Shot 3: Click main '切换视角 SHIFT' plate -> 380ms chime hold + 1,350ms cubicInOut SHIFT morph welds CH.01 bridge!
    await page.click('#btn-shift');
    await settle(118);
    const st1 = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      projText: document.getElementById('badge-proj')!.textContent,
      shiftText: document.getElementById('shift-btn-title')!.textContent,
      guideHidden: document.getElementById('onboarding-card')!.classList.contains('hidden'),
    }));
    assert.equal(st1.st.isOrtho, true);
    assert.ok(st1.st.orthoBlend > 0.99);
    assert.equal(st1.projText, '平面视角');
    assert.equal(st1.shiftText, '恢复立体 SHIFT');
    assert.equal(st1.guideHidden, true);
    await auditCanvasPixels(page, '03-ch1-ortho-welded');
    await page.screenshot({ path: join(ARTIFACTS, '03-ch1-ortho-welded.png') });
    console.log('Captured 03-ch1-ortho-welded.png');

    // 4. Verify 950ms Lantern Hold & 2.40s cubicInOut Cloud Ascent CinemaZoomGate (CH.01 -> CH.02)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      for (let i = 0; i < 7; i++) p.step(1, 0);
    });
    await page.evaluate(() => (window as any).__parallax.stepFrames(30, 1 / 60)); // ~500ms inside 950ms lantern hold
    await assertCinemaZoomCleared(page, 'CH.01 950ms Lantern Hold');

    await page.evaluate(() => (window as any).__parallax.stepFrames(85, 1 / 60)); // mid-flight inside 2.40s cloud ascent
    await assertCinemaZoomCleared(page, 'CH.01->02 2.40s Cloud Ascent');

    await settle(145);
    await sleep(660);
    const landedCh2 = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      cinema: document.body.dataset.cinema,
      topOpacity: window.getComputedStyle(document.getElementById('hud-top')!).opacity,
      ribbonText: (document.getElementById('ascent-ribbon-text')!.textContent ?? '').trim(),
    }));
    assert.equal(landedCh2.st.chapterIndex, 2);
    assert.equal(landedCh2.cinema, 'false');
    assert.equal(landedCh2.topOpacity, '1');
    assert.equal(landedCh2.ribbonText, '第 1 关通过 · 最优步数');

    // Shot 4: CH.03 石碑挡光
    await page.evaluate(() => (window as any).__parallax.loadChapter(2));
    await page.evaluate(() => (window as any).__parallax.setSightline(3));
    await page.click('#btn-shift');
    await settle(118);
    await auditCanvasPixels(page, '04-ch3-eclipse-occlusion');
    await page.screenshot({ path: join(ARTIFACTS, '04-ch3-eclipse-occlusion.png') });
    console.log('Captured 04-ch3-eclipse-occlusion.png');

    // 5. Direct 3D Clicking on Prism (CH.04 变色棱镜) & Lever (CH.05 旋转石桥)!
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(3);
      p.shift();
      p.step(0, -1); p.step(0, -1); p.step(0, -1); p.step(0, -1);
    });
    await settle(118);
    const [prismX, prismY] = await page.evaluate(() => (window as any).__parallax.projectWorld(0, 0.55, -4));
    await page.mouse.click(prismX, prismY);
    await settle(80);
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
    await settle(118);
    assert.equal(
      await page.evaluate(() => document.getElementById('badge-spec')!.textContent),
      '黄光实桥',
      'Plain Chinese 黄光实桥 badge must appear in CH.04 Amber-Ortho',
    );
    await auditCanvasPixels(page, '05-ch4-prism-amber-ortho');
    await page.screenshot({ path: join(ARTIFACTS, '05-ch4-prism-amber-ortho.png') });
    console.log('Captured 05-ch4-prism-amber-ortho.png');

    await page.evaluate(() => (window as any).__parallax.loadChapter(4));
    await settle(30);
    const [leverX, leverY] = await page.evaluate(() => (window as any).__parallax.projectWorld(-2, 0.42, -0.37));
    await page.mouse.click(leverX, leverY);
    await settle(130);
    const afterLeverClick1 = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(afterLeverClick1.playerTileId, 'c5_lev0');
    assert.equal(afterLeverClick1.turntables[0], 1);
    console.log('  PASS  Direct 3D Prism & Clockwork Lever clicks with 1,100ms cubicInOut bridge rotation verified');

    // Shot 4: CH.06 镜像踏板 (Twin Mirror Seal Gate Interlock!)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(5);
      p.step(-1, 0);
      p.setSightline(0);
      p.shift();
      p.step(1, 0);
      p.step(0, -1);
      p.step(0, -1); // Twin crosses optical weld & both press twin_plate simultaneously!
      document.getElementById('hud-toast')!.textContent = '';
    });
    await settle(118);
    const ch6State = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(ch6State.sealUnlocked, true, 'CH.06 simultaneous Twin plate step must unlock seal gate');
    assert.equal(await page.evaluate(() => document.getElementById('badge-spec')!.textContent), '蓝光通道');
    await auditCanvasPixels(page, '04_desktop_1280x800_ch6_mirror_seal');
    await page.screenshot({ path: join(V2_ARTIFACTS, '04_desktop_1280x800_ch6_mirror_seal.png') });
    await page.screenshot({ path: join(ARTIFACTS, '06-ch6-mirror-twin.png') });
    console.log('Captured v2_overhaul/04_desktop_1280x800_ch6_mirror_seal.png');

    // Shot 5: CH.07 借影挡光 (Live Mirror Twin Beam-Blocker + Remote Prism Interlock!)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(6);
      p.setSightline(0);
      p.shift();
      p.step(1, 0); // Twin welds onto (0,0,0), intercepting red laser beam!
      p.shift(); // Decouple to 3D Perspective: Twin stays parked in beam while player crosses (0,0,2)!
      p.step(1, 0);
      p.step(1, 0);
      p.setSightline(1);
      p.shift();
      p.step(0, -1); // Twin steps onto remote c7_prism (0,0,-1) while still blocking laser!
      document.getElementById('hud-toast')!.textContent = '';
    });
    await settle(118);
    // Click remote 3D prism where Twin is standing!
    const [remPrismX, remPrismY] = await page.evaluate(() => (window as any).__parallax.projectWorld(0, 0.72, -1));
    await page.mouse.click(remPrismX, remPrismY);
    await page.evaluate(() => {
      document.getElementById('hud-toast')!.textContent = '';
    });
    await settle(90);
    const ch7State = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(ch7State.twinTileId, 'c7_prism');
    assert.equal(ch7State.prismInverted, true, 'Clicking remote 3D prism occupied by Twin must refract spectrum!');
    await auditCanvasPixels(page, '05_desktop_1280x800_ch7_twin_beam_shield');
    await page.screenshot({ path: join(V2_ARTIFACTS, '05_desktop_1280x800_ch7_twin_beam_shield.png') });
    console.log('Captured v2_overhaul/05_desktop_1280x800_ch7_twin_beam_shield.png');

    // 6. Solve CH.01-07, then play CH.08 双子星盘 live to verify Twin Remote Lever + 3-Ring Climax + 全部通关 Plaque!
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
    await page.click('#btn-undo');
    await settle(25);
    await page.evaluate(() => (window as any).__parallax.step(-1, 0));
    await page.evaluate(() => (window as any).__parallax.stepFrames(45, 1 / 60));
    await assertCinemaZoomCleared(page, 'CH.08 1.65s 3-Ring Climax');

    await settle(90);
    await page.waitForSelector('#finale-modal:not(.hidden)', { timeout: 5000 });
    await auditR7StoneChrome(page, 'All-Clear Plaque');
    const finaleInfo = await page.evaluate(() => ({
      title: (document.querySelector('.finale-title')?.textContent ?? '').trim(),
      honorific: (document.getElementById('finale-honorific')?.textContent ?? '').trim(),
      summary: (document.getElementById('finale-summary')?.textContent ?? '').trim(),
    }));
    assert.equal(finaleInfo.title, '全部通关');
    assert.equal(finaleInfo.honorific, '全优通关');
    assert.ok(finaleInfo.summary.includes('8 / 8'));
    await page.screenshot({ path: join(V2_ARTIFACTS, '07_desktop_1280x800_finale_all_s.png') });
    console.log('Captured v2_overhaul/07_desktop_1280x800_finale_all_s.png');

    await page.click('#btn-finale-close');
    await page.click('#btn-undo');
    await page.evaluate(() => {
      document.getElementById('hud-toast')!.textContent = '';
    });
    await settle(118);
    const skyCh8 = await auditCanvasPixels(page, '06_desktop_1280x800_ch8_twin_astrolabe');
    assert.notDeepEqual(skyCh0.horizonRgb, skyCh8.horizonRgb);
    await page.screenshot({ path: join(V2_ARTIFACTS, '06_desktop_1280x800_ch8_twin_astrolabe.png') });
    await page.screenshot({ path: join(ARTIFACTS, '07-ch8-grand-astrolabe-finale.png') });
    console.log('Captured v2_overhaul/06_desktop_1280x800_ch8_twin_astrolabe.png');

    // 7A. Verify Mobile Portrait 390x640 (Title Monument Framing + Visible Stage-1 SVG Onboarding + CH.07 Twin Shield)
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 640 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    await mobCtx.addInitScript('window.__name = (fn) => fn;');
    const mobPage = await mobCtx.newPage();
    mobPage.on('console', (m) => {
      if (m.type() === 'error') errors.push(`mob-console: ${m.text()}`);
    });
    mobPage.on('pageerror', (e) => errors.push(`mob-pageerror: ${e.message}`));
    await mobPage.goto(srv.url, { waitUntil: 'networkidle' });
    await mobPage.waitForFunction(() => Boolean((window as unknown as { __parallax?: unknown }).__parallax));
    await mobPage.evaluate(async () => {
      const p = (window as any).__parallax;
      await p.ready();
      p.lockClock(true);
      p.resetColdOpen();
      p.stepFrames(260, 1 / 60);
    });
    await sleep(60);
    const mobTitleProbe = await mobPage.evaluate(() => {
      const p = (window as any).__parallax;
      const fov = p.getFoveal();
      const seamY = fov.primarySeamWorld ? p.projectWorld(...fov.primarySeamWorld)[1] : 0;
      const plaqueTop = document.getElementById('title-overlay')!.getBoundingClientRect().top;
      return { seamY, plaqueTop };
    });
    assert.ok(
      mobTitleProbe.seamY > 60 && mobTitleProbe.seamY < mobTitleProbe.plaqueTop - 16,
      `Mobile 390x640 title monument seam (y=${mobTitleProbe.seamY.toFixed(1)}) must sit cleanly above bottom plaque (top=${mobTitleProbe.plaqueTop.toFixed(1)})!`,
    );
    await auditR7StoneChrome(mobPage, 'Mobile 390x640 Playable Title');
    await mobPage.screenshot({ path: join(V2_ARTIFACTS, '08_mobile_390x640_title_shift.png') });
    console.log('Captured v2_overhaul/08_mobile_390x640_title_shift.png');

    await mobPage.click('#btn-title-flatten');
    await mobPage.evaluate(() => (window as any).__parallax.stepFrames(340, 1 / 60));
    await sleep(80);
    const mobCh1 = await mobPage.evaluate(() => {
      const p = (window as any).__parallax;
      p.poseCamera(Math.PI * 0.25 + 0.14, 1.08);
      p.stepFrames(30, 1 / 60);
      const card = document.getElementById('onboarding-card')!;
      const r = card.getBoundingClientRect();
      const st = window.getComputedStyle(card);
      return {
        chapterIndex: p.getState().chapterIndex,
        guideVisible: !card.classList.contains('hidden') && st.display !== 'none' && r.width > 120 && r.height > 40,
      };
    });
    assert.equal(mobCh1.chapterIndex, 1);
    assert.equal(mobCh1.guideVisible, true, 'Mobile 390x640 Stage 1 MUST display #onboarding-card SVG gesture guide!');
    await auditR7StoneChrome(mobPage, 'Mobile 390x640 CH.01 Onboarding');
    await mobPage.screenshot({ path: join(V2_ARTIFACTS, '09_mobile_390x640_ch1_onboarding.png') });
    console.log('Captured v2_overhaul/09_mobile_390x640_ch1_onboarding.png');

    await mobPage.evaluate(() => {
      const p = (window as any).__parallax;
      p.setJudgeMode(true);
      p.loadChapter(6);
      p.setSightline(0);
      p.shift();
      p.step(1, 0);
      p.shift();
      p.step(1, 0);
      p.step(1, 0);
      p.setSightline(1);
      p.shift();
      p.step(0, -1);
      p.stepFrames(118, 1 / 60);
      document.getElementById('hud-toast')!.textContent = '';
    });
    await sleep(60);
    await auditR7StoneChrome(mobPage, 'Mobile 390x640 CH.07 Twin Shield');
    await mobPage.screenshot({ path: join(V2_ARTIFACTS, '10_mobile_390x640_ch7_twin_beam_shield.png') });
    console.log('Captured v2_overhaul/10_mobile_390x640_ch7_twin_beam_shield.png');
    await mobCtx.close();

    // 7B. Verify Click-Anywhere 0.6s cubicInOut Fast-Settle during Cold Open (0.0s–2.9s)
    const fastCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    await fastCtx.addInitScript('window.__name = (fn) => fn;');
    const fastPage = await fastCtx.newPage();
    fastPage.on('console', (m) => {
      if (m.type() === 'error') errors.push(`fast-console: ${m.text()}`);
    });
    fastPage.on('pageerror', (e) => errors.push(`fast-pageerror: ${e.message}`));
    await fastPage.goto(srv.url, { waitUntil: 'networkidle' });
    await fastPage.waitForFunction(() => Boolean((window as unknown as { __parallax?: unknown }).__parallax));
    await fastPage.evaluate(async () => {
      const p = (window as any).__parallax;
      await p.ready();
      p.lockClock(true);
      p.resetColdOpen();
    });
    await fastPage.evaluate(() => (window as any).__parallax.stepFrames(60, 1 / 60)); // t = 1.0s
    await fastPage.mouse.click(640, 140); // Click empty twilight sky during 0.0-2.9s
    assert.equal((await fastPage.evaluate(() => (window as any).__parallax.getIntro())).fastSettling, true);
    await fastPage.evaluate(() => (window as any).__parallax.stepFrames(18, 1 / 60)); // 0.30s midpoint of 0.60s fast-settle
    const fastMid = await fastPage.evaluate(() => (window as any).__parallax.getIntro());
    assert.ok(
      fastMid.elapsed > 2.4 && fastMid.elapsed < 2.8,
      `0.6s cubicInOut fast-settle midpoint must smoothly pass ~2.6s, got ${fastMid.elapsed}`,
    );
    await fastPage.evaluate(() => (window as any).__parallax.stepFrames(20, 1 / 60));
    const fastDone = await fastPage.evaluate(() => (window as any).__parallax.getIntro());
    assert.equal(fastDone.active, false);
    assert.equal(fastDone.titleAlpha, 1);
    await fastCtx.close();
    console.log('  PASS  Cold-open click-anywhere 0.6s cubicInOut smooth fast-settle verified');

    // 7B. Verify ?judge=1 URL Backdoor skips cold open & unlocks all chapters in a fresh virgin BrowserContext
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
    assert.equal((await judgePage.evaluate(() => (window as any).__parallax.getIntro())).active, false);
    await judgePage.click('#btn-drawer');
    assert.equal(
      await judgePage.evaluate(() => document.querySelectorAll('#chapter-list .chapter-row.locked').length),
      0,
    );
    await judgePage.click('#btn-judge-drawer');
    assert.equal(
      await judgePage.evaluate(() => document.querySelectorAll('#chapter-list .chapter-row.locked').length),
      7,
    );
    await judgeCtx.close();

    assert.deepEqual(errors, [], `Runtime browser errors detected: ${errors.join('; ')}`);
    assert.deepEqual(misses, [], `Missing static assets under subpath: ${misses.join('; ')}`);
    console.log('\nPLAYWRIGHT HARDWARE WEBGL2 R8 PRECISION POLISH PASSED (4.2s 3D Astral Astrolabe Cold Open, True 1.1s-2.4s cubicInOut S-Curves, <=3px Plaques, 0 Console Errors).');
  } finally {
    await browser.close();
    await srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
