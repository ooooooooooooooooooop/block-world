import * as THREE from 'three';

const BREEZE = { clear: .10, mist: .08, rain: .18 };
// Understory, middle and sun-facing crown multipliers in linear RGB.
const LIGHT = {
  day: [.84, .89, .92, .97, 1, .97, 1.09, 1.06, 1.00],
  sunset: [.82, .85, .91, .99, .97, .94, 1.11, 1.04, .97],
  night: [.86, .90, .94, .92, .95, .97, .96, .98, 1],
};
const { clamp } = THREE.MathUtils;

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
        varying float vCrownHeight;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        vec2 crownWorld = (modelMatrix * vec4(instanceCrown.x, 0.0, instanceCrown.y, 1.0)).xz + uCrownOrigin;
        vec3 crownLocalPos = (instanceMatrix * vec4(transformed, 1.0)).xyz;
        float crownY = crownLocalPos.y;
        float crownHeight = clamp((crownY - instanceCrown.z) * instanceCrown.w, 0.0, 1.0);
        float crownWeight = smoothstep(instanceCrownWindBase, max(1.0, instanceCrownWindBase + 0.01), crownHeight);
        vCrownHeight = crownHeight;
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
        uniform vec3 uCrownShade, uCrownMiddle, uCrownTop;
        varying float vCrownHeight;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 crownColour = mix(uCrownShade, uCrownMiddle, smoothstep(.23, .43, vCrownHeight));
        crownColour = mix(crownColour, uCrownTop, smoothstep(.60, .80, vCrownHeight));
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
      if (Number.isFinite(dt)) uniforms.uCrownClock.value =
        (uniforms.uCrownClock.value + clamp(dt, 0, .1) * 1.15) % (2 * Math.PI);
    },
    sync({ originX = 0, originZ = 0, time, weather, blend, reducedMotion = false }) {
      const a = LIGHT[blend?.a] ?? LIGHT[time] ?? LIGHT.day;
      const b = LIGHT[blend?.b] ?? a;
      const t = Number.isFinite(blend?.weight) ? clamp(blend.weight, 0, 1) : 0;
      uniforms.uCrownOrigin.value.set(originX, originZ);
      uniforms.uCrownShade.value.fromArray(a).lerp(toneTarget.fromArray(b), t);
      uniforms.uCrownMiddle.value.fromArray(a, 3).lerp(toneTarget.fromArray(b, 3), t);
      uniforms.uCrownTop.value.fromArray(a, 6).lerp(toneTarget.fromArray(b, 6), t);
      uniforms.uCrownBreeze.value = reducedMotion || motionPreference?.matches ? 0 : BREEZE[weather] ?? BREEZE.clear;
    },
    dispose() {
      for (const restore of bindings.values()) restore();
      bindings.clear();
    },
  };
}
