import { spawn, spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { availableParallelism, freemem, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url));
const PROJECT_ROOT = resolve(SCRIPT_DIR, '../../方块长沙');
const TIMING_SCRIPT = resolve(PROJECT_ROOT, 'scripts/test-timing.mjs');
const DUAL_MODE_ITINERARY = 'tests/itineraries-yanghu-houhu-ride.test.mjs';

function normalizeTestPath(raw) {
  const cleaned = String(raw ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('tests/')) return cleaned;
  return cleaned.endsWith('.test.mjs') ? `tests/${cleaned}` : `tests/${cleaned}.test.mjs`;
}

function parseArgs(argv) {
  const opts = { tier: 'slow', shard: '1/1', concurrency: null, dryRun: false, excludes: [] };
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
    } else if (arg.startsWith('--exclude=')) {
      const value = arg.slice('--exclude='.length);
      for (const part of value.split(',')) {
        const normalized = normalizeTestPath(part);
        if (normalized) opts.excludes.push(normalized);
      }
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else {
      passthrough.push(arg);
    }
  }
  return { opts, passthrough };
}

function parseTestNameList(source, constName, required = true) {
  const pattern = new RegExp(`const\\s+${constName}\\s*=\\s*(?:new\\s+Set\\(\\s*)?\\[([\\s\\S]*?)\\]\\s*\\.map`);
  const match = source.match(pattern);
  if (!match) {
    if (required) throw new Error(`Unable to parse ${constName} definition from ${TIMING_SCRIPT}`);
    return { list: [], set: new Set(), rank: new Map() };
  }
  const names = [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1]);
  if (required && names.length === 0) {
    throw new Error(`Parsed empty ${constName} list from ${TIMING_SCRIPT}`);
  }
  const list = names.map(name => `tests/${name}.test.mjs`);
  return { list, set: new Set(list), rank: new Map(list.map((f, i) => [f, i])) };
}

function loadSlowFiles() {
  const source = readFileSync(TIMING_SCRIPT, 'utf8');
  const slow = parseTestNameList(source, 'slowFiles', true);
  const medium = parseTestNameList(source, 'mediumFiles', false);
  return { ...slow, mediumRank: medium.rank };
}

