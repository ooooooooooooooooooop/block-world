#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""r20-audit-perf-static.py — perf-contract v2 静态性能棘轮巡检 CLI。

只读、零副作用、仅用 Python 标准库；扫描 方块长沙/src 下的源码文本，
输出 UTF-8 无 BOM 的结构化 JSON 报告。

检查项：
  1. frustum_culled_false_ratchet   src/**/*.mjs 的 `.frustumCulled = false` 站点棘轮上限
  2. innerhtml_concat_churn         src/**/*.mjs 的 `.innerHTML +=` 二次序列化热点
  3. hud_json_stringify_dirty_check src/*hud*.mjs 中用于状态脏检查的 JSON.stringify(
  4. dom_write_then_rect_reflow     src/app.mjs 与 src/*hud*.mjs 中 DOM 写入后紧邻
                                    getBoundingClientRect( 的强制同步布局风险点

退出码：
  0  通过（默认棘轮模式下存量热点仅 warn）
  1  有检查判 FAIL（超棘轮，或 --strict 下存在任意热点）
  2  参数或路径非法 / 源码不可读
"""

from __future__ import annotations

import argparse
import bisect
from functools import cached_property
import json
import re
import sys
import time
from pathlib import Path

SCHEMA_VERSION = "1.0"
TOOL_NAME = "r20-audit-perf-static"
TOOL_VERSION = "2.0.0"
CONTRACT = "perf-contract-v2"

DEFAULT_MAX_FRUSTUM_FALSE = 50
REFORM_WINDOW_MAX_LINES = 30
REFORM_WINDOW_MAX_CHARS = 4000
SNIPPET_MAX_CHARS = 200

# 与 tests/perf-contract.test.mjs 的 stripJsComments 保持一致的“此处 / 开始正则”关键字。
REGEX_PREFIX_KEYWORDS = frozenset({
    "return", "typeof", "instanceof", "in", "of", "new", "delete", "void",
    "throw", "case", "do", "else", "yield", "await",
})
IDENT_START = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$")
IDENT_PART = IDENT_START | set("0123456789")
DIGITS = set("0123456789")

FRUSTUM_RE = re.compile(r"\.frustumCulled\s*=\s*false\b")
INNERHTML_CONCAT_RE = re.compile(r"\.innerHTML\s*\+=(?!=)")
JSON_STRINGIFY_RE = re.compile(r"\bJSON\s*\.\s*stringify\s*\(")
GET_RECT_RE = re.compile(r"\.getBoundingClientRect\s*(?:\?\.)?\s*\(")

WRITE_PATTERNS = (
    ("textContent=", re.compile(r"\.textContent\s*=(?![=>])")),
    ("innerHTML=", re.compile(r"\.innerHTML\s*=(?![=>])")),
    ("replaceChildren(", re.compile(r"\.replaceChildren\s*\(")),
    (".style.<prop>=", re.compile(r"\.style\.[A-Za-z_$][\w$]*\s*=(?![=>])")),
    (".style.setProperty(", re.compile(r"\.style\.setProperty\s*\(")),
)

JSON_SINK_RE = re.compile(
    r"\.setItem\s*\(|\.setAttribute\s*\(|\.postMessage\s*\(|\bfetch\s*\(|"
    r"sendBeacon\s*\(|\.send\s*\(|localStorage|sessionStorage|document\s*\.\s*cookie|"
    r"\.write\s*\(|writeFile"
)
DIRTY_NAME_RE = re.compile(
    r"(?:sig|signature|hash|digest|fingerprint|frame|snapshot|print|checksum|revision|stamp|version)",
    re.IGNORECASE,
)
DIRTY_KEY_SUFFIX_RE = re.compile(r"key$", re.IGNORECASE)
TARGET_ASSIGN_RE = re.compile(r"([A-Za-z_$][\w$]*)\s*=\s*$")
COMPARE_OPS = ("===", "!==", "==", "!=")


class ToolError(Exception):
    """参数 / 路径 / IO 错误，对应退出码 2。"""


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace", newline="\n")
        except (AttributeError, ValueError):  # pragma: no cover - 非常规宿主
            pass


def mask_js(source: str) -> str:
    """屏蔽 JS 源码中的注释、字符串/模板文本与正则字面量。

    返回与 source 等长、换行位置完全一致的字符串：被屏蔽字符替换为空格，
    模板字面量 `${...}` 中的表达式仍保留为代码。这样行号与偏移量可直接复用到原文。
    """
    n = len(source)
    out = list(source)
    i = 0
    state = "code"  # code | template
    expect_regex = True
    template_braces: list[int] = []

    def blank(start: int, end: int) -> None:
        for k in range(start, end):
            if out[k] != "\n" and out[k] != "\r":
                out[k] = " "

    while i < n:
        ch = source[i]
        if state == "template":
            if ch == "\\":
                end = min(i + 2, n)
                blank(i, end)
                i = end
                continue
            if ch == "`":
                out[i] = " "
                i += 1
                state = "code"
                expect_regex = False
                continue
            if ch == "$" and i + 1 < n and source[i + 1] == "{":
                out[i] = " "
                out[i + 1] = " "
                template_braces.append(0)
                i += 2
                state = "code"
                expect_regex = True
                continue
            if ch != "\n" and ch != "\r":
                out[i] = " "
            i += 1
            continue

        # ---- code state ----
        if ch == "/" and i + 1 < n and source[i + 1] == "/":
            j = source.find("\n", i)
            if j == -1:
                j = n
            blank(i, j)
            i = j
            continue
        if ch == "/" and i + 1 < n and source[i + 1] == "*":
            j = source.find("*/", i + 2)
            j = n if j == -1 else j + 2
            blank(i, j)
            i = j
            continue
        if ch == "/" and expect_regex:
            j = i + 1
            in_class = False
            while j < n:
                rc = source[j]
                if rc in "\n\r":
                    break
                if rc == "\\" and j + 1 < n and source[j + 1] not in "\n\r":
                    j += 2
                    continue
                if rc == "[" and not in_class:
                    in_class = True
                elif rc == "]" and in_class:
                    in_class = False
                elif rc == "/" and not in_class:
                    j += 1
                    break
                j += 1
            while j < n and source[j].isalpha():
                j += 1
            blank(i, j)
            i = j
            expect_regex = False
            continue
        if ch in ("'", '"'):
            quote = ch
            j = i + 1
            while j < n:
                rc = source[j]
                if rc == "\\" and j + 1 < n:
                    j += 2
                    continue
                if rc == quote:
                    j += 1
                    break
                if rc in "\n\r":  # 未闭合字符串，避免吞噬后续代码
                    break
                j += 1
            blank(i, j)
            i = j
            expect_regex = False
            continue
        if ch == "`":
            out[i] = " "
            i += 1
            state = "template"
            continue
        if ch in IDENT_START:
            j = i + 1
            while j < n and source[j] in IDENT_PART:
                j += 1
            word = source[i:j]
            expect_regex = word in REGEX_PREFIX_KEYWORDS
            i = j
            continue
        if ch in DIGITS or (ch == "." and i + 1 < n and source[i + 1] in DIGITS):
            j = i + 1
            while j < n and (source[j] in IDENT_PART or source[j] == "."):
                j += 1
            expect_regex = False
            i = j
            continue
        if ch == "{":
            if template_braces:
                template_braces[-1] += 1
            expect_regex = True
            i += 1
            continue
        if ch == "}":
            if template_braces:
                if template_braces[-1] == 0:
                    template_braces.pop()
                    state = "template"
                    i += 1
                    continue
                template_braces[-1] -= 1
            expect_regex = True
            i += 1
            continue
        if ch.isspace():
            i += 1
            continue
        expect_regex = ch not in (")", "]")
        i += 1

    return "".join(out)


