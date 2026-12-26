import * as THREE from 'three';
import { CITY_LIGHTING, resolveCityLighting, setCelestialDirection, sampleCitySkyGLSL } from './city-lighting.mjs';
import {RIVER_BOAT_MODELS} from './river-boats.mjs';

const TWO_PI = Math.PI * 2;
const WATER_SHADER_VERSION = 6;
const ARCH_RIBBON_LIMIT = 32;
const BANK_SEGMENT_LIMIT = 40;
export const WATER_WAKE_LIMIT = 8;
const HULL_PARTS = RIVER_BOAT_MODELS[0].filter(part => part[0] === 0);

function segmentDistanceSq(x,z,[a,b]) {
  const dx=b[0]-a[0], dz=b[1]-a[1];
  const t=THREE.MathUtils.clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz || 1),0,1);
  return (x-a[0]-t*dx)**2+(z-a[1]-t*dz)**2;
}

// Simplify only the source bank lines. Clipped water polygon edges would
// create bright seams at chunk joins and across the mouths of tributaries.
export function sourceBankSegments(lines, tolerance=0.35) {
  const segments=[];
  for (const line of lines ?? []) {
    if (line.length < 2) continue;
    const pending=[[0,line.length-1]];
    while (pending.length) {
      const [start,end]=pending.pop(), segment=[line[start],line[end]];
      let split=-1, max=tolerance*tolerance;
      for (let i=start+1;i<end;i++) {
        const distance=segmentDistanceSq(...line[i],segment);
        if (distance>max) { max=distance; split=i; }
      }
      if (split>=0) pending.push([split,end],[start,split]);
      else if (segment[0][0]!==segment[1][0] || segment[0][1]!==segment[1][1]) segments.push(segment);
    }
  }
  return segments;
}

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

// Crossings of shipped data/chunks Xiangjiang water (relation/8727387) shoreLines
// at each 144 m Z row, rounded to 0.1 mm. shoreLines exclude artificial chunk edges.
// These are geometric shoreline samples, not surveyed lamp positions.
export const XIANGJIANG_BANK_ANCHORS = Object.freeze([
  [-8928, -5000.9079, -4048.1731, -3904.6624, -3466.9504],
  [-8784, -4925.1827, -3344.4461],
  [-8640, -4846.2965, -3323.0265],
  [-8496, -4748.5356, -3734.5334, -3618.4762, -3338.5353],
  [-8352, -4673.0268, -3331.1299],
  [-8208, -4614.1234, -3314.2133],
  [-8064, -4561.5324, -3295.485],
  [-7920, -4502.0232, -3259.0913],
  [-7776, -4401.2281, -3215.2509],
  [-7632, -4328.9559, -3173.7763],
  [-7488, -4298.3303, -3134.1586],
  [-7344, -4271.8334, -3088.9436],
  [-7200, -4230.0303, -3046.5273],
  [-7056, -4171.2363, -3006.8551],
  [-6912, -4138.6668, -2969.4654],
  [-6768, -4107.4683, -2932.0757],
  [-6624, -4076.2698, -2892.7789],
  [-6480, -4070.319, -2853.0212],
  [-6336, -4068.9173, -2814.1228],
  [-6192, -4054.1769, -2780.531],
  [-6048, -4020.838, -2745.2483],
  [-5904, -4015.6685, -2705.9984],
  [-5760, -4009.8375, -2663.5177],
  [-5616, -3979.3415, -2665.0572],
  [-5472, -3995.1089, -2664.9622],
  [-5328, -3962.6137, -2673.302],
  [-5184, -3975.6899, -2704.7746],
  [-5040, -3961.7558, -2737.4477],
  [-4896, -3947.7906, -2764.1922],
  [-4752, -3955.4454, -2789.9999],
  [-4608, -3950.7922, -2818.8568],
  [-4464, -3954.9609, -2847.4674],
  [-4320, -3969.2711, -2877.3062],
  [-4176, -3975.5253, -2905.8614],
  [-4032, -3967.3238, -2928.8279],
  [-3888, -3959.1223, -2940.9529],
  [-3744, -3946.0317, -2975.8219],
  [-3600, -3969.1968, -2968.3934],
  [-3456, -3992.098, -2979.5835],
  [-3312, -4005.6329, -2993.8975],
  [-3168, -4029.6638, -3007.6135],
  [-3024, -4068.5706, -3011.8771],
  [-2880, -4107.0083, -3030.9229],
  [-2736, -4141.8561, -3922.8505, -3782.205, -3051.5831],
  [-2592, -4180.6033, -3975.0904, -3783.2773, -3075.7286],
  [-2448, -4223.639, -4018.4341, -3783.4163, -3101.9148],
  [-2304, -4269.2756, -4065.1619, -3781.9665, -3120.2254],
  [-2160, -4314.8704, -4109.4496, -3785.5581, -3146.6228],
  [-2016, -4359.607, -4135.5647, -3785.903, -3171.5829],
  [-1872, -4404.3436, -4157.4283, -3795.9099, -3212.5891],
  [-1728, -4468.3194, -4181.2801, -3812.2432, -3251.3914],
  [-1584, -4519.3449, -4203.2843, -3838.5734, -3295.4206],
  [-1440, -4555.7091, -4219.0482, -3891.0665, -3336.2838],
  [-1296, -4559.8068, -4233.327, -3975.3967, -3374.1042],
  [-1152, -4579.5772, -4239.5997, -4073.3397, -3961.2665, -3850.4917, -3411.0976],
  [-1008, -4600.3838, -4045.9403, -3868.8529, -3448.0911],
  [-864, -4612.3478, -4110.5944, -3887.2143, -3484.6573],
  [-720, -4612.0271, -4164.6426, -3905.5756, -3503.4623],
  [-576, -4615.8547, -4189.167, -3926.3142, -3532.8482],
  [-432, -4642.6795, -4221.7266, -3965.3738, -3562.6535],
  [-288, -4673.0319, -4236.8012, -4007.6511, -3593.8004],
  [-144, -4699.2607, -4270.5174, -4050.0794, -3622.6196],
  [0, -4724.343, -4301.5662, -4094.5607, -3637.697],
  [144, -4734.9635, -4332.7446, -4120.3984, -3648.6459],
  [288, -4753.6948, -4369.9828, -4146.3961, -3659.4838],
  [432, -4780.2978, -4385.0875, -4161.0503, -3670.6587],
  [576, -4798.5002, -4396.2972, -4186.4229, -3661.0654],
  [720, -4816.7026, -4386.2774, -4202.8422, -3645.731],
  [864, -4834.9051, -4379.9105, -4207.0212, -3630.3966],
  [1008, -4850.126, -4755.6965, -4707.9265, -4376.7514, -4214.9711, -3621.608],
  [1152, -4875.9413, -4797.8289, -4708.3269, -4384.7096, -4215.0629, -3618.772],
  [1296, -4915.3724, -4841.851, -4735.4152, -4397.433, -4219.1449, -3632.9496],
  [1440, -4956.5306, -4885.873, -4723.2478, -4406.1006, -4231.4112, -3639.8422],
  [1584, -4988.699, -4932.3434, -4743.0755, -4413.5339, -4230.961, -3648.9867],
  [1728, -5009.3684, -4947.2438, -4756.8701, -4425.2614, -4233.448, -3661.7571],
  [1872, -5027.4707, -4984.6485, -4932.7206, -4909.9788, -4872.6071, -4436.931, -4239.8739, -3683.6882],
  [2016, -5025.511, -5021.4709, -4991.1586, -4975.7565, -4862.2763, -4444.9408, -4244.8239, -3697.3467],
  [2160, -4900.6616, -4452.9504, -4249.2565, -3709.1107],
  [2304, -4911.3117, -4463.7053, -4255.3889, -3720.7049],
  [2448, -4922.3307, -4475.0452, -4258.3457, -3736.5051],
  [2592, -4890.7231, -4485.8761, -4265.2365, -3754.725],
  [2736, -4871.42, -4498.3986, -4276.6932, -3772.0074],
  [2880, -4867.9688, -4513.2114, -4286.7835, -3798.6413],
  [3024, -4845.6161, -4518.8766, -4302.6342, -3831.9742],
  [3168, -4847.8526, -4516.6144, -4325.3903, -3864.6291],
  [3312, -4842.966, -4502.0694, -4350.3736, -3892.7526],
  [3456, -4837.2922, -4481.7655, -4394.9608, -3921.8425],
  [3600, -4839.6047, -3966.8687],
  [3744, -4961.7338, -4009.7617],
  [3888, -4873.1088, -4037.8457],
  [4032, -4883.3031, -4065.065],
  [4176, -4907.6815, -4092.2842],
  [4320, -4927.2763, -4120.8021],
  [4464, -4955.8141, -4161.1351],
  [4608, -4953.3723, -4213.5412],
  [4752, -5153.904, -5091.249, -4962.6917, -4244.5795],
  [4896, -4971.3669, -4276.2834],
  [5040, -4985.6072, -4327.0471],
  [5184, -5006.1723, -4357.5613],
  [5328, -5012.9788, -4376.3097],
  [5472, -5014.504, -4364.9654],
  [5616, -5019.6954, -4377.0264],
  [5760, -5029.5065, -4402.5419],
  [5904, -5065.725, -4428.4716],
  [6048, -5155.5323, -4454.9489],
  [6192, -5179.5026, -4473.5699],
  [6336, -5196.0771, -4503.5978],
  [6480, -5200.4452, -4539.5073],
  [6624, -5212.9946, -4496.6157],
  [6768, -5211.7908, -4485.7322],
  [6912, -5208.3001, -4493.996],
  [7056, -5208.8094, -4498.0894],
  [7200, -5271.6546, -5234.9605, -5174.902, -4466.8457],
  [7344, -5297.8974, -5256.5036, -5176.2711, -4435.8721],
  [7488, -5313.7576, -5269.1543, -5158.5531, -4400.8589],
  [7632, -5326.8062, -5289.6663, -5152.5289, -4373.3598],
  [7776, -5334.9025, -5297.8857, -5161.5734, -4405.6183],
  [7920, -5307.3043, -5275.231, -5177.091, -4422.7318],
  [8064, -4443.0531],
  [8208, -5345.8197, -4459.1657],
  [8352, -4491.5209],
  [8496, -5328.8512, -4525.6235],
  [8640, -4548.642],
  [8784, -4602.7024],
].flatMap(([z, ...xs]) => xs.map((x) => Object.freeze([x, z]))));

