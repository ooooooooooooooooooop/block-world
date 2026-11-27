import * as THREE from 'three';
import { CITY_LIGHTING, setCelestialDirection, sampleCitySkyGLSL } from './city-lighting.mjs';

const TWO_PI = Math.PI * 2;
const WATER_SHADER_VERSION = 1;

// Pure shoreline intersection helper: half-open Z interval crossing, sorted ascending by X.
export function shoreCrossingsAtZ(lines, z) {
  const crossings = [];
  for (const line of lines ?? []) {
    if (!Array.isArray(line) || line.length < 2) continue;
    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1];
      const b = line[i];
      const z0 = Number(a[1]);
      const z1 = Number(b[1]);
      if ((z0 <= z && z1 > z) || (z1 <= z && z0 > z)) {
        const t = (z - z0) / (z1 - z0);
        crossings.push(Number(a[0]) + (Number(b[0]) - Number(a[0])) * t);
      }
    }
  }
  return crossings.sort((u, v) => u - v);
}

// 8 real Xiangjiang (relation/8727387) shoreline crossings at z=128 and z=384
// computed via shoreCrossingsAtZ from data/chunks/-5_0.json and -4_0.json.
export const XIANGJIANG_BANK_ANCHORS = Object.freeze([
  Object.freeze([-4732.949551858722, 128]),
  Object.freeze([-4327.130034709148, 128]),
  Object.freeze([-4118.610891525844, 128]),
  Object.freeze([-3647.466634373367, 128]),
  Object.freeze([-4774.230326837973, 384]),
  Object.freeze([-4375.742016427648, 384]),
  Object.freeze([-4153.009491507166, 384]),
  Object.freeze([-3666.933725631799, 384]),
]);

export const WATER_PALETTE = Object.freeze({
  day: Object.freeze({ shallow: 0x4b9b9a, deep: 0x245a70, glintStrength: 0.23, glintPower: 72.0, bankStrength: 0.0 }),
  sunset: Object.freeze({ shallow: 0x477f8c, deep: 0x304858, glintStrength: 0.40, glintPower: 40.0, bankStrength: 0.0 }),
  night: Object.freeze({ shallow: 0x233d5b, deep: 0x12283f, glintStrength: 0.10, glintPower: 60.0, bankStrength: 0.18 }),
});

export const WATER_QUALITY_CONFIG = Object.freeze({
  low: Object.freeze({ waveLayers: 1, bankLights: false, pixelLayer3: false, shadowMaskGlint: false }),
  medium: Object.freeze({ waveLayers: 2, bankLights: true, pixelLayer3: false, shadowMaskGlint: true }),
  high: Object.freeze({ waveLayers: 3, bankLights: true, pixelLayer3: true, shadowMaskGlint: true }),
});

function replaceExact(source, anchor, replacement, label) {
  if (!source.includes(anchor)) {
    throw new Error(`city-water shader anchor missing: ${label} (${anchor})`);
  }
  return source.replace(anchor, replacement);
}

function buildWaterFragmentHeader(config) {
  return /* glsl */`
varying vec3 vWaterPosition;
uniform float uPhase;
uniform vec2 uWorldOrigin;
uniform vec3 uSunDir;
uniform vec3 uSkyTop;
uniform vec3 uHorizon;
uniform vec3 uSkyBottom;
uniform vec3 uKeyColor;
uniform vec3 uHaloColor;
uniform float uHaloStrength;
uniform float uSunsetBand;
uniform float uNight;
uniform vec3 uWaterShallow;
uniform vec3 uWaterDeep;
uniform float uGlintStrength;
uniform float uGlintPower;
uniform float uBankStrength;
${config.bankLights ? 'uniform vec2 uBankAnchors[8];' : ''}
${sampleCitySkyGLSL}
`;
}

