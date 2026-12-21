import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compoundSitesForEntry,
  ensureScenicCompoundsLoaded,
} from '../src/scenic-compounds.mjs';
import {regionContains} from '../src/surface-openings.mjs';

test('academy-hexi elevated center roof has grounded supporting columns under its footprint', async () => {
  await ensureScenicCompoundsLoaded();
  const sites = compoundSitesForEntry({
    key: '-7_1',
    originX: -7168,
    originZ: 1024,
    terrain: {size: 1024},
  });
  const hexi = sites.find(s => s.id === 'academy-hexi');
  assert.ok(hexi, 'academy-hexi should be returned for chunk -7_1');

  const centerRoof = hexi.roofs[1];
  assert.ok(centerRoof, 'academy-hexi center roof should exist');

  const supporting = hexi.columns.filter(col =>
    regionContains(centerRoof.region, col.point[0], col.point[1]) &&
    col.from <= hexi.baseY + 1e-6 &&
    col.to >= centerRoof.from - 1e-6 &&
    col.radius > 0
  );

  assert.equal(hexi.columns.length, 12, '8 original outer columns + 4 inner center-roof columns');
  assert.equal(supporting.length, 4, 'center roof should be supported by 4 grounded corner columns');
});
