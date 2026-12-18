import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  FIREWORKS_QUALITY_PRESETS,
  JUZIZHOU_FIREWORK_PALETTES,
  createJuzizhouFireworks,
  sampleFireworkSparkProfile,
} from '../src/juzizhou-fireworks.mjs';

test('JUZIZHOU_FIREWORK_PALETTES exposes 4 frozen two-tone curated Changsha palettes', () => {
  assert.ok(Object.isFrozen(JUZIZHOU_FIREWORK_PALETTES));
  const expectedKeys = [
    'changsha_warm_gold_chrysanthemum',
    'xiangjiang_vermilion_peony',
    'guojin_purple_gold_ring',
    'emerald_willow',
  ];
  assert.deepEqual(Object.keys(JUZIZHOU_FIREWORK_PALETTES), expectedKeys);

  const expectedLabels = ['长沙暖金菊', '湘江朱红牡丹', '国金紫金星环', '翡翠垂柳'];
  const actualLabels = expectedKeys.map(k => JUZIZHOU_FIREWORK_PALETTES[k].labelZh);
  assert.deepEqual(actualLabels, expectedLabels);

  for (const key of expectedKeys) {
    const pal = JUZIZHOU_FIREWORK_PALETTES[key];
    assert.ok(Object.isFrozen(pal));
    assert.equal(pal.key, key);
    assert.equal(pal.provenance, 'authored-local');
    assert.equal(pal.sourceUrl, null);
    assert.ok(Number.isFinite(pal.hdrPeak) && pal.hdrPeak > 0 && pal.hdrPeak <= 3.8);

    for (const vecKey of ['primaryRgb', 'secondaryRgb', 'rgb', 'emberRgb']) {
      const vec = pal[vecKey];
      assert.ok(Array.isArray(vec) && vec.length === 3 && Object.isFrozen(vec));
      for (const ch of vec) {
        assert.ok(Number.isFinite(ch) && ch >= 0 && ch <= 1);
      }
    }

    // Two-tone gradient must have distinct primary and secondary colors
    const diff = Math.abs(pal.primaryRgb[0] - pal.secondaryRgb[0])
      + Math.abs(pal.primaryRgb[1] - pal.secondaryRgb[1])
      + Math.abs(pal.primaryRgb[2] - pal.secondaryRgb[2]);
    assert.ok(diff > 0.25, `${key} should have distinct primary and secondary gradient colors`);
  }
});

test('sampleFireworkSparkProfile models ascent, bloom, and willow trail curves with strict finite bounds', () => {
  const kinds = ['ascent', 'chrysanthemum', 'peony', 'saturn_ring', 'willow', 'waterfall', 'normal'];
  const sampleAges = [0, 0.05, 0.12, 0.25, 0.5, 0.65, 0.85, 1];

  for (const kind of kinds) {
    for (const age of sampleAges) {
      const p = sampleFireworkSparkProfile(age, kind);
      for (const field of ['brightness', 'sizeScale', 'trailScale', 'hotMix', 'secondaryMix', 'emberMix']) {
        assert.ok(Number.isFinite(p[field]), `${kind}@${age}.${field} must be finite`);
      }
      assert.ok(p.brightness >= 0 && p.brightness <= 1.15);
      assert.ok(p.sizeScale >= 0.25 && p.sizeScale <= 1.45);
      assert.ok(p.trailScale >= 0.35 && p.trailScale <= 1.85);
      assert.ok(p.hotMix >= 0 && p.hotMix <= 1);
      assert.ok(p.secondaryMix >= 0 && p.secondaryMix <= 1);
      assert.ok(p.emberMix >= 0 && p.emberMix <= 1);
    }

    const start = sampleFireworkSparkProfile(0, kind);
    const end = sampleFireworkSparkProfile(1, kind);
    assert.ok(start.brightness > 0.5, `${kind} should ignite brightly at age 0`);
    assert.equal(start.hotMix, 1, `${kind} should start hot at age 0`);
    assert.equal(end.brightness, 0, `${kind} must decay to 0 brightness at age 1`);
    assert.equal(end.emberMix, 1, `${kind} must reach full ember at age 1`);
  }

  // Willow golden-thread trail sustains longer brightness and stretch than peony in late mid-flight
  const willowLate = sampleFireworkSparkProfile(0.65, 'willow');
  const peonyLate = sampleFireworkSparkProfile(0.65, 'peony');
  assert.ok(willowLate.brightness > peonyLate.brightness);
  assert.ok(willowLate.trailScale > peonyLate.trailScale);
  assert.ok(willowLate.emberMix > peonyLate.emberMix);

  // Chrysanthemum swells in size during early bloom before tapering
  const chryBloom = sampleFireworkSparkProfile(0.15, 'chrysanthemum');
  const chryTail = sampleFireworkSparkProfile(0.9, 'chrysanthemum');
  assert.ok(chryBloom.sizeScale > chryTail.sizeScale);
});

