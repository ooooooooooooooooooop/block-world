import * as THREE from 'three';
import { waterHeightAt } from './water-bodies.mjs';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const WEATHER_STRENGTH = { clear: .52, mist: .79, rain: .94 };
const TIME_STYLE = {
  day: { strength: 1, tint: [.93, .99, 1.02] },
  sunset: { strength: 1.13, tint: [1.06, .93, 1.02] },
  night: { strength: .42, tint: [.77, .83, .96] },
};
const HOOK = 'CITY_HEIGHT_RIVER_FOG_V1';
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
  float cityFogFar = max(fogNear + 1.0, fogFar);
  float cityFogBase = smoothstep(fogNear, cityFogFar, vFogDepth);
  float cityFogLayer = 1.0 - smoothstep(8.0, 88.0, vCityFogAltitude - uCityFogLevel);
  float cityFogMid = cityFogBase * (1.0 - cityFogBase);
  float cityFogWeight = clamp(cityFogBase + uCityFogStrength * cityFogMid * (2.0 * cityFogLayer - 1.0), 0.0, 1.0);
  // Chunk bounds use radial distance, including when the camera looks obliquely.
  float cityFogHorizon = smoothstep(0.82 * cityFogFar, cityFogFar, length(vCityFogEye));
  cityFogWeight = mix(cityFogWeight, 1.0, cityFogHorizon);
  float cityFogTintWeight = uCityFogStrength * cityFogLayer * (1.0 - cityFogHorizon);
  vec3 cityFogColour = clamp(fogColor * mix(vec3(1.0), uCityFogTint, cityFogTintWeight), 0.0, 1.0);
  vec3 cityFogDirection = vCityFogEye * inversesqrt(max(dot(vCityFogEye, vCityFogEye), 0.0001));
  float cityFogForward = clamp(dot(cityFogDirection, mat3(viewMatrix) * uCityFogSun), 0.0, 1.0);
  float cityFogSolar = pow(cityFogForward, 10.0) * uCityFogSolar
    * cityFogMid * (1.0 - cityFogHorizon);
  cityFogColour = mix(cityFogColour, vec3(1.0, 0.76, 0.49), cityFogSolar);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, cityFogColour, cityFogWeight);
#else
  #include <fog_fragment>
#endif`;

export function createHeightRiverFog(waterBodies) {
  const sourceKey = 'relation/8727387';
  let river = waterBodies?.bodies?.find(body => body.sourceKey === sourceKey);
  const uniforms = {
    uCityFogLevel: { value: 0 },
    uCityFogStrength: { value: 0 },
    uCityFogSun: { value: new THREE.Vector3() },
    uCityFogSolar: { value: 0 },
    uCityFogTint: { value: new THREE.Vector3(1, 1, 1) },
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
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>
          ${varyings}
          uniform float uCityFogLevel, uCityFogStrength;
          uniform vec3 uCityFogTint, uCityFogSun;
          uniform float uCityFogSolar;`)
        .replace('#include <fog_fragment>', fragment);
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
    sync({ x, z, time, weather, blend, interior, sunDirection, night = 0 }) {
      const valid = river && Number.isFinite(x) && Number.isFinite(z);
      if (valid && (x !== lastX || z !== lastZ)) {
        uniforms.uCityFogLevel.value = waterHeightAt(river, x, z);
        lastX = x;
        lastZ = z;
      }
      const a = TIME_STYLE[blend?.a] ?? TIME_STYLE[time] ?? TIME_STYLE.day;
      const b = TIME_STYLE[blend?.b] ?? a;
      const t = Number.isFinite(blend?.weight) ? clamp(blend.weight, 0, 1) : 0;
      const strength = WEATHER_STRENGTH[weather] ?? WEATHER_STRENGTH.clear;
      uniforms.uCityFogStrength.value = valid && !interior ? clamp(strength * lerp(a.strength, b.strength, t), 0, 1) : 0;
      const solar = sunDirection && [sunDirection.x, sunDirection.y, sunDirection.z].every(Number.isFinite);
      uniforms.uCityFogSolar.value = solar && !interior
        ? .62 * smoothstep(sunDirection.y, -.12, .05) * (1 - smoothstep(sunDirection.y, .25, .52))
          * (1 - clamp(night, 0, 1)) * (weather === 'rain' ? .22 : 1)
        : 0;
      if (solar) uniforms.uCityFogSun.value.copy(sunDirection).normalize();
      uniforms.uCityFogTint.value.fromArray(a.tint).lerp({ x: b.tint[0], y: b.tint[1], z: b.tint[2] }, t);
    },
    dispose() {
      for (const unbind of bindings.values()) unbind();
      river = null;
    },
  };
}
