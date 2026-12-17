import * as THREE from 'three';
import { sampleCitySkyGLSL } from './sky-dome.mjs';
import { waterHeightAt } from './water-bodies.mjs';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const MORNING_DENSITY = -Math.log(.65) / 1500;
const WEATHER_DENSITY = { clear: 1, mist: 2.25, rain: 3 };
const TIME_DENSITY = { day: .72, morning: 1, sunset: 1.09, night: .70 };
const HOOK = 'CITY_HEIGHT_RIVER_FOG_V1';

export function cityFogDensity({time, weather, blend, hour, interior}) {
  if (interior) return 0;
  const a = TIME_DENSITY[blend?.a] ?? TIME_DENSITY[time] ?? TIME_DENSITY.day;
  const b = TIME_DENSITY[blend?.b] ?? a;
  const t = Number.isFinite(blend?.weight) ? clamp(blend.weight, 0, 1) : 0;
  const morning = smoothstep(hour ?? 0, 6.5, 8.5) * (1 - smoothstep(hour ?? 0, 8.5, 12));
  const density = lerp(lerp(a, b, t), TIME_DENSITY.morning, morning);
  return MORNING_DENSITY * density * (WEATHER_DENSITY[weather] ?? 1);
}

export function gen5FogDensity(options = {}) {
  const { time, weather, blend, hour, interior, profileId = null } = options ?? {};
  const baseDensity = cityFogDensity({ time, weather, blend, hour, interior });
  if (profileId === 'next-gen5-dusk-preview' && Number.isFinite(hour)) {
    const safeHour = ((hour % 24) + 24) % 24;
    const riverMist = smoothstep(safeHour, 5.25, 6.75) * (1 - smoothstep(safeHour, 8.25, 10.0));
    return baseDensity * (1 + 0.28 * riverMist);
  }
  return baseDensity;
}

const originalHooks = new WeakMap();
export const originalFogCompileHook = material =>
  originalHooks.get(material)?.() ?? material.onBeforeCompile;

// The view-space position already includes batching, instancing, skinning and
// displacement. The camera basis recovers world Y through an X/Z origin shift.
const vertex = `
#include <fog_vertex>
#if defined(USE_FOG) && !defined(FOG_EXP2)
  vCityFogEye = mvPosition.xyz;
  vCityFogAltitude = cameraPosition.y + dot(viewMatrix[1].xyz, vCityFogEye);
#endif`;
const varyings = `
#if defined(USE_FOG) && !defined(FOG_EXP2)
  varying vec3 vCityFogEye;
  varying float vCityFogAltitude;
#endif`;
const fragment = `
#if defined(USE_FOG) && !defined(FOG_EXP2)
  float cityFogDistance = length(vCityFogEye);
  // Mean exponential density along the ray, with the equal-height limit.
  float cityFogStart = max(0.0, cameraPosition.y - uCityFogLevel) / 180.0;
  float cityFogEnd = max(0.0, vCityFogAltitude - uCityFogLevel) / 180.0;
  float cityFogDelta = abs(cityFogEnd - cityFogStart);
  float cityFogHeight = exp(-min(cityFogStart, cityFogEnd))
    * (cityFogDelta < 0.001 ? 1.0 - 0.5 * cityFogDelta : (1.0 - exp(-cityFogDelta)) / cityFogDelta);
  float cityFogT = exp(-uCityFogStrength * cityFogDistance * cityFogHeight);
  vec3 cityFogDirection = (vCityFogEye * mat3(viewMatrix)) / max(cityFogDistance, 0.0001);
  vec3 cityFogColour = sampleCitySky(cityFogDirection, uCityFogSun, uCityFogSkyTop,
    uCityFogSkyHorizon, uCityFogSkyBottom, uCityFogHaloColor, uCityFogHaloStrength,
    uCityFogSunsetBand, uCityFogRainNight);
  float cityFogForward = max(dot(cityFogDirection, uCityFogSun), 0.0);
  float cityFogFar = max(fogNear + 1.0, fogFar);
  float cityFogHorizon = smoothstep(0.82 * cityFogFar, cityFogFar, cityFogDistance);
  float cityFogMid = cityFogT;
  cityFogColour += vec3(1.0, 0.57, 0.29) * pow(cityFogForward, 12.0) * uCityFogSolar * cityFogMid * (1.0 - cityFogHorizon);
  gl_FragColor.rgb = mix(cityFogColour, gl_FragColor.rgb, cityFogT);
#endif`;

