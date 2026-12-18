import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_QUALITY_PRESETS,
  createAtmosphereController,
} from "../src/render/atmosphere-controller.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTROLLER_PATH = path.resolve(__dirname, "../src/render/atmosphere-controller.mjs");

test("dynamic quality preset registration, switching, and unknown fallback", () => {
  const controller = createAtmosphereController({
    defaultQuality: "high",
  });

  assert.equal(controller.getQuality(), "high");
  assert.deepEqual(controller.listQualityPresets(), ["high", "low", "medium", "ultra"]);

  // Register a brand-new domain-agnostic tier at runtime
  controller.registerQualityPreset("cinematic-8k", {
    bloomEnabled: true,
    bloomStrength: 0.85,
    reflectionsEnabled: true,
    volumetricClouds: true,
    waterDetailLevel: 4,
    mistScale: 1.25,
    hdrSamples: 8,
    customTag: "film",
  });

  assert.ok(controller.listQualityPresets().includes("cinematic-8k"));
  const preset = controller.getQualityPreset("cinematic-8k");
  assert.equal(preset.bloomStrength, 0.85);
  assert.equal(preset.mistScale, 1.25);
  assert.equal(preset.customTag, "film");
  assert.ok(Object.isFrozen(preset));

  controller.setQuality("cinematic-8k");
  assert.equal(controller.getQuality(), "cinematic-8k");

  const stateCinematic = controller.syncFrame({ hour: 19.05, weather: "clear" });
  assert.equal(stateCinematic.quality, "cinematic-8k");
  assert.equal(stateCinematic.qualityPreset.mistScale, 1.25);
  assert.equal(stateCinematic.bloomRecommended, true);

  // Unknown quality passed in frameSnapshot safely falls back to active quality
  const stateFallback = controller.syncFrame({
    hour: 19.05,
    weather: "clear",
    quality: "non-existent-tier",
  });
  assert.equal(stateFallback.quality, "cinematic-8k");

  // Low quality disables bloom recommendation even at night
  const stateLow = controller.syncFrame({ hour: 19.05, weather: "clear", quality: "low" });
  assert.equal(stateLow.quality, "low");
  assert.equal(stateLow.bloomRecommended, false);

  // Unregistering active custom preset falls back to defaultQuality
  controller.setQuality("cinematic-8k");
  assert.equal(controller.unregisterQualityPreset("cinematic-8k"), true);
  assert.equal(controller.getQuality(), "high");
  assert.equal(controller.getQualityPreset("cinematic-8k"), null);
});

test("custom atmosphere rule plugins: priority order, patching, NaN defense, and removal", () => {
  const callOrder = [];
  const controller = createAtmosphereController();

  const removeLate = controller.useAtmosphereRule(
    (state) => {
      callOrder.push("late");
      return {
        mistDensity: state.mistDensity + 0.25,
        customRibbonBoost: 1.4,
      };
    },
    { priority: 20, name: "late-boost" }
  );

  const removeEarly = controller.useAtmosphereRule(
    (state, frame) => {
      callOrder.push("early");
      if (frame.weather === "clear" && state.isNight) {
        return { mistDensity: 0.5, bloomRecommended: true };
      }
      return null;
    },
    { priority: 5, name: "early-base" }
  );

  const state1 = controller.syncFrame({ hour: 19.05, weather: "clear" });
  assert.deepEqual(callOrder, ["early", "late"]);
  assert.ok(Math.abs(state1.mistDensity - 0.75) < 1e-9);
  assert.equal(state1.customRibbonBoost, 1.4);

  // Rule returning NaN is safely sanitized back to finite fallback
  const removeBad = controller.useAtmosphereRule(
    () => ({
      mistDensity: Number.NaN,
      sunElevationDeg: Number.POSITIVE_INFINITY,
    }),
    { priority: 30, name: "nan-injector" }
  );

  const state2 = controller.syncFrame({ hour: 19.05, weather: "clear" });
  assert.equal(Number.isFinite(state2.mistDensity), true);
  assert.equal(Number.isFinite(state2.sunElevationDeg), true);

  // Unsubscribe is idempotent and stops plugin execution
  assert.equal(removeBad(), true);
  assert.equal(removeBad(), false);
  assert.equal(removeLate(), true);
  assert.equal(removeEarly(), true);

  callOrder.length = 0;
  const state3 = controller.syncFrame({ hour: 19.05, weather: "clear" });
  assert.deepEqual(callOrder, []);
  assert.equal(state3.customRibbonBoost, undefined);
});