const XIANGJIANG_BANK_COUNT = XIANGJIANG_BANK_ANCHORS.length;
const XIANGJIANG_BANK_X = new Float64Array(XIANGJIANG_BANK_COUNT);
const XIANGJIANG_BANK_Z = new Float64Array(XIANGJIANG_BANK_COUNT);
for (let i = 0; i < XIANGJIANG_BANK_COUNT; i += 1) {
  XIANGJIANG_BANK_X[i] = XIANGJIANG_BANK_ANCHORS[i][0];
  XIANGJIANG_BANK_Z[i] = XIANGJIANG_BANK_ANCHORS[i][1];
}

export const BANK_ANCHOR_COUNT = 32;
export const LOCAL_RIPPLE_LIMIT = 12;
const BANK_VIEW_DISTANCE = 1450;
const BANK_VIEW_DISTANCE_SQ = BANK_VIEW_DISTANCE * BANK_VIEW_DISTANCE;
const BANK_VIEW_FADE = 180;
const LOW_SHORE_ANCHOR_COUNT = 8;
const SOURCE_BANK_MAX_DIST_SQ = 520 * 520;
const ARCH_REFLECTION_MAX_DIST_SQ = 1400 * 1400;
const SURFACE_SYNC_MOVE_SQ = 0.25;

export const WATER_PALETTE = Object.freeze({
  morning: Object.freeze({ shallow: 0x68beb4, deep: 0x205b6d, glintStrength: 0.46, glintPower: 220.0, bankStrength: 0.0 }),
  day: Object.freeze({ shallow: 0x49c3c9, deep: 0x1d7f93, glintStrength: 0.34, glintPower: 200.0, bankStrength: 0.0 }),
  sunset: Object.freeze({ shallow: 0x477f8c, deep: 0x304858, glintStrength: 0.32, glintPower: 105.0, bankStrength: 0.0 }),
  night: Object.freeze({ shallow: 0x233d5b, deep: 0x12283f, glintStrength: 0.08, glintPower: 120.0, bankStrength: 0.18 }),
});

