import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PREFLIGHT_SRC = path.resolve(__dirname, "../scripts/ops/r20-preflight.py");
const REAL_ECONOMY_UI_SRC = path.resolve(__dirname, "../scripts/ops/r20-audit-economy-ui.py");
const REAL_DEADWIRES_SRC = path.resolve(__dirname, "../scripts/ops/r20-audit-deadwires.py");
const REAL_I18N_A11Y_SRC = path.resolve(__dirname, "../scripts/ops/r20-audit-i18n-a11y.py");
const PYTHON_CMD = process.platform === "win32" ? "python" : "python3";

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function runGit(cwd, args) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

function createFixtureGitRepo({
  buildInfoOverrides = {},
  omitBuildInfo = false,
  dirtyWorktree = false,
  extraFiles = {},
} = {}) {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-repo-"));
  const gameDir = path.join(repoRoot, "方块长沙");
  const distDir = path.join(gameDir, "dist");

  writeText(path.join(gameDir, "src", "app.mjs"), "export const ok = true;\n");
  for (const [rel, content] of Object.entries(extraFiles)) {
    writeText(path.join(repoRoot, ...rel.split("/")), content);
  }

  runGit(repoRoot, ["init"]);
  runGit(repoRoot, ["config", "user.email", "test@example.com"]);
  runGit(repoRoot, ["config", "user.name", "Test User"]);
  runGit(repoRoot, ["add", "."]);
  runGit(repoRoot, ["commit", "-m", "init"]);

  const headCommit = runGit(repoRoot, ["rev-parse", "HEAD"]);

  // Keep dist/ gitignored so writing build-info.json does not dirty git status
  writeText(path.join(repoRoot, ".gitignore"), "方块长沙/dist/\n");
  runGit(repoRoot, ["add", ".gitignore"]);
  runGit(repoRoot, ["commit", "-m", "add gitignore"]);
  const finalHead = runGit(repoRoot, ["rev-parse", "HEAD"]);

  if (!omitBuildInfo) {
    const buildInfo = {
      version: "1.0.0",
      dirty: false,
      target: "public",
      rawSourceVerified: true,
      commit: finalHead,
      ...buildInfoOverrides,
    };
    writeJson(path.join(distDir, "build-info.json"), buildInfo);
  } else {
    fs.mkdirSync(distDir, { recursive: true });
  }

  if (dirtyWorktree) {
    writeText(path.join(gameDir, "src", "untracked.mjs"), "export const x = 1;\n");
  }

  return { repoRoot, gameDir, distDir, headCommit: finalHead || headCommit };
}

function cleanEconomyUiReport() {
  const checkIds = [
    "hardcoded_price_drift",
    "unprotected_pointer_capture",
    "hud_viewport_breakpoint_risk",
    "require_paid_gear_integrity",
  ];
  return {
    schema_version: "1.0",
    tool: "r20-audit-economy-ui",
    status: "pass",
    summary: {
      status: "pass",
      strict: false,
      checks_total: checkIds.length,
      checks_passed: checkIds.length,
      checks_warned: 0,
      checks_failed: 0,
      findings_total: 0,
      findings_high: 0,
      findings_medium: 0,
      findings_low: 0,
    },
    checks: checkIds.map((id) => ({ id, status: "pass", findings: [] })),
  };
}

function economyCleanFixtureFiles() {
  const catalog = `const product = (name, price, kind) => Object.freeze({ name, price, kind });
export const DEFAULT_FISHING_LOADOUT = Object.freeze({ rodSku: 'basic-rod', baitSku: 'plain-bait' });
const paidFishingRods = {
  'rod-rental': product('入门竿单次租用', 10, 'fishing-rod'),
};
const paidPlainBait = {
  'plain-bait-pack': product('普通鱼饵（20 份装）', 10, 'fishing-bait'),
};
export const FISHING_RODS = {
  'basic-rod': product('基础竿', 0, 'fishing-rod'),
  ...paidFishingRods,
};
export const FISHING_BAITS = {
  'plain-bait': product('普通饵', 0, 'fishing-bait'),
  ...paidPlainBait,
};
`;
  const core = `const PRODUCTS = {
  'basic-rod': { price: 0 },
  'plain-bait': { price: 0 },
};
const C = { INSUFFICIENT_STOCK: 'insufficient_stock', OK: 'ok' };
function checkFishingGear(state, rodSku, baitSku, requirePaidGear = false) {
  for (const sku of [rodSku, baitSku]) {
    if (PRODUCTS[sku].price === 0) {
      if (requirePaidGear) return C.INSUFFICIENT_STOCK;
      continue;
    }
    if ((state.inventory[sku] ?? 0) === 0) return C.INSUFFICIENT_STOCK;
  }
  return C.OK;
}
export function beginFishingCast(state, input) {
  const { rodSku = 'basic-rod', baitSku = 'plain-bait', requirePaidGear = false } = input ?? {};
  const code = checkFishingGear(state, rodSku, baitSku, requirePaidGear === true);
  return { ok: code === C.OK, code };
}
`;
  const app = `import { beginFishingCast } from './economy-core.mjs';
async function commitFishingAction(method, request = {}) {
  if (method === 'beginFishingCast') request = { ...request, requirePaidGear: true };
  if (method === 'selectFishingGear') request = { ...request };
  return beginFishingCast(null, request);
}
export function createWorld(options) {
  return { options };
}
createWorld({ onFishingAction: commitFishingAction, fishingRuleVersion: 2 });
`;
  const economyUi = `import { FISHING_RODS } from './economy-catalog.mjs';
export function renderRodLabel(sku) {
  const rod = FISHING_RODS[sku];
  return rod ? rod.name + ' ' + rod.price : '';
}
`;
  const input = `export function bindPointer(canvas, event) {
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch (error) {
    console.warn('capture failed', error);
  }
}
`;
  const styles = `#topbar { width: 300px; }
@media (max-width: 700px) {
  #hud-currency-rate { right: 8px; top: 70px; max-width: calc(100vw - 20px); }
}
`;
  return {
    "方块长沙/src/economy-catalog.mjs": catalog,
    "方块长沙/src/economy-core.mjs": core,
    "方块长沙/src/app.mjs": app,
    "方块长沙/src/economy-ui.mjs": economyUi,
    "方块长沙/src/input.mjs": input,
    "方块长沙/styles.css": styles,
  };
}

function cleanDeadwiresReport() {
  const checkIds = [
    "dead_css_data_attrs",
    "duplicate_audio_contexts",
    "unprotected_tick_loop",
    "unreferenced_src_exports",
  ];
  const checks = {};
  for (const id of checkIds) {
    checks[id] = {
      id,
      status: "pass",
      severity: "none",
      count: 0,
      findings: [],
      summary: { findings: 0 },
    };
  }
  return {
    schema_version: "1.0.0",
    tool: "r20-audit-deadwires",
    strict: false,
    mode: "read-only",
    status: "pass",
    summary: {
      total_checks: checkIds.length,
      passed_checks: checkIds.length,
      warn_checks: 0,
      failed_checks: 0,
      total_findings: 0,
      by_check: Object.fromEntries(
        checkIds.map((id) => [id, { status: "pass", count: 0 }])
      ),
    },
    checks,
  };
}

