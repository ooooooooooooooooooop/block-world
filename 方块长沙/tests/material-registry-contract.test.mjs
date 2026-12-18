import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_URBAN_PRESETS,
  FALLBACK_MATERIAL_SPEC,
  createMaterialRegistry,
  createThreeMaterialFactory,
} from "../src/render/material-registry.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

function assertNoNaNDeep(value, pathLabel = "root") {
  if (typeof value === "number") {
    assert.ok(Number.isFinite(value), `Expected finite number at ${pathLabel}, got ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoNaNDeep(item, `${pathLabel}[${idx}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      assertNoNaNDeep(v, `${pathLabel}.${k}`);
    }
  }
}

describe("L2 Material Registry Contract (src/render/material-registry.mjs)", () => {
  test("headless safety & L2 architectural boundaries", () => {
    assert.equal(typeof globalThis.window, "undefined");
    assert.equal(typeof globalThis.document, "undefined");

    const source = fs.readFileSync(
      path.join(PROJECT_ROOT, "src/render/material-registry.mjs"),
      "utf8"
    );
    assert.doesNotMatch(source, /\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)*PointLight\b/);
    assert.doesNotMatch(source, /\brequestAnimationFrame\b/);
    assert.doesNotMatch(source, /from\s+['"][^'"]*\/(?:world|gameplay|app)\//);
  });

  test("zero-hardcoded blank registry and pluggable DEFAULT_URBAN_PRESETS", () => {
    const blank = createMaterialRegistry();
    assert.deepEqual(blank.listPresets(), []);
    assert.equal(blank.getActiveTheme(), "default");

    const urban = createMaterialRegistry({ presets: DEFAULT_URBAN_PRESETS });
    const ids = urban.listPresets();
    assert.ok(ids.length >= 10, "DEFAULT_URBAN_PRESETS should provide generic urban categories");
    assert.ok(ids.includes("facade.plaster.warm"));
    assert.ok(ids.includes("road.asphalt.main"));
    assert.ok(ids.includes("vehicle.body.gloss"));
    for (const id of ids) {
      assert.doesNotMatch(id, /changsha|ifs|juzizhou|yuelu/i, "presets must stay city-agnostic");
    }
  });

  test("dynamic namespace registration, override, preset inheritance, and arbitrary extensible fields", () => {
    const reg = createMaterialRegistry();

    reg.registerPreset("facade.base", {
      color: "#dddddd",
      roughness: 0.85,
      metalness: 0.05,
      textureConfig: { kind: "stucco", repeat: [2, 2] },
      tags: ["facade", "exterior"],
      metadata: { family: "masonry" },
      customShaderHint: { triplanar: true, scale: 1.5 },
    });

    reg.registerPreset("facade.coastal.white", {
      extends: "facade.base",
      color: "#f5f4ef",
      textureConfig: { saltWeathering: 0.3 },
      metadata: { climate: "coastal" },
    });

    const spec = reg.resolveSpec("facade.coastal.white");
    assert.equal(spec.color, "#f5f4ef");
    assert.equal(spec.roughness, 0.85);
    assert.deepEqual(spec.textureConfig, { kind: "stucco", repeat: [2, 2], saltWeathering: 0.3 });
    assert.deepEqual(spec.metadata, { family: "masonry", climate: "coastal" });
    assert.deepEqual(spec.customShaderHint, { triplanar: true, scale: 1.5 });

    // Override existing preset dynamically
    reg.registerPreset("facade.coastal.white", {
      extends: "facade.base",
      color: "#ebe8e0",
      roughness: 0.72,
    });
    assert.equal(reg.resolveSpec("facade.coastal.white").color, "#ebe8e0");
    assert.equal(reg.resolveSpec("facade.coastal.white").roughness, 0.72);

    // Circular preset inheritance must fail and rollback cleanly
    reg.registerPreset("loop.a", { extends: "loop.b", color: "#111111" });
    assert.throws(
      () => reg.registerPreset("loop.b", { extends: "loop.a", color: "#222222" }),
      /Circular preset inheritance/
    );
    assert.equal(reg.hasPreset("loop.b"), false);
  });

  test("multi-theme inheritance (single, multi-parent DAG), wildcard specificity, and cycle prevention", () => {
    const reg = createMaterialRegistry({
      presets: {
        "facade.brick.old": {
          color: "#a85a48",
          roughness: 0.88,
          metalness: 0.0,
          textureConfig: { kind: "brick", wetness: 0 },
          tags: ["facade", "brick"],
        },
        "road.asphalt.main": {
          color: "#3f434a",
          roughness: 0.9,
          metalness: 0.02,
          tags: ["road"],
        },
      },
    });

    reg.registerTheme("season.base", {
      overrides: {
        "*": { metadata: { seasonApplied: true } },
        "facade.*": { roughness: 0.82 },
      },
    });

    reg.registerTheme("season.rainy", {
      extends: "season.base",
      overrides: {
        "facade.*": { roughness: 0.55, textureConfig: { wetness: 0.6 } },
        "facade.brick.old": { roughness: 0.42 }, // exact ID beats wildcard
        "road.asphalt.main": { roughness: 0.25, metalness: 0.15 },
      },
    });

    reg.registerTheme("style.night", {
      extends: "season.base",
      overrides: {
        "facade.brick.old": { emissive: "#14100d", emissiveIntensity: 0.12 },
      },
    });

    // Diamond DAG: rainy-night extends both season.rainy & style.night (both extend season.base)
    reg.registerTheme("combo.rainy-night", {
      extends: ["season.rainy", "style.night"],
      overrides: {
        "road.asphalt.main": { emissive: "#0c1218", emissiveIntensity: 0.08 },
      },
    });

    reg.setActiveTheme("combo.rainy-night");
    assert.equal(reg.getActiveTheme(), "combo.rainy-night");

    const brick = reg.resolveSpec("facade.brick.old");
    assert.equal(brick.roughness, 0.42);
    assert.equal(brick.emissive, "#14100d");
    assert.equal(brick.emissiveIntensity, 0.12);
    assert.equal(brick.textureConfig.wetness, 0.6);
    assert.equal(brick.metadata.seasonApplied, true);

    const road = reg.resolveSpec("road.asphalt.main");
    assert.equal(road.roughness, 0.25);
    assert.equal(road.emissiveIntensity, 0.08);

    // Per-call theme override without mutating activeTheme
    const defaultRoad = reg.resolveSpec("road.asphalt.main", { theme: "default" });
    assert.equal(defaultRoad.roughness, 0.9);
    assert.equal(reg.getActiveTheme(), "combo.rainy-night");

    // Self-cycle rejected
    assert.throws(
      () => reg.registerTheme("bad.self", { extends: "bad.self", overrides: {} }),
      /Circular theme inheritance/
    );
    assert.equal(reg.hasTheme("bad.self"), false);

    // 3-node cycle rejected and rolled back
    reg.registerTheme("cycle.a", { extends: "cycle.c", overrides: {} });
    reg.registerTheme("cycle.b", { extends: "cycle.a", overrides: {} });
    assert.throws(
      () => reg.registerTheme("cycle.c", { extends: "cycle.b", overrides: {} }),
      /Circular theme inheritance/
    );
    assert.equal(reg.hasTheme("cycle.c"), false);

    // Unknown theme cannot be activated
    assert.throws(() => reg.setActiveTheme("nonexistent.theme"), /Unknown theme/);
  });

  test("custom useResolver middleware, priority ordering, and hot-removal", () => {
    const reg = createMaterialRegistry({
      presets: {
        "road.asphalt.main": {
          color: "#3f434a",
          roughness: 0.9,
          metalness: 0.02,
          emissiveIntensity: 0.0,
        },
      },
    });

    const executionOrder = [];

    const removeNight = reg.useResolver(
      (spec, ctx) => {
        executionOrder.push("night");
        if (ctx.timeOfDay === "night") {
          return { emissive: "#1a2230", emissiveIntensity: spec.emissiveIntensity + 0.15 };
        }
        return null;
      },
      { priority: 20, name: "night-glow" }
    );

    reg.useResolver(
      (spec, ctx, { clamp }) => {
        executionOrder.push("rain");
        if (ctx.weather === "rain") {
          return {
            roughness: clamp(spec.roughness * 0.3, 0, 1, 0.3),
            metadata: { wetSurface: true },
          };
        }
        return undefined;
      },
      { priority: 10, name: "rain-wetness" }
    );

    const rainyNight = reg.resolveSpec("road.asphalt.main", {
      weather: "rain",
      timeOfDay: "night",
    });
    assert.deepEqual(executionOrder, ["rain", "night"]);
    assert.ok(Math.abs(rainyNight.roughness - 0.27) < 1e-9);
    assert.equal(rainyNight.emissiveIntensity, 0.15);
    assert.equal(rainyNight.metadata.wetSurface, true);

    // Remove night resolver dynamically
    assert.equal(removeNight(), true);
    assert.equal(removeNight(), false);

    const afterRemoval = reg.resolveSpec("road.asphalt.main", {
      weather: "rain",
      timeOfDay: "night",
    });
    assert.equal(afterRemoval.emissiveIntensity, 0);
  });

  test("safe fallback for unknown presets and strict NaN/Infinity sanitization", () => {
    const reg = createMaterialRegistry({
      presets: {
        "hazard.dirty": {
          color: NaN,
          roughness: Number.NaN,
          metalness: Number.POSITIVE_INFINITY,
          emissiveIntensity: -42,
          opacity: Number.NEGATIVE_INFINITY,
          textureConfig: { repeat: [Number.NaN, 2], scale: Number.POSITIVE_INFINITY },
          metadata: { score: Number.NaN },
        },
      },
    });

    // Missing preset falls back safely
    const missing = reg.resolveSpec("does.not.exist");
    assert.equal(missing.color, FALLBACK_MATERIAL_SPEC.color);
    assert.equal(missing.metadata.fallback, true);
    assert.equal(missing.metadata.requestedId, "does.not.exist");
    assertNoNaNDeep(missing);

    // Strict mode throws on missing preset
    assert.throws(() => reg.resolveSpec("does.not.exist", { strict: true }), /Unknown material preset/);

    // NaN/Infinity inputs from presets or resolvers are sanitized
    reg.useResolver(() => ({
      roughness: Number.NaN,
      customMetric: Number.NaN,
    }));

    const sanitized = reg.resolveSpec("hazard.dirty");
    assertNoNaNDeep(sanitized);
    assert.equal(sanitized.color, FALLBACK_MATERIAL_SPEC.color);
    assert.ok(sanitized.roughness >= 0 && sanitized.roughness <= 1);
    assert.ok(sanitized.metalness >= 0 && sanitized.metalness <= 1);
    assert.equal(sanitized.emissiveIntensity, 0);
    assert.ok(sanitized.opacity >= 0 && sanitized.opacity <= 1);
  });

  test("deep immutability of resolved specs, presets, and snapshots", () => {
    const reg = createMaterialRegistry({ presets: DEFAULT_URBAN_PRESETS });
    const spec = reg.resolveSpec("facade.plaster.warm");

    assert.equal(Object.isFrozen(spec), true);
    assert.equal(Object.isFrozen(spec.textureConfig), true);
    assert.equal(Object.isFrozen(spec.textureConfig.repeat), true);
    assert.equal(Object.isFrozen(spec.tags), true);
    assert.equal(Object.isFrozen(spec.metadata), true);

    assert.throws(() => {
      spec.color = "#000000";
    }, TypeError);
    assert.throws(() => {
      spec.textureConfig.repeat.push(99);
    }, TypeError);
    assert.throws(() => {
      spec.metadata.injected = true;
    }, TypeError);

    const snap = reg.exportSnapshot();
    assert.equal(Object.isFrozen(snap), true);
    assert.equal(Object.isFrozen(snap.presets), true);
    assert.doesNotThrow(() => JSON.stringify(snap));
  });

  test("listPresets filters, listThemes, and exportSnapshot", () => {
    const reg = createMaterialRegistry({
      presets: DEFAULT_URBAN_PRESETS,
      filters: {
        glossy: (_id, spec) => typeof spec.roughness === "number" && spec.roughness < 0.3,
      },
    });
    reg.registerTheme("winter", { extends: "default", overrides: { "terrain.*": { color: "#e8eef2" } } });

    const facades = reg.listPresets("facade");
    assert.ok(facades.length >= 3);
    assert.ok(facades.every((id) => id.startsWith("facade.")));

    const glossy = reg.listPresets("glossy");
    assert.ok(glossy.includes("vehicle.body.gloss"));
    assert.ok(glossy.includes("facade.glass.curtain"));
    assert.ok(!glossy.includes("road.asphalt.main"));

    const byTag = reg.listPresets({ tag: "ground", includeSpecs: true });
    assert.ok(byTag.length >= 2);
    assert.ok(byTag.every((item) => item.spec.tags.includes("ground")));

    const themes = reg.listThemes();
    assert.deepEqual(
      themes.map((t) => t.id),
      ["default", "winter"]
    );
    assert.equal(themes.find((t) => t.id === "default").active, true);

    const snapshot = reg.exportSnapshot();
    assert.equal(snapshot.activeTheme, "default");
    assert.ok(snapshot.filterNames.includes("glossy"));
    assert.ok("winter" in snapshot.themes);
  });

  test("resource tracking, Three.js factory adapter, and idempotent dispose()", () => {
    class FakeStandardMaterial {
      constructor(params) {
        this.params = params;
        this.userData = {};
        this.disposed = false;
      }
      dispose() {
        this.disposed = true;
      }
    }
    const FakeThree = { MeshStandardMaterial: FakeStandardMaterial };

    let textureDisposed = 0;
    const reg = createMaterialRegistry({
      presets: DEFAULT_URBAN_PRESETS,
      materialFactory: createThreeMaterialFactory(FakeThree),
      textureFactory: (textureConfig) => ({
        kind: textureConfig.kind,
        isTexture: true,
        dispose() {
          textureDisposed += 1;
        },
      }),
    });

    const mat1 = reg.acquireMaterial("facade.plaster.warm");
    const mat1Cached = reg.acquireMaterial("facade.plaster.warm");
    assert.equal(mat1, mat1Cached, "cached material should be reused for same version/theme/id");
    assert.ok(mat1 instanceof FakeStandardMaterial);
    assert.equal(mat1.params.color, DEFAULT_URBAN_PRESETS["facade.plaster.warm"].color);
    assert.equal(mat1.params.map.kind, "plaster");
    assert.equal(mat1.userData.materialRegistryId, "facade.plaster.warm");

    // Track an external resource and a throwing resource to verify fault-tolerant cleanup
    let customDisposed = 0;
    reg.trackResource({
      dispose() {
        customDisposed += 1;
      },
    });
    reg.trackResource({
      dispose() {
        throw new Error("simulated gpu cleanup error");
      },
    });

    assert.equal(reg.trackedResourceCount, 4); // material + texture + 2 external

    const report = reg.dispose();
    assert.equal(report.disposedCount, 3);
    assert.equal(report.errors.length, 1);
    assert.equal(mat1.disposed, true);
    assert.equal(textureDisposed, 1);
    assert.equal(customDisposed, 1);
    assert.equal(reg.trackedResourceCount, 0);

    // Idempotent second dispose
    const secondReport = reg.dispose();
    assert.equal(secondReport.disposedCount, 0);
    assert.equal(secondReport.errors.length, 0);

    // Default headless material handle works without any materialFactory
    const headlessReg = createMaterialRegistry({ presets: DEFAULT_URBAN_PRESETS });
    const handle = headlessReg.acquireMaterial("road.asphalt.main");
    assert.equal(handle.disposed, false);
    headlessReg.dispose();
    assert.equal(handle.disposed, true);
  });
});
