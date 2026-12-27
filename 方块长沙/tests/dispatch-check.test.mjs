import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { finishDispatch, prepareDispatch } from "../scripts/guard/dispatch-check.mjs";

function expectNoFileIO(t, invoke, code) {
  const spies = ["readFileSync", "writeFileSync", "mkdirSync"].map((name) =>
    t.mock.method(fs, name, () => { throw new Error("unexpected " + name); })
  );
  const result = invoke();
  for (const spy of spies) assert.equal(spy.mock.callCount(), 0);
  assert.equal(result.exitCode, 1);
  assert.deepEqual(result.reasonCodes, [code]);
}

for (const [name, invoke, code] of [
  ["finish --receipt auth.json", (p) => finishDispatch({ manifestPath: p, receiptPath: p + "/auth.json" }), "SENSITIVE_PATH"],
  ["finish --manifest .env", (p) => finishDispatch({ manifestPath: p + "/.env", receiptPath: p }), "SENSITIVE_PATH"],
  ["prepare --receipt-out auth.json", (p) => prepareDispatch({ manifestPath: p, receiptOut: p + "/auth.json" }), "SENSITIVE_PATH"],
  ["prepare --receipt-out 历史脚本", (p) => prepareDispatch({ manifestPath: p, receiptOut: p + "/scripts/r11-demo.py" }), "PROTECTED_PATH"],
  ["prepare --receipt-out 冻结台账", (p) => prepareDispatch({ manifestPath: p, receiptOut: p + "/研究资料/docs/探图与改进台账.md" }), "PROTECTED_PATH"],
  ["prepare 默认回执受保护", (p) => prepareDispatch({ manifestPath: p + "/data/raw/task.json" }), "PROTECTED_PATH"],
  ["finish 空回执", (p) => finishDispatch({ manifestPath: p, receiptPath: " " }), "INVALID_ARGS"],
  ["prepare 通配符", (p) => prepareDispatch({ manifestPath: p, receiptOut: "*.json" }), "WILDCARD_FORBIDDEN"],
]) {
  test("A-1 零读写零建目录 " + name, (t) => {
    const p = path.join(os.tmpdir(), "dispatch-mock-" + crypto.randomUUID());
    expectNoFileIO(t, () => invoke(p), code);
  });
}

test("A-1 finish 默认回执为联接时零读写", (t) => {
  const manifestPath = path.join(os.tmpdir(), "dispatch-link-" + crypto.randomUUID());
  const link = manifestPath + ".baseline.json";
  fs.symlinkSync(os.tmpdir(), link, "junction");
  t.after(() => fs.unlinkSync(link));
  expectNoFileIO(t, () => finishDispatch({ manifestPath }), "SYMLINK_ESCAPE");
});

test("A-1 prepare 输出父目录为联接时零读写", (t) => {
  const link = path.join(os.tmpdir(), "dispatch-parent-" + crypto.randomUUID());
  fs.symlinkSync(os.tmpdir(), link, "junction");
  t.after(() => fs.unlinkSync(link));
  expectNoFileIO(t, () => prepareDispatch({ manifestPath: link + ".json", receiptOut: path.join(link, "out.json") }), "SYMLINK_ESCAPE");
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "../scripts/guard/dispatch-check.mjs");

function git(cwd, args) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    encoding: "utf8",
  });
}

function sha256Text(text) {
  return crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function writeRel(rootDir, relPath, content) {
  const full = path.join(rootDir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  return full;
}

function runCli(args, cwd) {
  const res = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: "utf8",
  });
  let json = null;
  if (res.stdout && res.stdout.trim().startsWith("{")) {
    json = JSON.parse(res.stdout);
  }
  return { ...res, json };
}

function createFixtureRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-check-repo-"));
  const metaDir = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-check-meta-"));

  git(root, ["init"]);
  git(root, ["config", "core.autocrlf", "false"]);
  git(root, ["config", "user.name", "Test User"]);
  git(root, ["config", "user.email", "test@example.com"]);

  writeRel(
    root,
    "src/entry.mjs",
    "import { locateShop } from './shop.mjs';\nexport function runEntry() { return locateShop(); }\n"
  );
  writeRel(
    root,
    "src/shop.mjs",
    "import { getWallet } from './state.mjs';\nexport function locateShop() { return getWallet(); }\n"
  );
  writeRel(
    root,
    "src/state.mjs",
    "export function getWallet() { return 100; }\n"
  );
  writeRel(
    root,
    "src/other.mjs",
    "export function otherHelper() { return 1; }\n"
  );
  writeRel(
    root,
    "src/parallel-target.mjs",
    "export function parallelFn() { return 2; }\n"
  );
  writeRel(
    root,
    "src/dirty-tracked.mjs",
    "export const dirtyBase = 'v1';\n"
  );
  writeRel(
    root,
    "方块长沙/scripts/r11-real-walk.py",
    "# protected historical script\n"
  );
  writeRel(
    root,
    "方块长沙/scripts/r15-fast-gate.py",
    "# protected historical script\n"
  );
  writeRel(
    root,
    "研究资料/docs/探图与改进台账.md",
    "# frozen ledger\n"
  );

  git(root, ["add", "."]);
  git(root, ["commit", "-m", "init fixture"]);

  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const evidenceText = "AssertionError: expected <= 10, got 14.2\n";
  const evidencePath = path.join(metaDir, "failure.log");
  fs.writeFileSync(evidencePath, evidenceText, "utf8");

  const baseManifest = {
    taskId: "WP-TEST-01",
    baselineHead: head,
    reproCommand: "node --test tests/shop.test.mjs",
    failureOutput: {
      path: evidencePath,
      sha256: sha256Text(evidenceText),
    },
    actual: "shop distance 14.2 > 10",
    expected: "shop distance <= 10",
    ownershipChain: [
      { role: "entry", path: "src/entry.mjs", symbol: "runEntry" },
      { role: "caller", path: "src/shop.mjs", symbol: "locateShop" },
      { role: "stateOwner", path: "src/state.mjs", symbol: "getWallet" },
    ],
    firstFailingPredicate: "distance <= 10",
    writeFiles: [
      { path: "src/shop.mjs", reason: "修正店铺定位逻辑", state: "existing" },
    ],
    readonlyDeps: ["src/entry.mjs", "src/state.mjs"],
    parallelManifests: [],
    acceptanceCommands: {
      positive: ["node --test tests/shop.test.mjs"],
      negative: ["node --test tests/shop-negative.test.mjs"],
    },
  };

  function writeManifest(name, obj) {
    const p = path.join(metaDir, name);
    fs.writeFileSync(p, JSON.stringify(obj, null, 2) + "\n", "utf8");
    return p;
  }

  return {
    root,
    metaDir,
    head,
    evidencePath,
    baseManifest,
    writeManifest,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(metaDir, { recursive: true, force: true });
    },
  };
}