class LineIndex:
    """偏移量 → 1 起始行号。"""

    def __init__(self, text: str) -> None:
        starts = [0]
        pos = text.find("\n")
        while pos != -1:
            starts.append(pos + 1)
            pos = text.find("\n", pos + 1)
        self._starts = starts
        self._lines = text.split("\n")

    def line_of(self, offset: int) -> int:
        return bisect.bisect_right(self._starts, offset)

    def snippet(self, offset: int) -> str:
        line = self.line_of(offset)
        raw = self._lines[line - 1] if 0 <= line - 1 < len(self._lines) else ""
        text = raw.strip()
        if len(text) > SNIPPET_MAX_CHARS:
            text = text[: SNIPPET_MAX_CHARS - 3] + "..."
        return text


class SourceFile:
    def __init__(self, path: Path, rel: str, source: str) -> None:
        self.path = path
        self.rel = rel
        self.source = source

    @cached_property
    def masked(self) -> str:
        return mask_js(self.source)

    @cached_property
    def lines(self) -> LineIndex:
        return LineIndex(self.source)


def read_source(path: Path, rel: str) -> SourceFile:
    try:
        with open(path, "r", encoding="utf-8", errors="replace", newline="") as handle:
            source = handle.read()
    except OSError as exc:
        raise ToolError(f"unable to read source file {rel}: {exc}") from exc
    return SourceFile(path, rel, source)


