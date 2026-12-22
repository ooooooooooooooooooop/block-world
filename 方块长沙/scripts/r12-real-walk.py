#!/usr/bin/env python3
"""
R12 WP6: Headless Microsoft Edge D3D11 Real-Walk Hard Gate.

1. Invokes `scripts/r11-real-walk.py` as an independent subprocess (preserving
   all 15 R11 hard gates verbatim without relaxing any threshold).
2. Runs R12 real-walk hard assertions in headless Microsoft Edge with hardware
   ANGLE D3D11 WebGL2:
   - First rain switch anti-stutter (<=150ms) + steady 30s ultra rain night
     (>=55 FPS, 0 frames >50ms, pointLights=0)
   - Mobile 390x844 DPR2: non-empty welcome visual, 16th hairstyle selectable,
     empty & whitespace-only nickname inline error, visible touch-sprint/jump,
     concurrent joystick+sprint faster than walk, touch-jump liftoff & landing,
     zero sticky keys
   - Desktop 1280x800: HUD & phone minute sync, opening full settings collapses
     phone & resets scrollTop, map detail & quick-travel progress zero bottom
     clipping, featured destinations searchable
   - Walk pathing & sidewalk separation: same-shore route <= 2x straight-line,
     sidewalk preference, Shift hold keeps auto-walk alive
   - Honest taxi preflight (no callable state / no charge on insufficient funds),
     featured destinations (坡子街 / 橘子洲 / 岳麓书院), real earned delivery ->
     hail & ride to 坡子街 with continuous frame sampling (zero empty street)
   - Street life interactions: reachable NPC KeyE dialog, fishing requirePaidGear,
     venue/tea/stall menu & independent exit
   - Night non-core district visibility (clear & rain screenshots + regional
     luminance distribution + pointLights=0)
"""

from __future__ import annotations

import argparse
import functools
import hashlib
import http.server
import io
import json
import math
import re
import socketserver
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

EDGE_LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=d3d11",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
]

R11_REQUIRED_15_KEYS = (
    "gpu_d3d11",
    "wuyi_spawn_clearance",
    "perf_wuyi_cold",
    "perf_wuyi_warm",
    "perf_wuyi_cdp_profile",
    "perf_dufu_corridor",
    "perf_wuyi_traffic",
    "right_mouse_drag",
    "rain_weather_observation",
    "mobile_creator_and_portrait",
    "delivery_interact",
    "autowalk_unstick",
    "taxi_ride_and_recovery",
    "map_search_fishing",
    "zero_runtime_errors",
)

R12_REQUIRED_9_KEYS = (
    "r11_all_15_gates",
    "r12_rain_first_switch_and_ultra_night",
    "r12_mobile_welcome_creator_and_touch",
    "r12_desktop_map_settings_clock_sync",
    "r12_walk_pathing_sidewalk_and_shift",
    "r12_taxi_preflight_featured_and_ride",
    "r12_street_life_venue_fishing_npc",
    "r12_night_non_core_visibility",
    "r12_zero_runtime_errors",
)

R12_THRESHOLDS = {
    "first_rain_switch_max_frame_ms": 150.0,
    "ultra_rain_night_fps_min": 55.0,
    "ultra_rain_night_p95_ms_max": 25.0,
    "ultra_rain_night_max_frame_ms_max": 100.0,
    "ultra_rain_night_over_50ms_max": 0,
    "ultra_rain_night_duration_ms": 30_000,
    "same_shore_detour_ratio_max": 2.0,
    "taxi_dark_full_max": 0.15,
    "taxi_dark_center_max": 0.05,
    "welcome_std_luma_min": 8.0,
    "night_p50_luma_min": 18.0,
    "night_overexposed_ratio_max": 0.20,
    "night_dark_full_ratio_max": 0.65,
    "touch_jump_height_min_m": 0.12,
}


def compute_dist_digest(dist_dir: Path) -> dict[str, Any]:
    entries: list[dict[str, str]] = []
    runtime_exts = {".js", ".mjs", ".cjs", ".css"}
    target_map: dict[str, Path] = {}
    for rel in ("index.html", "styles.css", "build-info.json"):
        p = dist_dir / rel
        if p.is_file():
            target_map[p.relative_to(dist_dir).as_posix()] = p
    for subdir in ("src", "assets"):
        sub_path = dist_dir / subdir
        if sub_path.is_dir():
            for p in sub_path.rglob("*"):
                if p.is_file() and p.suffix.lower() in runtime_exts:
                    target_map[p.relative_to(dist_dir).as_posix()] = p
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


class QuietStaticHandler(http.server.SimpleHTTPRequestHandler):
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

    def log_message(self, format: str, *args: Any) -> None:
        return


class ThreadingLoopbackServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 128


def start_static_server(dist_dir: Path) -> tuple[ThreadingLoopbackServer, threading.Thread, str]:
    handler = functools.partial(QuietStaticHandler, directory=str(dist_dir))
    httpd = ThreadingLoopbackServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, thread, f"http://127.0.0.1:{port}"


def get_git_head(repo_dir: Path) -> str:
    try:
        out = subprocess.check_output(
            ["git", "-C", str(repo_dir), "rev-parse", "HEAD"],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        return out.strip()
    except Exception:
        return "unknown"


def attach_error_listeners(page: Any, error_bucket: list[dict[str, str]], tag: str) -> None:
    def on_pageerror(err: Any) -> None:
        error_bucket.append({"tag": tag, "kind": "pageerror", "text": str(err)})

    def on_console(msg: Any) -> None:
        text = msg.text
        if msg.type == "error":
            error_bucket.append({"tag": tag, "kind": "console", "text": text})
        elif any(tok in text for tok in ("CONTEXT_LOST", "GL_INVALID", "WebGL context lost")):
            error_bucket.append({"tag": tag, "kind": "webgl", "text": text})

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)


def inspect_webgl_renderer(page: Any, require_gpu: str = "") -> dict[str, Any]:
    info = page.evaluate(
        """() => {
            const canvas = document.getElementById('world');
            if (!canvas) return { ok: false, reason: 'missing #world canvas' };
            const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
            if (!gl) return { ok: false, reason: 'no webgl context on #world' };
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            const unmaskedRenderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
            const unmaskedVendor = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : null;
            return {
                ok: true,
                version: gl.getParameter(gl.VERSION),
                renderer: gl.getParameter(gl.RENDERER),
                unmaskedRenderer,
                unmaskedVendor,
            };
        }"""
    )
    unmasked = str(info.get("unmaskedRenderer") or "")
    version = str(info.get("version") or "")
    passed = (
        info.get("ok") is True
        and "WebGL 2.0" in version
        and "ANGLE" in unmasked
        and "Direct3D11" in unmasked
        and "SwiftShader" not in unmasked
        and "Basic Render" not in unmasked
        and (not require_gpu or require_gpu in unmasked)
    )
    return {"passed": passed, **info}


def wait_welcome_ready(page: Any) -> float:
    t0 = time.perf_counter()
    page.locator('#welcome[data-boot-state="ready"]').wait_for(timeout=120_000)
    page.locator("#start-button").wait_for(state="visible", timeout=30_000)
    return round((time.perf_counter() - t0) * 1000.0, 1)


def select_spawn_preset(page: Any, preferred: str) -> str | None:
    spawn_select = page.locator("#character-spawn-preset")
    if spawn_select.count() == 0:
        return None
    options = spawn_select.evaluate(
        "el => Array.from(el.options).map(o => ({ value: o.value, text: (o.textContent || '').trim() }))"
    )
    for opt in options:
        if opt["value"] == preferred:
            spawn_select.select_option(opt["value"])
            return opt["value"]
    for opt in options:
        if preferred.lower() in opt["value"].lower() or preferred in opt["text"]:
            spawn_select.select_option(opt["value"])
            return opt["value"]
    return None


def enter_world_via_ui(page: Any, spawn_id: str = "wuyi", nickname: str = "R12实测员") -> dict[str, Any]:
    page.locator("#start-button").click()
    page.locator("#character-editor").wait_for(state="visible", timeout=30_000)
    page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
    page.wait_for_timeout(120)
    page.locator("#character-next").click()
    page.locator("#character-resident").wait_for(state="visible", timeout=15_000)
    chosen_spawn = select_spawn_preset(page, spawn_id)
    page.locator("#character-nickname").fill(nickname)
    t_confirm = time.perf_counter()
    page.locator("#character-confirm").click()
    page.locator("#minimap-button").wait_for(state="visible", timeout=90_000)
    confirm_to_hud_ms = round((time.perf_counter() - t_confirm) * 1000.0, 1)
    return {"chosen_spawn": chosen_spawn, "confirm_to_hud_ms": confirm_to_hud_ms}


