import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatCompactSummary, resolveReporterArgs, selectAffectedTests } from '../scripts/test-timing.mjs';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const REPO_ROOT = resolve(PROJECT_ROOT, '..');

test('resolveReporterArgs enables dot reporter for --compact or TEST_COMPACT=1 unless caller specifies a reporter', () => {
  assert.deepEqual(resolveReporterArgs([], {}), {
    compact: false,
    filteredArgs: [],
    reporterArgs: [],
  });

  assert.deepEqual(resolveReporterArgs(['--compact', '--test-name-pattern=foo'], {}), {
    compact: true,
    filteredArgs: ['--test-name-pattern=foo'],
    reporterArgs: ['--test-reporter=dot'],
  });

  assert.deepEqual(resolveReporterArgs([], { TEST_COMPACT: '1' }), {
    compact: true,
    filteredArgs: [],
    reporterArgs: ['--test-reporter=dot'],
  });

  assert.deepEqual(resolveReporterArgs(['--compact', '--test-reporter=spec'], {}), {
    compact: true,
    filteredArgs: ['--test-reporter=spec'],
    reporterArgs: [],
  });
});

test('formatCompactSummary emits a concise one-line PASS/FAIL summary with tier, files, exit and elapsed', () => {
  assert.equal(
    formatCompactSummary({ mode: 'all', files: 198, exitCode: 0, elapsedMs: 12345 }),
    '[compact] PASS tier=all files=198 exit=0 elapsed=12.35s',
  );
  assert.equal(
    formatCompactSummary({ mode: 'changed', files: 2, exitCode: 1, elapsedMs: 420 }),
    '[compact] FAIL tier=changed files=2 exit=1 elapsed=0.42s',
  );
  assert.equal(
    formatCompactSummary({ mode: 'fast', files: 10, exitCode: 1, elapsedMs: -5, signal: 'SIGTERM' }),
    '[compact] FAIL tier=fast files=10 exit=1 signal=SIGTERM elapsed=0.00s',
  );
});

test('selectAffectedTests maps scripts/test-timing.mjs changes to its reverse-dependent test file', () => {
  const affected = selectAffectedTests(['方块长沙/scripts/test-timing.mjs'], { projectRoot: PROJECT_ROOT });
  assert.ok(
    affected.includes('tests/ci-sharding-and-compact-reporter.test.mjs'),
    `expected ci-sharding-and-compact-reporter.test.mjs in ${JSON.stringify(affected)}`,
  );
});

test('shard-tests.mjs supports --exclude and keeps fast/slow shards disjoint with LPT ordering', () => {
  const shardScript = resolve(REPO_ROOT, '.github/scripts/shard-tests.mjs');
  const slow1 = spawnSync(
    process.execPath,
    [shardScript, '--tier=slow', '--shard=1/2', '--exclude=tests/perf-contract.test.mjs', '--dry-run'],
    { cwd: PROJECT_ROOT, encoding: 'utf8' },
  );
  const slow2 = spawnSync(
    process.execPath,
    [shardScript, '--tier=slow', '--shard=2/2', '--exclude=tests/perf-contract.test.mjs', '--dry-run'],
    { cwd: PROJECT_ROOT, encoding: 'utf8' },
  );
  assert.equal(slow1.status, 0, slow1.stderr);
  assert.equal(slow2.status, 0, slow2.stderr);
  assert.match(slow1.stdout, /excluded=1/);
  assert.doesNotMatch(slow1.stdout, /tests\/perf-contract\.test\.mjs/);
  assert.doesNotMatch(slow2.stdout, /tests\/perf-contract\.test\.mjs/);

  const fast1 = spawnSync(
    process.execPath,
    [shardScript, '--tier=fast', '--shard=1/2', '--dry-run'],
    { cwd: PROJECT_ROOT, encoding: 'utf8' },
  );
  assert.equal(fast1.status, 0, fast1.stderr);
  assert.match(fast1.stdout, /\[shard-tests\] tier=fast shard=1\/2/);
  // Medium-duration fast-tier tests should be placed at the front for balanced LPT sharding.
  const firstFastFile = fast1.stdout.split(/\r?\n/).find((line) => line.trim().startsWith('- tests/'));
  assert.match(firstFastFile ?? '', /world-osm-venue-enter/);
});
