#!/usr/bin/env python3
"""Read-only static health & dead-code auditor for Block World (方块长沙).

Designed for v0.7.0 -> v1.0.0 regression defense. Performs zero writes to the
target repository and outputs structured UTF-8 (no BOM) JSON.
"""

from __future__ import annotations

import argparse
import bisect
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

UTF8_BOM = b"\xef\xbb\xbf"

ENTRY_MODULES = frozenset({"app.mjs", "main.mjs", "sw.js", "index.mjs"})

# Fallback copy of LEGACY_RAF_ALLOWLIST; dynamically synced from
# 方块长沙/tests/perf-contract.test.mjs at runtime when present.
LEGACY_RAF_ALLOWLIST: dict[str, list[str]] = {
    "app-map.mjs": [
        "if(!ui.mapFrame&&!ui.appSuspended&&!document.hidden&&visible('map-panel'))ui.mapFrame=requestAnimationFrame(()=>{",
    ],
    "character-creator-v2.mjs": [
        "frame = previewWindow.requestAnimationFrame(animate);",
        "frame = previewWindow.requestAnimationFrame(animate);",
        "if(deferred&&typeof previewWindow?.requestAnimationFrame==='function'){",
        "disposeFrame=previewWindow.requestAnimationFrame(runNextStage);",
        "disposeFrame=previewWindow.requestAnimationFrame(runNextStage);",
    ],
    "home-shell.mjs": [
        "if (typeof win?.requestAnimationFrame === 'function') {",
        "rafId = win.requestAnimationFrame(() => {",
    ],
    "world.mjs": [
        "if (welcomeEntry && (frameScheduler || typeof startupWindow?.requestAnimationFrame === 'function')) {",
        "if(frameScheduler||typeof startupWindow?.requestAnimationFrame==='function')streaming.beginStartup(entry.key);",
    ],
}

_JS_STRING_LITERAL_RE = re.compile(
    r"""'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`"""
)


def _unescape_js_literal(raw: str) -> str:
    return (
        raw.replace("\\'", "'")
        .replace('\\"', '"')
        .replace("\\`", "`")
        .replace("\\\\", "\\")
    )


def load_legacy_raf_allowlist(project_dir: Path) -> dict[str, list[str]]:
    """Dynamically parse LEGACY_RAF_ALLOWLIST from tests/perf-contract.test.mjs when available."""
    perf_test = project_dir / "tests" / "perf-contract.test.mjs"
    if not perf_test.is_file():
        return {k: list(v) for k, v in LEGACY_RAF_ALLOWLIST.items()}
    try:
        text = perf_test.read_text(encoding="utf-8-sig", errors="replace")
        m_start = re.search(r"LEGACY_RAF_ALLOWLIST\s*=\s*new\s+Map\s*\(\s*\[", text)
        if not m_start:
            return {k: list(v) for k, v in LEGACY_RAF_ALLOWLIST.items()}
        # Balance square brackets from the outer '[' of new Map([...])
        idx = m_start.end() - 1
        depth = 0
        in_quote: str | None = None
        end_idx = -1
        i = idx
        n = len(text)
        while i < n:
            ch = text[i]
            if in_quote:
                if ch == "\\":
                    i += 2
                    continue
                if ch == in_quote:
                    in_quote = None
            else:
                if ch in ("'", '"', "`"):
                    in_quote = ch
                elif ch == "[":
                    depth += 1
                elif ch == "]":
                    depth -= 1
                    if depth == 0:
                        end_idx = i
                        break
            i += 1
        if end_idx == -1:
            return {k: list(v) for k, v in LEGACY_RAF_ALLOWLIST.items()}
        body = text[idx + 1 : end_idx]
        parsed: dict[str, list[str]] = {}
        # Parse each top-level entry ['filename.mjs', [ ... ]]
        pos = 0
        bn = len(body)
        while pos < bn:
            open_entry = body.find("[", pos)
            if open_entry == -1:
                break
            edepth = 0
            eq: str | None = None
            epos = open_entry
            eend = -1
            while epos < bn:
                c = body[epos]
                if eq:
                    if c == "\\":
                        epos += 2
                        continue
                    if c == eq:
                        eq = None
                else:
                    if c in ("'", '"', "`"):
                        eq = c
                    elif c == "[":
                        edepth += 1
                    elif c == "]":
                        edepth -= 1
                        if edepth == 0:
                            eend = epos
                            break
                epos += 1
            if eend == -1:
                break
            entry_src = body[open_entry + 1 : eend]
            literals = [
                _unescape_js_literal(m.group(1) if m.group(1) is not None else (m.group(2) if m.group(2) is not None else m.group(3)))
                for m in _JS_STRING_LITERAL_RE.finditer(entry_src)
            ]
            if len(literals) >= 2:
                fname = literals[0].replace("\\", "/")
                parsed[fname] = [line.strip() for line in literals[1:]]
            pos = eend + 1
        if parsed:
            return parsed
    except Exception:
        pass
    return {k: list(v) for k, v in LEGACY_RAF_ALLOWLIST.items()}

