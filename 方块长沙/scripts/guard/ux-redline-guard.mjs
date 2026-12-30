import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, "../..");

export const MIN_LOW_QUALITY_DPR = 1.0;
export const MIN_SIGN_ATLAS_HEIGHT = 128;

export const NEAREST_FILTER_WHITELIST = Object.freeze([
  // RT / post-processing
  "src/ambient-occlusion.mjs",
  "src/g4-contact-shadows.mjs",
  "src/g4-simplified-gi.mjs",
  "src/screen-space-reflections.mjs",
  // Data LUT / GPU pool
  "src/building-materials.mjs",
  "src/ground-cover.mjs",
  "src/immutable-render-pool.mjs",
  // Pixel-art / decal branches
  "src/building-facade.mjs",
  "src/character-decal.mjs",
  "src/emote-face-decal.mjs",
  "src/pixel-surfaces.mjs",
]);

const NEAREST_WHITELIST_SET = new Set(NEAREST_FILTER_WHITELIST);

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

function blankPreservingNewlines(source, start, end) {
  if (start >= end) return "";
  const parts = [];
  let pos = start;
  for (let i = start; i < end; i++) {
    const c = source.charCodeAt(i);
    if (c === 10 || c === 13) {
      if (i > pos) parts.push(" ".repeat(i - pos));
      parts.push(c === 10 ? "\n" : "\r");
      pos = i + 1;
    }
  }
  if (pos < end) parts.push(" ".repeat(end - pos));
  return parts.join("");
}

/**
 * Strip JS comments while preserving string literals and exact line/column offsets.
 */
function stripJsCommentsPreserveOffsets(source) {
  if (!source.includes("//") && !source.includes("/*")) {
    return source;
  }
  const n = source.length;
  const parts = [];
  let segStart = 0;
  let i = 0;
  let quote = 0;

  while (i < n) {
    const c = source.charCodeAt(i);

    if (quote !== 0) {
      if (c === 92 && i + 1 < n) {
        i += 2;
        continue;
      }
      if (c === quote) {
        quote = 0;
      }
      i += 1;
      continue;
    }

    if (c === 39 || c === 34 || c === 96) {
      quote = c;
      i += 1;
      continue;
    }

    if (c === 47 && i + 1 < n) {
      const next = source.charCodeAt(i + 1);
      if (next === 47) {
        const start = i;
        const nl = source.indexOf("\n", i + 2);
        const end = nl === -1 ? n : nl;
        if (start > segStart) parts.push(source.slice(segStart, start));
        parts.push(blankPreservingNewlines(source, start, end));
        segStart = end;
        i = end;
        continue;
      }
      if (next === 42) {
        const start = i;
        const closeIdx = source.indexOf("*/", i + 2);
        const end = closeIdx === -1 ? n : closeIdx + 2;
        if (start > segStart) parts.push(source.slice(segStart, start));
        parts.push(blankPreservingNewlines(source, start, end));
        segStart = end;
        i = end;
        continue;
      }
    }

    i += 1;
  }

  if (segStart === 0) return source;
  if (segStart < n) parts.push(source.slice(segStart));
  return parts.join("");
}

/**
 * Extract a balanced `{ ... }` block starting at `openBraceIndex` in comment-stripped code.
 */
function extractBalancedBraceBlock(code, openBraceIndex) {
  if (openBraceIndex < 0 || code[openBraceIndex] !== "{") {
    return null;
  }
  let depth = 0;
  let quote = null;
  for (let i = openBraceIndex; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === "\\" && i + 1 < code.length) {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return {
          start: openBraceIndex,
          end: i + 1,
          text: code.slice(openBraceIndex, i + 1),
        };
      }
    }
  }
  return null;
}

function collectMjsFiles(dir, rootDir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectMjsFiles(fullPath, rootDir, out);
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      out.push({
        absPath: fullPath,
        relPath: normalizeRelPath(path.relative(rootDir, fullPath)),
      });
    }
  }
  return out;
}

