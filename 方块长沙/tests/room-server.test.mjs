import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startRoomServer } from '../server/room-server.mjs';
import { BUBBLE_PRESETS, FISHING_SNAPSHOT_TTL_MS, GIFT_INVITE_MS, MAX_PAYLOAD_BYTES,
  MAX_ROOM_PEERS, SOCIAL_CAPABILITY } from '../server/room-protocol.mjs';

const join = { v: 1, type: 'join', roomCode: 'Cs01', name: '小湘', avatar: 'rider' };
const state = { v: 1, type: 'state', seq: 1, x: -2, y: 0, z: 3, yaw: 0.5, mode: 'bike', heldItem: 'tofu-cup' };
const social = {social: SOCIAL_CAPABILITY};

async function fixture(t, options) {
  const server = await startRoomServer(options);
  t.after(server.close);
  return server;
}

async function client(server, origin) {
  const socket = new WebSocket(server.url, origin ? { headers: { Origin: origin } } : undefined);
  const closed = once(socket, 'close').then(([event]) => event.code);
  const messages = [];
  socket.addEventListener('message', event => {
    assert.ok(Buffer.byteLength(event.data) <= MAX_PAYLOAD_BYTES);
    messages.push(JSON.parse(event.data));
  });
  await once(socket, 'open');
  return {
    socket, closed,
    send: message => socket.send(JSON.stringify(message)),
    next: async () => {
      for (let i = 0; i < 200 && !messages.length; i++) await delay(5);
      assert.ok(messages.length, 'expected a server message');
      return messages.shift();
    },
  };
}

async function enter(server, changes) {
  const conn = await client(server);
  conn.send({ ...join, ...changes });
  const welcome = await conn.next();
  assert.equal(welcome.type, 'welcome');
  return { ...conn, welcome };
}

test('room handshake, sanitized names and latest state in the welcome roster', async t => {
  const server = await fixture(t);
  const a = await enter(server, { name: '<b>' + '湘'.repeat(20) + '</b>', avatar: 'p1-1211234' });
  assert.deepEqual(a.welcome.peers, []);
  a.send(state);
  // A response on this connection orders the state update before the next join.
  a.send(join);
  assert.equal((await a.next()).code, 'already_joined');
  const b = await enter(server, { roomCode: 'CS01', avatar: 'p1-2121234' });
  const [peer] = b.welcome.peers;
  assert.equal(peer.peerId, a.welcome.peerId);
  assert.equal(peer.name, '湘'.repeat(16));
  assert.equal(peer.avatar, 'p1-1211234');
  assert.equal(peer.state.heldItem, 'tofu-cup');
  assert.deepEqual(await a.next(), { v: 1, type: 'peer_join', peerId: b.welcome.peerId, name: '小湘', avatar: 'p1-2121234', state: null });
});

test('state, bilingual preset and pose reach only room peers in both directions', async t => {
  const server = await fixture(t);
  const a = await enter(server);
  const b = await enter(server);
  await a.next();
  const outsider = await enter(server, { roomCode: 'CS02' });
  const bubble = { v: 1, type: 'bubble', presetId: BUBBLE_PRESETS[0].id };
  const pose = { v: 1, type: 'pose', poseId: 'wave' };
  for (const [sender, receiver, msg] of [[a, b, state], [b, a, bubble], [a, b, pose]]) {
    sender.send(msg);
    assert.deepEqual(await receiver.next(), { ...msg, type: 'peer_' + msg.type, peerId: sender.welcome.peerId });
  }
  outsider.send(join);
  assert.equal((await outsider.next()).code, 'already_joined');
});

test('ninth join gets room_full and a policy close', async t => {
  const server = await fixture(t);
  for (let i = 0; i < MAX_ROOM_PEERS; i++) await enter(server);
  const extra = await client(server);
  extra.send(join);
  assert.equal((await extra.next()).code, 'room_full');
  assert.equal(await extra.closed, 1008);
});