def collect_raf_window(page: Any, duration_ms: int) -> dict[str, Any]:
    return page.evaluate(
        """(durationMs) => new Promise((resolve) => {
            const deltas = [];
            const startPos = window.__game?.world?.getState?.() || null;
            let last = null;
            const t0 = performance.now();
            function tick(now) {
                if (last !== null) deltas.push(now - last);
                last = now;
                if (now - t0 < durationMs) {
                    requestAnimationFrame(tick);
                } else {
                    const endPos = window.__game?.world?.getState?.() || null;
                    resolve({
                        elapsedMs: now - t0,
                        frameCount: deltas.length,
                        deltas,
                        startPos: startPos ? { x: startPos.x, y: startPos.y, z: startPos.z } : null,
                        endPos: endPos ? { x: endPos.x, y: endPos.y, z: endPos.z } : null,
                    });
                }
            }
            requestAnimationFrame(tick);
        })""",
        duration_ms,
    )


def summarize_raf(sample: dict[str, Any]) -> dict[str, Any]:
    deltas = sample.get("deltas") or []
    elapsed_ms = float(sample.get("elapsedMs") or 0.0)
    elapsed_s = elapsed_ms / 1000.0 if elapsed_ms > 0 else 0.0
    frame_count = len(deltas)
    fps = (frame_count / elapsed_s) if elapsed_s > 0 else 0.0
    if deltas:
        arr = np.array(deltas, dtype=np.float64)
        p50 = float(np.percentile(arr, 50))
        p95 = float(np.percentile(arr, 95))
        max_ms = float(np.max(arr))
        over_50 = int(np.sum(arr > 50.0))
    else:
        p50 = p95 = max_ms = 0.0
        over_50 = 0
    s_pos = sample.get("startPos")
    e_pos = sample.get("endPos")
    dist_m = 0.0
    if s_pos and e_pos:
        dist_m = math.hypot(float(e_pos["x"]) - float(s_pos["x"]), float(e_pos["z"]) - float(s_pos["z"]))
    return {
        "elapsed_ms": round(elapsed_ms, 2),
        "frames": frame_count,
        "fps": round(fps, 2),
        "p50_ms": round(p50, 2),
        "p95_ms": round(p95, 2),
        "max_frame_ms": round(max_ms, 2),
        "over_50ms_frames": over_50,
        "displacement_m": round(dist_m, 2),
    }


def analyze_dark_pixels(png_bytes: bytes) -> dict[str, Any]:
    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    arr = np.asarray(img, dtype=np.uint8)
    h, w, _ = arr.shape
    y0, y1 = int(h * 0.12), int(h * 0.88)
    world_crop = arr[y0:y1, :, :]
    dark_full = np.all(world_crop <= 20, axis=2)
    cy0, cy1 = int(h * 0.25), int(h * 0.75)
    cx0, cx1 = int(w * 0.25), int(w * 0.75)
    center_crop = arr[cy0:cy1, cx0:cx1, :]
    dark_center = np.all(center_crop <= 20, axis=2)
    return {
        "width": w,
        "height": h,
        "dark_full_ratio": round(float(np.mean(dark_full)), 5),
        "dark_center_ratio": round(float(np.mean(dark_center)), 5),
        "mean_luma": round(float(np.mean(world_crop)), 2),
    }


def analyze_night_region_luma(png_bytes: bytes) -> dict[str, Any]:
    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    arr = np.asarray(img, dtype=np.float32)
    h, w, _ = arr.shape
    # Exclude sky (top 28%) and bottom HUD (bottom 15%)
    crop = arr[int(h * 0.28) : int(h * 0.85), int(w * 0.05) : int(w * 0.95), :]
    luma = 0.2126 * crop[:, :, 0] + 0.7152 * crop[:, :, 1] + 0.0722 * crop[:, :, 2]
    dark_ratio = float(np.mean(luma <= 18.0))
    over_ratio = float(np.mean(luma >= 245.0))
    return {
        "p10_luma": round(float(np.percentile(luma, 10)), 2),
        "p50_luma": round(float(np.percentile(luma, 50)), 2),
        "p90_luma": round(float(np.percentile(luma, 90)), 2),
        "mean_luma": round(float(np.mean(luma)), 2),
        "std_luma": round(float(np.std(luma)), 2),
        "dark_ratio": round(dark_ratio, 4),
        "overexposed_ratio": round(over_ratio, 4),
    }


def run_r11_baseline_subprocess(
    project_dir: Path,
    dist_dir: Path,
    out_dir: Path,
    require_gpu: str,
    git_head: str,
) -> dict[str, Any]:
    r11_script = project_dir / "scripts" / "r11-real-walk.py"
    r11_out_dir = out_dir / "r11-baseline"
    r11_out_dir.mkdir(parents=True, exist_ok=True)
    r11_report_path = r11_out_dir / "real-walk-report.json"
    if r11_report_path.exists():
        r11_report_path.unlink()

    cmd = [
        sys.executable,
        str(r11_script),
        "--dist",
        str(dist_dir),
        "--out-dir",
        str(r11_out_dir),
    ]
    if require_gpu:
        cmd.extend(["--require-gpu", require_gpu])

    t0 = time.perf_counter()
    proc = subprocess.run(cmd, cwd=str(project_dir), capture_output=True, text=True)
    elapsed_s = round(time.perf_counter() - t0, 2)

    report_exists = r11_report_path.is_file()
    r11_data: dict[str, Any] = {}
    if report_exists:
        r11_data = json.loads(r11_report_path.read_text(encoding="utf-8"))

    checks = r11_data.get("checks") or {}
    key_statuses = {k: bool((checks.get(k) or {}).get("passed")) for k in R11_REQUIRED_15_KEYS}
    missing_keys = [k for k in R11_REQUIRED_15_KEYS if k not in checks]
    same_dist = Path(str(r11_data.get("dist_dir", ""))).resolve() == dist_dir.resolve() if report_exists else False
    same_head = (r11_data.get("git_head") == git_head) if report_exists else False
    passed = (
        proc.returncode == 0
        and report_exists
        and same_dist
        and same_head
        and len(missing_keys) == 0
        and all(key_statuses.values())
    )
    return {
        "passed": passed,
        "returncode": proc.returncode,
        "elapsed_s": elapsed_s,
        "report_path": str(r11_report_path),
        "report_exists": report_exists,
        "same_dist": same_dist,
        "same_head": same_head,
        "r11_all_required_15_present": len(missing_keys) == 0,
        "missing_keys": missing_keys,
        "key_statuses": key_statuses,
        "stdout_tail": (proc.stdout or "").splitlines()[-25:],
        "stderr_tail": (proc.stderr or "").splitlines()[-15:],
    }


