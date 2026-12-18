import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyFishingFx,
  evaluateBobberBiteCadence,
  evaluateLineTensionFeedback,
  fishingFxState,
} from '../src/fishing-meter-fx.mjs';

test('evaluateBobberBiteCadence progresses through nibble -> dip -> sink with clear strike window', () => {
  const nibble = evaluateBobberBiteCadence(0.25, 'medium', false);
  const dip = evaluateBobberBiteCadence(1.05, 'medium', false);
  const sink = evaluateBobberBiteCadence(1.75, 'medium', false);

  assert.equal(nibble.stage, 'nibble');
  assert.equal(nibble.strikeWindowOpen, false);

  assert.equal(dip.stage, 'dip');
  assert.equal(dip.strikeWindowOpen, false);

  assert.equal(sink.stage, 'sink');
  assert.equal(sink.strikeWindowOpen, true);

  assert.ok(Math.abs(nibble.verticalOffset) < Math.abs(dip.verticalOffset), 'dip should pull deeper than nibble');
  assert.ok(Math.abs(dip.verticalOffset) < Math.abs(sink.verticalOffset), 'sink should plunge deeper than dip');
  assert.ok(nibble.rippleIntensity < dip.rippleIntensity, 'dip ripple should exceed nibble');
  assert.ok(dip.rippleIntensity < sink.rippleIntensity, 'sink ripple should exceed dip');
});

test('evaluateBobberBiteCadence distinguishes light fish vs heavy carp by rhythm, depth, and ripple', () => {
  // At 1.1s, light fish is already in sink while heavy carp is just entering dip
  const lightAt11 = evaluateBobberBiteCadence(1.1, 'light', false);
  const heavyAt11 = evaluateBobberBiteCadence(1.1, 'heavy', false);
  assert.equal(lightAt11.stage, 'sink');
  assert.equal(lightAt11.strikeWindowOpen, true);
  assert.equal(heavyAt11.stage, 'dip');
  assert.equal(heavyAt11.strikeWindowOpen, false);

  // Peak sink comparison: heavy and trophy plunge deeper with stronger ripples than light
  const lightSink = evaluateBobberBiteCadence(1.25, 'light', false);
  const mediumSink = evaluateBobberBiteCadence(1.85, 'medium', false);
  const heavySink = evaluateBobberBiteCadence(2.55, 'heavy', false);
  const trophySink = evaluateBobberBiteCadence(2.85, 'trophy', false);

  assert.equal(lightSink.stage, 'sink');
  assert.equal(mediumSink.stage, 'sink');
  assert.equal(heavySink.stage, 'sink');
  assert.equal(trophySink.stage, 'sink');

  assert.ok(heavySink.verticalOffset < lightSink.verticalOffset, 'heavy sink should plunge deeper than light');
  assert.ok(trophySink.verticalOffset <= heavySink.verticalOffset, 'trophy sink should be at least as deep as heavy');
  assert.ok(heavySink.rippleIntensity > lightSink.rippleIntensity, 'heavy sink should create stronger ripples than light');
});

test('evaluateBobberBiteCadence handles reducedMotion and invalid inputs safely', () => {
  const reducedSink = evaluateBobberBiteCadence(1.8, 'medium', true);
  assert.equal(reducedSink.stage, 'sink');
  assert.equal(reducedSink.strikeWindowOpen, true);
  assert.ok(reducedSink.verticalOffset >= -1 && reducedSink.verticalOffset <= 1);
  assert.ok(reducedSink.rippleIntensity >= 0 && reducedSink.rippleIntensity <= 1);

  const badInputs = [
    [Number.NaN, 'unknown', false],
    [Number.POSITIVE_INFINITY, null, false],
    [Number.NEGATIVE_INFINITY, 123, true],
    [-5, 'heavy', false],
    [undefined, undefined, undefined],
  ];
  for (const [phase, weight, reduced] of badInputs) {
    const res = evaluateBobberBiteCadence(phase, weight, reduced);
    assert.ok(Number.isFinite(res.verticalOffset));
    assert.ok(Number.isFinite(res.rippleIntensity));
    assert.ok(res.verticalOffset >= -1 && res.verticalOffset <= 1);
    assert.ok(res.rippleIntensity >= 0 && res.rippleIntensity <= 1);
    assert.ok(['nibble', 'dip', 'sink'].includes(res.stage));
    assert.equal(typeof res.strikeWindowOpen, 'boolean');
  }

  const lightBoundary = evaluateBobberBiteCadence(0.0126, 'light');
  for (const [key, val] of Object.entries(lightBoundary)) {
    if (typeof val === 'number') {
      assert.equal(Object.is(val, -0), false, `evaluateBobberBiteCadence(0.0126, 'light').${key} must not be -0`);
    }
  }
});

