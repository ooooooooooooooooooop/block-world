import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {urbanR184Recovered} from './helpers/greenway-underpass.mjs';

const root = new URL('../',import.meta.url);
const bytes = name => readFileSync(new URL(name,root));
const read = name => JSON.parse(bytes(name));
const sha = value => createHash('sha256').update(value).digest('hex');
const baseline = read('tests/fixtures/r182-clearance-baseline.json');
const frozen = read('tests/fixtures/r182-frozen-anchors.json');
const tile = '-12_0';
const fixture = 'tests/fixtures/r184-r182-chunk.json';
const {constraints,coupledComponents} = read('data/bridge-elevations.json');
const component = coupledComponents.find(record=>record.id==='G207');
const request = read('data/road-profiles.json').componentAdoptions.at(-1);
const {chunks} = read('data/world-manifest.json');

test('R184 adopts exactly G207 and preserves the R182 catalogue', () => {
  assert.deepEqual(request,{
    id:'G207',ways:[1088330229,1088330230,1088330234],targetIndices:[15568,15581,15582,15583],
    chunks:[tile],affectedChunks:[tile],groundFinishedGrade:.113,baselineBlocks:0,gradeModel:'ribbon',
  });
  assert.deepEqual(component.recovered,[...urbanR184Recovered]);
  assert.deepEqual(component.changedWays,[1088330229,1088330230]);
  assert.deepEqual(component.regressed,[]);
  assert.equal(component.status,'verified-profile');
  assert.equal(constraints.length,18679);
  const passed = constraints.flatMap((row,i)=>row.passed?[i]:[]);
  const preserved = passed.filter(i=>!urbanR184Recovered.has(i));
  assert.equal(passed.length,16289);
  assert.equal(preserved.length,16285);
  assert.equal(sha(preserved.join('\n')),baseline.passedSha256);
  for(const i of urbanR184Recovered){
    const row=constraints[i];
    assert.ok(row.passed && row.adoptedDeckY >= row.requiredDeckY-1e-6,`sample ${i}`);
  }
});

test('R184 preserves all 108 historical graph and ribbon anchors and changes only -12_0', () => {
  assert.equal(Object.keys(chunks).length,515);
  assert.equal(sha(bytes(fixture)),baseline.changedChunkSha256);
  assert.notEqual(sha(bytes(chunks[tile])),baseline.changedChunkSha256);
  const unaffected = Object.keys(chunks).sort().filter(key=>key!==tile)
    .map(key=>`${key}:${sha(bytes(chunks[key]))}\n`).join('');
  assert.equal(sha(unaffected),baseline.unchangedChunksSha256);
  const graph = read('data/graph.json');
  const nodes = new Map(graph.nodes.map(node=>[node[0],node]));
  assert.equal(graph.nodes.length,114781);
  assert.equal(graph.edges.length,126249);
  assert.equal(sha(JSON.stringify({...graph,nodes:graph.nodes.map(([id,x,,z])=>[id,x,z])})),
    baseline.horizontalGraphSha256);
  const oldNodes = new Map(baseline.changedGraphNodes.map(node=>[node[0],node]));
  for(const [id,,oldY] of baseline.changedGraphNodes)assert.notEqual(nodes.get(id)[2],oldY);
  assert.equal(sha(JSON.stringify({...graph,nodes:graph.nodes.map(node=>oldNodes.get(node[0])??node)})),
    baseline.restoredGraphSha256);
  assert.equal(frozen.nodes.length,108);
  const ids = new Set(frozen.nodes.map(node=>node[0]));
  assert.equal(ids.size,108);
  for(const node of frozen.nodes)assert.deepEqual(nodes.get(node[0]),node);
  const native = raw => new Set(raw.roads.flatMap(road=>road.nativeNodeIds.flatMap((id,index)=>
    ids.has(id)?[JSON.stringify([Number(road.id),id,...road.points[index]])]:[])));
  for(const key of new Set([tile,...Object.keys(frozen.roadbands)])){
    assert.deepEqual(native(read(chunks[key])),new Set((frozen.roadbands[key]??[]).map(row=>JSON.stringify(row))));
  }
});

test('G207 retains zero blocks across 132 sweeps and the ramp stays within the grade bounds', t => {
  const live = mkdtempSync(join(tmpdir(),'r184-sweep-'));
  t.after(()=>rmSync(live,{recursive:true,force:true}));
  mkdirSync(join(live,'chunks'));
  copyFileSync(new URL(fixture,root),join(live,'chunks',`${tile}.json`));
  const samples = [];
  for(const index of request.targetIndices)samples[index]=constraints[index];
  writeFileSync(join(live,'bridge-elevations.json'),JSON.stringify({constraints:samples}));
  const requestPath = join(live,'request.json');
  writeFileSync(requestPath,JSON.stringify([request]));
  const [result] = JSON.parse(execFileSync(process.execPath,[
    fileURLToPath(new URL('scripts/clearance-sweep.mjs',root)),
    live,fileURLToPath(new URL('data',root)),requestPath,
  ],{encoding:'utf8'}));
  assert.equal(result.passed,true,JSON.stringify(result));
  assert.equal(result.baseline.reduce((sum,row)=>sum+row.total,0),132);
  assert.equal(result.staged.reduce((sum,row)=>sum+row.total,0),132);
  assert.equal(result.baselineBlocks,0);
  assert.equal(result.stagedBlocks,0);
  for(const metric of ['supportGaps','newActorBlocks','nodeSteps','seamMisalignments','landingSteps','illegalGrades']){
    assert.deepEqual(result[metric],[],metric);
  }
  const ramps = read(chunks[tile]).roads.filter(road=>road.id==='1088330230' && road.elevationMode==='elevated');
  assert.ok(ramps.length>0);
  const grades = ramps.flatMap(road=>road.points.slice(1).map(([x,y,z],i)=>{
    const [a,b,c]=road.points[i];
    return Math.abs(y-b)/Math.hypot(x-a,z-c);
  }));
  assert.ok(Math.abs(Math.max(...grades)-.11218492)<1e-8);
});
