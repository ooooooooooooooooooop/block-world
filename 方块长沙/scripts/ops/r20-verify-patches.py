#!/usr/bin/env python3
"""只读补丁波次预检工具（r20-verify-patches）。

面向 方块长沙 v0.7.0 26+ 补丁安全合入与后续版本复用：
在 tempfile.TemporaryDirectory 隔离目录中，用 `git archive HEAD` 仅导出补丁触及的
已跟踪路径，按指定波次顺序模拟 `git apply --check` / `git apply`，并完成：

  1. 逐补丁元数据：字节数、SHA-256、触及文件、hunk 行范围、`git diff --check` 空白问题；
  2. 跨补丁文件重叠矩阵、精确行级重叠与应用顺序（正/逆序）检查；
  3. 红线扫描：新增 PointLight 必须为 0；严禁触碰冻结文件（原探图与改进台账、
     fast-gate-core.py、probe-policy.py、r11–r15 冻结探针）；严禁新增 .env；
     严禁 >50 MiB 大文件；JSON/MD 不得含 UTF-8 BOM；
  4. 输出 UTF-8 无 BOM 结构化 JSON 报告（含适用边界、失效条件与逐补丁结论）。

严格只读：不修改真实工作树，不写入真实仓库 .git，不执行补丁内测试/构建/部署。

CLI 示例：
  python -B scripts/ops/r20-verify-patches.py \
      --patch-dir "C:/Users/yexue/AppData/Local/Temp" \
      --pattern "r20-*.patch" \
      --repo "C:/path/to/worktree" \
      --wave-order "r20-visual-v1.patch,r20-visual-v2.patch" \
      --json-out "C:/Users/yexue/AppData/Local/Temp/r20-verify-report.json"

退出码：
  0 全部补丁通过（无冲突、无红线违例、无空白问题）
  1 存在冲突、红线违例、空白问题或补丁解析/应用失败
  2 输入/环境错误（路径不存在、非 Git 仓库、wave-order 无效、找不到补丁等）
"""

from __future__ import annotations

import argparse
import ast
from contextlib import contextmanager
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterator

TOOL_NAME = "r20-verify-patches"
TOOL_VERSION = "1.0.0"

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_INPUT = 2

MAX_FILE_BYTES = 50 * 1024 * 1024  # 50 MiB，与 repo-guard / AGENTS.md 红线一致
DEFAULT_PATTERN = "*.patch"

RETRYABLE_WINERRORS: tuple[int, ...] = (32, 33)
DEFAULT_CLEANUP_MAX_RETRIES = 4
DEFAULT_CLEANUP_BASE_DELAY_S = 0.05
DEFAULT_CLEANUP_MAX_DELAY_S = 0.5

FROZEN_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "研究资料/docs/探图与改进台账.md",
        re.compile(r"(?:^|/)研究资料/docs/探图与改进台账\.md$", re.IGNORECASE),
    ),
    (
        "scripts/lib/fast-gate-core.py",
        re.compile(r"(?:^|/)scripts/lib/fast-gate-core\.py$", re.IGNORECASE),
    ),
    (
        "scripts/guard/probe-policy.py",
        re.compile(r"(?:^|/)scripts/guard/probe-policy\.py$", re.IGNORECASE),
    ),
    (
        "scripts/r11..r15 冻结探针",
        re.compile(r"(?:^|/)scripts/r1[1-5][^/]*\.py$", re.IGNORECASE),
    ),
    (
        "scripts/gates/r11..r15 冻结探针",
        re.compile(r"(?:^|/)scripts/gates/r1[1-5]\.py$", re.IGNORECASE),
    ),
)

DOTENV_ALLOW = re.compile(r"(?:^|/)\.env\.example$", re.IGNORECASE)
DOTENV_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    (".env", re.compile(r"(?:^|/)\.env$", re.IGNORECASE)),
    (".env.*", re.compile(r"(?:^|/)\.env\.[^/]+$", re.IGNORECASE)),
    ("*.env.local", re.compile(r"(?:^|/)[^/]*\.env\.local$", re.IGNORECASE)),
)

POINT_LIGHT_SCOPE_RE = re.compile(r"^(?:方块长沙/)?(?:src|server)/")
POINT_LIGHT_TEST_FILE_RE = re.compile(
    r"(?:^|/)(?:tests|__tests__)/|\.(?:test|spec)\.[cm]?[jt]sx?$",
    re.IGNORECASE,
)
POINT_LIGHT_CODE_EXTS = (".mjs", ".js", ".cjs", ".ts", ".jsx", ".tsx")

POINT_LIGHT_REGEXES: tuple[re.Pattern[str], ...] = (
    re.compile(r"\bnew\s+(?:[A-Za-z_$][A-Za-z0-9_$]*\s*\.\s*)*PointLight\b"),
    re.compile(
        r"\bReflect\s*\.\s*construct\s*\(\s*(?:[A-Za-z_$][A-Za-z0-9_$]*\s*\.\s*)*PointLight\b"
    ),
)


def is_point_light_scan_target(rel_path: str) -> bool:
    """与 architecture-guard.mjs 对齐：仅扫描运行时生产代码路径 src/ 与 server/。"""
    normalized = normalize_rel_path(rel_path)
    if not POINT_LIGHT_SCOPE_RE.match(normalized):
        return False
    if POINT_LIGHT_TEST_FILE_RE.search(normalized):
        return False
    return normalized.lower().endswith(POINT_LIGHT_CODE_EXTS)

BOM_EXTS = (".json", ".md")

GIT_BASE_CONFIG = [
    "-c",
    "core.quotepath=false",
    "-c",
    "core.autocrlf=false",
    "-c",
    "core.safecrlf=false",
    "-c",
    "core.eol=lf",
]

HUNK_RE = re.compile(
    r"^@@ -(?P<old_start>\d+)(?:,(?P<old_count>\d+))? \+(?P<new_start>\d+)(?:,(?P<new_count>\d+))? @@"
)

WHITESPACE_MESSAGES = {
    "trailing whitespace.",
    "space before tab in indent.",
    "new blank line at EOF.",
}


class InputError(Exception):
    """输入或环境错误，映射为退出码 2。"""


@dataclass
class PatchInfo:
    name: str
    path: Path
    bytes: int = 0
    sha256: str = ""
    files: list[dict[str, Any]] = field(default_factory=list)
    added_lines: list[dict[str, Any]] = field(default_factory=list)
    touched_paths: list[str] = field(default_factory=list)
    parse_error: str | None = None
    listed: bool = False
    wave: str | None = None
    index: int = 0
    apply_ok: bool = False
    applied: bool = False
    apply_error: str = ""
    apply_error_lines: list[str] = field(default_factory=list)
    whitespace_check: str = "skipped"
    whitespace_errors: list[dict[str, Any]] = field(default_factory=list)
    redline_hits: list[dict[str, Any]] = field(default_factory=list)
    conclusion: str = "FAIL"
    conclusion_reasons: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------


def decode_bytes(data: bytes) -> str:
    return data.decode("utf-8", errors="replace")


def git_run(
    cwd: Path | str,
    args: list[str],
    *,
    input_bytes: bytes | None = None,
    timeout: float = 180.0,
) -> subprocess.CompletedProcess[bytes]:
    cmd = ["git", *GIT_BASE_CONFIG, *args]
    try:
        return subprocess.run(
            cmd,
            cwd=str(cwd),
            input=input_bytes,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
        )
    except FileNotFoundError as exc:  # pragma: no cover - 环境缺 git 时
        raise InputError("找不到 git 可执行文件，请先安装 Git 并加入 PATH") from exc
    except subprocess.TimeoutExpired as exc:
        raise InputError(f"git 命令超时: {' '.join(args)}") from exc


