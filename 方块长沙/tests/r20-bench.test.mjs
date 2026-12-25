import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BENCH_SCRIPT = path.resolve(REPO_ROOT, 'scripts/ops/r20-bench.py');

function runBenchCli(args) {
  return spawnSync('python', ['-B', BENCH_SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
}

function runPythonStats(pairResults) {
  const code = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('r20_bench', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
payload = json.loads(sys.stdin.read())
print(json.dumps(mod.compute_paired_stats(payload)))
`;
  const proc = spawnSync('python', ['-B', '-c', code, BENCH_SCRIPT], {
    cwd: REPO_ROOT,
    input: JSON.stringify(pairResults),
    encoding: 'utf8',
  });
  assert.equal(proc.status, 0, proc.stderr);
  return JSON.parse(proc.stdout);
}

function writeJsonl(filePath, events) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, events.map(e => JSON.stringify(e)).join('\n') + '\n', 'utf8');
}

function makePair(pair, order, baseWallNs, candWallNs, baseOk = true, candOk = true) {
  return {
    pair,
    order,
    baseline: { ok: baseOk, wall_ns: baseWallNs },
    candidate: { ok: candOk, wall_ns: candWallNs },
  };
}

test('analyze mode deduplicates overlapping task intervals and aggregates unattributed ns', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'r20-bench-overlap-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  writeJsonl(path.join(dir, 'task-a.jsonl'), [
    { event: 'start', name: 'parent', span_id: 'a0', parent_id: null, start_ns: 0, task_id: 'task_a', stage: 'jobs' },
    { event: 'start', name: 's1', span_id: 'a1', parent_id: 'a0', start_ns: 100 },
    { event: 'end', name: 's1', span_id: 'a1', parent_id: 'a0', start_ns: 100, end_ns: 400, elapsed_ns: 300, result: 'ok' },
    { event: 'start', name: 's2', span_id: 'a2', parent_id: 'a0', start_ns: 500 },
    { event: 'end', name: 's2', span_id: 'a2', parent_id: 'a0', start_ns: 500, end_ns: 800, elapsed_ns: 300, result: 'ok' },
    { event: 'end', name: 'parent', span_id: 'a0', parent_id: null, start_ns: 0, end_ns: 1000, elapsed_ns: 1000, unattributed_ns: 400, result: 'ok', task_id: 'task_a', stage: 'jobs' },
  ]);

  writeJsonl(path.join(dir, 'task-b.jsonl'), [
    { event: 'start', name: 'parent', span_id: 'b0', parent_id: null, start_ns: 400, task_id: 'task_b', stage: 'jobs' },
    { event: 'start', name: 's1', span_id: 'b1', parent_id: 'b0', start_ns: 500 },
    { event: 'end', name: 's1', span_id: 'b1', parent_id: 'b0', start_ns: 500, end_ns: 1100, elapsed_ns: 600, result: 'ok' },
    { event: 'end', name: 'parent', span_id: 'b0', parent_id: null, start_ns: 400, end_ns: 1200, elapsed_ns: 800, unattributed_ns: 200, result: 'ok', task_id: 'task_b', stage: 'jobs' },
  ]);

  const proc = runBenchCli(['--analyze', dir, '--json']);
  assert.equal(proc.status, 0, proc.stderr);
  const report = JSON.parse(proc.stdout);

  assert.equal(report.all_ok, true);
  assert.equal(report.total_traces, 2);
  assert.equal(report.sum_task_elapsed_ns, 1800);
  assert.equal(report.merged_wall_ns, 1200);
  assert.equal(report.overlap_dedup_ns, 600);
  assert.equal(report.total_unattributed_ns, 600);
  assert.equal(report.last_finishing_task.identity.task_id, 'task_b');
});

test('analyze mode rejects truncated open spans, malformed lines, and failed traces', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'r20-bench-invalid-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  writeFileSync(
    path.join(dir, 'truncated.jsonl'),
    [
      JSON.stringify({ event: 'start', name: 'parent', span_id: 'p1', parent_id: null, start_ns: 10, task_id: 'trunc' }),
      JSON.stringify({ event: 'start', name: 'child', span_id: 'c1', parent_id: 'p1', start_ns: 20 }),
      '{bad-json-line',
    ].join('\n') + '\n',
    'utf8'
  );

  writeJsonl(path.join(dir, 'failed.jsonl'), [
    { event: 'start', name: 'parent', span_id: 'p2', parent_id: null, start_ns: 100, task_id: 'fail' },
    { event: 'end', name: 'parent', span_id: 'p2', parent_id: null, start_ns: 100, end_ns: 250, elapsed_ns: 150, unattributed_ns: 150, result: 'error', task_id: 'fail' },
  ]);

  const proc = runBenchCli(['--analyze', dir, '--json']);
  assert.equal(proc.status, 1);
  const report = JSON.parse(proc.stdout);

  assert.equal(report.all_ok, false);
  assert.equal(report.total_traces, 2);
  assert.equal(report.ok_traces, 0);
  assert.equal(report.failed_traces, 2);
  assert.equal(report.incomplete_traces, 1);
});

test('paired CLI executes alternating AB/BA in isolated dirs and never drops failed pairs', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'r20-bench-paired-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const baseline = path.join(root, 'baseline');
  const candidate = path.join(root, 'candidate');
  const outDir = path.join(root, 'out');
  const summaryOut = path.join(root, 'summary.json');
  mkdirSync(path.join(baseline, 'dist'), { recursive: true });
  mkdirSync(path.join(candidate, 'dist'), { recursive: true });
  const buildInfo = JSON.stringify({ version: '0.6.3', commit: 'abc123' });
  writeFileSync(path.join(baseline, 'dist', 'build-info.json'), buildInfo);
  writeFileSync(path.join(candidate, 'dist', 'build-info.json'), buildInfo);

  // Pair 5 candidate exits with 1; must be retained and invalidate speedup
  const runnerScript = path.join(root, 'mock_runner.py');
  writeFileSync(
    runnerScript,
    `import pathlib, sys
side, pair, out_dir = sys.argv[1], int(sys.argv[2]), pathlib.Path(sys.argv[3])
out_dir.mkdir(parents=True, exist_ok=True)
(out_dir / 'marker.txt').write_text(f'{side}:{pair}', encoding='utf-8')
if side == 'candidate' and pair == 5:
    sys.exit(1)
`,
    'utf8'
  );

  const template = `{python} -B "${runnerScript}" {side} {pair} "{out_dir}"`;
  const proc = runBenchCli([
    '--baseline', baseline,
    '--candidate', candidate,
    '--pairs', '5',
    '--workers', '3',
    '--out-dir', outDir,
    '--allow-missing-trace',
    '--command-template', template,
    '--summary-out', summaryOut,
    '--json',
  ]);

  assert.equal(proc.status, 1);
  const report = JSON.parse(readFileSync(summaryOut, 'utf8'));

  assert.equal(report.status, 'FAILED_RUNS');
  assert.equal(report.valid_for_speedup, false);
  assert.equal(report.meets_target, false);
  assert.equal(report.pairs_total, 5);
  assert.equal(report.pairs_passed, 4);
  assert.equal(report.pairs_failed, 1);
  assert.deepEqual(report.failed_pair_indices, [5]);
  assert.deepEqual(report.pairs.map(p => p.order), ['AB', 'BA', 'AB', 'BA', 'AB']);
  assert.equal(report.dist_check.build_mismatch, false);

  const uniqueOutDirs = new Set(
    report.pairs.flatMap(p => [p.baseline.out_dir, p.candidate.out_dir])
  );
  assert.equal(uniqueOutDirs.size, 10);
});

test('paired CLI marks exit-0 round with failed trace as failed and rejects mismatched dist by default', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'r20-bench-trace-fail-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const baseline = path.join(root, 'baseline');
  const candidate = path.join(root, 'candidate');
  mkdirSync(path.join(baseline, 'dist'), { recursive: true });
  mkdirSync(path.join(candidate, 'dist'), { recursive: true });
  writeFileSync(path.join(baseline, 'dist', 'build-info.json'), JSON.stringify({ version: '1' }));
  writeFileSync(path.join(candidate, 'dist', 'build-info.json'), JSON.stringify({ version: '2' }));

  // Default rejects mismatched dist digests with exit 3
  const mismatchProc = runBenchCli([
    '--baseline', baseline,
    '--candidate', candidate,
    '--pairs', '1',
    '--command-template', '{python} -c "pass"',
  ]);
  assert.equal(mismatchProc.status, 3);

  // With --allow-cross-build, exit-0 candidate emitting an open trace must still fail
  const traceEmitter = path.join(root, 'emit_trace.py');
  writeFileSync(
    traceEmitter,
    `import json, pathlib, sys
side, out_dir = sys.argv[1], pathlib.Path(sys.argv[2])
diag = out_dir.with_name(out_dir.name + '.diagnostics')
diag.mkdir(parents=True, exist_ok=True)
events = [{'event': 'start', 'name': 'parent', 'span_id': 's1', 'parent_id': None, 'start_ns': 0}]
if side == 'baseline':
    events.append({'event': 'end', 'name': 'parent', 'span_id': 's1', 'parent_id': None, 'start_ns': 0, 'end_ns': 10, 'elapsed_ns': 10, 'unattributed_ns': 10, 'result': 'ok'})
(diag / 't.jsonl').write_text('\\n'.join(json.dumps(e) for e in events) + '\\n', encoding='utf-8')
`,
    'utf8'
  );

  const proc = runBenchCli([
    '--baseline', baseline,
    '--candidate', candidate,
    '--pairs', '1',
    '--out-dir', path.join(root, 'out'),
    '--allow-cross-build',
    '--command-template', `{python} -B "${traceEmitter}" {side} "{out_dir}"`,
    '--json',
  ]);
  assert.equal(proc.status, 1);
  const report = JSON.parse(proc.stdout);
  assert.equal(report.status, 'FAILED_RUNS');
  assert.equal(report.valid_for_speedup, false);
  assert.equal(report.pairs[0].candidate.ok, false);
});

test('compute_paired_stats enforces >= 30% median reduction and >= 4/5 faster pairs boundaries', () => {
  // Exact 30% median reduction & 4/5 faster -> PASS
  const passStats = runPythonStats([
    makePair(1, 'AB', 1000, 650), // 35%
    makePair(2, 'BA', 1000, 700), // 30%
    makePair(3, 'AB', 1000, 700), // 30%
    makePair(4, 'BA', 1000, 600), // 40%
    makePair(5, 'AB', 1000, 1050), // -5% (slower)
  ]);
  assert.equal(passStats.status, 'PASS');
  assert.equal(passStats.meets_target, true);
  assert.equal(passStats.faster_pairs, 4);
  assert.ok(Math.abs(passStats.median_reduction - 0.30) < 1e-9);

  // 3/5 faster even with 40% median reduction -> BELOW_TARGET
  const belowFasterStats = runPythonStats([
    makePair(1, 'AB', 1000, 500),
    makePair(2, 'BA', 1000, 500),
    makePair(3, 'AB', 1000, 600),
    makePair(4, 'BA', 1000, 1010),
    makePair(5, 'AB', 1000, 1020),
  ]);
  assert.equal(belowFasterStats.status, 'BELOW_TARGET');
  assert.equal(belowFasterStats.meets_target, false);
  assert.equal(belowFasterStats.faster_pairs, 3);

  // 4/5 faster but median reduction 29.9% -> BELOW_TARGET
  const belowMedianStats = runPythonStats([
    makePair(1, 'AB', 1000, 600),  // 40%
    makePair(2, 'BA', 1000, 701),  // 29.9%
    makePair(3, 'AB', 1000, 701),  // 29.9%
    makePair(4, 'BA', 1000, 650),  // 35%
    makePair(5, 'AB', 1000, 1050), // -5%
  ]);
  assert.equal(belowMedianStats.status, 'BELOW_TARGET');
  assert.equal(belowMedianStats.meets_target, false);

  // 4/5 faster, 35% median, but 1 failed pair -> FAILED_RUNS & median_reduction=null
  const failedPairStats = runPythonStats([
    makePair(1, 'AB', 1000, 600),
    makePair(2, 'BA', 1000, 650),
    makePair(3, 'AB', 1000, 650),
    makePair(4, 'BA', 1000, 600),
    makePair(5, 'AB', 1000, 500, true, false),
  ]);
  assert.equal(failedPairStats.status, 'FAILED_RUNS');
  assert.equal(failedPairStats.valid_for_speedup, false);
  assert.equal(failedPairStats.meets_target, false);
  assert.equal(failedPairStats.median_reduction, null);
  assert.equal(failedPairStats.pairs.length, 5);
});

test('BE-1..BE-5: productVersion, missing/corrupt dist fail-closed (3), timeout (1), missing trace (1), below target (2)', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'r20-bench-hardening-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const baseline = path.join(root, 'baseline');
  const candidate = path.join(root, 'candidate');
  mkdirSync(path.join(baseline, 'dist'), { recursive: true });
  mkdirSync(path.join(candidate, 'dist'), { recursive: true });

  // BE-1: productVersion extraction and corrupt JSON detection
  const pvBuild = JSON.stringify({ productVersion: '0.7.0-r20', commit: 'd'.repeat(40) });
  writeFileSync(path.join(baseline, 'dist', 'build-info.json'), pvBuild, 'utf8');
  writeFileSync(path.join(candidate, 'dist', 'build-info.json'), '{broken-json', 'utf8');

  const pyCheckDigest = `
import importlib.util, json, pathlib, sys
spec = importlib.util.spec_from_file_location('r20_bench', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
print(json.dumps({
    'base': mod.read_dist_digest(pathlib.Path(sys.argv[2])),
    'cand': mod.read_dist_digest(pathlib.Path(sys.argv[3])),
}))
`;
  const digestProc = spawnSync('python', ['-B', '-c', pyCheckDigest, BENCH_SCRIPT, baseline, candidate], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.equal(digestProc.status, 0, digestProc.stderr);
  const digests = JSON.parse(digestProc.stdout);
  assert.equal(digests.base.valid_json, true);
  assert.equal(digests.base.version, '0.7.0-r20');
  assert.equal(digests.cand.present, true);
  assert.equal(digests.cand.valid_json, false);
  assert.ok(digests.cand.error);

  // BE-2 + BE-5: corrupt candidate build-info.json returns exit 3
  const corruptProc = runBenchCli([
    '--baseline', baseline,
    '--candidate', candidate,
    '--pairs', '1',
    '--command-template', '{python} -c "pass"',
  ]);
  assert.equal(corruptProc.status, 3);

  // Missing candidate build-info.json also returns exit 3
  rmSync(path.join(candidate, 'dist', 'build-info.json'));
  const missingDistProc = runBenchCli([
    '--baseline', baseline,
    '--candidate', candidate,
    '--pairs', '1',
    '--command-template', '{python} -c "pass"',
  ]);
  assert.equal(missingDistProc.status, 3);

  // Restore matching build-info.json for round tests
  writeFileSync(path.join(candidate, 'dist', 'build-info.json'), pvBuild, 'utf8');

  // BE-4: default require_trace=True marks exit-0 round without trace as missing_trace (exit 1)
  const noTraceProc = runBenchCli([
    '--baseline', baseline,
    '--candidate', candidate,
    '--pairs', '1',
    '--out-dir', path.join(root, 'out-notrace'),
    '--command-template', '{python} -c "pass"',
    '--json',
  ]);
  assert.equal(noTraceProc.status, 1);
  const noTraceReport = JSON.parse(noTraceProc.stdout);
  assert.equal(noTraceReport.status, 'FAILED_RUNS');
  assert.ok(noTraceReport.pairs[0].baseline.failure_reasons.includes('missing_trace'));
  assert.equal(noTraceReport.pairs[0].baseline.ok, false);

  // BE-3: --round-timeout-s catches TimeoutExpired and records timeout:<N>s (exit 1)
  const sleeper = path.join(root, 'sleeper.py');
  writeFileSync(
    sleeper,
    `import json, pathlib, sys, time
side, out_dir = sys.argv[1], pathlib.Path(sys.argv[2])
diag = out_dir.with_name(out_dir.name + '.diagnostics')
diag.mkdir(parents=True, exist_ok=True)
if side == 'candidate':
    time.sleep(2.0)
events = [
    {'event': 'start', 'name': 'parent', 'span_id': 's1', 'parent_id': None, 'start_ns': 0},
    {'event': 'end', 'name': 'parent', 'span_id': 's1', 'parent_id': None, 'start_ns': 0, 'end_ns': 10, 'elapsed_ns': 10, 'unattributed_ns': 10, 'result': 'ok'},
]
(diag / 't.jsonl').write_text('\\n'.join(json.dumps(e) for e in events) + '\\n', encoding='utf-8')
`,
    'utf8',
  );
  const timeoutProc = runBenchCli([
    '--baseline', baseline,
    '--candidate', candidate,
    '--pairs', '1',
    '--round-timeout-s', '0.2',
    '--out-dir', path.join(root, 'out-timeout'),
    '--command-template', `{python} -B "${sleeper}" {side} "{out_dir}"`,
    '--json',
  ]);
  assert.equal(timeoutProc.status, 1);
  const timeoutReport = JSON.parse(timeoutProc.stdout);
  assert.equal(timeoutReport.status, 'FAILED_RUNS');
  assert.equal(timeoutReport.pairs[0].candidate.timed_out, true);
  assert.equal(timeoutReport.pairs[0].candidate.returncode, null);
  assert.equal(timeoutReport.pairs[0].candidate.ok, false);
  assert.ok(timeoutReport.pairs[0].candidate.failure_reasons.some(r => r.startsWith('timeout:')));

  // BE-5: all rounds succeed with valid trace but below target -> exit 2 (BELOW_TARGET)
  const okEmitter = path.join(root, 'ok_emitter.py');
  writeFileSync(
    okEmitter,
    `import json, pathlib, sys
out_dir = pathlib.Path(sys.argv[1])
diag = out_dir.with_name(out_dir.name + '.diagnostics')
diag.mkdir(parents=True, exist_ok=True)
events = [
    {'event': 'start', 'name': 'parent', 'span_id': 's1', 'parent_id': None, 'start_ns': 0},
    {'event': 'end', 'name': 'parent', 'span_id': 's1', 'parent_id': None, 'start_ns': 0, 'end_ns': 10, 'elapsed_ns': 10, 'unattributed_ns': 10, 'result': 'ok'},
]
(diag / 't.jsonl').write_text('\\n'.join(json.dumps(e) for e in events) + '\\n', encoding='utf-8')
`,
    'utf8',
  );
  const belowProc = runBenchCli([
    '--baseline', baseline,
    '--candidate', candidate,
    '--pairs', '1',
    '--out-dir', path.join(root, 'out-below'),
    '--command-template', `{python} -B "${okEmitter}" "{out_dir}"`,
    '--json',
  ]);
  assert.equal(belowProc.status, 2);
  const belowReport = JSON.parse(belowProc.stdout);
  assert.equal(belowReport.status, 'BELOW_TARGET');
  assert.equal(belowReport.valid_for_speedup, true);
  assert.equal(belowReport.meets_target, false);
});
