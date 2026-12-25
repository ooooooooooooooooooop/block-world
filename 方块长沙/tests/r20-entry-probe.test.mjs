import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePython } from './helpers/python.mjs';

const PROBE = fileURLToPath(new URL('../scripts/r20-entry-probe.py', import.meta.url));

function runStub(python, operations) {
  const dir = mkdtempSync(join(tmpdir(), 'r20-entry-probe-'));
  const file = join(dir, 'ops.json');
  try {
    writeFileSync(file, JSON.stringify({ operations }), 'utf8');
    return spawnSync(python, ['-B', PROBE, '--stub', file], { encoding: 'utf8', timeout: 30000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function evalOps(python, operations) {
  const result = runStub(python, operations);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.mode, 'stub');
  assert.equal(payload.ok, true);
  assert.equal(payload.results.length, operations.length);
  return payload.results;
}

const frame = (t_ms, x, z, yaw = 0, extra = {}) => ({ t_ms, x, z, yaw, ...extra });
const close = (actual, expected, eps = 1e-6) => {
  assert.equal(typeof actual, 'number', `expected number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${expected} +/- ${eps}, got ${actual}`);
};

function linearPercentile(values, q) {
  const nums = [...values].sort((a, b) => a - b);
  if (!nums.length) return null;
  if (nums.length === 1) return nums[0];
  const pos = (nums.length - 1) * q / 100;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return nums[lo];
  return nums[lo] + (nums[hi] - nums[lo]) * (pos - lo);
}

test('CLI --help advertises required flags and invalid arguments fail loudly', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const help = spawnSync(python, ['-B', PROBE, '--help'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(help.status, 0, help.stderr);
  for (const token of ['--mode', 'baseline', 'candidate', '--samples', '--stub', '--dist', 'headless', 'R14']) {
    assert.ok(help.stdout.includes(token), `--help should mention ${token}`);
  }
  const badMode = spawnSync(python, ['-B', PROBE, '--mode', 'fast'], { encoding: 'utf8', timeout: 30000 });
  assert.notEqual(badMode.status, 0);
  assert.match(badMode.stderr, /--mode/);
  const badSamples = spawnSync(python, ['-B', PROBE, '--samples', '0'], { encoding: 'utf8', timeout: 30000 });
  assert.notEqual(badSamples.status, 0);
  assert.match(badSamples.stderr, /正整数/);
  const badOp = runStub(python, [{ op: 'nope' }]);
  assert.notEqual(badOp.status, 0);
  assert.match(badOp.stderr, /未知 op/);
  const missingDist = spawnSync(python, ['-B', PROBE, '--dist', join(tmpdir(), 'r20-probe-no-such-dist')], {
    encoding: 'utf8', timeout: 30000,
  });
  assert.equal(missingDist.status, 2);
  assert.match(missingDist.stderr, /dist/);
});

test('two consecutive frames along the input direction are detected for both device inputs', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const forwardFrames = [
    frame(1000, 0, 0),
    frame(1050, 0, 0),
    frame(1066, 0, -0.012),
    frame(1082, 0, -0.030),
    frame(1098, 0, -0.048),
  ];
  const [keyboard, joystick, right, yaw90, yawNeg90, reverse] = evalOps(python, [
    { op: 'displacement', frames: forwardFrames, input_started_ms: 1050 },
    { op: 'displacement', frames: forwardFrames, input_started_ms: 1050, input_forward: 1, input_right: 0 },
    {
      op: 'displacement', input_started_ms: 1000, input_forward: 0, input_right: 1,
      frames: [frame(1000, 0, 0), frame(1016, 0.01, 0), frame(1032, 0.025, 0), frame(1048, 0.04, 0)],
    },
    {
      op: 'displacement', input_started_ms: 1000,
      frames: [
        frame(1000, 0, 0, Math.PI / 2), frame(1016, 0.012, 0, Math.PI / 2),
        frame(1032, 0.03, 0, Math.PI / 2), frame(1048, 0.048, 0, Math.PI / 2),
      ],
    },
    {
      op: 'displacement', input_started_ms: 1000,
      frames: [frame(1000, 0, 0, -Math.PI / 2), frame(1016, -0.012, 0, -Math.PI / 2),
        frame(1032, -0.03, 0, -Math.PI / 2), frame(1048, -0.048, 0, -Math.PI / 2)],
    },
    {
      op: 'displacement', input_started_ms: 1000, input_forward: -1,
      frames: [frame(1000, 0, 0), frame(1016, 0, 0.012), frame(1032, 0, 0.03), frame(1048, 0, 0.048)],
    },
  ]);
  for (const result of [keyboard, joystick]) {
    assert.equal(result.detected, true);
    assert.equal(result.first_frame_index, 2);
    assert.equal(result.confirm_frame_index, 3);
    assert.equal(result.first_displacement_ms, 1066);
    assert.equal(result.confirmed_ms, 1082);
    assert.equal(result.steps.length, 2);
    close(result.steps[0].direction_z, -1, 1e-9);
    close(result.steps[0].alignment, 1, 1e-9);
    assert.equal(result.rejections.before_input, 1);
  }
  assert.equal(right.detected, true);
  close(right.steps[0].direction_x, 1, 1e-9);
  assert.equal(yaw90.detected, true);
  close(yaw90.steps[0].direction_x, 1, 1e-6);
  close(yaw90.steps[0].direction_z, 0, 1e-6);
  assert.equal(yawNeg90.detected, true);
  close(yawNeg90.steps[0].direction_x, -1, 1e-6);
  assert.equal(reverse.detected, true);
  close(reverse.steps[0].direction_z, 1, 1e-9);

  const preInput = evalOps(python, [{
    op: 'displacement',
    input_started_ms: 2000,
    frames: forwardFrames,
  }])[0];
  assert.equal(preInput.detected, false);
  assert.equal(preInput.rejections.before_input, 3);
});

test('teleport (large jump or impossible speed) is rejected and never counted as visible movement', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const [bigJump, fastJump] = evalOps(python, [
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0, -0.9), frame(1082, 0, -0.9), frame(1098, 0, -0.9), frame(1114, 0, -0.9)],
    },
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0, -0.4), frame(1082, 0, -0.4), frame(1098, 0, -0.4)],
    },
  ]);
  assert.equal(bigJump.detected, false);
  assert.equal(bigJump.rejections.teleport_step, 1);
  assert.ok(bigJump.rejections.drift >= 1);
  assert.equal(fastJump.detected, false);
  assert.equal(fastJump.rejections.teleport_speed, 1);
  assert.ok(fastJump.rejections.drift >= 1);

  // 瞬移后紧跟真实的连续两帧：只认可瞬移之后的连续位移，不把传送本身当首帧。
  const afterTeleport = evalOps(python, [{
    op: 'displacement', input_started_ms: 1050,
    frames: [
      frame(1050, 0, 0), frame(1066, 0, -0.9), frame(1082, 0, -0.96),
      frame(1098, 0, -1.02), frame(1114, 0, -1.08),
    ],
  }])[0];
  assert.equal(afterTeleport.detected, true);
  assert.equal(afterTeleport.first_frame_index, 2);
  assert.equal(afterTeleport.first_displacement_ms, 1082);
  assert.equal(afterTeleport.confirmed_ms, 1098);
  assert.equal(afterTeleport.rejections.teleport_step, 1);
});

