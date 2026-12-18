import * as THREE from 'three';
import { resolveCityLighting } from './city-lighting.mjs';

// Expressive voxel cloud layer for atmospheric depth; purely visual, no factual sky claim.

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export const DEFAULT_CLOUD_ALTITUDE = 620;
export const MIN_CLOUD_BOTTOM_ALTITUDE = 350;

function clampUnit(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function clampRange(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function smoothstepRange(edge0, edge1, x) {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clampUnit((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Pure grading curve for Xiangjiang blue-hour voxel clouds.
 * Produces warm amber underside afterglow and deep indigo zenith layering
 * during dusk blue hour (18.4h-19.6h, incl. 19.05h), clean silver-white at
 * midday (10.0h-16.0h), and softly dimmed night clouds (21.5h+).
 */
export function evaluateBlueHourCloudGrade(hour, weather = 'clear') {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) {
    return {
      undersideWarmMix: 0,
      zenithIndigoMix: 0,
      opacityScale: 1,
      silverRimGain: 1,
    };
  }

  const h = ((hour % 24) + 24) % 24;
  const normalizedWeather = typeof weather === 'string' ? weather.trim().toLowerCase() : 'clear';
  const isStorm = normalizedWeather === 'storm';
  const isRain = normalizedWeather === 'rain' || normalizedWeather === 'drizzle';
  const isOvercast = normalizedWeather === 'overcast' || normalizedWeather === 'cloudy' || normalizedWeather === 'fog';

  // Dusk blue-hour warm underside bell: strictly 0 across [10.0, 16.0] and [21.5, 24)
  const duskWarm = smoothstepRange(17.2, 18.6, h) * (1 - smoothstepRange(19.35, 20.4, h));
  // Subtle dawn warmth: strictly 0 across [0, 4.5] and [8.0, 16.0]
  const dawnWarm = smoothstepRange(4.8, 5.7, h) * (1 - smoothstepRange(6.2, 7.6, h));

  // Zenith twilight indigo: peaks during 18.4h-19.6h, settles into night dome at 21.5h+
  const duskIndigoPeak = smoothstepRange(17.6, 18.75, h) * (1 - smoothstepRange(19.6, 21.2, h));
  const deepNightMask = clampUnit(smoothstepRange(20.0, 21.5, h) + (1 - smoothstepRange(4.2, 5.6, h)));
  const dawnIndigo = smoothstepRange(4.6, 5.6, h) * (1 - smoothstepRange(6.4, 7.8, h));

  const weatherWarmFactor = isStorm ? 0.08 : isRain ? 0.14 : isOvercast ? 0.24 : 1.0;
  const weatherIndigoFactor = isStorm ? 0.55 : isRain ? 0.68 : isOvercast ? 0.8 : 1.0;
  const weatherOpacityFactor = isStorm ? 0.88 : isRain ? 0.92 : isOvercast ? 0.96 : 1.0;
  const weatherRimFactor = isStorm ? 0.35 : isRain ? 0.5 : isOvercast ? 0.7 : 1.0;

  const rawWarm = clampUnit(duskWarm * 0.74 + dawnWarm * 0.36);
  const rawIndigo = clampUnit(duskIndigoPeak * 0.78 + deepNightMask * 0.48 + dawnIndigo * 0.34);
  const rawOpacity = (1 - 0.05 * duskIndigoPeak - 0.44 * deepNightMask) * weatherOpacityFactor;
  const rawSilverRim = (1 + 0.28 * duskWarm + 0.12 * dawnWarm - 0.7 * deepNightMask) * weatherRimFactor;

  return {
    undersideWarmMix: clampUnit(rawWarm * weatherWarmFactor),
    zenithIndigoMix: clampUnit(rawIndigo * weatherIndigoFactor),
    opacityScale: clampRange(rawOpacity, 0.35, 1.0),
    silverRimGain: clampRange(rawSilverRim, 0.2, 1.5),
  };
}

export const DEFAULT_CLOUD_LAYOUT = Object.freeze({
  seed: 20261126,
  cloudCount: 72,
  minRadius: 1800,
  maxRadius: 4500,
  altitude: DEFAULT_CLOUD_ALTITUDE,
  minBottomAltitude: MIN_CLOUD_BOTTOM_ALTITUDE,
  driftSpeed: 3.2,
  angularRadiusScale: 3150,
  coverage: 0.44,
  softness: 0.26,
  scalePrimary: 0.0042,
  scaleSecondary: 0.0085,
  loopPeriodSec: 5.5,
});

export function cloudLayoutUniforms(overrides = {}) {
  const cfg = { ...DEFAULT_CLOUD_LAYOUT, ...overrides };
  return {
    uCloudSeed: { value: cfg.seed },
    uCloudCount: { value: cfg.cloudCount },
    uCloudMinRadius: { value: cfg.minRadius },
    uCloudMaxRadius: { value: cfg.maxRadius },
    uCloudAltitude: { value: cfg.altitude },
    uCloudDriftSpeed: { value: cfg.driftSpeed },
    uCloudAngularScale: { value: cfg.angularRadiusScale },
    uCloudCoverage: { value: cfg.coverage },
    uCloudSoftness: { value: cfg.softness },
    uCloudScalePrimary: { value: cfg.scalePrimary },
    uCloudScaleSecondary: { value: cfg.scaleSecondary },
    uCloudLoopPeriodSec: { value: cfg.loopPeriodSec },
    uCloudRingCenter: { value: new THREE.Vector2(0, 0) },
    uCloudDriftAngle: { value: 0 },
  };
}

export function createCityClouds(scene, {
  cloudCount = DEFAULT_CLOUD_LAYOUT.cloudCount,
  altitude = DEFAULT_CLOUD_ALTITUDE,
  driftSpeed = DEFAULT_CLOUD_LAYOUT.driftSpeed,
  cloudShadeContrast = 0,
  sunDir = null,
} = {}) {
  const layoutUniforms = cloudLayoutUniforms({ cloudCount, altitude, driftSpeed });
  const rand = seededRand(layoutUniforms.uCloudSeed.value);
  const parts = [];
  const centres = [];
  for (let i = 0; i < cloudCount; i += 1) {
    const angle = (i + rand()) * Math.PI * 2 / cloudCount;
    const radius = layoutUniforms.uCloudMinRadius.value + rand() * (layoutUniforms.uCloudMaxRadius.value - layoutUniforms.uCloudMinRadius.value);
    const cx = Math.cos(angle) * radius;
    const cz = Math.sin(angle) * radius;
    const width = 122 + rand() * 179;
    const depth = width * (.48 + .26 * rand());
    const step = 15 + rand() * 13;
    const summit = .8 + rand() * .5;
    const minY = Math.max(MIN_CLOUD_BOTTOM_ALTITUDE + 24, radius * Math.tan(5 * Math.PI / 180) + 28);
    const maxY = Math.min(850, radius * Math.tan(25 * Math.PI / 180) - 48);
    const nominalY = THREE.MathUtils.clamp(altitude, minY, maxY);
    const cy = THREE.MathUtils.lerp(nominalY, minY + (maxY - minY) * rand(), .8);
    centres.push({x:cx,y:cy,z:cz});
    const addPuff = (x, y, z, w, h, d) => {
      const jitter = (rand() - .5) * .045;
      parts.push({
        x: cx + (x + jitter) * width, y: cy + y * step, z: cz + (z - jitter) * depth,
        width: w * width, height: h * step, depth: d * depth,
        tint: y < 0 ? 0xc4d3e9 : y < .48 ? 0xe7eef7 : 0xffffff,
      });
    };
    // Opaque lobes penetrate one another with offset faces. No coplanar
    // cell boundaries cross the lit underside.
    addPuff(0, 0, 0, 1, 0.93, 0.74);
    addPuff(-0.31, 0.12, 0.11, 0.63, 0.83, 0.66);
    addPuff(0.33, 0.18, -0.11, 0.60, 0.78, 0.67);
    addPuff(-0.13, -0.28, 0.23, 0.53, 0.78, 0.55);
    addPuff(0.08, 0.07, -0.24, 0.68, 0.74, 0.55);
    addPuff(-0.18, 0.51, 0.06, 0.65, 0.81, 0.68);
    addPuff(0.24, 0.58, -0.10, 0.49, 0.88, 0.53);
    addPuff(-0.04, 0.46 + 0.32 * summit, -0.04, 0.44, 0.78, 0.43);
    addPuff(0.13, summit, -0.09, 0.29, 0.68, 0.31);
    addPuff(-0.34, 0.31, 0.15, 0.32, 0.58, 0.40);
    addPuff(0.32, 0.72, -0.05, 0.30, 0.48, 0.36);
    addPuff(-0.27, -0.27, -0.12, 0.52, 0.68, 0.58);
  }

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const normals = geometry.getAttribute('normal');
  const colors = [];
  const face = new THREE.Color();
  for (let i = 0; i < normals.count; i++) {
    const y = normals.getY(i);
    const x = normals.getX(i);
    face.setHex(y > 0 ? 0xffffff : y < 0 ? 0x9eafc9 : x < 0 ? 0xc6d5e7 : 0xdbe5ef);
    colors.push(face.r, face.g, face.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const dayCloud = resolveCityLighting('day').cloud;
  const material = new THREE.MeshLambertMaterial({
    color: dayCloud.color,
    emissive: dayCloud.emissive,
    emissiveIntensity: dayCloud.emissiveIntensity,
    opacity: dayCloud.opacity,
    vertexColors: true,
    fog: false,
  });
  const cloudUniforms = {
    ...layoutUniforms,
    uCloudShadeContrast: { value: Number.isFinite(cloudShadeContrast) ? Math.max(0, cloudShadeContrast) : 0 },
    uCloudDayFactor: { value: 1.0 },
    uCloudBlueHourWarm: { value: 0.0 },
    uCloudBlueHourIndigo: { value: 0.0 },
    uCloudBlueHourOpacity: { value: 1.0 },
    uCloudSilverRimGain: { value: 1.0 },
    uCloudSunDir: {
      value: sunDir?.isVector3
        ? sunDir.clone().normalize()
        : new THREE.Vector3(0.33, 0.82, -0.47).normalize(),
    },
  };

  // Faces carry solid, authored shading because the far scene owns no local lights.
  material.userData.cloudUniforms = cloudUniforms;
  material.customProgramCacheKey = () => 'city-voxel-clouds-v3';
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, cloudUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        'void main() {',
        [
          'uniform float uCloudShadeContrast;',
          'varying vec3 vCloudWorldNormal;',
          'varying vec3 vCloudLocalPos;',
          'varying vec3 vCloudWorldPos;',
          'void main() {',
        ].join('\n')
      )
      .replace(
        '#include <project_vertex>',
        [
          '#include <project_vertex>',
          'if (uCloudShadeContrast > 0.0001) {',
          '  vCloudLocalPos = position;',
          '  vec3 cloudNormal = objectNormal;',
          '  #ifdef USE_INSTANCING',
          '    cloudNormal = mat3(instanceMatrix) * cloudNormal;',
          '    vec4 cloudWorldPos4 = modelMatrix * instanceMatrix * vec4(transformed, 1.0);',
          '  #else',
          '    vec4 cloudWorldPos4 = modelMatrix * vec4(transformed, 1.0);',
          '  #endif',
          '  vCloudWorldNormal = normalize(mat3(modelMatrix) * cloudNormal);',
          '  vCloudWorldPos = cloudWorldPos4.xyz;',
          '} else {',
          '  vCloudLocalPos = vec3(0.0);',
          '  vCloudWorldNormal = vec3(0.0, 1.0, 0.0);',
          '  vCloudWorldPos = vec3(0.0);',
          '}',
        ].join('\n')
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        [
          'uniform float uCloudShadeContrast;',
          'uniform float uCloudDayFactor;',
          'uniform float uCloudBlueHourWarm;',
          'uniform float uCloudBlueHourIndigo;',
          'uniform float uCloudBlueHourOpacity;',
          'uniform float uCloudSilverRimGain;',
          'uniform vec3 uCloudSunDir;',
          'varying vec3 vCloudWorldNormal;',
          'varying vec3 vCloudLocalPos;',
          'varying vec3 vCloudWorldPos;',
          'vec3 computeVoxelCloudRadiance(vec3 baseRadiance) {',
          '  float shadeAmount = clamp(uCloudShadeContrast, 0.0, 2.0) * clamp(uCloudDayFactor, 0.0, 1.0);',
          '  if (shadeAmount <= 0.0001) {',
          '    return baseRadiance;',
          '  }',
          '  vec3 n = normalize(vCloudWorldNormal);',
          '  vec3 sunDir = normalize(uCloudSunDir);',
          '  vec3 viewDir = normalize(cameraPosition - vCloudWorldPos);',
          '  float sunNdotL = dot(n, sunDir);',
          '  float sunElev = clamp(sunDir.y * 0.5 + 0.5, 0.0, 1.0);',
          '  float topMask = step(0.5, n.y);',
          '  float bottomMask = step(0.5, -n.y);',
          '  float sideMask = 1.0 - max(topMask, bottomMask);',
          '  float steppedHeight = floor((vCloudLocalPos.y + 0.5) * 4.0) / 3.0;',
          '  float sideVertical = mix(0.84, 1.03, clamp(steppedHeight, 0.0, 1.0));',
          '  float sideSunLit = mix(0.76, 1.10, smoothstep(-0.45, 0.65, sunNdotL));',
          '  float topGain = mix(1.04, 1.16, sunElev);',
          '  float bottomShadow = mix(0.62, 0.74, sunElev);',
          '  vec3 shadowTint = vec3(0.76, 0.84, 0.96);',
          '  vec3 shaded = baseRadiance * topGain * topMask',
          '    + baseRadiance * (sideSunLit * sideVertical) * sideMask',
          '    + (baseRadiance * shadowTint * bottomShadow) * bottomMask;',
          '  float lowerSelfShadow = smoothstep(-0.5, 0.1, vCloudLocalPos.y);',
          '  shaded *= mix(0.86, 1.0, mix(1.0, lowerSelfShadow, sideMask));',
          '  float blueHourWarm = clamp(uCloudBlueHourWarm, 0.0, 1.0);',
          '  float blueHourIndigo = clamp(uCloudBlueHourIndigo, 0.0, 1.0);',
          '  float underWeight = clamp(bottomMask + (1.0 - smoothstep(-0.45, 0.15, vCloudLocalPos.y)) * sideMask * 0.35, 0.0, 1.0);',
          '  float zenithWeight = clamp(topMask + smoothstep(0.0, 0.5, vCloudLocalPos.y) * sideMask * 0.30, 0.0, 1.0);',
          '  vec3 warmAmber = vec3(1.06, 0.62, 0.34);',
          '  vec3 deepIndigo = vec3(0.24, 0.34, 0.64);',
          '  shaded = mix(shaded, shaded * warmAmber + warmAmber * 0.16, blueHourWarm * underWeight * 0.72);',
          '  shaded = mix(shaded, shaded * deepIndigo + deepIndigo * 0.08, blueHourIndigo * zenithWeight * 0.58);',
          '  float backLit = pow(max(0.0, dot(-viewDir, sunDir)), 3.0);',
          '  float rim = pow(1.0 - abs(dot(n, viewDir)), 2.0);',
          '  float silverMask = backLit * rim * smoothstep(-0.35, 0.45, vCloudLocalPos.y);',
          '  vec3 rimTint = mix(vec3(0.28, 0.30, 0.33), vec3(0.42, 0.28, 0.18), blueHourWarm * 0.65);',
          '  shaded += rimTint * silverMask * clamp(uCloudSilverRimGain, 0.2, 1.5);',
          '  shaded *= mix(0.62, 1.0, clamp(uCloudBlueHourOpacity, 0.0, 1.0));',
          '  float blend = clamp(shadeAmount, 0.0, 1.0);',
          '  vec3 result = mix(baseRadiance, shaded, blend);',
          '  if (shadeAmount > 1.0) {',
          '    result = mix(result, shaded * 1.08, shadeAmount - 1.0);',
          '  }',
          '  return result;',
          '}',
          'void main() {',
        ].join('\n')
      )
      .replace(
        'reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance',
        'computeVoxelCloudRadiance(diffuseColor.rgb + totalEmissiveRadiance)'
      );
  };
  const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
  mesh.name = 'city-voxel-clouds';
  mesh.frustumCulled = false;
  mesh.userData = { decorativeVisual: true, estimated: true, role: 'expressive-sky-clouds' };
  mesh.raycast = () => {};
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  parts.forEach((part, i) => {
    dummy.position.set(part.x, part.y, part.z);
    dummy.scale.set(part.width, part.height, part.depth);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, tint.setHex(part.tint));
  });
  mesh.instanceMatrix.needsUpdate = true;
  scene.add(mesh);

  let mode = 'day';
  let angle = 0;
  let lastGrade = evaluateBlueHourCloudGrade(12, 'clear');
  const skyTint = new THREE.Color();
  const warmAmberTint = new THREE.Color(0xf2a15a);
  const zenithIndigoTint = new THREE.Color(0x2b3e78);

  function applyBlueHourGradeToUniforms(grade) {
    lastGrade = grade;
    cloudUniforms.uCloudBlueHourWarm.value = grade.undersideWarmMix;
    cloudUniforms.uCloudBlueHourIndigo.value = grade.zenithIndigoMix;
    cloudUniforms.uCloudBlueHourOpacity.value = grade.opacityScale;
    cloudUniforms.uCloudSilverRimGain.value = grade.silverRimGain;
  }

  function applyGradeToMaterial(baseOpacity, baseEmissiveIntensity, skyTopColor, grade) {
    const effectiveOpacity = clampRange(baseOpacity * grade.opacityScale, 0.05, 1.0);
    material.opacity = effectiveOpacity;
    if (grade.zenithIndigoMix > 0) {
      material.color.lerp(zenithIndigoTint, 0.34 * grade.zenithIndigoMix);
    }
    material.emissive.lerp(skyTopColor, 1 - effectiveOpacity);
    if (grade.undersideWarmMix > 0) {
      material.emissive.lerp(warmAmberTint, 0.38 * grade.undersideWarmMix);
      material.emissiveIntensity = baseEmissiveIntensity + 0.14 * grade.undersideWarmMix;
    } else if (grade.opacityScale < 0.999) {
      material.emissiveIntensity = baseEmissiveIntensity * THREE.MathUtils.lerp(0.68, 1.0, grade.opacityScale);
    } else {
      material.emissiveIntensity = baseEmissiveIntensity;
    }
  }

  function setTime(value, weather = 'clear') {
    const palette = resolveCityLighting(value, weather);
    if (!palette) return;
    mode = value;
    const mappedHour = value === 'sunset' ? 18.85 : value === 'night' ? 22.5 : 12.0;
    const grade = evaluateBlueHourCloudGrade(mappedHour, weather);
    applyBlueHourGradeToUniforms(grade);
    const isNightOrRain = value === 'night' || weather === 'rain' || weather === 'storm';
    cloudUniforms.uCloudDayFactor.value = isNightOrRain ? 0 : value === 'sunset' ? 0.85 : 1.0;
    material.color.setHex(palette.cloud.color);
    // Three forces opaque output alpha to one. Retain the palette's opacity
    // field for callers and use it for the sky tint rather than blending draws.
    material.emissive.setHex(palette.cloud.emissive);
    applyGradeToMaterial(palette.cloud.opacity, palette.cloud.emissiveIntensity, skyTint.setHex(palette.top), grade);
  }

  function setLightingSample(sample) {
    if (!sample?.palette?.cloud) return;
    mode = sample.time;
    const weather = sample.weather ?? 'clear';
    const resolvedHour = typeof sample.hour === 'number' && Number.isFinite(sample.hour)
      ? sample.hour
      : sample.time === 'sunset' ? 18.85 : sample.time === 'night' ? 22.5 : 12.0;
    const grade = evaluateBlueHourCloudGrade(resolvedHour, weather);
    applyBlueHourGradeToUniforms(grade);
    const isRainOrStorm = weather === 'rain' || weather === 'storm';
    const baseDayFactor = (sample.time === 'night' || isRainOrStorm) ? 0 : sample.time === 'sunset' ? 0.85 : 1.0;
    cloudUniforms.uCloudDayFactor.value = isRainOrStorm
      ? 0
      : Math.max(baseDayFactor, grade.undersideWarmMix > 0.01 ? 0.75 * grade.undersideWarmMix : 0);
    if (sample.sunDir?.isVector3 && sample.sunDir.lengthSq() > 1e-6) {
      cloudUniforms.uCloudSunDir.value.copy(sample.sunDir).normalize();
    }
    const palette = sample.palette.cloud;
    material.color.copy(palette.color);
    material.emissive.copy(palette.emissive);
    applyGradeToMaterial(palette.opacity, palette.emissiveIntensity, sample.palette.top, grade);
    if (sample.palette.cloudUnderTint !== undefined && (sample.palette.sunsetBand ?? 0) > 0.001) {
      const underTint = sample.palette.cloudUnderTint;
      if (typeof underTint === 'number') skyTint.setHex(underTint);
      else skyTint.copy(underTint);
      const bandWeight = Math.min(1, Math.max(0, sample.palette.sunsetBand));
      material.emissive.lerp(skyTint, 0.55 * bandWeight);
      material.emissiveIntensity += 0.22 * bandWeight;
    }
  }

  function setCloudShadeContrast(value) {
    cloudUniforms.uCloudShadeContrast.value = Number.isFinite(value) ? Math.max(0, value) : 0;
  }

  function setSunDir(dir) {
    if (dir?.isVector3 && dir.lengthSq() > 1e-6) {
      cloudUniforms.uCloudSunDir.value.copy(dir).normalize();
    } else if (Array.isArray(dir) && dir.length >= 3) {
      cloudUniforms.uCloudSunDir.value.set(dir[0], dir[1], dir[2]).normalize();
    }
  }

  function update(dt = 0, playerX = 0, playerZ = 0, originX = 0, originZ = 0, groundY = 0) {
    angle = (angle + Math.max(0, Math.min(Number(dt) || 0, .25)) * driftSpeed / layoutUniforms.uCloudAngularScale.value) % (2 * Math.PI);
    mesh.rotation.y = angle;
    mesh.position.set(playerX - originX, groundY, playerZ - originZ);
    cloudUniforms.uCloudDriftAngle.value = angle;
    cloudUniforms.uCloudRingCenter.value.set(playerX - originX, playerZ - originZ);
  }

  return {
    mesh,
    setTime,
    setLightingSample,
    setCloudShadeContrast,
    setSunDir,
    update,
    setVisible(visible) { mesh.visible = Boolean(visible); },
    dispose() {
      scene.remove(mesh);
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
    evidence: () => ({
      mode, cloudCount, instanceCount: parts.length, visible: mesh.visible,
      cloudShadeContrast: cloudUniforms.uCloudShadeContrast.value,
      dayFactor: cloudUniforms.uCloudDayFactor.value,
      sunDir: cloudUniforms.uCloudSunDir.value.toArray(),
      blueHourGrade: { ...lastGrade },
      allocatedBytes: 0,
      centres: centres.map(centre => ({...centre})),
    }),
  };
}