RAF_EXEMPT_ENTRIES = frozenset({"app.mjs"})

CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
RAF_RE = re.compile(r"\brequestAnimationFrame\b")
POINT_LIGHT_NEW_RE = re.compile(r"\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)*PointLight\b")
POINT_LIGHT_REFLECT_RE = re.compile(
    r"\bReflect\s*\.\s*construct\s*\(\s*(?:[A-Za-z_$][\w$]*\s*\.\s*)*PointLight\b"
)
SET_POINTER_CAPTURE_RE = re.compile(r"\bsetPointerCapture\s*(?:\?\.\s*)?\(")
HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
MJS_REF_RE = re.compile(r"([A-Za-z0-9_.-]+\.mjs)\b")

_REGEX_PREV_WORDS = frozenset(
    {
        "return",
        "throw",
        "case",
        "delete",
        "void",
        "typeof",
        "await",
        "yield",
        "in",
        "of",
        "instanceof",
        "else",
        "do",
        "new",
    }
)
_REGEX_PREV_CHARS = set("(=,:;[!&|?+-*%^~{")


def _build_line_starts(text: str) -> list[int]:
    starts = [0]
    pos = text.find("\n")
    while pos != -1:
        starts.append(pos + 1)
        pos = text.find("\n", pos + 1)
    return starts


def _offset_to_line(line_starts: list[int], offset: int) -> int:
    return bisect.bisect_right(line_starts, offset)


def _line_snippet(lines: list[str], line_no: int, max_len: int = 160) -> str:
    if 1 <= line_no <= len(lines):
        s = lines[line_no - 1].strip()
        return s if len(s) <= max_len else s[: max_len - 3] + "..."
    return ""


_FAST_COMMENT_OR_STR_RE = re.compile(
    r'("(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\'|`(?:\\.|[^`\\])*`)'
    r'|(//[^\n]*|/\*[\s\S]*?\*/)'
)


def _iter_files_by_suffix(root_dir: Path, suffixes: frozenset[str] | None = None) -> list[Path]:
    out: list[Path] = []
    stack = [str(root_dir)]
    while stack:
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for entry in it:
                    if entry.is_dir(follow_symlinks=False):
                        stack.append(entry.path)
                    elif entry.is_file(follow_symlinks=True):
                        if suffixes is None:
                            out.append(Path(entry.path))
                        else:
                            _, ext = os.path.splitext(entry.name)
                            if ext in suffixes:
                                out.append(Path(entry.path))
        except OSError:
            continue
    return out


def _strip_comments_fast(text: str) -> str:
    """Strip // and /* */ comments while preserving string literals (C-speed regex)."""
    if "//" not in text and "/*" not in text:
        return text
    def _repl(m: re.Match[str]) -> str:
        if m.group(1) is not None:
            return m.group(1)
        return " "
    return _FAST_COMMENT_OR_STR_RE.sub(_repl, text)


_MASK_CODE_SPECIAL_RE = re.compile(r'["\'`/{}]')
_MASK_TPL_SPECIAL_RE = re.compile(r"[`\\]|\$\{")
_MASK_NON_NL_RE = re.compile(r"[^\n]+")


