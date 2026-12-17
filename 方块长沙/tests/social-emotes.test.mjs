import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBlockPerson } from '../src/character.mjs';
import {
  EMOTES,
  FACE_PIXEL_GRIDS,
  localize,
  listEmotes,
  getEmote,
  sampleEmotePose,
  applyEmotePose,
  sampleFaceFrame,
  createPairConsent,
} from '../src/social-emotes.mjs';

function countMeshes(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj.isMesh) count++;
  });
  return count;
}

test('EMOTES catalog has >=24 detailed emotes, Changsha flavors, Spring Festival sort, and zero forbidden terms', () => {
  assert.ok(Array.isArray(EMOTES));
  assert.ok(EMOTES.length >= 24, `expected >= 24 emotes, got ${EMOTES.length}`);

  const ids = new Set();
  for (const e of EMOTES) {
    assert.ok(typeof e.id === 'string' && e.id.length > 0);
    assert.ok(!ids.has(e.id), `duplicate emote id: ${e.id}`);
    ids.add(e.id);
    assert.equal(typeof e.zh, 'string');
    assert.equal(typeof e.en, 'string');
    assert.ok(Number.isFinite(e.durationS) && e.durationS > 0);
    assert.equal(typeof e.loop, 'boolean');
    assert.equal(typeof e.upperBodyOnly, 'boolean');
    assert.equal(typeof e.pair, 'boolean');
    assert.ok(Array.isArray(e.bodyKeyframes) && e.bodyKeyframes.length >= 3);
    assert.ok(Array.isArray(e.faceFrames) && e.faceFrames.length >= 2);
  }

  for (const required of ['wave', 'nod', 'yaode', 'bademan', 'slurp-noodles', 'new-year-bow', 'high-five', 'cheers-clink', 'pair-heart']) {
    assert.ok(getEmote(required), `missing required emote: ${required}`);
  }
  assert.equal(getEmote('high-five').pair, true);
  assert.equal(getEmote('cheers-clink').pair, true);
  assert.equal(getEmote('pair-heart').pair, true);

  const springList = listEmotes({ season: 'spring-festival' });
  assert.equal(springList[0].id, 'new-year-bow');
  assert.equal(springList.length, EMOTES.length);

  const source = readFileSync(new URL('../src/social-emotes.mjs', import.meta.url), 'utf8');
  for (const bad of ['requestAnimationFrame', 'PointLight', 'setInterval', 'setTimeout']) {
    assert.equal(source.includes(bad), false, `forbidden engine token found: ${bad}`);
  }
  for (const badWord of ['漫游', '旅游', '游客', '出门逛长沙', '自由游玩体验']) {
    assert.equal(source.includes(badWord), false, `forbidden copy found: ${badWord}`);
  }
});

test('localize returns zh/en strings and handles invalid inputs safely', () => {
  assert.equal(localize('yaode', 'zh'), '竖大拇指「要得」');
  assert.equal(localize('emote.yaode', 'en'), '"Yaode!" Thumbs Up');
  assert.equal(localize('consent.accepted', 'en'), 'Accepted');
  assert.equal(localize('consent.accepted', 'zh'), '已同意互动');
  assert.equal(localize(null, 'en'), '');
  assert.equal(localize('unknown-key', null), 'unknown-key');
});

