import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_ENTER_RADIUS_M,
  VENUE_SESSION_STATES,
  createVenueSession,
} from '../src/gameplay/venue-session.mjs';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createLeaseTracker() {
  let nextId = 1;
  const leases = [];
  return {
    leases,
    acquire(chunkKeys) {
      const record = {
        id: nextId++,
        chunkKeys: [...chunkKeys],
        releaseCount: 0,
      };
      leases.push(record);
      return {
        chunkKeys: [...chunkKeys],
        release() {
          record.releaseCount += 1;
        },
      };
    },
    activeCount() {
      return leases.filter((item) => item.releaseCount === 0).length;
    },
  };
}

test('venue-session: static venue takes precedence over dynamic OSM buildings and follows full lifecycle', async () => {
  const tracker = createLeaseTracker();
  const events = [];
  let dynamicQueryCalled = 0;

  const session = createVenueSession({
    findStaticVenue: ({ position, radiusM }) => {
      events.push(`findStatic:${position.x},${position.z}:r=${radiusM}`);
      return {
        id: 'venue-teahouse-01',
        kind: 'teahouse',
        supportChunks: ['0_0', '1_0'],
        door: { x: 10, y: 1.2, z: 20 },
      };
    },
    queryNearbyBuildings: () => {
      dynamicQueryCalled += 1;
      return [{ id: 'osm-way-999', x: 10, z: 20, chunkKey: '0_0' }];
    },
    acquireSupportLease: (chunks) => {
      events.push(`lease:${chunks.join(',')}`);
      return tracker.acquire(chunks);
    },
    onEnter: ({ venueId, isDynamic, leasedChunks }) => {
      events.push(`enter:${venueId}:dyn=${isDynamic}:${leasedChunks.join(',')}`);
      return { ok: true };
    },
    resolveLanding: ({ venue }) => {
      events.push(`landing:${venue.id}`);
      return { x: venue.door.x + 2, y: venue.door.y, z: venue.door.z };
    },
    onExit: ({ venueId, landing }) => {
      events.push(`exit:${venueId}:${landing.x},${landing.y},${landing.z}`);
      return { ok: true };
    },
  });

  assert.deepEqual(VENUE_SESSION_STATES, ['idle', 'entering', 'inside', 'exiting']);
  assert.equal(DEFAULT_ENTER_RADIUS_M, 18);

  const initial = session.getSnapshot();
  assert.deepEqual(initial, {
    state: 'idle',
    generation: 0,
    activeVenueId: null,
    activeVenueKind: null,
    isDynamic: false,
    leasedChunks: [],
  });
  assert.equal(Object.isFrozen(initial), true);
  assert.equal(Object.isFrozen(initial.leasedChunks), true);

  const enterRes = await session.enter({ x: 10, y: 0, z: 20 });
  assert.equal(enterRes.ok, true);
  assert.equal(enterRes.state, 'inside');
  assert.equal(enterRes.generation, 1);
  assert.equal(dynamicQueryCalled, 0);
  assert.equal(tracker.activeCount(), 1);

  const insideSnap = session.getSnapshot();
  assert.deepEqual(insideSnap, {
    state: 'inside',
    generation: 1,
    activeVenueId: 'venue-teahouse-01',
    activeVenueKind: 'teahouse',
    isDynamic: false,
    leasedChunks: ['0_0', '1_0'],
  });
  assert.equal(Object.isFrozen(insideSnap), true);
  assert.equal(Object.isFrozen(insideSnap.leasedChunks), true);
  assert.throws(() => {
    insideSnap.leasedChunks.push('9_9');
  }, TypeError);

  const exitRes = await session.exit();
  assert.equal(exitRes.ok, true);
  assert.equal(exitRes.state, 'idle');
  assert.equal(exitRes.generation, 2);
  assert.deepEqual(exitRes.landing, { x: 12, y: 1.2, z: 20 });
  assert.equal(tracker.activeCount(), 0);
  assert.equal(tracker.leases[0].releaseCount, 1);

  assert.deepEqual(events, [
    'findStatic:10,20:r=18',
    'lease:0_0,1_0',
    'enter:venue-teahouse-01:dyn=false:0_0,1_0',
    'landing:venue-teahouse-01',
    'exit:venue-teahouse-01:12,1.2,20',
  ]);
});

