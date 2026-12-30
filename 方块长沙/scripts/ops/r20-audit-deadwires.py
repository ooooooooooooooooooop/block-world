#!/usr/bin/env python3
"""Read-only cross-module dead-wire and orphan-wiring auditor for 方块长沙 (R20).

Checks (all static, standard library only, zero side effects on the repository):
  1. dead_css_data_attrs
     Every `[data-<name>...]` state attribute referenced by `styles.css` selectors
     must be written somewhere in `src/**/*.mjs` or `index.html` via:
       - `dataset.<camelCase> = ...` (or compound assignment),
       - `dataset['<camelCase>'] = ...`,
       - `setAttribute('data-<name>', ...)`,
       - a dynamic `dataset[key] = ...` fed by a `dataset: { ... }` map or
         `Object.assign(el.dataset, { ... })`,
       - static markup (`data-<name>` attribute) in `index.html` or JS templates.
     Never-written attributes are reported with exact file/line/attr.  Attributes
     that ARE written (e.g. `data-scene-ready` via `dataset.sceneReady='true'`)
     are truthfully listed as wired with their write evidence and are NOT flagged.

  2. duplicate_audio_contexts
     Any AudioContext / webkitAudioContext construction under `src/**/*.mjs`
     outside the single main audio module `src/city-audio.mjs` is a finding.
     Aliased constructors (`const C = globalThis.AudioContext ?? ...; new C()`)
     are resolved per file.  Plain HTMLAudioElement (`new Audio()`) is only
     treated as an AudioContext when the file aliases a constructor name from
     `AudioContext`/`webkitAudioContext` (as `src/street-toys.mjs` does).

  3. unprotected_tick_loop
     The main animation loop `tick(...)` in `src/app.mjs` must contain a
     top-level `catch` branch inside its function body.  A body wrapped only in
     `try { ... } finally { ... }` lets one thrown frame skip `scheduleTick()`
     and permanently freeze the game loop.

  4. unreferenced_src_exports
     Named exports (`export function <name>` / `export const <name>`, including
     comma-separated `const` declarators) declared in `src/*.mjs` (entry files
     `app.mjs`, `home-shell.mjs`, `main.mjs` excluded) that have zero identifier
     references in any other file under `src/` (own file and `tests/` excluded),
     summarised by module.

Exit codes:
  0  audit ran and no finding failed the gate (default/advisory mode reports
     findings as `warn`; clean runs are `pass`)
  1  `--strict` was passed and at least one finding exists
  2  invalid arguments / missing or unreadable repository inputs
"""

from __future__ import annotations

import argparse
import bisect
import json
import re
import sys
import time
from collections import Counter, OrderedDict
from pathlib import Path
from typing import Any

SCHEMA_VERSION = "1.0.0"
TOOL = "r20-audit-deadwires"
MAIN_AUDIO_MODULE = "src/city-audio.mjs"
ENTRY_EXCLUDES = frozenset({"app.mjs", "home-shell.mjs", "main.mjs"})

# Third-party / test-only data attributes that are irrelevant to app state CSS.
IGNORED_DATA_ATTR_EXACT = frozenset(
    {
        "data-testid",
        "data-test",
        "data-test-id",
        "data-cy",
        "data-qa",
        "data-qa-id",
        "data-e2e",
        "data-nosnippet",
        "data-reactroot",
        "data-reactid",
        "data-react-checksum",
        "data-gtm",
    }
)
IGNORED_DATA_ATTR_PREFIXES = (
    "data-test-",
    "data-cy-",
    "data-qa-",
    "data-v-",
    "data-vue-",
    "data-emotion",
    "data-radix-",
    "data-headlessui",
    "data-svelte",
    "data-astro-",
    "data-nextjs",
    "data-next-",
    "data-remix-",
    "data-turbo-",
    "data-sentry-",
    "data-google-",
)

CSS_DATA_ATTR_RE = re.compile(r"\[data-([A-Za-z][A-Za-z0-9_-]*)")
DATASET_PROP_WRITE_RE = re.compile(
    r"\bdataset\s*\??\.\s*([A-Za-z_$][\w$]*)\s*"
    r"(?:=(?!=)|\+=|-=|\*\*?=|\/=|%=|\?\?=|\|\|=|&&=)"
)
DATASET_BRACKET_WRITE_RE = re.compile(
    r"\.dataset\s*\[\s*(['\"])([A-Za-z_$][\w$]*)\1\s*\]\s*"
    r"(?:=(?!=)|\+=|-=|\*\*?=|\/=|%=|\?\?=|\|\|=|&&=)"
)
SET_ATTRIBUTE_RE = re.compile(
    r"\bsetAttribute\s*(?:\?\.\s*)?\(\s*(['\"`])data-([A-Za-z0-9_-]+)\1"
)
TOGGLE_ATTRIBUTE_RE = re.compile(
    r"\btoggleAttribute\s*(?:\?\.\s*)?\(\s*(['\"`])data-([A-Za-z0-9_-]+)\1"
)
FUNC_HELPER_DEF_RE = re.compile(
    r"\bfunction\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{"
)
ARROW_HELPER_DEF_RE = re.compile(
    r"\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?"
    r"(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{"
)
DYNAMIC_DATASET_WRITE_RE = re.compile(
    r"\.dataset\s*\[\s*[A-Za-z_$][\w$]*\s*\]\s*"
    r"(?:=(?!=)|\+=|-=|\*\*?=|\/=|%=|\?\?=|\|\|=|&&=)"
)
DATASET_OBJECT_RE = re.compile(r"\bdataset\s*:\s*\{([^{}]*)\}")
OBJECT_ASSIGN_DATASET_RE = re.compile(
    r"Object\.assign\s*\([^,(){}]*\.dataset\s*,\s*\{([^{}]*)\}"
)
MARKUP_DATA_ATTR_RE = re.compile(
    r"(?<=[\s<])data-([A-Za-z][A-Za-z0-9_-]*)(?=\s*=|\s|/?>)"
)

