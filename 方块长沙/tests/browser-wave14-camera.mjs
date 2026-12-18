import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === '/') relPath = '/index.html';
      const filePath = path.resolve(rootDir, `.${relPath}`);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const name of [process.env.PLAYWRIGHT_PATH, 'playwright', 'playwright-core'].filter(Boolean)) {
    try {
      return require(name);
    } catch {
      // try next
    }
  }
  throw new Error('Playwright is not installed (tried PLAYWRIGHT_PATH, playwright, playwright-core)');
}

function findChromiumExecutable() {
  const candidates = [
    process.env.CHROMIUM_PATH,
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return sorted[idx];
}

async function sampleFrames(page, durationMs, { move = false } = {}) {
  return page.evaluate(async ({ durationMs, move }) => {
    const deltas = [];
    let last = performance.now();
    const start = last;
    if (move) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
    }
    await new Promise((resolve) => {
      function tick(now) {
        const dt = now - last;
        last = now;
        if (dt > 0 && dt < 2000) deltas.push(dt);
        if (move && window.__game?.camera) {
          window.dispatchEvent(new MouseEvent('mousemove', { movementX: 6, movementY: 0, bubbles: true }));
        }
        if (now - start >= durationMs) {
          resolve();
        } else {
          requestAnimationFrame(tick);
        }
      }
      requestAnimationFrame(tick);
    });
    if (move) {
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }));
    }
    return deltas;
  }, { durationMs, move });
}

async function verifyCameraOcclusion(page) {
  return page.evaluate(async () => {
    const game = window.__game;
    if (!game?.world) return { ok: false, reason: 'window.__game.world missing' };
    const checks = [];
    // Require live camera rig occlusion evidence (never pass silently when missing)
    const sceneEv = game.world?.getSceneEvidence?.() ?? game.world?.debug?.getSceneEvidence?.() ?? null;
    const rigEvidence = game.cameraRig?.getEvidence?.() ?? sceneEv?.cameraPose?.rig ?? null;
    const hasValidEvidence =
      rigEvidence !== null &&
      typeof rigEvidence.solvedDistance === 'number' &&
      Number.isFinite(rigEvidence.solvedDistance) &&
      rigEvidence.solvedDistance >= 0;
    checks.push({
      name: 'rig-evidence-present',
      ok: hasValidEvidence,
      reason: hasValidEvidence ? undefined : 'cameraRig.getEvidence() missing or solvedDistance invalid',
      rigEvidence,
    });
    return {
      ok: checks.every((c) => c.ok),
      checks,
    };
  });
}

async function run() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error(`Missing dist/index.html at ${DIST_DIR}. Run npm run build first.`);
  }
  const { chromium } = loadPlaywright();
  const executablePath = findChromiumExecutable();
  const { server, baseUrl } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--enable-webgl', '--ignore-gpu-blocklist', '--no-sandbox'],
  });

  const report = { baseUrl, presets: [], occlusion: null };
  try {
    for (const preset of ['low', 'medium', 'high']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.addInitScript((q) => {
        localStorage.setItem('block-changsha-quality', q);
      }, preset);
      await page.goto(`${baseUrl}/?debug=1`, { waitUntil: 'domcontentloaded' });
      await page.locator('#welcome[data-boot-state="ready"]').waitFor({ timeout: 120_000 });
      await page.locator('#start-button').click();
      // Complete character creator if shown so we genuinely measure in-world Wuyi Square
      const editorVisible = await page.locator('#character-editor').isVisible().catch(() => false);
      if (editorVisible) {
        await page.locator('#character-next').click();
        const nameInput = page.locator('#character-name-field input').first();
        if (await nameInput.isVisible().catch(() => false)) {
          await nameInput.fill('橘洲行人');
        }
        await page.locator('#character-confirm').click();
        await page.waitForFunction(() => Boolean(document.querySelector('#character-editor')?.hidden), undefined, { timeout: 30_000 });
      }
      await page.waitForFunction(() => !window.__game?.world?.getState?.().loading, undefined, { timeout: 120_000 });

      const standDeltas = await sampleFrames(page, 1500, { move: false });
      const moveDeltas = await sampleFrames(page, 2000, { move: true });

      const standP50 = percentile(standDeltas, 50);
      const moveP50 = percentile(moveDeltas, 50);
      const entry = {
        preset,
        standFps: standP50 > 0 ? Number((1000 / standP50).toFixed(1)) : 0,
        standP50Ms: Number(standP50.toFixed(2)),
        moveFps: moveP50 > 0 ? Number((1000 / moveP50).toFixed(1)) : 0,
        moveP50Ms: Number(moveP50.toFixed(2)),
        errors,
      };
      report.presets.push(entry);
      if (preset === 'medium') {
        report.occlusion = await verifyCameraOcclusion(page);
        assert.equal(
          report.occlusion?.ok,
          true,
          `Camera occlusion check failed: ${JSON.stringify(report.occlusion)}`,
        );
      }
      await page.close();
      assert.equal(errors.length, 0, `Page errors on preset ${preset}: ${errors.join('; ')}`);
    }
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
