import test from 'node:test';
import assert from 'node:assert/strict';

import {
  scoreWalkRouteEdge,
  pruneDynamicBlockedZones,
  resolveWalkEndpoint,
  evaluateRecoverySafety,
  advanceWorldClock,
  rankRecoveryCandidates,
} from '../src/world.mjs';

test('scoreWalkRouteEdge penalizes sustained carriageway walking while keeping sidewalks, crossings, unique links, and unknown bands fair', () => {
  const sidewalk = scoreWalkRouteEdge({ kind: 'sidewalk', role: 'sidewalk' }, 20);
  const bridge = scoreWalkRouteEdge({ kind: 'bridge-sidewalk' }, 20);
  const unique = scoreWalkRouteEdge({ kind: 'source-ground-road', role: 'carriageway', uniqueConnection: true }, 20);
  const crossing = scoreWalkRouteEdge({ kind: 'source-ground-road', role: 'carriageway', carriagewayLength: 5, crossing: true }, 20);
  const along = scoreWalkRouteEdge({ kind: 'source-ground-road', role: 'carriageway', carriagewayLength: 20 }, 20, { alongCarriageway: true });
  const unknownBand = scoreWalkRouteEdge({ kind: 'source-ground-road' }, 20);

  assert.equal(sidewalk, 20);
  assert.equal(bridge, 20);
  assert.equal(unique, 20);
  assert.ok(crossing > sidewalk && crossing < along, `expected crossing (${crossing}) between sidewalk (${sidewalk}) and along (${along})`);
  assert.ok(along > unknownBand && Number.isFinite(along), `expected finite penalty for along (${along}) > unknownBand (${unknownBand})`);
  assert.ok(Number.isFinite(unknownBand) && unknownBand >= 20);
});

test('pruneDynamicBlockedZones drops expired entries and retains active ones', () => {
  const zones = new Map([
    ['expired', { id: 'expired', expiresAt: 10 }],
    ['boundary', { id: 'boundary', expiresAt: 12 }],
    ['active', { id: 'active', expiresAt: 18 }],
  ]);
  const kept = pruneDynamicBlockedZones(zones, 12);
  assert.deepEqual(kept.map(e => e.id), ['active']);
  assert.equal(pruneDynamicBlockedZones(zones, 20).length, 0);
});

test('resolveWalkEndpoint enforces strict arrival conditions and displayMeters floor of 1m', () => {
  const base = {
    from: { x: 0, y: 0, z: 0 },
    target: { x: 1.5, y: 0, z: 0, id: 'wuyi-tea' },
    routeTargetId: 'wuyi-tea',
    interactionRadius: 3,
    verticalLimit: 1.2,
    finalChunkLoaded: true,
    pendingFinalLeg: false,
    pathAllowed: true,
    businessEligible: true,
  };

  // Legal arrival
  const ok = resolveWalkEndpoint(base);
  assert.equal(ok.arrived, true);
  assert.equal(ok.shouldStop, true);
  assert.equal(ok.clearBlocked, true);
  assert.equal(ok.displayMeters, 0);

  // Lateral offset beyond radius (2m offset vs 1.5m radius)
  const outOfRange = resolveWalkEndpoint({
    ...base,
    from: { x: 0, y: 0, z: 2 },
    target: { x: 0, y: 0, z: 0, id: 'wuyi-tea' },
    interactionRadius: 1.5,
  });
  assert.equal(outOfRange.arrived, false);
  assert.equal(outOfRange.reason, 'out-of-range');
  assert.ok(outOfRange.displayMeters >= 1);

  // Very close (0.2m) but not arrived due to pendingFinalLeg -> displayMeters floor is 1m
  const pending = resolveWalkEndpoint({
    ...base,
    target: { x: 0.2, y: 0, z: 0, id: 'wuyi-tea' },
    pendingFinalLeg: true,
  });
  assert.equal(pending.arrived, false);
  assert.equal(pending.reason, 'pending-final-leg');
  assert.equal(pending.displayMeters, 1);

  // Target mismatch
  const mismatch = resolveWalkEndpoint({ ...base, routeTargetId: 'other-poi' });
  assert.equal(mismatch.arrived, false);
  assert.equal(mismatch.reason, 'target-mismatch');

  // Unloaded chunk
  const unloaded = resolveWalkEndpoint({ ...base, finalChunkLoaded: false });
  assert.equal(unloaded.arrived, false);
  assert.equal(unloaded.reason, 'chunk-loading');

  // Level mismatch (different floor)
  const wrongFloor = resolveWalkEndpoint({ ...base, target: { x: 0.5, y: 3.5, z: 0, id: 'wuyi-tea' } });
  assert.equal(wrongFloor.arrived, false);
  assert.equal(wrongFloor.reason, 'level-mismatch');

  // Blocked by wall / body path disallowed
  const blockedWall = resolveWalkEndpoint({ ...base, pathAllowed: false });
  assert.equal(blockedWall.arrived, false);
  assert.equal(blockedWall.reason, 'path-blocked');

  // Business ineligible (e.g. wrong route stage)
  const ineligible = resolveWalkEndpoint({ ...base, businessEligible: false, businessReason: 'wrong-stage' });
  assert.equal(ineligible.arrived, false);
  assert.equal(ineligible.reason, 'wrong-stage');
});