function buildWaterFragmentBody(config) {
  const layer2 = config.waveLayers >= 2 ? /* glsl */`
  vec2 wDir2 = normalize(vec2(-0.44, 0.90));
  float wPhi2 = 6.28318530718 * dot(wPxz, wDir2) / 8.0 - 2.0 * uPhase;
  float wWeight2 = 1.0 - smoothstep(0.25, 0.65, fwidth(wPhi2));
  wSlope += wDir2 * (wWeight2 * 0.034 * cos(wPhi2));
` : '';

  const layer3 = config.waveLayers >= 3 ? /* glsl */`
  vec2 wDir3 = normalize(vec2(0.63, -0.78));
  float wPhi3Cont = 6.28318530718 * dot(wPxz, wDir3) / 3.6 + 3.0 * uPhase;
  float wWeight3 = 1.0 - smoothstep(0.25, 0.65, fwidth(wPhi3Cont));
  ${config.pixelLayer3
    ? `vec2 wPxz3 = mix(wPxz, floor(wPxz / 0.65) * 0.65 + 0.325, 0.20);
  float wPhi3 = 6.28318530718 * dot(wPxz3, wDir3) / 3.6 + 3.0 * uPhase;`
    : 'float wPhi3 = wPhi3Cont;'}
  wSlope += wDir3 * (wWeight3 * 0.016 * cos(wPhi3));
` : '';

  const glintShadowExpr = config.shadowMaskGlint ? 'getShadowMask()' : '1.0';

  const bankLightsBlock = config.bankLights ? /* glsl */`
  if (uBankStrength > 0.001) {
    vec2 wCamXZ = cameraPosition.xz + uWorldOrigin;
    float wCamH = max(cameraPosition.y - vWaterPosition.y, 0.1);
    float wLightH = 7.0;
    vec2 wViewXZ = wPxz - wCamXZ;
    float wViewXZLen = max(length(wViewXZ), 1e-4);
    vec2 wFwd = wViewXZ / wViewXZLen;
    vec2 wSide = vec2(-wFwd.y, wFwd.x);
    float wBankGlow = 0.0;
    for (int i = 0; i < 8; i++) {
      vec2 wAnchor = uBankAnchors[i];
      float wAnchorDist = length(wPxz - wAnchor);
      if (wAnchorDist < 90.0) {
        vec2 wQ = wCamXZ + (wAnchor - wCamXZ) * (wCamH / (wCamH + wLightH));
        vec2 wRel = wPxz - wQ;
        float wAlong = dot(wRel, wFwd);
        float wAcross = dot(wRel, wSide) + dot(wSlope, wSide) * 6.0;
        float wBand = exp(-0.5 * ((wAlong * wAlong) / (24.0 * 24.0) + (wAcross * wAcross) / (3.0 * 3.0)));
        float wDistFade = 1.0 - smoothstep(55.0, 90.0, wAnchorDist);
        wBankGlow = max(wBankGlow, wBand * wDistFade);
      }
    }
    float wBankFogFade = 1.0;
    #if defined( USE_FOG ) && !defined( FOG_EXP2 )
    wBankFogFade = 1.0 - smoothstep(fogNear * 0.65, fogFar * 0.90, vFogDepth);
    #endif
    wColor += vec3(1.0, 0.62, 0.24) * min(wBankGlow * uBankStrength, 0.18) * wBankFogFade;
  }
` : '';

  return /* glsl */`
  {
    vec2 wPxz = vWaterPosition.xz + uWorldOrigin;
    vec3 wViewVec = cameraPosition - vWaterPosition;
    vec3 wV = wViewVec / max(length(wViewVec), 1e-4);

    vec2 wDir1 = normalize(vec2(0.94, 0.34));
    float wPhi1 = 6.28318530718 * dot(wPxz, wDir1) / 19.0 + uPhase;
    float wWeight1 = 1.0 - smoothstep(0.25, 0.65, fwidth(wPhi1));
    vec2 wSlope = wDir1 * (wWeight1 * 0.055 * cos(wPhi1));
    ${layer2}
    ${layer3}

    vec3 wN = normalize(vec3(-wSlope.x, 1.0, -wSlope.y));
    float wNdv = max(dot(wN, wV), 0.0);
    float wDepthBlend = 1.0 - exp(-0.35 / max(wNdv, 0.12));
    vec3 wBase = mix(uWaterShallow, uWaterDeep, wDepthBlend);

    vec3 wLambertLight = outgoingLight / max(diffuse, vec3(1e-4));
    vec3 wLitBase = wBase * wLambertLight;

    float wFresnel = min(0.02 + 0.98 * pow(1.0 - clamp(wNdv, 0.0, 1.0), 5.0), 0.78);
    vec3 wReflDir = reflect(-wV, wN);
    wReflDir.y = max(wReflDir.y, 0.01);
    vec3 wSkyRefl = sampleCitySky(wReflDir, uSunDir, uSkyTop, uHorizon, uSkyBottom, uHaloColor, uHaloStrength, uSunsetBand);
    vec3 wColor = mix(wLitBase, wSkyRefl, wFresnel);

    vec3 wHalf = normalize(wV + uSunDir);
    float wNdl = max(dot(wN, uSunDir), 0.0);
    float wSpec = pow(max(dot(wN, wHalf), 0.0), uGlintPower) * wNdl;
    float wGlintFade = 1.0;
    #if defined( USE_FOG ) && !defined( FOG_EXP2 )
    wGlintFade = 1.0 - smoothstep(fogNear * 0.75, fogFar * 0.92, vFogDepth);
    #endif
    float wGlintShadow = ${glintShadowExpr};
    wColor += uKeyColor * (wSpec * uGlintStrength * wGlintShadow * wGlintFade);

    ${bankLightsBlock}

    outgoingLight = wColor;
  }
`;
}