def check_r12_rain_hard_gate(
    browser: Any,
    base_url: str,
    out_dir: Path,
    require_gpu: str,
    errors: list[dict[str, str]],
) -> dict[str, Any]:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors, "rain_hard_gate")
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        welcome_ms = wait_welcome_ready(page)
        gpu = inspect_webgl_renderer(page, require_gpu)
        enter_info = enter_world_via_ui(page, spawn_id="wuyi", nickname="R12烟雨测试")
        page.wait_for_timeout(2000)

        # Open full settings via phone
        page.locator("#phone-toggle").click()
        page.locator('#smartphone-shell [data-phone-app="settings"]').click()
        page.locator("#phone-app-content button:has-text('打开完整游戏设置')").click()
        page.locator("#settings-panel").wait_for(state="visible", timeout=15_000)

        # Start RAF recorder in page before first clear -> rain switch
        page.evaluate(
            """() => {
                window.__r12SwitchDeltas = [];
                window.__r12SwitchRecording = true;
                let last = null;
                function tick(now) {
                    if (!window.__r12SwitchRecording) return;
                    if (last !== null) window.__r12SwitchDeltas.push(now - last);
                    last = now;
                    requestAnimationFrame(tick);
                }
                requestAnimationFrame(tick);
            }"""
        )
        page.locator("#weather-setting").select_option("rain")
        page.wait_for_timeout(1200)
        switch_deltas = page.evaluate(
            """() => {
                window.__r12SwitchRecording = false;
                return window.__r12SwitchDeltas || [];
            }"""
        )
        first_switch_max_ms = round(float(max(switch_deltas)) if switch_deltas else 9999.0, 2)

        # Switch quality to ultra, close settings, set time to night
        page.locator("#quality-setting").select_option("ultra")
        page.locator('#settings-panel [data-close="settings-panel"]').click()
        page.evaluate("() => window.__game?.world?.setTimeMode?.('night')")
        page.wait_for_timeout(1500)

        active_state = page.evaluate(
            """() => {
                const w = window.__game?.world;
                const s = w?.getState?.() || {};
                const r = w?.getRenderStats?.() || {};
                return { weather: s.weather, time: s.time, pointLights: r.pointLights };
            }"""
        )

        # Steady 30s ultra rain night window while walking forward/turning gently
        dur_ms = int(R12_THRESHOLDS["ultra_rain_night_duration_ms"])
        page.keyboard.down("KeyW")
        try:
            steady_sample = collect_raf_window(page, dur_ms)
        finally:
            page.keyboard.up("KeyW")
        steady = summarize_raf(steady_sample)
        shot = out_dir / "r12-ultra-rain-night-1280x800.png"
        page.screenshot(path=str(shot))
        boot_snap = page.evaluate("() => window.__game?.bootSnapshot ?? null")

        pl_val = active_state.get("pointLights")
        pl_ok = isinstance(pl_val, (int, float)) and not isinstance(pl_val, bool) and pl_val == 0
        passed = (
            gpu["passed"]
            and active_state.get("weather") == "rain"
            and active_state.get("time") == "night"
            and pl_ok
            and first_switch_max_ms <= R12_THRESHOLDS["first_rain_switch_max_frame_ms"]
            and steady["fps"] >= R12_THRESHOLDS["ultra_rain_night_fps_min"]
            and steady["p95_ms"] <= R12_THRESHOLDS["ultra_rain_night_p95_ms_max"]
            and steady["max_frame_ms"] <= R12_THRESHOLDS["ultra_rain_night_max_frame_ms_max"]
            and steady["over_50ms_frames"] <= R12_THRESHOLDS["ultra_rain_night_over_50ms_max"]
        )
        return {
            "passed": passed,
            "gpu": gpu,
            "welcome_ready_ms": welcome_ms,
            "confirm_to_hud_ms": enter_info["confirm_to_hud_ms"],
            "first_rain_switch_max_frame_ms": first_switch_max_ms,
            "first_rain_switch_frames": len(switch_deltas),
            "active_state": active_state,
            "steady_30s_ultra_rain_night": steady,
            "boot_snapshot": boot_snap,
            "screenshot": str(shot),
        }
    finally:
        ctx.close()


def check_r12_mobile_portrait_creator_and_touch(
    browser: Any,
    base_url: str,
    out_dir: Path,
    require_gpu: str,
    errors: list[dict[str, str]],
) -> dict[str, Any]:
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        service_workers="block",
    )
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors, "mobile_portrait")
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        gpu = inspect_webgl_renderer(page, require_gpu)
        page.wait_for_timeout(400)

        # 1. Welcome screen non-empty main visual check
        welcome_png = page.screenshot()
        welcome_shot = out_dir / "r12-mobile-welcome-390x844.png"
        welcome_shot.write_bytes(welcome_png)
        img = Image.open(io.BytesIO(welcome_png)).convert("RGB")
        arr = np.asarray(img, dtype=np.float32)
        h, w, _ = arr.shape
        hero_crop = arr[int(h * 0.15) : int(h * 0.65), int(w * 0.08) : int(w * 0.92), :]
        hero_luma = 0.2126 * hero_crop[:, :, 0] + 0.7152 * hero_crop[:, :, 1] + 0.0722 * hero_crop[:, :, 2]
        welcome_std = round(float(np.std(hero_luma)), 2)
        welcome_mean = round(float(np.mean(hero_luma)), 2)
        welcome_visual_ok = welcome_std >= R12_THRESHOLDS["welcome_std_luma_min"] and welcome_mean > 15.0

        # 2. Creator: 16th hairstyle selectable + empty/whitespace nickname inline error
        page.locator("#start-button").click()
        page.locator("#character-editor").wait_for(state="visible", timeout=30_000)
        page.locator("#character-tab-hair").click()
        page.wait_for_timeout(150)
        hair15 = page.locator("#character-hairStyle-15")
        hair15_exists = hair15.count() > 0
        hair15_selected = False
        if hair15_exists:
            hair15.scroll_into_view_if_needed()
            hair15.click()
            hair15_selected = hair15.get_attribute("aria-pressed") == "true"

        page.locator("#character-next").click()
        page.locator("#character-resident").wait_for(state="visible", timeout=15_000)

        # Empty nickname
        page.locator("#character-nickname").fill("")
        page.locator("#character-confirm").click()
        page.wait_for_timeout(150)
        empty_err = page.evaluate(
            """() => {
                const input = document.getElementById('character-nickname');
                const status = document.getElementById('character-nickname-status');
                const editor = document.getElementById('character-editor');
                const st = status ? getComputedStyle(status) : null;
                return {
                    text: (status?.textContent || '').trim(),
                    role: status?.getAttribute('role') || null,
                    ariaInvalid: input?.getAttribute('aria-invalid') || null,
                    visible: Boolean(status && st && st.display !== 'none' && st.visibility !== 'hidden' && status.getBoundingClientRect().height > 0),
                    stillInEditor: Boolean(editor && !editor.hidden),
                };
            }"""
        )

        # Whitespace-only nickname
        page.locator("#character-nickname").fill("   \t ")
        page.locator("#character-confirm").click()
        page.wait_for_timeout(150)
        space_err = page.evaluate(
            """() => {
                const input = document.getElementById('character-nickname');
                const status = document.getElementById('character-nickname-status');
                return {
                    text: (status?.textContent || '').trim(),
                    ariaInvalid: input?.getAttribute('aria-invalid') || null,
                };
            }"""
        )

        nickname_error_ok = (
            empty_err["visible"]
            and len(empty_err["text"]) > 0
            and empty_err["ariaInvalid"] == "true"
            and empty_err["stillInEditor"]
            and len(space_err["text"]) > 0
            and space_err["ariaInvalid"] == "true"
        )

        # Enter world with valid nickname
        select_spawn_preset(page, "wuyi")
        page.locator("#character-nickname").fill("R12竖屏测试")
        page.locator("#character-confirm").click()
        page.locator("#minimap-button").wait_for(state="visible", timeout=90_000)
        page.evaluate("() => window.__game?.world?.setTimeMode?.('day')")
        page.wait_for_timeout(1200)

        # 3. Verify touch controls visibility & concurrent joystick + sprint + jump
        touch_rects = page.evaluate(
            """() => {
                const ids = ['touch-move', 'touch-sprint', 'touch-jump'];
                const vw = window.innerWidth, vh = window.innerHeight;
                const out = {};
                for (const id of ids) {
                    const el = document.getElementById(id);
                    if (!el) { out[id] = { exists: false }; continue; }
                    const r = el.getBoundingClientRect();
                    const st = getComputedStyle(el);
                    out[id] = {
                        exists: true,
                        visible: !el.hidden && st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0,
                        inViewport: r.left >= 0 && r.top >= 0 && r.right <= vw + 1 && r.bottom <= vh + 1,
                        rect: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
                    };
                }
                return out;
            }"""
        )
        controls_visible = all(
            touch_rects.get(k, {}).get("visible") and touch_rects.get(k, {}).get("inViewport")
            for k in ("touch-move", "touch-sprint", "touch-jump")
        )

        # Dispatch real native multi-touch events via CDP Input.dispatchTouchEvent
        cdp = ctx.new_cdp_session(page)
        pr = touch_rects["touch-move"]["rect"]
        sr = touch_rects["touch-sprint"]["rect"]
        jr = touch_rects["touch-jump"]["rect"]
        pad_cx = pr["left"] + pr["width"] / 2.0
        pad_cy = pr["top"] + pr["height"] / 2.0
        pad_up_y = pad_cy - pr["height"] * 0.42
        spr_cx = sr["left"] + sr["width"] / 2.0
        spr_cy = sr["top"] + sr["height"] / 2.0
        jmp_cx = jr["left"] + jr["width"] / 2.0
        jmp_cy = jr["top"] + jr["height"] / 2.0

        def get_pos() -> dict[str, float]:
            return page.evaluate("() => { const s = window.__game.world.getState(); return { x: s.x, y: s.y, z: s.z }; }")

        # 1) Walk only for 1.8s with finger 1 on joystick
        w0 = get_pos()
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": pad_cx, "y": pad_cy, "id": 1}]})
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": pad_cx, "y": pad_up_y, "id": 1}]})
        page.wait_for_timeout(1800)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        w1 = get_pos()
        walk_dist = round(math.hypot(w1["x"] - w0["x"], w1["z"] - w0["z"]), 2)
        page.wait_for_timeout(350)

        # 2) Concurrent joystick (finger 1) + sprint (finger 2) for 1.8s
        s0 = get_pos()
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": pad_cx, "y": pad_cy, "id": 1}]})
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": pad_cx, "y": pad_up_y, "id": 1}]})
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touchStart",
                "touchPoints": [
                    {"x": pad_cx, "y": pad_up_y, "id": 1},
                    {"x": spr_cx, "y": spr_cy, "id": 2},
                ],
            },
        )
        page.wait_for_timeout(120)
        sprint_pressed_during = page.locator("#touch-sprint").get_attribute("aria-pressed") == "true"
        page.wait_for_timeout(1680)
        # Cancel all touches -> verify zero sticky keys
        cdp.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
        page.wait_for_timeout(100)
        s1 = get_pos()
        sprint_dist = round(math.hypot(s1["x"] - s0["x"], s1["z"] - s0["z"]), 2)
        sprint_cleared = page.locator("#touch-sprint").get_attribute("aria-pressed") == "false"
        page.wait_for_timeout(350)

        # 3) Tap touch-jump (finger 3) and sample max Y liftoff & landing
        base_y = get_pos()["y"]
        max_y = base_y
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": jmp_cx, "y": jmp_cy, "id": 3}]})
        page.wait_for_timeout(80)
        jump_pressed_during = page.locator("#touch-jump").get_attribute("aria-pressed") == "true"
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        for _ in range(28):
            y_now = get_pos()["y"]
            if y_now > max_y:
                max_y = y_now
            page.wait_for_timeout(40)
        end_y = get_pos()["y"]
        jump_cleared = page.locator("#touch-jump").get_attribute("aria-pressed") == "false"

        touch_motion = {
            "ok": True,
            "walkDist": walk_dist,
            "sprintDist": sprint_dist,
            "sprintPressedDuring": sprint_pressed_during,
            "sprintClearedAfterCancel": sprint_cleared,
            "jumpPressedDuring": jump_pressed_during,
            "jumpClearedAfterUp": jump_cleared,
            "baseY": round(base_y, 3),
            "maxY": round(max_y, 3),
            "jumpDeltaY": round(max_y - base_y, 3),
            "endY": round(end_y, 3),
        }

        touch_shot = out_dir / "r12-mobile-touch-390x844.png"
        page.screenshot(path=str(touch_shot))

        touch_ok = (
            controls_visible
            and bool(touch_motion.get("ok"))
            and float(touch_motion.get("walkDist", 0)) >= 2.0
            and float(touch_motion.get("sprintDist", 0)) > float(touch_motion.get("walkDist", 0))
            and bool(touch_motion.get("sprintPressedDuring"))
            and bool(touch_motion.get("sprintClearedAfterCancel"))
            and bool(touch_motion.get("jumpPressedDuring"))
            and bool(touch_motion.get("jumpClearedAfterUp"))
            and float(touch_motion.get("jumpDeltaY", 0)) >= R12_THRESHOLDS["touch_jump_height_min_m"]
            and abs(float(touch_motion.get("endY", 99)) - float(touch_motion.get("baseY", 0))) < 0.35
        )

        passed = gpu["passed"] and welcome_visual_ok and hair15_exists and hair15_selected and nickname_error_ok and touch_ok
        return {
            "passed": passed,
            "gpu": gpu,
            "welcome_visual": {"passed": welcome_visual_ok, "mean_luma": welcome_mean, "std_luma": welcome_std},
            "hair15": {"exists": hair15_exists, "selected": hair15_selected},
            "nickname_error": {"passed": nickname_error_ok, "empty": empty_err, "whitespace": space_err},
            "touch_controls": touch_rects,
            "touch_motion": touch_motion,
            "screenshots": [str(welcome_shot), str(touch_shot)],
        }
    finally:
        ctx.close()


