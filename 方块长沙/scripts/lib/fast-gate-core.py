#!/usr/bin/env python3
"""
Shared real-device fast-gate foundation for 方块长沙.

Centralizes:
- BudgetClock(soft_s=115.0, hard_s=120.0) & WatchdogGuard (process-tree kill on timeout)
- compute_dist_digest(dist_dir) (100% aligned with scripts/r12-real-walk.py)
- compute_route_digest(dist_dir) (100% aligned with scripts/r14-fast-gate.py)
- verify_freeze_window(repo_root, dist_dir, started_at_epoch)
- evaluate_stage_gate(stages, required_keys, partial_only=None)
- build_final_report(...) (persists dist_digest & route_digest at top level and stages["dist_integrity"])
- launch_hardware_edge_d3d11(playwright) (headless=True, ANGLE D3D11)
- attach_error_listeners(page, bucket, label)
- evaluate_gpu_renderer(info) (rejects SwiftShader / Software)

CLI:
  python scripts/lib/fast-gate-core.py --self-test
  python scripts/lib/fast-gate-core.py --audit-report <report.json> --dist <dist> --profile <id>
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
from html.parser import HTMLParser
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

SOFT_BUDGET_S = 115.0
HARD_BUDGET_S = 120.0

EDGE_LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=d3d11",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
]

RUNTIME_EXTS = frozenset({".js", ".mjs", ".cjs", ".css"})
REQUIRED_DIST_TOP_FILES = ("index.html", "styles.css", "build-info.json")
DEFAULT_PROFILES_PATH = Path(__file__).resolve().with_name("fast-gate-profiles.json")
RESERVED_REPORT_KEYS = frozenset({
    "all_passed",
    "passed",
    "partial_run",
    "partial_only",
    "missing_keys",
    "failed_keys",
    "stages",
    "stage_summary",
    "dist_digest",
    "route_digest",
    "digest_errors",
    "runtime_errors",
    "started_at",
    "finished_at",
    "elapsed_s",
    "profile",
})
SOFTWARE_RENDERER_MARKERS = (
    "swiftshader",
    "llvmpipe",
    "softpipe",
    "software",
    "microsoft basic render driver",
    "mesa offscreen",
)


class BudgetClock:
    """Monotonic wall-clock supervisor enforcing soft wrap-up and hard limit."""

    def __init__(self, soft_s: float = SOFT_BUDGET_S, hard_s: float = HARD_BUDGET_S) -> None:
        self.soft_s = float(soft_s)
        self.hard_s = float(hard_s)
        self.start = time.monotonic()

    def elapsed_s(self) -> float:
        return time.monotonic() - self.start

    def remaining_s(self, use_hard: bool = False) -> float:
        limit = self.hard_s if use_hard else self.soft_s
        return max(0.0, limit - self.elapsed_s())

    def remaining_ms(self, cap_ms: int = 30_000, floor_ms: int = 250) -> int:
        rem = int(self.remaining_s(use_hard=False) * 1000.0)
        return max(floor_ms, min(cap_ms, rem))

    def is_wrap_up(self) -> bool:
        return self.elapsed_s() >= self.soft_s

    def check(self, stage: str) -> None:
        elapsed = self.elapsed_s()
        if elapsed > self.hard_s:
            raise TimeoutError(
                f"Hard budget {self.hard_s:.1f}s exceeded at stage '{stage}' (elapsed={elapsed:.2f}s)"
            )
        if elapsed > self.soft_s:
            raise TimeoutError(
                f"Soft wrap-up budget {self.soft_s:.1f}s reached at stage '{stage}' (elapsed={elapsed:.2f}s)"
            )


def kill_process_tree(pid: int) -> None:
    """Best-effort hard termination of a process tree on timeout."""
    if pid <= 0:
        return
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
            )
        else:
            os.killpg(os.getpgid(pid), signal.SIGKILL)
    except Exception:
        try:
            os.kill(pid, signal.SIGTERM)
        except Exception:
            pass


class WatchdogGuard:
    """Background watchdog that kills a target process tree when hard_s elapses."""

    def __init__(self, hard_s: float = HARD_BUDGET_S, target_pid: int | None = None) -> None:
        self.hard_s = float(hard_s)
        self.target_pid = target_pid if target_pid is not None else os.getpid()
        self.triggered = False
        self._cancel = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> "WatchdogGuard":
        if self._thread is not None:
            return self

        def _watch() -> None:
            if self._cancel.wait(self.hard_s):
                return
            self.triggered = True
            kill_process_tree(self.target_pid)

        self._thread = threading.Thread(target=_watch, daemon=True, name="fast-gate-watchdog")
        self._thread.start()
        return self

    def stop(self) -> None:
        self._cancel.set()
        if self._thread is not None:
            self._thread.join(timeout=1.0)
            self._thread = None

    def __enter__(self) -> "WatchdogGuard":
        return self.start()

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.stop()


def compute_dist_digest(dist_dir: Path | str) -> dict[str, Any]:
    """Compute SHA-256 digest of runtime dist files (100% aligned with r12-real-walk.py)."""
    dist_path = Path(dist_dir)
    entries: list[dict[str, str]] = []
    target_map: dict[str, Path] = {}
    for rel in REQUIRED_DIST_TOP_FILES:
        p = dist_path / rel
        if p.is_file():
            target_map[p.relative_to(dist_path).as_posix()] = p
    for subdir in ("src", "assets"):
        sub_path = dist_path / subdir
        if sub_path.is_dir():
            for p in sub_path.rglob("*"):
                if p.is_file() and p.suffix.lower() in RUNTIME_EXTS:
                    target_map[p.relative_to(dist_path).as_posix()] = p
    h_all = hashlib.sha256()
    for rel_name in sorted(target_map):
        p = target_map[rel_name]
        file_hash = hashlib.sha256(p.read_bytes()).hexdigest()
        entries.append({"file": rel_name, "sha256": file_hash})
        h_all.update(f"{rel_name}:{file_hash}\n".encode("utf-8"))
    return {
        "combined_sha256": h_all.hexdigest(),
        "file_count": len(entries),
        "files": entries,
    }


def compute_route_digest(dist_dir: Path | str) -> dict[str, Any]:
    """Compute SHA-256 digest of route/data JSON files (100% aligned with r14-fast-gate.py)."""
    dist_path = Path(dist_dir)
    entries: list[dict[str, str]] = []
    if dist_path.is_dir():
        for p in sorted(dist_path.rglob("*.json")):
            rel = p.relative_to(dist_path).as_posix()
            if rel == "build-info.json":
                continue
            file_hash = hashlib.sha256(p.read_bytes()).hexdigest()
            entries.append({"file": rel, "sha256": file_hash})
    h_all = hashlib.sha256()
    for e in entries:
        h_all.update(f"{e['file']}:{e['sha256']}\n".encode("utf-8"))
    return {
        "combined_sha256": h_all.hexdigest(),
        "file_count": len(entries),
        "files": entries,
    }


def _latest_mtime_in_dir(root: Path) -> tuple[float, str]:
    latest = 0.0
    latest_path = ""
    if not root.exists():
        return latest, latest_path
    for p in root.rglob("*"):
        if not p.is_file():
            continue
        try:
            st = p.stat()
        except OSError:
            continue
        if st.st_mtime > latest:
            latest = st.st_mtime
            latest_path = str(p)
    return latest, latest_path


def verify_freeze_window(
    repo_root: Path | str,
    dist_dir: Path | str,
    started_at_epoch: float,
) -> dict[str, Any]:
    """Verify source/scripts/dist were not modified at or after gate start time."""
    repo_path = Path(repo_root)
    dist_path = Path(dist_dir)
    targets = (
        ("src", repo_path / "src"),
        ("scripts", repo_path / "scripts"),
        ("dist", dist_path),
    )
    offenders: list[dict[str, Any]] = []
    latest_seen = 0.0
    latest_file = ""
    for label, path in targets:
        mtime, fpath = _latest_mtime_in_dir(path)
        if mtime > latest_seen:
            latest_seen = mtime
            latest_file = fpath
        if mtime >= started_at_epoch:
            offenders.append(
                {
                    "scope": label,
                    "file": fpath,
                    "mtime": mtime,
                    "started_at_epoch": started_at_epoch,
                }
            )
    return {
        "passed": len(offenders) == 0,
        "started_at_epoch": started_at_epoch,
        "latest_mtime": latest_seen,
        "latest_file": latest_file,
        "offenders": offenders,
    }


def _digest_summary(digest: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(digest, dict):
        return None
    sha = digest.get("combined_sha256")
    if not isinstance(sha, str) or not sha:
        return None
    return {
        "combined_sha256": sha,
        "file_count": int(digest.get("file_count") or 0),
    }


def evaluate_stage_gate(
    stages: dict[str, Any],
    required_keys: tuple[str, ...] | list[str],
    partial_only: list[str] | tuple[str, ...] | set[str] | None = None,
) -> dict[str, Any]:
    """Anti-false-positive gate evaluator.

    - If partial_only is non-empty, forces partial_run=True and all_passed=False.
    - Any missing required key or stage.passed is not True forces all_passed=False.
    """
    partial_list = list(dict.fromkeys(str(x) for x in (partial_only or ()) if str(x)))
    is_partial = len(partial_list) > 0
    missing_keys: list[str] = []
    failed_keys: list[str] = []

    for key in required_keys:
        if key not in stages or not isinstance(stages[key], dict):
            missing_keys.append(key)
        elif stages[key].get("passed") is not True:
            failed_keys.append(key)

    all_passed = (not is_partial) and (len(missing_keys) == 0) and (len(failed_keys) == 0)
    return {
        "all_passed": all_passed,
        "partial_run": is_partial,
        "partial_only": partial_list,
        "missing_keys": missing_keys,
        "failed_keys": failed_keys,
    }


def build_final_report(
    stages: dict[str, Any],
    required_keys: tuple[str, ...] | list[str],
    dist_digest: dict[str, Any] | None,
    route_digest: dict[str, Any] | None,
    expected_dist_digest: str | None = None,
    partial_only: list[str] | tuple[str, ...] | set[str] | None = None,
    extra: dict[str, Any] | None = None,
    profile: str | None = None,
    runtime_errors: list[dict[str, Any]] | None = None,
    started_at: str | None = None,
    finished_at: str | None = None,
    elapsed_s: float | None = None,
) -> dict[str, Any]:
    """Build final gate report, persisting dist_digest & route_digest at top level and stages['dist_integrity']."""
    d_sum = _digest_summary(dist_digest)
    r_sum = _digest_summary(route_digest)
    errors: list[str] = []

    if d_sum is None:
        errors.append("missing dist_digest")
    elif expected_dist_digest and d_sum["combined_sha256"] != expected_dist_digest:
        errors.append(
            f"dist_digest mismatch: got {d_sum['combined_sha256']}, expected {expected_dist_digest}"
        )

    if r_sum is None:
        errors.append("missing route_digest")

    merged_stages: dict[str, Any] = dict(stages)
    existing_di = merged_stages.get("dist_integrity")
    di_stage = dict(existing_di) if isinstance(existing_di, dict) else {}
    di_passed = (d_sum is not None) and (
        not expected_dist_digest or (d_sum is not None and d_sum["combined_sha256"] == expected_dist_digest)
    )
    if existing_di is not None and existing_di.get("passed") is False:
        di_passed = False
    di_stage["passed"] = di_passed
    di_stage["dist_digest"] = d_sum
    di_stage["route_digest"] = r_sum
    if errors:
        di_stage["errors"] = list(di_stage.get("errors") or []) + errors
    merged_stages["dist_integrity"] = di_stage

    gate_eval = evaluate_stage_gate(merged_stages, required_keys, partial_only=partial_only)
    if errors:
        gate_eval["all_passed"] = False

    report: dict[str, Any] = {
        "all_passed": gate_eval["all_passed"],
        "partial_run": gate_eval["partial_run"],
        "partial_only": gate_eval["partial_only"],
        "missing_keys": gate_eval["missing_keys"],
        "failed_keys": gate_eval["failed_keys"],
        "dist_digest": d_sum,
        "route_digest": r_sum,
        "digest_errors": errors,
        "stages": merged_stages,
    }
    if profile is not None:
        report["profile"] = profile
    if runtime_errors is not None:
        report["runtime_errors"] = runtime_errors
    if started_at is not None:
        report["started_at"] = started_at
    if finished_at is not None:
        report["finished_at"] = finished_at
    if elapsed_s is not None:
        report["elapsed_s"] = elapsed_s
    if extra:
        if not isinstance(extra, dict):
            raise TypeError("extra must be a dict")
        overlap = sorted(set(extra.keys()) & RESERVED_REPORT_KEYS)
        if overlap:
            raise ValueError(
                f"extra cannot override reserved report keys: {', '.join(overlap)}"
            )
        report.update(extra)
    return report


class _InvalidGateJSON(ValueError):
    pass


def _read_gate_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (json.JSONDecodeError, ValueError) as exc:
        raise _InvalidGateJSON(str(exc)) from exc


def load_gate_profile(
    profile_id: str,
    profiles_path: Path | str | None = None,
) -> dict[str, Any]:
    """Load a repository-maintained gate profile definition from fast-gate-profiles.json."""
    path = Path(profiles_path) if profiles_path is not None else DEFAULT_PROFILES_PATH
    if not path.is_file():
        raise FileNotFoundError(f"profiles file not found: {path}")
    data = _read_gate_json(path)
    if not isinstance(data, dict) or not isinstance(data.get("profiles"), dict):
        raise ValueError(f"invalid profiles schema in {path}")
    profiles = data["profiles"]
    if profile_id not in profiles or not isinstance(profiles[profile_id], dict):
        raise KeyError(f"unknown profile: {profile_id}")
    return profiles[profile_id]


def _validate_digest_object(
    obj: Any,
    path: str,
    defects: list[dict[str, Any]],
) -> dict[str, Any] | None:
    if not isinstance(obj, dict):
        defects.append({
            "code": "MISSING_OR_INVALID_DIGEST",
            "path": path,
            "detail": f"expected object with combined_sha256 and file_count, got {type(obj).__name__}",
            "severity_exit": 2,
        })
        return None
    sha = obj.get("combined_sha256")
    fc = obj.get("file_count")
    if not isinstance(sha, str) or not sha.strip():
        defects.append({
            "code": "INVALID_DIGEST_SHA256",
            "path": f"{path}.combined_sha256",
            "detail": "combined_sha256 must be a non-empty string",
            "severity_exit": 2,
        })
        return None
    if not isinstance(fc, int) or isinstance(fc, bool) or fc < 0:
        defects.append({
            "code": "INVALID_DIGEST_FILE_COUNT",
            "path": f"{path}.file_count",
            "detail": "file_count must be a non-negative integer",
            "severity_exit": 2,
        })
        return None
    return {"combined_sha256": sha.strip(), "file_count": fc}


def _is_strict_bool(value: Any) -> bool:
    return type(value) is bool


def _is_strict_finite_number(value: Any) -> bool:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def _safe_repr(value: Any) -> str:
    try:
        return repr(value)
    except ValueError:
        return f"<{type(value).__name__}:unrepresentable>"


def _validate_food_order_evidence(
    stage_obj: dict[str, Any] | None,
    stage_key: str,
    defects: list[dict[str, Any]],
) -> None:
    """Fixed independent evidence recomputation for stage 'food_order' (aligned with r16.py:1288-1302).

    Boundary note: action_source is only a declaration inside the report sample;
    it must be cross-checked with WP-F and live real-device runs.
    Unmigrated stages must NOT claim to be independently recomputed.
    """
    base_path = f"$.stages.{stage_key}.sample"
    if not isinstance(stage_obj, dict):
        defects.append({
            "code": "NEEDS_RERUN",
            "path": f"$.stages.{stage_key}",
            "detail": f"stage '{stage_key}' missing object required for evidence recomputation",
            "severity_exit": 2,
        })
        return

    sample = stage_obj.get("sample")
    if not isinstance(sample, dict):
        defects.append({
            "code": "NEEDS_RERUN",
            "path": base_path,
            "detail": f"stage '{stage_key}' missing sample object (legacy report cannot satisfy strict evidence)",
            "severity_exit": 2,
        })
        return

    required_top_fields = (
        "balance_before",
        "balance_after",
        "far_check",
        "near_check",
        "dist_before_walk",
        "dist_after_walk",
        "auto_walk_started",
        "action_source",
    )
    missing_fields = [f for f in required_top_fields if f not in sample]
    if missing_fields:
        defects.append({
            "code": "NEEDS_RERUN",
            "path": base_path,
            "detail": f"stage '{stage_key}' missing required evidence fields: {', '.join(missing_fields)}",
            "severity_exit": 2,
        })
        return

    bal_before = sample.get("balance_before")
    bal_after = sample.get("balance_after")
    if not _is_strict_finite_number(bal_before):
        defects.append({
            "code": "EVIDENCE_TYPE_ERROR",
            "path": f"{base_path}.balance_before",
            "detail": f"balance_before must be a finite number (not bool/str), got {type(bal_before).__name__} ({_safe_repr(bal_before)})",
            "severity_exit": 2,
        })
    if not _is_strict_finite_number(bal_after):
        defects.append({
            "code": "EVIDENCE_TYPE_ERROR",
            "path": f"{base_path}.balance_after",
            "detail": f"balance_after must be a finite number (not bool/str), got {type(bal_after).__name__} ({_safe_repr(bal_after)})",
            "severity_exit": 2,
        })
    if _is_strict_finite_number(bal_before) and _is_strict_finite_number(bal_after):
        diff = bal_before - bal_after
        if bal_before != 8.0 or bal_after != 2.0 or abs(diff - 6.0) >= 1e-6:
            defects.append({
                "code": "EVIDENCE_CHECK_FAILED",
                "path": f"{base_path}.balance_after",
                "detail": f"expected balance 8 -> 2 (deducted 6), got {_safe_repr(bal_before)} -> {_safe_repr(bal_after)} (diff={_safe_repr(diff)})",
                "severity_exit": 1,
            })

    dist_before = sample.get("dist_before_walk")
    dist_after = sample.get("dist_after_walk")
    if not _is_strict_finite_number(dist_before):
        defects.append({
            "code": "EVIDENCE_TYPE_ERROR",
            "path": f"{base_path}.dist_before_walk",
            "detail": f"dist_before_walk must be a finite number (not bool/str), got {type(dist_before).__name__} ({_safe_repr(dist_before)})",
            "severity_exit": 2,
        })
    elif not (dist_before > 10.0):
        defects.append({
            "code": "EVIDENCE_CHECK_FAILED",
            "path": f"{base_path}.dist_before_walk",
            "detail": f"expected dist_before_walk > 10, got {_safe_repr(dist_before)}",
            "severity_exit": 1,
        })

    if not _is_strict_finite_number(dist_after):
        defects.append({
            "code": "EVIDENCE_TYPE_ERROR",
            "path": f"{base_path}.dist_after_walk",
            "detail": f"dist_after_walk must be a finite number (not bool/str), got {type(dist_after).__name__} ({_safe_repr(dist_after)})",
            "severity_exit": 2,
        })
    elif not (0.0 <= dist_after <= 10.0):
        defects.append({
            "code": "EVIDENCE_CHECK_FAILED",
            "path": f"{base_path}.dist_after_walk",
            "detail": f"expected 0 <= dist_after_walk <= 10, got {_safe_repr(dist_after)}",
            "severity_exit": 1,
        })

    auto_walk_started = sample.get("auto_walk_started")
    if not _is_strict_bool(auto_walk_started):
        defects.append({
            "code": "EVIDENCE_TYPE_ERROR",
            "path": f"{base_path}.auto_walk_started",
            "detail": f"auto_walk_started must be strict bool, got {type(auto_walk_started).__name__} ({_safe_repr(auto_walk_started)})",
            "severity_exit": 2,
        })
    elif auto_walk_started is not True:
        defects.append({
            "code": "EVIDENCE_CHECK_FAILED",
            "path": f"{base_path}.auto_walk_started",
            "detail": "expected auto_walk_started is True",
            "severity_exit": 1,
        })

    # Note: action_source is only a declaration; must be cross-checked with WP-F and live runs.
    action_source = sample.get("action_source")
    if not isinstance(action_source, str):
        defects.append({
            "code": "EVIDENCE_TYPE_ERROR",
            "path": f"{base_path}.action_source",
            "detail": f"action_source must be a string, got {type(action_source).__name__}",
            "severity_exit": 2,
        })
    elif action_source != "locator":
        defects.append({
            "code": "EVIDENCE_CHECK_FAILED",
            "path": f"{base_path}.action_source",
            "detail": f"expected action_source == 'locator', got {_safe_repr(action_source)}",
            "severity_exit": 1,
        })

    far_flags = ("buy_disabled", "has_far_reason", "has_guide_btn", "nav_clicked")
    near_flags = ("baba_selected", "buy_enabled")
    for name, fields in (("far_check", ("nav_target_id", *far_flags)), ("near_check", near_flags)):
        check = sample[name]
        if isinstance(check, dict):
            for field in fields:
                if field not in check:
                    defects.append({
                        "code": "NEEDS_RERUN",
                        "path": f"{base_path}.{name}.{field}",
                        "detail": f"missing required evidence field: {name}.{field}",
                        "severity_exit": 2,
                    })
                    return

    far_check = sample.get("far_check")
    if not isinstance(far_check, dict):
        defects.append({
            "code": "EVIDENCE_TYPE_ERROR",
            "path": f"{base_path}.far_check",
            "detail": f"far_check must be an object, got {type(far_check).__name__}",
            "severity_exit": 2,
        })
    else:
        nav_target_id = far_check.get("nav_target_id")
        if not isinstance(nav_target_id, str):
            defects.append({
                "code": "EVIDENCE_TYPE_ERROR",
                "path": f"{base_path}.far_check.nav_target_id",
                "detail": f"nav_target_id must be a string, got {type(nav_target_id).__name__}",
                "severity_exit": 2,
            })
        elif nav_target_id != "commerce:pozi-tofu":
            defects.append({
                "code": "EVIDENCE_CHECK_FAILED",
                "path": f"{base_path}.far_check.nav_target_id",
                "detail": f"expected nav_target_id == 'commerce:pozi-tofu', got {_safe_repr(nav_target_id)}",
                "severity_exit": 1,
            })
        for bool_field in far_flags:
            val = far_check.get(bool_field)
            if not _is_strict_bool(val):
                defects.append({
                    "code": "EVIDENCE_TYPE_ERROR",
                    "path": f"{base_path}.far_check.{bool_field}",
                    "detail": f"{bool_field} must be strict bool, got {type(val).__name__} ({_safe_repr(val)})",
                    "severity_exit": 2,
                })
            elif val is not True:
                defects.append({
                    "code": "EVIDENCE_CHECK_FAILED",
                    "path": f"{base_path}.far_check.{bool_field}",
                    "detail": f"expected far_check.{bool_field} is True, got {_safe_repr(val)}",
                    "severity_exit": 1,
                })

    near_check = sample.get("near_check")
    if not isinstance(near_check, dict):
        defects.append({
            "code": "EVIDENCE_TYPE_ERROR",
            "path": f"{base_path}.near_check",
            "detail": f"near_check must be an object, got {type(near_check).__name__}",
            "severity_exit": 2,
        })
    else:
        for bool_field in near_flags:
            val = near_check.get(bool_field)
            if not _is_strict_bool(val):
                defects.append({
                    "code": "EVIDENCE_TYPE_ERROR",
                    "path": f"{base_path}.near_check.{bool_field}",
                    "detail": f"{bool_field} must be strict bool, got {type(val).__name__} ({_safe_repr(val)})",
                    "severity_exit": 2,
                })
            elif val is not True:
                defects.append({
                    "code": "EVIDENCE_CHECK_FAILED",
                    "path": f"{base_path}.near_check.{bool_field}",
                    "detail": f"expected near_check.{bool_field} is True, got {_safe_repr(val)}",
                    "severity_exit": 1,
                })


R17_PUBLIC = "https://play.wurank.top/"
R17_ENTRIES = ("src/home-shell.mjs", "src/app.mjs")


class _R17Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.entries = []

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == "base" and "href" in fields:
            raise ValueError("unexpected entry base")
        if tag == "script" and "data-app-entry" in fields:
            if len(fields) != len(attrs) or fields.get("type") != "module":
                raise ValueError("ambiguous entry script")
            self.entries.append((fields.get("src"), fields["data-app-entry"]))


_SEMVER_NUMBER = r"(?:0|[1-9][0-9]*)"
_SEMVER_PRE = rf"(?:{_SEMVER_NUMBER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
_SEMVER = re.compile(
    rf"{_SEMVER_NUMBER}\.{_SEMVER_NUMBER}\.{_SEMVER_NUMBER}"
    rf"(?:-{_SEMVER_PRE}(?:\.{_SEMVER_PRE})*)?"
    r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?"
)


def _r17_manifest(dist: Path):
    """Same keys for local files and L's observed browser response bodies."""
    try:
        info = _read_gate_json(dist / "build-info.json")
        if (not isinstance(info, dict) or not isinstance(info.get("version"), str)
                or not _SEMVER.fullmatch(info["version"]) or not _text(info.get("commit"))):
            return {}, {}
        bundled = info.get("bundled", False)
        if type(bundled) is not bool:
            return {}, {}
        page = _R17Page()
        page.feed((dist / "index.html").read_text(encoding="utf-8"))
        page.close()
        pair, = page.entries
        paths = {}
        for name, url in zip(R17_ENTRIES, pair):
            if not url:
                return {}, {}
            path = re.sub(r"^(?:\./|/)", "", url)
            if bundled:
                if not re.fullmatch(r"assets/bundles/[A-Za-z0-9_][A-Za-z0-9_.-]*\.js", path):
                    return {}, {}
            elif path != name:
                return {}, {}
            if (dist / path).resolve(strict=True) != dist.resolve() / path:
                return {}, {}
            paths[name] = path
        if len(set(paths.values())) != 2:
            return {}, {}
        return {"version": info["version"], "commit": info["commit"],
                "entries": {name: hashlib.sha256((dist / path).read_bytes()).hexdigest()
                            for name, path in paths.items()}}, paths
    except (OSError, ValueError, RuntimeError):
        return {}, {}


