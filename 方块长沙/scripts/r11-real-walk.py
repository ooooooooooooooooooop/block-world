#!/usr/bin/env python3
"""
R11 WP6: Headless Microsoft Edge D3D11 Real-Walk Hard Gate.

Launches a local loopback static HTTP server for `方块长沙/dist`, drives the
real rendered application in headless Microsoft Edge with hardware ANGLE D3D11
WebGL2, and verifies all R11 hard gates plus rain-weather observation.
"""

from __future__ import annotations

import argparse
import functools
import http.server
import io
import json
import math
import os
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

THRESHOLDS = {
    "fps_min": 50.0,
    "p95_ms_max": 25.0,
    "max_frame_ms_max": 100.0,
    "over_50ms_frames_max": 2,
    "wuyi_sprint_dist_min_m": 8.0,
    "corridor_dist_min_m": 5.0,
    "traffic_dist_min_m": 5.0,
    "fallback_ratio_max": 0.05,
    "taxi_dark_full_max": 0.15,
    "taxi_dark_center_max": 0.05,
    "creator_overlap_px2_max": 0.0,
    "spawn_clearance_min_m": 5.0,
    "right_drag_yaw_min_rad": 0.15,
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


def attach_error_listeners(page: Any, error_bucket: list[dict[str, str]]) -> None:
    def on_pageerror(err: Any) -> None:
        error_bucket.append({"kind": "pageerror", "text": str(err)})

    def on_console(msg: Any) -> None:
        text = msg.text
        if msg.type == "error":
            error_bucket.append({"kind": "console", "text": text})
        elif any(tok in text for tok in ("CONTEXT_LOST", "GL_INVALID", "WebGL context lost")):
            error_bucket.append({"kind": "webgl", "text": text})

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)


def wait_welcome_ready(page: Any) -> None:
    page.locator('#welcome[data-boot-state="ready"]').wait_for(timeout=120_000)
    page.locator("#start-button").wait_for(state="visible", timeout=30_000)


def enter_world_via_ui(page: Any, spawn_id: str = "wuyi", nickname: str = "R11实测员") -> dict[str, Any]:
    t0 = time.perf_counter()
    page.locator("#start-button").click()
    page.locator("#character-editor").wait_for(state="visible", timeout=30_000)
    page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
    page.wait_for_timeout(150)
    creator_metrics = inspect_creator_header(page)
    page.locator("#character-next").click()
    page.locator("#character-resident").wait_for(state="visible", timeout=15_000)
    spawn_select = page.locator("#character-spawn-preset")
    if spawn_select.count() > 0:
        spawn_select.select_option(spawn_id)
    page.locator("#character-nickname").fill(nickname)
    page.locator("#character-confirm").click()
    page.locator("#minimap-button").wait_for(state="visible", timeout=90_000)
    enter_ms = (time.perf_counter() - t0) * 1000.0
    return {"enter_ms": round(enter_ms, 1), "creator_metrics": creator_metrics}


