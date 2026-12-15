import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createAmbientLife} from '../src/ambient-life.mjs';
import {createRoadWetness} from '../src/city-surfaces.mjs';
import {createHeightRiverFog} from '../src/height-river-fog.mjs';
import {resolveCityLighting} from '../src/city-lighting.mjs';
import {createWorld} from '../src/world.mjs';
import {file,fixture,rendererFactory} from './helpers/city-route-world.mjs';

test('one ambient batch contains bounded world-stable leaves, motes and voxel birds', () => {
  const scene = new THREE.Scene();
  const preference = { matches: false };
  const life = createAmbientLife(scene, () => ({ y: 24, green: true, open: true }), preference);
  try {
    assert.equal(scene.children.length, 1);
    const mesh = scene.getObjectByName('ambient-life-particles');
    assert.ok(mesh.isInstancedMesh && mesh.material.vertexColors && !mesh.castShadow);
    assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);
    const frame = { x: 4155, z: -3290, seconds: 9 };
    life.sync(frame);
    const count = mesh.count;
    assert.ok(mesh.visible && count > 0);
    const matrix = new THREE.Matrix4(), translation = new THREE.Vector3(), color = new THREE.Color();
    const snapshot = (originX, originZ) => Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, matrix);
      translation.setFromMatrixPosition(matrix);
      translation.x += originX;
      translation.z += originZ;
      return translation.toArray();
    });
    const world = snapshot(0, 0), kinds = new Set();
    for (const [i, [x,y,z]] of world.entries()) {
      assert.ok([x,y,z].every(Number.isFinite));
      const radius = Math.hypot(x-frame.x, z-frame.z);
      mesh.getColorAt(i, color);
      if (y < 28) {
        assert.ok(y >= 24 && radius <= 35.01);
        kinds.add(color.getHex() === 0xb59846 ? 'leaf' : 'mote');
      } else {
        assert.ok(y >= 42 && y <= 62 && radius >= 50 && radius <= 96);
        kinds.add('bird');
      }
    }
    assert.deepEqual([...kinds].sort(), ['bird','leaf','mote']);
    life.sync({...frame, originX: 4096, originZ: -4096});
    const moved = snapshot(4096, -4096);
    assert.equal(moved.length, count);
    assert.ok(moved.every((p,i) => p.every((v,j) => Math.abs(v-world[i][j]) < .001)));
    life.sync({...frame,quality:'low'});
    assert.ok(mesh.count > 0 && mesh.count < count);
    for(const hidden of [{interior:true},{reducedMotion:true},{weather:'rain'},{weather:'mist'},{time:'night'}]){
      life.sync({...frame,...hidden});
      assert.equal(mesh.visible,false);
      assert.equal(mesh.count,0);
    }
    preference.matches = true;
    life.sync(frame);
    assert.equal(mesh.visible,false);
    assert.equal(mesh.count,0);
  } finally { life.dispose(); }
});

test('ten world lifetimes release ambient geometry, material and instance buffers exactly once', async t => {
  const {options} = fixture(t);
  const key = '0_0', size = 128;
  const manifest = {schemaVersion:1,origin:options.manifest.origin,chunkSize:size,start:{x:48,z:48},
    chunks:{[key]:{key,ix:0,iz:0,terrain:{size,resolution:17,heights:Array(289).fill(10)},roads:[],buildings:[]}}};
  for(let round=0;round<10;round++){
    let scene;
    const world=await createWorld({...options,manifest,environmentObjects:null,publicAreas:null,
      rendererFactory:()=>({...rendererFactory(),render(value){scene=value;}})});
    try {
      world.setTimeMode('day');
      world.render();
      const [mesh] = scene.getObjectsByProperty('name','ambient-life-particles');
      assert.ok(mesh.visible && mesh.count > 0);
      assert.equal(scene.getObjectsByProperty('name','ambient-life-particles').length,1);
      const counts = [0,0,0];
      [mesh,mesh.geometry,mesh.material].forEach((item,i)=>item.addEventListener('dispose',()=>counts[i]++));
      world.dispose();
      world.dispose();
      assert.deepEqual(counts,[1,1,1]);
      assert.equal(mesh.parent,null);
      assert.equal(mesh.count,0);
    } finally { world.dispose(); }
  }
});