function deadwiresFindingsReport() {
  const report = cleanDeadwiresReport();
  const rules = {
    dead_css_data_attrs: {
      rule: "dead_css_data_attr",
      file: "styles.css",
      line: 2,
      snippet: "#dead[data-never-written] { color: #f00; }",
      attr: "data-never-written",
    },
    duplicate_audio_contexts: {
      rule: "duplicate_audio_context",
      file: "src/street-toys.mjs",
      line: 5,
      snippet: "context ??= new Audio();",
    },
    unprotected_tick_loop: {
      rule: "unprotected_tick_loop",
      file: "src/app.mjs",
      line: 8,
      snippet: "function tick(rafTimestamp) {",
    },
    unreferenced_src_exports: {
      rule: "unreferenced_src_export",
      file: "src/orphans.mjs",
      line: 1,
      snippet: "export function orphanFeature() {",
      name: "orphanFeature",
    },
  };
  for (const [id, finding] of Object.entries(rules)) {
    report.checks[id].status = "warn";
    report.checks[id].count = 1;
    report.checks[id].findings = [finding];
  }
  report.status = "warn";
  report.summary.passed_checks = 0;
  report.summary.warn_checks = 4;
  report.summary.total_findings = 4;
  for (const id of Object.keys(report.summary.by_check)) {
    report.summary.by_check[id] = { status: "warn", count: 1 };
  }
  return report;
}

function cleanI18nA11yReport() {
  const checkIds = [
    "i18n_en_cjk_leaks",
    "modal_a11y_gaps",
    "hover_only_title_info",
    "internal_jargon_in_ui",
  ];
  const checks = {};
  for (const id of checkIds) {
    checks[id] = {
      id,
      status: "pass",
      ok: true,
      finding_count: 0,
      findings: [],
    };
  }
  return {
    schema_version: "r20.audit.i18n_a11y.v1",
    tool: "r20-audit-i18n-a11y",
    status: "pass",
    summary: {
      status: "pass",
      mode: "advisory",
      strict: false,
      exit_code: 0,
      checks_total: checkIds.length,
      checks_passed: checkIds.length,
      checks_with_findings: 0,
      findings_total: 0,
      findings_by_check: Object.fromEntries(checkIds.map((id) => [id, 0])),
    },
    checks,
  };
}

function createIsolatedOpsDir({
  includeHealth = true,
  includeAssets = true,
  includeTests = true,
  includePatches = true,
  includeEconomyUi = true,
  economyUiReport = cleanEconomyUiReport(),
  economyUiExitCode = undefined,
  includeDeadwires = true,
  deadwiresReport = cleanDeadwiresReport(),
  deadwiresExitCode = undefined,
  includeI18nA11y = true,
  i18nA11yReport = cleanI18nA11yReport(),
  i18nA11yExitCode = undefined,
  healthSummary = {
    point_lights: 0,
    utf8_bom_files: 0,
    dead_modules: 0,
    unregistered_raf: 0,
    bare_set_pointer_capture: 0,
    i18n_en_cjk_leaks: 0,
    total_findings: 0,
  },
  assetsReport = {
    chunks_reconciliation: {
      declared_count: 2,
      matched_count: 2,
      missing_count: 0,
      orphan_count: 0,
    },
    poi_quality: {
      total_records: 5,
      missing_coordinates_count: 0,
      out_of_manifest_bounds_count: 0,
    },
    dist_audit: { status: "ok", total_files: 10, total_mib: 1.5 },
    repo_guard_warnings: { oversize_files_count: 0, oversize_files: [] },
  },
  testsSummary = {
    unit_test_files_total: 10,
    browser_scripts_total: 2,
    registered_browser_suites_total: 2,
    orphan_browser_scripts_count: 0,
    missing_registered_suites_count: 0,
    fragile_vm_files_count: 0,
    fragile_new_function_files_count: 0,
    fragile_fake_dom_files_count: 0,
    fragile_any_files_count: 0,
    utf8_bom_files_count: 0,
    empty_test_files_count: 0,
  },
  patchesReport = {
    exit_code: 0,
    summary: {
      patches_total: 1,
      patches_passed: 1,
      patches_failed: 0,
      conflicts: 0,
      redline_violations: 0,
      point_light_added: 0,
      frozen_file_touches: 0,
      dotenv_files: 0,
      large_file_violations: 0,
      bom_violations: 0,
      whitespace_issues: 0,
      overlapping_patch_pairs: 0,
      pass: true,
    },
  },
} = {}) {
  const opsDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-ops-"));
  const preflightCopy = path.join(opsDir, "r20-preflight.py");
  fs.copyFileSync(PREFLIGHT_SRC, preflightCopy);

  if (includeHealth) {
    writeText(
      path.join(opsDir, "r20-audit-health.py"),
      `import sys\nsys.stdout.write(${JSON.stringify(JSON.stringify({ summary: healthSummary }))} + "\\n")\n`
    );
  }
  if (includeAssets) {
    writeText(
      path.join(opsDir, "r20-audit-assets.py"),
      `import sys\nsys.stdout.write(${JSON.stringify(JSON.stringify(assetsReport))} + "\\n")\n`
    );
  }
  if (includeTests) {
    writeText(
      path.join(opsDir, "r20-audit-tests.py"),
      `import sys\nsys.stdout.write(${JSON.stringify(JSON.stringify({ summary: testsSummary }))} + "\\n")\n`
    );
  }
  if (includePatches) {
    const exitCode = patchesReport.exit_code ?? 0;
    writeText(
      path.join(opsDir, "r20-verify-patches.py"),
      `import sys\nsys.stdout.write(${JSON.stringify(JSON.stringify(patchesReport))} + "\\n")\nsys.exit(${exitCode})\n`
    );
  }
  if (includeEconomyUi) {
    const exitCode =
      economyUiExitCode !== undefined
        ? economyUiExitCode
        : economyUiReport && economyUiReport.status === "fail"
          ? 1
          : 0;
    writeText(
      path.join(opsDir, "r20-audit-economy-ui.py"),
      `import sys\nsys.stdout.write(${JSON.stringify(JSON.stringify(economyUiReport))} + "\\n")\nsys.exit(${exitCode})\n`
    );
  }
  if (includeDeadwires) {
    const exitCode =
      deadwiresExitCode !== undefined
        ? deadwiresExitCode
        : deadwiresReport && deadwiresReport.status === "fail"
          ? 1
          : 0;
    writeText(
      path.join(opsDir, "r20-audit-deadwires.py"),
      `import sys\nsys.stdout.write(${JSON.stringify(JSON.stringify(deadwiresReport))} + "\\n")\nsys.exit(${exitCode})\n`
    );
  }
  if (includeI18nA11y) {
    const exitCode =
      i18nA11yExitCode !== undefined
        ? i18nA11yExitCode
        : i18nA11yReport && i18nA11yReport.status === "fail"
          ? 1
          : 0;
    writeText(
      path.join(opsDir, "r20-audit-i18n-a11y.py"),
      `import sys\nsys.stdout.write(${JSON.stringify(JSON.stringify(i18nA11yReport))} + "\\n")\nsys.exit(${exitCode})\n`
    );
  }

  return { opsDir, preflightPath: preflightCopy };
}

