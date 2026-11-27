import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {roadJointPatches} from '../src/road-sections.mjs';
import {sampleTerrain,segmentHitsFurniture} from '../src/world.mjs';
import {urbanR179Recovered,urbanR177Recovered,greenwayUnderpassFixture,malanshanParkRecovered,xiangjiangParkRecovered} from './helpers/greenway-underpass.mjs';

const read=(name,root)=>JSON.parse(readFileSync(root?resolve(root,name):new URL(`../data/${name}`,import.meta.url)));
const deck='390184379',lower='390184378',cycleway='368350135',anchor=3933475355,tile='chunks/-5_0.json';
const fixture=(t,root=process.env.R175_STAGE)=>greenwayUnderpassFixture(t,read(tile,root),new Set([deck,lower,cycleway]));
const catalogue=read('bridge-elevations.json',process.env.R175_STAGE);
const isTarget=r=>String(r.upper)===deck&&String(r.lower)===lower;
const target=catalogue.constraints.filter(isTarget);

test('R175 recovers the Xiangjiang park footway crossing and preserves all 16063 R174 passes',()=>{
  const before=[],fields=['upper','lower','x','z','station','lowerStation','clearance'];
  const identity=Buffer.alloc(catalogue.constraints.length*fields.length*8);
  for(const [i,r] of catalogue.constraints.entries()){
    fields.forEach((k,j)=>identity.writeDoubleLE(r[k],(i*fields.length+j)*8));
    assert.equal(isTarget(r),xiangjiangParkRecovered.has(i),`target identity ${i}`);
    if(isTarget(r))assert.ok(r.passed&&r.adoptedDeckY>=r.requiredDeckY-1e-6,`sample ${i}`);
    else if(r.passed&&!urbanR179Recovered.has(i)&&!urbanR177Recovered.has(i)&&!malanshanParkRecovered.has(i))before.push(i);
  }
  const sha=data=>createHash('sha256').update(data).digest('hex');
  assert.equal(before.length,16063);
  assert.equal(sha(identity),'93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(sha(before.join('\n')),'bc81dec299afbd945543027077bb3cce69b5cf46b9f751e07b00391418187076');
});

function sweep(e){
  const road=e.roads.find(r=>r.id===lower),band=road.crossSection.bands.find(b=>b.role==='walkway');
  assert.ok(road.groundConforming&&e.furniture.some(o=>o.spaceId===deck));
  const stations=target.map(r=>r.lowerStation),lo=Math.min(...stations)-8,hi=Math.max(...stations)+8;
  const ground=(x,z)=>sampleTerrain(e,x,z)+band.y;
  const point=(i,offset)=>{const p=road.points[i],f=road.frames[i],x=p.x+f[0]*offset,z=p.z+f[1]*offset;return{x,y:ground(x,z),z};};
  let total=0,blocked=0;
  for(let i=1;i<road.points.length;i++){
    if(road.stations[i]<lo||road.stations[i-1]>hi)continue;
    for(let j=0;j<=10;j++){
      const offset=band.min+(band.max-band.min)*j/10,a=point(i-1,offset),b=point(i,offset);
      for(const [from,to] of [[a,b],[b,a]]){
        blocked+=Number(segmentHitsFurniture(e,from,to,ground,ACTOR_BODY));
        total++;
      }
    }
  }
  assert.ok(total>=44);
  return {total,blocked};
}

test('the production body clears the Xiangjiang park footbridge in both directions',t=>{
  const e=fixture(t),result=sweep(e);
  assert.equal(result.blocked,0);
  const baseline=process.env.R175_BASELINE_DIR;
  if(baseline){
    const old=sweep(fixture(t,baseline));
    assert.equal(old.total,result.total);
    assert.ok(old.blocked>0,'baseline must reproduce the obstruction');
    t.diagnostic(`${old.blocked} → ${result.blocked} blocked / ${result.total} sweeps`);
  }
});

test('the fitted footbridge meets its unchanged native cycleway anchor',t=>{
  const e=fixture(t),patches=roadJointPatches(e.roads,e,sampleTerrain);
  t.after(()=>patches.forEach(p=>p.geometry.dispose()));
  assert.ok(patches.some(p=>p.nativeNodeId===anchor&&p.roads.includes(deck)&&p.roads.includes(cycleway)));
  const ends=[deck,cycleway].map(id=>{
    const r=e.roads.find(r=>r.id===id),i=r.nativeNodeIds.indexOf(anchor);
    assert.ok(i>=0);
    return r.points[i];
  });
  assert.deepEqual(ends[0],ends[1]);
});
