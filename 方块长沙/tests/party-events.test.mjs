import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createRoomParty, startRoomServer } from '../server/room-server.mjs';
import {
  MAX_PAYLOAD_BYTES,
  MAX_ROOM_PEERS,
  PARTY_CAPABILITY,
  PARTY_DEFAULT_DURATION_MS,
  PARTY_LOBBY_TTL_MS,
  PARTY_MAX_ANTE,
  PARTY_MAX_DURATION_MS,
  PARTY_MAX_RUN_MS,
  PARTY_MAX_STUNT_COUNT,
  PARTY_MAX_TRICK_SCORE,
  PARTY_MIN_DURATION_MS,
  PARTY_MIN_RUN_MS,
  PROTOCOL_VERSION,
  readPartyEvent,
  validateClientMessage,
} from '../server/room-protocol.mjs';

const partyJoin = { v: PROTOCOL_VERSION, type: 'join', roomCode: 'PT01', name: '湘江钓友', avatar: 'rider', party: PARTY_CAPABILITY };

async function fixture(t, options) {
  const server = await startRoomServer(options);
  t.after(server.close);
  return server;
}

async function client(server) {
  const socket = new WebSocket(server.url);
  const closed = once(socket, 'close').then(([event]) => event.code);
  const messages = [];
  socket.addEventListener('message', event => {
    assert.ok(Buffer.byteLength(event.data) <= MAX_PAYLOAD_BYTES,
      `server message exceeded MAX_PAYLOAD_BYTES (${Buffer.byteLength(event.data)} > ${MAX_PAYLOAD_BYTES})`);
    messages.push(JSON.parse(event.data));
  });
  await once(socket, 'open');
  return {
    socket, closed, messages,
    send: message => socket.send(JSON.stringify(message)),
    next: async (predicate = () => true) => {
      for (let i = 0; i < 300; i++) {
        const idx = messages.findIndex(predicate);
        if (idx !== -1) return messages.splice(idx, 1)[0];
        await delay(5);
      }
      assert.fail('expected matching server message');
    },
  };
}

async function enter(server, changes = {}) {
  const conn = await client(server);
  conn.send({ ...partyJoin, ...changes });
  const welcome = await conn.next(m => m.type === 'welcome');
  return { ...conn, welcome, peerId: welcome.peerId };
}

test('party-events-1 protocol validates create/join/catch/run messages and strips forged fields', () => {
  const joined = validateClientMessage({ ...partyJoin, balance: 99999 });
  assert.equal(joined.party, PARTY_CAPABILITY);
  assert.equal(joined.balance, undefined);

  const badCap = validateClientMessage({ ...partyJoin, party: 'party-events-99' });
  assert.equal(badCap.party, undefined);

  const fishCreate = validateClientMessage({
    v: 1, type: 'party_create', kind: 'fishing_contest', ante: 20, coins: 9999,
  });
  assert.deepEqual(fishCreate, {
    v: 1, type: 'party_create', kind: 'fishing_contest',
    durationMs: PARTY_DEFAULT_DURATION_MS, ante: 20, autoStart: false,
  });

  const scooterCreate = validateClientMessage({
    v: 1, type: 'party_create', kind: 'scooter_contest', durationMs: 60_000,
    ante: 0, autoStart: true, mode: 'trick', routeId: 'wuyi-sprint',
  });
  assert.deepEqual(scooterCreate, {
    v: 1, type: 'party_create', kind: 'scooter_contest', durationMs: 60_000,
    ante: 0, autoStart: true, mode: 'trick', routeId: 'wuyi-sprint',
  });

  // Invalid party_create cases
  for (const invalid of [
    { v: 1, type: 'party_create', kind: 'unknown' },
    { v: 1, type: 'party_create', kind: 'fishing_contest', ante: -1 },
    { v: 1, type: 'party_create', kind: 'fishing_contest', ante: PARTY_MAX_ANTE + 1 },
    { v: 1, type: 'party_create', kind: 'fishing_contest', ante: 1.5 },
    { v: 1, type: 'party_create', kind: 'fishing_contest', durationMs: PARTY_MIN_DURATION_MS - 1 },
    { v: 1, type: 'party_create', kind: 'fishing_contest', durationMs: PARTY_MAX_DURATION_MS + 1 },
    { v: 1, type: 'party_create', kind: 'fishing_contest', mode: 'time' },
    { v: 1, type: 'party_create', kind: 'scooter_contest', mode: 'invalid' },
    { v: 1, type: 'party_create', kind: 'scooter_contest', autoStart: 'yes' },
  ]) {
    assert.equal(validateClientMessage(invalid), null, `should reject ${JSON.stringify(invalid)}`);
  }

  // Fishing catch validation (V1 + V2 species)
  assert.deepEqual(validateClientMessage({
    v: 1, type: 'party_fish_catch', eventId: 'pe-123456', catchId: 'catch:1',
    fishId: 'black-carp', weightG: 5400.4, balance: 888,
  }), {
    v: 1, type: 'party_fish_catch', eventId: 'pe-123456', catchId: 'catch:1',
    fishId: 'black-carp', weightG: 5400,
  });

  for (const invalid of [
    { v: 1, type: 'party_fish_catch', eventId: 'pe-1', catchId: '', fishId: 'grass-carp', weightG: 1200 },
    { v: 1, type: 'party_fish_catch', eventId: 'pe-1', catchId: 'bad id', fishId: 'grass-carp', weightG: 1200 },
    { v: 1, type: 'party_fish_catch', eventId: 'pe-1', catchId: 'c1', fishId: 'shark', weightG: 1200 },
    { v: 1, type: 'party_fish_catch', eventId: 'pe-1', catchId: 'c1', fishId: 'grass-carp', weightG: 10 },
    { v: 1, type: 'party_fish_catch', eventId: 'pe-1', catchId: 'c1', fishId: 'grass-carp', weightG: 99999 },
    { v: 1, type: 'party_fish_catch', eventId: 'pe-1', catchId: 'c1', fishId: 'grass-carp', weightG: Number.NaN },
  ]) {
    assert.equal(validateClientMessage(invalid), null, `should reject ${JSON.stringify(invalid)}`);
  }

  // Scooter run validation
  assert.deepEqual(validateClientMessage({
    v: 1, type: 'party_scooter_run', eventId: 'pe-123456', runId: 'run-01',
    elapsedMs: 32_500, trickScore: 850, stuntCount: 6, routeId: 'wuyi-sprint',
  }), {
    v: 1, type: 'party_scooter_run', eventId: 'pe-123456', runId: 'run-01',
    elapsedMs: 32_500, trickScore: 850, stuntCount: 6, routeId: 'wuyi-sprint',
  });

  for (const invalid of [
    { v: 1, type: 'party_scooter_run', eventId: 'pe-1', runId: 'r1', elapsedMs: PARTY_MIN_RUN_MS - 1, trickScore: 100 },
    { v: 1, type: 'party_scooter_run', eventId: 'pe-1', runId: 'r1', elapsedMs: PARTY_MAX_RUN_MS + 1, trickScore: 100 },
    { v: 1, type: 'party_scooter_run', eventId: 'pe-1', runId: 'r1', elapsedMs: 12.5, trickScore: 100 },
    { v: 1, type: 'party_scooter_run', eventId: 'pe-1', runId: 'r1', elapsedMs: 5000, trickScore: -1 },
    { v: 1, type: 'party_scooter_run', eventId: 'pe-1', runId: 'r1', elapsedMs: 5000, trickScore: PARTY_MAX_TRICK_SCORE + 1 },
    { v: 1, type: 'party_scooter_run', eventId: 'pe-1', runId: 'r1', elapsedMs: 5000, trickScore: 100, stuntCount: 0 },
    { v: 1, type: 'party_scooter_run', eventId: 'pe-1', runId: 'r1', elapsedMs: 5000, trickScore: 100, stuntCount: PARTY_MAX_STUNT_COUNT + 1 },
  ]) {
    assert.equal(validateClientMessage(invalid), null, `should reject ${JSON.stringify(invalid)}`);
  }

  // Server event reader validation
  assert.ok(readPartyEvent({ v: 1, type: 'party_error', action: 'party_join', code: 'PARTY_NOT_FOUND' }));
  assert.equal(readPartyEvent({ v: 1, type: 'party_error', action: 'unknown', code: 'PARTY_NOT_FOUND' }), null);
  assert.equal(readPartyEvent({ v: 1, type: 'party_state', seq: -1 }), null);
});

