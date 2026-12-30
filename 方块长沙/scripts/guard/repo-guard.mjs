import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_BLOB_BYTES = 50 * 1024 * 1024; // 50 MiB

const R2_WHITELIST_PATTERNS = [
  /(?:^|\/)\.env\.example$/i,
  /^研究资料\/artifacts\/clearance-r17[1-5](?:\/|$)/i,
];

const R2_FORBIDDEN_RULES = [
  { id: "R2-raw-data", pattern: /^方块长沙\/data\/raw(?:\/|$)/i, reason: "原始地理数据目录禁止新增入库" },
  { id: "R2-dist", pattern: /(?:^|\/)dist(?:\/|$)/i, reason: "构建产物目录 dist/ 禁止入库" },
  { id: "R2-node-modules", pattern: /(?:^|\/)node_modules(?:\/|$)/i, reason: "依赖目录 node_modules/ 禁止入库" },
  { id: "R2-openai-cache", pattern: /(?:^|\/)\.openai-cache(?:\/|$)/i, reason: "缓存目录 .openai-cache/ 禁止入库" },
  { id: "R2-dotenv", pattern: /(?:^|\/)\.env$/i, reason: "本地环境变量文件 .env 禁止入库" },
  { id: "R2-dotenv-variant", pattern: /(?:^|\/)\.env\.[^/]+$/i, reason: "本地环境变量文件 .env.* 禁止入库（仅放行 .env.example）" },
  { id: "R2-env-local", pattern: /(?:^|\/)[^/]*\.env\.local$/i, reason: "本地环境变量文件 *.env.local 禁止入库" },
];

function normalizeRepoPath(p) {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function runGit(repoRoot, args, options = {}) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: repoRoot,
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
}

