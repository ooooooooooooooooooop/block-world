import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildRemoteCleanupScript,
  ensureDistReleaseManifest,
  resolvePhase2EntryFiles,
} from '../scripts/ops/deploy-incremental.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '..');
const DEFAULTS_PATH = path.join(REPO_ROOT, 'scripts', 'ops', 'deploy-defaults.json');
const DEPLOY_CLI = path.join(REPO_ROOT, 'scripts', 'ops', 'deploy-incremental.mjs');
const FAST_GATE_CORE = path.join(REPO_ROOT, 'scripts', 'lib', 'fast-gate-core.py');

test('deploy-defaults.json has required non-sensitive metadata and zero private key content', () => {
  const rawBuf = fs.readFileSync(DEFAULTS_PATH);
  // UTF-8 without BOM
  assert.ok(!(rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf), 'must not have UTF-8 BOM');
  const raw = rawBuf.toString('utf8');
  assert.ok(!/PRIVATE KEY|ssh-ed25519\s+AAAA|BEGIN OPENSSH/i.test(raw), 'must not contain key material');

  const cfg = JSON.parse(raw);
  assert.equal(cfg.sshUser, 'ubuntu');
  assert.equal(cfg.sshHost, '129.146.35.57');
  assert.equal(cfg.defaultKeyName, 'oci_phoenix_ed25519');
  assert.equal(cfg.fallbackKeyName, 'oracle_phoenix');
  assert.equal(cfg.webRoot, '/var/www/block-world');
  assert.equal(cfg.appRoot, '/opt/block-world');
  assert.equal(cfg.baseUrl, 'https://play.wurank.top');
  assert.deepEqual(cfg.services, ['block-world-account.service', 'block-world-city.service']);
  assert.deepEqual(cfg.preserveFiles, ['privacy.html']);
});

