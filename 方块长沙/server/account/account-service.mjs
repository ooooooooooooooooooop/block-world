import {
  createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID,
  scrypt, sign, timingSafeEqual, verify,
} from 'node:crypto';
import { availableParallelism } from 'node:os';
import { authError as error, openAccountDatabase, pruneAuthDatabase, takeAuthRate } from './account-db.mjs';
import { createEmailAuth, normalizeEmail } from './account-email.mjs';
import { createOAuth, OAUTH_TTL_MS } from './account-oauth.mjs';
import { normalizePortableProfile } from '../../src/profile-portable.mjs';

export const PROFILE_MAX_BYTES = 1024 * 1024;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TICKET_TTL_SECONDS = 60;
const MAX_CONSUMED_TICKETS = 65_536;
const DEFAULT_ISSUER = 'block-world-account';
const TICKET_HEADER = Buffer.from('{"alg":"EdDSA","typ":"city-ticket+jwt"}').toString('base64url');
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const UV_THREADS = Math.max(4, Number.parseInt(process.env.UV_THREADPOOL_SIZE ?? '4', 10) || 4);
const DEFAULT_SCRYPT_CONCURRENCY = Math.max(2, Math.min(3, UV_THREADS - 1, availableParallelism() - 1));
const DEFAULT_SCRYPT_MAX_QUEUE = 256;
const MODES = new Set(['closed', 'invite', 'open']);
const DUMMY_SALT = randomBytes(16);
const NEEDS_PASSWORD_HASH = Symbol('NEEDS_PASSWORD_HASH');
const SCRYPT_CANCELLED = Symbol('SCRYPT_CANCELLED');
const SCRYPT_BUSY = Symbol('SCRYPT_BUSY');

const sha256 = value => createHash('sha256').update(value).digest('hex');
const randomSecret = () => randomBytes(32).toString('base64url');
const isSecret = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;

function createScryptLimiter(concurrency, maxQueue = DEFAULT_SCRYPT_MAX_QUEUE) {
  let active = 0;
  let head = 0;
  let pendingCount = 0;
  const queue = [];
  const compact = () => {
    if (head === queue.length) {
      queue.length = 0;
      head = 0;
    } else if (head >= 64 && head * 2 >= queue.length) {
      queue.splice(0, head);
      head = 0;
    }
  };
  const drain = () => {
    while (active < concurrency && head < queue.length) {
      const job = queue[head];
      queue[head++] = undefined;
      if (!job || job.cancelled) continue;
      pendingCount--;
      active++;
      try {
        scrypt(job.password, job.salt, 32, SCRYPT_OPTIONS, (failure, derivedKey) => {
          active--;
          drain();
          if (failure) job.reject(failure);
          else job.resolve(derivedKey);
        });
      } catch (syncFailure) {
        active--;
        job.reject(syncFailure);
      }
    }
    compact();
  };
  return {
    hash(password, salt, owner = null) {
      return new Promise((resolve, reject) => {
        if (active >= concurrency && pendingCount >= maxQueue) {
          reject(SCRYPT_BUSY);
          return;
        }
        queue.push({ password, salt, owner, cancelled: false, resolve, reject });
        pendingCount++;
        drain();
      });
    },
    cancel(owner) {
      for (let i = head; i < queue.length; i++) {
        const job = queue[i];
        if (!job || job.cancelled || job.owner !== owner) continue;
        job.cancelled = true;
        pendingCount--;
        queue[i] = undefined;
        job.reject(SCRYPT_CANCELLED);
      }
      while (head < queue.length && queue[head] === undefined) head++;
      compact();
    },
  };
}

const defaultScryptLimiter = createScryptLimiter(DEFAULT_SCRYPT_CONCURRENCY, DEFAULT_SCRYPT_MAX_QUEUE);

function usernameKey(value) {
  if (typeof value !== 'string' || value.length > 128) return null;
  const key = value.normalize('NFKC').trim().toLowerCase();
  return /^[\p{L}\p{N}][\p{L}\p{N}_.-]{2,31}$/u.test(key) ? key : null;
}