export function resolveRepoRoot(cwd = process.cwd()) {
  if (!process.env.GIT_DIR && !process.env.GIT_WORK_TREE) {
    let dir = path.resolve(cwd);
    while (true) {
      if (fs.existsSync(path.join(dir, ".git"))) {
        return dir;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  const out = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    cwd,
    encoding: "utf8",
  });
  return out.trim();
}

export function checkR2Path(relPath) {
  const normalized = normalizeRepoPath(relPath);
  for (const allow of R2_WHITELIST_PATTERNS) {
    if (allow.test(normalized)) {
      return null;
    }
  }
  for (const rule of R2_FORBIDDEN_RULES) {
    if (rule.pattern.test(normalized)) {
      return rule;
    }
  }
  return null;
}

const BASELINE_REL_PATH = "方块长沙/scripts/guard/r2-baseline.json";

function parseBaselineEntries(rawText) {
  const parsed = JSON.parse(rawText);
  const map = new Map();
  const source =
    parsed &&
    typeof parsed === "object" &&
    parsed.entries &&
    typeof parsed.entries === "object" &&
    !Array.isArray(parsed.entries)
      ? parsed.entries
      : null;

  if (source) {
    for (const [relPath, oid] of Object.entries(source)) {
      if (typeof oid === "string" && oid.trim().length > 0) {
        map.set(normalizeRepoPath(relPath), oid.trim().toLowerCase());
      }
    }
  }
  return map;
}

function tryReadGitObjectsBatch(repoRoot, specs) {
  const results = new Array(specs.length).fill(null);
  if (specs.length === 0) return results;
  let raw;
  try {
    raw = runGit(repoRoot, ["cat-file", "--batch"], {
      input: specs.join("\n") + "\n",
      stdio: ["pipe", "pipe", "ignore"],
    });
  } catch {
    return results;
  }

  let offset = 0;
  for (let i = 0; i < specs.length && offset < raw.length; i++) {
    const nl = raw.indexOf(10, offset);
    if (nl === -1) break;
    const header = raw.subarray(offset, nl).toString("utf8").replace(/\r$/, "");
    offset = nl + 1;
    if (header.endsWith(" missing")) {
      results[i] = null;
      continue;
    }
    const parts = header.split(" ");
    const size = Number.parseInt(parts[2] ?? "", 10);
    if (!Number.isFinite(size) || size < 0 || offset + size > raw.length) {
      break;
    }
    results[i] = raw.subarray(offset, offset + size).toString("utf8");
    offset += size;
    if (offset < raw.length && raw[offset] === 13) offset++;
    if (offset < raw.length && raw[offset] === 10) offset++;
  }
  return results;
}

function tryLoadHeadTreeWithSizes(repoRoot) {
  let raw;
  try {
    raw = runGit(repoRoot, ["ls-tree", "-r", "-l", "-z", "HEAD"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }

  const map = new Map();
  const records = raw.toString("utf8").split("\0").filter(Boolean);
  for (const rec of records) {
    const tabIdx = rec.indexOf("\t");
    if (tabIdx === -1) continue;
    const meta = rec.slice(0, tabIdx).trim().split(/\s+/);
    const type = meta[1];
    const oid = meta[2];
    const size = Number.parseInt(meta[3] ?? "0", 10);
    const relPath = normalizeRepoPath(rec.slice(tabIdx + 1));
    if (type === "blob" && oid && relPath) {
      map.set(relPath, {
        oid: oid.toLowerCase(),
        size: Number.isFinite(size) ? size : 0,
      });
    }
  }
  return map;
}

function queryBlobSizesBatch(repoRoot, oids) {
  const unique = [...new Set(oids.filter(Boolean))];
  const sizes = new Map();
  if (unique.length === 0) return sizes;
  const batchOut = runGit(repoRoot, ["cat-file", "--batch-check=%(objectsize)"], {
    input: unique.join("\n") + "\n",
    encoding: "utf8",
  });
  const lines = batchOut.trimEnd().split(/\r?\n/);
  for (let i = 0; i < unique.length; i++) {
    const size = Number.parseInt(lines[i] ?? "0", 10);
    sizes.set(unique[i], Number.isFinite(size) ? size : 0);
  }
  return sizes;
}

function parseRawDiffZ(rawBuffer) {
  const tokens = rawBuffer.toString("utf8").split("\0");
  const changes = [];
  let i = 0;
  while (i < tokens.length) {
    const header = tokens[i];
    if (!header) {
      i++;
      continue;
    }
    if (!header.startsWith(":")) {
      i++;
      continue;
    }
    const meta = header.slice(1).split(" ");
    const dstMode = meta[1] ?? "";
    const dstOid = (meta[3] ?? "").toLowerCase();
    const status = meta[4] ?? "";
    const statusCode = status[0] ?? "";
    if (statusCode === "R" || statusCode === "C") {
      const oldPath = normalizeRepoPath(tokens[i + 1] ?? "");
      const newPath = normalizeRepoPath(tokens[i + 2] ?? "");
      i += 3;
      if (newPath) {
        changes.push({ status: statusCode, dstMode, oid: dstOid, oldPath, path: newPath });
      }
    } else {
      const relPath = normalizeRepoPath(tokens[i + 1] ?? "");
      i += 2;
      if (relPath) {
        changes.push({ status: statusCode, dstMode, oid: dstOid, oldPath: relPath, path: relPath });
      }
    }
  }
  return changes;
}

function parseBaselineEntriesSafe(rawText) {
  try {
    return { ok: true, entries: parseBaselineEntries(rawText) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      entries: new Map(),
    };
  }
}

function loadAndValidateBaseline(repoRoot, mode, preloadedHeadTree = null) {
  const violations = [];
  const [headText, indexText] = tryReadGitObjectsBatch(repoRoot, [
    `HEAD:${BASELINE_REL_PATH}`,
    `:${BASELINE_REL_PATH}`,
  ]);

  // When HEAD already contains r2-baseline.json, strictly trust HEAD only
  // and block any staged edit that adds entries or changes an existing OID.
  if (headText !== null) {
    const headParsed = parseBaselineEntriesSafe(headText);
    if (!headParsed.ok) {
      violations.push({
        rule: "R2",
        path: BASELINE_REL_PATH,
        size: Buffer.byteLength(headText, "utf8"),
        message: `HEAD 中的基线文件解析失败：${headParsed.error}`,
      });
      return { baseline: new Map(), violations };
    }

    const headBaseline = headParsed.entries;
    if (indexText !== null && indexText !== headText) {
      const stagedParsed = parseBaselineEntriesSafe(indexText);
      if (!stagedParsed.ok) {
        violations.push({
          rule: "R2",
          path: BASELINE_REL_PATH,
          size: Buffer.byteLength(indexText, "utf8"),
          message: `暂存的基线文件解析失败：${stagedParsed.error}`,
        });
      } else {
        const tampered = [];
        for (const [relPath, stagedOid] of stagedParsed.entries) {
          const headOid = headBaseline.get(relPath);
          if (!headOid) {
            tampered.push(`新增条目 ${relPath}`);
          } else if (headOid !== stagedOid) {
            tampered.push(
              `篡改 OID ${relPath}（HEAD ${headOid.slice(0, 12)} -> 暂存 ${stagedOid.slice(0, 12)}）`
            );
          }
        }
        if (tampered.length > 0) {
          const sample = tampered.slice(0, 3).join("；");
          violations.push({
            rule: "R2",
            path: BASELINE_REL_PATH,
            size: Buffer.byteLength(indexText, "utf8"),
            message: `禁止扩大或篡改已冻结的 R2 基线（共 ${tampered.length} 处违规，仅允许缩减基线）：${sample}`,
          });
        }
      }
    }

    return { baseline: headBaseline, violations };
  }

  // First-time introduction (HEAD has no r2-baseline.json):
  // Never trust staged or working-tree baseline blindly; verify every entry against HEAD tree OIDs.
  let candidateText = null;
  let candidateFromIndex = false;
  if (indexText !== null) {
    candidateText = indexText;
    candidateFromIndex = true;
  } else {
    const baselinePath = path.join(repoRoot, ...BASELINE_REL_PATH.split("/"));
    if (fs.existsSync(baselinePath)) {
      candidateText = fs.readFileSync(baselinePath, "utf8");
    }
  }

  if (candidateText === null) {
    return { baseline: new Map(), violations };
  }

  const candidateParsed = parseBaselineEntriesSafe(candidateText);
  if (!candidateParsed.ok) {
    if (candidateFromIndex || mode === "all") {
      violations.push({
        rule: "R2",
        path: BASELINE_REL_PATH,
        size: Buffer.byteLength(candidateText, "utf8"),
        message: `首次引入的基线文件解析失败：${candidateParsed.error}`,
      });
    }
    return { baseline: new Map(), violations };
  }

  const headTree = preloadedHeadTree ?? tryLoadHeadTreeWithSizes(repoRoot);
  if (headTree === null) {
    if (candidateParsed.entries.size > 0 && (candidateFromIndex || mode === "all")) {
      violations.push({
        rule: "R2",
        path: BASELINE_REL_PATH,
        size: Buffer.byteLength(candidateText, "utf8"),
        message: `仓库尚无 HEAD 提交，拒绝首次引入含 ${candidateParsed.entries.size} 条放行记录的 R2 基线`,
      });
    }
    return { baseline: new Map(), violations };
  }

  const verifiedBaseline = new Map();
  const invalidEntries = [];
  for (const [relPath, oid] of candidateParsed.entries) {
    const headEntry = headTree.get(relPath);
    const headOid = headEntry?.oid;
    if (!headOid) {
      invalidEntries.push(`${relPath}（HEAD 中不存在）`);
    } else if (headOid !== oid) {
      invalidEntries.push(`${relPath}（OID 不匹配：基线 ${oid.slice(0, 12)}，HEAD ${headOid.slice(0, 12)}）`);
    } else {
      verifiedBaseline.set(relPath, oid);
    }
  }

  if (invalidEntries.length > 0 && (candidateFromIndex || mode === "all")) {
    const sample = invalidEntries.slice(0, 3).join("；");
    violations.push({
      rule: "R2",
      path: BASELINE_REL_PATH,
      size: Buffer.byteLength(candidateText, "utf8"),
      message: `首次引入的 R2 基线包含 ${invalidEntries.length} 条未通过 HEAD 校验的条目：${sample}`,
    });
  }

  return { baseline: verifiedBaseline, violations };
}

function getStagedEntries(repoRoot) {
  const raw = runGit(repoRoot, [
    "diff",
    "--cached",
    "--raw",
    "-z",
    "--no-abbrev",
    "--diff-filter=ACMRT",
  ]);
  const changes = parseRawDiffZ(raw).filter(
    (item) => item.dstMode !== "160000" && item.oid && !/^0+$/.test(item.oid)
  );
  if (changes.length === 0) return [];
  const sizes = queryBlobSizesBatch(
    repoRoot,
    changes.map((item) => item.oid)
  );
  return changes.map((item) => ({
    path: item.path,
    oid: item.oid,
    size: sizes.get(item.oid) ?? 0,
  }));
}

function getAllTrackedEntriesFromStage(repoRoot) {
  const raw = runGit(repoRoot, ["ls-files", "--stage", "-z"]);
  const records = raw.toString("utf8").split("\0").filter(Boolean);
  const parsed = [];
  for (const rec of records) {
    const tabIdx = rec.indexOf("\t");
    if (tabIdx === -1) continue;
    const meta = rec.slice(0, tabIdx).split(" ");
    const oid = meta[1]?.toLowerCase();
    const relPath = normalizeRepoPath(rec.slice(tabIdx + 1));
    if (oid && relPath) {
      parsed.push({ oid, path: relPath });
    }
  }
  if (parsed.length === 0) return [];

  const sizes = queryBlobSizesBatch(
    repoRoot,
    parsed.map((item) => item.oid)
  );

  return parsed.map((item) => ({
    path: item.path,
    oid: item.oid,
    size: sizes.get(item.oid) ?? 0,
  }));
}

function getAllTrackedEntries(repoRoot, preloadedHeadTree = null) {
  const headTree = preloadedHeadTree ?? tryLoadHeadTreeWithSizes(repoRoot);
  if (headTree === null) {
    return getAllTrackedEntriesFromStage(repoRoot);
  }

  const diffRaw = runGit(repoRoot, ["diff", "--cached", "--raw", "-z", "--no-abbrev"]);
  const changes = parseRawDiffZ(diffRaw);
  if (changes.length === 0) {
    const entries = [];
    for (const [relPath, info] of headTree) {
      entries.push({ path: relPath, oid: info.oid, size: info.size });
    }
    return entries;
  }

  const merged = new Map(headTree);
  const needSizeOids = [];
  for (const ch of changes) {
    if (ch.status === "D") {
      merged.delete(ch.path);
    } else {
      if (ch.status === "R") {
        merged.delete(ch.oldPath);
      }
      if (ch.dstMode !== "160000" && ch.oid && !/^0+$/.test(ch.oid)) {
        merged.set(ch.path, { oid: ch.oid, size: null });
        needSizeOids.push(ch.oid);
      } else {
        merged.delete(ch.path);
      }
    }
  }

  const sizes = queryBlobSizesBatch(repoRoot, needSizeOids);
  const entries = [];
  for (const [relPath, info] of merged) {
    entries.push({
      path: relPath,
      oid: info.oid,
      size: info.size !== null ? info.size : (sizes.get(info.oid) ?? 0),
    });
  }
  return entries;
}

export function runGuard({ mode = "staged", cwd = process.cwd() } = {}) {
  const startMs = Date.now();
  const repoRoot = resolveRepoRoot(cwd);
  const headTree = mode === "all" ? tryLoadHeadTreeWithSizes(repoRoot) : null;
  const { baseline, violations } = loadAndValidateBaseline(repoRoot, mode, headTree);

  const entries =
    mode === "all" ? getAllTrackedEntries(repoRoot, headTree) : getStagedEntries(repoRoot);
  const baselineWarnings = [];

  for (const entry of entries) {
    if (entry.size > MAX_BLOB_BYTES) {
      violations.push({
        rule: "R1",
        path: entry.path,
        size: entry.size,
        message: `暂存/跟踪文件体积 ${formatMiB(entry.size)} (${entry.size} bytes) 超过上限 50.00 MiB (${MAX_BLOB_BYTES} bytes)`,
      });
    }

    const r2Hit = checkR2Path(entry.path);
    if (r2Hit) {
      const baselineOid = baseline.get(entry.path);
      if (baselineOid && entry.oid && baselineOid === entry.oid) {
        baselineWarnings.push({
          rule: r2Hit.id,
          path: entry.path,
          reason: r2Hit.reason,
        });
      } else {
        const reasonDetail = baselineOid
          ? `${r2Hit.reason}（存量基线路径内容已变更：期望 OID ${baselineOid.slice(0, 12)}，实际 ${entry.oid ? entry.oid.slice(0, 12) : "unknown"}）`
          : r2Hit.reason;
        violations.push({
          rule: "R2",
          path: entry.path,
          size: entry.size,
          message: `命中禁入库路径规则 [${r2Hit.id}]：${reasonDetail}`,
        });
      }
    }
  }

  const tookMs = Date.now() - startMs;
  return {
    ok: violations.length === 0,
    mode,
    checkedCount: entries.length,
    violations,
    baselineWarnings,
    tookMs,
  };
}

function main() {
  const args = process.argv.slice(2);
  let mode = "staged";
  if (args.includes("--all")) {
    mode = "all";
  } else if (args.includes("--staged")) {
    mode = "staged";
  }

  const result = runGuard({ mode });

  if (result.baselineWarnings.length > 0) {
    const sample = result.baselineWarnings.slice(0, 3).map((w) => w.path).join(", ");
    console.warn(
      `[repo-guard] WARN baseline: ${result.baselineWarnings.length} frozen legacy tracked file(s) skipped under R2 baseline (e.g. ${sample})`
    );
  }

  if (!result.ok) {
    console.error(`[repo-guard] BLOCKED (${result.violations.length} violation(s), mode=${result.mode}):`);
    for (const v of result.violations) {
      console.error(`  - [${v.rule}] ${v.path}`);
      console.error(`    原因: ${v.message}`);
      console.error(`    修复: git restore --staged -- ":(top,literal)${v.path}"`);
      console.error(`    核对: git check-ignore -v -- "${v.path}"  (于仓库根目录执行)`);
    }
    console.error(`[repo-guard] failed checked=${result.checkedCount} took=${result.tookMs}ms`);
    process.exit(1);
  }

  console.log(
    `[repo-guard] OK mode=${result.mode} checked=${result.checkedCount} baseline=${result.baselineWarnings.length} took=${result.tookMs}ms`
  );
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
