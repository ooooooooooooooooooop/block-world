import {normalizeCharacterExtensions, sameCharacterExtensions} from './character-freedom.mjs';
import { validateCityId } from './city-context.mjs';
import { exportPortableProfile, importPortableProfile, normalizePortableProfile, resolveProfileSyncDecision } from './profile-portable.mjs';

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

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

export function probeCityServer(address) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(cityServerUrl(address));
    let opened = false;
    const finish = cities => {
      clearTimeout(timer);
      socket.onclose = null;
      if (opened) resolve(cities);
      else reject(failure('CITY_UNREACHABLE'));
      socket.close();
    };
    const timer = setTimeout(() => finish(null), 5000);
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

  function reset() {
    session.abort();
    session = new AbortController();
    csrf = baseline = pending = undefined;
    signedIn = false;
  }

  async function request(path, { method = 'GET', body, headers, token = csrf, endpointBase = base + '/v1/', signal = session.signal } = {}) {
    if (!base) throw failure('API_UNCONFIGURED');
    const response = await fetcher(endpointBase + path, {
      method, signal, credentials: 'include', cache: 'no-store', redirect: 'error',
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(method !== 'GET' && { 'X-CSRF-Token': token }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.status === 204 ? null : await response.json().catch(error => {
      if (response.ok) throw error;
      return null;
    });
    signal?.throwIfAborted();
    if (!response.ok && !(response.status === 412 && method === 'PUT' && path === 'me/profile')) {
      if (response.status === 401 && token && token !== '1' && signal === session.signal) reset();
      throw Object.assign(failure(data?.code ?? 'REQUEST_FAILED'), { status: response.status,
        retryAfterSeconds: Number(response.headers.get('Retry-After') || data?.retryAfterSeconds) });
    }
    const responseCsrf = response.headers.get('X-CSRF-Token');
    if (method === 'GET' && token && token !== '1' && responseCsrf !== token) {
      reset();
      throw failure('UNAUTHENTICATED');
    }
    return { data, etag: response.headers.get('ETag'), csrf: responseCsrf };
  }

  function requireSession() {
    if (!signedIn) throw failure('UNAUTHENTICATED');
  }

  async function fetchCloudProfile() {
    requireSession();
    const { data, etag } = await request('me/profile');
    return data.profile ? { ...data, etag: etag ?? data.etag } : null;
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
      const cloud = replace === undefined ? await fetchCloudProfile() : replace;
      const choice = resolveProfileSyncDecision({ local: { profile: local }, cloud, baseRev: baseline?.rev });
      if (choice.action === 'none') {
        baseline = cloud;
        return { action: 'synced', cloud };
      }
      if (replace === undefined && choice.action === 'conflict') {
        return { action: 'conflict', local, cloud };
      }
      if (snapshotOnly && !baseline) return { action: 'unlinked' };
      if (cloud && !cloud.etag) throw failure('INVALID_CLOUD_VERSION');
      const { data, etag } = await request('me/profile', {
        method: 'PUT', body: local, headers: cloud ? { 'If-Match': cloud.etag } : { 'If-None-Match': '*' },
        signal: active.signal,
      });
      if (data.status === 412) return { action: 'conflict', local, cloud: data.current };
      const committed={...data,etag:etag??data.etag};
      if(Object.keys(normalizeCharacterExtensions(local.avatarV2)).length||
        Object.keys(normalizeCharacterExtensions(cloud?.profile?.avatarV2)).length){
        const current=await fetchCloudProfile();
        if(current?.rev!==committed.rev||current?.etag!==committed.etag){
          return {action:'conflict',local,cloud:current};
        }
        if(!sameCharacterExtensions(local.avatarV2,current.profile?.avatarV2)){
          return {action:'conflict',code:'AVATAR_EXTENSIONS_NOT_PRESERVED',local,cloud:current};
        }
        baseline=current;
      }else baseline=committed;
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
      return (await request('register', {
        method: 'POST', token: '1', body: { username, password, inviteCode },
        headers: { 'Idempotency-Key': idempotencyKey },
      })).data;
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
    async requestCityTicket(cityEndpoint, cityId) {
      requireSession();
      return (await request('city-ticket', {
        method: 'POST', body: { cityEndpoint: cityServerUrl(cityEndpoint), cityId: validateCityId(cityId) },
      })).data.ticket;
    },
    exportProfile: exportPortableProfile,
    importProfile: importPortableProfile,
  };
}

// Validate again at the dialing boundary. The UI must pass the normalized
// hostname and port it displayed after the player's explicit confirmation.
export function connectCity({ endpoint: address, confirmedHost, city, ticket, roomCode, appearance, onMessage, onClose }) {
  const url = new URL(cityServerUrl(address));
  if (confirmedHost !== url.host) throw failure('CONFIRM_CITY_HOST');
  const socket = new WebSocket(url);
  let admitted = false, lastPosition = -Infinity;
  const timer = setTimeout(() => socket.close(), 8000);
  socket.onopen = () => socket.send(JSON.stringify({
    v: 2, type: 'hello', cityId: city.id, packVersion: city.packVersion, networkHash: city.networkHash,
    ...(ticket && { ticket }), ...(roomCode && { roomCode }), ...(appearance && { appearance }),
  }));
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string' || data.length > 8192) return;
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (message?.v !== 2) return;
    if (message.type === 'welcome' && message.cityId === city.id && message.networkHash === city.networkHash &&
        message.packVersion === city.packVersion) {
      if (message.roomCode !== roomCode) {
        onMessage({v: 2, type: 'error', code: 'ROOM_UNSUPPORTED'});
        socket.close();
        return;
      }
      admitted = true;
      clearTimeout(timer);
    }
    if (admitted || message.type === 'error') onMessage(message);
  };
  socket.onclose = () => { clearTimeout(timer); onClose(); };
  return {
    close: () => { clearTimeout(timer); socket.close(); },
    resync() {
      if (admitted && socket.readyState === 1) socket.send(JSON.stringify({ v: 2, type: 'aoi_resync' }));
    },
    position(at, { x, y, z, ride }) {
      if (!admitted || socket.readyState !== 1 || socket.bufferedAmount > 4096 || at - lastPosition < 115) return;
      lastPosition = at;
      socket.send(JSON.stringify({ v: 2, type: 'position', x, y, z, vehicleId: ride?.kind ?? null }));
    },
  };
}
