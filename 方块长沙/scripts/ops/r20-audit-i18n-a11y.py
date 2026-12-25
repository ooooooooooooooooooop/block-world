#!/usr/bin/env python3
"""R20 read-only bilingual / accessibility / player-copy audit CLI.

Standard library only. The audited repository is opened read-only; the only
optional write is the JSON report explicitly requested with ``--json-out``.

Checks
------
1. ``i18n_en_cjk_leaks``   CJK characters left in English translation values
                           (``src/i18n-en.mjs``; keys and comments ignored).
2. ``modal_a11y_gaps``     Static modal-like containers in ``index.html`` that
                           are missing ``role="dialog"`` or ``aria-modal="true"``.
3. ``hover_only_title_info``
                           Long/descriptive ``title="..."`` tooltips that have
                           no synchronous ``aria-label`` / ``aria-labelledby``
                           or equivalent visible text (touch-unreachable).
4. ``internal_jargon_in_ui``
                           Player-visible Chinese copy that exposes ``wss://``
                           operations hints or internal chunk keys / terms.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

SCHEMA_VERSION = "r20.audit.i18n_a11y.v1"
TOOL_NAME = "r20-audit-i18n-a11y"
CHECK_IDS = (
    "i18n_en_cjk_leaks",
    "modal_a11y_gaps",
    "hover_only_title_info",
    "internal_jargon_in_ui",
)

# Han ideographs (CJK Unified + Compatibility) and CJK/fullwidth punctuation.
HAN_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
CJK_LEAK_RE = re.compile(
    r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff01-\uff5e\uffe0-\uffe6]"
)

# ---------------------------------------------------------------------------
# Small JavaScript lexer (comments / strings / templates / regex aware)
# ---------------------------------------------------------------------------

_JS_ID_START_RE = re.compile(r"[A-Za-z_$]")
_JS_ID_RE = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*")
_JS_NUM_RE = re.compile(
    r"(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|"
    r"(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)n?"
)
_SIMPLE_ESCAPES = {
    "n": "\n",
    "r": "\r",
    "t": "\t",
    "b": "\b",
    "f": "\f",
    "v": "\v",
    "0": "\0",
}
_REGEX_PREV_CHARS = set("(,=:[!&|?{};+-*%^~<>")
_REGEX_PREV_KEYWORDS = {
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
    "default",
}


def _decode_escape(source: str, i: int) -> tuple[str, int]:
    """Decode a JavaScript escape sequence starting at source[i] == '\\'."""
    n = len(source)
    if i + 1 >= n:
        return "\\", 1
    c = source[i + 1]
    if c == "\n":
        return "", 2
    if c == "\r":
        if i + 2 < n and source[i + 2] == "\n":
            return "", 3
        return "", 2
    if c in _SIMPLE_ESCAPES:
        return _SIMPLE_ESCAPES[c], 2
    if c == "x" and i + 3 < n:
        try:
            return chr(int(source[i + 2 : i + 4], 16)), 4
        except ValueError:
            pass
    if c == "u":
        if i + 2 < n and source[i + 2] == "{":
            end = source.find("}", i + 3)
            if end != -1:
                try:
                    return chr(int(source[i + 3 : end], 16)), end - i + 1
                except (ValueError, OverflowError):
                    pass
        elif i + 5 < n:
            try:
                return chr(int(source[i + 2 : i + 6], 16)), 6
            except ValueError:
                pass
    return c, 2


def _read_js_string(source: str, i: int) -> tuple[str, int, int]:
    """Read a '...' or \"...\" literal at source[i]; return (value, end, newlines)."""
    n = len(source)
    quote = source[i]
    i += 1
    out: list[str] = []
    newlines = 0
    while i < n:
        c = source[i]
        if c == "\\":
            if i + 1 < n and source[i + 1] in "\r\n":
                if source[i + 1] == "\r" and i + 2 < n and source[i + 2] == "\n":
                    i += 3
                else:
                    i += 2
                newlines += 1
                continue
            dec, consumed = _decode_escape(source, i)
            out.append(dec)
            i += consumed
            continue
        if c == quote:
            i += 1
            break
        if c == "\n":
            newlines += 1
        out.append(c)
        i += 1
    return "".join(out), i, newlines


def _read_js_template(source: str, i: int) -> tuple[str, int, int]:
    """Read a template literal at source[i] == '`'; keep ${...} text in value."""
    n = len(source)
    i += 1
    out: list[str] = []
    newlines = 0
    while i < n:
        c = source[i]
        if c == "\\":
            if i + 1 < n and source[i + 1] in "\r\n":
                if source[i + 1] == "\r" and i + 2 < n and source[i + 2] == "\n":
                    i += 3
                else:
                    i += 2
                newlines += 1
                continue
            dec, consumed = _decode_escape(source, i)
            out.append(dec)
            i += consumed
            continue
        if c == "`":
            i += 1
            break
        if c == "$" and i + 1 < n and source[i + 1] == "{":
            out.append("${")
            expr_start = i + 2
            i = expr_start
            depth = 1
            while i < n and depth > 0:
                ec = source[i]
                if ec in ('"', "'"):
                    _, i, nl = _read_js_string(source, i)
                    newlines += nl
                    continue
                if ec == "`":
                    _, i, nl = _read_js_template(source, i)
                    newlines += nl
                    continue
                if ec == "/" and i + 1 < n and source[i + 1] == "/":
                    j = source.find("\n", i)
                    i = n if j == -1 else j
                    continue
                if ec == "/" and i + 1 < n and source[i + 1] == "*":
                    j = source.find("*/", i + 2)
                    if j == -1:
                        i = n
                    else:
                        newlines += source.count("\n", i, j + 2)
                        i = j + 2
                    continue
                if ec == "{":
                    depth += 1
                    i += 1
                    continue
                if ec == "}":
                    depth -= 1
                    if depth == 0:
                        out.append(source[expr_start:i] + "}")
                        i += 1
                        break
                    i += 1
                    continue
                if ec == "\n":
                    newlines += 1
                i += 1
            else:
                out.append(source[expr_start:i] + "}")
            continue
        if c == "\n":
            newlines += 1
        out.append(c)
        i += 1
    return "".join(out), i, newlines


