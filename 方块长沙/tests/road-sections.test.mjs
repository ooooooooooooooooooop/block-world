import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {prepareRoadSection,roadCrossSection,roadBandGeometry,roadSectionSurfaceAt,roadBandSides,roadPedestrianLayout,roadStation,roadJointPatches} from '../src/road-sections.mjs';
import {conformGroundGeometry} from '../src/city-surfaces.mjs';
import {sampleTerrain,nearestRoadSurface,hitsUnbridgedWater} from '../src/world.mjs';

const source={id:'fixture',kind:'primary',width:8,widthSource:'tag',surface:'asphalt',points:[{x:8,y:10,z:32},{x:64,y:12,z:32},{x:96,y:14,z:64}]};

function carriagewayJoint(first={},second={},ground=()=>10){
 const entry={originX:0,originZ:0};
 const a=prepareRoadSection({id:'a',kind:'residential',walkable:true,width:4,layer:'1',bridge:true,
  points:[{x:-8,y:10,z:0},{x:0,y:10,z:0}],nativeNodeIds:[1,2],stations:[0,8],sourceLength:8,...first},entry);
 const b=prepareRoadSection({id:'b',kind:'residential',walkable:true,width:4,layer:'1',bridge:true,
  points:[{x:0,y:10,z:0},{x:0,y:10,z:8}],nativeNodeIds:[2,3],stations:[0,8],sourceLength:8,...second},entry);
 const patches=roadJointPatches([a,b],entry,ground);
 for(const patch of patches)patch.geometry.dispose();
 return {a,b,patches};
}

test('native same-layer bridge ends fill the wedge without covering incident ribbons',()=>{
 const {a,b,patches}=carriagewayJoint();
 assert.equal(patches.length,1);
 const [patch]=patches;
 assert.equal(patch.nativeNodeId,2);
 assert.deepEqual(patch.roads,['a','b']);
 const p=patch.geometry.attributes.position;
 for(let i=0;i<p.count;i+=3){
  const x=(p.getX(i)+p.getX(i+1)+p.getX(i+2))/3;
  const z=(p.getZ(i)+p.getZ(i+1)+p.getZ(i+2))/3;
  assert.ok(x>0&&z<0);
  assert.equal(roadSectionSurfaceAt(a,x,z,10)?.joint,true);
  assert.equal(roadSectionSurfaceAt(b,x,z,10)?.joint,true);
 }
});

test('level bridge-to-approach join retains both source ride bands',()=>{
 const approach={bridge:false,layer:'0',groundConforming:true};
 const {a,b,patches}=carriagewayJoint({sourceTags:{oneway:'yes'}},
  {...approach,sourceTags:{bicycle:'no',oneway:'-1'}},()=>10.01);
 assert.equal(patches.length,1);
 const [{rideBands}]=patches;
 assert.deepEqual(rideBands,[a,b].map(road=>({...road.crossSection.bands[0].rideBand,road})));
 assert.equal(rideBands[0].allowed,true);
 assert.equal(rideBands[0].direction,1);
 assert.equal(rideBands.every(band=>band.allowed),false);
 const permitted=carriagewayJoint({sourceTags:{oneway:'yes'}},
  {...approach,kind:'track',sourceTags:{oneway:'-1'}}).patches[0].rideBands;
 assert.ok(permitted.every(band=>band.allowed));
 assert.deepEqual(permitted.map(band=>band.direction),[1,-1]);
 assert.ok(permitted[1].speedLimit<permitted[0].speedLimit);
 assert.ok(permitted[1].sprintLimit<permitted[0].sprintLimit);
 assert.equal(carriagewayJoint({},approach,()=>10.016).patches.length,0);
});