def rel_posix(path: Path, root: Path) -> str:
    try:
        return path.relative_to(root).as_posix()
    except ValueError:  # pragma: no cover - 防御性
        return path.as_posix()


def resolve_project(repo: Path) -> tuple[Path, Path]:
    """返回 (repo_root, project_dir)。支持 --repo 指向仓库根或 方块长沙 本体。"""
    if not repo.exists():
        raise ToolError(f"repo path does not exist: {repo}")
    if not repo.is_dir():
        raise ToolError(f"repo path is not a directory: {repo}")
    candidate = repo / "方块长沙"
    if (candidate / "src").is_dir():
        return repo, candidate
    if (repo / "src").is_dir():
        return repo, repo
    raise ToolError(f"src directory not found under {repo} (expected 方块长沙/src)")


def scan_frustum(files: list[SourceFile], budget: int) -> dict:
    total_sites = 0
    per_file = []
    for sf in files:
        if "frustumCulled" not in sf.source:
            continue
        matches = list(FRUSTUM_RE.finditer(sf.masked))
        if not matches:
            continue
        total_sites += len(matches)
        per_file.append({
            "file": sf.rel,
            "sites": len(matches),
            "lines": [sf.lines.line_of(m.start()) for m in matches],
        })
    status = "pass" if total_sites <= budget else "fail"
    return {
        "name": "frustum_culled_false_ratchet",
        "status": status,
        "budget": budget,
        "total_sites": total_sites,
        "file_count": len(per_file),
        "exceeded": total_sites > budget,
        "over_by": max(0, total_sites - budget),
        "files": per_file,
    }


def scan_innerhtml_concat(files: list[SourceFile], strict: bool) -> dict:
    hotspots = []
    for sf in files:
        if "innerHTML" not in sf.source:
            continue
        for m in INNERHTML_CONCAT_RE.finditer(sf.masked):
            hotspots.append({
                "file": sf.rel,
                "line": sf.lines.line_of(m.start()),
                "snippet": sf.lines.snippet(m.start()),
            })
    count = len(hotspots)
    status = "pass" if count == 0 else ("fail" if strict else "warn")
    return {
        "name": "innerhtml_concat_churn",
        "status": status,
        "scope": "方块长沙/src/**/*.mjs",
        "count": count,
        "hotspots": hotspots,
    }


def _statement_bounds(masked: str, start: int, call_open: int) -> tuple[int, int]:
    """返回包含 match（start 为 JSON.stringify 起点）的语句 [stmt_start, stmt_end)。

    stmt_start：向前找最近的 `;` / `{` / `}`（不越过）。
    stmt_end：从调用的 `(` 做括号配对，落到闭合 `)` 之后，再延伸到该语句末尾的 `;`。
    """
    j = start - 1
    while j >= 0 and masked[j] not in ";{}":
        j -= 1
    stmt_start = j + 1

    depth = 0
    k = call_open
    n = len(masked)
    while k < n:
        c = masked[k]
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                k += 1
                break
        k += 1
    end = k
    while end < n and masked[end] not in ";\n\r":
        end += 1
    if end < n and masked[end] == ";":
        end += 1
    return stmt_start, end


def _next_statement(masked: str, stmt_end: int, limit: int = 260) -> str:
    return masked[stmt_end:min(len(masked), stmt_end + limit)]


def _has_comparison(text: str, target: str | None) -> bool:
    for op in COMPARE_OPS:
        if target:
            if re.search(r"\b" + re.escape(target) + r"\b\s*" + re.escape(op), text):
                return True
            if re.search(re.escape(op) + r"\s*[A-Za-z_$][\w$]*", text) and target in text:
                return True
        if re.search(re.escape(op) + r"\s*JSON\s*\.\s*stringify", text):
            return True
        if re.search(r"JSON\s*\.\s*stringify\s*\([^;]*?\)\s*" + re.escape(op), text):
            return True
    return False


