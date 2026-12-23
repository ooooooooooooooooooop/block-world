import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

test('--only partial run cannot emit review ticket', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-wf-only-'));
  try {
    const outDir = path.join(tmpDir, 'out');
    const ticketPath = path.join(tmpDir, 'ticket.json');
    const res = spawnSync(
      'python',
      [
        '-B',
        path.join(REPO_ROOT, 'scripts', 'fast-gate.py'),
        '--profile',
        'r16',
        '--only',
        'dist_integrity',
        '--dist',
        path.join(REPO_ROOT, 'dist'),
        '--out-dir',
        outDir,
        '--emit-ticket',
        ticketPath,
      ],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    assert.notEqual(res.status, 0, 'partial --only run must exit non-zero');
    assert.equal(fs.existsSync(ticketPath), false, 'ticket file must not be created for --only run');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('architecture-guard rejects new standalone r16-fast-gate.py script', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-wf-guard-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'scripts', 'r16-fast-gate.py'), 'print("bad")\n', 'utf8');
    // Historical entry must remain allowed
    fs.writeFileSync(path.join(tmpDir, 'scripts', 'r15-fast-gate.py'), 'print("ok")\n', 'utf8');

    const res = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'guard', 'architecture-guard.mjs'), '--root', tmpDir],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    assert.notEqual(res.status, 0, 'architecture-guard must reject r16-fast-gate.py');
    assert.match(res.stderr, /A7-standalone-gate-script/, 'should report A7-standalone-gate-script violation');
    assert.match(res.stderr, /r16-fast-gate\.py/, 'should name r16-fast-gate.py');
    assert.doesNotMatch(res.stderr, /r15-fast-gate\.py/, 'must not flag historical r15-fast-gate.py');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('deploy-incremental rejects drifted r15 report during dry-run', () => {
  const driftedReport = path.resolve(
    REPO_ROOT,
    '..',
    '研究资料',
    'artifacts',
    'r15-upgrade-20261223',
    'fast-gate-v7',
    'r15-fast-gate-report.json',
  );
  const res = spawnSync(
    process.execPath,
    [
      path.join(REPO_ROOT, 'scripts', 'ops', 'deploy-incremental.mjs'),
      '--dry-run',
      '--report',
      driftedReport,
      '--profile',
      'r15',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.notEqual(res.status, 0, 'deploy-incremental must reject drifted report with non-zero exit');
});

test('npm run deploy:dry exits 0 on current clean dist without stale report', () => {
  const isWin = process.platform === 'win32';
  const res = spawnSync(isWin ? 'npm.cmd' : 'npm', ['run', 'deploy:dry'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    shell: isWin,
  });
  assert.equal(res.status, 0, `expected deploy:dry exit 0, got ${res.status}: ${res.stderr}`);
});

test('fast-gate.py _sanitize_stage_observation rejects string "false" instead of bool() coercion', () => {
  const fastGatePath = path.join(REPO_ROOT, 'scripts', 'fast-gate.py');
  const pyScript = [
    'import importlib.util, json',
    `spec = importlib.util.spec_from_file_location("fg", ${JSON.stringify(fastGatePath)})`,
    'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
    'obs = m._sanitize_stage_observation("demo_stage", {"passed": "false"})',
    'print(json.dumps(obs))',
  ].join('\n');
  const res = spawnSync('python', ['-B', '-c', pyScript], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const obs = JSON.parse(res.stdout);
  assert.equal(obs.passed, false, 'string "false" must NOT be coerced to true');
  assert.equal(obs.type_error, 'STAGE_PASSED_NOT_BOOL');
});