def r17_build(dist: Path) -> dict:
    return _r17_manifest(dist)[0]


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _numbers(*values):
    return all(_is_strict_finite_number(v) and v >= 0 for v in values)


def _ride(a, b, target):
    return (a["dockId"] == b["dockId"] == target and a["canScan"] is True
            and a["vehicleKind"] == b["vehicleKind"] and b["mounted"] is True
            and a["mounted"] is False and _numbers(a["balance"], b["balance"], b["fee"])
            and b["fee"] > 0 and abs(a["balance"] - b["balance"] - b["fee"]) < 1e-6)


def _delivery(a, b, target):
    version = a["routeVersion"]
    return ((_text(version) or type(version) is int and version >= 0)
            and type(version) is type(b["routeVersion"]) and version == b["routeVersion"]
            and a["targetId"] == b["targetId"] == target
            and _numbers(a["remainingMeters"], b["remainingMeters"], a["balance"], b["balance"], b["reward"])
            and a["remainingMeters"] > b["remainingMeters"] == 0
            and a["pickedUp"] is False and b["pickedUp"] is True and b["arrived"] is True
            and b["reward"] > 0 and abs(b["balance"] - a["balance"] - b["reward"]) < 1e-6)


def _tea(a, b, target):
    if not (a["promptId"] == b["panelId"] == target and _numbers(a["balance"], b["balance"], a["price"])
            and a["price"] > 0):
        return False
    affordable = a["balance"] >= a["price"]
    return (a["enabled"] is affordable and b["purchased"] is affordable
            and abs(a["balance"] - b["balance"] - (a["price"] if affordable else 0)) < 1e-6)