test('fishing_contest live lifecycle: create, voluntary join, dedup catchId, live leaderboard, timeout settle & legacy isolation', async t => {
  let time = 1000;
  const server = await fixture(t, { now: () => time });
  const a = await enter(server, { name: '老张' });
  const b = await enter(server, { name: '小李' });
  const legacy = await enter(server, { name: '旧客户端', party: undefined });
  assert.equal(a.welcome.party, PARTY_CAPABILITY);
  assert.equal(legacy.welcome.party, undefined);

  // Legacy client cannot use party actions
  legacy.send({ v: 1, type: 'party_create', kind: 'fishing_contest' });
  assert.deepEqual(await legacy.next(m => m.type === 'party_error'), {
    v: 1, type: 'party_error', action: 'party_create', code: 'PARTY_UNSUPPORTED',
  });

  // Host creates fishing contest (ante = 10, duration = 30s)
  a.send({ v: 1, type: 'party_create', kind: 'fishing_contest', durationMs: 30_000, ante: 10 });
  const created = await a.next(m => m.type === 'party_state');
  const bCreated = await b.next(m => m.type === 'party_state');
  assert.deepEqual(bCreated, created);
  assert.ok(readPartyEvent(created));
  assert.equal(created.status, 'lobby');
  assert.equal(created.hostId, a.peerId);
  assert.equal(created.ante, 10);
  const eventId = created.eventId;

  // Catch before start fails
  a.send({ v: 1, type: 'party_fish_catch', eventId, catchId: 'pre-1', fishId: 'grass-carp', weightG: 1200 });
  assert.equal((await a.next(m => m.type === 'party_error')).code, 'PARTY_INVALID_STATE');

  // Non-host cannot start
  b.send({ v: 1, type: 'party_join', eventId });
  await a.next(m => m.type === 'party_state');
  await b.next(m => m.type === 'party_state');
  b.send({ v: 1, type: 'party_start', eventId });
  assert.equal((await b.next(m => m.type === 'party_error')).code, 'PARTY_NOT_HOST');

  // Host starts contest
  a.send({ v: 1, type: 'party_start', eventId });
  const started = await a.next(m => m.type === 'party_state' && m.status === 'active');
  await b.next(m => m.type === 'party_state' && m.status === 'active');
  assert.equal(started.remainingMs, 30_000);

  // Wrong kind submission fails
  a.send({ v: 1, type: 'party_scooter_run', eventId, runId: 'r-wrong', elapsedMs: 12_000, trickScore: 100 });
  assert.equal((await a.next(m => m.type === 'party_error')).code, 'PARTY_WRONG_KIND');

  // Catches + duplicate catchId dedup
  a.send({ v: 1, type: 'party_fish_catch', eventId, catchId: 'a-1', fishId: 'grass-carp', weightG: 1800 });
  const s1 = await a.next(m => m.type === 'party_state' && m.seq > started.seq);
  await b.next(m => m.type === 'party_state' && m.seq === s1.seq);
  assert.equal(s1.leaderboard[0].peerId, a.peerId);
  assert.equal(s1.leaderboard[0].bestG, 1800);

  // Replay exact same catchId -> rejected
  a.send({ v: 1, type: 'party_fish_catch', eventId, catchId: 'a-1', fishId: 'grass-carp', weightG: 1800 });
  assert.equal((await a.next(m => m.type === 'party_error')).code, 'PARTY_DUPLICATE_SUBMISSION');

  // B catches a heavier black-carp -> overtakes leaderboard
  b.send({ v: 1, type: 'party_fish_catch', eventId, catchId: 'b-1', fishId: 'black-carp', weightG: 4800 });
  const s2 = await a.next(m => m.type === 'party_state' && m.seq > s1.seq);
  await b.next(m => m.type === 'party_state' && m.seq === s2.seq);
  assert.equal(s2.leaderboard[0].peerId, b.peerId);
  assert.equal(s2.leaderboard[0].bestG, 4800);
  assert.equal(s2.leaderboard[0].fishId, 'black-carp');

  // Advance clock past deadline and wait for sweep settlement
  time += 30_000;
  const settledA = await a.next(m => m.type === 'party_state' && m.status === 'settled');
  const settledB = await b.next(m => m.type === 'party_state' && m.status === 'settled');
  assert.deepEqual(settledB, settledA);
  assert.equal(settledA.reason, 'timeout');
  assert.equal(settledA.winnerId, b.peerId);
  assert.equal(settledA.remainingMs, 0);

  // Legacy peer received zero party_state events
  assert.equal(legacy.messages.filter(m => m.type === 'party_state').length, 0);
});