test("O(1) water AABB spatial cache: incremental add/update/remove, formats, and proximity", () => {
  const controller = createAtmosphereController({
    waterProximityRadiusM: 450,
  });

  // Empty cache -> false
  assert.equal(controller.isCameraNearWater(0, 0), false);

  // Support plain {minX, minZ, maxX, maxZ}, Box3-like {min, max}, and tuple [minX, minZ, maxX, maxZ]
  controller.setChunkWaterBounds("chunk_0_0", [
    { minX: 100, minZ: 100, maxX: 300, maxZ: 300 },
  ]);
  controller.setChunkWaterBounds("chunk_2_0", [
    { min: { x: 2000, y: 0, z: 0 }, max: { x: 2200, y: 2, z: 200 } },
  ]);
  controller.setChunkWaterBounds("chunk_neg", [[-1000, -1000, -800, -800]]);

  // Inside AABB
  assert.equal(controller.isCameraNearWater(200, 200), true);
  // Exactly 400m away from x=300 edge -> within 450m
  assert.equal(controller.isCameraNearWater(700, 200), true);
  // Exactly 451m away from x=300 edge -> outside 450m
  assert.equal(controller.isCameraNearWater(751, 200), false);
  // Near Box3-like chunk
  assert.equal(controller.isCameraNearWater(2500, 100), true);
  // Near negative tuple chunk
  assert.equal(controller.isCameraNearWater(-1200, -900), true);

  // Incremental update on existing chunk moves water far away
  controller.setChunkWaterBounds("chunk_0_0", [
    { minX: 5000, minZ: 5000, maxX: 5200, maxZ: 5200 },
  ]);
  assert.equal(controller.isCameraNearWater(200, 200), false);
  assert.equal(controller.isCameraNearWater(5100, 5100), true);

  // Unload chunk and verify grid cleanup
  assert.equal(controller.removeChunkWaterBounds("chunk_0_0"), true);
  assert.equal(controller.removeChunkWaterBounds("chunk_0_0"), false);
  assert.equal(controller.isCameraNearWater(5100, 5100), false);

  // Floating-origin offset in syncFrame
  const nearFrame = controller.syncFrame({
    hour: 9,
    cameraPos: { x: 50, y: 10, z: 50 },
    originX: 2000,
    originZ: 0,
  });
  assert.equal(nearFrame.nearWater, true);

  const farFrame = controller.syncFrame({
    hour: 9,
    cameraPos: { x: 50, y: 10, z: 50 },
    originX: 0,
    originZ: 0,
  });
  assert.equal(farFrame.nearWater, false);

  // NaN coordinates & malformed boxes are safely ignored
  controller.setChunkWaterBounds("chunk_bad", [
    { minX: Number.NaN, minZ: 0, maxX: 10, maxZ: 10 },
    null,
    [1, 2],
  ]);
  assert.equal(controller.isCameraNearWater(Number.NaN, 0), false);
  assert.equal(controller.isCameraNearWater(0, Number.POSITIVE_INFINITY), false);

  // Remove remaining chunks -> zero leaks in spatial grid
  controller.removeChunkWaterBounds("chunk_2_0");
  controller.removeChunkWaterBounds("chunk_neg");
  const ev = controller.getEvidence();
  assert.equal(ev.waterChunkCount, 0);
  assert.equal(ev.waterBoxCount, 0);
  assert.equal(ev.waterGridCellCount, 0);
});

test("O(1) water spatial cache scales cleanly across 2,000 chunks", () => {
  const controller = createAtmosphereController({ waterProximityRadiusM: 450 });
  for (let gx = 0; gx < 50; gx++) {
    for (let gz = 0; gz < 40; gz++) {
      const x0 = gx * 1000;
      const z0 = gz * 1000;
      controller.setChunkWaterBounds(`c_${gx}_${gz}`, [
        { minX: x0, minZ: z0, maxX: x0 + 100, maxZ: z0 + 100 },
      ]);
    }
  }
  assert.equal(controller.getEvidence().waterChunkCount, 2000);
  assert.equal(controller.isCameraNearWater(25050, 20050), true);
  assert.equal(controller.isCameraNearWater(25600, 20600), false);
});

