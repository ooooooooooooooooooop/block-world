import { VISIBLE_SKY_VERTEX_SHADER, VISIBLE_SKY_FRAGMENT_SHADER, YUELU_SKYLINE } from './sky-dome.mjs';
export { sampleCitySkyGLSL, YUELU_SKYLINE } from './sky-dome.mjs';
import * as THREE from 'three';
import { cityShadowMode, sampleTimeOfDay } from './time-of-day.mjs';
import { ROUTE_B_PROFILE_ID, NEXT_GEN4_PROFILE_ID, NEXT_GEN5_DUSK_PROFILE_ID } from './art-profile.mjs';
import { computeNightSkyAmbient } from './night-city-atmosphere.mjs';
import { resolveSkyPalette } from './sky-sunset-palette.mjs';

const PMREM_RADIANCE = .6;
const CUBEUV_CUBE_SIZE = 64;
const CUBEUV_LOD_MAX = 6;
const CUBEUV_LOD_MIN = 4;
const CUBEUV_EXTRA_LODS = 6;
const CUBEUV_TOTAL_LODS = CUBEUV_LOD_MAX - CUBEUV_LOD_MIN + 1 + CUBEUV_EXTRA_LODS;
const CUBEUV_WIDTH = 3 * Math.max(CUBEUV_CUBE_SIZE, 16 * 7);
const CUBEUV_HEIGHT = 4 * CUBEUV_CUBE_SIZE;
const HALF_ONE = THREE.DataUtils.toHalfFloat(1.0);
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const RAIN_NIGHT_CLOUD_GLOW = new THREE.Color(0.036, 0.025, 0.052);

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const CUBEUV_FILTER_KERNELS = Array.from({ length: CUBEUV_TOTAL_LODS }, (_, lodIndex) => {
  if (lodIndex === 0) return null;
  const roughness = lodIndex / (CUBEUV_TOTAL_LODS - 1);
  const maxTheta = roughness * (Math.PI * 0.5);
  const cosMax = Math.cos(maxTheta);
  const sampleCount = lodIndex === 1 ? 5 : lodIndex <= 4 ? 9 : 13;
  const kernel = new Float32Array(sampleCount * 4);
  let weightSum = 1;
  kernel[0] = 0;
  kernel[1] = 0;
  kernel[2] = 1;
  kernel[3] = 1;
  for (let k = 1; k < sampleCount; k++) {
    const u = k / sampleCount;
    const cosTheta = 1 - u * (1 - cosMax);
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    const phi = k * GOLDEN_ANGLE;
    const w = cosTheta;
    const base = k * 4;
    kernel[base] = sinTheta * Math.cos(phi);
    kernel[base + 1] = sinTheta * Math.sin(phi);
    kernel[base + 2] = cosTheta;
    kernel[base + 3] = w;
    weightSum += w;
  }
  const invWeight = 1 / weightSum;
  for (let k = 0; k < sampleCount; k++) {
    kernel[k * 4 + 3] *= invWeight;
  }
  return kernel;
});

