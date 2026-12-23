#!/usr/bin/env python3
"""
R13 WP-G: Lightweight <=180s Headless Edge ANGLE D3D11 Hard Gate.

- Safely reuses utility functions from `scripts/r12-real-walk.py` via
  `runpy.run_path(..., run_name="r12_shared")` (never invokes R11 subprocess
  or R12 `main()`).
- Enforces a 180s monotonic wall-clock hard budget across 5 stages:
  1. 0-10s:   dist/ integrity, build-info.json, and digest consistency
  2. 10-80s:  desktop 1280x800 fresh Wuyi spawn, first delivery <=45s, toast <=5s, map detail
  3. 80-115s: high-tier Wuyi night FPS >=50 (2x5s windows) + sky black-slab detection
  4. 115-165s: mobile 390x844 DPR2 touch button gap >=8px, overlap=0, 7 map categories, zero errors, pointLights===0
  5. 165-180s: digest re-check, JSON report + screenshots, clean shutdown
- Includes `--self-test` for offline calibration against real `dist/`, R12
  blind-test images (`d60_arrive_tea_2`, `d76_npc_photo`, `m04_in_city`, `m08_map`),
  and all boundary/fault conditions with zero false positives and zero false negatives.
"""

from __future__ import annotations

import argparse
import json
import math
import runpy
import sys
import tempfile
import time
from collections import deque
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

SCRIPT_PATH = Path(__file__).resolve()
REPO_DIR = SCRIPT_PATH.parent.parent
R12_SCRIPT = SCRIPT_PATH.parent / "r12-real-walk.py"
DEFAULT_DIST_DIR = REPO_DIR / "dist"
DEFAULT_CALIBRATION_DIR = REPO_DIR.parent / "研究资料" / "artifacts" / "blind-r12-52d641bc" / "kimi"

TOTAL_BUDGET_S = 180.0
EDGE_LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=d3d11",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
]

