import * as THREE from 'three';

export function bloomBatchLimit({quality, hour, enabled = true, mobile = false, weak = false, interior = false}) {
  if (!enabled || weak || interior || !(hour >= 17.5 || hour < 5.5)) return 0;
  if (quality === 'high') return mobile ? 4 : 7;
  return quality === 'medium' ? (mobile ? 3 : 5) : 0;
}

const roles = ['sign', 'window', 'lamp', 'traffic', 'facade'];

function selectBatches(list, limit) {
  const candidates = roles.map(() => []);
  for (const item of list) {
    const {object, material, group} = item;
    if (!object.isMesh || object.isSkinnedMesh || object.isBatchedMesh || material.wireframe || !material.depthWrite ||
        (object.isInstancedMesh && !object.count)) continue;
    const role = material.userData.bloomRole ?? (object.name === 'traffic-lights' ? 'traffic' : null);
    const index = roles.indexOf(role);
    if (index < 0 || (role === 'facade' ? !material.userData.cityNightGlow?.value : !material.emissiveIntensity)) continue;
    // A proxy renders one opaque draw, even for a grouped source geometry.
    if (group) continue;
    const queue = candidates[index];
    const position = queue.findIndex(other => other.z > item.z);
    if (position >= 0) queue.splice(position, 0, item);
    else if (queue.length < limit) queue.push(item);
    if (queue.length > limit) queue.pop();
  }
  // Give each visible role a slot before taking its next nearest draw.
  const result = [];
  for (let rank = 0; rank < limit && result.length < limit; rank++) {
    for (const queue of candidates) {
      if (queue[rank]) result.push(queue[rank]);
      if (result.length === limit) break;
    }
  }
  return result;
}

const screenVertex = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const blurFragment = /* glsl */`
varying vec2 vUv;
uniform sampler2D source;
uniform vec2 stepUV;
uniform bool wide;
void main() {
  vec3 color = texture2D(source, vUv).rgb * 6.0;
  color += 4.0 * (texture2D(source, vUv - stepUV).rgb + texture2D(source, vUv + stepUV).rgb);
  color += texture2D(source, vUv - 2.0 * stepUV).rgb + texture2D(source, vUv + 2.0 * stepUV).rgb;
  if (wide) color += 0.5 * (texture2D(source, vUv - 3.0 * stepUV).rgb + texture2D(source, vUv + 3.0 * stepUV).rgb);
  gl_FragColor = vec4(color / (wide ? 17.0 : 16.0), 1.0);
}`;

const outputFragment = /* glsl */`
varying vec2 vUv;
uniform sampler2D source;
uniform sampler2D glow;
uniform float strength;
void main() {
  gl_FragColor = texture2D(source, vUv);
  gl_FragColor.rgb += strength * texture2D(glow, vUv).rgb;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const extractHeader = /* glsl */`
uniform sampler2D cityMainDepth;
uniform vec2 cityInvGlowSize;
`;

const extractOutput = /* glsl */`
  vec2 cityScreenUV = gl_FragCoord.xy * cityInvGlowSize;
  float cityDepth = texture2D(cityMainDepth, cityScreenUV).x;
  // A half-size sample can land between full-size depth samples on the same slope.
  float cityDepthTolerance = 0.0000003 + min(0.00005, 0.26 * fwidth(gl_FragCoord.z));
  if (gl_FragCoord.z > cityDepth + cityDepthTolerance) discard;
  vec3 cityBloom = totalEmissiveRadiance;
  float cityPeak = max(cityBloom.r, max(cityBloom.g, cityBloom.b));
  cityBloom *= smoothstep(0.13, 0.43, cityPeak);
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      cityBloom *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      cityBloom *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
  #endif
  if (cityPeak < 0.13) discard;
  gl_FragColor = vec4(cityBloom, 1.0);
  return;
