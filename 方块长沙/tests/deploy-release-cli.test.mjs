import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildLiveSnapshotFromResponses,
  parseDeployArgs,
  resolveDeployPlan,
} from '../scripts/ops/deploy-release.mjs';
import {
  createReleaseManifest,
  verifyReleaseCompatibility,
} from '../src/core/release-contract.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEPLOY_CLI_PATH = path.join(PROJECT_ROOT, 'scripts', 'ops', 'deploy-release.mjs');
const PACKAGE_JSON_PATH = path.join(PROJECT_ROOT, 'package.json');

const SAMPLE_SHA256 = 'a'.repeat(64);
const SAMPLE_COMMIT = '0123456789abcdef0123456789abcdef01234567';

test('resolveDeployPlan blocks missing required parameters without hardcoded IP or key fallbacks', () => {
  assert.throws(
    () => resolveDeployPlan({ cliArgs: {}, config: null, env: {}, rootDir: PROJECT_ROOT }),
    (error) => {
      assert.match(error.message, /Missing required deployment configuration/i);
      assert.match(error.message, /sshHost/);
      assert.match(error.message, /sshKey/);
      assert.match(error.message, /webRoot/);
      assert.match(error.message, /appRoot/);
      assert.match(error.message, /baseUrl/);
      return true;
    }
  );

  // Missing only sshKey must still fail explicitly
  assert.throws(
    () =>
      resolveDeployPlan({
        cliArgs: parseDeployArgs([
          '--ssh-host',
          'deploy@host.example.invalid',
          '--web-root',
          '/srv/example-web',
          '--app-root',
          '/srv/example-app',
          '--base-url',
          'https://release.example.invalid',
        ]),
        config: null,
        env: {},
        rootDir: PROJECT_ROOT,
      }),
    /sshKey/
  );

  // CLI subprocess with clean env exits non-zero
  const cleanEnv = { ...process.env };
  for (const key of Object.keys(cleanEnv)) {
    if (key.startsWith('DEPLOY_')) delete cleanEnv[key];
  }
  const proc = spawnSync(process.execPath, [DEPLOY_CLI_PATH, '--dry-run'], {
    cwd: PROJECT_ROOT,
    env: cleanEnv,
    encoding: 'utf8',
  });
  assert.notEqual(proc.status, 0);
  assert.match(proc.stderr, /Missing required deployment configuration/i);
});

test('deploy-release.mjs source contains zero hardcoded IPv4 addresses or home SSH key paths', async () => {
  const source = await readFile(DEPLOY_CLI_PATH, 'utf8');
  assert.equal(/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(source), false, 'Must not hardcode IPv4 addresses');
  assert.equal(/\.ssh\/id_/i.test(source), false, 'Must not hardcode default SSH key paths');
});

test('configuration priority strictly follows CLI > config JSON > environment variables', () => {
  const env = {
    DEPLOY_SSH_HOST: 'env-user@env.example.invalid',
    DEPLOY_SSH_PORT: '2200',
    DEPLOY_SSH_KEY: '/keys/env.pem',
    DEPLOY_WEB_ROOT: '/srv/env-web',
    DEPLOY_APP_ROOT: '/srv/env-app',
    DEPLOY_BASE_URL: 'https://env.example.invalid',
    DEPLOY_SERVICES: 'env-svc',
  };

  const config = {
    sshHost: 'cfg-user@cfg.example.invalid',
    sshPort: 2222,
    sshKey: '/keys/cfg.pem',
    webRoot: '/srv/cfg-web',
    appRoot: '/srv/cfg-app',
    baseUrl: 'https://cfg.example.invalid',
    services: [{ name: 'account', unit: 'account.service', healthPath: '/api/account/health' }],
  };

  const cliArgs = parseDeployArgs([
    '--ssh-host=cli-user@cli.example.invalid',
    '--web-root',
    '/srv/cli-web',
    '--skip-build',
    '--dry-run',
    '--module',
    'account=server/account/account-service.mjs@1.2.0',
  ]);

  const plan = resolveDeployPlan({ cliArgs, config, env, rootDir: PROJECT_ROOT });

  // CLI wins over config & env
  assert.equal(plan.target.sshTarget, 'cli-user@cli.example.invalid');
  assert.equal(plan.target.webRoot, '/srv/cli-web');
  assert.equal(plan.skipBuild, true);
  assert.equal(plan.dryRun, true);

  // Config wins over env
  assert.equal(plan.target.sshPort, 2222);
  assert.equal(plan.target.sshKey, '/keys/cfg.pem');
  assert.equal(plan.target.appRoot, '/srv/cfg-app');
  assert.equal(plan.target.baseUrl, 'https://cfg.example.invalid');
  assert.equal(plan.target.buildInfoUrl, 'https://cfg.example.invalid/build-info.json');
  assert.equal(plan.services.length, 1);
  assert.equal(plan.services[0].name, 'account');
  assert.equal(plan.services[0].unit, 'account.service');
  assert.equal(plan.services[0].healthUrl, 'https://cfg.example.invalid/api/account/health');

  // Backend paths default to declared module entries when not explicitly overridden
  assert.deepEqual(plan.backendPaths, ['server/account/account-service.mjs']);
});