test('drift, opposite/off-direction, single-frame jitter, autoWalk, ride and camera yaw jumps are excluded', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const ops = [
    // 漂移：每步 1.5mm，低于 min_step_m。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0, -0.0015), frame(1082, 0, -0.003), frame(1098, 0, -0.0045), frame(1114, 0, -0.006)],
    },
    // 反方向（+z）。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0, 0.05), frame(1082, 0, 0.10), frame(1098, 0, 0.15)],
    },
    // 侧向（纯 +x，对齐度 0）。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0.05, 0), frame(1082, 0.10, 0), frame(1098, 0.15, 0)],
    },
    // 斜向偏离（对齐度约 0.406 < 0.6）。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0.045, -0.02), frame(1082, 0.09, -0.04), frame(1098, 0.135, -0.06)],
    },
    // 仅单帧变化后停止：需要连续两帧。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0, -0.05), frame(1082, 0, -0.05), frame(1098, 0, -0.05)],
    },
    // autoWalk 自动行走。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0, -0.05, 0, { auto_walk: true }), frame(1082, 0, -0.10, 0, { auto_walk: true }), frame(1098, 0, -0.15, 0, { auto_walk: true })],
    },
    // 载具（非步行模式）。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0, 0, { mobility_mode: 'ride' }), frame(1066, 0, -0.05, 0, { mobility_mode: 'ride' }), frame(1082, 0, -0.10, 0, { mobility_mode: 'ride' }), frame(1098, 0, -0.15, 0, { mobility_mode: 'ride' })],
    },
    // 自动镜头：yaw 在相邻帧跳变 1.5rad。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [
        frame(1050, 0, 0, 0), frame(1066, 0, -0.05, 0), frame(1082, 0, -0.10, 1.5),
        frame(1098, 0, -0.15, 1.5), frame(1114, 0, -0.20, 1.5),
      ],
    },
    // 被阻挡标记。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), frame(1066, 0, -0.05, 0, { blocked: true }), frame(1082, 0, -0.10, 0, { blocked: true }), frame(1098, 0, -0.15)],
    },
    // 缺失帧混入。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [frame(1050, 0, 0), { t_ms: 1066, missing: true }, frame(1082, 0, -0.05), frame(1098, 0, -0.10)],
    },
    // 反方向之后转为正向：只从转正后的连续两帧开始计。
    {
      op: 'displacement', input_started_ms: 1050,
      frames: [
        frame(1050, 0, 0), frame(1066, 0, 0.05), frame(1082, 0, 0.10), frame(1098, 0, 0.05),
        frame(1114, 0, -0.01), frame(1130, 0, -0.07),
      ],
    },
  ];
  const results = evalOps(python, ops);
  const [drift, opposite, sideways, offDirection, singleStep, autoWalk, ride, yawJump, blocked, missing, recovered] = results;
  assert.equal(drift.detected, false);
  assert.ok(drift.rejections.drift >= 2);
  assert.equal(opposite.detected, false);
  assert.equal(opposite.rejections.opposite, 2);
  assert.equal(sideways.detected, false);
  assert.ok(sideways.rejections.opposite >= 1);
  assert.equal(offDirection.detected, false);
  assert.equal(offDirection.rejections.off_direction, 2);
  assert.equal(singleStep.detected, false);
  assert.ok(singleStep.rejections.drift >= 1);
  assert.equal(autoWalk.detected, false);
  assert.equal(autoWalk.rejections.auto_walk, 2);
  assert.equal(ride.detected, false);
  assert.equal(ride.rejections.not_walking, 2);
  assert.equal(yawJump.detected, false);
  assert.ok(yawJump.rejections.yaw_unstable >= 2);
  assert.equal(blocked.detected, false);
  assert.equal(blocked.rejections.blocked, 2);
  assert.equal(missing.detected, false);
  assert.ok(missing.rejections.invalid_frame >= 1);
  assert.equal(recovered.detected, true);
  assert.equal(recovered.first_displacement_ms, 1098);
  assert.equal(recovered.confirmed_ms, 1114);
  assert.ok(recovered.rejections.opposite >= 2);

  // 空帧集 / 缺失字段不崩，返回未检出。
  const empty = evalOps(python, [
    { op: 'displacement', frames: [], input_started_ms: 0 },
    { op: 'displacement', frames: [frame(20, 0, 0), { t_ms: 30, missing: true }, frame(40, 0, -0.05), frame(50, 0, -0.05), frame(60, 0, -0.05)], input_started_ms: 20 },
  ]);
  assert.equal(empty[0].detected, false);
  assert.equal(empty[0].evaluated_candidates, 0);
  assert.equal(empty[1].detected, false);
  assert.ok(empty[1].rejections.invalid_frame >= 2);
});

