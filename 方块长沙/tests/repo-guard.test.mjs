import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runGuard } from "../scripts/guard/repo-guard.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GUARD_SCRIPT = path.resolve(__dirname, "../scripts/guard/repo-guard.mjs");

function git(cwd, args) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    encoding: "utf8",
  });
}

function runGuardCli(cwd, args = ["--staged"]) {
  return spawnSync(process.execPath, [GUARD_SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
  });
}

function runGuardInProcess(cwd, args = ["--staged"]) {
  const mode = args.includes("--all") ? "all" : "staged";
  const result = runGuard({ mode, cwd });
  const stdoutLines = [];
  const stderrLines = [];
  if (result.baselineWarnings.length > 0) {
    const sample = result.baselineWarnings.slice(0, 3).map((w) => w.path).join(", ");
    stderrLines.push(
      `[repo-guard] WARN baseline: ${result.baselineWarnings.length} frozen legacy tracked file(s) skipped under R2 baseline (e.g. ${sample})`
    );
  }
  if (!result.ok) {
    stderrLines.push(`[repo-guard] BLOCKED (${result.violations.length} violation(s), mode=${result.mode}):`);
    for (const v of result.violations) {
      stderrLines.push(`  - [${v.rule}] ${v.path}`);
      stderrLines.push(`    原因: ${v.message}`);
      stderrLines.push(`    修复: git restore --staged -- ":(top,literal)${v.path}"`);
      stderrLines.push(`    核对: git check-ignore -v -- "${v.path}"  (于仓库根目录执行)`);
    }
    stderrLines.push(`[repo-guard] failed checked=${result.checkedCount} took=${result.tookMs}ms`);
    return { status: 1, stdout: stdoutLines.join("\n"), stderr: stderrLines.join("\n") };
  }
  stdoutLines.push(
    `[repo-guard] OK mode=${result.mode} checked=${result.checkedCount} baseline=${result.baselineWarnings.length} took=${result.tookMs}ms`
  );
  return { status: 0, stdout: stdoutLines.join("\n"), stderr: stderrLines.join("\n") };
}

function writeRel(repoDir, relPath, content) {
  const full = path.join(repoDir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blockworld-guard-test-"));
  git(dir, ["init"]);
  git(dir, ["config", "user.name", "Test User"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  writeRel(
    dir,
    ".gitignore",
    [
      "node_modules/",
      "dist/",
      "方块长沙/data/raw/*.pbf",
      ".env",
      "!.env.example",
    ].join("\n") + "\n"
  );
  git(dir, ["add", ".gitignore"]);
  git(dir, ["commit", "-m", "init"]);
  return dir;
}

test("repo-guard R1 blocks staged blob > 50 MiB with actionable guidance", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const bigFile = "方块长沙/assets/oversize 样本.bin";
  const bigOid = execFileSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: repoDir,
    input: Buffer.alloc(50 * 1024 * 1024 + 1, 0x61),
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  }).trim();
  git(repoDir, ["update-index", "--add", "--cacheinfo", `100644,${bigOid},${bigFile}`]);

  const res = runGuardCli(repoDir, ["--staged"]);
  assert.notEqual(res.status, 0, "expected non-zero exit for >50 MiB staged blob");
  assert.match(res.stderr, /\[R1\]/);
  assert.match(res.stderr, /git restore --staged/);
  assert.match(res.stderr, /git check-ignore -v/);
});

test("repo-guard R2 blocks force-added forbidden raw data and dotenv files", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  writeRel(repoDir, "方块长沙/data/raw/a.pbf", "raw-pbf-payload");
  git(repoDir, ["add", "-f", "方块长沙/data/raw/a.pbf"]);

  const resRaw = runGuardInProcess(repoDir, ["--staged"]);
  assert.notEqual(resRaw.status, 0, "expected non-zero exit for data/raw/a.pbf");
  assert.match(resRaw.stderr, /\[R2\]/);
  assert.match(resRaw.stderr, /方块长沙\/data\/raw\/a\.pbf/);
  assert.match(resRaw.stderr, /git restore --staged/);

  git(repoDir, ["restore", "--staged", "方块长沙/data/raw/a.pbf"]);

  writeRel(repoDir, ".env", "SECRET=1\n");
  git(repoDir, ["add", "-f", ".env"]);
  const resEnv = runGuardInProcess(repoDir, ["--staged"]);
  assert.notEqual(resEnv.status, 0, "expected non-zero exit for .env");
  assert.match(resEnv.stderr, /\[R2\]/);
});

