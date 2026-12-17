import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createCityContext, encodeCityAssetContent, loadCityPack } from '../src/city-context.mjs';

const [sharedCatalog, changsha, demo] = await Promise.all([
  readFile(new URL('../shared-assets/catalog.json', import.meta.url), 'utf8').then(JSON.parse),
  ...['changsha', '_template'].map(name => loadCityPack(fileURLToPath(new URL('../cities/' + name, import.meta.url)))),
]);
const wheelId = 'vehicle/wheel-standard';
const sedanId = 'vehicle/sedan-chassis';
const updated = structuredClone(sharedCatalog);
const wheel = updated.assets.find(asset => asset.id === wheelId);
const sedan = updated.assets.find(asset => asset.id === sedanId);

wheel.content.treadWidthMm += 10;
sedan.content.roof.widthMm += 40;
sedan.livery = ['#6956ad', '#e6e3f0'];
sedan.decals = ['PUBLIC TAXI'];
for (const asset of [wheel, sedan]) {
  const bytes = encodeCityAssetContent(asset.content);
  asset.sha256 = createHash('sha256').update(bytes).digest('hex');
  asset.bytes = bytes.length;
}

for (const pack of [changsha, demo]) {
  const before = createCityContext({ ...pack, sharedCatalog });
  const after = createCityContext({ ...pack, sharedCatalog: updated });
  const oldWheel = before.resolveAsset(wheelId);
  const newWheel = after.resolveAsset(wheelId);
  assert.notEqual(oldWheel.sha256, newWheel.sha256);
  assert.equal(newWheel.sha256, wheel.sha256);
  assert.equal(newWheel.content.treadWidthMm, wheel.content.treadWidthMm);
  const oldSedan = before.resolveAsset(sedanId);
  const newSedan = after.resolveAsset(sedanId);
  assert.notEqual(oldSedan.sha256, newSedan.sha256);
  assert.equal(newSedan.sha256, sedan.sha256);
  assert.equal(newSedan.content.roof.widthMm, sedan.content.roof.widthMm);
  if (pack === changsha) {
    for (const variant of [undefined, 'green-white']) {
      const oldPaint = before.resolveAsset(sedanId, variant);
      const newPaint = after.resolveAsset(sedanId, variant);
      assert.deepEqual(newPaint.livery, oldPaint.livery);
      assert.deepEqual(newPaint.decals, oldPaint.decals);
    }
  } else {
    assert.deepEqual(newSedan.livery, sedan.livery);
    assert.deepEqual(newSedan.decals, sedan.decals);
  }
  assert.equal(after.packHash, before.packHash);
  assert.equal(after.networkHash, before.networkHash);
  console.log(pack.cityManifest.id + ': inherited wheel and sedan, unchanged packHash=' + after.packHash);
}
console.log('Shared update inherited by both packs. Changsha livery and decals remained local.');
