import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { openAccountDatabase, pruneAuthDatabase } from '../server/account/account-db.mjs';
import { createEmailAuth } from '../server/account/account-email.mjs';
import { createAccountHttpServer, SESSION_COOKIE } from '../server/account/account-http.mjs';
import { createAccountService, PROFILE_MAX_BYTES } from '../server/account/account-service.mjs';
import { createEconomyState } from '../src/economy-core.mjs';
import { createOnlineClient } from '../src/online-client.mjs';
import { normalizePortableProfile } from '../src/profile-portable.mjs';

const ORIGIN = 'https://play.example.test';
const PASSWORD = 'example test password';
const sha256 = value => createHash('sha256').update(value).digest('hex');

function createTempDir(prefix = 'bw-acct-opt-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, dbPath: join(dir, 'account.sqlite') };
}

function makeProfile(id, balance, { largeOps = 0, withExtensions = false } = {}) {
  const economy = { ...createEconomyState(), balance };
  if (largeOps > 0) {
    economy.operations = {};
    economy.receipts = { operations: {}, business: {} };
    for (let i = 0; i < largeOps; i++) {
      const opId = `op-${id}-${i}`;
      economy.operations[opId] = 'milk-tea';
      economy.receipts.operations[opId] = {
        kind: 'milk-tea',
        fingerprint: `{"item":"youlan-latte","idx":${i}}`,
        entry: { id: `ledger:${i}`, at: 1700000000000 + i, kind: 'milk-tea', amount: -18, balanceAfter: balance, label: '幽兰拿铁' },
      };
    }
  }
  const base = normalizePortableProfile({ profileId: id, economy, updatedAt: 1000 + balance });
  if (withExtensions) {
    base.avatarV2 = {
      ...base.avatarV2,
      bodyMorph: { height: 184, legs: 86 },
      customColors: { shirt: '#1E6B52', hair: '#221814' },
      pixelDecal: { v: 1, slot: 'chest', rgba: 'FF5533FF' + '00000000'.repeat(255) },
    };
  }
  return base;
}

