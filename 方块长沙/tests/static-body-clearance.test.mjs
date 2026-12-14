import test from 'node:test';import assert from 'node:assert/strict';import * as T from 'three';
import {ACTOR_BODY} from '../src/actor-motion.mjs';import {hitsBuilding,hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';import {boundarySegment,boundarySweepInterval} from '../src/space-boundaries.mjs';import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {decorateWuyiEntrances} from '../src/wuyi-entrances.mjs';import {WUYI} from '../src/wuyi-data.mjs';
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`),e=furniture=>{const entry={furniture};entry.furnitureIndex=createPlanarIndex(furniture,furnitureBounds);return entry;};

test('a full body keeps a half-metre clearance at straight, rotated and translated walls while point/source queries retain their meaning',()=>{
 for(const angle of[0,.63,Math.PI/2])for(const shift of[0,1024]){
  const u={x:Math.cos(angle),z:Math.sin(angle)},n={x:-u.z,z:u.x},p=(along,across)=>({x:shift+u.x*along+n.x*across,z:-shift+u.z*along+n.z*across,y:62.5}),wall=boundarySegment({...p(0,0),minY:62.5,maxY:66},{...p(10,0),minY:62.5,maxY:66},.2),entry=e([wall]),a=p(2,.4),b=p(8,.4);
  assert.equal(hitsFurniture(entry,a.x,a.z,a.y),false);assert.equal(hitsFurniture(entry,a.x,a.z,a.y,ACTOR_BODY),true);assert.equal(segmentHitsFurniture(entry,a,b,null,ACTOR_BODY),true);assert.equal(segmentHitsFurniture(entry,a,b,()=>62.5,ACTOR_BODY),true);
  const safe=p(5,.60001);assert.equal(hitsFurniture(entry,safe.x,safe.z,safe.y,ACTOR_BODY),false);assert.equal(hitsFurniture(entry,a.x,a.z,68,ACTOR_BODY),false);
 }
});

test('rounded body sweeps retain genuinely clear diagonal box corners and catch a thin post between clear endpoints',()=>{
 const entry=e([{x:0,z:0,halfX:1,halfZ:1,minY:0,maxY:3}]);assert.equal(hitsFurniture(entry,1.4,1.4,0,ACTOR_BODY),false);assert.equal(hitsFurniture(entry,1.3,1.3,0,ACTOR_BODY),true);
 assert.equal(segmentHitsFurniture(entry,{x:1.4,z:1.4,y:0},{x:1.8,z:1.4,y:0},null,ACTOR_BODY),false);assert.equal(segmentHitsFurniture(entry,{x:1.3,z:1.3,y:0},{x:1.8,z:1.3,y:0},null,ACTOR_BODY),true);
 const post=e([{x:0,z:0,radius:.02,minY:0,maxY:3}]);assert.equal(segmentHitsFurniture(post,{x:-2,z:.48,y:0},{x:2,z:.48,y:0},null,ACTOR_BODY),true);assert.equal(segmentHitsFurniture(post,{x:-2,z:.491,y:0},{x:2,z:.491,y:0},null,ACTOR_BODY),false);
 assert.throws(()=>boundarySweepInterval(entry.furniture[0],{x:0,z:0},{x:1,z:0},NaN),/radius/);
});

test('low ceilings and profiled rails use the shared height over the whole body rather than only the centre',()=>{
 const box={polygon:[[-2,-2],[2,-2],[2,2],[-2,2]],minY:1.81,maxY:2.2};assert.equal(hitsBuilding(box,0,0,0,ACTOR_BODY),true);assert.equal(hitsBuilding(box,0,0,0,{radius:.5,height:1.8}),false);
 const entry=e([{x:0,z:0,halfX:2,halfZ:2,minY:1.81,maxY:2.2}]);assert.equal(hitsFurniture(entry,0,0,0,ACTOR_BODY),true);assert.equal(segmentHitsFurniture(entry,{x:-3,z:0,y:0},{x:3,z:0,y:0},null,ACTOR_BODY),true);
 const rail=boundarySegment({x:0,z:0,minY:0,maxY:1.1},{x:10,z:0,minY:6,maxY:7.1},.2),sloped=e([rail]);assert.equal(hitsFurniture(sloped,8,.4,0,ACTOR_BODY),false);assert.equal(segmentHitsFurniture(sloped,{x:7,z:.4,y:0},{x:9,z:.4,y:0},null,ACTOR_BODY),false);assert.equal(hitsFurniture(sloped,8,.4,4.8,ACTOR_BODY),true);
});

test('building bodies keep actual holes, concave outlines, clear upper/lower levels and radius-aware owner queries',()=>{
 const b={polygon:[[1020,0],[1030,0],[1030,10],[1020,10]],holes:[[[1023,3],[1027,3],[1027,7],[1023,7]]],minY:5,maxY:9};
 assert.equal(hitsBuilding(b,1025,-.3,5),false);assert.equal(hitsBuilding(b,1025,-.3,5,ACTOR_BODY),true);assert.equal(hitsBuilding(b,1025,5,5,ACTOR_BODY),false);assert.equal(hitsBuilding(b,1023.3,5,5,ACTOR_BODY),true);assert.equal(hitsBuilding(b,1025,-.3,1,ACTOR_BODY),false);assert.equal(hitsBuilding(b,1025,-.3,10,ACTOR_BODY),false);
 const concave={polygon:[[0,0],[6,0],[6,2],[2,2],[2,6],[0,6]],minY:0,maxY:4};assert.equal(hitsBuilding(concave,2.4,2.4,0,ACTOR_BODY),true);assert.equal(hitsBuilding(concave,2.6,2.6,0,ACTOR_BODY),false);
});

test('real 6C passage walls and two actual mall footprints consume the same body contract',()=>{
 const material=new T.MeshBasicMaterial(),entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]},g=new T.Group();decorateWuyiEntrances(g,entry,()=>62.5,new Proxy({},{get:()=>material}),null);entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
 const wall=entry.furniture.find(b=>b.id?.startsWith('wuyi-portal-6C:wall:')&&b.halfAlong>2);assert.ok(wall);const p={x:wall.x-wall.alongZ*(wall.halfAcross+.3),z:wall.z+wall.alongX*(wall.halfAcross+.3),y:wall.minY};assert.equal(hitsFurniture(e([wall]),p.x,p.z,p.y),false);assert.equal(hitsFurniture(e([wall]),p.x,p.z,p.y,ACTOR_BODY),true);
 for(const id of['527545435','52072595']){const b={...WUYI.features[id],minY:62.5,maxY:100},a=b.polygon[0],q=b.polygon[1],dx=q[0]-a[0],dz=q[1]-a[1],length=Math.hypot(dx,dz),middle={x:(a[0]+q[0])/2,z:(a[1]+q[1])/2};let found=false;for(const sign of[-1,1]){const x=middle.x-dz/length*.3*sign,z=middle.z+dx/length*.3*sign;if(!hitsBuilding(b,x,z,62.5)){assert.equal(hitsBuilding(b,x,z,62.5,ACTOR_BODY),true);found=true;}}assert.ok(found);}
 g.traverse(o=>o.geometry?.dispose());material.dispose();
});

test('supporting tread bases retain their exact stair contract instead of expanding ahead of the tread',()=>{
 const tread=e([{x:0,z:0,halfX:.2,halfZ:.2,minY:1.84,maxY:1.999,kind:'walking-solid'}]);assert.equal(segmentHitsFurniture(tread,{x:-.3,z:0},{x:.3,z:0},()=>2,ACTOR_BODY),false);assert.equal(hitsFurniture(tread,.3,0,1,ACTOR_BODY),false);assert.equal(hitsFurniture(tread,0,0,1,ACTOR_BODY),true);
});