test('scooter_contest live lifecycle: autoStart, routeId check, runId dedup, welcome snapshot & settlement', async t => {
  let time = 5000;
  const server = await fixture(t, { now: () => time });
  const host = await enter(server, { name: '电驴王' });
  const rider = await enter(server, { name: '橘洲骑手' });

  host.send({
    v: 1, type: 'party_create', kind: 'scooter_contest', durationMs: 60_000,
    ante: 0, autoStart: true, mode: 'hybrid', routeId: 'juzizhou-loop',
  });
  const created = await host.next(m => m.type === 'party_state');
  await rider.next(m => m.type === 'party_state');
  assert.equal(created.status, 'active');
  assert.equal(created.mode, 'hybrid');
  assert.equal(created.routeId, 'juzizhou-loop');
  const eventId = created.eventId;

  // Latecomer receives active snapshot automatically after welcome
  const late = await enter(server, { name: '围观群众' });
  const lateSnap = await late.next(m => m.type === 'party_state');
  assert.equal(lateSnap.eventId, eventId);
  assert.equal(lateSnap.status, 'active');

  // Non-joined rider cannot submit
  rider.send({ v: 1, type: 'party_scooter_run', eventId, runId: 'r-0', elapsedMs: 25_000, trickScore: 500 });
  assert.equal((await rider.next(m => m.type === 'party_error')).code, 'PARTY_NOT_JOINED');

  // Rider joins voluntarily
  rider.send({ v: 1, type: 'party_join', eventId });
  await host.next(m => m.type === 'party_state' && m.leaderboard.length === 2);
  await rider.next(m => m.type === 'party_state' && m.leaderboard.length === 2);

  // Wrong or omitted routeId rejected when contest specifies routeId
  rider.send({
    v: 1, type: 'party_scooter_run', eventId, runId: 'r-bad-route',
    elapsedMs: 25_000, trickScore: 500, routeId: 'other-route',
  });
  assert.equal((await rider.next(m => m.type === 'party_error')).code, 'PARTY_INVALID_SUBMISSION');

  rider.send({
    v: 1, type: 'party_scooter_run', eventId, runId: 'r-missing-route',
    elapsedMs: 25_000, trickScore: 500,
  });
  assert.equal((await rider.next(m => m.type === 'party_error')).code, 'PARTY_INVALID_SUBMISSION');

  // Valid runs & duplicate runId rejection
  host.send({
    v: 1, type: 'party_scooter_run', eventId, runId: 'h-1',
    elapsedMs: 30_000, trickScore: 600, stuntCount: 4, routeId: 'juzizhou-loop',
  });
  const afterH1 = await host.next(m => m.type === 'party_state' && m.leaderboard[0].runs === 1);
  assert.equal(afterH1.leaderboard[0].peerId, host.peerId);
  assert.equal(afterH1.leaderboard[0].bestMs, 30_000);
  assert.equal(afterH1.leaderboard[0].trick, 600);

  // Replay h-1 -> rejected
  host.send({
    v: 1, type: 'party_scooter_run', eventId, runId: 'h-1',
    elapsedMs: 30_000, trickScore: 600, routeId: 'juzizhou-loop',
  });
  assert.equal((await host.next(m => m.type === 'party_error')).code, 'PARTY_DUPLICATE_SUBMISSION');

  // Rider submits faster + higher trick score -> leads
  rider.send({
    v: 1, type: 'party_scooter_run', eventId, runId: 'r-1',
    elapsedMs: 22_000, trickScore: 900, stuntCount: 7, routeId: 'juzizhou-loop',
  });
  const afterR1 = await rider.next(m => m.type === 'party_state' && m.leaderboard[0].peerId === rider.peerId);
  assert.equal(afterR1.leaderboard[0].bestMs, 22_000);
  assert.equal(afterR1.leaderboard[0].trick, 900);

  // Timeout settles with rider as winner
  time += 60_000;
  const settled = await host.next(m => m.type === 'party_state' && m.status === 'settled');
  assert.equal(settled.winnerId, rider.peerId);
  assert.equal(settled.reason, 'timeout');
});

