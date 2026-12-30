import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderSuitesForParallel, resolveConcurrency } from '../scripts/run-browser-tests.mjs';
import { computeConcurrency, selectAffectedTests } from '../scripts/test-timing.mjs';
import { fixture } from './helpers/city-route-world.mjs';

test('run-browser-tests resolveConcurrency defaults safely to 1 and honors --parallel, --concurrency and env override', () => {
  assert.equal(resolveConcurrency(1, { argv: [], env: {}, cpus: 16 }), 1);
  assert.equal(resolveConcurrency(10, { argv: [], env: {}, cpus: 16 }), 1);
  assert.equal(resolveConcurrency(10, { argv: ['--parallel'], env: {}, cpus: 16 }), 3);
  assert.equal(resolveConcurrency(10, { argv: ['--parallel'], env: {}, cpus: 8 }), 2);
  assert.equal(resolveConcurrency(1, { argv: ['--parallel'], env: {}, cpus: 16 }), 1);
  assert.equal(resolveConcurrency(10, { argv: ['--concurrency', '1'], env: { BROWSER_TEST_CONCURRENCY: '4' }, cpus: 16 }), 1);
  assert.equal(resolveConcurrency(10, { argv: ['--concurrency=5'], env: {}, cpus: 16 }), 5);
  assert.equal(resolveConcurrency(2, { argv: ['--concurrency=5'], env: {}, cpus: 16 }), 2);
  assert.equal(resolveConcurrency(10, { argv: [], env: { BROWSER_TEST_CONCURRENCY: '4' }, cpus: 16 }), 4);
  assert.throws(() => resolveConcurrency(10, { argv: ['--concurrency', '0'], env: {}, cpus: 16 }), /Invalid browser test concurrency/);
});

test('run-browser-tests schedules heaviest browser.mjs suite first for parallel LPT packing', () => {
  const ordered = orderSuitesForParallel([
    'tests/browser-home-menu.mjs',
    'tests/browser-account-auth.mjs',
    'tests/browser.mjs',
    'tests/browser-pwa.mjs',
  ]);
  assert.equal(ordered[0], 'tests/browser.mjs');
  assert.equal(ordered[1], 'tests/browser-pwa.mjs');
});

test('test-timing computeConcurrency uses lighter memory budget for fast/changed tiers', () => {
  const eightGiB = 8 * 1024 ** 3;
  const allConc = computeConcurrency('all', { cpus: 16, freeBytes: eightGiB, env: {} });
  const fastConc = computeConcurrency('fast', { cpus: 16, freeBytes: eightGiB, env: {} });
  const changedConc = computeConcurrency('changed', { cpus: 16, freeBytes: eightGiB, env: {} });
  assert.equal(allConc, 4);
  assert.equal(fastConc, 15);
  assert.equal(changedConc, 15);
  assert.equal(computeConcurrency('all', { cpus: 16, freeBytes: eightGiB, env: { TEST_CONCURRENCY: '6' } }), 6);
});

test('test-timing selectAffectedTests maps modified source modules and tests accurately', () => {
  const affected = selectAffectedTests(['方块长沙/src/frame-budget.mjs']);
  assert.ok(affected.includes('tests/perf-contract.test.mjs'));
  const direct = selectAffectedTests(['tests/pwa-sw.test.mjs']);
  assert.deepEqual(direct, ['tests/pwa-sw.test.mjs']);
});

test('city-route-world fixture keeps heavy catalogs lazy and writable', t => {
  const f = fixture(t);
  const graphDesc = Object.getOwnPropertyDescriptor(f, 'graph');
  assert.equal(typeof graphDesc?.get, 'function');
  const heightDesc = Object.getOwnPropertyDescriptor(f.options, 'buildingHeightEvidence');
  assert.equal(typeof heightDesc?.get, 'function');
  assert.equal(f.manifest, f.options.manifest);
  f.options.manifest = { custom: true };
  assert.deepEqual(f.options.manifest, { custom: true });
});