test('mixed v1 room relays only approved fishing fields and expires the roster snapshot', async t => {
  let time = 0;
  const server = await fixture(t, {now: () => time});
  const fisher = await enter(server, social);
  const legacy = await enter(server);
  await fisher.next();
  const fishing = {phase:'caught', rodSku:'basic-rod', bend:.3, tension:.4, castProgress:1,
    fishId:'grass-carp', weightG:1300};
  const fraud = {balance:1234, fishBasket:{}, fishReceipts:{}, settlementId:'fish-sale:abc', operation:'sellCatch'};
  const caught = {...state, mode:'fish', heldItem:'fish-trophy', fishing};
  fisher.send({...caught, ...fraud, fishing:{...fishing, ...fraud}});
  const relay = {peerId:fisher.welcome.peerId, type:'peer_state'};
  assert.deepEqual(await legacy.next(), {...caught, ...relay});
  legacy.send(state);
  assert.deepEqual(await fisher.next(), {...state, type:'peer_state', peerId:legacy.welcome.peerId});
  fisher.send({...caught, seq:0, fishing:null});
  fisher.send({...caught, seq:2, fishing:{...fishing, weightG:50000}});
  assert.equal((await fisher.next()).code, 'invalid_message');

  time = FISHING_SNAPSHOT_TTL_MS - 1;
  const fresh = await enter(server);
  assert.deepEqual(fresh.welcome.peers[0].state.fishing, fishing);
  assert.equal(fresh.welcome.peers[0].state.seq, caught.seq);
  assert.equal((await legacy.next()).type, 'peer_join');
  time++;
  const late = await enter(server);
  assert.equal(late.welcome.peers[0].state.fishing, null);
  assert.equal(late.welcome.peers[0].state.heldItem, null);
  assert.equal((await legacy.next()).type, 'peer_join');
  fisher.send({...caught, seq:2, fishing:null});
  assert.deepEqual(await legacy.next(), {...caught, ...relay, seq:2, heldItem:null, fishing:null});
  fisher.socket.close(1000);
  assert.deepEqual(await legacy.next(), {v:1, type:'peer_leave', peerId:fisher.welcome.peerId});
});

test('invalid messages are private errors and oversized packets close only their sender', async t => {
  const server = await fixture(t);
  const a = await enter(server);
  const b = await enter(server);
  await a.next();
  for (const raw of [
    JSON.stringify({ v: 1, type: 'bubble', presetId: '<script>' }),
    JSON.stringify(state).replace('"x":-2', '"x":1e400'),
    '{',
  ]) {
    b.socket.send(raw);
    assert.equal((await b.next()).code, 'invalid_message');
  }
  b.socket.send('湘'.repeat(Math.ceil(MAX_PAYLOAD_BYTES / 3)));
  assert.equal(await b.closed, 1009);
  assert.deepEqual(await a.next(), { v: 1, type: 'peer_leave', peerId: b.welcome.peerId });
  assert.equal((await enter(server)).welcome.peers.length, 1);
});

test('departures notify peers and the last departure releases the room', async t => {
  const server = await fixture(t);
  const a = await enter(server);
  const b = await enter(server);
  await a.next();
  b.socket.close(1000);
  assert.equal(await b.closed, 1000);
  assert.deepEqual(await a.next(), { v: 1, type: 'peer_leave', peerId: b.welcome.peerId });
  a.socket.close();
  await a.closed;
  for (let i = 0; i < 100 && server.getRoomCount(); i++) await delay(5);
  assert.equal(server.getRoomCount(), 0);
});

test('two occupants use distinct stools and newcomers get occupied seats until exit', async t => {
  const server = await fixture(t);
  const a = await enter(server,social);
  const b = await enter(server,social);
  await a.next();
  const first = 'wuyi-tea:stool:0', second = 'wuyi-tea:stool:1';
  const sit = seatId => ({v:1,type:'sit',seatId});
  a.send(sit(first));
  const aSeat = {v:1,type:'peer_sit',peerId:a.welcome.peerId,seatId:first};
  assert.deepEqual(await a.next(),aSeat);
  assert.deepEqual(await b.next(),aSeat);
  b.send(sit(first));
  assert.equal((await b.next()).code,'seat_occupied');
  b.send(sit(second));
  const bSeat = {v:1,type:'peer_sit',peerId:b.welcome.peerId,seatId:second};
  assert.deepEqual(await a.next(),bSeat);
  assert.deepEqual(await b.next(),bSeat);
  const c = await enter(server,social);
  assert.equal(c.welcome.social,SOCIAL_CAPABILITY);
  assert.deepEqual(await c.next(),aSeat);
  assert.deepEqual(await c.next(),bSeat);
  await a.next();
  await b.next();
  a.socket.close();
  assert.equal((await c.next()).type,'peer_leave');
  assert.equal((await b.next()).type,'peer_leave');
  c.send(sit(first));
  assert.equal((await c.next()).type,'peer_sit');
  assert.equal((await b.next()).type,'peer_sit');
  c.send({v:1,type:'stand',seatId:second});
  c.send({v:1,type:'stand',seatId:first});
  assert.equal((await c.next()).seatId,first);
  assert.equal((await b.next()).seatId,first);
  b.send(sit(first));
  assert.deepEqual(await c.next(),{...bSeat,seatId:first});
  assert.deepEqual(await b.next(),{...bSeat,seatId:first});
  c.send(sit(second));
  assert.equal((await c.next()).seatId,second);
  assert.equal((await b.next()).seatId,second);
  c.send({...state,mode:'sit'});
  assert.equal((await b.next()).mode,'sit');
  c.send({...state,seq:2,mode:'walk'});
  assert.equal((await c.next()).type,'peer_stand');
  assert.equal((await b.next()).seatId,second);
  assert.equal((await b.next()).mode,'walk');
});

