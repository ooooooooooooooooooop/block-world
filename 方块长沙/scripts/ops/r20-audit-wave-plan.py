#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
R20 只读多补丁波次编排与写集碰撞检测 CLI（零第三方依赖、零副作用）。

用法：
  python -B scripts/ops/r20-audit-wave-plan.py --patch-dir <目录>
      [--pattern "r20-*.patch"] [--deps-json <依赖JSON>] [--json-out <路径>]

功能：
  1. 精确解析补丁写集：支持中文/UTF-8 路径、C 风格引号路径、new file /
     deleted file / rename / copy / binary，输出每份补丁触及文件集合、
     增删行数、字节数与 SHA-256。
  2. 写集碰撞矩阵：列出被 >=2 份补丁共同触及的共享文件，按冲突度降序。
  3. 并行波次划分 + 环检测：可选 --deps-json（{"patchB": ["patchA"]}）做
     Kahn 拓扑检测；有环返回 CYCLE_DETECTED 且退出码 1；无环时在满足依赖
     前提下用贪心图着色把写集两两零交集的补丁划入同一并行波次。
  4. 快速红线预筛：触碰冻结《探图与改进台账.md》、.env、data/raw/、
     在 src/ 或 server/ 新增 PointLight、或含 UTF-8 BOM 时记入
     redline_violations 并返回退出码 1。