def unquote_git_path(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == '"' and value[-1] == '"':
        try:
            raw = ast.literal_eval(value)
            return raw.encode("latin-1", "backslashreplace").decode("utf-8", "replace")
        except Exception:
            return value.strip('"')
    return value


def normalize_rel_path(path: str) -> str:
    value = path.replace("\\", "/")
    while value.startswith("./"):
        value = value[2:]
    return value


def strip_diff_prefix(raw: str, prefix: str) -> str | None:
    value = raw.rstrip("\r\n")
    if value == "/dev/null":
        return None
    value = unquote_git_path(value)
    if value.startswith(prefix):
        value = value[len(prefix) :]
    return normalize_rel_path(value)


def parse_diff_git_header(rest: str) -> tuple[str | None, str | None]:
    rest = rest.strip()
    if rest.startswith('"'):
        quoted = re.findall(r'"(?:[^"\\]|\\.)*"', rest)
        if len(quoted) >= 2:
            old = unquote_git_path(quoted[0])
            new = unquote_git_path(quoted[1])
            if old.startswith("a/"):
                old = old[2:]
            if new.startswith("b/"):
                new = new[2:]
            return normalize_rel_path(old), normalize_rel_path(new)
    if " b/" in rest:
        old_part, new_part = rest.rsplit(" b/", 1)
        if old_part.startswith("a/"):
            old_part = old_part[2:]
        return normalize_rel_path(old_part), normalize_rel_path(new_part)
    parts = rest.split(" ")
    if len(parts) == 2:
        old_part, new_part = parts
        if old_part.startswith("a/"):
            old_part = old_part[2:]
        if new_part.startswith("b/"):
            new_part = new_part[2:]
        return normalize_rel_path(old_part), normalize_rel_path(new_part)
    return None, None


def parse_binary_line(line: str) -> tuple[str | None, str | None]:
    match = re.match(r"^Binary files (.+) and (.+) differ$", line)
    if not match:
        return None, None
    return strip_diff_prefix(match.group(1), "a/"), strip_diff_prefix(match.group(2), "b/")


# ---------------------------------------------------------------------------
# 补丁解析
# ---------------------------------------------------------------------------


def parse_patch(info: PatchInfo) -> None:
    data = info.path.read_bytes()
    info.bytes = len(data)
    info.sha256 = hashlib.sha256(data).hexdigest()
    raw_lines = data.split(b"\n")

    files: list[dict[str, Any]] = []
    added_lines: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None
    header_old: str | None = None
    header_new: str | None = None
    in_binary = False

    def finalize_current() -> None:
        nonlocal current, header_old, header_new
        if current is None:
            return
        if current["old_path"] is None and current["new_path"] is None:
            if header_old is not None or header_new is not None:
                current["old_path"] = header_old
                current["new_path"] = header_new
        if current["status"] == "modified":
            if current["old_path"] is None and current["new_path"] is not None:
                current["status"] = "added"
            elif current["new_path"] is None and current["old_path"] is not None:
                current["status"] = "deleted"
        current["path"] = current["new_path"] or current["old_path"] or ""
        files.append(current)
        current = None
        header_old = None
        header_new = None

    i = 0
    total = len(raw_lines)
    while i < total:
        line = decode_bytes(raw_lines[i])
        if line.endswith("\r"):
            line = line[:-1]
        i += 1

        if line.startswith("diff --git "):
            finalize_current()
            rest = line[len("diff --git ") :]
            h_old, h_new = parse_diff_git_header(rest)
            header_old, header_new = h_old, h_new
            in_binary = False
            current = {
                "old_path": h_old,
                "new_path": h_new,
                "path": "",
                "status": "modified",
                "binary": False,
                "additions": 0,
                "deletions": 0,
                "hunks": [],
                "_explicit_old": False,
                "_explicit_new": False,
            }
            continue

        if current is None:
            continue

        if in_binary:
            if line.startswith("GIT binary patch"):
                current["binary"] = True
            continue

        if line.startswith("new file mode "):
            current["status"] = "added"
            continue
        if line.startswith("deleted file mode "):
            current["status"] = "deleted"
            continue
        if line.startswith("rename from "):
            current["old_path"] = normalize_rel_path(unquote_git_path(line[len("rename from ") :]))
            current["_explicit_old"] = True
            current["status"] = "renamed"
            continue
        if line.startswith("rename to "):
            current["new_path"] = normalize_rel_path(unquote_git_path(line[len("rename to ") :]))
            current["_explicit_new"] = True
            current["status"] = "renamed"
            continue
        if line.startswith("copy from "):
            current["old_path"] = normalize_rel_path(unquote_git_path(line[len("copy from ") :]))
            current["status"] = "copied"
            continue
        if line.startswith("copy to "):
            current["new_path"] = normalize_rel_path(unquote_git_path(line[len("copy to ") :]))
            current["status"] = "copied"
            continue
        if line.startswith("Binary files ") or line.startswith("Binary file "):
            current["binary"] = True
            b_old, b_new = parse_binary_line(line)
            if b_old is not None and not current["_explicit_old"]:
                current["old_path"] = b_old
            if b_new is not None and not current["_explicit_new"]:
                current["new_path"] = b_new
            continue
        if line.startswith("GIT binary patch"):
            current["binary"] = True
            in_binary = True
            continue

        if line.startswith("--- ") and not line.startswith("----"):
            old_path = strip_diff_prefix(line[4:], "a/")
            current["old_path"] = old_path
            current["_explicit_old"] = True
            if old_path is None and current["new_path"] is not None:
                current["status"] = "added"
            continue
        if line.startswith("+++ ") and not line.startswith("++++"):
            new_path = strip_diff_prefix(line[4:], "b/")
            current["new_path"] = new_path
            current["_explicit_new"] = True
            if new_path is None and current["old_path"] is not None:
                current["status"] = "deleted"
            continue

        hunk_match = HUNK_RE.match(line)
        if hunk_match:
            old_start = int(hunk_match.group("old_start"))
            old_count = int(hunk_match.group("old_count") or "1")
            new_start = int(hunk_match.group("new_start"))
            new_count = int(hunk_match.group("new_count") or "1")
            hunk = {
                "header": line,
                "old_start": old_start,
                "old_count": old_count,
                "new_start": new_start,
                "new_count": new_count,
                "changed_old_lines": [],
                "insertion_points": [],
            }
            current["hunks"].append(hunk)
            old_remaining = old_count
            new_remaining = new_count
            old_lineno = old_start
            new_lineno = new_start
            if old_count == 0:
                hunk["insertion_points"].append(old_start)
            while (old_remaining > 0 or new_remaining > 0) and i < total:
                body = decode_bytes(raw_lines[i])
                i += 1
                if body.endswith("\r"):
                    body = body[:-1]
                if body.startswith("\\"):
                    continue
                if body.startswith("+"):
                    content = body[1:]
                    new_remaining -= 1
                    current["additions"] += 1
                    file_path = current["new_path"] or current["old_path"] or ""
                    added_lines.append({"file": file_path, "line": new_lineno, "text": content})
                    new_lineno += 1
                elif body.startswith("-"):
                    old_remaining -= 1
                    current["deletions"] += 1
                    hunk["changed_old_lines"].append(old_lineno)
                    old_lineno += 1
                elif body.startswith(" "):
                    old_remaining -= 1
                    new_remaining -= 1
                    old_lineno += 1
                    new_lineno += 1
                elif (
                    body == ""
                    and old_remaining > 0
                    and new_remaining > 0
                ):
                    # 空行在 unified diff 中应带前导空格；容忍被编辑器裁掉空格的补丁。
                    old_remaining -= 1
                    new_remaining -= 1
                    old_lineno += 1
                    new_lineno += 1
                else:
                    # 非法 hunk 行：停止消费，交回主循环交给 git apply 判定。
                    i -= 1
                    break
            continue

    finalize_current()

    if not files:
        info.parse_error = "补丁中未解析到任何 diff --git 文件块"
    for entry in files:
        entry.pop("_explicit_old", None)
        entry.pop("_explicit_new", None)
        entry["path"] = entry["new_path"] or entry["old_path"] or ""
    info.files = files
    info.added_lines = added_lines
    touched: list[str] = []
    seen: set[str] = set()
    for entry in files:
        for candidate in (entry["old_path"], entry["new_path"]):
            if candidate and candidate not in seen:
                seen.add(candidate)
                touched.append(candidate)
    info.touched_paths = touched


def file_entry_for(patch: PatchInfo, path: str) -> dict[str, Any] | None:
    for entry in patch.files:
        if entry["path"] == path or entry["old_path"] == path or entry["new_path"] == path:
            return entry
    return None


def hunk_ranges(file_entry: dict[str, Any]) -> list[tuple[int, int]]:
    ranges: list[tuple[int, int]] = []
    for hunk in file_entry.get("hunks", []):
        old_start = hunk["old_start"]
        old_count = hunk["old_count"]
        if old_count > 0:
            ranges.append((old_start, old_start + old_count - 1))
        else:
            ranges.append((old_start, old_start))
    return ranges


def ranges_overlap(a: tuple[int, int], b: tuple[int, int]) -> bool:
    return a[0] <= b[1] and b[0] <= a[1]


def format_range(rng: tuple[int, int]) -> str:
    return f"{rng[0]}-{rng[1]}" if rng[0] != rng[1] else str(rng[0])


def hunk_overlap_details(file_a: dict[str, Any], file_b: dict[str, Any]) -> dict[str, Any]:
    ranges_a = hunk_ranges(file_a)
    ranges_b = hunk_ranges(file_b)
    overlap = False
    overlap_pairs: list[tuple[str, str]] = []
    for ra in ranges_a:
        for rb in ranges_b:
            if ranges_overlap(ra, rb):
                overlap = True
                overlap_pairs.append((format_range(ra), format_range(rb)))

    changed_a: set[int] = set()
    changed_b: set[int] = set()
    insert_a: set[int] = set()
    insert_b: set[int] = set()
    for hunk in file_a.get("hunks", []):
        changed_a.update(hunk["changed_old_lines"])
        insert_a.update(hunk["insertion_points"])
    for hunk in file_b.get("hunks", []):
        changed_b.update(hunk["changed_old_lines"])
        insert_b.update(hunk["insertion_points"])

    changed_overlap_lines = sorted(changed_a & changed_b)
    changed_overlap = bool(changed_overlap_lines) or bool(insert_a & insert_b)
    return {
        "hunk_old_ranges": {
            "a": [format_range(r) for r in ranges_a],
            "b": [format_range(r) for r in ranges_b],
        },
        "hunk_ranges_overlap": overlap,
        "overlap_pairs": overlap_pairs,
        "changed_lines_overlap": changed_overlap,
        "changed_overlap_lines": changed_overlap_lines,
        "changed_ranges": {
            "a": sorted(changed_a),
            "b": sorted(changed_b),
        },
    }


# ---------------------------------------------------------------------------
# 波次顺序解析
# ---------------------------------------------------------------------------


def _flatten_wave_json(payload: Any, out: list[tuple[str, str | None]]) -> None:
    if isinstance(payload, list):
        for item in payload:
            if isinstance(item, str):
                out.append((item, None))
            elif isinstance(item, dict):
                name = item.get("name") or item.get("patch") or item.get("file")
                if not isinstance(name, str):
                    raise InputError(f"wave-order 列表项缺少补丁名: {item!r}")
                wave = item.get("wave")
                out.append((name, str(wave) if wave is not None else None))
            else:
                raise InputError(f"wave-order 列表项类型无效: {item!r}")
        return
    if isinstance(payload, dict):
        if "waves" in payload and isinstance(payload["waves"], (dict, list)):
            _flatten_wave_json(payload["waves"], out)
            return
        if "order" in payload and isinstance(payload["order"], list):
            _flatten_wave_json(payload["order"], out)
            return
        for key, value in payload.items():
            if isinstance(value, list):
                for item in value:
                    if not isinstance(item, str):
                        raise InputError(f"wave-order.{key} 中补丁名必须为字符串: {item!r}")
                    out.append((item, str(key)))
            elif isinstance(value, str):
                out.append((value, str(key)))
            else:
                raise InputError(f"wave-order.{key} 类型无效")
        return
    raise InputError("wave-order JSON 必须为数组或对象")


def parse_wave_order(raw: str) -> tuple[list[tuple[str, str | None]], str]:
    text = raw.strip()
    source = "inline"
    if not text:
        raise InputError("--wave-order 不能为空")

    if text.startswith("[") or text.startswith("{"):
        source = "json"
        try:
            payload = json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputError(f"--wave-order JSON 解析失败: {exc}") from exc
        entries: list[tuple[str, str | None]] = []
        _flatten_wave_json(payload, entries)
        return entries, source

    candidate = Path(text)
    if candidate.exists() and candidate.is_file():
        source = f"file:{candidate}"
        content = candidate.read_text(encoding="utf-8-sig")
        stripped = content.strip()
        if stripped.startswith("[") or stripped.startswith("{"):
            try:
                payload = json.loads(stripped)
            except json.JSONDecodeError as exc:
                raise InputError(f"wave-order 文件 JSON 解析失败: {exc}") from exc
            entries = []
            _flatten_wave_json(payload, entries)
            return entries, source
        tokens = []
        for line in content.splitlines():
            line = line.split("#", 1)[0].strip()
            if line:
                tokens.extend(re.split(r"[\s,;]+", line))
        return [(tok, None) for tok in tokens if tok], source

    looks_like_path = (
        "/" in text or "\\" in text or text.lower().endswith((".json", ".txt", ".list"))
    )
    if looks_like_path:
        raise InputError(f"--wave-order 指定的文件不存在: {text}")

    tokens = [t.strip().strip("\"'") for t in re.split(r"[\s,;]+", text) if t.strip()]
    return [(tok, None) for tok in tokens], source


def resolve_wave_entries(
    entries: list[tuple[str, str | None]], available: list[str]
) -> tuple[list[tuple[str, str | None]], list[str], list[str]]:
    by_name = {name: name for name in available}
    by_stem = {os.path.splitext(name)[0]: name for name in available}
    resolved: list[tuple[str, str | None]] = []
    seen: set[str] = set()
    missing: list[str] = []
    duplicates: list[str] = []
    for raw_name, wave in entries:
        token = raw_name.strip().strip("\"'")
        base = os.path.basename(token.replace("\\", "/"))
        matched = by_name.get(token) or by_name.get(base)
        if matched is None and base in by_stem:
            matched = by_stem[base]
        if matched is None and (base + ".patch") in by_name:
            matched = base + ".patch"
        if matched is None:
            missing.append(token)
            continue
        if matched in seen:
            duplicates.append(matched)
            continue
        seen.add(matched)
        resolved.append((matched, wave))
    if missing:
        raise InputError(
            "wave-order 引用的补丁不存在于 patch-dir: " + ", ".join(missing)
        )
    return resolved, missing, duplicates


# ---------------------------------------------------------------------------
# 红线扫描（静态）
# ---------------------------------------------------------------------------


def add_redline_hit(patch: PatchInfo, hit: dict[str, Any]) -> None:
    key = (hit.get("rule"), hit.get("file"), hit.get("line"))
    for existing in patch.redline_hits:
        if (existing.get("rule"), existing.get("file"), existing.get("line")) == key:
            return
    hit = dict(hit)
    hit["patch"] = patch.name
    patch.redline_hits.append(hit)


def scan_patch_redlines(patch: PatchInfo) -> None:
    paths: list[str] = []
    for entry in patch.files:
        for candidate in (entry["old_path"], entry["new_path"]):
            if candidate and candidate not in paths:
                paths.append(candidate)

    for rel in paths:
        normalized = normalize_rel_path(rel)
        for label, pattern in FROZEN_RULES:
            if pattern.search(normalized):
                add_redline_hit(
                    patch,
                    {
                        "rule": "R-FROZEN",
                        "file": normalized,
                        "message": f"触碰冻结文件（{label}）",
                    },
                )
        if DOTENV_ALLOW.search(normalized):
            continue
        for label, pattern in DOTENV_RULES:
            if pattern.search(normalized):
                add_redline_hit(
                    patch,
                    {
                        "rule": "R-DOTENV",
                        "file": normalized,
                        "message": f"禁止将环境文件（{label}）入库",
                    },
                )
                break

    for added in patch.added_lines:
        text = added["text"]
        rel = normalize_rel_path(added["file"])
        if is_point_light_scan_target(rel):
            for regex in POINT_LIGHT_REGEXES:
                for match in regex.finditer(text):
                    add_redline_hit(
                        patch,
                        {
                            "rule": "R-POINTLIGHT",
                            "file": rel,
                            "line": added["line"],
                            "expr": match.group(0).strip(),
                            "message": "新增 PointLight 必须为 0（检测到构造表达式）",
                        },
                    )
        lower = rel.lower()
        if lower.endswith(BOM_EXTS) and added["line"] == 1 and text.startswith("\ufeff"):
            add_redline_hit(
                patch,
                {
                    "rule": "R-BOM",
                    "file": rel,
                    "line": 1,
                    "message": "JSON/MD 文件含 UTF-8 BOM",
                },
            )

    # 未成功应用的补丁无法做结果文件大小检查时，按新增行字节数做保守估算。
    for entry in patch.files:
        if entry.get("status") != "added":
            continue
        rel = normalize_rel_path(entry["path"])
        added_bytes = 0
        for added in patch.added_lines:
            if normalize_rel_path(added["file"]) == rel:
                added_bytes += len(added["text"].encode("utf-8")) + 1
        if added_bytes > MAX_FILE_BYTES:
            add_redline_hit(
                patch,
                {
                    "rule": "R-LARGE",
                    "file": rel,
                    "bytes": added_bytes,
                    "limit_bytes": MAX_FILE_BYTES,
                    "message": f"新增文件超过 50 MiB 上限（约 {added_bytes} 字节）",
                },
            )


# ---------------------------------------------------------------------------
# 隔离快照与 git apply
# ---------------------------------------------------------------------------


def list_head_paths(repo_root: Path) -> set[str]:
    result = git_run(repo_root, ["ls-tree", "-r", "--name-only", "-z", "HEAD"])
    if result.returncode != 0:
        raise InputError(f"无法读取 HEAD 文件树: {decode_bytes(result.stderr).strip()}")
    paths: set[str] = set()
    for raw in result.stdout.split(b"\x00"):
        if raw:
            paths.add(decode_bytes(raw))
    return paths


def list_dirty_paths(repo_root: Path) -> list[str]:
    result = git_run(repo_root, ["status", "--porcelain", "-z", "--untracked-files=all"])
    if result.returncode != 0:
        return []
    tokens = result.stdout.split(b"\x00")
    paths: list[str] = []
    i = 0
    while i < len(tokens):
        token = tokens[i]
        i += 1
        if not token:
            continue
        text = decode_bytes(token)
        if len(text) < 4:
            continue
        status = text[:2]
        paths.append(normalize_rel_path(text[3:]))
        if status[0] in ("R", "C") or status[1] in ("R", "C"):
            if i < len(tokens) and tokens[i]:
                paths.append(normalize_rel_path(decode_bytes(tokens[i])))
                i += 1
    return paths


def extract_head_paths(
    repo_root: Path, head_paths: set[str], paths: list[str], dest: Path
) -> list[str]:
    existing: list[str] = []
    seen: set[str] = set()
    for path in paths:
        if path in head_paths and path not in seen:
            seen.add(path)
            existing.append(path)
    if not existing:
        return []
    chunk_size = 64
    for start in range(0, len(existing), chunk_size):
        chunk = existing[start : start + chunk_size]
        specs = ["--"] + [f":(literal){p}" for p in chunk]
        result = git_run(repo_root, ["archive", "--format=tar", "HEAD", *specs])
        if result.returncode != 0:
            raise InputError(
                f"git archive HEAD 失败: {decode_bytes(result.stderr).strip()}"
            )
        try:
            with tarfile.open(fileobj=io.BytesIO(result.stdout)) as archive:
                try:
                    archive.extractall(dest, filter="data")
                except TypeError:  # pragma: no cover - 老版本 Python 无 filter 参数
                    archive.extractall(dest)
        except tarfile.TarError as exc:
            raise InputError(f"解压 HEAD 快照失败: {exc}") from exc
    return existing


def parse_apply_error_lines(stderr: str) -> tuple[list[str], list[dict[str, Any]]]:
    lines = [ln for ln in stderr.splitlines() if ln.strip()]
    parsed: list[dict[str, Any]] = []
    seen: set[tuple[str, int | None]] = set()
    for ln in lines:
        match = re.match(r"^error: patch failed: (.+):(\d+)$", ln)
        if match:
            key = (match.group(1), int(match.group(2)))
            if key not in seen:
                seen.add(key)
                parsed.append({"file": key[0], "line": key[1]})
            continue
        match = re.match(
            r"^error: (.+?): (?:No such file or directory|already exists in working directory|"
            r"patch does not apply|does not exist in index|wrong type)$",
            ln,
        )
        if match:
            key = (match.group(1), None)
            if key not in seen:
                seen.add(key)
                parsed.append({"file": key[0], "line": None})
    return lines, parsed


def parse_diff_check_output(output: str) -> list[dict[str, Any]]:
    errors: list[dict[str, Any]] = []
    for raw in output.splitlines():
        line = raw.rstrip("\r")
        match = re.match(r"^(.*):(\d+): (.*)$", line)
        if not match:
            continue
        message = match.group(3)
        if message in WHITESPACE_MESSAGES:
            errors.append(
                {
                    "file": normalize_rel_path(match.group(1)),
                    "line": int(match.group(2)),
                    "message": message,
                }
            )
    return errors


# ---------------------------------------------------------------------------
# 临时目录生命周期与清理
# ---------------------------------------------------------------------------


def new_cleanup_state() -> dict[str, Any]:
    return {
        "status": "ok",
        "ok": True,
        "retries": 0,
        "winerrors": [],
        "residual_roots": [],
        "errors": [],
    }


@contextmanager
def managed_temp_dir(
    prefix: str,
    dir: Path | str | None = None,
    *,
    state: dict[str, Any] | None = None,
    is_root: bool = False,
    max_retries: int = DEFAULT_CLEANUP_MAX_RETRIES,
    base_delay_s: float = DEFAULT_CLEANUP_BASE_DELAY_S,
    max_delay_s: float = DEFAULT_CLEANUP_MAX_DELAY_S,
    sleep_fn: Any = time.sleep,
) -> Iterator[Path]:
    """创建并清理临时目录：复用 TemporaryDirectory.cleanup()，仅对 WinError 32/33 有限重试，保护原异常。"""
    td = tempfile.TemporaryDirectory(
        prefix=prefix, dir=str(dir) if dir is not None else None
    )
    root = Path(td.name)
    had_exc = False
    try:
        yield root
    except BaseException:
        had_exc = True
        raise
    finally:
        retries = 0
        last_exc: OSError | None = None
        while root.exists():
            try:
                td.cleanup()
                last_exc = None
                break
            except OSError as exc:
                last_exc = exc
                winerr = getattr(exc, "winerror", None)
                if (
                    winerr in RETRYABLE_WINERRORS
                    and retries < max_retries
                    and root.exists()
                ):
                    delay = min(max_delay_s, base_delay_s * (2**retries))
                    retries += 1
                    sleep_fn(delay)
                    continue
                break

        if state is not None:
            state["retries"] += retries
            if last_exc is not None and root.exists():
                winerr = getattr(last_exc, "winerror", None)
                if winerr is not None and winerr not in state["winerrors"]:
                    state["winerrors"].append(winerr)
                state["errors"].append(
                    {
                        "root": str(root),
                        "winerror": winerr,
                        "errno": getattr(last_exc, "errno", None),
                        "exception": type(last_exc).__name__,
                        "message": str(last_exc),
                        "retried": retries > 0,
                        "retries": retries,
                    }
                )
                state["status"] = "failed"
                state["ok"] = False
                if is_root:
                    state["residual_roots"] = [str(root)]
                elif str(root) not in state["residual_roots"]:
                    state["residual_roots"].append(str(root))
            elif is_root and not root.exists():
                state["status"] = "ok"
                state["ok"] = True
                state["winerrors"] = []
                state["residual_roots"] = []
                state["errors"] = []
        elif last_exc is not None and not had_exc:
            raise last_exc


def check_standalone(
    repo_root: Path,
    head_paths: set[str],
    patch: PatchInfo,
    tmp_parent: Path,
    cleanup_state: dict[str, Any] | None = None,
) -> tuple[bool, str]:
    with managed_temp_dir(
        prefix="standalone-", dir=tmp_parent, state=cleanup_state
    ) as dest:
        try:
            extract_head_paths(repo_root, head_paths, patch.touched_paths, dest)
        except InputError as exc:
            return False, str(exc)
        result = git_run(dest, ["apply", "--check", "--whitespace=nowarn", str(patch.path)])
        if result.returncode == 0:
            return True, ""
        return False, decode_bytes(result.stderr).strip()


def check_reverse_order(
    repo_root: Path,
    head_paths: set[str],
    patch_a: PatchInfo,
    patch_b: PatchInfo,
    tmp_parent: Path,
    cleanup_state: dict[str, Any] | None = None,
) -> tuple[bool, str]:
    """在干净 HEAD 快照上先应用 B 再应用 A，判断顺序是否敏感。"""
    with managed_temp_dir(
        prefix="reverse-", dir=tmp_parent, state=cleanup_state
    ) as dest:
        union_paths = list(dict.fromkeys([*patch_a.touched_paths, *patch_b.touched_paths]))
        try:
            extract_head_paths(repo_root, head_paths, union_paths, dest)
        except InputError as exc:
            return False, str(exc)
        for patch in (patch_b, patch_a):
            result = git_run(
                dest, ["apply", "--whitespace=nowarn", str(patch.path)]
            )
            if result.returncode != 0:
                return False, decode_bytes(result.stderr).strip()
        return True, ""


def file_size(path: Path) -> int | None:
    try:
        return path.stat().st_size
    except OSError:
        return None


def has_utf8_bom(path: Path) -> bool:
    try:
        with path.open("rb") as handle:
            return handle.read(3) == b"\xef\xbb\xbf"
    except OSError:
        return False


# ---------------------------------------------------------------------------
# 主校验流程
# ---------------------------------------------------------------------------


def discover_patches(patch_dir: Path, patterns: list[str]) -> list[Path]:
    found: dict[str, Path] = {}
    for pattern in patterns:
        for path in patch_dir.glob(pattern):
            if path.is_file():
                found[path.name] = path
    if not found:
        raise InputError(
            f"在 patch-dir 中未找到匹配的补丁文件: {patch_dir} ({', '.join(patterns)})"
        )
    return [found[name] for name in sorted(found)]


def verify_patches(args: argparse.Namespace) -> dict[str, Any]:
    started = time.perf_counter()
    patch_dir = Path(args.patch_dir).expanduser()
    if not patch_dir.exists():
        raise InputError(f"--patch-dir 不存在: {patch_dir}")
    if not patch_dir.is_dir():
        raise InputError(f"--patch-dir 不是目录: {patch_dir}")

    repo_input = Path(args.repo).expanduser() if args.repo else None
    if repo_input is None:
        candidate = Path(__file__).resolve().parents[3]
        repo_input = candidate if candidate.exists() else Path.cwd()
    if not repo_input.exists():
        raise InputError(f"--repo 不存在: {repo_input}")
    if not repo_input.is_dir():
        raise InputError(f"--repo 不是目录: {repo_input}")

    top = git_run(repo_input, ["rev-parse", "--show-toplevel"])
    if top.returncode != 0:
        raise InputError(
            f"--repo 不是 Git 仓库工作树: {repo_input} ({decode_bytes(top.stderr).strip()})"
        )
    repo_root = Path(decode_bytes(top.stdout).strip())

    head_result = git_run(repo_root, ["rev-parse", "--verify", "HEAD"])
    if head_result.returncode != 0:
        raise InputError(f"仓库没有可用的 HEAD 提交: {repo_root}")
    head_sha = decode_bytes(head_result.stdout).strip()
    branch_result = git_run(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])
    head_branch = decode_bytes(branch_result.stdout).strip() if branch_result.returncode == 0 else ""

    patterns = [p.strip() for p in str(args.pattern).split(",") if p.strip()]
    if not patterns:
        raise InputError("--pattern 不能为空")
    patch_paths = discover_patches(patch_dir, patterns)
    available_names = [p.name for p in patch_paths]

    wave_order_provided = args.wave_order is not None
    wave_order_source = ""
    duplicates: list[str] = []
    ordered_entries: list[tuple[str, str | None, bool]] = []
    if wave_order_provided:
        raw_entries, wave_order_source = parse_wave_order(args.wave_order)
        resolved, _missing, duplicates = resolve_wave_entries(raw_entries, available_names)
        listed_set = {name for name, _ in resolved}
        for name, wave in resolved:
            ordered_entries.append((name, wave, True))
        for name in available_names:
            if name not in listed_set:
                ordered_entries.append((name, None, False))
    else:
        for name in available_names:
            ordered_entries.append((name, None, False))

    by_name = {p.name: p for p in patch_paths}
    patches: list[PatchInfo] = []
    for index, (name, wave, listed) in enumerate(ordered_entries, start=1):
        info = PatchInfo(
            name=name, path=by_name[name], listed=listed, wave=wave, index=index
        )
        parse_patch(info)
        scan_patch_redlines(info)
        patches.append(info)

    head_paths = list_head_paths(repo_root)
    dirty_paths = list_dirty_paths(repo_root)
    all_touched: list[str] = []
    seen_touched: set[str] = set()
    for patch in patches:
        for path in patch.touched_paths:
            if path not in seen_touched:
                seen_touched.add(path)
                all_touched.append(path)
    working_tree_overlaps = sorted(set(dirty_paths) & set(all_touched))

    conflicts: list[dict[str, Any]] = []
    overlap_matrix: list[dict[str, Any]] = []
    cleanup_state = new_cleanup_state()

    with managed_temp_dir(
        prefix="r20-verify-patches-", state=cleanup_state, is_root=True
    ) as tmp_root:
        snapshot_dir = tmp_root / "snapshot"
        snapshot_dir.mkdir()
        archive_existing = extract_head_paths(repo_root, head_paths, all_touched, snapshot_dir)
        new_paths = sorted(set(all_touched) - set(archive_existing))

        # 在隔离快照中初始化临时 git 仓库，用于逐补丁 `git diff --check`。
        init_result = git_run(snapshot_dir, ["init", "-q"])
        if init_result.returncode != 0:
            raise InputError(
                f"隔离目录 git init 失败: {decode_bytes(init_result.stderr).strip()}"
            )
        add_baseline = git_run(snapshot_dir, ["add", "-A", "-f", "."])
        if add_baseline.returncode != 0:
            raise InputError(
                f"隔离目录建立基线索引失败: {decode_bytes(add_baseline.stderr).strip()}"
            )

        baseline_sizes: dict[str, int | None] = {}
        baseline_bom: dict[str, bool] = {}
        for rel in all_touched:
            candidate = snapshot_dir / rel
            baseline_sizes[rel] = file_size(candidate) if candidate.exists() else None
            baseline_bom[rel] = has_utf8_bom(candidate) if candidate.exists() else False

        for patch in patches:
            if patch.parse_error:
                patch.apply_ok = False
                patch.apply_error = patch.parse_error
                patch.apply_error_lines = [patch.parse_error]
                patch.conclusion_reasons.append("parse_error")
                continue

            check = git_run(
                snapshot_dir,
                ["apply", "--check", "--whitespace=nowarn", str(patch.path)],
            )
            if check.returncode != 0:
                stderr = decode_bytes(check.stderr).strip()
                patch.apply_ok = False
                patch.applied = False
                patch.apply_error = stderr
                patch.apply_error_lines, parsed_files = parse_apply_error_lines(stderr)
                standalone_ok, standalone_error = check_standalone(
                    repo_root, head_paths, patch, tmp_root, cleanup_state
                )
                overlaps_with: list[dict[str, Any]] = []
                failed_files = {normalize_rel_path(item["file"]) for item in parsed_files}
                for earlier in patches:
                    if earlier.index >= patch.index:
                        break
                    if not earlier.apply_ok:
                        continue
                    shared = [p for p in patch.touched_paths if p in set(earlier.touched_paths)]
                    for shared_path in shared:
                        if failed_files and normalize_rel_path(shared_path) not in failed_files:
                            continue
                        entry_a = file_entry_for(earlier, shared_path)
                        entry_b = file_entry_for(patch, shared_path)
                        if not entry_a or not entry_b:
                            continue
                        details = hunk_overlap_details(entry_a, entry_b)
                        overlaps_with.append(
                            {
                                "patch": earlier.name,
                                "file": shared_path,
                                "hunk_ranges_overlap": details["hunk_ranges_overlap"],
                                "changed_lines_overlap": details["changed_lines_overlap"],
                                "changed_overlap_lines": details["changed_overlap_lines"],
                            }
                        )
                applied_order = [
                    e.name for e in patches if e.index < patch.index and e.apply_ok
                ]
                conflicts.append(
                    {
                        "type": "apply_conflict",
                        "patch": patch.name,
                        "order_index": patch.index,
                        "message": stderr,
                        "files": parsed_files,
                        "overlaps_with": overlaps_with,
                        "applied_before": applied_order,
                        "applies_to_head_alone": standalone_ok,
                        "standalone_error": standalone_error if not standalone_ok else "",
                    }
                )
                patch.conclusion_reasons.append("apply_conflict")
                continue

            apply_result = git_run(
                snapshot_dir,
                ["apply", "--whitespace=nowarn", str(patch.path)],
            )
            if apply_result.returncode != 0:
                stderr = decode_bytes(apply_result.stderr).strip()
                patch.apply_ok = False
                patch.applied = False
                patch.apply_error = stderr
                patch.apply_error_lines, parsed_files = parse_apply_error_lines(stderr)
                conflicts.append(
                    {
                        "type": "apply_error",
                        "patch": patch.name,
                        "order_index": patch.index,
                        "message": stderr,
                        "files": parsed_files,
                        "overlaps_with": [],
                        "applied_before": [
                            e.name for e in patches if e.index < patch.index and e.apply_ok
                        ],
                        "applies_to_head_alone": None,
                        "standalone_error": "",
                    }
                )
                patch.conclusion_reasons.append("apply_error")
                continue

            patch.apply_ok = True
            patch.applied = True

            # 逐补丁 `git diff --check`：index 保持上一补丁状态，工作树为当前状态。
            git_run(snapshot_dir, ["add", "-N", "-f", "."])
            diff_check = git_run(snapshot_dir, ["diff", "--check"])
            ws_output = decode_bytes(diff_check.stdout) + decode_bytes(diff_check.stderr)
            ws_errors = parse_diff_check_output(ws_output)
            if diff_check.returncode != 0 and not ws_errors:
                raw = ws_output.strip() or f"git diff --check 退出码 {diff_check.returncode}"
                ws_errors = [{"file": "", "line": None, "message": raw}]
            patch.whitespace_errors = ws_errors
            patch.whitespace_check = "ok" if not ws_errors else "failed"
            if ws_errors:
                patch.conclusion_reasons.append("whitespace")
            stage_result = git_run(snapshot_dir, ["add", "-A", "-f", "."])
            if stage_result.returncode != 0:
                raise InputError(
                    f"隔离目录更新索引失败: {decode_bytes(stage_result.stderr).strip()}"
                )

        # 结果文件级红线：大文件与 JSON/MD BOM。
        last_applied_for: dict[str, PatchInfo] = {}
        for patch in patches:
            if patch.applied:
                for rel in patch.touched_paths:
                    last_applied_for[rel] = patch

        for rel in all_touched:
            target = snapshot_dir / rel
            if not target.exists() or not target.is_file():
                continue
            size = file_size(target)
            if size is not None and size > MAX_FILE_BYTES:
                patch = last_applied_for.get(rel)
                if patch is not None:
                    add_redline_hit(
                        patch,
                        {
                            "rule": "R-LARGE",
                            "file": rel,
                            "bytes": size,
                            "limit_bytes": MAX_FILE_BYTES,
                            "message": f"结果文件超过 50 MiB 上限（{size} 字节）",
                        },
                    )
            lower = rel.lower()
            if lower.endswith(BOM_EXTS) and has_utf8_bom(target):
                patch = last_applied_for.get(rel)
                if patch is not None:
                    already = any(
                        hit.get("rule") == "R-BOM" and hit.get("file") == rel
                        for p in patches
                        for hit in p.redline_hits
                    )
                    if not already:
                        add_redline_hit(
                            patch,
                            {
                                "rule": "R-BOM",
                                "file": rel,
                                "line": 1,
                                "baseline_had_bom": baseline_bom.get(rel, False),
                                "message": "结果 JSON/MD 文件含 UTF-8 BOM",
                            },
                        )

        # 跨补丁文件重叠矩阵与正/逆序检查。
        unique_pairs: set[tuple[str, str]] = set()
        for i, patch_a in enumerate(patches):
            for patch_b in patches[i + 1 :]:
                shared = [p for p in patch_a.touched_paths if p in set(patch_b.touched_paths)]
                if not shared:
                    continue
                unique_pairs.add((patch_a.name, patch_b.name))
                reverse_ok, reverse_error = check_reverse_order(
                    repo_root, head_paths, patch_a, patch_b, tmp_root, cleanup_state
                )
                forward_ok = bool(patch_a.applied and patch_b.applied)
                for shared_path in shared:
                    entry_a = file_entry_for(patch_a, shared_path)
                    entry_b = file_entry_for(patch_b, shared_path)
                    if not entry_a or not entry_b:
                        continue
                    details = hunk_overlap_details(entry_a, entry_b)
                    order_dependent = forward_ok and not reverse_ok
                    overlap_matrix.append(
                        {
                            "file": shared_path,
                            "patches": [patch_a.name, patch_b.name],
                            "order_indices": [patch_a.index, patch_b.index],
                            "hunk_old_ranges": {
                                patch_a.name: details["hunk_old_ranges"]["a"],
                                patch_b.name: details["hunk_old_ranges"]["b"],
                            },
                            "hunk_ranges_overlap": details["hunk_ranges_overlap"],
                            "changed_lines_overlap": details["changed_lines_overlap"],
                            "changed_overlap_lines": details["changed_overlap_lines"],
                            "changed_ranges": {
                                patch_a.name: details["changed_ranges"]["a"],
                                patch_b.name: details["changed_ranges"]["b"],
                            },
                            "both_applied_forward": forward_ok,
                            "reverse_order_ok": reverse_ok,
                            "reverse_error": reverse_error,
                            "order_dependent": order_dependent,
                            "tested_on_head_baseline": True,
                        }
                    )

        if conflicts:
            # 为冲突补充静态重叠信息（针对所有更早补丁的共享文件）。
            for conflict in conflicts:
                if conflict["overlaps_with"]:
                    continue
                target = next((p for p in patches if p.name == conflict["patch"]), None)
                if target is None:
                    continue
                failed_files = {
                    normalize_rel_path(item["file"]) for item in conflict["files"]
                }
                overlaps: list[dict[str, Any]] = []
                for earlier in patches:
                    if earlier.index >= target.index or not earlier.apply_ok:
                        continue
                    shared = [p for p in target.touched_paths if p in set(earlier.touched_paths)]
                    for shared_path in shared:
                        if (
                            failed_files
                            and normalize_rel_path(shared_path) not in failed_files
                        ):
                            continue
                        entry_a = file_entry_for(earlier, shared_path)
                        entry_b = file_entry_for(target, shared_path)
                        if not entry_a or not entry_b:
                            continue
                        details = hunk_overlap_details(entry_a, entry_b)
                        overlaps.append(
                            {
                                "patch": earlier.name,
                                "file": shared_path,
                                "hunk_ranges_overlap": details["hunk_ranges_overlap"],
                                "changed_lines_overlap": details["changed_lines_overlap"],
                                "changed_overlap_lines": details["changed_overlap_lines"],
                            }
                        )
                conflict["overlaps_with"] = overlaps

        for conflict in conflicts:
            exact_lines: list[dict[str, Any]] = []
            for item in conflict.get("overlaps_with", []):
                for line in item.get("changed_overlap_lines", []) or []:
                    entry = {"file": item["file"], "line": line}
                    if entry not in exact_lines:
                        exact_lines.append(entry)
            exact_lines.sort(key=lambda item: (item["file"], item["line"]))
            conflict["exact_conflict_lines"] = exact_lines

        redline_violations: list[dict[str, Any]] = []
        for patch in patches:
            if patch.redline_hits and "redline" not in patch.conclusion_reasons:
                patch.conclusion_reasons.append("redline")
            redline_violations.extend(patch.redline_hits)
            if (
                patch.applied
                and patch.whitespace_check != "failed"
                and not patch.conclusion_reasons
            ):
                patch.conclusion = "PASS"
            else:
                patch.conclusion = "FAIL"

    patches_passed = sum(1 for p in patches if p.conclusion == "PASS")
    patches_failed = len(patches) - patches_passed
    whitespace_issues = sum(len(p.whitespace_errors) for p in patches)
    order_dependent_pairs = sum(1 for entry in overlap_matrix if entry["order_dependent"])
    large_file_violations = sum(
        1 for hit in redline_violations if hit.get("rule") == "R-LARGE"
    )

    cleanup_report = cleanup_state
    cleanup_ok = bool(cleanup_report["ok"])

    passed = (
        patches_failed == 0
        and not conflicts
        and not redline_violations
        and whitespace_issues == 0
        and cleanup_ok
    )
    if not cleanup_ok:
        exit_code = EXIT_INPUT
    elif passed:
        exit_code = EXIT_OK
    else:
        exit_code = EXIT_FAIL
    elapsed_s = time.perf_counter() - started

    patch_reports: list[dict[str, Any]] = []
    for patch in patches:
        patch_reports.append(
            {
                "index": patch.index,
                "name": patch.name,
                "path": str(patch.path),
                "listed_in_wave_order": patch.listed,
                "wave": patch.wave,
                "bytes": patch.bytes,
                "sha256": patch.sha256,
                "touched_files": patch.touched_paths,
                "files": [
                    {
                        "path": entry["path"],
                        "old_path": entry["old_path"],
                        "new_path": entry["new_path"],
                        "status": entry["status"],
                        "binary": entry["binary"],
                        "additions": entry["additions"],
                        "deletions": entry["deletions"],
                        "hunks": [
                            {
                                "header": hunk["header"],
                                "old_start": hunk["old_start"],
                                "old_count": hunk["old_count"],
                                "new_start": hunk["new_start"],
                                "new_count": hunk["new_count"],
                                "old_range": format_range(
                                    (
                                        hunk["old_start"],
                                        hunk["old_start"] + hunk["old_count"] - 1,
                                    )
                                    if hunk["old_count"] > 0
                                    else (hunk["old_start"], hunk["old_start"])
                                ),
                                "changed_old_lines": hunk["changed_old_lines"],
                            }
                            for hunk in entry.get("hunks", [])
                        ],
                    }
                    for entry in patch.files
                ],
                "apply_ok": patch.apply_ok,
                "applied": patch.applied,
                "apply_error": patch.apply_error,
                "apply_error_lines": patch.apply_error_lines,
                "whitespace_check": patch.whitespace_check,
                "whitespace_errors": patch.whitespace_errors,
                "point_light_added": sum(
                    1 for hit in patch.redline_hits if hit.get("rule") == "R-POINTLIGHT"
                ),
                "redline_hits": patch.redline_hits,
                "conclusion": patch.conclusion,
                "conclusion_reasons": patch.conclusion_reasons,
            }
        )

    listed_names = [name for name, _wave, listed in ordered_entries if listed]
    unlisted_names = [name for name, _wave, listed in ordered_entries if not listed]
    wave_labels = {
        name: wave for name, wave, listed in ordered_entries if listed and wave is not None
    }

    report: dict[str, Any] = {
        "tool": TOOL_NAME,
        "version": TOOL_VERSION,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "repo": {
            "root": str(repo_root),
            "head": head_sha,
            "branch": head_branch,
            "dirty": bool(dirty_paths),
            "dirty_path_count": len(dirty_paths),
            "working_tree_overlaps": working_tree_overlaps,
        },
        "patch_dir": str(patch_dir),
        "pattern": patterns,
        "baseline": {
            "method": "git archive HEAD 仅导出补丁触及的已跟踪路径到 tempfile.TemporaryDirectory 隔离目录；真实工作树与 .git 零写入",
            "head": head_sha,
            "archived_existing_paths": len(archive_existing),
            "new_paths_in_patches": len(new_paths),
            "isolated": True,
        },
        "applicability": {
            "scope": "只读模拟：逐补丁 git apply --check/apply、逐补丁 git diff --check 空白检查、跨补丁文件/行级重叠与正逆序应用、静态红线扫描与结果文件 BOM/大文件核查",
            "baseline_is_head_only": True,
            "does_not_cover": [
                "不包含真实工作区未提交改动或未跟踪文件；若这些路径与补丁触及路径重叠（见 repo.working_tree_overlaps），需先在目标分支处理后再重跑",
                "不执行补丁内单测、构建、架构守卫、探针策略守卫、浏览器盲测或部署",
                "仅导出并应用补丁触及的 HEAD 路径，不对整个仓库全量扫描",
                "二进制补丁只做应用与结果体积检查，不做语义/空白检查",
                "静态行级重叠按 HEAD 行号坐标计算；最终是否冲突以顺序 git apply 结果为准",
                "reverse_order_ok 在干净 HEAD 快照上仅对两份补丁各自触及的文件做逆序测试，不代表包含其他前置补丁的完整上下文",
            ],
        },
        "invalidation_conditions": [
            "HEAD 基线提交变化后，补丁上下文与重叠矩阵可能失效，需重新运行",
            "任一补丁的字节数/SHA-256 变化，或 patch-dir 中新增/删除匹配补丁后，需重新运行",
            "--wave-order 的顺序或分组变化后，需重新运行",
            "目标仓库存在与补丁路径重叠的未提交改动/未跟踪文件时，本报告结论不适用于该脏工作区",
            "冻结文件清单、PointLight/.env/大文件/BOM 红线规则或 50 MiB 上限调整后，需更新工具并重跑",
        ],
        "wave_order": {
            "provided": wave_order_provided,
            "source": wave_order_source,
            "listed": listed_names,
            "unlisted_appended": unlisted_names,
            "duplicates_ignored": duplicates,
            "wave_labels": wave_labels,
        },
        "summary": {
            "patches_total": len(patches),
            "patches_listed_in_wave_order": len(listed_names),
            "patches_unlisted_appended": len(unlisted_names),
            "patches_passed": patches_passed,
            "patches_failed": patches_failed,
            "conflicts": len(conflicts),
            "redline_violations": len(redline_violations),
            "point_light_added": sum(
                1 for hit in redline_violations if hit.get("rule") == "R-POINTLIGHT"
            ),
            "frozen_file_touches": sum(
                1 for hit in redline_violations if hit.get("rule") == "R-FROZEN"
            ),
            "dotenv_files": sum(
                1 for hit in redline_violations if hit.get("rule") == "R-DOTENV"
            ),
            "large_file_violations": large_file_violations,
            "bom_violations": sum(
                1 for hit in redline_violations if hit.get("rule") == "R-BOM"
            ),
            "whitespace_issues": whitespace_issues,
            "overlapping_patch_pairs": len(unique_pairs),
            "overlap_entries": len(overlap_matrix),
            "order_dependent_pairs": order_dependent_pairs,
            "cleanup_ok": cleanup_ok,
            "cleanup_status": cleanup_report["status"],
            "pass": passed,
            "exit_code": exit_code,
        },
        "cleanup": cleanup_report,
        "redline": {
            "rules": {
                "point_light_added_limit": 0,
                "frozen_files": [label for label, _ in FROZEN_RULES],
                "dotenv_patterns": [label for label, _ in DOTENV_RULES],
                "max_file_bytes": MAX_FILE_BYTES,
                "bom_extensions": list(BOM_EXTS),
            },
            "violations": redline_violations,
        },
        "overlap_matrix": overlap_matrix,
        "conflicts": conflicts,
        "patches": patch_reports,
        "elapsed_s": round(elapsed_s, 3),
        "elapsed_ms": round(elapsed_s * 1000.0, 1),
    }
    return report


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="r20-verify-patches.py",
        description="只读补丁波次预检：在隔离快照中模拟 git apply、检测冲突/空白/红线，输出结构化 JSON 报告。",
    )
    parser.add_argument(
        "--patch-dir",
        required=True,
        help="补丁目录（只读扫描其中匹配 --pattern 的 .patch 文件）",
    )
    parser.add_argument(
        "--repo",
        default=None,
        help="仓库根目录（默认取脚本所在 worktree 根）",
    )
    parser.add_argument(
        "--pattern",
        default=DEFAULT_PATTERN,
        help=f"补丁文件名通配符，多个用逗号分隔（默认 {DEFAULT_PATTERN}）",
    )
    parser.add_argument(
        "--wave-order",
        default=None,
        help="波次顺序：补丁名逗号/空白列表、JSON 数组、JSON 对象（wave -> 列表）或列表/JSON 文件路径",
    )
    parser.add_argument(
        "--json-out",
        default=None,
        help="将 UTF-8 无 BOM 的 JSON 报告写入该路径（同时仍输出到 stdout）",
    )
    return parser


