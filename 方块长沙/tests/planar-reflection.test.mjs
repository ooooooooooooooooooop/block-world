import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {configureMirrorCamera,createPlanarReflection,createRiverVisibility,reflectsObject} from '../src/planar-reflection.mjs';
import {createCityWater} from '../src/city-water.mjs';

function view() {
  const camera=new THREE.PerspectiveCamera(65,1,0.1,1000);
  camera.position.set(0,6,8);
  camera.lookAt(0,0,-12);
  camera.updateMatrixWorld();
  return camera;
}

test('mirror camera reflects the eye and its oblique near plane keeps objects above the river',()=>{
  const camera=view(), mirror=new THREE.PerspectiveCamera();
  assert.equal(configureMirrorCamera(camera,mirror,0),true);
  assert.deepEqual(mirror.position.toArray(),[0,-6,8]);
  const project=y=>new THREE.Vector3(0,y,-10).project(mirror);
  assert.ok(project(0).z < -1);
  assert.ok(project(0.1).z > -1);
  assert.ok(project(3).z < 1);
  assert.deepEqual(mirror.projectionMatrix.clone().multiply(mirror.projectionMatrixInverse).elements
    .map(n=>Math.round(n*1e10)/1e10+0),new THREE.Matrix4().elements);
  camera.position.y=-2;
  assert.equal(configureMirrorCamera(camera,mirror,0),false);
});

test('projected river coverage rejects hidden, reversed-view and unrelated water and subtracts islands',()=>{
  const camera=view(), visible=createRiverVisibility('river');
  const polygon=[[-18,-28],[18,-28],[18,0],[-18,0]];
  const water={sourceKey:'river',polygon,renderedVertices:12,renderedSurfaceYRange:[0,0]};
  const entry={group:{visible:true},water:[water]};
  const full=visible(camera,[entry],0,0).coverage;
  assert.ok(full>0.03 && full<1,full);
  water.holes=[[[-4,-15],[4,-15],[4,-8],[-4,-8]]];
  assert.ok(visible(camera,[entry],0,0).coverage < full);
  water.sourceKey='lake';
  assert.equal(visible(camera,[entry],0,0).coverage,0);
  water.sourceKey='river';
  entry.group.visible=false;
  assert.equal(visible(camera,[entry],0,0).coverage,0);
  entry.group.visible=true;
  camera.lookAt(0,6,100);
  assert.equal(visible(camera,[entry],0,0).coverage,0);
});

test('mirror uses previous coverage, restores layers and renderer state, and idles at zero draws',t=>{
  const cityWater=createCityWater({material:new THREE.MeshLambertMaterial(),quality:'high'});
  const planar=createPlanarReflection({uniforms:cityWater.uniforms});
  t.after(()=>{planar.release();cityWater.dispose();});
  const scene=new THREE.Scene(), camera=view();
  const building=new THREE.Mesh();
  building.userData.building=true;
  const npc=new THREE.Mesh(), grass=new THREE.Mesh(), hookedFacade=new THREE.Mesh();
  npc.name='npc';
  grass.name='grass';
  hookedFacade.userData.building=true;
  hookedFacade.onBeforeRender=()=>assert.fail('hook must stay on the primary camera');
  const sky = new THREE.Mesh();
  sky.name='city-sky';
  scene.add(building,npc,grass,hookedFacade,sky);
  const draws=[];
  const primary={id:'main'};
  let target=primary, fail=false;
  const renderer={
    autoClear:false,shadowMap:{autoUpdate:true,needsUpdate:true},
    getRenderTarget:()=>target,setRenderTarget:value=>{target=value;},
    render(_,mirror) {
      assert.equal(building.layers.test(mirror.layers),true);
      assert.equal(sky.layers.test(mirror.layers),true);
      for (const object of [npc,grass,hookedFacade]) assert.equal(object.layers.test(mirror.layers),false);
      assert.equal(renderer.shadowMap.needsUpdate,false);
      draws.push([target.width,target.height]);
      if (fail) throw new Error('render failed');
    },
  };
  const context={renderer,scene,camera,resolution:new THREE.Vector2(800,600)};
  const frame=(coverage,quality='high',originX=0)=>{
    planar.prepare({coverage,quality,waterY:0,originX,originZ:0});
    planar.pass(context);
  };
  frame(0); frame(0); frame(0.02); frame(0.02);
  assert.equal(draws.length,0);
  frame(.2); frame(.2); frame(.2); frame(.2);
  assert.deepEqual(draws,[[400,300],[400,300]]);
  frame(0);
  assert.equal(draws.length,2);
  assert.equal(cityWater.uniforms.uPlanarEnabled.value,0);
  frame(.2,'ultra'); frame(.2,'ultra'); frame(.2,'ultra');
  assert.deepEqual(draws.slice(2),[[600,450],[600,450]]);
  frame(.2,'ultra',1024);
  assert.equal(cityWater.uniforms.uPlanarEnabled.value,0);
  fail=true;
  assert.throws(()=>frame(.2,'ultra',1024),/render failed/);
  assert.equal(building.layers.mask,1);
  assert.equal(target,primary);
  assert.equal(renderer.autoClear,false);
  assert.deepEqual(renderer.shadowMap,{autoUpdate:true,needsUpdate:true});
});

