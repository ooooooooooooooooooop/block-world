import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolvePython } from "./helpers/python.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const CLI_SCRIPT = path.resolve(PROJECT_ROOT, "scripts/ops/r20-audit-wave-plan.py");

function makeTempDir(t, prefix = "r20-wave-plan-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writePatch(dir, name, text) {
  const full = path.join(dir, name);
  fs.writeFileSync(full, text, "utf8");
  return full;
}

function newFilePatch(filePath, lines) {
  return [
    `diff --git a/${filePath} b/${filePath}`,
    "new file mode 100644",
    "index 0000000..1111111",
    "--- /dev/null",
    `+++ b/${filePath}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((l) => `+${l}`),
    "",
  ].join("\n");
}

function modifyPatch(filePath, removed, added, context = ["// ctx"]) {
  const oldCount = context.length + removed.length;
  const newCount = context.length + added.length;
  return [
    `diff --git a/${filePath} b/${filePath}`,
    "index 1111111..2222222 100644",
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -1,${oldCount} +1,${newCount} @@`,
    context.map((l) => ` ${l}`).join("\n"),
    ...removed.map((l) => `-${l}`),
    ...added.map((l) => `+${l}`),
    "",
  ].join("\n");
}

function deletePatch(filePath, removed) {
  return [
    `diff --git a/${filePath} b/${filePath}`,
    "deleted file mode 100644",
    "index 1111111..0000000",
    `--- a/${filePath}`,
    "+++ /dev/null",
    `@@ -1,${removed.length} +0,0 @@`,
    ...removed.map((l) => `-${l}`),
    "",
  ].join("\n");
}

function renamePatch(fromPath, toPath) {
  return [
    `diff --git a/${fromPath} b/${toPath}`,
    "similarity index 100%",
    `rename from ${fromPath}`,
    `rename to ${toPath}`,
    "",
  ].join("\n");
}

function runPlan(python, args) {
  const res = spawnSync(python, ["-B", CLI_SCRIPT, ...args], {
    cwd: PROJECT_ROOT,
    encoding: "buffer",
    maxBuffer: 32 * 1024 * 1024,
  });
  const stdoutBytes = res.stdout || Buffer.alloc(0);
  const stderrText = (res.stderr || Buffer.alloc(0)).toString("utf8");
  const stdoutText = stdoutBytes.toString("utf8");
  let json = null;
  try {
    json = JSON.parse(stdoutText);
  } catch {
    json = null;
  }
  return { status: res.status, stdoutBytes, stdoutText, stderrText, json };
}

function assertWaveInvariants(report) {
  const writes = new Map(report.patches.map((p) => [p.name, new Set(p.files)]));
  report.waves.forEach((wave, wi) => {
    wave.forEach((p, i) => {
      assert.ok(writes.has(p), `wave ${wi} unknown patch ${p}`);
      wave.slice(i + 1).forEach((q) => {
        const a = writes.get(p);
        const b = writes.get(q);
        const overlap = [...a].filter((f) => b.has(f));
        assert.deepEqual(overlap, [], `wave ${wi} collision ${p} vs ${q}`);
      });
    });
  });
  const pos = new Map();
  report.waves.forEach((wave, wi) => wave.forEach((p) => pos.set(p, wi)));
  for (const p of report.patches) {
    for (const d of p.dependencies) {
      assert.ok(pos.has(d), `dependency ${d} not in waves`);
      assert.ok(pos.get(d) < pos.get(p.name), `${d} must run before ${p.name}`);
    }
  }
  assert.equal(report.waves.flat().length, report.patches.length);
  assert.equal(report.summary.wave_self_check_ok, true);
}

function snapshotTree(dir) {
  const out = [];
  const walk = (cur, rel) => {
    const entries = fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out.push({ path: relPath, type: "dir" });
        walk(full, relPath);
      } else {
        const st = fs.statSync(full);
        const hash = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex");
        out.push({ path: relPath, type: "file", size: st.size, mtimeMs: st.mtimeMs, sha256: hash });
      }
    }
  };
  walk(dir, "");
  return out;
}