test('sampleEmotePose respects blendIn=0, easing, palm lag, lookTarget clamp, activity/moving, reducedMotion, and NaN/null guards', () => {
  const base = {
    arms: [{ x: 0.1, y: 0, z: -0.05 }, { x: -0.1, y: 0, z: 0.05 }],
    elbows: [{ x: 0.2, y: 0, z: 0 }, { x: 0.2, y: 0, z: 0 }],
    palms: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }],
    legs: [{ x: 0.3, y: 0, z: 0 }, { x: -0.3, y: 0, z: 0 }],
    knees: [{ x: -0.4, y: 0, z: 0 }, { x: -0.2, y: 0, z: 0 }],
    head: { x: 0.02, y: 0.01, z: 0 },
    torsoLean: { x: -0.05, y: 0, z: 0 },
  };

  // blendIn === 0 strictly equals base
  const zeroPose = sampleEmotePose('wave', 0.5, { blendIn: 0, base, lookTarget: { yaw: 0.5, pitch: 0.2 } });
  assert.deepEqual(zeroPose, base);

  // Full-body emote blocked during bike/fishing/seated activity
  assert.deepEqual(sampleEmotePose('squat-rest', 0.8, { activity: 'bike', base }), base);
  assert.deepEqual(sampleEmotePose('stretch', 0.8, { activity: 'fishing', base }), base);
  assert.deepEqual(sampleEmotePose('salute-bow', 0.8, { activity: 'seated', base }), base);

  // Upper-body emote allowed during activity, keeping lower body & torsoLean at base
  const bikeWave = sampleEmotePose('wave', 0.45, { activity: 'bike', base });
  assert.notEqual(bikeWave.arms[1].z, base.arms[1].z);
  assert.deepEqual(bikeWave.legs, base.legs);
  assert.deepEqual(bikeWave.knees, base.knees);
  assert.deepEqual(bikeWave.torsoLean, base.torsoLean);

  // Moving yields legs/knees to gait while upper body animates
  const movingSquat = sampleEmotePose('squat-rest', 0.8, { moving: true, base });
  assert.deepEqual(movingSquat.legs, base.legs);
  assert.deepEqual(movingSquat.knees, base.knees);
  assert.notEqual(movingSquat.arms[0].x, base.arms[0].x);

  // End rebound returns smoothly to base when t >= durationS for non-looping emote
  const ended = sampleEmotePose('nod', 1.1, { base });
  assert.deepEqual(ended, base);

  // lookTarget clamped to safe neck limits
  const looked = sampleEmotePose('nod', 0.1, { lookTarget: { yaw: 5, pitch: -5 } });
  assert.ok(looked.head.y <= 0.65 && looked.head.y >= -0.65);
  assert.ok(looked.head.x <= 0.4 && looked.head.x >= -0.4);

  // reducedMotion lowers amplitude
  const normal = sampleEmotePose('clap', 0.35);
  const reduced = sampleEmotePose('clap', 0.35, { reducedMotion: true });
  assert.ok(Math.abs(reduced.arms[0].x) < Math.abs(normal.arms[0].x));

  // Defensive against null / NaN
  const nanPose = sampleEmotePose(null, Number.NaN, null);
  assert.ok(Number.isFinite(nanPose.arms[0].x));
  assert.ok(Number.isFinite(nanPose.head.y));
});

test('applyEmotePose mutates makeBlockPerson joint rotations without adding or removing any meshes', () => {
  const person = makeBlockPerson(false, 0x4d88b2, 0);
  const beforeCount = countMeshes(person.root);
  const pose = sampleEmotePose('yaode', 0.5);

  const ok = applyEmotePose(person, pose);
  assert.equal(ok, true);
  assert.equal(countMeshes(person.root), beforeCount);
  assert.ok(Math.abs(person.arms[1].rotation.x - pose.arms[1].x) < 1e-6);

  assert.equal(applyEmotePose(null, pose), false);
  assert.equal(applyEmotePose(person, null), false);
});

test('FACE_PIXEL_GRIDS are 8x8 and sampleFaceFrame produces deterministic blinks', () => {
  for (const group of [FACE_PIXEL_GRIDS.eyes, FACE_PIXEL_GRIDS.mouth]) {
    for (const [name, grid] of Object.entries(group)) {
      assert.equal(grid.length, 8, `${name} must have 8 rows`);
      for (const row of grid) {
        assert.equal(row.length, 8, `${name} row must have 8 cols`);
      }
    }
  }

  const a = sampleFaceFrame('slurp-noodles', 0.9, 'player-1');
  const b = sampleFaceFrame('slurp-noodles', 0.9, 'player-1');
  assert.deepEqual(a, b);
  assert.ok(FACE_PIXEL_GRIDS.eyes[a.eyes]);
  assert.ok(FACE_PIXEL_GRIDS.mouth[a.mouth]);

  let sawBlink = false;
  let sawOpen = false;
  for (let i = 0; i < 60; i++) {
    const f = sampleFaceFrame('wave', i * 0.08, 42);
    if (f.blink) {
      sawBlink = true;
      assert.equal(f.eyes, 'blink');
    } else {
      sawOpen = true;
    }
  }
  assert.ok(sawBlink && sawOpen);

  const safe = sampleFaceFrame(null, Number.NaN, null);
  assert.equal(typeof safe.blink, 'boolean');
  assert.ok(FACE_PIXEL_GRIDS.eyes[safe.eyes]);
});

