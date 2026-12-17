import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityClouds } from '../src/city-clouds.mjs';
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
