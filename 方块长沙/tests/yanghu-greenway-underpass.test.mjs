import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {roadJointPatches} from '../src/road-sections.mjs';
import {sampleTerrain,segmentHitsFurniture} from '../src/world.mjs';
import {urbanR179Recovered,urbanR177Recovered,greenwayUnderpassFixture,malanshanParkRecovered,xiangjiangParkRecovered,yanghuRecovered} from './helpers/greenway-underpass.mjs';

const read=(name,root=process.env.R174_STAGE)=>JSON.parse(readFileSync(root?resolve(root,name):new URL(`../data/${name}`,import.meta.url)));
const decks=['1546988556','1546988568'],lower='1460899391';
const joins=[['1546988556','1546988554',14070686790],['1546988556','1546988555',14070686789],
  ['1546988568','1546988567',14070799792],['1546988568','1546988566',14070799793]];
const catalogue=read('bridge-elevations.json'),tile='chunks/-6_8.json';
const isTarget=r=>decks.includes(String(r.upper))&&String(r.lower)===lower;
const target=catalogue.constraints.filter(isTarget);

test('R174 recovers six Yanghu samples and preserves all 16057 R173 passing occurrences',()=>{
  const preserved=[],fields=['upper','lower','x','z','station','lowerStation','clearance'];
  const identity=Buffer.alloc(catalogue.constraints.length*fields.length*8);
  for(const [i,r] of catalogue.constraints.entries()){
    fields.forEach((k,j)=>identity.writeDoubleLE(r[k],(i*fields.length+j)*8));
    assert.equal(isTarget(r),yanghuRecovered.has(i),`target identity ${i}`);
    if(yanghuRecovered.has(i))assert.ok(r.passed&&r.adoptedDeckY>=r.requiredDeckY-1e-6,`sample ${i}`);
    else if(r.passed&&!urbanR179Recovered.has(i)&&!urbanR177Recovered.has(i)&&!xiangjiangParkRecovered.has(i)&&!malanshanParkRecovered.has(i))preserved.push(i);
  }
  assert.equal(preserved.length,16057);
  assert.equal(createHash('sha256').update(identity).digest('hex'),'93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(createHash('sha256').update(preserved.join('\n')).digest('hex'),'0b5eea25811ead1c30cf1b94f4200c26ffc3d9a2dc0944b24171b40f4710673d');
});

function fixture(t,root){
  return greenwayUnderpassFixture(t,read(tile,root),new Set([...decks,lower,...joins.map(j=>j[1])]));
}

test('the production body clears both Yanghu bridge sidewalks across the greenway in both directions',t=>{
  const e=fixture(t),baseline=process.env.R174_BASELINE_DIR?fixture(t,process.env.R174_BASELINE_DIR):null;
  const road=e.roads.find(r=>r.id===lower),band=road.crossSection.bands.find(b=>b.role==='walkway');
  assert.ok(road.groundConforming);
  assert.ok(decks.every(id=>e.furniture.some(o=>o.spaceId===id)),'both bridges must supply collision solids');
  const ss=target.map(r=>r.lowerStation),lo=Math.min(...ss)-12,hi=Math.max(...ss)+12;
  const ground=(x,z)=>sampleTerrain(e,x,z)+band.y;
  const point=(i,offset)=>{const q=road.points[i],f=road.frames[i],x=q.x+f[0]*offset,z=q.z+f[1]*offset;return {x,y:ground(x,z),z};};
  let sweeps=0,oldBlocked=0;
  for(let i=1;i<road.points.length;i++){
    if(road.stations[i]<lo||road.stations[i-1]>hi)continue;
    for(let j=0;j<=10;j++){
      const offset=band.min+(band.max-band.min)*j/10,a=point(i-1,offset),b=point(i,offset);
      for(const [from,to] of [[a,b],[b,a]]){
        assert.equal(segmentHitsFurniture(e,from,to,ground,ACTOR_BODY),false,`${i} / ${offset}`);
        if(baseline)oldBlocked+=Number(segmentHitsFurniture(baseline,from,to,ground,ACTOR_BODY));
        sweeps++;
      }
    }
  }
  assert.ok(sweeps>=66);
  if(baseline)assert.ok(oldBlocked>0,'the same sweeps must reproduce the historical obstruction');
  t.diagnostic(`${sweeps} production-body sweeps; ${baseline?`${oldBlocked} → `:''}0 blocked`);
});

test('the fitted Yanghu bridge sidewalks meet their four native approaches',t=>{
  const e=fixture(t),patches=roadJointPatches(e.roads,e,sampleTerrain);
  t.after(()=>patches.forEach(p=>p.geometry.dispose()));
  for(const [a,b,node] of joins){
    assert.ok(patches.some(p=>p.nativeNodeId===node&&p.roads.includes(a)&&p.roads.includes(b)),`joint ${node}`);
    const ends=[a,b].map(id=>{
      const r=e.roads.find(r=>r.id===id),i=r.nativeNodeIds[0]===node?0:r.points.length-1;
      assert.equal(r.nativeNodeIds[i],node);
      return r.points[i];
    });
    assert.deepEqual(ends[0],ends[1]);
  }
});
