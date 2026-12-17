import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {applyCityShadowPolicy,resolveCityLighting} from '../src/city-lighting.mjs';
import {configureCityColourOutput,cityColourEvidence} from '../src/city-materials.mjs';
import {sampleTimeOfDay,readClock} from '../src/time-of-day.mjs';
import {createSelectiveBloom} from '../src/selective-bloom.mjs';

test('four light anchors keep distinct palettes, ratios and exposure with three legacy PMREM keys', () => {
  const expected = [
    [8.5, 0x2c9ddd, 0x95d4ed, 0xfff0d8, 3.4, .62, 0, 1.12],
    [12.5, 0x3999df, 0xa8dcf1, 0xfff5e6, 3.0, .66, 0, 1.04],
    [17.5, 0x4f6fa9, 0xf5bc85, 0xffb16f, 2.2, .54, .03, .98],
    [22.5, 0x0c142b, 0x304266, 0xbcd1ff, .15, .18, .012, 1.10],
  ];
  const sample = hour => sampleTimeOfDay(hour,'clear',resolveCityLighting);
  for (const [hour, ...values] of expected) {
    const {palette:p,pmrem} = sample(hour);
    assert.deepEqual([p.top.getHex(),p.horizon.getHex(),p.keyColor.getHex(),p.key,p.hemi,p.fill,p.exposure],values);
    for (const mode of [pmrem.a,pmrem.b]) assert.ok(['day','sunset','night'].includes(mode));
  }
  const ratios = expected.map(([hour]) => {
    const {key,hemi,fill} = sample(hour).palette;
    return key/(hemi+fill);
  });
  assert.ok(ratios.slice(0,3).every(ratio=>ratio>=3.5));
  assert.ok(ratios[3]<1);
  const morning = sample(8.5).palette, night = sample(22.5).palette;
  assert.deepEqual([morning.skyLight.getHex(),morning.groundLight.getHex(),night.skyLight.getHex()],
    [0xa9cdf5,0x8a7a63,0x1a2340]);
  for (const [time,hour] of [['day',12],['sunset',17.5],['night',21]]) {
    assert.deepEqual(readClock({time}),{kind:'preset',hour,playing:false});
    assert.equal(sample(hour).time,time);
  }
  const renderer = {};
  configureCityColourOutput(renderer,{acesEnabled:true,exposure:sample(22.5).palette.exposure});
  assert.equal(cityColourEvidence(renderer).toneMapping,'ACESFilmicToneMapping');
  assert.equal(renderer.toneMappingExposure,1.10);
  configureCityColourOutput(renderer,{acesEnabled:false,exposure:.90});
  assert.equal(renderer.toneMapping,THREE.NeutralToneMapping);
  assert.equal(renderer.toneMappingExposure,.90);
});

test('rain retains daytime static shadow strength and disables it at night', () => {
  const sun = new THREE.DirectionalLight();
  const day = sampleTimeOfDay(12,'rain',resolveCityLighting);
  const night = sampleTimeOfDay(22.5,'rain',resolveCityLighting);
  assert.equal(day.shadowMode,'rain');
  assert.equal(night.shadowMode,'off');
  assert.equal(applyCityShadowPolicy(sun,true,'rain',day.time),true);
  assert.equal(sun.shadow.intensity,.35);
  assert.equal(applyCityShadowPolicy(sun,true,'rain',night.time),false);
  assert.equal(applyCityShadowPolicy(sun,false,'rain',day.time),false);
});

test('legacy bloom entry point exposes the HDR pipeline lifecycle', () => {
  const pipeline=createSelectiveBloom({});
  for (const key of ['render','release','resize','contextLost','contextRestored','evidence','dispose']) {
    assert.equal(typeof pipeline[key],'function',key);
  }
  assert.equal(pipeline.bytes,0);
  pipeline.contextLost();
  assert.equal(pipeline.render(),false);
  pipeline.contextRestored();
  pipeline.dispose();
  pipeline.dispose();
  assert.equal(pipeline.render(),false);
});

test('world defaults to ACES independently of LUT and bloom toggles', () => {
  const world = readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
  assert.match(world,/const selectedToneMapping=\(\)=>toneMapping\?\?'agx';/);
});

test('wave one does not instantiate PointLight or schedule its own animation frame', () => {
  for (const name of ['selective-bloom','world','world-photo','world-clock','city-lighting','city-materials','time-of-day',
    'building-facade','building-facade-look','wuyi']) {
    const source=readFileSync(new URL(`../src/${name}.mjs`,import.meta.url),'utf8');
    assert.doesNotMatch(source,/\bnew\s+(?:THREE\.)?PointLight\s*\(/,name);
    assert.doesNotMatch(source,/\brequestAnimationFrame\s*\(/,name);
  }
});