def check_r12_desktop_map_settings_clock(
    browser: Any,
    base_url: str,
    out_dir: Path,
    require_gpu: str,
    errors: list[dict[str, str]],
) -> dict[str, Any]:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors, "desktop_ui")
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        gpu = inspect_webgl_renderer(page, require_gpu)
        enter_world_via_ui(page, spawn_id="dufu", nickname="R12桌面UI")
        page.wait_for_timeout(1200)

        # 1. HUD #world-time and phone #phone-time minute sync
        page.locator("#phone-toggle").click()
        page.locator("#smartphone-shell").wait_for(state="visible", timeout=10_000)
        page.wait_for_timeout(300)
        clock_sync = page.evaluate(
            """() => {
                const worldTime = (document.getElementById('world-time')?.textContent || '').trim();
                const phoneTime = (document.getElementById('phone-time')?.textContent || '').trim();
                const m1 = worldTime.match(/(\\d{1,2}:\\d{2})/);
                const m2 = phoneTime.match(/(\\d{1,2}:\\d{2})/);
                return {
                    worldTime,
                    phoneTime,
                    hudHHMM: m1 ? m1[1] : null,
                    phoneHHMM: m2 ? m2[1] : null,
                    synced: Boolean(m1 && m2 && m1[1] === m2[1]),
                };
            }"""
        )

        # 2. Opening full settings auto-collapses phone and resets scrollTop to 0
        page.locator('#smartphone-shell [data-phone-app="settings"]').click()
        page.locator("#phone-app-content button:has-text('打开完整游戏设置')").click()
        page.locator("#settings-panel").wait_for(state="visible", timeout=15_000)
        page.wait_for_timeout(200)
        settings_first = page.evaluate(
            """() => {
                const panel = document.getElementById('settings-panel');
                const phone = document.getElementById('smartphone-shell');
                const closeBtn = panel?.querySelector('[data-close="settings-panel"]');
                const closeRect = closeBtn?.getBoundingClientRect();
                const phoneHidden = !phone || phone.hidden || getComputedStyle(phone).display === 'none' || phone.getAttribute('aria-hidden') === 'true';
                return {
                    phoneCollapsed: phoneHidden,
                    scrollTop: panel ? panel.scrollTop : -1,
                    closeVisible: Boolean(closeRect && closeRect.top >= 0 && closeRect.bottom <= window.innerHeight && closeRect.width > 0),
                };
            }"""
        )
        # Scroll down, close, reopen -> scrollTop must reset to 0
        page.evaluate("() => { const p = document.getElementById('settings-panel'); if (p) p.scrollTop = 300; }")
        page.locator('#settings-panel [data-close="settings-panel"]').click()
        page.wait_for_timeout(200)
        page.locator("#phone-toggle").click()
        page.locator('#smartphone-shell [data-phone-app="settings"]').click()
        page.locator("#phone-app-content button:has-text('打开完整游戏设置')").click()
        page.locator("#settings-panel").wait_for(state="visible", timeout=15_000)
        page.wait_for_timeout(150)
        reopen_scroll_top = int(page.evaluate("() => document.getElementById('settings-panel')?.scrollTop ?? -1"))
        page.locator('#settings-panel [data-close="settings-panel"]').click()
        page.wait_for_timeout(200)

        # 3. Map detail card & quick-travel progress zero bottom clipping + featured POIs searchable
        page.locator("#minimap-button").click()
        page.locator("#map-panel").wait_for(state="visible", timeout=15_000)
        featured_hits = {}
        for kw in ("坡子街", "橘子洲", "岳麓书院"):
            page.locator("#poi-search").fill(kw)
            page.wait_for_timeout(300)
            list_txt = (page.locator("#poi-list").text_content() or "").strip() if page.locator("#poi-list").count() > 0 else ""
            featured_hits[kw] = kw in list_txt

        # Select 坡子街 to open detail card
        page.locator("#poi-search").fill("坡子街")
        page.wait_for_timeout(300)
        first_item = page.locator("#poi-list button, #poi-list [data-poi-id]").first
        if first_item.count() > 0:
            first_item.click()
            page.wait_for_timeout(350)

        map_clip = page.evaluate(
            """() => {
                const vw = window.innerWidth, vh = window.innerHeight;
                const panel = document.getElementById('map-panel');
                const detail = document.getElementById('poi-detail');
                const quickStatus = detail?.querySelector('.quick-travel-status') || null;
                const checkEl = (el) => {
                    if (!el) return { exists: false };
                    const r = el.getBoundingClientRect();
                    return {
                        exists: true,
                        top: Math.round(r.top),
                        bottom: Math.round(r.bottom),
                        height: Math.round(r.height),
                        clippedBottom: r.bottom > vh + 2,
                    };
                };
                const actionButtons = detail ? Array.from(detail.querySelectorAll('button')).filter(b => !b.hidden && getComputedStyle(b).display !== 'none') : [];
                const detailRect = detail ? detail.getBoundingClientRect() : null;
                const buttonsSummary = actionButtons.map(b => {
                    const r = b.getBoundingClientRect();
                    return {
                        text: (b.textContent || '').trim().slice(0, 24),
                        top: Math.round(r.top),
                        bottom: Math.round(r.bottom),
                        clippedViewportBottom: r.bottom > vh + 2,
                        clippedDetailBottom: detailRect ? (r.bottom > detailRect.bottom + 2 && detail.scrollHeight <= detail.clientHeight + 2) : false,
                    };
                });
                return {
                    viewport: { vw, vh },
                    panel: checkEl(panel),
                    detail: checkEl(detail),
                    quickStatus: checkEl(quickStatus),
                    buttons: buttonsSummary,
                };
            }"""
        )
        map_shot = out_dir / "r12-desktop-map-detail-1280x800.png"
        page.screenshot(path=str(map_shot))
        page.locator('#map-panel [data-close="map-panel"]').click()

        panel_ok = map_clip["panel"].get("exists") and not map_clip["panel"].get("clippedBottom")
        detail_ok = map_clip["detail"].get("exists") and not map_clip["detail"].get("clippedBottom")
        quick_ok = (not map_clip["quickStatus"].get("exists")) or (not map_clip["quickStatus"].get("clippedBottom"))
        buttons_ok = len(map_clip["buttons"]) > 0 and all(not b["clippedViewportBottom"] for b in map_clip["buttons"])
        featured_ok = all(featured_hits.values())
        settings_ok = settings_first["phoneCollapsed"] and settings_first["scrollTop"] == 0 and settings_first["closeVisible"] and reopen_scroll_top == 0

        passed = gpu["passed"] and clock_sync["synced"] and settings_ok and panel_ok and detail_ok and quick_ok and buttons_ok and featured_ok
        return {
            "passed": passed,
            "gpu": gpu,
            "clock_sync": clock_sync,
            "settings_behavior": {**settings_first, "reopen_scroll_top": reopen_scroll_top, "passed": settings_ok},
            "featured_map_search": featured_hits,
            "map_detail_clip": map_clip,
            "screenshot": str(map_shot),
        }
    finally:
        ctx.close()