function readSourceOrViolation(rootDir, relPath, rule, violations) {
  const absPath = path.join(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    violations.push({
      rule,
      file: relPath,
      line: 1,
      message: `Required source file not found: ${relPath}`,
    });
    return null;
  }
  const raw = fs.readFileSync(absPath, "utf8");
  return {
    raw,
    code: stripJsCommentsPreserveOffsets(raw),
    lineStarts: buildLineStarts(raw),
  };
}

function checkG1LowQualityDpr(rootDir, violations) {
  const relPath = "src/world.mjs";
  const file = readSourceOrViolation(rootDir, relPath, "G1", violations);
  if (!file) return;

  const presetsMatch = /\bQUALITY_PRESETS\s*=\s*\{/.exec(file.code);
  if (!presetsMatch) {
    violations.push({
      rule: "G1",
      file: relPath,
      line: 1,
      message: "QUALITY_PRESETS definition not found in src/world.mjs",
    });
    return;
  }

  const presetsOpenBrace = presetsMatch.index + presetsMatch[0].length - 1;
  const presetsBlock = extractBalancedBraceBlock(file.code, presetsOpenBrace);
  if (!presetsBlock) {
    violations.push({
      rule: "G1",
      file: relPath,
      line: offsetToLine(file.lineStarts, presetsMatch.index),
      message: "QUALITY_PRESETS object block is unbalanced",
    });
    return;
  }

  const lowMatch = /\blow\s*:\s*\{/.exec(presetsBlock.text);
  if (!lowMatch) {
    violations.push({
      rule: "G1",
      file: relPath,
      line: offsetToLine(file.lineStarts, presetsBlock.start),
      message: "QUALITY_PRESETS.low preset not found",
    });
    return;
  }

  const lowOpenBrace = presetsBlock.start + lowMatch.index + lowMatch[0].length - 1;
  const lowBlock = extractBalancedBraceBlock(file.code, lowOpenBrace);
  if (!lowBlock) {
    violations.push({
      rule: "G1",
      file: relPath,
      line: offsetToLine(file.lineStarts, lowOpenBrace),
      message: "QUALITY_PRESETS.low object block is unbalanced",
    });
    return;
  }

  const dprMatch = /\bmaxDpr\s*:\s*([0-9]+(?:\.[0-9]+)?|\.[0-9]+)/.exec(lowBlock.text);
  if (!dprMatch) {
    violations.push({
      rule: "G1",
      file: relPath,
      line: offsetToLine(file.lineStarts, lowBlock.start),
      message: "QUALITY_PRESETS.low.maxDpr numeric literal not found",
    });
    return;
  }

  const dprValue = Number(dprMatch[1]);
  const dprLine = offsetToLine(file.lineStarts, lowBlock.start + dprMatch.index);
  if (!Number.isFinite(dprValue) || dprValue < MIN_LOW_QUALITY_DPR) {
    violations.push({
      rule: "G1",
      file: relPath,
      line: dprLine,
      message: `QUALITY_PRESETS.low.maxDpr=${dprMatch[1]} is below minimum ${MIN_LOW_QUALITY_DPR.toFixed(1)}`,
    });
  }
}

function checkG2NearestFilterWhitelist(rootDir, violations) {
  const srcDir = path.join(rootDir, "src");
  const files = collectMjsFiles(srcDir, rootDir);
  const regex = /\bNearestFilter\b/g;

  for (const { absPath, relPath } of files) {
    if (NEAREST_WHITELIST_SET.has(relPath)) continue;
    const raw = fs.readFileSync(absPath, "utf8");
    if (!raw.includes("NearestFilter")) continue;
    const code = stripJsCommentsPreserveOffsets(raw);
    const lineStarts = buildLineStarts(raw);
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(code)) !== null) {
      violations.push({
        rule: "G2",
        file: relPath,
        line: offsetToLine(lineStarts, match.index),
        message: `Disallowed NearestFilter outside whitelist in ${relPath}`,
      });
    }
  }
}

