import {createHash, createHmac, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';
import {isInviteId, isRoomPasscode, ROOM_PASSCODE_ALPHABET} from '../../src/room-invitation.mjs';

const minute = 60_000;
const idPattern = /^[A-Za-z0-9_-]{22,64}$/;
const roomPath = /^\/api\/rooms\/([A-Za-z0-9_-]{22})(\/rotate)?$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const result = (status, code) => ({status, body: {code}});
const success = (body, status = 200) => ({status, body});

export function createManagedRooms({
  audience, catalog, now = Date.now, maxRooms = 128, capacity = 8, idleMs = 20 * minute,
  maxAgeMs = 24 * 60 * minute, createEnabled = true, occupancy = () => ({active: 0, total: 0}),
} = {}) {
  if (!audience || !(catalog instanceof Map) ||
      ![maxRooms, capacity, idleMs, maxAgeMs].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new TypeError('Invalid managed room configuration');
  }
  const secret = randomBytes(32);
  const derive = (...parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest('base64url');
  const rooms = new Map(), requests = new Map(), removedRequests = new Map();
  const invites = new Map(), passcodes = new Map(), grants = new Map();
  const budgets = new Map();
  const recentlyRemoved = [];
  const PERIODIC_SWEEP_MS = 5_000;
  let lastSweepAt = now();
  let grantsOrdered = true, lastGrantExpiry = -Infinity;
  let budgetsOrdered = true, lastBudgetAt = -Infinity;
  let removedOrdered = true, lastRemovedAt = -Infinity;

  function session(cookie, cookieName) {
    const pairs = (cookie ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(cookieName + '='));
    if (pairs.length !== 1) return undefined;
    const [subject, expiry, signature, extra] = pairs[0].slice(cookieName.length + 1).split('.');
    if (extra !== undefined || !idPattern.test(subject) || !/^\d{10,16}$/.test(expiry) ||
        now() >= Number(expiry) || !/^[\w-]{43}$/.test(signature)) return undefined;
    const expected = derive('session', subject, expiry);
    return timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ? subject : undefined;
  }

  function issueSession(subject) {
    const expiry = String(now() + 24 * 60 * minute);
    return [subject, expiry, derive('session', subject, expiry)].join('.');
  }

  function sweepBudgets(at) {
    if (budgetsOrdered) {
      for (const [k, times] of budgets) {
        if (at - times[times.length - 1] < minute) break;
        budgets.delete(k);
      }
    } else {
      for (const [k, times] of budgets) if (at - times[times.length - 1] >= minute) budgets.delete(k);
      if (!budgets.size) { budgetsOrdered = true; lastBudgetAt = -Infinity; }
    }
  }

  function takeBudget(key, limit, at = now()) {
    const times = budgets.get(key);
    if (times) {
      while (times.length && at - times[0] >= minute) times.shift();
      if (times.length >= limit) return false;
      times.push(at);
      if (budgetsOrdered && at < lastBudgetAt) budgetsOrdered = false;
      else lastBudgetAt = at;
      budgets.delete(key);
      budgets.set(key, times);
      return true;
    }
    if (budgets.size >= 4096) {
      sweepBudgets(at);
      if (budgets.size >= 4096) return false;
    }
    if (budgetsOrdered && at < lastBudgetAt) budgetsOrdered = false;
    else lastBudgetAt = at;
    budgets.set(key, [at]);
    return true;
  }

  function remove(room, at = now()) {
    rooms.delete(room.id);
    requests.delete(room.requestKey);
    if (removedOrdered && at < lastRemovedAt) removedOrdered = false;
    else lastRemovedAt = at;
    removedRequests.delete(room.requestKey);
    removedRequests.set(room.requestKey, at);
    invites.delete(room.inviteHash);
    passcodes.delete(room.passcodeHash);
    for (const grant of room.grants.values()) grants.delete(grant.key);
    recentlyRemoved.push(room.id);
  }

  function checkRoom(room, at) {
    if (!room) return null;
    const {active} = occupancy(room.id, {needSubjects: false});
    if (at >= room.expiresAt || (!active && at >= room.idleSince + idleMs)) {
      remove(room, at);
      return null;
    }
    if (active) room.idleSince = at;
    return room;
  }

  function checkGrant(grant, at) {
    if (!grant) return null;
    if (at >= grant.expiresAt) {
      grants.delete(grant.key);
      rooms.get(grant.roomId)?.grants.delete(grant.requestKey);
      return null;
    }
    return grant;
  }

  function sweep(at = now()) {
    lastSweepAt = at;
    for (const room of rooms.values()) {
      const {active} = occupancy(room.id, {needSubjects: false});
      if (at >= room.expiresAt || (!active && at >= room.idleSince + idleMs)) remove(room, at);
      else if (active) room.idleSince = at;
    }
    if (grantsOrdered) {
      for (const [key, grant] of grants) {
        if (grant.expiresAt > at) break;
        grants.delete(key);
        rooms.get(grant.roomId)?.grants.delete(grant.requestKey);
      }
    } else {
      for (const [key, grant] of grants) {
        if (at >= grant.expiresAt) {
          grants.delete(key);
          rooms.get(grant.roomId)?.grants.delete(grant.requestKey);
        }
      }
      if (!grants.size) { grantsOrdered = true; lastGrantExpiry = -Infinity; }
    }
    sweepBudgets(at);
    if (removedOrdered) {
      for (const [key, removedAt] of removedRequests) {
        if (at - removedAt < 20 * minute) break;
        removedRequests.delete(key);
      }
    } else {
      for (const [key, removedAt] of removedRequests) {
        if (at - removedAt >= 20 * minute) removedRequests.delete(key);
      }
      if (!removedRequests.size) { removedOrdered = true; lastRemovedAt = -Infinity; }
    }
  }

  function inviteValue(room) {
    return Buffer.from(derive('invite', room.id, room.inviteVersion), 'base64url').subarray(0, 16).toString('base64url');
  }

  function passcodeValue(room) {
    const bytes = Buffer.from(derive('passcode', room.id, room.codeVersion), 'base64url');
    return [...bytes.subarray(0, 6)].map(value => ROOM_PASSCODE_ALPHABET[value % ROOM_PASSCODE_ALPHABET.length]).join('');
  }

  function rotate(room, kind) {
    if (kind !== 'passcode') {
      invites.delete(room.inviteHash);
      room.inviteVersion++;
      room.inviteHash = hash(inviteValue(room));
      invites.set(room.inviteHash, room);
    }
    if (kind !== 'invite') {
      const previous = room.passcodeHash;
      do {
        room.codeVersion = randomInt(2 ** 48 - 1);
        room.passcodeHash = hash(passcodeValue(room));
      } while (passcodes.has(room.passcodeHash));
      passcodes.delete(previous);
      passcodes.set(room.passcodeHash, room);
    }
    room.generation++;
    for (const grant of room.grants.values()) grants.delete(grant.key);
    room.grants.clear();
  }

  function status(room) {
    const {active, total} = occupancy(room.id, {needSubjects: false});
    return {roomId: room.id, cityId: room.cityId, packVersion: room.packVersion, networkHash: room.networkHash,
      spawnChoice: room.spawnChoice, count: active, capacity, full: total >= capacity, expiresAt: room.expiresAt};
  }

  function create(body, subject, at) {
    const {requestId, cityId, packVersion, networkHash, spawnChoice = null} = body;
    if (typeof requestId !== 'string' || !idPattern.test(requestId) ||
        (spawnChoice !== null && (typeof spawnChoice !== 'string' || !/^[a-z0-9-]{1,64}$/.test(spawnChoice)))) {
      return result(400, 'INVALID_ROOM_REQUEST');
    }
    if (catalog.get(cityId)?.get(packVersion) !== networkHash || typeof networkHash !== 'string') {
      return result(409, 'PACK_MISMATCH');
    }
    subject ??= derive('create-session', requestId);
    const owner = hash(subject);
    const requestKey = hash(JSON.stringify([owner, requestId]));
    const removedAt = removedRequests.get(requestKey);
    if (removedAt !== undefined) {
      if (at - removedAt < 20 * minute) return result(404, 'ROOM_EXPIRED');
      removedRequests.delete(requestKey);
    }
    let room = requests.get(requestKey);
    if (room) {
      room = checkRoom(room, at);
      if (!room) return result(404, 'ROOM_EXPIRED');
    }
    const ownerTokenFor = id => derive('owner', id, subject);
    if (room) {
      if ([cityId, packVersion, networkHash, spawnChoice].some((value, index) =>
        value !== [room.cityId, room.packVersion, room.networkHash, room.spawnChoice][index])) {
        return result(409, 'ROOM_REQUEST_CONFLICT');
      }
    } else {
      if (!createEnabled) return result(503, 'ROOM_UNAVAILABLE');
      if (rooms.size >= maxRooms || requests.size + removedRequests.size >= maxRooms + 4096) sweep(at);
      if (rooms.size >= maxRooms || requests.size + removedRequests.size >= maxRooms + 4096 || !takeBudget('create:' + owner, 8, at)) {
        return result(429, 'ROOM_LIMIT');
      }
      const id = randomBytes(16).toString('base64url');
      room = {id, owner, ownerHash: hash(ownerTokenFor(id)), requestKey, cityId, packVersion, networkHash,
        spawnChoice, expiresAt: at + maxAgeMs, idleSince: at, inviteVersion: 0, generation: 0, grants: new Map()};
      rotate(room, 'both');
      rooms.set(id, room);
      requests.set(requestKey, room);
    }
    return {...success({...status(room), inviteId: inviteValue(room), passcode: passcodeValue(room),
      ownerToken: ownerTokenFor(room.id)}, 201), subject};
  }

  function redeem(body, subject, at) {
    const {inviteId, passcode, requestId} = body;
    if (typeof requestId !== 'string' || !idPattern.test(requestId) || (inviteId === undefined) === (passcode === undefined) ||
        (inviteId !== undefined ? !isInviteId(inviteId) : !isRoomPasscode(passcode))) {
      return result(400, 'INVALID_ROOM_INVITATION');
    }
    subject ??= derive('redeem-session', requestId);
    const room = checkRoom(inviteId !== undefined ? invites.get(hash(inviteId)) : passcodes.get(hash(passcode)), at);
    if (!room) return result(404, 'ROOM_EXPIRED');
    const owner = hash(subject);
    const requestKey = hash(JSON.stringify([owner, requestId]));
    let grant = checkGrant(room.grants.get(requestKey), at);
    if (grant?.used) return result(409, 'ADMISSION_USED');
    const {total, subjects} = occupancy(room.id);
    if (total >= capacity && !subjects?.has(owner)) return result(409, 'ROOM_FULL');
    let isNewGrant = false;
    if (!grant) {
      if (room.grants.size >= 128) {
        for (const [rk, candidate] of room.grants) {
          if (at >= candidate.expiresAt) {
            room.grants.delete(rk);
            grants.delete(candidate.key);
          }
        }
      }
      if (room.grants.size >= 128 || !takeBudget('redeem:' + owner, 16, at)) return result(429, 'ROOM_LIMIT');
      grant = {roomId: room.id, generation: room.generation, owner, requestKey,
        nonce: randomBytes(16).toString('base64url'), expiresAt: at + minute, used: false};
      room.grants.set(requestKey, grant);
      isNewGrant = true;
    }
    const admission = derive('admission', audience, room.id, grant.generation, subject, requestId, grant.nonce);
    grant.key = hash(admission);
    if (isNewGrant) {
      if (grantsOrdered && grant.expiresAt < lastGrantExpiry) grantsOrdered = false;
      else lastGrantExpiry = grant.expiresAt;
    }
    grants.set(grant.key, grant);
    return {...success({...status(room), admission, admissionExpiresAt: grant.expiresAt}), subject};
  }

  return {
    cookieSubject: session,
    issueSession,
    sweep,
    drainRemoved() {
      if (!recentlyRemoved.length) return [];
      return recentlyRemoved.splice(0, recentlyRemoved.length);
    },
    isOpen: id => rooms.has(id),
    touch(id) {
      const room = rooms.get(id);
      if (room) room.idleSince = now();
    },
    inspect({admission, cityId, packVersion, networkHash}, subject) {
      const at = now();
      const grant = typeof admission === 'string' && idPattern.test(admission) ? checkGrant(grants.get(hash(admission)), at) : null;
      const room = grant && checkRoom(rooms.get(grant.roomId), at);
      if (!subject || !room || grant.owner !== hash(subject) || grant.generation !== room.generation) {
        return {code: 'ROOM_EXPIRED'};
      }
      if (grant.used) return {code: 'ADMISSION_USED'};
      if (room.cityId !== cityId || room.packVersion !== packVersion || room.networkHash !== networkHash) {
        return {code: 'PACK_MISMATCH'};
      }
      return {roomId: room.id, owner: grant.owner, capacity, consume: () => { grant.used = true; }};
    },
    handle({method, path, body, subject, peer, authorization}) {
      const at = now();
      if (at - lastSweepAt >= PERIODIC_SWEEP_MS) sweep(at);
      if (!takeBudget('peer:' + peer, 60, at)) return result(429, 'ROOM_LIMIT');
      if (method === 'POST' && (!body || Object.getPrototypeOf(body) !== Object.prototype)) {
        return result(400, 'INVALID_ROOM_REQUEST');
      }
      if (method === 'POST' && path === '/api/rooms') return create(body, subject, at);
      if (method === 'POST' && path === '/api/rooms/redeem') return redeem(body, subject, at);
      const match = roomPath.exec(path);
      if (!match) return result(404, 'ROOM_NOT_FOUND');
      const room = checkRoom(rooms.get(match[1]), at);
      if (!room) return result(404, 'ROOM_EXPIRED');
      if (!subject || room.owner !== hash(subject) || !/^Bearer [\w-]{43}$/.test(authorization ?? '') ||
          !timingSafeEqual(Buffer.from(room.ownerHash), Buffer.from(hash(authorization.slice(7))))) {
        return result(403, 'ROOM_OWNER_REQUIRED');
      }
      if (!match[2] && method === 'GET') return success(status(room));
      if (!match[2] && method === 'DELETE') {
        remove(room, at);
        return success({ok: true});
      }
      if (match[2] && method === 'POST') {
        const kind = body.kind ?? 'both';
        if (!['both', 'invite', 'passcode'].includes(kind)) return result(400, 'INVALID_ROOM_REQUEST');
        rotate(room, kind);
        return success({...status(room), inviteId: inviteValue(room), passcode: passcodeValue(room)});
      }
      return result(405, 'ROOM_METHOD_NOT_ALLOWED');
    },
  };
}
