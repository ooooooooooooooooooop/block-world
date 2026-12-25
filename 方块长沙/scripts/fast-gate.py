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
import hashlib
import tempfile
import threading
from contextlib import contextmanager, nullcontext
from functools import partial
from uuid import uuid4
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
    *, shared=None, close=True, base_url=None, device=None,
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
    if shared is not None:
        if not shared:
            shared.update(context)
            shared["only"] = []  # Parent stages are not a legacy --only run.
        context = shared
        diagnostics = context["diagnostics"]
        runtime_errors = context["runtime_errors"]
    if base_url:
        context["base_url"] = base_url
    if device:
        context["device"] = device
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
        if close and callable(close_sessions):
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

    if close and profile_id == "r17":
        runtime_errors.extend(context.get("_r16_session", {}).get("page_errors", []))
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
    if profile_id == "r17":
        payload.update(run_id=audit_result["run_id"], report_sha256=audit_result["report_sha256"])
    _atomic_json(ticket_path, payload)


def _parse_only(raw: str | None) -> list[str]:
    if not raw:
        return []
    return list(dict.fromkeys(part.strip() for part in raw.split(",") if part.strip()))


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Shared fast-gate runner for 方块长沙.")
    parser.add_argument("--workers", type=int, default=1)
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
    parser.add_argument(
        "--diagnostic-reuse",
        action="store_true",
        help="Diagnostic-only R20 mode: local parallel r17 with persistent per-device browser lease slots (forbids tickets)",
    )
    parser.add_argument(
        "--duration-medians",
        default=None,
        help="Optional JSON file mapping stage/device to median duration seconds for LPT scheduling",
    )
    return parser.parse_args(argv)



@contextmanager
def _exclusive_run():
    # Lock the checkout, independent of --dist, --out-dir and the ticket alias.
    key = hashlib.sha256(os.fsencode(os.path.normcase(str(REPO_ROOT)))).hexdigest()
    with (Path(tempfile.gettempdir()) / f"gate-{key}.lock").open("a+b") as lock:
        try:
            if os.name == "nt":
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise RuntimeError("another r17 run owns this checkout") from exc
        yield


def _atomic_json(path, obj):
    tmp = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, allow_nan=False, indent=2) + "\n", encoding="utf8")
    tmp.replace(path)


def _pool_module():
    # Spawn must be able to import the same qualified module as the CLI.
    if str(REPO_ROOT / "scripts") not in sys.path:
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
    from lib import r18_pool
    return r18_pool


class _NoopTrace:
    @staticmethod
    @contextmanager
    def span(_name, **_identity):
        yield None


def _trace_module(*, required: bool = False):
    if str(REPO_ROOT / "scripts") not in sys.path:
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
    try:
        from lib import r20_trace
        return r20_trace
    except ImportError:
        if required:
            raise
        return _NoopTrace


def _slot_module():
    if str(REPO_ROOT / "scripts") not in sys.path:
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
    from lib import r20_slot
    return r20_slot


def _load_duration_medians(medians_arg: str | None) -> dict[Any, Any] | None:
    if not medians_arg:
        return None
    try:
        raw = json.loads(Path(medians_arg).read_text(encoding="utf-8"))
        return raw if isinstance(raw, dict) else None
    except (OSError, ValueError, TypeError):
        return None


def _check_children():
    import psutil
    children = psutil.Process().children(recursive=True)
    if sys.platform == "win32":
        # A detached console's own host can live until this runner exits.
        def is_console_host(child):
            try:
                return (child.ppid() == os.getpid() and child.name().lower() == "conhost.exe"
                        and not child.children())
            except psutil.Error:
                return False  # Unverified processes still go through wait/cleanup.

        children = [child for child in children if not is_console_host(child)]
    # Browser drivers and their console hosts can exit asynchronously after close.
    _, alive = psutil.wait_procs(children, timeout=2.0)
    if alive:
        process_names = []
        for child in reversed(alive):
            try:
                process_names.append(child.name())
            except psutil.Error:
                process_names.append(f"pid={child.pid}")
            try:
                child.kill()
            except psutil.NoSuchProcess:
                pass
        _, still_alive = psutil.wait_procs(alive, timeout=5)
        names = ", ".join(process_names)
        raise RuntimeError(f"orphan process after close: {len(alive)} ({names}), remaining={len(still_alive)}")


