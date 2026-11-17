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

async function auditCanvasPixels(page: Page, label: string) {
  const stats = await page.evaluate(() => {
    const stage = document.getElementById('stage') as HTMLCanvasElement;
    const c = document.createElement('canvas');
    c.width = stage.width;
    c.height = stage.height;
    const g = c.getContext('2d')!;
    g.drawImage(stage, 0, 0);

    const sampleLum = (nx: number, ny: number) => {
      const d = g.getImageData(Math.floor(nx * c.width), Math.floor(ny * c.height), 1, 1).data;
      return 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2];
    };

    const skySamples = [
      sampleLum(0.5, 0.06),
      sampleLum(0.92, 0.28),
      sampleLum(0.08, 0.88),
      sampleLum(0.92, 0.88),
    ];
    const avgSkyLum = skySamples.reduce((a, b) => a + b, 0) / skySamples.length;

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
      whiteRatio: +(pureWhiteCount / totalPx).toFixed(5),
      stoneMeanMax: stoneCount > 0 ? +(stoneSampleSum / stoneCount).toFixed(1) : 0,
      toastText,
    };
  });

  console.log(
    `  [Pixel Audit · ${label}] skyLum=${stats.avgSkyLum} (${stats.skySamples.join(',')}) | whiteRatio=${stats.whiteRatio} | stoneAvgMax=${stats.stoneMeanMax}`,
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
    `[${label}] Auto-spoiler sightline angle leaked in #hud-toast: "${stats.toastText}"!`,
  );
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
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => errors.push(`reqfail: ${r.url()}`));

    await page.goto(srv.url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean((window as unknown as { __parallax?: unknown }).__parallax));
    await page.evaluate(() => (window as any).__parallax.ready());

    const uiKeyCopy = await page.evaluate(() => {
      const a = document.querySelector('.title-controls-note')?.textContent ?? '';
      const b = document.querySelector('.shift-sub-keys')?.textContent ?? '';
      return `${a} | ${b}`;
    });
    assert.ok(!/\/\s*SHIFT\b/.test(uiKeyCopy), `UI must not advertise bare SHIFT key: "${uiKeyCopy}"`);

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
      await sleep(90);
    };

    // Shot 1: Title screen framing floating Ch.1 arched viaduct & Clockwork Courier in twilight sky
    await settle(65);
    await auditCanvasPixels(page, '01-title-diorama');
    await page.screenshot({ path: join(ARTIFACTS, '01-title-diorama.png') });
    console.log('Captured 01-title-diorama.png');

    // Enter gameplay -> verify NO auto-spoiler toast, verify Ctrl+Shift combo does NOT trigger Sticky Keys toast or Shift,
    // verify Chapter Drawer blocks background Spacebar, and verify HINT [H] works on demand!
    await page.click('#btn-start');
    assert.equal((await page.locator('#hud-toast').textContent())?.trim() ?? '', '', 'No auto-spoiler on start');

    await page.keyboard.down('Control');
    await page.keyboard.press('Shift');
    await page.keyboard.up('Control');
    assert.equal((await page.locator('#hud-toast').textContent())?.trim() ?? '', '', 'Ctrl+Shift must not trigger game Shift');

    await page.click('#btn-drawer');
    await page.keyboard.press('Space');
    const stWhileDrawer = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(stWhileDrawer.isOrtho, false, 'Drawer must block background Spacebar Shift');
    await page.keyboard.press('Escape');

    await page.click('#btn-hint');
    assert.ok(((await page.locator('#hud-toast').textContent()) ?? '').includes('SE · 045°'), 'HINT [H] must show clue');
    await page.evaluate(() => { document.getElementById('hud-toast')!.textContent = ''; });

    // Shot 2: Pose Ch.1 at low-elevation off-axis perspective angle inside <=15 deg magnetic preview zone
    // (theta = 45 deg + 11 deg = 56 deg, phi = 1.15) so the wide vertical/horizontal 3D chasm AND golden ghost bridge shine!
    await page.evaluate(() => (window as any).__parallax.poseCamera(Math.PI * 0.25 + 0.19, 1.15));
    await settle(75);
    await auditCanvasPixels(page, '02-ch1-perspective-gap');
    await page.screenshot({ path: join(ARTIFACTS, '02-ch1-perspective-gap.png') });
    console.log('Captured 02-ch1-perspective-gap.png');

    // Shot 3: Trigger SHIFT via Spacebar -> Hitchcock Dolly Zoom snaps chasm into seamless Orthographic Kintsugi bridge!
    await page.keyboard.press('Space');
    await settle(85);
    const st1 = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(st1.isOrtho, true, 'Spacebar must enter Orthographic SHIFT');
    assert.ok(st1.orthoBlend > 0.99, 'Projection matrix must reach exact orthographic lock');
    await auditCanvasPixels(page, '03-ch1-ortho-welded');
    await page.screenshot({ path: join(ARTIFACTS, '03-ch1-ortho-welded.png') });
    console.log('Captured 03-ch1-ortho-welded.png');

    // Verify 320ms win-timer cancellation on immediate Reset (zero dirty Best: 0 Shifts!)
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.step(1, 0); p.step(1, 0); p.step(1, 0); p.step(1, 0); p.step(1, 0); p.step(1, 0); p.step(1, 0);
    });
    await page.keyboard.press('KeyR');
    await sleep(420);
    const clearModalHidden = await page.evaluate(() => document.getElementById('clear-modal')!.classList.contains('hidden'));
    assert.equal(clearModalHidden, true, 'Reset within 320ms of goal must cancel pending clear modal!');

    // Shot 4: Ch.3 Eclipse Occlusion (tight solar-eclipse gold-vermilion rim behind obelisk + real-tile umbra medallion!)
    await page.evaluate(() => (window as any).__parallax.loadChapter(2));
    await page.evaluate(() => (window as any).__parallax.setSightline(3));
    await page.click('#stage', { button: 'right', position: { x: 960, y: 540 } });
    await settle(85);
    await auditCanvasPixels(page, '04-ch3-eclipse-occlusion');
    await page.screenshot({ path: join(ARTIFACTS, '04-ch3-eclipse-occlusion.png') });
    console.log('Captured 04-ch3-eclipse-occlusion.png');

    // Shot 5: Ch.4 Spectral Prism refracted -> Amber-gold prism crystal + Amber-Ortho button + solid brass bridge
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
    const hasAmberBtn = await page.evaluate(() => document.getElementById('btn-shift')!.classList.contains('ortho-amber'));
    assert.equal(hasAmberBtn, true, 'Amber Orthographic state must style #btn-shift with .ortho-amber');
    await auditCanvasPixels(page, '05-ch4-prism-amber-ortho');
    await page.screenshot({ path: join(ARTIFACTS, '05-ch4-prism-amber-ortho.png') });
    console.log('Captured 05-ch4-prism-amber-ortho.png');

    // Shot 6: Ch.6 Mirror Twin (full goal crown inside viewport + luminous quicksilver-cyan Twin + warm/cyan lanterns!)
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

    // Solve Ch.1 via solveCurrent() and verify Spacebar on #clear-modal advances to Ch.2 cleanly!
    await page.evaluate(() => {
      const p = (window as any).__parallax;
      p.loadChapter(0);
      return p.solveCurrent();
    });
    await page.waitForSelector('#clear-modal:not(.hidden)', { timeout: 3000 });
    await page.keyboard.press('Space');
    const stCh2 = await page.evaluate(() => (window as any).__parallax.getState());
    assert.equal(stCh2.chapterIndex, 2, 'Pressing Space on #clear-modal must advance to next chapter');

    // Solve all 8 chapters to record 8/8 S-Seals, then dismiss modal and pose Ch.8 hero shot!
    for (let i = 0; i < 8; i++) {
      await page.evaluate((idx) => {
        const p = (window as any).__parallax;
        p.loadChapter(idx);
        return p.solveCurrent();
      }, i);
    }
    await settle(45);
    await page.waitForSelector('#finale-modal:not(.hidden)', { timeout: 5000 });
    const finaleText = await page.locator('#finale-summary').textContent();
    assert.ok((finaleText ?? '').includes('8 / 8'), `Expected 8/8 S-Seals in finale summary, got: ${finaleText}`);

    await page.click('#btn-finale-close');
    await page.keyboard.press('KeyZ');
    await settle(85);
    await auditCanvasPixels(page, '07-ch8-grand-astrolabe-finale');
    await page.screenshot({ path: join(ARTIFACTS, '07-ch8-grand-astrolabe-finale.png') });
    console.log('Captured 07-ch8-grand-astrolabe-finale.png');

    assert.deepEqual(errors, [], `Runtime browser errors detected: ${errors.join('; ')}`);
    assert.deepEqual(misses, [], `Missing static assets under subpath: ${misses.join('; ')}`);
    console.log('\nPLAYWRIGHT HARDWARE WEBGL2 VERIFICATION PASSED (0 console errors, 0 asset misses, 7 1080p shots).');
  } finally {
    await browser.close();
    await srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
