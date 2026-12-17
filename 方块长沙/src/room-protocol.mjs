import {PRODUCTS} from './economy-catalog.mjs';
import {FISHING_CATCH_POOL, FISHING_CATCH_POOL_V2} from './fishing-catalog.mjs';
import {sanitizeRideDisplay, VEHICLE_KINDS, VEHICLE_PART_SLOTS} from './scooter-contract.mjs';
import {NOODLE_EXTRAS, NOODLE_HEAT, NOODLE_MAINS, NOODLE_SIDES, NOODLE_STATIONS,
  NOODLE_STYLES, noodleEventIdOK, readNoodleReceipt} from './noodle-shop.mjs';
import {vehicleSpec} from './vehicle-contract.mjs';

export const PROTOCOL_VERSION = 1;
export const MAX_ROOM_PEERS = 8;
export const MAX_PAYLOAD_BYTES = 1024;
export const FISHING_SNAPSHOT_TTL_MS = 1000;
export const RIDE_SNAPSHOT_TTL_MS = 320;
export const RIDE_CAPABILITY = 'street-ride-1';
export const RIDE_HORN_COOLDOWN_MS = 500;
export const RIDE_CHALLENGE_ACTIONS = Object.freeze(['ride_invite', 'ride_reply', 'ride_cancel', 'ride_leave']);
export const COOP_CAPABILITY = 'street-coop-1';
export const NOODLE_RECEIPT_PROTOCOL_PREFIX = 'noodle-receipts.';
export const noodleReceiptProtocolOK = protocol => typeof protocol === 'string' &&
  /^noodle-receipts\.[0-9a-f]{32}$/.test(protocol);
export const NOODLE_ROOM_SHOP = 'pozi-noodles';
export const CARPOOL_BOARD_RANGE = 4;
export const COOP_ACTIONS = Object.freeze(['noodle_join', 'noodle_claim', 'noodle_step', 'noodle_leave',
  'carpool_board', 'carpool_alight']);
export const COOP_ERRORS = Object.freeze(['NOODLE_UNSUPPORTED', 'NOODLE_ACTOR_REQUIRED', 'NOODLE_SHIFT_FULL',
  'OUT_OF_SHOP_RANGE', 'NOODLE_STATION_TAKEN', 'NOODLE_WRONG_STEP', 'NOODLE_WRONG_PREPARATION',
  'NOODLE_RECEIPTS_BUSY',
  'CARPOOL_WALK_REQUIRED', 'CARPOOL_DRIVER_REQUIRED', 'CARPOOL_OUT_OF_RANGE', 'NO_PASSENGER_SEAT', 'VEHICLE_FULL']);