test('createPairConsent enforces consent-first state transitions, blocklist, cooldown, and nonce anti-replay', () => {
  const consent = createPairConsent({ timeoutS: 5, cooldownS: 4 });
  assert.equal(consent.getState().state, 'idle');

  // Propose -> accepted
  const p1 = consent.propose({ from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'n-1', now: 0 });
  assert.equal(p1.ok, true);
  assert.equal(p1.state, 'proposed');
  assert.deepEqual(p1.message, { type: 'emote-propose', from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'n-1' });

  // Still proposed after partial step (never auto-accepts)
  assert.equal(consent.step(2), 'proposed');
  const acc = consent.accept({ nonce: 'n-1', by: 'bob' });
  assert.equal(acc.ok, true);
  assert.equal(acc.state, 'accepted');
  assert.equal(acc.message.type, 'emote-accept');

  // Cooldown blocks immediate repeat
  const cd = consent.propose({ from: 'alice', to: 'bob', emoteId: 'cheers-clink', nonce: 'n-2', now: 2 });
  assert.equal(cd.ok, false);
  assert.equal(cd.reason, 'cooldown');

  // Advance past cooldown -> propose -> expire
  consent.step(3);
  const p2 = consent.propose({ from: 'alice', to: 'bob', emoteId: 'cheers-clink', nonce: 'n-2' });
  assert.equal(p2.ok, true);
  assert.equal(consent.step(5), 'expired');

  // Replay nonce rejected
  consent.step(10);
  const replay = consent.propose({ from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'n-1' });
  assert.equal(replay.ok, false);
  assert.equal(replay.reason, 'replay');

  // Cancel & decline flows
  const p3 = consent.propose({ from: 'alice', to: 'bob', emoteId: 'pair-heart', nonce: 'n-3' });
  assert.equal(p3.ok, true);
  const can = consent.cancel({ nonce: 'n-3', by: 'alice' });
  assert.equal(can.ok, true);
  assert.equal(can.state, 'cancelled');
  assert.equal(can.message.type, 'emote-cancel');

  consent.step(5);
  const p4 = consent.propose({ from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'n-4' });
  assert.equal(p4.ok, true);
  const dec = consent.decline({ nonce: 'n-4', by: 'bob' });
  assert.equal(dec.ok, true);
  assert.equal(dec.state, 'declined');
  assert.equal(dec.message.type, 'emote-decline');

  // Blocklist immediately declines
  consent.step(5);
  consent.block('spammer');
  const blocked = consent.propose({ from: 'spammer', to: 'bob', emoteId: 'high-five', nonce: 'n-5' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.state, 'declined');
  assert.equal(blocked.reason, 'blocked');
  assert.equal(blocked.message.type, 'emote-decline');

  // Defensive against null / NaN
  assert.equal(consent.propose(null).ok, false);
  assert.equal(consent.step(Number.NaN), 'declined');
});

test('createPairConsent strictly requires actor `by` on accept, decline, and cancel', () => {
  const consent = createPairConsent({ timeoutS: 10, cooldownS: 0 });

  // Pending invite for accept / decline actor checks
  const p1 = consent.propose({ from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'actor-1', now: 0 });
  assert.equal(p1.ok, true);

  // accept: omitted `by`, non-string `by`, initiator `alice`, or bystander `charlie` must all fail
  for (const badInput of [
    { nonce: 'actor-1' },
    { nonce: 'actor-1', by: undefined },
    { nonce: 'actor-1', by: null },
    { nonce: 'actor-1', by: 123 },
    { nonce: 'actor-1', by: 'alice' },
    { nonce: 'actor-1', by: 'charlie' },
  ]) {
    const res = consent.accept(badInput);
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'mismatch');
    assert.equal(res.state, 'proposed');
    assert.equal(res.message, null);
    assert.deepEqual(consent.getState().proposal, { from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'actor-1' });
  }

  // decline: omitted `by`, non-string `by`, initiator `alice`, or bystander `charlie` must all fail
  for (const badInput of [
    { nonce: 'actor-1' },
    { nonce: 'actor-1', by: undefined },
    { nonce: 'actor-1', by: null },
    { nonce: 'actor-1', by: 456 },
    { nonce: 'actor-1', by: 'alice' },
    { nonce: 'actor-1', by: 'charlie' },
  ]) {
    const res = consent.decline(badInput);
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'mismatch');
    assert.equal(res.state, 'proposed');
    assert.equal(res.message, null);
    assert.deepEqual(consent.getState().proposal, { from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'actor-1' });
  }

  // cancel: omitted `by`, non-string `by`, recipient `bob`, or bystander `charlie` must all fail
  for (const badInput of [
    { nonce: 'actor-1' },
    { nonce: 'actor-1', by: undefined },
    { nonce: 'actor-1', by: null },
    { nonce: 'actor-1', by: 789 },
    { nonce: 'actor-1', by: 'bob' },
    { nonce: 'actor-1', by: 'charlie' },
  ]) {
    const res = consent.cancel(badInput);
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'mismatch');
    assert.equal(res.state, 'proposed');
    assert.equal(res.message, null);
    assert.deepEqual(consent.getState().proposal, { from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'actor-1' });
  }

  // Legitimate recipient can still accept
  const acc = consent.accept({ nonce: 'actor-1', by: 'bob' });
  assert.equal(acc.ok, true);
  assert.equal(acc.state, 'accepted');

  // Legitimate initiator can cancel
  const p2 = consent.propose({ from: 'alice', to: 'bob', emoteId: 'cheers-clink', nonce: 'actor-2', now: 1 });
  assert.equal(p2.ok, true);
  const can = consent.cancel({ nonce: 'actor-2', by: 'alice' });
  assert.equal(can.ok, true);
  assert.equal(can.state, 'cancelled');

  // Legitimate recipient can decline
  const p3 = consent.propose({ from: 'alice', to: 'bob', emoteId: 'pair-heart', nonce: 'actor-3', now: 2 });
  assert.equal(p3.ok, true);
  const dec = consent.decline({ nonce: 'actor-3', by: 'bob' });
  assert.equal(dec.ok, true);
  assert.equal(dec.state, 'declined');
});

