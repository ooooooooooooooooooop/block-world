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
  let authBusy = false;

  function reset() {
    session.abort();
    session = new AbortController();
    csrf = baseline = pending = undefined;
    signedIn = false;
  }

  async function request(path, { method = 'GET', body, headers, token = csrf, signal = session.signal } = {}) {
    if (!base) throw failure('API_UNCONFIGURED');
    const response = await fetcher(base + '/v1/' + path, {
      method, signal, credentials: 'include', cache: 'no-store', redirect: 'error',
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(method !== 'GET' && { 'X-CSRF-Token': token }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.status === 204 ? null : await response.json();
    signal?.throwIfAborted();
    if (!response.ok && response.status !== 412) {
      if (response.status === 401 && token !== '1' && signal === session.signal) reset();
      throw failure(data?.code ?? 'REQUEST_FAILED');
    }
    const responseCsrf = response.headers.get('X-CSRF-Token');
    if (method === 'GET' && token && responseCsrf !== token) {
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
    async login({ username, password }) {
      if (authBusy || signedIn) throw failure('AUTH_BUSY');
      authBusy = true;
      try {
        const result = await request('session', { method: 'POST', token: '1', body: { username, password } });
        if (!result.csrf) throw failure('REQUEST_FAILED');
        csrf = result.csrf;
        signedIn = true;
        return result.data;
      } finally { authBusy = false; }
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