AUDIO_DIRECT_RE = re.compile(
    r"\bnew\s+(?:(?:window|globalThis|self)\s*\.\s*)?(?:webkit)?AudioContext\s*\("
)
AUDIO_PAREN_RE = re.compile(
    r"\bnew\s*\(\s*[^()\n]*(?:webkit)?AudioContext[^()\n]*\)\s*\("
)
AUDIO_ALIAS_RE = re.compile(
    r"\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*"
    r"([^;\n]*(?:AudioContext|webkitAudioContext)[^;\n]*)"
)
AUDIO_ALIAS_TOKEN_RE = re.compile(r"\b(?:webkit)?AudioContext\b")

TICK_FUNC_RE = re.compile(r"\b(?:async\s+)?function\s+tick\s*\(")
TICK_ARROW_RE = re.compile(
    r"\b(?:const|let|var)\s+tick\s*=\s*(?:async\s*)?(?:function\s*)?"
    r"\([^)]*\)\s*=>\s*\{"
)

EXPORT_FUNC_RE = re.compile(
    r"^[ \t]*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)", re.M
)
EXPORT_CONST_RE = re.compile(
    r"^[ \t]*export\s+const\s+([A-Za-z_$][\w$]*)", re.M
)
TOKEN_RE = re.compile(r"[A-Za-z_$][\w$]*")

_REGEX_PREV_CHARS = frozenset("([{:;,=!&|?+-*%^~<>")
_REGEX_PREV_WORDS = frozenset(
    {
        "return",
        "typeof",
        "case",
        "in",
        "of",
        "delete",
        "void",
        "throw",
        "new",
        "else",
        "do",
        "yield",
        "await",
        "instanceof",
    }
)


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------


def resolve_project_root(repo_arg: str) -> tuple[Path, Path]:
    """Resolve (repo_root, project_root) from either outer 方块世界/ or inner 方块长沙/."""
    raw = Path(repo_arg).resolve()
    if not raw.exists() or not raw.is_dir():
        raise FileNotFoundError(f"Repository path does not exist: {raw}")
    inner = raw / "方块长沙"
    if inner.is_dir() and (inner / "src").is_dir():
        return raw, inner
    if (raw / "src").is_dir():
        parent = raw.parent if raw.name == "方块长沙" else raw
        return parent, raw
    raise FileNotFoundError(f"Could not locate 方块长沙/src under {raw}")


def _line_starts(text: str) -> list[int]:
    return [0] + [m.end() for m in re.finditer("\n", text)]


def _line_at(starts: list[int], offset: int) -> int:
    return bisect.bisect_right(starts, offset)


def _line_snippet(lines: list[str], line_no: int, limit: int = 240) -> str:
    if 1 <= line_no <= len(lines):
        text = lines[line_no - 1].strip()
        return text[:limit]
    return ""


def _camel_to_kebab(name: str) -> str:
    return re.sub(r"([a-z0-9])([A-Z])", r"\1-\2", name).lower()


def _is_ignored_data_attr(attr: str) -> bool:
    return attr in IGNORED_DATA_ATTR_EXACT or attr.startswith(IGNORED_DATA_ATTR_PREFIXES)


def _strip_css_comments(text: str) -> str:
    def repl(match: re.Match[str]) -> str:
        return re.sub(r"[^\n]", " ", match.group(0))

    return re.sub(r"/\*.*?\*/", repl, text, flags=re.DOTALL)


def _strip_html_comments(text: str) -> str:
    def repl(match: re.Match[str]) -> str:
        return re.sub(r"[^\n]", " ", match.group(0))

    return re.sub(r"<!--.*?-->", repl, text, flags=re.DOTALL)


def _regex_allowed(source: str, i: int) -> bool:
    """Heuristic: can a `/` at offset i begin a regex literal (not division)?"""
    j = i - 1
    while j >= 0 and source[j] in " \t\r\n":
        j -= 1
    if j < 0:
        return True
    ch = source[j]
    if ch in _REGEX_PREV_CHARS:
        return True
    if ch.isalnum() or ch in "_$":
        k = j
        while k >= 0 and (source[k].isalnum() or source[k] in "_$"):
            k -= 1
        return source[k + 1 : j + 1] in _REGEX_PREV_WORDS
    return False


_SCAN_CODE_SPECIAL_RE = re.compile(r'["\'`/{}]')
_SCAN_TPL_SPECIAL_RE = re.compile(r"[`\\]|\$\{")
_SQ_STR_RE = re.compile(r"'(?:\\[\s\S]|[^'\\\n])*'?")
_DQ_STR_RE = re.compile(r'"(?:\\[\s\S]|[^"\\\n])*"?')


_SCAN_NON_NL_RE = re.compile(r"[^\n]+")


def _blank_span_nl(span: str) -> str:
    if "\n" not in span:
        return " " * len(span)
    return _SCAN_NON_NL_RE.sub(lambda m: " " * (m.end() - m.start()), span)