export const BUBBLE_PRESETS = Object.freeze([
  ['meal', '恰饭冒', 'Have you eaten?'],
  ['wuyi', '去五一广场', 'Let’s go to Wuyi Square!'],
  ['bike', '等我骑车过来', 'Wait for me to bike over!'],
  ['photo', '来合张影', 'Let’s take a photo!'],
  ['river', '湘江风好舒服', 'Love the Xiang River breeze!'],
  ['tofu', '臭豆腐真香', 'The stinky tofu smells great!'],
].map(([id, zh, en]) => Object.freeze({ id, zh, en })));
export const POSE_IDS = Object.freeze(['wave', 'peace', 'hold-bowl', 'raise-fish']);
export const SOCIAL_CAPABILITY = 'street-social-1';
export const PARTY_CAPABILITY = 'party-events-1';
export const PARTY_EVENT_KINDS = Object.freeze(['fishing_contest', 'scooter_contest']);
export const PARTY_SCOOTER_MODES = Object.freeze(['hybrid', 'time', 'trick']);
export const PARTY_STATUSES = Object.freeze(['lobby', 'active', 'settled', 'cancelled']);
export const PARTY_REASONS = Object.freeze(['timeout', 'host_cancelled', 'host_left', 'empty', 'lobby_expired']);
export const PARTY_ACTIONS = Object.freeze([
  'party_create', 'party_join', 'party_leave', 'party_start', 'party_cancel',
  'party_fish_catch', 'party_scooter_run',
]);
export const PARTY_ERRORS = Object.freeze([
  'PARTY_UNSUPPORTED', 'PARTY_ALREADY_ACTIVE', 'PARTY_NOT_FOUND', 'PARTY_NOT_JOINED',
  'PARTY_ALREADY_JOINED', 'PARTY_FULL', 'PARTY_NOT_HOST', 'PARTY_INVALID_STATE',
  'PARTY_WRONG_KIND', 'PARTY_DUPLICATE_SUBMISSION', 'PARTY_INVALID_SUBMISSION',
  'PARTY_SUBMISSION_LIMIT',
]);
export const PARTY_MAX_ANTE = 50;
export const PARTY_MIN_DURATION_MS = 10_000;
export const PARTY_MAX_DURATION_MS = 600_000;
export const PARTY_DEFAULT_DURATION_MS = 180_000;
export const PARTY_LOBBY_TTL_MS = 300_000;
export const PARTY_MIN_RUN_MS = 1_000;
export const PARTY_MAX_RUN_MS = 600_000;
export const PARTY_MAX_TRICK_SCORE = 10_000;
export const PARTY_MAX_STUNT_COUNT = 200;
export const PARTY_MAX_SUBMISSIONS = 4096;
export const GIFT_INVITE_MS = 15_000;
export const SOCIAL_EFFECT_MS = Object.freeze({toy: 2500, wear: 8000, drink: 2500});
export const peerIdOK = id => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
export const partySubmissionIdOK = id => typeof id === 'string' && /^[a-zA-Z0-9:_-]{1,48}$/.test(id);
const modes = ['walk', 'bike', 'sit', 'fish'];
const shortId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(value);
const seatIdOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}:stool:\d{1,3}$/.test(id);
const sequenceOK = value => Number.isSafeInteger(value) && value >= 0;
const stationOK = station => NOODLE_STATIONS.includes(station);
const productIs = (id, test) => typeof id === 'string' && Object.hasOwn(PRODUCTS, id) && test(PRODUCTS[id]);
const fishingPhases = ['idle', 'charging', 'casting', 'waiting', 'biting', 'fighting', 'caught', 'escaped', 'seated'];
const fishWeights = new Map(FISHING_CATCH_POOL.map(({id, weightG}) => [id, weightG]));
const partyFishWeights = new Map(FISHING_CATCH_POOL_V2.map(({id, weightG}) => [id, weightG]));

function validateRide(input) {
  if (!VEHICLE_KINDS.includes(input?.kind)) {
    const spec = vehicleSpec(input?.kind);
    return spec ? {kind: spec.id, modelId: spec.id, stunt: 'none', phase: 0, lean: 0, pitch: 0} : null;
  }
  const ride = sanitizeRideDisplay(input);
  if (!ride) return null;
  for (const slot of VEHICLE_PART_SLOTS) {
    if (!productIs(ride[slot], item => item.kind === 'vehicle-part' && item.slot === slot)) ride[slot] = null;
  }
  return ride;
}

export function readCoopEvent(raw) {
  if (raw?.v !== PROTOCOL_VERSION) return null;
  if (raw.type === 'noodle_receipt') {
    const receipt = readNoodleReceipt(raw.receipt);
    return Object.keys(raw).length === 3 && receipt?.shopId === NOODLE_ROOM_SHOP &&
      receipt.provenance === 'coop' ? {type: raw.type, receipt} : null;
  }
  if (raw.type === 'coop_error') {
    const {action, code} = raw;
    return COOP_ACTIONS.includes(action) && COOP_ERRORS.includes(code) ? {type: raw.type, action, code} : null;
  }
  if (raw.type === 'carpool_state') {
    const {peerId, driverId, vehicleId, seatIndex} = raw;
    if (!peerIdOK(peerId)) return null;
    if (driverId === null) return {type: raw.type, peerId, driverId};
    const capacity = vehicleSpec(vehicleId)?.rideFeel.passengerCapacity;
    if (!peerIdOK(driverId) || driverId === peerId || capacity === undefined ||
        !sequenceOK(seatIndex) || seatIndex >= capacity) return null;
    return {type: raw.type, peerId, driverId, vehicleId, seatIndex};
  }
  if (raw.type !== 'noodle_state') return null;
  const {participants, locks, order} = raw;
  if (!Array.isArray(participants) || participants.length > NOODLE_STATIONS.length ||
      !participants.every(peerIdOK) || new Set(participants).size !== participants.length ||
      !locks || typeof locks !== 'object' || Array.isArray(locks) ||
      !Object.entries(locks).every(([station, peerId]) => stationOK(station) && participants.includes(peerId))) return null;
  if (order !== null) {
    if (!noodleEventIdOK(order?.id) || !stationOK(order.nextStation)) return null;
    const selection = order.order;
    const idsOK = (ids, catalog) => Array.isArray(ids) && ids.length <= Object.keys(catalog).length &&
      ids.every(id => typeof id === 'string' && Object.hasOwn(catalog, id)) && new Set(ids).size === ids.length;
    if (!selection || !idsOK([selection.noodle], NOODLE_STYLES) || !idsOK([selection.main], NOODLE_MAINS) ||
        !idsOK([selection.heat], NOODLE_HEAT) || !idsOK(selection.sides, NOODLE_SIDES) ||
        !idsOK(selection.extras, NOODLE_EXTRAS)) return null;
  }
  return {type: raw.type, participants, locks, order};
}

