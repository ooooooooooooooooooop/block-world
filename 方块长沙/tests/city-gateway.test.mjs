import assert from 'node:assert/strict';
import {generateKeyPairSync, randomUUID, sign} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createAoiGrid} from '../server/city/aoi-grid.mjs';
import {attachCityGateway, createCityGateway, verifyCityTicket} from '../server/city/city-gateway.mjs';
import {listenCity} from '../server/city/start-city.mjs';
import {NOODLE_SHOPS, NOODLE_STATIONS} from '../src/noodle-shop.mjs';
import {connectCity, createFriendRoomCode, normalizeFriendRoomCode, probeCityServer} from '../src/online-client.mjs';

const epoch = 1_800_000_000_000;
const expectedAudience = 'wss://city.example.test/city';
const {privateKey, publicKey} = generateKeyPairSync('ed25519');
const publicKeyPem = publicKey.export({type: 'spki', format: 'pem'});
const pack = (cityId, packVersion = '1.0.0', networkHash = 'ab'.repeat(32)) => ({cityId, packVersion, networkHash});
const directory = {
  changsha: [pack('changsha'), pack('changsha', '2.0.0', 'cd'.repeat(32))],
  demo: pack('demo'),
};
const json = value => JSON.stringify({v: 2, ...value});

function ticket(overrides = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({alg: 'EdDSA', typ: 'city-ticket+jwt'});
  const payload = encode({iss: 'block-world-account', aud: expectedAudience, sub: randomUUID(),
    jti: randomUUID(), exp: epoch / 1000 + 60, cityId: 'changsha', ...overrides});
  return [header, payload, sign(null, Buffer.from(header + '.' + payload), privateKey).toString('base64url')].join('.');
}

function harness(t, options = {}) {
  let time = epoch;
  const gateway = createCityGateway({directory, enabledCities: 'changsha,demo', expectedAudience, publicKeyPem,
    allowGuests: true, now: () => time, sweepIntervalMs: 0, ...options});
  t.after(() => gateway.close());
  return {gateway, advance(ms) { time += ms; gateway.sweep(); }};
}

function client(gateway, fields = {}) {
  const messages = [], closed = [];
  const state = {blocked: false};
  const connection = gateway.open({
    send(text) {
      assert.ok(Buffer.byteLength(text) <= 8192);
      messages.push(JSON.parse(text));
      return !state.blocked;
    },
    close(code) { closed.push(code); },
  });
  const send = (type, payload = {}) => connection.receive(json({type, ...payload}));
  const received = type => messages.filter(msg => msg.type === type);
  const hello = fields === null || !connection.ok ? connection : send('hello', {...pack('changsha'), ...fields});
  return {messages, closed, state, connection, send, received, hello,
    welcome: received('welcome')[0], move: (x, z = 0, extra) => send('position', {x, z, ...extra})};
}

test('30 players share line one, player 31 opens line two, and global capacity stops growth', t => {
  const {gateway} = harness(t, {maxConnections: 31});
  const players = Array.from({length: 31}, () => client(gateway));
  for (const p of players.slice(0, 30)) assert.equal(p.hello.lineId, 1);
  assert.equal(players[30].hello.lineId, 2);
  assert.equal(gateway.stats().admitted, 31);
  assert.deepEqual(gateway.stats().lines.map(line => line.members), [30, 1]);
  const rejected = client(gateway);
  assert.equal(rejected.hello.code, 'SERVER_FULL');
  assert.equal(rejected.received('error')[0].code, 'SERVER_FULL');
});

test('friend rooms isolate players by code, city and pack, and reject overflow instead of splitting the room', t => {
  const {gateway} = harness(t, {lineCap: 2});
  const roomCode = 'FRND23';
  const first = client(gateway, {roomCode}), friend = client(gateway, {roomCode});
  assert.equal(first.welcome.roomCode, roomCode);
  assert.equal(first.welcome.lineEpoch, friend.welcome.lineEpoch);
  assert.equal(client(gateway, {roomCode}).hello.code, 'LINE_FULL');
  for (const value of ['abc123', 'AB CD', 'ABC', 'ABCD12345', 1234, null]) {
    assert.equal(client(gateway, {roomCode: value}).hello.code, 'INVALID_HELLO');
  }
  const outsiders = [client(gateway), client(gateway, {roomCode: 'OTHR23'}),
    client(gateway, {...pack('demo'), roomCode}), client(gateway, {...pack('changsha', '2.0.0', 'cd'.repeat(32)), roomCode})];
  for (const player of [first, friend, ...outsiders]) assert.equal(player.move(10).ok, true);
  assert.deepEqual(first.received('aoi').flatMap(frame => frame.enter.map(peer => peer.actorId)), [friend.welcome.actorId]);
  assert.ok(outsiders.every(player => player.welcome.lineEpoch !== first.welcome.lineEpoch));
});

test('managed admission is room/session-bound, consumes once, and preserves official and legacy isolation', t => {
  const {gateway, advance} = harness(t, {allowGuests: false, managedRooms: {capacity: 2}});
  const post = (path, body, subject, peer = '127.0.0.1') =>
    gateway.handleRoomRequest({method: 'POST', path, body: {requestId: randomUUID(), ...body}, subject, peer});
  const created = post('/api/rooms', pack('changsha'));
  assert.equal(created.status, 201);
  const {inviteId, passcode, roomId, ownerToken} = created.body;
  const grant = (body, subject) => post('/api/rooms/redeem', body, subject);
  function enter(response, fields = {}, subject = response.subject) {
    const messages = [];
    const conn = gateway.open({send: text => messages.push(JSON.parse(text)), close() {}}, {roomSubject: subject});
    const hello = conn.receive(json({type: 'hello', ...pack('changsha'), admission: response.body.admission, ...fields}));
    return {conn, hello, messages};
  }
  const a = grant({inviteId}, created.subject), b = grant({passcode}), overflow = grant({inviteId});
  assert.equal(enter(a, {}, b.subject).hello.code, 'ROOM_EXPIRED');
  assert.equal(enter(a, pack('demo')).hello.code, 'PACK_MISMATCH');
  assert.equal(enter(a, {roomCode: passcode}).hello.code, 'INVALID_HELLO');
  const host = enter(a);
  assert.equal(host.messages[0].roomId, roomId);
  assert.equal(host.messages[0].guest, true);
  assert.equal(enter(a).hello.code, 'ADMISSION_USED');
  const guest = enter(b);
  assert.equal(guest.hello.lineEpoch, host.hello.lineEpoch);
  assert.equal(enter(overflow).hello.code, 'ROOM_FULL');
  assert.equal(grant({inviteId}).body.code, 'ROOM_FULL');
  assert.equal(client(gateway).hello.code, 'TICKET_REQUIRED');
  assert.equal(client(gateway, {roomCode: passcode}).hello.code, 'TICKET_REQUIRED');
  const legacy = client(gateway, {roomCode: passcode, ticket: ticket()});
  assert.notEqual(legacy.welcome.lineEpoch, host.hello.lineEpoch);
  guest.conn.disconnect();
  const resumed = enter(grant({passcode}, b.subject));
  assert.equal(resumed.messages[0].actorId, guest.hello.actorId);
  assert.equal(resumed.messages[0].resumed, true);
  resumed.conn.leaveRoom();
  assert.equal(enter(overflow).hello.ok, true);
  advance(60_000);
  const path = '/api/rooms/' + roomId;
  const closed = gateway.handleRoomRequest({method: 'DELETE', path, authorization: 'Bearer ' + ownerToken,
    subject: created.subject, peer: '127.0.0.1'});
  assert.equal(closed.status, 200);
  assert.equal(host.messages.at(-1).code, 'ROOM_EXPIRED');
  assert.equal(gateway.stats().admitted, 1);
});

