import * as THREE from 'three';

const BREEZE = { clear: .10, mist: .08, rain: .18 };
const WETNESS = { clear: 0, mist: .38, rain: .85 };
const WEATHER_FLECK = { clear: 1.0, mist: .35, rain: .15 };
const TIME_FLECK = { day: 1.0, sunset: .65, night: 0.0 };
// Understory, middle and sun-facing crown multipliers in linear RGB.
const LIGHT = {
  day: [.85, .90, .93, .98, 1.01, .98, 1.13, 1.10, 1.02],
  sunset: [.83, .86, .92, 1.00, .98, .95, 1.15, 1.06, .98],
  night: [.88, .92, .95, .94, .97, .98, .98, .99, 1.00],
};
const { clamp } = THREE.MathUtils;
const CLOCK_WRAP = 4 * Math.PI;
const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);

// 24-solar-term crown palette defaults. The all-neutral payload reproduces the
// baseline shader output exactly: evergreen/deciduous multipliers are 1 and all
// additive masks scale by 0. Deciduous share and species split (sycamore vs
// ginkgo) are stylised estimates (provenance: authored-estimate), not measured
// street-tree inventories.
const NEUTRAL_EVERGREEN = Object.freeze([1, 1, 1]);
const NEUTRAL_DECIDUOUS = Object.freeze([1, 1, 1]);
const NEUTRAL_BLOOM = Object.freeze([0xe7 / 255, 0xb5 / 255, 0x3c / 255]);
const seasonClamp01 = (value, fallback = 0) => clamp(finiteOr(value, fallback), 0, 1);
const seasonColour = (value, fallback) => [
  clamp(finiteOr(Array.isArray(value) ? value[0] : value?.r, fallback[0]), 0, 4),
  clamp(finiteOr(Array.isArray(value) ? value[1] : value?.g, fallback[1]), 0, 4),
  clamp(finiteOr(Array.isArray(value) ? value[2] : value?.b, fallback[2]), 0, 4),
];

// Voxel crown shade (WP-A8): sun-direction N·L quantised to 3 tiers plus a
// per-voxel crevice AO seam from instance-local box coordinates. All terms are
// scaled by canopyShadeContrast, whose default 0 leaves the multiplier at 1.0
// (pixel-identical to the pre-WP-A8 crown shader).
export const CANOPY_SHADE_SUN_TIERS = 3;
const CANOPY_SUN_TIER_GAIN = 0.14;
const CANOPY_SEAM_DARKEN = 0.12;
const CANOPY_SHADE_MIN_GAIN = 0.6;
const CANOPY_SHADE_MAX_GAIN = 1.25;
const CANOPY_SHADE_KEY_SUFFIX = '-canopy-voxel-shade-v1';
const DEFAULT_SUN_DIR_VECTOR = (() => {
  const raw = [0.45, 0.8, 0.4];
  const len = Math.hypot(raw[0], raw[1], raw[2]);
  return Object.freeze(raw.map(value => value / len));
})();
export const CANOPY_DEFAULT_SUN_DIR = DEFAULT_SUN_DIR_VECTOR;
export const CANOPY_SUN_DIRECTION_UNIFORM = 'uCrownSunDir';
export const CANOPY_SHADE_CONTRAST_UNIFORM = 'uCrownShadeContrast';

function canopyNormalizeSunDir(input, fallback = DEFAULT_SUN_DIR_VECTOR) {
  const raw = Array.isArray(input)
    ? input
    : (input && typeof input === 'object' ? [input.x, input.y, input.z] : null);
  if (!raw) return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
  const x = Number(raw[0]), y = Number(raw[1]), z = Number(raw[2]);
  const len = Math.hypot(x, y, z);
  if (![x, y, z].every(Number.isFinite) || !(len > 1e-6)) {
    return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
  }
  return new THREE.Vector3(x / len, y / len, z / len);
}

// CPU mirrors of the GLSL terms for contract tests.
export function quantizeCanopySunTier(nl) {
  const v = clamp(finiteOr(Number(nl), 0), -1, 1);
  const bin = Math.floor(clamp(v * 0.5 + 0.5, 0, 0.9999) * CANOPY_SHADE_SUN_TIERS);
  return bin - 1;
}

