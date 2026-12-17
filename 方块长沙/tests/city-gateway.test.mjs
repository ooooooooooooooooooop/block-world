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