function runPreflight(scriptPath, args) {
  return spawnSync(PYTHON_CMD, ["-B", scriptPath, ...args], {
    encoding: "utf8",
  });
}

test("all checks PASS returns exit code 0 and writes UTF-8 no-BOM JSON report", (t) => {
  const { repoRoot, distDir } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  const patchDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-patches-"));
  const jsonOut = path.join(patchDir, "report.json");
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
    fs.rmSync(patchDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, [
    "--repo",
    repoRoot,
    "--patch-dir",
    patchDir,
    "--dist-dir",
    distDir,
    "--json-out",
    jsonOut,
  ]);

  assert.equal(res.status, 0, `Expected exit 0, stderr: ${res.stderr}`);
  const rawBytes = fs.readFileSync(jsonOut);
  assert.equal(
    rawBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])),
    false,
    "JSON output must not contain UTF-8 BOM"
  );

  const report = JSON.parse(rawBytes.toString("utf8"));
  assert.equal(report.version, "5.0.0");
  assert.equal(report.strict_i18n_a11y, false);
  assert.equal(report.overall_status, "PASS");
  assert.equal(report.exit_code, 0);
  assert.equal(report.checks.audit_health.status, "PASS");
  assert.equal(report.checks.audit_assets.status, "PASS");
  assert.equal(report.checks.audit_tests.status, "PASS");
  assert.equal(report.checks.verify_patches.status, "PASS");
  assert.equal(report.checks.audit_economy_ui.status, "PASS");
  assert.equal(report.checks.audit_deadwires.status, "PASS");
  assert.equal(report.checks.audit_i18n_a11y.status, "PASS");
  assert.equal(report.checks.git_and_build_info.status, "PASS");
  assert.equal(report.checks.git_and_build_info.summary.build_info_valid, true);
  assert.ok(typeof report.total_elapsed_ms === "number" && report.total_elapsed_ms >= 0);
  assert.ok(report.applicability && Array.isArray(report.invalidation_conditions));
});

test("missing sibling tools degrade to tool_missing (WARN) and skipped patch check", (t) => {
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    includeHealth: false,
    includeAssets: false,
    includeTests: false,
    includePatches: false,
    includeEconomyUi: false,
    includeDeadwires: false,
    includeI18nA11y: false,
  });
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 0, `Expected exit 0 for WARN degradation, stderr: ${res.stderr}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "WARN");
  assert.equal(report.checks.audit_health.status, "tool_missing");
  assert.equal(report.checks.audit_assets.status, "tool_missing");
  assert.equal(report.checks.audit_tests.status, "tool_missing");
  assert.equal(report.checks.audit_economy_ui.status, "tool_missing");
  assert.equal(report.checks.audit_deadwires.status, "tool_missing");
  assert.equal(report.checks.audit_i18n_a11y.status, "tool_missing");
  assert.equal(report.checks.verify_patches.status, "skipped");
  assert.equal(report.checks.git_and_build_info.status, "PASS");
  assert.ok(
    report.warnings.some((w) => w.check === "audit_deadwires" && w.code === "TOOL_MISSING")
  );
  assert.ok(
    report.warnings.some((w) => w.check === "audit_i18n_a11y" && w.code === "TOOL_MISSING")
  );
});

test("hard redline failure (PointLight > 0, patch conflict, frozen file) returns exit code 1", (t) => {
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    healthSummary: {
      point_lights: 2,
      utf8_bom_files: 0,
      dead_modules: 0,
      unregistered_raf: 0,
      bare_set_pointer_capture: 0,
      i18n_en_cjk_leaks: 0,
      total_findings: 2,
    },
    patchesReport: {
      exit_code: 1,
      summary: {
        patches_total: 1,
        patches_passed: 0,
        patches_failed: 1,
        conflicts: 1,
        redline_violations: 1,
        point_light_added: 0,
        frozen_file_touches: 1,
        dotenv_files: 0,
        large_file_violations: 0,
        bom_violations: 0,
        whitespace_issues: 0,
        overlapping_patch_pairs: 0,
        pass: false,
      },
    },
  });
  const patchDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-patches-"));
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
    fs.rmSync(patchDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot, "--patch-dir", patchDir]);
  assert.equal(res.status, 1, `Expected exit 1, got ${res.status}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  const codes = new Set(report.hard_failures.map((f) => f.code));
  assert.ok(codes.has("POINT_LIGHT_REDLINE"));
  assert.ok(codes.has("PATCH_CONFLICT"));
  assert.ok(codes.has("PATCH_FROZEN_FILE_TOUCHED"));
});