def _camera(a, b, target):
    return (a["sceneId"] == b["sceneId"] == target and a["sweepHit"] is True
            and b["sweepHit"] is False and _numbers(a["distance"], b["distance"], b["desiredDistance"])
            and 0 < a["distance"] < b["distance"] and abs(b["distance"] - b["desiredDistance"]) < 1e-6
            and all(type(frame["clearCorners"]) is int and frame["clearCorners"] == 4 for frame in (a, b)))


def _hospital(a, b, target):
    return (b["hospitalId"] == target and a["indoors"] is False and b["entered"] is True
            and b["mapClosedInside"] is True and b["indoors"] is False
            and _text(a["filter"]) and a["filter"] == b["filter"]
            and all(isinstance(a[k], list) and all(_text(v) for v in a[k])
                    and type(a[count]) is int and len(set(a[k])) == len(a[k]) == a[count]
                    for k, count in (("placeIds", "placeCount"), ("orderIds", "orderCount")))
            and a["placeCount"] == 0 and a["orderCount"] > 0)


_R17_CHECKS = {"ride_supply": _ride, "delivery_progress": _delivery, "tea_identity": _tea,
               "camera_clearance": _camera, "hospital_map": _hospital}


def _origin(url, target):
    from urllib.parse import urlsplit
    if not _text(url):
        return False
    if target == "public":
        return url.startswith(R17_PUBLIC)
    parts = urlsplit(url)
    return parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1")


