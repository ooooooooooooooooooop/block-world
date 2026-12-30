import {
  normalizeCharacterExtensions,
  normalizeCharacterIdentityV2,
} from './core/character-profile-contract.mjs';
import { createSha256, feedUtf8Chunks, photoId } from './browser-crypto.mjs';
import { CURRENCY, DEFAULT_FISHING_LOADOUT } from './economy-catalog.mjs';
import { normalizeDeliveryRun } from './delivery-contract.mjs';
import { DEFAULT_VEHICLE_LOADOUT } from './scooter-contract.mjs';
import { VEHICLE_CATALOG } from './vehicle-contract.mjs';

const ECONOMY_SCHEMA_VERSION = 2;

function createDefaultEconomyState() {
  return {
    namespace: 'personal',
    currency: CURRENCY.id,
    balance: 0,
    inventory: {},
    equipment: {},
    orders: {},
    settlements: {},
    operations: {},
    ledger: [],
    fishBasket: {},
    fishReceipts: {},
    fishingLoadout: { ...DEFAULT_FISHING_LOADOUT },
    vehicleLoadout: { ...DEFAULT_VEHICLE_LOADOUT },
    vehicleRental: null,
    vehicleRide: null,
    delivery: normalizeDeliveryRun(null),
    schemaVersion: ECONOMY_SCHEMA_VERSION,
    driver: { activeOrder: null, reputation: 0, historyReceiptIds: [] },
    homes: {},
    garageSlots: {},
    vehicleLocations: {},
    receipts: { operations: {}, business: {} },
  };
}

export const PORTABLE_PROFILE_SCHEMA_VERSION = 3;
const FORMAT = 'block-world-portable-profile';
const encoder = new TextEncoder();
const propEnum = Object.prototype.propertyIsEnumerable;
const normalizedObjects = new WeakSet();
const excludedKeyCache = new Map();
const economyFields = [
  'schemaVersion', 'balance', 'inventory', 'equipment', 'orders', 'settlements', 'operations',
  'ledger', 'fishBasket', 'fishReceipts', 'fishingLoadout', 'vehicleLoadout', 'vehiclePurchaseIds',
  'vehicleConfigurations', 'vehicleRental', 'vehicleRide', 'sharedRide', 'delivery', 'driver',
  'homes', 'garageSlots', 'vehicleLocations', 'garageReservationSequence', 'lastSeenMs', 'receipts',
];
const excluded = new Set([
  '__proto__', 'constructor', 'prototype', 'session', 'sessionid', 'sessions', 'token', 'tokens',
  'sessiontoken', 'accesstoken', 'refreshtoken', 'csrftoken', 'cityticket', 'authorization',
  'accountid', 'password', 'recoverycode', 'cookie', 'script', 'scripts', 'websocket', 'socket',
  'room', 'roomid', 'roomcode', 'roomlock', 'roomlocks', 'workstationlock', 'workstationlocks',
  'seat', 'seats', 'seatid', 'currentseat', 'passenger', 'passengers', 'passengerid', 'passengerids',
  'photo', 'photos', 'chat', 'chats', 'chatlog', 'chatmessages', 'qualitysettings',
]);
const own = (object, key) => Object.hasOwn(object, key) ? object[key] : undefined;
function isRecord(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;

function requireProfile(condition, message) {
  if (!condition) throw new TypeError(message);
}

function isExcludedKey(key) {
  const len = key.length;
  let cleanLen = 0;
  let needsNorm = false;
  for (let i = 0; i < len; i++) {
    const c = key.charCodeAt(i);
    if ((c >= 97 && c <= 122) || c === 95) {
      cleanLen++;
    } else if (c >= 65 && c <= 90) {
      cleanLen++;
      needsNorm = true;
    } else if (c === 45 || c === 32) {
      needsNorm = true;
    } else if (c >= 128) {
      return excluded.has(key.toLowerCase().replace(/[- ]/g, ''));
    } else {
      return false;
    }
  }
  if (cleanLen < 4 || cleanLen > 16) return false;
  if (!needsNorm) return excluded.has(key);
  let cached = excludedKeyCache.get(key);
  if (cached !== undefined) return cached;
  cached = excluded.has(key.toLowerCase().replace(/[- ]/g, ''));
  if (excludedKeyCache.size < 4096) excludedKeyCache.set(key, cached);
  return cached;
}

function copyData(value, depth = 0) {
  requireProfile(depth <= 64, 'Profile data is nested too deeply');
  if (value === null) return null;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'number') {
    requireProfile(Number.isFinite(value), 'Profile data must be JSON');
    return value;
  }
  if (Array.isArray(value)) {
    const len = value.length;
    const out = new Array(len);
    for (let i = 0; i < len; i++) out[i] = copyData(value[i], depth + 1);
    return out;
  }
  requireProfile(isRecord(value), 'Profile data must be JSON');
  const out = {};
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const item = value[key];
    if (item === undefined || isExcludedKey(key)) continue;
    out[key] = copyData(item, depth + 1);
  }
  return out;
}

