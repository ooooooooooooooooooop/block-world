import {normalizeCharacterExtensions, sameCharacterExtensions} from './character-freedom.mjs';
import { validateCityId } from './city-context.mjs';
import {entryInvitation, isCommunityConfirmation} from './entry-intent.mjs';
import {createRoomClient, isInviteId} from './room-invitation.mjs';
import { exportPortableProfile, importPortableProfile, normalizePortableProfile, resolveProfileSyncDecision } from './profile-portable.mjs';

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
const CITY_POSITION_INTERVAL_MS = 115;
const CITY_POSITION_KEEPALIVE_MS = 15_000;
const GZIP_REQUEST_MIN_BYTES = 4096;
const textEncoder = new TextEncoder();

async function gzipJsonPayload(jsonText) {
  if (typeof CompressionStream !== 'function' || typeof Response !== 'function') return null;
  try {
    const raw = textEncoder.encode(jsonText);
    if (raw.byteLength < GZIP_REQUEST_MIN_BYTES) return null;
    const stream = new CompressionStream('gzip');
    const writer = stream.writable.getWriter();
    const [, , compressedBuffer] = await Promise.all([
      writer.write(raw),
      writer.close(),
      new Response(stream.readable).arrayBuffer(),
    ]);
    const compressed = new Uint8Array(compressedBuffer);
    return compressed.byteLength < raw.byteLength ? compressed : null;
  } catch {
    return null;
  }
}

function endpoint(value, secure, local) {
  if (typeof value !== 'string' || !value.trim() || /[\s?#\\]/.test(value.trim())) throw new TypeError('INVALID_ENDPOINT');
  const url = new URL(value.trim());
  if (/(?:^|\/)__game_/i.test(decodeURIComponent(url.pathname)) || url.username || url.password || /:\/\/[^/]*@/.test(value.trim()) ||
      (url.protocol !== secure && !(url.protocol === local && loopback.has(url.hostname)))) {
    throw new TypeError('INVALID_ENDPOINT');
  }
  return url;
}

export function cityServerUrl(value) {
  return endpoint(value, 'wss:', 'ws:').href;
}

export function normalizeFriendRoomCode(value) {
  const code = value.trim();
  return /^[a-zA-Z0-9]{4,8}$/.test(code) ? code.toUpperCase() : null;
}

export function createFriendRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => alphabet[byte % alphabet.length]).join('');
}

export function probeCityServer(address, {confirmation, signal} = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const endpoint = new URL(cityServerUrl(address));
    if (!loopback.has(endpoint.hostname) && !isCommunityConfirmation(confirmation, endpoint.href)) {
      throw failure('CONFIRM_CITY_HOST');
    }
    const socket = new WebSocket(endpoint);
    let opened = false;
    let done = false;
    const finish = (cities, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      socket.onclose = null;
      if (error) reject(error);
      else if (opened) resolve(cities);
      else reject(failure('CITY_UNREACHABLE'));
      socket.close();
    };
    const abort = () => finish(null, signal.reason);
    const timer = setTimeout(() => finish(null), 5000);
    signal?.addEventListener('abort', abort, {once: true});
    socket.onopen = () => {
      opened = true;
      socket.send(JSON.stringify({v: 2, type: 'probe'}));
    };
    socket.onmessage = ({data}) => {
      if (typeof data !== 'string' || data.length > 8192) return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message?.v === 2 && message.type === 'catalog' && Array.isArray(message.cities) &&
          message.cities.every(id => typeof id === 'string' && /^[a-z0-9-]{1,64}$/.test(id))) finish(message.cities);
      else if (message?.v === 2 && message.type === 'error') finish(null);
    };
    socket.onclose = () => finish(null);
  });
}

export function accountApiUrl(value) {
  return endpoint(value, 'https:', 'http:').href.replace(/\/+$/, '');
}

function failure(code) {
  return Object.assign(new Error(code), { code });
}