test('host exit handover, mid-contest disconnect withdrawal & empty-event safe cleanup', async t => {
  let time = 0;
  const server = await fixture(t, { now: () => time });
  const host = await enter(server, { name: '房主' });
  const p2 = await enter(server, { name: '二号选手' });
  const p3 = await enter(server, { name: '三号选手' });

  host.send({ v: 1, type: 'party_create', kind: 'scooter_contest', durationMs: 60_000, autoStart: false });
  const created = await host.next(m => m.type === 'party_state');
  const eventId = created.eventId;

  p2.send({ v: 1, type: 'party_join', eventId });
  await p2.next(m => m.type === 'party_state' && m.leaderboard.length === 2);
  p3.send({ v: 1, type: 'party_join', eventId });
  await p3.next(m => m.type === 'party_state' && m.leaderboard.length === 3);

  // Host disconnects -> p2 (earliest joined remaining) becomes new host!
  host.socket.close(1000);
  await host.closed;
  const handover = await p2.next(m => m.type === 'party_state' && m.hostId === p2.peerId);
  assert.equal(handover.status, 'lobby');
  assert.equal(handover.leaderboard.length, 2);
  assert.ok(!handover.leaderboard.some(row => row.peerId === host.peerId));

  // New host (p2) can start the contest
  p2.send({ v: 1, type: 'party_start', eventId });
  const active = await p2.next(m => m.type === 'party_state' && m.status === 'active');
  await p3.next(m => m.type === 'party_state' && m.status === 'active');
  assert.equal(active.hostId, p2.peerId);

  // p3 submits a run, then voluntarily leaves mid-contest
  p3.send({ v: 1, type: 'party_scooter_run', eventId, runId: 'p3-1', elapsedMs: 20_000, trickScore: 700 });
  await p2.next(m => m.type === 'party_state' && m.leaderboard.some(r => r.peerId === p3.peerId && r.runs === 1));
  p3.send({ v: 1, type: 'party_leave', eventId });
  const afterLeave = await p2.next(m => m.type === 'party_state' && m.seq > active.seq && m.leaderboard.length === 1);
  assert.equal(afterLeave.leaderboard[0].peerId, p2.peerId);

  // Withdrawn p3 cannot submit further runs
  p3.send({ v: 1, type: 'party_scooter_run', eventId, runId: 'p3-2', elapsedMs: 18_000, trickScore: 900 });
  assert.equal((await p3.next(m => m.type === 'party_error')).code, 'PARTY_NOT_JOINED');

  // Last remaining participant (new host p2) disconnects -> safe cleanup & cancellation
  p2.socket.close(1000);
  await p2.closed;
  const cleaned = await p3.next(m => m.type === 'party_state' && m.status === 'cancelled');
  assert.equal(cleaned.reason, 'host_left');
  assert.equal(cleaned.hostId, null);
  assert.equal(cleaned.leaderboard.length, 0);

  // Room slot is freed: p3 can immediately create a fresh contest
  p3.send({ v: 1, type: 'party_create', kind: 'fishing_contest', durationMs: 30_000, ante: 0 });
  const fresh = await p3.next(m => m.type === 'party_state' && m.eventId !== eventId);
  assert.equal(fresh.status, 'lobby');
  assert.equal(fresh.hostId, p3.peerId);

  // Idle lobby expires cleanly after PARTY_LOBBY_TTL_MS
  time += PARTY_LOBBY_TTL_MS;
  const expired = await p3.next(m => m.type === 'party_state' && m.status === 'cancelled');
  assert.equal(expired.reason, 'lobby_expired');
});