export function createCityWater({ material, quality = 'medium' } = {}) {
  if (!material) throw new TypeError('createCityWater requires a material');
  let currentQuality = Object.hasOwn(WATER_QUALITY_CONFIG, quality) ? quality : 'medium';
  let config = WATER_QUALITY_CONFIG[currentQuality];
  let mode = 'day';
  let disposed = false;

  const uniforms = {
    uPhase: { value: 0 },
    uWorldOrigin: { value: new THREE.Vector2(0, 0) },
    uSunDir: { value: new THREE.Vector3() },
    uSkyTop: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSkyBottom: { value: new THREE.Color() },
    uKeyColor: { value: new THREE.Color() },
    uHaloColor: { value: new THREE.Color() },
    uHaloStrength: { value: 0 },
    uSunsetBand: { value: 0 },
    uNight: { value: 0 },
    uWaterShallow: { value: new THREE.Color() },
    uWaterDeep: { value: new THREE.Color() },
    uGlintStrength: { value: 0 },
    uGlintPower: { value: 72.0 },
    uBankStrength: { value: 0 },
    uBankAnchors: { value: XIANGJIANG_BANK_ANCHORS.map(([x, z]) => new THREE.Vector2(x, z)) },
  };

  function setTime(value) {
    if (!Object.hasOwn(CITY_LIGHTING, value) || !Object.hasOwn(WATER_PALETTE, value)) return;
    const light = CITY_LIGHTING[value];
    const water = WATER_PALETTE[value];
    mode = value;
    setCelestialDirection(light.azimuthDeg, light.elevationDeg, uniforms.uSunDir.value);
    uniforms.uSkyTop.value.setHex(light.top);
    uniforms.uHorizon.value.setHex(light.horizon);
    uniforms.uSkyBottom.value.setHex(light.bottom);
    uniforms.uKeyColor.value.setHex(light.keyColor);
    uniforms.uHaloColor.value.setHex(light.haloColor);
    uniforms.uHaloStrength.value = light.haloStrength;
    uniforms.uSunsetBand.value = light.sunsetBand;
    uniforms.uNight.value = light.nightWeight;

    uniforms.uWaterShallow.value.setHex(water.shallow);
    uniforms.uWaterDeep.value.setHex(water.deep);
    uniforms.uGlintStrength.value = water.glintStrength;
    uniforms.uGlintPower.value = water.glintPower;
    uniforms.uBankStrength.value = water.bankStrength;
  }

  function setQuality(nextQuality) {
    if (!Object.hasOwn(WATER_QUALITY_CONFIG, nextQuality) || nextQuality === currentQuality) return;
    currentQuality = nextQuality;
    config = WATER_QUALITY_CONFIG[currentQuality];
    material.needsUpdate = true;
  }

  function advance(dt = 0) {
    const step = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    uniforms.uPhase.value = (uniforms.uPhase.value + step * 0.65) % TWO_PI;
  }

  function syncOrigin(x = 0, z = 0) {
    uniforms.uWorldOrigin.value.set(Number(x) || 0, Number(z) || 0);
  }

  material.customProgramCacheKey = () =>
    `city-water-v${WATER_SHADER_VERSION}-w${config.waveLayers}-b${config.bankLights ? 1 : 0}-p${config.pixelLayer3 ? 1 : 0}-s${config.shadowMaskGlint ? 1 : 0}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = replaceExact(
      shader.vertexShader,
      '#include <common>',
      '#include <common>\nvarying vec3 vWaterPosition;',
      'vertex common',
    );
    shader.vertexShader = replaceExact(
      shader.vertexShader,
      '#include <project_vertex>',
      '#include <project_vertex>\nvWaterPosition = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
      'vertex project_vertex',
    );

    shader.fragmentShader = replaceExact(
      shader.fragmentShader,
      '#include <common>',
      `#include <common>\n${buildWaterFragmentHeader(config)}`,
      'fragment common',
    );
    if (config.shadowMaskGlint) {
      shader.fragmentShader = replaceExact(
        shader.fragmentShader,
        '#include <shadowmap_pars_fragment>',
        '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>',
        'fragment shadowmap_pars_fragment',
      );
    }
    shader.fragmentShader = replaceExact(
      shader.fragmentShader,
      '#include <opaque_fragment>',
      `${buildWaterFragmentBody(config)}\n#include <opaque_fragment>`,
      'fragment opaque_fragment',
    );
  };

  setTime(mode);

  function dispose() {
    if (disposed) return;
    disposed = true;
    material.dispose();
  }

  return {
    material,
    uniforms,
    setTime,
    setQuality,
    advance,
    syncOrigin,
    dispose,
    evidence: () => ({
      version: WATER_SHADER_VERSION,
      mode,
      quality: currentQuality,
      ...config,
      phase: uniforms.uPhase.value,
      origin: [uniforms.uWorldOrigin.value.x, uniforms.uWorldOrigin.value.y],
    }),
  };
}
