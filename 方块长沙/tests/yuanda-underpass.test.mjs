import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {prepareRoadSection,roadBandGeometry,roadBridgeSection,closeRoadDeckGeometry,roadJointPatches} from '../src/road-sections.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {createWalkSurfaceIndex,walkFootprintFits,walkSolid,walkSurface} from '../src/walk-spaces.mjs';
import {sampleTerrain,segmentHitsFurniture} from '../src/world.mjs';
import {urbanR179Recovered,urbanR177Recovered,malanshanParkRecovered,xiangjiangParkRecovered,yanghuRecovered} from './helpers/greenway-underpass.mjs';

const read=name=>JSON.parse(readFileSync(new URL(`../data/${name}`,import.meta.url)));
const decks=['185294784','389257488'],lowers=['1042621798','395670282'];
const joins=[['185294784','59124686',732770037],['389257488','389257513',3924145782]];
const catalogue=read('bridge-elevations.json');
const target=catalogue.constraints.filter(r=>decks.includes(String(r.upper))&&lowers.includes(String(r.lower)));

test('R171 recovers all four road pairs and keeps the original 16,020 passing sample occurrences',()=>{
  // Frozen index fingerprint and recovered occurrences from the R170→R171 staging audit.
  const recovered=new Set([3758,3759,3760,3761,3762,3763,3764,3765,3766,3767,3768,
    5933,5934,5935,5936,5937,5938,5941,5942,5943,5944]);
  const heshunRecovered=new Set([17339,17340,17341,17349,17350,17351]);
  const laterRepair=(r,i)=>urbanR179Recovered.has(i)||urbanR177Recovered.has(i)||heshunRecovered.has(i)||yanghuRecovered.has(i)||xiangjiangParkRecovered.has(i)||malanshanParkRecovered.has(i)||([901983306,901983307].includes(r.upper)&&r.lower===1460899391);
  const preserved=[], fields=['upper','lower','x','z','station','lowerStation','clearance'];
  const identity=Buffer.alloc(catalogue.constraints.length*fields.length*8);
  for(const [i,r] of catalogue.constraints.entries()){
    fields.forEach((k,j)=>identity.writeDoubleLE(r[k],(i*fields.length+j)*8));
    if(recovered.has(i))assert.ok(r.passed&&target.includes(r),`recovered sample ${i}`);
    else if(r.passed&&!laterRepair(r,i))preserved.push(i);
  }
  assert.equal(createHash('sha256').update(identity).digest('hex'),
    '93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(preserved.length,16020);
  assert.equal(createHash('sha256').update(preserved.join('\n')).digest('hex'),
    '50a67329422dd18fe01d69970b48c5f67b1d908b1fc580c3d1996e4481313f9f');
  assert.equal(catalogue.constraints.length,18679);
  assert.equal(target.length,24);
  assert.ok(target.every(r=>r.adoptedDeckY>=r.requiredDeckY-1e-6));
});

function fixture(t,raw=read('chunks/3_-1.json')){
  const e={...raw,originX:raw.ix*1024,originZ:raw.iz*1024,group:new THREE.Group()};
  e.group.position.set(e.originX,0,e.originZ);
  const ids=new Set([...decks,...lowers,...joins.map(j=>j[1]),'389257496']);
  e.roads=raw.roads.filter(r=>ids.has(r.id)).map(r=>prepareRoadSection({...r,
    groundConforming:r.elevationMode==='ground',points:r.points.map(([x,y,z])=>({x,y,z}))},e));
  const material=new THREE.MeshBasicMaterial();
  const patches=roadJointPatches(e.roads,e,sampleTerrain);
  for(const road of e.roads.filter(r=>!r.groundConforming))for(const band of road.crossSection.bands){
    const section=roadBridgeSection(road,band),top=roadBandGeometry(road,band,e);
    const mesh=new THREE.Mesh(section?closeRoadDeckGeometry(top,e,section.depth):top,material);
    walkSurface(mesh,{id:road.id,footprintOnly:!section});
    if(section)walkSolid(mesh,{id:road.id,mode:'profiled-solid',walkableCap:true,footContactSkin:.025});
    e.group.add(mesh);
  }
  for(const p of patches){
    const mesh=new THREE.Mesh(p.geometry,material);walkSurface(mesh,{id:p.roads.join('/'),footprintOnly:true});e.group.add(mesh);
  }
  e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);
  e.furniture=e.walkSurfaceIndex.obstacles;e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);
  t.after(()=>{e.walkSurfaceIndex.dispose();e.group.traverse(o=>o.geometry?.dispose());material.dispose();});
  return {e,patches};
}

