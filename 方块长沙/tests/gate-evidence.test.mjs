import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const CORE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'lib', 'fast-gate-core.py');

function sha256Hex(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function createFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-evidence-test-'));
  const distDir = path.join(dir, 'dist');
  fs.mkdirSync(path.join(distDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(distDir, 'data'), { recursive: true });

  const distFiles = {
    'index.html': '<html></html>',
    'styles.css': 'body{}',
    'build-info.json': '{"dirty":false}',
    'src/main.js': 'console.log(1);',
  };
  for (const [rel, text] of Object.entries(distFiles)) {
    fs.writeFileSync(path.join(distDir, rel), text, 'utf8');
  }
  const routeFileRel = 'data/graph.json';
  const routeText = '{"nodes":[]}';
  fs.writeFileSync(path.join(distDir, routeFileRel), routeText, 'utf8');

  // Aligned with compute_dist_digest in scripts/lib/fast-gate-core.py
  const distNames = Object.keys(distFiles).sort();
  const hDist = crypto.createHash('sha256');
  for (const name of distNames) {
    hDist.update(`${name}:${sha256Hex(distFiles[name])}\n`, 'utf8');
  }
  const distDigest = { combined_sha256: hDist.digest('hex'), file_count: distNames.length };

  // Aligned with compute_route_digest in scripts/lib/fast-gate-core.py
  const hRoute = crypto.createHash('sha256');
  hRoute.update(`${routeFileRel}:${sha256Hex(routeText)}\n`, 'utf8');
  const routeDigest = { combined_sha256: hRoute.digest('hex'), file_count: 1 };

  const requiredStages = [
    'dist_integrity',
    'gpu_d3d11',
    'desktop_point_lights',
    'mobile_point_lights',
    'food_order',
  ];

  const strictProfile = {
    schema_version: 1,
    profiles: {
      'r16-strict': {
        description: 'Temporary strict WP-C test profile',
        required_stages: requiredStages,
        required_dist_files: ['index.html', 'styles.css', 'build-info.json'],
        rules: {
          require_hardware_gpu: true,
          require_zero_runtime_errors: true,
          max_point_lights: 0,
          forbid_partial_run: true,
          require_top_level_digests: true,
          require_stage_digest_match: true,
          evidence_version: 'r16.v2',
          stage_evidence: {
            food_order: 'food_order',
          },
        },
      },
      'r16-legacy': {
        description: 'Temporary legacy profile without evidence_version',
        required_stages: requiredStages,
        required_dist_files: ['index.html', 'styles.css', 'build-info.json'],
        rules: {
          require_hardware_gpu: true,
          require_zero_runtime_errors: true,
          max_point_lights: 0,
          forbid_partial_run: true,
          require_top_level_digests: true,
          require_stage_digest_match: true,
        },
      },
    },
  };

  const profilesPath = path.join(dir, 'profiles.json');
  fs.writeFileSync(profilesPath, JSON.stringify(strictProfile, null, 2), 'utf8');

  function makeValidReport(profileId = 'r16-strict') {
    return {
      profile: profileId,
      all_passed: true,
      passed: true,
      partial_run: false,
      partial_only: [],
      missing_keys: [],
      failed_keys: [],
      runtime_errors: [],
      dist_digest: distDigest,
      route_digest: routeDigest,
      digest_errors: [],
      stages: {
        dist_integrity: {
          passed: true,
          dist_digest: distDigest,
          route_digest: routeDigest,
        },
        gpu_d3d11: {
          passed: true,
          renderer: 'ANGLE (NVIDIA, RTX 5080 Direct3D11)',
        },
        desktop_point_lights: { passed: true, pointLights: 0 },
        mobile_point_lights: { passed: true, pointLights: 0 },
        food_order: {
          passed: true,
          sample: {
            balance_before: 8,
            balance_after: 2,
            dist_before_walk: 25.4,
            dist_after_walk: 4.2,
            auto_walk_started: true,
            action_source: 'locator',
            far_check: {
              nav_target_id: 'commerce:pozi-tofu',
              buy_disabled: true,
              has_far_reason: true,
              has_guide_btn: true,
              nav_clicked: true,
            },
            near_check: {
              baba_selected: true,
              buy_enabled: true,
            },
          },
        },
      },
    };
  }

  function runAudit(reportContent, profileId = 'r16-strict') {
    const reportPath = path.join(dir, `report-${crypto.randomUUID()}.json`);
    const raw = typeof reportContent === 'string' ? reportContent : JSON.stringify(reportContent);
    fs.writeFileSync(reportPath, raw, 'utf8');
    const proc = spawnSync(
      'python',
      ['-B', CORE_SCRIPT, '--audit-report', reportPath, '--dist', distDir, '--profile', profileId, '--profiles', profilesPath],
      { encoding: 'utf8', cwd: REPO_ROOT }
    );
    const parsed = JSON.parse(proc.stdout);
    return { status: proc.status, result: parsed };
  }

  function cleanup() {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { makeValidReport, runAudit, cleanup, profilesPath };
}

test('WP-C positive: valid full food_order report passes strict profile', () => {
  const fx = createFixture();
  try {
    const { status, result } = fx.runAudit(fx.makeValidReport('r16-strict'), 'r16-strict');
    assert.equal(status, 0);
    assert.equal(result.ok, true);
    assert.equal(result.defect_count, 0);
  } finally {
    fx.cleanup();
  }
});

test('5000-digit JSON integers produce structured report and profile parse errors', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);
  const raw = '{"value":' + '9'.repeat(5000) + '}';
  const badReport = fx.runAudit(raw);
  fs.writeFileSync(fx.profilesPath, raw);
  const badProfile = fx.runAudit(fx.makeValidReport());
  for (const { status, result } of [badReport, badProfile]) {
    assert.equal(status, 2);
    assert.ok(result.defects.some(d => d.code === 'REPORT_INVALID_JSON'));
  }
});