test('evaluateLineTensionFeedback computes rodArc, handleVibration, drag alerts, and reducedMotion fallback', () => {
  const calm = evaluateLineTensionFeedback({ tension: 0.2, fishStrength: 0.2, rodBend: 0.1, hour: 14 });
  const warn = evaluateLineTensionFeedback({ tension: 0.68, fishStrength: 0.65, rodBend: 0.4, hour: 14 });
  const critical = evaluateLineTensionFeedback({ tension: 0.9, fishStrength: 0.9, rodBend: 0.5, hour: 14 });

  assert.equal(calm.dragAlertLevel, 'none');
  assert.equal(calm.dragAlert, false);
  assert.equal(warn.dragAlertLevel, 'warn');
  assert.equal(warn.dragAlert, true);
  assert.equal(critical.dragAlertLevel, 'critical');
  assert.equal(critical.dragAlert, true);

  assert.ok(calm.rodArc < warn.rodArc && warn.rodArc < critical.rodArc);
  assert.ok(calm.handleVibration < warn.handleVibration && warn.handleVibration < critical.handleVibration);
  assert.ok(critical.dragProgress > warn.dragProgress && warn.dragProgress > calm.dragProgress);

  // reducedMotion kills handle vibration while preserving clear progress, rod arc, and drag alerts
  const reducedCrit = evaluateLineTensionFeedback({
    tension: 0.9,
    fishStrength: 0.9,
    rodBend: 0.5,
    hour: 19.05,
    reducedMotion: true,
  });
  assert.equal(reducedCrit.handleVibration, 0);
  assert.equal(reducedCrit.dragAlertLevel, 'critical');
  assert.equal(reducedCrit.dragAlert, true);
  assert.equal(reducedCrit.dragProgress, critical.dragProgress);
  assert.equal(reducedCrit.rodArc, critical.rodArc);
  assert.ok(reducedCrit.nightBobberGlow > 0.6, 'blue hour glow remains visible in reducedMotion');
});

test('evaluateLineTensionFeedback nightBobberGlow is zero in daytime and vivid at 19.05h blue hour & night', () => {
  for (const dayHour of [6.5, 9, 12, 15.5, 18.0]) {
    const res = evaluateLineTensionFeedback({ tension: 0.3, hour: dayHour });
    assert.equal(res.nightBobberGlow, 0, `daytime hour ${dayHour} should have 0 nightBobberGlow`);
  }

  const blueHour = evaluateLineTensionFeedback({ tension: 0.4, hour: 19.05 });
  assert.ok(blueHour.nightBobberGlow >= 0.7 && blueHour.nightBobberGlow <= 1, '19.05h blue hour should glow vividly');
  assert.equal(blueHour.bobberTipColor, '#39ff88');

  for (const nightHour of [20, 22.5, 0, 2.5, 5.0]) {
    const res = evaluateLineTensionFeedback({ tension: 0.4, hour: nightHour });
    assert.equal(res.nightBobberGlow, 1, `night hour ${nightHour} should have full fluorescent glow`);
  }

  // Dawn transition fades smoothly between 5.2 and 6.5
  const dawn = evaluateLineTensionFeedback({ tension: 0.4, hour: 5.85 });
  assert.ok(dawn.nightBobberGlow > 0.1 && dawn.nightBobberGlow < 0.9);

  // Invalid / missing params fall back safely to finite daytime defaults
  for (const bad of [null, undefined, 'bad', { tension: Number.NaN, fishStrength: 99, rodBend: -5, hour: Number.NaN }]) {
    const res = evaluateLineTensionFeedback(bad);
    assert.ok(Number.isFinite(res.rodArc) && res.rodArc >= 0 && res.rodArc <= 1);
    assert.ok(Number.isFinite(res.handleVibration) && res.handleVibration >= 0 && res.handleVibration <= 1);
    assert.ok(Number.isFinite(res.dragProgress) && res.dragProgress >= 0 && res.dragProgress <= 1);
    assert.equal(res.nightBobberGlow, 0);
  }
});

test('fishingFxState and applyFishingFx integrate tactile curves backward-compatibly', () => {
  const props = new Map();
  const el = {
    dataset: {},
    style: {
      setProperty(k, v) {
        props.set(k, v);
      },
    },
  };

  const fx = fishingFxState(
    { phase: 'biting', showTension: true, tension: 0.85, safeMin: 0.28, safeMax: 0.72 },
    { fishStrength: 0.8, hour: 19.05, bobberPhaseSec: 2.4, weightClass: 'heavy', reducedMotion: false },
  );

  assert.equal(fx.zone, 'danger');
  assert.equal(fx.biteFlash, true);
  assert.equal(fx.bobberCadence.stage, 'sink');
  assert.equal(fx.bobberCadence.strikeWindowOpen, true);
  assert.equal(fx.tensionFeedback.dragAlertLevel, 'critical');
  assert.ok(fx.tensionFeedback.nightBobberGlow > 0.7);

  applyFishingFx(el, fx);
  assert.equal(el.dataset.fxZone, 'danger');
  assert.equal(el.dataset.fxDragAlert, 'critical');
  assert.equal(el.dataset.fxNightGlow, '1');
  assert.equal(el.dataset.fxBiteStage, 'sink');
  assert.equal(el.dataset.fxStrikeWindow, '1');
  assert.ok(Number(props.get('--fx-rod-arc')) > 0.7);
  assert.ok(Number(props.get('--fx-night-glow')) > 0.7);
  assert.ok(Number(props.get('--fx-bobber-offset')) < -0.7);
});

test('fishing-meter-fx.mjs obeys zero PointLight and zero requestAnimationFrame guardrails', () => {
  const src = readFileSync('src/fishing-meter-fx.mjs', 'utf8');
  assert.equal(/\bPointLight\b/.test(src), false);
  assert.equal(/\brequestAnimationFrame\b/.test(src), false);
});