def _blank_preserve_nl(span: str) -> str:
    if "\n" not in span:
        return " " * len(span)
    return _MASK_NON_NL_RE.sub(lambda m: " " * (m.end() - m.start()), span)


def _regex_allowed_before(text: str, pos: int) -> bool:
    j = pos - 1
    while j >= 0 and text[j].isspace():
        j -= 1
    if j < 0:
        return True
    ch = text[j]
    if ch in _REGEX_PREV_CHARS:
        return True
    if ch.isalnum() or ch in ("_", "$"):
        k = j
        while k >= 0 and (text[k].isalnum() or text[k] in ("_", "$")):
            k -= 1
        return text[k + 1 : j + 1] in _REGEX_PREV_WORDS
    return False


def _mask_js_clean(text: str) -> tuple[str, list[tuple[int, int, int, str, str]]]:
    """Exact-length JS masker preserving newlines and character offsets (regex-jump fast path)."""
    n = len(text)
    parts: list[str] = []
    seg_start = 0
    i = 0
    template_brace_stack: list[int] = []

    def emit_blank(s: int, e: int) -> None:
        nonlocal seg_start
        if s > seg_start:
            parts.append(text[seg_start:s])
        parts.append(_blank_preserve_nl(text[s:e]))
        seg_start = e

    def consume_template(start_pos: int) -> int:
        pos = start_pos
        while pos < n:
            m = _MASK_TPL_SPECIAL_RE.search(text, pos)
            if m is None:
                emit_blank(start_pos, n)
                return n
            tok = m.group(0)
            if tok == "\\":
                pos = m.start() + 2
                continue
            if tok == "`":
                emit_blank(start_pos, m.end())
                return m.end()
            emit_blank(start_pos, m.end())
            template_brace_stack.append(1)
            return m.end()
        emit_blank(start_pos, n)
        return n

    while i < n:
        m = _MASK_CODE_SPECIAL_RE.search(text, i)
        if m is None:
            break
        pos = m.start()
        ch = text[pos]

        if ch == "/":
            nxt = text[pos + 1] if pos + 1 < n else ""
            if nxt == "/":
                j = text.find("\n", pos + 2)
                j = n if j == -1 else j
                emit_blank(pos, j)
                i = j
                continue
            if nxt == "*":
                j = text.find("*/", pos + 2)
                j = n if j == -1 else j + 2
                emit_blank(pos, j)
                i = j
                continue
            if _regex_allowed_before(text, pos):
                j = pos + 1
                in_class = False
                closed = False
                while j < n:
                    rc = text[j]
                    if rc == "\\":
                        j += 2
                        continue
                    if rc == "[" and not in_class:
                        in_class = True
                    elif rc == "]" and in_class:
                        in_class = False
                    elif rc == "/" and not in_class:
                        j += 1
                        while j < n and text[j].isalpha():
                            j += 1
                        closed = True
                        break
                    elif rc == "\n":
                        break
                    j += 1
                if closed:
                    emit_blank(pos, j)
                    i = j
                    continue
            i = pos + 1
            continue

        if ch in ("'", '"'):
            quote = ch
            j = pos + 1
            while j < n:
                sc = text[j]
                if sc == "\\":
                    j += 2
                    continue
                if sc == quote or sc == "\n":
                    j += 1
                    break
                j += 1
            emit_blank(pos, j)
            i = j
            continue

        if ch == "`":
            emit_blank(pos, pos + 1)
            i = consume_template(pos + 1)
            continue

        if template_brace_stack:
            if ch == "{":
                template_brace_stack[-1] += 1
            elif ch == "}":
                template_brace_stack[-1] -= 1
                if template_brace_stack[-1] == 0:
                    template_brace_stack.pop()
                    emit_blank(pos, pos + 1)
                    i = consume_template(pos + 1)
                    continue
        i = pos + 1

    if seg_start == 0:
        return text, []
    if seg_start < n:
        parts.append(text[seg_start:])
    return "".join(parts), []