def _skip_regex(source: str, i: int) -> int:
    """Skip a JavaScript regex literal starting at source[i] == '/'."""
    n = len(source)
    i += 1
    in_class = False
    while i < n:
        c = source[i]
        if c == "\\":
            i += 2
            continue
        if c == "[":
            in_class = True
            i += 1
            continue
        if c == "]":
            in_class = False
            i += 1
            continue
        if c == "/" and not in_class:
            i += 1
            while i < n and source[i].isalpha():
                i += 1
            return i
        if c == "\n":
            return i
        i += 1
    return i


def _regex_can_start(last) -> bool:
    if last is None:
        return True
    kind, value = last
    if kind == "punct":
        return value in _REGEX_PREV_CHARS
    if kind == "ident":
        return value in _REGEX_PREV_KEYWORDS
    return False


def iter_js_tokens(source: str):
    """Yield string/template literals and structural tokens; comments/regex skipped."""
    i = 0
    n = len(source)
    line = 1
    last = None
    while i < n:
        c = source[i]
        if c in " \t\f\v\r\ufeff":
            i += 1
            continue
        if c == "\n":
            line += 1
            i += 1
            continue
        if c == "/" and i + 1 < n and source[i + 1] == "/":
            j = source.find("\n", i)
            i = n if j == -1 else j
            continue
        if c == "/" and i + 1 < n and source[i + 1] == "*":
            j = source.find("*/", i + 2)
            if j == -1:
                line += source.count("\n", i)
                i = n
                continue
            line += source.count("\n", i, j + 2)
            i = j + 2
            continue
        if c in ('"', "'"):
            start_line = line
            start = i
            value, i, nl = _read_js_string(source, i)
            line += nl
            yield {"type": "string", "value": value, "raw": source[start:i], "line": start_line}
            last = ("string", value)
            continue
        if c == "`":
            start_line = line
            start = i
            value, i, nl = _read_js_template(source, i)
            line += nl
            yield {"type": "template", "value": value, "raw": source[start:i], "line": start_line}
            last = ("template", value)
            continue
        if c == "/" and _regex_can_start(last):
            start = i
            i = _skip_regex(source, i)
            line += source.count("\n", start, i)
            last = ("regex", "/")
            continue
        if _JS_ID_START_RE.match(c):
            m = _JS_ID_RE.match(source, i)
            word = m.group(0)
            i = m.end()
            yield {"type": "ident", "value": word, "raw": word, "line": line}
            last = ("ident", word)
            continue
        if c.isdigit() or (c == "." and i + 1 < n and source[i + 1].isdigit()):
            m = _JS_NUM_RE.match(source, i)
            if m and m.end() > i:
                i = m.end()
                last = ("number", "0")
                continue
        yield {"type": "punct", "value": c, "raw": c, "line": line}
        last = ("punct", c)
        i += 1


def _clip(text: str, limit: int) -> str:
    text = str(text)
    return text if len(text) <= limit else text[: limit - 1] + "…"


# ---------------------------------------------------------------------------
# Check 1: English translation values containing CJK characters
# ---------------------------------------------------------------------------


def _cjk_segments(text: str) -> list[str]:
    segments: list[str] = []
    current: list[str] = []
    for ch in text:
        if CJK_LEAK_RE.match(ch):
            current.append(ch)
        elif current:
            segments.append("".join(current))
            current = []
    if current:
        segments.append("".join(current))
    return segments


def parse_i18n_en_entries(path: Path) -> tuple[list[tuple[str, str, int]], bool]:
    """Return (key, value, line) entries from the EN object literal."""
    source = path.read_text(encoding="utf-8")
    tokens = list(iter_js_tokens(source))
    entries: list[tuple[str, str, int]] = []

    start_idx = None
    for idx, tok in enumerate(tokens):
        if tok["type"] == "ident" and tok["value"] == "EN":
            for j in range(idx + 1, min(len(tokens), idx + 14)):
                if tokens[j]["type"] == "punct" and tokens[j]["value"] == "{":
                    start_idx = j
                    break
            if start_idx is not None:
                break

    if start_idx is not None:
        depth = 0
        j = start_idx
        while j < len(tokens):
            tok = tokens[j]
            if tok["type"] == "punct":
                if tok["value"] == "{":
                    depth += 1
                    j += 1
                    continue
                if tok["value"] == "}":
                    depth -= 1
                    if depth == 0:
                        break
                    j += 1
                    continue
                if tok["value"] == ",":
                    j += 1
                    continue
            if (
                depth == 1
                and tok["type"] == "string"
                and j + 2 < len(tokens)
                and tokens[j + 1]["type"] == "punct"
                and tokens[j + 1]["value"] == ":"
                and tokens[j + 2]["type"] in ("string", "template")
            ):
                entries.append((tok["value"], tokens[j + 2]["value"], tok["line"]))
                j += 3
                continue
            j += 1
        return entries, False

    # Fallback for a renamed export: every key: value string pair in the file.
    for j in range(len(tokens) - 2):
        if (
            tokens[j]["type"] == "string"
            and tokens[j + 1]["type"] == "punct"
            and tokens[j + 1]["value"] == ":"
            and tokens[j + 2]["type"] in ("string", "template")
        ):
            entries.append((tokens[j]["value"], tokens[j + 2]["value"], tokens[j]["line"]))
    return entries, True