test('1,000 concurrent/out-of-order/replay fishing submissions deduplicate and converge deterministically', () => {
  const peerIds = Array.from({ length: MAX_ROOM_PEERS }, (_, i) => `peer-fish-${String(i).padStart(2, '0')}`);
  const species = [
    ['crucian-carp', 90, 420],
    ['topmouth-culter', 240, 940],
    ['grass-carp', 720, 2600],
    ['bighead-carp', 880, 3150],
    ['black-carp', 2200, 6800],
  ];

  // Deterministic PRNG (Mulberry32) so tests are 100% reproducible
  let seed = 0x20261217;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Generate 600 unique catches + 400 replays (same-peer & cross-peer) = 1,000 total submissions
  const uniqueCatches = [];
  for (let i = 0; i < 600; i++) {
    const peerId = peerIds[i % peerIds.length];
    const [fishId, minW, maxW] = species[Math.floor(rand() * species.length)];
    const weightG = minW + Math.floor(rand() * (maxW - minW + 1));
    uniqueCatches.push({ peerId, catchId: `c-${i}`, fishId, weightG });
  }
  const stream = [...uniqueCatches];
  for (let r = 0; r < 400; r++) {
    const orig = uniqueCatches[Math.floor(rand() * uniqueCatches.length)];
    const replayPeer = r % 3 === 0 ? peerIds[(peerIds.indexOf(orig.peerId) + 1) % peerIds.length] : orig.peerId;
    stream.push({ ...orig, peerId: replayPeer });
  }
  // Shuffle into out-of-order arrival stream (ensuring every unique catch appears at least once with its owner first or any order)
  // Note: for cross-peer replays to test replay blocking after owner submits, keep first occurrence as owner's catch
  // and shuffle all 600 unique catches freely, then interleave 400 replays after their first occurrence.
  const shuffledUnique = [...uniqueCatches];
  for (let i = shuffledUnique.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffledUnique[i], shuffledUnique[j]] = [shuffledUnique[j], shuffledUnique[i]];
  }
  const mixed = [];
  const seenSoFar = [];
  let replaysLeft = 400;
  for (const item of shuffledUnique) {
    mixed.push(item);
    seenSoFar.push(item);
    if (replaysLeft > 0 && rand() < 0.65) {
      const pick = seenSoFar[Math.floor(rand() * seenSoFar.length)];
      const replayPeer = replaysLeft % 3 === 0 ? peerIds[(peerIds.indexOf(pick.peerId) + 1) % peerIds.length] : pick.peerId;
      mixed.push({ ...pick, peerId: replayPeer });
      replaysLeft--;
    }
  }
  while (replaysLeft > 0) {
    const pick = seenSoFar[Math.floor(rand() * seenSoFar.length)];
    mixed.push({ ...pick });
    replaysLeft--;
  }
  assert.equal(mixed.length, 1000);

  function runSimulation(submissions) {
    let time = 0;
    const inbox = [];
    const members = new Map(peerIds.map(id => [id, {
      member: { peerId: id, party: PARTY_CAPABILITY },
      send: msg => {
        assert.ok(Buffer.byteLength(JSON.stringify(msg)) <= MAX_PAYLOAD_BYTES);
        assert.ok(readPartyEvent(msg));
        inbox.push(msg);
      },
    }]));
    const party = createRoomParty({ members, now: () => time, newId: () => 'abcdef123456' });
    assert.equal(party.act(peerIds[0], {
      v: 1, type: 'party_create', kind: 'fishing_contest', durationMs: 180_000, ante: 5, autoStart: true,
    }), null);
    const eventId = party.getSnapshot().eventId;
    for (let i = 1; i < peerIds.length; i++) {
      assert.equal(party.act(peerIds[i], { v: 1, type: 'party_join', eventId }), null);
    }
    let accepted = 0, duplicates = 0;
    for (const sub of submissions) {
      const validated = validateClientMessage({
        v: 1, type: 'party_fish_catch', eventId,
        catchId: sub.catchId, fishId: sub.fishId, weightG: sub.weightG,
      });
      assert.ok(validated);
      const err = party.act(sub.peerId, validated);
      if (err === null) accepted++;
      else {
        assert.equal(err, 'PARTY_DUPLICATE_SUBMISSION');
        duplicates++;
      }
    }
    time += 180_000;
    const settled = party.sweep(time);
    return { accepted, duplicates, settled };
  }

  const run1 = runSimulation(mixed);
  // Run a second time with completely reversed unique order to prove commutativity
  const reversedUnique = [...shuffledUnique].reverse();
  const run2 = runSimulation(reversedUnique);

  assert.equal(run1.accepted, 600);
  assert.equal(run1.duplicates, 400);
  assert.equal(run2.accepted, 600);
  assert.equal(run2.duplicates, 0);
  assert.equal(run1.settled.status, 'settled');
  assert.deepEqual(run1.settled.leaderboard, run2.settled.leaderboard);
  assert.equal(run1.settled.winnerId, run2.settled.winnerId);

  // Verify against independent oracle
  const oracle = new Map(peerIds.map(id => [id, { peerId: id, bestG: 0, totalG: 0, catches: 0, fishId: undefined }]));
  for (const c of uniqueCatches) {
    const row = oracle.get(c.peerId);
    row.catches++;
    row.totalG += c.weightG;
    if (c.weightG > row.bestG || (c.weightG === row.bestG && (!row.fishId || c.fishId < row.fishId))) {
      row.bestG = c.weightG;
      row.fishId = c.fishId;
    }
  }
  const expected = [...oracle.values()].sort((a, b) =>
    (b.bestG - a.bestG) || (b.totalG - a.totalG) || (b.catches - a.catches) || (a.peerId < b.peerId ? -1 : 1));
  assert.deepEqual(run1.settled.leaderboard, expected);
});

