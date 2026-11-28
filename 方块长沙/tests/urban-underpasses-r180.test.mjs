import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {groundRampConformance, sweepUrbanUnderpasses, urbanR180Recovered, urbanR181Recovered, urbanR182Recovered, urbanR184Recovered} from './helpers/greenway-underpass.mjs';

const bytes = name => readFileSync(new URL('../data/'+name,import.meta.url));
const read = name => JSON.parse(bytes(name));
const sha = value => createHash('sha256').update(value).digest('hex');
const {constraints,coupledComponents} = read('bridge-elevations.json');

test('R180 keeps the frozen R179 catalogue and recovers exactly the released targets', () => {
  const prior = [];
  const fields = ['upper','lower','x','z','station','lowerStation','clearance'];
  const identity = Buffer.alloc(constraints.length*fields.length*8);
  for (const [i,row] of constraints.entries()) {
    fields.forEach((field,j)=>identity.writeDoubleLE(row[field],(i*fields.length+j)*8));
    if (urbanR180Recovered.has(i)) {
      assert.ok(row.passed && row.adoptedDeckY>=row.requiredDeckY-1e-6, `sample ${i}`);
    } else if (row.passed && !urbanR181Recovered.has(i) && !urbanR182Recovered.has(i) && !urbanR184Recovered.has(i)) prior.push(i);
  }
  assert.equal(constraints.length,18679);
  assert.equal(sha(identity),'93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(prior.length,16248);
  assert.equal(sha(prior.join('\n')),'c013877dd5cb83d2c9c5266635d7d25340eeeb4ff7c9c87f592f12f990582490');
  assert.equal(constraints.filter((row,i)=>row.passed&&!urbanR182Recovered.has(i)&&!urbanR184Recovered.has(i)).length,16269);
  assert.deepEqual(coupledComponents.filter(r=>r.id!=='G207').map(r=>[r.id,r.status,r.recovered,r.regressed]), [
    ['B','verified-profile',[16034,16035,16036],[]],
    ['G36','verified-profile',[...urbanR181Recovered],[]],
    ['A','verified-profile',[...urbanR182Recovered],[]],
  ]);
  const manifest = read('world-manifest.json');
  const profiles = bytes('road-profiles.json');
  assert.equal(profiles.includes(13),false,'road profiles contain a CR byte');
  assert.equal(profiles.subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf])),false);
  assert.equal(manifest.roadSections.profilesSha256,sha(profiles));
  assert.equal(manifest.roadSections.elevationsSha256,sha(bytes('bridge-elevations.json')));
  assert.equal(manifest.buildingExteriors.catalogSha256,sha(bytes('building-exteriors.json')));
  assert.equal(sha(bytes('chunks/2_6.json')),'caf47f69f0912596e11d692432ee70544440e0849f3481c33dd31ce67ab68021');
});

test('R180 released footbridge clears all 22 bidirectional actor sweeps', t => {
  const rows = [...urbanR180Recovered].map(i=>constraints[i]);
  assert.ok(rows.every(row=>row.upper===1205117479 && row.lower===1413216820));
  assert.deepEqual(sweepUrbanUnderpasses(t,read('chunks/2_7.json'),[1205117479],[1413216820],rows),
    [{lower:1413216820,total:22,blocked:0}]);
});

test('R180 ground connector conforms to terrain on every zero-delta span', () => {
  const spans = coupledComponents[0].groundRampSpans;
  assert.ok(spans['492257098'].length);
  for (const tile of ['2_6','2_7']) {
    const load = key => read('chunks/'+key+'.json');
    const result = groundRampConformance(load(tile),spans,load);
    assert.ok(result.vertices > 0, tile);
    assert.ok(result.maxDeviation <= .015, JSON.stringify({tile,...result}));
    assert.equal(result.segmentModes,0,tile);
  }
});