def scan_hud_json(files: list[SourceFile], strict: bool) -> dict:
    hotspots = []
    calls_seen = 0
    excluded_sinks = 0
    for sf in files:
        if not sf.path.name.endswith(".mjs") or "hud" not in sf.path.name:
            continue
        if "stringify" not in sf.source:
            continue
        masked = sf.masked
        for m in JSON_STRINGIFY_RE.finditer(masked):
            calls_seen += 1
            call_open = m.end() - 1
            stmt_start, stmt_end = _statement_bounds(masked, m.start(), call_open)
            stmt = masked[stmt_start:stmt_end]
            if JSON_SINK_RE.search(stmt):
                excluded_sinks += 1
                continue
            prefix = masked[stmt_start:m.start()]
            target_match = TARGET_ASSIGN_RE.search(prefix.strip())
            target = target_match.group(1) if target_match else None
            following = _next_statement(masked, stmt_end)
            looks_dirty = False
            if target and (DIRTY_NAME_RE.search(target) or (len(target) > 3 and DIRTY_KEY_SUFFIX_RE.search(target))):
                looks_dirty = True
            if not looks_dirty and _has_comparison(stmt, target):
                looks_dirty = True
            if not looks_dirty and target and _has_comparison(following, target):
                looks_dirty = True
            if not looks_dirty and target is None and _has_comparison(following, None):
                looks_dirty = True
            if not looks_dirty:
                continue
            hotspots.append({
                "file": sf.rel,
                "line": sf.lines.line_of(m.start()),
                "snippet": sf.lines.snippet(m.start()),
                "signature_target": target,
            })
    count = len(hotspots)
    status = "pass" if count == 0 else ("fail" if strict else "warn")
    return {
        "name": "hud_json_stringify_dirty_check",
        "status": status,
        "scope": "方块长沙/src/*hud*.mjs",
        "stringify_calls_seen": calls_seen,
        "excluded_non_dirty_sinks": excluded_sinks,
        "count": count,
        "hotspots": hotspots,
    }


CONTROL_KEYWORDS = frozenset({"if", "for", "while", "switch", "catch", "with", "else", "do", "try", "finally"})


def _prev_nonspace(text: str, j: int) -> int:
    while j >= 0 and text[j].isspace():
        j -= 1
    return j


def _is_function_body_opener(masked: str, brace: int) -> bool:
    """判断 `{` 是否是函数/箭头函数体起点（而非 if/for/普通代码块）。"""
    j = _prev_nonspace(masked, brace - 1)
    if j < 0:
        return False
    if j >= 1 and masked[j - 1:j + 1] == "=>":
        return True
    if masked[j] != ")":
        return False
    # 配对到参数列表的 '('
    depth = 0
    k = j
    while k >= 0:
        if masked[k] == ")":
            depth += 1
        elif masked[k] == "(":
            depth -= 1
            if depth == 0:
                break
        k -= 1
    if k < 0:
        return False
    j = _prev_nonspace(masked, k - 1)
    if j < 0:
        return False
    end = j + 1
    while j >= 0 and (masked[j].isalnum() or masked[j] in "_$"):
        j -= 1
    word = masked[j + 1:end]
    if not word:
        return False
    if word == "function":
        return True
    if word in CONTROL_KEYWORDS:
        return False
    # 命名/方法函数（function foo(...){ 或对象方法简写）
    return True


def _reflow_scope_start(sf: SourceFile, read_offset: int, read_line: int) -> int:
    """从读点向前定位所在函数的起点，并受短窗口行数/字符数限制。

    向后扫描时跳过已闭合的语句块与内层 if/for 等非函数块，
    仅在最外层函数体 `{` 处截断；同时不超过 30 行 / 4000 字符窗口。
    """
    masked = sf.masked
    i = read_offset - 1
    depth = 0
    min_offset = max(0, read_offset - REFORM_WINDOW_MAX_CHARS)
    while i >= min_offset:
        if read_line - sf.lines.line_of(i) > REFORM_WINDOW_MAX_LINES:
            return i + 1
        c = masked[i]
        if c == "}":
            depth += 1
        elif c == "{":
            if depth == 0:
                if _is_function_body_opener(masked, i):
                    return i + 1
            else:
                depth -= 1
        i -= 1
    return min_offset


