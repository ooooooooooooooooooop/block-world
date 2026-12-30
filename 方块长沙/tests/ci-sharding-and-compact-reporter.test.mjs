import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveReporterArgs } from '../scripts/test-timing.mjs';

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
