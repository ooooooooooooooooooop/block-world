import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {roadJointPatches} from '../src/road-sections.mjs';
import {sampleTerrain} from '../src/world.mjs';
import {greenwayUnderpassFixture, sweepUrbanUnderpasses, urbanR179Recovered, recoveredAfterR178} from './helpers/greenway-underpass.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const {constraints} = read('../data/bridge-elevations.json');
const graph = read('../data/graph.json');
const nodes = new Map(graph.nodes.map(node => [node[0], node]));
const {groups} = read('../../研究资料/artifacts/clearance-r179/verification.json');
const adopted = groups.filter(group => group.decision === 'adopted');

test('R179 anchor sources match the shared frozen fixture', () => {
  const frozen=read('./fixtures/r182-frozen-anchors.json');
  assert.deepEqual(adopted.flatMap(group=>group.frozenAnchors.map(node=>node[0])),frozen.r179Ids);
  const frozenNodes=new Map(frozen.nodes.map(node=>[node[0],node]));
  for(const node of adopted.flatMap(group=>group.frozenAnchors))assert.deepEqual(frozenNodes.get(node[0]),node);
});

test('R179 preserves the catalogue geometry and every R177/R178 pass', () => {
  const fields = ['upper', 'lower', 'x', 'z', 'station', 'lowerStation', 'clearance'];
  const identity = Buffer.alloc(constraints.length * fields.length * 8);
  const preserved = [];
  const recovered = new Set(adopted.flatMap(group => group.failedIndices));
  assert.deepEqual(recovered, urbanR179Recovered);
  assert.equal(recovered.size, 15);
  for (const [i, row] of constraints.entries()) {
    fields.forEach((field, j) => identity.writeDoubleLE(row[field], (i * fields.length + j) * 8));
    if (recovered.has(i)) assert.ok(row.passed && row.adoptedDeckY >= row.requiredDeckY - 1e-6, `sample ${i}`);
    else if (row.passed && !recoveredAfterR178(i)) preserved.push(i);
  }
  assert.equal(constraints.length, 18679);
  assert.equal(preserved.length, 16233);
  assert.equal(sha(identity), '93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(sha(preserved.join('\n')), '41f29db16daced38475e44109a176e49ed9554ed311fde14dcf07ccfb62d44b3');
});

test('R179 preserves the native graph topology and horizontal coordinates', () => {
  assert.equal(graph.nodes.length, 114781);
  assert.equal(graph.edges.length, 126249);
  assert.equal(sha(JSON.stringify(graph.nodes.map(([id, x, , z]) => [id, x, z]))),
    '87966f21b508f6e5b8812e4ea2b977af3794e33846654b15c469c1b36ba0e780');
  assert.equal(sha(JSON.stringify(graph.edges)), 'aa1bcb999fbfae820c5587ffee09eee606a8bcebddab8e337e1f3da4044e71a1');
});

for (const group of groups) {
  test(`R179 released bidirectional actor sweeps for ${group.id}`, t => {
    assert.deepEqual(ACTOR_BODY, {radius: .47, height: 1.82, gap: .05});
    const target = constraints.flatMap((row, i) =>
      row.upper === group.host && group.lowers.includes(row.lower) ? [i] : []);
    assert.deepEqual(target, group.targetIndices);
    assert.ok(group.decision === 'skipped' || target.every(i => constraints[i].passed));
    const released = [];
    for (const [tile, indices] of Object.entries(group.sampleTiles)) {
      const rows = indices.map(i => constraints[i]);
      const lowers = group.lowers.filter(id => rows.some(row => row.lower === id));
      const raw = read(`../data/chunks/${tile}.json`);
      released.push(...sweepUrbanUnderpasses(t, raw, [group.host], lowers, rows).map(row => ({tile, ...row})));
    }
    assert.deepEqual(released, group.staged.sweeps);
    assert.ok(released.length > 0 && released.every(row => row.total > 0 && row.blocked === 0));
  });
}

for (const group of adopted) {
  test(`R179 preserves the native approaches and frozen anchors of ${group.id}`, t => {
    assert.deepEqual(group.staged.joins.map(join => join.approach), group.binding.approachWays);
    for (const {tile, approach, node, point} of group.staged.joins) {
      const raw = read(`../data/chunks/${tile}.json`);
      const entry = greenwayUnderpassFixture(t, raw, new Set([group.host, approach].map(String)));
      for (const id of [group.host, approach]) {
        const road = entry.roads.find(r => r.id === String(id) && r.nativeNodeIds.includes(node));
        const {x, y, z} = road.points[road.nativeNodeIds.indexOf(node)];
        assert.deepEqual([x, y, z], point);
      }
      const native = nodes.get(node).slice(1);
      assert.ok(native.every((value, i) => Math.abs(value - point[i]) <= .00501));
      const patches = roadJointPatches(entry.roads, entry, sampleTerrain);
      t.after(() => patches.forEach(patch => patch.geometry.dispose()));
      assert.ok(patches.some(patch => patch.nativeNodeId === node &&
        patch.roads.includes(String(group.host)) && patch.roads.includes(String(approach))));
    }
    assert.ok(group.frozenAnchors.length >= 2);
    for (const anchor of group.frozenAnchors) assert.deepEqual(nodes.get(anchor[0]), anchor);
  });
}
