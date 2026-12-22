import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRoadWetness } from '../src/city-surfaces.mjs';
import { CITY_LIGHTING, createCityLighting, createShadowBasis, setCelestialDirection } from '../src/city-lighting.mjs';
import { computeCascadeShadowBias, createCascadedShadows } from '../src/cascaded-shadows.mjs';
import { createAmbientLife } from '../src/ambient-life.mjs';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import { NEXT_GEN4_PROFILE_ID, resolveArtProfileConfig } from '../src/art-profile.mjs';

function compileMockShader(material) {
  const shader = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <uv_vertex>\n#include <project_vertex>',
    fragmentShader: [
      '#include <common>',
      '#include <map_fragment>',
      '#include <lights_lambert_pars_fragment>',
      '#include <lights_lambert_fragment>',
      '#include <envmap_fragment>',
      '#include <opaque_fragment>',
    ].join('\n'),
  };
  material.onBeforeCompile(shader, {});
  return shader;
}

test('WP5-1: grass ground shader adds world-continuous low-frequency tint and distance-faded micro-detail without breaking dedup', () => {
  const wetness = createRoadWetness();
  const grass = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'grass' } } });
  const earth = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'earth' } } });
  const cover = new THREE.MeshLambertMaterial({ map: { userData: { pixelSurface: 'grass' } } });
  cover.userData.groundCover = true;
  const road = new THREE.MeshLambertMaterial();

  wetness.apply(grass, { texture: 'ground' });
  wetness.apply(earth, { texture: 'ground' });
  wetness.apply(cover, { texture: 'ground' });
  wetness.apply(road, {
    texture: 'asphalt',
    uCitySunDirection: { value: new THREE.Vector3(0, 1, 0) },
    uCityNight: { value: 0 },
  });

  // Dedup contract preserved between ground materials
  assert.equal(grass.customProgramCacheKey(), earth.customProgramCacheKey());
  assert.notEqual(cover.customProgramCacheKey(), grass.customProgramCacheKey());

  const sGrass = compileMockShader(grass);
  const sEarth = compileMockShader(earth);
  const sCover = compileMockShader(cover);
  const sRoad = compileMockShader(road);

  assert.equal(sGrass.fragmentShader, sEarth.fragmentShader);
  assert.equal(sGrass.uniforms.uGroundGrass.value, 1);
  assert.equal(sEarth.uniforms.uGroundGrass.value, 0);
  assert.equal(sCover.uniforms.uGroundGrass.value, 1);

  // World-space origin compensation ensures chunk-boundary continuity
  assert.match(sGrass.vertexShader, /vWetRoadXZ\s*=\s*\(modelMatrix \* wetRoadPosition\)\.xz \+ uRenderOrigin;/);
  // Low-frequency world-space grass variation + dual-gated near detail fade
  assert.match(sGrass.fragmentShader, /float grassBroad = wetRoadNoise\(vWetRoadXZ/);
  assert.match(sGrass.fragmentShader, /float grassDetailFade = \(1\.0 - smoothstep\(0\.035, 0\.22, wetPixel\)\)/);
  assert.match(sGrass.fragmentShader, /smoothstep\(14\.0, 42\.0, length\(vViewPosition\)\)/);
  assert.match(sGrass.fragmentShader, /float grassTuft = wetRoadNoise\(vWetRoadXZ/);
  assert.match(sGrass.fragmentShader, /float grassBlade = wetRoadNoise\(vWetRoadXZ/);
  assert.match(sGrass.fragmentShader, /grassPatchTint \* \(1\.0 \+ grassMicro\), vegetation\)/);

  // Ground-cover material still masks out non-vegetated cover layers (>= 4)
  assert.match(sCover.fragmentShader, /1\.0 - smoothstep\(3\.5, 4\.0, coverLayer\)/);
  // Asphalt road shader does not receive grass micro-detail block
  assert.doesNotMatch(sRoad.fragmentShader, /grassBroad|grassBlade/);

  grass.dispose();
  earth.dispose();
  cover.dispose();
  road.dispose();
});