test("build-info.json 5-field failure and missing build-info.json return exit code 1", (t) => {
  const badRepo = createFixtureGitRepo({
    buildInfoOverrides: {
      dirty: true,
      target: "local",
      rawSourceVerified: false,
      commit: "0000000000000000000000000000000000000000",
    },
  });
  const missingRepo = createFixtureGitRepo({ omitBuildInfo: true });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  t.after(() => {
    fs.rmSync(badRepo.repoRoot, { recursive: true, force: true });
    fs.rmSync(missingRepo.repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const resBad = runPreflight(preflightPath, ["--repo", badRepo.repoRoot]);
  assert.equal(resBad.status, 1);
  const badReport = JSON.parse(resBad.stdout);
  assert.equal(badReport.overall_status, "FAIL");
  assert.equal(badReport.checks.git_and_build_info.summary.build_info_valid, false);
  assert.equal(badReport.checks.git_and_build_info.summary.build_info_fields.dirty.ok, false);
  assert.equal(badReport.checks.git_and_build_info.summary.build_info_fields.target.ok, false);
  assert.equal(
    badReport.checks.git_and_build_info.summary.build_info_fields.rawSourceVerified.ok,
    false
  );
  assert.equal(badReport.checks.git_and_build_info.summary.build_info_fields.commit.ok, false);

  const resMissing = runPreflight(preflightPath, ["--repo", missingRepo.repoRoot]);
  assert.equal(resMissing.status, 1);
  const missingReport = JSON.parse(resMissing.stdout);
  assert.equal(missingReport.overall_status, "FAIL");
  assert.equal(missingReport.checks.git_and_build_info.summary.build_info_valid, false);
});

test("bad paths and non-git repo return exit code 2", (t) => {
  const { repoRoot } = createFixtureGitRepo();
  const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-nongit-"));
  fs.mkdirSync(path.join(nonGitDir, "方块长沙"), { recursive: true });
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(nonGitDir, { recursive: true, force: true });
  });

  const missingRepo = runPreflight(PREFLIGHT_SRC, [
    "--repo",
    path.join(os.tmpdir(), "nonexistent-repo-xyz-999"),
  ]);
  assert.equal(missingRepo.status, 2);

  const nonGit = runPreflight(PREFLIGHT_SRC, ["--repo", nonGitDir]);
  assert.equal(nonGit.status, 2);

  const badPatchDir = runPreflight(PREFLIGHT_SRC, [
    "--repo",
    repoRoot,
    "--patch-dir",
    path.join(os.tmpdir(), "nonexistent-patches-xyz-999"),
  ]);
  assert.equal(badPatchDir.status, 2);

  const badDistDir = runPreflight(PREFLIGHT_SRC, [
    "--repo",
    repoRoot,
    "--dist-dir",
    path.join(os.tmpdir(), "nonexistent-dist-xyz-999"),
  ]);
  assert.equal(badDistDir.status, 2);
});

test("audit_tests soft warnings (orphan scripts, BOM, fragile fixtures) return WARN with exit code 0", (t) => {
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    testsSummary: {
      unit_test_files_total: 12,
      browser_scripts_total: 3,
      registered_browser_suites_total: 2,
      orphan_browser_scripts_count: 1,
      missing_registered_suites_count: 0,
      fragile_vm_files_count: 1,
      fragile_new_function_files_count: 0,
      fragile_fake_dom_files_count: 1,
      fragile_any_files_count: 2,
      utf8_bom_files_count: 1,
      empty_test_files_count: 0,
    },
  });
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 0, `Expected exit 0 for audit_tests WARN, stderr: ${res.stderr}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "WARN");
  assert.equal(report.exit_code, 0);
  assert.equal(report.checks.audit_tests.status, "WARN");
  assert.equal(report.checks.audit_tests.summary.orphan_browser_scripts_count, 1);
  assert.equal(report.checks.audit_tests.summary.utf8_bom_files_count, 1);
  assert.equal(report.checks.audit_tests.summary.fragile_any_files_count, 2);
  assert.ok(
    report.warnings.some((w) => w.check === "audit_tests" && w.code === "TEST_AUDIT_WARNINGS")
  );
});

test("audit_tests hard failures (empty test files, missing registered suites) return FAIL with exit code 1", (t) => {
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    testsSummary: {
      unit_test_files_total: 10,
      browser_scripts_total: 1,
      registered_browser_suites_total: 2,
      orphan_browser_scripts_count: 0,
      missing_registered_suites_count: 1,
      fragile_vm_files_count: 0,
      fragile_new_function_files_count: 0,
      fragile_fake_dom_files_count: 0,
      fragile_any_files_count: 0,
      utf8_bom_files_count: 0,
      empty_test_files_count: 2,
    },
  });
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 1, `Expected exit 1 for audit_tests FAIL, got ${res.status}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  assert.equal(report.exit_code, 1);
  assert.equal(report.checks.audit_tests.status, "FAIL");
  const codes = new Set(report.hard_failures.map((f) => f.code));
  assert.ok(codes.has("EMPTY_TEST_FILES"));
  assert.ok(codes.has("MISSING_REGISTERED_BROWSER_SUITES"));
});

test("audit_tests missing script degrades to tool_missing (WARN) independently", (t) => {
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    includeTests: false,
  });
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 0, `Expected exit 0 for audit_tests tool_missing, stderr: ${res.stderr}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "WARN");
  assert.equal(report.checks.audit_health.status, "PASS");
  assert.equal(report.checks.audit_assets.status, "PASS");
  assert.equal(report.checks.audit_tests.status, "tool_missing");
  assert.ok(
    report.warnings.some((w) => w.check === "audit_tests" && w.code === "TOOL_MISSING")
  );
});

function economySoftFindingFiles() {
  const files = economyCleanFixtureFiles();
  files["方块长沙/src/input.mjs"] = `export function bindPointer(canvas, event) {
  canvas.setPointerCapture(event.pointerId);
}
`;
  files["方块长沙/styles.css"] += `@media (max-height: 720px) {
  #route-card { left: auto; right: 12px; bottom: 87px; width: 250px; }
}
`;
  return files;
}

function economyRedlineFixtureFiles() {
  const files = economyCleanFixtureFiles();
  const appKey = "方块长沙/src/app.mjs";
  files[appKey] = files[appKey].replace(
    "request = { ...request, requirePaidGear: true }",
    "request = { ...request }"
  );
  assert.notEqual(
    files[appKey].includes("requirePaidGear: true"),
    true,
    "redline fixture must drop the requirePaidGear:true gate"
  );
  files["方块长沙/src/economy-ui.mjs"] += "export const brokenUiLabel = '招牌套餐 ¥12';\n";
  return files;
}

function useRealEconomyUi(opsDir) {
  fs.copyFileSync(REAL_ECONOMY_UI_SRC, path.join(opsDir, "r20-audit-economy-ui.py"));
}

test("5-in-1 real linkage: r20-audit-economy-ui.py passes on a clean repo alongside 4 siblings", (t) => {
  const { repoRoot, distDir } = createFixtureGitRepo({ extraFiles: economyCleanFixtureFiles() });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  useRealEconomyUi(opsDir);
  const patchDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-patches-"));
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
    fs.rmSync(patchDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, [
    "--repo",
    repoRoot,
    "--patch-dir",
    patchDir,
    "--dist-dir",
    distDir,
  ]);
  assert.equal(res.status, 0, `Expected exit 0, stderr: ${res.stderr}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "PASS");
  assert.equal(report.checks.audit_health.status, "PASS");
  assert.equal(report.checks.audit_assets.status, "PASS");
  assert.equal(report.checks.audit_tests.status, "PASS");
  assert.equal(report.checks.verify_patches.status, "PASS");
  assert.equal(report.checks.git_and_build_info.status, "PASS");
  assert.equal(report.checks.audit_economy_ui.status, "PASS");
  assert.equal(report.checks.audit_economy_ui.summary.tool_status, "pass");
  assert.equal(report.checks.audit_economy_ui.summary.findings_total, 0);
  assert.equal(report.checks.audit_economy_ui.summary.checks_total, 4);
  assert.equal(report.checks.audit_economy_ui.summary.checks_passed, 4);
  assert.equal(
    report.checks.audit_economy_ui.summary.checks.hardcoded_price_drift.status,
    "pass"
  );
  assert.equal(
    report.checks.audit_economy_ui.summary.checks.require_paid_gear_integrity.status,
    "pass"
  );
});