def _worker(task):
    plugin = _load_plugin("r17")
    trace = _trace_module()
    task_id = f"{task['order']}-{task.get('device') or 'stage'}"
    with trace.span(
        "worker",
        work_dir=task["task_dir"],
        run_id=task["run_id"],
        task_id=task_id,
        stage=task["stage"],
        order=task["order"],
        device=task.get("device"),
    ):
        try:
            return plugin.run_task(task)
        finally:
            _check_children()


def _slot_worker(task, lease=None):
    plugin = _load_plugin("r17")
    trace = _trace_module(required=True)
    task_id = f"{task['order']}-{task.get('device') or 'stage'}"
    with trace.span(
        "worker",
        work_dir=task["task_dir"],
        run_id=task["run_id"],
        task_id=task_id,
        stage=task["stage"],
        order=task["order"],
        device=task.get("device"),
    ):
        try:
            if lease is None:
                return plugin.run_task(task)
            return plugin.run_task(task, lease=lease)
        finally:
            if lease is None:
                _check_children()


def _make_slot_lease(slot_meta):
    plugin = _load_plugin("r17")
    return plugin.make_lease(slot_meta)


def _close_slot_lease(lease):
    plugin = _load_plugin("r17")
    return plugin.close_lease(lease)


def _task_key(task):
    return task["order"], task["stage"], task["device"]


def _ordered(tasks, packets):
    expected = {_task_key(t): t for t in tasks}
    if len(expected) != len(tasks):
        raise ValueError("duplicate task")
    found = {}
    for packet in packets:
        key = _task_key(packet)
        if (type(packet["order"]) is not int or key in found or key not in expected
                or any(packet[k] != expected[key][k] for k in ("run_id", "target", "dist_digest", "base_url"))
                or Path(packet["out_dir"]).resolve() != Path(expected[key]["task_dir"]).resolve()):
            raise ValueError("duplicate or mismatched worker packet")
        if (not isinstance(packet["runtime_errors"], list) or not isinstance(packet["page_errors"], list)
                or not isinstance(packet["evidence"], dict)):
            raise ValueError("malformed worker packet")
        found[key] = packet
    if found.keys() != expected.keys():
        raise ValueError("missing worker packet")
    return [found[key] for key in expected]


@contextmanager
def _origin_server(plugin, dist, target):
    url = plugin.core.R17_PUBLIC
    server = None
    if target == "local":
        server = plugin.legacy._HighBacklogHTTPServer(
            ("127.0.0.1", 0), partial(plugin.legacy._QuietHandler, directory=str(dist)))
        url = f"http://127.0.0.1:{server.server_port}/?debug=1"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

    try:
        yield url
    finally:
        if server:
            server.shutdown()
            server.server_close()
            thread.join()