test("positive: pre-existing dirty tracked and untracked files are preserved and pass finish", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  // 制造派工前就存在的在途脏文件（已跟踪修改 + 未跟踪文件）
  writeRel(fx.root, "src/dirty-tracked.mjs", "export const dirtyBase = 'in-flight';\n");
  writeRel(fx.root, "src/dirty-untracked.mjs", "export const preExistingUntracked = true;\n");

  const manifestPath = fx.writeManifest("m-dirty.json", fx.baseManifest);
  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(prep.status, 0, `prepare failed: ${prep.stdout}\n${prep.stderr}`);
  assert.equal(prep.json.status, "OK");
  assert.equal(prep.json.preservedDirtyCount, 2);
  assert.match(prep.json.boundaryNotice, /不声称拦截所有 T3 原生调用/);

  // 仅修改白名单内的 src/shop.mjs
  writeRel(
    fx.root,
    "src/shop.mjs",
    "import { getWallet } from './state.mjs';\nexport function locateShop() { return getWallet() + 1; }\n"
  );

  const fin = runCli(["finish", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(fin.status, 0, `finish failed: ${fin.stdout}\n${fin.stderr}`);
  assert.equal(fin.json.status, "OK");
  assert.equal(fin.json.ownedChanges.length, 1);
  assert.equal(fin.json.ownedChanges[0].path, "src/shop.mjs");
  assert.equal(fin.json.preservedDirty.length, 2);
  assert.equal(fin.json.unownedChanges.length, 0);

  // 确认原有在途脏文件内容原封不动
  assert.match(fs.readFileSync(path.join(fx.root, "src/dirty-tracked.mjs"), "utf8"), /in-flight/);
  assert.equal(fs.existsSync(path.join(fx.root, "src/dirty-untracked.mjs")), true);
});

test("positive: valid absent new file with existing callerRef passes prepare and finish", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const manifest = structuredClone(fx.baseManifest);
  manifest.writeFiles = [
    { path: "src/shop.mjs", reason: "接入新纯函数", state: "existing" },
    {
      path: "src/shop-target.mjs",
      reason: "抽取无 DOM 纯函数",
      state: "absent",
      callerRef: { path: "src/shop.mjs", symbol: "locateShop" },
    },
  ];
  const manifestPath = fx.writeManifest("m-absent.json", manifest);

  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(prep.status, 0, `prepare failed: ${prep.stdout}\n${prep.stderr}`);
  assert.equal(prep.json.status, "OK");

  writeRel(fx.root, "src/shop-target.mjs", "export function buildTarget() { return { ok: true }; }\n");
  writeRel(
    fx.root,
    "src/shop.mjs",
    "import { buildTarget } from './shop-target.mjs';\nexport function locateShop() { return buildTarget(); }\n"
  );

  const fin = runCli(["finish", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(fin.status, 0, `finish failed: ${fin.stdout}\n${fin.stderr}`);
  assert.equal(fin.json.ownedChanges.length, 2);
  assert.equal(fin.json.unownedChanges.length, 0);
});

test("positive: disjoint parallelManifests pass prepare and claimed changes are separated in finish", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const parallelManifest = structuredClone(fx.baseManifest);
  parallelManifest.taskId = "WP-PARALLEL-02";
  parallelManifest.writeFiles = [
    { path: "src/parallel-target.mjs", reason: "并行任务独占文件", state: "existing" },
  ];
  const parallelPath = fx.writeManifest("m-parallel.json", parallelManifest);

  const mainManifest = structuredClone(fx.baseManifest);
  mainManifest.parallelManifests = [parallelPath];
  const mainPath = fx.writeManifest("m-main.json", mainManifest);

  const prep = runCli(["prepare", "--manifest", mainPath, "--repo-root", fx.root], fx.root);
  assert.equal(prep.status, 0, `prepare failed: ${prep.stdout}\n${prep.stderr}`);
  assert.equal(prep.json.parallelClaimsCount, 1);

  // 本单修改白名单文件，同时并行单据作者修改其认领的文件
  writeRel(fx.root, "src/shop.mjs", "export function locateShop() { return 42; }\n");
  writeRel(fx.root, "src/parallel-target.mjs", "export function parallelFn() { return 99; }\n");

  const fin = runCli(["finish", "--manifest", mainPath, "--repo-root", fx.root], fx.root);
  assert.equal(fin.status, 0, `finish failed: ${fin.stdout}\n${fin.stderr}`);
  assert.equal(fin.json.ownedChanges.length, 1);
  assert.equal(fin.json.claimedByParallel.length, 1);
  assert.equal(fin.json.claimedByParallel[0].path, "src/parallel-target.mjs");
  assert.equal(fin.json.claimedByParallel[0].claimedByTaskId, "WP-PARALLEL-02");
  assert.equal(fin.json.unownedChanges.length, 0);
});

test("negative: missing evidence and missing required fields fail with explicit reason codes", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const manifest = structuredClone(fx.baseManifest);
  delete manifest.failureOutput;
  delete manifest.firstFailingPredicate;
  manifest.acceptanceCommands = { positive: ["node --test a.mjs"], negative: [] };
  const manifestPath = fx.writeManifest("m-missing.json", manifest);

  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.notEqual(prep.status, 0);
  assert.ok(prep.json.reasonCodes.includes("MISSING_EVIDENCE"));
  assert.ok(prep.json.reasonCodes.includes("MISSING_FIELD"));
  assert.ok(prep.json.reasonCodes.includes("MISSING_ACCEPTANCE_COMMANDS"));
});

