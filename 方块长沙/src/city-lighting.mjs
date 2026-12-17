import * as THREE from 'three';
import { cityShadowMode, sampleTimeOfDay } from './time-of-day.mjs';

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

// Shared linear-space sky scattering function used by visible sky dome, PMREM sky, and water reflections.
export const sampleCitySkyGLSL = /* glsl */`
vec3 sampleCitySky(
  vec3 dir,
  vec3 sunDir,
  vec3 skyTop,
  vec3 horizon,
  vec3 skyBottom,
  vec3 haloColor,
  float haloStrength,
  float sunsetBand
) {
  vec3 d = normalize(dir);
  float h = d.y;
  vec3 c = h >= 0.0
    ? mix(horizon, skyTop, pow(h, 0.39))
    : mix(horizon, skyBottom, min(1.0, -h * 2.0));
  float horizonBlend = 1.0 - smoothstep(0.0, 0.025, abs(h));
  c = mix(c, horizon, horizonBlend);

  float mu = dot(d, sunDir);
  const float g = 0.80;
  const float g2 = g * g;
  const float oneMinusG = 1.0 - g;
  float mieDenom = max(1.0 + g2 - 2.0 * g * mu, 1e-4);
  float M = pow((oneMinusG * oneMinusG) / mieDenom, 1.5);
  float band = exp(-abs(h - 0.08) / 0.09) * pow(max(mu, 0.0), 4.0) * sunsetBand;
  float aboveHorizon = smoothstep(0.0, 0.035, h);
  c += haloColor * (M * haloStrength + band) * aboveHorizon;
  return c;
}
`;

