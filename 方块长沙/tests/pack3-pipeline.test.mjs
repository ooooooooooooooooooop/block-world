import { resolvePython } from './helpers/python.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILDING_ASSETS } from '../src/building-assets.mjs';
import { surfacePixels } from '../src/pixel-surfaces.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'lib', 'texture-catalog.json'), 'utf8'));
const allSlots = [...catalog.facades, ...catalog.surfaces];

test('pack3 清册兼容包5的 96 立面、20 表面且键唯一', () => {
  assert.equal(catalog.facades.length, 96);
  assert.equal(catalog.surfaces.length, 20);
  assert.equal(new Set(allSlots.map((slot) => slot.slotKey)).size, 116);
  assert.deepEqual(catalog.pilotSlots, ['facade/commercial-ground', 'facade/residential-upper', 'surfaces/roof-tile']);
  for (const key of catalog.pilotSlots) assert.ok(allSlots.some((slot) => slot.slotKey === key));
  for (const slot of allSlots) {
    assert.ok(slot.prompt.length > 80);
    assert.ok(Array.isArray(slot.candidateHints));
    assert.ok(slot.candidateHints.length >= 2 && slot.candidateHints.length <= 3);
  }
});

test('基础立面 24 槽与 BUILDING_ASSETS.profiles 0..7 对齐', () => {
  const base = catalog.facades.filter((slot) => slot.tier === 1);
  assert.equal(base.length, 24);
  for (const [family, profile] of Object.entries(BUILDING_ASSETS.profiles)) {
    for (let zone = 0; zone < 3; zone += 1) {
      const slot = base.find((item) => item.family === family && item.zone === zone);
      assert.ok(slot, `${family} zone ${zone}`);
      assert.equal(slot.profileIndex, profile.index);
      assert.equal(slot.tileIndex, profile.index * 3 + zone);
      assert.equal(slot.baseFamily, family);
      assert.equal(slot.width, 64);
      assert.equal(slot.height, 64);
    }
  }
  const variants = catalog.facades.filter((slot) => slot.tier === 2);
  assert.equal(variants.length, 24);
  for (let profileIndex = 8; profileIndex < 16; profileIndex += 1) {
    const triplet = variants.filter((slot) => slot.profileIndex === profileIndex);
    assert.equal(triplet.length, 3);
    assert.deepEqual(triplet.map((slot) => slot.zone).sort(), [0, 1, 2]);
    assert.equal(new Set(triplet.map((slot) => slot.variantId)).size, 1);
    assert.ok(triplet.every((slot) => Object.hasOwn(BUILDING_ASSETS.profiles, slot.baseFamily)));
  }
});

test('20 个表面尺寸和 repeatMetres 与 pixel-surfaces SPECS 对齐', () => {
  assert.equal(catalog.surfaces.filter((slot) => slot.tier === 1).length, 16);
  assert.equal(catalog.surfaces.filter((slot) => slot.tier === 3).length, 4);
  for (const slot of catalog.surfaces) {
    // wood 是本包新增槽；其余 19 槽必须逐项匹配现有生产 SPECS。
    const spec = slot.family === 'wood' ? { size: 64, repeatMetres: 2 } : surfacePixels(slot.family);
    assert.equal(slot.width, spec.size, slot.slotKey);
    assert.equal(slot.height, spec.size, slot.slotKey);
    assert.equal(slot.repeatMetres, spec.repeatMetres, slot.slotKey);
  }
});

test('generate-textures --estimate --tier recommended 纯离线执行成功', () => {
  const result = spawnSync(process.execPath, ['scripts/generate-textures.mjs', '--estimate', '--tier', 'recommended'], {
    cwd: ROOT, encoding: 'utf8', timeout: 30_000,
    env: { ...process.env, OPENAI_API_KEY: '', NO_PROXY: '*', HTTP_PROXY: '', HTTPS_PROXY: '' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /base\s+24\s+16\s+40/);
  assert.match(result.stdout, /recommended\s+48\s+16\s+64/);
});

test('Pillow 像素化流水线 --self-test 离线执行成功', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const result = spawnSync(python, ['scripts/pixelize_textures.py', '--self-test'], {
    cwd: ROOT, encoding: 'utf8', timeout: 120_000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /全部通过/);
});
