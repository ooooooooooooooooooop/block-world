import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import * as THREE from 'three';
import {startRoomServer} from '../server/room-server.mjs';
import {createEconomyState, settle} from '../src/economy-core.mjs';
import {DELIVERY_ROUTES} from '../src/delivery-routes.mjs';
import {createMultiplayerClient, STATE_INTERVAL_MS} from '../src/multiplayer-client.mjs';
import {createMultiplayerPeers} from '../src/multiplayer-peers.mjs';
import {MAX_PAYLOAD_BYTES, PROTOCOL_VERSION, RIDE_CAPABILITY, RIDE_SNAPSHOT_TTL_MS,
  validateClientMessage} from '../src/room-protocol.mjs';
import {deliveryRideRoutes, RIDE_INVITE_MS} from '../src/ride-challenge.mjs';

const wire = {v: 1, type: 'state', seq: 0, x: 0, y: 0, z: 0, yaw: 0, mode: 'bike', heldItem: null};
const scooter = {kind: 'scooter', horn: 'scooter-horn-dual', stunt: 'wheelie', pitch: -.25, phase: .7};
const privateFields = {balance: 800, inventory: {scooter: 1}, order: 'order', income: 13, settlementId: 'receipt'};
const fishing = {phase: 'waiting', rodSku: 'basic-rod', bend: 0, tension: 0, castProgress: 1,
  fishId: null, weightG: null};
const route = {id: 'test-route', start: {x: 0, y: 0, z: 0}, finish: {x: 50, y: 0, z: 0}};

async function waitFor(read, description) {
  for (let i = 0; i < 200; i++) {
    const value = read();
    if (value) return value;
    await delay(5);
  }
  assert.fail(description);
}

async function connect(server, name, ride = RIDE_CAPABILITY) {
  const socket = new WebSocket(server.url);
  const messages = [];
  socket.addEventListener('message', ({data}) => {
    assert.ok(Buffer.byteLength(data) <= MAX_PAYLOAD_BYTES);
    messages.push(JSON.parse(data));
  });
  await once(socket, 'open');
  const send = (type, fields) => socket.send(JSON.stringify({...fields, v: 1, type}));
  const next = async match => {
    const index = await waitFor(() => {
      const i = messages.findIndex(match);
      return i < 0 ? null : {i};
    }, `${name} did not receive the expected frame: ${JSON.stringify(messages)}`);
    return messages.splice(index.i, 1)[0];
  };
  send('join', {name, roomCode: 'RIDE', ride});
  const welcome = await next(event => event.type === 'welcome');
  async function barrier() {
    send('join', {name, roomCode: 'RIDE'});
    await next(event => event.code === 'already_joined');
  }
  return {socket, send, next, messages, barrier, id: welcome.peerId, welcome,
    state: (seq, fields) => send('state', {...wire, seq, ...fields})};
}

test('v1 keeps ride and fishing independent and strips forged equipment and private data', () => {
  assert.equal(PROTOCOL_VERSION, 1);
  assert.equal(MAX_PAYLOAD_BYTES, 1024);
  assert.equal(STATE_INTERVAL_MS, 80);
  assert.deepEqual(validateClientMessage(wire), wire);
  const {ride} = validateClientMessage({...wire, ...privateFields,
    ride: {...scooter, ...privateFields, modelId: 'forged', rear: 'scooter-rear-forged', paint: scooter.horn}});
  assert.deepEqual(ride, {kind: 'scooter', modelId: 'scooter', paint: null, horn: scooter.horn,
    rear: null, front: null, wind: null, stunt: 'wheelie', phase: .7, lean: 0, pitch: -.25});
  assert.deepEqual(validateClientMessage({...wire, ride: scooter, fishing}), {...wire, ride, fishing: null});
  assert.deepEqual(validateClientMessage({...wire, mode: 'fish', ride: scooter, fishing}),
    {...wire, mode: 'fish', ride: null, fishing});
  assert.equal(validateClientMessage({...wire, ride: []}), null);
  assert.equal(validateClientMessage({...wire, ride: {kind: 'jet'}}), null);
  const bounded = validateClientMessage({...wire, ride: {...scooter, pitch: Infinity, phase: 20, lean: 300}}).ride;
  assert.equal(bounded.pitch, 0);
  assert.equal(bounded.phase, 1);
  assert.ok(bounded.lean < 1);
});

