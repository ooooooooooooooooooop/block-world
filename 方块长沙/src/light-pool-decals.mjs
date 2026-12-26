import * as THREE from 'three';

export const LIGHT_POOL_CAPACITY = 256;
const DIVISIONS = 6;
const TRIANGLES = DIVISIONS * DIVISIONS * 2;
const GRID_SIZE = DIVISIONS + 1;
const grid = Array.from({length:GRID_SIZE ** 2}, (_,i) => [
  i % GRID_SIZE * 2 / DIVISIONS - 1, Math.floor(i / GRID_SIZE) * 2 / DIVISIONS - 1,
]);
const triangles = [];
for (let z = 0; z < DIVISIONS; z++) for (let x = 0; x < DIVISIONS; x++) {
  const a = z * GRID_SIZE + x, b = a + GRID_SIZE;
  triangles.push([a,b,a+1],[b,b+1,a+1]);
}

function fitPool(emitter, radius, sampleSurface) {
  const {x,z,surfaceY} = emitter;
  const reference = Number.isFinite(surfaceY) ? surfaceY : emitter.y - emitter.range * .35;
  function height(u,v) {
    const y = sampleSurface ? sampleSurface(x+u*radius,z+v*radius,reference) : reference;
    // Keep the receiver on the lamp's storey, including graded approaches.
    return Number.isFinite(y) && y < emitter.y && Math.abs(y-reference) <= .40+Math.hypot(u,v)*radius*.18 ? y : NaN;
  }
  const heights = grid.map(([u,v]) => height(u,v));
  const fit = new Float32Array(TRIANGLES * 4);
  let any = false;
  triangles.forEach(([a,b,c],i) => {
    const ya = heights[a], yb = heights[b], yc = heights[c];
    const min = Math.min(ya,yb,yc), max = Math.max(ya,yb,yc);
    if (!(max-min <= radius*2/DIVISIONS*.24)) return;
    const u = (grid[a][0]+grid[b][0]+grid[c][0])/3;
    const v = (grid[a][1]+grid[b][1]+grid[c][1])/3;
    // Drop triangles that would span a stair break, bridge edge or opening.
    if (!(Math.abs(height(u,v)-(ya+yb+yc)/3) < .10)) return;
    fit.set([ya,yb,yc,1],i*4);
    any = true;
  });
  return any ? fit : null;
}

