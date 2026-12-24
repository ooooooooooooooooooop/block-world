import * as THREE from 'three';

export const MAX_RAIN_SPLASHES = 96;
export const MAX_RAIN_RINGS = 64;

const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({ enabled: false, maxSplashes: 0, maxRings: 0, radius: 0, probesPerFrame: 0 }),
  medium: Object.freeze({ enabled: true, maxSplashes: 48, maxRings: 32, radius: 14, probesPerFrame: 12 }),
  high: Object.freeze({ enabled: true, maxSplashes: MAX_RAIN_SPLASHES, maxRings: MAX_RAIN_RINGS, radius: 18, probesPerFrame: 12 }),
});

const MOBILE_SCALE = 0.6;
const WATER_NAME_RE = /water|river|lake|pond/i;

function resolvePreset(quality, mobile) {
  const base = QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.medium;
  if (!base.enabled) return base;
  if (!mobile) return base;
  return {
    enabled: true,
    maxSplashes: Math.max(16, Math.round(base.maxSplashes * MOBILE_SCALE)),
    maxRings: Math.max(12, Math.round(base.maxRings * MOBILE_SCALE)),
    radius: base.radius,
    probesPerFrame: Math.max(8, Math.round(base.probesPerFrame * MOBILE_SCALE)),
  };
}

function isExcludedObject(obj) {
  if (!obj) return true;
  if (obj.userData?.decorativeVisual) return true;
  const name = obj.name;
  return name === 'city-rain' || name === 'city-sky' || name === 'city-water-local-ripples'
    || name === 'rain-impact-splashes' || name === 'rain-impact-rings';
}

export function isWaterSurfaceObject(obj) {
  if (!obj) return false;
  if (obj.userData?.surfaceKind === 'water' || obj.userData?.isWater === true) return true;
  const mat = obj.material;
  if (mat?.userData?.isWater === true || mat?.userData?.surfaceKind === 'water') return true;
  if (typeof mat?.customProgramCacheKey === 'function') {
    const key = mat.customProgramCacheKey();
    if (typeof key === 'string' && key.startsWith('city-water')) return true;
  }
  return typeof obj.name === 'string' && WATER_NAME_RE.test(obj.name);
}

