import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);
      if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath);
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error(`dist directory not found: ${DIST_DIR}`);
  }
  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto(`${url}/?debug=1`, { waitUntil: 'domcontentloaded' });
    await page.locator('#welcome[data-boot-state="ready"]').waitFor({ timeout: 60_000 });
    await page.locator('#start-button').click();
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

    const start = Date.now();
    let zeroStreak = 0;
    let settledAtMs = null;
    const timeline = [];

    while (Date.now() - start < 120_000) {
      const state = await page.evaluate(() => {
        const w = window.__blockChangshaDebug || window.__worldDebug || null;
        if (!w) return { ready: false };
        const st = w.getStats?.() || w.getState?.() || {};
        const inflight = st.inflight ?? st.pendingChunks ?? 0;
        const loaded = st.loadedChunks ?? st.readyChunks ?? 0;
        return { ready: true, inflight, loaded, chunkFrameMs: st.chunkFrameMs ?? 0 };
      });
      if (state.ready) {
        timeline.push({ t: Date.now() - start, inflight: state.inflight, loaded: state.loaded });
        if (state.loaded >= 9 && state.inflight === 0) {
          zeroStreak++;
          if (zeroStreak >= 3) {
            settledAtMs = Date.now() - start;
            break;
          }
        } else {
          zeroStreak = 0;
        }
      }
      await page.waitForTimeout(250);
    }

    // Measure 30s standing chunk frame time
    const samples = [];
    const standStart = Date.now();
    while (Date.now() - standStart < 30_000) {
      const ms = await page.evaluate(() => {
        const w = window.__blockChangshaDebug || window.__worldDebug || null;
        const st = w?.getStats?.() || w?.getState?.() || {};
        return Number(st.chunkFrameMs ?? 0);
      });
      samples.push(ms);
      await page.waitForTimeout(250);
    }

    const p95 = percentile(samples, 95);
    const max = samples.length ? Math.max(...samples) : 0;
    console.log(JSON.stringify({ settledAtMs, timelineSamples: timeline.length, p95, max, samples: samples.length }, null, 2));

    if (settledAtMs === null || settledAtMs > 30_000) {
      process.exitCode = 1;
    }
    if (p95 > 8 || max >= 50) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
