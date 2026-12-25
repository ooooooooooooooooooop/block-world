import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const VERIFIER_SCRIPT = path.resolve(
  __dirname,
  "..",
  "scripts",
  "ops",
  "r20-verify-patches.py",
);

function git(cwd, args) {
  return execFileSync(
    "git",
    ["-c", "core.quotepath=false", "-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8" },
  );
}

function writeRepoFile(repo, rel, content) {
  const target = path.join(repo, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFixtureRepo(files) {
  const repo = makeTempDir("r20-verify-repo-");
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "r20-verify@example.test"]);
  git(repo, ["config", "user.name", "r20-verify"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  git(repo, ["config", "core.safecrlf", "false"]);
  for (const [rel, content] of Object.entries(files)) {
    writeRepoFile(repo, rel, content);
  }
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "baseline"]);
  return repo;
}

/**
 * 在 fixture 仓库工作树中执行变更，捕获相对基线的补丁文本，然后把工作树还原到基线。
 */
function capturePatch(repo, mutate) {
  try {
    mutate(repo);
    git(repo, ["add", "-N", "-A"]);
    return git(repo, ["diff", "--no-color", "--binary"]);
  } finally {
    git(repo, ["reset", "-q"]);
    git(repo, ["checkout", "-q", "--", "."]);
    git(repo, ["clean", "-fdq"]);
  }
}

function writePatchFile(patchDir, name, content) {
  fs.mkdirSync(patchDir, { recursive: true });
  const target = path.join(patchDir, name);
  fs.writeFileSync(target, content, "utf8");
  return target;
}

function runVerifier({ patchDir, repo, waveOrder, jsonOut, extraArgs = [] }) {
  const args = [
    "-B",
    VERIFIER_SCRIPT,
    "--patch-dir",
    patchDir,
    "--repo",
    repo,
  ];
  if (waveOrder !== undefined) {
    args.push("--wave-order", waveOrder);
  }
  if (jsonOut !== undefined) {
    args.push("--json-out", jsonOut);
  }
  args.push(...extraArgs);
  const res = spawnSync("python", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  let report = null;
  if (res.status === 0 || res.status === 1) {
    report = JSON.parse(res.stdout);
  }
  return { res, report };
}

function sha256File(filePath) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(filePath))
    .digest("hex");
}

function cleanupPaths(t, ...paths) {
  t.after(() => {
    for (const p of paths) {
      try {
        fs.rmSync(p, { recursive: true, force: true });
      } catch {
        // 忽略清理失败
      }
    }
  });
}

function numberedLines(prefix, count) {
  const lines = [];
  for (let i = 1; i <= count; i += 1) {
    lines.push(`export const ${prefix}${String(i).padStart(2, "0")} = ${i};`);
  }
  return `${lines.join("\n")}\n`;
}

