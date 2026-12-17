import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {BUILDING_ASSETS,resolveBuildingAsset,facadeAtlasPixels} from '../src/building-assets.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {hitsBuilding} from '../src/world.mjs';
const entry={originX:0,originZ:0};
const record=(type,extra={})=>({id:'fixture',height:18,polygon:[[0,0],[18,0],[18,12],[0,12],[0,0]],assetSource:{key:'way/fixture',tags:{building:type,'building:levels':'6',...extra}}});
const meshFor=(building,kit,origin=entry)=>{const dimensions=resolveBuildingDimensions(building),result=createBuildingGeometry(building,origin,dimensions);assert.equal(result.rejection,null);return kit.create(building,result.geometry,62.5,origin,dimensions);};

test('source use selects shared families without making a tenant the building-wide type',()=>{
  assert.equal(resolveBuildingAsset(record('apartments')).family,'residential');
  assert.equal(resolveBuildingAsset(record('warehouse')).family,'industrial');
  assert.equal(resolveBuildingAsset(record('yes',{amenity:'cafe',brand:'real source brand'})).family,'unknown');
  assert.equal(resolveBuildingAsset(record('retail')).family,'commercial');
  assert.equal(resolveBuildingAsset(record('office')).family,'office');
  assert.equal(resolveBuildingAsset(record('school')).family,'civic');
  assert.equal(resolveBuildingAsset(record('roof')).family,'shelter');
});

test('shared semantic modules split actual facade triangles at the first-floor line and preserve metres',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),b=record('retail'),before=JSON.stringify(b),m=meshFor(b,kit),layout=m.userData.building;
  assert.ok(layout.groundFloorHeight>layout.upperFloorHeight);assert.equal(layout.floorCount,6);
  const p=m.geometry.attributes.position,t=m.geometry.attributes.facadeTile;
  let lower=0,upper=0;
  for(let i=0;i<p.count;i+=3){const zone=Math.round(t.getX(i))%3,ys=[0,1,2].map(k=>p.getY(i+k));
    if(zone===0){lower++;assert.ok(Math.max(...ys)<=layout.groundFloorHeight+1e-6);}
    if(zone===1){upper++;assert.ok(Math.min(...ys)>=layout.groundFloorHeight-1e-6);}
  }
  assert.ok(lower&&upper);assert.equal(JSON.stringify(b),before);
  assert.ok([...m.geometry.attributes.uv.array].every(Number.isFinite));m.geometry.dispose();kit.dispose();surfaces.dispose();
});

test('OSM min_height is a bottom offset, not an additional top height, and collision leaves the same gap',()=>{
  const b=record('yes',{min_height:'9','building:min_level':'1','building:levels':'2'}),d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry;
  g.computeBoundingBox();assert.equal(g.boundingBox.min.y,9);assert.equal(g.boundingBox.max.y,18);assert.equal(d.bodyHeightMeters,9);
  const collider={polygon:b.polygon,minY:62.5+d.minHeightMeters,maxY:62.5+d.heightMeters};
  assert.equal(hitsBuilding(collider,9,6,62.5),false);assert.equal(hitsBuilding(collider,9,6,72),true);g.dispose();
});

test('roof/carport types produce a canopy gap instead of a fully sealed six-metre box',()=>{
  const b={...record('roof'),height:6},d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry;
  g.computeBoundingBox();assert.ok(Math.abs(g.boundingBox.min.y-5.7)<1e-5);assert.equal(g.boundingBox.max.y,6);
  assert.match(d.minHeightBasis,/authored/);assert.equal(d.reviewRequired,true);g.dispose();
});

test('invalid vertical claims remain visible for review and never reduce the adopted top height',()=>{
  const d=resolveBuildingDimensions(record('industrial',{min_height:'99'}));
  assert.equal(d.heightMeters,18);assert.equal(d.minHeightMeters,0);assert.ok(d.verticalWarnings.some(x=>x.includes('ignore invalid gap')));
});

test('a terrain-following plinth closes a downhill gap without inflating source height or sealing a raised canopy',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),b=record('apartments'),d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry;
  const m=kit.create(b,g,62.5,entry,d,{sampleGround:(x,z)=>62.5-x*.1});g.computeBoundingBox();
  assert.ok(Math.abs(g.boundingBox.min.y+1.8)<1e-5);assert.equal(g.boundingBox.max.y,18);assert.equal(b.height,18);
  assert.ok(m.userData.building.foundationDropMetres>1.79);
  const ray=new THREE.Raycaster(new THREE.Vector3(9,62, -2),new THREE.Vector3(0,0,1),0,5);m.updateMatrixWorld(true);assert.ok(ray.intersectObject(m).length>0);
  const canopy=record('roof'),cd=resolveBuildingDimensions(canopy),cg=createBuildingGeometry(canopy,entry,cd).geometry;
  const cm=kit.create(canopy,cg,62.5,entry,cd,{sampleGround:()=>50});assert.equal(cm.userData.building.foundationTriangles,0);
  cg.computeBoundingBox();assert.ok(cg.boundingBox.min.y>17.6);g.dispose();cg.dispose();kit.dispose();surfaces.dispose();
});