def check_dead_modules(project_dir: Path, parsed_src: dict[Path, tuple[str, str, list[tuple[int, int, int, str, str]]]]) -> dict[str, Any]:
    """Detect 方块长沙/src/*.mjs files with 0 external production references."""
    src_dir = project_dir / "src"
    top_mjs = sorted(p for p in src_dir.glob("*.mjs") if p.is_file())

    prod_refs: dict[str, set[Path]] = {}
    test_refs: dict[str, set[Path]] = {}

    def record_ref(target_map: dict[str, set[Path]], content_strings: list[str], source_file: Path) -> None:
        for s in content_strings:
            for m in MJS_REF_RE.finditer(s):
                target_map.setdefault(m.group(1), set()).add(source_file)

    # 1. References from src/**/*.mjs (excluding self)
    for fpath, (raw, _masked, _strings) in parsed_src.items():
        if ".mjs" in raw:
            record_ref(prod_refs, [_strip_comments_fast(raw)], fpath)

    # 2. References from scripts/, server/, index.html, sw.js, manifest.webmanifest, package.json
    sub_suffixes = frozenset({".mjs", ".js", ".json", ".html"})
    for sub in ("scripts", "server"):
        sub_dir = project_dir / sub
        if not sub_dir.is_dir():
            continue
        for fpath in _iter_files_by_suffix(sub_dir, sub_suffixes):
            txt = fpath.read_text(encoding="utf-8-sig", errors="ignore")
            if ".mjs" not in txt:
                continue
            if fpath.suffix in {".mjs", ".js"}:
                record_ref(prod_refs, [_strip_comments_fast(txt)], fpath)
            else:
                cleaned = HTML_COMMENT_RE.sub(" ", txt) if fpath.suffix == ".html" else txt
                record_ref(prod_refs, [cleaned], fpath)

    for root_file in ("index.html", "sw.js", "manifest.webmanifest", "package.json"):
        fpath = project_dir / root_file
        if not fpath.is_file():
            continue
        txt = fpath.read_text(encoding="utf-8-sig", errors="ignore")
        if ".mjs" not in txt:
            continue
        if fpath.suffix == ".js":
            record_ref(prod_refs, [_strip_comments_fast(txt)], fpath)
        else:
            cleaned = HTML_COMMENT_RE.sub(" ", txt) if fpath.suffix == ".html" else txt
            record_ref(prod_refs, [cleaned], fpath)

    # 3. References from tests/ (informational tag only) — only needed for candidates without prod refs!
    unreferenced_in_prod = {
        sf.name for sf in top_mjs
        if sf.name not in ENTRY_MODULES and not (prod_refs.get(sf.name, set()) - {sf})
    }
    tests_dir = project_dir / "tests"
    if unreferenced_in_prod and tests_dir.is_dir():
        test_suffixes = frozenset({".mjs", ".js"})
        for fpath in _iter_files_by_suffix(tests_dir, test_suffixes):
            txt = fpath.read_text(encoding="utf-8-sig", errors="ignore")
            if ".mjs" not in txt or not any(name in txt for name in unreferenced_in_prod):
                continue
            record_ref(test_refs, [_strip_comments_fast(txt)], fpath)

    hits: list[dict[str, Any]] = []
    for sf in top_mjs:
        if sf.name in ENTRY_MODULES:
            continue
        ext_prod = prod_refs.get(sf.name, set()) - {sf}
        if not ext_prod:
            raw_text = parsed_src[sf][0]
            first_line = _line_snippet(raw_text.splitlines(), 1)
            hits.append(
                {
                    "file": f"方块长沙/src/{sf.name}",
                    "line": 1,
                    "snippet": first_line,
                    "referenced_in_tests": bool(test_refs.get(sf.name, set()) - {sf}),
                }
            )

    return {
        "scanned_count": len(top_mjs),
        "count": len(hits),
        "hits": hits,
    }


