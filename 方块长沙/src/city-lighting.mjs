import { SKY_VERTEX_SHADER, VISIBLE_SKY_VERTEX_SHADER, ENV_SKY_FRAGMENT_SHADER, VISIBLE_SKY_FRAGMENT_SHADER, YUELU_SKYLINE } from './sky-dome.mjs';
export { sampleCitySkyGLSL, YUELU_SKYLINE } from './sky-dome.mjs';
import * as THREE from 'three';
import { cityShadowMode, sampleTimeOfDay } from './time-of-day.mjs';
import { ROUTE_B_PROFILE_ID, NEXT_GEN4_PROFILE_ID, NEXT_GEN5_DUSK_PROFILE_ID } from './art-profile.mjs';
import { computeNightSkyAmbient } from './night-city-atmosphere.mjs';
import { resolveSkyPalette } from './sky-sunset-palette.mjs';

const PMREM_RADIANCE = .6;

// One authored light palette for exploring and photographs, in linear working space.
// Values are art direction choices, not measured illumination of Changsha.
const MORNING_LIGHTING = Object.freeze({
    azimuthDeg: 113, elevationDeg: 32,
    top: 0x2c9ddd, horizon: 0x95d4ed, bottom: 0x8fc8d8,
    skyLight: 0xa9cdf5, groundLight: 0x8a7a63,
    hemi: .62, fill: 0, key: 3.4, exposure: 1.12,
    keyColor: 0xfff0d8, haloColor: 0xffecd0, haloStrength: 0.31,
    sunsetBand: 0, discRadiusDeg: 0.45, nightWeight: 0,
    cloud: Object.freeze({ color: 0xf4faff, emissive: 0xcce9ff, emissiveIntensity: 0.21, opacity: 0.85 }),
});

export const CITY_LIGHTING = Object.freeze({
  day: Object.freeze({
    azimuthDeg: 145,
    elevationDeg: 55,
    top: 0x3999df,
    horizon: 0xa8dcf1,
    bottom: 0x9cbfce,
    skyLight: 0xd5edff,
    groundLight: 0xabc8e0,
    hemi: .66,
    fill: 0,
    key: 3.0,
    exposure: 1.04,
    keyColor: 0xfff5e6,
    haloColor: 0xfff5df,
    haloStrength: 0.32,
    sunsetBand: 0.0,
    discRadiusDeg: 0.45,
    nightWeight: 0.0,
    cloud: Object.freeze({ color: 0xf7fbff, emissive: 0xdbeeff, emissiveIntensity: 0.24, opacity: 0.86 }),
  }),
  sunset: Object.freeze({
    azimuthDeg: 255,
    elevationDeg: 18,
    top: 0x4f6fa9,
    horizon: 0xf5bc85,
    bottom: 0x9e959c,
    skyLight: 0xb7cbef,
    groundLight: 0x8f827c,
    hemi: .54,
    fill: .03,
    key: 2.2,
    exposure: 0.98,
    keyColor: 0xffb16f,
    haloColor: 0xff9d4d,
    haloStrength: 0.64,
    sunsetBand: 0.56,
    discRadiusDeg: 0.7,
    nightWeight: 0.0,
    cloud: Object.freeze({ color: 0xffe0c4, emissive: 0xf59d6e, emissiveIntensity: 0.28, opacity: 0.82 }),
  }),
  night: Object.freeze({
    azimuthDeg: 55,
    elevationDeg: 42,
    top: 0x0c142b,
    horizon: 0x304266,
    bottom: 0x293957,
    skyLight: 0x1a2340,
    groundLight: 0x1a2340,
    hemi: .18,
    fill: .012,
    key: .15,
    exposure: 1.10,
    keyColor: 0xbcd1ff,
    haloColor: 0x8eb4ff,
    haloStrength: 0.2,
    sunsetBand: 0.0,
    discRadiusDeg: 0.4,
    nightWeight: 1.0,
    cloud: Object.freeze({ color: 0x4b6288, emissive: 0x364d75, emissiveIntensity: 0.48, opacity: 0.42 }),
  }),
});

