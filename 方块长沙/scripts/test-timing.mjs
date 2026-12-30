import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { basename, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const files = globSync('*.test.mjs', { cwd: 'tests' })
  .map(name => 'tests/' + name)
  .sort();
// Non-itinerary files taking at least one minute in the WP-04b timing run.
// Keep the partition reproducible on clean clones without a local report.
const slowFiles = [
  'v093-traffic-poi-route-and-panels', 'r20-verify-patches', 'repo-guard',
  'r20-street-g', 'city-water', 'account-api', 'account-email-oauth',
  'account-register-login-flow', 'canopy-foliage',
  'venue-natural-door-and-camera', 'v097-venue-portal', 'street-life',
  'spawn-world-arrival', 'story-gameplay-integration', 'art-redlines',
  'light-pool-decals', 'circulation-navigation', 'graph-compression',
  'r18-probe', 'three-layer-arch', 'circulation', 'perf-contract',
  'fishing-world-integration', 'building-facade-look', 'island-bridge-access',
  'architecture-guard', 'probe-policy', 'river-boats', 'scooter-world',
].map(name => 'tests/' + name + '.test.mjs');
const slowFileSet = new Set(slowFiles);
const isSlow = file => slowFileSet.has(file);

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

async function main() {
  const mode = process.argv[2];
  const concurrency = computeConcurrency(mode);

  if (['all', 'fast', 'slow'].includes(mode)) {
    const fileSet = new Set(files);
    const selected = mode === 'all'
      ? [...slowFiles.filter(f => fileSet.has(f)), ...files.filter(f => !slowFileSet.has(f))]
      : files.filter(file => isSlow(file) === (mode === 'slow'));
    if (!selected.length) throw new Error('Empty test tier: ' + mode);
    console.log(`Test tier ${mode}, concurrency ${concurrency}`);
    const args = ['--test', `--test-concurrency=${concurrency}`, ...selected, ...process.argv.slice(3)];
    const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } else if (mode === 'changed') {
    const extra = process.argv.slice(3);
    let baseRef = null;
    let dryRun = false;
    const passthrough = [];
    for (let i = 0; i < extra.length; i++) {
      if (extra[i] === '--base' && i + 1 < extra.length) { baseRef = extra[++i]; continue; }
      if (extra[i].startsWith('--base=')) { baseRef = extra[i].slice('--base='.length); continue; }
      if (extra[i] === '--dry-run') { dryRun = true; continue; }
      passthrough.push(extra[i]);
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
    const effectiveConcurrency = Math.min(concurrency, selected.length);
    console.log(`Test tier changed, ${selected.length} file(s), concurrency ${effectiveConcurrency}`);
    const args = ['--test', `--test-concurrency=${effectiveConcurrency}`, ...selected, ...passthrough];
    const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } else if (mode === 'timing') {
    if (!files.length) throw new Error('No test files found');
    const run = promisify(execFile);
    const fileSet = new Set(files);
    const ordered = [...slowFiles.filter(f => fileSet.has(f)), ...files.filter(f => !slowFileSet.has(f))];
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