test("(a) 真实形态多补丁目录：写集解析、碰撞矩阵排序、同波次两两零交集", (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const dir = makeTempDir(t);

  const pAlpha = writePatch(
    dir,
    "r20-alpha.patch",
    newFilePatch("方块长沙/src/a.js", ["export const a = 1;", "export const shared = true;"]) +
      modifyPatch("方块长沙/shared/common.js", ["old"], ["new1", "new2"]),
  );
  writePatch(
    dir,
    "r20-beta.patch",
    modifyPatch("方块长沙/shared/common.js", ["old"], ["beta"]) +
      newFilePatch("方块长沙/src/b.js", ["export const b = 2;"]),
  );
  writePatch(
    dir,
    "r20-gamma.patch",
    newFilePatch("方块长沙/src/a.js", ["export const a = 3;"]) +
      newFilePatch("方块长沙/src/c.js", ["export const c = 3;"]),
  );
  // rename 同时计入源路径和目标路径；deleted file 计入被删文件
  writePatch(dir, "r20-delta.patch", renamePatch("方块长沙/docs/old-name.txt", "方块长沙/docs/new-name.txt"));
  writePatch(dir, "r20-zeta.patch", deletePatch("方块长沙/legacy/old.js", ["const old = 1;"]));
  // git C 风格引号 + 八进制 UTF-8 路径：docs/方块.txt
  const quoted =
    'diff --git "a/docs/\\346\\226\\271\\345\\235\\227.txt" "b/docs/\\346\\226\\271\\345\\235\\227.txt"\n' +
    "new file mode 100644\n" +
    "--- /dev/null\n" +
    '+++ "b/docs/\\346\\226\\271\\345\\235\\227.txt"\n' +
    "@@ -0,0 +1,1 @@\n" +
    "+hello\n";
  writePatch(dir, "r20-quoted.patch", quoted);

  const { status, stdoutBytes, json } = runPlan(python, ["--patch-dir", dir]);
  assert.equal(status, 0, "expected exit 0");
  assert.ok(json, "stdout must be valid JSON");
  assert.notDeepEqual([...stdoutBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "stdout must not start with UTF-8 BOM");

  assert.equal(json.schema_version, "1.0");
  assert.equal(typeof json.duration_ms, "number");
  assert.ok(json.duration_ms >= 0);
  assert.equal(json.summary.patch_count, 6);
  assert.equal(json.summary.ok, true);
  assert.equal(json.cycle_error, null);
  assert.deepEqual(json.redline_violations, []);
  assert.equal(typeof json.applicability, "string");
  assert.ok(json.applicability.length > 0);
  assert.ok(Array.isArray(json.invalidation_conditions) && json.invalidation_conditions.length > 0);
  for (const key of ["schema_version", "duration_ms", "summary", "waves", "shared_files", "redline_violations", "cycle_error", "applicability", "invalidation_conditions"]) {
    assert.ok(key in json, `missing key ${key}`);
  }

  const byName = new Map(json.patches.map((p) => [p.name, p]));
  // 精确解析：字节数 / SHA-256 / 增删行数
  const alphaBytes = fs.readFileSync(pAlpha);
  assert.equal(byName.get("r20-alpha").bytes, alphaBytes.length);
  assert.equal(byName.get("r20-alpha").sha256, crypto.createHash("sha256").update(alphaBytes).digest("hex"));
  assert.equal(byName.get("r20-alpha").added_lines, 4);
  assert.equal(byName.get("r20-alpha").deleted_lines, 1);
  assert.deepEqual(byName.get("r20-alpha").files, ["方块长沙/src/a.js", "方块长沙/shared/common.js"]);
  assert.deepEqual(byName.get("r20-delta").files, ["方块长沙/docs/old-name.txt", "方块长沙/docs/new-name.txt"]);
  assert.deepEqual(byName.get("r20-zeta").files, ["方块长沙/legacy/old.js"]);
  assert.deepEqual(byName.get("r20-zeta").deleted_files, ["方块长沙/legacy/old.js"]);
  assert.deepEqual(byName.get("r20-quoted").files, ["docs/方块.txt"]);
  assert.deepEqual(byName.get("r20-quoted").new_files, ["docs/方块.txt"]);

  // 碰撞矩阵：common.js 与 src/a.js 各被 2 份补丁共享，按冲突度降序
  const sharedMap = new Map(json.shared_files.map((s) => [s.file, s]));
  assert.equal(json.shared_files.length, 2);
  assert.deepEqual(sharedMap.get("方块长沙/shared/common.js").patches, ["r20-alpha", "r20-beta"]);
  assert.deepEqual(sharedMap.get("方块长沙/src/a.js").patches, ["r20-alpha", "r20-gamma"]);
  for (const s of json.shared_files) {
    assert.equal(s.patch_count, 2);
    assert.equal(s.conflict_degree, 1);
  }
  for (let i = 1; i < json.shared_files.length; i++) {
    assert.ok(json.shared_files[i - 1].conflict_degree >= json.shared_files[i].conflict_degree);
  }

  // 波次不变量：同波次两两零交集
  assertWaveInvariants(json);
  const waveOf = new Map();
  json.waves.forEach((w, i) => w.forEach((p) => waveOf.set(p, i)));
  assert.notEqual(waveOf.get("r20-alpha"), waveOf.get("r20-beta"));
  assert.notEqual(waveOf.get("r20-alpha"), waveOf.get("r20-gamma"));
  // beta 与 gamma 无冲突：应能被贪心地放入同一波次
  assert.equal(waveOf.get("r20-beta"), waveOf.get("r20-gamma"));
  // 4 份互不相交的补丁可在同一波次
  assert.ok(json.summary.wave_count <= 3 && json.summary.wave_count >= 2);
});

test("(b) --deps-json 有向无环依赖：按拓扑序分波次且遵守冲突约束", (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const dir = makeTempDir(t);
  writePatch(dir, "r20-base.patch", newFilePatch("src/base.js", ["export const base = 1;"]));
  writePatch(dir, "r20-mid.patch", newFilePatch("src/mid.js", ["export const mid = 1;"]));
  writePatch(dir, "r20-top.patch", newFilePatch("src/top.js", ["export const top = 1;"]));
  // side 与 mid 共享 src/mid.js，但与 base/top 无交集
  writePatch(dir, "r20-side.patch", modifyPatch("src/mid.js", ["old"], ["side"]));

  const depsPath = path.join(dir, "deps.json");
  // 兼容带 .patch 后缀的键名
  fs.writeFileSync(
    depsPath,
    JSON.stringify({
      "r20-mid.patch": ["r20-base"],
      "r20-top": ["r20-mid"],
      "r20-side": ["r20-base", "r20-ghost"],
    }),
    "utf8",
  );

  const { status, json } = runPlan(python, ["--patch-dir", dir, "--pattern", "r20-*.patch", "--deps-json", depsPath]);
  assert.equal(status, 0);
  assert.equal(json.cycle_error, null);
  assert.equal(json.summary.ok, true);
  assert.ok(json.warnings.some((w) => w.includes("r20-ghost")), "unknown dep should warn");

  const waveOf = new Map();
  json.waves.forEach((w, i) => w.forEach((p) => waveOf.set(p, i)));
  assert.ok(waveOf.get("r20-base") < waveOf.get("r20-mid"));
  assert.ok(waveOf.get("r20-mid") < waveOf.get("r20-top"));
  assert.ok(waveOf.get("r20-base") < waveOf.get("r20-side"));
  // side 与 mid 冲突必须分开
  assert.notEqual(waveOf.get("r20-side"), waveOf.get("r20-mid"));
  // side 因依赖 base 且冲突 mid 落到第 3 波；top 与 side 无写集交集，复用第 3 波
  assert.equal(json.summary.wave_count, 3);
  assert.equal(waveOf.get("r20-top"), waveOf.get("r20-side"));
  assertWaveInvariants(json);
  const byName = new Map(json.patches.map((p) => [p.name, p]));
  assert.deepEqual(byName.get("r20-mid").dependencies, ["r20-base"]);
  assert.deepEqual(byName.get("r20-side").dependencies, ["r20-base"]);
  assert.equal(byName.get("r20-top").wave, waveOf.get("r20-top"));
});

test("(c) 注入循环依赖 A→B→A：精确报 CYCLE_DETECTED 且退出码 1", (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const dir = makeTempDir(t);
  writePatch(dir, "r20-a.patch", newFilePatch("src/only-a.js", ["export const a = 1;"]));
  writePatch(dir, "r20-b.patch", newFilePatch("src/only-b.js", ["export const b = 1;"]));
  writePatch(dir, "r20-c.patch", newFilePatch("src/only-c.js", ["export const c = 1;"]));
  const depsPath = path.join(dir, "deps-cycle.json");
  fs.writeFileSync(depsPath, JSON.stringify({ "r20-a": ["r20-b"], "r20-b": ["r20-a"], "r20-c": ["r20-a"] }), "utf8");

  const { status, json } = runPlan(python, ["--patch-dir", dir, "--deps-json", depsPath]);
  assert.equal(status, 1);
  assert.ok(json);
  assert.equal(json.cycle_error.code, "CYCLE_DETECTED");
  assert.deepEqual(json.waves, []);
  assert.equal(json.summary.ok, false);
  assert.equal(json.summary.cycle_detected, true);
  assert.ok(json.summary.wave_count === 0);
  // 环路径精确包含 a 与 b，首尾闭合
  const cycle = json.cycle_error.cycle;
  assert.ok(cycle.length >= 3);
  assert.equal(cycle[0], cycle[cycle.length - 1]);
  assert.ok(cycle.includes("r20-a") && cycle.includes("r20-b"));
  assert.ok(!cycle.includes("r20-c"), "c 不在环上");
  assert.ok(json.cycle_error.unresolved_patches.includes("r20-a"));
  assert.ok(json.cycle_error.unresolved_patches.includes("r20-b"));
  assert.ok(json.summary.redline_violation_count === 0);
});

test("(d) 红线预筛：冻结台账 / .env / data/raw / src 新增 PointLight / UTF-8 BOM 精确拦截", (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const dir = makeTempDir(t);
  writePatch(
    dir,
    "r20-bad-ledger.patch",
    modifyPatch("研究资料/docs/台账/探图与改进台账.md", ["old"], ["new"]),
  );
  writePatch(dir, "r20-bad-env.patch", newFilePatch(".env", ["SECRET=1"]));
  writePatch(dir, "r20-bad-raw.patch", newFilePatch("方块长沙/data/raw/hunan-latest.bin", ["raw"]));
  writePatch(
    dir,
    "r20-bad-light.patch",
    modifyPatch("方块长沙/src/render/lights.js", [], ["const lamp = new THREE.PointLight(0xffffff, 1);"]),
  );
  writePatch(dir, "r20-bad-light-server.patch", newFilePatch("server/scene.js", ["export const p = new PointLight();"]));
  writePatch(dir, "r20-bad-bom-content.patch", newFilePatch("方块长沙/src/bom.js", ["\ufeffexport const bom = true;"]));
  const bomFileText = "\ufeff" + newFilePatch("方块长沙/src/bom-file.js", ["export const ok = 1;"]);
  fs.writeFileSync(path.join(dir, "r20-bad-bom-file.patch"), bomFileText, "utf8");
  // 不应误报的对照补丁
  writePatch(
    dir,
    "r20-ok-remove-light.patch",
    modifyPatch("方块长沙/src/render/lights.js", ["const old = new THREE.PointLight();"], []),
  );
  writePatch(dir, "r20-ok-doc-light.patch", newFilePatch("docs/light-notes.md", ["PointLight is banned in src/"]));
  writePatch(dir, "r20-ok-env-example.patch", newFilePatch(".env.example", ["PORT=8080"]));

  const outPath = path.join(dir, "out", "report.json");
  const { status, json } = runPlan(python, ["--patch-dir", dir, "--json-out", outPath]);
  assert.equal(status, 1);
  assert.equal(json.summary.ok, false);
  assert.equal(json.summary.redline_violation_count, json.redline_violations.length);

  const byRule = (rule) => json.redline_violations.filter((v) => v.rule === rule);
  assert.deepEqual(byRule("frozen_ledger").map((v) => v.patch), ["r20-bad-ledger"]);
  assert.equal(byRule("frozen_ledger")[0].file, "研究资料/docs/台账/探图与改进台账.md");
  assert.deepEqual(byRule("env_file").map((v) => v.patch), ["r20-bad-env"]);
  assert.deepEqual(byRule("raw_data").map((v) => v.patch), ["r20-bad-raw"]);
  assert.deepEqual(
    byRule("pointlight_added").map((v) => v.patch).sort(),
    ["r20-bad-light", "r20-bad-light-server"],
  );
  assert.deepEqual(
    byRule("utf8_bom").map((v) => v.patch).sort(),
    ["r20-bad-bom-content", "r20-bad-bom-file"],
  );
  const flagged = new Set(json.redline_violations.map((v) => v.patch));
  for (const okName of ["r20-ok-remove-light", "r20-ok-doc-light", "r20-ok-env-example"]) {
    assert.ok(!flagged.has(okName), `${okName} 不应被红线误报`);
  }
  // 即使命中红线，碰撞矩阵与波次仍需给出供修复参考
  assert.ok(json.waves.flat().length === 10);
  assertWaveInvariants(json);

  // --json-out 写出 UTF-8 无 BOM，且与 stdout 报告一致
  assert.ok(fs.existsSync(outPath));
  const outBytes = fs.readFileSync(outPath);
  assert.notDeepEqual([...outBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "report file must be UTF-8 without BOM");
  const fromFile = JSON.parse(outBytes.toString("utf8"));
  assert.deepEqual(fromFile.waves, json.waves);
  assert.equal(fromFile.summary.redline_violation_count, json.summary.redline_violation_count);
  assert.ok(outBytes.toString("utf8").includes("研究资料/docs/台账/探图与改进台账.md"));
});

test("(e) 只读零副作用：补丁目录内容/mtime/哈希在运行前后完全一致且无残留文件", (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const dir = makeTempDir(t);
  writePatch(dir, "r20-one.patch", newFilePatch("src/one.js", ["export const one = 1;"]));
  writePatch(dir, "r20-two.patch", modifyPatch("src/one.js", ["a"], ["b"]) + newFilePatch("src/two.js", ["export const two = 2;"]));
  const before = snapshotTree(dir);

  const first = runPlan(python, ["--patch-dir", dir]);
  assert.equal(first.status, 0);
  const afterFirst = snapshotTree(dir);
  assert.deepEqual(afterFirst, before, "无 --json-out 时补丁目录不得发生任何变化");

  const reportDir = makeTempDir(t, "r20-wave-out-");
  const outPath = path.join(reportDir, "wave-plan.json");
  const second = runPlan(python, ["--patch-dir", dir, "--json-out", outPath]);
  assert.equal(second.status, 0);
  const afterSecond = snapshotTree(dir);
  assert.deepEqual(afterSecond, before, "--json-out 写到外部目录时补丁目录不得变化");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["r20-one.patch", "r20-two.patch"]);

  // 两次运行结果确定性一致（仅 duration_ms 可变）
  const strip = (r) => ({ ...r, duration_ms: undefined, summary: { ...r.summary, duration_ms: undefined } });
  assert.deepEqual(strip(second.json), strip(first.json));
  assert.deepEqual(second.json.waves, [["r20-one"], ["r20-two"]]);
  assertWaveInvariants(second.json);
});

test("(f) 参数/输入故障：目录缺失、依赖 JSON 非法均返回退出码 2 且为标准 JSON 错误", (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const dir = makeTempDir(t);
  const missing = runPlan(python, ["--patch-dir", path.join(dir, "no-such-dir")]);
  assert.equal(missing.status, 2);
  assert.equal(missing.json.error.code, "PATCH_DIR_NOT_FOUND");

  const badDeps = path.join(dir, "bad-deps.json");
  fs.writeFileSync(badDeps, "{not-json", "utf8");
  const bad = runPlan(python, ["--patch-dir", dir, "--deps-json", badDeps]);
  assert.equal(bad.status, 2);
  assert.equal(bad.json.error.code, "DEPS_JSON_INVALID");

  const wrongShape = path.join(dir, "wrong-shape.json");
  fs.writeFileSync(wrongShape, JSON.stringify(["a"]), "utf8");
  const badShape = runPlan(python, ["--patch-dir", dir, "--deps-json", wrongShape]);
  assert.equal(badShape.status, 2);
  assert.equal(badShape.json.error.code, "DEPS_JSON_INVALID");

  // 空目录：0 份补丁也应安全返回空计划
  const empty = runPlan(python, ["--patch-dir", dir, "--pattern", "nomatch-*.patch"]);
  assert.equal(empty.status, 0);
  assert.equal(empty.json.summary.patch_count, 0);
  assert.deepEqual(empty.json.waves, []);
});

test("(g) 真实样本：若系统临时目录存在 r20-distill-*.patch 则实测波次划分", (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const temps = [os.tmpdir(), process.env.TEMP, process.env.TMP].filter(Boolean);
  const sampleDir = temps.find((d) => fs.readdirSync(d).some((n) => /^r20-distill-.*\.patch$/.test(n)));
  if (!sampleDir) {
    t.skip("系统中无 r20-distill-*.patch 真实样本");
    return;
  }
  const sampleCount = fs.readdirSync(sampleDir).filter((n) => /^r20-distill-.*\.patch$/.test(n)).length;
  const { status, json } = runPlan(python, ["--patch-dir", sampleDir, "--pattern", "r20-distill-*.patch"]);
  assert.equal(status, 0, JSON.stringify(json && json.redline_violations));
  assert.equal(json.summary.patch_count, sampleCount);
  assert.equal(json.summary.cycle_detected, false);
  assert.ok(json.shared_files.length >= 1, "真实样本应检出共享文件");
  assert.ok(json.waves.length >= 2, "真实样本应划分出多个波次");
  assertWaveInvariants(json);
  // 共享文件排序单调不增
  for (let i = 1; i < json.shared_files.length; i++) {
    assert.ok(json.shared_files[i - 1].conflict_degree >= json.shared_files[i].conflict_degree);
  }
  // 每个被 >=2 份补丁触及的文件都必须出现在 shared_files
  const touchCount = new Map();
  for (const p of json.patches) for (const f of p.files) touchCount.set(f, (touchCount.get(f) || 0) + 1);
  const expectedShared = [...touchCount.entries()].filter(([, c]) => c >= 2).map(([f]) => f).sort();
  assert.deepEqual(json.shared_files.map((s) => s.file).sort(), expectedShared);
  // 冲突补丁不得同波次
  const waveOf = new Map();
  json.waves.forEach((w, i) => w.forEach((p) => waveOf.set(p, i)));
  for (const s of json.shared_files) {
    const ws = new Set(s.patches.map((p) => waveOf.get(p)));
    assert.equal(ws.size, s.patches.length, `共享文件 ${s.file} 的补丁必须分散在不同波次`);
  }
});
