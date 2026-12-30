import * as THREE from 'three';
import {SHADOW_TARGET_MOVE_METRES, snapShadowTarget} from './city-lighting.mjs';

// Authored practical splits (λ = 0.7), in view-space metres.
const high = Object.freeze([.5, 28, 160, 900]);
export const CASCADE_SPLITS = Object.freeze({
  low: Object.freeze([]), medium: Object.freeze([.5, 60, 420]), high, ultra: high,
});
const FAR_MOVEMENT = 64;
const FAR_DIRECTION_DOT = Math.cos(THREE.MathUtils.degToRad(.15));
const CASTER_REACH = 600;

function shadowShader(count, splits) {
  const fadeStart = index => (splits[index + 1] - .10 * (splits[index + 1] - splits[index])).toFixed(3);
  const sampling = (index, lower, blend) => `
    if (cityShadowDepth >= ${lower} && cityShadowDepth < ${splits[index + 1]}.0) {
      DirectionalLightShadow cityCascade = directionalLightShadows[${index}];
      float citySample = getShadow(directionalShadowMap[${index}], cityCascade.shadowMapSize,
        cityCascade.shadowIntensity, cityCascade.shadowBias * citySlopeScale, abs(cityCascade.shadowRadius),
        vDirectionalShadowCoord[${index}]);
      cityShadow = mix(cityShadow, citySample, ${blend});
    }`;
  // Sample back to front so the overlap can fade into the cascade behind it.
  let source = '';
  for (let index = count - 1; index >= 0; index--) {
    const lower = index === 0 ? '0.0' : `${fadeStart(index - 1)}`;
    const band = `1.0 - smoothstep(${fadeStart(index)}, ${splits[index + 1]}.0, cityShadowDepth)`;
    const rain = index === 0 ? 'if (!cityRainShadow)' : '';
    source += `${rain} {${sampling(index, index === 1 ? `(cityRainShadow ? 0.0 : ${lower})` : lower, band)}}`;
  }
  return source;
}

function installCascadeShader() {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  if (chunk.includes('cityCascadeSun')) return;
  const nativeShadow = 'directionalLightShadow = directionalLightShadows[ i ];';
  const start = chunk.indexOf(nativeShadow);
  const end = chunk.indexOf('#endif', start);
  if (start < 0 || end < 0) throw new Error('Three directional shadow shader changed');
  THREE.ShaderChunk.lights_fragment_begin = chunk.slice(0, start) + /* glsl */`
    #if NUM_DIR_LIGHT_SHADOWS == 2 || NUM_DIR_LIGHT_SHADOWS == 3
    // A negative filter radius marks our final shadow-only light. Ordinary
    // Three scenes with multiple directional lights retain their native path.
    {
    bool cityCascadeSun = directionalLightShadows[NUM_DIR_LIGHT_SHADOWS - 1].shadowRadius < 0.0;
    if (cityCascadeSun && UNROLLED_LOOP_INDEX == 0) {
      if (directLight.visible && receiveShadow) {
        float cityShadow = 1.0;
        float cityShadowDepth = vViewPosition.z;
        float cityNdotL = clamp(dot(geometryNormal, directLight.direction), 0.0, 1.0);
        float citySlope = 1.0 - cityNdotL;
        float citySlopeScale = 1.0 + 1.15 * citySlope * citySlope;
        bool cityRainShadow = directionalLightShadows[0].shadowIntensity == 0.0;
        #if NUM_DIR_LIGHT_SHADOWS == 2
        ${shadowShader(2, CASCADE_SPLITS.medium)}
        #else
        ${shadowShader(3, high)}
        #endif
        directLight.color *= cityShadow;
      }
    } else if (!cityCascadeSun) {
    #endif
    ${chunk.slice(start, end)}
    #if NUM_DIR_LIGHT_SHADOWS == 2 || NUM_DIR_LIGHT_SHADOWS == 3
    }
    }
    #endif
  ` + chunk.slice(end);
}

function releaseLight(light) {
  light.shadow.dispose();
  light.shadow.map = null;
  light.shadow.mapPass = null;
  light.shadow.needsUpdate = false;
}

