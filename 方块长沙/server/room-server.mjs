import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { FISHING_SNAPSHOT_TTL_MS, GIFT_INVITE_MS, MAX_PAYLOAD_BYTES, MAX_ROOM_PEERS,
  CARPOOL_BOARD_RANGE, COOP_ACTIONS, COOP_CAPABILITY, NOODLE_ROOM_SHOP,
  PARTY_ACTIONS, PARTY_CAPABILITY, PARTY_LOBBY_TTL_MS, PARTY_MAX_RUN_MS, PARTY_MAX_SUBMISSIONS,
  RIDE_CAPABILITY, RIDE_CHALLENGE_ACTIONS, RIDE_HORN_COOLDOWN_MS, RIDE_SNAPSHOT_TTL_MS,
  PROTOCOL_VERSION, SOCIAL_CAPABILITY, legacyRoomState, noodleReceiptProtocolOK, staticRideDisplay,
  validateClientMessage } from './room-protocol.mjs';
import { createSeatOccupancy } from '../src/place-interactions.mjs';
import { DELIVERY_ROUTES } from '../src/delivery-routes.mjs';
import { createRideChallengeRoutes, createRideChallenges, deliveryRideRoutes } from '../src/ride-challenge.mjs';
import { createNoodleShopShift, isNearNoodleShop, NOODLE_STATIONS } from '../src/noodle-shop.mjs';
import { vehicleSpec } from '../src/vehicle-contract.mjs';

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const guid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const NOODLE_RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_NOODLE_RECEIPTS = 4096;

function frame(opcode, payload) {
  const headerLength = payload.length < 126 ? 2 : 4;
  const framed = Buffer.allocUnsafe(headerLength + payload.length);
  framed[0] = 0x80 | opcode;
  framed[1] = headerLength === 2 ? payload.length : 126;
  if (headerLength === 4) framed.writeUInt16BE(payload.length, 2);
  payload.copy(framed, headerLength);
  return framed;
}

function encodeTextFrame(message) {
  const payload = Buffer.from(JSON.stringify(message));
  const payloadLength = payload.length;
  return {
    framed: payloadLength > MAX_PAYLOAD_BYTES ? null : frame(1, payload),
    payloadLength,
  };
}

function sendToPeers(peers, message, shouldSend) {
  let encoded = null;
  for (const peer of peers) {
    if (!shouldSend(peer)) continue;
    if (peer.sendFrame) {
      encoded ??= encodeTextFrame(message);
      peer.sendFrame(encoded.framed, encoded.payloadLength);
    } else {
      peer.send(message);
    }
  }
}

function attachTransport(socket, onText) {
  let pending = Buffer.alloc(0);
  let fragments = null;
  let size = 0;
  let stopped = false;
  let closeDeadline;
  let awaitingPong = false;
  const arrivals = [];
  const writeFramed = framed => {
    if (socket.writableLength > 64 * 1024) socket.destroy();
    else if (!stopped && socket.writable) socket.write(framed);
  };
  const write = (opcode, payload) => writeFramed(frame(opcode, payload));
  function stop() {
    stopped = true;
    pending = Buffer.alloc(0);
    fragments = null;
    size = 0;
  }
  socket.once('close', () => {
    stop();
    clearTimeout(closeDeadline);
    clearInterval(heartbeat);
  });
  const heartbeat = setInterval(() => {
    if (awaitingPong) return socket.destroy();
    awaitingPong = true;
    write(9, Buffer.alloc(0));
  }, 15_000);
  heartbeat.unref();
  function finish(payload) {
    if (stopped) return;
    stop();
    closeDeadline = setTimeout(() => socket.destroy(), 1000);
    socket.end(frame(8, payload));
  }
  function close(code) {
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code);
    finish(payload);
  }
  function consume(chunk) {
    if (stopped) return;
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (!stopped && pending.length >= 2) {
      const [flags, lengthByte] = pending;
      const fin = Boolean(flags & 128);
      const opcode = flags & 15;
      let length = lengthByte & 127;
      let offset = 2;
      if ((flags & 112) || !(lengthByte & 128)) return close(1002);
      if (opcode >= 8 && (!fin || length > 125)) return close(1002);
      if (length === 127) return close(1009);
      if (length === 126) {
        if (pending.length < 4) return;
        length = pending.readUInt16BE(2);
        if (length < 126) return close(1002);
        offset = 4;
      }
      if (opcode < 8 && size + length > MAX_PAYLOAD_BYTES) return close(1009);
      const end = offset + 4 + length;
      if (pending.length < end) return;
      const mask = pending.subarray(offset, offset + 4);
      const payload = pending.subarray(offset + 4, end);
      pending = pending.subarray(end);
      for (let i = 0; i < length; i++) payload[i] ^= mask[i % 4];
      if (opcode === 8) {
        if (length === 1) return close(1002);
        if (length >= 2) {
          const code = payload.readUInt16BE();
          if (!(code >= 3000 && code < 5000) &&
              !(code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code))) return close(1002);
          try { decoder.decode(payload.subarray(2)); } catch { return close(1007); }
        }
        return finish(payload);
      }
      // Charge every frame, including control and empty fragments, against a sliding window.
      const now = performance.now();
      while (arrivals.length && now - arrivals[0] >= 1000) arrivals.shift();
      if (arrivals.length >= 25) return close(1008);
      arrivals.push(now);
      if (opcode === 9) { write(10, payload); continue; }
      if (opcode === 10) { if (!length) awaitingPong = false; continue; }
      if (opcode === 2) return close(1003);
      if (opcode !== (fragments ? 0 : 1)) return close(1002);
      fragments ??= [];
      // Copy only used bytes so a fragment cannot retain an entire TCP chunk.
      if (length) fragments.push(Buffer.from(payload));
      size += length;
      if (!fin) continue;
      let text;
      try { text = decoder.decode(Buffer.concat(fragments, size)); } catch { return close(1007); }
      fragments = null;
      size = 0;
      onText(text);
    }
  }
  function sendFrame(framed, payloadLength) {
    if (payloadLength > MAX_PAYLOAD_BYTES) return close(1009);
    writeFramed(framed);
  }
  socket.on('data', consume);
  return { consume, close, sendFrame, send(message) {
    const { framed, payloadLength } = encodeTextFrame(message);
    sendFrame(framed, payloadLength);
  } };
}