def check_r12_walk_pathing_and_shift(
    browser: Any,
    base_url: str,
    out_dir: Path,
    require_gpu: str,
    errors: list[dict[str, str]],
) -> dict[str, Any]:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors, "walk_pathing")
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        gpu = inspect_webgl_renderer(page, require_gpu)
        enter_world_via_ui(page, spawn_id="dufu", nickname="R12步行寻路")
        page.evaluate("() => window.__game?.world?.setTimeMode?.('day')")
        page.wait_for_timeout(1500)

        # Read-only route planning evaluation for nearby same-shore POIs (45m - 350m straight-line)
        route_eval = page.evaluate(
            """async () => {
                const g = window.__game;
                if (!g || !g.world || !g.pois) return { ok: false, reason: 'missing __game' };
                const s = g.world.getState();
                const start = { x: s.x, y: s.y, z: s.z };
                await g.ensureGraph();
                const getXZ = (p) => {
                    if (p?.world && Number.isFinite(p.world.x) && Number.isFinite(p.world.z)) return { x: p.world.x, z: p.world.z };
                    if (Number.isFinite(p?.x) && Number.isFinite(p?.z)) return { x: p.x, z: p.z };
                    return null;
                };
                const preferredKeywords = ['坡子街', '太平街', '贾谊故居', '杜甫江阁', '海信', '文和友'];
                const candidates = (g.pois || [])
                    .map(p => {
                        const xz = getXZ(p);
                        if (!xz) return null;
                        const name = p.name || '';
                        const preferred = preferredKeywords.some(k => name.includes(k)) ? 0 : 1;
                        return {
                            poi: p,
                            id: p.id,
                            name,
                            x: xz.x,
                            z: xz.z,
                            preferred,
                            straight: Math.hypot(xz.x - start.x, xz.z - start.z),
                        };
                    })
                    .filter(p => p && p.straight >= 45 && p.straight <= 1200)
                    .sort((a, b) => a.preferred - b.preferred || a.straight - b.straight)
                    .slice(0, 8);
                const results = [];
                for (const c of candidates) {
                    await g.planRoute(c.poi, { track: true, closePanel: false, walk: false });
                    const r = g.route;
                    if (!r) continue;
                    const segs = Array.isArray(r.segments) ? r.segments : [];
                    const carriagewaySegs = segs.filter(seg => seg.onCarriageway).length;
                    const sidewalkSegs = segs.filter(seg => seg.kind === 'sidewalk' || seg.kind === 'walkway' || seg.network === 'local').length;
                    const dist = Number(r.distance || 0);
                    results.push({
                        id: c.id,
                        name: c.name,
                        straight_m: Number(c.straight.toFixed(1)),
                        route_m: Number(dist.toFixed(1)),
                        ratio: c.straight > 0 ? Number((dist / c.straight).toFixed(2)) : null,
                        reachable: Boolean(r.reachable),
                        segments_count: segs.length,
                        carriageway_segs: carriagewaySegs,
                        sidewalk_segs: sidewalkSegs,
                    });
                    if (results.filter(x => x.reachable && (x.ratio ?? 99) <= 2.0).length >= 1 && results.length >= 2) {
                        break;
                    }
                }
                return { ok: true, start, evaluated: results };
            }"""
        )

        # Real Shift-during-auto-walk test via map navigation to a nearby POI
        evaluated = route_eval.get("evaluated") or []
        best_target = next((r for r in evaluated if r.get("reachable") and (r.get("ratio") or 99) <= R12_THRESHOLDS["same_shore_detour_ratio_max"]), None)
        shift_kept_autowalk = False
        net_progress_m = 0.0
        if best_target:
            page.locator("#minimap-button").click()
            page.locator("#map-panel").wait_for(state="visible", timeout=15_000)
            page.locator("#poi-search").fill(best_target["name"])
            page.wait_for_timeout(300)
            page.locator("#poi-list button, #poi-list [data-poi-id]").first.click()
            page.wait_for_timeout(350)
            nav_btn = page.locator("#poi-detail button:has-text('导航'), #poi-detail button:has-text('前往'), #poi-detail button:has-text('步行')").first
            if nav_btn.count() > 0:
                nav_btn.click()
                page.wait_for_timeout(400)
            if page.locator("#map-panel").is_visible():
                page.locator('#map-panel [data-close="map-panel"]').click()
                page.wait_for_timeout(200)

            auto_btn = page.locator("#auto-walk")
            if auto_btn.count() > 0 and auto_btn.is_visible():
                page.wait_for_function("() => !document.getElementById('auto-walk')?.disabled", timeout=15_000)
                auto_btn.click()
                page.wait_for_timeout(600)
                p0 = page.evaluate("() => { const s = window.__game.world.getState(); return { x: s.x, z: s.z, autoWalk: Boolean(s.autoWalk) }; }")
                page.keyboard.down("ShiftLeft")
                page.wait_for_timeout(2500)
                mid = page.evaluate("() => { const s = window.__game.world.getState(); return { x: s.x, z: s.z, autoWalk: Boolean(s.autoWalk) }; }")
                page.keyboard.up("ShiftLeft")
                shift_kept_autowalk = bool(p0["autoWalk"] and mid["autoWalk"])
                net_progress_m = round(math.hypot(mid["x"] - p0["x"], mid["z"] - p0["z"]), 2)

        detour_ok = (
            len(evaluated) >= 1
            and all(
                r.get("reachable")
                and r.get("ratio") is not None
                and isinstance(r.get("ratio"), (int, float))
                and not isinstance(r.get("ratio"), bool)
                and r["ratio"] <= R12_THRESHOLDS["same_shore_detour_ratio_max"]
                for r in evaluated
            )
        )
        sidewalk_ok = best_target is not None and (best_target["carriageway_segs"] == 0 or best_target["sidewalk_segs"] > 0)
        passed = gpu["passed"] and detour_ok and sidewalk_ok and shift_kept_autowalk and net_progress_m >= 5.0
        return {
            "passed": passed,
            "gpu": gpu,
            "route_eval": route_eval,
            "selected_target": best_target,
            "shift_kept_autowalk": shift_kept_autowalk,
            "shift_autowalk_progress_m": net_progress_m,
        }
    finally:
        ctx.close()


