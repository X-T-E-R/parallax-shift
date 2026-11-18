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

async function assertHudIntegrity(page: Page, label: string) {
  const check = await page.evaluate(() => {
    const hasEmoji = /\p{Extended_Pictographic}/u.test(document.body.innerText);
    const selectors = ['#title-overlay', '.hud-chapter', '.hud-telemetry', '#ascent-ribbon', '.astrolabe-bar'];
    const boxes: { sel: string; r: DOMRect }[] = [];
    for (const sel of selectors) {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (!el) continue;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) boxes.push({ sel, r });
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
    return { hasEmoji, overlaps };
  });
  assert.equal(check.hasEmoji, false, `[${label}] Zero Emoji policy violated in live DOM!`);
  assert.deepEqual(check.overlaps, [], `[${label}] HUD bounding-box overlap detected: ${check.overlaps.join(', ')}`);
}

async function auditCanvasPixels(page: Page, label: string) {
  await assertHudIntegrity(page, label);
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
    `  [Pixel Audit · ${label}] skyLum=${stats.avgSkyLum} (${stats.skySamples.join(',')}) | horRGB=(${stats.horizonRgb.join(',')}) | whiteRatio=${stats.whiteRatio} | stoneAvgMax=${stats.stoneMeanMax}`,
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
  return stats;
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

    // 1. R4 Cold Open Audit & Shot 1: Act 0 Playable Title (CHAPTER_0 severed span + single breathing prompt)
    const coldAudit = await page.evaluate(() => {
      const exp = (window as any).__parallax.getExpedition();
      const st = (window as any).__parallax.getState();
      return {
        flowState: exp.flowState,
        chapterIndex: st.chapterIndex,
        hasClearModalDom: Boolean(document.getElementById('clear-modal')),
        hasOldWall: Boolean(document.querySelector('.title-controls-note')),
        promptText: (document.getElementById('btn-title-flatten')?.textContent ?? '').trim(),
        shiftSubKeys: (document.querySelector('.shift-sub-keys')?.textContent ?? '').trim(),
        hudTopHidden: document.getElementById('hud-top')!.classList.contains('hidden'),
        hudBotHidden: document.getElementById('hud-bottom')!.classList.contains('hidden'),
      };
    });
    assert.equal(coldAudit.flowState, 'playable_title', 'Cold boot must enter playable_title');
    assert.equal(coldAudit.chapterIndex, 0, 'Cold boot must mount CHAPTER_0 diorama');
    assert.equal(coldAudit.hasClearModalDom, false, '#clear-modal must be completely removed in R4');
    assert.equal(coldAudit.hasOldWall, false, '3-line instruction wall must be removed from title');
    assert.ok(
      coldAudit.promptText.includes('Press [SPACE] or Right-Click to Flatten Depth'),
      `Unexpected title prompt: ${coldAudit.promptText}`,
    );
    assert.ok(!/\/\s*SHIFT\b/.test(coldAudit.shiftSubKeys), 'UI must not advertise bare SHIFT key');
    assert.equal(coldAudit.hudTopHidden && coldAudit.hudBotHidden, true, 'Gameplay HUD must stay hidden during Act 0');

    await settle(65);
    const skyCh0 = await auditCanvasPixels(page, '01-title-diorama');
    await page.screenshot({ path: join(ARTIFACTS, '01-title-diorama.png') });
    console.log('Captured 01-title-diorama.png (CHAPTER_0 playable title diorama)');

    // 2. One-Press Spacebar on CHAPTER_0 -> Flatten -> Courier Auto-Trot -> Seamless 1.1s Cloud Ascent into CH.01!
    await page.keyboard.press('Space');
    await settle(210);
    const afterPrologue = await page.evaluate(() => ({
      exp: (window as any).__parallax.getExpedition(),
      st: (window as any).__parallax.getState(),
      titleHidden: document.getElementById('title-overlay')!.classList.contains('hidden'),
      specHidden: document.getElementById('badge-spec')!.classList.contains('hidden'),
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
    }));
    assert.equal(afterPrologue.exp.flowState, 'exploring', 'Prologue must land cleanly in exploring state');
    assert.equal(afterPrologue.st.chapterIndex, 1, 'Prologue cloud ascent must land on CH.01');
    assert.equal(afterPrologue.titleHidden, true, 'Title overlay must dissolve and hide after prologue');
    assert.equal(afterPrologue.specHidden, true, 'CH.01 must hide dual-spectrum badge for single-DOF onboarding');
    assert.equal(afterPrologue.toast, '', 'No auto-spoiler toast on CH.01 landing');
    console.log('  PASS  CHAPTER_0 single-press flatten -> auto-trot -> seamless cloud ascent into CH.01 verified');

    // Verify Ctrl+Shift ignored & Chapter Archive locks CH.02-08 linearly
    await page.keyboard.down('Control');
    await page.keyboard.press('Shift');
    await page.keyboard.up('Control');
    assert.equal((await page.locator('#hud-toast').textContent())?.trim() ?? '', '', 'Ctrl+Shift must not trigger Shift');

    await page.click('#btn-drawer');
    const lockCounts = await page.evaluate(() => ({
      total: document.querySelectorAll('#chapter-list .chapter-row').length,
      locked: document.querySelectorAll('#chapter-list .chapter-row.locked').length,
    }));
    assert.equal(lockCounts.total, 8);
    assert.equal(lockCounts.locked, 7, 'CH.02-08 must be linearly locked initially');
    await page.keyboard.press('Space');
    assert.equal((await page.evaluate(() => (window as any).__parallax.getState())).isOrtho, false, 'Drawer blocks Space');
    await page.keyboard.press('Escape');

    // 3. Verify Two-Stage Non-Spoiler [H] HINT (1st press = 3D meridian glow only, 2nd press = spatial clue)
    await page.click('#btn-hint');
    const hint1 = await page.evaluate(() => ({
      stage: (window as any).__parallax.getExpedition().hintStage,
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
      btnText: document.getElementById('btn-hint')!.textContent,
    }));
    assert.equal(hint1.stage, 1, 'First H press must enter hintStage 1');
    assert.equal(hint1.toast, '', 'First H press must NOT reveal text spoilers in toast');
    assert.ok((hint1.btnText ?? '').includes('2/2'), 'Hint button must indicate Stage 2 availability');

    await page.click('#btn-hint');
    const hint2 = await page.evaluate(() => ({
      stage: (window as any).__parallax.getExpedition().hintStage,
      toast: (document.getElementById('hud-toast')!.textContent ?? '').trim(),
    }));
    assert.equal(hint2.stage, 2, 'Second H press must enter hintStage 2');
    assert.ok(hint2.toast.includes('meridian arch'), `Expected spatial imagery hint, got: "${hint2.toast}"`);
    await page.evaluate(() => {
      document.getElementById('hud-toast')!.textContent = '';
    });
    console.log('  PASS  Two-stage [H] HINT (Stage 1 3D meridian ring -> Stage 2 spatial clue) verified');

    // Shot 2: Pose CH.01 off-axis perspective chasm inside <=15 deg magnetic preview zone (with Stage-1/ghost preview!)
    await page.evaluate(() => (window as any).__parallax.poseCamera(Math.PI * 0.25 + 0.19, 1.15));
    await settle(75);
    await auditCanvasPixels(page, '02-ch1-perspective-gap');
    await page.screenshot({ path: join(ARTIFACTS, '02-ch1-perspective-gap.png') });
    console.log('Captured 02-ch1-perspective-gap.png');

    // Shot 3: Spacebar -> Hitchcock Dolly Zoom welds CH.01 Kintsugi bridge (also resets hintStage to 0!)
    await page.keyboard.press('Space');
    await settle(85);
    const st1 = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(st1.isOrtho, true, 'Spacebar must enter Orthographic SHIFT');
    assert.ok(st1.orthoBlend > 0.99, 'Projection matrix must reach exact orthographic lock');
    await auditCanvasPixels(page, '03-ch1-ortho-welded');
    await page.screenshot({ path: join(ARTIFACTS, '03-ch1-ortho-welded.png') });
    console.log('Captured 03-ch1-ortho-welded.png');

    // Verify immediate Reset [R] within 0.24s of goal cancels pending ascent cleanly
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      for (let i = 0; i < 7; i++) p.step(1, 0);
    });
    await page.keyboard.press('KeyR');
    await settle(40);
    const afterCancelReset = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      exp: (window as any).__parallax.getExpedition(),
    }));
    assert.equal(afterCancelReset.st.chapterIndex, 1, 'Immediate Reset on goal must stay on CH.01');
    assert.equal(afterCancelReset.exp.maxUnlockedChapter, 1, 'Cancelled goal must not prematurely unlock CH.02');

    // 4. Verify Seamless CH.01 -> CH.02 Cloud-Piercing Ascent + Gilded Ribbon (Zero #clear-modal!)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.setSightline(0);
      p.shift();
      for (let i = 0; i < 7; i++) p.step(1, 0);
    });
    await settle(22);
    const midAscent = await page.evaluate(() => ({
      exp: (window as any).__parallax.getExpedition(),
      ribbonVisible: document.getElementById('ascent-ribbon')!.classList.contains('visible'),
      ribbonText: document.getElementById('ascent-ribbon-text')!.textContent ?? '',
    }));
    assert.equal(midAscent.exp.flowState, 'tower_ascending', 'Stepping on CH.01 goal must launch tower_ascending');
    assert.equal(midAscent.ribbonVisible, true, 'Gilded ascent ribbon must slide in during cloud ascent');
    assert.ok(midAscent.ribbonText.includes('CH.01 HARMONIZED · S SEAL'), `Unexpected ribbon: ${midAscent.ribbonText}`);

    await settle(80);
    const landedCh2 = await page.evaluate(() => ({
      st: (window as any).__parallax.getState(),
      exp: (window as any).__parallax.getExpedition(),
    }));
    assert.equal(landedCh2.st.chapterIndex, 2, '1.1s cloud ascent must seamlessly land on CH.02');
    assert.equal(landedCh2.exp.flowState, 'exploring');
    assert.equal(landedCh2.exp.maxUnlockedChapter, 2);
    assert.ok(landedCh2.exp.altitude > 0.13, `Expected elevated uAltitude on CH.02, got ${landedCh2.exp.altitude}`);
    console.log('  PASS  CH.01 -> CH.02 1.1s modal-free cloud ascent & gilded ribbon verified');

    // Shot 4: CH.03 Eclipse Occlusion (spectrum badge still hidden on CH.03!)
    await page.evaluate(() => (window as any).__parallax.loadChapter(2));
    assert.equal(
      await page.evaluate(() => document.getElementById('badge-spec')!.classList.contains('hidden')),
      true,
      'CH.03 must still hide dual-spectrum badge',
    );
    await page.evaluate(() => (window as any).__parallax.setSightline(3));
    await page.click('#stage', { button: 'right', position: { x: 960, y: 540 } });
    await settle(85);
    await auditCanvasPixels(page, '04-ch3-eclipse-occlusion');
    await page.screenshot({ path: join(ARTIFACTS, '04-ch3-eclipse-occlusion.png') });
    console.log('Captured 04-ch3-eclipse-occlusion.png');

    // Shot 5: CH.04 Spectral Prism (spectrum badge awakens! Deep-sea teal-gold mid-altitude sky!)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(3);
      p.shift();
      p.step(0, -1); p.step(0, -1); p.step(0, -1); p.step(0, -1); p.step(0, -1);
      p.interact();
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
      amberBtn: document.getElementById('btn-shift')!.classList.contains('ortho-amber'),
      altitude: (window as any).__parallax.getExpedition().altitude,
    }));
    assert.equal(ch4Check.specHidden, false, 'CH.04 must reveal dual-spectrum phase badge');
    assert.equal(ch4Check.amberBtn, true, 'Amber-Ortho must style #btn-shift with .ortho-amber');
    assert.ok(Math.abs(ch4Check.altitude - 3 / 7) < 0.02, `Expected CH.04 altitude ~0.429, got ${ch4Check.altitude}`);
    await auditCanvasPixels(page, '05-ch4-prism-amber-ortho');
    await page.screenshot({ path: join(ARTIFACTS, '05-ch4-prism-amber-ortho.png') });
    console.log('Captured 05-ch4-prism-amber-ortho.png');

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
    await auditCanvasPixels(page, '06-ch6-mirror-twin');
    await page.screenshot({ path: join(ARTIFACTS, '06-ch6-mirror-twin.png') });
    console.log('Captured 06-ch6-mirror-twin.png');

    // 5. Solve all 8 chapters, verify CH.08 3-Ring Grand Armillary lock & altitude=1.0 gilded zenith, plus Ledger!
    for (let i = 0; i < 8; i++) {
      await page.evaluate((idx) => {
        const p = (window as any).__parallax;
        p.loadChapter(idx);
        return p.solveCurrent();
      }, i);
    }
    await settle(45);
    await page.waitForSelector('#finale-modal:not(.hidden)', { timeout: 5000 });
    const finaleInfo = await page.evaluate(() => ({
      honorific: document.getElementById('finale-honorific')!.textContent ?? '',
      summary: document.getElementById('finale-summary')!.textContent ?? '',
      exp: (window as any).__parallax.getExpedition(),
    }));
    assert.equal(finaleInfo.honorific, 'SOVEREIGN GRAND HOROLOGIST');
    assert.ok(finaleInfo.summary.includes('8 / 8'), `Expected 8/8 S-Seals in finale summary, got: ${finaleInfo.summary}`);
    assert.equal(finaleInfo.exp.altitude, 1, 'CH.08 summit must reach altitude = 1.0');

    // Dismiss Ledger and undo 1 step so Shot 7 showcases all 3 locked concentric armillary rings in gilded sky!
    await page.click('#btn-finale-close');
    await page.keyboard.press('KeyZ');
    await page.evaluate(() => {
      document.getElementById('hud-toast')!.textContent = '';
    });
    await settle(85);
    const ch8Rings = await page.evaluate(() => (window as any).__parallax.getExpedition().armillaryMilestones);
    assert.deepEqual(ch8Rings, [true, true, true], 'All 3 Grand Armillary rings must be locked in Shot 07');
    const skyCh8 = await auditCanvasPixels(page, '07-ch8-grand-astrolabe-finale');
    assert.notDeepEqual(
      skyCh0.horizonRgb,
      skyCh8.horizonRgb,
      'Horizon sky RGB must evolve noticeably from CH.00 dusk to CH.08 gilded zenith!',
    );
    await page.screenshot({ path: join(ARTIFACTS, '07-ch8-grand-astrolabe-finale.png') });
    console.log('Captured 07-ch8-grand-astrolabe-finale.png (3 locked concentric armillary rings + gilded zenith)');

    // 6. Verify ?judge=1 URL Backdoor in a fresh virgin BrowserContext (clean localStorage!)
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

    // Toggle Judge Mode OFF via drawer button -> verify linear campaign lock restores
    await judgePage.click('#btn-judge-drawer');
    const relockedRows = await judgePage.evaluate(
      () => document.querySelectorAll('#chapter-list .chapter-row.locked').length,
    );
    assert.equal(relockedRows, 7, 'Toggling Judge Mode off must restore linear chapter lock');
    await judgeCtx.close();
    console.log('  PASS  ?judge=1 URL backdoor & 1-click Judge Mode toggle verified');

    assert.deepEqual(errors, [], `Runtime browser errors detected: ${errors.join('; ')}`);
    assert.deepEqual(misses, [], `Missing static assets under subpath: ${misses.join('; ')}`);
    console.log('\nPLAYWRIGHT HARDWARE WEBGL2 R4 VERIFICATION PASSED (0 errors, 0 misses, 7 1080p shots).');
  } finally {
    await browser.close();
    await srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
