import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {roadSurfaceProfile,landSurfaceProfile,conformGroundGeometry,horizontalSurfaceUV,createRoadWetness} from '../src/city-surfaces.mjs';
import {waterShoreGeometry} from '../src/water-bodies.mjs';
import {sampleTerrain,nearestRoadSurface} from '../src/world.mjs';

test('physical surface evidence overrides road-class defaults; urban uses are not fabricated pavement',()=>{
  assert.equal(roadSurfaceProfile({kind:'footway',surface:'gravel'}).texture,'gravel');
  assert.equal(roadSurfaceProfile({kind:'pedestrian'}).texture,'paving');
  assert.equal(roadSurfaceProfile({kind:'path'}).texture,'earth');
  assert.equal(roadSurfaceProfile({kind:'footway'}).basis,'labelled-highway-class-default');
  for(const kind of ['residential','commercial','retail','industrial'])assert.equal(landSurfaceProfile({kind}),null);
  assert.equal(landSurfaceProfile({kind:'residential',tags:{surface:'paving_stones'}}).basis,'osm-surface-tag');
});

test('large overlays follow every terrain triangle and retain polygon holes',()=>{
  const outline=new THREE.Shape([new THREE.Vector2(0,0),new THREE.Vector2(128,0),new THREE.Vector2(128,-128),new THREE.Vector2(0,-128)]);
  const hole=new THREE.Path([new THREE.Vector2(48,-48),new THREE.Vector2(80,-48),new THREE.Vector2(80,-80),new THREE.Vector2(48,-80)]);outline.holes.push(hole);
  const source=new THREE.ShapeGeometry(outline);source.rotateX(-Math.PI/2);
  const entry={originX:0,originZ:0,terrain:{resolution:3,size:128,heights:[0,0,0,0,20,0,0,0,0]}};
  const geometry=conformGroundGeometry(source,entry,sampleTerrain),p=geometry.attributes.position,index=geometry.index;
  assert.ok(index.count>source.index.count);
  for(let i=0;i<index.count;i+=3){
    const a=new THREE.Vector3().fromBufferAttribute(p,index.getX(i)),b=new THREE.Vector3().fromBufferAttribute(p,index.getX(i+1)),c=new THREE.Vector3().fromBufferAttribute(p,index.getX(i+2));
    const middle=a.clone().add(b).add(c).multiplyScalar(1/3);
    assert.ok(Math.abs(middle.y-sampleTerrain(entry,middle.x,middle.z)-.055)<2e-5);
    assert.ok(new THREE.Vector3().crossVectors(b.clone().sub(a),c.clone().sub(a)).y>=-1e-6);
  }
  const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));mesh.updateMatrixWorld();
  assert.equal(new THREE.Raycaster(new THREE.Vector3(64,30,64),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length,0,'hole filled by terrain overlay');
  assert.ok(new THREE.Raycaster(new THREE.Vector3(32,30,32),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length>0);
  geometry.dispose();mesh.material.dispose();
});

test('horizontal UVs share metre coordinates across chunk boundaries and after cuts',()=>{
  const make=x=>new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute([x,0,0],3));
  const a=horizontalSurfaceUV(make(1024),{originX:0,originZ:0},4),b=horizontalSurfaceUV(make(0),{originX:1024,originZ:0},4);
  assert.equal(a.attributes.uv.getX(0),b.attributes.uv.getX(0));a.dispose();b.dispose();
});

test('at-grade standing follows terrain even when old road heights differ; bridges retain a separate deck',()=>{
 const entry={originX:0,originZ:0,terrain:{resolution:3,size:128,heights:[0,0,0,0,20,0,0,0,0]},roads:[
  {id:'ground',points:[{x:0,y:999,z:32},{x:128,y:999,z:32}],width:8,groundConforming:true},
  {id:'bridge',points:[{x:0,y:50,z:32},{x:128,y:50,z:32}],width:8,bridge:true,layer:1},
 ]};
 const ground=sampleTerrain(entry,64,32),lower=nearestRoadSurface(entry,64,32,ground),upper=nearestRoadSurface(entry,64,32,50);
 assert.equal(lower.id,'ground');assert.ok(Math.abs(lower.y-ground-.15)<1e-9);
 assert.equal(upper.id,'bridge');assert.ok(Math.abs(upper.y-50.15)<2e-6,'bridge surface differs from its Float32 rendered deck');
});

test('wet rain road shader uses distance-faded water film without C-shaped ripple rings',()=>{
 const wetness=createRoadWetness();
 const material=wetness.apply(new THREE.MeshLambertMaterial());
 const shader={...THREE.ShaderLib.lambert,uniforms:{}};
 material.onBeforeCompile(shader);
 assert.doesNotMatch(shader.fragmentShader,/rippleFacing|ringOffset|rippleSheen/);
 assert.match(shader.fragmentShader,/wetFilm/);
 assert.match(shader.fragmentShader,/wetDistFade/);
 assert.match(shader.fragmentShader,/wetFresnel/);
 material.dispose();
});

test('waterShoreGeometry clamps submerged terrain to water level and skips zero-height slivers',()=>{
 const entry={originX:0,originZ:0,terrain:{resolution:2,size:16,heights:[18,18,18,18]}};
 const submerged=waterShoreGeometry({sourceKey:'relation/8727387',shoreLines:[[[2,2],[10,2]]],surface:{mode:'level',level:20}},entry,()=>18);
 assert.equal(submerged.attributes.position.count,0);
 submerged.dispose();
});
