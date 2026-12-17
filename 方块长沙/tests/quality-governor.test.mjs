import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  QUALITY_TIERS,
  QUALITY_TIER_BUDGETS,
  createQualityGovernor,
  getQualityTierBudget,
  checkTierBudgetCompliance,
} from '../src/quality-governor.mjs';
import {
  NOOP_RAYCAST,
  WINDOW_BAND_STYLES,
  createHlodProxyManager,
  createWindowBandAtlas,
  extractBuildingProxy,
} from '../src/hlod-proxy.mjs';

function feedConstantFrames(governor, frameMs, totalDurationMs, stepMs = 100) {
  let elapsed = 0;
  let telemetry = governor.getTelemetry();
  while (elapsed < totalDurationMs) {
    const dt = Math.min(stepMs, totalDurationMs - elapsed);
    telemetry = governor.recordFrame(frameMs, { dtMs: dt });
    elapsed += dt;
  }
  return telemetry;
}

test('four-tier budget table matches Route B v2 VRAM, draw call, shader and feature boundaries', () => {
  assert.deepEqual(QUALITY_TIERS, ['ultra', 'high', 'medium', 'low']);

  const vramCaps = QUALITY_TIERS.map(t => getQualityTierBudget(t).vramBudgetMiB);
  const dcCaps = QUALITY_TIERS.map(t => getQualityTierBudget(t).maxDrawCalls);
  const shaderCaps = QUALITY_TIERS.map(t => getQualityTierBudget(t).maxShaderProgramDelta);
  const hlodDistances = QUALITY_TIERS.map(t => getQualityTierBudget(t).hlod.distance);

  assert.deepEqual(vramCaps, [1700, 1300, 560, 160]);
  assert.deepEqual(dcCaps, [1400, 1100, 650, 380]);
  for (let i = 1; i < QUALITY_TIERS.length; i++) {
    assert.ok(shaderCaps[i] <= shaderCaps[i - 1], 'shader delta budget must be non-increasing');
    assert.ok(hlodDistances[i] < hlodDistances[i - 1], 'HLOD distance must tighten on lower tiers');
  }

  // Feature switches across tiers
  assert.equal(QUALITY_TIER_BUDGETS.ultra.ssr.enabled, true);
  assert.equal(QUALITY_TIER_BUDGETS.high.ssr.enabled, false);
  assert.equal(QUALITY_TIER_BUDGETS.high.gtao.enabled, true);
  assert.equal(QUALITY_TIER_BUDGETS.medium.gtao.enabled, false);
  assert.equal(QUALITY_TIER_BUDGETS.medium.csm.cascades, 2);
  assert.equal(QUALITY_TIER_BUDGETS.low.csm.enabled, false);
  assert.equal(QUALITY_TIER_BUDGETS.low.planarReflection.enabled, false);

  // Boundary compliance checks
  const okHigh = checkTierBudgetCompliance('high', { vramMiB: 1300, drawCalls: 1100, shaderProgramDelta: 8 });
  assert.equal(okHigh.ok, true);
  assert.equal(okHigh.violations.length, 0);

  const overMedium = checkTierBudgetCompliance('medium', { vramMiB: 561, drawCalls: 651, shaderProgramDelta: 5 });
  assert.equal(overMedium.ok, false);
  assert.deepEqual(overMedium.violations.map(v => v.metric), ['vramMiB', 'drawCalls', 'shaderProgramDelta']);
});

test('3-second sliding window p95 ages out stale spikes accurately', () => {
  const gov = createQualityGovernor({ initialTier: 'high' });

  // Inject a 28ms spike at t = 100..500ms
  for (let i = 0; i < 5; i++) {
    gov.recordFrame(28, { dtMs: 100 });
  }
  assert.equal(gov.getTelemetry().p95Ms, 28);

  // Feed 10ms frames for 2.5s (t = 500..3000ms): spike still inside 3s window -> p95 remains elevated
  feedConstantFrames(gov, 10, 2_500, 100);
  assert.equal(gov.getTelemetry().p95Ms, 28);
  assert.equal(gov.getTier(), 'high', 'transient spike under 4s must not downgrade');

  // Advance another 1.0s of 10ms frames (t = 3000..4000ms): old 28ms spike falls outside 3s window
  feedConstantFrames(gov, 10, 1_000, 100);
  assert.equal(gov.getTelemetry().p95Ms, 10);
  assert.equal(gov.getTier(), 'high');
});

