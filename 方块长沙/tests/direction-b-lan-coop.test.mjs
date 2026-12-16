import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {startRoomServer} from '../server/room-server.mjs';
import {createEconomyState, ECONOMY_CODES} from '../src/economy-core.mjs';
import {openEconomyStore} from '../src/economy-store.mjs';
import {commitNoodleShiftPay, createEconomyUi} from '../src/economy-ui.mjs';
import {setLocale} from '../src/i18n.mjs';
import {createMultiplayerClient, STATE_INTERVAL_MS} from '../src/multiplayer-client.mjs';
import {carpoolSeatPose, interpolatePeer} from '../src/multiplayer-peers.mjs';
import {NOODLE_SHOPS} from '../src/noodle-shop.mjs';
import {NOODLE_RECEIPT_PROTOCOL_PREFIX, readCoopEvent} from '../src/room-protocol.mjs';
import {vehicleSpec} from '../src/vehicle-contract.mjs';
import {indexedDBFixture} from './delivery-ledger.test.mjs';

async function until(read, label) {
  for (let i = 0; i < 300; i++) {
    const value = read();
    if (value) return value;
    await delay(5);
  }
  assert.fail(label);
}

async function roomFixture(t) {
  let timestamp = 0;
  const server = await startRoomServer({now: () => timestamp});
  t.after(server.close);
  return async ({name, roomCode = 'COOP'}) => {
    const peers = new Map(), errors = [], receipts = [];
    const receiptProtocol = NOODLE_RECEIPT_PROTOCOL_PREFIX + randomBytes(16).toString('hex');
    const client = createMultiplayerClient({
      WebSocketType: function (url) {
        const socket = new WebSocket(url, receiptProtocol);
        socket.addEventListener('message', ({data}) => {
          const event = readCoopEvent(JSON.parse(data));
          if (event?.type === 'noodle_receipt') receipts.push(event.receipt);
        });
        return socket;
      },
      onCoop: event => { if (event.type === 'coop_error') errors.push(event); },
      onPeer: ({peerId, state}) => peers.set(peerId, state),
      onDrop: id => peers.delete(id),
    });
    t.after(client.leave);
    async function join() {
      assert.ok(client.join({server: server.url, roomCode, name}));
      await until(() => client.status === 'joined', 'expected WebSocket room welcome');
      assert.ok(client.supportsCoop());
    }
    await join();
    return {
      client, peers, receipts, join,
      get id() { return client.selfId; },
      publish(fields) {
        timestamp += STATE_INTERVAL_MS;
        client.update(() => ({x: 0, y: 0, z: 0, yaw: 0, mode: 'walk', heldItem: null, ...fields}), timestamp);
      },
      send(type, fields) { assert.ok(client.act(type, fields), type); },
      async error(action, code) {
        const result = await until(() => errors.shift(), code);
        assert.deepEqual({action: result.action, code: result.code}, {action, code});
      },
    };
  };
}