export function computeCascadeShadowBias(extent, mapSize, sunElevation, isNear = true, cascadeIndex = isNear ? 0 : 1) {
  const safeMap = Math.max(256, Number.isFinite(mapSize) ? mapSize : 1024);
  const safeExtent = Math.max(16, Number.isFinite(extent) ? extent : 80);
  const texel = (2 * safeExtent) / safeMap;
  const depthRange = 2 * safeExtent + CASTER_REACH + 2.5;
  const texelDepth = texel / depthRange;
  const elevation = THREE.MathUtils.clamp(Number.isFinite(sunElevation) ? sunElevation : 0.5, 0.12, 1);
  const grazing = 1 - elevation;
  const level = isNear ? 0 : Math.max(1, Number.isFinite(cascadeIndex) ? Math.floor(cascadeIndex) : 1);
  if (level === 0) {
    return {
      normalBias: THREE.MathUtils.clamp(texel * (1.75 + 1.55 * grazing), 0.14, 0.44),
      bias: -THREE.MathUtils.clamp(texelDepth * (4.4 + 5.6 * grazing) + 0.00018 * grazing, 0.00048, 0.0020),
    };
  }
  if (level === 1) {
    return {
      normalBias: THREE.MathUtils.clamp(texel * (1.52 + 1.05 * grazing), 0.24, 0.84),
      bias: -THREE.MathUtils.clamp(texelDepth * (3.8 + 4.4 * grazing) + 0.00022 * grazing, 0.00072, 0.0029),
    };
  }
  return {
    normalBias: THREE.MathUtils.clamp(texel * (1.32 + 0.75 * grazing), 0.36, 1.42),
    bias: -THREE.MathUtils.clamp(texelDepth * (3.4 + 3.8 * grazing) + 0.00024 * grazing, 0.00094, 0.0039),
  };
}