test('wet film and micro sheen only affect rain shading', () => {
  const wet = createRoadWetness();
  const mat = wet.apply(new THREE.MeshLambertMaterial());
  const shader = {...THREE.ShaderLib.lambert,uniforms:{}};
  mat.onBeforeCompile(shader);
  const source = shader.fragmentShader;
  assert.match(source,/if \(uRainWetness > 0\.0\) \{[^}]+wetFilm = smoothstep[^}]+shimmerFade = [^;]+\* wetFilm;[^}]+wetMicroSheen = shimmerFade \*/);
  assert.match(source,/if \(uRainWetness > 0\.0\) \{[^}]+microGlint = [^;]+wetMicroSheen[^}]+sheen \+= [^;]+\* microGlint[^}]+outgoingLight \+= uRainWetness \* min\(sheen/);
  assert.doesNotMatch(source,/rippleDelta|rippleSheen/);
  for(const mode of ['clear','rain','mist']){
    wet.setWeather(mode);
    wet.setTime(3.5);
    assert.equal(shader.uniforms.uRainWetness.value, Number(mode === 'rain'));
    assert.equal(shader.uniforms.uRainRippleTime.value,3.5);
  }
  mat.dispose();
});

test('warm direct light, cool hemisphere and bounded low-sun haze converge at the far plane', () => {
  const scene = new THREE.Scene();
  const fog = createHeightRiverFog();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshLambertMaterial());
  scene.add(mesh);
  fog.attach(scene);
  const shader = {...THREE.ShaderLib.lambert,uniforms:{}};
  mesh.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/cityFogMid \* \(1\.0 - cityFogHorizon\)/);
  for (const time of ['day','sunset','night']) for(const weather of ['clear','mist','rain']) {
    const palette = resolveCityLighting(time,weather);
    assert.ok([palette.hemi,palette.key,palette.fill].every(v=>Number.isFinite(v)&&v>=0&&v<=2.2));
    if(time !== 'night' && weather === 'clear'){
      const sky = new THREE.Color(palette.skyLight), sun = new THREE.Color(palette.keyColor);
      assert.ok(sky.b > sky.r && sun.r > sun.b);
    }
    fog.sync({time,weather,sunDirection:new THREE.Vector3(1,.2,0),night:Number(time==='night')});
    const strength=shader.uniforms.uCityFogSolar.value;
    assert.ok(Number.isFinite(strength)&&strength>=0&&strength<=.62);
    assert.equal(strength>0,time!=='night');
  }
  assert.equal(scene.getObjectsByProperty('isPointLight',true).length,0);
  fog.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('HUD preserves route, touch, keyboard and focus layout hooks without background blur', () => {
  const html=readFileSync(file('index.html'),'utf8'), css=readFileSync(file('styles.css'),'utf8');
  for(const id of ['route-card','touch-move','touch-actions','toolbar','topbar','walk-hint','cancel-route','auto-walk'])
    assert.ok(html.includes('id="'+id+'"'));
  const chrome=css.match(/:is\(#topbar,#toolbar,#minimap-button,#route-card,#walk-hint,#npc-hint,#compass\)\s*\{([^}]*)\}/)?.[1];
  assert.ok(chrome);
  assert.match(chrome,/background:rgba\(23,34,45,\.88\)/);
  assert.doesNotMatch(chrome,/backdrop-filter/);
  assert.match(css,/\[data-touch\] #route-card \{\s*left:calc\(var\(--safe-left\) \+ 114px\)/);
  assert.match(css,/\[data-touch\] #touch-move \{[^}]+width:108px/);
  assert.match(css,/button:focus-visible[^{}]+\{outline:/);
  assert.match(readFileSync(file('sw.js'),'utf8'),/\.\/src\/ambient-life\.mjs/);
});