def _frame(frame, root):
    path = (root / frame["path"]).resolve()
    if not path.is_relative_to(root) or path.suffix.lower() != ".png" or not path.is_file():
        return False
    data = path.read_bytes()
    return data.startswith(b"\x89PNG\r\n\x1a\n") and hashlib.sha256(data).hexdigest() == frame["sha256"]


def _device_evidence(key, device, sample, target, build, root):
    source = sample["input"]
    if not (source in (("keyboard", "mouse") if device == "desktop" else ("touch",))
            and type(sample["emulated"]) is bool and all(_text(sample[k]) for k in ("gpu", "browser", "device"))
            and _numbers(sample["dpr"]) and sample["dpr"] > 0
            and all(type(sample["viewport"][k]) is int and sample["viewport"][k] > 0 for k in ("width", "height"))
            and sample["target"] == target and sample["build"] == build and _origin(sample["url"], target)
            and isinstance(sample["actions"], list) and sample["actions"]):
        return False
    seen = set()
    cases = set()
    previous = -1
    for action in sample["actions"]:
        start, end = action["tMs"], action["endMs"]
        if not (_numbers(start, end) and previous < start < end and _text(action["id"])
                and action["id"] not in seen and _text(action["targetId"])
                and action["action_source"] in ("locator", source)
                and _R17_CHECKS[key](action["before"], action["after"], action["targetId"])
                and _frame(action["beforeFrame"], root) and _frame(action["afterFrame"], root)
                and action["beforeFrame"]["sha256"] != action["afterFrame"]["sha256"]):
            return False
        previous = end
        seen.add(action["id"])
        if key == "tea_identity":
            cases.add(action["before"]["enabled"])
        if key == "ride_supply":
            cases.add(action["before"]["vehicleKind"])
    if key == "ride_supply":
        return cases == {"bike", "ebike"}
    if key == "tea_identity":
        return cases == {False, True}
    return True


