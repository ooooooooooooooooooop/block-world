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
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
CORE_PATH = REPO_ROOT / "scripts" / "lib" / "fast-gate-core.py"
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
) -> tuple[dict[str, Any], list[dict[str, str]]]:
    runtime_errors: list[dict[str, str]] = []
    context = {
        "profile": profile_id,
        "repo_root": REPO_ROOT,
        "dist_dir": dist_dir,
        "only": list(only_stages),
        "clock": clock,
        "runtime_errors": runtime_errors,
    }
    raw_stages: dict[str, Any] = {}
    stage_registry = getattr(plugin, "STAGES", None)
    if isinstance(stage_registry, dict):
        targets = only_stages if only_stages else list(stage_registry.keys())
        for stage_name in targets:
            fn = stage_registry.get(stage_name)
            if not callable(fn):
                raw_stages[stage_name] = {
                    "passed": False,
                    "error": f"stage '{stage_name}' not registered in plugin '{profile_id}'",
                }
                continue
            try:
                raw_stages[stage_name] = _sanitize_stage_observation(stage_name, fn(context))
            except Exception as exc:
                runtime_errors.append({"stage": stage_name, "error": str(exc)})
                raw_stages[stage_name] = {"passed": False, "error": str(exc)}
    elif callable(getattr(plugin, "run_stages", None)):
        result = plugin.run_stages(context)
        if not isinstance(result, dict):
            raise TypeError(f"plugin '{profile_id}'.run_stages must return dict")
        for stage_name, obs in result.items():
            if only_stages and stage_name not in only_stages:
                continue
            raw_stages[stage_name] = _sanitize_stage_observation(stage_name, obs)
    else:
        raise ValueError(f"Gate plugin '{profile_id}' must expose STAGES dict or run_stages(context)")
    return raw_stages, runtime_errors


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
        "audit_exit_code": int(audit_result["exit_code"]),
        "dist_digest": audit_result.get("actual_dist_digest"),
        "route_digest": audit_result.get("actual_route_digest"),
    }
    ticket_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _parse_only(raw: str | None) -> list[str]:
    if not raw:
        return []
    return [part.strip() for part in raw.split(",") if part.strip()]


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Shared fast-gate runner for 方块长沙.")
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
    core = _load_core()
    only_stages = _parse_only(args.only)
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
            )
            print(json.dumps(audit_result, ensure_ascii=False, indent=2))
            rc = int(audit_result["exit_code"])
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

    stages, runtime_errors = _run_plugin_stages(plugin, args.profile, dist_dir, only_stages, clock)
    dist_digest = core.compute_dist_digest(dist_dir) if dist_dir.is_dir() else None
    route_digest = core.compute_route_digest(dist_dir) if dist_dir.is_dir() else None

    report = core.build_final_report(
        stages=stages,
        required_keys=required_keys,
        dist_digest=dist_digest,
        route_digest=route_digest,
        partial_only=only_stages if only_stages else None,
        extra={
            "profile": args.profile,
            "runtime_errors": runtime_errors,
            "started_at": started_at,
            "finished_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "elapsed_s": round(clock.elapsed_s(), 3),
        },
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    report_path = out_dir / f"{args.profile}-fast-gate-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Partial run: never emit ticket, always exit non-zero when ticket requested or partial run fails gate.
    if only_stages:
        print(
            json.dumps(
                {
                    "ok": False,
                    "partial_run": True,
                    "partial_only": only_stages,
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
        )
    except Exception as exc:
        print(f"[fast-gate] audit_report failed: {exc}", file=sys.stderr)
        return 2

    rc = int(audit_result["exit_code"])
    ticket_emitted = False
    if rc == 0 and ticket_path is not None:
        _emit_ticket(ticket_path, args.profile, report_path, audit_result)
        ticket_emitted = True
    elif rc != 0 and ticket_path is not None:
        print(f"[fast-gate] ticket suppressed: audit exit_code={rc}", file=sys.stderr)

    print(
        json.dumps(
            {
                "ok": rc == 0,
                "exit_code": rc,
                "report_path": str(report_path),
                "ticket_emitted": ticket_emitted,
                "ticket_path": str(ticket_path) if ticket_emitted and ticket_path else None,
                "audit": audit_result,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