def check_i18n_en_cjk_leaks(project_root: Path) -> dict:
    rel = "src/i18n-en.mjs"
    path = project_root / rel
    result = {
        "title": "英文翻译值残留中文（CJK）泄漏",
        "files_scanned": [],
        "skipped_files": [],
        "findings": [],
        "notes": [],
    }
    if not path.is_file():
        result["skipped_files"].append(rel)
        result["notes"].append("未找到英文翻译包，跳过该检查。")
        return result
    try:
        entries, fallback = parse_i18n_en_entries(path)
    except (OSError, UnicodeDecodeError) as exc:
        result["skipped_files"].append(rel)
        result["notes"].append(f"无法读取英文翻译包：{exc}")
        return result
    result["files_scanned"].append(rel)
    if fallback:
        result["notes"].append("未定位到 EN 对象字面量，已回退为扫描文件内全部 key: value 字符串对。")
    if not entries:
        result["notes"].append("未解析到任何英文翻译条目，请人工核对解析器兼容性。")
    for key, value, line in entries:
        segments = _cjk_segments(value)
        if not segments:
            continue
        result["findings"].append(
            {
                "file": rel,
                "line": line,
                "key": key,
                "value": value,
                "leaked_segments": segments,
                "leaked_text": "".join(segments),
            }
        )
    return result


# ---------------------------------------------------------------------------
# Check 2: static modal containers missing dialog / aria-modal attributes
# ---------------------------------------------------------------------------

CONTAINER_TAGS = {"section", "div", "dialog", "aside", "form", "article", "main", "nav"}
MODAL_NAME_RE = re.compile(r"(?:^|[-_])(?:panel|dialog|modal|overlay)$", re.I)
DECORATIVE_NAME_RE = re.compile(r"(?:backdrop|scrim|mask)", re.I)


def _has_modal_feature(token: str) -> bool:
    return bool(MODAL_NAME_RE.search(token.strip()))


class _ModalAuditParser(HTMLParser):
    def __init__(self, lines: list[str]):
        super().__init__(convert_charrefs=True)
        self.lines = lines
        self.template_depth = 0
        self.checked: list[dict] = []
        self.findings: list[dict] = []

    @staticmethod
    def _attrs_dict(attrs) -> dict[str, str]:
        result: dict[str, str] = {}
        for name, value in attrs:
            result.setdefault(name.lower(), "" if value is None else value)
        return result

    def _is_candidate(self, tag: str, attrs: dict[str, str]) -> bool:
        if tag == "dialog":
            return True
        if attrs.get("aria-hidden", "").strip().lower() == "true":
            return False
        if attrs.get("role", "").strip().lower() == "dialog":
            return True
        if attrs.get("aria-modal", "").strip().lower() == "true":
            return True
        ident = attrs.get("id", "").strip()
        classes = attrs.get("class", "").split()
        if ident and DECORATIVE_NAME_RE.search(ident):
            return False
        if any(DECORATIVE_NAME_RE.search(token) for token in classes):
            return False
        if ident and _has_modal_feature(ident):
            return True
        return any(_has_modal_feature(token) for token in classes)

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag == "template":
            self.template_depth += 1
            return
        if self.template_depth:
            return
        if tag not in CONTAINER_TAGS:
            return
        attrs_d = self._attrs_dict(attrs)
        if not self._is_candidate(tag, attrs_d):
            return
        line, _ = self.getpos()
        ident = attrs_d.get("id", "").strip()
        if tag == "dialog":
            # Native <dialog>: implicit role="dialog"; showModal() supplies modal
            # semantics, so a static aria-modal requirement would be a false positive.
            self.checked.append({"tag": tag, "id": ident or None, "line": line, "native_dialog": True})
            return
        missing: list[str] = []
        if attrs_d.get("role", "").strip().lower() != "dialog":
            missing.append("role")
        if attrs_d.get("aria-modal", "").strip().lower() != "true":
            missing.append("aria-modal")
        self.checked.append(
            {"tag": tag, "id": ident or None, "line": line, "missing_attrs": missing}
        )
        if missing:
            snippet = ""
            if 1 <= line <= len(self.lines):
                snippet = _clip(self.lines[line - 1].strip(), 180)
            self.findings.append(
                {
                    "file": "index.html",
                    "line": line,
                    "tag": tag,
                    "id": ident or None,
                    "classes": attrs_d.get("class", "").split(),
                    "missing_attrs": missing,
                    "snippet": snippet,
                }
            )

    def handle_startendtag(self, tag, attrs):
        if tag.lower() == "template":
            return
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if tag.lower() == "template" and self.template_depth > 0:
            self.template_depth -= 1


