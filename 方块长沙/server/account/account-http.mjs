import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { PROFILE_MAX_BYTES } from './account-service.mjs';

export const SESSION_COOKIE = '__Host-block-world-session';
const ALLOWED_HEADERS = 'Content-Type, X-CSRF-Token, Idempotency-Key, If-Match, If-None-Match';
const EXPOSED_HEADERS = 'ETag, X-CSRF-Token, Retry-After';
const COOKIE_ATTRIBUTES = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const MINUTE_MS = 60_000;
const AUTH_BODY_MAX_BYTES = 4096;
const PUBLIC_WRITES = new Set(['POST /v1/register', 'POST /v1/session', 'POST /v1/me/restore']);
const ROUTES = new Set([
  ...PUBLIC_WRITES, 'DELETE /v1/session', 'GET /v1/me/profile', 'PUT /v1/me/profile',
  'POST /v1/city-ticket', 'GET /v1/public-key', 'GET /v1/health',
]);
const csrfToken = sessionToken => createHash('sha256').update('block-world-csrf:' + sessionToken).digest('base64url');

function send(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function fail(response, status, code) {
  send(response, status, { ok: false, status, code });
}

function sessionTokenFrom(request) {
  const prefix = SESSION_COOKIE + '=';
  const matches = (request.headers.cookie ?? '').split(';').map(value => value.trim())
    .filter(value => value.startsWith(prefix));
  return matches.length === 1 ? matches[0].slice(prefix.length) : '';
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
  service, allowedOrigins = [], rateLimits = {},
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
  const allowed = createRateLimiter();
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
    const route = request.method + ' ' + request.url;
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
    if (origin !== undefined && !trustedOrigin) return deny(403, 'ORIGIN_DENIED');
    const ip = request.socket.remoteAddress;
    if (!allowed('traffic:' + ip, limits.traffic)) return throttle();
    if (request.method === 'OPTIONS') {
      if (!trustedOrigin) return deny(403, 'ORIGIN_DENIED');
      if (!ROUTES.has(request.headers['access-control-request-method'] + ' ' + request.url)) {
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
    if (route === 'GET /v1/health') return send(response, 200, { ok: true });

    const sessionToken = sessionTokenFrom(request);
    const publicWrite = PUBLIC_WRITES.has(route);
    try {
      if (publicWrite) {
        // Custom header plus exact Origin rejects form posts and untrusted browser preflights.
        if (!validCsrfHeader(request.headers['x-csrf-token'], '1')) return deny(403, 'CSRF_DENIED');
        if (!allowed('auth:' + ip, limits.auth)) return throttle();
        const body = await jsonBody(request, AUTH_BODY_MAX_BYTES);
        if (route === 'POST /v1/register') {
          const { username, password, inviteCode } = body;
          const result = service.register({
            username, password, inviteCode, idempotencyKey: request.headers['idempotency-key'],
          });
          return send(response, result.status, result);
        }
        const result = route === 'POST /v1/session' ? service.login(body) : service.restoreWithRecoveryCode(body);
        if (!result.ok) return send(response, result.status, result);
        const { sessionToken: issued, maxAge, ...bodyResult } = result;
        response.setHeader('Set-Cookie', `${SESSION_COOKIE}=${issued}; ${COOKIE_ATTRIBUTES}; Max-Age=${maxAge}`);
        response.setHeader('X-CSRF-Token', csrfToken(issued));
        return send(response, result.status, bodyResult);
      }

      const session = service.getSession(sessionToken);
      if (!session) return deny(401, 'UNAUTHENTICATED');
      const csrf = csrfToken(sessionToken);
      if (write && !validCsrfHeader(request.headers['x-csrf-token'], csrf)) return deny(403, 'CSRF_DENIED');
      response.setHeader('X-CSRF-Token', csrf);
      if (route === 'DELETE /v1/session') {
        service.logout(sessionToken);
        response.setHeader('Set-Cookie', `${SESSION_COOKIE}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`);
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