export function createOnlineClient({ apiBaseUrl = '', fetcher = globalThis.fetch } = {}) {
  const base = apiBaseUrl ? accountApiUrl(apiBaseUrl) : '';
  let session = new AbortController();
  let csrf, signedIn = false, baseline, pending;
  let authBusy = false, authGeneration = 0;
  let gzipUploadSupported = true, preferMinimalSupported = true;

  function reset() {
    session.abort();
    session = new AbortController();
    csrf = baseline = pending = undefined;
    signedIn = false;
  }

  async function request(path, {
    method = 'GET', body, headers, token = csrf, endpointBase = base + '/v1/', signal = session.signal,
    compress = false, preferMinimal = false,
  } = {}) {
    if (!base) throw failure('API_UNCONFIGURED');
    const currentSession = session;
    const jsonText = body === undefined ? undefined : JSON.stringify(body);
    const compressed = compress && gzipUploadSupported && jsonText !== undefined ? await gzipJsonPayload(jsonText) : null;
    const usePrefer = preferMinimal && preferMinimalSupported;
    signal?.throwIfAborted();
    const execute = async (useGzip, sendPrefer) => fetcher(endpointBase + path, {
      method, signal, credentials: 'include', cache: 'no-store', redirect: 'error',
      headers: {
        ...(jsonText !== undefined && { 'Content-Type': 'application/json' }),
        ...(useGzip && { 'Content-Encoding': 'gzip' }),
        ...(sendPrefer && { Prefer: 'return=minimal' }),
        ...(method !== 'GET' && { 'X-CSRF-Token': token }),
        ...headers,
      },
      body: jsonText === undefined ? undefined : (useGzip ? compressed : jsonText),
    });
    let response;
    try {
      response = await execute(compressed !== null, usePrefer);
    } catch (error) {
      // Cross-origin legacy servers without Content-Encoding/Prefer in CORS
      // Access-Control-Allow-Headers fail preflight with TypeError.
      if (error instanceof TypeError && !signal?.aborted && (compressed !== null || usePrefer)) {
        response = await execute(false, false);
        gzipUploadSupported = false;
        preferMinimalSupported = false;
      } else {
        throw error;
      }
    }
    if (compressed !== null && (response.status === 415 || response.status === 400)) {
      await response.body?.cancel?.().catch?.(() => {});
      signal?.throwIfAborted();
      response = await execute(false, usePrefer);
      if (response.ok || response.status === 412) gzipUploadSupported = false;
    }
    const data = response.status === 204 || response.status === 304 ? null : await response.json().catch(error => {
      if (response.ok) throw error;
      return null;
    });
    signal?.throwIfAborted();
    const allowedNonOk = (response.status === 412 && method === 'PUT' && path === 'me/profile') ||
      (response.status === 304 && method === 'GET' && path === 'me/profile');
    if (!response.ok && !allowedNonOk) {
      if (response.status === 401 && token && token !== '1' && currentSession === session &&
          (signal === session.signal || token === csrf)) reset();
      throw Object.assign(failure(data?.code ?? 'REQUEST_FAILED'), { status: response.status,
        retryAfterSeconds: Number(response.headers.get('Retry-After') || data?.retryAfterSeconds) });
    }
    const responseCsrf = response.headers.get('X-CSRF-Token');
    if (method === 'GET' && token && token !== '1' && responseCsrf !== token) {
      reset();
      throw failure('UNAUTHENTICATED');
    }
    return { status: response.status, data, etag: response.headers.get('ETag'), csrf: responseCsrf };
  }

  function requireSession() {
    if (!signedIn) throw failure('UNAUTHENTICATED');
  }

  async function fetchCloudProfile({ bypassCache = false, signal = session.signal } = {}) {
    requireSession();
    const cached = !bypassCache && baseline?.etag && baseline?.profile ? baseline : null;
    const { status, data, etag } = await request('me/profile', {
      headers: cached ? { 'If-None-Match': cached.etag } : undefined,
      signal,
    });
    if (status === 304 && cached) return { ...cached, etag: etag ?? cached.etag };
    return data?.profile ? { ...data, etag: etag ?? data.etag } : null;
  }

  function syncCloudProfile(profile, { replace, snapshotOnly = false } = {}) {
    requireSession();
    if (pending) {
      const waiting = session.signal;
      return pending.catch(() => {}).then(() => {
        waiting.throwIfAborted();
        return syncCloudProfile(profile, { replace, snapshotOnly });
      });
    }
    const local = normalizePortableProfile(profile);
    const active = session;
    const work = async () => {
      let cloud;
      let optimistic = false;
      if (replace !== undefined) {
        cloud = replace;
      } else if (baseline?.etag && baseline?.profile) {
        const localChoice = resolveProfileSyncDecision({ local: { profile: local }, cloud: baseline, baseRev: baseline.rev });
        if (localChoice.action === 'none') {
          cloud = await fetchCloudProfile({ signal: active.signal });
        } else {
          cloud = baseline;
          optimistic = true;
        }
      } else {
        cloud = await fetchCloudProfile({ signal: active.signal });
      }
      if (!optimistic) {
        const choice = resolveProfileSyncDecision({ local: { profile: local }, cloud, baseRev: baseline?.rev });
        if (choice.action === 'none') {
          baseline = cloud;
          return { action: 'synced', cloud };
        }
        if (replace === undefined && choice.action === 'conflict') {
          return { action: 'conflict', local, cloud };
        }
        if (snapshotOnly && !baseline) return { action: 'unlinked' };
      }
      if (cloud && !cloud.etag) throw failure('INVALID_CLOUD_VERSION');
      const { status, data, etag } = await request('me/profile', {
        method: 'PUT',
        body: local,
        compress: true,
        preferMinimal: true,
        headers: cloud ? { 'If-Match': cloud.etag } : { 'If-None-Match': '*' },
        signal: active.signal,
      });
      if (status === 412 || data?.status === 412) {
        if (optimistic && data?.current) {
          const conflictChoice = resolveProfileSyncDecision({
            local: { profile: local },
            cloud: data.current,
            baseRev: baseline?.rev,
          });
          if (conflictChoice.action === 'none') {
            baseline = data.current;
            return { action: 'synced', cloud: data.current };
          }
        }
        return { action: 'conflict', local, cloud: data?.current ?? null };
      }
      const { avatarV2: minimalAvatarV2, ...rest } = data;
      const returnedAvatarV2 = data.profile !== undefined ? data.profile?.avatarV2 : minimalAvatarV2;
      const committedProfile = data.profile ?? (returnedAvatarV2 !== undefined ? { ...local, avatarV2: returnedAvatarV2 } : undefined);
      const committed = {
        ...rest,
        etag: etag ?? data.etag,
        ...(committedProfile !== undefined && { profile: committedProfile }),
      };
      const hasAvatarExt = Boolean(
        Object.keys(normalizeCharacterExtensions(local.avatarV2)).length ||
        Object.keys(normalizeCharacterExtensions(cloud?.profile?.avatarV2)).length,
      );
      if (hasAvatarExt) {
        if (returnedAvatarV2 !== undefined) {
          if (!sameCharacterExtensions(local.avatarV2, returnedAvatarV2)) {
            return { action: 'conflict', code: 'AVATAR_EXTENSIONS_NOT_PRESERVED', local, cloud: committed };
          }
          baseline = committed;
        } else {
          const current = await fetchCloudProfile({ bypassCache: true, signal: active.signal });
          if (current?.rev !== committed.rev || current?.etag !== committed.etag) {
            return { action: 'conflict', local, cloud: current };
          }
          if (!sameCharacterExtensions(local.avatarV2, current.profile?.avatarV2)) {
            return { action: 'conflict', code: 'AVATAR_EXTENSIONS_NOT_PRESERVED', local, cloud: current };
          }
          baseline = current;
        }
      } else {
        baseline = committed.profile !== undefined ? committed : { ...committed, profile: local };
      }
      return { action: 'synced', cloud: baseline };
    };
    pending = work().finally(() => { if (active === session) pending = undefined; });
    return pending;
  }

  function acceptSession(result) {
    if (!result.csrf || !result.data) throw failure('REQUEST_FAILED');
    csrf = result.csrf;
    signedIn = true;
    return result.data;
  }

  async function authenticate(path, body) {
    if (authBusy || signedIn) throw failure('AUTH_BUSY');
    authBusy = true;
    authGeneration++;
    try {
      const result = await request(path, {method:'POST', token:'1', body});
      if (path === 'oauth/complete' && result.data?.flow === 'email_confirmation') return result.data;
      return acceptSession(result);
    } catch (error) {
      // If a write reached the server but its response was lost, recover its
      // cookie before offering to submit another registration or password reset.
      if (error instanceof TypeError && ['email/register','email/reset-password'].includes(path)) {
        try {
          const recovered = await request('session', {token:'1', signal:AbortSignal.timeout(8000)});
          const account = recovered.data?.account ?? recovered.data;
          if (account?.email?.toLowerCase() === body.email.trim().toLowerCase()) return acceptSession(recovered);
        }
        catch { /* Preserve the original failure. */ }
      }
      throw error;
    } finally { authBusy = false; }
  }

  return {
    get signedIn() { return signedIn; },
    get linked() { return signedIn && Boolean(baseline); },
    get apiConfigured() { return Boolean(base); },
    async register({ username, password, inviteCode }, idempotencyKey = crypto.randomUUID()) {
      if (authBusy || signedIn) throw failure('AUTH_BUSY');
      authBusy = true;
      authGeneration++;
      try {
        return (await request('register', {
          method: 'POST', token: '1', body: { username, password, inviteCode },
          headers: { 'Idempotency-Key': idempotencyKey },
        })).data;
      } finally {
        authBusy = false;
      }
    },
    async capabilities() {
      const options = {token:'1', signal:AbortSignal.timeout(8000)};
      try {
        const {data} = await request('capabilities', {...options, endpointBase:new URL('/api/account/', base).href});
        if (data) return data;
      } catch (error) {
        if (!(error.status || error instanceof SyntaxError)) throw error;
      }
      return (await request('capabilities', options)).data;
    },
    login({identifier, username, password}) {
      return authenticate('session', {identifier:identifier ?? username, password});
    },
    async restoreSession() {
      const generation = authGeneration;
      const result = await request('session', {token:'1', signal:AbortSignal.timeout(8000)});
      if (generation !== authGeneration || signedIn || authBusy) throw failure('AUTH_BUSY');
      return acceptSession(result);
    },
    emailLogin(body) { return authenticate('email/session', body); },
    emailRegister(body) { return authenticate('email/register', body); },
    resetPassword(body) { return authenticate('email/reset-password', body); },
    completeOAuth(body) { return authenticate('oauth/complete', body); },
    async sendCode(body) { return (await request('email/code', {method:'POST', token:'1', body})).data; },
    async sendBindingCode(body) { requireSession(); return (await request('me/email/code', {method:'POST', body})).data; },
    async bindEmail(body) { requireSession(); return (await request('me/email', {method:'POST', body})).data; },
    async pendingOAuth() { return (await request('oauth/pending', {token:'1'})).data; },
    async sendPendingCode(body = {}) { return (await request('oauth/pending/email/code', {method:'POST', token:'1', body})).data; },
    async cancelOAuth() { await request('oauth/pending', {method:'DELETE', token:'1', body:{}}); },
    async startOAuth(provider) {
      const endpoints = {google:'https://accounts.google.com/o/oauth2/v2/auth', github:'https://github.com/login/oauth/authorize'};
      if (!Object.hasOwn(endpoints, provider)) throw failure('REQUEST_FAILED');
      const {data} = await request('oauth/' + provider + '/start', {method:'POST', token:'1', body:{}});
      const url = new URL(data.authorizationUrl);
      if (url.origin + url.pathname !== endpoints[provider] || url.username || url.password) throw failure('REQUEST_FAILED');
      return url.href;
    },
    async logout() {
      if (authBusy) throw failure('AUTH_BUSY');
      const token = csrf;
      reset();
      if (!token) return;
      authBusy = true;
      try { await request('session', { method: 'DELETE', token }); }
      finally { authBusy = false; }
    },
    fetchCloudProfile,
    syncCloudProfile,
    useCloudSnapshot(snapshot) { requireSession(); baseline = snapshot; },
    async requestCityTicket(cityEndpoint, cityId, {signal} = {}) {
      requireSession();
      const accountSignal = session.signal;
      const requestSignal = signal ? AbortSignal.any([signal, accountSignal]) : accountSignal;
      return (await request('city-ticket', {
        method: 'POST', signal: requestSignal, body: {cityEndpoint: cityServerUrl(cityEndpoint), cityId: validateCityId(cityId)},
      })).data.ticket;
    },
    exportProfile: exportPortableProfile,
    importProfile: importPortableProfile,
  };
}

