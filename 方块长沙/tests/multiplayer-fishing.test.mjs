import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {startRoomServer} from '../server/room-server.mjs';
import {createEconomyState, settle} from '../src/economy-core.mjs';
import {createMultiplayerClient, STATE_INTERVAL_MS} from '../src/multiplayer-client.mjs';
import {createMultiplayerPeers} from '../src/multiplayer-peers.mjs';
import {FISHING_SNAPSHOT_TTL_MS, MAX_ROOM_PEERS, validateClientMessage} from '../src/room-protocol.mjs';

const position = {x:2048, y:12, z:1024, yaw:.25, mode:'fish', heldItem:null};
const caught = {phase:'caught', rodSku:'elastic-rod', bend:.6, tension:.4, castProgress:1,
  fishId:'grass-carp', weightG:1300};
const casting = {...caught, phase:'casting', castProgress:.45, fishId:null, weightG:null};
const fighting = {...casting, phase:'fighting', bend:.86, tension:.83, castProgress:1};
const wireState = {v:1, type:'state', seq:2, ...position};

test('only accepts catalog fishing IDs, paired weight and bounded motion values', () => {
  for (const patch of [
    {phase:'reel'}, {rodSku:'plain-bait'}, {rodSku:'__proto__'}, {fishId:'made-up-fish'},
    {weightG:Infinity}, {weightG:0}, {weightG:2601}, {weightG:'1300'}, {fishId:null},
    {bend:1.001}, {tension:-.001}, {castProgress:NaN}, {castProgress:null},
  ]) assert.equal(validateClientMessage({...wireState, fishing:{...caught, ...patch}}), null);
  for (const fishing of [true, [], {}, 'caught']) assert.equal(validateClientMessage({...wireState, fishing}), null);
  assert.deepEqual(validateClientMessage(wireState), wireState);
  assert.deepEqual(validateClientMessage({...wireState, fishing:null}), {...wireState, fishing:null});
  assert.deepEqual(validateClientMessage({...wireState, fishing:caught}), {...wireState, fishing:caught});
});

function fixture(t) {
  const labels = [];
  const previous = globalThis.document;
  globalThis.document = {createElement: () => ({getContext: () => ({
    measureText: () => ({width:80}), fillRect(){}, strokeRect(){}, fillText:text => labels.push(text),
  })})};
  t.after(() => {globalThis.document = previous;});
  const scene = new THREE.Scene();
  const peers = createMultiplayerPeers({scene, getLocale: () => 'zh-CN'});
  t.after(peers.clear);
  return {scene, peers, labels};
}

test('new river species keep their identity, weight bounds, hand mesh and peer label', t => {
  const {peers, labels} = fixture(t);
  let seq = 0;
  for (const [fishId, min, max] of [['yellow-catfish',70,300], ['black-carp',2200,6800]]) {
    const message = weightG => ({...wireState, seq, fishing:{...caught, fishId, weightG}});
    for (const weight of [min-1, max+1]) assert.equal(validateClientMessage(message(weight)), null);
    for (const weight of [min,max]) {
      const state = validateClientMessage(message(weight));
      assert.deepEqual(state, message(weight));
      const now = ++seq * 100;
      peers.receive({peerId:'friend', name:'Friend', state}, 'state', now);
      peers.render(now,2048,1024,2048,1024);
      const hand = peers.actors()[0].root.getObjectByName('street-life-hand');
      assert.equal(hand.userData.fishTrophy.speciesId, fishId);
      assert.ok(hand.children.some(node=>node.isMesh && node.visible));
      assert.ok(labels.includes(weight+' 克'));
    }
  }
});