test('room rejects overlong packets and never replays a stale ride action on join or reconnect', async t => {
  const room = await startRoomServer();
  t.after(room.close);
  const host = await connect(room, 'Host');
  const old = await connect(room, 'Old', null);
  host.state(4, {ride: {...scooter, ...privateFields}});
  const first = await old.next(m => m.type === 'peer_state');
  assert.equal(first.ride.stunt, 'wheelie');
  for (const key of Object.keys(privateFields)) assert.ok(!Object.hasOwn(first.ride, key));
  host.state(3, {ride: {...scooter, stunt: 'skid'}});
  await host.barrier();
  assert.equal(old.messages.some(m => m.type === 'peer_state'), false);

  const witness = await connect(room, 'Witness');
  const snapshot = witness.welcome.peers.find(peer => peer.peerId === host.id).state;
  assert.equal(snapshot.seq, 4);
  assert.equal(snapshot.ride.horn, scooter.horn);
  assert.deepEqual([snapshot.ride.stunt, snapshot.ride.phase, snapshot.ride.pitch], ['none', 0, 0]);
  host.state(5, {ride: scooter});
  host.send('ride_horn', {seq: 2});
  await witness.next(m => m.type === 'peer_ride_horn' && m.seq === 2);
  host.send('ride_horn', {seq: 1});
  await host.barrier();
  assert.ok(!witness.messages.some(m => m.type === 'peer_ride_horn'));
  assert.ok(!old.messages.some(m => m.type === 'peer_ride_horn'));

  const oldId = host.id;
  const closed = once(host.socket, 'close');
  host.state(6, {ride: {kind: 'scooter', inventory: '坏'.repeat(400)}});
  assert.equal((await closed)[0].code, 1009);
  await witness.next(m => m.type === 'peer_leave' && m.peerId === oldId);
  const again = await connect(room, 'Host');
  assert.notEqual(again.id, oldId);
  assert.ok(!again.welcome.peers.some(peer => peer.peerId === oldId));
  again.state(0, {ride: scooter});
  await witness.next(m => m.type === 'peer_state' && m.peerId === again.id && m.seq === 0);
});

test('default room routes use the delivery pickup and handoff coordinates', async t => {
  const room = await startRoomServer();
  t.after(room.close);
  const a = await connect(room, 'A');
  const b = await connect(room, 'B');
  const {routeId, pickup, checkpoints} = DELIVERY_ROUTES[0];
  a.send('ride_invite', {targetId: b.id, routeId});
  const {route} = await b.next(m => m.status === 'invited');
  const position = ({x, y, z}) => ({x, y, z});
  assert.deepEqual(route, {id: routeId, start: position(pickup), finish: position(checkpoints.at(-1))});
});