test('venue-session: dynamic OSM building discovery skips non-enterable archetype and respects enterRadiusM', async () => {
  const tracker = createLeaseTracker();
  const checkedBuildings = [];

  const session = createVenueSession({
    enterRadiusM: 15,
    findStaticVenue: () => null,
    queryNearbyBuildings: () => [
      { id: 'osm-far', distanceM: 22, tags: { shop: 'books' }, chunkKey: '2_0' },
      { id: 'osm-substation', distanceM: 4, tags: { power: 'substation' }, chunkKey: '0_0' },
      { id: 'osm-cafe', distanceM: 9.5, tags: { amenity: 'cafe' }, chunkKeys: ['0_0', '0_1'] },
    ],
    resolveArchetype: (building) => {
      checkedBuildings.push(building.id);
      if (building.tags?.power === 'substation') return null;
      return { kind: 'city-cafe-interior', plugin: 'generic-city' };
    },
    buildDynamicVenueSpec: ({ building, archetype }) => ({
      venueId: `dyn:${building.id}`,
      kind: archetype.kind,
      supportChunks: [...building.chunkKeys, '1_1'],
      outdoorReturnPoints: [{ x: 100, y: 2, z: 200 }],
    }),
    acquireSupportLease: (chunks) => tracker.acquire(chunks),
    onEnter: () => ({ ok: true }),
  });

  const enterRes = await session.enter({ position: { x: 98, y: 2, z: 199 } });
  assert.equal(enterRes.ok, true);
  assert.equal(enterRes.isDynamic, true);
  assert.deepEqual(checkedBuildings, ['osm-substation', 'osm-cafe']);

  const snap = session.getSnapshot();
  assert.deepEqual(snap, {
    state: 'inside',
    generation: 1,
    activeVenueId: 'dyn:osm-cafe',
    activeVenueKind: 'city-cafe-interior',
    isDynamic: true,
    leasedChunks: ['0_0', '0_1', '1_1'],
  });
  assert.equal(tracker.activeCount(), 1);

  // Uses venue.outdoorReturnPoints[0] as default landing when resolveLanding is not injected.
  const exitRes = await session.exit();
  assert.equal(exitRes.ok, true);
  assert.deepEqual(exitRes.landing, { x: 100, y: 2, z: 200 });
  assert.equal(tracker.activeCount(), 0);
});

test('venue-session: cross-chunk support lease acquisition, release ordering, and exit failure rollback', async () => {
  const tracker = createLeaseTracker();
  const timeline = [];
  let shouldRejectExit = true;

  const session = createVenueSession({
    findStaticVenue: () => ({
      id: 'cross-chunk-mall',
      kind: 'mall',
      chunkKeys: ['3_4', '4_4', '3_4'],
    }),
    resolveSupportChunks: ({ venue, context }) => [
      ...venue.chunkKeys,
      context.chunkKey,
      '4_5',
      '',
    ],
    acquireSupportLease: (chunks) => {
      timeline.push(`acquire:${chunks.join('|')}`);
      const lease = tracker.acquire(chunks);
      return {
        chunkKeys: lease.chunkKeys,
        release() {
          timeline.push('release-lease');
          lease.release();
        },
      };
    },
    resolveLanding: ({ leasedChunks }) => {
      timeline.push(`resolve-landing:${leasedChunks.join('|')}`);
      return { x: 42, y: 3, z: 88 };
    },
    onExit: ({ landing }) => {
      timeline.push(`on-exit:${landing.x},${landing.z}:reject=${shouldRejectExit}`);
      if (shouldRejectExit) {
        return { ok: false, reason: 'door-blocked' };
      }
      return { ok: true };
    },
  });

  const enterRes = await session.enter({ x: 40, y: 3, z: 85, chunkKey: '3_5' });
  assert.equal(enterRes.ok, true);
  assert.deepEqual(session.getSnapshot().leasedChunks, ['3_4', '4_4', '3_5', '4_5']);
  assert.equal(tracker.activeCount(), 1);

  // First exit fails in onExit: must stay inside and NOT release lease.
  const failedExit = await session.exit();
  assert.equal(failedExit.ok, false);
  assert.equal(failedExit.reason, 'door-blocked');
  assert.equal(session.getSnapshot().state, 'inside');
  assert.equal(tracker.activeCount(), 1);

  // Second exit succeeds: landing -> onExit -> release lease.
  shouldRejectExit = false;
  const okExit = await session.exit();
  assert.equal(okExit.ok, true);
  assert.equal(session.getSnapshot().state, 'idle');
  assert.deepEqual(session.getSnapshot().leasedChunks, []);
  assert.equal(tracker.activeCount(), 0);
  assert.equal(tracker.leases[0].releaseCount, 1);

  assert.deepEqual(timeline, [
    'acquire:3_4|4_4|3_5|4_5',
    'resolve-landing:3_4|4_4|3_5|4_5',
    'on-exit:42,88:reject=true',
    'resolve-landing:3_4|4_4|3_5|4_5',
    'on-exit:42,88:reject=false',
    'release-lease',
  ]);
});

