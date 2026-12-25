import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUDIT_SCRIPT = path.resolve(__dirname, "../scripts/ops/r20-audit-assets.py");

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function createFixtureRepo({ withDist = true, withOversize = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "r20-audit-fixture-"));
  const gameDir = path.join(root, "方块长沙");
  const dataDir = path.join(gameDir, "data");

  writeJson(path.join(dataDir, "world-manifest.json"), {
    schemaVersion: 1,
    bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    chunks: {
      "0_0": "data/chunks/0_0.json",
      "1_0": "data/chunks/1_0.json",
      "9_9": "data/chunks/9_9.json", // missing on disk
    },
  });

  writeText(path.join(dataDir, "chunks", "0_0.json"), '{"id":"0_0"}');
  writeText(path.join(dataDir, "chunks", "1_0.json"), '{"id":"1_0"}');
  writeText(path.join(dataDir, "chunks", "orphan_1.json"), '{"id":"orphan"}');

  writeJson(path.join(dataDir, "pois.json"), {
    schemaVersion: 1,
    records: [
      {
        id: "poi-ok",
        name: "InBoundsNonZeroY",
        position: { lon: 113.0, lat: 28.2 },
        world: { x: 10, y: 5.5, z: -20 },
      },
      {
        id: "poi-y-zero",
        name: "InBoundsZeroY",
        position: { lon: 113.01, lat: 28.21 },
        world: { x: -100, y: 0, z: 100 }, // exact boundary, in bounds, y === 0
      },
      {
        id: "poi-oob",
        name: "OutOfBounds",
        position: { lon: 112.5, lat: 28.0 },
        world: { x: 100.5, y: 0, z: 0 }, // out of bounds, y === 0
      },
      {
        id: "poi-missing-coords",
        name: "MissingCoords",
        position: null,
        world: null,
      },
      {
        id: "poi-missing-pos",
        name: "MissingPositionOnly",
        position: null,
        world: { x: 0, y: 12, z: 0 },
      },
    ],
  });

  if (withOversize) {
    const bigPath = path.join(dataDir, "raw", "oversize.bin");
    fs.mkdirSync(path.dirname(bigPath), { recursive: true });
    const fd = fs.openSync(bigPath, "w");
    try {
      fs.ftruncateSync(fd, 50 * 1024 * 1024 + 128);
    } finally {
      fs.closeSync(fd);
    }
  }

  if (withDist) {
    const distDir = path.join(gameDir, "dist");
    writeText(path.join(distDir, "assets", "audio", "bgm.mp3"), "A".repeat(120));
    writeText(path.join(distDir, "data", "pois.json"), "B".repeat(80));
    writeText(path.join(distDir, "data", "chunks", "0_0.json"), "C".repeat(60));
    writeText(path.join(distDir, "src", "main.js"), "D".repeat(200));
    writeText(path.join(distDir, "index.html"), "E".repeat(40));
  }

  return root;
}

function runAuditor(args) {
  return spawnSync("python", ["-B", AUDIT_SCRIPT, ...args], {
    encoding: "utf8",
  });
}

test("r20-audit-assets reconciles chunks, POI quality, dist domains, oversize warning, and UTF-8 no-BOM output", (t) => {
  const repoRoot = createFixtureRepo({ withDist: true, withOversize: true });
  const jsonOut = path.join(repoRoot, "out", "audit-report.json");
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));

  const res = runAuditor(["--repo", repoRoot, "--json-out", jsonOut]);
  assert.equal(res.status, 0, `unexpected exit ${res.status}: ${res.stderr}`);
  assert.ok(fs.existsSync(jsonOut), "expected --json-out file to exist");

  const rawBuf = fs.readFileSync(jsonOut);
  assert.equal(
    rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf,
    false,
    "JSON output must not contain UTF-8 BOM"
  );

  const report = JSON.parse(rawBuf.toString("utf8"));
  assert.equal(report.schema_version, 1);
  assert.ok(report.applicability && report.applicability.mode === "read-only");
  assert.ok(Array.isArray(report.invalidation_conditions) && report.invalidation_conditions.length > 0);
  assert.equal(typeof report.duration_ms, "number");

  // Chunks reconciliation
  const chunks = report.chunks_reconciliation;
  assert.equal(chunks.declared_count, 3);
  assert.equal(chunks.disk_count, 3);
  assert.equal(chunks.matched_count, 2);
  assert.equal(chunks.missing_count, 1);
  assert.equal(chunks.orphan_count, 1);
  assert.deepEqual(chunks.missing_chunks, [{ key: "9_9", path: "data/chunks/9_9.json" }]);
  assert.deepEqual(chunks.orphan_chunks, ["data/chunks/orphan_1.json"]);

  // POI quality
  const poi = report.poi_quality;
  assert.equal(poi.total_records, 5);
  assert.equal(poi.missing_coordinates_count, 2);
  assert.equal(poi.missing_position_count, 2);
  assert.equal(poi.missing_world_count, 1);
  assert.equal(poi.world_y_zero_count, 2);
  assert.equal(poi.in_manifest_bounds_count, 3);
  assert.equal(poi.out_of_manifest_bounds_count, 1);
  assert.equal(poi.out_of_bounds_samples[0].id, "poi-oob");

  // Dist domain accounting
  const dist = report.dist_audit;
  assert.equal(dist.status, "ok");
  assert.equal(dist.total_files, 5);
  assert.equal(dist.total_bytes, 500);
  assert.equal(dist.domains["assets/audio"].file_count, 1);
  assert.equal(dist.domains["assets/audio"].total_bytes, 120);
  assert.equal(dist.domains.data.file_count, 1);
  assert.equal(dist.domains.data.total_bytes, 80);
  assert.equal(dist.domains.chunks.file_count, 1);
  assert.equal(dist.domains.chunks.total_bytes, 60);
  assert.equal(dist.domains["js/other"].file_count, 2);
  assert.equal(dist.domains["js/other"].total_bytes, 240);
  assert.equal(dist.top_10_largest_files[0].path, "src/main.js");
  assert.equal(dist.top_10_largest_files[0].bytes, 200);

  // Oversize warning (>50 MiB)
  const guard = report.repo_guard_warnings;
  assert.equal(guard.oversize_files_count, 1);
  assert.equal(guard.oversize_files[0].path, "方块长沙/data/raw/oversize.bin");
});

test("r20-audit-assets skips dist gracefully when dist directory is absent", (t) => {
  const repoRoot = createFixtureRepo({ withDist: false, withOversize: false });
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));

  const res = runAuditor(["--repo", repoRoot]);
  assert.equal(res.status, 0, `unexpected exit ${res.status}: ${res.stderr}`);
  const report = JSON.parse(res.stdout);
  assert.equal(report.dist_audit.status, "skipped");
  assert.equal(report.repo_guard_warnings.oversize_files_count, 0);
});

test("r20-audit-assets exits with code 2 for bad repo path or missing manifest", (t) => {
  const nonExistent = path.join(os.tmpdir(), "r20-audit-does-not-exist-99999");
  const badRepoRes = runAuditor(["--repo", nonExistent]);
  assert.equal(badRepoRes.status, 2);
  assert.match(badRepoRes.stderr, /ERROR/);

  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "r20-audit-empty-"));
  t.after(() => fs.rmSync(emptyDir, { recursive: true, force: true }));
  const missingManifestRes = runAuditor(["--repo", emptyDir]);
  assert.equal(missingManifestRes.status, 2);
  assert.match(missingManifestRes.stderr, /ERROR/);
});
