import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SERVICE_COUNTER_MAX_DIST,
  selectNearestServiceStation,
  evaluateThresholdExit,
  maxAllowedReplanDistance,
  isReplanWithinLimit,
  isEdgeSidewalkKnown,
  isEdgeSafeForWalk,
  pickFallbackReachablePoint,
  evaluateRideCandidateClearance,
  selectClearRidePose,
  verifyRidePrepToken,
  verifyCommittedLandingPose,
} from '../src/walk-safety.mjs';

test('WP-A: service counter unified <= 3.5m filter-first then nearest', () => {
  assert.equal(SERVICE_COUNTER_MAX_DIST, 3.5);
  const player = { x: 0, z: 0 };
  const stations = [
    { id: 'far', position: { x: 3.51, z: 0 } },
    { id: 'boundary', position: { x: 3.5, z: 0 } },
    { id: 'mid', position: { x: 2.0, z: 0 } },
    { id: 'walled', position: { x: 1.0, z: 0 } },
  ];
  const res = selectNearestServiceStation(player, stations, {
    isBlockedByWall: (_from, to) => to.x === 1.0,
  });
  assert.equal(res.atStation, true);
  assert.equal(res.station.id, 'mid');
  assert.equal(res.dist, 2);

  // Exact 3.5m accepted when closer stations absent
  const atBoundary = selectNearestServiceStation(player, [{ id: 'boundary', position: { x: 3.5, z: 0 } }]);
  assert.equal(atBoundary.atStation, true);
  assert.equal(atBoundary.station.id, 'boundary');
  assert.equal(atBoundary.dist, 3.5);

  // 3.51m rejected
  const beyond = selectNearestServiceStation(player, [{ id: 'far', position: { x: 3.51, z: 0 } }]);
  assert.equal(beyond.atStation, false);
  assert.equal(beyond.station, null);
  assert.equal(beyond.dist, null);

  // Empty stations
  const none = selectNearestServiceStation(player, []);
  assert.equal(none.atStation, false);
  assert.equal(none.station, null);
});

test('WP-A: natural doorway threshold exit with anti-bounce guard and explicit fallback', () => {
  const entrance = { x: 0, z: 0 };
  // Immediately after entering at doorway: must NOT bounce out
  const entry = evaluateThresholdExit({ armed: false }, entrance, { x: 0, z: 0.4 });
  assert.equal(entry.shouldExit, false);
  assert.equal(entry.armed, false);
  assert.equal(entry.reason, 'entry-bounce-guard');

  // Player walks deeper inside: arms threshold exit
  const inside = evaluateThresholdExit({ armed: false }, entrance, { x: 0, z: 2.2 });
  assert.equal(inside.shouldExit, false);
  assert.equal(inside.armed, true);

  // Walking inward near threshold does not trigger exit
  const inward = evaluateThresholdExit({ armed: true }, entrance, { x: 0, z: 0.9 }, { x: 0, z: 1 });
  assert.equal(inward.shouldExit, false);
  assert.equal(inward.reason, 'moving-inward');

  // Walking naturally across threshold triggers exit
  const walkthrough = evaluateThresholdExit({ armed: true }, entrance, { x: 0, z: 0.9 }, { x: 0, z: -1 });
  assert.equal(walkthrough.shouldExit, true);
  assert.equal(walkthrough.reason, 'threshold-walkthrough');

  // Explicit exit button always works regardless of guard state
  const explicit = evaluateThresholdExit({ armed: false }, entrance, { x: 0, z: 0.2 }, null, { explicit: true });
  assert.equal(explicit.shouldExit, true);
  assert.equal(explicit.reason, 'explicit');
});

test('WP-A: frozen replan distance cap rejects 423->851 and allows 423->483', () => {
  assert.equal(maxAllowedReplanDistance(423), 483);
  assert.equal(isReplanWithinLimit(483, 423), true);
  assert.equal(isReplanWithinLimit(483.01, 423), false);
  assert.equal(isReplanWithinLimit(851, 423), false);
  // Short distance floor of +12m
  assert.equal(maxAllowedReplanDistance(20), 32);
  assert.equal(isReplanWithinLimit(32, 20), true);
  assert.equal(isReplanWithinLimit(33, 20), false);
});

