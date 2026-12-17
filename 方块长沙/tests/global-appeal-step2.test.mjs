import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {coverArrayTexture,coverMaterial,featherGreenSurface,naturalGroundMargins,readGroundCover} from '../src/ground-cover.mjs';
import {createHeightRiverFog} from '../src/height-river-fog.mjs';
import {surfacePixels} from '../src/pixel-surfaces.mjs';
import {createPlanarIndex} from '../src/planar-index.mjs';
import {prepareRoadSection,roadSectionSurfaceAt} from '../src/road-sections.mjs';
import {naturalGroundPlants} from '../src/streetscape-details.mjs';
import {regionContains} from '../src/surface-openings.mjs';
import {waterHeightAt} from '../src/water-bodies.mjs';
import {createWorld,sampleTerrain} from '../src/world.mjs';
import {file,fixture,rendererFactory} from './helpers/city-route-world.mjs';

const read=path=>JSON.parse(readFileSync(file(path)));
const compile=material=>{
  const shader={uniforms:{},vertexShader:'#include <fog_pars_vertex>\n#include <begin_vertex>\n#include <project_vertex>\n#include <worldpos_vertex>\n#include <fog_vertex>',
    fragmentShader:'#include <common>\n#include <fog_pars_fragment>\n#include <map_fragment>\n#include <fog_fragment>'};
  material.onBeforeCompile(shader);
  return shader;
};

test('stone-earth moderation, green feathering and shoreline distance compose with height fog',()=>{
  const entry={originX:1024,originZ:-2048,terrain:{size:32}};
  const ring=[[1028,-2044],[1040,-2044],[1040,-2026],[1028,-2026]];
  const margins=naturalGroundMargins(entry,[{polygon:ring}],[{shoreLines:[[[1047,-2048],[1047,-2016]]]}]);
  const {data,width}=margins.image;
  const texel=(x,z,c)=>data[(z*width+x)*2+c];
  assert.ok(texel(2,5,0)>texel(3,5,0)&&texel(3,5,0)>texel(5,5,0));
  assert.ok(texel(11,5,1)>texel(10,5,1)&&texel(10,5,1)>texel(7,5,1));
  const array=coverArrayTexture(surfacePixels), cover={size:4,cell:8,cells:new Uint8Array(16).fill(5)};
  const material=coverMaterial(array,cover,entry,{margins});
  const grassMap=new THREE.Texture();grassMap.userData.repeatMetres=8;
  const grass=featherGreenSurface(new THREE.MeshLambertMaterial({map:grassMap}),entry,margins);
  const root=new THREE.Group();
  root.add(new THREE.Mesh(new THREE.PlaneGeometry(),material),new THREE.Mesh(new THREE.PlaneGeometry(),grass));
  const fog=createHeightRiverFog(read('data/water-bodies.json'));
  fog.attach(root);
  const a=compile(material),b=compile(grass);
  assert.match(a.fragmentShader,/float earthMask=smoothstep\(/);
  assert.match(a.fragmentShader,/vec3\(\.235,\.206,\.146\)/);
  assert.match(a.fragmentShader,/coverMargins,vCoverXZ\/coverChunk/);
  assert.match(b.fragmentShader,/edge>\.78.*discard/);
  assert.match(a.fragmentShader,/uCityFogStrength/);
  assert.match(b.fragmentShader,/uCityFogStrength/);
  root.position.set(-2048,0,1024);
  assert.deepEqual(compile(material).uniforms.coverOrigin.value.toArray(),[1024,-2048]);
  assert.deepEqual(compile(grass).uniforms.greenOrigin.value.toArray(),[1024,-2048]);
  let freed=0;margins.addEventListener('dispose',()=>++freed);
  fog.dispose();material.dispose();grass.dispose();grassMap.dispose();array.dispose();
  root.children.forEach(m=>m.geometry.dispose());
  assert.equal(freed,1);
});

function sourceEntry(data){
  const size=data.terrain.size;
  const entry={...data,originX:data.ix*size,originZ:data.iz*size,group:new THREE.Group()};
  entry.groundCover=readGroundCover(data.groundCover,size);
  entry.roads=data.roads.map(r=>prepareRoadSection({...r,points:r.points.map(([x,y,z])=>({x,y,z}))},entry));
  entry.roadIndex=createPlanarIndex(entry.roads,r=>r.sectionBounds,{cellSize:32});
  entry.buildingIndex=createPlanarIndex(entry.buildings,b=>{
    const x=b.polygon.map(p=>p[0]),z=b.polygon.map(p=>p[1]);
    return {minX:Math.min(...x),maxX:Math.max(...x),minZ:Math.min(...z),maxZ:Math.max(...z)};
  },{cellSize:32});
  return entry;
}

test('ordinary park and riverbank place voxel grass, flowers, reeds and pebbles on dry ground',t=>{
  const manifest=read('data/world-manifest.json');
  assert.equal(Object.keys(manifest.chunks).length,515);
  for(const [key,px,pz,kinds] of [
    ['-7_7',-6768.69,7940.82,['grass','wildflower']],
    ['-4_-2',-3929.215,-1179.65,['reeds','pebbles']],
  ]){
    const entry=sourceEntry(read(manifest.chunks[key]));
    const plants=naturalGroundPlants(entry,entry.landuse,(x,z)=>sampleTerrain(entry,x,z));
    assert.ok(plants.length>0&&plants.length<55000);
    t.diagnostic(JSON.stringify({key,total:plants.length,near:Object.fromEntries(kinds.map(kind=>[kind,
      plants.filter(p=>p.kind===kind&&Math.hypot(p.x-px,p.z-pz)<60).length]))}));
    for(const kind of kinds)assert.ok(plants.some(p=>p.kind===kind&&Math.hypot(p.x-px,p.z-pz)<60),key+' '+kind);
    for(const plant of plants){
      const {x,y,z}=plant;
      assert.equal(plant.decorativeVisual,true);
      assert.equal(y,sampleTerrain(entry,x,z));
      assert.ok(!entry.buildingIndex.query(x,z).some(b=>regionContains(b,x,z)));
      assert.ok(!entry.water.some(w=>regionContains(w,x,z)));
      assert.ok(!entry.roadIndex.query(x,z).some(r=>{
        const surface=roadSectionSurfaceAt(r,x,z,y);
        return surface&&!['grass','grassland','meadow','scrub','flowerbed','greenery','planting'].includes(surface.role);
      }));
      if(['reeds','pebbles'].includes(plant.kind)){
        const shore=entry.water.find(w=>w.shoreLines?.some(line=>line.slice(1).some((b,i)=>{
          const a=line[i],dx=b[0]-a[0],dz=b[1]-a[1];
          const u=THREE.MathUtils.clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1),0,1);
          return Math.hypot(x-a[0]-dx*u,z-a[1]-dz*u)<=4.1;
        })));
        assert.ok(shore);
        assert.ok(y>waterHeightAt(shore,x,z));
      }
    }
  }
});

