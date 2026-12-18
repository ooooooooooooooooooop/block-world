import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import {
  createTrafficSystem,
  evaluateTrafficNightLightGrade,
} from '../src/traffic-system.mjs';

const GRADE_KEYS = ['headlightGlow', 'taillightGlow', 'cabinTintWarmth', 'rainHaloScale'];

function assertFiniteClampedGrade(grade) {
  for (const key of GRADE_KEYS) {
    assert.equal(typeof grade[key], 'number', `${key} should be a number`);
    assert.ok(Number.isFinite(grade[key]), `${key} should be finite`);
    assert.ok(grade[key] >= 0, `${key} should be >= 0`);
  }
  assert.ok(grade.headlightGlow <= 1.25, 'headlightGlow must clamp against overexposure');
  assert.ok(grade.taillightGlow <= 1.2, 'taillightGlow must clamp against overexposure');
  assert.ok(grade.cabinTintWarmth <= 1.0, 'cabinTintWarmth must stay in [0, 1]');
  assert.ok(grade.rainHaloScale <= 1.4, 'rainHaloScale must clamp against overexposure');
}

function trafficFixture(t) {
  const root = new THREE.Group();
  const traffic = createTrafficSystem({ worldRoot: root, quality: 'medium' });
  t.after(traffic.dispose);
  const lanes = [
    {
      key: 'xiangjiang-n',
      direction: 1,
      width: 3.6,
      roadKind: 'primary',
      pieces: [
        {
          start: { s: 0, x: 3800, y: 12, z: 4100 },
          end: { s: 400, x: 4200, y: 12, z: 4100 },
        },
      ],
    },
  ];
  traffic.register('wuyi-xiangjiang', [{ lanes }]);
  return { root, traffic };
}

test('evaluateTrafficNightLightGrade zeroes self-emission throughout daytime (8.5h-16.5h)', () => {
  for (const hour of [8.5, 10.0, 12.0, 14.25, 16.5]) {
    for (const weather of ['clear', 'rain', 'storm', 'fog', 'mist']) {
      const grade = evaluateTrafficNightLightGrade(hour, weather);
      assertFiniteClampedGrade(grade);
      assert.equal(grade.headlightGlow, 0, `daytime ${hour}h (${weather}) headlightGlow should be 0`);
      assert.equal(grade.taillightGlow, 0, `daytime ${hour}h (${weather}) taillightGlow should be 0`);
      assert.equal(grade.cabinTintWarmth, 0, `daytime ${hour}h (${weather}) cabinTintWarmth should be 0`);
      assert.equal(grade.rainHaloScale, 0, `daytime ${hour}h (${weather}) rainHaloScale should be 0`);
    }
  }
});

test('evaluateTrafficNightLightGrade brightens monotonically through dusk into blue hour and night', () => {
  const dusk1 = evaluateTrafficNightLightGrade(17.5, 'clear');
  const dusk2 = evaluateTrafficNightLightGrade(18.0, 'clear');
  const dusk3 = evaluateTrafficNightLightGrade(18.5, 'clear');
  const blueHour = evaluateTrafficNightLightGrade(19.05, 'clear');
  const night = evaluateTrafficNightLightGrade(21.0, 'clear');
  const midnight = evaluateTrafficNightLightGrade(0.0, 'clear');
  const lateNight = evaluateTrafficNightLightGrade(4.5, 'clear');
  const dawn = evaluateTrafficNightLightGrade(6.5, 'clear');

  for (const g of [dusk1, dusk2, dusk3, blueHour, night, midnight, lateNight, dawn]) {
    assertFiniteClampedGrade(g);
  }

  assert.ok(dusk1.headlightGlow > 0 && dusk1.taillightGlow > 0);
  assert.ok(dusk1.headlightGlow < dusk2.headlightGlow && dusk2.headlightGlow < dusk3.headlightGlow);
  assert.ok(dusk1.taillightGlow < dusk2.taillightGlow && dusk2.taillightGlow < dusk3.taillightGlow);
  assert.ok(dusk3.headlightGlow < blueHour.headlightGlow && blueHour.headlightGlow <= night.headlightGlow);
  assert.ok(blueHour.headlightGlow >= 0.85 && blueHour.taillightGlow >= 0.78);
  assert.ok(blueHour.cabinTintWarmth > 0.75, 'blue hour evening rush should carry warm cabin tint');
  assert.equal(night.headlightGlow, midnight.headlightGlow);
  assert.equal(midnight.headlightGlow, lateNight.headlightGlow);
  assert.ok(dawn.headlightGlow > 0 && dawn.headlightGlow < lateNight.headlightGlow);

  // 24-hour wrap consistency
  assert.deepEqual(evaluateTrafficNightLightGrade(25.0, 'clear'), evaluateTrafficNightLightGrade(1.0, 'clear'));
  assert.deepEqual(evaluateTrafficNightLightGrade(-3.0, 'clear'), evaluateTrafficNightLightGrade(21.0, 'clear'));
});

