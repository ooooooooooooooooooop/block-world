import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_PROJECT_ROOT,
  POINT_LIGHT_BASELINE_MAX,
  runArchitectureGuard,
} from "../scripts/guard/architecture-guard.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GUARD_SCRIPT = path.resolve(__dirname, "../scripts/guard/architecture-guard.mjs");

function createTempProject(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blockworld-arch-guard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(rootDir, relPath, content) {
  const full = path.join(rootDir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  return full;
}

function runCli(args = []) {
  return spawnSync(process.execPath, [GUARD_SCRIPT, ...args], {
    encoding: "utf8",
  });
}

test("A1 allows valid top-down layer dependencies (app -> gameplay -> world -> render -> core)", (t) => {
  const root = createTempProject(t);
  writeFile(root, "src/core/math.mjs", "export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));\n");
  writeFile(root, "src/render/material.mjs", "import { clamp } from '../core/math.mjs';\nexport const alpha = clamp(0.5, 0, 1);\n");
  writeFile(root, "src/world/chunk.mjs", "import { alpha } from '../render/material.mjs';\nexport const opacity = alpha;\n");
  writeFile(root, "src/gameplay/fishing.mjs", "import { opacity } from '../world/chunk.mjs';\nexport const state = { opacity };\n");
  writeFile(root, "src/app/main.mjs", "import { state } from '../gameplay/fishing.mjs';\nexport const app = () => state;\n");

  const result = runArchitectureGuard({ rootDir: root });
  assert.equal(result.ok, true, JSON.stringify(result.violations));
  assert.equal(result.violations.length, 0);
  assert.equal(result.layeredFiles, 5);
});

test("A1 blocks upward layer dependencies across static import, re-export, and dynamic import", (t) => {
  const root = createTempProject(t);
  writeFile(root, "src/core/bad.mjs", "import { x } from '../render/r.mjs';\nexport const v = x;\n");
  writeFile(root, "src/render/r.mjs", "export { w } from '../world/w.mjs';\nexport const x = 1;\n");
  writeFile(root, "src/world/w.mjs", "export const w = 2;\nexport async function load() { return import('../gameplay/g.mjs'); }\n");
  writeFile(root, "src/gameplay/g.mjs", "import '../app/a.mjs';\nexport const g = 3;\n");
  writeFile(root, "src/app/a.mjs", "export const a = 4;\n");

  const result = runArchitectureGuard({ rootDir: root });
  assert.equal(result.ok, false);

  const dirViolations = result.violations.filter((v) => v.rule === "A1-layer-direction");
  assert.equal(dirViolations.length, 4, JSON.stringify(dirViolations));

  assert.ok(dirViolations.some((v) => v.file === "src/core/bad.mjs" && v.line === 1));
  assert.ok(dirViolations.some((v) => v.file === "src/render/r.mjs" && v.line === 1));
  assert.ok(dirViolations.some((v) => v.file === "src/world/w.mjs" && v.line === 2));
  assert.ok(dirViolations.some((v) => v.file === "src/gameplay/g.mjs" && v.line === 1));
});

test("A1 blocks circular dependencies between layered modules", (t) => {
  const root = createTempProject(t);
  writeFile(root, "src/world/a.mjs", "import { b } from './b.mjs';\nexport const a = () => b;\n");
  writeFile(root, "src/world/b.mjs", "import { c } from './c.mjs';\nexport const b = () => c;\n");
  writeFile(root, "src/world/c.mjs", "import { a } from './a.mjs';\nexport const c = () => a;\n");

  const result = runArchitectureGuard({ rootDir: root });
  assert.equal(result.ok, false);

  const cycles = result.violations.filter((v) => v.rule === "A1-layer-cycle");
  assert.equal(cycles.length, 1, JSON.stringify(cycles));
  assert.match(cycles[0].message, /src\/world\/a\.mjs/);
  assert.match(cycles[0].message, /src\/world\/b\.mjs/);
  assert.match(cycles[0].message, /src\/world\/c\.mjs/);
  assert.equal(cycles[0].line, 1);
});

test("A1 blocks Three.js imports and DOM APIs inside src/core/ while ignoring comments and strings", (t) => {
  const root = createTempProject(t);
  writeFile(
    root,
    "src/core/clean.mjs",
    [
      "// Comment mentioning document.createElement and import('three')",
      "/* window.location + requestAnimationFrame */",
      "export const label = 'document window three';",
      "export const config = { document: 'metadata' };",
    ].join("\n") + "\n"
  );
  writeFile(
    root,
    "src/core/dirty.mjs",
    [
      "import * as THREE from 'three';",
      "export async function loadAddon() { return import('three/addons/loaders/GLTFLoader.js'); }",
      "export function badDom() {",
      "  const el = document.createElement('div');",
      "  return globalThis.window ? el : requestAnimationFrame(() => {});",
      "}",
    ].join("\n") + "\n"
  );

  const result = runArchitectureGuard({ rootDir: root });
  assert.equal(result.ok, false);

  const cleanViolations = result.violations.filter((v) => v.file === "src/core/clean.mjs");
  assert.equal(cleanViolations.length, 0, JSON.stringify(cleanViolations));

  const threeViolations = result.violations.filter(
    (v) => v.file === "src/core/dirty.mjs" && v.rule === "A1-core-forbidden-import"
  );
  assert.equal(threeViolations.length, 2, JSON.stringify(threeViolations));
  assert.equal(threeViolations[0].line, 1);
  assert.equal(threeViolations[1].line, 2);

  const domViolations = result.violations.filter(
    (v) => v.file === "src/core/dirty.mjs" && v.rule === "A1-core-dom-api"
  );
  assert.ok(domViolations.length >= 3, JSON.stringify(domViolations));
  assert.ok(domViolations.some((v) => v.line === 4 && /document/.test(v.message)));
  assert.ok(domViolations.some((v) => v.line === 5 && /window/.test(v.message)));
  assert.ok(domViolations.some((v) => v.line === 5 && /requestAnimationFrame/.test(v.message)));
});

test("A2 blocks any new PointLight instantiation while ignoring comments and strings", (t) => {
  const root = createTempProject(t);
  writeFile(
    root,
    "src/render/safe.mjs",
    [
      "// Zero PointLight: never call new THREE.PointLight()",
      "export const hudText = 'PointLight: 0 (new PointLight forbidden)';",
      "export function isPointLight(node) { return Boolean(node?.isPointLight); }",
    ].join("\n") + "\n"
  );
  writeFile(
    root,
    "src/render/bad-lights.mjs",
    [
      "export function makeLights(THREE, PointLight) {",
      "  const a = new THREE.PointLight(0xffffff, 1);",
      "  const b = new PointLight(0xffaa00, 2);",
      "  return [a, b];",
      "}",
    ].join("\n") + "\n"
  );

  const result = runArchitectureGuard({ rootDir: root });
  assert.equal(result.ok, false);
  assert.equal(result.pointLightCount, 2);
  assert.equal(result.pointLightBaselineMax, POINT_LIGHT_BASELINE_MAX);

  const a2 = result.violations.filter((v) => v.rule === "A2-point-light-redline");
  assert.equal(a2.length, 2, JSON.stringify(a2));
  assert.equal(a2[0].file, "src/render/bad-lights.mjs");
  assert.equal(a2[0].line, 2);
  assert.equal(a2[1].file, "src/render/bad-lights.mjs");
  assert.equal(a2[1].line, 3);
});

test("A3 blocks illegal 'pinned' chunk pipeline priority while allowing valid priorities", (t) => {
  const root = createTempProject(t);
  writeFile(
    root,
    "src/world/chunk-ok.mjs",
    [
      "// Historical note: never return 'pinned' here",
      "export function neighborPriority({ pinned }) {",
      "  if (pinned) return 'explicit';",
      "  return 'prefetch';",
      "}",
    ].join("\n") + "\n"
  );
  writeFile(
    root,
    "src/world/chunk-bad.mjs",
    [
      "export function badPriority({ pinned }) {",
      "  if (pinned) return 'pinned';",
      "  return 'visible';",
      "}",
      "export function reprioritizeBad(pipeline, key) {",
      "  pipeline.reprioritize(key, 'pinned');",
      "}",
    ].join("\n") + "\n"
  );

  const result = runArchitectureGuard({ rootDir: root });
  assert.equal(result.ok, false);

  const a3 = result.violations.filter((v) => v.rule === "A3-illegal-chunk-priority");
  assert.equal(a3.length, 2, JSON.stringify(a3));
  assert.equal(a3[0].file, "src/world/chunk-bad.mjs");
  assert.equal(a3[0].line, 2);
  assert.equal(a3[1].file, "src/world/chunk-bad.mjs");
  assert.equal(a3[1].line, 6);
});

test("A4 detects hardlinks in scripts/build.mjs with warn / error / off switch", (t) => {
  const root = createTempProject(t);
  writeFile(
    root,
    "scripts/build.mjs",
    [
      "import fs from 'node:fs';",
      "import { cp, link } from 'node:fs/promises';",
      "export async function copy(src, dest) {",
      "  await link(src, dest);",
      "  fs.linkSync(src, dest);",
      "  await cp(src, dest);",
      "}",
    ].join("\n") + "\n"
  );

  const warnRes = runArchitectureGuard({ rootDir: root, buildHardlinkMode: "warn" });
  assert.equal(warnRes.ok, true);
  assert.equal(warnRes.violations.length, 0);
  assert.equal(warnRes.warnings.length, 2, JSON.stringify(warnRes.warnings));
  assert.equal(warnRes.warnings[0].rule, "A4-build-hardlink");
  assert.equal(warnRes.warnings[0].line, 4);
  assert.equal(warnRes.warnings[1].line, 5);

  const strictRes = runArchitectureGuard({ rootDir: root, strictBuildIsolation: true });
  assert.equal(strictRes.ok, false);
  assert.equal(strictRes.violations.length, 2, JSON.stringify(strictRes.violations));
  assert.equal(strictRes.violations[0].rule, "A4-build-hardlink");

  const offRes = runArchitectureGuard({ rootDir: root, buildHardlinkMode: "off" });
  assert.equal(offRes.ok, true);
  assert.equal(offRes.warnings.length, 0);
  assert.equal(offRes.violations.length, 0);
});

test("CLI exits 0 on clean project and exits 1 with rule ID, file, and line on violation", (t) => {
  const cleanRoot = createTempProject(t);
  writeFile(cleanRoot, "src/core/pure.mjs", "export const add = (a, b) => a + b;\n");
  const okCli = runCli(["--root", cleanRoot]);
  assert.equal(okCli.status, 0, okCli.stderr);
  assert.match(okCli.stdout, /\[architecture-guard\] OK/);

  const badRoot = createTempProject(t);
  writeFile(badRoot, "src/render/light.mjs", "export const l = new THREE.PointLight();\n");
  const badCli = runCli(["--root", badRoot]);
  assert.equal(badCli.status, 1);
  assert.match(badCli.stderr, /\[A2-point-light-redline\]/);
  assert.match(badCli.stderr, /src\/render\/light\.mjs:1/);
});

test("Real repository 方块长沙 passes full read-only architecture guard with zero false positives", () => {
  const result = runArchitectureGuard({ rootDir: DEFAULT_PROJECT_ROOT });
  assert.equal(result.ok, true, JSON.stringify(result.violations, null, 2));
  assert.equal(result.violations.length, 0);
  assert.ok(result.checkedFiles >= 300, `expected >=300 src/*.mjs files, got ${result.checkedFiles}`);
  assert.equal(result.pointLightCount, 0, "real repo baseline should have 0 PointLight instantiations");
});
