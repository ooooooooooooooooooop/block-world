import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { attachRoomServer, startRoomServer } from '../server/room-server.mjs';
import {
  COOP_CAPABILITY,
  MAX_PAYLOAD_BYTES,
  RIDE_CAPABILITY,
  SOCIAL_CAPABILITY,
} from '../server/room-protocol.mjs';
import { connectCity } from '../src/online-client.mjs';

function makeMaskedClientFrame(message) {
  const payload = Buffer.from(JSON.stringify(message));
  const mask = randomBytes(4);
  const headerLength = payload.length < 126 ? 2 : 4;
  const framed = Buffer.allocUnsafe(headerLength + 4 + payload.length);
  framed[0] = 0x81;
  framed[1] = 0x80 | (headerLength === 2 ? payload.length : 126);
  if (headerLength === 4) framed.writeUInt16BE(payload.length, 2);
  mask.copy(framed, headerLength);
  for (let i = 0; i < payload.length; i++) framed[headerLength + 4 + i] = payload[i] ^ mask[i % 4];
  return framed;
}

function decodeServerFrame(buffer) {
  assert.ok(Buffer.isBuffer(buffer) && buffer.length >= 2, 'expected framed Buffer');
  const opcode = buffer[0] & 0x0f;
  const fin = Boolean(buffer[0] & 0x80);
  const masked = Boolean(buffer[1] & 0x80);
  assert.equal(fin, true);
  assert.equal(masked, false);
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    length = buffer.readUInt16BE(2);
    offset = 4;
  }
  assert.equal(buffer.length, offset + length);
  const payload = buffer.subarray(offset);
  if (opcode === 1) return { opcode, json: JSON.parse(payload.toString('utf8')), payloadLength: length };
  if (opcode === 8) return { opcode, code: payload.length >= 2 ? payload.readUInt16BE(0) : null };
  return { opcode, payload };
}

class MockSocket extends EventEmitter {
  writable = true;
  writableLength = 0;
  destroyed = false;
  writes = [];
  endedFrames = [];
  write(chunk) {
    if (Buffer.isBuffer(chunk)) this.writes.push(chunk);
    return true;
  }
  end(chunk) {
    if (Buffer.isBuffer(chunk)) this.endedFrames.push(chunk);
    this.writable = false;
    queueMicrotask(() => this.destroy());
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.writable = false;
    this.emit('close');
  }
}

function upgradeRequest() {
  return {
    method: 'GET',
    headers: {
      upgrade: 'websocket',
      connection: 'Upgrade',
      'sec-websocket-version': '13',
      'sec-websocket-key': randomBytes(16).toString('base64'),
    },
  };
}

function setupMockRoom(t, peerConfigs) {
  const server = new EventEmitter();
  let time = 1000;
  const rooms = attachRoomServer(server, { now: () => time });
  t.after(() => {
    rooms.disconnect();
    server.emit('close');
  });
  const peers = peerConfigs.map((cfg, index) => {
    const socket = new MockSocket();
    server.emit('upgrade', upgradeRequest(), socket, Buffer.alloc(0));
    socket.emit('data', makeMaskedClientFrame({
      v: 1,
      type: 'join',
      roomCode: 'PREF01',
      name: `Peer${index}`,
      avatar: 'rider',
      social: SOCIAL_CAPABILITY,
      ride: RIDE_CAPABILITY,
      ...cfg,
    }));
    const welcome = decodeServerFrame(socket.writes[0]).json;
    assert.equal(welcome.type, 'welcome');
    return { socket, peerId: welcome.peerId, coop: Boolean(cfg.coop) };
  });
  for (const peer of peers) peer.socket.writes.length = 0;
  return {
    peers,
    advance(ms = 100) { time += ms; },
    sendFrom(peer, msg) {
      peer.socket.emit('data', makeMaskedClientFrame(msg));
    },
  };
}

