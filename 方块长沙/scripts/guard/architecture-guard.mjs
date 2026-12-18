import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, "../..");

export const ARCHITECTURE_LAYERS = Object.freeze([
  Object.freeze({ name: "core", rank: 1, dir: "src/core" }),
  Object.freeze({ name: "render", rank: 2, dir: "src/render" }),
  Object.freeze({ name: "world", rank: 3, dir: "src/world" }),
  Object.freeze({ name: "gameplay", rank: 4, dir: "src/gameplay" }),
  Object.freeze({ name: "app", rank: 5, dir: "src/app" }),
]);

export const LAYER_BY_NAME = Object.freeze(
  Object.fromEntries(ARCHITECTURE_LAYERS.map((layer) => [layer.name, layer]))
);

export const VALID_CHUNK_PRIORITIES = Object.freeze([
  "underfoot",
  "explicit",
  "near",
  "visible",
  "prefetch",
]);

export const POINT_LIGHT_BASELINE_MAX = 0;

const CORE_DOM_GLOBAL_REGEX =
  /(?<![.$\w])(window|document|navigator|localStorage|sessionStorage|HTMLElement|HTMLCanvasElement|CanvasRenderingContext2D|WebGLRenderingContext|WebGL2RenderingContext|requestAnimationFrame|cancelAnimationFrame|MutationObserver|ResizeObserver|IntersectionObserver|customElements|matchMedia|DOMParser|AudioContext|webkitAudioContext)\b(?!\s*:)/g;

const CORE_GLOBALTHIS_DOM_REGEX =
  /\bglobalThis\s*\.\s*(window|document|navigator|localStorage|sessionStorage|requestAnimationFrame|cancelAnimationFrame|HTMLElement|HTMLCanvasElement)\b/g;