const glslSmooth = (e0, e1, value) => {
  const t = clamp((value - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export function computeCanopySeam(localX = 0, localY = 0, localZ = 0) {
  const x = finiteOr(Number(localX), 0), y = finiteOr(Number(localY), 0), z = finiteOr(Number(localZ), 0);
  const seamXZ = Math.max(glslSmooth(0.34, 0.5, Math.abs(x)), glslSmooth(0.34, 0.5, Math.abs(z)));
  const seamY = 1 - glslSmooth(-0.5, -0.1, y);
  return Math.max(seamXZ, seamY);
}

export function evaluateCanopyShade({
  normal = [0, 1, 0],
  sunDirection = DEFAULT_SUN_DIR_VECTOR,
  localPosition = [0, 0, 0],
  contrast = 0,
} = {}) {
  const sun = canopyNormalizeSunDir(sunDirection);
  const n = canopyNormalizeSunDir(normal, [0, 1, 0]);
  const nl = clamp(n.dot(sun), -1, 1);
  const tier = quantizeCanopySunTier(nl);
  const seam = computeCanopySeam(localPosition[0], localPosition[1], localPosition[2]);
  const c = clamp(finiteOr(Number(contrast), 0), 0, 1);
  return clamp(
    1.0 + c * (tier * CANOPY_SUN_TIER_GAIN - seam * CANOPY_SEAM_DARKEN),
    CANOPY_SHADE_MIN_GAIN,
    CANOPY_SHADE_MAX_GAIN,
  );
}

// Blue-hour skylight rim tint & rain/wind breeze damping (WP-D12).
// Pure function: 19.05h peaks cool blue rim tint; 12.0h noon returns 0;
// rain weather damps breezeScale to prevent jitter; reducedMotion locks breezeScale to 0.
const BLUE_HOUR_DUSK_PEAK = 19.05;
const BLUE_HOUR_DUSK_HALF_WIDTH = 1.05;
const BLUE_HOUR_DAWN_PEAK = 5.45;
const BLUE_HOUR_DAWN_HALF_WIDTH = 0.75;
const BLUE_HOUR_WEATHER_BREEZE_SCALE = { clear: 1.0, mist: 0.86, rain: 0.68 };
const BLUE_HOUR_WEATHER_RIM_SCALE = { clear: 1.0, mist: 0.78, rain: 0.65 };

export function evaluateCanopyBlueHourTint(hour, weather, reducedMotion = false) {
  const safeHour = Number.isFinite(hour) ? (((hour % 24) + 24) % 24) : 12.0;
  const safeWeather = Object.hasOwn(BLUE_HOUR_WEATHER_BREEZE_SCALE, weather) ? weather : 'clear';
  const duskDist = Math.abs(safeHour - BLUE_HOUR_DUSK_PEAK);
  const dawnDist = Math.abs(safeHour - BLUE_HOUR_DAWN_PEAK);
  const duskWeight = duskDist < BLUE_HOUR_DUSK_HALF_WIDTH
    ? 1 - glslSmooth(0, BLUE_HOUR_DUSK_HALF_WIDTH, duskDist)
    : 0;
  const dawnWeight = dawnDist < BLUE_HOUR_DAWN_HALF_WIDTH
    ? (1 - glslSmooth(0, BLUE_HOUR_DAWN_HALF_WIDTH, dawnDist)) * 0.6
    : 0;
  const twilight = clamp(Math.max(duskWeight, dawnWeight), 0, 1);
  const weatherRim = BLUE_HOUR_WEATHER_RIM_SCALE[safeWeather];
  const skyRimGain = clamp(twilight * 0.34 * weatherRim, 0, 1);
  const shadowDeepen = clamp(twilight * 0.16, 0, 1);
  const weatherBreeze = BLUE_HOUR_WEATHER_BREEZE_SCALE[safeWeather];
  const calmFactor = 1 - twilight * 0.08;
  const breezeScale = reducedMotion ? 0 : clamp(weatherBreeze * calmFactor, 0, 1);
  return { skyRimGain, breezeScale, shadowDeepen };
}

export function canopyCellPoint(mesh,index) {
  const crown=mesh.geometry.getAttribute('instanceCrown');
  return [crown.getX(index),crown.getY(index)];
}

// Box positions are in the batch's coordinate space. All pieces of a crown
// share an anchor, height range and the highest fixed trunk/branch contact.
export function setCanopyAttributes(geometry, crowns) {
  if(!geometry.hasAttribute('color')){
    const normals=geometry.getAttribute('normal');
    const colours=new THREE.Float32BufferAttribute(new Float32Array(normals.count*3),3);
    for(let i=0;i<colours.count;i++){
      const y=normals.getY(i), ao=y>.5?1.12:y<-.5?.75:1;
      colours.setXYZ(i,ao,ao,ao);
    }
    geometry.setAttribute('color',colours);
  }
  const geometryData=new Float32Array(crowns.length*4),windBase=new Float32Array(crowns.length);
  for(const [i,{x,z,base,top,anchor}] of crowns.entries()){
    const start=i*4,height=Math.max(.01,top-base);
    geometryData[start]=x;geometryData[start+1]=z;
    geometryData[start+2]=base;geometryData[start+3]=1/height;
    windBase[i]=clamp((anchor-base)/height,0,1);
  }
  geometry.setAttribute('instanceCrown',new THREE.InstancedBufferAttribute(geometryData,4));
  geometry.setAttribute('instanceCrownWindBase',new THREE.InstancedBufferAttribute(windBase,1));
}

export function createCanopyFoliage({ motionPreference, canopyShadeContrast = 0, sunDirection } = {}) {
  const uniforms = {
    uCrownOrigin: { value: new THREE.Vector2() },
    uCrownClock: { value: 0 },
    uCrownBreeze: { value: 0 },
    uCrownSunFleck: { value: 1 },
    uCrownWetness: { value: 0 },
    uCrownBlueRim: { value: 0 },
    uCrownShadowDeepen: { value: 0 },
    uCrownShade: { value: new THREE.Vector3() },
    uCrownMiddle: { value: new THREE.Vector3() },
    uCrownTop: { value: new THREE.Vector3() },
    [CANOPY_SHADE_CONTRAST_UNIFORM]: { value: clamp(finiteOr(Number(canopyShadeContrast), 0), 0, 1) },
    [CANOPY_SUN_DIRECTION_UNIFORM]: { value: canopyNormalizeSunDir(sunDirection) },
    uSeasonEvergreen: { value: new THREE.Vector3(...NEUTRAL_EVERGREEN) },
    uSeasonDeciduous: { value: new THREE.Vector3(...NEUTRAL_DECIDUOUS) },
    uSeasonDeciduousShare: { value: 0 },
    uSeasonFlush: { value: 0 },
    uSeasonOldLeaf: { value: 0 },
    uSeasonBloom: { value: new THREE.Vector3(...NEUTRAL_BLOOM) },
    uSeasonBloomAmount: { value: 0 },
  };
  const bindings = new Map();
  const toneTarget = new THREE.Vector3();

  function apply(material) {
    if (bindings.has(material)) return;
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
    const vertexColors = material.vertexColors;
    material.vertexColors = true;
    const baseKey = key === THREE.Material.prototype.customProgramCacheKey ? compile.toString() : null;
    material.customProgramCacheKey = function () {
      return (baseKey ?? key.call(this)) + '-city-crown-v3';
    };
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
        attribute vec4 instanceCrown;
        attribute float instanceCrownWindBase;
        uniform vec2 uCrownOrigin;
        uniform float uCrownClock, uCrownBreeze;
        varying float vCrownHeight;
        varying vec2 vCrownWorldXZ;
        varying vec2 vCrownAnchor;
        varying vec3 vCrownWorldNormal;
        varying vec3 vCrownLocalPos;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        vec2 crownWorld = (modelMatrix * vec4(instanceCrown.x, 0.0, instanceCrown.y, 1.0)).xz + uCrownOrigin;
        vec3 crownLocalPos = (instanceMatrix * vec4(transformed, 1.0)).xyz;
        vec2 leafWorldXZ = (modelMatrix * vec4(crownLocalPos.x, 0.0, crownLocalPos.z, 1.0)).xz + uCrownOrigin;
        float crownY = crownLocalPos.y;
        float crownHeight = clamp((crownY - instanceCrown.z) * instanceCrown.w, 0.0, 1.0);
        float crownWeight = smoothstep(instanceCrownWindBase, max(1.0, instanceCrownWindBase + 0.01), crownHeight);
        vCrownHeight = crownHeight;
        vCrownWorldXZ = leafWorldXZ;
        vCrownAnchor = crownWorld;
        vCrownLocalPos = transformed;
        vec3 crownLocalNormal = objectNormal;
        #ifdef USE_INSTANCING
          crownLocalNormal = mat3(instanceMatrix) * crownLocalNormal;
        #endif
        vCrownWorldNormal = normalize(mat3(modelMatrix) * crownLocalNormal);
        if (uCrownBreeze > 0.0) {
          float gustPhase = dot(crownWorld, vec2(0.019, -0.023)) - uCrownClock * 0.5;
          float gustEnvelope = 0.72 + 0.28 * sin(gustPhase);
          float primaryWave = sin(dot(crownWorld, vec2(0.067, 0.048)) + uCrownClock);
          float secondaryWave = 0.34 * sin(dot(leafWorldXZ, vec2(0.19, -0.14)) + 3.0 * uCrownClock + crownHeight * 1.4);
          float bend = (primaryWave + secondaryWave) * gustEnvelope;
          float crossPrimary = sin(dot(crownWorld, vec2(-0.031, 0.079)) + 2.0 * uCrownClock);
          float crossSecondary = 0.30 * cos(dot(leafWorldXZ, vec2(-0.15, 0.21)) + 2.0 * uCrownClock - crownHeight * 1.1);
          float crossBend = (crossPrimary + crossSecondary) * gustEnvelope;
          vec2 offset = vec2(0.75 * bend, 0.55 * crossBend) * (uCrownBreeze * crownWeight);
          mvPosition.xyz += mat3(viewMatrix) * vec3(offset.x, 0.0, offset.y);
          gl_Position = projectionMatrix * mvPosition;
        }`);
      // The directional shadow pass and lookup coordinates use the rest pose,
      // so throttled shadow maps stay coherent while the visible crown bends.
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
        uniform vec3 uCrownShade, uCrownMiddle, uCrownTop;
        uniform float uCrownSunFleck, uCrownWetness;
        uniform float uCrownBlueRim, uCrownShadowDeepen;
        uniform vec3 uSeasonEvergreen, uSeasonDeciduous, uSeasonBloom;
        uniform float uSeasonDeciduousShare, uSeasonFlush, uSeasonOldLeaf, uSeasonBloomAmount;
        uniform float uCrownShadeContrast;
        uniform vec3 uCrownSunDir;
        varying float vCrownHeight;
        varying vec2 vCrownWorldXZ;
        varying vec2 vCrownAnchor;
        varying vec3 vCrownWorldNormal;
        varying vec3 vCrownLocalPos;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 crownColour = mix(uCrownShade, uCrownMiddle, smoothstep(.23, .43, vCrownHeight));
        crownColour = mix(crownColour, uCrownTop, smoothstep(.60, .80, vCrownHeight));
        float fleckWaveA = sin(vCrownWorldXZ.x * 0.73 + vCrownWorldXZ.y * 0.59 + vCrownHeight * 2.4);
        float fleckWaveB = cos(vCrownWorldXZ.x * 1.37 - vCrownWorldXZ.y * 1.13 - vCrownHeight * 1.7);
        float sunFleck = smoothstep(0.18, 0.88, 0.5 + 0.28 * fleckWaveA + 0.22 * fleckWaveB);
        float sunFleckMask = smoothstep(0.12, 0.85, vCrownHeight);
        float sunFleckDelta = mix(-0.08, 0.14, sunFleck) * sunFleckMask * uCrownSunFleck;
        float wetDarken = 0.20 * uCrownWetness;
        float leafMod = clamp(1.0 + sunFleckDelta - wetDarken, 0.78, 1.18);
        float wetSheen = uCrownWetness * 0.14 * smoothstep(0.45, 0.98, vCrownHeight) * (0.6 + 0.4 * sunFleck);
        crownColour = crownColour * leafMod + vec3(0.06, 0.08, 0.09) * wetSheen;
        // 24-solar-term crown palette. Deterministic per-crown hash splits
        // evergreen camphor from deciduous sycamore/ginkgo (stylised estimate).
        // All terms vanish at neutral uniforms: evergreen = 1, masks = 0.
        float seasonHash = fract(sin(dot(vCrownAnchor, vec2(127.1, 311.7))) * 43758.5453123);
        float seasonPick = fract(sin(dot(vCrownAnchor, vec2(269.5, 183.3))) * 43758.5453123);
        float deciduousActive = step(0.000001, uSeasonDeciduousShare) * step(seasonHash, uSeasonDeciduousShare);
        vec3 deciduousTint = mix(uSeasonDeciduous * vec3(1.05, 1.0, 0.86), uSeasonDeciduous, seasonPick);
        crownColour *= mix(uSeasonEvergreen, deciduousTint, deciduousActive);
        float seasonFlushMask = smoothstep(0.60, 0.88, vCrownHeight) * uSeasonFlush;
        crownColour = mix(crownColour, crownColour * vec3(1.18, 1.28, 1.05), seasonFlushMask);
        float oldLeafNoise = 0.5 + 0.28 * fleckWaveA + 0.22 * fleckWaveB;
        float oldLeafSpot = smoothstep(0.72, 0.80, oldLeafNoise) * (1.0 - deciduousActive) * uSeasonOldLeaf;
        crownColour = mix(crownColour, vec3(0.78, 0.42, 0.16), oldLeafSpot);
        float bloomWaveA = sin(vCrownWorldXZ.x * 4.3 + vCrownWorldXZ.y * 3.7 + vCrownHeight * 11.0);
        float bloomWaveB = cos(vCrownWorldXZ.x * 6.1 - vCrownWorldXZ.y * 5.3 - vCrownHeight * 9.0);
        float bloomNoise = 0.5 + 0.26 * bloomWaveA + 0.24 * bloomWaveB;
        float bloomLayer = smoothstep(0.24, 0.44, vCrownHeight) * (1.0 - smoothstep(0.66, 0.86, vCrownHeight));
        float bloomSpot = clamp(smoothstep(0.78, 0.86, bloomNoise) * bloomLayer * uSeasonBloomAmount, 0.0, 1.0);
        crownColour = mix(crownColour, uSeasonBloom, bloomSpot);
        // Voxel crown shade: sun-direction N·L quantised into 3 tiers plus a
        // per-voxel crevice AO seam from instance-local box coordinates.
        // uCrownShadeContrast = 0 leaves crownShadeGain at exactly 1.0 while
        // a subtle baseline voxel relief & foliage grain prevent flat blocks.
        float crownSunNL = clamp(dot(normalize(vCrownWorldNormal), normalize(uCrownSunDir)), -1.0, 1.0);
        float crownSunTier = floor(clamp(crownSunNL * 0.5 + 0.5, 0.0, 0.9999) * 3.0) - 1.0;
        float crownSeamXZ = max(smoothstep(0.34, 0.5, abs(vCrownLocalPos.x)), smoothstep(0.34, 0.5, abs(vCrownLocalPos.z)));
        float crownSeam = max(crownSeamXZ, 1.0 - smoothstep(-0.5, -0.1, vCrownLocalPos.y));
        float crownShadeGain = clamp(1.0 + uCrownShadeContrast * (crownSunTier * 0.14 - crownSeam * 0.12), 0.6, 1.25);
        float baseVoxelGrad = mix(clamp(1.0 + crownSunNL * 0.085 - crownSeam * 0.055, 0.86, 1.10), 1.0, clamp(uCrownShadeContrast * 2.0, 0.0, 1.0));
        vec2 foliageCell = floor(vCrownWorldXZ * 4.0 + vec2(floor(vCrownHeight * 6.0) * 1.7));
        float foliageGrain = mix(0.95, 1.06, fract(sin(dot(foliageCell, vec2(41.3, 289.1))) * 43758.5453));
        crownColour *= crownShadeGain * baseVoxelGrad * foliageGrain;
        float blueRimMask = smoothstep(0.45, 0.96, vCrownHeight) * clamp(uCrownBlueRim, 0.0, 1.0);
        crownColour = mix(crownColour, crownColour * vec3(0.76, 0.88, 1.18) + vec3(0.04, 0.08, 0.16), blueRimMask * 0.65);
        float shadowDeepenMask = (1.0 - smoothstep(0.12, 0.62, vCrownHeight)) * clamp(uCrownShadowDeepen, 0.0, 1.0);
        crownColour *= (1.0 - shadowDeepenMask * 0.45);
        diffuseColor.rgb *= crownColour;`);
    };
    material.needsUpdate = true;
    // Release references even when a material is kept externally after world disposal.
    bindings.set(material, () => {
      material.onBeforeCompile = compile;
      material.customProgramCacheKey = key;
      material.vertexColors = vertexColors;
      material.needsUpdate = true;
    });
  }

  return {
    apply,
    update(dt) {
      if (Number.isFinite(dt)) {
        const prev = finiteOr(uniforms.uCrownClock.value, 0);
        uniforms.uCrownClock.value = (prev + clamp(dt, 0, .1) * 1.15) % CLOCK_WRAP;
      }
    },
    sync({ originX = 0, originZ = 0, time, weather, blend, reducedMotion = false, wetness, sunFleck, hour } = {}) {
      const a = (Object.hasOwn(LIGHT, blend?.a) ? LIGHT[blend.a] : null)
        ?? (Object.hasOwn(LIGHT, time) ? LIGHT[time] : null)
        ?? LIGHT.day;
      const b = (Object.hasOwn(LIGHT, blend?.b) ? LIGHT[blend.b] : null) ?? a;
      const t = Number.isFinite(blend?.weight) ? clamp(blend.weight, 0, 1) : 0;
      uniforms.uCrownOrigin.value.set(finiteOr(originX, 0), finiteOr(originZ, 0));
      uniforms.uCrownShade.value.fromArray(a).lerp(toneTarget.fromArray(b), t);
      uniforms.uCrownMiddle.value.fromArray(a, 3).lerp(toneTarget.fromArray(b, 3), t);
      uniforms.uCrownTop.value.fromArray(a, 6).lerp(toneTarget.fromArray(b, 6), t);
      const isReduced = Boolean(reducedMotion || motionPreference?.matches);
      const rawBreeze = isReduced
        ? 0
        : (Object.hasOwn(BREEZE, weather) ? BREEZE[weather] : BREEZE.clear);
      if (Number.isFinite(hour)) {
        const blueTint = evaluateCanopyBlueHourTint(hour, weather, isReduced);
        uniforms.uCrownBlueRim.value = blueTint.skyRimGain;
        uniforms.uCrownShadowDeepen.value = blueTint.shadowDeepen;
        uniforms.uCrownBreeze.value = finiteOr(rawBreeze * blueTint.breezeScale, 0);
      } else {
        uniforms.uCrownBlueRim.value = 0;
        uniforms.uCrownShadowDeepen.value = 0;
        uniforms.uCrownBreeze.value = finiteOr(rawBreeze, BREEZE.clear);
      }
      const fleckA = Object.hasOwn(TIME_FLECK, blend?.a)
        ? TIME_FLECK[blend.a]
        : (Object.hasOwn(TIME_FLECK, time) ? TIME_FLECK[time] : TIME_FLECK.day);
      const fleckB = Object.hasOwn(TIME_FLECK, blend?.b) ? TIME_FLECK[blend.b] : fleckA;
      const weatherFleck = Object.hasOwn(WEATHER_FLECK, weather) ? WEATHER_FLECK[weather] : WEATHER_FLECK.clear;
      const derivedSunFleck = (fleckA + (fleckB - fleckA) * t) * weatherFleck;
      uniforms.uCrownSunFleck.value = clamp(
        Number.isFinite(sunFleck) ? sunFleck : finiteOr(derivedSunFleck, TIME_FLECK.day * WEATHER_FLECK.clear),
        0,
        1,
      );
      const defaultWetness = Object.hasOwn(WETNESS, weather) ? WETNESS[weather] : WETNESS.clear;
      uniforms.uCrownWetness.value = clamp(
        Number.isFinite(wetness) ? wetness : finiteOr(defaultWetness, WETNESS.clear),
        0,
        1,
      );
    },
    // Writes only the uniforms whose values changed; neutral/empty payloads
    // restore the baseline appearance. Input is the sampleCanopySeason result.
    setSeason(payload) {
      const p = payload && typeof payload === 'object' ? payload : null;
      const writeVec = (uniform, values, fallback) => {
        const [r, g, b] = seasonColour(values, fallback);
        const v = uniform.value;
        if (v.x !== r || v.y !== g || v.z !== b) v.set(r, g, b);
      };
      const writeNumber = (uniform, value, fallback = 0) => {
        const next = seasonClamp01(value, fallback);
        if (uniform.value !== next) uniform.value = next;
      };
      writeVec(uniforms.uSeasonEvergreen, p?.evergreen, NEUTRAL_EVERGREEN);
      writeVec(uniforms.uSeasonDeciduous, p?.deciduous, NEUTRAL_DECIDUOUS);
      writeNumber(uniforms.uSeasonDeciduousShare, p?.deciduousShare);
      writeNumber(uniforms.uSeasonFlush, p?.flush);
      writeNumber(uniforms.uSeasonOldLeaf, p?.oldLeaf);
      writeVec(uniforms.uSeasonBloom, p?.bloom, NEUTRAL_BLOOM);
      writeNumber(uniforms.uSeasonBloomAmount, p?.bloomAmount);
    },
    // Runtime controls for the voxel crown shade (WP-A8). Default contrast 0
    // keeps the shading multiplier at 1.0; setSunDirection accepts a vector,
    // [x,y,z], or (x,y,z) and normalises to a unit vector.
    setShadeContrast(value) {
      const next = clamp(finiteOr(Number(value), 0), 0, 1);
      if (uniforms[CANOPY_SHADE_CONTRAST_UNIFORM].value !== next) {
        uniforms[CANOPY_SHADE_CONTRAST_UNIFORM].value = next;
      }
      return uniforms[CANOPY_SHADE_CONTRAST_UNIFORM].value;
    },
    setSunDirection(a, b, c) {
      const next = canopyNormalizeSunDir(
        (a && typeof a === 'object' && !Array.isArray(a)) ? a : [a, b, c],
      );
      uniforms[CANOPY_SUN_DIRECTION_UNIFORM].value.copy(next);
      return uniforms[CANOPY_SUN_DIRECTION_UNIFORM].value;
    },
    dispose() {
      for (const restore of bindings.values()) restore();
      bindings.clear();
    },
  };
}

// Generic material patch for instanced box foliage (WP-A8), used by the
// hillside understory layer. Applies the same sun-direction 3-tier voxel
// shade + per-voxel crevice AO seam as createCanopyFoliage's crown shader.
// Only call when contrast > 0; callers keep the default-0 path untouched.
export function applyCanopyVoxelShade(material, {
  contrast = 0,
  sunDirection,
  cacheKeySuffix = CANOPY_SHADE_KEY_SUFFIX,
} = {}) {
  if (!material || typeof material !== 'object') {
    throw new TypeError('Three.js Material instance is required');
  }
  const existing = material.userData?.canopyVoxelShadeHandle;
  if (existing?.applied) {
    existing.setContrast(contrast);
    if (sunDirection !== undefined) existing.setSunDirection(sunDirection);
    return existing;
  }
  const uniforms = {
    uCanopyShadeContrast: { value: clamp(finiteOr(Number(contrast), 0), 0, 1) },
    uCanopySunDir: { value: canopyNormalizeSunDir(sunDirection) },
  };
  const origCompile = material.onBeforeCompile;
  const origCacheKey = material.customProgramCacheKey;
  const hasCustomCompile = typeof origCompile === 'function'
    && origCompile !== THREE.Material.prototype.onBeforeCompile;
  const hasCustomCacheKey = typeof origCacheKey === 'function'
    && origCacheKey !== THREE.Material.prototype.customProgramCacheKey;

  const handle = {
    applied: true,
    uniforms,
    origCompile,
    origCacheKey: hasCustomCacheKey ? origCacheKey : null,
    origCompileKey: hasCustomCompile ? origCompile.toString() : '',
    setContrast(value) {
      uniforms.uCanopyShadeContrast.value = clamp(finiteOr(Number(value), 0), 0, 1);
      return uniforms.uCanopyShadeContrast.value;
    },
    setSunDirection(a, b, c) {
      const next = canopyNormalizeSunDir(
        (a && typeof a === 'object' && !Array.isArray(a)) ? a : [a, b, c],
      );
      uniforms.uCanopySunDir.value.copy(next);
      return uniforms.uCanopySunDir.value;
    },
    restore() {
      material.onBeforeCompile = origCompile;
      material.customProgramCacheKey = origCacheKey;
      delete material.userData.canopyVoxelShadeHandle;
      material.needsUpdate = true;
    },
  };

  material.onBeforeCompile = function onBeforeCompileCanopyVoxelShade(shader, renderer) {
    if (typeof origCompile === 'function') origCompile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    if (shader.vertexShader.includes('vCanopyVoxelNormal')) return;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vCanopyVoxelNormal;
        varying vec3 vCanopyVoxelLocal;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vCanopyVoxelLocal = transformed;
        vec3 canopyVoxelNormal = objectNormal;
        #ifdef USE_INSTANCING
          canopyVoxelNormal = mat3(instanceMatrix) * canopyVoxelNormal;
        #endif
        vCanopyVoxelNormal = normalize(mat3(modelMatrix) * canopyVoxelNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uCanopyShadeContrast;
        uniform vec3 uCanopySunDir;
        varying vec3 vCanopyVoxelNormal;
        varying vec3 vCanopyVoxelLocal;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        // Sun-direction 3-tier voxel shade + per-voxel crevice AO seam.
        float canopySunNL = clamp(dot(normalize(vCanopyVoxelNormal), normalize(uCanopySunDir)), -1.0, 1.0);
        float canopySunTier = floor(clamp(canopySunNL * 0.5 + 0.5, 0.0, 0.9999) * 3.0) - 1.0;
        float canopySeamXZ = max(smoothstep(0.34, 0.5, abs(vCanopyVoxelLocal.x)), smoothstep(0.34, 0.5, abs(vCanopyVoxelLocal.z)));
        float canopySeam = max(canopySeamXZ, 1.0 - smoothstep(-0.5, -0.1, vCanopyVoxelLocal.y));
        float canopyShadeGain = clamp(1.0 + uCanopyShadeContrast * (canopySunTier * 0.14 - canopySeam * 0.12), 0.6, 1.25);
        diffuseColor.rgb *= canopyShadeGain;`);
  };

  material.customProgramCacheKey = function customProgramCacheKeyCanopyVoxelShade() {
    let base = '';
    if (handle.origCacheKey) base = String(handle.origCacheKey.call(this) ?? '');
    else if (handle.origCompileKey) base = handle.origCompileKey;
    return base ? `${base}${cacheKeySuffix}` : `canopy-voxel-shade-v1`;
  };

  material.userData = { ...(material.userData ?? {}), canopyVoxelShadeHandle: handle };
  material.needsUpdate = true;
  return handle;
}