test("正常多补丁波次：按 JSON 波次顺序全部通过并输出 UTF-8 无 BOM 报告", (t) => {
  const repo = createFixtureRepo({
    "方块长沙/src/app.mjs": "export const app = 1;\n",
    "方块长沙/README.md": "# demo\n",
    "方块长沙/data/shop.json": '{\n  "price": 1\n}\n',
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  const outDir = makeTempDir("r20-verify-out-");
  cleanupPaths(t, repo, patchDir, outDir);

  const p1 = writePatchFile(
    patchDir,
    "p1-add-wave.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/src/wave.mjs", "export const wave = 1;\n");
    }),
  );
  writePatchFile(
    patchDir,
    "p2-app.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/src/app.mjs", "export const app = 2;\n");
    }),
  );
  writePatchFile(
    patchDir,
    "p3-data.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/README.md", "# demo\n\n补充说明。\n");
      writeRepoFile(r, "方块长沙/data/shop.json", '{\n  "price": 2\n}\n');
    }),
  );

  const jsonOut = path.join(outDir, "report.json");
  const waveOrder = JSON.stringify([
    "p1-add-wave.patch",
    "p2-app.patch",
    "p3-data.patch",
  ]);
  const { res, report } = runVerifier({
    patchDir,
    repo,
    waveOrder,
    jsonOut,
  });

  assert.equal(res.status, 0, res.stderr);
  assert.equal(report.summary.patches_total, 3);
  assert.equal(report.summary.patches_listed_in_wave_order, 3);
  assert.equal(report.summary.patches_unlisted_appended, 0);
  assert.equal(report.summary.patches_passed, 3);
  assert.equal(report.summary.patches_failed, 0);
  assert.equal(report.summary.conflicts, 0);
  assert.equal(report.summary.redline_violations, 0);
  assert.equal(report.summary.whitespace_issues, 0);
  assert.equal(report.summary.pass, true);
  assert.equal(report.summary.exit_code, 0);

  assert.equal(report.baseline.isolated, true);
  assert.ok(report.applicability.scope.length > 0);
  assert.ok(report.applicability.does_not_cover.length >= 3);
  assert.ok(report.invalidation_conditions.length >= 3);
  assert.deepEqual(report.overlap_matrix, []);

  const first = report.patches[0];
  assert.equal(first.name, "p1-add-wave.patch");
  assert.equal(first.index, 1);
  assert.equal(first.listed_in_wave_order, true);
  assert.equal(first.bytes, fs.statSync(p1).size);
  assert.equal(first.sha256, sha256File(p1));
  assert.equal(first.conclusion, "PASS");
  assert.equal(first.applied, true);
  assert.equal(first.whitespace_check, "ok");
  assert.deepEqual(first.touched_files, ["方块长沙/src/wave.mjs"]);
  assert.equal(first.files[0].status, "added");
  assert.equal(first.point_light_added, 0);

  const second = report.patches[1];
  assert.equal(second.conclusion, "PASS");
  assert.deepEqual(second.touched_files, ["方块长沙/src/app.mjs"]);

  const third = report.patches[2];
  assert.equal(third.conclusion, "PASS");
  assert.deepEqual(third.touched_files, [
    "方块长沙/README.md",
    "方块长沙/data/shop.json",
  ]);

  // --json-out 文件必须存在、无 UTF-8 BOM，且与 stdout 报告一致。
  const outBuf = fs.readFileSync(jsonOut);
  assert.ok(
    !(outBuf[0] === 0xef && outBuf[1] === 0xbb && outBuf[2] === 0xbf),
    "报告不应包含 UTF-8 BOM",
  );
  assert.deepEqual(JSON.parse(outBuf.toString("utf8")), report);
  assert.ok(res.stdout.startsWith("{"), "stdout 应为 JSON 报告");

  // 只读保证：fixture 仓库工作树保持干净。
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
});