test('continuous 4s p95 > 18.5 ms downgrades one tier with cooldown debounce', () => {
  const transitions = [];
  const gov = createQualityGovernor({
    initialTier: 'ultra',
    onTierChange: event => transitions.push(event),
  });

  // 3.9s of 20ms frames must NOT downgrade yet
  feedConstantFrames(gov, 20, 3_900, 100);
  assert.equal(gov.getTier(), 'ultra');
  assert.equal(transitions.length, 0);

  // Crossing 4.0s triggers single-step downgrade ultra -> high
  feedConstantFrames(gov, 20, 100, 100);
  assert.equal(gov.getTier(), 'high');
  assert.equal(transitions.length, 1);
  assert.equal(transitions[0].from, 'ultra');
  assert.equal(transitions[0].to, 'high');
  assert.equal(transitions[0].reason, 'auto-downgrade');

  // During 2.0s cooldown + 3.9s streak, must stay on high (no double-drop)
  feedConstantFrames(gov, 22, 5_900, 100);
  assert.equal(gov.getTier(), 'high');

  // Reaching 6.0s post-switch (2s cooldown + 4s hold) downgrades high -> medium
  feedConstantFrames(gov, 22, 100, 100);
  assert.equal(gov.getTier(), 'medium');
});

test('continuous 15s p95 < 11.0 ms upgrades one tier and deadband resets streaks', () => {
  const gov = createQualityGovernor({ initialTier: 'low' });

  // 10s of 9ms frames builds upgrade streak
  feedConstantFrames(gov, 9, 10_000, 100);
  assert.equal(gov.getTier(), 'low');
  assert.equal(gov.getTelemetry().upgradeStreakMs, 10_000);

  // Entering deadband [11.0, 18.5] ms resets streak to 0 without changing tier
  // Feed 3.1s of 14ms frames so 3s window p95 settles cleanly at 14ms
  feedConstantFrames(gov, 14, 3_100, 100);
  assert.equal(gov.getTier(), 'low');
  assert.equal(gov.getTelemetry().upgradeStreakMs, 0);
  assert.equal(gov.getTelemetry().downgradeStreakMs, 0);

  // Clear 14ms samples out of the 3s window with 8.5ms frames (3.1s) + 14.9s = not yet upgraded
  feedConstantFrames(gov, 8.5, 3_100, 100);
  assert.equal(gov.getTelemetry().p95Ms, 8.5);
  const streakAfterWindowClear = gov.getTelemetry().upgradeStreakMs;
  feedConstantFrames(gov, 8.5, 14_900 - streakAfterWindowClear, 100);
  assert.equal(gov.getTier(), 'low', '14.9s below 11ms must not upgrade yet');

  // Crossing 15.0s upgrades low -> medium
  feedConstantFrames(gov, 8.5, 100, 100);
  assert.equal(gov.getTier(), 'medium');
  assert.equal(gov.getTelemetry().lastTransition.reason, 'auto-upgrade');
});