def scan_js(
    source: str,
    *,
    mask_code: bool = True,
    keep_strings: bool = False,
    collect_templates: bool = False,
) -> tuple[str, str, list[str]]:
    """Scan JS and return (code_masked, comments_masked, template_chunks)."""
    n = len(source)
    code_parts: list[str] = []
    nc_parts: list[str] = []
    code_seg = 0
    nc_seg = 0
    templates: list[str] = []
    i = 0
    state = "code"
    tpl_stack: list[int] = []
    tpl_start = -1

    def blank_code(s: int, e: int) -> None:
        nonlocal code_seg
        if not mask_code or s >= e:
            return
        if s > code_seg:
            code_parts.append(source[code_seg:s])
        code_parts.append(_blank_span_nl(source[s:e]))
        code_seg = e

    def blank_nc(s: int, e: int) -> None:
        nonlocal nc_seg
        if not keep_strings or s >= e:
            return
        if s > nc_seg:
            nc_parts.append(source[nc_seg:s])
        nc_parts.append(_blank_span_nl(source[s:e]))
        nc_seg = e

    while i < n:
        if state == "code":
            m = _SCAN_CODE_SPECIAL_RE.search(source, i)
            if m is None:
                break
            pos = m.start()
            ch = source[pos]
            if ch == "/":
                nxt = source[pos + 1] if pos + 1 < n else ""
                if nxt == "/":
                    j = source.find("\n", pos + 2)
                    if j < 0:
                        j = n
                    blank_code(pos, j)
                    blank_nc(pos, j)
                    i = j
                    continue
                if nxt == "*":
                    j = source.find("*/", pos + 2)
                    j = n if j < 0 else j + 2
                    blank_code(pos, j)
                    blank_nc(pos, j)
                    i = j
                    continue
                if _regex_allowed(source, pos):
                    j = pos + 1
                    in_class = False
                    while j < n:
                        c = source[j]
                        if c == "\\":
                            j += 2
                            continue
                        if c == "\n":
                            break
                        if c == "[":
                            in_class = True
                        elif c == "]":
                            in_class = False
                        elif c == "/" and not in_class:
                            j += 1
                            while j < n and source[j].isalpha():
                                j += 1
                            break
                        j += 1
                    blank_code(pos, j)
                    blank_nc(pos, j)
                    i = j
                    continue
                i = pos + 1
                continue
            if ch in ("'", '"'):
                str_re = _SQ_STR_RE if ch == "'" else _DQ_STR_RE
                sm = str_re.match(source, pos)
                j = sm.end() if sm is not None else pos + 1
                blank_code(pos, j)
                i = j
                continue
            if ch == "`":
                blank_code(pos, pos + 1)
                if collect_templates:
                    tpl_start = pos + 1
                state = "template"
                i = pos + 1
                continue
            if tpl_stack:
                if ch == "{":
                    tpl_stack[-1] += 1
                elif ch == "}":
                    if tpl_stack[-1] == 0:
                        tpl_stack.pop()
                        blank_code(pos, pos + 1)
                        if collect_templates:
                            tpl_start = pos + 1
                        state = "template"
                        i = pos + 1
                        continue
                    tpl_stack[-1] -= 1
            i = pos + 1
        else:
            t_start = i
            while i < n:
                m = _SCAN_TPL_SPECIAL_RE.search(source, i)
                if m is None:
                    blank_code(t_start, n)
                    if collect_templates and tpl_start >= 0 and tpl_start < n:
                        templates.append(source[tpl_start:n])
                        tpl_start = -1
                    i = n
                    break
                tok = m.group(0)
                if tok == "\\":
                    i = min(n, m.start() + 2)
                    continue
                if tok == "`":
                    if collect_templates and tpl_start >= 0:
                        if tpl_start < m.start():
                            templates.append(source[tpl_start:m.start()])
                        tpl_start = -1
                    blank_code(t_start, m.end())
                    state = "code"
                    i = m.end()
                    break
                # '${'
                if collect_templates and tpl_start >= 0:
                    if tpl_start < m.start():
                        templates.append(source[tpl_start:m.start()])
                    tpl_start = -1
                blank_code(t_start, m.end())
                tpl_stack.append(0)
                state = "code"
                i = m.end()
                break

    if not mask_code or code_seg == 0:
        code_str = source
    else:
        if code_seg < n:
            code_parts.append(source[code_seg:])
        code_str = "".join(code_parts)

    if not keep_strings or nc_seg == 0:
        nc_str = source
    else:
        if nc_seg < n:
            nc_parts.append(source[nc_seg:])
        nc_str = "".join(nc_parts)

    return code_str, nc_str, templates


def _split_top_level_commas(text: str) -> list[tuple[int, str]]:
    """Split on commas at bracket depth 0 (aware of strings); return (offset, part)."""
    parts: list[tuple[int, str]] = []
    start = 0
    depth = 0
    i = 0
    n = len(text)
    quote: str | None = None
    while i < n:
        c = text[i]
        if quote is not None:
            if c == "\\":
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c in ("'", '"', "`"):
            quote = c
            i += 1
            continue
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth = max(0, depth - 1)
        elif c == "," and depth == 0:
            parts.append((start, text[start:i]))
            start = i + 1
        i += 1
    parts.append((start, text[start:]))
    return parts


def _const_decl_text(source: str, start: int, max_len: int = 4000) -> str:
    """Return the text of a `const` declaration starting after `const `."""
    limit = min(len(source), start + max_len)
    i = start
    depth = 0
    quote: str | None = None
    while i < limit:
        c = source[i]
        if quote is not None:
            if c == "\\":
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c in ("'", '"', "`"):
            quote = c
            i += 1
            continue
        if c in "([{":
            depth += 1
            i += 1
            continue
        if c in ")]}":
            depth = max(0, depth - 1)
            i += 1
            continue
        if depth == 0 and c == ";":
            return source[start:i]
        if depth == 0 and c == "\n":
            prev = source[start:i].rstrip()
            if prev.endswith((",", "=", "+", "-", "*", "/", "?", ":", "&", "|")):
                i += 1
                continue
            return source[start:i]
        i += 1
    return source[start:limit]


