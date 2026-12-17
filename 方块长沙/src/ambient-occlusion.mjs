import * as THREE from 'three';
import { computeAdaptiveAoParams } from './voxel-grammar.mjs';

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
  return cosine + max(direction - cosine, 0.0) * falloff * step(1e-7, distanceSq);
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

  // Two rotated slices, each with three depth taps in both directions.
  // The fixed screen-space pattern avoids temporal noise during still shots.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  float angle = noise * 1.57079633;
  vec2 axis = vec2(cos(angle), sin(angle));
  vec2 uvRadius = clamp(uAoRadius / (-2.0 * p.z * viewScale), 2.0 * depthTexel, uAoMaxUvTexels * depthTexel);
  float visibility = 0.0;
  for (int slice = 0; slice < 2; slice++) {
    vec3 bitangent = normalize(cross(vec3(axis, 0.0), toEye));
    vec3 tangent = cross(bitangent, toEye);
    vec3 sliceNormal = n - bitangent * dot(n, bitangent);
    float lengthN = length(sliceNormal);
    sliceNormal /= max(lengthN, 1e-5);
    float tangentCos = dot(toEye, cross(sliceNormal, bitangent));
    vec2 openHorizon = vec2(tangentCos, -tangentCos);
    vec2 cosine = openHorizon;
    for (int tap = 1; tap <= 3; tap++) {
      float t = (float(tap) - .35 + .35 * noise) / 3.0;
      vec2 offset = axis * uvRadius * (.1 + .9 * t * t);
      cosine.x = raiseHorizon(cosine.x, positionAt(uv + offset) - p, toEye);
      cosine.y = raiseHorizon(cosine.y, positionAt(uv - offset) - p, toEye);
    }
    vec2 normal = vec2(dot(sliceNormal, tangent), dot(sliceNormal, toEye));
    float openArc = integrateArc(openHorizon, normal);
    float visibleArc = integrateArc(cosine, normal);
    visibility += mix(1.0, clamp(visibleArc / max(openArc, .01), 0.0, 1.0), lengthN);
    axis = vec2(-axis.y, axis.x);
  }
  float strength = uAoStrength * (1.0 - smoothstep(uAoFadeStart, uAoFadeEnd, -p.z));
  gl_FragColor = vec4(mix(1.0, visibility * .5, strength), -p.z, 0.0, 1.0);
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

export function createAmbientOcclusion(renderPipeline) {
  let resources, removePass, disposed = false;
  let adaptiveEnabled = false;
  let currentQuality = 'high';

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