test('hard lock prevents tier drift during photo, recording, art-bench and manual modes', () => {
  const gov = createQualityGovernor({ initialTier: 'high' });

  // Photo mode lock
  gov.setPhotoModeLock(true);
  assert.equal(gov.getTelemetry().locked, true);
  assert.deepEqual(gov.getTelemetry().lockReasons, ['photo']);
  feedConstantFrames(gov, 32, 10_000, 100);
  assert.equal(gov.getTier(), 'high', 'photo mode must block downgrade');

  // Overlapping recording & art-bench locks
  gov.setRecordingLock(true);
  gov.setArtBenchLock(true, 'ultra');
  assert.equal(gov.getTier(), 'ultra');
  gov.setPhotoModeLock(false);
  assert.equal(gov.getTelemetry().locked, true, 'still locked by recording and art-bench');

  feedConstantFrames(gov, 35, 10_000, 100);
  assert.equal(gov.getTier(), 'ultra', 'recording + art-bench must block downgrade');

  // Release recording and art-bench -> auto resumes with fresh streaks
  gov.setRecordingLock(false);
  gov.setArtBenchLock(false);
  assert.equal(gov.getTelemetry().locked, false);
  assert.equal(gov.getTelemetry().downgradeStreakMs, 0);

  // Manual tier lock & resumeAuto
  gov.setManualTier('medium');
  assert.equal(gov.getTier(), 'medium');
  assert.equal(gov.getTelemetry().locked, true);
  feedConstantFrames(gov, 6, 20_000, 100);
  assert.equal(gov.getTier(), 'medium', 'manual lock must block auto-upgrade');

  gov.resumeAuto();
  assert.equal(gov.getTelemetry().locked, false);
  feedConstantFrames(gov, 6, 15_000, 100);
  assert.equal(gov.getTier(), 'high', 'after resumeAuto, 15s < 11ms upgrades medium -> high');
});

test('overlapping manual low lock and photo ultra lock restores manual low upon photo unlock', () => {
  const gov = createQualityGovernor({ initialTier: 'high' });

  // 1. User manually locks to low
  gov.setManualTier('low');
  assert.equal(gov.getTier(), 'low');
  assert.deepEqual(gov.getTelemetry().lockReasons, ['manual']);
  assert.deepEqual(gov.getTelemetry().lockTargets, { manual: 'low' });

  // 2. Photo mode temporarily overrides to ultra
  gov.setPhotoModeLock(true, 'ultra');
  assert.equal(gov.getTier(), 'ultra');
  assert.deepEqual(gov.getTelemetry().lockReasons, ['manual', 'photo']);
  assert.deepEqual(gov.getTelemetry().lockTargets, { manual: 'low', photo: 'ultra' });

  // 3. Exiting photo mode must immediately restore the active manual lock target ('low')
  gov.setPhotoModeLock(false);
  assert.equal(gov.getTier(), 'low', 'exiting photo lock must restore manual low tier');
  assert.equal(gov.getTelemetry().locked, true, 'manual lock remains active');
  assert.deepEqual(gov.getTelemetry().lockReasons, ['manual']);
  assert.deepEqual(gov.getTelemetry().lockTargets, { manual: 'low' });

  // Manual lock still prevents auto-upgrade while held
  feedConstantFrames(gov, 6, 20_000, 100);
  assert.equal(gov.getTier(), 'low', 'manual lock must block auto-upgrade after photo unlock');

  // 4. Releasing manual lock resumes automatic scheduling
  gov.resumeAuto();
  assert.equal(gov.getTelemetry().locked, false);
  assert.deepEqual(gov.getTelemetry().lockReasons, []);
  feedConstantFrames(gov, 6, 15_000, 100);
  assert.equal(gov.getTier(), 'medium', 'auto-upgrade resumes only after all locks are released');
});

