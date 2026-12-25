import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createCityWeather, ROAD_DRYING_SECONDS } from '../src/city-weather.mjs';

function compileLambert(material) {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.lambert;
  const shader = { vertexShader, fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
}

test('WP-V081-03: 切入 rain 首帧路面渐湿与 rainFade 同步单调递增，不瞬间置 1', (t) => {
  const scene = new THREE.Scene();
  const weather = createCityWeather(scene, { quality: 'medium' });
  const roadMaterial = weather.roadWetness.apply(new THREE.MeshLambertMaterial(), {
    texture: 'asphalt',
    reflections: true,
    uCitySunDirection: { value: new THREE.Vector3(0, 1, 0) },
    uCityNight: { value: 1 },
  });
  t.after(() => {
    weather.dispose();
    roadMaterial.dispose();
  });

  const { uniforms } = compileLambert(roadMaterial);
  assert.equal(weather.roadWetness.wetness, 0);
  assert.equal(uniforms.uRainWetness.value, 0);

  weather.setWeather('rain');
  const firstFrameWetness = weather.roadWetness.wetness;
  const firstFrameEv = weather.evidence();
  assert.ok(firstFrameWetness > 0 && firstFrameWetness < 1, `expected 0 < wetness < 1, got ${firstFrameWetness}`);
  assert.equal(firstFrameWetness, firstFrameEv.rainFade);
  assert.equal(firstFrameEv.rainWetnessRamp, firstFrameEv.rainFade);
  assert.equal(uniforms.uRainWetness.value, firstFrameWetness);

  // 单调递增且逐帧与 rainFade 同步
  let prevWetness = firstFrameWetness;
  for (let i = 0; i < 4; i++) {
    weather.advance(0.08);
    const ev = weather.evidence();
    const cur = weather.roadWetness.wetness;
    assert.ok(cur > prevWetness, `expected monotonic increase: ${cur} > ${prevWetness}`);
    assert.equal(cur, ev.rainFade);
    assert.equal(ev.rainWetnessRamp, cur);
    assert.equal(uniforms.uRainWetness.value, cur);
    prevWetness = cur;
  }

  // 推进总时长 >= 0.45s 后稳定在 1.0
  weather.advance(0.2);
  assert.equal(weather.roadWetness.wetness, 1);
  assert.equal(weather.evidence().rainFade, 1);
  assert.equal(weather.evidence().rainWetnessRamp, 1);
  assert.equal(uniforms.uRainWetness.value, 1);
});

test('WP-V081-03: 稳态切回 clear 遵循 ROAD_DRYING_SECONDS = 24 平滑变干，且半湿切换无跳变', (t) => {
  assert.equal(ROAD_DRYING_SECONDS, 24);
  const scene = new THREE.Scene();
  const weather = createCityWeather(scene, { quality: 'medium' });
  t.after(() => weather.dispose());

  // 稳态全湿后切回 clear
  weather.setWeather('rain');
  weather.advance(0.45);
  assert.equal(weather.roadWetness.wetness, 1);

  weather.setWeather('clear');
  assert.equal(weather.roadWetness.wetness, 1);

  weather.advance(ROAD_DRYING_SECONDS / 2);
  assert.ok(Math.abs(weather.roadWetness.wetness - 0.5) < 1e-9, `expected 0.5 at half dry, got ${weather.roadWetness.wetness}`);

  // 半湿状态重新切回 rain：不向 0.25 倒退跳变，继续单调升至 1
  weather.setWeather('rain');
  const resumed = weather.roadWetness.wetness;
  assert.ok(Math.abs(resumed - 0.5) < 1e-9, `expected wetness >= 0.5 without drop, got ${resumed}`);
  weather.advance(0.15);
  assert.ok(weather.roadWetness.wetness > resumed && weather.roadWetness.wetness < 1);
  weather.advance(0.45);
  assert.equal(weather.roadWetness.wetness, 1);

  // 完整变干回 0
  weather.setWeather('clear');
  weather.advance(ROAD_DRYING_SECONDS);
  assert.equal(weather.roadWetness.wetness, 0);

  // 边界/故障样本：渐湿中途立刻切回 clear，湿度不得反跳至 1.0；非法 dt 被安全忽略
  weather.setWeather('rain');
  const initialWet = weather.roadWetness.wetness;
  assert.ok(initialWet > 0 && initialWet < 1);
  weather.advance(0);
  weather.advance(-1);
  weather.advance(Number.NaN);
  assert.equal(weather.roadWetness.wetness, initialWet);

  weather.setWeather('clear');
  weather.advance(0.5);
  assert.ok(weather.roadWetness.wetness <= initialWet && weather.roadWetness.wetness > 0,
    `expected smooth drying from partial wetness ${initialWet}, got ${weather.roadWetness.wetness}`);
  weather.advance(ROAD_DRYING_SECONDS);
  assert.equal(weather.roadWetness.wetness, 0);
});

test('WP-V081-03: 石板路 paving 反射上限温和放宽且严格低于沥青 asphalt 上限，零新增 PointLight', (t) => {
  const weather = createCityWeather(new THREE.Scene(), { quality: 'high' });
  const paving = weather.roadWetness.apply(new THREE.MeshLambertMaterial(), {
    texture: 'paving',
    uCitySunDirection: { value: new THREE.Vector3(0, 1, 0) },
    uCityNight: { value: 1 },
    uFacadeSkyTop: { value: new THREE.Color(0x0c142b) },
    uFacadeSkyHorizon: { value: new THREE.Color(0x304266) },
  });
  const asphalt = weather.roadWetness.apply(new THREE.MeshLambertMaterial(), {
    texture: 'asphalt',
    uCitySunDirection: { value: new THREE.Vector3(0, 1, 0) },
    uCityNight: { value: 1 },
  });
  t.after(() => {
    weather.dispose();
    paving.dispose();
    asphalt.dispose();
  });

  const pavingShader = compileLambert(paving).fragmentShader;
  const asphaltShader = compileLambert(asphalt).fragmentShader;

  const pavingCapMatch = pavingShader.match(/min\(sheen,\s*vec3\(([0-9.]+)\)\)/);
  const asphaltCapMatch = asphaltShader.match(/min\(sheen,\s*vec3\(([0-9.]+)\)\s*\+\s*0\.24 \* skyPuddle\)/);
  assert.ok(pavingCapMatch, 'paving shader must clamp sheen with min(sheen, vec3(...))');
  assert.ok(asphaltCapMatch, 'asphalt shader must clamp sheen with min(sheen, vec3(...) + 0.24 * skyPuddle)');

  const pavingCap = Number(pavingCapMatch[1]);
  const asphaltCap = Number(asphaltCapMatch[1]);
  assert.ok(pavingCap > 0.30, `paving cap (${pavingCap}) should be gently relaxed above 0.30`);
  assert.ok(pavingCap < asphaltCap, `paving cap (${pavingCap}) must stay strictly below asphalt cap (${asphaltCap})`);
  assert.equal(asphaltCap, 0.38);

  // 零新增 PointLight 静态护栏
  const weatherSrc = readFileSync(new URL('../src/city-weather.mjs', import.meta.url), 'utf8');
  const surfacesSrc = readFileSync(new URL('../src/city-surfaces.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(weatherSrc, /PointLight/);
  assert.doesNotMatch(surfacesSrc, /PointLight/);
});
