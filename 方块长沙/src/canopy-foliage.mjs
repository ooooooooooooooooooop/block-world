import * as THREE from 'three';

const BREEZE = { clear: .10, mist: .08, rain: .18 };
const LIGHT = {
  day: [.75, .82, .85, 1.14, 1.09, 1.02],
  sunset: [.73, .75, .81, 1.16, 1.07, .98],
  night: [.74, .81, .86, .96, .98, 1],
};
const { clamp } = THREE.MathUtils;

// Box positions are in the batch's coordinate space. All pieces of a crown
// share an anchor, height range and the highest fixed trunk/branch contact.
export function setCanopyAttributes(geometry, crowns) {
  geometry.setAttribute('instanceCrown', new THREE.InstancedBufferAttribute(
    new Float32Array(crowns.flatMap(({ x, z, base, top }) => [x, z, base, 1 / Math.max(.01, top - base)])), 4));
  geometry.setAttribute('instanceCrownWindBase', new THREE.InstancedBufferAttribute(
    new Float32Array(crowns.map(({ base, anchor, top }) =>
      clamp((anchor - base) / Math.max(.01, top - base), 0, 1))), 1));
}

export function createCanopyFoliage({ motionPreference } = {}) {
  const uniforms = {
    uCrownOrigin: { value: new THREE.Vector2() },
    uCrownClock: { value: 0 },
    uCrownBreeze: { value: 0 },
    uCrownShade: { value: new THREE.Vector3() },
    uCrownTop: { value: new THREE.Vector3() },
  };
  const bindings = new Map();
  const shadeTarget = new THREE.Vector3(), topTarget = new THREE.Vector3();

  function apply(material) {
    if (bindings.has(material)) return;
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
    const baseKey = key === THREE.Material.prototype.customProgramCacheKey ? compile.toString() : null;
    material.customProgramCacheKey = function () {
      return (baseKey ?? key.call(this)) + '-city-crown-v1';
    };
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
        attribute vec4 instanceCrown;
        attribute float instanceCrownWindBase;
        uniform vec2 uCrownOrigin;
        uniform float uCrownClock, uCrownBreeze;
        varying vec2 vCrownTone;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        vec2 crownWorld = (modelMatrix * vec4(instanceCrown.x, 0.0, instanceCrown.y, 1.0)).xz + uCrownOrigin;
        float crownY = (instanceMatrix * vec4(transformed, 1.0)).y;
        float crownHeight = clamp((crownY - instanceCrown.z) * instanceCrown.w, 0.0, 1.0);
        float crownWeight = smoothstep(instanceCrownWindBase, max(1.0, instanceCrownWindBase + 0.01), crownHeight);
        vCrownTone = vec2(clamp(0.83 * crownHeight + 0.17 * (normal.y * 0.5 + 0.5), 0.0, 1.0),
          sin(dot(crownWorld, vec2(0.039, -0.066))));
        if (uCrownBreeze > 0.0) {
          float bend = sin(dot(crownWorld, vec2(0.067, 0.048)) + uCrownClock);
          float crossBend = sin(dot(crownWorld, vec2(-0.031, 0.079)) + 2.0 * uCrownClock);
          vec2 offset = vec2(0.8 * bend, 0.6 * crossBend) * (uCrownBreeze * crownWeight);
          mvPosition.xyz += mat3(viewMatrix) * vec3(offset.x, 0.0, offset.y);
          gl_Position = projectionMatrix * mvPosition;
        }`);
      // The directional shadow pass and lookup coordinates use the rest pose,
      // so throttled shadow maps stay coherent while the visible crown bends.
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
        uniform vec3 uCrownShade, uCrownTop;
        varying vec2 vCrownTone;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 crownColour = mix(uCrownShade, uCrownTop, smoothstep(0.0, 1.0, vCrownTone.x));
        diffuseColor.rgb *= crownColour * (0.97 + 0.03 * vCrownTone.y);`);
    };
    material.needsUpdate = true;
    // Release references even when a material is kept externally after world disposal.
    bindings.set(material, () => {
      material.onBeforeCompile = compile;
      material.customProgramCacheKey = key;
      material.needsUpdate = true;
    });
  }

  return {
    apply,
    update(dt) {
      if (Number.isFinite(dt)) uniforms.uCrownClock.value =
        (uniforms.uCrownClock.value + clamp(dt, 0, .1) * 1.15) % (2 * Math.PI);
    },
    sync({ originX = 0, originZ = 0, time, weather, blend, reducedMotion = false }) {
      const a = LIGHT[blend?.a] ?? LIGHT[time] ?? LIGHT.day;
      const b = LIGHT[blend?.b] ?? a;
      const t = Number.isFinite(blend?.weight) ? clamp(blend.weight, 0, 1) : 0;
      uniforms.uCrownOrigin.value.set(originX, originZ);
      uniforms.uCrownShade.value.fromArray(a).lerp(shadeTarget.fromArray(b), t);
      uniforms.uCrownTop.value.fromArray(a, 3).lerp(topTarget.fromArray(b, 3), t);
      uniforms.uCrownBreeze.value = reducedMotion || motionPreference?.matches ? 0 : BREEZE[weather] ?? BREEZE.clear;
    },
    dispose() {
      for (const restore of bindings.values()) restore();
      bindings.clear();
    },
  };
}