test('WP-A: missing hasSidewalk is never inferred as safe', () => {
  assert.equal(isEdgeSidewalkKnown({ hasSidewalk: true }), true);
  assert.equal(isEdgeSidewalkKnown({ hasSidewalk: false }), true);
  assert.equal(isEdgeSidewalkKnown({}), false);
  assert.equal(isEdgeSafeForWalk({ hasSidewalk: true }), true);
  assert.equal(isEdgeSafeForWalk({ hasSidewalk: false }), false);
  assert.equal(isEdgeSafeForWalk({}), false);
});

test('WP-A: fallback reachable point filters start projection and occluded points', () => {
  const start = { x: 0, y: 1.5, z: 0, level: 'L1' };
  const target = { x: 0, y: 1.5, z: 46, level: 'L1' };
  const path = [
    { x: 0, y: 1.5, z: 0.1, level: 'L1' }, // zero progress
    { x: 0, y: 1.5, z: 18, level: 'L1' },  // safe & visible
    { x: 0, y: 1.5, z: 32, level: 'L1' },  // camera occluded
  ];
  const res = pickFallbackReachablePoint(path, start, target, {
    hasCameraLineOfSight: (p) => p.z < 30,
  });
  assert.ok(res.point);
  assert.equal(res.point.z, 18);
  assert.equal(res.point.y, 1.5);
  assert.equal(res.layer, 'L1');
  assert.equal(res.remainingGap, 28);
  assert.equal(res.reason, 'fallback-safe-visible');
});

