import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, scryptSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { createAccountHttpServer, SESSION_COOKIE } from '../server/account/account-http.mjs';
import { OAUTH_FLOW_COOKIE, OAUTH_PENDING_COOKIE } from '../server/account/account-oauth.mjs';
import { createAccountService, createCityTicketVerifier } from '../server/account/account-service.mjs';
import { createEconomyState } from '../src/economy-core.mjs';
import { normalizePortableProfile } from '../src/profile-portable.mjs';

const ORIGIN = 'https://play.example.test';
const PASSWORD = 'old test password';
const NEW_PASSWORD = 'new test password';
const EPOCH = 1_800_000_000_000;
const MAIL_SECRET = 'test-only-email-secret-at-least-32-bytes';
const STATE_SECRET = 'test-only-state-secret-at-least-32-bytes';
const CITY = { cityEndpoint: 'wss://city.example.test', cityId: 'changsha' };
const hash = value => createHash('sha256').update(value).digest('hex');
const pkce = value => createHash('sha256').update(value).digest('base64url');
const googleSigningKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const googleJwks = { keys: [{
  ...googleSigningKey.publicKey.export({ format: 'jwk' }), kid: 'test-kid', alg: 'RS256', use: 'sig',
}] };
const config = {
  google: { clientId: 'google-test-id', clientSecret: 'google-test-secret' },
  github: { clientId: 'github-test-id', clientSecret: 'github-test-secret' },
};

const databaseClosers = new Map();

function databaseFile(t) {
  const directory = mkdtempSync(join(tmpdir(), 'block-world-auth-'));
  const path = join(directory, 'account.sqlite');
  const closers = [];
  databaseClosers.set(path, closers);
  t.after(async () => {
    await Promise.all(closers.map(close => close()));
    databaseClosers.delete(path);
    rmSync(directory, { recursive: true, force: true });
  });
  return path;
}

