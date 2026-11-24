import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createPlantingBed,rectangularPlantingRegion,PLANTING_PROFILES} from '../src/planting-beds.mjs';
import {createWalkSurfaceIndex,walkSurfaceAt,walkSolid} from '../src/walk-spaces.mjs';
import {hitsFurniture,segmentHitsFurniture,sampleTerrain} from '../src/world.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {footprintClearance,triangleSweepInterval} from '../src/space-boundaries.mjs';
import {IFS_MASSING} from '../src/wuyi-massing.mjs';
import {SCULPTURE_SITE} from '../src/wuyi-site.mjs';
const material=new T.MeshBasicMaterial(),source={state:'fixture'},near=(a,b,e=1e-5)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
const rectangle=(x=0,z=0,width=10,depth=4,yaw=0)=>rectangularPlantingRegion({x,z,width,depth,yaw});
function make(region,{y=10,profile=PLANTING_PROFILES.contour,coverRegion=region,entry={originX:0,originZ:0},support={kind:'level',id:'roof-finish',y},rotation=0,mirror=1}={}){
 const bed=createPlantingBed({id:'bed',region,coverRegion,entry,support,profile,materials:{base:material,cover:material},source}),root=new T.Group();root.position.set(entry.originX,0,entry.originZ);root.rotation.y=rotation;root.scale.x=mirror;root.add(bed.group);const index=createWalkSurfaceIndex(root);entry.furniture=index.obstacles;entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
 return{...bed,entry,root,index,dispose(){index.dispose();root.traverse(m=>m.geometry?.dispose());}};
}
const concave={polygon:[[0,0],[12,0],[12,3],[4,3],[4,12],[0,12]],holes:[]};
const holed={polygon:[[0,0],[16,0],[16,16],[0,16]],holes:[[[3,3],[3,13],[13,13],[13,3]]]};
test('concave planting uses actual cap triangles, rounded body clearance and finite vertical occupancy',()=>{
 const m=make(concave);assert.equal(m.index.evidence().surfaces,0);assert.equal(walkSurfaceAt([m.entry],2,2,10.2),null);
 assert.equal(hitsFurniture(m.entry,2,2,10),true);assert.equal(hitsFurniture(m.entry,8,8,10),false);assert.equal(segmentHitsFurniture(m.entry,{x:8,z:4,y:10},{x:8,z:11,y:10}),false);
 assert.equal(segmentHitsFurniture(m.entry,{x:2,z:-20,y:10},{x:2,z:20,y:10}),true);assert.equal(hitsFurniture(m.entry,2,2,2),false);assert.equal(hitsFurniture(m.entry,2,2,10.2),false);
 assert.equal(hitsFurniture(m.entry,8,-.49,10),true);assert.equal(hitsFurniture(m.entry,8,-.51,10),false);assert.equal(hitsFurniture(m.entry,-.4,-.4,10),false,'rounded corner, not inflated bounding box');m.dispose();
});
test('hole keeps a full-body passage and a high-speed sweep catches its physical edges',()=>{
 const m=make(holed);assert.equal(hitsFurniture(m.entry,8,8,10),false);assert.equal(segmentHitsFurniture(m.entry,{x:4,z:8,y:10},{x:12,z:8,y:10}),false);assert.equal(segmentHitsFurniture(m.entry,{x:-40,z:8,y:10},{x:40,z:8,y:10}),true);
 assert.equal(hitsFurniture(m.entry,3.49,8,10),true);assert.equal(hitsFurniture(m.entry,3.51,8,10),false);m.dispose();
});
test('every real IFS contour retains outline, source, height and exact ray/collider correspondence after shared profile and level edits',()=>{
 const entry=()=>({originX:-3072,originZ:0});
 for(const p of IFS_MASSING.plantings){
  const a=make(p,{entry:entry()}),b=make(p,{entry:entry(),y:12,profile:{...PLANTING_PROFILES.contour,coverHeight:.35}});assert.equal(a.index.obstacles.length,b.index.obstacles.length);assert.deepEqual(a.frame.polygon,b.frame.polygon);assert.equal(a.frame.source,source);near(b.frame.topY-a.frame.topY,2.15);
  for(const o of a.index.obstacles){const ray=new T.Raycaster(new T.Vector3(o.x,11,o.z),new T.Vector3(0,-1,0)),hit=ray.intersectObject(a.root,true)[0];assert.ok(hit);near(hit.point.y,o.maxY,2e-5);assert.equal(hitsFurniture(a.entry,o.x,o.z,10),true);assert.equal(hitsFurniture(b.entry,o.x,o.z,10),false);assert.equal(hitsFurniture(b.entry,o.x,o.z,12),true);}
  a.dispose();b.dispose();
 }assert.equal(IFS_MASSING.plantings.length,14);
});
test('linear container, cover and attachment top derive from one profile at different real orientations',()=>{
 for(const yaw of[.16,1.33,-2.7]){const region=rectangle(-2800,190,3.4,1.12,yaw),cover=rectangle(-2800,190,2.3,.62,yaw),options={entry:{originX:-3072,originZ:0},profile:PLANTING_PROFILES.raisedLinear,coverRegion:cover};
  const a=make(region,options),b=make(region,{...options,entry:{originX:-3072,originZ:0},profile:{...PLANTING_PROFILES.raisedLinear,baseHeight:.54}});near(b.frame.baseTopY-a.frame.baseTopY,.2);near(b.frame.topY-a.frame.topY,.2);
  near(a.index.obstacles.filter(o=>o.component==='cover')[0].minY,a.frame.baseTopY);near(b.index.obstacles.filter(o=>o.component==='cover')[0].minY,b.frame.baseTopY);assert.equal(a.root.children[0].children.length,2);a.dispose();b.dispose();
 }
});
test('actual grid peak inside the bed sets a level top; bottom is buried at the lowest contact and sculpture anchor follows edits',()=>{
 const entry={originX:0,originZ:0,terrain:{size:16,resolution:5,heights:Array(25).fill(2)}};entry.terrain.heights[12]=6;
 const support={kind:'terrain',id:'actual-grid',heightAt:(x,z)=>sampleTerrain(entry,x,z)},region=rectangle(8,8,12,12),a=make(region,{entry,support,profile:PLANTING_PROFILES.ground});near(a.frame.support.maxY,6);near(a.frame.bottomY,1.975);near(a.frame.topY,6.55);
 const b=make(region,{entry:{...entry,plantingBeds:[]},support,profile:{...PLANTING_PROFILES.ground,coverHeight:.8}});near(b.frame.topY-a.frame.topY,.25);assert.ok(a.index.obstacles.every(o=>Math.abs(o.minY-a.frame.bottomY)<1e-5));a.dispose();b.dispose();
});
test('terrain edge intersections include a triangle-diagonal extreme with no grid vertex inside',()=>{
 const entry={originX:0,originZ:0,terrain:{size:10,resolution:2,heights:[0,10,10,0]}},region=rectangle(5,5,4,2),support={kind:'terrain',heightAt:(x,z)=>sampleTerrain(entry,x,z)},m=make(region,{entry,support,profile:PLANTING_PROFILES.ground});near(m.frame.support.maxY,10);near(m.frame.support.minY,7);m.dispose();
});
test('rotation, negative coordinates, transformed mirrors and broad phase retain actual triangle footprints',()=>{
 for(const rotation of[0,.57])for(const mirror of[1,-1]){const m=make(concave,{entry:{originX:-2048,originZ:-1024},rotation,mirror}),p=new T.Vector3(2+2048,10,2+1024).applyMatrix4(m.root.matrixWorld),q=new T.Vector3(8+2048,10,8+1024).applyMatrix4(m.root.matrixWorld);assert.equal(hitsFurniture(m.entry,p.x,p.z,10),true);assert.equal(hitsFurniture(m.entry,q.x,q.z,10),false);assert.ok(m.index.obstacles.every(o=>footprintClearance(o,o.x,o.z)<=0));m.dispose();}
});
test('rounded triangle sweep interval matches dense distance samples for varied directions and acute corners',()=>{
 const triangle=[[0,0],[14,0],[.2,1]],boundary={triangle};let comparisons=0;
 for(const from of[{x:-1,z:-1},{x:3,z:.2},{x:15,z:-1},{x:0,z:3}])for(const to of[{x:8,z:1.7},{x:-1,z:.1},{x:4,z:-3},{x:16,z:.4}]){
  const interval=triangleSweepInterval(triangle,from,to,.5);for(let i=0;i<=400;i++){const t=i/400,x=from.x+(to.x-from.x)*t,z=from.z+(to.z-from.z)*t,d=footprintClearance(boundary,x,z);if(Math.abs(d-.5)<1e-7)continue;assert.equal(interval!=null&&t>=interval[0]&&t<=interval[1],d<.5);comparisons++;}
 }assert.ok(comparisons>6000);
});
test('sweep uses actual vertical interval even when actor changes level during the crossing',()=>{
 const m=make(rectangle());assert.equal(segmentHitsFurniture(m.entry,{x:-20,z:0,y:0},{x:20,z:0,y:30}),false);assert.equal(segmentHitsFurniture(m.entry,{x:-20,z:0,y:9},{x:20,z:0,y:11}),true);m.dispose();
});
test('existing structural box extraction stays exact, and model disposal clears derived planting occupancy',()=>{
 const root=new T.Group(),box=walkSolid(new T.Mesh(new T.BoxGeometry(3,4,5),material),{id:'old-box'});box.position.set(10,5,20);root.add(box);const index=createWalkSurfaceIndex(root),o=index.obstacles[0];assert.equal(o.triangle,undefined);near(o.halfAlong,1.5-1e-6);near(o.minY,3);index.dispose();assert.equal(index.obstacles.length,0);box.geometry.dispose();
 const m=make(rectangle(SCULPTURE_SITE.x,SCULPTURE_SITE.z,SCULPTURE_SITE.width,SCULPTURE_SITE.depth),{entry:{originX:-3072,originZ:0}});assert.equal(m.index.obstacles.length,2);m.dispose();assert.equal(m.index.obstacles.length,0);
});
test('invalid profiles, missing ground grid, bevels and tilted solids fail instead of inventing support',()=>{
 assert.throws(()=>make(rectangle(),{profile:{id:'bad',baseHeight:-1,coverHeight:.2}}),RangeError);assert.throws(()=>make(rectangle(),{support:{kind:'terrain',heightAt:()=>5}}),TypeError);
 const m=make(rectangle());m.root.rotation.z=.2;assert.throws(()=>createWalkSurfaceIndex(m.root),/vertical extrusion/);m.dispose();
});
