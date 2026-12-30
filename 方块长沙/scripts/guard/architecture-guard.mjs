import { spawnSync } from "node:child_process";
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

export const DEFAULT_BASELINE_REL_PATH = "scripts/guard/architecture-baseline.json";

export const SERVER_HARD_LOCK_ENTRIES = Object.freeze([
  "server/account/account-service.mjs",
]);

export const SERVER_HARD_LOCK_PREFIXES = Object.freeze([
  "server/account/",
  "server/city/",
]);

function isHardLockedServerEntry(relPath) {
  const norm = normalizeRelPath(relPath);
  return (
    SERVER_HARD_LOCK_ENTRIES.includes(norm) ||
    SERVER_HARD_LOCK_PREFIXES.some((prefix) => norm.startsWith(prefix))
  );
}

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

function isIdentStartCode(c) {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}

function isIdentPartCode(c) {
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c === 36
  );
}

function blankPreservingNewlines(source, start, end) {
  if (start >= end) return "";
  let firstNl = -1;
  for (let k = start; k < end; k++) {
    if (source.charCodeAt(k) === 10) {
      firstNl = k;
      break;
    }
  }
  if (firstNl === -1) {
    return " ".repeat(end - start);
  }
  const segs = [];
  let pos = start;
  for (let k = firstNl; k < end; k++) {
    if (source.charCodeAt(k) === 10) {
      if (k > pos) segs.push(" ".repeat(k - pos));
      segs.push("\n");
      pos = k + 1;
    }
  }
  if (pos < end) segs.push(" ".repeat(end - pos));
  return segs.join("");
}

/**
 * Masks JS comments (and optionally string literal contents) with spaces while
 * preserving all newline characters so character offsets map to exact 1-based line numbers.
 */