test("audit_economy_ui soft findings are WARN by default and escalate to FAIL with --strict-economy-ui", (t) => {
  const { repoRoot } = createFixtureGitRepo({ extraFiles: economySoftFindingFiles() });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  useRealEconomyUi(opsDir);
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const resDefault = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(resDefault.status, 0, `Expected exit 0 for WARN, stderr: ${resDefault.stderr}`);
  const defaultReport = JSON.parse(resDefault.stdout);
  assert.equal(defaultReport.overall_status, "WARN");
  assert.equal(defaultReport.exit_code, 0);
  assert.equal(defaultReport.strict_economy_ui, false);
  assert.equal(defaultReport.checks.audit_economy_ui.status, "WARN");
  assert.equal(defaultReport.checks.audit_economy_ui.summary.tool_status, "fail");
  const softSummary = defaultReport.checks.audit_economy_ui.summary.checks;
  assert.equal(softSummary.hardcoded_price_drift.status, "pass");
  assert.equal(softSummary.require_paid_gear_integrity.status, "pass");
  assert.equal(softSummary.unprotected_pointer_capture.status, "fail");
  assert.equal(softSummary.hud_viewport_breakpoint_risk.status, "fail");
  assert.ok(softSummary.unprotected_pointer_capture.findings_count >= 1);
  assert.ok(softSummary.hud_viewport_breakpoint_risk.findings_count >= 1);
  const warnCodes = new Set(defaultReport.warnings.map((w) => w.code));
  assert.ok(warnCodes.has("UNPROTECTED_POINTER_CAPTURE"));
  assert.ok(warnCodes.has("HUD_VIEWPORT_BREAKPOINT_RISK"));
  assert.equal(defaultReport.hard_failures.length, 0);

  const resStrict = runPreflight(preflightPath, ["--repo", repoRoot, "--strict-economy-ui"]);
  assert.equal(resStrict.status, 1, `Expected exit 1 under --strict-economy-ui, got ${resStrict.status}`);
  const strictReport = JSON.parse(resStrict.stdout);
  assert.equal(strictReport.overall_status, "FAIL");
  assert.equal(strictReport.exit_code, 1);
  assert.equal(strictReport.strict_economy_ui, true);
  assert.equal(strictReport.checks.audit_economy_ui.status, "FAIL");
  const hardCodes = new Set(strictReport.hard_failures.map((f) => f.code));
  assert.ok(hardCodes.has("UNPROTECTED_POINTER_CAPTURE"));
  assert.ok(hardCodes.has("HUD_VIEWPORT_BREAKPOINT_RISK"));
});

test("audit_economy_ui redline findings (hardcoded_price_drift, require_paid_gear_integrity) return FAIL with exit 1", (t) => {
  const { repoRoot } = createFixtureGitRepo({ extraFiles: economyRedlineFixtureFiles() });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  useRealEconomyUi(opsDir);
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 1, `Expected exit 1 for economy redline, got ${res.status}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  assert.equal(report.checks.audit_economy_ui.status, "FAIL");
  const hardCodes = new Set(report.hard_failures.map((f) => f.code));
  assert.ok(hardCodes.has("HARDCODED_PRICE_DRIFT"));
  assert.ok(hardCodes.has("REQUIRE_PAID_GEAR_INTEGRITY"));
  assert.equal(
    report.checks.audit_economy_ui.summary.checks.hardcoded_price_drift.status,
    "fail"
  );
  assert.equal(
    report.checks.audit_economy_ui.summary.checks.require_paid_gear_integrity.status,
    "fail"
  );
});

test("sub-tool timeout is bounded by --tool-timeout-s and yields TOOL_TIMEOUT with exit 1", (t) => {
  const { repoRoot } = createFixtureGitRepo({ extraFiles: economyCleanFixtureFiles() });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  const sleepScript = "import sys, time\ntime.sleep(30)\nsys.stdout.write('{}\\n')\n";
  writeText(path.join(opsDir, "r20-audit-health.py"), sleepScript);
  writeText(path.join(opsDir, "r20-audit-economy-ui.py"), sleepScript);
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const startedAt = Date.now();
  const res = runPreflight(preflightPath, [
    "--repo",
    repoRoot,
    "--tool-timeout-s",
    "2",
  ]);
  const wallMs = Date.now() - startedAt;
  assert.equal(res.status, 1, `Expected exit 1 on TOOL_TIMEOUT, got ${res.status}: ${res.stderr}`);
  assert.ok(wallMs < 15_000, `preflight must not hang on a stuck sub-tool (${wallMs}ms)`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  assert.equal(report.exit_code, 1);
  assert.equal(report.tool_timeout_s, 2);
  const timeoutFailures = report.hard_failures.filter((f) => f.code === "TOOL_TIMEOUT");
  assert.equal(timeoutFailures.length, 2);
  const timedOutChecks = new Set(timeoutFailures.map((f) => f.check));
  assert.ok(timedOutChecks.has("audit_health"));
  assert.ok(timedOutChecks.has("audit_economy_ui"));
  assert.equal(report.checks.audit_health.status, "FAIL");
  assert.equal(report.checks.audit_economy_ui.status, "FAIL");
  assert.equal(report.checks.audit_assets.status, "PASS");
  assert.equal(report.checks.audit_tests.status, "PASS");
  assert.equal(report.checks.git_and_build_info.status, "PASS");

  const badTimeout = runPreflight(preflightPath, [
    "--repo",
    repoRoot,
    "--tool-timeout-s",
    "0",
  ]);
  assert.equal(badTimeout.status, 2, "non-positive --tool-timeout-s must be an input error (exit 2)");
});

test("strict schema: summary.pass string \"false\" in verify_patches is rejected (FAIL, exit 1)", (t) => {
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    patchesReport: {
      exit_code: 0,
      summary: {
        patches_total: 1,
        patches_passed: 1,
        patches_failed: 0,
        conflicts: 0,
        redline_violations: 0,
        point_light_added: 0,
        frozen_file_touches: 0,
        dotenv_files: 0,
        large_file_violations: 0,
        bom_violations: 0,
        whitespace_issues: 0,
        overlapping_patch_pairs: 0,
        pass: "false",
      },
    },
  });
  const patchDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-patches-"));
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
    fs.rmSync(patchDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot, "--patch-dir", patchDir]);
  assert.equal(res.status, 1, `Expected exit 1 for non-boolean pass, got ${res.status}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  assert.equal(report.exit_code, 1);
  assert.equal(report.checks.verify_patches.status, "FAIL");
  const schemaFailure = report.hard_failures.find(
    (f) => f.check === "verify_patches" && f.code === "TOOL_SCHEMA_ERROR"
  );
  assert.ok(schemaFailure, "expected TOOL_SCHEMA_ERROR for string summary.pass");
  assert.ok(report.checks.verify_patches.summary.schema_errors.some((e) => e.includes("summary.pass")));
});