test('WP5-2: cascade shadow bias scales per cascade level and grazing slope while preventing peter-panning and NaN', () => {
  const nearNoon = computeCascadeShadowBias(80, 2048, Math.sin(55 * Math.PI / 180), true, 0);
  const nearSunset = computeCascadeShadowBias(80, 2048, Math.sin(18 * Math.PI / 180), true, 0);
  const midNoon = computeCascadeShadowBias(240, 2048, Math.sin(55 * Math.PI / 180), false, 1);
  const farNoon = computeCascadeShadowBias(960, 2048, Math.sin(55 * Math.PI / 180), false, 2);

  // Near cascade suppresses canopy/white-wall/statue acne while staying tight enough to keep contact shadows grounded
  assert.ok(nearNoon.normalBias >= 0.125 && nearNoon.normalBias <= 0.16, `nearNoon normalBias=${nearNoon.normalBias}`);
  assert.ok(nearSunset.normalBias > nearNoon.normalBias && nearSunset.normalBias <= 0.25, `nearSunset normalBias=${nearSunset.normalBias}`);
  assert.ok(nearSunset.bias < nearNoon.bias && nearNoon.bias < -0.0003);

  // Per-cascade progression: far > mid > near
  assert.ok(midNoon.normalBias > nearNoon.normalBias && midNoon.normalBias <= 0.78);
  assert.ok(farNoon.normalBias > midNoon.normalBias && farNoon.normalBias <= 1.35);
  assert.ok(farNoon.bias < midNoon.bias && midNoon.bias < nearNoon.bias);

  // Fault/boundary inputs never produce NaN or non-negative bias
  const bad = computeCascadeShadowBias(NaN, -100, Infinity, true, NaN);
  assert.ok(Number.isFinite(bad.normalBias) && bad.normalBias >= 0.125);
  assert.ok(Number.isFinite(bad.bias) && bad.bias < 0);

  // Integration check on createCascadedShadows across all 3 cascades
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  scene.add(sun, sun.target);
  const cascades = createCascadedShadows(scene, sun);
  cascades.setQuality('high');
  cascades.setMode('full');
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 4000);
  camera.position.set(10, 4, -10);
  const basis = createShadowBasis(setCelestialDirection(145, 55));
  cascades.stageNear(camera, basis, 0, 0);
  cascades.syncFar(1);

  assert.ok(sun.shadow.normalBias >= 0.125 && sun.shadow.normalBias <= 0.22);
  assert.ok(cascades.farLights[0].shadow.normalBias > sun.shadow.normalBias);
  assert.ok(cascades.farLights[1].shadow.normalBias > cascades.farLights[0].shadow.normalBias);
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);
  cascades.release();
});

test('WP5-3: daytime hemisphere/fill lift brightens shaded characters without blowing out white highlights or altering rain-night', () => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0x000000, 600, 2100);
  const sun = new THREE.DirectionalLight();
  const renderer = { toneMappingExposure: 1 };
  const materials = createCityMaterialLibrary();
  const artProfile = resolveArtProfileConfig(NEXT_GEN4_PROFILE_ID, 'high');

  const lighting = createCityLighting(scene, sun, {
    renderer,
    materials,
    artProfile,
    initialHour: 12,
    initialWeather: 'clear',
  });

  const noonClear = lighting.evidence().resolvedLights;
  // Modest daytime fill lift above base profile (0.72 hemi, 0.10 fill)
  assert.ok(noonClear.hemiIntensity >= 0.80 && noonClear.hemiIntensity <= 0.88, `noonClear hemi=${noonClear.hemiIntensity}`);
  assert.ok(noonClear.fillIntensity >= 0.12 && noonClear.fillIntensity <= 0.16, `noonClear fill=${noonClear.fillIntensity}`);
  // Highlight protection: exposure stays slightly below profile peak and total sun+ambient stays bounded
  assert.ok(noonClear.exposure < artProfile.daylight.lighting.exposure, `noonClear exposure=${noonClear.exposure}`);
  assert.ok(noonClear.sunIntensity + noonClear.hemiIntensity + noonClear.fillIntensity < 4.05);
  // Ground bounce is brighter than raw brown baseline (0x7c7466)
  const groundColor = new THREE.Color(noonClear.hemiGroundHex);
  const baseBrown = new THREE.Color(CITY_LIGHTING.day.groundLight);
  assert.ok(groundColor.r > baseBrown.r && groundColor.g > baseBrown.g && groundColor.b > baseBrown.b);

  // Daytime rain cuts direct sun sharply while keeping ambient hemisphere readable
  lighting.setTimeOfDay(12, 'rain');
  const noonRain = lighting.evidence().resolvedLights;
  assert.ok(noonRain.sunIntensity < noonClear.sunIntensity * 0.5, `noonRain sun=${noonRain.sunIntensity}`);
  assert.ok(noonRain.hemiIntensity >= 0.70 && noonRain.hemiIntensity <= 1.0, `noonRain hemi=${noonRain.hemiIntensity}`);
  assert.ok(noonRain.fillIntensity >= 0.10 && noonRain.fillIntensity <= 0.20, `noonRain fill=${noonRain.fillIntensity}`);

  // Rain-night remains untouched and within its calibrated highlight/shadow envelope
  lighting.setTimeOfDay(22, 'rain');
  const rainNight = lighting.evidence().resolvedLights;
  assert.ok(rainNight.exposure <= 1.07, `rainNight exposure=${rainNight.exposure}`);
  assert.ok(rainNight.hemiIntensity >= 0.60 && rainNight.hemiIntensity <= 1.05);
  assert.ok(rainNight.fillIntensity >= 0.14 && rainNight.fillIntensity <= 0.28);

  // Zero PointLights added
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);
  lighting.dispose();
  materials.dispose();
});

