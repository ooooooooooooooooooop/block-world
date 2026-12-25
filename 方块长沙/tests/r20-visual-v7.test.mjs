import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMiniPois, paintMiniIcon } from '../src/r20-mini-icons.mjs';

const world = { x: 0, z: 8 };
test('empty input and missing or invalid coordinates create no markers', () => {
  assert.deepEqual(mergeMiniPois().pois, []);
  assert.deepEqual(mergeMiniPois(null, [null, { id: 'x' }, { id: 'y', world: { x: NaN, z: 1 } }]).pois, []);
});

test('same ID or explicit anchor preserves the first POI and normalizes tracking before filtering', () => {
  const base = Object.freeze({ id: 'wuyi-tea', world, discovered: false, aliases: ['茶'], name: '茶' });
  const { pois, aliases, resolveTrackedId } = mergeMiniPois([base], [
    { id: 'street:wuyi-tea', streetAnchorId: base.id, kind: 'tea', discovered: true, world: { x: 9, z: 1 } },
    { id: 'street:wuyi-tea', world },
    { id: 'other', name: '茶', world },
  ]);
  assert.deepEqual(pois, [{ ...base, kind: 'tea' }, { id: 'other', name: '茶', world }]);
  assert.equal(aliases.get('street:wuyi-tea'), base.id);
  assert.equal(pois.find(p => p.id === resolveTrackedId('street:wuyi-tea')), pois[0]);
  for (const id of [null, '茶', 'other', base.id]) assert.equal(resolveTrackedId(id), id);
});

test('a later anchor link joins earlier groups without retaining stale tracking targets', () => {
  const merged = mergeMiniPois([{ id: 'poi', anchorId: 'a', world }, { id: 'second', world }], [
    { id: 'second', streetAnchorId: 'a', world, kind: 'bike-dock' },
  ]);
  assert.equal(merged.pois.length, 1);
  assert.equal(merged.pois[0].kind, 'bike-dock');
  for (const id of ['second', 'a']) assert.equal(merged.resolveTrackedId(id), 'poi');
});

function draw(poi, discovered = false) {
  const calls = [];
  const ctx = {};
  for (const op of ['save', 'restore', 'translate', 'beginPath', 'arc', 'rect', 'moveTo', 'lineTo',
    'closePath', 'fill', 'stroke']) {
    ctx[op] = (...args) => calls.push([op, ...args]);
  }
  ctx.fill = () => calls.push(['fill', ctx.fillStyle]);
  paintMiniIcon(ctx, { poi, x: 17, y: 23 }, discovered);
  assert.deepEqual(calls.slice(0, 2), [['save'], ['translate', 17, 23]]);
  assert.deepEqual(calls.filter(([op]) => op === 'save' || op === 'restore'), [['save'], ['restore']]);
  assert.deepEqual(calls.at(-1), ['restore']);
  assert.deepEqual(calls.find(([op]) => op === 'fill'), ['fill', discovered ? '#f3cb68' : '#f5edda']);
  return calls;
}

test('vector paths distinguish tea, skewer, wheels, electric deck, hook, generic and unknown', () => {
  const paths = ['tea', 'tofu', 'bike-dock', 'scooter-dock', 'river-fishing', 'neon', 'unknown']
    .map(kind => draw({ kind }));
  assert.equal(new Set(paths.map(path => JSON.stringify(path))).size, 7);
  assert.deepEqual(paths.map(path => path.filter(([op]) => op === 'arc').length), [1, 3, 3, 1, 3, 1, 0]);
  assert.deepEqual(paths.map(path => path.filter(([op]) => op === 'stroke').length), [2, 2, 2, 2, 2, 2, 1]);
  assert.deepEqual(draw({ kind: 'noodles' }), paths[1]);
  assert.deepEqual(draw({ category: '城市地标' }), paths[5]);
  assert.deepEqual(draw({ name: '共享单车' }, true).find(([op]) => op === 'rect'), ['rect', -2.5, -2.5, 5, 5]);
  assert.deepEqual(draw({ kind: 'tea' }, true)[3], ['arc', 0, 0, 5.5, 0, Math.PI * 2]);
});

test('fish sales and tackle alone never imply fishing, a dual-service fishing spot retains its hook', () => {
  const market = { kind: 'river', name: '钓点', serviceCapabilities: ['fish-market', 'tackle-shop'] };
  assert.deepEqual(draw(market), draw({ kind: 'fish-market' }));
  const hook = draw({ kind: 'fishing-spot' });
  assert.notDeepEqual(draw(market), hook);
  assert.deepEqual(draw({ ...market, serviceCapabilities: ['fishing', 'fish-market'] }), hook);
  assert.deepEqual(draw({ kind: 'river', interactionKind: 'river-fishing' }), hook);
});

test('a failed draw restores the caller canvas state', () => {
  let depth = 0;
  const ctx = { save() { depth++; }, restore() { depth--; }, translate() { throw Error('draw failed'); } };
  assert.throws(() => paintMiniIcon(ctx, { poi: {}, x: 1, y: 1 }), /draw failed/);
  assert.equal(depth, 0);
});