def _audit_r17(report, rules, dist, root, defects):
    stages = report["stages"]
    target = report.get("target")
    build, paths = _r17_manifest(dist)

    def matches_paths(record):
        return isinstance(record, dict) and record.get("entry_paths", dict(zip(R17_ENTRIES, R17_ENTRIES))) == paths

    def check(path, predicate):
        try:
            if predicate():
                return
        except (KeyError, TypeError, ValueError, OSError, OverflowError, RuntimeError):
            pass
        defects.append({"code": "R17_EVIDENCE_INVALID", "path": path,
                        "detail": "missing, inconsistent or invalid r17.v1 evidence", "severity_exit": 2})

    check("$.target", lambda: target in ("local", "public"))
    check("$.build", lambda: build and report["build"] == build)
    check("$.evidence_version", lambda: report["evidence_version"] == rules["evidence_version"] == "r17.v1"
          and all(rules["stage_evidence"][k] == k for k in ("food_order", *_R17_CHECKS)))
    check("$.runtime_errors", lambda: report["runtime_errors"] == [])
    for phase in ("dist_integrity", "dist_recheck"):
        check(f"$.stages.{phase}", lambda: stages[phase]["passed"] is True
              and matches_paths(stages[phase]) and stages[phase]["observed_build"] == build
              and _origin(stages[phase]["url"], target))
    for key in _R17_CHECKS:
        for device in ("desktop", "mobile"):
            check(f"$.stages.{key}.sample.{device}", lambda: stages[key]["passed"] is True
                  and matches_paths(stages[key]["sample"][device])
                  and _device_evidence(key, device, stages[key]["sample"][device], target, build, root))

    def rain():
        r = stages["ultra_rain"]["sample"]
        return (stages["ultra_rain"]["passed"] is True and r["weather"] == "rain"
                and type(r["rain_instances"]) is int and r["rain_instances"] > 0
                and type(r["frame_count"]) is int and r["frame_count"] >= 60
                and _numbers(r["p50_ms"], r["p95_ms"]) and 0 < r["p50_ms"] <= 33.3
                and r["p50_ms"] <= r["p95_ms"] <= 50)
    check("$.stages.ultra_rain.sample", rain)


_STAGE_EVIDENCE_VALIDATORS = {
    "food_order": _validate_food_order_evidence,
}