def _const_declarator_names(decl: str) -> list[tuple[int, str]]:
    """Extract (offset, name) for each top-level declarator, skipping destructuring."""
    out: list[tuple[int, str]] = []
    for offset, part in _split_top_level_commas(decl):
        m = re.match(r"\s*([A-Za-z_$][\w$]*)\s*(?:=|$)", part)
        if m:
            out.append((offset + m.start(1), m.group(1)))
    return out


# ---------------------------------------------------------------------------
# Check 1: dead_css_data_attrs
# ---------------------------------------------------------------------------


def check_dead_css_data_attrs(project_root: Path, src_texts: dict[Path, str] | None = None) -> dict[str, Any]:
    styles_path = project_root / "styles.css"
    if not styles_path.is_file():
        return {
            "id": "dead_css_data_attrs",
            "status": "fail",
            "severity": "high",
            "count": 1,
            "findings": [
                {
                    "rule": "missing_styles_css",
                    "file": "styles.css",
                    "line": 0,
                    "attr": None,
                    "snippet": "",
                    "message": "styles.css is missing from the project root; CSS data attrs cannot be audited",
                }
            ],
            "wired_attrs": [],
            "summary": {"css_data_attrs_total": 0, "wired_count": 0, "dead_count": 1},
            "ignored_attr_rules": {
                "exact": sorted(IGNORED_DATA_ATTR_EXACT),
                "prefixes": list(IGNORED_DATA_ATTR_PREFIXES),
            },
        }

    css_raw = styles_path.read_text(encoding="utf-8")
    css_nc = _strip_css_comments(css_raw)
    css_lines = css_nc.splitlines()
    css_starts = _line_starts(css_nc)

    attr_css_lines: "OrderedDict[str, list[int]]" = OrderedDict()
    ignored_seen: set[str] = set()
    for m in CSS_DATA_ATTR_RE.finditer(css_nc):
        attr = "data-" + m.group(1)
        if _is_ignored_data_attr(attr):
            ignored_seen.add(attr)
            continue
        line_no = _line_at(css_starts, m.start())
        attr_css_lines.setdefault(attr, []).append(line_no)

    watched_attrs = set(attr_css_lines)
    # camelCase -> attr for dataset property writes
    camel_to_attr: dict[str, str] = {}
    for attr in watched_attrs:
        parts = attr[len("data-") :].split("-")
        camel = parts[0] + "".join(p[:1].upper() + p[1:] for p in parts[1:])
        camel_to_attr[camel] = attr

    write_sites: dict[str, list[dict[str, Any]]] = {attr: [] for attr in watched_attrs}
    seen_site_keys: set[tuple[str, str, int, str]] = set()

    def add_site(attr: str, rel: str, source: str, starts: list[int], lines: list[str], offset: int, kind: str) -> None:
        if attr not in watched_attrs:
            return
        line_no = _line_at(starts, offset)
        key = (attr, rel, line_no, kind)
        if key in seen_site_keys:
            return
        seen_site_keys.add(key)
        write_sites[attr].append(
            {
                "file": rel,
                "line": line_no,
                "kind": kind,
                "snippet": _line_snippet(lines, line_no),
            }
        )

    def collect_from_text(source: str, rel: str, *, is_html: bool) -> None:
        raw_lines = source.splitlines()
        starts = _line_starts(source)
        if is_html:
            nc = _strip_html_comments(source)
            code = nc
            html_starts = _line_starts(nc)
        else:
            code, nc, _templates = scan_js(source, mask_code=True, keep_strings=True)
            html_starts = starts

        # 1) dataset.<camel> = ...
        for m in DATASET_PROP_WRITE_RE.finditer(code):
            attr = camel_to_attr.get(m.group(1))
            if attr:
                add_site(attr, rel, source, starts, raw_lines, m.start(), "dataset_property_assignment")

        # 2) dataset['camel'] = ... (string literal preserved in nc)
        for m in DATASET_BRACKET_WRITE_RE.finditer(nc):
            attr = camel_to_attr.get(m.group(2))
            if attr:
                add_site(attr, rel, source, starts, raw_lines, m.start(), "dataset_bracket_assignment")

        # 3) setAttribute/toggleAttribute('data-x', ...), including optional calls
        for m in SET_ATTRIBUTE_RE.finditer(nc):
            attr = "data-" + m.group(2)
            if attr in watched_attrs:
                add_site(attr, rel, source, starts, raw_lines, m.start(), "set_attribute")
        for m in TOGGLE_ATTRIBUTE_RE.finditer(nc):
            attr = "data-" + m.group(2)
            if attr in watched_attrs:
                add_site(attr, rel, source, starts, raw_lines, m.start(), "toggle_attribute")

        # 3b) local helper functions that delegate to setAttribute(node, name, value)
        if "setAttribute" in code:
            helper_names: set[str] = set()
            for hm in list(FUNC_HELPER_DEF_RE.finditer(code)) + list(ARROW_HELPER_DEF_RE.finditer(code)):
                open_idx = code.find("{", hm.end() - 1)
                if open_idx < 0:
                    continue
                close_idx = _find_matching_brace(code, open_idx)
                helper_body = code[open_idx : close_idx if close_idx >= 0 else len(code)]
                if "setAttribute" in helper_body:
                    helper_names.add(hm.group(1))
            for helper in helper_names:
                helper_call_re = re.compile(
                    r"\b" + re.escape(helper) + r"\s*\(\s*[^,()]+,\s*(['\"`])data-([A-Za-z0-9_-]+)\1"
                )
                for m in helper_call_re.finditer(nc):
                    attr = "data-" + m.group(2)
                    if attr in watched_attrs:
                        add_site(
                            attr,
                            rel,
                            source,
                            starts,
                            raw_lines,
                            m.start(),
                            "set_attribute_helper",
                        )

        # 4) dynamic dataset writes fed by a dataset: { ... } map / Object.assign
        has_dynamic = bool(DYNAMIC_DATASET_WRITE_RE.search(code))
        dynamic_maps: list[tuple[int, str]] = []
        if has_dynamic:
            for m in DATASET_OBJECT_RE.finditer(code):
                dynamic_maps.append((m.start(1), m.group(1)))
            for m in OBJECT_ASSIGN_DATASET_RE.finditer(code):
                dynamic_maps.append((m.start(1), m.group(1)))
        if dynamic_maps:
            for base, block in dynamic_maps:
                for offset, part in _split_top_level_commas(block):
                    pm = re.match(r"\s*([A-Za-z_$][\w$]*)\s*(?::|$)", part)
                    if not pm:
                        continue
                    attr = camel_to_attr.get(pm.group(1))
                    if attr:
                        add_site(
                            attr,
                            rel,
                            source,
                            starts,
                            raw_lines,
                            base + offset + pm.start(1),
                            "dataset_dynamic_map_write",
                        )

        # 5) static markup attributes (index.html, JS templates, quoted HTML)
        markup_source = nc if is_html else nc
        for m in MARKUP_DATA_ATTR_RE.finditer(markup_source):
            attr = "data-" + m.group(1)
            if attr in watched_attrs:
                add_site(attr, rel, source, starts, raw_lines, m.start(), "markup_attribute")

    html_path = project_root / "index.html"
    if html_path.is_file():
        collect_from_text(html_path.read_text(encoding="utf-8"), "index.html", is_html=True)

    src_dir = project_root / "src"
    if src_texts is not None:
        for path, raw in src_texts.items():
            if "dataset" not in raw and "setAttribute" not in raw and "data-" not in raw:
                continue
            rel = path.relative_to(project_root).as_posix()
            collect_from_text(raw, rel, is_html=False)
    elif src_dir.is_dir():
        for path in sorted(src_dir.rglob("*.mjs")):
            raw = path.read_text(encoding="utf-8")
            if "dataset" not in raw and "setAttribute" not in raw and "data-" not in raw:
                continue
            rel = path.relative_to(project_root).as_posix()
            collect_from_text(raw, rel, is_html=False)

    findings: list[dict[str, Any]] = []
    wired_attrs: list[dict[str, Any]] = []
    for attr, css_line_numbers in attr_css_lines.items():
        sites = sorted(write_sites[attr], key=lambda s: (s["file"], s["line"], s["kind"]))
        first_line = css_line_numbers[0]
        if not sites:
            findings.append(
                {
                    "rule": "dead_css_data_attr",
                    "attr": attr,
                    "file": "styles.css",
                    "line": first_line,
                    "css_lines": css_line_numbers,
                    "snippet": _line_snippet(css_lines, first_line),
                    "message": (
                        f"CSS state attribute [{attr}] (styles.css:{first_line}) is never "
                        "written by src/**/*.mjs or index.html"
                    ),
                }
            )
        else:
            wired_attrs.append(
                {
                    "attr": attr,
                    "status": "wired",
                    "css_file": "styles.css",
                    "css_line": first_line,
                    "css_lines": css_line_numbers,
                    "write_count": len(sites),
                    "write_sites": sites[:4],
                }
            )

    wired_attrs.sort(key=lambda item: item["attr"])
    findings.sort(key=lambda item: (item["file"], item["line"], item["attr"] or ""))

    return {
        "id": "dead_css_data_attrs",
        "status": "fail" if findings else "pass",
        "severity": "high" if findings else "none",
        "count": len(findings),
        "findings": findings,
        "wired_attrs": wired_attrs,
        "summary": {
            "css_data_attrs_total": len(attr_css_lines),
            "wired_count": len(wired_attrs),
            "dead_count": len(findings),
            "ignored_css_attrs": sorted(ignored_seen),
        },
        "ignored_attr_rules": {
            "exact": sorted(IGNORED_DATA_ATTR_EXACT),
            "prefixes": list(IGNORED_DATA_ATTR_PREFIXES),
        },
    }