test('two room clients earn +3/+2 in their personal profiles and reconnect without double pay', async t => {
  const connect = await roomFixture(t);
  const a = await connect({name: 'Cook'}), b = await connect({name: 'Server'});
  const outsider = await connect({name: 'Other room', roomCode: 'SOLO'});
  const spectator = await connect({name: 'Same room spectator'});
  const dbA = indexedDBFixture({legacy: {...createEconomyState(), balance: 73, namespace: 'offline'}});
  const dbB = indexedDBFixture({legacy: {...createEconomyState(), balance: 17}});
  const storeA = openEconomyStore(dbA);
  let storeB = openEconomyStore(dbB);
  t.after(() => { storeA.close(); storeB.close(); });
  const [shop] = NOODLE_SHOPS;
  a.publish({x: shop.x, z: shop.z}); b.publish({x: 0, z: 0});
  a.send('noodle_join'); b.send('noodle_join');
  await b.error('noodle_join', 'OUT_OF_SHOP_RANGE');
  await until(() => a.client.getNoodleState()?.participants.includes(a.id), 'first worker joined');
  b.publish({x: shop.x, z: shop.z}); b.send('noodle_join');
  const initial = await until(() => b.client.getNoodleState()?.participants.length === 2 &&
    b.client.getNoodleState(), 'two workers joined');
  const {id: orderId, order} = initial.order;
  assert.equal(Object.hasOwn(initial, 'roomLedger'), false);
  a.send('noodle_claim', {station: 'order'});
  await until(() => b.client.getNoodleState()?.locks.order === a.id, 'shared order lock');
  b.send('noodle_claim', {station: 'order'});
  await b.error('noodle_claim', 'NOODLE_STATION_TAKEN');
  a.send('noodle_step', {orderId, station: 'order'});
  await until(() => b.client.getNoodleState()?.order.nextStation === 'boil', 'shared boil step');
  b.send('noodle_claim', {station: 'boil'});
  b.send('noodle_step', {orderId, station: 'boil', preparation: order.noodle === 'flat' ? 'round' : 'flat'});
  await b.error('noodle_step', 'NOODLE_WRONG_PREPARATION');
  b.send('noodle_step', {orderId, station: 'boil', preparation: order.noodle});
  await until(() => a.client.getNoodleState()?.order.nextStation === 'top', 'shared topping step');
  a.send('noodle_claim', {station: 'top'});
  a.send('noodle_step', {orderId, station: 'top', preparation: order.main});
  await until(() => b.client.getNoodleState()?.order.nextStation === 'serve', 'shared serve step');
  b.send('noodle_claim', {station: 'serve'});
  b.send('noodle_step', {orderId, station: 'serve'});
  b.send('noodle_step', {orderId, station: 'serve'});
  await b.error('noodle_step', 'NOODLE_WRONG_STEP');
  const payA = await until(() => a.receipts.shift(), 'first worker received a personal receipt');
  const payB = await until(() => b.receipts.shift(), 'second worker received a personal receipt');
  await until(() => spectator.client.getNoodleState()?.order.id !== orderId &&
    spectator.client.getNoodleState()?.order, 'spectator saw the next bowl');
  assert.deepEqual([payA.actorId, payB.actorId, payA.eventId, payB.eventId, payA.amount, payB.amount],
    [a.id, b.id, orderId, orderId, 3, 2]);
  assert.equal(spectator.receipts.length, 0);
  assert.equal(outsider.receipts.length, 0);
  assert.equal(outsider.client.getNoodleState(), null);
  assert.equal((await commitNoodleShiftPay(storeA, payB, a.id)).code, ECONOMY_CODES.INVALID_OUTCOME);
  assert.equal((await commitNoodleShiftPay(storeA, {...payA, amount: 5}, a.id)).code, ECONOMY_CODES.INVALID_OUTCOME);
  assert.equal((await commitNoodleShiftPay(storeA, payA, a.id)).snapshot.balance, 76);
  assert.equal((await commitNoodleShiftPay(storeB, payB, b.id)).snapshot.balance, 19);
  a.send('noodle_receipt_ack', {eventId: orderId});
  spectator.send('noodle_receipt_ack', {eventId: orderId});
  spectator.publish({x: shop.x, z: shop.z});
  spectator.send('noodle_claim', {station: 'order'});
  await spectator.error('noodle_claim', 'NOODLE_ACTOR_REQUIRED');

  b.send('noodle_claim', {station: 'order'});
  await until(() => a.client.getNoodleState()?.locks.order === b.id, 'leaving worker owns order lock');
  b.send('noodle_leave');
  await until(() => a.client.getNoodleState()?.participants.length === 1 &&
    !a.client.getNoodleState().locks.order, 'explicit leave released the lock');
  b.send('noodle_join'); b.send('noodle_claim', {station: 'order'});
  await until(() => a.client.getNoodleState()?.locks.order === b.id, 'worker reclaimed after rejoining');
  b.client.leave();
  await until(() => a.client.getNoodleState()?.participants.length === 1 &&
    !a.client.getNoodleState().locks.order, 'disconnect released the lock');
  storeB.close();
  storeB = openEconomyStore(dbB);
  await b.join();
  assert.equal(b.id, payB.actorId);
  const resent = await until(() => b.receipts.shift(), 'same actor received the unacknowledged receipt');
  assert.deepEqual(resent, payB);
  assert.equal((await storeB.snapshot()).snapshot.balance, 19);
  const replay = await commitNoodleShiftPay(storeB, resent, b.id);
  assert.equal(replay.replayed, true);
  assert.equal(replay.snapshot.balance, 19);
  assert.equal(replay.snapshot.ledger.length, 1);
  b.send('noodle_receipt_ack', {eventId: orderId});
  a.send('noodle_claim', {station: 'order'});
  await until(() => a.client.getNoodleState()?.locks.order === a.id, 'remaining worker can continue');
  a.client.leave();
  await until(() => b.client.getNoodleState()?.participants.length === 0, 'last worker left the counter');
  await a.join();
  assert.equal(a.id, payA.actorId);
  a.publish({x: shop.x, z: shop.z});
  a.send('noodle_claim', {station: 'order'});
  await a.error('noodle_claim', 'NOODLE_ACTOR_REQUIRED');
  assert.deepEqual(a.receipts, []);
});