export function readPartyEvent(raw) {
  if (!raw || raw.v !== PROTOCOL_VERSION) return null;
  if (raw.type === 'party_error') {
    const {action, code} = raw;
    return PARTY_ACTIONS.includes(action) && PARTY_ERRORS.includes(code) ? {type: raw.type, action, code} : null;
  }
  if (raw.type !== 'party_state') return null;
  const {seq, eventId, kind, status, hostId, ante, durationMs, remainingMs, winnerId, mode, routeId, reason,
    leaderboard} = raw;
  if (!sequenceOK(seq) || !peerIdOK(eventId) || !PARTY_EVENT_KINDS.includes(kind) ||
      !PARTY_STATUSES.includes(status) || (hostId !== null && !peerIdOK(hostId)) ||
      !Number.isSafeInteger(ante) || ante < 0 || ante > PARTY_MAX_ANTE ||
      !Number.isSafeInteger(durationMs) || durationMs < PARTY_MIN_DURATION_MS || durationMs > PARTY_MAX_DURATION_MS ||
      !sequenceOK(remainingMs) || (winnerId !== null && !peerIdOK(winnerId)) ||
      (mode !== undefined && (kind !== 'scooter_contest' || !PARTY_SCOOTER_MODES.includes(mode))) ||
      (routeId !== undefined && (kind !== 'scooter_contest' || !peerIdOK(routeId))) ||
      (reason !== undefined && !PARTY_REASONS.includes(reason)) ||
      !Array.isArray(leaderboard) || leaderboard.length > MAX_ROOM_PEERS) return null;
  const seenPeers = new Set();
  const entries = [];
  for (const row of leaderboard) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || !peerIdOK(row.peerId) || seenPeers.has(row.peerId)) {
      return null;
    }
    seenPeers.add(row.peerId);
    if (kind === 'fishing_contest') {
      const {peerId, bestG, totalG, catches, fishId} = row;
      if (!sequenceOK(bestG) || !sequenceOK(totalG) || !sequenceOK(catches) || totalG < bestG ||
          (fishId !== undefined && !partyFishWeights.has(fishId))) return null;
      entries.push({peerId, bestG, totalG, catches, ...(fishId !== undefined && {fishId})});
    } else {
      const {peerId, bestMs, trick, score, runs} = row;
      const msOK = bestMs === null
        ? runs === 0
        : Number.isSafeInteger(bestMs) && bestMs >= PARTY_MIN_RUN_MS && bestMs <= PARTY_MAX_RUN_MS && runs > 0;
      if (!msOK || !sequenceOK(trick) || trick > PARTY_MAX_TRICK_SCORE ||
          !sequenceOK(score) || !sequenceOK(runs)) return null;
      entries.push({peerId, bestMs, trick, score, runs});
    }
  }
  return {
    type: raw.type, seq, eventId, kind, status, hostId, ante, durationMs, remainingMs, winnerId,
    ...(mode !== undefined && {mode}),
    ...(routeId !== undefined && {routeId}),
    ...(reason !== undefined && {reason}),
    leaderboard: entries,
  };
}

