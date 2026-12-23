#!/usr/bin/env python3
"""
R14 WP-G: <=120s Headless Edge ANGLE D3D11 Fast Hard Gate & Offline Self-Test.

- Reuses helpers from `scripts/r12-real-walk.py` and `scripts/r13-fast-gate.py`
  via `runpy.run_path` (never invokes R11/R12/R13 `main()`).
- Enforces monotonic wall-clock hard budget: 115s soft wrap-up, 120s hard kill.
- Single headless Edge ANGLE D3D11 WebGL2 instance with exclusive loopback
  static server (no-cache, service workers blocked).
- Covers R14 requirements:
  1. Full `dist_digest` + route JSON SHA-256 verification (before/after)
  2. Hospital indoor exit (counter / station / doorway, E/click/touch) & zero `[object Object]`
  3. Wuyi -> Xiangyun tea shop direct walk (no fallback, no ground gap, no chunk cancel storm)
  4. Wuyi first delivery closure (target consistency, single +8 credit, next-frame & +2s clear)
  5. Shared vehicle 59m tracking, dual-braid hair pixel diff, HUD/Toast & mobile 390x844 layout
  6. Rain-night `high` tier FPS >=50 (warmup + >=5s), `pointLights === 0`, 0 console/page errors
- Includes `--self-test` offline calibration using only temporary copies (never mutates real `dist/`).
"""

from __future__ import annotations

import argparse
import functools
import hashlib
import http.server
import io
import json
import math
import os
import re
import runpy
import signal
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

SCRIPT_PATH = Path(__file__).resolve()
REPO_DIR = SCRIPT_PATH.parent.parent
R12_SCRIPT = SCRIPT_PATH.parent / "r12-real-walk.py"
R13_SCRIPT = SCRIPT_PATH.parent / "r13-fast-gate.py"
DEFAULT_DIST_DIR = REPO_DIR / "dist"

SOFT_BUDGET_S = 115.0
HARD_BUDGET_S = 120.0
EDGE_LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=d3d11",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
]

REQUIRED_DIST_FILES = ("index.html", "styles.css", "build-info.json")
REQUIRED_ROUTE_JSON_FILES = ("data/graph.json", "data/map.json", "data/street-life.json")
PLACEHOLDER_TARGET_IDS = frozenset({"nearest-shared", "unknown", "placeholder", "none", ""})
REQUIRED_STAGE_KEYS = (
    "dist_integrity",
    "route_json_integrity",
    "gpu_d3d11",
    "hospital_exit",
    "tea_shop_direct_walk",
    "first_delivery_closure",
    "shared_vehicle_track",
    "hair_dual_braids",
    "hud_toast_layout",
    "mobile_layout",
    "night_perf",
    "desktop_point_lights",
    "mobile_point_lights",
    "dist_recheck",
    "zero_runtime_errors",
)


def load_r12_helpers(r12_path: Path = R12_SCRIPT) -> dict[str, Any]:
    """Load helper functions from r12-real-walk.py without executing main()."""
    if not r12_path.is_file():
        raise FileNotFoundError(f"Missing r12 helper script: {r12_path}")
    ns = runpy.run_path(str(r12_path), run_name="r12_shared")
    needed = (
        "compute_dist_digest",
        "start_static_server",
        "attach_error_listeners",
        "inspect_webgl_renderer",
        "enter_world_via_ui",
        "collect_raf_window",
    )
    missing = [name for name in needed if name not in ns or not callable(ns[name])]
    if missing:
        raise RuntimeError(f"Missing helper functions in {r12_path}: {missing}")
    return {name: ns[name] for name in needed}


def load_r13_helpers(r13_path: Path = R13_SCRIPT) -> dict[str, Any]:
    """Load helper functions from r13-fast-gate.py without executing main()."""
    if not r13_path.is_file():
        raise FileNotFoundError(f"Missing r13 helper script: {r13_path}")
    ns = runpy.run_path(str(r13_path), run_name="r13_shared")
    needed = (
        "evaluate_dist_integrity",
        "evaluate_fps_windows",
        "evaluate_night_perf",
        "evaluate_point_lights",
        "evaluate_rect_gap_and_overlap",
        "evaluate_all_stages",
        "wrap_enter_result",
        "extract_draw_calls",
    )
    missing = [name for name in needed if name not in ns or not callable(ns[name])]
    if missing:
        raise RuntimeError(f"Missing helper functions in {r13_path}: {missing}")
    return {name: ns[name] for name in needed}


class BudgetClock:
    """Monotonic wall-clock supervisor enforcing 115s wrap-up and 120s hard limit."""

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


class NoCacheStaticHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "application/javascript; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".wasm": "application/wasm",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".png": "image/png",
    }

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, format: str, *args: Any) -> None:
        return


class ThreadingLoopbackServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 128


def start_nocache_server(dist_dir: Path) -> tuple[ThreadingLoopbackServer, threading.Thread, str]:
    handler = functools.partial(NoCacheStaticHandler, directory=str(dist_dir))
    httpd = ThreadingLoopbackServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, thread, f"http://127.0.0.1:{port}"


def compute_route_json_digest(dist_dir: Path) -> dict[str, Any]:
    """Compute SHA-256 digest of route/data JSON files not covered by r12 compute_dist_digest."""
    entries: list[dict[str, str]] = []
    if dist_dir.is_dir():
        for p in sorted(dist_dir.rglob("*.json")):
            rel = p.relative_to(dist_dir).as_posix()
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


def evaluate_route_json_integrity(
    route_before: dict[str, Any] | None,
    route_after: dict[str, Any] | None = None,
    expected_route_digest: str = "",
    expected_file_count: int | None = None,
    required_files: tuple[str, ...] = REQUIRED_ROUTE_JSON_FILES,
) -> dict[str, Any]:
    """Validate non-empty route JSON manifest, required core files, optional frozen digest/count, and no drift."""
    errors: list[str] = []
    if not isinstance(route_before, dict):
        return {"passed": False, "errors": ["missing route JSON digest manifest"]}
    file_count = int(route_before.get("file_count") or 0)
    if file_count <= 0:
        errors.append("route JSON file_count must be > 0")
    present = {e.get("file") for e in (route_before.get("files") or []) if isinstance(e, dict)}
    missing = [f for f in required_files if f not in present]
    if missing:
        errors.append(f"missing required route JSON file(s): {missing}")
    if expected_file_count is not None and file_count != expected_file_count:
        errors.append(f"route JSON file_count mismatch: expected={expected_file_count} actual={file_count}")
    if expected_route_digest and route_before.get("combined_sha256") != expected_route_digest:
        errors.append(
            f"route JSON digest mismatch: expected={expected_route_digest} "
            f"actual={route_before.get('combined_sha256')}"
        )
    if isinstance(route_after, dict):
        if route_before.get("combined_sha256") != route_after.get("combined_sha256"):
            errors.append(
                f"route JSON digest drifted: before={route_before.get('combined_sha256')} "
                f"after={route_after.get('combined_sha256')}"
            )
    return {
        "passed": len(errors) == 0,
        "errors": errors,
        "file_count": file_count,
        "combined_sha256": route_before.get("combined_sha256"),
        "missing_required_files": missing,
    }


def evaluate_full_dist_integrity(
    dist_dir: Path,
    expected_digest: str,
    digest_before: dict[str, Any] | None,
    digest_after: dict[str, Any] | None,
    route_before: dict[str, Any] | None,
    route_after: dict[str, Any] | None,
    r13: dict[str, Any],
    build_info: dict[str, Any] | None = None,
    expected_route_digest: str = "",
    expected_route_count: int | None = None,
) -> dict[str, Any]:
    """Validate required dist files, combined digest, expected digest, and route JSON manifest/drift."""
    base = r13["evaluate_dist_integrity"](dist_dir, expected_digest, digest_before, digest_after, build_info)
    errors = list(base["errors"])

    rt = evaluate_route_json_integrity(
        route_before, route_after, expected_route_digest, expected_route_count
    )
    errors.extend(rt["errors"])
    return {"passed": len(errors) == 0, "errors": errors}


def evaluate_hospital_exit(checks: dict[str, Any]) -> dict[str, Any]:
    """Validate real entry into 长沙口腔医院 and exit from far counter/station/doorway with zero [object Object]."""
    errors: list[str] = []
    if checks.get("used_production_venue") is False:
        errors.append("hospital check did not use production venue data")
    if not checks.get("entered_hospital"):
        errors.append("did not enter hospital venue")
    if checks.get("object_object_count", 0) != 0:
        errors.append(f"found {checks.get('object_object_count')} '[object Object]' string(s)")

    exits = checks.get("exits") or {}
    for spot in ("counter_far", "station", "doorway"):
        st = exits.get(spot)
        if not isinstance(st, dict):
            errors.append(f"missing exit check for '{spot}'")
            continue
        if not st.get("exited"):
            errors.append(f"exit '{spot}' failed to return outdoors")
        if not st.get("movable"):
            errors.append(f"exit '{spot}' player not movable after exit")
        if st.get("residual_overlay"):
            errors.append(f"exit '{spot}' left residual indoor overlay")
    return {"passed": len(errors) == 0, "errors": errors}


def evaluate_tea_shop_direct_walk(trace: dict[str, Any], max_chunk_cancels: int = 2) -> dict[str, Any]:
    """Validate Wuyi -> Xiangyun tea shop direct walk without fallback, ground gaps, or chunk cancel storm."""
    errors: list[str] = []
    if trace.get("used_fallback"):
        errors.append("used fallback button instead of direct route")
    if not trace.get("ground_valid_all_frames", False):
        errors.append("encountered missing/invalid ground during walk")
    if not trace.get("progressed", False):
        errors.append("route showed no forward progress")
    if not trace.get("arrived_menu_openable", False):
        errors.append("did not truly arrive at tea shop / menu not openable")
    if trace.get("menu_identity_matched") is False:
        errors.append("opened menu did not match wuyi-tea / 湘韵茶铺 identity")
    if trace.get("false_arrival"):
        errors.append("false arrival detected outside interaction radius")
    if trace.get("chunk_cancel_missing"):
        errors.append("missing chunk cancel telemetry (refusing to default to 0)")
    cancels = int(trace.get("max_chunk_cancels") or 0)
    if cancels > max_chunk_cancels:
        errors.append(f"excessive chunk cancels: {cancels} > {max_chunk_cancels}")
    return {"passed": len(errors) == 0, "errors": errors}


_DELIVERY_GENERIC_TERMS = ("五一广场",)
_DELIVERY_PICKUP_TERMS = ("取货", "取餐", "前往取")
_DELIVERY_DROPOFF_TERMS = ("送达", "交货", "签收", "送往")


def check_delivery_target_match(route_name: str, status_text: str, stage: str | None = None) -> bool:
    """Validate that route card name and delivery status agree on phase and concrete target (not just district word)."""
    rc_t = str(route_name or "").strip()
    cp_t = str(status_text or "").strip()
    if not rc_t or not cp_t:
        return False

    rc_pickup = any(k in rc_t for k in _DELIVERY_PICKUP_TERMS)
    rc_dropoff = any(k in rc_t for k in _DELIVERY_DROPOFF_TERMS)
    cp_pickup = any(k in cp_t for k in _DELIVERY_PICKUP_TERMS)
    cp_dropoff = any(k in cp_t for k in _DELIVERY_DROPOFF_TERMS)

    # (a) Phase semantic conflict: one clearly says pickup, the other clearly says dropoff
    if (rc_pickup and not rc_dropoff and cp_dropoff and not cp_pickup) or (
        rc_dropoff and not rc_pickup and cp_pickup and not cp_dropoff
    ):
        return False

    # (b) Strip generic district words and require concrete target anchor match
    rc_clean = rc_t
    cp_clean = cp_t
    for term in _DELIVERY_GENERIC_TERMS:
        rc_clean = rc_clean.replace(term, "")
        cp_clean = cp_clean.replace(term, "")
    rc_clean = re.sub(r"[·•\-—:\s]+", " ", rc_clean).strip()
    cp_clean = re.sub(r"[·•\-—:\s]+", " ", cp_clean).strip()
    if not rc_clean or not cp_clean:
        return False
    if rc_clean == cp_clean or rc_clean in cp_clean or cp_clean in rc_clean:
        return True

    # Extract concrete entity/phase anchor tokens (excluding generic stop words)
    anchor_pool = ("街口短单", "取货", "取餐", "送达", "交货", "签收", "送往")
    shared_anchors = [tok for tok in anchor_pool if tok in rc_clean and tok in cp_clean]
    if shared_anchors:
        return True

    rc_tokens = {m for m in re.findall(r"[\u4e00-\u9fffA-Za-z0-9]{2,}", rc_clean) if m not in ("前往", "当前", "目标", "配送", "订单")}
    cp_tokens = {m for m in re.findall(r"[\u4e00-\u9fffA-Za-z0-9]{2,}", cp_clean) if m not in ("前往", "当前", "目标", "配送", "订单")}
    return bool(rc_tokens & cp_tokens)


