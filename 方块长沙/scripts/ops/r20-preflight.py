#!/usr/bin/env python3
"""Read-only release preflight aggregator for Block World (方块长沙).

Designed for v0.7.0 -> v1.0.0 one-shot (<10s) read-only release preflight.
Orchestrates eight sibling read-only tools (r20-audit-health.py, r20-audit-assets.py,
r20-audit-tests.py, r20-verify-patches.py, r20-audit-economy-ui.py,
r20-audit-deadwires.py, r20-audit-i18n-a11y.py, r20-audit-perf-static.py)
together with lightweight git clean-tree and dist/build-info.json 5-field checks,
emitting UTF-8 (no BOM) JSON.

Hardening (v3):
  * Every sub-tool invocation is bounded by --tool-timeout-s (default 30s); a
    timeout becomes a TOOL_TIMEOUT hard failure (exit 1) instead of hanging.
  * summary.pass from r20-verify-patches.py must be a JSON boolean ("false" is
    rejected, never coerced via bool()) and r20-audit-assets.py output must
    carry its critical schema fields; violations fail closed with
    TOOL_SCHEMA_ERROR (exit 1).

Six-in-one upgrade (v4):
  * Adds audit_deadwires, invoking scripts/ops/r20-audit-deadwires.py in a
    7-way parallel pool under the shared --tool-timeout-s budget, with strict
    schema validation (checks object, per-check id/status/count/findings and
    finding rule/file/line/snippet fields) that fails closed with
    TOOL_SCHEMA_ERROR (exit 1).
  * Existing findings in duplicate_audio_contexts, unprotected_tick_loop,
    dead_css_data_attrs and unreferenced_src_exports are reported as WARN
    (exit 0) by default. With --strict-deadwires, duplicate_audio_contexts,
    unprotected_tick_loop and dead_css_data_attrs findings are escalated to
    FAIL (exit 1); unreferenced_src_exports stays advisory WARN.
  * Missing r20-audit-deadwires.py degrades to tool_missing (WARN, exit 0).

Seven-in-one upgrade (v5):
  * Adds audit_i18n_a11y, invoking scripts/ops/r20-audit-i18n-a11y.py in an
    8-way parallel pool under the shared --tool-timeout-s budget, with strict
    schema validation (status, summary.findings_total / findings_by_check and
    per-check id/status/finding_count/findings with finding file/line fields)
    that fails closed with TOOL_SCHEMA_ERROR (exit 1).
  * i18n_en_cjk_leaks findings are a hard redline (FAIL, exit 1) regardless of
    flags. Existing modal_a11y_gaps, hover_only_title_info and
    internal_jargon_in_ui findings are reported as WARN (exit 0) by default.
    With --strict-i18n-a11y all three are escalated to FAIL (exit 1).
  * Missing r20-audit-i18n-a11y.py degrades to tool_missing (WARN, exit 0).

Eight-in-one upgrade (v6):
  * Adds audit_perf_static, invoking scripts/ops/r20-audit-perf-static.py in a
    9-way parallel pool under the shared --tool-timeout-s budget, with strict
    schema validation (status, summary fields, checks and per-check file/line/
    snippet/preceding_write structure) that fails closed with TOOL_SCHEMA_ERROR
    (exit 1).
  * frustum_culled_false_ratchet exceeding the default budget (> 50 / exceeded
    is True / status == "fail") is a hard redline (FAIL, exit 1) regardless of
    flags. Existing innerhtml_concat_churn, hud_json_stringify_dirty_check and
    dom_write_then_rect_reflow hotspots are reported as WARN (exit 0) by default.
    With --strict-perf-static all three are escalated to FAIL (exit 1).
  * --strict is never forwarded to the child tool; escalation is controlled
    solely by the aggregator via strict_perf_static.
  * Missing r20-audit-perf-static.py degrades to tool_missing (WARN, exit 0).

Exit codes:
  0  PASS or WARN (no hard redline failures)
  1  FAIL (hard redline failure: PointLight>0, patch conflict, frozen file
     touched, build-info verification failure, missing chunks, empty test files,
     missing registered browser suites, hardcoded_price_drift /
     require_paid_gear_integrity findings, i18n_en_cjk_leaks findings,
     --strict-i18n-a11y escalated a11y/copy findings, frustum_culled_false_ratchet
     > 50, --strict-perf-static escalated perf hotspots, sub-tool timeout or
     schema error, etc.)
  2  Input / environment error (invalid --repo, non-git repo, invalid
     --patch-dir / --dist-dir, invalid --tool-timeout-s, unwritable --json-out,
     etc.)
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import math
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

TOOL_NAME = "r20-preflight"
TOOL_VERSION = "6.0.0"

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_INPUT = 2

DEFAULT_TOOL_TIMEOUT_S = 30.0

ECONOMY_UI_REDLINE_CHECKS = ("hardcoded_price_drift", "require_paid_gear_integrity")
ECONOMY_UI_SOFT_CHECKS = ("unprotected_pointer_capture", "hud_viewport_breakpoint_risk")
ECONOMY_UI_REQUIRED_CHECKS = ECONOMY_UI_REDLINE_CHECKS + ECONOMY_UI_SOFT_CHECKS
VALID_CHECK_STATUSES = ("pass", "warn", "fail")

DEADWIRES_ESCALATED_CHECKS = (
    "dead_css_data_attrs",
    "duplicate_audio_contexts",
    "unprotected_tick_loop",
)
DEADWIRES_ADVISORY_CHECKS = ("unreferenced_src_exports",)
DEADWIRES_REQUIRED_CHECKS = DEADWIRES_ESCALATED_CHECKS + DEADWIRES_ADVISORY_CHECKS
DEADWIRES_FAILURE_CODES = {
    "dead_css_data_attrs": "DEAD_CSS_DATA_ATTRS",
    "duplicate_audio_contexts": "DUPLICATE_AUDIO_CONTEXTS",
    "unprotected_tick_loop": "UNPROTECTED_TICK_LOOP",
    "unreferenced_src_exports": "UNREFERENCED_SRC_EXPORTS",
}

I18N_A11Y_REDLINE_CHECKS = ("i18n_en_cjk_leaks",)
I18N_A11Y_SOFT_CHECKS = (
    "modal_a11y_gaps",
    "hover_only_title_info",
    "internal_jargon_in_ui",
)
I18N_A11Y_REQUIRED_CHECKS = I18N_A11Y_REDLINE_CHECKS + I18N_A11Y_SOFT_CHECKS
I18N_A11Y_FAILURE_CODES = {
    "i18n_en_cjk_leaks": "I18N_EN_CJK_LEAKS",
    "modal_a11y_gaps": "MODAL_A11Y_GAPS",
    "hover_only_title_info": "HOVER_ONLY_TITLE_INFO",
    "internal_jargon_in_ui": "INTERNAL_JARGON_IN_UI",
}
I18N_A11Y_FINDING_REQUIRED_FIELDS = {
    "i18n_en_cjk_leaks": ("key", "value", "leaked_segments", "leaked_text"),
    "modal_a11y_gaps": ("tag", "missing_attrs", "snippet"),
    "hover_only_title_info": ("tag", "title", "snippet"),
    "internal_jargon_in_ui": ("source", "terms", "snippet"),
}

PERF_STATIC_DEFAULT_MAX_FRUSTUM_FALSE = 50
PERF_STATIC_REDLINE_CHECKS = ("frustum_culled_false_ratchet",)
PERF_STATIC_SOFT_CHECKS = (
    "innerhtml_concat_churn",
    "hud_json_stringify_dirty_check",
    "dom_write_then_rect_reflow",
)
PERF_STATIC_REQUIRED_CHECKS = PERF_STATIC_REDLINE_CHECKS + PERF_STATIC_SOFT_CHECKS
PERF_STATIC_FAILURE_CODES = {
    "frustum_culled_false_ratchet": "FRUSTUM_CULLED_FALSE_RATCHET",
    "innerhtml_concat_churn": "INNERHTML_CONCAT_CHURN",
    "hud_json_stringify_dirty_check": "HUD_JSON_STRINGIFY_DIRTY_CHECK",
    "dom_write_then_rect_reflow": "DOM_WRITE_THEN_RECT_REFLOW",
}


class InputError(Exception):
    """Raised when CLI arguments or target environment are invalid (exit 2)."""


class ToolTimeout(Exception):
    """Raised when a subprocess exceeds --tool-timeout-s (recorded as TOOL_TIMEOUT)."""

    def __init__(self, cmd: list[str], timeout_s: float, elapsed_ms: float) -> None:
        self.cmd = list(cmd)
        self.timeout_s = timeout_s
        self.elapsed_ms = elapsed_ms
        super().__init__(f"Command timed out after {timeout_s}s: {' '.join(cmd)}")


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def configure_stdio() -> None:
    for stream_name in ("stdout", "stderr"):
        stream = getattr(sys, stream_name, None)
        if stream is not None and hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def _run_cmd(
    cmd: list[str],
    cwd: Path | None = None,
    timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
) -> tuple[int, str, str, float]:
    t0 = time.perf_counter()
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_s,
        )
    except subprocess.TimeoutExpired as exc:
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        raise ToolTimeout(cmd, timeout_s, elapsed_ms) from exc
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return proc.returncode, proc.stdout or "", proc.stderr or "", elapsed_ms


def _timeout_result(check: str, tool_label: str, exc: ToolTimeout) -> dict[str, Any]:
    return {
        "status": "FAIL",
        "elapsed_ms": exc.elapsed_ms,
        "summary": {
            "error": f"{tool_label} timed out after {exc.timeout_s}s and was terminated",
            "timeout_s": exc.timeout_s,
        },
        "_hard_failures": [
            {
                "check": check,
                "code": "TOOL_TIMEOUT",
                "message": (
                    f"{tool_label} did not finish within {exc.timeout_s}s and was terminated."
                ),
            }
        ],
        "_warnings": [],
    }


def _schema_error_result(
    check: str,
    tool_label: str,
    elapsed_ms: float,
    problems: list[str],
    rc: int,
) -> dict[str, Any]:
    detail = "; ".join(problems)
    return {
        "status": "FAIL",
        "elapsed_ms": elapsed_ms,
        "summary": {
            "error": f"Schema validation failed: {detail}",
            "exit_code": rc,
            "schema_errors": problems,
        },
        "_hard_failures": [
            {
                "check": check,
                "code": "TOOL_SCHEMA_ERROR",
                "message": f"{tool_label} output failed schema validation: {detail}",
            }
        ],
        "_warnings": [],
    }


def _parse_json_stdout(stdout: str, tool_label: str) -> dict[str, Any]:
    text = stdout.strip()
    if not text:
        raise ValueError(f"{tool_label} produced empty stdout")
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError(f"{tool_label} output is not a JSON object")
    return data


def _check_audit_health(
    ops_dir: Path, repo_root: Path, timeout_s: float = DEFAULT_TOOL_TIMEOUT_S
) -> dict[str, Any]:
    script = ops_dir / "r20-audit-health.py"
    if not script.is_file():
        return {
            "status": "tool_missing",
            "elapsed_ms": 0.0,
            "summary": {
                "reason": "r20-audit-health.py not found in ops directory",
                "expected_path": str(script),
            },
            "_hard_failures": [],
            "_warnings": [
                {
                    "check": "audit_health",
                    "code": "TOOL_MISSING",
                    "message": f"Missing {script.name}; static health audit degraded.",
                }
            ],
        }

    try:
        rc, stdout, stderr, elapsed_ms = _run_cmd(
            [sys.executable, "-B", str(script), "--repo", str(repo_root)],
            timeout_s=timeout_s,
        )
    except ToolTimeout as exc:
        return _timeout_result("audit_health", "r20-audit-health.py", exc)
    if rc == EXIT_INPUT:
        raise InputError(f"r20-audit-health.py input error: {stderr.strip() or stdout.strip()}")

    try:
        report = _parse_json_stdout(stdout, "r20-audit-health.py")
    except Exception as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": elapsed_ms,
            "summary": {"error": f"Failed to parse output: {exc}", "exit_code": rc},
            "_hard_failures": [
                {
                    "check": "audit_health",
                    "code": "TOOL_PARSE_ERROR",
                    "message": f"r20-audit-health.py invalid JSON output (exit {rc}): {exc}",
                }
            ],
            "_warnings": [],
        }

    summary = report.get("summary") if isinstance(report.get("summary"), dict) else {}
    point_lights = int(summary.get("point_lights", 0) or 0)
    utf8_bom_files = int(summary.get("utf8_bom_files", 0) or 0)
    dead_modules = int(summary.get("dead_modules", 0) or 0)
    unregistered_raf = int(summary.get("unregistered_raf", 0) or 0)
    bare_spc = int(summary.get("bare_set_pointer_capture", 0) or 0)
    i18n_leaks = int(summary.get("i18n_en_cjk_leaks", 0) or 0)

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    if point_lights > 0:
        hard_failures.append(
            {
                "check": "audit_health",
                "code": "POINT_LIGHT_REDLINE",
                "message": f"Detected {point_lights} PointLight instantiation(s) (redline: 0).",
            }
        )
    if utf8_bom_files > 0:
        hard_failures.append(
            {
                "check": "audit_health",
                "code": "UTF8_BOM_REDLINE",
                "message": f"Detected {utf8_bom_files} file(s) with UTF-8 BOM.",
            }
        )
    if rc != 0:
        hard_failures.append(
            {
                "check": "audit_health",
                "code": "NONZERO_EXIT",
                "message": f"r20-audit-health.py exited with {rc}.",
            }
        )

    soft_total = dead_modules + unregistered_raf + bare_spc + i18n_leaks
    if soft_total > 0:
        warnings.append(
            {
                "check": "audit_health",
                "code": "HEALTH_WARNINGS",
                "message": (
                    f"dead_modules={dead_modules}, unregistered_raf={unregistered_raf}, "
                    f"bare_set_pointer_capture={bare_spc}, i18n_en_cjk_leaks={i18n_leaks}"
                ),
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "point_lights": point_lights,
            "utf8_bom_files": utf8_bom_files,
            "dead_modules": dead_modules,
            "unregistered_raf": unregistered_raf,
            "bare_set_pointer_capture": bare_spc,
            "i18n_en_cjk_leaks": i18n_leaks,
            "total_findings": int(summary.get("total_findings", point_lights + utf8_bom_files + soft_total)),
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def _check_audit_assets(
    ops_dir: Path,
    repo_root: Path,
    dist_dir_arg: Path | None,
    timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
) -> dict[str, Any]:
    script = ops_dir / "r20-audit-assets.py"
    if not script.is_file():
        return {
            "status": "tool_missing",
            "elapsed_ms": 0.0,
            "summary": {
                "reason": "r20-audit-assets.py not found in ops directory",
                "expected_path": str(script),
            },
            "_hard_failures": [],
            "_warnings": [
                {
                    "check": "audit_assets",
                    "code": "TOOL_MISSING",
                    "message": f"Missing {script.name}; asset & dist audit degraded.",
                }
            ],
        }

    cmd = [sys.executable, "-B", str(script), "--repo", str(repo_root)]
    if dist_dir_arg is not None:
        cmd.extend(["--dist-dir", str(dist_dir_arg)])

    try:
        rc, stdout, stderr, elapsed_ms = _run_cmd(cmd, timeout_s=timeout_s)
    except ToolTimeout as exc:
        return _timeout_result("audit_assets", "r20-audit-assets.py", exc)
    if rc == EXIT_INPUT:
        raise InputError(f"r20-audit-assets.py input error: {stderr.strip() or stdout.strip()}")

    try:
        report = _parse_json_stdout(stdout, "r20-audit-assets.py")
    except Exception as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": elapsed_ms,
            "summary": {"error": f"Failed to parse output: {exc}", "exit_code": rc},
            "_hard_failures": [
                {
                    "check": "audit_assets",
                    "code": "TOOL_PARSE_ERROR",
                    "message": f"r20-audit-assets.py invalid JSON output (exit {rc}): {exc}",
                }
            ],
            "_warnings": [],
        }

    schema_errors: list[str] = []
    chunks = report.get("chunks_reconciliation")
    if not isinstance(chunks, dict):
        schema_errors.append("chunks_reconciliation must be an object")
    else:
        for field in ("declared_count", "matched_count", "missing_count", "orphan_count"):
            if not _is_strict_int(chunks.get(field)):
                schema_errors.append(f"chunks_reconciliation.{field} must be an integer")
    poi = report.get("poi_quality")
    if not isinstance(poi, dict):
        schema_errors.append("poi_quality must be an object")
    else:
        for field in ("total_records", "missing_coordinates_count", "out_of_manifest_bounds_count"):
            if not _is_strict_int(poi.get(field)):
                schema_errors.append(f"poi_quality.{field} must be an integer")
    dist = report.get("dist_audit")
    if not isinstance(dist, dict):
        schema_errors.append("dist_audit must be an object")
    elif not isinstance(dist.get("status"), str):
        schema_errors.append("dist_audit.status must be a string")
    guard = report.get("repo_guard_warnings")
    if not isinstance(guard, dict):
        schema_errors.append("repo_guard_warnings must be an object")
    elif not isinstance(guard.get("oversize_files"), list):
        schema_errors.append("repo_guard_warnings.oversize_files must be a list")

    if schema_errors:
        return _schema_error_result(
            "audit_assets", "r20-audit-assets.py", elapsed_ms, schema_errors, rc
        )

    # Validated above: non-None dicts with strict int/list/string fields.
    assert isinstance(chunks, dict) and isinstance(poi, dict)
    assert isinstance(dist, dict) and isinstance(guard, dict)

    missing_chunks = chunks["missing_count"]
    orphan_chunks = chunks["orphan_count"]
    declared_chunks = chunks["declared_count"]
    matched_chunks = chunks["matched_count"]

    total_pois = poi["total_records"]
    poi_missing_coords = poi["missing_coordinates_count"]
    poi_oob = poi["out_of_manifest_bounds_count"]

    oversize_files = guard["oversize_files"]
    non_raw_oversize = [
        f
        for f in oversize_files
        if isinstance(f, dict) and not str(f.get("path", "")).startswith("方块长沙/data/raw/")
    ]

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    if rc != 0:
        hard_failures.append(
            {
                "check": "audit_assets",
                "code": "NONZERO_EXIT",
                "message": f"r20-audit-assets.py exited with {rc}.",
            }
        )
    if missing_chunks > 0:
        hard_failures.append(
            {
                "check": "audit_assets",
                "code": "MISSING_CHUNKS",
                "message": f"world-manifest declares {missing_chunks} missing chunk file(s).",
            }
        )
    if non_raw_oversize:
        hard_failures.append(
            {
                "check": "audit_assets",
                "code": "OVERSIZE_NON_RAW_ASSET",
                "message": f"Found {len(non_raw_oversize)} >50 MiB file(s) outside data/raw/.",
            }
        )

    if orphan_chunks > 0 or poi_oob > 0 or poi_missing_coords > 0 or len(oversize_files) > 0:
        warnings.append(
            {
                "check": "audit_assets",
                "code": "ASSET_WARNINGS",
                "message": (
                    f"orphan_chunks={orphan_chunks}, poi_oob={poi_oob}, "
                    f"poi_missing_coords={poi_missing_coords}, oversize_in_data={len(oversize_files)}"
                ),
            }
        )

    dist_status = dist.get("status", "unknown")
    if dist_status != "ok":
        warnings.append(
            {
                "check": "audit_assets",
                "code": "DIST_AUDIT_NOT_OK",
                "message": f"dist_audit.status={dist_status}",
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "chunks": {
                "declared_count": declared_chunks,
                "matched_count": matched_chunks,
                "missing_count": missing_chunks,
                "orphan_count": orphan_chunks,
            },
            "poi": {
                "total_records": total_pois,
                "missing_coordinates_count": poi_missing_coords,
                "out_of_manifest_bounds_count": poi_oob,
            },
            "dist": {
                "status": dist_status,
                "total_files": dist.get("total_files", 0),
                "total_mib": dist.get("total_mib", 0.0),
            },
            "oversize_files_count": len(oversize_files),
            "non_raw_oversize_count": len(non_raw_oversize),
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def _check_audit_tests(
    ops_dir: Path, repo_root: Path, timeout_s: float = DEFAULT_TOOL_TIMEOUT_S
) -> dict[str, Any]:
    script = ops_dir / "r20-audit-tests.py"
    if not script.is_file():
        return {
            "status": "tool_missing",
            "elapsed_ms": 0.0,
            "summary": {
                "reason": "r20-audit-tests.py not found in ops directory",
                "expected_path": str(script),
            },
            "_hard_failures": [],
            "_warnings": [
                {
                    "check": "audit_tests",
                    "code": "TOOL_MISSING",
                    "message": f"Missing {script.name}; test & fixture audit degraded.",
                }
            ],
        }

    try:
        rc, stdout, stderr, elapsed_ms = _run_cmd(
            [sys.executable, "-B", str(script), "--repo", str(repo_root)],
            timeout_s=timeout_s,
        )
    except ToolTimeout as exc:
        return _timeout_result("audit_tests", "r20-audit-tests.py", exc)
    if rc == EXIT_INPUT:
        raise InputError(f"r20-audit-tests.py input error: {stderr.strip() or stdout.strip()}")

    try:
        report = _parse_json_stdout(stdout, "r20-audit-tests.py")
    except Exception as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": elapsed_ms,
            "summary": {"error": f"Failed to parse output: {exc}", "exit_code": rc},
            "_hard_failures": [
                {
                    "check": "audit_tests",
                    "code": "TOOL_PARSE_ERROR",
                    "message": f"r20-audit-tests.py invalid JSON output (exit {rc}): {exc}",
                }
            ],
            "_warnings": [],
        }

    summary = report.get("summary") if isinstance(report.get("summary"), dict) else {}
    unit_test_files_total = int(summary.get("unit_test_files_total", 0) or 0)
    browser_scripts_total = int(summary.get("browser_scripts_total", 0) or 0)
    registered_browser_suites_total = int(summary.get("registered_browser_suites_total", 0) or 0)
    orphan_browser_scripts_count = int(summary.get("orphan_browser_scripts_count", 0) or 0)
    missing_registered_suites_count = int(summary.get("missing_registered_suites_count", 0) or 0)
    fragile_vm_files_count = int(summary.get("fragile_vm_files_count", 0) or 0)
    fragile_new_function_files_count = int(summary.get("fragile_new_function_files_count", 0) or 0)
    fragile_fake_dom_files_count = int(summary.get("fragile_fake_dom_files_count", 0) or 0)
    fragile_any_files_count = int(summary.get("fragile_any_files_count", 0) or 0)
    utf8_bom_files_count = int(summary.get("utf8_bom_files_count", 0) or 0)
    empty_test_files_count = int(summary.get("empty_test_files_count", 0) or 0)

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    if empty_test_files_count > 0:
        hard_failures.append(
            {
                "check": "audit_tests",
                "code": "EMPTY_TEST_FILES",
                "message": f"Detected {empty_test_files_count} empty unit test file(s).",
            }
        )
    if missing_registered_suites_count > 0:
        hard_failures.append(
            {
                "check": "audit_tests",
                "code": "MISSING_REGISTERED_BROWSER_SUITES",
                "message": (
                    f"Detected {missing_registered_suites_count} missing registered browser suite(s) "
                    "in run-browser-tests.mjs."
                ),
            }
        )
    if rc != 0:
        hard_failures.append(
            {
                "check": "audit_tests",
                "code": "NONZERO_EXIT",
                "message": f"r20-audit-tests.py exited with {rc}.",
            }
        )

    has_fragile = (
        fragile_any_files_count > 0
        or fragile_vm_files_count > 0
        or fragile_new_function_files_count > 0
        or fragile_fake_dom_files_count > 0
    )
    if orphan_browser_scripts_count > 0 or utf8_bom_files_count > 0 or has_fragile:
        warnings.append(
            {
                "check": "audit_tests",
                "code": "TEST_AUDIT_WARNINGS",
                "message": (
                    f"orphan_browser_scripts={orphan_browser_scripts_count}, "
                    f"utf8_bom_files={utf8_bom_files_count}, "
                    f"fragile_any_files={fragile_any_files_count}"
                ),
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "unit_test_files_total": unit_test_files_total,
            "browser_scripts_total": browser_scripts_total,
            "registered_browser_suites_total": registered_browser_suites_total,
            "orphan_browser_scripts_count": orphan_browser_scripts_count,
            "missing_registered_suites_count": missing_registered_suites_count,
            "fragile_vm_files_count": fragile_vm_files_count,
            "fragile_new_function_files_count": fragile_new_function_files_count,
            "fragile_fake_dom_files_count": fragile_fake_dom_files_count,
            "fragile_any_files_count": fragile_any_files_count,
            "utf8_bom_files_count": utf8_bom_files_count,
            "empty_test_files_count": empty_test_files_count,
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def _check_verify_patches(
    ops_dir: Path,
    repo_root: Path,
    patch_dir: Path | None,
    pattern: str,
    timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
) -> dict[str, Any]:
    if patch_dir is None:
        return {
            "status": "skipped",
            "elapsed_ms": 0.0,
            "summary": {"reason": "--patch-dir not provided"},
            "_hard_failures": [],
            "_warnings": [],
        }

    script = ops_dir / "r20-verify-patches.py"
    if not script.is_file():
        return {
            "status": "tool_missing",
            "elapsed_ms": 0.0,
            "summary": {
                "reason": "r20-verify-patches.py not found in ops directory",
                "expected_path": str(script),
                "patch_dir": str(patch_dir),
            },
            "_hard_failures": [],
            "_warnings": [
                {
                    "check": "verify_patches",
                    "code": "TOOL_MISSING",
                    "message": f"Missing {script.name}; patch wave verification degraded.",
                }
            ],
        }

    cmd = [
        sys.executable,
        "-B",
        str(script),
        "--repo",
        str(repo_root),
        "--patch-dir",
        str(patch_dir),
        "--pattern",
        pattern,
    ]
    try:
        rc, stdout, stderr, elapsed_ms = _run_cmd(cmd, timeout_s=timeout_s)
    except ToolTimeout as exc:
        return _timeout_result("verify_patches", "r20-verify-patches.py", exc)
    if rc == EXIT_INPUT:
        raise InputError(f"r20-verify-patches.py input error: {stderr.strip() or stdout.strip()}")

    try:
        report = _parse_json_stdout(stdout, "r20-verify-patches.py")
    except Exception as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": elapsed_ms,
            "summary": {"error": f"Failed to parse output: {exc}", "exit_code": rc},
            "_hard_failures": [
                {
                    "check": "verify_patches",
                    "code": "TOOL_PARSE_ERROR",
                    "message": f"r20-verify-patches.py invalid JSON output (exit {rc}): {exc}",
                }
            ],
            "_warnings": [],
        }

    summary_obj = report.get("summary")
    summary = summary_obj if isinstance(summary_obj, dict) else {}
    schema_errors: list[str] = []
    if not isinstance(summary_obj, dict):
        schema_errors.append("summary must be an object")
    pass_raw = summary.get("pass")
    if "pass" not in summary:
        schema_errors.append("summary.pass is missing")
    elif not isinstance(pass_raw, bool):
        schema_errors.append(
            f"summary.pass must be a JSON boolean, got {type(pass_raw).__name__}: {pass_raw!r}"
        )
    if schema_errors:
        return _schema_error_result(
            "verify_patches", "r20-verify-patches.py", elapsed_ms, schema_errors, rc
        )
    passed: bool = pass_raw

    conflicts = int(summary.get("conflicts", 0) or 0)
    point_light_added = int(summary.get("point_light_added", 0) or 0)
    frozen_touches = int(summary.get("frozen_file_touches", 0) or 0)
    dotenv_files = int(summary.get("dotenv_files", 0) or 0)
    large_files = int(summary.get("large_file_violations", 0) or 0)
    bom_violations = int(summary.get("bom_violations", 0) or 0)
    whitespace_issues = int(summary.get("whitespace_issues", 0) or 0)
    patches_failed = int(summary.get("patches_failed", 0) or 0)
    overlaps = int(summary.get("overlapping_patch_pairs", 0) or 0)

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    if conflicts > 0:
        hard_failures.append(
            {
                "check": "verify_patches",
                "code": "PATCH_CONFLICT",
                "message": f"{conflicts} patch conflict(s) detected.",
            }
        )
    if point_light_added > 0:
        hard_failures.append(
            {
                "check": "verify_patches",
                "code": "PATCH_POINT_LIGHT_REDLINE",
                "message": f"{point_light_added} PointLight addition(s) in patches.",
            }
        )
    if frozen_touches > 0:
        hard_failures.append(
            {
                "check": "verify_patches",
                "code": "PATCH_FROZEN_FILE_TOUCHED",
                "message": f"{frozen_touches} frozen file modification(s) in patches.",
            }
        )
    if dotenv_files > 0 or large_files > 0 or bom_violations > 0 or whitespace_issues > 0:
        hard_failures.append(
            {
                "check": "verify_patches",
                "code": "PATCH_REDLINE_VIOLATION",
                "message": (
                    f"dotenv={dotenv_files}, large_files={large_files}, "
                    f"bom={bom_violations}, whitespace={whitespace_issues}"
                ),
            }
        )
    if (not passed or rc != 0 or patches_failed > 0) and not hard_failures:
        hard_failures.append(
            {
                "check": "verify_patches",
                "code": "PATCH_VERIFY_FAILED",
                "message": f"r20-verify-patches.py failed (exit={rc}, patches_failed={patches_failed}).",
            }
        )

    if overlaps > 0 and not hard_failures:
        warnings.append(
            {
                "check": "verify_patches",
                "code": "PATCH_OVERLAP_MATRIX",
                "message": f"{overlaps} overlapping patch pair(s) (applied cleanly in order).",
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "patches_total": int(summary.get("patches_total", 0) or 0),
            "patches_passed": int(summary.get("patches_passed", 0) or 0),
            "patches_failed": patches_failed,
            "conflicts": conflicts,
            "redline_violations": int(summary.get("redline_violations", 0) or 0),
            "point_light_added": point_light_added,
            "frozen_file_touches": frozen_touches,
            "overlapping_patch_pairs": overlaps,
            "pass": passed,
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def _check_audit_economy_ui(
    ops_dir: Path,
    repo_root: Path,
    strict_economy_ui: bool = False,
    timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
) -> dict[str, Any]:
    script = ops_dir / "r20-audit-economy-ui.py"
    if not script.is_file():
        return {
            "status": "tool_missing",
            "elapsed_ms": 0.0,
            "summary": {
                "reason": "r20-audit-economy-ui.py not found in ops directory",
                "expected_path": str(script),
            },
            "_hard_failures": [],
            "_warnings": [
                {
                    "check": "audit_economy_ui",
                    "code": "TOOL_MISSING",
                    "message": f"Missing {script.name}; economy & UI redline audit degraded.",
                }
            ],
        }

    cmd = [sys.executable, "-B", str(script), "--repo", str(repo_root)]
    try:
        rc, stdout, stderr, elapsed_ms = _run_cmd(cmd, timeout_s=timeout_s)
    except ToolTimeout as exc:
        return _timeout_result("audit_economy_ui", "r20-audit-economy-ui.py", exc)
    if rc == EXIT_INPUT:
        raise InputError(
            f"r20-audit-economy-ui.py input error: {stderr.strip() or stdout.strip()}"
        )

    try:
        report = _parse_json_stdout(stdout, "r20-audit-economy-ui.py")
    except Exception as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": elapsed_ms,
            "summary": {"error": f"Failed to parse output: {exc}", "exit_code": rc},
            "_hard_failures": [
                {
                    "check": "audit_economy_ui",
                    "code": "TOOL_PARSE_ERROR",
                    "message": f"r20-audit-economy-ui.py invalid JSON output (exit {rc}): {exc}",
                }
            ],
            "_warnings": [],
        }

    schema_errors: list[str] = []
    report_status = report.get("status")
    if report_status not in VALID_CHECK_STATUSES:
        schema_errors.append("status must be one of pass/warn/fail")
    if not isinstance(report.get("summary"), dict):
        schema_errors.append("summary must be an object")
    checks_list = report.get("checks")
    checks_by_id: dict[str, dict[str, Any]] = {}
    if not isinstance(checks_list, list):
        schema_errors.append("checks must be a list")
    else:
        for idx, item in enumerate(checks_list):
            if not isinstance(item, dict):
                schema_errors.append(f"checks[{idx}] must be an object")
                continue
            cid = item.get("id")
            if not isinstance(cid, str) or not cid:
                schema_errors.append(f"checks[{idx}].id must be a non-empty string")
                continue
            if item.get("status") not in VALID_CHECK_STATUSES:
                schema_errors.append(f"checks[{cid}].status must be one of pass/warn/fail")
            if not isinstance(item.get("findings"), list):
                schema_errors.append(f"checks[{cid}].findings must be a list")
            checks_by_id[cid] = item
        for required_id in ECONOMY_UI_REQUIRED_CHECKS:
            if required_id not in checks_by_id:
                schema_errors.append(f"checks missing required check id: {required_id}")

    if schema_errors:
        return _schema_error_result(
            "audit_economy_ui", "r20-audit-economy-ui.py", elapsed_ms, schema_errors, rc
        )

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    check_summaries: dict[str, dict[str, Any]] = {}

    for cid in ECONOMY_UI_REQUIRED_CHECKS:
        item = checks_by_id[cid]
        findings = item["findings"]
        rules = sorted(
            {
                str(finding.get("rule", ""))
                for finding in findings
                if isinstance(finding, dict) and finding.get("rule")
            }
        )
        check_summaries[cid] = {
            "status": item["status"],
            "findings_count": len(findings),
            "rules": rules,
        }

    for cid in ECONOMY_UI_REDLINE_CHECKS:
        item = checks_by_id[cid]
        findings = item["findings"]
        if item["status"] == "fail" or findings:
            code = (
                "HARDCODED_PRICE_DRIFT"
                if cid == "hardcoded_price_drift"
                else "REQUIRE_PAID_GEAR_INTEGRITY"
            )
            hard_failures.append(
                {
                    "check": "audit_economy_ui",
                    "code": code,
                    "message": (
                        f"{cid} reported {len(findings)} finding(s) "
                        f"(status={item['status']}); redline violation."
                    ),
                }
            )

    for cid in ECONOMY_UI_SOFT_CHECKS:
        item = checks_by_id[cid]
        findings = item["findings"]
        if item["status"] in ("fail", "warn") or findings:
            code = (
                "UNPROTECTED_POINTER_CAPTURE"
                if cid == "unprotected_pointer_capture"
                else "HUD_VIEWPORT_BREAKPOINT_RISK"
            )
            base_message = f"{cid} reported {len(findings)} finding(s) (status={item['status']})."
            if strict_economy_ui:
                hard_failures.append(
                    {
                        "check": "audit_economy_ui",
                        "code": code,
                        "message": f"{base_message} Escalated to FAIL by --strict-economy-ui.",
                    }
                )
            else:
                warnings.append(
                    {
                        "check": "audit_economy_ui",
                        "code": code,
                        "message": (
                            f"{base_message} Recorded as WARN "
                            "(use --strict-economy-ui to escalate)."
                        ),
                    }
                )

    if rc != 0 and not hard_failures and not warnings:
        hard_failures.append(
            {
                "check": "audit_economy_ui",
                "code": "NONZERO_EXIT",
                "message": f"r20-audit-economy-ui.py exited with {rc} without mapped findings.",
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    total_findings = sum(
        check_summaries[cid]["findings_count"] for cid in ECONOMY_UI_REQUIRED_CHECKS
    )
    checks_failed = sum(
        1 for cid in ECONOMY_UI_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "fail"
    )
    checks_warned = sum(
        1 for cid in ECONOMY_UI_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "warn"
    )
    checks_passed = sum(
        1 for cid in ECONOMY_UI_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "pass"
    )

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "tool_status": report_status,
            "strict_economy_ui": strict_economy_ui,
            "checks_total": len(ECONOMY_UI_REQUIRED_CHECKS),
            "checks_passed": checks_passed,
            "checks_warned": checks_warned,
            "checks_failed": checks_failed,
            "findings_total": total_findings,
            "checks": check_summaries,
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def _check_audit_deadwires(
    ops_dir: Path,
    repo_root: Path,
    strict_deadwires: bool = False,
    timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
) -> dict[str, Any]:
    script = ops_dir / "r20-audit-deadwires.py"
    if not script.is_file():
        return {
            "status": "tool_missing",
            "elapsed_ms": 0.0,
            "summary": {
                "reason": "r20-audit-deadwires.py not found in ops directory",
                "expected_path": str(script),
            },
            "_hard_failures": [],
            "_warnings": [
                {
                    "check": "audit_deadwires",
                    "code": "TOOL_MISSING",
                    "message": f"Missing {script.name}; dead-wire & orphan-wiring audit degraded.",
                }
            ],
        }

    cmd = [sys.executable, "-B", str(script), "--repo", str(repo_root)]
    try:
        rc, stdout, stderr, elapsed_ms = _run_cmd(cmd, timeout_s=timeout_s)
    except ToolTimeout as exc:
        return _timeout_result("audit_deadwires", "r20-audit-deadwires.py", exc)
    if rc == EXIT_INPUT:
        raise InputError(f"r20-audit-deadwires.py input error: {stderr.strip() or stdout.strip()}")

    try:
        report = _parse_json_stdout(stdout, "r20-audit-deadwires.py")
    except Exception as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": elapsed_ms,
            "summary": {"error": f"Failed to parse output: {exc}", "exit_code": rc},
            "_hard_failures": [
                {
                    "check": "audit_deadwires",
                    "code": "TOOL_PARSE_ERROR",
                    "message": f"r20-audit-deadwires.py invalid JSON output (exit {rc}): {exc}",
                }
            ],
            "_warnings": [],
        }

    schema_errors: list[str] = []
    report_status = report.get("status")
    if report_status not in VALID_CHECK_STATUSES:
        schema_errors.append("status must be one of pass/warn/fail")
    summary_obj = report.get("summary")
    if not isinstance(summary_obj, dict):
        schema_errors.append("summary must be an object")
    elif not _is_strict_int(summary_obj.get("total_findings")):
        schema_errors.append("summary.total_findings must be an integer")
    checks_obj = report.get("checks")
    checks_by_id: dict[str, dict[str, Any]] = {}
    if not isinstance(checks_obj, dict):
        schema_errors.append("checks must be an object")
    else:
        for cid in DEADWIRES_REQUIRED_CHECKS:
            item = checks_obj.get(cid)
            if not isinstance(item, dict):
                schema_errors.append(f"checks.{cid} must be an object")
                continue
            if item.get("id") != cid:
                schema_errors.append(f"checks.{cid}.id must equal {cid!r}")
            if item.get("status") not in VALID_CHECK_STATUSES:
                schema_errors.append(f"checks.{cid}.status must be one of pass/warn/fail")
            count = item.get("count")
            if not _is_strict_int(count) or count < 0:
                schema_errors.append(f"checks.{cid}.count must be a non-negative integer")
            findings = item.get("findings")
            if not isinstance(findings, list):
                schema_errors.append(f"checks.{cid}.findings must be a list")
            else:
                if _is_strict_int(count) and count != len(findings):
                    schema_errors.append(
                        f"checks.{cid}.count must equal len(findings) ({count} != {len(findings)})"
                    )
                for idx, finding in enumerate(findings):
                    if not isinstance(finding, dict):
                        schema_errors.append(f"checks.{cid}.findings[{idx}] must be an object")
                        continue
                    if not isinstance(finding.get("rule"), str):
                        schema_errors.append(
                            f"checks.{cid}.findings[{idx}].rule must be a string"
                        )
                    if not isinstance(finding.get("file"), str):
                        schema_errors.append(
                            f"checks.{cid}.findings[{idx}].file must be a string"
                        )
                    if not _is_strict_int(finding.get("line")):
                        schema_errors.append(
                            f"checks.{cid}.findings[{idx}].line must be an integer"
                        )
                    if not isinstance(finding.get("snippet"), str):
                        schema_errors.append(
                            f"checks.{cid}.findings[{idx}].snippet must be a string"
                        )
            checks_by_id[cid] = item

    if schema_errors:
        return _schema_error_result(
            "audit_deadwires", "r20-audit-deadwires.py", elapsed_ms, schema_errors, rc
        )

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    check_summaries: dict[str, dict[str, Any]] = {}

    for cid in DEADWIRES_REQUIRED_CHECKS:
        item = checks_by_id[cid]
        findings = item["findings"]
        rules = sorted(
            {
                str(finding.get("rule", ""))
                for finding in findings
                if isinstance(finding, dict) and finding.get("rule")
            }
        )
        count = int(item["count"])
        check_summaries[cid] = {
            "status": item["status"],
            "findings_count": count,
            "rules": rules,
        }
        if count <= 0:
            continue
        code = DEADWIRES_FAILURE_CODES[cid]
        if strict_deadwires and cid in DEADWIRES_ESCALATED_CHECKS:
            hard_failures.append(
                {
                    "check": "audit_deadwires",
                    "code": code,
                    "message": (
                        f"{cid} reported {count} finding(s) (status={item['status']}). "
                        "Escalated to FAIL by --strict-deadwires."
                    ),
                }
            )
        else:
            suffix = (
                " Advisory check; remains WARN even under --strict-deadwires."
                if cid in DEADWIRES_ADVISORY_CHECKS
                else " Recorded as WARN (use --strict-deadwires to escalate)."
            )
            warnings.append(
                {
                    "check": "audit_deadwires",
                    "code": code,
                    "message": (
                        f"{cid} reported {count} finding(s) (status={item['status']}).{suffix}"
                    ),
                }
            )

    if rc != 0:
        hard_failures.append(
            {
                "check": "audit_deadwires",
                "code": "NONZERO_EXIT",
                "message": f"r20-audit-deadwires.py exited with {rc}.",
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    total_findings = sum(
        check_summaries[cid]["findings_count"] for cid in DEADWIRES_REQUIRED_CHECKS
    )
    checks_failed = sum(
        1 for cid in DEADWIRES_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "fail"
    )
    checks_warned = sum(
        1 for cid in DEADWIRES_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "warn"
    )
    checks_passed = sum(
        1 for cid in DEADWIRES_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "pass"
    )

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "tool_status": report_status,
            "strict_deadwires": strict_deadwires,
            "checks_total": len(DEADWIRES_REQUIRED_CHECKS),
            "checks_passed": checks_passed,
            "checks_warned": checks_warned,
            "checks_failed": checks_failed,
            "findings_total": total_findings,
            "checks": check_summaries,
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def _check_audit_i18n_a11y(
    ops_dir: Path,
    repo_root: Path,
    strict_i18n_a11y: bool = False,
    timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
) -> dict[str, Any]:
    script = ops_dir / "r20-audit-i18n-a11y.py"
    if not script.is_file():
        return {
            "status": "tool_missing",
            "elapsed_ms": 0.0,
            "summary": {
                "reason": "r20-audit-i18n-a11y.py not found in ops directory",
                "expected_path": str(script),
            },
            "_hard_failures": [],
            "_warnings": [
                {
                    "check": "audit_i18n_a11y",
                    "code": "TOOL_MISSING",
                    "message": f"Missing {script.name}; i18n & accessibility audit degraded.",
                }
            ],
        }

    cmd = [sys.executable, "-B", str(script), "--repo", str(repo_root)]
    try:
        rc, stdout, stderr, elapsed_ms = _run_cmd(cmd, timeout_s=timeout_s)
    except ToolTimeout as exc:
        return _timeout_result("audit_i18n_a11y", "r20-audit-i18n-a11y.py", exc)
    if rc == EXIT_INPUT:
        raise InputError(
            f"r20-audit-i18n-a11y.py input error: {stderr.strip() or stdout.strip()}"
        )

    try:
        report = _parse_json_stdout(stdout, "r20-audit-i18n-a11y.py")
    except Exception as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": elapsed_ms,
            "summary": {"error": f"Failed to parse output: {exc}", "exit_code": rc},
            "_hard_failures": [
                {
                    "check": "audit_i18n_a11y",
                    "code": "TOOL_PARSE_ERROR",
                    "message": f"r20-audit-i18n-a11y.py invalid JSON output (exit {rc}): {exc}",
                }
            ],
            "_warnings": [],
        }

    schema_errors: list[str] = []
    report_status = report.get("status")
    if report_status not in VALID_CHECK_STATUSES:
        schema_errors.append("status must be one of pass/warn/fail")
    summary_obj = report.get("summary")
    findings_by_check: dict[str, Any] = {}
    if not isinstance(summary_obj, dict):
        schema_errors.append("summary must be an object")
    else:
        if not _is_strict_int(summary_obj.get("findings_total")):
            schema_errors.append("summary.findings_total must be an integer")
        fbc = summary_obj.get("findings_by_check")
        if not isinstance(fbc, dict):
            schema_errors.append("summary.findings_by_check must be an object")
        else:
            findings_by_check = fbc
            for cid in I18N_A11Y_REQUIRED_CHECKS:
                count = fbc.get(cid)
                if not _is_strict_int(count) or count < 0:
                    schema_errors.append(
                        f"summary.findings_by_check.{cid} must be a non-negative integer"
                    )
    checks_obj = report.get("checks")
    checks_by_id: dict[str, dict[str, Any]] = {}
    if not isinstance(checks_obj, dict):
        schema_errors.append("checks must be an object")
    else:
        for cid in I18N_A11Y_REQUIRED_CHECKS:
            item = checks_obj.get(cid)
            if not isinstance(item, dict):
                schema_errors.append(f"checks.{cid} must be an object")
                continue
            if item.get("id") != cid:
                schema_errors.append(f"checks.{cid}.id must equal {cid!r}")
            if item.get("status") not in VALID_CHECK_STATUSES:
                schema_errors.append(f"checks.{cid}.status must be one of pass/warn/fail")
            count = item.get("finding_count")
            if not _is_strict_int(count) or count < 0:
                schema_errors.append(f"checks.{cid}.finding_count must be a non-negative integer")
            findings = item.get("findings")
            if not isinstance(findings, list):
                schema_errors.append(f"checks.{cid}.findings must be a list")
            else:
                if _is_strict_int(count) and count != len(findings):
                    schema_errors.append(
                        f"checks.{cid}.finding_count must equal len(findings) "
                        f"({count} != {len(findings)})"
                    )
                if _is_strict_int(findings_by_check.get(cid)) and findings_by_check.get(cid) != len(findings):
                    schema_errors.append(
                        f"summary.findings_by_check.{cid} must equal len(findings) "
                        f"({findings_by_check.get(cid)} != {len(findings)})"
                    )
                required_fields = I18N_A11Y_FINDING_REQUIRED_FIELDS[cid]
                for idx, finding in enumerate(findings):
                    if not isinstance(finding, dict):
                        schema_errors.append(f"checks.{cid}.findings[{idx}] must be an object")
                        continue
                    if not isinstance(finding.get("file"), str) or not finding.get("file"):
                        schema_errors.append(
                            f"checks.{cid}.findings[{idx}].file must be a non-empty string"
                        )
                    line = finding.get("line")
                    if not _is_strict_int(line) or line < 1:
                        schema_errors.append(
                            f"checks.{cid}.findings[{idx}].line must be a positive integer"
                        )
                    for field in required_fields:
                        value = finding.get(field)
                        if field in ("leaked_segments", "missing_attrs", "terms"):
                            if not isinstance(value, list):
                                schema_errors.append(
                                    f"checks.{cid}.findings[{idx}].{field} must be a list"
                                )
                        elif not isinstance(value, str):
                            schema_errors.append(
                                f"checks.{cid}.findings[{idx}].{field} must be a string"
                            )
            checks_by_id[cid] = item

    if schema_errors:
        return _schema_error_result(
            "audit_i18n_a11y", "r20-audit-i18n-a11y.py", elapsed_ms, schema_errors, rc
        )

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    check_summaries: dict[str, dict[str, Any]] = {}

    for cid in I18N_A11Y_REQUIRED_CHECKS:
        item = checks_by_id[cid]
        count = int(item["finding_count"])
        check_summaries[cid] = {
            "status": item["status"],
            "findings_count": count,
        }
        if count <= 0:
            continue
        code = I18N_A11Y_FAILURE_CODES[cid]
        if cid in I18N_A11Y_REDLINE_CHECKS:
            hard_failures.append(
                {
                    "check": "audit_i18n_a11y",
                    "code": code,
                    "message": (
                        f"{cid} reported {count} finding(s) (status={item['status']}); "
                        "redline violation."
                    ),
                }
            )
        elif strict_i18n_a11y:
            hard_failures.append(
                {
                    "check": "audit_i18n_a11y",
                    "code": code,
                    "message": (
                        f"{cid} reported {count} finding(s) (status={item['status']}). "
                        "Escalated to FAIL by --strict-i18n-a11y."
                    ),
                }
            )
        else:
            warnings.append(
                {
                    "check": "audit_i18n_a11y",
                    "code": code,
                    "message": (
                        f"{cid} reported {count} finding(s) (status={item['status']}). "
                        "Recorded as WARN (use --strict-i18n-a11y to escalate)."
                    ),
                }
            )

    if rc != 0:
        hard_failures.append(
            {
                "check": "audit_i18n_a11y",
                "code": "NONZERO_EXIT",
                "message": f"r20-audit-i18n-a11y.py exited with {rc}.",
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    total_findings = sum(
        check_summaries[cid]["findings_count"] for cid in I18N_A11Y_REQUIRED_CHECKS
    )
    checks_failed = sum(
        1 for cid in I18N_A11Y_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "fail"
    )
    checks_warned = sum(
        1 for cid in I18N_A11Y_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "warn"
    )
    checks_passed = sum(
        1 for cid in I18N_A11Y_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "pass"
    )

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "tool_status": report_status,
            "strict_i18n_a11y": strict_i18n_a11y,
            "checks_total": len(I18N_A11Y_REQUIRED_CHECKS),
            "checks_passed": checks_passed,
            "checks_warned": checks_warned,
            "checks_failed": checks_failed,
            "findings_total": total_findings,
            "checks": check_summaries,
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def _check_audit_perf_static(
    ops_dir: Path,
    repo_root: Path,
    strict_perf_static: bool = False,
    timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
) -> dict[str, Any]:
    script = ops_dir / "r20-audit-perf-static.py"
    if not script.is_file():
        return {
            "status": "tool_missing",
            "elapsed_ms": 0.0,
            "summary": {
                "reason": "r20-audit-perf-static.py not found in ops directory",
                "expected_path": str(script),
            },
            "_hard_failures": [],
            "_warnings": [
                {
                    "check": "audit_perf_static",
                    "code": "TOOL_MISSING",
                    "message": f"Missing {script.name}; static performance ratchet audit degraded.",
                }
            ],
        }

    # Never forward --strict to the child tool; escalation is controlled solely by
    # the aggregator through strict_perf_static.
    cmd = [sys.executable, "-B", str(script), "--repo", str(repo_root)]
    try:
        rc, stdout, stderr, elapsed_ms = _run_cmd(cmd, timeout_s=timeout_s)
    except ToolTimeout as exc:
        return _timeout_result("audit_perf_static", "r20-audit-perf-static.py", exc)
    if rc == EXIT_INPUT:
        raise InputError(
            f"r20-audit-perf-static.py input error: {stderr.strip() or stdout.strip()}"
        )

    try:
        report = _parse_json_stdout(stdout, "r20-audit-perf-static.py")
    except Exception as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": elapsed_ms,
            "summary": {"error": f"Failed to parse output: {exc}", "exit_code": rc},
            "_hard_failures": [
                {
                    "check": "audit_perf_static",
                    "code": "TOOL_PARSE_ERROR",
                    "message": (
                        f"r20-audit-perf-static.py invalid JSON output (exit {rc}): {exc}"
                    ),
                }
            ],
            "_warnings": [],
        }

    schema_errors: list[str] = []
    report_status = report.get("status")
    if report_status not in VALID_CHECK_STATUSES:
        schema_errors.append("status must be one of pass/warn/fail")

    summary_obj = report.get("summary")
    if not isinstance(summary_obj, dict):
        schema_errors.append("summary must be an object")

    checks_obj = report.get("checks")
    checks_by_id: dict[str, dict[str, Any]] = {}
    if not isinstance(checks_obj, dict):
        schema_errors.append("checks must be an object")
    else:
        for cid in PERF_STATIC_REQUIRED_CHECKS:
            item = checks_obj.get(cid)
            if not isinstance(item, dict):
                schema_errors.append(f"checks.{cid} must be an object")
                continue
            checks_by_id[cid] = item
            if item.get("name") != cid:
                schema_errors.append(f"checks.{cid}.name must equal {cid!r}")
            if item.get("status") not in VALID_CHECK_STATUSES:
                schema_errors.append(f"checks.{cid}.status must be one of pass/warn/fail")
            if cid == "frustum_culled_false_ratchet":
                for int_field in ("budget", "total_sites", "file_count", "over_by"):
                    val = item.get(int_field)
                    if not _is_strict_int(val) or val < 0:
                        schema_errors.append(
                            f"checks.{cid}.{int_field} must be a non-negative integer"
                        )
                exceeded = item.get("exceeded")
                if not isinstance(exceeded, bool):
                    schema_errors.append(f"checks.{cid}.exceeded must be a boolean")
                files = item.get("files")
                if not isinstance(files, list):
                    schema_errors.append(f"checks.{cid}.files must be a list")
                else:
                    file_count = item.get("file_count")
                    if _is_strict_int(file_count) and len(files) != file_count:
                        schema_errors.append(
                            f"checks.{cid}.files length must equal file_count "
                            f"({len(files)} != {file_count})"
                        )
                    for idx, entry in enumerate(files):
                        if not isinstance(entry, dict):
                            schema_errors.append(f"checks.{cid}.files[{idx}] must be an object")
                            continue
                        if not isinstance(entry.get("file"), str) or not entry.get("file"):
                            schema_errors.append(
                                f"checks.{cid}.files[{idx}].file must be a non-empty string"
                            )
                        sites = entry.get("sites")
                        if not _is_strict_int(sites) or sites < 1:
                            schema_errors.append(
                                f"checks.{cid}.files[{idx}].sites must be a positive integer"
                            )
                        lines = entry.get("lines")
                        if not isinstance(lines, list):
                            schema_errors.append(f"checks.{cid}.files[{idx}].lines must be a list")
                        else:
                            if _is_strict_int(sites) and len(lines) != sites:
                                schema_errors.append(
                                    f"checks.{cid}.files[{idx}].lines length must equal sites "
                                    f"({len(lines)} != {sites})"
                                )
                            for lidx, line_no in enumerate(lines):
                                if not _is_strict_int(line_no) or line_no < 1:
                                    schema_errors.append(
                                        f"checks.{cid}.files[{idx}].lines[{lidx}] "
                                        "must be a positive integer"
                                    )
                budget = item.get("budget")
                total_sites = item.get("total_sites")
                over_by = item.get("over_by")
                if (
                    isinstance(exceeded, bool)
                    and _is_strict_int(budget)
                    and _is_strict_int(total_sites)
                    and exceeded != (total_sites > budget)
                ):
                    schema_errors.append(
                        f"checks.{cid}.exceeded must equal (total_sites > budget)"
                    )
                if (
                    _is_strict_int(budget)
                    and _is_strict_int(total_sites)
                    and _is_strict_int(over_by)
                    and over_by != max(0, total_sites - budget)
                ):
                    schema_errors.append(
                        f"checks.{cid}.over_by must equal max(0, total_sites - budget)"
                    )
            else:
                count = item.get("count")
                if not _is_strict_int(count) or count < 0:
                    schema_errors.append(f"checks.{cid}.count must be a non-negative integer")
                hotspots = item.get("hotspots")
                if not isinstance(hotspots, list):
                    schema_errors.append(f"checks.{cid}.hotspots must be a list")
                else:
                    if _is_strict_int(count) and len(hotspots) != count:
                        schema_errors.append(
                            f"checks.{cid}.hotspots length must equal count "
                            f"({len(hotspots)} != {count})"
                        )
                    for idx, hotspot in enumerate(hotspots):
                        if not isinstance(hotspot, dict):
                            schema_errors.append(f"checks.{cid}.hotspots[{idx}] must be an object")
                            continue
                        if not isinstance(hotspot.get("file"), str) or not hotspot.get("file"):
                            schema_errors.append(
                                f"checks.{cid}.hotspots[{idx}].file must be a non-empty string"
                            )
                        line = hotspot.get("line")
                        if not _is_strict_int(line) or line < 1:
                            schema_errors.append(
                                f"checks.{cid}.hotspots[{idx}].line must be a positive integer"
                            )
                        if not isinstance(hotspot.get("snippet"), str):
                            schema_errors.append(
                                f"checks.{cid}.hotspots[{idx}].snippet must be a string"
                            )
                        if cid == "dom_write_then_rect_reflow":
                            pw = hotspot.get("preceding_write")
                            if not isinstance(pw, dict):
                                schema_errors.append(
                                    f"checks.{cid}.hotspots[{idx}].preceding_write must be an object"
                                )
                            else:
                                pw_line = pw.get("line")
                                if not _is_strict_int(pw_line) or pw_line < 1:
                                    schema_errors.append(
                                        f"checks.{cid}.hotspots[{idx}].preceding_write.line "
                                        "must be a positive integer"
                                    )
                                if not isinstance(pw.get("op"), str) or not pw.get("op"):
                                    schema_errors.append(
                                        f"checks.{cid}.hotspots[{idx}].preceding_write.op "
                                        "must be a non-empty string"
                                    )
                                pw_dist = pw.get("line_distance")
                                if not _is_strict_int(pw_dist) or pw_dist < 0:
                                    schema_errors.append(
                                        f"checks.{cid}.hotspots[{idx}].preceding_write.line_distance "
                                        "must be a non-negative integer"
                                    )

    if isinstance(summary_obj, dict):
        summary_status = summary_obj.get("status")
        if summary_status is not None:
            if summary_status not in VALID_CHECK_STATUSES:
                schema_errors.append("summary.status must be one of pass/warn/fail")
            elif (
                report_status in VALID_CHECK_STATUSES and summary_status != report_status
            ):
                schema_errors.append("summary.status must equal status")
        for list_field in ("failed_checks", "warned_checks"):
            list_val = summary_obj.get(list_field)
            if not isinstance(list_val, list) or not all(isinstance(x, str) for x in list_val):
                schema_errors.append(f"summary.{list_field} must be a list of strings")
        summary_int_fields = (
            "hotspot_count",
            "frustum_culled_false_sites",
            "frustum_culled_false_files",
            "frustum_culled_false_budget",
            "innerhtml_concat_churn",
            "hud_json_stringify_dirty_check",
            "dom_write_then_rect_reflow",
        )
        for int_field in summary_int_fields:
            val = summary_obj.get(int_field)
            if not _is_strict_int(val) or val < 0:
                schema_errors.append(f"summary.{int_field} must be a non-negative integer")

        soft_counts: list[int] = []
        for cid in PERF_STATIC_SOFT_CHECKS:
            sc = summary_obj.get(cid)
            item_count = checks_by_id.get(cid, {}).get("count")
            if _is_strict_int(sc) and _is_strict_int(item_count) and sc != item_count:
                schema_errors.append(
                    f"summary.{cid} must equal checks.{cid}.count ({sc} != {item_count})"
                )
            if _is_strict_int(item_count):
                soft_counts.append(item_count)
        hs = summary_obj.get("hotspot_count")
        if _is_strict_int(hs) and len(soft_counts) == len(PERF_STATIC_SOFT_CHECKS):
            if hs != sum(soft_counts):
                schema_errors.append(
                    "summary.hotspot_count must equal sum of soft check counts "
                    f"({hs} != {sum(soft_counts)})"
                )
        sb = summary_obj.get("frustum_culled_false_budget")
        cb = checks_by_id.get("frustum_culled_false_ratchet", {}).get("budget")
        if _is_strict_int(sb) and _is_strict_int(cb) and sb != cb:
            schema_errors.append(
                "summary.frustum_culled_false_budget must equal "
                f"checks.frustum_culled_false_ratchet.budget ({sb} != {cb})"
            )

    if schema_errors:
        return _schema_error_result(
            "audit_perf_static", "r20-audit-perf-static.py", elapsed_ms, schema_errors, rc
        )

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    check_summaries: dict[str, dict[str, Any]] = {}

    ratchet = checks_by_id["frustum_culled_false_ratchet"]
    ratchet_sites = int(ratchet["total_sites"])
    ratchet_budget = int(ratchet["budget"])
    ratchet_failed = (
        ratchet["exceeded"] is True
        or ratchet["status"] == "fail"
        or ratchet_sites > PERF_STATIC_DEFAULT_MAX_FRUSTUM_FALSE
    )
    check_summaries["frustum_culled_false_ratchet"] = {
        "status": ratchet["status"],
        "sites": ratchet_sites,
        "budget": ratchet_budget,
    }
    if ratchet_failed:
        hard_failures.append(
            {
                "check": "audit_perf_static",
                "code": PERF_STATIC_FAILURE_CODES["frustum_culled_false_ratchet"],
                "message": (
                    f"frustum_culled_false_ratchet reported {ratchet_sites} site(s) "
                    f"against budget {ratchet_budget} (status={ratchet['status']}, "
                    f"exceeded={ratchet['exceeded']}); redline violation (max "
                    f"{PERF_STATIC_DEFAULT_MAX_FRUSTUM_FALSE})."
                ),
            }
        )

    hotspot_count = 0
    for cid in PERF_STATIC_SOFT_CHECKS:
        item = checks_by_id[cid]
        count = int(item["count"])
        hotspot_count += count
        check_summaries[cid] = {
            "status": item["status"],
            "findings_count": count,
        }
        if count <= 0:
            continue
        code = PERF_STATIC_FAILURE_CODES[cid]
        if strict_perf_static:
            hard_failures.append(
                {
                    "check": "audit_perf_static",
                    "code": code,
                    "message": (
                        f"{cid} reported {count} hotspot(s) (status={item['status']}). "
                        "Escalated to FAIL by --strict-perf-static."
                    ),
                }
            )
        else:
            warnings.append(
                {
                    "check": "audit_perf_static",
                    "code": code,
                    "message": (
                        f"{cid} reported {count} hotspot(s) (status={item['status']}). "
                        "Recorded as WARN (use --strict-perf-static to escalate)."
                    ),
                }
            )

    if rc != 0 and not hard_failures:
        hard_failures.append(
            {
                "check": "audit_perf_static",
                "code": "NONZERO_EXIT",
                "message": (
                    f"r20-audit-perf-static.py exited with {rc} without a mapped failure."
                ),
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    checks_failed = sum(
        1 for cid in PERF_STATIC_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "fail"
    )
    checks_warned = sum(
        1 for cid in PERF_STATIC_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "warn"
    )
    checks_passed = sum(
        1 for cid in PERF_STATIC_REQUIRED_CHECKS if checks_by_id[cid]["status"] == "pass"
    )

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "tool_status": report_status,
            "strict_perf_static": strict_perf_static,
            "checks_total": len(PERF_STATIC_REQUIRED_CHECKS),
            "checks_passed": checks_passed,
            "checks_warned": checks_warned,
            "checks_failed": checks_failed,
            "frustum_culled_false_sites": ratchet_sites,
            "frustum_culled_false_budget": ratchet_budget,
            "hotspot_count": hotspot_count,
            "checks": check_summaries,
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def _check_git_and_build_info(
    repo_root: Path,
    dist_dir: Path,
    head_commit: str,
    timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    try:
        rc_st, out_st, err_st, _ = _run_cmd(
            ["git", "-C", str(repo_root), "-c", "core.quotepath=false", "status", "--porcelain"],
            timeout_s=timeout_s,
        )
    except ToolTimeout as exc:
        return {
            "status": "FAIL",
            "elapsed_ms": exc.elapsed_ms,
            "summary": {
                "error": f"git status timed out after {exc.timeout_s}s and was terminated",
                "timeout_s": exc.timeout_s,
            },
            "_hard_failures": [
                {
                    "check": "git_and_build_info",
                    "code": "TOOL_TIMEOUT",
                    "message": (
                        f"git status --porcelain did not finish within {exc.timeout_s}s "
                        "and was terminated."
                    ),
                }
            ],
            "_warnings": [],
        }
    if rc_st != 0:
        raise InputError(f"git status --porcelain failed: {err_st.strip()}")

    porcelain_lines = [line for line in out_st.splitlines() if line.strip()]
    working_tree_clean = len(porcelain_lines) == 0

    build_info_path = dist_dir / "build-info.json"
    field_checks: dict[str, dict[str, Any]] = {}
    build_info_errors: list[str] = []

    if not build_info_path.is_file():
        build_info_errors.append(f"Missing build-info.json at {build_info_path}")
    else:
        try:
            raw_bytes = build_info_path.read_bytes()
            if raw_bytes.startswith(b"\xef\xbb\xbf"):
                build_info_errors.append("build-info.json contains UTF-8 BOM")
            info = json.loads(raw_bytes.decode("utf-8"))
            if not isinstance(info, dict):
                raise ValueError("build-info.json root is not a JSON object")
        except Exception as exc:
            build_info_errors.append(f"Failed to parse build-info.json: {exc}")
            info = None

        if isinstance(info, dict):
            ver = info.get("version")
            ver_ok = isinstance(ver, str) and len(ver.strip()) > 0
            field_checks["version"] = {"ok": ver_ok, "actual": ver, "expected": "non-empty string"}
            if not ver_ok:
                build_info_errors.append(f"version invalid: {ver!r}")

            dirty = info.get("dirty")
            dirty_ok = dirty is False
            field_checks["dirty"] = {"ok": dirty_ok, "actual": dirty, "expected": False}
            if not dirty_ok:
                build_info_errors.append(f"dirty={dirty!r} (expected False)")

            target = info.get("target")
            target_ok = target == "public"
            field_checks["target"] = {"ok": target_ok, "actual": target, "expected": "public"}
            if not target_ok:
                build_info_errors.append(f"target={target!r} (expected 'public')")

            rsv = info.get("rawSourceVerified")
            rsv_ok = rsv is True
            field_checks["rawSourceVerified"] = {"ok": rsv_ok, "actual": rsv, "expected": True}
            if not rsv_ok:
                build_info_errors.append(f"rawSourceVerified={rsv!r} (expected True)")

            commit = info.get("commit")
            commit_ok = isinstance(commit, str) and commit == head_commit
            field_checks["commit"] = {"ok": commit_ok, "actual": commit, "expected": head_commit}
            if not commit_ok:
                build_info_errors.append(f"commit={commit!r} != HEAD {head_commit!r}")

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    if build_info_errors:
        hard_failures.append(
            {
                "check": "git_and_build_info",
                "code": "BUILD_INFO_FAILED",
                "message": "; ".join(build_info_errors),
            }
        )
    if not working_tree_clean:
        warnings.append(
            {
                "check": "git_and_build_info",
                "code": "DIRTY_WORKING_TREE",
                "message": f"git status --porcelain reported {len(porcelain_lines)} dirty path(s).",
            }
        )

    if hard_failures:
        status = "FAIL"
    elif warnings:
        status = "WARN"
    else:
        status = "PASS"

    return {
        "status": status,
        "elapsed_ms": elapsed_ms,
        "summary": {
            "head_commit": head_commit,
            "working_tree_clean": working_tree_clean,
            "dirty_paths_count": len(porcelain_lines),
            "dirty_paths_sample": porcelain_lines[:20],
            "build_info_path": str(build_info_path),
            "build_info_valid": len(build_info_errors) == 0,
            "build_info_fields": field_checks,
            "build_info_errors": build_info_errors,
        },
        "_hard_failures": hard_failures,
        "_warnings": warnings,
    }


def run_preflight(
    repo_root: Path,
    patch_dir: Path | None,
    pattern: str,
    dist_dir_arg: Path | None,
    strict_economy_ui: bool = False,
    tool_timeout_s: float = DEFAULT_TOOL_TIMEOUT_S,
    strict_deadwires: bool = False,
    strict_i18n_a11y: bool = False,
    strict_perf_static: bool = False,
) -> dict[str, Any]:
    t0 = time.perf_counter()

    if (
        not isinstance(tool_timeout_s, (int, float))
        or isinstance(tool_timeout_s, bool)
        or not math.isfinite(tool_timeout_s)
        or tool_timeout_s <= 0
    ):
        raise InputError(f"--tool-timeout-s must be a positive finite number: {tool_timeout_s!r}")
    timeout_s = float(tool_timeout_s)

    if not repo_root.is_dir():
        raise InputError(f"--repo is not an existing directory: {repo_root}")
    game_dir = repo_root / "方块长沙"
    if not game_dir.is_dir():
        raise InputError(f"--repo missing '方块长沙/' directory: {game_dir}")

    try:
        rc_head, out_head, err_head, _ = _run_cmd(
            ["git", "-C", str(repo_root), "rev-parse", "--verify", "HEAD"],
            timeout_s=timeout_s,
        )
    except ToolTimeout as exc:
        raise InputError(f"git rev-parse timed out after {exc.timeout_s}s") from exc
    if rc_head != 0 or not out_head.strip():
        raise InputError(
            f"--repo is not a valid git repository with HEAD: {err_head.strip() or repo_root}"
        )
    head_commit = out_head.strip()

    if patch_dir is not None and not patch_dir.is_dir():
        raise InputError(f"--patch-dir is not an existing directory: {patch_dir}")

    if dist_dir_arg is not None:
        if not dist_dir_arg.is_dir():
            raise InputError(f"--dist-dir is not an existing directory: {dist_dir_arg}")
        dist_dir = dist_dir_arg
    else:
        dist_dir = game_dir / "dist"

    ops_dir = Path(__file__).resolve().parent

    with concurrent.futures.ThreadPoolExecutor(max_workers=9) as pool:
        fut_health = pool.submit(_check_audit_health, ops_dir, repo_root, timeout_s)
        fut_assets = pool.submit(_check_audit_assets, ops_dir, repo_root, dist_dir_arg, timeout_s)
        fut_tests = pool.submit(_check_audit_tests, ops_dir, repo_root, timeout_s)
        fut_patches = pool.submit(
            _check_verify_patches, ops_dir, repo_root, patch_dir, pattern, timeout_s
        )
        fut_economy = pool.submit(
            _check_audit_economy_ui, ops_dir, repo_root, strict_economy_ui, timeout_s
        )
        fut_deadwires = pool.submit(
            _check_audit_deadwires, ops_dir, repo_root, strict_deadwires, timeout_s
        )
        fut_i18n_a11y = pool.submit(
            _check_audit_i18n_a11y, ops_dir, repo_root, strict_i18n_a11y, timeout_s
        )
        fut_perf_static = pool.submit(
            _check_audit_perf_static, ops_dir, repo_root, strict_perf_static, timeout_s
        )
        fut_git_bi = pool.submit(_check_git_and_build_info, repo_root, dist_dir, head_commit, timeout_s)

        res_health = fut_health.result()
        res_assets = fut_assets.result()
        res_tests = fut_tests.result()
        res_patches = fut_patches.result()
        res_economy = fut_economy.result()
        res_deadwires = fut_deadwires.result()
        res_i18n_a11y = fut_i18n_a11y.result()
        res_perf_static = fut_perf_static.result()
        res_git_bi = fut_git_bi.result()

    ordered_checks = {
        "audit_health": res_health,
        "audit_assets": res_assets,
        "audit_tests": res_tests,
        "verify_patches": res_patches,
        "audit_economy_ui": res_economy,
        "audit_deadwires": res_deadwires,
        "audit_i18n_a11y": res_i18n_a11y,
        "audit_perf_static": res_perf_static,
        "git_and_build_info": res_git_bi,
    }

    hard_failures: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    public_checks: dict[str, dict[str, Any]] = {}

    for name, item in ordered_checks.items():
        hard_failures.extend(item.pop("_hard_failures", []))
        warnings.extend(item.pop("_warnings", []))
        public_checks[name] = item

    has_fail = bool(hard_failures) or any(c["status"] == "FAIL" for c in public_checks.values())
    has_warn = any(c["status"] in ("WARN", "tool_missing") for c in public_checks.values())

    if has_fail:
        overall_status = "FAIL"
        exit_code = EXIT_FAIL
    elif has_warn:
        overall_status = "WARN"
        exit_code = EXIT_OK
    else:
        overall_status = "PASS"
        exit_code = EXIT_OK

    total_elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return {
        "schema_version": 1,
        "tool": TOOL_NAME,
        "version": TOOL_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "repo_root": str(repo_root),
        "dist_dir": str(dist_dir),
        "patch_dir": str(patch_dir) if patch_dir else None,
        "strict_economy_ui": strict_economy_ui,
        "strict_deadwires": strict_deadwires,
        "strict_i18n_a11y": strict_i18n_a11y,
        "strict_perf_static": strict_perf_static,
        "tool_timeout_s": timeout_s,
        "overall_status": overall_status,
        "exit_code": exit_code,
        "total_elapsed_ms": total_elapsed_ms,
        "hard_failures": hard_failures,
        "warnings": warnings,
        "checks": public_checks,
        "applicability": {
            "target_project": "方块长沙",
            "version_window": "v0.7.0 -> v1.0.0",
            "mode": "read-only",
            "execution_model": (
                "9-way parallel sub-tool invocation (8 sibling auditors + git/build-info "
                "verification) with per-tool timeout"
            ),
            "does_not_cover": [
                "Does not run unit tests (npm test), build (npm run build), or browser verification (test:browser).",
                "Does not modify the working tree, staging area, or remote deployments.",
                "When sibling audit scripts are absent, reports tool_missing (WARN) instead of fabricating results.",
                "audit_economy_ui records unprotected_pointer_capture and hud_viewport_breakpoint_risk as WARN unless --strict-economy-ui is passed; hardcoded_price_drift and require_paid_gear_integrity are always hard FAIL.",
                "audit_deadwires records duplicate_audio_contexts, unprotected_tick_loop, dead_css_data_attrs and unreferenced_src_exports findings as WARN unless --strict-deadwires is passed, which escalates the first three to hard FAIL; unreferenced_src_exports always remains advisory WARN.",
                "audit_i18n_a11y always fails hard on i18n_en_cjk_leaks findings; modal_a11y_gaps, hover_only_title_info and internal_jargon_in_ui findings are WARN unless --strict-i18n-a11y is passed, which escalates all three to hard FAIL.",
                "audit_perf_static always fails hard when frustum_culled_false_ratchet exceeds the default budget (> 50); innerhtml_concat_churn, hud_json_stringify_dirty_check and dom_write_then_rect_reflow hotspots are WARN unless --strict-perf-static is passed, which escalates all three to hard FAIL.",
            ],
        },
        "invalidation_conditions": [
            "Any commit, working tree edit, or untracked file change in --repo.",
            "Any rebuild (npm run build) altering dist/ or dist/build-info.json.",
            "Any addition, removal, or modification of patch files in --patch-dir.",
            "Changes to redline rules (PointLight=0, frozen files, >50 MiB, build-info 5-field contract, economy price drift, requirePaidGear gate, i18n EN CJK leaks, perf-contract v2 frustum ratchet (>50)).",
        ],
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="r20-preflight.py",
        description="One-shot read-only release preflight aggregator for Block World (方块长沙).",
    )
    parser.add_argument("--repo", required=True, help="Path to repository root containing 方块长沙/.")
    parser.add_argument("--patch-dir", default=None, help="Optional directory of .patch files to verify.")
    parser.add_argument(
        "--pattern",
        default="*.patch",
        help="Optional glob pattern(s) forwarded to r20-verify-patches.py (default: *.patch).",
    )
    parser.add_argument(
        "--dist-dir",
        default=None,
        help="Optional dist directory path (defaults to <repo>/方块长沙/dist).",
    )
    parser.add_argument(
        "--json-out",
        default=None,
        help="Optional path to write UTF-8 (no BOM) JSON report.",
    )
    parser.add_argument(
        "--strict-economy-ui",
        action="store_true",
        help=(
            "Escalate audit_economy_ui soft findings (unprotected_pointer_capture, "
            "hud_viewport_breakpoint_risk) to FAIL."
        ),
    )
    parser.add_argument(
        "--strict-deadwires",
        action="store_true",
        help=(
            "Escalate audit_deadwires findings (duplicate_audio_contexts, "
            "unprotected_tick_loop, dead_css_data_attrs) to FAIL."
        ),
    )
    parser.add_argument(
        "--strict-i18n-a11y",
        action="store_true",
        help=(
            "Escalate audit_i18n_a11y soft findings (modal_a11y_gaps, "
            "hover_only_title_info, internal_jargon_in_ui) to FAIL."
        ),
    )
    parser.add_argument(
        "--strict-perf-static",
        action="store_true",
        help=(
            "Escalate audit_perf_static hotspots (innerhtml_concat_churn, "
            "hud_json_stringify_dirty_check, dom_write_then_rect_reflow) to FAIL."
        ),
    )
    parser.add_argument(
        "--tool-timeout-s",
        type=float,
        default=DEFAULT_TOOL_TIMEOUT_S,
        help=(
            "Per-sub-tool timeout in seconds; a timeout is a TOOL_TIMEOUT hard failure "
            f"(default: {DEFAULT_TOOL_TIMEOUT_S:g})."
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else EXIT_INPUT

    repo_root = Path(args.repo).resolve()
    patch_dir = Path(args.patch_dir).resolve() if args.patch_dir else None
    dist_dir_arg = Path(args.dist_dir).resolve() if args.dist_dir else None

    try:
        report = run_preflight(
            repo_root,
            patch_dir,
            args.pattern,
            dist_dir_arg,
            strict_economy_ui=bool(args.strict_economy_ui),
            tool_timeout_s=args.tool_timeout_s,
            strict_deadwires=bool(args.strict_deadwires),
            strict_i18n_a11y=bool(args.strict_i18n_a11y),
            strict_perf_static=bool(args.strict_perf_static),
        )
    except InputError as exc:
        err_payload = {
            "tool": TOOL_NAME,
            "version": TOOL_VERSION,
            "error": str(exc),
            "exit_code": EXIT_INPUT,
        }
        sys.stderr.write(json.dumps(err_payload, ensure_ascii=False) + "\n")
        return EXIT_INPUT
    except Exception as exc:
        err_payload = {
            "tool": TOOL_NAME,
            "version": TOOL_VERSION,
            "error": f"Internal error: {type(exc).__name__}: {exc}",
            "exit_code": EXIT_INPUT,
        }
        sys.stderr.write(json.dumps(err_payload, ensure_ascii=False) + "\n")
        return EXIT_INPUT

    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.json_out:
        out_path = Path(args.json_out).expanduser()
        try:
            if out_path.exists() and out_path.is_dir():
                raise InputError(f"--json-out points to a directory: {out_path}")
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(payload.encode("utf-8"))
        except InputError as exc:
            sys.stderr.write(
                json.dumps(
                    {"tool": TOOL_NAME, "version": TOOL_VERSION, "error": str(exc), "exit_code": EXIT_INPUT},
                    ensure_ascii=False,
                )
                + "\n"
            )
            return EXIT_INPUT
        except OSError as exc:
            sys.stderr.write(
                json.dumps(
                    {"tool": TOOL_NAME, "version": TOOL_VERSION, "error": f"Failed to write --json-out: {exc}", "exit_code": EXIT_INPUT},
                    ensure_ascii=False,
                )
                + "\n"
            )
            return EXIT_INPUT

    sys.stdout.write(payload)
    return int(report["exit_code"])


if __name__ == "__main__":
    raise SystemExit(main())
