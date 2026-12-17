import * as THREE from 'three';
import { computeAdaptiveAoParams } from './voxel-grammar.mjs';
import { DEFAULT_ART_PROFILE_ID, resolveArtProfileConfig } from './art-profile.mjs';

export const GTAO_MAX_SLICES = 6;
export const GTAO_MAX_TAPS = 6;
export const GTAO_FALLBACK_SAMPLES = Object.freeze({ slices: 2, taps: 3 });
const GTAO_CONTACT_BOOST_MAX = 4;
const GTAO_TIERS = Object.freeze(['ultra', 'high', 'medium', 'low']);

function normalizeGtaoTier(tier) {
  return GTAO_TIERS.includes(tier) ? tier : 'high';
}

function clampSampleCount(value, fallback, max) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(max, n) : fallback;
}

function normalizeContactBoost(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(GTAO_CONTACT_BOOST_MAX, Math.max(0, n)) : 0;
}

// Reads the existing art-profile `ao.byTier[tier].slices/taps` fields (no new
// art-profile fields) and clamps to the constant GLSL ES 1.00 loop bounds.
export function resolveGtaoConfig(options = {}) {
  const profileId = typeof options.profileId === 'string' ? options.profileId : DEFAULT_ART_PROFILE_ID;
  const tier = normalizeGtaoTier(options.tier);
  const aoTier = resolveArtProfileConfig(profileId, tier).ao ?? {};
  const slices = clampSampleCount(options.slices ?? aoTier.slices, GTAO_FALLBACK_SAMPLES.slices, GTAO_MAX_SLICES);
  const taps = clampSampleCount(options.taps ?? aoTier.taps, GTAO_FALLBACK_SAMPLES.taps, GTAO_MAX_TAPS);
  return Object.freeze({
    profileId,
    tier,
    slices,
    taps,
    contactBoost: normalizeContactBoost(options.contactBoost),
    samples: slices * taps * 2,
  });
}

const vertex = /* glsl */`
varying vec2 uvScreen;
void main() {
  uvScreen = position.xy * .5 + .5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const viewDepth = /* glsl */`
uniform sampler2D sceneDepth;
uniform vec2 clipPlanes;
float linearDepth(float depth) {
  return clipPlanes.x / (1.0 - depth * (1.0 - clipPlanes.x / clipPlanes.y));
}`;

const horizon = /* glsl */`
${viewDepth}
uniform vec2 depthTexel;
uniform vec2 viewScale;
uniform vec2 viewOffset;
uniform float uAoRadius;
uniform float uAoStrength;
uniform float uAoFadeStart;
uniform float uAoFadeEnd;
uniform float uAoMaxUvTexels;
uniform int uAoSlices;
uniform int uAoTaps;
uniform float uAoContactBoost;
varying vec2 uvScreen;

vec3 reconstruct(vec2 uv, float depth) {
  float z = linearDepth(depth);
  return vec3((uv * 2.0 - 1.0 + viewOffset) * viewScale * z, -z);
}

vec3 positionAt(vec2 uv) {
  uv = (floor(uv / depthTexel) + .5) * depthTexel;
  uv = clamp(uv, .5 * depthTexel, 1.0 - .5 * depthTexel);
  return reconstruct(uv, texture2D(sceneDepth, uv).r);
}

float raiseHorizon(float cosine, vec3 delta, vec3 toEye) {
  float distanceSq = dot(delta, delta);
  float falloff = clamp(1.0 - distanceSq / max(uAoRadius * uAoRadius, 1e-4), 0.0, 1.0);
  float direction = dot(delta, toEye) * inversesqrt(max(distanceSq, 1e-7));
  float raiseAmount = max(direction - cosine, 0.0) * falloff * step(1e-7, distanceSq);
  if (uAoContactBoost > 0.0) {
    float nearWeight = 1.0 - smoothstep(0.0, uAoRadius * 0.5, sqrt(max(distanceSq, 0.0)));
    raiseAmount *= 1.0 + uAoContactBoost * nearWeight;
  }
  return cosine + raiseAmount;
}