function rawHttpRequest(port, { method = 'GET', path, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: { Origin: ORIGIN, ...headers },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, raw });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function startFixture(t, { serviceOptions = {}, rateLimits = {} } = {}) {
  const { dir, dbPath } = createTempDir();
  const service = createAccountService({ dbPath, mode: 'open', cap: 100, allowLocalWs: true, ...serviceOptions });
  const server = createAccountHttpServer({
    service,
    allowedOrigins: [ORIGIN],
    rateLimits: { auth: 200, traffic: 2000, writes: 200, ...rateLimits },
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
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
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { dbPath, service, server, port, baseUrl };
}

async function registerAndLogin(port, username, password = PASSWORD) {
  const reg = await rawHttpRequest(port, {
    method: 'POST',
    path: '/v1/register',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': '1' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(reg.status, 201);
  const login = await rawHttpRequest(port, {
    method: 'POST',
    path: '/v1/session',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': '1' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(login.status, 200);
  const setCookie = [].concat(login.headers['set-cookie'] ?? []).find(c => c.startsWith(SESSION_COOKIE + '='));
  assert.ok(setCookie);
  const body = JSON.parse(login.raw.toString('utf8'));
  return {
    accountId: body.accountId,
    cookie: setCookie.split(';', 1)[0],
    csrf: login.headers['x-csrf-token'],
  };
}

test('SQLite WAL pragmas, prepared statement cache, partial indexes, zero full scans, and bounded sessions pruning', t => {
  const { dir, dbPath } = createTempDir();
  const handle = openAccountDatabase(dbPath);
  const inspect = new DatabaseSync(dbPath, { readOnly: true });
  t.after(() => {
    inspect.close();
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  assert.equal(handle.get('PRAGMA busy_timeout').timeout, 5000);
  assert.equal(handle.get('PRAGMA journal_mode').journal_mode, 'wal');
  assert.equal(handle.get('PRAGMA synchronous').synchronous, 1); // NORMAL
  assert.equal(handle.get('PRAGMA cache_size').cache_size, -32768);
  assert.equal(handle.get('PRAGMA temp_store').temp_store, 2); // MEMORY
  assert.equal(typeof handle.all, 'function');

  // Verify partial indexes exist and EXPLAIN QUERY PLAN uses indexed SEARCH (no SCAN)
  const indexNames = new Set(inspect.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(r => r.name));
  assert.ok(indexNames.has('verification_target_account'));
  assert.ok(indexNames.has('verification_sending_expiry'));

  const plans = [
    ['invalidate target', 'UPDATE email_verifications SET consumed_at = ? WHERE consumed_at IS NULL AND target_account_id = ?'],
    ['invalidate email', "UPDATE email_verifications SET consumed_at = ? WHERE consumed_at IS NULL AND email = ? AND flow IN ('login','reset_password')"],
    ['prune sending', "UPDATE email_verifications SET send_state = 'failed' WHERE rowid IN (SELECT rowid FROM email_verifications WHERE send_state = 'sending' AND expires_at <= ? LIMIT 1024)"],
    ['prune sessions', 'DELETE FROM sessions WHERE rowid IN (SELECT rowid FROM sessions WHERE expiresAt <= ? ORDER BY expiresAt LIMIT 1024)'],
    ['archive profile', 'INSERT OR IGNORE INTO profile_versions (accountId, rev, etag, payloadJson, sha256, updatedAt) SELECT accountId, rev, etag, payloadJson, sha256, updatedAt FROM profiles WHERE accountId = ?'],
    ['profile meta', 'SELECT rev, etag, updatedAt FROM profiles WHERE accountId = ?'],
  ];
  for (const [label, sql] of plans) {
    const details = inspect.prepare('EXPLAIN QUERY PLAN ' + sql).all().map(r => r.detail);
    assert.equal(details.some(d => /\bSCAN\b/.test(d) || /TEMP B-TREE/.test(d)), false, `${label}: ${details.join(' | ')}`);
  }

  // Seed accounts, sessions (10,000 expired + 5 active), and email_verifications for invalidateAccount + pruneAuthDatabase
  const now = 2_000_000_000_000;
  handle.transaction(() => {
    const salt = Buffer.alloc(16, 1);
    const pw = Buffer.alloc(32, 2);
    handle.run('INSERT INTO accounts (accountId, username, salt, passwordHash, recoveryHash, email, email_verified_at, password_enabled) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      'acc-1', 'user1', salt, pw, 'rec-1', 'one@example.test', now - 1000);
    handle.run('INSERT INTO accounts (accountId, username, salt, passwordHash, recoveryHash, email, email_verified_at, password_enabled) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      'acc-2', 'user2', salt, pw, 'rec-2', 'two@example.test', now - 1000);
    for (let i = 0; i < 10_000; i++) {
      handle.run('INSERT INTO sessions (sessionHash, accountId, expiresAt) VALUES (?, ?, ?)', `exp-${i}`, 'acc-1', now - 1000 - i);
    }
    for (let i = 0; i < 5; i++) {
      handle.run('INSERT INTO sessions (sessionHash, accountId, expiresAt) VALUES (?, ?, ?)', `act-${i}`, 'acc-1', now + 60_000 + i);
    }
    // Verification rows testing invalidateAccount split-OR parity
    const insEv = (id, email, flow, target, sendState, expiresAt) => handle.run(
      `INSERT INTO email_verifications (id, email, purpose, salt, code_hash, expires_at, ip, created_at, flow, target_account_id, binding_hash, send_state)
       VALUES (?, ?, 'login', 's', 'h', ?, 'ip', ?, ?, ?, NULL, ?)`,
      id, email, expiresAt, now - 5000, flow, target, sendState,
    );
    insEv('ev-target-bind', 'other@example.test', 'bind', 'acc-1', 'active', now + 60_000);
    insEv('ev-email-login', 'one@example.test', 'login', null, 'active', now + 60_000);
    insEv('ev-email-reset', 'one@example.test', 'reset_password', 'acc-1', 'active', now + 60_000);
    insEv('ev-email-register', 'one@example.test', 'register', null, 'active', now + 60_000);
    insEv('ev-other-acc', 'two@example.test', 'login', 'acc-2', 'active', now + 60_000);
    insEv('ev-stale-sending', 'two@example.test', 'login', 'acc-2', 'sending', now - 1000);
  });

  // invalidateAccount consumes target_account_id + email login/reset_password, leaves register & other accounts untouched
  const emailAuth = createEmailAuth(handle, { secret: 'test-secret-at-least-32-bytes-long', now: () => now });
  handle.transaction(() => emailAuth.invalidateAccount('acc-1', 'one@example.test'));
  const rows = Object.fromEntries(handle.all('SELECT id, consumed_at FROM email_verifications').map(r => [r.id, r.consumed_at]));
  assert.equal(rows['ev-target-bind'], now);
  assert.equal(rows['ev-email-login'], now);
  assert.equal(rows['ev-email-reset'], now);
  assert.equal(rows['ev-email-register'], null);
  assert.equal(rows['ev-other-acc'], null);

  // Bounded pruning: tick 1 deletes between 1024 and 8192 expired sessions (time-budgeted) and fails stale 'sending' row
  pruneAuthDatabase(handle, now);
  const afterTick1 = handle.get('SELECT count(*) AS c FROM sessions WHERE expiresAt <= ?', now).c;
  assert.ok(afterTick1 <= 10_000 - 1024 && afterTick1 >= 10_000 - 8192, `expected bounded drain, left=${afterTick1}`);
  assert.equal(handle.get('SELECT count(*) AS c FROM sessions WHERE expiresAt > ?', now).c, 5);
  assert.equal(handle.get("SELECT send_state FROM email_verifications WHERE id = 'ev-stale-sending'").send_state, 'failed');

  // Subsequent bounded ticks drain all remaining expired sessions while keeping all 5 active sessions
  for (let tick = 0; tick < 12 && handle.get('SELECT count(*) AS c FROM sessions WHERE expiresAt <= ?', now).c > 0; tick++) {
    pruneAuthDatabase(handle, now);
  }
  assert.equal(handle.get('SELECT count(*) AS c FROM sessions WHERE expiresAt <= ?', now).c, 0);
  assert.equal(handle.get('SELECT count(*) AS c FROM sessions WHERE expiresAt > ?', now).c, 5);
});

test('createSession does not inline-delete expired sessions while getSession strictly rejects expired rows', async t => {
  let clock = 1_700_000_000_000;
  const { dir, dbPath } = createTempDir();
  const service = createAccountService({ dbPath, mode: 'open', cap: 10, now: () => clock });
  t.after(() => {
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const reg = await service.register({ username: 'session-prune-user', password: PASSWORD });
  assert.equal(reg.ok, true);
  const first = await service.login({ username: 'session-prune-user', password: PASSWORD });
  assert.equal(first.ok, true);
  assert.ok(service.getSession(first.sessionToken));

  // Advance clock past 7-day session TTL and login again
  clock += 8 * 24 * 60 * 60 * 1000;
  assert.equal(service.getSession(first.sessionToken), null);
  const second = await service.login({ username: 'session-prune-user', password: PASSWORD });
  assert.equal(second.ok, true);
  assert.ok(service.getSession(second.sessionToken));
  assert.equal(service.getSession(first.sessionToken), null);

  // Expired row remains until background pruneAuthDatabase runs (never blocking login)
  const inspect = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.equal(inspect.prepare('SELECT count(*) AS c FROM sessions').get().c, 2);
  } finally {
    inspect.close();
  }
});

test('async bounded scrypt keeps non-auth HTTP routes responsive during concurrent logins and handles shutdown cleanly', async t => {
  const api = await startFixture(t, { serviceOptions: { scryptConcurrency: 2 } });
  const auth = await registerAndLogin(api.port, 'scrypt-owner');

  // Fire 8 concurrent logins while simultaneously issuing 20 non-auth health & city-ticket calls
  const loginPromises = Array.from({ length: 8 }, () => rawHttpRequest(api.port, {
    method: 'POST',
    path: '/v1/session',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': '1' },
    body: JSON.stringify({ username: 'scrypt-owner', password: PASSWORD }),
  }));

  const nonAuthTimes = [];
  const nonAuthPromises = Array.from({ length: 20 }, async (_, idx) => {
    const t0 = performance.now();
    const res = idx % 2 === 0
      ? await rawHttpRequest(api.port, { path: '/v1/health' })
      : await rawHttpRequest(api.port, {
          method: 'POST',
          path: '/v1/city-ticket',
          headers: { 'Content-Type': 'application/json', Cookie: auth.cookie, 'X-CSRF-Token': auth.csrf },
          body: JSON.stringify({ cityEndpoint: 'ws://127.0.0.1:4190/city', cityId: 'changsha' }),
        });
    const dt = performance.now() - t0;
    assert.equal(res.status, 200);
    nonAuthTimes.push(dt);
    return dt;
  });

  const [nonAuthResults, loginResults] = await Promise.all([
    Promise.all(nonAuthPromises),
    Promise.all(loginPromises),
  ]);
  for (const res of loginResults) assert.equal(res.status, 200);
  const maxNonAuthMs = Math.max(...nonAuthResults);
  // With synchronous scryptSync, 8 logins would stall non-auth requests for ~2,000+ ms.
  assert.ok(maxNonAuthMs < 500, `Expected non-auth requests to bypass scrypt stall, max=${maxNonAuthMs.toFixed(1)}ms`);

  // Invalid scryptConcurrency rejected
  assert.throws(() => createAccountService({ dbPath: ':memory:', scryptConcurrency: 0 }), TypeError);

  // Closing service while async login is in flight must not throw uncaught DB closed error
  const tempService = createAccountService({ dbPath: ':memory:', mode: 'open', cap: 5 });
  await tempService.register({ username: 'close-mid-scrypt', password: PASSWORD });
  const inFlight = tempService.login({ username: 'close-mid-scrypt', password: PASSWORD });
  tempService.close();
  const outcome = await inFlight;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.status, 503);
});

test('GET /v1/me/profile If-None-Match 304, raw JSON passthrough, gzip response/request, zip-bomb cap, and Prefer return=minimal', async t => {
  const api = await startFixture(t);
  const auth = await registerAndLogin(api.port, 'profile-opt-user');
  const authHeaders = { Cookie: auth.cookie, 'X-CSRF-Token': auth.csrf };

  // Empty profile does NOT return 304 even with If-None-Match: *
  const emptyGet = await rawHttpRequest(api.port, {
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'If-None-Match': '*' },
  });
  assert.equal(emptyGet.status, 200);
  assert.deepEqual(JSON.parse(emptyGet.raw.toString('utf8')), { profile: null });

  // Small response (< 1024 B) is not gzipped
  const health = await rawHttpRequest(api.port, {
    path: '/v1/health',
    headers: { 'Accept-Encoding': 'gzip' },
  });
  assert.equal(health.status, 200);
  assert.equal(health.headers['content-encoding'], undefined);

  // Upload large profile compressed with Content-Encoding: gzip
  const prof1 = makeProfile('prof-gzip', 120, { largeOps: 40, withExtensions: true });
  const prof1Json = JSON.stringify(prof1);
  assert.ok(Buffer.byteLength(prof1Json) > 4096);
  const prof1Gzip = gzipSync(prof1Json);
  const created = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
      'Accept-Encoding': 'gzip',
      'If-None-Match': '*',
    },
    body: prof1Gzip,
  });
  assert.equal(created.status, 201);
  assert.equal(created.headers.etag, '"1"');
  assert.equal(created.headers['content-encoding'], 'gzip');
  assert.match(created.headers.vary, /Accept-Encoding/i);
  const createdBody = JSON.parse(gunzipSync(created.raw).toString('utf8'));
  assert.equal(createdBody.rev, 1);
  assert.deepEqual(createdBody.profile, prof1);

  // GET with matching If-None-Match (exact, weak W/, comma list, *) -> 304 Not Modified with 0 bytes
  for (const inm of ['"1"', 'W/"1"', '"0", "1"', '*']) {
    const res304 = await rawHttpRequest(api.port, {
      path: '/v1/me/profile',
      headers: { ...authHeaders, 'If-None-Match': inm, 'Accept-Encoding': 'gzip' },
    });
    assert.equal(res304.status, 304, `If-None-Match: ${inm}`);
    assert.equal(res304.headers.etag, '"1"');
    assert.equal(res304.headers['x-csrf-token'], auth.csrf);
    assert.equal(res304.raw.length, 0);
  }

  // GET with mismatched If-None-Match + gzip;q=0 -> 200 uncompressed identity JSON
  const res200 = await rawHttpRequest(api.port, {
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'If-None-Match': '"99"', 'Accept-Encoding': 'gzip;q=0' },
  });
  assert.equal(res200.status, 200);
  assert.equal(res200.headers['content-encoding'], undefined);
  assert.match(res200.headers.vary, /Accept-Encoding/i);
  assert.deepEqual(JSON.parse(res200.raw.toString('utf8')).profile, prof1);

  // PUT with Prefer: return=minimal returns compact metadata + avatarV2 (no full profile echo)
  const prof2 = makeProfile('prof-gzip', 250, { largeOps: 40, withExtensions: true });
  const minimalPut = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
      'If-Match': '"1"',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(prof2),
  });
  assert.equal(minimalPut.status, 200);
  assert.equal(minimalPut.headers['preference-applied'], 'return=minimal');
  assert.equal(minimalPut.headers.etag, '"2"');
  const minimalBody = JSON.parse(minimalPut.raw.toString('utf8'));
  assert.equal(minimalBody.rev, 2);
  assert.equal(Object.hasOwn(minimalBody, 'profile'), false);
  assert.deepEqual(minimalBody.avatarV2, prof2.avatarV2);

  // Verify rev 1 was archived into profile_versions via SQL INSERT..SELECT
  const inspect = new DatabaseSync(api.dbPath, { readOnly: true });
  try {
    const archived = inspect.prepare('SELECT rev, etag, payloadJson FROM profile_versions WHERE accountId = ?').all(auth.accountId);
    assert.equal(archived.length, 1);
    assert.equal(archived[0].rev, 1);
    assert.deepEqual(JSON.parse(archived[0].payloadJson), prof1);
  } finally {
    inspect.close();
  }

  // 412 conflict still returns full current profile even if Prefer: return=minimal was sent
  const conflictRes = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
      'If-Match': '"1"',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(prof2),
  });
  assert.equal(conflictRes.status, 412);
  const conflictBody = JSON.parse(conflictRes.raw.toString('utf8'));
  assert.equal(conflictBody.code, 'CONFLICT');
  assert.equal(conflictBody.current.rev, 2);
  assert.deepEqual(conflictBody.current.profile, prof2);

  // Bad conditions: zip bomb (> PROFILE_MAX_BYTES decompressed from ~2 KB compressed), corrupt gzip, unsupported encoding
  const bomb = gzipSync(Buffer.alloc(PROFILE_MAX_BYTES + 65_536, 0x20));
  assert.ok(bomb.length < 16_384);
  const bombRes = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'If-Match': '"2"' },
    body: bomb,
  });
  assert.equal(bombRes.status, 413);
  assert.equal(JSON.parse(bombRes.raw.toString('utf8')).code, 'BODY_TOO_LARGE');

  const corruptRes = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'If-Match': '"2"' },
    body: Buffer.from('not valid gzip bytes'),
  });
  assert.equal(corruptRes.status, 400);
  assert.equal(JSON.parse(corruptRes.raw.toString('utf8')).code, 'INVALID_GZIP');

  const unsupportedRes = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json', 'Content-Encoding': 'br', 'If-Match': '"2"' },
    body: Buffer.from('{}'),
  });
  assert.equal(unsupportedRes.status, 415);
  assert.equal(JSON.parse(unsupportedRes.raw.toString('utf8')).code, 'UNSUPPORTED_ENCODING');
});

