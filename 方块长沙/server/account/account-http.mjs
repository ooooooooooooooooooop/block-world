import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { formatServiceHealthPayload } from '../../src/core/release-contract.mjs';
import { OAUTH_FLOW_COOKIE, OAUTH_PENDING_COOKIE, OAUTH_TTL_MS } from './account-oauth.mjs';
import { PROFILE_MAX_BYTES } from './account-service.mjs';

const ACCOUNT_PROTOCOL_VERSION = 1;
const ACCOUNT_DB_SCHEMA_VERSION = 1;

function readJsonFileSync(fileUrl) {
  try {
    return JSON.parse(readFileSync(fileUrl, 'utf8'));
  } catch {
    return null;
  }
}

const PACKAGE_VERSION = (() => {
  const pkg = readJsonFileSync(new URL('../../package.json', import.meta.url));
  return typeof pkg?.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0';
})();

const BUILD_INFO_COMMIT = (() => {
  const info = readJsonFileSync(new URL('../../dist/build-info.json', import.meta.url));
  return typeof info?.commit === 'string' && info.commit.trim() ? info.commit.trim() : null;
})();

function pickNonEmptyString(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function resolveServiceVersion(explicitVersion) {
  return (
    pickNonEmptyString(
      explicitVersion,
      process.env.BLOCK_WORLD_VERSION,
      process.env.RELEASE_VERSION,
      process.env.APP_VERSION,
      PACKAGE_VERSION,
    ) ?? '0.0.0'
  );
}

function resolveServiceCommit(explicitCommit) {
  return (
    pickNonEmptyString(
      explicitCommit,
      process.env.BLOCK_WORLD_COMMIT,
      process.env.RELEASE_COMMIT,
      process.env.GIT_COMMIT,
      process.env.COMMIT_SHA,
      BUILD_INFO_COMMIT,
    ) ?? 'unknown'
  );
}

export const SESSION_COOKIE = '__Host-block-world-session';
const ALLOWED_HEADERS = 'Content-Type, X-CSRF-Token, Idempotency-Key, If-Match, If-None-Match';
const EXPOSED_HEADERS = 'ETag, X-CSRF-Token, Retry-After';
const COOKIE_ATTRIBUTES = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const MINUTE_MS = 60_000;
const AUTH_BODY_MAX_BYTES = 4096;
const PUBLIC_WRITES = new Set([
  'POST /v1/register', 'POST /v1/session', 'POST /v1/me/restore',
  'POST /v1/email/code', 'POST /v1/email/register', 'POST /v1/email/session', 'POST /v1/email/reset-password',
  'POST /v1/oauth/google/start', 'POST /v1/oauth/github/start', 'POST /v1/oauth/pending/email/code',
  'POST /v1/oauth/complete', 'DELETE /v1/oauth/pending',
]);
const ROUTES = new Set([
  ...PUBLIC_WRITES, 'DELETE /v1/session', 'GET /v1/me/profile', 'PUT /v1/me/profile',
  'GET /v1/capabilities', 'GET /v1/session', 'GET /v1/oauth/pending',
  'POST /v1/me/email/code', 'POST /v1/me/email', 'POST /v1/city-ticket', 'GET /v1/public-key', 'GET /v1/health',
]);
const csrfToken = sessionToken => createHash('sha256').update('block-world-csrf:' + sessionToken).digest('base64url');

function send(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function fail(response, status, code) {
  send(response, status, { ok: false, status, code });
}

function cookieFrom(request, name) {
  const prefix = name + '=';
  const matches = (request.headers.cookie ?? '').split(';').map(value => value.trim())
    .filter(value => value.startsWith(prefix));
  return matches.length === 1 ? matches[0].slice(prefix.length) : '';
}

function setCookie(response, name, value, maxAge, attributes = COOKIE_ATTRIBUTES) {
  response.appendHeader('Set-Cookie', `${name}=${value}; ${attributes}; Max-Age=${maxAge}`);
}

const FLOW_ATTRIBUTES = 'Path=/; Secure; HttpOnly; SameSite=Lax';
const CALLBACK_PATH = /^\/(?:v1|api\/account)\/oauth\/(google|github)\/callback$/;

function setSession(response, token, maxAge) {
  setCookie(response, SESSION_COOKIE, token, maxAge);
  response.setHeader('X-CSRF-Token', csrfToken(token));
}

function sendAuthResult(response, result) {
  const { sessionToken, maxAge, pendingToken, pendingMaxAge, browserBinding, ...body } = result;
  if (sessionToken) setSession(response, sessionToken, maxAge);
  if (pendingToken) setCookie(response, OAUTH_PENDING_COOKIE, pendingToken, pendingMaxAge);
  if (browserBinding) setCookie(response, OAUTH_FLOW_COOKIE, browserBinding, OAUTH_TTL_MS / 1000, FLOW_ATTRIBUTES);
  if (result.status === 429 && result.retryAfterSeconds) response.setHeader('Retry-After', String(result.retryAfterSeconds));
  if (result.status === 202) return send(response, 202, {
    challengeId: body.challengeId, retryAfterSeconds: body.retryAfterSeconds,
  });
  return send(response, result.status, body);
}

function canonicalIp(value) {
  if (typeof value !== 'string' || value.includes('%')) return null;
  const family = isIP(value);
  if (family === 4) return value;
  if (family !== 6) return null;
  const ip = new URL('http://[' + value + ']').hostname.slice(1, -1);
  const mapped = ip.match(/^::ffff:([a-f0-9]+):([a-f0-9]+)$/);
  if (!mapped) return ip;
  const upper = parseInt(mapped[1], 16);
  const lower = parseInt(mapped[2], 16);
  return [upper >>> 8, upper & 255, lower >>> 8, lower & 255].join('.');
}

function validCsrfHeader(header, expected) {
  if (typeof header !== 'string') return false;
  const actual = Buffer.from(header);
  const comparison = Buffer.from(expected);
  return actual.length === comparison.length && timingSafeEqual(actual, comparison);
}

async function jsonBody(request, limit) {
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw { status: 415, code: 'JSON_REQUIRED' };
  }
  if (Number(request.headers['content-length']) > limit) throw { status: 413, code: 'BODY_TOO_LARGE' };
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw { status: 413, code: 'BODY_TOO_LARGE' };
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new TypeError();
    return body;
  } catch {
    throw { status: 400, code: 'INVALID_JSON' };
  }
}

