import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {terrainEdgeCuts} from '../src/city-surfaces.mjs';
import {sampleTerrain} from '../src/world.mjs';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';

test('shared side-wall cuts make every skew edge segment linear on actual terrain triangles',()=>{
 const entry={originX:-128,originZ:-128,terrain:{size:32,resolution:5,heights:Array.from({length:25},(_,i)=>(i*17)%23)}},a=[-125.7,-121.1],b=[-99.4,-98.3];
 for(const [lo,hi]of [[0,1],[.25,.75]]){
  const cuts=terrainEdgeCuts(a,b,entry,{lo,hi});assert.ok(cuts.length>4);assert.equal(cuts[0],lo);assert.equal(cuts.at(-1),hi);
  const at=t=>sampleTerrain(entry,a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t);
  for(let i=1;i<cuts.length;i++){const x=cuts[i-1],y=cuts[i];assert.ok(y>x);assert.ok(Math.abs(at((x+y)/2)-(at(x)+at(y))/2)<1e-8);}
 }
});

test('a foundation closes a narrow terrain trough missed by fixed 16m samples without changing roof height',()=>{
 const entry={key:'0_0',originX:0,originZ:0,terrain:{size:16,resolution:5,heights:Array(25).fill(10)}};entry.terrain.heights[1]=0;
 const b={id:'trough',height:6,polygon:[[0,0],[16,0],[16,16],[0,16],[0,0]],assetSource:{key:'way/1',tags:{building:'yes'}}};
 const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),g=createBuildingGeometry(b,entry).geometry;
 const m=kit.create(b,g,10,entry,undefined,{sampleGround:(x,z)=>sampleTerrain(entry,x,z)});m.updateMatrixWorld(true);
 try{
  assert.equal(m.userData.building.heightMeters,6);assert.equal(m.userData.building.foundationDropMetres,10);
  assert.ok(new THREE.Raycaster(new THREE.Vector3(4,5,-2),new THREE.Vector3(0,0,1),0,4).intersectObject(m).length>0);
  g.computeBoundingBox();assert.equal(g.boundingBox.max.y,6);assert.equal(g.boundingBox.min.y,-10);
  for(const a of Object.values(g.attributes))assert.equal(a.count,g.attributes.position.count);
 }finally{g.dispose();kit.dispose();surfaces.dispose();}
});

test('the runtime samples a mixed-grid boundary continuously and agrees with rendered mesh rays',()=>{
 const a={originX:0,originZ:0,terrain:{size:16,resolution:3,heights:[0,4,8,2,6,10,4,8,12]}};
 const b={originX:16,originZ:0,terrain:{size:16,resolution:5,heights:Array.from({length:25},(_,i)=>8+i%5*2+Math.floor(i/5))}};
 for(const z of[0,1.2,7.1,14.9,16])assert.ok(Math.abs(sampleTerrain(a,16,z)-sampleTerrain(b,16,z))<1e-9);
 const t=b.terrain,p=[],idx=[];for(let z=0;z<5;z++)for(let x=0;x<5;x++)p.push(16+x*4,t.heights[z*5+x],z*4);
 for(let z=0;z<4;z++)for(let x=0;x<4;x++){const k=z*5+x;idx.push(k,k+5,k+1,k+1,k+5,k+6);}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();const material=new THREE.MeshBasicMaterial(),m=new THREE.Mesh(g,material);m.updateMatrixWorld(true);
 try{for(const [x,z]of [[17.1,3.9],[23.2,6.8],[29.3,14.2]]){const hit=new THREE.Raycaster(new THREE.Vector3(x,50,z),new THREE.Vector3(0,-1,0)).intersectObject(m)[0];assert.ok(hit);assert.ok(Math.abs(hit.point.y-sampleTerrain(b,x,z))<1e-6);}}
 finally{g.dispose();material.dispose();}
});