test('online-client optimistic If-Match PUT, 304 poll, 412 conflict fallback, gzip upload, and avatarV2 check without 3rd GET', async t => {
  const api = await startFixture(t);

  function createTrackedFetcher() {
    const cookies = new Map();
    const log = [];
    const fetcher = async (url, init = {}) => {
      const headers = new Headers(init.headers ?? {});
      headers.set('Origin', ORIGIN);
      if (cookies.size) headers.set('Cookie', [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '));
      const response = await fetch(url, { ...init, headers });
      for (const raw of response.headers.getSetCookie?.() ?? []) {
        const [pair, ...attrs] = raw.split(';').map(part => part.trim());
        const eq = pair.indexOf('=');
        if (eq < 0) continue;
        const name = pair.slice(0, eq);
        const value = pair.slice(eq + 1);
        const maxAge = Number(attrs.find(a => /^max-age=/i.test(a))?.split('=')[1]);
        if (maxAge === 0 || value === '') cookies.delete(name);
        else cookies.set(name, value);
      }
      log.push({
        method: init.method ?? 'GET',
        path: new URL(url).pathname,
        status: response.status,
        ifMatch: headers.get('if-match'),
        ifNoneMatch: headers.get('if-none-match'),
        contentEncoding: headers.get('content-encoding'),
        prefer: headers.get('prefer'),
      });
      return response;
    };
    return { fetcher, log };
  }

  const devA = createTrackedFetcher();
  const devB = createTrackedFetcher();
  const clientA = createOnlineClient({ apiBaseUrl: api.baseUrl, fetcher: devA.fetcher });
  const clientB = createOnlineClient({ apiBaseUrl: api.baseUrl, fetcher: devB.fetcher });

  await clientA.register({ username: 'sync-opt-player', password: PASSWORD });
  await clientA.login({ username: 'sync-opt-player', password: PASSWORD });
  await clientB.login({ username: 'sync-opt-player', password: PASSWORD });

  // Initial sync from Device A: GET (null) + PUT (*), NO 3rd GET even with avatarV2 extensions!
  const p1 = makeProfile('sync-prof', 100, { largeOps: 35, withExtensions: true });
  devA.log.length = 0;
  const r1 = await clientA.syncCloudProfile(p1);
  assert.equal(r1.action, 'synced');
  assert.equal(r1.cloud.rev, 1);
  assert.equal(devA.log.length, 2);
  assert.equal(devA.log[0].method, 'GET');
  assert.equal(devA.log[1].method, 'PUT');
  assert.equal(devA.log[1].contentEncoding, 'gzip');
  assert.equal(devA.log[1].prefer, 'return=minimal');

  // Unchanged sync on Device A: 1 conditional GET returning 304 Not Modified!
  devA.log.length = 0;
  const rUnchanged = await clientA.syncCloudProfile({ ...p1, updatedAt: p1.updatedAt + 5000 });
  assert.equal(rUnchanged.action, 'synced');
  assert.equal(rUnchanged.cloud.rev, 1);
  assert.equal(devA.log.length, 1);
  assert.equal(devA.log[0].method, 'GET');
  assert.equal(devA.log[0].ifNoneMatch, '"1"');
  assert.equal(devA.log[0].status, 304);

  // Dirty sync on linked Device A: DIRECT optimistic PUT (1 single request, NO pre-GET, NO post-GET!)
  const p2 = makeProfile('sync-prof', 220, { largeOps: 35, withExtensions: true });
  devA.log.length = 0;
  const r2 = await clientA.syncCloudProfile(p2);
  assert.equal(r2.action, 'synced');
  assert.equal(r2.cloud.rev, 2);
  assert.equal(r2.cloud.etag, '"2"');
  assert.equal(devA.log.length, 1);
  assert.equal(devA.log[0].method, 'PUT');
  assert.equal(devA.log[0].ifMatch, '"1"');
  assert.equal(devA.log[0].contentEncoding, 'gzip');
  assert.deepEqual(r2.cloud.profile.avatarV2, p2.avatarV2);

  // Device B links at rev 2, then Device A advances to rev 3
  const snapB = await clientB.fetchCloudProfile();
  clientB.useCloudSnapshot(snapB);
  const p3 = makeProfile('sync-prof', 330, { largeOps: 35, withExtensions: true });
  assert.equal((await clientA.syncCloudProfile(p3)).cloud.rev, 3);

  // Device B makes a divergent local change and attempts optimistic PUT -> server returns 412 conflict!
  const pBLocal = makeProfile('sync-prof', 440, { largeOps: 35, withExtensions: true });
  devB.log.length = 0;
  const conflict = await clientB.syncCloudProfile(pBLocal);
  assert.equal(conflict.action, 'conflict');
  assert.equal(conflict.cloud.rev, 3);
  assert.equal(conflict.cloud.profile.economy.balance, 330);
  assert.equal(devB.log.length, 1);
  assert.equal(devB.log[0].status, 412);

  // Device B chooses "Keep local" using replace: conflict.cloud -> succeeds at rev 4 in 1 PUT!
  devB.log.length = 0;
  const resolved = await clientB.syncCloudProfile(pBLocal, { replace: conflict.cloud });
  assert.equal(resolved.action, 'synced');
  assert.equal(resolved.cloud.rev, 4);
  assert.equal(devB.log.length, 1);
  assert.equal(devB.log[0].method, 'PUT');
  assert.equal(devB.log[0].ifMatch, '"3"');

  // Device A has same progress as rev 4 (only updatedAt differs) -> optimistic PUT gets 412 and settles as synced!
  devA.log.length = 0;
  const sameChange = await clientA.syncCloudProfile({ ...pBLocal, updatedAt: pBLocal.updatedAt + 9999 });
  assert.equal(sameChange.action, 'synced');
  assert.equal(sameChange.cloud.rev, 4);
  assert.equal(devA.log.length, 1);
  assert.equal(devA.log[0].status, 412);
});

test('online-client detects stripped avatarV2 extensions, retries uncompressed on 415, and falls back to GET on legacy minimal responses', async () => {
  // 1. Server strips avatarV2 extensions in PUT response -> detected immediately without 3rd GET
  {
    const calls = [];
    const baseProf = makeProfile('ext-check', 10, { withExtensions: true });
    const client = createOnlineClient({
      apiBaseUrl: 'http://127.0.0.1:9999',
      fetcher: async (url, init = {}) => {
        const path = new URL(url).pathname;
        calls.push(`${init.method ?? 'GET'} ${path}`);
        if (path.endsWith('/session')) {
          return Response.json({ ok: true, accountId: 'a1' }, { headers: { 'X-CSRF-Token': 'tok' } });
        }
        if (init.method === 'PUT') {
          const stripped = { ...baseProf.avatarV2 };
          delete stripped.bodyMorph;
          delete stripped.customColors;
          return Response.json({ ok: true, status: 200, rev: 2, etag: '"2"', avatarV2: stripped }, { headers: { ETag: '"2"' } });
        }
        throw new Error('Unexpected extra request: ' + path);
      },
    });
    await client.restoreSession();
    client.useCloudSnapshot({ rev: 1, etag: '"1"', profile: makeProfile('ext-check', 5, { withExtensions: true }) });
    calls.length = 0;
    const res = await client.syncCloudProfile(baseProf);
    assert.equal(res.action, 'conflict');
    assert.equal(res.code, 'AVATAR_EXTENSIONS_NOT_PRESERVED');
    assert.deepEqual(calls, ['PUT /v1/me/profile']);
  }

  // 2. Legacy server rejects Content-Encoding: gzip with 415 -> client retries uncompressed and falls back to GET if avatarV2 omitted
  {
    const calls = [];
    const largeProf = makeProfile('legacy-fallback', 50, { largeOps: 35, withExtensions: true });
    const client = createOnlineClient({
      apiBaseUrl: 'http://127.0.0.1:9999',
      fetcher: async (url, init = {}) => {
        const path = new URL(url).pathname;
        const headers = new Headers(init.headers ?? {});
        calls.push({ method: init.method ?? 'GET', path, ce: headers.get('content-encoding'), inm: headers.get('if-none-match') });
        if (path.endsWith('/session')) {
          return Response.json({ ok: true, accountId: 'a1' }, { headers: { 'X-CSRF-Token': 'tok' } });
        }
        if (init.method === 'PUT') {
          if (headers.get('content-encoding') === 'gzip') {
            return Response.json({ ok: false, status: 415, code: 'UNSUPPORTED_ENCODING' }, { status: 415 });
          }
          // Legacy server omits both profile and avatarV2 from PUT response
          return Response.json({ ok: true, status: 200, rev: 2, etag: '"2"' }, { headers: { ETag: '"2"' } });
        }
        if (path.endsWith('/me/profile')) {
          return Response.json({ rev: 2, etag: '"2"', profile: largeProf }, { headers: { ETag: '"2"', 'X-CSRF-Token': 'tok' } });
        }
        throw new Error('Unexpected: ' + path);
      },
    });
    await client.restoreSession();
    client.useCloudSnapshot({ rev: 1, etag: '"1"', profile: makeProfile('legacy-fallback', 10, { largeOps: 35, withExtensions: true }) });
    calls.length = 0;
    const res = await client.syncCloudProfile(largeProf);
    assert.equal(res.action, 'synced');
    assert.equal(res.cloud.rev, 2);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].ce, 'gzip');
    assert.equal(calls[1].ce, null);
    assert.equal(calls[2].method, 'GET');
    assert.equal(calls[2].inm, null); // bypasses stale baseline If-None-Match cache
  }

  // 3. Logout/abort mid-sync rejects cleanly and clears baseline/ETag state for subsequent sessions
  {
    let releasePut;
    const seenIfNoneMatch = [];
    const prof = makeProfile('abort-prof', 20);
    const client = createOnlineClient({
      apiBaseUrl: 'http://127.0.0.1:9999',
      fetcher: async (url, init = {}) => {
        const path = new URL(url).pathname;
        const headers = new Headers(init.headers ?? {});
        if (path.endsWith('/session')) {
          if (init.method === 'DELETE') return new Response(null, { status: 204 });
          return Response.json({ ok: true, accountId: 'a1' }, { headers: { 'X-CSRF-Token': 'tok' } });
        }
        if (init.method === 'PUT') {
          return await new Promise((resolve, reject) => {
            releasePut = () => resolve(Response.json({ ok: true, status: 200, rev: 2, etag: '"2"', avatarV2: prof.avatarV2 }, { headers: { ETag: '"2"' } }));
            init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
          });
        }
        seenIfNoneMatch.push(headers.get('if-none-match'));
        return Response.json({ rev: 2, etag: '"2"', profile: prof }, { headers: { ETag: '"2"', 'X-CSRF-Token': 'tok' } });
      },
    });
    await client.restoreSession();
    client.useCloudSnapshot({ rev: 1, etag: '"1"', profile: makeProfile('abort-prof', 10) });
    const inFlight = client.syncCloudProfile(prof);
    await new Promise(resolve => setTimeout(resolve, 10));
    await client.logout();
    await assert.rejects(inFlight);
    assert.equal(client.linked, false);
    // Re-signing in must NOT send stale If-None-Match from the logged-out session
    await client.restoreSession();
    await client.fetchCloudProfile();
    assert.deepEqual(seenIfNoneMatch, [null]);
    assert.equal(typeof releasePut, 'function');
  }
});

