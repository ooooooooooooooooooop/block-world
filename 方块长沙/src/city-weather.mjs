import * as THREE from 'three';
import {createRoadWetness} from './city-surfaces.mjs';
import {clearActorPresentation, syncActorPresentation} from './actor-presentation.mjs';

const COUNTS = Object.freeze({ low: 192, medium: 384, high: 768 });
const VOLUME = Object.freeze([36, 24, 36]);
const PERIOD = 56;
const wrap = (value, period) => ((value % period) + period) % period;

export function isWeatherMode(value) {
  return value === 'clear' || value === 'mist' || value === 'rain';
}

export function rainShelter(eye, support, entries) {
  if (support?.acoustics?.enclosure === 'interior') return 'interior';
  for (const entry of entries) {
    for (const candidate of entry.walkSurfaceIndex?.candidates(eye.x, eye.z) ?? []) {
      const clearance = candidate.y - eye.y;
      if (candidate.kind === 'native-bridge' && clearance >= 0.4 && clearance <= 12) return 'bridge';
    }
  }
  return 'outdoor';
}

function createRainBatch() {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0,
  ], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(COUNTS.high * 4);
  let state = 1234567;
  for (let i = 0; i < seeds.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    seeds[i] = state / 4294967296;
  }
  geometry.setAttribute('aRainSeed', new THREE.InstancedBufferAttribute(seeds, 4));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uPhase: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uNearRain: { value: 1 },
    },
    vertexShader: /* glsl */`
attribute vec4 aRainSeed;
uniform vec3 uPhase;
uniform float uTime;
uniform float uNearRain;
varying float vOpacity;
varying vec2 vQuad;
void main() {
  const vec3 volume = vec3(${VOLUME.map(size => size.toFixed(1)).join(', ')});
  float gustTime = uTime * 6.2831853 * 7.0 + aRainSeed.w * 2.0;
  vec3 drift = uTime * vec3(3.0, -19.0, 1.0)
    + vec3(0.009, 0.0, 0.004) * sin(gustTime);
  vec3 field = fract(aRainSeed.xyz + drift - uPhase) - 0.5;
  vec3 offset = field * volume;
  vec3 viewOffset = mat3(viewMatrix) * offset;
  vec3 velocity = volume * (vec3(3.0, -19.0, 1.0)
    + vec3(0.009, 0.0, 0.004) * (6.2831853 * 7.0 * cos(gustTime)));
  vec3 axis = normalize(mat3(viewMatrix) * -velocity);
  vec3 side = cross(axis, normalize(-viewOffset + vec3(0.0, 0.0, 0.0001)));
  side = length(side) > 0.001 ? normalize(side) : vec3(1.0, 0.0, 0.0);
  vec3 point = viewOffset + side * position.x * mix(0.015, 0.025, aRainSeed.w)
    + axis * position.y * mix(0.24, 0.58, aRainSeed.w);
  float edge = max(max(abs(field.x), abs(field.y)), abs(field.z));
  float nearFade = smoothstep(0.35, 1.4, -viewOffset.z);
  float shelter = mix(uNearRain, 1.0, smoothstep(4.0, 12.0, length(offset)));
  vOpacity = (1.0 - smoothstep(0.38, 0.49, edge)) * nearFade * shelter * mix(0.55, 1.0, aRainSeed.w);
  vQuad = position.xy;
  gl_Position = projectionMatrix * vec4(point, 1.0);
}
`,
    fragmentShader: /* glsl */`
varying float vOpacity;
varying vec2 vQuad;
void main() {
  float edges = (1.0 - abs(vQuad.x)) * (1.0 - smoothstep(0.35, 1.0, abs(vQuad.y)));
  gl_FragColor = vec4(0.50, 0.63, 0.72, vOpacity * edges * 0.65);
  #include <colorspace_fragment>
}
`,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'city-rain';
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.userData.decorativeVisual = true;
  mesh.userData.estimated = true;
  return mesh;
}

export const ROAD_DRYING_SECONDS = 24;

export function createCityWeather(scene, { quality = 'medium', mobile = false } = {}) {
  const roadWetness = createRoadWetness({quality,mobile});
  let mode = 'clear';
  let effectiveQuality = Object.hasOwn(COUNTS, quality) ? quality : 'medium';
  const presentationOwner = {};
  let lastCamera;
  let count = Object.hasOwn(COUNTS, quality) ? COUNTS[quality] : COUNTS.medium;
  let mesh = null;
  let disposed = false;
  let time = 0;
  let shelter = 'outdoor';
  let nearRain = 1;
  let dryElapsed = ROAD_DRYING_SECONDS;

  return {
    roadWetness,
    setWeather(value) {
      if (disposed || !isWeatherMode(value) || mode === value) return;
      mode = value;
      if (mode === 'rain') {
        dryElapsed = 0;
        roadWetness.setWeather(mode);
      }
      if (mode === 'rain' && !mesh) {
        mesh = createRainBatch();
        mesh.geometry.instanceCount = count;
        scene.add(mesh);
      }
      shelter = 'outdoor';
      nearRain = 1;
      if (mesh) mesh.visible = mode === 'rain';
    },
    setQuality(value) {
      if (disposed || !Object.hasOwn(COUNTS, value)) return;
      effectiveQuality = value;
      count = COUNTS[value];
      roadWetness.setQuality(value);
      if (mesh) mesh.geometry.instanceCount = count;
    },
    advance(dt) {
      if (disposed || !Number.isFinite(dt) || dt <= 0) return;
      if (mode !== 'rain') {
        if (dryElapsed < ROAD_DRYING_SECONDS) {
          dryElapsed = Math.min(ROAD_DRYING_SECONDS, dryElapsed + dt);
          roadWetness.setWetness(1 - THREE.MathUtils.smoothstep(dryElapsed, 0, ROAD_DRYING_SECONDS));
        }
        return;
      }
      time = (time + dt) % PERIOD;
      const change = dt * 0.85 / 0.15;
      nearRain = shelter === 'bridge' ? Math.max(0.15, nearRain - change) : Math.min(1, nearRain + change);
    },
    syncFrame(camera, originX = 0, originZ = 0, cover = 'outdoor') {
      if (disposed) return;
      if (lastCamera && lastCamera !== camera) clearActorPresentation(lastCamera, presentationOwner);
      lastCamera = camera;
      syncActorPresentation(camera, presentationOwner, mode, effectiveQuality, mobile);
      if (mode !== 'rain') return;
      shelter = cover;
      mesh.visible = shelter !== 'interior';
      mesh.position.copy(camera.position);
      const { uPhase, uTime, uNearRain } = mesh.material.uniforms;
      uPhase.value.set(
        wrap(camera.position.x + originX, VOLUME[0]) / VOLUME[0],
        wrap(camera.position.y, VOLUME[1]) / VOLUME[1],
        wrap(camera.position.z + originZ, VOLUME[2]) / VOLUME[2],
      );
      uTime.value = time / PERIOD;
      uNearRain.value = nearRain;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (lastCamera) clearActorPresentation(lastCamera, presentationOwner);
      lastCamera = undefined;
      if (!mesh) return;
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh = null;
    },
    evidence() {
      return { mode, allocated: Boolean(mesh), instances: mesh?.visible ? count : 0,
        drawCalls: Number(Boolean(mesh?.visible)), shelter, nearRain, disposed };
    },
  };
}
