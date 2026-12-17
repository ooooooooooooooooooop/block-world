import * as THREE from 'three';

const BREEZE = { clear: .10, mist: .08, rain: .18 };
const WETNESS = { clear: 0, mist: .38, rain: .85 };
const WEATHER_FLECK = { clear: 1.0, mist: .35, rain: .15 };
const TIME_FLECK = { day: 1.0, sunset: .65, night: 0.0 };
// Understory, middle and sun-facing crown multipliers in linear RGB.
const LIGHT = {
  day: [.84, .89, .92, .97, 1, .97, 1.09, 1.06, 1.00],
  sunset: [.82, .85, .91, .99, .97, .94, 1.11, 1.04, .97],
  night: [.86, .90, .94, .92, .95, .97, .96, .98, 1],
};
const { clamp } = THREE.MathUtils;
const CLOCK_WRAP = 4 * Math.PI;
const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);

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

export function createCanopyFoliage({ motionPreference } = {}) {
  const uniforms = {
    uCrownOrigin: { value: new THREE.Vector2() },
    uCrownClock: { value: 0 },
    uCrownBreeze: { value: 0 },
    uCrownSunFleck: { value: 1 },
    uCrownWetness: { value: 0 },
    uCrownShade: { value: new THREE.Vector3() },
    uCrownMiddle: { value: new THREE.Vector3() },
    uCrownTop: { value: new THREE.Vector3() },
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
      return (baseKey ?? key.call(this)) + '-city-crown-v2';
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
        varying vec2 vCrownWorldXZ;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        vec2 crownWorld = (modelMatrix * vec4(instanceCrown.x, 0.0, instanceCrown.y, 1.0)).xz + uCrownOrigin;
        vec3 crownLocalPos = (instanceMatrix * vec4(transformed, 1.0)).xyz;
        vec2 leafWorldXZ = (modelMatrix * vec4(crownLocalPos.x, 0.0, crownLocalPos.z, 1.0)).xz + uCrownOrigin;
        float crownY = crownLocalPos.y;
        float crownHeight = clamp((crownY - instanceCrown.z) * instanceCrown.w, 0.0, 1.0);
        float crownWeight = smoothstep(instanceCrownWindBase, max(1.0, instanceCrownWindBase + 0.01), crownHeight);
        vCrownHeight = crownHeight;
        vCrownWorldXZ = leafWorldXZ;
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
        varying float vCrownHeight;
        varying vec2 vCrownWorldXZ;`)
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
    sync({ originX = 0, originZ = 0, time, weather, blend, reducedMotion = false, wetness, sunFleck } = {}) {
      const a = (Object.hasOwn(LIGHT, blend?.a) ? LIGHT[blend.a] : null)
        ?? (Object.hasOwn(LIGHT, time) ? LIGHT[time] : null)
        ?? LIGHT.day;
      const b = (Object.hasOwn(LIGHT, blend?.b) ? LIGHT[blend.b] : null) ?? a;
      const t = Number.isFinite(blend?.weight) ? clamp(blend.weight, 0, 1) : 0;
      uniforms.uCrownOrigin.value.set(finiteOr(originX, 0), finiteOr(originZ, 0));
      uniforms.uCrownShade.value.fromArray(a).lerp(toneTarget.fromArray(b), t);
      uniforms.uCrownMiddle.value.fromArray(a, 3).lerp(toneTarget.fromArray(b, 3), t);
      uniforms.uCrownTop.value.fromArray(a, 6).lerp(toneTarget.fromArray(b, 6), t);
      const rawBreeze = reducedMotion || motionPreference?.matches
        ? 0
        : (Object.hasOwn(BREEZE, weather) ? BREEZE[weather] : BREEZE.clear);
      uniforms.uCrownBreeze.value = finiteOr(rawBreeze, BREEZE.clear);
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
    dispose() {
      for (const restore of bindings.values()) restore();
      bindings.clear();
    },
  };
}