test('WAL graceful close checkpoints cleanly, idempotent close is safe, and busy_timeout handles brief lock contention', async t => {
  const { dir, dbPath } = createTempDir('bw-wal-close-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const handle = openAccountDatabase(dbPath);
  const salt = Buffer.alloc(16, 7);
  const pw = Buffer.alloc(32, 9);
  handle.transaction(() => {
    handle.run(
      'INSERT INTO accounts (accountId, username, salt, passwordHash, recoveryHash, password_enabled) VALUES (?, ?, ?, ?, ?, 1)',
      'wal-acc-1', 'wal_user', salt, pw, 'wal-rec-1',
    );
  });
  handle.close();
  handle.close(); // idempotent double close must not throw

  // After graceful close, WAL file is absent or truncated to 0 bytes and data is persisted in main DB file
  let walSize = 0;
  try { walSize = statSync(dbPath + '-wal').size; } catch { walSize = 0; }
  assert.equal(walSize, 0);

  const reader = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.equal(reader.prepare('SELECT username FROM accounts WHERE accountId = ?').get('wal-acc-1').username, 'wal_user');
  } finally {
    reader.close();
  }

  // WAL allows concurrent reads while a second connection holds a write transaction, and writes succeed once committed
  const db1 = openAccountDatabase(dbPath);
  const db2 = new DatabaseSync(dbPath, { timeout: 5000 });
  try {
    assert.equal(db1.get('PRAGMA busy_timeout').timeout, 5000);
    db2.exec('BEGIN IMMEDIATE');
    db2.prepare('INSERT INTO sessions (sessionHash, accountId, expiresAt) VALUES (?, ?, ?)').run('s-lock-1', 'wal-acc-1', Date.now() + 60_000);
    // Concurrent reader does not block under WAL
    assert.equal(db1.get('SELECT username FROM accounts WHERE accountId = ?', 'wal-acc-1').username, 'wal_user');
    db2.exec('COMMIT');
    db1.transaction(() => {
      db1.run('INSERT INTO sessions (sessionHash, accountId, expiresAt) VALUES (?, ?, ?)', 's-lock-2', 'wal-acc-1', Date.now() + 60_000);
    });
    assert.equal(db1.get('SELECT count(*) AS c FROM sessions WHERE accountId = ?', 'wal-acc-1').c, 2);
  } finally {
    db2.close();
    db1.close();
  }
});

