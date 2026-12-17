import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {closeRoadDeckGeometry,prepareRoadSection,roadBandGeometry} from '../src/road-sections.mjs';
import {walkSurface,walkSolid,createWalkSurfaceIndex,walkSurfaceAt,walkFootprintFits} from '../src/walk-spaces.mjs';
import {hitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';

test('coincident serialized stations leave a visible, supported and solid cap while genuine repeated faces still fail',()=>{
 const top=()=>{const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,1,0,10,1,0,10,1,0,0,1,10],3));return g;};
 const g=top();g.setIndex([0,2,1,0,3,1]);
 const closed=closeRoadDeckGeometry(g,{originX:0,originZ:0},.3),material=new T.MeshBasicMaterial(),mesh=new T.Mesh(closed,material),entry={group:new T.Group()};
 walkSurface(mesh,{id:'cap'});walkSolid(mesh,{id:'cap',kind:'native-bridge-deck',mode:'profiled-solid',walkableCap:true,footContactSkin:.025});entry.group.add(mesh);entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);entry.furniture=entry.walkSurfaceIndex.obstacles;
 try{const support=walkSurfaceAt([entry],1,1,1);assert.ok(support);assert.equal(support.y,1);assert.ok(walkFootprintFits([entry],1,1,1,.525));assert.equal(hitsFurniture(entry,1,1,0,ACTOR_BODY),true);assert.equal(new T.Raycaster(new T.Vector3(1,3,1),new T.Vector3(0,-1,0)).intersectObject(mesh)[0].point.y,1);}finally{entry.walkSurfaceIndex.dispose();closed.dispose();material.dispose();}
 const invalid=top();invalid.setIndex([0,3,1,0,3,1,0,3,1]);assert.throws(()=>closeRoadDeckGeometry(invalid,{originX:0,originZ:0},.3),/non-manifold/);invalid.dispose();
});

test('actual shared-deck ribbons survive centimetre station quantization without changing native identities',async()=>{
 const d=JSON.parse(await readFile(new URL('../data/chunks/-3_-4.json',import.meta.url),'utf8')),entry={originX:d.ix*d.terrain.size,originZ:d.iz*d.terrain.size};
 for(const id of ['389264633','391300067']){const source=d.roads.find(r=>r.id===id);assert.ok(source);const road=prepareRoadSection({...source,points:source.points.map(([x,y,z])=>({x,y,z}))},entry),ids=[...road.nativeNodeIds],band=road.crossSection.bands.find(b=>b.role==='walkway'),closed=closeRoadDeckGeometry(roadBandGeometry(road,band,entry),entry,.36);assert.ok(closed.userData.roadDeckSection.closed);assert.deepEqual(road.nativeNodeIds,ids);closed.dispose();}
});

test('an almost-collinear cut vertex cannot become a junction on multiple edges of one cap',()=>{
 // Real cut geometry from the east bridgehead: a sub-millimetre sliver lies
 // near a shared endpoint, with three distinct valid neighbouring triangles.
 const v=[
  470.8623046875,40.780006408691406,104.41899108886719,470.86224365234375,40.779998779296875,104.4190902709961,471.65960693359375,40.875450134277344,104.44773864746094,
  470.8623046875,40.780006408691406,104.41899108886719,471.65960693359375,40.875450134277344,104.44773864746094,471.65960693359375,40.875450134277344,104.44768524169922,
  472.532958984375,40.97999954223633,104.47911834716797,471.65960693359375,40.875450134277344,104.44768524169922,471.65960693359375,40.875450134277344,104.44773864746094
 ];
 const top=new T.BufferGeometry();top.setAttribute('position',new T.Float32BufferAttribute(v,3));
 const closed=closeRoadDeckGeometry(top,{originX:0,originZ:0},.36);assert.ok(closed.userData.roadDeckSection.closed);assert.ok(closed.attributes.position.count>=18);closed.dispose();
});
