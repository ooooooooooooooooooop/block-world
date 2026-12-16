import {
  createCipheriv, createDecipheriv, createHash, createPublicKey, hkdfSync, randomBytes, verify,
} from 'node:crypto';
import { authError, takeAuthRate } from './account-db.mjs';
import { normalizeEmail } from './account-email.mjs';

export const OAUTH_TTL_MS = 600_000;
export const OAUTH_FLOW_COOKIE = '__Host-block-world-oauth-flow';
export const OAUTH_PENDING_COOKIE = '__Host-block-world-oauth-pending';

const PROVIDERS = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
  },
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    scope: 'user:email',
  },
};
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
const GITHUB_API = 'https://api.github.com';
const MAX_RESPONSE_BYTES = 128 * 1024;
const hashBytes = value => createHash('sha256').update(value).digest();
const sha256 = value => hashBytes(value).toString('hex');
const secretToken = () => randomBytes(32).toString('base64url');
const isToken = value => typeof value === 'string' && /^[\w-]{43}$/.test(value);
const validCredential = value => typeof value === 'string' && /^[\x21-\x7e]{1,512}$/.test(value);
const invalidOAuth = () => new Error('Invalid OAuth response');

function exactHttpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value ? value : null;
  } catch {
    return null;
  }
}

async function fetchJson(fetchImpl, url, options) {
  const response = await fetchImpl(url, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  const reader = response.body?.getReader();
  if (!reader) throw invalidOAuth();
  let complete = false;
  try {
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) throw invalidOAuth();
    const chunks = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_RESPONSE_BYTES) throw invalidOAuth();
      chunks.push(value);
    }
    complete = true;
    return { body: JSON.parse(Buffer.concat(chunks).toString('utf8')), headers: response.headers };
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function safeName(value) {
  if (typeof value !== 'string') return null;
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 120).toWellFormed() || null;
}

function safeAvatar(value) {
  if (typeof value !== 'string' || value.length > 1024 || /[\s\x00-\x1f\x7f]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function googleKeySet({ fetchImpl, googleJwks, now }) {
  let keys = [];
  let expiresAt = 0;
  let refreshAfter = -Infinity;
  let refresh;
  async function refreshKeys() {
    const time = now();
    refreshAfter = time + 60_000;
    const { body, headers } = googleJwks
      ? { body: typeof googleJwks === 'function' ? await googleJwks() : googleJwks, headers: new Headers() }
      : await fetchJson(fetchImpl, GOOGLE_JWKS);
    if (!Array.isArray(body?.keys) || body.keys.length > 32) throw invalidOAuth();
    keys = body.keys;
    const maxAge = Number(headers.get('cache-control')?.match(/(?:^|,)\s*max-age=(\d+)/i)?.[1] ?? 300);
    const age = Number(headers.get('age')) || 0;
    expiresAt = time + Math.max(0, Math.min(maxAge - age, 86_400)) * 1000;
  }
  return async kid => {
    const lookup = () => keys.filter(key => key?.kid === kid && key.kty === 'RSA' &&
      (key.alg === undefined || key.alg === 'RS256') && (key.use === undefined || key.use === 'sig'));
    let candidates = now() < expiresAt ? lookup() : [];
    if (candidates.length === 0) {
      if (!refresh && now() >= refreshAfter) {
        refresh = refreshKeys().finally(() => { refresh = undefined; });
      }
      if (!refresh) throw invalidOAuth();
      await refresh;
      candidates = lookup();
    }
    if (candidates.length !== 1) throw invalidOAuth();
    const key = createPublicKey({ key: candidates[0], format: 'jwk' });
    if (key.asymmetricKeyDetails.modulusLength < 2048) throw invalidOAuth();
    return key;
  };
}

async function googleIdentity(tokens, config, state, getKey, now) {
  if (typeof tokens.id_token !== 'string' || tokens.id_token.length > 16_384) throw invalidOAuth();
  const parts = tokens.id_token.split('.');
  if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) throw invalidOAuth();
  const decode = part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  const [header, payload, signature] = parts;
  const { alg, kid, crit } = decode(header);
  if (alg !== 'RS256' || typeof kid !== 'string' || !/^[\w-]{1,128}$/.test(kid) || crit !== undefined) throw invalidOAuth();
  const key = await getKey(kid);
  if (!verify('RSA-SHA256', Buffer.from(header + '.' + payload), key, Buffer.from(signature, 'base64url'))) throw invalidOAuth();
  const claims = decode(payload);
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const second = Math.floor(now() / 1000);
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) ||
      !audience.every(item => typeof item === 'string' && item.length > 0) || !audience.includes(config.clientId) ||
      ((audience.length !== 1 || claims.azp !== undefined) && claims.azp !== config.clientId) ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= second ||
      !Number.isSafeInteger(claims.iat) || claims.iat < Math.floor(state.created_at / 1000) - 60 ||
      claims.iat > second + 60 || claims.exp <= claims.iat ||
      !isToken(claims.nonce) || sha256(claims.nonce) !== state.nonce_hash ||
      typeof claims.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(claims.sub)) throw invalidOAuth();
  if (claims.at_hash !== undefined &&
      claims.at_hash !== hashBytes(tokens.access_token).subarray(0, 16).toString('base64url')) throw invalidOAuth();
  const email = claims.email_verified === true ? normalizeEmail(claims.email) : null;
  const hosted = typeof claims.hd === 'string' && normalizeEmail('a@' + claims.hd);
  return {
    provider: 'google', providerUserId: claims.sub, email,
    authoritative: !!email && (email.endsWith('@gmail.com') || !!hosted),
    displayName: safeName(claims.name), avatarUrl: safeAvatar(claims.picture),
  };
}