test('sampleFireworkSparkProfile defends against NaN, Infinity, out-of-range, and invalid kind inputs', () => {
  const badAges = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -10, 42, null, undefined, 'bad', {}];
  const badKinds = [null, undefined, 123, '', 'unknown-shell'];

  for (const age of badAges) {
    for (const kind of badKinds) {
      const p = sampleFireworkSparkProfile(age, kind);
      for (const [k, v] of Object.entries(p)) {
        assert.ok(Number.isFinite(v), `expected finite ${k} for age=${String(age)} kind=${String(kind)}`);
      }
      assert.ok(p.brightness >= 0 && p.brightness <= 1.15);
      assert.ok(p.sizeScale >= 0.25 && p.sizeScale <= 1.45);
      assert.ok(p.trailScale >= 0.35 && p.trailScale <= 1.85);
    }
  }

  // Out-of-range clamping matches endpoints
  assert.deepEqual(sampleFireworkSparkProfile(-0.5, 'willow'), sampleFireworkSparkProfile(0, 'willow'));
  assert.deepEqual(sampleFireworkSparkProfile(2.5, 'willow'), sampleFireworkSparkProfile(1, 'willow'));
});

test('juzizhou-fireworks keeps 0 PointLight, 0 rAF, unchanged DrawCalls/pool cap, and bounded GPU attributes', () => {
  const src = readFileSync(new URL('../src/juzizhou-fireworks.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /PointLight|requestAnimationFrame|setInterval|setTimeout/);

  const fw = createJuzizhouFireworks({ quality: 'medium', seed: 20261218 });
  assert.equal(fw.root.children.length, 2);
  fw.root.traverse(obj => {
    assert.equal(obj instanceof THREE.PointLight, false);
  });

  const startMs = new Date('2026-12-19T20:30:00+08:00').getTime();
  for (let i = 0; i < 160; i++) {
    fw.update(0.05, {
      date: new Date(startMs + i * 50),
      weather: 'clear',
      cameraPosition: { x: -4446.42, y: 31.4, z: 3500.61 },
    });
  }

  const starMesh = fw.root.getObjectByName('juzizhou-fireworks-stars');
  assert.ok(starMesh.count > 0);
  assert.ok(starMesh.count <= FIREWORKS_QUALITY_PRESETS.medium.maxStars);
  assert.equal(fw.root.children.length, 2);

  const colorArr = starMesh.geometry.getAttribute('instanceColor').array;
  const sizeArr = starMesh.geometry.getAttribute('instanceSize').array;
  const trailArr = starMesh.geometry.getAttribute('instanceTrail').array;
  for (let i = 0; i < starMesh.count; i++) {
    assert.ok(Number.isFinite(sizeArr[i]) && sizeArr[i] > 0 && sizeArr[i] <= 6.0);
    assert.ok(Number.isFinite(trailArr[i]) && trailArr[i] > 0 && trailArr[i] <= 6.0);
    for (let c = 0; c < 3; c++) {
      const ch = colorArr[i * 3 + c];
      assert.ok(Number.isFinite(ch) && ch >= 0 && ch <= 4.5);
    }
  }

  fw.dispose();
});
