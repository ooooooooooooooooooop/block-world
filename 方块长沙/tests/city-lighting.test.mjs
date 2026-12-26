import {createCityMaterialLibrary} from '../src/city-materials.mjs';
import {createCityWater} from '../src/city-water.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CITY_LIGHTING,
  applyCityShadowPolicy,
  resolveCityLighting,
  setCelestialDirection,
  createShadowBasis,
  snapShadowTarget,
  sampleCitySkyGLSL,
  bakeCitySkyCubeUV,
  createCityLighting,
} from '../src/city-lighting.mjs';
import { createCityClouds } from '../src/city-clouds.mjs';
import { contactOpacity } from '../src/contact-shadows.mjs';
import { shadowRefreshDue } from '../src/world.mjs';

test('白天雨幕为冷灰蓝，晴雨各保留接触阴影', () => {
  const rain = resolveCityLighting('day', 'rain');
  const fog = new THREE.Color(rain.horizon);
  const clearFog = new THREE.Color(CITY_LIGHTING.day.horizon);
  assert.ok(fog.b > fog.g && fog.g > fog.r);
  assert.ok(fog.g < clearFog.g * .5);
  const clearContact = contactOpacity('day', 'clear', CITY_LIGHTING.day.key);
  const rainContact = contactOpacity('day', 'rain', rain.key);
  assert.ok(clearContact >= .45);
  assert.ok(rainContact >= .25 && rainContact < clearContact);
});

test('雨夜天顶、雾色和云层保持暗蓝，地面填光低于黄昏', () => {
  const night = CITY_LIGHTING.night;
  const rain = resolveCityLighting('night', 'rain');
  const rainDay = resolveCityLighting('day', 'rain');
  const luma = hex => {
    const { r, g, b } = new THREE.Color(hex);
    return .2126*r + .7152*g + .0722*b;
  };
  for (const [color, ceiling] of [[rain.top, 0x192b44], [rain.horizon, night.horizon], [rain.cloud.color, night.cloud.color]]) {
    const { r, g, b } = new THREE.Color(color);
    assert.ok(b > g && g > r);
    assert.ok(luma(color) < luma(ceiling));
  }
  assert.ok(luma(rain.horizon) < luma(rainDay.horizon) * .12);
  assert.ok(night.hemi <= CITY_LIGHTING.sunset.hemi * .5);
  assert.ok(night.fill <= CITY_LIGHTING.sunset.fill * .5);
});

test('三时段太阳/月亮方向为单位向量且符合方位/高度约定', () => {
  const expected = {
    day: [145, 55],
    sunset: [255, 18],
    night: [55, 42],
  };
  for (const [mode, [az, el]] of Object.entries(expected)) {
    assert.equal(CITY_LIGHTING[mode].azimuthDeg, az);
    assert.equal(CITY_LIGHTING[mode].elevationDeg, el);
    const dir = setCelestialDirection(az, el);
    assert.ok(Math.abs(dir.length() - 1) < 1e-12);
    const azRad = (az * Math.PI) / 180;
    const elRad = (el * Math.PI) / 180;
    assert.ok(Math.abs(dir.x - Math.sin(azRad) * Math.cos(elRad)) < 1e-12);
    assert.ok(Math.abs(dir.y - Math.sin(elRad)) < 1e-12);
    assert.ok(Math.abs(dir.z - (-Math.cos(azRad) * Math.cos(elRad))) < 1e-12);

    const basis = createShadowBasis(dir);
    assert.ok(Math.abs(basis.right.length() - 1) < 1e-12);
    assert.ok(Math.abs(basis.up.length() - 1) < 1e-12);
    assert.ok(Math.abs(basis.direction.dot(basis.right)) < 1e-12);
    assert.ok(Math.abs(basis.direction.dot(basis.up)) < 1e-12);
    assert.ok(Math.abs(basis.right.dot(basis.up)) < 1e-12);
  }
});