def check_unregistered_raf(
    src_dir: Path,
    parsed_src: dict[Path, tuple[str, str, list[tuple[int, int, int, str, str]]]],
    allowlist: dict[str, list[str]] | None = None,
) -> dict[str, Any]:
    """Detect unregistered requestAnimationFrame usages in 方块长沙/src/**/*.mjs."""
    effective_allowlist = allowlist if allowlist is not None else LEGACY_RAF_ALLOWLIST
    hits: list[dict[str, Any]] = []
    total_raf_calls = 0
    registered_count = 0

    for fpath, (raw, masked, _strings) in parsed_src.items():
        if not masked or "requestAnimationFrame" not in raw:
            continue
        rel_in_src = fpath.relative_to(src_dir).as_posix()
        raw_lines = raw.splitlines()
        masked_lines = masked.splitlines()
        allowed_pool = list(effective_allowlist.get(rel_in_src, []))

        for idx, m_line in enumerate(masked_lines, 1):
            if not RAF_RE.search(m_line):
                continue
            total_raf_calls += 1
            if rel_in_src in RAF_EXEMPT_ENTRIES:
                registered_count += 1
                continue
            stripped_raw = raw_lines[idx - 1].strip() if idx <= len(raw_lines) else ""
            if stripped_raw in allowed_pool:
                allowed_pool.remove(stripped_raw)
                registered_count += 1
                continue
            hits.append(
                {
                    "file": f"方块长沙/src/{rel_in_src}",
                    "line": idx,
                    "snippet": _line_snippet(raw_lines, idx),
                }
            )

    return {
        "scanned_files": len(parsed_src),
        "total_raf_calls": total_raf_calls,
        "registered_count": registered_count,
        "count": len(hits),
        "hits": hits,
    }


def _find_try_protected_offsets(masked: str, targets: list[int]) -> set[int]:
    """Determine which target offsets sit inside a synchronous try { ... } block.

    Tracks brace depth and resets function-boundary try protection so callbacks
    defined inside a try block are not falsely treated as try-protected.
    """
    if not targets:
        return set()
    target_set = set(targets)
    protected: set[int] = set()
    n = len(masked)

    # Each frame on brace_stack: "try" | "fn" | "other"
    brace_stack: list[str] = []
    pending_try = False
    pending_fn = False
    i = 0

    while i < n:
        if i in target_set:
            # Protected if there is a "try" frame above the nearest "fn" frame
            for frame in reversed(brace_stack):
                if frame == "fn":
                    break
                if frame == "try":
                    protected.add(i)
                    break

        ch = masked[i]
        if ch.isalpha() or ch == "_" or ch == "$":
            j = i + 1
            while j < n and (masked[j].isalnum() or masked[j] in ("_", "$")):
                j += 1
            word = masked[i:j]
            if word == "try":
                pending_try = True
                pending_fn = False
            elif word == "function":
                pending_fn = True
                pending_try = False
            elif word in ("catch", "finally"):
                pending_try = False
            i = j
            continue

        if ch == "=" and i + 1 < n and masked[i + 1] == ">":
            pending_fn = True
            pending_try = False
            i += 2
            continue

        if ch == "{":
            if pending_try:
                brace_stack.append("try")
            elif pending_fn:
                brace_stack.append("fn")
            else:
                brace_stack.append("other")
            pending_try = False
            pending_fn = False
        elif ch == "}":
            if brace_stack:
                brace_stack.pop()
            pending_try = False
            pending_fn = False
        elif ch == ";":
            pending_try = False
            pending_fn = False

        i += 1

    return protected


def check_bare_set_pointer_capture(
    src_dir: Path,
    parsed_src: dict[Path, tuple[str, str, list[tuple[int, int, int, str, str]]]],
) -> dict[str, Any]:
    """Detect setPointerCapture( calls outside try { ... } blocks in 方块长沙/src/**/*.mjs."""
    hits: list[dict[str, Any]] = []
    total_calls = 0

    for fpath, (raw, masked, _strings) in parsed_src.items():
        if not masked or "setPointerCapture" not in raw:
            continue
        rel_in_src = fpath.relative_to(src_dir).as_posix()
        matches = list(SET_POINTER_CAPTURE_RE.finditer(masked))
        if not matches:
            continue
        total_calls += len(matches)
        line_starts = _build_line_starts(raw)
        raw_lines = raw.splitlines()
        offsets = [m.start() for m in matches]
        protected = _find_try_protected_offsets(masked, offsets)
        for m in matches:
            if m.start() not in protected:
                line_no = _offset_to_line(line_starts, m.start())
                hits.append(
                    {
                        "file": f"方块长沙/src/{rel_in_src}",
                        "line": line_no,
                        "snippet": _line_snippet(raw_lines, line_no),
                    }
                )

    return {
        "scanned_files": len(parsed_src),
        "total_calls": total_calls,
        "count": len(hits),
        "hits": hits,
    }


