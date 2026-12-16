import {
  createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID,
  scryptSync, sign, timingSafeEqual, verify,
} from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { normalizePortableProfile } from '../../src/profile-portable.mjs';

export const PROFILE_MAX_BYTES = 1024 * 1024;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TICKET_TTL_SECONDS = 60;
const MAX_CONSUMED_TICKETS = 65_536;
const DEFAULT_ISSUER = 'block-world-account';
const TICKET_HEADER = Buffer.from('{"alg":"EdDSA","typ":"city-ticket+jwt"}').toString('base64url');
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const MODES = new Set(['closed', 'invite', 'open']);
const DUMMY_SALT = randomBytes(16);

const error = (status, code) => ({ ok: false, status, code });
const sha256 = value => createHash('sha256').update(value).digest('hex');
const randomSecret = () => randomBytes(32).toString('base64url');
const isSecret = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;

function usernameKey(value) {
  if (typeof value !== 'string' || value.length > 128) return null;
  const key = value.normalize('NFKC').trim().toLowerCase();
  return /^[\p{L}\p{N}][\p{L}\p{N}_.-]{2,31}$/u.test(key) ? key : null;
}

function validPassword(password) {
  return typeof password === 'string' && password.isWellFormed() &&
    password.length >= 8 && Buffer.byteLength(password) <= 256;
}

function hashPassword(password, salt) {
  return scryptSync(password, salt, 32, SCRYPT_OPTIONS);
}

function passwordMatches(account, password) {
  const candidate = hashPassword(password, account?.salt ?? DUMMY_SALT);
  const expected = account?.passwordHash ?? Buffer.alloc(candidate.length);
  return timingSafeEqual(candidate, expected) && !!account;
}