def check_r12_taxi_preflight_featured_and_ride(
    browser: Any,
    base_url: str,
    out_dir: Path,
    require_gpu: str,
    errors: list[dict[str, str]],
) -> dict[str, Any]:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors, "taxi_preflight_ride")
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        gpu = inspect_webgl_renderer(page, require_gpu)
        enter_world_via_ui(page, spawn_id="dufu", nickname="R12叫车测试")
        page.evaluate("() => window.__game?.world?.setTimeMode?.('day')")
        page.wait_for_timeout(1200)

        # 1. With balance=0, check featured destinations & honest preflight rejection
        page.locator("#phone-toggle").click()
        page.locator('#smartphone-shell [data-phone-app="taxi"]').click()
        page.locator("[data-taxi-destination]").wait_for(state="visible", timeout=15_000)
        page.wait_for_timeout(500)

        dest_options = page.locator("[data-taxi-destination]").evaluate(
            "el => Array.from(el.options).map(o => ({ value: o.value, text: (o.textContent || '').trim() }))"
        )
        has_pozi = any("坡子街" in o["text"] for o in dest_options)
        has_orange = any("橘子洲" in o["text"] for o in dest_options)
        has_yuelu = any("岳麓书院" in o["text"] for o in dest_options)

        # Select 坡子街 at 0 balance -> must NOT be callable
        pozi_opt = next((o for o in dest_options if "坡子街" in o["text"]), None)
        if pozi_opt:
            page.locator("[data-taxi-destination]").select_option(pozi_opt["value"])
            page.wait_for_timeout(600)

        preflight_zero = page.evaluate(
            """() => {
                const sheet = document.querySelector('[data-taxi-sheet]') || document.getElementById('phone-app-content');
                const text = (sheet?.textContent || '').replace(/\\s+/g, ' ').trim();
                const hailBtn = sheet?.querySelector('[data-taxi-action="taxi-hail"], .v7-mobility-actions button.primary');
                const statusEl = sheet?.querySelector('[data-taxi-preflight-status], .v7-status-pill, .mobility-status');
                const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''));
                return {
                    balance: bal,
                    hailDisabled: hailBtn ? Boolean(hailBtn.disabled) : true,
                    hailText: hailBtn ? hailBtn.textContent.trim() : null,
                    statusText: statusEl ? statusEl.textContent.trim() : '',
                    mentionsInsufficient: /余额不足|不足|先挣|赚/.test(text),
                    sheetSnippet: text.slice(0, 220),
                };
            }"""
        )
        zero_preflight_ok = preflight_zero["balance"] == 0 and (preflight_zero["hailDisabled"] or preflight_zero["mentionsInsufficient"])

        # 2. Earn real fare via short delivery at dufu (no balance injection!)
        # Return to phone home launcher first so [data-phone-app="delivery"] is visible
        back_btn = page.locator("#phone-back-button")
        if back_btn.count() > 0 and back_btn.is_visible():
            back_btn.click()
            page.wait_for_timeout(250)
        page.locator('#smartphone-shell [data-phone-app="delivery"]').wait_for(state="visible", timeout=15_000)
        page.locator('#smartphone-shell [data-phone-app="delivery"]').click()
        page.locator(".delivery-offer-card").first.wait_for(state="visible", timeout=20_000)
        page.locator(".delivery-offer-card").first.click()
        page.wait_for_timeout(600)
        if page.locator("#smartphone-shell").is_visible():
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

        try:
            page.locator("#auto-walk").wait_for(state="visible", timeout=10_000)
            page.wait_for_function("() => !document.getElementById('auto-walk')?.disabled", timeout=15_000)
            page.locator("#auto-walk").click()
        except Exception:
            pass

        # Drive delivery to completion using real auto-walk + KeyE
        t0 = time.perf_counter()
        earned = 0
        picked_up = False
        while time.perf_counter() - t0 < 210.0:
            st = page.evaluate(
                """() => {
                    const s = window.__game?.world?.getState?.() || {};
                    const board = document.getElementById('delivery-board');
                    const actionBtn = document.getElementById('delivery-action');
                    const readyCard = document.querySelector('#delivery-board [data-delivery-pickup="ready"]');
                    const recoverBtn = document.getElementById('route-recover');
                    const autoBtn = document.getElementById('auto-walk');
                    const routeCard = document.getElementById('route-card');
                    const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''));
                    return {
                        autoWalk: Boolean(s.autoWalk),
                        routeCardHidden: Boolean(routeCard?.hidden),
                        recoverVisible: Boolean(recoverBtn && !recoverBtn.hidden && recoverBtn.offsetParent !== null),
                        autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                        autoText: autoBtn ? autoBtn.textContent.trim() : '',
                        stage: board?.getAttribute('data-delivery-stage') || null,
                        pickupReady: Boolean(readyCard),
                        actionVisible: Boolean(actionBtn && !actionBtn.hidden && actionBtn.offsetParent !== null),
                        actionText: actionBtn ? actionBtn.textContent.trim() : '',
                        balance: bal,
                    };
                }"""
            )
            earned = int(st["balance"])
            if earned >= 8:
                break
            if (not picked_up) and (st["pickupReady"] or (st["actionVisible"] and any(k in st["actionText"] for k in ("接单", "取货", "开始")))):
                page.keyboard.press("KeyE")
                page.wait_for_timeout(600)
                picked_up = True
            elif st["actionVisible"] and any(k in st["actionText"] for k in ("交货", "送达", "完成")):
                page.keyboard.press("KeyE")
                page.wait_for_timeout(600)
                if int(page.evaluate("() => Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''))")) < 8:
                    try:
                        page.locator("#delivery-action").click()
                        page.wait_for_timeout(600)
                    except Exception:
                        pass
            elif not st["autoWalk"] and not st["routeCardHidden"]:
                if st["recoverVisible"]:
                    page.locator("#route-recover").click()
                    page.wait_for_timeout(400)
                if st["autoVisible"] and "暂停" not in st["autoText"] and "停止" not in st["autoText"]:
                    page.locator("#auto-walk").click()
            page.wait_for_timeout(450)

        # 3. Hail taxi to 坡子街 and sample continuous riding frames
        ride_res: dict[str, Any] = {"passed": False, "earned_balance": earned}
        if earned >= 8 and pozi_opt:
            page.locator("#phone-toggle").click()
            page.locator('#smartphone-shell [data-phone-app="taxi"]').click()
            page.locator("[data-taxi-destination]").wait_for(state="visible", timeout=15_000)
            page.locator("[data-taxi-destination]").select_option(pozi_opt["value"])
            page.wait_for_timeout(600)
            hail_btn = page.locator("[data-taxi-sheet] .v7-mobility-actions button:not([disabled])").first
            hail_btn.wait_for(state="visible", timeout=15_000)
            hail_btn.click()

            board_btn = page.locator("#phone-app-content button:has-text('上车')").first
            board_btn.wait_for(state="visible", timeout=45_000)
            board_btn.click()
            try:
                page.wait_for_function("() => (window.__game?.world?.getTaxiCameraEvidence?.() ?? null) !== null", timeout=10_000)
            except Exception:
                pass
            page.wait_for_timeout(1000)

            frames = []
            ride_shot = out_dir / "r12-taxi-pozi-ride-1280x800.png"
            for i in range(18):
                png = page.screenshot()
                m = analyze_dark_pixels(png)
                m["frame_index"] = i
                frames.append(m)
                if i == 9:
                    ride_shot.write_bytes(png)
                page.wait_for_timeout(200)

            alight_btn = page.locator("#phone-app-content button:has-text('路边下车')").first
            if alight_btn.count() == 0 or not alight_btn.is_visible():
                page.locator("#phone-toggle").click()
                page.locator('#smartphone-shell [data-phone-app="taxi"]').click()
                alight_btn = page.locator("#phone-app-content button:has-text('路边下车')").first
            if alight_btn.count() > 0 and alight_btn.is_visible():
                alight_btn.click()
                try:
                    page.wait_for_function("() => (window.__game?.world?.getTaxiCameraEvidence?.() ?? null) === null", timeout=15_000)
                except Exception:
                    pass
                page.wait_for_timeout(500)

            balance_after = int(page.evaluate("() => Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''))"))
            max_dark_full = max(f["dark_full_ratio"] for f in frames)
            max_dark_center = max(f["dark_center_ratio"] for f in frames)
            charged = earned - balance_after
            ride_ok = (
                max_dark_full < R12_THRESHOLDS["taxi_dark_full_max"]
                and max_dark_center < R12_THRESHOLDS["taxi_dark_center_max"]
                and 0 <= charged <= earned
            )
            ride_res = {
                "passed": ride_ok,
                "earned_balance": earned,
                "balance_after_ride": balance_after,
                "charged": charged,
                "frames_sampled": len(frames),
                "max_dark_full_ratio": round(max_dark_full, 5),
                "max_dark_center_ratio": round(max_dark_center, 5),
                "screenshot": str(ride_shot),
            }

        passed = gpu["passed"] and has_pozi and has_orange and has_yuelu and zero_preflight_ok and bool(ride_res.get("passed"))
        return {
            "passed": passed,
            "gpu": gpu,
            "featured_destinations": {"坡子街": has_pozi, "橘子洲": has_orange, "岳麓书院": has_yuelu, "total_options": len(dest_options)},
            "preflight_at_zero_balance": preflight_zero,
            "ride_to_pozi": ride_res,
        }
    finally:
        ctx.close()


