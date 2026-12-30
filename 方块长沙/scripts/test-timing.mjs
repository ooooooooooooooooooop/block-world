import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { basename, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const files = globSync('*.test.mjs', { cwd: 'tests' })
  .map(name => 'tests/' + name)
  .sort();
// Slow-tier files sorted in LPT (longest processing time first) order based on
// full-suite timing measurements so both local runs and CI shards stay balanced.
const slowFiles = [
  'v093-traffic-poi-route-and-panels', 'r20-verify-patches', 'r20-street-g',
  'repo-guard', 'canopy-foliage', 'v097-venue-portal',
  'account-register-login-flow', 'venue-natural-door-and-camera', 'street-life',
  'scooter-world', 'spawn-world-arrival', 'story-gameplay-integration',
  'light-pool-decals', 'circulation-navigation', 'fishing-world-integration',
  'perf-contract', 'shared-dock-mount', 'circulation', 'jump-buffer',
  'island-bridge-access', 'river-boats', 'art-redlines', 'three-layer-arch',
  'graph-compression', 'account-api', 'architecture-guard', 'r18-probe',
  'city-water', 'building-facade-look', 'probe-policy',
].map(name => 'tests/' + name + '.test.mjs');
// Medium-duration fast-tier files ordered first within fast/all tiers to prevent
// straggler tails without expanding CI's slow-tier critical path.
const mediumFiles = [
  'world-osm-venue-enter', 'arch-bridges', 'mobile-welcome-skyline-load',
  'orange-mid-north', 'r17-h', 'academy-museum', 'account-auth',
  'height-river-fog', 'lan-server', 'transit-fare-camera-wiring',
  'basic-jump-gait', 'scenic-furniture', 'streetscape-details',
  'public-esm-bundle',
].map(name => 'tests/' + name + '.test.mjs');
const slowFileSet = new Set(slowFiles);
const mediumFileSet = new Set(mediumFiles);
const isSlow = file => slowFileSet.has(file);

export function resolveReporterArgs(extraArgs, env = process.env) {
  let compact = env.TEST_COMPACT === '1' || env.TEST_COMPACT === 'true';
  const filteredArgs = [];
  for (const arg of extraArgs) {
    if (arg === '--compact') {
      compact = true;
    } else {
      filteredArgs.push(arg);
    }
  }
  const hasExplicitReporter = filteredArgs.some(
    arg => arg === '--test-reporter' || arg.startsWith('--test-reporter='),
  );
  return {
    compact,
    filteredArgs,
    reporterArgs: compact && !hasExplicitReporter ? ['--test-reporter=dot'] : [],
  };
}

export function formatCompactSummary({ mode, files, exitCode, elapsedMs, signal = null }) {
  const status = exitCode === 0 ? 'PASS' : 'FAIL';
  const seconds = (Math.max(0, elapsedMs) / 1000).toFixed(2);
  const suffix = signal ? ` signal=${signal}` : '';
  return `[compact] ${status} tier=${mode} files=${files} exit=${exitCode}${suffix} elapsed=${seconds}s`;
}

export function computeConcurrency(mode, { cpus = availableParallelism(), freeBytes = freemem(), env = process.env } = {}) {
  const maxCpu = Math.max(1, cpus - 1);
  if (env.TEST_CONCURRENCY !== undefined && env.TEST_CONCURRENCY !== '') {
    const forced = Number.parseInt(String(env.TEST_CONCURRENCY), 10);
    if (Number.isFinite(forced) && forced >= 1) {
      return Math.min(Math.max(1, cpus), forced);
    }
  }
  const lightTier = mode === 'fast' || mode === 'changed';
  // Lightweight unit tests need far less RAM than full world-streaming suites;
  // keeping 1.5 GiB/slot for `all`/`slow`/`timing` avoids OOM while letting
  // `fast`/`changed` scale when Windows retains file cache.
  const bytesPerSlot = (lightTier ? 0.5 : 1.5) * 1024 ** 3;
  const cap = lightTier ? 20 : 16;
  const memorySlots = Math.floor(freeBytes / bytesPerSlot) - 1;
  return Math.max(1, Math.min(maxCpu, memorySlots, cap));
}

const RELATIVE_IMPORT_RE = /(?:^|[\r\n;])\s*(?:import|export)\s+(?:(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\*\s+as\s+[\w$]+|\{[^}]*\}))?)\s+from\s+)?['"](\.[^'"]+)['"]|\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/g;