function sampleCitySkyDir(
  dx, dy, dz,
  sunX, sunY, sunZ,
  topR, topG, topB,
  horR, horG, horB,
  botR, botG, botB,
  haloR, haloG, haloB,
  haloStrength, sunsetBand,
  out,
) {
  const h = dy;
  let cr, cg, cb;
  if (h >= 0) {
    const t = Math.pow(h, 0.39);
    cr = horR + (topR - horR) * t;
    cg = horG + (topG - horG) * t;
    cb = horB + (topB - horB) * t;
  } else {
    const t = Math.min(1, -h * 2);
    cr = horR + (botR - horR) * t;
    cg = horG + (botG - horG) * t;
    cb = horB + (botB - horB) * t;
  }
  const horizonBlend = 1 - smoothstep(0, 0.025, Math.abs(h));
  cr += (horR - cr) * horizonBlend;
  cg += (horG - cg) * horizonBlend;
  cb += (horB - cb) * horizonBlend;

  const mu = dx * sunX + dy * sunY + dz * sunZ;
  const mieDenom = Math.max(1.64 - 1.6 * mu, 1e-4);
  const mieRatio = 0.04 / mieDenom;
  const M = mieRatio * Math.sqrt(mieRatio);
  const muPos = mu > 0 ? mu : 0;
  const mu2 = muPos * muPos;
  const band = Math.exp(-Math.abs(h - 0.08) / 0.09) * (mu2 * mu2) * sunsetBand;
  const aboveHorizon = smoothstep(0, 0.035, h);
  const haloFactor = (M * haloStrength + band) * aboveHorizon;
  out[0] = cr + haloR * haloFactor;
  out[1] = cg + haloG * haloFactor;
  out[2] = cb + haloB * haloFactor;
}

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
    top: 0x2f8fd9,
    horizon: 0xa6daf0,
    bottom: 0x91b4c4,
    skyLight: 0xcce8ff,
    groundLight: 0x7c7466,
    hemi: .56,
    fill: 0,
    key: 3.35,
    exposure: 1.03,
    keyColor: 0xfff1da,
    haloColor: 0xfff3dc,
    haloStrength: 0.34,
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
    skyLight: 0x2c4268,
    groundLight: 0x29334a,
    hemi: .26,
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

