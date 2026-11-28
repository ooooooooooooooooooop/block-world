import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {urbanR182Recovered,urbanR184Recovered} from './helpers/greenway-underpass.mjs';

const root = new URL('../',import.meta.url);
const bytes = name => readFileSync(new URL(name,root));
const read = name => JSON.parse(bytes(name));
const sha = value => createHash('sha256').update(value).digest('hex');
const tile = '-2_-5';
const otherTile = '-2_-4';
const fixture = 'tests/fixtures/r182-r181-chunk.json';
const ways = [185145055,389264608];
const targetIndices = [...urbanR182Recovered];
const {constraints,coupledComponents} = read('data/bridge-elevations.json');

test('R182 recovers 16 bridge-clearance samples and preserves the frozen R181 passes', () => {
  const passed = constraints.flatMap((row,i) => row.passed && !urbanR184Recovered.has(i) ? [i] : []);
  const preserved = passed.filter(i => !urbanR182Recovered.has(i));
  const component = coupledComponents.find(row => row.id === 'A');
  assert.equal(constraints.length,18679);
  assert.equal(passed.length,16285);
  assert.equal(preserved.length,16269);
  assert.equal(sha(preserved.join('\n')),'11e8d12a91d14adc5bb0ad87357611307debc3cd548d2353c8eb51154c0df9c9');
  assert.equal(component.status,'verified-profile');
  assert.deepEqual(component.ways,ways);
  assert.deepEqual(component.changedWays,ways);
  assert.deepEqual(component.recovered,targetIndices);
  assert.deepEqual(component.regressed,[]);
  for(const i of targetIndices){
    const row = constraints[i];
    assert.equal(row.upper,ways[0]);
    assert.ok(row.passed && row.adoptedDeckY >= row.requiredDeckY-1e-6,`sample ${i}`);
  }
});

test('R182 alters only -2_-5 of the 515 frozen release chunks', () => {
  const {chunks} = read('data/world-manifest.json');
  assert.equal(Object.keys(chunks).length,515);
  assert.equal(chunks[tile],`data/chunks/${tile}.json`);
  const baselineHash = '3a9addfb3b36a15748cd3e810b11c7c73247e9c2f0df211a1588362a47fc722f';
  assert.equal(sha(bytes(fixture)),baselineHash);
  assert.equal(sha(bytes(chunks[tile])),'58265c531846686b27b3ecfaa3b5573b8ceb88b3086926064be5dfe06ceb520f');
  const unaffected = Object.keys(chunks).sort().filter(key => key !== tile)
    .map(key => `${key}:${sha(bytes(key==='-12_0' ? 'tests/fixtures/r184-r182-chunk.json' : chunks[key]))}\n`).join('');
  assert.equal(sha(unaffected),'5bdda36a15edd605a557e5adc3b09a78b4a79e5a2bdab1dea194cdb7553b1a00');
});

test('R182 clears all 88 bidirectional sweeps and keeps the shipped approach within 12%', t => {
  const baseline = mkdtempSync(join(tmpdir(),'r182-sweep-'));
  t.after(() => rmSync(baseline,{recursive:true,force:true}));
  mkdirSync(join(baseline,'chunks'));
  copyFileSync(new URL(fixture,root),join(baseline,'chunks',`${tile}.json`));
  copyFileSync(new URL(`data/chunks/${otherTile}.json`,root),join(baseline,'chunks',`${otherTile}.json`));
  const samples = [];
  for(const i of targetIndices)samples[i]=constraints[i];
  writeFileSync(join(baseline,'bridge-elevations.json'),JSON.stringify({constraints:samples}));
  const request = join(baseline,'request.json');
  writeFileSync(request,JSON.stringify([{id:'A',ways,targetIndices,chunks:[otherTile,tile],baselineBlocks:88}]));
  const [result] = JSON.parse(execFileSync(process.execPath,[
    fileURLToPath(new URL('scripts/clearance-sweep.mjs',root)),
    baseline,fileURLToPath(new URL('data',root)),request,
  ],{encoding:'utf8'}));
  assert.equal(result.passed,true,JSON.stringify(result));
  assert.equal(result.staged.reduce((sum,row)=>sum+row.total,0),88);
  assert.equal(result.baselineBlocks,88);
  assert.equal(result.stagedBlocks,0);
  assert.deepEqual(result.supportGaps,[]);
  assert.deepEqual(result.newActorBlocks,[]);
  assert.deepEqual(result.illegalGrades,[]);
  assert.equal(result.terrainConformance[tile].vertices,39);
  assert.ok(result.terrainConformance[tile].maxDeviation<=.006);
  const ramps = read(`data/chunks/${tile}.json`).roads
    .filter(road => road.id===String(ways[1]) && road.elevationMode==='elevated');
  assert.ok(ramps.length>0);
  for(const road of ramps)for(let i=1;i<road.points.length;i++){
    const [x1,y1,z1] = road.points[i-1], [x2,y2,z2] = road.points[i];
    assert.ok(Math.abs(y2-y1)<=.12*Math.hypot(x2-x1,z2-z1),`grade at ${road.stations[i-1]} m`);
  }
});