function cityAudience(value, allowLocalWs) {
  if (typeof value !== 'string' || value.length > 2048 || /[?\x23@\\\s\u0000-\u001f\u007f]/u.test(value) ||
      !/^wss?:\/\/[^/]/iu.test(value)) return null;
  try {
    const endpoint = new URL(value);
    if (endpoint.protocol === 'wss:' || (allowLocalWs && endpoint.protocol === 'ws:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname))) return endpoint.href;
  } catch {
    return null;
  }
  return null;
}

function accountSummary(row) {
  return { accountId: row.accountId, username: row.username };
}

function profileSnapshot(row) {
  return row ? {
    rev: row.rev, etag: row.etag, sha256: row.sha256, updatedAt: row.updatedAt,
    profile: JSON.parse(row.payloadJson),
  } : null;
}

function matchesRev(ifMatch, row) {
  return ifMatch === row.rev || ifMatch === String(row.rev) || ifMatch === row.etag;
}

export function createAccountService({
  dbPath, mode = 'closed', cap = 200, signingKey, issuer = DEFAULT_ISSUER,
  allowLocalWs = false, now = Date.now,
} = {}) {
  if (!dbPath || !MODES.has(mode) || !nonnegative(cap)) throw new TypeError('Invalid account service configuration');
  const injectedKey = signingKey?.type === 'private' ? signingKey : signingKey ? createPrivateKey(signingKey) : null;
  if (injectedKey && injectedKey.asymmetricKeyType !== 'ed25519') throw new TypeError('Expected an Ed25519 private key');
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (failure) {
      db.exec('ROLLBACK');
      throw failure;
    }
  }

  let privateKey;
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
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
    privateKey = transaction(() => {
      run('INSERT OR IGNORE INTO beta_config (id, mode, cap) VALUES (1, ?, ?)', mode, cap);
      if (injectedKey) return injectedKey;
      const stored = get('SELECT privateKey FROM account_signing_key WHERE id = 1');
      if (stored) return createPrivateKey({ key: Buffer.from(stored.privateKey), type: 'pkcs8', format: 'der' });
      const key = generateKeyPairSync('ed25519').privateKey;
      run('INSERT INTO account_signing_key VALUES (1, ?)', key.export({ type: 'pkcs8', format: 'der' }));
      return key;
    });
    if (dbPath !== ':memory:' && get('PRAGMA journal_mode').journal_mode !== 'wal') {
      throw new Error('Account database requires WAL mode');
    }
  } catch (failure) {
    db.close();
    throw failure;
  }
  const publicKeyPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });

  function configureRegistration({ mode, cap }) {
    if (!MODES.has(mode) || !nonnegative(cap)) throw new TypeError('Invalid registration configuration');
    run('UPDATE beta_config SET mode = ?, cap = ? WHERE id = 1', mode, cap);
  }

  function getRegistrationConfig() {
    return { ...get('SELECT mode, cap, used FROM beta_config WHERE id = 1') };
  }

  function createInvite({ code = randomSecret(), maxUses = 1, expiresAt }) {
    if (typeof code !== 'string' || !code.length || code.length > 128 || !nonnegative(expiresAt) ||
      !Number.isSafeInteger(maxUses) || maxUses < 1) throw new TypeError('Invalid invite');
    run('INSERT INTO invites (code, maxUses, expiresAt) VALUES (?, ?, ?)', sha256(code), maxUses, expiresAt);
    return code;
  }

  function register({ username, password, inviteCode, idempotencyKey } = {}) {
    const key = usernameKey(username);
    if (!key || !validPassword(password) || (inviteCode !== undefined &&
      (typeof inviteCode !== 'string' || inviteCode.length > 128)) ||
      (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' ||
        idempotencyKey.length < 1 || idempotencyKey.length > 128))) return error(400, 'INVALID_REGISTRATION');
    const keyHash = idempotencyKey === undefined ? null : sha256(idempotencyKey);
    const inviteHash = sha256(inviteCode ?? '');
    const outcome = transaction(() => {
      if (keyHash) {
        const replay = get(`SELECT a.*, r.inviteHash FROM register_idempotency r
          JOIN accounts a USING (accountId) WHERE r.keyHash = ?`, keyHash);
        if (replay) return { replay };
      }
      const config = getRegistrationConfig();
      if (config.mode === 'closed') return error(403, 'REGISTRATION_CLOSED');
      if (config.used >= config.cap) return error(409, 'REGISTRATION_FULL');
      if (get('SELECT 1 FROM accounts WHERE username = ?', key)) return error(409, 'USERNAME_TAKEN');
      if (config.mode === 'invite' || inviteCode) {
        const invite = get('SELECT * FROM invites WHERE code = ?', inviteHash);
        if (!invite || invite.used >= invite.maxUses || invite.expiresAt <= now()) {
          return error(403, 'INVALID_INVITE');
        }
        run('UPDATE invites SET used = used + 1 WHERE code = ?', inviteHash);
      }
      const accountId = randomUUID();
      const salt = randomBytes(16);
      const recoveryCode = randomSecret();
      run('INSERT INTO accounts VALUES (?, ?, ?, ?, ?)', accountId, key, salt,
        hashPassword(password, salt), sha256(recoveryCode));
      run('UPDATE beta_config SET used = used + 1 WHERE id = 1');
      if (keyHash) run('INSERT INTO register_idempotency VALUES (?, ?, ?)', keyHash, accountId, inviteHash);
      return { ok: true, status: 201, accountId, username: key, recoveryCode };
    });
    if (!outcome.replay) return outcome;
    const { replay } = outcome;
    return replay.username === key && replay.inviteHash === inviteHash && passwordMatches(replay, password)
      ? { ok: true, status: 200, ...accountSummary(replay), replayed: true }
      : error(409, 'IDEMPOTENCY_KEY_REUSED');
  }

  function createSession(account) {
    const sessionToken = randomSecret();
    const expiresAt = now() + SESSION_TTL_MS;
    run('DELETE FROM sessions WHERE expiresAt <= ?', now());
    run('INSERT INTO sessions VALUES (?, ?, ?)', sha256(sessionToken), account.accountId, expiresAt);
    return { ok: true, status: 200, ...accountSummary(account), sessionToken, expiresAt, maxAge: SESSION_TTL_MS / 1000 };
  }

  function login({ username, password } = {}) {
    const key = usernameKey(username);
    if (!key || !validPassword(password)) return error(401, 'INVALID_CREDENTIALS');
    const account = get('SELECT * FROM accounts WHERE username = ?', key);
    if (!passwordMatches(account, password)) return error(401, 'INVALID_CREDENTIALS');
    return transaction(() => {
      // A concurrent password recovery may have revoked the credentials during scrypt.
      const current = get('SELECT passwordHash FROM accounts WHERE accountId = ?', account.accountId);
      if (!current || !timingSafeEqual(current.passwordHash, account.passwordHash)) return error(401, 'INVALID_CREDENTIALS');
      return createSession(account);
    });
  }

  function getSession(sessionToken) {
    if (!isSecret(sessionToken)) return null;
    const row = get(`SELECT accountId, username, expiresAt FROM sessions JOIN accounts USING (accountId)
      WHERE sessionHash = ? AND expiresAt > ?`, sha256(sessionToken), now());
    return row ? { ...row } : null;
  }

  function logout(sessionToken) {
    if (isSecret(sessionToken)) run('DELETE FROM sessions WHERE sessionHash = ?', sha256(sessionToken));
  }

  function restoreWithRecoveryCode({ username, recoveryCode, newPassword } = {}) {
    const key = usernameKey(username);
    if (!key || !isSecret(recoveryCode) || !validPassword(newPassword)) return error(400, 'INVALID_RECOVERY');
    return transaction(() => {
      const account = get('SELECT * FROM accounts WHERE username = ? AND recoveryHash = ?', key, sha256(recoveryCode));
      if (!account) return error(401, 'INVALID_RECOVERY');
      const nextRecoveryCode = randomSecret();
      const salt = randomBytes(16);
      run('UPDATE accounts SET salt = ?, passwordHash = ?, recoveryHash = ? WHERE accountId = ?',
        salt, hashPassword(newPassword, salt), sha256(nextRecoveryCode), account.accountId);
      run('DELETE FROM sessions WHERE accountId = ?', account.accountId);
      return { ...createSession(account), recoveryCode: nextRecoveryCode };
    });
  }

  const getProfile = accountId => profileSnapshot(get('SELECT * FROM profiles WHERE accountId = ?', accountId));

  function putProfile(accountId, profile, { ifMatch, ifNoneMatch } = {}) {
    if (ifMatch === undefined && ifNoneMatch === undefined) return error(428, 'PRECONDITION_REQUIRED');
    if ((ifMatch !== undefined && ifNoneMatch !== undefined) ||
      (ifNoneMatch !== undefined && ifNoneMatch !== '*')) return error(400, 'INVALID_PRECONDITION');
    let payloadJson;
    try {
      if (profile?.schemaVersion !== 3) return error(400, 'INVALID_PROFILE');
      const rawJson = JSON.stringify(profile);
      if (Buffer.byteLength(rawJson) > PROFILE_MAX_BYTES) return error(413, 'PROFILE_TOO_LARGE');
      payloadJson = JSON.stringify(normalizePortableProfile(profile));
    } catch {
      return error(400, 'INVALID_PROFILE');
    }
    if (Buffer.byteLength(payloadJson) > PROFILE_MAX_BYTES) return error(413, 'PROFILE_TOO_LARGE');
    return transaction(() => {
      if (!get('SELECT 1 FROM accounts WHERE accountId = ?', accountId)) return error(401, 'UNAUTHENTICATED');
      const current = get('SELECT * FROM profiles WHERE accountId = ?', accountId);
      if (current ? !matchesRev(ifMatch, current) : ifNoneMatch !== '*') {
        return { ...error(412, 'CONFLICT'), current: profileSnapshot(current) };
      }
      const rev = (current?.rev ?? 0) + 1;
      const row = { rev, etag: `"${rev}"`, payloadJson, sha256: sha256(payloadJson), updatedAt: now() };
      if (current) {
        run('INSERT INTO profile_versions VALUES (?, ?, ?, ?, ?, ?)', accountId,
          current.rev, current.etag, current.payloadJson, current.sha256, current.updatedAt);
        run('DELETE FROM profile_versions WHERE accountId = ? AND rev < ?', accountId, rev - 5);
      }
      run(`INSERT INTO profiles VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(accountId) DO UPDATE SET
        rev = excluded.rev, etag = excluded.etag, payloadJson = excluded.payloadJson,
        sha256 = excluded.sha256, updatedAt = excluded.updatedAt`, accountId, rev, row.etag, payloadJson,
      row.sha256, row.updatedAt);
      return { ok: true, status: current ? 200 : 201, ...profileSnapshot(row) };
    });
  }

  function issueCityTicket(accountId, { cityEndpoint, cityId } = {}) {
    const aud = cityAudience(cityEndpoint, allowLocalWs);
    if (!aud || typeof cityId !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(cityId)) {
      return error(400, 'INVALID_CITY_ENDPOINT');
    }
    if (!get('SELECT 1 FROM accounts WHERE accountId = ?', accountId)) return error(401, 'UNAUTHENTICATED');
    const claims = {
      iss: issuer, aud, sub: sha256(accountId + ':' + aud), cityId,
      exp: Math.floor(now() / 1000) + TICKET_TTL_SECONDS, jti: randomUUID(),
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const signed = TICKET_HEADER + '.' + payload;
    const ticket = signed + '.' + sign(null, Buffer.from(signed), privateKey).toString('base64url');
    return { ok: true, status: 200, ticket, expiresAt: claims.exp * 1000 };
  }

  return {
    register, login, logout, getSession, restoreWithRecoveryCode, getProfile, putProfile,
    issueCityTicket, getPublicKeyPem: () => publicKeyPem, configureRegistration, getRegistrationConfig,
    createInvite, close: () => db.close(),
  };
}

