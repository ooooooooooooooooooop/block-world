#!/usr/bin/env python3
"""
Shared fast-gate runner for 方块长沙.

Reuses scripts/lib/fast-gate-core.py and dispatches stage probes to
scripts/gates/<profile>.py plugins. Stage plugins return raw observation dicts
per stage only and cannot overwrite global `all_passed` or `partial_run`.

CLI examples:
  python -B scripts/fast-gate.py --profile r16
  python -B scripts/fast-gate.py --profile r16 --only dist_integrity --emit-ticket out/ticket.json
  python -B scripts/fast-gate.py --review-ready --profile r15 --report path/to/report.json
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
CORE_PATH = REPO_ROOT / "scripts" / "lib" / "fast-gate-core.py"
DIAGNOSTICS_PATH = REPO_ROOT / "scripts" / "lib" / "gate_diagnostics.py"
DEFAULT_PROFILES_PATH = REPO_ROOT / "scripts" / "lib" / "fast-gate-profiles.json"
GATES_DIR = REPO_ROOT / "scripts" / "gates"
ARCH_GUARD_PATH = REPO_ROOT / "scripts" / "guard" / "architecture-guard.mjs"


def _load_module(name: str, file_path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, str(file_path))
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load module {name} from {file_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def _load_core() -> Any:
    return _load_module("fast_gate_core", CORE_PATH)


def _load_diagnostics() -> Any:
    return _load_module("gate_diagnostics", DIAGNOSTICS_PATH)


def _is_custom_profiles(profiles_arg: str | None) -> bool:
    if not profiles_arg:
        return False
    actual = os.path.normcase(str(Path(profiles_arg).resolve()))
    default = os.path.normcase(str(DEFAULT_PROFILES_PATH.resolve()))
    return actual != default


def _load_plugin(profile_id: str) -> Any:
    plugin_path = GATES_DIR / f"{profile_id}.py"
    if not plugin_path.is_file():
        raise FileNotFoundError(f"Gate plugin not found: {plugin_path}")
    return _load_module(f"fast_gate_plugin_{profile_id}", plugin_path)


def _sanitize_stage_observation(stage_name: str, raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {
            "passed": False,
            "error": f"stage '{stage_name}' returned non-dict observation: {type(raw).__name__}",
        }
    forbidden = {"all_passed", "partial_run", "partial_only", "missing_keys", "failed_keys"}
    cleaned = {k: v for k, v in raw.items() if k not in forbidden}
    if "passed" in cleaned and not isinstance(cleaned["passed"], bool):
        bad_val = cleaned["passed"]
        cleaned["passed"] = False
        cleaned["error"] = (
            f"stage '{stage_name}' returned non-bool passed: {type(bad_val).__name__} ({bad_val!r})"
        )
        cleaned["type_error"] = "STAGE_PASSED_NOT_BOOL"
    return cleaned


def _run_plugin_stages(
    plugin: Any,
    profile_id: str,
    dist_dir: Path,
    only_stages: list[str],
    clock: Any,
    out_dir: Path | None = None,
    target: str = "local",
) -> tuple[dict[str, Any], list[dict[str, str]], dict[str, Any]]:
    diag_mod = _load_diagnostics()
    diagnostics = diag_mod.FailureDiagnostics(out_dir=out_dir, clock=clock)
    runtime_errors: list[dict[str, str]] = []
    context: dict[str, Any] = {
        "profile": profile_id,
        "target": target,
        "base_url": "https://play.wurank.top/" if target == "public" else None,
        "repo_root": REPO_ROOT,
        "dist_dir": dist_dir,
        "out_dir": out_dir,
        "only": list(only_stages),
        "clock": clock,
        "runtime_errors": runtime_errors,
        "active_page": None,
        "capture_failure": diagnostics.capture_failure,
        "diagnostics": diagnostics,
    }
    raw_stages: dict[str, Any] = {}
    category = diag_mod._sanitize_error_category

    def record_exception(stage: str, phase: str, exc: Exception) -> None:
        runtime_errors.append({"stage": stage, "phase": phase, "error_category": category(exc)})
        if phase in ("before_stage", "probe", "run_stages"):
            receipt = diagnostics.capture_failure(stage, exc, page=context.get("active_page"))
            raw_stages[stage] = {"passed": False, "phase": phase,
                                 "error_category": receipt["error_category"],
                                 "capture_path": receipt["path"]}

    before_stage = getattr(plugin, "before_stage", None)
    after_stage = getattr(plugin, "after_stage", None)
    close_sessions = getattr(plugin, "close_sessions", None)
    stage_registry = getattr(plugin, "STAGES", None)
    try:
        if isinstance(stage_registry, dict):
            targets = only_stages if only_stages else list(stage_registry.keys())
            for stage_name in targets:
                fn = stage_registry.get(stage_name)
                if not callable(fn):
                    raw_stages[stage_name] = {
                        "passed": False,
                        "error": f"stage '{stage_name}' not registered in plugin '{profile_id}'",
                    }
                    diagnostics.capture_failure(
                        stage_name,
                        "STAGE_NOT_REGISTERED",
                        page=context.get("active_page"),
                    )
                    continue
                diagnostics.mark_stage_started(stage_name)
                phase = "before_stage"
                try:
                    if callable(before_stage):
                        before_stage(context, stage_name)
                    phase = "probe"
                    cleaned = _sanitize_stage_observation(stage_name, fn(context))
                    raw_stages[stage_name] = cleaned
                    if cleaned.get("passed") is not True:
                        reason = (
                            cleaned.get("type_error")
                            or ("MISSING_PASSED" if "passed" not in cleaned else None)
                            or cleaned.get("error")
                            or "STAGE_FAILED"
                        )
                        diagnostics.capture_failure(
                            stage_name,
                            reason,
                            page=context.get("active_page"),
                        )
                except Exception as exc:
                    record_exception(stage_name, phase, exc)
                finally:
                    if callable(after_stage):
                        try:
                            after_stage(context, stage_name)
                        except Exception as exc:
                            record_exception(stage_name, "after_stage", exc)
                    diagnostics.mark_stage_finished(stage_name)
        elif callable(getattr(plugin, "run_stages", None)):
            try:
                result = plugin.run_stages(context)
                if not isinstance(result, dict):
                    raise TypeError(f"plugin '{profile_id}'.run_stages must return dict")
                for stage_name, obs in result.items():
                    if only_stages and stage_name not in only_stages:
                        continue
                    cleaned = _sanitize_stage_observation(stage_name, obs)
                    raw_stages[stage_name] = cleaned
                    if cleaned.get("passed") is not True:
                        reason = (
                            cleaned.get("type_error")
                            or ("MISSING_PASSED" if "passed" not in cleaned else None)
                            or cleaned.get("error")
                            or "STAGE_FAILED"
                        )
                        diagnostics.capture_failure(
                            stage_name,
                            reason,
                            page=context.get("active_page"),
                        )
            except Exception as exc:
                record_exception("run_stages", "run_stages", exc)
        else:
            raise ValueError(f"Gate plugin '{profile_id}' must expose STAGES dict or run_stages(context)")
    finally:
        if callable(close_sessions):
            try:
                close_sessions(context)
            except Exception as exc:
                record_exception("close_sessions", "close_sessions", exc)

    # Plugins also append errors directly and may copy them into stage observations.
    def safe_error(item: Any) -> dict[str, str]:
        row = item if isinstance(item, dict) else {}
        phase = row.get("phase")
        return {"stage": diag_mod._safe_slug(row.get("stage")),
                "phase": phase if phase in ("before_stage", "probe", "after_stage",
                                            "run_stages", "close_sessions") else "probe",
                "error_category": category(row.get("error_category"))}

    runtime_errors = [safe_error(item) for item in runtime_errors]
    for obs in raw_stages.values():
        for key in ("runtime_errors", "page_errors"):
            if isinstance(obs.get(key), list):
                obs[key] = [safe_error(item) for item in obs[key]]
        if "error" in obs or "detail" in obs or "error_category" in obs:
            obs.pop("detail", None)
            obs["error_category"] = category(obs.pop("error", obs.get("error_category")))
        if not isinstance(obs.get("parse_errors"), list):
            continue
        for item in obs["parse_errors"]:
            if isinstance(item, dict) and "error" in item:
                item["error_category"] = category(item.pop("error"))
    return raw_stages, runtime_errors, diagnostics.summary()


def _run_arch_guard() -> int:
    proc = subprocess.run(
        ["node", str(ARCH_GUARD_PATH)],
        cwd=str(REPO_ROOT),
    )
    return int(proc.returncode)


def _emit_ticket(
    ticket_path: Path,
    profile_id: str,
    report_path: Path,
    audit_result: dict[str, Any],
) -> None:
    ticket_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema": "fast-gate-review-ticket/v1",
        "issued_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "profile": profile_id,
        "report_path": str(report_path.resolve()),
        "target": audit_result["target"],
        "audit_exit_code": int(audit_result["exit_code"]),
        "dist_digest": audit_result.get("actual_dist_digest"),
        "route_digest": audit_result.get("actual_route_digest"),
    }
    ticket_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _parse_only(raw: str | None) -> list[str]:
    if not raw:
        return []
    return list(dict.fromkeys(part.strip() for part in raw.split(",") if part.strip()))


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Shared fast-gate runner for 方块长沙.")
    parser.add_argument("--target", choices=("local", "public"), default="local")
    parser.add_argument("--profile", default="r16", help="Gate profile id (default: r16)")
    parser.add_argument("--profiles", default=None, help="Optional path to fast-gate-profiles.json")
    parser.add_argument("--only", default=None, help="Comma-separated stage names (partial run, no ticket)")
    parser.add_argument("--dist", default=str(REPO_ROOT / "dist"), help="Dist directory path")
    parser.add_argument("--out-dir", default=None, help="Output directory for report JSON")
    parser.add_argument("--emit-ticket", default=None, help="Write review ticket JSON if full audit passes")
    parser.add_argument(
        "--review-ready",
        action="store_true",
        help="Run architecture-guard + gate (or reuse --report) + independent audit_report",
    )
    parser.add_argument("--report", default=None, help="Existing report JSON path (with --review-ready)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.target == "public" and args.profile != "r17":
        print("[fast-gate] public requires r17", file=sys.stderr)
        return 2
    core = _load_core()
    only_stages = _parse_only(args.only)
    if args.only is not None and not only_stages:
        print("[fast-gate] --only requires a stage name", file=sys.stderr)
        return 2
    diagnostic_only = _is_custom_profiles(args.profiles)
    dist_dir = Path(args.dist).resolve()
    out_dir = Path(args.out_dir).resolve() if args.out_dir else (REPO_ROOT / ".gate-reports" / args.profile)
    ticket_path = Path(args.emit_ticket).resolve() if args.emit_ticket else None

    if args.review_ready:
        guard_rc = _run_arch_guard()
        if guard_rc != 0:
            print(f"[fast-gate] architecture-guard failed with exit code {guard_rc}", file=sys.stderr)
            return guard_rc

        if args.report:
            report_path = Path(args.report).resolve()
            audit_result = core.audit_report(
                report_path,
                dist_dir,
                args.profile,
                profiles_path=args.profiles,
                expected_target=args.target,
            )
            if diagnostic_only:
                audit_result["diagnostic_only"] = True
                audit_result["ticket_suppressed"] = "CUSTOM_PROFILES_DIAGNOSTIC_ONLY"
            print(json.dumps(audit_result, ensure_ascii=False, indent=2))
            rc = int(audit_result["exit_code"])
            if diagnostic_only:
                if ticket_path is not None:
                    print(
                        "[fast-gate] ticket suppressed: custom --profiles forces diagnostic_only mode",
                        file=sys.stderr,
                    )
                return rc if rc != 0 else 2
            if rc == 0 and ticket_path is not None and not only_stages:
                _emit_ticket(ticket_path, args.profile, report_path, audit_result)
            elif rc != 0 and ticket_path is not None:
                print("[fast-gate] ticket suppressed: independent audit failed", file=sys.stderr)
            return rc

    if only_stages and ticket_path is not None:
        print(
            "[fast-gate] refusing to emit review ticket for partial run (--only). Run full gate without --only.",
            file=sys.stderr,
        )

    clock = core.BudgetClock()
    started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    required_keys: list[str]
    try:
        profile = core.load_gate_profile(args.profile, profiles_path=args.profiles)
        required_keys = list(profile.get("required_stages") or [])
    except KeyError:
        plugin = _load_plugin(args.profile)
        required_keys = list(getattr(plugin, "REQUIRED_STAGES", ["dist_integrity"]))
    else:
        plugin = _load_plugin(args.profile)

    stages, runtime_errors, diagnostics_summary = _run_plugin_stages(
        plugin, args.profile, dist_dir, only_stages, clock, out_dir=out_dir, target=args.target
    )
    dist_digest = core.compute_dist_digest(dist_dir) if dist_dir.is_dir() else None
    route_digest = core.compute_route_digest(dist_dir) if dist_dir.is_dir() else None

    report = core.build_final_report(
        stages=stages,
        required_keys=required_keys,
        dist_digest=dist_digest,
        route_digest=route_digest,
        partial_only=only_stages if only_stages else None,
        profile=args.profile,
        runtime_errors=runtime_errors,
        started_at=started_at,
        finished_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        elapsed_s=round(clock.elapsed_s(), 3),
    )
    report["target"] = args.target
    if args.profile == "r17":
        report["build"] = core.r17_build(dist_dir)
        report["evidence_version"] = "r17.v1"
    report["diagnostics"] = diagnostics_summary
    if diagnostic_only:
        report["diagnostic_only"] = True

    out_dir.mkdir(parents=True, exist_ok=True)
    suffix = "-public" if args.target == "public" else ""
    report_path = out_dir / f"{args.profile}{suffix}-fast-gate-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Partial run: never emit ticket, always exit non-zero when ticket requested or partial run fails gate.
    if only_stages:
        print(
            json.dumps(
                {
                    "ok": False,
                    "partial_run": True,
                    "partial_only": only_stages,
                    "diagnostic_only": diagnostic_only,
                    "report_path": str(report_path),
                    "ticket_emitted": False,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 1

    # Full run: independently audit before emitting any review ticket.
    try:
        audit_result = core.audit_report(
            report_path,
            dist_dir,
            args.profile,
            profiles_path=args.profiles,
            expected_target=args.target,
        )
    except Exception as exc:
        print(f"[fast-gate] audit_report failed: {exc}", file=sys.stderr)
        return 2

    rc = int(audit_result["exit_code"])
    has_runtime_errors = bool(runtime_errors)
    ticket_emitted = False
    if diagnostic_only:
        if ticket_path is not None:
            print(
                "[fast-gate] ticket suppressed: custom --profiles forces diagnostic_only mode",
                file=sys.stderr,
            )
        final_rc = rc if rc != 0 else 2
    elif has_runtime_errors:
        if ticket_path is not None:
            print("[fast-gate] ticket suppressed: runtime_errors non-empty", file=sys.stderr)
        final_rc = rc if rc != 0 else 1
    else:
        if rc == 0 and ticket_path is not None:
            _emit_ticket(ticket_path, args.profile, report_path, audit_result)
            ticket_emitted = True
        elif rc != 0 and ticket_path is not None:
            print(f"[fast-gate] ticket suppressed: audit exit_code={rc}", file=sys.stderr)
        final_rc = rc

    print(
        json.dumps(
            {
                "ok": final_rc == 0,
                "exit_code": final_rc,
                "diagnostic_only": diagnostic_only,
                "report_path": str(report_path),
                "ticket_emitted": ticket_emitted,
                "ticket_path": str(ticket_path) if ticket_emitted and ticket_path else None,
                "audit": audit_result,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return final_rc


if __name__ == "__main__":
    raise SystemExit(main())
