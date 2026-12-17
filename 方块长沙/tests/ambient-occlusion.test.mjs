import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createAmbientOcclusion} from '../src/ambient-occlusion.mjs';

function fixture() {
  let pass, adds=0, removes=0, target={name:'main'}, fail=false;
  const initial=target, draws=[];
  const ao=createAmbientOcclusion({addPass(stage,fn,name){
    assert.deepEqual([stage,name],['afterScene','gtao']);
    pass=fn;
    adds++;
    return ()=>{pass=undefined;removes++;};
  }});
  const renderer={autoClear:true,getRenderTarget:()=>target,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,
    setRenderTarget(value){target=value;},render(scene){
      if(fail)throw new Error('draw failed');
      draws.push({target,material:scene.children[0].material});
    }};
  const input={renderer,camera:new THREE.PerspectiveCamera(60,1,.5,900),resolution:new THREE.Vector2(101,55),
    depthTexture:new THREE.DepthTexture(101,55),colorTexture:new THREE.Texture()};
  return {ao,draws,initial,renderer,input,run:()=>pass(input),fail:()=>{fail=true;},
    counts:()=>[adds,removes]};
}

test('GTAO registers on high and ultra, writes half-resolution horizons and preserves linear HDR alpha', t => {
  const {ao,draws,renderer,initial,run,counts,input}=fixture();
  t.after(ao.dispose);
  ao.setQuality('medium');
  assert.deepEqual(counts(),[0,0]);
  ao.setQuality('high');
  ao.setQuality('ultra');
  assert.deepEqual(counts(),[1,0]);
  const output=run();
  const [half,composite]=draws;
  assert.deepEqual([half.target.width,half.target.height],[51,28]);
  assert.deepEqual([output.width,output.height],[101,55]);
  assert.equal(output.texture.type,THREE.HalfFloatType);
  assert.equal(output.texture.colorSpace,THREE.LinearSRGBColorSpace);
  assert.equal(composite.material.uniforms.halfAO.value,half.target.texture);
  assert.match(half.material.fragmentShader,/cross\(abs\(left\.z\)/);
  assert.match(half.material.fragmentShader,/integrateArc/);
  assert.match(composite.material.fragmentShader,/exp2\(-delta \* delta\)/);
  assert.match(composite.material.fragmentShader,/color\.rgb \*=/);
  assert.equal(renderer.getRenderTarget(),initial);
  assert.equal(renderer.autoClear,true);
  input.resolution.set(80,64);
  assert.equal(run(),output);
  assert.deepEqual([half.target.width,half.target.height,output.width,output.height],[40,32,80,64]);
});

test('GTAO releases both targets and materials on context loss and quality changes', () => {
  const {ao,draws,run,counts,renderer,initial,fail,input}=fixture();
  ao.setQuality('high');
  input.depthTexture=null;
  assert.equal(run(),undefined);
  assert.equal(draws.length,0);
  input.depthTexture=new THREE.DepthTexture(101,55);
  const first=run();
  let disposed=0;
  for(const {target,material} of draws)for(const resource of [target,material]){
    resource.addEventListener('dispose',()=>disposed++);
  }
  ao.release();
  assert.equal(disposed,4);
  assert.notEqual(run(),first);
  fail();
  assert.throws(run,/draw failed/);
  assert.equal(renderer.getRenderTarget(),initial);
  assert.equal(renderer.autoClear,true);
  ao.setQuality('low');
  assert.deepEqual(counts(),[1,1]);
  ao.dispose();
  ao.setQuality('high');
  assert.deepEqual(counts(),[1,1]);
});