test('HLOD WINDOW_BAND_STYLES defines 8 valid styles with 0..1 litRatio and valid RGB colors', () => {
  assert.equal(WINDOW_BAND_STYLES.length, 8);
  const seenIds = new Set();
  const seenNames = new Set();

  for (let i = 0; i < WINDOW_BAND_STYLES.length; i++) {
    const style = WINDOW_BAND_STYLES[i];
    assert.equal(style.id, i, `style[${i}] must have sequential id`);
    assert.ok(!seenIds.has(style.id));
    seenIds.add(style.id);

    assert.equal(typeof style.name, 'string');
    assert.ok(style.name.trim().length > 0, `style[${i}] must have a non-empty name`);
    assert.ok(!seenNames.has(style.name));
    seenNames.add(style.name);

    assert.equal(typeof style.litRatio, 'number', `style[${i}] (${style.name}) litRatio must be a number`);
    assert.ok(
      Number.isFinite(style.litRatio) && style.litRatio >= 0 && style.litRatio <= 1,
      `style[${i}] (${style.name}) litRatio must be in [0, 1], got ${style.litRatio}`
    );

    assert.equal(typeof style.color, 'number', `style[${i}] (${style.name}) color must be a numeric hex color`);
    assert.ok(
      Number.isInteger(style.color) && style.color >= 0 && style.color <= 0xffffff,
      `style[${i}] (${style.name}) color must be a valid 24-bit RGB integer, got ${style.color}`
    );
  }

  // Regression guard for commercial-amber (index 2)
  const commercial = WINDOW_BAND_STYLES[2];
  assert.equal(commercial.name, 'commercial-amber');
  assert.equal(commercial.color, 0xffb85c);
  assert.ok(commercial.litRatio > 0 && commercial.litRatio < 1);

  // Verify commercial-amber band in generated atlas contains amber-tinted lit pixels (R > G > B) and dark unlit pixels
  const width = 32;
  const height = 64;
  const atlas = createWindowBandAtlas({ bandCount: 8, width, height });
  const data = atlas.image.data;
  const rowsPerBand = Math.floor(height / 8);
  const yStart = 2 * rowsPerBand;
  const yEnd = yStart + rowsPerBand;
  let amberLitCount = 0;
  let unlitCount = 0;
  for (let y = yStart; y < yEnd; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (r === 0 && g === 0 && b === 0) {
        unlitCount++;
      } else {
        assert.ok(r > g && g > b, `commercial-amber pixel must be warm amber (R>G>B), got (${r},${g},${b})`);
        amberLitCount++;
      }
    }
  }
  assert.ok(amberLitCount > 0, 'commercial-amber band must have lit windows');
  assert.ok(unlitCount > 0, 'commercial-amber band must have unlit pixels');
  atlas.dispose();
});

test('HLOD proxy batches buildings into 1 DC per super-chunk with facade/roof/window attributes', () => {
  const manager = createHlodProxyManager({ chunkSize: 128, superChunkSpan: 2, hlodDistance: 280, hysteresis: 32 });

  // Simulate 24 chunks (6 super-chunks of 2x2) with 40 buildings each = 960 buildings
  const chunkMap = new Map();
  for (let cx = 0; cx < 6; cx++) {
    for (let cz = 0; cz < 4; cz++) {
      const key = `${cx}_${cz}`;
      const buildings = [];
      for (let i = 0; i < 40; i++) {
        const bx = cx * 128 + (i % 8) * 14 + 8;
        const bz = cz * 128 + Math.floor(i / 8) * 20 + 10;
        const height = 12 + (i % 6) * 14;
        buildings.push({
          id: `b_${key}_${i}`,
          polygon: [[bx - 5, bz - 5], [bx + 5, bz - 5], [bx + 5, bz + 5], [bx - 5, bz + 5]],
          height,
          facadeColor: i % 2 === 0 ? 0xd8d2c6 : '#b8c4d0',
          windowBandIndex: i % WINDOW_BAND_STYLES.length,
        });
      }
      chunkMap.set(key, buildings);
    }
  }

  const stats = manager.buildFromChunks(chunkMap);
  assert.equal(stats.chunkCount, 24);
  assert.equal(stats.superChunkCount, 6);
  assert.equal(stats.buildingCount, 960);
  assert.equal(stats.hlodDrawCalls, 6, 'each 2x2 super-chunk uses exactly 1 InstancedMesh draw call');
  assert.ok(stats.savedDrawCalls >= 1000, 'substantial draw call savings vs raw buildings');
  assert.ok(stats.drawCallReductionRatio > 0.98);
  assert.equal(stats.hlodTriangles, 960 * 10, '5-face voxel prism uses 10 triangles per building');
  assert.ok(stats.triangleReductionRatio > 0.85);

  // Verify every node has NOOP_RAYCAST, hlodProxy flag, vertex colors, roof shade, and window band index
  assert.equal(manager.root.raycast, NOOP_RAYCAST);
  assert.equal(manager.root.userData.hlodProxy, true);

  const raycaster = new THREE.Raycaster(new THREE.Vector3(64, 500, 64), new THREE.Vector3(0, -1, 0));
  for (const sc of manager.getSuperChunks()) {
    assert.ok(sc.mesh instanceof THREE.InstancedMesh);
    assert.equal(sc.mesh.raycast, NOOP_RAYCAST);
    assert.equal(sc.mesh.userData.hlodProxy, true);
    assert.ok(sc.mesh.instanceColor, 'facade primary color stored in instanceColor');
    assert.ok(sc.mesh.geometry.getAttribute('color'), 'top/side brightness stored in vertex color');
    assert.ok(sc.mesh.geometry.getAttribute('aRoofShade'), 'roof shade attribute present');
    assert.ok(sc.mesh.geometry.getAttribute('aWindowBand'), 'night window-band texture index present');
    assert.equal(raycaster.intersectObject(sc.mesh, true).length, 0, 'HLOD proxy never intercepts raycasts');
  }

  // Night factor updates cleanly
  assert.equal(manager.setNightFactor(0.85), 0.85);
  assert.equal(manager.setNightFactor(2.5), 1);

  manager.dispose();
  assert.equal(manager.getStats().disposed, true);
  assert.equal(manager.root.children.length, 0);
  assert.equal(manager.getSuperChunks().length, 0);
});