# ---------------------------------------------------------------------------
# Check 2: duplicate_audio_contexts
# ---------------------------------------------------------------------------


def _find_audio_context_sites(source: str) -> list[dict[str, Any]]:
    code, _nc, _templates = scan_js(source, mask_code=True, keep_strings=False)
    starts = _line_starts(source)
    raw_lines = source.splitlines()
    sites: list[tuple[int, str, str | None]] = []

    for m in AUDIO_DIRECT_RE.finditer(code):
        sites.append((m.start(), "direct", None))
    for m in AUDIO_PAREN_RE.finditer(code):
        sites.append((m.start(), "parenthesized", None))

    aliases: dict[str, re.Match[str]] = {}
    for m in AUDIO_ALIAS_RE.finditer(code):
        alias_name = m.group(1)
        rhs = m.group(2)
        if AUDIO_ALIAS_TOKEN_RE.search(rhs):
            aliases[alias_name] = m
    for alias_name in aliases:
        alias_new_re = re.compile(r"\bnew\s+" + re.escape(alias_name) + r"\s*\(")
        for m in alias_new_re.finditer(code):
            sites.append((m.start(), "alias", alias_name))

    dedup: dict[tuple[int, int], dict[str, Any]] = {}
    for offset, kind, alias_name in sites:
        line_no = _line_at(starts, offset)
        col = offset - starts[line_no - 1]
        key = (line_no, col)
        if key in dedup:
            continue
        dedup[key] = {
            "line": line_no,
            "column": col + 1,
            "kind": kind,
            "alias": alias_name,
            "snippet": _line_snippet(raw_lines, line_no),
        }
    return [dedup[k] for k in sorted(dedup)]