def check_modal_a11y_gaps(project_root: Path) -> dict:
    rel = "index.html"
    path = project_root / rel
    result = {
        "title": "静态弹窗缺少 role=\"dialog\" / aria-modal=\"true\"",
        "files_scanned": [],
        "skipped_files": [],
        "findings": [],
        "notes": [
            "原生 <dialog> 视为隐式 role=\"dialog\"，不强制静态 aria-modal；"
            "aria-hidden=\"true\" 或 backdrop/scrim/mask 遮罩层不计入弹窗容器。"
        ],
    }
    if not path.is_file():
        result["skipped_files"].append(rel)
        result["notes"].append("未找到 index.html，跳过该检查。")
        return result
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        result["skipped_files"].append(rel)
        result["notes"].append(f"无法读取 index.html：{exc}")
        return result
    parser = _ModalAuditParser(text.splitlines())
    parser.feed(text)
    parser.close()
    result["files_scanned"].append(rel)
    result["findings"] = parser.findings
    result["eligible_containers_checked"] = len(parser.checked)
    return result


# ---------------------------------------------------------------------------
# Check 3: descriptive title="..." tooltips without aria-label / visible text
# ---------------------------------------------------------------------------

_TITLE_KEYWORD_RE = re.compile(
    r"(?:价格|售价|费用|押金|车费|车资|元|¥|￥|快捷|按键|按\s*[A-Za-z0-9]|"
    r"点击|双击|长按|按住|松开|拖动|拖拽|滑动|滚轮|操作|说明|提示|键盘|鼠标|"
    r"触屏|悬停|Ctrl|Shift|Alt|Esc|Enter|Tab|F\d+)",
    re.I,
)
_DYNAMIC_TITLE_RE = re.compile(r"\$\{|<%|\{\{")
_TEMPLATE_EXPR_CAPTURE_RE = re.compile(r"\$\{([^{}]*)\}")
_VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
_TAG_OPEN_RE = re.compile(r"<([A-Za-z][A-Za-z0-9:-]*)((?:[^<>\"']|\"[^\"]*\"|'[^']*')*)>")
_ATTR_RE = re.compile(
    r"""([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?"""
)
_TAG_STRIP_RE = re.compile(r"<[^>]*>")
_DYNAMIC_DESCRIPTIVE_WORDS = {
    "detail",
    "details",
    "desc",
    "description",
    "note",
    "notes",
    "hint",
    "hints",
    "tip",
    "tips",
    "help",
    "info",
    "title",
    "tariff",
    "pricing",
    "explanation",
    "summary",
    "tooltip",
}
_CAMEL_SPLIT_RE = re.compile(r"([a-z0-9])([A-Z])")
_IDENT_SPLIT_RE = re.compile(r"[^A-Za-z0-9]+")


def _is_descriptive_title(title: str) -> bool:
    if len(title) >= 12:
        return True
    return len(title) >= 6 and bool(_TITLE_KEYWORD_RE.search(title))


def _norm_text(text: str) -> str:
    return re.sub(r"\s+", "", text).casefold()


def _extract_exprs(text: str) -> list[str]:
    return [m.group(1).strip() for m in _TEMPLATE_EXPR_CAPTURE_RE.finditer(text or "")]


def _expr_norm(expr: str) -> str:
    return re.sub(r"\s+", "", expr)


def _expr_identifiers(expr: str) -> set[str]:
    spaced = _CAMEL_SPLIT_RE.sub(r"\1 \2", expr)
    return {token.lower() for token in _IDENT_SPLIT_RE.split(spaced) if len(token) >= 3}