test("repo-guard handles Chinese/space paths and partial staging without false positives", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const partialPath = "方块长沙/src/中文 空格 局部暂存.txt";
  writeRel(repoDir, partialPath, "small staged content\n");
  git(repoDir, ["add", partialPath]);

  // Expand working tree file to >50 MiB WITHOUT staging it; --staged must inspect index blob only.
  fs.truncateSync(path.join(repoDir, ...partialPath.split("/")), 50 * 1024 * 1024 + 16);

  const res = runGuardInProcess(repoDir, ["--staged"]);
  assert.equal(res.status, 0, `unexpected failure for unstaged large edit: ${res.stderr}`);
  assert.match(res.stdout, /\[repo-guard\] OK/);
});

test("repo-guard allows valid files, .env.example, and clearance-r171..r175 whitelist", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  writeRel(repoDir, "方块长沙/src/合法 模块.mjs", "export const ok = true;\n");
  writeRel(repoDir, ".env.example", "PORT=4173\n");
  writeRel(repoDir, "研究资料/artifacts/clearance-r171/ok.txt", "verified\n");
  git(repoDir, ["add", "方块长沙/src/合法 模块.mjs", ".env.example", "研究资料/artifacts/clearance-r171/ok.txt"]);

  const resStaged = runGuardInProcess(repoDir, ["--staged"]);
  assert.equal(resStaged.status, 0, `expected exit 0, got stderr: ${resStaged.stderr}`);
  assert.match(resStaged.stdout, /took=\d+ms/);

  const resAll = runGuardInProcess(repoDir, ["--all"]);
  assert.equal(resAll.status, 0, `expected --all exit 0, got stderr: ${resAll.stderr}`);
  assert.match(resAll.stdout, /took=\d+ms/);
});

test("repo-guard R2 baseline allows unchanged blob OID but blocks swapped blob OID and same-commit baseline tampering", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const legacyPath = "方块长沙/data/raw/legacy-frozen.dat";
  writeRel(repoDir, legacyPath, "frozen-payload-v1\n");
  git(repoDir, ["add", "-f", legacyPath]);
  const legacyOid = git(repoDir, ["rev-parse", `:${legacyPath}`]).trim().toLowerCase();

  const baselineRel = "方块长沙/scripts/guard/r2-baseline.json";
  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 1,
        entries: { [legacyPath]: legacyOid },
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);
  git(repoDir, ["commit", "-m", "commit frozen legacy file and baseline"]);

  // Unchanged OID passes --all and --staged with baseline warning
  const okAll = runGuardInProcess(repoDir, ["--all"]);
  assert.equal(okAll.status, 0, `expected --all exit 0 for unchanged baseline blob, got: ${okAll.stderr}`);
  assert.match(okAll.stderr, /WARN baseline/);
  assert.match(okAll.stdout, /baseline=1/);

  const okStaged = runGuardInProcess(repoDir, ["--staged"]);
  assert.equal(okStaged.status, 0, `expected --staged exit 0 when clean, got: ${okStaged.stderr}`);

  // Swap in a new blob at the same legacy path -> both --staged and --all must block
  writeRel(repoDir, legacyPath, "tampered-payload-v2\n");
  git(repoDir, ["add", "-f", legacyPath]);
  const newOid = git(repoDir, ["rev-parse", `:${legacyPath}`]).trim().toLowerCase();
  assert.notEqual(newOid, legacyOid);

  const blockedStaged = runGuardInProcess(repoDir, ["--staged"]);
  assert.notEqual(blockedStaged.status, 0, "expected --staged to block swapped blob on baseline path");
  assert.match(blockedStaged.stderr, /\[R2\]/);
  assert.match(blockedStaged.stderr, /方块长沙\/data\/raw\/legacy-frozen\.dat/);

  const blockedAll = runGuardInProcess(repoDir, ["--all"]);
  assert.notEqual(blockedAll.status, 0, "expected --all to block swapped blob on baseline path");
  assert.match(blockedAll.stderr, /\[R2\]/);

  // Attempting to tamper with r2-baseline.json in the same staged commit must still be blocked by HEAD baseline
  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 1,
        entries: { [legacyPath]: newOid },
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);

  const blockedTamper = runGuardInProcess(repoDir, ["--staged"]);
  assert.notEqual(blockedTamper.status, 0, "expected HEAD baseline to block same-commit baseline tampering");
  assert.match(blockedTamper.stderr, /\[R2\]/);
});