function validPassword(password) {
  return typeof password === 'string' && password.isWellFormed() &&
    password.length >= 8 && Buffer.byteLength(password) <= 256;
}

async function preparePasswordCredentials(hashPassword, password) {
  const salt = randomBytes(16);
  const passwordHash = await hashPassword(password, salt);
  return { salt, passwordHash };
}

async function passwordMatches(hashPassword, account, password) {
  if (account?.password_enabled === 0) account = null;
  const candidate = await hashPassword(password, account?.salt ?? DUMMY_SALT);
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

function accountSummary(account) {
  return { accountId: account.accountId, username: account.username, email: account.email ?? null };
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
  allowLocalWs = false, now = Date.now, legacyUsernameRegistrationEnabled = true,
  email: emailOptions, oauth: oauthOptions, mailer, fetchImpl, scryptConcurrency, scryptMaxQueue,
} = {}) {
  if (!dbPath || !MODES.has(mode) || !nonnegative(cap)) throw new TypeError('Invalid account service configuration');
  if (scryptConcurrency !== undefined && (!Number.isSafeInteger(scryptConcurrency) || scryptConcurrency < 1)) {
    throw new TypeError('Invalid scrypt concurrency');
  }
  if (scryptMaxQueue !== undefined && (!Number.isSafeInteger(scryptMaxQueue) || scryptMaxQueue < 0)) {
    throw new TypeError('Invalid scrypt max queue');
  }
  const injectedKey = signingKey?.type === 'private' ? signingKey : signingKey ? createPrivateKey(signingKey) : null;
  if (injectedKey && injectedKey.asymmetricKeyType !== 'ed25519') throw new TypeError('Expected an Ed25519 private key');
  const scryptLimiter = (scryptConcurrency === undefined && scryptMaxQueue === undefined)
    ? defaultScryptLimiter
    : createScryptLimiter(scryptConcurrency ?? DEFAULT_SCRYPT_CONCURRENCY, scryptMaxQueue ?? DEFAULT_SCRYPT_MAX_QUEUE);
  const serviceOwner = Symbol('account-service');
  const database = openAccountDatabase(dbPath);
  const { run, get, transaction } = database;
  const emailAuth = createEmailAuth(database, { fetchImpl, ...emailOptions, ...(mailer && { mailer }), now });
  const oauth = createOAuth(database, { fetchImpl, ...oauthOptions, now });
  let closed = false;
  const hashPassword = (password, salt) => {
    if (closed) return Promise.reject(SCRYPT_CANCELLED);
    return scryptLimiter.hash(password, salt, serviceOwner);
  };
  async function withScryptGuard(action) {
    if (closed) return error(503, 'ACCOUNT_BUSY');
    try {
      return await action();
    } catch (failure) {
      if (failure === SCRYPT_CANCELLED || failure === SCRYPT_BUSY) return error(503, 'ACCOUNT_BUSY');
      throw failure;
    }
  }
  let privateKey;
  try {
    privateKey = transaction(() => {
      run('INSERT OR IGNORE INTO beta_config (id, mode, cap) VALUES (1, ?, ?)', mode, cap);
      if (injectedKey) return injectedKey;
      const stored = get('SELECT privateKey FROM account_signing_key WHERE id = 1');
      if (stored) return createPrivateKey({ key: Buffer.from(stored.privateKey), type: 'pkcs8', format: 'der' });
      const key = generateKeyPairSync('ed25519').privateKey;
      run('INSERT INTO account_signing_key VALUES (1, ?)', key.export({ type: 'pkcs8', format: 'der' }));
      return key;
    });
  } catch (failure) {
    database.close();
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
    const trimmed = typeof code === 'string' ? code.trim() : null;
    if (!trimmed || trimmed.length > 128 || !nonnegative(expiresAt) ||
      !Number.isSafeInteger(maxUses) || maxUses < 1) throw new TypeError('Invalid invite');
    run('INSERT INTO invites (code, maxUses, expiresAt) VALUES (?, ?, ?)', sha256(trimmed), maxUses, expiresAt);
    return trimmed;
  }

  function registrationGate(inviteCode, { legacy = false, checkOnly = false, consume = true } = {}) {
    const config = getRegistrationConfig();
    if (config.mode === 'closed') return error(403, 'REGISTRATION_CLOSED');
    if (config.used >= config.cap) return error(409, 'REGISTRATION_FULL');
    const trimmed = typeof inviteCode === 'string' ? inviteCode.trim() : undefined;
    if (checkOnly || (config.mode !== 'invite' && !(legacy && trimmed))) return null;
    if (!trimmed || trimmed.length > 128) {
      return error(403, 'INVALID_INVITE');
    }
    const inviteHash = sha256(trimmed);
    const invite = get('SELECT * FROM invites WHERE code = ?', inviteHash);
    if (!invite || invite.used >= invite.maxUses || invite.expiresAt <= now()) return error(403, 'INVALID_INVITE');
    if (consume) run('UPDATE invites SET used = used + 1 WHERE code = ?', inviteHash);
    return null;
  }

  function insertAccount(username, credentials, email = null) {
    if (!username) {
      do {
        username = 'player-' + randomBytes(12).toString('hex');
      } while (get('SELECT 1 FROM accounts WHERE username = ?', username));
    }
    const accountId = randomUUID();
    const hasPassword = credentials !== null;
    const salt = hasPassword ? credentials.salt : randomBytes(16);
    const passwordHash = hasPassword ? credentials.passwordHash : randomBytes(32);
    const recoveryCode = hasPassword ? randomSecret() : null;
    run(`INSERT INTO accounts (accountId, username, salt, passwordHash, recoveryHash, email,
      email_verified_at, password_enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    accountId, username, salt, passwordHash,
    recoveryCode ? sha256(recoveryCode) : randomBytes(32).toString('hex'),
    email, email ? now() : null, Number(hasPassword));
    run('UPDATE beta_config SET used = used + 1 WHERE id = 1');
    return { accountId, username, email, ...(recoveryCode && { recoveryCode }) };
  }

  function register({ username, password, inviteCode, idempotencyKey } = {}) {
    return withScryptGuard(async () => {
      if (!legacyUsernameRegistrationEnabled) return error(403, 'EMAIL_VERIFICATION_REQUIRED');
      const key = usernameKey(username);
      const normalizedInvite = typeof inviteCode === 'string' ? inviteCode.trim() : undefined;
      if (!key || !validPassword(password) || (inviteCode !== undefined &&
        (typeof inviteCode !== 'string' || normalizedInvite.length > 128)) ||
        (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' ||
          idempotencyKey.length < 1 || idempotencyKey.length > 128))) return error(400, 'INVALID_REGISTRATION');
      const keyHash = idempotencyKey === undefined ? null : sha256(idempotencyKey);
      const inviteHash = sha256(normalizedInvite ?? '');
      if (keyHash) {
        const replay = get(`SELECT a.*, r.inviteHash FROM register_idempotency r
          JOIN accounts a USING (accountId) WHERE r.keyHash = ?`, keyHash);
        if (replay) {
          return replay.username === key && replay.inviteHash === inviteHash && await passwordMatches(hashPassword, replay, password)
            ? { ok: true, status: 200, ...accountSummary(replay), replayed: true }
            : error(409, 'IDEMPOTENCY_KEY_REUSED');
        }
      }
      const unavailable = registrationGate(normalizedInvite, { checkOnly: true });
      if (unavailable) return unavailable;
      if (get('SELECT 1 FROM accounts WHERE username = ?', key)) return error(409, 'USERNAME_TAKEN');
      const preGate = registrationGate(normalizedInvite, { legacy: true, consume: false });
      if (preGate) return preGate;
      const credentials = await preparePasswordCredentials(hashPassword, password);
      if (closed) return error(503, 'ACCOUNT_BUSY');
      const outcome = transaction(() => {
        if (keyHash) {
          const replay = get(`SELECT a.*, r.inviteHash FROM register_idempotency r
            JOIN accounts a USING (accountId) WHERE r.keyHash = ?`, keyHash);
          if (replay) return { replay };
        }
        const gateUnavailable = registrationGate(normalizedInvite, { checkOnly: true });
        if (gateUnavailable) return gateUnavailable;
        if (get('SELECT 1 FROM accounts WHERE username = ?', key)) return error(409, 'USERNAME_TAKEN');
        const gate = registrationGate(normalizedInvite, { legacy: true });
        if (gate) return gate;
        const account = insertAccount(key, credentials);
        if (keyHash) run('INSERT INTO register_idempotency VALUES (?, ?, ?)', keyHash, account.accountId, inviteHash);
        return { ok: true, status: 201, ...account };
      });
      if (!outcome.replay) return outcome;
      const { replay } = outcome;
      return replay.username === key && replay.inviteHash === inviteHash && await passwordMatches(hashPassword, replay, password)
        ? { ok: true, status: 200, ...accountSummary(replay), replayed: true }
        : error(409, 'IDEMPOTENCY_KEY_REUSED');
    });
  }

  function createSession(account) {
    const sessionToken = randomSecret();
    const expiresAt = now() + SESSION_TTL_MS;
    run('INSERT INTO sessions VALUES (?, ?, ?)', sha256(sessionToken), account.accountId, expiresAt);
    return { ok: true, status: 200, ...accountSummary(account), sessionToken, expiresAt, maxAge: SESSION_TTL_MS / 1000 };
  }

  const accountByEmail = email => email && get('SELECT * FROM accounts WHERE email = ? AND email_verified_at IS NOT NULL', email);

  function login({ username, identifier = username, password } = {}) {
    return withScryptGuard(async () => {
      if (!validPassword(password)) return error(401, 'INVALID_CREDENTIALS');
      const account = typeof identifier === 'string' && identifier.includes('@')
        ? accountByEmail(normalizeEmail(identifier))
        : get('SELECT * FROM accounts WHERE username = ?', usernameKey(identifier));
      if (!await passwordMatches(hashPassword, account, password)) return error(401, 'INVALID_CREDENTIALS');
      if (closed) return error(503, 'ACCOUNT_BUSY');
      return transaction(() => {
        // A concurrent password recovery may have revoked the credentials during scrypt.
        const current = get('SELECT passwordHash, password_enabled FROM accounts WHERE accountId = ?', account.accountId);
        if (!current?.password_enabled || !timingSafeEqual(current.passwordHash, account.passwordHash)) return error(401, 'INVALID_CREDENTIALS');
        return createSession(account);
      });
    });
  }

  function getSession(sessionToken) {
    if (!isSecret(sessionToken)) return null;
    const row = get(`SELECT accountId, username, accounts.email, expiresAt FROM sessions JOIN accounts USING (accountId)
      WHERE sessionHash = ? AND expiresAt > ?`, sha256(sessionToken), now());
    return row ? { ...accountSummary(row), expiresAt: row.expiresAt } : null;
  }

  function logout(sessionToken) {
    if (isSecret(sessionToken)) run('DELETE FROM sessions WHERE sessionHash = ?', sha256(sessionToken));
  }

  function restoreWithRecoveryCode({ username, recoveryCode, newPassword } = {}) {
    return withScryptGuard(async () => {
      const key = usernameKey(username);
      if (!key || !isSecret(recoveryCode) || !validPassword(newPassword)) return error(400, 'INVALID_RECOVERY');
      const recoveryHash = sha256(recoveryCode);
      if (!get('SELECT 1 FROM accounts WHERE username = ? AND recoveryHash = ?', key, recoveryHash)) {
        return error(401, 'INVALID_RECOVERY');
      }
      const credentials = await preparePasswordCredentials(hashPassword, newPassword);
      if (closed) return error(503, 'ACCOUNT_BUSY');
      return transaction(() => {
        const account = get('SELECT * FROM accounts WHERE username = ? AND recoveryHash = ?', key, recoveryHash);
        if (!account) return error(401, 'INVALID_RECOVERY');
        return rotatePassword(account, credentials);
      });
    });
  }

  function rotatePassword(account, credentials) {
    const recoveryCode = randomSecret();
    run(`UPDATE accounts SET salt = ?, passwordHash = ?, recoveryHash = ?, password_enabled = 1
      WHERE accountId = ?`, credentials.salt, credentials.passwordHash, sha256(recoveryCode), account.accountId);
    run('DELETE FROM sessions WHERE accountId = ?', account.accountId);
    emailAuth.invalidateAccount(account.accountId, account.email);
    return { ...createSession(account), recoveryCode };
  }

  function requestEmailCode({ email: address, purpose, locale }, ip) {
    const email = normalizeEmail(address);
    const background = purpose === 'login' || purpose === 'reset_password';
    const target = background ? accountByEmail(email)?.accountId ?? null : null;
    return emailAuth.issue({
      email, purpose, ip, locale, background, target,
      eligibility: () => !background || (!!target && accountByEmail(email)?.accountId === target),
    });
  }

  function completeEmail(flow, { email: address, challengeId, code, password, newPassword, inviteCode }, ip) {
    return withScryptGuard(async () => {
      if ((flow === 'register' && !validPassword(password)) ||
          (flow === 'reset_password' && !validPassword(newPassword))) return error(400, 'INVALID_PASSWORD');
      const email = normalizeEmail(address);
      const nextPassword = flow === 'register' ? password : flow === 'reset_password' ? newPassword : null;
      let credentials = null;
      if (nextPassword !== null) {
        const preAccount = accountByEmail(email);
        const shouldHash = flow === 'register'
          ? (!preAccount && !registrationGate(inviteCode, { consume: false }) &&
            emailAuth.peekCodeMatch({ email, challengeId, code, flow, target: null }))
          : (!!preAccount && emailAuth.peekCodeMatch({ email, challengeId, code, flow, target: preAccount.accountId }));
        if (shouldHash) {
          credentials = await preparePasswordCredentials(hashPassword, nextPassword);
          if (closed) return error(503, 'ACCOUNT_BUSY');
        }
      }
      const commitEmail = () => transaction(() => {
        const account = accountByEmail(email);
        const proof = emailAuth.verifyCode({ email, challengeId, code, flow, ip,
          target: flow === 'register' ? null : account?.accountId ?? null });
        if (!proof.ok) return proof;
        if (flow === 'register') {
          if (account) {
            emailAuth.consume(challengeId);
            return error(409, 'EMAIL_ALREADY_REGISTERED');
          }
          const gate = registrationGate(inviteCode, { consume: credentials !== null });
          if (gate) return gate;
          if (credentials === null) throw NEEDS_PASSWORD_HASH;
          const created = insertAccount(null, credentials, email);
          emailAuth.consume(challengeId);
          return { ...createSession(created), status: 201, recoveryCode: created.recoveryCode };
        }
        if (!account) return error(400, 'INVALID_EMAIL_CODE');
        if (flow === 'reset_password' && credentials === null) throw NEEDS_PASSWORD_HASH;
        emailAuth.consume(challengeId);
        return flow === 'reset_password' ? rotatePassword(account, credentials) : createSession(account);
      });
      try {
        return commitEmail();
      } catch (signal) {
        if (signal !== NEEDS_PASSWORD_HASH) throw signal;
        credentials = await preparePasswordCredentials(hashPassword, nextPassword);
        if (closed) return error(503, 'ACCOUNT_BUSY');
        return commitEmail();
      }
    });
  }

  function requestBindCode({ email: address, password, locale }, sessionToken, ip) {
    return withScryptGuard(async () => {
      if (!emailAuth.enabled) return error(503, 'EMAIL_CODE_DISABLED');
      const session = getSession(sessionToken);
      if (!session) return error(401, 'UNAUTHENTICATED');
      const account = get('SELECT * FROM accounts WHERE accountId = ?', session.accountId);
      if (!validPassword(password) || !await passwordMatches(hashPassword, account, password)) return error(401, 'INVALID_CREDENTIALS');
      if (closed) return error(503, 'ACCOUNT_BUSY');
      return emailAuth.issue({
        email: normalizeEmail(address), purpose: 'login', flow: 'bind', target: account.accountId,
        binding: sha256(sessionToken), ip, locale,
        eligibility: () => {
          if (!getSession(sessionToken)) return error(401, 'UNAUTHENTICATED');
          if (get('SELECT email FROM accounts WHERE accountId = ?', account.accountId).email !== null) {
            return error(409, 'EMAIL_ALREADY_BOUND');
          }
          return true;
        },
      });
    });
  }

  function bindEmail({ email: address, challengeId, code }, sessionToken, ip) {
    const email = normalizeEmail(address);
    return transaction(() => {
      const session = getSession(sessionToken);
      if (!session) return error(401, 'UNAUTHENTICATED');
      const proof = emailAuth.verifyCode({ email, flow: 'bind', challengeId, code, ip,
        target: session.accountId, binding: sha256(sessionToken) });
      if (!proof.ok) return proof;
      emailAuth.consume(challengeId);
      if (get('SELECT email FROM accounts WHERE accountId = ?', session.accountId).email !== null) {
        return error(409, 'EMAIL_ALREADY_BOUND');
      }
      if (get('SELECT 1 FROM accounts WHERE email = ?', email)) return error(409, 'EMAIL_ALREADY_REGISTERED');
      run('UPDATE accounts SET email = ?, email_verified_at = ? WHERE accountId = ?', email, now(), session.accountId);
      return { ok: true, status: 200, ...accountSummary({ ...session, email }) };
    });
  }

  const linkedAccount = identity => get(`SELECT a.* FROM accounts a JOIN account_identities i ON a.accountId = i.account_id
    WHERE i.provider = ? AND i.provider_user_id = ?`, identity.provider, identity.providerUserId);

  const hasProvider = (account, identity) => get('SELECT 1 FROM account_identities WHERE account_id = ? AND provider = ?',
    account.accountId, identity.provider);

  function attachIdentity(account, identity) {
    run(`INSERT INTO account_identities (account_id, provider, provider_user_id, email, display_name, avatar_url,
      created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, account.accountId, identity.provider, identity.providerUserId,
    identity.email, identity.displayName, identity.avatarUrl, now());
    return createSession(account);
  }

  function createOAuthAccount(identity) {
    return attachIdentity(insertAccount(null, null, identity.authoritative ? identity.email : null), identity);
  }

  async function oauthCallback(provider, query, browserBinding) {
    let identity;
    try {
      identity = await oauth.identity(provider, query, browserBinding);
    } catch {
      return error(400, 'OAUTH_FAILED');
    }
    return transaction(() => {
      const linked = linkedAccount(identity);
      if (linked) return createSession(linked);
      if (!identity.email) return error(403, 'OAUTH_VERIFIED_EMAIL_REQUIRED');
      const owner = accountByEmail(identity.email);
      if (owner) {
        if (hasProvider(owner, identity)) return error(409, 'OAUTH_IDENTITY_CONFLICT');
        if (identity.authoritative) return attachIdentity(owner, identity);
        return oauth.createPending(identity, 'email_confirmation', owner.accountId);
      }
      const gate = registrationGate(undefined, { checkOnly: true });
      if (gate) return gate;
      if (getRegistrationConfig().mode === 'invite') return oauth.createPending(identity, 'invite');
      return createOAuthAccount(identity);
    });
  }

  const pendingError = () => error(401, 'OAUTH_PENDING_INVALID');

  function oauthPending(token) {
    const row = oauth.getPending(token);
    if (!row) return pendingError();
    return { ok: true, status: 200, flow: row.flow, expiresAt: row.expires_at };
  }

  function requestPendingCode({ locale }, token, ip) {
    const row = oauth.getPending(token);
    if (!row || row.flow !== 'email_confirmation') return pendingError();
    return emailAuth.issue({
      email: row.email, purpose: 'login', flow: 'oauth', target: row.target_account_id,
      binding: row.token_hash, ip, locale,
      eligibility: () => {
        const current = oauth.getPending(token);
        return current && accountByEmail(current.email)?.accountId === current.target_account_id
          ? true : pendingError();
      },
    });
  }

  function completeOAuth({ inviteCode, challengeId, code }, token, ip) {
    return transaction(() => {
      const row = oauth.getPending(token);
      if (!row) return pendingError();
      const limited = takeAuthRate(database, now(), [['oauth-complete', ip, 30, OAUTH_TTL_MS]]);
      if (limited) return limited;
      const identity = {
        provider: row.provider, providerUserId: row.provider_user_id, email: row.email,
        authoritative: Boolean(row.authoritative), displayName: row.display_name, avatarUrl: row.avatar_url,
      };
      const attempt = failure => {
        if (row.attempts >= 4) oauth.consumePending(token);
        else run('UPDATE oauth_pending_tokens SET attempts = attempts + 1 WHERE token_hash = ?', row.token_hash);
        return failure;
      };
      const linked = linkedAccount(identity);
      if (linked) {
        oauth.consumePending(token);
        return createSession(linked);
      }
      const owner = accountByEmail(identity.email);
      if (row.flow === 'email_confirmation' && owner?.accountId !== row.target_account_id) {
        oauth.consumePending(token);
        return error(409, 'OAUTH_IDENTITY_CONFLICT');
      }
      if (owner) {
        if (hasProvider(owner, identity)) {
          oauth.consumePending(token);
          return error(409, 'OAUTH_IDENTITY_CONFLICT');
        }
        if (!identity.authoritative) {
          if (row.flow !== 'email_confirmation') {
            oauth.consumePending(token);
            return oauth.createPending(identity, 'email_confirmation', owner.accountId, row.expires_at);
          }
          const proof = emailAuth.verifyCode({
            email: row.email, flow: 'oauth', challengeId, code,
            target: owner.accountId, binding: row.token_hash, ip,
          });
          if (!proof.ok) return proof.code === 'INVALID_EMAIL_CODE' ? attempt(proof) : proof;
          emailAuth.consume(challengeId);
        }
        oauth.consumePending(token);
        return attachIdentity(owner, identity);
      }
      const gate = registrationGate(inviteCode);
      if (gate) return gate.code === 'INVALID_INVITE' ? attempt(gate) : gate;
      oauth.consumePending(token);
      return createOAuthAccount(identity);
    });
  }

  const getProfile = accountId => profileSnapshot(get('SELECT * FROM profiles WHERE accountId = ?', accountId));
  const getProfileMeta = accountId => get('SELECT rev, etag, updatedAt FROM profiles WHERE accountId = ?', accountId) ?? null;
  const getProfileRaw = accountId => get('SELECT rev, etag, payloadJson, sha256, updatedAt FROM profiles WHERE accountId = ?', accountId) ?? null;

  function putProfile(accountId, profile, { ifMatch, ifNoneMatch, rawByteLength, rawResponse = false } = {}) {
    if (ifMatch === undefined && ifNoneMatch === undefined) return error(428, 'PRECONDITION_REQUIRED');
    if ((ifMatch !== undefined && ifNoneMatch !== undefined) ||
      (ifNoneMatch !== undefined && ifNoneMatch !== '*')) return error(400, 'INVALID_PRECONDITION');
    let normalized;
    let payloadJson;
    try {
      if (profile?.schemaVersion !== 3) return error(400, 'INVALID_PROFILE');
      if (typeof rawByteLength === 'number' && Number.isFinite(rawByteLength)) {
        if (rawByteLength > PROFILE_MAX_BYTES) return error(413, 'PROFILE_TOO_LARGE');
      } else {
        const rawJson = JSON.stringify(profile);
        if (Buffer.byteLength(rawJson) > PROFILE_MAX_BYTES) return error(413, 'PROFILE_TOO_LARGE');
      }
      normalized = normalizePortableProfile(profile);
      payloadJson = JSON.stringify(normalized);
    } catch {
      return error(400, 'INVALID_PROFILE');
    }
    if (Buffer.byteLength(payloadJson) > PROFILE_MAX_BYTES) return error(413, 'PROFILE_TOO_LARGE');
    return transaction(() => {
      if (!get('SELECT 1 FROM accounts WHERE accountId = ?', accountId)) return error(401, 'UNAUTHENTICATED');
      const current = get('SELECT rev, etag FROM profiles WHERE accountId = ?', accountId);
      if (current ? !matchesRev(ifMatch, current) : ifNoneMatch !== '*') {
        const conflictRow = current ? getProfileRaw(accountId) : null;
        if (rawResponse) return { ...error(412, 'CONFLICT'), currentRow: conflictRow };
        return { ...error(412, 'CONFLICT'), current: profileSnapshot(conflictRow) };
      }
      const rev = (current?.rev ?? 0) + 1;
      const etag = `"${rev}"`;
      const digest = sha256(payloadJson);
      const updatedAt = now();
      if (current) {
        run(`INSERT OR IGNORE INTO profile_versions (accountId, rev, etag, payloadJson, sha256, updatedAt)
          SELECT accountId, rev, etag, payloadJson, sha256, updatedAt FROM profiles WHERE accountId = ?`, accountId);
        run('DELETE FROM profile_versions WHERE accountId = ? AND rev < ?', accountId, rev - 5);
      }
      run(`INSERT INTO profiles VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(accountId) DO UPDATE SET
        rev = excluded.rev, etag = excluded.etag, payloadJson = excluded.payloadJson,
        sha256 = excluded.sha256, updatedAt = excluded.updatedAt`, accountId, rev, etag, payloadJson,
      digest, updatedAt);
      const status = current ? 200 : 201;
      if (rawResponse) {
        return { ok: true, status, rev, etag, sha256: digest, updatedAt, payloadJson, avatarV2: normalized.avatarV2 };
      }
      return { ok: true, status, rev, etag, sha256: digest, updatedAt, profile: normalized };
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

  const cleanup = setInterval(() => {
    try {
      pruneAuthDatabase(database, now());
    } catch (failure) {
      if (failure?.code !== 'ERR_SQLITE_ERROR' || failure.errcode !== 5) throw failure;
    }
  }, 60_000);
  cleanup.unref();

  return {
    register, login, logout, getSession, restoreWithRecoveryCode, getProfile, getProfileMeta, getProfileRaw, putProfile,
    issueCityTicket, getPublicKeyPem: () => publicKeyPem, configureRegistration, getRegistrationConfig,
    getCapabilities: () => ({
      emailCodeEnabled: emailAuth.enabled,
      usernameRegisterEnabled: Boolean(legacyUsernameRegistrationEnabled),
      oauth: { ...oauth.capabilities },
      registrationMode: getRegistrationConfig().mode,
    }),
    getMailMetrics: () => ({ ...emailAuth.metrics }),
    requestEmailCode, completeEmail, requestBindCode, bindEmail,
    oauthStart: oauth.start, oauthCallback, oauthPending, requestPendingCode, completeOAuth,
    cancelOAuthPending: oauth.consumePending, createInvite,
    close: () => {
      if (closed) return;
      closed = true;
      scryptLimiter.cancel(serviceOwner);
      clearInterval(cleanup);
      emailAuth.close();
      database.close();
    },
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
