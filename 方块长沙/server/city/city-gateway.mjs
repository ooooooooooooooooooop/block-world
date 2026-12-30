import {createHash, createHmac, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify} from 'node:crypto';
import {accessSync, constants as fsConstants, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {rename, unlink, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {parseEnabledCities, validateCityId} from '../../src/city-context.mjs';
import {CARPOOL_BOARD_RANGE, peerIdOK} from '../../src/room-protocol.mjs';
import {createNoodleShopShift, isNearNoodleShop, NOODLE_SHOPS, NOODLE_STATIONS} from '../../src/noodle-shop.mjs';
import {vehicleSpec} from '../../src/vehicle-contract.mjs';
import {createAoiGrid} from './aoi-grid.mjs';
import {createManagedRooms} from './managed-rooms.mjs';

export const CITY_PROTOCOL_VERSION = 2;
export const HANDSHAKE_BYTES = 4096;
export const ACTION_BYTES = 1024;
const OUTBOUND_BYTES = 8192;
const HANDSHAKE_MS = 5000;
const RESERVE_MS = 15_000;
const STALL_MS = 5000;
const RECEIPT_MS = 86_400_000;
const MAX_RECEIPTS = 4096;
const MAX_RELIABLE = 65_536;
const MAX_TICKETS = 65_536;
const MAX_AUDIT_EVENTS = 1024;
const DIRTY_ACTOR_LIMIT = 8;
const EMPTY_PINS = Object.freeze(new Set());
const EMPTY_OCCUPANCY = Object.freeze({active: 0, total: 0, subjects: EMPTY_PINS});
const aoiBaseBytesCache = new Map();
const TICKET_LIFETIME_SECONDS = 60;
const decoder = new TextDecoder('utf-8', {fatal: true});
const ok = Object.freeze({ok: true});
const fail = code => ({ok: false, code});
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const stableId = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const versionOK = value => typeof value === 'string' && /^\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/i.test(value);
const hashOK = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const encoded = value => typeof value === 'string' && /^[\w-]+$/.test(value);
const publicActor = value => createHash('sha256').update(value).digest('hex').slice(0, 20);

function createTicketStore() {
  const entries = new Map();
  const buckets = new Map();
  let minExpiry = Infinity;
  return {
    get size() { return entries.size; },
    get(jti) { return entries.get(jti); },
    set(jti, expiresAt) {
      const prev = entries.get(jti);
      if (prev !== undefined) {
        const prevBucket = buckets.get(prev);
        if (prevBucket) {
          prevBucket.delete(jti);
          if (!prevBucket.size) buckets.delete(prev);
        }
      }
      entries.set(jti, expiresAt);
      let bucket = buckets.get(expiresAt);
      if (!bucket) {
        bucket = new Set();
        buckets.set(expiresAt, bucket);
      }
      bucket.add(jti);
      if (expiresAt < minExpiry) minExpiry = expiresAt;
    },
    sweep(at) {
      if (!entries.size || at < minExpiry) return;
      let nextMin = Infinity;
      for (const [expiresAt, bucket] of buckets) {
        if (expiresAt <= at) {
          for (const jti of bucket) entries.delete(jti);
          buckets.delete(expiresAt);
        } else if (expiresAt < nextMin) {
          nextMin = expiresAt;
        }
      }
      minExpiry = nextMin;
    },
  };
}

const standaloneTickets = createTicketStore();

function decodePart(value) {
  if (!encoded(value)) throw new Error('Invalid ticket encoding');
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.toString('base64url') !== value) throw new Error('Noncanonical ticket encoding');
  return bytes;
}

function endpointOK(value) {
  try {
    const url = new URL(value);
    return url.href === value && url.protocol === 'wss:' && !url.username && !url.password &&
      !url.href.includes('?') && !url.href.includes('#');
  } catch { return false; }
}

// EdDSA compact JWS. The gateway passes its own replay store for each endpoint.
export function verifyCityTicket(ticket, {publicKeyPem, expectedAudience, expectedIssuer = 'block-world-account',
  expectedCity, nowMs = Date.now(), consumedJtis} = {}) {
  if (typeof ticket !== 'string' || Buffer.byteLength(ticket) > HANDSHAKE_BYTES) return fail('INVALID_TICKET');
  try {
    const parts = ticket.split('.');
    if (parts.length !== 3) return fail('INVALID_TICKET');
    const [header, payload, signature] = parts.map(decodePart);
    const info = JSON.parse(decoder.decode(header));
    const claims = JSON.parse(decoder.decode(payload));
    const key = publicKeyPem?.type === 'public' ? publicKeyPem : createPublicKey(publicKeyPem);
    if (!record(info) || info.alg !== 'EdDSA' || Object.hasOwn(info, 'crit') || Object.hasOwn(info, 'b64') ||
        key.asymmetricKeyType !== 'ed25519' || signature.length !== 64 ||
        !verify(null, Buffer.from(parts.slice(0, 2).join('.')), key, signature) ||
        !record(claims) || typeof expectedIssuer !== 'string' || !expectedIssuer ||
        !endpointOK(expectedAudience) || claims.iss !== expectedIssuer || claims.aud !== expectedAudience ||
        (expectedCity !== undefined && claims.cityId !== undefined && claims.cityId !== expectedCity) ||
        !stableId(claims.sub) || !stableId(claims.jti) || !Number.isSafeInteger(claims.exp)) {
      return fail('INVALID_TICKET');
    }
    const expiresAt = claims.exp * 1000;
    if (expiresAt <= nowMs) return fail('TICKET_EXPIRED');
    if (!Number.isFinite(nowMs) || expiresAt > nowMs + TICKET_LIFETIME_SECONDS * 1000) return fail('INVALID_TICKET');
    let replayKey = claims.jti;
    if (!consumedJtis) {
      consumedJtis = standaloneTickets;
      consumedJtis.sweep(nowMs);
      const fingerprint = createHash('sha256').update(key.export({type: 'spki', format: 'der'})).digest('hex');
      replayKey = JSON.stringify([fingerprint, expectedAudience, claims.jti]);
    }
    if (consumedJtis.get(replayKey) > nowMs) return fail('TICKET_REPLAY');
    if (consumedJtis.size >= MAX_TICKETS) return fail('TICKET_CAPACITY');
    consumedJtis.set(replayKey, expiresAt);
    return {ok: true, claims};
  } catch { return fail('INVALID_TICKET'); }
}

// The directory is a collection of protocol descriptors or paths to JSON descriptors.
// Only allowlisted descriptors are read. Each city may advertise compatible pack versions.
export function loadCityCatalog(directory, enabledCities = process.env.ENABLED_CITIES ?? 'changsha') {
  const ids = parseEnabledCities(enabledCities, Object.keys(directory));
  return new Map(ids.map(cityId => {
    validateCityId(cityId);
    const entry = directory[cityId];
    const catalog = typeof entry === 'string' ? JSON.parse(readFileSync(entry, 'utf8')) : entry;
    const versions = new Map();
    for (const descriptor of Array.isArray(catalog) ? catalog : [catalog]) {
      if (descriptor?.cityId !== cityId || !versionOK(descriptor.packVersion) || !hashOK(descriptor.networkHash) ||
          versions.has(descriptor.packVersion)) throw new TypeError(`Invalid protocol descriptor for ${cityId}`);
      versions.set(descriptor.packVersion, descriptor.networkHash);
    }
    if (!versions.size) throw new TypeError(`No protocol descriptors for ${cityId}`);
    return [cityId, versions];
  }));
}

function readMessage(raw, limit) {
  if (typeof raw !== 'string' && !(raw instanceof Uint8Array)) return fail('INVALID_MESSAGE');
  if (Buffer.byteLength(raw) > limit) return fail('MESSAGE_TOO_LARGE');
  try {
    const value = JSON.parse(typeof raw === 'string' ? raw : decoder.decode(raw));
    if (record(value) && value.v === CITY_PROTOCOL_VERSION && typeof value.type === 'string') return {ok: true, value};
  } catch { /* Invalid UTF-8 or JSON. */ }
  return fail('INVALID_MESSAGE');
}

function takeBudget(times, now, window, limit) {
  while (times.length && now - times[0] >= window) times.shift();
  if (times.length >= limit) return false;
  times.push(now);
  return true;
}

function aoiEmptyBytes(lineEpoch, seq) {
  let base = aoiBaseBytesCache.get(lineEpoch);
  if (base === undefined) {
    if (aoiBaseBytesCache.size >= 4096) aoiBaseBytesCache.clear();
    base = Buffer.byteLength(JSON.stringify({
      v: CITY_PROTOCOL_VERSION, type: 'aoi', lineEpoch, seq: 0, enter: [], delta: [], leave: [],
    })) + 63;
    aoiBaseBytesCache.set(lineEpoch, base);
  }
  return base + String(seq).length;
}

function serializeActorUpdate(update, cache) {
  if (cache) {
    const cached = cache.get(update.actorId);
    if (cached && cached.state === update.state) return cached;
    const json = JSON.stringify(update);
    const bytes = Buffer.byteLength(json);
    const entry = {state: update.state, json, bytes};
    cache.set(update.actorId, entry);
    return entry;
  }
  const json = JSON.stringify(update);
  return {json, bytes: Buffer.byteLength(json)};
}

function makeAoiFrames({enter, delta, leave, lineEpoch, seq}, serializedActors, lineEpochJson = JSON.stringify(lineEpoch)) {
  if (!enter.length && !delta.length && !leave.length) return [];
  const newPart = () => ({enter: [], delta: [], leave: []});
  const parts = [];
  let part = newPart();
  // The reserved header space covers the part number, part count and JSON punctuation.
  const emptyBytes = aoiEmptyBytes(lineEpoch, seq);
  let bytes = emptyBytes;
  for (let i = 0; i < leave.length; i++) {
    const json = JSON.stringify(leave[i]);
    const size = Buffer.byteLength(json) + 1;
    if (bytes + size > OUTBOUND_BYTES) {
      parts.push(part);
      part = newPart();
      bytes = emptyBytes;
    }
    part.leave.push(json);
    bytes += size;
  }
  for (let i = 0; i < enter.length; i++) {
    const entry = serializeActorUpdate(enter[i], serializedActors);
    const size = entry.bytes + 1;
    if (bytes + size > OUTBOUND_BYTES) {
      parts.push(part);
      part = newPart();
      bytes = emptyBytes;
    }
    part.enter.push(entry.json);
    bytes += size;
  }
  for (let i = 0; i < delta.length; i++) {
    const entry = serializeActorUpdate(delta[i], serializedActors);
    const size = entry.bytes + 1;
    if (bytes + size > OUTBOUND_BYTES) {
      parts.push(part);
      part = newPart();
      bytes = emptyBytes;
    }
    part.delta.push(entry.json);
    bytes += size;
  }
  if (bytes !== emptyBytes) parts.push(part);
  const partCount = parts.length;
  const prefix = `{"v":${CITY_PROTOCOL_VERSION},"type":"aoi","lineEpoch":${lineEpochJson},"seq":${seq},"part":`;
  if (partCount === 1) {
    const p = parts[0];
    return [`${prefix}1,"parts":1,"enter":[${p.enter.join(',')}],"delta":[${p.delta.join(',')}],"leave":[${p.leave.join(',')}]}`];
  }
  const frames = new Array(partCount);
  for (let index = 0; index < partCount; index++) {
    const p = parts[index];
    frames[index] = `${prefix}${index + 1},"parts":${partCount},"enter":[${p.enter.join(',')}],"delta":[${p.delta.join(',')}],"leave":[${p.leave.join(',')}]}`;
  }
  return frames;
}

function openOutbox(path, audience) {
  let entries = [];
  if (path) {
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8'));
      if (saved.audience !== audience || !Array.isArray(saved.entries)) throw new TypeError('Invalid outbox for this endpoint');
      entries = saved.entries;
    }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  // Ensure loaded entries are in ascending expiresAt order for O(1) FIFO sweep.
  let loadedSorted = true;
  for (let i = 1; i < entries.length; i++) {
    if (entries[i][1].expiresAt < entries[i - 1][1].expiresAt) {
      loadedSorted = false;
      break;
    }
  }
  if (!loadedSorted) entries = [...entries].sort((a, b) => a[1].expiresAt - b[1].expiresAt);

  const pending = new Map();
  const byOwner = new Map();
  let ordered = true;
  let maxExpiresAt = -Infinity;
  const dir = path ? dirname(path) : null;
  let dirReady = false;
  let lastWriteError = null;
  let dirty = false;
  let closed = false;
  let version = 0;
  let flushedVersion = 0;
  let writeSeq = 0;
  let flushTimer = null;
  let flushing = null;

  function indexAdd(id, item) {
    if (pending.has(id)) indexDelete(id);
    if (ordered && item.expiresAt < maxExpiresAt) ordered = false;
    else maxExpiresAt = item.expiresAt;
    pending.set(id, item);
    let set = byOwner.get(item.owner);
    if (!set) {
      set = new Set();
      byOwner.set(item.owner, set);
    }
    set.add(id);
  }

  function indexDelete(id) {
    const item = pending.get(id);
    if (!item) return false;
    pending.delete(id);
    const set = byOwner.get(item.owner);
    if (set) {
      set.delete(id);
      if (!set.size) byOwner.delete(item.owner);
    }
    return true;
  }

  for (let i = 0; i < entries.length; i++) {
    const [id, item] = entries[i];
    indexAdd(id, item);
  }

  function ensureWritable() {
    if (!path) return;
    if (dirReady && !lastWriteError) return;
    accessSync(dir, fsConstants.W_OK);
    dirReady = true;
    lastWriteError = null;
  }

  function syncCommitFinal() {
    const finalTmp = `${path}.close.${process.pid}.${++writeSeq}`;
    try {
      writeFileSync(finalTmp, JSON.stringify({audience, entries: [...pending]}), {mode: 0o600, flush: true});
      renameSync(finalTmp, path);
      flushedVersion = version;
      dirty = false;
      dirReady = true;
      lastWriteError = null;
    } catch (error) {
      try { unlinkSync(finalTmp); } catch { /* Ignore temp cleanup failure. */ }
      lastWriteError = error;
    }
  }

  function startAsyncFlush() {
    flushTimer = null;
    if (!path || closed || !dirty || flushing) return;
    flushing = (async () => {
      try {
        while (!closed && dirty) {
          dirty = false;
          const targetVersion = version;
          const tmpPath = `${path}.next.${process.pid}.${++writeSeq}`;
          const payload = JSON.stringify({audience, entries: [...pending]});
          try {
            await writeFile(tmpPath, payload, {mode: 0o600, flush: true});
            if (closed || targetVersion <= flushedVersion) {
              await unlink(tmpPath).catch(() => {});
              break;
            }
            await rename(tmpPath, path);
            if (closed && targetVersion < version) {
              // Concurrent close() raced with an older in-flight rename; re-commit latest snapshot atomically.
              syncCommitFinal();
              break;
            }
            if (targetVersion > flushedVersion) flushedVersion = targetVersion;
            dirReady = true;
            lastWriteError = null;
          } catch (error) {
            await unlink(tmpPath).catch(() => {});
            dirReady = false;
            lastWriteError = error;
            dirty = true;
            break;
          }
        }
      } finally {
        flushing = null;
      }
    })();
  }

  function scheduleFlush() {
    if (!path || closed) return;
    dirty = true;
    version++;
    if (flushing || flushTimer !== null) return;
    flushTimer = setImmediate(startAsyncFlush);
    flushTimer.unref?.();
  }

  return {
    get size() { return pending.size; },
    add(items) {
      ensureWritable();
      for (let i = 0; i < items.length; i++) indexAdd(items[i].receipt.id, items[i]);
      scheduleFlush();
    },
    forOwner(owner) {
      const ids = byOwner.get(owner);
      if (!ids || !ids.size) return [];
      const out = [];
      for (const id of ids) out.push(pending.get(id));
      return out;
    },
    get: id => pending.get(id),
    ack(owner, id) {
      if (pending.get(id)?.owner !== owner) return;
      ensureWritable();
      indexDelete(id);
      scheduleFlush();
    },
    sweep(at) {
      let changed = false;
      if (pending.size) {
        if (ordered) {
          for (const [id, item] of pending) {
            if (item.expiresAt > at) break;
            indexDelete(id);
            changed = true;
          }
        } else {
          for (const [id, item] of pending) {
            if (item.expiresAt <= at) {
              indexDelete(id);
              changed = true;
            }
          }
          if (!pending.size) { ordered = true; maxExpiresAt = -Infinity; }
        }
      }
      if (changed) scheduleFlush();
      else if (dirty && !flushing && flushTimer === null && !closed && path) {
        flushTimer = setImmediate(startAsyncFlush);
        flushTimer.unref?.();
      }
    },
    async drain() {
      if (flushTimer !== null) {
        clearImmediate(flushTimer);
        startAsyncFlush();
      }
      if (flushing) await flushing;
    },
    close() {
      if (closed) return;
      closed = true;
      if (flushTimer !== null) {
        clearImmediate(flushTimer);
        flushTimer = null;
      }
      if (path && (dirty || flushedVersion < version)) {
        syncCommitFinal();
      }
    },
  };
}

// Transport contract: send(text) accepts one complete text message. False means
// it accepted that message and needs drain() before the next write, as with Node
// streams. The adapter must bound incoming frames and call disconnect() on close.
export function createCityGateway({
  directory, enabledCities, expectedAudience, expectedIssuer, publicKeyPem, allowGuests = false,
  lineCap = 30, maxConnections = 180, now = Date.now, outboxPath, guestResumeKey = randomBytes(32),
  audit = () => {}, sweepIntervalMs = 250, aoiFlushIntervalMs = 0, managedRooms: roomOptions,
} = {}) {
  if (!endpointOK(expectedAudience) || !Number.isSafeInteger(lineCap) || lineCap < 1 ||
      !Number.isSafeInteger(maxConnections) || maxConnections < 1 ||
      !Number.isSafeInteger(sweepIntervalMs) || sweepIntervalMs < 0 ||
      !Number.isSafeInteger(aoiFlushIntervalMs) || aoiFlushIntervalMs < 0) throw new TypeError('Invalid gateway configuration');
  const key = publicKeyPem == null || publicKeyPem.type === 'public' ? publicKeyPem : createPublicKey(publicKeyPem);
  if (key?.asymmetricKeyType !== 'ed25519' && (key || !allowGuests)) throw new TypeError('An Ed25519 public key is required');
  const catalog = loadCityCatalog(directory, enabledCities);
  if (allowGuests && (!(guestResumeKey instanceof Uint8Array) || guestResumeKey.length < 32)) throw new TypeError('Invalid guest resume key');
  const outbox = openOutbox(outboxPath, expectedAudience);
  const tickets = createTicketStore(), connections = new Set(), members = new Map();
  const partitions = new Map(), bans = new Set(), mutes = new Set();
  const auditEvents = [];
  const pendingAoi = new Set();
  let aoiTimer = null;
  let closed = false, admitted = 0, pendingOrder = null;
  const managedKey = id => '["managed","' + id + '"]';
  const rooms = roomOptions ? createManagedRooms({
    capacity: Math.min(8, lineCap, maxConnections), ...(roomOptions === true ? {} : roomOptions),
    audience: expectedAudience, catalog, now,
    occupancy(id, {needSubjects = true} = {}) {
      const partition = partitions.get(managedKey(id));
      if (!partition) return EMPTY_OCCUPANCY;
      const line = partition.lines.values().next().value;
      if (!line) return EMPTY_OCCUPANCY;
      const at = now();
      let active = 0;
      if (!needSubjects) {
        let total = 0;
        for (const member of line.members.values()) {
          if (member.client) { active++; total++; }
          else if (member.reservedUntil > at) total++;
        }
        return {active, total};
      }
      const subjects = new Set();
      for (const member of line.members.values()) {
        if (member.client) active++;
        if (member.client || member.reservedUntil > at) subjects.add(member.roomSubject);
      }
      return {active, total: subjects.size, subjects};
    },
  }) : null;

  function guestIdentity(token) {
    if (token === undefined) {
      const id = randomUUID();
      return {id, token: id + '.' + guestMac(id).toString('base64url')};
    }
    if (typeof token !== 'string' || !/^[a-f0-9-]{36}\.[\w-]{43}$/.test(token)) return null;
    const [id, mac] = token.split('.');
    const supplied = Buffer.from(mac, 'base64url');
    return supplied.toString('base64url') === mac && timingSafeEqual(guestMac(id), supplied) ? {id, token} : null;
  }

  function guestMac(id) {
    return createHmac('sha256', guestResumeKey).update(expectedAudience).update('\0').update(id).digest();
  }

  function write(client, text) {
    if (client.closed) return;
    try {
      if (client.transport.send(text) === false) client.blockedAt = now();
    } catch { disconnect(client, 'TRANSPORT_ERROR'); }
  }

  function flush(client, flushAoi = aoiFlushIntervalMs === 0) {
    while (!client.closed && client.blockedAt === null) {
      if (client.frames.length) {
        write(client, client.frames.shift());
      } else if (client.reliable.length) {
        const {text, bytes} = client.reliable.shift();
        client.queuedBytes -= bytes;
        write(client, text);
      } else if (client.receipts.size) {
        const id = client.receipts.values().next().value;
        client.receipts.delete(id);
        const item = outbox.get(id);
        if (item?.owner === client.member.owner && item.expiresAt > now()) {
          write(client, JSON.stringify({v: CITY_PROTOCOL_VERSION, type: 'noodle_receipt', receipt: item.receipt}));
        }
      } else if (flushAoi && client.dirty && client.member) {
        const fullDirty = client.fullDirty;
        const dirtyActors = fullDirty || !client.dirtyActors.size ? null : [...client.dirtyActors];
        client.dirty = false;
        client.fullDirty = false;
        client.dirtyActors.clear();
        const member = client.member;
        const diff = dirtyActors
          ? member.line.grid.computeActorDiff(member.id, dirtyActors, {pinnedIds: pins(member), clone: false})
          : member.line.grid.computeSubscriberDiff(member.id, {pinnedIds: pins(member), clone: false});
        client.frames = makeAoiFrames(diff, member.line.serializedActors, member.line.lineEpochJson);
      } else return;
    }
  }

  function flushPendingAoi() {
    if (aoiTimer !== null) {
      clearTimeout(aoiTimer);
      aoiTimer = null;
    }
    if (!pendingAoi.size) return;
    const batch = [...pendingAoi];
    pendingAoi.clear();
    for (let i = 0; i < batch.length; i++) {
      const client = batch[i];
      if (!client.closed && client.blockedAt === null && client.dirty && client.member) {
        flush(client, true);
      }
    }
  }

  function queueAoi(client) {
    if (closed || client.closed) return;
    if (aoiFlushIntervalMs === 0) {
      flush(client, true);
      return;
    }
    pendingAoi.add(client);
    if (aoiTimer === null) {
      aoiTimer = setTimeout(flushPendingAoi, aoiFlushIntervalMs);
      aoiTimer.unref?.();
    }
  }

  function send(client, payload) {
    if (!client || client.closed) return;
    const text = JSON.stringify({v: CITY_PROTOCOL_VERSION, ...payload});
    const bytes = Buffer.byteLength(text);
    if (bytes > OUTBOUND_BYTES || client.queuedBytes + bytes > MAX_RELIABLE) {
      disconnect(client, 'SLOW_CONSUMER');
      return;
    }
    client.reliable.push({text, bytes});
    client.queuedBytes += bytes;
    flush(client, false);
  }

  function markFullDirty(client) {
    client.dirty = true;
    client.fullDirty = true;
    client.dirtyActors.clear();
  }

  function markActorDirty(client, actorId) {
    client.dirty = true;
    if (client.fullDirty) return;
    client.dirtyActors.add(actorId);
    if (client.dirtyActors.size > DIRTY_ACTOR_LIMIT) {
      client.fullDirty = true;
      client.dirtyActors.clear();
    }
  }

  function pins(member) {
    const {id, line, shop} = member;
    if (!shop && !line.seats.size) return EMPTY_PINS;
    const pinned = new Set(shop ? shop.participants : []);
    for (const [passengerId, seat] of line.seats) {
      if (passengerId === id) pinned.add(seat.driverId);
      if (seat.driverId === id) pinned.add(passengerId);
    }
    return pinned;
  }

  function refresh(line, {immediate = false} = {}) {
    for (const member of line.members.values()) {
      if (!member.client) continue;
      markFullDirty(member.client);
      if (immediate) {
        pendingAoi.delete(member.client);
        flush(member.client, true);
      } else {
        queueAoi(member.client);
      }
    }
  }

  function flushClientAoiBeforeEvent(client) {
    if (!client || client.closed || !client.dirty || client.blockedAt !== null) return;
    pendingAoi.delete(client);
    flush(client, true);
  }

  function publishShop(shop, line) {
    const event = {type: 'noodle_state', shopId: shop.id, participants: [...shop.participants],
      locks: Object.fromEntries(shop.locks), order: shop.order};
    for (const id of shop.participants) {
      const targetClient = line.members.get(id)?.client;
      flushClientAoiBeforeEvent(targetClient);
      send(targetClient, event);
    }
  }

  function leaveShop(member) {
    const {shop, id, line} = member;
    if (!shop) return;
    member.shop = null;
    shop.participants.delete(id);
    shop.shift.removeParticipant(id);
    for (const [station, actor] of shop.locks) if (actor === id) shop.locks.delete(station);
    if (!shop.participants.size && !shop.pending) line.shops.delete(shop.id);
    publishShop(shop, line);
  }

  function publishSeat(line, passengerId, seat, driverId) {
    const event = {type: 'carpool_state', actorId: passengerId, seat};
    for (const member of line.members.values()) {
      if (member.id === passengerId || member.id === driverId ||
          line.grid.isSubscribed(member.id, passengerId) || line.grid.isSubscribed(member.id, driverId)) {
        flushClientAoiBeforeEvent(member.client);
        send(member.client, event);
      }
    }
  }

  function alight(line, passengerId) {
    const seat = line.seats.get(passengerId);
    if (!seat) return;
    line.seats.delete(passengerId);
    const passenger = line.members.get(passengerId);
    const driver = line.members.get(seat.driverId);
    passenger.position = {...driver.position, vehicleId: null};
    if (passenger.client) setPosition(passenger, passenger.position);
    publishSeat(line, passengerId, null, seat.driverId);
  }

  function clearCarpool(member, asPassenger = true) {
    if (asPassenger) alight(member.line, member.id);
    for (const [passenger, seat] of member.line.seats) if (seat.driverId === member.id) alight(member.line, passenger);
    for (const [passenger, invitation] of member.line.invites) {
      if (passenger === member.id || invitation.driverId === member.id) member.line.invites.delete(passenger);
    }
  }

  function release(member) {
    const {line, id, owner} = member;
    leaveShop(member);
    clearCarpool(member);
    line.grid.removeActor(id);
    line.grid.forgetSubscriber(id);
    line.serializedActors.delete(id);
    line.members.delete(id);
    members.delete(owner);
    if (!line.members.size && !line.shops.size) pruneLine(line);
    else refresh(line);
  }

  function pruneLine(line) {
    line.partition.lines.delete(line.id);
    if (!line.partition.lines.size) partitions.delete(line.partition.key);
  }

  function disconnect(client, code, reserve = true) {
    if (client.closed) return;
    client.closed = true;
    pendingAoi.delete(client);
    client.reliable.length = 0;
    client.frames.length = 0;
    client.receipts.clear();
    client.dirty = false;
    client.fullDirty = false;
    client.dirtyActors.clear();
    connections.delete(client);
    const member = client.member;
    if (member) {
      admitted--;
      if (member.line.partition.roomId) rooms.touch(member.line.partition.roomId);
      member.client = null;
      member.line.grid.forgetSubscriber(member.id);
      member.line.grid.removeActor(member.id);
      member.line.serializedActors.delete(member.id);
      if (reserve) {
        member.reservedUntil = now() + RESERVE_MS;
        refresh(member.line);
      } else release(member);
    }
    try { client.transport.close(code); } catch { /* The socket is already gone. */ }
  }

  function chooseLine(partition, message) {
    if ((partition.roomCode || partition.roomId) && partition.lines.size) {
      const [line] = partition.lines.values();
      return line.members.size < (partition.capacity ?? lineCap) ? {ok: true, line} :
        fail(partition.roomId ? 'ROOM_FULL' : 'LINE_FULL');
    }
    if (message.lineId !== undefined) {
      const line = partition.lines.get(message.lineId);
      if (!line) return fail('LINE_NOT_FOUND');
      return line.members.size < lineCap ? {ok: true, line} : fail('LINE_FULL');
    }
    const friends = new Set(message.friendIds ?? []);
    const available = [...partition.lines.values()].filter(line => line.members.size < lineCap);
    const preferred = available.find(line => [...line.members.values()].some(member => member.client && friends.has(member.id)));
    if (preferred || available.length) return {ok: true, line: preferred ?? available[0]};
    const id = partition.nextLine++;
    const lineEpoch = randomUUID();
    const line = {id, lineEpoch, lineEpochJson: JSON.stringify(lineEpoch), partition,
      grid: createAoiGrid({lineEpoch}), serializedActors: new Map(), members: new Map(),
      seats: new Map(), invites: new Map(), shops: new Map()};
    partition.lines.set(id, line);
    partitions.set(partition.key, partition);
    return {ok: true, line};
  }

  function admit(client, message) {
    if (message.type !== 'hello' || Object.hasOwn(message, 'actorId') ||
        (Object.hasOwn(message, 'admission') && ['roomCode', 'lineId', 'ticket', 'resumeToken'].some(key => Object.hasOwn(message, key))) ||
        (message.roomCode !== undefined && (typeof message.roomCode !== 'string' ||
          !/^[A-Z0-9]{4,8}$/.test(message.roomCode) || message.lineId !== undefined)) ||
        (message.lineId !== undefined && (!Number.isSafeInteger(message.lineId) || message.lineId < 1)) ||
        (message.friendIds !== undefined && (!Array.isArray(message.friendIds) ||
          message.friendIds.length > 30 || !message.friendIds.every(peerIdOK))) ||
        (message.capabilities !== undefined && (!Array.isArray(message.capabilities) ||
          message.capabilities.length > 16 || !message.capabilities.every(peerIdOK))) ||
        (message.appearance !== undefined && (!record(message.appearance) ||
          !Object.entries(message.appearance).every(([field, value]) =>
            ['hair', 'outfit', 'palette'].includes(field) && peerIdOK(value))))) return fail('INVALID_HELLO');
    const {cityId, packVersion, networkHash, roomCode} = message;
    const versions = catalog.get(cityId);
    if (!versions) return fail('CITY_DISABLED');
    if (!hashOK(networkHash) || versions.get(packVersion) !== networkHash) return fail('PACK_MISMATCH');
    const at = now();
    let owner, guestToken;
    let managed;
    if (Object.hasOwn(message, 'admission')) {
      if (!rooms) return fail('ROOM_UNSUPPORTED');
      managed = rooms.inspect(message, client.roomSubject);
      if (managed.code) {
        closeExpiredRooms();
        return fail(managed.code);
      }
      owner = 'room:' + managed.roomId + ':' + managed.owner;
    } else if (Object.hasOwn(message, 'ticket')) {
      if (!key) return fail('INVALID_TICKET');
      if (tickets.size >= MAX_TICKETS) tickets.sweep(at);
      const result = verifyCityTicket(message.ticket, {publicKeyPem: key, expectedAudience, expectedIssuer,
        expectedCity: cityId, nowMs: at, consumedJtis: tickets});
      if (!result.ok) return result;
      owner = 'account:' + result.claims.sub;
    } else {
      if (!allowGuests) return fail('TICKET_REQUIRED');
      const guest = guestIdentity(message.resumeToken);
      if (!guest) return fail('INVALID_RESUME');
      guestToken = guest.token;
      owner = 'guest:' + guest.id;
    }
    if (bans.has(owner)) return fail('BANNED');
    const partitionKey = managed ? managedKey(managed.roomId) :
      JSON.stringify(roomCode ? [cityId, networkHash, roomCode] : [cityId, networkHash]);
    let member = members.get(owner);
    if (member?.client) return fail('ALREADY_CONNECTED');
    if (member?.reservedUntil <= at) {
      release(member);
      member = undefined;
    }
    const resumable = member?.line.partition.key === partitionKey &&
      (message.lineId === undefined || message.lineId === member.line.id);
    if (!member && members.size >= maxConnections) return fail('SERVER_FULL');
    if (!resumable) {
      const partition = partitions.get(partitionKey) ?? {key: partitionKey, cityId, networkHash, roomCode,
        roomId: managed?.roomId, capacity: managed?.capacity, lines: new Map(), nextLine: 1};
      if (managed) {
        for (const line of partition.lines.values()) {
          for (const candidate of line.members.values()) {
            if (!candidate.client && candidate.reservedUntil <= at) release(candidate);
          }
        }
      }
      const selection = chooseLine(partition, message);
      if (!selection.ok) return selection;
      const {line} = selection;
      const oldMember = member;
      const id = createHash('sha256').update(JSON.stringify([expectedAudience, partitionKey, owner])).digest('hex').slice(0, 40);
      member = {id, owner, line, position: null, shop: null, roomSubject: managed?.owner,
        appearance: message.appearance ?? {}, client};
      line.members.set(member.id, member);
      if (oldMember) release(oldMember);
      members.set(owner, member);
    }
    managed?.consume();
    member.client = client;
    member.reservedUntil = null;
    client.member = member;
    admitted++;
    const {line, id} = member;
    if (member.position) setPosition(member, member.position);
    send(client, {type: 'welcome', actorId: id, cityId, packVersion, networkHash, lineId: line.id,
      ...(roomCode && {roomCode}), ...(managed && {roomId: managed.roomId}),
      lineEpoch: line.lineEpoch, resumed: Boolean(resumable), guest: Boolean(guestToken || managed), resumeToken: guestToken,
      capabilities: (message.capabilities ?? []).filter(value => ['carpool', 'noodles'].includes(value))});
    if (!client.closed) {
      if (member.shop) publishShop(member.shop, line);
      const seat = line.seats.get(id);
      if (seat) send(client, {type: 'carpool_state', actorId: id, seat});
      for (const [passenger, occupied] of line.seats) {
        if (occupied.driverId === id) send(client, {type: 'carpool_state', actorId: passenger, seat: occupied});
      }
      for (const item of outbox.forOwner(owner)) if (item.expiresAt > at) client.receipts.add(item.receipt.id);
      if (client.receipts.size) flush(client, false);
      refresh(line);
    }
    return {...ok, actorId: id, lineId: line.id, lineEpoch: line.lineEpoch};
  }

  function setPosition(member, position) {
    const seat = member.line.seats.get(member.id);
    const source = seat ? member.line.members.get(seat.driverId).position : position;
    return member.line.grid.upsertActor(member.id, {...source, appearance: member.appearance, ...(seat ? {seat} : {})});
  }

  function move(member, message, at) {
    if (!takeBudget(member.client.positions, at, 1000, 10)) return fail('RATE_LIMITED');
    if (member.line.seats.has(member.id)) return fail('PASSENGER_POSITION');
    const {x, y = 0, z, vehicleId = null} = message;
    if (![x, y, z].every(n => Number.isFinite(n) && Math.abs(n) <= 10_000_000) ||
        (vehicleId !== null && !vehicleSpec(vehicleId))) return fail('INVALID_POSITION');
    const line = member.line;
    const prevPos = member.position;
    const changedVehicle = Boolean(prevPos) && prevPos.vehicleId !== vehicleId;
    const isInitialOrTeleport = !prevPos || ((x - prevPos.x) * (x - prevPos.x) + (z - prevPos.z) * (z - prevPos.z) > 64 * 64);
    member.position = {x, y, z, vehicleId};
    const updates = [];
    const selfResult = setPosition(member, member.position);
    if (selfResult.changed) updates.push({member, posChanged: selfResult.posChanged, cellChanged: selfResult.cellChanged});
    if (changedVehicle) clearCarpool(member, false);
    for (const [passengerId, seat] of line.seats) {
      const passenger = line.members.get(passengerId);
      if (seat.driverId === member.id && passenger.client) {
        const passengerResult = setPosition(passenger, passenger.position);
        if (passengerResult.changed) updates.push({member: passenger, posChanged: passengerResult.posChanged, cellChanged: passengerResult.cellChanged});
      }
    }
    let leftShop = false;
    if (member.shop && (vehicleId || !isNearNoodleShop(member.position, member.shop.id))) {
      leaveShop(member);
      leftShop = true;
    }
    if (changedVehicle || leftShop) {
      refresh(line, {immediate: true});
      return ok;
    }
    if (!updates.length) return ok;
    const immediate = aoiFlushIntervalMs === 0;
    const dirtyClients = immediate ? new Set() : null;
    for (let i = 0; i < updates.length; i++) {
      const {member: updated, posChanged, cellChanged} = updates[i];
      if (posChanged && updated.client && (cellChanged || !line.grid.canSkipSelfDiff(updated.id))) {
        markFullDirty(updated.client);
        if (immediate) dirtyClients.add(updated.client);
        else if (isInitialOrTeleport && updated === member) {
          pendingAoi.delete(updated.client);
          flush(updated.client, true);
        } else queueAoi(updated.client);
      }
      line.grid.forEachAffectedObserver(updated.id, observerId => {
        const obs = line.members.get(observerId);
        if (obs?.client) {
          if (cellChanged) markFullDirty(obs.client);
          else markActorDirty(obs.client, updated.id);
          if (immediate) dirtyClients.add(obs.client);
          else queueAoi(obs.client);
        }
      });
      for (const pinnedId of pins(updated)) {
        if (pinnedId === updated.id) continue;
        const obs = line.members.get(pinnedId);
        if (obs?.client) {
          if (cellChanged) markFullDirty(obs.client);
          else markActorDirty(obs.client, updated.id);
          if (immediate) dirtyClients.add(obs.client);
          else queueAoi(obs.client);
        }
      }
    }
    if (immediate) {
      if (dirtyClients.size === 1) {
        for (const c of dirtyClients) flush(c, true);
      } else if (dirtyClients.size > 1) {
        for (const m of line.members.values()) {
          if (m.client && dirtyClients.has(m.client)) flush(m.client, true);
        }
      }
    }
    return ok;
  }

  function chat(member, message, at) {
    if (mutes.has(member.owner)) return fail('MUTED');
    if (!takeBudget(member.client.chats, at, 5000, 3)) return fail('RATE_LIMITED');
    if (typeof message.text !== 'string' || !message.text.trim() || Buffer.byteLength(message.text) > 512 ||
        /[\u0000-\u001f\u007f]/u.test(message.text)) return fail('INVALID_CHAT');
    const event = {type: 'chat', actorId: member.id, text: message.text.trim()};
    for (const target of member.line.members.values()) {
      if (member.line.grid.isSubscribed(target.id, member.id)) {
        flushClientAoiBeforeEvent(target.client);
        send(target.client, event);
      }
    }
    return ok;
  }

  function canBoard(passenger, driver) {
    const a = passenger?.position, b = driver?.position;
    return passenger && driver && passenger !== driver && passenger.client && driver.client &&
      a && b && !a.vehicleId && !passenger.line.seats.has(passenger.id) &&
      vehicleSpec(b.vehicleId)?.rideFeel.passengerCapacity &&
      Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= CARPOOL_BOARD_RANGE;
  }

  function carpool(member, message, at) {
    const {line, id} = member;
    if (message.type === 'carpool_alight') {
      line.invites.delete(id);
      alight(line, id);
      refresh(line, {immediate: true});
      return ok;
    }
    if (message.type === 'carpool_board') {
      const driver = line.members.get(message.targetId);
      if (!canBoard(member, driver)) return fail('CARPOOL_UNAVAILABLE');
      const existing = line.invites.get(id);
      if (existing?.expiresAt > at) return fail('CARPOOL_PENDING');
      const invite = {id: randomUUID(), driverId: driver.id, vehicleId: driver.position.vehicleId, expiresAt: at + RESERVE_MS};
      line.invites.set(id, invite);
      send(driver.client, {type: 'carpool_request', passengerId: id, requestId: invite.id});
      return ok;
    }
    const passenger = line.members.get(message.targetId);
    const invite = line.invites.get(passenger?.id);
    if (!invite || invite.id !== message.requestId || invite.driverId !== id || invite.expiresAt <= at ||
        typeof message.accept !== 'boolean') return fail('NO_CARPOOL_REQUEST');
    line.invites.delete(passenger.id);
    if (!message.accept) {
      send(passenger.client, {type: 'carpool_declined', driverId: id});
      return ok;
    }
    if (!canBoard(passenger, member) || invite.vehicleId !== member.position.vehicleId) return fail('CARPOOL_UNAVAILABLE');
    const capacity = vehicleSpec(invite.vehicleId).rideFeel.passengerCapacity;
    const occupied = new Set([...line.seats.values()].filter(seat => seat.driverId === id).map(seat => seat.seatIndex));
    const seatIndex = Array.from({length: capacity}, (_, index) => index).find(index => !occupied.has(index));
    if (seatIndex === undefined) return fail('VEHICLE_FULL');
    const seat = {driverId: id, vehicleId: invite.vehicleId, seatIndex};
    leaveShop(passenger);
    line.seats.set(passenger.id, seat);
    setPosition(passenger, passenger.position);
    publishSeat(line, passenger.id, seat, id);
    refresh(line, {immediate: true});
    return ok;
  }

  function finishOrder(shop, line) {
    const items = shop.pending;
    if (outbox.size + items.length > MAX_RECEIPTS) return fail('NOODLE_RECEIPTS_BUSY');
    try { outbox.add(items); } catch { return fail('OUTBOX_UNAVAILABLE'); }
    shop.pending = null;
    pendingOrder = null;
    shop.order = shop.shift.spawnOrder().order;
    for (const item of items) {
      const client = members.get(item.owner)?.client;
      if (!client) continue;
      client.receipts.add(item.receipt.id);
      flush(client, false);
    }
    publishShop(shop, line);
    if (!shop.participants.size) line.shops.delete(shop.id);
    return ok;
  }

  function noodles(member, message, at) {
    const {line, id} = member;
    const {type, shopId, station, orderId, preparation} = message;
    if (type === 'noodle_leave') {
      leaveShop(member);
      refresh(line, {immediate: true});
      return ok;
    }
    if (line.partition.cityId !== 'changsha' || !NOODLE_SHOPS.some(shop => shop.id === shopId)) return fail('NOODLE_UNSUPPORTED');
    if (!member.position || member.position.vehicleId || line.seats.has(id) || !isNearNoodleShop(member.position, shopId)) {
      return fail('OUT_OF_SHOP_RANGE');
    }
    let shop = line.shops.get(shopId);
    if (shop?.pending) return fail('OUTBOX_UNAVAILABLE');
    if (type === 'noodle_join') {
      if (member.shop === shop && shop) return ok;
      if (shop?.participants.size >= NOODLE_STATIONS.length) return fail('NOODLE_SHIFT_FULL');
      leaveShop(member);
      if (!shop) {
        const shift = createNoodleShopShift({mode: 'lan-coop', shopId, participants: [id]});
        shop = {id: shopId, shift, participants: new Set(), locks: new Map(), contributors: new Map(),
          order: shift.spawnOrder().order, pending: null};
        line.shops.set(shopId, shop);
      } else if (!shop.shift.addParticipant(id)) return fail('NOODLE_SHIFT_FULL');
      shop.participants.add(id);
      member.shop = shop;
      publishShop(shop, line);
      refresh(line, {immediate: true});
      return ok;
    }
    if (!shop || member.shop !== shop) return fail('NOODLE_ACTOR_REQUIRED');
    if (type === 'noodle_claim') {
      const result = shop.shift.lockStation(station, id);
      if (!result.ok) return result;
      shop.locks.set(station, id);
      publishShop(shop, line);
      return ok;
    }
    if (orderId !== shop.order.id || station !== shop.order.nextStation) return fail('NOODLE_WRONG_STEP');
    if (shop.locks.get(station) !== id) return fail(shop.locks.has(station) ? 'NOODLE_STATION_TAKEN' : 'NOODLE_ACTOR_REQUIRED');
    if ((station === 'boil' && preparation !== shop.order.order.noodle) ||
        (station === 'top' && preparation !== shop.order.order.main)) return fail('NOODLE_WRONG_PREPARATION');
    if (station === 'serve' && (pendingOrder || outbox.size > MAX_RECEIPTS - NOODLE_STATIONS.length)) {
      return fail('NOODLE_RECEIPTS_BUSY');
    }
    const result = shop.shift.advanceStep(orderId, station, id);
    if (!result.ok) return result;
    shop.contributors.set(id, member.owner);
    shop.locks.delete(station);
    if (result.event) {
      shop.pending = result.event.receipts.map(receipt => ({receipt, owner: shop.contributors.get(receipt.actorId), expiresAt: at + RECEIPT_MS}));
      pendingOrder = {shop, line};
      shop.contributors.clear();
      return finishOrder(shop, line);
    }
    shop.order = result.order;
    publishShop(shop, line);
    return ok;
  }

  function act(client, message, at) {
    const {member} = client;
    if (Object.hasOwn(message, 'actorId') && message.actorId !== member.id) return fail('ACTOR_MISMATCH');
    switch (message.type) {
      case 'position': return move(member, message, at);
      case 'chat': return chat(member, message, at);
      case 'aoi_resync':
        if (client.blockedAt !== null) return fail('RESYNC_BUSY');
        send(client, {type: 'aoi_reset', lineEpoch: member.line.lineEpoch});
        member.line.grid.resetBaseline(member.id);
        markFullDirty(client);
        flush(client, true);
        return ok;
      case 'carpool_board':
      case 'carpool_reply':
      case 'carpool_alight': return carpool(member, message, at);
      case 'noodle_join':
      case 'noodle_leave':
      case 'noodle_claim':
      case 'noodle_step': return noodles(member, message, at);
      case 'noodle_receipt_ack':
        if (typeof message.receiptId !== 'string') return fail('INVALID_RECEIPT');
        try { outbox.ack(member.owner, message.receiptId); } catch { return fail('OUTBOX_UNAVAILABLE'); }
        return ok;
      default: return fail('UNKNOWN_ACTION');
    }
  }

  function receive(client, raw) {
    if (client.closed) return fail('CONNECTION_CLOSED');
    const at = now();
    if (!client.member && at >= client.deadline) {
      disconnect(client, 'AUTH_TIMEOUT');
      return fail('AUTH_TIMEOUT');
    }
    if (!takeBudget(client.messages, at, 1000, 25)) {
      disconnect(client, 'RATE_LIMITED');
      return fail('RATE_LIMITED');
    }
    const result = readMessage(raw, client.member ? ACTION_BYTES : HANDSHAKE_BYTES);
    if (result.ok && !client.member && result.value.type === 'probe') {
      send(client, {type: 'catalog', cities: [...catalog.keys()]});
      disconnect(client, 'PROBE_COMPLETE');
      return ok;
    }
    const response = result.ok ? (client.member ? act(client, result.value, at) : admit(client, result.value)) : result;
    if (!response.ok) {
      send(client, {type: 'error', code: response.code});
      if (!client.member || response.code === 'MESSAGE_TOO_LARGE') disconnect(client, response.code);
    }
    return response;
  }

  function sweep() {
    const at = now();
    rooms?.sweep(at);
    closeExpiredRooms();
    for (const client of connections) {
      if (!client.member && at >= client.deadline) disconnect(client, 'AUTH_TIMEOUT');
      else if (client.blockedAt !== null && at - client.blockedAt >= STALL_MS) disconnect(client, 'SLOW_CONSUMER');
    }
    for (const member of members.values()) if (!member.client && at >= member.reservedUntil) release(member);
    tickets.sweep(at);
    try { outbox.sweep(at); } catch { /* Keep the saved snapshot and retry on the next sweep. */ }
    if (pendingOrder) finishOrder(pendingOrder.shop, pendingOrder.line);
    for (const partition of partitions.values()) {
      for (const line of partition.lines.values()) {
        for (const [id, invite] of line.invites) if (at >= invite.expiresAt) line.invites.delete(id);
        if (!line.members.size && !line.shops.size) pruneLine(line);
      }
    }
  }

  function closeExpiredRooms() {
    if (!rooms) return;
    const removed = rooms.drainRemoved();
    if (!removed.length) return;
    for (let i = 0; i < removed.length; i++) {
      const partition = partitions.get(managedKey(removed[i]));
      if (!partition) continue;
      for (const line of [...partition.lines.values()]) {
        for (const member of [...line.members.values()]) {
          if (member.client) {
            send(member.client, {type: 'error', code: 'ROOM_EXPIRED'});
            disconnect(member.client, 'ROOM_EXPIRED', false);
          } else release(member);
        }
      }
    }
  }

  const timer = sweepIntervalMs && setInterval(sweep, sweepIntervalMs);
  timer?.unref?.();
  return Object.freeze({
    rooms,
    handleRoomRequest(request) {
      const response = rooms?.handle(request);
      closeExpiredRooms();
      return response;
    },
    open(transport, {roomSubject} = {}) {
      if (typeof transport?.send !== 'function' || typeof transport?.close !== 'function') throw new TypeError('Invalid transport');
      if (closed || connections.size >= maxConnections) {
        const code = closed ? 'GATEWAY_CLOSED' : 'SERVER_FULL';
        try { transport.send(JSON.stringify({v: CITY_PROTOCOL_VERSION, type: 'error', code})); } catch { /* Peer gone. */ }
        try { transport.close(code); } catch { /* Peer gone. */ }
        return fail(code);
      }
      const client = {transport, roomSubject, member: null, deadline: now() + HANDSHAKE_MS, blockedAt: null, closed: false,
        messages: [], positions: [], chats: [], frames: [], reliable: [], receipts: new Set(), queuedBytes: 0,
        dirty: false, fullDirty: false, dirtyActors: new Set()};
      connections.add(client);
      return Object.freeze({ok: true, receive: raw => receive(client, raw),
        drain() {
          if (client.closed) return;
          client.blockedAt = null;
          if (aoiFlushIntervalMs === 0) flush(client, true);
          else {
            flush(client, false);
            if (!client.closed && client.blockedAt === null && client.dirty) queueAoi(client);
          }
        },
        leaveRoom() {
          if (client.member?.line.partition.roomId) disconnect(client, 'ROOM_LEFT', false);
        },
        disconnect: () => disconnect(client, 'DISCONNECTED')});
    },
    moderate(action, actorId) {
      if (!['kick', 'mute', 'unmute', 'ban', 'unban'].includes(action)) return fail('INVALID_MODERATION');
      const member = [...members.values()].find(candidate => candidate.id === actorId);
      // Undo operations use the opaque moderation reference returned by a previous action.
      const owner = member?.owner ?? [...(action === 'unban' ? bans : mutes)].find(value => publicActor(value) === actorId);
      if (!owner) return fail('ACTOR_NOT_FOUND');
      if (action === 'mute') mutes.add(owner);
      if (action === 'unmute') mutes.delete(owner);
      if (action === 'ban') bans.add(owner);
      if (action === 'unban') bans.delete(owner);
      const target = publicActor(owner);
      const event = Object.freeze({at: now(), action, target});
      if (auditEvents.length === MAX_AUDIT_EVENTS) auditEvents.shift();
      auditEvents.push(event);
      try { audit(event); } catch { /* Keep the local record if the log sink is unavailable. */ }
      if (member && (action === 'kick' || action === 'ban')) {
        if (member.client) disconnect(member.client, action === 'ban' ? 'BANNED' : 'KICKED', false);
        else release(member);
      }
      return {...ok, target};
    },
    readAudit: () => [...auditEvents],
    sweep,
    flushPendingAoi,
    drainOutbox: () => outbox.drain(),
    stats: () => ({connections: connections.size, admitted, reserved: members.size - admitted,
      lines: [...partitions.values()].flatMap(partition => [...partition.lines.values()].map(line => ({
        cityId: partition.cityId, networkHash: partition.networkHash, lineId: line.id, members: line.members.size,
      }))), pendingReceipts: outbox.size}),
    close() {
      if (closed) return;
      flushPendingAoi();
      closed = true;
      clearInterval(timer);
      if (aoiTimer !== null) {
        clearTimeout(aoiTimer);
        aoiTimer = null;
      }
      pendingAoi.clear();
      for (const client of connections) disconnect(client, 'GATEWAY_CLOSED', false);
      for (const member of members.values()) release(member);
      outbox.close();
    },
  });
}

// Bind to the host's maintained WebSocket implementation. The host terminates TLS
// and supplies a no-server WebSocketServer with compression disabled.
export function attachCityGateway(server, gateway, {webSocketServer, path = '/city', allowedOrigins = []} = {}) {
  const options = webSocketServer?.options;
  if (!options?.noServer || options.perMessageDeflate !== false || options.maxPayload !== HANDSHAKE_BYTES) {
    throw new TypeError('Configure WebSocketServer for bounded city frames');
  }
  const origins = new Set(allowedOrigins);
  function upgrade(request, socket, head) {
    if (request.url !== path) return;
    if (request.headers.origin !== undefined && !origins.has(request.headers.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, ws => {
      const codes = {SERVER_FULL: 1013, SLOW_CONSUMER: 1013, GATEWAY_CLOSED: 1001, MESSAGE_TOO_LARGE: 1009};
      const client = gateway.open({
        send(text) {
          ws.send(text, {binary: false, compress: false}, error => {
            if (error) client.disconnect?.();
            else client.drain?.();
          });
          return false;
        },
        close(code) {
          if (code === 'SLOW_CONSUMER' || code === 'TRANSPORT_ERROR') ws.terminate();
          else ws.close(codes[code] ?? 1008, code);
        },
      });
      ws.once('error', () => client.disconnect?.());
      ws.once('close', () => client.disconnect?.());
      if (client.ok) ws.on('message', (data, isBinary) => {
        if (isBinary) {
          ws.close(1003, 'TEXT_REQUIRED');
          client.disconnect();
        } else client.receive(data);
      });
    });
  }
  server.on('upgrade', upgrade);
  return () => server.off('upgrade', upgrade);
}
