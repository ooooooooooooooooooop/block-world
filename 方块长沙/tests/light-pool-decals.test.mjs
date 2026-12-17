import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createLightPoolDecals,LIGHT_POOL_CAPACITY} from '../src/light-pool-decals.mjs';
import {createEnvironmentLighting} from '../src/environment-lighting.mjs';
import {createWorld} from '../src/world.mjs';
import {fixture,rendererFactory} from './helpers/city-route-world.mjs';

const lamp = (i, x = i) => ({
  id:'lamp:'+i,x,y:7,z:0,surfaceY:0,range:i%2===0 ? 10 : 22,
  color:i%2===0 ? 0xffd09c : 0xa8d5ff,intensity:140,
});

test('a single projected batch caps at 256 lamps and follows fixed lamp anchors', t => {
  const scene = new THREE.Scene(), parent = new THREE.Group();
  scene.add(parent);
  const pool = createEnvironmentLighting(parent);
  t.after(pool.dispose);
  const emitters = Array.from({length:260},(_,i) => lamp(i));
  pool.update({x:0,z:0},emitters);
  assert.equal(pool.evidence().drawCalls,0);
  pool.setLightingSample({time:'sunset',glow:{lamp:.25}});
  pool.update({x:0,z:0},emitters.toReversed());
  const [mesh] = pool.root.children;
  assert.equal(pool.root.children.length,1);
  assert.ok(mesh.isInstancedMesh && mesh.userData.decorative);
  assert.equal(mesh.count,LIGHT_POOL_CAPACITY);
  assert.equal(mesh.material.uniforms.lampGlow.value,.25);
  assert.equal(mesh.material.blending,THREE.AdditiveBlending);
  assert.equal(mesh.material.depthWrite,false);
  assert.equal(mesh.material.polygonOffset,true);
  assert.equal(pool.evidence().drawCalls,1);
  assert.equal(pool.evidence().selected.at(-1).id,'lamp:255');
  const transform = new THREE.Matrix4(), position = new THREE.Vector3(), color = new THREE.Color();
  for (const [i,radius] of [[0,6],[1,9]]) {
    mesh.getMatrixAt(i,transform);
    assert.equal(transform.elements[0],radius);
    assert.equal(position.setFromMatrixPosition(transform).x,i);
    mesh.getColorAt(i,color);
    assert.ok(i===0 ? color.r>color.b : color.b>color.r);
  }
  parent.position.x=-100;
  scene.updateMatrixWorld(true);
  assert.equal(mesh.getWorldPosition(position).x,-100);
  const ray = new THREE.Raycaster(new THREE.Vector3(-100,5,0),new THREE.Vector3(0,-1,0));
  assert.deepEqual(ray.intersectObject(scene,true),[]);
  assert.equal(scene.getObjectsByProperty('isPointLight',true).length,0);
  pool.update({x:0,z:0},[]);
  assert.equal(pool.evidence().drawCalls,0);
  pool.dispose();
  assert.equal(parent.children.length,0);
});

test('receiver heights follow slopes while discontinuities and unsupported areas are clipped',t => {
  const parent = new THREE.Group();
  const pool = createLightPoolDecals(parent,{
    sampleSurface:(x,z) => z > 2 ? null : x < 0 ? x*.10 : x*.10-3,
  });
  t.after(pool.dispose);
  pool.setGlow(1);
  pool.update({x:0,z:0},[lamp(0)]);
  const value = pool.mesh.material.uniforms.receivers.value;
  const supported = [];
  for (let i=0;i<value.image.width;i++) {
    const [a,b,c,valid] = value.image.data.subarray(i*4,i*4+4);
    if(valid) supported.push([a,b,c]);
  }
  assert.ok(supported.length > 0 && supported.length < value.image.width/2);
  assert.ok(supported.some(([a,b,c]) => a !== b || b !== c));
  assert.ok(supported.every(heights => heights.every(y => y >= -.61 && y <= 0)));
  pool.setGlow(0);
  assert.equal(pool.mesh.visible,false);
});

test('world night and day submit at most one pool mesh and contain zero PointLights',async t => {
  const {options}=fixture(t);
  let scene;
  const world=await createWorld({...options,rendererFactory:()=>({...rendererFactory(),render(s){scene=s;}})});
  t.after(world.dispose);
  assert.ok(await world.restore({x:-2795,z:94,yaw:.12,pitch:.02}));
  for(let i=0;i<600&&world.getTravelState().loading;i++){
    await new Promise(setImmediate);
    world.pumpStreaming();
  }
  assert.equal(world.getTravelState().loading,false);
  for (const [time,expected] of [['night',1],['day',0]]) {
    world.setTime(time);
    world.render();
    let drawCalls=0;
    scene.traverseVisible(o => {
      if (o.name==='street-light-pool-decals' && o.count && o.material.visible) drawCalls++;
    });
    const lights=scene.getObjectsByProperty('isPointLight',true).length;
    assert.equal(lights,0);
    assert.equal(drawCalls,expected);
    t.diagnostic(`${time}: PointLight=${lights}, light-pool batches=${drawCalls}`);
  }
});
