import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBuildingGeometry,partitionFacadeBands} from '../src/building-facade.mjs';
import {WUYI_CLADDING,wuyiFacadeBands} from '../src/wuyi-place.mjs';
import {WUYI} from '../src/wuyi-data.mjs';
import {resolveWuyiHeight} from '../src/wuyi-heights.mjs';
import {heiwadoCurvedFootprint} from '../src/wuyi-site.mjs';

const area=g=>{const p=g.attributes.position;let total=0;for(let i=0;i<p.count;i+=3){const a=new THREE.Vector3().fromBufferAttribute(p,i),b=new THREE.Vector3().fromBufferAttribute(p,i+1),c=new THREE.Vector3().fromBufferAttribute(p,i+2);total+=b.sub(a).cross(c.sub(a)).length()/2;}return total;};
const bands=[{id:'base',minHeight:0,maxHeight:4},{id:'body',minHeight:4,maxHeight:10}];
const near=(a,b,tolerance=1e-4)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`);

test('partitioning rotated concave walls preserves surface area and courtyard holes without adding interior caps',()=>{
  const rotate=ring=>ring.map(([x,z])=>[x*.8-z*.6+200,x*.6+z*.8+100]);
  const b={polygon:rotate([[0,0],[12,0],[12,4],[8,4],[8,12],[0,12],[0,0]]),holes:[rotate([[2,2],[2,4],[4,4],[4,2],[2,2]])]};
  const g=createBuildingGeometry(b,{originX:192,originZ:96},{heightMeters:10}).geometry,before=Array.from(g.attributes.position.array),parts=partitionFacadeBands(g,bands);
  near(parts.reduce((sum,p)=>sum+area(p.geometry),0),area(g),.002);
  assert.deepEqual(Array.from(g.attributes.position.array),before);
  const roof=parts.find(p=>p.band.id==='roof').geometry,n=roof.attributes.normal,p=roof.attributes.position;
  for(let i=0;i<p.count;i++)assert.ok(Math.abs(n.getY(i))>.99);
  const m=new THREE.Mesh(roof,new THREE.MeshBasicMaterial({side:THREE.DoubleSide})),ray=new THREE.Raycaster(new THREE.Vector3(200+3*.8-3*.6-192,20,100+3*.6+3*.8-96),new THREE.Vector3(0,-1,0));
  m.updateMatrixWorld();assert.equal(ray.intersectObject(m).length,0);
  for(const part of parts){if(part.band.id!=='roof'){part.geometry.computeBoundingBox();assert.ok(part.geometry.boundingBox.min.y>=part.band.minHeight-1e-6);assert.ok(part.geometry.boundingBox.max.y<=part.band.maxHeight+1e-6);}part.geometry.dispose();}
  g.dispose();m.material.dispose();
});

test('a boundary vertex retains interpolated UV, RGBA alpha and atlas identity from an indexed source triangle',()=>{
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,4,8,0,0,8,0],3));g.setIndex([0,1,2]);g.computeVertexNormals();
  g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,1,0,1],2));g.setAttribute('color',new THREE.Float32BufferAttribute([.2,.3,.4,.2,.8,.9,1,.8,.8,.9,1,.8],4));g.setAttribute('facadeTile',new THREE.Float32BufferAttribute([2,2,2],1));
  const original=Array.from(g.attributes.color.array),parts=partitionFacadeBands(g,[{id:'low',minHeight:0,maxHeight:4},{id:'high',minHeight:4,maxHeight:8}]);let boundaries=0;
  for(const part of parts){const {position:p,uv:u,color:c,facadeTile:t}=part.geometry.attributes;assert.equal(c.count,p.count);assert.equal(c.itemSize,4);
    for(let i=0;i<p.count;i++){near(t.getX(i),2);if(Math.abs(p.getY(i)-4)<1e-6){boundaries++;near(u.getY(i),.5);near(c.getW(i),.5);near(c.getX(i),.5);}}
    part.geometry.dispose();
  }
  assert.ok(boundaries>=4);assert.deepEqual(Array.from(g.attributes.color.array),original);assert.equal(g.index.count,3);g.dispose();
});

test('overlap, gaps, duplicate IDs and uncovered source height fail instead of silently losing wall surfaces',()=>{
  const g=createBuildingGeometry({polygon:[[0,0],[4,0],[4,4],[0,4]]},{originX:0,originZ:0},{heightMeters:10}).geometry;
  for(const bad of[[bands[0],{...bands[1],minHeight:3}],[bands[0],{...bands[1],minHeight:5}],[bands[0],{...bands[1],id:'base'}],[bands[0],{...bands[1],maxHeight:9}]])assert.throws(()=>partitionFacadeBands(g,bad),/bands/);
  assert.throws(()=>partitionFacadeBands(g,bands,{cap:{id:'base'}}),/bands/);g.dispose();
});

test('both actual mall profiles use the same partition and preserve source tops and metre UV rules',()=>{
  for(const id of['527545435','52072595']){
    const b=WUYI.features[id],source=JSON.stringify(b),d=resolveWuyiHeight(b),polygon=id==='52072595'?heiwadoCurvedFootprint(b.polygon):b.polygon,g=createBuildingGeometry({...b,polygon},{originX:-3072,originZ:0},d).geometry,layout=wuyiFacadeBands(id,d.heightMeters),parts=partitionFacadeBands(g,layout);
    near(parts.reduce((sum,p)=>sum+area(p.geometry),0),area(g),.02);
    const expected=new Set(WUYI_CLADDING[id].bands.map(b=>b.id));assert.deepEqual(new Set(parts.filter(p=>p.band.id!=='roof').map(p=>p.band.id)),expected);
    let top=-Infinity;for(const part of parts){part.geometry.computeBoundingBox();top=Math.max(top,part.geometry.boundingBox.max.y);if(part.band.id!=='roof')assert.ok(part.band.repeatWidth>0&&part.band.repeatHeight>0);part.geometry.dispose();}
    near(top,d.heightMeters);assert.equal(JSON.stringify(b),source);assert.equal(WUYI_CLADDING[id].dimensionsEstimated,true);g.dispose();
  }
});

test('normalised source colours keep their real channel values after clipping',()=>{
  const g=new THREE.PlaneGeometry(4,8).translate(0,4,0);g.setAttribute('color',new THREE.Uint8BufferAttribute(Array.from({length:g.attributes.position.count},()=>[255,128,0,64]).flat(),4,true));
  const parts=partitionFacadeBands(g,[{id:'low',minHeight:0,maxHeight:4},{id:'high',minHeight:4,maxHeight:8}]);
  for(const part of parts){const c=part.geometry.attributes.color;for(let i=0;i<c.count;i++){near(c.getX(i),1);near(c.getY(i),128/255);near(c.getW(i),64/255);}part.geometry.dispose();}g.dispose();
});