test('carpool assigns real seats, follows moving pose, and releases on every driver exit', async t => {
  const connect = await roomFixture(t);
  const driver = await connect({name: 'Driver'}), friend = await connect({name: 'Friend'});
  const bike = kind => ({mode: 'bike', ride: {kind}});
  const sedan = bike('luxury-sedan');
  const seat = () => friend.client.getCarpool();
  const board = () => friend.send('carpool_board', {targetId: driver.id});
  const driverAt = kind => until(() => friend.peers.get(driver.id)?.ride?.kind === kind, kind);
  driver.publish(bike('skateboard')); friend.publish({});
  await driverAt('skateboard');
  board(); await friend.error('carpool_board', 'NO_PASSENGER_SEAT');
  driver.publish(sedan); friend.publish({x: 9});
  await driverAt('luxury-sedan');
  board(); await friend.error('carpool_board', 'CARPOOL_OUT_OF_RANGE');
  friend.publish({}); board();
  const front = await until(seat, 'friend boarded the front passenger seat');
  assert.equal(front.seatIndex, 0);
  assert.equal(front.vehicleId, 'luxury-sedan');
  await until(() => driver.client.getCarpool(friend.id)?.seatIndex === 0, 'driver saw the assignment');
  const from = friend.peers.get(driver.id);
  driver.publish({...sedan, x: 3, z: -2, yaw: Math.PI / 2});
  const to = await until(() => friend.peers.get(driver.id)?.x === 3 && friend.peers.get(driver.id), 'driver moved');
  const midpoint = interpolatePeer(null, from, 0);
  interpolatePeer(midpoint, to, .05);
  assert.ok(midpoint.x > from.x && midpoint.x < to.x);
  const startSeat = carpoolSeatPose(from, front), endSeat = carpoolSeatPose(to, front);
  assert.notDeepEqual(startSeat, endSeat);
  assert.equal(endSeat.yaw, to.yaw);
  assert.ok(Math.abs(Math.hypot(endSeat.x - to.x, endSeat.z - to.z) -
    Math.hypot(startSeat.x - from.x, startSeat.z - from.z)) < 1e-9);
  friend.send('carpool_alight');
  await until(() => !seat() && !driver.client.getCarpool(friend.id), 'voluntary alight broadcast');

  const capacity = vehicleSpec('luxury-sedan').rideFeel.passengerCapacity;
  const riders = [friend];
  for (let index = 1; index <= capacity; index++) riders.push(await connect({name: `Rider ${index}`}));
  for (const [index, rider] of riders.entries()) {
    driver.publish(sedan);
    rider.publish({});
    rider.send('carpool_board', {targetId: driver.id});
    if (index === capacity) await rider.error('carpool_board', 'VEHICLE_FULL');
    else assert.equal((await until(() => rider.client.getCarpool(), 'seat assignment')).seatIndex, index);
  }
  driver.publish(bike('skateboard'));
  await until(() => riders.every(rider => !rider.client.getCarpool()), 'single-seat vehicle clears passengers');
  driver.publish(sedan); friend.publish({});
  await driverAt('luxury-sedan');
  board(); await until(seat, 'friend boarded again');
  driver.publish({});
  await until(() => !seat(), 'driver dismount cleared seat');
  driver.publish(sedan); friend.publish({});
  await driverAt('luxury-sedan');
  board(); await until(seat, 'friend boarded before disconnect');
  const driverId = driver.id;
  driver.client.leave();
  await until(() => !seat() && !friend.peers.has(driverId), 'driver disconnect cleared the seat and peer');
  assert.equal(friend.client.status, 'joined');
});

test('the game HTTP server accepts same-origin room joins and rejects cross-origin upgrades', {timeout: 10_000}, async t => {
  const processUnderTest = spawn(process.execPath, ['scripts/serve.mjs'], {
    env: {...process.env, PORT: '0'}, stdio: 'pipe', windowsHide: true,
  });
  const exited = once(processUnderTest, 'exit');
  t.after(async () => { processUnderTest.kill(); await exited; });
  const [line] = await once(processUnderTest.stdout, 'data');
  const origin = JSON.parse(line.toString()).local;
  const server = origin.replace('http:', 'ws:') + '/__game_room';
  const socketFor = requestOrigin => class extends WebSocket {
    constructor(url) { super(url, {headers: {Origin: requestOrigin}}); }
  };
  for (const [requestOrigin, expected] of [[origin, 'joined'], ['https://elsewhere.example', 'failed']]) {
    const client = createMultiplayerClient({WebSocketType: socketFor(requestOrigin), onCoop() {}});
    try {
      assert.ok(client.join({server, roomCode: 'COOP', name: 'Player'}));
      await until(() => client.status === expected, expected);
      assert.equal(client.supportsCoop(), expected === 'joined');
    } finally { client.leave(); }
  }
});

test('the English noodle counter shows claims and its own preparation control', async t => {
  setLocale('en');
  t.after(() => setLocale('zh-CN'));
  const panel = {innerHTML: '', querySelector: () => null};
  const state = {working: true, selfId: 'worker', peerName: () => 'Friend',
    order: {nextStation: 'boil', order: {noodle: 'flat', main: 'shredded-pork', heat: 'mild'}},
    locks: {boil: 'worker', order: 'other'}};
  const ui = createEconomyUi({shopPanel: panel, onFoodOrder() {}, onNoodleShift() {}, getLanNoodleShift: () => state});
  await ui.handleAction('open-food', 'noodles');
  assert.match(panel.innerHTML, /data-lan-shift-choice/);
  assert.match(panel.innerHTML, /data-sku="lan-claim-order" disabled>Claim order counter<\/button><span>Friend/);
  assert.match(panel.innerHTML, /data-sku="lan-step-boil">/);
  assert.doesNotMatch(panel.innerHTML, /Your room earnings|Total room earnings/);
});
