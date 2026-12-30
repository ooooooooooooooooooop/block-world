#!/usr/bin/env python3
"""R20 economy & UI static redline auditor (read-only, Python standard library only).

Purpose
-------
Catch the four recurring hard failures from R1-R23 before they reach a browser:

1. ``hardcoded_price_drift``
   Old fake-price literals (``¥1.5`` / ``1.5元``) left in ``src/*.mjs`` and literal
   ``¥<number>`` price labels hardcoded in UI/HUD modules instead of coming from
   ``src/economy-catalog.mjs`` (the single 1:1 Changsha price source of truth).
2. ``unprotected_pointer_capture``
   Every ``.setPointerCapture(`` / ``.releasePointerCapture(`` call (including
   optional-call ``?.(`` forms) under ``src/**/*.mjs`` that is not inside a local
   ``try { ... } catch`` block. Browsers throw ``NotFoundError`` here after
   pointercancel / lostpointercapture, which produced R9/R13 mobile pageerrors.
3. ``hud_viewport_breakpoint_risk``
   ``styles.css`` media queries that hit the standard 1280x720 desktop viewport
   via ``max-height: 720px`` (R4/R19: ``#route-card`` collided with the mobile
   phone ``U`` slot) and narrow-screen rules that pin ``#hud-currency-rate`` /
   ``#target-bearing`` / ``#route-card`` with fixed pixel bottom/width anchors.
4. ``require_paid_gear_integrity``
   Product constitution article 1: the formal fishing entry must keep the
   ``requirePaidGear: true`` strong gate in ``app.mjs``, ``economy-core.mjs`` must
   block zero-price compatibility gear, and the catalog's zero-price compatibility
   items must stay compatibility-only (not default-enabled paid gear).

Guarantees
----------
* Read-only: source files are only opened for reading. The only write is the
  explicit ``--json-out`` path requested by the caller.
* Standard library only; deterministic finding order; UTF-8 JSON without BOM.
* Exit code: 0 when no high-severity redline is found (and no finding at all in
  ``--strict`` mode); 1 otherwise (including invalid repository input).

Usage
-----
    python -B scripts/ops/r20-audit-economy-ui.py --repo <仓库根> [--json-out <路径>] [--strict]

``--repo`` may point at the outer ``方块世界/`` directory (containing ``方块长沙/``)
or directly at the inner ``方块长沙/`` directory. Defaults to this script's project
root when omitted.
"""

from __future__ import annotations

import argparse
import bisect
import json
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCHEMA_VERSION = "1.0"
TOOL_NAME = "r20-audit-economy-ui"

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_PROJECT_ROOT = SCRIPT_DIR.parents[1]  # 方块长沙/scripts/ops -> 方块长沙

CHECK_DEFS: tuple[tuple[str, str], ...] = (
    (
        "hardcoded_price_drift",
        "UI 标价必须来自 economy-catalog.mjs 单一真源（禁止残留旧假价与硬编码 ¥ 标价）",
    ),
    (
        "unprotected_pointer_capture",
        "setPointerCapture / releasePointerCapture 必须位于局部 try { ... } catch 保护内",
    ),
    (
        "hud_viewport_breakpoint_risk",
        "HUD 媒体查询不得用 max-height:720px 误伤 1280x720 桌面视口，窄屏固定锚点不得撞底栏/手机 U",
    ),
    (
        "require_paid_gear_integrity",
        "正式钓鱼入口必须保留 requirePaidGear:true 强门禁，零价兼容项不得被默认启用",
    ),
)

INVALIDATION_CONDITIONS: tuple[str, ...] = (
    "工程目录布局或关键文件路径变更（src/*.mjs、src/app.mjs、src/economy-core.mjs、src/economy-catalog.mjs、styles.css 被移动/重命名/改扩展名）时，路径解析与检查范围需要同步更新。",
    "UI 标价改由别的单一真源（如 i18n、JSON 目录、新 catalog 模块）渲染，或 UI/HUD 模块命名不再匹配 UI_MODULE_RE 时，hardcoded_price_drift 的模块范围需要重新标定。",
    "指针捕获改为统一 helper（例如 safeSetPointerCapture）或改用 async/Promise 错误封装而非局部 try/catch 时，静态 try/catch 判定需增加 helper 白名单或改由运行时探针覆盖。",
    "样式迁移到预处理器/JS 注入/非 styles.css 产物（例如只保留构建后的 hash CSS）时，hud_viewport_breakpoint_risk 的静态 CSS 解析不再适用。",
    "钓鱼入口 API 或付费门禁机制重构（beginFishingCast / commitFishingAction / onFishingAction / requirePaidGear 改名或改为服务端校验）时，require_paid_gear_integrity 的锚点正则需要更新。",
    "本工具是只读静态巡检，不执行浏览器；无法证明 CSS 级联最终生效结果、触摸 pointercancel 时序或真实余额交易，发布前仍须配合浏览器/真机探针。",
)

# Directories skipped when looking for styles.css files.
STYLES_SKIP_DIRS = frozenset({
    ".git", "node_modules", "dist", ".python-deps", "__pycache__", "data", "assets",
    "shared-assets", "cities", "scripts", "tests", "deploy", "server",
})

# UI / HUD modules whose price labels must be catalog-driven. Matches stems such as
# economy-ui, expansion-panels-ui, game-hud, hud-motion-a11y, g4-cinema-hud,
# transit-pis-hud, order-sheet-ui, smartphone-os.
UI_MODULE_RE = re.compile(r"(?:^|[-_])(?:ui|hud)(?:[-_.]|$)|^smartphone-os$")

LEGACY_PRICE_RE = re.compile(r"[\u00a5\uffe5]\s*1\.5(?!\d)|(?<![\d.])1\.5\s*元")
UI_YEN_PRICE_RE = re.compile(r"[\u00a5\uffe5]\s*\d+(?:\.\d+)?")

PTR_CALL_RE = re.compile(r"\.(setPointerCapture|releasePointerCapture)\s*(?:\?\.)?\s*\(")
TRY_KEYWORD_RE = re.compile(r"(?<![\w$.])try(?![\w$])")
CATCH_KEYWORD_RE = re.compile(r"catch(?![\w$])")

MEDIA_OPEN_RE = re.compile(r"@media\b", re.IGNORECASE)
MAX_WIDTH_RE = re.compile(r"max-width\s*:\s*(\d+(?:\.\d+)?)\s*px", re.IGNORECASE)
MAX_WIDTH_LE_RE = re.compile(r"width\s*<=\s*(\d+(?:\.\d+)?)\s*px", re.IGNORECASE)
MAX_HEIGHT_720_RE = re.compile(r"max-height\s*:\s*720(?:\.0+)?\s*(?:px)?(?![\d.])", re.IGNORECASE)
CSS_RULE_RE = re.compile(r"([^{}]+)\{([^{}]*)\}")
CSS_TARGET_RE = re.compile(r"#(?:hud-currency-rate|target-bearing|route-card)(?![\w-])")
NARROW_MAX_WIDTH_PX = 720.0

# ---------------------------------------------------------------------------
# Generic helpers
# ---------------------------------------------------------------------------


def _blank_preserve_newlines(span: str) -> str:
    return re.sub(r"[^\n]", " ", span)