function sameOriginCityEndpoint() {
  const page = new URL(globalThis.location?.origin);
  if (!['http:', 'https:'].includes(page.protocol)) throw failure('INVALID_ENDPOINT');
  return (page.protocol === 'https:' ? 'wss://' : 'ws://') + page.host + '/city';
}

export async function prepareEntryConnection({attempt, city, officialEndpoint, requestOfficialTicket, rooms = createRoomClient()}) {
  const {intent, signal} = attempt;
  signal.throwIfAborted();
  const {target} = intent;
  if (target.type === 'local') return null;
  if (city?.id !== intent.cityId) throw failure('PACK_MISMATCH');
  let options = {city, signal, entryKind: target.type};
  if (target.type === 'invitation') {
    const address = sameOriginCityEndpoint();
    const grant = await rooms.redeem({...entryInvitation(intent), signal});
    if (grant.cityId !== city.id || grant.packVersion !== city.packVersion || grant.networkHash !== city.networkHash) {
      throw failure('PACK_MISMATCH');
    }
    options = {...options, endpoint: address, admission: grant.admission, roomId: grant.roomId, roomSpawnChoice: grant.spawnChoice};
  } else if (target.type === 'community') {
    if (!isCommunityConfirmation(target.confirmation, target.endpoint)) throw failure('CONFIRM_CITY_HOST');
    options = {...options, endpoint: target.endpoint, confirmation: target.confirmation};
  } else if (target.type === 'official') {
    if (!officialEndpoint || !requestOfficialTicket) throw failure('TICKET_REQUIRED');
    const address = cityServerUrl(officialEndpoint);
    const ticket = await requestOfficialTicket(address, city.id, {signal});
    if (!ticket) throw failure('TICKET_REQUIRED');
    options = {...options, endpoint: address, ticket};
  } else if (target.type === 'lan') {
    const address = sameOriginCityEndpoint();
    if (target.endpoint && target.endpoint !== address) throw failure('INVALID_ENDPOINT');
    options.endpoint = address;
  }
  signal.throwIfAborted();
  return {...options, confirmedHost: new URL(options.endpoint).host};
}