test('browser city client probes a real WebSocket and joins a ticket-protected friend room', async t => {
  const server = await listenCity({port: 0, directory, enabledCities: 'changsha,demo', expectedAudience, publicKeyPem,
    now: () => epoch});
  t.after(() => server.close());
  const endpoint = `ws://127.0.0.1:${server.port}/city`;
  assert.deepEqual(await probeCityServer(endpoint), ['changsha', 'demo']);
  assert.equal(server.stats().admitted, 0);
  const roomCode = createFriendRoomCode();
  assert.match(roomCode, /^[A-Z0-9]{6}$/);
  assert.equal(normalizeFriendRoomCode(' ' + roomCode.toLowerCase() + ' '), roomCode);
  function join(useTicket) {
    return new Promise((resolve, reject) => {
      const {cityId: id, ...descriptor} = pack('changsha');
      const connection = connectCity({endpoint, confirmedHost: new URL(endpoint).host, city: {id, ...descriptor},
        roomCode, ticket: useTicket ? ticket() : undefined, onMessage(message) {
          if (message.type === 'welcome' || message.type === 'error') resolve(message);
        }, onClose: () => reject(new Error('Closed before gateway reply'))});
      t.after(() => connection.close());
    });
  }
  assert.equal((await join(false)).code, 'TICKET_REQUIRED');
  const [host, guest] = await Promise.all([join(true), join(true)]);
  assert.equal(host.roomCode, roomCode);
  assert.equal(guest.lineEpoch, host.lineEpoch);
});

test('friend preference, explicit line failure and 15-second reservation', t => {
  const {gateway, advance} = harness(t, {lineCap: 2, maxConnections: 5});
  const first = client(gateway), second = client(gateway), friend = client(gateway);
  assert.equal(client(gateway, {lineId: 1}).hello.code, 'LINE_FULL');
  second.connection.disconnect();
  const joined = client(gateway, {friendIds: [friend.hello.actorId]});
  assert.equal(joined.hello.lineId, 2);
  advance(14_999);
  const resumed = client(gateway, {resumeToken: second.welcome.resumeToken});
  assert.equal(resumed.welcome.resumed, true);
  assert.equal(resumed.hello.actorId, second.hello.actorId);
  resumed.connection.disconnect();
  first.connection.disconnect();
  advance(15_000);
  assert.deepEqual(gateway.stats().lines.map(line => line.lineId), [2]);
  const fresh = client(gateway, {resumeToken: second.welcome.resumeToken});
  assert.equal(fresh.welcome.resumed, false);
});

test('same coordinates stay isolated by city, network hash and line', t => {
  const {gateway} = harness(t, {lineCap: 2});
  const a = client(gateway), near = client(gateway), otherLine = client(gateway);
  const otherCity = client(gateway, pack('demo'));
  const otherHash = client(gateway, pack('changsha', '2.0.0', 'cd'.repeat(32)));
  const players = [a, near, otherLine, otherCity, otherHash];
  for (const p of players) assert.equal(p.move(10, 10).ok, true);
  assert.deepEqual(a.received('aoi').flatMap(event => event.enter.map(actor => actor.actorId)), [near.hello.actorId]);
  assert.equal(a.send('chat', {text: '附近见'}).ok, true);
  assert.equal(near.received('chat').length, 1);
  for (const p of [otherLine, otherCity, otherHash]) {
    assert.deepEqual(p.received('aoi'), []);
    assert.deepEqual(p.received('chat'), []);
  }
  assert.equal(client(gateway, {networkHash: 'ef'.repeat(32)}).hello.code, 'PACK_MISMATCH');
});

test('AOI enters at 80m, leaves beyond 100m and retains pinned actors across distant cells', () => {
  const grid = createAoiGrid({lineEpoch: 'epoch'});
  grid.upsertActor('observer', {x: -65, z: 0});
  grid.upsertActor('actor', {x: 15, z: 0});
  assert.equal(grid.computeSubscriberDiff('observer').enter.length, 1);
  grid.upsertActor('actor', {x: 35, z: 0});
  assert.deepEqual(grid.computeSubscriberDiff('observer'), {lineEpoch: 'epoch', seq: 2,
    enter: [], delta: [{actorId: 'actor', state: {x: 35, z: 0}}], leave: []});
  grid.upsertActor('actor', {x: 36, z: 0});
  assert.deepEqual(grid.computeSubscriberDiff('observer').leave, ['actor']);
  assert.deepEqual(grid.computeSubscriberDiff('observer', {pinnedIds: ['actor']}).enter.map(event => event.actorId), ['actor']);
  grid.upsertActor('actor', {x: 1000, z: 0});
  assert.equal(grid.computeSubscriberDiff('observer', {pinnedIds: ['actor']}).delta.length, 1);
  grid.removeActor('actor');
  assert.deepEqual(grid.computeSubscriberDiff('observer', {pinnedIds: ['actor']}).leave, ['actor']);
});

test('moving to 120m sends leave, subsequent remote movement sends zero messages, and 70m reenters', t => {
  const {gateway} = harness(t);
  const a = client(gateway), b = client(gateway);
  a.move(0);
  b.move(20);
  b.move(21);
  b.move(120);
  const beforeRemote = a.messages.length;
  b.move(121);
  b.send('chat', {text: 'too far'});
  assert.equal(a.messages.length, beforeRemote);
  b.move(70);
  const events = a.received('aoi');
  assert.deepEqual(events.map(e => [e.seq, e.enter.length, e.delta.length, e.leave.length]),
    [[1, 1, 0, 0], [2, 0, 1, 0], [3, 0, 0, 1], [4, 1, 0, 0]]);
  assert.ok(events.every(e => e.lineEpoch === a.hello.lineEpoch));
  assert.equal(gateway.stats().admitted, 2);
});

test('official admission validates issuer, signature, full endpoint, expiry, city and one-time jti', t => {
  const {gateway} = harness(t, {allowGuests: false});
  assert.equal(client(gateway).hello.code, 'TICKET_REQUIRED');
  const valid = ticket();
  assert.equal(client(gateway, {ticket: valid}).hello.ok, true);
  assert.equal(client(gateway, {ticket: valid}).hello.code, 'TICKET_REPLAY');
  const parts = ticket().split('.');
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url'));
  parts[1] = Buffer.from(JSON.stringify({...payload, sub: 'tampered'})).toString('base64url');
  assert.equal(client(gateway, {ticket: parts.join('.')}).hello.code, 'INVALID_TICKET');
  for (const claims of [{aud: 'wss://city.example.test/other'}, {aud: 'wss://community.example.test/city'},
    {iss: 'other'}, {cityId: 'demo'}]) {
    assert.equal(client(gateway, {ticket: ticket(claims)}).hello.code, 'INVALID_TICKET');
  }
  assert.equal(client(gateway, {ticket: ticket({exp: epoch / 1000})}).hello.code, 'TICKET_EXPIRED');
  const standalone = ticket();
  const config = {publicKeyPem, expectedAudience, nowMs: epoch};
  assert.equal(verifyCityTicket(standalone, config).ok, true);
  assert.equal(verifyCityTicket(standalone, config).code, 'TICKET_REPLAY');
  const community = harness(t).gateway;
  const visitor = client(community);
  assert.equal(visitor.welcome.guest, true);
  assert.equal(client(community, {resumeToken: 'invented'}).hello.code, 'INVALID_RESUME');
});