test('HLOD visibility switching obeys hysteresis deadband and tierConfig without edge flicker', () => {
  const manager = createHlodProxyManager({ chunkSize: 128, superChunkSpan: 2, hlodDistance: 850, hysteresis: 40 });
  // Super-chunk 0_0 spans [0..256, 0..256], center at (128, 128)
  manager.registerChunkBuildings('0_0', [{ id: 't1', x: 64, z: 64, width: 20, depth: 20, height: 30 }]);
  const unloaded = new Set();
  const highTier = getQualityTierBudget('high'); // hlodDistance: 850, hysteresis: 40 -> [830, 870]

  // Near (dist = 400m <= 830m): hidden
  let res = manager.updateVisibility({ x: 128, z: 128 + 400 }, unloaded, highTier);
  assert.equal(res.visibleSuperChunks, 0);

  // Move into deadband (dist = 855m, inside [830, 870]): stays hidden
  res = manager.updateVisibility({ x: 128, z: 128 + 855 }, unloaded, highTier);
  assert.equal(res.visibleSuperChunks, 0, 'must stay hidden inside deadband when approaching from near');

  // Cross showThreshold (dist = 880m >= 870m): becomes visible for unloaded super-chunk
  res = manager.updateVisibility({ x: 128, z: 128 + 880 }, unloaded, highTier);
  assert.equal(res.visibleSuperChunks, 1);

  // Move back into deadband (dist = 840m, inside [830, 870]): stays visible (no flicker!)
  res = manager.updateVisibility({ x: 128, z: 128 + 840 }, unloaded, highTier);
  assert.equal(res.visibleSuperChunks, 1, 'must stay visible inside deadband when approaching from far');

  // Cross hideThreshold (dist = 820m <= 830m): hides cleanly
  res = manager.updateVisibility({ x: 128, z: 128 + 820 }, unloaded, highTier);
  assert.equal(res.visibleSuperChunks, 0);

  // Switching to low tier (hlodDistance: 400, hysteresis: 24 -> show at 412m) activates HLOD closer
  const lowTier = getQualityTierBudget('low');
  res = manager.updateVisibility({ x: 128, z: 128 + 420 }, unloaded, lowTier);
  assert.equal(res.visibleSuperChunks, 1, 'low tier tightens HLOD activation distance');

  // Loaded & visible high-detail chunks MUST NEVER be overlaid by HLOD boxes (even far away, including Map.keys())
  const loadedSet = new Set(['0_0']);
  res = manager.updateVisibility({ x: 128, z: 128 + 1500 }, loadedSet, highTier);
  assert.equal(res.visibleSuperChunks, 0, 'loaded high-detail chunk must never be overlaid by HLOD');
  const loadedMap = new Map([['0_0', true]]);
  res = manager.updateVisibility({ x: 128, z: 128 + 1500 }, loadedMap.keys(), lowTier);
  assert.equal(res.visibleSuperChunks, 0, 'Map.keys() iterable of loaded chunks must suppress HLOD');

  // Explicit hlodEnabled = false hides all proxies
  res = manager.updateVisibility({ x: 128, z: 128 + 1500 }, unloaded, { hlodEnabled: false });
  assert.equal(res.visibleSuperChunks, 0);

  manager.dispose();
});

