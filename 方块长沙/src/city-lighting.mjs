import * as THREE from 'three';
import { sampleTimeOfDay } from './time-of-day.mjs';

// One authored light palette for exploring and photographs, in linear working space.
// Values are art direction choices, not measured illumination of Changsha.
export const CITY_LIGHTING = Object.freeze({
  day: Object.freeze({
    azimuthDeg: 145,
    elevationDeg: 55,
    top: 0x5d9ecc,
    horizon: 0xd0e6ed,
    bottom: 0xc3d1cf,
    skyLight: 0xdfedff,
    groundLight: 0xaabab9,
    hemi: 1.65,
    fill: 0.24,
    key: 2.1,
    keyColor: 0xfff1dd,
    haloColor: 0xfff5df,
    haloStrength: 0.32,
    sunsetBand: 0.0,
    discRadiusDeg: 0.45,
    nightWeight: 0.0,
    cloud: Object.freeze({ color: 0xf7fbff, emissive: 0xdbeeff, emissiveIntensity: 0.22, opacity: 0.92 }),
  }),
  sunset: Object.freeze({
    azimuthDeg: 255,
    elevationDeg: 18,
    top: 0x718dba,
    horizon: 0xdfb9ab,
    bottom: 0xb8afb7,
    skyLight: 0xb9c6f2,
    groundLight: 0x8c83a8,
    hemi: 1.25,
    fill: 0.24,
    key: 1.8,
    keyColor: 0xffbb79,
    haloColor: 0xffa65c,
    haloStrength: 0.58,
    sunsetBand: 0.48,
    discRadiusDeg: 0.7,
    nightWeight: 0.0,
    cloud: Object.freeze({ color: 0xffd2ad, emissive: 0xff9d66, emissiveIntensity: 0.24, opacity: 0.9 }),
  }),
  night: Object.freeze({
    azimuthDeg: 55,
    elevationDeg: 42,
    top: 0x0f1930,
    horizon: 0x344a69,
    bottom: 0x253044,
    skyLight: 0x8da6d6,
    groundLight: 0x535d7b,
    hemi: 0.65,
    fill: 0.12,
    key: 0.26,
    keyColor: 0xacc8ff,
    haloColor: 0x8eb4ff,
    haloStrength: 0.2,
    sunsetBand: 0.0,
    discRadiusDeg: 0.4,
    nightWeight: 1.0,
    cloud: Object.freeze({ color: 0x354b6e, emissive: 0x1e2d48, emissiveIntensity: 0.28, opacity: 0.58 }),
  }),
});

const WEATHER_PALETTES = Object.fromEntries(Object.entries(CITY_LIGHTING).map(([time, base]) => {
  const blend = (from, to, amount) => new THREE.Color(from).lerp(new THREE.Color(to), amount).getHex();
  const blueGray = 0x71858a;
  return [time, {
    mist: Object.freeze({
      ...base, key: base.key * 0.78, hemi: base.hemi * 1.02, fill: base.fill * 1.05,
      top: blend(base.top, base.horizon, 0.30), haloStrength: base.haloStrength * 0.65,
      cloud: Object.freeze({ ...base.cloud, color: blend(base.cloud.color, base.horizon, 0.25), opacity: base.cloud.opacity * 0.82 }),
    }),
    rain: Object.freeze({
      ...base, key: base.key * 0.55, hemi: base.hemi * 0.92, fill: base.fill * 1.06,
      top: blend(blend(base.top, base.horizon, 0.45), blueGray, 0.15), haloStrength: base.haloStrength * 0.35,
      cloud: Object.freeze({ ...base.cloud, color: blend(base.cloud.color, blueGray, 0.40), opacity: Math.min(0.98, base.cloud.opacity * 1.12) }),
    }),
  }];
}));

export function resolveCityLighting(time, weather = 'clear') {
  if (!Object.hasOwn(CITY_LIGHTING, time)) return undefined;
  return weather === 'mist' || weather === 'rain' ? WEATHER_PALETTES[time][weather] : CITY_LIGHTING[time];
}

const DEG2RAD = Math.PI / 180;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const FALLBACK_UP = new THREE.Vector3(0, 0, -1);
const LEGACY_SUN_OFFSET = new THREE.Vector3(-100, 180, 70);
const SUN_DISTANCE = Math.hypot(100, 180, 70);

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
    ? mix(horizon, skyTop, pow(h, 0.55))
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
  #include <colorspace_fragment>
}
`;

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
${sampleCitySkyGLSL}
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
  #include <colorspace_fragment>
}
`;

export function createCityLighting(scene, sun, { renderer, materials }) {
  const hemi = new THREE.HemisphereLight();
  const fill = new THREE.AmbientLight(0xffffff);
  scene.add(hemi, fill, sun.target);
  const target = new THREE.Vector3();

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
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: VISIBLE_SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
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
      const start = performance.now();
      environments.set(mode, generator.fromScene(environmentScene, 0, 0.1, 10, { size: 64 }));
      environmentBuildMs += performance.now() - start;
    }
    return environments.get(mode).texture;
  }

  function applyPalette(p, basis, continuous = false, keyScale = 1, skyDirection = basis.direction) {
    const setColor = (target, value) => continuous ? target.copy(value) : target.setHex(value);
    palette = p;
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
    if (disposed || !p) return;
    mode = value;
    continuousBasis = undefined;
    applyPalette(p, MODE_SHADOW_BASES[mode]);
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
    applyPalette(p, continuousBasis, true, sample.keyScale, skyDirection);
    const { a, b, weight } = sample.pmrem;
    materials.setEnvironmentBlend(environments.get(a).texture, environments.get(b).texture, weight);
    boundEnvironment = undefined;
    return sample;
  }

  setTime(mode);

  return {
    setTime,
    setTimeOfDay,
    update(camera, player, originX = 0, originZ = 0) {
      sky.position.copy(camera.position);
      // Keep the sky dome inside a shortened camera frustum.
      sky.scale.setScalar(Math.min(1, camera.far / skyGeometry.parameters.radius * 0.99));
      if (player) {
        const basis = continuousBasis ?? MODE_SHADOW_BASES[mode];
        target.set(player.x, player.groundY, player.z);
        snapShadowTarget(target, sun.shadow, target, basis);
        target.x -= originX;
        target.z -= originZ;
        sun.target.position.copy(target);
        sun.position.copy(target).addScaledVector(basis.direction, SUN_DISTANCE);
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
        },
        shadowTexelMetres: (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x,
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