test('both Binhe Road directions clear the two rendered deck soffits across the carriageway',t=>{
  const {e}=fixture(t);
  const baseline=process.env.R171_BASELINE_TILE ? fixture(t,JSON.parse(readFileSync(process.env.R171_BASELINE_TILE))).e : null;
  assert.deepEqual(ACTOR_BODY,{radius:.5,height:1.96,gap:.05});
  const envelope={...ACTOR_BODY,height:catalogue.parameters.roadClearance,radius:catalogue.parameters.bodyMargin};
  let checked=0,nominalFailures=0,oldFailures=0,nominalRegressions=0;
  for(const id of lowers){
    const road=e.roads.find(r=>r.id===id),band=road.crossSection.bands.find(b=>b.role==='carriageway');
    const stations=target.filter(r=>String(r.lower)===id).map(r=>r.lowerStation);
    const within=[Math.min(...stations)-10,Math.max(...stations)+10];
    const count=Math.ceil((band.max-band.min)/.5);
    const ground=(x,z)=>sampleTerrain(e,x,z)+band.y;
    const point=(i,offset)=>{const q=road.points[i],f=road.frames[i],x=q.x+f[0]*offset,z=q.z+f[1]*offset;return {x,y:ground(x,z),z};};
    for(let i=1;i<road.points.length;i++){
      if(road.stations[i]<within[0]||road.stations[i-1]>within[1])continue;
      for(let j=0;j<=count;j++){
        const offset=band.min+(band.max-band.min)*j/count,a=point(i-1,offset),b=point(i,offset);
        for(const [from,to] of [[a,b],[b,a]]){
          assert.equal(segmentHitsFurniture(e,from,to,ground,ACTOR_BODY),false,`${id} ${i} ${offset}`);
          const blocked=segmentHitsFurniture(e,from,to,ground,envelope);
          nominalFailures+=Number(blocked);
          if(baseline){
            const oldBlocked=segmentHitsFurniture(baseline,from,to,ground,envelope);
            oldFailures+=Number(oldBlocked);nominalRegressions+=Number(blocked&&!oldBlocked);
          }
          checked++;
        }
      }
    }
  }
  assert.ok(checked>100);
  assert.ok(nominalFailures<=70,'extended-envelope clearance must not deteriorate');
  t.diagnostic(`${checked} physical sweeps with the production body; ${nominalFailures} block the extended 4.5 m envelope`);
  if(baseline){
    assert.equal(nominalRegressions,0);
    t.diagnostic(`extended envelope failures: ${oldFailures} → ${nominalFailures}, regressions: ${nominalRegressions}`);
  }
});

test('both fitted approaches provide full body-width support across the existing native abutments',t=>{
  const {e,patches}=fixture(t);
  let directions=0;
  for(const [deck,approach,node] of joins){
    assert.ok(patches.some(p=>p.nativeNodeId===node&&p.roads.includes(deck)&&p.roads.includes(approach)));
    const legs=[deck,approach].map(id=>{
      const road=e.roads.find(r=>r.id===id),index=road.nativeNodeIds.indexOf(node);
      assert.ok(index===0||index===road.points.length-1,`${id} joins at native end`);
      const points=index===0?road.points:road.points.slice().reverse(),a=points[0];
      const b=points.find(p=>Math.hypot(p.x-a.x,p.z-a.z)>=1);
      const ratio=1/Math.hypot(b.x-a.x,b.z-a.z),band=road.crossSection.bands.find(b=>b.role==='carriageway');
      return Array.from({length:11},(_,i)=>{
        const k=ratio*i/10;
        return {x:a.x+k*(b.x-a.x),z:a.z+k*(b.z-a.z),y:a.y+k*(b.y-a.y)+band.y};
      });
    });
    assert.deepEqual(legs[0][0],legs[1][0]);
    const path=[...legs[0].slice().reverse(),...legs[1].slice(1)];
    for(const points of [path,path.slice().reverse()]){
      for(const p of points)assert.ok(walkFootprintFits([e],p.x,p.z,p.y,ACTOR_BODY.radius+ACTOR_BODY.gap,{maxStep:.15}),`${node} ${JSON.stringify(p)}`);
      directions++;
    }
  }
  assert.equal(directions,4);
});