退出码：0 通过；1 命中红线或依赖环；2 参数/IO/输入格式错误。
本工具只读补丁与依赖文件，仅当显式传入 --json-out 时写出报告文件。
"""

from __future__ import annotations

import argparse
import glob
import hashlib
import heapq
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

SCHEMA_VERSION = "1.0"
TOOL_NAME = "r20-audit-wave-plan"
DEFAULT_PATTERN = "r20-*.patch"
FROZEN_LEDGER_NAME = "探图与改进台账.md"
ENV_SAMPLE_SUFFIXES = (".example", ".sample", ".template")
SRC_SERVER_SEGMENTS = ("src", "server")
BOM_BYTES = b"\xef\xbb\xbf"
BOM_CHAR = "\ufeff"

APPLICABILITY = (
    "用于多补丁合流前的只读预筛与无冲突并行波次规划（如 v0.7.0 34 补丁合流、"
    "R21/R22 工作包分批）。写集以补丁头解析为准，不验证补丁能否干净应用；"
    "能否合流仍需配合 r20-verify-patches 等校验与项目门禁。"
)

INVALIDATION_CONDITIONS = [
    "任一补丁文件内容变化（sha256 改变）、新增或删除补丁后，需重新生成波次计划。",
    "依赖 JSON 变更后，拓扑序与波次划分均需重算。",
    "rename/copy 同时把源路径与目标路径计入写集；若实际合流采用不同重命名策略或大小写/路径规范化策略，结果需重算。",
    "二进制补丁与仅改 mode 的补丁不做语义级冲突分析，需人工复核。",
    "红线预筛基于路径与新增行文本启发式，不替代完整架构守卫、凭据扫描与发版门禁。",
]

C_ESCAPES = {
    "a": 7,
    "b": 8,
    "f": 12,
    "n": 10,
    "r": 13,
    "t": 9,
    "v": 11,
    "\\": 92,
    '"': 34,
}


def normalize_repo_path(raw: str) -> str:
    p = raw.strip().replace("\\", "/")
    while p.startswith("./"):
        p = p[2:]
    while "//" in p:
        p = p.replace("//", "/")
    return p


def strip_git_prefix(path: str, prefix: str) -> str:
    return path[len(prefix):] if path.startswith(prefix) else path


def decode_c_quoted(inner: str) -> str:
    """解码 git C 风格引号内容（含八进制 UTF-8 字节转义）。"""
    out = bytearray()
    i = 0
    n = len(inner)
    while i < n:
        ch = inner[i]
        if ch == "\\" and i + 1 < n:
            nxt = inner[i + 1]
            if nxt in "01234567":
                j = i + 1
                val = 0
                cnt = 0
                while j < n and cnt < 3 and inner[j] in "01234567":
                    val = val * 8 + int(inner[j])
                    j += 1
                    cnt += 1
                out.append(val & 0xFF)
                i = j
                continue
            if nxt in C_ESCAPES:
                out.append(C_ESCAPES[nxt])
                i += 2
                continue
            out.extend(nxt.encode("utf-8", errors="replace"))
            i += 2
            continue
        out.extend(ch.encode("utf-8"))
        i += 1
    return out.decode("utf-8", errors="replace")


def parse_quoted_token(text: str, start: int) -> Tuple[Optional[str], int]:
    """从 text[start] 为双引号处解析一个 git 引号 token，返回 (值, 结束位置后一位)。"""
    if start >= len(text) or text[start] != '"':
        return None, start
    i = start + 1
    while i < len(text):
        if text[i] == "\\":
            i += 2
            continue
        if text[i] == '"':
            return decode_c_quoted(text[start + 1:i]), i + 1
        i += 1
    return None, start


def parse_path_field(raw: str) -> str:
    s = raw.strip()
    if s.startswith('"'):
        val, end = parse_quoted_token(s, 0)
        if val is not None:
            return val
    return s


def parse_hunk_header_path(raw: str, prefix: str) -> Optional[str]:
    s = raw.rstrip("\r\n")
    # git 在路径后可能附加 \t 时间戳
    if "\t" in s:
        s = s.split("\t", 1)[0]
    path = parse_path_field(s)
    if path == "/dev/null":
        return None
    path = strip_git_prefix(path, prefix)
    return path


def parse_diff_git_line(rest: str) -> Tuple[Optional[str], Optional[str]]:
    s = rest.strip()
    if s.startswith('"'):
        first, pos = parse_quoted_token(s, 0)
        if first is not None:
            while pos < len(s) and s[pos] == " ":
                pos += 1
            if pos < len(s) and s[pos] == '"':
                second, _ = parse_quoted_token(s, pos)
            else:
                second = s[pos:] or None
            return first, second
    # 非引号：a/X b/X（路径可含空格）；优先匹配左右相同路径
    if s.startswith("a/"):
        idx = s.find(" b/", 2)
        while idx != -1:
            left = s[2:idx]
            right = s[idx + 3:]
            if left == right:
                return "a/" + left, "b/" + right
            idx = s.find(" b/", idx + 1)
        idx = s.rfind(" b/")
        if idx != -1:
            return s[:idx], s[idx + 1:]
    return s or None, None


def _is_frozen_ledger(path: str) -> bool:
    p = path.replace("\\", "/")
    base = p.rsplit("/", 1)[-1]
    return base == FROZEN_LEDGER_NAME or (FROZEN_LEDGER_NAME in p)


def _is_env_file(path: str) -> bool:
    base = path.replace("\\", "/").rsplit("/", 1)[-1]
    low = base.lower()
    if low == ".env":
        return True
    if low.startswith(".env.") and not low.endswith(ENV_SAMPLE_SUFFIXES):
        return True
    return False


def _is_raw_data(path: str) -> bool:
    p = path.replace("\\", "/")
    segs = [seg for seg in p.split("/") if seg]
    for i in range(len(segs) - 1):
        if segs[i] == "data" and segs[i + 1] == "raw":
            return True
    return False


def _is_src_or_server(path: str) -> bool:
    segs = [seg for seg in path.replace("\\", "/").split("/") if seg]
    return any(seg in SRC_SERVER_SEGMENTS for seg in segs[:-1])


def _add_redline(bucket: Dict[Tuple[str, str, str], Dict[str, Any]], patch: str, rule: str, file: str, detail: str) -> None:
    key = (patch, rule, file)
    if key not in bucket:
        bucket[key] = {"patch": patch, "rule": rule, "file": file, "detail": detail}


def parse_patch(patch_file: Path, patch_name: str) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    data = patch_file.read_bytes()
    sha256 = hashlib.sha256(data).hexdigest()
    file_bom = data.startswith(BOM_BYTES)
    text = data.decode("utf-8", errors="replace")
    if text.startswith(BOM_CHAR):
        text = text[1:]

    sections: List[Dict[str, Any]] = []
    cur: Optional[Dict[str, Any]] = None
    in_hunk = False

    def start_section(header_rest: str) -> Dict[str, Any]:
        return {
            "header_rest": header_rest,
            "old_path": None,
            "new_path": None,
            "rename_from": None,
            "rename_to": None,
            "copy_from": None,
            "copy_to": None,
            "new_file": False,
            "deleted_file": False,
            "binary": False,
            "added": 0,
            "deleted": 0,
            "hunk": False,
            "pointlight_added": 0,
            "pointlight_sample": "",
            "bom_added": 0,
        }

    for line in text.splitlines():
        if line.startswith("diff --git "):
            if cur is not None:
                sections.append(cur)
            cur = start_section(line[len("diff --git "):])
            in_hunk = False
            continue
        if cur is None:
            continue
        if not in_hunk:
            if line.startswith("new file mode"):
                cur["new_file"] = True
                continue
            if line.startswith("deleted file mode"):
                cur["deleted_file"] = True
                continue
            if line.startswith("rename from "):
                cur["rename_from"] = parse_path_field(line[len("rename from "):])
                continue
            if line.startswith("rename to "):
                cur["rename_to"] = parse_path_field(line[len("rename to "):])
                continue
            if line.startswith("copy from "):
                cur["copy_from"] = parse_path_field(line[len("copy from "):])
                continue
            if line.startswith("copy to "):
                cur["copy_to"] = parse_path_field(line[len("copy to "):])
                continue
            if line.startswith("GIT binary patch"):
                cur["binary"] = True
                continue
            if line.startswith("Binary files "):
                cur["binary"] = True
                continue
            if line.startswith("--- "):
                p = parse_hunk_header_path(line[4:], "a/")
                if p is not None:
                    cur["old_path"] = p
                continue
            if line.startswith("+++ "):
                p = parse_hunk_header_path(line[4:], "b/")
                if p is not None:
                    cur["new_path"] = p
                continue
            if line.startswith("@@"):
                cur["hunk"] = True
                in_hunk = True
                continue
            continue
        # 处于 hunk 内容区
        if line.startswith("@@"):
            continue
        if line.startswith("+"):
            cur["added"] += 1
            content = line[1:]
            if "PointLight" in content:
                cur["pointlight_added"] = cur["pointlight_added"] + 1
                if not cur["pointlight_sample"]:
                    cur["pointlight_sample"] = content.strip()[:160]
            if BOM_CHAR in content:
                cur["bom_added"] += 1
        elif line.startswith("-"):
            cur["deleted"] += 1
        elif line.startswith(" "):
            pass
        elif line.startswith("\\"):
            pass
        elif line.startswith("Binary files "):
            cur["binary"] = True
            in_hunk = False
    if cur is not None:
        sections.append(cur)

    redlines: Dict[Tuple[str, str, str], Dict[str, Any]] = {}
    files: List[str] = []
    seen_files: Set[str] = set()
    renames: List[Dict[str, str]] = []
    new_files: List[str] = []
    deleted_files: List[str] = []
    binary = False
    total_added = 0
    total_deleted = 0

    def add_file(p: Optional[str]) -> Optional[str]:
        if not p:
            return None
        norm = normalize_repo_path(p)
        if not norm or norm == "/dev/null":
            return None
        if norm not in seen_files:
            seen_files.add(norm)
            files.append(norm)
        return norm

    for sec in sections:
        sec_paths: List[str] = []
        if sec["rename_from"] or sec["rename_to"]:
            src = add_file(sec["rename_from"])
            dst = add_file(sec["rename_to"])
            if src:
                sec_paths.append(src)
            if dst:
                sec_paths.append(dst)
            renames.append({"from": src or "", "to": dst or ""})
        if sec["copy_from"] or sec["copy_to"]:
            src = add_file(sec["copy_from"])
            dst = add_file(sec["copy_to"])
            if src:
                sec_paths.append(src)
            if dst:
                sec_paths.append(dst)
        if sec["old_path"]:
            p = add_file(sec["old_path"])
            if p:
                sec_paths.append(p)
                if sec["deleted_file"]:
                    deleted_files.append(p)
        if sec["new_path"]:
            p = add_file(sec["new_path"])
            if p:
                sec_paths.append(p)
                if sec["new_file"]:
                    new_files.append(p)
        if not sec_paths:
            a, b = parse_diff_git_line(sec["header_rest"])
            for cand, prefix in ((a, "a/"), (b, "b/")):
                if cand:
                    p = add_file(strip_git_prefix(cand, prefix))
                    if p:
                        sec_paths.append(p)
        # 去重且保持顺序
        unique_paths: List[str] = []
        for p in sec_paths:
            if p not in unique_paths:
                unique_paths.append(p)

        if sec["binary"]:
            binary = True
        total_added += sec["added"]
        total_deleted += sec["deleted"]

        for p in unique_paths:
            if _is_frozen_ledger(p):
                _add_redline(
                    redlines,
                    patch_name,
                    "frozen_ledger",
                    p,
                    "触碰冻结台账《探图与改进台账.md》（禁止在补丁波次中修改）",
                )
            if _is_env_file(p):
                _add_redline(
                    redlines,
                    patch_name,
                    "env_file",
                    p,
                    "触碰 .env 环境/凭据文件",
                )
            if _is_raw_data(p):
                _add_redline(
                    redlines,
                    patch_name,
                    "raw_data",
                    p,
                    "触碰 data/raw/ 原始地理数据目录",
                )
        if sec["pointlight_added"] > 0:
            targets = [p for p in unique_paths if _is_src_or_server(p)]
            if targets:
                for p in targets:
                    _add_redline(
                        redlines,
                        patch_name,
                        "pointlight_added",
                        p,
                        "在 src/ 或 server/ 新增 %d 行 PointLight（示例：%s）"
                        % (sec["pointlight_added"], sec["pointlight_sample"]),
                    )
        if sec["bom_added"] > 0:
            targets = unique_paths or ["(unknown)"]
            for p in targets:
                _add_redline(
                    redlines,
                    patch_name,
                    "utf8_bom",
                    p,
                    "新增行含 UTF-8 BOM 字符 U+FEFF",
                )
    if file_bom:
        _add_redline(
            redlines,
            patch_name,
            "utf8_bom",
            patch_file.name,
            "补丁文件本身以 UTF-8 BOM 开头（要求 UTF-8 无 BOM）",
        )

    detail: Dict[str, Any] = {
        "name": patch_name,
        "file": patch_file.name,
        "sha256": sha256,
        "bytes": len(data),
        "added_lines": total_added,
        "deleted_lines": total_deleted,
        "binary": binary,
        "bom": file_bom,
        "files": files,
        "renames": renames,
        "new_files": new_files,
        "deleted_files": deleted_files,
        "dependencies": [],
        "wave": None,
    }
    return detail, list(redlines.values())


def normalize_patch_name(name: str) -> str:
    base = str(name).replace("\\", "/").rsplit("/", 1)[-1].strip()
    if base.endswith(".patch"):
        base = base[:-len(".patch")]
    return base


def find_cycle(nodes: List[str], deps: Dict[str, Set[str]]) -> List[str]:
    """在剩余节点中寻找一条依赖环（方向：A 依赖 B）。"""
    color: Dict[str, int] = {n: 0 for n in nodes}
    node_set = set(nodes)
    stack: List[str] = []

    def dfs(u: str) -> Optional[List[str]]:
        color[u] = 1
        stack.append(u)
        for v in sorted(deps.get(u, set())):
            if v not in node_set:
                continue
            if color[v] == 1:
                idx = stack.index(v)
                return stack[idx:] + [v]
            if color[v] == 0:
                found = dfs(v)
                if found:
                    return found
        stack.pop()
        color[u] = 2
        return None

    for n in sorted(nodes):
        if color[n] == 0:
            found = dfs(n)
            if found:
                return found
    return []


def detect_cycle_and_topo(
    names: List[str], deps: Dict[str, Set[str]]
) -> Tuple[List[str], Optional[Dict[str, Any]]]:
    """
    Kahn 拓扑排序 + 环检测。
    deps[p] = p 依赖的前置补丁集合；边方向为 dep -> p。
    """
    node_set = set(names)
    fwd: Dict[str, Set[str]] = {n: set() for n in names}
    indeg: Dict[str, int] = {n: 0 for n in names}
    for p in names:
        for d in deps.get(p, set()):
            if d not in node_set:
                continue
            if p not in fwd[d]:
                fwd[d].add(p)
                indeg[p] += 1

    ready: List[Tuple[str, str]] = []
    for n in names:
        if indeg[n] == 0:
            heapq.heappush(ready, (n, n))
    topo: List[str] = []
    while ready:
        _, n = heapq.heappop(ready)
        topo.append(n)
        for m in sorted(fwd[n]):
            indeg[m] -= 1
            if indeg[m] == 0:
                heapq.heappush(ready, (m, m))
    if len(topo) != len(names):
        remaining = [n for n in names if n not in set(topo)]
        cycle = find_cycle(remaining, deps)
        err = {
            "code": "CYCLE_DETECTED",
            "message": "依赖图中存在循环依赖，无法生成波次计划",
            "cycle": cycle,
            "unresolved_patches": sorted(remaining),
        }
        return topo, err
    return topo, None


def assign_waves(
    names: List[str],
    topo: List[str],
    deps: Dict[str, Set[str]],
    write_sets: Dict[str, Set[str]],
) -> Tuple[List[List[str]], Dict[str, int]]:
    """在拓扑序基础上贪心图着色：同波次写集两两零交集且波次号严格递增于依赖。"""
    wave_of: Dict[str, int] = {}
    waves: List[List[str]] = []
    for p in topo:
        min_wave = 0
        for d in deps.get(p, set()):
            if d in wave_of:
                min_wave = max(min_wave, wave_of[d] + 1)
        w = min_wave
        while True:
            if w >= len(waves):
                waves.append([])
            conflicts = any(
                bool(write_sets[p] & write_sets[q]) for q in waves[w]
            )
            if not conflicts:
                break
            w += 1
        waves[w].append(p)
        wave_of[p] = w
    return waves, wave_of


def build_report(
    patch_dir: Path,
    pattern: str,
    deps_path: Optional[Path],
) -> Tuple[Dict[str, Any], int]:
    started = time.perf_counter()

    if not patch_dir.exists() or not patch_dir.is_dir():
        return (
            {
                "schema_version": SCHEMA_VERSION,
                "tool": TOOL_NAME,
                "error": {
                    "code": "PATCH_DIR_NOT_FOUND",
                    "message": "补丁目录不存在或不是目录: %s" % patch_dir,
                },
            },
            2,
        )

    warnings: List[str] = []
    raw_deps: Any = {}
    if deps_path is not None:
        if not deps_path.exists() or not deps_path.is_file():
            return (
                {
                    "schema_version": SCHEMA_VERSION,
                    "tool": TOOL_NAME,
                    "error": {
                        "code": "DEPS_JSON_NOT_FOUND",
                        "message": "依赖 JSON 不存在: %s" % deps_path,
                    },
                },
                2,
            )
        try:
            raw_deps = json.loads(deps_path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError) as exc:
            return (
                {
                    "schema_version": SCHEMA_VERSION,
                    "tool": TOOL_NAME,
                    "error": {
                        "code": "DEPS_JSON_INVALID",
                        "message": "依赖 JSON 解析失败: %s" % exc,
                    },
                },
                2,
            )
        if not isinstance(raw_deps, dict):
            return (
                {
                    "schema_version": SCHEMA_VERSION,
                    "tool": TOOL_NAME,
                    "error": {
                        "code": "DEPS_JSON_INVALID",
                        "message": "依赖 JSON 顶层必须是对象 {patchB: [patchA, ...]}",
                    },
                },
                2,
            )

    pattern_abs = str(patch_dir / pattern)
    matched = sorted(glob.glob(pattern_abs))
    patch_files = [Path(p) for p in matched if Path(p).is_file()]

    patches: List[Dict[str, Any]] = []
    redline_bucket: Dict[Tuple[str, str, str], Dict[str, Any]] = {}
    for pf in patch_files:
        detail, redlines = parse_patch(pf, normalize_patch_name(pf.name))
        patches.append(detail)
        for r in redlines:
            _add_redline(redline_bucket, r["patch"], r["rule"], r["file"], r["detail"])
    patches.sort(key=lambda item: item["name"])
    names = [p["name"] for p in patches]
    name_set = set(names)
    write_sets: Dict[str, Set[str]] = {p["name"]: set(p["files"]) for p in patches}

    # 依赖解析
    deps: Dict[str, Set[str]] = {n: set() for n in names}
    for raw_key, raw_vals in raw_deps.items():
        key = normalize_patch_name(raw_key)
        if key not in name_set:
            warnings.append("deps_json 中存在未知补丁键: %s" % raw_key)
            continue
        if isinstance(raw_vals, str):
            vals = [raw_vals]
        elif isinstance(raw_vals, list):
            vals = raw_vals
        else:
            return (
                {
                    "schema_version": SCHEMA_VERSION,
                    "tool": TOOL_NAME,
                    "error": {
                        "code": "DEPS_JSON_INVALID",
                        "message": "补丁 %s 的依赖必须是字符串数组" % raw_key,
                    },
                },
                2,
            )
        for v in vals:
            dep = normalize_patch_name(v)
            if dep not in name_set:
                warnings.append("补丁 %s 声明了未知依赖: %s" % (key, v))
                continue
            deps[key].add(dep)
    for p in patches:
        p["dependencies"] = sorted(deps[p["name"]])

    topo, cycle_error = detect_cycle_and_topo(names, deps)
    waves: List[List[str]] = []
    if cycle_error is None:
        waves, wave_of = assign_waves(names, topo, deps, write_sets)
        for p in patches:
            p["wave"] = wave_of[p["name"]]

    # 共享文件碰撞矩阵
    file_to_patches: Dict[str, Set[str]] = {}
    for p in patches:
        for f in p["files"]:
            file_to_patches.setdefault(f, set()).add(p["name"])
    shared_files: List[Dict[str, Any]] = []
    for f, ps in file_to_patches.items():
        if len(ps) >= 2:
            n = len(ps)
            shared_files.append(
                {
                    "file": f,
                    "patch_count": n,
                    "conflict_degree": n * (n - 1) // 2,
                    "patches": sorted(ps),
                }
            )
    shared_files.sort(key=lambda item: (-item["conflict_degree"], -item["patch_count"], item["file"]))

    redline_violations = sorted(
        redline_bucket.values(), key=lambda r: (r["patch"], r["rule"], r["file"])
    )

    # 自检：同波次写集两两零交集、依赖严格跨波次
    wave_self_check_ok = True
    if cycle_error is None:
        for w in waves:
            for i in range(len(w)):
                for j in range(i + 1, len(w)):
                    if write_sets[w[i]] & write_sets[w[j]]:
                        wave_self_check_ok = False
        pos = {name: idx for idx, w in enumerate(waves) for name in w}
        for p in names:
            for d in deps[p]:
                if pos.get(d, 10 ** 9) >= pos.get(p, -1):
                    wave_self_check_ok = False

    duration_ms = int(round((time.perf_counter() - started) * 1000))
    ok = cycle_error is None and not redline_violations and wave_self_check_ok
    exit_code = 0 if ok else 1

    report: Dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL_NAME,
        "duration_ms": duration_ms,
        "summary": {
            "patch_dir": str(patch_dir),
            "pattern": pattern,
            "patch_count": len(patches),
            "file_count": len(file_to_patches),
            "shared_file_count": len(shared_files),
            "max_conflict_degree": max((s["conflict_degree"] for s in shared_files), default=0),
            "wave_count": len(waves),
            "redline_violation_count": len(redline_violations),
            "cycle_detected": cycle_error is not None,
            "wave_self_check_ok": wave_self_check_ok,
            "total_added_lines": sum(p["added_lines"] for p in patches),
            "total_deleted_lines": sum(p["deleted_lines"] for p in patches),
            "total_bytes": sum(p["bytes"] for p in patches),
            "ok": ok,
        },
        "patches": patches,
        "waves": waves,
        "shared_files": shared_files,
        "redline_violations": redline_violations,
        "cycle_error": cycle_error,
        "warnings": warnings,
        "applicability": APPLICABILITY,
        "invalidation_conditions": INVALIDATION_CONDITIONS,
    }
    return report, exit_code


def main(argv: Optional[List[str]] = None) -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    parser = argparse.ArgumentParser(
        description="R20 只读多补丁波次编排与写集碰撞检测（无第三方依赖、零副作用）"
    )
    parser.add_argument("--patch-dir", required=True, help="补丁所在目录")
    parser.add_argument("--pattern", default=DEFAULT_PATTERN, help="补丁文件通配符，默认 r20-*.patch")
    parser.add_argument("--deps-json", default=None, help="可选依赖 JSON：{patchB: [patchA, ...]}")
    parser.add_argument("--json-out", default=None, help="可选 JSON 输出路径（UTF-8 无 BOM）")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 2

    report, exit_code = build_report(
        Path(args.patch_dir),
        args.pattern,
        Path(args.deps_json) if args.deps_json else None,
    )
    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.json_out:
        out_path = Path(args.json_out)
        if "error" not in report:
            try:
                if out_path.parent and not out_path.parent.exists():
                    out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_bytes(payload.encode("utf-8"))
            except OSError as exc:
                err = {
                    "schema_version": SCHEMA_VERSION,
                    "tool": TOOL_NAME,
                    "error": {"code": "JSON_OUT_WRITE_FAILED", "message": str(exc)},
                }
                sys.stdout.write(json.dumps(err, ensure_ascii=False, indent=2) + "\n")
                return 2
    sys.stdout.write(payload)
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
