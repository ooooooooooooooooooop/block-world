export const ROOM_PASSCODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const DEFAULT_ROOM_INVITATION_ORIGIN = 'https://play.wurank.top';
const passcodePattern = new RegExp('^[' + ROOM_PASSCODE_ALPHABET + ']{6}$');
const storageKey = 'city.room-invitation.v1';
const ttl = 10 * 60_000;
let defaultRoomInvitationOrigin = DEFAULT_ROOM_INVITATION_ORIGIN;

export const isInviteId = value => typeof value === 'string' && /^[\w-]{21}[AQgw]$/.test(value);
export const isRoomPasscode = value => typeof value === 'string' && passcodePattern.test(value);

function normalizeHttpOrigin(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin !== 'null') {
      return parsed.origin;
    }
  } catch { /* Invalid URL */ }
  return null;
}

export function configureRoomInvitationOrigin(origin) {
  if (origin == null || origin === '') {
    defaultRoomInvitationOrigin = DEFAULT_ROOM_INVITATION_ORIGIN;
    return defaultRoomInvitationOrigin;
  }
  const normalized = normalizeHttpOrigin(origin);
  if (!normalized) throw new TypeError('INVALID_ROOM_INVITATION_ORIGIN');
  defaultRoomInvitationOrigin = normalized;
  return defaultRoomInvitationOrigin;
}

export function resolveRoomInvitationOrigin(options) {
  const explicit = typeof options === 'string'
    ? options
    : options?.baseOrigin ?? options?.origin;
  if (explicit !== undefined && explicit !== null && explicit !== '') {
    const normalized = normalizeHttpOrigin(explicit);
    if (!normalized) throw new TypeError('INVALID_ROOM_INVITATION_ORIGIN');
    return normalized;
  }
  const runtimeOrigin = normalizeHttpOrigin(globalThis.location?.origin);
  if (runtimeOrigin) return runtimeOrigin;
  const fallback = options && typeof options === 'object' ? options.defaultOrigin : undefined;
  if (fallback !== undefined && fallback !== null && fallback !== '') {
    const normalizedFallback = normalizeHttpOrigin(fallback);
    if (!normalizedFallback) throw new TypeError('INVALID_ROOM_INVITATION_ORIGIN');
    return normalizedFallback;
  }
  return defaultRoomInvitationOrigin;
}

export function roomInvitationLink(inviteId, options) {
  if (!isInviteId(inviteId)) throw new TypeError('INVALID_ROOM_INVITATION');
  const url = new URL('/', resolveRoomInvitationOrigin(options));
  url.searchParams.set('room', inviteId);
  return url.href;
}

export function createInvitationSession({storage, origin, now = Date.now} = {}) {
  const read = () => {
    try {
      const entry = JSON.parse(storage?.getItem(storageKey) ?? 'null');
      if (entry?.origin === origin && typeof origin === 'string' && isInviteId(entry.inviteId) &&
          Number.isFinite(entry.expiresAt) && entry.expiresAt > now() && entry.expiresAt <= now() + ttl &&
          (entry.state === null || typeof entry.state === 'string')) return entry;
    } catch { /* Storage can be unavailable. */ }
    clear();
    return null;
  };
  function clear() {
    try { storage?.removeItem(storageKey); } catch { /* Storage can be unavailable. */ }
  }
  function write(entry) {
    try { storage?.setItem(storageKey, JSON.stringify(entry)); } catch { /* Storage can be unavailable. */ }
  }
  return {
    remember(inviteId) {
      if (!isInviteId(inviteId)) throw new TypeError('INVALID_ROOM_INVITATION');
      write({origin, inviteId, state: null, expiresAt: now() + ttl});
    },
    restore() {
      const entry = read();
      return entry?.state === null ? entry.inviteId : null;
    },
    beginReturn() {
      const entry = read();
      if (!entry) return null;
      const state = crypto.randomUUID();
      write({...entry, state});
      return state;
    },
    finishReturn(state) {
      const entry = read();
      clear();
      if (typeof state !== 'string' || entry?.state !== state) return null;
      write({...entry, state: null});
      return entry.inviteId;
    },
    clear,
  };
}

export function createRoomClient({fetcher = globalThis.fetch} = {}) {
  async function request(path, {method, body, ownerToken, signal} = {}) {
    const response = await fetcher(path, {method, credentials: 'same-origin', mode: 'same-origin',
      cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal,
      headers: {...(body && {'Content-Type': 'application/json'}), ...(ownerToken && {Authorization: 'Bearer ' + ownerToken})},
      ...(body && {body: JSON.stringify(body)})});
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const code = data?.code ?? 'ROOM_UNAVAILABLE';
      throw Object.assign(new Error(code), {code});
    }
    return data;
  }
  function pathFor(roomId) {
    if (!isInviteId(roomId)) throw new TypeError('INVALID_ROOM_ID');
    return '/api/rooms/' + roomId;
  }
  return {
    create({city, spawnChoice, requestId = crypto.randomUUID(), signal}) {
      return request('/api/rooms', {method: 'POST', signal,
        body: {requestId, cityId: city.id, packVersion: city.packVersion, networkHash: city.networkHash, spawnChoice}});
    },
    redeem({inviteId, passcode, requestId = crypto.randomUUID(), signal}) {
      return request('/api/rooms/redeem', {method: 'POST', signal, body: {requestId, inviteId, passcode}});
    },
    status: ({roomId, ownerToken, signal}) => request(pathFor(roomId), {ownerToken, signal}),
    rotate: ({roomId, ownerToken, kind, signal}) =>
      request(pathFor(roomId) + '/rotate', {method: 'POST', ownerToken, signal, body: {kind}}),
    close: ({roomId, ownerToken, signal}) => request(pathFor(roomId), {method: 'DELETE', ownerToken, signal}),
  };
}