def _parallel(plugin, dist, target, clock, scratch, publication, run_id, workers,
              *, diagnostic_reuse=False, duration_medians=None, trace=None):
    pool = _pool_module()
    diag = _load_diagnostics()
    trace = trace or _trace_module(required=diagnostic_reuse)
    parent = diag.create_task_dir(scratch, "parent")
    shared = {}
    stages = {}

    def parent_stage(ctx, name):
        result, _, _ = _run_plugin_stages(plugin, "r17", dist, [name], clock, parent,
                                           target, shared=ctx, close=False, base_url=url)
        stages.update(result)
        return result[name]

    slot_pool = None
    with _origin_server(plugin, dist, target) as url:
        try:
            with trace.span("preflight"):
                pool.preflight(shared, parent_stage)
            build = stages["dist_integrity"]["observed_build"]
            if not build or build != plugin.core.r17_build(dist):
                raise ValueError("preflight build mismatch")
            tasks = []
            digest = plugin.core.compute_dist_digest(dist)["combined_sha256"]
            origin = time.monotonic()
            for order, name in enumerate(plugin.STAGES):
                if name in pool.FIRST + pool.LAST:
                    continue
                for device in (("desktop", "mobile") if name in plugin.CASES else (None,)):
                    key = f"{order}-{device or 'stage'}"
                    tasks.append(dict(order=order, stage=name, device=device, run_id=run_id,
                                      dist_digest=digest, dist_dir=str(dist), target=target,
                                      parent_clock_origin=origin, base_url=url,
                                      task_dir=str(diag.create_task_dir(scratch, key))))
            with trace.span("pool_run"):
                if diagnostic_reuse:
                    slot_mod = _slot_module()
                    slot_pool = slot_mod.SlotPool(
                        _slot_worker,
                        lease_factory=_make_slot_lease,
                        lease_cleanup=_close_slot_lease,
                        max_slots=workers,
                    )
                    raw_packets = pool.run_pool(
                        tasks,
                        _slot_worker,
                        workers,
                        slot_factory=slot_pool,
                        duration_medians=duration_medians,
                    )
                elif duration_medians is not None:
                    raw_packets = pool.run_pool(tasks, _worker, workers, duration_medians=duration_medians)
                else:
                    raw_packets = pool.run_pool(tasks, _worker, workers)
            packets = _ordered(tasks, raw_packets)
            if slot_pool is not None:
                if any(rep.get("tree_zeroed") is not True for rep in slot_pool.close_reports):
                    raise RuntimeError("slot tree not zeroed on close")
            for packet in packets:
                shared["runtime_errors"].extend(packet["runtime_errors"])
                shared["runtime_errors"].extend(packet["page_errors"])
                if packet["passed"] is not True or packet["cleanup_ok"] is not True:
                    shared["runtime_errors"].append(dict(stage=packet["stage"], error_category="RuntimeError"))
            with trace.span("last_stages"):
                for name in pool.LAST:
                    parent_stage(shared, name)
        finally:
            try:
                plugin.close_sessions(shared)
            finally:
                _check_children()
    errors = shared["runtime_errors"] + shared.get("_r16_session", {}).get("page_errors", [])
    errors = [dict(stage=diag._safe_slug(e.get("stage") if isinstance(e, dict) else None),
                   error_category=diag._sanitize_error_category(e.get("error_category") if isinstance(e, dict) else None))
              for e in errors]
    # Carry identity through diagnostic sorting and recursive path rewriting.
    tagged = [dict(p, evidence=dict(key=_task_key(p), result=p["evidence"])) for p in packets]
    with trace.span("merge_diagnostics"):
        summary = diag.merge_diagnostics(publication, run_id, [
            dict(order=0, out_dir=parent, diagnostics=shared["diagnostics"].summary()), *tagged])
    summary["timings_s"] = {f"{p['order']}-{p['device'] or 'stage'}": p["timings_s"] for p in packets}
    if slot_pool is not None:
        summary["slot_close_reports"] = slot_pool.close_reports
    rewritten = summary.pop("evidence")
    results = {tuple(row["key"]): row["result"] for row in rewritten}
    if len(results) != len(rewritten) or results.keys() != {_task_key(p) for p in packets}:
        raise ValueError("mismatched rewritten evidence")
    devices = {}
    for packet in packets:
        name = packet["stage"]
        packet["evidence"] = results[_task_key(packet)]
        if packet["device"] is None:
            stages[name] = packet["evidence"]
        else:
            devices.setdefault(name, []).append(packet)
    for name, pair in devices.items():
        stages[name] = plugin.merge_devices(pair)
    return {name: stages[name] for name in plugin.STAGES}, errors, summary