test('三套阴影基底在中/高档贴图下 texel 格点误差 <1e-7 且 2048m rebase 后真实投影坐标不变', () => {
  const sunDistance = Math.hypot(100, 180, 70);
  for (const mapSize of [1024, 2048]) {
    const light = new THREE.DirectionalLight();
    light.shadow.camera.left = light.shadow.camera.bottom = -75;
    light.shadow.camera.right = light.shadow.camera.top = 75;
    light.shadow.camera.far = 1000;
    light.shadow.mapSize.set(mapSize, mapSize);
    const step = 150 / mapSize;

    for (const mode of ['day', 'sunset', 'night']) {
      const p = CITY_LIGHTING[mode];
      const basis = createShadowBasis(setCelestialDirection(p.azimuthDeg, p.elevationDeg));
      const out = new THREE.Vector3();
      for (const baseX of [-4096, 0, 2048]) {
        const worldPos = new THREE.Vector3(baseX + 13.37, 36.2, -124.85);
        snapShadowTarget(worldPos, light.shadow, out, basis);
        for (const axis of [basis.right, basis.up]) {
          const cell = out.dot(axis) / step;
          assert.ok(Math.abs(cell - Math.round(cell)) < 1e-7, `${mode}/${mapSize} cell error`);
          assert.ok(Math.abs(out.dot(axis) - worldPos.dot(axis)) <= step / 2 + 1e-8);
        }
      }

      // Verify real DirectionalLightShadow.updateMatrices projection before & after 2048m rebase
      const sampleWorld = new THREE.Vector3(-4200.5, 32.0, 210.25);
      const playerPos = new THREE.Vector3(-4190.1, 35.4, 205.8);
      const snapped = snapShadowTarget(playerPos, light.shadow, new THREE.Vector3(), basis);

      const projectAtOrigin = (ox, oz) => {
        light.target.position.set(snapped.x - ox, snapped.y, snapped.z - oz);
        light.position.copy(light.target.position).addScaledVector(basis.direction, sunDistance);
        light.updateMatrixWorld(true);
        light.target.updateMatrixWorld(true);
        light.shadow.updateMatrices(light);
        return new THREE.Vector3(sampleWorld.x - ox, sampleWorld.y, sampleWorld.z - oz)
          .applyMatrix4(light.shadow.matrix);
      };

      const ndc0 = projectAtOrigin(0, 0);
      const ndcRebased = projectAtOrigin(-2048, 2048);
      assert.ok(Math.abs(ndc0.x - ndcRebased.x) < 1e-6, `${mode}/${mapSize} shadow X drifted after rebase`);
      assert.ok(Math.abs(ndc0.y - ndcRebased.y) < 1e-6, `${mode}/${mapSize} shadow Y drifted after rebase`);
      assert.ok(Math.abs(ndc0.z - ndcRebased.z) < 1e-6, `${mode}/${mapSize} shadow Z drifted after rebase`);
    }
  }
});

test('shadowRefreshDue 覆盖 79/80ms 节流、dirty、force 与高档 0ms', () => {
  const target = new THREE.Vector3(10, 0, 20);
  const last = target.clone();
  assert.equal(shadowRefreshDue(false, false, 80, 79, target, last, true), false);
  assert.equal(shadowRefreshDue(false, false, 80, 80, target, last, true), true);
  assert.equal(shadowRefreshDue(false, false, 80, 120, target, last, false), false);
  assert.equal(shadowRefreshDue(false, true, 80, 0, target, last, false), true);
  assert.equal(shadowRefreshDue(true, false, 80, 0, target, last, false), true);
  assert.equal(shadowRefreshDue(false, false, 0, 0, target, last, false), true);
});