test('evaluateTrafficNightLightGrade boosts rain/fog recognition while clamping against overexposure', () => {
  for (const hour of [19.05, 22.0, 2.0]) {
    const clear = evaluateTrafficNightLightGrade(hour, 'clear');
    const fog = evaluateTrafficNightLightGrade(hour, 'fog');
    const mist = evaluateTrafficNightLightGrade(hour, 'mist');
    const rain = evaluateTrafficNightLightGrade(hour, 'rain');
    const storm = evaluateTrafficNightLightGrade(hour, 'storm');

    for (const g of [clear, fog, mist, rain, storm]) {
      assertFiniteClampedGrade(g);
    }

    assert.deepEqual(fog, mist);
    assert.ok(fog.headlightGlow > clear.headlightGlow);
    assert.ok(rain.headlightGlow > clear.headlightGlow);
    assert.ok(storm.headlightGlow >= rain.headlightGlow);
    assert.ok(rain.taillightGlow > clear.taillightGlow);
    assert.ok(fog.rainHaloScale > clear.rainHaloScale);
    assert.ok(rain.rainHaloScale > fog.rainHaloScale);
    assert.ok(storm.rainHaloScale >= rain.rainHaloScale);
  }
});

test('evaluateTrafficNightLightGrade safely zeroes invalid inputs', () => {
  for (const badHour of [NaN, Infinity, -Infinity, null, undefined, '19.05', {}]) {
    const grade = evaluateTrafficNightLightGrade(badHour, 'rain');
    assert.deepEqual(grade, {
      headlightGlow: 0,
      taillightGlow: 0,
      cabinTintWarmth: 0,
      rainHaloScale: 0,
    });
  }
  // Invalid weather string falls back cleanly to clear
  assert.deepEqual(
    evaluateTrafficNightLightGrade(19.05, null),
    evaluateTrafficNightLightGrade(19.05, 'clear'),
  );
});

test('traffic system integrates night light grade across time modes, blue hour, and rain without adding draw calls or PointLight', t => {
  const { root, traffic } = trafficFixture(t);
  const cameraWorld = { x: 4000, z: 4100 };
  const lightsMesh = root.getObjectByName('traffic-lights');
  assert.ok(lightsMesh && lightsMesh.isInstancedMesh);

  // Daytime: lights hidden, 0 emissive, 2 draw calls
  traffic.setTime('day');
  traffic.sync({ cameraWorld, weather: 'clear' });
  assert.equal(lightsMesh.visible, false);
  assert.equal(lightsMesh.material.emissiveIntensity, 0);
  assert.equal(traffic.evidence().drawCalls, 2);
  assert.equal(traffic.evidence().nightLightGrade.headlightGlow, 0);

  // Blue hour 19.05h via setLightingSample: warm-white headlight + crimson taillight
  traffic.setLightingSample({ time: 'night', hour: 19.05, weather: 'clear', glow: { traffic: 0.92 } });
  traffic.sync({ cameraWorld, weather: 'clear' });
  assert.equal(lightsMesh.visible, true);
  assert.equal(traffic.evidence().drawCalls, 4);
  const blueEmissive = lightsMesh.material.emissiveIntensity;
  assert.ok(blueEmissive > 0.85 && blueEmissive <= 1.25);

  const headCol = new THREE.Color();
  const tailCol = new THREE.Color();
  lightsMesh.getColorAt(0, headCol);
  lightsMesh.getColorAt(1, tailCol);
  assert.ok(
    headCol.r > 0.9 && headCol.g > 0.75 && headCol.b > 0.4 && headCol.r >= headCol.g && headCol.g > headCol.b,
    'headlight should be warm-white in linear-sRGB',
  );
  assert.ok(tailCol.r > tailCol.g * 2 && tailCol.r > tailCol.b * 2, 'taillight should be vivid crimson');

  // Rain boosts emissive recognition without adding draw calls
  traffic.sync({ cameraWorld, weather: 'rain' });
  assert.ok(lightsMesh.material.emissiveIntensity > blueEmissive);
  assert.ok(lightsMesh.material.emissiveIntensity <= 1.25);
  assert.equal(traffic.evidence().drawCalls, 4);

  // Legacy mode-only call without hour remains compatible
  traffic.setTime('sunset');
  traffic.sync({ cameraWorld, weather: 'clear' });
  assert.equal(lightsMesh.visible, true);
  assert.ok(lightsMesh.material.emissiveIntensity > 0);
  assert.equal(traffic.evidence().drawCalls, 4);

  // Zero PointLight in scene graph
  let pointLights = 0;
  root.traverse(obj => {
    if (obj.isPointLight) pointLights++;
  });
  assert.equal(pointLights, 0);
});

test('traffic-system.mjs source audit confirms zero PointLight and zero requestAnimationFrame', () => {
  const src = readFileSync(resolve(import.meta.dirname, '../src/traffic-system.mjs'), 'utf8');
  assert.equal(/\bPointLight\b/.test(src), false, 'traffic-system.mjs must not construct PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(src), false, 'traffic-system.mjs must not call requestAnimationFrame');
});