test('async scrypt bounded queue caps backlog, cancels queued jobs on close, and resists invalid inputs', async () => {
  assert.throws(() => createAccountService({ dbPath: ':memory:', scryptMaxQueue: -1 }), TypeError);

  // 1. Bounded queue saturation: concurrency=1, maxQueue=1 -> 1 active + 1 queued succeed, excess returns 503 ACCOUNT_BUSY immediately
  const bounded = createAccountService({ dbPath: ':memory:', mode: 'open', cap: 10, scryptConcurrency: 1, scryptMaxQueue: 1 });
  try {
    const reg = await bounded.register({ username: 'queue-user', password: PASSWORD });
    assert.equal(reg.ok, true);
    // Invalid password inputs must not consume or starve scrypt queue slots
    for (const badPw of [null, 123, 'short', 'x'.repeat(300)]) {
      const rejected = await bounded.login({ username: 'queue-user', password: badPw });
      assert.equal(rejected.status, 401);
    }
    const burst = await Promise.all(
      Array.from({ length: 5 }, () => bounded.login({ username: 'queue-user', password: PASSWORD })),
    );
    const okCount = burst.filter(r => r.ok).length;
    const busyCount = burst.filter(r => r.status === 503 && r.code === 'ACCOUNT_BUSY').length;
    assert.equal(okCount, 2);
    assert.equal(busyCount, 3);
    // After burst drains, queue remains completely healthy
    assert.equal((await bounded.login({ username: 'queue-user', password: PASSWORD })).ok, true);
  } finally {
    bounded.close();
  }

  // 2. Closing service with multiple queued jobs immediately rejects queued waiters without running their scrypt
  const closing = createAccountService({ dbPath: ':memory:', mode: 'open', cap: 10, scryptConcurrency: 1, scryptMaxQueue: 16 });
  await closing.register({ username: 'cancel-user', password: PASSWORD });
  const t0 = performance.now();
  const waiters = Array.from({ length: 6 }, () => closing.login({ username: 'cancel-user', password: PASSWORD }));
  closing.close();
  closing.close(); // idempotent double close
  const results = await Promise.all(waiters);
  const elapsedMs = performance.now() - t0;
  for (const res of results) {
    assert.equal(res.ok, false);
    assert.equal(res.status, 503);
    assert.equal(res.code, 'ACCOUNT_BUSY');
  }
  // If queued jobs were NOT cancelled, 6 sequential scrypts would take ~1,200+ ms; only the 1 already-started job runs.
  assert.ok(elapsedMs < 900, `Expected queued jobs to cancel promptly on close, elapsed=${elapsedMs.toFixed(1)}ms`);
  // Calling async auth method after close returns 503 cleanly instead of hitting closed DB
  assert.equal((await closing.login({ username: 'cancel-user', password: PASSWORD })).status, 503);
});