float integrateArc(vec2 cosine, vec2 normal) {
  cosine = clamp(cosine, -1.0, 1.0);
  vec2 sine = sqrt(max(1.0 - cosine * cosine, vec2(0.0)));
  vec2 arc = acos(cosine);
  return .5 * (normal.x * (arc.y - arc.x + sine.x * cosine.x - sine.y * cosine.y) +
    normal.y * (2.0 - dot(cosine, cosine)));
}

void main() {
  vec2 uv = (floor(uvScreen / depthTexel) + .5) * depthTexel;
  float depth = texture2D(sceneDepth, uv).r;
  vec3 p = reconstruct(uv, depth);
  if (depth >= 1.0 || -p.z >= uAoFadeEnd) {
    gl_FragColor = vec4(1.0, depth >= 1.0 ? 0.0 : -p.z, 0.0, 1.0);
    return;
  }

  vec3 left = p - positionAt(uv - vec2(depthTexel.x, 0.0));
  vec3 right = positionAt(uv + vec2(depthTexel.x, 0.0)) - p;
  vec3 down = p - positionAt(uv - vec2(0.0, depthTexel.y));
  vec3 up = positionAt(uv + vec2(0.0, depthTexel.y)) - p;
  vec3 n = cross(abs(left.z) < abs(right.z) ? left : right,
    abs(down.z) < abs(up.z) ? down : up);
  vec3 toEye = normalize(-p);
  n = dot(n, n) > 1e-12 ? normalize(n) : toEye;
  n *= dot(n, toEye) < 0.0 ? -1.0 : 1.0;

  // Rotated slices, each with depth taps in both directions; slice/tap counts
  // come from art-profile ao.byTier (uAoSlices/uAoTaps). The screen-space
  // pattern has no temporal component so still shots stay noise-free.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  float angle = noise * 1.57079633;
  vec2 axis = vec2(cos(angle), sin(angle));
  vec2 uvRadius = clamp(uAoRadius / (-2.0 * p.z * viewScale), 2.0 * depthTexel, uAoMaxUvTexels * depthTexel);
  float slices = max(float(uAoSlices), 1.0);
  float taps = max(float(uAoTaps), 1.0);
  float stepAngle = 3.14159265 / slices;
  // Two slices keep the exact 90-degree rotation of the original 2x3 pattern.
  vec2 axisStep = uAoSlices == 2 ? vec2(0.0, 1.0) : vec2(cos(stepAngle), sin(stepAngle));
  float visibility = 0.0;
  for (int slice = 0; slice < 6; slice++) {
    if (slice >= uAoSlices) break;
    vec3 bitangent = normalize(cross(vec3(axis, 0.0), toEye));
    vec3 tangent = cross(bitangent, toEye);
    vec3 sliceNormal = n - bitangent * dot(n, bitangent);
    float lengthN = length(sliceNormal);
    sliceNormal /= max(lengthN, 1e-5);
    float tangentCos = dot(toEye, cross(sliceNormal, bitangent));
    vec2 openHorizon = vec2(tangentCos, -tangentCos);
    vec2 cosine = openHorizon;
    for (int tap = 1; tap <= 6; tap++) {
      if (tap > uAoTaps) break;
      float t = (float(tap) - .35 + .35 * noise) / taps;
      vec2 offset = axis * uvRadius * (.1 + .9 * t * t);
      cosine.x = raiseHorizon(cosine.x, positionAt(uv + offset) - p, toEye);
      cosine.y = raiseHorizon(cosine.y, positionAt(uv - offset) - p, toEye);
    }
    vec2 normal = vec2(dot(sliceNormal, tangent), dot(sliceNormal, toEye));
    float openArc = integrateArc(openHorizon, normal);
    float visibleArc = integrateArc(cosine, normal);
    visibility += mix(1.0, clamp(visibleArc / max(openArc, .01), 0.0, 1.0), lengthN);
    axis = vec2(axis.x * axisStep.x - axis.y * axisStep.y, axis.x * axisStep.y + axis.y * axisStep.x);
  }
  float strength = uAoStrength * (1.0 - smoothstep(uAoFadeStart, uAoFadeEnd, -p.z));
  gl_FragColor = vec4(mix(1.0, visibility / slices, strength), -p.z, 0.0, 1.0);
}`;

const upsample = /* glsl */`
${viewDepth}
uniform sampler2D sceneColor;
uniform sampler2D halfAO;
uniform vec2 halfSize;
varying vec2 uvScreen;