function createRateLimiter() {
  const counters = new Map();
  let start = 0;
  return (key, limit) => {
    const now = performance.now();
    if (now - start >= MINUTE_MS) {
      counters.clear();
      start = now;
    }
    let counter = counters.get(key) ?? 0;
    if (counter >= limit || (!counter && counters.size >= 10_000)) return false;
    counters.set(key, ++counter);
    return true;
  };
}

export function createAccountHttpServer({
  service, allowedOrigins = [], rateLimits = {}, trustedProxyIps = [],
  version, commit, protocolVersion = ACCOUNT_PROTOCOL_VERSION,
  dbSchemaVersion, dbPath, dbTarget, dbPathFingerprint,
} = {}) {
  if (!service) throw new TypeError('An account service is required');
  const origins = new Set(allowedOrigins);
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.origin !== origin) {
      throw new TypeError('Expected an exact HTTP(S) origin');
    }
  }
  const limits = { auth: 12, traffic: 360, writes: 30, ...rateLimits };
  if (!Object.values(limits).every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new TypeError('Invalid request rate limit');
  }
  const proxies = new Set(trustedProxyIps.map(canonicalIp));
  if (proxies.has(null)) throw new TypeError('Invalid trusted proxy IP');
  const allowed = createRateLimiter();
  function buildHealthPayload() {
    const rawCapabilities = typeof service.getCapabilities === 'function' ? service.getCapabilities() : {};
    const registrationMode = typeof rawCapabilities?.registrationMode === 'string'
      ? rawCapabilities.registrationMode
      : 'closed';
    const resolvedDbSchemaVersion = dbSchemaVersion !== undefined
      ? dbSchemaVersion
      : (typeof service.getDbSchemaVersion === 'function'
        ? service.getDbSchemaVersion()
        : ACCOUNT_DB_SCHEMA_VERSION);
    const resolvedDbTarget = dbTarget ?? dbPath ?? service.getDbPath?.() ?? process.env.ACCOUNT_DB_PATH ?? null;
    return formatServiceHealthPayload({
      serviceName: 'account',
      version: resolveServiceVersion(version),
      commit: resolveServiceCommit(commit),
      protocolVersion,
      dbSchemaVersion: resolvedDbSchemaVersion,
      dbTarget: resolvedDbTarget,
      dbPathFingerprint: dbPathFingerprint ?? null,
      capabilities: {
        emailAuth: Boolean(rawCapabilities?.emailCodeEnabled),
        emailCodeEnabled: Boolean(rawCapabilities?.emailCodeEnabled),
        usernameRegisterEnabled: Boolean(rawCapabilities?.usernameRegisterEnabled),
        registrationMode,
        inviteMode: registrationMode === 'invite',
        oauthGoogle: Boolean(rawCapabilities?.oauth?.google),
        oauthGithub: Boolean(rawCapabilities?.oauth?.github),
      },
    });
  }
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Vary', 'Origin');
    const origin = request.headers.origin;
    const trustedOrigin = origins.has(origin);
    if (trustedOrigin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      response.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);
    }
    const path = request.url === '/api/account/capabilities' ? '/v1/capabilities' : request.url;
    const route = request.method + ' ' + path;
    const callback = request.method === 'GET' && request.url.split('?', 1)[0].match(CALLBACK_PATH);
    const deny = (status, code) => {
      if (!request.complete) {
        response.setHeader('Connection', 'close');
        request.resume();
      }
      return fail(response, status, code);
    };
    const throttle = () => {
      response.setHeader('Retry-After', '60');
      return deny(429, 'RATE_LIMITED');
    };
    const peer = canonicalIp(request.socket.remoteAddress) ?? '';
    const ip = (proxies.has(peer) && canonicalIp(request.headers['x-block-client-ip'])) || peer;
    if (callback) {
      response.setHeader('Referrer-Policy', 'no-referrer');
      let outcome = 'error';
      if ((origin === undefined || trustedOrigin) && request.url.length <= 8192 && allowed('traffic:' + ip, limits.traffic)) {
        try {
          const result = await service.oauthCallback(callback[1],
            new URLSearchParams(request.url.slice(callback[0].length)),
            cookieFrom(request, OAUTH_FLOW_COOKIE));
          if (result.ok) {
            setCookie(response, OAUTH_FLOW_COOKIE, '', 0, FLOW_ATTRIBUTES);
            if (result.sessionToken) {
              setSession(response, result.sessionToken, result.maxAge);
              setCookie(response, OAUTH_PENDING_COOKIE, '', 0);
              outcome = 'ok';
            } else if (result.pendingToken) {
              setCookie(response, OAUTH_PENDING_COOKIE, result.pendingToken, result.pendingMaxAge);
              outcome = 'pending';
            }
          }
        } catch {
          // Callback details can contain temporary credentials. Return only a fixed hint.
        }
      }
      response.writeHead(303, { Location: '/#auth=' + outcome });
      return response.end();
    }
    if (origin !== undefined && !trustedOrigin) return deny(403, 'ORIGIN_DENIED');
    if (!allowed('traffic:' + ip, limits.traffic)) return throttle();
    if (request.method === 'OPTIONS') {
      if (!trustedOrigin) return deny(403, 'ORIGIN_DENIED');
      if (!ROUTES.has(request.headers['access-control-request-method'] + ' ' + path)) {
        return deny(404, 'NOT_FOUND');
      }
      response.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': ALLOWED_HEADERS,
        Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
      });
      return response.end();
    }
    if (!ROUTES.has(route)) return deny(404, 'NOT_FOUND');
    const write = request.method !== 'GET';
    if (write && !trustedOrigin) return deny(403, 'ORIGIN_DENIED');
    if (route === 'GET /v1/public-key') return send(response, 200, { publicKeyPem: service.getPublicKeyPem() });

    try {
      if (route === 'GET /v1/health') return send(response, 200, buildHealthPayload());
      if (route === 'GET /v1/capabilities') return send(response, 200, service.getCapabilities());
      const pendingToken = cookieFrom(request, OAUTH_PENDING_COOKIE);
      if (route === 'GET /v1/oauth/pending') return sendAuthResult(response, service.oauthPending(pendingToken));
      const sessionToken = cookieFrom(request, SESSION_COOKIE);
      const publicWrite = PUBLIC_WRITES.has(route);
      if (publicWrite) {
        // Custom header plus exact Origin rejects form posts and untrusted browser preflights.
        if (!validCsrfHeader(request.headers['x-csrf-token'], '1')) return deny(403, 'CSRF_DENIED');
        if (!allowed('auth:' + ip, limits.auth)) return throttle();
        if (route === 'DELETE /v1/oauth/pending') {
          service.cancelOAuthPending(pendingToken);
          setCookie(response, OAUTH_PENDING_COOKIE, '', 0);
          response.writeHead(204);
          return response.end();
        }
        const body = await jsonBody(request, AUTH_BODY_MAX_BYTES);
        if (route === 'POST /v1/register') {
          const { username, password, inviteCode } = body;
          const result = service.register({
            username, password, inviteCode, idempotencyKey: request.headers['idempotency-key'],
          });
          return send(response, result.status, result);
        }
        let result;
        switch (route) {
          case 'POST /v1/session': result = service.login(body); break;
          case 'POST /v1/me/restore': result = service.restoreWithRecoveryCode(body); break;
          case 'POST /v1/email/code': result = await service.requestEmailCode(body, ip); break;
          case 'POST /v1/email/register': result = service.completeEmail('register', body, ip); break;
          case 'POST /v1/email/session': result = service.completeEmail('login', body, ip); break;
          case 'POST /v1/email/reset-password': result = service.completeEmail('reset_password', body, ip); break;
          case 'POST /v1/oauth/google/start': result = service.oauthStart('google', ip); break;
          case 'POST /v1/oauth/github/start': result = service.oauthStart('github', ip); break;
          case 'POST /v1/oauth/pending/email/code': result = await service.requestPendingCode(body, pendingToken, ip); break;
          case 'POST /v1/oauth/complete':
            result = service.completeOAuth(body, pendingToken, ip);
            if (!result.pendingToken && !service.oauthPending(pendingToken).ok) {
              setCookie(response, OAUTH_PENDING_COOKIE, '', 0);
            }
            break;
        }
        return sendAuthResult(response, result);
      }

      const session = service.getSession(sessionToken);
      if (!session) return deny(401, 'UNAUTHENTICATED');
      const csrf = csrfToken(sessionToken);
      if (write && !validCsrfHeader(request.headers['x-csrf-token'], csrf)) return deny(403, 'CSRF_DENIED');
      response.setHeader('X-CSRF-Token', csrf);
      if (route === 'GET /v1/session') return send(response, 200, { ok: true, ...session });
      if (route === 'DELETE /v1/session') {
        service.logout(sessionToken);
        setCookie(response, SESSION_COOKIE, '', 0);
        response.removeHeader('X-CSRF-Token');
        response.writeHead(204);
        return response.end();
      }
      if (write && !allowed('writes:' + session.accountId, limits.writes)) return throttle();
      if (route === 'GET /v1/me/profile') {
        const snapshot = service.getProfile(session.accountId);
        if (snapshot) response.setHeader('ETag', snapshot.etag);
        return send(response, 200, snapshot ?? { profile: null });
      }
      const body = await jsonBody(request, route === 'PUT /v1/me/profile' ? PROFILE_MAX_BYTES : AUTH_BODY_MAX_BYTES);
      // The request body may have taken time to stream. Re-check after reading it.
      if (!service.getSession(sessionToken)) return deny(401, 'UNAUTHENTICATED');
      if (route === 'POST /v1/me/email/code') return sendAuthResult(response, await service.requestBindCode(body, sessionToken, ip));
      if (route === 'POST /v1/me/email') return sendAuthResult(response, service.bindEmail(body, sessionToken, ip));
      if (route === 'POST /v1/city-ticket') {
        const result = service.issueCityTicket(session.accountId, body);
        return send(response, result.status, result);
      }
      const result = service.putProfile(session.accountId, body, {
        ifMatch: request.headers['if-match'], ifNoneMatch: request.headers['if-none-match'],
      });
      const etag = result.etag ?? result.current?.etag;
      if (etag) response.setHeader('ETag', etag);
      return send(response, result.status, result);
    } catch (failure) {
      if (response.destroyed) return;
      if (failure?.code === 'ERR_SQLITE_ERROR' && failure.errcode === 5) return deny(503, 'ACCOUNT_BUSY');
      return deny(failure.status ?? 500, failure.status ? failure.code : 'INTERNAL_ERROR');
    }
  });
}