test('1,000 concurrent/out-of-order/replay scooter submissions deduplicate and converge deterministically', () => {
  const peerIds = Array.from({ length: MAX_ROOM_PEERS }, (_, i) => `peer-ride-${String(i).padStart(2, '0')}`);
  let seed = 0x99887766;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const uniqueRuns = [];
  for (let i = 0; i < 650; i++) {
    const peerId = peerIds[i % peerIds.length];
    const elapsedMs = PARTY_MIN_RUN_MS + Math.floor(rand() * 110_000);
    const trickScore = Math.floor(rand() * 3000);
    const stuntCount = trickScore === 0 ? 0 : 1 + Math.floor(rand() * 20);
    uniqueRuns.push({ peerId, runId: `run-${i}`, elapsedMs, trickScore, stuntCount });
  }
  const shuffled = [...uniqueRuns];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const mixed = [];
  const seen = [];
  let replaysLeft = 350;
  for (const item of shuffled) {
    mixed.push(item);
    seen.push(item);
    if (replaysLeft > 0 && rand() < 0.6) {
      const pick = seen[Math.floor(rand() * seen.length)];
      const replayPeer = replaysLeft % 4 === 0 ? peerIds[(peerIds.indexOf(pick.peerId) + 1) % peerIds.length] : pick.peerId;
      mixed.push({ ...pick, peerId: replayPeer });
      replaysLeft--;
    }
  }
  while (replaysLeft > 0) {
    mixed.push({ ...seen[Math.floor(rand() * seen.length)] });
    replaysLeft--;
  }
  assert.equal(mixed.length, 1000);

  function runScooterSim(submissions, mode) {
    let time = 0;
    const members = new Map(peerIds.map(id => [id, {
      member: { peerId: id, party: PARTY_CAPABILITY },
      send: msg => {
        assert.ok(Buffer.byteLength(JSON.stringify(msg)) <= MAX_PAYLOAD_BYTES);
        assert.ok(readPartyEvent(msg));
      },
    }]));
    const party = createRoomParty({ members, now: () => time, newId: () => '987654fedcba' });
    assert.equal(party.act(peerIds[0], {
      v: 1, type: 'party_create', kind: 'scooter_contest', durationMs: 120_000, ante: 0, autoStart: true, mode,
    }), null);
    const eventId = party.getSnapshot().eventId;
    for (let i = 1; i < peerIds.length; i++) {
      assert.equal(party.act(peerIds[i], { v: 1, type: 'party_join', eventId }), null);
    }
    let accepted = 0, duplicates = 0;
    for (const sub of submissions) {
      const validated = validateClientMessage({
        v: 1, type: 'party_scooter_run', eventId,
        runId: sub.runId, elapsedMs: sub.elapsedMs, trickScore: sub.trickScore, stuntCount: sub.stuntCount,
      });
      assert.ok(validated);
      const err = party.act(sub.peerId, validated);
      if (err === null) accepted++;
      else {
        assert.equal(err, 'PARTY_DUPLICATE_SUBMISSION');
        duplicates++;
      }
    }
    time += 120_000;
    return { accepted, duplicates, settled: party.sweep(time) };
  }

  for (const mode of ['hybrid', 'time', 'trick']) {
    const r1 = runScooterSim(mixed, mode);
    const r2 = runScooterSim([...shuffled].reverse(), mode);
    assert.equal(r1.accepted, 650);
    assert.equal(r1.duplicates, 350);
    assert.deepEqual(r1.settled.leaderboard, r2.settled.leaderboard);
    assert.equal(r1.settled.winnerId, r2.settled.winnerId);
  }
});

test('full 8-peer fishing_contest stays strictly within MAX_PAYLOAD_BYTES over live WebSockets', async t => {
  const server = await fixture(t);
  const peers = [];
  for (let i = 0; i < MAX_ROOM_PEERS; i++) {
    peers.push(await enter(server, { name: `钓友${i}` }));
  }
  peers[0].send({ v: 1, type: 'party_create', kind: 'fishing_contest', durationMs: 60_000, autoStart: true });
  const created = await peers[0].next(m => m.type === 'party_state');
  const eventId = created.eventId;

  for (let i = 1; i < MAX_ROOM_PEERS; i++) {
    peers[i].send({ v: 1, type: 'party_join', eventId });
    await peers[0].next(m => m.type === 'party_state' && m.leaderboard.length === i + 1);
  }
  for (let i = 0; i < MAX_ROOM_PEERS; i++) {
    peers[i].send({
      v: 1, type: 'party_fish_catch', eventId, catchId: `full-${i}`,
      fishId: 'bottled-night-breeze', weightG: 170,
    });
  }
  const finalSnap = await peers[0].next(m =>
    m.type === 'party_state' && m.leaderboard.reduce((sum, r) => sum + r.catches, 0) === MAX_ROOM_PEERS);
  assert.ok(readPartyEvent(finalSnap));
  assert.ok(Buffer.byteLength(JSON.stringify(finalSnap)) <= MAX_PAYLOAD_BYTES);
  assert.equal(finalSnap.leaderboard.length, MAX_ROOM_PEERS);
});

async function waitForMessage(peer, predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const idx = peer.messages.findIndex(predicate);
    if (idx !== -1) return peer.messages.splice(idx, 1)[0];
    await delay(5);
  }
  assert.fail('timed out waiting for matching server message');
}

test('empty-string or omitted routeId is rejected on createRoomParty when routeId is configured', () => {
  let time = 0;
  const members = new Map([
    ['host', { member: { peerId: 'host', party: PARTY_CAPABILITY }, send: () => {} }],
    ['rider', { member: { peerId: 'rider', party: PARTY_CAPABILITY }, send: () => {} }],
  ]);
  const party = createRoomParty({ members, now: () => time, newId: () => 'route1234567' });
  assert.equal(party.act('host', {
    v: 1, type: 'party_create', kind: 'scooter_contest', durationMs: 60_000,
    ante: 0, autoStart: true, mode: 'hybrid', routeId: 'juzizhou-loop',
  }), null);
  const eventId = party.getSnapshot().eventId;
  assert.equal(party.act('rider', { v: 1, type: 'party_join', eventId }), null);

  for (const badRoute of [undefined, '', 'wrong-route']) {
    assert.equal(party.act('rider', {
      v: 1, type: 'party_scooter_run', eventId, runId: `bad-${String(badRoute)}`,
      elapsedMs: 25_000, trickScore: 300, stuntCount: 2,
      ...(badRoute !== undefined ? { routeId: badRoute } : {}),
    }), 'PARTY_INVALID_SUBMISSION');
  }
  assert.equal(party.act('rider', {
    v: 1, type: 'party_scooter_run', eventId, runId: 'ok-1',
    elapsedMs: 25_000, trickScore: 300, stuntCount: 2, routeId: 'juzizhou-loop',
  }), null);
});