test('room-server pre-frames broadcasts once per wire variant with mixed coop & legacy parity', t => {
  const { peers, sendFrom } = setupMockRoom(t, [
    { coop: COOP_CAPABILITY }, // 0: sender
    { coop: COOP_CAPABILITY }, // 1: coop recipient
    { coop: COOP_CAPABILITY }, // 2: coop recipient
    {},                        // 3: legacy recipient
    {},                        // 4: legacy recipient
    {},                        // 5: legacy recipient
  ]);
  const [sender, coop1, coop2, legacy1, legacy2, legacy3] = peers;
  const recipients = [coop1, coop2, legacy1, legacy2, legacy3];

  const origStringify = JSON.stringify;
  let stringifyCalls = 0;
  t.after(() => { JSON.stringify = origStringify; });

  // 1) Normal walk peer_state: 1 wire variant shared across all 5 recipients (coop + legacy)
  const walkState = { v: 1, type: 'state', seq: 1, x: 12, y: 0, z: -8, yaw: 0.25, mode: 'walk', heldItem: null };
  const walkFrame = makeMaskedClientFrame(walkState);
  stringifyCalls = 0;
  JSON.stringify = (...args) => { stringifyCalls++; return origStringify(...args); };
  sender.socket.emit('data', walkFrame);
  JSON.stringify = origStringify;

  assert.equal(stringifyCalls, 1, 'normal peer_state should stringify exactly once for all 5 recipients');
  assert.equal(sender.socket.writes.length, 0);
  const sharedWalkBuf = coop1.socket.writes[0];
  for (const recipient of recipients) {
    assert.equal(recipient.socket.writes.length, 1);
    assert.equal(recipient.socket.writes[0], sharedWalkBuf, 'all recipients must reuse the exact same framed Buffer');
    assert.deepEqual(decodeServerFrame(recipient.socket.writes[0]).json, {
      ...walkState,
      type: 'peer_state',
      peerId: sender.peerId,
    });
    recipient.socket.writes.length = 0;
  }

  // 2) Coop-only vehicle (luxury-sedan): at most 2 wire variants (coop keeps ride, legacy gets ride: null)
  const sedanState = {
    v: 1, type: 'state', seq: 2, x: 18, y: 0, z: -4, yaw: 1.1,
    mode: 'bike', heldItem: null, ride: { kind: 'luxury-sedan' },
  };
  const sedanFrame = makeMaskedClientFrame(sedanState);
  stringifyCalls = 0;
  JSON.stringify = (...args) => { stringifyCalls++; return origStringify(...args); };
  sender.socket.emit('data', sedanFrame);
  JSON.stringify = origStringify;

  assert.equal(stringifyCalls, 2, 'mixed coop/legacy peer_state should stringify at most twice');
  const coopBuf = coop1.socket.writes[0];
  const legacyBuf = legacy1.socket.writes[0];
  assert.notEqual(coopBuf, legacyBuf);
  assert.equal(coop2.socket.writes[0], coopBuf, 'coop recipients must share the coop framed Buffer');
  assert.equal(legacy2.socket.writes[0], legacyBuf, 'legacy recipients must share the legacy framed Buffer');
  assert.equal(legacy3.socket.writes[0], legacyBuf, 'legacy recipients must share the legacy framed Buffer');
  assert.equal(decodeServerFrame(coopBuf).json.ride?.kind, 'luxury-sedan');
  assert.equal(decodeServerFrame(legacyBuf).json.ride, null);
  for (const peer of peers) peer.socket.writes.length = 0;

  // 3) Social includeSelf broadcast (sit): 1 framed Buffer reused across all 6 peers including sender
  const sitFrame = makeMaskedClientFrame({ v: 1, type: 'sit', seatId: 'wuyi-tea:stool:0' });
  stringifyCalls = 0;
  JSON.stringify = (...args) => { stringifyCalls++; return origStringify(...args); };
  sender.socket.emit('data', sitFrame);
  JSON.stringify = origStringify;

  assert.equal(stringifyCalls, 1, 'includeSelf social broadcast should stringify once');
  const sitBuf = sender.socket.writes[0];
  for (const peer of peers) {
    assert.equal(peer.socket.writes.length, 1);
    assert.equal(peer.socket.writes[0], sitBuf);
    assert.deepEqual(decodeServerFrame(peer.socket.writes[0]).json, {
      v: 1,
      type: 'peer_sit',
      peerId: sender.peerId,
      seatId: 'wuyi-tea:stool:0',
    });
  }
  sendFrom(sender, { v: 1, type: 'stand', seatId: 'wuyi-tea:stool:0' });
});