test('rAF frame interval p50/p95 use linear interpolation and handle empty or invalid values', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const sample = [16, 16, 17, 20, 32, 18, 16, 100, 17, 17, 15, 16, 17, 18, 16, 16, 15, 17, 33, 16];
  const results = evalOps(python, [
    { op: 'frame_intervals', deltas_ms: sample },
    { op: 'frame_intervals', deltas_ms: [500, 600, 700] },
    { op: 'frame_intervals', deltas_ms: [] },
    { op: 'frame_intervals', deltas_ms: [16, 0, -5, null, 'x', 33] },
    { op: 'frame_intervals', deltas_ms: [100, 10] },
  ]);
  const [normal, simple, empty, mixed, skewed] = results;
  assert.equal(normal.count, sample.length);
  assert.equal(normal.invalid_count, 0);
  close(normal.p50_ms, linearPercentile(sample, 50), 5e-4);
  close(normal.p95_ms, linearPercentile(sample, 95), 5e-4);
  close(normal.p99_ms, linearPercentile(sample, 99), 5e-4);
  close(normal.mean_ms, sample.reduce((a, b) => a + b, 0) / sample.length, 5e-4);
  assert.equal(normal.min_ms, 15);
  assert.equal(normal.max_ms, 100);
  assert.equal(normal.frames_over_50ms, 1);
  assert.equal(simple.p50_ms, 600);
  assert.equal(simple.p95_ms, 690);
  assert.equal(simple.p99_ms, 698);
  assert.equal(empty.count, 0);
  assert.equal(empty.p50_ms, null);
  assert.equal(empty.p95_ms, null);
  assert.equal(empty.invalid_count, 0);
  assert.equal(mixed.count, 2);
  assert.equal(mixed.invalid_count, 4);
  close(mixed.p50_ms, 24.5, 1e-6);
  close(mixed.p95_ms, 32.15, 1e-6);
  assert.equal(mixed.frames_over_50ms, 0);
  assert.equal(skewed.p50_ms, 55);
  close(skewed.p95_ms, 95.5, 1e-6);
  assert.equal(skewed.frames_over_50ms, 1);
});