def _evaluate_title_finding(
    tag: str,
    attrs: dict[str, str],
    title: str,
    visible_text: str,
    line: int,
    rel_path: str,
    snippet: str,
) -> dict | None:
    title = unescape(title or "").strip()
    if not title:
        return None
    if (attrs.get("aria-label") or "").strip() or (attrs.get("aria-labelledby") or "").strip():
        return None

    visible_raw = unescape(visible_text or "")
    dynamic = bool(_DYNAMIC_TITLE_RE.search(title))

    if dynamic:
        title_exprs = _extract_exprs(title)
        if not title_exprs:
            return None
        title_expr_norms = [_expr_norm(expr) for expr in title_exprs]
        visible_expr_norms = {_expr_norm(expr) for expr in _extract_exprs(visible_raw)}
        visible_norm_all = _norm_text(visible_raw)
        # A title expression repeated verbatim in visible text is not hover-only.
        if all(
            (norm in visible_expr_norms) or (bool(norm) and norm in visible_norm_all)
            for norm in title_expr_norms
        ):
            return None
        identifiers: set[str] = set()
        for expr in title_exprs:
            identifiers.update(_expr_identifiers(expr))
        literal_part = _TEMPLATE_EXPR_CAPTURE_RE.sub("", title).strip()
        descriptive = bool(identifiers & _DYNAMIC_DESCRIPTIVE_WORDS) or (
            bool(literal_part) and _is_descriptive_title(literal_part)
        ) or _is_descriptive_title(title)
        if not descriptive:
            return None
        return {
            "file": rel_path,
            "line": line,
            "tag": tag,
            "id": attrs.get("id") or None,
            "title": title,
            "dynamic": True,
            "title_expressions": title_exprs,
            "aria_label": None,
            "visible_text": _clip(visible_raw.strip(), 120),
            "reason": (
                "动态 title 模板含说明性字段，既无 aria-label/aria-labelledby，"
                "也未在可见文本中重复，可能是仅悬停可见的长提示（触屏不可见，需人工复核）"
            ),
            "snippet": snippet,
        }

    if not _is_descriptive_title(title):
        return None
    visible_plain = _TEMPLATE_EXPR_CAPTURE_RE.sub("", visible_raw)
    visible_norm = _norm_text(visible_plain)
    title_norm = _norm_text(title)
    explained = False
    if visible_norm:
        if title_norm in visible_norm:
            explained = True
        elif visible_norm in title_norm and len(visible_norm) >= max(4, int(len(title_norm) * 0.8)):
            explained = True
    if explained:
        return None
    return {
        "file": rel_path,
        "line": line,
        "tag": tag,
        "id": attrs.get("id") or None,
        "title": title,
        "dynamic": False,
        "aria_label": None,
        "visible_text": _clip(visible_raw.strip(), 120),
        "reason": (
            "长说明性 title 既无 aria-label/aria-labelledby 也无等价可见文本，"
            "悬停提示在触屏上不可见"
        ),
        "snippet": snippet,
    }


class _TitleAuditParser(HTMLParser):
    def __init__(self, lines: list[str]):
        super().__init__(convert_charrefs=True)
        self.lines = lines
        self.stack: list[dict] = []
        self.findings: list[dict] = []

    @staticmethod
    def _attrs_dict(attrs) -> dict[str, str]:
        result: dict[str, str] = {}
        for name, value in attrs:
            result.setdefault(name.lower(), unescape("" if value is None else value))
        return result

    def _snippet(self, line: int) -> str:
        if 1 <= line <= len(self.lines):
            return _clip(self.lines[line - 1].strip(), 180)
        return ""

    def _finalize(self, entry: dict, visible_text: str):
        attrs = entry["attrs"]
        if "title" not in attrs:
            return
        finding = _evaluate_title_finding(
            entry["tag"],
            attrs,
            attrs["title"],
            visible_text,
            entry["line"],
            "index.html",
            self._snippet(entry["line"]),
        )
        if finding:
            self.findings.append(finding)

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        attrs_d = self._attrs_dict(attrs)
        line, _ = self.getpos()
        entry = {"tag": tag, "attrs": attrs_d, "line": line, "text": []}
        if tag in _VOID_TAGS:
            self._finalize(entry, "")
        else:
            self.stack.append(entry)

    def handle_startendtag(self, tag, attrs):
        tag = tag.lower()
        attrs_d = self._attrs_dict(attrs)
        line, _ = self.getpos()
        self._finalize({"tag": tag, "attrs": attrs_d, "line": line, "text": []}, "")

    def handle_data(self, data):
        for entry in self.stack:
            if "title" in entry["attrs"]:
                entry["text"].append(data)

    def handle_endtag(self, tag):
        tag = tag.lower()
        idx = None
        for k in range(len(self.stack) - 1, -1, -1):
            if self.stack[k]["tag"] == tag:
                idx = k
                break
        if idx is None:
            return
        while len(self.stack) > idx:
            entry = self.stack.pop()
            self._finalize(entry, "".join(entry["text"]))


