import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  CITY_LIGHTING,
  resolveCityLighting,
  createCityLighting,
} from '../src/city-lighting.mjs';

const LEGACY_NIGHT_AMBIENT_HEX = 0x1a2340;

function linearLuma(hex) {
  const { r, g, b } = new THREE.Color(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('WP-R22-CITY-AMBIENT: night.hemi 与天光/地光色板精准对齐且严守红线', () => {
  const { night, sunset } = CITY_LIGHTING;

  assert.equal(night.hemi, 0.26);
  assert.ok(
    night.hemi <= sunset.hemi * 0.5,
    `night.hemi (${night.hemi}) 必须 <= sunset.hemi * 0.5 (${sunset.hemi * 0.5})`,
  );

  assert.equal(night.fill, 0.012);
  assert.ok(
    night.fill <= sunset.fill * 0.5,
    `night.fill (${night.fill}) 必须 <= sunset.fill * 0.5 (${sunset.fill * 0.5})`,
  );

  assert.equal(night.skyLight, 0x2c4268);
  assert.equal(night.groundLight, 0x29334a);

  const legacyLuma = linearLuma(LEGACY_NIGHT_AMBIENT_HEX);
  for (const [label, hex] of [
    ['skyLight', night.skyLight],
    ['groundLight', night.groundLight],
  ]) {
    const color = new THREE.Color(hex);
    assert.ok(
      linearLuma(hex) > legacyLuma,
      `${label} (0x${hex.toString(16)}) 亮度必须高于原 0x1a2340`,
    );
    assert.ok(
      color.b >= color.g && color.g >= color.r,
      `${label} (0x${hex.toString(16)}) 必须保持 b >= g >= r 暗蓝属性`,
    );
  }

  // 其余传统夜景参数保持不变，不扰动阴影基底与对比度断言
  assert.equal(night.exposure, 1.10);
  assert.equal(night.key, 0.15);
  assert.equal(night.azimuthDeg, 55);
  assert.equal(night.elevationDeg, 42);
  assert.equal(night.nightWeight, 1.0);
});

test('WP-R22-CITY-AMBIENT: 传统夜景路径应用精确参数、天气派生安全且零 PointLight', () => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0x000000, 600, 2100);
  const sun = new THREE.DirectionalLight();
  const renderer = { toneMappingExposure: 1 };
  const lighting = createCityLighting(scene, sun, {
    renderer,
    materials: { setEnvironment() {}, setEnvironmentBlend() {} },
    deferEnvironment: true,
  });

  lighting.setTime('night', 'clear');
  const hemi = scene.children.find((obj) => obj.isHemisphereLight);
  const fill = scene.children.find((obj) => obj.isAmbientLight);
  assert.ok(hemi, '必须存在 HemisphereLight');
  assert.ok(fill, '必须存在 AmbientLight');
  assert.equal(hemi.intensity, 0.26);
  assert.equal(hemi.color.getHex(), 0x2c4268);
  assert.equal(hemi.groundColor.getHex(), 0x29334a);
  assert.equal(fill.intensity, 0.012);
  assert.equal(renderer.toneMappingExposure, 1.10);

  let pointLightCount = 0;
  scene.traverse((obj) => {
    if (obj.isPointLight) pointLightCount += 1;
  });
  assert.equal(pointLightCount, 0, '严禁新增任何 PointLight');

  // 边界与天气派生验证
  const mist = resolveCityLighting('night', 'mist');
  const rain = resolveCityLighting('night', 'rain');
  assert.equal(mist.skyLight, 0x2c4268);
  assert.equal(mist.groundLight, 0x29334a);
  assert.equal(rain.skyLight, 0x2c4268);
  assert.equal(rain.groundLight, 0x29334a);
  assert.ok(Math.abs(mist.hemi - 0.26 * 1.02) < 1e-12);
  assert.ok(Math.abs(rain.hemi - 0.26 * 1.55) < 1e-12);
  assert.equal(resolveCityLighting('unknown', 'clear'), undefined);

  lighting.dispose();

  const src = readFileSync(new URL('../src/city-lighting.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bPointLight\b/, 'src/city-lighting.mjs 不得出现 PointLight');
});