test("19.05h blue-hour night vs 09:00 clear daytime and rain-night / interior differentiation", () => {
  const controller = createAtmosphereController({ defaultQuality: "high" });

  // 19.05h blue-hour night (clear)
  const blueHour = controller.syncFrame({
    hour: 19.05,
    timeMode: "auto",
    weather: "clear",
    dt: 0.016,
  });
  assert.equal(blueHour.isNight, true);
  assert.equal(blueHour.isBlueHour, true);
  assert.equal(blueHour.isRain, false);
  assert.equal(blueHour.isRainNight, false);
  assert.ok(blueHour.sunElevationDeg < 0, `expected negative sun elevation at 19.05h, got ${blueHour.sunElevationDeg}`);
  assert.equal(blueHour.bloomRecommended, true);
  assert.ok(blueHour.mistDensity > 0);

  // 09:00 clear daytime
  const morning = controller.syncFrame({
    hour: 9.0,
    timeMode: "auto",
    weather: "clear",
    dt: 0.016,
  });
  assert.equal(morning.isNight, false);
  assert.equal(morning.isBlueHour, false);
  assert.equal(morning.isRain, false);
  assert.equal(morning.isRainNight, false);
  assert.ok(morning.sunElevationDeg > 30, `expected high sun elevation at 09:00, got ${morning.sunElevationDeg}`);
  assert.equal(morning.bloomRecommended, false);
  assert.ok(morning.mistDensity > 0 && morning.mistDensity < blueHour.mistDensity);

  // Rain night at 19.05h
  const rainNight = controller.syncFrame({
    hour: 19.05,
    weather: "rain",
  });
  assert.equal(rainNight.isNight, true);
  assert.equal(rainNight.isRain, true);
  assert.equal(rainNight.isRainNight, true);
  assert.ok(rainNight.mistDensity > blueHour.mistDensity);

  // Interior suppresses mist & bloom
  const interiorNight = controller.syncFrame({
    hour: 19.05,
    weather: "rain",
    interior: true,
  });
  assert.equal(interiorNight.interior, true);
  assert.equal(interiorNight.mistDensity, 0);
  assert.equal(interiorNight.bloomRecommended, false);

  // Explicit sunDir overrides fallback solar arc
  const explicitSun = controller.syncFrame({
    hour: 9.0,
    sunDir: { x: 0, y: 1, z: 0 },
  });
  assert.ok(Math.abs(explicitSun.sunElevationDeg - 90) < 1e-6);

  // NaN / missing inputs never produce NaN outputs
  const badInput = controller.syncFrame({
    hour: Number.NaN,
    weather: null,
    cameraPos: { x: Number.NaN, y: Number.POSITIVE_INFINITY, z: undefined },
    sunDir: { x: Number.NaN, y: 0, z: 0 },
    originX: Number.NaN,
    originZ: Number.NEGATIVE_INFINITY,
    dt: -5,
  });
  assert.equal(Number.isFinite(badInput.hour), true);
  assert.equal(Number.isFinite(badInput.mistDensity), true);
  assert.equal(Number.isFinite(badInput.sunElevationDeg), true);
  assert.equal(Number.isFinite(badInput.sunAzimuthDeg), true);
  assert.equal(badInput.dt, 0);
});

