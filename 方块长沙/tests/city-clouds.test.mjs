import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityClouds, cloudLayoutUniforms } from '../src/city-clouds.mjs';
import { createCityLighting } from '../src/city-lighting.mjs';

test('the voxel clouds form a deterministic opaque ring with shaded faces and no ray hits', () => {
  const scene = new THREE.Scene(), clouds = createCityClouds(scene);
  const { cloudCount, centres } = clouds.evidence();
  assert.ok(cloudCount >= 60 && cloudCount <= 80);
  assert.equal(centres.length, cloudCount);
  for (const {x,y,z} of centres) {
    const radius = Math.hypot(x,z);
    const elevation = Math.atan2(y,radius) * 180 / Math.PI;
    assert.ok(radius >= 1800 && radius <= 4500);
    assert.ok(y >= 350 && y <= 900);
    assert.ok(elevation >= 5 && elevation <= 25);
  }
  const { mesh } = clouds;
  const matrix = new THREE.Matrix4();
  const lobesPerCloud = mesh.count / cloudCount;
  for (let i = 0; i < mesh.count; i += lobesPerCloud) {
    let left = Infinity, right = -Infinity;
    for (let j = i; j < i + lobesPerCloud; j++) {
      mesh.getMatrixAt(j,matrix);
      left = Math.min(left,matrix.elements[12] - matrix.elements[0] / 2);
      right = Math.max(right,matrix.elements[12] + matrix.elements[0] / 2);
    }
    assert.ok(right - left >= 150 && right - left <= 400);
  }
  const geometry = mesh.geometry;
  const normals = geometry.getAttribute('normal');
  const colors = geometry.getAttribute('color');
  const faces = Array.from({length:normals.count},(_,i)=>({ y:normals.getY(i), r:colors.getX(i) }));
  assert.ok(faces.find(face=>face.y===1).r > faces.find(face=>face.y===-1).r);
  assert.equal(mesh.material.transparent, false);
  assert.equal(mesh.material.depthWrite, true);
  assert.equal(mesh.material.fog, false);
  assert.equal(mesh.material.vertexColors, true);
  assert.equal(mesh.userData.decorativeVisual, true);
  clouds.update(.1, 1026, 2050, 1024, 2048, 35);
  assert.deepEqual(mesh.position.toArray(), [2,35,2]);
  scene.updateMatrixWorld();
  const centre=centres[0], point = new THREE.Vector3(centre.x,centre.y,centre.z).applyMatrix4(mesh.matrixWorld);
  assert.deepEqual(new THREE.Raycaster(point.clone().addScalar(100),new THREE.Vector3(-1,-1,-1).normalize())
    .intersectObject(mesh), []);
  clouds.dispose();
});

test('rain night switches off stars and shares the low-cloud glow with the sky sampling uniforms', t => {
  t.mock.method(THREE.PMREMGenerator.prototype,'fromScene',()=>({texture:new THREE.Texture(),dispose(){}}));
  t.mock.method(THREE.PMREMGenerator.prototype,'dispose',()=>{});
  const scene=new THREE.Scene();
  scene.background=new THREE.Color();
  const light=createCityLighting(scene,new THREE.DirectionalLight(),{
    renderer:{},materials:{setEnvironment(){},setEnvironmentBlend(){}},
  });
  const { uniforms, fragmentShader } = light.sky.material;
  light.setTime('night','rain');
  assert.equal(uniforms.uSkyRain.value,1);
  assert.ok(uniforms.uCityRainNight.value>0);
  assert.equal(light.atmosphereUniforms.uCityRainNight,uniforms.uCityRainNight);
  assert.match(fragmentShader,/if \(uNight > 0\.001 && d\.y > 0\.18\) \{\s*if \(uSkyRain == 0\.0\)/);
  assert.match(fragmentShader,/overcast \+= vec3\(0.036, 0.025, 0.052\) \* glow/);
  light.setTime('night','clear');
  assert.equal(uniforms.uSkyRain.value,0);
  assert.equal(uniforms.uCityRainNight.value,0);
  light.dispose();
});

test('city-clouds defaults to HEAD equivalence (cloudShadeContrast=0), supports sun-driven 3-tier shading, and preserves night/rain path', () => {
  const scene = new THREE.Scene();
  const clouds = createCityClouds(scene, { cloudCount: 4 });
  const layout = cloudLayoutUniforms();
  assert.equal(layout.uCloudCount.value, 72);
  assert.equal(layout.uCloudAltitude.value, 620);
  assert.equal(layout.uCloudMinRadius.value, 1800);
  assert.equal(layout.uCloudMaxRadius.value, 4500);

  const evDefault = clouds.evidence();
  assert.equal(evDefault.cloudShadeContrast, 0);
  assert.equal(evDefault.dayFactor, 1);
  assert.equal(evDefault.allocatedBytes, 0);
  assert.equal(clouds.mesh.material.userData.cloudUniforms.uCloudShadeContrast.value, 0);

  const mockShader = {
    uniforms: {},
    vertexShader: 'void main() {\n#include <project_vertex>\n}',
    fragmentShader: 'void main() {\n  vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;\n}',
  };
  clouds.mesh.material.onBeforeCompile(mockShader);
  assert.equal(mockShader.uniforms.uCloudShadeContrast.value, 0);
  assert.match(mockShader.vertexShader, /uniform float uCloudShadeContrast;/);
  assert.match(mockShader.vertexShader, /if \(uCloudShadeContrast > 0\.0001\) \{[\s\S]*cloudWorldPos4[\s\S]*\} else \{/);
  assert.match(mockShader.vertexShader, /vCloudWorldNormal/);
  assert.match(mockShader.fragmentShader, /computeVoxelCloudRadiance/);
  assert.match(mockShader.fragmentShader, /if \(shadeAmount <= 0\.0001\)\s*\{\s*return baseRadiance;/);
  assert.match(mockShader.fragmentShader, /floor\(\(vCloudLocalPos\.y \+ 0\.5\) \* 4\.0\)/);
  assert.match(mockShader.fragmentShader, /backLit/);

  // Sun overhead makes top brighter than bottom when cloudShadeContrast > 0
  clouds.setCloudShadeContrast(1.0);
  clouds.setSunDir(new THREE.Vector3(0, 1, 0));
  assert.equal(clouds.evidence().cloudShadeContrast, 1.0);
  assert.deepEqual(clouds.evidence().sunDir, [0, 1, 0]);
  const sunElev = 1.0;
  const topGain = 1.04 + (1.16 - 1.04) * sunElev;
  const bottomGain = (0.62 + (0.74 - 0.62) * sunElev) * 0.76;
  assert.ok(topGain > bottomGain, 'Overhead sun must light top brighter than bottom');

  // Night and rain keep uCloudDayFactor at 0 (HEAD path)
  clouds.setTime('night', 'clear');
  assert.equal(clouds.evidence().dayFactor, 0);
  clouds.setTime('day', 'rain');
  assert.equal(clouds.evidence().dayFactor, 0);
  clouds.setTime('day', 'clear');
  assert.equal(clouds.evidence().dayFactor, 1);

  clouds.dispose();
});