test("strict schema: audit_assets missing critical schema fields fails with TOOL_SCHEMA_ERROR", (t) => {
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    assetsReport: {
      chunks_reconciliation: {
        declared_count: 2,
        matched_count: 2,
        orphan_count: 0,
      },
      poi_quality: {
        total_records: 5,
        missing_coordinates_count: 0,
        out_of_manifest_bounds_count: 0,
      },
      repo_guard_warnings: { oversize_files_count: 0, oversize_files: [] },
    },
  });
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 1, `Expected exit 1 for missing schema fields, got ${res.status}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  assert.equal(report.exit_code, 1);
  assert.equal(report.checks.audit_assets.status, "FAIL");
  const schemaFailure = report.hard_failures.find(
    (f) => f.check === "audit_assets" && f.code === "TOOL_SCHEMA_ERROR"
  );
  assert.ok(schemaFailure, "expected TOOL_SCHEMA_ERROR for missing assets schema fields");
  const schemaErrors = report.checks.audit_assets.summary.schema_errors;
  assert.ok(schemaErrors.some((e) => e.includes("chunks_reconciliation.missing_count")));
  assert.ok(schemaErrors.some((e) => e.includes("dist_audit")));
});

function deadwiresCleanFixtureFiles() {
  return {
    "方块长沙/styles.css": `#panel[data-ready="true"] { color: #0f0; }
#panel[data-mode="compact"] { color: #0f0; }
#panel[data-testid="ignored"] { color: #f00; }
`,
    "方块长沙/index.html":
      '<!doctype html><html><body><div id="panel" data-mode="compact"></div></body></html>\n',
    "方块长沙/src/city-audio.mjs": `function createCityAudio() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return Context ? new Context() : null;
}
function htmlPlayer() {
  return new Audio();
}
`,
    "方块长沙/src/feature.mjs": `export const USED_FLAG = 2;
export function usedByApp() {
  return USED_FLAG;
}
export function markReady(el, on) {
  el.dataset.ready = on ? 'true' : 'false';
  return usedByApp();
}
`,
    "方块长沙/src/app.mjs": `import { usedByApp, markReady, USED_FLAG } from './feature.mjs';

function scheduleTick() {
  requestAnimationFrame(tick);
}

function tick(rafTimestamp) {
  try {
    markReady(document.getElementById('panel'), true);
    if (USED_FLAG > 0) usedByApp();
    scheduleTick();
  } catch (error) {
    console.error(error);
    scheduleTick();
  } finally {
    void rafTimestamp;
  }
}

scheduleTick();
`,
  };
}

function deadwiresFaultyFixtureFiles() {
  return {
    "方块长沙/styles.css": `/* [data-commented-out] must not be extracted */
#dead[data-never-written="1"] { color: #f00; }
#alive[data-wired-ok="1"] { color: #0f0; }
#alias[data-camel-wired="true"] { color: #0f0; }
#ignored[data-testid="row"] { color: #999; }
`,
    "方块长沙/index.html":
      '<!doctype html><html><body><div id="alive"></div><div id="alias"></div></body></html>\n',
    "方块长沙/src/alive.mjs": `export function markAlive(el) {
  el.dataset.wiredOk = '1';
  el.dataset.camelWired = 'true';
  return true;
}
`,
    "方块长沙/src/city-audio.mjs": `function createCityAudio() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return Context ? new Context() : null;
}
`,
    "方块长沙/src/street-toys.mjs": `function createStreetHorn() {
  let context;
  return {
    play() {
      const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Audio) return;
      context ??= new Audio();
    },
  };
}
`,
    "方块长沙/src/music.mjs": `function makeHtmlPlayer() {
  return new Audio();
}
`,
    "方块长沙/src/orphans.mjs": `export function orphanFeature() {
  return 1;
}
export const ORPHAN_FLAG = 2, ORPHAN_SECOND = 3;
export const KEPT_FLAG = 4;
export function usedFeature() {
  return KEPT_FLAG;
}
`,
    "方块长沙/src/app.mjs": `import { markAlive } from './alive.mjs';
import { usedFeature, KEPT_FLAG } from './orphans.mjs';

function scheduleTick() {
  requestAnimationFrame(tick);
}

function tick(rafTimestamp) {
  try {
    markAlive(document.getElementById('alive'));
    usedFeature();
    if (KEPT_FLAG > 0) scheduleTick();
    void rafTimestamp;
  } finally {
    window.__lastFrame = rafTimestamp;
  }
}

scheduleTick();
`,
  };
}

function useRealDeadwires(opsDir) {
  fs.copyFileSync(REAL_DEADWIRES_SRC, path.join(opsDir, "r20-audit-deadwires.py"));
}

test("6-in-1 real linkage: r20-audit-deadwires.py passes on a clean repo alongside 5 siblings", (t) => {
  const { repoRoot, distDir } = createFixtureGitRepo({
    extraFiles: deadwiresCleanFixtureFiles(),
  });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  useRealDeadwires(opsDir);
  const patchDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-patches-"));
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
    fs.rmSync(patchDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, [
    "--repo",
    repoRoot,
    "--patch-dir",
    patchDir,
    "--dist-dir",
    distDir,
  ]);
  assert.equal(res.status, 0, `Expected exit 0, stderr: ${res.stderr}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.version, "5.0.0");
  assert.equal(report.overall_status, "PASS");
  assert.equal(report.strict_deadwires, false);
  assert.equal(report.checks.audit_health.status, "PASS");
  assert.equal(report.checks.audit_assets.status, "PASS");
  assert.equal(report.checks.audit_tests.status, "PASS");
  assert.equal(report.checks.verify_patches.status, "PASS");
  assert.equal(report.checks.audit_economy_ui.status, "PASS");
  assert.equal(report.checks.git_and_build_info.status, "PASS");
  assert.equal(report.checks.audit_deadwires.status, "PASS");
  assert.equal(report.checks.audit_deadwires.summary.tool_status, "pass");
  assert.equal(report.checks.audit_deadwires.summary.checks_total, 4);
  assert.equal(report.checks.audit_deadwires.summary.checks_passed, 4);
  assert.equal(report.checks.audit_deadwires.summary.findings_total, 0);
  for (const id of [
    "dead_css_data_attrs",
    "duplicate_audio_contexts",
    "unprotected_tick_loop",
    "unreferenced_src_exports",
  ]) {
    assert.equal(report.checks.audit_deadwires.summary.checks[id].status, "pass");
    assert.equal(report.checks.audit_deadwires.summary.checks[id].findings_count, 0);
  }
});