test('Python evidence details safely represent 10**5000', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);
  const proc = spawnSync('python', ['-B', '-c', `
import json, runpy, sys
core = runpy.run_path(sys.argv[1])
stage = json.load(sys.stdin)
stage["sample"]["balance_before"] = 10**5000
defects = []
core["_validate_food_order_evidence"](stage, "food_order", defects)
print(json.dumps(defects))
`, CORE_SCRIPT], { encoding: 'utf8', input: JSON.stringify(fx.makeValidReport().stages.food_order) });
  assert.equal(proc.status, 0, proc.stderr);
  assert.ok(JSON.parse(proc.stdout).some(d => d.code === 'EVIDENCE_TYPE_ERROR' &&
    d.path.endsWith('.balance_before') && d.severity_exit === 2));
});

test('action_source distinguishes wrong types from invalid strings', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);
  for (const value of [null, 123, 'js']) {
    const report = fx.makeValidReport();
    report.stages.food_order.sample.action_source = value;
    const { status, result } = fx.runAudit(report);
    assert.equal(status, value === 'js' ? 1 : 2);
    assert.deepEqual(result.defects.filter(d => d.path.endsWith('.action_source')).map(d => d.code),
      [value === 'js' ? 'EVIDENCE_CHECK_FAILED' : 'EVIDENCE_TYPE_ERROR']);
  }
});

test('WP-C negative: 10**350 balance returns structured EVIDENCE_TYPE_ERROR', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);
  const raw = JSON.stringify(fx.makeValidReport('r16-strict'))
    .replace('"balance_before":8', '"balance_before":' + (10n ** 350n).toString());
  const { status, result } = fx.runAudit(raw);
  assert.equal(status, 2);
  assert.ok(result.defects.some(d => d.code === 'EVIDENCE_TYPE_ERROR' && d.path.endsWith('.balance_before')));
});

test('WP-C negative: missing near_check.buy_enabled requires rerun', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);
  const report = fx.makeValidReport('r16-strict');
  delete report.stages.food_order.sample.near_check.buy_enabled;
  const { status, result } = fx.runAudit(report);
  assert.equal(status, 2);
  assert.ok(result.defects.some(d => d.code === 'NEEDS_RERUN' && d.path.endsWith('.near_check.buy_enabled')));
});

test('WP-C negative: deleting dist_before_walk returns NEEDS_RERUN and non-zero', () => {
  const fx = createFixture();
  try {
    const report = fx.makeValidReport('r16-strict');
    report.all_passed = true;
    report.passed = true;
    delete report.stages.food_order.sample.dist_before_walk;
    const { status, result } = fx.runAudit(report, 'r16-strict');
    assert.notEqual(status, 0);
    assert.ok(result.defects.some((d) => d.code === 'NEEDS_RERUN'));
  } finally {
    fx.cleanup();
  }
});