test('extractBuildingProxy and createWindowBandAtlas handle edge inputs cleanly', () => {
  assert.equal(extractBuildingProxy(null), null);
  assert.equal(extractBuildingProxy({ id: 'too-short', x: 0, z: 0, height: 1.5 }), null);

  const p = extractBuildingProxy({
    id: 'tower-1',
    bounds: { minX: 10, maxX: 40, minZ: 20, maxZ: 50 },
    height: 120,
    baseY: 4,
    roofShade: 0.9,
  });
  assert.equal(p.x, 25);
  assert.equal(p.z, 35);
  assert.equal(p.width, 30);
  assert.equal(p.depth, 30);
  assert.equal(p.height, 120);
  assert.equal(p.y, 4);
  assert.equal(p.windowBandIndex, 4);

  const atlas = createWindowBandAtlas({ bandCount: 8, width: 32, height: 32 });
  assert.ok(atlas instanceof THREE.DataTexture);
  assert.equal(atlas.userData.bandCount, 8);
  assert.equal(atlas.image.data.length, 32 * 32 * 4);
  atlas.dispose();
});

test('QUALITY_TIER_BUDGETS exposes G4 budget fields while preserving vramBudgetMiB, maxDrawCalls, and targetFrameMs contracts', () => {
  const expectedG4 = {
    ultra: { taaReplacesMsaa: true, g4GiScale: 1.0, g4VolumetricScale: 0.5, vramBudgetMiB: 1700, maxDrawCalls: 1400, targetFrameMs: 11.0 },
    high: { taaReplacesMsaa: true, g4GiScale: 0.5, g4VolumetricScale: 0.25, vramBudgetMiB: 1300, maxDrawCalls: 1100, targetFrameMs: 11.0 },
    medium: { taaReplacesMsaa: true, g4GiScale: 0.25, g4VolumetricScale: 0, vramBudgetMiB: 560, maxDrawCalls: 650, targetFrameMs: 14.0 },
    low: { taaReplacesMsaa: false, g4GiScale: 0, g4VolumetricScale: 0, vramBudgetMiB: 160, maxDrawCalls: 380, targetFrameMs: 16.6 },
  };

  for (const tier of QUALITY_TIERS) {
    const budget = getQualityTierBudget(tier);
    const exp = expectedG4[tier];
    assert.equal(budget.taaReplacesMsaa, exp.taaReplacesMsaa);
    assert.equal(budget.g4GiScale, exp.g4GiScale);
    assert.equal(budget.g4VolumetricScale, exp.g4VolumetricScale);
    assert.equal(budget.vramBudgetMiB, exp.vramBudgetMiB);
    assert.equal(budget.maxDrawCalls, exp.maxDrawCalls);
    assert.equal(budget.targetFrameMs, exp.targetFrameMs);
    assert.ok(Object.isFrozen(budget));
  }

  for (let i = 1; i < QUALITY_TIERS.length; i++) {
    const prev = getQualityTierBudget(QUALITY_TIERS[i - 1]);
    const curr = getQualityTierBudget(QUALITY_TIERS[i]);
    assert.ok(curr.g4GiScale <= prev.g4GiScale, 'g4GiScale must be non-increasing across tiers');
    assert.ok(curr.g4VolumetricScale <= prev.g4VolumetricScale, 'g4VolumetricScale must be non-increasing across tiers');
  }
});