def check_delivery_false_arrival(
    stage: str | None,
    balance: float,
    accepted: bool,
    reached_dropoff_radius: bool,
    dist_to_dropoff_m: float | None,
    dropoff_radius_m: float = 15.0,
) -> bool:
    """Return True if delivery settled prematurely (before acceptance or without reaching dropoff radius)."""
    settled = (stage == "completed") or (float(balance or 0) >= 8.0)
    if not settled:
        return False
    if not accepted:
        return True
    in_radius_now = dist_to_dropoff_m is not None and float(dist_to_dropoff_m) <= float(dropoff_radius_m)
    return not (reached_dropoff_radius or in_radius_now)


def evaluate_delivery_closure(order: dict[str, Any]) -> dict[str, Any]:
    """Validate Wuyi first delivery closure: consistent target, single +8 credit, card/banner cleared and no resurrection."""
    errors: list[str] = []
    if not order.get("target_consistent"):
        errors.append("compass and route card targets diverged")
    if order.get("false_arrival"):
        errors.append("false arrival detected before delivery radius")
    if order.get("balance") != 8:
        errors.append(f"expected balance=8, got {order.get('balance')!r}")
    ledger = list(order.get("ledger_entries") or [])
    plus_eight = [e for e in ledger if float(e.get("amount", 0)) == 8.0]
    if len(plus_eight) != 1:
        errors.append(f"expected exactly 1 ledger entry of +8, got {len(plus_eight)}")
    if not order.get("cleared_next_frame"):
        errors.append("route card / banner not cleared on next frame after settlement")
    if order.get("resurrected_after_2s"):
        errors.append("route card / banner resurrected within 2s after settlement")
    return {"passed": len(errors) == 0, "errors": errors}


def _eval_single_vehicle_track(track: dict[str, Any], prefix: str = "") -> list[str]:
    errors: list[str] = []
    tag = f"{prefix}: " if prefix else ""
    tid = str(track.get("target_id") or "").strip()
    if not tid or tid.lower() in PLACEHOLDER_TARGET_IDS:
        errors.append(f"{tag}missing or placeholder target_id: {tid!r}")
    if track.get("id_consistent") is False:
        errors.append(f"{tag}target_id diverged across select/navigate/approach")
    if not track.get("started"):
        errors.append(f"{tag}tracking did not start walking")
    if float(track.get("net_displacement_m") or 0.0) <= 0.0:
        errors.append(f"{tag}net_displacement_m <= 0")
    start_d = track.get("start_distance_m")
    end_d = track.get("end_distance_m")
    if start_d is None or end_d is None or float(end_d) >= float(start_d):
        errors.append(f"{tag}remaining distance did not decrease: start={start_d} end={end_d}")
    return errors


def evaluate_shared_vehicle_track(track: dict[str, Any]) -> dict[str, Any]:
    """Validate shared vehicle tracking (both ebike and bike when modes present) with real consistent target_id."""
    errors: list[str] = []
    modes = track.get("modes")
    if isinstance(modes, dict):
        for mode in ("ebike", "bike"):
            sub = modes.get(mode)
            if not isinstance(sub, dict):
                errors.append(f"missing shared vehicle mode '{mode}'")
            else:
                errors.extend(_eval_single_vehicle_track(sub, prefix=mode))
    else:
        errors.extend(_eval_single_vehicle_track(track))
    return {"passed": len(errors) == 0, "errors": errors}


def evaluate_hair_dual_braids(diff: dict[str, Any], min_side_diff_px: int = 20) -> dict[str, Any]:
    """Require both left and right sides to show pixel changes vs short hair."""
    errors: list[str] = []
    left_px = int(diff.get("left_changed_px") or 0)
    right_px = int(diff.get("right_changed_px") or 0)
    if left_px < min_side_diff_px:
        errors.append(f"left side pixel diff too small: {left_px} < {min_side_diff_px}")
    if right_px < min_side_diff_px:
        errors.append(f"right side pixel diff too small: {right_px} < {min_side_diff_px}")
    if not diff.get("persisted_slot_match", False):
        errors.append("dual-braid hair slot did not persist consistently")
    return {"passed": len(errors) == 0, "errors": errors}


def evaluate_hud_toast_layout(layout: dict[str, Any], r13: dict[str, Any]) -> dict[str, Any]:
    """Validate #r13-keys vs chat/store zero overlap, toast cleared on store open, and mobile 390x844 zero overlap."""
    errors: list[str] = []
    if not layout.get("keys_visible_before_check"):
        errors.append("#r13-keys not visible before layout check")
    if not layout.get("toast_cleared_on_store_open"):
        errors.append("toast not cleared when store opened")
    if layout.get("toast_covers_price_center"):
        errors.append("toast covers store price center")

    for pair in layout.get("pairs") or []:
        name = pair.get("name", "unnamed")
        a, b = pair.get("a"), pair.get("b")
        if not isinstance(a, dict) or not isinstance(b, dict):
            errors.append(f"pair '{name}' missing rect")
            continue
        res = r13["evaluate_rect_gap_and_overlap"](a, b, min_gap_px=float(pair.get("min_gap_px", 8.0)))
        if not res["passed"]:
            errors.append(f"pair '{name}': {'; '.join(res['errors'])}")
    return {"passed": len(errors) == 0, "errors": errors}


def _make_temp_dist(root: Path, extra_script: bool = False) -> Path:
    """Create a minimal valid temporary dist/ copy for offline self-testing."""
    d = root / "dist"
    (d / "src").mkdir(parents=True, exist_ok=True)
    (d / "assets").mkdir(parents=True, exist_ok=True)
    (d / "index.html").write_text("<!doctype html><html><body>ok</body></html>\n", encoding="utf-8")
    (d / "styles.css").write_text("body { margin: 0; }\n", encoding="utf-8")
    (d / "build-info.json").write_text(json.dumps({"rawSourceVerified": True, "version": "r14-selftest"}), encoding="utf-8")
    (d / "src" / "main.mjs").write_text("export const v = 1;\n", encoding="utf-8")
    data_dir = d / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "graph.json").write_text(json.dumps({"nodes": [], "edges": []}), encoding="utf-8")
    (data_dir / "map.json").write_text(json.dumps({"pois": []}), encoding="utf-8")
    (data_dir / "street-life.json").write_text(json.dumps({"spots": [{"id": "wuyi-tea", "x": -2600, "z": 90}]}), encoding="utf-8")
    if extra_script:
        (d / "assets" / "extra.js").write_text("console.log('extra');\n", encoding="utf-8")
    return d