test("negative: stale evidence sha256 mismatch fails prepare", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  // 篡改证据文件内容，使单据中记录的 sha256 过期
  fs.writeFileSync(fx.evidencePath, "updated failure output\n", "utf8");
  const manifestPath = fx.writeManifest("m-stale-ev.json", fx.baseManifest);

  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.notEqual(prep.status, 0);
  assert.ok(prep.json.reasonCodes.includes("EVIDENCE_HASH_MISMATCH"));
});

test("negative: unknown ownership or missing symbol returns INVESTIGATE and non-zero exit", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const mUnknown = structuredClone(fx.baseManifest);
  mUnknown.ownershipChain = [
    { role: "entry", path: "src/entry.mjs", symbol: "runEntry" },
    { role: "stateOwner", path: "unknown", symbol: "未知" },
  ];
  const p1 = fx.writeManifest("m-unknown.json", mUnknown);
  const res1 = runCli(["prepare", "--manifest", p1, "--repo-root", fx.root], fx.root);
  assert.notEqual(res1.status, 0);
  assert.equal(res1.json.status, "INVESTIGATE");
  assert.ok(res1.json.reasonCodes.includes("INVESTIGATE_OWNERSHIP_UNKNOWN"));

  const mBadSymbol = structuredClone(fx.baseManifest);
  mBadSymbol.ownershipChain[1].symbol = "nonExistentSymbolXYZ";
  const p2 = fx.writeManifest("m-badsym.json", mBadSymbol);
  const res2 = runCli(["prepare", "--manifest", p2, "--repo-root", fx.root], fx.root);
  assert.notEqual(res2.status, 0);
  assert.equal(res2.json.status, "INVESTIGATE");
  assert.ok(res2.json.reasonCodes.includes("OWNERSHIP_SYMBOL_NOT_FOUND"));
});

test("negative: Windows case-insensitive collision within writeFiles and across parallelManifests", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  // 单据内大小写撞名
  const mSelf = structuredClone(fx.baseManifest);
  mSelf.writeFiles = [
    { path: "src/shop.mjs", reason: "修改一", state: "existing" },
    { path: "src\\Shop.mjs", reason: "大小写撞名", state: "existing" },
  ];
  const pSelf = fx.writeManifest("m-case-self.json", mSelf);
  const rSelf = runCli(["prepare", "--manifest", pSelf, "--repo-root", fx.root], fx.root);
  assert.notEqual(rSelf.status, 0);
  assert.ok(rSelf.json.reasonCodes.includes("CASE_COLLISION"));

  // 跨并行单据大小写撞名
  const mParallel = structuredClone(fx.baseManifest);
  mParallel.taskId = "WP-CASE-OTHER";
  mParallel.writeFiles = [{ path: "src/Shop.mjs", reason: "另一单声称写入", state: "existing" }];
  const pOther = fx.writeManifest("m-case-other.json", mParallel);

  const mMain = structuredClone(fx.baseManifest);
  mMain.parallelManifests = [pOther];
  const pMain = fx.writeManifest("m-case-main.json", mMain);
  const rCross = runCli(["prepare", "--manifest", pMain, "--repo-root", fx.root], fx.root);
  assert.notEqual(rCross.status, 0);
  assert.ok(rCross.json.reasonCodes.includes("CASE_COLLISION"));
  assert.ok(rCross.json.reasonCodes.includes("PARALLEL_WRITE_CONFLICT"));
});