test('WP5-4: ambient leaves and birds fade out near camera, cap angular size, and preserve mid-range bird flapping', () => {
  const scene = new THREE.Scene();
  const life = createAmbientLife(scene, () => ({ y: 20, green: true, open: true }));
  const mesh = scene.getObjectByName('ambient-life-particles');
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  try {
    // 1. Leaves/motes near camera (< 3.2m) are completely culled; remaining leaves stay within angular size cap
    const cam = { x: 100, y: 22, z: 100 };
    let leafCount = 0;
    let maxLeafAngularRatio = 0;
    for (const seconds of [0, 1.5, 3.0, 4.5]) {
      life.sync({ ...cam, seconds, quality: 'high' });
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(pos, rot, scale);
        const camDist = Math.hypot(pos.x - cam.x, pos.y - cam.y, pos.z - cam.z);
        if (pos.y < 30) {
          leafCount++;
          assert.ok(camDist >= 3.2 - 1e-4, `leaf/mote too close to camera: ${camDist}`);
          const maxDim = Math.max(scale.x, scale.y, scale.z);
          assert.ok(maxDim <= 0.16, `leaf dimension too large (flying brick): ${maxDim}`);
          const ratio = maxDim / camDist;
          maxLeafAngularRatio = Math.max(maxLeafAngularRatio, ratio);
          assert.ok(ratio <= 0.016 + 1e-5, `leaf angular size exceeded cap: ${ratio}`);
        }
      }
    }
    assert.ok(leafCount > 0, 'leaves should still render in mid-near range (3.2m..35m)');

    // 2. High-altitude camera close to birds (< 51m 3D distance) fades out nearby birds
    const highCam = { x: 0, y: 46, z: 0 };
    life.sync({ ...highCam, seconds: 1, quality: 'medium' });
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.decompose(pos, rot, scale);
      if (pos.y > 35) {
        const camDist = Math.hypot(pos.x - highCam.x, pos.y - highCam.y, pos.z - highCam.z);
        assert.ok(camDist >= 51 - 1.5, `bird too close to elevated camera: ${camDist}`);
      }
    }

    // 3. Mid-range birds preserve flapping wing motion across time samples
    const wingYByTime = [];
    for (const seconds of [0, 0.3, 0.6]) {
      life.sync({ x: 0, y: 22, z: 0, seconds, quality: 'low' });
      const birdWingYs = [];
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(pos, rot, scale);
        if (pos.y > 35 && scale.x > 0.3) birdWingYs.push(pos.y);
      }
      assert.ok(birdWingYs.length > 0, `mid-range bird wings must remain visible at t=${seconds}`);
      wingYByTime.push(birdWingYs[0]);
    }
    assert.ok(Math.max(...wingYByTime) - Math.min(...wingYByTime) > 0.01, 'mid-range birds must keep flapping');

    // 4. Invalid/NaN coordinates safely clear instances without throwing
    life.sync({ x: NaN, y: 22, z: 0, seconds: 1 });
    assert.equal(mesh.count, 0);
    assert.equal(mesh.visible, false);
  } finally {
    life.dispose();
  }
});