test('reflectsObject matches far-skyline and HLOD meshes, and planar pass reflects FAR_LAYER skyline with linear filtering',t=>{
  const farSkylineMesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial(),1);
  farSkylineMesh.name='far-building-skyline';
  farSkylineMesh.layers.set(28);
  const farSkylineAlias=new THREE.Mesh();
  farSkylineAlias.name='far-skyline-cluster';
  const hlodSuper=new THREE.Mesh();
  hlodSuper.name='hlod-super-0_0';
  const npc=new THREE.Mesh();
  npc.name='npc';

  assert.equal(reflectsObject(farSkylineMesh),true);
  assert.equal(reflectsObject(farSkylineAlias),true);
  assert.equal(reflectsObject(hlodSuper),true);
  assert.equal(reflectsObject(npc),false);

  const cityWater=createCityWater({material:new THREE.MeshLambertMaterial(),quality:'ultra'});
  const planar=createPlanarReflection({uniforms:cityWater.uniforms});
  t.after(()=>{
    planar.release();
    cityWater.dispose();
    farSkylineMesh.geometry.dispose();
    farSkylineMesh.material.dispose();
  });

  const scene=new THREE.Scene(), farScene=new THREE.Scene(), camera=view();
  farScene.name='far-atmosphere';
  farScene.add(farSkylineMesh);
  scene.add(farScene,hlodSuper,npc);

  let renderedTarget=null;
  let sawFarSkylineOnMirror=false;
  let sawHlodOnMirror=false;
  let sawNpcOnMirror=false;
  const renderer={
    autoClear:false,shadowMap:{autoUpdate:true,needsUpdate:true},
    getRenderTarget:()=>renderedTarget,
    setRenderTarget:value=>{renderedTarget=value;},
    render(_,mirror) {
      sawFarSkylineOnMirror=farSkylineMesh.layers.test(mirror.layers);
      sawHlodOnMirror=hlodSuper.layers.test(mirror.layers);
      sawNpcOnMirror=npc.layers.test(mirror.layers);
    },
  };
  const context={renderer,scene,camera,resolution:new THREE.Vector2(800,600)};
  planar.prepare({coverage:0.2,quality:'ultra',waterY:0,originX:0,originZ:0});
  planar.pass(context);
  planar.prepare({coverage:0.2,quality:'ultra',waterY:0,originX:0,originZ:0});
  planar.pass(context);

  assert.equal(sawFarSkylineOnMirror,true);
  assert.equal(sawHlodOnMirror,true);
  assert.equal(sawNpcOnMirror,false);
  assert.equal(farSkylineMesh.layers.mask,1<<28);
  assert.equal(cityWater.uniforms.uPlanarTexture.value.minFilter,THREE.LinearFilter);
  assert.equal(cityWater.uniforms.uPlanarTexture.value.magFilter,THREE.LinearFilter);
  assert.equal(cityWater.uniforms.uPlanarTexture.value.generateMipmaps,false);
});