test('room-server preserves 1009 oversize close for every recipient and 64KiB backpressure destroy guard', t => {
  // Part 1: Backpressure guard (socket.writableLength > 64 * 1024 destroys only the slow recipient)
  {
    const { peers, sendFrom } = setupMockRoom(t, [
      { coop: COOP_CAPABILITY },
      { coop: COOP_CAPABILITY },
      { coop: COOP_CAPABILITY },
    ]);
    const [sender, healthy, slow] = peers;
    slow.socket.writableLength = 64 * 1024 + 1;

    sendFrom(sender, { v: 1, type: 'state', seq: 1, x: 5, y: 0, z: 5, yaw: 0, mode: 'walk', heldItem: null });

    assert.equal(slow.socket.destroyed, true, 'slow recipient exceeding 64KiB writableLength must be destroyed');
    assert.equal(slow.socket.writes.length, 0, 'slow recipient must not receive new write');
    assert.equal(healthy.socket.destroyed, false, 'healthy recipient must remain connected');
    // Healthy receives peer_state, plus peer_leave when slow disconnects
    assert.equal(decodeServerFrame(healthy.socket.writes[0]).json.type, 'peer_state');
  }

  // Part 2: Oversize broadcast (> MAX_PAYLOAD_BYTES, including > 65535 bytes) closes EVERY recipient with 1009
  for (const oversizeBytes of [MAX_PAYLOAD_BYTES + 1, 70_000]) {
    const { peers } = setupMockRoom(t, [
      { coop: COOP_CAPABILITY },
      { coop: COOP_CAPABILITY },
      { coop: COOP_CAPABILITY },
    ]);
    const [sender, r1, r2] = peers;
    const stateFrame = makeMaskedClientFrame({
      v: 1, type: 'state', seq: 1, x: 1, y: 0, z: 2, yaw: 0, mode: 'walk', heldItem: null,
    });

    const origStringify = JSON.stringify;
    let calls = 0;
    JSON.stringify = (value, ...rest) => {
      if (value && typeof value === 'object' && value.type === 'peer_state') {
        calls++;
        return '"' + 'x'.repeat(oversizeBytes - 2) + '"';
      }
      return origStringify(value, ...rest);
    };
    try {
      sender.socket.emit('data', stateFrame);
    } finally {
      JSON.stringify = origStringify;
    }

    assert.equal(calls, 1, 'oversize broadcast should still encode only once before closing recipients');
    for (const recipient of [r1, r2]) {
      assert.equal(recipient.socket.writes.length, 0, 'oversize broadcast must not write a text frame');
      assert.equal(recipient.socket.endedFrames.length, 1, 'every recipient must receive a close frame');
      assert.deepEqual(decodeServerFrame(recipient.socket.endedFrames[0]), { opcode: 8, code: 1009 });
    }
  }
});

test('room-server live WebSocket parity for mixed coop & legacy peers across <126 and >=126 byte frames', async t => {
  const server = await startRoomServer();
  t.after(server.close);
  async function join(extra = {}) {
    const socket = new WebSocket(server.url);
    const messages = [];
    socket.addEventListener('message', event => messages.push(JSON.parse(event.data)));
    await once(socket, 'open');
    t.after(() => socket.close());
    socket.send(JSON.stringify({ v: 1, type: 'join', roomCode: 'LIVE01', name: '湘', avatar: 'rider', ...extra }));
    const next = async () => {
      for (let i = 0; i < 200 && !messages.length; i++) await delay(5);
      assert.ok(messages.length, 'expected WebSocket message');
      return messages.shift();
    };
    const welcome = await next();
    assert.equal(welcome.type, 'welcome');
    return { socket, welcome, next };
  }

  const sender = await join({ coop: COOP_CAPABILITY, ride: RIDE_CAPABILITY });
  const coopPeer = await join({ coop: COOP_CAPABILITY, ride: RIDE_CAPABILITY });
  await sender.next();
  const legacyPeer = await join();
  await sender.next();
  await coopPeer.next();

  // Short frame (<126 bytes): pose
  sender.socket.send(JSON.stringify({ v: 1, type: 'pose', poseId: 'wave' }));
  assert.deepEqual(await coopPeer.next(), { v: 1, type: 'peer_pose', peerId: sender.welcome.peerId, poseId: 'wave' });
  assert.deepEqual(await legacyPeer.next(), { v: 1, type: 'peer_pose', peerId: sender.welcome.peerId, poseId: 'wave' });

  // Extended frame (>=126 bytes): peer_state with coop-only vehicle
  sender.socket.send(JSON.stringify({
    v: 1, type: 'state', seq: 1, x: 1024.5, y: 12.25, z: -512.75, yaw: 0.75,
    mode: 'bike', heldItem: 'tofu-cup', ride: { kind: 'luxury-sedan' },
  }));
  const coopMsg = await coopPeer.next();
  const legacyMsg = await legacyPeer.next();
  assert.equal(coopMsg.type, 'peer_state');
  assert.equal(coopMsg.ride?.kind, 'luxury-sedan');
  assert.equal(legacyMsg.type, 'peer_state');
  assert.equal(legacyMsg.ride, null);
});