function normalizeEconomy(raw) {
  requireProfile(isRecord(raw) && nonnegative(own(raw, 'balance')), 'Invalid economy balance');
  const defaults = createDefaultEconomyState();
  const economy = { namespace: defaults.namespace, currency: defaults.currency };
  for (const key of economyFields) {
    const value = own(raw, key) ?? own(defaults, key);
    if (value === undefined) continue;
    if (isRecord(defaults[key]) || key === 'vehiclePurchaseIds' || key === 'vehicleConfigurations') {
      requireProfile(isRecord(value), 'Invalid economy field: ' + key);
    }
    economy[key] = copyData(value);
  }
  requireProfile(Object.values(economy.inventory).every(nonnegative), 'Invalid inventory quantity');
  requireProfile(Array.isArray(economy.ledger), 'Invalid economy ledger');
  requireProfile([1, 2].includes(economy.schemaVersion), 'Unsupported economy schema');
  requireProfile(['vehicleRental', 'vehicleRide', 'sharedRide'].every(key => economy[key] == null ||
    isRecord(economy[key])), 'Invalid vehicle rental or ride');
  requireProfile(['garageReservationSequence', 'lastSeenMs'].every(key => economy[key] === undefined ||
    nonnegative(economy[key])), 'Invalid garage sequence or timestamp');
  economy.schemaVersion = defaults.schemaVersion;
  economy.receipts = { ...defaults.receipts, ...economy.receipts };
  requireProfile(isRecord(economy.receipts.operations) && isRecord(economy.receipts.business), 'Invalid receipts');
  for (const [id, location] of Object.entries(economy.vehicleLocations)) {
    requireProfile(isRecord(location), 'Invalid vehicle location');
    if (location.state === 'reserved') {
      const { reservationId, ...stored } = location;
      economy.vehicleLocations[id] = { ...stored, state: 'stored' };
    }
  }
  normalizedObjects.add(economy);
  return economy;
}

// Keep bare Changsha IDs for the existing garage/economy readers. A qualified
// key denotes its own city and does not need a locally installed city catalog.
export function normalizePortableProfile(raw, { profileId } = {}) {
  requireProfile(isRecord(raw), 'Invalid portable profile');
  const version = own(raw, 'schemaVersion');
  requireProfile(version === undefined || [1, 2, 3].includes(version), 'Unsupported profile schema');
  const legacy = version !== PORTABLE_PROFILE_SCHEMA_VERSION;
  const id = own(raw, 'profileId') ?? (legacy ? (profileId ?? photoId()) : undefined);
  const catalogVersion = own(raw, 'catalogVersion') ?? (legacy ? 'legacy' : undefined);
  const updatedAt = own(raw, 'updatedAt') ?? (legacy ? 0 : undefined);
  const cityState = own(raw, 'cityState') ?? (legacy ? {} : undefined);
  const avatar = own(raw, 'avatarV2') ?? (legacy ? own(raw, 'appearance') ?? {} : undefined);
  const economy = own(raw, 'economy') ?? (legacy ? raw : undefined);
  requireProfile(typeof id === 'string' && id.length <= 128 && /^[\p{L}\p{N}_.:-]+$/u.test(id), 'Invalid profileId');
  requireProfile((typeof catalogVersion === 'string' && catalogVersion.length > 0 &&
    catalogVersion.length <= 128) || nonnegative(catalogVersion), 'Invalid catalogVersion');
  requireProfile(nonnegative(updatedAt), 'Invalid updatedAt');
  requireProfile(isRecord(cityState), 'Invalid cityState');
  requireProfile(isRecord(avatar) || (legacy && typeof avatar === 'string'), 'Invalid avatarV2');
  const extensions = normalizeCharacterExtensions(avatar);
  const copiedAvatar = copyData(avatar);
  if (copiedAvatar && typeof copiedAvatar === 'object') {
    delete copiedAvatar.bodyMorph;
    delete copiedAvatar.customColors;
    delete copiedAvatar.pixelDecal;
  }
  const avatarV2 = { ...normalizeCharacterIdentityV2(copiedAvatar), ...extensions };
  const normalizedCityState = copyData(cityState);
  normalizedObjects.add(avatarV2);
  normalizedObjects.add(normalizedCityState);
  const result = {
    schemaVersion: PORTABLE_PROFILE_SCHEMA_VERSION,
    profileId: id,
    avatarV2,
    economy: normalizeEconomy(economy),
    cityState: normalizedCityState,
    catalogVersion,
    updatedAt,
  };
  normalizedObjects.add(result);
  return result;
}

