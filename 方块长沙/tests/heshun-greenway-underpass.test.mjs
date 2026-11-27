import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {roadJointPatches} from '../src/road-sections.mjs';
import {sampleTerrain,segmentHitsFurniture} from '../src/world.mjs';
import {urbanR179Recovered,urbanR177Recovered,greenwayUnderpassFixture,malanshanParkRecovered,xiangjiangParkRecovered,yanghuRecovered} from './helpers/greenway-underpass.mjs';

const read=(name,root=process.env.R173_STAGE)=>JSON.parse(readFileSync(root?resolve(root,name):new URL(`../data/${name}`,import.meta.url)));
const decks=['1383681244','1383681245'],lower='1460899391';
const joins=[['1383681244','901983298',9285771076],['1383681244','1383681242',9285771077],
  ['1383681245','901983300',12810936844],['1383681245','1383681243',9285771074]];
const editable=new Set([...decks,...joins.map(j=>j[1])]);
const recovered=new Set([17339,17340,17341,17349,17350,17351]);
const catalogue=read('bridge-elevations.json'),tile='chunks/-7_8.json';
const isTarget=r=>decks.includes(String(r.upper))&&String(r.lower)===lower;
const target=catalogue.constraints.filter(isTarget);

test('R173 recovers six Heshun samples and preserves the R172 passing sample identities',()=>{
  const preserved=[],fields=['upper','lower','x','z','station','lowerStation','clearance'];
  const identity=Buffer.alloc(catalogue.constraints.length*fields.length*8);
  let affected=0;
  for(const [i,r] of catalogue.constraints.entries()){
    fields.forEach((k,j)=>identity.writeDoubleLE(r[k],(i*fields.length+j)*8));
    if(recovered.has(i))assert.ok(isTarget(r)&&r.passed,`sample ${i}`);
    else if(r.passed&&!urbanR179Recovered.has(i)&&!urbanR177Recovered.has(i)&&!yanghuRecovered.has(i)&&!xiangjiangParkRecovered.has(i)&&!malanshanParkRecovered.has(i)){
      preserved.push(i);
      if(editable.has(String(r.upper))||editable.has(String(r.lower)))affected++;
    }
  }
  assert.equal(target.length,8);
  assert.ok(target.every(r=>r.passed&&r.adoptedDeckY>=r.requiredDeckY-1e-6));
  assert.equal(affected,22);
  assert.equal(preserved.length,16051);
  assert.equal(createHash('sha256').update(identity).digest('hex'),'93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(createHash('sha256').update(preserved.join('\n')).digest('hex'),'2f7af1a9a84e74b7cf7393f296ad052abd3e05bc52b734b8e263031e0eead8bf');
});

function fixture(t,root){
  return greenwayUnderpassFixture(t,read(tile,root),new Set([...editable,lower]));
}

test('the production body clears both Heshun bridge decks across the greenway in both directions',t=>{
  const e=fixture(t),baseline=process.env.R173_BASELINE_DIR?fixture(t,process.env.R173_BASELINE_DIR):null;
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

test('the fitted Heshun decks meet the four approaches at their native joints',t=>{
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