test('venue-session: rolls back to idle and releases support lease on acquireSupportLease or onEnter failure', async () => {
  const tracker = createLeaseTracker();

  // Case 1: acquireSupportLease throws
  const failingLeaseSession = createVenueSession({
    findStaticVenue: () => ({ id: 'shop-1', kind: 'shop', chunkKey: '1_1' }),
    acquireSupportLease: () => {
      throw new Error('chunk-budget-exhausted');
    },
  });
  const res1 = await failingLeaseSession.enter({ x: 0, y: 0, z: 0 });
  assert.equal(res1.ok, false);
  assert.equal(res1.reason, 'enter-failed');
  assert.equal(res1.error.message, 'chunk-budget-exhausted');
  assert.equal(failingLeaseSession.getSnapshot().state, 'idle');
  assert.deepEqual(failingLeaseSession.getSnapshot().leasedChunks, []);

  // Case 2: onEnter throws after lease acquired -> lease must be released
  const throwingEnterSession = createVenueSession({
    findStaticVenue: () => ({ id: 'shop-2', kind: 'shop', chunkKey: '1_2' }),
    acquireSupportLease: (chunks) => tracker.acquire(chunks),
    onEnter: () => {
      throw new Error('interior-build-crashed');
    },
  });
  const res2 = await throwingEnterSession.enter({ x: 0, y: 0, z: 0 });
  assert.equal(res2.ok, false);
  assert.equal(res2.reason, 'enter-failed');
  assert.equal(res2.error.message, 'interior-build-crashed');
  assert.equal(throwingEnterSession.getSnapshot().state, 'idle');
  assert.equal(throwingEnterSession.getSnapshot().activeVenueId, null);
  assert.equal(tracker.activeCount(), 0);
  assert.equal(tracker.leases[0].releaseCount, 1);

  // Case 3: onEnter returns false -> lease must be released
  const rejectedEnterSession = createVenueSession({
    findStaticVenue: () => ({ id: 'shop-3', kind: 'shop', chunkKey: '1_3' }),
    acquireSupportLease: (chunks) => tracker.acquire(chunks),
    onEnter: () => false,
  });
  const res3 = await rejectedEnterSession.enter({ x: 0, y: 0, z: 0 });
  assert.equal(res3.ok, false);
  assert.equal(res3.reason, 'enter-rejected');
  assert.equal(rejectedEnterSession.getSnapshot().state, 'idle');
  assert.equal(tracker.activeCount(), 0);
  assert.equal(tracker.leases[1].releaseCount, 1);
});

test('venue-session: blocks concurrent re-entry and drops stale generation results while releasing stale leases', async () => {
  const tracker = createLeaseTracker();
  const leaseAStarted = createDeferred();
  const leaseGate1 = createDeferred();
  const enterGate2 = createDeferred();
  let enterAttempt = 0;

  const session = createVenueSession({
    findStaticVenue: ({ portalId }) => ({
      id: portalId,
      kind: 'gallery',
      chunkKey: portalId === 'venue-A' ? '0_0' : '2_2',
    }),
    acquireSupportLease: async (chunks, { venueId }) => {
      if (venueId === 'venue-A') {
        leaseAStarted.resolve();
        await leaseGate1.promise;
      }
      return tracker.acquire(chunks);
    },
    onEnter: async ({ venueId }) => {
      enterAttempt += 1;
      if (venueId === 'venue-B') {
        await enterGate2.promise;
      }
      return { ok: true };
    },
  });

  // Start enter A (generation 1) and wait until it is paused inside acquireSupportLease.
  const enterAPromise = session.enter({ portalId: 'venue-A' });
  await leaseAStarted.promise;
  assert.equal(session.getSnapshot().state, 'entering');
  assert.equal(session.getSnapshot().generation, 1);

  // Concurrent re-entry while entering must be rejected with 'busy'.
  const busyEnter = await session.enter({ portalId: 'venue-C' });
  assert.equal(busyEnter.ok, false);
  assert.equal(busyEnter.reason, 'busy');
  const busyExit = await session.exit();
  assert.equal(busyExit.ok, false);
  assert.equal(busyExit.reason, 'busy');

  // Cancel in-flight enter A -> generation becomes 2, state returns to idle.
  const cancelRes = session.cancel();
  assert.equal(cancelRes.cancelled, true);
  assert.equal(cancelRes.generation, 2);
  assert.equal(session.getSnapshot().state, 'idle');

  // Immediately start enter B (generation 3).
  const enterBPromise = session.enter({ portalId: 'venue-B' });
  assert.equal(session.getSnapshot().state, 'entering');
  assert.equal(session.getSnapshot().generation, 3);

  // Now resolve stale lease for enter A: must release its stale lease immediately and NOT touch enter B!
  leaseGate1.resolve();
  const enterARes = await enterAPromise;
  assert.equal(enterARes.ok, false);
  assert.equal(enterARes.reason, 'stale-generation');
  assert.equal(enterARes.generation, 1);
  assert.equal(session.getSnapshot().state, 'entering');
  assert.equal(session.getSnapshot().generation, 3);

  // Complete enter B: only venue-B lease stays active.
  enterGate2.resolve();
  const enterBRes = await enterBPromise;
  assert.equal(enterBRes.ok, true);
  assert.equal(enterBRes.generation, 3);
  assert.equal(enterAttempt, 1);
  assert.deepEqual(session.getSnapshot(), {
    state: 'inside',
    generation: 3,
    activeVenueId: 'venue-B',
    activeVenueKind: 'gallery',
    isDynamic: false,
    leasedChunks: ['2_2'],
  });

  // Lease for venue-A was released; lease for venue-B is still active.
  assert.equal(tracker.leases.length, 2);
  const leaseA = tracker.leases.find((l) => l.chunkKeys[0] === '0_0');
  const leaseB = tracker.leases.find((l) => l.chunkKeys[0] === '2_2');
  assert.equal(leaseA.releaseCount, 1);
  assert.equal(leaseB.releaseCount, 0);
  assert.equal(tracker.activeCount(), 1);
});