test('fractional source levels remain recorded while facade modules never get negative storey heights',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),b={...record('retail',{'building:levels':'.5'}),height:1.5},m=meshFor(b,kit);
  assert.equal(m.userData.building.sourceLevels,.5);assert.equal(m.userData.building.floorCount,1);assert.equal(m.userData.building.partialLevel,true);
  assert.equal(m.userData.building.groundFloorHeight,1.5);assert.ok([...m.geometry.attributes.uv.array].every(Number.isFinite));m.geometry.dispose();kit.dispose();surfaces.dispose();
});

test('canonical facade edges remove internal cut walls and keep UVs continuous across chunk origins',()=>{
  const outline={polygon:[[1000,100],[1050,100],[1050,120],[1000,120],[1000,100]]};
  const a={...record('apartments'),polygon:[[1000,100],[1024,100],[1024,120],[1000,120],[1000,100]],sourceFootprint:outline};
  const b={...a,polygon:[[1024,100],[1050,100],[1050,120],[1024,120],[1024,100]]};
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces});const meshes=[meshFor(a,kit),meshFor(b,kit,{originX:1024,originZ:0})];
  const border=[];
  for(const [j,m]of meshes.entries()){
    assert.ok(m.userData.building.chunkCutWallTrianglesRemoved>=2);
    const p=m.geometry.attributes.position,n=m.geometry.attributes.normal,u=m.geometry.attributes.uv;
    for(let i=0;i<p.count;i+=3){const wx=[0,1,2].map(k=>p.getX(i+k)+(j?1024:0));assert.ok(!(Math.abs(n.getY(i))<.5&&wx.every(x=>Math.abs(x-1024)<1e-5)));}
    for(let i=0;i<p.count;i++)if(Math.abs(p.getX(i)+(j?1024:0)-1024)<1e-5&&Math.abs(p.getZ(i)-100)<1e-5&&Math.abs(n.getZ(i))>.5)border.push([j,p.getY(i),u.getX(i),u.getY(i)]);
  }
  const aPoints=border.filter(v=>v[0]===0),bPoints=border.filter(v=>v[0]===1);
  assert.ok(aPoints.length&&bPoints.length);for(const v of aPoints)assert.ok(bPoints.some(w=>v.slice(1).every((x,i)=>Math.abs(x-w[i+1])<1e-5)));
  meshes.forEach(m=>m.geometry.dispose());kit.dispose();surfaces.dispose();
});

test('one atlas is reused by all categories and carries region data into the renderer',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),a=meshFor(record('retail'),kit),b=meshFor(record('industrial'),kit);
  assert.equal(a.material,b.material);assert.equal(a.material.map,b.material.map);
  const pixels=facadeAtlasPixels();assert.equal(pixels.data.length,pixels.width*pixels.height*4);
  const shader={vertexShader:'#include <uv_vertex>',fragmentShader:'#include <map_fragment>'};a.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader,/vFacadeTile = facadeTile/);assert.match(shader.fragmentShader,/textureGrad/);assert.ok(!shader.fragmentShader.includes('texture2D( map, vMapUv )'));
  a.geometry.dispose();b.geometry.dispose();kit.dispose();surfaces.dispose();
});

test('one residential profile revision propagates to different actual Changsha source buildings',()=>{
  const files=['-3_0','-3_-1','-2_0'],buildings=files.flatMap(key=>JSON.parse(readFileSync(new URL(`../data/chunks/${key}.json`,import.meta.url))).buildings.map(b=>({b,key})));
  const chosen=buildings.filter(({b})=>resolveBuildingAsset(b).family==='residential').filter((v,i,a)=>a.findIndex(w=>w.b.id===v.b.id)===i).slice(0,3);
  assert.equal(chosen.length,3);const revised={...BUILDING_ASSETS,version:99,profiles:{...BUILDING_ASSETS.profiles,residential:{...BUILDING_ASSETS.profiles.residential,bayWidth:6.8}}};
  const surfaces=createPixelPalette(),normal=createBuildingKit({surfaces}),wide=createBuildingKit({surfaces,catalog:revised});
  for(const {b,key}of chosen){const [ix,iz]=key.split('_').map(Number),origin={originX:ix*1024,originZ:iz*1024},before=JSON.stringify(b),a=meshFor(b,normal,origin),c=meshFor(b,wide,origin);
    assert.equal(c.userData.building.bayWidth,a.userData.building.bayWidth*2);assert.equal(c.userData.building.assetVersion,99);
    assert.equal(a.userData.building.heightMeters,c.userData.building.heightMeters);assert.equal(JSON.stringify(b),before);
    assert.deepEqual(Array.from(a.geometry.attributes.position.array),Array.from(c.geometry.attributes.position.array));
    assert.deepEqual(a.userData.building.wallLayouts.map(w=>[w.a,w.b]),c.userData.building.wallLayouts.map(w=>[w.a,w.b]));
    const oldBays=a.userData.building.wallLayouts.reduce((s,w)=>s+w.count,0),newBays=c.userData.building.wallLayouts.reduce((s,w)=>s+w.count,0);
    assert.ok(newBays<oldBays);assert.ok(c.userData.building.wallLayouts.every(w=>Number.isInteger(w.count)&&w.count>=0));
    assert.ok([...c.geometry.attributes.uv.array].every(Number.isFinite));
    a.geometry.dispose();c.geometry.dispose();
  }normal.dispose();wide.dispose();surfaces.dispose();
});