test("文件重叠保序成功：共享文件不同行段按波次顺序应用且逆序亦可通过", (t) => {
  const repo = createFixtureRepo({
    "方块长沙/src/shared.mjs": numberedLines("line", 40),
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  cleanupPaths(t, repo, patchDir);

  writePatchFile(
    patchDir,
    "a-top.patch",
    capturePatch(repo, (r) => {
      const lines = numberedLines("line", 40).split("\n");
      lines.splice(
        1,
        3,
        "export const line02 = 20;",
        "export const line02b = 21;",
        "export const line02c = 22;",
        "export const line02d = 23;",
        "export const line02e = 24;",
        "export const line02f = 25;",
        "export const line02g = 26;",
      );
      writeRepoFile(r, "方块长沙/src/shared.mjs", lines.join("\n"));
    }),
  );
  writePatchFile(
    patchDir,
    "b-bottom.patch",
    capturePatch(repo, (r) => {
      const lines = numberedLines("line", 40).split("\n");
      lines.splice(29, 3, "export const line30 = 300;", "export const line30b = 301;");
      writeRepoFile(r, "方块长沙/src/shared.mjs", lines.join("\n"));
    }),
  );

  const { res, report } = runVerifier({
    patchDir,
    repo,
    waveOrder: "a-top.patch,b-bottom.patch",
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(report.summary.patches_passed, 2);
  assert.equal(report.summary.overlapping_patch_pairs, 1);
  assert.equal(report.overlap_matrix.length, 1);
  const overlap = report.overlap_matrix[0];
  assert.equal(overlap.file, "方块长沙/src/shared.mjs");
  assert.deepEqual(overlap.patches, ["a-top.patch", "b-bottom.patch"]);
  assert.equal(overlap.hunk_ranges_overlap, false);
  assert.equal(overlap.changed_lines_overlap, false);
  assert.equal(overlap.both_applied_forward, true);
  assert.equal(overlap.reverse_order_ok, true);
  assert.equal(overlap.order_dependent, false);

  // JSON 对象形式（wave -> 列表）也应保留波次标签与顺序。
  const waveObject = JSON.stringify({
    "Wave 1A": ["a-top.patch"],
    "Wave 1B": ["b-bottom.patch"],
  });
  const objectRun = runVerifier({ patchDir, repo, waveOrder: waveObject });
  assert.equal(objectRun.res.status, 0, objectRun.res.stderr);
  assert.equal(objectRun.report.wave_order.provided, true);
  assert.deepEqual(objectRun.report.wave_order.listed, [
    "a-top.patch",
    "b-bottom.patch",
  ]);
  assert.equal(objectRun.report.wave_order.wave_labels["a-top.patch"], "Wave 1A");
  assert.equal(
    objectRun.report.wave_order.wave_labels["b-bottom.patch"],
    "Wave 1B",
  );
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
});

test("真实行级冲突 fail-closed：两份补丁改同一行，后者失败并记录精确行号", (t) => {
  const repo = createFixtureRepo({
    "方块长沙/src/conflict.mjs": numberedLines("value", 30),
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  cleanupPaths(t, repo, patchDir);

  writePatchFile(
    patchDir,
    "x-first.patch",
    capturePatch(repo, (r) => {
      const lines = numberedLines("value", 30).split("\n");
      lines[9] = "export const value10 = 100;";
      writeRepoFile(r, "方块长沙/src/conflict.mjs", lines.join("\n"));
    }),
  );
  writePatchFile(
    patchDir,
    "y-second.patch",
    capturePatch(repo, (r) => {
      const lines = numberedLines("value", 30).split("\n");
      lines[9] = "export const value10 = 200;";
      writeRepoFile(r, "方块长沙/src/conflict.mjs", lines.join("\n"));
    }),
  );

  const { res, report } = runVerifier({
    patchDir,
    repo,
    waveOrder: "x-first.patch,y-second.patch",
  });

  assert.equal(res.status, 1, "行级冲突必须返回非 0 退出码");
  assert.equal(report.summary.pass, false);
  assert.equal(report.summary.exit_code, 1);
  assert.equal(report.summary.conflicts, 1);
  assert.equal(report.summary.patches_passed, 1);
  assert.equal(report.summary.patches_failed, 1);

  const first = report.patches[0];
  const second = report.patches[1];
  assert.equal(first.name, "x-first.patch");
  assert.equal(first.conclusion, "PASS");
  assert.equal(first.applied, true);
  assert.equal(second.name, "y-second.patch");
  assert.equal(second.conclusion, "FAIL");
  assert.equal(second.apply_ok, false);
  assert.equal(second.applied, false);
  assert.ok(second.conclusion_reasons.includes("apply_conflict"));
  assert.match(
    second.apply_error,
    /patch failed: 方块长沙\/src\/conflict\.mjs:\d+/,
  );

  assert.equal(report.conflicts.length, 1);
  const conflict = report.conflicts[0];
  assert.equal(conflict.type, "apply_conflict");
  assert.equal(conflict.patch, "y-second.patch");
  assert.equal(conflict.applies_to_head_alone, true);
  assert.ok(
    conflict.files.some((item) => item.file === "方块长沙/src/conflict.mjs"),
    `应解析出冲突文件，实际: ${JSON.stringify(conflict.files)}`,
  );
  assert.deepEqual(conflict.exact_conflict_lines, [
    { file: "方块长沙/src/conflict.mjs", line: 10 },
  ]);
  const overlapWith = conflict.overlaps_with.find(
    (item) => item.patch === "x-first.patch",
  );
  assert.ok(overlapWith, "冲突应关联到共享该行的前置补丁");
  assert.equal(overlapWith.file, "方块长沙/src/conflict.mjs");
  assert.equal(overlapWith.changed_lines_overlap, true);
  assert.deepEqual(overlapWith.changed_overlap_lines, [10]);

  assert.equal(report.overlap_matrix.length, 1);
  const matrix = report.overlap_matrix[0];
  assert.equal(matrix.hunk_ranges_overlap, true);
  assert.equal(matrix.changed_lines_overlap, true);
  assert.deepEqual(matrix.changed_overlap_lines, [10]);
  assert.equal(matrix.both_applied_forward, false);
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
});

test("新增 PointLight 拦截：含 new THREE.PointLight 的补丁失败，纯文本提及不误报", (t) => {
  const repo = createFixtureRepo({
    "方块长沙/src/lighting.mjs": "export const lighting = [];\n",
    "方块长沙/README.md": "# demo\n",
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  cleanupPaths(t, repo, patchDir);

  writePatchFile(
    patchDir,
    "bad-light.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(
        r,
        "方块长沙/src/bad-light.mjs",
        [
          'import * as THREE from "three";',
          "export function makeLight() {",
          "  return new THREE.PointLight(0xffffff, 1);",
          "}",
          "",
        ].join("\n"),
      );
    }),
  );
  writePatchFile(
    patchDir,
    "good-doc.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(
        r,
        "方块长沙/README.md",
        "# demo\n\n新增 PointLight 必须为 0。\n",
      );
    }),
  );

  const { res, report } = runVerifier({
    patchDir,
    repo,
    waveOrder: "good-doc.patch,bad-light.patch",
  });

  assert.equal(res.status, 1, "命中 PointLight 红线必须返回非 0 退出码");
  assert.equal(report.summary.pass, false);
  assert.equal(report.summary.point_light_added, 1);
  assert.ok(report.summary.redline_violations >= 1);
  assert.equal(report.summary.conflicts, 0);

  const bad = report.patches.find((p) => p.name === "bad-light.patch");
  const good = report.patches.find((p) => p.name === "good-doc.patch");
  assert.equal(good.conclusion, "PASS");
  assert.equal(good.point_light_added, 0);
  assert.equal(bad.conclusion, "FAIL");
  assert.equal(bad.applied, true);
  assert.equal(bad.point_light_added, 1);
  assert.ok(bad.conclusion_reasons.includes("redline"));
  const hit = bad.redline_hits.find((item) => item.rule === "R-POINTLIGHT");
  assert.ok(hit, "应记录 R-POINTLIGHT 红线命中");
  assert.equal(hit.file, "方块长沙/src/bad-light.mjs");
  assert.equal(hit.line, 3);
  assert.match(hit.expr, /new THREE\.PointLight/);
  assert.ok(report.redline.violations.some((item) => item.patch === "bad-light.patch"));
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
});

test("触碰冻结文件拦截：台账 / fast-gate-core / probe-policy / r11–r15 探针全部阻断，r17 不误伤", (t) => {
  const repo = createFixtureRepo({
    "研究资料/docs/探图与改进台账.md": "# 历史台账\n",
    "方块长沙/scripts/lib/fast-gate-core.py": "VALUE = 1\n",
    "方块长沙/scripts/guard/probe-policy.py": "MODE = 'enforce'\n",
    "方块长沙/scripts/r12-real-walk.py": "print('r12')\n",
    "方块长沙/scripts/r15-fast-gate.py": "print('r15')\n",
    "方块长沙/scripts/gates/r17.py": "TASK = 'ride'\n",
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  cleanupPaths(t, repo, patchDir);

  const frozenTargets = [
    ["f1-ledger.patch", "研究资料/docs/探图与改进台账.md", "# 历史台账\n\n追加\n"],
    ["f2-core.patch", "方块长沙/scripts/lib/fast-gate-core.py", "VALUE = 2\n"],
    ["f3-probe.patch", "方块长沙/scripts/guard/probe-policy.py", "MODE = 'audit'\n"],
    ["f4-r12.patch", "方块长沙/scripts/r12-real-walk.py", "print('r12-v2')\n"],
    ["f5-r15.patch", "方块长沙/scripts/r15-fast-gate.py", "print('r15-v2')\n"],
  ];
  for (const [name, rel, content] of frozenTargets) {
    writePatchFile(
      patchDir,
      name,
      capturePatch(repo, (r) => writeRepoFile(r, rel, content)),
    );
  }
  writePatchFile(
    patchDir,
    "good-r17.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/scripts/gates/r17.py", "TASK = 'ride-v2'\n");
    }),
  );

  const order = [...frozenTargets.map(([name]) => name), "good-r17.patch"];
  const { res, report } = runVerifier({
    patchDir,
    repo,
    waveOrder: order.join(","),
  });

  assert.equal(res.status, 1, "触碰冻结文件必须返回非 0 退出码");
  assert.equal(report.summary.pass, false);
  assert.equal(report.summary.frozen_file_touches, frozenTargets.length);
  assert.equal(report.summary.conflicts, 0, "冻结文件补丁本身可应用，应作为红线阻断");

  for (const [name, rel] of frozenTargets) {
    const patch = report.patches.find((p) => p.name === name);
    assert.equal(patch.conclusion, "FAIL", `${name} 应被红线拦截`);
    assert.ok(patch.conclusion_reasons.includes("redline"));
    const hit = patch.redline_hits.find((item) => item.rule === "R-FROZEN");
    assert.ok(hit, `${name} 应记录 R-FROZEN`);
    assert.equal(hit.file, rel);
  }
  const good = report.patches.find((p) => p.name === "good-r17.patch");
  assert.equal(good.conclusion, "PASS", "r17.py 不属于冻结探针，不应被误伤");
  assert.deepEqual(good.redline_hits, []);
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
});

test("坏路径与缺文件报错：非 0 退出码且错误信息明确", (t) => {
  const repo = createFixtureRepo({
    "方块长沙/src/app.mjs": "export const app = 1;\n",
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  const emptyDir = makeTempDir("r20-verify-empty-");
  const nonGitDir = makeTempDir("r20-verify-nongit-");
  cleanupPaths(t, repo, patchDir, emptyDir, nonGitDir);

  writePatchFile(
    patchDir,
    "p1.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/src/app.mjs", "export const app = 2;\n");
    }),
  );

  const missingPatchDir = path.join(patchDir, "does-not-exist");
  const caseA = runVerifier({ patchDir: missingPatchDir, repo });
  assert.equal(caseA.res.status, 2);
  assert.equal(caseA.res.stdout, "");
  assert.match(caseA.res.stderr, /patch-dir/);
  assert.match(caseA.res.stderr, /不存在/);

  const missingRepo = path.join(repo, "no-such-repo");
  const caseB = runVerifier({ patchDir, repo: missingRepo });
  assert.equal(caseB.res.status, 2);
  assert.match(caseB.res.stderr, /repo/);

  const caseC = runVerifier({ patchDir, repo: nonGitDir });
  assert.equal(caseC.res.status, 2);
  assert.match(caseC.res.stderr, /Git|git/);

  const caseD = runVerifier({
    patchDir,
    repo,
    waveOrder: "p1.patch,ghost-patch.patch",
  });
  assert.equal(caseD.res.status, 2);
  assert.match(caseD.res.stderr, /ghost-patch\.patch/);

  const caseE = runVerifier({ patchDir: emptyDir, repo });
  assert.equal(caseE.res.status, 2);
  assert.match(caseE.res.stderr, /未找到/);

  const caseF = runVerifier({
    patchDir,
    repo,
    waveOrder: path.join(emptyDir, "missing-order.json"),
  });
  assert.equal(caseF.res.status, 2);
  assert.match(caseF.res.stderr, /wave-order/);
});