test("repo-guard scans staged typechange (T) entries instead of skipping them", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const targetPath = "方块长沙/src/typechange-sample.txt";
  writeRel(repoDir, targetPath, "regular-file-body\n");
  git(repoDir, ["add", targetPath]);
  git(repoDir, ["commit", "-m", "add regular file"]);

  // Stage a real git typechange (100644 -> 120000 symlink) without requiring Windows symlink privileges
  const linkBlobOid = execFileSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: repoDir,
    input: "linked-target.txt",
    encoding: "utf8",
  }).trim();
  git(repoDir, ["update-index", "--cacheinfo", `120000,${linkBlobOid},${targetPath}`]);

  const statusLine = git(repoDir, ["diff", "--cached", "--name-status"]).trim();
  assert.match(statusLine, /^T\t方块长沙\/src\/typechange-sample\.txt$/);

  const res = runGuardInProcess(repoDir, ["--staged"]);
  assert.equal(res.status, 0, `expected exit 0 for allowed typechange, got stderr: ${res.stderr}`);
  assert.match(res.stdout, /checked=1\b/, `expected typechange to be scanned (checked=1), got: ${res.stdout}`);
});

test("repo-guard restore guidance works verbatim from repository subdirectories", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const forbiddenPath = "方块长沙/data/raw/sub dir/nested 样本.pbf";
  writeRel(repoDir, forbiddenPath, "forbidden-pbf\n");
  git(repoDir, ["add", "-f", forbiddenPath]);

  const subDir = path.join(repoDir, "方块长沙");
  const res = runGuardCli(subDir, ["--staged"]);
  assert.notEqual(res.status, 0, "expected non-zero exit for forbidden raw file");

  const match = res.stderr.match(/修复:\s*git restore --staged -- "([^"]+)"/);
  assert.ok(match, `expected :(top,literal) restore command in stderr, got:\n${res.stderr}`);
  const pathspec = match[1];
  assert.equal(pathspec, `:(top,literal)${forbiddenPath}`);

  const restoreRes = spawnSync("git", ["-c", "core.quotepath=false", "restore", "--staged", "--", pathspec], {
    cwd: subDir,
    encoding: "utf8",
  });
  assert.equal(restoreRes.status, 0, `expected restore from subdir to exit 0, stderr: ${restoreRes.stderr}`);

  const remainingStaged = git(repoDir, ["diff", "--cached", "--name-only"]).trim();
  assert.equal(remainingStaged, "", "expected file to be unstaged after running guidance command");
});