test("pluggable adapters dispatch, error isolation, context lost/restored, evidence freeze, and idempotent dispose", () => {
  const events = [];
  const createSpyAdapter = (name) => ({
    sync(state) {
      events.push(`${name}:sync:${state.isNight ? "night" : "day"}`);
    },
    onContextLost() {
      events.push(`${name}:lost`);
    },
    onContextRestored(ctx) {
      events.push(`${name}:restored:${ctx.lastState ? "hasState" : "noState"}`);
    },
    dispose() {
      events.push(`${name}:dispose`);
    },
  });

  const controller = createAtmosphereController({
    adapters: {
      sky: createSpyAdapter("sky"),
      fog: createSpyAdapter("fog"),
      clouds: createSpyAdapter("clouds"),
      water: createSpyAdapter("water"),
      reflections: createSpyAdapter("reflections"),
      postfx: createSpyAdapter("postfx"),
      faulty: {
        sync() {
          throw new Error("simulated adapter fault");
        },
        dispose() {
          events.push("faulty:dispose");
        },
      },
    },
  });

  controller.syncFrame({ hour: 19.05, weather: "clear" });
  assert.ok(events.includes("sky:sync:night"));
  assert.ok(events.includes("postfx:sync:night"));

  // Evidence snapshot is deeply frozen and records isolated adapter fault
  const ev1 = controller.getEvidence();
  assert.ok(Object.isFrozen(ev1));
  assert.ok(Object.isFrozen(ev1.lastState));
  assert.ok(Object.isFrozen(ev1.activeQualityPreset));
  assert.ok(Object.isFrozen(ev1.registeredAdapters));
  assert.equal(ev1.adapterErrorCount, 1);
  assert.equal(ev1.lastAdapterErrors[0].adapter, "faulty");
  assert.throws(() => {
    ev1.lastState.mistDensity = 999;
  }, TypeError);

  // Context lost pauses adapter sync dispatch
  events.length = 0;
  const lostRes = controller.onContextLost({ reason: "gpu-reset" });
  assert.equal(lostRes.contextLost, true);
  assert.equal(controller.isContextLost, true);
  assert.ok(events.includes("sky:lost"));
  assert.ok(events.includes("water:lost"));

  events.length = 0;
  const duringLost = controller.syncFrame({ hour: 9.0, weather: "clear" });
  assert.equal(duringLost.contextLost, true);
  assert.equal(duringLost.isNight, false);
  assert.deepEqual(events, [], "adapters must not receive sync while WebGL context is lost");

  // Context restored resumes dispatch
  const restoredRes = controller.onContextRestored({ reason: "recovered" });
  assert.equal(restoredRes.contextLost, false);
  assert.equal(controller.isContextLost, false);
  assert.ok(events.includes("sky:restored:hasState"));
  assert.ok(events.includes("postfx:restored:hasState"));

  events.length = 0;
  controller.syncFrame({ hour: 9.0, weather: "clear" });
  assert.ok(events.includes("sky:sync:day"));
  assert.ok(events.includes("postfx:sync:day"));

  // Idempotent dispose()
  events.length = 0;
  const d1 = controller.dispose();
  assert.equal(d1.alreadyDisposed, false);
  assert.equal(d1.disposedAdapters, 7);
  assert.equal(controller.isDisposed, true);
  assert.equal(events.filter((e) => e.endsWith(":dispose")).length, 7);

  // Second dispose is a clean no-op
  events.length = 0;
  const d2 = controller.dispose();
  assert.equal(d2.alreadyDisposed, true);
  assert.equal(d2.disposedAdapters, 0);
  assert.deepEqual(events, []);

  // Post-dispose operations do not throw or leak
  const postDisposeState = controller.syncFrame({ hour: 19.05 });
  assert.equal(postDisposeState.disposed, true);
  assert.equal(controller.isCameraNearWater(0, 0), false);
  const evFinal = controller.getEvidence();
  assert.equal(evFinal.disposed, true);
  assert.equal(evFinal.registeredAdapters.length, 0);
  assert.equal(evFinal.waterChunkCount, 0);
});

test("L2 architecture redlines: zero upward imports, DOM globals, PointLight, or rAF", () => {
  const source = fs.readFileSync(CONTROLLER_PATH, "utf8");
  assert.equal(
    /from\s+['"][^'"]*\/(world|gameplay|app)\//.test(source),
    false,
    "must not import L3/L4/L5 layers"
  );
  assert.equal(/\bnew\s+.*PointLight\b/.test(source), false, "zero PointLight");
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, "zero requestAnimationFrame");
  assert.equal(/\b(window|document|navigator|localStorage)\b/.test(source), false, "zero DOM globals");
  assert.ok(Object.isFrozen(DEFAULT_QUALITY_PRESETS));
});