def audit_report(
    report_path: Path | str,
    dist_dir: Path | str,
    profile_id: str,
    profiles_path: Path | str | None = None,
    expected_target: str | None = None,
) -> dict[str, Any]:
    """Independently audit a fast-gate report against a live dist directory and repo profile.

    Never trusts report['all_passed'] or hardcoded file counts.
    Collects all defects without early exit.
    Exit code priority: 2 (structural/missing/args) > 3 (drift/mismatch/freeze) > 1 (business failure) > 0 (pass).
    """
    t0 = time.monotonic()
    defects: list[dict[str, Any]] = []
    report_file = Path(report_path)
    dist_path = Path(dist_dir)

    profile: dict[str, Any] | None = None
    try:
        profile = load_gate_profile(profile_id, profiles_path=profiles_path)
    except (FileNotFoundError, ValueError, KeyError) as exc:
        defects.append({
            "code": "REPORT_INVALID_JSON" if isinstance(exc, _InvalidGateJSON) else "UNKNOWN_PROFILE",
            "path": "$.profile",
            "detail": str(exc),
            "severity_exit": 2,
        })

    report: dict[str, Any] | None = None
    if not report_file.is_file():
        defects.append({
            "code": "REPORT_MISSING",
            "path": "$",
            "detail": f"report file not found: {report_file}",
            "severity_exit": 2,
        })
    else:
        try:
            loaded = _read_gate_json(report_file)
            if not isinstance(loaded, dict):
                defects.append({
                    "code": "REPORT_TYPE_ERROR",
                    "path": "$",
                    "detail": f"report root must be JSON object, got {type(loaded).__name__}",
                    "severity_exit": 2,
                })
            else:
                report = loaded
        except _InvalidGateJSON as exc:
            defects.append({
                "code": "REPORT_INVALID_JSON",
                "path": "$",
                "detail": str(exc),
                "severity_exit": 2,
            })

    actual_dist_sum: dict[str, Any] | None = None
    actual_route_sum: dict[str, Any] | None = None
    required_dist_files = (
        tuple(profile.get("required_dist_files") or REQUIRED_DIST_TOP_FILES)
        if profile is not None
        else REQUIRED_DIST_TOP_FILES
    )
    if not dist_path.is_dir():
        defects.append({
            "code": "DIST_MISSING",
            "path": "$.dist_dir",
            "detail": f"dist directory not found: {dist_path}",
            "severity_exit": 2,
        })
    else:
        missing_entries = [rel for rel in required_dist_files if not (dist_path / rel).is_file()]
        if missing_entries:
            defects.append({
                "code": "DIST_ENTRY_MISSING",
                "path": "$.dist_dir",
                "detail": f"missing required dist files: {', '.join(missing_entries)}",
                "severity_exit": 2,
            })
        actual_dist_sum = _digest_summary(compute_dist_digest(dist_path))
        actual_route_sum = _digest_summary(compute_route_digest(dist_path))

    target = report.get("target", "local") if report else None
    if report is not None and ((expected_target is not None and target != expected_target)
                               or (profile_id != "r17" and target != "local")):
        defects.append({"code": "TARGET_MISMATCH", "path": "$.target",
                        "detail": "requested target differs from report or unsupported profile", "severity_exit": 2})
    if report is not None and profile is not None:
        rules = profile.get("rules") if isinstance(profile.get("rules"), dict) else {}
        max_point_lights = int(rules.get("max_point_lights", 0))

        # 0. Profile consistency check (must be present string matching target profile)
        rep_profile = report.get("profile")
        if not isinstance(rep_profile, str) or rep_profile != profile_id:
            defects.append({
                "code": "PROFILE_MISMATCH",
                "path": "$.profile",
                "detail": f"report profile={_safe_repr(rep_profile)} does not match expected profile={_safe_repr(profile_id)}",
                "severity_exit": 2,
            })

        # 1. Top-level verdict & partial_run strict bool checks
        all_passed_val = report.get("all_passed")
        if not isinstance(all_passed_val, bool):
            defects.append({
                "code": "ALL_PASSED_TYPE_ERROR",
                "path": "$.all_passed",
                "detail": f"all_passed must be a strict bool, got {type(all_passed_val).__name__} ({_safe_repr(all_passed_val)})",
                "severity_exit": 2,
            })
        elif all_passed_val is False:
            defects.append({
                "code": "ALL_PASSED_FALSE",
                "path": "$.all_passed",
                "detail": "all_passed is false",
                "severity_exit": 1,
            })

        partial_run_val = report.get("partial_run")
        if not isinstance(partial_run_val, bool):
            defects.append({
                "code": "PARTIAL_RUN_TYPE_ERROR",
                "path": "$.partial_run",
                "detail": f"partial_run must be a strict bool, got {type(partial_run_val).__name__} ({_safe_repr(partial_run_val)})",
                "severity_exit": 2,
            })
        elif partial_run_val is True:
            defects.append({
                "code": "PARTIAL_RUN",
                "path": "$.partial_run",
                "detail": "partial_run is true",
                "severity_exit": 1,
            })
        partial_only = report.get("partial_only")
        if partial_only is not None:
            if not isinstance(partial_only, list):
                defects.append({
                    "code": "INVALID_PARTIAL_ONLY",
                    "path": "$.partial_only",
                    "detail": f"partial_only must be a list, got {type(partial_only).__name__}",
                    "severity_exit": 2,
                })
            elif len(partial_only) > 0:
                defects.append({
                    "code": "PARTIAL_ONLY_NON_EMPTY",
                    "path": "$.partial_only",
                    "detail": f"partial_only is non-empty: {partial_only}",
                    "severity_exit": 1,
                })

        # 2. Runtime errors check
        rt_errors = report.get("runtime_errors")
        if not isinstance(rt_errors, list):
            defects.append({
                "code": "MISSING_OR_INVALID_RUNTIME_ERRORS",
                "path": "$.runtime_errors",
                "detail": f"runtime_errors must be a list, got {type(rt_errors).__name__}",
                "severity_exit": 2,
            })
        elif len(rt_errors) > 0:
            defects.append({
                "code": "RUNTIME_ERRORS_PRESENT",
                "path": "$.runtime_errors",
                "detail": f"runtime_errors count={len(rt_errors)}",
                "severity_exit": 1,
            })

        # 3. Top-level digests vs live dist
        rep_dist = _validate_digest_object(report.get("dist_digest"), "$.dist_digest", defects)
        rep_route = _validate_digest_object(report.get("route_digest"), "$.route_digest", defects)

        if rep_dist is not None and actual_dist_sum is not None:
            if rep_dist["combined_sha256"] != actual_dist_sum["combined_sha256"]:
                defects.append({
                    "code": "DIST_DIGEST_DRIFT",
                    "path": "$.dist_digest.combined_sha256",
                    "detail": f"report={rep_dist['combined_sha256']} actual={actual_dist_sum['combined_sha256']}",
                    "severity_exit": 3,
                })
            if rep_dist["file_count"] != actual_dist_sum["file_count"]:
                defects.append({
                    "code": "DIST_FILE_COUNT_DRIFT",
                    "path": "$.dist_digest.file_count",
                    "detail": f"report={rep_dist['file_count']} actual={actual_dist_sum['file_count']}",
                    "severity_exit": 3,
                })

        if rep_route is not None and actual_route_sum is not None:
            if rep_route["combined_sha256"] != actual_route_sum["combined_sha256"]:
                defects.append({
                    "code": "ROUTE_DIGEST_DRIFT",
                    "path": "$.route_digest.combined_sha256",
                    "detail": f"report={rep_route['combined_sha256']} actual={actual_route_sum['combined_sha256']}",
                    "severity_exit": 3,
                })
            if rep_route["file_count"] != actual_route_sum["file_count"]:
                defects.append({
                    "code": "ROUTE_FILE_COUNT_DRIFT",
                    "path": "$.route_digest.file_count",
                    "detail": f"report={rep_route['file_count']} actual={actual_route_sum['file_count']}",
                    "severity_exit": 3,
                })

        # 4. Freeze window check
        fw = report.get("freeze_window")
        if isinstance(fw, dict) and fw.get("passed") is False:
            defects.append({
                "code": "FREEZE_WINDOW_INVALID",
                "path": "$.freeze_window.passed",
                "detail": "freeze window verification failed",
                "severity_exit": 3,
            })

        # 5. Stages checks against profile required_stages
        stages = report.get("stages")
        if not isinstance(stages, dict):
            defects.append({
                "code": "MISSING_OR_INVALID_STAGES",
                "path": "$.stages",
                "detail": f"stages must be an object, got {type(stages).__name__}",
                "severity_exit": 2,
            })
        else:
            required_stages = profile.get("required_stages") or []
            checked_point_light_keys: set[str] = set()
            for key in required_stages:
                st = stages.get(key)
                if not isinstance(st, dict):
                    defects.append({
                        "code": "MISSING_REQUIRED_STAGE",
                        "path": f"$.stages.{key}",
                        "detail": f"required stage '{key}' is missing or not an object",
                        "severity_exit": 2,
                    })
                    continue
                passed_val = st.get("passed")
                if not isinstance(passed_val, bool):
                    defects.append({
                        "code": "STAGE_PASSED_TYPE_ERROR",
                        "path": f"$.stages.{key}.passed",
                        "detail": f"stage '{key}' passed must be a strict bool, got {type(passed_val).__name__} ({_safe_repr(passed_val)})",
                        "severity_exit": 2,
                    })
                elif passed_val is not True:
                    defects.append({
                        "code": "STAGE_FAILED",
                        "path": f"$.stages.{key}.passed",
                        "detail": f"stage '{key}' passed={_safe_repr(passed_val)}",
                        "severity_exit": 1,
                    })
                if key == "gpu_d3d11" and rules.get("require_hardware_gpu", True):
                    gpu_eval = evaluate_gpu_renderer(st)
                    if not gpu_eval["passed"]:
                        defects.append({
                            "code": "SOFTWARE_RENDERER",
                            "path": f"$.stages.{key}.renderer",
                            "detail": gpu_eval["reason"],
                            "severity_exit": 1,
                        })
                if key in ("desktop_point_lights", "mobile_point_lights"):
                    checked_point_light_keys.add(key)
                    pl = st.get("pointLights")
                    if type(pl) is not int or pl < 0:
                        defects.append({
                            "code": "POINT_LIGHT_INVALID",
                            "path": f"$.stages.{key}.pointLights",
                            "detail": f"pointLights must be a non-negative strict int, got {type(pl).__name__} ({_safe_repr(pl)})",
                            "severity_exit": 2,
                        })
                    elif pl > max_point_lights:
                        defects.append({
                            "code": "POINT_LIGHT_LIMIT_EXCEEDED",
                            "path": f"$.stages.{key}.pointLights",
                            "detail": f"pointLights={pl} exceeds limit {max_point_lights}",
                            "severity_exit": 1,
                        })

            # Also check any present point-light stages even if not listed in required_stages
            for pl_key in ("desktop_point_lights", "mobile_point_lights"):
                if pl_key in checked_point_light_keys or pl_key not in stages:
                    continue
                st = stages.get(pl_key)
                if isinstance(st, dict):
                    pl = st.get("pointLights")
                    if type(pl) is not int or pl < 0:
                        defects.append({
                            "code": "POINT_LIGHT_INVALID",
                            "path": f"$.stages.{pl_key}.pointLights",
                            "detail": f"pointLights must be a non-negative strict int, got {type(pl).__name__} ({_safe_repr(pl)})",
                            "severity_exit": 2,
                        })
                    elif pl > max_point_lights:
                        defects.append({
                            "code": "POINT_LIGHT_LIMIT_EXCEEDED",
                            "path": f"$.stages.{pl_key}.pointLights",
                            "detail": f"pointLights={pl} exceeds limit {max_point_lights}",
                            "severity_exit": 1,
                        })

            # Stage dist_integrity digest cross-check (both digests required & must match top-level and live dist)
            if rules.get("require_stage_digest_match", True):
                di = stages.get("dist_integrity")
                if isinstance(di, dict):
                    di_dist_raw = di.get("dist_digest")
                    if not isinstance(di_dist_raw, dict):
                        defects.append({
                            "code": "STAGE_DIGEST_MISSING",
                            "path": "$.stages.dist_integrity.dist_digest",
                            "detail": "stage dist_integrity is missing dist_digest object",
                            "severity_exit": 2,
                        })
                    else:
                        di_dist = _validate_digest_object(di_dist_raw, "$.stages.dist_integrity.dist_digest", defects)
                        if di_dist is not None:
                            if rep_dist is not None and di_dist["combined_sha256"] != rep_dist["combined_sha256"]:
                                defects.append({
                                    "code": "STAGE_DIGEST_MISMATCH",
                                    "path": "$.stages.dist_integrity.dist_digest",
                                    "detail": "stage dist_digest differs from top-level dist_digest",
                                    "severity_exit": 3,
                                })
                            elif actual_dist_sum is not None and di_dist["combined_sha256"] != actual_dist_sum["combined_sha256"]:
                                defects.append({
                                    "code": "STAGE_DIGEST_MISMATCH",
                                    "path": "$.stages.dist_integrity.dist_digest",
                                    "detail": "stage dist_digest differs from live dist_digest",
                                    "severity_exit": 3,
                                })

                    di_route_raw = di.get("route_digest")
                    if not isinstance(di_route_raw, dict):
                        defects.append({
                            "code": "STAGE_DIGEST_MISSING",
                            "path": "$.stages.dist_integrity.route_digest",
                            "detail": "stage dist_integrity is missing route_digest object",
                            "severity_exit": 2,
                        })
                    else:
                        di_route = _validate_digest_object(di_route_raw, "$.stages.dist_integrity.route_digest", defects)
                        if di_route is not None:
                            if rep_route is not None and di_route["combined_sha256"] != rep_route["combined_sha256"]:
                                defects.append({
                                    "code": "STAGE_DIGEST_MISMATCH",
                                    "path": "$.stages.dist_integrity.route_digest",
                                    "detail": "stage route_digest differs from top-level route_digest",
                                    "severity_exit": 3,
                                })
                            elif actual_route_sum is not None and di_route["combined_sha256"] != actual_route_sum["combined_sha256"]:
                                defects.append({
                                    "code": "STAGE_DIGEST_MISMATCH",
                                    "path": "$.stages.dist_integrity.route_digest",
                                    "detail": "stage route_digest differs from live route_digest",
                                    "severity_exit": 3,
                                })

            if profile_id == "r17":
                _audit_r17(report, rules, dist_path, report_file.resolve().parent, defects)

            # Stage independent evidence recomputation (fixed Python validators only; no eval/exec).
            # Never allow report self-reported version to downgrade or bypass trusted profile rules.
            evidence_version = rules.get("evidence_version")
            stage_evidence = rules.get("stage_evidence")
            if isinstance(evidence_version, str) and evidence_version.strip():
                if not isinstance(stage_evidence, dict):
                    defects.append({
                        "code": "INVALID_STAGE_EVIDENCE_CONFIG",
                        "path": "$.profile.rules.stage_evidence",
                        "detail": f"evidence_version={_safe_repr(evidence_version)} requires rules.stage_evidence object",
                        "severity_exit": 2,
                    })
                else:
                    for stage_key, validator_name in stage_evidence.items():
                        if profile_id == "r17" and stage_key in _R17_CHECKS and validator_name == stage_key:
                            continue  # already recomputed with build, device and screenshot context
                        validator = (
                            _STAGE_EVIDENCE_VALIDATORS.get(validator_name)
                            if isinstance(validator_name, str)
                            else None
                        )
                        if validator is None:
                            defects.append({
                                "code": "UNKNOWN_EVIDENCE_VALIDATOR",
                                "path": f"$.profile.rules.stage_evidence.{stage_key}",
                                "detail": f"unknown fixed evidence validator: {_safe_repr(validator_name)}",
                                "severity_exit": 2,
                            })
                            continue
                        st_obj = stages.get(stage_key)
                        validator(st_obj if isinstance(st_obj, dict) else None, stage_key, defects)

        # 6. Contradiction check (never trust reported all_passed)
        if defects and (report.get("all_passed") is True or report.get("passed") is True):
            defects.append({
                "code": "VERDICT_CONTRADICTION",
                "path": "$.all_passed",
                "detail": "report claims passed/all_passed=true but independent audit found defects",
                "severity_exit": 1,
            })

    exit_codes = {d["severity_exit"] for d in defects}
    if 2 in exit_codes:
        final_exit = 2
    elif 3 in exit_codes:
        final_exit = 3
    elif 1 in exit_codes:
        final_exit = 1
    else:
        final_exit = 0

    elapsed_ms = round((time.monotonic() - t0) * 1000.0, 2)
    return {
        "ok": final_exit == 0,
        "target": target,
        "exit_code": final_exit,
        "profile": profile_id,
        "report_path": str(report_file),
        "dist_dir": str(dist_path),
        "actual_dist_digest": actual_dist_sum,
        "actual_route_digest": actual_route_sum,
        "defect_count": len(defects),
        "defects": [
            {"code": d["code"], "path": d["path"], "detail": d["detail"]}
            for d in defects
        ],
        "elapsed_ms": elapsed_ms,
    }