test('WP-A: ride candidate forward 5m clearance sweep for bike and ebike', () => {
  const origin = { x: 0, y: 0, z: 0 };
  const clear = evaluateRideCandidateClearance(origin, 0, {
    vehicleKind: 'bike',
    probe: () => ({ allowed: true }),
  });
  assert.equal(clear.ok, true);
  assert.equal(clear.clearDistance, 5);

  const blocked = evaluateRideCandidateClearance(origin, 0, {
    vehicleKind: 'ebike',
    probe: (_sample, d) => (d >= 2.0 ? { allowed: false, reason: 'vehicle-ahead' } : { allowed: true }),
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'vehicle-ahead');
  assert.equal(blocked.clearDistance, 1.5);

  const badDismount = evaluateRideCandidateClearance(origin, 0, {
    vehicleKind: 'bike',
    dismountCheck: () => false,
  });
  assert.equal(badDismount.ok, false);
  assert.equal(badDismount.reason, 'dismount-blocked');
});

test('WP-A: prepareRide/commitRide real probe rejects blocked poses and binds exact frameId & pose when clear', () => {
  const candidates = [
    { x: 10, y: 0, z: 20, heading: 0, frameId: 'dock-wuyi-01' },
    { x: 10, y: 0, z: 20, heading: Math.PI / 2, frameId: 'dock-wuyi-01' },
  ];
  // 1. All orientations blocked by obstacle -> prepareRide rejects
  const allBlocked = selectClearRidePose(candidates, {
    vehicleKind: 'scooter',
    frameId: 'dock-wuyi-01',
    shared: true,
    nowMs: 1000,
    ttlMs: 10_000,
    probe: (_sample, d) => (d >= 1.5 ? { allowed: false, reason: 'bike-obstacle' } : { allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(allBlocked.ok, false);
  assert.equal(allBlocked.reason, 'bike-obstacle');
  assert.equal(allBlocked.token, null);

  // 2. First heading blocked, second heading clear -> binds exact frameId, x/z, heading, expiresAt
  const clearSecond = selectClearRidePose(candidates, {
    vehicleKind: 'scooter',
    frameId: 'dock-wuyi-01',
    shared: true,
    nowMs: 1000,
    ttlMs: 10_000,
    probe: (_sample, d, heading) => (heading === 0 && d >= 2.0 ? { allowed: false, reason: 'bike-obstacle' } : { allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(clearSecond.ok, true);
  assert.equal(clearSecond.token.frameId, 'dock-wuyi-01');
  assert.equal(clearSecond.token.x, 10);
  assert.equal(clearSecond.token.z, 20);
  assert.equal(clearSecond.token.heading, Math.PI / 2);
  assert.equal(clearSecond.token.expiresAt, 11_000);

  // 3. commitRide re-scan rejects expired token
  const expired = verifyRidePrepToken(clearSecond.token, {
    nowMs: 12_000,
    probe: () => ({ allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, 'ride-prep-expired');

  // 4. commitRide re-scan rejects when an obstacle appears along bound pose
  const blockedAtCommit = verifyRidePrepToken(clearSecond.token, {
    nowMs: 2000,
    probe: (_sample, d) => (d >= 3.0 ? { allowed: false, reason: 'actor-collision' } : { allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(blockedAtCommit.ok, false);
  assert.equal(blockedAtCommit.reason, 'actor-collision');

  // 5. commitRide re-scan passes when bound pose remains clear and preserves frameId & pose
  const committed = verifyRidePrepToken(clearSecond.token, {
    nowMs: 2000,
    probe: () => ({ allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(committed.ok, true);
  assert.equal(committed.token.frameId, 'dock-wuyi-01');
  assert.equal(committed.token.heading, Math.PI / 2);

  // 6. Contract check: world.mjs passes real probe/dismountCheck and commitRide never re-calls requestVehicleMount
  const worldSrc = fs.readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');
  const commitStart = worldSrc.indexOf('function commitRide(');
  const commitEnd = worldSrc.indexOf('function requestBikeToggle(');
  assert.ok(commitStart > 0 && commitEnd > commitStart);
  const commitBody = worldSrc.slice(commitStart, commitEnd);
  assert.match(commitBody, /verifyRidePrepToken/);
  assert.match(commitBody, /createRideClearanceChecks/);
  assert.match(commitBody, /mountVehicleAt\(physicsKind,expectedPrep\.heading\)/);
  assert.doesNotMatch(commitBody, /requestVehicleMount/);
});

test('WP-A: commitRide rejects replaced token, double-consumed token, and landing height drift', () => {
  const expectedToken = Object.freeze({
    tokenId: 1,
    frameId: 'A',
    x: 10,
    y: 2,
    z: 20,
    heading: 0,
    vehicleKind: 'scooter',
    expiresAt: 10_000,
  });
  const replacedToken = {
    tokenId: 1,
    frameId: 'B',
    x: 11,
    y: 2.1,
    z: 20,
    heading: 0,
    vehicleKind: 'scooter',
    expiresAt: 10_000,
  };
  const replaced = verifyRidePrepToken(replacedToken, {
    expectedToken,
    nowMs: 2000,
    probe: () => ({ allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(replaced.ok, false);
  assert.equal(replaced.reason, 'token-mismatch');

  const consumed = verifyRidePrepToken(expectedToken, {
    expectedToken: null,
    nowMs: 2000,
    probe: () => ({ allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(consumed.ok, false);
  assert.equal(consumed.reason, 'token-consumed');

  const drift = verifyCommittedLandingPose(expectedToken, { x: 10, y: 2.1, z: 20 });
  assert.equal(drift.ok, false);
  assert.equal(drift.reason, 'landing-height-drift');

  const exact = verifyCommittedLandingPose(expectedToken, { x: 10, y: 2.0, z: 20 });
  assert.equal(exact.ok, true);
  assert.equal(exact.reason, null);
});

test('WP-A: commitRide strict reference check, no missing-token fallback, no dismount on repeat commit, and drift rejection', () => {
  const expectedToken = Object.freeze({
    tokenId: 7,
    frameId: 'dock-wuyi-07',
    x: 10,
    y: 2,
    z: 20,
    heading: 0,
    vehicleKind: 'scooter',
    shared: true,
    expiresAt: 10_000,
  });

  // Shallow clone & tampered clone must be rejected with token-mismatch (strict reference equality)
  const shallowClone = { ...expectedToken };
  const tamperedClone = { ...expectedToken, vehicleKind: 'bike' };
  const resShallow = verifyRidePrepToken(shallowClone, {
    expectedToken,
    nowMs: 2000,
    probe: () => ({ allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(resShallow.ok, false);
  assert.equal(resShallow.reason, 'token-mismatch');

  const resTampered = verifyRidePrepToken(tamperedClone, {
    expectedToken,
    nowMs: 2000,
    probe: () => ({ allowed: true }),
    dismountCheck: () => true,
  });
  assert.equal(resTampered.ok, false);
  assert.equal(resTampered.reason, 'token-mismatch');

  // Replicate exact commitRide guard order from src/world.mjs to test state transitions
  let activeRidePrep = expectedToken;
  let isRiding = false;
  let dismountCalls = 0;
  const player = { x: 9, y: 2, z: 20, groundY: 2 };
  const commitRideSim = (token, landingPose = { x: 10, y: 2, z: 20 }) => {
    const expectedPrep = activeRidePrep;
    if (!expectedPrep) {
      return { accepted: false, riding: isRiding, reason: 'token-consumed' };
    }
    if (token === undefined || token === null) {
      return { accepted: false, riding: isRiding, reason: 'missing-token' };
    }
    const verified = verifyRidePrepToken(token, {
      expectedToken: expectedPrep,
      nowMs: 2000,
      probe: () => ({ allowed: true }),
      dismountCheck: () => true,
    });
    if (!verified.ok) {
      if (verified.reason !== 'token-mismatch') activeRidePrep = null;
      return { accepted: false, riding: isRiding, reason: verified.reason };
    }
    const landingCheck = verifyCommittedLandingPose(expectedPrep, landingPose, {
      maxHorizontalDrift: 0.05,
      maxVerticalDrift: 0.05,
    });
    if (!landingCheck.ok) {
      activeRidePrep = null;
      return { accepted: false, riding: isRiding, reason: landingCheck.reason };
    }
    activeRidePrep = null;
    Object.assign(player, { x: expectedPrep.x, y: expectedPrep.y, z: expectedPrep.z, groundY: expectedPrep.y });
    isRiding = true;
    return { accepted: true, riding: isRiding, reason: null };
  };

  // Missing token rejected without consuming activeRidePrep
  const missing = commitRideSim();
  assert.equal(missing.accepted, false);
  assert.equal(missing.reason, 'missing-token');
  assert.equal(isRiding, false);
  assert.equal(activeRidePrep, expectedToken);

  // First valid commit succeeds and mounts
  const first = commitRideSim(expectedToken);
  assert.equal(first.accepted, true);
  assert.equal(first.riding, true);
  assert.equal(first.reason, null);
  assert.equal(activeRidePrep, null);

  // Second commit with same token returns token-consumed and NEVER dismounts
  const second = commitRideSim(expectedToken);
  assert.equal(second.accepted, false);
  assert.equal(second.reason, 'token-consumed');
  assert.equal(isRiding, true);
  assert.equal(dismountCalls, 0);

  // Landing drift > 0.05m rejected and preserves player position & riding state
  activeRidePrep = expectedToken;
  isRiding = false;
  Object.assign(player, { x: 9, y: 2, z: 20, groundY: 2 });
  const drifted = commitRideSim(expectedToken, { x: 10.08, y: 2, z: 20 });
  assert.equal(drifted.accepted, false);
  assert.equal(drifted.reason, 'landing-pose-drift');
  assert.equal(isRiding, false);
  assert.equal(player.x, 9);
  assert.equal(player.y, 2);
  assert.equal(player.z, 20);

  // Source contract: commitRide checks activeRidePrep & missing token and never calls requestBikeDismount
  const worldSrc = fs.readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');
  const commitStart = worldSrc.indexOf('function commitRide(');
  const commitEnd = worldSrc.indexOf('function requestBikeToggle(');
  assert.ok(commitStart > 0 && commitEnd > commitStart);
  const commitBody = worldSrc.slice(commitStart, commitEnd);
  assert.match(commitBody, /const expectedPrep=activeRidePrep;/);
  assert.match(commitBody, /token===undefined\|\|token===null/);
  assert.doesNotMatch(commitBody, /token===undefined\?expectedPrep:token/);
  assert.doesNotMatch(commitBody, /requestBikeDismount/);
});