test('WebSocket party_scooter_run with empty-string routeId returns PARTY_INVALID_SUBMISSION when routeId is configured', async t => {
  let time = 0;
  const server = await fixture(t, { now: () => time });
  const host = await enter(server, { name: '房主' });
  const rider = await enter(server, { name: '骑手' });

  host.send({
    v: 1, type: 'party_create', kind: 'scooter_contest',
    durationMs: 60_000, ante: 0, autoStart: true, mode: 'hybrid', routeId: 'juzizhou-loop',
  });
  const created = await host.next(m => m.type === 'party_state');
  await rider.next(m => m.type === 'party_state');
  const eventId = created.eventId;

  rider.send({ v: 1, type: 'party_join', eventId });
  await host.next(m => m.type === 'party_state' && m.leaderboard.length === 2);
  await rider.next(m => m.type === 'party_state' && m.leaderboard.length === 2);

  rider.send({
    v: 1, type: 'party_scooter_run', eventId, runId: 'r-empty-route',
    elapsedMs: 25_000, trickScore: 500, routeId: '',
  });
  const err = await rider.next(m => m.type === 'party_error');
  assert.equal(err.code, 'PARTY_INVALID_SUBMISSION');
});

test('multi-WebSocket async concurrent fishing_contest converges without drops or duplicate scoring', async t => {
  let time = 0;
  const server = await fixture(t, { now: () => time });
  const peerCount = 6;
  const peers = await Promise.all(
    Array.from({ length: peerCount }, (_, i) => enter(server, { name: `并发钓友${i}` }))
  );

  peers[0].send({ v: 1, type: 'party_create', kind: 'fishing_contest', durationMs: 120_000, autoStart: true });
  const created = await peers[0].next(m => m.type === 'party_state');
  const eventId = created.eventId;

  await Promise.all(peers.slice(1).map(p => {
    p.send({ v: 1, type: 'party_join', eventId });
    return waitForMessage(p, m => m.type === 'party_state' && m.leaderboard.some(r => r.peerId === p.peerId));
  }));
  await waitForMessage(peers[0], m => m.type === 'party_state' && m.leaderboard.length === peerCount);

  // Keep each client's burst (join + party_join + 21 frames = 23) under room-server's 25-frames/sec limit
  // while concurrently interleaving 6 * 21 = 126 frames across all WebSockets via Promise.all.
  const catchesPerPeer = 14;
  const species = [
    ['crucian-carp', 90, 420],
    ['topmouth-culter', 240, 940],
    ['grass-carp', 720, 2600],
    ['bighead-carp', 880, 3150],
    ['black-carp', 2200, 6800],
  ];
  const uniqueCatches = [];
  const peerStreams = peers.map((peer, pIdx) => {
    const stream = [];
    for (let k = 0; k < catchesPerPeer; k++) {
      const catchId = `ws-f-${pIdx}-${k}`;
      const [fishId, minW, maxW] = species[(pIdx * 7 + k * 3) % species.length];
      const weightG = minW + ((pIdx * 97 + k * 53) % (maxW - minW + 1));
      const item = { peerId: peer.peerId, catchId, fishId, weightG, dup: false };
      uniqueCatches.push(item);
      stream.push(item);
    }
    // Interleave out-of-order and duplicate frames within each client stream (14 + 7 = 21 frames/peer)
    const reversed = [...stream].reverse();
    const withReplays = [];
    for (let i = 0; i < reversed.length; i++) {
      withReplays.push(reversed[i]);
      if (i % 2 === 0) {
        withReplays.push({ ...reversed[i], dup: true });
      }
    }
    return withReplays;
  });

  // Concurrent async send across all 6 WebSocket clients interleaved on the event loop
  await Promise.all(peers.map(async (peer, pIdx) => {
    for (let i = 0; i < peerStreams[pIdx].length; i++) {
      const frame = peerStreams[pIdx][i];
      peer.send({
        v: 1, type: 'party_fish_catch', eventId,
        catchId: frame.catchId, fishId: frame.fishId, weightG: frame.weightG,
      });
      if (i % 3 === 0) await delay(0);
    }
  }));

  const expectedTotalCatches = peerCount * catchesPerPeer;
  const expectedDupPerPeer = catchesPerPeer / 2;

  await Promise.all(peers.map(async peer => {
    await waitForMessage(peer, m =>
      m.type === 'party_state' &&
      m.leaderboard.reduce((sum, r) => sum + r.catches, 0) === expectedTotalCatches);
    for (let d = 0; d < expectedDupPerPeer; d++) {
      const err = await waitForMessage(peer, m => m.type === 'party_error');
      assert.equal(err.code, 'PARTY_DUPLICATE_SUBMISSION');
    }
  }));

  time += 120_000;
  const settledAll = await Promise.all(
    peers.map(peer => waitForMessage(peer, m => m.type === 'party_state' && m.status === 'settled'))
  );

  const oracle = new Map(peers.map(p => [p.peerId, { peerId: p.peerId, bestG: 0, totalG: 0, catches: 0, fishId: undefined }]));
  for (const c of uniqueCatches) {
    const row = oracle.get(c.peerId);
    row.catches += 1;
    row.totalG += c.weightG;
    if (c.weightG > row.bestG || (c.weightG === row.bestG && (!row.fishId || c.fishId < row.fishId))) {
      row.bestG = c.weightG;
      row.fishId = c.fishId;
    }
  }
  const expectedLeaderboard = [...oracle.values()].sort((a, b) =>
    (b.bestG - a.bestG) || (b.totalG - a.totalG) || (b.catches - a.catches) || (a.peerId < b.peerId ? -1 : 1));

  for (const snap of settledAll) {
    assert.deepEqual(snap.leaderboard, expectedLeaderboard);
    assert.equal(snap.winnerId, expectedLeaderboard[0].peerId);
  }
});

