import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, '..');
const gateScript = path.join(repoDir, 'scripts', 'r15-fast-gate.py');

test('r15-fast-gate.py --self-test passes baseline + 20 negative mutation cases', () => {
  const proc = spawnSync('python', ['-B', '-X', 'utf8', gateScript, '--self-test'], {
    cwd: repoDir,
    encoding: 'utf8',
    timeout: 30_000,
  });

  assert.equal(proc.status, 0, `expected exit 0, got ${proc.status}; stderr=${proc.stderr}`);
  const payload = JSON.parse(proc.stdout);
  assert.equal(payload.gate, 'r15-fast-gate');
  assert.equal(payload.mode, 'self-test');
  assert.equal(payload.passed, true);
  assert.equal(payload.negative_cases, 22);
  assert.equal(payload.total_cases, 23);
  assert.deepEqual(payload.failures, []);
  for (const row of payload.results) {
    assert.equal(row.ok, true, `case failed: ${JSON.stringify(row)}`);
  }
});

test('r15-fast-gate.py --help exposes required CLI flags', () => {
  const proc = spawnSync('python', ['-B', '-X', 'utf8', gateScript, '--help'], {
    cwd: repoDir,
    encoding: 'utf8',
    timeout: 15_000,
  });

  assert.equal(proc.status, 0, `expected exit 0, got ${proc.status}`);
  for (const flag of ['--dist', '--expected-digest', '--expected-route-digest', '--expected-route-count', '--out-dir', '--self-test']) {
    assert.match(proc.stdout, new RegExp(flag.replaceAll('-', '\\-')));
  }
});