function installMockCityWebSocket(t) {
  const OriginalWebSocket = globalThis.WebSocket;
  const instances = [];
  class MockWebSocket {
    readyState = 0;
    bufferedAmount = 0;
    sent = [];
    closedWith = [];
    constructor(url) {
      this.url = String(url);
      instances.push(this);
    }
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    admit(city, extra = {}) {
      this.onmessage?.({
        data: JSON.stringify({
          v: 2,
          type: 'welcome',
          cityId: city.id,
          packVersion: city.packVersion,
          networkHash: city.networkHash,
          lineId: 1,
          lineEpoch: 'epoch-1',
          ...extra,
        }),
      });
    }
    send(raw) {
      this.sent.push(JSON.parse(raw));
    }
    close(code) {
      this.closedWith.push(code);
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.();
    }
    positions() {
      return this.sent.filter(msg => msg.type === 'position');
    }
  }
  globalThis.WebSocket = MockWebSocket;
  t.after(() => { globalThis.WebSocket = OriginalWebSocket; });
  return { instances };
}

const testCity = { id: 'changsha', packVersion: '1.0.0', networkHash: 'ab'.repeat(32) };

function openCityConnection(wsFixture) {
  const messages = [];
  let closedCount = 0;
  const conn = connectCity({
    endpoint: 'ws://127.0.0.1:4181/city',
    confirmedHost: '127.0.0.1:4181',
    city: testCity,
    onMessage: msg => messages.push(msg),
    onClose: () => { closedCount++; },
  });
  const ws = wsFixture.instances.at(-1);
  return { conn, ws, messages, get closedCount() { return closedCount; } };
}

test('connectCity.position() sends initial {0,0,0,null}, deduplicates <15s, and emits 15s keepalive when stationary', t => {
  const fixture = installMockCityWebSocket(t);
  const { conn, ws } = openCityConnection(fixture);
  t.after(() => conn.close());

  // Ignored before admission
  conn.position(0, { x: 0, y: 0, z: 0, ride: null });
  assert.equal(ws.positions().length, 0);

  ws.open();
  ws.admit(testCity);

  // 1) Initial {0, 0, 0, null} MUST ALWAYS be sent immediately after admission
  conn.position(0, { x: 0, y: 0, z: 0, ride: null });
  assert.deepEqual(ws.positions(), [
    { v: 2, type: 'position', x: 0, y: 0, z: 0, vehicleId: null },
  ]);

  // 2) Identical stationary ticks < 15_000 ms are suppressed
  for (const at of [115, 230, 500, 1_000, 5_000, 10_000, 14_999]) {
    conn.position(at, { x: 0, y: 0, z: 0, ride: null });
  }
  assert.equal(ws.positions().length, 1);

  // 3) Stationary keepalive fires at >= 15_000 ms
  conn.position(15_000, { x: 0, y: 0, z: 0, ride: null });
  assert.equal(ws.positions().length, 2);

  // 4) Next <15s suppressed again, then next keepalive at 30_000 ms
  conn.position(29_999, { x: 0, y: 0, z: 0, ride: null });
  assert.equal(ws.positions().length, 2);
  conn.position(30_000, { x: 0, y: 0, z: 0, ride: null });
  assert.equal(ws.positions().length, 3);

  // 5) Fresh 60s @ 60 FPS stationary simulation emits exactly 5 frames (0s, 15s, 30s, 45s, 60s)
  const sim = openCityConnection(fixture);
  t.after(() => sim.conn.close());
  sim.ws.open();
  sim.ws.admit(testCity);
  for (let frame = 0; frame <= 3600; frame++) {
    sim.conn.position((frame * 1000) / 60, { x: 100, y: 12, z: -50, ride: { kind: 'bike', lean: frame * 0.001 } });
  }
  assert.equal(sim.ws.positions().length, 5, '60s stationary at 60 FPS must emit initial + 4 keepalives = 5 frames');
  assert.ok(sim.ws.positions().every(msg => msg.x === 100 && msg.y === 12 && msg.z === -50 && msg.vehicleId === 'bike'));
});