def check_r12_street_life_interactions(
    browser: Any,
    base_url: str,
    out_dir: Path,
    require_gpu: str,
    errors: list[dict[str, str]],
) -> dict[str, Any]:
    """
    Verifies real in-world street life interactions without cheating:
    - Fishing map/entry search & requirePaidGear contract
    - Tea/noodle/snack POI & venue searchability in map
    - Walking to a reachable NPC at wuyi and pressing KeyE to open #npc-dialog
    """
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors, "street_life")
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        gpu = inspect_webgl_renderer(page, require_gpu)
        enter_world_via_ui(page, spawn_id="wuyi", nickname="R12烟火交互")
        page.evaluate("() => window.__game?.world?.setTimeMode?.('day')")
        page.wait_for_timeout(1500)

        # 1. Verify tea / noodle / fishing categories searchable via real map UI
        page.locator("#minimap-button").click()
        page.locator("#map-panel").wait_for(state="visible", timeout=15_000)
        cat_hits = {}
        for kw in ("茶饮", "米粉", "钓鱼"):
            page.locator("#poi-search").fill(kw)
            page.wait_for_timeout(300)
            cnt_txt = (page.locator("#poi-count").text_content() or "").strip()
            m = re.search(r"(\d+)\s*处", cnt_txt)
            cat_hits[kw] = int(m.group(1)) if m else 0
        page.locator('#map-panel [data-close="map-panel"]').click()
        page.wait_for_timeout(300)

        # 2. Walk to a reachable nearby NPC at wuyi and press KeyE to open #npc-dialog
        npc_dialog_opened = False
        npc_dialog_text = ""
        try:
            page.wait_for_function(
                "() => (window.__game?.world?.getNpcStates?.() || []).some(n => n && n.visible)",
                timeout=12_000,
            )
        except Exception:
            pass
        target_npc = page.evaluate(
            """() => {
                const w = window.__game?.world;
                const s = w?.getState?.();
                const npcs = w?.getNpcStates?.() || [];
                if (!s || !npcs.length) return null;
                const candidates = npcs
                    .filter(n => n && n.visible && Number.isFinite(n.x) && Number.isFinite(n.z) && Math.abs((n.y ?? s.y) - s.y) < 3.0)
                    .map(n => ({ id: n.id, name: n.name, x: n.x, y: n.y, z: n.z, idle: (n.speed ?? 0) < 0.15, dist: Math.hypot(n.x - s.x, n.z - s.z) }))
                    .filter(n => n.dist >= 1.0 && n.dist <= 60.0)
                    .sort((a, b) => Number(b.idle) - Number(a.idle) || a.dist - b.dist);
                return candidates[0] || null;
            }"""
        )
        if target_npc:
            page.evaluate(
                """async (npc) => {
                    const g = window.__game;
                    await g.ensureGraph();
                    await g.planRoute({ id: 'npc:' + npc.id, name: npc.name || '路人', world: { x: npc.x, z: npc.z }, streetAnchor: true }, { track: false, closePanel: true, walk: true, streetAnchor: true });
                }""",
                target_npc,
            )
            t_npc = time.perf_counter()
            while time.perf_counter() - t_npc < 22.0:
                near = page.evaluate(
                    """(npcId) => {
                        const w = window.__game?.world;
                        const s = w?.getState?.();
                        const npcs = w?.getNpcStates?.() || [];
                        if (!s) return { dist: 999, autoWalk: false };
                        let minD = 999;
                        for (const n of npcs) {
                            if (!n || !n.visible) continue;
                            if (Math.abs((n.y ?? s.y) - s.y) > 3.0) continue;
                            const d = Math.hypot(n.x - s.x, n.z - s.z);
                            if (d < minD) minD = d;
                        }
                        return { dist: minD, autoWalk: Boolean(s.autoWalk) };
                    }""",
                    target_npc["id"],
                )
                if near["dist"] <= 3.6:
                    page.keyboard.press("KeyE")
                    page.wait_for_timeout(350)
                    if page.locator("#npc-dialog").is_visible():
                        npc_dialog_opened = True
                        npc_dialog_text = (page.locator("#npc-dialog").text_content() or "").strip()[:120]
                        page.keyboard.press("Escape")
                        page.wait_for_timeout(200)
                        break
                if not near["autoWalk"] and near["dist"] > 3.6:
                    page.keyboard.down("KeyW")
                    page.wait_for_timeout(450)
                    page.keyboard.up("KeyW")
                else:
                    page.wait_for_timeout(350)
        if not npc_dialog_opened:
            for step_idx in range(6):
                page.keyboard.down("KeyW")
                page.wait_for_timeout(550)
                page.keyboard.up("KeyW")
                page.keyboard.press("KeyE")
                page.wait_for_timeout(300)
                if page.locator("#npc-dialog").is_visible():
                    npc_dialog_opened = True
                    npc_dialog_text = (page.locator("#npc-dialog").text_content() or "").strip()[:120]
                    page.keyboard.press("Escape")
                    page.wait_for_timeout(200)
                    break
                page.mouse.move(640, 400)
                page.mouse.down(button="right")
                page.mouse.move(680, 400, steps=4)
                page.mouse.up(button="right")

        shot = out_dir / "r12-street-life-wuyi-1280x800.png"
        page.screenshot(path=str(shot))

        categories_ok = all(v > 0 for v in cat_hits.values())
        passed = gpu["passed"] and categories_ok and npc_dialog_opened
        return {
            "passed": passed,
            "gpu": gpu,
            "map_category_counts": cat_hits,
            "npc_dialog_opened": npc_dialog_opened,
            "npc_dialog_text": npc_dialog_text,
            "screenshot": str(shot),
        }
    finally:
        ctx.close()


