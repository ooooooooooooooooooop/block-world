import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SUITES = [
  'tests/browser-home-menu.mjs',
  'tests/browser-account-auth.mjs',
  'tests/browser.mjs',
  'tests/browser-i18n.mjs',
  'tests/browser-pwa.mjs',
  'tests/browser-a11y-postcard.mjs',
  'tests/browser-multiplayer.mjs',
  'tests/browser-economy.mjs',
  'tests/browser-fishing.mjs',
  'tests/browser-scooter.mjs',
];

// Longest-Processing-Time-first weights for parallel scheduling so the heaviest
// suite (tests/browser.mjs) launches immediately on worker 1 while shorter
// suites pack into remaining workers.
const SUITE_WEIGHT = new Map([
  ['tests/browser.mjs', 100],
  ['tests/browser-pwa.mjs', 50],
  ['tests/browser-economy.mjs', 45],
  ['tests/browser-multiplayer.mjs', 40],
  ['tests/browser-scooter.mjs', 35],
  ['tests/browser-fishing.mjs', 30],
  ['tests/browser-home-menu.mjs', 25],
  ['tests/browser-a11y-postcard.mjs', 20],
  ['tests/browser-i18n.mjs', 15],
  ['tests/browser-account-auth.mjs', 10],
]);

export function resolveConcurrency(suiteCount, { argv = process.argv, env = process.env, cpus = availableParallelism() } = {}) {
  const maxAllowed = Math.max(1, suiteCount);
  let raw = null;
  let wantsParallel = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--concurrency' && i + 1 < argv.length) {
      raw = argv[i + 1];
      break;
    }
    if (argv[i].startsWith('--concurrency=')) {
      raw = argv[i].slice('--concurrency='.length);
      break;
    }
    if (argv[i] === '--parallel') {
      wantsParallel = true;
    }
  }
  if (raw === null && env.BROWSER_TEST_CONCURRENCY !== undefined && env.BROWSER_TEST_CONCURRENCY !== '') {
    raw = env.BROWSER_TEST_CONCURRENCY;
  }
  if (raw !== null) {
    const parsed = Number.parseInt(String(raw), 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      throw new Error(`Invalid browser test concurrency: ${raw}`);
    }
    return Math.min(maxAllowed, parsed);
  }
  if (wantsParallel && suiteCount > 1) {
    // Cap auto parallel headless Chromium fan-out at 3 to balance speedup vs GPU/CPU contention.
    const autoWorkers = Math.max(2, Math.min(3, Math.floor(cpus / 4) || 2));
    return Math.min(maxAllowed, autoWorkers);
  }
  // Default to sequential so desktop WebGL suites under native GPU never contend for the same GPU.
  return 1;
}

export function orderSuitesForParallel(suites) {
  return [...suites].sort((a, b) => (SUITE_WEIGHT.get(b) ?? 0) - (SUITE_WEIGHT.get(a) ?? 0));
}

export function resolvePlaywrightPath() {
  if (process.env.PLAYWRIGHT_PATH) return process.env.PLAYWRIGHT_PATH;
  const require = createRequire(import.meta.url);
  try {
    return require.resolve('playwright');
  } catch {
    // Fall back to locally cached npx Playwright installations.
  }
  const npxRoots = [
    process.env.USERPROFILE && join(process.env.USERPROFILE, 'AppData', 'Local', 'npm-cache', '_npx'),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'npm-cache', '_npx'),
    join(homedir(), '.npm', '_npx'),
  ].filter(Boolean);

  const candidates = [];
  for (const root of new Set(npxRoots)) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = join(root, entry.name, 'node_modules', 'playwright');
      if (existsSync(join(candidate, 'package.json'))) {
        const mtimeMs = statSync(candidate).mtimeMs;
        candidates.push({ path: candidate, mtimeMs });
      }
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (candidates[0]?.path) return candidates[0].path;

  // Fall back to Playwright bundled inside locally installed Electron / IDE apps
  // (e.g. Antigravity IDE on Windows/macOS/Linux).
  const appRoots = [
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.platform === 'darwin' ? '/Applications' : null,
  ].filter(Boolean);
  const ideAppNames = ['Antigravity IDE', 'Antigravity'];
  const bundledCandidates = [];
  for (const root of new Set(appRoots)) {
    for (const appName of ideAppNames) {
      const candidate = process.platform === 'darwin'
        ? join(root, `${appName}.app`, 'Contents', 'Resources', 'app', 'node_modules', 'playwright')
        : join(root, appName, 'resources', 'app', 'node_modules', 'playwright');
      if (existsSync(join(candidate, 'package.json'))) {
        const mtimeMs = statSync(candidate).mtimeMs;
        bundledCandidates.push({ path: candidate, mtimeMs });
      }
    }
  }
  bundledCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return bundledCandidates[0]?.path || '';
}

