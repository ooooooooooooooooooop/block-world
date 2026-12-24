import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { SPAWN_INITIAL_ORIENTATIONS, resolveSpawnOrientation } from '../src/spawn-presets.mjs';
import { createStreetLife } from '../src/street-life.mjs';
import { createCityWeather } from '../src/city-weather.mjs';
import { createRainImpactFx } from '../src/rain-impact-fx.mjs';

function makeMockCanvas() {
  const ops = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: '',
    textBaseline: '',
    font: '',
    fillRect(...args) { ops.push(['fillRect', this.fillStyle, ...args]); },
    strokeRect(...args) { ops.push(['strokeRect', this.strokeStyle, ...args]); },
    fillText(...args) { ops.push(['fillText', this.fillStyle, ...args]); },
    drawImage() {},
  };
  return {
    width: 0,
    height: 0,
    ops,
    getContext() { return ctx; },
  };
}

function makeSpot(id, kind, label, x = 0, z = 0) {
  return {
    id,
    kind,
    label,
    x,
    z,
    yaw: 0,
    width: 2.8,
    depth: 1.2,
    estimated: true,
    source: 'curated-street-life-estimate',
    evidenceNote: 'test-fixture',
  };
}

function countPointLights(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj?.isPointLight) count += 1;
  });
  return count;
}

test('spawn-presets: wuyi new spawn pitch is 0.12 rad while other spawns and restore views stay isolated', () => {
  assert.equal(SPAWN_INITIAL_ORIENTATIONS.wuyi.pitch, 0.12);
  const wuyi = resolveSpawnOrientation('wuyi');
  assert.equal(wuyi.pitch, 0.12);
  assert.equal(wuyi.yaw, 3.05);
  assert.equal(wuyi.adjusted, true);
  assert.equal(wuyi.preserveRestoreCamera, true);

  const orange = resolveSpawnOrientation('orange-isle', { yaw: 1.0, pitch: 0.2 });
  assert.equal(orange.pitch, 0.32);
  assert.equal(orange.yawOffset, -0.34);
  assert.equal(orange.preserveRestoreCamera, true);

  const restoreBase = { yaw: 2.2, pitch: 0.5 };
  const unknown = resolveSpawnOrientation('custom-restore-spot', restoreBase);
  assert.deepEqual(unknown, {
    yaw: 2.2,
    pitch: 0.5,
    adjusted: false,
    preserveRestoreCamera: true,
  });
});

test('street-life: tea sign boosts emissive weight and contrast without brightening other shops or adding PointLights', () => {
  const canvas = makeMockCanvas();
  const catalog = {
    schemaVersion: 1,
    spots: [
      makeSpot('tea-1', 'tea', '茶颜测试', 0, 0),
      makeSpot('tofu-1', 'tofu', '臭豆腐测试', 6, 0),
      makeSpot('noodles-1', 'noodles', '米粉测试', 12, 0),
    ],
  };
  const streetLife = createStreetLife(catalog, { createCanvas: () => canvas });
  try {
    const entry = { key: 'chunk:0:0', ix: 0, iz: 0, originX: 0, originZ: 0, group: new THREE.Group() };
    const placements = catalog.spots.map((spot) => ({ spot, y: 0, stools: [] }));
    const root = streetLife.mountChunk(entry, placements);
    assert.ok(root);
    assert.equal(countPointLights(entry.group), 0);

    const mesh = root.children.find((child) => child.isMesh);
    assert.ok(mesh);
    const finishes = mesh.geometry.attributes.surfaceFinish;
    const colors = mesh.geometry.attributes.color;
    const pos = mesh.geometry.attributes.position;

    // Sign quads have vertex color (1,1,1) and surfaceFinish.a === 0.85 with equal RGB emissive weight.
    const teaFinishValues = new Set();
    const otherFinishValues = new Set();
    for (let i = 0; i < pos.count; i += 1) {
      const r = colors.getX(i), g = colors.getY(i), b = colors.getZ(i);
      const fr = finishes.getX(i), fg = finishes.getY(i), fb = finishes.getZ(i), fa = finishes.getW(i);
      if (r === 1 && g === 1 && b === 1 && Math.abs(fa - 0.85) < 1e-4 && Math.abs(fr - fg) < 1e-4 && Math.abs(fg - fb) < 1e-4 && fr > 0) {
        const x = pos.getX(i);
        if (x < 3) teaFinishValues.add(Number(fr.toFixed(2)));
        else otherFinishValues.add(Number(fr.toFixed(2)));
      }
    }
    assert.deepEqual([...teaFinishValues], [0.92]);
    assert.deepEqual([...otherFinishValues], [0.55]);

    // Verify atlas paint used higher-contrast dark lacquer background for tea.
    const teaBgOp = canvas.ops.find((op) => op[0] === 'fillRect' && op[1] === '#4c131d');
    assert.ok(teaBgOp, 'expected tea sign background color #4c131d in atlas');

    // Day/night modulation still callable without throwing.
    streetLife.setGlow(1);
    streetLife.setGlow(0);
  } finally {
    streetLife.dispose();
  }
});