test("audit_deadwires findings are WARN by default and escalate to FAIL with --strict-deadwires", (t) => {
  const { repoRoot } = createFixtureGitRepo({
    extraFiles: deadwiresFaultyFixtureFiles(),
  });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  useRealDeadwires(opsDir);
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const resDefault = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(resDefault.status, 0, `Expected exit 0 for WARN, stderr: ${resDefault.stderr}`);
  const defaultReport = JSON.parse(resDefault.stdout);
  assert.equal(defaultReport.overall_status, "WARN");
  assert.equal(defaultReport.exit_code, 0);
  assert.equal(defaultReport.strict_deadwires, false);
  assert.equal(defaultReport.checks.audit_deadwires.status, "WARN");
  assert.equal(defaultReport.checks.audit_deadwires.summary.tool_status, "warn");
  const checksSummary = defaultReport.checks.audit_deadwires.summary.checks;
  assert.equal(checksSummary.dead_css_data_attrs.status, "warn");
  assert.equal(checksSummary.duplicate_audio_contexts.status, "warn");
  assert.equal(checksSummary.unprotected_tick_loop.status, "warn");
  assert.equal(checksSummary.unreferenced_src_exports.status, "warn");
  assert.ok(checksSummary.dead_css_data_attrs.findings_count >= 1);
  assert.ok(checksSummary.duplicate_audio_contexts.findings_count >= 1);
  assert.ok(checksSummary.unprotected_tick_loop.findings_count >= 1);
  assert.ok(checksSummary.unreferenced_src_exports.findings_count >= 1);
  const warnCodes = new Set(defaultReport.warnings.map((w) => w.code));
  assert.ok(warnCodes.has("DEAD_CSS_DATA_ATTRS"));
  assert.ok(warnCodes.has("DUPLICATE_AUDIO_CONTEXTS"));
  assert.ok(warnCodes.has("UNPROTECTED_TICK_LOOP"));
  assert.ok(warnCodes.has("UNREFERENCED_SRC_EXPORTS"));
  assert.equal(defaultReport.hard_failures.length, 0);

  const resStrict = runPreflight(preflightPath, ["--repo", repoRoot, "--strict-deadwires"]);
  assert.equal(
    resStrict.status,
    1,
    `Expected exit 1 under --strict-deadwires, got ${resStrict.status}: ${resStrict.stderr}`
  );
  const strictReport = JSON.parse(resStrict.stdout);
  assert.equal(strictReport.overall_status, "FAIL");
  assert.equal(strictReport.exit_code, 1);
  assert.equal(strictReport.strict_deadwires, true);
  assert.equal(strictReport.checks.audit_deadwires.status, "FAIL");
  const hardCodes = new Set(strictReport.hard_failures.map((f) => f.code));
  assert.ok(hardCodes.has("DEAD_CSS_DATA_ATTRS"));
  assert.ok(hardCodes.has("DUPLICATE_AUDIO_CONTEXTS"));
  assert.ok(hardCodes.has("UNPROTECTED_TICK_LOOP"));
  assert.equal(
    hardCodes.has("UNREFERENCED_SRC_EXPORTS"),
    false,
    "unreferenced_src_exports stays advisory WARN even under --strict-deadwires"
  );
  assert.ok(
    strictReport.warnings.some(
      (w) => w.check === "audit_deadwires" && w.code === "UNREFERENCED_SRC_EXPORTS"
    )
  );
});

test("strict schema: audit_deadwires missing critical schema fields fails with TOOL_SCHEMA_ERROR", (t) => {
  const partialReport = cleanDeadwiresReport();
  delete partialReport.checks.unprotected_tick_loop;
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    deadwiresReport: partialReport,
  });
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 1, `Expected exit 1 for missing schema fields, got ${res.status}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  assert.equal(report.exit_code, 1);
  assert.equal(report.checks.audit_deadwires.status, "FAIL");
  const schemaFailure = report.hard_failures.find(
    (f) => f.check === "audit_deadwires" && f.code === "TOOL_SCHEMA_ERROR"
  );
  assert.ok(schemaFailure, "expected TOOL_SCHEMA_ERROR for missing deadwires schema fields");
  const schemaErrors = report.checks.audit_deadwires.summary.schema_errors;
  assert.ok(schemaErrors.some((e) => e.includes("checks.unprotected_tick_loop")));
});

function i18nA11yCleanFixtureFiles() {
  return {
    "方块长沙/index.html": `<!doctype html>
<html lang="zh-CN"><body>
  <section id="settings-panel" class="dialog settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
    <h2 id="settings-title">设置</h2>
    <button id="wallet" title="钱包" aria-label="钱包">钱包</button>
    <button id="buy" title="价格 10 元，点击购买">价格 10 元，点击购买</button>
  </section>
  <dialog id="native-dialog" aria-label="原生对话框"><p>原生</p></dialog>
  <div id="modal-backdrop" aria-hidden="true"></div>
  <p id="copy">前方街区正在加载，请稍候。</p>
</body></html>
`,
    "方块长沙/src/i18n-en.mjs": `export const EN = Object.freeze({
  "保存": "Save",
  "取消": "Cancel",
  "价格": "Price {{X}}",
});
`,
  };
}

function i18nLeakFixtureFiles() {
  const files = i18nA11yCleanFixtureFiles();
  files["方块长沙/src/i18n-en.mjs"] = `export const EN = Object.freeze({
  "保存": "保存 Save",
  "取消": "Cancel",
  "价格": "价格 {{X}} 元",
});
`;
  return files;
}

function i18nA11ySoftFindingsFixtureFiles() {
  const files = i18nA11yCleanFixtureFiles();
  files["方块长沙/index.html"] = `<!doctype html>
<html lang="zh-CN"><body>
  <section id="settings-panel" class="dialog settings-panel" hidden><h2>设置</h2></section>
  <button id="price-hint" title="价格 25 元，按住 E 键购买并确认支付">购买</button>
  <p id="jargon-text">填写地址（wss://域名/city）后连接。</p>
  <p id="copy">前方街区正在加载，请稍候。</p>
</body></html>
`;
  return files;
}

function useRealI18nA11y(opsDir) {
  fs.copyFileSync(REAL_I18N_A11Y_SRC, path.join(opsDir, "r20-audit-i18n-a11y.py"));
}

test("7-in-1 real linkage: r20-audit-i18n-a11y.py passes on a clean repo alongside 6 siblings", (t) => {
  const { repoRoot, distDir } = createFixtureGitRepo({
    extraFiles: i18nA11yCleanFixtureFiles(),
  });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  useRealI18nA11y(opsDir);
  const patchDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-preflight-patches-"));
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
    fs.rmSync(patchDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, [
    "--repo",
    repoRoot,
    "--patch-dir",
    patchDir,
    "--dist-dir",
    distDir,
  ]);
  assert.equal(res.status, 0, `Expected exit 0, stderr: ${res.stderr}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.version, "5.0.0");
  assert.equal(report.overall_status, "PASS");
  assert.equal(report.strict_i18n_a11y, false);
  assert.equal(report.checks.audit_i18n_a11y.status, "PASS");
  assert.equal(report.checks.audit_i18n_a11y.summary.tool_status, "pass");
  assert.equal(report.checks.audit_i18n_a11y.summary.checks_total, 4);
  assert.equal(report.checks.audit_i18n_a11y.summary.checks_passed, 4);
  assert.equal(report.checks.audit_i18n_a11y.summary.findings_total, 0);
  for (const id of [
    "i18n_en_cjk_leaks",
    "modal_a11y_gaps",
    "hover_only_title_info",
    "internal_jargon_in_ui",
  ]) {
    assert.equal(report.checks.audit_i18n_a11y.summary.checks[id].status, "pass");
    assert.equal(report.checks.audit_i18n_a11y.summary.checks[id].findings_count, 0);
  }
  assert.equal(report.checks.audit_health.status, "PASS");
  assert.equal(report.checks.audit_assets.status, "PASS");
  assert.equal(report.checks.audit_tests.status, "PASS");
  assert.equal(report.checks.verify_patches.status, "PASS");
  assert.equal(report.checks.audit_economy_ui.status, "PASS");
  assert.equal(report.checks.audit_deadwires.status, "PASS");
  assert.equal(report.checks.git_and_build_info.status, "PASS");
});