function normalizeRel(filePath) {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

function resolveLocalImport(fromFile, spec, knownFiles) {
  const joined = posix.normalize(posix.join(posix.dirname(fromFile), spec));
  if (knownFiles.has(joined)) return joined;
  if (knownFiles.has(joined + '.mjs')) return joined + '.mjs';
  if (knownFiles.has(joined + '.js')) return joined + '.js';
  if (knownFiles.has(joined + '/index.mjs')) return joined + '/index.mjs';
  return null;
}

export function selectAffectedTests(changedPaths, { allTests = files, projectRoot = process.cwd() } = {}) {
  const normalizedChanged = changedPaths
    .map(p => normalizeRel(p))
    .map(p => p.startsWith('方块长沙/') ? p.slice('方块长沙/'.length) : p)
    .filter(Boolean);
  if (!normalizedChanged.length) return [];

  const testSet = new Set(allTests);
  const selected = new Set();
  const changedSources = new Set();

  for (const rel of normalizedChanged) {
    if (testSet.has(rel)) {
      selected.add(rel);
      continue;
    }
    changedSources.add(rel);
  }

  if (changedSources.size > 0) {
    const codeFiles = [
      ...globSync('src/**/*.mjs', { cwd: projectRoot }),
      ...globSync('scripts/**/*.mjs', { cwd: projectRoot }),
      ...globSync('server/**/*.mjs', { cwd: projectRoot }),
      ...globSync('tests/**/*.mjs', { cwd: projectRoot }),
    ].map(normalizeRel);
    const knownFiles = new Set(codeFiles);
    const reverseDeps = new Map();

    for (const rel of codeFiles) {
      let text;
      try {
        text = readFileSync(resolve(projectRoot, rel), 'utf8');
      } catch {
        continue;
      }
      if (!text.includes('import') && !text.includes(' from ')) continue;
      RELATIVE_IMPORT_RE.lastIndex = 0;
      let match;
      while ((match = RELATIVE_IMPORT_RE.exec(text)) !== null) {
        const spec = match[1] ?? match[2];
        const target = resolveLocalImport(rel, spec, knownFiles);
        if (!target) continue;
        let callers = reverseDeps.get(target);
        if (!callers) {
          callers = new Set();
          reverseDeps.set(target, callers);
        }
        callers.add(rel);
      }
    }

    // 2-hop BFS from changed modules to reach tests importing via helper/re-export layers.
    let frontier = new Set(changedSources);
    const visited = new Set(changedSources);
    for (let depth = 0; depth < 3 && frontier.size > 0; depth++) {
      const next = new Set();
      for (const node of frontier) {
        const callers = reverseDeps.get(node);
        if (!callers) continue;
        for (const caller of callers) {
          if (testSet.has(caller)) selected.add(caller);
          if (!visited.has(caller)) {
            visited.add(caller);
            next.add(caller);
          }
        }
      }
      frontier = next;
    }

    // Also match tests by stem name (e.g. src/foo-bar.mjs -> tests/foo-bar*.test.mjs).
    for (const rel of changedSources) {
      const stem = basename(rel).replace(/\.(?:m?js|py|json)$/, '');
      if (stem.length < 4) continue;
      for (const t of allTests) {
        const testStem = basename(t, '.test.mjs');
        if (testStem === stem || testStem.startsWith(stem + '-')) {
          selected.add(t);
        }
      }
    }
  }

  return [...selected].sort();
}

function collectGitChangedPaths(baseRef = null) {
  const paths = new Set();
  const git = args => execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const status = git(['status', '--porcelain', '--untracked-files=all', '.']);
    for (const line of status.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const raw = line.slice(3).trim();
      const target = raw.includes(' -> ') ? raw.split(' -> ').at(-1) : raw;
      paths.add(target.replace(/^"|"$/g, ''));
    }
  } catch {
    // Ignore if not inside a git worktree.
  }
  if (baseRef) {
    try {
      const diff = git(['diff', '--name-only', `${baseRef}...HEAD`, '--', '.']);
      for (const line of diff.split(/\r?\n/)) {
        if (line.trim()) paths.add(line.trim());
      }
    } catch {
      // Fall back to direct diff if merge-base is unavailable.
      try {
        const diff = git(['diff', '--name-only', baseRef, '--', '.']);
        for (const line of diff.split(/\r?\n/)) {
          if (line.trim()) paths.add(line.trim());
        }
      } catch {
        // Non-fatal.
      }
    }
  }
  return [...paths];
}

function printHelp() {
  console.log([
    'Usage: node scripts/test-timing.mjs <all|fast|slow|changed|timing> [--compact] [--base=<ref>] [--dry-run] [node --test args...]',
    '',
    'Npm shortcuts (run inside 方块长沙/):',
    '  npm test               Full test suite (all tiers)',
    '  npm run test:agent     Low-token compact full test suite (all --compact)',
    '  npm run test:changed   Run only tests affected by current git changes',
    '  npm run test:fast      Fast + medium test tiers',
    '  npm run test:slow      Slow test tier (LPT ordered)',
    '',
    'Concurrency policy:',
    '  - heavy tiers (all/slow/timing): 1.5 GiB/slot, cap 16',
    '  - light tiers (fast/changed):    0.5 GiB/slot, cap 20',
    '  - override via env TEST_CONCURRENCY=<n> or TEST_COMPACT=1',
  ].join('\n'));
}

function assertNodeModulesReady() {
  if (!existsSync(resolve('node_modules', 'three', 'package.json'))) {
    throw new Error(
      'Missing node_modules (three/package.json not found in 方块长沙/). ' +
      'If this is a fresh worktree, run `npm run worktree:bootstrap` (or `npm ci`) inside 方块长沙/ first.'
    );
  }
}

