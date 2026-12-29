import { spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { availableParallelism, freemem, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url));
const PROJECT_ROOT = resolve(SCRIPT_DIR, '../../方块长沙');
const TIMING_SCRIPT = resolve(PROJECT_ROOT, 'scripts/test-timing.mjs');

function parseArgs(argv) {
  const opts = { tier: 'slow', shard: '1/1', concurrency: null, dryRun: false };
  const passthrough = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      passthrough.push(...argv.slice(i + 1));
      break;
    } else if (arg.startsWith('--tier=')) {
      opts.tier = arg.slice('--tier='.length);
    } else if (arg.startsWith('--shard=')) {
      opts.shard = arg.slice('--shard='.length);
    } else if (arg.startsWith('--concurrency=')) {
      opts.concurrency = Number.parseInt(arg.slice('--concurrency='.length), 10);
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else {
      passthrough.push(arg);
    }
  }
  return { opts, passthrough };
}

function loadSlowFilesSet() {
  const source = readFileSync(TIMING_SCRIPT, 'utf8');
  const match = source.match(/const\s+slowFiles\s*=\s*new\s+Set\(\s*\[([\s\S]*?)\]\s*\.map/);
  if (!match) {
    throw new Error(`Unable to parse slowFiles definition from ${TIMING_SCRIPT}`);
  }
  const names = [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1]);
  if (names.length === 0) {
    throw new Error(`Parsed empty slowFiles list from ${TIMING_SCRIPT}`);
  }
  return new Set(names.map(name => `tests/${name}.test.mjs`));
}

const { opts, passthrough } = parseArgs(process.argv.slice(2));
if (!['all', 'fast', 'slow'].includes(opts.tier)) {
  throw new Error(`Invalid --tier=${opts.tier}; expected all, fast, or slow`);
}

const shardMatch = /^(\d+)\/(\d+)$/.exec(opts.shard);
if (!shardMatch) {
  throw new Error(`Invalid --shard=${opts.shard}; expected <index>/<total> (1-based)`);
}
const shardIndex = Number.parseInt(shardMatch[1], 10);
const totalShards = Number.parseInt(shardMatch[2], 10);
if (totalShards < 1 || shardIndex < 1 || shardIndex > totalShards) {
  throw new Error(`Out-of-range --shard=${opts.shard}`);
}

const slowFiles = loadSlowFilesSet();
const isSlow = file => file.startsWith('tests/itineraries-') || slowFiles.has(file);

const allFiles = globSync('*.test.mjs', { cwd: resolve(PROJECT_ROOT, 'tests') })
  .map(name => `tests/${name}`)
  .sort();

const tierFiles =
  opts.tier === 'all'
    ? allFiles
    : allFiles.filter(file => isSlow(file) === (opts.tier === 'slow'));

if (tierFiles.length === 0) {
  throw new Error(`Empty test tier: ${opts.tier}`);
}

// Round-robin assignment distributes contiguous heavy families (itineraries-*,
// global-appeal-step*, world-foundation-step*) evenly across shards.
const selected = tierFiles.filter((_, idx) => idx % totalShards === shardIndex - 1);

const cpus = availableParallelism();
const totalGiB = totalmem() / 1024 ** 3;
const freeGiB = freemem() / 1024 ** 3;
const memorySlots = Math.floor(freemem() / (4 * 1024 ** 3)) - 1;
const defaultConcurrency = Math.max(1, Math.min(cpus - 1, memorySlots, 23));
const concurrency =
  Number.isSafeInteger(opts.concurrency) && opts.concurrency >= 1
    ? opts.concurrency
    : defaultConcurrency;

console.log(
  `[shard-tests] tier=${opts.tier} shard=${shardIndex}/${totalShards} ` +
    `files=${selected.length}/${tierFiles.length} ` +
    `concurrency=${concurrency} (cpus=${cpus}, totalMem=${totalGiB.toFixed(1)}GiB, freeMem=${freeGiB.toFixed(1)}GiB, memSlots=${memorySlots})`
);
if (opts.tier === 'slow' || opts.dryRun) {
  for (const file of selected) {
    console.log(`  - ${file}`);
  }
}

if (opts.dryRun || selected.length === 0) {
  process.exit(0);
}

const startedAt = Date.now();
const args = ['--test', `--test-concurrency=${concurrency}`, ...selected, ...passthrough];
const child = spawnSync(process.execPath, args, {
  cwd: PROJECT_ROOT,
  stdio: 'inherit',
});
if (child.error) throw child.error;

const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
const code = child.status ?? 1;
console.log(
  `[shard-tests] done tier=${opts.tier} shard=${shardIndex}/${totalShards} ` +
    `files=${selected.length} exit=${code} elapsed=${elapsedSec}s`
);
process.exitCode = code;