test('drink replies are private and target-bound with one outcome before expiry', async t => {
  let time = 0;
  const server = await fixture(t,{now:()=>time});
  const a = await enter(server,social);
  const b = await enter(server,social);
  await a.next();
  const c = await enter(server,social);
  await a.next();
  await b.next();
  const aId = a.welcome.peerId, bId = b.welcome.peerId;
  const drinkId = 'hot-milk-tea';
  const invite = {v:1,type:'drink_invite',targetId:bId,drinkId,balance:999,inventory:['funny-mask']};
  const reply = {v:1,type:'drink_reply',targetId:aId,coins:1e10,drinkId:'iced-drink'};
  const barrier = async conn => {
    conn.send(join);
    assert.equal((await conn.next()).code,'already_joined');
  };
  for (const [inviteSeq,accepted] of [[0,true],[1,false],[2,true]]) {
    a.send({...invite,inviteSeq});
    assert.deepEqual(await b.next(),{v:1,type:'drink_invite',peerId:aId,drinkId,inviteSeq});
    c.send({...reply,inviteSeq,accepted:true});
    await barrier(c);
    await barrier(a);
    if (inviteSeq === 2) time += GIFT_INVITE_MS;
    b.send({...reply,inviteSeq,accepted});
    if (inviteSeq !== 2) {
      const result = {v:1,type:'drink_result',peerId:aId,targetId:bId,drinkId,inviteSeq,accepted};
      assert.deepEqual(await a.next(),result);
      assert.deepEqual(await b.next(),result);
    }
    b.send({...reply,inviteSeq,accepted:!accepted});
    a.send({...invite,inviteSeq});
    await barrier(b);
    await barrier(a);
  }
});

test('filters social traffic for legacy peers and keeps a full UTF-8 roster within the packet limit', async t => {
  const server = await fixture(t, {now: () => 0});
  const a = await enter(server,social);
  const b = await enter(server,social);
  await a.next();
  const old = await enter(server);
  await a.next();
  await b.next();
  assert.equal(old.welcome.social,undefined);
  const toy = {v:1,type:'toy',productId:'bubble-wand',balance:1000,inventory:['bubble-wand']};
  old.send(toy);
  assert.equal((await old.next()).code,'social_unsupported');
  a.send({v:1,type:'drink_invite',drinkId:'hot-milk-tea',inviteSeq:0,targetId:old.welcome.peerId});
  assert.equal((await a.next()).code,'social_unsupported');
  a.send(toy);
  assert.deepEqual(await b.next(),{v:1,type:'peer_toy',productId:'bubble-wand',peerId:a.welcome.peerId});
  a.send({v:1,type:'wear',productId:'glow-bracelet',balance:1000});
  assert.deepEqual(await b.next(),{v:1,type:'peer_wear',productId:'glow-bracelet',peerId:a.welcome.peerId});
  a.send({v:1,type:'pose',poseId:'raise-fish'});
  assert.equal((await old.next()).poseId,'raise-fish');
  const denseRoom = {roomCode:'DENSE',name:'😺'.repeat(16),avatar:'x'.repeat(32),...social};
  const fishing = {phase:'caught', rodSku:'carbon-rod', bend:1, tension:1, castProgress:1,
    fishId:'bighead-carp', weightG:3150};
  const denseState = {...state, x:Number.MAX_VALUE, y:-Number.MAX_VALUE, z:Number.MAX_VALUE,
    mode:'fish', heldItem:'x'.repeat(32), fishing};
  const prior = [];
  for (let i=0;i<MAX_ROOM_PEERS-1;i++) {
    const peer = await enter(server,denseRoom);
    for (let j=peer.welcome.peers.length;j<i;j++) await peer.next();
    peer.send(denseState);
    peer.send(join);
    assert.equal((await peer.next()).code,'already_joined');
    prior.push(peer.welcome.peerId);
  }
  const last = await enter(server,denseRoom);
  const roster = [...last.welcome.peers];
  assert.ok(roster.length < prior.length);
  while (roster.length < prior.length) {
    const peer = await last.next();
    assert.equal(peer.type,'peer_join');
    roster.push(peer);
  }
  assert.deepEqual(roster.map(peer=>peer.peerId),prior);
  assert.ok(roster.every(peer=>peer.state.x===Number.MAX_VALUE));
  for (const peer of roster) assert.deepEqual(peer.state.fishing, fishing);
});