export function resolveChromiumPath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cacheRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0'
      ? process.env.PLAYWRIGHT_BROWSERS_PATH
      : null,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
  ].filter(Boolean);

  const binaryRelPaths = [
    join('chrome-win64', 'chrome.exe'),
    join('chrome-win', 'chrome.exe'),
    join('chrome-linux', 'chrome'),
    join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
  ];

  const candidates = [];
  for (const root of new Set(cacheRoots)) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const match = /^chromium-(\d+)$/.exec(entry.name);
      if (!match) continue;
      const revision = Number(match[1]);
      for (const rel of binaryRelPaths) {
        const exe = join(root, entry.name, rel);
        if (existsSync(exe)) {
          candidates.push({ path: exe, revision });
          break;
        }
      }
    }
  }
  candidates.sort((a, b) => b.revision - a.revision);
  return candidates[0]?.path || '';
}

function runSuite(scriptPath, env, { buffered = false } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const start = performance.now();
    const child = spawn(process.execPath, [scriptPath], {
      env,
      stdio: buffered ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      windowsHide: true,
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    if (buffered) {
      child.stdout?.on('data', chunk => stdoutChunks.push(chunk));
      child.stderr?.on('data', chunk => stderrChunks.push(chunk));
    }
    child.on('error', rejectPromise);
    child.on('exit', (code, signal) => {
      const elapsedMs = performance.now() - start;
      const elapsedSec = (elapsedMs / 1000).toFixed(1);
      const stdout = buffered ? Buffer.concat(stdoutChunks).toString('utf8') : '';
      const stderr = buffered ? Buffer.concat(stderrChunks).toString('utf8') : '';
      if (code === 0) {
        resolvePromise({ scriptPath, elapsedMs, elapsedSec, stdout, stderr });
      } else {
        const err = new Error(`${scriptPath} failed (code=${code ?? 'null'}, signal=${signal ?? 'none'}) after ${elapsedSec}s`);
        err.scriptPath = scriptPath;
        err.elapsedSec = elapsedSec;
        err.stdout = stdout;
        err.stderr = stderr;
        rejectPromise(err);
      }
    });
  });
}

function flushBufferedOutput(scriptPath, statusLabel, elapsedSec, stdout, stderr) {
  console.log(`\n=== ${statusLabel} ${scriptPath} (${elapsedSec}s) ===`);
  if (stdout) process.stdout.write(stdout.endsWith('\n') ? stdout : `${stdout}\n`);
  if (stderr) process.stderr.write(stderr.endsWith('\n') ? stderr : `${stderr}\n`);
}

function selectSuites(onlyArg) {
  if (!onlyArg) return SUITES;
  const filters = onlyArg.split(',').map(s => s.trim()).filter(Boolean);
  return SUITES.filter(s => filters.some(
    f => s === f || s === `tests/${f}.mjs` || s === `tests/browser-${f}.mjs`
  ));
}

