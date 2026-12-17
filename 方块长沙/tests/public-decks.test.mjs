import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {createWalkSurfaceIndex,walkSurfaceAt,walkFootprintFits} from '../src/walk-spaces.mjs';
import {compactAreaDecks,assembleCompactAreaDeck} from '../src/public-decks.mjs';
const read=p=>JSON.parse(fs.readFileSync(new URL('../'+p,import.meta.url),'utf8'));
const kit={catalog:read('data/public-areas.json')},chunk=read('data/chunks/-5_1.json');
const entry=d=>({key:d.key,originX:d.ix*1024,originZ:d.iz*1024,terrain:{size:1024},group:new THREE.Group()});
test('real source area has one finished cap and retains both independently connected stair nodes',()=>{
 const e=entry(chunk);e.group.position.set(e.originX,0,e.originZ);const areas=compactAreaDecks(chunk,e,kit);assert.equal(areas.length,1);const area=areas[0];assert.equal(area.id,'1546045022');assert.deepEqual(area.anchors.map(a=>a.id).sort(),[14061879958,14061879963]);
 for(const a of area.anchors)assert.ok(Math.abs(area.height(a.point.x,a.point.z)-a.point.y)<1e-8);
 const material=new THREE.MeshBasicMaterial(),mesh=assembleCompactAreaDeck(area,e,material,null,g=>g);e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);
 try{const [a,b]=area.interior,x=(a.x+b.x)/2,z=(a.z+b.z)/2,y=area.height(x,z)+.12,support=walkSurfaceAt([e],x,z,y);assert.ok(support);assert.ok(Math.abs(support.y-y)<1e-4);assert.ok(walkFootprintFits([e],x,z,y,.525));assert.equal(mesh.userData.walkSolid.walkableCap,true);assert.equal(e.walkConnections[0].physicalValidation,'body');}
 finally{e.walkSurfaceIndex.dispose();mesh.geometry.dispose();material.dispose();}
});
test('unknown road crossings, submerged areas or missing source joints cannot be silently flattened',()=>{
 const clone=()=>structuredClone(chunk),testData=d=>compactAreaDecks(d,entry(d),kit);
 let d=clone();d.roads.push({id:'crossing',kind:'footway',nativeNodeIds:[1,2],points:[[-4337,30,1141],[-4327,30,1141]]});assert.equal(testData(d).length,0);
 d=clone();d.water.push({polygon:[[-4332.2,1140.8],[-4331.8,1140.8],[-4331.8,1141.2],[-4332.2,1141.2],[-4332.2,1140.8]],holes:[]});assert.equal(testData(d).length,0);
 d=clone();d.roads=d.roads.filter(r=>r.id!=='1546045021');assert.equal(testData(d).length,0);
 d=clone();d.roads.push({id:'far-road',kind:'footway',nativeNodeIds:[1,2],points:[[-4400,30,1100],[-4390,30,1100]]});assert.equal(testData(d).length,1);
});
test('the other two real source regions are withheld when they lack this section contract',()=>{
 for(const key of ['-6_3','3_-1']){const d=read('data/chunks/'+key+'.json');assert.equal(compactAreaDecks(d,entry(d),kit).length,0);}
});