test("repo-guard initial baseline introduction verifies against HEAD and blocks smuggling new/swapped raw blobs", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const legacyPath = "方块长沙/data/raw/legacy-in-head.dat";
  writeRel(repoDir, legacyPath, "legacy-head-payload-v1\n");
  git(repoDir, ["add", "-f", legacyPath]);
  git(repoDir, ["commit", "-m", "add legacy raw file before baseline exists"]);
  const headLegacyOid = git(repoDir, ["rev-parse", `HEAD:${legacyPath}`]).trim().toLowerCase();

  const baselineRel = "方块长沙/scripts/guard/r2-baseline.json";

  // Case 1: HEAD has no baseline yet; staging a baseline that matches HEAD OID passes both --staged and --all
  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 1,
        entries: { [legacyPath]: headLegacyOid },
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);

  const okStaged = runGuardInProcess(repoDir, ["--staged"]);
  assert.equal(okStaged.status, 0, `expected --staged exit 0 for valid initial baseline, got: ${okStaged.stderr}`);
  const okAll = runGuardInProcess(repoDir, ["--all"]);
  assert.equal(okAll.status, 0, `expected --all exit 0 for valid initial baseline, got: ${okAll.stderr}`);
  assert.match(okAll.stdout, /baseline=1/);

  // Case 2a: HEAD still has no baseline; smuggling a brand-new raw file into r2-baseline.json must fail both --staged and --all
  const smuggledPath = "方块长沙/data/raw/smuggled-new.pbf";
  writeRel(repoDir, smuggledPath, "smuggled-new-raw-payload\n");
  git(repoDir, ["add", "-f", smuggledPath]);
  const smuggledOid = git(repoDir, ["rev-parse", `:${smuggledPath}`]).trim().toLowerCase();

  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 2,
        entries: {
          [legacyPath]: headLegacyOid,
          [smuggledPath]: smuggledOid,
        },
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);

  const blockedNewStaged = runGuardInProcess(repoDir, ["--staged"]);
  assert.notEqual(blockedNewStaged.status, 0, "expected --staged to block initial baseline smuggling a new raw file");
  assert.match(blockedNewStaged.stderr, /\[R2\]/);
  assert.match(blockedNewStaged.stderr, /r2-baseline\.json/);
  assert.match(blockedNewStaged.stderr, /git restore --staged/);

  const blockedNewAll = runGuardInProcess(repoDir, ["--all"]);
  assert.notEqual(blockedNewAll.status, 0, "expected --all to block initial baseline smuggling a new raw file");
  assert.match(blockedNewAll.stderr, /\[R2\]/);
  assert.match(blockedNewAll.stderr, /r2-baseline\.json/);

  // Clean up smuggled new file, then test Case 2b: swapping legacy raw blob and writing new OID into initial baseline
  git(repoDir, ["restore", "--staged", smuggledPath]);
  fs.rmSync(path.join(repoDir, ...smuggledPath.split("/")), { force: true });

  writeRel(repoDir, legacyPath, "swapped-head-payload-v2\n");
  git(repoDir, ["add", "-f", legacyPath]);
  const swappedOid = git(repoDir, ["rev-parse", `:${legacyPath}`]).trim().toLowerCase();
  assert.notEqual(swappedOid, headLegacyOid);

  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 1,
        entries: { [legacyPath]: swappedOid },
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);

  const blockedSwapStaged = runGuardInProcess(repoDir, ["--staged"]);
  assert.notEqual(blockedSwapStaged.status, 0, "expected --staged to block initial baseline with swapped legacy OID");
  assert.match(blockedSwapStaged.stderr, /\[R2\]/);
  assert.match(blockedSwapStaged.stderr, /r2-baseline\.json/);

  const blockedSwapAll = runGuardInProcess(repoDir, ["--all"]);
  assert.notEqual(blockedSwapAll.status, 0, "expected --all to block initial baseline with swapped legacy OID");
  assert.match(blockedSwapAll.stderr, /\[R2\]/);
  assert.match(blockedSwapAll.stderr, /r2-baseline\.json/);
});

test("repo-guard blocks subsequent commits that expand or tamper with committed r2-baseline.json but allows shrinking", (t) => {
  const repoDir = createTempRepo();
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  const legacyPath = "方块长沙/data/raw/frozen-in-head.dat";
  writeRel(repoDir, legacyPath, "frozen-v1\n");
  git(repoDir, ["add", "-f", legacyPath]);
  const legacyOid = git(repoDir, ["rev-parse", `:${legacyPath}`]).trim().toLowerCase();

  const baselineRel = "方块长沙/scripts/guard/r2-baseline.json";
  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 1,
        entries: { [legacyPath]: legacyOid },
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);
  git(repoDir, ["commit", "-m", "commit baseline"]);

  // Adding a new entry to committed baseline (even without staging the raw file) must be blocked
  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 2,
        entries: {
          [legacyPath]: legacyOid,
          "方块长沙/data/raw/future-bypass.pbf": "1".repeat(40),
        },
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);

  const blockedAdd = runGuardInProcess(repoDir, ["--staged"]);
  assert.notEqual(blockedAdd.status, 0, "expected --staged to block adding a new entry to committed baseline");
  assert.match(blockedAdd.stderr, /\[R2\]/);
  assert.match(blockedAdd.stderr, /r2-baseline\.json/);

  // Modifying an existing entry's OID in committed baseline must be blocked
  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 1,
        entries: { [legacyPath]: "2".repeat(40) },
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);

  const blockedOidChange = runGuardInProcess(repoDir, ["--staged"]);
  assert.notEqual(blockedOidChange.status, 0, "expected --staged to block changing an OID in committed baseline");
  assert.match(blockedOidChange.stderr, /\[R2\]/);
  assert.match(blockedOidChange.stderr, /r2-baseline\.json/);

  // Shrinking committed baseline (removing an entry) must be allowed
  writeRel(
    repoDir,
    baselineRel,
    JSON.stringify(
      {
        frozenAt: "2026-11-27",
        count: 0,
        entries: {},
      },
      null,
      2
    ) + "\n"
  );
  git(repoDir, ["add", baselineRel]);

  const allowedShrink = runGuardInProcess(repoDir, ["--staged"]);
  assert.equal(allowedShrink.status, 0, `expected --staged to allow shrinking baseline, got: ${allowedShrink.stderr}`);
});