test('driver consent controls boarding, seat and position are bound to their connection, and passenger can alight', t => {
  const {gateway, advance} = harness(t);
  const driver = client(gateway), passenger = client(gateway), stranger = client(gateway);
  driver.move(0, 0, {vehicleId: 'hybrid-sedan'});
  passenger.move(2);
  stranger.move(3);
  assert.equal(passenger.send('carpool_board', {targetId: driver.hello.actorId}).ok, true);
  const request = driver.received('carpool_request')[0];
  assert.equal(passenger.received('carpool_state').length, 0);
  const reply = {targetId: passenger.hello.actorId, requestId: request.requestId, accept: true};
  assert.equal(stranger.send('carpool_reply', reply).code, 'NO_CARPOOL_REQUEST');
  assert.equal(passenger.send('position', {actorId: driver.hello.actorId, x: 9, z: 9}).code, 'ACTOR_MISMATCH');
  assert.equal(driver.send('carpool_reply', reply).ok, true);
  assert.equal(passenger.received('carpool_state').at(-1).seat.driverId, driver.hello.actorId);
  assert.equal(passenger.move(8).code, 'PASSENGER_POSITION');
  driver.move(120, 0, {vehicleId: 'hybrid-sedan'});
  assert.equal(driver.received('aoi').at(-1).delta[0].state.x, 120);
  assert.equal(passenger.send('carpool_alight').ok, true);
  assert.equal(passenger.received('carpool_state').at(-1).seat, null);
  passenger.move(121);
  assert.equal(passenger.send('carpool_board', {targetId: driver.hello.actorId}).ok, true);
  const next = driver.received('carpool_request').at(-1);
  assert.equal(driver.send('carpool_reply', {...reply, requestId: next.requestId}).ok, true);
  driver.connection.disconnect();
  advance(15_000);
  assert.equal(passenger.received('carpool_state').at(-1).seat, null);
  assert.equal(passenger.move(123).ok, true);
});

