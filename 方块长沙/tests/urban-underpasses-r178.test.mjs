import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {sweepUrbanUnderpasses, recoveredAfterR178} from './helpers/greenway-underpass.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const {constraints} = read('../data/bridge-elevations.json');
const {groups, actorBody} = read('../../研究资料/artifacts/clearance-r178/verification.json');
const graphNodes = new Map(read('../data/graph.json').nodes.map(([id, ...point]) => [id, point]));

test('R178 anchor sources match the shared frozen fixture', () => {
  const frozen=read('./fixtures/r182-frozen-anchors.json');
  assert.deepEqual(groups.flatMap(group=>Object.values(group.endpoints).flatMap(
    endpoints=>endpoints.map(({node})=>node))),frozen.r178Ids);
});

test('R178 preserves the catalogue geometry and the complete R177 passing set', () => {
  const fields = ['upper', 'lower', 'x', 'z', 'station', 'lowerStation', 'clearance'];
  const identity = Buffer.alloc(constraints.length * fields.length * 8);
  const passed = [];
  for (const [i, row] of constraints.entries()) {
    fields.forEach((field, j) => identity.writeDoubleLE(row[field], (i * fields.length + j) * 8));
    if (row.passed && !recoveredAfterR178(i)) passed.push(i);
  }
  assert.equal(constraints.length, 18679);
  assert.equal(passed.length, 16233);
  assert.equal(sha(identity), '93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(sha(passed.join('\n')), '41f29db16daced38475e44109a176e49ed9554ed311fde14dcf07ccfb62d44b3');
});

for (const group of groups) {
  test(`R178 reproduces the released bidirectional sweep for ${group.id}`, t => {
    assert.deepEqual(ACTOR_BODY,{...actorBody,radius:.47,height:1.82});
    const raw = read(`../data/chunks/${group.tile}.json`);
    const rows = constraints.filter(row => group.uppers.includes(row.upper) && group.lowers.includes(row.lower));
    const available = new Set(raw.roads.map(road => Number(road.id)));
    for (const [upper, endpoints] of Object.entries(group.endpoints)) {
      for (const {node, incident} of endpoints) {
        const host = raw.roads.find(road => road.id === upper && road.nativeNodeIds.includes(node));
        assert.ok(host?.bridge, `bridge ${upper} endpoint ${node}`);
        const point = host.points[host.nativeNodeIds.indexOf(node)];
        const native = graphNodes.get(node);
        assert.ok(native && point.every((value, i) => Math.abs(value - native[i]) <= .00501));
        const joinedIds = new Set(incident.map(([way]) => String(way)));
        for (const road of raw.roads.filter(road => joinedIds.has(road.id) && road.nativeNodeIds.includes(node))) {
          assert.deepEqual(road.points[road.nativeNodeIds.indexOf(node)], point, `native joint ${road.id}/${node}`);
        }
      }
    }
    const lowerRibbons = group.lowers.filter(id => available.has(id));
    const missingRibbons = group.lowers.filter(id => !available.has(id));
    assert.equal(rows.length, group.baselineTargetSamples);
    assert.ok(lowerRibbons.length > 0);
    assert.deepEqual(missingRibbons, group.baselineSweep.missingLowers);
    const sweep = sweepUrbanUnderpasses(t, raw, group.uppers, lowerRibbons, rows);
    assert.ok(sweep.every(row => row.total > 0));
    // The current 1.82 m / 0.47 m body clears four more probes; frozen artifacts stay untouched.
    const expectedSweeps=group.adoptedSweep.sweeps.map(row=>
      group.id==='liuyang-avenue'&&row.lower===389264670?{...row,blocked:18}:row);
    assert.deepEqual(sweep, expectedSweeps);
  });
}
