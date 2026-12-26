import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { collectStreetInteractionCandidates, selectPrimaryStreetCandidate as select } from '../src/nearby-interaction.mjs';

const { spots } = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const tea = spots.find(s => s.id === 'wuyi-tea');
const bench = spots.find(s => s.id === 'dufu-bench');
const from = { x: 0, y: 0, z: 0 };
const collect = streetSpots => collectStreetInteractionCandidates({ from, streetSpots });
// Reposition catalog objects at equal range for controlled camera sweeps.
const pair = (left, right) => collect([
  { ...left, x: -0.6, y: 0, z: -3 },
  { ...right, x: 0.6, y: 0, z: -3 },
]);

for (const [label, left, right] of [
  ['茶摊和长椅', tea, bench],
  ['模拟地铁口和商场入口（仅验证排序器）',
    { id: 'metro', interactionKind: 'metro-entry' }, { id: 'mall', interactionKind: 'venue-enter' }],
]) {
  test(label + '等距时转向任一目标能切换主动作', () => {
    const list = pair(left, right);
    assert.equal(list.length, 2);
    for (const target of list) {
      const previousId = list.find(c => c !== target).id;
      assert.equal(select(list, { previousId, viewDir: { x: target.dx, z: target.dz } }), target);
    }
  });
}

test('临界角度左右抖动保留原目标，明确转向后保持新目标', () => {
  const list = pair(tea, bench);
  for (const held of list) {
    for (const x of [-0.02, 0.02, -0.01, 0.01]) {
      assert.equal(select(list, { previousId: held.id, viewDir: { x, z: -1 } }), held);
    }
  }
});

test('镜头侧后方仍可按 id 访问，原有距离、楼层及可达性限制不变', () => {
  const list = collectStreetInteractionCandidates({ from, streetSpots: [
    { ...tea, x: -2, y: 0, z: 0 }, { ...bench, x: 2, y: 0, z: 0 },
    ...['far', 'up', 'blocked'].map(id => ({ ...tea, id, x: id === 'far' ? 6 : 1, y: id === 'up' ? 2 : 0, z: 0 })),
  ], canReach: spot => spot.id !== 'blocked' });
  assert.equal(select(list, { viewDir: { x: 1, z: 0 } }).id, bench.id);
  assert.equal(list.length, 2);
  assert.equal(list.find(c => c.id === tea.id).interactionKind, 'tea-kiosk');
});

test('无相机、垂直或无效视线保留旧顺序与 0.45 米滞回边界', () => {
  const [a, b] = pair(tea, bench);
  for (const viewDir of [undefined, { x: 0, z: 0 }, { x: NaN, z: -1 }]) {
    for (const score of [0.449, 0.45]) {
      const list = [{ ...a, score: 0 }, { ...b, score }];
      assert.equal(select(list, { viewDir, previousId: b.id }), list[score < 0.45 ? 1 : 0]);
    }
  }
  const list = collect([{ ...tea, x: 0, y: 0, z: -3 }, { ...bench, x: 2.5, y: 0, z: 0 }]);
  assert.equal(select(list).id, tea.id);
});
