import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {walkSurface,createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {decorateMetroEntrances} from '../src/metro-entrance-render.mjs';
import {SURFACE_METRO_EXITS} from '../src/wuyi-metro-exits.mjs';
import {entrancePoint,entranceTreads} from '../src/metro-entrance-profile.mjs';
import {decorateWuyiEntrances} from '../src/wuyi-entrances.mjs';
import {courtEdgesAt} from '../src/wuyi-underground.mjs';
import {createCirculation,renderCirculation,stairElevation} from '../src/circulation.mjs';
import {IFS_CIRCULATION} from '../src/wuyi-circulation-plan.mjs';
import {IFS_LEVELS,createWuyiLevelSchedules} from '../src/wuyi-levels.mjs';
import {hitsFurniture} from '../src/world.mjs';
const material=new T.MeshBasicMaterial(),near=(a,b,e=1e-5)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
const clear=g=>g.traverse(o=>o.geometry?.dispose());
function plane(id,y,{hole=false}={}){
 const shape=new T.Shape([[0,0],[10,0],[10,10],[0,10]].map(([x,z])=>new T.Vector2(x,-z)));
 if(hole)shape.holes.push(new T.Path([[4,4],[6,4],[6,6],[4,6]].map(([x,z])=>new T.Vector2(x,-z))));
 const mesh=walkSurface(new T.Mesh(new T.ShapeGeometry(shape).rotateX(-Math.PI/2),material),{id,kind:'floor'});mesh.position.y=y;return mesh;
}
test('actual transformed triangles and holes determine support without a second height formula',()=>{
 const g=new T.Group();g.position.set(1200,3,-2050);g.rotation.y=.63;const m=plane('floor',4,{hole:true});g.add(m);const index=createWalkSurfaceIndex(g),entries=[{walkSurfaceIndex:index}];
 const p=new T.Vector3(2,4,3).applyMatrix4(g.matrixWorld),hole=new T.Vector3(5,4,5).applyMatrix4(g.matrixWorld);
 const s=walkSurfaceAt(entries,p.x,p.z,p.y);assert.equal(s.id,'floor');near(s.y,p.y);assert.equal(walkSurfaceAt(entries,hole.x,hole.z,hole.y),null);
 const ray=new T.Raycaster(new T.Vector3(p.x,p.y+1,p.z),new T.Vector3(0,-1,0));near(ray.intersectObject(g,true)[0].point.y,s.y);index.dispose();clear(g);
});
test('a sloped rendered floor interpolates the same triangle as the mesh ray',()=>{
 const g=new T.Group(),m=plane('slope',0),p=m.geometry.attributes.position;
 for(let i=0;i<p.count;i++)p.setY(i,p.getX(i)*.12-p.getZ(i)*.04);g.add(m);const index=createWalkSurfaceIndex(g);
 for(const[x,z]of[[1,2],[7,8],[4.4,5.3]]){const y=x*.12-z*.04,s=walkSurfaceAt([{walkSurfaceIndex:index}],x,z,y);near(s.y,y);}
 index.dispose();clear(g);
});
test('mirrored assemblies preserve upward floors while downward faces and hidden triangles stay excluded',()=>{
 const g=new T.Group();g.scale.x=-1;const m=plane('mirror',7);g.add(m);const index=createWalkSurfaceIndex(g);near(walkSurfaceAt([{walkSurfaceIndex:index}],-2,3,7).y,7);index.dispose();clear(g);
 const hidden=new T.Group(),h=plane('draw-range',4);h.geometry.setDrawRange(0,0);hidden.add(h);const off=createWalkSurfaceIndex(hidden);assert.equal(off.evidence().triangles,0);off.dispose();clear(hidden);
 const down=new T.Group(),d=plane('ceiling',3);d.scale.y=-1;down.add(d);const underside=createWalkSurfaceIndex(down);assert.equal(underside.evidence().triangles,0);underside.dispose();clear(down);
});
test('reference height separates bridge and basement regardless of entry loading order',()=>{
 const a=new T.Group(),b=new T.Group();a.add(plane('basement',3));const bridge=plane('bridge',9);bridge.userData.walkSurface.defaultPriority=0;b.add(bridge);
 const x={walkSurfaceIndex:createWalkSurfaceIndex(a)},y={walkSurfaceIndex:createWalkSurfaceIndex(b)};
 for(const entries of[[x,y],[y,x]]){near(walkSurfaceAt(entries,2,2,3.1).y,3);near(walkSurfaceAt(entries,2,2,9.1).y,9);near(walkSurfaceAt(entries,2,2).y,9);assert.equal(walkSurfaceAt(entries,2,2,20),null);}
 x.walkSurfaceIndex.dispose();y.walkSurfaceIndex.dispose();clear(a);clear(b);
});
test('all real metro entrance profiles share actual support, preserving dimensions and source records',()=>{
 const records=JSON.stringify(SURFACE_METRO_EXITS),entry={originX:-3072,originZ:0,furniture:[]},g=new T.Group();g.position.set(entry.originX,0,entry.originZ);
 decorateMetroEntrances(g,entry,()=>62.5,new Proxy({},{get:()=>material}),null,SURFACE_METRO_EXITS);const index=createWalkSurfaceIndex(g);
 for(const e of SURFACE_METRO_EXITS)for(const tread of entranceTreads(e.profile)){
  const q=entrancePoint(e,(tread.start+tread.end)/2,-2.15*e.profile.width/6.4),y=62.6+tread.top,s=walkSurfaceAt([{walkSurfaceIndex:index}],q.x,q.z,y);assert.ok(s,e.id);near(s.y,y,.00001);
 }
 assert.equal(JSON.stringify(SURFACE_METRO_EXITS),records);assert.equal(index.evidence().surfaces,6);index.dispose();clear(g);
});
test('an actual rotated entrance crossing a chunk boundary retains its owner datum and clears on unload',()=>{
 const e={...SURFACE_METRO_EXITS[0],id:'cross-owner-fixture',x:1022,z:1022,dx:Math.SQRT1_2,dz:Math.SQRT1_2},entry={originX:0,originZ:0,furniture:[]},g=new T.Group();
 decorateMetroEntrances(g,entry,()=>30,new Proxy({},{get:()=>material}),null,[e]);entry.walkSurfaceIndex=createWalkSurfaceIndex(g);
 const q=entrancePoint(e,10,-2.15),top=entranceTreads(e.profile).find(t=>10<t.end).top,s=walkSurfaceAt([{},entry],q.x,q.z,30.1+top);assert.ok(q.x>1024&&q.z>1024);near(s.y,30.1+top);
 entry.walkSurfaceIndex.dispose();assert.equal(walkSurfaceAt([entry],q.x,q.z,30.1+top),null);assert.equal(entry.walkSurfaceIndex.evidence().triangles,0);clear(g);
});
test('the curved court, stairs, gallery, bridge and underground foyer expose their actual meshes',()=>{
 const entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]},g=new T.Group();g.position.set(entry.originX,0,entry.originZ);
 const base=(e,x,z)=>62.5+(z-124)*.0035+(x+2864)*.0013;
 decorateWuyiEntrances(g,entry,base,new Proxy({},{get:()=>material}),null);const index=createWalkSurfaceIndex(g);
 for(const[x,z,y,id]of[[(courtEdgesAt(30).west+courtEdgesAt(30).east)/2,30,56,'wuyi-court-lower'],[-2825,5.3,62.2,'wuyi-court-bridge'],[courtEdgesAt(40).east-2.3,40,59.2,'wuyi-court-gallery'],[-2835.4,95.307,56.1,'wuyi-portal-6C'],[-2821,99,58.6,'south-grand-stair'],[-2823,-57,58,'north-commercial-stair']]){
  const s=walkSurfaceAt([ {walkSurfaceIndex:index}],x,z,y);assert.equal(s?.id,id);const ray=new T.Raycaster(new T.Vector3(x,s.y+.05,z),new T.Vector3(0,-1,0),0,.1),hit=ray.intersectObject(g,true).find(h=>h.face.normal.y>.5&&!h.object.material.transparent);assert.ok(hit,id);near(hit.point.y,s.y,.03);
 }
 index.dispose();clear(g);
});
test('IFS named floor and pitch changes reach the same common support index on every connector',()=>{
 for(const pitch of[6.6,7.2]){
  const levels=createWuyiLevelSchedules({ifsRetailPitch:pitch})['527545435'],c=createCirculation(IFS_CIRCULATION,{levels,baseElevation:62.5}),entry={originX:-3072,originZ:0,furniture:[]},g=new T.Group();g.position.set(entry.originX,0,entry.originZ);g.add(renderCirculation(c,entry,{floor:material,metal:material,glass:material,light:material}));const index=createWalkSurfaceIndex(g);
  for(const s of c.stairs)for(const t of[.1,.3,.5,.7,.9]){const at=s.length*t,x=s.from.x+s.tx*at,z=s.from.z+s.tz*at,y=stairElevation(s,at),found=walkSurfaceAt([{walkSurfaceIndex:index}],x,z,y);assert.equal(found?.id,`${c.id}:${s.id}`);near(found.y,y,.025);assert.ok(found.level.includes(s.from.level));}
  index.dispose();clear(g);
 }
});
test('declared G2 room cuts its stair base while other bases, all real treads and riser seams stay solid',()=>{
 const entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]},g=new T.Group();g.position.set(entry.originX,0,entry.originZ);
 decorateWuyiEntrances(g,entry,(e,x,z)=>62.5+(z-124)*.0035+(x+2864)*.0013,new Proxy({},{get:()=>material}),null);const index=createWalkSurfaceIndex(g);entry.furniture.push(...index.obstacles);
 const x=-2821,z=106,lower=walkSurfaceAt([{walkSurfaceIndex:index}],x,z,55.9),top=walkSurfaceAt([{walkSurfaceIndex:index}],x,z,60.9);
 assert.ok(lower&&top&&top.y-lower.y>3);assert.equal(hitsFurniture(entry,x,z,lower.y),false,'sourced G2 room removes only its declared stair-base prism');assert.equal(hitsFurniture(entry,x,z,top.y),false,'remaining slab supports its original tread');
 assert.equal(hitsFurniture(entry,-2829,z,lower.y),true,'the undeclared adjacent base stays closed');assert.ok(entry.undergroundEvidence.transit.receiverChanges.length>0);
 const seam=walkSurfaceAt([{walkSurfaceIndex:index}],x,99,58.5684);
 assert.equal(hitsFurniture(entry,x,99,seam.y),false,'Float32 overlap at a shared riser must not reject a supported saved position');
 assert.equal(hitsFurniture(entry,x,99.00001,seam.y),true,'a position inside the higher riser still blocks the lower foot height');
 assert.ok(index.obstacles.length>70);index.dispose();assert.equal(index.obstacles.length,0);clear(g);
});