function manifest(profile) {
  const { balance, inventory, homes } = profile.economy;
  return {
    balance,
    vehicleCount: Object.keys(VEHICLE_CATALOG).filter(id => inventory[id] > 0).length,
    homeCount: Object.keys(homes).length,
  };
}

function sortedData(value) {
  if (Array.isArray(value)) return value.map(sortedData);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedData(value[key])]));
}

const CANONICAL_BUF = new Uint8Array(65536);
function keysAreSorted(keys) {
  for (let i = 1; i < keys.length; i++) {
    if (keys[i - 1] > keys[i]) return false;
  }
  return true;
}

function unwrapToJson(v) {
  if (v === null || typeof v !== 'object') return v;
  const proto = Object.getPrototypeOf(v);
  if ((proto !== Object.prototype && proto !== null && typeof v.toJSON === 'function') ||
      (Object.hasOwn(v, 'toJSON') && typeof v.toJSON === 'function')) {
    return v.toJSON();
  }
  return v;
}

export function streamCanonicalJson(value, onBytes, { captureTargets = null, replayCache = null } = {}) {
  const out = CANONICAL_BUF;
  const LIMIT = out.length - 256;
  let pos = 0;
  let sink = onBytes;

  function flush() {
    if (pos > 0) {
      sink(out, 0, pos);
      pos = 0;
    }
  }
  function writeAscii(s) {
    const len = s.length;
    if (pos + len > LIMIT) flush();
    if (len > LIMIT) {
      feedUtf8Chunks(s, sink);
      return;
    }
    for (let i = 0; i < len; i++) out[pos++] = s.charCodeAt(i);
  }
  function writeJsonStr(s) {
    const len = s.length;
    if (pos + len * 2 + 4 > LIMIT) flush();
    if (len * 2 + 4 > LIMIT) {
      feedUtf8Chunks(JSON.stringify(s), sink);
      return;
    }
    const startPos = pos;
    out[pos++] = 34;
    for (let i = 0; i < len; i++) {
      const c = s.charCodeAt(i);
      if (c >= 32 && c < 128) {
        if (c === 34 || c === 92) out[pos++] = 92;
        out[pos++] = c;
      } else {
        pos = startPos;
        const escaped = JSON.stringify(s);
        if (pos + escaped.length * 3 > out.length) {
          flush();
          feedUtf8Chunks(escaped, sink);
          return;
        }
        const { written } = encoder.encodeInto(escaped, out.subarray(pos));
        pos += written;
        return;
      }
    }
    out[pos++] = 34;
  }
  function writeUnwrapped(v) {
    if (v === null) { writeAscii('null'); return; }
    const type = typeof v;
    if (type === 'string') { writeJsonStr(v); return; }
    if (type === 'number') { writeAscii(Number.isFinite(v) ? '' + v : 'null'); return; }
    if (type === 'boolean') { writeAscii(v ? 'true' : 'false'); return; }
    if (type !== 'object') {
      const serialized = JSON.stringify(v);
      if (serialized !== undefined) writeAscii(serialized);
      return;
    }
    if (v instanceof String || v instanceof Number || v instanceof Boolean) {
      const serialized = JSON.stringify(v);
      if (serialized !== undefined) {
        flush();
        feedUtf8Chunks(serialized, sink);
      }
      return;
    }
    if (replayCache && replayCache.has(v)) {
      flush();
      const chunks = replayCache.get(v);
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        sink(chunk, 0, chunk.length);
      }
      return;
    }
    if (captureTargets && captureTargets.has(v)) {
      flush();
      captureTargets.delete(v);
      const chunks = [];
      const prevSink = sink;
      sink = (bytes, start, end) => {
        chunks.push(bytes.slice(start, end));
        prevSink(bytes, start, end);
      };
      writeUnwrapped(v);
      flush();
      sink = prevSink;
      if (replayCache) replayCache.set(v, chunks);
      return;
    }
    if (Array.isArray(v)) {
      if (pos >= LIMIT) flush();
      out[pos++] = 91;
      for (let i = 0; i < v.length; i++) {
        if (i > 0) { if (pos >= LIMIT) flush(); out[pos++] = 44; }
        const item = unwrapToJson(v[i]);
        const it = typeof item;
        if (item === undefined || it === 'function' || it === 'symbol') writeAscii('null');
        else writeUnwrapped(item);
      }
      if (pos >= LIMIT) flush();
      out[pos++] = 93;
      return;
    }
    const keys = Object.keys(v);
    const klen = keys.length;
    if (klen > 1 && !keysAreSorted(keys)) keys.sort();
    if (pos >= LIMIT) flush();
    out[pos++] = 123;
    let first = true;
    for (let i = 0; i < klen; i++) {
      const k = keys[i];
      const item = unwrapToJson(v[k]);
      const it = typeof item;
      if (item === undefined || it === 'function' || it === 'symbol') continue;
      if (!first) { if (pos >= LIMIT) flush(); out[pos++] = 44; }
      first = false;
      writeJsonStr(k);
      if (pos >= LIMIT) flush();
      out[pos++] = 58;
      writeUnwrapped(item);
    }
    if (pos >= LIMIT) flush();
    out[pos++] = 125;
  }
  const root = unwrapToJson(value);
  const rt = typeof root;
  if (root !== undefined && rt !== 'function' && rt !== 'symbol') {
    writeUnwrapped(root);
  }
  flush();
}

