import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  CHANGSHA_NEON_PALETTE,
  NEON_THEMES,
  createNeonTrim,
} from '../src/neon-trim.mjs';

const span = (x, y) => ({ start: [x, y, 200], end: [x + 20, y, 200] });
const makeBuilding = (buildingId, family, x, top = 36) => ({
  buildingId,
  family,
  edges: {
    crown: [span(x, top)],
    bands: [span(x, 10), span(x, top - 10)],
    corners: [[x, top, 200]],
  },
});

test('R22 neon calm: commercial themes prioritize warmAmberGold (>= 50%) and demote ifsMagenta from primary', () => {
  const commercial = NEON_THEMES.commercial;
  assert.ok(Array.isArray(commercial) && commercial.length >= 4);
  const amberPrimaryCount = commercial.filter(
    (theme) => theme.primary === CHANGSHA_NEON_PALETTE.warmAmberGold,
  ).length;
  assert.ok(
    amberPrimaryCount / commercial.length >= 0.5,
    `expected warmAmberGold primary share >= 50%, got ${amberPrimaryCount}/${commercial.length}`,
  );
  for (const theme of commercial) {
    assert.notEqual(
      theme.primary,
      CHANGSHA_NEON_PALETTE.ifsMagenta,
      'ifsMagenta must be demoted from commercial primary to accent/corner',
    );
  }

  const office = NEON_THEMES.office;
  assert.ok(Array.isArray(office) && office.length >= 2);
  for (const theme of office) {
    assert.ok(
      theme.primary === CHANGSHA_NEON_PALETTE.warmAmberGold ||
        theme.primary === CHANGSHA_NEON_PALETTE.xiangjiangCyan,
      'office primary must alternate between warmAmberGold and xiangjiangCyan',
    );
  }
});

test('R22 neon calm: all ordinary building instances clamp peak within [3.5, 7.5], hide at daytime glow=0, and emit 0 PointLight', async () => {
  const root = new THREE.Group();
  root.userData.facadeReliefEdges = [
    makeBuilding('wuyi-shop-01', 'commercial', 100, 34),
    makeBuilding('wuyi-shop-02', 'commercial', 112, 38),
    makeBuilding('wuyi-shop-03', 'commercial', 124, 32),
    makeBuilding('wuyi-shop-04', 'commercial', 136, 40),
    makeBuilding('furong-office-01', 'office', 148, 44),
    makeBuilding('furong-office-02', 'office', 160, 42),
    makeBuilding('furong-office-03', 'office', 172, 46),
  ];

  const trim = createNeonTrim(root, { originX: 100, originZ: 200 });
  assert.ok(trim, 'createNeonTrim should produce a valid batch');

  // Daytime (glow = 0): strictly hidden.
  trim.sync(120, 200, 'high', 0, { hour: 12.0, timeSeconds: 0 });
  assert.equal(trim.mesh.visible, false, 'neon trim must be hidden when daytime glow=0');

  // Night & blue-hour sweep across breathing rhythm and reducedMotion.
  const color = new THREE.Color();
  for (const [hour, timeSeconds, reducedMotion] of [
    [19.0, 0, false],
    [19.0, 2.5, false],
    [21.0, 5.1, false],
    [23.0, 9.7, false],
    [21.0, 3.3, true],
  ]) {
    trim.sync(120, 200, 'high', 1.0, { hour, timeSeconds, reducedMotion });
    assert.equal(trim.mesh.visible, true);
    assert.ok(trim.mesh.count > 0);
    for (let i = 0; i < trim.mesh.count; i++) {
      trim.mesh.getColorAt(i, color);
      const peak = Math.max(color.r, color.g, color.b);
      assert.ok(
        peak >= 3.5 && peak <= 7.5,
        `hour=${hour} t=${timeSeconds} instance ${i} peak=${peak} outside [3.5, 7.5]`,
      );
    }
    trim.updateRhythm(timeSeconds + 1.8, { hour, reducedMotion });
    for (let i = 0; i < trim.mesh.count; i++) {
      trim.mesh.getColorAt(i, color);
      const peak = Math.max(color.r, color.g, color.b);
      assert.ok(
        peak >= 3.5 && peak <= 7.5,
        `post-rhythm hour=${hour} instance ${i} peak=${peak} outside [3.5, 7.5]`,
      );
    }
  }

  // Re-check daytime glow=0 turns mesh back off cleanly.
  trim.sync(120, 200, 'high', 0, { hour: 10.5, timeSeconds: 12 });
  assert.equal(trim.mesh.visible, false);

  // Zero Light / PointLight in scene graph and module source.
  let lightCount = 0;
  root.traverse((node) => {
    if (node.isLight || node.isPointLight) lightCount++;
  });
  assert.equal(lightCount, 0, 'neon-trim scene graph must contain 0 lights');

  const src = await readFile(new URL('../src/neon-trim.mjs', import.meta.url), 'utf8');
  assert.equal(/\bPointLight\b/.test(src), false, 'src/neon-trim.mjs must contain 0 PointLight');

  trim.mesh.geometry.dispose();
  trim.mesh.material.dispose();
});