def launch_hardware_edge_d3d11(playwright: Any) -> Any:
    """Launch headless Microsoft Edge with hardware ANGLE D3D11 WebGL2."""
    return playwright.chromium.launch(
        channel="msedge",
        headless=True,
        args=list(EDGE_LAUNCH_ARGS),
    )


def attach_error_listeners(page: Any, bucket: list[dict[str, str]], label: str) -> None:
    """Attach pageerror and console error listeners to a Playwright page."""

    def on_pageerror(err: Any) -> None:
        bucket.append({"label": label, "kind": "pageerror", "text": str(err)})

    def on_console(msg: Any) -> None:
        try:
            if msg.type == "error":
                bucket.append({"label": label, "kind": "console.error", "text": msg.text})
        except Exception:
            pass

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)


def evaluate_gpu_renderer(info: dict[str, Any] | None) -> dict[str, Any]:
    """Verify WebGL renderer is hardware-accelerated (rejects SwiftShader/Software)."""
    if not isinstance(info, dict):
        return {"passed": False, "renderer": "", "reason": "missing gpu info"}
    renderer = str(info.get("renderer") or info.get("unmaskedRenderer") or "").strip()
    vendor = str(info.get("vendor") or info.get("unmaskedVendor") or "").strip()
    combined = f"{vendor} {renderer}".lower()
    if not renderer:
        return {"passed": False, "renderer": "", "vendor": vendor, "reason": "empty renderer"}
    for marker in SOFTWARE_RENDERER_MARKERS:
        if marker in combined:
            return {
                "passed": False,
                "renderer": renderer,
                "vendor": vendor,
                "reason": f"software renderer rejected: {marker}",
            }
    return {"passed": True, "renderer": renderer, "vendor": vendor, "reason": "hardware ok"}