test('sample aggregation lists failures and timeouts separately without dropping samples', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const base = {
    device: 'desktop', confirm_pattern: 'immediate', cache: 'cold',
  };
  const fullMetrics = (confirmMs) => ({
    nav_to_welcome_ms: 400,
    valid_confirm_to_r14_ms: 800,
    confirm_to_displacement_ms: confirmMs,
    nav_to_displacement_ms: 1300,
    post_entry_frame_p50_ms: 16.7,
    post_entry_frame_p95_ms: 20.5,
  });
  const deltas = [16, 17, 16, 18, 20.5];
  const samples = [
    { ...base, status: 'ok', metrics: fullMetrics(500), raw: { post_entry_deltas_ms: deltas } },
    { ...base, status: 'ok', metrics: fullMetrics(600), raw: { post_entry_deltas_ms: deltas } },
    { ...base, status: 'ok', metrics: fullMetrics(700), raw: { post_entry_deltas_ms: deltas } },
    { ...base, status: 'timeout', error: 'displacement_timeout', stage: 'displacement', metrics: {} },
    {
      ...base, status: 'failed', error: 'missing_metric:post_entry_frame_p95_ms', stage: 'post_entry',
      metrics: { ...fullMetrics(900), post_entry_frame_p95_ms: null },
    },
    {
      device: 'mobile', confirm_pattern: 'stay5', cache: 'warm',
      status: 'ok',
      metrics: { ...fullMetrics(650), post_entry_frame_p95_ms: null },
      raw: {},
    },
  ];
  const [summary, malformed] = evalOps(python, [
    { op: 'summarize_samples', samples },
    {
      op: 'summarize_samples',
      samples: [
        null,
        { device: 'desktop', confirm_pattern: 'stay5', cache: 'warm', status: 'ok', metrics: fullMetrics(550) },
      ],
    },
  ]);
  const group = summary.groups['desktop|immediate|cold'];
  assert.equal(summary.total, 6);
  assert.equal(summary.ok, 4);
  assert.equal(summary.failed, 1);
  assert.equal(summary.timeout, 1);
  assert.equal(summary.other, 0);
  assert.equal(group.total, 5);
  assert.equal(group.ok, 3);
  assert.equal(group.failed, 1);
  assert.equal(group.timeout, 1);
  assert.equal(group.ok_rate, 0.6);
  assert.equal(summary.missing_timing_hooks.length, 1);
  assert.equal(summary.missing_timing_hooks[0].sample_index, 5);
  assert.deepEqual(summary.missing_timing_hooks[0].missing, ['post_entry_frame_p95_ms']);
  assert.equal(summary.timing_hooks_complete, false);
  assert.deepEqual(group.failures.map((item) => [item.sample_index, item.status, item.error, item.stage]), [
    [3, 'timeout', 'displacement_timeout', 'displacement'],
    [4, 'failed', 'missing_metric:post_entry_frame_p95_ms', 'post_entry'],
  ]);
  const confirm = group.metrics.confirm_to_displacement_ms;
  assert.equal(confirm.valid_count, 3);
  assert.equal(confirm.missing_count, 2);
  assert.equal(confirm.total, 5);
  assert.equal(confirm.p50_ms, 600);
  assert.equal(confirm.p95_ms, 690);
  assert.equal(confirm.min_ms, 500);
  assert.equal(confirm.max_ms, 700);
  assert.equal(confirm.mean_ms, 600);
  assert.equal(group.metrics.post_entry_frame_p95_ms.valid_count, 3);
  assert.equal(group.post_entry_pooled.samples, 3);
  assert.equal(group.post_entry_pooled.count, 15);
  assert.equal(group.post_entry_pooled.p95_ms, 20.5);
  const mobile = summary.groups['mobile|stay5|warm'];
  assert.equal(mobile.missing_timing_hooks.length, 1);
  assert.deepEqual(mobile.missing_timing_hooks[0].missing, ['post_entry_frame_p95_ms']);
  assert.equal(mobile.metrics.post_entry_frame_p95_ms.p95_ms, null);
  assert.equal(mobile.post_entry_pooled, null);

  // 全 ok 且计时钩子齐全时，timing_hooks_complete 为 true。
  const clean = evalOps(python, [{
    op: 'summarize_samples',
    samples: [
      { ...base, status: 'ok', metrics: fullMetrics(500) },
      { ...base, status: 'ok', metrics: fullMetrics(700) },
    ],
  }])[0];
  assert.equal(clean.timing_hooks_complete, true);
  assert.equal(clean.missing_timing_hooks.length, 0);
  assert.equal(clean.groups['desktop|immediate|cold'].metrics.confirm_to_displacement_ms.p95_ms, 690);

  // 非对象样本记为失败保留，不崩溃、不丢弃。
  assert.equal(malformed.total, 2);
  assert.equal(malformed.failed, 1);
  assert.equal(malformed.ok, 1);
  assert.equal(malformed.failures[0].error, 'malformed_sample');
});

