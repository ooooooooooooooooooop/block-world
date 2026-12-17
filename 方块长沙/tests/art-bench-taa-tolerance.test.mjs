import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TAA_FROZEN_FRAME_CONVERGENCE_FRAMES,
  TAA_FROZEN_FRAME_MAX_CHANNEL_DELTA,
  TAA_FROZEN_FRAME_MAX_RGB_RMSE,
  evaluateFrozenFrameTolerance,
  isTaaActiveForFrozenFrame,
} from '../scripts/art-bench.mjs';

test('non-TAA mode preserves strict frozen-frame tolerance at exact boundary', () => {
  const width = 1344;
  const height = 756;
  const maxChangedPixels = Math.ceil(width * height * 0.0001);

  const exactPass = evaluateFrozenFrameTolerance(
    { changedPixels: maxChangedPixels, maxChannelDelta: 8, rgbRmse: 0.25 },
    { width, height, taaActive: false },
  );
  assert.equal(exactPass.passed, true);
  assert.equal(exactPass.mode, 'strict');
  assert.equal(exactPass.taaActive, false);
  assert.equal(exactPass.thresholds.maxChangedPixels, maxChangedPixels);
  assert.equal(exactPass.thresholds.maxChannelDelta, 8);

  const overChangedPixels = evaluateFrozenFrameTolerance(
    { changedPixels: maxChangedPixels + 1, maxChannelDelta: 1, rgbRmse: 0.05 },
    { width, height, taaActive: false },
  );
  assert.equal(overChangedPixels.passed, false);
  assert.equal(overChangedPixels.mode, 'strict');

  const overChannelDelta = evaluateFrozenFrameTolerance(
    { changedPixels: 1, maxChannelDelta: 9, rgbRmse: 0.02 },
    { width, height, taaActive: false },
  );
  assert.equal(overChannelDelta.passed, false);
  assert.equal(overChannelDelta.mode, 'strict');

  const missingDimensions = evaluateFrozenFrameTolerance(
    { changedPixels: 0, maxChannelDelta: 0, rgbRmse: 0 },
    { width: 0, height, taaActive: false },
  );
  assert.equal(missingDimensions.passed, false);
});

test('TAA mode allows converged sub-pixel jitter and rejects flicker or spikes', () => {
  const width = 1344;
  const height = 756;

  const convergedPass = evaluateFrozenFrameTolerance(
    { changedPixels: 18500, maxChannelDelta: 24, rgbRmse: 1.42 },
    { width, height, taaActive: true },
  );
  assert.equal(convergedPass.passed, true);
  assert.equal(convergedPass.mode, 'taa-converged');
  assert.equal(convergedPass.taaActive, true);
  assert.equal(convergedPass.thresholds.maxRgbRmse, TAA_FROZEN_FRAME_MAX_RGB_RMSE);
  assert.equal(convergedPass.thresholds.maxChannelDelta, TAA_FROZEN_FRAME_MAX_CHANNEL_DELTA);

  const boundaryPass = evaluateFrozenFrameTolerance(
    {
      changedPixels: 42000,
      maxChannelDelta: TAA_FROZEN_FRAME_MAX_CHANNEL_DELTA,
      rgbRmse: TAA_FROZEN_FRAME_MAX_RGB_RMSE,
    },
    { width, height, taaActive: true },
  );
  assert.equal(boundaryPass.passed, true);
  assert.equal(boundaryPass.mode, 'taa-converged');

  const flickerFail = evaluateFrozenFrameTolerance(
    { changedPixels: 45000, maxChannelDelta: 28, rgbRmse: 3.51 },
    { width, height, taaActive: true },
  );
  assert.equal(flickerFail.passed, false);
  assert.equal(flickerFail.mode, 'taa-converged');

  const spikeFail = evaluateFrozenFrameTolerance(
    { changedPixels: 300, maxChannelDelta: TAA_FROZEN_FRAME_MAX_CHANNEL_DELTA + 1, rgbRmse: 1.1 },
    { width, height, taaActive: true },
  );
  assert.equal(spikeFail.passed, false);
  assert.equal(spikeFail.mode, 'taa-converged');

  const nanFail = evaluateFrozenFrameTolerance(
    { changedPixels: 0, maxChannelDelta: 0, rgbRmse: Number.NaN },
    { width, height, taaActive: true },
  );
  assert.equal(nanFail.passed, false);
});

test('isTaaActiveForFrozenFrame accurately detects g4c_taaTiltShift without misclassifying route-b or low/medium', () => {
  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: {},
    meta: { quality: 'high', artProfile: { active: 'route-b-2024' }, pipeline: { taa: false } },
  }), false);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: { g4c_taaTiltShift: true },
    meta: { quality: 'low', artProfile: { active: 'next-gen4-preview' }, pipeline: { taa: true } },
  }), false);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: {},
    meta: { quality: 'medium', artProfile: { active: 'next-gen4-preview' } },
  }), false);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: {},
    meta: { quality: 'high', artProfile: { active: 'next-gen4-preview' }, pipeline: { taa: true } },
  }), true);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: {},
    meta: { quality: 'ultra', artProfile: { active: 'next-gen4-preview' } },
    taaEvidence: { taaEnabled: true },
  }), true);

  assert.equal(TAA_FROZEN_FRAME_CONVERGENCE_FRAMES, 16);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: { g4c_taaTiltShift: true },
    meta: { quality: 'medium', artProfile: { active: 'next-gen4-preview' } },
    taaEvidence: { taaEnabled: false },
  }), false);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: { g4c_taaTiltShift: true },
    meta: { quality: 'high', artProfile: { active: 'next-gen4-preview' }, pipeline: { taa: false } },
  }), false);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: { g4c_taaTiltShift: false },
    meta: { quality: 'high', artProfile: { active: 'next-gen4-preview' }, pipeline: { taa: true } },
  }), true);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: { g4c_taaTiltShift: false },
    meta: { quality: 'high', artProfile: { active: 'next-gen4-preview' } },
  }), false);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: { g4c_taaTiltShift: { enabled: true } },
    meta: { quality: 'high' },
  }), true);

  assert.equal(isTaaActiveForFrozenFrame({
    renderOptions: { g4c_taaTiltShift: { active: false } },
    meta: { quality: 'high' },
  }), false);
});