def _parse_js_html_attrs(raw: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for m in _ATTR_RE.finditer(raw):
        name = m.group(1).lower()
        value = m.group(2)
        if value is None:
            value = m.group(3)
        if value is None:
            value = m.group(4) or ""
        attrs.setdefault(name, unescape(value))
    return attrs


def scan_js_title_attrs(rel_path: str, source: str, findings: list[dict]):
    for tok in iter_js_tokens(source):
        if tok["type"] not in ("string", "template"):
            continue
        content = tok["value"]
        if "<" not in content or "title" not in content.lower():
            continue
        for m in _TAG_OPEN_RE.finditer(content):
            tag = m.group(1).lower()
            attrs = _parse_js_html_attrs(m.group(2))
            if "title" not in attrs:
                continue
            closing = re.search(r"</" + re.escape(tag) + r"\s*>", content[m.end() :], re.I)
            inner = content[m.end() : m.end() + closing.start()] if closing else ""
            inner = _TAG_STRIP_RE.sub("", inner)
            line = tok["line"] + content[: m.start()].count("\n")
            finding = _evaluate_title_finding(
                tag,
                attrs,
                attrs["title"],
                inner,
                line,
                rel_path,
                _clip(m.group(0), 180),
            )
            if finding:
                findings.append(finding)


def check_hover_only_title_info(project_root: Path) -> dict:
    result = {
        "title": "仅悬停 title 可见的说明在触屏不可见",
        "files_scanned": [],
        "skipped_files": [],
        "findings": [],
        "notes": [
            "静态 title 直接判定；含 ${...} 的动态模板 title 仅在字段名/字面量呈说明性、"
            "无 aria-label 且未在可见文本中重复时作为风险提示报告；JS 属性赋值设置的 title 不在静态判定范围。",
            "已含 aria-label 或 aria-labelledby，或可见文本已等价说明 title 内容的元素不报告。",
        ],
    }
    html_rel = "index.html"
    html_path = project_root / html_rel
    if html_path.is_file():
        try:
            text = html_path.read_text(encoding="utf-8")
            parser = _TitleAuditParser(text.splitlines())
            parser.feed(text)
            parser.close()
            result["files_scanned"].append(html_rel)
            result["findings"].extend(parser.findings)
        except (OSError, UnicodeDecodeError) as exc:
            result["skipped_files"].append(html_rel)
            result["notes"].append(f"无法读取 index.html：{exc}")
    else:
        result["skipped_files"].append(html_rel)
        result["notes"].append("未找到 index.html，跳过静态 HTML title 检查。")

    src_dir = project_root / "src"
    candidates: set[Path] = set()
    if src_dir.is_dir():
        candidates.update(src_dir.glob("*hud*.mjs"))
        candidates.update(src_dir.glob("*ui*.mjs"))
    for path in sorted(candidates):
        rel = path.relative_to(project_root).as_posix()
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            result["skipped_files"].append(rel)
            result["notes"].append(f"无法读取 {rel}：{exc}")
            continue
        result["files_scanned"].append(rel)
        scan_js_title_attrs(rel, text, result["findings"])
    return result


# ---------------------------------------------------------------------------
# Check 4: internal jargon / operations hints exposed in player-visible copy
# ---------------------------------------------------------------------------

JARGON_PATTERNS: list[tuple[str, re.Pattern]] = [
    ("wss", re.compile(r"(?i)(?<![A-Za-z0-9])wss?://")),
    ("chunk", re.compile(r"(?i)(?<![A-Za-z0-9_])chunk[A-Za-z0-9_-]*")),
    ("fenkuai", re.compile(r"分块")),
    ("manifest", re.compile(r"(?i)(?<![A-Za-z0-9_])manifest(?![A-Za-z0-9_])")),
    (
        "chunk_key_var",
        re.compile(r"\$\{\s*(?:key|chunkKey|startKey|chunk|tileKey|cellKey|chunk_key)\s*\}"),
    ),
    (
        "chunk_key_literal",
        re.compile(r"(?<![A-Za-z0-9_])(?:[a-z]x_[a-z]z|-?\d+_-?\d+)(?![A-Za-z0-9_])"),
    ),
]
PLAYER_VISIBLE_ATTRS = ("placeholder", "aria-label", "title", "alt")
JARGON_JS_FILES = ("src/world.mjs", "src/app.mjs", "src/game-hud.mjs")


def _jargon_hits(text: str) -> tuple[list[str], int] | None:
    if not HAN_RE.search(text):
        return None
    terms: list[str] = []
    first_pos: int | None = None
    for _label, pattern in JARGON_PATTERNS:
        for m in pattern.finditer(text):
            term = m.group(0)
            if term not in terms:
                terms.append(term)
            if first_pos is None or m.start() < first_pos:
                first_pos = m.start()
    if not terms:
        return None
    return terms, first_pos if first_pos is not None else 0


def _mask_html_regions(text: str) -> str:
    def blank(match: re.Match) -> str:
        return re.sub(r"[^\n]", " ", match.group(0))

    text = re.sub(r"<!--.*?-->", blank, text, flags=re.S)
    text = re.sub(r"<(script|style)\b[^>]*>.*?</\1\s*>", blank, text, flags=re.S | re.I)
    return text


def _strip_tags_keep_lines(text: str) -> str:
    def repl(match: re.Match) -> str:
        return " " + "\n" * match.group(0).count("\n")

    return re.sub(r"<[^>]*>", repl, text, flags=re.S)


class _AttrJargonParser(HTMLParser):
    def __init__(self, rel_path: str):
        super().__init__(convert_charrefs=True)
        self.rel_path = rel_path
        self.skip_depth = 0
        self.findings: list[dict] = []

    def _check(self, tag: str, attrs):
        line, _ = self.getpos()
        for name, value in attrs:
            attr = name.lower()
            if attr not in PLAYER_VISIBLE_ATTRS or not value:
                continue
            hit = _jargon_hits(unescape(value))
            if not hit:
                continue
            terms, _ = hit
            self.findings.append(
                {
                    "file": self.rel_path,
                    "line": line,
                    "source": f"html-attr:{attr}",
                    "tag": tag,
                    "attr": attr,
                    "terms": terms,
                    "snippet": _clip(f'{attr}="{value}"', 180),
                }
            )

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in ("script", "style"):
            self.skip_depth += 1
            return
        if self.skip_depth:
            return
        self._check(tag, attrs)

    def handle_startendtag(self, tag, attrs):
        if self.skip_depth:
            return
        self._check(tag.lower(), attrs)

    def handle_endtag(self, tag):
        if tag.lower() in ("script", "style") and self.skip_depth > 0:
            self.skip_depth -= 1


def scan_html_jargon(rel_path: str, text: str, findings: list[dict]):
    masked = _mask_html_regions(text)
    stripped = _strip_tags_keep_lines(masked)
    for lineno, line in enumerate(stripped.splitlines(), 1):
        visible = unescape(line).strip()
        if not visible:
            continue
        hit = _jargon_hits(visible)
        if not hit:
            continue
        terms, _ = hit
        findings.append(
            {
                "file": rel_path,
                "line": lineno,
                "source": "html-text",
                "terms": terms,
                "snippet": _clip(visible, 180),
            }
        )

    parser = _AttrJargonParser(rel_path)
    parser.feed(text)
    parser.close()
    findings.extend(parser.findings)


def scan_js_jargon(rel_path: str, source: str, findings: list[dict]):
    for tok in iter_js_tokens(source):
        if tok["type"] not in ("string", "template"):
            continue
        value = tok["value"]
        hit = _jargon_hits(value)
        if not hit:
            continue
        terms, pos = hit
        line = tok["line"] + value[:pos].count("\n")
        start = max(0, pos - 40)
        end = min(len(value), pos + len(terms[0]) + 80)
        snippet = _clip(value[start:end].replace("\n", " "), 180)
        findings.append(
            {
                "file": rel_path,
                "line": line,
                "source": "js-string",
                "terms": terms,
                "snippet": snippet,
            }
        )


def check_internal_jargon_in_ui(project_root: Path) -> dict:
    result = {
        "title": "玩家可见文案暴露内部技术术语 / 运维提示",
        "files_scanned": [],
        "skipped_files": [],
        "findings": [],
        "notes": [
            "仅当玩家可见字符片段同时包含中文汉字与内部术语（wss://、chunk、分块、manifest、"
            "${key} 类分块键插值或 ix_iz / -4_1 类分块键字面量）时报告。",
            "JS 注释、正则字面量与 <script>/<style>/HTML 注释内容不参与判定。",
        ],
    }
    html_rel = "index.html"
    html_path = project_root / html_rel
    if html_path.is_file():
        try:
            text = html_path.read_text(encoding="utf-8")
            result["files_scanned"].append(html_rel)
            scan_html_jargon(html_rel, text, result["findings"])
        except (OSError, UnicodeDecodeError) as exc:
            result["skipped_files"].append(html_rel)
            result["notes"].append(f"无法读取 index.html：{exc}")
    else:
        result["skipped_files"].append(html_rel)
        result["notes"].append("未找到 index.html，跳过玩家可见 HTML 文案检查。")

    for rel in JARGON_JS_FILES:
        path = project_root / rel
        if not path.is_file():
            result["skipped_files"].append(rel)
            result["notes"].append(f"未找到 {rel}，跳过该文件。")
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            result["skipped_files"].append(rel)
            result["notes"].append(f"无法读取 {rel}：{exc}")
            continue
        result["files_scanned"].append(rel)
        scan_js_jargon(rel, text, result["findings"])

    # Drop exact duplicates (e.g. repeated identical attribute fragments on a line).
    deduped: list[dict] = []
    seen: set[tuple] = set()
    for finding in result["findings"]:
        fingerprint = (
            finding["file"],
            finding["line"],
            finding["source"],
            tuple(finding["terms"]),
            finding["snippet"],
        )
        if fingerprint in seen:
            continue
        seen.add(fingerprint)
        deduped.append(finding)
    result["findings"] = deduped
    return result


# ---------------------------------------------------------------------------
# CLI / report
# ---------------------------------------------------------------------------


def resolve_project_root(raw: str) -> tuple[Path | None, str | None]:
    root = Path(raw)
    if not root.exists():
        return None, f"仓库路径不存在：{raw}"
    if not root.is_dir():
        return None, f"仓库路径不是目录：{raw}"
    try:
        root = root.resolve()
    except OSError as exc:
        return None, f"无法解析仓库路径 {raw}：{exc}"
    outer = root / "方块长沙"
    if outer.is_dir():
        if (outer / "index.html").is_file() or (outer / "src").is_dir():
            return outer, None
    if (root / "index.html").is_file() or (root / "src").is_dir():
        return root, None
    return None, (
        "无法定位方块长沙工程目录：请传入包含 方块长沙/index.html 的外层仓库根，"
        "或直接传入 方块长沙/ 目录。"
    )


_INVALIDATION_CONDITIONS = [
    "i18n_en_cjk_leaks: src/i18n-en.mjs 更名/移动，或英文翻译改为动态生成、非 EN 对象字面量。",
    "modal_a11y_gaps: 弹窗改为运行时由 JS 注入，或静态容器 id/class 不再含 panel/dialog/modal/overlay 特征。",
    "hover_only_title_info: title 提示改由 DOM API（setAttribute/title 赋值）或动态模板拼接，而非静态 title=\"...\" 字面量。",
    "internal_jargon_in_ui: 玩家可见文案迁移到其他文件/服务端下发，或扫描文件清单与术语规则变更。",
    "规则阈值、关键字或术语正则更新后，应以更新后的工具版本重新扫描并刷新基线。",
]


def run_audit(project_root: Path, repo_input: str, strict: bool) -> dict:
    started = time.perf_counter()
    checks = {
        "i18n_en_cjk_leaks": check_i18n_en_cjk_leaks(project_root),
        "modal_a11y_gaps": check_modal_a11y_gaps(project_root),
        "hover_only_title_info": check_hover_only_title_info(project_root),
        "internal_jargon_in_ui": check_internal_jargon_in_ui(project_root),
    }
    for cid in CHECK_IDS:
        check = checks[cid]
        count = len(check["findings"])
        check["id"] = cid
        check["finding_count"] = count
        check["status"] = "pass" if count == 0 else ("fail" if strict else "warn")
        check["ok"] = count == 0

    findings_total = sum(checks[cid]["finding_count"] for cid in CHECK_IDS)
    status = "pass" if findings_total == 0 else ("fail" if strict else "warn")
    exit_code = 0 if status in ("pass", "warn") else 1
    duration_ms = round((time.perf_counter() - started) * 1000, 3)

    ordered_checks = {}
    for cid in CHECK_IDS:
        c = checks[cid]
        ordered_checks[cid] = {
            "id": cid,
            "title": c["title"],
            "status": c["status"],
            "ok": c["ok"],
            "finding_count": c["finding_count"],
            "files_scanned": c["files_scanned"],
            "skipped_files": c["skipped_files"],
            "findings": c["findings"],
            "notes": c["notes"],
            **(
                {"eligible_containers_checked": c["eligible_containers_checked"]}
                if "eligible_containers_checked" in c
                else {}
            ),
        }

    applicability = {
        "repository_layouts": ["方块世界/ (outer project root)", "方块长沙/ (inner project root)"],
        "project_root": project_root.as_posix(),
        "scope": {
            cid: {
                "files_scanned": ordered_checks[cid]["files_scanned"],
                "skipped_files": ordered_checks[cid]["skipped_files"],
            }
            for cid in CHECK_IDS
        },
        "notes": [
            "只读静态扫描：不执行被审仓库的 JS/HTML，不写入被审仓库；唯一可选写入是 --json-out 指定的路径。",
            "检查 1 仅解析 src/i18n-en.mjs 中 EN 对象的值侧字符串字面量（含转义解码），跳过键侧与注释。",
            "检查 2 仅检查 index.html 中带 panel/dialog/modal/overlay 特征或显式 role=\"dialog\"/aria-modal 的静态容器；原生 <dialog> 视为隐式对话框，aria-hidden=\"true\" 遮罩不计入。",
            "检查 3 覆盖静态 title=\"...\" 与说明性动态模板 title；动态模板 title 若在可见文本中重复（如 stampNote）或含 aria-label 则不报告，通过 JS 属性赋值设置的 title 不在静态判定范围。",
            "检查 4 覆盖 index.html 玩家可见文本/placeholder/aria-label/title/alt 与 src/world.mjs、src/app.mjs、src/game-hud.mjs 的字符串与模板字面量；仅当文案同时含中文字符与内部术语时报告。",
        ],
    }

    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL_NAME,
        "duration_ms": duration_ms,
        "summary": {
            "status": status,
            "mode": "strict" if strict else "advisory",
            "strict": bool(strict),
            "exit_code": exit_code,
            "checks_total": len(CHECK_IDS),
            "checks_passed": sum(1 for cid in CHECK_IDS if ordered_checks[cid]["status"] == "pass"),
            "checks_with_findings": sum(1 for cid in CHECK_IDS if ordered_checks[cid]["finding_count"] > 0),
            "findings_total": findings_total,
            "findings_by_check": {cid: ordered_checks[cid]["finding_count"] for cid in CHECK_IDS},
            "repository_input": repo_input,
        },
        "status": status,
        "checks": ordered_checks,
        "applicability": applicability,
        "invalidation_conditions": list(_INVALIDATION_CONDITIONS),
    }