test('workstation exclusion, private receipts, reserve expiry, durable replay and owner ACK', t => {
  const dir = mkdtempSync(join(tmpdir(), 'city-gateway-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const outboxPath = join(dir, 'outbox.json');
  const {gateway, advance} = harness(t, {outboxPath});
  const owner = 'noodle-worker';
  const a = client(gateway), b = client(gateway, {ticket: ticket({sub: owner})}), spectator = client(gateway);
  const {x, z, id: shopId} = NOODLE_SHOPS[0];
  for (const p of [a, b, spectator]) p.move(x, z);
  for (const p of [a, b]) assert.equal(p.send('noodle_join', {shopId}).ok, true);
  assert.equal(b.send('noodle_claim', {shopId, station: 'order'}).ok, true);
  assert.equal(a.send('noodle_claim', {shopId, station: 'order'}).code, 'NOODLE_STATION_TAKEN');
  const order = a.received('noodle_state').at(-1).order;
  assert.equal(b.send('noodle_step', {shopId, station: 'order', orderId: order.id}).ok, true);
  assert.equal(b.send('noodle_claim', {shopId, station: 'boil'}).ok, true);
  b.connection.disconnect();
  advance(14_999);
  assert.equal(a.send('noodle_claim', {shopId, station: 'boil'}).code, 'NOODLE_STATION_TAKEN');
  advance(1);
  for (const station of NOODLE_STATIONS.slice(1)) {
    assert.equal(a.send('noodle_claim', {shopId, station}).ok, true);
    const preparation = station === 'boil' ? order.order.noodle : order.order.main;
    assert.equal(a.send('noodle_step', {shopId, station, orderId: order.id, preparation}).ok, true);
  }
  assert.equal(a.received('noodle_receipt').length, 1);
  assert.equal(spectator.received('noodle_receipt').length, 0);
  assert.equal(gateway.stats().pendingReceipts, 2);
  gateway.close();
  const restarted = harness(t, {outboxPath}).gateway;
  const restored = client(restarted, {ticket: ticket({sub: owner})});
  const receipt = restored.received('noodle_receipt')[0].receipt;
  assert.equal(receipt.actorId, b.hello.actorId);
  assert.equal(receipt.amount, 1);
  const outsider = client(restarted);
  outsider.send('noodle_receipt_ack', {receiptId: receipt.id});
  assert.equal(restarted.stats().pendingReceipts, 2);
  restored.connection.disconnect();
  const reconnected = client(restarted, {ticket: ticket({sub: owner})});
  assert.equal(reconnected.received('noodle_receipt')[0].receipt.id, receipt.id);
  reconnected.send('noodle_receipt_ack', {receiptId: receipt.id});
  reconnected.connection.disconnect();
  assert.equal(client(restarted, {ticket: ticket({sub: owner})}).received('noodle_receipt').length, 0);
});

test('slow consumers drop intermediate position updates and cannot block other peers', t => {
  const {gateway, advance} = harness(t);
  const slow = client(gateway), fast = client(gateway), moving = client(gateway);
  slow.move(0);
  fast.move(1);
  slow.state.blocked = true;
  moving.move(2);
  moving.move(3);
  moving.move(4);
  moving.send('chat', {text: 'queued reliably'});
  assert.equal(fast.received('aoi').at(-1).delta[0].state.x, 4);
  assert.equal(slow.received('chat').length, 0);
  slow.state.blocked = false;
  slow.connection.drain();
  assert.equal(slow.received('chat').length, 1);
  assert.equal(slow.received('aoi').at(-1).delta[0].state.x, 4);
  assert.equal(slow.received('aoi').flatMap(event => event.delta).some(event => event.state.x === 3), false);
  slow.state.blocked = true;
  moving.move(5);
  advance(5000);
  assert.deepEqual(slow.closed, ['SLOW_CONSUMER']);
  moving.move(6);
  assert.equal(fast.received('aoi').at(-1).delta[0].state.x, 6);
});

test('failed outbox writes retain the settlement and delay delivery until persistence succeeds', t => {
  const dir = mkdtempSync(join(tmpdir(), 'city-gateway-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const missing = join(dir, 'pending');
  const {gateway, advance} = harness(t, {outboxPath: join(missing, 'outbox.json')});
  const p = client(gateway);
  const {x, z, id: shopId} = NOODLE_SHOPS[0];
  p.move(x, z);
  p.send('noodle_join', {shopId});
  const {order} = p.received('noodle_state').at(-1);
  for (const station of NOODLE_STATIONS) {
    assert.equal(p.send('noodle_claim', {shopId, station}).ok, true);
    const preparation = station === 'boil' ? order.order.noodle : order.order.main;
    const result = p.send('noodle_step', {shopId, station, orderId: order.id, preparation});
    if (station === 'serve') assert.equal(result.code, 'OUTBOX_UNAVAILABLE');
    else assert.equal(result.ok, true);
  }
  assert.equal(gateway.stats().pendingReceipts, 0);
  assert.equal(p.received('noodle_receipt').length, 0);
  mkdirSync(missing);
  advance(250);
  advance(250);
  assert.equal(gateway.stats().pendingReceipts, 1);
  assert.equal(p.received('noodle_receipt').length, 1);
  assert.notEqual(p.received('noodle_state').at(-1).order.id, order.id);
});

test('dense AOI baseline is split into complete bounded frames', t => {
  const {gateway} = harness(t, {lineCap: 40});
  const appearance = {hair: 'h'.repeat(40), outfit: 'o'.repeat(40), palette: 'p'.repeat(40)};
  const neighbors = Array.from({length: 39}, () => client(gateway, {appearance}));
  for (const p of neighbors) p.move(10);
  const observer = client(gateway);
  observer.move(11);
  const packets = observer.received('aoi');
  assert.ok(packets.length > 1);
  assert.ok(packets.every((packet, i) => packet.seq === 1 && packet.part === i + 1 && packet.parts === packets.length));
  assert.equal(new Set(packets.flatMap(packet => packet.enter.map(item => item.actorId))).size, 39);
  assert.equal(observer.send('aoi_resync').ok, true);
  assert.equal(observer.received('aoi_reset').length, 1);
  assert.equal(observer.received('aoi').at(-1).seq, 2);
});

test('UTF-8 byte caps, authentication timeout, rate limits and server-only moderation', t => {
  const audit = [];
  const {gateway, advance} = harness(t, {audit: event => audit.push(event)});
  const idle = client(gateway, null);
  const oversized = client(gateway, null);
  assert.equal(oversized.send('hello', {junk: '长'.repeat(1400)}).code, 'MESSAGE_TOO_LARGE');
  advance(4999);
  assert.deepEqual(idle.closed, []);
  advance(1);
  assert.deepEqual(idle.closed, ['AUTH_TIMEOUT']);
  const owner = 'moderated';
  const p = client(gateway, {ticket: ticket({sub: owner})}), near = client(gateway);
  near.move(1);
  for (let i = 0; i < 10; i++) assert.equal(p.move(i).ok, true);
  assert.equal(p.move(10).code, 'RATE_LIMITED');
  advance(1000);
  assert.equal(p.move(0).ok, true);
  for (let i = 0; i < 3; i++) assert.equal(p.send('chat', {text: 'private chat text'}).ok, true);
  assert.equal(p.send('chat', {text: 'fourth'}).code, 'RATE_LIMITED');
  advance(5000);
  assert.equal(p.send('chat', {text: 'window reset'}).ok, true);
  assert.equal(p.send('ban', {targetId: near.hello.actorId}).code, 'UNKNOWN_ACTION');
  assert.equal(gateway.moderate('mute', p.hello.actorId).ok, true);
  assert.equal(p.send('chat', {text: 'muted'}).code, 'MUTED');
  assert.equal(near.received('chat').length, 4);
  assert.equal(gateway.moderate('kick', p.hello.actorId).ok, true);
  assert.deepEqual(p.closed, ['KICKED']);
  const again = client(gateway, {ticket: ticket({sub: owner, exp: epoch / 1000 + 65})});
  const banned = gateway.moderate('ban', again.hello.actorId);
  assert.equal(banned.ok, true);
  assert.deepEqual(again.closed, ['BANNED']);
  assert.equal(client(gateway, {ticket: ticket({sub: owner})}).hello.code, 'BANNED');
  assert.equal(gateway.moderate('unban', banned.target).ok, true);
  assert.equal(client(gateway, {ticket: ticket({sub: owner})}).hello.ok, true);
  assert.equal(near.send('chat', {text: '长'.repeat(350)}).code, 'MESSAGE_TOO_LARGE');
  assert.deepEqual(audit.map(event => event.action), ['mute', 'kick', 'ban', 'unban']);
  assert.ok(audit.every(event => Object.keys(event).sort().join(',') === 'action,at,target'));
  assert.ok(!JSON.stringify(audit).includes(owner));
  assert.deepEqual(gateway.readAudit(), audit);
});

test('WebSocket adapter uses the exact path and Origin, forwards text and drains writes', async t => {
  const {gateway} = harness(t);
  const server = new EventEmitter(), ws = new EventEmitter();
  const writes = [];
  ws.send = (text, options, done) => {
    assert.deepEqual(options, {binary: false, compress: false});
    writes.push(JSON.parse(text));
    queueMicrotask(done);
  };
  ws.close = () => {};
  ws.terminate = () => {};
  const origins = ['https://game.example.test'];
  const detach = attachCityGateway(server, gateway, {allowedOrigins: origins,
    webSocketServer: {options: {noServer: true, perMessageDeflate: false, maxPayload: 4096},
      handleUpgrade(_req, _socket, _head, accept) { accept(ws); }}});
  t.after(detach);
  const rejected = [];
  const socket = {end: value => rejected.push(value)};
  server.emit('upgrade', {url: '/not-city', headers: {origin: 'https://bad.test'}}, socket, Buffer.alloc(0));
  assert.deepEqual(rejected, []);
  server.emit('upgrade', {url: '/city', headers: {origin: 'https://bad.test'}}, socket, Buffer.alloc(0));
  assert.match(rejected[0], /403 Forbidden/);
  server.emit('upgrade', {url: '/city', headers: {origin: origins[0]}}, socket, Buffer.alloc(0));
  ws.emit('message', Buffer.from(json({type: 'hello', ...pack('changsha')})), false);
  ws.emit('message', Buffer.from(json({type: 'position', x: 0, z: 0})), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes[0].type, 'welcome');
  ws.emit('close');
  assert.equal(gateway.stats().reserved, 1);
});

function createBruteForceOracle(lineEpoch = 'EPOCH') {
  const actors = new Map();
  const subscribers = new Map();
  const OUTBOUND_BYTES = 8192;

  function makeFrames({enter, delta, leave, seq}) {
    const base = {v: 2, type: 'aoi', lineEpoch, seq};
    const newPart = () => ({enter: [], delta: [], leave: []});
    const parts = [];
    let part = newPart();
    let bytes = Buffer.byteLength(JSON.stringify({...base, ...part})) + 64;
    const emptyBytes = bytes;
    for (const [kind, updates] of Object.entries({leave, enter, delta})) {
      for (const update of updates) {
        const size = Buffer.byteLength(JSON.stringify(update)) + 1;
        if (bytes + size > OUTBOUND_BYTES) {
          parts.push(part);
          part = newPart();
          bytes = emptyBytes;
        }
        part[kind].push(update);
        bytes += size;
      }
    }
    if (bytes !== emptyBytes) parts.push(part);
    return parts.map((fields, index) => JSON.stringify({...base, part: index + 1, parts: parts.length, ...fields}));
  }

  return {
    upsert(actorId, state) {
      actors.set(actorId, structuredClone(state));
    },
    remove(actorId) {
      actors.delete(actorId);
    },
    forget(observerId) {
      subscribers.delete(observerId);
    },
    resetBaseline(observerId) {
      subscribers.get(observerId)?.visible.clear();
    },
    diffFrames(observerId, pinnedIds = []) {
      if (!subscribers.has(observerId)) subscribers.set(observerId, {visible: new Map(), seq: 0});
      const sub = subscribers.get(observerId);
      const pinned = new Set(pinnedIds);
      const observer = actors.get(observerId);
      const visible = new Map();
      const enter = [], delta = [], leave = [];
      if (observer) {
        for (const [actorId, state] of actors) {
          if (actorId === observerId) continue;
          const last = sub.visible.get(actorId);
          const radius = last ? 100 : 80;
          const ok = pinned.has(actorId) || Math.hypot(observer.x - state.x, observer.z - state.z) <= radius;
          if (!ok) continue;
          visible.set(actorId, state);
          if (last && JSON.stringify(last) === JSON.stringify(state)) continue;
          (last ? delta : enter).push({actorId, state: structuredClone(state)});
        }
      }
      for (const id of sub.visible.keys()) if (!visible.has(id)) leave.push(id);
      sub.visible = visible;
      if (enter.length || delta.length || leave.length) sub.seq++;
      return makeFrames({enter, delta, leave, seq: sub.seq});
    },
  };
}

function normalizeAoiFrame(raw, lineEpoch) {
  const parsed = JSON.parse(raw);
  if (parsed.type !== 'aoi' && parsed.type !== 'aoi_reset') return null;
  assert.equal(parsed.lineEpoch, lineEpoch);
  parsed.lineEpoch = 'EPOCH';
  if (parsed.type === 'aoi') {
    parsed.enter.sort((a, b) => a.actorId.localeCompare(b.actorId));
    parsed.delta.sort((a, b) => a.actorId.localeCompare(b.actorId));
    parsed.leave.sort();
  }
  return JSON.stringify(parsed);
}

function normalizeOracleFrame(raw) {
  const parsed = JSON.parse(raw);
  if (parsed.type === 'aoi') {
    parsed.enter.sort((a, b) => a.actorId.localeCompare(b.actorId));
    parsed.delta.sort((a, b) => a.actorId.localeCompare(b.actorId));
    parsed.leave.sort();
  }
  return JSON.stringify(parsed);
}

test('differential oracle: dispersed, dense, same-pos, teleport, exact 80/100m boundaries, resync, backpressure, carpool, pins, reconnect', t => {
  const {gateway, advance} = harness(t, {lineCap: 30});
  const oracle = createBruteForceOracle('EPOCH');
  const rawFrames = new Map();
  const oracleFrames = new Map();
  const shops = new Map();
  const seats = new Map();
  const blocked = new Set();
  const dirty = new Set();

  function openTracked(sub, appearance = {}) {
    const raw = [];
    const messages = [];
    const state = {blocked: false, blockNext: false};
    const connection = gateway.open({
      send(text) {
        assert.ok(Buffer.byteLength(text) <= 8192);
        raw.push(text);
        messages.push(JSON.parse(text));
        if (state.blockNext) {
          state.blockNext = false;
          state.blocked = true;
          return false;
        }
        return !state.blocked;
      },
      close() {},
    });
    const send = (type, payload = {}) => connection.receive(json({type, ...payload}));
    const hello = send('hello', {...pack('changsha'), ticket: ticket({sub}), appearance});
    assert.equal(hello.ok, true);
    const id = hello.actorId;
    rawFrames.set(id, raw);
    if (!oracleFrames.has(id)) oracleFrames.set(id, []);
    const p = {id, sub, appearance, raw, messages, state, connection, send, lineEpoch: hello.lineEpoch};
    return p;
  }

  function pinsFor(id) {
    const pinned = new Set();
    const shopId = shops.get(id);
    if (shopId) {
      for (const [otherId, s] of shops) if (s === shopId) pinned.add(otherId);
    }
    for (const [passengerId, seat] of seats) {
      if (passengerId === id) pinned.add(seat.driverId);
      if (seat.driverId === id) pinned.add(passengerId);
    }
    return pinned;
  }

  function oracleFlush(id) {
    if (blocked.has(id) || !dirty.has(id)) return;
    dirty.delete(id);
    const frames = oracle.diffFrames(id, pinsFor(id));
    oracleFrames.get(id).push(...frames);
  }

  function oracleRefresh(players) {
    for (const p of players) {
      if (!p.online) continue;
      dirty.add(p.id);
      oracleFlush(p.id);
    }
  }

  function assertAllMatch(players, label) {
    for (const p of players) {
      const actual = p.raw.map(r => normalizeAoiFrame(r, p.lineEpoch)).filter(Boolean);
      const expected = oracleFrames.get(p.id).map(normalizeOracleFrame);
      assert.deepEqual(actual, expected, `frame mismatch for ${p.sub} at ${label}`);
    }
  }

  const players = ['p0', 'p1', 'p2', 'p3', 'p4'].map(sub => {
    const p = openTracked(sub);
    p.online = true;
    return p;
  });
  // Initial welcomes triggered refresh (no positions yet -> 0 AOI frames)
  oracleRefresh(players);
  assertAllMatch(players, 'initial');

  function stepMove(p, x, z = 0, {y = 0, vehicleId = null} = {}) {
    const res = p.send('position', {x, y, z, vehicleId});
    assert.equal(res.ok, true);
    p.pos = {x, y, z, vehicleId};
    oracle.upsert(p.id, {...p.pos, appearance: p.appearance});
    for (const [passengerId, seat] of seats) {
      if (seat.driverId === p.id) {
        const passenger = players.find(m => m.id === passengerId);
        if (passenger?.online) {
          passenger.pos = {...p.pos};
          oracle.upsert(passengerId, {...p.pos, appearance: passenger.appearance, seat});
        }
      }
    }
    oracleRefresh(players);
  }

  // 1. Exact boundary checks: 80.0m enter, 80.0001m no-enter, 100.0m stay, 100.0001m leave
  stepMove(players[0], 0, 0);
  stepMove(players[1], 80.0001, 0);
  assertAllMatch(players, '80.0001m no-enter');
  stepMove(players[1], 80.0, 0);
  assertAllMatch(players, '80.0m enter');
  stepMove(players[1], 100.0, 0);
  assertAllMatch(players, '100.0m stay');
  stepMove(players[1], 100.0001, 0);
  assertAllMatch(players, '100.0001m leave');

  // 2. Dispersed, same position, cross-cell teleport, dense cluster
  stepMove(players[2], 500, 500);
  stepMove(players[3], 1000, -500);
  stepMove(players[4], 1500, 1500);
  assertAllMatch(players, 'dispersed');

  // Same position (no-op diff)
  stepMove(players[2], 500, 500);
  assertAllMatch(players, 'same-pos');

  // Cross-cell teleport into cluster around (0, 0)
  stepMove(players[1], 10, 0);
  stepMove(players[2], 15, 0);
  stepMove(players[3], 20, 0);
  stepMove(players[4], 25, 0);
  assertAllMatch(players, 'dense-cluster');

  // Cross-cell teleport out
  stepMove(players[4], 2000, 2000);
  assertAllMatch(players, 'teleport-out');

  advance(1000);

  // 3. aoi_resync followed immediately by single-actor move
  assert.equal(players[0].send('aoi_resync').ok, true);
  oracleFrames.get(players[0].id).push(JSON.stringify({v: 2, type: 'aoi_reset', lineEpoch: 'EPOCH'}));
  oracle.resetBaseline(players[0].id);
  dirty.add(players[0].id);
  oracleFlush(players[0].id);
  stepMove(players[1], 12, 0);
  assertAllMatch(players, 'resync-then-single-move');

  // 4. aoi_reset triggering backpressure -> RESYNC_BUSY -> multiple moves -> drain() byte-for-byte
  players[0].state.blockNext = true;
  assert.equal(players[0].send('aoi_resync').ok, true);
  assert.equal(players[0].state.blocked, true);
  blocked.add(players[0].id);
  oracleFrames.get(players[0].id).push(JSON.stringify({v: 2, type: 'aoi_reset', lineEpoch: 'EPOCH'}));
  oracle.resetBaseline(players[0].id);
  dirty.add(players[0].id);
  assert.equal(players[0].send('aoi_resync').code, 'RESYNC_BUSY');
  stepMove(players[1], 14, 0);
  stepMove(players[1], 16, 0);
  stepMove(players[2], 18, 0);
  assertAllMatch(players, 'resync-backpressure-before-drain');
  players[0].state.blocked = false;
  players[0].connection.drain();
  blocked.delete(players[0].id);
  oracleFlush(players[0].id);
  assertAllMatch(players, 'resync-backpressure-after-drain');

  advance(1000);

  // 5. Carpool: board, driver move, vehicle change (auto-alight), re-board, alight
  stepMove(players[0], 0, 0, {vehicleId: 'hybrid-sedan'});
  stepMove(players[1], 1, 0);
  assert.equal(players[1].send('carpool_board', {targetId: players[0].id}).ok, true);
  const req = players[0].messages.filter(m => m.type === 'carpool_request').at(-1);
  assert.equal(players[0].send('carpool_reply', {targetId: players[1].id, requestId: req.requestId, accept: true}).ok, true);
  const seat = {driverId: players[0].id, vehicleId: 'hybrid-sedan', seatIndex: 0};
  seats.set(players[1].id, seat);
  oracle.upsert(players[1].id, {...players[0].pos, appearance: players[1].appearance, seat});
  oracleRefresh(players);
  assertAllMatch(players, 'carpool-board');

  // Driver drives far away with passenger (pinned together)
  stepMove(players[0], 300, 0, {vehicleId: 'hybrid-sedan'});
  assertAllMatch(players, 'carpool-driver-move');

  // Driver changes vehicle -> passenger alights automatically
  assert.equal(players[0].send('position', {x: 305, y: 0, z: 0, vehicleId: null}).ok, true);
  players[0].pos = {x: 305, y: 0, z: 0, vehicleId: null};
  seats.delete(players[1].id);
  players[1].pos = {x: 305, y: 0, z: 0, vehicleId: null};
  oracle.upsert(players[0].id, {...players[0].pos, appearance: players[0].appearance});
  oracle.upsert(players[1].id, {...players[1].pos, appearance: players[1].appearance});
  oracleRefresh(players);
  assertAllMatch(players, 'carpool-vehicle-change');

  advance(1000);

  // 6. Noodle shop pins + disconnect & reconnect
  const shop = NOODLE_SHOPS[0];
  stepMove(players[0], shop.x, shop.z);
  stepMove(players[1], shop.x + 1, shop.z);
  assert.equal(players[0].send('noodle_join', {shopId: shop.id}).ok, true);
  shops.set(players[0].id, shop.id);
  oracleRefresh(players);
  assert.equal(players[1].send('noodle_join', {shopId: shop.id}).ok, true);
  shops.set(players[1].id, shop.id);
  oracleRefresh(players);
  assertAllMatch(players, 'noodle-shop-pins');

  // Disconnect players[1] and reconnect within 15s reservation
  players[1].connection.disconnect();
  players[1].online = false;
  oracle.forget(players[1].id);
  oracle.remove(players[1].id);
  oracleRefresh(players);
  assertAllMatch(players, 'after-disconnect');

  const reconnected = openTracked('p1');
  reconnected.online = true;
  reconnected.pos = players[1].pos;
  // Reset raw/oracle histories for reconnected transport since it is a fresh socket
  oracleFrames.set(reconnected.id, []);
  players[1] = reconnected;
  oracle.upsert(reconnected.id, {...reconnected.pos, appearance: reconnected.appearance});
  oracleRefresh(players);
  assertAllMatch(players, 'after-reconnect');
});

test('reverseVisible cleans up on resetBaseline, forgetSubscriber, and computeActorDiff leave', () => {
  const grid = createAoiGrid({lineEpoch: 'epoch'});
  grid.upsertActor('obs', {x: 0, z: 0});
  grid.upsertActor('a', {x: 10, z: 0});
  grid.upsertActor('b', {x: 20, z: 0});
  assert.equal(grid.computeSubscriberDiff('obs').enter.length, 2);

  // Move a and b far outside 5x5 neighborhood without recomputing obs yet -> still in reverseVisible
  grid.upsertActor('a', {x: 1000, z: 0});
  grid.upsertActor('b', {x: 1200, z: 0});
  assert.equal(grid.collectAffectedObservers('a').has('obs'), true);
  assert.equal(grid.collectAffectedObservers('b').has('obs'), true);

  // resetBaseline clears reverseVisible AND forces computeActorDiff to do full sync
  grid.resetBaseline('obs');
  assert.equal(grid.collectAffectedObservers('a').has('obs'), false);
  assert.equal(grid.collectAffectedObservers('b').has('obs'), false);

  // Bring both back; computeActorDiff with only ['a'] must still re-enter BOTH a and b
  grid.upsertActor('a', {x: 10, z: 0});
  grid.upsertActor('b', {x: 20, z: 0});
  const afterReset = grid.computeActorDiff('obs', ['a']);
  assert.deepEqual(afterReset.enter.map(item => item.actorId).sort(), ['a', 'b']);

  // computeActorDiff leave cleans reverseVisible
  grid.upsertActor('b', {x: 1200, z: 0});
  const leaveDiff = grid.computeActorDiff('obs', ['b']);
  assert.deepEqual(leaveDiff.leave, ['b']);
  assert.equal(grid.collectAffectedObservers('b').has('obs'), false);

  // forgetSubscriber cleans reverseVisible
  grid.upsertActor('a', {x: 1000, z: 0});
  assert.equal(grid.collectAffectedObservers('a').has('obs'), true);
  grid.forgetSubscriber('obs');
  assert.equal(grid.collectAffectedObservers('a').has('obs'), false);
});

test('repeated same-position updates still enforce RATE_LIMITED on 11th call with zero AOI frames', t => {
  const {gateway, advance} = harness(t);
  const a = client(gateway), b = client(gateway);
  assert.equal(a.move(0, 0).ok, true);
  assert.equal(b.move(10, 0).ok, true);
  advance(1000);
  const aBefore = a.received('aoi').length;
  const bBefore = b.received('aoi').length;
  for (let i = 0; i < 10; i++) {
    assert.equal(b.move(10, 0).ok, true);
  }
  assert.equal(b.move(10, 0).code, 'RATE_LIMITED');
  assert.equal(a.received('aoi').length, aBefore);
  assert.equal(b.received('aoi').length, bBefore);
});

test('computeSubscriberDiff and computeActorDiff default clone: true do not leak internal state', () => {
  const grid = createAoiGrid({lineEpoch: 'epoch'});
  grid.upsertActor('obs', {x: 0, z: 0});
  const initial = {
    x: 10, y: 0, z: 0, vehicleId: null,
    appearance: {hair: 'short', outfit: 'casual'},
    seat: {driverId: 'drv', vehicleId: 'hybrid-sedan', seatIndex: 0},
  };
  grid.upsertActor('actor', initial);
  const first = grid.computeSubscriberDiff('obs');
  first.enter[0].state.x = 9999;
  first.enter[0].state.appearance.hair = 'mutated';
  first.enter[0].state.seat.seatIndex = 99;

  grid.resetBaseline('obs');
  const second = grid.computeSubscriberDiff('obs');
  assert.deepEqual(second.enter[0].state, initial);

  const updated = {...initial, x: 15, appearance: {hair: 'long', outfit: 'casual'}};
  const res = grid.upsertActor('actor', updated);
  assert.deepEqual(res, {changed: true, posChanged: true, cellChanged: false});
  const actorDiff = grid.computeActorDiff('obs', ['actor']);
  actorDiff.delta[0].state.x = -500;
  actorDiff.delta[0].state.appearance.hair = 'corrupted';

  grid.resetBaseline('obs');
  const third = grid.computeSubscriberDiff('obs');
  assert.deepEqual(third.enter[0].state, updated);

  // Crossing a 64m cell boundary sets cellChanged: true
  assert.deepEqual(grid.upsertActor('actor', {...updated, x: 70}), {changed: true, posChanged: true, cellChanged: true});
  assert.deepEqual(grid.upsertActor('actor', updated), {changed: true, posChanged: true, cellChanged: true});

  // Unknown nested structure falls back to isDeepStrictEqual / structuredClone
  const nested = {x: 15, z: 0, extra: {tags: ['a', 'b']}};
  assert.deepEqual(grid.upsertActor('actor', nested), {changed: true, posChanged: false, cellChanged: false});
  assert.deepEqual(grid.upsertActor('actor', {x: 15, z: 0, extra: {tags: ['a', 'b']}}), {changed: false, posChanged: false, cellChanged: false});
  assert.deepEqual(grid.upsertActor('actor', {x: 15, z: 0, extra: {tags: ['a', 'c']}}), {changed: true, posChanged: false, cellChanged: false});
});

function createStrictGridOrderOracle(lineEpoch) {
  const CELL_WIDTH = 64;
  const ENTER_RADIUS = 80;
  const LEAVE_RADIUS = 100;
  const SEARCH_CELLS = Math.ceil(LEAVE_RADIUS / CELL_WIDTH);
  const OUTBOUND_BYTES = 8192;
  const actors = new Map();
  const cells = new Map();
  const subscribers = new Map();

  function addToCell(id, x, z) {
    let col = cells.get(x);
    if (!col) { col = new Map(); cells.set(x, col); }
    let cell = col.get(z);
    if (!cell) { cell = new Set(); col.set(z, cell); }
    cell.add(id);
  }

  function removeFromCell(id, x, z) {
    const col = cells.get(x);
    const cell = col?.get(z);
    if (!cell) return;
    cell.delete(id);
    if (!cell.size) {
      col.delete(z);
      if (!col.size) cells.delete(x);
    }
  }

  function makeFrames({enter, delta, leave, seq}) {
    const base = {v: 2, type: 'aoi', lineEpoch, seq};
    const newPart = () => ({enter: [], delta: [], leave: []});
    const parts = [];
    let part = newPart();
    let bytes = Buffer.byteLength(JSON.stringify({...base, ...part})) + 64;
    const emptyBytes = bytes;
    for (const [kind, updates] of Object.entries({leave, enter, delta})) {
      for (const update of updates) {
        const size = Buffer.byteLength(JSON.stringify(update)) + 1;
        if (bytes + size > OUTBOUND_BYTES) {
          parts.push(part);
          part = newPart();
          bytes = emptyBytes;
        }
        part[kind].push(update);
        bytes += size;
      }
    }
    if (bytes !== emptyBytes) parts.push(part);
    return parts.map((fields, index) => JSON.stringify({...base, part: index + 1, parts: parts.length, ...fields}));
  }

  return {
    upsert(actorId, state) {
      const x = Math.floor(state.x / CELL_WIDTH);
      const z = Math.floor(state.z / CELL_WIDTH);
      const prev = actors.get(actorId);
      if (prev && JSON.stringify(prev.state) === JSON.stringify(state)) return;
      actors.set(actorId, {x, z, state: structuredClone(state)});
      if (!prev) addToCell(actorId, x, z);
      else if (prev.x !== x || prev.z !== z) {
        removeFromCell(actorId, prev.x, prev.z);
        addToCell(actorId, x, z);
      }
    },
    diffFrames(observerId, pinnedIds = []) {
      if (!subscribers.has(observerId)) subscribers.set(observerId, {visible: new Map(), seq: 0});
      const sub = subscribers.get(observerId);
      const pinned = new Set(pinnedIds);
      const candidates = new Set(pinned);
      const observer = actors.get(observerId);
      if (observer) {
        for (let dx = -SEARCH_CELLS; dx <= SEARCH_CELLS; dx++) {
          for (let dz = -SEARCH_CELLS; dz <= SEARCH_CELLS; dz++) {
            for (const id of cells.get(observer.x + dx)?.get(observer.z + dz) ?? []) candidates.add(id);
          }
        }
      }
      const enter = [], delta = [], leave = [];
      const visible = new Map();
      for (const actorId of candidates) {
        if (actorId === observerId) continue;
        const actor = actors.get(actorId);
        if (!observer || !actor) continue;
        const last = sub.visible.get(actorId);
        const radius = last ? LEAVE_RADIUS : ENTER_RADIUS;
        if (!pinned.has(actorId) && Math.hypot(observer.state.x - actor.state.x, observer.state.z - actor.state.z) > radius) continue;
        visible.set(actorId, actor.state);
        if (last && JSON.stringify(last) === JSON.stringify(actor.state)) continue;
        (last ? delta : enter).push({actorId, state: structuredClone(actor.state)});
      }
      for (const id of sub.visible.keys()) if (!visible.has(id)) leave.push(id);
      sub.visible = visible;
      if (enter.length || delta.length || leave.length) sub.seq++;
      return makeFrames({enter, delta, leave, seq: sub.seq});
    },
  };
}

test('strict un-sorted frame-by-frame JSON equality: mixed-3clusters trajectory', t => {
  const {gateway, advance} = harness(t, {lineCap: 30});
  const players = Array.from({length: 30}, () => {
    const rawAoi = [];
    let welcome = null;
    const connection = gateway.open({
      send(text) {
        const parsed = JSON.parse(text);
        if (parsed.type === 'welcome') welcome = parsed;
        else if (parsed.type === 'aoi') rawAoi.push(text);
        return true;
      },
      close() {},
    });
    const send = (type, payload = {}) => connection.receive(json({type, ...payload}));
    const hello = send('hello', {...pack('changsha')});
    assert.equal(hello.ok, true);
    return {id: hello.actorId, welcome, rawAoi, send, connection};
  });

  const oracle = createStrictGridOrderOracle(players[0].welcome.lineEpoch);
  const expected = players.map(() => []);
  const moveAndSync = (i, x, z) => {
    assert.equal(players[i].send('position', {x, y: 0, z, vehicleId: null}).ok, true);
    oracle.upsert(players[i].id, {x, y: 0, z, vehicleId: null, appearance: {}});
    for (let k = 0; k < players.length; k++) {
      expected[k].push(...oracle.diffFrames(players[k].id));
    }
  };

  for (let i = 0; i < 30; i++) {
    const cluster = Math.floor(i / 10);
    const local = i % 10;
    moveAndSync(i, cluster * 500 + local * 3, (local % 3) * 3);
  }
  for (let j = 1; j <= 30; j++) {
    advance(125);
    for (let i = 0; i < 30; i++) {
      const cluster = Math.floor(i / 10);
      const local = i % 10;
      if (i % 5 === 0 && j % 6 === 0) {
        const targetCluster = (cluster + (j / 6)) % 3;
        moveAndSync(i, targetCluster * 500 + local * 3, (local % 3) * 3);
      } else if (i % 3 === 0) {
        const curCluster = (i % 5 === 0) ? (cluster + Math.floor(j / 6)) % 3 : cluster;
        moveAndSync(i, curCluster * 500 + local * 3, (local % 3) * 3);
      } else {
        const curCluster = (i % 5 === 0) ? (cluster + Math.floor(j / 6)) % 3 : cluster;
        moveAndSync(i, curCluster * 500 + local * 3 + j * 0.2, (local % 3) * 3);
      }
    }
  }

  let totalFrames = 0;
  for (let i = 0; i < players.length; i++) {
    totalFrames += players[i].rawAoi.length;
    assert.deepEqual(players[i].rawAoi, expected[i], `strict frame mismatch for player ${i}`);
  }
  assert.ok(totalFrames > 5000);
});

test('strict un-sorted frame-by-frame JSON equality: same-cell 80m enter followed by batch leave', t => {
  const {gateway} = harness(t, {lineCap: 30});
  const makePlayer = () => {
    const rawAoi = [];
    let welcome = null;
    const connection = gateway.open({
      send(text) {
        const parsed = JSON.parse(text);
        if (parsed.type === 'welcome') welcome = parsed;
        else if (parsed.type === 'aoi') rawAoi.push(text);
        return true;
      },
      close() {},
    });
    const send = (type, payload = {}) => connection.receive(json({type, ...payload}));
    const hello = send('hello', {...pack('changsha')});
    assert.equal(hello.ok, true);
    return {id: hello.actorId, welcome, rawAoi, send};
  };

  const obs = makePlayer();
  const a0 = makePlayer(); // cell (-1, 0)
  const a1 = makePlayer(); // cell (1, 0), initially >80m (85, 0)
  const a2 = makePlayer(); // cell (1, 0), initially <=80m (75, 0)
  const a3 = makePlayer(); // cell (0, 1), initially <=80m (10, 65)
  const all = [obs, a0, a1, a2, a3];

  const oracle = createStrictGridOrderOracle(obs.welcome.lineEpoch);
  const expected = all.map(() => []);
  const moveAndSync = (p, x, z) => {
    assert.equal(p.send('position', {x, y: 0, z, vehicleId: null}).ok, true);
    oracle.upsert(p.id, {x, y: 0, z, vehicleId: null, appearance: {}});
    for (let k = 0; k < all.length; k++) {
      expected[k].push(...oracle.diffFrames(all[k].id));
    }
  };

  moveAndSync(obs, 0, 0);
  moveAndSync(a0, -10, 0);
  moveAndSync(a1, 85, 0); // cell (1, 0), outside 80m
  moveAndSync(a2, 75, 0); // cell (1, 0), inside 80m (inserted after a1 in cell (1, 0))
  moveAndSync(a3, 10, 65); // cell (0, 1), inside 80m

  // Same-cell move crossing 80m enter boundary: a1 must keep its cell slot before a2 and a3
  moveAndSync(a1, 79, 0);
  // Batch leave triggered by observer teleporting far away
  moveAndSync(obs, 1000, 1000);

  const lastLeave = JSON.parse(obs.rawAoi.at(-1)).leave;
  assert.deepEqual(lastLeave, [a0.id, a3.id, a1.id, a2.id]);
  for (let i = 0; i < all.length; i++) {
    assert.deepEqual(all[i].rawAoi, expected[i], `strict frame mismatch for player ${i}`);
  }
});

test('strict un-sorted frame-by-frame JSON equality: backpressure multi-actor merge, drain and fragmentation order', t => {
  const {gateway, advance} = harness(t, {lineCap: 55});
  const appearance = {hair: 'h'.repeat(40), outfit: 'o'.repeat(40), palette: 'p'.repeat(40)};
  const makePlayer = () => {
    const rawAoi = [];
    const state = {blocked: false};
    let welcome = null;
    const connection = gateway.open({
      send(text) {
        assert.ok(Buffer.byteLength(text) <= 8192);
        const parsed = JSON.parse(text);
        if (parsed.type === 'welcome') welcome = parsed;
        else if (parsed.type === 'aoi') rawAoi.push(text);
        return !state.blocked;
      },
      close() {},
    });
    const send = (type, payload = {}) => connection.receive(json({type, ...payload}));
    const hello = send('hello', {...pack('changsha'), appearance});
    assert.equal(hello.ok, true);
    return {id: hello.actorId, welcome, rawAoi, state, send, connection};
  };

  const obs = makePlayer();
  const peers = Array.from({length: 50}, () => makePlayer());
  const all = [obs, ...peers];

  const oracle = createStrictGridOrderOracle(obs.welcome.lineEpoch);
  const expected = new Map(all.map(p => [p.id, []]));
  const dirty = new Set();
  const blocked = new Set();

  const oracleFlush = p => {
    if (blocked.has(p.id) || !dirty.has(p.id)) return;
    dirty.delete(p.id);
    expected.get(p.id).push(...oracle.diffFrames(p.id));
  };
  const moveAndSync = (p, x, z) => {
    assert.equal(p.send('position', {x, y: 0, z, vehicleId: null}).ok, true);
    oracle.upsert(p.id, {x, y: 0, z, vehicleId: null, appearance});
    for (const m of all) {
      dirty.add(m.id);
      oracleFlush(m);
    }
  };

  // Place observer at origin and peers across multiple cells:
  // peers[0..19]: visible in range; peers[20..49]: initially outside 80m
  moveAndSync(obs, 0, 0);
  for (let i = 0; i < 20; i++) {
    moveAndSync(peers[i], (i % 2 === 0 ? -1 : 1) * (10 + i * 2), (i % 3) * 10);
  }
  for (let i = 20; i < 50; i++) {
    moveAndSync(peers[i], 85 + (i - 20) * 0.5, (i % 3) * 5);
  }

  advance(1000);
  // Trigger backpressure on obs: first write while blocked succeeds and sets blockedAt
  obs.state.blocked = true;
  moveAndSync(peers[0], 11, 0);
  blocked.add(obs.id);

  // While obs is blocked, coalesce multiple actors: leaves, deltas (same-cell), and enters (same-cell & cross-cell)
  for (let i = 1; i <= 6; i++) moveAndSync(peers[i], 500 + i * 10, 0); // leave
  for (let i = 7; i <= 16; i++) moveAndSync(peers[i], (i % 2 === 0 ? -1 : 1) * (10 + i * 2) + 0.5, (i % 3) * 10); // same-cell delta
  for (let i = 20; i < 50; i++) moveAndSync(peers[i], 65 + (i - 20) * 0.4, (i % 3) * 5); // enter (>8192 bytes total -> fragmented)

  const beforeDrainCount = obs.rawAoi.length;
  obs.state.blocked = false;
  obs.connection.drain();
  blocked.delete(obs.id);
  oracleFlush(obs);

  const drainedFrames = obs.rawAoi.slice(beforeDrainCount).map(f => JSON.parse(f));
  assert.ok(drainedFrames.length > 1, 'expected multi-part fragmented AOI frames after drain');
  assert.ok(drainedFrames.every((f, idx) => f.part === idx + 1 && f.parts === drainedFrames.length));
  assert.ok(drainedFrames.some(f => f.leave.length > 0));
  assert.ok(drainedFrames.some(f => f.enter.length > 0));
  assert.ok(drainedFrames.some(f => f.delta.length > 0));

  for (const p of all) {
    assert.deepEqual(p.rawAoi, expected.get(p.id), `strict frame mismatch for ${p.id}`);
  }
});