test("i18n_en_cjk_leaks findings are a hard redline (FAIL, exit 1) regardless of strict flag", (t) => {
  const { repoRoot } = createFixtureGitRepo({ extraFiles: i18nLeakFixtureFiles() });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  useRealI18nA11y(opsDir);
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 1, `Expected exit 1 for i18n leak, got ${res.status}: ${res.stderr}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  assert.equal(report.exit_code, 1);
  assert.equal(report.strict_i18n_a11y, false);
  assert.equal(report.checks.audit_i18n_a11y.status, "FAIL");
  assert.equal(report.checks.audit_i18n_a11y.summary.checks.i18n_en_cjk_leaks.status, "warn");
  assert.ok(
    report.checks.audit_i18n_a11y.summary.checks.i18n_en_cjk_leaks.findings_count >= 1
  );
  const leakFailure = report.hard_failures.find(
    (f) => f.check === "audit_i18n_a11y" && f.code === "I18N_EN_CJK_LEAKS"
  );
  assert.ok(leakFailure, "expected I18N_EN_CJK_LEAKS hard failure");
});

test("audit_i18n_a11y soft findings are WARN by default and escalate to FAIL with --strict-i18n-a11y", (t) => {
  const { repoRoot } = createFixtureGitRepo({
    extraFiles: i18nA11ySoftFindingsFixtureFiles(),
  });
  const { opsDir, preflightPath } = createIsolatedOpsDir();
  useRealI18nA11y(opsDir);
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const resDefault = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(resDefault.status, 0, `Expected exit 0 for WARN, stderr: ${resDefault.stderr}`);
  const defaultReport = JSON.parse(resDefault.stdout);
  assert.equal(defaultReport.overall_status, "WARN");
  assert.equal(defaultReport.exit_code, 0);
  assert.equal(defaultReport.strict_i18n_a11y, false);
  assert.equal(defaultReport.checks.audit_i18n_a11y.status, "WARN");
  assert.equal(defaultReport.checks.audit_i18n_a11y.summary.tool_status, "warn");
  const checksSummary = defaultReport.checks.audit_i18n_a11y.summary.checks;
  assert.equal(checksSummary.i18n_en_cjk_leaks.status, "pass");
  assert.equal(checksSummary.i18n_en_cjk_leaks.findings_count, 0);
  assert.equal(checksSummary.modal_a11y_gaps.status, "warn");
  assert.equal(checksSummary.hover_only_title_info.status, "warn");
  assert.equal(checksSummary.internal_jargon_in_ui.status, "warn");
  assert.ok(checksSummary.modal_a11y_gaps.findings_count >= 1);
  assert.ok(checksSummary.hover_only_title_info.findings_count >= 1);
  assert.ok(checksSummary.internal_jargon_in_ui.findings_count >= 1);
  const warnCodes = new Set(defaultReport.warnings.map((w) => w.code));
  assert.ok(warnCodes.has("MODAL_A11Y_GAPS"));
  assert.ok(warnCodes.has("HOVER_ONLY_TITLE_INFO"));
  assert.ok(warnCodes.has("INTERNAL_JARGON_IN_UI"));
  assert.equal(warnCodes.has("I18N_EN_CJK_LEAKS"), false);
  assert.equal(defaultReport.hard_failures.length, 0);

  const resStrict = runPreflight(preflightPath, ["--repo", repoRoot, "--strict-i18n-a11y"]);
  assert.equal(
    resStrict.status,
    1,
    `Expected exit 1 under --strict-i18n-a11y, got ${resStrict.status}: ${resStrict.stderr}`
  );
  const strictReport = JSON.parse(resStrict.stdout);
  assert.equal(strictReport.overall_status, "FAIL");
  assert.equal(strictReport.exit_code, 1);
  assert.equal(strictReport.strict_i18n_a11y, true);
  assert.equal(strictReport.checks.audit_i18n_a11y.status, "FAIL");
  assert.equal(strictReport.checks.audit_i18n_a11y.summary.strict_i18n_a11y, true);
  const hardCodes = new Set(strictReport.hard_failures.map((f) => f.code));
  assert.ok(hardCodes.has("MODAL_A11Y_GAPS"));
  assert.ok(hardCodes.has("HOVER_ONLY_TITLE_INFO"));
  assert.ok(hardCodes.has("INTERNAL_JARGON_IN_UI"));
  const strictWarnCodes = new Set(strictReport.warnings.map((w) => w.code));
  assert.equal(strictWarnCodes.has("MODAL_A11Y_GAPS"), false);
  assert.equal(strictWarnCodes.has("HOVER_ONLY_TITLE_INFO"), false);
  assert.equal(strictWarnCodes.has("INTERNAL_JARGON_IN_UI"), false);
});

test("strict schema: audit_i18n_a11y missing critical schema fields fails with TOOL_SCHEMA_ERROR", (t) => {
  const partialReport = cleanI18nA11yReport();
  delete partialReport.checks.i18n_en_cjk_leaks;
  delete partialReport.summary.findings_by_check;
  const { repoRoot } = createFixtureGitRepo();
  const { opsDir, preflightPath } = createIsolatedOpsDir({
    i18nA11yReport: partialReport,
  });
  t.after(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(opsDir, { recursive: true, force: true });
  });

  const res = runPreflight(preflightPath, ["--repo", repoRoot]);
  assert.equal(res.status, 1, `Expected exit 1 for missing schema fields, got ${res.status}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.overall_status, "FAIL");
  assert.equal(report.exit_code, 1);
  assert.equal(report.checks.audit_i18n_a11y.status, "FAIL");
  const schemaFailure = report.hard_failures.find(
    (f) => f.check === "audit_i18n_a11y" && f.code === "TOOL_SCHEMA_ERROR"
  );
  assert.ok(schemaFailure, "expected TOOL_SCHEMA_ERROR for missing i18n-a11y schema fields");
  const schemaErrors = report.checks.audit_i18n_a11y.summary.schema_errors;
  assert.ok(schemaErrors.some((e) => e.includes("checks.i18n_en_cjk_leaks")));
  assert.ok(schemaErrors.some((e) => e.includes("summary.findings_by_check")));
});