def _normalize_newlines(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _read_text(path: Path) -> str:
    return _normalize_newlines(path.read_text(encoding="utf-8-sig"))


def _line_starts(text: str) -> list[int]:
    starts = [0]
    for match in re.finditer(r"\n", text):
        starts.append(match.end())
    return starts


def _offset_to_line_col(starts: list[int], offset: int) -> tuple[int, int]:
    index = bisect.bisect_right(starts, offset) - 1
    if index < 0:
        index = 0
    return index + 1, offset - starts[index] + 1


def _snippet(lines: list[str], line_no: int, col_no: int, max_len: int = 220) -> str:
    if line_no < 1 or line_no > len(lines):
        return ""
    raw_line = lines[line_no - 1]
    stripped = raw_line.strip()
    if len(stripped) <= max_len:
        return stripped
    leading = len(raw_line) - len(raw_line.lstrip())
    idx = max(0, (col_no - 1) - leading)
    start = max(0, idx - 80)
    end = min(len(stripped), idx + 120)
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(stripped) else ""
    return prefix + stripped[start:end] + suffix


def _finding(
    rule: str,
    severity: str,
    file: str,
    line: int,
    column: int,
    snippet: str,
    message: str,
    **extra: Any,
) -> dict[str, Any]:
    item: dict[str, Any] = {
        "rule": rule,
        "severity": severity,
        "file": file,
        "line": int(line),
        "column": int(column),
        "snippet": snippet,
        "message": message,
    }
    for key, value in extra.items():
        if value is not None:
            item[key] = value
    return item


def _anchor_in(
    rel: str,
    text_no_comments: str,
    lines: list[str],
    starts: list[int],
    pattern: str | re.Pattern[str],
    base_offset: int = 0,
    fallback_line: int = 1,
) -> tuple[int, int, str]:
    regex = re.compile(pattern) if isinstance(pattern, str) else pattern
    match = regex.search(text_no_comments)
    if not match:
        return fallback_line, 1, _snippet(lines, fallback_line, 1)
    line_no, col_no = _offset_to_line_col(starts, base_offset + match.start())
    return line_no, col_no, _snippet(lines, line_no, col_no)


# ---------------------------------------------------------------------------
# Minimal JS lexer: comment stripping + structural masking
# ---------------------------------------------------------------------------

_JS_CODE_SPECIAL_RE = re.compile(r'["\'`/{}]')
_JS_TEMPLATE_SPECIAL_RE = re.compile(r"[`\\]|\$\{")
_JS_REGEX_PREV_CHARS = frozenset("(,=:[!&|?{};+-*%^~<>")
_JS_REGEX_PREV_WORDS = frozenset({
    "return", "typeof", "instanceof", "in", "of", "new", "delete", "void",
    "throw", "case", "do", "else", "yield", "await",
})


def _regex_allowed(tail: str) -> bool:
    j = len(tail) - 1
    while j >= 0 and tail[j] in " \t\r\n":
        j -= 1
    if j < 0:
        return True
    ch = tail[j]
    if ch in _JS_REGEX_PREV_CHARS:
        return True
    if ch.isalnum() or ch in "_$":
        k = j
        while k >= 0 and (tail[k].isalnum() or tail[k] in "_$"):
            k -= 1
        return tail[k + 1:j + 1] in _JS_REGEX_PREV_WORDS
    return False


def _scan_quoted(text: str, start: int, quote: str) -> int | None:
    j = start + 1
    n = len(text)
    while j < n:
        ch = text[j]
        if ch == "\\":
            j += 2
            continue
        if ch == quote:
            return j + 1
        if ch == "\n":
            return None
        j += 1
    return None


def _scan_regex(text: str, start: int) -> int | None:
    j = start + 1
    n = len(text)
    in_class = False
    while j < n:
        ch = text[j]
        if ch == "\\":
            j += 2
            continue
        if ch == "\n":
            return None
        if in_class:
            if ch == "]":
                in_class = False
        elif ch == "[":
            in_class = True
        elif ch == "/":
            j += 1
            while j < n and text[j].isalpha():
                j += 1
            return j
        j += 1
    return None


def analyze_js(text: str) -> tuple[str, str]:
    """Return ``(masked, no_comments)`` with the same length/newlines as ``text``.

    ``masked`` blanks comments, string/template/regex literal content so braces,
    identifiers and calls can be matched structurally. ``no_comments`` blanks only
    comments (strings remain readable for literal price/gate detection).
    """
    masked_parts: list[str] = []
    no_comment_parts: list[str] = []
    n = len(text)
    i = 0
    mode = "code"
    expr_depths: list[int] = []
    tail = ""

    def push_code(chunk: str) -> None:
        nonlocal tail
        if not chunk:
            return
        masked_parts.append(chunk)
        no_comment_parts.append(chunk)
        tail = (tail + chunk)[-64:]

    def push_blank(span: str, *, keep_in_nocomment: bool, tail_marker: str | None = None) -> None:
        nonlocal tail
        masked_parts.append(_blank_preserve_newlines(span))
        no_comment_parts.append(span if keep_in_nocomment else _blank_preserve_newlines(span))
        if tail_marker is not None:
            tail = (tail + tail_marker)[-64:]

    while i < n:
        if mode == "template":
            match = _JS_TEMPLATE_SPECIAL_RE.search(text, i)
            if not match:
                push_blank(text[i:], keep_in_nocomment=True)
                i = n
                break
            if match.start() > i:
                push_blank(text[i:match.start()], keep_in_nocomment=True)
            i = match.start()
            if text[i] == "\\":
                end = min(n, i + 2)
                push_blank(text[i:end], keep_in_nocomment=True)
                i = end
            elif text[i] == "`":
                masked_parts.append(" ")
                no_comment_parts.append("`")
                tail = (tail + ")")[-64:]
                i += 1
                mode = "code"
            else:  # "${"
                masked_parts.append("  ")
                no_comment_parts.append("${")
                tail = "("
                i += 2
                expr_depths.append(0)
                mode = "code"
            continue

        match = _JS_CODE_SPECIAL_RE.search(text, i)
        if not match:
            push_code(text[i:])
            break
        if match.start() > i:
            push_code(text[i:match.start()])
        i = match.start()
        ch = text[i]

        if ch in ('"', "'"):
            end = _scan_quoted(text, i, ch)
            if end is None:
                push_code(ch)
                tail = (tail + ch)[-64:]
                i += 1
            else:
                push_blank(text[i:end], keep_in_nocomment=True, tail_marker=")")
                i = end
            continue

        if ch == "`":
            masked_parts.append(" ")
            no_comment_parts.append("`")
            i += 1
            mode = "template"
            continue

        if ch == "/":
            nxt = text[i + 1] if i + 1 < n else ""
            if nxt == "/":
                end = text.find("\n", i)
                if end == -1:
                    end = n
                push_blank(text[i:end], keep_in_nocomment=False)
                i = end
                continue
            if nxt == "*":
                end_idx = text.find("*/", i + 2)
                end = n if end_idx == -1 else end_idx + 2
                push_blank(text[i:end], keep_in_nocomment=False)
                i = end
                continue
            if _regex_allowed(tail):
                end = _scan_regex(text, i)
                if end is not None:
                    push_blank(text[i:end], keep_in_nocomment=True, tail_marker=")")
                    i = end
                    continue
            push_code(ch)
            tail = (tail + ch)[-64:]
            i += 1
            continue

        if ch == "{":
            if expr_depths:
                expr_depths[-1] += 1
            push_code(ch)
            i += 1
            continue

        if ch == "}":
            if expr_depths and expr_depths[-1] == 0:
                masked_parts.append(" ")
                no_comment_parts.append("}")
                expr_depths.pop()
                i += 1
                mode = "template"
                continue
            if expr_depths:
                expr_depths[-1] -= 1
            push_code(ch)
            i += 1
            continue

        # Unreachable, kept for safety.
        push_code(ch)
        i += 1

    return "".join(masked_parts), "".join(no_comment_parts)


# ---------------------------------------------------------------------------
# Project resolution & shared source cache
# ---------------------------------------------------------------------------


def resolve_project_root(repo_arg: str | None) -> tuple[Path, Path, str]:
    raw_input = Path(repo_arg).expanduser() if repo_arg else DEFAULT_PROJECT_ROOT
    if not raw_input.is_absolute():
        raw_input = Path.cwd() / raw_input
    repo_input = raw_input.resolve()
    if repo_input.is_dir():
        outer_candidate = repo_input / "方块长沙"
        if (outer_candidate / "src").is_dir():
            return repo_input, outer_candidate.resolve(), "outer"
        if (repo_input / "src").is_dir():
            return repo_input, repo_input, "inner"
        if outer_candidate.is_dir():
            return repo_input, outer_candidate.resolve(), "outer"
    return repo_input, repo_input, "unknown"


class SourceCache:
    def __init__(self, project_root: Path) -> None:
        self.project_root = project_root
        self._texts: dict[Path, str] = {}
        self._analyses: dict[Path, tuple[str, str]] = {}
        self._meta: dict[Path, tuple[list[str], list[int]]] = {}

    def text(self, path: Path) -> str:
        if path not in self._texts:
            self._texts[path] = _read_text(path)
        return self._texts[path]

    def analyze(self, path: Path) -> tuple[str, str]:
        if path not in self._analyses:
            self._analyses[path] = analyze_js(self.text(path))
        return self._analyses[path]

    def lines_starts(self, path: Path) -> tuple[list[str], list[int]]:
        if path not in self._meta:
            text = self.text(path)
            self._meta[path] = (text.splitlines(), _line_starts(text))
        return self._meta[path]

    def rel(self, path: Path) -> str:
        try:
            return path.relative_to(self.project_root).as_posix()
        except ValueError:
            return path.as_posix()


# ---------------------------------------------------------------------------
# Check 1: hardcoded_price_drift
# ---------------------------------------------------------------------------


def check_hardcoded_price_drift(
    cache: SourceCache, top_mjs: list[Path]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    scanned = 0
    ui_modules: list[str] = []
    excluded = "src/economy-catalog.mjs"

    for path in top_mjs:
        if path.name == "economy-catalog.mjs":
            continue
        scanned += 1
        rel = cache.rel(path)
        is_ui = bool(UI_MODULE_RE.search(path.stem))
        if is_ui:
            ui_modules.append(rel)
        raw_text = cache.text(path)
        has_yen = "\u00a5" in raw_text or "\uffe5" in raw_text
        has_legacy_hint = "1.5" in raw_text and (has_yen or "\u5143" in raw_text)
        has_yen_hint = is_ui and has_yen
        if not has_legacy_hint and not has_yen_hint:
            continue
        _, no_comments = cache.analyze(path)
        raw_lines, _ = cache.lines_starts(path)
        no_comment_lines = no_comments.splitlines()

        for line_no, line in enumerate(no_comment_lines, 1):
            if not line.strip():
                continue
            legacy_spans: list[tuple[int, int]] = []
            for match in LEGACY_PRICE_RE.finditer(line):
                legacy_spans.append((match.start(), match.end()))
                literal = match.group(0)
                findings.append(
                    _finding(
                        "legacy_fake_price",
                        "high",
                        rel,
                        line_no,
                        match.start() + 1,
                        _snippet(raw_lines, line_no, match.start() + 1),
                        f"残留旧假价/货币字面量 {literal!r}；长沙币 1:1 物价必须从 src/economy-catalog.mjs 读取。",
                        literal=literal,
                    )
                )
            if not is_ui:
                continue
            for match in UI_YEN_PRICE_RE.finditer(line):
                if any(start <= match.start() < end or match.start() <= start < match.end()
                       for start, end in legacy_spans):
                    continue
                literal = match.group(0)
                findings.append(
                    _finding(
                        "ui_hardcoded_yen_price",
                        "high",
                        rel,
                        line_no,
                        match.start() + 1,
                        _snippet(raw_lines, line_no, match.start() + 1),
                        f"UI/HUD 模块直接写死 {literal!r} 标价，脱离 src/economy-catalog.mjs 单一真源。",
                        literal=literal,
                    )
                )

    findings.sort(key=lambda item: (item["file"], item["line"], item["column"], item["rule"]))
    evidence = {
        "files_scanned": scanned,
        "excluded_files": [excluded],
        "ui_module_pattern": UI_MODULE_RE.pattern,
        "ui_modules_scanned": sorted(ui_modules),
        "rules": ["legacy_fake_price", "ui_hardcoded_yen_price"],
    }
    return findings, evidence


# ---------------------------------------------------------------------------
# Check 2: unprotected_pointer_capture
# ---------------------------------------------------------------------------


def protected_try_intervals(masked: str) -> list[tuple[int, int]]:
    intervals: list[tuple[int, int]] = []
    n = len(masked)
    for match in TRY_KEYWORD_RE.finditer(masked):
        j = match.end()
        while j < n and masked[j].isspace():
            j += 1
        if j >= n or masked[j] != "{":
            continue
        open_idx = j
        depth = 0
        k = open_idx
        while k < n:
            ch = masked[k]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    break
            k += 1
        if depth != 0 or k >= n:
            continue
        close_idx = k
        cursor = close_idx + 1
        while cursor < n and masked[cursor].isspace():
            cursor += 1
        catch_match = CATCH_KEYWORD_RE.match(masked, cursor)
        if not catch_match:
            continue
        cursor = catch_match.end()
        while cursor < n and masked[cursor].isspace():
            cursor += 1
        if cursor < n and masked[cursor] == "(":
            paren_depth = 0
            while cursor < n:
                if masked[cursor] == "(":
                    paren_depth += 1
                elif masked[cursor] == ")":
                    paren_depth -= 1
                    if paren_depth == 0:
                        cursor += 1
                        break
                cursor += 1
            while cursor < n and masked[cursor].isspace():
                cursor += 1
        if cursor < n and masked[cursor] == "{":
            intervals.append((open_idx, close_idx))
    return intervals


def check_unprotected_pointer_capture(
    cache: SourceCache, all_mjs: list[Path]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    calls_total = 0
    protected_total = 0
    files_scanned = 0
    files_with_calls: set[str] = set()

    for path in all_mjs:
        files_scanned += 1
        raw_text = cache.text(path)
        if "PointerCapture" not in raw_text:
            continue
        masked, _ = cache.analyze(path)
        intervals = protected_try_intervals(masked)
        rel = cache.rel(path)
        raw_lines, starts = cache.lines_starts(path)
        for match in PTR_CALL_RE.finditer(masked):
            calls_total += 1
            api = match.group(1)
            position = match.start()
            if any(open_idx < position < close_idx for open_idx, close_idx in intervals):
                protected_total += 1
                continue
            line_no, col_no = _offset_to_line_col(starts, position)
            snippet = _snippet(raw_lines, line_no, col_no)
            files_with_calls.add(rel)
            findings.append(
                _finding(
                    "unprotected_pointer_capture",
                    "high",
                    rel,
                    line_no,
                    col_no,
                    snippet,
                    f"{api} 调用不在局部 try {{ ... }} catch 块内；pointercancel/lostpointercapture 后浏览器会抛 NotFoundError（R9/R13 根因）。",
                    api=api,
                    protected_by_try_catch=False,
                )
            )

    findings.sort(key=lambda item: (item["file"], item["line"], item["column"], item["api"]))
    evidence = {
        "calls_total": calls_total,
        "protected_calls": protected_total,
        "unprotected_calls": len(findings),
        "files_scanned": files_scanned,
        "files_with_unprotected_calls": sorted(files_with_calls),
        "covered_apis": ["setPointerCapture", "releasePointerCapture"],
        "call_pattern": PTR_CALL_RE.pattern,
    }
    return findings, evidence


# ---------------------------------------------------------------------------
# Check 3: hud_viewport_breakpoint_risk
# ---------------------------------------------------------------------------


def find_stylesheets(project_root: Path) -> list[Path]:
    candidates: list[Path] = []
    root_css = project_root / "styles.css"
    if root_css.is_file():
        candidates.append(root_css)
    src_dir = project_root / "src"
    if src_dir.is_dir():
        candidates.extend(sorted(src_dir.rglob("styles.css")))
    # Subdirectories up to depth 2 ("sub/styles.css", "packages/ui/styles.css").
    try:
        for entry in sorted(project_root.iterdir()):
            if not entry.is_dir() or entry.name in STYLES_SKIP_DIRS:
                continue
            direct = entry / "styles.css"
            if direct.is_file():
                candidates.append(direct)
            try:
                for child in sorted(entry.iterdir()):
                    if child.is_dir() and child.name not in STYLES_SKIP_DIRS:
                        nested = child / "styles.css"
                        if nested.is_file():
                            candidates.append(nested)
            except OSError:
                continue
    except OSError:
        pass
    unique: list[Path] = []
    seen: set[str] = set()
    for path in candidates:
        key = str(path.resolve()).lower() if sys.platform == "win32" else str(path.resolve())
        if key not in seen:
            seen.add(key)
            unique.append(path)
    return sorted(unique)


def strip_css_comments_and_strings(text: str) -> str:
    pattern = re.compile(
        r"/\*.*?\*/|\"(?:\\.|[^\"\\\n])*\"|'(?:\\.|[^'\\\n])*'",
        re.DOTALL,
    )
    return pattern.sub(lambda match: _blank_preserve_newlines(match.group(0)), text)


def _px_value(value: str) -> float | None:
    cleaned = re.sub(r"!important\s*$", "", value.strip(), flags=re.IGNORECASE).strip()
    match = re.fullmatch(r"(-?\d+(?:\.\d+)?)px", cleaned, flags=re.IGNORECASE)
    return float(match.group(1)) if match else None


def _parse_declarations(raw: str) -> dict[str, str]:
    decls: dict[str, str] = {}
    for part in raw.split(";"):
        if ":" not in part:
            continue
        prop, value = part.split(":", 1)
        prop = prop.strip().lower()
        if not prop:
            continue
        value = re.sub(r"!important\s*$", "", value.strip(), flags=re.IGNORECASE).strip()
        decls[prop] = value
    return decls


def check_hud_viewport_breakpoint_risk(
    cache: SourceCache, stylesheets: list[Path]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    stylesheet_files = [cache.rel(path) for path in stylesheets]
    media_queries_scanned = 0
    narrow_rules_scanned = 0
    max_height_hits = 0

    if not stylesheets:
        findings.append(
            _finding(
                "stylesheet_missing",
                "high",
                "styles.css",
                1,
                1,
                "",
                "未找到 styles.css（根目录或子目录）；无法核验 HUD 媒体查询红线。",
            )
        )
        evidence = {
            "stylesheet_files": [],
            "media_queries_scanned": 0,
            "narrow_hud_rules_scanned": 0,
            "max_height_720_hits": 0,
        }
        return findings, evidence

    for path in stylesheets:
        raw = cache.text(path)
        structure = strip_css_comments_and_strings(raw)
        raw_lines, starts = cache.lines_starts(path)
        rel = cache.rel(path)

        for media_match in MEDIA_OPEN_RE.finditer(structure):
            brace_index = structure.find("{", media_match.end())
            if brace_index == -1:
                continue
            condition_raw = raw[media_match.end():brace_index]
            condition = " ".join(condition_raw.split())
            media_line, media_col = _offset_to_line_col(starts, media_match.start())
            media_snippet = _snippet(raw_lines, media_line, media_col)

            depth = 0
            k = brace_index
            while k < len(structure):
                ch = structure[k]
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        break
                k += 1
            if depth != 0 or k >= len(structure):
                continue
            body_start = brace_index + 1
            body_end = k
            media_queries_scanned += 1

            max_height_match = MAX_HEIGHT_720_RE.search(condition)
            if max_height_match:
                max_height_hits += 1
                body = structure[body_start:body_end]
                affected = sorted({
                    match.group(0)
                    for match in CSS_TARGET_RE.finditer(body)
                })
                findings.append(
                    _finding(
                        "media_max_height_720",
                        "high",
                        rel,
                        media_line,
                        media_col,
                        media_snippet,
                        "媒体查询 max-height:720px 会误伤标准 1280x720 桌面视口，导致 #route-card 被挪到底部右侧并撞上手机 U（R4/R19 实证）。",
                        media_query=condition,
                        affected_selectors=affected,
                        matched=max_height_match.group(0).strip(),
                    )
                )

            max_widths = [float(value) for value in MAX_WIDTH_RE.findall(condition)]
            max_widths += [float(value) for value in MAX_WIDTH_LE_RE.findall(condition)]
            if not max_widths:
                continue
            narrow_limit = min(max_widths)
            if narrow_limit > NARROW_MAX_WIDTH_PX:
                continue

            body = structure[body_start:body_end]
            body_base = body_start
            for rule_match in CSS_RULE_RE.finditer(body):
                selector_text = " ".join(rule_match.group(1).split())
                if not selector_text or selector_text.startswith("@"):
                    continue
                if not CSS_TARGET_RE.search(selector_text):
                    continue
                narrow_rules_scanned += 1
                declarations = _parse_declarations(rule_match.group(2))
                if not declarations:
                    continue

                fixed_bottom = _px_value(declarations.get("bottom", ""))
                fixed_top = _px_value(declarations.get("top", ""))
                fixed_width = _px_value(declarations.get("width", ""))
                fixed_max_width = _px_value(declarations.get("max-width", ""))
                anchored_px = any(
                    key in declarations and _px_value(declarations[key]) is not None
                    for key in ("left", "right")
                )

                risk_reasons: list[str] = []
                if fixed_bottom is not None and fixed_width is not None:
                    risk_reasons.append(
                        f"窄屏媒体查询内固定 bottom:{declarations['bottom']} + width:{declarations['width']} 易与底栏/手机 U 重叠"
                    )
                elif fixed_bottom is not None and anchored_px and "width" not in declarations and "max-width" not in declarations:
                    risk_reasons.append(
                        f"窄屏媒体查询内固定 bottom:{declarations['bottom']} + 左右锚点且未声明 width/max-width，易溢出或撞底栏/手机 U"
                    )
                if fixed_top is not None and fixed_width is not None and anchored_px:
                    risk_reasons.append(
                        f"窄屏媒体查询内固定 top:{declarations['top']} + width:{declarations['width']} + 左右锚点易与顶栏/小地图重叠"
                    )
                if fixed_max_width is not None and fixed_max_width > narrow_limit and fixed_width is None and fixed_bottom is not None:
                    risk_reasons.append(
                        f"窄屏断点 {narrow_limit:g}px 下 max-width:{declarations['max-width']} 超出视口宽度"
                    )
                if not risk_reasons:
                    continue

                selector_raw = rule_match.group(1)
                leading_ws = len(selector_raw) - len(selector_raw.lstrip())
                rule_offset = body_base + rule_match.start(1) + leading_ws
                line_no, col_no = _offset_to_line_col(starts, rule_offset)
                selector_clean = rule_match.group(1).strip()
                line_start = starts[line_no - 1]
                line_snippet = _snippet(raw_lines, line_no, col_no)
                # For single-line CSS the rule may start mid-line; include its own text if too short.
                if len(line_snippet) < 24 and selector_clean:
                    declaration_snippet = " ".join(rule_match.group(2).split())[:160]
                    line_snippet = f"{selector_clean} {{ {declaration_snippet} }}"
                _ = line_start
                findings.append(
                    _finding(
                        "narrow_hud_rule_risk",
                        "medium",
                        rel,
                        line_no,
                        col_no,
                        line_snippet,
                        "；".join(risk_reasons) + "。",
                        media_query=condition,
                        max_width_px=narrow_limit,
                        selector=selector_clean,
                        declarations=" ".join(rule_match.group(2).split()),
                        risk="；".join(risk_reasons),
                    )
                )

    findings.sort(key=lambda item: (item["file"], item["line"], item["column"], item["rule"], item.get("selector", "")))
    evidence = {
        "stylesheet_files": stylesheet_files,
        "media_queries_scanned": media_queries_scanned,
        "narrow_hud_rules_scanned": narrow_rules_scanned,
        "max_height_720_hits": max_height_hits,
        "target_selectors": ["#hud-currency-rate", "#target-bearing", "#route-card"],
        "narrow_max_width_px": NARROW_MAX_WIDTH_PX,
    }
    return findings, evidence


# ---------------------------------------------------------------------------
# Check 4: require_paid_gear_integrity
# ---------------------------------------------------------------------------


def find_function_body(masked: str, name: str) -> tuple[int, int, int] | None:
    """Locate ``function <name>(...) { ... }`` and return (header, open, close)."""
    pattern = re.compile(r"(?<![\w$.])function\s+" + re.escape(name) + r"\s*\(")
    match = pattern.search(masked)
    if not match:
        return None
    depth = 1
    j = match.end()
    n = len(masked)
    while j < n and depth:
        ch = masked[j]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        j += 1
    if depth != 0:
        return None
    while j < n and masked[j] != "{":
        j += 1
    if j >= n:
        return None
    open_idx = j
    depth = 0
    k = open_idx
    while k < n:
        ch = masked[k]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                break
        k += 1
    if depth != 0:
        return None
    return match.start(), open_idx, k


def catalog_product_price(no_comments: str, sku: str) -> int | None:
    # Direct literal keys first (e.g. 'plain-bait-pack'), then computed constants
    # such as [FISHING_ROD_RENTAL_SKU] where const FISHING_ROD_RENTAL_SKU = 'rod-rental'.
    key_specs = [r"['\"]" + re.escape(sku) + r"['\"]"]
    const_pattern = re.compile(
        r"(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*['\"]" + re.escape(sku) + r"['\"]"
    )
    for const_match in const_pattern.finditer(no_comments):
        key_specs.append(r"\[\s*" + re.escape(const_match.group(1)) + r"\s*\]")

    for key_spec in key_specs:
        pattern = re.compile(key_spec + r"\s*:\s*product\s*\(")
        match = pattern.search(no_comments)
        if not match:
            continue
        start = match.end() - 1
        depth = 0
        j = start
        n = len(no_comments)
        while j < n:
            ch = no_comments[j]
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        if depth != 0:
            continue
        inner = no_comments[start + 1:j]
        args: list[str] = []
        current: list[str] = []
        nested = 0
        quote: str | None = None
        i = 0
        while i < len(inner):
            ch = inner[i]
            if quote:
                current.append(ch)
                if ch == "\\" and i + 1 < len(inner):
                    current.append(inner[i + 1])
                    i += 2
                    continue
                if ch == quote:
                    quote = None
            else:
                if ch in ("'", '"', "`"):
                    quote = ch
                    current.append(ch)
                elif ch in "([{":
                    nested += 1
                    current.append(ch)
                elif ch in ")]}":
                    nested -= 1
                    current.append(ch)
                elif ch == "," and nested == 0:
                    args.append("".join(current).strip())
                    current = []
                else:
                    current.append(ch)
            i += 1
        args.append("".join(current).strip())
        if len(args) < 2:
            continue
        price_match = re.fullmatch(r"(\d+)", args[1])
        if price_match:
            return int(price_match.group(1))
    return None


def check_require_paid_gear_integrity(
    cache: SourceCache,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    subchecks: list[dict[str, Any]] = []
    project_root = cache.project_root
    app_path = project_root / "src" / "app.mjs"
    core_path = project_root / "src" / "economy-core.mjs"
    catalog_path = project_root / "src" / "economy-catalog.mjs"
    world_path = project_root / "src" / "world.mjs"

    def subcheck(check_id: str, ok: bool, file: str, detail: str, anchor: tuple[int, int, str] | None = None) -> None:
        item: dict[str, Any] = {
            "id": check_id,
            "status": "pass" if ok else "fail",
            "file": file,
            "detail": detail,
        }
        if anchor:
            item["line"] = anchor[0]
            item["snippet"] = anchor[2]
        subchecks.append(item)

    def missing_file(rel: str, check_id: str, message: str) -> None:
        findings.append(_finding("required_file_missing", "high", rel, 1, 1, "", message))
        subcheck(check_id, False, rel, message)

    app_ready = app_path.is_file()
    core_ready = core_path.is_file()
    catalog_ready = catalog_path.is_file()

    # --- app.mjs: formal entry gate + world wiring -------------------------
    if not app_ready:
        missing_file("src/app.mjs", "app_forces_require_paid_gear", "缺少 src/app.mjs，无法核验正式钓鱼入口的 requirePaidGear:true 强门禁。")
        subcheck("app_wires_on_fishing_action", False, "src/app.mjs", "缺少 src/app.mjs，无法核验 onFishingAction 接线。")
    else:
        app_raw = cache.text(app_path)
        app_masked, app_no_comments = cache.analyze(app_path)
        app_lines, app_starts = cache.lines_starts(app_path)

        span = find_function_body(app_masked, "commitFishingAction")
        gate_ok = False
        gate_anchor: tuple[int, int, str] | None = None
        if span is None:
            gate_anchor = _anchor_in("src/app.mjs", app_no_comments, app_lines, app_starts,
                                     r"beginFishingCast", fallback_line=1)
            findings.append(
                _finding(
                    "app_paid_gear_gate_missing",
                    "high",
                    "src/app.mjs",
                    gate_anchor[0],
                    gate_anchor[1],
                    gate_anchor[2],
                    "未找到 commitFishingAction，无法确认 beginFishingCast 入口强制 requirePaidGear:true。",
                )
            )
        else:
            header, open_idx, close_idx = span
            body_no_comments = app_no_comments[open_idx:close_idx + 1]
            gate_match = re.search(
                r"method\s*===\s*['\"]beginFishingCast['\"][\s\S]{0,200}?requirePaidGear\s*:\s*true",
                body_no_comments,
            )
            if gate_match:
                gate_ok = True
                gate_anchor = _anchor_in("src/app.mjs", body_no_comments, app_lines, app_starts,
                                         r"method\s*===\s*['\"]beginFishingCast['\"]", base_offset=open_idx)
            else:
                gate_anchor = _anchor_in("src/app.mjs", body_no_comments, app_lines, app_starts,
                                         r"beginFishingCast", base_offset=open_idx,
                                         fallback_line=_offset_to_line_col(app_starts, header)[0])
                findings.append(
                    _finding(
                        "app_paid_gear_gate_missing",
                        "high",
                        "src/app.mjs",
                        gate_anchor[0],
                        gate_anchor[1],
                        gate_anchor[2],
                        "commitFishingAction 未在 beginFishingCast 请求上强制注入 requirePaidGear:true；零价兼容竿饵会被正式入口默认启用（产品宪法第 1 条）。",
                    )
                )
        subcheck("app_forces_require_paid_gear", gate_ok, "src/app.mjs",
                 "commitFishingAction 在 beginFishingCast 分支强制 requirePaidGear:true。" if gate_ok
                 else "commitFishingAction 缺少 beginFishingCast -> requirePaidGear:true 强门禁。",
                 gate_anchor)

        explicit_false = re.search(r"requirePaidGear\s*:\s*false", app_no_comments)
        if explicit_false:
            line_no, col_no = _offset_to_line_col(app_starts, explicit_false.start())
            snippet = _snippet(app_lines, line_no, col_no)
            findings.append(
                _finding(
                    "paid_gear_explicitly_disabled",
                    "high",
                    "src/app.mjs",
                    line_no,
                    col_no,
                    snippet,
                    "正式入口显式传入 requirePaidGear:false，绕过产品宪法第 1 条付费钓鱼门禁。",
                )
            )
            subcheck("app_no_explicit_paid_gate_disable", False, "src/app.mjs",
                     "检测到 requirePaidGear:false。", (line_no, col_no, snippet))
        else:
            subcheck("app_no_explicit_paid_gate_disable", True, "src/app.mjs",
                     "未发现 requirePaidGear:false。")

        wiring_match = re.search(r"onFishingAction\s*:\s*[^,}\n]*commitFishingAction\b", app_no_comments)
        world_has_fallback = False
        if world_path.is_file():
            _, world_no_comments = cache.analyze(world_path)
            world_has_fallback = bool(re.search(r"!\s*onFishingAction\b", world_no_comments))
        wiring_ok = wiring_match is not None
        wiring_anchor = None
        if wiring_ok:
            line_no, col_no = _offset_to_line_col(app_starts, wiring_match.start())
            wiring_anchor = (line_no, col_no, _snippet(app_lines, line_no, col_no))
        else:
            wiring_anchor = _anchor_in("src/app.mjs", app_no_comments, app_lines, app_starts,
                                       r"onFishingAction", fallback_line=1)
            findings.append(
                _finding(
                    "world_fishing_action_not_wired",
                    "high",
                    "src/app.mjs",
                    wiring_anchor[0],
                    wiring_anchor[1],
                    wiring_anchor[2],
                    "createWorld 未接入 onFishingAction: commitFishingAction，world.mjs 的 !onFishingAction 零价默认放行分支会被启用。",
                    world_zero_gear_fallback=world_has_fallback,
                )
            )
        subcheck("app_wires_on_fishing_action", wiring_ok, "src/app.mjs",
                 "createWorld 已接入 onFishingAction: commitFishingAction。"
                 if wiring_ok else "createWorld 未接入 onFishingAction: commitFishingAction。",
                 wiring_anchor)

    # --- economy-core.mjs: zero-price block + cast forwarding --------------
    if not core_ready:
        missing_file("src/economy-core.mjs", "core_blocks_zero_price_gear", "缺少 src/economy-core.mjs，无法核验零价兼容项门禁。")
        subcheck("core_cast_forwards_paid_gate", False, "src/economy-core.mjs", "缺少 src/economy-core.mjs。")
    else:
        core_raw = cache.text(core_path)
        core_masked, core_no_comments = cache.analyze(core_path)
        core_lines, core_starts = cache.lines_starts(core_path)

        gear_span = find_function_body(core_masked, "checkFishingGear")
        gear_ok = False
        gear_anchor: tuple[int, int, str] | None = None
        if gear_span is None:
            gear_anchor = _anchor_in("src/economy-core.mjs", core_no_comments, core_lines, core_starts,
                                     r"checkFishingGear", fallback_line=1)
            findings.append(
                _finding(
                    "core_zero_price_block_missing",
                    "high",
                    "src/economy-core.mjs",
                    gear_anchor[0],
                    gear_anchor[1],
                    gear_anchor[2],
                    "未找到 checkFishingGear，无法确认零价兼容竿饵在 requirePaidGear 下被拒绝。",
                )
            )
        else:
            header, open_idx, close_idx = gear_span
            body_no_comments = core_no_comments[open_idx:close_idx + 1]
            zero_block = re.search(
                r"price\s*===\s*0[\s\S]{0,160}?if\s*\(\s*requirePaidGear\s*\)\s*return\s+C\.INSUFFICIENT_STOCK",
                body_no_comments,
            )
            if zero_block:
                gear_ok = True
                gear_anchor = _anchor_in("src/economy-core.mjs", body_no_comments, core_lines, core_starts,
                                         r"price\s*===\s*0", base_offset=open_idx)
            else:
                gear_anchor = _anchor_in("src/economy-core.mjs", body_no_comments, core_lines, core_starts,
                                         r"price\s*===\s*0", base_offset=open_idx,
                                         fallback_line=_offset_to_line_col(core_starts, header)[0])
                findings.append(
                    _finding(
                        "core_zero_price_block_missing",
                        "high",
                        "src/economy-core.mjs",
                        gear_anchor[0],
                        gear_anchor[1],
                        gear_anchor[2],
                        "checkFishingGear 缺少 price===0 + requirePaidGear -> INSUFFICIENT_STOCK 拒绝分支，零价兼容竿饵会被当作可用装备。",
                    )
                )
        subcheck("core_blocks_zero_price_gear", gear_ok, "src/economy-core.mjs",
                 "checkFishingGear 在 requirePaidGear 下拒绝 price===0 的兼容竿饵。"
                 if gear_ok else "checkFishingGear 缺少零价拒绝分支。",
                 gear_anchor)

        cast_span = find_function_body(core_masked, "beginFishingCast")
        cast_ok = False
        cast_anchor: tuple[int, int, str] | None = None
        if cast_span is None:
            cast_anchor = _anchor_in("src/economy-core.mjs", core_no_comments, core_lines, core_starts,
                                     r"beginFishingCast", fallback_line=1)
            findings.append(
                _finding(
                    "core_cast_not_enforcing_paid_gear",
                    "high",
                    "src/economy-core.mjs",
                    cast_anchor[0],
                    cast_anchor[1],
                    cast_anchor[2],
                    "未找到 beginFishingCast，无法确认 requirePaidGear 被传入 checkFishingGear。",
                )
            )
        else:
            header, open_idx, close_idx = cast_span
            body_no_comments = core_no_comments[open_idx:close_idx + 1]
            forwards = re.search(r"checkFishingGear\s*\([^)]*requirePaidGear\b", body_no_comments)
            has_false = re.search(r"requirePaidGear\s*:\s*false", body_no_comments)
            if forwards and not has_false:
                cast_ok = True
                cast_anchor = _anchor_in("src/economy-core.mjs", body_no_comments, core_lines, core_starts,
                                         r"checkFishingGear\s*\(", base_offset=open_idx)
            else:
                cast_anchor = _anchor_in("src/economy-core.mjs", body_no_comments, core_lines, core_starts,
                                         r"checkFishingGear\s*\(", base_offset=open_idx,
                                         fallback_line=_offset_to_line_col(core_starts, header)[0])
                findings.append(
                    _finding(
                        "core_cast_not_enforcing_paid_gear",
                        "high",
                        "src/economy-core.mjs",
                        cast_anchor[0],
                        cast_anchor[1],
                        cast_anchor[2],
                        "beginFishingCast 未把 requirePaidGear 传入 checkFishingGear（或被显式置 false），强门禁失效。",
                    )
                )
        subcheck("core_cast_forwards_paid_gate", cast_ok, "src/economy-core.mjs",
                 "beginFishingCast 将 requirePaidGear === true 传给 checkFishingGear。"
                 if cast_ok else "beginFishingCast 未转发 requirePaidGear 门禁。",
                 cast_anchor)

        core_false = re.search(r"requirePaidGear\s*:\s*false", core_no_comments)
        if core_false:
            line_no, col_no = _offset_to_line_col(core_starts, core_false.start())
            snippet = _snippet(core_lines, line_no, col_no)
            findings.append(
                _finding(
                    "paid_gear_explicitly_disabled",
                    "high",
                    "src/economy-core.mjs",
                    line_no,
                    col_no,
                    snippet,
                    "economy-core 显式传入 requirePaidGear:false，绕过付费钓鱼门禁。",
                )
            )
            subcheck("core_no_explicit_paid_gate_disable", False, "src/economy-core.mjs",
                     "检测到 requirePaidGear:false。", (line_no, col_no, snippet))
        else:
            subcheck("core_no_explicit_paid_gate_disable", True, "src/economy-core.mjs",
                     "未发现 requirePaidGear:false。")

    # --- economy-catalog.mjs: zero-price compatibility items ---------------
    if not catalog_ready:
        missing_file("src/economy-catalog.mjs", "catalog_zero_price_compat", "缺少 src/economy-catalog.mjs，无法核验零价兼容项与付费竿饵定价。")
    else:
        catalog_raw = cache.text(catalog_path)
        catalog_masked, catalog_no_comments = cache.analyze(catalog_path)
        catalog_lines, catalog_starts = cache.lines_starts(catalog_path)
        prices = {
            sku: catalog_product_price(catalog_no_comments, sku)
            for sku in ("basic-rod", "plain-bait", "rod-rental", "plain-bait-pack")
        }
        compat_ok = prices["basic-rod"] == 0 and prices["plain-bait"] == 0
        paid_ok = (prices["rod-rental"] is not None and prices["rod-rental"] > 0
                   and prices["plain-bait-pack"] is not None and prices["plain-bait-pack"] > 0)
        if not compat_ok:
            anchor = _anchor_in("src/economy-catalog.mjs", catalog_no_comments, catalog_lines, catalog_starts,
                                r"['\"]basic-rod['\"]|['\"]plain-bait['\"]", fallback_line=1)
            findings.append(
                _finding(
                    "catalog_zero_price_compat_changed",
                    "high",
                    "src/economy-catalog.mjs",
                    anchor[0],
                    anchor[1],
                    anchor[2],
                    "目录零价兼容项（basic-rod / plain-bait）不再是 price=0 或缺失，兼容枚举与付费门禁假设失效，需人工复核（产品宪法第 1 条）。",
                    parsed_prices=prices,
                )
            )
        if not paid_ok:
            anchor = _anchor_in("src/economy-catalog.mjs", catalog_no_comments, catalog_lines, catalog_starts,
                                r"['\"]rod-rental['\"]|['\"]plain-bait-pack['\"]", fallback_line=1)
            findings.append(
                _finding(
                    "catalog_paid_gear_price_invalid",
                    "high",
                    "src/economy-catalog.mjs",
                    anchor[0],
                    anchor[1],
                    anchor[2],
                    "付费入门竿饵（rod-rental / plain-bait-pack）价格缺失或不为正，无法形成 1:1 付费钓鱼闭环。",
                    parsed_prices=prices,
                )
            )
        default_match = re.search(
            r"DEFAULT_FISHING_LOADOUT\s*=\s*Object\.freeze\s*\(\s*\{\s*rodSku\s*:\s*['\"]([^'\"]+)['\"]\s*,\s*baitSku\s*:\s*['\"]([^'\"]+)['\"]",
            catalog_no_comments,
        )
        default_loadout = (
            {"rodSku": default_match.group(1), "baitSku": default_match.group(2)}
            if default_match else None
        )
        compat_sub_ok = compat_ok and paid_ok
        anchor = None
        if default_match:
            line_no, col_no = _offset_to_line_col(catalog_starts, default_match.start())
            anchor = (line_no, col_no, _snippet(catalog_lines, line_no, col_no))
        subcheck(
            "catalog_zero_price_compat",
            compat_sub_ok,
            "src/economy-catalog.mjs",
            f"零价兼容项 basic-rod={prices['basic-rod']}、plain-bait={prices['plain-bait']}；付费竿饵 rod-rental={prices['rod-rental']}、plain-bait-pack={prices['plain-bait-pack']}；默认旧 loadout={default_loadout}，正式入口由 requirePaidGear:true 拦截。",
            anchor,
        )

    findings.sort(key=lambda item: (item["file"], item["line"], item["column"], item["rule"]))
    evidence = {"subchecks": subchecks}
    return findings, evidence


# ---------------------------------------------------------------------------
# Report assembly / CLI
# ---------------------------------------------------------------------------


def _severity_counts(findings: list[dict[str, Any]]) -> dict[str, int]:
    counts = {"high": 0, "medium": 0, "low": 0}
    for item in findings:
        severity = item.get("severity", "high")
        counts[severity] = counts.get(severity, 0) + 1
    return counts


def _check_status(findings: list[dict[str, Any]]) -> str:
    if not findings:
        return "pass"
    if any(item.get("severity") == "high" for item in findings):
        return "fail"
    return "warn"


def _check_invalidation(check_id: str) -> list[str]:
    mapping = {
        "hardcoded_price_drift": [INVALIDATION_CONDITIONS[1]],
        "unprotected_pointer_capture": [INVALIDATION_CONDITIONS[2]],
        "hud_viewport_breakpoint_risk": [INVALIDATION_CONDITIONS[3]],
        "require_paid_gear_integrity": [INVALIDATION_CONDITIONS[4]],
    }
    return mapping.get(check_id, []) + [INVALIDATION_CONDITIONS[5]]


def _missing_report(repo_input: Path, project_root: Path, layout: str, strict: bool) -> dict[str, Any]:
    missing = ["src (目录缺失或 --repo 无法解析到 方块长沙/src)"]
    checks: list[dict[str, Any]] = []
    for check_id, title in CHECK_DEFS:
        finding = _finding(
            "required_path_missing",
            "high",
            "src",
            1,
            1,
            "",
            f"无法解析工程根目录下的 src/：input={repo_input.as_posix()} resolved={project_root.as_posix()} layout={layout}",
        )
        checks.append({
            "id": check_id,
            "title": title,
            "status": "fail",
            "applicable": False,
            "severity": "high",
            "files_scanned": 0,
            "findings": [finding],
            "evidence": {},
            "invalidation_conditions": _check_invalidation(check_id),
        })
    summary = {
        "status": "fail",
        "strict": strict,
        "checks_total": len(checks),
        "checks_passed": 0,
        "checks_warned": 0,
        "checks_failed": len(checks),
        "findings_total": len(checks),
        "findings_high": len(checks),
        "findings_medium": 0,
        "findings_low": 0,
    }
    applicability = {
        "applicable": False,
        "reason": "未能解析到包含 src/ 的 方块长沙 工程根目录（支持外层 方块世界/ 或内层 方块长沙/）。",
        "input_repo": repo_input.as_posix(),
        "project_root": project_root.as_posix(),
        "repo_layout": layout,
        "required_paths": {"src": False},
        "missing_paths": missing,
    }
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL_NAME,
        "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "duration_ms": 0.0,
        "strict": strict,
        "repo": {
            "input": repo_input.as_posix(),
            "project_root": project_root.as_posix(),
            "layout": layout,
        },
        "applicability": applicability,
        "invalidation_conditions": list(INVALIDATION_CONDITIONS),
        "summary": summary,
        "status": "fail",
        "checks": checks,
    }


def run_audit(repo_arg: str | None, strict: bool) -> dict[str, Any]:
    started = time.perf_counter()
    repo_input, project_root, layout = resolve_project_root(repo_arg)
    src_dir = project_root / "src"
    if layout == "unknown" or not src_dir.is_dir():
        return _missing_report(repo_input, project_root, layout, strict)

    cache = SourceCache(project_root)
    top_mjs = sorted(path for path in src_dir.glob("*.mjs") if path.is_file())
    all_mjs = sorted(path for path in src_dir.rglob("*.mjs") if path.is_file())
    stylesheets = find_stylesheets(project_root)

    check1_findings, check1_evidence = check_hardcoded_price_drift(cache, top_mjs)
    check2_findings, check2_evidence = check_unprotected_pointer_capture(cache, all_mjs)
    check3_findings, check3_evidence = check_hud_viewport_breakpoint_risk(cache, stylesheets)
    check4_findings, check4_evidence = check_require_paid_gear_integrity(cache)

    checks: list[dict[str, Any]] = []
    for (check_id, title), findings, evidence in (
        (CHECK_DEFS[0], check1_findings, check1_evidence),
        (CHECK_DEFS[1], check2_findings, check2_evidence),
        (CHECK_DEFS[2], check3_findings, check3_evidence),
        (CHECK_DEFS[3], check4_findings, check4_evidence),
    ):
        checks.append({
            "id": check_id,
            "title": title,
            "status": _check_status(findings),
            "applicable": True,
            "severity": "high",
            "files_scanned": int(evidence.get("files_scanned", 0)) if check_id != "hud_viewport_breakpoint_risk" else len(stylesheets),
            "findings": findings,
            "evidence": evidence,
            "invalidation_conditions": _check_invalidation(check_id),
        })

    all_findings = [item for check in checks for item in check["findings"]]
    counts = _severity_counts(all_findings)
    any_finding = bool(all_findings)
    any_high = counts.get("high", 0) > 0
    if any_high or (strict and any_finding):
        overall_status = "fail"
    elif any_finding:
        overall_status = "warn"
    else:
        overall_status = "pass"

    required_paths = {
        "src": src_dir.is_dir(),
        "src/app.mjs": (project_root / "src" / "app.mjs").is_file(),
        "src/economy-core.mjs": (project_root / "src" / "economy-core.mjs").is_file(),
        "src/economy-catalog.mjs": (project_root / "src" / "economy-catalog.mjs").is_file(),
        "styles.css": bool(stylesheets),
    }
    missing_paths = [key for key, present in required_paths.items() if not present]
    applicability = {
        "applicable": True,
        "reason": "已解析到 方块长沙 工程根目录，只读扫描 src/*.mjs、src/**/*.mjs、styles.css 与钓鱼付费门禁锚点。",
        "input_repo": repo_input.as_posix(),
        "project_root": project_root.as_posix(),
        "repo_layout": layout,
        "required_paths": required_paths,
        "missing_paths": missing_paths,
        "scope": {
            "top_level_mjs_files": len(top_mjs),
            "recursive_mjs_files": len(all_mjs),
            "stylesheet_files": check3_evidence.get("stylesheet_files", []),
            "ui_modules_scanned": check1_evidence.get("ui_modules_scanned", []),
            "pointer_calls_total": check2_evidence.get("calls_total", 0),
            "media_queries_scanned": check3_evidence.get("media_queries_scanned", 0),
        },
    }
    summary = {
        "status": overall_status,
        "strict": strict,
        "checks_total": len(checks),
        "checks_passed": sum(1 for check in checks if check["status"] == "pass"),
        "checks_warned": sum(1 for check in checks if check["status"] == "warn"),
        "checks_failed": sum(1 for check in checks if check["status"] == "fail"),
        "findings_total": len(all_findings),
        "findings_high": counts.get("high", 0),
        "findings_medium": counts.get("medium", 0),
        "findings_low": counts.get("low", 0),
    }
    duration_ms = round((time.perf_counter() - started) * 1000.0, 2)
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL_NAME,
        "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "duration_ms": duration_ms,
        "strict": strict,
        "repo": {
            "input": repo_input.as_posix(),
            "project_root": project_root.as_posix(),
            "layout": layout,
        },
        "applicability": applicability,
        "invalidation_conditions": list(INVALIDATION_CONDITIONS),
        "summary": summary,
        "status": overall_status,
        "checks": checks,
    }


def _serialize_report(report: dict[str, Any]) -> bytes:
    return (json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="r20-audit-economy-ui.py",
        description="R20 经济与 UI 红线只读静态巡检（标准库实现，零副作用）。",
    )
    parser.add_argument("--repo", default=None, help="仓库根目录（兼容外层 方块世界/ 或内层 方块长沙/）；默认脚本所属工程根。")
    parser.add_argument("--json-out", default=None, help="额外将 UTF-8 无 BOM JSON 报告写入该路径。")
    parser.add_argument("--strict", action="store_true", help="严格模式：任何中/低危告警也返回退出码 1。")
    args = parser.parse_args(argv)

    report = run_audit(args.repo, args.strict)
    payload = _serialize_report(report)

    out_path = args.json_out
    if out_path:
        target = Path(out_path).expanduser()
        if not target.is_absolute():
            target = Path.cwd() / target
        target.parent.mkdir(parents=True, exist_ok=True)
        with open(target, "wb") as handle:
            handle.write(payload)

    try:
        sys.stdout.buffer.write(payload)
        sys.stdout.buffer.flush()
    except AttributeError:
        sys.stdout.write(payload.decode("utf-8"))
        sys.stdout.flush()

    return 1 if report.get("status") == "fail" else 0


if __name__ == "__main__":
    raise SystemExit(main())
