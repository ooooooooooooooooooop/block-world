import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BOOT_TELEMETRY_MILESTONES,
  createBootOrchestrator,
} from '../src/app/boot-orchestrator.mjs';
import {
  BOOT_PHASES,
  createBootPrefetchStateMachine,
  createWelcomeDirector,
  resolveWelcomePortraitFraming,
} from '../src/world/welcome-director.mjs';
import {
  computeRideStreamingPlan,
  createSpawnPrefetchController,
  neighborPriority,
  prefetchSpawnChunk,
} from '../src/chunk-streaming.mjs';
import { createCityWeather } from '../src/city-weather.mjs';
import {
  NIGHT_DISTRICT_LIGHTING_PROFILES,
  createEnvironmentLighting,
  resolveNightDistrictProfile,
  synthesizeDistrictDecalEmitters,
} from '../src/environment-lighting.mjs';
import {
  NIGHT_DISTRICT_ATMOSPHERE,
  createCityLighting,
  resolveCityLighting,
} from '../src/city-lighting.mjs';

test('boot-orchestrator records all 8 milestones, network/mainThread/shader timings, and disposes safely mid-run', async () => {
  let clock = 100;
  const orchestrator = createBootOrchestrator({ now: () => clock, navigationStartMs: 100 });

  orchestrator.markMilestone('navigation', { timestamp: 100 });
  clock = 450;
  orchestrator.markMilestone('firstImage', { networkMs: 180, mainThreadMs: 95, shaderMs: 25 });
  clock = 900;
  orchestrator.markMilestone('interactive', { mainThreadMs: 60 });
  clock = 2500;
  orchestrator.markMilestone('confirm');
  clock = 3700;
  orchestrator.markMilestone('spawnChunk', { networkMs: 420, mainThreadMs: 210 });
  clock = 4100;
  orchestrator.markMilestone('collisionReady', { mainThreadMs: 85 });
  clock = 4350;
  orchestrator.markMilestone('firstInput', { mainThreadMs: 15 });
  clock = 9000;
  orchestrator.markMilestone('firstRainSwitch', { mainThreadMs: 18, shaderMs: 22 });

  // Boundary/fault samples: invalid categories and negative/NaN durations are safely ignored.
  assert.equal(orchestrator.recordTiming('unknown', 10), false);
  assert.equal(orchestrator.recordTiming('network', -5), false);
  assert.equal(orchestrator.recordTiming('shader', Number.NaN), false);
  assert.equal(orchestrator.recordTiming('network', 50, { stage: 'extra' }), true);

  const telemetry = orchestrator.getTelemetrySnapshot();
  assert.deepEqual(telemetry.missingMilestones, []);
  for (const m of BOOT_TELEMETRY_MILESTONES) {
    assert.ok(telemetry.milestones[m], `missing milestone ${m}`);
  }
  assert.equal(telemetry.spans.navToFirstImageMs, 350);
  assert.equal(telemetry.spans.navToInteractiveMs, 800);
  assert.equal(telemetry.spans.confirmToSpawnChunkMs, 1200);
  assert.equal(telemetry.spans.confirmToCollisionReadyMs, 1600);
  assert.equal(telemetry.spans.confirmToFirstInputMs, 1850);
  assert.equal(telemetry.spans.firstRainSwitchMs, 40);
  assert.equal(telemetry.timings.networkMs, 650);
  assert.equal(telemetry.timings.mainThreadMs, 483);
  assert.equal(telemetry.timings.shaderMs, 47);

  // Dispose while a stage is in flight must resolve cleanly without ReferenceError.
  orchestrator.registerStage('pending-stage', {
    run: () => new Promise(() => {}),
  });
  const runPromise = orchestrator.runAll();
  orchestrator.dispose();
  const result = await runPromise;
  assert.equal(result.status, 'disposed');
  assert.equal(result.telemetry.missingMilestones.length, 0);
});