test("红线补充：.env 与 JSON/MD UTF-8 BOM 被拦截，.env.example 放行", (t) => {
  const repo = createFixtureRepo({
    "方块长沙/src/app.mjs": "export const app = 1;\n",
    "方块长沙/data/shop.json": '{\n  "price": 1\n}\n',
    "方块长沙/README.md": "# demo\n",
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  cleanupPaths(t, repo, patchDir);

  writePatchFile(
    patchDir,
    "env-bad.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, ".env", "SECRET=1\n");
    }),
  );
  writePatchFile(
    patchDir,
    "env-ok.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/.env.example", "SECRET=example\n");
    }),
  );
  writePatchFile(
    patchDir,
    "bom-json.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/data/bom.json", '\ufeff{\n  "a": 1\n}\n');
    }),
  );
  writePatchFile(
    patchDir,
    "bom-md.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/docs/bom.md", "\ufeff# BOM 文档\n");
    }),
  );
  writePatchFile(
    patchDir,
    "good-json.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(r, "方块长沙/data/shop.json", '{\n  "price": 3\n}\n');
    }),
  );

  const { res, report } = runVerifier({
    patchDir,
    repo,
    waveOrder: "env-bad.patch,env-ok.patch,bom-json.patch,bom-md.patch,good-json.patch",
  });

  assert.equal(res.status, 1);
  assert.equal(report.summary.dotenv_files, 1);
  assert.equal(report.summary.bom_violations, 2);
  assert.equal(report.summary.conflicts, 0);

  const byName = Object.fromEntries(
    report.patches.map((patch) => [patch.name, patch]),
  );
  assert.equal(byName["env-bad.patch"].conclusion, "FAIL");
  assert.ok(
    byName["env-bad.patch"].redline_hits.some(
      (hit) => hit.rule === "R-DOTENV" && hit.file === ".env",
    ),
  );
  assert.equal(byName["env-ok.patch"].conclusion, "PASS");
  assert.equal(byName["bom-json.patch"].conclusion, "FAIL");
  assert.ok(
    byName["bom-json.patch"].redline_hits.some(
      (hit) => hit.rule === "R-BOM" && hit.file === "方块长沙/data/bom.json",
    ),
  );
  assert.equal(byName["bom-md.patch"].conclusion, "FAIL");
  assert.ok(
    byName["bom-md.patch"].redline_hits.some(
      (hit) => hit.rule === "R-BOM" && hit.file === "方块长沙/docs/bom.md",
    ),
  );
  assert.equal(byName["good-json.patch"].conclusion, "PASS");
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
});