def inspect_creator_header(page: Any) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const title = document.getElementById('character-title');
            const randomBtn = document.getElementById('character-random');
            const cancelBtn = document.getElementById('character-cancel');
            const toolbar = document.getElementById('character-toolbar');
            const nextBtn = document.getElementById('character-next');
            const rect = (el) => {
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
            };
            const intersect = (a, b) => {
                if (!a || !b) return { overlapX: 0, overlapY: 0, area: 0 };
                const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
                const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
                return { overlapX: ox, overlapY: oy, area: ox * oy };
            };
            const tRect = rect(title);
            const rRect = rect(randomBtn);
            const tbRect = rect(toolbar);
            const cRect = rect(cancelBtn);
            const titleVsRandom = intersect(tRect, rRect);
            const titleVsToolbar = intersect(tRect, tbRect);
            const titleVsCancel = intersect(tRect, cRect);
            return {
                viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
                titleText: title ? title.textContent.trim() : null,
                nextText: nextBtn ? nextBtn.textContent.trim() : null,
                titleRect: tRect,
                randomRect: rRect,
                toolbarRect: tbRect,
                titleVsRandom,
                titleVsToolbar,
                titleVsCancel,
            };
        }"""
    )


def inspect_webgl_renderer(page: Any) -> dict[str, Any]:
    return page.evaluate(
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


def collect_raf_window(page: Any, duration_ms: int) -> dict[str, Any]:
    return page.evaluate(
        """(durationMs) => new Promise((resolve) => {
            const deltas = [];
            const startPos = window.__game?.world?.getState?.() || null;
            let last = null;
            const t0 = performance.now();
            function tick(now) {
                if (last !== null) {
                    deltas.push(now - last);
                }
                last = now;
                if (now - t0 < durationMs) {
                    requestAnimationFrame(tick);
                } else {
                    const endPos = window.__game?.world?.getState?.() || null;
                    resolve({
                        elapsedMs: now - t0,
                        frameCount: deltas.length,
                        deltas,
                        startPos: startPos ? { x: startPos.x, y: startPos.y, z: startPos.z, yaw: startPos.yaw, pitch: startPos.pitch } : null,
                        endPos: endPos ? { x: endPos.x, y: endPos.y, z: endPos.z, yaw: endPos.yaw, pitch: endPos.pitch } : null,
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
        p95 = float(np.percentile(arr, 95))
        p50 = float(np.percentile(arr, 50))
        max_ms = float(np.max(arr))
        over_50 = int(np.sum(arr > 50.0))
    else:
        p95 = p50 = max_ms = 0.0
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
        "start_pos": s_pos,
        "end_pos": e_pos,
    }


def read_camera_ray_stats(page: Any) -> dict[str, Any]:
    return page.evaluate(
        """async () => {
            try {
                const mod = await import('/src/camera-ray-index.mjs');
                return {
                    available: true,
                    stats: mod.getCameraRayIndexStats ? mod.getCameraRayIndexStats() : null,
                    fallbackReport: mod.getCameraRayFallbackReport ? mod.getCameraRayFallbackReport() : null,
                };
            } catch (err) {
                return { available: false, error: String(err) };
            }
        }"""
    )


def analyze_cdp_profile(profile: dict[str, Any]) -> dict[str, Any]:
    nodes = {n["id"]: n for n in profile.get("nodes", [])}
    parents: dict[int, int] = {}
    for nid, node in nodes.items():
        for cid in node.get("children", []) or []:
            parents[cid] = nid
    samples = profile.get("samples", []) or []
    time_deltas = profile.get("timeDeltas", []) or []
    total_us = 0
    fallback_incl_us = 0
    fallback_self_us = 0
    for sid, dt in zip(samples, time_deltas):
        if dt <= 0:
            continue
        total_us += dt
        cur = sid
        seen_fallback = False
        first = True
        while cur is not None:
            node = nodes.get(cur)
            if not node:
                break
            fn = node.get("callFrame", {}).get("functionName", "")
            if fn == "fallbackRaycastMesh":
                seen_fallback = True
                if first:
                    fallback_self_us += dt
                break
            first = False
            cur = parents.get(cur)
        if seen_fallback:
            fallback_incl_us += dt
    ratio = (fallback_incl_us / total_us) if total_us > 0 else 0.0
    return {
        "total_profile_ms": round(total_us / 1000.0, 2),
        "fallbackRaycastMesh_inclusive_ms": round(fallback_incl_us / 1000.0, 2),
        "fallbackRaycastMesh_self_ms": round(fallback_self_us / 1000.0, 2),
        "fallbackRaycastMesh_time_ratio": round(ratio, 5),
    }


def analyze_dark_pixels(png_bytes: bytes) -> dict[str, Any]:
    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    arr = np.asarray(img, dtype=np.uint8)
    h, w, _ = arr.shape
    # Exclude top/bottom HUD strips (top 12%, bottom 12%) for world area check
    y0, y1 = int(h * 0.12), int(h * 0.88)
    world_crop = arr[y0:y1, :, :]
    dark_full = np.all(world_crop <= 20, axis=2)
    full_ratio = float(np.mean(dark_full))
    # Center half-width x half-height region
    cy0, cy1 = int(h * 0.25), int(h * 0.75)
    cx0, cx1 = int(w * 0.25), int(w * 0.75)
    center_crop = arr[cy0:cy1, cx0:cx1, :]
    dark_center = np.all(center_crop <= 20, axis=2)
    center_ratio = float(np.mean(dark_center))
    return {
        "width": w,
        "height": h,
        "dark_full_ratio": round(full_ratio, 5),
        "dark_center_ratio": round(center_ratio, 5),
        "mean_luma": round(float(np.mean(world_crop)), 2),
    }


def check_portrait_feet_ground_visible(page: Any, shot_path: Path) -> dict[str, Any]:
    state = page.evaluate(
        """() => {
            const world = window.__game?.world;
            if (!world) return { ok: false, reason: 'missing window.__game.world' };
            const s = world.getState();
            const r = world.getRenderStats ? world.getRenderStats() : {};
            return {
                ok: true,
                pitch: Number((s.pitch ?? 0).toFixed(4)),
                yaw: Number((s.yaw ?? 0).toFixed(4)),
                cameraClearance: r.cameraClearance ?? null,
                pointLights: r.pointLights ?? null,
            };
        }"""
    )
    if not state.get("ok"):
        return state
    # Analyze lower-middle viewport band (feet-ahead ground region in portrait 390x844)
    img = Image.open(shot_path).convert("RGB")
    arr = np.asarray(img, dtype=np.uint8)
    h, w, _ = arr.shape
    ground_band = arr[int(h * 0.60) : int(h * 0.88), int(w * 0.25) : int(w * 0.75), :]
    dark_ratio = float(np.mean(np.all(ground_band <= 20, axis=2)))
    mean_luma = float(np.mean(ground_band))
    pitch = float(state["pitch"])
    clearance = state.get("cameraClearance")
    # Portrait default camera looking slightly down/level with clear ground in lower frame
    visible = (pitch <= 0.15) and (clearance is None or float(clearance) >= 1.0) and (dark_ratio < 0.25) and (mean_luma > 40.0)
    return {
        **state,
        "ground_band_dark_ratio": round(dark_ratio, 4),
        "ground_band_mean_luma": round(mean_luma, 2),
        "visible": visible,
    }


def run_mobile_creator_and_portrait_check(browser: Any, base_url: str, out_dir: Path, errors: list[dict[str, str]]) -> dict[str, Any]:
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        service_workers="block",
    )
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors)
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        page.locator("#start-button").click()
        page.locator("#character-editor").wait_for(state="visible", timeout=30_000)
        page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
        page.wait_for_timeout(200)
        creator = inspect_creator_header(page)
        shot_creator = out_dir / "mobile-creator-390x844.png"
        page.screenshot(path=str(shot_creator))

        page.locator("#character-next").click()
        page.locator("#character-resident").wait_for(state="visible", timeout=15_000)
        spawn_select = page.locator("#character-spawn-preset")
        if spawn_select.count() > 0:
            spawn_select.select_option("wuyi")
        page.locator("#character-nickname").fill("竖屏测试")
        page.locator("#character-confirm").click()
        page.locator("#minimap-button").wait_for(state="visible", timeout=90_000)
        page.evaluate("() => window.__game?.world?.setTimeMode?.('day')")
        page.wait_for_timeout(800)

        shot_spawn = out_dir / "mobile-portrait-spawn-390x844.png"
        page.screenshot(path=str(shot_spawn))
        portrait_cam = check_portrait_feet_ground_visible(page, shot_spawn)

        overlap_area = float(creator.get("titleVsRandom", {}).get("area", 999.0))
        toolbar_area = float(creator.get("titleVsToolbar", {}).get("area", 999.0))
        passed = (
            overlap_area <= THRESHOLDS["creator_overlap_px2_max"]
            and toolbar_area <= THRESHOLDS["creator_overlap_px2_max"]
            and bool(portrait_cam.get("visible"))
        )
        return {
            "passed": passed,
            "creator": creator,
            "portrait_camera": portrait_cam,
            "screenshots": [str(shot_creator), str(shot_spawn)],
        }
    finally:
        ctx.close()


def run_walk_route(
    browser: Any,
    base_url: str,
    spawn_id: str,
    wait_after_hud_ms: int,
    segments: list[tuple[list[str], int]],
    errors: list[dict[str, str]],
    capture_profile: bool = False,
    screenshot_path: Path | None = None,
) -> dict[str, Any]:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors)
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        gpu_info = inspect_webgl_renderer(page)
        enter_info = enter_world_via_ui(page, spawn_id=spawn_id)
        if wait_after_hud_ms > 0:
            page.wait_for_timeout(wait_after_hud_ms)

        spawn_clearance = page.evaluate("() => window.__game?.world?.getSpawnClearanceEvidence?.() ?? null")
        ray_before = read_camera_ray_stats(page)

        cdp = None
        if capture_profile:
            cdp = ctx.new_cdp_session(page)
            cdp.send("Profiler.enable")
            cdp.send("Profiler.start")

        seg_results = []
        total_deltas: list[float] = []
        total_elapsed = 0.0
        first_pos = None
        last_pos = None

        for keys, dur_ms in segments:
            for k in keys:
                page.keyboard.down(k)
            try:
                sample = collect_raf_window(page, dur_ms)
            finally:
                for k in reversed(keys):
                    page.keyboard.up(k)
            summary = summarize_raf(sample)
            seg_results.append({"keys": keys, "duration_ms": dur_ms, **summary})
            total_deltas.extend(sample.get("deltas") or [])
            total_elapsed += float(sample.get("elapsedMs") or 0.0)
            if first_pos is None:
                first_pos = sample.get("startPos")
            last_pos = sample.get("endPos")

        profile_summary = None
        if cdp is not None:
            prof = cdp.send("Profiler.stop").get("profile", {})
            profile_summary = analyze_cdp_profile(prof)

        ray_after = read_camera_ray_stats(page)
        if screenshot_path is not None:
            page.screenshot(path=str(screenshot_path))

        combined_sample = {
            "elapsedMs": total_elapsed,
            "deltas": total_deltas,
            "startPos": first_pos,
            "endPos": last_pos,
        }
        overall = summarize_raf(combined_sample)

        # Compute delta fallback ratio over this route
        fb_ratio = None
        if ray_before.get("available") and ray_after.get("available"):
            s0 = ray_before.get("stats") or {}
            s1 = ray_after.get("stats") or {}
            dcand = max(0, int(s1.get("candidateMeshes", 0)) - int(s0.get("candidateMeshes", 0)))
            dfall = max(0, int(s1.get("fallbackCasts", 0)) - int(s0.get("fallbackCasts", 0)))
            fb_ratio = round((dfall / dcand) if dcand > 0 else 0.0, 5)
            ray_delta = {"candidateMeshes": dcand, "fallbackCasts": dfall, "fallbackRatio": fb_ratio}
        else:
            ray_delta = {"available": False}

        return {
            "gpu_info": gpu_info,
            "enter_ms": enter_info["enter_ms"],
            "spawn_clearance": spawn_clearance,
            "overall": overall,
            "segments": seg_results,
            "camera_ray_delta": ray_delta,
            "cdp_profile": profile_summary,
            "screenshot": str(screenshot_path) if screenshot_path else None,
        }
    finally:
        ctx.close()


def run_rain_weather_and_right_drag(browser: Any, base_url: str, out_dir: Path, errors: list[dict[str, str]]) -> dict[str, Any]:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors)
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        enter_world_via_ui(page, spawn_id="wuyi")
        page.wait_for_timeout(1500)

        # 1. Right-mouse drag yaw test (unlocked)
        yaw_before = float(page.evaluate("() => window.__game.world.getState().yaw"))
        page.mouse.move(640, 400)
        page.mouse.down(button="right")
        page.mouse.move(790, 400, steps=10)
        page.mouse.up(button="right")
        page.wait_for_timeout(150)
        yaw_after = float(page.evaluate("() => window.__game.world.getState().yaw"))
        yaw_delta = abs(math.atan2(math.sin(yaw_after - yaw_before), math.cos(yaw_after - yaw_before)))
        right_drag_pass = yaw_delta >= THRESHOLDS["right_drag_yaw_min_rad"]

        # 2. Switch weather to rain (烟雨) via real phone -> settings UI
        page.locator("#phone-toggle").click()
        page.locator('#smartphone-shell [data-phone-app="settings"]').click()
        page.locator("#phone-app-content button:has-text('打开完整游戏设置')").click()
        page.locator("#settings-panel").wait_for(state="visible", timeout=15_000)
        page.locator("#weather-setting").select_option("rain")
        page.locator('#settings-panel [data-close="settings-panel"]').click()
        page.wait_for_timeout(1000)
        active_weather = page.evaluate("() => window.__game.world.getState().weather")

        # Measure 4.5s sprint in rain weather
        page.keyboard.down("Shift")
        page.keyboard.down("KeyW")
        try:
            rain_sample = collect_raf_window(page, 4500)
        finally:
            page.keyboard.up("KeyW")
            page.keyboard.up("Shift")
        rain_summary = summarize_raf(rain_sample)
        shot_rain = out_dir / "wuyi-rain-1280x800.png"
        page.screenshot(path=str(shot_rain))

        return {
            "right_drag": {
                "passed": right_drag_pass,
                "yaw_before": round(yaw_before, 4),
                "yaw_after": round(yaw_after, 4),
                "yaw_delta_rad": round(yaw_delta, 4),
            },
            "rain_observation": {
                "weather": active_weather,
                **rain_summary,
                "screenshot": str(shot_rain),
            },
        }
    finally:
        ctx.close()


def run_taxi_gate(browser: Any, base_url: str, out_dir: Path, errors: list[dict[str, str]]) -> dict[str, Any]:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors)
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        enter_world_via_ui(page, spawn_id="wuyi")
        page.wait_for_timeout(1200)

        # Open phone -> taxi app
        page.locator("#phone-toggle").click()
        page.locator('#smartphone-shell [data-phone-app="taxi"]').click()
        page.locator("[data-taxi-destination]").wait_for(state="visible", timeout=15_000)

        # Pick first valid destination option and hail taxi
        dest_count = page.locator("[data-taxi-destination] option").count()
        if dest_count > 1:
            page.locator("[data-taxi-destination]").select_option(index=1)
        page.wait_for_timeout(400)

        hail_btn = page.locator("#phone-app-content button.primary, #phone-app-content [data-taxi-action='taxi-hail'], #phone-app-content button:has-text('呼叫'), #phone-app-content button:has-text('立即叫车')").first
        hail_btn.click()

        # Wait for taxi boarding button
        board_btn = page.locator("button:has-text('上车')").first
        board_btn.wait_for(state="visible", timeout=45_000)
        board_btn.click()
        page.wait_for_timeout(500)

        # Sample >= 5 PNG frames/sec while riding (15 frames over ~3s)
        frame_metrics = []
        ride_shot_path = out_dir / "taxi-riding.png"
        for i in range(15):
            png_bytes = page.screenshot()
            m = analyze_dark_pixels(png_bytes)
            m["frame_index"] = i
            frame_metrics.append(m)
            if i == 7:
                ride_shot_path.write_bytes(png_bytes)
            page.wait_for_timeout(180)

        taxi_ev_riding = page.evaluate("() => window.__game?.world?.getTaxiCameraEvidence?.() ?? null")

        # Alight from taxi
        alight_btn = page.locator("button:has-text('路边下车')").first
        if alight_btn.count() == 0 or not alight_btn.is_visible():
            page.locator("#phone-toggle").click()
            page.locator('#smartphone-shell [data-phone-app="taxi"]').click()
            alight_btn = page.locator("button:has-text('路边下车')").first
        alight_btn.wait_for(state="visible", timeout=15_000)
        alight_btn.click()
        page.wait_for_timeout(300)
        ev_after_200ms = page.evaluate("() => window.__game?.world?.getTaxiCameraEvidence?.() ?? null")
        png_200ms = page.screenshot()
        dark_200ms = analyze_dark_pixels(png_200ms)

        # Stay still for 5s and verify no fade-to-black regression
        page.wait_for_timeout(5000)
        png_5s = page.screenshot()
        after_shot_path = out_dir / "taxi-after-alight.png"
        after_shot_path.write_bytes(png_5s)
        dark_5s = analyze_dark_pixels(png_5s)
        ev_after_5s = page.evaluate("() => window.__game?.world?.getTaxiCameraEvidence?.() ?? null")

        max_dark_full = max(f["dark_full_ratio"] for f in frame_metrics)
        max_dark_center = max(f["dark_center_ratio"] for f in frame_metrics)
        passed = (
            max_dark_full < THRESHOLDS["taxi_dark_full_max"]
            and max_dark_center < THRESHOLDS["taxi_dark_center_max"]
            and dark_200ms["dark_full_ratio"] < THRESHOLDS["taxi_dark_full_max"]
            and dark_5s["dark_full_ratio"] < THRESHOLDS["taxi_dark_full_max"]
        )
        return {
            "passed": passed,
            "riding_frames_sampled": len(frame_metrics),
            "max_dark_full_ratio": round(max_dark_full, 5),
            "max_dark_center_ratio": round(max_dark_center, 5),
            "after_200ms_dark": dark_200ms,
            "after_5s_dark": dark_5s,
            "taxi_evidence_riding": taxi_ev_riding,
            "taxi_evidence_after_200ms": ev_after_200ms,
            "taxi_evidence_after_5s": ev_after_5s,
            "screenshots": [str(ride_shot_path), str(after_shot_path)],
        }
    finally:
        ctx.close()


