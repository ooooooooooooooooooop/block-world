#!/usr/bin/env node
/**
 * dispatch-check.mjs — 离线派工前/交付时边界校验 CLI（WP-A）
 *
 * 诚实边界说明：
 * - 本工具仅约束项目派工流程，不声称拦截所有 T3 原生工具调用。
 * - 语义因果由审查者核实；文件与符号命中只能证明源码中存在该符号，不能证明根因。
 * - 本工具绝不自动回滚、清理或修改工作树中的任何业务文件。
 *
 * 用法：
 *   node scripts/guard/dispatch-check.mjs prepare --manifest <单据路径> [--repo-root <路径>] [--receipt-out <路径>]
 *   node scripts/guard/dispatch-check.mjs finish  --manifest <单据路径> [--repo-root <路径>] [--receipt <路径>]
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BOUNDARY_NOTICE =
  "此工具仅约束项目派工流程，不声称拦截所有 T3 原生调用；语义因果由审查者核实，文件与符号命中不能证明根因。";

export const REASON_CODES = Object.freeze({
  OK: "OK",
  INVALID_ARGS: "INVALID_ARGS",
  INVALID_MANIFEST_JSON: "INVALID_MANIFEST_JSON",
  MISSING_FIELD: "MISSING_FIELD",
  INVALID_FIELD: "INVALID_FIELD",
  HEAD_MISMATCH: "HEAD_MISMATCH",
  HEAD_CHANGED: "HEAD_CHANGED",
  MISSING_EVIDENCE: "MISSING_EVIDENCE",
  INVALID_EVIDENCE_HASH: "INVALID_EVIDENCE_HASH",
  EVIDENCE_NOT_FOUND: "EVIDENCE_NOT_FOUND",
  EVIDENCE_HASH_MISMATCH: "EVIDENCE_HASH_MISMATCH",
  INVESTIGATE_OWNERSHIP_UNKNOWN: "INVESTIGATE_OWNERSHIP_UNKNOWN",
  OWNERSHIP_FILE_NOT_FOUND: "OWNERSHIP_FILE_NOT_FOUND",
  OWNERSHIP_SYMBOL_NOT_FOUND: "OWNERSHIP_SYMBOL_NOT_FOUND",
  MISSING_WRITE_REASON: "MISSING_WRITE_REASON",
  WRITE_TARGET_NOT_FOUND: "WRITE_TARGET_NOT_FOUND",
  ABSENT_FILE_ALREADY_EXISTS: "ABSENT_FILE_ALREADY_EXISTS",
  MISSING_CALLER_REF: "MISSING_CALLER_REF",
  CALLER_REF_NOT_FOUND: "CALLER_REF_NOT_FOUND",
  CALLER_REF_SYMBOL_NOT_FOUND: "CALLER_REF_SYMBOL_NOT_FOUND",
  MISSING_ACCEPTANCE_COMMANDS: "MISSING_ACCEPTANCE_COMMANDS",
  PATH_TRAVERSAL: "PATH_TRAVERSAL",
  PATH_OUTSIDE_REPO: "PATH_OUTSIDE_REPO",
  SYMLINK_ESCAPE: "SYMLINK_ESCAPE",
  WILDCARD_FORBIDDEN: "WILDCARD_FORBIDDEN",
  SENSITIVE_PATH: "SENSITIVE_PATH",
  PROTECTED_PATH: "PROTECTED_PATH",
  DUPLICATE_WRITE_FILE: "DUPLICATE_WRITE_FILE",
  CASE_COLLISION: "CASE_COLLISION",
  PARALLEL_MANIFEST_INVALID: "PARALLEL_MANIFEST_INVALID",
  PARALLEL_WRITE_CONFLICT: "PARALLEL_WRITE_CONFLICT",
  RECEIPT_NOT_FOUND: "RECEIPT_NOT_FOUND",
  RECEIPT_INVALID: "RECEIPT_INVALID",
  MANIFEST_TAMPERED: "MANIFEST_TAMPERED",
  UNOWNED_CHANGES: "UNOWNED_CHANGES",
  UNTRACKED_OUTSIDE_WHITELIST: "UNTRACKED_OUTSIDE_WHITELIST",
  RENAME_OUTSIDE_WHITELIST: "RENAME_OUTSIDE_WHITELIST",
});

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const WILDCARD_RE = /[*?[\]]/;

const SENSITIVE_WHITELIST = [/(?:^|\/)\.env\.example$/i];

const SENSITIVE_PATTERNS = [
  /(?:^|\/)\.env$/i,
  /(?:^|\/)\.env\.[^/]+$/i,
  /(?:^|\/)[^/]*\.env\.local$/i,
  /(?:^|\/)(?:auth|logins|plugin-auth|caller-keys)\.json$/i,
  /(?:^|\/)redact\.key$/i,
  /(?:^|\/)id_(?:rsa|ed25519|ecdsa|dsa)(?:\.[^/]+)?$/i,
  /(?:^|\/)(?:credentials|secrets?)\.(?:json|ya?ml|toml|txt|ini)$/i,
  /\.(?:pem|p12|pfx|key)$/i,
];

const PROTECTED_WRITE_PATTERNS = [
  /(?:^|\/)scripts\/r1[1-5]-[^/]+\.py$/i,
  /(?:^|\/)研究资料\/docs\/探图与改进台账\.md$/i,
  /(?:^|\/)研究资料\/docs\/archive(?:\/|$)/i,
  /(?:^|\/)data\/raw(?:\/|$)/i,
];

const UNKNOWN_MARKERS = new Set([
  "unknown",
  "tbd",
  "todo",
  "?",
  "??",
  "none",
  "null",
  "n/a",
  "未知",
  "待查",
  "待定位",
  "不详",
]);

function realpathSafe(p) {
  if (typeof fs.realpathSync.native === "function") {
    return fs.realpathSync.native(p);
  }
  return fs.realpathSync(p);
}

function toPosixSlashes(p) {
  return p.replace(/\\/g, "/");
}

export function toCaseKey(relPath) {
  return toPosixSlashes(relPath).replace(/^\.\//, "").toLowerCase();
}

export function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function sha256File(absPath) {
  return sha256Buffer(fs.readFileSync(absPath));
}

export function isSensitivePath(relOrAnyPath) {
  const norm = toPosixSlashes(String(relOrAnyPath ?? ""));
  for (const allow of SENSITIVE_WHITELIST) {
    if (allow.test(norm)) return false;
  }
  return SENSITIVE_PATTERNS.some((re) => re.test(norm));
}

export function isProtectedWritePath(relPath) {
  const norm = toPosixSlashes(String(relPath ?? ""));
  return PROTECTED_WRITE_PATTERNS.some((re) => re.test(norm));
}

function isInsideRoot(candidateReal, rootReal) {
  const cmpCandidate = process.platform === "win32" ? candidateReal.toLowerCase() : candidateReal;
  const cmpRoot = process.platform === "win32" ? rootReal.toLowerCase() : rootReal;
  if (cmpCandidate === cmpRoot) return true;
  const prefix = cmpRoot.endsWith(path.sep) ? cmpRoot : cmpRoot + path.sep;
  return cmpCandidate.startsWith(prefix);
}

function isAbsoluteAnyPlatform(p) {
  return path.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p) || /^\/\//.test(p);
}

/**
 * 先过滤、再归一路径，绝不读取目标文件内容。
 * 返回 { ok: true, relPath, caseKey, absPath } 或 { ok: false, code, message }。
 */