def check_duplicate_audio_contexts(project_root: Path, src_texts: dict[Path, str] | None = None) -> dict[str, Any]:
    src_dir = project_root / "src"
    findings: list[dict[str, Any]] = []
    allowed_main_sites: list[dict[str, Any]] = []
    scanned_files = 0

    items = src_texts.items() if src_texts is not None else (
        ((p, p.read_text(encoding="utf-8")) for p in sorted(src_dir.rglob("*.mjs")))
        if src_dir.is_dir() else ()
    )
    for path, raw in items:
        if "AudioContext" not in raw:
            continue
        scanned_files += 1
        rel = path.relative_to(project_root).as_posix()
        sites = _find_audio_context_sites(raw)
        if rel == MAIN_AUDIO_MODULE:
            for site in sites:
                allowed_main_sites.append({"file": rel, **site})
            continue
        for site in sites:
            findings.append(
                {
                    "rule": "duplicate_audio_context",
                    "file": rel,
                    **site,
                    "constructor": "AudioContext",
                    "message": (
                        f"{rel}:{site['line']} creates an independent AudioContext "
                        f"({site['kind']}); only {MAIN_AUDIO_MODULE} may own an AudioContext"
                    ),
                }
            )

    findings.sort(key=lambda item: (item["file"], item["line"], item["column"]))

    return {
        "id": "duplicate_audio_contexts",
        "status": "fail" if findings else "pass",
        "severity": "high" if findings else "none",
        "count": len(findings),
        "findings": findings,
        "main_audio_module": MAIN_AUDIO_MODULE,
        "allowed_main_module_sites": allowed_main_sites,
        "summary": {
            "files_mentioning_audio_context": scanned_files,
            "duplicate_sites_outside_main": len(findings),
            "allowed_sites_in_main": len(allowed_main_sites),
        },
    }


# ---------------------------------------------------------------------------
# Check 3: unprotected_tick_loop
# ---------------------------------------------------------------------------


