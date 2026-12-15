import {PRODUCTS} from './economy-catalog.mjs';
import {FISHING_CATCH_POOL} from './fishing-catalog.mjs';

export const PROTOCOL_VERSION = 1;
export const MAX_ROOM_PEERS = 8;
export const MAX_PAYLOAD_BYTES = 1024;
export const FISHING_SNAPSHOT_TTL_MS = 1000;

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
export const GIFT_INVITE_MS = 15_000;
export const SOCIAL_EFFECT_MS = Object.freeze({toy: 2500, wear: 8000, drink: 2500});
export const peerIdOK = id => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
const modes = ['walk', 'bike', 'sit', 'fish'];
const shortId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(value);
const seatIdOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}:stool:\d{1,3}$/.test(id);
const sequenceOK = value => Number.isSafeInteger(value) && value >= 0;
const productIs = (id, test) => typeof id === 'string' && Object.hasOwn(PRODUCTS, id) && test(PRODUCTS[id]);
const fishingPhases = ['idle', 'charging', 'casting', 'waiting', 'biting', 'fighting', 'caught', 'escaped', 'seated'];
const fishWeights = new Map(FISHING_CATCH_POOL.map(({id, weightG}) => [id, weightG]));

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
        ...(input.social === SOCIAL_CAPABILITY && {social: SOCIAL_CAPABILITY}) };
    }
    case 'state': {
      const { seq, x, y, z, yaw, mode, heldItem, fishing } = input;
      if (!sequenceOK(seq) || ![x, y, z, yaw].every(Number.isFinite)
          || !modes.includes(mode) || !(heldItem === null || shortId(heldItem))) return null;
      const state = { v, type, seq, x, y, z, yaw, mode, heldItem };
      if (fishing === undefined) return state;
      const display = fishing === null ? null : validateFishing(fishing);
      if (fishing !== null && !display) return null;
      state.fishing = mode === 'fish' ? display : null;
      if (!state.fishing && state.heldItem === 'fish-trophy') state.heldItem = null;
      return state;
    }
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
    default:
      return null;
  }
}
