import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {ARCH_BRIDGES} from '../src/arch-bridge-data.mjs';
import {createArchBridgeParts,sourceBridgeStation} from '../src/arch-bridges.mjs';
import {createCityWater} from '../src/city-water.mjs';
import {prepareRoadSection} from '../src/road-sections.mjs';
import {createArchBridgeLighting,sampleTerrain} from '../src/world.mjs';
import {createRiverBoatSystem} from '../src/river-boats.mjs';
import {RIVER_BOAT_ROUTE_PLAN as plan,riverBoatPose} from '../src/river-boat-routes.mjs';
import {inPolygon} from '../src/wuyi-site.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));

test('arch ribbon uniforms track the live rib material, quality and render origin',t=>{
  const lighting=createArchBridgeLighting(new THREE.MeshLambertMaterial());
  const water=createCityWater({material:new THREE.MeshLambertMaterial()});
  t.after(()=>{water.dispose();lighting.dispose();});
  const config=ARCH_BRIDGES[0];
  const width=config.ribOffsets.at(-1)-config.ribOffsets[0]+config.ribWidth;
  const chunk=read('data/chunks/-4_0.json');
  const entry={...chunk,originX:chunk.ix*1024,originZ:chunk.iz*1024};
  const source=chunk.roads.find(road=>road.id===config.hostRoad);
  const road=prepareRoadSection({...source,points:source.points.map(([x,y,z])=>({x,y,z}))},entry);
  const {parts,reflectionSegments}=createArchBridgeParts(road,entry,config,{groundAt:(x,z)=>sampleTerrain(entry,x,z)});
  t.after(()=>parts.forEach(part=>part.geometry.dispose()));
  const segment=reflectionSegments[0];
  const rib=parts.find(part=>part.kind==='arch-rib'&&config.ribOffsets[part.rib]===0);
  const projected=rib.stations.map(s=>sourceBridgeStation(road,s));
  const endpoint=p=>[p.x+p.nx*config.centreOffset,p.z+p.nz*config.centreOffset];
  const expectedSegment=[...endpoint(projected[0]),...endpoint(projected.at(-1))];
  const {x,z}=segment.start;
  const entries=[{archReflectionSegments:[segment]}];
  const sync=()=>water.syncArchReflections(lighting.archRibMaterial,entries,x,z);
  const compile=()=>{
    const shader={...THREE.ShaderLib.lambert,uniforms:{}};
    water.material.onBeforeCompile(shader);
    return shader;
  };
  const uniforms=water.uniforms;
  sync();
  assert.equal(uniforms.uArchIntensity.value,0);
  assert.equal(uniforms.uArchRibbonCount.value,0);
  lighting.setTime('night');
  sync();
  const shader=compile();
  assert.equal(shader.uniforms.uArchSegments,uniforms.uArchSegments);
  assert.equal(uniforms.uArchRibbonCount.value,1);
  assert.equal(uniforms.uArchIntensity.value,lighting.archRibMaterial.emissiveIntensity);
  assert.ok(uniforms.uArchColor.value.equals(lighting.archRibMaterial.emissive));
  assert.deepEqual(uniforms.uArchProfile.value[0].toArray(),[width,segment.from,segment.to]);
  assert.match(shader.fragmentShader,/vWaterPosition.xz \+ uWorldOrigin/);
  assert.match(shader.fragmentShader,/if \(uArchIntensity > 0\.0\)/);
  water.syncOrigin(-4096,1024,x,z);
  sync();
  assert.deepEqual(uniforms.uWorldOrigin.value.toArray(),[-4096,1024]);
  assert.deepEqual(uniforms.uArchSegments.value[0].toArray(),expectedSegment);
  lighting.setTime('sunset');
  sync();
  assert.equal(uniforms.uArchIntensity.value,lighting.archRibMaterial.emissiveIntensity);
  lighting.setTime('day');
  sync();
  assert.equal(uniforms.uArchIntensity.value,0);
  lighting.setTime('night');
  water.setQuality('low');
  water.syncArchReflections(lighting.archRibMaterial,null,5,5);
  assert.equal(uniforms.uArchRibbonCount.value,0);
  assert.equal(uniforms.uArchIntensity.value,0);
  assert.doesNotMatch(compile().fragmentShader,/uArchIntensity|uArchSegments/);
});