def _find_matching_brace(code: str, open_idx: int) -> int:
    depth = 0
    for i in range(open_idx, len(code)):
        ch = code[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return i
    return -1


def _top_level_keywords(body: str) -> list[tuple[int, str]]:
    """Return (offset, keyword) for try/catch/finally tokens at brace depth 0."""
    out: list[tuple[int, str]] = []
    depth = 0
    i = 0
    n = len(body)
    while i < n:
        ch = body[i]
        if ch == "{":
            depth += 1
            i += 1
            continue
        if ch == "}":
            depth = max(0, depth - 1)
            i += 1
            continue
        if depth == 0 and (ch.isalpha() or ch in "_$"):
            j = i + 1
            while j < n and (body[j].isalnum() or body[j] in "_$"):
                j += 1
            word = body[i:j]
            if word in ("try", "catch", "finally"):
                out.append((i, word))
            i = j
            continue
        if depth == 0 and (ch.isdigit()):
            j = i + 1
            while j < n and (body[j].isalnum() or body[j] in "_$"):
                j += 1
            i = j
            continue
        i += 1
    return out


def check_unprotected_tick_loop(project_root: Path, src_texts: dict[Path, str] | None = None) -> dict[str, Any]:
    app_path = project_root / "src" / "app.mjs"
    if not app_path.is_file():
        return {
            "id": "unprotected_tick_loop",
            "status": "fail",
            "severity": "high",
            "count": 1,
            "findings": [
                {
                    "rule": "missing_app_mjs",
                    "file": "src/app.mjs",
                    "line": 0,
                    "snippet": "",
                    "message": "src/app.mjs is missing; tick() loop protection cannot be audited",
                }
            ],
            "evidence": {},
        }

    raw = src_texts[app_path] if (src_texts is not None and app_path in src_texts) else app_path.read_text(encoding="utf-8")
    code, _nc, _templates = scan_js(raw, mask_code=True, keep_strings=False)
    starts = _line_starts(raw)
    raw_lines = raw.splitlines()

    tick_line: int | None = None
    body_open: int | None = None
    header_offset: int | None = None

    m = TICK_FUNC_RE.search(code)
    if m:
        header_offset = m.start()
        tick_line = _line_at(starts, header_offset)
        # Find matching ')' of the parameter list, then the opening '{'.
        i = m.end() - 1  # at '('
        depth = 1
        i += 1
        while i < len(code) and depth > 0:
            if code[i] == "(":
                depth += 1
            elif code[i] == ")":
                depth -= 1
            i += 1
        while i < len(code) and code[i] in " \t\r\n":
            i += 1
        if i < len(code) and code[i] == "{":
            body_open = i
    else:
        m2 = TICK_ARROW_RE.search(code)
        if m2:
            header_offset = m2.start()
            tick_line = _line_at(starts, header_offset)
            body_open = m2.end() - 1

    if body_open is None:
        return {
            "id": "unprotected_tick_loop",
            "status": "fail",
            "severity": "high",
            "count": 1,
            "findings": [
                {
                    "rule": "tick_function_not_found",
                    "file": "src/app.mjs",
                    "line": 0,
                    "snippet": "",
                    "message": "could not locate the main tick() loop function in src/app.mjs",
                }
            ],
            "evidence": {"tick_found": False},
        }

    body_close = _find_matching_brace(code, body_open)
    if body_close < 0:
        body_close = len(code) - 1
    body = code[body_open + 1 : body_close]
    keywords = _top_level_keywords(body)
    has_try = any(word == "try" for _off, word in keywords)
    has_catch = any(word == "catch" for _off, word in keywords)
    has_finally = any(word == "finally" for _off, word in keywords)

    body_start_line = _line_at(starts, body_open)
    body_end_line = _line_at(starts, body_close)

    findings: list[dict[str, Any]] = []
    if not has_catch:
        try_lines = [
            _line_at(starts, body_open + 1 + off)
            for off, word in keywords
            if word == "try"
        ]
        snippet_line = tick_line or 0
        findings.append(
            {
                "rule": "unprotected_tick_loop",
                "file": "src/app.mjs",
                "line": snippet_line,
                "snippet": _line_snippet(raw_lines, snippet_line),
                "body_lines": [body_start_line, body_end_line],
                "try_lines": try_lines,
                "has_try": has_try,
                "has_catch": False,
                "has_finally": has_finally,
                "message": (
                    "src/app.mjs tick() has no top-level catch branch"
                    + (" (only try/finally)" if has_try and has_finally else "")
                    + "; a single thrown frame skips scheduleTick() and permanently freezes the loop"
                ),
            }
        )

    return {
        "id": "unprotected_tick_loop",
        "status": "fail" if findings else "pass",
        "severity": "high" if findings else "none",
        "count": len(findings),
        "findings": findings,
        "evidence": {
            "tick_found": True,
            "tick_line": tick_line,
            "body_lines": [body_start_line, body_end_line],
            "has_top_level_try": has_try,
            "has_top_level_catch": has_catch,
            "has_top_level_finally": has_finally,
        },
    }


# ---------------------------------------------------------------------------
# Check 4: unreferenced_src_exports
# ---------------------------------------------------------------------------


def check_unreferenced_src_exports(project_root: Path, src_texts: dict[Path, str] | None = None) -> dict[str, Any]:
    src_dir = project_root / "src"
    if not src_dir.is_dir():
        return {
            "id": "unreferenced_src_exports",
            "status": "fail",
            "severity": "high",
            "count": 1,
            "findings": [
                {
                    "rule": "missing_src_dir",
                    "file": "src",
                    "line": 0,
                    "snippet": "",
                    "message": "src/ directory is missing; exports cannot be audited",
                }
            ],
            "by_module": {},
            "summary": {"modules_scanned": 0, "exports_scanned": 0, "unreferenced_exports": 1},
        }

    if src_texts is not None:
        all_files = list(src_texts.keys())
        texts = src_texts
    else:
        all_files = sorted(src_dir.rglob("*.mjs"))
        texts = {path: path.read_text(encoding="utf-8") for path in all_files}

    definitions: list[tuple[Path, str, str, int, str]] = []
    root_files = sorted(p for p in all_files if p.parent == src_dir)
    for path in root_files:
        if path.name in ENTRY_EXCLUDES:
            continue
        text = texts[path]
        if "export" not in text:
            continue
        raw_lines = text.splitlines()
        starts = _line_starts(text)

        for m in EXPORT_FUNC_RE.finditer(text):
            name = m.group(1)
            line_no = _line_at(starts, m.start())
            definitions.append((path, name, "function", line_no, _line_snippet(raw_lines, line_no)))

        for m in EXPORT_CONST_RE.finditer(text):
            first_name = m.group(1)
            name_start = m.start(1)
            decl = _const_decl_text(text, m.end(1))
            names = _const_declarator_names(first_name + decl)
            if not names:
                names = [(0, first_name)]
            for rel_offset, name in names:
                abs_offset = name_start + rel_offset
                line_no = _line_at(starts, abs_offset)
                definitions.append((path, name, "const", line_no, _line_snippet(raw_lines, line_no)))

    # An export in `path` has >=1 external reference iff its identifier appears
    # in at least one file other than `path` (i.e. in >=2 files, or in 1 file != path).
    needed_names: set[str] = {name for _p, name, _k, _l, _s in definitions}
    first_seen_in: dict[str, Path | None] = {}  # None sentinel = seen in >=2 files
    unresolved = set(needed_names)
    for path in all_files:
        if not unresolved:
            break
        tokens = set(TOKEN_RE.findall(texts[path]))
        hits = tokens & unresolved
        for tok in hits:
            prev = first_seen_in.get(tok)
            if prev is None and tok not in first_seen_in:
                first_seen_in[tok] = path
            elif prev is not None and prev != path:
                first_seen_in[tok] = None
                unresolved.discard(tok)

    # De-duplicate definitions (same file/name/line) while preserving order.
    seen_defs: set[tuple[str, str, int]] = set()
    findings: list[dict[str, Any]] = []
    by_module: dict[str, dict[str, Any]] = {}
    modules_scanned: set[str] = set()
    for path, name, kind, line_no, snippet in definitions:
        rel = path.relative_to(project_root).as_posix()
        modules_scanned.add(rel)
        key = (rel, name, line_no)
        if key in seen_defs:
            continue
        seen_defs.add(key)
        seen_owner = first_seen_in.get(name)
        has_external_ref = (name in first_seen_in) and (seen_owner is None or seen_owner != path)
        if not has_external_ref:
            findings.append(
                {
                    "rule": "unreferenced_src_export",
                    "module": rel,
                    "file": rel,
                    "line": line_no,
                    "name": name,
                    "kind": kind,
                    "references": 0,
                    "snippet": snippet,
                    "message": (
                        f"export {kind} {name} in {rel}:{line_no} has zero references "
                        "elsewhere under src/"
                    ),
                }
            )
            module_entry = by_module.setdefault(rel, {"count": 0, "exports": []})
            module_entry["count"] += 1
            module_entry["exports"].append(name)

    findings.sort(key=lambda item: (item["file"], item["line"], item["name"]))
    by_module = {k: by_module[k] for k in sorted(by_module)}

    return {
        "id": "unreferenced_src_exports",
        "status": "fail" if findings else "pass",
        "severity": "high" if findings else "none",
        "count": len(findings),
        "findings": findings,
        "by_module": by_module,
        "summary": {
            "src_files_scanned": len(all_files),
            "root_modules_scanned": len(modules_scanned),
            "exports_scanned": len(seen_defs),
            "unreferenced_exports": len(findings),
            "unreferenced_modules": len(by_module),
        },
        "excluded_entry_files": sorted(f"src/{name}" for name in ENTRY_EXCLUDES),
    }


# ---------------------------------------------------------------------------
# Audit orchestration & CLI
# ---------------------------------------------------------------------------


def run_audit(repo_arg: str, strict: bool = False) -> tuple[dict[str, Any], int]:
    t0 = time.perf_counter()
    repo_root, project_root = resolve_project_root(repo_arg)
    src_dir = project_root / "src"
    src_texts: dict[Path, str] | None = (
        {p: p.read_text(encoding="utf-8") for p in sorted(src_dir.rglob("*.mjs"))}
        if src_dir.is_dir()
        else None
    )

    checks = {
        "dead_css_data_attrs": check_dead_css_data_attrs(project_root, src_texts=src_texts),
        "duplicate_audio_contexts": check_duplicate_audio_contexts(project_root, src_texts=src_texts),
        "unprotected_tick_loop": check_unprotected_tick_loop(project_root, src_texts=src_texts),
        "unreferenced_src_exports": check_unreferenced_src_exports(project_root, src_texts=src_texts),
    }

    for check in checks.values():
        if check["status"] == "fail" and not strict:
            check["status"] = "warn"

    failed_checks = sum(1 for c in checks.values() if c["status"] == "fail")
    warn_checks = sum(1 for c in checks.values() if c["status"] == "warn")
    passed_checks = sum(1 for c in checks.values() if c["status"] == "pass")
    total_findings = sum(c["count"] for c in checks.values())

    if failed_checks > 0:
        overall_status = "fail"
    elif warn_checks > 0:
        overall_status = "warn"
    else:
        overall_status = "pass"
    exit_code = 1 if failed_checks > 0 else 0

    duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    report = {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "duration_ms": duration_ms,
        "strict": strict,
        "mode": "read-only",
        "repo_root": str(repo_root),
        "project_root": str(project_root),
        "applicability": {
            "project": "方块长沙",
            "mode": "read-only static audit",
            "scopes": [
                "方块长沙/styles.css",
                "方块长沙/index.html",
                "方块长沙/src/**/*.mjs",
                "方块长沙/src/*.mjs (named export definitions)",
            ],
            "excluded_from_export_definitions": [
                "方块长沙/src/app.mjs",
                "方块长沙/src/home-shell.mjs",
                "方块长沙/src/main.mjs",
            ],
            "allowed_audio_context_module": f"方块长沙/{MAIN_AUDIO_MODULE}",
        },
        "invalidation_conditions": [
            "Any edit to 方块长沙/styles.css or 方块长沙/index.html",
            "Any edit to 方块长沙/src/**/*.mjs (datasets, setAttribute, AudioContext, tick loop, exports)",
            "Any change to ignored third-party data-* attribute rules or entry-file exclusions",
            "Any change to the allowed audio module src/city-audio.mjs or main tick loop location",
        ],
        "status": overall_status,
        "summary": {
            "total_checks": len(checks),
            "passed_checks": passed_checks,
            "warn_checks": warn_checks,
            "failed_checks": failed_checks,
            "total_findings": total_findings,
            "by_check": {
                key: {"status": value["status"], "count": value["count"]}
                for key, value in checks.items()
            },
        },
        "checks": checks,
    }
    return report, exit_code


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(
        description=(
            "Read-only cross-module dead-wire and orphan-wiring auditor for 方块长沙 "
            "(CSS data attrs, AudioContext ownership, tick() catch protection, orphan exports)."
        )
    )
    parser.add_argument(
        "--repo",
        required=True,
        help="Path to outer 方块世界/ or inner 方块长沙/ directory.",
    )
    parser.add_argument(
        "--json-out",
        default="",
        help="Optional file path to write UTF-8 (no BOM) JSON report.",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Fail (exit 1) when any finding exists; default is advisory (findings reported as warn, exit 0).",
    )
    args = parser.parse_args(argv)

    try:
        report, exit_code = run_audit(args.repo, strict=args.strict)
    except Exception as exc:  # noqa: BLE001 - surfaced as structured CLI error
        err_payload = {
            "schema_version": SCHEMA_VERSION,
            "tool": TOOL,
            "status": "error",
            "error": str(exc),
        }
        sys.stderr.write(json.dumps(err_payload, ensure_ascii=False, indent=2) + "\n")
        return 2

    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.json_out:
        out_path = Path(args.json_out).resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        # Write exact UTF-8 bytes without BOM (no platform newline translation).
        out_path.write_bytes(payload.encode("utf-8"))

    sys.stdout.write(payload)
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
