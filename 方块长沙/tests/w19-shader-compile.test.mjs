import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import { createCityLighting } from '../src/city-lighting.mjs';

function makeEnvTexture() {
  const tex = new THREE.Texture();
  tex.mapping = THREE.CubeUVReflectionMapping;
  return tex;
}

function makeFakeRenderer() {
  const rt = { texture: makeEnvTexture(), dispose() {} };
  return {
    toneMappingExposure: 1,
    getRenderTarget: () => null,
    setRenderTarget() {},
    compile() {},
    clear() {},
    render() {},
    extensions: { has: () => true },
    capabilities: { isWebGL2: true },
    properties: { get: () => ({}) },
    info: { render: {}, memory: {} },
    _fakeRT: rt,
  };
}

test('prepareContinuous is idempotent and avoids needsUpdate flip on setEnvironmentBlend', () => {
  const lib = createCityMaterialLibrary();
  lib.prepareContinuous();
  const m = lib.create(0x718c9c, { roughness: 0.28, metalness: 0.1 });
  assert.ok(m.customProgramCacheKey().includes('-city-dual-pmrem-v1'));

  const initialVersion = m.version;
  // Calling prepareContinuous again must be a no-op.
  lib.prepareContinuous();
  assert.equal(m.version, initialVersion);

  const envA = makeEnvTexture();
  const envB = makeEnvTexture();
  lib.setEnvironmentBlend(envA, envB, 0.5);
  assert.equal(m.version, initialVersion, 'setEnvironmentBlend must not trigger extra needsUpdate after prepareContinuous');

  lib.dispose();
  envA.dispose();
  envB.dispose();
});

test('createCityLighting with initialHour=19.05 lazily bakes only 2 PMREM maps and enters continuous mode directly', () => {
  const originalFromScene = THREE.PMREMGenerator.prototype.fromScene;
  const originalDispose = THREE.PMREMGenerator.prototype.dispose;
  let bakeCount = 0;
  THREE.PMREMGenerator.prototype.fromScene = function () {
    bakeCount += 1;
    const tex = makeEnvTexture();
    return { texture: tex, dispose() { tex.dispose(); } };
  };
  THREE.PMREMGenerator.prototype.dispose = function () {};

  try {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color();
    const sun = new THREE.DirectionalLight();
    const renderer = makeFakeRenderer();
    const lib = createCityMaterialLibrary();
    let setEnvCalls = 0;
    let setBlendCalls = 0;
    const trackedMaterials = {
      ...lib,
      setEnvironment(tex) {
        setEnvCalls += 1;
        return lib.setEnvironment(tex);
      },
      setEnvironmentBlend(a, b, w) {
        setBlendCalls += 1;
        return lib.setEnvironmentBlend(a, b, w);
      },
    };

    const lighting = createCityLighting(scene, sun, {
      renderer,
      materials: trackedMaterials,
      initialHour: 19.05,
      initialWeather: 'clear',
    });

    assert.ok(bakeCount >= 1 && bakeCount <= 2, `expected 1-2 lazy PMREM bakes, got ${bakeCount}`);
    assert.equal(lighting.evidence().environment.cachedModes.length, bakeCount);
    assert.equal(setEnvCalls, 0, 'initialHour must not call single-env setEnvironment');
    assert.equal(setBlendCalls, 1, 'initialHour must enter continuous blend mode directly');

    lighting.dispose();
    lib.dispose();
  } finally {
    THREE.PMREMGenerator.prototype.fromScene = originalFromScene;
    THREE.PMREMGenerator.prototype.dispose = originalDispose;
  }
});