test('connectCity.position() sends immediately on x/y/z or ride/vehicle change on the 115ms cadence', t => {
  const fixture = installMockCityWebSocket(t);
  const { conn, ws } = openCityConnection(fixture);
  t.after(() => conn.close());
  ws.open();
  ws.admit(testCity);

  conn.position(0, { x: 10, y: 2, z: -5, ride: null });
  assert.equal(ws.positions().length, 1);

  // Throttled under 115ms even if moving
  conn.position(114, { x: 11, y: 2, z: -5, ride: null });
  assert.equal(ws.positions().length, 1);

  // x changed at 115ms
  conn.position(115, { x: 11, y: 2, z: -5, ride: null });
  assert.equal(ws.positions().length, 2);
  assert.equal(ws.positions().at(-1).x, 11);

  // y changed at 230ms
  conn.position(230, { x: 11, y: 2.5, z: -5, ride: null });
  assert.equal(ws.positions().length, 3);
  assert.equal(ws.positions().at(-1).y, 2.5);

  // z changed at 345ms
  conn.position(345, { x: 11, y: 2.5, z: -4, ride: null });
  assert.equal(ws.positions().length, 4);
  assert.equal(ws.positions().at(-1).z, -4);

  // ride mounted at 460ms (same x, y, z)
  conn.position(460, { x: 11, y: 2.5, z: -4, ride: { kind: 'bike' } });
  assert.equal(ws.positions().length, 5);
  assert.equal(ws.positions().at(-1).vehicleId, 'bike');

  // ride switched at 575ms (same x, y, z)
  conn.position(575, { x: 11, y: 2.5, z: -4, ride: { kind: 'scooter' } });
  assert.equal(ws.positions().length, 6);
  assert.equal(ws.positions().at(-1).vehicleId, 'scooter');

  // ride dismounted at 690ms (same x, y, z)
  conn.position(690, { x: 11, y: 2.5, z: -4, ride: null });
  assert.equal(ws.positions().length, 7);
  assert.equal(ws.positions().at(-1).vehicleId, null);

  // Backpressure (bufferedAmount > 4096) does not advance lastSent; sends once drained
  ws.bufferedAmount = 4097;
  conn.position(805, { x: 12, y: 2.5, z: -4, ride: null });
  assert.equal(ws.positions().length, 7);
  ws.bufferedAmount = 0;
  conn.position(820, { x: 12, y: 2.5, z: -4, ride: null });
  assert.equal(ws.positions().length, 8);
  assert.equal(ws.positions().at(-1).x, 12);
});

test('connectCity.position() resets lastSent on close and reconnect so identical initial position is sent', t => {
  const fixture = installMockCityWebSocket(t);

  // First session sends {0, 0, 0, null} and suppresses duplicate
  const first = openCityConnection(fixture);
  first.ws.open();
  first.ws.admit(testCity);
  first.conn.position(1000, { x: 0, y: 0, z: 0, ride: null });
  first.conn.position(1200, { x: 0, y: 0, z: 0, ride: null });
  assert.equal(first.ws.positions().length, 1);

  // Close first session; further calls are ignored
  first.ws.close(1006);
  assert.equal(first.closedCount, 1);
  first.conn.position(1400, { x: 0, y: 0, z: 0, ride: null });
  assert.equal(first.ws.positions().length, 1);

  // Reconnect with a new connectCity() call: identical {0, 0, 0, null} MUST be sent immediately
  const second = openCityConnection(fixture);
  t.after(() => second.conn.close());
  second.ws.open();
  second.ws.admit(testCity);
  second.conn.position(1500, { x: 0, y: 0, z: 0, ride: null });
  assert.deepEqual(second.ws.positions(), [
    { v: 2, type: 'position', x: 0, y: 0, z: 0, vehicleId: null },
  ]);

  // Simulate an onopen/re-welcome cycle on the same connection closure: lastSent must reset
  second.ws.close(1006);
  second.ws.open();
  second.ws.admit(testCity);
  second.conn.position(1600, { x: 0, y: 0, z: 0, ride: null });
  assert.equal(second.ws.positions().length, 2);
});