test('welcome-director portrait framing blocks empty backdrop and boot prefetch gates loading dismissal on collision', () => {
  const portraitPending = resolveWelcomePortraitFraming({
    viewportWidth: 390,
    viewportHeight: 844,
    dpr: 2,
    isMobile: true,
    requiredReady: false,
  });
  assert.equal(portraitPending.isPortrait, true);
  assert.equal(portraitPending.isNarrow, true);
  assert.ok(portraitPending.fovDeg >= 68 && portraitPending.fovDeg <= 74);
  assert.equal(portraitPending.canRevealLiveScene, false);
  assert.equal(portraitPending.backdropMode, 'static-river-frame');
  assert.equal(portraitPending.allowEmptyBackdrop, false);

  const portraitReady = resolveWelcomePortraitFraming({
    viewportWidth: 390,
    viewportHeight: 844,
    dpr: 3,
    isMobile: true,
    requiredReady: true,
    skylineReady: true,
  });
  assert.equal(portraitReady.canRevealLiveScene, true);
  assert.equal(portraitReady.backdropMode, 'live-river');
  assert.equal(portraitReady.canvasPixelRatio, 2);

  const director = createWelcomeDirector({ isMobile: true, availableChunks: ['-4_1', '-4_0'] });
  assert.equal(director.getReadinessSnapshot().canRevealLiveScene, false);
  const readySnap = director.reportChunkStates({ '-4_1': 'ready' }, director.getReadinessSnapshot().generation);
  assert.equal(readySnap.canRevealLiveScene, true);

  const sm = createBootPrefetchStateMachine({ spawnChunkKey: '-3_0', isMobile: false });
  sm.startWelcomeReveal();
  sm.update({ welcomeChunkReady: true });
  assert.equal(sm.phase, BOOT_PHASES.WELCOME_IDLE_PREFETCH);

  // Switching spawn target reports the cancelled chunk key and resets readiness.
  const retargeted = sm.setSpawnTarget('-5_2');
  assert.equal(retargeted.spawnChunkKey, '-5_2');
  assert.equal(retargeted.cancelledChunkKey, '-3_0');
  assert.equal(retargeted.canDismissLoading, false);

  // Entering world with spawnChunkReady=true but spawnCollisionReady=false must NOT dismiss loading.
  const entering = sm.enterWorld({ spawnChunkReady: true, spawnCollisionReady: false });
  assert.equal(entering.phase, BOOT_PHASES.ENTERING);
  assert.equal(entering.canDismissLoading, false);
  assert.equal(entering.ringStage, 'spawn-collision');

  // Once collision is ready, loading can dismiss and outer ring gets bounded frame-slicing budget.
  const playing = sm.update({ spawnChunkReady: true, spawnCollisionReady: true, nearRingReady: true });
  assert.equal(playing.phase, BOOT_PHASES.PLAYING);
  assert.equal(playing.canDismissLoading, true);
  assert.equal(playing.ringStage, 'outer-ring');
  assert.ok(playing.outerRingFrameBudgetMs > 0 && playing.outerRingFrameBudgetMs <= 4);
});

test('spawn prefetch controller cancels stale target requests and reuses completed downloads', async () => {
  const aborts = [];
  const fetchCalls = [];
  const resolvers = new Map();
  const controller = createSpawnPrefetchController({
    fetchChunk: (source, signal) => {
      fetchCalls.push(source);
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new DOMException('aborted', 'AbortError'));
          return;
        }
        signal?.addEventListener('abort', () => {
          aborts.push(source);
          reject(new DOMException('aborted', 'AbortError'));
        });
        resolvers.set(source, resolve);
      });
    },
  });

  const manifest = {
    chunkSize: 1024,
    start: { x: -3000, z: 100 },
    chunks: {
      '-3_0': '/chunks/-3_0.bin',
      '-5_2': '/chunks/-5_2.bin',
    },
  };

  const firstPromise = prefetchSpawnChunk(manifest, { controller, chunkKey: '-3_0' });
  const secondPromise = prefetchSpawnChunk(manifest, { controller, chunkKey: '-5_2' });
  assert.deepEqual(aborts, ['/chunks/-3_0.bin']);
  assert.equal(await firstPromise, null);

  resolvers.get('/chunks/-5_2.bin')(new ArrayBuffer(16));
  const secondResult = await secondPromise;
  assert.equal(secondResult.key, '-5_2');
  assert.equal(secondResult.reused, false);

  // Reusing the same chunk source hits cache with zero extra network fetch.
  const reusedPayload = await controller.reuseOrFetch('/chunks/-5_2.bin', undefined, 'high');
  assert.equal(reusedPayload.byteLength, 16);
  assert.deepEqual(fetchCalls, ['/chunks/-3_0.bin', '/chunks/-5_2.bin']);
  assert.equal(controller.getState().hits, 1);
  assert.equal(controller.getState().cancelled, 1);
});

