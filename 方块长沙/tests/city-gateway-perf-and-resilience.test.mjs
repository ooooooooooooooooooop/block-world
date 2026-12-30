import assert from 'node:assert/strict';
import {generateKeyPairSync, randomBytes, randomUUID, sign} from 'node:crypto';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import net from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createAoiGrid} from '../server/city/aoi-grid.mjs';
import {createCityGateway, verifyCityTicket} from '../server/city/city-gateway.mjs';
import {createManagedRooms} from '../server/city/managed-rooms.mjs';
import {listenCity} from '../server/city/start-city.mjs';
import {startRoomServer} from '../server/room-server.mjs';
import {createMultiplayerClient, STATE_INTERVAL_MS, STATE_KEEPALIVE_MS} from '../src/multiplayer-client.mjs';
import {NOODLE_SHOPS, NOODLE_STATIONS} from '../src/noodle-shop.mjs';
import * as protocol from '../src/room-protocol.mjs';

const epoch = 1_800_000_000_000;
const expectedAudience = 'wss://city.example.test/city';
const {privateKey, publicKey} = generateKeyPairSync('ed25519');
const publicKeyPem = publicKey.export({type: 'spki', format: 'pem'});
const pack = (cityId = 'changsha', packVersion = '1.0.0', networkHash = 'ab'.repeat(32)) =>
  ({cityId, packVersion, networkHash});
const directory = {changsha: pack()};
const json = value => JSON.stringify({v: 2, ...value});

function makeTicket(overrides = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({alg: 'EdDSA', typ: 'city-ticket+jwt'});
  const payload = encode({
    iss: 'block-world-account', aud: expectedAudience, sub: randomUUID(),
    jti: randomUUID(), exp: epoch / 1000 + 60, cityId: 'changsha', ...overrides,
  });
  return [header, payload, sign(null, Buffer.from(header + '.' + payload), privateKey).toString('base64url')].join('.');
}

function openClient(gateway, fields = {}) {
  const raw = [];
  const messages = [];
  const closed = [];
  const connection = gateway.open({
    send(text) {
      assert.ok(Buffer.byteLength(text) <= 8192);
      raw.push(text);
      messages.push(JSON.parse(text));
      return true;
    },
    close(code) { closed.push(code); },
  });
  const send = (type, payload = {}) => connection.receive(json({type, ...payload}));
  const hello = fields === null || !connection.ok ? connection : send('hello', {...pack(), ...fields});
  return {
    raw, messages, closed, connection, send, hello,
    received: type => messages.filter(m => m.type === type),
    move: (x, z = 0, extra) => send('position', {x, z, ...extra}),
  };
}