function resolveNumericToken(code, token) {
  const direct = Number(token);
  if (Number.isFinite(direct)) return direct;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const declRegex = new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*(\\d+(?:\\.\\d+)?)\\b`);
  const declMatch = declRegex.exec(code);
  if (declMatch) {
    const val = Number(declMatch[1]);
    if (Number.isFinite(val)) return val;
  }
  return NaN;
}

function checkG3SignAtlasHeights(rootDir, violations) {
  // 1. src/street-life.mjs -> CELL_HEIGHT >= 128
  {
    const relPath = "src/street-life.mjs";
    const file = readSourceOrViolation(rootDir, relPath, "G3", violations);
    if (file) {
      const regex = /\bCELL_HEIGHT\s*=\s*(\d+(?:\.\d+)?)\b/g;
      const matches = [...file.code.matchAll(regex)];
      if (matches.length === 0) {
        violations.push({
          rule: "G3",
          file: relPath,
          line: 1,
          message: "CELL_HEIGHT numeric assignment not found in src/street-life.mjs",
        });
      } else {
        for (const m of matches) {
          const val = Number(m[1]);
          if (!Number.isFinite(val) || val < MIN_SIGN_ATLAS_HEIGHT) {
            violations.push({
              rule: "G3",
              file: relPath,
              line: offsetToLine(file.lineStarts, m.index),
              message: `street-life sign atlas CELL_HEIGHT=${m[1]} is below ${MIN_SIGN_ATLAS_HEIGHT}px`,
            });
          }
        }
      }
    }
  }

  // 2. src/indoor-retail.mjs -> tileHeight >= 128
  {
    const relPath = "src/indoor-retail.mjs";
    const file = readSourceOrViolation(rootDir, relPath, "G3", violations);
    if (file) {
      const regex = /\btileHeight\s*=\s*(\d+(?:\.\d+)?)\b/g;
      const matches = [...file.code.matchAll(regex)];
      if (matches.length === 0) {
        violations.push({
          rule: "G3",
          file: relPath,
          line: 1,
          message: "tileHeight numeric assignment not found in src/indoor-retail.mjs",
        });
      } else {
        for (const m of matches) {
          const val = Number(m[1]);
          if (!Number.isFinite(val) || val < MIN_SIGN_ATLAS_HEIGHT) {
            violations.push({
              rule: "G3",
              file: relPath,
              line: offsetToLine(file.lineStarts, m.index),
              message: `indoor-retail sign atlas tileHeight=${m[1]} is below ${MIN_SIGN_ATLAS_HEIGHT}px`,
            });
          }
        }
      }
    }
  }

  // 3. src/bus-livery.mjs -> canvas.height >= 128
  {
    const relPath = "src/bus-livery.mjs";
    const file = readSourceOrViolation(rootDir, relPath, "G3", violations);
    if (file) {
      const regex = /\bcanvas\.height\s*=\s*([A-Za-z_$][\w$]*|\d+(?:\.\d+)?)/g;
      const matches = [...file.code.matchAll(regex)];
      if (matches.length === 0) {
        violations.push({
          rule: "G3",
          file: relPath,
          line: 1,
          message: "canvas.height assignment not found in src/bus-livery.mjs",
        });
      } else {
        for (const m of matches) {
          const val = resolveNumericToken(file.code, m[1]);
          if (!Number.isFinite(val) || val < MIN_SIGN_ATLAS_HEIGHT) {
            violations.push({
              rule: "G3",
              file: relPath,
              line: offsetToLine(file.lineStarts, m.index),
              message: `bus-livery canvas.height=${m[1]}${Number.isFinite(val) && String(val) !== m[1] ? ` (${val})` : ""} is below ${MIN_SIGN_ATLAS_HEIGHT}px`,
            });
          }
        }
      }
    }
  }
}

function checkG5ZeroFakeInteraction(rootDir, violations) {
  const relPath = "src/app.mjs";
  const file = readSourceOrViolation(rootDir, relPath, "G5", violations);
  if (!file) return;

  const fnMatch = /\bfunction\s+updateInteractionHint\s*\([^)]*\)\s*\{/.exec(file.code);
  if (!fnMatch) {
    violations.push({
      rule: "G5",
      file: relPath,
      line: 1,
      message: "updateInteractionHint() not found in src/app.mjs",
    });
    return;
  }

  const openBrace = fnMatch.index + fnMatch[0].length - 1;
  const fnBlock = extractBalancedBraceBlock(file.code, openBrace);
  if (!fnBlock) {
    violations.push({
      rule: "G5",
      file: relPath,
      line: offsetToLine(file.lineStarts, fnMatch.index),
      message: "updateInteractionHint() block is unbalanced",
    });
    return;
  }

  // Verify this function actually drives #npc-hint
  if (!/['"`]npc-hint['"`]/.test(fnBlock.text)) {
    violations.push({
      rule: "G5",
      file: relPath,
      line: offsetToLine(file.lineStarts, fnBlock.start),
      message: "updateInteractionHint() does not reference #npc-hint",
    });
    return;
  }

  // 1) #npc-hint mapping must not contain 'landmark-guide' auto prompt
  const landmarkMatch = /['"`]landmark-guide['"`]/.exec(fnBlock.text);
  if (landmarkMatch) {
    violations.push({
      rule: "G5",
      file: relPath,
      line: offsetToLine(file.lineStarts, fnBlock.start + landmarkMatch.index),
      message: "#npc-hint mapping must not include 'landmark-guide' auto prompt",
    });
  }

  // 2) Mobile must not show fake '查看出入口' prompt
  const exitHintMatch = /['"`]查看出入口['"`]/.exec(fnBlock.text);
  if (exitHintMatch) {
    // Allowed only if mobile explicitly suppresses both metro and foyer hints before lookup
    const hasMobileGuard =
      /\bisMobileDevice\b/.test(fnBlock.text) &&
      /(?:isMobileDevice\s*&&\s*\([^)]*['"`]metro['"`][^)]*['"`]foyer['"`]|isMobileDevice\s*&&\s*\([^)]*['"`]foyer['"`][^)]*['"`]metro['"`])/.test(
        fnBlock.text
      ) &&
      /\?\s*(?:undefined|null|''|"")\s*:\s*\{[^}]*查看出入口/.test(fnBlock.text);

    if (!hasMobileGuard) {
      violations.push({
        rule: "G5",
        file: relPath,
        line: offsetToLine(file.lineStarts, fnBlock.start + exitHintMatch.index),
        message: "Mobile #npc-hint must not expose fake '查看出入口' prompt without explicit mobile suppression",
      });
    }
  }
}

export function auditUxRedlines(rootDir = DEFAULT_PROJECT_ROOT) {
  const resolvedRoot = path.resolve(rootDir);
  const violations = [];

  checkG1LowQualityDpr(resolvedRoot, violations);
  checkG2NearestFilterWhitelist(resolvedRoot, violations);
  checkG3SignAtlasHeights(resolvedRoot, violations);
  checkG5ZeroFakeInteraction(resolvedRoot, violations);

  const byRule = { G1: 0, G2: 0, G3: 0, G5: 0 };
  for (const v of violations) {
    if (Object.prototype.hasOwnProperty.call(byRule, v.rule)) {
      byRule[v.rule] += 1;
    }
  }

  return {
    ok: violations.length === 0,
    rootDir: resolvedRoot,
    checkedRules: ["G1", "G2", "G3", "G5"],
    summary: {
      totalViolations: violations.length,
      byRule,
    },
    violations,
  };
}

export function formatUxRedlineReport(result) {
  const lines = [];
  if (result.ok) {
    lines.push(
      `[ux-redline-guard] PASS (rules=${result.checkedRules.join(",")}, violations=0)`
    );
  } else {
    const counts = Object.entries(result.summary.byRule)
      .filter(([, count]) => count > 0)
      .map(([rule, count]) => `${rule}=${count}`)
      .join(", ");
    lines.push(
      `[ux-redline-guard] FAIL (violations=${result.summary.totalViolations}; ${counts})`
    );
    for (const v of result.violations) {
      lines.push(`  - [${v.rule}] ${v.file}:${v.line} ${v.message}`);
    }
  }
  return lines.join("\n");
}

function parseCliArgs(argv) {
  let rootDir = DEFAULT_PROJECT_ROOT;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--root" && i + 1 < argv.length) {
      rootDir = path.resolve(argv[++i]);
    }
  }
  return { rootDir, json };
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const { rootDir, json } = parseCliArgs(process.argv.slice(2));
  const result = auditUxRedlines(rootDir);
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log(formatUxRedlineReport(result));
  } else {
    console.error(formatUxRedlineReport(result));
  }
  process.exit(result.ok ? 0 : 1);
}