export function canonicalSha256(value) {
  const hasher = createSha256();
  streamCanonicalJson(value, hasher.updateBytes);
  return hasher.digest();
}

function digest(profile) {
  return canonicalSha256(profile);
}

export function exportPortableProfile(profile) {
  const payload = normalizePortableProfile(profile);
  return JSON.stringify({
    format: FORMAT, schemaVersion: PORTABLE_PROFILE_SCHEMA_VERSION,
    manifest: manifest(payload), sha256: digest(payload), profile: payload,
  }, null, 2);
}

export function importPortableProfile(rawJson, currentProfile, { confirmEdited = false } = {}) {
  const maxBytes=8*1024*1024;
  requireProfile(typeof rawJson==='string'&&rawJson.length<=maxBytes&&
    (rawJson.length*3<=maxBytes||encoder.encode(rawJson).length<=maxBytes),
    'Portable profile exceeds 8 MiB');
  const exported = JSON.parse(rawJson);
  requireProfile(isRecord(exported), 'Invalid profile document');
  const backup = currentProfile == null ? null : normalizePortableProfile(currentProfile);
  const wrapped = own(exported, 'format') === FORMAT;
  if (wrapped) {
    requireProfile(exported.schemaVersion === PORTABLE_PROFILE_SCHEMA_VERSION &&
      isRecord(exported.profile) && isRecord(exported.manifest) &&
      /^[a-f0-9]{64}$/.test(exported.sha256), 'Invalid portable profile export');
  } else {
    requireProfile(!Object.hasOwn(exported, 'format'), 'Unknown profile export format');
  }
  const raw = wrapped ? exported.profile : exported;
  const profile = normalizePortableProfile(raw, { profileId: backup?.profileId });
  const before = backup ? manifest(backup) : { balance: 0, vehicleCount: 0, homeCount: 0 };
  const after = manifest(profile);
  const checksumMismatch = wrapped && (digest(raw) !== exported.sha256 ||
    JSON.stringify(sortedData(exported.manifest)) !== JSON.stringify(sortedData(after)));
  const preview = Object.fromEntries(Object.keys(after).map(key => [
    key, { before: before[key], after: after[key], delta: after[key] - before[key] },
  ]));
  const requiresConfirmation = checksumMismatch && !confirmEdited;
  return { profile: requiresConfirmation ? null : profile, preview, backup, checksumMismatch, requiresConfirmation };
}

// Check both trees before short-circuiting. A later BigInt, cycle or getter
// must still have the original sortedData / JSON.stringify behaviour.
function plainProgress(value, depth = 0) {
  if (value === null) return true;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return true;
  if (type === 'number') return Number.isFinite(value);
  if (type !== 'object' || depth > 64) return false;
  if (normalizedObjects.has(value)) return true;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype ||
        Object.hasOwn(value, 'map') || Object.hasOwn(value, 'constructor')) return false;
    for (let i = 0; i < value.length; i++) {
      const desc = Object.getOwnPropertyDescriptor(value, i);
      if (!desc || !Object.hasOwn(desc, 'value') || !plainProgress(desc.value, depth + 1)) return false;
    }
    return true;
  }
  if (!isRecord(value)) return false;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !Object.hasOwn(desc, 'value') || !plainProgress(desc.value, depth + 1)) return false;
  }
  return true;
}