test('animates nearby fishing, culls far props and clears expiry, exit and disconnect', t => {
  const {scene, peers, labels} = fixture(t);
  const member = {peerId:'friend', name:'Friend'};
  function update(fishing, at, other = {}) {
    member.state = {...position, fishing, ...other};
    peers.receive(member, 'state', at);
  }
  const render = (at, distance = 0) => peers.render(at, 2048, 1024, 2048 + distance, 1024);
  const current = () => peers.inspect()[0];
  update(casting, 0);
  render(0);
  assert.equal(current().pose, 'casting');
  const rig = scene.getObjectByName('fishing-visuals');
  assert.equal(rig.visible, true);
  const rod = rig.getObjectByName('fishing-rod');
  const vertices = rod.geometry.attributes.position.array;
  const castingRod = vertices.slice();
  const person = peers.actors()[0].root;
  const castingArm = person.getObjectByName('street-life-hand').getWorldPosition(new THREE.Vector3());
  update(fighting, 80);
  render(80);
  assert.equal(current().pose, 'fighting');
  assert.equal(rod.visible, true);
  assert.notDeepEqual(vertices, castingRod);
  assert.notDeepEqual(person.getObjectByName('street-life-hand').getWorldPosition(new THREE.Vector3()), castingArm);
  assert.deepEqual(current().fishing, fighting);

  update(caught, 160, {heldItem:'fish-trophy'});
  render(160);
  assert.equal(current().pose, 'raise-fish');
  assert.equal(current().held, 'fish-trophy');
  assert.ok(labels.includes('1300 克'));
  assert.equal(scene.getObjectsByProperty('isSprite', true).length, 2);
  render(161, 50);
  assert.equal(current().visible, true);
  assert.equal(current().fishing, null);
  assert.equal(current().held, null);
  assert.equal(rig.visible, false);
  assert.equal(scene.getObjectsByProperty('isSprite', true).length, 1);
  render(162);
  assert.deepEqual(current().fishing, caught);
  render(160 + FISHING_SNAPSHOT_TTL_MS);
  assert.equal(current().fishing, null);
  assert.equal(current().held, null);
  assert.equal(current().pose, 'idle');

  update(caught, 1200);
  render(1200);
  member.seatId = 'river:stool:0';
  peers.receive(member, 'seat', 1210);
  assert.equal(current().fishing, null);
  member.seatId = null;
  peers.receive(member, 'seat', 1220);
  render(1220);
  assert.equal(current().fishing, null);
  update(caught, 1240);
  render(1240);
  assert.deepEqual(current().fishing, caught);
  update(null, 1280, {mode:'walk'});
  assert.equal(current().fishing, null);
  assert.equal(scene.getObjectsByProperty('isSprite', true).length, 1);
  update(fighting, 1360);
  render(1360);
  scene.traverse(node => assert.equal(Boolean(node.isPointLight), false));
  peers.remove(member.peerId);
  assert.deepEqual(peers.inspect(), []);
  assert.equal(rig.visible, false);
  for (let index = 0; index < 20; index++) {
    const peerId = `rejoined-${index}`;
    const at = 1440 + index * STATE_INTERVAL_MS;
    peers.receive({peerId, name:'Friend', state:{...position, fishing:casting}}, 'state', at);
    render(at);
    assert.equal(rig.visible, true);
    peers.remove(peerId);
    assert.equal(rig.visible, false);
  }
  assert.ok(rig.children.length <= MAX_ROOM_PEERS - 1);
  peers.clear();
  assert.equal(scene.children.length, 0);
});

test('live clients exchange fishing snapshots and disconnect without touching either wallet', {timeout:5000}, async t => {
  const room = await startRoomServer();
  t.after(room.close);
  const {peers} = fixture(t);
  const hostWallet = settle(createEconomyState(), {
    activityId:'street-stall-order', settlementId:'host-ledger', outcome:'standard',
  }).snapshot;
  const guestWallet = settle(createEconomyState(), {
    activityId:'street-skill-challenge', settlementId:'guest-ledger', outcome:'excellent',
  }).snapshot;
  const originals = structuredClone([hostWallet, guestWallet]);
  assert.notEqual(hostWallet.balance, guestWallet.balance);
  const guestSeen = Promise.withResolvers(), hostSeen = Promise.withResolvers();
  const gestured = Promise.withResolvers(), guestCleared = Promise.withResolvers();
  const enter = async (name, hooks) => {
    const joined = Promise.withResolvers();
    const client = createMultiplayerClient({...hooks, now:() => 0,
      onStatus: status => { if (status === 'joined') joined.resolve(); },
      onSocial: event => assert.fail(`unexpected social event ${event.type}`),
    });
    t.after(client.leave);
    assert.equal(client.join({server:room.url, roomCode:'WPFISH', name}), true);
    await joined.promise;
    return client;
  };
  const host = await enter('Host', {
    onPeer: (member, event, at, action) => {
      peers.receive(member, event, at, action);
      if (event !== 'state') return;
      if (member.state.fishing === null) guestCleared.resolve(member.state);
      else if (member.state.fishing.phase === 'caught') guestSeen.resolve(member.state);
      else gestured.resolve(member.state);
    },
    onDrop: peerId => peers.remove(peerId),
    onClear: peers.clear,
  });
  const guest = await enter('Guest', {
    onPeer: (member, event) => { if (event === 'state') hostSeen.resolve(member.state); },
  });
  const forged = {balance:99999, fishBasket:{ghost:{}}, fishReceipts:{ghost:'sold'},
    settlementId:'fish-sale:ghost', command:'sellCatch'};
  host.update(() => ({...position, ...forged, fishing:{...fighting, ...forged}}), 0);
  guest.update(() => ({...position, ...forged, fishing:{...caught, ...forged}}), 0);
  assert.deepEqual(await hostSeen.promise, {...wireState, seq:0, fishing:fighting});
  assert.deepEqual(await guestSeen.promise, {...wireState, seq:0, fishing:caught});
  for (const type of ['keepCatch', 'sellCatch', 'releaseCatch', 'beginFishingCast', 'selectFishingGear']) {
    assert.equal(guest.act(type, forged), false);
  }
  peers.render(0, 2048, 1024, 2048, 1024);
  assert.equal(peers.inspect()[0].pose, 'raise-fish');
  guest.update(() => ({...position, mode:'walk'}), STATE_INTERVAL_MS);
  assert.equal((await guestCleared.promise).fishing, null);
  assert.equal(peers.inspect()[0].fishing, null);
  guest.update(() => ({...position, fishing:casting}), 2 * STATE_INTERVAL_MS);
  assert.deepEqual((await gestured.promise).fishing, casting);
  peers.render(0, 2048, 1024, 2048, 1024);
  assert.deepEqual(peers.inspect()[0].fishing, casting);
  host.leave();
  assert.deepEqual(peers.inspect(), []);
  assert.deepEqual([hostWallet, guestWallet], originals);
});
