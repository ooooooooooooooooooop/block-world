import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolveFinish } from '../src/r20-finish.mjs';

// Three r186 SRGBToLinear upper branch (all three source bytes exceed 10).
const legacyRGB = [0x93, 0x63, 0x33].map(byte =>
  (byte / 255 * .9478672986 + .0521327014) ** 2.4 * .28);

test('opaque finishes override legacy glow and emit exactly zero', () => {
  for (const [role, roughness] of [['metal', .36], ['paint', .55], ['wood', .85]]) {
    for (const flag of [true, false]) {
      assert.deepEqual(resolveFinish(role, flag), [0, 0, 0, roughness]);
    }
  }
});

test('strip and stove scale the linear legacy color once', () => {
  for (const [role, scale] of [['strip', .15], ['stove', .08]]) {
    const expected = [...legacyRGB.map(channel => channel * scale), .5];
    assert.deepEqual(resolveFinish(role), expected);
    assert.deepEqual(resolveFinish(role, true), expected);
  }
});

test('missing and invalid roles fall back to the strict legacy boolean', () => {
  for (const role of [undefined, null, 'unknown', '__proto__', NaN, {}, ['strip'], Symbol()]) {
    assert.deepEqual(resolveFinish(role, true), [...legacyRGB, .5]);
    for (const flag of [false, undefined, 1, 'true', {}]) {
      assert.deepEqual(resolveFinish(role, flag), [0, 0, 0, .85]);
    }
  }
});

test('each result has four finite channels and is isolated from caller edits', () => {
  for (const role of ['metal', 'paint', 'wood', 'strip', 'stove', undefined]) {
    const result = resolveFinish(role, true);
    assert.equal(result.length, 4);
    assert.ok(result.every(Number.isFinite));
    const expected = result.slice();
    result.fill(NaN);
    assert.deepEqual(resolveFinish(role, true), expected);
  }
});

test('finish module adds no point lights or night uniform', () => {
  const source = readFileSync(new URL('../src/r20-finish.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b(?:PointLight|streetSignGlow)\b/);
});