export function createCascadedShadows(scene, sun) {
  installCascadeShader();
  const far = [1, 2].map(index => {
    const light = new THREE.DirectionalLight(0xffffff, 0);
    light.name = `city-sun-shadow-${index}`;
    scene.add(light, light.target);
    return {light, anchor: new THREE.Vector3(), basis: null, version: -1, extent: 0};
  });
  for (const light of [sun, ...far.map(cascade => cascade.light)]) {
    light.shadow.autoUpdate = false;
    light.shadow.bias = -.00050;
    light.shadow.normalBias = .14;
  }

  const eye = new THREE.Vector3(), origin = new THREE.Vector3(), lastOrigin = new THREE.Vector3();
  const center = new THREE.Vector3(), shift = new THREE.Matrix4();
  const nearAnchor = new THREE.Vector3();
  let splits = CASCADE_SPLITS.low, currentMapSize = 0, mode = 'off', nearBasis, basis, viewScale = 1;

  function place(light, anchor, lightBasis, extent, cascadeIndex = light === sun ? 0 : 1) {
    const shadow = light.shadow, camera = shadow.camera;
    const tuned = computeCascadeShadowBias(extent, shadow.mapSize.x, lightBasis.direction.y, light === sun, cascadeIndex);
    shadow.normalBias = tuned.normalBias;
    shadow.bias = tuned.bias;
    if (camera.right !== extent) {
      camera.left = camera.bottom = -extent;
      camera.right = camera.top = extent;
      camera.far = 2 * extent + CASTER_REACH + camera.near + 2;
      camera.updateProjectionMatrix();
    }
    camera.up.copy(lightBasis.up);
    snapShadowTarget(anchor, shadow, center, lightBasis);
    light.target.position.copy(center).sub(origin);
    light.position.copy(light.target.position).addScaledVector(lightBasis.direction, extent + CASTER_REACH);
    light.updateWorldMatrix(true, false);
    light.target.updateWorldMatrix(true, false);
  }

  function extentAt(depth, slack) {
    // A sphere around the eye covers all yaw/pitch angles without invalidating
    // cached maps on camera turns. Quantization gives the projection stable texels.
    return Math.ceil((depth * viewScale + slack) / 8) * 8;
  }

  function release() {
    releaseLight(sun);
    for (const cascade of far) {
      releaseLight(cascade.light);
      cascade.basis = null;
    }
    nearBasis = null;
  }

  function setQuality(quality) {
    const next = CASCADE_SPLITS[quality];
    if (!next) return;
    const size = quality === 'ultra' ? 2048 : quality === 'high' ? 1536 : 1024;
    if (next === splits && size === currentMapSize) return;
    release();
    splits = next;
    currentMapSize = size;
    for (const light of [sun, ...far.map(cascade => cascade.light)]) light.shadow.mapSize.setScalar(size);
    setMode(mode);
  }

  function setMode(next) {
    mode = next;
    const count = splits.length - 1;
    const enabled = count > 0 && mode !== 'off';
    const rain = mode === 'rain';
    const muted = mode === 'muted';
    sun.castShadow = enabled;
    // The near map keeps its slot in rain/muted, but is neither drawn nor sampled.
    sun.shadow.intensity = (rain || muted) ? 0 : 1;
    if (!enabled || rain || muted) sun.shadow.needsUpdate = false;
    for (const [index, cascade] of far.entries()) {
      const {light} = cascade;
      light.castShadow = enabled && index + 1 < count;
      light.visible = light.castShadow;
      light.shadow.intensity = muted ? 0 : (rain ? .35 : 1);
      light.shadow.radius = (index + 2 === count ? -1 : 1) * (rain ? 3 : 1.35);
      if ((!light.castShadow || muted) && light.shadow.needsUpdate) {
        light.shadow.needsUpdate = false;
        if (!light.castShadow) cascade.basis = null;
      }
    }
    return enabled;
  }

  function stageNear(camera, directionBasis, originX, originZ) {
    basis = directionBasis;
    if (sun.shadow.map && (origin.x !== originX || origin.z !== originZ)) {
      shift.makeTranslation(originX - origin.x, 0, originZ - origin.z);
      sun.shadow.matrix.multiply(shift);
    }
    origin.set(originX, 0, originZ);
    eye.copy(camera.position).add(origin);
    const projection = camera.projectionMatrix.elements;
    viewScale = Math.hypot(1, (1 + Math.abs(projection[8])) / projection[0], (1 + Math.abs(projection[9])) / projection[5]);
    const nearMove = Math.max(SHADOW_TARGET_MOVE_METRES, 12);
    if (!nearBasis || nearBasis.direction.distanceToSquared(basis.direction) >= .002 ** 2 ||
        eye.distanceToSquared(nearAnchor) >= nearMove ** 2) {
      nearBasis = basis;
      nearAnchor.copy(eye);
    }
    place(sun, nearAnchor, nearBasis, Math.max(80, extentAt(splits[1] ?? 0, nearMove + 4)), 0);
  }

  function syncFar(pageVersion, { maxUpdatesPerFrame = far.length } = {}) {
    if (mode === 'muted') return false;
    const rebased = !lastOrigin.equals(origin);
    if (rebased) shift.makeTranslation(origin.x - lastOrigin.x, 0, origin.z - lastOrigin.z);
    let pending = false;
    let updatedThisFrame = 0;
    for (const [index, cascade] of far.entries()) {
      const {light} = cascade;
      if (!light.castShadow || !basis) continue;
      const extent = extentAt(splits[index + 2], FAR_MOVEMENT + 12);
      const needsInit = !light.shadow.map || !cascade.basis;
      const needsRefresh = needsInit || cascade.version !== pageVersion || extent !== cascade.extent ||
          cascade.basis.direction.dot(basis.direction) < FAR_DIRECTION_DOT ||
          cascade.anchor.distanceToSquared(eye) > FAR_MOVEMENT ** 2;
      if (needsInit || (needsRefresh && updatedThisFrame < maxUpdatesPerFrame)) {
        cascade.anchor.copy(eye);
        cascade.basis = basis;
        cascade.extent = extent;
        cascade.version = pageVersion;
        place(light, cascade.anchor, basis, extent, index + 1);
        light.shadow.needsUpdate = true;
        updatedThisFrame++;
      } else if (rebased) {
        place(light, cascade.anchor, cascade.basis, extent, index + 1);
        // Translate the cached map's sampling transform into the new origin.
        light.shadow.matrix.multiply(shift);
      }
      pending ||= light.shadow.needsUpdate;
    }
    lastOrigin.copy(origin);
    return pending;
  }

  return {farLights: far.map(cascade => cascade.light), setQuality, setMode, stageNear, syncFar, release};
}