test("negative: rejects traversal, wildcards, sensitive files, protected scripts, and junction escape", (t) => {
  const fx = createFixtureRepo();
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-check-outside-"));
  t.after(() => {
    fx.cleanup();
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  writeRel(outsideDir, "outside-data.mjs", "export const escaped = true;\n");
  const junctionPath = path.join(fx.root, "src", "escaped-link");
  fs.symlinkSync(outsideDir, junctionPath, process.platform === "win32" ? "junction" : "dir");

  const cases = [
    {
      name: "traversal",
      writePath: "../outside.txt",
      expectedCode: "PATH_TRAVERSAL",
    },
    {
      name: "wildcard",
      writePath: "src/*.mjs",
      expectedCode: "WILDCARD_FORBIDDEN",
    },
    {
      name: "sensitive-env",
      writePath: ".env",
      expectedCode: "SENSITIVE_PATH",
    },
    {
      name: "sensitive-auth",
      writePath: "config/auth.json",
      expectedCode: "SENSITIVE_PATH",
    },
    {
      name: "sensitive-key",
      writePath: "keys/id_rsa",
      expectedCode: "SENSITIVE_PATH",
    },
    {
      name: "protected-r11",
      writePath: "方块长沙/scripts/r11-real-walk.py",
      expectedCode: "PROTECTED_PATH",
    },
    {
      name: "protected-r15",
      writePath: "方块长沙/scripts/r15-fast-gate.py",
      expectedCode: "PROTECTED_PATH",
    },
    {
      name: "protected-ledger",
      writePath: "研究资料/docs/探图与改进台账.md",
      expectedCode: "PROTECTED_PATH",
    },
    {
      name: "junction-escape",
      writePath: "src/escaped-link/outside-data.mjs",
      expectedCode: "SYMLINK_ESCAPE",
    },
  ];

  for (const tc of cases) {
    const m = structuredClone(fx.baseManifest);
    m.writeFiles = [{ path: tc.writePath, reason: `test ${tc.name}`, state: "existing" }];
    const mp = fx.writeManifest(`m-${tc.name}.json`, m);
    const res = runCli(["prepare", "--manifest", mp, "--repo-root", fx.root], fx.root);
    assert.notEqual(res.status, 0, `expected failure for ${tc.name}`);
    assert.ok(
      res.json.reasonCodes.includes(tc.expectedCode),
      `${tc.name}: expected ${tc.expectedCode}, got ${JSON.stringify(res.json.reasonCodes)}`
    );
  }
});

test("negative: finish rejects out-of-whitelist edit without auto-reverting", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const manifestPath = fx.writeManifest("m-oob-edit.json", fx.baseManifest);
  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(prep.status, 0);

  // 越界修改 src/other.mjs
  writeRel(fx.root, "src/other.mjs", "export function otherHelper() { return 999; }\n");

  const fin = runCli(["finish", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.notEqual(fin.status, 0);
  assert.ok(fin.json.reasonCodes.includes("UNOWNED_CHANGES"));
  assert.equal(fin.json.unownedChanges.length, 1);
  assert.equal(fin.json.unownedChanges[0].path, "src/other.mjs");

  // 严禁自动回滚
  assert.match(fs.readFileSync(path.join(fx.root, "src/other.mjs"), "utf8"), /999/);
});

test("negative: finish rejects staged git mv rename escaping whitelist", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const manifestPath = fx.writeManifest("m-rename.json", fx.baseManifest);
  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(prep.status, 0);

  // 将白名单内的 src/shop.mjs 通过 git mv 改名到白名单外
  git(fx.root, ["mv", "src/shop.mjs", "src/shop-escaped.mjs"]);

  const fin = runCli(["finish", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.notEqual(fin.status, 0);
  assert.ok(fin.json.reasonCodes.includes("UNOWNED_CHANGES"));
  assert.ok(fin.json.reasonCodes.includes("RENAME_OUTSIDE_WHITELIST"));
  assert.ok(fin.json.unownedChanges.some((u) => u.path === "src/shop-escaped.mjs"));
  assert.equal(fs.existsSync(path.join(fx.root, "src/shop-escaped.mjs")), true);
});

test("negative: finish rejects untracked file outside whitelist", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const manifestPath = fx.writeManifest("m-untracked.json", fx.baseManifest);
  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(prep.status, 0);

  writeRel(fx.root, "src/rogue-new.mjs", "export const rogue = true;\n");

  const fin = runCli(["finish", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.notEqual(fin.status, 0);
  assert.ok(fin.json.reasonCodes.includes("UNOWNED_CHANGES"));
  assert.ok(fin.json.reasonCodes.includes("UNTRACKED_OUTSIDE_WHITELIST"));
  assert.ok(fin.json.unownedChanges.some((u) => u.path === "src/rogue-new.mjs"));
  assert.equal(fs.existsSync(path.join(fx.root, "src/rogue-new.mjs")), true);
});

test("negative: finish rejects tampered manifest modified without re-running prepare", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const manifestPath = fx.writeManifest("m-tamper.json", fx.baseManifest);
  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(prep.status, 0);

  // 跳过重签，直接往 manifest 里偷加一个写文件
  const tampered = structuredClone(fx.baseManifest);
  tampered.writeFiles.push({ path: "src/other.mjs", reason: "私自扩写", state: "existing" });
  fs.writeFileSync(manifestPath, JSON.stringify(tampered, null, 2) + "\n", "utf8");

  const fin = runCli(["finish", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.notEqual(fin.status, 0);
  assert.ok(fin.json.reasonCodes.includes("MANIFEST_TAMPERED"));
});

test("negative: prepare rejects baselineHead mismatch", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const manifest = structuredClone(fx.baseManifest);
  manifest.baselineHead = "0".repeat(40);
  const manifestPath = fx.writeManifest("m-head.json", manifest);

  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.notEqual(prep.status, 0);
  assert.ok(prep.json.reasonCodes.includes("HEAD_MISMATCH"));
});

const missingCaller = (m) =>
  m.writeFiles.push({
    path: "src/shop-target.mjs",
    reason: "新增纯函数模块",
    state: "absent",
    callerRef: { path: "src/missing-caller.mjs", symbol: "locateShop" },
  });
const setMissingTarget = (m) =>
  (m.writeFiles = [{ path: "src/missing-target.mjs", reason: "目标不存在", state: "existing" }]);
const setIllegalPath = (m) =>
  m.writeFiles.push({ path: "../outside.txt", reason: "非法路径", state: "existing" });
const setOwnerUnknown = (m) =>
  (m.ownershipChain = [
    { role: "entry", path: "src/entry.mjs", symbol: "runEntry" },
    { role: "stateOwner", path: "unknown", symbol: "未知" },
  ]);
const setOwnerMissingFile = (m) =>
  (m.ownershipChain = [
    { role: "entry", path: "src/entry.mjs", symbol: "runEntry" },
    { role: "caller", path: "src/missing-owner.mjs", symbol: "locateShop" },
  ]);

test("negative: prepare status/exit/full reasons/stderr hints/no receipt across write-set, ownership and illegal-path failures", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  // [名称, 单据改写, 期望 status, 期望退出码, 完整原因码, stderr 应有的提示, stderr 不应出现的内容]
  const cases = [
    ["callerRef-missing", missingCaller, "FAIL", 1, ["CALLER_REF_NOT_FOUND"], [/callerRef/], [/只读调查/, /退出码/]],
    ["write-target-missing", setMissingTarget, "FAIL", 1, ["WRITE_TARGET_NOT_FOUND"], [/writeFiles/], [/只读调查/, /退出码/]],
    ["illegal-path", setIllegalPath, "FAIL", 1, ["PATH_TRAVERSAL"], [], [/只读调查/, /退出码/]],
    ["write-set-with-illegal-path", (m) => { setMissingTarget(m); setIllegalPath(m); }, "FAIL", 1, ["WRITE_TARGET_NOT_FOUND", "PATH_TRAVERSAL"], [], [/writeFiles/, /只读调查/]],
    ["ownership-unknown", setOwnerUnknown, "INVESTIGATE", 2, ["INVESTIGATE_OWNERSHIP_UNKNOWN"], [/只读调查/, /仍保留/], [/退出码/, /\bFAIL\b/]],
    ["mixed-ownership-unknown", (m) => { missingCaller(m); setOwnerUnknown(m); }, "INVESTIGATE", 2, ["CALLER_REF_NOT_FOUND", "INVESTIGATE_OWNERSHIP_UNKNOWN"], [/只读调查/, /仍保留/], [/退出码/, /\bFAIL\b/]],
    ["mixed-ownership-file-missing", (m) => { missingCaller(m); setOwnerMissingFile(m); }, "INVESTIGATE", 2, ["CALLER_REF_NOT_FOUND", "OWNERSHIP_FILE_NOT_FOUND"], [/只读调查/, /仍保留/], [/退出码/, /\bFAIL\b/]],
  ];

  for (const [name, mutate, status, exit, reasons, has, lacks] of cases) {
    const manifest = structuredClone(fx.baseManifest);
    mutate(manifest);
    const manifestPath = fx.writeManifest(`m-${name}.json`, manifest);
    const res = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
    assert.equal(res.status, exit, name);
    assert.equal(res.json.status, status, name);
    assert.equal(res.json.exitCode, exit, name);
    assert.deepEqual([...res.json.reasonCodes].sort(), [...reasons].sort(), name);
    assert.equal(fs.existsSync(manifestPath + ".baseline.json"), false, name);
    assert.ok(res.stderr.startsWith(`[dispatch-check] ${status} (${res.json.reasonCodes.join(",")})`), `${name}: ${res.stderr}`);
    for (const re of has) assert.match(res.stderr, re, `${name}: ${res.stderr}`);
    for (const re of lacks) assert.doesNotMatch(res.stderr, re, `${name}: ${res.stderr}`);
  }
});

test("help: prepare --help documents exit codes; successful prepare keeps stderr empty", (t) => {
  const fx = createFixtureRepo();
  t.after(() => fx.cleanup());

  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8"));
  assert.equal(pkg.scripts["dispatch:prepare"], "node scripts/guard/dispatch-check.mjs prepare");

  const help = runCli(["prepare", "--help"], fx.root);
  assert.equal(help.status, 0, `prepare --help failed: ${help.stderr}`);
  assert.equal(help.json, null);
  for (const re of [/prepare --manifest/, /退出码 0/, /基线回执/, /不代表任务完成或上线/, /INVESTIGATE/, /退出码 2/, /只读调查/, /ownershipChain/, /FAIL/, /退出码 1/, /callerRef/, /非法路径/]) {
    assert.match(help.stdout, re);
  }

  const manifestPath = fx.writeManifest("m-help-prepare.json", fx.baseManifest);
  const prep = runCli(["prepare", "--manifest", manifestPath, "--repo-root", fx.root], fx.root);
  assert.equal(prep.status, 0, `prepare failed: ${prep.stdout}\n${prep.stderr}`);
  assert.equal(prep.json.status, "OK");
  assert.equal(prep.json.exitCode, 0);
  assert.equal(prep.stderr, "");
  assert.equal(fs.existsSync(manifestPath + ".baseline.json"), true);
});
