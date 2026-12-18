import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RELEASE_MANIFEST_SCHEMA_VERSION,
  compareVersions,
  createReleaseManifest,
  formatServiceHealthPayload,
  isProtocolCompatible,
  verifyReleaseCompatibility,
} from '../src/core/release-contract.mjs';
import {
  computePathSha256,
  generateReleaseManifest,
} from '../scripts/ops/release-manifest.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(PROJECT_ROOT, 'scripts', 'ops', 'release-manifest.mjs');

const SAMPLE_SHA_A = 'a'.repeat(64);
const SAMPLE_SHA_B = 'b'.repeat(64);
const SAMPLE_SHA_C = 'c'.repeat(64);
const SAMPLE_COMMIT = '0123456789abcdef0123456789abcdef01234567';

test('createReleaseManifest supports open extensible modules and deep-freezes output', () => {
  const manifest = createReleaseManifest({
    productVersion: '0.2.0',
    commit: SAMPLE_COMMIT,
    dirty: false,
    protocolRange: { min: 1, max: 3 },
    dbSchemaVersion: 4,
    generatedAt: '2026-12-18T10:00:00.000Z',
    modules: {
      'core-contract': {
        version: '0.2.0',
        sha256: SAMPLE_SHA_A.toUpperCase(),
        entry: 'src/core/release-contract.mjs',
        testSuite: 'tests/release-manifest-contract.test.mjs',
      },
      'city:changsha': {
        version: '2026.12',
        sha256: SAMPLE_SHA_B,
        entry: 'cities/changsha',
        testSuite: ['tests/city-pack.test.mjs', 'tests/changsha-poi.test.mjs'],
        kind: 'city-pack',
      },
      'city:wuhan-experimental': {
        version: '0.1.0-alpha',
        sha256: SAMPLE_SHA_C,
        entry: 'cities/wuhan',
        testSuite: null,
        tags: ['experimental', 'riverfront'],
      },
    },
    services: {
      account: {
        requiredCapabilities: ['emailAuth', 'cityTicket'],
        expectedDbPath: '/var/lib/block-changsha/account.sqlite',
      },
      city: {
        dbSchemaVersion: null,
        requiredCapabilities: { roomSync: true },
      },
    },
    frontend: {
      bundleFingerprint: 'fp-20261218-abc',
      cacheVersion: 'sw-cache-20261218',
      target: 'public',
      enabledCities: ['changsha'],
      rawSourceVerified: true,
    },
  });

  assert.equal(manifest.schemaVersion, RELEASE_MANIFEST_SCHEMA_VERSION);
  assert.equal(manifest.modules['core-contract'].sha256, SAMPLE_SHA_A);
  assert.equal(manifest.modules['city:changsha'].kind, 'city-pack');
  assert.deepEqual(manifest.modules['city:wuhan-experimental'].tags, ['experimental', 'riverfront']);
  assert.equal(manifest.services.account.requiredCapabilities.emailAuth, true);
  assert.equal(manifest.services.city.dbSchemaVersion, null);

  // Verify deep freeze
  assert.equal(Object.isFrozen(manifest), true);
  assert.equal(Object.isFrozen(manifest.modules), true);
  assert.equal(Object.isFrozen(manifest.modules['city:changsha']), true);
  assert.equal(Object.isFrozen(manifest.modules['city:changsha'].testSuite), true);
  assert.equal(Object.isFrozen(manifest.protocolRange), true);
  assert.equal(Object.isFrozen(manifest.services.account.requiredCapabilities), true);
  assert.throws(() => {
    manifest.modules['core-contract'].version = '9.9.9';
  }, TypeError);
});

