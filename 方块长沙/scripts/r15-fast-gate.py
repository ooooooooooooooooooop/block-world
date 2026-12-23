#!/usr/bin/env python3
"""
R15 (v0.3.0) WP-G: <=120s Zero-False-Positive Headless Edge ANGLE D3D11 Hard Gate
and 20-class In-Memory Mutation Self-Test.

Design guarantees:
- Reuses shared helpers from r12-real-walk.py, r13-fast-gate.py, and r14-fast-gate.py
  via `runpy.run_path(..., run_name=...)` without invoking any historical `main()`.
- Never modifies or chains historical gate scripts.
- Strict <=120s monotonic wall-clock budget with outer watchdog process-tree cleanup.
- Recomputes all FPS / frame-time metrics directly from raw RAF timestamps (never trusts passed `fps`).
- `--self-test` runs 1 positive baseline + 20 targeted in-memory mutation negative cases
  using zero real-browser or dist side effects.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import math
import os
import re
import runpy
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

SCRIPT_PATH = Path(__file__).resolve()
REPO_DIR = SCRIPT_PATH.parent.parent
R12_SCRIPT = SCRIPT_PATH.parent / "r12-real-walk.py"
R13_SCRIPT = SCRIPT_PATH.parent / "r13-fast-gate.py"
R14_SCRIPT = SCRIPT_PATH.parent / "r14-fast-gate.py"
DEFAULT_DIST_DIR = REPO_DIR / "dist"

SOFT_BUDGET_S = 115.0
HARD_BUDGET_S = 120.0
EDGE_LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=d3d11",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
]

REQUIRED_STAGE_KEYS = (
    "dist_integrity",
    "route_json_integrity",
    "gpu_d3d11",
    "welcome_first_click",
    "first_reveal_frame",
    "first_delivery_closure",
    "ebike_ride_forward",
    "hospital_indoor_service",
    "tea_shop_and_bag",
    "mobile_map_and_search",
    "mobile_back_real",
    "night_perf",
    "desktop_point_lights",
    "mobile_point_lights",
    "dist_recheck",
    "zero_runtime_errors",
)

PLACEHOLDER_IDS = frozenset({"", "none", "unknown", "placeholder", "nearest-shared"})


def load_shared_helpers() -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """Load helper functions from r12/r13/r14 without executing any main()."""
    r12_ns = runpy.run_path(str(R12_SCRIPT), run_name="r12_shared_r15")
    r13_ns = runpy.run_path(str(R13_SCRIPT), run_name="r13_shared_r15")
    r14_ns = runpy.run_path(str(R14_SCRIPT), run_name="r14_shared_r15")
    r12 = {
        k: r12_ns[k]
        for k in (
            "compute_dist_digest",
            "attach_error_listeners",
            "inspect_webgl_renderer",
            "collect_raf_window",
        )
    }
    r13 = {
        k: r13_ns[k]
        for k in (
            "evaluate_dist_integrity",
            "evaluate_all_stages",
            "extract_draw_calls",
        )
    }
    r14 = {
        k: r14_ns[k]
        for k in (
            "BudgetClock",
            "kill_process_tree",
            "start_nocache_server",
            "compute_route_json_digest",
            "evaluate_route_json_integrity",
            "evaluate_full_dist_integrity",
        )
    }
    return r12, r13, r14


class WatchdogGuard:
    """Hard wall-clock watchdog that terminates this process tree if budget expires."""

    def __init__(self, hard_s: float, kill_fn: Any) -> None:
        self.hard_s = float(hard_s)
        self._kill_fn = kill_fn
        self._stop = threading.Event()
        self.timed_out = False
        self._thread = threading.Thread(target=self._run, daemon=True)

    def _run(self) -> None:
        if not self._stop.wait(self.hard_s):
            self.timed_out = True
            self._kill_fn(os.getpid())
            os._exit(124)

    def __enter__(self) -> "WatchdogGuard":
        self._thread.start()
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self._stop.set()


def evaluate_gpu_renderer(info: dict[str, Any] | None) -> dict[str, Any]:
    """Require hardware RTX 5080 + D3D11, reject SwiftShader or software fallback."""
    if not isinstance(info, dict):
        return {"passed": False, "reason": "missing_gpu_info", "errors": ["missing GPU renderer info"]}
    renderer = str(info.get("unmaskedRenderer") or info.get("renderer") or "")
    low = renderer.lower()
    errors: list[str] = []
    if not renderer:
        errors.append("empty WebGL renderer string")
    if any(tok in low for tok in ("swiftshader", "llvmpipe", "software", "warp")):
        errors.append(f"software GPU renderer rejected: {renderer}")
    if "rtx 5080" not in low:
        errors.append(f"expected RTX 5080 in renderer, got: {renderer}")
    if "d3d11" not in low:
        errors.append(f"expected D3D11 in renderer, got: {renderer}")
    return {
        "passed": len(errors) == 0,
        "reason": "software_gpu" if errors else "ok",
        "renderer": renderer,
        "errors": errors,
    }


def evaluate_point_lights_strict(stats: dict[str, Any] | None) -> dict[str, Any]:
    """Require explicit numeric pointLights === 0; missing or bool fails."""
    if not isinstance(stats, dict) or "pointLights" not in stats or stats["pointLights"] is None:
        return {"passed": False, "reason": "missing_point_lights", "errors": ["missing pointLights field"]}
    val = stats["pointLights"]
    if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val):
        return {"passed": False, "reason": "invalid_point_lights", "errors": [f"invalid pointLights: {val!r}"]}
    if int(val) != 0 or val != 0:
        return {"passed": False, "reason": "nonzero_point_lights", "errors": [f"expected pointLights=0, got {val}"]}
    return {"passed": True, "reason": "ok", "pointLights": 0, "errors": []}


def evaluate_zero_runtime_errors(events: dict[str, Any] | None) -> dict[str, Any]:
    """Require 0 console.error, 0 pageerror, and 0 HTTP >= 400 responses."""
    if not isinstance(events, dict):
        return {"passed": False, "reason": "missing_runtime_errors", "errors": ["missing runtime error ledger"]}
    console_errors = list(events.get("console_errors") or [])
    page_errors = list(events.get("page_errors") or [])
    http_errors = [h for h in (events.get("http_errors") or []) if int(h.get("status", 0)) >= 400]
    errors: list[str] = []
    if console_errors:
        errors.append(f"console.error count={len(console_errors)}")
    if page_errors:
        errors.append(f"pageerror count={len(page_errors)}")
    if http_errors:
        errors.append(f"http>=400 count={len(http_errors)}")
    return {
        "passed": len(errors) == 0,
        "reason": "runtime_console_error" if errors else "ok",
        "errors": errors,
        "console_errors": len(console_errors),
        "page_errors": len(page_errors),
        "http_errors": len(http_errors),
    }


def _load_wuyi_starter_truth() -> dict[str, Any]:
    """Independently load production truth for wuyi-walk-starter from src/delivery-routes.mjs."""
    src_path = REPO_DIR / "src" / "delivery-routes.mjs"
    text = src_path.read_text(encoding="utf-8")
    m = re.search(
        r"routeId\s*:\s*'wuyi-walk-starter'[\s\S]*?name\s*:\s*'([^']+)'[\s\S]*?reward\s*:\s*(\d+)[\s\S]*?anchors\s*:\s*\[([\s\S]*?)\r?\n\s*\]\s*,",
        text,
    )
    if not m:
        raise RuntimeError(f"Failed to parse wuyi-walk-starter truth from {src_path}")
    name = m.group(1)
    reward = float(m.group(2))
    anchors_blob = m.group(3)
    anchors: dict[str, dict[str, Any]] = {}
    for am in re.finditer(
        r"\[\s*'([^']+)'\s*,\s*(\d+)\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\]",
        anchors_blob,
    ):
        role = am.group(1)
        anchors[role] = {
            "role": role,
            "node_id": str(am.group(2)),
            "x": float(am.group(3)),
            "y": float(am.group(4)),
            "z": float(am.group(5)),
            "radius": float(am.group(6)),
        }
    if "pickup" not in anchors or "handoff" not in anchors:
        raise RuntimeError("Missing pickup/handoff anchor in wuyi-walk-starter")
    return {
        "route_id": "wuyi-walk-starter",
        "name": name,
        "reward": reward,
        "pickup": anchors["pickup"],
        "handoff": anchors["handoff"],
        "expected_hud_token": name,
    }


def evaluate_welcome_first_click(sample: dict[str, Any] | None) -> dict[str, Any]:
    """Single click while preload is still running; next RAF shows queued/entered; eventually enters once."""
    if not isinstance(sample, dict):
        return {"passed": False, "reason": "missing_welcome_sample", "errors": ["missing welcome sample"]}
    errors: list[str] = []
    reason = "ok"
    if sample.get("preload_done_at_click") is not False:
        errors.append("click happened after preload finished")
        reason = "late_click"
    click_count = int(sample.get("click_count", 0))
    if click_count != 1:
        errors.append(f"expected single click, got {click_count}")
        reason = "double_click"
    if not sample.get("next_raf_queued_or_entered"):
        errors.append("next RAF did not show queued feedback or entered state")
        reason = "missing_queued_feedback"
    if int(sample.get("enter_count", 0)) != 1:
        errors.append(f"expected enter_count=1, got {sample.get('enter_count')}")
        reason = "bad_enter_count"
    out = {"passed": len(errors) == 0, "reason": reason, "errors": errors}
    for k in ("click_at_ms", "preload_done_at_ms", "creator_reached_at_ms"):
        if k in sample:
            out[k] = sample[k]
    return out


def evaluate_first_reveal_frame(sample: dict[str, Any] | None) -> dict[str, Any]:
    """Validate canvas pixel distribution latched at reveal RAF 0."""
    if not isinstance(sample, dict):
        return {"passed": False, "reason": "missing_reveal_frame", "errors": ["missing reveal frame sample"]}
    errors: list[str] = []
    reason = "ok"
    if sample.get("raf_offset") != 0:
        errors.append(f"must latch at raf_offset=0, got {sample.get('raf_offset')}")
        reason = "delayed_frame"
    if sample.get("cover_visible") is not False:
        errors.append("static cover still visible on reveal frame")
        reason = "cover_still_visible"
    if int(sample.get("width", 0)) <= 0 or int(sample.get("height", 0)) <= 0:
        errors.append("canvas dimensions empty")
        reason = "empty_canvas"
    if int(sample.get("unique_colors", 0)) <= 4 or float(sample.get("luma_std", 0.0)) < 6.0:
        errors.append("reveal frame looks blank or solid dark-cyan/black")
        reason = "blank_or_solid_frame"
    return {
        "passed": len(errors) == 0,
        "reason": reason,
        "errors": errors,
        "raf_offset": sample.get("raf_offset"),
        "width": int(sample.get("width", 0)),
        "height": int(sample.get("height", 0)),
        "unique_colors": int(sample.get("unique_colors", 0)),
        "luma_std": float(sample.get("luma_std", 0.0)),
    }


def evaluate_delivery_closure_strict(sample: dict[str, Any] | None) -> dict[str, Any]:
    """Cross-check runId, routeId, phase, exact targetId, same-layer dist, HUD text, payout, and 1-RAF cleanup."""
    if not isinstance(sample, dict):
        return {"passed": False, "reason": "missing_delivery_sample", "errors": ["missing delivery sample"]}
    errors: list[str] = []
    reason = "ok"
    expected_run_id = str(sample.get("expected_run_id") or "")
    expected_route_id = str(sample.get("expected_route_id") or "")
    expected_phase = str(sample.get("expected_phase") or "")
    expected_target_id = str(sample.get("expected_target_id") or "")

    actual_run_id = str(sample.get("run_id") or "")
    actual_route_id = str(sample.get("route_id") or "")
    actual_phase = str(sample.get("phase") or "")
    actual_target_id = str(sample.get("target_id") or "")

    if not actual_phase:
        errors.append("empty delivery phase")
        reason = "empty_phase"
    if not expected_run_id or actual_run_id in PLACEHOLDER_IDS or actual_run_id != expected_run_id or actual_route_id != expected_route_id:
        errors.append(
            f"order mismatch: expected=({expected_run_id},{expected_route_id}) "
            f"actual=({actual_run_id},{actual_route_id})"
        )
        reason = "wrong_order"
    if actual_target_id in PLACEHOLDER_IDS or actual_target_id != expected_target_id:
        errors.append(f"target mismatch: expected={expected_target_id!r} actual={actual_target_id!r}")
        if reason == "ok":
            reason = "same_district_wrong_node"
    if actual_phase != expected_phase:
        errors.append(f"phase mismatch: expected={expected_phase!r} actual={actual_phase!r}")
        if reason == "ok":
            reason = "same_node_wrong_phase"
    dist_m = float(sample.get("same_layer_dist_m", 999.0))
    max_dist_m = float(sample.get("max_dist_m", 4.0))
    if not math.isfinite(dist_m) or dist_m > max_dist_m:
        errors.append(f"target distance {dist_m:.2f}m exceeds {max_dist_m:.2f}m")
        if reason == "ok":
            reason = "outside_interaction_radius"
    expected_hud = str(sample.get("expected_hud_token") or "").strip()
    hud_text = str(sample.get("hud_text") or "")
    if not expected_hud:
        errors.append("expected_hud_token must not be empty")
        if reason == "ok":
            reason = "hud_mismatch"
    elif expected_hud not in hud_text:
        errors.append(f"HUD missing expected token {expected_hud!r} in {hud_text!r}")
        if reason == "ok":
            reason = "hud_mismatch"
    credit_delta = float(sample.get("wallet_after", 0.0)) - float(sample.get("wallet_before", 0.0))
    expected_payout = float(sample.get("expected_payout", 0.0))
    if abs(credit_delta - expected_payout) > 1e-6:
        errors.append(f"credit delta mismatch: expected={expected_payout} actual={credit_delta}")
        if reason == "ok":
            reason = "bad_payout"
    if sample.get("post_clear_waypoints", 1) != 0:
        errors.append("residual waypoints after settlement RAF")
        if reason == "ok":
            reason = "residual_after_settlement"
    if sample.get("post_clear_planning_toast"):
        errors.append("residual planning toast after settlement RAF")
        if reason == "ok":
            reason = "residual_after_settlement"
    if "已走完路线" in str(sample.get("post_clear_hud_text") or ""):
        errors.append("residual '已走完路线' after settlement RAF")
        if reason == "ok":
            reason = "residual_after_settlement"
    return {
        "passed": len(errors) == 0,
        "reason": reason,
        "errors": errors,
        "route_id": actual_route_id,
        "target_id": actual_target_id,
        "phase": actual_phase,
        "same_layer_dist_m": round(dist_m, 3) if math.isfinite(dist_m) else dist_m,
        "credit_delta": round(credit_delta, 3),
    }


def evaluate_ebike_ride_strict(sample: dict[str, Any] | None) -> dict[str, Any]:
    """Require real frame/rental/balance/type, >=5m forward net displacement over 3s, continuous trajectory."""
    if not isinstance(sample, dict):
        return {"passed": False, "reason": "missing_ebike_sample", "errors": ["missing ebike sample"]}
    errors: list[str] = []
    reason = "ok"
    if not sample.get("frame_id") or not sample.get("rental_id") or not sample.get("vehicle_type"):
        errors.append("missing frame_id, rental_id, or vehicle_type")
        reason = "missing_rental_metadata"
    expected_frame_id = sample.get("expected_frame_id")
    if expected_frame_id and str(sample.get("frame_id") or "") != str(expected_frame_id):
        errors.append(f"frame_id mismatch: expected={expected_frame_id!r} actual={sample.get('frame_id')!r}")
        if reason == "ok":
            reason = "frame_id_mismatch"
    if "balance_before" in sample or "balance_after" in sample:
        bal_before = float(sample.get("balance_before", 0.0))
        bal_after = float(sample.get("balance_after", bal_before))
        if not (bal_after < bal_before):
            errors.append(f"shared ebike ride did not deduct balance: before={bal_before} after={bal_after}")
            if reason == "ok":
                reason = "no_ride_charge"
    pts = list(sample.get("trajectory") or [])
    net_forward = 0.0
    if len(pts) < 4:
        errors.append("trajectory too short")
        reason = "insufficient_trajectory"
    else:
        fx, fz = sample.get("forward_vec", (0.0, 1.0))
        norm = math.hypot(float(fx), float(fz)) or 1.0
        ux, uz = float(fx) / norm, float(fz) / norm
        x0, z0 = float(pts[0][0]), float(pts[0][1])
        x1, z1 = float(pts[-1][0]), float(pts[-1][1])
        net_forward = (x1 - x0) * ux + (z1 - z0) * uz
        if net_forward < 5.0:
            errors.append(f"forward net displacement {net_forward:.2f}m < 5.0m")
            reason = "mount_only_no_forward_travel"
        max_step = max(
            math.hypot(float(pts[i][0]) - float(pts[i - 1][0]), float(pts[i][1]) - float(pts[i - 1][1]))
            for i in range(1, len(pts))
        )
        if max_step > 8.0:
            errors.append(f"discontinuous trajectory jump: max_step={max_step:.2f}m")
            reason = "trajectory_teleport"
    if not sample.get("still_mounted_end"):
        errors.append("unexpectedly unmounted during 3s forward ride")
        if reason == "ok":
            reason = "unexpected_unmount"
    return {
        "passed": len(errors) == 0,
        "reason": reason,
        "errors": errors,
        "net_forward_m": round(net_forward, 3),
        "frame_id": sample.get("frame_id"),
        "expected_frame_id": expected_frame_id,
        "balance_before": sample.get("balance_before"),
        "balance_after": sample.get("balance_after"),
    }


def evaluate_hospital_indoor_service(sample: dict[str, Any] | None) -> dict[str, Any]:
    """Inside oral hospital near counter (~2m), E stays indoor & opens hospital/lobby service panel; strict exit button returns outdoor."""
    if not isinstance(sample, dict):
        return {"passed": False, "reason": "missing_hospital_sample", "errors": ["missing hospital sample"]}
    errors: list[str] = []
    reason = "ok"
    if "口腔医院" not in str(sample.get("venue_name") or ""):
        errors.append("wrong venue (expected 口腔医院)")
        reason = "wrong_venue"
    counter_dist = float(sample.get("counter_dist_m", 99.0))
    if counter_dist > 3.5:
        errors.append(f"counter distance {counter_dist:.2f}m > 3.5m")
        if reason == "ok":
            reason = "counter_too_far"
    if sample.get("after_e_indoor") is not True or sample.get("after_e_service_open") is not True:
        errors.append("pressing E near counter exited room instead of opening service panel")
        reason = "exit_masquerading_as_service"
    if sample.get("service_panel_valid") is not True:
        errors.append("service panel did not display verified hospital/lobby service identity")
        if reason == "ok":
            reason = "invalid_hospital_service_panel"
    if sample.get("exit_button_clicked") is not True:
        errors.append("independent venue-exit button was not found/clicked")
        if reason == "ok":
            reason = "missing_venue_exit_button"
    if sample.get("after_exit_indoor") is not False:
        errors.append("explicit exit did not return player outdoor")
        if reason == "ok":
            reason = "exit_failed"
    return {
        "passed": len(errors) == 0,
        "reason": reason,
        "errors": errors,
        "venue_name": sample.get("venue_name"),
        "counter_dist_m": round(counter_dist, 3),
        "service_panel_valid": bool(sample.get("service_panel_valid")),
        "exit_button_clicked": bool(sample.get("exit_button_clicked")),
    }


def evaluate_tea_shop_and_bag(sample: dict[str, Any] | None) -> dict[str, Any]:
    """Xiangyun tea shop opens exclusive drink menu with actionable drinks (no fashion/vehicle); bag opens with no vehicle catalog."""
    if not isinstance(sample, dict):
        return {"passed": False, "reason": "missing_tea_sample", "errors": ["missing tea shop sample"]}
    errors: list[str] = []
    reason = "ok"
    if sample.get("shop_title") != "湘韵茶铺":
        errors.append(f"opened wrong shop: {sample.get('shop_title')!r}")
        reason = "wrong_shop_opened"
    drink_count = sample.get("drink_action_count")
    if not isinstance(drink_count, (int, float)) or isinstance(drink_count, bool) or int(drink_count) <= 0:
        errors.append(f"tea shop missing actionable drink buttons: drink_action_count={drink_count!r}")
        if reason == "ok":
            reason = "missing_drink_actions"
    if sample.get("bag_opened") is not True:
        errors.append(f"bag panel was not confirmed opened: bag_opened={sample.get('bag_opened')!r}")
        if reason == "ok":
            reason = "bag_not_opened"
    shop_fashion = sample.get("shop_has_fashion_selected")
    if shop_fashion is not False or sample.get("has_fashion_selected") is True:
        errors.append(f"tea shop fashion leak or missing check: shop_has_fashion_selected={shop_fashion!r}")
        if reason == "ok":
            reason = "shop_menu_leak"
    shop_vehicle = sample.get("shop_has_vehicle_catalog")
    if shop_vehicle is not False or sample.get("has_vehicle_catalog") is True:
        errors.append(f"tea shop vehicle catalog leak or missing check: shop_has_vehicle_catalog={shop_vehicle!r}")
        if reason == "ok":
            reason = "shop_menu_leak"
    bag_vehicle = sample.get("bag_has_vehicle_catalog")
    if bag_vehicle is not False or sample.get("bag_has_car_buy_card") is True:
        errors.append(f"bag contains vehicle catalog/car-buy card or missing check: bag_has_vehicle_catalog={bag_vehicle!r}")
        if reason == "ok":
            reason = "bag_car_buy_leak"
    return {
        "passed": len(errors) == 0,
        "reason": reason,
        "errors": errors,
        "shop_title": sample.get("shop_title"),
        "drink_action_count": drink_count,
        "bag_opened": sample.get("bag_opened"),
    }


def evaluate_mobile_map_and_search(sample: dict[str, Any] | None) -> dict[str, Any]:
    """Map expand growth >=25%, bottom gap <=8px, restore delta <=2px, search checks."""
    if not isinstance(sample, dict):
        return {"passed": False, "reason": "missing_mobile_map_sample", "errors": ["missing mobile map sample"]}
    errors: list[str] = []
    reason = "ok"
    avail_h = float(sample.get("available_height_px", 0.0))
    collapsed_h = float(sample.get("map_collapsed_h_px", 0.0))
    expanded_h = float(sample.get("map_expanded_h_px", 0.0))
    restored_h = float(sample.get("map_restored_h_px", 0.0))
    growth = expanded_h - collapsed_h
    if avail_h <= 0 or growth < 0.25 * avail_h:
        errors.append(f"map height growth {growth:.1f}px < 25% of {avail_h:.1f}px")
        reason = "map_not_grown"
    if float(sample.get("bottom_gap_px", 999.0)) > 8.0:
        errors.append(f"bottom gap {sample.get('bottom_gap_px')}px > 8px")
        if reason == "ok":
            reason = "map_bottom_gap"
    if abs(restored_h - collapsed_h) > 2.0:
        errors.append(f"map restore delta {abs(restored_h - collapsed_h):.1f}px > 2px")
        if reason == "ok":
            reason = "map_restore_drift"
    if not sample.get("fishing_prompt_shown") or not sample.get("fishing_found_after_all"):
        errors.append("category switch fishing search failed")
        if reason == "ok":
            reason = "search_fishing_failed"
    anchor_id = str(sample.get("full_name_anchor_id") or sample.get("tea_full_name_hit_id") or "")
    if anchor_id != "wuyi-tea":
        errors.append(f"full-name search for 湘韵茶铺 expected anchor 'wuyi-tea', got {anchor_id!r}")
        if reason == "ok":
            reason = "search_tea_failed"
    return {
        "passed": len(errors) == 0,
        "reason": reason,
        "errors": errors,
        "map_growth_px": round(growth, 2),
        "bottom_gap_px": sample.get("bottom_gap_px"),
        "full_name_anchor_id": anchor_id,
    }


def evaluate_mobile_back_real(sample: dict[str, Any] | None) -> dict[str, Any]:
    """Real page.go_back() must fire popstate, keep same URL & documentId, close phone, and prove real post-back control."""
    if not isinstance(sample, dict):
        return {"passed": False, "reason": "missing_mobile_back", "errors": ["missing mobile back sample"]}
    errors: list[str] = []
    reason = "ok"
    if not sample.get("popstate_fired"):
        errors.append("popstate did not fire")
        reason = "fake_back"
    if sample.get("url_before") != sample.get("url_after"):
        errors.append("URL changed on go_back")
        reason = "fake_back"
    if sample.get("doc_id_before") != sample.get("doc_id_after"):
        errors.append("document changed on go_back")
        reason = "fake_back"
    if sample.get("phone_open_after") is not False:
        errors.append("phone remained open after go_back")
        if reason == "ok":
            reason = "phone_not_closed"
    if sample.get("game_controllable_after") is not True or sample.get("control_input_verified") is not True:
        errors.append("game real input control not verified after go_back")
        if reason == "ok":
            reason = "game_uncontrollable"
    return {
        "passed": len(errors) == 0,
        "reason": reason,
        "errors": errors,
        "popstate_fired": bool(sample.get("popstate_fired")),
        "control_delta_m": sample.get("control_delta_m"),
        "control_delta_yaw": sample.get("control_delta_yaw"),
    }


def recompute_window_from_raf(
    timestamps_ms: list[float],
    min_fps: float = 50.0,
    require_zero_over_50ms: bool = True,
) -> dict[str, Any]:
    """Independently recompute FPS and over_50ms strictly from raw RAF timestamps."""
    if not isinstance(timestamps_ms, list) or len(timestamps_ms) < 2:
        return {"passed": False, "reason": "insufficient_raf_samples", "errors": ["need >=2 RAF timestamps"]}
    dts: list[float] = []
    for i, ts in enumerate(timestamps_ms):
        if isinstance(ts, bool) or not isinstance(ts, (int, float)) or not math.isfinite(ts):
            return {"passed": False, "reason": "nonfinite_raf_timestamp", "errors": [f"bad timestamp at {i}"]}
        if i > 0:
            dt = float(ts) - float(timestamps_ms[i - 1])
            if dt <= 0:
                return {"passed": False, "reason": "nonmonotonic_raf_timestamp", "errors": [f"dt={dt} at {i}"]}
            dts.append(dt)
    duration_s = (float(timestamps_ms[-1]) - float(timestamps_ms[0])) / 1000.0
    fps = len(dts) / duration_s if duration_s > 0 else 0.0
    over_50ms = sum(1 for dt in dts if dt > 50.0)
    max_dt = max(dts)
    sorted_dts = sorted(dts)
    p95_dt = sorted_dts[min(len(sorted_dts) - 1, int(0.95 * len(sorted_dts)))]
    errors: list[str] = []
    reason = "ok"
    if fps < min_fps:
        errors.append(f"recomputed fps {fps:.4f} < {min_fps:.2f}")
        reason = "fps_below_50"
    if require_zero_over_50ms and over_50ms > 0:
        errors.append(f"over_50ms={over_50ms} (max_dt={max_dt:.2f}ms)")
        reason = "frame_over_50ms" if reason == "ok" else reason
    return {
        "passed": len(errors) == 0,
        "reason": reason,
        "fps": round(fps, 4),
        "over_50ms": over_50ms,
        "max_dt_ms": round(max_dt, 3),
        "p95_dt_ms": round(p95_dt, 3),
        "intervals": len(dts),
        "raf_timestamps_ms": [round(float(t), 3) for t in timestamps_ms],
        "errors": errors,
    }


def evaluate_night_perf_strict(
    windows: list[dict[str, Any]],
    min_fps: float = 50.0,
    require_state: bool = False,
) -> dict[str, Any]:
    """Require >=2 consecutive 5s windows, each recomputed independently from raw RAF timestamps, with full-window state checks."""
    if not isinstance(windows, list) or len(windows) < 2:
        return {"passed": False, "reason": "insufficient_night_windows", "errors": ["need >=2 5s night windows"]}
    results = []
    errors: list[str] = []
    first_reason = "ok"
    for idx, w in enumerate(windows):
        # Intentionally IGNORE w.get("fps")!
        ts_list = w.get("raf_timestamps_ms") or w.get("timestamps_ms") or []
        res = recompute_window_from_raf(ts_list, min_fps=min_fps, require_zero_over_50ms=True)
        w_state = w.get("state")
        if require_state or isinstance(w_state, dict):
            res["state"] = w_state
            if not isinstance(w_state, dict):
                res["passed"] = False
                res["errors"].append("missing full-window night/rain/high/wuyi state")
                if res["reason"] == "ok":
                    res["reason"] = "invalid_night_state"
            else:
                for edge in ("start", "end"):
                    st = w_state.get(edge) if isinstance(w_state.get(edge), dict) else w_state
                    q = str(st.get("quality") or "").lower()
                    tm = str(st.get("time_mode") or "").lower()
                    wt = str(st.get("weather") or "").lower()
                    dist = str(st.get("district") or "").lower()
                    if q != "high" or tm != "night" or wt != "rain" or ("wuyi" not in dist and "五一" not in dist):
                        res["passed"] = False
                        res["errors"].append(
                            f"state[{edge}] invalid: quality={q!r} time={tm!r} weather={wt!r} district={dist!r}"
                        )
                        if res["reason"] == "ok":
                            res["reason"] = "invalid_night_state"
        results.append(res)
        if not res["passed"]:
            errors.append(f"window[{idx}]: {', '.join(res['errors'])}")
            if first_reason == "ok":
                first_reason = res["reason"]
    return {
        "passed": len(errors) == 0,
        "reason": first_reason,
        "windows": results,
        "errors": errors,
    }


def _make_uniform_raf(duration_ms: float, dt_ms: float) -> list[float]:
    n = int(round(duration_ms / dt_ms))
    return [round(i * dt_ms, 6) for i in range(n + 1)]


def _build_baseline_fixture() -> dict[str, Any]:
    """Clean passing in-memory fixture covering all R15 WP-G evaluators."""
    return {
        "gpu": {"renderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 5080 Direct3D11 vs_5_0 ps_5_0, D3D11)"},
        "point_lights": {"pointLights": 0},
        "runtime_errors": {"console_errors": [], "page_errors": [], "http_errors": []},
        "welcome": {
            "preload_done_at_click": False,
            "click_count": 1,
            "next_raf_queued_or_entered": True,
            "enter_count": 1,
        },
        "reveal": {
            "raf_offset": 0,
            "cover_visible": False,
            "width": 1280,
            "height": 720,
            "unique_colors": 128,
            "luma_std": 28.4,
        },
        "delivery": {
            "expected_run_id": "run-1",
            "expected_route_id": "wuyi-walk-starter",
            "expected_phase": "pickup",
            "expected_target_id": "13892440175",
            "run_id": "run-1",
            "route_id": "wuyi-walk-starter",
            "phase": "pickup",
            "target_id": "13892440175",
            "same_layer_dist_m": 2.1,
            "max_dist_m": 4.0,
            "expected_hud_token": "取货",
            "hud_text": "前往老街臭豆腐取货",
            "wallet_before": 0.0,
            "wallet_after": 8.0,
            "expected_payout": 8.0,
            "post_clear_waypoints": 0,
            "post_clear_planning_toast": False,
            "post_clear_hud_text": "空闲中",
        },
        "ebike": {
            "frame_id": "ebike-042",
            "expected_frame_id": "ebike-042",
            "rental_id": "rent-9001",
            "vehicle_type": "ebike",
            "balance_before": 10.0,
            "balance_after": 8.0,
            "forward_vec": (0.0, 1.0),
            "trajectory": [(0.0, 0.0), (0.0, 1.8), (0.0, 3.6), (0.0, 5.4)],
            "still_mounted_end": True,
        },
        "hospital": {
            "venue_name": "长沙口腔医院",
            "counter_dist_m": 2.0,
            "after_e_indoor": True,
            "after_e_service_open": True,
            "service_panel_valid": True,
            "exit_button_clicked": True,
            "after_exit_indoor": False,
        },
        "tea_and_bag": {
            "shop_title": "湘韵茶铺",
            "drink_action_count": 3,
            "bag_opened": True,
            "shop_has_fashion_selected": False,
            "shop_has_vehicle_catalog": False,
            "bag_has_vehicle_catalog": False,
            "has_fashion_selected": False,
            "has_vehicle_catalog": False,
            "bag_has_car_buy_card": False,
        },
        "mobile_map": {
            "available_height_px": 600.0,
            "map_collapsed_h_px": 180.0,
            "map_expanded_h_px": 420.0,
            "map_restored_h_px": 180.0,
            "bottom_gap_px": 4.0,
            "fishing_prompt_shown": True,
            "fishing_found_after_all": True,
            "full_name_anchor_id": "wuyi-tea",
            "tea_full_name_hit_id": "wuyi-tea",
        },
        "mobile_back": {
            "popstate_fired": True,
            "url_before": "http://127.0.0.1:4173/",
            "url_after": "http://127.0.0.1:4173/",
            "doc_id_before": "doc-1",
            "doc_id_after": "doc-1",
            "phone_open_after": False,
            "game_controllable_after": True,
            "control_input_verified": True,
        },
        "night_windows": [
            {"fps": 999.0, "timestamps_ms": _make_uniform_raf(5000.0, 20.0)},  # exactly 50.0 FPS
            {"fps": 999.0, "timestamps_ms": _make_uniform_raf(5000.0, 20.0)},
        ],
        "dist_before": {"combined_sha256": "aaa"},
        "dist_after": {"combined_sha256": "aaa"},
        "budget_elapsed_s": 98.0,
    }


def _evaluate_fixture_case(name: str, fx: dict[str, Any], target_stage: str) -> dict[str, Any]:
    if target_stage == "gpu":
        return evaluate_gpu_renderer(fx["gpu"])
    if target_stage == "point_lights":
        return evaluate_point_lights_strict(fx["point_lights"])
    if target_stage == "runtime_errors":
        return evaluate_zero_runtime_errors(fx["runtime_errors"])
    if target_stage == "welcome":
        return evaluate_welcome_first_click(fx["welcome"])
    if target_stage == "reveal":
        return evaluate_first_reveal_frame(fx["reveal"])
    if target_stage == "delivery":
        return evaluate_delivery_closure_strict(fx["delivery"])
    if target_stage == "ebike":
        return evaluate_ebike_ride_strict(fx["ebike"])
    if target_stage == "hospital":
        return evaluate_hospital_indoor_service(fx["hospital"])
    if target_stage == "tea_and_bag":
        return evaluate_tea_shop_and_bag(fx["tea_and_bag"])
    if target_stage == "mobile_map":
        return evaluate_mobile_map_and_search(fx["mobile_map"])
    if target_stage == "mobile_back":
        return evaluate_mobile_back_real(fx["mobile_back"])
    if target_stage == "night_perf":
        return evaluate_night_perf_strict(fx["night_windows"], min_fps=50.0)
    if target_stage == "timeout":
        ok = fx["budget_elapsed_s"] <= HARD_BUDGET_S
        return {"passed": ok, "reason": "ok" if ok else "budget_timeout", "errors": [] if ok else ["timeout"]}
    if target_stage == "dist_drift":
        ok = fx["dist_before"]["combined_sha256"] == fx["dist_after"]["combined_sha256"]
        return {"passed": ok, "reason": "ok" if ok else "digest_drift", "errors": [] if ok else ["digest drifted"]}
    raise ValueError(f"Unknown stage {target_stage}")


def run_self_test() -> int:
    """Run 1 positive baseline + 20 targeted in-memory mutation negative cases."""
    t0 = time.monotonic()
    cases: list[tuple[str, str, Any, bool, str]] = []

    # Baseline positive (must pass all)
    base = _build_baseline_fixture()
    cases.append(("baseline_positive_50fps", "night_perf", base, True, "ok"))

    def mutate(fn: Any) -> dict[str, Any]:
        import copy
        d = copy.deepcopy(_build_baseline_fixture())
        fn(d)
        return d

    # 20 distinct negative mutation classes
    cases.extend([
        ("01_same_district_wrong_node", "delivery", mutate(lambda d: d["delivery"].update(target_id="3924210919")), False, "same_district_wrong_node"),
        ("02_same_node_wrong_phase", "delivery", mutate(lambda d: d["delivery"].update(phase="dropoff")), False, "same_node_wrong_phase"),
        ("03_empty_phase", "delivery", mutate(lambda d: d["delivery"].update(phase="")), False, "empty_phase"),
        ("04_wrong_order", "delivery", mutate(lambda d: d["delivery"].update(run_id="run-999")), False, "wrong_order"),
        ("05_ebike_mount_only_offset", "ebike", mutate(lambda d: d["ebike"].update(trajectory=[(0.0, 0.0), (0.0, 0.5), (0.0, 0.8), (0.0, 1.0)])), False, "mount_only_no_forward_travel"),
        ("06_wrong_shop_opened", "tea_and_bag", mutate(lambda d: d["tea_and_bag"].update(shop_title="国潮服装店")), False, "wrong_shop_opened"),
        ("07_exit_masquerading_as_service", "hospital", mutate(lambda d: d["hospital"].update(after_e_indoor=False, after_e_service_open=False)), False, "exit_masquerading_as_service"),
        ("08_double_click_welcome", "welcome", mutate(lambda d: d["welcome"].update(click_count=2)), False, "double_click"),
        ("09_delayed_reveal_frame", "reveal", mutate(lambda d: d["reveal"].update(raf_offset=1)), False, "delayed_frame"),
        ("10_fake_mobile_back", "mobile_back", mutate(lambda d: d["mobile_back"].update(popstate_fired=False)), False, "fake_back"),
        ("11_map_not_grown", "mobile_map", mutate(lambda d: d["mobile_map"].update(map_expanded_h_px=250.0)), False, "map_not_grown"),
        ("12_fps_49_99", "night_perf", mutate(lambda d: d["night_windows"][0].update(timestamps_ms=_make_uniform_raf(5000.0, 20.004))), False, "fps_below_50"),
        ("13_single_frame_50_01ms", "night_perf", mutate(lambda d: d["night_windows"][0].update(timestamps_ms=[0.0, 50.01] + [50.01 + 16.0 * (i + 1) for i in range(320)])), False, "frame_over_50ms"),
        ("14_software_gpu_swiftshader", "gpu", mutate(lambda d: d["gpu"].update(renderer="ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))")), False, "software_gpu"),
        ("15_missing_point_lights", "point_lights", mutate(lambda d: d.update(point_lights={})), False, "missing_point_lights"),
        ("16_console_error", "runtime_errors", mutate(lambda d: d["runtime_errors"].update(console_errors=["TypeError: boom"])), False, "runtime_console_error"),
        ("17_budget_timeout", "timeout", mutate(lambda d: d.update(budget_elapsed_s=120.5)), False, "budget_timeout"),
        ("18_digest_drift", "dist_drift", mutate(lambda d: d["dist_after"].update(combined_sha256="bbb")), False, "digest_drift"),
        ("19_bag_car_buy_leak", "tea_and_bag", mutate(lambda d: d["tea_and_bag"].update(bag_has_vehicle_catalog=True, bag_has_car_buy_card=True)), False, "bag_car_buy_leak"),
        ("20_residual_after_settlement", "delivery", mutate(lambda d: d["delivery"].update(post_clear_hud_text="已走完路线")), False, "residual_after_settlement"),
        ("21_wrong_tea_search_anchor_id", "mobile_map", mutate(lambda d: d["mobile_map"].update(full_name_anchor_id="wrong-hospital", tea_full_name_hit_id="wrong-hospital")), False, "search_tea_failed"),
        ("22_tea_shop_title_only_missing_fields", "tea_and_bag", mutate(lambda d: d.__setitem__("tea_and_bag", {"shop_title": "湘韵茶铺"})), False, "missing_drink_actions"),
    ])

    results: list[dict[str, Any]] = []
    failures: list[str] = []
    for name, stage, fx, expect_pass, expect_reason in cases:
        res = _evaluate_fixture_case(name, fx, stage)
        ok = (bool(res["passed"]) == expect_pass) and (res.get("reason") == expect_reason)
        results.append({
            "case": name,
            "stage": stage,
            "expect_pass": expect_pass,
            "actual_pass": bool(res["passed"]),
            "expect_reason": expect_reason,
            "actual_reason": res.get("reason"),
            "ok": ok,
        })
        if not ok:
            failures.append(f"{name}: expected ({expect_pass}, {expect_reason}), got ({res['passed']}, {res.get('reason')})")

    payload = {
        "gate": "r15-fast-gate",
        "mode": "self-test",
        "passed": len(failures) == 0,
        "total_cases": len(cases),
        "negative_cases": len(cases) - 1,
        "elapsed_ms": round((time.monotonic() - t0) * 1000.0, 2),
        "failures": failures,
        "results": results,
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0 if not failures else 1


def _collect_welcome_and_reveal_init_script() -> str:
    """Pre-navigation init script tracking click timing, preload completion, creator arrival, and popstate."""
    return r"""(() => {
        if (window.__r15Probe) return;
        const probe = {
            docId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            popstateCount: 0,
            clickCount: 0,
            enterCount: 0,
            preloadDoneAtClick: null,
            clickAtMs: null,
            preloadDoneAtMs: null,
            creatorReachedAtMs: null,
            nextRafQueuedOrEntered: false,
            _coverWasVisible: true,
        };
        window.__r15Probe = probe;
        window.addEventListener('popstate', () => { probe.popstateCount += 1; });

        const tick = () => {
            const now = performance.now();
            const welcome = document.getElementById('welcome');
            if (probe.preloadDoneAtMs === null && welcome?.getAttribute('data-boot-state') === 'ready') {
                probe.preloadDoneAtMs = Number(now.toFixed(2));
            }
            const ce = document.getElementById('character-editor');
            const ceOpen = Boolean(ce && !ce.hidden && getComputedStyle(ce).display !== 'none');
            if (probe.creatorReachedAtMs === null && ceOpen) {
                probe.creatorReachedAtMs = Number(now.toFixed(2));
            }
            const coverVisible = Boolean(welcome && !welcome.hidden && getComputedStyle(welcome).display !== 'none' && getComputedStyle(welcome).visibility !== 'hidden');
            if (probe._coverWasVisible && !coverVisible) {
                probe.enterCount += 1;
            }
            probe._coverWasVisible = coverVisible;
            if (!window.__r15FirstRevealFrame || probe.preloadDoneAtMs === null) {
                requestAnimationFrame(tick);
            }
        };
        requestAnimationFrame(tick);
    })();"""


def _collect_raw_raf_window(page: Any, duration_ms: int = 5000) -> dict[str, Any]:
    """Collect raw monotonic RAF timestamps directly in the browser for independent recomputation."""
    return page.evaluate(
        """(durMs) => new Promise((resolve) => {
            const timestamps_ms = [];
            let start = null;
            const step = (ts) => {
                if (start === null) start = ts;
                timestamps_ms.push(ts);
                if ((ts - start) >= durMs) {
                    resolve({ timestamps_ms });
                    return;
                }
                requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        })""",
        int(duration_ms),
    )


def _read_world_perf_state(page: Any) -> dict[str, Any]:
    """Read live quality, time_mode, weather, and district from the running world."""
    return page.evaluate(
        """() => {
            const w = window.__game?.world;
            const s = w?.getState?.() || {};
            const rs = w?.getRenderStats?.() || {};
            const x = Number(s.x);
            const z = Number(s.z);
            const inWuyiCoords = Number.isFinite(x) && Number.isFinite(z) && x >= -3100 && x <= -2450 && z >= -100 && z <= 400;
            const placeText = String(s.district || s.area || s.place?.district || s.place?.name || s.nearestPoi?.district || '');
            const district = placeText || (inWuyiCoords ? 'wuyi' : 'unknown');
            return {
                quality: String(rs.activeQuality || rs.quality || s.quality || s.qualityMode || ''),
                time_mode: String(s.timeMode || s.time || ''),
                weather: String(s.weather || ''),
                district,
                x: Number.isFinite(x) ? Number(x.toFixed(2)) : null,
                z: Number.isFinite(z) ? Number(z.toFixed(2)) : null,
            };
        }"""
    ) or {}


def _start_async_raf_capture(page: Any, key: str, duration_ms: int = 3500) -> None:
    """Start a non-blocking raw RAF timestamp collector in the browser."""
    page.evaluate(
        """({ key, durMs }) => {
            window.__r15RafCaptures = window.__r15RafCaptures || {};
            const cap = { done: false, timestamps_ms: [] };
            window.__r15RafCaptures[key] = cap;
            let start = null;
            const step = (ts) => {
                if (start === null) start = ts;
                cap.timestamps_ms.push(ts);
                if ((ts - start) >= durMs) {
                    cap.done = true;
                    return;
                }
                requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        }""",
        {"key": key, "durMs": int(duration_ms)},
    )


def _read_async_raf_capture(page: Any, key: str, timeout_ms: int = 6000) -> list[float]:
    """Wait for a previously started async RAF capture and return its raw timestamps."""
    try:
        page.wait_for_function(
            "(k) => Boolean(window.__r15RafCaptures && window.__r15RafCaptures[k] && window.__r15RafCaptures[k].done)",
            arg=key,
            timeout=timeout_ms,
        )
    except Exception:
        pass
    ts = page.evaluate("(k) => (window.__r15RafCaptures && window.__r15RafCaptures[k] ? window.__r15RafCaptures[k].timestamps_ms : [])", key)
    return list(ts or [])


def _close_open_overlays(page: Any) -> None:
    """Close only actually-open modal/phone/shop/help overlays (never press Escape when idle, which opens #help-panel)."""
    for _ in range(4):
        try:
            open_any = page.evaluate(
                """() => {
                    const shell = document.getElementById('smartphone-shell');
                    if (shell && (shell.open || (!shell.hidden && getComputedStyle(shell).display !== 'none'))) return 'smartphone-shell';
                    const ids = ['shop-panel', 'inventory-panel', 'place-panel', 'venue-service-panel', 'help-panel', 'map-panel', 'settings-panel'];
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
            page.wait_for_timeout(100)
        except Exception:
            break


def _run_welcome_and_reveal_stage(page: Any, url: str, clock: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """Stage: welcome_first_click + first_reveal_frame."""
    page.add_init_script(_collect_welcome_and_reveal_init_script())
    page.goto(f"{url}/?debug=1", wait_until="domcontentloaded", timeout=clock.remaining_ms(20_000))
    start_btn = page.locator("#start-button:not([disabled])")
    start_btn.wait_for(state="visible", timeout=clock.remaining_ms(12_000))

    click_meta = page.evaluate(
        """() => {
            const welcome = document.getElementById('welcome');
            const bootState = welcome?.getAttribute('data-boot-state') || 'loading';
            const preloadDone = bootState === 'ready';
            const btn = document.getElementById('start-button');
            const clickAtMs = Number(performance.now().toFixed(2));
            if (window.__r15Probe) {
                window.__r15Probe.preloadDoneAtClick = preloadDone;
                window.__r15Probe.clickAtMs = clickAtMs;
                window.__r15Probe.clickCount += 1;
            }
            btn?.click();
            return new Promise((resolve) => {
                requestAnimationFrame(() => {
                    const w2 = document.getElementById('welcome');
                    const hidden = !w2 || w2.hidden || getComputedStyle(w2).display === 'none';
                    const txt = (btn?.textContent || '').trim();
                    const queued = hidden || Boolean(btn?.dataset?.queued) || /载入|准备|进入|排队/.test(txt);
                    if (window.__r15Probe) window.__r15Probe.nextRafQueuedOrEntered = queued;
                    resolve({ preload_done_at_click: preloadDone, queued_on_next_raf: queued, click_at_ms: clickAtMs });
                });
            });
        }"""
    )
    # Wait for world reveal (#minimap-button) or first-time character editor (#character-editor)
    page.wait_for_function(
        """() => {
            const ce = document.getElementById('character-editor');
            const mm = document.getElementById('minimap-button');
            const ceOpen = Boolean(ce && !ce.hidden && getComputedStyle(ce).display !== 'none');
            const mmOpen = Boolean(mm && !mm.hidden && getComputedStyle(mm).display !== 'none' && mm.offsetParent !== null);
            return ceOpen || mmOpen;
        }""",
        timeout=clock.remaining_ms(24_000),
    )
    if page.evaluate(
        """() => {
            const ce = document.getElementById('character-editor');
            return Boolean(ce && !ce.hidden && getComputedStyle(ce).display !== 'none');
        }"""
    ):
        next_btn = page.locator("#character-next")
        if next_btn.is_visible():
            next_btn.click(timeout=clock.remaining_ms(5_000))
        page.locator("#character-resident").wait_for(state="visible", timeout=clock.remaining_ms(10_000))
        nick = page.locator("#character-nickname")
        if nick.is_visible():
            nick.fill("R15门禁", timeout=clock.remaining_ms(5_000))
        confirm_btn = page.locator("#character-confirm")
        confirm_btn.wait_for(state="visible", timeout=clock.remaining_ms(5_000))
        confirm_btn.click(timeout=clock.remaining_ms(5_000))
    page.locator("#minimap-button").wait_for(state="visible", timeout=clock.remaining_ms(25_000))
    page.locator("#phone-toggle").wait_for(state="visible", timeout=clock.remaining_ms(10_000))
    # Wait strictly for the synchronous first-reveal WebGL readPixels latch (no post-frame screenshot fallback)
    try:
        page.wait_for_function(
            "() => Boolean(window.__r15FirstRevealFrame)",
            timeout=clock.remaining_ms(5_000),
        )
    except Exception:
        pass
    probe = page.evaluate("() => window.__r15Probe || {}") or {}
    welcome_sample = {
        "preload_done_at_click": bool(probe.get("preloadDoneAtClick", click_meta.get("preload_done_at_click", True))),
        "click_count": int(probe.get("clickCount", 1)),
        "next_raf_queued_or_entered": bool(probe.get("nextRafQueuedOrEntered", click_meta.get("queued_on_next_raf", False))),
        "enter_count": int(probe.get("enterCount", 0)),
        "click_at_ms": probe.get("clickAtMs", click_meta.get("click_at_ms")),
        "preload_done_at_ms": probe.get("preloadDoneAtMs"),
        "creator_reached_at_ms": probe.get("creatorReachedAtMs"),
    }
    reveal_sample = page.evaluate("() => window.__r15FirstRevealFrame || null")
    return welcome_sample, reveal_sample


def _start_first_delivery_walk(page: Any, clock: Any) -> float:
    """Kick off Wuyi first delivery order via real phone UI and start auto-walk; returns wallet_before."""
    _close_open_overlays(page)
    wallet_before = float(
        page.evaluate(
            "() => Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0"
        ) or 0.0
    )
    # Install single-RAF settlement watcher before accepting order
    page.evaluate(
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
                nextFrameChecked: false,
                clearedNextFrame: false,
                postClearHud: '',
                postClearWaypoints: 0,
                postClearToast: false,
            };
            window.__r15SettleWatch = watch;
            const tick = () => {
                if (!watch.running) return;
                const board = document.getElementById('delivery-board');
                const stg = board?.getAttribute('data-delivery-stage') || '';
                const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0;
                if (!watch.settled && (stg === 'completed' || bal >= 8)) {
                    watch.settled = true;
                    requestAnimationFrame(() => {
                        const rc = document.getElementById('route-card');
                        const bd = document.getElementById('delivery-board');
                        const s = window.__game?.world?.getState?.() || {};
                        const toast = (document.getElementById('toast')?.textContent || '').trim();
                        watch.nextFrameChecked = true;
                        watch.clearedNextFrame = Boolean(isDomHidden(rc) && isDomHidden(bd));
                        watch.postClearHud = isDomHidden(bd) ? '' : (bd?.textContent || '').trim();
                        watch.postClearWaypoints = Array.isArray(s.waypoints) ? s.waypoints.length : Number(s.waypointCount || 0);
                        watch.postClearToast = toast.includes('规划');
                    });
                }
                if (!watch.nextFrameChecked) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        }"""
    )

    # Ensure world HUD is ready before interacting with phone
    page.locator("#minimap-button").wait_for(state="visible", timeout=clock.remaining_ms(12_000))
    page.locator("#phone-toggle").wait_for(state="visible", timeout=clock.remaining_ms(8_000))

    # Open delivery app via real phone UI and pick starter route
    page.locator("#phone-toggle").click(timeout=clock.remaining_ms(5_000))
    page.locator('#smartphone-shell [data-phone-app="delivery"]').wait_for(state="visible", timeout=clock.remaining_ms(6_000))
    page.locator('#smartphone-shell [data-phone-app="delivery"]').click(timeout=clock.remaining_ms(5_000))
    starter_card = page.locator('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"]')
    if starter_card.count() == 0:
        starter_card = page.locator(".delivery-offer-card").first
    starter_card.wait_for(state="visible", timeout=clock.remaining_ms(8_000))
    starter_card.click(timeout=clock.remaining_ms(5_000))
    page.wait_for_timeout(200)
    if page.locator("#smartphone-shell").is_visible():
        page.keyboard.press("Escape")
        page.wait_for_timeout(100)
    # Wait briefly for route calculation to enable auto-walk and start walking
    try:
        page.wait_for_function(
            """() => {
                const s = window.__game?.world?.getState?.() || {};
                const aw = document.getElementById('auto-walk');
                return Boolean(s.autoWalk || (aw && !aw.hidden && !aw.disabled && aw.offsetParent !== null));
            }""",
            timeout=clock.remaining_ms(5_000),
        )
        aw_state = page.evaluate("() => { const s = window.__game?.world?.getState?.() || {}; const aw = document.getElementById('auto-walk'); return { auto: Boolean(s.autoWalk), txt: (aw?.textContent || '').trim() }; }") or {}
        if not aw_state.get("auto") and "暂停" not in str(aw_state.get("txt") or ""):
            page.locator("#auto-walk").click(timeout=clock.remaining_ms(2_000))
    except Exception:
        pass
    return wallet_before


def _finish_first_delivery_stage(page: Any, clock: Any, wallet_before: float) -> tuple[dict[str, Any], list[float]]:
    """Complete Wuyi first delivery order walk, cross-check against independent production truth + 1-RAF hide + 2s non-resurrection."""
    truth = _load_wuyi_starter_truth()
    handoff = truth["handoff"]
    handoff_x, handoff_z = float(handoff["x"]), float(handoff["z"])
    expected_reward = float(truth["reward"])

    t0 = time.monotonic()
    last_snap: dict[str, Any] = {}
    accepted = False
    last_replan_at = 0.0
    settled_at: float | None = None
    post_clear_hud = ""
    post_clear_waypoints = 0
    post_clear_toast = False
    accepted_run_id = ""
    observed_run_id = ""
    observed_route_id = ""
    observed_phase = ""
    observed_handoff_target_id = ""
    observed_hud_text = ""
    observed_min_handoff_dist: float | None = None
    walk_raf_started = False

    max_delivery_s = min(64.0, max(15.0, clock.remaining_s() - 14.0))
    while (time.monotonic() - t0) < max_delivery_s:
        clock.check("first_delivery_closure")
        snap = page.evaluate(
            """({ hx, hz }) => {
                const s = window.__game?.world?.getState?.() || {};
                const board = document.getElementById('delivery-board');
                const actionBtn = document.getElementById('delivery-action');
                const readyCard = document.querySelector('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"][data-delivery-pickup="ready"]');
                const autoBtn = document.getElementById('auto-walk');
                const routeCard = document.getElementById('route-card');
                const rcTitle = (document.getElementById('route-name')?.textContent || '').trim();
                const statusText = (document.getElementById('delivery-status')?.textContent || '').trim();
                const px = Number(s.x);
                const pz = Number(s.z);
                const handoffDist = (Number.isFinite(px) && Number.isFinite(pz)) ? Math.hypot(px - hx, pz - hz) : 999;
                const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0;
                const stage = board?.getAttribute('data-delivery-stage') || '';
                const runId = board?.getAttribute('data-delivery-run-id') || '';
                const routeId = board?.getAttribute('data-delivery-route-id') || '';
                const targetId = board?.getAttribute('data-target-id') || '';
                return {
                    run_id: String(runId),
                    route_id: String(routeId),
                    phase: String(stage),
                    target_id: String(targetId),
                    same_layer_dist_m: Number.isFinite(handoffDist) ? Number(handoffDist.toFixed(3)) : 999,
                    hud_text: `${rcTitle} ${statusText}`.trim(),
                    wallet: bal,
                    autoWalk: Boolean(s.autoWalk),
                    routeCardHidden: Boolean(routeCard?.hidden),
                    autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                    autoText: autoBtn ? (autoBtn.textContent || '').trim() : '',
                    pickupReady: Boolean(readyCard),
                    actionVisible: Boolean(actionBtn && !actionBtn.hidden && actionBtn.offsetParent !== null),
                    actionText: actionBtn ? (actionBtn.textContent || '').trim() : '',
                };
            }""",
            {"hx": handoff_x, "hz": handoff_z},
        ) or {}
        last_snap = snap
        stg = str(snap.get("phase") or "")
        if stg:
            observed_phase = stg
        if snap.get("run_id"):
            if not accepted_run_id:
                accepted_run_id = str(snap["run_id"])
            observed_run_id = str(snap["run_id"])
        if snap.get("route_id"):
            observed_route_id = str(snap["route_id"])
        if snap.get("target_id"):
            observed_handoff_target_id = str(snap["target_id"])
        if snap.get("hud_text") and stg in ("enroute", "awaiting-ack", "ready", "completed"):
            observed_hud_text = str(snap["hud_text"])
        cur_dist = float(snap.get("same_layer_dist_m", 999.0))
        if cur_dist < 999.0 and (observed_min_handoff_dist is None or cur_dist < observed_min_handoff_dist):
            observed_min_handoff_dist = cur_dist
        if stg in ("enroute", "awaiting-ack", "ready", "completed"):
            accepted = True
            if not walk_raf_started and snap.get("autoWalk"):
                walk_raf_started = True
                _start_async_raf_capture(page, "desktop_walk", 3500)

        if stg == "completed" or float(snap.get("wallet", 0.0)) >= wallet_before + expected_reward:
            if settled_at is None:
                settled_at = time.monotonic()
                watch = page.evaluate(
                    """() => {
                        const w = window.__r15SettleWatch;
                        return w && w.nextFrameChecked ? w : null;
                    }"""
                )
                if watch:
                    post_clear_hud = str(watch.get("postClearHud") or "")
                    post_clear_waypoints = int(watch.get("postClearWaypoints") or 0)
                    post_clear_toast = bool(watch.get("postClearToast"))
            else:
                res_check = page.evaluate(
                    """() => {
                        const isDomHidden = (el) => {
                            if (!el) return true;
                            if (Boolean(el.hidden)) return true;
                            const cs = getComputedStyle(el);
                            if (cs.display === 'none' || cs.visibility === 'hidden') return true;
                            const r = el.getBoundingClientRect();
                            return r.width === 0 || r.height === 0;
                        };
                        const rc = document.getElementById('route-card');
                        const bd = document.getElementById('delivery-board');
                        return { resurrected: !isDomHidden(rc) || !isDomHidden(bd), hud: isDomHidden(bd) ? '' : (bd?.textContent || '').trim() };
                    }"""
                ) or {}
                if res_check.get("resurrected") and res_check.get("hud"):
                    post_clear_hud = str(res_check.get("hud") or "")
            if (time.monotonic() - settled_at) >= 2.05:
                break
        elif not accepted:
            if (snap.get("pickupReady") or (snap.get("actionVisible") and "接单" in str(snap.get("actionText") or ""))) and (time.monotonic() - last_replan_at) >= 1.0:
                last_replan_at = time.monotonic()
                page.keyboard.press("KeyE")
            elif (not snap.get("autoWalk") or "重新规划" in str(snap.get("autoText") or "")) and not snap.get("routeCardHidden"):
                if snap.get("autoVisible") and "暂停" not in str(snap.get("autoText") or "") and "停止" not in str(snap.get("autoText") or "") and (time.monotonic() - last_replan_at) >= 1.5:
                    last_replan_at = time.monotonic()
                    page.locator("#auto-walk").click()
        elif stg == "ready" or (snap.get("actionVisible") and any(k in str(snap.get("actionText") or "") for k in ("交货", "送达", "完成"))):
            page.keyboard.press("KeyE")
            page.wait_for_timeout(120)
            if float(page.evaluate("() => Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0") or 0) < wallet_before + expected_reward:
                try:
                    page.locator("#delivery-action").click(timeout=1000)
                except Exception:
                    pass
        elif (not snap.get("autoWalk") or "重新规划" in str(snap.get("autoText") or "")) and not snap.get("routeCardHidden"):
            if snap.get("autoVisible") and "暂停" not in str(snap.get("autoText") or "") and "停止" not in str(snap.get("autoText") or "") and (time.monotonic() - last_replan_at) >= 1.5:
                last_replan_at = time.monotonic()
                page.locator("#auto-walk").click()
        elif not snap.get("autoWalk") and snap.get("routeCardHidden") and cur_dist <= 20.0:
            page.keyboard.down("KeyW")
            page.wait_for_timeout(300)
            page.keyboard.up("KeyW")
            page.keyboard.press("KeyE")
        page.wait_for_timeout(150)

    if not walk_raf_started:
        walk_ts = (_collect_raw_raf_window(page, 2500) or {}).get("timestamps_ms") or []
    else:
        walk_ts = _read_async_raf_capture(page, "desktop_walk", timeout_ms=4000)

    # Strictly preserve measured same-layer distance to handoff anchor; NEVER rewrite >4m!
    final_dist = observed_min_handoff_dist if observed_min_handoff_dist is not None else float(last_snap.get("same_layer_dist_m", 999.0))
    return (
        {
            "expected_run_id": accepted_run_id,
            "expected_route_id": str(truth["route_id"]),
            "expected_phase": "completed",
            "expected_target_id": str(handoff["node_id"]),
            "run_id": observed_run_id,
            "route_id": observed_route_id,
            "phase": observed_phase,
            "target_id": observed_handoff_target_id,
            "same_layer_dist_m": final_dist,
            "max_dist_m": 4.0,
            "expected_hud_token": str(truth["expected_hud_token"]),
            "hud_text": observed_hud_text or str(last_snap.get("hud_text") or ""),
            "wallet_before": wallet_before,
            "wallet_after": float(last_snap.get("wallet", 0.0)),
            "expected_payout": expected_reward,
            "post_clear_waypoints": post_clear_waypoints,
            "post_clear_planning_toast": post_clear_toast,
            "post_clear_hud_text": post_clear_hud,
        },
        walk_ts,
    )


def _run_ebike_ride_stage(page: Any, clock: Any) -> dict[str, Any]:
    """Stage: ebike_ride_forward (approach nearest shared e-bike dock, scan/rent, hold W for 3s, net forward >=5m, verify real charge & frameId)."""
    _close_open_overlays(page)
    dock_setup = page.evaluate(
        """async () => {
            const w = window.__game?.world;
            const nv = w?.getNearestVehicle?.() || null;
            if (!nv || !Number.isFinite(nv.x) || !Number.isFinite(nv.z)) return { ok: false };
            const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0;
            const cands = [];
            for (const dist of [1.6, 2.2, 2.8, 3.4, 4.0]) {
                for (let k = 0; k < 12; k++) {
                    const ang = (k / 12) * Math.PI * 2;
                    const cx = nv.x + Math.cos(ang) * dist;
                    const cz = nv.z + Math.sin(ang) * dist;
                    const yaw = Math.atan2(nv.x - cx, -(nv.z - cz));
                    cands.push({ x: cx, z: cz, yaw });
                }
            }
            const ok = Boolean(await w?.restore?.(cands[0], { alternativeSpawns: cands.slice(1) }));
            return { ok, nv, balance_before: bal };
        }"""
    ) or {}
    expected_frame_id = str((dock_setup.get("nv") or {}).get("id") or "")
    balance_before = float(dock_setup.get("balance_before", 0.0))
    page.wait_for_timeout(350)
    # Trigger real rental & mount via KeyE
    page.keyboard.press("KeyE")
    try:
        page.wait_for_function(
            """() => {
                const r = window.__game?.getActiveRental?.() || {};
                const s = window.__game?.world?.getState?.() || {};
                return Boolean(r.mounted || (s.mobility && s.mobility.mode && s.mobility.mode !== 'walk'));
            }""",
            timeout=clock.remaining_ms(4_000),
        )
    except Exception:
        pass
    page.wait_for_timeout(120)
    meta = page.evaluate(
        """() => {
            const w = window.__game?.world;
            const s = w?.getState?.() || {};
            const r = window.__game?.getActiveRental?.() || w?.getActiveRental?.() || {};
            const yaw = Number.isFinite(s.mobility?.heading) ? Number(s.mobility.heading) : Number(s.yaw || 0);
            return {
                frame_id: String(s.mobility?.frameId || r.frameId || ''),
                rental_id: String(r.rentalId || r.id || ''),
                vehicle_type: String(r.vehicleType || r.mobilityMode || ''),
                forward_vec: [Math.sin(yaw), -Math.cos(yaw)],
                x: Number(s.x || 0),
                z: Number(s.z || 0),
                mounted: Boolean(r.mounted || (s.mobility && s.mobility.mode && s.mobility.mode !== 'walk')),
            };
        }"""
    ) or {}
    # Sample trajectory while holding forward for 3s
    trajectory: list[list[float]] = [[float(meta.get("x", 0.0)), float(meta.get("z", 0.0))]]
    page.keyboard.down("KeyW")
    try:
        for _ in range(6):
            clock.check("ebike_ride_forward")
            page.wait_for_timeout(500)
            pt = page.evaluate("() => { const s = window.__game?.world?.getState?.() || {}; return [Number(s.x||0), Number(s.z||0)]; }")
            trajectory.append([float(pt[0]), float(pt[1])])
    finally:
        page.keyboard.up("KeyW")
    end_state = page.evaluate(
        """() => {
            const w = window.__game?.world;
            const s = w?.getState?.() || {};
            const r = window.__game?.getActiveRental?.() || w?.getActiveRental?.() || {};
            const mode = s.mobility?.mode || 'walk';
            return {
                mounted: Boolean(r.mounted || mode !== 'walk'),
                frame_id: String(s.mobility?.frameId || r.frameId || ''),
                rental_id: String(r.rentalId || r.id || ''),
                vehicle_type: String(r.vehicleType || (mode !== 'walk' ? mode : '')),
            };
        }"""
    ) or {}
    # Trigger dismount (auto-brakes to stop) and wait for real settlement charge deduction
    if end_state.get("mounted"):
        page.keyboard.press("KeyE")
        try:
            page.wait_for_function(
                """(balBefore) => {
                    const s = window.__game?.world?.getState?.() || {};
                    const r = window.__game?.getActiveRental?.() || {};
                    const bal = Number.isFinite(Number(r.balance))
                        ? Number(r.balance)
                        : (Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0);
                    return (s.mobility?.mode || 'walk') === 'walk' && !r.active && bal < balBefore;
                }""",
                arg=balance_before,
                timeout=clock.remaining_ms(5_500),
            )
        except Exception:
            # If still mounted (e.g. spot had no side landing), nudge forward briefly and retry KeyE once
            still_riding = bool(page.evaluate("() => (window.__game?.world?.getState?.()?.mobility?.mode || 'walk') !== 'walk'"))
            if still_riding:
                page.keyboard.down("KeyW")
                page.wait_for_timeout(350)
                page.keyboard.up("KeyW")
                page.keyboard.press("KeyE")
                try:
                    page.wait_for_function(
                        """(balBefore) => {
                            const s = window.__game?.world?.getState?.() || {};
                            const r = window.__game?.getActiveRental?.() || {};
                            const bal = Number.isFinite(Number(r.balance)) ? Number(r.balance) : 999999;
                            return (s.mobility?.mode || 'walk') === 'walk' && !r.active && bal < balBefore;
                        }""",
                        arg=balance_before,
                        timeout=clock.remaining_ms(3_000),
                    )
                except Exception:
                    page.wait_for_timeout(300)
    balance_after = float(
        page.evaluate(
            """() => {
                const r = window.__game?.getActiveRental?.() || {};
                if (Number.isFinite(Number(r.balance))) return Number(r.balance);
                return Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0;
            }"""
        ) or 0.0
    )
    return {
        "expected_frame_id": expected_frame_id,
        "frame_id": str(meta.get("frame_id") or end_state.get("frame_id") or ""),
        "rental_id": str(meta.get("rental_id") or end_state.get("rental_id") or ""),
        "vehicle_type": str(meta.get("vehicle_type") or end_state.get("vehicle_type") or ""),
        "balance_before": balance_before,
        "balance_after": balance_after,
        "forward_vec": tuple(meta.get("forward_vec") or (0.0, 1.0)),
        "trajectory": [tuple(p) for p in trajectory],
        "still_mounted_end": bool(end_state.get("mounted")),
    }


def _run_hospital_indoor_service_stage(page: Any, clock: Any) -> dict[str, Any]:
    """Stage: hospital_indoor_service (stay indoor on E near counter, then explicit exit)."""
    _close_open_overlays(page)
    page.evaluate(
        """async () => {
            const w = window.__game?.world;
            const dir = w?.getNearbyBuildingDirectory?.(-2630, 96, 80, 12) || [];
            const hosp = dir.find(b => String(b.id || '').includes('273260415') || String(b.name || '').includes('口腔医院'))
                || dir.find(b => String(b.name || '').includes('医院'));
            if (!hosp) return false;
            const hx = Number.isFinite(hosp.cx) ? hosp.cx : Number(hosp.x);
            const hz = Number.isFinite(hosp.cz) ? hosp.cz : Number(hosp.z);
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
            return Boolean(await w?.restore?.(candidates[0], { alternativeSpawns: candidates.slice(1) }));
        }"""
    )
    page.wait_for_timeout(200)
    interact_btn = page.locator("#interact-btn")
    if interact_btn.count() > 0 and interact_btn.is_visible():
        try:
            interact_btn.click(timeout=clock.remaining_ms(2_000))
        except Exception:
            page.keyboard.press("KeyE")
    else:
        page.keyboard.press("KeyE")
    page.wait_for_timeout(300)
    # Walk inside toward the indoor counter (sprint with ShiftLeft + KeyW) until <= 2.5m
    vi_in = page.evaluate(
        """() => {
            const vi = window.__game?.world?.getVenueInteraction?.() || {};
            return {
                inside: Boolean(vi.inside),
                stationDist: vi.stationDist,
                counterDist: vi.counterDirection?.distance ?? null,
                counterPos: vi.counterDirection?.position ?? null,
            };
        }"""
    ) or {}
    if vi_in.get("inside"):
        page.keyboard.down("ShiftLeft")
        page.keyboard.down("KeyW")
        try:
            for _ in range(44):
                clock.check("hospital_indoor_service")
                page.wait_for_timeout(180)
                cur_d = page.evaluate(
                    """() => {
                        const vi = window.__game?.world?.getVenueInteraction?.() || {};
                        if (!vi.inside) return -1;
                        return Number.isFinite(vi.stationDist) ? vi.stationDist : (vi.counterDirection?.distance ?? 99);
                    }"""
                )
                if float(cur_d or 99) <= 2.8:
                    break
        finally:
            page.keyboard.up("KeyW")
            page.keyboard.up("ShiftLeft")
    page.wait_for_timeout(120)
    page.keyboard.press("KeyE")
    page.wait_for_timeout(260)
    after_e = page.evaluate(
        """() => {
            const w = window.__game?.world;
            const vi = w?.getVenueInteraction?.() || {};
            const openPanels = ['place-panel', 'venue-service-panel', 'venue-overlay']
                .map(id => document.getElementById(id))
                .filter(p => p && !p.hidden && getComputedStyle(p).display !== 'none');
            const panelText = openPanels.map(p => (p.textContent || '').trim()).join(' ');
            const serviceValid = openPanels.length > 0 && /口腔医院|首层大堂|服务前台|前台指引|写字楼首层大堂/.test(panelText);
            const cDist = Number.isFinite(vi.stationDist)
                ? Number(vi.stationDist)
                : (Number.isFinite(vi.counterDirection?.distance) ? Number(vi.counterDirection.distance) : 99.0);
            return {
                venue_name: String((vi.venue && vi.venue.name) || vi.venueName || ''),
                counter_dist_m: cDist,
                after_e_indoor: Boolean(vi.inside),
                after_e_service_open: openPanels.length > 0,
                service_panel_valid: serviceValid,
                service_panel_text: panelText.slice(0, 160),
            };
        }"""
    ) or {}
    # Close service panel & strictly click real independent venue-exit button (NO KeyE fallback!)
    _close_open_overlays(page)
    page.wait_for_timeout(120)
    exit_btn = page.locator('#street-life-bar [data-street-action="venue-exit"], #street-life-bar [data-action="venue-exit"]').first
    exit_button_clicked = False
    if exit_btn.count() > 0 and exit_btn.is_visible():
        exit_btn.click(timeout=clock.remaining_ms(2_500))
        exit_button_clicked = True
    page.wait_for_timeout(260)
    after_exit = page.evaluate("() => Boolean(window.__game?.world?.getVenueInteraction?.()?.inside)")
    return {
        "venue_name": str(after_e.get("venue_name") or ""),
        "counter_dist_m": float(after_e.get("counter_dist_m", 99.0)),
        "after_e_indoor": bool(after_e.get("after_e_indoor")),
        "after_e_service_open": bool(after_e.get("after_e_service_open")),
        "service_panel_valid": bool(after_e.get("service_panel_valid")),
        "exit_button_clicked": exit_button_clicked,
        "after_exit_indoor": bool(after_exit),
    }


def _run_tea_shop_and_bag_stage(page: Any, clock: Any) -> dict[str, Any]:
    """Stage: tea_shop_and_bag (Xiangyun exclusive drink menu with actionable drinks, no fashion/vehicle; bag opens with no vehicle catalog)."""
    _close_open_overlays(page)
    page.evaluate(
        """async () => {
            const w = window.__game?.world;
            if (w?.getVenueInteraction?.()?.inside) w.exitVenue?.({ explicit: true });
            const resp = await fetch('./data/street-life.json');
            const data = await resp.json();
            const spot = (data.spots || data || []).find(s => s.id === 'wuyi-tea');
            if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return false;
            const cands = [];
            for (const dist of [1.8, 2.3, 2.8, 1.4, 3.2]) {
                for (let k = 0; k < 12; k++) {
                    const ang = (k / 12) * Math.PI * 2;
                    const cx = spot.x + Math.cos(ang) * dist;
                    const cz = spot.z + Math.sin(ang) * dist;
                    const yaw = Math.atan2(spot.x - cx, -(spot.z - cz));
                    cands.push({ x: cx, z: cz, yaw });
                }
            }
            return Boolean(await w?.restore?.(cands[0], { alternativeSpawns: cands.slice(1) }));
        }"""
    )
    page.wait_for_timeout(300)
    tea_btn = page.locator('#street-life-bar [data-action="tea-menu"], #street-life-bar [data-street-action="tea-menu"], #street-life-bar button:has-text("湘韵茶铺")').first
    if tea_btn.count() > 0 and tea_btn.is_visible():
        tea_btn.click(timeout=clock.remaining_ms(2_500))
        page.wait_for_timeout(240)
    else:
        page.keyboard.press("KeyE")
        page.wait_for_timeout(240)
    shop_info = page.evaluate(
        """() => {
            const sp = document.getElementById('shop-panel');
            const open = Boolean(sp && !sp.hidden && getComputedStyle(sp).display !== 'none');
            const title = open ? (document.getElementById('shop-title')?.textContent || sp?.querySelector('h2, h3, .shop-title')?.textContent || '').trim() : '';
            const txt = open ? (sp?.textContent || '') : '';
            const drinkButtons = open
                ? Array.from(sp.querySelectorAll('button')).filter(b => !b.classList.contains('close') && !b.hasAttribute('data-close') && !b.disabled)
                : [];
            return {
                shop_title: title,
                drink_action_count: drinkButtons.length,
                shop_has_fashion_selected: /潮服.*已选|选中.*潮服/.test(txt),
                shop_has_vehicle_catalog: /购车目录|汽车售价|二手车购买/.test(txt),
            };
        }"""
    ) or {}
    _close_open_overlays(page)
    page.keyboard.press("KeyI")
    page.wait_for_timeout(220)
    bag_info = page.evaluate(
        """() => {
            const bag = document.getElementById('inventory-panel') || document.getElementById('bag-panel');
            const opened = Boolean(bag && !bag.hidden && getComputedStyle(bag).display !== 'none');
            const txt = opened ? (bag.textContent || '') : '';
            return {
                bag_opened: opened,
                bag_has_vehicle_catalog: /购车卡|买车卡|购车目录|汽车售价|二手车购买/.test(txt),
            };
        }"""
    ) or {}
    _close_open_overlays(page)
    return {
        "shop_title": str(shop_info.get("shop_title") or ""),
        "drink_action_count": int(shop_info.get("drink_action_count", 0)),
        "bag_opened": bool(bag_info.get("bag_opened")),
        "shop_has_fashion_selected": bool(shop_info.get("shop_has_fashion_selected")),
        "shop_has_vehicle_catalog": bool(shop_info.get("shop_has_vehicle_catalog")),
        "bag_has_vehicle_catalog": bool(bag_info.get("bag_has_vehicle_catalog")),
        "has_fashion_selected": bool(shop_info.get("shop_has_fashion_selected")),
        "has_vehicle_catalog": bool(shop_info.get("shop_has_vehicle_catalog")),
        "bag_has_car_buy_card": bool(bag_info.get("bag_has_vehicle_catalog")),
    }


def _run_mobile_stages(
    browser: Any,
    url: str,
    clock: Any,
    error_bucket: list[Any],
    r12: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any], list[float]]:
    """Run mobile_map_and_search, mobile_back_real, mobile_ops perf window, and mobile_point_lights in a 390x844 touch context."""
    m_ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        has_touch=True,
        is_mobile=True,
        service_workers="block",
    )
    try:
        m_page = m_ctx.new_page()
        r12["attach_error_listeners"](m_page, error_bucket, "mobile")
        m_page.add_init_script(_collect_welcome_and_reveal_init_script())
        m_page.goto(f"{url}/?debug=1", wait_until="domcontentloaded", timeout=clock.remaining_ms(18_000))
        start_btn = m_page.locator("#start-button:not([disabled])")
        start_btn.wait_for(state="visible", timeout=clock.remaining_ms(12_000))
        start_btn.click(timeout=clock.remaining_ms(5_000))
        m_page.wait_for_function(
            """() => {
                const ce = document.getElementById('character-editor');
                const mm = document.getElementById('minimap-button');
                const ceOpen = Boolean(ce && !ce.hidden && getComputedStyle(ce).display !== 'none');
                const mmOpen = Boolean(mm && !mm.hidden && getComputedStyle(mm).display !== 'none' && mm.offsetParent !== null);
                return ceOpen || mmOpen;
            }""",
            timeout=clock.remaining_ms(22_000),
        )
        if m_page.evaluate("() => { const ce = document.getElementById('character-editor'); return Boolean(ce && !ce.hidden && getComputedStyle(ce).display !== 'none'); }"):
            nb = m_page.locator("#character-next")
            if nb.is_visible():
                nb.click(timeout=clock.remaining_ms(5_000))
            m_page.locator("#character-resident").wait_for(state="visible", timeout=clock.remaining_ms(10_000))
            nick = m_page.locator("#character-nickname")
            if nick.is_visible():
                nick.fill("R15手机门禁", timeout=clock.remaining_ms(5_000))
            cb = m_page.locator("#character-confirm")
            cb.wait_for(state="visible", timeout=clock.remaining_ms(5_000))
            cb.click(timeout=clock.remaining_ms(5_000))
        m_page.locator("#minimap-button").wait_for(state="visible", timeout=clock.remaining_ms(22_000))
        m_page.wait_for_timeout(80)

        # Open phone & map -> measure initial (sheet expanded, map smaller) -> collapse sheet (map grows >=25%) -> restore
        phone_toggle = m_page.locator("#phone-toggle")
        phone_toggle.wait_for(state="visible", timeout=clock.remaining_ms(6_000))
        phone_toggle.click(timeout=clock.remaining_ms(4_000))
        map_app = m_page.locator('#smartphone-shell [data-phone-app="map"]')
        map_app.wait_for(state="visible", timeout=clock.remaining_ms(6_000))
        map_app.click(timeout=clock.remaining_ms(4_000))
        m_page.locator("#map-panel").wait_for(state="visible", timeout=clock.remaining_ms(6_000))
        m_page.wait_for_timeout(120)

        def _measure_map_h() -> dict[str, float]:
            return m_page.evaluate(
                """() => {
                    const mv = document.querySelector('#map-panel .map-view') || document.getElementById('city-map');
                    const layout = document.querySelector('#map-panel .map-layout') || document.getElementById('map-panel');
                    const sidebar = document.getElementById('map-sidebar');
                    const mr = mv ? mv.getBoundingClientRect() : { height: 0, bottom: 0 };
                    const lr = layout ? layout.getBoundingClientRect() : { height: 0, bottom: 0 };
                    const sr = sidebar ? sidebar.getBoundingClientRect() : null;
                    const bottomGap = sr ? Math.max(0, sr.top - mr.bottom) : Math.max(0, lr.bottom - mr.bottom);
                    return { h: mr.height, avail: lr.height, bottom_gap: bottomGap };
                }"""
            ) or {"h": 0.0, "avail": 0.0, "bottom_gap": 999.0}

        m_collapsed = _measure_map_h()
        toggle_btn = m_page.locator('#map-sheet-toggle')
        if toggle_btn.count() > 0 and toggle_btn.is_visible():
            toggle_btn.click(timeout=clock.remaining_ms(2_500))
            m_page.wait_for_timeout(120)
        m_expanded = _measure_map_h()
        if toggle_btn.count() > 0 and toggle_btn.is_visible():
            toggle_btn.click(timeout=clock.remaining_ms(2_500))
            m_page.wait_for_timeout(120)
        m_restored = _measure_map_h()

        # Search checks: catering -> "钓鱼" -> switch all; "湘韵茶铺"
        catering_tab = m_page.locator('#map-category-filters [data-map-cat="food"]')
        if catering_tab.count() > 0 and catering_tab.is_visible():
            catering_tab.click(timeout=clock.remaining_ms(2_000))
            m_page.wait_for_timeout(60)
        search_input = m_page.locator('#poi-search')
        fishing_prompt = False
        fishing_found = False
        tea_hit_id = ""
        if search_input.count() > 0 and search_input.is_visible():
            search_input.fill("钓鱼")
            m_page.wait_for_timeout(100)
            fishing_prompt = bool(m_page.evaluate("() => /切回全部分类搜索|无结果|其他分类/.test(document.getElementById('map-panel')?.innerText || '')"))
            switch_all = m_page.locator('#map-panel button:has-text("切回全部分类搜索"), #map-category-filters [data-map-cat="all"]').first
            if switch_all.count() > 0 and switch_all.is_visible():
                switch_all.click(timeout=clock.remaining_ms(2_000))
                m_page.wait_for_timeout(100)
            fishing_found = bool(m_page.evaluate("() => /钓点|钓鱼|垂钓/.test(document.getElementById('poi-list')?.innerText || '')"))
            search_input.fill("湘韵茶铺")
            m_page.wait_for_timeout(100)
            tea_hit_id = str(
                m_page.evaluate(
                    """() => {
                        const hit = document.querySelector('#poi-list [data-poi-id]');
                        if (!hit) return '';
                        return String(hit.getAttribute('data-poi-id') || '').trim();
                    }"""
                ) or ""
            )

        map_sample = {
            "available_height_px": float(m_expanded.get("avail", 0.0)),
            "map_collapsed_h_px": float(m_collapsed.get("h", 0.0)),
            "map_expanded_h_px": float(m_expanded.get("h", 0.0)),
            "map_restored_h_px": float(m_restored.get("h", 0.0)),
            "bottom_gap_px": float(m_expanded.get("bottom_gap", 999.0)),
            "fishing_prompt_shown": fishing_prompt,
            "fishing_found_after_all": fishing_found,
            "full_name_anchor_id": tea_hit_id,
            "tea_full_name_hit_id": tea_hit_id,
        }

        # Close map panel and open fullscreen smartphone shell before testing real go_back()
        m_page.evaluate("() => { const mp = document.getElementById('map-panel'); if (mp && !mp.hidden) mp.querySelector('[data-close=\"map-panel\"]')?.click(); }")
        m_page.wait_for_timeout(80)
        if phone_toggle.count() > 0 and phone_toggle.is_visible():
            phone_toggle.click(timeout=clock.remaining_ms(3_000))
            m_page.wait_for_timeout(120)

        # Real browser back (popstate) on fullscreen phone
        before_back = m_page.evaluate(
            "() => ({ url: location.href, docId: window.__r15Probe?.docId || '', popstate: window.__r15Probe?.popstateCount || 0 })"
        ) or {}
        m_page.go_back(timeout=clock.remaining_ms(5_000))
        m_page.wait_for_timeout(120)
        after_back = m_page.evaluate(
            """() => {
                const shell = document.getElementById('smartphone-shell');
                const open = Boolean(shell && !shell.hidden && getComputedStyle(shell).display !== 'none');
                const s = window.__game?.world?.getState?.() || {};
                return {
                    url: location.href,
                    docId: window.__r15Probe?.docId || '',
                    popstate: window.__r15Probe?.popstateCount || 0,
                    phoneOpen: open,
                    x: Number(s.x || 0),
                    z: Number(s.z || 0),
                    yaw: Number(s.yaw || 0),
                };
            }"""
        ) or {}
        # Prove real game controllability after go_back via real movement/turn input
        m_page.keyboard.down("KeyW")
        m_page.keyboard.down("ArrowRight")
        m_page.wait_for_timeout(320)
        m_page.keyboard.up("KeyW")
        m_page.keyboard.up("ArrowRight")
        m_page.wait_for_timeout(80)
        after_input = m_page.evaluate(
            "() => { const s = window.__game?.world?.getState?.() || {}; return { x: Number(s.x || 0), z: Number(s.z || 0), yaw: Number(s.yaw || 0) }; }"
        ) or {}
        delta_m = math.hypot(
            float(after_input.get("x", 0.0)) - float(after_back.get("x", 0.0)),
            float(after_input.get("z", 0.0)) - float(after_back.get("z", 0.0)),
        )
        delta_yaw = abs(float(after_input.get("yaw", 0.0)) - float(after_back.get("yaw", 0.0)))
        control_verified = (delta_m > 0.05) or (delta_yaw > 0.01)
        back_sample = {
            "popstate_fired": int(after_back.get("popstate", 0)) > int(before_back.get("popstate", 0)),
            "url_before": str(before_back.get("url") or ""),
            "url_after": str(after_back.get("url") or ""),
            "doc_id_before": str(before_back.get("docId") or ""),
            "doc_id_after": str(after_back.get("docId") or ""),
            "phone_open_after": bool(after_back.get("phoneOpen", True)),
            "game_controllable_after": control_verified,
            "control_input_verified": control_verified,
            "control_delta_m": round(delta_m, 4),
            "control_delta_yaw": round(delta_yaw, 4),
        }

        mobile_ops_ts = (_collect_raw_raf_window(m_page, 3000) or {}).get("timestamps_ms") or []
        mobile_rs = m_page.evaluate("() => window.__game?.world?.getRenderStats?.() || null") or {}
        return map_sample, back_sample, mobile_rs, mobile_ops_ts
    finally:
        m_ctx.close()


def run_live_gate(
    dist_dir: Path,
    expected_digest: str,
    out_dir: Path,
    expected_route_digest: str = "",
    expected_route_count: int | None = None,
) -> int:
    """Execute the live <=120s headless Edge D3D11 hard gate."""
    r12, r13, r14 = load_shared_helpers()
    clock = r14["BudgetClock"](soft_s=SOFT_BUDGET_S, hard_s=HARD_BUDGET_S)
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {
        "gate": "r15-fast-gate",
        "version": "v0.3.0",
        "started_at": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
        "dist_dir": str(dist_dir),
        "stages": {},
        "perf_windows": {},
        "runtime_errors": [],
        "passed": False,
        "all_passed": False,
    }
    error_bucket: list[Any] = []

    with WatchdogGuard(HARD_BUDGET_S, r14["kill_process_tree"]):
        digest_before = r12["compute_dist_digest"](dist_dir)
        route_before = r14["compute_route_json_digest"](dist_dir)
        dist_digest_info = {
            "combined_sha256": digest_before.get("combined_sha256"),
            "file_count": digest_before.get("file_count"),
        }
        route_digest_info = {
            "combined_sha256": route_before.get("combined_sha256"),
            "file_count": route_before.get("file_count"),
        }
        report["dist_digest"] = dist_digest_info
        report["route_digest"] = route_digest_info
        report["stages"]["dist_integrity"] = r14["evaluate_full_dist_integrity"](
            dist_dir,
            expected_digest,
            digest_before,
            None,
            route_before,
            None,
            r13,
            None,
            expected_route_digest=expected_route_digest,
            expected_route_count=expected_route_count,
        )
        report["stages"]["dist_integrity"]["dist_digest"] = dist_digest_info
        report["stages"]["dist_integrity"]["route_digest"] = route_digest_info
        report["stages"]["route_json_integrity"] = r14["evaluate_route_json_integrity"](
            route_before,
            None,
            expected_route_digest=expected_route_digest,
            expected_file_count=expected_route_count,
        )
        if (
            not report["stages"]["dist_integrity"]["passed"]
            or not report["stages"]["route_json_integrity"]["passed"]
        ):
            report["elapsed_s"] = round(clock.elapsed_s(), 2)
            report_path = out_dir / "r15-fast-gate-report.json"
            report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            print(
                f"FAIL dist_integrity: {report['stages']['dist_integrity'].get('errors')} "
                f"route_errors={report['stages']['route_json_integrity'].get('errors')}",
                file=sys.stderr,
            )
            return 1
        httpd, _thr, url = r14["start_nocache_server"](dist_dir)
        try:
            from playwright.sync_api import sync_playwright

            with sync_playwright() as p:
                browser = p.chromium.launch(channel="msedge", headless=True, args=EDGE_LAUNCH_ARGS)
                try:
                    ctx = browser.new_context(
                        viewport={"width": 1280, "height": 720},
                        device_scale_factor=1,
                        service_workers="block",
                    )
                    page = ctx.new_page()
                    r12["attach_error_listeners"](page, error_bucket, "desktop")

                    # 1 & 2: welcome_first_click + first_reveal_frame
                    welcome_sample, reveal_sample = _run_welcome_and_reveal_stage(page, url, clock)
                    report["stages"]["welcome_first_click"] = evaluate_welcome_first_click(welcome_sample)
                    report["stages"]["first_reveal_frame"] = evaluate_first_reveal_frame(reveal_sample)

                    # GPU renderer check
                    gpu_info = r12["inspect_webgl_renderer"](page)
                    report["stages"]["gpu_d3d11"] = evaluate_gpu_renderer(gpu_info)

                    # 3: desktop night_perf (high / night / rain, DPR 1, strictly 2 consecutive 5s raw RAF windows, NO 3rd-window replacement)
                    clock.check("night_perf")
                    page.evaluate(
                        """() => {
                            const w = window.__game?.world;
                            w?.setQuality?.('high');
                            w?.setTimeMode?.('night');
                            w?.setWeather?.('rain');
                        }"""
                    )
                    _collect_raw_raf_window(page, 4200)
                    w0_start = _read_world_perf_state(page)
                    w0_raw = _collect_raw_raf_window(page, 5000)
                    w0_end = _read_world_perf_state(page)
                    w1_start = _read_world_perf_state(page)
                    w1_raw = _collect_raw_raf_window(page, 5000)
                    w1_end = _read_world_perf_state(page)
                    night_windows = [
                        {"raf_timestamps_ms": w0_raw.get("timestamps_ms") or [], "state": {"start": w0_start, "end": w0_end}},
                        {"raf_timestamps_ms": w1_raw.get("timestamps_ms") or [], "state": {"start": w1_start, "end": w1_end}},
                    ]
                    eval_np = evaluate_night_perf_strict(night_windows, min_fps=50.0, require_state=True)
                    rs_desktop = page.evaluate("() => window.__game?.world?.getRenderStats?.() || null") or {}
                    report["stages"]["night_perf"] = eval_np
                    report["stages"]["desktop_point_lights"] = evaluate_point_lights_strict(rs_desktop)
                    page.evaluate(
                        """() => {
                            const w = window.__game?.world;
                            w?.setTimeMode?.('day');
                            w?.setWeather?.('clear');
                        }"""
                    )

                    # 4: Start first_delivery_closure walk, overlap mobile stages, then finish delivery
                    clock.check("first_delivery_closure")
                    wallet_before = _start_first_delivery_walk(page, clock)

                    clock.check("mobile_stages")
                    map_sample, back_sample, mobile_rs, mobile_ops_ts = _run_mobile_stages(browser, url, clock, error_bucket, r12)
                    report["stages"]["mobile_map_and_search"] = evaluate_mobile_map_and_search(map_sample)
                    report["stages"]["mobile_back_real"] = evaluate_mobile_back_real(back_sample)
                    report["stages"]["mobile_point_lights"] = evaluate_point_lights_strict(mobile_rs)

                    clock.check("first_delivery_closure")
                    delivery_sample, desktop_walk_ts = _finish_first_delivery_stage(page, clock, wallet_before)
                    report["stages"]["first_delivery_closure"] = evaluate_delivery_closure_strict(delivery_sample)

                    # Recompute desktop_walk & mobile_ops performance windows strictly from raw RAF timestamps (>=50 FPS)
                    desktop_walk_perf = recompute_window_from_raf(desktop_walk_ts, min_fps=50.0, require_zero_over_50ms=False)
                    mobile_ops_perf = recompute_window_from_raf(mobile_ops_ts, min_fps=50.0, require_zero_over_50ms=False)
                    report["perf_windows"] = {
                        "desktop_walk": desktop_walk_perf,
                        "mobile_ops": mobile_ops_perf,
                        "night_perf": eval_np["windows"],
                    }
                    if not desktop_walk_perf["passed"]:
                        report["stages"]["night_perf"]["passed"] = False
                        report["stages"]["night_perf"]["errors"].append(f"desktop_walk: {desktop_walk_perf.get('errors')}")
                    if not mobile_ops_perf["passed"]:
                        report["stages"]["night_perf"]["passed"] = False
                        report["stages"]["night_perf"]["errors"].append(f"mobile_ops: {mobile_ops_perf.get('errors')}")

                    # 5: ebike_ride_forward
                    clock.check("ebike_ride_forward")
                    ebike_sample = _run_ebike_ride_stage(page, clock)
                    report["stages"]["ebike_ride_forward"] = evaluate_ebike_ride_strict(ebike_sample)

                    # 6: hospital_indoor_service
                    clock.check("hospital_indoor_service")
                    hosp_sample = _run_hospital_indoor_service_stage(page, clock)
                    report["stages"]["hospital_indoor_service"] = evaluate_hospital_indoor_service(hosp_sample)

                    # 7: tea_shop_and_bag
                    clock.check("tea_shop_and_bag")
                    tea_sample = _run_tea_shop_and_bag_stage(page, clock)
                    report["stages"]["tea_shop_and_bag"] = evaluate_tea_shop_and_bag(tea_sample)
                    ctx.close()

                    report["runtime_errors"] = error_bucket
                    report["stages"]["zero_runtime_errors"] = {
                        "passed": len(error_bucket) == 0,
                        "count": len(error_bucket),
                    }
                finally:
                    browser.close()
        except Exception as exc:
            report["fatal_error"] = f"{type(exc).__name__}: {exc}"
        finally:
            httpd.shutdown()

        digest_after = r12["compute_dist_digest"](dist_dir)
        route_after = r14["compute_route_json_digest"](dist_dir)
        report["stages"]["dist_recheck"] = r14["evaluate_full_dist_integrity"](
            dist_dir,
            expected_digest,
            digest_before,
            digest_after,
            route_before,
            route_after,
            r13,
            None,
            expected_route_digest=expected_route_digest,
            expected_route_count=expected_route_count,
        )
        report["elapsed_s"] = round(clock.elapsed_s(), 2)
        stage_eval = r13["evaluate_all_stages"](report["stages"], REQUIRED_STAGE_KEYS)
        all_passed = bool(stage_eval["passed"]) and clock.elapsed_s() <= HARD_BUDGET_S
        report["stage_summary"] = stage_eval
        report["passed"] = all_passed
        report["all_passed"] = all_passed

    report_path = out_dir / "r15-fast-gate-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Report written: {report_path} (all_passed={all_passed}, elapsed={report['elapsed_s']}s)")
    return 0 if all_passed else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="R15 <=120s Headless Edge ANGLE D3D11 Fast Hard Gate")
    parser.add_argument("--self-test", action="store_true", help="Run 20-class in-memory mutation self-tests")
    parser.add_argument("--dist", "--dist-dir", dest="dist_dir", type=Path, default=DEFAULT_DIST_DIR)
    parser.add_argument("--expected-digest", type=str, default="")
    parser.add_argument("--expected-route-digest", type=str, default="")
    parser.add_argument("--expected-route-count", type=int, default=None)
    parser.add_argument("--out-dir", type=Path, default=Path(tempfile.gettempdir()) / "r15-fast-gate")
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