void main() {
  vec4 color = texture2D(sceneColor, uvScreen);
  float depth = texture2D(sceneDepth, uvScreen).r;
  if (depth < 1.0) {
    float z = linearDepth(depth);
    vec2 p = uvScreen * halfSize - .5;
    vec2 base = floor(p) + .5;
    vec2 f = fract(p);
    float sum = 0.0, weightSum = 0.0;
    for (int y = 0; y < 2; y++) {
      for (int x = 0; x < 2; x++) {
        vec2 tap = vec2(float(x), float(y));
        vec2 w = mix(1.0 - f, f, tap);
        vec2 sampleAO = texture2D(halfAO, (base + tap) / halfSize).rg;
        float delta = abs(z - sampleAO.y) / (.15 + .015 * z);
        float weight = w.x * w.y * step(.001, sampleAO.y) * exp2(-delta * delta);
        sum += weight * sampleAO.x;
        weightSum += weight;
      }
    }
    if (weightSum > .001) color.rgb *= sum / weightSum;
  }
  gl_FragColor = color;
}`;

const material = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
  vertexShader: vertex, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
});

function createResources() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3));
  const sceneDepth = {value: null}, clipPlanes = {value: new THREE.Vector2()};
  const camera = new THREE.Camera(), scene = new THREE.Scene();
  const half = material(horizon, {
    sceneDepth, clipPlanes, depthTexel: {value: new THREE.Vector2()},
    viewScale: {value: new THREE.Vector2()}, viewOffset: {value: new THREE.Vector2()},
    uAoRadius: {value: 2.4},
    uAoStrength: {value: 0.64},
    uAoFadeStart: {value: 95.0},
    uAoFadeEnd: {value: 150.0},
    uAoMaxUvTexels: {value: 48.0},
    uAoSlices: {value: GTAO_FALLBACK_SAMPLES.slices},
    uAoTaps: {value: GTAO_FALLBACK_SAMPLES.taps},
    uAoContactBoost: {value: 0.0},
  });
  const composite = material(upsample, {
    sceneDepth, clipPlanes, sceneColor: {value: null}, halfAO: {value: null}, halfSize: {value: new THREE.Vector2()},
  });
  const mesh = new THREE.Mesh(geometry, half);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const options = {
    type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    colorSpace: THREE.LinearSRGBColorSpace,
  };
  const halfTarget = new THREE.WebGLRenderTarget(1, 1, {...options, format: THREE.RGFormat});
  const output = new THREE.WebGLRenderTarget(1, 1, {...options, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter});
  return {geometry, scene, camera, mesh, half, composite, halfTarget, output};
}

export function createAmbientOcclusion(renderPipeline, options = {}) {
  let resources, removePass, disposed = false;
  let adaptiveEnabled = false;
  let currentQuality = normalizeGtaoTier(options.quality ?? 'high');
  let profileId = typeof options.profileId === 'string' ? options.profileId : DEFAULT_ART_PROFILE_ID;
  let overrideSlices = Number.isFinite(Number(options.slices)) && options.slices !== null && options.slices !== undefined ? options.slices : undefined;
  let overrideTaps = Number.isFinite(Number(options.taps)) && options.taps !== null && options.taps !== undefined ? options.taps : undefined;
  let contactBoost = normalizeContactBoost(options.contactBoost);
  let samples = resolveGtaoConfig({ profileId, tier: currentQuality, slices: overrideSlices, taps: overrideTaps, contactBoost });

  function refreshSamples() {
    samples = resolveGtaoConfig({ profileId, tier: currentQuality, slices: overrideSlices, taps: overrideTaps, contactBoost });
  }

  function release() {
    if (!resources) return;
    const {geometry, half, composite, halfTarget, output} = resources;
    for (const resource of [geometry, half, composite, halfTarget, output]) resource.dispose();
    resources = undefined;
  }

  function aoPass({renderer, camera, depthTexture, resolution, colorTexture}) {
    if (!depthTexture || !camera.isPerspectiveCamera || camera.reversedDepth) return;
    const {x: width, y: height} = resolution;
    const projection = camera.projectionMatrix.elements;
    resources ??= createResources();
    const {scene, camera: screenCamera, mesh, half, composite, halfTarget, output} = resources;
    halfTarget.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    output.setSize(width, height);
    const u = half.uniforms;
    u.sceneDepth.value = depthTexture;
    u.clipPlanes.value.set(camera.near, camera.far);
    u.depthTexel.value.set(1 / width, 1 / height);
    u.viewScale.value.set(1 / projection[0], 1 / projection[5]);
    u.viewOffset.value.set(projection[8], projection[9]);
    u.uAoSlices.value = samples.slices;
    u.uAoTaps.value = samples.taps;
    u.uAoContactBoost.value = samples.contactBoost;
    if (adaptiveEnabled) {
      const altitude = Number.isFinite(camera.position?.y) ? Math.max(0, camera.position.y) : 1.7;
      const adaptive = computeAdaptiveAoParams(altitude, currentQuality);
      u.uAoRadius.value = adaptive.effectiveRadius;
      u.uAoStrength.value = adaptive.strength;
      u.uAoFadeStart.value = adaptive.fadeStart;
      u.uAoFadeEnd.value = adaptive.fadeEnd;
      u.uAoMaxUvTexels.value = adaptive.maxUvTexels;
    } else {
      u.uAoRadius.value = 2.4;
      u.uAoStrength.value = 0.64;
      u.uAoFadeStart.value = 95.0;
      u.uAoFadeEnd.value = 150.0;
      u.uAoMaxUvTexels.value = 48.0;
    }
    composite.uniforms.sceneColor.value = colorTexture;
    composite.uniforms.halfAO.value = halfTarget.texture;
    composite.uniforms.halfSize.value.set(halfTarget.width, halfTarget.height);

    const previous = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      mesh.material = half;
      renderer.setRenderTarget(halfTarget);
      renderer.render(scene, screenCamera);
      mesh.material = composite;
      renderer.setRenderTarget(output);
      renderer.render(scene, screenCamera);
      return output;
    } finally {
      renderer.setRenderTarget(previous, face, mip);
      renderer.autoClear = autoClear;
      u.sceneDepth.value = composite.uniforms.sceneColor.value = null;
    }
  }

  return {
    setQuality(quality) {
      if (disposed) return;
      currentQuality = quality === 'ultra' || quality === 'high' || quality === 'medium' || quality === 'low' ? quality : 'high';
      refreshSamples();
      if (quality === 'high' || quality === 'ultra') {
        removePass ??= renderPipeline.addPass('afterScene', aoPass, 'gtao');
      } else if (removePass) {
        removePass();
        removePass = undefined;
        release();
      }
    },
    setAdaptiveProfile(enabled, quality) {
      adaptiveEnabled = Boolean(enabled);
      if (quality) {
        currentQuality = quality === 'ultra' || quality === 'high' || quality === 'medium' || quality === 'low' ? quality : currentQuality;
      }
      refreshSamples();
    },
    setConfig(slot) {
      if (disposed || !slot || typeof slot !== 'object') return;
      if (slot.profileId !== undefined) {
        profileId = typeof slot.profileId === 'string' ? slot.profileId : DEFAULT_ART_PROFILE_ID;
      }
      if (slot.slices !== undefined) {
        overrideSlices = slot.slices === null ? undefined : slot.slices;
      }
      if (slot.taps !== undefined) {
        overrideTaps = slot.taps === null ? undefined : slot.taps;
      }
      if (slot.contactBoost !== undefined) {
        contactBoost = normalizeContactBoost(slot.contactBoost);
      }
      refreshSamples();
    },
    evidence() {
      return {
        active: !disposed && (currentQuality === 'high' || currentQuality === 'ultra'),
        tier: currentQuality,
        profileId,
        slices: samples.slices,
        taps: samples.taps,
        contactBoost: samples.contactBoost,
        samples: samples.samples,
        adaptive: adaptiveEnabled,
      };
    },
    release,
    dispose() {
      disposed = true;
      removePass?.();
      removePass = undefined;
      release();
    },
  };
}