const entries=new Map(Object.entries(read('data/world-manifest.json').chunks)
  .filter(([key])=>/^-[45]_(-[1-3]|[0-3])$/.test(key)).map(([key,path])=>[key,read(path)]));

test('one shared wake batch follows the existing routes inside the Xiangjiang water polygons',t=>{
  const root=new THREE.Group();
  const boats=createRiverBoatSystem({worldRoot:root,routePlan:plan,quality:'high'});
  t.after(boats.dispose);
  const wake=root.getObjectByName('river boat wakes');
  assert.ok(wake.isInstancedMesh);
  assert.equal(wake.material.transparent,true);
  assert.equal(wake.material.depthWrite,false);
  assert.equal(wake.material.polygonOffset,true);
  assert.equal(wake.castShadow||wake.receiveShadow,false);
  assert.equal(wake.userData.decorativeVisual,true);
  const matrix=new THREE.Matrix4();
  const frame={cameraWorld:{x:-4100,z:-2450},loadedEntries:entries,renderOriginX:0,renderOriginZ:0};
  for(const seconds of [0,29,91,213,487,890]){
    boats.update(seconds-boats.evidence().seconds);
    for(const z of [-2449,-1350,-30,640,1580,3210]){
      frame.cameraWorld.z=z;
      boats.sync(frame);
      assert.ok(wake.count<=boats.evidence().visible&&wake.count<=wake.instanceMatrix.count);
      const {batches,drawCalls}=boats.evidence();
      assert.equal(drawCalls-batches.filter(batch=>batch.visible).length,Number(wake.count>0));
      for(let i=0;i<wake.count;i++){
        wake.getMatrixAt(i,matrix);
        for(let u=-.5;u<=.5;u+=.25)for(let v=-.5;v<=.5;v+=.25){
          const p=new THREE.Vector3(u,0,v).applyMatrix4(matrix);
          const tile=entries.get(`${Math.floor(p.x/1024)}_${Math.floor(p.z/1024)}`);
          assert.ok(tile?.water.some(w=>w.sourceKey===plan.waterSource&&inPolygon(p.x,p.z,w.polygon)
            &&!(w.holes??[]).some(ring=>inPolygon(p.x,p.z,ring))));
        }
      }
    }
  }
  const pose=riverBoatPose(plan.routes[0],boats.evidence().seconds*plan.routes[0].speed);
  frame.cameraWorld=pose;
  boats.sync(frame);
  assert.ok(wake.count>0);
  wake.getMatrixAt(0,matrix);
  const before=new THREE.Vector3().setFromMatrixPosition(matrix);
  boats.sync({...frame,renderOriginX:-4096,renderOriginZ:2048});
  wake.getMatrixAt(0,matrix);
  assert.ok(new THREE.Vector3().setFromMatrixPosition(matrix).add(wake.parent.position).distanceTo(before)<.001);
  let lights=0;
  root.traverse(o=>{if(o.isPointLight)lights++;});
  assert.equal(lights,0);
  boats.setQuality('low');
  assert.equal(wake.visible,false);
  boats.sync(frame);
  assert.equal(wake.count,0);
});

test('disabled wakes allocate nothing and ten lifecycles dispose each wake resource once',()=>{
  const root=new THREE.Group();
  const disabled=createRiverBoatSystem({worldRoot:root,routePlan:plan,enabled:false});
  assert.equal(root.children.length,0);
  assert.equal(disabled.evidence().drawCalls,0);
  disabled.dispose();
  for(let i=0;i<10;i++){
    const boats=createRiverBoatSystem({worldRoot:root,routePlan:plan});
    const wake=root.getObjectByName('river boat wakes');
    const releases=[0,0,0];
    [wake,wake.geometry,wake.material].forEach((resource,index)=>
      resource.addEventListener('dispose',()=>releases[index]++));
    boats.dispose();
    boats.dispose();
    assert.deepEqual(releases,[1,1,1]);
    assert.equal(boats.evidence().wakes,0);
    assert.equal(root.children.length,0);
  }
});