test('HTTP profile sync backward-compatibility matrix: old client <-> new server, new client <-> legacy server, weak/strong ETags, empty/truncated bodies, and 412 race', async t => {
  const api = await startFixture(t);
  const auth = await registerAndLogin(api.port, 'compat-matrix-user');
  const authHeaders = { Cookie: auth.cookie, 'X-CSRF-Token': auth.csrf };

  // --- A. Old client (NO Accept-Encoding, NO If-None-Match, NO Prefer, NO Content-Encoding) -> New server ---
  const p1 = makeProfile('compat-prof', 100, { largeOps: 35, withExtensions: true });
  const missingPrecond = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify(p1),
  });
  assert.equal(missingPrecond.status, 428);

  const legacyPut = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json', 'If-None-Match': '*' },
    body: JSON.stringify(p1),
  });
  assert.equal(legacyPut.status, 201);
  assert.equal(legacyPut.headers['content-encoding'], undefined);
  assert.equal(legacyPut.headers['preference-applied'], undefined);
  assert.equal(legacyPut.headers.etag, '"1"');
  const legacyPutBody = JSON.parse(legacyPut.raw.toString('utf8'));
  assert.equal(legacyPutBody.ok, true);
  assert.equal(legacyPutBody.rev, 1);
  assert.deepEqual(legacyPutBody.profile, p1);

  const legacyGet = await rawHttpRequest(api.port, {
    path: '/v1/me/profile',
    headers: authHeaders,
  });
  assert.equal(legacyGet.status, 200);
  assert.equal(legacyGet.headers['content-encoding'], undefined);
  assert.deepEqual(JSON.parse(legacyGet.raw.toString('utf8')).profile, p1);

  // Weak ETag: If-Match MUST enforce strong comparison (412), while If-None-Match allows weak comparison (304)
  const weakIfMatch = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json', 'If-Match': 'W/"1"' },
    body: JSON.stringify(p1),
  });
  assert.equal(weakIfMatch.status, 412);
  const weakIfNoneMatch = await rawHttpRequest(api.port, {
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'If-None-Match': 'W/"1"' },
  });
  assert.equal(weakIfNoneMatch.status, 304);

  // Empty plain body, empty gzip body, and truncated valid gzip body -> clean 400
  const emptyPlain = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json', 'If-Match': '"1"' },
    body: Buffer.alloc(0),
  });
  assert.equal(emptyPlain.status, 400);

  const emptyGzip = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'If-Match': '"1"' },
    body: Buffer.alloc(0),
  });
  assert.equal(emptyGzip.status, 400);

  const fullGzip = gzipSync(JSON.stringify(p1));
  const truncatedGzip = await rawHttpRequest(api.port, {
    method: 'PUT',
    path: '/v1/me/profile',
    headers: { ...authHeaders, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'If-Match': '"1"' },
    body: fullGzip.subarray(0, Math.floor(fullGzip.length / 2)),
  });
  assert.equal(truncatedGzip.status, 400);
  assert.equal(JSON.parse(truncatedGzip.raw.toString('utf8')).code, 'INVALID_GZIP');

  // Concurrent PUT race on same ETag -> exactly 1 200 winner + 1 412 carrying winner's full profile
  const pRaceA = makeProfile('compat-prof', 201, { largeOps: 35, withExtensions: true });
  const pRaceB = makeProfile('compat-prof', 202, { largeOps: 35, withExtensions: true });
  const [race1, race2] = await Promise.all([
    rawHttpRequest(api.port, {
      method: 'PUT',
      path: '/v1/me/profile',
      headers: { ...authHeaders, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'If-Match': '"1"' },
      body: gzipSync(JSON.stringify(pRaceA)),
    }),
    rawHttpRequest(api.port, {
      method: 'PUT',
      path: '/v1/me/profile',
      headers: { ...authHeaders, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'If-Match': '"1"' },
      body: gzipSync(JSON.stringify(pRaceB)),
    }),
  ]);
  assert.deepEqual([race1.status, race2.status].sort(), [200, 412]);
  const winner = race1.status === 200 ? JSON.parse(race1.raw.toString('utf8')) : JSON.parse(race2.raw.toString('utf8'));
  const loser = race1.status === 412 ? JSON.parse(race1.raw.toString('utf8')) : JSON.parse(race2.raw.toString('utf8'));
  assert.equal(winner.rev, 2);
  assert.equal(loser.code, 'CONFLICT');
  assert.deepEqual(loser.current.profile, winner.profile);

  // --- B. New client (online-client.mjs) -> Legacy server (returns 400 INVALID_JSON on gzip, ignores Prefer & If-None-Match) ---
  {
    const calls = [];
    let stored = makeProfile('legacy-srv', 10, { largeOps: 35, withExtensions: true });
    let rev = 1;
    const client = createOnlineClient({
      apiBaseUrl: 'http://127.0.0.1:9999',
      fetcher: async (url, init = {}) => {
        const path = new URL(url).pathname;
        const headers = new Headers(init.headers ?? {});
        calls.push({ method: init.method ?? 'GET', path, ce: headers.get('content-encoding'), prefer: headers.get('prefer'), inm: headers.get('if-none-match') });
        if (path.endsWith('/session')) {
          return Response.json({ ok: true, accountId: 'a1' }, { headers: { 'X-CSRF-Token': 'tok' } });
        }
        if (init.method === 'PUT') {
          // Exact behavior of origin/main server: feeds gzip binary into UTF-8 JSON.parse -> 400 INVALID_JSON
          if (headers.get('content-encoding') === 'gzip') {
            return Response.json({ ok: false, status: 400, code: 'INVALID_JSON' }, { status: 400 });
          }
          stored = JSON.parse(init.body);
          rev++;
          // Legacy server ignores Prefer: return=minimal and returns full profile
          return Response.json({ ok: true, status: 200, rev, etag: `"${rev}"`, profile: stored }, { headers: { ETag: `"${rev}"` } });
        }
        // Legacy server ignores If-None-Match and always returns 200 with full profile
        return Response.json({ rev, etag: `"${rev}"`, profile: stored }, { headers: { ETag: `"${rev}"`, 'X-CSRF-Token': 'tok' } });
      },
    });
    await client.restoreSession();
    client.useCloudSnapshot({ rev: 1, etag: '"1"', profile: stored });
    calls.length = 0;

    // 1st dirty sync: tries gzip -> 400 -> transparently retries uncompressed and latches gzipUploadSupported=false
    const next1 = makeProfile('legacy-srv', 20, { largeOps: 35, withExtensions: true });
    const res1 = await client.syncCloudProfile(next1);
    assert.equal(res1.action, 'synced');
    assert.equal(res1.cloud.rev, 2);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].ce, 'gzip');
    assert.equal(calls[1].ce, null);

    // 2nd dirty sync: latched -> goes straight to uncompressed in 1 single PUT!
    calls.length = 0;
    const next2 = makeProfile('legacy-srv', 30, { largeOps: 35, withExtensions: true });
    const res2 = await client.syncCloudProfile(next2);
    assert.equal(res2.action, 'synced');
    assert.equal(res2.cloud.rev, 3);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].ce, null);

    // Unchanged sync against legacy server that ignores If-None-Match -> receives 200 and settles cleanly
    calls.length = 0;
    const resSame = await client.syncCloudProfile({ ...next2, updatedAt: next2.updatedAt + 999 });
    assert.equal(resSame.action, 'synced');
    assert.equal(resSame.cloud.rev, 3);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].inm, '"3"');
  }

  // --- C. New client -> Cross-origin legacy server rejecting Content-Encoding / Prefer in CORS preflight (TypeError) ---
  {
    const calls = [];
    let stored = makeProfile('cors-legacy', 10, { largeOps: 35, withExtensions: true });
    let rev = 1;
    const client = createOnlineClient({
      apiBaseUrl: 'https://account.legacy.example',
      fetcher: async (url, init = {}) => {
        const path = new URL(url).pathname;
        const headers = new Headers(init.headers ?? {});
        calls.push({ method: init.method ?? 'GET', ce: headers.get('content-encoding'), prefer: headers.get('prefer') });
        if (path.endsWith('/session')) {
          return Response.json({ ok: true, accountId: 'a1' }, { headers: { 'X-CSRF-Token': 'tok' } });
        }
        if (init.method === 'PUT') {
          if (headers.get('content-encoding') || headers.get('prefer')) {
            throw new TypeError('Failed to fetch (CORS preflight rejected header)');
          }
          stored = JSON.parse(init.body);
          rev++;
          return Response.json({ ok: true, status: 200, rev, etag: `"${rev}"`, profile: stored }, { headers: { ETag: `"${rev}"` } });
        }
        return Response.json({ rev, etag: `"${rev}"`, profile: stored }, { headers: { ETag: `"${rev}"`, 'X-CSRF-Token': 'tok' } });
      },
    });
    await client.restoreSession();
    client.useCloudSnapshot({ rev: 1, etag: '"1"', profile: stored });
    calls.length = 0;

    const r1 = await client.syncCloudProfile(makeProfile('cors-legacy', 25, { largeOps: 35, withExtensions: true }));
    assert.equal(r1.action, 'synced');
    assert.equal(r1.cloud.rev, 2);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].ce, 'gzip');
    assert.equal(calls[0].prefer, 'return=minimal');
    assert.equal(calls[1].ce, null);
    assert.equal(calls[1].prefer, null);

    // 2nd sync uses latched legacy headers directly in 1 call
    calls.length = 0;
    const r2 = await client.syncCloudProfile(makeProfile('cors-legacy', 40, { largeOps: 35, withExtensions: true }));
    assert.equal(r2.action, 'synced');
    assert.equal(r2.cloud.rev, 3);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].ce, null);
    assert.equal(calls[0].prefer, null);
  }
});