test('computeRideStreamingPlan scales lookahead by speed, protects current/behind until replacement is ready, and caps residency', () => {
  const available = new Set();
  for (let x = -4; x <= 4; x++) {
    for (let z = -4; z <= 4; z++) available.add(`${x}_${z}`);
  }
  const loadedBeforeAhead = new Set([
    '0_0', '-1_0', '-2_0', '-3_0', '0_-1', '0_1', '0_-2', '0_2', '-1_-1', '-1_1', '2_2',
  ]);
  const fastPlan = computeRideStreamingPlan({
    x: 512,
    z: 512,
    vx: 250,
    vz: 0,
    chunkSize: 1024,
    availableChunks: available,
    loadedKeys: loadedBeforeAhead,
    maxResidentChunks: 6,
    lookaheadSeconds: 8,
  });

  assert.equal(fastPlan.currentKey, '0_0');
  assert.equal(fastPlan.behindKey, '-1_0');
  assert.equal(fastPlan.replacementReady, false);
  assert.equal(fastPlan.behindProtected, true);
  assert.ok(fastPlan.aheadKeys.includes('1_0'));
  assert.ok(fastPlan.aheadKeys.includes('2_0'));
  assert.ok(fastPlan.keepKeys.length <= 6);
  assert.ok(!fastPlan.evictCandidates.includes('0_0'));
  assert.ok(!fastPlan.evictCandidates.includes('-1_0'));
  assert.equal(fastPlan.evictCandidates.length, loadedBeforeAhead.size - 6);

  assert.equal(
    neighborPriority('1_0', { cx: 0, cz: 0, fx: 1, fz: 0, pinned: false, ahead: false, nearby: false, lookaheadKeys: fastPlan.aheadKeys }),
    'near',
  );
  assert.equal(
    neighborPriority('-1_0', { cx: 0, cz: 0, fx: 1, fz: 0, pinned: false, ahead: false, nearby: false, behind: true }),
    'visible',
  );
});

test('city-weather supports idle prewarm, splits first rain switch, fades rain streaks, caps near size, and syncs sky on low quality', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const skyMaterial = new THREE.ShaderMaterial({
    uniforms: {},
    vertexShader: 'void main(){gl_Position=vec4(0.0);}',
    fragmentShader: 'void main(){c += uKeyColor * disc * mix(2.2, 1.1, uNight); if (uNight > 0.001 && d.y > 0.18) {} }',
  });
  const sky = new THREE.Mesh(new THREE.BufferGeometry(), skyMaterial);
  sky.name = 'city-sky';
  scene.add(sky);

  const weather = createCityWeather(scene, { quality: 'medium' });
  let compileCalls = 0;
  const mockRenderer = { compile() { compileCalls += 1; } };

  // Step-by-step idle prewarm splits work across frames.
  assert.equal(weather.prewarmStep({ renderer: mockRenderer, camera }), false);
  assert.equal(weather.prewarmStep({ renderer: mockRenderer, camera }), false);
  assert.equal(weather.prewarmStep({ renderer: mockRenderer, camera }), false);
  assert.equal(weather.prewarmStep({ renderer: mockRenderer, camera }), true);
  assert.equal(compileCalls, 1);

  const prewarmEv = weather.evidence();
  assert.equal(prewarmEv.prewarmed, true);
  assert.equal(prewarmEv.firstRainSwitch.skyBoundBeforeRain, true);
  assert.equal(prewarmEv.drawCalls, 0);

  // Rain shader must include near-size cap and rain fade uniform, with ascending smoothstep edges.
  const rainMesh = scene.getObjectByName('city-rain');
  assert.ok(rainMesh);
  assert.match(rainMesh.material.vertexShader, /nearSizeCap/);
  assert.match(rainMesh.material.vertexShader, /uRainFade/);
  for (const m of rainMesh.material.vertexShader.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g)) {
    assert.ok(Number(m[1]) < Number(m[2]), `smoothstep edges must ascend: ${m[0]}`);
  }

  // First rain switch starts faded in and ramps smoothly to 1.0.
  weather.setWeather('rain');
  assert.ok(weather.evidence().rainFade > 0 && weather.evidence().rainFade < 1);
  weather.advance(0.6);
  assert.equal(weather.evidence().rainFade, 1);

  // Low quality tier must still synchronize sky celestial visibility between rain and clear.
  weather.setQuality('low');
  weather.syncFrame(camera);
  assert.equal(weather.evidence().skySynced, true);
  assert.equal(weather.evidence().celestialVisibility, 0);
  weather.setWeather('clear');
  weather.syncFrame(camera);
  assert.equal(weather.evidence().celestialVisibility, 1);

  weather.dispose();
  sky.geometry.dispose();
  sky.material.dispose();
});