function acceptOrigin(origin, allowed) {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) return false;
    return allowed ? allowed.has(origin) : ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch { return false; }
}

function createRoomCoop(members, now, receipts) {
  let shift, order = null;
  const participants = new Set(), locks = new Map(), carpools = new Map();
  const nearShop = state => state?.mode === 'walk' && isNearNoodleShop(state, NOODLE_ROOM_SHOP);
  const rideId = state => state?.mode === 'bike' ? state.ride?.kind ?? 'bike' : null;
  function sendNoodles(peer) {
    peer.send({v: PROTOCOL_VERSION, type: 'noodle_state', participants: [...participants],
      locks: Object.fromEntries(locks), order});
  }
  function publishNoodles() {
    sendToPeers(
      members.values(),
      {v: PROTOCOL_VERSION, type: 'noodle_state', participants: [...participants],
        locks: Object.fromEntries(locks), order},
      peer => peer.member.coop,
    );
  }
  function leaveShop(id) {
    if (!participants.delete(id)) return;
    shift.removeParticipant(id);
    for (const [station, actorId] of locks) if (actorId === id) locks.delete(station);
    publishNoodles();
  }
  function noodleAction(id, message) {
    const {type, station, orderId, preparation} = message;
    if (!members.get(id).receivesNoodleReceipts) return 'NOODLE_UNSUPPORTED';
    if (type === 'noodle_leave') return leaveShop(id);
    if (!nearShop(members.get(id).state) || carpools.has(id)) return 'OUT_OF_SHOP_RANGE';
    if (type === 'noodle_join') {
      if (participants.has(id)) return;
      if (participants.size >= NOODLE_STATIONS.length) return 'NOODLE_SHIFT_FULL';
      if (shift) shift.addParticipant(id);
      else shift = createNoodleShopShift({mode: 'lan-coop', shopId: NOODLE_ROOM_SHOP, participants: [id]});
      participants.add(id);
      order ??= shift.spawnOrder().order;
      return publishNoodles();
    }
    if (!participants.has(id)) return 'NOODLE_ACTOR_REQUIRED';
    if (type === 'noodle_claim') {
      const result = shift.lockStation(station, id);
      if (!result.ok) return result.code;
      if (locks.get(station) === id) return;
      locks.set(station, id);
      return publishNoodles();
    }
    if (orderId !== order?.id || station !== order.nextStation) return 'NOODLE_WRONG_STEP';
    if (locks.get(station) !== id) return locks.has(station) ? 'NOODLE_STATION_TAKEN' : 'NOODLE_ACTOR_REQUIRED';
    if (station === 'boil' && preparation !== order.order.noodle ||
        station === 'top' && preparation !== order.order.main) return 'NOODLE_WRONG_PREPARATION';
    if (station === 'serve' && !receipts.hasCapacity()) return 'NOODLE_RECEIPTS_BUSY';
    const result = shift.advanceStep(orderId, station, id);
    if (!result.ok) return result.code;
    locks.delete(station);
    if (result.event) {
      for (const receipt of result.event.receipts) receipts.enqueue(receipt, members.get(receipt.actorId));
      order = shift.spawnOrder().order;
    } else order = result.order;
    publishNoodles();
  }
  function publishCarpool(seat) {
    sendToPeers(members.values(), seat, peer => peer.member.coop);
  }
  function alight(id) {
    if (carpools.delete(id)) publishCarpool({v: 1, type: 'carpool_state', peerId: id, driverId: null});
  }
  function carpoolAction(id, {type, targetId}, seated) {
    if (type === 'carpool_alight') return alight(id);
    const passenger = members.get(id), driver = members.get(targetId), at = now();
    if (!passenger.state || passenger.state.mode !== 'walk' || seated || at - passenger.stateAt >= 1000) {
      return 'CARPOOL_WALK_REQUIRED';
    }
    if (carpools.has(id)) return 'CARPOOL_WALK_REQUIRED';
    const vehicleId = driver && rideId(driver.state);
    if (!vehicleId || !driver.member.coop || targetId === id || carpools.has(targetId) ||
        at - driver.stateAt >= 1000) return 'CARPOOL_DRIVER_REQUIRED';
    const capacity = vehicleSpec(vehicleId).rideFeel.passengerCapacity;
    if (!capacity) return 'NO_PASSENGER_SEAT';
    const {x, y, z} = passenger.state;
    if (Math.hypot(x - driver.state.x, y - driver.state.y, z - driver.state.z) > CARPOOL_BOARD_RANGE) {
      return 'CARPOOL_OUT_OF_RANGE';
    }
    const occupied = new Set([...carpools.values()].filter(seat => seat.driverId === targetId).map(seat => seat.seatIndex));
    const seatIndex = Array.from({length: capacity}, (_, index) => index).find(index => !occupied.has(index));
    if (seatIndex === undefined) return 'VEHICLE_FULL';
    const seat = {v: 1, type: 'carpool_state', peerId: id, driverId: targetId, vehicleId, seatIndex};
    carpools.set(id, seat);
    leaveShop(id);
    publishCarpool(seat);
  }
  return {
    isPassenger: id => carpools.has(id),
    act(id, message, seated) {
      return message.type.startsWith('noodle_') ? noodleAction(id, message) : carpoolAction(id, message, seated);
    },
    sync(id, state) {
      if (!nearShop(state)) leaveShop(id);
      if (state?.mode !== 'walk') alight(id);
      for (const [actorId, seat] of carpools) {
        if (seat.driverId === id && seat.vehicleId !== rideId(state)) alight(actorId);
      }
    },
    welcome(peer) {
      if (shift) sendNoodles(peer);
      for (const seat of carpools.values()) peer.send(seat);
    },
  };
}