test("空白检查：git diff --check 捕获新增行尾随空白并阻断通过", (t) => {
  const repo = createFixtureRepo({
    "方块长沙/src/style.mjs": "export const a = 1;\nexport const b = 2;\n",
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  cleanupPaths(t, repo, patchDir);

  writePatchFile(
    patchDir,
    "ws-bad.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(
        r,
        "方块长沙/src/style.mjs",
        "export const a = 1;\nexport const b = 2;   \nexport const c = 3;\n",
      );
    }),
  );

  const { res, report } = runVerifier({
    patchDir,
    repo,
    waveOrder: "ws-bad.patch",
  });

  assert.equal(res.status, 1);
  assert.equal(report.summary.pass, false);
  assert.equal(report.summary.conflicts, 0);
  assert.ok(report.summary.whitespace_issues >= 1);
  const patch = report.patches[0];
  assert.equal(patch.conclusion, "FAIL");
  assert.equal(patch.applied, true);
  assert.equal(patch.whitespace_check, "failed");
  assert.ok(patch.conclusion_reasons.includes("whitespace"));
  assert.ok(
    patch.whitespace_errors.some(
      (err) =>
        err.file === "方块长沙/src/style.mjs" &&
        err.line === 2 &&
        err.message === "trailing whitespace.",
    ),
    `应报告行 2 尾随空白，实际: ${JSON.stringify(patch.whitespace_errors)}`,
  );
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
});

