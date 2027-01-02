import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SURFACE_METRO_EXITS, buildMetroExitIndex, surfaceMetroExitById } from '../src/wuyi-metro-exits.mjs';
import { layoutMetroMarkers } from '../src/metro-map-layer.mjs';

const legacyLookup = id => SURFACE_METRO_EXITS.find(entry => entry.id === id) ?? null;
// Same math as app-map.mjs buildHitRect(cx, cy) with the default 44px touch size;
// app-map.mjs itself needs `three` and is covered by the static check below.
const hitRectAt = (cx, cy) => ({ x: cx - 22, y: cy - 22, width: 44, height: 44 });

test('static index resolves first, last, unknown and every real exit to the same object', () => {
  assert.deepEqual(SURFACE_METRO_EXITS.map(exit => exit.id), ['1', '2', '4', '8', '5', '7']);
  assert.ok(Object.isFrozen(SURFACE_METRO_EXITS));
  assert.equal(surfaceMetroExitById('1'), SURFACE_METRO_EXITS[0]);        // first
  assert.equal(surfaceMetroExitById('7'), SURFACE_METRO_EXITS.at(-1));    // last
  for (const exit of SURFACE_METRO_EXITS) {
    assert.ok(Object.isFrozen(exit));
    assert.equal(surfaceMetroExitById(exit.id), exit); // identity, not a copy
  }
  for (const missing of ['999', 'unknown', '', ' 1', 1, null, undefined, {}, Symbol('id')]) {
    assert.equal(surfaceMetroExitById(missing), null, `expected null for ${String(missing)}`);
    assert.equal(surfaceMetroExitById(missing), legacyLookup(missing));
  }
  // Exhaustive comparison against the legacy linear lookup.
  for (const probe of [...SURFACE_METRO_EXITS.map(e => e.id), '0', '3', '6', '11', '1.0']) {
    assert.equal(surfaceMetroExitById(probe), legacyLookup(probe), probe);
  }
});

test('duplicate ids keep the first entry and falsy entries are ignored', () => {
  const first = { id: '1', label: 'first' };
  const second = { id: '1', label: 'second' };
  const two = { id: '2', label: 'two' };
  const zero = { id: 0, label: 'zero' };
  const blank = { id: '', label: 'blank' };
  const index = buildMetroExitIndex([null, undefined, first, two, second, first, zero, blank, { id: 0, label: 'zero-2' }]);
  assert.ok(index instanceof Map);
  assert.equal(index.size, 4);
  assert.equal(index.get('1'), first);
  assert.notEqual(index.get('1'), second);
  assert.equal(index.get('2'), two);
  assert.equal(index.get(0), zero);
  assert.equal(index.get(''), blank);
  assert.equal(index.get('missing'), undefined);
  assert.deepEqual([...index.keys()], ['1', '2', 0, '']);
  // Building the index never mutates the source list or its entries.
  assert.equal(first.label, 'first');
  assert.equal(second.label, 'second');
});

test('real layouts pick the same first exit for clustered and individual markers', () => {
  const transform = scale => (x, z) => [(x + 3000) * scale + 20, (z - 80) * scale + 20];
  const dimensions = { width: 400, height: 200 };
  const far = layoutMetroMarkers(SURFACE_METRO_EXITS, { ...dimensions, project: transform(0.03) });
  assert.equal(far.length, 1);
  assert.deepEqual(far[0].exitIds, ['1', '2', '4', '5', '7', '8']); // aggregated marker
  assert.equal(surfaceMetroExitById(far[0].exitIds[0]), SURFACE_METRO_EXITS[0]);
  assert.equal(surfaceMetroExitById(far[0].exitIds[0]), legacyLookup(far[0].exitIds[0]));

  const near = layoutMetroMarkers(SURFACE_METRO_EXITS, { ...dimensions, project: transform(1) });
  assert.equal(near.length, 6);
  const hitsIndexed = near.map(marker => {
    const exit = surfaceMetroExitById(marker.exitIds[0]);
    return { ...marker, exit, hitRect: hitRectAt(marker.rect.x + marker.rect.width / 2, marker.rect.y + marker.rect.height / 2) };
  });
  const hitsLegacy = near.map(marker => {
    const exit = legacyLookup(marker.exitIds[0]);
    return { ...marker, exit, hitRect: hitRectAt(marker.rect.x + marker.rect.width / 2, marker.rect.y + marker.rect.height / 2) };
  });
  // Same hit objects, same exit references, same draw order and rectangles.
  assert.deepEqual(hitsIndexed, hitsLegacy);
  for (let i = 0; i < near.length; i += 1) {
    assert.equal(hitsIndexed[i].exit, hitsLegacy[i].exit);
    assert.equal(hitsIndexed[i].exit.id, near[i].exitIds[0]);
    assert.equal(hitsIndexed[i].exit, SURFACE_METRO_EXITS.find(entry => entry.id === near[i].exitIds[0]));
    assert.deepEqual(hitsIndexed[i].rect, near[i].rect);
  }
});

test('app-map resolves surface exits through the static index, not a per-marker scan', () => {
  const source = readFileSync(new URL('../src/app-map.mjs', import.meta.url), 'utf8');
  assert.match(source, /import\s*\{[^}]*\bsurfaceMetroExitById\b[^}]*\}\s*from\s*'\.\/wuyi-metro-exits\.mjs'/);
  assert.match(source, /surfaceMetroExitById\(marker\.exitIds\[0\]\)/);
  assert.doesNotMatch(source, /SURFACE_METRO_EXITS\.find\(/);
  assert.match(source, /layoutMetroMarkers\(SURFACE_METRO_EXITS/);

  // The underground `exits` array is still per-frame dynamic and keeps its linear lookup.
  assert.match(source, /const exit=underground\.exits\.find\(item=>item\.id===marker\.id\)/);
});