function runNodeTestBuffered(label, args) {
  return new Promise((resolveRun, rejectRun) => {
    const t0 = Date.now();
    const chunks = [];
    const child = spawn(process.execPath, args, {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.on('data', chunk => chunks.push(chunk));
    child.on('error', rejectRun);
    child.on('close', code => {
      const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
      resolveRun({
        label,
        code: code ?? 1,
        elapsedSec,
        output: Buffer.concat(chunks).toString('utf8'),
      });
    });
  });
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

const { set: slowFiles, rank: slowRank, mediumRank } = loadSlowFiles();
const isSlow = file => file.startsWith('tests/itineraries-') || slowFiles.has(file);
const excludeSet = new Set(opts.excludes);

const allFiles = globSync('*.test.mjs', { cwd: resolve(PROJECT_ROOT, 'tests') })
  .map(name => `tests/${name}`)
  .sort();

const excludedCount = allFiles.filter(file => excludeSet.has(file)).length;
const activeFiles = excludeSet.size > 0 ? allFiles.filter(file => !excludeSet.has(file)) : allFiles;

const tierFiles =
  opts.tier === 'all'
    ? activeFiles
    : activeFiles.filter(file => isSlow(file) === (opts.tier === 'slow'));

if (opts.tier === 'slow') {
  // Keep LPT slow-first order from test-timing.mjs so round-robin balances heaviest files across shards.
  tierFiles.sort((a, b) => {
    const ra = slowRank.has(a) ? slowRank.get(a) : Number.MAX_SAFE_INTEGER;
    const rb = slowRank.has(b) ? slowRank.get(b) : Number.MAX_SAFE_INTEGER;
    return ra - rb || a.localeCompare(b);
  });
} else if (opts.tier === 'fast' && mediumRank.size > 0) {
  // Place medium-duration fast tests first so round-robin balances them across fast shards.
  tierFiles.sort((a, b) => {
    const ra = mediumRank.has(a) ? mediumRank.get(a) : Number.MAX_SAFE_INTEGER;
    const rb = mediumRank.has(b) ? mediumRank.get(b) : Number.MAX_SAFE_INTEGER;
    return ra - rb || a.localeCompare(b);
  });
}

if (tierFiles.length === 0) {
  throw new Error(`Empty test tier: ${opts.tier}`);
}

// Round-robin assignment distributes contiguous heavy families (itineraries-*,
// global-appeal-step*, world-foundation-step*) evenly across shards.
const selected = tierFiles.filter((_, idx) => idx % totalShards === shardIndex - 1);

const cpus = availableParallelism();
const totalGiB = totalmem() / 1024 ** 3;
const freeGiB = freemem() / 1024 ** 3;
const hasItineraries = allFiles.some(file => file.startsWith('tests/itineraries-'));
const memPerSlotGiB = hasItineraries ? 4 : 1.5;
const memorySlots = Math.floor(freemem() / (memPerSlotGiB * 1024 ** 3)) - 1;
const defaultConcurrency = Math.max(1, Math.min(cpus - 1, memorySlots, 23));
const concurrency =
  Number.isSafeInteger(opts.concurrency) && opts.concurrency >= 1
    ? opts.concurrency
    : defaultConcurrency;

console.log(
  `[shard-tests] tier=${opts.tier} shard=${shardIndex}/${totalShards} ` +
    `files=${selected.length}/${tierFiles.length}` +
    (excludedCount > 0 ? ` excluded=${excludedCount}` : '') +
    ` concurrency=${concurrency} (cpus=${cpus}, totalMem=${totalGiB.toFixed(1)}GiB, freeMem=${freeGiB.toFixed(1)}GiB, memSlots=${memorySlots})`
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
let code = 0;

// `itineraries-yanghu-houhu-ride.test.mjs` runs 12 independent legs (6 walk +
// 6 ride-then-walk) inside one test file (~28m serially). When >=2 memory slots
// are available, split its walk vs ride-then-walk subtests across the 2 slots
// using disjoint `--test-skip-pattern` filters (100% coverage, ~2x faster).
if (
  opts.tier === 'slow' &&
  concurrency >= 2 &&
  selected.includes(DUAL_MODE_ITINERARY) &&
  passthrough.length === 0
) {
  const otherFiles = selected.filter(file => file !== DUAL_MODE_ITINERARY);
  console.log(
    `[shard-tests] splitting ${DUAL_MODE_ITINERARY} (walk legs vs ride-then-walk legs) across 2 memory slots`
  );

  const slotA = runNodeTestBuffered('yanghu-houhu-ride:walk', [
    '--test',
    '--test-concurrency=1',
    '--test-skip-pattern=\\(骑行转步行\\)$',
    DUAL_MODE_ITINERARY,
  ]);

  const slotB = (async () => {
    const results = [];
    if (otherFiles.length > 0) {
      results.push(
        await runNodeTestBuffered(`others(${otherFiles.length})`, [
          '--test',
          '--test-concurrency=1',
          ...otherFiles,
        ])
      );
    }
    results.push(
      await runNodeTestBuffered('yanghu-houhu-ride:ride-then-walk', [
        '--test',
        '--test-concurrency=1',
        '--test-skip-pattern=→(?:(?!\\(骑行转步行\\)$).)*$',
        DUAL_MODE_ITINERARY,
      ])
    );
    return results;
  })();

  const [resA, resBList] = await Promise.all([slotA, slotB]);
  for (const res of [resA, ...resBList]) {
    console.log(`--- [shard-tests] ${res.label} exit=${res.code} elapsed=${res.elapsedSec}s ---`);
    process.stdout.write(res.output);
    if (res.code !== 0) code = res.code;
  }
} else {
  const args = ['--test', `--test-concurrency=${concurrency}`, ...selected, ...passthrough];
  const child = spawnSync(process.execPath, args, {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
  });
  if (child.error) throw child.error;
  code = child.status ?? 1;
}

const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
console.log(
  `[shard-tests] done tier=${opts.tier} shard=${shardIndex}/${totalShards} ` +
    `files=${selected.length} exit=${code} elapsed=${elapsedSec}s`
);
process.exitCode = code;