def configure_stdio() -> None:
    for stream_name in ("stdout", "stderr"):
        stream = getattr(sys, stream_name, None)
        if stream is not None and hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else EXIT_INPUT

    try:
        report = verify_patches(args)
    except InputError as exc:
        error_payload = {
            "tool": TOOL_NAME,
            "version": TOOL_VERSION,
            "error": str(exc),
            "exit_code": EXIT_INPUT,
        }
        sys.stderr.write(json.dumps(error_payload, ensure_ascii=False) + "\n")
        return EXIT_INPUT
    except Exception as exc:  # pragma: no cover - 防御性兜底
        error_payload = {
            "tool": TOOL_NAME,
            "version": TOOL_VERSION,
            "error": f"内部错误: {type(exc).__name__}: {exc}",
            "exit_code": EXIT_INPUT,
        }
        sys.stderr.write(json.dumps(error_payload, ensure_ascii=False) + "\n")
        return EXIT_INPUT

    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.json_out:
        out_path = Path(args.json_out).expanduser()
        try:
            if out_path.exists() and out_path.is_dir():
                raise InputError(f"--json-out 指向目录: {out_path}")
            out_path.parent.mkdir(parents=True, exist_ok=True)
            with out_path.open("w", encoding="utf-8", newline="\n") as handle:
                handle.write(payload)
        except InputError as exc:
            error_payload = {
                "tool": TOOL_NAME,
                "version": TOOL_VERSION,
                "error": str(exc),
                "exit_code": EXIT_INPUT,
            }
            sys.stderr.write(json.dumps(error_payload, ensure_ascii=False) + "\n")
            return EXIT_INPUT
        except OSError as exc:
            error_payload = {
                "tool": TOOL_NAME,
                "version": TOOL_VERSION,
                "error": f"写入 --json-out 失败: {exc}",
                "exit_code": EXIT_INPUT,
            }
            sys.stderr.write(json.dumps(error_payload, ensure_ascii=False) + "\n")
            return EXIT_INPUT

    sys.stdout.write(payload)
    return int(report["summary"]["exit_code"])


if __name__ == "__main__":
    raise SystemExit(main())
