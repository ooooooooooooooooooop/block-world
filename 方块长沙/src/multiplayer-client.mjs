import {GIFT_INVITE_MS, MAX_PAYLOAD_BYTES, MAX_ROOM_PEERS, PROTOCOL_VERSION as v,
  RIDE_CAPABILITY, RIDE_CHALLENGE_ACTIONS, RIDE_HORN_COOLDOWN_MS, RIDE_SNAPSHOT_TTL_MS,
  COOP_ACTIONS, COOP_CAPABILITY, PARTY_ACTIONS, PARTY_CAPABILITY, SOCIAL_CAPABILITY,
  peerIdOK, readCoopEvent, readPartyEvent, staticRideDisplay,
  validateClientMessage} from './room-protocol.mjs';
import {readRideChallengeEvent} from './ride-challenge.mjs';

export const STATE_INTERVAL_MS = 80;
export const STATE_KEEPALIVE_MS = 15_000;
export const HELD_ITEMS = Object.freeze(['tofu-cup', 'noodle-bowl', 'fish-trophy']);
export const POSE_DURATION_MS = 12_000;
const encoder = new TextEncoder();
const socialActions = ['sit', 'stand', 'drink_invite', 'drink_reply', 'toy', 'wear'];

function payloadExceedsLimit(data) {
  return data.length > MAX_PAYLOAD_BYTES ||
    (data.length * 3 > MAX_PAYLOAD_BYTES && encoder.encode(data).length > MAX_PAYLOAD_BYTES);
}

function valueEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!valueEqual(a[i], b[i])) return false;
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.hasOwn(b, k) || !valueEqual(a[k], b[k])) return false;
  }
  return true;
}

function stateContentEqual(a, b) {
  if (!a || !b) return false;
  if (!Object.is(a.x, b.x) || !Object.is(a.y, b.y) || !Object.is(a.z, b.z) ||
      !Object.is(a.yaw, b.yaw) || a.mode !== b.mode || a.heldItem !== b.heldItem) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (k === 'seq' || k === 'x' || k === 'y' || k === 'z' || k === 'yaw' || k === 'mode' || k === 'heldItem') continue;
    if (!Object.hasOwn(b, k) || !valueEqual(a[k], b[k])) return false;
  }
  return true;
}

export function roomServerUrl(value) {
  try {
    const url = new URL(value.trim());
    if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password || url.hash) return null;
    if (globalThis.location?.protocol === 'https:' && url.protocol !== 'wss:') return null;
    return url.href;
  } catch { return null; }
}