def scan_dom_write_then_rect(files: list[SourceFile], strict: bool) -> dict:
    hotspots = []
    for sf in files:
        name = sf.path.name
        if name != "app.mjs" and not (name.endswith(".mjs") and "hud" in name):
            continue
        if "getBoundingClientRect" not in sf.source:
            continue
        masked = sf.masked
        for read in GET_RECT_RE.finditer(masked):
            read_line = sf.lines.line_of(read.start())
            scope_start = _reflow_scope_start(sf, read.start(), read_line)
            segment = masked[scope_start:read.start()]
            last_write = None
            last_op = None
            for op_name, pattern in WRITE_PATTERNS:
                for wm in pattern.finditer(segment):
                    if last_write is None or wm.start() > last_write.start():
                        last_write = wm
                        last_op = op_name
            if last_write is None or last_op is None:
                continue
            write_offset = scope_start + last_write.start()
            write_line = sf.lines.line_of(write_offset)
            if read_line - write_line > REFORM_WINDOW_MAX_LINES:
                continue
            hotspots.append({
                "file": sf.rel,
                "line": read_line,
                "snippet": sf.lines.snippet(read.start()),
                "read_op": "getBoundingClientRect(",
                "preceding_write": {
                    "line": write_line,
                    "op": last_op,
                    "snippet": sf.lines.snippet(write_offset),
                    "line_distance": read_line - write_line,
                },
            })
    count = len(hotspots)
    status = "pass" if count == 0 else ("fail" if strict else "warn")
    return {
        "name": "dom_write_then_rect_reflow",
        "status": status,
        "scope": "方块长沙/src/app.mjs + 方块长沙/src/*hud*.mjs",
        "window_max_lines": REFORM_WINDOW_MAX_LINES,
        "count": count,
        "hotspots": hotspots,
    }