function plainProgressRoot(value) {
  if (!isRecord(value)) return false;
  for (const key in value) {
    if (!Object.hasOwn(value, key) || key === 'updatedAt') continue;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !Object.hasOwn(desc, 'value') || !plainProgress(desc.value, 1)) return false;
  }
  return true;
}

function equalProgressData(a, b, trustedB = false) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!equalProgressData(a[i], b[i], trustedB)) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  if (trustedB) {
    for (let i = 0; i < keysA.length; i++) {
      const key = keysA[i];
      if (!Object.hasOwn(b, key) || !equalProgressData(a[key], b[key], true)) return false;
    }
  } else {
    for (let i = 0; i < keysA.length; i++) {
      const key = keysA[i];
      if (!propEnum.call(b, key) || !equalProgressData(a[key], b[key], false)) return false;
    }
  }
  return true;
}

function isPureNormalizedProfile(value) {
  if (!normalizedObjects.has(value)) return false;
  let count = 0;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    count++;
    if (count > 7) return false;
  }
  return count === 7 &&
    normalizedObjects.has(value.cityState) &&
    normalizedObjects.has(value.avatarV2) &&
    normalizedObjects.has(value.economy) &&
    typeof value.schemaVersion === 'number' && Number.isFinite(value.schemaVersion) &&
    typeof value.profileId === 'string' &&
    (typeof value.catalogVersion === 'string' ||
      (typeof value.catalogVersion === 'number' && Number.isFinite(value.catalogVersion)));
}

function equalProgressRoot(local, cloud) {
  const hasLocalCity = propEnum.call(local, 'cityState');
  const hasCloudCity = propEnum.call(cloud, 'cityState');
  if (hasLocalCity !== hasCloudCity) return false;
  if (hasLocalCity && !equalProgressData(local.cityState, cloud.cityState, normalizedObjects.has(cloud.cityState))) {
    return false;
  }

  let localCount = 0;
  for (const key in local) {
    if (!Object.hasOwn(local, key) || key === 'updatedAt') continue;
    localCount++;
  }
  let cloudCount = 0;
  for (const key in cloud) {
    if (!Object.hasOwn(cloud, key) || key === 'updatedAt') continue;
    cloudCount++;
  }
  if (localCount !== cloudCount) return false;

  let checkEconomy = false;
  for (const key in local) {
    if (!Object.hasOwn(local, key) || key === 'updatedAt' || key === 'cityState') continue;
    if (key === 'economy') {
      checkEconomy = true;
      continue;
    }
    if (!propEnum.call(cloud, key) ||
        !equalProgressData(local[key], cloud[key], normalizedObjects.has(cloud[key]))) return false;
  }
  if (checkEconomy) {
    if (!propEnum.call(cloud, 'economy') ||
        !equalProgressData(local.economy, cloud.economy, normalizedObjects.has(cloud.economy))) return false;
  }
  return true;
}

function sameProgress(local, cloud) {
  if (isPureNormalizedProfile(local) && isPureNormalizedProfile(cloud)) {
    return equalProgressData(local.cityState, cloud.cityState, true) &&
      local.schemaVersion === cloud.schemaVersion &&
      local.profileId === cloud.profileId &&
      local.catalogVersion === cloud.catalogVersion &&
      equalProgressData(local.avatarV2, cloud.avatarV2, true) &&
      equalProgressData(local.economy, cloud.economy, true);
  }
  if (plainProgressRoot(local) && plainProgressRoot(cloud)) {
    return equalProgressRoot(local, cloud);
  }
  const { updatedAt: localTime, ...localProgress } = local;
  const { updatedAt: cloudTime, ...cloudProgress } = cloud;
  return JSON.stringify(sortedData(localProgress)) === JSON.stringify(sortedData(cloudProgress));
}

// local: { profile, dirty }, cloud: { profile, rev }. A 412 response can be
// supplied directly as cloud ({ status: 412, current }) and always conflicts.
export function resolveProfileSyncDecision({ local, cloud, baseRev }) {
  const conflict = (current = cloud) => ({
    action: 'conflict', local, cloud: current, choices: ['local', 'cloud', 'copy'],
  });
  if (cloud?.status === 412) return conflict(cloud.current);
  if (!local && !cloud) return { action: 'none' };
  if (!cloud) return { action: 'upload', ifNoneMatch: '*' };
  if (!local) return { action: 'download', cloud };
  if (sameProgress(local.profile, cloud.profile)) return { action: 'none', baseRev: cloud.rev };
  if (baseRev == null) return conflict();
  if (baseRev === cloud.rev) return local.dirty === false
    ? conflict() : { action: 'upload', ifMatch: cloud.rev };
  return local.dirty === false ? { action: 'download', cloud } : conflict();
}