test('ten world disposals free flora and terrain resources exactly once, including reduced-motion worlds',async t=>{
  const {options}=fixture(t),key='0_0',size=128,start={x:28,z:60};
  const terrain={size,resolution:17,heights:Array(289).fill(10)};
  const manifest={schemaVersion:1,chunkSize:size,start,chunks:{[key]:{key,ix:0,iz:0,terrain,
    landuse:[{kind:'grass',polygon:[[3,3],[125,3],[125,125],[3,125]]}],roads:[
      {id:'road',kind:'footway',width:2,walkable:true,points:[[4,10,60],[120,10,60]]},
    ]}}};
  for(let i=0;i<10;i++){
    let scene,rendererDisposed=0;
    const world=await createWorld({...options,manifest,publicAreas:null,environmentObjects:null,
      visualDetails:{reducedMotion:i%2===0},
      rendererFactory:()=>({...rendererFactory(),render(s){scene=s;},dispose(){rendererDisposed++;}})});
    try{
      world.setQuality('medium');world.render();
      let mesh,ground;
      scene.traverse(o=>{
        if(compileKey(o.material).includes('green-edge-dither-v1'))ground=o;
        if(o.visible&&o.count>0&&o.geometry?.getAttribute('groundPlant')?.array
          .subarray(0,o.count*4).some((value,index)=>index%4===3&&value>0))mesh=o;
      });
      assert.ok(mesh?.isInstancedMesh&&mesh.count>1&&mesh.visible);
      assert.equal(mesh.userData.decorativeVisual,true);
      assert.equal(compile(mesh.material).uniforms.groundWind.value,i%2===0?0:.068);
      assert.ok(ground);
      const resources=[mesh,mesh.geometry,mesh.material,compile(ground.material).uniforms.greenMargins.value];
      const releases=resources.map(()=>0);
      resources.forEach((r,j)=>r.addEventListener('dispose',()=>++releases[j]));
      world.dispose();world.dispose();
      assert.deepEqual(releases,resources.map(()=>1));
      assert.equal(rendererDisposed,1);
    }finally{world.dispose();}
  }
});

function compileKey(material){
  return material?.customProgramCacheKey?.()??'';
}

test('five hotspot day and night render budgets bound the batched flora cost',async t=>{
  const {options}=fixture(t),results=[];
  const hotspots=[
    {x:-2795,z:94,yaw:.12,pitch:.02},
    {x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12},
    {x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02},
    {x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02},
    {x:-7279.208928234258,y:33.068101999999946,z:8045.232472125672,yaw:0,pitch:.22},
  ];
  for(const naturalEcology of [false,true]){
    let scene,camera;
    const world=await createWorld({...options,waterBodies:read('data/water-bodies.json'),visualDetails:{naturalEcology},
      rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
    const frames=[];results.push(frames);
    try{
      world.setCameraMode('first');
      for(const pose of hotspots){
        assert.ok(await world.restore(pose));
        for(let i=0;i<600&&world.getTravelState().loading;i++){
          await new Promise(setImmediate);world.pumpStreaming();
        }
        assert.equal(world.getTravelState().loading,false);
        for(const time of ['day','night']){
          world.setTime(time);world.render();
          scene.updateMatrixWorld();camera.updateMatrixWorld();
          const frustum=new THREE.Frustum().setFromProjectionMatrix(
            new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
          let draws=0,lights=0;
          scene.traverse(o=>{if(o.isPointLight)lights++;});
          scene.traverseVisible(o=>{
            if(!(o.isMesh||o.isLine||o.isPoints||o.isSprite)||!camera.layers.test(o.layers)||
               o.frustumCulled&&!o.intersectsFrustum(frustum)||o.isInstancedMesh&&!o.count)return;
            const {drawRange,index,attributes}=o.geometry,length=index?.count??attributes.position.count;
            const groups=Array.isArray(o.material)?o.geometry.groups.filter(g=>o.material[g.materialIndex]?.visible):
              o.material.visible?[{start:0,count:length}]:[];
            draws+=groups.filter(g=>Math.min(g.start+g.count,drawRange.start+drawRange.count,length)>Math.max(g.start,drawRange.start)).length;
          });
          frames.push({draws,lights});
        }
      }
    }finally{world.dispose();}
  }
  const deltas=results[1].map((b,i)=>({draws:b.draws-results[0][i].draws,lights:b.lights-results[0][i].lights}));
  t.diagnostic(JSON.stringify(deltas));
  assert.ok(deltas.every(({draws,lights})=>draws===0&&lights===0));
});