async function githubIdentity(tokens, fetchImpl) {
  const headers = {
    Authorization: 'Bearer ' + tokens.access_token, Accept: 'application/vnd.github+json', 'User-Agent': 'Block-World',
  };
  const { body: user } = await fetchJson(fetchImpl, GITHUB_API + '/user', { headers });
  if (!Number.isSafeInteger(user?.id) || user.id <= 0) throw invalidOAuth();
  const primary = [];
  for (let page = 1; page <= 5; page++) {
    const response = await fetchJson(fetchImpl, GITHUB_API + '/user/emails?per_page=100&page=' + page, { headers });
    if (!Array.isArray(response.body)) throw invalidOAuth();
    primary.push(...response.body.filter(entry => entry?.primary === true && entry.verified === true));
    if (!/rel="next"/i.test(response.headers.get('link') ?? '')) break;
    if (page === 5) throw invalidOAuth();
  }
  const email = primary.length === 1 ? normalizeEmail(primary[0].email) : null;
  return {
    provider: 'github', providerUserId: String(user.id), email, authoritative: !!email,
    displayName: safeName(user.name) ?? safeName(user.login), avatarUrl: safeAvatar(user.avatar_url),
  };
}

export function createOAuth(db, {
  publicOrigin, stateSecret, google, github, fetchImpl = globalThis.fetch, googleJwks, now = Date.now,
} = {}) {
  const { get, run, transaction } = db;
  const origin = exactHttpsOrigin(publicOrigin);
  const key = typeof stateSecret === 'string' && Buffer.byteLength(stateSecret) >= 32
    ? Buffer.from(hkdfSync('sha256', stateSecret, '', 'block-world/oauth/pkce', 32)) : null;
  const configs = { google, github };
  const capabilities = Object.fromEntries(Object.entries(configs).map(([provider, config]) => [
    provider, Boolean(origin && key && validCredential(config?.clientId) && validCredential(config?.clientSecret)),
  ]));
  const enabled = provider => Object.hasOwn(capabilities, provider) && capabilities[provider];
  const redirectUri = provider => `${origin}/api/account/oauth/${provider}/callback`;
  const getGoogleKey = googleKeySet({ fetchImpl, googleJwks, now });

  function start(provider, ip) {
    if (!enabled(provider)) return authError(503, 'OAUTH_DISABLED');
    const state = secretToken();
    const stateHash = sha256(state);
    const browserBinding = secretToken();
    const verifier = secretToken();
    const nonce = provider === 'google' ? secretToken() : null;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(provider + ':' + stateHash));
    const encrypted = Buffer.concat([iv, cipher.update(verifier), cipher.final(), cipher.getAuthTag()]);
    const result = transaction(() => {
      const time = now();
      const limited = takeAuthRate(db, time, [['oauth-start', ip, 20, OAUTH_TTL_MS]]);
      if (limited) return limited;
      run(`INSERT INTO oauth_states (state_hash, provider, browser_binding_hash, code_verifier, nonce_hash,
        return_path, created_at, expires_at) VALUES (?, ?, ?, ?, ?, '/', ?, ?)`,
      stateHash, provider, sha256(browserBinding), encrypted.toString('base64url'),
      nonce ? sha256(nonce) : null, time, time + OAUTH_TTL_MS);
      return null;
    });
    if (result) return result;
    const url = new URL(PROVIDERS[provider].authorize);
    url.search = new URLSearchParams({
      client_id: configs[provider].clientId, redirect_uri: redirectUri(provider),
      response_type: 'code', scope: PROVIDERS[provider].scope, state,
      code_challenge: hashBytes(verifier).toString('base64url'), code_challenge_method: 'S256',
    });
    if (nonce) url.searchParams.set('nonce', nonce);
    return { ok: true, status: 200, authorizationUrl: url.href, browserBinding };
  }

  async function identity(provider, query, browserBinding) {
    if (!enabled(provider) || !isToken(browserBinding)) throw invalidOAuth();
    const values = new Map();
    for (const [name, value] of query) {
      if (values.has(name) || name.length > 64 || value.length > 2048) throw invalidOAuth();
      values.set(name, value);
    }
    const state = values.get('state');
    const code = values.get('code');
    const refused = values.has('error');
    if (!isToken(state) || (refused ? code !== undefined : !code || !/^[\x21-\x7e]+$/.test(code))) throw invalidOAuth();
    const stateHash = sha256(state);
    const row = transaction(() => {
      const time = now();
      const record = get(`SELECT * FROM oauth_states WHERE state_hash = ? AND provider = ?
        AND browser_binding_hash = ? AND expires_at > ? AND consumed_at IS NULL`,
      stateHash, provider, sha256(browserBinding), time);
      if (!record) throw invalidOAuth();
      run(`UPDATE oauth_states SET consumed_at = ?, code_verifier = NULL, nonce_hash = NULL
        WHERE state_hash = ?`, time, stateHash);
      return record;
    });
    if (refused) throw invalidOAuth();
    const encrypted = Buffer.from(row.code_verifier, 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
    cipher.setAAD(Buffer.from(provider + ':' + stateHash));
    cipher.setAuthTag(encrypted.subarray(-16));
    const verifier = Buffer.concat([cipher.update(encrypted.subarray(12, -16)), cipher.final()]).toString();
    const config = configs[provider];
    const { body: tokens } = await fetchJson(fetchImpl, PROVIDERS[provider].token, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId, client_secret: config.clientSecret, grant_type: 'authorization_code',
        code, code_verifier: verifier, redirect_uri: redirectUri(provider),
      }),
    });
    if (tokens?.error || typeof tokens?.access_token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(tokens.access_token)) {
      throw invalidOAuth();
    }
    return provider === 'google'
      ? googleIdentity(tokens, config, row, getGoogleKey, now)
      : githubIdentity(tokens, fetchImpl);
  }

  function createPending(identity, flow, target = null, expiresAt = now() + OAUTH_TTL_MS) {
    const pendingToken = secretToken();
    run(`INSERT INTO oauth_pending_tokens (token_hash, provider, provider_user_id, email, display_name, avatar_url,
      authoritative, flow, target_account_id, return_path, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '/', ?, ?)`,
    sha256(pendingToken), identity.provider, identity.providerUserId, identity.email, identity.displayName,
    identity.avatarUrl, Number(identity.authoritative), flow, target, now(), expiresAt);
    return { ok: true, status: 200, pendingToken, flow, expiresAt, pendingMaxAge: Math.ceil((expiresAt - now()) / 1000) };
  }

  function getPending(token) {
    if (!isToken(token)) return null;
    return get(`SELECT * FROM oauth_pending_tokens WHERE token_hash = ?
      AND expires_at > ? AND consumed_at IS NULL AND attempts < 5`, sha256(token), now()) ?? null;
  }

  function consumePending(token) {
    if (!isToken(token)) return;
    run(`UPDATE oauth_pending_tokens SET consumed_at = ?, provider_user_id = NULL, email = NULL,
      display_name = NULL, avatar_url = NULL, target_account_id = NULL
      WHERE token_hash = ? AND consumed_at IS NULL`, now(), sha256(token));
  }

  return { capabilities, start, identity, createPending, getPending, consumePending };
}
