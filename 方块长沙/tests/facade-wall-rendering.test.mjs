import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {mergeStaticMeshes} from '../src/world.mjs';
import {WUYI} from '../src/wuyi-data.mjs';
import {IFS_STREET_RETAIL} from '../src/wuyi-retail.mjs';
import {retailEdgeForSpan} from '../src/retail-frontage.mjs';
import {wallAlong,wallPoint} from '../src/facade-wall-plan.mjs';
const entry={originX:0,originZ:0},near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
function record(width=13.83,depth=9.17){return {id:'source',height:18,polygon:[[0,0],[width,0],[width,depth],[0,depth],[0,0]],assetSource:{key:'way/source',tags:{building:'apartments','building:levels':'6'}}};}
function make(b,kit){const d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry;return kit.create(b,g,0,entry,d);}
function ray(mesh,x,y){mesh.updateMatrixWorld();return new THREE.Raycaster(new THREE.Vector3(x,y,-2),new THREE.Vector3(0,0,1),0,5).intersectObject(mesh)[0];}

test('real interpolated wall UVs reserve both corners and fit whole bays on ground and upper floors without extra triangles',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),b=record(),m=make(b,kit),wall=m.userData.building.wallLayouts.find(w=>w.a[1]===0&&w.b[1]===0);
  for(const y of [1.7,8]){
    assert.ok(ray(m,.1,y).uv.x<0);assert.ok(ray(m,13.73,y).uv.x>wall.count);
    for(let i=0;i<wall.count;i++)near(ray(m,wall.start+(i+.5)*wall.pitch,y).uv.x,i+.5);
  }
  assert.equal(m.geometry.attributes.facadeBays.count,m.geometry.attributes.position.count);
  assert.ok([...m.geometry.attributes.facadeBays.array].includes(wall.count));
  m.geometry.computeBoundingBox();near(m.geometry.boundingBox.max.y,18);
  m.geometry.dispose();kit.dispose();surfaces.dispose();
});
test('tiny wall returns retain solid wall texture coordinates and source roof/foundation roles remain independent',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),m=make(record(.9),kit);
  near(ray(m,.45,1.7).uv.x,0);near(ray(m,.45,8).uv.x,0);
  const role=m.geometry.attributes.surfaceRole,bays=m.geometry.attributes.facadeBays;
  for(let i=0;i<role.count;i++)if(role.getX(i)!==0)assert.equal(bays.getX(i),-1);
  m.geometry.dispose();kit.dispose();surfaces.dispose();
});
test('static batching preserves per-wall bay bounds and all aligned surface attributes',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),group=new THREE.Group(),a=make(record(13.83),kit),b=make(record(27.6),kit);
  b.position.x=25;group.add(a,b);const expected=[...a.geometry.attributes.facadeBays.array,...b.geometry.attributes.facadeBays.array];
  mergeStaticMeshes(group,a.material);assert.equal(group.children.length,1);const g=group.children[0].geometry;
  assert.deepEqual([...g.attributes.facadeBays.array],expected);
  for(const attr of ['normal','uv','color','facadeTile','facadeBays','surfaceRole'])assert.equal(g.attributes[attr].count,g.attributes.position.count);
  g.dispose();kit.dispose();surfaces.dispose();
});
test('different real IFS tenants use shared metre wall coordinates without shifting factual source spans',()=>{
  for(const retail of IFS_STREET_RETAIL.filter(r=>['ifs-zegna','ifs-hermes'].includes(r.id))){
    const edge=retailEdgeForSpan(WUYI.features['527545435'].polygon,retail.sourceSpan),along=(edge.from+edge.to)*edge.length/2;
    const p=wallPoint(edge,along);near(wallAlong(edge,...p),along);
    const s=retail.sourceSpan;near(p[0],s.a[0]+(s.b[0]-s.a[0])*(s.from+s.to)/2);near(p[1],s.a[1]+(s.b[1]-s.a[1])*(s.from+s.to)/2);
    assert.ok(retail.source&&retail.facadeVersion&&retail.tenant);
  }
});
test('the actual factory keeps textured windows continuous across short curved facets',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),ring=Array.from({length:32},(_,i)=>[5*Math.cos(i*Math.PI/16),5*Math.sin(i*Math.PI/16)]);
  const m=make({...record(),polygon:ring},kit),g=m.geometry,us=[];
  for(let i=0;i<g.attributes.position.count;i++)if(g.attributes.surfaceRole.getX(i)===0&&g.attributes.facadeBays.getX(i)>0&&Math.hypot(g.attributes.position.getX(i)-5,g.attributes.position.getZ(i))<1e-5)us.push(g.attributes.uv.getX(i));
  assert.ok(us.length>=4);assert.ok(us.every(u=>Math.abs(u-4.5)<1e-5));assert.ok(m.userData.building.wallLayouts.every(w=>w.runClosed&&w.count===9));
  g.dispose();kit.dispose();surfaces.dispose();
});