def check_i18n_en_cjk_leaks(project_dir: Path) -> dict[str, Any]:
    """Detect CJK characters in non-key string literals of 方块长沙/src/i18n-en.mjs."""
    target = project_dir / "src" / "i18n-en.mjs"
    if not target.is_file():
        return {"file_exists": False, "count": 0, "hits": []}

    raw = target.read_text(encoding="utf-8-sig", errors="replace")
    line_starts = _build_line_starts(raw)
    raw_lines = raw.splitlines()
    n = len(raw)
    hits: list[dict[str, Any]] = []

    for m in _FAST_COMMENT_OR_STR_RE.finditer(raw):
        str_token = m.group(1)
        if not str_token:
            continue  # comment
        content = str_token[1:-1]
        if not CJK_RE.search(content):
            continue
        # Skip object property keys: string literal followed by ':' (ignoring whitespace)
        k = m.end()
        while k < n and raw[k].isspace():
            k += 1
        if k < n and raw[k] == ":":
            continue
        line_no = _offset_to_line(line_starts, m.start())
        hits.append(
            {
                "file": "方块长沙/src/i18n-en.mjs",
                "line": line_no,
                "snippet": _line_snippet(raw_lines, line_no),
            }
        )

    return {
        "file_exists": True,
        "count": len(hits),
        "hits": hits,
    }


def check_redline_baseline(
    repo_root: Path,
    project_dir: Path,
    parsed_src: dict[Path, tuple[str, str, list[tuple[int, int, int, str, str]]]],
) -> dict[str, Any]:
    """Check PointLight constructors in src/ and UTF-8 BOMs in src/ & 研究资料/docs/."""
    src_dir = project_dir / "src"
    pl_hits: list[dict[str, Any]] = []

    for fpath, (raw, masked, _strings) in parsed_src.items():
        if not masked or "PointLight" not in raw:
            continue
        rel_in_src = fpath.relative_to(src_dir).as_posix()
        line_starts = _build_line_starts(raw)
        raw_lines = raw.splitlines()
        for pat in (POINT_LIGHT_NEW_RE, POINT_LIGHT_REFLECT_RE):
            for m in pat.finditer(masked):
                line_no = _offset_to_line(line_starts, m.start())
                pl_hits.append(
                    {
                        "file": f"方块长沙/src/{rel_in_src}",
                        "line": line_no,
                        "snippet": _line_snippet(raw_lines, line_no),
                    }
                )

    bom_hits: list[dict[str, Any]] = []
    scanned_bom_files = 0
    for scan_root in (src_dir, repo_root / "研究资料" / "docs"):
        if not scan_root.is_dir():
            continue
        for fpath in sorted(scan_root.rglob("*")):
            if not fpath.is_file():
                continue
            scanned_bom_files += 1
            with fpath.open("rb") as fp:
                head = fp.read(3)
            if head == UTF8_BOM:
                rel = fpath.relative_to(repo_root).as_posix()
                bom_hits.append(
                    {
                        "file": rel,
                        "line": 1,
                        "snippet": "UTF-8 BOM (EF BB BF) detected at byte 0",
                    }
                )

    return {
        "point_lights": {
            "count": len(pl_hits),
            "hits": pl_hits,
        },
        "utf8_bom": {
            "scanned_files": scanned_bom_files,
            "count": len(bom_hits),
            "hits": bom_hits,
        },
    }