test('deploy-incremental.mjs --dry-run succeeds on valid dist fixture and fails on invalid dist', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-deploy-test-'));
  try {
    const validDist = path.join(tmpRoot, 'valid-dist');
    fs.mkdirSync(validDist, { recursive: true });
    fs.writeFileSync(path.join(validDist, 'index.html'), '<html></html>', 'utf8');
    fs.writeFileSync(path.join(validDist, 'styles.css'), 'body{}', 'utf8');
    fs.writeFileSync(
      path.join(validDist, 'build-info.json'),
      JSON.stringify({ version: '0.3.0', commit: 'abc123', dirty: false, rawSourceVerified: true }),
      'utf8',
    );

    const okRes = spawnSync(process.execPath, [DEPLOY_CLI, '--dry-run', '--dist', validDist], {
      encoding: 'utf8',
    });
    assert.equal(okRes.status, 0, `expected exit 0, got ${okRes.status}: ${okRes.stderr}`);
    const plan = JSON.parse(okRes.stdout);
    assert.equal(plan.mode, 'dry-run');
    assert.deepEqual(plan.preserveFiles, ['privacy.html']);
    assert.deepEqual(plan.services, ['block-world-account.service', 'block-world-city.service']);
    assert.equal(plan.webRoot, '/var/www/block-world');
    assert.equal(plan.appRoot, '/opt/block-world');
    assert.deepEqual(plan.entryFiles, ['index.html', 'styles.css', 'build-info.json']);
    assert.equal(plan.phases.length, 3);

    // Dirty build without --allow-dirty must fail non-zero
    const dirtyDist = path.join(tmpRoot, 'dirty-dist');
    fs.mkdirSync(dirtyDist, { recursive: true });
    fs.writeFileSync(path.join(dirtyDist, 'index.html'), '<html></html>', 'utf8');
    fs.writeFileSync(path.join(dirtyDist, 'styles.css'), 'body{}', 'utf8');
    fs.writeFileSync(
      path.join(dirtyDist, 'build-info.json'),
      JSON.stringify({ version: '0.3.0', dirty: true, rawSourceVerified: true }),
      'utf8',
    );
    const dirtyRes = spawnSync(process.execPath, [DEPLOY_CLI, '--dry-run', '--dist', dirtyDist], {
      encoding: 'utf8',
    });
    assert.notEqual(dirtyRes.status, 0, 'dirty build must fail without --allow-dirty');

    // Missing dist dir must fail non-zero
    const missingDist = path.join(tmpRoot, 'non-existent-dist');
    const badRes = spawnSync(process.execPath, [DEPLOY_CLI, '--dry-run', '--dist', missingDist], {
      encoding: 'utf8',
    });
    assert.notEqual(badRes.status, 0, 'invalid --dist must fail non-zero');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('fast-gate-core.py --self-test passes positive and all negative anti-false-positive cases', () => {
  const res = spawnSync('python', ['-B', FAST_GATE_CORE, '--self-test'], { encoding: 'utf8' });
  assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stderr}`);
  const summary = JSON.parse(res.stdout);
  assert.equal(summary.all_passed, true);
  assert.ok(summary.total >= 13, `expected >=13 self-test cases, got ${summary.total}`);
  assert.equal(summary.passed_count, summary.total);
});

test('fast-gate-profiles.json is valid UTF-8 without BOM and defines r15 and r16 profiles', () => {
  const profilesPath = path.join(REPO_ROOT, 'scripts', 'lib', 'fast-gate-profiles.json');
  const rawBuf = fs.readFileSync(profilesPath);
  assert.ok(!(rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf), 'must not have UTF-8 BOM');
  const data = JSON.parse(rawBuf.toString('utf8'));
  assert.equal(data.schema_version, 1);
  assert.equal(data.profiles.r15.required_stages.length, 16);
  assert.ok(data.profiles.r16.required_stages.length >= 9);
});

test('fast-gate-core.py --audit-report rejects historical R15 v6 (exit 2) and v7 (exit 2 with drift defects)', () => {
  const distDir = path.join(REPO_ROOT, 'dist');
  const v6Report = path.resolve(REPO_ROOT, '..', '研究资料', 'artifacts', 'r15-upgrade-20261223', 'fast-gate-v6', 'r15-fast-gate-report.json');
  const v7Report = path.resolve(REPO_ROOT, '..', '研究资料', 'artifacts', 'r15-upgrade-20261223', 'fast-gate-v7', 'r15-fast-gate-report.json');

  const v6Res = spawnSync('python', ['-B', FAST_GATE_CORE, '--audit-report', v6Report, '--dist', distDir, '--profile', 'r15'], { encoding: 'utf8' });
  assert.equal(v6Res.status, 2, `expected v6 exit 2, got ${v6Res.status}: ${v6Res.stdout}\n${v6Res.stderr}`);
  const v6Out = JSON.parse(v6Res.stdout);
  assert.equal(v6Out.ok, false);
  assert.ok(v6Out.defects.some((d) => d.path === '$.dist_digest'));
  assert.ok(v6Out.defects.some((d) => d.path === '$.route_digest'));

  const v7Res = spawnSync('python', ['-B', FAST_GATE_CORE, '--audit-report', v7Report, '--dist', distDir, '--profile', 'r15'], { encoding: 'utf8' });
  assert.equal(v7Res.status, 2, `expected v7 exit 2 (missing strict bool partial_run + digest drift), got ${v7Res.status}: ${v7Res.stdout}\n${v7Res.stderr}`);
  const v7Out = JSON.parse(v7Res.stdout);
  assert.equal(v7Out.ok, false);
  assert.ok(v7Out.defects.some((d) => d.code === 'PARTIAL_RUN_TYPE_ERROR'));
  assert.ok(v7Out.defects.some((d) => d.code === 'DIST_DIGEST_DRIFT' || d.code === 'ROUTE_DIGEST_DRIFT'));
});

function makeFoodOrderSample() {
  return {
    balance_before: 8,
    balance_after: 2,
    dist_before_walk: 25,
    dist_after_walk: 4,
    auto_walk_started: true,
    action_source: 'locator',
    far_check: {
      nav_target_id: 'commerce:pozi-tofu',
      buy_disabled: true,
      has_far_reason: true,
      has_guide_btn: true,
      nav_clicked: true,
    },
    near_check: { baba_selected: true, buy_enabled: true },
  };
}

test('fast-gate-core.py --audit-report accepts matching live dist report (exit 0) and rejects boundary failures', () => {
  const distDir = path.join(REPO_ROOT, 'dist');
  const profilesPath = path.join(REPO_ROOT, 'scripts', 'lib', 'fast-gate-profiles.json');
  const profiles = JSON.parse(fs.readFileSync(profilesPath, 'utf8')).profiles;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-audit-test-'));
  try {
    // Compute live digests from current real dist via python helper
    const pyDigestScript = [
      'import importlib.util, json, sys',
      `spec = importlib.util.spec_from_file_location("fgc", ${JSON.stringify(FAST_GATE_CORE)})`,
      'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
      `d = m.compute_dist_digest(${JSON.stringify(distDir)})`,
      `r = m.compute_route_digest(${JSON.stringify(distDir)})`,
      'print(json.dumps({"dist_digest": {"combined_sha256": d["combined_sha256"], "file_count": d["file_count"]}, "route_digest": {"combined_sha256": r["combined_sha256"], "file_count": r["file_count"]}}))',
    ].join('\n');
    const digRes = spawnSync('python', ['-B', '-c', pyDigestScript], { encoding: 'utf8' });
    assert.equal(digRes.status, 0, digRes.stderr);
    const digests = JSON.parse(digRes.stdout);

    const stages = {};
    for (const key of profiles.r16.required_stages) {
      stages[key] = { passed: true };
    }
    stages.food_order.sample = makeFoodOrderSample();
    stages.food_order.elapsed_ms = 0;
    stages.gpu_d3d11.renderer = 'ANGLE (NVIDIA, RTX 5080 Direct3D11)';
    stages.desktop_point_lights.pointLights = 0;
    stages.mobile_point_lights.pointLights = 0;
    stages.dist_integrity.dist_digest = digests.dist_digest;
    stages.dist_integrity.route_digest = digests.route_digest;

    const goodReport = {
      profile: 'r16',
      all_passed: true,
      partial_run: false,
      partial_only: [],
      runtime_errors: [],
      dist_digest: digests.dist_digest,
      route_digest: digests.route_digest,
      stages,
    };
    const goodPath = path.join(tmpRoot, 'good-r16.json');
    fs.writeFileSync(goodPath, JSON.stringify(goodReport), 'utf8');

    const okRes = spawnSync('python', ['-B', FAST_GATE_CORE, '--audit-report', goodPath, '--dist', distDir, '--profile', 'r16'], { encoding: 'utf8' });
    assert.equal(okRes.status, 0, `expected exit 0, got ${okRes.status}: ${okRes.stdout}\n${okRes.stderr}`);
    const okOut = JSON.parse(okRes.stdout);
    assert.equal(okOut.ok, true);
    assert.equal(okOut.defect_count, 0);
    assert.equal(typeof okOut.elapsed_ms, 'number');

    // partial_run: true -> exit 1
    const partialPath = path.join(tmpRoot, 'partial.json');
    fs.writeFileSync(partialPath, JSON.stringify({ ...goodReport, partial_run: true }), 'utf8');
    const partialRes = spawnSync('python', ['-B', FAST_GATE_CORE, '--audit-report', partialPath, '--dist', distDir, '--profile', 'r16'], { encoding: 'utf8' });
    assert.equal(partialRes.status, 1, `expected partial exit 1, got ${partialRes.status}`);

    // missing required stage -> exit 2
    const missingStages = { ...stages };
    delete missingStages.gpu_d3d11;
    const missingPath = path.join(tmpRoot, 'missing-stage.json');
    fs.writeFileSync(missingPath, JSON.stringify({ ...goodReport, stages: missingStages }), 'utf8');
    const missingRes = spawnSync('python', ['-B', FAST_GATE_CORE, '--audit-report', missingPath, '--dist', distDir, '--profile', 'r16'], { encoding: 'utf8' });
    assert.equal(missingRes.status, 2, `expected missing stage exit 2, got ${missingRes.status}`);

    // unknown profile -> exit 2
    const unknownRes = spawnSync('python', ['-B', FAST_GATE_CORE, '--audit-report', goodPath, '--dist', distDir, '--profile', 'no-such-profile'], { encoding: 'utf8' });
    assert.equal(unknownRes.status, 2, `expected unknown profile exit 2, got ${unknownRes.status}`);

    // empty dist dir -> exit 2
    const emptyDist = path.join(tmpRoot, 'empty-dist');
    fs.mkdirSync(emptyDist, { recursive: true });
    const emptyRes = spawnSync('python', ['-B', FAST_GATE_CORE, '--audit-report', goodPath, '--dist', emptyDist, '--profile', 'r16'], { encoding: 'utf8' });
    assert.equal(emptyRes.status, 2, `expected empty dist exit 2, got ${emptyRes.status}`);

    // reserved field override in build_final_report raises ValueError
    const overridePy = [
      'import importlib.util, sys',
      `spec = importlib.util.spec_from_file_location("fgc", ${JSON.stringify(FAST_GATE_CORE)})`,
      'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
      'try:',
      '    m.build_final_report({"dist_integrity": {"passed": False}}, ("dist_integrity",), None, None, extra={"all_passed": True})',
      '    sys.exit(0)',
      'except ValueError:',
      '    sys.exit(42)',
    ].join('\n');
    const ovRes = spawnSync('python', ['-B', '-c', overridePy], { encoding: 'utf8' });
    assert.equal(ovRes.status, 42, `expected ValueError exit 42, got ${ovRes.status}: ${ovRes.stderr}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('deploy-incremental.mjs rejects real deploy without --report and rejects removed --skip-report-audit', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-deploy-neg-'));
  try {
    const validDist = path.join(tmpRoot, 'valid-dist');
    fs.mkdirSync(validDist, { recursive: true });
    fs.writeFileSync(path.join(validDist, 'index.html'), '<html></html>', 'utf8');
    fs.writeFileSync(path.join(validDist, 'styles.css'), 'body{}', 'utf8');
    fs.writeFileSync(
      path.join(validDist, 'build-info.json'),
      JSON.stringify({ version: '0.3.0', commit: 'abc123', dirty: false, rawSourceVerified: true }),
      'utf8',
    );

    const noReportRes = spawnSync(process.execPath, [DEPLOY_CLI, '--dist', validDist], {
      encoding: 'utf8',
    });
    assert.notEqual(noReportRes.status, 0, 'real deploy without --report must fail non-zero');
    assert.match(noReportRes.stderr, /--report/, 'error should mention missing --report');

    const bypassRes = spawnSync(
      process.execPath,
      [DEPLOY_CLI, '--dist', validDist, '--skip-report-audit'],
      { encoding: 'utf8' },
    );
    assert.notEqual(bypassRes.status, 0, '--skip-report-audit must be rejected');
    assert.match(bypassRes.stderr, /Unknown argument: --skip-report-audit/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('fast-gate-core.py --audit-report rejects Codex 6-in-1 malformed report and each defect individually', () => {
  const distDir = path.join(REPO_ROOT, 'dist');
  const profilesPath = path.join(REPO_ROOT, 'scripts', 'lib', 'fast-gate-profiles.json');
  const profiles = JSON.parse(fs.readFileSync(profilesPath, 'utf8')).profiles;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-audit-codex6-'));
  try {
    const pyDigestScript = [
      'import importlib.util, json',
      `spec = importlib.util.spec_from_file_location("fgc", ${JSON.stringify(FAST_GATE_CORE)})`,
      'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
      `d = m.compute_dist_digest(${JSON.stringify(distDir)})`,
      `r = m.compute_route_digest(${JSON.stringify(distDir)})`,
      'print(json.dumps({"dist_digest": {"combined_sha256": d["combined_sha256"], "file_count": d["file_count"]}, "route_digest": {"combined_sha256": r["combined_sha256"], "file_count": r["file_count"]}}))',
    ].join('\n');
    const digRes = spawnSync('python', ['-B', '-c', pyDigestScript], { encoding: 'utf8' });
    assert.equal(digRes.status, 0, digRes.stderr);
    const digests = JSON.parse(digRes.stdout);

    function makeValid() {
      const stages = {};
      for (const key of profiles.r16.required_stages) {
        stages[key] = { passed: true };
      }
      stages.food_order.sample = makeFoodOrderSample();
      stages.food_order.elapsed_ms = 1;
      stages.gpu_d3d11.renderer = 'ANGLE (NVIDIA, RTX 5080 Direct3D11)';
      stages.desktop_point_lights.pointLights = 0;
      stages.mobile_point_lights.pointLights = 0;
      stages.dist_integrity.dist_digest = digests.dist_digest;
      stages.dist_integrity.route_digest = digests.route_digest;
      return {
        profile: 'r16',
        all_passed: true,
        partial_run: false,
        partial_only: [],
        runtime_errors: [],
        dist_digest: digests.dist_digest,
        route_digest: digests.route_digest,
        stages,
      };
    }

    function runAudit(name, reportObj) {
      const p = path.join(tmpRoot, `${name}.json`);
      fs.writeFileSync(p, JSON.stringify(reportObj), 'utf8');
      const res = spawnSync(
        'python',
        ['-B', FAST_GATE_CORE, '--audit-report', p, '--dist', distDir, '--profile', 'r16'],
        { encoding: 'utf8' },
      );
      return { status: res.status, out: JSON.parse(res.stdout) };
    }

    // Combined 6-in-1 counterexample
    const combined = makeValid();
    combined.profile = 'r15';
    combined.all_passed = false;
    combined.partial_run = 'true';
    combined.stages.desktop_point_lights.pointLights = '9';
    delete combined.stages.mobile_point_lights.pointLights;
    delete combined.stages.dist_integrity.dist_digest;
    delete combined.stages.dist_integrity.route_digest;
    const cRes = runAudit('combined-6in1', combined);
    assert.equal(cRes.status, 2);
    const codes = new Set(cRes.out.defects.map((d) => d.code));
    assert.ok(codes.has('PROFILE_MISMATCH'));
    assert.ok(codes.has('ALL_PASSED_FALSE'));
    assert.ok(codes.has('PARTIAL_RUN_TYPE_ERROR'));
    assert.ok(codes.has('POINT_LIGHT_INVALID'));
    assert.ok(codes.has('STAGE_DIGEST_MISSING'));

    // Individual checks
    for (const [name, mutate, status, code, suffix] of [
      ['missing-sample', stage => delete stage.sample, 2, 'NEEDS_RERUN', ''],
      ['bad-source', stage => { stage.sample.action_source = 1; }, 2, 'EVIDENCE_TYPE_ERROR', '.action_source'],
      ['no-charge', stage => { stage.sample.balance_after = 8; }, 1, 'EVIDENCE_CHECK_FAILED', '.balance_after'],
    ]) {
      const report = makeValid();
      mutate(report.stages.food_order);
      const result = runAudit(name, report);
      assert.equal(result.status, status, name);
      assert.equal(result.out.ok, false, name);
      assert.deepEqual(result.out.defects.map(d => [d.code, d.path]),
        [[code, '$.stages.food_order.sample' + suffix], ['VERDICT_CONTRADICTION', '$.all_passed']], name);
    }

    const rProfile = makeValid(); rProfile.profile = 'r15';
    assert.equal(runAudit('ind-profile', rProfile).status, 2);

    const rAllFalse = makeValid(); rAllFalse.all_passed = false;
    assert.equal(runAudit('ind-all-false', rAllFalse).status, 1);

    const rPartialStr = makeValid(); rPartialStr.partial_run = 'true';
    assert.equal(runAudit('ind-partial-str', rPartialStr).status, 2);

    const rDesktopPl = makeValid(); rDesktopPl.stages.desktop_point_lights.pointLights = '9';
    assert.equal(runAudit('ind-desktop-pl-str', rDesktopPl).status, 2);

    const rMobilePl = makeValid(); delete rMobilePl.stages.mobile_point_lights.pointLights;
    assert.equal(runAudit('ind-mobile-pl-missing', rMobilePl).status, 2);

    const rDiMissing = makeValid(); delete rDiMissing.stages.dist_integrity.dist_digest; delete rDiMissing.stages.dist_integrity.route_digest;
    assert.equal(runAudit('ind-di-missing', rDiMissing).status, 2);

    const rStageBoolStr = makeValid(); rStageBoolStr.stages.gpu_d3d11.passed = 'true';
    assert.equal(runAudit('ind-stage-passed-str', rStageBoolStr).status, 2);

    // P0-2a: missing profile and profile=null must be rejected (exit 2, PROFILE_MISMATCH)
    const rMissingProfile = makeValid(); delete rMissingProfile.profile;
    const missingProfileRes = runAudit('ind-missing-profile', rMissingProfile);
    assert.equal(missingProfileRes.status, 2);
    assert.equal(missingProfileRes.out.ok, false);
    assert.ok(missingProfileRes.out.defects.some((d) => d.code === 'PROFILE_MISMATCH'));

    const rNullProfile = makeValid(); rNullProfile.profile = null;
    const nullProfileRes = runAudit('ind-null-profile', rNullProfile);
    assert.equal(nullProfileRes.status, 2);
    assert.equal(nullProfileRes.out.ok, false);
    assert.ok(nullProfileRes.out.defects.some((d) => d.code === 'PROFILE_MISMATCH'));

    // P0-2b: negative desktop pointLights=-1 must be rejected (exit 2, POINT_LIGHT_INVALID)
    const rNegPl = makeValid(); rNegPl.stages.desktop_point_lights.pointLights = -1;
    const negPlRes = runAudit('ind-neg-desktop-pl', rNegPl);
    assert.equal(negPlRes.status, 2);
    assert.equal(negPlRes.out.ok, false);
    assert.ok(negPlRes.out.defects.some((d) => d.code === 'POINT_LIGHT_INVALID'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('deploy-incremental.mjs excludes preserveFiles from uploadFiles/entryFiles and guards remote prune script', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-deploy-preserve-'));
  try {
    const dist = path.join(tmpRoot, 'dist');
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, 'index.html'), '<html></html>', 'utf8');
    fs.writeFileSync(path.join(dist, 'styles.css'), 'body{}', 'utf8');
    fs.writeFileSync(path.join(dist, 'privacy.html'), '<html>privacy</html>', 'utf8');
    fs.writeFileSync(
      path.join(dist, 'build-info.json'),
      JSON.stringify({ version: '0.3.0', commit: 'abc123', dirty: false, rawSourceVerified: true }),
      'utf8',
    );

    const res = spawnSync(process.execPath, [DEPLOY_CLI, '--dry-run', '--dist', dist], {
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stderr}`);
    const plan = JSON.parse(res.stdout);
    assert.ok(!plan.uploadFiles.includes('privacy.html'), 'uploadFiles must exclude privacy.html');
    assert.ok(!plan.entryFiles.includes('privacy.html'), 'entryFiles must exclude privacy.html');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const src = fs.readFileSync(DEPLOY_CLI, 'utf8');
  assert.match(src, /test -r "\$keep_file" -a -s "\$keep_file" \|\| exit 1/, 'prune script must verify keep_file is readable and non-empty and exit 1');
  assert.match(src, /grep -Fxq "\$bn" "\$keep_file" \|\| rc=\$\?/, 'prune script must capture grep exit code');
  assert.match(src, /"\$rc" -eq 1/, 'prune script must only delete on grep exit 1');
  assert.match(src, /exit "\$rc"/, 'prune script must abort on grep error exit >= 2');
  assert.match(src, /\[A-Za-z0-9_-\]\{8\}/, 'prune script must filter by hash bundle naming pattern');
});

test('buildRemoteCleanupScript real Bash behavior: aborts on empty manifest and prunes only stale hash bundles', () => {
  const bashCandidates = ['C:\\Program Files\\Git\\bin\\bash.exe', 'bash'];
  const bashBin = bashCandidates.find((bin) => {
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    return probe.status === 0;
  });
  assert.ok(bashBin, 'Git Bash must be available for real Bash behavior test');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-prune-bash-'));
  try {
    const bundlesDir = path.join(tmpRoot, 'bundles');
    fs.mkdirSync(bundlesDir, { recursive: true });
    fs.writeFileSync(path.join(bundlesDir, 'app-12345678.js'), 'app', 'utf8');
    fs.writeFileSync(path.join(bundlesDir, 'keep-12345678.js'), 'keep', 'utf8');
    fs.writeFileSync(path.join(bundlesDir, 'old-87654321.js'), 'old', 'utf8');
    fs.writeFileSync(path.join(bundlesDir, 'README.txt'), 'readme', 'utf8');

    const toPosix = (p) => p.replace(/\\/g, '/');
    const bundlesPosix = toPosix(bundlesDir);

    // Counterexample 1: empty manifest file must exit non-zero and never emit WOULD_REMOVE
    const emptyKeep = path.join(tmpRoot, 'empty-keep.txt');
    fs.writeFileSync(emptyKeep, '', 'utf8');
    const emptyScript = `set -euo pipefail\n${buildRemoteCleanupScript({
      bundlesDir: `'${bundlesPosix}'`,
      keepFile: `'${toPosix(emptyKeep)}'`,
      rmCmd: 'echo WOULD_REMOVE',
    })}`;
    const emptyRes = spawnSync(bashBin, ['-c', emptyScript], { encoding: 'utf8' });
    assert.notEqual(emptyRes.status, 0, `empty manifest must exit non-zero, got ${emptyRes.status}`);
    assert.equal(
      (emptyRes.stdout.match(/WOULD_REMOVE/g) || []).length,
      0,
      `empty manifest must not mark any file for removal, stdout: ${emptyRes.stdout}`,
    );

    // Counterexample 2: normal manifest keeping keep-12345678.js and app-12345678.js
    const normalKeep = path.join(tmpRoot, 'normal-keep.txt');
    fs.writeFileSync(normalKeep, 'keep-12345678.js\napp-12345678.js\n', 'utf8');
    const normalScript = `set -euo pipefail\n${buildRemoteCleanupScript({
      bundlesDir: `'${bundlesPosix}'`,
      keepFile: `'${toPosix(normalKeep)}'`,
      rmCmd: 'echo WOULD_REMOVE',
    })}`;
    const normalRes = spawnSync(bashBin, ['-c', normalScript], { encoding: 'utf8' });
    assert.equal(normalRes.status, 0, `normal manifest must exit 0, got ${normalRes.status}: ${normalRes.stderr}`);
    const removedLines = normalRes.stdout
      .split(/\r?\n/)
      .filter((line) => line.startsWith('WOULD_REMOVE '));
    assert.equal(removedLines.length, 1, `expected exactly 1 removal, got: ${normalRes.stdout}`);
    assert.match(removedLines[0], /old-87654321\.js$/);
    assert.ok(!normalRes.stdout.includes('keep-12345678.js'), 'must not remove keep-12345678.js');
    assert.ok(!normalRes.stdout.includes('README.txt'), 'must not remove README.txt');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ensureDistReleaseManifest generates on missing/mismatch/invalid, skips when up-to-date, and leaves --dry-run non-destructive', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-release-manifest-sync-'));
  try {
    const distDir = path.join(tmpRoot, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<html></html>', 'utf8');
    fs.writeFileSync(path.join(distDir, 'styles.css'), 'body{}', 'utf8');
    const buildInfo = {
      version: '0.8.3',
      commit: '11223344556677889900aabbccddeeff00112233',
      dirty: false,
      rawSourceVerified: true,
      target: 'official',
      enabledCities: ['changsha'],
    };
    fs.writeFileSync(path.join(distDir, 'build-info.json'), JSON.stringify(buildInfo), 'utf8');

    // --dry-run must NOT create dist/release-manifest.json and must keep plan.entryFiles exact
    const dryRes = spawnSync(process.execPath, [DEPLOY_CLI, '--dry-run', '--dist', distDir], {
      encoding: 'utf8',
    });
    assert.equal(dryRes.status, 0, `expected exit 0, got ${dryRes.status}: ${dryRes.stderr}`);
    const plan = JSON.parse(dryRes.stdout);
    assert.deepEqual(plan.entryFiles, ['index.html', 'styles.css', 'build-info.json']);
    assert.equal(fs.existsSync(path.join(distDir, 'release-manifest.json')), false, '--dry-run must not write release-manifest.json');

    // Before generation, Phase 2 list has only ENTRY_FILES
    assert.deepEqual(
      resolvePhase2EntryFiles(distDir, plan.entryFiles, plan.preserveFiles),
      ['index.html', 'styles.css', 'build-info.json'],
    );

    // 1. Missing -> generates release-manifest.json
    const gen1 = ensureDistReleaseManifest(distDir, buildInfo);
    assert.equal(gen1.generated, true);
    assert.equal(gen1.reason, 'missing');
    assert.equal(fs.existsSync(gen1.manifestPath), true);
    const manifest1 = JSON.parse(fs.readFileSync(gen1.manifestPath, 'utf8'));
    assert.equal(manifest1.productVersion, buildInfo.version);
    assert.equal(manifest1.commit, buildInfo.commit);
    assert.equal(manifest1.dirty, false);
    assert.equal(manifest1.frontend?.target, 'official');
    assert.equal(manifest1.frontend?.rawSourceVerified, true);

    // After generation, Phase 2 atomic replace list includes release-manifest.json while plan.entryFiles stays unchanged
    assert.deepEqual(
      resolvePhase2EntryFiles(distDir, plan.entryFiles, plan.preserveFiles),
      ['index.html', 'styles.css', 'build-info.json', 'release-manifest.json'],
    );
    assert.deepEqual(
      resolvePhase2EntryFiles(distDir, plan.entryFiles, ['privacy.html', 'release-manifest.json']),
      ['index.html', 'styles.css', 'build-info.json'],
    );

    // 2. Up-to-date -> skips regeneration
    const sentinel = { ...manifest1, _sentinel: 'keep-me' };
    fs.writeFileSync(gen1.manifestPath, JSON.stringify(sentinel), 'utf8');
    const gen2 = ensureDistReleaseManifest(distDir, buildInfo);
    assert.equal(gen2.generated, false);
    assert.equal(gen2.reason, 'up-to-date');
    assert.equal(JSON.parse(fs.readFileSync(gen1.manifestPath, 'utf8'))._sentinel, 'keep-me');

    // 3. Mismatched commit -> regenerates
    fs.writeFileSync(
      gen1.manifestPath,
      JSON.stringify({ ...manifest1, commit: '0000000000000000000000000000000000000000' }),
      'utf8',
    );
    const gen3 = ensureDistReleaseManifest(distDir, buildInfo);
    assert.equal(gen3.generated, true);
    assert.equal(gen3.reason, 'mismatch');
    assert.equal(JSON.parse(fs.readFileSync(gen1.manifestPath, 'utf8')).commit, buildInfo.commit);

    // 4. Mismatched version -> regenerates
    fs.writeFileSync(
      gen1.manifestPath,
      JSON.stringify({ ...manifest1, productVersion: '0.0.1' }),
      'utf8',
    );
    const gen4 = ensureDistReleaseManifest(distDir, buildInfo);
    assert.equal(gen4.generated, true);
    assert.equal(gen4.reason, 'mismatch');
    assert.equal(JSON.parse(fs.readFileSync(gen1.manifestPath, 'utf8')).productVersion, buildInfo.version);

    // 5. Malformed JSON -> regenerates
    fs.writeFileSync(gen1.manifestPath, '{broken json', 'utf8');
    const gen5 = ensureDistReleaseManifest(distDir, buildInfo);
    assert.equal(gen5.generated, true);
    assert.equal(gen5.reason, 'invalid');
    assert.equal(JSON.parse(fs.readFileSync(gen1.manifestPath, 'utf8')).commit, buildInfo.commit);

    // 6. Boundary fault: missing commit/version in build-info.json -> throws
    assert.throws(
      () => ensureDistReleaseManifest(distDir, { version: '0.8.3', commit: '' }),
      /non-empty version and commit/,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
