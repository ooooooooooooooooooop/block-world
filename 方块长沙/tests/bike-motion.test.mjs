import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {stepBike,classifyRideBand,bikePrefetchKeys} from '../src/bike-motion.mjs';
import {roadCrossSection} from '../src/road-sections.mjs';

function simulate(hertz,seconds,input,options={},start={speed:0,heading:0}){
  let state=start,distance=0;
  for(let i=0;i<hertz*seconds;i++){
    state=stepBike(state,input,1/hertz,options);distance+=state.distance;
  }
  return {...state,distance};
}
test('bike uses trapezoidal acceleration at 30, 60 and 120Hz',()=>{
  for(const hz of [30,60,120]){
    const state=simulate(hz,3,{forward:1,run:true});
    assert.ok(Math.abs(state.speed-12)<1e-10);
    assert.ok(Math.abs(state.distance-18)<1e-10);
    assert.equal(simulate(hz,7,{forward:1,run:true}).speed,18);
    assert.equal(simulate(hz,7,{forward:1,run:true},{wet:true}).speed,12);
    assert.ok(Math.abs(simulate(hz,1,{}, {},{speed:12}).speed-12*Math.exp(-.8))<1e-10);
  }
});
test('slow frames cap at 50ms, Space and S brake, rain weakens braking',()=>{
  const state={speed:10,heading:0};
  assert.deepEqual(stepBike(state,{jump:true},.25),stepBike(state,{forward:-1},.05));
  assert.equal(stepBike(state,{jump:true},.05).speed,9.55);
  assert.equal(stepBike(state,{jump:true},.05,{wet:true}).speed,9.65);
  assert.equal(stepBike(state,{forward:1},.05,{stopDistance:0}).speed,9.7);
  assert.equal(stepBike(state,{forward:1},.05,{speedLimit:7}).speed,9.85);
});
test('bike permissions keep game rules and source tags distinct',()=>{
  assert.equal(classifyRideBand({kind:'cycleway'}).basis,'explicit-cycleway');
  assert.equal(classifyRideBand({kind:'residential'}).basis,'urban-road-rule');
  assert.equal(classifyRideBand({kind:'footway'}).sprintLimit,9);
  assert.equal(classifyRideBand({outdoorPublicArea:true}).speedLimit,7);
  const road={kind:'primary',sourceTags:{oneway:'-1','sidewalk:right:bicycle':'designated'}};
  assert.equal(classifyRideBand(road).direction,-1);
  assert.equal(classifyRideBand(road,{side:'right'}).basis,'explicit-bicycle-tag');
  assert.equal(classifyRideBand(road,{side:'left'}).allowed,false);
  for(const forbidden of [{kind:'steps'},{kind:'primary_link'},{kind:'trunk'},{tunnel:true},
    {indoor:true},{steppedTread:true},{sourceTags:{bicycle:'dismount'}},{sourceTags:{access:'private'}}]){
    assert.equal(classifyRideBand({kind:'cycleway',...forbidden}).allowed,false);
  }
});
test('forward prefetch includes both sides of a crossed corner and drops stale headings',()=>{
  const options={size:1024},position={x:1010,z:1010};
  assert.deepEqual(new Set(bikePrefetchKeys(position,{x:12,z:12},options)),new Set(['1_0','0_1','1_1']));
  assert.deepEqual(bikePrefetchKeys(position,{x:-12,z:-12},options),[]);
  assert.deepEqual(bikePrefetchKeys(position,{x:12,z:12},{...options,hasChunk:key=>key==='1_1'}),['1_1']);
});
test('a designated public plaza shares walking space at a capped speed',()=>{
  const plaza={outdoorPublicArea:true,sharedPlaza:true};
  assert.deepEqual(classifyRideBand(plaza),{allowed:true,basis:'shared-plaza-rule',direction:0,speedLimit:4,sprintLimit:4});
  for(const restricted of [{indoor:true},{steppedTread:true},{sourceTags:{bicycle:'no'}},{sourceTags:{access:'private'}}]){
    assert.equal(classifyRideBand({...plaza,...restricted}).allowed,false);
  }
  assert.equal(classifyRideBand({sharedPlaza:true}).allowed,false);
});
test('scan the 515 frozen manifest chunks using the runtime road band classifier',async t=>{
  const read=async path=>JSON.parse(await readFile(new URL('../'+path,import.meta.url),'utf8'));
  const manifest=await read('data/world-manifest.json');
  const sources=Object.values(manifest.chunks), stats={explicit:0,default:0,denied:0};
  assert.equal(sources.length,515);
  for(const source of sources){
    const chunk=await read(source);
    for(const road of chunk.roads){
      const bands=roadCrossSection(road).bands.map(b=>b.rideBand);
      if(bands.some(b=>b.basis?.startsWith('explicit-')))stats.explicit++;
      else if(bands.some(b=>b.allowed))stats.default++;
      else stats.denied++;
    }
  }
  t.diagnostic(JSON.stringify(stats));
  // R181 splits each of two ride-denied primary_link ramps into ground and elevated windows.
  // R184 splits one default-allowed approach window.
  assert.equal(Object.values(stats).reduce((sum,n)=>sum+n),22591);
  assert.deepEqual(stats,{explicit:378,default:20012,denied:2201});
});