export function createLightPoolDecals(parent, {capacity = LIGHT_POOL_CAPACITY, sampleSurface} = {}) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > LIGHT_POOL_CAPACITY) {
    throw new RangeError('Invalid light pool capacity');
  }
  // Each lamp occupies one texture row with three world heights and a support
  // flag per triangle. Every lamp reuses the same subdivided projection quad.
  const data = new Float32Array(TRIANGLES * capacity * 4);
  const receivers = new THREE.DataTexture(data,TRIANGLES,capacity,THREE.RGBAFormat,THREE.FloatType);
  const geometry = new THREE.BufferGeometry();
  const positions = [], receiverSlots = [];
  triangles.forEach((vertices,i) => vertices.forEach((index,corner) => {
    const [u,v] = grid[index];
    positions.push(u,0,v);
    receiverSlots.push((i+.5)/TRIANGLES,corner);
  }));
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('receiverSlot',new THREE.Float32BufferAttribute(receiverSlots,2));
  const rows = new THREE.InstancedBufferAttribute(new Float32Array(capacity),1);
  for (let i = 0; i < capacity; i++) rows.setX(i,(i+.5)/capacity);
  geometry.setAttribute('receiverRow',rows);
  const material = new THREE.ShaderMaterial({
    transparent:true, blending:THREE.AdditiveBlending, depthWrite:false,
    polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-2,
    fog:true,
    uniforms:{...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),receivers:{value:receivers},lampGlow:{value:0}},
    vertexShader:`
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      uniform sampler2D receivers;
      attribute vec2 receiverSlot;
      attribute float receiverRow;
      varying vec2 vPool;
      varying vec3 vLampColor;
      varying float vSupported;
      void main() {
        vec4 surface = texture2D(receivers, vec2(receiverSlot.x, receiverRow));
        vec4 local = instanceMatrix * vec4(position,1.0);
        local.y = (receiverSlot.y < .5 ? surface.x : receiverSlot.y < 1.5 ? surface.y : surface.z) + .016;
        vec4 mvPosition = modelViewMatrix * local;
        gl_Position = projectionMatrix * mvPosition;
        vPool = position.xz;
        vLampColor = instanceColor;
        vSupported = surface.a;
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader:`
      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      uniform float lampGlow;
      varying vec2 vPool;
      varying vec3 vLampColor;
      varying float vSupported;
      void main() {
        float radius = length(vPool);
        if (vSupported < .5 || radius >= 1.0) discard;
        #include <logdepthbuf_fragment>
        float fade = 1.0 - smoothstep(0.0, 1.0, radius);
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            fade *= exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
          #else
            fade *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
          #endif
        #endif
        float halo = pow(max(fade, 0.0), 1.35) * 0.48;
        float core = pow(max(fade, 0.0), 3.2) * 0.29;
        float warmth = smoothstep(0.0, 0.16, vLampColor.r - vLampColor.b);
        vec3 haloTint = vLampColor * mix(vec3(1.0), vec3(1.03, 0.91, 0.77), warmth);
        vec3 coreTint = vLampColor * mix(vec3(1.0), vec3(1.08, 0.76, 0.48), warmth);
        vec3 tint = mix(haloTint, coreTint, 1.0 - smoothstep(0.0, 0.64, radius));
        float skirt = 1.0 - smoothstep(0.76, 1.0, radius);
        gl_FragColor = vec4(tint, lampGlow * (halo + core) * skirt);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.InstancedMesh(geometry,material,capacity);
  mesh.name = 'street-light-pool-decals';
  mesh.userData = {decorative:true, decorativeVisual:true, estimated:true};
  mesh.raycast = () => {};
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0,new THREE.Color());
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.visible = false;
  mesh.count = 0;
  parent.add(mesh);

  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  const selected = [];
  let previousEmitters, previousLength, lastX, lastZ, fits = new Map();
  function setGlow(value) {
    material.uniforms.lampGlow.value = THREE.MathUtils.clamp(value,0,1);
    mesh.visible = value > 0 && mesh.count > 0;
  }
  function update({x,z},emitters) {
    if (!material.uniforms.lampGlow.value) return;
    const changed = previousEmitters !== emitters || previousLength !== emitters.length;
    if (!changed && (x-lastX)**2 + (z-lastZ)**2 <= 1.5**2) return;
    if (changed && fits.size > 0) {
      const retained = new Map();
      for (const emitter of emitters) {
        if (fits.has(emitter)) retained.set(emitter, fits.get(emitter));
      }
      fits = retained;
    }
    previousEmitters = emitters;
    previousLength = emitters.length;
    lastX = x;
    lastZ = z;
    const candidates = [];
    for (const emitter of emitters) {
      if (emitter.range > 0 && emitter.intensity > 0) {
        candidates.push({emitter,distance:(emitter.x-x)**2+(emitter.z-z)**2});
      }
    }
    candidates.sort((a,b) => a.distance-b.distance || a.emitter.id.localeCompare(b.emitter.id));
    selected.length = 0;
    for (const {emitter} of candidates) {
      if (selected.length === capacity) break;
      const radius = THREE.MathUtils.clamp(emitter.range*.55,6,9);
      if (!fits.has(emitter)) fits.set(emitter,fitPool(emitter,radius,sampleSurface));
      const fit = fits.get(emitter);
      if (!fit) continue;
      const index = selected.length;
      selected.push(emitter);
      data.set(fit,index*TRIANGLES*4);
      matrix.makeScale(radius,1,radius).setPosition(emitter.x,0,emitter.z);
      mesh.setMatrixAt(index,matrix);
      mesh.setColorAt(index,color.setHex(emitter.color).lerp(white,.24)
        .multiplyScalar(THREE.MathUtils.clamp(emitter.intensity/180,.04,1)*.46));
    }
    mesh.count = selected.length;
    mesh.visible = mesh.count > 0;
    receivers.needsUpdate = mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
  }
  function dispose() {
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    material.dispose();
    receivers.dispose();
    previousEmitters = undefined;
    fits.clear();
    selected.length = 0;
    mesh.count = 0;
    mesh.visible = false;
  }
  return {mesh,selected,update,setGlow,dispose};
}

const white = new THREE.Color(0xffffff);