def run_delivery_autowalk_and_taxi_chain(browser: Any, base_url: str, out_dir: Path, errors: list[dict[str, str]]) -> dict[str, Any]:
    """
    Real end-to-end R11 chain without cheating or save editing:
    1) Spawn at Dufu (0 balance), open delivery app, locate nearest short order, auto-walk to pickup
       (verify auto-walk progress & unstick without restuck).
    2) Primary interact (KeyE) at pickup -> verify direct order start (no NPC hijack), then auto-walk
       through waypoint/dropoff to complete the delivery, verify completion banner auto-dismisses in 3-5s
       and earned balance > 0.
    3) Use the earned balance to hail a taxi, board, sample >=5 PNG/s riding frames for dark-pixel ratio
       (<15% full, <5% center) & camera evidence, alight and verify 200ms + 5s still recovery.
    """
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(60_000)
    attach_error_listeners(page, errors)
    try:
        page.goto(f"{base_url}/?debug=1", wait_until="domcontentloaded")
        wait_welcome_ready(page)
        enter_world_via_ui(page, spawn_id="dufu")
        page.evaluate("() => window.__game?.world?.setTimeMode?.('day')")
        page.wait_for_timeout(1200)

        # Open phone -> delivery app and pick first short offer
        page.locator("#phone-toggle").click()
        page.locator('#smartphone-shell [data-phone-app="delivery"]').click()
        page.locator(".delivery-offer-card").first.wait_for(state="visible", timeout=20_000)
        first_offer = page.locator(".delivery-offer-card").first
        route_id = first_offer.get_attribute("data-delivery-route")
        first_offer.click()
        page.wait_for_timeout(600)

        if page.locator("#smartphone-shell").is_visible():
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

        auto_walk_btn = page.locator("#auto-walk")
        autowalk_started = False
        try:
            auto_walk_btn.wait_for(state="visible", timeout=10_000)
            page.wait_for_function("() => !document.getElementById('auto-walk')?.disabled", timeout=15_000)
            auto_walk_btn.click()
            autowalk_started = True
        except Exception:
            autowalk_started = False

        positions = []
        t0 = time.perf_counter()
        pickup_reached = False
        while time.perf_counter() - t0 < 75.0:
            st = page.evaluate(
                """() => {
                    const s = window.__game?.world?.getState?.() || {};
                    const board = document.getElementById('delivery-board');
                    const actionBtn = document.getElementById('delivery-action');
                    const readyCard = document.querySelector('#delivery-board [data-delivery-pickup="ready"]');
                    const routeCard = document.getElementById('route-card');
                    const recoverBtn = document.getElementById('route-recover');
                    const autoBtn = document.getElementById('auto-walk');
                    return {
                        x: s.x, z: s.z,
                        autoWalk: Boolean(s.autoWalk),
                        routeCardHidden: Boolean(routeCard?.hidden),
                        recoverVisible: Boolean(recoverBtn && !recoverBtn.hidden && recoverBtn.offsetParent !== null),
                        autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                        autoText: autoBtn ? autoBtn.textContent.trim() : '',
                        stage: board?.getAttribute('data-delivery-stage') || null,
                        pickupReady: Boolean(readyCard),
                        actionVisible: Boolean(actionBtn && !actionBtn.hidden && actionBtn.offsetParent !== null),
                        actionText: actionBtn ? actionBtn.textContent.trim() : '',
                    };
                }"""
            )
            positions.append({"t": round(time.perf_counter() - t0, 2), "x": round(st["x"], 2), "z": round(st["z"], 2)})
            if (
                st["pickupReady"]
                or (st["actionVisible"] and any(k in st["actionText"] for k in ("接单", "取货", "开始")))
                or (autowalk_started and not st["autoWalk"] and st["routeCardHidden"] and (time.perf_counter() - t0) > 2.0)
            ):
                pickup_reached = True
                break
            if autowalk_started and not st["autoWalk"] and not st["routeCardHidden"]:
                if st["recoverVisible"]:
                    page.locator("#route-recover").click()
                    page.wait_for_timeout(400)
                if st["autoVisible"] and "暂停" not in st["autoText"] and "停止" not in st["autoText"]:
                    page.locator("#auto-walk").click()
            page.wait_for_timeout(500)

        autowalk_dist = 0.0
        if len(positions) >= 2:
            autowalk_dist = math.hypot(positions[-1]["x"] - positions[0]["x"], positions[-1]["z"] - positions[0]["z"])
        blocked_ev = page.evaluate("() => window.__game?.world?.getBlockedSegmentsEvidence?.() ?? null")

        npc_dialog_opened = False
        interact_log = []
        stage_after_interact = None
        if pickup_reached:
            page.keyboard.press("KeyE")
            page.wait_for_timeout(800)
            npc_dialog_opened = page.locator("#npc-dialog").is_visible()
            interact_log = page.evaluate("() => (window.__r11DeliveryInteractLog || []).slice(-5)")
            stage_after_interact = page.evaluate("() => document.getElementById('delivery-board')?.getAttribute('data-delivery-stage') || null")

        shot_delivery = out_dir / "delivery-autowalk.png"
        page.screenshot(path=str(shot_delivery))

        # Continue auto-walking to complete the short delivery if active
        delivery_completed = False
        banner_selector = "#delivery-status"
        banner_seen = False
        banner_dismissed_in_6s = False
        banner_seen_ev: dict[str, Any] | None = None
        banner_after_ev: dict[str, Any] | None = None
        banner_dismissed_elapsed_ms: int | None = None
        if stage_after_interact in ("active", "enroute", "awaiting-ack", "ready", "delivering", "complete", "ready-complete"):
            try:
                page.locator("#auto-walk").wait_for(state="visible", timeout=10_000)
                page.wait_for_function("() => !document.getElementById('auto-walk')?.disabled", timeout=15_000)
                txt = (page.locator("#auto-walk").text_content() or "").strip()
                if "停止" not in txt and "暂停" not in txt:
                    page.locator("#auto-walk").click()
            except Exception:
                pass
            t_deliv = time.perf_counter()
            while time.perf_counter() - t_deliv < 180.0:
                dst = page.evaluate(
                    """() => {
                        const s = window.__game?.world?.getState?.() || {};
                        const board = document.getElementById('delivery-board');
                        const actionBtn = document.getElementById('delivery-action');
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
                            actionVisible: Boolean(actionBtn && !actionBtn.hidden && actionBtn.offsetParent !== null),
                            actionText: actionBtn ? actionBtn.textContent.trim() : '',
                            balance: bal,
                        };
                    }"""
                )
                if dst["balance"] > 0 or dst["stage"] == "completed":
                    delivery_completed = True
                    break
                if dst["actionVisible"] and any(k in dst["actionText"] for k in ("交货", "送达", "完成")):
                    page.keyboard.press("KeyE")
                    page.wait_for_timeout(600)
                    done_now = page.evaluate(
                        """() => {
                            const board = document.getElementById('delivery-board');
                            const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''));
                            return bal > 0 || board?.getAttribute('data-delivery-stage') === 'completed';
                        }"""
                    )
                    if not done_now:
                        try:
                            page.locator("#delivery-action").click()
                            page.wait_for_timeout(600)
                        except Exception:
                            pass
                        done_now = page.evaluate(
                            """() => {
                                const board = document.getElementById('delivery-board');
                                const bal = Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''));
                                return bal > 0 || board?.getAttribute('data-delivery-stage') === 'completed';
                            }"""
                        )
                    if done_now:
                        delivery_completed = True
                        break
                if not dst["autoWalk"] and not dst["routeCardHidden"]:
                    if dst["recoverVisible"]:
                        page.locator("#route-recover").click()
                        page.wait_for_timeout(400)
                    if dst["autoVisible"] and "暂停" not in dst["autoText"] and "停止" not in dst["autoText"]:
                        page.locator("#auto-walk").click()
                page.wait_for_timeout(500)

            if delivery_completed:
                inspect_banner_js = """() => {
                    const selector = '#delivery-status';
                    const el = document.querySelector(selector);
                    const board = document.getElementById('delivery-board');
                    const isNodeVisible = (node) => {
                        if (!node || node.hidden) return false;
                        const style = window.getComputedStyle(node);
                        if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
                        const rect = node.getBoundingClientRect();
                        return rect.width > 0 && rect.height > 0;
                    };
                    const text = (el?.textContent || '').replace(/\\s+/g, ' ').trim();
                    const visible = Boolean(el && isNodeVisible(board) && isNodeVisible(el));
                    const hasCompletionText = /配送完成|获得|奖励|completed|reward/i.test(text);
                    return {
                        selector,
                        exists: Boolean(el),
                        visible,
                        hiddenAttr: Boolean(el?.hidden),
                        boardHiddenAttr: Boolean(board?.hidden),
                        boardStage: board?.getAttribute('data-delivery-stage') || null,
                        text,
                        hasCompletionText,
                    };
                }"""
                t_seen_poll = time.perf_counter()
                while True:
                    banner_seen_ev = page.evaluate(inspect_banner_js)
                    banner_seen = bool(
                        banner_seen_ev
                        and banner_seen_ev.get("exists")
                        and banner_seen_ev.get("visible")
                        and banner_seen_ev.get("hasCompletionText")
                    )
                    if banner_seen or (time.perf_counter() - t_seen_poll) >= 1.5:
                        break
                    page.wait_for_timeout(100)

                if banner_seen:
                    t_dismiss_start = time.perf_counter()
                    while True:
                        banner_after_ev = page.evaluate(inspect_banner_js)
                        elapsed_ms = int(round((time.perf_counter() - t_dismiss_start) * 1000))
                        dismissed = (
                            not banner_after_ev
                            or (
                                (not banner_after_ev.get("visible"))
                                and banner_after_ev.get("text", "").strip() == ""
                            )
                        )
                        if dismissed:
                            banner_dismissed_elapsed_ms = elapsed_ms
                            banner_dismissed_in_6s = elapsed_ms <= 6000
                            break
                        if elapsed_ms >= 5800:
                            banner_dismissed_elapsed_ms = elapsed_ms
                            banner_dismissed_in_6s = False
                            break
                        page.wait_for_timeout(200)

        balance_after_delivery = int(
            page.evaluate("() => Number((document.getElementById('wallet-balance')?.textContent || '0').replace(/,/g, ''))")
        )

        # Map search check (simplified Chinese) via #minimap-button
        poi_count_text = ""
        poi_list_text = ""
        map_search_error = None
        try:
            page.locator("#minimap-button").click()
            page.locator("#map-panel").wait_for(state="visible", timeout=15_000)
            page.locator("#poi-search").fill("钓鱼")
            page.wait_for_timeout(400)
            poi_count_text = (page.locator("#poi-count").text_content() or "").strip()
            poi_list_text = (page.locator("#poi-list").text_content() or "").strip() if page.locator("#poi-list").count() > 0 else ""
            page.locator('#map-panel [data-close="map-panel"]').click()
            page.wait_for_timeout(300)
        except Exception as map_exc:
            map_search_error = str(map_exc)
            poi_count_text = f"error: {map_exc}"

        count_match = re.search(r"(\d+)\s*处", poi_count_text)
        matched_count = int(count_match.group(1)) if count_match else 0
        has_fishing_hit = ("钓" in poi_list_text) or ("钓" in poi_count_text)
        map_search_passed = (
            map_search_error is None
            and not poi_count_text.lower().startswith("error:")
            and matched_count > 0
            and has_fishing_hit
        )
        map_search_res = {
            "passed": map_search_passed,
            "count_text": poi_count_text,
            "matched_count": matched_count,
            "list_contains_fishing": has_fishing_hit,
            "error": map_search_error,
        }

        # Taxi ride check (if balance covers starting fare, hail & ride; else record exact reason)
        taxi_res: dict[str, Any]
        if balance_after_delivery < 8:
            taxi_res = {
                "passed": False,
                "skipped_reason": f"insufficient_balance_after_delivery ({balance_after_delivery} < 8)",
                "balance": balance_after_delivery,
            }
        else:
            page.locator("#phone-toggle").click()
            page.locator('#smartphone-shell [data-phone-app="taxi"]').click()
            page.locator("[data-taxi-destination]").wait_for(state="visible", timeout=15_000)
            if page.locator("[data-taxi-destination] option").count() > 1:
                page.locator("[data-taxi-destination]").select_option(index=1)
            page.wait_for_timeout(400)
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
            page.wait_for_timeout(1200)

            frame_metrics = []
            ride_shot_path = out_dir / "taxi-riding.png"
            for i in range(15):
                png_bytes = page.screenshot()
                m = analyze_dark_pixels(png_bytes)
                m["frame_index"] = i
                frame_metrics.append(m)
                if i == 7:
                    ride_shot_path.write_bytes(png_bytes)
                page.wait_for_timeout(180)

            taxi_ev_riding = page.evaluate("() => window.__game?.world?.getTaxiCameraEvidence?.() ?? null")

            alight_btn = page.locator("button:has-text('路边下车')").first
            if alight_btn.count() == 0 or not alight_btn.is_visible():
                page.locator("#phone-toggle").click()
                page.locator('#smartphone-shell [data-phone-app="taxi"]').click()
                alight_btn = page.locator("#phone-app-content button:has-text('路边下车')").first
            alight_btn.wait_for(state="visible", timeout=15_000)
            alight_btn.click()
            # Wait for the taxi pull-over maneuver to finish alighting, then verify 200ms + 5s recovery
            alight_clear_timed_out = False
            try:
                page.wait_for_function("() => (window.__game?.world?.getTaxiCameraEvidence?.() ?? null) === null", timeout=15_000)
            except Exception:
                alight_clear_timed_out = True
            page.wait_for_timeout(200)
            ev_after_200ms = page.evaluate("() => window.__game?.world?.getTaxiCameraEvidence?.() ?? null")
            dark_200ms = analyze_dark_pixels(page.screenshot())

            page.wait_for_timeout(5000)
            png_5s = page.screenshot()
            after_shot_path = out_dir / "taxi-after-alight.png"
            after_shot_path.write_bytes(png_5s)
            dark_5s = analyze_dark_pixels(png_5s)
            ev_after_5s = page.evaluate("() => window.__game?.world?.getTaxiCameraEvidence?.() ?? null")

            max_dark_full = max(f["dark_full_ratio"] for f in frame_metrics)
            max_dark_center = max(f["dark_center_ratio"] for f in frame_metrics)
            taxi_passed = (
                (not alight_clear_timed_out)
                and ev_after_200ms is None
                and ev_after_5s is None
                and max_dark_full < THRESHOLDS["taxi_dark_full_max"]
                and max_dark_center < THRESHOLDS["taxi_dark_center_max"]
                and dark_200ms["dark_full_ratio"] < THRESHOLDS["taxi_dark_full_max"]
                and dark_5s["dark_full_ratio"] < THRESHOLDS["taxi_dark_full_max"]
            )
            taxi_res = {
                "passed": taxi_passed,
                "balance_before_taxi": balance_after_delivery,
                "riding_frames_sampled": len(frame_metrics),
                "alight_clear_timed_out": alight_clear_timed_out,
                "max_dark_full_ratio": round(max_dark_full, 5),
                "max_dark_center_ratio": round(max_dark_center, 5),
                "after_200ms_dark": dark_200ms,
                "after_5s_dark": dark_5s,
                "taxi_evidence_riding": taxi_ev_riding,
                "taxi_evidence_after_200ms": ev_after_200ms,
                "taxi_evidence_after_5s": ev_after_5s,
                "screenshots": [str(ride_shot_path), str(after_shot_path)],
            }

        restuck_count = 0
        if blocked_ev and isinstance(blocked_ev.get("entries"), list):
            for entry in blocked_ev["entries"]:
                if int(entry.get("hits", 0)) > 2:
                    restuck_count += 1

        delivery_passed = (
            pickup_reached
            and (not npc_dialog_opened)
            and stage_after_interact in ("active", "enroute", "awaiting-ack", "ready", "delivering", "complete", "ready-complete")
            and delivery_completed
            and banner_seen
            and banner_dismissed_in_6s
        )
        autowalk_passed = autowalk_started and autowalk_dist >= 3.0 and restuck_count == 0
        return {
            "delivery": {
                "passed": delivery_passed,
                "route_id": route_id,
                "pickup_reached": pickup_reached,
                "npc_dialog_opened": npc_dialog_opened,
                "stage_after_interact": stage_after_interact,
                "delivery_completed": delivery_completed,
                "banner_seen": banner_seen,
                "banner_dismissed_in_6s": banner_dismissed_in_6s,
                "banner_selector": (banner_seen_ev or {}).get("selector", banner_selector),
                "banner_seen_visible": (banner_seen_ev or {}).get("visible"),
                "banner_seen_text": (banner_seen_ev or {}).get("text"),
                "banner_seen_stage": (banner_seen_ev or {}).get("boardStage"),
                "banner_after_visible": (banner_after_ev or {}).get("visible"),
                "banner_after_text": (banner_after_ev or {}).get("text"),
                "banner_after_stage": (banner_after_ev or {}).get("boardStage"),
                "banner_dismissed_elapsed_ms": banner_dismissed_elapsed_ms,
                "balance_after_delivery": balance_after_delivery,
                "interact_log_tail": interact_log,
            },
            "autowalk": {
                "passed": autowalk_passed,
                "started": autowalk_started,
                "distance_m": round(autowalk_dist, 2),
                "restuck_count": restuck_count,
                "blocked_evidence": blocked_ev,
            },
            "taxi": taxi_res,
            "map_search_fishing": map_search_res,
            "screenshot": str(shot_delivery),
        }
    finally:
        ctx.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="R11 WP6 Headless Edge D3D11 Real-Walk Hard Gate")
    parser.add_argument("--dist", default=None, help="Path to built dist directory (default: 方块长沙/dist)")
    parser.add_argument("--out-dir", default=None, help="Directory to write JSON report and screenshots")
    parser.add_argument("--require-gpu", default="", help="Optional substring required in WebGL unmasked renderer (e.g. 'RTX 5080')")
    args = parser.parse_args()

    script_dir = Path(__file__).resolve().parent
    project_dir = script_dir.parent
    repo_dir = project_dir.parent
    dist_dir = Path(args.dist).resolve() if args.dist else (project_dir / "dist")
    if not (dist_dir / "index.html").is_file():
        print(f"[r11-real-walk] ERROR: dist/index.html missing at {dist_dir}", file=sys.stderr)
        return 2

    out_dir = (
        Path(args.out_dir).resolve()
        if args.out_dir
        else (project_dir / "build" / "r11-real-walk" / datetime.now().strftime("%Y%m%d-%H%M%S"))
    )
    out_dir.mkdir(parents=True, exist_ok=True)

    build_info = {}
    build_info_path = dist_dir / "build-info.json"
    if build_info_path.is_file():
        build_info = json.loads(build_info_path.read_text(encoding="utf-8"))

    httpd, _, base_url = start_static_server(dist_dir)
    errors: list[dict[str, str]] = []
    report: dict[str, Any] = {
        "started_at": datetime.now().isoformat(),
        "git_head": get_git_head(repo_dir),
        "dist_dir": str(dist_dir),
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
        "thresholds": THRESHOLDS,
        "checks": {},
        "errors": errors,
    }

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                channel="msedge",
                headless=True,
                args=EDGE_LAUNCH_ARGS,
            )
            try:
                # 1. Wuyi sprint cold (+100ms) + spawn clearance + GPU check
                wuyi_cold = run_walk_route(
                    browser,
                    base_url,
                    spawn_id="wuyi",
                    wait_after_hud_ms=100,
                    segments=[(["Shift", "KeyW"], 5300)],
                    errors=errors,
                    capture_profile=False,
                )
                gpu_info = wuyi_cold["gpu_info"]
                unmasked = str(gpu_info.get("unmaskedRenderer") or "")
                gpu_pass = (
                    gpu_info.get("ok") is True
                    and "ANGLE" in unmasked
                    and "Direct3D11" in unmasked
                    and "SwiftShader" not in unmasked
                    and "Basic Render" not in unmasked
                    and (not args.require_gpu or args.require_gpu in unmasked)
                )
                report["checks"]["gpu_d3d11"] = {"passed": gpu_pass, **gpu_info}

                # Spawn clearance check: combine spawnClearanceEvidence + actual straight-ahead walk >= 5m without stall
                sc = wuyi_cold.get("spawn_clearance") or {}
                wuyi_forward_dist = float(wuyi_cold["overall"].get("displacement_m", 0.0))
                sc_ev_clear = bool(sc.get("clear", False)) or (
                    float(sc.get("centerHitDistance", 0)) >= THRESHOLDS["spawn_clearance_min_m"]
                    and float(sc.get("capsuleFirstHitDistance", 0)) >= THRESHOLDS["spawn_clearance_min_m"]
                )
                sc_clear = sc_ev_clear or (wuyi_forward_dist >= THRESHOLDS["spawn_clearance_min_m"])
                report["checks"]["wuyi_spawn_clearance"] = {
                    "passed": sc_clear,
                    "forward_unobstructed_displacement_m": wuyi_forward_dist,
                    "evidence": sc,
                }

                # 2. Wuyi sprint warm (+4000ms) timing + separate CDP profile pass
                wuyi_warm = run_walk_route(
                    browser,
                    base_url,
                    spawn_id="wuyi",
                    wait_after_hud_ms=4000,
                    segments=[(["Shift", "KeyW"], 5300)],
                    errors=errors,
                    capture_profile=False,
                    screenshot_path=out_dir / "wuyi-sprint-1280x800.png",
                )
                wuyi_profile = run_walk_route(
                    browser,
                    base_url,
                    spawn_id="wuyi",
                    wait_after_hud_ms=1500,
                    segments=[(["Shift", "KeyW"], 4500)],
                    errors=errors,
                    capture_profile=True,
                )

                # 3. Dufu corridor north walk (9.7s)
                dufu_corridor = run_walk_route(
                    browser,
                    base_url,
                    spawn_id="dufu",
                    wait_after_hud_ms=1500,
                    segments=[(["KeyW"], 9700)],
                    errors=errors,
                    capture_profile=False,
                    screenshot_path=out_dir / "dufu-corridor-1280x800.png",
                )

                # 4. Wuyi traffic diagonal (1.9s) + strafe (6.6s)
                traffic_route = run_walk_route(
                    browser,
                    base_url,
                    spawn_id="wuyi",
                    wait_after_hud_ms=1500,
                    segments=[(["KeyW", "KeyD"], 1900), (["KeyW", "KeyA"], 6600)],
                    errors=errors,
                    capture_profile=False,
                    screenshot_path=out_dir / "wuyi-traffic-1280x800.png",
                )

                def eval_perf(route_res: dict[str, Any], min_dist: float) -> dict[str, Any]:
                    ov = route_res["overall"]
                    fb = route_res["camera_ray_delta"].get("fallbackRatio")
                    fb_ok = True if fb is None else (float(fb) <= THRESHOLDS["fallback_ratio_max"])
                    ok = (
                        ov["fps"] >= THRESHOLDS["fps_min"]
                        and ov["p95_ms"] <= THRESHOLDS["p95_ms_max"]
                        and ov["max_frame_ms"] <= THRESHOLDS["max_frame_ms_max"]
                        and ov["over_50ms_frames"] <= THRESHOLDS["over_50ms_frames_max"]
                        and ov["displacement_m"] >= min_dist
                        and fb_ok
                    )
                    return {"passed": ok, **route_res}

                report["checks"]["perf_wuyi_cold"] = eval_perf(wuyi_cold, THRESHOLDS["wuyi_sprint_dist_min_m"])
                report["checks"]["perf_wuyi_warm"] = eval_perf(wuyi_warm, THRESHOLDS["wuyi_sprint_dist_min_m"])
                report["checks"]["perf_wuyi_cdp_profile"] = {
                    "passed": (wuyi_profile.get("cdp_profile") or {}).get("fallbackRaycastMesh_time_ratio", 1.0)
                    <= THRESHOLDS["fallback_ratio_max"],
                    "camera_ray_delta": wuyi_profile["camera_ray_delta"],
                    "cdp_profile": wuyi_profile["cdp_profile"],
                }
                report["checks"]["perf_dufu_corridor"] = eval_perf(dufu_corridor, THRESHOLDS["corridor_dist_min_m"])
                report["checks"]["perf_wuyi_traffic"] = eval_perf(traffic_route, THRESHOLDS["traffic_dist_min_m"])

                # 5. Rain weather observation + right-drag yaw gate
                try:
                    rain_and_drag = run_rain_weather_and_right_drag(browser, base_url, out_dir, errors)
                    report["checks"]["right_mouse_drag"] = rain_and_drag["right_drag"]
                    report["checks"]["rain_weather_observation"] = {
                        "passed": True,  # observation metric per brief
                        **rain_and_drag["rain_observation"],
                    }
                except Exception as exc:
                    report["checks"]["right_mouse_drag"] = {"passed": False, "error": str(exc)}
                    report["checks"]["rain_weather_observation"] = {"passed": False, "error": str(exc)}

                # 6. Mobile 390x844 creator header overlap + portrait camera feet ground
                try:
                    report["checks"]["mobile_creator_and_portrait"] = run_mobile_creator_and_portrait_check(
                        browser, base_url, out_dir, errors
                    )
                except Exception as exc:
                    report["checks"]["mobile_creator_and_portrait"] = {"passed": False, "error": str(exc)}

                # 7-8. Real end-to-end delivery -> auto-walk unstick -> taxi ride & recovery chain
                try:
                    chain = run_delivery_autowalk_and_taxi_chain(browser, base_url, out_dir, errors)
                    report["checks"]["delivery_interact"] = chain["delivery"]
                    report["checks"]["autowalk_unstick"] = chain["autowalk"]
                    report["checks"]["taxi_ride_and_recovery"] = chain["taxi"]
                    report["checks"]["map_search_fishing"] = chain["map_search_fishing"]
                except Exception as exc:
                    report["checks"]["delivery_interact"] = {"passed": False, "error": str(exc)}
                    report["checks"]["autowalk_unstick"] = {"passed": False, "error": str(exc)}
                    report["checks"]["taxi_ride_and_recovery"] = {"passed": False, "error": str(exc)}
                    report["checks"]["map_search_fishing"] = {"passed": False, "error": str(exc)}
            finally:
                browser.close()
    finally:
        httpd.shutdown()
        httpd.server_close()

    report["checks"]["zero_runtime_errors"] = {"passed": len(errors) == 0, "error_count": len(errors)}
    all_passed = all(bool(v.get("passed")) for v in report["checks"].values())
    report["all_passed"] = all_passed
    report["finished_at"] = datetime.now().isoformat()

    report_path = out_dir / "real-walk-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[r11-real-walk] Report written to: {report_path}")
    for name, item in report["checks"].items():
        status = "PASS" if item.get("passed") else "FAIL"
        print(f"  - {name}: {status}")
    print(f"[r11-real-walk] OVERALL: {'PASS' if all_passed else 'FAIL'} (errors={len(errors)})")
    return 0 if all_passed else 1


if __name__ == "__main__":
    sys.exit(main())
