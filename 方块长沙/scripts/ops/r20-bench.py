"""R20 同版配对性能对照与只读 Trace 分析工具 (WP-E).

来源:
  - 设计依据: 研究资料/artifacts/r20-85plus-polish-20261225/brain-tools-speedup.md (WP-E)
  - 事件契约: scripts/lib/r20_trace.py (WP-A) 产出的逐任务 JSONL 旁路事件

适用边界:
  1. 只读解析 WP-A 生成的逐任务 JSONL 旁路事件，计算多任务实际并发重叠时间线、
     区间并集去重后的真实墙钟耗时 (merged_wall_ns)、未归因耗时 (unattributed_ns)、
     关键尾链以及完整成功性校验。
  2. 在同机同版 dist 条件下，以严格交替 AB / BA 顺序在独立输出目录中运行
     --baseline 与 --candidate（默认调用 scripts/fast-gate.py），统计配对墙钟降幅
     中位数（目标 >= 30%）及更快对数占比（目标 >= 4/5 对）。

失效条件:
  1. 任意轮次发生非零退出、超时、输出缺失，或任一 JSONL trace 存在缺失 root end、
     result != "ok"、未闭合 open span、畸形 JSON 行时，整批基准立即标为不可计成功
     (valid_for_speedup=False, meets_target=False)，严禁筛样或剔除失败轮次。
  2. baseline 与 candidate 的 dist/build-info.json 摘要不一致（未启用 --allow-cross-build）
     或测试期间存在外部高负载争用时，同版对比结论失效。
  3. 被测脚本未产出 WP-A JSONL 时，仅统计外部子进程墙钟与退出码，无法拆分内部重叠与
     未归因耗时。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any


def merge_intervals(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """合并闭开时间区间 [start_ns, end_ns]，用于并发重叠扣重。"""
    valid = sorted((s, e) for s, e in intervals if e > s)
    if not valid:
        return []
    merged: list[tuple[int, int]] = [valid[0]]
    for start, end in valid[1:]:
        prev_start, prev_end = merged[-1]
        if start <= prev_end:
            if end > prev_end:
                merged[-1] = (prev_start, end)
        else:
            merged.append((start, end))
    return merged


def _interval_sum(intervals: list[tuple[int, int]]) -> int:
    return sum(e - s for s, e in intervals if e > s)


def parse_trace_file(path: Path) -> dict[str, Any]:
    """纯只读解析单个 WP-A JSONL trace 文件，校验完整性与成功性。"""
    failure_reasons: list[str] = []
    malformed_lines: list[int] = []
    starts: dict[str, dict[str, Any]] = {}
    ends: dict[str, dict[str, Any]] = {}
    duplicate_starts: list[str] = []
    duplicate_ends: list[str] = []
    orphan_ends: list[str] = []
    unknown_events: list[str] = []
    event_count = 0

    try:
        raw_lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        return {
            "path": str(path),
            "ok": False,
            "incomplete": True,
            "event_count": 0,
            "failure_reasons": [f"read_error:{type(exc).__name__}"],
            "malformed_lines": [],
            "open_spans": [],
            "root_elapsed_ns": 0,
            "unattributed_ns": 0,
            "intervals_ns": [],
            "identity": {},
            "root_end_ns": None,
        }

    for lineno, raw in enumerate(raw_lines, start=1):
        stripped = raw.strip()
        if not stripped:
            continue
        try:
            obj = json.loads(stripped)
        except json.JSONDecodeError:
            malformed_lines.append(lineno)
            continue
        if not isinstance(obj, dict):
            malformed_lines.append(lineno)
            continue
        event_count += 1
        ev_type = obj.get("event")
        span_id = obj.get("span_id")
        if not isinstance(span_id, str) or not span_id:
            malformed_lines.append(lineno)
            continue
        if ev_type == "start":
            if span_id in starts:
                duplicate_starts.append(span_id)
            else:
                starts[span_id] = obj
        elif ev_type == "end":
            if span_id in ends:
                duplicate_ends.append(span_id)
            else:
                ends[span_id] = obj
            if span_id not in starts:
                orphan_ends.append(span_id)
        else:
            unknown_events.append(str(ev_type))

    if event_count == 0:
        failure_reasons.append("empty_trace")
    if malformed_lines:
        failure_reasons.append(f"malformed_lines:{len(malformed_lines)}")
    if duplicate_starts:
        failure_reasons.append(f"duplicate_starts:{len(duplicate_starts)}")
    if duplicate_ends:
        failure_reasons.append(f"duplicate_ends:{len(duplicate_ends)}")
    if orphan_ends:
        failure_reasons.append(f"orphan_ends:{len(orphan_ends)}")
    if unknown_events:
        failure_reasons.append(f"unknown_events:{len(unknown_events)}")

    open_spans = [sid for sid in starts if sid not in ends]
    if open_spans:
        failure_reasons.append(f"open_spans:{len(open_spans)}")

    root_starts = [ev for ev in starts.values() if ev.get("parent_id") is None]
    if len(root_starts) == 0:
        failure_reasons.append("missing_root")
    elif len(root_starts) > 1:
        failure_reasons.append(f"multiple_roots:{len(root_starts)}")

    root_start = root_starts[0] if len(root_starts) == 1 else None
    root_end = ends.get(root_start["span_id"]) if root_start is not None else None
    if root_start is not None and root_end is None:
        failure_reasons.append("missing_root_end")

    # 校验所有已闭合 span 的时间有效性及结果状态
    closed_intervals: list[tuple[int, int]] = []
    direct_child_intervals: list[tuple[int, int]] = []
    root_span_id = root_start["span_id"] if root_start is not None else None
    span_failures: list[str] = []
    invalid_timestamps = 0

    for sid, end_ev in ends.items():
        start_ev = starts.get(sid)
        if start_ev is None:
            continue
        s_ns = start_ev.get("start_ns")
        e_ns = end_ev.get("end_ns")
        if (
            not isinstance(s_ns, int)
            or isinstance(s_ns, bool)
            or not isinstance(e_ns, int)
            or isinstance(e_ns, bool)
            or e_ns < s_ns
        ):
            invalid_timestamps += 1
        else:
            if sid == root_span_id:
                closed_intervals.append((s_ns, e_ns))
            elif end_ev.get("parent_id") == root_span_id:
                direct_child_intervals.append((s_ns, e_ns))
            elif root_span_id is None:
                closed_intervals.append((s_ns, e_ns))

        res = end_ev.get("result")
        if res != "ok":
            span_failures.append(f"{end_ev.get('name', sid)}:{res}")

    if invalid_timestamps:
        failure_reasons.append(f"invalid_timestamps:{invalid_timestamps}")
    if span_failures:
        failure_reasons.append("span_not_ok:" + ",".join(span_failures[:5]))

    root_elapsed_ns = 0
    unattributed_ns = 0
    root_end_ns: int | None = None
    root_intervals: list[tuple[int, int]] = []

    if root_start is not None and root_end is not None:
        rs = root_start.get("start_ns")
        re = root_end.get("end_ns")
        if isinstance(rs, int) and not isinstance(rs, bool) and isinstance(re, int) and not isinstance(re, bool) and re >= rs:
            root_elapsed_ns = re - rs
            root_end_ns = re
            root_intervals = [(rs, re)]
            merged_children = merge_intervals(direct_child_intervals)
            computed_unattr = max(0, root_elapsed_ns - _interval_sum(merged_children))
            ev_unattr = root_end.get("unattributed_ns")
            if isinstance(ev_unattr, int) and not isinstance(ev_unattr, bool) and ev_unattr >= 0:
                unattributed_ns = ev_unattr if not merged_children else computed_unattr
            else:
                unattributed_ns = computed_unattr
    else:
        # 未闭合时保留已闭合子区间供诊断时间线使用，但不视作成功
        root_intervals = merge_intervals(direct_child_intervals or closed_intervals)

    incomplete = bool(
        malformed_lines
        or open_spans
        or orphan_ends
        or len(root_starts) != 1
        or root_end is None
        or event_count == 0
        or invalid_timestamps > 0
    )
    ok = (not incomplete) and (not failure_reasons) and (root_end is not None and root_end.get("result") == "ok")

    identity_source = root_end or root_start or {}
    identity = {
        key: identity_source.get(key)
        for key in ("stage", "order", "device", "case", "run_id", "task_id", "generation")
        if identity_source.get(key) is not None
    }

    return {
        "path": str(path),
        "ok": ok,
        "incomplete": incomplete,
        "event_count": event_count,
        "failure_reasons": failure_reasons,
        "malformed_lines": malformed_lines,
        "open_spans": open_spans,
        "root_elapsed_ns": root_elapsed_ns,
        "unattributed_ns": unattributed_ns,
        "intervals_ns": root_intervals,
        "identity": identity,
        "root_end_ns": root_end_ns,
    }


def collect_trace_files(paths: list[Path]) -> list[Path]:
    """收集给定文件或目录中的所有 .jsonl 文件（稳定排序）。"""
    found: list[Path] = []
    seen: set[Path] = set()
    for target in paths:
        if not target.exists():
            continue
        if target.is_file():
            resolved = target.resolve()
            if resolved not in seen:
                seen.add(resolved)
                found.append(resolved)
        elif target.is_dir():
            for child in sorted(target.rglob("*.jsonl")):
                resolved = child.resolve()
                if resolved not in seen:
                    seen.add(resolved)
                    found.append(resolved)
    return found


def analyze_trace_paths(paths: list[Path]) -> dict[str, Any]:
    """只读聚合分析多条 WP-A trace，计算重叠扣重时间线与未归因耗时。"""
    files = collect_trace_files(paths)
    traces = [parse_trace_file(p) for p in files]

    all_intervals: list[tuple[int, int]] = []
    sum_task_elapsed_ns = 0
    total_unattributed_ns = 0
    last_task: dict[str, Any] | None = None
    max_end_ns = -1

    for tr in traces:
        all_intervals.extend(tr["intervals_ns"])
        sum_task_elapsed_ns += tr["root_elapsed_ns"]
        total_unattributed_ns += tr["unattributed_ns"]
        end_ns = tr["root_end_ns"]
        if end_ns is not None and end_ns > max_end_ns:
            max_end_ns = end_ns
            last_task = {
                "path": tr["path"],
                "identity": tr["identity"],
                "end_ns": end_ns,
                "elapsed_ns": tr["root_elapsed_ns"],
                "ok": tr["ok"],
            }

    merged = merge_intervals(all_intervals)
    merged_wall_ns = _interval_sum(merged)
    total_span_ns = (merged[-1][1] - merged[0][0]) if merged else 0
    overlap_dedup_ns = max(0, sum_task_elapsed_ns - merged_wall_ns)
    global_idle_gap_ns = max(0, total_span_ns - merged_wall_ns)

    ok_traces = sum(1 for tr in traces if tr["ok"])
    incomplete_traces = sum(1 for tr in traces if tr["incomplete"])
    failed_traces = len(traces) - ok_traces
    all_ok = len(traces) > 0 and failed_traces == 0 and incomplete_traces == 0

    return {
        "total_traces": len(traces),
        "ok_traces": ok_traces,
        "failed_traces": failed_traces,
        "incomplete_traces": incomplete_traces,
        "all_ok": all_ok,
        "sum_task_elapsed_ns": sum_task_elapsed_ns,
        "merged_wall_ns": merged_wall_ns,
        "total_span_ns": total_span_ns,
        "overlap_dedup_ns": overlap_dedup_ns,
        "global_idle_gap_ns": global_idle_gap_ns,
        "total_unattributed_ns": total_unattributed_ns,
        "concurrency_ratio": round(sum_task_elapsed_ns / merged_wall_ns, 4) if merged_wall_ns > 0 else 0.0,
        "last_finishing_task": last_task,
        "traces": traces,
    }


def read_dist_digest(repo_or_dist: Path) -> dict[str, Any]:
    """读取 dist/build-info.json 摘要，用于同版核对。"""
    candidate = repo_or_dist / "build-info.json" if (repo_or_dist / "build-info.json").is_file() else repo_or_dist / "dist" / "build-info.json"
    if not candidate.is_file():
        return {
            "present": False,
            "valid_json": False,
            "error": "missing",
            "path": str(candidate),
            "sha256": None,
            "version": None,
            "commit": None,
        }
    try:
        raw = candidate.read_bytes()
    except OSError as exc:
        return {
            "present": True,
            "valid_json": False,
            "error": f"read_error:{type(exc).__name__}:{exc}",
            "path": str(candidate),
            "sha256": None,
            "version": None,
            "commit": None,
        }
    sha = hashlib.sha256(raw).hexdigest()
    try:
        info = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        return {
            "present": True,
            "valid_json": False,
            "error": f"{type(exc).__name__}:{exc}",
            "path": str(candidate),
            "sha256": sha,
            "version": None,
            "commit": None,
        }
    if not isinstance(info, dict):
        return {
            "present": True,
            "valid_json": False,
            "error": "build-info.json must be a JSON object",
            "path": str(candidate),
            "sha256": sha,
            "version": None,
            "commit": None,
        }
    return {
        "present": True,
        "valid_json": True,
        "error": None,
        "path": str(candidate),
        "sha256": sha,
        "version": info.get("productVersion") or info.get("version"),
        "commit": info.get("commit"),
    }


def compute_paired_stats(pair_results: list[dict[str, Any]]) -> dict[str, Any]:
    """统计 AB/BA 配对基准结果，严格执行反假阳性红线（任一失败即不可计成功）。"""
    enriched_pairs: list[dict[str, Any]] = []
    failed_pairs: list[int] = []
    reductions: list[float] = []
    faster_pairs = 0

    for item in pair_results:
        pair_index = item["pair"]
        base = item["baseline"]
        cand = item["candidate"]
        base_ok = bool(base.get("ok"))
        cand_ok = bool(cand.get("ok"))
        pair_ok = base_ok and cand_ok
        base_wall = int(base["wall_ns"])
        cand_wall = int(cand["wall_ns"])

        reduction: float | None = None
        if base_wall > 0:
            reduction = (base_wall - cand_wall) / base_wall
            reductions.append(reduction)

        faster = pair_ok and (cand_wall < base_wall)
        if faster:
            faster_pairs += 1
        if not pair_ok:
            failed_pairs.append(pair_index)

        enriched_pairs.append({
            "pair": pair_index,
            "order": item["order"],
            "pair_ok": pair_ok,
            "faster": faster,
            "reduction": reduction,
            "baseline": base,
            "candidate": cand,
        })

    total = len(enriched_pairs)
    all_pairs_succeeded = total > 0 and len(failed_pairs) == 0
    raw_median_reduction = statistics.median(reductions) if reductions else None
    required_faster_pairs = math.ceil(total * 4 / 5) if total > 0 else 0
    faster_target_met = total > 0 and (faster_pairs * 5 >= total * 4)
    reduction_target_met = raw_median_reduction is not None and raw_median_reduction >= 0.30
    meets_target = bool(all_pairs_succeeded and faster_target_met and reduction_target_met)

    if not all_pairs_succeeded:
        status = "FAILED_RUNS"
    elif meets_target:
        status = "PASS"
    else:
        status = "BELOW_TARGET"

    return {
        "status": status,
        "valid_for_speedup": all_pairs_succeeded,
        "meets_target": meets_target,
        "pairs_total": total,
        "pairs_passed": total - len(failed_pairs),
        "pairs_failed": len(failed_pairs),
        "failed_pair_indices": failed_pairs,
        "faster_pairs": faster_pairs,
        "required_faster_pairs": required_faster_pairs,
        "median_reduction": raw_median_reduction if all_pairs_succeeded else None,
        "raw_median_reduction_including_failures": raw_median_reduction,
        "target_median_reduction": 0.30,
        "pairs": enriched_pairs,
    }


def _build_round_command(
    repo_dir: Path,
    round_out_dir: Path,
    workers: int,
    profile: str,
    dist_dir: Path | None,
    side: str,
    pair_idx: int,
    command_template: str | None,
) -> list[str] | str:
    if command_template:
        return command_template.format(
            repo=str(repo_dir),
            workers=workers,
            profile=profile,
            out_dir=str(round_out_dir),
            dist=str(dist_dir) if dist_dir else "",
            side=side,
            pair=pair_idx,
            python=sys.executable,
        )
    cmd = [
        sys.executable,
        "-B",
        str(repo_dir / "scripts" / "fast-gate.py"),
        "--profile",
        profile,
        "--workers",
        str(workers),
        "--out-dir",
        str(round_out_dir),
    ]
    if dist_dir is not None:
        cmd.extend(["--dist", str(dist_dir)])
    return cmd


def _decode_tail(data: str | bytes | None) -> str:
    if data is None:
        return ""
    if isinstance(data, bytes):
        text = data.decode("utf-8", errors="replace")
    else:
        text = data
    return text[-1000:] if text else ""


def _run_single_round(
    side: str,
    repo_dir: Path,
    pair_idx: int,
    order_pos: int,
    pair_dir: Path,
    workers: int,
    profile: str,
    dist_dir: Path | None,
    command_template: str | None,
    round_timeout_s: float = 1800.0,
    require_trace: bool = True,
) -> dict[str, Any]:
    round_out_dir = pair_dir / f"{order_pos}-{side}"
    round_out_dir.mkdir(parents=True, exist_ok=True)
    cmd = _build_round_command(
        repo_dir=repo_dir,
        round_out_dir=round_out_dir,
        workers=workers,
        profile=profile,
        dist_dir=dist_dir,
        side=side,
        pair_idx=pair_idx,
        command_template=command_template,
    )
    use_shell = isinstance(cmd, str)
    start_ns = time.monotonic_ns()
    timed_out = False
    returncode: int | None
    stdout_tail = ""
    stderr_tail = ""
    failure_reasons: list[str] = []

    try:
        proc = subprocess.run(
            cmd,
            cwd=str(repo_dir),
            shell=use_shell,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=round_timeout_s,
        )
        returncode = proc.returncode
        stdout_tail = _decode_tail(proc.stdout)
        stderr_tail = _decode_tail(proc.stderr)
    except subprocess.TimeoutExpired as exc:
        timed_out = True
        returncode = None
        stdout_tail = _decode_tail(exc.stdout)
        stderr_tail = _decode_tail(exc.stderr)
        timeout_label = int(round_timeout_s) if float(round_timeout_s).is_integer() else round_timeout_s
        failure_reasons.append(f"timeout:{timeout_label}s")

    wall_ns = max(0, time.monotonic_ns() - start_ns)

    diag_sibling = round_out_dir.with_name(round_out_dir.name + ".diagnostics")
    trace_roots = [p for p in (round_out_dir, diag_sibling) if p.exists()]
    trace_files = collect_trace_files(trace_roots)
    trace_summary = analyze_trace_paths(trace_files) if trace_files else None

    if not timed_out and returncode != 0:
        failure_reasons.append(f"exit_code:{returncode}")
    if trace_summary is None:
        if require_trace:
            failure_reasons.append("missing_trace")
    elif not trace_summary["all_ok"]:
        failure_reasons.append(
            f"trace_failures:{trace_summary['failed_traces']}/incomplete:{trace_summary['incomplete_traces']}"
        )

    ok = (
        (not timed_out)
        and (returncode == 0)
        and (trace_summary["all_ok"] if trace_summary is not None else not require_trace)
    )

    return {
        "side": side,
        "repo": str(repo_dir),
        "out_dir": str(round_out_dir),
        "returncode": returncode,
        "timed_out": timed_out,
        "ok": ok,
        "failure_reasons": failure_reasons,
        "wall_ns": wall_ns,
        "wall_s": round(wall_ns / 1_000_000_000, 6),
        "trace_summary": trace_summary,
        "stdout_tail": stdout_tail,
        "stderr_tail": stderr_tail,
    }


def run_paired_benchmark(
    baseline_dir: Path,
    candidate_dir: Path,
    pairs: int,
    workers: int,
    profile: str,
    out_dir: Path,
    dist_dir: Path | None = None,
    command_template: str | None = None,
    allow_cross_build: bool = False,
    round_timeout_s: float = 1800.0,
    require_trace: bool = True,
) -> dict[str, Any]:
    """执行交替 AB/BA 配对基准并汇总结果。"""
    if pairs < 1:
        raise ValueError("--pairs must be >= 1")
    if workers < 1:
        raise ValueError("--workers must be >= 1")
    if round_timeout_s <= 0:
        raise ValueError("--round-timeout-s must be > 0")

    out_dir.mkdir(parents=True, exist_ok=True)

    base_dist = read_dist_digest(dist_dir or baseline_dir)
    cand_dist = read_dist_digest(dist_dir or candidate_dir)
    build_mismatch = (
        not base_dist["present"]
        or not cand_dist["present"]
        or not base_dist["valid_json"]
        or not cand_dist["valid_json"]
        or base_dist["sha256"] != cand_dist["sha256"]
    )
    if build_mismatch and not allow_cross_build:
        raise ValueError(
            "baseline and candidate dist/build-info.json missing, invalid, or digests differ; "
            "use shared --dist or pass --allow-cross-build for diagnostic runs"
        )

    raw_pairs: list[dict[str, Any]] = []
    for pair_idx in range(1, pairs + 1):
        pair_dir = out_dir / f"pair-{pair_idx:02d}"
        pair_dir.mkdir(parents=True, exist_ok=True)
        if pair_idx % 2 == 1:
            order = "AB"
            schedule = [("baseline", baseline_dir), ("candidate", candidate_dir)]
        else:
            order = "BA"
            schedule = [("candidate", candidate_dir), ("baseline", baseline_dir)]

        results_by_side: dict[str, dict[str, Any]] = {}
        for pos, (side, repo) in enumerate(schedule, start=1):
            results_by_side[side] = _run_single_round(
                side=side,
                repo_dir=repo,
                pair_idx=pair_idx,
                order_pos=pos,
                pair_dir=pair_dir,
                workers=workers,
                profile=profile,
                dist_dir=dist_dir,
                command_template=command_template,
                round_timeout_s=round_timeout_s,
                require_trace=require_trace,
            )

        raw_pairs.append({
            "pair": pair_idx,
            "order": order,
            "baseline": results_by_side["baseline"],
            "candidate": results_by_side["candidate"],
        })

    stats = compute_paired_stats(raw_pairs)
    return {
        "mode": "paired_benchmark",
        "out_dir": str(out_dir),
        "workers": workers,
        "profile": profile,
        "dist_check": {
            "shared_dist": str(dist_dir) if dist_dir else None,
            "baseline": base_dist,
            "candidate": cand_dist,
            "build_mismatch": build_mismatch,
            "allow_cross_build": allow_cross_build,
        },
        **stats,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="R20 同版配对性能对照与 WP-A 只读 Trace 分析工具 (WP-E)"
    )
    parser.add_argument("--baseline", type=Path, help="基线工作树路径")
    parser.add_argument("--candidate", type=Path, help="候选工作树路径")
    parser.add_argument("--pairs", type=int, default=5, help="AB/BA 配对数 (默认 5)")
    parser.add_argument("--workers", type=int, default=3, help="并发 worker 数 (默认 3)")
    parser.add_argument("--profile", default="r17", help="fast-gate profile (默认 r17)")
    parser.add_argument("--dist", type=Path, default=None, help="共享只读 dist 目录")
    parser.add_argument("--out-dir", type=Path, default=None, help="基准输出根目录")
    parser.add_argument("--command-template", default=None, help="自定义执行命令模板")
    parser.add_argument("--allow-cross-build", action="store_true", help="允许跨 build-info 摘要仅作诊断")
    parser.add_argument("--round-timeout-s", type=float, default=1800.0, help="单轮子进程超时秒数 (默认 1800)")
    parser.add_argument("--allow-missing-trace", action="store_true", help="允许自定义冒烟模板缺失 WP-A trace（默认 fail-closed）")
    parser.add_argument("--analyze", nargs="+", type=Path, default=None, help="只读分析一个或多个 JSONL 文件或目录")
    parser.add_argument("--summary-out", type=Path, default=None, help="写出 JSON 报告路径")
    parser.add_argument("--json", action="store_true", help="以 JSON 格式输出汇总")
    return parser.parse_args(argv)


def _format_human_summary(report: dict[str, Any]) -> str:
    if report.get("mode") == "trace_analysis":
        return (
            f"[r20-bench:analyze] traces={report['total_traces']} ok={report['ok_traces']} "
            f"failed={report['failed_traces']} incomplete={report['incomplete_traces']} "
            f"all_ok={report['all_ok']} sum_elapsed_ms={report['sum_task_elapsed_ns'] / 1e6:.3f} "
            f"merged_wall_ms={report['merged_wall_ns'] / 1e6:.3f} "
            f"overlap_dedup_ms={report['overlap_dedup_ns'] / 1e6:.3f} "
            f"unattributed_ms={report['total_unattributed_ns'] / 1e6:.3f}"
        )
    med = report.get("median_reduction")
    med_str = f"{med * 100:.2f}%" if isinstance(med, (int, float)) else "N/A"
    return (
        f"[r20-bench:paired] status={report['status']} valid={report['valid_for_speedup']} "
        f"meets_target={report['meets_target']} pairs={report['pairs_passed']}/{report['pairs_total']} "
        f"faster={report['faster_pairs']}/{report['pairs_total']} median_reduction={med_str}"
    )


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    try:
        if args.analyze:
            report = {
                "mode": "trace_analysis",
                **analyze_trace_paths([p.resolve() for p in args.analyze]),
            }
            exit_code = 0 if report["all_ok"] else 1
        else:
            if args.baseline is None or args.candidate is None:
                print("error: --baseline and --candidate are required unless --analyze is used", file=sys.stderr)
                return 3
            out_dir = (
                args.out_dir.resolve()
                if args.out_dir is not None
                else Path(tempfile.mkdtemp(prefix="r20-bench-"))
            )
            report = run_paired_benchmark(
                baseline_dir=args.baseline.resolve(),
                candidate_dir=args.candidate.resolve(),
                pairs=args.pairs,
                workers=args.workers,
                profile=args.profile,
                out_dir=out_dir,
                dist_dir=args.dist.resolve() if args.dist is not None else None,
                command_template=args.command_template,
                allow_cross_build=args.allow_cross_build,
                round_timeout_s=args.round_timeout_s,
                require_trace=not args.allow_missing_trace,
            )
            if report["status"] == "PASS":
                exit_code = 0
            elif report["status"] == "BELOW_TARGET":
                exit_code = 2
            else:
                exit_code = 1

        if args.summary_out is not None:
            args.summary_out.parent.mkdir(parents=True, exist_ok=True)
            args.summary_out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except (ValueError, OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 3

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(_format_human_summary(report))
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
