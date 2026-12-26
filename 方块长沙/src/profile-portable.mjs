import {
  normalizeCharacterExtensions,
  normalizeCharacterIdentityV2,
} from './core/character-profile-contract.mjs';
import { photoId, sha256Bytes } from './browser-crypto.mjs';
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
const isRecord = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;

function requireProfile(condition, message) {
  if (!condition) throw new TypeError(message);
}

function copyData(value, depth = 0) {
  requireProfile(depth <= 64, 'Profile data is nested too deeply');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value)) return value.map(item => copyData(item, depth + 1));
  requireProfile(isRecord(value), 'Profile data must be JSON');
  return Object.fromEntries(Object.entries(value)
    .filter(([key, item]) => item !== undefined && !excluded.has(key.toLowerCase().replace(/[- ]/g, '')))
    .map(([key, item]) => [key, copyData(item, depth + 1)]));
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
  const extensions=normalizeCharacterExtensions(avatar);
  return {
    schemaVersion: PORTABLE_PROFILE_SCHEMA_VERSION,
    profileId: id,
    avatarV2: {...normalizeCharacterIdentityV2(copyData(avatar)),...extensions},
    economy: normalizeEconomy(economy),
    cityState: copyData(cityState),
    catalogVersion,
    updatedAt,
  };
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

function digest(profile) {
  return sha256Bytes(encoder.encode(JSON.stringify(sortedData(profile))));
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
  requireProfile(typeof rawJson==='string'&&rawJson.length<=maxBytes&&encoder.encode(rawJson).length<=maxBytes,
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
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || depth > 64) return false;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype ||
        Object.hasOwn(value, 'map') || Object.hasOwn(value, 'constructor')) return false;
    for (let i = 0; i < value.length; i++) {
      if (!plainProgress(Object.getOwnPropertyDescriptor(value, i)?.value, depth + 1)) return false;
    }
    return true;
  }
  if (!isRecord(value)) return false;
  for (const key of Object.keys(value)) {
    if (!plainProgress(Object.getOwnPropertyDescriptor(value, key)?.value, depth + 1)) return false;
  }
  return true;
}

function equalProgressData(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!equalProgressData(a[i], b[i])) return false;
    }
    return true;
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.prototype.propertyIsEnumerable.call(b, key) || !equalProgressData(a[key], b[key])) return false;
  }
  return true;
}

function sameProgress(local, cloud) {
  const { updatedAt: localTime, ...localProgress } = local;
  const { updatedAt: cloudTime, ...cloudProgress } = cloud;
  if (plainProgress(localProgress) && plainProgress(cloudProgress)) {
    const { cityState: localCity, ...localRest } = localProgress;
    const { cityState: cloudCity, ...cloudRest } = cloudProgress;
    return equalProgressData(localCity, cloudCity) && equalProgressData(localRest, cloudRest);
  }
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