function connectRawWs(port, {origin = 'http://127.0.0.1', autoPong = false} = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({host: '127.0.0.1', port});
    const key = randomBytes(16).toString('base64');
    let upgraded = false;
    let buf = Buffer.alloc(0);
    let closed = false;
    let pings = 0;
    const messages = [];
    const listeners = [];

    function writeMasked(opcode, payload) {
      if (closed || !socket.writable) return;
      const mask = randomBytes(4);
      const len = payload.length;
      const hdrLen = len < 126 ? 2 : 4;
      const out = Buffer.allocUnsafe(hdrLen + 4 + len);
      out[0] = 0x80 | opcode;
      if (len < 126) out[1] = 0x80 | len;
      else { out[1] = 0x80 | 126; out.writeUInt16BE(len, 2); }
      mask.copy(out, hdrLen);
      for (let i = 0; i < len; i++) out[hdrLen + 4 + i] = payload[i] ^ mask[i & 3];
      socket.write(out);
    }

    const client = {
      socket,
      messages,
      get pings() { return pings; },
      get closed() { return closed; },
      onMessage(fn) { listeners.push(fn); },
      sendText(text) { writeMasked(1, Buffer.from(text, 'utf8')); },
      sendPong(payload = Buffer.alloc(0)) { writeMasked(10, payload); },
      destroy() { closed = true; socket.destroy(); },
    };

    function parseFrames() {
      let off = 0;
      while (buf.length - off >= 2) {
        const op = buf[off] & 0x0f;
        let len = buf[off + 1] & 0x7f;
        let hdr = 2;
        if (len === 126) {
          if (buf.length - off < 4) break;
          len = buf.readUInt16BE(off + 2);
          hdr = 4;
        }
        if (buf.length - off < hdr + len) break;
        const payload = buf.subarray(off + hdr, off + hdr + len);
        off += hdr + len;
        if (op === 1) {
          const parsed = JSON.parse(payload.toString('utf8'));
          messages.push(parsed);
          for (const fn of listeners) fn(parsed);
        } else if (op === 9) {
          pings++;
          if (autoPong) writeMasked(10, payload);
        } else if (op === 8) {
          closed = true;
        }
      }
      buf = off > 0 ? buf.subarray(off) : buf;
    }

    socket.on('connect', () => {
      socket.write(
        `GET /city HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${origin}\r\n` +
        `Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    socket.on('data', chunk => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const statusLine = buf.subarray(0, idx).toString('utf8').split('\r\n')[0];
        if (!statusLine.startsWith('HTTP/1.1 101')) {
          socket.destroy();
          return reject(new Error(statusLine));
        }
        upgraded = true;
        buf = buf.subarray(idx + 4);
        resolve(client);
      }
      if (buf.length) parseFrames();
    });
    socket.on('close', () => { closed = true; });
    socket.on('error', err => { closed = true; if (!upgraded) reject(err); });
  });
}

async function waitFor(predicate, label, maxMs = 3000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await delay(10);
  }
  assert.fail(label);
}

// ---------------------------------------------------------------------------
// (a) Coalesced AOI tick batching, shared delta JSON, and sub-cell safeRadius
// ---------------------------------------------------------------------------

test('coalesced AOI batching merges multi-peer moves into 1 frame per observer while preserving reliable immediacy and close() flush', async t => {
  let time = epoch;
  const syncGw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, sweepIntervalMs: 0, aoiFlushIntervalMs: 0,
  });
  const batchGw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, sweepIntervalMs: 0, aoiFlushIntervalMs: 80,
  });
  t.after(() => { syncGw.close(); batchGw.close(); });

  const count = 15;
  const syncPeers = Array.from({length: count}, () => openClient(syncGw));
  const batchPeers = Array.from({length: count}, () => openClient(batchGw));

  // Initial placement
  for (let i = 0; i < count; i++) {
    assert.equal(syncPeers[i].move(i * 2, 0).ok, true);
    assert.equal(batchPeers[i].move(i * 2, 0).ok, true);
  }
  // Verify newly arrived peer 14 saw peers 0..13 immediately on spawn (0ms delay),
  // while already-present peer 0 coalesced their arrivals into 1 frame on flushPendingAoi()
  assert.equal(batchPeers[count - 1].received('aoi').length, 1);
  assert.equal(batchPeers[count - 1].received('aoi')[0].enter.length, count - 1);
  assert.equal(batchPeers[0].received('welcome').length, 1);
  assert.equal(batchPeers[0].received('aoi').length, 0);

  batchGw.flushPendingAoi();
  assert.equal(batchPeers[0].received('aoi').length, 1);
  assert.equal(batchPeers[0].received('aoi')[0].enter.length, count - 1);

  // Reliable chat must still deliver immediately without waiting for AOI tick
  assert.equal(batchPeers[0].send('chat', {text: 'hello instant'}).ok, true);
  assert.equal(batchPeers[1].received('chat').length, 1);

  // Now move all 15 peers in one tick
  const syncBefore = syncPeers.reduce((acc, p) => acc + p.received('aoi').length, 0);
  const batchBefore = batchPeers.reduce((acc, p) => acc + p.received('aoi').length, 0);
  for (let i = 0; i < count; i++) {
    assert.equal(syncPeers[i].move(i * 2 + 0.5, 1).ok, true);
    assert.equal(batchPeers[i].move(i * 2 + 0.5, 1).ok, true);
  }
  // Timer automatically flushes within ~80ms
  await waitFor(() => batchPeers[0].received('aoi').length > batchBefore / count, 'expected batched AOI timer flush');
  await delay(30);

  const syncDeltaFrames = syncPeers.reduce((acc, p) => acc + p.received('aoi').length, 0) - syncBefore;
  const batchDeltaFrames = batchPeers.reduce((acc, p) => acc + p.received('aoi').length, 0) - batchBefore;
  assert.equal(syncDeltaFrames, count * (count - 1));
  assert.equal(batchDeltaFrames, count, 'each observer receives exactly 1 coalesced AOI frame per tick');

  // Verify final converged state matches sync ground truth for observer 0
  const applyAoi = frames => {
    const map = new Map();
    for (const f of frames) {
      for (const id of f.leave) map.delete(id);
      for (const item of f.enter) map.set(item.actorId, item.state);
      for (const item of f.delta) map.set(item.actorId, item.state);
    }
    return [...map.values()].sort((a, b) => a.x - b.x);
  };
  assert.deepEqual(applyAoi(batchPeers[0].received('aoi')), applyAoi(syncPeers[0].received('aoi')));

  // Verify close() flushes pending AOI frames cleanly before GATEWAY_CLOSED
  const beforeClose = batchPeers[1].received('aoi').length;
  assert.equal(batchPeers[0].move(0.9, 1).ok, true);
  assert.equal(batchPeers[1].received('aoi').length, beforeClose);
  batchGw.close();
  assert.equal(batchPeers[1].received('aoi').length, beforeClose + 1);
  assert.deepEqual(batchPeers[1].closed, ['GATEWAY_CLOSED']);
  // Ensure no lingering AOI timer fires after close()
  const countAfterClose = batchPeers[1].messages.length;
  await delay(120);
  assert.equal(batchPeers[1].messages.length, countAfterClose);
});

test('coalesced AOI preserves exact ordering for chat, teleport, vehicle change, carpool and noodle transitions', t => {
  let time = epoch;
  const gw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, sweepIntervalMs: 0, aoiFlushIntervalMs: 80,
  });
  t.after(() => gw.close());

  const a = openClient(gw);
  const b = openClient(gw);
  a.move(0, 0);
  b.move(500, 0); // far apart initially
  gw.flushPendingAoi();

  // 1. B teleports >64m next to A -> B immediately receives A's enter frame (0ms delay)
  const bAoiBeforeTeleport = b.received('aoi').length;
  assert.equal(b.move(2, 0).ok, true);
  assert.equal(b.received('aoi').length, bAoiBeforeTeleport + 1);
  assert.deepEqual(b.received('aoi').at(-1).enter.map(e => e.actorId), [a.hello.actorId]);

  // 2. B immediately chats before 80ms tick -> A MUST receive B's AOI enter BEFORE B's chat!
  assert.equal(b.send('chat', {text: 'arrive and talk'}).ok, true);
  const enterIdx = a.messages.findIndex(m => m.type === 'aoi' && m.enter.some(e => e.actorId === b.hello.actorId));
  const chatIdx = a.messages.findIndex(m => m.type === 'chat' && m.actorId === b.hello.actorId);
  assert.ok(enterIdx >= 0, 'A received B enter frame');
  assert.ok(chatIdx > enterIdx, `chat (${chatIdx}) must arrive strictly after AOI enter (${enterIdx})`);

  // 3. Vehicle mount & carpool board/alight flush AOI immediately with carpool_state
  const aAoiBeforeVehicle = a.received('aoi').length;
  assert.equal(b.move(2, 0, {vehicleId: 'hybrid-sedan'}).ok, true);
  assert.ok(a.received('aoi').length > aAoiBeforeVehicle, 'vehicle change flushes AOI immediately');
  assert.equal(a.received('aoi').at(-1).delta[0].state.vehicleId, 'hybrid-sedan');

  assert.equal(a.send('carpool_board', {targetId: b.hello.actorId}).ok, true);
  const req = b.received('carpool_request').at(-1);
  const aAoiBeforeSeat = a.received('aoi').length;
  assert.equal(b.send('carpool_reply', {targetId: a.hello.actorId, requestId: req.requestId, accept: true}).ok, true);
  assert.equal(a.received('carpool_state').at(-1).seat.driverId, b.hello.actorId);
  assert.ok(a.received('aoi').length >= aAoiBeforeSeat);
  assert.equal(a.send('carpool_alight').ok, true);
  assert.equal(a.received('carpool_state').at(-1).seat, null);

  // 4. Noodle join/leave flushes immediately in order with noodle_state
  const shop = NOODLE_SHOPS[0];
  time += 1000;
  a.move(shop.x, shop.z);
  b.move(shop.x + 1, shop.z);
  assert.equal(a.send('noodle_join', {shopId: shop.id}).ok, true);
  assert.equal(b.send('noodle_join', {shopId: shop.id}).ok, true);
  assert.deepEqual(a.received('noodle_state').at(-1).participants.sort(), [a.hello.actorId, b.hello.actorId].sort());
});

test('sub-cell safeRadius skips redundant self-diffs while never missing 80m enter or 100m leave within the same cell', t => {
  const grid = createAoiGrid({lineEpoch: 'epoch'});
  grid.upsertActor('obs', {x: 10, z: 0});
  grid.upsertActor('near', {x: 15, z: 0});
  grid.upsertActor('outside', {x: 92, z: 0}); // 82m away (> 80m enter)
  grid.upsertActor('edge', {x: -88, z: 0});   // 98m away (<= 100m leave, entered only if <= 80 first)
  const init = grid.computeSubscriberDiff('obs');
  assert.deepEqual(init.enter.map(e => e.actorId), ['near']);
  // Safe radius is min(100 - 5, 82 - 80) = 2m -> moving 1m stays within safeRadius
  grid.upsertActor('obs', {x: 11, z: 0});
  assert.equal(grid.canSkipSelfDiff('obs'), true);
  // Moving to x=12.5 (dist 2.5m >= 2m) breaks safeRadius so self-diff MUST run and enter 'outside'!
  grid.upsertActor('obs', {x: 12.5, z: 0});
  assert.equal(grid.canSkipSelfDiff('obs'), false);
  const enterDiff = grid.computeSubscriberDiff('obs');
  assert.deepEqual(enterDiff.enter.map(e => e.actorId), ['outside']);

  // Also test through full gateway with sub-cell 80m enter and 100m leave
  let time = epoch;
  const gw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, sweepIntervalMs: 0,
  });
  t.after(() => gw.close());
  const a = openClient(gw);
  const b = openClient(gw);
  a.move(10, 0); // cell (0, 0)
  b.move(92, 0); // 82m away -> not entered
  assert.equal(a.received('aoi').length, 0);
  // Move A within cell (0, 0) to x=13 -> distance becomes 79m -> MUST enter!
  a.move(13, 0);
  assert.equal(a.received('aoi').at(-1).enter.length, 1);
  // Move B to 112m (same cell (1,0), distance 99m <= 100m -> still visible, tightens A's safeRadius!)
  b.move(112, 0);
  assert.equal(a.received('aoi').at(-1).delta.length, 1);
  // Now move A slightly within cell (0, 0) to x=10 -> distance becomes 102m > 100m -> MUST leave!
  a.move(10, 0);
  assert.deepEqual(a.received('aoi').at(-1).leave, [b.hello.actorId]);
});

// ---------------------------------------------------------------------------
// (b) Non-blocking durable outbox, byOwner index, and O(1) ticket/outbox sweep
// ---------------------------------------------------------------------------

test('async durable outbox writes atomically without temp leaks, supports unsorted reload sweep and O(1) owner lookup', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'city-outbox-async-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const outboxPath = join(dir, 'outbox.json');

  // Seed out-of-order expirations on disk to verify startup sort + FIFO sweep
  const seedEntries = [
    ['rcpt-late', {receipt: {id: 'rcpt-late', actorId: 'a1', amount: 3}, owner: 'account:u1', expiresAt: epoch + 50_000}],
    ['rcpt-early', {receipt: {id: 'rcpt-early', actorId: 'a2', amount: 2}, owner: 'account:u2', expiresAt: epoch + 10_000}],
    ['rcpt-mid', {receipt: {id: 'rcpt-mid', actorId: 'a1', amount: 1}, owner: 'account:u1', expiresAt: epoch + 30_000}],
  ];
  writeFileSync(outboxPath, JSON.stringify({audience: expectedAudience, entries: seedEntries}));

  let time = epoch;
  const gw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, outboxPath, sweepIntervalMs: 0,
  });
  t.after(() => gw.close());
  assert.equal(gw.stats().pendingReceipts, 3);

  // Advance past rcpt-early only
  time += 10_000;
  gw.sweep();
  assert.equal(gw.stats().pendingReceipts, 2);
  await gw.drainOutbox();

  // Verify exact on-disk JSON format and zero leftover temp files
  const files = readdirSync(dir);
  assert.deepEqual(files, ['outbox.json']);
  const onDisk = JSON.parse(readFileSync(outboxPath, 'utf8'));
  assert.equal(onDisk.audience, expectedAudience);
  assert.deepEqual(onDisk.entries.map(([id]) => id), ['rcpt-mid', 'rcpt-late']);

  // Verify byOwner lookup delivers ONLY u1's receipts and ack persists asynchronously
  const u1 = openClient(gw, {ticket: makeTicket({sub: 'u1', exp: Math.floor(time / 1000) + 60})});
  assert.deepEqual(u1.received('noodle_receipt').map(m => m.receipt.id).sort(), ['rcpt-late', 'rcpt-mid']);
  assert.equal(u1.send('noodle_receipt_ack', {receiptId: 'rcpt-mid'}).ok, true);
  assert.equal(gw.stats().pendingReceipts, 1);
  await gw.drainOutbox();
  const afterAck = JSON.parse(readFileSync(outboxPath, 'utf8'));
  assert.deepEqual(afterAck.entries.map(([id]) => id), ['rcpt-late']);

  // Verify real noodle order completion + restart recovery
  const worker = openClient(gw);
  const {x, z, id: shopId} = NOODLE_SHOPS[0];
  worker.move(x, z);
  worker.send('noodle_join', {shopId});
  const {order} = worker.received('noodle_state').at(-1);
  for (const station of NOODLE_STATIONS) {
    worker.send('noodle_claim', {shopId, station});
    const prep = station === 'boil' ? order.order.noodle : order.order.main;
    assert.equal(worker.send('noodle_step', {shopId, station, orderId: order.id, preparation: prep}).ok, true);
  }
  await gw.drainOutbox();
  gw.close();

  const restarted = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, outboxPath, sweepIntervalMs: 0,
  });
  t.after(() => restarted.close());
  assert.equal(restarted.stats().pendingReceipts, 2);
});

test('outbox close() sync flush and concurrent in-flight async flush never lose receipts or overwrite newer acks', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'city-outbox-race-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const outboxPath = join(dir, 'outbox.json');

  let time = epoch;
  const gw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, outboxPath, sweepIntervalMs: 0,
  });
  const ownerSub = 'race-worker';
  const worker = openClient(gw, {ticket: makeTicket({sub: ownerSub})});
  const {x, z, id: shopId} = NOODLE_SHOPS[0];
  worker.move(x, z);
  worker.send('noodle_join', {shopId});

  const completeBowl = () => {
    const {order} = worker.received('noodle_state').at(-1);
    for (const station of NOODLE_STATIONS) {
      assert.equal(worker.send('noodle_claim', {shopId, station}).ok, true);
      const prep = station === 'boil' ? order.order.noodle : order.order.main;
      assert.equal(worker.send('noodle_step', {shopId, station, orderId: order.id, preparation: prep}).ok, true);
    }
    return worker.received('noodle_receipt').at(-1).receipt.id;
  };

  // Bowl 1 triggers async flush via setImmediate; yield one tick so async writeFile is actually in flight
  const r1 = completeBowl();
  await new Promise(resolve => setImmediate(resolve));

  // While async flush of [r1] is in flight: complete Bowl 2, ACK r1, reconnect same owner, and immediately close()!
  const r2 = completeBowl();
  assert.equal(worker.send('noodle_receipt_ack', {receiptId: r1}).ok, true);

  // Reconnect during in-flight flush must see ONLY r2 (authoritative in-memory byOwner index, no r1 replay)
  worker.connection.disconnect();
  const reconnected = openClient(gw, {ticket: makeTicket({sub: ownerSub})});
  assert.deepEqual(reconnected.received('noodle_receipt').map(m => m.receipt.id), [r2]);

  // Synchronous shutdown mid-flush + wait for any in-flight async worker to finish cleanly
  gw.close();
  await gw.drainOutbox();

  // Zero leftover temp files and on-disk snapshot MUST contain [r2] only (never stale [r1]!)
  assert.deepEqual(readdirSync(dir), ['outbox.json']);
  const onDisk = JSON.parse(readFileSync(outboxPath, 'utf8'));
  assert.deepEqual(onDisk.entries.map(([id]) => id), [r2]);

  // Fresh restart from disk delivers r2 cleanly
  const restarted = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, outboxPath, sweepIntervalMs: 0,
  });
  t.after(() => restarted.close());
  const afterRestart = openClient(restarted, {ticket: makeTicket({sub: ownerSub})});
  assert.deepEqual(afterRestart.received('noodle_receipt').map(m => m.receipt.id), [r2]);
});

test('outbox async write failure retains dirty flag and in-memory receipts until storage recovers on sweep()', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'city-outbox-recover-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const sub = join(dir, 'store');
  mkdirSync(sub);
  const outboxPath = join(sub, 'outbox.json');

  let time = epoch;
  const gw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, outboxPath, sweepIntervalMs: 0,
  });
  t.after(() => gw.close());
  const worker = openClient(gw, {ticket: makeTicket({sub: 'recover-worker'})});
  const {x, z, id: shopId} = NOODLE_SHOPS[0];
  worker.move(x, z);
  worker.send('noodle_join', {shopId});
  const {order} = worker.received('noodle_state').at(-1);
  for (const station of NOODLE_STATIONS) {
    worker.send('noodle_claim', {shopId, station});
    const prep = station === 'boil' ? order.order.noodle : order.order.main;
    assert.equal(worker.send('noodle_step', {shopId, station, orderId: order.id, preparation: prep}).ok, true);
  }
  const rcptId = worker.received('noodle_receipt').at(-1).receipt.id;
  // Remove directory BEFORE setImmediate async flush runs to force an async write failure!
  rmSync(sub, {recursive: true, force: true});
  await gw.drainOutbox();

  // Receipt must remain safely in memory (never dropped!) and subsequent ack must fail closed until dir returns
  assert.equal(gw.stats().pendingReceipts, 1);
  assert.equal(worker.send('noodle_receipt_ack', {receiptId: rcptId}).code, 'OUTBOX_UNAVAILABLE');
  assert.equal(gw.stats().pendingReceipts, 1);

  // Restore directory and sweep -> dirty flag triggers retry and persists receipt cleanly
  mkdirSync(sub);
  gw.sweep();
  await gw.drainOutbox();
  assert.deepEqual(readdirSync(sub), ['outbox.json']);
  const saved = JSON.parse(readFileSync(outboxPath, 'utf8'));
  assert.deepEqual(saved.entries.map(([id]) => id), [rcptId]);
});

test('bucketed ticket store expires out-of-order exp tickets accurately while preserving replay rejection', t => {
  let time = epoch;
  const gw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: false, now: () => time, sweepIntervalMs: 0,
  });
  t.after(() => gw.close());

  const longTicket = makeTicket({sub: 'long', jti: 'jti-long', exp: epoch / 1000 + 55});
  const shortTicket = makeTicket({sub: 'short', jti: 'jti-short', exp: epoch / 1000 + 10});

  // Admit longer-lived ticket FIRST, shorter-lived ticket SECOND (out-of-order expiry)
  const c1 = openClient(gw, {ticket: longTicket});
  const c2 = openClient(gw, {ticket: shortTicket});
  assert.equal(c1.hello.ok, true);
  assert.equal(c2.hello.ok, true);

  // Advance past shortTicket expiry (10s) but before longTicket expiry (55s)
  time += 10_000;
  gw.sweep();

  // longTicket must still be rejected as replay; shortTicket is expired
  assert.equal(openClient(gw, {ticket: longTicket}).hello.code, 'TICKET_REPLAY');
  assert.equal(openClient(gw, {ticket: shortTicket}).hello.code, 'TICKET_EXPIRED');

  // Standalone verifyCityTicket also handles out-of-order expiries cleanly
  const saLong = makeTicket({jti: 'sa-long', exp: time / 1000 + 50});
  const saShort = makeTicket({jti: 'sa-short', exp: time / 1000 + 5});
  assert.equal(verifyCityTicket(saLong, {publicKeyPem, expectedAudience, nowMs: time}).ok, true);
  assert.equal(verifyCityTicket(saShort, {publicKeyPem, expectedAudience, nowMs: time}).ok, true);
  assert.equal(verifyCityTicket(saLong, {publicKeyPem, expectedAudience, nowMs: time + 5000}).code, 'TICKET_REPLAY');
});

// ---------------------------------------------------------------------------
// (c) managed-rooms lazy expiry parity & selective closeExpiredRooms
// ---------------------------------------------------------------------------

test('managed-rooms lazy expiry reclaims idle rooms, expired grants and full budgets without external sweep()', t => {
  let time = 1_000_000;
  const rooms = createManagedRooms({
    audience: expectedAudience,
    catalog: new Map([['changsha', new Map([['1.0.0', 'ab'.repeat(32)]])]]),
    maxRooms: 1, now: () => time,
  });
  const req = (method, path, body, extra = {}) =>
    rooms.handle({method, path, body, peer: '10.0.0.1', ...extra});

  const cfg1 = {requestId: randomUUID(), ...pack()};
  const created = req('POST', '/api/rooms', cfg1);
  assert.equal(created.status, 201);
  const redeem1 = req('POST', '/api/rooms/redeem', {requestId: randomUUID(), inviteId: created.body.inviteId});
  assert.equal(redeem1.status, 200);

  // Advance past grant TTL (60s) WITHOUT calling sweep(): inspect() lazily expires the grant
  time += 60_000;
  assert.equal(rooms.inspect(redeem1.body, redeem1.subject).code, 'ROOM_EXPIRED');

  // Advance past room idle TTL (20m) WITHOUT calling sweep(): creating a new room at maxRooms=1 reclaims slot
  time += 20 * 60_000;
  const created2 = req('POST', '/api/rooms', {requestId: randomUUID(), ...pack()});
  assert.equal(created2.status, 201);
  assert.notEqual(created2.body.roomId, created.body.roomId);

  // Old requestId tombstone still returns ROOM_EXPIRED within 20m of removal
  assert.equal(req('POST', '/api/rooms', cfg1).body.code, 'ROOM_EXPIRED');

  // Fill peer budget cap (4096 entries) then advance 1 minute: lazy budget sweep reclaims expired entries
  for (let i = 0; i < 4096; i++) {
    rooms.handle({method: 'GET', path: '/api/rooms/nonexistent00000000000', peer: `10.1.${i >> 8}.${i & 255}`});
  }
  time += 60_000;
  const afterMinute = rooms.handle({
    method: 'GET', path: '/api/rooms/' + created2.body.roomId,
    subject: created2.subject, authorization: 'Bearer ' + created2.body.ownerToken, peer: '10.9.9.9',
  });
  assert.equal(afterMinute.status, 200);
});

test('city-gateway closeExpiredRooms disconnects only members of the closed room without affecting other rooms', t => {
  let time = epoch;
  const gw = createCityGateway({
    directory, enabledCities: 'changsha', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, sweepIntervalMs: 0, managedRooms: {maxRooms: 4, capacity: 4},
  });
  t.after(() => gw.close());

  const post = (path, body, subject) =>
    gw.handleRoomRequest({method: 'POST', path, body: {requestId: randomUUID(), ...body}, subject, peer: '127.0.0.1'});
  const r1 = post('/api/rooms', pack());
  const r2 = post('/api/rooms', pack());
  const g1 = post('/api/rooms/redeem', {inviteId: r1.body.inviteId}, r1.subject);
  const g2 = post('/api/rooms/redeem', {inviteId: r2.body.inviteId}, r2.subject);

  const joinRoom = grantRes => {
    const msgs = [];
    const closed = [];
    const conn = gw.open({send: txt => msgs.push(JSON.parse(txt)), close: code => closed.push(code)}, {roomSubject: grantRes.subject});
    const hello = conn.receive(json({type: 'hello', ...pack(), admission: grantRes.body.admission}));
    assert.equal(hello.ok, true);
    return {conn, msgs, closed};
  };
  const m1 = joinRoom(g1);
  const m2 = joinRoom(g2);
  const official = openClient(gw);

  // Close room 1 only
  const del = gw.handleRoomRequest({
    method: 'DELETE', path: '/api/rooms/' + r1.body.roomId,
    authorization: 'Bearer ' + r1.body.ownerToken, subject: r1.subject, peer: '127.0.0.1',
  });
  assert.equal(del.status, 200);
  assert.deepEqual(m1.closed, ['ROOM_EXPIRED']);
  assert.deepEqual(m2.closed, []);
  assert.deepEqual(official.closed, []);
  assert.equal(gw.stats().admitted, 2);
});

// ---------------------------------------------------------------------------
// (d) start-city Ping/Pong half-open eviction & slow-consumer backpressure
// ---------------------------------------------------------------------------

test('listenCity tolerates transient 1-ping drop and active frames while evicting half-open sockets after maxMissedPongs', async t => {
  let simNow = epoch;
  const srv = await listenCity({
    host: '127.0.0.1', port: 0, directory, enabledCities: 'changsha',
    expectedAudience, publicKeyPem, allowGuests: true, now: () => simNow,
    maxConnections: 3, heartbeatIntervalMs: 70, maxMissedPongs: 2, aoiFlushIntervalMs: 40, sweepIntervalMs: 50,
    allowedOrigins: ['http://127.0.0.1'],
  });
  t.after(() => srv.close());

  const alive = await connectRawWs(srv.port, {autoPong: true});
  const jittery = await connectRawWs(srv.port, {autoPong: false}); // drops 1st ping, replies to 2nd+
  const silent = await connectRawWs(srv.port, {autoPong: false});
  t.after(() => { alive.destroy(); jittery.destroy(); silent.destroy(); });

  // Simulate jittery 3G / briefly backgrounded tab: ignore ping #1, send pong on ping #2+
  const jitteryPongLoop = setInterval(() => {
    if (!jittery.closed && jittery.pings >= 2) jittery.sendPong();
  }, 20);
  t.after(() => clearInterval(jitteryPongLoop));

  for (const ws of [alive, jittery, silent]) {
    ws.sendText(json({type: 'hello', ...pack()}));
  }
  await waitFor(
    () => alive.messages.some(m => m.type === 'welcome') &&
      jittery.messages.some(m => m.type === 'welcome') &&
      silent.messages.some(m => m.type === 'welcome'),
    'welcomes',
  );
  assert.equal(srv.stats().connections, 3);

  // At maxConnections=3, a 4th socket is initially rejected with 503
  await assert.rejects(() => connectRawWs(srv.port), /503/);

  // Wait for heartbeat to evict silent after 2 missed pongs while BOTH alive and jittery stay connected!
  await waitFor(() => silent.closed && srv.stats().connections === 2, 'silent socket evicted after 2 missed pongs');
  assert.ok(silent.pings >= 2, `silent socket must receive 2 pings before eviction (got ${silent.pings})`);
  assert.equal(alive.closed, false);
  assert.equal(jittery.closed, false, 'client that missed only 1 ping must NOT be falsely evicted');

  // Advance past 15s reservation window so member slot also releases, then replacement joins cleanly
  simNow += 15_000;
  await waitFor(() => srv.stats().reserved === 0, 'evicted socket reservation released');
  const replacement = await connectRawWs(srv.port, {autoPong: true});
  t.after(() => replacement.destroy());
  replacement.sendText(json({type: 'hello', ...pack()}));
  await waitFor(() => replacement.messages.some(m => m.type === 'welcome'), 'replacement accepted into freed slot');
});

test('listenCity evicts stalled slow consumers, tolerates legitimate bursts, and validates transport options', async t => {
  await assert.rejects(() => listenCity({
    port: 0, directory, enabledCities: 'changsha', expectedAudience, publicKeyPem, allowGuests: true,
    heartbeatIntervalMs: -1,
  }), TypeError);
  await assert.rejects(() => listenCity({
    port: 0, directory, enabledCities: 'changsha', expectedAudience, publicKeyPem, allowGuests: true,
    maxMissedPongs: 0,
  }), TypeError);
  await assert.rejects(() => listenCity({
    port: 0, directory, enabledCities: 'changsha', expectedAudience, publicKeyPem, allowGuests: true,
    maxBackpressureBytes: 0,
  }), TypeError);

  const srv = await listenCity({
    host: '127.0.0.1', port: 0, directory, enabledCities: 'changsha',
    expectedAudience, publicKeyPem, allowGuests: true,
    maxConnections: 10, heartbeatIntervalMs: 70, maxMissedPongs: 2, aoiFlushIntervalMs: 20,
    allowedOrigins: ['http://127.0.0.1'],
  });
  t.after(() => srv.close());

  const fast = await connectRawWs(srv.port, {autoPong: true});
  const paused = await connectRawWs(srv.port, {autoPong: true});
  t.after(() => { fast.destroy(); paused.destroy(); });
  for (const ws of [fast, paused]) ws.sendText(json({type: 'hello', ...pack()}));
  await waitFor(() => fast.messages.some(m => m.type === 'welcome') && paused.messages.some(m => m.type === 'welcome'), 'welcomes');

  fast.sendText(json({type: 'position', x: 0, z: 0}));
  paused.sendText(json({type: 'position', x: 1, z: 0}));
  await delay(40);

  // Pause slow consumer completely: liveness + backpressure guards evict the stalled socket while keeping fast peer healthy.
  paused.socket.pause();
  for (let step = 1; step <= 4; step++) {
    fast.sendText(json({type: 'position', x: step * 0.5, z: 0}));
    await delay(25);
  }
  await waitFor(() => srv.stats().connections === 1, 'stalled paused consumer evicted');
  assert.equal(fast.closed, false);
  const fastPingsBefore = fast.pings;
  await waitFor(() => fast.pings > fastPingsBefore, 'fast peer stays alive across subsequent heartbeats');

  // Verify legitimate dense plaza burst with default 256 KiB backpressure limit never falsely disconnects a healthy peer
  const plaza = await listenCity({
    host: '127.0.0.1', port: 0, directory, enabledCities: 'changsha',
    expectedAudience, publicKeyPem, allowGuests: true,
    lineCap: 60, maxConnections: 70, heartbeatIntervalMs: 0, aoiFlushIntervalMs: 40,
    allowedOrigins: ['http://127.0.0.1'],
  });
  t.after(() => plaza.close());
  const bigApp = {hair: 'h'.repeat(40), outfit: 'o'.repeat(40), palette: 'p'.repeat(40)};
  const crowd = await Promise.all(Array.from({length: 40}, () => connectRawWs(plaza.port)));
  t.after(() => { for (const ws of crowd) ws.destroy(); });
  for (const ws of crowd) ws.sendText(json({type: 'hello', ...pack(), appearance: bigApp}));
  await waitFor(() => crowd.every(ws => ws.messages.some(m => m.type === 'welcome')), 'plaza welcomes');
  for (let i = 0; i < crowd.length; i++) crowd[i].sendText(json({type: 'position', x: i * 0.5, z: 0}));
  const viewer = crowd[crowd.length - 1];
  await waitFor(() => {
    const entered = new Set(viewer.messages.filter(m => m.type === 'aoi').flatMap(m => m.enter.map(e => e.actorId)));
    return entered.size === crowd.length - 1;
  }, 'healthy viewer receives full multi-part dense plaza burst without disconnect');
  assert.equal(viewer.closed, false);
  assert.equal(plaza.stats().connections, crowd.length);
});

// ---------------------------------------------------------------------------
// (e) multiplayer-client stationary suppression, TTL respect, carpool refresh & fast byte guard
// ---------------------------------------------------------------------------

class FakeRoomSocket extends EventTarget {
  readyState = 0;
  bufferedAmount = 0;
  messages = [];
  constructor(url) {
    super();
    this.url = url;
    FakeRoomSocket.latest = this;
  }
  open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
  send(data) { this.messages.push(JSON.parse(data)); }
  receive(message) { this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify({v: 1, ...message})})); }
  receiveRaw(data) { this.dispatchEvent(new MessageEvent('message', {data})); }
}

test('multiplayer-client suppresses stationary walk/sit broadcasts with 15s keepalive while keeping bike/fish snapshots fresh', t => {
  let at = 0;
  const client = createMultiplayerClient({WebSocketType: FakeRoomSocket, now: () => at});
  t.after(client.leave);
  assert.equal(client.join({server: 'ws://localhost', roomCode: 'IDLE', name: 'Quiet'}), true);
  const socket = FakeRoomSocket.latest;
  socket.open();
  socket.receive({type: 'welcome', peerId: 'self', roomCode: 'IDLE', peers: []});

  const walk = {x: 100, y: 0, z: 200, yaw: 0.5, mode: 'walk', heldItem: null};
  // 60 seconds of standing still at 20ms frame steps -> initial at 0 + keepalives at 15040, 30080, 45120 = 4 frames (vs 750!)
  for (let ms = 0; ms <= 60_000; ms += 20) {
    at = ms;
    client.update(() => walk, at);
  }
  const walkStates = socket.messages.filter(m => m.type === 'state');
  assert.equal(walkStates.length, 4);
  assert.deepEqual(walkStates.map(m => m.seq), [0, 1, 2, 3]);
  // One more keepalive fires once 15s elapses after 45120 (at 60160)
  at = 60_160;
  client.update(() => walk, at);
  assert.equal(socket.messages.filter(m => m.type === 'state').length, 5);

  // Immediate send on any state change
  at += STATE_INTERVAL_MS;
  client.update(() => ({...walk, yaw: 0.75}), at);
  assert.equal(socket.messages.filter(m => m.type === 'state').length, 6);

  // Stationary sit state is also suppressed until keepalive
  at += STATE_INTERVAL_MS;
  const sit = {...walk, yaw: 0.75, mode: 'sit'};
  client.update(() => sit, at);
  const afterSit = socket.messages.filter(m => m.type === 'state').length;
  for (let k = 1; k <= 10; k++) {
    at += STATE_INTERVAL_MS;
    client.update(() => sit, at);
  }
  assert.equal(socket.messages.filter(m => m.type === 'state').length, afterSit);

  // Active bike mode MUST keep sending at STATE_INTERVAL_MS (respects RIDE_SNAPSHOT_TTL_MS = 320)
  const bike = {...walk, mode: 'bike', ride: {kind: 'scooter', stunt: 'none', phase: 0, lean: 0, pitch: 0}};
  const beforeBike = socket.messages.filter(m => m.type === 'state').length;
  for (let k = 0; k < 4; k++) {
    at += STATE_INTERVAL_MS;
    client.update(() => bike, at);
  }
  assert.equal(socket.messages.filter(m => m.type === 'state').length - beforeBike, 4);

  // Active fish mode MUST keep sending at STATE_INTERVAL_MS (respects FISHING_SNAPSHOT_TTL_MS = 1000)
  const fish = {
    ...walk, mode: 'fish',
    fishing: {phase: 'waiting', rodSku: 'basic-rod', bend: 0, tension: 0, castProgress: 1, fishId: null, weightG: null},
  };
  const beforeFish = socket.messages.filter(m => m.type === 'state').length;
  for (let k = 0; k < 4; k++) {
    at += STATE_INTERVAL_MS;
    client.update(() => fish, at);
  }
  assert.equal(socket.messages.filter(m => m.type === 'state').length - beforeFish, 4);
  assert.equal(STATE_KEEPALIVE_MS, 15_000);
});

test('stationary passenger can still carpool_board after >1000ms idle because client refreshes state automatically', async t => {
  let simNow = 0;
  const room = await startRoomServer({now: () => simNow});
  t.after(room.close);

  const errors = [];
  let seenDriverSeq = -1;
  const connect = async (name, hooks = {}) => {
    const client = createMultiplayerClient({
      onCoop: event => { if (event.type === 'coop_error') errors.push(event); },
      ...hooks,
    });
    t.after(client.leave);
    assert.equal(client.join({server: room.url, roomCode: 'CARP', name}), true);
    await waitFor(() => client.status === 'joined', `${name} joined`);
    return client;
  };
  const driver = await connect('Driver');
  const passenger = await connect('Passenger', {
    onPeer: (member, event) => {
      if (event === 'state' && member.peerId === driver.selfId) seenDriverSeq = member.state.seq;
    },
  });

  const walk = {x: 0, y: 0, z: 0, yaw: 0, mode: 'walk', heldItem: null};
  const sedan = {x: 0, y: 0, z: 0, yaw: 0, mode: 'bike', heldItem: null, ride: {kind: 'luxury-sedan'}};
  passenger.update(() => walk, simNow);
  driver.update(() => sedan, simNow);
  await waitFor(() => seenDriverSeq >= 0, 'initial driver state received');

  // Advance server clock by 5 seconds while passenger stays completely stationary (suppressed!)
  // Driver's mode==='bike' still refreshes state while passenger suppresses identical walk state.
  simNow = 5000;
  passenger.update(() => walk, simNow);
  driver.update(() => sedan, simNow);
  await waitFor(() => seenDriverSeq >= 1, 'fresh driver state at simNow=5000 received');

  // Now passenger boards carpool -> must succeed instead of failing with CARPOOL_WALK_REQUIRED!
  assert.equal(passenger.act('carpool_board', {targetId: driver.selfId}), true);
  await waitFor(() => passenger.getCarpool()?.driverId === driver.selfId,
    `stationary passenger should board carpool cleanly (errors=${JSON.stringify(errors)})`);
  assert.deepEqual(errors, []);
});

test('multiplayer-client fast UTF-16 byte-length guard matches exact UTF-8 MAX_PAYLOAD_BYTES boundary', t => {
  const peerEvents = [];
  const client = createMultiplayerClient({
    WebSocketType: FakeRoomSocket,
    onPeer: (member, event) => peerEvents.push([member.peerId, event]),
  });
  t.after(client.leave);
  client.join({server: 'ws://localhost', roomCode: 'BYTE', name: 'Tester'});
  const socket = FakeRoomSocket.latest;
  socket.open();
  socket.receive({type: 'welcome', peerId: 'self', roomCode: 'BYTE', peers: [{peerId: 'friend', name: 'Friend'}]});

  // Exact boundary CJK payload: <= 1024 UTF-8 bytes accepted, > 1024 UTF-8 bytes dropped
  const prefix = '{"v":1,"type":"peer_bubble","peerId":"friend","presetId":"meal","pad":"';
  const suffix = '"}';
  const overhead = Buffer.byteLength(prefix + suffix);
  const maxCjkChars = Math.floor((protocol.MAX_PAYLOAD_BYTES - overhead) / 3);
  const okPayload = prefix + '长'.repeat(maxCjkChars) + suffix;
  const overPayload = prefix + '长'.repeat(maxCjkChars + 1) + suffix;
  assert.ok(Buffer.byteLength(okPayload) <= protocol.MAX_PAYLOAD_BYTES);
  assert.ok(Buffer.byteLength(overPayload) > protocol.MAX_PAYLOAD_BYTES);

  socket.receiveRaw(overPayload);
  assert.equal(peerEvents.length, 0, 'over-limit CJK message must be dropped');
  socket.receiveRaw(okPayload);
  assert.equal(peerEvents.length, 1, 'at-limit CJK message must be accepted');

  // Over-limit ASCII (> 1024 chars) fast-path drop
  const overAscii = prefix + 'a'.repeat(protocol.MAX_PAYLOAD_BYTES) + suffix;
  socket.receiveRaw(overAscii);
  assert.equal(peerEvents.length, 1, 'over-limit ASCII message must be dropped');
});

test('multiplayer-client never suppresses any transient state field transition or discrete emote/social action', t => {
  let at = 0;
  const client = createMultiplayerClient({WebSocketType: FakeRoomSocket, now: () => at});
  t.after(client.leave);
  assert.equal(client.join({server: 'ws://localhost', roomCode: 'DIFF', name: 'Mover'}), true);
  const socket = FakeRoomSocket.latest;
  socket.open();
  socket.receive({
    type: 'welcome', peerId: 'self', roomCode: 'DIFF',
    social: protocol.SOCIAL_CAPABILITY, ride: protocol.RIDE_CAPABILITY,
    peers: [{peerId: 'friend', name: 'Friend', social: protocol.SOCIAL_CAPABILITY}],
  });

  const base = {x: 10, y: 2, z: -5, yaw: 0.25, mode: 'walk', heldItem: null};
  const stateCount = () => socket.messages.filter(m => m.type === 'state').length;
  const step = next => {
    at += STATE_INTERVAL_MS;
    client.update(() => next, at);
  };

  // Establish stationary baseline (send #1, then suppress duplicate)
  client.update(() => base, at);
  assert.equal(stateCount(), 1);
  step(base);
  assert.equal(stateCount(), 1, 'identical stationary walk suppressed');

  // Every single transient state field change MUST send immediately!
  const transitions = [
    {...base, x: 10.001},
    {...base, x: 10.001, y: 2.001},
    {...base, x: 10.001, y: 2.001, z: -4.999},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: 'tofu-cup'},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: 'noodle-bowl'},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: null},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: null, mode: 'sit'},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: null, mode: 'walk'},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: null, mode: 'bike', ride: {kind: 'scooter', stunt: 'wheelie', phase: 0.4, lean: 0.1, pitch: -0.2}},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: null, mode: 'walk', ride: null},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: null, mode: 'fish', fishing: {phase: 'casting', rodSku: 'basic-rod', bend: 0.2, tension: 0.1, castProgress: 0.5, fishId: null, weightG: null}},
    {...base, x: 10.001, y: 2.001, z: -4.999, yaw: 0.251, heldItem: null, mode: 'walk', fishing: null},
  ];
  let expected = 1;
  for (const next of transitions) {
    step(next);
    expected++;
    assert.equal(stateCount(), expected, `transition must never be suppressed: ${JSON.stringify(next)}`);
  }

  // Discrete emote/social actions send immediately even while completely stationary
  const beforeActions = socket.messages.length;
  assert.equal(client.act('pose', {poseId: 'wave'}), true);
  assert.equal(client.act('bubble', {presetId: 'meal'}), true);
  assert.equal(client.act('sit', {seatId: 'wuyi-tea:stool:0'}), true);
  assert.equal(client.act('wear', {productId: 'funny-mask'}), true);
  assert.equal(socket.messages.length, beforeActions + 4);

  // Reconnect resets stationary suppression cache so first state after rejoin always sends immediately
  socket.close();
  assert.equal(client.join({server: 'ws://localhost', roomCode: 'DIFF', name: 'Mover'}), true);
  const socket2 = FakeRoomSocket.latest;
  socket2.open();
  socket2.receive({type: 'welcome', peerId: 'self', roomCode: 'DIFF', peers: []});
  client.update(() => transitions.at(-1), at + STATE_INTERVAL_MS);
  assert.equal(socket2.messages.filter(m => m.type === 'state').length, 1);
});