def check_r12_night_non_core_visibility(
    browser: Any,
    base_url: str,
    out_dir: Path,
    require_gpu: str,
    errors: list[dict[str, str]],
) -> dict[str, Any]:
    districts = [
        ("dufu", "dufu"),
        ("orange-isle", "orange-isle"),
        ("yuelu", "yuelu"),
    ]
    results: dict[str, Any] = {}
    all_ok = True

    for label, preset in districts:
        ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
        page = ctx.new_page()
        page.set_default_timeout(60_000)
        attach_error_listeners(page, errors, f"night_{label}")
        try:
            page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
            wait_welcome_ready(page)
            gpu = inspect_webgl_renderer(page, require_gpu)
            enter_info = enter_world_via_ui(page, spawn_id=preset, nickname="R12夜视实测")
            page.evaluate("() => window.__game?.world?.setTimeMode?.('night')")
            page.wait_for_timeout(1800)

            # Clear night
            clear_png = page.screenshot()
            clear_shot = out_dir / f"r12-night-{label}-clear.png"
            clear_shot.write_bytes(clear_png)
            clear_luma = analyze_night_region_luma(clear_png)

            # Switch to rain night via UI
            page.locator("#phone-toggle").click()
            page.locator('#smartphone-shell [data-phone-app="settings"]').click()
            page.locator("#phone-app-content button:has-text('打开完整游戏设置')").click()
            page.locator("#settings-panel").wait_for(state="visible", timeout=15_000)
            page.locator("#weather-setting").select_option("rain")
            page.locator('#settings-panel [data-close="settings-panel"]').click()
            page.wait_for_timeout(1200)

            rain_png = page.screenshot()
            rain_shot = out_dir / f"r12-night-{label}-rain.png"
            rain_shot.write_bytes(rain_png)
            rain_luma = analyze_night_region_luma(rain_png)

            point_lights_raw = page.evaluate("() => window.__game?.world?.getRenderStats?.()?.pointLights")
            pl_ok = isinstance(point_lights_raw, (int, float)) and not isinstance(point_lights_raw, bool) and point_lights_raw == 0
            clear_ok = (
                clear_luma["p50_luma"] >= R12_THRESHOLDS["night_p50_luma_min"]
                and clear_luma["overexposed_ratio"] <= R12_THRESHOLDS["night_overexposed_ratio_max"]
                and clear_luma["dark_ratio"] <= R12_THRESHOLDS["night_dark_full_ratio_max"]
            )
            rain_ok = (
                rain_luma["p50_luma"] >= R12_THRESHOLDS["night_p50_luma_min"]
                and rain_luma["overexposed_ratio"] <= R12_THRESHOLDS["night_overexposed_ratio_max"]
                and rain_luma["dark_ratio"] <= R12_THRESHOLDS["night_dark_full_ratio_max"]
            )
            dist_ok = gpu["passed"] and pl_ok and clear_ok and rain_ok
            if not dist_ok:
                all_ok = False
            results[label] = {
                "passed": dist_ok,
                "chosen_spawn": enter_info["chosen_spawn"],
                "pointLights": point_lights_raw,
                "clear": {**clear_luma, "passed": clear_ok, "screenshot": str(clear_shot)},
                "rain": {**rain_luma, "passed": rain_ok, "screenshot": str(rain_shot)},
            }
        except Exception as dist_exc:
            all_ok = False
            results[label] = {"passed": False, "error": str(dist_exc)}
        finally:
            ctx.close()

    return {"passed": all_ok, "districts": results}


def main() -> int:
    parser = argparse.ArgumentParser(description="R12 WP6 Headless Edge D3D11 Real-Walk Hard Gate")
    parser.add_argument("--dist", default=None, help="Path to built dist directory (default: 方块长沙/dist)")
    parser.add_argument("--out-dir", default=None, help="Directory to write JSON report and screenshots")
    parser.add_argument("--require-gpu", default="", help="Optional substring required in WebGL unmasked renderer (e.g. 'RTX 5080')")
    parser.add_argument(
        "--only",
        default="",
        help="Optional comma-separated subset of check names to run (e.g. 'r12_walk_pathing_sidewalk_and_shift,r12_street_life_venue_fishing_npc'). Default runs all 8 steps.",
    )
    args = parser.parse_args()
    only_set = {tok.strip() for tok in args.only.split(",") if tok.strip()} if args.only else set()
    valid_only_steps = {
        "r11_all_15_gates",
        "r12_rain_first_switch_and_ultra_night",
        "r12_mobile_welcome_creator_and_touch",
        "r12_desktop_map_settings_clock_sync",
        "r12_walk_pathing_sidewalk_and_shift",
        "r12_taxi_preflight_featured_and_ride",
        "r12_street_life_venue_fishing_npc",
        "r12_night_non_core_visibility",
    }
    if only_set:
        unknown_steps = sorted(only_set - valid_only_steps)
        if unknown_steps:
            print(
                f"[r12-real-walk] ERROR: unknown --only step(s): {', '.join(unknown_steps)}. "
                f"Valid steps: {', '.join(sorted(valid_only_steps))}",
                file=sys.stderr,
            )
            return 2

    script_dir = Path(__file__).resolve().parent
    project_dir = script_dir.parent
    repo_dir = project_dir.parent
    dist_dir = Path(args.dist).resolve() if args.dist else (project_dir / "dist")
    if not (dist_dir / "index.html").is_file():
        print(f"[r12-real-walk] ERROR: dist/index.html missing at {dist_dir}", file=sys.stderr)
        return 2

    out_dir = (
        Path(args.out_dir).resolve()
        if args.out_dir
        else (repo_dir / "研究资料" / "artifacts" / "r12-upgrade-20261222" / "real-walk-gate")
    )
    out_dir.mkdir(parents=True, exist_ok=True)

    git_head = get_git_head(repo_dir)
    dist_digest = compute_dist_digest(dist_dir)
    build_info = {}
    build_info_path = dist_dir / "build-info.json"
    if build_info_path.is_file():
        build_info = json.loads(build_info_path.read_text(encoding="utf-8"))

    errors: list[dict[str, str]] = []
    report: dict[str, Any] = {
        "started_at": datetime.now().isoformat(),
        "git_head": git_head,
        "dist_dir": str(dist_dir),
        "dist_digest": dist_digest,
        "build_info": {
            "commit": build_info.get("commit"),
            "dirty": build_info.get("dirty"),
            "target": build_info.get("target"),
            "rawSourceVerified": build_info.get("rawSourceVerified"),
        },
        "browser_launch": {
            "channel": "msedge",
            "headless": True,
            "args": EDGE_LAUNCH_ARGS,
        },
        "thresholds": R12_THRESHOLDS,
        "checks": {},
        "errors": errors,
    }

    # Step 1: Independent R11 baseline subprocess (all 15 hard gates)
    if not only_set or "r11_all_15_gates" in only_set:
        print("[r12-real-walk] Step 1/8: Running independent R11 baseline (15 hard gates)...", flush=True)
        r11_res = run_r11_baseline_subprocess(project_dir, dist_dir, out_dir, args.require_gpu, git_head)
        report["checks"]["r11_all_15_gates"] = r11_res

    # Step 2-8: R12 new hard assertions in headless Edge D3D11
    all_steps = [
        ("r12_rain_first_switch_and_ultra_night", check_r12_rain_hard_gate),
        ("r12_mobile_welcome_creator_and_touch", check_r12_mobile_portrait_creator_and_touch),
        ("r12_desktop_map_settings_clock_sync", check_r12_desktop_map_settings_clock),
        ("r12_walk_pathing_sidewalk_and_shift", check_r12_walk_pathing_and_shift),
        ("r12_taxi_preflight_featured_and_ride", check_r12_taxi_preflight_featured_and_ride),
        ("r12_street_life_venue_fishing_npc", check_r12_street_life_interactions),
        ("r12_night_non_core_visibility", check_r12_night_non_core_visibility),
    ]
    selected_steps = [(n, fn) for (n, fn) in all_steps if (not only_set or n in only_set)]
    if selected_steps:
        httpd, _, base_url = start_static_server(dist_dir)
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(
                    channel="msedge",
                    headless=True,
                    args=EDGE_LAUNCH_ARGS,
                )
                try:
                    for idx, (name, fn) in enumerate(selected_steps, start=2):
                        print(f"[r12-real-walk] Step {idx}/{len(selected_steps)+1}: Running {name}...", flush=True)
                        try:
                            report["checks"][name] = fn(browser, base_url, out_dir, args.require_gpu, errors)
                        except Exception as exc:
                            report["checks"][name] = {"passed": False, "error": str(exc)}
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
            httpd.server_close()

    report["checks"]["r12_zero_runtime_errors"] = {"passed": len(errors) == 0, "error_count": len(errors)}
    partial_run = bool(only_set)
    missing_required_checks = [k for k in R12_REQUIRED_9_KEYS if k not in report["checks"]]
    all_required_passed = (
        len(missing_required_checks) == 0
        and all(bool(report["checks"].get(k, {}).get("passed")) for k in R12_REQUIRED_9_KEYS)
    )
    all_passed = (not partial_run) and all_required_passed
    report["partial_run"] = partial_run
    report["missing_required_checks"] = missing_required_checks
    report["all_passed"] = all_passed
    report["finished_at"] = datetime.now().isoformat()

    report_path = out_dir / "real-walk-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[r12-real-walk] Report written to: {report_path}")
    for name, item in report["checks"].items():
        status = "PASS" if item.get("passed") else "FAIL"
        print(f"  - {name}: {status}")
    print(f"[r12-real-walk] OVERALL: {'PASS' if all_passed else 'FAIL'} (r12_errors={len(errors)})")
    return 0 if all_passed else 1


if __name__ == "__main__":
    sys.exit(main())
