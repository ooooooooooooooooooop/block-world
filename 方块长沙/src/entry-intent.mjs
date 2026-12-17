import {isInviteId, isRoomPasscode} from './room-invitation.mjs';

const keys = ['room', 'server', 'offline'];
const targetTypes = new Set(['local', 'official', 'invitation', 'community', 'lan']);
const communityLabel = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const localSuffix = /(?:^|\.)(?:localhost|local|internal|lan|home|corp|onion|test|invalid|example|alt)$/;
const confirmations = new WeakSet();
const invitations = new WeakMap();

function failure(code) {
  return Object.assign(new TypeError(code), {code});
}

export function parseCommunityEndpoint(value) {
  if (typeof value !== 'string' || /[\s\u0000-\u001f\u007f%\\@?#]/u.test(value) ||
      !/^wss:\/\/[^/]+\/city$/i.test(value)) throw failure('INVALID_COMMUNITY_ENDPOINT');
  const url = new URL(value);
  const domain = url.hostname;
  const labels = domain.split('.');
  if (url.port || url.pathname !== '/city' || domain.length > 253 || labels.length < 2 ||
      !labels.every(label => communityLabel.test(label)) || !/[a-z]/.test(labels.at(-1)) ||
      localSuffix.test(domain) || domain.endsWith('.home.arpa')) throw failure('INVALID_COMMUNITY_ENDPOINT');
  return Object.freeze({endpoint: url.href, host: url.host});
}

export function confirmCommunityEndpoint(value, event) {
  if (!event?.isTrusted || !['click', 'submit'].includes(event.type)) throw failure('CONFIRM_CITY_HOST');
  const confirmation = parseCommunityEndpoint(value);
  confirmations.add(confirmation);
  return confirmation;
}

export function isCommunityConfirmation(confirmation, address) {
  return confirmations.has(confirmation) && confirmation.endpoint === address;
}

export const revokeCommunityConfirmation = confirmation => confirmations.delete(confirmation);

export function createEntryIntent({cityId = 'changsha', target = {type: 'local'}, spawnChoice = null, ambienceDraft = null} = {}) {
  if (typeof cityId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(cityId) || !targetTypes.has(target?.type)) {
    throw failure('INVALID_ENTRY_INTENT');
  }
  const {type, endpoint, confirmation, inviteId, passcode} = target;
  if (type === 'invitation' && ((inviteId === undefined) === (passcode === undefined) ||
      (inviteId !== undefined ? !isInviteId(inviteId) : !isRoomPasscode(passcode)))) throw failure('INVALID_ROOM_INVITATION');
  const targetValue = type === 'community' ? {...parseCommunityEndpoint(endpoint), type} :
    {type, ...(type === 'lan' && {endpoint})};
  if (type === 'community' && isCommunityConfirmation(confirmation, targetValue.endpoint)) {
    targetValue.confirmation = confirmation;
  }
  const intent = Object.freeze({cityId, target: Object.freeze(targetValue), spawnChoice, ambienceDraft});
  if (type === 'invitation') invitations.set(intent, Object.freeze(inviteId === undefined ? {passcode} : {inviteId}));
  return intent;
}

export const entryInvitation = intent => invitations.get(intent);

export function parseEntryIntent(url, {cityId, session, replaceUrl} = {}) {
  const parsed = new URL(url);
  const {searchParams} = parsed;
  const explicit = keys.some(key => searchParams.has(key));
  const invalid = keys.some(key => searchParams.getAll(key).length > 1) ||
    (searchParams.has('room') && searchParams.has('server')) ||
    (searchParams.has('offline') && searchParams.get('offline') !== '1');
  const room = searchParams.get('room'), server = searchParams.get('server'), offline = searchParams.has('offline');
  if (explicit) {
    session?.clear();
    for (const key of keys) searchParams.delete(key);
    replaceUrl?.(parsed.pathname + parsed.search + parsed.hash);
  }
  if (invalid) throw failure('INVALID_ENTRY_LINK');
  if (offline) return createEntryIntent({cityId});
  if (server !== null) return createEntryIntent({cityId, target: {type: 'community', endpoint: server}});
  const inviteId = room ?? session?.restore();
  if (inviteId != null) {
    const intent = createEntryIntent({cityId, target: {type: 'invitation', inviteId}});
    if (room !== null) session?.remember(inviteId);
    return intent;
  }
  return createEntryIntent({cityId});
}

export function createEntryAttempts() {
  let attemptId = 0;
  let controller;
  return {
    cancel() {
      controller?.abort();
      controller = undefined;
    },
    start(intent) {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      const {signal} = current;
      return Object.freeze({attemptId: ++attemptId, intent, signal, active: () => !signal.aborted});
    },
  };
}