export function staticRideDisplay(ride) {
  return ride && {...ride, stunt: 'none', phase: 0, lean: 0, pitch: 0};
}

export function legacyRoomState(state, supportsCoop) {
  return !supportsCoop && state?.ride && !VEHICLE_KINDS.includes(state.ride.kind)
    ? {...state, ride: null} : state;
}

function validateFishing(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const {phase, rodSku, bend, tension, castProgress, fishId, weightG} = input;
  if (!fishingPhases.includes(phase) || !productIs(rodSku, item => item.kind === 'fishing-rod') ||
      ![bend, tension, castProgress].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) return null;
  if (fishId !== null || weightG !== null) {
    const range = fishWeights.get(fishId);
    if (!range || !Number.isFinite(weightG) || weightG < range[0] || weightG > range[1]) return null;
  }
  const quantize = value => Math.round(value * 1000) / 1000;
  return {phase, rodSku, bend: quantize(bend), tension: quantize(tension),
    castProgress: quantize(castProgress), fishId, weightG};
}

// Returns a fresh wire message with accepted fields only, or null on invalid input.
export function validateClientMessage(input) {
  if (!input || input.v !== PROTOCOL_VERSION) return null;
  const { v, type } = input;
  switch (type) {
    case 'join': {
      const { roomCode, name, avatar = 'default' } = input;
      if (typeof roomCode !== 'string' || !/^[a-zA-Z0-9]{4,12}$/.test(roomCode)
          || typeof name !== 'string' || !shortId(avatar)) return null;
      const clean = name.replace(/<[^>]*>/g, '').replace(/[<>&"'`\p{Cc}\p{Cf}]/gu, '').trim();
      if (!clean) return null;
      return { v, type, roomCode: roomCode.toUpperCase(), name: [...clean].slice(0, 16).join(''), avatar,
        ...(input.social === SOCIAL_CAPABILITY && {social: SOCIAL_CAPABILITY}),
        ...(input.coop === COOP_CAPABILITY && {coop: COOP_CAPABILITY}),
        ...(input.ride === RIDE_CAPABILITY && {ride: RIDE_CAPABILITY}),
        ...(input.party === PARTY_CAPABILITY && {party: PARTY_CAPABILITY}) };
    }
    case 'state': {
      const { seq, x, y, z, yaw, mode, heldItem, fishing, ride } = input;
      if (!sequenceOK(seq) || ![x, y, z, yaw].every(Number.isFinite)
          || !modes.includes(mode) || !(heldItem === null || shortId(heldItem))) return null;
      const state = { v, type, seq, x, y, z, yaw, mode, heldItem };
      if (fishing !== undefined) {
        const display = fishing === null ? null : validateFishing(fishing);
        if (fishing !== null && !display) return null;
        state.fishing = mode === 'fish' ? display : null;
        if (!state.fishing && state.heldItem === 'fish-trophy') state.heldItem = null;
      }
      if (ride !== undefined) {
        const display = ride === null ? null : validateRide(ride);
        if (ride !== null && !display) return null;
        state.ride = mode === 'bike' ? display : null;
      }
      return state;
    }
    case 'noodle_join':
    case 'noodle_leave':
    case 'carpool_alight':
      return {v, type};
    case 'noodle_claim':
      return stationOK(input.station) ? {v, type, station: input.station} : null;
    case 'noodle_receipt_ack':
      return noodleEventIdOK(input.eventId) ? {v, type, eventId: input.eventId} : null;
    case 'noodle_step': {
      const {orderId, station, preparation} = input;
      if (!noodleEventIdOK(orderId) || !stationOK(station) || (preparation !== undefined && !shortId(preparation))) return null;
      return {v, type, orderId, station, ...(preparation !== undefined && {preparation})};
    }
    case 'carpool_board':
      return peerIdOK(input.targetId) ? {v, type, targetId: input.targetId} : null;
    case 'ride_horn':
      return sequenceOK(input.seq) ? {v, type, seq: input.seq} : null;
    case 'ride_invite':
      return peerIdOK(input.targetId) && peerIdOK(input.routeId)
        ? {v, type, targetId: input.targetId, routeId: input.routeId} : null;
    case 'ride_reply':
      return peerIdOK(input.challengeId) && typeof input.accepted === 'boolean'
        ? {v, type, challengeId: input.challengeId, accepted: input.accepted} : null;
    case 'ride_cancel':
    case 'ride_leave':
      return peerIdOK(input.challengeId) ? {v, type, challengeId: input.challengeId} : null;
    case 'bubble':
      return BUBBLE_PRESETS.some(({ id }) => id === input.presetId) ? { v, type, presetId: input.presetId } : null;
    case 'pose':
      return POSE_IDS.includes(input.poseId) ? { v, type, poseId: input.poseId } : null;
    case 'sit':
    case 'stand':
      return seatIdOK(input.seatId) ? {v, type, seatId: input.seatId} : null;
    case 'drink_invite':
    case 'drink_reply': {
      const {targetId, inviteSeq} = input;
      if (!peerIdOK(targetId) || !sequenceOK(inviteSeq)) return null;
      if (type === 'drink_reply') {
        return typeof input.accepted === 'boolean' ? {v, type, targetId, inviteSeq, accepted: input.accepted} : null;
      }
      return productIs(input.drinkId, item => item.giftable === true)
        ? {v, type, targetId, inviteSeq, drinkId: input.drinkId} : null;
    }
    case 'toy':
    case 'wear': {
      const {productId} = input;
      const available = productIs(productId, item => type === 'wear' ? item.kind === 'wearable' :
        ['burst-confetti', 'blow-bubbles', 'play-street-sound'].includes(item.effect.type));
      return available ? {v, type, productId} : null;
    }
    case 'party_create': {
      const {kind, durationMs = PARTY_DEFAULT_DURATION_MS, ante = 0, autoStart = false, mode, routeId} = input;
      if (!PARTY_EVENT_KINDS.includes(kind) ||
          !Number.isSafeInteger(durationMs) || durationMs < PARTY_MIN_DURATION_MS || durationMs > PARTY_MAX_DURATION_MS ||
          !Number.isSafeInteger(ante) || ante < 0 || ante > PARTY_MAX_ANTE ||
          typeof autoStart !== 'boolean') return null;
      if (kind === 'fishing_contest' && (mode !== undefined || routeId !== undefined)) return null;
      if (kind === 'scooter_contest') {
        const resolvedMode = mode ?? 'hybrid';
        if (!PARTY_SCOOTER_MODES.includes(resolvedMode) || (routeId !== undefined && !peerIdOK(routeId))) return null;
        return {v, type, kind, durationMs, ante, autoStart, mode: resolvedMode,
          ...(routeId !== undefined && {routeId})};
      }
      return {v, type, kind, durationMs, ante, autoStart};
    }
    case 'party_join':
    case 'party_leave':
    case 'party_start':
    case 'party_cancel':
      return peerIdOK(input.eventId) ? {v, type, eventId: input.eventId} : null;
    case 'party_fish_catch': {
      const {eventId, catchId, fishId, weightG} = input;
      const range = partyFishWeights.get(fishId);
      if (!peerIdOK(eventId) || !partySubmissionIdOK(catchId) || !range ||
          !Number.isFinite(weightG) || weightG < range[0] || weightG > range[1]) return null;
      return {v, type, eventId, catchId, fishId, weightG: Math.round(weightG)};
    }
    case 'party_scooter_run': {
      const {eventId, runId, elapsedMs, trickScore, stuntCount, routeId} = input;
      if (!peerIdOK(eventId) || !partySubmissionIdOK(runId) ||
          !Number.isSafeInteger(elapsedMs) || elapsedMs < PARTY_MIN_RUN_MS || elapsedMs > PARTY_MAX_RUN_MS ||
          !Number.isSafeInteger(trickScore) || trickScore < 0 || trickScore > PARTY_MAX_TRICK_SCORE ||
          (stuntCount !== undefined && (!Number.isSafeInteger(stuntCount) || stuntCount < 0 ||
            stuntCount > PARTY_MAX_STUNT_COUNT || (stuntCount === 0 && trickScore > 0))) ||
          (routeId !== undefined && routeId !== '' && !peerIdOK(routeId))) return null;
      return {v, type, eventId, runId, elapsedMs, trickScore,
        ...(stuntCount !== undefined && {stuntCount}),
        ...(routeId !== undefined && {routeId})};
    }
    default:
      return null;
  }
}