const WEATHER_PALETTES = Object.fromEntries(Object.entries({morning:MORNING_LIGHTING,...CITY_LIGHTING}).map(([time, base]) => {
  const blend = (from, to, amount) => new THREE.Color(from).lerp(new THREE.Color(to), amount).getHex();
  const nightRain = time === 'night';
  const rainTint = nightRain ? 0x142541 : 0x667c91;
  return [time, {
    mist: Object.freeze({
      ...base, key: base.key * 0.78, hemi: base.hemi * 1.02, fill: base.fill * 1.05,
      top: blend(base.top, base.horizon, 0.30), haloStrength: base.haloStrength * 0.65,
      cloud: Object.freeze({ ...base.cloud, color: blend(base.cloud.color, base.horizon, 0.25), opacity: base.cloud.opacity * 0.82 }),
    }),
    rain: Object.freeze({
      ...base, key: base.key * 0.22, hemi: base.hemi * (nightRain ? 1.55 : 0.86),
      fill: nightRain ? .02 : base.fill,
      keyColor: blend(base.keyColor, rainTint, 0.50),
      top: blend(base.top, rainTint, 0.62), horizon: blend(base.horizon, rainTint, 0.80),
      haloStrength: base.haloStrength * 0.06,
      cloud: Object.freeze({ ...base.cloud, color: blend(base.cloud.color, rainTint, 0.40), opacity: Math.min(0.98, base.cloud.opacity * 1.12) }),
    }),
  }];
}));

export function resolveCityLighting(time, weather = 'clear') {
  const base = time === 'morning' ? MORNING_LIGHTING : Object.hasOwn(CITY_LIGHTING,time) ? CITY_LIGHTING[time] : undefined;
  if (!base) return undefined;
  return weather === 'mist' || weather === 'rain' ? WEATHER_PALETTES[time][weather] : base;
}

export function applyCityShadowPolicy(sun, qualityShadows, weather, time = 'night') {
  const mode = cityShadowMode(time, weather);
  sun.castShadow = qualityShadows && mode !== 'off';
  sun.shadow.intensity = mode === 'rain' ? .35 : 1;
  return sun.castShadow;
}

const DEG2RAD = Math.PI / 180;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const FALLBACK_UP = new THREE.Vector3(0, 0, -1);
const LEGACY_SUN_OFFSET = new THREE.Vector3(-100, 180, 70);
const SUN_DISTANCE = Math.hypot(100, 180, 70);
export const SHADOW_TARGET_MOVE_METRES = 4;

// World +X is East, +Z is South. Azimuth is clockwise from North (-Z).
export function setCelestialDirection(azimuthDeg, elevationDeg, out = new THREE.Vector3()) {
  const az = azimuthDeg * DEG2RAD;
  const el = elevationDeg * DEG2RAD;
  const cosEl = Math.cos(el);
  return out.set(Math.sin(az) * cosEl, Math.sin(el), -Math.cos(az) * cosEl).normalize();
}