test("PointLight 扫描作用域对齐：tests/*.test.mjs 夹具字符串不误报，src/ 与 server/ 新增仍严格拦截", (t) => {
  const repo = createFixtureRepo({
    "方块长沙/src/lighting.mjs": "export const lighting = [];\n",
    "方块长沙/server/world.mjs": "export const world = {};\n",
    "方块长沙/tests/sample.test.mjs": 'import test from "node:test";\n',
  });
  const patchDir = makeTempDir("r20-verify-patches-");
  cleanupPaths(t, repo, patchDir);

  writePatchFile(
    patchDir,
    "test-fixture-ok.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(
        r,
        "方块长沙/tests/sample.test.mjs",
        [
          'import test from "node:test";',
          'const sample = "return new THREE.PointLight(0xffffff, 1);";',
          'const reflectSample = "Reflect.construct(THREE.PointLight, [])";',
          "",
        ].join("\n"),
      );
    }),
  );

  writePatchFile(
    patchDir,
    "src-bad-light.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(
        r,
        "方块长沙/src/lighting.mjs",
        [
          'import * as THREE from "three";',
          "export function spawnLight() {",
          "  return new THREE.PointLight(0xffffff, 1);",
          "}",
          "",
        ].join("\n"),
      );
    }),
  );

  writePatchFile(
    patchDir,
    "server-bad-reflect.patch",
    capturePatch(repo, (r) => {
      writeRepoFile(
        r,
        "方块长沙/server/world.mjs",
        [
          "export function spawnServerLight(THREE) {",
          "  return Reflect.construct(THREE.PointLight, [0xffffff, 1]);",
          "}",
          "",
        ].join("\n"),
      );
    }),
  );

  const { res, report } = runVerifier({
    patchDir,
    repo,
    waveOrder: "test-fixture-ok.patch,src-bad-light.patch,server-bad-reflect.patch",
  });

  assert.equal(res.status, 1, "src/ 或 server/ 新增 PointLight 必须返回非 0 退出码");
  assert.equal(report.summary.pass, false);
  assert.equal(report.summary.point_light_added, 2);

  const byName = Object.fromEntries(report.patches.map((p) => [p.name, p]));
  assert.equal(byName["test-fixture-ok.patch"].conclusion, "PASS");
  assert.equal(byName["test-fixture-ok.patch"].point_light_added, 0);
  assert.deepEqual(byName["test-fixture-ok.patch"].redline_hits, []);

  assert.equal(byName["src-bad-light.patch"].conclusion, "FAIL");
  assert.equal(byName["src-bad-light.patch"].point_light_added, 1);
  assert.ok(
    byName["src-bad-light.patch"].redline_hits.some(
      (hit) => hit.rule === "R-POINTLIGHT" && hit.file === "方块长沙/src/lighting.mjs",
    ),
  );

  assert.equal(byName["server-bad-reflect.patch"].conclusion, "FAIL");
  assert.equal(byName["server-bad-reflect.patch"].point_light_added, 1);
  assert.ok(
    byName["server-bad-reflect.patch"].redline_hits.some(
      (hit) => hit.rule === "R-POINTLIGHT" && hit.file === "方块长沙/server/world.mjs",
    ),
  );
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
});