def _configure_stdio():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="r20-audit-i18n-a11y.py",
        description=(
            "只读巡检：英文包中文泄漏、弹窗 role/aria-modal 缺失、"
            "仅悬停 title 的说明、玩家可见文案中的内部技术术语。"
        ),
    )
    parser.add_argument(
        "--repo",
        required=True,
        help="仓库根目录：兼容外层 方块世界/ 或内层 方块长沙/。",
    )
    parser.add_argument(
        "--json-out",
        dest="json_out",
        default=None,
        help="可选：把 UTF-8 无 BOM 的结构化 JSON 报告写入该路径。",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="严格模式：发现问题时 status=fail 且退出码为 1（默认咨询模式 warn/0）。",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    _configure_stdio()
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    project_root, error = resolve_project_root(args.repo)
    if error or project_root is None:
        sys.stderr.write(f"r20-audit-i18n-a11y: {error}\n")
        return 2

    out_path: Path | None = None
    if args.json_out is not None:
        out_path = Path(args.json_out)
        if out_path.exists() and out_path.is_dir():
            sys.stderr.write(f"r20-audit-i18n-a11y: --json-out 指向目录而非文件：{args.json_out}\n")
            return 2
        parent = out_path.parent if str(out_path.parent) else Path(".")
        if not parent.exists() or not parent.is_dir():
            sys.stderr.write(f"r20-audit-i18n-a11y: --json-out 父目录不存在：{args.json_out}\n")
            return 2

    report = run_audit(project_root, args.repo, args.strict)
    json_text = json.dumps(report, ensure_ascii=False, indent=2)

    if out_path is not None:
        try:
            out_path.write_bytes((json_text + "\n").encode("utf-8"))
        except OSError as exc:
            sys.stderr.write(f"r20-audit-i18n-a11y: 无法写入 --json-out：{exc}\n")
            return 2

    sys.stdout.write(json_text + "\n")
    sys.stdout.flush()
    return int(report["summary"]["exit_code"])


if __name__ == "__main__":
    raise SystemExit(main())