test('createPairConsent blocked invite never clears another pending invite or mutates idle state', () => {
  const consent = createPairConsent({ timeoutS: 10, cooldownS: 5 });
  consent.block('spammer');

  // From idle: blocked invite is rejected without mutating state
  const idleBlocked = consent.propose({ from: 'spammer', to: 'bob', emoteId: 'high-five', nonce: 'blk-idle-1', now: 0 });
  assert.equal(idleBlocked.ok, false);
  assert.equal(idleBlocked.reason, 'blocked');
  assert.equal(idleBlocked.state, 'idle');
  assert.equal(idleBlocked.message.type, 'emote-decline');
  assert.equal(consent.getState().state, 'idle');
  assert.equal(consent.getState().proposal, null);

  // Active pending invite from alice -> bob
  const pending = consent.propose({ from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'valid-1', now: 1 });
  assert.equal(pending.ok, true);
  assert.equal(pending.state, 'proposed');

  // Spammer sends invite while alice -> bob is pending; must NOT clear or alter alice -> bob
  const intrude = consent.propose({ from: 'spammer', to: 'bob', emoteId: 'cheers-clink', nonce: 'blk-intrude-1', now: 2 });
  assert.equal(intrude.ok, false);
  assert.equal(intrude.reason, 'blocked');
  assert.equal(intrude.state, 'proposed');
  assert.equal(intrude.message.type, 'emote-decline');

  const snapshot = consent.getState();
  assert.equal(snapshot.state, 'proposed');
  assert.deepEqual(snapshot.proposal, { from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'valid-1' });

  // Bob can still accept Alice's pending invite
  const accepted = consent.accept({ nonce: 'valid-1', by: 'bob' });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.state, 'accepted');
  assert.equal(accepted.message.nonce, 'valid-1');
});

test('createPairConsent rejects solo emotes and unknown emoteIds without mutating state', () => {
  const consent = createPairConsent({ timeoutS: 10, cooldownS: 0 });

  // Solo emote rejected
  const solo = consent.propose({ from: 'alice', to: 'bob', emoteId: 'wave', nonce: 'solo-1', now: 0 });
  assert.equal(solo.ok, false);
  assert.equal(solo.reason, 'not-pair-emote');
  assert.equal(solo.state, 'idle');
  assert.equal(solo.message, null);
  assert.equal(consent.getState().state, 'idle');
  assert.equal(consent.getState().proposal, null);

  // Unknown emote rejected
  const bogus = consent.propose({ from: 'alice', to: 'bob', emoteId: 'bogus', nonce: 'bogus-1', now: 0 });
  assert.equal(bogus.ok, false);
  assert.equal(bogus.reason, 'unknown-emote');
  assert.equal(bogus.state, 'idle');
  assert.equal(bogus.message, null);
  assert.equal(consent.getState().state, 'idle');
  assert.equal(consent.getState().proposal, null);

  // Valid pair emote succeeds, and subsequent invalid/solo proposes do not clobber it
  const ok = consent.propose({ from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'pair-ok-1', now: 1 });
  assert.equal(ok.ok, true);
  assert.equal(ok.state, 'proposed');

  const soloWhilePending = consent.propose({ from: 'charlie', to: 'dave', emoteId: 'wave', nonce: 'solo-2', now: 2 });
  assert.equal(soloWhilePending.ok, false);
  assert.equal(soloWhilePending.reason, 'not-pair-emote');
  assert.equal(soloWhilePending.state, 'proposed');

  const bogusWhilePending = consent.propose({ from: 'charlie', to: 'dave', emoteId: 'bogus', nonce: 'bogus-2', now: 2 });
  assert.equal(bogusWhilePending.ok, false);
  assert.equal(bogusWhilePending.reason, 'unknown-emote');
  assert.equal(bogusWhilePending.state, 'proposed');

  assert.deepEqual(consent.getState().proposal, { from: 'alice', to: 'bob', emoteId: 'high-five', nonce: 'pair-ok-1' });
});
