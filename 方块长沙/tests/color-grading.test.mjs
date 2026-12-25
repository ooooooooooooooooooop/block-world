import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createColorGrading,gradingBlend,makeColorLut,makeGen4DayGradeLut,resolveGen4DayGrade} from '../src/color-grading.mjs';
import {NEXT_GEN4_PROFILE_ID,resolveArtProfileConfig} from '../src/art-profile.mjs';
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

test('next-gen4-preview switches cleanly when g4f_cinematicDayGrade toggles and disposes old cubes',()=>{
  const renderer={};
  const grading=createColorGrading(renderer);
  const baseCfg=resolveArtProfileConfig(NEXT_GEN4_PROFILE_ID,'high');
  const offCfg={
    ...baseCfg,
    nextGenSlots:{
      ...baseCfg.nextGenSlots,
      g4f_cinematicDayGrade:{enabled:false,active:false},
    },
  };
  const enabledCfg={
    ...baseCfg,
    nextGenSlots:{
      ...baseCfg.nextGenSlots,
      g4f_cinematicDayGrade:{enabled:true,active:true},
    },
  };

  // Flag off: standard 5-cube resident set
  grading.sync({toneMapping:'agx',lutEnabled:true,sample:{hour:8.5,time:'morning',weather:'clear'},artProfileConfig:offCfg});
  assert.equal(grading.bytes,5*(32**3*8));
  const offTex=grading.uniforms.cityLutA.value;
  let offDisposed=false;
  offTex.addEventListener('dispose',()=>{offDisposed=true;});

  // Flag on: 6 day-grade keyframes + night + rain-night = 8 cubes
  grading.sync({toneMapping:'agx',lutEnabled:true,sample:{hour:8.5,time:'morning',weather:'clear'},artProfileConfig:enabledCfg});
  assert.equal(offDisposed,true);
  assert.equal(grading.bytes,8*(32**3*8));
  assert.equal(grading.evidence().a,'g4d_8.5');
  const onTex=grading.uniforms.cityLutA.value;
  let onDisposed=false;
  onTex.addEventListener('dispose',()=>{onDisposed=true;});

  // Toggle back off: disposes day-grade cubes and restores 5-cube set
  grading.sync({toneMapping:'agx',lutEnabled:true,sample:{hour:8.5,time:'morning',weather:'clear'},artProfileConfig:offCfg});
  assert.equal(onDisposed,true);
  assert.equal(grading.bytes,5*(32**3*8));

  // Direct API sanity
  const recipe=resolveGen4DayGrade(8.5,'clear');
  assert.ok(recipe.warm>0 && recipe.cool>0);
  const lut=makeGen4DayGradeLut(8.5,'clear');
  assert.ok(lut.isData3DTexture);
  lut.dispose();
  grading.release();
  assert.equal(grading.bytes,0);
});

test('WP-V0814-03: next-gen4-preview day-grade aligns rainWeight phase with nightWeight across 18:30-19:30 and 04:30-05:30',()=>{
  const renderer={};
  const grading=createColorGrading(renderer);
  const baseCfg=resolveArtProfileConfig(NEXT_GEN4_PROFILE_ID,'high');
  const enabledCfg={
    ...baseCfg,
    nextGenSlots:{
      ...baseCfg.nextGenSlots,
      g4f_cinematicDayGrade:{enabled:true,active:true},
    },
  };

  for (const hour of [18.5, 18.6, 18.75, 18.9, 19.0, 19.25, 4.75, 5.0, 5.15, 5.25, 5.4, 5.5]) {
    const sample = sampleTimeOfDay(hour, 'rain', resolveCityLighting);
    grading.sync({ toneMapping: 'agx', lutEnabled: true, sample, artProfileConfig: enabledCfg });
    const ev = grading.evidence();
    assert.ok(
      Math.abs(ev.rainWeight - sample.palette.nightWeight) < 1e-6,
      `hour=${hour} rainWeight=${ev.rainWeight} vs nightWeight=${sample.palette.nightWeight}`,
    );
  }

  // Fallback without palette.nightWeight still finishes dusk at 19.0 and dawn at 5.0
  grading.sync({ toneMapping: 'agx', lutEnabled: true, sample: { hour: 19.0, time: 'night', weather: 'rain' }, artProfileConfig: enabledCfg });
  assert.equal(grading.evidence().weight, 1);
  assert.equal(grading.evidence().rainWeight, 1);
  grading.sync({ toneMapping: 'agx', lutEnabled: true, sample: { hour: 5.0, time: 'night', weather: 'rain' }, artProfileConfig: enabledCfg });
  assert.equal(grading.evidence().weight, 0);
  assert.equal(grading.evidence().rainWeight, 1);

  // Clear weather keeps rainWeight at 0
  const clearDusk = sampleTimeOfDay(18.75, 'clear', resolveCityLighting);
  grading.sync({ toneMapping: 'agx', lutEnabled: true, sample: clearDusk, artProfileConfig: enabledCfg });
  assert.equal(grading.evidence().rainWeight, 0);

  grading.release();
});