test('alternating sequence generator balances cold/warm and rotates start state per cell', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const [even, odd, fixedWarm] = evalOps(python, [
    {
      op: 'sequence', samples: 4, devices: ['desktop', 'mobile'],
      confirm_patterns: ['immediate', 'stay5'], rotate_start: true, start_with: 'cold',
    },
    {
      op: 'sequence', samples: 5, devices: ['desktop', 'mobile'],
      confirm_patterns: ['immediate', 'stay5'], rotate_start: true, start_with: 'cold',
    },
    {
      op: 'sequence', samples: 3, devices: ['desktop'], confirm_patterns: ['immediate', 'stay5'],
      rotate_start: false, start_with: 'warm',
    },
  ]);
  assert.equal(even.length, 16);
  assert.deepEqual(even.map((item) => item.index), Array.from({ length: 16 }, (_, i) => i));
  const cells = new Map();
  for (const item of even) {
    if (!cells.has(item.cell)) cells.set(item.cell, []);
    cells.get(item.cell).push(item);
    assert.equal(item.cell, `${item.device}|${item.confirm_pattern}`);
  }
  assert.deepEqual([...cells.keys()], [
    'desktop|immediate', 'desktop|stay5', 'mobile|immediate', 'mobile|stay5',
  ]);
  for (const items of cells.values()) {
    assert.equal(items.length, 4);
    assert.deepEqual(items.map((item) => item.slot), [0, 1, 2, 3]);
    for (let i = 1; i < items.length; i += 1) assert.notEqual(items[i].cache, items[i - 1].cache);
  }
  assert.deepEqual(cells.get('desktop|immediate').map((item) => item.cache), ['cold', 'warm', 'cold', 'warm']);
  assert.deepEqual(cells.get('desktop|stay5').map((item) => item.cache), ['warm', 'cold', 'warm', 'cold']);
  assert.deepEqual(cells.get('mobile|immediate').map((item) => item.cache), ['cold', 'warm', 'cold', 'warm']);
  assert.deepEqual(cells.get('mobile|stay5').map((item) => item.cache), ['warm', 'cold', 'warm', 'cold']);
  assert.equal(even.filter((item) => item.cache === 'cold').length, 8);

  assert.equal(odd.length, 20);
  const oddCells = new Map();
  for (const item of odd) {
    if (!oddCells.has(item.cell)) oddCells.set(item.cell, []);
    oddCells.get(item.cell).push(item.cache);
  }
  assert.deepEqual(oddCells.get('desktop|immediate'), ['cold', 'warm', 'cold', 'warm', 'cold']);
  assert.deepEqual(oddCells.get('desktop|stay5'), ['warm', 'cold', 'warm', 'cold', 'warm']);
  for (const caches of oddCells.values()) {
    for (let i = 1; i < caches.length; i += 1) assert.notEqual(caches[i], caches[i - 1]);
  }
  assert.equal(odd.filter((item) => item.cache === 'cold').length, 10);

  assert.equal(fixedWarm.length, 6);
  for (const items of [fixedWarm.slice(0, 3), fixedWarm.slice(3)]) {
    assert.deepEqual(items.map((item) => item.cache), ['warm', 'cold', 'warm']);
  }

  const badCache = runStub(python, [{
    op: 'sequence', samples: 2, cache_states: ['hot', 'cold'],
  }]);
  assert.notEqual(badCache.status, 0);
});

