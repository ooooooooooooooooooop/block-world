import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createAccountHttpServer, SESSION_COOKIE } from '../server/account/account-http.mjs';
import { createAccountService, createCityTicketVerifier } from '../server/account/account-service.mjs';
import { createEconomyState } from '../src/economy-core.mjs';
import { normalizePortableProfile, resolveProfileSyncDecision } from '../src/profile-portable.mjs';

const ORIGIN = 'https://play.example.test';
const PASSWORD = 'example test password';

async function fixture(t, options = {}, rateLimits = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'block-world-account-test-'));
  const dbPath = join(dir, 'account.sqlite');
  let service;
  let server;
  t.after(async () => {
    try {
      if (server) {
        await new Promise(resolve => {
          server.close(resolve);
          server.closeAllConnections();
        });
      }
    } finally {
      service?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  service = createAccountService({ dbPath, ...options });
  server = createAccountHttpServer({ service, allowedOrigins: [ORIGIN], rateLimits });
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 120_000;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(path, { method = 'GET', body, auth, headers = {}, origin = ORIGIN } = {}) {
    const requestHeaders = { ...headers };
    if (origin !== null) requestHeaders.Origin = origin;
    if (method !== 'GET' && method !== 'OPTIONS') requestHeaders['X-CSRF-Token'] ??= auth?.csrf ?? '1';
    if (auth) requestHeaders.Cookie = auth.cookie;
    if (body !== undefined) requestHeaders['Content-Type'] ??= 'application/json';
    const response = await fetch(base + '/v1/' + path, {
      method, headers: requestHeaders, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status, headers: response.headers,
      body: response.status === 204 ? null : await response.json(),
    };
  }
  const register = (username, options = {}, headers) => request('register', {
    method: 'POST', body: { username, password: PASSWORD, ...options }, headers,
  });
  async function login(username, password = PASSWORD) {
    const result = await request('session', { method: 'POST', body: { username, password } });
    assert.equal(result.status, 200);
    assert.equal(Object.hasOwn(result.body, 'sessionToken'), false);
    const cookie = result.headers.get('set-cookie');
    for (const attribute of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict']) assert.ok(cookie.includes(attribute));
    assert.match(cookie, new RegExp('^' + SESSION_COOKIE + '='));
    return { cookie: cookie.split(';', 1)[0], csrf: result.headers.get('x-csrf-token'), accountId: result.body.accountId };
  }
  return { dbPath, service, request, register, login };
}

function profile(profileId, balance) {
  return normalizePortableProfile({ profileId, economy: { ...createEconomyState(), balance } });
}

test('21 concurrent HTTP registrations for 20 WAL seats have exactly one full response', { timeout: 180_000 }, async t => {
  const api = await fixture(t, { mode: 'open', cap: 20 }, { auth: 40, traffic: 60 });
  const requests = Array.from({ length: 21 }, (_, index) => api.register('player-' + index));
  const results = await Promise.all(requests);
  const winners = results.filter(result => result.status === 201);
  const rejected = results.filter(result => result.status !== 201);
  assert.equal(winners.length, 20);
  assert.equal(new Set(winners.map(result => result.body.accountId)).size, 20);
  assert.deepEqual(rejected.map(result => result.body.code), ['REGISTRATION_FULL']);
  assert.deepEqual(api.service.getRegistrationConfig(), { mode: 'open', cap: 20, used: 20 });
  assert.equal((await api.login(winners[0].body.username)).accountId, winners[0].body.accountId);
  const db = new DatabaseSync(api.dbPath, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(db.prepare('SELECT count(*) AS total FROM accounts').get().total, 20);
  } finally {
    db.close();
  }
});

test('last invitation is consumed once, retries do not use a seat, recovery rotates secrets', async t => {
  let clock = 10_000;
  const api = await fixture(t, { mode: 'invite', cap: 4, now: () => clock }, { auth: 30 });
  const invite = api.service.createInvite({ code: 'last-invite', maxUses: 1, expiresAt: 20_000 });
  const [one, two] = await Promise.all([
    api.register('Ｆｉｒｓｔ', { inviteCode: invite }, { 'Idempotency-Key': 'first-key' }),
    api.register('second', { inviteCode: invite }, { 'Idempotency-Key': 'second-key' }),
  ]);
  const [success] = [one, two].filter(result => result.status === 201);
  assert.equal([one, two].filter(result => result.status === 201).length, 1);
  assert.equal([one, two].find(result => result.status === 403).body.code, 'INVALID_INVITE');
  const username = success.body.username;
  const headers = { 'Idempotency-Key': username + '-key' };
  const retry = await api.register(username.toUpperCase(), { inviteCode: invite }, headers);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.accountId, success.body.accountId);
  assert.equal(retry.body.replayed, true);
  assert.equal(Object.hasOwn(retry.body, 'recoveryCode'), false);
  assert.equal((await api.register(username, { inviteCode: invite, password: 'different password' }, headers))
    .body.code, 'IDEMPOTENCY_KEY_REUSED');
  assert.equal(api.service.getRegistrationConfig().used, 1);
  const auth = await api.login(username);
  const body = { username, recoveryCode: success.body.recoveryCode, newPassword: 'my new password' };
  const restored = await api.request('me/restore', { method: 'POST', body });
  assert.equal(restored.status, 200);
  assert.notEqual(restored.body.recoveryCode, body.recoveryCode);
  assert.equal((await api.request('me/restore', { method: 'POST', body })).status, 401);
  assert.equal((await api.request('me/profile', { auth })).status, 401);
  assert.equal((await api.request('session', { method: 'POST', body: { username, password: PASSWORD } })).status, 401);
  await api.login(username, body.newPassword);
  clock = 20_000;
  api.service.createInvite({ code: 'expired', maxUses: 1, expiresAt: clock });
  assert.equal((await api.register('late-player', { inviteCode: 'expired' })).body.code, 'INVALID_INVITE');
});

test('cloud identity is cookie-bound, CAS preserves both devices and retains five historical revisions', async t => {
  const api = await fixture(t, { mode: 'open', cap: 2 });
  await api.register('alice');
  await api.register('bob');
  const [alice, bob, secondDevice] = await Promise.all([api.login('alice'), api.login('bob'), api.login('alice')]);
  const put = (auth, body, headers) => api.request('me/profile', { method: 'PUT', auth, body, headers });
  const first = profile('alice-local', 45);
  assert.equal((await put(alice, first)).status, 428);
  const saved = await put(alice, first, { 'If-None-Match': '*' });
  assert.equal(saved.status, 201);
  assert.equal(saved.headers.get('etag'), '"1"');
  assert.equal((await api.request('me/profile', { auth: bob })).body.profile, null);
  assert.equal((await api.request('me/profile?accountId=' + alice.accountId, { auth: bob })).status, 404);
  const forged = await put(bob, { ...first, accountId: alice.accountId }, { 'If-Match': '"1"' });
  assert.equal(forged.status, 412);
  assert.equal(forged.body.current, null);
  const own = await put(bob, { ...first, accountId: alice.accountId }, { 'If-None-Match': '*' });
  assert.equal(own.status, 201);
  assert.equal(Object.hasOwn(own.body.profile, 'accountId'), false);
  const cloud = profile('alice-local', 60);
  const local = { profile: profile('alice-local', 15), dirty: true };
  const [committed, stale] = await Promise.all([
    put(alice, cloud, { 'If-Match': '"1"' }),
    put(secondDevice, local.profile, { 'If-Match': '"1"' }),
  ]);
  assert.deepEqual([committed.status, stale.status].sort(), [200, 412]);
  const [winner, conflict] = committed.status === 200 ? [committed, stale] : [stale, committed];
  const losingDevice = committed.status === 200 ? local : { profile: cloud, dirty: true };
  assert.equal(conflict.body.code, 'CONFLICT');
  assert.deepEqual(conflict.body.current.profile, winner.body.profile);
  const decision = resolveProfileSyncDecision({ local: losingDevice, cloud: conflict.body, baseRev: 1 });
  assert.equal(decision.action, 'conflict');
  assert.equal(decision.local.profile.economy.balance, losingDevice.profile.economy.balance);
  assert.equal(decision.cloud.profile.economy.balance, winner.body.profile.economy.balance);
  assert.equal((await put(alice, { ...first, cityState: { blob: '城'.repeat(400_000) } }, { 'If-Match': '2' })).status, 413);
  for (let rev = 2; rev < 8; rev++) {
    const updated = await put(alice, profile('alice-local', rev), { 'If-Match': String(rev) });
    assert.equal(updated.body.rev, rev + 1);
  }
  const db = new DatabaseSync(api.dbPath, { readOnly: true });
  try {
    assert.deepEqual(db.prepare('SELECT rev FROM profile_versions WHERE accountId = ? ORDER BY rev')
      .all(alice.accountId).map(row => row.rev), [3, 4, 5, 6, 7]);
  } finally {
    db.close();
  }
  assert.equal((await api.request('me/profile', { auth: bob })).body.profile.economy.balance, 45);
});

test('Ed25519 tickets are endpoint-bound, one-use, expire, and cannot authorize cloud reads or writes', async t => {
  let clock = 100_000;
  const api = await fixture(t, { mode: 'open', now: () => clock, allowLocalWs: true });
  await api.register('traveller');
  const auth = await api.login('traveller');
  const cityEndpoint = 'wss://city.example.test/city';
  const cityId = 'changsha';
  const issue = endpoint => api.request('city-ticket', {
    method: 'POST', auth, body: { cityEndpoint: endpoint, cityId },
  });
  const saved = await issue(cityEndpoint);
  assert.equal(saved.status, 200);
  const { ticket } = saved.body;
  const publicKeyPem = (await api.request('public-key')).body.publicKeyPem;
  const [header, payload, signature] = ticket.split('.');
  assert.equal(verify(null, Buffer.from(header + '.' + payload),
    createPublicKey(publicKeyPem), Buffer.from(signature, 'base64url')), true);
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.deepEqual(Object.keys(claims).sort(), ['aud', 'cityId', 'exp', 'iss', 'jti', 'sub']);
  assert.equal(claims.sub, createHash('sha256').update(auth.accountId + ':' + cityEndpoint).digest('hex'));
  assert.equal(claims.exp, 160);
  const options = { publicKeyPem, cityEndpoint, cityId, now: () => clock };
  const consume = createCityTicketVerifier(options);
  assert.equal(createCityTicketVerifier({ ...options, cityEndpoint: 'wss://elsewhere.example.test/city' })(ticket), null);
  assert.equal(createCityTicketVerifier({ ...options, cityId: 'chengdu' })(ticket), null);
  assert.deepEqual(consume(ticket), claims);
  assert.equal(consume(ticket), null);
  const next = await issue(cityEndpoint);
  clock += 60_000;
  assert.equal(consume(next.body.ticket), null);
  const ticketAuth = { ...auth, cookie: SESSION_COOKIE + '=' + ticket };
  assert.equal((await api.request('me/profile', { auth: ticketAuth })).status, 401);
  assert.equal((await api.request('me/profile', {
    auth: ticketAuth, method: 'PUT', body: profile('fake', 55),
    headers: { Authorization: 'Bearer ' + ticket, 'If-None-Match': '*' },
  })).status, 401);
  for (const endpoint of ['wss://a:b@city.example.test/city', cityEndpoint + '?', cityEndpoint + '#',
    'ws://city.example.test/city', 'https://city.example.test/city']) assert.equal((await issue(endpoint)).status, 400);
  assert.equal((await issue('ws://127.0.0.1:4173/city')).status, 200);
  const reloaded = createAccountService({ dbPath: api.dbPath });
  try {
    assert.equal(reloaded.getPublicKeyPem(), publicKeyPem);
  } finally {
    reloaded.close();
  }
});

test('exact Origin, CSRF, request rate and logout protect the HTTP routes', async t => {
  const api = await fixture(t, { mode: 'open' }, { auth: 2 });
  assert.equal((await api.request('health', { origin: null })).status, 200);
  const cors = await api.request('session', { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST' } });
  assert.equal(cors.status, 204);
  assert.equal(cors.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(cors.headers.get('access-control-allow-credentials'), 'true');
  assert.equal((await api.request('health', { origin: ORIGIN + '.evil.test' })).status, 403);
  assert.equal((await api.request('session', { method: 'POST', origin: null })).status, 403);
  assert.equal((await api.register('csrf-user', {}, { 'X-CSRF-Token': '' })).body.code, 'CSRF_DENIED');
  await api.register('csrf-user');
  const auth = await api.login('csrf-user');
  assert.equal((await api.register('throttled')).status, 429);
  assert.equal((await api.request('session', {
    method: 'DELETE', auth, headers: { 'X-CSRF-Token': 'wrong' },
  })).body.code, 'CSRF_DENIED');
  assert.equal((await api.request('session', { method: 'DELETE', auth })).status, 204);
  assert.equal((await api.request('me/profile', { auth })).status, 401);
});

test('account cloud round-trips avatar extensions and a rejected edit leaves the current revision untouched',async t=>{
  const api=await fixture(t,{mode:'open',cap:1});
  assert.equal((await api.register('avatar-owner')).status,201);
  const owner=await api.login('avatar-owner');
  const reader=await api.login('avatar-owner');
  const first=profile('avatar-profile',78);
  first.avatarV2={...first.avatarV2,bodyMorph:{height:202,legs:83},
    customColors:{shirt:'#000000'},pixelDecal:{v:1,slot:'chest',rgba:'FF0000FF'+'00000000'.repeat(255)}};
  const saved=await api.request('me/profile',{method:'PUT',auth:owner,body:first,headers:{'If-None-Match':'*'}});
  assert.equal(saved.status,201);
  const invalid={...first,avatarV2:{...first.avatarV2,customColors:{skin:'#ff'}}};
  const proposed=await api.request('me/profile',{method:'PUT',auth:owner,body:invalid,headers:{'If-Match':'"1"'}});
  assert.equal(proposed.status,400);
  const current=await api.request('me/profile',{auth:reader});
  assert.equal(current.headers.get('etag'),'"1"');
  assert.deepEqual(current.body.profile,first);
});