export function maskSource(source, { maskStrings = false } = {}) {
  const len = source.length;
  if (len === 0) return "";
  const parts = [];
  let segStart = 0;
  let i = 0;
  let prevNonSpaceChar = "";
  let prevWord = "";
  const templateBraceDepths = [];

  const flushMasked = (start, end) => {
    if (start > segStart) parts.push(source.slice(segStart, start));
    parts.push(blankPreservingNewlines(source, start, end));
    segStart = end;
  };

  while (i < len) {
    const code = source.charCodeAt(i);

    // '/' — line comment, block comment, or regex literal
    if (code === 47) {
      const nextCode = i + 1 < len ? source.charCodeAt(i + 1) : -1;
      // Line comment
      if (nextCode === 47) {
        const start = i;
        const nl = source.indexOf("\n", i + 2);
        i = nl === -1 ? len : nl;
        flushMasked(start, i);
        continue;
      }
      // Block comment
      if (nextCode === 42) {
        const start = i;
        const endIdx = source.indexOf("*/", i + 2);
        i = endIdx === -1 ? len : endIdx + 2;
        flushMasked(start, i);
        continue;
      }
      // Regex literal heuristic (prevents `/...\/\/.../` from looking like `//` comment)
      if (isRegexStartContext(prevNonSpaceChar, prevWord)) {
        const start = i;
        i++;
        let inClass = false;
        while (i < len) {
          const c = source.charCodeAt(i);
          if (c === 10) {
            i++;
            break;
          }
          if (c === 92) {
            i += i + 1 < len ? 2 : 1;
            continue;
          }
          if (c === 91) inClass = true;
          else if (c === 93) inClass = false;
          else if (c === 47 && !inClass) {
            i++;
            while (i < len) {
              const fc = source.charCodeAt(i);
              if ((fc >= 65 && fc <= 90) || (fc >= 97 && fc <= 122)) i++;
              else break;
            }
            break;
          }
          i++;
        }
        if (maskStrings) flushMasked(start, i);
        prevNonSpaceChar = "/";
        prevWord = "";
        continue;
      }
      prevNonSpaceChar = "/";
      prevWord = "";
      i++;
      continue;
    }

    // Single (39) or double (34) quoted string
    if (code === 39 || code === 34) {
      const start = i;
      const quoteCode = code;
      i++;
      while (i < len) {
        const c = source.charCodeAt(i);
        if (c === 92) {
          i += i + 1 < len ? 2 : 1;
          continue;
        }
        if (c === quoteCode) {
          i++;
          break;
        }
        i++;
      }
      if (maskStrings) flushMasked(start, i);
      prevNonSpaceChar = quoteCode === 39 ? "'" : '"';
      prevWord = "";
      continue;
    }

    // Template literal (96 = '`')
    if (code === 96) {
      const start = i;
      i++;
      while (i < len) {
        const c = source.charCodeAt(i);
        if (c === 92) {
          i += i + 1 < len ? 2 : 1;
          continue;
        }
        if (c === 36 && i + 1 < len && source.charCodeAt(i + 1) === 123) {
          i += 2;
          templateBraceDepths.push(0);
          prevNonSpaceChar = "{";
          prevWord = "";
          break;
        }
        if (c === 96) {
          i++;
          prevNonSpaceChar = "`";
          prevWord = "";
          break;
        }
        i++;
      }
      if (maskStrings) flushMasked(start, i);
      continue;
    }

    // Resume template literal after closing `}` (125) of `${...}`
    if (code === 125 && templateBraceDepths.length > 0) {
      const top = templateBraceDepths[templateBraceDepths.length - 1];
      if (top === 0) {
        const start = i;
        templateBraceDepths.pop();
        i++;
        while (i < len) {
          const c = source.charCodeAt(i);
          if (c === 92) {
            i += i + 1 < len ? 2 : 1;
            continue;
          }
          if (c === 36 && i + 1 < len && source.charCodeAt(i + 1) === 123) {
            i += 2;
            templateBraceDepths.push(0);
            prevNonSpaceChar = "{";
            prevWord = "";
            break;
          }
          if (c === 96) {
            i++;
            prevNonSpaceChar = "`";
            prevWord = "";
            break;
          }
          i++;
        }
        if (maskStrings) flushMasked(start, i);
        continue;
      } else {
        templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
      }
      prevNonSpaceChar = "}";
      prevWord = "";
      i++;
      continue;
    } else if (code === 123 && templateBraceDepths.length > 0) {
      templateBraceDepths[templateBraceDepths.length - 1] += 1;
      prevNonSpaceChar = "{";
      prevWord = "";
      i++;
      continue;
    }

    // Track identifier words for regex heuristic
    if (isIdentStartCode(code)) {
      const start = i;
      i++;
      while (i < len && isIdentPartCode(source.charCodeAt(i))) {
        i++;
      }
      prevWord = source.slice(start, i);
      prevNonSpaceChar = source[i - 1];
      continue;
    }

    // Skip whitespace quickly
    if (code === 32 || code === 9 || code === 13 || code === 10) {
      i++;
      continue;
    }

    prevNonSpaceChar = source[i];
    if (!isIdentPartCode(code)) {
      prevWord = "";
    }
    i++;
  }

  if (segStart === 0) return source;
  if (segStart < len) parts.push(source.slice(segStart));
  return parts.join("");
}

/**
 * Extracts static import/export-from and dynamic import() specifiers with 1-based line numbers.
 */