def _sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _audit_current(path, dist, target, marker, ticket, previous=None, *, diagnostic_reuse=False):
    report = json.loads(path.read_bytes())
    digest = _sha(path)
    proc = subprocess.run([sys.executable, "-B", "-X", "utf8", str(CORE_PATH),
                           "--audit-report", str(path), "--dist", str(dist), "--profile", "r17"],
                          stdout=subprocess.PIPE, check=False)
    audit = json.loads(proc.stdout)
    rc = proc.returncode
    if rc or audit["exit_code"] != 0 or audit["ok"] is not True:
        print(json.dumps(audit, ensure_ascii=False))
        return rc or 2
    if (audit["target"] != target or report["all_passed"] is not True
            or report["partial_run"] is not False or report["runtime_errors"] != []
            or (not diagnostic_reuse and report.get("diagnostic_only")) or _sha(path) != digest):
        raise ValueError("report changed or ineligible")
    if diagnostic_reuse and ticket:
        raise ValueError("diagnostic mode cannot emit ticket")
    emitted = False
    if ticket:
        current = json.loads(marker.read_bytes())
        identity = dict(run_id=report["run_id"], report_sha256=digest, report_path=str(path))
        if path.parent.name != report["run_id"]:
            raise ValueError("not the current report")
        if current == dict(identity, issued=True) and previous:
            receipt = json.loads(previous.read_bytes())
            expected = dict(identity, profile="r17", target=target, audit_exit_code=0,
                            schema="fast-gate-review-ticket/v1", dist_digest=audit["actual_dist_digest"],
                            route_digest=audit["actual_route_digest"])
            if any(receipt.get(k) != v for k, v in expected.items()):
                raise ValueError("ticket does not match current report")
            previous.replace(ticket)
        elif current == identity:
            # Reserve issuance before publication. A crash cannot issue a second ticket.
            _atomic_json(marker, dict(current, issued=True))
            audit.update(run_id=report["run_id"], report_sha256=digest)
            _emit_ticket(ticket, "r17", path, audit)
            emitted = True
        else:
            raise ValueError("not the current report or ticket already issued")
    payload = dict(ok=True, report_path=str(path), ticket_emitted=emitted,
                   ticket_path=str(ticket) if ticket else None, audit=audit)
    if diagnostic_reuse:
        payload["diagnostic_only"] = True
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _full_r17(args):
    core = _load_core()
    dist = Path(args.dist).resolve()
    diagnostic_reuse = bool(getattr(args, "diagnostic_reuse", False))
    default_out = REPO_ROOT / ".gate-reports" / ("r17-diagnostic" if diagnostic_reuse else "r17")
    out = Path(args.out_dir).resolve() if args.out_dir else default_out
    ticket = Path(args.emit_ticket).resolve() if args.emit_ticket else None
    if args.report and not args.review_ready:
        raise ValueError("--report requires --review-ready")
    path = Path(args.report).resolve() if args.report else None
    if path and not args.out_dir:
        out = path.parent.parent
    marker = out / ("diagnostic-current.json" if diagnostic_reuse else "current.json")
    if ticket and (ticket == marker or ticket == path or ticket.is_relative_to(dist)):
        raise ValueError("ticket conflicts with gate inputs")
    previous = None
    if ticket and ticket.exists():
        if not ticket.is_file():
            raise ValueError("invalid ticket path")
        previous = ticket.rename(ticket.with_name(f"{ticket.name}.{uuid4().hex}.previous"))
    if args.review_ready and _run_arch_guard():
        return 2
    if path:
        return _audit_current(path, dist, args.target, marker, ticket, previous)

    run_id = uuid4().hex
    out.mkdir(parents=True, exist_ok=True)
    _atomic_json(marker, dict(run_id=run_id, **({"diagnostic_only": True} if diagnostic_reuse else {})))
    diag = _load_diagnostics()
    scratch = diag.create_task_dir(out, "work-" + run_id)
    publication = diag.create_task_dir(scratch, "publish")
    clock = core.BudgetClock()
    started = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    plugin = _load_plugin("r17")
    required = core.load_gate_profile("r17")["required_stages"]
    if list(plugin.STAGES) != required:
        raise ValueError("r17 registry mismatch")
    if args.workers > 1 and not all(callable(getattr(plugin, k, None)) for k in ("run_task", "merge_devices")):
        raise ValueError("--workers > 1 requires run_task and merge_devices")
    if diagnostic_reuse and not all(callable(getattr(plugin, k, None)) for k in ("make_lease", "close_lease")):
        raise ValueError("--diagnostic-reuse requires make_lease and close_lease on r17 plugin")
    trace = _trace_module(required=diagnostic_reuse)
    duration_medians = _load_duration_medians(getattr(args, "duration_medians", None))
    with trace.span("parent", work_dir=scratch, run_id=run_id, task_id="parent", generation=0):
        if args.workers > 1:
            stages, errors, summary = _parallel(
                plugin, dist, args.target, clock, scratch, publication, run_id, args.workers,
                diagnostic_reuse=diagnostic_reuse, duration_medians=duration_medians, trace=trace,
            )
        else:
            with _origin_server(plugin, dist, args.target) as url:
                folder = diag.create_task_dir(scratch, "serial")
                try:
                    stages, errors, raw = _run_plugin_stages(
                        plugin, "r17", dist, [], clock, folder, args.target, base_url=url)
                finally:
                    _check_children()
                summary = diag.merge_diagnostics(publication, run_id, [
                    dict(order=0, out_dir=folder, diagnostics=raw, evidence=stages)])
                stages, = summary.pop("evidence")
    report = core.build_final_report(
        stages=stages, required_keys=required, dist_digest=core.compute_dist_digest(dist),
        route_digest=core.compute_route_digest(dist), profile="r17", runtime_errors=errors,
        started_at=started, finished_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        elapsed_s=round(clock.elapsed_s(), 3))
    report.update(target=args.target, build=core.r17_build(dist), evidence_version="r17.v1",
                  diagnostics=summary, run_id=run_id, workers=args.workers)
    if diagnostic_reuse:
        report.update(diagnostic_only=True, diagnostic_mode="r20_reuse")
    name = "r17" + ("-public" if args.target == "public" else "") + "-fast-gate-report.json"
    _atomic_json(publication / name, report)
    publication.rename(out / run_id)
    path = out / run_id / name
    marker_payload = dict(run_id=run_id, report_sha256=_sha(path), report_path=str(path))
    if diagnostic_reuse:
        marker_payload["diagnostic_only"] = True
    _atomic_json(marker, marker_payload)
    return _audit_current(path, dist, args.target, marker, ticket, diagnostic_reuse=diagnostic_reuse)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    builtin = args.profile == "r17" and not _is_custom_profiles(args.profiles)
    if args.diagnostic_reuse:
        if (not builtin or args.target != "local" or args.workers < 2
                or args.only is not None or args.report is not None
                or args.emit_ticket is not None or args.review_ready):
            print(
                "[fast-gate] --diagnostic-reuse requires built-in r17, --target local, --workers > 1, "
                "and forbids --only, --report, --profiles, --emit-ticket, and --review-ready",
                file=sys.stderr,
            )
            return 2
    if args.workers < 1 or (args.workers > 1 and (
            not builtin or args.only is not None or args.report is not None)):
        print("[fast-gate] --workers must be positive, >1 requires full built-in r17 without --only or --report",
              file=sys.stderr)
        return 2
    if not builtin or args.only is not None:
        if args.report and args.only is not None:
            return 2
        return _main(args)
    try:
        with _exclusive_run():
            return _full_r17(args)
    except Exception as exc:
        print(f"[fast-gate] r17 failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2


def _main(args):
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
