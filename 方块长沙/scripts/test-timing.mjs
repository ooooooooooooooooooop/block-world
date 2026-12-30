import { execFile, spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { promisify } from 'node:util';

const mode = process.argv[2];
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
// Budget 1.5 GiB per worker slot (after removing multi-GiB itinerary hogs)
// while keeping host headroom.
const memorySlots = Math.floor(freemem() / (1.5 * 1024 ** 3)) - 1;
const concurrency = Math.max(1, Math.min(availableParallelism() - 1, memorySlots, 16));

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
  throw new Error('Expected all, fast, slow or timing');
}