test('origin policy accepts loopback or explicit origins and rejects unrelated sites', async t => {
  const local = await fixture(t);
  await client(local, 'http://localhost:4173');
  const restricted = await fixture(t, { allowedOrigins: ['https://game.example'] });
  await client(restricted, 'https://game.example');
  for (const [server, origin] of [[local, 'https://localhost.example'], [restricted, 'http://localhost']]) {
    const ws = new WebSocket(server.url, { headers: { Origin: origin } });
    await once(ws, 'error');
  }
});

test('a connection exceeding the one-second frame limit closes', async t => {
  const server = await fixture(t);
  const a = await enter(server);
  for (let i = 0; i < 26; i++) a.send(state);
  assert.equal(await a.closed, 1008);
});

test('traffic cannot extend the join deadline and a successful join cancels it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = await fixture(t);
  const joined = await enter(server);
  const upgrade = once(server.server, 'upgrade');
  await client(server);
  const [, waiting] = await upgrade;
  t.mock.timers.tick(9000);
  waiting.emit('data', Buffer.from([0x81]));
  t.mock.timers.tick(1000);
  assert.equal(waiting.destroyed, true);
  joined.send(join);
  assert.equal((await joined.next()).code, 'already_joined');
});

test('closing discards subsequent input and destroys the socket at the deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = await fixture(t);
  const upgrade = once(server.server, 'upgrade');
  await enter(server);
  const [, socket] = await upgrade;
  const closed = once(socket, 'close');
  socket.emit('data', Buffer.from([0x88, 0x80, 0, 0, 0, 0]));
  t.mock.timers.tick(900);
  const concat = t.mock.method(Buffer, 'concat');
  socket.emit('data', Buffer.from([1]));
  socket.emit('data', Buffer.from([2]));
  assert.equal(concat.mock.callCount(), 0);
  concat.mock.restore();
  t.mock.timers.tick(100);
  assert.equal(socket.destroyed, true);
  await closed;
  assert.equal(server.getRoomCount(), 0);
});

test('fragmented UTF-8 text can span TCP writes with a ping between fragments', { timeout: 5000 }, async t => {
  const server = await fixture(t);
  const req = request({ host: '127.0.0.1', port: server.port, headers: {
    Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
    'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
  } });
  const upgraded = once(req, 'upgrade');
  req.end();
  const [, socket] = await upgraded;
  t.after(() => socket.destroy());
  function masked(flags, data) {
    assert.ok(data.length < 126);
    const mask = randomBytes(4);
    return Buffer.concat([Buffer.from([flags, 128 | data.length]), mask,
      Buffer.from(data.map((byte, i) => byte ^ mask[i % 4]))]);
  }
  const bytes = Buffer.from(JSON.stringify(join));
  const split = bytes.indexOf(Buffer.from('湘')) + 1;
  const first = masked(1, bytes.subarray(0, split));
  socket.write(first.subarray(0, 1));
  socket.write(first.subarray(1));
  socket.write(masked(0x89, Buffer.from('hi')));
  socket.write(masked(0x80, bytes.subarray(split)));
  let received = Buffer.alloc(0);
  for await (const chunk of socket) {
    received = Buffer.concat([received, chunk]);
    if (received.length < 6) continue;
    assert.deepEqual(received.subarray(0, 5), Buffer.from([0x8a, 2, 104, 105, 0x81]));
    const extended = received[5] === 126;
    const start = extended ? 8 : 6;
    if (received.length < start) continue;
    const length = extended ? received.readUInt16BE(6) : received[5];
    if (received.length < start + length) continue;
    assert.equal(JSON.parse(received.subarray(start, start + length)).type, 'welcome');
    return;
  }
  assert.fail('connection closed before welcome');
});