function metricBlock(p50, p95) {
  return { valid_count: 3, missing_count: 0, total: 3, p50_ms: p50, p95_ms: p95, min_ms: p50, max_ms: p95, mean_ms: p50 };
}

function makeReport(values = {}, { withWarm = true, pooled = true } = {}) {
  const cold = {
    confirmP50: 1000, confirmP95: 1500, warmConfirmP95: 1200,
    welcomeP95: 1000, navDispP95: 2000, frameP95: 20,
    ...values,
  };
  const warm = {
    confirmP50: 900, confirmP95: cold.warmConfirmP95, warmConfirmP95: cold.warmConfirmP95,
    welcomeP95: cold.welcomeP95 * 0.9, navDispP95: cold.navDispP95 * 0.9, frameP95: cold.frameP95,
  };
  const makeGroup = (cache, v) => ({
    device: 'desktop', confirm_pattern: 'immediate', cache,
    total: 3, ok: 3, failed: 0, timeout: 0, ok_rate: 1,
    metrics: {
      nav_to_welcome_ms: metricBlock(v.welcomeP95 * 0.8, v.welcomeP95),
      valid_confirm_to_r14_ms: metricBlock(v.confirmP50 * 0.9, v.confirmP95 * 0.9),
      confirm_to_displacement_ms: metricBlock(v.confirmP50, v.confirmP95),
      nav_to_displacement_ms: metricBlock(v.navDispP95 * 0.8, v.navDispP95),
      post_entry_frame_p50_ms: metricBlock(16, 20),
      post_entry_frame_p95_ms: metricBlock(16, v.frameP95),
    },
    post_entry_pooled: pooled ? { samples: 3, count: 90, p50_ms: 16.7, p95_ms: v.frameP95 } : null,
  });
  const groups = { 'desktop|immediate|cold': makeGroup('cold', cold) };
  if (withWarm) groups['desktop|immediate|warm'] = makeGroup('warm', warm);
  return { groups };
}