test('native carriageway joins exclude tunnels, clipped ends and stacked roads',()=>{
 for(const road of [
  {tunnel:true},
  {nativeNodeIds:[null,3]},
  {nativeNodeIds:['',3]},
  {stations:[1,9],sourceLength:9},
  {layer:'2'},
  {bridge:true,layer:'0'},
  {walkable:false},
 ]) assert.equal(carriagewayJoint({},road).patches.length,0,JSON.stringify(road));
});
test('sidewalk side semantics and separate/no are respected without inferring missing sidewalks',()=>{
 for(const tags of [{},{sidewalk:'no'},{sidewalk:'separate'},{'sidewalk:both':'separate'}])assert.equal(roadCrossSection({...source,sourceTags:tags}).bands.length,1);
 const section=roadCrossSection({...source,sourceTags:{sidewalk:'both','sidewalk:left':'no','sidewalk:right:width':'3 m','sidewalk:right:surface':'paving_stones'}});
 const sw=section.bands.find(b=>b.role==='sidewalk');assert.equal(sw.side,'right');assert.equal(sw.max,7);assert.equal(sw.basis,'osm-sidewalk-width');assert.equal(sw.profile.basis,'osm-surface-tag');
 const reversed=roadCrossSection({...source,sourceTags:{sidewalk:'left'}}).bands.find(b=>b.role==='sidewalk');assert.ok(reversed.max< -4);
 assert.equal(roadCrossSection({...source,kind:'footway',sourceTags:{sidewalk:'both'}}).bands.length,1);
});

test('visible triangles and queried standing footprints agree around bends and flat caps',()=>{
 const road=prepareRoadSection({...source,sourceTags:{sidewalk:'both'},groundConforming:false});
 const group=new THREE.Group(),material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide});
 for(const band of road.crossSection.bands)group.add(new THREE.Mesh(roadBandGeometry(road,band,{originX:0,originZ:0}),material));group.updateMatrixWorld(true);
 let contacts=0;
 for(let x=4;x<105;x+=1.7)for(let z=20;z<78;z+=1.7){
  const hit=new THREE.Raycaster(new THREE.Vector3(x,40,z),new THREE.Vector3(0,-1,0)).intersectObject(group,true)[0],floor=roadSectionSurfaceAt(road,x,z,0);
  assert.equal(Boolean(hit),Boolean(floor),`footprint at ${x},${z}`);
  if(hit){contacts++;assert.ok(Math.abs(hit.point.y+.03-floor.y)<2e-6);assert.ok(hit.face.normal.y>0);}
 }
 assert.ok(contacts>150);assert.equal(roadSectionSurfaceAt(road,4,32,0),null);
 group.traverse(o=>o.geometry?.dispose());material.dispose();
});

test('raised sidewalk follows exact ground triangles and closes visible kerb sides',()=>{
 const entry={originX:0,originZ:0,terrain:{resolution:3,size:128,heights:[10,12,10,11,20,10,10,11,10]}};
 const road=prepareRoadSection({...source,sourceTags:{sidewalk:'right'},groundConforming:true});entry.roads=[road];
 const band=road.crossSection.bands.find(b=>b.role==='sidewalk'),top=conformGroundGeometry(roadBandGeometry(road,band,entry),entry,sampleTerrain,band.y),side=roadBandSides(road,band,entry,sampleTerrain);
 const mesh=new THREE.Mesh(top,new THREE.MeshBasicMaterial());mesh.updateMatrixWorld();
 const hit=new THREE.Raycaster(new THREE.Vector3(40,50,37),new THREE.Vector3(0,-1,0)).intersectObject(mesh)[0],floor=nearestRoadSurface(entry,40,37);
 assert.equal(floor.role,'sidewalk');assert.ok(Math.abs(hit.point.y+.03-floor.y)<3e-6);assert.ok(side.attributes.position.count>0);assert.ok(side.attributes.position.array.every(Number.isFinite));
 top.dispose();side.dispose();mesh.material.dispose();
});

test('source-wide frames maintain identical lateral edge positions at chunk cuts',()=>{
 const p=[{x:1000,y:10,z:24},{x:1024,y:10,z:24},{x:1048,y:10,z:48}],frames=[[0,1],[-Math.SQRT1_2,Math.SQRT1_2],[-Math.SQRT1_2,Math.SQRT1_2]];
 const a=prepareRoadSection({...source,points:p.slice(0,2),frames:frames.slice(0,2)}),b=prepareRoadSection({...source,points:p.slice(1),frames:frames.slice(1)}),band=a.crossSection.bands[0];
 const ga=roadBandGeometry(a,band,{originX:0,originZ:0}),gb=roadBandGeometry(b,band,{originX:1024,originZ:0});
 for(let n=0;n<2;n++){assert.ok(Math.abs(ga.attributes.position.getX(2+n)-gb.attributes.position.getX(n)-1024)<.0001,'Float32 edge mismatch exceeds 0.1 mm');assert.equal(ga.attributes.position.getZ(2+n),gb.attributes.position.getZ(n));}
 ga.dispose();gb.dispose();
});