test('--dry-run prints full auditable 5-stage plan with zero disk writes and zero network side effects', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'deploy-release-dryrun-'));
  try {
    const configPath = path.join(tmpDir, 'deploy.config.json');
    const manifestOut = path.join(tmpDir, 'out', 'release-manifest.json');
    const config = {
      sshHost: 'deploy@release.example.invalid',
      sshKey: '/keys/example-release.pem',
      webRoot: '/srv/example/web',
      appRoot: '/srv/example/app',
      baseUrl: 'https://release.example.invalid',
      manifestOut,
      backendModules: [{ name: 'account', entry: 'server/account/account-service.mjs' }],
      services: [
        { name: 'account', unit: 'example-account.service', healthPath: '/api/account/health' },
        { name: 'city', unit: 'example-city.service', healthPath: '/api/city/health' },
      ],
    };
    await writeFile(configPath, JSON.stringify(config, null, 2), 'utf8');

    const proc = spawnSync(
      process.execPath,
      [DEPLOY_CLI_PATH, '--config', configPath, '--dry-run', '--json'],
      { cwd: PROJECT_ROOT, encoding: 'utf8' }
    );

    assert.equal(proc.status, 0, `Expected exit 0, stderr: ${proc.stderr}`);
    const payload = JSON.parse(proc.stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.dryRun, true);
    assert.ok(Array.isArray(payload.plan.steps));

    const stepIds = payload.plan.steps.map((s) => s.id);
    assert.deepEqual(stepIds, [
      'guard-architecture',
      'guard-repo',
      'build-frontend',
      'audit-static',
      'generate-release-manifest',
      'sync-frontend-dist',
      'sync-backend-modules',
      'restart-systemd-services',
      'verify-live-release',
    ]);

    // All remote steps must be marked skipped during dry-run
    for (const step of payload.plan.steps.filter((s) => s.remote)) {
      assert.equal(step.skipped, true, `Remote step ${step.id} should be skipped in dry-run`);
    }

    // Zero disk writes: manifestOut directory/file must not exist
    assert.equal(existsSync(manifestOut), false, '--dry-run must not write release-manifest.json');
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('buildLiveSnapshotFromResponses + verifyReleaseCompatibility detects matching state, version drift, and unhealthy services', () => {
  const manifest = createReleaseManifest({
    productVersion: '0.2.0',
    commit: SAMPLE_COMMIT,
    dirty: false,
    protocolRange: { min: 1, max: 2 },
    dbSchemaVersion: 3,
    frontend: {
      bundleFingerprint: 'fp-20261218-abc',
      cacheVersion: 'cache-v42',
    },
    modules: {
      account: {
        version: '0.2.0',
        sha256: SAMPLE_SHA256,
        entry: 'server/account/account-service.mjs',
      },
    },
    services: {
      account: {
        version: '0.2.0',
        commit: SAMPLE_COMMIT,
        dbSchemaVersion: 3,
        requiredCapabilities: { inviteOnly: true },
      },
      city: {
        version: '0.2.0',
        commit: SAMPLE_COMMIT,
        dbSchemaVersion: 3,
      },
    },
  });

  // 1. Consistent live responses pass compatibility check
  const okSnapshot = buildLiveSnapshotFromResponses({
    buildInfoResponse: {
      ok: true,
      status: 200,
      body: {
        commit: SAMPLE_COMMIT,
        productVersion: '0.2.0',
        bundleFingerprint: 'fp-20261218-abc',
        cacheVersion: 'cache-v42',
        modules: {
          account: { version: '0.2.0', sha256: SAMPLE_SHA256 },
        },
      },
    },
    serviceResponses: {
      account: {
        ok: true,
        status: 200,
        body: {
          ok: true,
          status: 'ok',
          serviceName: 'account',
          version: '0.2.0',
          commit: SAMPLE_COMMIT,
          protocolVersion: 1,
          dbSchemaVersion: 3,
          capabilities: { inviteOnly: true },
        },
      },
      city: {
        ok: true,
        status: 200,
        body: {
          ok: true,
          status: 'ok',
          serviceName: 'city',
          version: '0.2.0',
          commit: SAMPLE_COMMIT,
          protocolVersion: 2,
          dbSchemaVersion: 3,
        },
      },
    },
  });

  assert.equal(okSnapshot.probeErrors.length, 0);
  const okResult = verifyReleaseCompatibility({
    manifest,
    liveFrontend: okSnapshot.liveFrontend,
    liveServices: okSnapshot.liveServices,
    expectedDbPath: okSnapshot.expectedDbPath,
  });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.mismatches.length, 0);

  // 2. Version drift + stale cache + HTTP 503 unhealthy service must be caught
  const driftedSnapshot = buildLiveSnapshotFromResponses({
    buildInfoResponse: {
      ok: true,
      status: 200,
      body: {
        commit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        productVersion: '0.1.9',
        bundleFingerprint: 'fp-old',
        cacheVersion: 'cache-v41',
        modules: {
          account: { version: '0.2.0', sha256: SAMPLE_SHA256 },
        },
      },
    },
    serviceResponses: {
      account: {
        ok: true,
        status: 200,
        body: {
          ok: true,
          status: 'ok',
          serviceName: 'account',
          version: '0.1.9',
          commit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
          protocolVersion: 1,
          dbSchemaVersion: 2,
          capabilities: { inviteOnly: true },
        },
      },
      city: {
        ok: false,
        status: 503,
        body: { ok: true, status: 'ok' },
        error: 'Service Unavailable',
      },
    },
  });

  assert.equal(driftedSnapshot.probeErrors.length, 1);
  assert.equal(driftedSnapshot.probeErrors[0].scope, 'service:city');
  assert.equal(driftedSnapshot.liveServices.city.ok, false);

  const driftedResult = verifyReleaseCompatibility({
    manifest,
    liveFrontend: driftedSnapshot.liveFrontend,
    liveServices: driftedSnapshot.liveServices,
    expectedDbPath: driftedSnapshot.expectedDbPath,
  });
  assert.equal(driftedResult.ok, false);
  const codes = new Set(driftedResult.mismatches.map((m) => m.code));
  assert.ok(codes.has('FRONTEND_COMMIT_MISMATCH'));
  assert.ok(codes.has('FRONTEND_VERSION_MISMATCH'));
  assert.ok(codes.has('FRONTEND_BUNDLE_FINGERPRINT_MISMATCH'));
  assert.ok(codes.has('FRONTEND_STALE_CACHE'));
  assert.ok(codes.has('SERVICE_COMMIT_MISMATCH'));
  assert.ok(codes.has('SERVICE_VERSION_MISMATCH'));
  assert.ok(codes.has('DB_SCHEMA_VERSION_MISMATCH'));
  assert.ok(codes.has('SERVICE_UNHEALTHY'));
});

test('package.json is valid UTF-8 without BOM and wires verify (with UX guard) and verify:release (with r11 real walk)', async () => {
  const buf = await readFile(PACKAGE_JSON_PATH);
  assert.equal(
    buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf,
    false,
    'package.json must be UTF-8 without BOM'
  );

  const pkg = JSON.parse(buf.toString('utf8'));
  assert.equal(pkg.scripts['guard:architecture'], 'node scripts/guard/architecture-guard.mjs');
  assert.equal(pkg.scripts['release:manifest'], 'node scripts/ops/release-manifest.mjs');
  assert.equal(pkg.scripts['ops:invite'], 'node scripts/ops/issue-beta-invite.mjs');

  assert.equal(
    pkg.scripts.verify,
    'node scripts/guard/architecture-guard.mjs && npm test && npm run build && node scripts/guard/repo-guard.mjs --all && npm run perf:contract && node scripts/guard/ux-redline-guard.mjs'
  );
  assert.equal(
    pkg.scripts['verify:release'],
    `npm run verify && node -e "if (require('./dist/build-info.json').rawSourceVerified !== true) throw Error('Release requires verified raw OSM')" && npm run test:browser && python scripts/r11-real-walk.py`
  );
});