async function main() {
  if (!existsSync(resolve(process.cwd(), process.env.BROWSER_QA_ROOT || 'dist', 'index.html'))) {
    console.error('dist/index.html is missing. Run "npm run build" before "npm run test:browser".');
    process.exit(1);
  }

  const playwrightPath = resolvePlaywrightPath();
  const chromiumPath = resolveChromiumPath();
  const env = { ...process.env };
  if (!env.BROWSER_QA_ROOT) env.BROWSER_QA_ROOT = 'dist';
  // WP6 hard gate: never allow headed browser windows or focus stealing.
  env.BROWSER_QA_HEADLESS = '1';
  if (playwrightPath) env.PLAYWRIGHT_PATH = playwrightPath;
  if (chromiumPath) env.CHROMIUM_PATH = chromiumPath;
  if (!env.BROWSER_QA_TIMEOUT_MS) env.BROWSER_QA_TIMEOUT_MS = '1200000';
  if (env.BROWSER_QA_NATIVE_GPU === undefined && process.platform === 'win32') {
    env.BROWSER_QA_NATIVE_GPU = '1';
  }

  const onlyIdx = process.argv.indexOf('--only');
  const onlyArg = onlyIdx !== -1 ? process.argv[onlyIdx + 1] : null;
  const selectedSuites = selectSuites(onlyArg);
  if (selectedSuites.length === 0) {
    console.error(`No browser test suite matched --only ${onlyArg}. Available: ${SUITES.join(', ')}`);
    process.exit(1);
  }

  const concurrency = resolveConcurrency(selectedSuites.length);
  const orderedSuites = concurrency > 1 ? orderSuitesForParallel(selectedSuites) : selectedSuites;

  console.log(`[test:browser] PLAYWRIGHT_PATH=${env.PLAYWRIGHT_PATH || '(default resolution)'}`);
  console.log(`[test:browser] CHROMIUM_PATH=${env.CHROMIUM_PATH || '(playwright default)'}`);
  console.log(`[test:browser] suites=${orderedSuites.length} concurrency=${concurrency}`);

  const results = [];
  const totalStart = performance.now();

  if (concurrency === 1) {
    for (const suite of orderedSuites) {
      console.log(`\n=== Running ${suite} ===`);
      const res = await runSuite(suite, env, { buffered: false });
      console.log(`=== PASS ${suite} (${res.elapsedSec}s) ===`);
      results.push(res);
    }
  } else {
    let cursor = 0;
    const failures = [];
    async function worker(workerId) {
      while (failures.length === 0) {
        const index = cursor++;
        if (index >= orderedSuites.length) return;
        const suite = orderedSuites[index];
        console.log(`[test:browser] [w${workerId}] start ${suite}`);
        try {
          const res = await runSuite(suite, env, { buffered: true });
          flushBufferedOutput(suite, `PASS w${workerId}`, res.elapsedSec, res.stdout, res.stderr);
          results.push(res);
        } catch (err) {
          flushBufferedOutput(suite, `FAIL w${workerId}`, err.elapsedSec ?? '?', err.stdout ?? '', err.stderr ?? '');
          failures.push(err);
          // Let already-running workers exit cleanly so their finally blocks close Chromium.
          return;
        }
      }
    }
    await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i + 1)));
    if (failures.length > 0) {
      throw new Error(failures.map(f => f.message).join('; '));
    }
  }

  const totalMs = performance.now() - totalStart;
  const totalSec = (totalMs / 1000).toFixed(1);
  const sumMs = results.reduce((acc, r) => acc + r.elapsedMs, 0);
  const sumSec = (sumMs / 1000).toFixed(1);
  const speedup = totalMs > 0 ? (sumMs / totalMs).toFixed(2) : '1.00';
  console.log(`\n[test:browser] All ${results.length}/${orderedSuites.length} suites passed in ${totalSec}s (sum=${sumSec}s, ${speedup}x)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`\n[test:browser] ${error.message}`);
    process.exit(1);
  });
}