export function createShadowBasis(direction) {
  const dir = direction.clone().normalize();
  const ref = Math.abs(dir.y) > 0.999 ? FALLBACK_UP : WORLD_UP;
  const right = new THREE.Vector3().crossVectors(ref, dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();
  return Object.freeze({ direction: dir, right, up });
}

const legacyBasis = createShadowBasis(LEGACY_SUN_OFFSET);

const MODE_SHADOW_BASES = Object.freeze({
  day: createShadowBasis(setCelestialDirection(CITY_LIGHTING.day.azimuthDeg, CITY_LIGHTING.day.elevationDeg)),
  sunset: createShadowBasis(setCelestialDirection(CITY_LIGHTING.sunset.azimuthDeg, CITY_LIGHTING.sunset.elevationDeg)),
  night: createShadowBasis(setCelestialDirection(CITY_LIGHTING.night.azimuthDeg, CITY_LIGHTING.night.elevationDeg)),
});

export function snapShadowTarget(position, shadow, out = new THREE.Vector3(), basis = legacyBasis) {
  out.copy(position);
  const dx = (shadow.camera.right - shadow.camera.left) / shadow.mapSize.x;
  const dy = (shadow.camera.top - shadow.camera.bottom) / shadow.mapSize.y;
  const x = out.dot(basis.right);
  const y = out.dot(basis.up);
  out.addScaledVector(basis.right, Math.round(x / dx) * dx - x);
  out.addScaledVector(basis.up, Math.round(y / dy) * dy - y);
  return out;
}

export function createCityLighting(scene, sun, { renderer, materials, cascades, artProfile = null, initialHour = null, initialWeather = 'clear', deferEnvironment = false }) {
  const hemi = new THREE.HemisphereLight();
  const fill = new THREE.AmbientLight(0xffffff);
  scene.add(hemi, fill, sun.target);
  const target = new THREE.Vector3();
  const shadowAnchor = new THREE.Vector3(Infinity, 0, 0);
  let shadowBasis;
  let activeArtProfile = artProfile;
  let lastWeather = 'clear';
  let lastContinuous = false;
  let lastKeyScale = 1;
  let lastSkyDirection;
  let lastHour = 12;
  const routeBScratchColorA = new THREE.Color();
  const routeBScratchColorB = new THREE.Color();
  const routeBScratchColorC = new THREE.Color();

  const sharedSkyUniforms = {
    top: { value: new THREE.Color() },
    horizon: { value: new THREE.Color() },
    bottom: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3() },
    uHaloColor: { value: new THREE.Color() },
    uHaloStrength: { value: 0 },
    uSunsetBand: { value: 0 },
  };

  const skyMaterial = new THREE.ShaderMaterial({
    uniforms: {
      ...sharedSkyUniforms,
      uKeyColor: { value: new THREE.Color() },
      uDiscCosInner: { value: Math.cos(0.45 * DEG2RAD * 0.85) },
      uDiscCosOuter: { value: Math.cos(0.45 * DEG2RAD * 1.15) },
      uNight: { value: 0 },
      uSkyRain: { value: 0 },
      uCityRainNight: { value: 0 },
      uRidgeCamera: { value: new THREE.Vector3() },
      uRidgeStrength: { value: 0 },
      uRidgeFar: { value: 6000 },
      uRidgePoints: { value: YUELU_SKYLINE.map(point=>new THREE.Vector3(...point)) },
      uGen5Enabled: { value: 0 },
      uCloudUnderTint: { value: new THREE.Color(0xff9d5c) },
      uStarVisibility: { value: 0 },
      uCityDomeColor: { value: new THREE.Color(0xffa860) },
      uCityDomeIntensity: { value: 0 },
      uCityDomeElevation: { value: 0.12 },
      uMoonDir: { value: setCelestialDirection(55, 42) },
      uMoonGlow: { value: 0 },
    },
    vertexShader: VISIBLE_SKY_VERTEX_SHADER,
    fragmentShader: VISIBLE_SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
    toneMapped: true,
  });

  const environmentUniforms = THREE.UniformsUtils.clone(sharedSkyUniforms);

  // Independent PMREM sky material without sun/moon disc or stars to prevent low-res cube jitter.
  const envSkyMaterial = new THREE.ShaderMaterial({
    uniforms: environmentUniforms,
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: ENV_SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });

  const skyGeometry = new THREE.SphereGeometry(5000, 24, 12);
  const sky = new THREE.Mesh(skyGeometry, skyMaterial);
  sky.raycast = () => {};
  sky.userData.decorativeVisual = true;
  sky.name = 'city-sky';
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  scene.add(sky);

  // Use the authored clear sky colours. Bind this PMREM to physical
  // materials only: r186 Lambert also consumes a global scene.environment,
  // which would duplicate its existing hemisphere/ambient illumination.
  const environmentScene = new THREE.Scene();
  const environmentSky = new THREE.Mesh(skyGeometry, envSkyMaterial);
  environmentSky.scale.setScalar(1 / 5000);
  environmentSky.frustumCulled = false;
  environmentScene.add(environmentSky);

  let generator = null;
  const environments = new Map();
  let environmentBuildMs = 0;
  let mode = 'day';
  let disposed = false;
  let envWarmed = !deferEnvironment;
  let pendingEnvRequest = null;
  let deferredEnvTimer = null;

  let palette = CITY_LIGHTING.day;
  let boundEnvironment, continuousBasis;

  function ensureGenerator() {
    if (!generator) generator = new THREE.PMREMGenerator(renderer);
    return generator;
  }

  function setSkyUniforms(uniforms, p, basis) {
    uniforms.top.value.setHex(p.top);
    uniforms.horizon.value.setHex(p.horizon);
    uniforms.bottom.value.setHex(p.bottom);
    uniforms.uSunDir.value.copy(basis.direction);
    uniforms.uHaloColor.value.setHex(p.haloColor);
    uniforms.uHaloStrength.value = p.haloStrength;
    uniforms.uSunsetBand.value = p.sunsetBand;
  }

  function getEnvironment(mode) {
    if (!environments.has(mode)) {
      setSkyUniforms(environmentUniforms, CITY_LIGHTING[mode], MODE_SHADOW_BASES[mode]);
      for (const name of ['top', 'horizon', 'bottom', 'uHaloColor']) {
        environmentUniforms[name].value.multiplyScalar(PMREM_RADIANCE);
      }
      const start = performance.now();
      environments.set(mode, ensureGenerator().fromScene(environmentScene, 0, 0.1, 10, { size: 64 }));
      environmentBuildMs += performance.now() - start;
    }
    return environments.get(mode).texture;
  }

  function applyPalette(p, basis, continuous = false, keyScale = 1, skyDirection = basis.direction, weather = 'clear') {
    const setColor = (target, value) => continuous ? target.copy(value) : target.setHex(value);
    palette = p;
    lastWeather = weather;
    lastContinuous = continuous;
    lastKeyScale = keyScale;
    lastSkyDirection = skyDirection;
    renderer.toneMappingExposure = p.exposure;
    setColor(hemi.color, p.skyLight);
    setColor(hemi.groundColor, p.groundLight);
    hemi.intensity = p.hemi;
    fill.color.setHex(0xffffff);
    fill.intensity = p.fill;
    setColor(sun.color, p.keyColor);
    sun.intensity = p.key;

    if (continuous) {
      for (const name of ['top', 'horizon', 'bottom']) sharedSkyUniforms[name].value.copy(p[name]);
      sharedSkyUniforms.uSunDir.value.copy(skyDirection);
      sharedSkyUniforms.uHaloColor.value.copy(p.haloColor);
      sharedSkyUniforms.uHaloStrength.value = p.haloStrength;
      sharedSkyUniforms.uSunsetBand.value = p.sunsetBand;
    } else {
      setSkyUniforms(sharedSkyUniforms, p, basis);
    }

    setColor(skyMaterial.uniforms.uKeyColor.value, p.keyColor);
    skyMaterial.uniforms.uKeyColor.value.multiplyScalar(keyScale);
    const discRad = p.discRadiusDeg * DEG2RAD;
    skyMaterial.uniforms.uDiscCosInner.value = Math.cos(discRad * 0.85);
    skyMaterial.uniforms.uDiscCosOuter.value = Math.cos(discRad * 1.15);
    skyMaterial.uniforms.uNight.value = p.nightWeight;
    skyMaterial.uniforms.uSkyRain.value = Number(weather === 'rain');
    skyMaterial.uniforms.uCityRainNight.value = skyMaterial.uniforms.uSkyRain.value * p.nightWeight;
    skyMaterial.uniforms.uGen5Enabled.value = 0;

    if (activeArtProfile && (activeArtProfile.profileId === ROUTE_B_PROFILE_ID || activeArtProfile.profileId === NEXT_GEN4_PROFILE_ID || activeArtProfile.profileId === NEXT_GEN5_DUSK_PROFILE_ID)) {
      const nightW = THREE.MathUtils.clamp(Number(p.nightWeight) || 0, 0, 1);
      const dayW = 1 - nightW;
      const dayCfg = activeArtProfile.daylight?.lighting;
      const nightCfg = activeArtProfile.rainNight?.lighting;
      if (dayW > 0.001 && dayCfg) {
        const rainScale = weather === 'rain' ? 0.88 : weather === 'mist' ? 0.96 : 1.0;
        hemi.color.lerp(routeBScratchColorA.setHex(dayCfg.skyLight), dayW * 0.55);
        hemi.groundColor.lerp(routeBScratchColorB.setHex(dayCfg.groundLight), dayW * 0.65);
        hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, dayCfg.hemi * rainScale, dayW);
        fill.color.lerp(routeBScratchColorC.setHex(0xd6e8ff), dayW * 0.7);
        fill.intensity = THREE.MathUtils.lerp(fill.intensity, dayCfg.fill * rainScale, dayW);
        sun.intensity = THREE.MathUtils.lerp(sun.intensity, weather === 'rain' ? p.key : dayCfg.key * (weather === 'mist' ? 0.82 : 1.0), dayW * 0.65);
        renderer.toneMappingExposure = THREE.MathUtils.lerp(renderer.toneMappingExposure, dayCfg.exposure, dayW);
      }
      if (nightW > 0.001) {
        const tier = activeArtProfile.qualityTier === 'ultra' ? 'high' : (activeArtProfile.qualityTier || 'high');
        const nightAtmos = computeNightSkyAmbient('night', weather || 'clear', tier);
        const skyBounce = nightAtmos?.hemisphere?.skyColorHex ?? nightCfg?.skyLight ?? 0x3c588c;
        const groundBounce = nightAtmos?.hemisphere?.groundColorHex ?? nightCfg?.groundLight ?? 0x324568;
        const targetHemi = Number.isFinite(nightAtmos?.hemisphere?.intensity)
          ? nightAtmos.hemisphere.intensity
          : (nightCfg?.hemi ?? 0.64);
        const shadowFillLinear = Number.isFinite(nightAtmos?.ambientLift?.shadowFillLinear)
          ? nightAtmos.ambientLift.shadowFillLinear
          : 0.05;
        const targetExposure = Number.isFinite(nightAtmos?.toneMappingPreLinear?.exposure)
          ? nightAtmos.toneMappingPreLinear.exposure
          : (nightCfg?.exposure ?? p.exposure);
        const zenithHex = nightAtmos?.skyDome?.zenithHex ?? nightCfg?.top ?? 0x162444;
        const horizonHex = nightAtmos?.skyDome?.horizonHex ?? nightCfg?.horizon ?? 0x3b5582;
        const nadirHex = nightAtmos?.skyDome?.nadirHex ?? nightCfg?.bottom ?? 0x2c4066;

        hemi.color.lerp(routeBScratchColorA.setHex(skyBounce), nightW);
        hemi.groundColor.lerp(routeBScratchColorB.setHex(groundBounce), nightW);
        hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, targetHemi, nightW);
        // Cool-blue urban scatter floor lifts deep building shadows and street silhouettes out of crushed black.
        const scatterFloor = (nightCfg?.streetScatterFloor ?? 0.14) + shadowFillLinear * 2.2;
        fill.color.lerp(routeBScratchColorC.setHex(0x4a6696), nightW);
        fill.intensity = THREE.MathUtils.lerp(fill.intensity, scatterFloor, nightW);
        const nightKey = nightCfg
          ? nightCfg.key * (weather === 'rain' ? nightCfg.rainKeyMultiplier : 1.0)
          : p.key;
        sun.intensity = THREE.MathUtils.lerp(sun.intensity, nightKey, nightW);
        renderer.toneMappingExposure = THREE.MathUtils.lerp(renderer.toneMappingExposure, targetExposure, nightW);
        sharedSkyUniforms.top.value.lerp(routeBScratchColorA.setHex(zenithHex), nightW * 0.85);
        sharedSkyUniforms.horizon.value.lerp(routeBScratchColorB.setHex(horizonHex), nightW * 0.85);
        sharedSkyUniforms.bottom.value.lerp(routeBScratchColorC.setHex(nadirHex), nightW * 0.85);
      }
      if (activeArtProfile.profileId === NEXT_GEN5_DUSK_PROFILE_ID) {
        const gen5Sky = resolveSkyPalette({
          hour: lastHour,
          weather,
          profileId: NEXT_GEN5_DUSK_PROFILE_ID,
        });
        sharedSkyUniforms.top.value.copy(routeBScratchColorA.setHex(gen5Sky.top));
        sharedSkyUniforms.horizon.value.copy(routeBScratchColorB.setHex(gen5Sky.horizon));
        sharedSkyUniforms.bottom.value.copy(routeBScratchColorC.setHex(gen5Sky.bottom));
        sharedSkyUniforms.uHaloColor.value.copy(routeBScratchColorA.setHex(gen5Sky.halo));
        sharedSkyUniforms.uSunsetBand.value = gen5Sky.sunsetBand;
        skyMaterial.uniforms.uGen5Enabled.value = 1;
        skyMaterial.uniforms.uCloudUnderTint.value.setHex(gen5Sky.cloudUnderTint);
        skyMaterial.uniforms.uStarVisibility.value = gen5Sky.starVisibility;
        skyMaterial.uniforms.uCityDomeColor.value.setHex(gen5Sky.cityDome.color);
        skyMaterial.uniforms.uCityDomeIntensity.value = gen5Sky.cityDome.intensity;
        skyMaterial.uniforms.uCityDomeElevation.value = gen5Sky.cityDome.elevation;
        skyMaterial.uniforms.uMoonGlow.value = gen5Sky.moonGlow ?? 0;
        const moonPhase = (lastHour / 24) * Math.PI * 2;
        setCelestialDirection(
          55 + lastHour * 15,
          28 + 14 * Math.cos(moonPhase),
          skyMaterial.uniforms.uMoonDir.value,
        );
      }
    }

    scene.background.copy(sharedSkyUniforms.horizon.value);
    if (scene.fog) scene.fog.color.copy(sharedSkyUniforms.horizon.value);

  }

  function setTime(value, weather = 'clear') {
    const p = resolveCityLighting(value, weather);
    if (disposed || !Object.hasOwn(MODE_SHADOW_BASES,value)) return;
    mode = value;
    lastHour = value === 'morning' ? 8.5 : value === 'sunset' ? 17.5 : value === 'night' ? 21 : 12;
    continuousBasis = undefined;
    applyPalette(p, MODE_SHADOW_BASES[mode], false, weather === 'rain' ? 0.04 : 1, undefined, weather);
    pendingEnvRequest = { kind: 'discrete', mode };
    if (deferEnvironment && !envWarmed) return;
    const environment = getEnvironment(mode);
    if (environment !== boundEnvironment) {
      materials.setEnvironment(environment);
      boundEnvironment = environment;
    }
  }

  function setTimeOfDay(hour, weather = 'clear') {
    if (disposed || !Number.isFinite(hour)) return;
    lastHour = ((hour % 24) + 24) % 24;
    const sample = sampleTimeOfDay(hour, weather, resolveCityLighting);
    const p = sample.palette;
    mode = sample.time;
    const skyDirection = setCelestialDirection(p.azimuthDeg, p.elevationDeg);
    continuousBasis = createShadowBasis(setCelestialDirection(p.azimuthDeg, Math.max(p.elevationDeg, 12)));
    applyPalette(p, continuousBasis, true, sample.keyScale * (weather === 'rain' ? 0.04 : 1), skyDirection, weather);
    const { a, b, weight } = sample.pmrem;
    pendingEnvRequest = { kind: 'continuous', a, b, weight };
    if (deferEnvironment && !envWarmed) return sample;
    const envA = getEnvironment(a);
    const envB = getEnvironment(b);
    materials.setEnvironmentBlend(envA, envB, weight);
    boundEnvironment = undefined;
    return sample;
  }

  function warmEnvironmentStep() {
    if (disposed || envWarmed) return true;
    const req = pendingEnvRequest ?? { kind: 'discrete', mode };
    if (req.kind === 'continuous') {
      if (!environments.has(req.a)) {
        getEnvironment(req.a);
        if (!environments.has(req.b)) return false;
      } else if (!environments.has(req.b)) {
        getEnvironment(req.b);
      }
      const latest = pendingEnvRequest ?? req;
      if (latest.kind === 'continuous' && environments.has(latest.a) && environments.has(latest.b)) {
        materials.setEnvironmentBlend(environments.get(latest.a).texture, environments.get(latest.b).texture, latest.weight);
        boundEnvironment = undefined;
        envWarmed = true;
        return true;
      }
      return false;
    }
    const environment = getEnvironment(req.mode);
    if (environment !== boundEnvironment) {
      materials.setEnvironment(environment);
      boundEnvironment = environment;
    }
    envWarmed = true;
    return true;
  }

  function scheduleEnvironmentWarmup(stepDelayMs = 0) {
    if (disposed || envWarmed || deferredEnvTimer !== null) return;
    const runStep = () => {
      deferredEnvTimer = null;
      if (disposed || envWarmed) return;
      const done = warmEnvironmentStep();
      if (!done && !disposed) {
        deferredEnvTimer = setTimeout(runStep, stepDelayMs);
      }
    };
    deferredEnvTimer = setTimeout(runStep, stepDelayMs);
  }

  function setArtProfile(profileConfig) {
    activeArtProfile = profileConfig || null;
    if (disposed) return;
    const basis = continuousBasis ?? MODE_SHADOW_BASES[mode];
    if (palette && basis) {
      applyPalette(palette, basis, lastContinuous, lastKeyScale, lastSkyDirection ?? basis.direction, lastWeather);
    }
  }

  if (Number.isFinite(initialHour)) setTimeOfDay(initialHour, initialWeather);
  else setTime(mode);

  return {
    setTime,
    setTimeOfDay,
    setArtProfile,
    warmEnvironmentStep,
    scheduleEnvironmentWarmup,
    sky,
    atmosphereUniforms: { ...sharedSkyUniforms, uCityRainNight: skyMaterial.uniforms.uCityRainNight },
    facadeSkyUniforms: {
      uFacadeSkyTop: sharedSkyUniforms.top,
      uFacadeSkyHorizon: sharedSkyUniforms.horizon,
      uFacadeSkyBottom: sharedSkyUniforms.bottom,
      uCitySunDirection: sharedSkyUniforms.uSunDir,
      uFacadeSunColor: sharedSkyUniforms.uHaloColor,
      uFacadeSunset: sharedSkyUniforms.uSunsetBand,
      uCityNight: skyMaterial.uniforms.uNight,
    },
    update(camera, player, originX = 0, originZ = 0) {
      sky.position.copy(camera.position);
      const ridgeCamera = skyMaterial.uniforms.uRidgeCamera.value;
      ridgeCamera.set(camera.position.x + originX, camera.position.y, camera.position.z + originZ);
      const riverDistance = Math.hypot(ridgeCamera.x + 3632.4, ridgeCamera.z - 1310.66);
      skyMaterial.uniforms.uRidgeStrength.value = (1 - THREE.MathUtils.smoothstep(riverDistance, 320, 850)) *
        THREE.MathUtils.smoothstep(sharedSkyUniforms.uSunsetBand.value, 0, .48) * .88;
      skyMaterial.uniforms.uRidgeFar.value = camera.far;
      // Keep the sky dome inside a shortened camera frustum.
      sky.scale.setScalar(Math.min(1, camera.far / skyGeometry.parameters.radius * 0.99));
      if (player) {
        const basis = continuousBasis ?? MODE_SHADOW_BASES[mode];
        if (cascades) {
          cascades.stageNear(camera, basis, originX, originZ);
          return;
        }
        target.set(player.x, player.groundY, player.z);
        // Hold the absolute-world grid between anchor moves so an actor-only
        // redraw can reuse the scenery depth. Follow slow sun movement in steps.
        if (target.distanceToSquared(shadowAnchor) >= SHADOW_TARGET_MOVE_METRES ** 2) shadowAnchor.copy(target);
        if (!shadowBasis || shadowBasis.direction.distanceToSquared(basis.direction) >= .002 ** 2) shadowBasis = basis;
        snapShadowTarget(shadowAnchor, sun.shadow, target, shadowBasis);
        target.x -= originX;
        target.z -= originZ;
        sun.target.position.copy(target);
        sun.position.copy(target).addScaledVector(shadowBasis.direction, SUN_DISTANCE);
      }
    },
    evidence() {
      return {
        mode,
        ...palette,
        workingSpace: 'Linear-sRGB',
        outputSpace: 'sRGB',
        style: 'authored sky; diffuse lights and managed physical sky reflections',
        environment: {
          version: 1,
          resolution: 64,
          cachedModes: [...environments.keys()],
          buildMs: environmentBuildMs,
          deferred: Boolean(deferEnvironment),
          warmed: envWarmed,
          target: 'managed-standard-materials-only',
          source: 'existing authored sky; not captured building reflections',
          radianceScale: PMREM_RADIANCE,
        },
        shadowTexelMetres: (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x,
        castShadow: sun.castShadow,
        shadowAlignment: 'absolute-world light-space texel grid',
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (deferredEnvTimer !== null) {
        clearTimeout(deferredEnvTimer);
        deferredEnvTimer = null;
      }
      scene.remove(sky, hemi, fill, sun.target);
      for (const envTarget of environments.values()) envTarget.dispose();
      environments.clear();
      generator?.dispose();
      generator = null;
      skyGeometry.dispose();
      skyMaterial.dispose();
      envSkyMaterial.dispose();
    },
  };
}
