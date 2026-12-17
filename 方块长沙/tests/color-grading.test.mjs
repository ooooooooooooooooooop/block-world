import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createColorGrading,gradingBlend,makeColorLut} from '../src/color-grading.mjs';
import {resolveCityLighting} from '../src/city-lighting.mjs';
import {createCityMaterialLibrary} from '../src/city-materials.mjs';
import {sampleTimeOfDay} from '../src/time-of-day.mjs';

test('all five procedural cubes have linear trilinear sampling and finite, distinct grades',()=>{
  const names=['morning','day','sunset','night','rain-night'];
  const center=4*(16+32*16+32*32*16);
  const colors=names.map(name=>{
    const lut=makeColorLut(name);
    assert.ok(lut.isData3DTexture);
    assert.deepEqual([lut.image.width,lut.image.height,lut.image.depth],[32,32,32]);
    assert.equal(lut.type,THREE.HalfFloatType);
    assert.equal(lut.magFilter,THREE.LinearFilter);
    assert.equal(lut.minFilter,THREE.LinearFilter);
    assert.equal(lut.colorSpace,THREE.NoColorSpace);
    assert.equal(lut.image.data.byteLength,32**3*8);
    for (const value of lut.image.data) assert.ok(value<=0x3c00);
    const mid=Array.from(lut.image.data.subarray(center,center+3),THREE.DataUtils.fromHalfFloat);
    lut.dispose();
    return mid;
  });
  assert.equal(new Set(colors.map(rgb=>rgb.join(','))).size,5);
  assert.throws(()=>makeColorLut('unrecognized'),RangeError);
});

test('grades use clock interpolation, recover the morning alias and fade rain by night weight',()=>{
  const sample=(hour,weather='rain')=>sampleTimeOfDay(hour,weather,resolveCityLighting);
  assert.deepEqual(gradingBlend(sample(8.5)),{a:'morning',b:'day',weight:0,rainWeight:0});
  assert.equal(gradingBlend(sample(8.49999)).b,'morning');
  assert.equal(gradingBlend(sample(8.49999)).weight>.99999,true);
  assert.deepEqual(gradingBlend(sample(18.75)),{a:'sunset',b:'night',weight:.5,rainWeight:.5});
  assert.equal(gradingBlend(sample(23)).rainWeight,1);
  assert.equal(gradingBlend(sample(23,'clear')).rainWeight,0);
  assert.equal(gradingBlend(sample(12)).a,'day');
});

test('inline shader preserves managed hooks and supplies current renderer uniforms',()=>{
  const renderer={};
  const grading=createColorGrading(renderer);
  const library=createCityMaterialLibrary(),scene=new THREE.Scene();
  const material=library.create(0xffffff,{model:'standard'});
  let callbacks=0;
  material.onBeforeCompile=()=>{callbacks++;};
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(),material));
  const key=material.customProgramCacheKey();
  grading.sync({toneMapping:'aces',lutEnabled:true,sample:{time:'night',weather:'rain'}});
  grading.bindScene(scene);
  grading.bindScene(scene);
  const shader={uniforms:{}};
  material.onBeforeCompile(shader,renderer);
  assert.equal(callbacks,1);
  assert.equal(material.customProgramCacheKey(),key);
  assert.equal(shader.uniforms.cityToneCurve.value,1);
  assert.equal(shader.uniforms.cityLutRainBlend.value,1);
  const texture=shader.uniforms.cityLutRain.value;
  const otherRenderer={};
  const other=createColorGrading(otherRenderer);
  other.sync({toneMapping:'agx'});
  other.bindScene(scene);
  const otherShader={uniforms:{}};
  material.onBeforeCompile(otherShader,otherRenderer);
  assert.equal(callbacks,2);
  assert.strictEqual(otherShader.uniforms.cityToneCurve,other.uniforms.cityToneCurve);
  assert.equal(otherShader.uniforms.cityToneCurve.value,0);
  assert.equal(otherShader.uniforms.cityLutEnabled.value,false);
  assert.equal(shader.uniforms.cityToneCurve.value,1);
  let disposed=false;
  texture.addEventListener('dispose',()=>{disposed=true;});
  grading.release();
  assert.equal(shader.uniforms.cityLutRain.value,null);
  assert.equal(grading.bytes,0);
  assert.ok(disposed);
});

test('AgX selects Punchy before the optional LUT',()=>{
  const grade=createColorGrading({});
  const shader=THREE.ShaderChunk.tonemapping_pars_fragment;
  assert.match(shader,/pow\(AgXToneMapping\(color\), vec3\(1\.35\)\)/);
  assert.match(shader,/mix\(vec3\(luma\), curve, 1\.4\)/);
  assert.match(shader,/else mapped = cityAgXPunchy\(color\);\s+if \(!cityLutEnabled\) return mapped;/);
  grade.sync({});
  assert.equal(grade.uniforms.cityToneCurve.value,1);
});