function scooterRunScore(durationMs, mode, elapsedMs, trickScore) {
  if (mode === 'time') return Math.max(1, PARTY_MAX_RUN_MS - elapsedMs);
  if (mode === 'trick') return trickScore;
  return trickScore + Math.max(0, Math.round((durationMs - elapsedMs) / 100));
}

function compareScooterRun(mode, a, b) {
  if (mode === 'time') return (a.elapsedMs - b.elapsedMs) || (b.trickScore - a.trickScore);
  if (mode === 'trick') return (b.trickScore - a.trickScore) || (a.elapsedMs - b.elapsedMs);
  return (b.score - a.score) || (a.elapsedMs - b.elapsedMs) || (b.trickScore - a.trickScore);
}

function comparePeerId(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function fitPartyMessage(message) {
  if (Buffer.byteLength(JSON.stringify(message)) <= MAX_PAYLOAD_BYTES) return message;
  const trimmed = {
    ...message,
    leaderboard: message.leaderboard.map(row => {
      if (row.fishId === undefined) return row;
      const {fishId: _omit, ...rest} = row;
      return rest;
    }),
  };
  while (trimmed.leaderboard.length && Buffer.byteLength(JSON.stringify(trimmed)) > MAX_PAYLOAD_BYTES) {
    trimmed.leaderboard.pop();
  }
  return trimmed;
}

export function createRoomParty({members, now = () => performance.now(), newId = randomUUID}) {
  let seq = 0;
  let current = null;

  function rankEntries(event) {
    const rows = [...event.entries.values()];
    if (event.kind === 'fishing_contest') {
      rows.sort((a, b) => (b.bestG - a.bestG) || (b.totalG - a.totalG) || (b.catches - a.catches) ||
        comparePeerId(a.peerId, b.peerId));
      return rows.map(({peerId, bestG, totalG, catches, fishId}) => ({
        peerId, bestG, totalG, catches, ...(fishId !== undefined && {fishId}),
      }));
    }
    rows.sort((a, b) => {
      if ((a.runs > 0) !== (b.runs > 0)) return a.runs > 0 ? -1 : 1;
      if (a.runs === 0) return comparePeerId(a.peerId, b.peerId);
      return compareScooterRun(event.mode,
        {elapsedMs: a.bestMs, trickScore: a.trick, score: a.score},
        {elapsedMs: b.bestMs, trickScore: b.trick, score: b.score}) ||
        (b.runs - a.runs) || comparePeerId(a.peerId, b.peerId);
    });
    return rows.map(({peerId, bestMs, trick, score, runs}) => ({peerId, bestMs, trick, score, runs}));
  }

  function snapshot(event, at, {status = event.status, hostId = event.hostId, reason} = {}) {
    const leaderboard = rankEntries(event);
    const hasActivity = row => event.kind === 'fishing_contest' ? row.catches > 0 : row.runs > 0;
    const winnerId = status === 'settled' && leaderboard.length && hasActivity(leaderboard[0])
      ? leaderboard[0].peerId : null;
    const remainingMs = status === 'active' || status === 'lobby' ? Math.max(0, Math.ceil(event.deadline - at)) : 0;
    return fitPartyMessage({
      v: PROTOCOL_VERSION,
      type: 'party_state',
      seq: seq++,
      eventId: event.id,
      kind: event.kind,
      status,
      hostId,
      ante: event.ante,
      durationMs: event.durationMs,
      remainingMs,
      winnerId,
      ...(event.mode !== undefined && {mode: event.mode}),
      ...(event.routeId !== undefined && {routeId: event.routeId}),
      ...(reason !== undefined && {reason}),
      leaderboard,
    });
  }

  function publish(message) {
    sendToPeers(members.values(), message, peer => peer.member?.party);
  }

  function newEntry(kind, peerId) {
    return kind === 'fishing_contest'
      ? {peerId, bestG: 0, totalG: 0, catches: 0, fishId: undefined}
      : {peerId, bestMs: null, trick: 0, score: 0, runs: 0};
  }

  function finish(event, status, reason, at, hostId = event.hostId) {
    if (current === event) current = null;
    const message = snapshot(event, at, {status, hostId, reason});
    publish(message);
    return message;
  }

  function sweep(at = now()) {
    if (!current || at < current.deadline) return null;
    return current.status === 'active'
      ? finish(current, 'settled', 'timeout', at)
      : finish(current, 'cancelled', 'lobby_expired', at);
  }

  function removeParticipant(peerId, at) {
    if (!current || !current.entries.has(peerId)) return;
    const wasHost = current.hostId === peerId;
    current.entries.delete(peerId);
    if (current.entries.size === 0) {
      finish(current, 'cancelled', wasHost ? 'host_left' : 'empty', at, null);
      return;
    }
    if (wasHost) current.hostId = current.entries.keys().next().value;
    publish(snapshot(current, at));
  }

  function act(peerId, message) {
    const at = now();
    sweep(at);
    const {type} = message;
    if (type === 'party_create') {
      if (current) return 'PARTY_ALREADY_ACTIVE';
      const id = 'pe-' + String(newId()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12);
      const status = message.autoStart ? 'active' : 'lobby';
      const event = {
        id,
        kind: message.kind,
        status,
        hostId: peerId,
        ante: message.ante,
        durationMs: message.durationMs,
        mode: message.mode,
        routeId: message.routeId,
        createdAt: at,
        startedAt: message.autoStart ? at : null,
        deadline: message.autoStart ? at + message.durationMs : at + PARTY_LOBBY_TTL_MS,
        entries: new Map([[peerId, newEntry(message.kind, peerId)]]),
        seenIds: new Set(),
      };
      current = event;
      publish(snapshot(event, at));
      return null;
    }
    if (!current || current.id !== message.eventId) return 'PARTY_NOT_FOUND';
    if (type === 'party_join') {
      if (current.entries.has(peerId)) return 'PARTY_ALREADY_JOINED';
      if (current.entries.size >= MAX_ROOM_PEERS) return 'PARTY_FULL';
      current.entries.set(peerId, newEntry(current.kind, peerId));
      publish(snapshot(current, at));
      return null;
    }
    if (type === 'party_leave') {
      if (!current.entries.has(peerId)) return 'PARTY_NOT_JOINED';
      removeParticipant(peerId, at);
      return null;
    }
    if (type === 'party_start') {
      if (current.hostId !== peerId) return 'PARTY_NOT_HOST';
      if (current.status !== 'lobby') return 'PARTY_INVALID_STATE';
      current.status = 'active';
      current.startedAt = at;
      current.deadline = at + current.durationMs;
      publish(snapshot(current, at));
      return null;
    }
    if (type === 'party_cancel') {
      if (current.hostId !== peerId) return 'PARTY_NOT_HOST';
      finish(current, 'cancelled', 'host_cancelled', at);
      return null;
    }
    if (type === 'party_fish_catch') {
      if (current.kind !== 'fishing_contest') return 'PARTY_WRONG_KIND';
      if (current.status !== 'active') return 'PARTY_INVALID_STATE';
      const entry = current.entries.get(peerId);
      if (!entry) return 'PARTY_NOT_JOINED';
      if (current.seenIds.has(message.catchId)) return 'PARTY_DUPLICATE_SUBMISSION';
      if (current.seenIds.size >= PARTY_MAX_SUBMISSIONS) return 'PARTY_SUBMISSION_LIMIT';
      current.seenIds.add(message.catchId);
      entry.catches += 1;
      entry.totalG += message.weightG;
      if (message.weightG > entry.bestG ||
          (message.weightG === entry.bestG && (!entry.fishId || message.fishId < entry.fishId))) {
        entry.bestG = message.weightG;
        entry.fishId = message.fishId;
      }
      publish(snapshot(current, at));
      return null;
    }
    if (type === 'party_scooter_run') {
      if (current.kind !== 'scooter_contest') return 'PARTY_WRONG_KIND';
      if (current.status !== 'active') return 'PARTY_INVALID_STATE';
      const entry = current.entries.get(peerId);
      if (!entry) return 'PARTY_NOT_JOINED';
      if (current.routeId && (typeof message.routeId !== 'string' || message.routeId !== current.routeId)) {
        return 'PARTY_INVALID_SUBMISSION';
      }
      if (current.seenIds.has(message.runId)) return 'PARTY_DUPLICATE_SUBMISSION';
      if (current.seenIds.size >= PARTY_MAX_SUBMISSIONS) return 'PARTY_SUBMISSION_LIMIT';
      current.seenIds.add(message.runId);
      const score = scooterRunScore(current.durationMs, current.mode, message.elapsedMs, message.trickScore);
      entry.runs += 1;
      if (entry.bestMs === null || compareScooterRun(current.mode,
        {elapsedMs: message.elapsedMs, trickScore: message.trickScore, score},
        {elapsedMs: entry.bestMs, trickScore: entry.trick, score: entry.score}) < 0) {
        entry.bestMs = message.elapsedMs;
        entry.trick = message.trickScore;
        entry.score = score;
      }
      publish(snapshot(current, at));
      return null;
    }
    return 'PARTY_INVALID_SUBMISSION';
  }

  return {
    act,
    sweep,
    drop(peerId) {
      const at = now();
      sweep(at);
      removeParticipant(peerId, at);
    },
    welcome(peer) {
      const at = now();
      sweep(at);
      if (current) peer.send(snapshot(current, at));
    },
    getSnapshot() {
      const at = now();
      sweep(at);
      return current ? snapshot(current, at) : null;
    },
  };
}

export function createNoodleReceiptOutbox(now, {
  maxPending = MAX_PENDING_NOODLE_RECEIPTS,
  ttlMs = NOODLE_RECEIPT_TTL_MS,
} = {}) {
  const pending = new Map();
  function sweep() {
    const at = now();
    for (const [id, {expires}] of pending) {
      if (expires > at) break;
      pending.delete(id);
    }
  }
  return {
    sweep,
    hasCapacity() {
      sweep();
      return pending.size <= maxPending - NOODLE_STATIONS.length;
    },
    enqueue(receipt, peer) {
      const event = {v: PROTOCOL_VERSION, type: 'noodle_receipt', receipt};
      pending.set(receipt.id, {event, expires: now() + ttlMs});
      peer?.send(event);
    },
    resend(peerId, peer) {
      sweep();
      for (const {event} of pending.values()) if (event.receipt.actorId === peerId) peer.send(event);
    },
    acknowledge(peerId, eventId) {
      pending.delete(`${eventId}:${peerId}`);
    },
    size: () => pending.size,
  };
}

export function attachRoomServer(server, { allowedOrigins = null, acceptsUpgrade,
  now = () => performance.now(), rideRoutes = deliveryRideRoutes(DELIVERY_ROUTES) } = {}) {
  const allowed = allowedOrigins === null ? null : new Set(allowedOrigins);
  const rooms = new Map();
  const routes = createRideChallengeRoutes(rideRoutes);
  const sockets = new Set();
  const receipts = createNoodleReceiptOutbox(now);
  let closed = false;
  let sweepTimer = null;
  function stopSweepTimer() {
    if (sweepTimer === null) return;
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
  function ensureSweepTimer() {
    if (sweepTimer !== null || closed || !rooms.size) return;
    sweepTimer = setInterval(() => {
      if (!rooms.size) {
        stopSweepTimer();
        return;
      }
      receipts.sweep();
      for (const room of rooms.values()) {
        room.challenges.sweep();
        room.party.sweep();
      }
    }, 250);
    sweepTimer.unref();
  }
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (!(acceptsUpgrade ? acceptsUpgrade(req) : acceptOrigin(req.headers.origin, allowed))) {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    }
    const key = req.headers['sec-websocket-key'];
    if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket'
        || !req.headers.connection?.toLowerCase().split(/\s*,\s*/).includes('upgrade')
        || req.headers['sec-websocket-version'] !== '13' || !/^[\w+/]{22}==$/.test(key)
        || Buffer.from(key, 'base64').toString('base64') !== key) {
      return socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    }
    const accept = createHash('sha1').update(key + guid).digest('base64');
    const receiptProtocol = req.headers['sec-websocket-protocol']?.split(',').map(value => value.trim())
      .find(noodleReceiptProtocolOK);
    const protocolHeader = receiptProtocol ? `Sec-WebSocket-Protocol: ${receiptProtocol}\r\n` : '';
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      accept + '\r\n' + protocolHeader + '\r\n');
    sockets.add(socket);
    const joinDeadline = setTimeout(() => socket.destroy(), 10000);
    let peerId, room, roomCode, member, seats, challenges, coop, party;
    function broadcast(message, {social = false, ride = false, includeSelf = false} = {}) {
      let defaultEncoded = null;
      let legacyEncoded = null;
      const isPeerState = message.type === 'peer_state';
      for (const [id, peer] of room) {
        if ((includeSelf || id !== peerId) && (!social || peer.member.social) && (!ride || peer.supported)) {
          if (isPeerState && !peer.member.coop) {
            if (!legacyEncoded) {
              const wireMessage = legacyRoomState(message, false);
              legacyEncoded = wireMessage === message
                ? (defaultEncoded ??= encodeTextFrame(message))
                : encodeTextFrame(wireMessage);
            }
            peer.sendFrame(legacyEncoded.framed, legacyEncoded.payloadLength);
          } else {
            defaultEncoded ??= encodeTextFrame(message);
            peer.sendFrame(defaultEncoded.framed, defaultEncoded.payloadLength);
          }
        }
      }
    }
    const error = code => transport.send({ v: 1, type: 'error', code });
    function socialAction(message) {
      if (!member.social) return error('social_unsupported');
      const own = room.get(peerId);
      const {v, type, seatId, targetId, inviteSeq} = message;
      if (type === 'sit' || type === 'stand') {
        if (type === 'sit') {
          if (coop.isPassenger(peerId)) return error('social_unsupported');
          const result = seats.sit(seatId, peerId);
          if (!result.ok) return error('seat_occupied');
          if (result.alreadySeated) return;
        } else {
          if (seats.getActorSeat(peerId)?.seatId !== seatId) return;
          seats.standUp(peerId);
        }
        own.seatInState = undefined;
        return broadcast({v, type: 'peer_' + type, peerId, seatId}, {social: true, includeSelf: true});
      }
      if (type === 'toy' || type === 'wear') {
        return broadcast({v, type: 'peer_' + type, peerId, productId: message.productId}, {social: true});
      }
      const other = room.get(targetId);
      if (targetId === peerId || !other?.member.social) return error('social_unsupported');
      const at = now();
      if (type === 'drink_invite') {
        if (inviteSeq <= own.lastInviteSeq) return;
        own.lastInviteSeq = inviteSeq;
        if (own.invite?.expires > at) return error('drink_pending');
        own.invite = {targetId, inviteSeq, drinkId: message.drinkId, expires: at + GIFT_INVITE_MS};
        return other.send({v, type: 'drink_invite', peerId, inviteSeq, drinkId: message.drinkId});
      }
      const invite = other.invite;
      if (!invite || invite.targetId !== peerId || invite.inviteSeq !== inviteSeq) return;
      other.invite = null;
      if (invite.expires <= at) return;
      const reply = {v, type: 'drink_result', peerId: targetId, targetId: peerId, inviteSeq,
        drinkId: invite.drinkId, accepted: message.accepted};
      sendToPeers([own, other], reply, () => true);
    }
    const transport = attachTransport(socket, text => {
      let message;
      try { message = validateClientMessage(JSON.parse(text)); } catch { /* invalid JSON */ }
      if (!message) return error('invalid_message');
      if (message.type === 'join') {
        if (room) return error('already_joined');
        roomCode = message.roomCode;
        const receivesNoodleReceipts = Boolean(receiptProtocol && message.coop);
        peerId = receivesNoodleReceipts
          ? createHash('sha256').update(`${roomCode}:${receiptProtocol}`).digest('hex').slice(0, 32)
          : randomUUID();
        let entry = rooms.get(roomCode);
        if (!entry) {
          const members = new Map();
          entry = {members, seats: createSeatOccupancy(), coop: createRoomCoop(members, now, receipts),
            party: createRoomParty({members, now, newId: randomUUID}),
            challenges: createRideChallenges({
            routes, now, newId: randomUUID, members,
            publish(event, recipients) {
              let encoded = null;
              for (const [id, peer] of members) {
                if (peer.supported && (!recipients || recipients.includes(id))) {
                  encoded ??= encodeTextFrame(event);
                  peer.sendFrame(encoded.framed, encoded.payloadLength);
                }
              }
            },
          })};
        }
        const {members} = entry;
        if (members.has(peerId)) {
          error('already_joined');
          return transport.close(1008);
        }
        if (members.size >= MAX_ROOM_PEERS) {
          error('room_full');
          return transport.close(1008);
        }
        room = members;
        seats = entry.seats;
        challenges = entry.challenges;
        coop = entry.coop;
        party = entry.party;
        clearTimeout(joinDeadline);
        member = {peerId, name: message.name, avatar: message.avatar, state: null,
          ...(message.social && {social: message.social}), ...(message.ride && {ride: message.ride}),
          ...(message.coop && {coop: message.coop}), ...(message.party && {party: message.party})};
        const at = now();
        const roster = Array.from(room.values(), peer => {
          const {member: latest, fishingAt} = peer;
          const {state} = latest;
          if (!state) return latest;
          const snapshot = {...state};
          if (snapshot.ride) snapshot.ride = staticRideDisplay(snapshot.ride);
          if (snapshot.fishing && at - fishingAt >= FISHING_SNAPSHOT_TTL_MS) {
            snapshot.fishing = null;
            if (snapshot.heldItem === 'fish-trophy') snapshot.heldItem = null;
          }
          return {...latest, state: legacyRoomState(snapshot, member.coop)};
        });
        const welcome = {v: 1, type: 'welcome', peerId, roomCode, peers: [...roster],
          ...(member.social && {social: SOCIAL_CAPABILITY}), ...(member.ride && {ride: RIDE_CAPABILITY}),
          ...(member.coop && {coop: COOP_CAPABILITY}), ...(member.party && {party: PARTY_CAPABILITY})};
        while (Buffer.byteLength(JSON.stringify(welcome)) > MAX_PAYLOAD_BYTES) welcome.peers.pop();
        transport.send(welcome);
        for (const peer of roster.slice(welcome.peers.length)) transport.send({v: 1, type: 'peer_join', ...peer});
        if (member.social) {
          for (const seat of seats.getState().seats) {
            transport.send({v: 1, type: 'peer_sit', peerId: seat.actorId, seatId: seat.seatId});
          }
        }
        if (member.ride) for (const snapshot of challenges.snapshots()) transport.send(snapshot);
        const peer = {member, supported: Boolean(member.ride), receivesNoodleReceipts,
          send: transport.send, sendFrame: transport.sendFrame,
          lastInviteSeq: -1, invite: null, hornSeq: -1, hornAt: -Infinity,
          get state() { return member.state; }};
        room.set(peerId, peer);
        if (member.coop) coop.welcome(peer);
        if (member.party) party.welcome(peer);
        if (receivesNoodleReceipts) receipts.resend(peerId, peer);
        rooms.set(roomCode, entry);
        ensureSweepTimer();
        return broadcast({ v: 1, type: 'peer_join', ...member });
      }
      if (!room) return error('join_required');
      const { v, type, ...fields } = message;
      if (type === 'noodle_receipt_ack') {
        if (room.get(peerId).receivesNoodleReceipts) receipts.acknowledge(peerId, fields.eventId);
        return;
      }
      if (COOP_ACTIONS.includes(type)) {
        if (!member.coop) return error('invalid_message');
        const code = coop.act(peerId, message, Boolean(seats.getActorSeat(peerId)));
        if (code) transport.send({v, type: 'coop_error', action: type, code});
        return;
      }
      if (PARTY_ACTIONS.includes(type)) {
        if (!member.party) {
          transport.send({v, type: 'party_error', action: type, code: 'PARTY_UNSUPPORTED'});
          return;
        }
        const code = party.act(peerId, message);
        if (code) transport.send({v, type: 'party_error', action: type, code});
        return;
      }
      if (RIDE_CHALLENGE_ACTIONS.includes(type)) {
        if (!member.ride || !challenges.act(peerId, message)) return error('ride_challenge_unavailable');
        return;
      }
      if (type === 'ride_horn') {
        const own = room.get(peerId);
        const at = now();
        if (!member.ride || own.state?.mode !== 'bike' || at - own.stateAt >= RIDE_SNAPSHOT_TTL_MS ||
            fields.seq <= own.hornSeq) return;
        own.hornSeq = fields.seq;
        if (at - own.hornAt < RIDE_HORN_COOLDOWN_MS) return;
        own.hornAt = at;
        return broadcast({v, type: 'peer_ride_horn', peerId, seq: fields.seq}, {ride: true});
      }
      if (!['state', 'bubble', 'pose'].includes(type)) return socialAction(message);
      if (type === 'state') {
        const previous = member.state;
        if (previous && fields.seq <= previous.seq) return;
        member.state = fields;
        const own = room.get(peerId);
        own.stateAt = now();
        coop.sync(peerId, fields);
        if (fields.fishing) own.fishingAt = own.stateAt;
        const seatId = seats.getActorSeat(peerId)?.seatId;
        if (seatId && own.seatInState === seatId && fields.mode !== 'sit') {
          seats.standUp(peerId);
          broadcast({v, type: 'peer_stand', peerId, seatId}, {social: true, includeSelf: true});
        }
        own.seatInState = fields.mode === 'sit' ? seatId : undefined;
        challenges.sample(peerId);
      }
      broadcast({ v, type: 'peer_' + type, peerId, ...fields });
    });
    socket.on('end', () => socket.end());
    socket.on('close', () => {
      clearTimeout(joinDeadline);
      sockets.delete(socket);
      if (!room) return;
      seats.standUp(peerId);
      room.delete(peerId);
      coop.sync(peerId, null);
      party.drop(peerId);
      challenges.drop(peerId);
      for (const peer of room.values()) if (peer.invite?.targetId === peerId) peer.invite = null;
      if (room.size) broadcast({ v: 1, type: 'peer_leave', peerId });
      else {
        rooms.delete(roomCode);
        if (!rooms.size) {
          receipts.sweep();
          stopSweepTimer();
        }
      }
    });
    if (head.length) transport.consume(head);
  });
  server.once('close', () => {
    closed = true;
    stopSweepTimer();
  });
  return {
    getRoomCount: () => rooms.size,
    disconnect: () => { for (const socket of sockets) socket.destroy(); },
  };
}

export async function startRoomServer({host = '127.0.0.1', port = 0, ...options} = {}) {
  const server = http.createServer((_req, res) => res.writeHead(404).end());
  const rooms = attachRoomServer(server, options);
  server.listen(port, host);
  await once(server, 'listening');
  const address = server.address();
  return {
    server, port: address.port, url: 'ws://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + address.port,
    getRoomCount: rooms.getRoomCount,
    close: async () => {
      const closed = once(server, 'close');
      server.close();
      rooms.disconnect();
      await closed;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await startRoomServer({
    host: process.env.HOST || '127.0.0.1', port: Number(process.env.PORT ?? 4174),
    allowedOrigins: process.env.ALLOWED_ORIGINS?.split(',').map(origin => origin.trim()),
  });
  console.log('Room server listening at ' + url);
}