def run_self_test() -> int:
    """Offline self-calibration verifying zero false positives & zero false negatives without modifying real dist/."""
    checks: list[tuple[str, bool, str]] = []

    def record(name: str, ok: bool, detail: str = "") -> None:
        checks.append((name, ok, detail))
        status = "PASS" if ok else "FAIL"
        print(f"  [{status}] {name}" + (f" ({detail})" if detail else ""))

    print("=== R14 fast-gate --self-test ===")
    r12 = load_r12_helpers()
    r13 = load_r13_helpers()

    with tempfile.TemporaryDirectory(prefix="r14_selftest_") as td:
        tmp = Path(td)

        # 1. Temp dist normal & tampering cases
        d_ok = _make_temp_dist(tmp / "ok")
        dig_ok = r12["compute_dist_digest"](d_ok)
        rt_ok = compute_route_json_digest(d_ok)
        res_ok = evaluate_full_dist_integrity(d_ok, dig_ok["combined_sha256"], dig_ok, dig_ok, rt_ok, rt_ok, r13, {})
        record("dist_valid_accepted", res_ok["passed"], f"files={dig_ok['file_count']}")

        # Deleted required file
        d_del = _make_temp_dist(tmp / "del")
        (d_del / "styles.css").unlink()
        dig_del = r12["compute_dist_digest"](d_del)
        res_del = evaluate_full_dist_integrity(d_del, dig_ok["combined_sha256"], dig_del, dig_del, rt_ok, rt_ok, r13, {})
        record("dist_deleted_file_rejected", not res_del["passed"])

        # Same-length byte tampering
        d_tamper = _make_temp_dist(tmp / "tamper")
        (d_tamper / "src" / "main.mjs").write_text("export const v = 2;\n", encoding="utf-8")
        dig_tamper = r12["compute_dist_digest"](d_tamper)
        res_tamper = evaluate_full_dist_integrity(d_tamper, dig_ok["combined_sha256"], dig_tamper, dig_tamper, rt_ok, rt_ok, r13, {})
        record("dist_same_len_tamper_rejected", not res_tamper["passed"])

        # Added extra script
        d_extra = _make_temp_dist(tmp / "extra", extra_script=True)
        dig_extra = r12["compute_dist_digest"](d_extra)
        res_extra = evaluate_full_dist_integrity(d_extra, dig_ok["combined_sha256"], dig_extra, dig_extra, rt_ok, rt_ok, r13, {})
        record("dist_extra_script_rejected", not res_extra["passed"])

        # Empty directory
        d_empty = tmp / "empty_dist"
        d_empty.mkdir()
        dig_empty = r12["compute_dist_digest"](d_empty)
        res_empty = evaluate_full_dist_integrity(d_empty, dig_ok["combined_sha256"], dig_empty, dig_empty, rt_ok, rt_ok, r13, {})
        record("dist_empty_dir_rejected", not res_empty["passed"])

        # Wrong expected digest
        res_wrong = evaluate_full_dist_integrity(d_ok, "0" * 64, dig_ok, dig_ok, rt_ok, rt_ok, r13, {})
        record("dist_wrong_digest_rejected", not res_wrong["passed"])

        # Route JSON drift
        rt_drift = {"combined_sha256": "f" * 64, "file_count": 3, "files": rt_ok["files"]}
        res_rt = evaluate_full_dist_integrity(d_ok, dig_ok["combined_sha256"], dig_ok, dig_ok, rt_ok, rt_drift, r13, {})
        record("route_json_drift_rejected", not res_rt["passed"])

        # R6: Empty route JSON manifest & missing required file rejected
        rt_empty = {"combined_sha256": "0" * 64, "file_count": 0, "files": []}
        record("route_json_empty_rejected", not evaluate_route_json_integrity(rt_empty)["passed"])
        rt_missing = {"combined_sha256": rt_ok["combined_sha256"], "file_count": 2, "files": [e for e in rt_ok["files"] if e["file"] != "data/graph.json"]}
        record("route_json_missing_graph_rejected", not evaluate_route_json_integrity(rt_missing)["passed"])
        record("route_json_valid_accepted", evaluate_route_json_integrity(rt_ok, rt_ok, rt_ok["combined_sha256"], rt_ok["file_count"])["passed"])

    # 2. FPS 49.99 vs 50.00
    record("fps_49_99_rejected", not r13["evaluate_fps_windows"]([{"elapsedMs": 5000.0, "frameCount": 249, "fps": 49.99}])["passed"])
    record("fps_50_00_accepted", r13["evaluate_fps_windows"]([{"elapsedMs": 5000.0, "frameCount": 250, "fps": 50.00}])["passed"])

    # 3. pointLights checks
    record("pointlights_missing_rejected", not r13["evaluate_point_lights"]({})["passed"])
    record("pointlights_nonzero_rejected", not r13["evaluate_point_lights"]({"pointLights": 1})["passed"])
    record("pointlights_zero_accepted", r13["evaluate_point_lights"]({"pointLights": 0})["passed"])

    # 4. Layout overlap & gap
    a = {"x": 20, "y": 700, "w": 80, "h": 40}
    record("rect_overlap_rejected", not r13["evaluate_rect_gap_and_overlap"](a, {"x": 30, "y": 720, "w": 80, "h": 40})["passed"])
    record("rect_gap_6px_rejected", not r13["evaluate_rect_gap_and_overlap"](a, {"x": 20, "y": 746, "w": 80, "h": 40})["passed"])
    record("rect_gap_8px_accepted", r13["evaluate_rect_gap_and_overlap"](a, {"x": 20, "y": 748, "w": 80, "h": 40})["passed"])

    # 5. Hospital exit
    ok_hosp = {
        "entered_hospital": True,
        "object_object_count": 0,
        "exits": {
            "counter_far": {"exited": True, "movable": True, "residual_overlay": False},
            "station": {"exited": True, "movable": True, "residual_overlay": False},
            "doorway": {"exited": True, "movable": True, "residual_overlay": False},
        },
    }
    record("hospital_exit_valid_accepted", evaluate_hospital_exit({**ok_hosp, "used_production_venue": True})["passed"])
    record("hospital_exit_fake_venue_rejected", not evaluate_hospital_exit({**ok_hosp, "used_production_venue": False})["passed"])
    record("hospital_exit_obj_obj_rejected", not evaluate_hospital_exit({**ok_hosp, "object_object_count": 1})["passed"])
    bad_exits = {**ok_hosp["exits"], "counter_far": {"exited": False, "movable": False, "residual_overlay": True}}
    record("hospital_exit_far_fail_rejected", not evaluate_hospital_exit({**ok_hosp, "exits": bad_exits})["passed"])

    # 6. Tea shop direct walk
    ok_tea = {
        "used_fallback": False,
        "ground_valid_all_frames": True,
        "progressed": True,
        "arrived_menu_openable": True,
        "menu_identity_matched": True,
        "false_arrival": False,
        "chunk_cancel_missing": False,
        "max_chunk_cancels": 1,
    }
    record("tea_walk_valid_accepted", evaluate_tea_shop_direct_walk(ok_tea)["passed"])
    record("tea_walk_false_arrival_rejected", not evaluate_tea_shop_direct_walk({**ok_tea, "false_arrival": True})["passed"])
    record("tea_walk_cancel_storm_rejected", not evaluate_tea_shop_direct_walk({**ok_tea, "max_chunk_cancels": 6})["passed"])
    record("tea_walk_cancel_missing_rejected", not evaluate_tea_shop_direct_walk({**ok_tea, "chunk_cancel_missing": True})["passed"])
    record("tea_walk_wrong_menu_rejected", not evaluate_tea_shop_direct_walk({**ok_tea, "menu_identity_matched": False})["passed"])
    record("tea_walk_fallback_rejected", not evaluate_tea_shop_direct_walk({**ok_tea, "used_fallback": True})["passed"])

    # 7. First delivery closure
    ok_deliv = {
        "target_consistent": True,
        "false_arrival": False,
        "balance": 8,
        "ledger_entries": [{"amount": 8}],
        "cleared_next_frame": True,
        "resurrected_after_2s": False,
    }
    record("delivery_valid_accepted", evaluate_delivery_closure(ok_deliv)["passed"])
    record("delivery_resurrected_rejected", not evaluate_delivery_closure({**ok_deliv, "resurrected_after_2s": True})["passed"])
    record("delivery_duplicate_credit_rejected", not evaluate_delivery_closure({**ok_deliv, "ledger_entries": [{"amount": 8}, {"amount": 8}]})["passed"])
    record("delivery_false_arrival_rejected", not evaluate_delivery_closure({**ok_deliv, "false_arrival": True})["passed"])
    # R2 negative counter-examples: premature settlement after enroute & district-only target mismatch
    record(
        "delivery_premature_settle_after_enroute_detected",
        check_delivery_false_arrival(
            stage="completed",
            balance=8,
            accepted=True,
            reached_dropoff_radius=False,
            dist_to_dropoff_m=42.0,
            dropoff_radius_m=15.0,
        )
        is True,
    )
    record(
        "delivery_district_only_target_mismatch_rejected",
        check_delivery_target_match("五一广场 · 取货点A", "五一广场 · 请送达B", stage="enroute") is False,
    )

    # 8. Shared vehicle tracking (single + dual ebike/bike)
    ok_trk = {"target_id": "wuyi-dock", "id_consistent": True, "started": True, "net_displacement_m": 4.2, "start_distance_m": 59.0, "end_distance_m": 54.8}
    record("vehicle_track_valid_accepted", evaluate_shared_vehicle_track(ok_trk)["passed"])
    record("vehicle_track_dual_valid_accepted", evaluate_shared_vehicle_track({"modes": {"ebike": ok_trk, "bike": {**ok_trk, "start_distance_m": 54.8, "end_distance_m": 51.2}}})["passed"])
    record("vehicle_track_dual_missing_bike_rejected", not evaluate_shared_vehicle_track({"modes": {"ebike": ok_trk}})["passed"])
    record("vehicle_track_placeholder_id_rejected", not evaluate_shared_vehicle_track({**ok_trk, "target_id": "nearest-shared"})["passed"])
    record("vehicle_track_id_mismatch_rejected", not evaluate_shared_vehicle_track({**ok_trk, "id_consistent": False})["passed"])
    record("vehicle_track_no_progress_rejected", not evaluate_shared_vehicle_track({**ok_trk, "end_distance_m": 59.5})["passed"])

    # 9. Dual-braid hair pixel diff
    record("hair_both_sides_accepted", evaluate_hair_dual_braids({"left_changed_px": 120, "right_changed_px": 115, "persisted_slot_match": True})["passed"])
    record("hair_one_side_rejected", not evaluate_hair_dual_braids({"left_changed_px": 120, "right_changed_px": 0, "persisted_slot_match": True})["passed"])

    # 10. HUD / Toast layout
    ok_hud = {
        "keys_visible_before_check": True,
        "toast_cleared_on_store_open": True,
        "toast_covers_price_center": False,
        "pairs": [{"name": "keys_vs_chat", "a": a, "b": {"x": 20, "y": 748, "w": 80, "h": 40}, "min_gap_px": 8.0}],
    }
    record("hud_toast_valid_accepted", evaluate_hud_toast_layout(ok_hud, r13)["passed"])
    record("hud_toast_covers_price_rejected", not evaluate_hud_toast_layout({**ok_hud, "toast_covers_price_center": True}, r13)["passed"])

    # 11. Budget timeout check (115s soft / 120s hard)
    soft_expired = BudgetClock(soft_s=-0.01, hard_s=120.0)
    hard_expired = BudgetClock(soft_s=-1.0, hard_s=-0.01)
    soft_ok = hard_ok = False
    try:
        soft_expired.check("selftest_soft")
    except TimeoutError:
        soft_ok = True
    try:
        hard_expired.check("selftest_hard")
    except TimeoutError:
        hard_ok = True
    record("budget_soft_115s_enforced", soft_ok)
    record("budget_hard_120s_enforced", hard_ok)

    failed = [c for c in checks if not c[1]]
    print(f"=== Result: {len(checks) - len(failed)}/{len(checks)} passed ===")
    return 0 if not failed else 1


def _compute_dual_braid_diff(short_png: bytes, dual_png: bytes, threshold: int = 12) -> dict[str, int]:
    """Compare left/right half pixel changes between short hair and dual-braid hair screenshots."""
    img_a = np.asarray(Image.open(io.BytesIO(short_png)).convert("RGB"), dtype=np.int16)
    img_b = np.asarray(Image.open(io.BytesIO(dual_png)).convert("RGB"), dtype=np.int16)
    h = min(img_a.shape[0], img_b.shape[0])
    w = min(img_a.shape[1], img_b.shape[1])
    diff = np.max(np.abs(img_a[:h, :w] - img_b[:h, :w]), axis=2) > threshold
    mid = w // 2
    return {
        "width": int(w),
        "height": int(h),
        "left_changed_px": int(np.sum(diff[:, :mid])),
        "right_changed_px": int(np.sum(diff[:, mid:])),
    }


def _select_spawn_in_creator(page: Any, spawn_id: str) -> str:
    """Select spawn preset on #character-resident using the real #character-spawn-preset select."""
    sel = page.locator("#character-spawn-preset")
    if sel.count() > 0:
        options = sel.evaluate(
            "el => Array.from(el.options).map(o => ({ value: o.value, text: (o.textContent || '').trim() }))"
        )
        for opt in options:
            if opt["value"] == spawn_id:
                sel.select_option(opt["value"])
                return opt["value"]
        for opt in options:
            if spawn_id.lower() in opt["value"].lower() or spawn_id in opt["text"]:
                sel.select_option(opt["value"])
                return opt["value"]
    btn = page.locator(f'#character-resident [data-spawn="{spawn_id}"]')
    if btn.count() > 0:
        btn.first.click()
        return spawn_id
    return spawn_id


