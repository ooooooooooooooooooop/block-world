import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createScreenSpaceReflections,ssrTraceShader} from '../src/screen-space-reflections.mjs';

test('SSR reads the HDR mask/depth and uses the bounded horizontal trace',()=>{
  assert.match(ssrTraceShader,/1\.0 - texture2D\(uColor,p\)\.a/);
  assert.match(ssrTraceShader,/reflect\(normalize\(point\),uViewUp\)/);
  assert.match(ssrTraceShader,/i<=24/);
  assert.match(ssrTraceShader,/j<4/);
  assert.match(ssrTraceShader,/smoothstep\(0\.0,0\.075,edgeDistance\(hit\)\)/);
  assert.match(ssrTraceShader,/flatness < 0\.79/);
  assert.match(ssrTraceShader,/reflectivity\(hit\) < 0\.045/);
});

test('SSR runs half-resolution trace and HDR replacement without target feedback',t=>{
  const ssr=createScreenSpaceReflections();
  t.after(()=>ssr.dispose());
  const main={texture:new THREE.Texture()};
  const bloom=new THREE.Texture();
  const depth=new THREE.DepthTexture(801,601);
  let bound=main;
  const draws=[];
  const renderer={
    autoClear:true,
    getRenderTarget:()=>bound,
    setRenderTarget(value){bound=value;},
    render(scene) {
      const {uniforms}=scene.children[0].material;
      assert.equal(uniforms.uColor.value,main.texture);
      assert.equal(uniforms.uDepth.value,depth);
      assert.notEqual(uniforms.uColor.value,bound.texture);
      assert.notEqual(uniforms.uTrace.value,bound.texture);
      if(draws.length===1) assert.equal(uniforms.uBloom.value,bloom);
      draws.push(bound);
    },
  };
  const options={renderer,camera:new THREE.PerspectiveCamera(),resolution:new THREE.Vector2(801,601),
    mainColorTexture:main.texture,colorTexture:main.texture,depthTexture:depth,bloomTexture:bloom};
  assert.equal(ssr.prepare('medium',true),false);
  assert.equal(ssr.pass(options),undefined);
  assert.equal(ssr.prepare('high',true),true);
  assert.equal(ssr.pass({...options,depthTexture:null}),undefined);
  assert.equal(ssr.compositePass(options),undefined);
  assert.equal(ssr.pass(options),undefined);
  assert.equal(ssr.compositePass(options),draws[1]);
  assert.equal(ssr.compositePass(options),undefined);
  assert.deepEqual(draws.map(target=>[target.width,target.height]),[[401,301],[801,601]]);
  assert.ok(draws.every(target=>target.texture.type===THREE.HalfFloatType));
  assert.equal(bound,main);
  assert.equal(renderer.autoClear,true);
  let disposed=0;
  for (const target of draws) target.addEventListener('dispose',()=>{disposed++;});
  assert.equal(ssr.prepare('ultra',false),false);
  assert.equal(disposed,2);
});