const POINT_LIGHT_NEW_REGEX = /\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)*PointLight\b/g;
const POINT_LIGHT_REFLECT_REGEX =
  /\bReflect\s*\.\s*construct\s*\(\s*(?:[A-Za-z_$][\w$]*\s*\.\s*)*PointLight\b/g;

const PINNED_LITERAL_REGEX = /(['"`])pinned\1/g;
const CHUNK_FILE_HINT_REGEX = /(?:^|\/)(?:[^/]*(?:chunk|stream|pipeline|world)[^/]*)\.mjs$/i;
const CHUNK_LINE_CONTEXT_REGEX =
  /\b(?:priority|rank|reprioritize|requestChunk|chunkPipeline|neighborPriority|createChunkPipeline|createBudgetedChunkStreaming)\b|\breturn\s+['"`]pinned['"`]/i;
const CHUNK_CONTENT_HINT_REGEX =
  /\b(?:createChunkPipeline|reprioritize|neighborPriority|underfoot|prefetch)\b/;

const FS_LINK_MEMBER_REGEX = /\b(?:fs|fsPromises|promises)\s*\.\s*(link|linkSync)\s*\(/g;
const FS_NAMED_IMPORT_REGEX =
  /\bimport\s*\{([^}]+)\}\s*from\s*['"](?:node:)?fs(?:\/promises)?['"]/g;

function normalizeRelPath(p) {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLine(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return hi + 1;
}

function isRegexStartContext(prevNonSpaceChar, prevWord) {
  if (!prevNonSpaceChar) return true;
  if ("(,=:[!&|?{};~+-*%^<>".includes(prevNonSpaceChar)) return true;
  if (
    prevWord === "return" ||
    prevWord === "case" ||
    prevWord === "throw" ||
    prevWord === "typeof" ||
    prevWord === "void" ||
    prevWord === "delete" ||
    prevWord === "in" ||
    prevWord === "of" ||
    prevWord === "instanceof" ||
    prevWord === "new" ||
    prevWord === "else" ||
    prevWord === "do" ||
    prevWord === "yield" ||
    prevWord === "await"
  ) {
    return true;
  }
  return false;
}

/**
 * Masks JS comments (and optionally string literal contents) with spaces while
 * preserving all newline characters so character offsets map to exact 1-based line numbers.
 */
export function maskSource(source, { maskStrings = false } = {}) {
  const len = source.length;
  const out = new Array(len);
  let i = 0;
  let prevNonSpaceChar = "";
  let prevWord = "";
  const templateBraceDepths = [];

  const recordTokenChar = (ch) => {
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") return;
    prevNonSpaceChar = ch;
    if (!/[A-Za-z0-9_$]/.test(ch)) {
      prevWord = "";
    }
  };

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : "";

    // Line comment
    if (ch === "/" && next === "/") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      while (i < len && source[i] !== "\n") {
        out[i] = " ";
        i++;
      }
      continue;
    }

    // Block comment
    if (ch === "/" && next === "*") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      while (i < len) {
        if (source[i] === "*" && i + 1 < len && source[i + 1] === "/") {
          out[i] = " ";
          out[i + 1] = " ";
          i += 2;
          break;
        }
        out[i] = source[i] === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out[i] = maskStrings ? " " : ch;
      i++;
      while (i < len) {
        const c = source[i];
        if (c === "\\") {
          out[i] = maskStrings ? " " : c;
          if (i + 1 < len) {
            out[i + 1] = source[i + 1] === "\n" ? "\n" : maskStrings ? " " : source[i + 1];
            i += 2;
          } else {
            i++;
          }
          continue;
        }
        if (c === quote) {
          out[i] = maskStrings ? " " : c;
          i++;
          break;
        }
        out[i] = c === "\n" ? "\n" : maskStrings ? " " : c;
        i++;
      }
      prevNonSpaceChar = quote;
      prevWord = "";
      continue;
    }

    // Template literal
    if (ch === "`") {
      out[i] = maskStrings ? " " : "`";
      i++;
      while (i < len) {
        const c = source[i];
        if (c === "\\") {
          out[i] = maskStrings ? " " : c;
          if (i + 1 < len) {
            out[i + 1] = source[i + 1] === "\n" ? "\n" : maskStrings ? " " : source[i + 1];
            i += 2;
          } else {
            i++;
          }
          continue;
        }
        if (c === "$" && i + 1 < len && source[i + 1] === "{") {
          out[i] = maskStrings ? " " : "$";
          out[i + 1] = maskStrings ? " " : "{";
          i += 2;
          templateBraceDepths.push(0);
          prevNonSpaceChar = "{";
          prevWord = "";
          break;
        }
        if (c === "`") {
          out[i] = maskStrings ? " " : "`";
          i++;
          prevNonSpaceChar = "`";
          prevWord = "";
          break;
        }
        out[i] = c === "\n" ? "\n" : maskStrings ? " " : c;
        i++;
      }
      continue;
    }

    // Resume template literal after closing `}` of `${...}`
    if (ch === "}" && templateBraceDepths.length > 0) {
      const top = templateBraceDepths[templateBraceDepths.length - 1];
      if (top === 0) {
        templateBraceDepths.pop();
        out[i] = maskStrings ? " " : "}";
        i++;
        while (i < len) {
          const c = source[i];
          if (c === "\\") {
            out[i] = maskStrings ? " " : c;
            if (i + 1 < len) {
              out[i + 1] = source[i + 1] === "\n" ? "\n" : maskStrings ? " " : source[i + 1];
              i += 2;
            } else {
              i++;
            }
            continue;
          }
          if (c === "$" && i + 1 < len && source[i + 1] === "{") {
            out[i] = maskStrings ? " " : "$";
            out[i + 1] = maskStrings ? " " : "{";
            i += 2;
            templateBraceDepths.push(0);
            prevNonSpaceChar = "{";
            prevWord = "";
            break;
          }
          if (c === "`") {
            out[i] = maskStrings ? " " : "`";
            i++;
            prevNonSpaceChar = "`";
            prevWord = "";
            break;
          }
          out[i] = c === "\n" ? "\n" : maskStrings ? " " : c;
          i++;
        }
        continue;
      } else {
        templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
      }
    } else if (ch === "{" && templateBraceDepths.length > 0) {
      templateBraceDepths[templateBraceDepths.length - 1] += 1;
    }

    // Regex literal heuristic (prevents `/...\/\/.../` from looking like `//` comment)
    if (ch === "/" && next !== "/" && next !== "*" && isRegexStartContext(prevNonSpaceChar, prevWord)) {
      out[i] = maskStrings ? " " : "/";
      i++;
      let inClass = false;
      while (i < len) {
        const c = source[i];
        if (c === "\n") {
          out[i] = "\n";
          i++;
          break;
        }
        if (c === "\\") {
          out[i] = maskStrings ? " " : c;
          if (i + 1 < len) {
            out[i + 1] = source[i + 1] === "\n" ? "\n" : maskStrings ? " " : source[i + 1];
            i += 2;
          } else {
            i++;
          }
          continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) {
          out[i] = maskStrings ? " " : "/";
          i++;
          while (i < len && /[a-z]/i.test(source[i])) {
            out[i] = maskStrings ? " " : source[i];
            i++;
          }
          break;
        }
        out[i] = maskStrings ? " " : c;
        i++;
      }
      prevNonSpaceChar = "/";
      prevWord = "";
      continue;
    }

    // Track identifier words for regex heuristic
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < len && /[A-Za-z0-9_$]/.test(source[i])) {
        out[i] = source[i];
        i++;
      }
      prevWord = source.slice(start, i);
      prevNonSpaceChar = source[i - 1];
      continue;
    }

    out[i] = ch;
    recordTokenChar(ch);
    i++;
  }

  return out.join("");
}

/**
 * Extracts static import/export-from and dynamic import() specifiers with 1-based line numbers.
 */
export function extractModuleSpecifiers(source) {
  const clean = maskSource(source, { maskStrings: false });
  const lineStarts = buildLineStarts(clean);
  const specifiers = [];
  const seen = new Set();

  const record = (specifier, offset, kind) => {
    const line = offsetToLine(lineStarts, offset);
    const key = `${kind}:${line}:${specifier}`;
    if (seen.has(key)) return;
    seen.add(key);
    specifiers.push({ specifier, line, kind });
  };

  // 1. Bare side-effect import: import './foo.mjs'
  const sideEffectImportRe = /(?:^|[;\n}])\s*import\s*(['"])([^'"\n]+)\1/g;
  for (const m of clean.matchAll(sideEffectImportRe)) {
    const specOffset = m.index + m[0].lastIndexOf(m[2]);
    record(m[2], specOffset, "static-import");
  }

  // 2. Static import with bindings: import a, { b as c } from './foo.mjs'
  const boundImportRe =
    /(?:^|[;\n}])\s*import\s+(?:type\s+)?(?:[\w$*,\s{}]+?)\s+from\s*(['"])([^'"\n]+)\1/g;
  for (const m of clean.matchAll(boundImportRe)) {
    const specOffset = m.index + m[0].lastIndexOf(m[2]);
    record(m[2], specOffset, "static-import");
  }

  // 3. Static re-export: export { a } from './foo.mjs' / export * from './foo.mjs'
  const reExportRe =
    /(?:^|[;\n}])\s*export\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s*(['"])([^'"\n]+)\1/g;
  for (const m of clean.matchAll(reExportRe)) {
    const specOffset = m.index + m[0].lastIndexOf(m[2]);
    record(m[2], specOffset, "static-export");
  }

  // 4. Dynamic import('...') / import("...") / import(`...`)
  const dynamicImportRe = /(?<![.\w$])import\s*\(\s*(['"`])([^'"`\n$]+)\1\s*\)/g;
  for (const m of clean.matchAll(dynamicImportRe)) {
    const specOffset = m.index + m[0].lastIndexOf(m[2]);
    record(m[2], specOffset, "dynamic-import");
  }

  specifiers.sort((a, b) => a.line - b.line || a.specifier.localeCompare(b.specifier));
  return specifiers;
}

export function getLayerForRelPath(relPath) {
  const norm = normalizeRelPath(relPath);
  for (const layer of ARCHITECTURE_LAYERS) {
    if (norm.startsWith(`${layer.dir}/`)) {
      return layer;
    }
  }
  return null;
}

function collectMjsFiles(dirAbs, rootDir, out = []) {
  if (!fs.existsSync(dirAbs)) return out;
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      collectMjsFiles(full, rootDir, out);
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      out.push({
        absPath: full,
        relPath: normalizeRelPath(path.relative(rootDir, full)),
      });
    }
  }
  return out;
}

function resolveRelativeSpecifier(fromAbsPath, specifier, rootDir) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
    return null;
  }
  const cleanSpec = specifier.split(/[?#]/)[0];
  const baseTarget = path.resolve(path.dirname(fromAbsPath), cleanSpec);
  const candidates = [
    baseTarget,
    `${baseTarget}.mjs`,
    `${baseTarget}.js`,
    path.join(baseTarget, "index.mjs"),
    path.join(baseTarget, "index.js"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return normalizeRelPath(path.relative(rootDir, candidate));
      }
    } catch {
      // ignore fs errors on non-existent probe paths
    }
  }
  return normalizeRelPath(path.relative(rootDir, baseTarget));
}

function isThreeSpecifier(specifier) {
  return (
    specifier === "three" ||
    specifier.startsWith("three/") ||
    /(?:^|\/)three(?:\.module)?(?:\.min)?\.(?:mjs|js|cjs)$/i.test(specifier)
  );
}

function detectLayerCycles(layeredNodes, adjacency) {
  const color = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
  const stack = [];
  const stackIndex = new Map();
  const seenCycleKeys = new Set();
  const cycles = [];

  const sortedNodes = [...layeredNodes].sort();

  function dfs(u) {
    color.set(u, 1);
    stackIndex.set(u, stack.length);
    stack.push(u);

    const edges = adjacency.get(u) ?? [];
    for (const edge of edges) {
      const v = edge.target;
      if (!layeredNodes.has(v)) continue;
      const vColor = color.get(v) ?? 0;
      if (vColor === 0) {
        dfs(v);
      } else if (vColor === 1) {
        const startIdx = stackIndex.get(v);
        const loopNodes = stack.slice(startIdx);
        // Canonicalize cycle rotation to avoid duplicate reports for the same cycle
        let minIdx = 0;
        for (let i = 1; i < loopNodes.length; i++) {
          if (loopNodes[i] < loopNodes[minIdx]) minIdx = i;
        }
        const canonical = [...loopNodes.slice(minIdx), ...loopNodes.slice(0, minIdx)];
        const cycleKey = canonical.join(" -> ");
        if (!seenCycleKeys.has(cycleKey)) {
          seenCycleKeys.add(cycleKey);
          cycles.push({
            file: u,
            line: edge.line,
            chain: [...loopNodes, v],
          });
        }
      }
    }

    stack.pop();
    stackIndex.delete(u);
    color.set(u, 2);
  }

  for (const node of sortedNodes) {
    if ((color.get(node) ?? 0) === 0) {
      dfs(node);
    }
  }

  return cycles;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function checkBuildHardlinks(rootDir, buildHardlinkMode) {
  const findings = [];
  if (buildHardlinkMode === "off") return findings;

  const buildAbs = path.join(rootDir, "scripts", "build.mjs");
  if (!fs.existsSync(buildAbs)) return findings;

  const source = fs.readFileSync(buildAbs, "utf8");
  const commentFree = maskSource(source, { maskStrings: false });
  const masked = maskSource(source, { maskStrings: true });
  const lineStarts = buildLineStarts(source);
  const relPath = "scripts/build.mjs";
  const seenLines = new Set();

  const recordFinding = (line, callExpr) => {
    const key = `${line}:${callExpr}`;
    if (seenLines.has(key)) return;
    seenLines.add(key);
    findings.push({
      rule: "A4-build-hardlink",
      severity: buildHardlinkMode === "error" ? "error" : "warning",
      file: relPath,
      line,
      message: `检测到硬链接调用 \`${callExpr}\`，构建产物应与源码目录物理隔离（优先使用 cp 替代硬链接）`,
    });
  };

  // 1. Direct fs.link(...) / fs.linkSync(...) / fsPromises.link(...)
  for (const m of masked.matchAll(FS_LINK_MEMBER_REGEX)) {
    const line = offsetToLine(lineStarts, m.index);
    recordFinding(line, m[0].replace(/\s*\($/, "()"));
  }

  // 2. Named import `import { link, linkSync as ... } from 'node:fs/promises'`
  const importedLinkAliases = new Set();
  for (const m of commentFree.matchAll(FS_NAMED_IMPORT_REGEX)) {
    const specList = m[1].split(",");
    for (const rawItem of specList) {
      const item = rawItem.trim();
      if (!item) continue;
      const aliasMatch = /^(link|linkSync)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(item);
      if (aliasMatch) {
        importedLinkAliases.add(aliasMatch[2] || aliasMatch[1]);
      }
    }
  }

  for (const alias of importedLinkAliases) {
    const callRe = new RegExp(`(?<![.$\\w])${escapeRegExp(alias)}\\s*\\(`, "g");
    for (const m of masked.matchAll(callRe)) {
      const line = offsetToLine(lineStarts, m.index);
      recordFinding(line, `${alias}()`);
    }
  }

  findings.sort((a, b) => a.line - b.line || a.message.localeCompare(b.message));
  return findings;
}

/**
 * Runs all static architecture guard rules (A1-A4) against `rootDir`.
 *
 * @param {object} [options]
 * @param {string} [options.rootDir] Project directory containing `src/` and `scripts/` (defaults to `方块长沙/`).
 * @param {number} [options.maxPointLights=0] Baseline maximum allowed `new PointLight` count across `src/`.
 * @param {'warn'|'error'|'off'} [options.buildHardlinkMode='warn'] Rule A4 severity mode.
 * @param {boolean} [options.strictBuildIsolation=false] Convenience switch; when true, forces A4 to 'error'.
 */
export function runArchitectureGuard({
  rootDir = DEFAULT_PROJECT_ROOT,
  maxPointLights = POINT_LIGHT_BASELINE_MAX,
  buildHardlinkMode = "warn",
  strictBuildIsolation = false,
} = {}) {
  const startMs = Date.now();
  const resolvedRoot = path.resolve(rootDir);
  const effectiveBuildHardlinkMode = strictBuildIsolation ? "error" : buildHardlinkMode;

  if (!["warn", "error", "off"].includes(effectiveBuildHardlinkMode)) {
    throw new RangeError(`Invalid buildHardlinkMode: ${effectiveBuildHardlinkMode}`);
  }
  if (!Number.isSafeInteger(maxPointLights) || maxPointLights < 0) {
    throw new RangeError(`Invalid maxPointLights: ${maxPointLights}`);
  }

  const violations = [];
  const warnings = [];
  const srcDir = path.join(resolvedRoot, "src");
  const srcFiles = collectMjsFiles(srcDir, resolvedRoot);

  const layeredNodes = new Set();
  const adjacency = new Map();
  const pointLightHits = [];
  let layeredFileCount = 0;

  for (const file of srcFiles) {
    const source = fs.readFileSync(file.absPath, "utf8");
    const lineStarts = buildLineStarts(source);
    const commentFree = maskSource(source, { maskStrings: false });
    const masked = maskSource(source, { maskStrings: true });
    const lines = commentFree.split("\n");
    const layer = getLayerForRelPath(file.relPath);

    // === Rule A1: Layered unidirectional dependencies, core purity, and cycle detection ===
    if (layer) {
      layeredFileCount += 1;
      layeredNodes.add(file.relPath);
      const specifiers = extractModuleSpecifiers(source);
      const edges = [];

      for (const spec of specifiers) {
        // Core layer must never import three
        if (layer.name === "core" && isThreeSpecifier(spec.specifier)) {
          violations.push({
            rule: "A1-core-forbidden-import",
            severity: "error",
            file: file.relPath,
            line: spec.line,
            message: `src/core/ (L1) 禁止导入 Three.js（检测到 "${spec.specifier}"）`,
          });
        }

        const targetRel = resolveRelativeSpecifier(file.absPath, spec.specifier, resolvedRoot);
        if (!targetRel) continue;

        const targetLayer = getLayerForRelPath(targetRel);
        if (targetLayer) {
          edges.push({ target: targetRel, line: spec.line });
          if (layer.rank < targetLayer.rank) {
            violations.push({
              rule: "A1-layer-direction",
              severity: "error",
              file: file.relPath,
              line: spec.line,
              message: `禁止下层导入上层：${layer.name}(L${layer.rank}) -> ${targetLayer.name}(L${targetLayer.rank})（导入 "${spec.specifier}" -> ${targetRel}）`,
            });
          }
        }
      }

      adjacency.set(file.relPath, edges);

      // Core layer must never access DOM / browser globals
      if (layer.name === "core") {
        const seenDomLines = new Set();
        for (const m of masked.matchAll(CORE_DOM_GLOBAL_REGEX)) {
          const line = offsetToLine(lineStarts, m.index);
          const key = `${line}:${m[1]}`;
          if (seenDomLines.has(key)) continue;
          seenDomLines.add(key);
          violations.push({
            rule: "A1-core-dom-api",
            severity: "error",
            file: file.relPath,
            line,
            message: `src/core/ (L1) 禁止访问 DOM/浏览器全局 API \`${m[1]}\``,
          });
        }
        for (const m of masked.matchAll(CORE_GLOBALTHIS_DOM_REGEX)) {
          const line = offsetToLine(lineStarts, m.index);
          const key = `${line}:globalThis.${m[1]}`;
          if (seenDomLines.has(key)) continue;
          seenDomLines.add(key);
          violations.push({
            rule: "A1-core-dom-api",
            severity: "error",
            file: file.relPath,
            line,
            message: `src/core/ (L1) 禁止访问 DOM/浏览器全局 API \`globalThis.${m[1]}\``,
          });
        }
      }
    }

    // === Rule A2: Zero new PointLight redline ===
    for (const m of masked.matchAll(POINT_LIGHT_NEW_REGEX)) {
      pointLightHits.push({
        file: file.relPath,
        line: offsetToLine(lineStarts, m.index),
        expr: m[0].trim(),
      });
    }
    for (const m of masked.matchAll(POINT_LIGHT_REFLECT_REGEX)) {
      pointLightHits.push({
        file: file.relPath,
        line: offsetToLine(lineStarts, m.index),
        expr: m[0].trim(),
      });
    }

    // === Rule A3: Illegal 'pinned' chunk pipeline priority ===
    const isChunkRelatedFile =
      CHUNK_FILE_HINT_REGEX.test(file.relPath) || CHUNK_CONTENT_HINT_REGEX.test(commentFree);
    for (const m of commentFree.matchAll(PINNED_LITERAL_REGEX)) {
      const line = offsetToLine(lineStarts, m.index);
      const lineText = lines[line - 1] ?? "";
      if (isChunkRelatedFile || CHUNK_LINE_CONTEXT_REGEX.test(lineText)) {
        violations.push({
          rule: "A3-illegal-chunk-priority",
          severity: "error",
          file: file.relPath,
          line,
          message: `禁止将非法值 'pinned' 用作 chunk pipeline 优先级（合法枚举：${VALID_CHUNK_PRIORITIES.join(", ")}）`,
        });
      }
    }
  }

  // Rule A1: Cycle detection across layered modules
  const cycles = detectLayerCycles(layeredNodes, adjacency);
  for (const cycle of cycles) {
    violations.push({
      rule: "A1-layer-cycle",
      severity: "error",
      file: cycle.file,
      line: cycle.line,
      message: `禁止分层模块间循环依赖：${cycle.chain.join(" -> ")}`,
    });
  }

  // Rule A2: Enforce PointLight baseline upper bound
  if (pointLightHits.length > maxPointLights) {
    const excessHits = maxPointLights === 0 ? pointLightHits : pointLightHits.slice(maxPointLights);
    for (const hit of excessHits) {
      violations.push({
        rule: "A2-point-light-redline",
        severity: "error",
        file: hit.file,
        line: hit.line,
        message: `命中 0 新增 PointLight 红线（检测到 \`${hit.expr}\`，当前总数 ${pointLightHits.length} 超过基线上限 ${maxPointLights}）`,
      });
    }
  }

  // Rule A4: Build isolation guard (scripts/build.mjs hardlink check)
  const buildHardlinkFindings = checkBuildHardlinks(resolvedRoot, effectiveBuildHardlinkMode);
  for (const finding of buildHardlinkFindings) {
    if (finding.severity === "error") {
      violations.push(finding);
    } else {
      warnings.push(finding);
    }
  }

  const tookMs = Date.now() - startMs;
  return {
    ok: violations.length === 0,
    rootDir: resolvedRoot,
    checkedFiles: srcFiles.length,
    layeredFiles: layeredFileCount,
    pointLightCount: pointLightHits.length,
    pointLightBaselineMax: maxPointLights,
    buildHardlinkMode: effectiveBuildHardlinkMode,
    violations,
    warnings,
    tookMs,
  };
}

function parseCliArgs(argv) {
  let rootDir = DEFAULT_PROJECT_ROOT;
  let buildHardlinkMode = "warn";
  let strictBuildIsolation = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root" && i + 1 < argv.length) {
      rootDir = path.resolve(argv[++i]);
    } else if (arg === "--strict-build-isolation") {
      strictBuildIsolation = true;
    } else if (arg === "--no-build-hardlink-check") {
      buildHardlinkMode = "off";
    } else if (arg.startsWith("--build-hardlink=")) {
      buildHardlinkMode = arg.slice("--build-hardlink=".length);
    }
  }

  return { rootDir, buildHardlinkMode, strictBuildIsolation };
}

function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const result = runArchitectureGuard(options);

  if (result.warnings.length > 0) {
    console.warn(`[architecture-guard] WARN (${result.warnings.length} warning(s)):`);
    for (const w of result.warnings) {
      console.warn(`  - [${w.rule}] ${w.file}:${w.line} ${w.message}`);
    }
  }

  if (!result.ok) {
    console.error(`[architecture-guard] FAILED (${result.violations.length} violation(s)):`);
    for (const v of result.violations) {
      console.error(`  - [${v.rule}] ${v.file}:${v.line} ${v.message}`);
    }
    console.error(
      `[architecture-guard] checkedFiles=${result.checkedFiles} layeredFiles=${result.layeredFiles} pointLights=${result.pointLightCount}/${result.pointLightBaselineMax} took=${result.tookMs}ms`
    );
    process.exit(1);
  }

  console.log(
    `[architecture-guard] OK checkedFiles=${result.checkedFiles} layeredFiles=${result.layeredFiles} pointLights=${result.pointLightCount}/${result.pointLightBaselineMax} warnings=${result.warnings.length} took=${result.tookMs}ms`
  );
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
