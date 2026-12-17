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
  const rooms = new Map(), requests = new Map(), invites = new Map(), passcodes = new Map(), grants = new Map();
  const budgets = new Map();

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

  function takeBudget(key, limit) {
    const at = now();
    const times = budgets.get(key) ?? [];
    while (times.length && at - times[0] >= minute) times.shift();
    if (times.length >= limit || (!budgets.has(key) && budgets.size >= 4096)) return false;
    times.push(at);
    budgets.set(key, times);
    return true;
  }

  function remove(room) {
    rooms.delete(room.id);
    requests.set(room.requestKey, {removedAt: now()});
    invites.delete(room.inviteHash);
    passcodes.delete(room.passcodeHash);
    for (const grant of room.grants.values()) grants.delete(grant.key);
  }

  function sweep(at = now()) {
    for (const room of rooms.values()) {
      const {active} = occupancy(room.id);
      if (at >= room.expiresAt || (!active && at >= room.idleSince + idleMs)) remove(room);
      else if (active) room.idleSince = at;
    }
    for (const [key, grant] of grants) {
      if (at >= grant.expiresAt) {
        grants.delete(key);
        rooms.get(grant.roomId)?.grants.delete(grant.requestKey);
      }
    }
    for (const [key, times] of budgets) if (at - times.at(-1) >= minute) budgets.delete(key);
    for (const [key, room] of requests) if (at - room.removedAt >= 20 * minute) requests.delete(key);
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
    const {active, total} = occupancy(room.id);
    return {roomId: room.id, cityId: room.cityId, packVersion: room.packVersion, networkHash: room.networkHash,
      spawnChoice: room.spawnChoice, count: active, capacity, full: total >= capacity, expiresAt: room.expiresAt};
  }

  function create(body, subject) {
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
    let room = requests.get(requestKey);
    const ownerTokenFor = id => derive('owner', id, subject);
    if (room) {
      if (room.removedAt !== undefined) return result(404, 'ROOM_EXPIRED');
      if ([cityId, packVersion, networkHash, spawnChoice].some((value, index) =>
        value !== [room.cityId, room.packVersion, room.networkHash, room.spawnChoice][index])) {
        return result(409, 'ROOM_REQUEST_CONFLICT');
      }
    } else {
      if (!createEnabled) return result(503, 'ROOM_UNAVAILABLE');
      if (rooms.size >= maxRooms || requests.size >= maxRooms + 4096 || !takeBudget('create:' + owner, 8)) {
        return result(429, 'ROOM_LIMIT');
      }
      const id = randomBytes(16).toString('base64url');
      const at = now();
      room = {id, owner, ownerHash: hash(ownerTokenFor(id)), requestKey, cityId, packVersion, networkHash,
        spawnChoice, expiresAt: at + maxAgeMs, idleSince: at, inviteVersion: 0, generation: 0, grants: new Map()};
      rotate(room, 'both');
      rooms.set(id, room);
      requests.set(requestKey, room);
    }
    return {...success({...status(room), inviteId: inviteValue(room), passcode: passcodeValue(room),
      ownerToken: ownerTokenFor(room.id)}, 201), subject};
  }

  function redeem(body, subject) {
    const {inviteId, passcode, requestId} = body;
    if (typeof requestId !== 'string' || !idPattern.test(requestId) || (inviteId === undefined) === (passcode === undefined) ||
        (inviteId !== undefined ? !isInviteId(inviteId) : !isRoomPasscode(passcode))) {
      return result(400, 'INVALID_ROOM_INVITATION');
    }
    subject ??= derive('redeem-session', requestId);
    const room = inviteId !== undefined ? invites.get(hash(inviteId)) : passcodes.get(hash(passcode));
    if (!room) return result(404, 'ROOM_EXPIRED');
    const owner = hash(subject);
    const requestKey = hash(JSON.stringify([owner, requestId]));
    let grant = room.grants.get(requestKey);
    if (grant?.used) return result(409, 'ADMISSION_USED');
    const {total, subjects} = occupancy(room.id);
    if (total >= capacity && !subjects?.has(owner)) return result(409, 'ROOM_FULL');
    if (!grant) {
      if (room.grants.size >= 128 || !takeBudget('redeem:' + owner, 16)) return result(429, 'ROOM_LIMIT');
      grant = {roomId: room.id, generation: room.generation, owner, requestKey,
        nonce: randomBytes(16).toString('base64url'), expiresAt: now() + minute, used: false};
      room.grants.set(requestKey, grant);
    }
    const admission = derive('admission', audience, room.id, grant.generation, subject, requestId, grant.nonce);
    grant.key = hash(admission);
    grants.set(grant.key, grant);
    return {...success({...status(room), admission, admissionExpiresAt: grant.expiresAt}), subject};
  }

  return {
    cookieSubject: session,
    issueSession,
    sweep,
    isOpen: id => rooms.has(id),
    touch(id) {
      const room = rooms.get(id);
      if (room) room.idleSince = now();
    },
    inspect({admission, cityId, packVersion, networkHash}, subject) {
      sweep();
      const grant = typeof admission === 'string' && idPattern.test(admission) ? grants.get(hash(admission)) : null;
      const room = grant && rooms.get(grant.roomId);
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
      sweep();
      if (!takeBudget('peer:' + peer, 60)) return result(429, 'ROOM_LIMIT');
      if (method === 'POST' && (!body || Object.getPrototypeOf(body) !== Object.prototype)) {
        return result(400, 'INVALID_ROOM_REQUEST');
      }
      if (method === 'POST' && path === '/api/rooms') return create(body, subject);
      if (method === 'POST' && path === '/api/rooms/redeem') return redeem(body, subject);
      const match = roomPath.exec(path);
      if (!match) return result(404, 'ROOM_NOT_FOUND');
      const room = rooms.get(match[1]);
      if (!room) return result(404, 'ROOM_EXPIRED');
      if (!subject || room.owner !== hash(subject) || !/^Bearer [\w-]{43}$/.test(authorization ?? '') ||
          !timingSafeEqual(Buffer.from(room.ownerHash), Buffer.from(hash(authorization.slice(7))))) {
        return result(403, 'ROOM_OWNER_REQUIRED');
      }
      if (!match[2] && method === 'GET') return success(status(room));
      if (!match[2] && method === 'DELETE') {
        remove(room);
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
