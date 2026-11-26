import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import * as THREE from 'three';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {prepareRoadSection,roadBandGeometry,roadBridgeSection,closeRoadDeckGeometry,roadJointPatches} from '../src/road-sections.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {createWalkSurfaceIndex,walkSolid,walkSurface} from '../src/walk-spaces.mjs';
import {sampleTerrain,segmentHitsFurniture} from '../src/world.mjs';

const read=(name,root=process.env.R172_STAGE)=>JSON.parse(readFileSync(root?resolve(root,name):new URL(`../data/${name}`,import.meta.url)));
const catalogue=read('bridge-elevations.json');
const decks=['901983306','901983307'],lower='1460899391';
const joins=[['901983306','1524819771',8378381592],['901983306','901983305',8378381591],
  ['901983307','901983304',8378381577],['901983307','1524819769',8378381593]];
const isTarget=r=>decks.includes(String(r.upper))&&String(r.lower)===lower;
const target=catalogue.constraints.filter(isTarget);

test('R172 restores the ten Xiangpu samples and preserves every R171 pass',()=>{
  const preserved=[],fields=['upper','lower','x','z','station','lowerStation','clearance'];
  const identity=Buffer.alloc(catalogue.constraints.length*fields.length*8);
  for(const [i,r] of catalogue.constraints.entries()){
    fields.forEach((k,j)=>identity.writeDoubleLE(r[k],(i*fields.length+j)*8));
    if(isTarget(r))assert.ok(i>=13156&&i<=13165&&r.passed&&r.adoptedDeckY>=r.requiredDeckY-1e-6);
    else if(r.passed)preserved.push(i);
  }
  assert.equal(target.length,10);
  assert.equal(catalogue.unresolved.length,2628);
  assert.equal(preserved.length,16041);
  assert.equal(createHash('sha256').update(identity).digest('hex'),'93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(createHash('sha256').update(preserved.join('\n')).digest('hex'),'7bc0da75d8cc4a0e3b152f7b36ddd92c70ea2a7de7f280d85275370e875d4793');
});

function fixture(t,raw){
  const e={...raw,originX:raw.ix*1024,originZ:raw.iz*1024,group:new THREE.Group()};
  e.group.position.set(e.originX,0,e.originZ);
  const ids=new Set([...decks,lower,...joins.map(j=>j[1])]);
  e.roads=raw.roads.filter(r=>ids.has(r.id)).map(r=>prepareRoadSection({...r,
    groundConforming:r.elevationMode==='ground',points:r.points.map(([x,y,z])=>({x,y,z}))},e));
  const material=new THREE.MeshBasicMaterial();
  for(const road of e.roads)for(const band of road.crossSection.bands){
    const section=roadBridgeSection(road,band);
    if(!section)continue;
    const mesh=new THREE.Mesh(closeRoadDeckGeometry(roadBandGeometry(road,band,e),e,section.depth),material);
    walkSurface(mesh,{id:road.id});
    walkSolid(mesh,{id:road.id,mode:'profiled-solid',walkableCap:true,footContactSkin:.025});
    e.group.add(mesh);
  }
  e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);
  e.furniture=e.walkSurfaceIndex.obstacles;
  e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);
  t.after(()=>{e.walkSurfaceIndex.dispose();e.group.traverse(o=>o.geometry?.dispose());material.dispose();});
  return e;
}

test('the park greenway clears both rendered Xiangpu bridge decks in both walking directions',t=>{
  const e=fixture(t,read('chunks/-6_8.json'));
  const baseline=process.env.R172_BASELINE_DIR?fixture(t,read('chunks/-6_8.json',process.env.R172_BASELINE_DIR)):null;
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

test('the fitted Xiangpu decks still meet all four approaches at their native joints',t=>{
  const e=fixture(t,read('chunks/-6_8.json'));
  const patches=roadJointPatches(e.roads,e,sampleTerrain);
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
