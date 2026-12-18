import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAccountHttpServer } from '../server/account/account-http.mjs';
import { createAccountService } from '../server/account/account-service.mjs';
import { CITY_PROTOCOL_VERSION } from '../server/city/city-gateway.mjs';
import { listenCity } from '../server/city/start-city.mjs';
import {
  createReleaseManifest,
  verifyReleaseCompatibility,
} from '../src/core/release-contract.mjs';

const PKG_VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

const CITY_FIXTURE = {
  cityId: 'changsha',
  packVersion: '1.0.0',
  networkHash: 'ab'.repeat(32),
};

async function startAccountFixture(t, { serviceOptions = {}, serverOptions = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'block-world-health-account-'));
  const dbPath = join(dir, 'prod-account.sqlite');
  const service = createAccountService({ dbPath, ...serviceOptions });
  const server = createAccountHttpServer({
    service,
    allowedOrigins: ['https://play.example.test'],
    dbPath,
    ...serverOptions,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    try {
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
    } finally {
      service.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    dbPath,
    service,
  };
}

async function startCityFixture(t, options = {}) {
  const { publicKey } = generateKeyPairSync('ed25519');
  const entry = await listenCity({
    port: 0,
    directory: { changsha: CITY_FIXTURE },
    enabledCities: 'changsha',
    expectedAudience: 'wss://play.example.test/city',
    publicKeyPem: publicKey,
    allowedOrigins: ['https://play.example.test'],
    ...options,
  });
  t.after(() => entry.close());
  return {
    base: `http://127.0.0.1:${entry.port}`,
    entry,
  };
}

test('account /v1/health exposes release contract metadata without leaking full DB paths or secrets', async t => {
  const emailSecret = 'super-secret-email-hmac-key-0123456789abcdef';
  const resendApiKey = 're_live_secret_api_key_9876543210';
  const googleClientSecret = 'GOCSPX-secret-google-oauth-value';
  const oauthStateSecret = 'super-secret-oauth-state-key-abcdef012345';

  const account = await startAccountFixture(t, {
    serviceOptions: {
      mode: 'invite',
      cap: 200,
      email: {
        apiKey: resendApiKey,
        from: 'auth@example.test',
        secret: emailSecret,
      },
      oauth: {
        publicOrigin: 'https://play.example.test',
        stateSecret: oauthStateSecret,
        google: {
          clientId: 'google-client-id',
          clientSecret: googleClientSecret,
        },
      },
    },
    serverOptions: {
      commit: '1234567890abcdef1234567890abcdef12345678',
    },
  });

  const res = await fetch(`${account.base}/v1/health`);
  assert.equal(res.status, 200);
  const health = await res.json();
  const rawJson = JSON.stringify(health);

  assert.equal(health.ok, true);
  assert.equal(health.status, 'ok');
  assert.equal(health.serviceName, 'account');
  assert.equal(health.version, PKG_VERSION);
  assert.equal(health.commit, '1234567890abcdef1234567890abcdef12345678');
  assert.equal(health.protocolVersion, 1);
  assert.equal(health.dbSchemaVersion, 1);
  assert.equal(health.dbTarget, 'prod-account.sqlite');
  assert.equal(health.capabilities.emailAuth, true);
  assert.equal(health.capabilities.emailCodeEnabled, true);
  assert.equal(health.capabilities.registrationMode, 'invite');
  assert.equal(health.capabilities.inviteMode, true);
  assert.equal(health.capabilities.oauthGoogle, true);
  assert.equal(health.capabilities.oauthGithub, false);

  // Ensure no full filesystem paths or secret values ever appear in /v1/health
  assert.equal(Object.hasOwn(health, 'dbPath'), false);
  assert.equal(rawJson.includes(account.dbPath), false);
  assert.equal(/[A-Za-z]:\\/.test(rawJson), false);
  assert.equal(/\/(?:var|etc|home|Users|tmp)\//i.test(rawJson), false);
  for (const secret of [emailSecret, resendApiKey, googleClientSecret, oauthStateSecret]) {
    assert.equal(rawJson.includes(secret), false);
  }

  // Runtime capability changes are reflected immediately
  account.service.configureRegistration({ mode: 'open', cap: 200 });
  const updated = await (await fetch(`${account.base}/v1/health`)).json();
  assert.equal(updated.capabilities.registrationMode, 'open');
  assert.equal(updated.capabilities.inviteMode, false);
});

test('account /v1/health strips POSIX and Windows directory prefixes from ACCOUNT_DB_PATH', async t => {
  const previousDbPath = process.env.ACCOUNT_DB_PATH;
  t.after(() => {
    if (previousDbPath === undefined) delete process.env.ACCOUNT_DB_PATH;
    else process.env.ACCOUNT_DB_PATH = previousDbPath;
  });

  for (const [rawPath, expectedTarget] of [
    ['/var/lib/block-world/account-prod.sqlite', 'account-prod.sqlite'],
    ['C:\\srv\\block-world\\secrets\\account-win.sqlite', 'account-win.sqlite'],
  ]) {
    process.env.ACCOUNT_DB_PATH = rawPath;
    const account = await startAccountFixture(t, {
      serverOptions: {
        dbPath: undefined,
        dbTarget: undefined,
        commit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
    });
    const health = await (await fetch(`${account.base}/v1/health`)).json();
    const rawJson = JSON.stringify(health);
    assert.equal(health.dbTarget, expectedTarget);
    assert.equal(rawJson.includes('/var/lib/'), false);
    assert.equal(rawJson.includes('C:\\'), false);
    assert.equal(rawJson.includes('secrets'), false);
  }
});

test('city /health exposes release contract metadata without leaking outbox paths and keeps /city 426', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'block-world-health-city-'));
  const outboxPath = join(dir, 'city-outbox.json');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const city = await startCityFixture(t, {
    allowGuests: true,
    managedRooms: { createEnabled: true },
    outboxPath,
    commit: 'fedcba0987654321fedcba0987654321fedcba09',
  });

  const res = await fetch(`${city.base}/health`);
  assert.equal(res.status, 200);
  const health = await res.json();
  const rawJson = JSON.stringify(health);

  assert.equal(health.ok, true);
  assert.equal(health.status, 'ok');
  assert.equal(health.serviceName, 'city');
  assert.equal(health.version, PKG_VERSION);
  assert.equal(health.commit, 'fedcba0987654321fedcba0987654321fedcba09');
  assert.equal(health.protocolVersion, CITY_PROTOCOL_VERSION);
  assert.equal(health.dbSchemaVersion, null);
  assert.equal(health.capabilities.managedRooms, true);
  assert.equal(health.capabilities.managedRoomsCreate, true);
  assert.equal(health.capabilities.allowGuests, true);
  assert.equal(health.capabilities.outboxEnabled, true);
  assert.deepEqual(health.capabilities.enabledCities, ['changsha']);

  assert.equal(rawJson.includes(outboxPath), false);
  assert.equal(/[A-Za-z]:\\/.test(rawJson), false);
  assert.equal(/\/(?:var|etc|home|Users|tmp)\//i.test(rawJson), false);

  // Backward-compatible non-health routes remain intact
  const upgradeRes = await fetch(`${city.base}/city`);
  assert.equal(upgradeRes.status, 426);
  assert.deepEqual(await upgradeRes.json(), { ok: false });

  const notFoundRes = await fetch(`${city.base}/not-a-route`);
  assert.equal(notFoundRes.status, 404);
  assert.deepEqual(await notFoundRes.json(), { ok: false });
});

test('live account and city /health payloads pass verifyReleaseCompatibility end-to-end', async t => {
  const releaseCommit = '0123456789abcdef0123456789abcdef01234567';
  const account = await startAccountFixture(t, {
    serviceOptions: {
      mode: 'invite',
      email: {
        apiKey: 're_test_key',
        from: 'noreply@example.test',
        secret: 'test-email-secret-0123456789abcdef',
      },
    },
    serverOptions: {
      version: PKG_VERSION,
      commit: releaseCommit,
    },
  });
  const city = await startCityFixture(t, {
    allowGuests: false,
    managedRooms: true,
    version: PKG_VERSION,
    commit: releaseCommit,
  });

  const [accountHealth, cityHealth] = await Promise.all([
    fetch(`${account.base}/v1/health`).then(res => res.json()),
    fetch(`${city.base}/health`).then(res => res.json()),
  ]);

  const manifest = createReleaseManifest({
    productVersion: PKG_VERSION,
    commit: releaseCommit,
    protocolRange: { min: 1, max: CITY_PROTOCOL_VERSION },
    frontend: {
      bundleFingerprint: 'bundle-abc12345',
      cacheVersion: 'v1',
      target: 'public',
      enabledCities: ['changsha'],
    },
    services: {
      account: {
        version: PKG_VERSION,
        commit: releaseCommit,
        protocolRange: { min: 1, max: 1 },
        dbSchemaVersion: 1,
        expectedDbTarget: 'prod-account.sqlite',
        requiredCapabilities: {
          emailAuth: true,
          inviteMode: true,
        },
      },
      city: {
        version: PKG_VERSION,
        commit: releaseCommit,
        protocolRange: { min: CITY_PROTOCOL_VERSION, max: CITY_PROTOCOL_VERSION },
        dbSchemaVersion: null,
        requiredCapabilities: {
          managedRooms: true,
          allowGuests: false,
        },
      },
    },
  });

  const liveFrontend = {
    productVersion: PKG_VERSION,
    commit: releaseCommit,
    protocolVersion: CITY_PROTOCOL_VERSION,
    bundleFingerprint: 'bundle-abc12345',
    cacheVersion: 'v1',
  };

  const okReport = verifyReleaseCompatibility({
    manifest,
    liveFrontend,
    liveServices: [accountHealth, cityHealth],
  });
  assert.equal(okReport.ok, true);
  assert.deepEqual(okReport.mismatches, []);
  assert.deepEqual(okReport.warnings, []);

  // Verify incompatibility detection when expected capabilities or DB target diverge
  const driftedManifest = createReleaseManifest({
    productVersion: PKG_VERSION,
    commit: releaseCommit,
    protocolRange: { min: 1, max: CITY_PROTOCOL_VERSION },
    services: {
      account: {
        version: PKG_VERSION,
        commit: releaseCommit,
        protocolRange: { min: 1, max: 1 },
        dbSchemaVersion: 1,
        expectedDbTarget: 'wrong-db.sqlite',
        requiredCapabilities: {
          emailAuth: true,
          inviteMode: false,
        },
      },
      city: {
        version: PKG_VERSION,
        commit: releaseCommit,
        protocolRange: { min: CITY_PROTOCOL_VERSION, max: CITY_PROTOCOL_VERSION },
        dbSchemaVersion: null,
        requiredCapabilities: {
          managedRooms: false,
        },
      },
    },
  });

  const driftedReport = verifyReleaseCompatibility({
    manifest: driftedManifest,
    liveFrontend,
    liveServices: [accountHealth, cityHealth],
  });
  assert.equal(driftedReport.ok, false);
  const codes = new Set(driftedReport.mismatches.map(item => item.code));
  assert.ok(codes.has('DB_PATH_MISMATCH'));
  assert.ok(codes.has('CAPABILITY_DISABLED'));
});