const SKY_VERTEX_SHADER = /* glsl */`
varying vec3 vSkyDirection;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vSkyDirection = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const ENV_SKY_FRAGMENT_SHADER = /* glsl */`
varying vec3 vSkyDirection;
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 bottom;
uniform vec3 uSunDir;
uniform vec3 uHaloColor;
uniform float uHaloStrength;
uniform float uSunsetBand;
${sampleCitySkyGLSL}
void main() {
  vec3 c = sampleCitySky(vSkyDirection, uSunDir, top, horizon, bottom, uHaloColor, uHaloStrength, uSunsetBand);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Skyline stations selected by apparent elevation in westward bearing bins
// from the Du Fu observation point. Heights are existing 16 m chunk DEM
// samples (-8..-6, -1..3), not a second terrain surface or surveyed ridge.
export const YUELU_SKYLINE = [
  [-5824,159.79,-64],[-5872,159.2,-16],[-5952,170.18,160],[-6016,187.43,240],
  [-6096,203.4,336],[-6144,215.36,384],[-6144,214.22,448],[-6384,230.07,624],
  [-6496,244.52,752],[-6592,264.69,880],[-6656,285.58,960],[-6656,284.07,1024],
  [-7040,295.71,1280],[-7088,295.86,1328],[-7168,285.01,1520],[-7296,274.41,1696],
  [-7296,260.24,1888],[-7040,242.01,2112],[-7024,232.47,2176],[-6912,205.57,2384],
  [-6784,202.53,2560],[-6592,199.63,2656],[-6592,199.89,2688],[-6640,172.23,2832],
  [-5504,107.44,2368],[-5536,104.42,2464],[-5568,94.74,2592],[-5568,97.12,2768],
  [-5568,105.34,2816],[-5568,92.53,2880],[-5392,67.4,2816],[-6528,46.59,4064],[-6528,50.26,4096],
].map(point=>Object.freeze(point));

const VISIBLE_SKY_FRAGMENT_SHADER = /* glsl */`
varying vec3 vSkyDirection;
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 bottom;
uniform vec3 uSunDir;
uniform vec3 uKeyColor;
uniform vec3 uHaloColor;
uniform float uHaloStrength;
uniform float uSunsetBand;
uniform float uDiscCosInner;
uniform float uDiscCosOuter;
uniform float uNight;
uniform vec3 uRidgeCamera;
uniform float uRidgeStrength;
uniform float uRidgeFar;
uniform vec3 uRidgePoints[${YUELU_SKYLINE.length}];
${sampleCitySkyGLSL}
vec2 yueluRidge(vec3 d, float aa) {
  if (uRidgeStrength <= 0.0 || d.x >= -0.58 || d.y < 0.0 || d.y > 0.22) return vec2(0.0);
  float az = atan(d.z, d.x);
  float crestDetail = 0.0020 * sin(az * 64.0 + 0.7) + 0.0010 * sin(az * 138.0 - 1.2);
  float coverage = 0.0;
  float ridgeRatio = 0.0;
  for (int i = 1; i < ${YUELU_SKYLINE.length}; i++) {
    vec3 a = uRidgePoints[i-1] - uRidgeCamera;
    vec3 b = uRidgePoints[i] - uRidgeCamera;
    vec3 edge = b - a;
    float det = edge.x * d.z - edge.z * d.x;
    if (abs(det) < 0.001) continue;
    float t = (a.z * d.x - a.x * d.z) / det;
    if (t < 0.0 || t > 1.0) continue;
    vec3 hit = mix(a, b, t);
    float range = length(hit.xz);
    float slope = d.y / max(length(d.xz), 1e-4);
    float ends = smoothstep(0.0, 2.0, float(i-1) + t) *
      (1.0 - smoothstep(${YUELU_SKYLINE.length-4}.0, ${YUELU_SKYLINE.length-1}.0, float(i-1) + t));
    float ridgeSlope = max(0.002, hit.y / range + crestDetail * ends);
    float cap = 1.0 - smoothstep(ridgeSlope - aa, ridgeSlope + aa, slope);
    float layer = cap * ends * (1.0 - smoothstep(uRidgeFar * 0.8, uRidgeFar, range));
    if (layer > coverage) {
      coverage = layer;
      ridgeRatio = clamp(slope / ridgeSlope, 0.0, 1.0);
    }
  }
  return vec2(coverage * uRidgeStrength, ridgeRatio);
}
float cityStarHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 d = normalize(vSkyDirection);
  vec3 dFw = fwidth(d);
  float starGridFw = 72.0 * max(length(dFw.xz), dFw.y) / max(length(d.xz), 1e-4);
  vec3 c = sampleCitySky(d, uSunDir, top, horizon, bottom, uHaloColor, uHaloStrength, uSunsetBand);
  vec2 ridge = yueluRidge(d, max(dFw.y, 0.0006));
  if (ridge.x > 0.001) {
    vec3 ridgeBase = mix(horizon * vec3(0.66, 0.70, 0.80), top * vec3(0.42, 0.50, 0.68), 0.35);
    vec3 ridgeCrest = mix(top * vec3(0.28, 0.34, 0.50), horizon * vec3(0.36, 0.40, 0.54), 0.45);
    float sunRim = smoothstep(0.76, 1.0, ridge.y) * pow(max(dot(d, uSunDir), 0.0), 3.0) * uSunsetBand;
    vec3 ridgeColor = mix(ridgeBase, ridgeCrest, smoothstep(0.08, 0.92, ridge.y)) + uHaloColor * (0.14 * sunRim);
    c = mix(c, ridgeColor, ridge.x);
  }
  float aboveHorizon = smoothstep(0.0, 0.035, d.y);
  float mu = dot(d, uSunDir);
  float disc = smoothstep(uDiscCosOuter, uDiscCosInner, mu) * aboveHorizon;
  c += uKeyColor * disc * mix(2.2, 1.1, uNight);

  if (uNight > 0.001 && d.y > 0.18) {
    float az = atan(d.z, d.x);
    float el = asin(clamp(d.y, -1.0, 1.0));
    vec2 grid = vec2(az * 72.0, el * 72.0);
    vec2 cell = floor(grid);
    vec2 local = fract(grid) - 0.5;
    float rnd = cityStarHash(cell);
    if (rnd > 0.985) {
      float starCore = 1.0 - smoothstep(0.06, 0.24, length(local));
      float elevFade = smoothstep(0.18, 0.32, d.y) * (1.0 - smoothstep(0.90, 0.985, abs(d.y)));
      float aa = 1.0 - smoothstep(0.35, 0.95, starGridFw);
      float bright = 0.55 + 0.45 * fract(rnd * 97.31);
      c += vec3(0.82, 0.90, 1.0) * (starCore * elevFade * aa * bright * 0.95 * uNight * smoothstep(0.001, 0.01, uNight));
    }
  }

  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createCityLighting(scene, sun, { renderer, materials, cascades }) {
  const hemi = new THREE.HemisphereLight();
  const fill = new THREE.AmbientLight(0xffffff);
  scene.add(hemi, fill, sun.target);
  const target = new THREE.Vector3();
  const shadowAnchor = new THREE.Vector3(Infinity, 0, 0);
  let shadowBasis;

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
      uRidgeCamera: { value: new THREE.Vector3() },
      uRidgeStrength: { value: 0 },
      uRidgeFar: { value: 6000 },
      uRidgePoints: { value: YUELU_SKYLINE.map(point=>new THREE.Vector3(...point)) },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: VISIBLE_SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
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

  const generator = new THREE.PMREMGenerator(renderer);
  const environments = new Map();
  let environmentBuildMs = 0;
  let mode = 'day';
  let disposed = false;

  let palette = CITY_LIGHTING.day;
  let boundEnvironment, continuousBasis;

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
      environments.set(mode, generator.fromScene(environmentScene, 0, 0.1, 10, { size: 64 }));
      environmentBuildMs += performance.now() - start;
    }
    return environments.get(mode).texture;
  }

  function applyPalette(p, basis, continuous = false, keyScale = 1, skyDirection = basis.direction) {
    const setColor = (target, value) => continuous ? target.copy(value) : target.setHex(value);
    palette = p;
    renderer.toneMappingExposure = p.exposure;
    setColor(hemi.color, p.skyLight);
    setColor(hemi.groundColor, p.groundLight);
    hemi.intensity = p.hemi;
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

    setColor(scene.background, p.horizon);
    if (scene.fog) setColor(scene.fog.color, p.horizon);

  }

  function setTime(value, weather = 'clear') {
    const p = resolveCityLighting(value, weather);
    if (disposed || !Object.hasOwn(MODE_SHADOW_BASES,value)) return;
    mode = value;
    continuousBasis = undefined;
    applyPalette(p, MODE_SHADOW_BASES[mode], false, weather === 'rain' ? 0.04 : 1);
    const environment = getEnvironment(mode);
    if (environment !== boundEnvironment) {
      materials.setEnvironment(environment);
      boundEnvironment = environment;
    }
  }

  function setTimeOfDay(hour, weather = 'clear') {
    if (disposed || !Number.isFinite(hour)) return;
    if (!continuousBasis) for (const preset of Object.keys(CITY_LIGHTING)) getEnvironment(preset);
    const sample = sampleTimeOfDay(hour, weather, resolveCityLighting);
    const p = sample.palette;
    mode = sample.time;
    const skyDirection = setCelestialDirection(p.azimuthDeg, p.elevationDeg);
    continuousBasis = createShadowBasis(setCelestialDirection(p.azimuthDeg, Math.max(p.elevationDeg, 12)));
    applyPalette(p, continuousBasis, true, sample.keyScale * (weather === 'rain' ? 0.04 : 1), skyDirection);
    const { a, b, weight } = sample.pmrem;
    materials.setEnvironmentBlend(environments.get(a).texture, environments.get(b).texture, weight);
    boundEnvironment = undefined;
    return sample;
  }

  setTime(mode);

  return {
    setTime,
    setTimeOfDay,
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
      scene.remove(sky, hemi, fill, sun.target);
      for (const envTarget of environments.values()) envTarget.dispose();
      environments.clear();
      generator.dispose();
      skyGeometry.dispose();
      skyMaterial.dispose();
      envSkyMaterial.dispose();
    },
  };
}