test('room arbitrates race readiness, finishes and lifecycle while a real client observes without ledger writes', async t => {
  let now = 0;
  const rideRoutes = deliveryRideRoutes([{routeId: route.id, pickup: route.start, checkpoints: [route.finish]}]);
  const room = await startRoomServer({now: () => now, rideRoutes});
  t.after(room.close);
  const a = await connect(room, 'A');
  const b = await connect(room, 'B');
  const change = (peer, status) => peer.next(m => m.type === 'ride_challenge' && m.status === status);
  const invite = async () => {
    a.send('ride_invite', {targetId: b.id, routeId: route.id});
    return (await change(b, 'invited')).challengeId;
  };
  let challengeId = await invite();
  now += RIDE_INVITE_MS;
  b.send('ride_reply', {challengeId, accepted: true});
  await change(b, 'expired');
  await b.next(m => m.code === 'ride_challenge_unavailable');

  challengeId = await invite();
  b.send('ride_reply', {challengeId, accepted: false});
  await change(a, 'declined');
  challengeId = await invite();
  a.send('ride_cancel', {challengeId});
  await change(b, 'cancelled');

  challengeId = await invite();
  a.state(0, {x: 40});
  b.state(0, {x: 40, ride: scooter});
  await Promise.all([a.barrier(), b.barrier()]);
  b.send('ride_reply', {challengeId, accepted: true});
  assert.equal((await change(a, 'staging')).challengeId, challengeId);

  const economy = settle(createEconomyState(), {
    activityId: 'street-skill-challenge', outcome: 'excellent', settlementId: 'local-test',
  }).snapshot;
  assert.ok(economy.balance > 0);
  const saved = structuredClone(economy);
  const results = [];
  const connection = createMultiplayerClient({now: () => now, onChallenge: received => results.push(received)});
  t.after(connection.leave);
  assert.ok(connection.join({server: room.url, roomCode: 'ride', name: 'Spectator'}));
  const joined = await waitFor(() => results.find(event => event.status === 'staging'), 'spectator needs staging snapshot');
  assert.equal(joined.challengeId, challengeId);
  assert.ok(!joined.participantIds.includes(joined.selfId));
  assert.ok(connection.act('ride_cancel', {challengeId}));
  await waitFor(() => results.find(event => event.status === 'unavailable'), 'spectator must not cancel');
  connection.update(() => ({...wire, x: route.start.x}));

  a.state(1);
  b.state(1, {ride: scooter});
  const start = await change(a, 'racing');
  assert.deepEqual(start.riders.map(({ready, vehicle}) => [ready, vehicle]), [[true, 'bike'], [true, 'scooter']]);
  assert.equal(start.elapsedMs, 0);
  a.send('ride_finish', {challengeId, winnerId: a.id});
  await a.next(m => m.code === 'invalid_message');

  now += 100;
  a.state(2, {x: 50});
  await a.barrier();
  assert.ok(!a.messages.some(m => m.type === 'ride_challenge' && m.riders.some(r => r.timeMs !== null)));
  now += 3000;
  a.state(3, {x: 50});
  const first = await a.next(m => m.status === 'racing' && m.riders[0].timeMs !== null);
  assert.equal(first.riders[0].timeMs, 3100);
  now += 80;
  b.state(2, {x: 50, ride: scooter});
  const result = await change(a, 'finished');
  assert.equal(result.winnerId, a.id);
  assert.deepEqual(result.riders.map(rider => rider.timeMs), [3100, 3180]);
  assert.equal((await waitFor(() => results.find(m => m.status === 'finished'), 'spectator needs results')).winnerId, a.id);
  assert.deepEqual(economy, saved);

  challengeId = await invite();
  b.send('ride_leave', {challengeId});
  await change(a, 'left');
  challengeId = await invite();
  b.socket.close();
  assert.equal((await change(a, 'left')).challengeId, challengeId);
});

test('remote rig swaps models, updates equipment and frees rider resources', t => {
  const previous = globalThis.document;
  globalThis.document = {createElement: () => ({getContext: () => ({
    measureText: () => ({width: 40}), fillRect() {}, strokeRect() {}, fillText() {},
  })})};
  t.after(() => {globalThis.document = previous;});
  const scene = new THREE.Scene();
  const horns = [];
  const peers = createMultiplayerPeers({scene, getLocale: () => 'en', onRideHorn: horn => horns.push(horn)});
  t.after(peers.clear);
  const friend = {peerId: 'friend', name: 'Friend'};
  function state(seq, at, ride, mode = 'bike') {
    friend.state = validateClientMessage({...wire, seq, mode, ...(ride !== undefined && {ride})});
    peers.receive(friend, 'state', at);
  }
  const render = at => peers.render(at, 0, 0, 0, 0);
  state(0, 0, undefined, 'walk');
  render(0);
  assert.ok(!scene.getObjectByName('shared-bike'));
  assert.ok(!scene.getObjectByName('scooter'));
  state(1, 80);
  render(80);
  assert.ok(peers.inspect()[0].bike);
  state(2, 160, scooter);
  render(240);
  const model = scene.getObjectByName('scooter');
  assert.ok(model?.visible);
  assert.equal(peers.inspect()[0].ride.pitch, -.25);
  assert.ok(!peers.inspect()[0].bike);
  peers.receive(friend, 'ride_horn', 240, {seq: 1});
  render(240);
  render(250);
  assert.deepEqual(horns.map(horn => horn.sku), [scooter.horn]);

  const equipped = model.getObjectByName('scooter-dual-horn');
  assert.ok(equipped?.visible);
  state(3, 250, {...scooter, horn: null});
  render(250);
  assert.equal(equipped.visible, false);
  state(2, 255, scooter);
  render(255);
  assert.equal(equipped.visible, false);
  render(250 + RIDE_SNAPSHOT_TTL_MS);
  assert.equal(peers.inspect()[0].ride.stunt, 'none');
  assert.equal(peers.inspect()[0].ride.pitch, 0);
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);
  const geometry = model.getObjectByProperty('isInstancedMesh', true).geometry;
  let released = false;
  geometry.addEventListener('dispose', () => {released = true;});
  peers.clear();
  assert.equal(released, true);
  assert.equal(scene.children.length, 0);
});