test('multi-WebSocket async concurrent scooter_contest enforces routeId and converges deterministically', async t => {
  let time = 0;
  const server = await fixture(t, { now: () => time });
  const peerCount = 6;
  const peers = await Promise.all(
    Array.from({ length: peerCount }, (_, i) => enter(server, { name: `并发骑手${i}` }))
  );

  const routeId = 'xiangjiang-sprint';
  peers[0].send({
    v: 1, type: 'party_create', kind: 'scooter_contest', durationMs: 120_000,
    autoStart: true, mode: 'hybrid', routeId,
  });
  const created = await peers[0].next(m => m.type === 'party_state');
  const eventId = created.eventId;

  await Promise.all(peers.slice(1).map(p => {
    p.send({ v: 1, type: 'party_join', eventId });
    return waitForMessage(p, m => m.type === 'party_state' && m.leaderboard.some(r => r.peerId === p.peerId));
  }));
  await waitForMessage(peers[0], m => m.type === 'party_state' && m.leaderboard.length === peerCount);

  // Keep each client's burst (join + party_join + 21 frames = 23) under room-server's 25-frames/sec limit
  // while concurrently interleaving 6 * 21 = 126 frames across all WebSockets via Promise.all.
  const runsPerPeer = 12;
  const uniqueRuns = [];
  const peerFrames = peers.map((peer, pIdx) => {
    const valid = [];
    for (let k = 0; k < runsPerPeer; k++) {
      const runId = `ws-r-${pIdx}-${k}`;
      const elapsedMs = PARTY_MIN_RUN_MS + ((pIdx * 1300 + k * 710) % 60_000);
      const trickScore = (pIdx * 313 + k * 197) % 2500;
      const stuntCount = trickScore === 0 ? 0 : 1 + ((pIdx + k) % 10);
      const item = { peerId: peer.peerId, runId, elapsedMs, trickScore, stuntCount, routeId };
      uniqueRuns.push(item);
      valid.push(item);
    }
    const frames = [];
    const reversed = [...valid].reverse();
    for (let i = 0; i < reversed.length; i++) {
      frames.push(reversed[i]);
      // Replay duplicate every 3rd valid frame (4 duplicates)
      if (i % 3 === 0) frames.push({ ...reversed[i], expectErr: 'PARTY_DUPLICATE_SUBMISSION' });
      // Omit routeId or send mismatched routeId (4 invalid frames -> 12 + 4 + 4 = 20 frames/peer)
      if (i % 3 === 1) {
        frames.push({
          ...reversed[i],
          runId: `${reversed[i].runId}-missing-route`,
          routeId: undefined,
          expectErr: 'PARTY_INVALID_SUBMISSION',
        });
      }
    }
    frames.push({
      ...reversed[0],
      runId: `${reversed[0].runId}-wrong-route`,
      routeId: 'other-route',
      expectErr: 'PARTY_INVALID_SUBMISSION',
    });
    return frames;
  });

  await Promise.all(peers.map(async (peer, pIdx) => {
    for (let i = 0; i < peerFrames[pIdx].length; i++) {
      const f = peerFrames[pIdx][i];
      peer.send({
        v: 1, type: 'party_scooter_run', eventId,
        runId: f.runId, elapsedMs: f.elapsedMs, trickScore: f.trickScore, stuntCount: f.stuntCount,
        ...(f.routeId !== undefined ? { routeId: f.routeId } : {}),
      });
      if (i % 3 === 0) await delay(0);
    }
  }));

  const expectedTotalRuns = peerCount * runsPerPeer;
  await Promise.all(peers.map(async (peer, pIdx) => {
    await waitForMessage(peer, m =>
      m.type === 'party_state' &&
      m.leaderboard.reduce((sum, r) => sum + r.runs, 0) === expectedTotalRuns);

    const expectedErrors = peerFrames[pIdx].filter(f => f.expectErr).map(f => f.expectErr);
    const gotErrors = [];
    for (let e = 0; e < expectedErrors.length; e++) {
      gotErrors.push((await waitForMessage(peer, m => m.type === 'party_error')).code);
    }
    assert.deepEqual(gotErrors.sort(), expectedErrors.sort());
  }));

  time += 120_000;
  const settledAll = await Promise.all(
    peers.map(peer => waitForMessage(peer, m => m.type === 'party_state' && m.status === 'settled'))
  );

  // All peers must converge to the exact same leaderboard and winner, with exact run counts
  const canonical = settledAll[0];
  assert.equal(canonical.leaderboard.reduce((sum, r) => sum + r.runs, 0), expectedTotalRuns);
  for (const row of canonical.leaderboard) {
    assert.equal(row.runs, runsPerPeer);
  }
  for (const snap of settledAll) {
    assert.deepEqual(snap.leaderboard, canonical.leaderboard);
    assert.equal(snap.winnerId, canonical.winnerId);
  }
});