async function main() {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    printHelp();
    return;
  }
  const mode = rawArgs[0];
  const concurrency = computeConcurrency(mode);
  const { compact, filteredArgs, reporterArgs } = resolveReporterArgs(rawArgs.slice(1));

  if (['all', 'fast', 'slow'].includes(mode)) {
    assertNodeModulesReady();
    const fileSet = new Set(files);
    const existingSlow = slowFiles.filter(f => fileSet.has(f));
    const existingMedium = mediumFiles.filter(f => fileSet.has(f) && !slowFileSet.has(f));
    const remainingFast = files.filter(f => !slowFileSet.has(f) && !mediumFileSet.has(f));
    const selected = mode === 'all'
      ? [...existingSlow, ...existingMedium, ...remainingFast]
      : mode === 'slow'
        ? existingSlow
        : [...existingMedium, ...remainingFast];
    if (!selected.length) throw new Error('Empty test tier: ' + mode);
    console.log(`Test tier ${mode}, concurrency ${concurrency}${compact ? ' (compact)' : ''}`);
    const args = ['--test', `--test-concurrency=${concurrency}`, ...reporterArgs, ...selected, ...filteredArgs];
    const startedAt = performance.now();
    const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
    if (child.error) throw child.error;
    const exitCode = child.status ?? 1;
    if (compact && reporterArgs.length > 0) {
      console.log(formatCompactSummary({
        mode,
        files: selected.length,
        exitCode,
        elapsedMs: performance.now() - startedAt,
        signal: child.signal ?? null,
      }));
    }
    process.exitCode = exitCode;
  } else if (mode === 'changed') {
    let baseRef = null;
    let dryRun = false;
    const passthrough = [];
    for (let i = 0; i < filteredArgs.length; i++) {
      if (filteredArgs[i] === '--base' && i + 1 < filteredArgs.length) { baseRef = filteredArgs[++i]; continue; }
      if (filteredArgs[i].startsWith('--base=')) { baseRef = filteredArgs[i].slice('--base='.length); continue; }
      if (filteredArgs[i] === '--dry-run') { dryRun = true; continue; }
      passthrough.push(filteredArgs[i]);
    }
    const changed = collectGitChangedPaths(baseRef);
    const selected = selectAffectedTests(changed);
    if (!selected.length) {
      console.log(`Test tier changed: 0 affected test files (${changed.length} changed path(s))`);
      return;
    }
    if (dryRun) {
      console.log(`Test tier changed (dry-run), ${selected.length} affected test file(s):`);
      for (const item of selected) console.log(`  ${item}`);
      return;
    }
    assertNodeModulesReady();
    const effectiveConcurrency = Math.min(concurrency, selected.length);
    console.log(`Test tier changed, ${selected.length} file(s), concurrency ${effectiveConcurrency}${compact ? ' (compact)' : ''}`);
    const args = ['--test', `--test-concurrency=${effectiveConcurrency}`, ...reporterArgs, ...selected, ...passthrough];
    const startedAt = performance.now();
    const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
    if (child.error) throw child.error;
    const exitCode = child.status ?? 1;
    if (compact && reporterArgs.length > 0) {
      console.log(formatCompactSummary({
        mode: 'changed',
        files: selected.length,
        exitCode,
        elapsedMs: performance.now() - startedAt,
        signal: child.signal ?? null,
      }));
    }
    process.exitCode = exitCode;
  } else if (mode === 'timing') {
    if (!files.length) throw new Error('No test files found');
    const run = promisify(execFile);
    const fileSet = new Set(files);
    const ordered = [
      ...slowFiles.filter(f => fileSet.has(f)),
      ...mediumFiles.filter(f => fileSet.has(f) && !slowFileSet.has(f)),
      ...files.filter(f => !slowFileSet.has(f) && !mediumFileSet.has(f)),
    ];
    const queue = ordered.values();
    const results = [];
    async function measureFiles() {
      for (const file of queue) {
        const start = performance.now();
        let output;
        let success = true;
        try {
          const child = await run(process.execPath, ['--test', '--test-reporter=spec', file], {
            maxBuffer: 16 * 1024 * 1024,
            env: { ...process.env, FORCE_COLOR: '0' },
          });
          output = child.stdout;
        } catch (error) {
          success = false;
          output = error.stdout ?? '';
          console.error(file, error.message, output, error.stderr ?? '');
        }
        const durationMs = Math.round(performance.now() - start);
        const count = /^ℹ tests (\d+)\r?$/m.exec(output);
        results.push({ file, durationMs, tests: count ? Number(count[1]) : null, success: success && !!count });
      }
    }
    await Promise.all(Array.from({ length: concurrency }, measureFiles));
    results.sort((a, b) => b.durationMs - a.durationMs || a.file.localeCompare(b.file));
    await mkdir('build/reports', { recursive: true });
    await writeFile('build/reports/test-timing.json', JSON.stringify({ concurrency, files: results }, null, 2) + '\n');
    console.log('Top 20 slow test files');
    console.table(results.slice(0, 20));
    if (results.some(row => !row.success)) process.exitCode = 1;
  } else {
    throw new Error('Expected all, fast, slow, changed or timing');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error?.message ?? error);
    process.exit(1);
  });
}
