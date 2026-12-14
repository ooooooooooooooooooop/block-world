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
const slowFiles = new Set([
  'canopy-foliage', 'chunk-build-speedup', 'fog-history-culling',
  'global-appeal-step1', 'global-appeal-step2', 'global-appeal-step3', 'global-appeal-step4',
  'place-interactions', 'procedural-public-furniture-integration', 'quality-tiers',
  'scenic-static-batching', 'story-gameplay-integration', 'visual-polish-stage11',
  'wood-pass-batching', 'world-foundation-step2', 'world-foundation-step3',
  'world-foundation-step4', 'world-foundation-step5', 'wuyi-relief-instancing',
  'xiangjiang-night-walk',
].map(name => 'tests/' + name + '.test.mjs'));
const isSlow = file => file.startsWith('tests/itineraries-') || slowFiles.has(file);
// Real route workers exceeded 3 GiB each. Budget 4 GiB per slot and
// keep at least another slot's worth of memory for the host.
const memorySlots = Math.floor(freemem() / (4 * 1024 ** 3)) - 1;
const concurrency = Math.max(1, Math.min(availableParallelism() - 1, memorySlots, 23));

if (['all', 'fast', 'slow'].includes(mode)) {
  const selected = mode === 'all' ? ['tests/*.test.mjs'] : files.filter(file => isSlow(file) === (mode === 'slow'));
  if (!selected.length) throw new Error('Empty test tier: ' + mode);
  console.log(`Test tier ${mode}, concurrency ${concurrency}`);
  const args = ['--test', `--test-concurrency=${concurrency}`, ...selected, ...process.argv.slice(3)];
  const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} else if (mode === 'timing') {
  if (!files.length) throw new Error('No test files found');
  const run = promisify(execFile);
  const queue = files.values();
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