test('venue-session: dispose() is idempotent, releases active and in-flight leases once, and locks further transitions', async () => {
  const tracker = createLeaseTracker();
  const enterGate = createDeferred();

  // 1. Dispose while inside
  const insideSession = createVenueSession({
    findStaticVenue: () => ({ id: 'club-1', kind: 'club', chunkKeys: ['5_5', '5_6'] }),
    acquireSupportLease: (chunks) => tracker.acquire(chunks),
  });
  assert.equal((await insideSession.enter({ x: 1, y: 0, z: 1 })).ok, true);
  assert.equal(tracker.activeCount(), 1);

  const snapAfterDispose1 = insideSession.dispose();
  const snapAfterDispose2 = insideSession.dispose();
  assert.equal(snapAfterDispose1.state, 'idle');
  assert.equal(snapAfterDispose1.activeVenueId, null);
  assert.deepEqual(snapAfterDispose1.leasedChunks, []);
  assert.equal(snapAfterDispose1.generation, snapAfterDispose2.generation);
  assert.equal(tracker.leases[0].releaseCount, 1);

  const postDisposeEnter = await insideSession.enter({ x: 1, y: 0, z: 1 });
  assert.equal(postDisposeEnter.ok, false);
  assert.equal(postDisposeEnter.reason, 'disposed');
  const postDisposeExit = await insideSession.exit();
  assert.equal(postDisposeExit.ok, false);
  assert.equal(postDisposeExit.reason, 'disposed');

  // 2. Dispose while in-flight entering (after lease acquired, before onEnter resolves)
  const enterStarted = createDeferred();
  const inflightSession = createVenueSession({
    findStaticVenue: () => ({ id: 'club-2', kind: 'club', chunkKey: '6_6' }),
    acquireSupportLease: (chunks) => tracker.acquire(chunks),
    onEnter: async () => {
      enterStarted.resolve();
      await enterGate.promise;
      return { ok: true };
    },
  });

  const enterPromise = inflightSession.enter({ x: 2, y: 0, z: 2 });
  await enterStarted.promise;
  assert.equal(tracker.leases.length, 2);
  assert.equal(tracker.leases[1].releaseCount, 0);

  inflightSession.dispose();
  assert.equal(tracker.leases[1].releaseCount, 1);

  enterGate.resolve();
  const staleRes = await enterPromise;
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.reason, 'stale-generation');
  assert.equal(tracker.leases[1].releaseCount, 1);
  assert.equal(tracker.activeCount(), 0);
});

test('venue-session: validates configuration options and reports no-venue-found cleanly', async () => {
  assert.throws(() => createVenueSession({ enterRadiusM: 0 }), RangeError);
  assert.throws(() => createVenueSession({ enterRadiusM: -5 }), RangeError);
  assert.throws(() => createVenueSession({ findStaticVenue: 'not-a-fn' }), TypeError);

  const emptySession = createVenueSession({
    findStaticVenue: () => null,
    queryNearbyBuildings: () => [],
  });
  const res = await emptySession.enter({ x: 0, y: 0, z: 0 });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'no-venue-found');
  assert.equal(emptySession.getSnapshot().state, 'idle');
  assert.equal(emptySession.getSnapshot().generation, 1);
});