test('evaluateRecoverySafety rejects false already-safe in car-wall corners and preserves open-ground stability', () => {
  // No safe point
  assert.deepEqual(evaluateRecoverySafety(null), { status: 'no-safe-point', reason: 'no-safe-point' });

  // Open ground with >=2 continuous exits, good clearance, not stuck
  const open = evaluateRecoverySafety({
    continuousExitCount: 6,
    maxExitMeters: 3,
    vehicleClearance: 4,
    onCarriageway: false,
  }, { hasActiveBlock: false, recentStuckAgeSec: Infinity });
  assert.equal(open.status, 'already-safe');

  // Wedged in corner: only 1 exit (backward), recently stuck -> MUST NOT report already-safe
  const corner = evaluateRecoverySafety({
    continuousExitCount: 1,
    maxExitMeters: 3,
    vehicleClearance: 2,
    onCarriageway: false,
  }, { hasActiveBlock: false, recentStuckAgeSec: 1.2, onlyBackwardClear: true });
  assert.equal(corner.status, 'needs-recovery');
  assert.equal(corner.reason, 'recent-corner-block');

  // Active block forces recovery even with exits
  const activeBlock = evaluateRecoverySafety({
    continuousExitCount: 4,
    maxExitMeters: 3,
    vehicleClearance: 3,
    onCarriageway: false,
  }, { hasActiveBlock: true });
  assert.equal(activeBlock.status, 'needs-recovery');

  // rankRecoveryCandidates skips points on carriageway or too close to stuck history
  const ranked = rankRecoveryCandidates([
    { x: 0.2, z: 0.2, distance: 0.3, maxExitMeters: 3, continuousExitCount: 4, vehicleClearance: 3, onCarriageway: false },
    { x: 4, z: 0, distance: 4, maxExitMeters: 3, continuousExitCount: 3, vehicleClearance: 2.5, onCarriageway: false },
  ], { stuckHistory: [{ x: 0, z: 0 }] });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].candidate.x, 4);
});

test('advanceWorldClock handles realtime, simulated, paused, photoMode, and transition modes uniformly', () => {
  let realtimeSynced = 0;
  let lightingApplied = 0;
  const rtClock = { kind: 'realtime', hour: 10, playing: true };
  const rtRes = advanceWorldClock(rtClock, 0.016, {
    frame: { now: 100 },
    syncRealtimeClock: () => { realtimeSynced++; },
  });
  assert.equal(rtRes.ticked, true);
  assert.equal(realtimeSynced, 1);

  const simClock = { kind: 'simulated', hour: 12, playing: true };
  const simRes = advanceWorldClock(simClock, 0.05, {
    advanceClock: true,
    clockSuspended: false,
    photoMode: false,
    applyClockLighting: () => { lightingApplied++; },
    advanceHourFn: (h, dt) => h + dt * 2,
  });
  assert.equal(simRes.ticked, true);
  assert.equal(simClock.hour, 12.1);
  assert.equal(lightingApplied, 1);

  // Paused via clockSuspended
  const pausedRes = advanceWorldClock(simClock, 0.05, {
    advanceClock: true,
    clockSuspended: true,
    photoMode: false,
    advanceHourFn: (h, dt) => h + dt * 2,
  });
  assert.equal(pausedRes.ticked, false);
  assert.equal(simClock.hour, 12.1);

  // Paused via photoMode
  const photoRes = advanceWorldClock(simClock, 0.05, {
    advanceClock: true,
    clockSuspended: false,
    photoMode: true,
    advanceHourFn: (h, dt) => h + dt * 2,
  });
  assert.equal(photoRes.ticked, false);
  assert.equal(simClock.hour, 12.1);

  // Smooth transition finishes cleanly
  const trClock = { kind: 'simulated', hour: 10, playing: true };
  const trRes = advanceWorldClock(trClock, 0.8, {
    clockTransition: { from: 10, to: 14, delta: 4, elapsed: 0 },
    wrapHourFn: h => ((h % 24) + 24) % 24,
    applyClockLighting: () => { lightingApplied++; },
  });
  assert.equal(trRes.ticked, true);
  assert.equal(trRes.clockTransition, null);
  assert.equal(trClock.hour, 14);
});

test('src/world.mjs wires resolveWalkEndpoint into getJourney runtime path', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');
  const matches = src.match(/\bresolveWalkEndpoint\s*\(/g) || [];
  assert.ok(matches.length >= 2, `expected resolveWalkEndpoint definition + runtime call site, got ${matches.length}`);
  assert.match(src, /function getJourney\(\)[\s\S]{0,1600}resolveWalkEndpoint\(/);
  assert.match(src, /if\(hasRoute&&!arrived&&Number\.isFinite\(remainingMeters\)&&remainingMeters<1\)\{\s*remainingMeters=1;/);
});