test('pedestrian frame interpolation stays on the same curved sidewalk and bridge deck',()=>{
 const road=prepareRoadSection({...source,bridge:true,layer:1,sourceTags:{sidewalk:'left'},groundConforming:false}),lane=roadPedestrianLayout(road);
 for(let distance=0;distance<98;distance+=2){const p=roadStation(road.points,road.frames,distance),floor=roadSectionSurfaceAt(road,p.x+p.nx*lane.laneOffset,p.z+p.nz*lane.laneOffset,0);assert.equal(floor?.role,'sidewalk');assert.ok(floor.y>10);}
});

test('player and passers-by share bridge-sidewalk water clearance while water holes stay walkable',()=>{
 const entry={originX:0,originZ:0,terrain:{resolution:2,size:128,heights:[0,0,0,0]},water:[{surface:{mode:'level',level:0},polygon:[[0,0],[128,0],[128,128],[0,128]],holes:[[[15,15],[25,15],[25,25],[15,25]]]}],roads:[prepareRoadSection({...source,bridge:true,layer:1,sourceTags:{sidewalk:'right'}})]};
 assert.equal(hitsUnbridgedWater(entry,40,37,12),false);assert.equal(hitsUnbridgedWater(entry,40,48,0),true);assert.equal(hitsUnbridgedWater(entry,20,20,0),false);
});

test('a buffered diagonal road remains visibly continuous across the final DEM tile cut',()=>{
 const points=[{x:100,y:10,z:38},{x:156,y:10,z:102}],len=Math.hypot(56,64),frames=points.map(()=>[-64/len,56/len]),group=new THREE.Group(),material=new THREE.MeshBasicMaterial();
 for(const originX of [0,128]){const entry={originX,originZ:0,terrain:{resolution:3,size:128,heights:Array(9).fill(10)}},road=prepareRoadSection({...source,points,frames,sourceTags:{sidewalk:'right'},groundConforming:true},entry);
  for(const band of road.crossSection.bands){const mesh=new THREE.Mesh(conformGroundGeometry(roadBandGeometry(road,band,entry),entry,sampleTerrain,band.y),material);mesh.position.x=originX;group.add(mesh);}
 }group.updateMatrixWorld();
 for(let t=.4;t<=.6;t+=.02)for(let lane=-3.5;lane<=5.7;lane+=.6){const x=100+56*t-64/len*lane,z=38+64*t+56/len*lane;assert.ok(new THREE.Raycaster(new THREE.Vector3(x,50,z),new THREE.Vector3(0,-1,0)).intersectObject(group,true).length,`missing tile seam ${x},${z}`);}
 group.traverse(o=>o.geometry?.dispose());material.dispose();
});

test('raised-band walls follow only the physical outline, with no walls on DEM triangulation or tile cuts',()=>{
 const entry={originX:0,originZ:0,terrain:{resolution:3,size:128,heights:[10,11,10,11,20,10,10,12,10]}},road=prepareRoadSection({...source,points:[{x:-10,y:10,z:32},{x:140,y:10,z:32}],sourceTags:{sidewalk:'right'},groundConforming:true},entry),band=road.crossSection.bands.find(b=>b.role==='sidewalk'),walls=roadBandSides(road,band,entry,sampleTerrain),p=walls.attributes.position;
 assert.ok(p.count>12);
 for(let i=0;i<p.count;i++){assert.ok(p.getX(i)>=0&&p.getX(i)<=128);assert.ok(Math.min(Math.abs(p.getZ(i)-32-band.min),Math.abs(p.getZ(i)-32-band.max))<1e-5,'internal wall or chunk-cap wall');}
 walls.dispose();
});