export const WATER_QUALITY_CONFIG = Object.freeze({
  low: Object.freeze({ waveLayers: 1, bankLights: false, pixelLayer3: false, shadowMaskGlint: false, glintScale: 1.0, reflBoost: 0.0 }),
  medium: Object.freeze({ waveLayers: 2, bankLights: true, pixelLayer3: false, shadowMaskGlint: true, glintScale: 1.24, reflBoost: 0.12 }),
  high: Object.freeze({ waveLayers: 3, bankLights: true, pixelLayer3: true, shadowMaskGlint: true, glintScale: 1.0, reflBoost: 0.0 }),
  ultra: Object.freeze({ waveLayers: 3, bankLights: true, pixelLayer3: true, shadowMaskGlint: true, glintScale: 1.0, reflBoost: 0.0 }),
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
uniform float uCityRainNight;
uniform vec3 uWaterShallow;
uniform vec3 uWaterDeep;
uniform float uGlintStrength;
uniform float uGlintPower;
uniform float uQualityGlintScale;
uniform float uQualityReflBoost;
uniform float uBankStrength;
uniform int uSourceBankCount;
uniform vec4 uSourceBanks[${BANK_SEGMENT_LIMIT}];
uniform int uWakeCount;
uniform vec4 uBoatWakes[${WATER_WAKE_LIMIT}];
uniform sampler2D uPlanarTexture;
uniform mat4 uPlanarMatrix;
uniform float uPlanarEnabled, uPlanarHeight;
${config.waveLayers >= 3 ? 'uniform float uWaterSSR;' : ''}
uniform vec2 uBankAnchors[${config.bankLights ? BANK_ANCHOR_COUNT : LOW_SHORE_ANCHOR_COUNT}];
uniform float uBankWeights[${config.bankLights ? BANK_ANCHOR_COUNT : LOW_SHORE_ANCHOR_COUNT}];
${config.bankLights ? `uniform int uArchRibbonCount;
uniform vec4 uArchSegments[${ARCH_RIBBON_LIMIT}];
uniform vec3 uArchProfile[${ARCH_RIBBON_LIMIT}];
uniform vec3 uArchColor;
uniform float uArchIntensity;` : ''}
${sampleCitySkyGLSL}
`;
}

function buildWaterFragmentBody(config) {
  const layer2 = config.waveLayers >= 2 ? /* glsl */`
  vec2 wDir2 = normalize(vec2(-0.52, 0.85));
  float wPhi2 = dot(wWarped, wDir2) * 2.27 - 2.0 * uPhase;
  float wWeight2 = 1.0 - smoothstep(0.25, 0.65, fwidth(wPhi2));
  wSlope += wDir2 * (wWeight2 * 0.017 * cos(wPhi2));
` : '';

  const layer3 = config.waveLayers >= 3 ? /* glsl */`
  vec2 wDir3 = normalize(vec2(0.63, 0.78));
  float wPhi3Cont = dot(wWarped, wDir3) * 3.85 + 3.0 * uPhase;
  float wWeight3 = 1.0 - smoothstep(0.25, 0.65, fwidth(wPhi3Cont));
  ${config.pixelLayer3
    ? `vec2 wPxz3 = mix(wPxz, floor(wPxz / 0.65) * 0.65 + 0.325, 0.20);
  float wPhi3 = wPhi3Cont + dot(wPxz3 - wPxz, wDir3) * 1.75;`
    : 'float wPhi3 = wPhi3Cont;'}
  wSlope += wDir3 * (wWeight3 * 0.011 * cos(wPhi3));
` : '';

  const glintShadowExpr = config.shadowMaskGlint ? 'getShadowMask()' : '1.0';

  const bankLightsBlock = config.bankLights ? /* glsl */`
  vec3 wBankGlow = vec3(0.0);
  if (uBankStrength <= 0.001) {
    for (int i = 0; i < ${BANK_ANCHOR_COUNT}; i++) {
      float wViewFade = uBankWeights[i];
      if (wViewFade <= 0.0) continue;
      vec2 wAnchorDelta = wPxz - uBankAnchors[i];
      float wAnchorDistSq = dot(wAnchorDelta, wAnchorDelta);
      if (wAnchorDistSq >= 95.0 * 95.0) continue;
      wShoreBlend = max(wShoreBlend, wViewFade * (1.0 - smoothstep(20.0 * 20.0, 95.0 * 95.0, wAnchorDistSq)));
    }
  } else {
    vec2 wCamXZ = cameraPosition.xz + uWorldOrigin;
    float wCamH = max(cameraPosition.y - vWaterPosition.y, 0.1);
    vec2 wViewXZ = wPxz - wCamXZ;
    float wViewXZLen = max(length(wViewXZ), 1e-4);
    vec2 wFwd = wViewXZ / wViewXZLen;
    vec2 wSide = vec2(-wFwd.y, wFwd.x);
    float wReflectionCenter = clamp(wCamH / (wCamH + 7.0), 0.48, 0.92);
    for (int i = 0; i < ${BANK_ANCHOR_COUNT}; i++) {
      float wViewFade = uBankWeights[i];
      if (wViewFade <= 0.0) continue;
      vec2 wAnchor = uBankAnchors[i];
      vec2 wAnchorDelta = wPxz - wAnchor;
      float wAnchorDistSq = dot(wAnchorDelta, wAnchorDelta);
      if (wAnchorDistSq >= 760.0 * 760.0) continue;
      wShoreBlend = max(wShoreBlend, wViewFade * (1.0 - smoothstep(20.0 * 20.0, 95.0 * 95.0, wAnchorDistSq)));
      vec2 wToAnchor = wAnchor - wCamXZ;
      float wAcross = dot(wToAnchor, wSide);
      if (abs(wAcross) >= 48.0) continue;
      float wAlong = dot(wToAnchor, wFwd);
      if (wAlong <= 0.0) continue;
      float wLength = clamp(wAlong * 0.22, 32.0, 150.0);
      float wWidth = clamp(wAlong * 0.017, 4.0, 15.0);
      vec2 wBandOffset = vec2(
        (wViewXZLen - wAlong * wReflectionCenter) / wLength,
        (wAcross + dot(wSlope, wSide) * 72.0) / wWidth
      );
      float wBand = exp(-0.5 * dot(wBandOffset, wBandOffset));
      float wDistFade = 1.0 - smoothstep(370.0 * 370.0, 760.0 * 760.0, wAnchorDistSq);
      float wSideFade = 1.0 - smoothstep(36.0, 48.0, abs(wAcross));
      float wForwardFade = smoothstep(0.0, 30.0, wAlong);
      float wRipple = 0.62 + 0.38 * cos(dot(wSlope, wFwd) * 31.0 + wViewXZLen * 0.10);
      float wTint = fract(dot(wAnchor, vec2(0.02173, 0.01831)));
      vec3 wWarm = mix(vec3(1.0, 0.49, 0.17), vec3(1.0, 0.84, 0.63), wTint);
      wBankGlow = max(wBankGlow, wWarm * (wBand * wDistFade * wSideFade * wForwardFade * wViewFade * wRipple));
    }
    float wBankFogFade = 1.0;
    #if defined( USE_FOG ) && !defined( FOG_EXP2 )
    wBankFogFade = 1.0 - smoothstep(fogNear * 0.65, fogFar * 0.90, vFogDepth);
    #endif
    wBankGlow *= uBankStrength * smoothstep(0.001, 0.01, uBankStrength) * wBankFogFade;
  }
` : '';

  return /* glsl */`
  {
    vec2 wPxz = vWaterPosition.xz + uWorldOrigin;
    vec3 wViewVec = cameraPosition - vWaterPosition;
    float wViewDist = length(wViewVec);
    vec3 wV = wViewVec / max(wViewDist, 1e-4);

    // Cross-current phase modulation bends crests and breaks up long bands.
    vec2 wWarped = wPxz + 0.65 * sin(vec2(
      dot(wPxz, vec2(0.12, 0.22)) - uPhase,
      dot(wPxz, vec2(-0.19, 0.09)) + 2.0 * uPhase));
    vec2 wDir1 = normalize(vec2(0.94, -0.34));
    float wPhi1 = dot(wWarped, wDir1) * 1.13 + uPhase;
    float wWeight1 = 1.0 - smoothstep(0.25, 0.65, fwidth(wPhi1));
    vec2 wSlope = wDir1 * (wWeight1 * 0.018 * cos(wPhi1));
    ${layer2}
    ${layer3}
    vec2 wMicroDir = normalize(vec2(0.81, 0.59));
    float wMicroPhase = dot(wWarped, wMicroDir) * 5.4 - 4.0 * uPhase;
    float wMicroFade = (1.0 - smoothstep(0.3, 1.1, fwidth(wMicroPhase)))
      * (1.0 - smoothstep(25.0, 120.0, wViewDist));
    wSlope *= 1.0 - smoothstep(75.0, 420.0, wViewDist);

    vec3 wN = normalize(vec3(-wSlope.x, 1.0, -wSlope.y));
    float wNdv = max(dot(wN, wV), 0.0);
    float wShoreBlend = 0.0;
    ${bankLightsBlock}
    ${config.bankLights ? '' : `for (int i = 0; i < ${LOW_SHORE_ANCHOR_COUNT}; i++) {
      vec2 delta = wPxz - uBankAnchors[i];
      wShoreBlend = max(wShoreBlend, uBankWeights[i] * (1.0 - smoothstep(400.0, 9025.0, dot(delta, delta))));
    }`}
    float shoreSq = 10000.0;
    for (int i=0; i<uSourceBankCount; i++) {
      vec4 bank = uSourceBanks[i];
      vec2 segment = bank.zw-bank.xy;
      vec2 offset = wPxz-bank.xy;
      vec2 nearest = offset-segment*clamp(dot(offset,segment)/max(dot(segment,segment),0.0001),0.0,1.0);
      shoreSq = min(shoreSq,dot(nearest,nearest));
      if (shoreSq < 0.04) break;
    }
    float shore = sqrt(shoreSq);
    float wDepthBlend = 1.0 - exp(-mix(0.25,3.7,1.0-wShoreBlend));
    if (shore < 55.0) wDepthBlend = mix(wDepthBlend,1.0-exp(-shore*0.12),1.0-smoothstep(38.0,55.0,shore));
    vec3 wBase = mix(uWaterShallow, uWaterDeep, wDepthBlend);

    vec3 wLambertLight = outgoingLight / max(diffuse, vec3(1e-4));
    vec3 wLitBase = wBase * wLambertLight;

    float wFresnel = min(0.02 + 0.98 * pow(1.0 - clamp(wNdv, 0.0, 1.0), 5.0), 0.78);
    vec3 wReflDir = reflect(-wV, wN);
    wReflDir.y = max(wReflDir.y, 0.01);
    vec3 wSkyRefl = sampleCitySky(wReflDir, uSunDir, uSkyTop, uHorizon, uSkyBottom, uHaloColor, uHaloStrength * 0.42, uSunsetBand, uCityRainNight);
    float planarWeight = 0.0;
    if (uPlanarEnabled > 0.0 && abs(vWaterPosition.y-uPlanarHeight) < 0.12) {
      vec4 projected = uPlanarMatrix * vec4(vWaterPosition,1.0);
      if (projected.w > 0.0) {
        vec2 mirrorUv = projected.xy/projected.w*0.5+0.5 + wSlope*0.16;
        vec2 edge = min(mirrorUv,1.0-mirrorUv);
        planarWeight = smoothstep(0.0,0.045,min(edge.x,edge.y));
        if (planarWeight > 0.0) {
          vec3 planarColor = texture2D(uPlanarTexture,mirrorUv).rgb;
          float planarLuma = dot(planarColor, vec3(0.2126, 0.7152, 0.0722));
          if (planarLuma > 0.52) {
            float compressed = 0.52 + (planarLuma - 0.52) / (1.0 + (planarLuma - 0.52) * 2.2);
            planarColor *= compressed / planarLuma;
          }
          wSkyRefl = mix(wSkyRefl,planarColor,planarWeight);
        }
      }
    }
    float wReflFresnel = min(wFresnel + uQualityReflBoost * (1.0 - clamp(wNdv, 0.0, 1.0)), 0.82);
    vec3 wColor = mix(wLitBase, wSkyRefl, wReflFresnel);
    ${config.waveLayers >= 3 ? 'diffuseColor.a = 1.0 - uWaterSSR * wFresnel * (1.0-planarWeight);' : ''}

    vec3 wHalfVec = wV + uSunDir;
    vec3 wHalf = wHalfVec / max(length(wHalfVec), 1e-4);
    float wNdl = max(dot(wN, uSunDir), 0.0);
    float wAlignment = max(dot(wN, wHalf), 0.0);
    vec2 wSunAcross = vec2(-uSunDir.z, uSunDir.x) / max(length(uSunDir.xz), 0.01);
    float wAcrossError = dot(wHalf.xz - wN.xz, wSunAcross);
    float wStreak = 1.0 - smoothstep(0.012, 0.056, abs(wAcrossError));
    float wSpec = (0.84 * pow(wAlignment, uGlintPower)
      + 0.16 * wStreak * pow(wAlignment, uGlintPower * 0.58)) * wNdl;
    float wGlintFade = 1.0;
    #if defined( USE_FOG ) && !defined( FOG_EXP2 )
    wGlintFade = 1.0 - smoothstep(fogNear * 0.75, fogFar * 0.92, vFogDepth);
    #endif
    float wGlintShadow = ${glintShadowExpr};
    float wChopA = dot(wWarped, vec2(0.16, 0.23)) + uPhase;
    float wChopB = dot(wWarped, vec2(-0.21, 0.13)) - 2.0 * uPhase;
    float wChopFade = 1.0 - smoothstep(0.65, 2.2, max(fwidth(wChopA), fwidth(wChopB)));
    float wChop = mix(0.86, 0.68 + 0.32 * (0.5 + 0.5 * sin(wChopA) * cos(wChopB)), wChopFade);
    float wSparkle = (1.0 + 0.34 * wMicroFade * sin(wMicroPhase)) * wChop;
    float wGlintFresnel = mix(0.34, 1.0, smoothstep(0.04, 0.52, wFresnel));
    float wGlintRaw = wSpec * wSparkle * uGlintStrength * uQualityGlintScale * wGlintFresnel * wGlintShadow * wGlintFade;
    float wGlint = wGlintRaw / (1.0 + wGlintRaw * 2.0);
    wColor += uKeyColor * wGlint;

    ${config.bankLights ? /* glsl */`
    wColor += wBankGlow * (1.0-planarWeight);
    if (uArchIntensity > 0.0) {
      float ribbon = 0.0;
      for (int i = 0; i < uArchRibbonCount; i++) {
        vec4 segment = uArchSegments[i];
        vec3 profile = uArchProfile[i];
        vec2 delta = wPxz - segment.xy;
        vec2 span = segment.zw - segment.xy;
        float spanSq = dot(span, span);
        if (spanSq < 0.001) continue;
        float t = dot(delta, span) / spanSq;
        if (t < 0.0 || t > 1.0) continue;
        vec2 side = vec2(-span.y, span.x) * inversesqrt(spanSq);
        float across = dot(delta, side);
        float width = profile.x;
        if (abs(across) > width * 3.5) continue;
        float phase = mix(profile.y, profile.z, t);
        float arch = pow(max(0.0, sin(3.14159265 * phase)), 0.75);
        float ripple = dot(wSlope, side);
        float band = 1.0 - smoothstep(width * 0.25, width * 3.2, abs(across + ripple * 46.0));
        float shimmer = 0.52 + 0.48 * cos(across * 0.83 + ripple * 64.0 + uPhase * 2.0);
        ribbon = max(ribbon, band * arch * shimmer);
      }
      // Blend towards a bounded warm highlight even when bank lights overlap.
      wColor = mix(wColor, uArchColor, ribbon * uArchIntensity * (1.0-planarWeight));
    }` : ''}

    float shoreWave = 0.23 + 0.10*sin(wMicroPhase + shore*8.0);
    float foam = (1.0-smoothstep(shoreWave,shoreWave+0.72,shore))
               * (0.45+0.42*sin(wPhi1*3.0+uPhase*2.0))
               * (1.0-smoothstep(55.0,245.0,wViewDist));
    float wakeFoam=0.0;
    for (int i=0; i<uWakeCount; i++) {
      vec4 boat=uBoatWakes[i];
      vec2 offset=wPxz-boat.xy;
      float tail=-dot(offset,boat.zw);
      if (tail<0.0 || tail>26.0) continue;
      float side=abs(dot(offset,vec2(-boat.w,boat.z)));
      float arm=1.0-smoothstep(0.13,0.58+tail*0.028,abs(side-(0.55+tail*0.32)));
      float broken=0.62+0.38*cos(tail*2.7-side*3.1+uPhase*6.0);
      wakeFoam=max(wakeFoam,arm*broken*smoothstep(0.0,1.2,tail)*(1.0-smoothstep(7.0,26.0,tail)));
    }
    wColor=mix(wColor,vec3(0.71,0.86,0.88)*mix(1.0,0.24,uNight),max(foam,wakeFoam*0.58));
    outgoingLight = wColor;
  }
`;
}

const RAIN_GRID_PERIOD = 256;
const RAIN_RIPPLE_GLSL = /* glsl */`
uniform float uRainStrength;
uniform float uRainTime;
uniform vec2 uRainOrigin;

vec2 cityRainSlope(vec2 grid) {
  vec2 cell = mod(floor(grid), 256.0);
  vec3 hash = fract(vec3(cell.xyx) * vec3(0.1031, 0.1030, 0.0973));
  hash += dot(hash, hash.yzx + 33.33);
  vec3 random = fract((hash.xxy + hash.yzz) * hash.zyx);
  vec2 delta = fract(grid) - mix(vec2(0.32), vec2(0.68), random.xy);
  float radius = length(delta);
  float age = fract(uRainTime + random.z);
  float offset = radius - age * 0.31;
  float footprint = max(length(fwidth(grid)), 0.001);
  float ring = exp(-abs(offset) * 52.0) * cos(offset * 115.0);
  float fade = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.55, 1.0, age));
  float detail = 1.0 - smoothstep(0.035, 0.15, footprint);
  return delta / max(radius, 0.001) * ring * fade * detail * 0.11;
}
`;

function clampRainNight(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? THREE.MathUtils.clamp(numeric, 0, 1) : 0;
}

function resolveExplicitRainNight(sample, explicitRainNight) {
  if (explicitRainNight !== undefined) {
    return { hasExplicit: true, value: clampRainNight(explicitRainNight) };
  }
  if (sample && typeof sample === 'object') {
    if (Object.hasOwn(sample, 'rainNight') && sample.rainNight !== undefined) {
      return { hasExplicit: true, value: clampRainNight(sample.rainNight) };
    }
    if (Object.hasOwn(sample, 'rainNightWeight') && sample.rainNightWeight !== undefined) {
      return { hasExplicit: true, value: clampRainNight(sample.rainNightWeight) };
    }
  }
  return { hasExplicit: false, value: 0 };
}

export function createCityWater({ material, quality = 'medium', rippleParent = null, dayWaterSaturationScale = 1.0, atmosphereUniforms = null } = {}) {
  if (!material) throw new TypeError('createCityWater requires a material');
  const sharedRainNightUniform = atmosphereUniforms?.uCityRainNight
    && typeof atmosphereUniforms.uCityRainNight === 'object'
    && 'value' in atmosphereUniforms.uCityRainNight
    ? atmosphereUniforms.uCityRainNight
    : null;
  if (sharedRainNightUniform && !Number.isFinite(Number(sharedRainNightUniform.value))) {
    sharedRainNightUniform.value = 0;
  }
  const daySatScale = Number.isFinite(dayWaterSaturationScale) ? THREE.MathUtils.clamp(dayWaterSaturationScale, 0.25, 1.5) : 1.0;
  const satHsl = { h: 0, s: 0, l: 0 };
  function applyDayWaterSaturation(color, nightWeight = 0) {
    if (Math.abs(daySatScale - 1.0) < 1e-4) return;
    const scale = THREE.MathUtils.lerp(daySatScale, 1.0, THREE.MathUtils.clamp(nightWeight, 0, 1));
    color.getHSL(satHsl);
    color.setHSL(satHsl.h, THREE.MathUtils.clamp(satHsl.s * scale, 0, 1), satHsl.l);
  }
  let currentQuality = Object.hasOwn(WATER_QUALITY_CONFIG, quality) ? quality : 'medium';
  let config = WATER_QUALITY_CONFIG[currentQuality];
  let mode = 'day';
  let weather = 'clear';
  let continuous = false;
  const rainLayers = () => currentQuality === 'low' ? 0 : config.waveLayers >= 3 ? 2 : 1;
  let disposed = false;

  const uniforms = {
    uPhase: { value: 0 },
    uRainStrength: { value: 0 },
    uRainTime: { value: 0 },
    uRainOrigin: { value: new THREE.Vector2() },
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
    uCityRainNight: sharedRainNightUniform ?? { value: 0 },
    uWaterShallow: { value: new THREE.Color() },
    uWaterDeep: { value: new THREE.Color() },
    uGlintStrength: { value: 0 },
    uGlintPower: { value: 72.0 },
    uQualityGlintScale: { value: config.glintScale },
    uQualityReflBoost: { value: config.reflBoost },
    uBankStrength: { value: 0 },
    uSourceBankCount: { value: 0 },
    uSourceBanks: { value: Array.from({length:BANK_SEGMENT_LIMIT},()=>new THREE.Vector4()) },
    uWakeCount: { value: 0 },
    uBoatWakes: { value: Array.from({length:WATER_WAKE_LIMIT},()=>new THREE.Vector4()) },
    uPlanarTexture: { value: null },
    uPlanarMatrix: { value: new THREE.Matrix4() },
    uPlanarEnabled: { value: 0 },
    uPlanarHeight: { value: 0 },
    uWaterSSR: { value: 0 },
    uBankAnchors: { value: Array.from({ length: BANK_ANCHOR_COUNT }, () => new THREE.Vector2()) },
    uBankWeights: { value: new Float32Array(BANK_ANCHOR_COUNT) },
    uArchRibbonCount: { value: 0 },
    uArchSegments: { value: Array.from({ length: ARCH_RIBBON_LIMIT }, () => new THREE.Vector4()) },
    uArchProfile: { value: Array.from({ length: ARCH_RIBBON_LIMIT }, () => new THREE.Vector3()) },
    uArchColor: { value: new THREE.Color() },
    uArchIntensity: { value: 0 },
  };
  const waterBlendColor = new THREE.Color();
  const nearestDistances = new Float64Array(BANK_ANCHOR_COUNT + 1);
  const nearestIndices = new Uint16Array(BANK_ANCHOR_COUNT + 1);
  let lastCameraX;
  let lastCameraZ;
  const bankCache=new WeakMap();
  const nearestBankDists = new Float64Array(BANK_SEGMENT_LIMIT);
  const nearestBankSegs = new Array(BANK_SEGMENT_LIMIT);
  const activeBankWaters = [];
  let lastBankWaters = [];
  let lastBankCamX = NaN;
  let lastBankCamZ = NaN;
  let lastBankSourceKey = undefined;
  let lastArchCamX = NaN;
  let lastArchCamZ = NaN;
  let lastArchEntries = [];
  const activeArchEntries = [];
  const hullMatrix=new THREE.Matrix4(), forward=new THREE.Vector3();

  function getCachedBankData(water) {
    let cached = bankCache.get(water);
    if (!cached) {
      const segments = sourceBankSegments(water.shoreLines);
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < segments.length; i += 1) {
        const [[ax, az], [bx, bz]] = segments[i];
        if (ax < minX) minX = ax;
        if (ax > maxX) maxX = ax;
        if (bx < minX) minX = bx;
        if (bx > maxX) maxX = bx;
        if (az < minZ) minZ = az;
        if (az > maxZ) maxZ = az;
        if (bz < minZ) minZ = bz;
        if (bz > maxZ) maxZ = bz;
      }
      cached = { segments, minX, maxX, minZ, maxZ };
      bankCache.set(water, cached);
    }
    return cached;
  }

  function syncSurfaceDetails(entries, cameraX, cameraZ, hulls, sourceKey) {
    activeBankWaters.length = 0;
    for (const entry of entries) {
      if (!entry.group?.visible) continue;
      for (const water of entry.water ?? []) {
        if (water.sourceKey !== sourceKey || !water.shoreLines?.length) continue;
        activeBankWaters.push(water);
      }
    }
    let bankUnchanged = sourceKey === lastBankSourceKey
      && activeBankWaters.length === lastBankWaters.length
      && Number.isFinite(lastBankCamX)
      && (cameraX - lastBankCamX) ** 2 + (cameraZ - lastBankCamZ) ** 2 < SURFACE_SYNC_MOVE_SQ;
    if (bankUnchanged) {
      for (let i = 0; i < activeBankWaters.length; i += 1) {
        if (activeBankWaters[i] !== lastBankWaters[i]) {
          bankUnchanged = false;
          break;
        }
      }
    }
    if (!bankUnchanged) {
      lastBankCamX = cameraX;
      lastBankCamZ = cameraZ;
      lastBankSourceKey = sourceKey;
      lastBankWaters.length = activeBankWaters.length;
      for (let i = 0; i < activeBankWaters.length; i += 1) lastBankWaters[i] = activeBankWaters[i];

      let count = 0;
      let worstDist = SOURCE_BANK_MAX_DIST_SQ;
      for (let w = 0; w < activeBankWaters.length; w += 1) {
        const { segments, minX, maxX, minZ, maxZ } = getCachedBankData(activeBankWaters[w]);
        if (!segments.length) continue;
        const dxBox = cameraX < minX ? minX - cameraX : (cameraX > maxX ? cameraX - maxX : 0);
        const dzBox = cameraZ < minZ ? minZ - cameraZ : (cameraZ > maxZ ? cameraZ - maxZ : 0);
        if (dxBox * dxBox + dzBox * dzBox >= worstDist) continue;
        for (let s = 0; s < segments.length; s += 1) {
          const segment = segments[s];
          const distance = segmentDistanceSq(cameraX, cameraZ, segment);
          if (distance >= worstDist) continue;
          let slot = count < BANK_SEGMENT_LIMIT ? count++ : BANK_SEGMENT_LIMIT - 1;
          while (slot > 0 && distance < nearestBankDists[slot - 1]) {
            nearestBankDists[slot] = nearestBankDists[slot - 1];
            nearestBankSegs[slot] = nearestBankSegs[slot - 1];
            slot -= 1;
          }
          nearestBankDists[slot] = distance;
          nearestBankSegs[slot] = segment;
          if (count === BANK_SEGMENT_LIMIT) worstDist = nearestBankDists[BANK_SEGMENT_LIMIT - 1];
        }
      }
      uniforms.uSourceBankCount.value = count;
      for (let i = 0; i < count; i += 1) {
        const [a, b] = nearestBankSegs[i];
        uniforms.uSourceBanks.value[i].set(a[0], a[1], b[0], b[1]);
      }
    }
    const wakeCount=hulls?.visible && currentQuality!=='low'
      ? Math.min(WATER_WAKE_LIMIT,Math.floor(hulls.count/HULL_PARTS.length)) : 0;
    uniforms.uWakeCount.value=wakeCount;
    // Read the first rendered hull part of each boat. Its local +Z is the
    // forward axis and its back edge gives the stern without resampling routes.
    if (wakeCount) hulls.updateWorldMatrix(true,false);
    for (let i=0;i<wakeCount;i++) {
      hulls.getMatrixAt(i*HULL_PARTS.length,hullMatrix);
      hullMatrix.premultiply(hulls.matrixWorld);
      const e=hullMatrix.elements;
      forward.set(e[8],0,e[10]).normalize();
      uniforms.uBoatWakes.value[i].set(e[12]-0.5*e[8]+uniforms.uWorldOrigin.value.x,
        e[14]-0.5*e[10]+uniforms.uWorldOrigin.value.y,forward.x,forward.z);
    }
  }

  // Bounded local ripple pool using one shared ring geometry and one instanced mesh.
  // Idle draw call count is strictly 0 (count = 0, visible = false).
  const rippleGeometry = new THREE.RingGeometry(0.76, 1.0, 20);
  rippleGeometry.rotateX(-Math.PI / 2);
  const rippleMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const rippleMesh = new THREE.InstancedMesh(rippleGeometry, rippleMaterial, LOCAL_RIPPLE_LIMIT);
  rippleMesh.name = 'city-water-local-ripples';
  rippleMesh.frustumCulled = false;
  rippleMesh.count = 0;
  rippleMesh.visible = false;
  rippleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (rippleParent?.add) rippleParent.add(rippleMesh);
  const rippleScratch = new THREE.Object3D();
  const rippleColor = new THREE.Color();
  const activeRipples = [];

  function syncRipples() {
    if (disposed || activeRipples.length === 0) {
      rippleMesh.count = 0;
      rippleMesh.visible = false;
      return;
    }
    const ox = uniforms.uWorldOrigin.value.x;
    const oz = uniforms.uWorldOrigin.value.y;
    for (let i = 0; i < activeRipples.length; i += 1) {
      const r = activeRipples[i];
      const t = Math.max(0, Math.min(1, r.age / r.duration));
      const ease = 1 - (1 - t) * (1 - t);
      const radius = r.minRadius + (r.maxRadius - r.minRadius) * ease;
      const fade = (1 - t) * r.strength;
      rippleScratch.position.set(r.worldX - ox, r.y + 0.025, r.worldZ - oz);
      rippleScratch.rotation.set(0, 0, 0);
      rippleScratch.scale.set(radius, 1, radius);
      rippleScratch.updateMatrix();
      rippleMesh.setMatrixAt(i, rippleScratch.matrix);
      rippleColor.setHex(r.baseColor).multiplyScalar(0.35 + 0.65 * fade);
      rippleMesh.setColorAt(i, rippleColor);
    }
    rippleMesh.count = activeRipples.length;
    rippleMesh.visible = true;
    rippleMesh.instanceMatrix.needsUpdate = true;
    if (rippleMesh.instanceColor) rippleMesh.instanceColor.needsUpdate = true;
  }

  function emitRipple({
    x,
    y = 0,
    z,
    minRadius = 0.16,
    maxRadius = 1.45,
    duration = 0.9,
    strength = 1,
    color = 0xd1f1e7,
  } = {}) {
    if (disposed) return false;
    const worldX = Number(x);
    const worldZ = Number(z);
    if (!Number.isFinite(worldX) || !Number.isFinite(worldZ)) return false;
    const safeMin = Math.max(0.05, Number.isFinite(Number(minRadius)) ? Number(minRadius) : 0.16);
    const safeMax = Math.max(safeMin + 0.05, Number.isFinite(Number(maxRadius)) ? Number(maxRadius) : 1.45);
    const safeDuration = Math.max(0.1, Number.isFinite(Number(duration)) ? Number(duration) : 0.9);
    const safeStrength = Math.max(0.05, Math.min(1, Number.isFinite(Number(strength)) ? Number(strength) : 1));
    if (activeRipples.length >= LOCAL_RIPPLE_LIMIT) activeRipples.shift();
    activeRipples.push({
      worldX,
      y: Number.isFinite(Number(y)) ? Number(y) : 0,
      worldZ,
      minRadius: safeMin,
      maxRadius: safeMax,
      duration: safeDuration,
      age: 0,
      strength: safeStrength,
      baseColor: Number.isFinite(Number(color)) ? Number(color) : 0xd1f1e7,
    });
    syncRipples();
    return true;
  }

  function clearRipples() {
    activeRipples.length = 0;
    syncRipples();
  }

  function attachRipples(parent) {
    if (disposed) return false;
    rippleMesh.removeFromParent();
    if (parent?.add) parent.add(rippleMesh);
    return true;
  }

  function getRippleState() {
    return {
      active: activeRipples.length,
      capacity: LOCAL_RIPPLE_LIMIT,
      visible: rippleMesh.visible,
      drawCalls: rippleMesh.visible && rippleMesh.count > 0 ? 1 : 0,
      origin: [uniforms.uWorldOrigin.value.x, uniforms.uWorldOrigin.value.y],
    };
  }

  function setTime(value, nextWeather = 'clear', rainNightWeight) {
    if (!Object.hasOwn(CITY_LIGHTING, value) || !Object.hasOwn(WATER_PALETTE, value)) return;
    const before = rainLayers();
    continuous = false;
    weather = nextWeather;
    if (rainLayers() !== before) material.needsUpdate = true;
    uniforms.uRainStrength.value = weather === 'rain' ? 1 : 0;
    const light = resolveCityLighting(value, weather);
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
    if (rainNightWeight !== undefined) {
      uniforms.uCityRainNight.value = clampRainNight(rainNightWeight);
    } else if (!sharedRainNightUniform) {
      uniforms.uCityRainNight.value = weather === 'rain' ? clampRainNight(light.nightWeight) : 0;
    }

    uniforms.uWaterShallow.value.setHex(water.shallow);
    uniforms.uWaterDeep.value.setHex(water.deep);
    applyDayWaterSaturation(uniforms.uWaterShallow.value, light.nightWeight);
    applyDayWaterSaturation(uniforms.uWaterDeep.value, light.nightWeight);
    uniforms.uGlintStrength.value = water.glintStrength;
    uniforms.uGlintPower.value = water.glintPower;
    uniforms.uBankStrength.value = water.bankStrength;
  }

  function setLightingSample(sample, rainNightWeight) {
    const before = rainLayers();
    continuous = true;
    mode = sample.time;
    weather = sample.weather;
    if (rainLayers() !== before) material.needsUpdate = true;
    uniforms.uRainStrength.value = weather === 'rain' ? 1 : 0;

    const light = sample.palette;
    setCelestialDirection(light.azimuthDeg, light.elevationDeg, uniforms.uSunDir.value);
    for (const [uniform, name] of [['uSkyTop','top'],['uHorizon','horizon'],['uSkyBottom','bottom'],
      ['uKeyColor','keyColor'],['uHaloColor','haloColor']]) uniforms[uniform].value.copy(light[name]);
    uniforms.uHaloStrength.value = light.haloStrength;
    uniforms.uSunsetBand.value = light.sunsetBand;
    uniforms.uNight.value = light.nightWeight;
    const explicitRainNight = resolveExplicitRainNight(sample, rainNightWeight);
    if (explicitRainNight.hasExplicit) {
      uniforms.uCityRainNight.value = explicitRainNight.value;
    } else if (!sharedRainNightUniform) {
      uniforms.uCityRainNight.value = weather === 'rain' ? clampRainNight(light.nightWeight) : 0;
    }

    const {a,b,weight} = sample.pmrem;
    // PMREM intentionally folds morning into day. The river has its own
    // morning anchor and follows the same smooth time interpolation.
    const hour=sample.hour;
    const morning=Number.isFinite(hour)&&hour>=5.5&&hour<12;
    const x = morning ? WATER_PALETTE[hour<8.5?'sunset':'morning'] : WATER_PALETTE[a];
    const y = morning ? WATER_PALETTE[hour<8.5?'morning':'day'] : WATER_PALETTE[b];
    uniforms.uWaterShallow.value.setHex(x.shallow).lerp(waterBlendColor.setHex(y.shallow),weight);
    uniforms.uWaterDeep.value.setHex(x.deep).lerp(waterBlendColor.setHex(y.deep),weight);
    applyDayWaterSaturation(uniforms.uWaterShallow.value, light.nightWeight);
    applyDayWaterSaturation(uniforms.uWaterDeep.value, light.nightWeight);
    uniforms.uGlintStrength.value = THREE.MathUtils.lerp(x.glintStrength,y.glintStrength,weight)
      * sample.keyScale * (weather==='rain'?.42:weather==='mist'?.72:1);
    uniforms.uGlintPower.value = THREE.MathUtils.lerp(x.glintPower,y.glintPower,weight);
    uniforms.uBankStrength.value = THREE.MathUtils.lerp(x.bankStrength,y.bankStrength,weight);
  }

  function setQuality(nextQuality) {
    if (!Object.hasOwn(WATER_QUALITY_CONFIG, nextQuality) || nextQuality === currentQuality) return;
    currentQuality = nextQuality;
    config = WATER_QUALITY_CONFIG[currentQuality];
    uniforms.uQualityGlintScale.value = config.glintScale;
    uniforms.uQualityReflBoost.value = config.reflBoost;
    if (!config.bankLights) syncArchReflections(null);
    material.needsUpdate = true;
  }

  function syncArchReflections(light, entries, cameraX, cameraZ) {
    const intensity = config.bankLights ? Math.min(0.72, light?.emissiveIntensity ?? 0) : 0;
    if (intensity <= 0) {
      uniforms.uArchIntensity.value = 0;
      uniforms.uArchRibbonCount.value = 0;
      lastArchEntries.length = 0;
      return;
    }
    activeArchEntries.length = 0;
    for (const entry of entries ?? []) {
      if (entry.archReflectionSegments?.length) activeArchEntries.push(entry.archReflectionSegments);
    }
    let unchanged = activeArchEntries.length === lastArchEntries.length
      && Number.isFinite(lastArchCamX)
      && (cameraX - lastArchCamX) ** 2 + (cameraZ - lastArchCamZ) ** 2 < SURFACE_SYNC_MOVE_SQ;
    if (unchanged) {
      for (let i = 0; i < activeArchEntries.length; i += 1) {
        if (activeArchEntries[i] !== lastArchEntries[i]) {
          unchanged = false;
          break;
        }
      }
    }
    if (unchanged) {
      if (uniforms.uArchRibbonCount.value > 0) {
        uniforms.uArchColor.value.copy(light.emissive);
        uniforms.uArchIntensity.value = intensity;
      }
      return;
    }
    lastArchCamX = cameraX;
    lastArchCamZ = cameraZ;
    lastArchEntries.length = activeArchEntries.length;
    for (let i = 0; i < activeArchEntries.length; i += 1) lastArchEntries[i] = activeArchEntries[i];

    uniforms.uArchIntensity.value = 0;
    uniforms.uArchRibbonCount.value = 0;
    let count = 0;
    for (let e = 0; e < activeArchEntries.length; e += 1) {
      const segments = activeArchEntries[e];
      for (let s = 0; s < segments.length; s += 1) {
        const { start, end, width, from, to } = segments[s];
        const dx = start.x - cameraX;
        const dz = start.z - cameraZ;
        if (dx * dx + dz * dz > ARCH_REFLECTION_MAX_DIST_SQ) continue;
        uniforms.uArchSegments.value[count].set(start.x, start.z, end.x, end.z);
        uniforms.uArchProfile.value[count].set(width, from, to);
        if (++count === ARCH_RIBBON_LIMIT) break;
      }
      if (count === ARCH_RIBBON_LIMIT) break;
    }
    if (!count) return;
    uniforms.uArchColor.value.copy(light.emissive);
    uniforms.uArchRibbonCount.value = count;
    uniforms.uArchIntensity.value = intensity;
  }

  function advance(dt = 0) {
    const step = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    uniforms.uPhase.value = (uniforms.uPhase.value + step * 0.65) % TWO_PI;
    uniforms.uRainTime.value = (uniforms.uRainTime.value + step * 1.4) % 1;
    if (!disposed && activeRipples.length > 0) {
      for (let i = activeRipples.length - 1; i >= 0; i -= 1) {
        activeRipples[i].age += step;
        if (activeRipples[i].age >= activeRipples[i].duration) {
          activeRipples.splice(i, 1);
        }
      }
      syncRipples();
    }
  }

  function syncOrigin(x = 0, z = 0, cameraX, cameraZ) {
    const originX = Number(x);
    const originZ = Number(z);
    uniforms.uWorldOrigin.value.set(Number.isFinite(originX) ? originX : 0, Number.isFinite(originZ) ? originZ : 0);
    uniforms.uRainOrigin.value.set(
      uniforms.uWorldOrigin.value.x % RAIN_GRID_PERIOD,
      uniforms.uWorldOrigin.value.y % RAIN_GRID_PERIOD,
    );
    if (activeRipples.length > 0) syncRipples();
    const viewX = Number.isFinite(cameraX) ? cameraX : uniforms.uWorldOrigin.value.x;
    const viewZ = Number.isFinite(cameraZ) ? cameraZ : uniforms.uWorldOrigin.value.y;
    if (viewX === lastCameraX && viewZ === lastCameraZ) return;
    lastCameraX = viewX;
    lastCameraZ = viewZ;

    nearestDistances.fill(Infinity);
    // XIANGJIANG_BANK_Z is non-decreasing; binary search near viewZ and expand
    // outward so far Z rows prune early while preserving the exact top-K set.
    let lo = 0, hi = XIANGJIANG_BANK_COUNT;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (XIANGJIANG_BANK_Z[mid] < viewZ) lo = mid + 1;
      else hi = mid;
    }
    const considerAnchor = (i) => {
      const dx = XIANGJIANG_BANK_X[i] - viewX;
      const dz = XIANGJIANG_BANK_Z[i] - viewZ;
      const distanceSq = dx * dx + dz * dz;
      let slot = BANK_ANCHOR_COUNT;
      if (distanceSq >= nearestDistances[slot]) return;
      while (slot > 0 && (distanceSq < nearestDistances[slot - 1]
        || (distanceSq === nearestDistances[slot - 1] && i < nearestIndices[slot - 1]))) {
        nearestDistances[slot] = nearestDistances[slot - 1];
        nearestIndices[slot] = nearestIndices[slot - 1];
        slot -= 1;
      }
      nearestDistances[slot] = distanceSq;
      nearestIndices[slot] = i;
    };
    let left = lo - 1;
    let right = lo;
    while (left >= 0 || right < XIANGJIANG_BANK_COUNT) {
      const worst = nearestDistances[BANK_ANCHOR_COUNT];
      const leftDz = left >= 0 ? viewZ - XIANGJIANG_BANK_Z[left] : Infinity;
      const rightDz = right < XIANGJIANG_BANK_COUNT ? XIANGJIANG_BANK_Z[right] - viewZ : Infinity;
      if (leftDz * leftDz >= worst && rightDz * rightDz >= worst) break;
      if (leftDz <= rightDz) {
        considerAnchor(left);
        left -= 1;
      } else {
        considerAnchor(right);
        right += 1;
      }
    }

    // At a nearest-set swap, the two tied anchors reach zero weight.
    const cutoff = Math.min(BANK_VIEW_DISTANCE, Math.sqrt(nearestDistances[BANK_ANCHOR_COUNT]));
    const cutoffSq = cutoff * cutoff;
    for (let i = 0; i < BANK_ANCHOR_COUNT; i += 1) {
      const idx = nearestIndices[i];
      uniforms.uBankAnchors.value[i].set(XIANGJIANG_BANK_X[idx], XIANGJIANG_BANK_Z[idx]);
      const distSq = nearestDistances[i];
      if (distSq >= cutoffSq || distSq >= BANK_VIEW_DISTANCE_SQ) {
        uniforms.uBankWeights.value[i] = 0;
        continue;
      }
      const fade = Math.max(0, Math.min(1, (cutoff - Math.sqrt(distSq)) / BANK_VIEW_FADE));
      uniforms.uBankWeights.value[i] = fade * fade * (3 - 2 * fade);
    }
  }

  material.customProgramCacheKey = () =>
    `city-water-v${WATER_SHADER_VERSION}-w${config.waveLayers}-b${config.bankLights ? 1 : 0}-p${config.pixelLayer3 ? 1 : 0}-s${config.shadowMaskGlint ? 1 : 0}${rainLayers() ? `-r${rainLayers()}` : ''}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const ripples = rainLayers();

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
      `#include <common>\n${buildWaterFragmentHeader(config)}${ripples ? RAIN_RIPPLE_GLSL : ''}`,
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
    let body = buildWaterFragmentBody(config);
    if (ripples) {
      const normal = 'vec3 wN = normalize';
      const slope = ripples === 2
        ? '0.7 * (cityRainSlope(wRainGrid) + cityRainSlope(wRainGrid + vec2(73.5, 109.5)))'
        : 'cityRainSlope(wRainGrid)';
      body = replaceExact(body, normal, `vec2 wRainGrid = vWaterPosition.xz + uRainOrigin;
    if (uRainStrength > 0.0) wSlope += uRainStrength * ${slope};
    ${normal}`, 'rain slope');
    }
    shader.fragmentShader = replaceExact(
      shader.fragmentShader,
      '#include <opaque_fragment>',
      `${body}\n#include <opaque_fragment>${config.waveLayers >= 3 ? '\ngl_FragColor.a = diffuseColor.a;' : ''}`,
      'fragment opaque_fragment',
    );
  };

  setTime(mode);
  syncOrigin();

  function dispose() {
    if (disposed) return;
    disposed = true;
    activeRipples.length = 0;
    rippleMesh.count = 0;
    rippleMesh.visible = false;
    rippleMesh.removeFromParent();
    rippleMesh.dispose();
    rippleGeometry.dispose();
    rippleMaterial.dispose();
    material.dispose();
  }

  return {
    material,
    uniforms,
    rippleMesh,
    setTime,
    setLightingSample,
    setQuality,
    advance,
    syncOrigin,
    syncSurfaceDetails,
    syncArchReflections,
    emitRipple,
    clearRipples,
    attachRipples,
    getRippleState,
    dispose,
    evidence: () => ({
      version: WATER_SHADER_VERSION,
      mode,
      quality: currentQuality,
      weather,
      rainLayers: rainLayers(),
      ...config,
      phase: uniforms.uPhase.value,
      origin: [uniforms.uWorldOrigin.value.x, uniforms.uWorldOrigin.value.y],
      ripples: getRippleState(),
    }),
  };
}
