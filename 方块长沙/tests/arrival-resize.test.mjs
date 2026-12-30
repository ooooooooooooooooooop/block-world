import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Color, Vector2 } from 'three';
import { buildArrivalDisplayScreen } from '../src/metro-station-kit.mjs';

const green = 0x6ee7b7;
const amber = 0xffc857;

function display(t, etaSeconds) {
  const screen = buildArrivalDisplayScreen({ etaSeconds });
  t.after(() => screen.dispose());
  const [front, back] = screen.root.children.slice(-2);
  assert.equal(front.material, back.material);
  const check = (hex, level) => {
    const expected = new Color(hex).toArray().map(channel => channel * level);
    assert.deepEqual(front.material.color.toArray(), expected);
  };
  return { screen, check };
}

test('arrival display initializes at the inclusive 15s threshold', t => {
  display(t, 15).check(green, 1);
  display(t, 16).check(amber, 1);
});

test('night weight is absolute and ETA changes preserve brightness', t => {
  const { screen, check } = display(t, 60);
  for (const weight of [0.5, 0.5]) {
    screen.setNightWeight(weight);
    check(amber, 0.65 + 0.175);
  }
  screen.update({ etaSeconds: 15 });
  check(green, 0.65 + 0.175);
  screen.setNightWeight(-1);
  screen.update({ destination: '五一广场' });
  check(green, 0.65);
  screen.update({ etaSeconds: 16 });
  check(amber, 0.65);
  screen.setNightWeight(2);
  check(amber, 1);
});

test('invalid values and updates after disposal cannot change display state or color', t => {
  const { screen, check } = display(t, NaN);
  assert.equal(screen.getState().etaSeconds, 60);
  screen.setNightWeight(0);
  for (const value of [NaN, Infinity, -Infinity]) {
    screen.setNightWeight(value);
    screen.update({ etaSeconds: value });
    assert.equal(screen.getState().etaSeconds, 60);
    check(amber, 0.65);
  }
  screen.dispose();
  screen.update({ etaSeconds: 1 });
  screen.setNightWeight(1);
  assert.equal(screen.getState().etaSeconds, 60);
  check(amber, 0.65);
});

// Execute the actual nested resize function without constructing a WebGL world.
const world = readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');
const resize = world.match(/^  function resize\(\) \{[^]*?^  \}/m)[0];
function runResize(renderer, { taa = true, tilt = false, dpr = 1.5 } = {}) {
  const calls = [];
  const noop = () => {};
  runInNewContext(resize + '\nresize();', {
    renderer: { setPixelRatio: noop, setSize: noop, ...renderer },
    canvas: { style: {}, clientWidth: 301, clientHeight: 201 },
    photoMode: false, memoryGovernor: null, appliedMobileDprCap: null,
    resolveMobileMinDpr: () => 1, mobileProfile: null, pixelRatio: 1,
    win: { devicePixelRatio: dpr }, QUALITY_PRESETS: [{ maxDpr: 2 }], qualityMode: 0,
    selectiveBloom: { resize: noop }, g4ContactShadows: { resize: noop },
    g4DrawSize: new Vector2(999, 999),
    g4TaaTiltShift: {
      wantsMsaaDisabled: () => taa, evidence: () => ({ tiltShiftEnabled: tilt }),
      resize: (...args) => calls.push(args),
    },
    camera: { updateProjectionMatrix: noop }, venueCamera: { updateProjectionMatrix: noop },
    manualPitchTouched: true, welcomePreview: false,
  });
  return calls;
}

test('resize prefers drawing buffer, then renderer size, then canvas pixels', () => {
  const domElement = { width: 700, height: 500 };
  const getSize = v => v.set(400, 300);
  const getDrawingBufferSize = v => v.set(800, 600);
  assert.deepEqual(runResize({ getDrawingBufferSize, getSize: assert.fail, domElement }), [[800, 600]]);
  assert.deepEqual(runResize({ getSize, domElement }, { taa: false, tilt: true }), [[400, 300]]);
  assert.deepEqual(runResize({ domElement }), [[700, 500]]);
});

test('invalid dimensions fall through without reusing stale vector values', () => {
  const getDrawingBufferSize = v => v.set(NaN, 600);
  const getSize = v => v.set(400, 300);
  assert.deepEqual(runResize({ getDrawingBufferSize, getSize }), [[400, 300]]);
  const domElement = { width: 701, height: 501 };
  assert.deepEqual(runResize({ getDrawingBufferSize, getSize: v => v.set(0, Infinity), domElement }), [[701, 501]]);
  assert.deepEqual(runResize({ getDrawingBufferSize: () => {}, domElement: { width: -1, height: 0 } }), [[452, 302]]);
  assert.deepEqual(runResize({}), [[452, 302]]);
  assert.deepEqual(runResize({}, { dpr: -1 }), [[1, 1]]);
});

test('disabled effects skip both size lookup and resize', () => {
  assert.deepEqual(runResize({ getDrawingBufferSize: assert.fail, getSize: assert.fail }, { taa: false }), []);
});
