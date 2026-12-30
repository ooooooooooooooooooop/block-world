import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {CASCADE_SPLITS,createCascadedShadows} from '../src/cascaded-shadows.mjs';
import {createShadowBasis,setCelestialDirection} from '../src/city-lighting.mjs';
import {cacheSceneryShadow} from '../src/world-render-policy.mjs';

function fixture(quality='high') {
  const scene = new THREE.Scene(), sun = new THREE.DirectionalLight();
  scene.add(sun,sun.target);
  const cascades = createCascadedShadows(scene,sun);
  const camera = new THREE.PerspectiveCamera(65,16/9,.1,6000);
  cascades.setQuality(quality);
  cascades.setMode('full');
  const basis = azimuth => createShadowBasis(setCelestialDirection(azimuth,32));
  const sync = ({x=0,origin=0,azimuth=113,version=0}={}) => {
    camera.position.set(x-origin,4,0);
    cascades.stageNear(camera,basis(azimuth),origin,0);
    return cascades.syncFar(version);
  };
  function markRendered() {
    for(const light of cascades.farLights.filter(light=>light.castShadow)) {
      light.shadow.updateMatrices(light);
      light.shadow.needsUpdate=false;
      light.shadow.map ??= new THREE.WebGLRenderTarget(1,1);
    }
  }
  return {scene,sun,camera,cascades,sync,markRendered};
}

test('preset splits, shadow-only far lights and weather intensity match the CSM contract', t => {
  const {sun,cascades} = fixture();
  t.after(cascades.release);
  const lights=[sun,...cascades.farLights];
  assert.deepEqual(CASCADE_SPLITS.high,[.5,28,160,900]);
  assert.deepEqual(CASCADE_SPLITS.ultra,CASCADE_SPLITS.high);
  assert.deepEqual(CASCADE_SPLITS.medium,[.5,60,420]);
  assert.deepEqual(lights.map(light=>light.shadow.mapSize.x),[1536,1536,1536]);
  assert.deepEqual(cascades.farLights.map(light=>light.intensity),[0,0]);
  assert.match(THREE.ShaderChunk.lights_fragment_begin,/cityShadowDepth < 900\.0/);
  assert.match(THREE.ShaderChunk.lights_fragment_begin,/cityShadowDepth < 420\.0/);

  cascades.setQuality('ultra');
  assert.deepEqual(lights.map(light=>light.shadow.mapSize.x),[2048,2048,2048]);
  cascades.setQuality('high');
  assert.deepEqual(lights.map(light=>light.shadow.mapSize.x),[1536,1536,1536]);

  cascades.setMode('rain');
  assert.deepEqual(lights.map(light=>light.shadow.intensity),[0,.35,.35]);
  assert.ok(cascades.farLights.every(light=>Math.abs(light.shadow.radius)===3));
  cascades.setMode('off');
  assert.ok(lights.every(light=>!light.castShadow));
  cascades.setMode('full');
  cascades.setQuality('medium');
  assert.deepEqual(lights.filter(light=>light.castShadow).map(light=>light.shadow.mapSize.x),[1024,1024]);
  cascades.setQuality('low');
  assert.ok(lights.every(light=>!light.castShadow));
});

test('far maps survive rebasing and redraw only beyond movement, sun angle or page version thresholds', t => {
  const {cascades,sync,markRendered} = fixture();
  t.after(cascades.release);
  assert.equal(sync(),true);
  markRendered();
  const far = cascades.farLights[0].shadow;
  const probe = new THREE.Vector3(20,4,0).applyMatrix4(far.matrix);
  assert.equal(sync({origin:1024}),false);
  assert.ok(probe.distanceTo(new THREE.Vector3(20-1024,4,0).applyMatrix4(far.matrix)) < 1e-12);
  assert.equal(sync({x:64,origin:1024}),false);
  assert.equal(sync({x:64.01,origin:1024}),true);
  markRendered();
  // The sun is elevated at 32°, so a .17° azimuth delta is below .15° in 3D.
  assert.equal(sync({x:64.01,azimuth:113.17}),false);
  assert.equal(sync({x:64.01,azimuth:113.18}),true);
  markRendered();
  assert.equal(sync({x:64.01,azimuth:113.18,version:1}),true);
  markRendered();
  assert.equal(sync({x:64.01,azimuth:113.18,version:1}),false);
  cascades.release();
  assert.equal(far.map,null);
  assert.equal(sync({x:64.01,azimuth:113.18,version:1}),true);
});

test('near cache draws scenery once, actors on each update, and far draws only committed render pages', t => {
  const {scene,sun,camera,cascades,sync}=fixture();
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  const caster = name => Object.assign(new THREE.Mesh(geometry,material),{name,castShadow:true});
  const [page,shell,actor]=['page','shell','actor'].map(caster);
  scene.add(page,shell,actor);
  scene.updateMatrixWorld(true);
  const pageRecord={root:page,version:1,castShadow:true};
  const shellRecord={root:shell,version:2,castShadow:true};
  const calls=[];
  let target=null, pageReads=0;
  const renderer={
    getRenderTarget:()=>target,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,
    setRenderTarget:value=>{target=value;},clear(){},copyTextureToTexture(){calls.push('copy');},
    shadowMap:{enabled:true,needsUpdate:true,autoUpdate:false,type:THREE.PCFShadowMap,
      render(lights,root){
        for(const light of lights) {
          const s=light.shadow;
          renderer.setRenderTarget(s.map ??= new THREE.WebGLRenderTarget(1,1));
          renderer.clear();
          calls.push([light===sun?'near':light.name,root.children.filter(object=>object.castShadow&&object.isMesh&&object.visible).map(object=>object.name)]);
          s.needsUpdate=false;
        }
        this.needsUpdate=false;
      }},
  };
  const cache=cacheSceneryShadow(renderer,sun,()=>[pageRecord,shellRecord],{
    farLights:cascades.farLights,staticPages:()=>{pageReads++;return [pageRecord];},
  });
  t.after(()=>{cache.dispose();cascades.release();geometry.dispose();material.dispose();});
  sync();
  sun.shadow.needsUpdate=true;
  renderer.shadowMap.render([sun,...cascades.farLights],scene,camera);
  assert.deepEqual(calls,[['near',['page','shell']],'copy',['near',['actor']],
    ['city-sun-shadow-1',['page']],['city-sun-shadow-2',['page']]]);
  calls.length=0;
  sun.shadow.needsUpdate=renderer.shadowMap.needsUpdate=true;
  renderer.shadowMap.render([sun,...cascades.farLights],scene,camera);
  assert.deepEqual(calls,['copy',['near',['actor']]]);
  assert.equal(pageReads,1);

  calls.length=0;
  cascades.setMode('rain');
  sync({version:1});
  renderer.shadowMap.needsUpdate=true;
  renderer.shadowMap.render([sun,...cascades.farLights],scene,camera);
  assert.deepEqual(calls,[['city-sun-shadow-1',['page']],['city-sun-shadow-2',['page']]]);
});