def build_report(repo: Path, budget: int, strict: bool) -> tuple[dict, int]:
    t0 = time.perf_counter()
    repo_root, project = resolve_project(repo)
    src_dir = project / "src"
    try:
        all_paths = sorted(p for p in src_dir.rglob("*.mjs") if p.is_file())
    except OSError as exc:
        raise ToolError(f"unable to list source files under {src_dir}: {exc}") from exc
    all_files = [read_source(p, rel_posix(p, repo_root)) for p in all_paths]
    hud_files = [
        sf for sf in all_files
        if Path(sf.rel).parent.as_posix() == rel_posix(src_dir, repo_root)
        and "hud" in Path(sf.rel).name
    ]
    app_files = [
        sf for sf in all_files
        if Path(sf.rel).parent.as_posix() == rel_posix(src_dir, repo_root)
        and (Path(sf.rel).name == "app.mjs" or "hud" in Path(sf.rel).name)
    ]

    checks = {
        "frustum_culled_false_ratchet": scan_frustum(all_files, budget),
        "innerhtml_concat_churn": scan_innerhtml_concat(all_files, strict),
        "hud_json_stringify_dirty_check": scan_hud_json(hud_files, strict),
        "dom_write_then_rect_reflow": scan_dom_write_then_rect(app_files, strict),
    }

    failed = [k for k, v in checks.items() if v["status"] == "fail"]
    warned = [k for k, v in checks.items() if v["status"] == "warn"]
    if failed:
        status = "fail"
    elif warned:
        status = "warn"
    else:
        status = "pass"

    hotspot_count = (
        checks["innerhtml_concat_churn"]["count"]
        + checks["hud_json_stringify_dirty_check"]["count"]
        + checks["dom_write_then_rect_reflow"]["count"]
    )
    duration_ms = round((time.perf_counter() - t0) * 1000.0, 3)

    report = {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL_NAME,
        "tool_version": TOOL_VERSION,
        "contract": CONTRACT,
        "duration_ms": duration_ms,
        "status": status,
        "strict": strict,
        "summary": {
            "status": status,
            "strict": strict,
            "failed_checks": failed,
            "warned_checks": warned,
            "hotspot_count": hotspot_count,
            "frustum_culled_false_sites": checks["frustum_culled_false_ratchet"]["total_sites"],
            "frustum_culled_false_files": checks["frustum_culled_false_ratchet"]["file_count"],
            "frustum_culled_false_budget": budget,
            "innerhtml_concat_churn": checks["innerhtml_concat_churn"]["count"],
            "hud_json_stringify_dirty_check": checks["hud_json_stringify_dirty_check"]["count"],
            "dom_write_then_rect_reflow": checks["dom_write_then_rect_reflow"]["count"],
        },
        "checks": checks,
        "applicability": [
            "只读静态源码扫描：仅读取 <repo>/方块长沙/src 下的 .mjs 文本，不执行代码、不启动浏览器、不访问网络、不构建产物。",
            "frustum_culled_false_ratchet：扫描 src/**/*.mjs 中 .frustumCulled = false 赋值站点（排除注释、字符串/模板文本与正则字面量），总站点数超过 --max-frustum-false 判 FAIL。",
            "innerhtml_concat_churn：扫描 src/**/*.mjs 中 .innerHTML += 追加写入（排除注释与字面量），逐条报告 file/line/snippet。",
            "hud_json_stringify_dirty_check：扫描 src/*hud*.mjs 中用于状态脏检查/签名比较的 JSON.stringify(，排除 setItem/localStorage/sessionStorage/fetch/postMessage 等序列化落盘或传输调用。",
            "dom_write_then_rect_reflow：扫描 src/app.mjs 与 src/*hud*.mjs 中同一代码块且短窗口（<=30 行）内 DOM 写入（textContent=/innerHTML=/replaceChildren(/.style.）后紧邻调用 getBoundingClientRect( 的强制同步布局风险点。",
            "默认棘轮模式：超棘轮 FAIL（退出码 1），存量热点 check 2–4 仅 warn（退出码 0）；--strict 下任意热点即 FAIL（退出码 1）。",
        ],
        "invalidation_conditions": [
            "当 src/ 目录结构、HUD 文件命名（*hud*.mjs）或模块语言迁移（如迁往 TypeScript/打包产物）时，文件匹配规则失效，需同步更新后重新验证。",
            "当 perf-contract v2 的 C1/C2/C4 白名单或预算经过结构迁移重新审批时，需同步调整 --max-frustum-false 与存量热点棘轮基线，禁止静默放宽。",
            "静态扫描无法测量真实浏览器 Layout/Recalculate Style 耗时、跨 chunk LongTask 或 GLSL 编译毛刺，需由浏览器采样与 perf-contract v2 运行态测试补位。",
            "仅识别直接 DOM 写入与直接 getBoundingClientRect( 调用；经封装函数间接触发的强制同步布局、虚拟 DOM/Canvas UI 重构后的渲染路径不在检测范围内。",
        ],
    }
    exit_code = 1 if status == "fail" else 0
    return report, exit_code


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="r20-audit-perf-static.py",
        description="perf-contract v2 静态性能棘轮巡检（只读、零副作用、仅标准库）",
    )
    parser.add_argument("--repo", required=True, help="仓库根目录（包含 方块长沙/src，或直接指向 方块长沙）")
    parser.add_argument("--json-out", dest="json_out", help="将结构化 JSON 报告写入该路径（UTF-8 无 BOM）")
    parser.add_argument("--strict", action="store_true", help="严格模式：存量热点也判 FAIL（退出码 1）")
    parser.add_argument(
        "--max-frustum-false",
        dest="max_frustum_false",
        type=int,
        default=DEFAULT_MAX_FRUSTUM_FALSE,
        help=f".frustumCulled = false 站点棘轮上限（默认 {DEFAULT_MAX_FRUSTUM_FALSE}）",
    )
    args = parser.parse_args(argv)
    if args.max_frustum_false < 0:
        parser.error("--max-frustum-false must be >= 0")
    return args


def emit_error(message: str) -> None:
    payload = {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL_NAME,
        "tool_version": TOOL_VERSION,
        "status": "error",
        "error": message,
    }
    sys.stderr.write(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    sys.stderr.flush()


def write_json_out(path_str: str, text: str) -> None:
    path = Path(path_str)
    if path.exists() and path.is_dir():
        raise ToolError(f"--json-out path is a directory: {path}")
    parent = path.parent
    if not parent.exists():
        raise ToolError(f"--json-out parent directory does not exist: {parent}")
    try:
        with open(path, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
    except OSError as exc:
        raise ToolError(f"unable to write --json-out {path}: {exc}") from exc


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        report, exit_code = build_report(Path(args.repo), args.max_frustum_false, args.strict)
        text = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
        if args.json_out:
            write_json_out(args.json_out, text)
    except ToolError as exc:
        emit_error(str(exc))
        return 2
    sys.stdout.write(text)
    sys.stdout.flush()
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
