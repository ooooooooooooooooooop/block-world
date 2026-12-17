import { resolvePython } from './helpers/python.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'lib', 'texture-catalog.json'), 'utf8'));
const ORIGINAL_48 = [
  'unknown-ground', 'unknown-upper', 'unknown-roof',
  'residential-ground', 'residential-roof',
  'house-ground', 'house-upper', 'house-roof',
  'commercial-ground', 'residential-upper', 'commercial-upper', 'commercial-roof',
  'office-ground', 'office-upper', 'office-roof',
  'civic-ground', 'civic-upper', 'civic-roof',
  'industrial-ground', 'industrial-upper', 'industrial-roof',
  'shelter-ground', 'shelter-upper', 'shelter-roof',
  'unknown-v1-ground', 'unknown-v1-upper', 'unknown-v1-roof',
  'unknown-v2-ground', 'unknown-v2-upper', 'unknown-v2-roof',
  'unknown-v3-ground', 'unknown-v3-upper', 'unknown-v3-roof',
  'residential-v1-ground', 'residential-v1-upper', 'residential-v1-roof',
  'residential-v2-ground', 'residential-v2-upper', 'residential-v2-roof',
  'commercial-v1-ground', 'commercial-v1-upper', 'commercial-v1-roof',
  'commercial-v2-ground', 'commercial-v2-upper', 'commercial-v2-roof',
  'civic-v1-ground', 'civic-v1-upper', 'civic-v1-roof',
].map((key) => `facade/${key}`);

test('pack5 清册精确包含 96 立面、20 表面、12 夜景且前 48 槽顺序不变', () => {
  assert.equal(catalog.facades.length, 96);
  assert.equal(catalog.surfaces.length, 20);
  assert.equal(catalog.nightFacades.length, 12);
  assert.deepEqual(catalog.facades.slice(0, 48).map((slot) => slot.slotKey), ORIGINAL_48);
  const keys = [...catalog.facades, ...catalog.surfaces, ...catalog.nightFacades].map((slot) => slot.slotKey);
  assert.equal(new Set(keys).size, 128);
  for (const slot of catalog.facades) {
    assert.ok(['low', 'mid', 'high', 'any'].includes(slot.heightBand), slot.slotKey);
    assert.equal(slot.tileIndex, slot.profileIndex * 3 + slot.zone, slot.slotKey);
    assert.ok(slot.prompt.length > 80, slot.slotKey);
    if (slot.tileIndex >= 48) assert.match(slot.prompt, /no text/i, slot.slotKey);
  }
  for (let profileIndex = 0; profileIndex < 32; profileIndex += 1) {
    const triplet = catalog.facades.filter((slot) => slot.profileIndex === profileIndex);
    assert.equal(triplet.length, 3);
    assert.deepEqual(triplet.map((slot) => slot.zone).sort(), [0, 1, 2]);
  }
  assert.deepEqual(catalog.nightFacades.map((slot) => slot.tileIndex), Array.from({ length: 12 }, (_, index) => 96 + index));
});

test('generate-textures 离线估算支持 Magpie、only-missing、kind 与 slot-range', () => {
  const result = spawnSync(process.execPath, [
    'scripts/generate-textures.mjs', '--estimate', '--backend', 'magpie', '--tier', 'top',
    '--kind', 'facades', '--slot-range', '48-95', '--only-missing', '--candidates', '1',
  ], {
    cwd: ROOT, encoding: 'utf8', timeout: 30_000,
    env: { ...process.env, OPENAI_API_KEY: '', NO_PROXY: '*', HTTP_PROXY: '', HTTPS_PROXY: '' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /后端：magpie/);
  assert.match(result.stdout, /模型：codex\/gpt-image-2/);
  assert.match(result.stdout, /选中 48 槽（含夜景参考 0）/);
  assert.match(result.stdout, /包5新增立面：清册 48 槽，本次选中 48 槽/);
  assert.match(result.stdout, /夜景参考：清册 12 槽，本次选中 0 槽/);
  assert.match(result.stdout, /top\s+96\s+20\s+116/);
});

test('Pillow 96 槽与夜景图集自检通过且不污染生产资产', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const manifest = path.join(ROOT, 'data', 'texture-manifest.json');
  const packed = path.join(ROOT, 'assets', 'textures', 'packed');
  const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  const before = {
    manifest: digest(manifest),
    packed: Object.fromEntries(readdirSync(packed).map((name) => [name, digest(path.join(packed, name))])),
  };
  const result = spawnSync(python, ['scripts/pixelize_textures.py', '--self-test'], {
    cwd: ROOT, encoding: 'utf8', timeout: 120_000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /pack5 self-test:.*全部通过/);
  assert.equal(digest(manifest), before.manifest);
  assert.deepEqual(Object.fromEntries(readdirSync(packed).map((name) => [name, digest(path.join(packed, name))])), before.packed);
});