def run_audit(repo_root: Path) -> dict[str, Any]:
    t0 = time.perf_counter()
    project_dir = repo_root / "方块长沙"
    src_dir = project_dir / "src"

    parsed_src: dict[Path, tuple[str, str, list[tuple[int, int, int, str, str]]]] = {}
    for fpath in sorted(src_dir.rglob("*.mjs")):
        if not fpath.is_file():
            continue
        raw = fpath.read_text(encoding="utf-8-sig", errors="replace")
        if (
            "requestAnimationFrame" in raw
            or "setPointerCapture" in raw
            or "PointLight" in raw
        ):
            masked, strings = _mask_js_clean(raw)
        else:
            masked, strings = "", []
        parsed_src[fpath] = (raw, masked, strings)

    active_raf_allowlist = load_legacy_raf_allowlist(project_dir)
    dead_modules = check_dead_modules(project_dir, parsed_src)
    unregistered_raf = check_unregistered_raf(src_dir, parsed_src, allowlist=active_raf_allowlist)
    bare_spc = check_bare_set_pointer_capture(src_dir, parsed_src)
    i18n_leaks = check_i18n_en_cjk_leaks(project_dir)
    redline = check_redline_baseline(repo_root, project_dir, parsed_src)

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    summary = {
        "dead_modules": dead_modules["count"],
        "unregistered_raf": unregistered_raf["count"],
        "bare_set_pointer_capture": bare_spc["count"],
        "i18n_en_cjk_leaks": i18n_leaks["count"],
        "point_lights": redline["point_lights"]["count"],
        "utf8_bom_files": redline["utf8_bom"]["count"],
    }
    summary["total_findings"] = sum(summary.values())

    return {
        "tool": "r20-audit-health",
        "version": "1.0.0",
        "repo": str(repo_root),
        "elapsed_ms": elapsed_ms,
        "applicability": {
            "description": "Read-only static health & dead-code auditor for Block World (方块长沙) v0.7.0 -> v1.0.0 regression defense.",
            "target_layout": {
                "project_dir": "方块长沙",
                "src_dir": "方块长沙/src",
                "i18n_en_file": "方块长沙/src/i18n-en.mjs",
                "docs_dir": "研究资料/docs (optional; skipped if absent)",
            },
            "entry_modules_excluded_from_dead_check": sorted(ENTRY_MODULES),
            "registered_raf_modules": {
                "exempt_entry": sorted(RAF_EXEMPT_ENTRIES),
                "legacy_allowlist": active_raf_allowlist,
            },
        },
        "invalidation_conditions": [
            "Repository directory layout changes (方块长沙/src or 方块长沙/src/i18n-en.mjs moved/renamed).",
            "Dynamic module loading via computed strings not visible in static string literals or HTML/sw.js.",
            "LEGACY_RAF_ALLOWLIST in tests/perf-contract.test.mjs changes without updating r20-audit-health.py.",
            "Non-standard JS syntax outside ES2022.",
        ],
        "summary": summary,
        "checks": {
            "dead_modules": dead_modules,
            "unregistered_raf": unregistered_raf,
            "bare_set_pointer_capture": bare_spc,
            "i18n_en_cjk_leaks": i18n_leaks,
            "redline_baseline": redline,
        },
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Read-only static health & dead-code auditor for Block World (方块长沙)."
    )
    parser.add_argument("--repo", required=True, help="Path to repository root containing 方块长沙/")
    parser.add_argument("--json-out", help="Optional path to write UTF-8 (no BOM) JSON report")
    args = parser.parse_args(argv)

    repo_root = Path(args.repo).resolve()
    src_dir = repo_root / "方块长沙" / "src"
    if not repo_root.is_dir() or not src_dir.is_dir():
        sys.stderr.write(
            f"[r20-audit-health] Invalid --repo path: expected '{src_dir}' to exist.\n"
        )
        return 2

    report = run_audit(repo_root)
    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"

    if args.json_out:
        out_path = Path(args.json_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(payload.encode("utf-8"))

    sys.stdout.buffer.write(payload.encode("utf-8"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
