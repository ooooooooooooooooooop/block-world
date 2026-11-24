import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {waterHeightAt,applyWaterSurface,waterShoreGeometry} from '../src/water-bodies.mjs';
import {sampleTerrain,hitsUnbridgedWater} from '../src/world.mjs';
import {prepareRoadSection} from '../src/road-sections.mjs';
import {verticalSurfaceUV} from '../src/city-surfaces.mjs';
import {walkSurface,createWalkSurfaceIndex} from '../src/walk-spaces.mjs';

test('level and flow models keep one source-wide vertical definition',()=>{
 const lake={surface:{mode:'level',level:30.2}},river={surface:{mode:'flow-profile',points:[[0,30,0],[128,28,0],[256,27,0]]}};
 assert.equal(waterHeightAt(lake,12,40),30.2);
 assert.equal(waterHeightAt(river,64,-10),29);assert.equal(waterHeightAt(river,64,10),29);
 assert.throws(()=>waterHeightAt({sourceKey:'way/5'},0,0),/no valid/);
});

test('two local meshes share exactly the same world-height at a tile seam',()=>{
 const water={surface:{mode:'flow-profile',points:[[0,30,0],[128,29.3,0],[256,28,0]]}};
 const values=[];
 for(const originX of [0,128]){
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([128-originX,0,0,128-originX,0,64,128-originX,0,128],3));
  applyWaterSurface(g,water,{originX,originZ:0});values.push(Array.from(g.attributes.position.array).filter((_,i)=>i%3===1));g.dispose();
 }
 assert.deepEqual(values[0],values[1]);
});

test('a bridge under the water surface cannot bypass the shared water barrier',()=>{
 const entry={originX:0,originZ:0,terrain:{resolution:2,size:128,heights:[0,0,0,0]},water:[{surface:{mode:'level',level:10},polygon:[[0,0],[128,0],[128,128],[0,128]],holes:[[[40,40],[60,40],[60,60],[40,60]]]}],roads:[]};
 const road=y=>prepareRoadSection({id:'4',kind:'footway',width:4,bridge:true,points:[{x:0,y,z:30},{x:128,y,z:30}],sourceTags:{}});
 entry.roads=[road(8)];assert.equal(hitsUnbridgedWater(entry,64,30,8),true);
 entry.roads=[road(14)];assert.equal(hitsUnbridgedWater(entry,64,30,14),false);
 assert.equal(hitsUnbridgedWater(entry,50,50,0),false);
});

test('real public bridge support above water passes while submerged, overhead, private and partial support stays blocked',()=>{
 const entry={originX:0,originZ:0,terrain:{resolution:2,size:128,heights:[0,0,0,0]},water:[{surface:{mode:'level',level:10},polygon:[[0,0],[128,0],[128,128],[0,128]],holes:[]}],roads:[]};
 const deck=(y,metadata={})=>{entry.walkSurfaceIndex?.dispose();const group=new THREE.Group(),mesh=walkSurface(new THREE.Mesh(new THREE.PlaneGeometry(12,4).rotateX(-Math.PI/2)),{id:'built-bridge',kind:'floor',...metadata});mesh.position.set(64,y,30);group.add(mesh);entry.walkSurfaceIndex=createWalkSurfaceIndex(group);};
 deck(12);assert.equal(hitsUnbridgedWater(entry,64,30,12),false);assert.equal(hitsUnbridgedWater(entry,64,30,0),true,'An overhead floor is not foot support');assert.equal(hitsUnbridgedWater(entry,64,31.9,12),true,'Body cannot stand on a tiny edge contact');
 deck(8);assert.equal(hitsUnbridgedWater(entry,64,30,8),true);
 deck(12,{public:false});assert.equal(hitsUnbridgedWater(entry,64,30,12),true);
 deck(12,{footprintOnly:true});assert.equal(hitsUnbridgedWater(entry,64,30,12),true,'Terrain footprint patches do not become a bridge');entry.walkSurfaceIndex.dispose();
});

test('bank face uses level wall-plane courses that continue across a chunk seam',()=>{
 const water={surface:{mode:'level',level:20},shoreLines:[[[100,30],[156,72]]]};
 const faces=[0,128].map(originX=>{const entry={originX,originZ:0,terrain:{resolution:3,size:128,heights:Array(9).fill(21)}};return{entry,g:verticalSurfaceUV(waterShoreGeometry(water,entry,()=>21),entry,2)};});
 const along=([x,z])=>(x*56+z*42)/70;
 for(const {entry,g} of faces){
  const p=g.attributes.position,uv=g.attributes.uv;assert.ok(p.count>=6);
  for(let i=0;i<p.count;i++){
   assert.ok(Math.abs(uv.getY(i)-p.getY(i)/2)<1e-5,'V is world height');
   assert.ok(Math.abs(uv.getX(i)-along([p.getX(i)+entry.originX,p.getZ(i)+entry.originZ])/2)<1e-4,'U is world distance along the bank');
  }
  g.dispose();
 }
});

test('bank face top follows exact DEM triangles and bottom follows the water model',()=>{
 const entry={originX:0,originZ:0,terrain:{resolution:3,size:128,heights:[30,34,38,31,36,40,33,37,42]}},water={surface:{mode:'level',level:28},shoreLines:[[[4,12],[122,108]]]};
 const g=waterShoreGeometry(water,entry,sampleTerrain),p=g.attributes.position;
 assert.ok(p.count>6);
 for(let i=0;i<p.count;i++){
  const y=p.getY(i),ground=sampleTerrain(entry,p.getX(i),p.getZ(i));
  assert.ok(Math.abs(y-28)<1e-4||Math.abs(y-ground)<1e-4);
 }
 g.dispose();
});