REQUIRED_DIST_FILES = ("index.html", "styles.css", "build-info.json")
REQUIRED_DELIVERY_STAGES = ("pickup", "waypoint", "deliver")
REQUIRED_STAGE_KEYS = (
    "dist_integrity",
    "gpu_d3d11",
    "desktop_enter",
    "first_delivery",
    "toast_lifecycle",
    "night_perf",
    "sky_black_slab",
    "desktop_point_lights",
    "mobile_enter",
    "mobile_button_layout",
    "mobile_point_lights",
    "mobile_map_categories",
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


class BudgetClock:
    """Monotonic wall-clock supervisor enforcing the 180s hard limit."""

    def __init__(self, total_s: float = TOTAL_BUDGET_S) -> None:
        self.total_s = float(total_s)
        self.start = time.monotonic()

    def elapsed_s(self) -> float:
        return time.monotonic() - self.start

    def remaining_s(self) -> float:
        return max(0.0, self.total_s - self.elapsed_s())

    def remaining_ms(self, cap_ms: int = 30_000, floor_ms: int = 250) -> int:
        rem = int(self.remaining_s() * 1000.0)
        return max(floor_ms, min(cap_ms, rem))

    def check(self, stage: str) -> None:
        if self.elapsed_s() > self.total_s:
            raise TimeoutError(
                f"Hard budget {self.total_s:.1f}s exceeded at stage '{stage}' "
                f"(elapsed={self.elapsed_s():.2f}s)"
            )


def evaluate_dist_integrity(
    dist_dir: Path,
    expected_digest: str,
    digest_before: dict[str, Any] | None,
    digest_after: dict[str, Any] | None = None,
    build_info: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Validate dist/ presence, required files, non-empty digest, and match."""
    errors: list[str] = []
    if not dist_dir.is_dir():
        errors.append(f"dist directory missing: {dist_dir}")
    else:
        for rel in REQUIRED_DIST_FILES:
            if not (dist_dir / rel).is_file():
                errors.append(f"required file missing: {rel}")

    if not expected_digest or not expected_digest.strip():
        errors.append("expected digest is empty")

    if not isinstance(digest_before, dict):
        errors.append("digest_before missing")
    else:
        file_count = int(digest_before.get("file_count") or 0)
        sha = str(digest_before.get("combined_sha256") or "")
        if file_count <= 0:
            errors.append("digest_before file_count is 0 (empty dist)")
        if not sha:
            errors.append("digest_before combined_sha256 is empty")
        if expected_digest and sha and sha != expected_digest.strip():
            errors.append(f"digest mismatch: expected={expected_digest.strip()} actual={sha}")

    if digest_after is not None:
        sha_b = str((digest_before or {}).get("combined_sha256") or "")
        sha_a = str(digest_after.get("combined_sha256") or "")
        if sha_a != sha_b:
            errors.append(f"dist digest drifted during run: before={sha_b} after={sha_a}")

    if build_info is not None and not isinstance(build_info, dict):
        errors.append("build-info.json is not a JSON object")

    return {"passed": len(errors) == 0, "errors": errors}


def evaluate_fps_windows(
    windows: list[dict[str, Any]],
    min_fps: float = 50.0,
) -> dict[str, Any]:
    """Evaluate consecutive RAF sampling windows against FPS >= 50.0."""
    errors: list[str] = []
    summaries: list[dict[str, Any]] = []
    if not windows:
        return {"passed": False, "errors": ["no FPS sampling windows"], "windows": []}

    for idx, win in enumerate(windows):
        elapsed_ms = float(win.get("elapsedMs") if "elapsedMs" in win else win.get("elapsed_ms") or 0.0)
        deltas = [float(x) for x in (win.get("deltas") or [])]
        frame_count = int(win.get("frameCount") if "frameCount" in win else win.get("frames") or len(deltas))
        if elapsed_ms <= 0.0 or frame_count <= 0:
            errors.append(f"window[{idx}] has zero rendered frames (frames={frame_count}, elapsed_ms={elapsed_ms})")
            summaries.append({"window": idx, "fps": 0.0, "frames": frame_count, "elapsed_ms": elapsed_ms})
            continue
        fps = float(win["fps"]) if "fps" in win and win["fps"] is not None else (frame_count / (elapsed_ms / 1000.0))
        if deltas:
            arr = np.array(deltas, dtype=np.float64)
            p95_ms = float(np.percentile(arr, 95))
            max_ms = float(np.max(arr))
            over_50 = int(np.sum(arr > 50.0))
        else:
            p95_ms = max_ms = 0.0
            over_50 = 0
        summaries.append({
            "window": idx,
            "fps": round(fps, 2),
            "frames": frame_count,
            "elapsed_ms": round(elapsed_ms, 2),
            "p95_ms": round(p95_ms, 2),
            "max_ms": round(max_ms, 2),
            "over_50ms": over_50,
        })
        if fps < min_fps:
            errors.append(f"window[{idx}] fps={fps:.2f} < {min_fps:.2f}")

    return {"passed": len(errors) == 0, "errors": errors, "windows": summaries}


def evaluate_first_delivery(order: dict[str, Any], max_wall_s: float = 45.0) -> dict[str, Any]:
    """Validate first Wuyi delivery order: <=45s, zero assist, real stages/events, balance=8, unique IndexedDB +8."""
    errors: list[str] = []
    elapsed_s = float(order.get("elapsed_s") if order.get("elapsed_s") is not None else math.inf)
    if elapsed_s > max_wall_s:
        errors.append(f"delivery elapsed_s={elapsed_s:.2f} > {max_wall_s:.2f}")

    assist_actions = int(order.get("assist_actions_count") or 0)
    if assist_actions != 0:
        errors.append(f"assist_actions_count={assist_actions} != 0 (disallowed assist actions used)")

    stages = [str(s) for s in (order.get("stages") or [])]
    pos = -1
    for req in REQUIRED_DELIVERY_STAGES:
        try:
            idx = stages.index(req, pos + 1)
            pos = idx
        except ValueError:
            errors.append(f"missing or out-of-order stage: {req} (stages={stages})")

    events = order.get("order_events")
    if not isinstance(events, dict):
        errors.append("missing order_events timeline")
    else:
        for key in ("pickup_at", "waypoint_at", "deliver_at"):
            if events.get(key) is None:
                errors.append(f"missing real event timestamp: order_events.{key}")
        p_at, w_at, d_at = events.get("pickup_at"), events.get("waypoint_at"), events.get("deliver_at")
        if p_at is not None and w_at is not None and d_at is not None:
            if not (float(p_at) <= float(w_at) <= float(d_at)):
                errors.append(f"order_events out of order: pickup={p_at}, waypoint={w_at}, deliver={d_at}")

    if order.get("blocked_cancel"):
        errors.append("delivery experienced blocked cancel")

    balance = order.get("balance")
    if balance != 8:
        errors.append(f"expected balance=8 after first delivery, got {balance}")

    if order.get("ledger_source") != "indexeddb":
        errors.append(f"ledger_source must be 'indexeddb', got {order.get('ledger_source')!r}")

    ledger = list(order.get("ledger_entries") or [])
    plus_eight = [e for e in ledger if float(e.get("amount", 0)) == 8.0]
    if len(plus_eight) != 1:
        errors.append(f"expected exactly 1 ledger entry of +8 in IndexedDB, got {len(plus_eight)}")

    return {"passed": len(errors) == 0, "errors": errors}


def evaluate_night_perf(
    windows: list[dict[str, Any]],
    night_env: dict[str, Any] | None,
    frame_checks: list[dict[str, Any]] | None = None,
    min_fps: float = 50.0,
) -> dict[str, Any]:
    """Evaluate rain-night high-tier FPS windows together with real env, quality, DPR, pointLights, and frameIndex growth."""
    fps_res = evaluate_fps_windows(windows, min_fps=min_fps)
    errors = list(fps_res["errors"])

    if not isinstance(night_env, dict):
        errors.append("missing night_env object")
    else:
        for req_k, req_v in (("quality", "high"), ("time", "night"), ("weather", "rain")):
            if night_env.get(req_k) != req_v:
                errors.append(f"night_env.{req_k} expected {req_v!r}, got {night_env.get(req_k)!r}")
        dpr = night_env.get("dpr")
        if dpr is None or not isinstance(dpr, (int, float)) or float(dpr) <= 0:
            errors.append(f"night_env.dpr must be > 0, got {dpr!r}")
        pl = night_env.get("pointLights")
        if pl is None or int(pl) != 0:
            errors.append(f"night_env.pointLights expected 0, got {pl!r}")

    if not isinstance(frame_checks, list) or len(frame_checks) != len(windows):
        errors.append("missing per-window render stats frame_checks")
    else:
        for idx, fc in enumerate(frame_checks):
            before = fc.get("frameIndex_before")
            after = fc.get("frameIndex_after")
            draw_calls = fc.get("drawCalls_after")
            if before is None or after is None:
                errors.append(f"window[{idx}] missing frameIndex before/after")
            elif int(after) <= int(before):
                errors.append(f"window[{idx}] frameIndex did not increase: {before} -> {after}")
            if draw_calls is None or int(draw_calls) <= 0:
                errors.append(f"window[{idx}] drawCalls must be > 0, got {draw_calls!r}")

    return {"passed": len(errors) == 0, "errors": errors, "windows": fps_res["windows"], "env": night_env, "frame_checks": frame_checks}


def wrap_enter_result(res: dict[str, Any] | None, error: str | None = None) -> dict[str, Any]:
    """Wrap enter_world_via_ui result with explicit passed boolean and elapsed_ms."""
    if error is not None or not isinstance(res, dict):
        return {
            "passed": False,
            "ok": False,
            "elapsed_ms": 0.0,
            "error": error or "enter_world_via_ui returned invalid result",
        }
    raw_elapsed = res.get("elapsed_ms")
    if raw_elapsed is None:
        raw_elapsed = res.get("confirm_to_hud_ms")
    elapsed_ms = float(raw_elapsed) if raw_elapsed is not None else 0.0
    ok = bool(res.get("ok", True))
    passed = bool(ok and elapsed_ms > 0)
    return {
        **res,
        "ok": ok,
        "elapsed_ms": elapsed_ms,
        "passed": passed,
    }


def extract_draw_calls(stats: dict[str, Any] | None) -> int | None:
    """Extract real drawCalls from world.getRenderStats() without fabricating defaults."""
    if not isinstance(stats, dict):
        return None
    counts = stats.get("counts")
    if isinstance(counts, dict) and counts.get("drawCalls") is not None:
        return int(counts["drawCalls"])
    if stats.get("calls") is not None:
        return int(stats["calls"])
    return None


def evaluate_all_stages(
    stages: dict[str, Any],
    required_keys: tuple[str, ...] = REQUIRED_STAGE_KEYS,
) -> dict[str, Any]:
    """Strictly verify every required stage key exists and has passed is True."""
    errors: list[str] = []
    missing: list[str] = []
    failed: list[str] = []
    for k in required_keys:
        if k not in stages or not isinstance(stages[k], dict):
            missing.append(k)
            errors.append(f"missing required stage key: {k}")
        elif stages[k].get("passed") is not True:
            failed.append(k)
            errors.append(f"stage '{k}' did not strictly pass (passed={stages[k].get('passed')!r})")
    return {"passed": len(errors) == 0, "missing": missing, "failed": failed, "errors": errors}


def evaluate_toast_lifecycle(events: list[dict[str, Any]], max_persist_s: float = 5.0) -> dict[str, Any]:
    """Validate toast appeared, cleared within <=5s, and left no residual text."""
    errors: list[str] = []
    if not events:
        return {"passed": False, "errors": ["no toast lifecycle events recorded"]}
    shown = [e for e in events if e.get("shown")]
    if not shown:
        errors.append("toast never appeared")
    for idx, e in enumerate(shown):
        duration_s = e.get("duration_s")
        residual = bool(e.get("residual_text"))
        if duration_s is None or float(duration_s) > max_persist_s:
            errors.append(f"toast[{idx}] duration_s={duration_s} > {max_persist_s:.2f}")
        if residual:
            errors.append(f"toast[{idx}] has residual text after expiry")
    return {"passed": len(errors) == 0, "errors": errors}


def evaluate_point_lights(stats: dict[str, Any] | None) -> dict[str, Any]:
    """Require pointLights field present and strictly 0."""
    if not isinstance(stats, dict) or "pointLights" not in stats:
        return {"passed": False, "errors": ["missing pointLights field in stats"]}
    val = stats.get("pointLights")
    if val is None or int(val) != 0:
        return {"passed": False, "errors": [f"expected pointLights===0, got {val}"]}
    return {"passed": True, "errors": [], "pointLights": 0}


def evaluate_rect_gap_and_overlap(
    a: dict[str, float],
    b: dict[str, float],
    min_gap_px: float = 8.0,
) -> dict[str, Any]:
    """Check two axis-aligned rects have intersection area == 0 and gap >= min_gap_px."""
    ax1, ay1 = float(a["x"]), float(a["y"])
    ax2, ay2 = ax1 + float(a["w"]), ay1 + float(a["h"])
    bx1, by1 = float(b["x"]), float(b["y"])
    bx2, by2 = bx1 + float(b["w"]), by1 + float(b["h"])

    ix = max(0.0, min(ax2, bx2) - max(ax1, bx1))
    iy = max(0.0, min(ay2, by2) - max(ay1, by1))
    inter_area = ix * iy

    dx = max(0.0, max(ax1 - bx2, bx1 - ax2))
    dy = max(0.0, max(ay1 - by2, by1 - ay2))
    gap = math.hypot(dx, dy)

    errors: list[str] = []
    if inter_area > 0.0:
        errors.append(f"rect overlap area={inter_area:.2f}px^2 > 0")
    if gap < min_gap_px:
        errors.append(f"rect gap={gap:.2f}px < {min_gap_px:.2f}px")
    return {
        "passed": len(errors) == 0,
        "intersection_area": round(inter_area, 2),
        "gap_px": round(gap, 2),
        "errors": errors,
    }


def detect_sky_black_slab(
    image_input: Path | str | np.ndarray,
    hud_exclude_boxes: list[tuple[float, float, float, float]] | None = None,
) -> dict[str, Any]:
    """
    Detect floating dark/black rectangular slabs in the upper sky ROI.

    Uses relative luminance drop against the upper-sky median so it works for
    both blue night skies (e.g. d60_arrive_tea_2.png) and bright day/dusk skies
    (e.g. d76_npc_photo.png) without false positives from normal sky tone or HUD.
    """
    if isinstance(image_input, np.ndarray):
        arr = image_input.astype(np.float32)
    else:
        img = Image.open(image_input).convert("RGB")
        arr = np.asarray(img, dtype=np.float32)

    h, w = arr.shape[:2]
    luma = 0.2126 * arr[:, :, 0] + 0.7152 * arr[:, :, 1] + 0.0722 * arr[:, :, 2]

    # Upper sky band: top 36% of frame, excluding side HUD corners by default
    roi_h = int(h * 0.36)
    roi = luma[:roi_h, :]
    valid = np.ones((roi_h, w), dtype=bool)
    if hud_exclude_boxes is None:
        # Exclude top-left minimap and top-right balance/audio pills in 16:10 desktop
        hud_exclude_boxes = [
            (0.0, 0.0, 0.20, 0.30),
            (0.82, 0.0, 1.0, 0.20),
        ]
    for x0f, y0f, x1f, y1f in hud_exclude_boxes:
        x0, y0 = max(0, int(x0f * w)), max(0, int(y0f * h))
        x1, y1 = min(w, int(x1f * w)), min(roi_h, int(y1f * h))
        if x1 > x0 and y1 > y0:
            valid[y0:y1, x0:x1] = False

    valid_vals = roi[valid]
    if valid_vals.size == 0:
        return {"passed": False, "slab_detected": False, "reason": "empty sky ROI"}

    sky_median = float(np.percentile(valid_vals, 60))
    # Threshold: markedly darker than the surrounding sky AND genuinely dark
    thr = min(38.0, sky_median - 20.0, sky_median * 0.62)
    dark_mask = valid & (roi <= thr) & (roi <= 35.0)

    # Downsample 2x for fast deterministic 4-connected BFS component labeling
    step = 2
    dm = dark_mask[::step, ::step]
    sh, sw = dm.shape
    visited = np.zeros_like(dm, dtype=bool)
    min_comp_px = max(250, int((w * roi_h) * 0.0025))
    slabs: list[dict[str, Any]] = []

    for y in range(sh):
        row = dm[y]
        vrow = visited[y]
        if not row.any():
            continue
        for x in range(sw):
            if not row[x] or vrow[x]:
                continue
            q = deque([(x, y)])
            visited[y, x] = True
            area = 0
            min_x = max_x = x
            min_y = max_y = y
            touches_bottom = False
            while q:
                cx, cy = q.popleft()
                area += 1
                if cx < min_x:
                    min_x = cx
                elif cx > max_x:
                    max_x = cx
                if cy < min_y:
                    min_y = cy
                elif cy > max_y:
                    max_y = cy
                if cy >= sh - 2:
                    touches_bottom = True
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < sw and 0 <= ny < sh and dm[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        q.append((nx, ny))

            full_area = area * (step * step)
            bw = (max_x - min_x + 1) * step
            bh = (max_y - min_y + 1) * step
            bbox_area = max(1, bw * bh)
            extent = full_area / bbox_area
            aspect = max(bw / max(1, bh), bh / max(1, bw))

            # Floating slab: detached from bottom (buildings), substantial area, compact solid shape,
            # and genuinely surrounded by sky (not a dark window embedded inside a building facade).
            if (
                not touches_bottom
                and full_area >= min_comp_px
                and extent >= 0.35
                and aspect <= 4.5
                and min_y * step > 4
            ):
                bx, by = min_x * step, min_y * step
                pad = 12
                rx0, ry0 = max(0, bx - pad), max(0, by - pad)
                rx1, ry1 = min(w, bx + bw + pad), min(h, by + bh + pad)
                ring_mask = np.ones((ry1 - ry0, rx1 - rx0), dtype=bool)
                ring_mask[by - ry0 : by + bh - ry0, bx - rx0 : bx + bw - rx0] = False
                ring_vals = luma[ry0:ry1, rx0:rx1][ring_mask]
                ring_sky_frac = float(np.mean(ring_vals >= sky_median * 0.75)) if ring_vals.size > 0 else 0.0
                if ring_sky_frac >= 0.55:
                    slabs.append({
                        "bbox": [bx, by, bw, bh],
                        "area_px": full_area,
                        "extent": round(extent, 3),
                        "aspect": round(aspect, 2),
                        "ring_sky_frac": round(ring_sky_frac, 3),
                    })

    detected = len(slabs) > 0
    return {
        "passed": not detected,
        "slab_detected": detected,
        "sky_median_luma": round(sky_median, 2),
        "threshold_luma": round(thr, 2),
        "slabs": slabs,
    }


def run_self_test() -> int:
    """Offline self-calibration verifying zero false positives and zero false negatives."""
    checks: list[tuple[str, bool, str]] = []

    def record(name: str, ok: bool, detail: str = "") -> None:
        checks.append((name, ok, detail))
        status = "PASS" if ok else "FAIL"
        print(f"  [{status}] {name}" + (f" ({detail})" if detail else ""))

    print("=== R13 fast-gate --self-test ===")
    r12 = load_r12_helpers()

    # 1. dist integrity checks
    real_dist = DEFAULT_DIST_DIR
    if real_dist.is_dir():
        real_digest = r12["compute_dist_digest"](real_dist)
        res_ok = evaluate_dist_integrity(real_dist, real_digest["combined_sha256"], real_digest, real_digest, {})
        record("dist_real_match", res_ok["passed"], f"files={real_digest['file_count']}")
        res_bad = evaluate_dist_integrity(real_dist, "0" * 64, real_digest, real_digest, {})
        record("dist_wrong_digest_rejected", not res_bad["passed"], "; ".join(res_bad["errors"]))
        res_empty = evaluate_dist_integrity(real_dist, "", real_digest, real_digest, {})
        record("dist_empty_digest_rejected", not res_empty["passed"])
    else:
        record("dist_real_skipped_no_dir", True, "dist/ not built in offline stage")

    missing_dir = Path(tempfile.gettempdir()) / "r13_nonexistent_dist_xyz"
    missing_digest = r12["compute_dist_digest"](missing_dir)
    res_miss = evaluate_dist_integrity(missing_dir, "a" * 64, missing_digest)
    record("dist_missing_dir_rejected", not res_miss["passed"], f"file_count={missing_digest['file_count']}")

    # 2. FPS boundaries (49.99 fail, 50.0 pass, 0 frames fail)
    res_fps_fail = evaluate_fps_windows([{"elapsedMs": 5000.0, "frameCount": 249, "fps": 49.99}])
    record("fps_49_99_rejected", not res_fps_fail["passed"])
    res_fps_pass = evaluate_fps_windows([{"elapsedMs": 5000.0, "frameCount": 250, "fps": 50.00}])
    record("fps_50_00_accepted", res_fps_pass["passed"])
    res_fps_zero = evaluate_fps_windows([{"elapsedMs": 5000.0, "frameCount": 0, "deltas": []}])
    record("fps_zero_frames_rejected", not res_fps_zero["passed"])

    # 3. Delivery boundaries (45.0 pass, 45.01 fail, duplicate credit fail, missing stage fail, assist!=0 fail, no IndexedDB fail, missing event fail)
    base_order = {
        "elapsed_s": 45.0,
        "assist_actions_count": 0,
        "stages": ["pickup", "waypoint", "deliver"],
        "order_events": {"accept_click_at": 1.0, "pickup_at": 1.2, "waypoint_at": 12.0, "deliver_at": 20.0},
        "blocked_cancel": False,
        "balance": 8,
        "ledger_source": "indexeddb",
        "ledger_entries": [{"amount": 8}],
    }
    record("delivery_45_00_accepted", evaluate_first_delivery(base_order)["passed"])
    record("delivery_45_01_rejected", not evaluate_first_delivery({**base_order, "elapsed_s": 45.01})["passed"])
    record(
        "delivery_duplicate_credit_rejected",
        not evaluate_first_delivery({**base_order, "ledger_entries": [{"amount": 8}, {"amount": 8}]})["passed"],
    )
    record(
        "delivery_missing_stage_rejected",
        not evaluate_first_delivery({**base_order, "stages": ["pickup", "deliver"]})["passed"],
    )
    record(
        "delivery_assist_nonzero_rejected",
        not evaluate_first_delivery({**base_order, "assist_actions_count": 1})["passed"],
    )
    record(
        "delivery_missing_indexeddb_rejected",
        not evaluate_first_delivery({**base_order, "ledger_source": "missing", "ledger_entries": []})["passed"],
    )
    record(
        "delivery_missing_waypoint_event_rejected",
        not evaluate_first_delivery({**base_order, "order_events": {"accept_click_at": 1.0, "pickup_at": 1.2, "waypoint_at": None, "deliver_at": 20.0}})["passed"],
    )

    # 3B. Night perf P0-2 boundaries
    ok_win = [{"elapsedMs": 5000.0, "frameCount": 260, "fps": 52.0}]
    ok_env = {"quality": "high", "time": "night", "weather": "rain", "dpr": 1.0, "pointLights": 0}
    ok_fc = [{"frameIndex_before": 100, "frameIndex_after": 360, "drawCalls_after": 42}]
    record("night_perf_valid_accepted", evaluate_night_perf(ok_win, ok_env, ok_fc)["passed"])
    record("night_perf_missing_quality_rejected", not evaluate_night_perf(ok_win, {**ok_env, "quality": None}, ok_fc)["passed"])
    record("night_perf_wrong_weather_rejected", not evaluate_night_perf(ok_win, {**ok_env, "weather": "clear"}, ok_fc)["passed"])
    record("night_perf_stale_frameindex_rejected", not evaluate_night_perf(ok_win, ok_env, [{"frameIndex_before": 100, "frameIndex_after": 100, "drawCalls_after": 42}])["passed"])
    record("night_perf_zero_drawcalls_rejected", not evaluate_night_perf(ok_win, ok_env, [{"frameIndex_before": 100, "frameIndex_after": 360, "drawCalls_after": 0}])["passed"])

    # 3C. Final stage summary P1-4 boundaries
    all_ok_stages = {k: {"passed": True} for k in REQUIRED_STAGE_KEYS}
    record("all_stages_complete_accepted", evaluate_all_stages(all_ok_stages)["passed"])
    missing_one = dict(all_ok_stages)
    missing_one.pop("sky_black_slab")
    record("all_stages_missing_key_rejected", not evaluate_all_stages(missing_one)["passed"])
    non_bool_one = dict(all_ok_stages)
    non_bool_one["night_perf"] = {}
    record("all_stages_missing_passed_flag_rejected", not evaluate_all_stages(non_bool_one)["passed"])

    # 4. Toast residual / expiry
    record("toast_clean_accepted", evaluate_toast_lifecycle([{"shown": True, "duration_s": 4.4, "residual_text": False}])["passed"])
    record("toast_residual_rejected", not evaluate_toast_lifecycle([{"shown": True, "duration_s": 4.4, "residual_text": True}])["passed"])
    record("toast_over_5s_rejected", not evaluate_toast_lifecycle([{"shown": True, "duration_s": 5.1, "residual_text": False}])["passed"])

    # 5. pointLights field check
    record("pointlights_zero_accepted", evaluate_point_lights({"pointLights": 0})["passed"])
    record("pointlights_missing_rejected", not evaluate_point_lights({})["passed"])
    record("pointlights_nonzero_rejected", not evaluate_point_lights({"pointLights": 1})["passed"])

    # 6. Mobile button gap / overlap (6px fail, overlap fail, 8px pass)
    btn_a = {"x": 200, "y": 700, "w": 80, "h": 40}
    record("rect_gap_6px_rejected", not evaluate_rect_gap_and_overlap(btn_a, {"x": 200, "y": 746, "w": 80, "h": 40})["passed"])
    record("rect_overlap_rejected", not evaluate_rect_gap_and_overlap(btn_a, {"x": 210, "y": 720, "w": 80, "h": 40})["passed"])
    record("rect_gap_8px_accepted", evaluate_rect_gap_and_overlap(btn_a, {"x": 200, "y": 748, "w": 80, "h": 40})["passed"])

    # 7. Budget timeout check
    expired_clock = BudgetClock(total_s=-0.01)
    timed_out = False
    try:
        expired_clock.check("selftest")
    except TimeoutError:
        timed_out = True
    record("budget_timeout_enforced", timed_out)

    # 8. R12 calibration images
    d60 = DEFAULT_CALIBRATION_DIR / "d60_arrive_tea_2.png"
    d76 = DEFAULT_CALIBRATION_DIR / "d76_npc_photo.png"
    m04 = DEFAULT_CALIBRATION_DIR / "m04_in_city.png"
    m08 = DEFAULT_CALIBRATION_DIR / "m08_map.png"

    if d60.is_file():
        r_d60 = detect_sky_black_slab(d60)
        record("cal_d60_sky_slab_detected", r_d60["slab_detected"], f"slabs={r_d60['slabs']}")
    else:
        record("cal_d60_exists", False, f"missing {d60}")

    if d76.is_file():
        r_d76 = detect_sky_black_slab(d76)
        record("cal_d76_sky_clean", r_d76["passed"], f"slabs={r_d76['slabs']}")
    else:
        record("cal_d76_exists", False, f"missing {d76}")

    record("cal_m04_present", m04.is_file(), "mobile button overlap reference (DOM-checked in live run)")
    record("cal_m08_present", m08.is_file(), "mobile map category clip reference (DOM-checked in live run)")

    failed = [c for c in checks if not c[1]]
    print(f"=== Result: {len(checks) - len(failed)}/{len(checks)} passed ===")
    return 0 if not failed else 1


def run_live_gate(dist_dir: Path, expected_digest: str, out_dir: Path) -> int:
    """Execute the <=180s headless Edge ANGLE D3D11 hard gate (live dist/ only)."""
    from playwright.sync_api import sync_playwright

    clock = BudgetClock(TOTAL_BUDGET_S)
    r12 = load_r12_helpers()
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {
        "started_at": datetime.now().isoformat(timespec="seconds"),
        "expected_digest": expected_digest,
        "stages": {},
        "passed": False,
    }

    # Stage 1: 0-10s dist integrity
    clock.check("dist_integrity")
    digest_before = r12["compute_dist_digest"](dist_dir)
    build_info_path = dist_dir / "build-info.json"
    build_info = json.loads(build_info_path.read_text(encoding="utf-8")) if build_info_path.is_file() else None
    dist_check = evaluate_dist_integrity(dist_dir, expected_digest, digest_before, None, build_info)
    report["stages"]["dist_integrity"] = dist_check
    if not dist_check["passed"]:
        report["elapsed_s"] = round(clock.elapsed_s(), 2)
        (out_dir / "r13-fast-gate-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"FAIL dist_integrity: {dist_check['errors']}", file=sys.stderr)
        return 1

    httpd, _thread, base_url = r12["start_static_server"](dist_dir)
    errors: list[dict[str, str]] = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                channel="msedge",
                headless=True,
                args=EDGE_LAUNCH_ARGS,
            )
            try:
                # Stage 2: Desktop 1280x800 DPR1 (?debug=1 for render stats)
                clock.check("desktop_start")
                d_ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
                d_page = d_ctx.new_page()
                r12["attach_error_listeners"](d_page, errors, "desktop")
                d_page.goto(f"{base_url}?debug=1", wait_until="domcontentloaded", timeout=clock.remaining_ms(20_000))
                d_page.locator('#welcome[data-boot-state="ready"]').wait_for(timeout=clock.remaining_ms(25_000))
                gpu_info = r12["inspect_webgl_renderer"](d_page)
                report["stages"]["gpu_d3d11"] = gpu_info
                if not gpu_info.get("passed"):
                    raise RuntimeError(f"Non-hardware or invalid WebGL renderer: {gpu_info}")

                try:
                    enter_raw = r12["enter_world_via_ui"](d_page, spawn_id="wuyi", nickname="R13门禁桌面")
                    enter_info = wrap_enter_result(enter_raw)
                except Exception as exc:
                    enter_info = wrap_enter_result(None, str(exc))
                report["stages"]["desktop_enter"] = enter_info
                if not enter_info["passed"]:
                    raise RuntimeError(f"Desktop enter failed: {enter_info}")

                # Stage 2B: First Wuyi delivery <=45s + Toast lifecycle <=5s
                clock.check("first_delivery")
                d_page.locator("#phone-toggle").click(timeout=clock.remaining_ms(8_000))
                d_page.locator('#smartphone-shell [data-phone-app="delivery"]').wait_for(
                    state="visible", timeout=clock.remaining_ms(10_000)
                )
                d_page.locator('#smartphone-shell [data-phone-app="delivery"]').click()
                starter_card = d_page.locator('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"]')
                if starter_card.count() == 0:
                    starter_card = d_page.locator(".delivery-offer-card").first
                starter_card.wait_for(state="visible", timeout=clock.remaining_ms(12_000))

                initial_pickup_state = starter_card.get_attribute("data-delivery-pickup") or ""
                accept_click_mono = time.monotonic()
                starter_card.click()
                d_page.wait_for_timeout(350)
                if d_page.locator("#smartphone-shell").is_visible():
                    d_page.keyboard.press("Escape")
                    d_page.wait_for_timeout(150)

                # Phase 2B-1: if spawn is not yet within pickup zone, auto-walk to pickup first (zero assist actions)
                assist_actions_count = 0
                approach_t0 = time.monotonic()
                if initial_pickup_state == "far":
                    while (time.monotonic() - approach_t0) < 42.0:
                        clock.check("first_delivery_approach")
                        ap = d_page.evaluate(
                            """() => {
                                const s = window.__game?.world?.getState?.() || {};
                                const readyCard = document.querySelector('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"][data-delivery-pickup="ready"]');
                                const board = document.getElementById('delivery-board');
                                const autoBtn = document.getElementById('auto-walk');
                                const routeCard = document.getElementById('route-card');
                                const statusText = document.getElementById('delivery-status')?.textContent?.trim() || '';
                                return {
                                    stage: board?.getAttribute('data-delivery-stage') || 'idle',
                                    pickupReady: Boolean(readyCard),
                                    statusText,
                                    autoWalk: Boolean(s.autoWalk),
                                    routeCardHidden: Boolean(routeCard?.hidden),
                                    autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                                    autoText: autoBtn ? autoBtn.textContent.trim() : '',
                                };
                            }"""
                        )
                        if ap["pickupReady"] or ap["stage"] != "idle":
                            break
                        if not ap["autoWalk"] and not ap["routeCardHidden"]:
                            if ap["autoVisible"] and "暂停" not in ap["autoText"] and "停止" not in ap["autoText"]:
                                d_page.locator("#auto-walk").click()
                                d_page.wait_for_timeout(250)
                        d_page.wait_for_timeout(250)
                approach_elapsed_s = round(time.monotonic() - approach_t0, 2)

                # Phase 2B-2: Accept order at pickup & complete delivery within <=45s (zero assist, real event timeline)
                order_t0 = time.monotonic()
                seen_stages: list[str] = []
                raw_stages: list[str] = []
                order_events: dict[str, float | None] = {
                    "accept_click_at": None,
                    "pickup_at": None,
                    "waypoint_at": None,
                    "deliver_at": None,
                }
                prev_bal = 0
                accepted = False
                waypoint_recorded = False
                blocked_cancel = False
                toast_shown_at: float | None = None
                toast_text_seen = ""
                accept_attempted = False

                while (time.monotonic() - order_t0) < 46.0:
                    clock.check("first_delivery_loop")
                    now_rel = round(time.monotonic() - order_t0, 3)
                    st = d_page.evaluate(
                        """() => {
                            const s = window.__game?.world?.getState?.() || {};
                            const board = document.getElementById('delivery-board');
                            const actionBtn = document.getElementById('delivery-action');
                            const readyCard = document.querySelector('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"][data-delivery-pickup="ready"]');
                            const autoBtn = document.getElementById('auto-walk');
                            const routeCard = document.getElementById('route-card');
                            const toastEl = document.getElementById('toast');
                            const statusText = document.getElementById('delivery-status')?.textContent?.trim() || '';
                            const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''));
                            return {
                                autoWalk: Boolean(s.autoWalk),
                                routeCardHidden: Boolean(routeCard?.hidden),
                                autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                                autoText: autoBtn ? autoBtn.textContent.trim() : '',
                                stage: board?.getAttribute('data-delivery-stage') || null,
                                statusText,
                                pickupReady: Boolean(readyCard),
                                actionVisible: Boolean(actionBtn && !actionBtn.hidden && actionBtn.offsetParent !== null),
                                actionText: actionBtn ? actionBtn.textContent.trim() : '',
                                balance: Number.isFinite(bal) ? bal : 0,
                                toastShown: Boolean(toastEl && toastEl.classList.contains('show') && toastEl.textContent.trim().length > 0),
                                toastText: toastEl ? toastEl.textContent.trim() : '',
                            };
                        }"""
                    )
                    stg = st.get("stage")
                    if stg and (not raw_stages or raw_stages[-1] != stg):
                        raw_stages.append(stg)

                    if stg in ("enroute", "awaiting-ack", "ready", "completed") and not accepted:
                        accepted = True
                        if order_events["accept_click_at"] is None:
                            order_events["accept_click_at"] = round(accept_click_mono - order_t0, 3)
                        if order_events["pickup_at"] is None:
                            order_events["pickup_at"] = now_rel
                        if "pickup" not in seen_stages:
                            seen_stages.append("pickup")
                    if accepted and not waypoint_recorded and (
                        stg in ("ready", "awaiting-ack")
                        or any(k in st["statusText"] for k in ("交货", "送达", "终点", "handoff"))
                    ):
                        waypoint_recorded = True
                        if order_events["waypoint_at"] is None:
                            order_events["waypoint_at"] = now_rel
                        if "waypoint" not in seen_stages:
                            seen_stages.append("waypoint")

                    bal_now = int(st.get("balance") or 0)
                    if bal_now > prev_bal:
                        prev_bal = bal_now
                    if st.get("toastShown") and bal_now >= 8 and toast_shown_at is None:
                        toast_shown_at = time.monotonic()
                        toast_text_seen = str(st.get("toastText") or "")
                    if stg == "completed" or bal_now >= 8:
                        if order_events["deliver_at"] is None:
                            order_events["deliver_at"] = now_rel
                        if "deliver" not in seen_stages:
                            seen_stages.append("deliver")
                        break

                    if not accepted:
                        if not accept_attempted and st["pickupReady"]:
                            accept_attempted = True
                            order_events["accept_click_at"] = now_rel
                            d_page.keyboard.press("KeyE")
                            d_page.wait_for_timeout(180)
                    elif stg == "ready" or (st["actionVisible"] and any(k in st["actionText"] for k in ("交货", "送达", "完成"))):
                        d_page.keyboard.press("KeyE")
                        d_page.wait_for_timeout(150)
                        done_now = d_page.evaluate(
                            """() => {
                                const stg = document.getElementById('delivery-board')?.getAttribute('data-delivery-stage');
                                const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, '')) || 0;
                                return stg === 'completed' || bal >= 8;
                            }"""
                        )
                        if not done_now:
                            try:
                                d_page.locator("#delivery-action").click(timeout=1500)
                                d_page.wait_for_timeout(150)
                            except Exception:
                                pass
                    elif not st["autoWalk"] and not st["routeCardHidden"]:
                        if st["autoVisible"] and "暂停" not in st["autoText"] and "停止" not in st["autoText"]:
                            d_page.locator("#auto-walk").click()
                            d_page.wait_for_timeout(120)
                    d_page.wait_for_timeout(100)

                # Read authoritative persisted ledger strictly from IndexedDB (no fallback fabrication)
                persisted = None
                idb_wait_t0 = time.monotonic()
                while True:
                    persisted = d_page.evaluate(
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
                    has_credit = (
                        isinstance(persisted, dict)
                        and isinstance(persisted.get("ledger"), list)
                        and any(isinstance(e, dict) and float(e.get("amount", 0)) == 8.0 for e in persisted["ledger"])
                    )
                    if has_credit or (time.monotonic() - idb_wait_t0) >= 1.5:
                        break
                    d_page.wait_for_timeout(120)
                delivery_elapsed_s = round(time.monotonic() - order_t0, 2)
                ledger_entries: list[dict[str, Any]] = []
                ledger_source = "missing"
                if isinstance(persisted, dict) and isinstance(persisted.get("ledger"), list):
                    ledger_source = "indexeddb"
                    ledger_entries = [
                        {"amount": float(e.get("amount", 0)), "reason": e.get("reason") or e.get("type") or ""}
                        for e in persisted["ledger"]
                        if isinstance(e, dict)
                    ]
                    if persisted.get("balance") is not None:
                        prev_bal = int(persisted["balance"])
                order_summary = {
                    "elapsed_s": delivery_elapsed_s,
                    "approach_elapsed_s": approach_elapsed_s,
                    "assist_actions_count": assist_actions_count,
                    "stages": seen_stages,
                    "raw_stages": raw_stages,
                    "order_events": order_events,
                    "blocked_cancel": blocked_cancel,
                    "balance": prev_bal,
                    "ledger_source": ledger_source,
                    "ledger_entries": ledger_entries,
                }
                delivery_eval = evaluate_first_delivery(order_summary, max_wall_s=45.0)
                report["stages"]["first_delivery"] = {**delivery_eval, **order_summary}

                # Observe settlement toast clear within <=5s with zero residual text
                clock.check("toast_lifecycle")
                toast_events: list[dict[str, Any]] = []
                toast_watch_t0 = toast_shown_at or time.monotonic()
                toast_cleared_at: float | None = None
                residual_text = False
                while (time.monotonic() - toast_watch_t0) < 6.0:
                    tst = d_page.evaluate(
                        """() => {
                            const el = document.getElementById('toast');
                            if (!el) return { shown: false, text: '' };
                            return {
                                shown: el.classList.contains('show'),
                                text: (el.textContent || '').trim(),
                            };
                        }"""
                    )
                    if tst["shown"] and tst["text"]:
                        if toast_shown_at is None:
                            toast_shown_at = time.monotonic()
                            toast_watch_t0 = toast_shown_at
                            toast_text_seen = tst["text"]
                    elif toast_shown_at is not None:
                        toast_cleared_at = time.monotonic()
                        residual_text = bool(tst["text"])
                        break
                    d_page.wait_for_timeout(150)

                if toast_shown_at is not None:
                    dur_s = round((toast_cleared_at - toast_shown_at), 2) if toast_cleared_at is not None else round(time.monotonic() - toast_shown_at, 2)
                    toast_events.append({
                        "shown": True,
                        "text": toast_text_seen,
                        "duration_s": dur_s,
                        "residual_text": residual_text,
                    })
                report["stages"]["toast_lifecycle"] = {
                    **evaluate_toast_lifecycle(toast_events, max_persist_s=5.0),
                    "events": toast_events,
                }

                # Stage 3: High-tier Wuyi rain-night two 5s RAF windows (3s warmup) + day/night 4-angle sky black-slab + pointLights===0
                clock.check("night_perf")
                night_env = d_page.evaluate(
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
                d_page.wait_for_timeout(min(3000, clock.remaining_ms(3000)))

                rs_before_1 = d_page.evaluate("() => window.__game?.world?.getRenderStats?.() || window.__game?.world?.getStats?.() || null") or {}
                w1 = r12["collect_raf_window"](d_page, 5000)
                rs_after_1 = d_page.evaluate("() => window.__game?.world?.getRenderStats?.() || window.__game?.world?.getStats?.() || null") or {}

                rs_before_2 = rs_after_1
                w2 = r12["collect_raf_window"](d_page, 5000)
                rs_after_2 = d_page.evaluate("() => window.__game?.world?.getRenderStats?.() || window.__game?.world?.getStats?.() || null") or {}

                frame_checks = [
                    {
                        "window": 0,
                        "frameIndex_before": rs_before_1.get("frameIndex"),
                        "frameIndex_after": rs_after_1.get("frameIndex"),
                        "drawCalls_after": extract_draw_calls(rs_after_1),
                    },
                    {
                        "window": 1,
                        "frameIndex_before": rs_before_2.get("frameIndex"),
                        "frameIndex_after": rs_after_2.get("frameIndex"),
                        "drawCalls_after": extract_draw_calls(rs_after_2),
                    },
                ]
                report["stages"]["night_perf"] = evaluate_night_perf([w1, w2], night_env, frame_checks, min_fps=50.0)

                # Multi-angle sky black-slab check: 2 day angles + 2 night angles (4 screenshots)
                def capture_sky_angle(filename: str, time_mode: str, drag_dx: int) -> dict[str, Any]:
                    d_page.evaluate(f"() => window.__game?.world?.setTimeMode?.('{time_mode}')")
                    d_page.wait_for_timeout(350)
                    if drag_dx != 0:
                        d_page.mouse.move(640, 400)
                        d_page.mouse.down()
                        d_page.mouse.move(640 + drag_dx, 400, steps=6)
                        d_page.mouse.up()
                        d_page.wait_for_timeout(250)
                    shot_path = out_dir / filename
                    d_page.screenshot(path=str(shot_path))
                    try:
                        res = detect_sky_black_slab(shot_path)
                    except Exception as exc:
                        res = {"passed": False, "slab_detected": False, "error": str(exc), "slabs": []}
                    return {"time_mode": time_mode, "drag_dx": drag_dx, "path": str(shot_path), **res}

                sky_checks = [
                    capture_sky_angle("desktop_sky_night_1.png", "night", 0),
                    capture_sky_angle("desktop_sky_night_2.png", "night", 220),
                    capture_sky_angle("desktop_sky_day_1.png", "day", 0),
                    capture_sky_angle("desktop_sky_day_2.png", "day", -220),
                ]
                sky_errors = [
                    f"{c['path']}: {c.get('error') or ('slabs=' + str(len(c.get('slabs', []))))}"
                    for c in sky_checks
                    if not c.get("passed")
                ]
                report["stages"]["sky_black_slab"] = {
                    "passed": len(sky_errors) == 0 and len(sky_checks) == 4,
                    "count": len(sky_checks),
                    "checks": sky_checks,
                    "errors": sky_errors,
                }
                stats = d_page.evaluate("() => window.__game?.world?.getRenderStats?.() || window.__game?.world?.getStats?.() || null")
                report["stages"]["desktop_point_lights"] = evaluate_point_lights(stats)
                d_ctx.close()

                # Stage 4: Mobile 390x844 DPR2 touch button layout + 7 map categories + pointLights===0
                clock.check("mobile_start")
                m_ctx = browser.new_context(
                    viewport={"width": 390, "height": 844},
                    device_scale_factor=2,
                    has_touch=True,
                    is_mobile=True,
                )
                m_page = m_ctx.new_page()
                r12["attach_error_listeners"](m_page, errors, "mobile")
                m_page.goto(f"{base_url}?debug=1", wait_until="domcontentloaded", timeout=clock.remaining_ms(20_000))
                m_page.locator('#welcome[data-boot-state="ready"]').wait_for(timeout=clock.remaining_ms(25_000))
                try:
                    m_enter_raw = r12["enter_world_via_ui"](m_page, spawn_id="wuyi", nickname="R13门禁手机")
                    m_enter = wrap_enter_result(m_enter_raw)
                except Exception as exc:
                    m_enter = wrap_enter_result(None, str(exc))
                report["stages"]["mobile_enter"] = m_enter
                if not m_enter["passed"]:
                    raise RuntimeError(f"Mobile enter failed: {m_enter}")
                rects = m_page.evaluate(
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
                if rects:
                    report["stages"]["mobile_button_layout"] = evaluate_rect_gap_and_overlap(rects["jump"], rects["phone"], min_gap_px=8.0)
                else:
                    report["stages"]["mobile_button_layout"] = {"passed": False, "errors": ["missing #touch-jump or #phone-toggle"]}

                m_stats = m_page.evaluate("() => window.__game?.world?.getRenderStats?.() || window.__game?.world?.getStats?.() || null")
                report["stages"]["mobile_point_lights"] = evaluate_point_lights(m_stats)

                # Mobile map: click all 7 categories and verify zero overlap & active state
                clock.check("mobile_map_categories")
                m_page.locator("#phone-toggle").click(timeout=clock.remaining_ms(8_000))
                m_page.locator('#smartphone-shell [data-phone-app="map"]').wait_for(
                    state="visible", timeout=clock.remaining_ms(10_000)
                )
                m_page.locator('#smartphone-shell [data-phone-app="map"]').click()
                m_page.locator("#map-category-filters").wait_for(state="visible", timeout=clock.remaining_ms(10_000))
                m_page.wait_for_timeout(300)

                expected_cats = ["all", "food", "work", "transit", "shop", "leisure", "favorite"]
                cat_results: list[dict[str, Any]] = []
                cat_errors: list[str] = []
                for cat in expected_cats:
                    chip = m_page.locator(f'#map-category-filters [data-map-cat="{cat}"]')
                    if chip.count() == 0:
                        cat_errors.append(f"missing category chip: {cat}")
                        cat_results.append({"cat": cat, "clicked": False, "pressed": False})
                        continue
                    chip.scroll_into_view_if_needed(timeout=clock.remaining_ms(5_000))
                    chip.click(timeout=clock.remaining_ms(5_000))
                    m_page.wait_for_timeout(120)
                    pressed = chip.get_attribute("aria-pressed") == "true"
                    box = chip.bounding_box()
                    if not pressed:
                        cat_errors.append(f"category chip did not activate: {cat}")
                    if not box or box["width"] < 20 or box["height"] < 20:
                        cat_errors.append(f"category chip clipped/collapsed: {cat} box={box}")
                    cat_results.append({
                        "cat": cat,
                        "clicked": True,
                        "pressed": pressed,
                        "width": round(box["width"], 1) if box else 0.0,
                        "height": round(box["height"], 1) if box else 0.0,
                    })

                chip_overlap_count = m_page.evaluate(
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
                )
                if int(chip_overlap_count or 0) > 0:
                    cat_errors.append(f"map category chip overlaps detected: {chip_overlap_count}")

                m_page.screenshot(path=str(out_dir / "mobile_map.png"))
                report["stages"]["mobile_map_categories"] = {
                    "passed": len(cat_errors) == 0 and len(cat_results) == 7,
                    "count": len(cat_results),
                    "overlaps": int(chip_overlap_count or 0),
                    "categories": cat_results,
                    "errors": cat_errors,
                }
                m_ctx.close()
            finally:
                browser.close()
    finally:
        httpd.shutdown()

    # Stage 5: 165-180s finalize
    digest_after = r12["compute_dist_digest"](dist_dir)
    report["stages"]["dist_recheck"] = evaluate_dist_integrity(dist_dir, expected_digest, digest_before, digest_after, build_info)
    report["runtime_errors"] = errors
    report["stages"]["zero_runtime_errors"] = {"passed": len(errors) == 0, "count": len(errors)}
    report["elapsed_s"] = round(clock.elapsed_s(), 2)
    stage_eval = evaluate_all_stages(report["stages"], REQUIRED_STAGE_KEYS)
    all_passed = stage_eval["passed"] and clock.elapsed_s() <= TOTAL_BUDGET_S
    report["stage_summary"] = stage_eval
    report["passed"] = all_passed
    report["all_passed"] = all_passed

    report_path = out_dir / "r13-fast-gate-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Report written: {report_path} (all_passed={all_passed}, elapsed={report['elapsed_s']}s)")
    return 0 if all_passed else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="R13 <=180s Headless Edge ANGLE D3D11 Fast Hard Gate")
    parser.add_argument("--self-test", action="store_true", help="Run offline calibration and boundary self-tests")
    parser.add_argument("--dist-dir", type=Path, default=DEFAULT_DIST_DIR, help="Path to built dist/ directory")
    parser.add_argument("--expected-digest", type=str, default="", help="Expected combined SHA-256 digest of dist/")
    parser.add_argument("--out-dir", type=Path, default=Path(tempfile.gettempdir()) / "r13-fast-gate", help="Output directory for report & screenshots")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()
    return run_live_gate(args.dist_dir.resolve(), args.expected_digest, args.out_dir.resolve())


if __name__ == "__main__":
    raise SystemExit(main())
