import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {prepareRoadSection,roadBandGeometry,roadBridgeSection,closeRoadDeckGeometry,roadJointPatches} from '../src/road-sections.mjs';
import {walkSurface,walkSolid,createWalkSurfaceIndex,walkFootprintFits} from '../src/walk-spaces.mjs';
import {segmentHitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';

test('orange west underpass keeps the production body clear of every actual deck band in all 58 directions',()=>{
 const tile=JSON.parse(fs.readFileSync('data/chunks/-5_0.json','utf8'));
 const e={originX:tile.ix*1024,originZ:tile.iz*1024,group:new THREE.Group()};
 e.group.position.set(e.originX,0,e.originZ);
 const material=new THREE.MeshBasicMaterial(),geometries=[];
 for(const raw of tile.roads.filter(r=>['52072501','52072535'].includes(r.id))){
  const r=prepareRoadSection({...raw,groundConforming:false,points:raw.points.map(([x,y,z])=>({x,y,z}))},e);
  for(const band of r.crossSection.bands){
   const section=roadBridgeSection(r,band);if(!section)continue;
   const g=closeRoadDeckGeometry(roadBandGeometry(r,band,e),e,section.depth),mesh=new THREE.Mesh(g,material);
   geometries.push(g);walkSolid(mesh,{id:r.id+':'+band.role,mode:'profiled-solid',walkableCap:true,footContactSkin:.025});e.group.add(mesh);
  }
 }
 e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture=e.walkSurfaceIndex.obstacles;
 let directions=0;
 try{
  assert.deepEqual(ACTOR_BODY,{radius:.47,height:1.82,gap:.05});
  for(const r of tile.roads.filter(r=>['1030960408','1030960409','1198442727','553071073'].includes(r.id))){
   const points=r.points.filter(p=>p[2]>15&&p[2]<110).map(([x,y,z])=>({x,y:y+.15,z}));
   for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,d=dx*dx+dz*dz;
    const floor=(x,z)=>a.y+(b.y-a.y)*((x-a.x)*dx+(z-a.z)*dz)/d;
    for(const[from,to]of[[a,b],[b,a]]){
     assert.equal(segmentHitsFurniture(e,from,to,floor,ACTOR_BODY),false,`${r.id} segment ${i} full-body slab sweep`);directions++;
    }
   }
  }
  assert.equal(directions,58);
 }finally{e.walkSurfaceIndex.dispose();geometries.forEach(g=>g.dispose());material.dispose();}
});

test('only declared fitted native vehicle abutments receive finite-width seam support',()=>{
 const e={originX:0,originZ:0},material=new THREE.MeshBasicMaterial();
 const make=(id,points,nativeNodeIds,more={})=>prepareRoadSection({id,kind:'primary',width:6,
  points:points.map(([x,y,z])=>({x,y,z})),nativeNodeIds,elevationMode:'elevated',...more},e);
 const approach=make('approach',[[-10,4,-1],[0,4,0]],[1,2],{elevationClaim:{method:'native-joined-controlled-deck-approach',estimated:true}});
 const bridge=make('bridge',[[0,4,0],[10,4,-1]],[2,3],{bridge:true,layer:'2'});
 assert.equal(roadJointPatches([{...approach,elevationClaim:null},bridge],e,()=>0).length,0);
 assert.equal(roadJointPatches([approach,{...bridge,nativeNodeIds:[99,3]}],e,()=>0).length,0);
 const patches=roadJointPatches([approach,bridge],e,()=>0);
 assert.equal(patches.length,1);assert.equal(patches[0].nativeNodeId,2);
 e.group=new THREE.Group();
 for(const r of [approach,bridge])for(const b of r.crossSection.bands){const m=new THREE.Mesh(roadBandGeometry(r,b,e),material);walkSurface(m,{id:r.id,footprintOnly:true});e.group.add(m);}
 for(const p of patches){const m=new THREE.Mesh(p.geometry,material);walkSurface(m,{id:'native-joint',footprintOnly:true});e.group.add(m);}
 e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);
 try{assert.ok(walkFootprintFits([e],0,0,4.12,ACTOR_BODY.radius+ACTOR_BODY.gap));}
 finally{e.walkSurfaceIndex.dispose();e.group.traverse(o=>o.geometry?.dispose());material.dispose();}
});