test('共用天空着色、浮云色板同步与 createCityLighting 幂等单次释放', (t) => {
  assert.match(sampleCitySkyGLSL, /vec3 sampleCitySky\(/);
  assert.match(sampleCitySkyGLSL, /smoothstep\(0\.0, 0\.025, abs\(h\)\)/);
  assert.match(sampleCitySkyGLSL, /smoothstep\(0\.0, 0\.035, h\)/);

  // Clouds read from the sunset palette.
  const cloudScene = new THREE.Scene();
  const clouds = createCityClouds(cloudScene, { cloudCount: 4 });
  clouds.setTime('sunset');
  assert.equal(CITY_LIGHTING.sunset.cloud.emissiveIntensity, 0.28);
  assert.equal(clouds.mesh.material.emissiveIntensity, CITY_LIGHTING.sunset.cloud.emissiveIntensity);
  assert.equal(clouds.mesh.material.color.getHex(), CITY_LIGHTING.sunset.cloud.color);
  clouds.dispose();

  // Guard: CPU CubeUV baking must never invoke THREE.PMREMGenerator.prototype.fromScene
  let pmremFromSceneCalls = 0;
  t.mock.method(THREE.PMREMGenerator.prototype, 'fromScene', () => {
    pmremFromSceneCalls += 1;
    throw new Error('PMREMGenerator.fromScene must not be called when using CPU CubeUV baking');
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0x000000, 600, 2100);
  const sun = new THREE.DirectionalLight();
  const boundEnvs = [];
  const lighting = createCityLighting(scene, sun, {
    renderer: {},
    materials: { setEnvironment: (tex) => boundEnvs.push(tex), setEnvironmentBlend() {} },
  });

  const skyMesh = scene.getObjectByName('city-sky');
  assert.ok(skyMesh, 'visible sky mesh must exist');
  assert.match(skyMesh.material.fragmentShader, /cityStarHash/);

  // GLSL ES 3.00 safety: no reversed smoothstep(edge0 >= edge1) and no fwidth/dFdx/dFdy inside star branches
  const skyFrag = skyMesh.material.fragmentShader;
  for (const m of skyFrag.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g)) {
    assert.ok(Number(m[1]) < Number(m[2]), `smoothstep 参数必须升序: ${m[0]}`);
  }
  const nightBranchIdx = skyFrag.indexOf('if (uNight > 0.001');
  const fwidthIdx = skyFrag.indexOf('fwidth(');
  assert.ok(nightBranchIdx > 0 && fwidthIdx > 0 && fwidthIdx < nightBranchIdx, 'fwidth 必须在星点分支外统一求导');
  assert.doesNotMatch(skyFrag.slice(nightBranchIdx), /\b(?:fwidth|dFdx|dFdy)\s*\(/, '星点分支内严禁调用导数函数');

  lighting.setTime('sunset', 'rain');
  lighting.setTime('night', 'mist');
  assert.equal(pmremFromSceneCalls, 0, 'CPU CubeUV 预烘焙严禁调用 PMREMGenerator.fromScene');
  assert.deepEqual(lighting.evidence().environment.cachedModes, ['day', 'sunset', 'night']);
  assert.equal(boundEnvs.length, 3);
  for (const tex of boundEnvs) {
    assert.equal(tex.isDataTexture, true);
    assert.equal(tex.mapping, THREE.CubeUVReflectionMapping);
    assert.equal(tex.image.width, 336);
    assert.equal(tex.image.height, 256);
    assert.equal(tex.type, THREE.HalfFloatType);
    assert.equal(tex.colorSpace, THREE.LinearSRGBColorSpace);
  }
  const version = skyMesh.material.version;
  for (const weather of ['rain', 'mist', 'clear']) {
    lighting.setTime('night', weather);
    assert.equal(sun.intensity, resolveCityLighting('night', weather).key);
    assert.equal(boundEnvs.length, 3);
  }
  assert.equal(skyMesh.material.version, version);

  const clearDay = CITY_LIGHTING.day.key;
  for (const setLighting of [
    weather => lighting.setTime('day', weather),
    weather => lighting.setTimeOfDay(12, weather),
  ]) {
    setLighting('clear');
    applyCityShadowPolicy(sun, true, 'clear');
    const clearIntensity=sun.intensity;
    assert.equal(clearIntensity, clearDay);
    assert.equal(sun.castShadow, true);
    setLighting('rain');
    applyCityShadowPolicy(sun, true, 'rain');
    assert.ok(sun.intensity < clearIntensity / 4);
    assert.equal(sun.castShadow, false);
    assert.ok(skyMesh.material.uniforms.uKeyColor.value.r < .05);
    setLighting('clear');
    applyCityShadowPolicy(sun, true, 'clear');
    assert.equal(sun.intensity, clearIntensity);
    assert.equal(sun.castShadow, true);
    assert.equal(applyCityShadowPolicy(sun, false, 'clear'), false);
  }
  lighting.setTime('night');
  const night = CITY_LIGHTING.night;
  const hemi = scene.children.find(object=>object.isHemisphereLight);
  assert.equal(hemi.intensity,night.hemi);
  assert.equal(hemi.groundColor.getHex(),night.groundLight);
  assert.equal(scene.children.find(object=>object.isAmbientLight).intensity,night.fill);
  const boundBeforeInvalidModes=boundEnvs.length;

  // Prototype-chain keys must be ignored without throwing or mutating state
  assert.doesNotThrow(() => lighting.setTime('toString'));
  assert.doesNotThrow(() => lighting.setTime('constructor'));
  assert.equal(lighting.evidence().mode, 'night');
  assert.equal(lighting.evidence().environment.cachedModes.length, 3);
  assert.equal(boundEnvs.length, boundBeforeInvalidModes);

  const cloudGuardScene = new THREE.Scene();
  const guardClouds = createCityClouds(cloudGuardScene, { cloudCount: 2 });
  guardClouds.setTime('night');
  assert.doesNotThrow(() => guardClouds.setTime('toString'));
  assert.doesNotThrow(() => guardClouds.setTime('constructor'));
  assert.equal(guardClouds.evidence().mode, 'night');
  guardClouds.dispose();

  let geomDisposed = 0;
  let skyMatDisposed = 0;
  const uniqueEnvs = [...new Set(boundEnvs)];
  assert.equal(uniqueEnvs.length, 3);
  const envDisposed = uniqueEnvs.map(() => 0);
  skyMesh.geometry.addEventListener('dispose', () => { geomDisposed += 1; });
  skyMesh.material.addEventListener('dispose', () => { skyMatDisposed += 1; });
  uniqueEnvs.forEach((tex, idx) => {
    tex.addEventListener('dispose', () => { envDisposed[idx] += 1; });
  });

  lighting.dispose();
  lighting.dispose();

  assert.equal(geomDisposed, 1);
  assert.equal(skyMatDisposed, 1);
  assert.deepEqual(envDisposed, [1, 1, 1]);
  assert.equal(pmremFromSceneCalls, 0);
});

test('CPU CubeUV 单模式烘焙耗时 < 20ms 且返回原生 CubeUVReflectionMapping DataTexture', (t) => {
  let pmremFromSceneCalls = 0;
  t.mock.method(THREE.PMREMGenerator.prototype, 'fromScene', () => {
    pmremFromSceneCalls += 1;
    throw new Error('PMREMGenerator.fromScene must not be called');
  });
  // Warm up JIT once, then measure each mode
  bakeCitySkyCubeUV('day').dispose();
  for (const mode of ['day', 'sunset', 'night']) {
    const start = performance.now();
    const tex = bakeCitySkyCubeUV(mode);
    const elapsedMs = performance.now() - start;
    assert.equal(tex.isDataTexture, true);
    assert.equal(tex.mapping, THREE.CubeUVReflectionMapping);
    assert.equal(tex.image.width, 336);
    assert.equal(tex.image.height, 256);
    assert.equal(tex.type, THREE.HalfFloatType);
    assert.equal(tex.colorSpace, THREE.LinearSRGBColorSpace);
    assert.equal(tex.minFilter, THREE.LinearFilter);
    assert.equal(tex.magFilter, THREE.LinearFilter);
    assert.equal(tex.generateMipmaps, false);
    assert.equal(tex.flipY, false);
    assert.ok(elapsedMs < 20, `CPU CubeUV ${mode} 烘焙耗时 ${elapsedMs.toFixed(2)}ms 超过 20ms 上限`);
    tex.dispose();
  }
  assert.equal(pmremFromSceneCalls, 0);
});

test('continuous playback holds PMREM generation, material versions and program keys constant',t=>{
  let pmremFromSceneCalls=0;
  t.mock.method(THREE.PMREMGenerator.prototype,'fromScene',()=>{
    pmremFromSceneCalls++;
    throw new Error('PMREMGenerator.fromScene must not be called');
  });
  const scene=new THREE.Scene(),sun=new THREE.DirectionalLight(),materials=createCityMaterialLibrary();
  scene.background=new THREE.Color();
  scene.fog=new THREE.Fog(0,10,100);
  const lighting=createCityLighting(scene,sun,{renderer:{},materials});
  assert.equal(lighting.evidence().environment.cachedModes.length,1);
  const managed=materials.create(0xffffff,{roughness:.5});
  let compileCount=0;
  managed.onBeforeCompile=shader=>{compileCount++;shader.uniforms.authored={value:1};};
  managed.customProgramCacheKey=()=> 'authored';
  const water=createCityWater({material:new THREE.MeshLambertMaterial()});
  water.setLightingSample(lighting.setTimeOfDay(8));
  assert.equal(lighting.evidence().environment.cachedModes.length,2);
  const contracts=[managed,water.material].map(m=>[m.version,m.customProgramCacheKey()]);
  const shader={uniforms:{},fragmentShader:'#include <envmap_physical_pars_fragment>'};
  managed.onBeforeCompile(shader);
  assert.equal(shader.uniforms.authored.value,1);
  assert.ok(shader.fragmentShader.includes('mix(textureCubeUV(cityEnvironmentA'));
  assert.ok(shader.fragmentShader.includes('worldNormal'));
  assert.ok(shader.fragmentShader.includes('reflectVec'));
  const initialMap=managed.envMap;
  const initiallyBound=shader.uniforms.cityEnvironmentA.value;
  for(let minute=0;minute<=1441;minute++){
    water.setLightingSample(lighting.setTimeOfDay((minute+720)/60,minute%2?'rain':'mist'));
    assert.deepEqual([managed,water.material].map(m=>[m.version,m.customProgramCacheKey()]),contracts);
    assert.equal(managed.envMap,initialMap);
  }
  assert.equal(lighting.evidence().environment.cachedModes.length,3);
  assert.equal(pmremFromSceneCalls,0);
  assert.equal(compileCount,1);
  lighting.setTimeOfDay(21);
  assert.notEqual(shader.uniforms.cityEnvironmentA.value,initiallyBound);
  const late=materials.create(0xffffff,{roughness:.5});
  assert.equal(late.envMap,initialMap);
  assert.match(late.customProgramCacheKey(),/city-dual-pmrem/);
  lighting.setTimeOfDay(18.75);
  lighting.update(new THREE.PerspectiveCamera(), {x:0,groundY:0,z:0});
  const shadowDir=sun.position.clone().sub(sun.target.position).normalize();
  assert.ok(shadowDir.y>=Math.sin(12*Math.PI/180)-1e-6,'low-elevation handoff shadow direction must stay elevated');
  lighting.setTime('day');
  assert.equal(managed.customProgramCacheKey(),'authored');
  water.dispose();lighting.dispose();materials.dispose();
});

test('deferEnvironment=true 构造时不触发同步 PMREM 烘焙且缓存为空', (t) => {
  let pmremFromSceneCalls = 0;
  t.mock.method(THREE.PMREMGenerator.prototype, 'fromScene', () => {
    pmremFromSceneCalls += 1;
    throw new Error('PMREMGenerator.fromScene must not be called');
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0x000000, 600, 2100);
  const sun = new THREE.DirectionalLight();
  const materials = createCityMaterialLibrary();
  const lighting = createCityLighting(scene, sun, {
    renderer: {},
    materials,
    initialHour: 19.05,
    deferEnvironment: true,
  });

  assert.equal(pmremFromSceneCalls, 0, 'deferEnvironment=true 构造期间严禁调用 fromScene');
  assert.deepEqual(lighting.evidence().environment.cachedModes, []);
  assert.equal(lighting.evidence().environment.deferred, true);
  assert.equal(lighting.evidence().environment.warmed, false);
  lighting.dispose();
  materials.dispose();
});

test('deferEnvironment 期间连续 setTime / setTimeOfDay 不触发同步烘焙且仅保留最新请求时段', (t) => {
  let pmremFromSceneCalls = 0;
  t.mock.method(THREE.PMREMGenerator.prototype, 'fromScene', () => {
    pmremFromSceneCalls += 1;
    throw new Error('PMREMGenerator.fromScene must not be called');
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const sun = new THREE.DirectionalLight();
  let blendCalls = 0;
  let singleCalls = 0;
  const materials = createCityMaterialLibrary();
  const trackedMaterials = {
    ...materials,
    setEnvironment(tex) { singleCalls += 1; return materials.setEnvironment(tex); },
    setEnvironmentBlend(a, b, w) { blendCalls += 1; return materials.setEnvironmentBlend(a, b, w); },
  };
  const lighting = createCityLighting(scene, sun, {
    renderer: {},
    materials: trackedMaterials,
    initialHour: 19.05,
    deferEnvironment: true,
  });

  lighting.setTime('day');
  lighting.setTimeOfDay(21.5);
  assert.deepEqual(lighting.evidence().environment.cachedModes, [], '延迟期间 setTime 与 setTimeOfDay（含 world-clock 路径）均不得同步烘焙');
  assert.equal(blendCalls, 0);
  assert.equal(singleCalls, 0);

  // 21.5 属于纯夜段（night-night），一次 warmEnvironmentStep 即可完成且只烘焙 night
  const done = lighting.warmEnvironmentStep();
  assert.equal(done, true);
  assert.deepEqual(lighting.evidence().environment.cachedModes, ['night']);
  assert.equal(pmremFromSceneCalls, 0);
  assert.equal(blendCalls, 1);
  assert.equal(singleCalls, 0);
  assert.equal(lighting.evidence().environment.warmed, true);

  lighting.dispose();
  materials.dispose();
});

test('warmEnvironmentStep 每次最多烘焙 1 个时段并在全部完成后绑定最新时段贴图', (t) => {
  let pmremFromSceneCalls = 0;
  t.mock.method(THREE.PMREMGenerator.prototype, 'fromScene', () => {
    pmremFromSceneCalls += 1;
    throw new Error('PMREMGenerator.fromScene must not be called');
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const sun = new THREE.DirectionalLight();
  let blendCalls = 0;
  const materials = createCityMaterialLibrary();
  const trackedMaterials = {
    ...materials,
    setEnvironment(tex) { return materials.setEnvironment(tex); },
    setEnvironmentBlend(a, b, w) { blendCalls += 1; return materials.setEnvironmentBlend(a, b, w); },
  };
  // 18.75 处于 sunset -> night 混合区间，需烘焙 2 张
  const lighting = createCityLighting(scene, sun, {
    renderer: {},
    materials: trackedMaterials,
    initialHour: 18.75,
    deferEnvironment: true,
  });

  const step1 = lighting.warmEnvironmentStep();
  assert.equal(step1, false, '双贴图混合区间第一步后应返回 false');
  assert.equal(lighting.evidence().environment.cachedModes.length, 1, '第一步最多烘焙 1 张 CubeUV');
  assert.equal(blendCalls, 0, '未全部就绪前不绑定 blend');

  const step2 = lighting.warmEnvironmentStep();
  assert.equal(step2, true, '第二步完成后应返回 true');
  assert.equal(lighting.evidence().environment.cachedModes.length, 2, '第二步再烘焙第 2 张 CubeUV');
  assert.equal(blendCalls, 1, '全部完成后绑定一次 setEnvironmentBlend');

  // 幂等再调用不再烘焙
  assert.equal(lighting.warmEnvironmentStep(), true);
  assert.equal(lighting.evidence().environment.cachedModes.length, 2);
  assert.equal(pmremFromSceneCalls, 0);

  lighting.dispose();
  materials.dispose();
});

test('deferEnvironment 调度后调用 dispose() 会取消待执行定时器并不再触发烘焙', async (t) => {
  let pmremFromSceneCalls = 0;
  t.mock.method(THREE.PMREMGenerator.prototype, 'fromScene', () => {
    pmremFromSceneCalls += 1;
    throw new Error('PMREMGenerator.fromScene must not be called');
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const sun = new THREE.DirectionalLight();
  const materials = createCityMaterialLibrary();
  const lighting = createCityLighting(scene, sun, {
    renderer: {},
    materials,
    initialHour: 19.05,
    deferEnvironment: true,
  });

  lighting.scheduleEnvironmentWarmup(5);
  lighting.dispose();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(lighting.evidence().environment.cachedModes, [], 'dispose 后待执行的后台烘焙定时器必须被取消');
  assert.equal(lighting.warmEnvironmentStep(), true);
  assert.deepEqual(lighting.evidence().environment.cachedModes, []);
  assert.equal(pmremFromSceneCalls, 0);
  materials.dispose();
});

test('city-materials prepareContinuous 先于 setEnvironmentBlend 调用时 cityEnvironmentReady=0，绑定后切为 1 且零 needsUpdate 翻转', () => {
  const lib = createCityMaterialLibrary();
  lib.prepareContinuous();
  const mat = lib.create(0x8899aa, { roughness: 0.4, metalness: 0.2 });
  const versionBefore = mat.version;
  const shader = { uniforms: {}, fragmentShader: '#include <envmap_physical_pars_fragment>' };
  mat.onBeforeCompile(shader);

  assert.equal(shader.uniforms.cityEnvironmentReady.value, 0, '无有效贴图前 cityEnvironmentReady 必须为 0 避免采样 null');
  assert.match(shader.fragmentShader, /cityEnvironmentReady\s*>\s*0\.5/);

  const envA = new THREE.Texture();
  envA.mapping = THREE.CubeUVReflectionMapping;
  const envB = new THREE.Texture();
  envB.mapping = THREE.CubeUVReflectionMapping;

  lib.setEnvironmentBlend(envA, envB, 0.35);
  assert.equal(shader.uniforms.cityEnvironmentReady.value, 1, '绑定有效贴图后 cityEnvironmentReady 应切为 1');
  assert.equal(mat.version, versionBefore, '切为 1 时不得触发 material.needsUpdate 翻转');

  lib.dispose();
  assert.equal(shader.uniforms.cityEnvironmentReady.value, 0, 'dispose 后重置 cityEnvironmentReady 为 0');
  envA.dispose();
  envB.dispose();
});

test('WP-V0814-03: rain-night converges hemi/fill (including district boost) and tints scene.fog.color with purple-grey cloud glow without touching clear night', () => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0x000000, 600, 2100);
  const sun = new THREE.DirectionalLight();
  const renderer = { toneMappingExposure: 1 };
  const materials = createCityMaterialLibrary();
  const artProfile = {
    profileId: 'next-gen4-preview',
    qualityTier: 'high',
    daylight: { lighting: { skyLight: 0xaad0f5, groundLight: 0x7c7466, hemi: 0.56, fill: 0.08, key: 3.1, exposure: 1.05 } },
    rainNight: { lighting: { skyLight: 0x3c588c, groundLight: 0x324568, hemi: 0.64, streetScatterFloor: 0.14, key: 0.15, rainKeyMultiplier: 0.4, exposure: 1.06 } },
  };
  const lighting = createCityLighting(scene, sun, {
    renderer,
    materials,
    artProfile,
    initialHour: 22,
    initialWeather: 'clear',
    deferEnvironment: true,
  });

  const clearNight = lighting.evidence().resolvedLights;
  assert.ok(scene.fog.color.equals(scene.background), 'clear night scene.fog.color matches scene.background');
  assert.ok(Math.abs(clearNight.hemiIntensity - 0.64 * 1.16) < 1e-6, `clear night hemi=${clearNight.hemiIntensity} must remain untouched`);

  lighting.setTimeOfDay(22, 'rain');
  const rainNight = lighting.evidence().resolvedLights;
  assert.ok(rainNight.hemiIntensity < 0.82 && rainNight.hemiIntensity > 0.65, `rain night hemi=${rainNight.hemiIntensity} should converge below legacy ~1.01 washout while staying readable`);
  assert.ok(rainNight.fillIntensity <= 0.21, `rain night fill=${rainNight.fillIntensity} must stay <= 0.21`);

  // District atmosphere fillBoost must remain capped at 0.21 on rain night
  lighting.setDistrictAtmosphere('pozi-street');
  const rainPozi = lighting.evidence().resolvedLights;
  assert.ok(rainPozi.fillIntensity <= 0.21, `rain night pozi-street fill=${rainPozi.fillIntensity} must stay <= 0.21`);

  // scene.fog.color picks up RAIN_NIGHT_CLOUD_GLOW (purple-blue lift over scene.background)
  assert.ok(scene.fog.color.b > scene.background.b + 0.02, 'rain night fog.color should include purple-grey cloud glow blue component');
  assert.ok(scene.fog.color.r > scene.background.r + 0.015, 'rain night fog.color should include purple-grey cloud glow red component');

  // Daytime rain has uCityRainNight == 0, so fog.color stays equal to background
  lighting.setTimeOfDay(12, 'rain');
  assert.ok(scene.fog.color.equals(scene.background), 'daytime rain scene.fog.color should match scene.background');

  // CITY_LIGHTING.night constants and zero PointLights remain untouched
  assert.equal(CITY_LIGHTING.night.hemi, 0.26);
  assert.equal(CITY_LIGHTING.night.fill, 0.012);
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);

  // v0.8.5 WP-A: clear daytime/dusk sky clarity lift applies on next-gen4-preview without affecting rain or night locks
  lighting.setTimeOfDay(12, 'clear');
  const clearNoonTop = lighting.atmosphereUniforms.top.value.clone();
  const baseDayTop = new THREE.Color(CITY_LIGHTING.day.top);
  assert.ok(clearNoonTop.b >= baseDayTop.b - 0.02 && clearNoonTop.r <= baseDayTop.r, 'clear noon sky zenith stays crisp blue');
  lighting.setTimeOfDay(17.5, 'clear');
  assert.ok(lighting.atmosphereUniforms.uSunsetBand.value > CITY_LIGHTING.sunset.sunsetBand, 'clear sunset band gets restrained cinematic boost');
  lighting.setTimeOfDay(22, 'clear');
  const recheckedClearNight = lighting.evidence().resolvedLights;
  assert.ok(Math.abs(recheckedClearNight.hemiIntensity - 0.64 * 1.16) < 1e-6, 'clear night hemi lock remains exact');
  assert.ok(renderer.toneMappingExposure <= 1.07, 'night exposure lock <= 1.07');

  lighting.dispose();
  materials.dispose();
});