test('night district lighting enhances all 4 non-core districts with decals/ambient only, caps highlights, and uses zero PointLights', () => {
  const districts = ['orange-isle', 'yuelu-academy', 'pozi-street', 'dufu-corridor'];
  const parent = new THREE.Group();
  const envLighting = createEnvironmentLighting(parent);
  envLighting.setTime('night');

  for (const district of districts) {
    assert.ok(NIGHT_DISTRICT_LIGHTING_PROFILES[district]);
    assert.ok(NIGHT_DISTRICT_ATMOSPHERE[district]);
    const profile = resolveNightDistrictProfile(district);
    const hotEmitter = { id: 'car-headlight-1', x: 2, y: 3, z: 2, surfaceY: 0, range: 14, intensity: 400, color: 0xffffff };
    const synth = synthesizeDistrictDecalEmitters({ x: 0, y: 0, z: 0, groundY: 0 }, [hotEmitter], {
      district,
      isNight: true,
    });
    assert.equal(synth.highlightCappedCount, 1);
    assert.equal(synth.emitters[0].intensity, profile.maxEmitterIntensity);
    assert.ok(synth.accentPoolCount >= 3);

    envLighting.setDistrict(district);
    envLighting.update({ x: 0, y: 0, z: 0, groundY: 0 }, [hotEmitter]);
    const ev = envLighting.evidence();
    assert.equal(ev.district, district);
    assert.equal(ev.pointLights, 0);
    assert.ok(ev.visible > 0);
  }

  let pointLightCount = 0;
  parent.traverse(obj => {
    if (obj.isPointLight) pointLightCount += 1;
  });
  assert.equal(pointLightCount, 0);
  envLighting.dispose();

  // Verify city-lighting syncs sky colors on 'low' quality and applies bounded district atmosphere at night.
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0x000000, 500, 1800);
  const sun = new THREE.DirectionalLight();
  const renderer = {};
  const lighting = createCityLighting(scene, sun, {
    renderer,
    materials: { setEnvironment() {}, setEnvironmentBlend() {} },
    qualityTier: 'low',
    deferEnvironment: true,
  });

  lighting.setQualityTier('low');
  lighting.setTime('day', 'rain');
  assert.equal(scene.background.getHex(), resolveCityLighting('day', 'rain').horizon);
  assert.equal(lighting.evidence().pointLights, 0);

  lighting.setTime('night', 'clear');
  const baseFill = lighting.evidence().resolvedLights.fillIntensity;
  lighting.setDistrictAtmosphere('pozi-street');
  const poziFill = lighting.evidence().resolvedLights.fillIntensity;
  assert.ok(poziFill >= baseFill && poziFill <= 0.28);
  assert.ok(lighting.evidence().resolvedLights.exposure <= 1.15);

  let cityPointLights = 0;
  scene.traverse(obj => {
    if (obj.isPointLight) cityPointLights += 1;
  });
  assert.equal(cityPointLights, 0);
  lighting.dispose();
});

test('WP-V0814-01: synthesizeDistrictDecalEmitters blends highlight clamping and accent pool intensity continuously by nightFactor', () => {
  const profile = resolveNightDistrictProfile('pozi-street');
  const hotEmitter = { id: 'car-headlight-1', x: 2, y: 3, z: 2, surfaceY: 0, range: 14, intensity: 400, color: 0xffffff };
  const player = { x: 0, y: 0, z: 0, groundY: 0 };

  const daySynth = synthesizeDistrictDecalEmitters(player, [hotEmitter], {
    district: 'pozi-street',
    isNight: true,
    nightFactor: 0,
  });
  assert.equal(daySynth.highlightCappedCount, 0);
  assert.equal(daySynth.emitters[0].intensity, 400);
  assert.equal(daySynth.accentPoolCount, 0);

  const halfSynth = synthesizeDistrictDecalEmitters(player, [hotEmitter], {
    district: 'pozi-street',
    nightFactor: 0.5,
  });
  const expectedHalf = 400 + (profile.maxEmitterIntensity - 400) * 0.5;
  assert.equal(halfSynth.highlightCappedCount, 1);
  assert.ok(Math.abs(halfSynth.emitters[0].intensity - expectedHalf) < 1e-9);
  assert.ok(halfSynth.accentPoolCount >= 3);
  const fullSynth = synthesizeDistrictDecalEmitters(player, [hotEmitter], {
    district: 'pozi-street',
    nightFactor: 1,
  });
  assert.equal(fullSynth.emitters[0].intensity, profile.maxEmitterIntensity);
  const halfAccentSum = halfSynth.emitters.slice(1).reduce((sum, e) => sum + e.intensity, 0);
  const fullAccentSum = fullSynth.emitters.slice(1).reduce((sum, e) => sum + e.intensity, 0);
  assert.ok(Math.abs(halfAccentSum - fullAccentSum * 0.5) < 1e-6);
});