test('WP-C negative: forged deduction (8 -> 3) is rejected', () => {
  const fx = createFixture();
  try {
    const report = fx.makeValidReport('r16-strict');
    report.all_passed = true;
    report.passed = true;
    report.stages.food_order.sample.balance_after = 3;
    const { status, result } = fx.runAudit(report, 'r16-strict');
    assert.notEqual(status, 0);
    assert.ok(result.defects.some((d) => d.code === 'EVIDENCE_CHECK_FAILED'));
  } finally {
    fx.cleanup();
  }
});

test('WP-C negative: wrong nav_target_id is rejected', () => {
  const fx = createFixture();
  try {
    const report = fx.makeValidReport('r16-strict');
    report.all_passed = true;
    report.passed = true;
    report.stages.food_order.sample.far_check.nav_target_id = 'commerce:wrong-shop';
    const { status, result } = fx.runAudit(report, 'r16-strict');
    assert.notEqual(status, 0);
    assert.ok(result.defects.some((d) => d.code === 'EVIDENCE_CHECK_FAILED'));
  } finally {
    fx.cleanup();
  }
});

test('WP-C negative: NaN and Infinity numeric values are rejected', () => {
  const fx = createFixture();
  try {
    const report = fx.makeValidReport('r16-strict');
    const rawNan = JSON.stringify(report).replace('"dist_before_walk":25.4', '"dist_before_walk":NaN');
    const resNan = fx.runAudit(rawNan, 'r16-strict');
    assert.notEqual(resNan.status, 0);
    assert.ok(resNan.result.defects.some((d) => d.code === 'EVIDENCE_TYPE_ERROR'));

    const rawInf = JSON.stringify(report).replace('"dist_after_walk":4.2', '"dist_after_walk":Infinity');
    const resInf = fx.runAudit(rawInf, 'r16-strict');
    assert.notEqual(resInf.status, 0);
    assert.ok(resInf.result.defects.some((d) => d.code === 'EVIDENCE_TYPE_ERROR'));
  } finally {
    fx.cleanup();
  }
});

test('WP-C negative: number/bool mixing (auto_walk_started: 1, balance_before: true) is rejected', () => {
  const fx = createFixture();
  try {
    const rep1 = fx.makeValidReport('r16-strict');
    rep1.stages.food_order.sample.auto_walk_started = 1;
    const res1 = fx.runAudit(rep1, 'r16-strict');
    assert.notEqual(res1.status, 0);
    assert.ok(res1.result.defects.some((d) => d.code === 'EVIDENCE_TYPE_ERROR'));

    const rep2 = fx.makeValidReport('r16-strict');
    rep2.stages.food_order.sample.balance_before = true;
    const res2 = fx.runAudit(rep2, 'r16-strict');
    assert.notEqual(res2.status, 0);
    assert.ok(res2.result.defects.some((d) => d.code === 'EVIDENCE_TYPE_ERROR'));
  } finally {
    fx.cleanup();
  }
});

test('WP-C negative: wrong action_source is rejected', () => {
  const fx = createFixture();
  try {
    const report = fx.makeValidReport('r16-strict');
    report.stages.food_order.sample.action_source = 'eval_shortcut';
    const { status, result } = fx.runAudit(report, 'r16-strict');
    assert.notEqual(status, 0);
    assert.ok(result.defects.some((d) => d.code === 'EVIDENCE_CHECK_FAILED'));
  } finally {
    fx.cleanup();
  }
});

test('WP-C negative: legacy sample missing fields returns NEEDS_RERUN and ignores self-reported version downgrade', () => {
  const fx = createFixture();
  try {
    const report = fx.makeValidReport('r16-strict');
    report.evidence_version = 'r16.v1'; // attempt to downgrade
    report.stages.food_order = { passed: true }; // legacy stage with no sample
    const { status, result } = fx.runAudit(report, 'r16-strict');
    assert.notEqual(status, 0);
    assert.ok(result.defects.some((d) => d.code === 'NEEDS_RERUN'));
  } finally {
    fx.cleanup();
  }
});

test('WP-C compat: legacy profile without evidence_version still passes fixture without sample', () => {
  const fx = createFixture();
  try {
    const report = fx.makeValidReport('r16-legacy');
    report.stages.food_order = { passed: true };
    const { status, result } = fx.runAudit(report, 'r16-legacy');
    assert.equal(status, 0);
    assert.equal(result.ok, true);
  } finally {
    fx.cleanup();
  }
});
