import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {resolveCityLighting} from '../src/city-lighting.mjs';
import {configureCityColourOutput,cityColourEvidence} from '../src/city-materials.mjs';
import {sampleTimeOfDay,readClock} from '../src/time-of-day.mjs';
import {bloomBatchLimit,createSelectiveBloom} from '../src/selective-bloom.mjs';

test('four light anchors keep distinct palettes, ratios and exposure with three legacy PMREM keys', () => {
  const expected = [
    [8.5, 0x2c9ddd, 0x95d4ed, 0xfff4e4, 2.61, 1.40, .15, 1.12],
    [12.5, 0x3999df, 0xa8dcf1, 0xfff5e6, 2.20, 1.24, .14, 1.04],
    [17.5, 0x4f6fa9, 0xf5bc85, 0xffb16f, 1.8, .88, .10, .98],
    [22.5, 0x0c142b, 0x304266, 0xbcd1ff, .24, .44, .050, 1.10],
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
  assert.ok(ratios[2]>ratios[0] && ratios[0]>2*ratios[3]);
  assert.ok(ratios[1]>ratios[3]*2);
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

function fixture({float = true, incompleteAt = Infinity} = {}) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const geometry = new THREE.PlaneGeometry();
  const material = new THREE.MeshLambertMaterial({emissive:0x3ee4ff});
  material.userData.bloomRole='sign';
  const white = new THREE.MeshLambertMaterial({color:0xffffff});
  for (let i=0;i<12;i++) scene.add(new THREE.Mesh(geometry,i<3?white:material));
  const allocated = new Set(), seen = new Set();
  const renderStats = {calls:0,triangles:0};
  let target=null, width=1281, height=801, checks=0;
  const renderer = {
    extensions:{has:()=>float}, info:{autoReset:true,render:renderStats,reset(){renderStats.calls=renderStats.triangles=0;}},
    getDrawingBufferSize:out=>out.set(width,height),getRenderTarget:()=>target,
    getContext:()=>({FRAMEBUFFER:1,FRAMEBUFFER_COMPLETE:2,checkFramebufferStatus:()=>++checks<incompleteAt?2:3}),
    setRenderTarget(next) {
      target=next;
      if (!next || seen.has(next)) return;
      seen.add(next);
      allocated.add(next);
      next.addEventListener('dispose',()=>assert.ok(allocated.delete(next),'target disposed once'));
    },
    renderLists:{get:()=>({opaque:scene.children.map((object,z)=>({object,z,material:object.material,geometry}))})},
    render(passScene) {
      if (this.info.autoReset) this.info.reset();
      renderStats.calls+=passScene.children.length;
      renderStats.triangles+=passScene.children.length*2;
      if (passScene!==scene && passScene.background) {
        for (const mesh of passScene.children) {
          const shader={uniforms:{},fragmentShader:'#include <opaque_fragment>'};
          assert.notEqual(mesh.material.color,white.color);
          assert.equal(mesh.material.userData.bloomRole,'sign');
          mesh.material.onBeforeCompile(shader,this);
          assert.match(shader.fragmentShader,/gl_FragCoord.z > cityDepth/);
          assert.match(shader.fragmentShader,/vec3 cityBloom = totalEmissiveRadiance/);
          assert.ok(shader.uniforms.cityMainDepth.value.isDepthTexture);
        }
      }
    },
  };
  const bloom=createSelectiveBloom(renderer);
  return {scene,renderer,bloom,allocated,seen,resize(w,h){width=w;height=h;bloom.resize();},
    frame(options){return bloom.render(scene,camera,{hour:22.5,quality:'medium',...options});}};
}

test('daylight, low, weak, venue and explicit opt-out use one direct draw with no target', () => {
  const f=fixture();
  for(const options of [{hour:8.5},{quality:'low'},{weak:true},{interior:true},{enabled:false}]) {
    assert.equal(f.frame(options),false);
    assert.equal(f.seen.size,0);
    assert.deepEqual(f.bloom.evidence(),{reason:'direct',extraDrawCalls:0,redrawTriangles:0,batches:0,targets:0,bytes:0});
    assert.equal(f.renderer.info.render.calls, f.scene.children.length);
  }
  f.bloom.dispose();
});

test('nighttime uses capped visible batches, two half-size targets, and three fullscreen draws', () => {
  const f=fixture();
  for (const [quality,mobile,batches,taps] of [['medium',false,5,5],['high',false,7,7],['medium',true,3,5],['high',true,4,5]]) {
    assert.equal(bloomBatchLimit({quality,mobile,hour:22.5}),batches);
    assert.equal(f.frame({quality,mobile}),true);
    assert.deepEqual(f.bloom.evidence(),{reason:'active',batches,taps,redrawTriangles:batches*2,extraDrawCalls:batches+3,
      targets:3,bytes:12*1281*801+16*641*401});
    assert.equal(f.renderer.info.render.calls,f.scene.children.length+batches+3);
    assert.equal(f.renderer.info.autoReset,true);
    assert.equal(f.renderer.getRenderTarget(),null);
  }
  assert.deepEqual([...f.allocated].map(({width,height})=>[width,height]),[[1281,801],[641,401],[641,401]]);
  f.resize(640,400);
  assert.equal(f.allocated.size,0);
  assert.equal(f.bloom.bytes,0);
  f.frame();
  assert.deepEqual([...f.allocated].map(({width,height})=>[width,height]),[[640,400],[320,200],[320,200]]);
  f.bloom.contextLost();
  assert.equal(f.allocated.size,0);
  assert.equal(f.frame(),false);
  f.bloom.contextRestored();
  assert.equal(f.frame(),true);
  assert.equal(f.frame({interior:true}),false);
  assert.equal(f.allocated.size,0);
  assert.equal(f.frame(),true);
  f.bloom.dispose();
  f.bloom.dispose();
  assert.equal(f.allocated.size,0);
  assert.equal(f.bloom.bytes,0);
});

test('missing float support and incomplete framebuffers fall back and release initialized targets', () => {
  for (const options of [{float:false},{incompleteAt:2}]) {
    const f=fixture(options);
    assert.equal(f.frame(),false);
    assert.equal(f.allocated.size,0);
    assert.equal(f.bloom.evidence().reason,'unavailable');
    assert.equal(f.bloom.evidence().extraDrawCalls,0);
    assert.equal(f.renderer.getRenderTarget(),null);
    const attempts=f.seen.size;
    assert.equal(f.frame(),false);
    assert.equal(f.seen.size,attempts);
    f.bloom.dispose();
  }
});

test('wave one does not instantiate PointLight or schedule its own animation frame', () => {
  for (const name of ['selective-bloom','world','world-photo','world-clock','city-lighting','city-materials','time-of-day',
    'building-facade','building-facade-look','wuyi']) {
    const source=readFileSync(new URL(`../src/${name}.mjs`,import.meta.url),'utf8');
    assert.doesNotMatch(source,/\bnew\s+(?:THREE\.)?PointLight\s*\(/,name);
    assert.doesNotMatch(source,/\brequestAnimationFrame\s*\(/,name);
  }
});