// A gateway creates one verifier per city endpoint and shares it across its
// connections. A multi-process gateway must share the replay ledger (W3).
export function createCityTicketVerifier({
  publicKeyPem, cityEndpoint, cityId, issuer = DEFAULT_ISSUER, allowLocalWs = false, now = Date.now,
}) {
  const publicKey = createPublicKey(publicKeyPem);
  const aud = cityAudience(cityEndpoint, allowLocalWs);
  if (!aud || publicKey.asymmetricKeyType !== 'ed25519') throw new TypeError('Invalid city ticket verifier');
  const used = new Map();
  let lastPruned = -1;
  return ticket => {
    if (typeof ticket !== 'string' || ticket.length > 4096) return null;
    const [header, payload, signature, ...extra] = ticket.split('.');
    if (extra.length || header !== TICKET_HEADER || !/^[A-Za-z0-9_-]+$/.test(payload ?? '') ||
      !/^[A-Za-z0-9_-]{86}$/.test(signature ?? '')) return null;
    const signatureBytes = Buffer.from(signature, 'base64url');
    if (signatureBytes.toString('base64url') !== signature ||
        !verify(null, Buffer.from(header + '.' + payload), publicKey, signatureBytes)) return null;
    let claims;
    try {
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    const second = Math.floor(now() / 1000);
    if (claims?.iss !== issuer || claims.aud !== aud || claims.cityId !== cityId ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= second || claims.exp > second + TICKET_TTL_SECONDS ||
      typeof claims.jti !== 'string' || !/^[a-f0-9]{64}$/.test(claims.sub)) return null;
    if (lastPruned !== second) {
      for (const [jti, expiry] of used) {
        if (expiry <= second) used.delete(jti);
      }
      lastPruned = second;
    }
    if (used.has(claims.jti) || used.size >= MAX_CONSUMED_TICKETS) return null;
    used.set(claims.jti, claims.exp);
    return claims;
  };
}