function createSplashGeometry() {
  // Two crossed vertical quads rooted at y = 0 so splashes sit on the ground without floating.
  const hw = 0.085;
  const h = 0.14;
  const positions = new Float32Array([
    -hw, 0, 0,   hw, 0, 0,   hw, h, 0,  -hw, h, 0,
     0, 0, -hw,  0, 0, hw,   0, h, hw,   0, h, -hw,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,  0, 1,
  ]);
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

function createSplashMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
attribute float aProgress;
varying float vProgress;
varying vec2 vUv;
void main() {
  vProgress = aProgress;
  vUv = uv;
  vec3 pos = position;
  pos.xz *= 1.0 + aProgress * 0.65 * uv.y;
  vec4 mvPosition = vec4(pos, 1.0);
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * mvPosition;
}
`,
    fragmentShader: /* glsl */`
varying float vProgress;
varying vec2 vUv;
void main() {
  float centerX = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float crown = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  float droplets = smoothstep(0.18, 0.85, centerX) * crown;
  float fade = 1.0 - smoothstep(0.28, 1.0, vProgress);
  float alpha = droplets * fade * 0.62;
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(0.76, 0.86, 0.96, alpha);
  #include <colorspace_fragment>
}
`,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function createRingGeometry() {
  const geometry = new THREE.RingGeometry(0.66, 1.0, 20);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function createRingMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
attribute float aProgress;
varying float vProgress;
varying float vRadial;
void main() {
  vProgress = aProgress;
  vRadial = length(position.xz);
  vec4 mvPosition = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * mvPosition;
}
`,
    fragmentShader: /* glsl */`
varying float vProgress;
varying float vRadial;
void main() {
  float band = smoothstep(0.66, 0.78, vRadial) * (1.0 - smoothstep(0.88, 1.0, vRadial));
  float fade = pow(max(0.0, 1.0 - vProgress), 1.45);
  float alpha = band * fade * 0.54;
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(0.72, 0.86, 0.97, alpha);
  #include <colorspace_fragment>
}
`,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function allocatePool(capacity) {
  return {
    count: 0,
    worldX: new Float64Array(capacity),
    y: new Float32Array(capacity),
    worldZ: new Float64Array(capacity),
    age: new Float32Array(capacity),
    duration: new Float32Array(capacity),
    scale: new Float32Array(capacity),
    yaw: new Float32Array(capacity),
  };
}

function removePoolIndex(pool, index) {
  const last = pool.count - 1;
  if (index !== last) {
    pool.worldX[index] = pool.worldX[last];
    pool.y[index] = pool.y[last];
    pool.worldZ[index] = pool.worldZ[last];
    pool.age[index] = pool.age[last];
    pool.duration[index] = pool.duration[last];
    pool.scale[index] = pool.scale[last];
    pool.yaw[index] = pool.yaw[last];
  }
  pool.count = last;
}

export function createRainImpactFx({
  scene,
  parent = scene,
  quality = 'medium',
  mobile = false,
  cameraRelativeParent = false,
  sampleSurface = null,
} = {}) {
  const group = new THREE.Group();
  group.name = 'rain-impact-fx';
  group.userData = { decorativeVisual: true, estimated: true };

  const splashGeometry = createSplashGeometry();
  const splashProgress = new Float32Array(MAX_RAIN_SPLASHES);
  const splashProgressAttr = new THREE.InstancedBufferAttribute(splashProgress, 1);
  splashProgressAttr.setUsage(THREE.DynamicDrawUsage);
  splashGeometry.setAttribute('aProgress', splashProgressAttr);
  const splashMaterial = createSplashMaterial();
  const splashMesh = new THREE.InstancedMesh(splashGeometry, splashMaterial, MAX_RAIN_SPLASHES);
  splashMesh.name = 'rain-impact-splashes';
  splashMesh.frustumCulled = false;
  splashMesh.castShadow = false;
  splashMesh.receiveShadow = false;
  splashMesh.raycast = () => {};
  splashMesh.userData = { decorativeVisual: true, estimated: true };
  splashMesh.count = 0;
  splashMesh.visible = false;
  splashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const ringGeometry = createRingGeometry();
  const ringProgress = new Float32Array(MAX_RAIN_RINGS);
  const ringProgressAttr = new THREE.InstancedBufferAttribute(ringProgress, 1);
  ringProgressAttr.setUsage(THREE.DynamicDrawUsage);
  ringGeometry.setAttribute('aProgress', ringProgressAttr);
  const ringMaterial = createRingMaterial();
  const ringMesh = new THREE.InstancedMesh(ringGeometry, ringMaterial, MAX_RAIN_RINGS);
  ringMesh.name = 'rain-impact-rings';
  ringMesh.frustumCulled = false;
  ringMesh.castShadow = false;
  ringMesh.receiveShadow = false;
  ringMesh.raycast = () => {};
  ringMesh.userData = { decorativeVisual: true, estimated: true };
  ringMesh.count = 0;
  ringMesh.visible = false;
  ringMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  group.add(splashMesh, ringMesh);
  if (parent?.add) parent.add(group);

  const splashes = allocatePool(MAX_RAIN_SPLASHES);
  const rings = allocatePool(MAX_RAIN_RINGS);
  const raycaster = new THREE.Raycaster();
  const rayOrigin = new THREE.Vector3();
  const rayDir = new THREE.Vector3(0, -1, 0);
  const scratchObj = new THREE.Object3D();

  let effectiveQuality = Object.hasOwn(QUALITY_PRESETS, quality) ? quality : 'medium';
  let preset = resolvePreset(effectiveQuality, mobile);
  let throttleScale = 1;
  let active = false;
  let disposed = false;
  let rngState = 0x5f3759df;

  function nextRandom() {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  }

  function clearPools() {
    splashes.count = 0;
    rings.count = 0;
    splashMesh.count = 0;
    splashMesh.visible = false;
    ringMesh.count = 0;
    ringMesh.visible = false;
  }

  function probeSceneSurface(worldX, worldZ, originX, originZ, cameraY) {
    if (!scene) return null;
    const sx = worldX - originX;
    const sz = worldZ - originZ;
    rayOrigin.set(sx, cameraY + 24, sz);
    raycaster.set(rayOrigin, rayDir);
    raycaster.far = 64;
    const hits = raycaster.intersectObject(scene, true);
    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i];
      const obj = hit.object;
      if (!obj || !obj.visible || isExcludedObject(obj)) continue;
      if (isWaterSurfaceObject(obj)) {
        return { kind: 'water', y: hit.point.y };
      }
      if (obj.material?.transparent) continue;
      if (hit.face && hit.face.normal.y < 0.45) continue;
      return { kind: 'ground', y: hit.point.y };
    }
    return null;
  }

  function querySurface(worldX, worldZ, originX, originZ, cameraY) {
    if (typeof sampleSurface === 'function') {
      const res = sampleSurface(worldX, worldZ, { originX, originZ, cameraY });
      if (!res || res.kind === 'none' || !Number.isFinite(res.y)) return null;
      if (res.kind !== 'ground' && res.kind !== 'water') return null;
      return res;
    }
    return probeSceneSurface(worldX, worldZ, originX, originZ, cameraY);
  }

  function spawnAt(camera, originX, originZ, cover) {
    const angle = nextRandom() * Math.PI * 2;
    const dist = Math.sqrt(nextRandom()) * preset.radius;
    const dx = Math.cos(angle) * dist;
    const dz = Math.sin(angle) * dist;
    const worldX = camera.position.x + originX + dx;
    const worldZ = camera.position.z + originZ + dz;
    const hit = querySurface(worldX, worldZ, originX, originZ, camera.position.y);
    if (!hit) return;
    // Skip drops that hit high rooftops far above eye level, and keep under-bridge shelter clear.
    if (hit.y > camera.position.y + 6.0) return;
    if (cover === 'bridge' && dist < 4.5 && hit.y > camera.position.y + 0.4) return;

    if (hit.kind === 'ground') {
      if (splashes.count >= preset.maxSplashes) return;
      const idx = splashes.count++;
      splashes.worldX[idx] = worldX;
      splashes.y[idx] = hit.y;
      splashes.worldZ[idx] = worldZ;
      splashes.age[idx] = 0;
      splashes.duration[idx] = 0.16 + nextRandom() * 0.08;
      splashes.scale[idx] = 0.8 + nextRandom() * 0.5;
      splashes.yaw[idx] = nextRandom() * Math.PI;
    } else if (hit.kind === 'water') {
      if (rings.count >= preset.maxRings) return;
      const idx = rings.count++;
      rings.worldX[idx] = worldX;
      rings.y[idx] = hit.y;
      rings.worldZ[idx] = worldZ;
      rings.age[idx] = 0;
      rings.duration[idx] = 0.45 + nextRandom() * 0.22;
      rings.scale[idx] = 0.36 + nextRandom() * 0.22;
      rings.yaw[idx] = 0;
    }
  }

  function retireOutOfRange(pool, camWorldX, camWorldZ, radiusSq) {
    for (let i = pool.count - 1; i >= 0; i -= 1) {
      const dx = pool.worldX[i] - camWorldX;
      const dz = pool.worldZ[i] - camWorldZ;
      if (dx * dx + dz * dz > radiusSq) removePoolIndex(pool, i);
    }
  }

  function uploadSplashes(camera, originX, originZ) {
    const offX = originX + (cameraRelativeParent ? camera.position.x : 0);
    const offY = cameraRelativeParent ? camera.position.y : 0;
    const offZ = originZ + (cameraRelativeParent ? camera.position.z : 0);
    for (let i = 0; i < splashes.count; i += 1) {
      const p = Math.max(0, Math.min(1, splashes.age[i] / splashes.duration[i]));
      const burst = Math.sin(p * Math.PI);
      const sXZ = splashes.scale[i] * (0.72 + 0.55 * p);
      const sY = splashes.scale[i] * (0.35 + 0.85 * burst);
      scratchObj.position.set(
        splashes.worldX[i] - offX,
        splashes.y[i] - offY + 0.008,
        splashes.worldZ[i] - offZ,
      );
      scratchObj.rotation.set(0, splashes.yaw[i], 0);
      scratchObj.scale.set(sXZ, sY, sXZ);
      scratchObj.updateMatrix();
      splashMesh.setMatrixAt(i, scratchObj.matrix);
      splashProgress[i] = p;
    }
    splashMesh.count = splashes.count;
    splashMesh.visible = splashes.count > 0;
    if (splashes.count > 0) {
      splashMesh.instanceMatrix.needsUpdate = true;
      splashProgressAttr.needsUpdate = true;
    }
  }

  function uploadRings(camera, originX, originZ) {
    const offX = originX + (cameraRelativeParent ? camera.position.x : 0);
    const offY = cameraRelativeParent ? camera.position.y : 0;
    const offZ = originZ + (cameraRelativeParent ? camera.position.z : 0);
    for (let i = 0; i < rings.count; i += 1) {
      const p = Math.max(0, Math.min(1, rings.age[i] / rings.duration[i]));
      const ease = 1 - (1 - p) * (1 - p);
      const radius = 0.07 + (rings.scale[i] - 0.07) * ease;
      scratchObj.position.set(
        rings.worldX[i] - offX,
        rings.y[i] - offY + 0.025,
        rings.worldZ[i] - offZ,
      );
      scratchObj.rotation.set(0, 0, 0);
      scratchObj.scale.set(radius, 1, radius);
      scratchObj.updateMatrix();
      ringMesh.setMatrixAt(i, scratchObj.matrix);
      ringProgress[i] = p;
    }
    ringMesh.count = rings.count;
    ringMesh.visible = rings.count > 0;
    if (rings.count > 0) {
      ringMesh.instanceMatrix.needsUpdate = true;
      ringProgressAttr.needsUpdate = true;
    }
  }

  return {
    group,
    splashMesh,
    ringMesh,
    setActive(value) {
      if (disposed) return;
      const next = Boolean(value) && preset.enabled;
      if (active === next) return;
      active = next;
      if (!active) clearPools();
    },
    setQuality(value) {
      if (disposed || !Object.hasOwn(QUALITY_PRESETS, value)) return;
      effectiveQuality = value;
      preset = resolvePreset(value, mobile);
      if (!preset.enabled) {
        active = false;
        clearPools();
        return;
      }
      if (splashes.count > preset.maxSplashes) splashes.count = preset.maxSplashes;
      if (rings.count > preset.maxRings) rings.count = preset.maxRings;
    },
    advance(dt) {
      if (disposed || !active || !Number.isFinite(dt) || dt <= 0) return;
      for (let i = splashes.count - 1; i >= 0; i -= 1) {
        splashes.age[i] += dt;
        if (splashes.age[i] >= splashes.duration[i]) removePoolIndex(splashes, i);
      }
      for (let i = rings.count - 1; i >= 0; i -= 1) {
        rings.age[i] += dt;
        if (rings.age[i] >= rings.duration[i]) removePoolIndex(rings, i);
      }
    },
    syncFrame(camera, originX = 0, originZ = 0, cover = 'outdoor') {
      if (disposed) return;
      if (!active || !preset.enabled || cover === 'interior' || !camera) {
        clearPools();
        return;
      }
      const camWorldX = camera.position.x + originX;
      const camWorldZ = camera.position.z + originZ;
      retireOutOfRange(splashes, camWorldX, camWorldZ, preset.radius * preset.radius);
      retireOutOfRange(rings, camWorldX, camWorldZ, preset.radius * preset.radius);

      const needRefill = splashes.count < preset.maxSplashes || rings.count < preset.maxRings;
      if (needRefill) {
        const budget = preset.probesPerFrame > 0
          ? Math.max(1, Math.min(preset.probesPerFrame, Math.round(preset.probesPerFrame * throttleScale)))
          : 0;
        for (let i = 0; i < budget; i += 1) {
          if (splashes.count >= preset.maxSplashes && rings.count >= preset.maxRings) break;
          spawnAt(camera, originX, originZ, cover);
        }
      }

      uploadSplashes(camera, originX, originZ);
      uploadRings(camera, originX, originZ);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      active = false;
      clearPools();
      group.parent?.remove(group);
      if (typeof splashMesh?.dispose === 'function') splashMesh.dispose();
      if (typeof ringMesh?.dispose === 'function') ringMesh.dispose();
      splashGeometry.dispose();
      splashMaterial.dispose();
      ringGeometry.dispose();
      ringMaterial.dispose();
    },
    setThrottleScale(value) {
      if (disposed || !Number.isFinite(value)) return;
      throttleScale = Math.max(0.4, Math.min(1, value));
    },
    evidence() {
      const effectiveProbes = preset.probesPerFrame > 0
        ? Math.max(1, Math.min(preset.probesPerFrame, Math.round(preset.probesPerFrame * throttleScale)))
        : 0;
      return {
        quality: effectiveQuality,
        enabled: preset.enabled,
        active,
        activeSplashes: splashes.count,
        activeRings: rings.count,
        probesPerFrame: effectiveProbes,
        maxProbesPerFrame: preset.probesPerFrame,
        throttleScale,
        drawCalls: Number(splashMesh.visible) + Number(ringMesh.visible),
        disposed,
      };
    },
  };
}