export function createHeightRiverFog(waterBodies, sky = {}) {
  const sourceKey = 'relation/8727387';
  let river = waterBodies?.bodies?.find(body => body.sourceKey === sourceKey);
  const uniforms = {
    uCityFogLevel: { value: 32 },
    uCityFogStrength: { value: 0 },
    uCityFogSun: sky.uSunDir ?? { value: new THREE.Vector3(0, 1, 0) },
    uCityFogSolar: { value: 0 },
    uCityFogSkyTop: sky.top ?? { value: new THREE.Color(0x88badb) },
    uCityFogSkyHorizon: sky.horizon ?? { value: new THREE.Color(0x88badb) },
    uCityFogSkyBottom: sky.bottom ?? { value: new THREE.Color(0x88badb) },
    uCityFogHaloColor: sky.uHaloColor ?? { value: new THREE.Color() },
    uCityFogHaloStrength: sky.uHaloStrength ?? { value: 0 },
    uCityFogSunsetBand: sky.uSunsetBand ?? { value: 0 },
    uCityFogRainNight: sky.uCityRainNight ?? { value: 0 },
  };
  const bindings = new Map();
  let lastX, lastZ;

  function bind(material) {
    if (!material?.fog || material.isRawShaderMaterial || bindings.has(material)) return;
    if (material.isShaderMaterial && !material.fragmentShader.includes('#include <fog_fragment>')) return;
    const compileDescriptor = Object.getOwnPropertyDescriptor(material, 'onBeforeCompile');
    const keyDescriptor = Object.getOwnPropertyDescriptor(material, 'customProgramCacheKey');
    const defines = material.defines;
    let compile = material.onBeforeCompile;
    let key = material.customProgramCacheKey;
    function compileFog(shader, renderer) {
      compile.call(this, shader, renderer);
      if (!shader.vertexShader.includes('#include <fog_vertex>') ||
          !shader.fragmentShader.includes('#include <fog_fragment>')) return;
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\n' + varyings)
        .replace('#include <fog_vertex>', vertex);
      const fogInclude = '#include <fog_fragment>';
      const output = /#include <(?:tonemapping_fragment|colorspace_fragment)>/;
      const stockExpFog = '#if defined(FOG_EXP2)\n' + fogInclude + '\n#endif';
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>
          ${varyings}
          uniform vec3 uCityFogSun, uCityFogSkyTop, uCityFogSkyHorizon, uCityFogSkyBottom, uCityFogHaloColor;
          uniform float uCityFogLevel, uCityFogStrength, uCityFogSolar, uCityFogHaloStrength, uCityFogSunsetBand, uCityFogRainNight;
          ${sampleCitySkyGLSL}`);
      shader.fragmentShader = output.test(shader.fragmentShader)
        ? shader.fragmentShader.replace(fogInclude, stockExpFog).replace(output, match => fragment + '\n' + match)
        : shader.fragmentShader.replace(fogInclude, fragment + '\n' + stockExpFog);
    }
    function cacheKey() {
      return key === THREE.Material.prototype.customProgramCacheKey ? compile.toString() : key.call(this);
    }
    material.defines = { ...defines, [HOOK]: 1 };
    originalHooks.set(material, () => compile);
    Object.defineProperties(material, {
      onBeforeCompile: { configurable: true, get: () => compileFog, set: value => {
        compileDescriptor?.set?.call(material, value);
        compile = compileDescriptor?.get?.call(material) ?? value;
      }},
      customProgramCacheKey: { configurable: true, get: () => cacheKey, set: value => {
        keyDescriptor?.set?.call(material, value);
        key = keyDescriptor?.get?.call(material) ?? value;
      }},
    });
    function unbind() {
      for (const [name, descriptor, value] of [
        ['onBeforeCompile', compileDescriptor, compile],
        ['customProgramCacheKey', keyDescriptor, key],
      ]) {
        if (descriptor?.get) Object.defineProperty(material, name, descriptor);
        else {
          delete material[name];
          if (descriptor || value !== THREE.Material.prototype[name]) material[name] = value;
        }
      }
      if (defines === undefined) delete material.defines;
      else material.defines = defines;
      if (material.isShaderMaterial) for (const name of Object.keys(uniforms)) delete material.uniforms[name];
      material.removeEventListener('dispose', unbind);
      material.needsUpdate = true;
      originalHooks.delete(material);
      bindings.delete(material);
    }
    material.addEventListener('dispose', unbind);
    bindings.set(material, unbind);
    material.needsUpdate = true;
  }

  return {
    attach(root) {
      root.traverse(({ material }) => {
        if (Array.isArray(material)) for (const item of material) bind(item);
        else bind(material);
      });
    },
    observeWater(water) {
      river ??= water.find(body => body.sourceKey === sourceKey);
    },
    sync({ x, z, time, weather, blend, hour, interior, sunDirection, night = 0, profileId = null }) {
      const valid = river && Number.isFinite(x) && Number.isFinite(z);
      if (valid && (x !== lastX || z !== lastZ)) {
        uniforms.uCityFogLevel.value = waterHeightAt(river, x, z);
        lastX = x;
        lastZ = z;
      }
      uniforms.uCityFogStrength.value = profileId === 'next-gen5-dusk-preview'
        ? gen5FogDensity({time, weather, blend, hour, interior, profileId})
        : cityFogDensity({time, weather, blend, hour, interior});
      const solar = sunDirection && [sunDirection.x, sunDirection.y, sunDirection.z].every(Number.isFinite);
      uniforms.uCityFogSolar.value = solar && !interior
        ? .62 * smoothstep(sunDirection.y, -.12, .05) * (1 - smoothstep(sunDirection.y, .25, .52))
          * (1 - clamp(night, 0, 1)) * (weather === 'rain' ? .22 : 1)
        : 0;
      if (solar && !sky.uSunDir) uniforms.uCityFogSun.value.copy(sunDirection).normalize();
    },
    dispose() {
      for (const unbind of bindings.values()) unbind();
      river = null;
    },
  };
}