export function createMultiplayerClient({
  WebSocketType = globalThis.WebSocket, now = () => performance.now(),
  onStatus = () => {}, onPeer = () => {}, onDrop = () => {}, onClear = () => {},
  onSocial = () => {}, onChallenge = () => {}, onCoop, onParty, lifecycle = globalThis.window,
} = {}) {
  let socket, timer, status = 'idle', seq = 0, lastSent = -Infinity, lastSampled = -Infinity, self, sendsFishing = false;
  let lastSentState = null, suppressedSinceLastSent = false;
  let social = false, inviteSeq = 0, outgoing;
  let ride = false, sendsRide = false, lastChallengeSeq = -1, hornSeq = 0, lastHorn = -Infinity;
  const members = new Map();
  const seats = new Map();
  const incoming = new Map();
  const carpools = new Map();
  let coop = false, noodleState = null;
  let party = false, partyState = null;
  const goOffline = () => leave('disconnected');
  const unload = () => leave();
  function setStatus(next) {
    status = next;
    onStatus(next);
  }
  function leave(next = 'idle') {
    const old = socket;
    socket = undefined;
    clearTimeout(timer);
    lifecycle?.removeEventListener('offline', goOffline);
    lifecycle?.removeEventListener('pagehide', unload);
    self = undefined;
    lastSent = -Infinity;
    lastSampled = -Infinity;
    lastSentState = null;
    suppressedSinceLastSent = false;
    sendsFishing = false;
    sendsRide = ride = false;
    lastChallengeSeq = -1;
    hornSeq = 0;
    lastHorn = -Infinity;
    social = false;
    outgoing = undefined;
    members.clear();
    seats.clear();
    incoming.clear();
    carpools.clear();
    coop = false;
    noodleState = null;
    party = false;
    partyState = null;
    onClear();
    old?.close();
    setStatus(next);
  }
  function send(message) {
    if (socket?.readyState !== 1 || socket.bufferedAmount > 4096) return false;
    const data = JSON.stringify(message);
    if (payloadExceedsLimit(data)) return false;
    socket.send(data);
    return true;
  }
  function acceptState(member, raw, at, snapshot = false) {
    const state = validateClientMessage({...raw, v, type: 'state'});
    if (!state || (member.state && state.seq <= member.state.seq)) return;
    if (!HELD_ITEMS.includes(state.heldItem)) state.heldItem = null;
    if (snapshot && state.ride) state.ride = staticRideDisplay(state.ride);
    member.state = state;
    member.stateAt = at;
    onPeer(member, 'state', at);
  }
  function addPeer(raw, at) {
    if (!peerIdOK(raw?.peerId) || raw.peerId === self || members.has(raw.peerId) || members.size >= MAX_ROOM_PEERS - 1) return;
    const join = validateClientMessage({v, type: 'join', roomCode: 'ROOM', name: raw.name, avatar: raw.avatar});
    if (!join) return;
    const member = {peerId: raw.peerId, name: join.name, avatar: join.avatar, state: null};
    if (coop && raw.coop === COOP_CAPABILITY) member.coop = COOP_CAPABILITY;
    if (party && raw.party === PARTY_CAPABILITY) member.party = PARTY_CAPABILITY;
    if (social && raw.social === SOCIAL_CAPABILITY) {
      member.social = SOCIAL_CAPABILITY;
      member.lastInviteSeq = -1;
    }
    if (ride && raw.ride === RIDE_CAPABILITY) {
      member.ride = RIDE_CAPABILITY;
      member.lastHornSeq = -1;
    }
    members.set(member.peerId, member);
    if (raw.state) acceptState(member, raw.state, at, true);
  }
  function supportsSocial(peerId) {
    return social && (peerId === undefined || members.get(peerId)?.social === SOCIAL_CAPABILITY);
  }
  function receiveSocial(raw, member, at) {
    const {peerId} = raw;
    if (raw.type === 'drink_invite' || raw.type === 'drink_result') {
      const invitation = validateClientMessage({...raw, v, type: 'drink_invite',
        targetId: raw.type === 'drink_invite' ? self : raw.targetId});
      if (!invitation) return;
      const {targetId, inviteSeq, drinkId} = invitation;
      if (raw.type === 'drink_invite') {
        if (!member || inviteSeq <= member.lastInviteSeq) return;
        member.lastInviteSeq = inviteSeq;
        incoming.set(peerId, {inviteSeq, drinkId, expires: at + GIFT_INVITE_MS});
        return onSocial({type: raw.type, peerId, drinkId, inviteSeq, expires: at + GIFT_INVITE_MS});
      }
      if (typeof raw.accepted !== 'boolean') return;
      const pending = peerId === self && outgoing?.targetId === targetId ? outgoing :
        targetId === self ? incoming.get(peerId) : null;
      if (pending?.inviteSeq !== inviteSeq || pending.drinkId !== drinkId) return;
      if (peerId === self) outgoing = undefined;
      else incoming.delete(peerId);
      const result = {type: raw.type, peerId, targetId, inviteSeq, drinkId, accepted: raw.accepted};
      if (raw.accepted && peerId === self) onPeer(members.get(targetId), 'drink', at, {drinkId});
      return onSocial(result);
    }
    const type = raw.type.slice(5);
    if (!['sit', 'stand', 'toy', 'wear'].includes(type)) return;
    const action = validateClientMessage({...raw, v, type});
    if (!action) return;
    if (type === 'sit' || type === 'stand') {
      if (type === 'sit') seats.set(peerId, action.seatId);
      else if (seats.get(peerId) === action.seatId) seats.delete(peerId);
      else return;
      if (member) {
        member.seatId = seats.get(peerId) ?? null;
        onPeer(member, 'seat', at, {seatId: member.seatId});
      }
      return onSocial({type, peerId, seatId: action.seatId});
    }
    if (member) onPeer(member, type, at, action);
  }
  function join({server, roomCode, name, avatar}) {
    if (socket) return false;
    const url = roomServerUrl(server);
    const request = validateClientMessage({v, type: 'join', roomCode, name, avatar, social: SOCIAL_CAPABILITY,
      ride: RIDE_CAPABILITY, ...(onCoop && {coop: COOP_CAPABILITY}), ...(onParty && {party: PARTY_CAPABILITY})});
    if (!url || !request) { setStatus('invalid'); return false; }
    let current;
    try { current = new WebSocketType(url); }
    catch { setStatus('failed'); return false; }
    socket = current;
    seq = inviteSeq = 0;
    lastSent = -Infinity;
    lastSampled = -Infinity;
    lastSentState = null;
    suppressedSinceLastSent = false;
    lifecycle?.addEventListener('offline', goOffline);
    lifecycle?.addEventListener('pagehide', unload);
    setStatus('connecting');
    timer = setTimeout(() => leave('failed'), 10_000);
    current.addEventListener('open', () => { if (socket === current) send(request); });
    current.addEventListener('close', () => {
      if (socket === current) leave(status === 'joined' ? 'disconnected' : 'failed');
    });
    current.addEventListener('error', () => { if (socket === current) leave('failed'); });
    current.addEventListener('message', ({data}) => {
      if (socket !== current || typeof data !== 'string' || payloadExceedsLimit(data)) return;
      let raw;
      try { raw = JSON.parse(data); } catch { return; }
      if (raw?.v !== v) return;
      const at = now();
      if (status === 'connecting') {
        if (raw.type === 'error') return leave(raw.code === 'room_full' ? 'full' : 'failed');
        if (raw.type !== 'welcome' || !peerIdOK(raw.peerId) || raw.roomCode !== request.roomCode || !Array.isArray(raw.peers)) return;
        self = raw.peerId;
        social = raw.social === SOCIAL_CAPABILITY;
        ride = raw.ride === RIDE_CAPABILITY;
        coop = Boolean(onCoop) && raw.coop === COOP_CAPABILITY;
        party = Boolean(onParty) && raw.party === PARTY_CAPABILITY;
        clearTimeout(timer);
        for (const peer of raw.peers.slice(0, MAX_ROOM_PEERS - 1)) addPeer(peer, at);
        setStatus('joined');
        return;
      }
      if (raw.type === 'peer_join') return addPeer(raw, at);
      if (coop && ['noodle_state', 'carpool_state', 'coop_error'].includes(raw.type)) {
        const event = readCoopEvent(raw);
        if (!event) return;
        if (event.type === 'noodle_state') noodleState = event;
        if (event.type === 'carpool_state') {
          if (event.driverId) carpools.set(event.peerId, event);
          else carpools.delete(event.peerId);
        }
        return onCoop({...event, selfId: self});
      }
      if (party && ['party_state', 'party_error'].includes(raw.type)) {
        const event = readPartyEvent(raw);
        if (!event) return;
        if (event.type === 'party_state') partyState = event;
        return onParty({...event, selfId: self});
      }
      if (ride && raw.type === 'ride_challenge') {
        const challenge = readRideChallengeEvent(raw);
        if (challenge && challenge.seq > lastChallengeSeq) {
          lastChallengeSeq = challenge.seq;
          onChallenge({...challenge, receivedAt: at, selfId: self});
        }
        return;
      }
      if (ride && raw.type === 'error' && raw.code === 'ride_challenge_unavailable') {
        return onChallenge({status: 'unavailable'});
      }
      const member = members.get(raw.peerId);
      if (social && (raw.peerId === self || member?.social)) receiveSocial(raw, member, at);
      if (social && raw.type === 'error' && ['seat_occupied','social_unsupported','drink_pending'].includes(raw.code)) {
        return onSocial({type: 'error', code: raw.code});
      }
      if (!member) return;
      if (raw.type === 'peer_leave') {
        members.delete(raw.peerId);
        seats.delete(raw.peerId);
        incoming.delete(raw.peerId);
        if (outgoing?.targetId === raw.peerId) outgoing = undefined;
        onDrop(raw.peerId);
      } else if (raw.type === 'peer_state') {
        acceptState(member, raw, at);
      } else if (raw.type === 'peer_ride_horn' && member.ride && member.state?.mode === 'bike' &&
          at - member.stateAt < RIDE_SNAPSHOT_TTL_MS) {
        const action = validateClientMessage({...raw, v, type: 'ride_horn'});
        if (action && action.seq > member.lastHornSeq) {
          member.lastHornSeq = action.seq;
          onPeer(member, 'ride_horn', at, action);
        }
      } else if (raw.type === 'peer_bubble' || raw.type === 'peer_pose') {
        const type = raw.type.slice(5);
        const action = validateClientMessage({...raw, v, type});
        if (action) onPeer(member, type, at, action);
      }
    });
    return true;
  }
  function update(readState, at = now()) {
    if (status !== 'joined' || at - lastSampled < STATE_INTERVAL_MS) return;
    const sample = readState();
    const state = validateClientMessage({
      ...sample, v, type: 'state', seq,
      ...(sendsFishing && sample?.fishing === undefined && {fishing: null}),
      ...(sendsRide && sample?.ride === undefined && {ride: null}),
    });
    if (!state) return;
    lastSampled = at;
    const requiresFreshSnapshot = state.mode === 'bike' || state.mode === 'fish' || Boolean(state.ride || state.fishing);
    if (!requiresFreshSnapshot && lastSentState && stateContentEqual(state, lastSentState) &&
        at - lastSent < STATE_KEEPALIVE_MS) {
      suppressedSinceLastSent = true;
      return;
    }
    if (send(state)) {
      sendsFishing ||= Object.hasOwn(state, 'fishing');
      sendsRide ||= Object.hasOwn(state, 'ride');
      lastSentState = state;
      suppressedSinceLastSent = false;
      seq++;
      lastSent = at;
    }
  }
  function act(type, fields) {
    if (status !== 'joined' || type === 'state' || type === 'join') return false;
    const message = validateClientMessage({...fields, v, type, ...(type === 'drink_invite' && {inviteSeq}),
      ...(type === 'ride_horn' && {seq: hornSeq})});
    if (!message) return false;
    if (COOP_ACTIONS.includes(type) && !coop) return false;
    if (PARTY_ACTIONS.includes(type) && !party) return false;
    if (RIDE_CHALLENGE_ACTIONS.includes(type) &&
        (!ride || (type === 'ride_invite' && !supportsRide(message.targetId)))) return false;
    if (type === 'ride_horn') {
      const at = now();
      if (!ride || at - lastHorn < RIDE_HORN_COOLDOWN_MS || !send(message)) return false;
      hornSeq++;
      lastHorn = at;
      return true;
    }
    if (socialActions.includes(type) && !supportsSocial(message.targetId)) return false;
    if (type === 'drink_invite') {
      const at = now();
      if (outgoing?.expires > at || !send(message)) return false;
      outgoing = {targetId: message.targetId, drinkId: message.drinkId, inviteSeq, expires: at + GIFT_INVITE_MS};
      inviteSeq++;
      return true;
    }
    if (type === 'drink_reply') {
      const pending = incoming.get(message.targetId);
      if (pending?.inviteSeq !== message.inviteSeq || pending.replied || pending.expires <= now() || !send(message)) return false;
      pending.replied = true;
      return true;
    }
    if (type === 'carpool_board' && lastSentState && (suppressedSinceLastSent || now() - lastSent >= 500)) {
      if (send({...lastSentState, seq})) {
        seq++;
        lastSent = now();
        suppressedSinceLastSent = false;
      }
    }
    return send(message);
  }
  function supportsRide(peerId) {
    return ride && (peerId === undefined || members.get(peerId)?.ride === RIDE_CAPABILITY);
  }
  return {join, leave: () => leave(), update, act, supportsSocial, supportsRide,
    supportsCoop: () => coop,
    supportsParty: () => party,
    getPartyState: () => partyState,
    getNoodleState: () => noodleState,
    getCarpool: (peerId = self) => carpools.get(peerId) ?? null,
    hasLocalPassengers: () => [...carpools.values()].some(seat => seat.driverId === self),
    get selfId() { return self; },
    getSeat: (peerId = self) => seats.get(peerId) ?? null,
    isSeatOccupied: seatId => [...seats].some(([id, seat]) => id !== self && seat === seatId),
    releaseSeat: (seatId = seats.get(self)) => act('stand', {seatId}),
    get status() { return status; }};
}