export function validateAndNormalizePath(rawPath, repoRoot, options = {}) {
  const {
    forWrite = false,
    allowExternalRoots = [],
  } = options;

  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    return { ok: false, code: REASON_CODES.MISSING_FIELD, message: "路径为空" };
  }
  if (rawPath.includes("\0")) {
    return { ok: false, code: REASON_CODES.PATH_TRAVERSAL, message: "路径包含非法 NUL 字节" };
  }

  const trimmed = rawPath.trim();
  if (WILDCARD_RE.test(trimmed)) {
    return {
      ok: false,
      code: REASON_CODES.WILDCARD_FORBIDDEN,
      message: `路径禁止包含通配符: ${trimmed}`,
    };
  }

  const posixRaw = toPosixSlashes(trimmed);
  const rawSegments = posixRaw.split("/");
  if (rawSegments.some((seg) => seg === "..")) {
    return {
      ok: false,
      code: REASON_CODES.PATH_TRAVERSAL,
      message: `路径禁止包含穿越段 '..': ${trimmed}`,
    };
  }

  if (isSensitivePath(posixRaw)) {
    return {
      ok: false,
      code: REASON_CODES.SENSITIVE_PATH,
      message: `拒绝访问敏感/凭证路径: ${trimmed}`,
    };
  }

  const repoRootReal = realpathSafe(path.resolve(repoRoot));
  const externalReals = allowExternalRoots
    .filter((r) => typeof r === "string" && r.length > 0 && fs.existsSync(r))
    .map((r) => realpathSafe(path.resolve(r)));

  let anchorRootReal = repoRootReal;
  let candidateAbs;

  if (isAbsoluteAnyPlatform(trimmed)) {
    candidateAbs = path.resolve(trimmed);
    const matchedRoot = [repoRootReal, ...externalReals].find((root) => {
      const rel = path.relative(root, candidateAbs);
      return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
    });
    if (!matchedRoot) {
      return {
        ok: false,
        code: REASON_CODES.PATH_OUTSIDE_REPO,
        message: `绝对路径超出允许根目录: ${trimmed}`,
      };
    }
    anchorRootReal = matchedRoot;
  } else {
    const cleaned = posixRaw.replace(/^\.\//, "").replace(/\/+$/, "");
    if (!cleaned || cleaned === ".") {
      return {
        ok: false,
        code: REASON_CODES.INVALID_FIELD,
        message: `无效相对路径: ${trimmed}`,
      };
    }
    candidateAbs = path.resolve(repoRootReal, ...cleaned.split("/"));
  }

  // 逐级检查已存在的祖先目录与目标本身，阻止符号链接或 Windows 目录联接逃逸根外
  const relFromAnchor = path.relative(anchorRootReal, candidateAbs);
  if (relFromAnchor.startsWith("..") || path.isAbsolute(relFromAnchor)) {
    return {
      ok: false,
      code: REASON_CODES.PATH_OUTSIDE_REPO,
      message: `路径越出允许根目录: ${trimmed}`,
    };
  }

  const parts = relFromAnchor.split(path.sep).filter(Boolean);
  let cur = anchorRootReal;
  let existingCount = 0;

  for (let i = 0; i < parts.length; i++) {
    const next = path.join(cur, parts[i]);
    let lst;
    try {
      lst = fs.lstatSync(next);
    } catch {
      break;
    }
    let resolvedNext;
    try {
      resolvedNext = realpathSafe(next);
    } catch {
      return {
        ok: false,
        code: REASON_CODES.SYMLINK_ESCAPE,
        message: `无法解析路径链接目标（疑似悬空或非法链接）: ${trimmed}`,
      };
    }
    if (!isInsideRoot(resolvedNext, anchorRootReal)) {
      return {
        ok: false,
        code: REASON_CODES.SYMLINK_ESCAPE,
        message: `检测到符号链接/目录联接逃逸根目录: ${trimmed} -> ${resolvedNext}`,
      };
    }
    // 即使目标本身不是逃逸，若解析后命中敏感路径也拒绝
    const resolvedRel = toPosixSlashes(path.relative(anchorRootReal, resolvedNext));
    if (isSensitivePath(resolvedRel)) {
      return {
        ok: false,
        code: REASON_CODES.SENSITIVE_PATH,
        message: `链接目标指向敏感路径: ${trimmed}`,
      };
    }
    cur = resolvedNext;
    existingCount = i + 1;
    if (!lst.isDirectory() && i < parts.length - 1) {
      break;
    }
  }

  const remaining = parts.slice(existingCount);
  const normalizedAbs = remaining.length > 0 ? path.join(cur, ...remaining) : cur;
  const relToRepo = toPosixSlashes(path.relative(repoRootReal, normalizedAbs));
  const isRepoLocal = isInsideRoot(normalizedAbs, repoRootReal);
  const normalizedRel = isRepoLocal
    ? relToRepo
    : toPosixSlashes(path.relative(anchorRootReal, normalizedAbs));

  if (isSensitivePath(normalizedRel)) {
    return {
      ok: false,
      code: REASON_CODES.SENSITIVE_PATH,
      message: `归一化后命中敏感路径: ${normalizedRel}`,
    };
  }

  if (forWrite && isProtectedWritePath(normalizedRel)) {
    return {
      ok: false,
      code: REASON_CODES.PROTECTED_PATH,
      message: `目标属于受保护历史脚本或冻结文档，禁止写入: ${normalizedRel}`,
    };
  }

  return {
    ok: true,
    relPath: normalizedRel,
    caseKey: toCaseKey(normalizedRel),
    absPath: normalizedAbs,
    isRepoLocal,
  };
}

function runGit(repoRoot, args, options = {}) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: repoRoot,
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
}