export function connectCity({endpoint: address, confirmedHost, confirmation, entryKind, city, ticket, roomCode, roomId,
  admission, signal, appearance, onMessage, onClose}) {
  signal?.throwIfAborted();
  if (entryKind === 'community' && (!isCommunityConfirmation(confirmation, address) || ticket || admission)) {
    throw failure('CONFIRM_CITY_HOST');
  }
  const sameOrigin = entryKind === 'lan' || entryKind === 'invitation' || admission !== undefined || roomId !== undefined;
  if (sameOrigin && (address !== sameOriginCityEndpoint() || ticket || roomCode)) throw failure('INVALID_ENDPOINT');
  if ((admission !== undefined || roomId !== undefined || entryKind === 'invitation') &&
      (!isInviteId(roomId) || typeof admission !== 'string' || !/^[\w-]{43}$/.test(admission))) {
    throw failure('INVALID_ROOM_ADMISSION');
  }
  const url = new URL(sameOrigin ? address : cityServerUrl(address));
  if (confirmedHost !== url.host) throw failure('CONFIRM_CITY_HOST');
  const socket = new WebSocket(url);
  let admitted = false, lastPosition = -Infinity, lastSent = null;
  const timer = setTimeout(() => {
    onMessage({v: 2, type: 'error', code: 'CONNECT_TIMEOUT'});
    close();
  }, 8000);
  socket.onopen = () => {
    lastSent = null;
    socket.send(JSON.stringify({
      v: 2, type: 'hello', cityId: city.id, packVersion: city.packVersion, networkHash: city.networkHash,
      ...(ticket && { ticket }), ...(roomCode && { roomCode }), ...(admission && {admission}), ...(appearance && { appearance }),
    }));
  };
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string' || data.length > 8192) return;
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (message?.v !== 2) return;
    if (message.type === 'welcome' && message.cityId === city.id && message.networkHash === city.networkHash &&
        message.packVersion === city.packVersion) {
      if (message.roomCode !== roomCode || message.roomId !== roomId) {
        onMessage({v: 2, type: 'error', code: 'ROOM_UNSUPPORTED'});
        socket.close();
        return;
      }
      admitted = true;
      lastSent = null;
      lastPosition = -Infinity;
      clearTimeout(timer);
    }
    if (admitted || message.type === 'error') onMessage(message);
  };
  function close() {
    clearTimeout(timer);
    signal?.removeEventListener('abort', close);
    lastSent = null;
    socket.close(1000);
  }
  signal?.addEventListener('abort', close, {once: true});
  socket.onclose = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', close);
    admitted = false;
    lastSent = null;
    lastPosition = -Infinity;
    onClose();
  };
  return {
    close,
    resync() {
      if (admitted && socket.readyState === 1) socket.send(JSON.stringify({ v: 2, type: 'aoi_resync' }));
    },
    position(at, { x, y, z, ride }) {
      if (!admitted || socket.readyState !== 1 || socket.bufferedAmount > 4096 ||
          at - lastPosition < CITY_POSITION_INTERVAL_MS) return;
      const vehicleId = ride?.kind ?? null;
      const unchanged = lastSent !== null &&
        lastSent.x === x && lastSent.y === y && lastSent.z === z && lastSent.vehicleId === vehicleId;
      if (unchanged && at - lastPosition < CITY_POSITION_KEEPALIVE_MS) return;
      socket.send(JSON.stringify({ v: 2, type: 'position', x, y, z, vehicleId }));
      lastPosition = at;
      if (lastSent === null) lastSent = { x, y, z, vehicleId };
      else {
        lastSent.x = x;
        lastSent.y = y;
        lastSent.z = z;
        lastSent.vehicleId = vehicleId;
      }
    },
  };
}