def _run_self_test() -> dict[str, Any]:
    checks: list[dict[str, Any]] = []

    def record(name: str, ok: bool, detail: str = "") -> None:
        checks.append({"name": name, "passed": bool(ok), "detail": detail})

    with tempfile.TemporaryDirectory(prefix="fast-gate-selftest-") as td:
        root = Path(td)
        dist = root / "dist"
        src = root / "src"
        scripts = root / "scripts"
        (dist / "src").mkdir(parents=True)
        (dist / "data").mkdir(parents=True)
        src.mkdir(parents=True)
        scripts.mkdir(parents=True)

        (dist / "index.html").write_text("<html></html>", encoding="utf-8")
        (dist / "styles.css").write_text("body{}", encoding="utf-8")
        (dist / "build-info.json").write_text('{"dirty":false}', encoding="utf-8")
        (dist / "src" / "main.js").write_text("console.log(1);", encoding="utf-8")
        (dist / "data" / "graph.json").write_text('{"nodes":[]}', encoding="utf-8")
        (src / "app.js").write_text("export const x = 1;", encoding="utf-8")
        (scripts / "s.py").write_text("pass\n", encoding="utf-8")

        d_digest = compute_dist_digest(dist)
        r_digest = compute_route_digest(dist)
        req = ("dist_integrity", "gpu_d3d11")
        now_future = time.time() + 10.0

        # 1. Positive case: valid full report & freeze window
        fw_ok = verify_freeze_window(root, dist, now_future)
        good_report = build_final_report(
            stages={"dist_integrity": {"passed": True}, "gpu_d3d11": {"passed": True}},
            required_keys=req,
            dist_digest=d_digest,
            route_digest=r_digest,
            expected_dist_digest=d_digest["combined_sha256"],
        )
        ok_pos = (
            fw_ok["passed"] is True
            and good_report["all_passed"] is True
            and good_report["partial_run"] is False
            and good_report["dist_digest"] is not None
            and good_report["stages"]["dist_integrity"]["dist_digest"] == good_report["dist_digest"]
            and good_report["stages"]["dist_integrity"]["route_digest"] == good_report["route_digest"]
        )
        record("positive_full_report", ok_pos, f"files={d_digest['file_count']}")

        # 2. Negative: partial_only forces all_passed=False
        neg_partial = evaluate_stage_gate(
            {"dist_integrity": {"passed": True}, "gpu_d3d11": {"passed": True}},
            req,
            partial_only=["gpu_d3d11"],
        )
        record(
            "negative_partial_only_rejected",
            neg_partial["partial_run"] is True and neg_partial["all_passed"] is False,
        )

        # 3. Negative: missing required stage
        neg_missing = evaluate_stage_gate({"dist_integrity": {"passed": True}}, req)
        record(
            "negative_missing_stage_rejected",
            neg_missing["all_passed"] is False and "gpu_d3d11" in neg_missing["missing_keys"],
        )

        # 4. Negative: SwiftShader software renderer rejected
        neg_gpu = evaluate_gpu_renderer(
            {"vendor": "Google Inc.", "renderer": "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))"}
        )
        record("negative_swiftshader_rejected", neg_gpu["passed"] is False, neg_gpu["reason"])

        # 5. Negative: mismatched/forged dist_digest rejected
        neg_mismatch = build_final_report(
            stages={"dist_integrity": {"passed": True}, "gpu_d3d11": {"passed": True}},
            required_keys=req,
            dist_digest=d_digest,
            route_digest=r_digest,
            expected_dist_digest="0" * 64,
        )
        record("negative_dist_digest_mismatch_rejected", neg_mismatch["all_passed"] is False)

        # 6. Negative: freeze window inverted rejected
        neg_fw = verify_freeze_window(root, dist, time.time() - 60.0)
        record("negative_freeze_window_inverted_rejected", neg_fw["passed"] is False)

        # 7. Negative: missing dist_digest rejected
        neg_no_digest = build_final_report(
            stages={"dist_integrity": {"passed": True}, "gpu_d3d11": {"passed": True}},
            required_keys=req,
            dist_digest=None,
            route_digest=r_digest,
        )
        record("negative_missing_dist_digest_rejected", neg_no_digest["all_passed"] is False)

        # 8. Negative: extra cannot override reserved report keys
        override_blocked = False
        try:
            build_final_report(
                stages={"dist_integrity": {"passed": False}},
                required_keys=req,
                dist_digest=d_digest,
                route_digest=r_digest,
                extra={"all_passed": True},
            )
        except ValueError:
            override_blocked = True
        record("negative_extra_reserved_key_rejected", override_blocked)

        # 9. Audit positive & negative cases using r16 profile
        r16_profile = load_gate_profile("r16")
        r16_stages = {k: {"passed": True} for k in r16_profile["required_stages"]}
        r16_stages["gpu_d3d11"]["renderer"] = "ANGLE (NVIDIA, RTX 5080 Direct3D11)"
        r16_stages["desktop_point_lights"]["pointLights"] = 0
        r16_stages["mobile_point_lights"]["pointLights"] = 0
        r16_stages["dist_integrity"]["dist_digest"] = _digest_summary(d_digest)
        r16_stages["dist_integrity"]["route_digest"] = _digest_summary(r_digest)
        r16_stages["food_order"]["sample"] = {
            "balance_before": 8.0,
            "balance_after": 2.0,
            "dist_before_walk": 25.0,
            "dist_after_walk": 4.0,
            "auto_walk_started": True,
            "action_source": "locator",
            "far_check": {
                "nav_target_id": "commerce:pozi-tofu",
                "buy_disabled": True,
                "has_far_reason": True,
                "has_guide_btn": True,
                "nav_clicked": True,
            },
            "near_check": {
                "baba_selected": True,
                "buy_enabled": True,
            },
        }

        pos_audit_report = build_final_report(
            stages=r16_stages,
            required_keys=r16_profile["required_stages"],
            dist_digest=d_digest,
            route_digest=r_digest,
            expected_dist_digest=d_digest["combined_sha256"],
            extra={"gate": "selftest-r16"},
        )
        pos_audit_report["profile"] = "r16"
        pos_audit_report["runtime_errors"] = []
        pos_path = root / "pos-report.json"
        pos_path.write_text(json.dumps(pos_audit_report), encoding="utf-8")
        res_pos = audit_report(pos_path, dist, "r16")
        record("audit_positive_valid_report", res_pos["exit_code"] == 0, f"ms={res_pos['elapsed_ms']}")

        partial_report = dict(pos_audit_report, partial_run=True)
        partial_path = root / "partial-report.json"
        partial_path.write_text(json.dumps(partial_report), encoding="utf-8")
        res_partial = audit_report(partial_path, dist, "r16")
        record("audit_negative_partial_run", res_partial["exit_code"] == 1)

        nodigest_report = dict(pos_audit_report)
        nodigest_report.pop("dist_digest", None)
        nodigest_path = root / "nodigest-report.json"
        nodigest_path.write_text(json.dumps(nodigest_report), encoding="utf-8")
        res_nodigest = audit_report(nodigest_path, dist, "r16")
        record("audit_negative_missing_digest", res_nodigest["exit_code"] == 2)

        res_unknown = audit_report(pos_path, dist, "unknown-profile-xyz")
        record("audit_negative_unknown_profile", res_unknown["exit_code"] == 2)

        # Mutate dist to verify drift detection (exit 3)
        (dist / "src" / "main.js").write_text("console.log(2);", encoding="utf-8")
        res_drift = audit_report(pos_path, dist, "r16")
        record("audit_negative_digest_drift", res_drift["exit_code"] == 3)

    all_ok = all(c["passed"] for c in checks)
    return {
        "all_passed": all_ok,
        "total": len(checks),
        "passed_count": sum(1 for c in checks if c["passed"]),
        "checks": checks,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Shared fast-gate core utilities")
    parser.add_argument("--self-test", action="store_true", help="Run offline self-test suite")
    parser.add_argument("--audit-report", dest="audit_report", help="Path to gate report JSON to audit")
    parser.add_argument("--dist", dest="dist_dir", help="Path to dist directory for live digest verification")
    parser.add_argument("--profile", dest="profile_id", help="Gate profile id from fast-gate-profiles.json")
    parser.add_argument("--profiles", dest="profiles_path", help="Optional override path for profiles JSON")
    args = parser.parse_args(argv)

    if args.self_test:
        summary = _run_self_test()
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0 if summary["all_passed"] else 1

    if args.audit_report is not None:
        if not args.dist_dir or not args.profile_id:
            err = {
                "ok": False,
                "exit_code": 2,
                "defect_count": 1,
                "defects": [
                    {
                        "code": "MISSING_REQUIRED_ARGS",
                        "path": "$",
                        "detail": "--audit-report requires both --dist and --profile",
                    }
                ],
            }
            print(json.dumps(err, ensure_ascii=False, indent=2))
            return 2
        result = audit_report(
            report_path=args.audit_report,
            dist_dir=args.dist_dir,
            profile_id=args.profile_id,
            profiles_path=args.profiles_path,
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return int(result["exit_code"])

    parser.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