export function bakeCitySkyCubeUV(mode) {
  const p = CITY_LIGHTING[mode];
  const basis = MODE_SHADOW_BASES[mode];
  if (!p || !basis) throw new RangeError(`Unsupported city lighting mode: ${mode}`);

  const topColor = new THREE.Color(p.top).multiplyScalar(PMREM_RADIANCE);
  const horColor = new THREE.Color(p.horizon).multiplyScalar(PMREM_RADIANCE);
  const botColor = new THREE.Color(p.bottom).multiplyScalar(PMREM_RADIANCE);
  const haloColor = new THREE.Color(p.haloColor).multiplyScalar(PMREM_RADIANCE);
  const { x: sunX, y: sunY, z: sunZ } = basis.direction;
  const { r: topR, g: topG, b: topB } = topColor;
  const { r: horR, g: horG, b: horB } = horColor;
  const { r: botR, g: botG, b: botB } = botColor;
  const { r: haloR, g: haloG, b: haloB } = haloColor;
  const { sunsetBand } = p;
  const haloStrength = mode === 'night' ? p.haloStrength * 0.78 : p.haloStrength;

  const data = new Uint16Array(CUBEUV_WIDTH * CUBEUV_HEIGHT * 4);
  const sampleRgb = new Float32Array(3);
  const toHalfFloat = THREE.DataUtils.toHalfFloat;

  let lod = CUBEUV_LOD_MAX;
  for (let lodIndex = 0; lodIndex < CUBEUV_TOTAL_LODS; lodIndex++) {
    const faceSize = 1 << lod;
    const baseX = 3 * faceSize * (lodIndex > CUBEUV_LOD_MAX - CUBEUV_LOD_MIN ? lodIndex - CUBEUV_LOD_MAX + CUBEUV_LOD_MIN : 0);
    const baseY = 4 * (CUBEUV_CUBE_SIZE - faceSize);
    const invSpan = 2 / (faceSize - 2);
    const kernel = CUBEUV_FILTER_KERNELS[lodIndex];
    const kernelLen = kernel ? kernel.length : 0;

    for (let face = 0; face < 6; face++) {
      const faceBaseX = baseX + (face % 3) * faceSize;
      const faceBaseY = baseY + (face > 2 ? faceSize : 0);

      for (let ly = 0; ly < faceSize; ly++) {
        const v = (ly - 0.5) * invSpan - 1;
        const rowOffset = (faceBaseY + ly) * CUBEUV_WIDTH + faceBaseX;

        for (let lx = 0; lx < faceSize; lx++) {
          const u = (lx - 0.5) * invSpan - 1;
          let rx, ry, rz;
          if (face === 0) {
            rx = 1; ry = v; rz = u;
          } else if (face === 1) {
            rx = -u; ry = 1; rz = -v;
          } else if (face === 2) {
            rx = -u; ry = v; rz = 1;
          } else if (face === 3) {
            rx = -1; ry = v; rz = -u;
          } else if (face === 4) {
            rx = -u; ry = -1; rz = v;
          } else {
            rx = u; ry = v; rz = -1;
          }
          const invLen = 1 / Math.hypot(rx, ry, rz);
          const dx = rx * invLen;
          const dy = ry * invLen;
          const dz = rz * invLen;

          let outR = 0, outG = 0, outB = 0;
          if (!kernel) {
            sampleCitySkyDir(
              dx, dy, dz, sunX, sunY, sunZ,
              topR, topG, topB, horR, horG, horB, botR, botG, botB,
              haloR, haloG, haloB, haloStrength, sunsetBand, sampleRgb,
            );
            outR = sampleRgb[0];
            outG = sampleRgb[1];
            outB = sampleRgb[2];
          } else {
            let tx, ty, tz;
            if (Math.abs(dy) < 0.99) {
              const tInv = 1 / Math.hypot(dz, dx);
              tx = dz * tInv;
              ty = 0;
              tz = -dx * tInv;
            } else {
              const tInv = 1 / Math.hypot(dz, dy);
              tx = 0;
              ty = -dz * tInv;
              tz = dy * tInv;
            }
            const bx = dy * tz - dz * ty;
            const by = dz * tx - dx * tz;
            const bz = dx * ty - dy * tx;

            for (let k = 0; k < kernelLen; k += 4) {
              const klx = kernel[k];
              const kly = kernel[k + 1];
              const klz = kernel[k + 2];
              const kw = kernel[k + 3];
              const sx = tx * klx + bx * kly + dx * klz;
              const sy = ty * klx + by * kly + dy * klz;
              const sz = tz * klx + bz * kly + dz * klz;
              sampleCitySkyDir(
                sx, sy, sz, sunX, sunY, sunZ,
                topR, topG, topB, horR, horG, horB, botR, botG, botB,
                haloR, haloG, haloB, haloStrength, sunsetBand, sampleRgb,
              );
              outR += sampleRgb[0] * kw;
              outG += sampleRgb[1] * kw;
              outB += sampleRgb[2] * kw;
            }
          }

          const dst = (rowOffset + lx) * 4;
          data[dst] = toHalfFloat(outR);
          data[dst + 1] = toHalfFloat(outG);
          data[dst + 2] = toHalfFloat(outB);
          data[dst + 3] = HALF_ONE;
        }
      }
    }

    if (lod > CUBEUV_LOD_MIN) lod--;
  }

  const texture = new THREE.DataTexture(
    data,
    CUBEUV_WIDTH,
    CUBEUV_HEIGHT,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  texture.mapping = THREE.CubeUVReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.name = `city-sky-cubeuv-${mode}`;
  texture.needsUpdate = true;
  return texture;
}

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

export const NIGHT_DISTRICT_ATMOSPHERE = Object.freeze({
  default: Object.freeze({ groundTintHex: null, tintWeight: 0, fillBoost: 0 }),
  // Subtle warm shoreline ground bounce without global brightening.
  'orange-isle': Object.freeze({ groundTintHex: 0x6b5642, tintWeight: 0.10, fillBoost: 0.015 }),
  // Restrained warm eaves/courtyard bounce for Yuelu Academy.
  'yuelu-academy': Object.freeze({ groundTintHex: 0x614c3b, tintWeight: 0.09, fillBoost: 0.012 }),
  // Warm shopfront/alley street bounce for Pozi Street.
  'pozi-street': Object.freeze({ groundTintHex: 0x745840, tintWeight: 0.11, fillBoost: 0.018 }),
  // Cool-slate contour lift for Du Fu walkway and under-bridge readability.
  'dufu-corridor': Object.freeze({ groundTintHex: 0x4b5f7d, tintWeight: 0.11, fillBoost: 0.016 }),
});

export function createCityLighting(scene, sun, { renderer, materials, cascades, artProfile = null, initialHour = null, initialWeather = 'clear', deferEnvironment = false, qualityTier = 'high' }) {
  const hemi = new THREE.HemisphereLight();
  const fill = new THREE.AmbientLight(0xffffff);
  scene.add(hemi, fill, sun.target);
  const target = new THREE.Vector3();
  const shadowAnchor = new THREE.Vector3(Infinity, 0, 0);
  let shadowBasis;
  let activeArtProfile = artProfile;
  let activeQualityTier = typeof qualityTier === 'string' ? qualityTier : 'high';
  let activeDistrictAtmosphere = 'default';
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

  const skyGeometry = new THREE.SphereGeometry(5000, 24, 12);
  const sky = new THREE.Mesh(skyGeometry, skyMaterial);
  sky.raycast = () => {};
  sky.userData.decorativeVisual = true;
  sky.name = 'city-sky';
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  scene.add(sky);

  // Use the authored clear sky colours pre-baked on CPU directly into Three.js
  // native CubeUVReflectionMapping layout. Bind this PMREM to physical
  // materials only: r186 Lambert also consumes a global scene.environment,
  // which would duplicate its existing hemisphere/ambient illumination.
  const environments = new Map();
  let environmentBuildMs = 0;
  let mode = 'day';
  let disposed = false;
  let envWarmed = !deferEnvironment;
  let pendingEnvRequest = null;
  let deferredEnvTimer = null;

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
      const start = performance.now();
      environments.set(mode, bakeCitySkyCubeUV(mode));
      environmentBuildMs += performance.now() - start;
    }
    return environments.get(mode);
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
        // Compensate zero-sunlight dawn/dusk transitions (e.g. 05:00-05:30) so road/clothing stay readable.
        const twilightLowKey = continuous && keyScale < 0.35 ? (1 - keyScale / 0.35) : 0;
        const twilightHemiBoost = twilightLowKey * 0.22;
        // Modest daytime hemisphere/fill lift keeps shaded characters and dark outfits readable without blowing out white highlights.
        const dayHemiLift = 0.12;
        const dayFillLift = 0.04;
        hemi.color.lerp(routeBScratchColorA.setHex(dayCfg.skyLight), dayW * 0.55);
        routeBScratchColorB.setHex(dayCfg.groundLight).lerp(routeBScratchColorC.setHex(0x9eb2c4), 0.22);
        hemi.groundColor.lerp(routeBScratchColorB, dayW * 0.75);
        if (twilightLowKey > 0.001) {
          hemi.groundColor.lerp(routeBScratchColorB.setHex(0x535b6e), dayW * twilightLowKey * 0.32);
        }
        hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, (dayCfg.hemi + dayHemiLift + twilightHemiBoost) * rainScale, dayW);
        fill.color.lerp(routeBScratchColorC.setHex(0xd6e8ff), dayW * 0.7);
        fill.intensity = THREE.MathUtils.lerp(fill.intensity, (dayCfg.fill + dayFillLift + twilightLowKey * 0.04) * rainScale, dayW);
        const dayKeyTarget = weather === 'rain' ? p.key : dayCfg.key * 0.96 * (weather === 'mist' ? 0.82 : 1.0) * (continuous ? keyScale : 1);
        sun.intensity = THREE.MathUtils.lerp(sun.intensity, dayKeyTarget, dayW * 0.65);
        renderer.toneMappingExposure = THREE.MathUtils.lerp(renderer.toneMappingExposure, dayCfg.exposure * 0.985, dayW);
        // Restrained daytime & golden-hour sky clarity lift for clear weather (leaves night/rain locks untouched).
        if (weather === 'clear' && activeArtProfile.profileId !== NEXT_GEN5_DUSK_PROFILE_ID) {
          const duskW = THREE.MathUtils.clamp(Number(p.sunsetBand) || 0, 0, 1);
          const clearDayW = dayW * (1 - duskW);
          const clearDuskW = dayW * duskW;
          if (clearDayW > 0.001) {
            sharedSkyUniforms.top.value.lerp(routeBScratchColorA.setHex(0x2482d6), clearDayW * 0.18);
            sharedSkyUniforms.horizon.value.lerp(routeBScratchColorB.setHex(0xaddff4), clearDayW * 0.12);
          }
          if (clearDuskW > 0.001) {
            sharedSkyUniforms.top.value.lerp(routeBScratchColorA.setHex(0x3a5d9e), clearDuskW * 0.24);
            sharedSkyUniforms.horizon.value.lerp(routeBScratchColorB.setHex(0xf8ba7e), clearDuskW * 0.16);
            sharedSkyUniforms.uSunsetBand.value = Math.min(1, sharedSkyUniforms.uSunsetBand.value + clearDuskW * 0.08);
          }
        }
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
        const rawExposure = Number.isFinite(nightAtmos?.toneMappingPreLinear?.exposure)
          ? nightAtmos.toneMappingPreLinear.exposure
          : (nightCfg?.exposure ?? p.exposure);
        // Compress night exposure slightly so bright stone sculptures/facades hold midtones instead of clipping to flat white.
        const targetExposure = Math.min(rawExposure, 1.07);
        const zenithHex = nightAtmos?.skyDome?.zenithHex ?? nightCfg?.top ?? 0x162444;
        const horizonHex = nightAtmos?.skyDome?.horizonHex ?? nightCfg?.horizon ?? 0x3b5582;
        const nadirHex = nightAtmos?.skyDome?.nadirHex ?? nightCfg?.bottom ?? 0x2c4066;

        // Deep-night low-moon compensation (e.g. 03:45) lifts foreground trees, pavement, and clothing separation without washing out the night sky.
        // Rain nights already dampen moonlight keyScale to 0.04; do not trigger low-moon lift on rain nights, and converge rain-night hemi/fill.
        const deepNightLift = (continuous && weather !== 'rain') ? Math.max(0, 1 - keyScale / 0.85) * 0.18 : 0;
        const rainHemiScale = weather === 'rain' ? 0.88 : 1.0;
        const rainFillCap = weather === 'rain' ? 0.21 : 0.28;
        const balancedHemi = targetHemi * (1.16 + deepNightLift) * rainHemiScale;
        hemi.color.lerp(routeBScratchColorA.setHex(skyBounce), nightW);
        // Blend ground bounce slightly toward neutral warm slate so green foliage and dark trousers retain readable form.
        routeBScratchColorB.setHex(groundBounce).lerp(routeBScratchColorC.setHex(0x52607c), 0.42);
        hemi.groundColor.lerp(routeBScratchColorB, nightW);
        hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, balancedHemi, nightW);
        // Cool-blue urban scatter floor lifts deep building shadows and street silhouettes out of crushed black without bleaching.
        const clearNightScatterBoost = weather === 'rain' ? 0 : 0.025;
        const scatterFloor = Math.min(
          rainFillCap,
          ((nightCfg?.streetScatterFloor ?? 0.14) + shadowFillLinear * 1.9 + deepNightLift * 0.12 + clearNightScatterBoost) * rainHemiScale,
        );
        fill.color.lerp(routeBScratchColorC.setHex(0x466d9e), nightW);
        fill.intensity = THREE.MathUtils.lerp(fill.intensity, scatterFloor, nightW);
        const nightKeyBase = nightCfg
          ? nightCfg.key * (weather === 'rain' ? nightCfg.rainKeyMultiplier : 1.0)
          : p.key;
        // Soften direct moonlight highlight spike on pale sculptures while preserving silhouette rim.
        const nightKey = nightKeyBase * 0.86;
        sun.color.lerp(routeBScratchColorA.setHex(0xd6e2f5), nightW * 0.15);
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

    const districtSpec = NIGHT_DISTRICT_ATMOSPHERE[activeDistrictAtmosphere] ?? NIGHT_DISTRICT_ATMOSPHERE.default;
    const nightWeightClamped = THREE.MathUtils.clamp(Number(p.nightWeight) || 0, 0, 1);
    if (nightWeightClamped > 0.001 && districtSpec.groundTintHex !== null && districtSpec.tintWeight > 0) {
      hemi.groundColor.lerp(routeBScratchColorA.setHex(districtSpec.groundTintHex), nightWeightClamped * districtSpec.tintWeight);
      // Bounded subtle fill lift preserves contour readability without global over-brightening.
      const districtFillCap = weather === 'rain' ? 0.21 : 0.28;
      fill.intensity = Math.min(districtFillCap, fill.intensity + districtSpec.fillBoost * nightWeightClamped);
    }

    scene.background.copy(sharedSkyUniforms.horizon.value);
    if (scene.fog) {
      scene.fog.color.copy(sharedSkyUniforms.horizon.value);
      const rainNightGlow = THREE.MathUtils.clamp(Number(skyMaterial.uniforms.uCityRainNight.value) || 0, 0, 1);
      if (rainNightGlow > 0.001) {
        scene.fog.color.add(routeBScratchColorA.copy(RAIN_NIGHT_CLOUD_GLOW).multiplyScalar(0.55 * rainNightGlow));
      }
    }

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
        materials.setEnvironmentBlend(environments.get(latest.a), environments.get(latest.b), latest.weight);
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

  function setQualityTier(tier) {
    if (disposed || typeof tier !== 'string') return activeQualityTier;
    activeQualityTier = tier;
    const basis = continuousBasis ?? MODE_SHADOW_BASES[mode];
    if (palette && basis) {
      // Always re-apply current weather sky/fog colors when switching quality tiers (including 'low').
      applyPalette(palette, basis, lastContinuous, lastKeyScale, lastSkyDirection ?? basis.direction, lastWeather);
    }
    return activeQualityTier;
  }

  function setDistrictAtmosphere(districtKey) {
    const key = typeof districtKey === 'string' && Object.hasOwn(NIGHT_DISTRICT_ATMOSPHERE, districtKey)
      ? districtKey
      : 'default';
    if (key === activeDistrictAtmosphere) return activeDistrictAtmosphere;
    activeDistrictAtmosphere = key;
    if (disposed) return activeDistrictAtmosphere;
    const basis = continuousBasis ?? MODE_SHADOW_BASES[mode];
    if (palette && basis) {
      applyPalette(palette, basis, lastContinuous, lastKeyScale, lastSkyDirection ?? basis.direction, lastWeather);
    }
    return activeDistrictAtmosphere;
  }

  if (Number.isFinite(initialHour)) setTimeOfDay(initialHour, initialWeather);
  else setTime(mode);

  return {
    setTime,
    setTimeOfDay,
    setArtProfile,
    setQualityTier,
    setDistrictAtmosphere,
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
        weather: lastWeather,
        qualityTier: activeQualityTier,
        districtAtmosphere: activeDistrictAtmosphere,
        pointLights: 0,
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
        resolvedLights: {
          hour: lastHour,
          hemiIntensity: hemi.intensity,
          hemiSkyHex: hemi.color.getHex(),
          hemiGroundHex: hemi.groundColor.getHex(),
          fillIntensity: fill.intensity,
          sunIntensity: sun.intensity,
          exposure: renderer.toneMappingExposure,
        },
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
      for (const envTexture of environments.values()) envTexture.dispose();
      environments.clear();
      skyGeometry.dispose();
      skyMaterial.dispose();
    },
  };
}