def run_live_gate(
    dist_dir: Path,
    expected_digest: str,
    out_dir: Path,
    expected_route_digest: str = "",
    expected_route_count: int | None = None,
) -> int:
    """Execute the <=120s headless Edge ANGLE D3D11 hard gate against built dist/."""
    from playwright.sync_api import sync_playwright

    clock = BudgetClock(SOFT_BUDGET_S, HARD_BUDGET_S)
    r12 = load_r12_helpers()
    r13 = load_r13_helpers()
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {
        "started_at": datetime.now().isoformat(timespec="seconds"),
        "expected_digest": expected_digest,
        "soft_budget_s": SOFT_BUDGET_S,
        "hard_budget_s": HARD_BUDGET_S,
        "stages": {},
        "stage_timings_s": {},
        "passed": False,
    }
    def mark_time(stage_name: str, t_start: float) -> None:
        report["stage_timings_s"][stage_name] = round(time.monotonic() - t_start, 2)

    clock.check("dist_integrity")
    digest_before = r12["compute_dist_digest"](dist_dir)
    route_before = compute_route_json_digest(dist_dir)
    build_info_path = dist_dir / "build-info.json"
    build_info = json.loads(build_info_path.read_text(encoding="utf-8")) if build_info_path.is_file() else None
    dist_check = evaluate_full_dist_integrity(
        dist_dir, expected_digest, digest_before, None, route_before, None, r13, build_info,
        expected_route_digest=expected_route_digest,
        expected_route_count=expected_route_count,
    )
    report["stages"]["dist_integrity"] = dist_check
    report["stages"]["route_json_integrity"] = evaluate_route_json_integrity(
        route_before, None, expected_route_digest, expected_route_count
    )
    if not dist_check["passed"]:
        report["elapsed_s"] = round(clock.elapsed_s(), 2)
        (out_dir / "r14-fast-gate-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"FAIL dist_integrity: {dist_check['errors']}", file=sys.stderr)
        return 1

    httpd, _thread, base_url = start_nocache_server(dist_dir)
    errors: list[dict[str, str]] = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", headless=True, args=EDGE_LAUNCH_ARGS)
            try:
                clock.check("gpu_check")
                ctx = browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    device_scale_factor=1,
                    service_workers="block",
                )
                page = ctx.new_page()
                r12["attach_error_listeners"](page, errors, "desktop")
                page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded", timeout=clock.remaining_ms(20_000))
                page.locator('#welcome[data-boot-state="ready"]').wait_for(timeout=clock.remaining_ms(25_000))
                gpu_info = r12["inspect_webgl_renderer"](page)
                report["stages"]["gpu_d3d11"] = gpu_info
                if not gpu_info.get("passed"):
                    raise RuntimeError(f"Non-hardware or invalid WebGL renderer: {gpu_info}")

                # Pre-warm isolated delivery desktop context while main context runs character creator & hospital checks
                deliv_ctx = browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    device_scale_factor=1,
                    service_workers="block",
                )
                d2_page = deliv_ctx.new_page()
                r12["attach_error_listeners"](d2_page, errors, "desktop_delivery")
                d2_page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded", timeout=clock.remaining_ms(18_000))

                # Stage A: Character creator dual-braid hair pixel diff + enter world at wuyi
                clock.check("hair_dual_braids")
                page.locator("#start-button").click(timeout=clock.remaining_ms(10_000))
                page.locator("#character-editor").wait_for(state="visible", timeout=clock.remaining_ms(20_000))
                page.wait_for_timeout(200)
                hair_tab = page.locator("#character-tabs button", has_text="发型").first
                hair_tab.click(timeout=clock.remaining_ms(5_000))
                page.locator('[data-card-field="hairStyle"] button').first.wait_for(state="visible", timeout=clock.remaining_ms(5_000))
                hair_btns = page.locator('[data-card-field="hairStyle"] button')
                hair_btns.nth(0).click(timeout=clock.remaining_ms(5_000))
                page.wait_for_timeout(280)
                short_png = page.locator("#character-canvas").screenshot(timeout=clock.remaining_ms(5_000))
                (out_dir / "hair_short.png").write_bytes(short_png)

                hair_btns.nth(8).click(timeout=clock.remaining_ms(5_000))
                page.wait_for_timeout(280)
                dual_png = page.locator("#character-canvas").screenshot(timeout=clock.remaining_ms(5_000))
                (out_dir / "hair_dual_braids.png").write_bytes(dual_png)
                hair_px = _compute_dual_braid_diff(short_png, dual_png)

                page.locator("#character-next").click(timeout=clock.remaining_ms(5_000))
                page.locator("#character-resident").wait_for(state="visible", timeout=clock.remaining_ms(10_000))
                chosen_spawn = _select_spawn_in_creator(page, "wuyi")
                page.locator("#character-nickname").fill("R14门禁")
                t_confirm = time.perf_counter()
                page.locator("#character-confirm").click(timeout=clock.remaining_ms(5_000))
                page.locator("#minimap-button").wait_for(state="visible", timeout=clock.remaining_ms(45_000))
                confirm_ms = round((time.perf_counter() - t_confirm) * 1000.0, 1)
                enter_info = r13["wrap_enter_result"]({"chosen_spawn": chosen_spawn, "confirm_to_hud_ms": confirm_ms})
                report["stages"]["desktop_enter"] = enter_info
                if not enter_info["passed"]:
                    raise RuntimeError(f"Desktop enter failed: {enter_info}")

                persisted_hair = page.evaluate(
                    """() => {
                        const raw = localStorage.getItem('block-changsha-progress-v1');
                        if (raw) {
                            try {
                                const obj = JSON.parse(raw);
                                const ci = obj?.characterIdentity;
                                const hs = ci?.style?.hairStyle ?? ci?.hairStyle ?? ci?.appearance?.hairStyle;
                                if (hs !== undefined && hs !== null) return Number(hs);
                            } catch {}
                        }
                        for (let i = 0; i < localStorage.length; i++) {
                            const k = localStorage.key(i);
                            const v = localStorage.getItem(k) || '';
                            if (v.includes('hairStyle')) {
                                try {
                                    const obj = JSON.parse(v);
                                    const hs = obj?.style?.hairStyle ?? obj?.hairStyle ?? obj?.characterIdentity?.style?.hairStyle ?? obj?.characterIdentity?.hairStyle;
                                    if (hs !== undefined && hs !== null) return Number(hs);
                                } catch {}
                            }
                        }
                        return null;
                    }"""
                )
                hair_summary = {**hair_px, "persisted_hair_style": persisted_hair, "persisted_slot_match": persisted_hair == 8}
                report["stages"]["hair_dual_braids"] = {**evaluate_hair_dual_braids(hair_summary), **hair_summary}

                def _close_open_overlays() -> None:
                    for _ in range(3):
                        open_any = page.evaluate(
                            """() => {
                                const ids = ['shop-panel', 'help-panel', 'map-panel', 'settings-panel', 'smartphone-shell'];
                                for (const id of ids) {
                                    const el = document.getElementById(id);
                                    if (el && !el.hidden && getComputedStyle(el).display !== 'none') return id;
                                }
                                return null;
                            }"""
                        )
                        if not open_any:
                            break
                        page.keyboard.press("Escape")
                        page.wait_for_timeout(120)

                # Stage B: HUD / Toast layout check
                clock.check("hud_toast_layout")
                page.wait_for_timeout(300)
                hud_pre = page.evaluate(
                    """() => {
                        const rect = (id) => {
                            const el = document.getElementById(id);
                            if (!el || el.hidden) return null;
                            const st = getComputedStyle(el);
                            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return null;
                            const r = el.getBoundingClientRect();
                            if (r.width <= 0 || r.height <= 0) return null;
                            return { x: r.x, y: r.y, w: r.width, h: r.height };
                        };
                        const keys = rect('r13-keys');
                        const npc = rect('npc-hint');
                        const street = rect('street-life-bar');
                        const toolbar = rect('toolbar');
                        const pairs = [];
                        if (keys && npc) pairs.push({ name: 'keys_vs_npc', a: keys, b: npc, min_gap_px: 8.0 });
                        if (keys && street) pairs.push({ name: 'keys_vs_street', a: keys, b: street, min_gap_px: 8.0 });
                        if (keys && toolbar) pairs.push({ name: 'keys_vs_toolbar', a: keys, b: toolbar, min_gap_px: 8.0 });
                        return { keys_visible_before_check: Boolean(keys), pairs };
                    }"""
                )
                # Open store via smartphone shell (car-dealer store app) and verify toast cleared & not covering price center
                page.locator("#phone-toggle").click(timeout=clock.remaining_ms(5_000))
                page.locator('#smartphone-shell [data-phone-app="car-dealer"]').wait_for(state="visible", timeout=clock.remaining_ms(8_000))
                page.locator('#smartphone-shell [data-phone-app="car-dealer"]').click(timeout=clock.remaining_ms(5_000))
                page.wait_for_timeout(250)
                shop_toast = page.evaluate(
                    """() => {
                        const toast = document.getElementById('toast');
                        const shown = Boolean(toast && toast.classList.contains('show') && (toast.textContent || '').trim().length > 0);
                        const shop = document.getElementById('shop-panel')?.hidden === false
                            ? document.getElementById('shop-panel')
                            : document.getElementById('smartphone-shell');
                        let covers = false;
                        if (shown && toast && shop) {
                            const tr = toast.getBoundingClientRect();
                            const sr = shop.getBoundingClientRect();
                            const cx = sr.left + sr.width * 0.5;
                            const cy = sr.top + sr.height * 0.5;
                            covers = cx >= tr.left && cx <= tr.right && cy >= tr.top && cy <= tr.bottom;
                        }
                        return { toast_cleared_on_store_open: !shown, toast_covers_price_center: covers };
                    }"""
                )
                _close_open_overlays()
                hud_layout_data = {**hud_pre, **shop_toast}
                report["stages"]["hud_toast_layout"] = {**evaluate_hud_toast_layout(hud_layout_data, r13), **hud_layout_data}

                # Start tea_shop_direct_walk on page 1 NON-BLOCKING so it loads graph + chunk & walks while d2_page boots!
                clock.check("tea_and_delivery_setup")
                _t_dual = time.monotonic()
                tea_start_pos = page.evaluate("() => { const s = window.__game?.world?.getState?.() || {}; return { x: Number(s.x||0), z: Number(s.z||0) }; }")
                tea_cancel_baseline_info = page.evaluate(
                    """() => {
                        const brs = window.__game?.world?.getBetaRenderState?.();
                        if (!brs || brs.cancelledStale === undefined || brs.cancelledStale === null) return null;
                        return {
                            cancelledStale: Number(brs.cancelledStale),
                            recentCancels: Array.isArray(brs.recentCancels) ? brs.recentCancels : [],
                        };
                    }"""
                )
                page.evaluate(
                    """() => {
                        window.__r14TeaPlanState = { done: false, ok: false, reason: null, target: null };
                        (async () => {
                            try {
                                const g = window.__game;
                                if (!g?.planRoute) {
                                    window.__r14TeaPlanState = { done: true, ok: false, reason: 'no planRoute', target: null };
                                    return;
                                }
                                const resp = await fetch('./data/street-life.json');
                                const data = await resp.json();
                                const spot = (data.spots || data || []).find(s => s.id === 'wuyi-tea');
                                if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) {
                                    window.__r14TeaPlanState = { done: true, ok: false, reason: 'missing wuyi-tea in street-life.json', target: null };
                                    return;
                                }
                                const poi = {
                                    id: 'street:wuyi-tea',
                                    streetAnchorId: 'wuyi-tea',
                                    name: '五一广场 · 湘韵茶铺',
                                    world: { x: spot.x, z: spot.z },
                                    streetAnchor: true,
                                    interactionRadius: 3,
                                };
                                const res = await g.planRoute(poi, { walk: true, streetAnchor: true, forceWalk: true });
                                window.__r14TeaPlanState = { done: true, ok: Boolean(res?.reachable), reason: res?.reason || null, target: poi.world };
                            } catch (e) {
                                window.__r14TeaPlanState = { done: true, ok: false, reason: String(e), target: null };
                            }
                        })();
                    }"""
                )

                # Finish entering pre-warmed delivery context at Wuyi spawn and start first_delivery_closure
                d2_page.locator('#welcome[data-boot-state="ready"]').wait_for(timeout=clock.remaining_ms(20_000))
                r12["enter_world_via_ui"](d2_page, spawn_id="wuyi", nickname="R14配送")

                # Start first_delivery_closure on d2_page via real phone UI
                d2_page.locator("#phone-toggle").click(timeout=clock.remaining_ms(5_000))
                d2_page.locator('#smartphone-shell [data-phone-app="delivery"]').wait_for(state="visible", timeout=clock.remaining_ms(8_000))
                d2_page.locator('#smartphone-shell [data-phone-app="delivery"]').click()
                starter_card = d2_page.locator('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"]')
                if starter_card.count() == 0:
                    starter_card = d2_page.locator(".delivery-offer-card").first
                starter_card.wait_for(state="visible", timeout=clock.remaining_ms(10_000))
                starter_card.click()
                d2_page.wait_for_timeout(200)
                if d2_page.locator("#smartphone-shell").is_visible():
                    d2_page.keyboard.press("Escape")
                    d2_page.wait_for_timeout(100)

                # Stage H (overlapped while tea_page and d2_page are actively walking their routes; closed before night_perf!)
                clock.check("mobile_layout")
                _t_mob = time.monotonic()
                m_ctx = browser.new_context(
                    viewport={"width": 390, "height": 844},
                    device_scale_factor=2,
                    has_touch=True,
                    is_mobile=True,
                    service_workers="block",
                )
                m_page = m_ctx.new_page()
                r12["attach_error_listeners"](m_page, errors, "mobile")
                m_page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded", timeout=clock.remaining_ms(18_000))
                m_page.locator('#welcome[data-boot-state="ready"]').wait_for(timeout=clock.remaining_ms(20_000))
                m_enter = r13["wrap_enter_result"](r12["enter_world_via_ui"](m_page, spawn_id="wuyi", nickname="R14手机"))
                report["stages"]["mobile_enter"] = m_enter
                if not m_enter["passed"]:
                    raise RuntimeError(f"Mobile enter failed: {m_enter}")
                m_rects = m_page.evaluate(
                    """() => {
                        const j = document.getElementById('touch-jump');
                        const p = document.getElementById('phone-toggle');
                        if (!j || !p) return null;
                        const jr = j.getBoundingClientRect();
                        const pr = p.getBoundingClientRect();
                        return {
                            jump: { x: jr.x, y: jr.y, w: jr.width, h: jr.height },
                            phone: { x: pr.x, y: pr.y, w: pr.width, h: pr.height },
                        };
                    }"""
                )
                m_errors: list[str] = []
                if m_rects:
                    btn_eval = r13["evaluate_rect_gap_and_overlap"](m_rects["jump"], m_rects["phone"], min_gap_px=8.0)
                    if not btn_eval["passed"]:
                        m_errors.extend(btn_eval["errors"])
                else:
                    m_errors.append("missing #touch-jump or #phone-toggle")

                m_stats = m_page.evaluate("() => window.__game?.world?.getRenderStats?.() || null")
                report["stages"]["mobile_point_lights"] = r13["evaluate_point_lights"](m_stats)

                m_page.locator("#phone-toggle").click(timeout=clock.remaining_ms(5_000))
                m_page.locator('#smartphone-shell [data-phone-app="map"]').wait_for(state="visible", timeout=clock.remaining_ms(8_000))
                m_page.locator('#smartphone-shell [data-phone-app="map"]').click()
                m_page.locator("#map-category-filters").wait_for(state="visible", timeout=clock.remaining_ms(8_000))
                m_page.wait_for_timeout(160)
                expected_cats = ["all", "food", "work", "transit", "shop", "leisure", "favorite"]
                cat_ok = 0
                for cat in expected_cats:
                    chip = m_page.locator(f'#map-category-filters [data-map-cat="{cat}"]')
                    if chip.count() == 0:
                        m_errors.append(f"missing map cat: {cat}")
                        continue
                    chip.scroll_into_view_if_needed(timeout=clock.remaining_ms(4_000))
                    chip.click(timeout=clock.remaining_ms(4_000))
                    m_page.wait_for_timeout(60)
                    if chip.get_attribute("aria-pressed") != "true":
                        m_errors.append(f"cat not pressed: {cat}")
                    else:
                        cat_ok += 1
                chip_overlaps = int(
                    m_page.evaluate(
                        """() => {
                            const chips = Array.from(document.querySelectorAll('#map-category-filters [data-map-cat]'));
                            const rects = chips.map(el => el.getBoundingClientRect());
                            let overlaps = 0;
                            for (let i = 0; i < rects.length; i++) {
                                for (let j = i + 1; j < rects.length; j++) {
                                    const a = rects[i], b = rects[j];
                                    const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
                                    const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
                                    if (ix * iy > 0.5) overlaps++;
                                }
                            }
                            return overlaps;
                        }"""
                    ) or 0
                )
                if chip_overlaps > 0:
                    m_errors.append(f"mobile map chip overlaps={chip_overlaps}")
                report["stages"]["mobile_layout"] = {
                    "passed": len(m_errors) == 0 and cat_ok == 7,
                    "categories_ok": cat_ok,
                    "chip_overlaps": chip_overlaps,
                    "errors": m_errors,
                }
                m_ctx.close()
                mark_time("mobile_layout", _t_mob)

                # R4: Start continuous browser-side per-frame RAF sampler for tea_shop_direct_walk
                page.evaluate(
                    """() => {
                        const state = {
                            running: true,
                            totalFrames: 0,
                            groundHitFrames: 0,
                            lastCancels: null,
                            recentCancels: [],
                        };
                        window.__r14WalkSampler = state;
                        const tick = () => {
                            if (!state.running) return;
                            const w = window.__game?.world;
                            const s = w?.getState?.() || {};
                            const brs = w?.getBetaRenderState?.();
                            state.totalFrames += 1;
                            if (s.groundHit === true && Number.isFinite(s.groundY)) {
                                state.groundHitFrames += 1;
                            }
                            if (brs && brs.cancelledStale !== undefined && brs.cancelledStale !== null) {
                                state.lastCancels = Number(brs.cancelledStale);
                            }
                            if (Array.isArray(brs?.recentCancels)) {
                                state.recentCancels = brs.recentCancels;
                            }
                            requestAnimationFrame(tick);
                        };
                        requestAnimationFrame(tick);
                    }"""
                )

                # R3: Pre-install single-RAF settlement watcher on d2_page BEFORE delivery triggers
                d2_page.evaluate(
                    """() => {
                        const isDomHidden = (el) => {
                            if (!el) return true;
                            if (Boolean(el.hidden)) return true;
                            const cs = getComputedStyle(el);
                            if (cs.display === 'none' || cs.visibility === 'hidden') return true;
                            const rect = el.getBoundingClientRect();
                            return rect.width === 0 || rect.height === 0;
                        };
                        const watch = {
                            running: true,
                            settled: false,
                            settledAtMs: null,
                            nextFrameChecked: false,
                            clearedNextFrame: false,
                            nextFrameDetail: null,
                        };
                        window.__r14SettleWatch = watch;
                        const tick = () => {
                            if (!watch.running) return;
                            const board = document.getElementById('delivery-board');
                            const stg = board?.getAttribute('data-delivery-stage') || null;
                            const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, '')) || 0;
                            if (!watch.settled && (stg === 'completed' || bal >= 8)) {
                                watch.settled = true;
                                watch.settledAtMs = performance.now();
                                // Schedule single RAF for frame + 1 inspection (never treat 'idle' as hidden)
                                requestAnimationFrame(() => {
                                    const rc = document.getElementById('route-card');
                                    const bd = document.getElementById('delivery-board');
                                    const rcHidden = isDomHidden(rc);
                                    const bdHidden = isDomHidden(bd);
                                    watch.nextFrameChecked = true;
                                    watch.clearedNextFrame = Boolean(rcHidden && bdHidden);
                                    watch.nextFrameDetail = { rcHidden, bdHidden, boardStage: bd?.getAttribute('data-delivery-stage') || null };
                                });
                            }
                            if (!watch.nextFrameChecked) {
                                requestAnimationFrame(tick);
                            }
                        };
                        requestAnimationFrame(tick);
                    }"""
                )

                # Interleaved real-walk loop for both tea_shop_direct_walk (page) and first_delivery_closure (d2_page)
                ground_valid_all = True
                tea_progressed = False
                tea_arrived = False
                tea_false_arrival = False
                max_chunk_cancels = 0
                last_tea_dist = None
                tea_planned: dict[str, Any] = {"done": False, "ok": False, "reason": None, "target": None}
                tea_done = False

                deliv_done = False
                deliv_accepted = False
                deliv_accept_attempted = False
                deliv_target_samples = 0
                deliv_target_mismatches = 0
                deliv_false_arrival = False
                deliv_false_arrival_checks = 0
                deliv_reached_dropoff_radius = False
                deliv_min_dropoff_dist_m: float | None = None
                deliv_bal = 0
                deliv_settled_at: float | None = None
                deliv_cleared_next_frame = False
                deliv_resurrected_after_2s = False
                deliv_resurrect_samples = 0
                deliv_last_replan_at = 0.0
                deliv_last_diag: dict[str, Any] = {}
                tea_chunk_cancel_missing = tea_cancel_baseline_info is None
                tea_cancel_baseline = int(tea_cancel_baseline_info["cancelledStale"]) if tea_cancel_baseline_info is not None else 0
                tea_cancel_baseline_len = len(tea_cancel_baseline_info["recentCancels"]) if tea_cancel_baseline_info is not None else 0
                tea_raw_cancels_last = tea_cancel_baseline
                tea_walk_cancels: list[dict[str, Any]] = []
                tea_used_fallback = False

                dual_t0 = time.monotonic()
                while (not tea_done or not deliv_done) and (time.monotonic() - dual_t0) < 58.0:
                    clock.check("tea_and_delivery_walk")
                    # 1. Step tea_shop_direct_walk on page 1
                    if not tea_done:
                        if not tea_planned.get("done"):
                            tea_planned = page.evaluate("() => window.__r14TeaPlanState || { done: false }")
                            if tea_planned.get("done") and not tea_planned.get("ok"):
                                tea_done = True
                        if tea_planned.get("done") and tea_planned.get("ok"):
                            st = page.evaluate(
                                """(target) => new Promise(resolve => requestAnimationFrame(() => {
                                    const w = window.__game?.world;
                                    const s = w?.getState?.() || {};
                                    const autoBtn = document.getElementById('auto-walk');
                                    const routeCard = document.getElementById('route-card');
                                    const streetBar = document.getElementById('street-life-bar');
                                    const sp = w?.getStreetPlayState?.() || {};
                                    const brs = w?.getBetaRenderState?.();
                                    const cancelsRaw = brs && brs.cancelledStale !== undefined && brs.cancelledStale !== null ? Number(brs.cancelledStale) : null;
                                    const recentCancels = Array.isArray(brs?.recentCancels) ? brs.recentCancels : [];
                                    const distToTea = target ? Math.hypot((s.x || 0) - target.x, (s.z || 0) - target.z) : null;
                                    resolve({
                                        x: Number(s.x || 0),
                                        z: Number(s.z || 0),
                                        groundValid: Boolean(s.groundHit === true && Number.isFinite(s.groundY)),
                                        groundY: Number.isFinite(s.groundY) ? Number(s.groundY) : null,
                                        autoWalk: Boolean(s.autoWalk),
                                        usedFallback: Boolean(s.usedFallback),
                                        routeCardHidden: Boolean(routeCard?.hidden),
                                        autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                                        autoText: autoBtn ? autoBtn.textContent.trim() : '',
                                        streetVisible: Boolean(streetBar && !streetBar.hidden),
                                        hasSpot: Boolean(sp?.spot || sp?.candidate),
                                        distToTea,
                                        cancels: cancelsRaw,
                                        recentCancels,
                                    });
                                }))""",
                                tea_planned.get("target"),
                            )
                            last_tea_dist = st["distToTea"]
                            if not st["groundValid"]:
                                ground_valid_all = False
                            if st["usedFallback"]:
                                tea_used_fallback = True
                            if st["cancels"] is None:
                                tea_chunk_cancel_missing = True
                            else:
                                tea_raw_cancels_last = int(st["cancels"])
                                rec = st.get("recentCancels") or []
                                walk_new = rec[tea_cancel_baseline_len:] if len(rec) >= tea_cancel_baseline_len else rec
                                tea_walk_cancels = walk_new
                                start_ck = f"{math.floor(tea_start_pos['x'] / 1024)}_{math.floor(tea_start_pos['z'] / 1024)}"
                                cur_ck = f"{math.floor(st['x'] / 1024)}_{math.floor(st['z'] / 1024)}"
                                tgt = tea_planned.get("target") or {}
                                tgt_ck = f"{math.floor(float(tgt.get('x', st['x'])) / 1024)}_{math.floor(float(tgt.get('z', st['z'])) / 1024)}"
                                protected_keys = {start_ck, cur_ck, tgt_ck}
                                key_counts: dict[str, int] = {}
                                target_cancels = 0
                                for item in walk_new:
                                    ck = str(item.get("key") or "")
                                    if ck:
                                        key_counts[ck] = key_counts.get(ck, 0) + 1
                                        if ck in protected_keys:
                                            target_cancels += 1
                                repeat_cancels = sum(max(0, cnt - 1) for cnt in key_counts.values())
                                tracked_cancels = target_cancels + repeat_cancels
                                if tracked_cancels > max_chunk_cancels:
                                    max_chunk_cancels = tracked_cancels
                            if math.hypot(st["x"] - tea_start_pos["x"], st["z"] - tea_start_pos["z"]) >= 1.5:
                                tea_progressed = True
                            if st["distToTea"] is not None and st["distToTea"] <= 6.5 and (st["streetVisible"] or st["hasSpot"]):
                                tea_arrived = True
                                tea_done = True
                            elif (not st["autoWalk"] or "重新规划" in st["autoText"]) and not st["routeCardHidden"]:
                                if st["autoVisible"] and "暂停" not in st["autoText"] and "停止" not in st["autoText"]:
                                    page.locator("#auto-walk").click()
                            elif not st["autoWalk"] and st["routeCardHidden"] and st["distToTea"] is not None:
                                if st["distToTea"] <= 8.0:
                                    tea_arrived = True
                                else:
                                    tea_false_arrival = True
                                tea_done = True

                    # 2. Step first_delivery_closure on d2_page
                    if not deliv_done:
                        if deliv_settled_at is None:
                            dst = d2_page.evaluate(
                                """() => {
                                    const s = window.__game?.world?.getState?.() || {};
                                    const board = document.getElementById('delivery-board');
                                    const actionBtn = document.getElementById('delivery-action');
                                    const readyCard = document.querySelector('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"][data-delivery-pickup="ready"]');
                                    const autoBtn = document.getElementById('auto-walk');
                                    const routeCard = document.getElementById('route-card');
                                    const rcPhase = document.getElementById('route-phase')?.textContent?.trim() || '';
                                    const rcTitle = document.getElementById('route-name')?.textContent?.trim() || '';
                                    const compassText = document.getElementById('delivery-status')?.textContent?.trim() || '';
                                    const statusText = compassText;
                                    const routeDistText = document.getElementById('route-distance')?.textContent?.trim() || '';
                                    const distMatch = routeDistText.match(/([\\d.]+)\\s*m/i) || compassText.match(/([\\d.]+)\\s*m/i);
                                    const distToDropoffM = distMatch ? Number(distMatch[1]) : null;
                                    const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''));
                                    return {
                                        x: Math.round((s.x || 0) * 10) / 10,
                                        z: Math.round((s.z || 0) * 10) / 10,
                                        autoWalk: Boolean(s.autoWalk),
                                        routeCardHidden: Boolean(routeCard?.hidden),
                                        rcPhase,
                                        rcTitle,
                                        compassText,
                                        statusText,
                                        routeDistText,
                                        distToDropoffM: Number.isFinite(distToDropoffM) ? distToDropoffM : null,
                                        autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                                        autoText: autoBtn ? autoBtn.textContent.trim() : '',
                                        stage: board?.getAttribute('data-delivery-stage') || null,
                                        pickupReady: Boolean(readyCard),
                                        actionVisible: Boolean(actionBtn && !actionBtn.hidden && actionBtn.offsetParent !== null),
                                        actionText: actionBtn ? actionBtn.textContent.trim() : '',
                                        balance: Number.isFinite(bal) ? bal : 0,
                                    };
                                }"""
                            )
                            deliv_last_diag = dst
                            # R2: Valid dual-target comparison ONLY when BOTH route_name and delivery_status are non-empty
                            rc_t = str(dst.get("rcTitle") or "").strip()
                            cp_t = str(dst.get("compassText") or "").strip()
                            stg = dst.get("stage")
                            if rc_t and cp_t:
                                deliv_target_samples += 1
                                if not check_delivery_target_match(rc_t, cp_t, stage=stg):
                                    deliv_target_mismatches += 1
                            deliv_bal = int(dst.get("balance") or 0)
                            dist_m = dst.get("distToDropoffM")
                            if dist_m is not None:
                                dist_val = float(dist_m)
                                if deliv_min_dropoff_dist_m is None or dist_val < deliv_min_dropoff_dist_m:
                                    deliv_min_dropoff_dist_m = dist_val
                                if stg in ("enroute", "awaiting-ack", "ready") and dist_val <= 15.0:
                                    deliv_reached_dropoff_radius = True
                            # R2: Real-time false-arrival check (catches premature settlement even after accepted=True)
                            deliv_false_arrival_checks += 1
                            if check_delivery_false_arrival(
                                stage=stg,
                                balance=deliv_bal,
                                accepted=deliv_accepted,
                                reached_dropoff_radius=deliv_reached_dropoff_radius,
                                dist_to_dropoff_m=dist_m,
                                dropoff_radius_m=15.0,
                            ):
                                deliv_false_arrival = True
                            if stg in ("enroute", "awaiting-ack", "ready", "completed"):
                                deliv_accepted = True
                            if stg == "completed" or deliv_bal >= 8:
                                settle_info = d2_page.evaluate(
                                    """() => {
                                        const w = window.__r14SettleWatch;
                                        if (w && w.nextFrameChecked) {
                                            return { ready: true, cleared: Boolean(w.clearedNextFrame), detail: w.nextFrameDetail };
                                        }
                                        return { ready: false, cleared: false, detail: null };
                                    }"""
                                )
                                if settle_info.get("ready"):
                                    deliv_cleared_next_frame = bool(settle_info.get("cleared"))
                                    deliv_settled_at = time.monotonic()
                            elif not deliv_accepted:
                                if not deliv_accept_attempted and (dst["pickupReady"] or (dst["actionVisible"] and "接单" in dst["actionText"])):
                                    deliv_accept_attempted = True
                                    d2_page.keyboard.press("KeyE")
                                elif (not dst["autoWalk"] or "重新规划" in dst["autoText"]) and not dst["routeCardHidden"]:
                                    if dst["autoVisible"] and "暂停" not in dst["autoText"] and "停止" not in dst["autoText"] and (time.monotonic() - deliv_last_replan_at) >= 1.5:
                                        deliv_last_replan_at = time.monotonic()
                                        d2_page.locator("#auto-walk").click()
                            elif stg == "ready" or (dst["actionVisible"] and any(k in dst["actionText"] for k in ("交货", "送达", "完成"))):
                                d2_page.keyboard.press("KeyE")
                                d2_page.wait_for_timeout(120)
                                if int(d2_page.evaluate("() => Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, '')) || 0")) < 8:
                                    try:
                                        d2_page.locator("#delivery-action").click(timeout=1000)
                                    except Exception:
                                        pass
                            elif (not dst["autoWalk"] or "重新规划" in dst["autoText"]) and not dst["routeCardHidden"]:
                                if dst["autoVisible"] and "暂停" not in dst["autoText"] and "停止" not in dst["autoText"] and (time.monotonic() - deliv_last_replan_at) >= 1.5:
                                    deliv_last_replan_at = time.monotonic()
                                    d2_page.locator("#auto-walk").click()
                        else:
                            res_now = bool(
                                d2_page.evaluate(
                                    """() => {
                                        const isDomHidden = (el) => {
                                            if (!el) return true;
                                            if (Boolean(el.hidden)) return true;
                                            const cs = getComputedStyle(el);
                                            if (cs.display === 'none' || cs.visibility === 'hidden') return true;
                                            const rect = el.getBoundingClientRect();
                                            return rect.width === 0 || rect.height === 0;
                                        };
                                        const rc = document.getElementById('route-card');
                                        const board = document.getElementById('delivery-board');
                                        return !isDomHidden(rc) || !isDomHidden(board);
                                    }"""
                                )
                            )
                            deliv_resurrect_samples += 1
                            if res_now:
                                deliv_resurrected_after_2s = True
                            if (time.monotonic() - deliv_settled_at) >= 2.05:
                                deliv_done = True

                    page.wait_for_timeout(150)

                # R4: Stop continuous browser-side per-frame RAF sampler and collect exact counts
                walk_sampler = page.evaluate(
                    """() => {
                        const s = window.__r14WalkSampler;
                        if (!s) return { totalFrames: 0, groundHitFrames: 0, lastCancels: null };
                        s.running = false;
                        return {
                            totalFrames: Number(s.totalFrames || 0),
                            groundHitFrames: Number(s.groundHitFrames || 0),
                            lastCancels: s.lastCancels,
                        };
                    }"""
                )
                total_raf_frames = int(walk_sampler.get("totalFrames") or 0)
                ground_hit_frames = int(walk_sampler.get("groundHitFrames") or 0)
                ground_valid_all = bool(ground_valid_all and total_raf_frames > 0 and ground_hit_frames == total_raf_frames)
                if walk_sampler.get("lastCancels") is not None:
                    tea_raw_cancels_last = max(tea_raw_cancels_last, int(walk_sampler["lastCancels"]))

                # Finalize tea_shop_direct_walk menu check on page 1 (R4: require real visible #shop-panel + 湘韵茶铺 identity)
                menu_openable = False
                menu_identity_matched = False
                if tea_arrived:
                    page.keyboard.press("KeyE")
                    page.wait_for_timeout(240)
                    menu_info = page.evaluate(
                        """() => {
                            const sp = document.getElementById('shop-panel');
                            const cs = sp ? getComputedStyle(sp) : null;
                            const rect = sp ? sp.getBoundingClientRect() : { width: 0, height: 0 };
                            const panelVisible = Boolean(sp && !sp.hidden && cs && cs.display !== 'none' && cs.visibility !== 'hidden' && rect.width > 0 && rect.height > 0);
                            const vi = window.__game?.world?.getVenueInteraction?.() || {};
                            const text = ((sp?.textContent || '') + ' ' + (vi.venueName || '') + ' ' + (vi.venueId || '') + ' ' + (vi.spotId || '')).toLowerCase();
                            const isXiangyun = text.includes('wuyi-tea') || text.includes('湘韵茶铺');
                            return { openable: panelVisible, isTea: isXiangyun };
                        }"""
                    )
                    menu_openable = bool(menu_info["openable"])
                    menu_identity_matched = bool(menu_info["openable"] and menu_info["isTea"])
                    _close_open_overlays()
                    if page.evaluate("() => Boolean(window.__game?.world?.getVenueInteraction?.()?.inside)"):
                        page.keyboard.press("KeyE")
                        page.wait_for_timeout(180)
                tea_trace = {
                    "planned": tea_planned.get("ok", False),
                    "plan_reason": tea_planned.get("reason"),
                    "used_fallback": tea_used_fallback,
                    "ground_valid_all_frames": ground_valid_all,
                    "total_raf_frames": total_raf_frames,
                    "ground_hit_frames": ground_hit_frames,
                    "progressed": tea_progressed,
                    "arrived_menu_openable": bool(tea_arrived and menu_openable),
                    "menu_identity_matched": menu_identity_matched,
                    "false_arrival": tea_false_arrival,
                    "chunk_cancel_missing": tea_chunk_cancel_missing,
                    "chunk_cancel_baseline": tea_cancel_baseline,
                    "chunk_cancel_raw_end": tea_raw_cancels_last,
                    "total_stale_cancels_delta": max(0, tea_raw_cancels_last - tea_cancel_baseline),
                    "walk_cancels": tea_walk_cancels,
                    "max_chunk_cancels": max_chunk_cancels,
                    "final_dist_m": round(last_tea_dist, 2) if last_tea_dist is not None else None,
                }
                report["stages"]["tea_shop_direct_walk"] = {**evaluate_tea_shop_direct_walk(tea_trace), **tea_trace}

                # Finalize first_delivery_closure IndexedDB check & close d2_page before perf!
                persisted = d2_page.evaluate(
                    """() => new Promise((resolve) => {
                        try {
                            const req = indexedDB.open('block-changsha-economy-offline', 1);
                            req.onerror = () => resolve(null);
                            req.onsuccess = () => {
                                const db = req.result;
                                try {
                                    const tx = db.transaction('ledger', 'readonly');
                                    const g = tx.objectStore('ledger').get('offline');
                                    g.onsuccess = () => { db.close(); resolve(g.result || null); };
                                    g.onerror = () => { db.close(); resolve(null); };
                                } catch { db.close(); resolve(null); }
                            };
                        } catch { resolve(null); }
                    })"""
                )
                ledger_entries: list[dict[str, Any]] = []
                if isinstance(persisted, dict) and isinstance(persisted.get("ledger"), list):
                    ledger_entries = [
                        {"amount": float(e.get("amount", 0)), "reason": e.get("reason") or e.get("type") or ""}
                        for e in persisted["ledger"]
                        if isinstance(e, dict)
                    ]
                    if persisted.get("balance") is not None:
                        deliv_bal = int(persisted["balance"])
                deliv_summary = {
                    "target_consistent": bool(deliv_target_samples > 0 and deliv_target_mismatches == 0),
                    "target_samples": deliv_target_samples,
                    "target_mismatches": deliv_target_mismatches,
                    "resurrect_samples": deliv_resurrect_samples,
                    "false_arrival": deliv_false_arrival,
                    "false_arrival_checks": deliv_false_arrival_checks,
                    "reached_dropoff_radius": deliv_reached_dropoff_radius,
                    "min_dropoff_dist_m": deliv_min_dropoff_dist_m,
                    "balance": deliv_bal,
                    "ledger_entries": ledger_entries,
                    "cleared_next_frame": bool(deliv_cleared_next_frame),
                    "resurrected_after_2s": bool(deliv_resurrected_after_2s),
                    "last_diag": deliv_last_diag,
                }
                report["stages"]["first_delivery_closure"] = {**evaluate_delivery_closure(deliv_summary), **deliv_summary}
                deliv_ctx.close()
                mark_time("tea_and_delivery_concurrent", _t_dual)

                # Stage C: Shared vehicle tracking (R5: both ebike and bike modes)
                clock.check("shared_vehicle_track")
                _t_stage = time.monotonic()

                def _run_shared_vehicle_mode(mode_name: str) -> dict[str, Any]:
                    _close_open_overlays()
                    page.locator("#phone-toggle").click(timeout=clock.remaining_ms(5_000))
                    page.locator('#smartphone-shell [data-phone-app="shared-ride"]').wait_for(state="visible", timeout=clock.remaining_ms(8_000))
                    page.locator('#smartphone-shell [data-phone-app="shared-ride"]').click()
                    track_btn = page.locator('[data-mobility-action="track-nearest"]')
                    track_btn.wait_for(state="visible", timeout=clock.remaining_ms(8_000))
                    mode_btn = page.locator(f'[data-mobility-select="{mode_name}"]')
                    if mode_btn.count() > 0 and mode_btn.is_visible():
                        mode_btn.click(timeout=clock.remaining_ms(3_000))
                        page.wait_for_timeout(80)
                    veh_before = page.evaluate(
                        """() => {
                            const w = window.__game?.world;
                            const s = w?.getState?.() || {};
                            const nv = w?.getNearestVehicle?.() || null;
                            const card = document.querySelector('[data-sheet="shared-ride"]');
                            return {
                                x: Number(s.x || 0),
                                z: Number(s.z || 0),
                                target_id: String(nv?.id || nv?.dockId || '').trim(),
                                vehicle_kind: nv?.vehicleKind || null,
                                selected_vehicle: card?.dataset?.selectedVehicle || null,
                                start_distance_m: Number.isFinite(nv?.distanceM) ? Number(nv.distanceM) : (Number.isFinite(nv?.distance) ? Number(nv.distance) : null),
                            };
                        }"""
                    )
                    track_btn.click(timeout=clock.remaining_ms(5_000))
                    page.wait_for_timeout(200)
                    _close_open_overlays()
                    nav_trace = page.evaluate("() => window.__r14SharedTrackTrace || null") or {}
                    nav_target_id = str(nav_trace.get("dockId") or "").strip()
                    trk_t0 = time.monotonic()
                    veh_started = False
                    veh_after = {**veh_before, "approach_target_id": veh_before["target_id"], "distance_m": veh_before["start_distance_m"]}
                    while (time.monotonic() - trk_t0) < 4.0:
                        clock.check(f"shared_vehicle_track_{mode_name}")
                        cur = page.evaluate(
                            """() => {
                                const w = window.__game?.world;
                                const s = w?.getState?.() || {};
                                const nv = w?.getNearestVehicle?.() || null;
                                const autoBtn = document.getElementById('auto-walk');
                                const routeCard = document.getElementById('route-card');
                                return {
                                    x: Number(s.x || 0),
                                    z: Number(s.z || 0),
                                    autoWalk: Boolean(s.autoWalk),
                                    routeCardHidden: Boolean(routeCard?.hidden),
                                    autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                                    autoText: autoBtn ? autoBtn.textContent.trim() : '',
                                    approach_target_id: String(nv?.id || nv?.dockId || '').trim(),
                                    distance_m: Number.isFinite(nv?.distanceM) ? Number(nv.distanceM) : (Number.isFinite(nv?.distance) ? Number(nv.distance) : null),
                                };
                            }"""
                        )
                        if cur["autoWalk"]:
                            veh_started = True
                        elif not cur["routeCardHidden"] and cur["autoVisible"] and "暂停" not in cur["autoText"] and "停止" not in cur["autoText"]:
                            page.locator("#auto-walk").click()
                        disp = math.hypot(cur["x"] - veh_before["x"], cur["z"] - veh_before["z"])
                        veh_after = cur
                        if veh_started and disp >= 1.2 and cur["distance_m"] is not None and veh_before["start_distance_m"] is not None and cur["distance_m"] < veh_before["start_distance_m"] - 0.5:
                            break
                        page.wait_for_timeout(150)
                    if page.locator("#route-cancel").is_visible():
                        page.locator("#route-cancel").click()
                        page.wait_for_timeout(100)
                    net_disp = round(math.hypot(veh_after["x"] - veh_before["x"], veh_after["z"] - veh_before["z"]), 2)
                    sel_id = veh_before["target_id"]
                    app_id = veh_after.get("approach_target_id") or ""
                    return {
                        "mode": mode_name,
                        "target_id": sel_id,
                        "nav_target_id": nav_target_id,
                        "approach_target_id": app_id,
                        "id_consistent": bool(sel_id and nav_target_id == sel_id and app_id == sel_id),
                        "selected_vehicle": veh_before["selected_vehicle"],
                        "vehicle_kind": veh_before["vehicle_kind"],
                        "started": veh_started or net_disp > 0.5,
                        "net_displacement_m": net_disp,
                        "start_distance_m": round(veh_before["start_distance_m"], 2) if veh_before["start_distance_m"] is not None else None,
                        "end_distance_m": round(veh_after["distance_m"], 2) if veh_after["distance_m"] is not None else None,
                    }

                ebike_track = _run_shared_vehicle_mode("ebike")
                bike_track = _run_shared_vehicle_mode("bike")
                trk_summary = {
                    "target_id": ebike_track["target_id"],
                    "id_consistent": bool(ebike_track["id_consistent"] and bike_track["id_consistent"]),
                    "started": bool(ebike_track["started"] and bike_track["started"]),
                    "net_displacement_m": round(ebike_track["net_displacement_m"] + bike_track["net_displacement_m"], 2),
                    "start_distance_m": ebike_track["start_distance_m"],
                    "end_distance_m": bike_track["end_distance_m"],
                    "modes": {
                        "ebike": ebike_track,
                        "bike": bike_track,
                    },
                }
                report["stages"]["shared_vehicle_track"] = {**evaluate_shared_vehicle_track(trk_summary), **trk_summary}
                mark_time("shared_vehicle_track", _t_stage)

                # Stage F: Hospital indoor entry & 3-spot exit + zero [object Object]
                clock.check("hospital_exit")
                _t_stage = time.monotonic()
                _close_open_overlays()
                hosp_setup = page.evaluate(
                    """async () => {
                        const w = window.__game?.world;
                        const dir = w?.getNearbyBuildingDirectory?.(-2630, 96, 80, 12) || [];
                        const hosp = dir.find(b => String(b.id || '').includes('273260415') || String(b.name || '').includes('口腔医院'))
                            || dir.find(b => String(b.name || '').includes('医院'));
                        const hx = Number.isFinite(hosp?.cx) ? hosp.cx : Number(hosp?.x);
                        const hz = Number.isFinite(hosp?.cz) ? hosp.cz : Number(hosp?.z);
                        if (!hosp || !Number.isFinite(hx) || !Number.isFinite(hz)) {
                            return { found: false, positioned: false, hosp: null, portalReady: false };
                        }
                        // Move player to a real valid outdoor standing spot right outside the hospital entrance
                        const halfSpan = Math.max(Number(hosp.footprintWidthM) || 12, Number(hosp.footprintDepthM) || 12) * 0.5;
                        const candidates = [];
                        for (const pad of [2.5, 5.0, 8.0, 11.0, 14.0]) {
                            const radius = halfSpan + pad;
                            for (let k = 0; k < 12; k++) {
                                const ang = (k / 12) * Math.PI * 2;
                                const cx = hx + Math.cos(ang) * radius;
                                const cz = hz + Math.sin(ang) * radius;
                                const yaw = Math.atan2(hx - cx, -(hz - cz));
                                candidates.push({ x: cx, z: cz, yaw });
                            }
                        }
                        const positioned = Boolean(await w?.restore?.(candidates[0], { alternativeSpawns: candidates.slice(1) }));
                        const vi = w?.getVenueInteraction?.() || null;
                        return {
                            found: true,
                            positioned,
                            portalReady: Boolean(vi && !vi.inside && vi.venue),
                            portalName: vi?.venue?.name || null,
                            hosp: { id: hosp.id, name: hosp.name, cx: hx, cz: hz },
                        };
                    }"""
                )
                def _enter_hospital() -> dict[str, Any]:
                    # R1: Use real production entry trigger (KeyE or #interact-btn) at real hospital doorway; never fabricate venue
                    _close_open_overlays()
                    vi_before = page.evaluate("() => window.__game?.world?.getVenueInteraction?.() || null")
                    if vi_before and vi_before.get("inside"):
                        return {"entered": True, "venueName": (vi_before.get("venue") or {}).get("name"), "method": "already_inside"}
                    interact_btn = page.locator("#interact-btn")
                    if interact_btn.count() > 0 and interact_btn.is_visible():
                        try:
                            interact_btn.click(timeout=clock.remaining_ms(2_000))
                        except Exception:
                            page.keyboard.press("KeyE")
                    else:
                        page.keyboard.press("KeyE")
                    page.wait_for_timeout(240)
                    vi_after = page.evaluate("() => window.__game?.world?.getVenueInteraction?.() || null")
                    if vi_after and vi_after.get("inside"):
                        return {"entered": True, "venueName": (vi_after.get("venue") or {}).get("name"), "method": "ui_or_keyE"}
                    # If an NPC conversation opened instead, dismiss and retry KeyE once
                    page.keyboard.press("Escape")
                    page.wait_for_timeout(120)
                    page.keyboard.press("KeyE")
                    page.wait_for_timeout(240)
                    vi_retry = page.evaluate("() => window.__game?.world?.getVenueInteraction?.() || null")
                    return {
                        "entered": bool(vi_retry and vi_retry.get("inside")),
                        "venueName": (vi_retry.get("venue") or {}).get("name") if isinstance(vi_retry, dict) else None,
                        "method": "retry_keyE",
                    }

                first_enter = _enter_hospital()
                entered_hospital = bool(first_enter["entered"])
                page.wait_for_timeout(180)
                obj_obj_count = int(
                    page.evaluate(
                        """() => {
                            const txt = document.body?.innerText || '';
                            const m = txt.match(/\\[object Object\\]/g);
                            return m ? m.length : 0;
                        }"""
                    )
                )
                hosp_exits: dict[str, dict[str, Any]] = {}
                for spot, walk_ms, exit_mode in (("counter_far", 1000, "keyE"), ("station", 600, "click"), ("doorway", 0, "touch")):
                    if exit_mode == "touch":
                        # R1: Strict native touch exit in a dedicated has_touch=True mobile context
                        # NEVER el.click(), NEVER fall back to KeyE, NEVER synthetic pointer events
                        t_ctx = browser.new_context(
                            viewport={"width": 390, "height": 844},
                            device_scale_factor=2,
                            has_touch=True,
                            is_mobile=True,
                            service_workers="block",
                        )
                        try:
                            t_page = t_ctx.new_page()
                            r12["attach_error_listeners"](t_page, errors, "hosp_touch")
                            t_page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded", timeout=clock.remaining_ms(18_000))
                            t_page.locator('#welcome[data-boot-state="ready"]').wait_for(timeout=clock.remaining_ms(20_000))
                            r12["enter_world_via_ui"](t_page, spawn_id="wuyi", nickname="R14触控")
                            t_setup = t_page.evaluate(
                                """async () => {
                                    const w = window.__game?.world;
                                    const dir = w?.getNearbyBuildingDirectory?.(-2630, 96, 80, 12) || [];
                                    const hosp = dir.find(b => String(b.id || '').includes('273260415') || String(b.name || '').includes('口腔医院'))
                                        || dir.find(b => String(b.name || '').includes('医院'));
                                    const hx = Number.isFinite(hosp?.cx) ? hosp.cx : Number(hosp?.x);
                                    const hz = Number.isFinite(hosp?.cz) ? hosp.cz : Number(hosp?.z);
                                    if (!hosp || !Number.isFinite(hx) || !Number.isFinite(hz)) {
                                        return { found: false, positioned: false };
                                    }
                                    const halfSpan = Math.max(Number(hosp.footprintWidthM) || 12, Number(hosp.footprintDepthM) || 12) * 0.5;
                                    const candidates = [];
                                    for (const pad of [2.5, 5.0, 8.0, 11.0, 14.0]) {
                                        const radius = halfSpan + pad;
                                        for (let k = 0; k < 12; k++) {
                                            const ang = (k / 12) * Math.PI * 2;
                                            const cx = hx + Math.cos(ang) * radius;
                                            const cz = hz + Math.sin(ang) * radius;
                                            const yaw = Math.atan2(hx - cx, -(hz - cz));
                                            candidates.push({ x: cx, z: cz, yaw });
                                        }
                                    }
                                    const positioned = Boolean(await w?.restore?.(candidates[0], { alternativeSpawns: candidates.slice(1) }));
                                    return { found: true, positioned, hx, hz };
                                }"""
                            )
                            t_page.wait_for_timeout(200)
                            t_enter_btn = t_page.locator('#interact-btn')
                            if t_enter_btn.count() > 0 and t_enter_btn.is_visible():
                                box = t_enter_btn.bounding_box()
                                if box and box["width"] > 0 and box["height"] > 0:
                                    t_page.touchscreen.tap(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5)
                            else:
                                t_page.keyboard.press("KeyE")
                            t_page.wait_for_timeout(220)
                            t_vi = t_page.evaluate("() => window.__game?.world?.getVenueInteraction?.() || {}")
                            spot_entered = bool(t_setup.get("found") and t_vi.get("inside"))
                            if not spot_entered:
                                entered_hospital = False
                            exit_btn = t_page.locator('#street-life-bar [data-street-action="venue-exit"], #street-life-bar button').first
                            if exit_btn.count() > 0 and exit_btn.is_visible():
                                box = exit_btn.bounding_box()
                                if box and box["width"] > 0 and box["height"] > 0:
                                    t_page.touchscreen.tap(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5)
                            t_page.wait_for_timeout(220)
                            st_after = t_page.evaluate(
                                """() => {
                                    const w = window.__game?.world;
                                    const vi = w?.getVenueInteraction?.() || {};
                                    const s = w?.getState?.() || {};
                                    const overlay = document.getElementById('venue-overlay');
                                    return {
                                        inside: Boolean(vi.inside),
                                        x: Number(s.x || 0),
                                        z: Number(s.z || 0),
                                        residual_overlay: Boolean(overlay && !overlay.hidden),
                                    };
                                }"""
                            )
                            t_page.keyboard.down("KeyW")
                            t_page.wait_for_timeout(260)
                            t_page.keyboard.up("KeyW")
                            st_moved = t_page.evaluate("() => { const s = window.__game?.world?.getState?.() || {}; return { x: Number(s.x||0), z: Number(s.z||0) }; }")
                            moved_dist = math.hypot(st_moved["x"] - st_after["x"], st_moved["z"] - st_after["z"])
                            hosp_exits[spot] = {
                                "entered": spot_entered,
                                "exit_mode": exit_mode,
                                "exited": spot_entered and (not st_after["inside"]),
                                "movable": moved_dist > 0.3,
                                "moved_m": round(moved_dist, 3),
                                "residual_overlay": st_after["residual_overlay"],
                            }
                        finally:
                            t_ctx.close()
                        continue
                    spot_enter = first_enter if spot == "counter_far" else _enter_hospital()
                    spot_entered = bool(spot_enter["entered"])
                    if spot != "counter_far":
                        page.wait_for_timeout(160)
                    if not spot_entered:
                        entered_hospital = False
                    if walk_ms > 0:
                        page.keyboard.down("KeyW")
                        page.wait_for_timeout(walk_ms)
                        page.keyboard.up("KeyW")
                        page.wait_for_timeout(100)
                    if exit_mode == "click":
                        exit_btn = page.locator('#street-life-bar [data-street-action="venue-exit"], #street-life-bar button').first
                        if exit_btn.count() > 0 and exit_btn.is_visible():
                            exit_btn.click(timeout=clock.remaining_ms(3_000))
                    else:
                        page.keyboard.press("KeyE")
                    page.wait_for_timeout(220)
                    st_after = page.evaluate(
                        """() => {
                            const w = window.__game?.world;
                            const vi = w?.getVenueInteraction?.() || {};
                            const s = w?.getState?.() || {};
                            const overlay = document.getElementById('venue-overlay');
                            return {
                                inside: Boolean(vi.inside),
                                x: Number(s.x || 0),
                                z: Number(s.z || 0),
                                residual_overlay: Boolean(overlay && !overlay.hidden),
                            };
                        }"""
                    )
                    page.keyboard.down("KeyW")
                    page.wait_for_timeout(240)
                    page.keyboard.up("KeyW")
                    st_moved = page.evaluate("() => { const s = window.__game?.world?.getState?.() || {}; return { x: Number(s.x||0), z: Number(s.z||0) }; }")
                    moved_dist = math.hypot(st_moved["x"] - st_after["x"], st_moved["z"] - st_after["z"])
                    hosp_exits[spot] = {
                        "entered": spot_entered,
                        "exit_mode": exit_mode,
                        "exited": spot_entered and (not st_after["inside"]),
                        "movable": moved_dist > 0.05,
                        "moved_m": round(moved_dist, 3),
                        "residual_overlay": st_after["residual_overlay"],
                    }
                hosp_data = {
                    "entered_hospital": entered_hospital,
                    "used_production_venue": bool(hosp_setup.get("found") and hosp_setup.get("positioned")),
                    "hosp_found": bool(hosp_setup.get("found")),
                    "hosp_name": (hosp_setup.get("hosp") or {}).get("name"),
                    "entered_venue_name": first_enter.get("venueName"),
                    "object_object_count": obj_obj_count,
                    "exits": hosp_exits,
                }
                report["stages"]["hospital_exit"] = {**evaluate_hospital_exit(hosp_data), **hosp_data}
                mark_time("hospital_exit", _t_stage)

                # Stage G: High-tier rain-night FPS + pointLights===0
                clock.check("night_perf")
                night_env = page.evaluate(
                    """() => {
                        const w = window.__game?.world;
                        w?.setQuality?.('high');
                        w?.setTimeMode?.('night');
                        w?.setWeather?.('rain');
                        const s = w?.getState?.() || {};
                        const rs = w?.getRenderStats?.() || w?.getStats?.() || {};
                        return {
                            quality: rs.quality || rs.activeQuality || null,
                            time: s.time ?? null,
                            weather: s.weather ?? null,
                            dpr: window.devicePixelRatio ?? null,
                            pointLights: rs.pointLights ?? null,
                        };
                    }"""
                )
                page.wait_for_timeout(min(2000, clock.remaining_ms(2000)))
                windows: list[dict[str, Any]] = []
                frame_checks: list[dict[str, Any]] = []
                n_wins = 2 if clock.remaining_s() > 30.0 else 1
                rs_last: dict[str, Any] = {}
                for wi in range(n_wins):
                    rs_b = page.evaluate("() => window.__game?.world?.getRenderStats?.() || null") or {}
                    w_sample = r12["collect_raf_window"](page, 5000)
                    rs_a = page.evaluate("() => window.__game?.world?.getRenderStats?.() || null") or {}
                    rs_last = rs_a
                    windows.append(w_sample)
                    frame_checks.append({
                        "window": wi,
                        "frameIndex_before": rs_b.get("frameIndex"),
                        "frameIndex_after": rs_a.get("frameIndex"),
                        "drawCalls_after": r13["extract_draw_calls"](rs_a),
                    })
                report["stages"]["night_perf"] = r13["evaluate_night_perf"](windows, night_env, frame_checks, min_fps=50.0)
                report["stages"]["desktop_point_lights"] = r13["evaluate_point_lights"](rs_last)
                ctx.close()
            finally:
                browser.close()
    except Exception as exc:
        report["fatal_error"] = f"{type(exc).__name__}: {exc}"
    finally:
        httpd.shutdown()

    digest_after = r12["compute_dist_digest"](dist_dir)
    route_after = compute_route_json_digest(dist_dir)
    report["stages"]["dist_recheck"] = evaluate_full_dist_integrity(
        dist_dir, expected_digest, digest_before, digest_after, route_before, route_after, r13, build_info,
        expected_route_digest=expected_route_digest,
        expected_route_count=expected_route_count,
    )
    report["runtime_errors"] = errors
    report["stages"]["zero_runtime_errors"] = {"passed": len(errors) == 0, "count": len(errors)}
    report["elapsed_s"] = round(clock.elapsed_s(), 2)
    stage_eval = r13["evaluate_all_stages"](report["stages"], REQUIRED_STAGE_KEYS)
    all_passed = stage_eval["passed"] and clock.elapsed_s() <= HARD_BUDGET_S
    report["stage_summary"] = stage_eval
    report["passed"] = all_passed
    report["all_passed"] = all_passed

    report_path = out_dir / "r14-fast-gate-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Report written: {report_path} (all_passed={all_passed}, elapsed={report['elapsed_s']}s)")
    return 0 if all_passed else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="R14 <=120s Headless Edge ANGLE D3D11 Fast Hard Gate")
    parser.add_argument("--self-test", action="store_true", help="Run offline calibration and boundary self-tests")
    parser.add_argument("--dist", "--dist-dir", dest="dist_dir", type=Path, default=DEFAULT_DIST_DIR, help="Path to built dist/ directory")
    parser.add_argument("--expected-digest", type=str, default="", help="Expected combined SHA-256 digest of dist/")
    parser.add_argument("--expected-route-digest", type=str, default="", help="Expected combined SHA-256 digest of route JSON files")
    parser.add_argument("--expected-route-count", type=int, default=None, help="Expected count of route JSON files (>0)")
    parser.add_argument("--out-dir", type=Path, default=Path(tempfile.gettempdir()) / "r14-fast-gate", help="Output directory for report & screenshots")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()
    return run_live_gate(
        args.dist_dir.resolve(),
        args.expected_digest,
        args.out_dir.resolve(),
        expected_route_digest=args.expected_route_digest,
        expected_route_count=args.expected_route_count,
    )


if __name__ == "__main__":
    raise SystemExit(main())
