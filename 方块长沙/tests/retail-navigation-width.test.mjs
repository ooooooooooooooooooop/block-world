import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {WUYI} from '../src/wuyi-data.mjs';
import {IFS_STREET_RETAIL} from '../src/wuyi-retail.mjs';
import {retailEdgeForSpan,composeRetailShell,createRetailFrontage,retailPoint} from '../src/retail-frontage.mjs';
import {npcPathLayout} from '../src/world.mjs';
import {ACTOR_BODY,sweepActors} from '../src/actor-motion.mjs';
test('real doorway width reaches common body-clearance planning once and permits opposing people to pass',()=>{
  const polygon=WUYI.features['527545435'].polygon,requests=IFS_STREET_RETAIL.filter(r=>['ifs-hermes','ifs-zegna'].includes(r.id)).map(record=>{
    const edge=retailEdgeForSpan(polygon,record.sourceSpan);return{edge,record:{...record,from:edge.from,to:edge.to}};
  });
  const shell=composeRetailShell(polygon,requests,{baseElevation:62.5,ceilingHeight:37.2,floorAt:()=>62.5});
  const material=new THREE.MeshLambertMaterial(),materials=Object.fromEntries(['pavement','glow','cream','clearGlass','dark','trim','orange','wood','aqua','red','retailMarble'].map(k=>[k,material]));
  const box=(g,m,x,y,z,w,h,d)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);mesh.position.set(x,y+h/2,z);g.add(mesh);return mesh;};
  for(const retail of shell.frontages){
    const entry={originX:-3072,originZ:0},made=createRetailFrontage({retail,entry,baseElevation:62.5,materials,box,beam:()=>{},sign:()=>{}}),f=made.frame,path=entry.pedestrianPaths[0],lane=npcPathLayout(path,0);
    assert.equal(path.width,f.doorWidth);assert.ok(lane.maxLane-lane.minLane>2*ACTOR_BODY.radius+ACTOR_BODY.gap);
    const p=(along,lateral)=>({...retailPoint(f,along,f.doorOffset+lateral),y:f.walkingElevation});
    assert.equal(sweepActors(p(1,lane.minLane),p(-1,lane.minLane),[{id:'opposite',...p(-.7,lane.maxLane)}]),null);
    if(f.id==='ifs-hermes'){
      const legacy=npcPathLayout({...path,width:f.doorWidth-.8},0);
      assert.ok(sweepActors(p(1,legacy.minLane),p(-1,legacy.minLane),[{id:'opposite',...p(-.7,legacy.maxLane)}]));
    }
    made.group.traverse(o=>o.geometry?.dispose());
  }
  material.dispose();
});