test('rain-impact-fx: desktop high caps probes at 12, mobile stays <= 8, clear empties pools', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 0);

  let desktopCalls = 0;
  const desktopFx = createRainImpactFx({
    scene,
    quality: 'high',
    mobile: false,
    sampleSurface: () => {
      desktopCalls += 1;
      return { kind: 'ground', y: 0 };
    },
  });
  desktopFx.setActive(true);
  desktopFx.syncFrame(camera, 0, 0, 'outdoor');
  assert.equal(desktopCalls, 12);
  assert.equal(desktopFx.evidence().probesPerFrame, 12);
  desktopFx.setActive(false);
  assert.equal(desktopFx.evidence().activeSplashes, 0);
  assert.equal(desktopFx.evidence().activeRings, 0);
  desktopFx.dispose();

  let mobileCalls = 0;
  const mobileFx = createRainImpactFx({
    scene,
    quality: 'high',
    mobile: true,
    sampleSurface: () => {
      mobileCalls += 1;
      return { kind: 'ground', y: 0 };
    },
  });
  mobileFx.setActive(true);
  mobileFx.syncFrame(camera, 0, 0, 'outdoor');
  assert.ok(mobileCalls <= 8, `expected mobile probes <= 8, got ${mobileCalls}`);
  assert.equal(mobileFx.evidence().probesPerFrame, mobileCalls);
  mobileFx.dispose();
});

test('city-weather: desktop high caps rain at 512, throttles under pressure, recovers with hysteresis, and clears on sunny', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 0);

  const weather = createCityWeather(scene, {
    quality: 'high',
    mobile: false,
    sampleSurface: () => ({ kind: 'ground', y: 0 }),
  });
  try {
    weather.setWeather('rain');
    weather.syncFrame(camera, 0, 0, 'outdoor');
    const initial = weather.evidence();
    assert.equal(initial.quality, 'high');
    assert.equal(initial.rainCount, 512);
    assert.equal(initial.maxRainCount, 512);
    assert.equal(initial.throttled, false);

    // Sustained over-budget frames trigger throttling without silently changing quality tier.
    for (let i = 0; i < 6; i += 1) {
      weather.advance(0.06, { frameMs: 60 });
    }
    const throttled = weather.evidence();
    assert.equal(throttled.quality, 'high');
    assert.equal(throttled.throttled, true);
    assert.ok(throttled.rainCount < 512 && throttled.rainCount > 0);
    assert.equal(throttled.throttleScale, 0.75);

    // Stable frames under 33.3 ms recover smoothly after hysteresis window (>= 2.0 s).
    for (let i = 0; i < 100; i += 1) {
      weather.advance(0.025, { frameMs: 25 });
    }
    const recovered = weather.evidence();
    assert.equal(recovered.quality, 'high');
    assert.equal(recovered.throttled, false);
    assert.equal(recovered.rainCount, 512);

    // Clear weather hides rain and empties impact pools.
    weather.setWeather('clear');
    weather.syncFrame(camera, 0, 0, 'outdoor');
    const clear = weather.evidence();
    assert.equal(clear.mode, 'clear');
    assert.equal(clear.rainCount, 0);
    assert.equal(clear.instances, 0);
    assert.equal(clear.impact.activeSplashes, 0);
    assert.equal(clear.impact.activeRings, 0);
  } finally {
    weather.dispose();
  }
});