`;

function createTarget(width, height, depth = false) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: depth, depthTexture: depth ? new THREE.DepthTexture(width, height, THREE.UnsignedIntType) : null,
  });
}

export function createSelectiveBloom(renderer) {
  const size = new THREE.Vector2();
  const invGlowSize = {value: new THREE.Vector2()};
  const mainDepth = {value: null};
  const variants = new Map();
  const sourceScene = new THREE.Scene();
  sourceScene.background = new THREE.Color(0);
  const meshPool = [], instancePool = [];
  let targets, screen, unsupported = false, lost = false, disposed = false;
  let stats = {reason:'idle', extraDrawCalls:0, redrawTriangles:0, batches:0};

  function release() {
    if (targets) for (const target of Object.values(targets)) target.dispose();
    targets = undefined;
    mainDepth.value = null;
    if (screen) {
      screen.blur.uniforms.source.value = null;
      screen.output.uniforms.source.value = null;
      screen.output.uniforms.glow.value = null;
    }
    stats = {reason:'idle', extraDrawCalls:0, redrawTriangles:0, batches:0};
  }

  function releasePasses() {
    release();
    for (const {dispose} of variants.values()) dispose();
    screen?.geometry.dispose();
    screen?.blur.dispose();
    screen?.output.dispose();
    screen = undefined;
    meshPool.length = instancePool.length = 0;
  }

  function restoreTarget(target, face, mip) {
    renderer.setRenderTarget(target, face, mip);
  }

  function ensureTargets() {
    if (unsupported) return false;
    if (!renderer.extensions?.has?.('EXT_color_buffer_float') || !renderer.renderLists?.get ||
        renderer.capabilities?.reversedDepthBuffer || renderer.capabilities?.logarithmicDepthBuffer) {
      unsupported = true;
      return false;
    }
    const gl = renderer.getContext();
    const {x:width, y:height} = renderer.getDrawingBufferSize(size);
    if (targets?.main.width === width && targets.main.height === height) return true;
    release();
    const w = Math.max(1, Math.ceil(width / 2)), h = Math.max(1, Math.ceil(height / 2));
    const previous = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace?.(), mip = renderer.getActiveMipmapLevel?.();
    try {
      targets = {main:createTarget(width,height,true), glow:createTarget(w,h), blur:createTarget(w,h)};
      for (const target of Object.values(targets)) {
        renderer.setRenderTarget(target);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete bloom framebuffer');
      }
      mainDepth.value = targets.main.depthTexture;
      invGlowSize.value.set(1 / w, 1 / h);
    } catch {
      release();
      unsupported = true;
    } finally {
      restoreTarget(previous, face, mip);
    }
    return Boolean(targets);
  }

  function extractionMaterial(original) {
    let record = variants.get(original);
    if (!record) {
      const material = original.clone();
      material.toneMapped = false;
      material.depthTest = material.depthWrite = false;
      material.blending = THREE.NoBlending;
      material.onBeforeCompile = (shader, glRenderer) => {
        original.onBeforeCompile.call(original, shader, glRenderer);
        shader.uniforms.cityMainDepth = mainDepth;
        shader.uniforms.cityInvGlowSize = invGlowSize;
        shader.fragmentShader = extractHeader + shader.fragmentShader.replace('#include <opaque_fragment>', extractOutput);
      };
      material.customProgramCacheKey = () => `city-bloom:${original.customProgramCacheKey()}`;
      const dispose = () => {
        material.dispose();
        original.removeEventListener('dispose', dispose);
        variants.delete(original);
      };
      record = {material, dispose};
      variants.set(original, record);
      original.addEventListener('dispose', dispose);
    }
    record.material.emissiveIntensity = original.emissiveIntensity;
    record.material.emissive.copy(original.emissive);
    return record.material;
  }

  function fillSource(batches, quality) {
    let meshes = 0, instances = 0;
    for (const {object, material, geometry} of batches) {
      let proxy;
      if (object.isInstancedMesh) {
        const index = instances++;
        proxy = instancePool[index] ??= new THREE.InstancedMesh(geometry, material, 0);
        proxy.instanceMatrix = object.instanceMatrix;
        proxy.instanceColor = object.instanceColor;
        proxy.count = object.name === 'traffic-lights' ? Math.min(object.count, quality === 'high' ? 16 : 10) : object.count;
      } else {
        const index = meshes++;
        proxy = meshPool[index] ??= new THREE.Mesh(geometry, material);
      }
      proxy.geometry = geometry;
      proxy.material = extractionMaterial(material);
      proxy.matrix.copy(object.matrixWorld);
      proxy.matrixAutoUpdate = false;
      proxy.matrixWorldNeedsUpdate = true;
      proxy.layers.mask = object.layers.mask;
      proxy.frustumCulled = false;
      sourceScene.add(proxy);
    }
  }

  function getScreen() {
    if (screen) return screen;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0],3));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute([0,0, 2,0, 0,2],2));
    const make = (fragmentShader, uniforms, toneMapped) => new THREE.ShaderMaterial({
      vertexShader:screenVertex, fragmentShader, uniforms, toneMapped, depthTest:false, depthWrite:false,
    });
    const blur = make(blurFragment,{source:{value:null},stepUV:{value:new THREE.Vector2()},wide:{value:false}},false);
    const output = make(outputFragment,{source:{value:null},glow:{value:null},strength:{value:0}},true);
    const mesh = new THREE.Mesh(geometry, output);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    return screen = {geometry, blur, output, mesh, scene, camera:new THREE.Camera()};
  }

  function render(scene, camera, options, setGeometryHalo = () => {}) {
    const limit = bloomBatchLimit(options);
    if (disposed || lost) return false;
    if (!limit || !ensureTargets()) {
      if (targets) release();
      stats.reason = limit ? 'unavailable' : 'direct';
      setGeometryHalo(false);
      renderer.render(scene,camera);
      return false;
    }

    const {main, glow, blur} = targets;
    const pass = getScreen();
    const previous = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace?.(), mip = renderer.getActiveMipmapLevel?.();
    const autoClear = renderer.autoClear;
    const info = renderer.info;
    const autoReset = info.autoReset;
    if (autoReset) info.reset();
    info.autoReset = false;
    try {
      const wide = options.quality === 'high' && !options.mobile;
      setGeometryHalo(true);
      renderer.setRenderTarget(main);
      renderer.render(scene,camera);
      const batches = selectBatches(renderer.renderLists.get(scene,0).opaque,limit);
      const before = info.render.calls, triangles = info.render.triangles;
      fillSource(batches,options.quality);
      sourceScene.fog = scene.fog;
      renderer.autoClear = true;
      renderer.setRenderTarget(glow);
      renderer.render(sourceScene,camera);
      const redrawTriangles = info.render.triangles - triangles;

      if (batches.length) {
        pass.mesh.material = pass.blur;
        pass.blur.uniforms.wide.value = wide;
        pass.blur.uniforms.source.value = glow.texture;
        pass.blur.uniforms.stepUV.value.set(1 / glow.width, 0);
        renderer.setRenderTarget(blur);
        renderer.render(pass.scene,pass.camera);
        pass.blur.uniforms.source.value = blur.texture;
        pass.blur.uniforms.stepUV.value.set(0, 1 / glow.height);
        renderer.setRenderTarget(glow);
        renderer.render(pass.scene,pass.camera);
      }

      pass.mesh.material = pass.output;
      pass.output.uniforms.source.value = main.texture;
      pass.output.uniforms.glow.value = glow.texture;
      pass.output.uniforms.strength.value = 0.30 * THREE.MathUtils.smoothstep(options.glow ?? 1, .22, .8);
      restoreTarget(previous, face, mip);
      renderer.render(pass.scene,pass.camera);
      stats = {reason:'active',extraDrawCalls:info.render.calls-before,redrawTriangles,batches:batches.length,taps:wide?7:5};
      return true;
    } finally {
      sourceScene.clear();
      sourceScene.fog = null;
      for (const proxy of [...meshPool,...instancePool]) {
        proxy.geometry = proxy.material = null;
        if (proxy.isInstancedMesh) proxy.instanceMatrix = proxy.instanceColor = null;
      }
      restoreTarget(previous, face, mip);
      renderer.autoClear = autoClear;
      info.autoReset = autoReset;
    }
  }

  return {
    render, release,
    resize() {
      if (!targets) return;
      renderer.getDrawingBufferSize(size);
      if (size.x !== targets.main.width || size.y !== targets.main.height) release();
    },
    contextLost() {lost = true; releasePasses();},
    contextRestored() {lost = unsupported = false; release();},
    get bytes() {return targets ? 12 * targets.main.width * targets.main.height + 16 * targets.glow.width * targets.glow.height : 0;},
    evidence() {return {...stats, targets:targets ? 3 : 0, bytes:this.bytes};},
    dispose() {
      if (disposed) return;
      disposed = true;
      releasePasses();
    },
  };
}
