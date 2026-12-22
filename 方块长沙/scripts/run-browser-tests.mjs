import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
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

function runSuite(scriptPath, env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const start = performance.now();
    const child = spawn(process.execPath, [scriptPath], {
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('error', rejectPromise);
    child.on('exit', (code, signal) => {
      const elapsedSec = ((performance.now() - start) / 1000).toFixed(1);
      if (code === 0) {
        resolvePromise({ scriptPath, elapsedSec });
      } else {
        rejectPromise(new Error(`${scriptPath} failed (code=${code ?? 'null'}, signal=${signal ?? 'none'}) after ${elapsedSec}s`));
      }
    });
  });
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
  const selectedSuites = onlyArg
    ? SUITES.filter((s) => s === onlyArg || s === `tests/${onlyArg}.mjs` || s === `tests/browser-${onlyArg}.mjs`)
    : SUITES;
  if (selectedSuites.length === 0) {
    console.error(`No browser test suite matched --only ${onlyArg}. Available: ${SUITES.join(', ')}`);
    process.exit(1);
  }

  console.log(`[test:browser] PLAYWRIGHT_PATH=${env.PLAYWRIGHT_PATH || '(default resolution)'}`);
  console.log(`[test:browser] CHROMIUM_PATH=${env.CHROMIUM_PATH || '(playwright default)'}`);

  const results = [];
  const totalStart = performance.now();
  for (const suite of selectedSuites) {
    console.log(`\n=== Running ${suite} ===`);
    const res = await runSuite(suite, env);
    console.log(`=== PASS ${suite} (${res.elapsedSec}s) ===`);
    results.push(res);
  }
  const totalSec = ((performance.now() - totalStart) / 1000).toFixed(1);
  console.log(`\n[test:browser] All ${results.length}/${selectedSuites.length} suites passed in ${totalSec}s`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`\n[test:browser] ${error.message}`);
    process.exit(1);
  });
}