function inspect(path, query, ...params) {
  const db = new DatabaseSync(path);
  try {
    return db.prepare(query).all(...params).map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

function cookie(result, name, sameSite) {
  const value = result.headers.getSetCookie().find(part => part.startsWith(name + '='));
  assert.ok(value, 'Expected ' + name);
  for (const attribute of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=' + sameSite]) {
    assert.ok(value.split('; ').includes(attribute), attribute);
  }
  return value.split(';', 1)[0];
}

const session = result => ({
  cookie: cookie(result, SESSION_COOKIE, 'Strict'), csrf: result.headers.get('x-csrf-token'),
});
const pending = result => ({ cookie: cookie(result, OAUTH_PENDING_COOKIE, 'Strict') });

async function fixture(t, {
  dbPath, mode = 'open', cap = 200, sendCode, email, oauth = {}, serviceOptions = {},
  httpOptions = {}, clock = { value: EPOCH },
} = {}) {
  const messages = [];
  const brokering = providerStub(() => clock.value);
  const service = createAccountService({
    dbPath: dbPath ?? ':memory:', mode, cap, now: () => clock.value,
    email: email === null ? undefined : {
      secret: MAIL_SECRET, randomNumber: () => 42,
      mailer: { async sendCode(message) {
        messages.push(message);
        await sendCode?.(message);
      } },
      ...email,
    },
    oauth: {
      publicOrigin: ORIGIN, stateSecret: STATE_SECRET, googleJwks, ...config,
      fetchImpl: brokering.fetch, ...oauth,
    },
    ...serviceOptions,
  });
  const server = createAccountHttpServer({
    service, allowedOrigins: [ORIGIN], rateLimits: { auth: 100 }, ...httpOptions,
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    service.close();
  };
  if (databaseClosers.has(dbPath)) databaseClosers.get(dbPath).push(close);
  else t.after(close);
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(path, { method = 'GET', auth, body, headers = {}, origin = ORIGIN } = {}) {
    const requestHeaders = { ...headers };
    if (origin !== null) requestHeaders.Origin = origin;
    if (method !== 'GET') requestHeaders['X-CSRF-Token'] ??= auth?.csrf ?? '1';
    if (auth) requestHeaders.Cookie = auth.cookie;
    if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
    const response = await fetch(base + path, {
      method, redirect: 'manual', headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return {
      status: response.status, headers: response.headers,
      body: [204, 303].includes(response.status) ? null : await response.json(),
    };
  }
  const get = (path, auth) => request('/v1/' + path, { auth });
  const post = (path, body = {}, auth, headers) => request('/v1/' + path, { method: 'POST', body, auth, headers });
  const send = (address, purpose = 'register', headers) => post('email/code', { email: address, purpose }, null, headers);
  const verify = (endpoint, email, delivery, options = {}, auth) => post(endpoint, {
    email, challengeId: delivery.body.challengeId, code: '000042', ...options,
  }, auth);
  async function register(email) {
    const response = await send(email);
    assert.equal(response.status, 202);
    const created = await verify('email/register', email, response, { password: PASSWORD });
    assert.equal(created.status, 201);
    return created;
  }
  async function start(provider, claims = {}) {
    const response = await post('oauth/' + provider + '/start');
    assert.equal(response.status, 200);
    const url = new URL(response.body.authorizationUrl);
    assert.equal(url.origin, provider === 'google' ? 'https://accounts.google.com' : 'https://github.com');
    assert.equal(url.searchParams.get('scope'), provider === 'google' ? 'openid email profile' : 'user:email');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('redirect_uri'), ORIGIN + '/api/account/oauth/' + provider + '/callback');
    return { ...brokering.authorize(provider, url, claims), auth: { cookie: cookie(response, OAUTH_FLOW_COOKIE, 'Lax') } };
  }
  async function callback(flow, { query = flow.query, auth = flow.auth, provider = flow.provider, alias = true } = {}) {
    const response = await request((alias ? '/api/account' : '/v1') + '/oauth/' + provider + '/callback?' + query,
      { auth, origin: null });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('location'), /^\/#auth=(ok|pending|error)$/);
    return { ...response, hint: response.headers.get('location').split('=')[1] };
  }
  const authorize = async (provider, claims) => callback(await start(provider, claims));
  return { service, close, clock, messages, request, post, get, send, verify, register, start, callback, authorize, brokering };
}

// The provider stub enforces PKCE at the token endpoint and signs real RS256
// tokens so the service executes the production verification path.
function providerStub(now) {
  const codes = new Map();
  const tokens = new Map();
  const requests = [];
  function authorize(provider, url, claims) {
    const code = randomBytes(16).toString('hex');
    const state = url.searchParams.get('state');
    codes.set(code, { provider, url, claims });
    return { provider, state, code, query: new URLSearchParams({ code, state }).toString() };
  }
  async function fetchImpl(url, options) {
    requests.push(url);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    if (url === 'https://oauth2.googleapis.com/token' || url === 'https://github.com/login/oauth/access_token') {
      const provider = url.includes('google') ? 'google' : 'github';
      const body = options.body;
      const record = codes.get(body.get('code'));
      if (!record || record.provider !== provider ||
          pkce(body.get('code_verifier')) !== record.url.searchParams.get('code_challenge') || record.claims.rejectPkce) {
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      codes.delete(body.get('code'));
      assert.equal(body.get('client_id'), config[provider].clientId);
      assert.equal(body.get('client_secret'), config[provider].clientSecret);
      assert.equal(body.get('redirect_uri'), record.url.searchParams.get('redirect_uri'));
      const access = 'test-access-' + body.get('code');
      tokens.set(access, record);
      if (provider === 'github') return Response.json({ access_token: access });
      const second = Math.floor(now() / 1000);
      const claims = {
        iss: 'https://accounts.google.com', aud: config.google.clientId, sub: 'google-subject',
        email: 'resident@gmail.com', email_verified: true,
        exp: second + 300, iat: second, nonce: record.url.searchParams.get('nonce'),
        at_hash: createHash('sha256').update(access).digest().subarray(0, 16).toString('base64url'),
        ...record.claims,
      };
      const jwtPart = value => Buffer.from(JSON.stringify(value)).toString('base64url');
      const payload = jwtPart({ alg: 'RS256', kid: record.claims.kid ?? 'test-kid' }) + '.' + jwtPart(claims);
      const signature = sign('RSA-SHA256', Buffer.from(payload), googleSigningKey.privateKey);
      if (record.claims.badSignature) signature[0] ^= 1;
      return Response.json({ access_token: access, id_token: payload + '.' + signature.toString('base64url') });
    }
    const record = tokens.get(options.headers?.Authorization?.slice(7));
    assert.equal(record?.provider, 'github');
    if (url === 'https://api.github.com/user') return Response.json({ id: 1234, login: 'gh_old_name', ...record.claims.user });
    assert.match(url, /^https:\/\/api\.github\.com\/user\/emails\?per_page=100&page=[12]$/);
    if (record.claims.pages && url.endsWith('=1')) {
      return Response.json([], { headers: { Link: '<https://other.invalid/>; rel="next"' } });
    }
    return Response.json(record.claims.emails ?? [{ email: 'gh@example.test', primary: true, verified: true }]);
  }
  return { fetch: fetchImpl, authorize, requests };
}

function createLegacyDatabase(path) {
  const db = new DatabaseSync(path);
  const accountId = 'legacy-account-id';
  const username = 'legacy-resident';
  const savedSession = randomBytes(32).toString('base64url');
  const recoveryCode = randomBytes(32).toString('base64url');
  const salt = randomBytes(16);
  const passwordHash = scryptSync(PASSWORD, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  const key = generateKeyPairSync('ed25519');
  const profile = normalizePortableProfile({ profileId: 'legacy-profile', economy: createEconomyState() });
  const payload = JSON.stringify(profile);
  try {
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS accounts (
    accountId TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, salt BLOB NOT NULL,
    passwordHash BLOB NOT NULL, recoveryHash TEXT NOT NULL UNIQUE
  ) STRICT;
  CREATE TABLE IF NOT EXISTS beta_config (
    id INTEGER PRIMARY KEY CHECK (id = 1), mode TEXT NOT NULL CHECK (mode IN ('closed','invite','open')),
    cap INTEGER NOT NULL CHECK (cap >= 0), used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY, maxUses INTEGER NOT NULL CHECK (maxUses > 0),
    used INTEGER NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND maxUses), expiresAt INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    sessionHash TEXT PRIMARY KEY, accountId TEXT NOT NULL REFERENCES accounts(accountId), expiresAt INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_account ON sessions(accountId);
  CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expiresAt);
  CREATE TABLE IF NOT EXISTS profiles (
    accountId TEXT PRIMARY KEY REFERENCES accounts(accountId), rev INTEGER NOT NULL,
    etag TEXT NOT NULL, payloadJson TEXT NOT NULL, sha256 TEXT NOT NULL, updatedAt INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS profile_versions (
    accountId TEXT NOT NULL REFERENCES accounts(accountId), rev INTEGER NOT NULL,
    etag TEXT NOT NULL, payloadJson TEXT NOT NULL, sha256 TEXT NOT NULL, updatedAt INTEGER NOT NULL,
    PRIMARY KEY (accountId, rev)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS register_idempotency (
    keyHash TEXT PRIMARY KEY, accountId TEXT NOT NULL REFERENCES accounts(accountId), inviteHash TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS account_signing_key (
    id INTEGER PRIMARY KEY CHECK (id = 1), privateKey BLOB NOT NULL
  ) STRICT;
    `);
    db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?)').run(accountId, username, salt, passwordHash, hash(recoveryCode));
    db.prepare("INSERT INTO beta_config VALUES (1, 'invite', 200, 199)").run();
    db.prepare('INSERT INTO invites VALUES (?, 2, 1, ?)').run(hash('last-ticket'), EPOCH + 600_000);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(savedSession), accountId, EPOCH + 600_000);
    db.prepare('INSERT INTO profiles VALUES (?, 2, ?, ?, ?, ?)').run(accountId, '"2"', payload, hash(payload), EPOCH);
    db.prepare('INSERT INTO profile_versions VALUES (?, 1, ?, ?, ?, ?)').run(accountId, '"1"', payload, hash(payload), EPOCH);
    db.prepare('INSERT INTO account_signing_key VALUES (1, ?)').run(key.privateKey.export({ type: 'pkcs8', format: 'der' }));
  } finally {
    db.close();
  }
  return { accountId, username, savedSession, recoveryCode, profile, publicKeyPem: key.publicKey.export({ type: 'spki', format: 'pem' }) };
}

test('five-column WAL database migrates in place and legacy credentials, drafts, history, tickets and invitations survive', async t => {
  const dbPath = databaseFile(t);
  const legacy = createLegacyDatabase(dbPath);
  assert.equal(inspect(dbPath, 'PRAGMA table_info(accounts)').length, 5);
  const api = await fixture(t, { dbPath });
  assert.deepEqual(inspect(dbPath, 'SELECT accountId, email, email_verified_at, password_enabled FROM accounts'),
    [{ accountId: legacy.accountId, email: null, email_verified_at: null, password_enabled: 1 }]);
  assert.deepEqual(inspect(dbPath, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
  assert.deepEqual(inspect(dbPath, 'PRAGMA foreign_key_check'), []);
  assert.deepEqual(api.service.getRegistrationConfig(), { mode: 'invite', cap: 200, used: 199 });
  assert.deepEqual(inspect(dbPath, 'SELECT maxUses, used FROM invites'), [{ maxUses: 2, used: 1 }]);
  assert.deepEqual(inspect(dbPath, 'SELECT rev FROM profile_versions'), [{ rev: 1 }]);
  const auth = { cookie: SESSION_COOKIE + '=' + legacy.savedSession };
  const restored = await api.get('session', auth);
  assert.equal(restored.body.accountId, legacy.accountId);
  assert.equal(restored.body.email, null);
  auth.csrf = restored.headers.get('x-csrf-token');
  const profile = await api.get('me/profile', auth);
  assert.equal(profile.body.rev, 2);
  assert.deepEqual(profile.body.profile, legacy.profile);
  assert.equal((await api.get('public-key')).body.publicKeyPem, legacy.publicKeyPem);
  const ticket = await api.post('city-ticket', CITY, auth);
  assert.ok(createCityTicketVerifier({ ...CITY, publicKeyPem: legacy.publicKeyPem, now: () => EPOCH })(ticket.body.ticket));
  const password = await api.post('session', { username: legacy.username, password: PASSWORD });
  assert.equal(password.body.accountId, legacy.accountId);
  await api.close();
  const reopened = await fixture(t, { dbPath });
  assert.equal((await reopened.get('session', auth)).body.accountId, legacy.accountId);
  const recovered = await reopened.post('me/restore', { username: legacy.username, recoveryCode: legacy.recoveryCode, newPassword: NEW_PASSWORD });
  assert.equal(recovered.status, 200);
  assert.notEqual(recovered.body.recoveryCode, legacy.recoveryCode);
  assert.equal((await reopened.get('session', auth)).status, 401);
  assert.equal((await reopened.post('session', { identifier: legacy.username, password: NEW_PASSWORD })).body.accountId, legacy.accountId);
});

test('email capability, legacy registration switch, expected origins and CSRF are enforced', async t => {
  const api = await fixture(t, { email: null, oauth: { publicOrigin: 'http://play.example.test' },
    serviceOptions: { legacyUsernameRegistrationEnabled: false } });
  const capabilities = await api.request('/api/account/capabilities');
  assert.deepEqual(capabilities.body, {
    emailCodeEnabled: false,
    usernameRegisterEnabled: false,
    oauth: { google: false, github: false },
    registrationMode: 'open',
  });
  assert.deepEqual((await api.get('capabilities')).body, capabilities.body);
  assert.equal((await api.send('resident@example.test')).body.code, 'EMAIL_CODE_DISABLED');
  assert.equal((await api.send('resident@example.test')).status, 503);
  assert.equal((await api.post('register', { username: 'resident', password: PASSWORD })).body.code, 'EMAIL_VERIFICATION_REQUIRED');
  assert.equal((await api.post('oauth/google/start')).body.code, 'OAUTH_DISABLED');
  assert.equal((await api.get('session')).body.code, 'UNAUTHENTICATED');
  assert.equal((await api.get('session?extra=yes')).status, 404);
  assert.equal((await api.request('/v1/email/code', {
    method: 'POST', body: {}, origin: 'https://elsewhere.example.test',
  })).body.code, 'ORIGIN_DENIED');
  assert.equal((await api.post('oauth/complete', {}, null, { 'X-CSRF-Token': 'untrusted' })).body.code, 'CSRF_DENIED');
});

test('Resend port uses fixed URL, stable idempotency, bounded retry and leading-zero code', async t => {
  const calls = [];
  const api = await fixture(t, { email: {
    apiKey: 'test-resend-key', mailer: undefined,
    fetchImpl: async (url, options) => {
      calls.push({ url, ...options });
      if (calls.length === 1) throw new Error('simulated network interruption');
      return Response.json({ id: 'provider-ack' });
    },
  } });
  const challenge = await api.send(' Alice+Tag@BÜCHER.example ');
  assert.equal(challenge.status, 202);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, 'https://api.resend.com/emails');
    assert.equal(call.redirect, 'error');
    assert.equal(call.headers['Idempotency-Key'], 'auth-code/' + challenge.body.challengeId);
    assert.equal(call.body, calls[0].body);
    assert.deepEqual(JSON.parse(call.body).to, ['alice+tag@xn--bcher-kva.example']);
    assert.match(JSON.parse(call.body).text, /000042/);
  }
  const created = await api.verify('email/register', 'ALICE+tag@bücher.example', challenge, { password: PASSWORD });
  assert.equal(created.status, 201);
  assert.equal(created.body.email, 'alice+tag@xn--bcher-kva.example');
  assert.equal((await api.get('session', session(created))).body.email, created.body.email);
  assert.equal((await api.post('session', { identifier: 'alice+tag@BÜCHER.example', password: PASSWORD })).status, 200);
});

test('email challenge purpose, address, 60-second cooldown, resend, 5-minute expiry and attempt budget', async t => {
  const api = await fixture(t, { email: { randomNumber: (() => { let value = 41; return () => ++value; })() } });
  const email = 'resident@example.test';
  const first = await api.send(email);
  const cool = await api.send(email.toUpperCase(), 'login');
  assert.equal(cool.status, 429);
  assert.equal(cool.headers.get('retry-after'), '60');
  assert.equal((await api.verify('email/session', email, first)).body.code, 'INVALID_EMAIL_CODE');
  assert.equal((await api.verify('email/register', 'other@example.test', first, { password: PASSWORD })).body.code,
    'INVALID_EMAIL_CODE');
  api.clock.value += 60_000;
  const second = await api.send(email);
  assert.equal(second.status, 202);
  assert.equal((await api.verify('email/register', email, first, { password: PASSWORD })).body.code, 'EMAIL_CODE_EXPIRED');
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await api.verify('email/register', email, second, { password: PASSWORD })).body.code, 'INVALID_EMAIL_CODE');
  }
  assert.equal((await api.verify('email/register', email, second, { password: PASSWORD, code: '000043' })).body.code,
    'EMAIL_CODE_EXPIRED');
  const third = await api.send('expiry@example.test');
  api.clock.value += 300_000;
  assert.equal((await api.verify('email/register', 'expiry@example.test', third, { password: PASSWORD, code: '000044' }))
    .body.code, 'EMAIL_CODE_EXPIRED');
});

test('rejected deliveries preserve cooldown and the earlier valid code; public login/reset lookups behave alike', async t => {
  let fail = false;
  const api = await fixture(t, {
    sendCode() {
      if (fail) throw Object.assign(new Error('synthetic rejection'), { retryable: false });
    },
  });
  const existing = 'person@example.test';
  const known = await api.send(existing);
  api.clock.value += 60_000;
  fail = true;
  const failed = await api.send(existing);
  assert.equal(failed.status, 503);
  assert.equal(failed.body.code, 'MAIL_TEMPORARILY_UNAVAILABLE');
  assert.equal((await api.send(existing)).status, 429);
  const created = await api.verify('email/register', existing, known, { password: PASSWORD });
  assert.equal(created.status, 201);
  api.clock.value += 60_000;
  for (const [purpose, endpoint] of [['login', 'email/session'], ['reset_password', 'email/reset-password']]) {
    const unknown = 'unknown@example.test';
    const issued = await Promise.all([api.send(existing, purpose), api.send(unknown, purpose)]);
    for (const delivery of issued) {
      assert.equal(delivery.status, 202);
      assert.match(delivery.body.challengeId, /^[\w-]{43}$/);
      assert.deepEqual(delivery.body, { challengeId: delivery.body.challengeId, retryAfterSeconds: 60 });
    }
    await tick();
    const options = { code: '999999', newPassword: NEW_PASSWORD };
    const [knownResult, unknownResult] = await Promise.all([
      api.verify(endpoint, existing, issued[0], options), api.verify(endpoint, unknown, issued[1], options),
    ]);
    assert.deepEqual(knownResult.body, unknownResult.body);
    api.clock.value += 60_000;
    // Keep the two probes within the configured IP limit for each time window.
    api.clock.value += 600_000;
  }
  assert.equal(api.messages.filter(message => message.to === 'unknown@example.test').length, 0);
  assert.equal(api.service.getMailMetrics().failure, 3);
});

test('interrupted send is deduplicated across a reopen and a stale reservation cannot become active', async t => {
  const dbPath = databaseFile(t);
  const address = 'interrupted@example.test';
  let unblock;
  const holding = new Promise(resolve => { unblock = resolve; });
  const api = await fixture(t, { dbPath, sendCode: () => holding });
  t.after(unblock);
  const original = api.send(address);
  await onceMail(api);
  const [reservation] = inspect(dbPath, 'SELECT id, send_state, salt, code_hash, ip FROM email_verifications');
  assert.equal(reservation.send_state, 'sending');
  assert.match(reservation.salt, /^[a-f0-9]{32}$/);
  assert.match(reservation.code_hash, /^[a-f0-9]{64}$/);
  assert.match(reservation.ip, /^[a-f0-9]{64}$/);
  const reopened = await fixture(t, { dbPath, clock: api.clock });
  assert.equal((await reopened.send(address, 'login')).status, 429);
  assert.equal(reopened.messages.length, 0);
  api.clock.value += 300_000;
  const replacement = await reopened.send(address);
  assert.equal(replacement.status, 202);
  unblock();
  assert.equal((await original).status, 503);
  assert.equal((await reopened.verify('email/register', address, replacement, { password: PASSWORD })).status, 201);
  assert.equal(inspect(dbPath, 'SELECT send_state FROM email_verifications WHERE id = ?', reservation.id)[0].send_state, 'failed');
});

test('a closed service leaves only the sending reservation after a public mail lookup', async t => {
  const dbPath = databaseFile(t);
  const address = 'restart@example.test';
  let unblock;
  const holding = new Promise(resolve => { unblock = resolve; });
  const api = await fixture(t, { dbPath, sendCode: message => message.purpose === 'login' ? holding : undefined });
  t.after(unblock);
  await api.register(address);
  api.clock.value += 60_000;
  const delivery = await api.send(address, 'login');
  assert.equal(delivery.status, 202);
  await tick();
  assert.equal(api.messages.filter(message => message.purpose === 'login').length, 1);
  await api.close();
  unblock();
  const restarted = await fixture(t, { dbPath, clock: api.clock });
  assert.equal((await restarted.send(address, 'login')).status, 429);
  assert.equal(restarted.messages.length, 0);
  const stored = inspect(dbPath, 'SELECT send_state FROM email_verifications WHERE id = ?', delivery.body.challengeId);
  assert.deepEqual(stored, [{ send_state: 'sending' }]);
  api.clock.value += 300_000;
  assert.equal((await restarted.verify('email/session', address, delivery)).body.code, 'EMAIL_CODE_EXPIRED');
  const retry = await restarted.send(address, 'login');
  await tick();
  assert.equal((await restarted.verify('email/session', address, retry)).status, 200);
});

async function onceMail(api) {
  const deadline = performance.now() + 2000;
  while (!api.messages.length && performance.now() < deadline) await tick();
  assert.ok(api.messages.length, 'Expected in-flight mail');
}

test('proxy client IP is usable only behind an explicitly trusted, normalized peer', async t => {
  for (const trusted of [false, true]) {
    const api = await fixture(t, { httpOptions: { trustedProxyIps: trusted ? ['::ffff:127.0.0.1'] : [] } });
    for (let index = 1; index <= 6; index++) {
      const result = await api.send('addr' + index + '@example.test', 'register', { 'X-Block-Client-IP': '192.0.2.' + index });
      assert.equal(result.status, !trusted && index === 6 ? 429 : 202);
    }
    if (trusted) {
      for (let index = 1; index <= 6; index++) {
        const result = await api.send('other' + index + '@example.test', 'register', { 'X-Block-Client-IP': '192.0.2.10, 192.0.2.11' });
        assert.equal(result.status, index === 6 ? 429 : 202);
      }
    }
  }
});

test('bind challenges require the originating account and live session; password reset rotates credentials and revokes codes', async t => {
  const api = await fixture(t);
  const legacy = await api.post('register', { username: 'legacy-player', password: PASSWORD });
  const other = await api.post('register', { username: 'other-player', password: PASSWORD });
  const authA = session(await api.post('session', { username: legacy.body.username, password: PASSWORD }));
  const authB = session(await api.post('session', { username: legacy.body.username, password: PASSWORD }));
  const authOther = session(await api.post('session', { username: other.body.username, password: PASSWORD }));
  const email = 'bound@example.test';
  assert.equal((await api.post('me/email/code', { email, password: 'bad password' }, authA)).status, 401);
  const challenge = await api.post('me/email/code', { email, password: PASSWORD }, authA);
  assert.equal(challenge.status, 202);
  assert.equal((await api.verify('email/session', email, challenge)).status, 400);
  assert.equal((await api.verify('me/email', email, challenge, {}, authB)).status, 400);
  assert.equal((await api.verify('me/email', email, challenge, {}, authOther)).status, 400);
  const bound = await api.verify('me/email', email.toUpperCase(), challenge, {}, authA);
  assert.equal(bound.status, 200);
  assert.equal(bound.body.email, email);
  assert.equal((await api.get('session', authA)).body.email, email);
  api.clock.value += 60_000;
  const loginCode = await api.send(email, 'login');
  await tick();
  assert.equal((await api.verify('email/session', email, loginCode)).body.accountId, legacy.body.accountId);
  api.clock.value += 60_000;
  const outstanding = await api.send(email, 'login');
  api.clock.value += 60_000;
  const resetCode = await api.send(email, 'reset_password');
  await tick();
  const reset = await api.verify('email/reset-password', email, resetCode, { newPassword: NEW_PASSWORD });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.email, email);
  assert.notEqual(reset.body.recoveryCode, legacy.body.recoveryCode);
  assert.equal((await api.verify('email/session', email, outstanding)).status, 400);
  assert.equal((await api.get('session', authA)).status, 401);
  assert.equal((await api.get('session', authB)).status, 401);
  assert.equal((await api.get('session', session(reset))).body.accountId, legacy.body.accountId);
  assert.equal((await api.post('session', { identifier: email, password: PASSWORD })).status, 401);
  assert.equal((await api.post('session', { identifier: email, password: NEW_PASSWORD })).status, 200);
  assert.equal((await api.post('me/restore', {
    username: legacy.body.username, recoveryCode: legacy.body.recoveryCode, newPassword: PASSWORD,
  })).status, 401);
});

test('email challenges and invitation seats have one winner across two connections', async t => {
  const dbPath = databaseFile(t);
  createLegacyDatabase(dbPath);
  const one = await fixture(t, { dbPath });
  const two = await fixture(t, { dbPath });
  const first = 'first@example.test';
  const second = 'second@example.test';
  const [a, b] = await Promise.all([one.send(first), two.send(second)]);
  assert.deepEqual([a.status, b.status], [202, 202]);
  const options = { password: PASSWORD, inviteCode: 'last-ticket' };
  const results = await Promise.all([
    one.verify('email/register', first, a, options), two.verify('email/register', first, a, options),
    one.verify('email/register', second, b, options),
  ]);
  assert.equal(results.filter(result => result.status === 201).length, 1);
  assert.equal(results.filter(result => result.body.code === 'REGISTRATION_FULL').length, results[0].status === 201 ||
    results[1].status === 201 ? 1 : 2);
  assert.equal(one.service.getRegistrationConfig().used, 200);
  assert.equal(inspect(dbPath, 'SELECT used FROM invites')[0].used, 2);
  assert.equal(inspect(dbPath, 'SELECT count(*) AS total FROM accounts')[0].total, 2);
  assert.equal((await two.post('session', { username: 'legacy-resident', password: PASSWORD })).status, 200);
  assert.equal((await two.post('register', { username: 'new-resident', password: PASSWORD, inviteCode: 'last-ticket' })).body.code,
    'REGISTRATION_FULL');
});

test('a concurrent email challenge replay cannot create a second account with seats available', async t => {
  const dbPath = databaseFile(t);
  const one = await fixture(t, { dbPath, mode: 'invite', cap: 2 });
  const two = await fixture(t, { dbPath });
  const inviteCode = one.service.createInvite({ code: 'same-challenge', maxUses: 2, expiresAt: EPOCH + 1000 });
  const email = 'shared-challenge@example.test';
  const challenge = await one.send(email);
  const response = await Promise.all([one, two].map(api => api.verify('email/register', email, challenge, {
    password: PASSWORD, inviteCode,
  })));
  assert.deepEqual(response.map(result => result.status).sort(), [201, 400]);
  assert.equal(response.find(result => result.status === 400).body.code, 'EMAIL_CODE_EXPIRED');
  assert.equal(one.service.getRegistrationConfig().used, 1);
  assert.equal(inspect(dbPath, 'SELECT used FROM invites')[0].used, 1);
  assert.equal(inspect(dbPath, 'SELECT count(*) AS total FROM sessions')[0].total, 1);
});

test('Google and GitHub return stable sessions, cloud and tickets even after provider emails change', async t => {
  const dbPath = databaseFile(t);
  const api = await fixture(t, { dbPath });
  const google = await api.authorize('google');
  assert.equal(google.hint, 'ok');
  const auth = session(google);
  assert.ok(auth.csrf);
  const account = await api.get('session', auth);
  assert.equal(account.status, 200);
  assert.equal(account.headers.get('x-csrf-token'), auth.csrf);
  const saved = await api.request('/v1/me/profile', {
    method: 'PUT', auth, body: normalizePortableProfile({ profileId: 'oauth-profile', economy: createEconomyState() }),
    headers: { 'If-None-Match': '*' },
  });
  assert.equal(saved.status, 201);
  assert.ok(createCityTicketVerifier({
    ...CITY, publicKeyPem: api.service.getPublicKeyPem(), now: () => api.clock.value,
  })((await api.post('city-ticket', CITY, auth)).body.ticket));
  assert.equal((await api.post('session', { identifier: 'resident@gmail.com', password: PASSWORD })).status, 401);

  const github = await api.authorize('github', { pages: true });
  assert.equal(github.hint, 'ok');
  const githubId = (await api.get('session', session(github))).body.accountId;
  assert.notEqual(githubId, account.body.accountId);
  api.service.configureRegistration({ mode: 'closed', cap: 0 });
  const renamedGoogle = await api.authorize('google', { email: 'new@gmail.com', email_verified: false });
  assert.equal(renamedGoogle.hint, 'ok');
  assert.equal((await api.get('me/profile', session(renamedGoogle))).body.profile.profileId, 'oauth-profile');
  const renamedGithub = await api.authorize('github', { user: { login: 'gh_renamed' }, emails: [] });
  assert.equal(renamedGithub.hint, 'ok');
  assert.equal((await api.get('session', session(renamedGithub))).body.accountId, githubId);
  assert.deepEqual(inspect(dbPath, 'SELECT provider, provider_user_id FROM account_identities ORDER BY provider'),
    [{ provider: 'github', provider_user_id: '1234' }, { provider: 'google', provider_user_id: 'google-subject' }]);
  assert.deepEqual(inspect(dbPath, 'SELECT email, password_enabled FROM accounts ORDER BY email'),
    [{ email: 'gh@example.test', password_enabled: 0 }, { email: 'resident@gmail.com', password_enabled: 0 }]);
  const logout = await api.request('/v1/session', { method: 'DELETE', auth });
  assert.equal(logout.status, 204);
  assert.equal((await api.get('session', auth)).status, 401);

  const change = await api.send('resident@gmail.com', 'reset_password');
  await tick();
  assert.equal((await api.verify('email/reset-password', 'resident@gmail.com', change, { newPassword: NEW_PASSWORD })).status, 200);
  assert.equal((await api.post('session', { identifier: 'resident@gmail.com', password: NEW_PASSWORD })).status, 200);
});

test('callbacks reject canceled, replayed, provider-mismatched, expired and cross-browser state', async t => {
  const api = await fixture(t);
  const flow = await api.start('google');
  const other = await api.start('google');
  assert.equal((await api.callback(flow, { auth: other.auth })).hint, 'error');
  assert.equal((await api.callback(flow, { provider: 'github' })).hint, 'error');
  assert.equal((await api.callback(flow, { query: flow.query + '&state=' + flow.state })).hint, 'error');
  assert.equal(api.brokering.requests.length, 0);
  assert.equal((await api.callback(flow, { alias: false })).hint, 'ok');
  assert.equal((await api.callback(flow)).hint, 'error');
  const canceled = await api.start('github');
  assert.equal((await api.callback(canceled, { query: 'error=access_denied&state=' + canceled.state })).hint, 'error');
  assert.equal((await api.callback(canceled)).hint, 'error');
  api.clock.value += 600_000;
  assert.equal((await api.callback(other)).hint, 'error');
  assert.equal(api.brokering.requests.length, 1);
});

test('bad OAuth exchange, Google signature and claim mismatches, and missing verified provider emails fail closed', async t => {
  const api = await fixture(t);
  const invalidGoogle = [
    { rejectPkce: true }, { badSignature: true }, { kid: 'unknown-kid' },
    { iss: 'https://oauth2.googleapis.com' }, { aud: 'other-client' }, { azp: 'other-client' },
    { aud: [config.google.clientId, 'other-client'] }, { nonce: 'incorrect' },
    { at_hash: 'unrelated' }, { exp: EPOCH / 1000 }, { iat: EPOCH / 1000 + 61 },
    { sub: '' }, { email_verified: 'true' },
  ];
  for (const claims of invalidGoogle) assert.equal((await api.authorize('google', claims)).hint, 'error', JSON.stringify(claims));
  const invalidGithub = [
    { rejectPkce: true }, { user: { id: '1234' } },
    { emails: [{ email: 'public@example.test', primary: true, verified: false }] },
    { emails: [{ email: 'second@example.test', primary: false, verified: true }] },
    { emails: ['one', 'two'].map(name => ({ email: name + '@example.test', primary: true, verified: true })) },
  ];
  for (const claims of invalidGithub) assert.equal((await api.authorize('github', claims)).hint, 'error', JSON.stringify(claims));
  assert.equal(api.service.getRegistrationConfig().used, 0);
  assert.equal((await api.authorize('google', { aud: [config.google.clientId, 'other-client'], azp: config.google.clientId })).hint, 'ok');
});

test('Google external email requires local proof on the original pending token; verified primary GitHub can attach in closed mode', async t => {
  const dbPath = databaseFile(t);
  const api = await fixture(t, { dbPath });
  const email = 'resident@example.test';
  const local = await api.register(email);
  api.service.configureRegistration({ mode: 'closed', cap: 1 });
  const details = { email, sub: 'external-google' };
  const needsProof = await api.authorize('google', details);
  assert.equal(needsProof.hint, 'pending');
  const token = pending(needsProof);
  const separate = pending(await api.authorize('google', details));
  const state = await api.get('oauth/pending', token);
  assert.deepEqual(state.body, { ok: true, status: 200, flow: 'email_confirmation', expiresAt: EPOCH + 600_000 });
  assert.equal((await api.post('oauth/pending/email/code', {}, token)).status, 429);
  api.clock.value += 60_000;
  const delivery = await api.post('oauth/pending/email/code', {}, token);
  assert.equal(delivery.status, 202);
  const verify = { challengeId: delivery.body.challengeId, code: '000042' };
  assert.equal((await api.post('oauth/complete', verify, separate)).status, 400);
  assert.equal((await api.verify('email/session', email, delivery)).status, 400);
  const complete = await api.post('oauth/complete', verify, token);
  assert.equal(complete.status, 200);
  assert.equal(complete.body.accountId, local.body.accountId);
  assert.equal((await api.get('oauth/pending', token)).status, 401);
  const github = await api.authorize('github', { emails: [{ email, primary: true, verified: true }] });
  assert.equal(github.hint, 'ok');
  assert.equal((await api.get('session', session(github))).body.accountId, local.body.accountId);
  assert.equal((await api.authorize('github', { user: { id: 5678 }, emails: [{ email, primary: true, verified: true }] })).hint, 'error');
  assert.equal(api.service.getRegistrationConfig().used, 1);
  assert.equal(inspect(dbPath, 'SELECT count(*) AS total FROM account_identities')[0].total, 2);
});

test('Google hosted email attaches to the verified account and external email stays a provider snapshot', async t => {
  const dbPath = databaseFile(t);
  const api = await fixture(t, { dbPath });
  const local = await api.register('workspace@example.test');
  const workspace = await api.authorize('google', { email: 'workspace@example.test', hd: 'example.test', sub: 'workspace' });
  assert.equal(workspace.hint, 'ok');
  assert.equal((await api.get('session', session(workspace))).body.accountId, local.body.accountId);
  const external = await api.authorize('google', { email: 'external@example.test', sub: 'external' });
  assert.equal(external.hint, 'ok');
  assert.equal(inspect(dbPath, 'SELECT email FROM accounts WHERE accountId = ?',
    (await api.get('session', session(external))).body.accountId)[0].email, null);
  assert.equal(inspect(dbPath, "SELECT email FROM account_identities WHERE provider_user_id = 'external'")[0].email, 'external@example.test');
  assert.equal((await api.authorize('google', { email: 'workspace@example.test', hd: 'example.test', sub: 'another-workspace' })).hint,
    'error');
});

test('OAuth pending same-token and same-provider races consume one invitation and one seat', async t => {
  const dbPath = databaseFile(t);
  const one = await fixture(t, { dbPath, mode: 'invite', cap: 1 });
  const two = await fixture(t, { dbPath });
  const invite = one.service.createInvite({ code: 'oauth-invite', expiresAt: EPOCH + 60_000 });
  const a = pending(await one.authorize('github'));
  const b = pending(await two.authorize('github'));
  const [first, duplicate, sameIdentity] = await Promise.all([
    one.post('oauth/complete', { inviteCode: invite }, a),
    two.post('oauth/complete', { inviteCode: invite }, a),
    two.post('oauth/complete', { inviteCode: invite }, b),
  ]);
  assert.equal([first, duplicate].filter(result => result.status === 401).length, 1);
  const success = [first, duplicate].find(result => result.status === 200);
  assert.ok(success);
  assert.equal(sameIdentity.body.accountId, success.body.accountId);
  assert.equal(one.service.getRegistrationConfig().used, 1);
  assert.equal(inspect(dbPath, 'SELECT used FROM invites')[0].used, 1);
  assert.equal(inspect(dbPath, 'SELECT count(*) AS total FROM account_identities')[0].total, 1);
});

test('pending completion rechecks closed/open modes, invite expiry, seat caps, cancel and expiry', async t => {
  const api = await fixture(t, { mode: 'invite', cap: 1 });
  const invite = api.service.createInvite({ code: 'short-invite', expiresAt: EPOCH + 1000 });
  const deferred = pending(await api.authorize('google'));
  assert.equal((await api.get('oauth/pending', deferred)).body.flow, 'invite');
  assert.equal((await api.post('oauth/complete', {}, deferred)).body.code, 'INVALID_INVITE');
  api.clock.value += 1000;
  assert.equal((await api.post('oauth/complete', { inviteCode: invite }, deferred)).body.code, 'INVALID_INVITE');
  api.service.configureRegistration({ mode: 'closed', cap: 1 });
  assert.equal((await api.post('oauth/complete', { inviteCode: invite }, deferred)).body.code, 'REGISTRATION_CLOSED');
  assert.equal((await api.authorize('github')).hint, 'error');
  api.service.configureRegistration({ mode: 'open', cap: 1 });
  assert.equal((await api.post('oauth/complete', { inviteCode: invite }, deferred)).status, 200);
  assert.equal((await api.authorize('github')).hint, 'error');
  api.service.configureRegistration({ mode: 'invite', cap: 2 });
  const canceled = pending(await api.authorize('github'));
  assert.equal((await api.request('/v1/oauth/pending', { method: 'DELETE', auth: canceled })).status, 204);
  assert.equal((await api.post('oauth/complete', { inviteCode: invite }, canceled)).body.code, 'OAUTH_PENDING_INVALID');
  const expiry = pending(await api.authorize('github'));
  api.clock.value += 600_000;
  assert.equal((await api.get('oauth/pending', expiry)).status, 401);
  const exhausted = pending(await api.authorize('github'));
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await api.post('oauth/complete', { inviteCode: 'wrong' }, exhausted)).body.code, 'INVALID_INVITE');
  }
  assert.equal((await api.get('oauth/pending', exhausted)).status, 401);
});

test('pending invite converts to ownership confirmation if an external address is registered meanwhile', async t => {
  const api = await fixture(t, { mode: 'invite' });
  const email = 'newly-owned@example.test';
  const google = pending(await api.authorize('google', { email, sub: 'external-before-registration' }));
  api.service.configureRegistration({ mode: 'open', cap: 2 });
  const local = await api.register(email);
  const converted = await api.post('oauth/complete', {}, google);
  assert.equal(converted.body.flow, 'email_confirmation');
  assert.equal(converted.body.expiresAt, EPOCH + 600_000);
  assert.equal((await api.get('oauth/pending', google)).status, 401);
  api.clock.value += 60_000;
  const proof = pending(converted);
  const delivery = await api.post('oauth/pending/email/code', {}, proof);
  assert.equal((await api.post('oauth/complete', { challengeId: delivery.body.challengeId, code: '000042' }, proof)).body.accountId,
    local.body.accountId);
  assert.equal(api.service.getRegistrationConfig().used, 1);
});