test('admission compares per-device cold/warm metrics against the WP-F thresholds', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const baseline = makeReport({});
  const passing = makeReport({
    confirmP50: 800, confirmP95: 1500, warmConfirmP95: 1260,
    welcomeP95: 1050, navDispP95: 2100, frameP95: 21,
  });
  const failing = makeReport({
    confirmP50: 810, confirmP95: 1501, warmConfirmP95: 1261,
    welcomeP95: 1051, navDispP95: 2101, frameP95: 21.1,
  });
  const noWarm = makeReport({ confirmP50: 800 }, { withWarm: false });
  const missingHook = makeReport({ confirmP50: 800 });
  missingHook.groups['desktop|immediate|cold'].metrics.nav_to_welcome_ms.p95_ms = null;
  const perSampleBaseline = makeReport({}, { pooled: false });
  const perSampleCandidate = makeReport({ confirmP50: 800, frameP95: 20.5 }, { pooled: false });

  const [pass, fail, unverifiedWarm, unverifiedBaseline, unverifiedCandidate, unverifiedHook, perSample] = evalOps(python, [
    { op: 'admission', baseline, candidate: passing },
    { op: 'admission', baseline, candidate: failing },
    { op: 'admission', baseline, candidate: noWarm },
    { op: 'admission', baseline: null, candidate: passing },
    { op: 'admission', baseline, candidate: { groups: {} } },
    { op: 'admission', baseline, candidate: missingHook },
    { op: 'admission', baseline: perSampleBaseline, candidate: perSampleCandidate },
  ]);
  assert.equal(pass.verdict, 'pass');
  assert.equal(pass.checks.length, 9);
  assert.ok(pass.checks.every((check) => check.passed === true));
  const p50Check = pass.checks.find((check) => check.name === 'cold_confirm_to_displacement_p50');
  assert.equal(p50Check.baseline, 1000);
  assert.equal(p50Check.candidate, 800);
  assert.equal(p50Check.delta_pct, -20);
  assert.equal(p50Check.limit, 0.2);
  assert.equal(pass.reasons.length, 0);

  assert.equal(fail.verdict, 'fail');
  const failedNames = fail.checks.filter((check) => check.passed === false).map((check) => check.name).sort();
  assert.deepEqual(failedNames, [
    'cold_confirm_to_displacement_p50', 'cold_confirm_to_displacement_p95',
    'cold_nav_to_displacement_p95', 'cold_nav_to_welcome_p95', 'cold_post_entry_frame_p95',
    'warm_confirm_to_displacement_p95', 'warm_nav_to_displacement_p95', 'warm_nav_to_welcome_p95',
    'warm_post_entry_frame_p95',
  ]);
  assert.equal(fail.checks.find((check) => check.name === 'cold_confirm_to_displacement_p50').reason, 'insufficient_improvement');
  assert.equal(fail.checks.find((check) => check.name === 'warm_confirm_to_displacement_p95').reason, 'regressed');

  assert.equal(unverifiedWarm.verdict, 'unverified');
  assert.ok(unverifiedWarm.checks.filter((check) => check.passed === null).length >= 4);
  assert.ok(unverifiedWarm.reasons.some((reason) => reason.startsWith('warm_confirm_to_displacement_p95:missing_candidate')));
  assert.equal(unverifiedBaseline.verdict, 'unverified');
  assert.deepEqual(unverifiedBaseline.reasons, ['missing_baseline']);
  assert.equal(unverifiedCandidate.verdict, 'unverified');
  assert.deepEqual(unverifiedCandidate.reasons, ['missing_candidate']);
  assert.equal(unverifiedHook.verdict, 'unverified');
  assert.ok(unverifiedHook.reasons.includes('cold_nav_to_welcome_p95:missing_candidate'));
  assert.equal(perSample.verdict, 'pass');
  assert.equal(perSample.checks.find((check) => check.name === 'cold_post_entry_frame_p95').source, 'per_sample_p95');
});

test('probe source stays read-only and respects probe-policy red lines', () => {
  const source = readFileSync(PROBE, 'utf8');
  assert.doesNotMatch(source, /setTestTime/);
  assert.doesNotMatch(source, /new\s+PointLight/);
  assert.doesNotMatch(source, /dispatchEvent\s*\(/);
  assert.doesNotMatch(source, /force\s*[:=]\s*True/i);
  assert.doesNotMatch(source, /headless\s*[:=]\s*False/i);
  assert.doesNotMatch(source, /headless\s*=\s*False/i);
  assert.match(source, /"headless":\s*True/);
  assert.match(source, /def judge_first_visible_displacement/);
  assert.match(source, /def evaluate_admission/);
  assert.match(source, /Network\.setCacheDisabled/);
  assert.match(source, /Storage\.clearDataForOrigin/);
  assert.match(source, /service_workers/);
});