export function resolveRepoRoot(cwd = process.cwd()) {
  const out = runGit(cwd, ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  return realpathSafe(out.trim());
}

export function getGitHead(repoRoot) {
  return runGit(repoRoot, ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

/**
 * 解析 `git status --porcelain=v1 -z -uall` 原始 Buffer，捕获全部状态及改名/复制两端路径。
 */
export function parsePorcelainZ(buf) {
  const text = Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf);
  const tokens = text.split("\0");
  const entries = [];
  let i = 0;
  while (i < tokens.length) {
    const rec = tokens[i];
    i += 1;
    if (!rec) continue;
    if (rec.length < 4) continue;
    const x = rec[0];
    const y = rec[1];
    const xy = rec.slice(0, 2);
    const filePath = toPosixSlashes(rec.slice(3));
    let origPath = null;
    if (x === "R" || x === "C" || y === "R" || y === "C") {
      origPath = tokens[i] ? toPosixSlashes(tokens[i]) : null;
      i += 1;
    }
    entries.push({ xy, x, y, path: filePath, origPath });
  }
  return entries;
}

function getIndexOidMap(repoRoot) {
  let raw;
  try {
    raw = runGit(repoRoot, ["ls-files", "--stage", "-z"]);
  } catch {
    return new Map();
  }
  const map = new Map();
  const records = raw.toString("utf8").split("\0").filter(Boolean);
  for (const rec of records) {
    const tabIdx = rec.indexOf("\t");
    if (tabIdx === -1) continue;
    const meta = rec.slice(0, tabIdx).split(" ");
    const oid = meta[1] ? meta[1].toLowerCase() : null;
    const relPath = toPosixSlashes(rec.slice(tabIdx + 1));
    if (oid && relPath) {
      map.set(toCaseKey(relPath), { path: relPath, oid });
    }
  }
  return map;
}

function inspectWorktreeFile(repoRootReal, relPath) {
  if (isSensitivePath(relPath)) {
    return { exists: null, sha256: null, sensitiveSkipped: true };
  }
  const abs = path.resolve(repoRootReal, ...relPath.split("/"));
  let lst;
  try {
    lst = fs.lstatSync(abs);
  } catch {
    return { exists: false, sha256: null, sensitiveSkipped: false };
  }
  if (lst.isSymbolicLink()) {
    let target = null;
    try {
      target = fs.readlinkSync(abs);
    } catch {
      target = "<unreadable>";
    }
    return {
      exists: true,
      isSymlink: true,
      sha256: sha256Buffer(Buffer.from(`symlink:${target}`, "utf8")),
      sensitiveSkipped: false,
    };
  }
  if (!lst.isFile()) {
    return { exists: true, isFile: false, sha256: null, sensitiveSkipped: false };
  }
  const real = realpathSafe(abs);
  if (!isInsideRoot(real, repoRootReal)) {
    return { exists: true, escaped: true, sha256: null, sensitiveSkipped: true };
  }
  return {
    exists: true,
    isFile: true,
    size: lst.size,
    sha256: sha256File(real),
    sensitiveSkipped: false,
  };
}

/**
 * 采集当前工作树与索引基线快照（保留全部在途脏文件，绝不修改工作树）。
 */
export function captureGitBaseline(repoRoot, registeredRelPaths = []) {
  const repoRootReal = realpathSafe(path.resolve(repoRoot));
  const rawStatus = runGit(repoRootReal, ["status", "--porcelain=v1", "-z", "-uall"]);
  const porcelainEntries = parsePorcelainZ(rawStatus);
  const indexOids = getIndexOidMap(repoRootReal);

  const dirtyEntries = {};
  for (const item of porcelainEntries) {
    const key = toCaseKey(item.path);
    const wt = inspectWorktreeFile(repoRootReal, item.path);
    const idx = indexOids.get(key);
    dirtyEntries[key] = {
      path: item.path,
      xy: item.xy,
      origPath: item.origPath,
      indexOid: idx ? idx.oid : null,
      worktreeSha256: wt.sha256,
      exists: wt.exists,
      sensitiveSkipped: wt.sensitiveSkipped,
    };
    if (item.origPath) {
      const origKey = toCaseKey(item.origPath);
      if (!dirtyEntries[origKey]) {
        const origWt = inspectWorktreeFile(repoRootReal, item.origPath);
        const origIdx = indexOids.get(origKey);
        dirtyEntries[origKey] = {
          path: item.origPath,
          xy: `${item.xy}:orig`,
          origPath: null,
          renamedTo: item.path,
          indexOid: origIdx ? origIdx.oid : null,
          worktreeSha256: origWt.sha256,
          exists: origWt.exists,
          sensitiveSkipped: origWt.sensitiveSkipped,
        };
      }
    }
  }

  const registeredSnapshots = {};
  for (const relPath of registeredRelPaths) {
    const key = toCaseKey(relPath);
    if (registeredSnapshots[key]) continue;
    const wt = inspectWorktreeFile(repoRootReal, relPath);
    const idx = indexOids.get(key);
    registeredSnapshots[key] = {
      path: relPath,
      indexOid: idx ? idx.oid : null,
      worktreeSha256: wt.sha256,
      exists: wt.exists,
    };
  }

  return { dirtyEntries, registeredSnapshots };
}

function stripSimpleComments(text, ext) {
  if (ext === ".py") {
    return text.replace(/#[^\n]*/g, " ");
  }
  if ([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".css"].includes(ext)) {
    return text
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1 ");
  }
  return text;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 核实符号在源码文件中真实存在（简单去注释后按标识符边界匹配）。
 */
export function verifySymbolInFile(absPath, symbol) {
  if (typeof symbol !== "string" || symbol.trim().length === 0) return false;
  const trimmed = symbol.trim();
  const ext = path.extname(absPath).toLowerCase();
  const raw = fs.readFileSync(absPath, "utf8");
  const code = stripSimpleComments(raw, ext);

  // 支持普通标识符以及 obj.prop / Class#method / module::fn 形式
  const parts = trimmed.split(/[.#:]|::/).filter(Boolean);
  if (parts.length === 1) {
    const re = new RegExp(`(?<![A-Za-z0-9_$])${escapeRegExp(trimmed)}(?![A-Za-z0-9_$])`);
    return re.test(code);
  }
  // 完整匹配优先，否则要求所有片段均在源码中出现
  if (code.includes(trimmed)) return true;
  return parts.every((part) => {
    const re = new RegExp(`(?<![A-Za-z0-9_$])${escapeRegExp(part)}(?![A-Za-z0-9_$])`);
    return re.test(code);
  });
}

function isUnknownMarker(val) {
  if (typeof val !== "string") return true;
  const s = val.trim().toLowerCase();
  return s.length === 0 || UNKNOWN_MARKERS.has(s);
}

function hasCaseCollisionOnDisk(absPath) {
  const dir = path.dirname(absPath);
  const base = path.basename(absPath);
  if (!fs.existsSync(dir)) return null;
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const baseLower = base.toLowerCase();
  for (const name of entries) {
    if (name.toLowerCase() === baseLower) {
      return name;
    }
  }
  return null;
}

function defaultReceiptPath(manifestAbs) {
  return `${manifestAbs}.baseline.json`;
}

// 单据和回执可放在仓外。先检查两条路径，再允许任一文件的内容读写。
function preflightDispatchPaths(manifestPath, receiptPath, writing) {
  const fail = (code, message) => ({
    ok: false, status: "FAIL", exitCode: 1, reasonCodes: [code],
    errors: [{ code, message }], boundaryNotice: BOUNDARY_NOTICE,
  });
  const paths = [];
  for (const label of ["单据", "回执"]) {
    const output = writing && label === "回执";
    const raw = label === "单据" ? manifestPath :
      receiptPath === undefined ? defaultReceiptPath(paths[0]) : receiptPath;
    if (typeof raw !== "string" || !raw.trim() || raw.includes("\0")) {
      return fail(REASON_CODES.INVALID_ARGS, label + "路径无效");
    }
    if (WILDCARD_RE.test(raw)) return fail(REASON_CODES.WILDCARD_FORBIDDEN, label + "路径包含通配符");
    const abs = path.resolve(raw);
    const check = (p) => {
      if (isSensitivePath(p) || /(?:^|\/)(?:sync-passphrase[^/]*|cli-identity\.json|id_rsa[^/]*)$/i.test(toPosixSlashes(p))) {
        return fail(REASON_CODES.SENSITIVE_PATH, label + "路径命中敏感文件规则");
      }
      if (output && isProtectedWritePath(p)) return fail(REASON_CODES.PROTECTED_PATH, "回执输出路径受保护");
    };
    const root = path.parse(abs).root;
    let current = root;
    let missing = false;
    for (const part of abs.slice(root.length).split(path.sep)) {
      current = path.join(current, part);
      const denied = check(current);
      if (denied) return denied;
      if (process.platform === "win32" && /[. ]$|:/.test(part)) {
        return fail(REASON_CODES.INVALID_ARGS, label + "路径包含 Windows 别名或数据流");
      }
      if (missing) continue;
      try {
        const stat = fs.lstatSync(current, { throwIfNoEntry: false });
        if (!stat) {
          missing = true;
          continue;
        }
        if (stat.isSymbolicLink()) return fail(REASON_CODES.SYMLINK_ESCAPE, label + "路径包含链接或联接");
        const realDenied = check(realpathSafe(current));
        if (realDenied) return realDenied;
        if (stat.isFile() && stat.nlink > 1) return fail(REASON_CODES.SYMLINK_ESCAPE, label + "路径包含硬链接");
      } catch {
        return fail(REASON_CODES.SYMLINK_ESCAPE, label + "路径无法安全解析");
      }
    }
    paths.push(abs);
  }
  return { ok: true, manifestAbs: paths[0], receiptAbs: paths[1] };
}

function parseAcceptanceCommands(acc) {
  if (!acc) return { ok: false, message: "缺少 acceptanceCommands" };
  if (Array.isArray(acc)) {
    const pos = acc.filter(
      (item) =>
        item &&
        typeof item === "object" &&
        item.type === "positive" &&
        typeof item.command === "string" &&
        item.command.trim().length > 0
    );
    const neg = acc.filter(
      (item) =>
        item &&
        typeof item === "object" &&
        item.type === "negative" &&
        typeof item.command === "string" &&
        item.command.trim().length > 0
    );
    if (pos.length === 0 || neg.length === 0) {
      return {
        ok: false,
        message: "acceptanceCommands 必须同时包含至少一条 positive 与一条 negative 验收命令",
      };
    }
    return { ok: true, positiveCount: pos.length, negativeCount: neg.length };
  }
  if (typeof acc === "object") {
    const pos = Array.isArray(acc.positive)
      ? acc.positive.filter((c) => typeof c === "string" && c.trim().length > 0)
      : [];
    const neg = Array.isArray(acc.negative)
      ? acc.negative.filter((c) => typeof c === "string" && c.trim().length > 0)
      : [];
    if (pos.length === 0 || neg.length === 0) {
      return {
        ok: false,
        message: "acceptanceCommands.positive 与 acceptanceCommands.negative 均须为非空命令数组",
      };
    }
    return { ok: true, positiveCount: pos.length, negativeCount: neg.length };
  }
  return { ok: false, message: "acceptanceCommands 格式无效" };
}

function normalizeEvidenceList(manifest) {
  const list = [];
  if (manifest.failureOutput !== undefined && manifest.failureOutput !== null) {
    if (Array.isArray(manifest.failureOutput)) {
      list.push(...manifest.failureOutput);
    } else if (typeof manifest.failureOutput === "object") {
      list.push(manifest.failureOutput);
    } else {
      return { ok: false, message: "failureOutput 必须是对象或数组" };
    }
  }
  if (manifest.evidenceFiles !== undefined && manifest.evidenceFiles !== null) {
    if (!Array.isArray(manifest.evidenceFiles)) {
      return { ok: false, message: "evidenceFiles 必须是数组" };
    }
    list.push(...manifest.evidenceFiles);
  }
  if (list.length === 0) {
    return { ok: false, message: "缺少复现证据（failureOutput 或 evidenceFiles 至少提供一项）" };
  }
  return { ok: true, items: list };
}

function addError(errors, code, message, extra = {}) {
  errors.push({ code, message, ...extra });
}

/**
 * 派工前校验（prepare）
 */
export function prepareDispatch({ manifestPath, repoRoot, receiptOut } = {}) {
  const errors = [];
  const paths = preflightDispatchPaths(manifestPath, receiptOut, true);
  if (!paths.ok) return paths;
  const { manifestAbs, receiptAbs } = paths;
  const manifestDir = path.dirname(manifestAbs);
  const resolvedRepoRoot = repoRoot ? realpathSafe(path.resolve(repoRoot)) : resolveRepoRoot();

  if (!fs.existsSync(manifestAbs)) {
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      reasonCodes: [REASON_CODES.INVALID_MANIFEST_JSON],
      errors: [{ code: REASON_CODES.INVALID_MANIFEST_JSON, message: `单据文件不存在: ${manifestAbs}` }],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  const manifestRaw = fs.readFileSync(manifestAbs);
  const manifestSha256 = sha256Buffer(manifestRaw);
  let manifest;
  try {
    manifest = JSON.parse(manifestRaw.toString("utf8"));
  } catch (err) {
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      reasonCodes: [REASON_CODES.INVALID_MANIFEST_JSON],
      errors: [{ code: REASON_CODES.INVALID_MANIFEST_JSON, message: `单据 JSON 解析失败: ${err.message}` }],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      reasonCodes: [REASON_CODES.INVALID_MANIFEST_JSON],
      errors: [{ code: REASON_CODES.INVALID_MANIFEST_JSON, message: "单据根节点必须是 JSON 对象" }],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  // 1. 基础必填字段
  for (const field of ["taskId", "baselineHead", "reproCommand", "actual", "expected", "firstFailingPredicate"]) {
    if (typeof manifest[field] !== "string" || manifest[field].trim().length === 0) {
      addError(errors, REASON_CODES.MISSING_FIELD, `缺少必填字符串字段: ${field}`, { field });
    }
  }

  // 2. 核验 baselineHead 与当前 HEAD 一致
  const currentHead = getGitHead(resolvedRepoRoot);
  if (
    typeof manifest.baselineHead === "string" &&
    manifest.baselineHead.trim().length > 0 &&
    manifest.baselineHead.trim().toLowerCase() !== currentHead.toLowerCase()
  ) {
    addError(errors, REASON_CODES.HEAD_MISMATCH, `baselineHead(${manifest.baselineHead}) 与当前 HEAD(${currentHead}) 不一致`, {
      expectedHead: manifest.baselineHead,
      actualHead: currentHead,
    });
  }

  // 3. 核验复现证据文件存在与 SHA-256（先过滤路径再读）
  const evNorm = normalizeEvidenceList(manifest);
  if (!evNorm.ok) {
    addError(errors, REASON_CODES.MISSING_EVIDENCE, evNorm.message);
  } else {
    for (let idx = 0; idx < evNorm.items.length; idx++) {
      const ev = evNorm.items[idx];
      if (!ev || typeof ev !== "object") {
        addError(errors, REASON_CODES.MISSING_EVIDENCE, `证据项[${idx}] 必须是对象`);
        continue;
      }
      const pCheck = validateAndNormalizePath(ev.path, resolvedRepoRoot, {
        forWrite: false,
        allowExternalRoots: [manifestDir],
      });
      if (!pCheck.ok) {
        addError(errors, pCheck.code, `证据项[${idx}] 路径非法: ${pCheck.message}`, { index: idx });
        continue;
      }
      if (typeof ev.sha256 !== "string" || !SHA256_HEX_RE.test(ev.sha256.trim())) {
        addError(errors, REASON_CODES.INVALID_EVIDENCE_HASH, `证据项[${idx}] sha256 缺失或格式无效`, {
          path: pCheck.relPath,
        });
        continue;
      }
      if (!fs.existsSync(pCheck.absPath) || !fs.statSync(pCheck.absPath).isFile()) {
        addError(errors, REASON_CODES.EVIDENCE_NOT_FOUND, `证据文件不存在: ${ev.path}`, {
          path: pCheck.relPath,
        });
        continue;
      }
      const actualHash = sha256File(pCheck.absPath);
      if (actualHash.toLowerCase() !== ev.sha256.trim().toLowerCase()) {
        addError(
          errors,
          REASON_CODES.EVIDENCE_HASH_MISMATCH,
          `证据文件 SHA-256 不匹配（可能已过期）: ${ev.path}`,
          { path: pCheck.relPath, expected: ev.sha256.trim().toLowerCase(), actual: actualHash }
        );
      }
    }
  }

  // 4. 核验归属链 ownershipChain（未知归属返回 INVESTIGATE）
  let investigate = false;
  if (manifest.unknownOwnership === true || String(manifest.ownershipStatus || "").toLowerCase() === "unknown") {
    investigate = true;
    addError(errors, REASON_CODES.INVESTIGATE_OWNERSHIP_UNKNOWN, "归属未知，禁止发实现单，请先派只读调查");
  } else if (!Array.isArray(manifest.ownershipChain) || manifest.ownershipChain.length < 2) {
    investigate = true;
    addError(
      errors,
      REASON_CODES.INVESTIGATE_OWNERSHIP_UNKNOWN,
      "ownershipChain 缺失或不足（需包含入口→调用者→状态所有者），禁止发实现单"
    );
  } else {
    for (let idx = 0; idx < manifest.ownershipChain.length; idx++) {
      const node = manifest.ownershipChain[idx];
      if (!node || typeof node !== "object" || isUnknownMarker(node.path) || isUnknownMarker(node.symbol)) {
        investigate = true;
        addError(
          errors,
          REASON_CODES.INVESTIGATE_OWNERSHIP_UNKNOWN,
          `ownershipChain[${idx}] 路径或符号未知/缺失，禁止发实现单`,
          { index: idx }
        );
        continue;
      }
      const pCheck = validateAndNormalizePath(node.path, resolvedRepoRoot, { forWrite: false });
      if (!pCheck.ok) {
        addError(errors, pCheck.code, `ownershipChain[${idx}] 路径非法: ${pCheck.message}`, { index: idx });
        continue;
      }
      if (!fs.existsSync(pCheck.absPath) || !fs.statSync(pCheck.absPath).isFile()) {
        investigate = true;
        addError(errors, REASON_CODES.OWNERSHIP_FILE_NOT_FOUND, `ownershipChain[${idx}] 文件不存在: ${pCheck.relPath}`, {
          path: pCheck.relPath,
        });
        continue;
      }
      if (!verifySymbolInFile(pCheck.absPath, node.symbol)) {
        investigate = true;
        addError(
          errors,
          REASON_CODES.OWNERSHIP_SYMBOL_NOT_FOUND,
          `ownershipChain[${idx}] 符号 '${node.symbol}' 在 ${pCheck.relPath} 中未找到`,
          { path: pCheck.relPath, symbol: node.symbol }
        );
      }
    }
  }

  // 5. 核验 writeFiles（含 absent 调用点、Windows 大小写撞名、受保护脚本与敏感路径拦截）
  const normalizedWriteFiles = [];
  const writeMap = new Map(); // caseKey -> { relPath, rawPath }

  if (!Array.isArray(manifest.writeFiles) || manifest.writeFiles.length === 0) {
    addError(errors, REASON_CODES.MISSING_FIELD, "writeFiles 必须为非空数组");
  } else {
    for (let idx = 0; idx < manifest.writeFiles.length; idx++) {
      const wf = manifest.writeFiles[idx];
      if (!wf || typeof wf !== "object") {
        addError(errors, REASON_CODES.INVALID_FIELD, `writeFiles[${idx}] 必须是对象`);
        continue;
      }
      if (typeof wf.reason !== "string" || wf.reason.trim().length === 0) {
        addError(errors, REASON_CODES.MISSING_WRITE_REASON, `writeFiles[${idx}] 缺少非空 reason`, {
          path: wf.path,
        });
      }
      const pCheck = validateAndNormalizePath(wf.path, resolvedRepoRoot, { forWrite: true });
      if (!pCheck.ok) {
        addError(errors, pCheck.code, `writeFiles[${idx}] 路径非法: ${pCheck.message}`, {
          index: idx,
          path: wf.path,
        });
        continue;
      }

      const prev = writeMap.get(pCheck.caseKey);
      if (prev) {
        const isCaseOnlyDiff = prev.rawNorm !== toPosixSlashes(wf.path).replace(/^\.\//, "");
        addError(
          errors,
          isCaseOnlyDiff ? REASON_CODES.CASE_COLLISION : REASON_CODES.DUPLICATE_WRITE_FILE,
          `writeFiles 存在重复或 Windows 大小写撞名: ${prev.relPath} vs ${wf.path}`,
          { first: prev.relPath, second: wf.path }
        );
        continue;
      }
      writeMap.set(pCheck.caseKey, {
        relPath: pCheck.relPath,
        rawNorm: toPosixSlashes(wf.path).replace(/^\.\//, ""),
      });

      const state = wf.state ?? "existing";
      if (state !== "existing" && state !== "absent") {
        addError(errors, REASON_CODES.INVALID_FIELD, `writeFiles[${idx}].state 仅允许 'existing' 或 'absent'`);
        continue;
      }

      if (state === "existing") {
        if (!fs.existsSync(pCheck.absPath) || !fs.statSync(pCheck.absPath).isFile()) {
          addError(
            errors,
            REASON_CODES.WRITE_TARGET_NOT_FOUND,
            `writeFiles[${idx}] 标为 existing 但文件不存在: ${pCheck.relPath}`,
            { path: pCheck.relPath }
          );
        }
      } else {
        // state === "absent"
        const diskMatch = hasCaseCollisionOnDisk(pCheck.absPath);
        if (diskMatch !== null) {
          const requestedBase = path.basename(pCheck.absPath);
          const code =
            diskMatch !== requestedBase
              ? REASON_CODES.CASE_COLLISION
              : REASON_CODES.ABSENT_FILE_ALREADY_EXISTS;
          addError(
            errors,
            code,
            `writeFiles[${idx}] 标为 absent 但磁盘已存在同名/大小写冲突文件: ${diskMatch}`,
            { path: pCheck.relPath, existingName: diskMatch }
          );
        }
        if (
          !wf.callerRef ||
          typeof wf.callerRef !== "object" ||
          typeof wf.callerRef.path !== "string" ||
          typeof wf.callerRef.symbol !== "string" ||
          wf.callerRef.symbol.trim().length === 0
        ) {
          addError(
            errors,
            REASON_CODES.MISSING_CALLER_REF,
            `writeFiles[${idx}] 新增文件(absent)必须声明 callerRef { path, symbol }: ${pCheck.relPath}`,
            { path: pCheck.relPath }
          );
        } else {
          const callerCheck = validateAndNormalizePath(wf.callerRef.path, resolvedRepoRoot, {
            forWrite: false,
          });
          if (!callerCheck.ok) {
            addError(
              errors,
              callerCheck.code,
              `writeFiles[${idx}].callerRef 路径非法: ${callerCheck.message}`,
              { path: wf.callerRef.path }
            );
          } else if (!fs.existsSync(callerCheck.absPath) || !fs.statSync(callerCheck.absPath).isFile()) {
            addError(
              errors,
              REASON_CODES.CALLER_REF_NOT_FOUND,
              `writeFiles[${idx}].callerRef 文件不存在: ${callerCheck.relPath}`,
              { path: callerCheck.relPath }
            );
          } else if (!verifySymbolInFile(callerCheck.absPath, wf.callerRef.symbol)) {
            addError(
              errors,
              REASON_CODES.CALLER_REF_SYMBOL_NOT_FOUND,
              `writeFiles[${idx}].callerRef 符号 '${wf.callerRef.symbol}' 在 ${callerCheck.relPath} 中未找到`,
              { path: callerCheck.relPath, symbol: wf.callerRef.symbol }
            );
          }
        }
      }

      normalizedWriteFiles.push({
        path: pCheck.relPath,
        caseKey: pCheck.caseKey,
        state,
        reason: typeof wf.reason === "string" ? wf.reason.trim() : "",
      });
    }
  }

  // 6. 核验 readonlyDeps
  if (!Array.isArray(manifest.readonlyDeps)) {
    addError(errors, REASON_CODES.MISSING_FIELD, "readonlyDeps 必须为数组");
  } else {
    for (let idx = 0; idx < manifest.readonlyDeps.length; idx++) {
      const dep = manifest.readonlyDeps[idx];
      const depPath = typeof dep === "string" ? dep : dep?.path;
      const pCheck = validateAndNormalizePath(depPath, resolvedRepoRoot, { forWrite: false });
      if (!pCheck.ok) {
        addError(errors, pCheck.code, `readonlyDeps[${idx}] 路径非法: ${pCheck.message}`, { index: idx });
      }
    }
  }

  // 7. 核验 acceptanceCommands
  const accCheck = parseAcceptanceCommands(manifest.acceptanceCommands);
  if (!accCheck.ok) {
    addError(errors, REASON_CODES.MISSING_ACCEPTANCE_COMMANDS, accCheck.message);
  }

  // 8. 核验 parallelManifests 写集互斥（含 Windows 大小写撞名检测）
  const parallelClaims = [];
  if (manifest.parallelManifests !== undefined) {
    if (!Array.isArray(manifest.parallelManifests)) {
      addError(errors, REASON_CODES.INVALID_FIELD, "parallelManifests 必须为数组");
    } else {
      for (let idx = 0; idx < manifest.parallelManifests.length; idx++) {
        const pmRawPath = manifest.parallelManifests[idx];
        const pmCheck = validateAndNormalizePath(pmRawPath, resolvedRepoRoot, {
          forWrite: false,
          allowExternalRoots: [manifestDir],
        });
        if (!pmCheck.ok) {
          addError(errors, pmCheck.code, `parallelManifests[${idx}] 路径非法: ${pmCheck.message}`, {
            index: idx,
          });
          continue;
        }
        if (!fs.existsSync(pmCheck.absPath) || !fs.statSync(pmCheck.absPath).isFile()) {
          addError(
            errors,
            REASON_CODES.PARALLEL_MANIFEST_INVALID,
            `并行单据不存在: ${pmRawPath}`,
            { index: idx }
          );
          continue;
        }
        let pmJson;
        try {
          pmJson = JSON.parse(fs.readFileSync(pmCheck.absPath, "utf8"));
        } catch (err) {
          addError(
            errors,
            REASON_CODES.PARALLEL_MANIFEST_INVALID,
            `并行单据 JSON 解析失败(${pmRawPath}): ${err.message}`,
            { index: idx }
          );
          continue;
        }
        const pmTaskId = typeof pmJson?.taskId === "string" ? pmJson.taskId : `parallel-${idx}`;
        const pmWriteFiles = Array.isArray(pmJson?.writeFiles) ? pmJson.writeFiles : [];
        for (const pwf of pmWriteFiles) {
          const pwPath = typeof pwf === "string" ? pwf : pwf?.path;
          const pwCheck = validateAndNormalizePath(pwPath, resolvedRepoRoot, { forWrite: true });
          if (!pwCheck.ok) {
            addError(
              errors,
              REASON_CODES.PARALLEL_MANIFEST_INVALID,
              `并行单据 ${pmTaskId} 含非法写路径: ${pwCheck.message}`
            );
            continue;
          }
          if (writeMap.has(pwCheck.caseKey)) {
            const mine = writeMap.get(pwCheck.caseKey);
            const rawOther = toPosixSlashes(pwPath).replace(/^\.\//, "");
            const caseDiff = mine.rawNorm !== rawOther;
            addError(
              errors,
              caseDiff ? REASON_CODES.CASE_COLLISION : REASON_CODES.PARALLEL_WRITE_CONFLICT,
              `与并行单据 ${pmTaskId} 存在写集冲突${caseDiff ? "（Windows 大小写撞名）" : ""}: ${mine.relPath} vs ${pwPath}`,
              {
                parallelTaskId: pmTaskId,
                myPath: mine.relPath,
                otherPath: pwPath,
                caseInsensitiveCollision: caseDiff,
              }
            );
            if (caseDiff) {
              addError(
                errors,
                REASON_CODES.PARALLEL_WRITE_CONFLICT,
                `跨单据写集冲突(${pmTaskId}): ${mine.relPath}`,
                { parallelTaskId: pmTaskId, myPath: mine.relPath, otherPath: pwPath }
              );
            }
          }
          parallelClaims.push({
            taskId: pmTaskId,
            manifestPath: pmCheck.absPath,
            path: pwCheck.relPath,
            caseKey: pwCheck.caseKey,
          });
        }
      }
    }
  }

  if (errors.length > 0) {
    const reasonCodes = [...new Set(errors.map((e) => e.code))];
    return {
      ok: false,
      status: investigate ? "INVESTIGATE" : "FAIL",
      exitCode: investigate ? 2 : 1,
      taskId: typeof manifest.taskId === "string" ? manifest.taskId : null,
      reasonCodes,
      errors,
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  // 9. 采集工作树与索引基线快照（保留全部原有在途脏文件）
  const registeredPaths = [
    ...normalizedWriteFiles.map((w) => w.path),
    ...parallelClaims.map((c) => c.path),
  ];
  const baseline = captureGitBaseline(resolvedRepoRoot, registeredPaths);

  const receipt = {
    schemaVersion: 1,
    tool: "dispatch-check",
    boundaryNotice: BOUNDARY_NOTICE,
    taskId: manifest.taskId.trim(),
    createdAt: new Date().toISOString(),
    repoRoot: resolvedRepoRoot,
    baselineHead: currentHead,
    manifestPath: manifestAbs,
    manifestSha256,
    writeFiles: normalizedWriteFiles,
    parallelClaims,
    dirtyEntries: baseline.dirtyEntries,
    registeredSnapshots: baseline.registeredSnapshots,
  };

  fs.mkdirSync(path.dirname(receiptAbs), { recursive: true });
  fs.writeFileSync(receiptAbs, JSON.stringify(receipt, null, 2) + "\n", "utf8");

  return {
    ok: true,
    status: "OK",
    exitCode: 0,
    taskId: receipt.taskId,
    baselineHead: currentHead,
    manifestSha256,
    receiptPath: receiptAbs,
    writeFilesCount: normalizedWriteFiles.length,
    preservedDirtyCount: Object.keys(baseline.dirtyEntries).length,
    parallelClaimsCount: parallelClaims.length,
    reasonCodes: [REASON_CODES.OK],
    boundaryNotice: BOUNDARY_NOTICE,
  };
}

function entriesEqual(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.xy === b.xy &&
    (a.origPath ?? null) === (b.origPath ?? null) &&
    (a.renamedTo ?? null) === (b.renamedTo ?? null) &&
    (a.indexOid ?? null) === (b.indexOid ?? null) &&
    (a.worktreeSha256 ?? null) === (b.worktreeSha256 ?? null) &&
    a.exists === b.exists
  );
}

function classifyChangeKind(baseEntry, curEntry) {
  if (curEntry && (curEntry.origPath || curEntry.renamedTo || String(curEntry.xy).includes("R"))) {
    return "renamed_outside_whitelist";
  }
  if (!baseEntry && curEntry && curEntry.xy === "??") {
    return "untracked_outside_whitelist";
  }
  if (baseEntry && !curEntry) {
    return "dirty_state_altered_or_removed";
  }
  if (curEntry && curEntry.xy && curEntry.xy[0] !== " " && curEntry.xy[0] !== "?") {
    return "staged_outside_whitelist";
  }
  return "modified_outside_whitelist";
}

/**
 * 交付时比对（finish）
 */
export function finishDispatch({ manifestPath, repoRoot, receiptPath } = {}) {
  const paths = preflightDispatchPaths(manifestPath, receiptPath, false);
  if (!paths.ok) return paths;
  const { manifestAbs, receiptAbs } = paths;

  if (!fs.existsSync(receiptAbs)) {
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      reasonCodes: [REASON_CODES.RECEIPT_NOT_FOUND],
      errors: [{ code: REASON_CODES.RECEIPT_NOT_FOUND, message: `基线回执不存在: ${receiptAbs}，请先执行 prepare` }],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  let receipt;
  try {
    receipt = JSON.parse(fs.readFileSync(receiptAbs, "utf8"));
  } catch (err) {
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      reasonCodes: [REASON_CODES.RECEIPT_INVALID],
      errors: [{ code: REASON_CODES.RECEIPT_INVALID, message: `基线回执 JSON 解析失败: ${err.message}` }],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  if (!fs.existsSync(manifestAbs)) {
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      reasonCodes: [REASON_CODES.MANIFEST_TAMPERED],
      errors: [{ code: REASON_CODES.MANIFEST_TAMPERED, message: `单据文件不存在: ${manifestAbs}` }],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  const currentManifestSha = sha256File(manifestAbs);
  if (currentManifestSha !== receipt.manifestSha256) {
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      taskId: receipt.taskId ?? null,
      reasonCodes: [REASON_CODES.MANIFEST_TAMPERED],
      errors: [
        {
          code: REASON_CODES.MANIFEST_TAMPERED,
          message: "单据 SHA-256 与 prepare 基线回执不一致（扩写须附新证据重新执行 prepare）",
          expectedSha256: receipt.manifestSha256,
          actualSha256: currentManifestSha,
        },
      ],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  const resolvedRepoRoot = repoRoot
    ? realpathSafe(path.resolve(repoRoot))
    : receipt.repoRoot
      ? realpathSafe(path.resolve(receipt.repoRoot))
      : resolveRepoRoot();

  const currentHead = getGitHead(resolvedRepoRoot);
  if (receipt.baselineHead && currentHead.toLowerCase() !== receipt.baselineHead.toLowerCase()) {
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      taskId: receipt.taskId ?? null,
      reasonCodes: [REASON_CODES.HEAD_CHANGED],
      errors: [
        {
          code: REASON_CODES.HEAD_CHANGED,
          message: `仓库 HEAD 已从 ${receipt.baselineHead} 变更为 ${currentHead}`,
        },
      ],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  const writeSet = new Set((receipt.writeFiles || []).map((w) => w.caseKey));
  const parallelMap = new Map();
  for (const claim of receipt.parallelClaims || []) {
    parallelMap.set(claim.caseKey, claim);
  }

  // 若回执文件恰好位于仓内，避免将其误报为越界未跟踪文件
  let receiptRepoKey = null;
  if (isInsideRoot(realpathSafe(receiptAbs), resolvedRepoRoot)) {
    receiptRepoKey = toCaseKey(path.relative(resolvedRepoRoot, realpathSafe(receiptAbs)));
  }

  const registeredPaths = [
    ...(receipt.writeFiles || []).map((w) => w.path),
    ...(receipt.parallelClaims || []).map((c) => c.path),
  ];
  const current = captureGitBaseline(resolvedRepoRoot, registeredPaths);
  const baseDirty = receipt.dirtyEntries || {};
  const curDirty = current.dirtyEntries || {};

  const allKeys = new Set([...Object.keys(baseDirty), ...Object.keys(curDirty)]);

  const ownedChanges = [];
  const preservedDirty = [];
  const claimedByParallel = [];
  const unownedChanges = [];

  for (const key of allKeys) {
    if (receiptRepoKey && key === receiptRepoKey) continue;
    const baseEntry = baseDirty[key] ?? null;
    const curEntry = curDirty[key] ?? null;

    if (entriesEqual(baseEntry, curEntry)) {
      preservedDirty.push({
        path: curEntry.path,
        xy: curEntry.xy,
      });
      continue;
    }

    const displayPath = curEntry?.path ?? baseEntry?.path ?? key;
    if (writeSet.has(key)) {
      ownedChanges.push({
        path: displayPath,
        xy: curEntry?.xy ?? "clean",
        origPath: curEntry?.origPath ?? null,
      });
    } else if (parallelMap.has(key)) {
      const claim = parallelMap.get(key);
      claimedByParallel.push({
        path: displayPath,
        xy: curEntry?.xy ?? "clean",
        claimedByTaskId: claim.taskId,
      });
    } else {
      unownedChanges.push({
        path: displayPath,
        xy: curEntry?.xy ?? "removed",
        origPath: curEntry?.origPath ?? baseEntry?.origPath ?? null,
        kind: classifyChangeKind(baseEntry, curEntry),
      });
    }
  }

  if (unownedChanges.length > 0) {
    const subCodes = new Set([REASON_CODES.UNOWNED_CHANGES]);
    for (const u of unownedChanges) {
      if (u.kind === "untracked_outside_whitelist") subCodes.add(REASON_CODES.UNTRACKED_OUTSIDE_WHITELIST);
      if (u.kind === "renamed_outside_whitelist") subCodes.add(REASON_CODES.RENAME_OUTSIDE_WHITELIST);
    }
    return {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      taskId: receipt.taskId ?? null,
      reasonCodes: [...subCodes],
      ownedChanges,
      preservedDirty,
      claimedByParallel,
      unownedChanges,
      errors: [
        {
          code: REASON_CODES.UNOWNED_CHANGES,
          message: `检测到 ${unownedChanges.length} 处白名单外待归属改动（禁止自动回滚，请人工核查归属）`,
        },
      ],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  return {
    ok: true,
    status: "OK",
    exitCode: 0,
    taskId: receipt.taskId ?? null,
    reasonCodes: [REASON_CODES.OK],
    ownedChanges,
    preservedDirty,
    claimedByParallel,
    unownedChanges: [],
    boundaryNotice: BOUNDARY_NOTICE,
  };
}

const PREPARE_HELP_POINTS = [
  "prepare 要点:",
  "  - 退出码 0: 仅表示已签发基线回执，不代表任务完成或上线。",
  "  - INVESTIGATE(退出码 2): 归属未确定（如 ownershipChain 缺失/不足或节点未知），或合法归属路径下的文件/符号不存在；请先只读调查，同单其他错误仍保留。",
  "  - FAIL(退出码 1): 单独的 callerRef 或写入目标错误、非法路径等；不触发归属调查。",
];

const WRITE_SET_FAIL_HINTS = Object.freeze({
  [REASON_CODES.WRITE_TARGET_NOT_FOUND]: "writeFiles 目标不存在，请核对路径或 state。",
  [REASON_CODES.MISSING_CALLER_REF]: "absent 新增文件须声明 callerRef { path, symbol }。",
  [REASON_CODES.CALLER_REF_NOT_FOUND]: "callerRef 文件不存在，请核对调用点路径。",
  [REASON_CODES.CALLER_REF_SYMBOL_NOT_FOUND]: "callerRef 符号未在文件中找到，请核对符号名。",
});

function buildPrepareStderrHints(result) {
  if (!result || result.ok) return [];
  const codes = Array.isArray(result.reasonCodes) ? result.reasonCodes : [];
  if (result.status === "INVESTIGATE") {
    return ["[dispatch-check] 提示: 请先只读调查，同单其他错误原因仍保留。"];
  }
  if (codes.length > 0 && codes.every((code) => WRITE_SET_FAIL_HINTS[code])) {
    return codes.map((code) => `[dispatch-check] 提示: ${WRITE_SET_FAIL_HINTS[code]}`);
  }
  return [];
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  const subcommand = args[0];
  const opts = { subcommand };
  for (let i = 1; i < args.length; i++) {
    const tok = args[i];
    if (tok === "--manifest" && args[i + 1]) {
      opts.manifestPath = args[++i];
    } else if (tok === "--repo-root" && args[i + 1]) {
      opts.repoRoot = args[++i];
    } else if ((tok === "--receipt-out" || tok === "--receipt") && args[i + 1]) {
      opts.receiptPath = args[++i];
    } else if (tok === "--help" || tok === "-h") {
      opts.help = true;
    } else {
      opts.unknownArg = tok;
    }
  }
  return opts;
}

function runCli(argv = process.argv) {
  const opts = parseCliArgs(argv);
  if (opts.help || !opts.subcommand) {
    const helpLines = [
      "用法:",
      "  node scripts/guard/dispatch-check.mjs prepare --manifest <单据路径> [--repo-root <路径>] [--receipt-out <路径>]",
      "  node scripts/guard/dispatch-check.mjs finish  --manifest <单据路径> [--repo-root <路径>] [--receipt <路径>]",
      "",
      BOUNDARY_NOTICE,
    ];
    if (opts.subcommand === "prepare") {
      helpLines.push("", ...PREPARE_HELP_POINTS);
    }
    console.log(helpLines.join("\n"));
    process.exit(opts.help ? 0 : 1);
  }

  if (opts.unknownArg) {
    const out = {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      reasonCodes: [REASON_CODES.INVALID_ARGS],
      errors: [{ code: REASON_CODES.INVALID_ARGS, message: `未知参数: ${opts.unknownArg}` }],
      boundaryNotice: BOUNDARY_NOTICE,
    };
    console.log(JSON.stringify(out, null, 2));
    console.error(`[dispatch-check] FAIL (${out.reasonCodes.join(",")})`);
    process.exit(1);
  }

  let result;
  if (opts.subcommand === "prepare") {
    result = prepareDispatch({
      manifestPath: opts.manifestPath,
      repoRoot: opts.repoRoot,
      receiptOut: opts.receiptPath,
    });
  } else if (opts.subcommand === "finish") {
    result = finishDispatch({
      manifestPath: opts.manifestPath,
      repoRoot: opts.repoRoot,
      receiptPath: opts.receiptPath,
    });
  } else {
    result = {
      ok: false,
      status: "FAIL",
      exitCode: 1,
      reasonCodes: [REASON_CODES.INVALID_ARGS],
      errors: [{ code: REASON_CODES.INVALID_ARGS, message: `不支持的子命令: ${opts.subcommand}` }],
      boundaryNotice: BOUNDARY_NOTICE,
    };
  }

  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    console.error(`[dispatch-check] ${result.status} (${(result.reasonCodes || []).join(",")})`);
  }
  if (opts.subcommand === "prepare") {
    for (const hint of buildPrepareStderrHints(result)) {
      console.error(hint);
    }
  }
  process.exit(result.exitCode ?? (result.ok ? 0 : 1));
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runCli(process.argv);
}
