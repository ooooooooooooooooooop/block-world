import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createAmbientOcclusion, resolveGtaoConfig} from '../src/ambient-occlusion.mjs';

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

test('GTAO slice/tap sampling is art-profile driven per tier and defaults to next-gen4-preview while preserving legacy-gen1 2x3 baseline', () => {
  const {ao,draws,run,input,renderer,initial}=fixture();
  // Omitting profileId defaults to next-gen4-preview (high 3x3 = 18 samples).
  ao.setQuality('high');
  assert.deepEqual([ao.evidence().profileId,ao.evidence().slices,ao.evidence().taps,ao.evidence().samples],['next-gen4-preview',3,3,18]);
  // Explicit legacy-gen1 keeps the historical 2x3 loop counts per pixel.
  ao.setConfig({profileId:'legacy-gen1'});
  ao.setQuality('high');
  run();
  let u=draws[draws.length-2].material.uniforms;
  assert.equal(u.uAoSlices.value,2);
  assert.equal(u.uAoTaps.value,3);
  assert.equal(u.uAoContactBoost.value,0);
  assert.equal(ao.evidence().samples,2*3*2);
  ao.setQuality('ultra');
  run();
  u=draws[draws.length-2].material.uniforms;
  assert.equal(u.uAoSlices.value,2);
  assert.equal(u.uAoTaps.value,3);
  // next-gen4-preview tier table: ultra 4x4, high 3x3, medium 2x2.
  ao.setConfig({profileId:'next-gen4-preview'});
  ao.setQuality('high');
  assert.deepEqual([ao.evidence().slices,ao.evidence().taps,ao.evidence().samples],[3,3,18]);
  run();
  u=draws[draws.length-2].material.uniforms;
  assert.equal(u.uAoSlices.value,3);
  assert.equal(u.uAoTaps.value,3);
  ao.setQuality('ultra');
  assert.deepEqual([ao.evidence().slices,ao.evidence().taps,ao.evidence().samples],[4,4,32]);
  run();
  u=draws[draws.length-2].material.uniforms;
  assert.equal(u.uAoSlices.value,4);
  assert.equal(u.uAoTaps.value,4);
  const medium=resolveGtaoConfig({profileId:'next-gen4-preview',tier:'medium'});
  assert.deepEqual([medium.slices,medium.taps,medium.samples],[2,2,8]);
  const legacy=resolveGtaoConfig({profileId:'legacy-gen1',tier:'high'});
  assert.deepEqual([legacy.slices,legacy.taps,legacy.samples],[2,3,12]);
  const defaultCfg=resolveGtaoConfig({tier:'high'});
  assert.deepEqual([defaultCfg.profileId,defaultCfg.slices,defaultCfg.taps,defaultCfg.samples],['next-gen4-preview',3,3,18]);
  // Shader loops use constant GLSL ES 1.00 bounds with dynamic break, no hardcoded 2x3 counts.
  const shader=draws[draws.length-2].material.fragmentShader;
  assert.match(shader,/for \(int slice = 0; slice < 6; slice\+\+\)/);
  assert.match(shader,/if \(slice >= uAoSlices\) break;/);
  assert.match(shader,/for \(int tap = 1; tap <= 6; tap\+\+\)/);
  assert.match(shader,/if \(tap > uAoTaps\) break;/);
  assert.match(shader,/visibility \/ slices/);
  assert.doesNotMatch(shader,/for \(int slice = 0; slice < 2;/);
  assert.doesNotMatch(shader,/for \(int tap = 1; tap <= 3;/);
  assert.equal(renderer.getRenderTarget(),initial);
  ao.dispose();
});

test('GTAO contactBoost defaults to 0 (no shader change) and is wired through setConfig/evidence', () => {
  const {ao,draws,run,input}=fixture();
  ao.setQuality('high');
  run();
  const shader=draws[draws.length-2].material.fragmentShader;
  // Default boost 0 skips the attenuation branch entirely, so output stays byte-identical to HEAD.
  assert.match(shader,/if \(uAoContactBoost > 0\.0\) \{/);
  assert.match(shader,/raiseAmount \*= 1\.0 \+ uAoContactBoost \* nearWeight;/);
  assert.match(shader,/float raiseAmount = max\(direction - cosine, 0\.0\) \* falloff \* step\(1e-7, distanceSq\);/);
  assert.equal(draws[draws.length-2].material.uniforms.uAoContactBoost.value,0);
  assert.equal(ao.evidence().contactBoost,0);
  ao.setConfig({contactBoost:0.5});
  run();
  assert.equal(draws[draws.length-2].material.uniforms.uAoContactBoost.value,0.5);
  assert.equal(ao.evidence().contactBoost,0.5);
  // Targets are reused across tier/config changes: no new GPU allocations.
  const firstHalf=draws[0].target, firstOut=draws[1].target;
  ao.setConfig({profileId:'next-gen4-preview',contactBoost:0});
  ao.setQuality('ultra');
  assert.equal(run(),firstOut);
  assert.equal(draws[draws.length-2].target,firstHalf);
  assert.equal(draws[draws.length-1].target,firstOut);
  assert.equal(draws.length,6);
  ao.dispose();
});
