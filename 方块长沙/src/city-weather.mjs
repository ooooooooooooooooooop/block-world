import * as THREE from 'three';
import {createRoadWetness} from './city-surfaces.mjs';
import {clearActorPresentation, syncActorPresentation} from './actor-presentation.mjs';
import {createRainImpactFx} from './rain-impact-fx.mjs';

const COUNTS = Object.freeze({ low: 192, medium: 384, high: 512 });
const OVER_BUDGET_MS = 50;
const STABLE_BUDGET_MS = 33.3;
const THROTTLE_TRIGGER_FRAMES = 6;
const RECOVER_TRIGGER_SECONDS = 2.0;
const MIN_THROTTLE_SCALE = 0.5;
const THROTTLE_STEP = 0.25;
const RECOVER_STEP = 0.25;
const VOLUME = Object.freeze([36, 24, 36]);
const PERIOD = 56;
const RAIN_FADE_IN_SECONDS = 0.45;
const wrap = (value, period) => ((value % period) + period) % period;
const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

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
      uRainFade: { value: 1 },
    },
    vertexShader: /* glsl */`
attribute vec4 aRainSeed;
uniform vec3 uPhase;
uniform float uTime;
uniform float uNearRain;
uniform float uRainFade;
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
  // Cap near-camera streak width and length so raindrops never blot out the lens.
  float viewDist = max(-viewOffset.z, 0.5);
  float nearSizeCap = mix(0.45, 1.0, smoothstep(1.2, 5.5, viewDist));
  vec3 point = viewOffset + side * position.x * mix(0.004, 0.0085, aRainSeed.w) * nearSizeCap
    + axis * position.y * mix(0.11, 0.28, aRainSeed.w) * nearSizeCap;
  float edge = max(max(abs(field.x), abs(field.y)), abs(field.z));
  float nearFade = smoothstep(1.6, 5.2, -viewOffset.z);
  float shelter = mix(uNearRain, 1.0, smoothstep(4.0, 12.0, length(offset)));
  vOpacity = (1.0 - smoothstep(0.38, 0.49, edge)) * nearFade * shelter * mix(0.55, 1.0, aRainSeed.w) * uRainFade;
  vQuad = position.xy;
  gl_Position = projectionMatrix * vec4(point, 1.0);
}
`,
    fragmentShader: /* glsl */`
varying float vOpacity;
varying vec2 vQuad;
void main() {
  float edges = (1.0 - abs(vQuad.x)) * (1.0 - smoothstep(0.35, 1.0, abs(vQuad.y)));
  float streak = mix(0.72, 1.12, smoothstep(-1.0, 0.7, vQuad.y));
  gl_FragColor = vec4(vec3(0.52, 0.68, 0.88) * streak, vOpacity * edges * 0.29);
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

function bindSkyWeather(sky, visibility) {
  const material = sky?.material;
  if (!material?.isShaderMaterial) return;
  const source = material.fragmentShader;
  const disc = 'c += uKeyColor * disc * mix(2.2, 1.1, uNight);';
  const stars = 'if (uNight > 0.001 && d.y > 0.18)';
  if (!source.includes(disc) || !source.includes(stars)) return;
  material.uniforms.uWeatherCelestialVisibility = visibility;
  material.fragmentShader = 'uniform float uWeatherCelestialVisibility;\n' + source
    .replace(disc,'c += uKeyColor * disc * mix(2.2, 1.1, uNight) * uWeatherCelestialVisibility;')
    .replace(stars,'if (uWeatherCelestialVisibility > 0.5 && uNight > 0.001 && d.y > 0.18)');
  material.needsUpdate = true;
}

export function createCityWeather(scene, { quality = 'medium', mobile = false, sampleSurface = null } = {}) {
  const roadWetness = createRoadWetness({quality,mobile});
  const uWeatherCelestialVisibility = {value:1};
  let sky;
  let mode = 'clear';
  let effectiveQuality = Object.hasOwn(COUNTS, quality) ? quality : 'medium';
  const presentationOwner = {};
  let lastCamera;
  let count = Object.hasOwn(COUNTS, quality) ? COUNTS[quality] : COUNTS.medium;
  let throttleScale = 1;
  let overBudgetFrames = 0;
  let stableSeconds = 0;
  let mesh = null;
  let impactFx = null;
  let impactDeferred = false;
  let disposed = false;
  let time = 0;
  let shelter = 'outdoor';
  let nearRain = 1;
  let rainFade = 0;
  let rainWetnessRamp = 0;
  let dryStartWetness = 1;
  let dryElapsed = ROAD_DRYING_SECONDS;
  let prewarmStepIndex = 0;
  let prewarmed = false;
  let skyBoundBeforeRain = false;
  let firstRainSwitchMs = null;
  let rainBatchAllocMs = 0;
  let impactFxAllocMs = 0;
  let shaderPrewarmMs = 0;

  function ensureSkyBound() {
    if (sky) return true;
    sky = scene.getObjectByName('city-sky');
    if (sky) {
      bindSkyWeather(sky, uWeatherCelestialVisibility);
      return true;
    }
    return false;
  }

  function activeRainCount() {
    return Math.max(1, Math.min(count, Math.round(count * throttleScale)));
  }

  function applyRainBudget() {
    const target = activeRainCount();
    if (mesh) mesh.geometry.instanceCount = target;
    impactFx?.setThrottleScale?.(throttleScale);
  }

  function ensureRainMesh() {
    if (mesh) return mesh;
    const t0 = nowMs();
    mesh = createRainBatch();
    mesh.geometry.instanceCount = activeRainCount();
    mesh.visible = false;
    scene.add(mesh);
    rainBatchAllocMs = Math.max(0, nowMs() - t0);
    return mesh;
  }

  function ensureImpactFx() {
    if (impactFx || !mesh) return impactFx;
    const t0 = nowMs();
    impactFx = createRainImpactFx({
      scene,
      parent: mesh,
      quality: effectiveQuality,
      mobile,
      cameraRelativeParent: true,
      sampleSurface,
    });
    impactFxAllocMs = Math.max(0, nowMs() - t0);
    impactDeferred = false;
    return impactFx;
  }

  return {
    roadWetness,
    // Idle-frame incremental prewarm: splits sky bind, rain batch alloc, impact alloc,
    // and optional shader compile across frames so first rain switch avoids frame hitches.
    prewarmStep({ renderer = null, camera = null } = {}) {
      if (disposed) return true;
      if (prewarmed) return true;
      if (prewarmStepIndex === 0) {
        ensureSkyBound();
        if (sky && mode !== 'rain') skyBoundBeforeRain = true;
        prewarmStepIndex = 1;
        return false;
      }
      if (prewarmStepIndex === 1) {
        ensureRainMesh();
        prewarmStepIndex = 2;
        return false;
      }
      if (prewarmStepIndex === 2) {
        if (effectiveQuality !== 'low') ensureImpactFx();
        prewarmStepIndex = 3;
        return false;
      }
      if (prewarmStepIndex === 3) {
        if (renderer && camera && typeof renderer.compile === 'function' && mesh) {
          const t0 = nowMs();
          const prevVisible = mesh.visible;
          mesh.visible = true;
          const hiddenChildren = [];
          mesh.traverse?.(child => {
            if (child !== mesh && child.visible === false) {
              hiddenChildren.push(child);
              child.visible = true;
            }
          });
          const prevTarget = renderer.getRenderTarget?.() ?? null;
          let offscreen = null;
          try {
            renderer.compile(mesh, camera, scene);
            if (typeof renderer.setRenderTarget === 'function') {
              offscreen = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
              renderer.setRenderTarget(offscreen);
              renderer.compile(mesh, camera, scene);
            }
          } catch {
            // ignore headless/mock renderer compile errors
          } finally {
            if (offscreen) {
              try { renderer.setRenderTarget?.(prevTarget); } catch {}
              offscreen.dispose();
            }
            for (const child of hiddenChildren) child.visible = false;
            mesh.visible = prevVisible;
          }
          shaderPrewarmMs = Math.max(0, nowMs() - t0);
        }
        prewarmStepIndex = 4;
        if (!(renderer && camera && typeof roadWetness.prewarmStep === 'function')) {
          prewarmed = true;
          return true;
        }
        const wetDone = roadWetness.prewarmStep({ renderer, camera, scene });
        if (wetDone) {
          prewarmed = true;
          return true;
        }
        return false;
      }
      if (renderer && camera && typeof roadWetness.prewarmStep === 'function') {
        const t0 = nowMs();
        const done = roadWetness.prewarmStep({ renderer, camera, scene });
        shaderPrewarmMs += Math.max(0, nowMs() - t0);
        if (!done) return false;
      }
      prewarmed = true;
      return true;
    },
    setWeather(value) {
      if (disposed || !isWeatherMode(value) || mode === value) return;
      const prevMode = mode;
      const isFirstRain = value === 'rain' && firstRainSwitchMs === null;
      const switchStart = isFirstRain ? nowMs() : 0;
      mode = value;
      // Always synchronize celestial/sky visibility across all quality tiers including 'low'.
      uWeatherCelestialVisibility.value = Number(mode !== 'rain');
      if (mode === 'rain') {
        if (sky) skyBoundBeforeRain = true;
        dryElapsed = 0;
        rainFade = 0.25;
        rainWetnessRamp = Math.min(1, Math.max(roadWetness.wetness, rainFade));
        roadWetness.setWetness(rainWetnessRamp);
        if (!mesh) {
          ensureRainMesh();
          // Defer rain impact fx allocation to the next advance/sync step to split first-rain hitch.
          impactDeferred = effectiveQuality !== 'low';
        }
      } else {
        if (prevMode === 'rain') {
          dryStartWetness = roadWetness.wetness;
          dryElapsed = 0;
        }
        rainFade = 0;
        rainWetnessRamp = roadWetness.wetness;
        impactDeferred = false;
      }
      shelter = 'outdoor';
      nearRain = 1;
      if (mesh) {
        mesh.visible = mode === 'rain';
        mesh.material.uniforms.uRainFade.value = mode === 'rain' ? rainFade : 0;
      }
      impactFx?.setActive(mode === 'rain');
      if (isFirstRain) {
        firstRainSwitchMs = Math.max(0, nowMs() - switchStart);
      }
    },
    setQuality(value) {
      if (disposed || !Object.hasOwn(COUNTS, value)) return;
      effectiveQuality = value;
      count = COUNTS[value];
      roadWetness.setQuality(value);
      prewarmed = false;
      // Keep sky celestial visibility synced when switching to/from 'low' quality.
      uWeatherCelestialVisibility.value = Number(mode !== 'rain');
      if (mesh) mesh.geometry.instanceCount = activeRainCount();
      if (impactFx) {
        impactFx.setQuality(value);
        impactFx.setThrottleScale?.(throttleScale);
        if (mode === 'rain' && shelter !== 'interior') impactFx.setActive(true);
      } else if (mode === 'rain' && value !== 'low' && mesh) {
        impactDeferred = true;
      }
    },
    advance(dt, { frameMs = null } = {}) {
      if (disposed || !Number.isFinite(dt) || dt <= 0) return;
      if (mode !== 'rain') {
        overBudgetFrames = 0;
        stableSeconds = 0;
        if (dryElapsed < ROAD_DRYING_SECONDS) {
          dryElapsed = Math.min(ROAD_DRYING_SECONDS, dryElapsed + dt);
          const nextWetness = dryStartWetness * (1 - THREE.MathUtils.smoothstep(dryElapsed, 0, ROAD_DRYING_SECONDS));
          rainWetnessRamp = nextWetness;
          roadWetness.setWetness(nextWetness);
        }
        return;
      }
      const sampleMs = Number.isFinite(frameMs) ? frameMs : dt * 1000;
      if (sampleMs > OVER_BUDGET_MS) {
        overBudgetFrames += 1;
        stableSeconds = 0;
        if (overBudgetFrames >= THROTTLE_TRIGGER_FRAMES && throttleScale > MIN_THROTTLE_SCALE) {
          throttleScale = Math.max(MIN_THROTTLE_SCALE, throttleScale - THROTTLE_STEP);
          overBudgetFrames = 0;
          applyRainBudget();
        }
      } else if (sampleMs <= STABLE_BUDGET_MS) {
        overBudgetFrames = 0;
        if (throttleScale < 1) {
          stableSeconds += dt;
          if (stableSeconds >= RECOVER_TRIGGER_SECONDS) {
            throttleScale = Math.min(1, throttleScale + RECOVER_STEP);
            stableSeconds = 0;
            applyRainBudget();
          }
        }
      }
      time = (time + dt) % PERIOD;
      const rampDelta = dt / RAIN_FADE_IN_SECONDS;
      rainFade = Math.min(1, rainFade + rampDelta);
      rainWetnessRamp = Math.min(1, Math.max(rainFade, rainWetnessRamp + rampDelta));
      roadWetness.setWetness(rainWetnessRamp);
      if (mesh) mesh.material.uniforms.uRainFade.value = rainFade;
      if (impactDeferred && !impactFx && effectiveQuality !== 'low') {
        ensureImpactFx();
        impactFx?.setThrottleScale?.(throttleScale);
        impactFx?.setActive(shelter !== 'interior');
      }
      const change = dt * 0.85 / 0.15;
      nearRain = shelter === 'bridge' ? Math.max(0.15, nearRain - change) : Math.min(1, nearRain + change);
      impactFx?.advance(dt);
    },
    syncFrame(camera, originX = 0, originZ = 0, cover = 'outdoor') {
      if (disposed) return;
      ensureSkyBound();
      uWeatherCelestialVisibility.value = Number(mode !== 'rain');
      if (lastCamera && lastCamera !== camera) clearActorPresentation(lastCamera, presentationOwner);
      lastCamera = camera;
      syncActorPresentation(camera, presentationOwner, mode, effectiveQuality, mobile);
      if (mode !== 'rain') {
        impactFx?.setActive(false);
        return;
      }
      shelter = cover;
      mesh.visible = shelter !== 'interior';
      mesh.position.copy(camera.position);
      const { uPhase, uTime, uNearRain, uRainFade } = mesh.material.uniforms;
      uPhase.value.set(
        wrap(camera.position.x + originX, VOLUME[0]) / VOLUME[0],
        wrap(camera.position.y, VOLUME[1]) / VOLUME[1],
        wrap(camera.position.z + originZ, VOLUME[2]) / VOLUME[2],
      );
      uTime.value = time / PERIOD;
      uNearRain.value = nearRain;
      uRainFade.value = rainFade;
      impactFx?.setActive(shelter !== 'interior');
      impactFx?.syncFrame(camera, originX, originZ, shelter);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (lastCamera) clearActorPresentation(lastCamera, presentationOwner);
      lastCamera = undefined;
      impactFx?.dispose();
      impactFx = null;
      if (!mesh) return;
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh = null;
    },
    evidence() {
      const impact = impactFx?.evidence() ?? {
        quality: effectiveQuality,
        enabled: effectiveQuality !== 'low',
        active: false,
        activeSplashes: 0,
        activeRings: 0,
        drawCalls: 0,
        disposed,
      };
      const currentRainCount = mesh?.visible ? activeRainCount() : 0;
      return {
        mode,
        quality: effectiveQuality,
        allocated: Boolean(mesh),
        instances: currentRainCount + impact.activeSplashes + impact.activeRings,
        rainCount: currentRainCount,
        maxRainCount: count,
        throttleScale,
        throttled: throttleScale < 1,
        drawCalls: Number(Boolean(mesh?.visible)) + impact.drawCalls,
        shelter,
        nearRain,
        rainFade,
        rainWetnessRamp,
        skySynced: Boolean(sky),
        celestialVisibility: uWeatherCelestialVisibility.value,
        prewarmed,
        prewarmStepIndex,
        firstRainSwitch: Object.freeze({
          firstRainSwitchMs,
          rainBatchAllocMs,
          impactFxAllocMs,
          shaderPrewarmMs,
          skyBoundBeforeRain,
          impactDeferred,
        }),
        disposed,
        impact,
      };
    },
  };
}