test('createReleaseManifest validates sha256, protocolRange and required fields', () => {
  assert.throws(
    () =>
      createReleaseManifest({
        productVersion: '',
        commit: SAMPLE_COMMIT,
      }),
    TypeError
  );

  assert.throws(
    () =>
      createReleaseManifest({
        productVersion: '0.1.0',
        commit: SAMPLE_COMMIT,
        protocolRange: { min: 3, max: 1 },
      }),
    RangeError
  );

  assert.throws(
    () =>
      createReleaseManifest({
        productVersion: '0.1.0',
        commit: SAMPLE_COMMIT,
        modules: {
          bad: {
            version: '1.0.0',
            sha256: 'not-a-valid-sha',
            entry: 'src/bad.mjs',
            testSuite: null,
          },
        },
      }),
    RangeError
  );
});

test('verifyReleaseCompatibility passes when frontend and backend services match manifest', () => {
  const manifest = createReleaseManifest({
    productVersion: '0.2.0',
    commit: SAMPLE_COMMIT,
    dirty: false,
    protocolRange: { min: '1.0.0', max: '1.5.0' },
    dbSchemaVersion: 3,
    modules: {
      'core-contract': {
        version: '0.2.0',
        sha256: SAMPLE_SHA_A,
        entry: 'src/core/release-contract.mjs',
        testSuite: 'tests/release-manifest-contract.test.mjs',
      },
    },
    services: {
      account: {
        requiredCapabilities: ['emailAuth', 'cityTicket'],
        expectedDbPath: '/srv/data/account-prod.sqlite',
      },
      city: {
        dbSchemaVersion: null,
        requiredCapabilities: { roomSync: true, voiceChat: false },
      },
    },
    frontend: {
      bundleFingerprint: 'bundle-fp-001',
      cacheVersion: 'sw-v100',
    },
  });

  const accountHealth = formatServiceHealthPayload({
    serviceName: 'account',
    version: '0.2.0',
    commit: SAMPLE_COMMIT,
    protocolVersion: '1.2.0',
    dbSchemaVersion: 3,
    capabilities: { emailAuth: true, cityTicket: true },
    dbTarget: '/srv/data/account-prod.sqlite',
  });

  const cityHealth = formatServiceHealthPayload({
    serviceName: 'city',
    version: '0.2.0',
    commit: SAMPLE_COMMIT,
    protocolVersion: '1.2.0',
    dbSchemaVersion: null,
    capabilities: { roomSync: true, voiceChat: false },
  });

  const result = verifyReleaseCompatibility({
    manifest,
    liveFrontend: {
      version: '0.2.0',
      commit: SAMPLE_COMMIT,
      dirty: false,
      bundleFingerprint: 'bundle-fp-001',
      cacheVersion: 'sw-v100',
      protocolVersion: '1.2.0',
      modules: {
        'core-contract': { version: '0.2.0', sha256: SAMPLE_SHA_A },
      },
    },
    liveServices: {
      account: accountHealth,
      city: cityHealth,
    },
    expectedDbPath: {
      account: '/srv/data/account-prod.sqlite',
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.mismatches, []);
  assert.deepEqual(result.warnings, []);
});

test('verifyReleaseCompatibility catches version drift, stale cache, wrong DB, protocol mismatch, and disabled capabilities', () => {
  const manifest = createReleaseManifest({
    productVersion: '0.2.0',
    commit: SAMPLE_COMMIT,
    dirty: false,
    protocolRange: { min: 2, max: 3 },
    dbSchemaVersion: 5,
    modules: {
      'city:changsha': {
        version: '0.2.0',
        sha256: SAMPLE_SHA_B,
        entry: 'cities/changsha',
        testSuite: 'tests/city.test.mjs',
      },
    },
    services: {
      account: {
        requiredCapabilities: ['emailAuth', 'cityTicket'],
      },
      city: {
        dbSchemaVersion: null,
        requiredCapabilities: ['roomSync'],
      },
    },
    frontend: {
      bundleFingerprint: 'fp-new',
      cacheVersion: 'sw-new',
    },
  });

  const result = verifyReleaseCompatibility({
    manifest,
    liveFrontend: {
      version: '0.1.9',
      commit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      bundleFingerprint: 'fp-old',
      cacheVersion: 'sw-old',
      protocolVersion: 1,
      modules: {
        'city:changsha': { version: '0.2.0', sha256: SAMPLE_SHA_C },
      },
    },
    liveServices: {
      account: {
        ok: true,
        status: 'ok',
        serviceName: 'account',
        version: '0.1.9',
        commit: 'ffffffffffffffffffffffffffffffffffffffff',
        protocolVersion: 4,
        dbSchemaVersion: 4,
        dbPath: 'C:\\data\\staging\\account-staging.sqlite',
        capabilities: { emailAuth: true, cityTicket: false },
      },
      // city service intentionally omitted to verify SERVICE_MISSING
    },
    expectedDbPath: {
      account: 'C:\\data\\prod\\account-prod.sqlite',
    },
  });

  assert.equal(result.ok, false);
  const codes = new Set(result.mismatches.map((m) => m.code));
  assert.equal(codes.has('FRONTEND_COMMIT_MISMATCH'), true);
  assert.equal(codes.has('FRONTEND_VERSION_MISMATCH'), true);
  assert.equal(codes.has('FRONTEND_BUNDLE_FINGERPRINT_MISMATCH'), true);
  assert.equal(codes.has('FRONTEND_STALE_CACHE'), true);
  assert.equal(codes.has('FRONTEND_PROTOCOL_INCOMPATIBLE'), true);
  assert.equal(codes.has('MODULE_SHA256_MISMATCH'), true);
  assert.equal(codes.has('SERVICE_COMMIT_MISMATCH'), true);
  assert.equal(codes.has('SERVICE_VERSION_MISMATCH'), true);
  assert.equal(codes.has('SERVICE_PROTOCOL_INCOMPATIBLE'), true);
  assert.equal(codes.has('DB_SCHEMA_VERSION_MISMATCH'), true);
  assert.equal(codes.has('DB_PATH_MISMATCH'), true);
  assert.equal(codes.has('CAPABILITY_DISABLED'), true);
  assert.equal(codes.has('SERVICE_MISSING'), true);
});

test('formatServiceHealthPayload preserves backward-compatible ok:true and strips secrets & full paths', () => {
  const payload = formatServiceHealthPayload({
    serviceName: 'account',
    version: '0.2.0',
    commit: SAMPLE_COMMIT,
    protocolVersion: 2,
    dbSchemaVersion: 5,
    status: 'ok',
    dbTarget: 'C:\\Users\\admin\\secrets\\prod-account.sqlite',
    dbPathFingerprint: 'ABCDEF0123456789',
    capabilities: {
      emailAuth: true,
      cityTicket: true,
      jwt_secret: 'super-secret-value',
      apiKey: 'sk-1234567890',
      authToken: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature',
      dbConnectionString: 'postgres://user:pass@10.0.0.1:5432/prod',
      normalFieldWithJwtValue: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.sig1234',
      normalFieldWithUnixPath: '/etc/shadow/secret.key',
      normalFieldWithWinPath: 'D:\\secrets\\private.pem',
      nested: {
        region: 'changsha-cn',
        private_key: '-----BEGIN PRIVATE KEY-----abc',
      },
    },
  });

  // Backward compatibility
  assert.equal(payload.ok, true);
  assert.equal(payload.status, 'ok');
  assert.equal(payload.serviceName, 'account');
  assert.equal(payload.dbTarget, 'prod-account.sqlite');
  assert.equal(payload.dbPathFingerprint, 'abcdef0123456789');
  assert.equal(payload.capabilities.emailAuth, true);
  assert.equal(payload.capabilities.nested.region, 'changsha-cn');

  // Zero secret/path leakage
  const serialized = JSON.stringify(payload);
  assert.equal(serialized.includes('super-secret-value'), false);
  assert.equal(serialized.includes('sk-1234567890'), false);
  assert.equal(serialized.includes('Bearer'), false);
  assert.equal(serialized.includes('eyJhbGci'), false);
  assert.equal(serialized.includes('postgres://'), false);
  assert.equal(serialized.includes('/etc/shadow'), false);
  assert.equal(serialized.includes('C:\\\\Users\\\\admin'), false);
  assert.equal(serialized.includes('D:\\\\secrets'), false);
  assert.equal(serialized.includes('BEGIN PRIVATE KEY'), false);

  // Degraded status sets ok: false
  const degraded = formatServiceHealthPayload({
    serviceName: 'city',
    version: '0.2.0',
    commit: SAMPLE_COMMIT,
    protocolVersion: 2,
    status: 'degraded',
  });
  assert.equal(degraded.ok, false);
  assert.equal(degraded.status, 'degraded');
});

test('version helpers compare numeric and semver protocol versions accurately', () => {
  assert.equal(compareVersions(1, 2), -1);
  assert.equal(compareVersions('1.2.0', '1.2'), 0);
  assert.equal(compareVersions('2.0.0', '1.9.9'), 1);
  assert.equal(isProtocolCompatible('1.3.0', { min: '1.0.0', max: '2.0.0' }), true);
  assert.equal(isProtocolCompatible('2.1.0', { min: '1.0.0', max: '2.0.0' }), false);
});

test('independent module SHA-256 hashing isolates per-module changes', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'block-cs-release-hash-'));
  try {
    const modADir = path.join(tmpDir, 'mod-a');
    const modBFile = path.join(tmpDir, 'mod-b.mjs');
    await mkdir(modADir, { recursive: true });
    await writeFile(path.join(modADir, 'index.mjs'), 'export const a = 1;\n', 'utf8');
    await writeFile(modBFile, 'export const b = 2;\n', 'utf8');

    const hashA1 = await computePathSha256(modADir);
    const hashB1 = await computePathSha256(modBFile);

    // Mutate only mod-a
    await writeFile(path.join(modADir, 'index.mjs'), 'export const a = 2;\n', 'utf8');
    const hashA2 = await computePathSha256(modADir);
    const hashB2 = await computePathSha256(modBFile);

    assert.notEqual(hashA1, hashA2);
    assert.equal(hashB1, hashB2);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('CLI --generate and --verify end-to-end loop in os.tmpdir()', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'block-cs-release-cli-'));
  try {
    const fakeRepo = path.join(tmpDir, 'repo');
    await mkdir(path.join(fakeRepo, 'src', 'core'), { recursive: true });
    await mkdir(path.join(fakeRepo, 'cities', 'changsha'), { recursive: true });
    await mkdir(path.join(fakeRepo, 'dist'), { recursive: true });

    await writeFile(
      path.join(fakeRepo, 'package.json'),
      JSON.stringify({ name: 'fake-block', version: '0.3.0' }, null, 2),
      'utf8'
    );
    await writeFile(
      path.join(fakeRepo, 'src', 'core', 'mod.mjs'),
      'export const coreVersion = 1;\n',
      'utf8'
    );
    await writeFile(
      path.join(fakeRepo, 'cities', 'changsha', 'manifest.json'),
      JSON.stringify({ id: 'changsha', packVersion: 2 }),
      'utf8'
    );
    await writeFile(
      path.join(fakeRepo, 'dist', 'build-info.json'),
      JSON.stringify({
        version: '0.3.0',
        commit: SAMPLE_COMMIT,
        bundleFingerprint: 'fp-e2e-001',
        cacheVersion: 'sw-e2e-001',
        target: 'public',
        enabledCities: ['changsha'],
        rawSourceVerified: true,
      }),
      'utf8'
    );

    const servicesJsonPath = path.join(tmpDir, 'services.json');
    await writeFile(
      servicesJsonPath,
      JSON.stringify({
        account: {
          requiredCapabilities: ['emailAuth', 'cityTicket'],
          expectedDbPath: '/var/lib/block-changsha/account.sqlite',
        },
        city: {
          dbSchemaVersion: null,
          requiredCapabilities: ['roomSync'],
        },
      }),
      'utf8'
    );

    const manifestOutPath = path.join(tmpDir, 'out', 'release-manifest.json');

    // 1. Run CLI --generate
    const genStdout = execFileSync(
      process.execPath,
      [
        CLI_PATH,
        '--generate',
        '--root',
        fakeRepo,
        '--commit',
        SAMPLE_COMMIT,
        '--clean',
        '--protocol-min',
        '1',
        '--protocol-max',
        '2',
        '--db-schema-version',
        '3',
        '--module',
        'core=src/core/mod.mjs@0.3.0#tests/core.test.mjs',
        '--module',
        'city:changsha=cities/changsha@2.0.0#tests/city.test.mjs',
        '--services-json',
        servicesJsonPath,
        '--out',
        manifestOutPath,
      ],
      { encoding: 'utf8' }
    );
    assert.match(genStdout, /Generated/);

    const generatedManifest = JSON.parse(await readFile(manifestOutPath, 'utf8'));
    assert.equal(generatedManifest.schemaVersion, RELEASE_MANIFEST_SCHEMA_VERSION);
    assert.equal(generatedManifest.productVersion, '0.3.0');
    assert.equal(generatedManifest.commit, SAMPLE_COMMIT);
    assert.equal(generatedManifest.frontend.bundleFingerprint, 'fp-e2e-001');
    assert.equal(generatedManifest.frontend.cacheVersion, 'sw-e2e-001');
    assert.match(generatedManifest.modules.core.sha256, /^[0-9a-f]{64}$/);
    assert.match(generatedManifest.modules['city:changsha'].sha256, /^[0-9a-f]{64}$/);

    // 2. Run CLI --verify with compatible live snapshot (exit code 0)
    const goodLivePath = path.join(tmpDir, 'live-good.json');
    await writeFile(
      goodLivePath,
      JSON.stringify({
        liveFrontend: {
          version: '0.3.0',
          commit: SAMPLE_COMMIT,
          bundleFingerprint: 'fp-e2e-001',
          cacheVersion: 'sw-e2e-001',
          protocolVersion: 2,
          modules: {
            core: {
              version: '0.3.0',
              sha256: generatedManifest.modules.core.sha256,
            },
            'city:changsha': {
              version: generatedManifest.modules['city:changsha'].version,
              sha256: generatedManifest.modules['city:changsha'].sha256,
            },
          },
        },
        liveServices: {
          account: formatServiceHealthPayload({
            serviceName: 'account',
            version: '0.3.0',
            commit: SAMPLE_COMMIT,
            protocolVersion: 2,
            dbSchemaVersion: 3,
            capabilities: { emailAuth: true, cityTicket: true },
            dbTarget: '/var/lib/block-changsha/account.sqlite',
          }),
          city: formatServiceHealthPayload({
            serviceName: 'city',
            version: '0.3.0',
            commit: SAMPLE_COMMIT,
            protocolVersion: 2,
            dbSchemaVersion: null,
            capabilities: { roomSync: true },
          }),
        },
      }),
      'utf8'
    );

    const verifyOkOut = execFileSync(
      process.execPath,
      [CLI_PATH, '--verify', '--manifest', manifestOutPath, '--live-json', goodLivePath],
      { encoding: 'utf8' }
    );
    assert.match(verifyOkOut, /\[release-manifest\] OK/);

    // 3. Run CLI --verify with incompatible live snapshot (non-zero exit code + itemized reasons)
    const badLivePath = path.join(tmpDir, 'live-bad.json');
    await writeFile(
      badLivePath,
      JSON.stringify({
        liveFrontend: {
          version: '0.3.0',
          commit: SAMPLE_COMMIT,
          bundleFingerprint: 'fp-stale',
          cacheVersion: 'sw-stale',
          protocolVersion: 2,
        },
        liveServices: {
          account: {
            ...formatServiceHealthPayload({
              serviceName: 'account',
              version: '0.3.0',
              commit: '1111111111111111111111111111111111111111',
              protocolVersion: 9,
              dbSchemaVersion: 2,
              capabilities: { emailAuth: true, cityTicket: false },
            }),
            dbPath: '/var/lib/block-changsha/wrong-dev.sqlite',
          },
          city: formatServiceHealthPayload({
            serviceName: 'city',
            version: '0.3.0',
            commit: SAMPLE_COMMIT,
            protocolVersion: 2,
            dbSchemaVersion: null,
            capabilities: { roomSync: true },
          }),
        },
      }),
      'utf8'
    );

    let failedExitCode = 0;
    let failedStderr = '';
    try {
      execFileSync(
        process.execPath,
        [CLI_PATH, '--verify', '--manifest', manifestOutPath, '--live-json', badLivePath],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      );
    } catch (error) {
      failedExitCode = error.status;
      failedStderr = String(error.stderr ?? '');
    }

    assert.notEqual(failedExitCode, 0);
    assert.match(failedStderr, /FRONTEND_BUNDLE_FINGERPRINT_MISMATCH/);
    assert.match(failedStderr, /FRONTEND_STALE_CACHE/);
    assert.match(failedStderr, /SERVICE_COMMIT_MISMATCH/);
    assert.match(failedStderr, /SERVICE_PROTOCOL_INCOMPATIBLE/);
    assert.match(failedStderr, /DB_SCHEMA_VERSION_MISMATCH/);
    assert.match(failedStderr, /DB_PATH_MISMATCH/);
    assert.match(failedStderr, /CAPABILITY_DISABLED/);

    // Also test programmatic generateReleaseManifest directly with modulesConfig
    const directManifest = await generateReleaseManifest({
      rootDir: fakeRepo,
      commit: SAMPLE_COMMIT,
      dirty: false,
      modulesConfig: {
        'custom-plugin': {
          entry: 'src/core/mod.mjs',
          version: '1.0.0',
          testSuite: 'tests/custom.test.mjs',
        },
      },
      includeAutoBuildInfo: false,
    });
    assert.equal(directManifest.modules['custom-plugin'].version, '1.0.0');
    assert.equal(directManifest.frontend, undefined);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('verifyReleaseCompatibility rejects empty, null, or omitted liveFrontend.modules and strips camelCase secrets', () => {
  const manifest = createReleaseManifest({
    productVersion: '0.2.0',
    commit: SAMPLE_COMMIT,
    dirty: false,
    modules: {
      core: { version: '1.0.0', sha256: SAMPLE_SHA_A, entry: 'src/core/release-contract.mjs' },
    },
    services: {},
    protocolRange: { min: 1, max: 2 },
    dbSchemaVersion: 3,
    generatedAt: '2026-12-18T12:00:00.000Z',
  });

  for (const badModules of [{}, null, undefined]) {
    const liveFrontend = { commit: SAMPLE_COMMIT, version: '0.2.0' };
    if (badModules !== undefined) liveFrontend.modules = badModules;
    const res = verifyReleaseCompatibility({ manifest, liveFrontend, liveServices: {} });
    assert.equal(res.ok, false, `Expected ok=false when liveFrontend.modules=${String(badModules)}`);
    assert.ok(res.mismatches.some((m) => m.code === 'MODULE_MISSING' && m.scope === 'frontend.modules.core'));
  }

  const health = formatServiceHealthPayload({
    serviceName: 'account',
    version: '0.2.0',
    commit: SAMPLE_COMMIT,
    protocolVersion: 2,
    capabilities: {
      accessToken: 'super-secret-token',
      accountDbPath: '/var/lib/block-world/account.sqlite',
      safeFlag: true,
    },
  });
  assert.equal(health.ok, true);
  assert.equal('accessToken' in health.capabilities, false);
  assert.equal('accountDbPath' in health.capabilities, false);
  assert.equal(health.capabilities.safeFlag, true);
});