export function extractModuleSpecifiers(source, precomputedClean = null, precomputedLineStarts = null) {
  if (!source.includes("import") && !(source.includes("export") && source.includes("from"))) {
    return [];
  }
  const clean = precomputedClean ?? maskSource(source, { maskStrings: false });
  let lineStarts = precomputedLineStarts;
  const specifiers = [];
  const seen = new Set();

  const record = (specifier, offset, kind) => {
    if (!lineStarts) lineStarts = buildLineStarts(clean);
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

  // 2. Static import with bindings: import a, { b as c } from './foo.mjs' (including whitespace-free import{Scene}from'three')
  const boundImportRe =
    /(?:^|[;\n}])\s*import(?:\s+|(?=[{*]))(?:type\s+)?(?:[\w$*,\s{}]+?)\s*from\s*(['"])([^'"\n]+)\1/g;
  for (const m of clean.matchAll(boundImportRe)) {
    const specOffset = m.index + m[0].lastIndexOf(m[2]);
    record(m[2], specOffset, "static-import");
  }

  // 3. Static re-export: export { a } from './foo.mjs' / export * from './foo.mjs'
  const reExportRe =
    /(?:^|[;\n}])\s*export(?:\s+|(?=[{*]))(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/g;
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

function isTestRelPath(relPath) {
  const norm = normalizeRelPath(relPath);
  return (
    /(?:^|\/)(?:__tests__|tests?)\//i.test(norm) ||
    /\.(?:test|spec)\.(?:mjs|js|cjs)$/i.test(norm)
  );
}

function collectMjsFiles(dirAbs, rootDir, out = [], { skipTests = false } = {}) {
  if (!fs.existsSync(dirAbs)) return out;
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      collectMjsFiles(full, rootDir, out, { skipTests });
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      const relPath = normalizeRelPath(path.relative(rootDir, full));
      if (skipTests && isTestRelPath(relPath)) continue;
      out.push({
        absPath: full,
        relPath,
      });
    }
  }
  return out;
}

function resolveRelativeSpecifier(fromAbsPath, specifier, rootDir, knownFiles = null) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
    return null;
  }
  const cleanSpec = specifier.split(/[?#]/)[0];
  const baseTarget = path.resolve(path.dirname(fromAbsPath), cleanSpec);
  if (knownFiles) {
    const baseRel = normalizeRelPath(path.relative(rootDir, baseTarget));
    if (knownFiles.has(baseRel)) return baseRel;
    const mjsRel = `${baseRel}.mjs`;
    if (knownFiles.has(mjsRel)) return mjsRel;
    const idxMjsRel = `${baseRel}/index.mjs`;
    if (knownFiles.has(idxMjsRel)) return idxMjsRel;
  }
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

function detectCycles(nodeSet, adjacency) {
  const sortedNodes = [...nodeSet].sort();
  if (sortedNodes.length === 0) return [];

  // 1. Find strongly connected components (Tarjan) so cycle discovery is isolated per SCC
  let nextIndex = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const tarjanStack = [];
  const cyclicSccs = [];

  function strongConnect(v) {
    indices.set(v, nextIndex);
    lowlink.set(v, nextIndex);
    nextIndex += 1;
    tarjanStack.push(v);
    onStack.add(v);

    const edges = adjacency.get(v) ?? [];
    for (const edge of edges) {
      const w = edge.target;
      if (!nodeSet.has(w)) continue;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component = [];
      while (true) {
        const w = tarjanStack.pop();
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      if (component.length > 1) {
        cyclicSccs.push(new Set(component));
      } else {
        const hasSelfLoop = (adjacency.get(v) ?? []).some((e) => e.target === v);
        if (hasSelfLoop) {
          cyclicSccs.push(new Set(component));
        }
      }
    }
  }

  for (const node of sortedNodes) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  // 2. Deterministic back-edge DFS inside each cyclic SCC to extract canonical cycles
  const seenCycleKeys = new Set();
  const cycles = [];

  for (const sccNodes of cyclicSccs) {
    const color = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
    const stack = [];
    const stackIndex = new Map();
    const sccSorted = [...sccNodes].sort();

    function dfs(u) {
      color.set(u, 1);
      stackIndex.set(u, stack.length);
      stack.push(u);

      const edges = [...(adjacency.get(u) ?? [])].sort(
        (a, b) => a.target.localeCompare(b.target) || a.line - b.line
      );
      for (const edge of edges) {
        const v = edge.target;
        if (!sccNodes.has(v)) continue;
        const vColor = color.get(v) ?? 0;
        if (vColor === 0) {
          dfs(v);
        } else if (vColor === 1) {
          const startIdx = stackIndex.get(v);
          const loopNodes = stack.slice(startIdx);
          let minIdx = 0;
          for (let i = 1; i < loopNodes.length; i++) {
            if (loopNodes[i] < loopNodes[minIdx]) minIdx = i;
          }
          const canonical = [...loopNodes.slice(minIdx), ...loopNodes.slice(0, minIdx)];
          const cycleKey = canonical.join(" -> ");
          if (!seenCycleKeys.has(cycleKey)) {
            seenCycleKeys.add(cycleKey);
            cycles.push({
              key: cycleKey,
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

    for (const node of sccSorted) {
      if ((color.get(node) ?? 0) === 0) {
        dfs(node);
      }
    }
  }

  cycles.sort((a, b) => a.key.localeCompare(b.key));
  return cycles;
}

export function loadArchitectureBaseline(rootDir = DEFAULT_PROJECT_ROOT, baselinePath = null) {
  const resolvedRoot = path.resolve(rootDir);
  const absPath = baselinePath
    ? path.resolve(baselinePath)
    : path.join(resolvedRoot, ...DEFAULT_BASELINE_REL_PATH.split("/"));

  if (!fs.existsSync(absPath)) {
    return {
      loaded: false,
      path: absPath,
      cycles: new Set(),
      serverThreeImports: new Set(),
    };
  }

  const raw = fs.readFileSync(absPath, "utf8");
  const parsed = JSON.parse(raw);
  const cycles = new Set(Array.isArray(parsed?.cycles) ? parsed.cycles.map(String) : []);
  const serverThreeImports = new Set(
    Array.isArray(parsed?.serverThreeImports) ? parsed.serverThreeImports.map(String) : []
  );

  return {
    loaded: true,
    path: absPath,
    cycles,
    serverThreeImports,
  };
}

export function writeArchitectureBaseline(
  {
    rootDir = DEFAULT_PROJECT_ROOT,
    baselinePath = null,
    cycles = [],
    serverThreeImports = [],
  } = {}
) {
  const resolvedRoot = path.resolve(rootDir);
  const absPath = baselinePath
    ? path.resolve(baselinePath)
    : path.join(resolvedRoot, ...DEFAULT_BASELINE_REL_PATH.split("/"));

  const hardLockedHits = serverThreeImports.filter((key) =>
    isHardLockedServerEntry(String(key).split(" -> ")[0] || "")
  );
  if (hardLockedHits.length > 0) {
    throw new Error(
      `Refusing to baseline hard-locked server entry Three.js import(s): ${hardLockedHits.join(", ")}`
    );
  }

  const payload = {
    version: 1,
    frozenAt: new Date().toISOString().slice(0, 10),
    note: "Frozen legacy baseline for full-repo circular dependencies (A5) and server Three.js closure exceptions (A6). New additions outside this baseline are blocked; server/account/account-service.mjs is hard-locked to 0 exceptions.",
    cycles: [...new Set(cycles)].sort(),
    serverThreeImports: [...new Set(serverThreeImports)].sort(),
  };

  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return { path: absPath, payload };
}

function scanServerThreeClosures(resolvedRoot, specifierCache) {
  const serverDir = path.join(resolvedRoot, "server");
  const serverFiles = collectMjsFiles(serverDir, resolvedRoot, [], { skipTests: true });
  const hits = [];

  const getSpecifiersForFile = (absPath, relPath) => {
    if (specifierCache.has(relPath)) return specifierCache.get(relPath);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      specifierCache.set(relPath, []);
      return [];
    }
    const source = fs.readFileSync(absPath, "utf8");
    const specs = extractModuleSpecifiers(source);
    specifierCache.set(relPath, specs);
    return specs;
  };

  for (const entry of serverFiles) {
    const visited = new Set([entry.relPath]);
    const queue = [{ absPath: entry.absPath, relPath: entry.relPath, trail: [entry.relPath] }];
    const entrySeenKeys = new Set();

    while (queue.length > 0) {
      const current = queue.shift();
      const specs = getSpecifiersForFile(current.absPath, current.relPath);

      for (const spec of specs) {
        if (isThreeSpecifier(spec.specifier)) {
          const key = `${entry.relPath} -> ${current.relPath} (${spec.specifier})`;
          if (!entrySeenKeys.has(key)) {
            entrySeenKeys.add(key);
            hits.push({
              key,
              entryFile: entry.relPath,
              file: current.relPath,
              line: spec.line,
              specifier: spec.specifier,
              trail: current.trail,
              hardLocked: isHardLockedServerEntry(entry.relPath),
            });
          }
          continue;
        }

        const targetRel = resolveRelativeSpecifier(current.absPath, spec.specifier, resolvedRoot);
        if (!targetRel || visited.has(targetRel) || isTestRelPath(targetRel)) continue;

        const targetAbs = path.join(resolvedRoot, ...targetRel.split("/"));
        if (!fs.existsSync(targetAbs) || !fs.statSync(targetAbs).isFile()) continue;

        visited.add(targetRel);
        queue.push({
          absPath: targetAbs,
          relPath: targetRel,
          trail: [...current.trail, targetRel],
        });
      }
    }
  }

  hits.sort((a, b) => a.key.localeCompare(b.key));
  return { serverFiles, hits };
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
  if (!source.includes("link")) return findings;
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

const STANDALONE_GATE_SCRIPT_REGEX = /^r(1[6-9]|[2-9]\d|\d{3,})-fast-gate\.py$/i;

function checkStandaloneGateScripts(rootDir) {
  const findings = [];
  const scriptsDir = path.join(rootDir, "scripts");
  if (!fs.existsSync(scriptsDir)) return findings;

  const entries = fs.readdirSync(scriptsDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (STANDALONE_GATE_SCRIPT_REGEX.test(entry.name)) {
      findings.push({
        rule: "A7-standalone-gate-script",
        severity: "error",
        file: `scripts/${entry.name}`,
        line: 1,
        message: `禁止新增独立门禁脚本 \`scripts/${entry.name}\`，请改用 \`scripts/gates/<profile>.py\` + \`scripts/fast-gate.py\``,
      });
    }
  }
  return findings;
}

function checkGateProbePolicy(rootDir, mode = "observe") {
  const gatesDir = path.join(rootDir, "scripts", "gates");
  if (!fs.existsSync(gatesDir)) return [];
  const policyScript = path.join(__dirname, "probe-policy.py");
  if (!fs.existsSync(policyScript)) {
    return mode === "enforce"
      ? [
          {
            rule: "A8-gate-probe-policy",
            severity: "error",
            file: "scripts/guard/probe-policy.py",
            line: 1,
            message: "缺少探针静态策略检查器 scripts/guard/probe-policy.py",
          },
        ]
      : [];
  }

  const res = spawnSync(
    "python",
    ["-B", policyScript, "--root", rootDir, "--mode", mode, "--json"],
    { cwd: rootDir, encoding: "utf8" }
  );
  if (res.error || res.status === null) {
    return mode === "enforce"
      ? [
          {
            rule: "A8-gate-probe-policy",
            severity: "error",
            file: "scripts/guard/probe-policy.py",
            line: 1,
            message: `探针策略解析器执行失败：${res.error?.message || "unknown error"}`,
          },
        ]
      : [];
  }

  if (mode === "observe") {
    return [];
  }

  const findings = [];
  let payload = null;
  try {
    payload = JSON.parse(res.stdout || "{}");
  } catch {
    findings.push({
      rule: "A8-gate-probe-policy",
      severity: "error",
      file: "scripts/guard/probe-policy.py",
      line: 1,
      message: `探针策略输出非合法 JSON（exit=${res.status}）`,
    });
    return findings;
  }

  if (Array.isArray(payload.violations)) {
    for (const v of payload.violations) {
      findings.push({
        rule: "A8-gate-probe-policy",
        severity: "error",
        file: v.file || "scripts/gates",
        line: Number.isInteger(v.line) ? v.line : 1,
        message: `[${v.code || "violation"}] ${v.message || ""}`.trim(),
      });
    }
  } else if (res.status !== 0) {
    findings.push({
      rule: "A8-gate-probe-policy",
      severity: "error",
      file: "scripts/gates",
      line: 1,
      message: `探针静态策略校验失败（exit=${res.status}）`,
    });
  }
  return findings;
}

/**
 * Runs all static architecture guard rules (A1-A7) against `rootDir`.
 *
 * @param {object} [options]
 * @param {string} [options.rootDir] Project directory containing `src/`, `server/`, and `scripts/` (defaults to `方块长沙/`).
 * @param {number} [options.maxPointLights=0] Baseline maximum allowed `new PointLight` count across `src/`.
 * @param {'warn'|'error'|'off'} [options.buildHardlinkMode='warn'] Rule A4 severity mode.
 * @param {boolean} [options.strictBuildIsolation=false] Convenience switch; when true, forces A4 to 'error'.
 * @param {string|null} [options.baselinePath=null] Optional explicit path to `architecture-baseline.json`.
 */
export function runArchitectureGuard({
  rootDir = DEFAULT_PROJECT_ROOT,
  maxPointLights = POINT_LIGHT_BASELINE_MAX,
  buildHardlinkMode = "warn",
  strictBuildIsolation = false,
  baselinePath = null,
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

  const baseline = loadArchitectureBaseline(resolvedRoot, baselinePath);
  const violations = [];
  const warnings = [];
  const srcDir = path.join(resolvedRoot, "src");
  const srcFiles = collectMjsFiles(srcDir, resolvedRoot);
  const srcNodeSet = new Set(srcFiles.map((f) => f.relPath));

  const layeredNodes = new Set();
  const layeredAdjacency = new Map();
  const fullSrcAdjacency = new Map();
  const specifierCache = new Map();
  const pointLightHits = [];
  let layeredFileCount = 0;

  for (const file of srcFiles) {
    const source = fs.readFileSync(file.absPath, "utf8");
    const layer = getLayerForRelPath(file.relPath);
    const isCore = Boolean(layer && layer.name === "core");
    const hasSpecifiersHint =
      source.includes("import") || (source.includes("export") && source.includes("from"));
    const hasPointLightHint = source.includes("PointLight");
    const hasPinnedHint = source.includes("pinned");

    let lineStarts = null;
    const getLineStarts = () => (lineStarts ??= buildLineStarts(source));

    const commentFree =
      hasSpecifiersHint || hasPinnedHint ? maskSource(source, { maskStrings: false }) : null;
    const masked = isCore || hasPointLightHint ? maskSource(source, { maskStrings: true }) : null;
    const specifiers = hasSpecifiersHint
      ? extractModuleSpecifiers(source, commentFree, getLineStarts())
      : [];
    specifierCache.set(file.relPath, specifiers);

    const fullEdges = [];
    const layeredEdges = [];

    if (layer) {
      layeredFileCount += 1;
      layeredNodes.add(file.relPath);
    }

    for (const spec of specifiers) {
      // === Rule A1: Core layer must never import three ===
      if (isCore && isThreeSpecifier(spec.specifier)) {
        violations.push({
          rule: "A1-core-forbidden-import",
          severity: "error",
          file: file.relPath,
          line: spec.line,
          message: `src/core/ (L1) 禁止导入 Three.js（检测到 "${spec.specifier}"）`,
        });
      }

      const targetRel = resolveRelativeSpecifier(file.absPath, spec.specifier, resolvedRoot, srcNodeSet);
      if (!targetRel) continue;

      if (srcNodeSet.has(targetRel)) {
        fullEdges.push({ target: targetRel, line: spec.line });
      }

      if (layer) {
        const targetLayer = getLayerForRelPath(targetRel);
        if (targetLayer) {
          layeredEdges.push({ target: targetRel, line: spec.line });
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
    }

    fullSrcAdjacency.set(file.relPath, fullEdges);
    if (layer) {
      layeredAdjacency.set(file.relPath, layeredEdges);

      // Core layer must never access DOM / browser globals
      if (isCore && masked !== null) {
        const seenDomLines = new Set();
        for (const m of masked.matchAll(CORE_DOM_GLOBAL_REGEX)) {
          const line = offsetToLine(getLineStarts(), m.index);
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
          const line = offsetToLine(getLineStarts(), m.index);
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
    if (hasPointLightHint && masked !== null) {
      for (const m of masked.matchAll(POINT_LIGHT_NEW_REGEX)) {
        pointLightHits.push({
          file: file.relPath,
          line: offsetToLine(getLineStarts(), m.index),
          expr: m[0].trim(),
        });
      }
      for (const m of masked.matchAll(POINT_LIGHT_REFLECT_REGEX)) {
        pointLightHits.push({
          file: file.relPath,
          line: offsetToLine(getLineStarts(), m.index),
          expr: m[0].trim(),
        });
      }
    }

    // === Rule A3: Illegal 'pinned' chunk pipeline priority ===
    if (hasPinnedHint && commentFree !== null) {
      const lines = commentFree.split("\n");
      const isChunkRelatedFile =
        CHUNK_FILE_HINT_REGEX.test(file.relPath) || CHUNK_CONTENT_HINT_REGEX.test(commentFree);
      for (const m of commentFree.matchAll(PINNED_LITERAL_REGEX)) {
        const line = offsetToLine(getLineStarts(), m.index);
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
  }

  // Rule A1: Cycle detection across layered modules (zero tolerance)
  const layeredCycles = detectCycles(layeredNodes, layeredAdjacency);
  const layeredCycleKeys = new Set();
  for (const cycle of layeredCycles) {
    layeredCycleKeys.add(cycle.key);
    violations.push({
      rule: "A1-layer-cycle",
      severity: "error",
      file: cycle.file,
      line: cycle.line,
      message: `禁止分层模块间循环依赖：${cycle.chain.join(" -> ")}`,
    });
  }

  // Rule A5: Full-repo src/** cycle detection against frozen baseline (zero new cycles allowed)
  const fullSrcCycles = detectCycles(srcNodeSet, fullSrcAdjacency);
  const nonLayeredCycles = fullSrcCycles.filter((cycle) => !layeredCycleKeys.has(cycle.key));
  const matchedBaselineCycles = [];
  const newRepoCycles = [];

  for (const cycle of nonLayeredCycles) {
    if (baseline.cycles.has(cycle.key)) {
      matchedBaselineCycles.push(cycle);
    } else {
      newRepoCycles.push(cycle);
      violations.push({
        rule: "A5-repo-cycle",
        severity: "error",
        file: cycle.file,
        line: cycle.line,
        message: `严禁新增全库循环依赖（未在基线中登记）：${cycle.chain.join(" -> ")}`,
      });
    }
  }

  // Rule A6: Server zero-renderer closure hard lock (server/**)
  const { serverFiles, hits: serverThreeHits } = scanServerThreeClosures(
    resolvedRoot,
    specifierCache
  );
  const serverThreeBaselineHits = [];
  let serverThreeViolations = 0;
  let accountServiceThreeCount = 0;

  for (const hit of serverThreeHits) {
    if (hit.entryFile === "server/account/account-service.mjs") {
      accountServiceThreeCount += 1;
    }
    const isBaselined = !hit.hardLocked && baseline.serverThreeImports.has(hit.key);
    if (isBaselined) {
      serverThreeBaselineHits.push(hit);
    } else {
      serverThreeViolations += 1;
      const lockLabel = hit.hardLocked ? "（硬锁入口，严禁基线豁免）" : "";
      violations.push({
        rule: "A6-server-three-import",
        severity: "error",
        file: hit.file,
        line: hit.line,
        message: `后端闭包禁止引入 Three.js${lockLabel}：入口 ${hit.entryFile} 经由 ${hit.trail.join(" -> ")} 导入 "${hit.specifier}"`,
      });
    }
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

  // Rule A7: Ban new standalone r16+-fast-gate.py scripts
  const standaloneGateFindings = checkStandaloneGateScripts(resolvedRoot);
  for (const finding of standaloneGateFindings) {
    violations.push(finding);
  }

  // Rule A8: Gate probe static policy check (enforce mode)
  const probePolicyFindings = checkGateProbePolicy(resolvedRoot, "enforce");
  for (const finding of probePolicyFindings) {
    violations.push(finding);
  }

  const rootLegacyFiles = srcFiles.length - layeredFileCount;
  const layeredCoveragePct =
    srcFiles.length === 0
      ? 0
      : Number(((layeredFileCount / srcFiles.length) * 100).toFixed(2));
  const layeredCoverage = `${layeredFileCount}/${srcFiles.length} (${layeredCoveragePct.toFixed(2)}%)`;

  const tookMs = Date.now() - startMs;
  return {
    ok: violations.length === 0,
    rootDir: resolvedRoot,
    checkedFiles: srcFiles.length,
    serverFilesChecked: serverFiles.length,
    totalFilesChecked: srcFiles.length + serverFiles.length,
    layeredFiles: layeredFileCount,
    rootLegacyFiles,
    layeredCoveragePct,
    layeredCoverage,
    baselineLoaded: baseline.loaded,
    baselinePath: baseline.path,
    baselineCycles: matchedBaselineCycles.length,
    baselineCycleTotal: baseline.cycles.size,
    detectedRepoCycles: nonLayeredCycles.map((c) => c.key),
    newRepoCycles: newRepoCycles.map((c) => c.key),
    serverThreeHits: serverThreeHits.map((h) => h.key),
    serverThreeBaselineCount: serverThreeBaselineHits.length,
    serverThreeViolations,
    accountServiceThreeCount,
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
  let baselinePath = null;
  let writeBaseline = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root" && i + 1 < argv.length) {
      rootDir = path.resolve(argv[++i]);
    } else if (arg === "--baseline" && i + 1 < argv.length) {
      baselinePath = path.resolve(argv[++i]);
    } else if (arg === "--write-baseline") {
      writeBaseline = true;
    } else if (arg === "--strict-build-isolation") {
      strictBuildIsolation = true;
    } else if (arg === "--no-build-hardlink-check") {
      buildHardlinkMode = "off";
    } else if (arg.startsWith("--build-hardlink=")) {
      buildHardlinkMode = arg.slice("--build-hardlink=".length);
    }
  }

  return { rootDir, buildHardlinkMode, strictBuildIsolation, baselinePath, writeBaseline };
}

function formatSummaryLine(result) {
  return (
    `checkedFiles=${result.checkedFiles}` +
    ` serverFiles=${result.serverFilesChecked}` +
    ` layeredCoverage=${result.layeredCoverage}` +
    ` rootLegacyFiles=${result.rootLegacyFiles}` +
    ` baselineCycles=${result.baselineCycles}` +
    ` serverThreeViolations=${result.serverThreeViolations}` +
    ` pointLights=${result.pointLightCount}/${result.pointLightBaselineMax}` +
    ` warnings=${result.warnings.length}` +
    ` took=${result.tookMs}ms`
  );
}

function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.writeBaseline) {
    const scanResult = runArchitectureGuard({
      rootDir: options.rootDir,
      buildHardlinkMode: options.buildHardlinkMode,
      strictBuildIsolation: options.strictBuildIsolation,
      baselinePath: options.baselinePath,
    });
    const written = writeArchitectureBaseline({
      rootDir: options.rootDir,
      baselinePath: options.baselinePath,
      cycles: scanResult.detectedRepoCycles,
      serverThreeImports: scanResult.serverThreeHits,
    });
    console.log(
      `[architecture-guard] WROTE baseline=${normalizeRelPath(path.relative(options.rootDir, written.path))} cycles=${written.payload.cycles.length} serverThreeImports=${written.payload.serverThreeImports.length}`
    );
    return;
  }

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
    console.error(`[architecture-guard] ${formatSummaryLine(result)}`);
    process.exit(1);
  }

  console.log(`[architecture-guard] OK ${formatSummaryLine(result)}`);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
