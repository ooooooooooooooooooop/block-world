#!/usr/bin/env python3
"""
R16 (v0.4.0) shared fast-gate plugin for 方块长沙.

Plugins only register and execute concrete probes and return raw per-stage
observation dicts. Global `all_passed` and `partial_run` verdicts are owned
exclusively by scripts/lib/fast-gate-core.py via scripts/fast-gate.py.

This module intentionally reuses:
- scripts/lib/fast-gate-core.py: headless Edge ANGLE D3D11 launcher,
  error listeners, GPU renderer evaluator, dist/route digest helpers.
- scripts/r15-fast-gate.py: welcome/first-reveal evaluators & static server
  helpers (never invokes r15-fast-gate.py main()).
"""

from __future__ import annotations

import functools
import http.server
import importlib.util
import json
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

PROFILE_ID = "r16"

BASE_REQUIRED_STAGES = (
    "dist_integrity",
    "route_json_integrity",
    "welcome_first_click",
    "first_reveal_frame",
    "gpu_d3d11",
    "desktop_point_lights",
    "mobile_point_lights",
    "zero_runtime_errors",
    "dist_recheck",
)

R16_SPECIFIC_STAGES = (
    "walk_delivery",
    "endpoint_recovery",
    "interaction_identity",
    "food_order",
    "map_layout",
    "ride_kind",
    "hospital_clock",
    "spawn_tea",
    "ultra_rain",
)

REQUIRED_STAGES = BASE_REQUIRED_STAGES + R16_SPECIFIC_STAGES

REQUIRED_DIST_FILES = ("index.html", "styles.css", "build-info.json")
DESKTOP_VIEWPORT = {"width": 1280, "height": 720}
MOBILE_VIEWPORT = {"width": 390, "height": 844}

# Stages that mutate persistent state (wallet/route/overlays) or fixed clock (setTestTime)
# MUST execute in an isolated temporary BrowserContext so state never leaks across stages.
ISOLATED_STAGES = frozenset({"spawn_tea", "food_order"})
SHARED_BROWSER_STAGES = frozenset({
    "walk_delivery",
    "endpoint_recovery",
    "interaction_identity",
    "map_layout",
    "ride_kind",
    "hospital_clock",
    "ultra_rain",
})


def _repo_root(context: dict[str, Any]) -> Path:
    return Path(context.get("repo_root") or Path(__file__).resolve().parents[2])


@functools.lru_cache(maxsize=1)
def _probe_locations() -> dict[str, Any]:
    """Read static reference data locally. Public builds omit source modules."""
    script = """
      import {getDeliveryRoute} from './src/delivery-routes.mjs';
      import {NIGHT_MARKET_STALL} from './src/night-market.mjs';
      const {x, z} = getDeliveryRoute('wuyi-walk-starter').pickup;
      const {id, radiusMeters} = NIGHT_MARKET_STALL;
      process.stdout.write(JSON.stringify({pickup: {x, z}, stall: {id, radiusMeters}}));
    """
    return json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", script], cwd=_repo_root({}), timeout=15,
    ))


def _load_sibling_module(name: str, file_path: Path) -> Any:
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, str(file_path))
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load module {name} from {file_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def _load_core(context: dict[str, Any]) -> Any:
    cached = context.get("_r16_core_mod")
    if cached is not None:
        return cached
    core_path = _repo_root(context) / "scripts" / "lib" / "fast-gate-core.py"
    mod = _load_sibling_module("fast_gate_core", core_path)
    context["_r16_core_mod"] = mod
    return mod


def _load_r15_helpers(context: dict[str, Any]) -> Any:
    cached = context.get("_r16_r15_mod")
    if cached is not None:
        return cached
    r15_path = _repo_root(context) / "scripts" / "r15-fast-gate.py"
    mod = _load_sibling_module("r15_fast_gate_helpers", r15_path)
    context["_r16_r15_mod"] = mod
    return mod


def _record_error(context: dict[str, Any], stage: str, error: Any) -> None:
    bucket = context.get("runtime_errors")
    if isinstance(bucket, list):
        bucket.append({"stage": stage, "error": str(error)})


def _capture_failure(context: dict[str, Any], stage: str, reason: Any, page: Any = None) -> None:
    cb = context.get("capture_failure")
    if not callable(cb):
        return
    try:
        cb(stage, reason, page=page if page is not None else context.get("active_page"))
    except Exception as exc:
        _record_error(context, f"capture_failure:{stage}", exc)


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return


class _HighBacklogHTTPServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128
    allow_reuse_address = True
    daemon_threads = True


def _ensure_static_server(context: dict[str, Any]) -> str:
    state = context.setdefault("_r16_session", {})
    url = state.get("base_url") or context.get("base_url")
    if isinstance(url, str) and url:
        if not state.get("base_url"):
            if not _load_core(context)._origin(url, "local"):
                raise ValueError("unexpected borrowed origin")
            state["base_url"] = url
        return url
    dist_dir = Path(context["dist_dir"]).resolve()
    handler = functools.partial(_QuietHandler, directory=str(dist_dir))
    httpd = _HighBacklogHTTPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True, name="r16-static-server")
    thread.start()
    url = f"http://127.0.0.1:{port}/?debug=1"
    state["httpd"] = httpd
    state["server_thread"] = thread
    state["base_url"] = url
    return url


def _ensure_browser_sessions(context: dict[str, Any], devices=("desktop",)) -> dict[str, Any]:
    """Open only requested pages. R17 supplies its own guarded page factory."""
    state = context.setdefault("_r16_session", {})
    if state.get("browser_error"):
        raise RuntimeError(str(state["browser_error"]))
    try:
        if "browser" not in state:
            from playwright.sync_api import sync_playwright
            state["base_url"] = _ensure_static_server(context)
            state["playwright"] = sync_playwright().start()
            state["browser"] = _load_core(context).launch_hardware_edge_d3d11(state["playwright"])
        for device in devices:
            if state.get(device + "_page") is None:
                if context.get("_page_factory"):
                    context["_page_factory"](context, device)
                else:
                    mobile = device == "mobile"
                    options = dict(viewport=MOBILE_VIEWPORT, device_scale_factor=2,
                                   is_mobile=True, has_touch=True) if mobile else dict(viewport=DESKTOP_VIEWPORT)
                    ctx = state["browser"].new_context(**options)
                    state[device + "_ctx"] = ctx
                    page = ctx.new_page()
                    state[device + "_page"] = page
                    _load_core(context).attach_error_listeners(page, state.setdefault("page_errors", []), device)
                    if mobile:
                        state["mobile_emulated"] = True
        if devices:
            context["active_page"] = state[devices[0] + "_page"]
        return state
    except Exception as exc:
        state["browser_error"] = str(exc)
        _capture_failure(context, "browser_init", exc, page=state.get("desktop_page"))
        raise


def _open_isolated_context(context: dict[str, Any], stage_name: str) -> dict[str, Any]:
    """Create a fresh temporary BrowserContext for an isolated stage, sharing the same browser & error bucket."""
    state = _ensure_browser_sessions(context, ())
    core = _load_core(context)
    page_errors: list[dict[str, str]] = state.setdefault("page_errors", [])
    iso_ctx = state["browser"].new_context(viewport=DESKTOP_VIEWPORT)
    state["isolated_ctx"] = iso_ctx
    iso_page = iso_ctx.new_page()
    state["isolated_page"] = iso_page
    state["isolated_stage"] = stage_name
    context["active_page"] = iso_page
    core.attach_error_listeners(iso_page, page_errors, f"isolated:{stage_name}")
    return state


def _close_isolated_context(context: dict[str, Any], stage_name: str) -> None:
    """Close the temporary isolated BrowserContext if open; surface errors instead of swallowing."""
    state = context.get("_r16_session")
    if not isinstance(state, dict):
        return
    iso_page = state.pop("isolated_page", None)
    iso_ctx = state.pop("isolated_ctx", None)
    state.pop("isolated_stage", None)
    if iso_page is not None or iso_ctx is not None:
        context["active_page"] = state.get("desktop_page")
    if iso_ctx is not None:
        try:
            iso_ctx.close()
        except Exception as exc:
            _record_error(context, f"close_isolated:{stage_name}", exc)


def _stage_page(context: dict[str, Any], stage_name: str) -> tuple[dict[str, Any], Any]:
    """Return (session_state, page) for the given stage, preferring its isolated page if active."""
    state = context.setdefault("_r16_session", {})
    if stage_name in ISOLATED_STAGES and state.get("isolated_page") is not None:
        page = state["isolated_page"]
    else:
        page = _ensure_browser_sessions(context)["desktop_page"]
    context["active_page"] = page
    return state, page


def _verify_shared_clean_state(page: Any) -> tuple[bool, str]:
    """Verify shared desktop page is in clean walk state with no lingering route, auto-walk, or overlay."""
    try:
        ready = bool(page.evaluate("() => Boolean(window.__game && window.__game.world)"))
        if not ready:
            return True, "not_ready_yet"
        snap = page.evaluate(
            """() => {
              const s = window.__game?.world?.getState?.() || {};
              const panel = document.body?.dataset?.panel || '';
              const playMode = document.body?.dataset?.playMode || '';
              const welcome = document.getElementById('welcome');
              const welcomeOpen = Boolean(welcome && !welcome.hidden && getComputedStyle(welcome).display !== 'none');
              return {
                mode: s.mobility?.mode || 'walk',
                autoWalk: Boolean(s.autoWalk),
                routePointCount: Number(s.routePointCount || 0),
                panel,
                playMode,
                welcomeOpen,
              };
            }"""
        )
        if not isinstance(snap, dict):
            return False, "invalid_state_snapshot"
        if snap.get("welcomeOpen"):
            return True, "welcome_still_open"
        issues = []
        if snap.get("mode") != "walk":
            issues.append(f"mode={snap.get('mode')}")
        if snap.get("autoWalk"):
            issues.append("autoWalk=true")
        if int(snap.get("routePointCount") or 0) > 0:
            issues.append(f"routePointCount={snap.get('routePointCount')}")
        if snap.get("panel"):
            issues.append(f"panel={snap.get('panel')}")
        if issues:
            return False, ";".join(issues)
        return True, "ok"
    except Exception as exc:
        return False, f"verify_exception:{exc}"


def before_stage(context: dict[str, Any], name: str) -> None:
    """WP-B lifecycle hook executed before each stage."""
    if name in ISOLATED_STAGES:
        _open_isolated_context(context, name)
        return
    if name in SHARED_BROWSER_STAGES:
        state = context.get("_r16_session")
        if isinstance(state, dict) and state.get("desktop_page") is not None:
            page = state["desktop_page"]
            context["active_page"] = page
            ok, reason = _verify_shared_clean_state(page)
            if not ok:
                _capture_failure(context, name, f"dirty_shared_state:{reason}", page=page)
                _record_error(context, name, f"dirty_shared_state:{reason}")


def after_stage(context: dict[str, Any], name: str) -> None:
    """WP-B lifecycle hook executed after each stage."""
    if name in ISOLATED_STAGES:
        _close_isolated_context(context, name)
    elif name == "endpoint_recovery":
        state = context.get("_r16_session")
        page = state.get("desktop_page") if isinstance(state, dict) else None
        if page is not None:
            try:
                _reset_probe_state(page)
            except Exception as exc:
                _record_error(context, f"after_stage:{name}", exc)


def close_sessions(context: dict[str, Any]) -> None:
    """WP-B lifecycle hook to tear down all browser and server resources without swallowing errors."""
    state = context.get("_r16_session")
    if not isinstance(state, dict):
        return
    _close_isolated_context(context, state.get("isolated_stage") or "unknown")
    for key in ("desktop_ctx", "mobile_ctx", "browser"):
        obj = state.pop(key, None)
        if obj is not None:
            try:
                obj.close()
            except Exception as exc:
                _record_error(context, f"close_sessions:{key}", exc)
    pw = state.pop("playwright", None)
    if pw is not None:
        try:
            pw.stop()
        except Exception as exc:
            _record_error(context, "close_sessions:playwright", exc)
    httpd = state.pop("httpd", None)
    if httpd is not None:
        try:
            httpd.shutdown()
            httpd.server_close()
        except Exception as exc:
            _record_error(context, "close_sessions:httpd", exc)
    state.pop("desktop_page", None)
    state.pop("mobile_page", None)
    context["active_page"] = None


_close_sessions = close_sessions


def _missing_sample(stage: str, reason: str, detail: str = "") -> dict[str, Any]:
    out: dict[str, Any] = {
        "passed": False,
        "reason": reason,
    }
    if detail:
        out["detail"] = detail
    return out


# ---------------------------------------------------------------------------
# 9 Base Required Stages
# ---------------------------------------------------------------------------


def probe_dist_integrity(context: dict[str, Any]) -> dict[str, Any]:
    dist_dir = Path(context["dist_dir"])
    missing = [name for name in REQUIRED_DIST_FILES if not (dist_dir / name).is_file()]
    passed = len(missing) == 0
    if passed:
        core = _load_core(context)
        d_sum = core.compute_dist_digest(dist_dir)
        r_sum = core.compute_route_digest(dist_dir)
        context["_r16_initial_dist_sha"] = d_sum.get("combined_sha256")
        context["_r16_initial_route_sha"] = r_sum.get("combined_sha256")
        return {
            "passed": True,
            "checked_files": list(REQUIRED_DIST_FILES),
            "missing_files": missing,
            "dist_digest": {
                "combined_sha256": d_sum.get("combined_sha256"),
                "file_count": int(d_sum.get("file_count") or 0),
            },
            "route_digest": {
                "combined_sha256": r_sum.get("combined_sha256"),
                "file_count": int(r_sum.get("file_count") or 0),
            },
        }
    return {
        "passed": False,
        "checked_files": list(REQUIRED_DIST_FILES),
        "missing_files": missing,
    }


def probe_route_json_integrity(context: dict[str, Any]) -> dict[str, Any]:
    dist_dir = Path(context["dist_dir"])
    if not dist_dir.is_dir():
        return _missing_sample("route_json_integrity", "dist_dir_missing", str(dist_dir))
    json_files = sorted(p for p in dist_dir.rglob("*.json") if p.name != "build-info.json")
    parse_errors: list[dict[str, str]] = []
    for p in json_files:
        try:
            json.loads(p.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            rel = p.relative_to(dist_dir).as_posix()
            parse_errors.append({"file": rel, "error": str(exc)})
            _record_error(context, "route_json_integrity", f"{rel}: {exc}")
    return {
        "passed": len(parse_errors) == 0,
        "json_count": len(json_files),
        "parse_errors": parse_errors,
    }


def probe_welcome_first_click(context: dict[str, Any]) -> dict[str, Any]:
    try:
        r15 = _load_r15_helpers(context)
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        base_url = state["base_url"]
        t0 = time.monotonic()
        page.goto(base_url, wait_until="domcontentloaded", timeout=20_000)
        sample = page.evaluate(
            """() => {
              const btn = document.querySelector('#welcome-start, .welcome-cta, button[data-action="start"], button');
              if (!btn) return null;
              return {
                has_button: true,
                text: (btn.textContent || '').trim(),
                preload_done_at_click: false,
                click_count: 1,
                next_raf_queued_or_entered: false,
                enter_count: 0,
              };
            }"""
        )
        if not isinstance(sample, dict):
            return _missing_sample("welcome_first_click", "missing_welcome_button")
        # Trigger a single real click and verify state transition on next RAF.
        page.evaluate(
            """() => {
              const btn = document.querySelector('#welcome-start, .welcome-cta, button[data-action="start"], button');
              if (btn) btn.click();
            }"""
        )
        after = page.evaluate(
            """() => new Promise((resolve) => requestAnimationFrame(() => {
              const cover = document.querySelector('#welcome-overlay, .welcome-screen, .loading-cover');
              const coverHidden = !cover || getComputedStyle(cover).display === 'none' || getComputedStyle(cover).opacity === '0';
              resolve({
                cover_hidden: coverHidden,
                elapsed_ms: Math.round(performance.now()),
              });
            }))"""
        )
        sample["next_raf_queued_or_entered"] = bool(isinstance(after, dict) and after.get("cover_hidden"))
        sample["enter_count"] = 1 if sample["next_raf_queued_or_entered"] else 0
        sample["creator_reached_at_ms"] = int((time.monotonic() - t0) * 1000)
        evaluated = r15.evaluate_welcome_first_click(sample)
        return {
            "passed": bool(evaluated.get("passed") is True),
            "reason": evaluated.get("reason"),
            "errors": evaluated.get("errors", []),
            "sample": sample,
        }
    except Exception as exc:
        _record_error(context, "welcome_first_click", exc)
        return _missing_sample("welcome_first_click", "probe_exception", str(exc))


def probe_first_reveal_frame(context: dict[str, Any]) -> dict[str, Any]:
    try:
        import io
        import math
        from PIL import Image  # type: ignore

        r15 = _load_r15_helpers(context)
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("first_reveal_frame", "game_handle_unavailable")
        meta = page.evaluate(
            """() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
              const canvas = document.querySelector('#world') || document.querySelector('canvas');
              const cover = document.querySelector('#welcome, #welcome-overlay, .welcome-screen, .loading-cover');
              const coverVisible = Boolean(
                cover && !cover.hidden && getComputedStyle(cover).display !== 'none' && Number(getComputedStyle(cover).opacity || '1') > 0.05
              );
              if (!canvas) {
                resolve(null);
                return;
              }
              resolve({
                cover_visible: coverVisible,
                width: canvas.width || canvas.clientWidth || 0,
                height: canvas.height || canvas.clientHeight || 0,
              });
            })))"""
        )
        if not isinstance(meta, dict):
            return _missing_sample("first_reveal_frame", "missing_canvas")
        world_loc = page.locator("#world")
        if world_loc.count() == 0:
            world_loc = page.locator("canvas").first
        png_bytes = world_loc.screenshot(timeout=20_000)
        img = Image.open(io.BytesIO(png_bytes)).convert("RGB").resize((64, 36))
        pixels = list(img.getdata())
        colors = set()
        luma_sum = 0.0
        luma_sq = 0.0
        n = len(pixels) or 1
        for r, g, b in pixels:
            colors.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4))
            l = 0.2126 * r + 0.7152 * g + 0.0722 * b
            luma_sum += l
            luma_sq += l * l
        mean = luma_sum / n
        luma_std = math.sqrt(max(0.0, luma_sq / n - mean * mean))
        sample = {
            "raf_offset": 0,
            "cover_visible": bool(meta.get("cover_visible")),
            "width": int(meta.get("width") or 0),
            "height": int(meta.get("height") or 0),
            "unique_colors": len(colors),
            "luma_std": round(luma_std, 2),
        }
        evaluated = r15.evaluate_first_reveal_frame(sample)
        return {
            "passed": bool(evaluated.get("passed") is True),
            "reason": evaluated.get("reason"),
            "errors": evaluated.get("errors", []),
            "width": evaluated.get("width", 0),
            "height": evaluated.get("height", 0),
            "unique_colors": evaluated.get("unique_colors", 0),
            "luma_std": evaluated.get("luma_std", 0.0),
        }
    except Exception as exc:
        _record_error(context, "first_reveal_frame", exc)
        return _missing_sample("first_reveal_frame", "probe_exception", str(exc))


def probe_gpu_d3d11(context: dict[str, Any]) -> dict[str, Any]:
    try:
        core = _load_core(context)
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        info = page.evaluate(
            """() => {
              const canvas = document.createElement('canvas');
              const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
              if (!gl) return { renderer: '', vendor: '', error: 'no_webgl' };
              const ext = gl.getExtension('WEBGL_debug_renderer_info');
              return {
                renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
                vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
              };
            }"""
        )
        gpu_eval = core.evaluate_gpu_renderer(info if isinstance(info, dict) else {})
        return {
            "passed": bool(gpu_eval.get("passed") is True),
            "renderer": (info or {}).get("renderer", "") if isinstance(info, dict) else "",
            "vendor": (info or {}).get("vendor", "") if isinstance(info, dict) else "",
            "reason": gpu_eval.get("reason", ""),
        }
    except Exception as exc:
        _record_error(context, "gpu_d3d11", exc)
        return _missing_sample("gpu_d3d11", "probe_exception", str(exc))


def _probe_point_lights(context: dict[str, Any], stage_key: str, page_key: str) -> dict[str, Any]:
    try:
        state = _ensure_browser_sessions(context, (page_key.removesuffix("_page"),))
        page = state[page_key]
        if not _ensure_game_ready(page, state["base_url"]):
            return {
                "passed": False,
                "pointLights": None,
                "reason": "game_handle_unavailable",
                "emulated_mobile": bool(page_key == "mobile_page" and state.get("mobile_emulated")),
            }
        if page_key == "mobile_page":
            state["mobile_loaded"] = True
        pl = page.evaluate(
            """() => {
              const g = window.__game || window.__BLOCK_CHANGSHA_DEBUG__ || window.__gameDebug || null;
              const rs = g?.world?.getRenderStats?.() || g?.getRenderStats?.() || null;
              if (rs && Number.isInteger(rs.pointLights)) {
                return rs.pointLights;
              }
              if (g && typeof g.getPointLightCount === 'function') {
                return g.getPointLightCount();
              }
              if (g && g.world && g.world.scene && typeof g.world.scene.traverse === 'function') {
                let count = 0;
                g.world.scene.traverse((obj) => { if (obj && obj.isPointLight) count += 1; });
                return count;
              }
              if (g && g.scene && typeof g.scene.traverse === 'function') {
                let count = 0;
                g.scene.traverse((obj) => { if (obj && obj.isPointLight) count += 1; });
                return count;
              }
              return null;
            }"""
        )
        if type(pl) is not int or pl < 0:
            return {
                "passed": False,
                "pointLights": pl,
                "reason": "missing_or_invalid_point_light_sample",
                "emulated_mobile": bool(page_key == "mobile_page" and state.get("mobile_emulated")),
            }
        return {
            "passed": pl == 0,
            "pointLights": pl,
            "emulated_mobile": bool(page_key == "mobile_page" and state.get("mobile_emulated")),
        }
    except Exception as exc:
        _record_error(context, stage_key, exc)
        return _missing_sample(stage_key, "probe_exception", str(exc))


def probe_desktop_point_lights(context: dict[str, Any]) -> dict[str, Any]:
    return _probe_point_lights(context, "desktop_point_lights", "desktop_page")


def probe_mobile_point_lights(context: dict[str, Any]) -> dict[str, Any]:
    return _probe_point_lights(context, "mobile_point_lights", "mobile_page")


def probe_zero_runtime_errors(context: dict[str, Any]) -> dict[str, Any]:
    state = context.get("_r16_session") or {}
    page_errors = list(state.get("page_errors") or [])
    ctx_errors = list(context.get("runtime_errors") or [])
    total = len(page_errors) + len(ctx_errors)
    return {
        "passed": total == 0,
        "page_error_count": len(page_errors),
        "runtime_error_count": len(ctx_errors),
        "page_errors": page_errors[:20],
        "runtime_errors": ctx_errors[:20],
    }


def probe_dist_recheck(context: dict[str, Any]) -> dict[str, Any]:
    dist_dir = Path(context["dist_dir"])
    if not dist_dir.is_dir():
        return _missing_sample("dist_recheck", "dist_dir_missing", str(dist_dir))
    core = _load_core(context)
    d_sum = core.compute_dist_digest(dist_dir)
    r_sum = core.compute_route_digest(dist_dir)
    init_d = context.get("_r16_initial_dist_sha")
    init_r = context.get("_r16_initial_route_sha")
    dist_match = bool(init_d) and d_sum.get("combined_sha256") == init_d
    route_match = bool(init_r) and r_sum.get("combined_sha256") == init_r
    return {
        "passed": dist_match and route_match,
        "dist_match": dist_match,
        "route_match": route_match,
        "dist_sha256": d_sum.get("combined_sha256"),
        "route_sha256": r_sum.get("combined_sha256"),
    }


# ---------------------------------------------------------------------------
# 9 R16 Specific Stages (strict anti-false-positive probes)
# ---------------------------------------------------------------------------


def _ensure_game_ready(page: Any, base_url: str, timeout_ms: int = 30_000) -> bool:
    """Navigate with ?debug=1 if needed, complete welcome + character editor, and wait for Wuyi Square HUD."""
    cur_url = page.url or ""
    if not cur_url.startswith("http://127.0.0.1:") or "debug=1" not in cur_url:
        page.goto(base_url, wait_until="domcontentloaded", timeout=timeout_ms)
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    ready = False
    while time.monotonic() < deadline:
        try:
            ready = bool(page.evaluate("() => Boolean(window.__game && window.__game.world)"))
        except Exception:
            ready = False
        if ready:
            break
        page.wait_for_timeout(250)
    if not ready:
        return False

    already_in_world = page.evaluate(
        """() => {
          const mm = document.getElementById('minimap-button');
          const pt = document.getElementById('phone-toggle');
          const w = document.getElementById('welcome');
          const wHidden = !w || w.hidden || getComputedStyle(w).display === 'none';
          const mmOpen = Boolean(mm && !mm.hidden && getComputedStyle(mm).display !== 'none' && mm.offsetParent !== null);
          const ptOpen = Boolean(pt && !pt.hidden && getComputedStyle(pt).display !== 'none' && pt.offsetParent !== null);
          return wHidden && mmOpen && ptOpen;
        }"""
    )
    if already_in_world:
        return True

    # Click #start-button when enabled (if welcome overlay is still visible)
    try:
        start_btn = page.locator("#start-button:not([disabled])")
        if start_btn.count() > 0:
            welcome_vis = page.evaluate(
                """() => {
                  const w = document.getElementById('welcome');
                  return Boolean(w && !w.hidden && getComputedStyle(w).display !== 'none');
                }"""
            )
            if welcome_vis:
                start_btn.wait_for(state="visible", timeout=12_000)
                start_btn.click(timeout=5_000)
    except Exception:
        pass

    # Wait for either first-time character editor or world HUD
    try:
        page.wait_for_function(
            """() => {
              const ce = document.getElementById('character-editor');
              const mm = document.getElementById('minimap-button');
              const ceOpen = Boolean(ce && !ce.hidden && getComputedStyle(ce).display !== 'none');
              const mmOpen = Boolean(mm && !mm.hidden && getComputedStyle(mm).display !== 'none' && mm.offsetParent !== null);
              return ceOpen || mmOpen;
            }""",
            timeout=24_000,
        )
    except Exception:
        return False

    if page.evaluate(
        """() => {
          const ce = document.getElementById('character-editor');
          return Boolean(ce && !ce.hidden && getComputedStyle(ce).display !== 'none');
        }"""
    ):
        next_btn = page.locator("#character-next")
        if next_btn.is_visible():
            next_btn.click(timeout=5_000)
        page.locator("#character-resident").wait_for(state="visible", timeout=10_000)
        nick = page.locator("#character-nickname")
        if nick.is_visible():
            nick.fill("R16门禁", timeout=5_000)
        confirm_btn = page.locator("#character-confirm")
        confirm_btn.wait_for(state="visible", timeout=5_000)
        confirm_btn.click(timeout=5_000)

    try:
        page.locator("#minimap-button").wait_for(state="visible", timeout=25_000)
        page.locator("#phone-toggle").wait_for(state="visible", timeout=10_000)
        page.evaluate(
            """() => {
              if (window.__r16InitialSpawnPitch === undefined) {
                const ws = window.__game?.world?.getState?.() || {};
                if (ws.pitch !== null && ws.pitch !== undefined && Number.isFinite(Number(ws.pitch))) {
                  window.__r16InitialSpawnPitch = Number(ws.pitch);
                }
              }
            }"""
        )
    except Exception:
        return False
    return True


def _out_dir(context: dict[str, Any]) -> Path:
    explicit = context.get("out_dir")
    if explicit:
        return Path(explicit).resolve()
    return (_repo_root(context).parent / "研究资料" / "artifacts" / "r16-upgrade-20261223" / "gate").resolve()


def _close_open_overlays(page: Any) -> None:
    # app.mjs mirrors the play-session snapshot to these body attributes.
    phone = page.locator("#smartphone-shell")
    if phone.is_visible():
        page.locator("#phone-close-button").click(timeout=2_000)
        phone.wait_for(state="hidden", timeout=3_000)
    for _ in range(8):
        if page.evaluate("""() => document.body.dataset.playMode === 'explore'
                            && !document.body.dataset.panel"""):
            return
        panel = page.get_attribute("body", "data-panel")
        close = page.locator(f'[data-close="{panel}"]:visible')
        if close.count() and close.first.is_visible():
            close.first.click(timeout=2_000)
        else:
            page.keyboard.press("Escape")
        page.wait_for_timeout(100)
    raise RuntimeError("Play session did not return to movement-enabled exploration")


def _reset_probe_state(page: Any) -> None:
    _close_open_overlays(page)
    cancel = page.locator("#cancel-route")
    if cancel.is_visible():
        cancel.click(timeout=2_000)
    page.evaluate("""() => {
      const w = window.__game.world;
      w.setAutoWalk(false);
      w.setRoute(null);
      if (w.getState().mobility.mode !== 'walk') w.requestBikeDismount();
    }""")
    page.wait_for_function(
        """() => {
          const s = window.__game.world.getState();
          return s.mobility.mode === 'walk' && !s.autoWalk && s.routePointCount === 0;
        }""",
        timeout=4_000,
    )


def _read_wallet_balance(page: Any) -> float | None:
    val = page.evaluate(
        """() => {
          const r = window.__game?.getActiveRental?.() || {};
          if (Number.isFinite(Number(r.balance))) return Number(r.balance);
          const el = document.getElementById('wallet-balance');
          if (!el) return null;
          const m = (el.textContent || '').replace(/[^0-9.-]/g, '');
          if (!m) return null;
          const n = Number(m);
          return Number.isFinite(n) ? n : null;
        }"""
    )
    if val is None or isinstance(val, bool):
        return None
    try:
        return float(val)
    except Exception:
        return None


def _restore_near_point(
    page: Any, x: float, z: float, dists: list[float] | None = None, *, outdoor: bool = False
) -> bool:
    if dists is None:
        dists = [1.8, 2.3, 2.8, 1.4, 3.2]
    return bool(
        page.evaluate(
            """async ({ tx, tz, dists, outdoor }) => {
              const w = window.__game?.world;
              if (!w || typeof w.restore !== 'function') return false;
              const cands = [];
              for (const dist of dists) {
                for (let k = 0; k < 12; k++) {
                  const ang = (k / 12) * Math.PI * 2 + (outdoor ? Math.PI : 0);
                  const cx = tx + Math.cos(ang) * dist;
                  const cz = tz + Math.sin(ang) * dist;
                  const yaw = Math.atan2(tx - cx, -(tz - cz));
                  cands.push({ x: cx, z: cz, yaw });
                }
              }
              if (!outdoor) return Boolean(await w.restore(cands[0], { alternativeSpawns: cands.slice(1) }));
              for (const candidate of cands) {
                if (!await w.restore(candidate)) continue;
                await new Promise(resolve => setTimeout(resolve, 250));
                if (!w.getVenueInteraction()?.inside) return true;
                w.exitVenue({explicit: true});
              }
              return false;
            }""",
            {"tx": float(x), "tz": float(z), "dists": [float(d) for d in dists], "outdoor": outdoor},
        )
    )


def _fetch_spot(page: Any, spot_id: str) -> dict[str, Any] | None:
    res = page.evaluate(
        """async (sid) => {
          try {
            const resp = await fetch('./data/street-life.json');
            const data = await resp.json();
            const spots = Array.isArray(data) ? data : (data.spots || []);
            const found = spots.find(s => s && s.id === sid) || null;
            if (found) return found;
          } catch {}
          const pois = Array.isArray(window.__game?.pois) ? window.__game.pois : [];
          return pois.find(p => p && p.id === sid) || null;
        }""",
        spot_id,
    )
    return res if isinstance(res, dict) else None


def probe_walk_delivery(context: dict[str, Any]) -> dict[str, Any]:
    """Real wuyi-walk-starter flow: phone -> delivery -> accept -> auto-walk -> pickup/handoff -> balance 0 -> 8."""
    try:
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("walk_delivery", "game_handle_unavailable")
        _reset_probe_state(page)
        t0 = time.monotonic()
        balance_before = _read_wallet_balance(page)
        if balance_before is None:
            return _missing_sample("walk_delivery", "missing_balance_before")

        # Set the initial fixture at the catalog pickup, independent of earlier probes.
        pickup = _probe_locations()["pickup"]
        if not _restore_near_point(page, pickup["x"], pickup["z"], [1.8, 2.3, 2.8]):
            return _missing_sample("walk_delivery", "pickup_spawn_unavailable")

        # Open phone -> delivery app -> starter card
        phone_toggle = page.locator("#phone-toggle")
        phone_toggle.wait_for(state="visible", timeout=6_000)
        phone_toggle.click(timeout=5_000)

        delivery_app = page.locator('#smartphone-shell [data-phone-app="delivery"]')
        delivery_app.wait_for(state="visible", timeout=6_000)
        delivery_app.click(timeout=5_000)

        starter_card = page.locator('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"]')
        if starter_card.count() == 0:
            return _missing_sample("walk_delivery", "missing_wuyi_walk_starter_card")
        starter_card.first.wait_for(state="visible", timeout=8_000)
        starter_card.first.click(timeout=5_000)
        page.wait_for_function(
            """() => {
              const board = document.getElementById('delivery-board');
              return board?.dataset.deliveryRouteId === 'wuyi-walk-starter'
                && Boolean(board.dataset.deliveryRunId);
            }""",
            timeout=8_000,
        )
        _close_open_overlays(page)
        page.locator("#smartphone-shell").wait_for(state="hidden", timeout=3_000)
        order_accepted = True
        auto_walk_started = False
        completed = False
        last_stage = ""
        last_replan = 0.0
        balance_after = balance_before
        deadline = t0 + 90.0

        while time.monotonic() < deadline:
            snap = page.evaluate(
                """() => {
                  const s = window.__game?.world?.getState?.() || {};
                  const board = document.getElementById('delivery-board');
                  const actionBtn = document.getElementById('delivery-action');
                  const autoBtn = document.getElementById('auto-walk');
                  const routeCard = document.getElementById('route-card');
                  const r = window.__game?.getActiveRental?.() || {};
                  const balEl = document.getElementById('wallet-balance');
                  const bal = Number.isFinite(Number(r.balance))
                    ? Number(r.balance)
                    : (Number((balEl?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0);
                  return {
                    stage: board?.getAttribute('data-delivery-stage') || '',
                    run_id: board?.getAttribute('data-delivery-run-id') || '',
                    route_id: board?.getAttribute('data-delivery-route-id') || '',
                    wallet: bal,
                    autoWalk: Boolean(s.autoWalk),
                    routeCardHidden: Boolean(!routeCard || routeCard.hidden),
                    autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                    autoText: autoBtn ? (autoBtn.textContent || '').trim() : '',
                    actionVisible: Boolean(actionBtn && !actionBtn.hidden && actionBtn.offsetParent !== null),
                    actionText: actionBtn ? (actionBtn.textContent || '').trim() : '',
                  };
                }"""
            ) or {}
            stg = str(snap.get("stage") or "")
            if stg:
                last_stage = stg
            balance_after = float(snap.get("wallet", balance_after))
            auto_walk_started |= bool(snap.get("autoWalk"))
            if stg == "completed" and balance_after == balance_before + 8.0:
                completed = True
                break
            now = time.monotonic()
            if stg == "ready" or (snap.get("actionVisible") and any(k in str(snap.get("actionText") or "") for k in ("交货", "送达", "完成"))):
                page.keyboard.press("KeyE")
                page.wait_for_timeout(120)
                if snap.get("actionVisible"):
                    try:
                        page.locator("#delivery-action").click(timeout=1_000)
                    except Exception:
                        pass
            elif (not snap.get("autoWalk") or "重新规划" in str(snap.get("autoText") or "")) and not snap.get("routeCardHidden"):
                if snap.get("autoVisible") and "暂停" not in str(snap.get("autoText") or "") and "停止" not in str(snap.get("autoText") or "") and (now - last_replan) >= 1.5:
                    last_replan = now
                    try:
                        page.locator("#auto-walk").click(timeout=1_500)
                    except Exception:
                        pass
            page.wait_for_timeout(200)

        elapsed_s = round(time.monotonic() - t0, 2)
        ok = bool(
            order_accepted
            and auto_walk_started
            and completed
            and abs(balance_before - 0.0) < 1e-6
            and abs(balance_after - 8.0) < 1e-6
            and elapsed_s <= 90.0
        )
        return {
            "passed": ok,
            "sample": {
                "order_accepted": order_accepted,
                "auto_walk_started": auto_walk_started,
                "completed": completed,
                "last_stage": last_stage,
                "balance_before": balance_before,
                "balance_after": balance_after,
                "elapsed_s": elapsed_s,
            },
        }
    except Exception as exc:
        _record_error(context, "walk_delivery", exc)
        return _missing_sample("walk_delivery", "probe_exception", str(exc))


def probe_endpoint_recovery(context: dict[str, Any]) -> dict[str, Any]:
    """Real endpoint & open-ground recovery check for wuyi-tea."""
    try:
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("endpoint_recovery", "game_handle_unavailable")
        _reset_probe_state(page)

        spot = _fetch_spot(page, "wuyi-tea")
        if not spot or spot.get("x") is None or spot.get("z") is None:
            return _missing_sample("endpoint_recovery", "missing_wuyi_tea_spot")

        # Move to a walkable point ~14-20m from wuyi-tea before planning route
        _restore_near_point(page, float(spot["x"]), float(spot["z"]), [14.0, 16.0, 18.0, 20.0])
        page.wait_for_timeout(250)

        plan_res = page.evaluate(
            """async (target) => {
              const g = window.__game;
              if (typeof g?.planRoute !== 'function') return { has_plan: false, reason: 'no_plan_route_fn' };
              const poi = (Array.isArray(g.pois) ? g.pois.find(p => p.id === target.id) : null) || target;
              const planResult = await g.planRoute(poi, { track: true, closePanel: true, walk: false, streetAnchor: true });
              let journey = null;
              let ws = g.world?.getState?.() || {};
              let rem = null;
              let hasPlan = false;
              for (let i = 0; i < 40; i++) {
                await new Promise(r => setTimeout(r, 150));
                ws = g.world?.getState?.() || {};
                journey = ws || null;
                const candRem = journey?.remainingMeters ?? journey?.remaining ?? ws.remainingMeters;
                rem = Number.isFinite(Number(candRem)) ? Number(candRem) : null;
                const jTarget = journey?.target?.id || journey?.targetId || journey?.poi?.id || g.route?.poiId || g.pendingRoute?.poiId || null;
                const hasRoutePts = Number(ws.routePointCount) > 0 || (Array.isArray(g.route?.points) && g.route.points.length > 0);
                if (Boolean(jTarget || hasRoutePts) && rem !== null && rem >= 1.0) {
                  hasPlan = true;
                  break;
                }
              }
              const arrivedBefore = Boolean(journey?.arrived ?? ws.arrived);
              return {
                has_plan: hasPlan,
                plan_reachable: Boolean(planResult?.reachable),
                plan_reason: planResult?.reason || null,
                arrived_before: arrivedBefore,
                remaining_before: rem,
                raw_remaining_before: rem,
                journey_target: journey?.target?.id || journey?.targetId || journey?.poi?.id || g.route?.poiId || g.pendingRoute?.poiId || null,
                route_point_count: Number(ws.routePointCount || (Array.isArray(g.route?.points) ? g.route.points.length : 0)),
                blocked_before: Boolean(ws.blocked),
              };
            }""",
            {"id": "wuyi-tea", "name": "湘韵茶铺", "world": {"x": float(spot["x"]), "z": float(spot["z"])}},
        ) or {}

        # Walk along the planned route via auto-walk to confirm real arrival (arrived === true)
        restored = False
        if plan_res.get("has_plan"):
            page.evaluate("() => { window.__game?.world?.setAutoWalk?.(true); }")
            walk_deadline = time.monotonic() + 45.0
            while time.monotonic() < walk_deadline:
                st = page.evaluate(
                    """() => {
                      const g = window.__game;
                      const ws = g?.world?.getState?.() || {};
                      return { arrived: Boolean(ws?.arrived), rem: Number(ws?.remainingMeters ?? 999) };
                    }"""
                ) or {}
                if st.get("arrived") is True:
                    restored = True
                    break
                page.wait_for_timeout(200)
        page.wait_for_timeout(250)
        after_res = page.evaluate(
            """async ({ tx, tz }) => {
              const g = window.__game;
              const ws = g.world?.getState?.() || {};
              const journey = ws || null;
              const dist = (Number.isFinite(Number(ws.x)) && Number.isFinite(Number(ws.z)))
                ? Math.hypot(Number(ws.x) - tx, Number(ws.z) - tz)
                : null;
              const arrived = Boolean(journey?.arrived ?? ws.arrived);
              const blocked = Boolean(ws.blocked);
              let recoveryReason = null;
              let recoveryDelta = null;
              if (typeof g.world?.recoverNearby === 'function') {
                const x0 = Number(ws.x), z0 = Number(ws.z);
                const rec = await g.world.recoverNearby();
                const ws2 = g.world?.getState?.() || {};
                recoveryReason = rec?.reason || rec?.status || (typeof rec === 'string' ? rec : null);
                if (Number.isFinite(rec?.movedMeters)) {
                  recoveryDelta = Number(rec.movedMeters);
                } else if (Number.isFinite(x0) && Number.isFinite(Number(ws2.x))) {
                  recoveryDelta = Math.hypot(Number(ws2.x) - x0, Number(ws2.z) - z0);
                }
              }
              return {
                arrived,
                blocked,
                dist_to_tea_m: dist !== null ? Number(dist.toFixed(3)) : null,
                remaining_after: Number.isFinite(Number(journey?.remainingMeters ?? ws.remainingMeters)) ? Number(journey?.remainingMeters ?? ws.remainingMeters) : null,
                recovery_reason: recoveryReason,
                recovery_delta_m: recoveryDelta !== null ? Number(recoveryDelta.toFixed(4)) : null,
              };
            }""",
            {"tx": float(spot["x"]), "tz": float(spot["z"])},
        ) or {}

        rem_before = plan_res.get("raw_remaining_before")
        rem_ok = (plan_res.get("arrived_before") is False) and (rem_before is not None and float(rem_before) >= 1.0)
        arrived_ok = bool(restored and after_res.get("arrived") is True and after_res.get("blocked") is False)
        rec_reason = after_res.get("recovery_reason")
        rec_delta = after_res.get("recovery_delta_m")
        rec_ok = (rec_reason == "already-safe") and (rec_delta is not None and float(rec_delta) <= 0.05)

        sample = {**plan_res, **after_res, "restored_near_tea": restored}
        ok = bool(plan_res.get("has_plan") is True and rem_ok and arrived_ok and rec_ok)
        return {"passed": ok, "sample": sample}
    except Exception as exc:
        _record_error(context, "endpoint_recovery", exc)
        return _missing_sample("endpoint_recovery", "probe_exception", str(exc))


def probe_interaction_identity(context: dict[str, Any]) -> dict[str, Any]:
    """Visit >= 2 real interaction points, require non-empty DOM prompt text & target_id, and 0 mismatches."""
    try:
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("interaction_identity", "game_handle_unavailable")
        _reset_probe_state(page)

        samples: list[dict[str, Any]] = []

        # Sample 1: wuyi-tea stall
        tea_spot = _fetch_spot(page, "wuyi-tea")
        if tea_spot and tea_spot.get("x") is not None:
            _restore_near_point(page, float(tea_spot["x"]), float(tea_spot["z"]), [1.8, 2.3, 2.8])
            page.wait_for_timeout(350)
            s1 = page.evaluate(
                """() => {
                  const btn = document.querySelector('#street-life-bar button, #interact-btn, #npc-hint');
                  const text = btn ? (btn.textContent || '').trim() : '';
                  const tid = btn?.getAttribute('data-street-action') || btn?.getAttribute('data-target-id') || btn?.getAttribute('data-action') || '';
                  const active = window.__game?.getActiveInteraction?.() || null;
                  const activeTid = active ? String(active.targetId || active.action || '').trim() : '';
                  const hasDom = Boolean(btn && btn.offsetParent !== null);
                  const hasDispatcher = Boolean(active && activeTid);
                  return {
                    label: 'wuyi_tea',
                    has_dom: hasDom,
                    has_dispatcher: hasDispatcher,
                    dispatcher_source: active?.source || null,
                    dom_text: text,
                    target_id: String(tid || '').trim(),
                    active_target_id: activeTid,
                    mismatch: (tid && activeTid && tid !== activeTid) ? 1 : 0,
                  };
                }"""
            )
            if isinstance(s1, dict):
                samples.append(s1)

        # Sample 2: 长沙口腔医院 front
        hosp_info = page.evaluate(
            """() => {
              const w = window.__game?.world;
              const dir = w?.getNearbyBuildingDirectory?.(-2630, 96, 80, 12) || [];
              const hosp = dir.find(b => String(b.id || '').includes('273260415') || String(b.name || '').includes('口腔医院'))
                || dir.find(b => String(b.name || '').includes('医院'));
              if (!hosp) return null;
              return {
                id: String(hosp.id || ''),
                name: String(hosp.name || ''),
                x: Number.isFinite(hosp.cx) ? Number(hosp.cx) : Number(hosp.x),
                z: Number.isFinite(hosp.cz) ? Number(hosp.cz) : Number(hosp.z),
                half: Math.max(Number(hosp.footprintWidthM) || 12, Number(hosp.footprintDepthM) || 12) * 0.5,
              };
            }"""
        )
        if isinstance(hosp_info, dict):
            _restore_near_point(page, float(hosp_info["x"]), float(hosp_info["z"]), [hosp_info["half"] + 2.5, hosp_info["half"] + 5.0])
            page.wait_for_timeout(350)
            s2 = page.evaluate(
                """() => {
                  const btn = document.querySelector('#street-life-bar button, #interact-btn, #npc-hint');
                  const text = btn ? (btn.textContent || '').trim() : '';
                  const tid = btn?.getAttribute('data-street-action') || btn?.getAttribute('data-target-id') || btn?.getAttribute('data-action') || '';
                  const active = window.__game?.getActiveInteraction?.() || null;
                  const activeTid = active ? String(active.targetId || active.action || '').trim() : '';
                  const hasDom = Boolean(btn && btn.offsetParent !== null);
                  const hasDispatcher = Boolean(active && activeTid);
                  return {
                    label: 'changsha_dental_hospital',
                    has_dom: hasDom,
                    has_dispatcher: hasDispatcher,
                    dispatcher_source: active?.source || null,
                    dom_text: text,
                    target_id: String(tid || '').trim(),
                    active_target_id: activeTid,
                    mismatch: (tid && activeTid && tid !== activeTid) ? 1 : 0,
                  };
                }"""
            )
            if isinstance(s2, dict):
                samples.append(s2)

        valid_samples = [
            s for s in samples
            if s.get("has_dom") and s.get("has_dispatcher") and bool(s.get("dom_text")) and bool(s.get("target_id")) and bool(s.get("active_target_id"))
        ]
        mismatch_count = sum(int(s.get("mismatch") or 0) for s in valid_samples)
        has_prompt_dom = len(valid_samples) >= 1
        ok = bool(has_prompt_dom and len(valid_samples) >= 2 and mismatch_count == 0)
        return {
            "passed": ok,
            "sample": {
                "has_prompt_dom": has_prompt_dom,
                "valid_samples": len(valid_samples),
                "total_samples": len(samples),
                "mismatch_count": mismatch_count,
                "samples": samples,
            },
        }
    except Exception as exc:
        _record_error(context, "interaction_identity", exc)
        return _missing_sample("interaction_identity", "probe_exception", str(exc))


def _select_food_chip(page: Any, field: str, value: str) -> bool:
    """Select a food customization radio/chip via real Playwright locator click on its label (no force=True)."""
    loc = page.locator(f'#shop-panel input[data-food-field="{field}"][value="{value}"]')
    if loc.count() == 0:
        return False
    target = loc.first
    if not target.is_checked():
        label_loc = page.locator(
            f'#shop-panel label.v7-chip:has(input[data-food-field="{field}"][value="{value}"])'
        )
        click_target = label_loc.first if label_loc.count() > 0 else target
        click_target.click(timeout=3_000)
        page.wait_for_timeout(150)
    return bool(target.is_checked())


def _earn_starter_delivery_on_page(page: Any) -> bool:
    """Run the real wuyi-walk-starter delivery flow on the current isolated page so balance reaches 8."""
    pickup = _probe_locations()["pickup"]
    if not _restore_near_point(page, pickup["x"], pickup["z"], [1.8, 2.3, 2.8]):
        return False
    phone_toggle = page.locator("#phone-toggle")
    phone_toggle.wait_for(state="visible", timeout=6_000)
    phone_toggle.click(timeout=5_000)
    delivery_app = page.locator('#smartphone-shell [data-phone-app="delivery"]')
    delivery_app.wait_for(state="visible", timeout=6_000)
    delivery_app.click(timeout=5_000)
    starter_card = page.locator('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"]')
    if starter_card.count() == 0:
        return False
    starter_card.first.wait_for(state="visible", timeout=8_000)
    starter_card.first.click(timeout=5_000)
    page.wait_for_function(
        """() => {
          const board = document.getElementById('delivery-board');
          return board?.dataset.deliveryRouteId === 'wuyi-walk-starter'
            && Boolean(board.dataset.deliveryRunId);
        }""",
        timeout=8_000,
    )
    _close_open_overlays(page)
    page.locator("#smartphone-shell").wait_for(state="hidden", timeout=3_000)
    deadline = time.monotonic() + 90.0
    last_replan = 0.0
    while time.monotonic() < deadline:
        snap = page.evaluate(
            """() => {
              const s = window.__game?.world?.getState?.() || {};
              const board = document.getElementById('delivery-board');
              const actionBtn = document.getElementById('delivery-action');
              const autoBtn = document.getElementById('auto-walk');
              const routeCard = document.getElementById('route-card');
              const r = window.__game?.getActiveRental?.() || {};
              const balEl = document.getElementById('wallet-balance');
              const bal = Number.isFinite(Number(r.balance))
                ? Number(r.balance)
                : (Number((balEl?.textContent || '0').replace(/[^0-9.-]/g, '')) || 0);
              return {
                stage: board?.getAttribute('data-delivery-stage') || '',
                wallet: bal,
                autoWalk: Boolean(s.autoWalk),
                routeCardHidden: Boolean(!routeCard || routeCard.hidden),
                autoVisible: Boolean(autoBtn && !autoBtn.hidden && !autoBtn.disabled && autoBtn.offsetParent !== null),
                autoText: autoBtn ? (autoBtn.textContent || '').trim() : '',
                actionVisible: Boolean(actionBtn && !actionBtn.hidden && actionBtn.offsetParent !== null),
                actionText: actionBtn ? (actionBtn.textContent || '').trim() : '',
              };
            }"""
        ) or {}
        if snap.get("stage") == "completed" and abs(float(snap.get("wallet") or 0) - 8.0) < 1e-6:
            return True
        now = time.monotonic()
        if snap.get("stage") == "ready" or (snap.get("actionVisible") and any(k in str(snap.get("actionText") or "") for k in ("交货", "送达", "完成"))):
            page.keyboard.press("KeyE")
            page.wait_for_timeout(120)
            if snap.get("actionVisible"):
                try:
                    page.locator("#delivery-action").click(timeout=1_000)
                except Exception:
                    pass
        elif (not snap.get("autoWalk") or "重新规划" in str(snap.get("autoText") or "")) and not snap.get("routeCardHidden"):
            if snap.get("autoVisible") and "暂停" not in str(snap.get("autoText") or "") and "停止" not in str(snap.get("autoText") or "") and (now - last_replan) >= 1.5:
                last_replan = now
                try:
                    page.locator("#auto-walk").click(timeout=1_500)
                except Exception:
                    pass
        page.wait_for_timeout(200)
    return False


def _open_shop_panel(page: Any) -> None:
    """Open #shop-panel via the real visible #phone-toggle -> [data-phone-app="garage"] entry."""
    shop_panel = page.locator("#shop-panel")
    if shop_panel.is_visible():
        return
    phone_shell = page.locator("#smartphone-shell")
    if not phone_shell.is_visible():
        phone_toggle = page.locator("#phone-toggle")
        phone_toggle.wait_for(state="visible", timeout=5_000)
        phone_toggle.click(timeout=3_000)
        phone_shell.wait_for(state="visible", timeout=3_000)
    garage_btn = page.locator('[data-phone-app="garage"]')
    garage_btn.wait_for(state="visible", timeout=5_000)
    garage_btn.click(timeout=3_000)
    shop_panel.wait_for(state="visible", timeout=3_000)


def probe_food_order(context: dict[str, Any]) -> dict[str, Any]:
    """Verify distance gate on pozi-tofu snack panel (>10m disabled + guide, <=3m enabled + real ¥6 deduction)."""
    page = None
    try:
        state, page = _stage_page(context, "food_order")
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("food_order", "game_handle_unavailable")
        _reset_probe_state(page)

        bal_start = _read_wallet_balance(page)
        if bal_start is None:
            return _missing_sample("food_order", "missing_balance")
        if abs(bal_start - 0.0) < 1e-6:
            if not _earn_starter_delivery_on_page(page):
                return _missing_sample("food_order", "starter_delivery_prereq_failed")
            _reset_probe_state(page)
            bal_start = _read_wallet_balance(page)
            if bal_start is None:
                return _missing_sample("food_order", "missing_balance_after_prereq")

        tofu_spot = _fetch_spot(page, "pozi-tofu")
        if not tofu_spot:
            return _missing_sample("food_order", "missing_food_spots")

        # Start outside the ordering radius with enough room for a multi-point route.
        target = {"tx": float(tofu_spot["x"]), "tz": float(tofu_spot["z"])}
        if not _restore_near_point(page, target["tx"], target["tz"], [24.0, 26.0, 28.0, 22.0], outdoor=True):
            return _missing_sample("food_order", "far_spawn_unavailable")
        dist_before_walk = page.evaluate(
            """({tx, tz}) => {
              const s = window.__game.world.getState();
              return Math.hypot(tx - s.x, tz - s.z);
            }""",
            target,
        )
        _open_shop_panel(page)

        nm_tab_far = page.locator('#shop-panel [data-economy-action="open-food"][data-sku="night-market"]')
        if nm_tab_far.count() > 0:
            nm_tab_far.first.click(timeout=3_000)
            page.wait_for_timeout(150)

        far_state = page.evaluate(
            """() => {
              const panel = document.getElementById('shop-panel');
              const buyBtn = panel
                ? (panel.querySelector('button[data-economy-action="buy-food"][data-sku="night-market"]')
                   || Array.from(panel.querySelectorAll('button')).find(b => /下单取票/.test(b.textContent || '')))
                : null;
              const guideBtn = panel ? panel.querySelector('button[data-economy-action="locate-shop"][data-sku="pozi-tofu"]') : null;
              const guideVisible = Boolean(guideBtn && guideBtn.offsetParent !== null);
              const panelOpenBeforeGuide = Boolean(panel && !panel.hidden && getComputedStyle(panel).display !== 'none');
              const reasonEl = panel ? panel.querySelector('.economy-disabled-reason') : null;
              const reasonVisible = Boolean(reasonEl && reasonEl.offsetParent !== null && (reasonEl.textContent || '').trim());
              return {
                panel_open: panelOpenBeforeGuide,
                buy_disabled: buyBtn ? Boolean(buyBtn.disabled) : null,
                has_far_reason: reasonVisible,
                has_guide_btn: guideVisible,
              };
            }"""
        ) or {}

        nav_clicked = False
        nav_target_id = None
        if far_state.get("has_guide_btn"):
            guide_btn = page.locator('#shop-panel button[data-economy-action="locate-shop"][data-sku="pozi-tofu"]')
            guide_btn.first.click(timeout=3_000)
            nav_clicked = True
            nav_target_id = page.evaluate(
                """async () => {
                  const g = window.__game;
                  let tid = null;
                  for (let i = 0; i < 200; i++) {
                    await new Promise(r => setTimeout(r, 150));
                    const ws = g?.world?.getState?.() || {};
                    tid = ws?.targetId || g?.route?.poiId || g?.pendingRoute?.poiId || null;
                    if (tid && String(tid).includes('pozi-tofu')) break;
                  }
                  return tid;
                }"""
            )

        far_check: dict[str, Any] = {
            **far_state,
            "nav_clicked": nav_clicked,
            "nav_target_id": nav_target_id,
        }

        # Wait for the shop's route request to settle before operating the route card.
        auto_btn = page.locator("#auto-walk")
        page.wait_for_function(
            """() => {
              const g = window.__game;
              const s = g.world.getState();
              return g.route?.poiId === 'commerce:pozi-tofu' && s.routePointCount > 1;
            }""",
            timeout=6_000,
        )
        far_check["route_point_count"] = page.evaluate("() => window.__game.world.getState().routePointCount")
        far_check["dist_before_walk"] = dist_before_walk
        _close_open_overlays(page)
        page.locator("#shop-panel").wait_for(state="hidden", timeout=3_000)
        auto_btn.click(timeout=2_000)
        try:
            page.wait_for_function("() => window.__game.world.getTravelState().autoWalk", timeout=3_000)
        except Exception:
            far_check["travel"] = page.evaluate("""() => {
              const w = window.__game.world;
              const {x, y, z, phase, blocked, autoWalk, routeIndex, mobility} = w.getTravelState();
              return {x, y, z, phase, blocked, autoWalk, routeIndex, mode: mobility.mode,
                      button: document.getElementById('auto-walk').textContent,
                      inside: Boolean(w.getVenueInteraction()?.inside),
                      toasts: Array.from(document.querySelectorAll("[id*=toast]"), e => e.textContent),
                      panel: document.body.dataset.panel, hidden: document.hidden};
            }""")
            return {"passed": False, "sample": {"far_check": far_check}}
        auto_walk_started = True
        # In addition to horizontal distance, the shop checks the stall's live floor.
        stall = _probe_locations()["stall"]
        cur = page.wait_for_function(
            """({tx, tz, stall}) => {
              const w = window.__game.world;
              const s = w.getTravelState();
              const dist = Math.hypot(tx - s.x, tz - s.z);
              const accessible = dist <= stall.radiusMeters
                && !w.getVenueInteraction()?.inside
                && w.findNearbyStreetLife(s.x, s.z, stall.radiusMeters)
                    .some(spot => spot.id === stall.id && Math.abs(spot.y - s.y) < 1.2);
              return accessible ? {dist, autoWalk: Boolean(s.autoWalk)} : false;
            }""",
            arg={**target, "stall": stall},
            timeout=28_000,
        ).json_value()
        dist_after_walk = cur["dist"]
        auto_walk_after = cur["autoWalk"]
        _open_shop_panel(page)

        nm_tab_near = page.locator('#shop-panel [data-economy-action="open-food"][data-sku="night-market"]')
        if nm_tab_near.count() > 0:
            nm_tab_near.first.click(timeout=3_000)
            page.wait_for_timeout(200)

        baba_selected = _select_food_chip(page, "itemId", "sugar-oil-baba")
        _select_food_chip(page, "portionId", "three")
        _select_food_chip(page, "flavorId", "brown-sugar")

        near_state = page.evaluate(
            """() => {
              const panel = document.getElementById('shop-panel');
              const isOpen = () => Boolean(panel && !panel.hidden && getComputedStyle(panel).display !== 'none');
              const buyBtn = panel
                ? (panel.querySelector('button[data-economy-action="buy-food"][data-sku="night-market"]')
                   || Array.from(panel.querySelectorAll('button')).find(b => /下单取票|下单|购买|取票/.test(b.textContent || '') && !b.hasAttribute('data-close')))
                : null;
              const reasonEl = panel ? panel.querySelector('.economy-disabled-reason') : null;
              const reason = reasonEl ? (reasonEl.textContent || '').trim() : '';
              const enabled = buyBtn ? !buyBtn.disabled : false;
              return {
                panel_open: isOpen(),
                buy_found: Boolean(buyBtn),
                buy_enabled: enabled,
                disabled_reason: reason,
              };
            }"""
        ) or {}

        if near_state.get("buy_found") and near_state.get("buy_enabled"):
            buy_btn = page.locator('#shop-panel button[data-economy-action="buy-food"][data-sku="night-market"]')
            if buy_btn.count() == 0:
                buy_btn = page.locator('#shop-panel button:not([data-close])').filter(has_text="下单取票")
            buy_btn.first.click(timeout=3_000)
            page.wait_for_timeout(300)

        near_check: dict[str, Any] = {
            **near_state,
            "baba_selected": bool(baba_selected),
            "dist_after_walk": dist_after_walk,
            "auto_walk_after": auto_walk_after,
            "auto_walk_started": bool(auto_walk_started),
        }
        bal_after = _read_wallet_balance(page)
        deducted_6 = bool((bal_after is not None) and abs((bal_start - bal_after) - 6.0) < 1e-6)
        _close_open_overlays(page)

        ok = bool(
            bal_start == 8.0
            and bal_after == 2.0
            and dist_before_walk > 10.0
            and dist_after_walk <= 10.0
            and auto_walk_started is True
            and far_check.get("nav_target_id") == "commerce:pozi-tofu"
            and far_check.get("buy_disabled") is True
            and far_check.get("has_far_reason") is True
            and far_check.get("has_guide_btn") is True
            and far_check.get("nav_clicked") is True
            and near_check.get("baba_selected") is True
            and near_check.get("buy_enabled") is True
            and deducted_6
        )
        return {
            "passed": ok,
            "sample": {
                "balance_before": bal_start,
                "balance_after": bal_after,
                "deducted_6": deducted_6,
                "dist_before_walk": dist_before_walk,
                "dist_after_walk": dist_after_walk,
                "auto_walk_started": bool(auto_walk_started),
                "action_source": "locator",
                "far_check": far_check,
                "near_check": near_check,
            },
        }
    except Exception as exc:
        _capture_failure(context, "food_order", exc, page=page)
        try:
            if page is not None:
                _close_open_overlays(page)
        except Exception as close_exc:
            _record_error(context, "food_order:close_overlays", close_exc)
        _record_error(context, "food_order", exc)
        return _missing_sample("food_order", "probe_exception", str(exc))


def probe_map_layout(context: dict[str, Any]) -> dict[str, Any]:
    """Desktop 1280x720: click POI in #map-panel, verify .poi-detail-actions button in viewport. Mobile 390x844: legend vs zoom '+' zero overlap."""
    try:
        state = _ensure_browser_sessions(context, ("desktop", "mobile"))
        dpage = state["desktop_page"]
        mpage = state["mobile_page"]
        if not _ensure_game_ready(dpage, state["base_url"]):
            return _missing_sample("map_layout", "desktop_game_handle_unavailable")
        if not _ensure_game_ready(mpage, state["base_url"]):
            return _missing_sample("map_layout", "mobile_game_handle_unavailable")
        state["mobile_loaded"] = True

        desktop_res = dpage.evaluate(
            """async () => {
              const btn = document.getElementById('minimap-button');
              if (!btn || btn.hidden) return { panel_visible: false, has_actions: false, in_viewport: false };
              btn.click();
              await new Promise(r => setTimeout(r, 250));
              const panel = document.getElementById('map-panel');
              const panelVisible = Boolean(panel && !panel.hidden && getComputedStyle(panel).display !== 'none');
              const poiItem = document.querySelector('#poi-list [data-poi-id], #poi-list li, #poi-list button');
              if (poiItem) {
                poiItem.click();
                await new Promise(r => setTimeout(r, 200));
              }
              const container = document.querySelector('#poi-detail .poi-detail-actions, #map-panel .poi-detail-actions');
              const cr = container ? container.getBoundingClientRect() : null;
              const isClippedByAncestor = (el, r) => {
                let p = el.parentElement;
                while (p && p !== document.body && p !== document.documentElement) {
                  const cs = getComputedStyle(p);
                  if (/(hidden|auto|scroll|clip)/.test(cs.overflowY) || /(hidden|auto|scroll|clip)/.test(cs.overflowX)) {
                    const pr = p.getBoundingClientRect();
                    if (r.top < pr.top - 1 || r.bottom > pr.bottom + 1 || r.left < pr.left - 1 || r.right > pr.right + 1) {
                      return true;
                    }
                  }
                  p = p.parentElement;
                }
                return false;
              };
              const buttons = container ? Array.from(container.querySelectorAll('button')).filter(b => b.offsetParent !== null) : [];
              const btnChecks = buttons.map(b => {
                const br = b.getBoundingClientRect();
                const inVp = br.width > 0 && br.height > 0 && br.top >= 0 && br.left >= 0 && br.bottom <= window.innerHeight && br.right <= window.innerWidth;
                const clipped = isClippedByAncestor(b, br);
                return { text: (b.textContent || '').trim().slice(0, 24), in_viewport: inVp, clipped, ok: inVp && !clipped };
              });
              const r = cr;
              const visible = Boolean(r && r.width > 0 && r.height > 0 && btnChecks.length > 0);
              const inViewport = visible
                ? (r.top >= -1 && r.left >= -1 && r.bottom <= window.innerHeight + 1 && r.right <= window.innerWidth + 1 && btnChecks.every(c => c.ok))
                : false;
              const closeBtn = document.querySelector('#map-panel [data-close], #map-panel .close-button, #map-close');
              if (closeBtn) closeBtn.click();
              return {
                vw: window.innerWidth,
                vh: window.innerHeight,
                panel_visible: panelVisible,
                poi_clicked: Boolean(poiItem),
                has_actions: visible,
                button_count: btnChecks.length,
                button_checks: btnChecks,
                action_rect: r ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) } : null,
                in_viewport: inViewport,
              };
            }"""
        )
        mobile_res = mpage.evaluate(
            """async () => {
              const btn = document.getElementById('minimap-button');
              if (btn && !btn.hidden) btn.click();
              await new Promise(r => setTimeout(r, 250));
              const legend = document.querySelector('.map-navigation-legend, #map-navigation-legend');
              const zoomPlus = document.querySelector('#map-zoom-controls button:first-child, button[data-map-zoom="in"], #map-zoom-in');
              const lr = legend ? legend.getBoundingClientRect() : null;
              const zr = zoomPlus ? zoomPlus.getBoundingClientRect() : null;
              const bothVisible = Boolean(lr && lr.width > 0 && lr.height > 0 && zr && zr.width > 0 && zr.height > 0);
              let overlapArea = null;
              if (bothVisible) {
                const ix = Math.max(0, Math.min(lr.right, zr.right) - Math.max(lr.left, zr.left));
                const iy = Math.max(0, Math.min(lr.bottom, zr.bottom) - Math.max(lr.top, zr.top));
                overlapArea = Math.round(ix * iy);
              }
              const closeBtn = document.querySelector('#map-panel [data-close], #map-panel .close-button, #map-close');
              if (closeBtn) closeBtn.click();
              return {
                vw: window.innerWidth,
                vh: window.innerHeight,
                both_visible: bothVisible,
                legend_rect: lr ? { left: Math.round(lr.left), top: Math.round(lr.top), right: Math.round(lr.right), bottom: Math.round(lr.bottom), width: Math.round(lr.width), height: Math.round(lr.height) } : null,
                zoom_rect: zr ? { left: Math.round(zr.left), top: Math.round(zr.top), right: Math.round(zr.right), bottom: Math.round(zr.bottom), width: Math.round(zr.width), height: Math.round(zr.height) } : null,
                overflow_x: document.documentElement.scrollWidth > window.innerWidth + 1,
                legend_zoom_overlap_area: overlapArea,
              };
            }"""
        )
        ok = bool(
            desktop_res
            and desktop_res.get("panel_visible") is True
            and desktop_res.get("has_actions") is True
            and desktop_res.get("in_viewport") is True
            and mobile_res
            and mobile_res.get("vw") == 390
            and mobile_res.get("both_visible") is True
            and mobile_res.get("legend_zoom_overlap_area") == 0
            and not mobile_res.get("overflow_x")
        )
        return {"passed": ok, "desktop": desktop_res, "mobile": mobile_res}
    except Exception as exc:
        _record_error(context, "map_layout", exc)
        return _missing_sample("map_layout", "probe_exception", str(exc))


def probe_ride_kind(context: dict[str, Any]) -> dict[str, Any]:
    """Open phone -> mobility app, toggle bike -> ebike -> bike, verify real rate text & selectedVehicle."""
    try:
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("ride_kind", "game_handle_unavailable")
        _reset_probe_state(page)

        phone_toggle = page.locator("#phone-toggle")
        phone_toggle.wait_for(state="visible", timeout=6_000)
        phone_toggle.click(timeout=5_000)
        page.wait_for_timeout(150)

        # Open mobility / ride app (shared-ride = 扫车出行)
        mobility_app = page.locator('#smartphone-shell [data-phone-app="shared-ride"], #smartphone-shell [data-phone-app="mobility"], #smartphone-shell [data-phone-app="ride"]')
        if mobility_app.count() > 0 and mobility_app.first.is_visible():
            mobility_app.first.click(timeout=4_000)
            page.wait_for_timeout(250)

        res = page.evaluate(
            r"""async () => {
              const bikeBtn = document.querySelector('[data-mobility-select="bike"]');
              const ebikeBtn = document.querySelector('[data-mobility-select="ebike"]');
              if (!bikeBtn || !ebikeBtn) {
                return { has_bike_btn: Boolean(bikeBtn), has_ebike_btn: Boolean(ebikeBtn), mismatch_count: 1, checks: [] };
              }
              const checks = [];
              const clickAndRead = async (kind) => {
                const liveBtn = document.querySelector(`[data-mobility-select="${kind}"]`);
                if (!liveBtn) {
                  checks.push({ kind, selected: null, billing_visible: false, rate_ok: false, billing: '', ok: false });
                  return;
                }
                liveBtn.click();
                await new Promise(r => setTimeout(r, 250));
                const shell = document.getElementById('smartphone-shell') || document.body;
                const billingEls = Array.from(shell.querySelectorAll('.v7-mobility-billing')).filter((el) => {
                  if (!el.isConnected) return false;
                  el.scrollIntoView?.({ block: 'nearest' });
                  const r = el.getBoundingClientRect();
                  const cs = getComputedStyle(el);
                  return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
                });
                const billingText = billingEls.map(el => (el.textContent || '').trim()).filter(Boolean).join(' | ');
                const billingVisible = billingEls.length > 0 && Boolean(billingText);
                const selectedEl = shell.querySelector('[data-selected-vehicle]') || document.querySelector('[data-selected-vehicle]');
                const selected = selectedEl ? selectedEl.dataset.selectedVehicle : null;
                const expectedSelected = kind === 'bike' ? 'shared-bike' : 'shared-ebike';
                const rateOk = billingVisible && (kind === 'bike'
                  ? /起步\s*2\s*长沙币\s*[（(]含\s*30\s*分钟[）)]/.test(billingText)
                  : /起步\s*3\s*长沙币\s*[（(]含\s*15\s*分钟[）)]/.test(billingText));
                const ok = rateOk && (selected === expectedSelected || selected === kind);
                checks.push({ kind, selected, billing_visible: billingVisible, rate_ok: rateOk, billing: billingText.slice(0, 80), ok });
              };
              await clickAndRead('bike');
              await clickAndRead('ebike');
              await clickAndRead('bike');
              const mismatchCount = checks.filter(c => !c.ok).length;
              return { has_bike_btn: true, has_ebike_btn: true, mismatch_count: mismatchCount, checks };
            }"""
        ) or {}
        _close_open_overlays(page)
        ok = bool(
            res.get("has_bike_btn") is True
            and res.get("has_ebike_btn") is True
            and res.get("mismatch_count") == 0
            and len(res.get("checks") or []) == 3
        )
        return {"passed": ok, "sample": res}
    except Exception as exc:
        _record_error(context, "ride_kind", exc)
        return _missing_sample("ride_kind", "probe_exception", str(exc))


def probe_hospital_clock(context: dict[str, Any]) -> dict[str, Any]:
    """Enter real 长沙口腔医院 indoor, verify medical text (no office lobby), verify real game clock delta > 0, exit."""
    try:
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("hospital_clock", "game_handle_unavailable")
        _reset_probe_state(page)

        hosp = page.evaluate(
            """() => {
              const w = window.__game?.world;
              const dir = w?.getNearbyBuildingDirectory?.(-2630, 96, 80, 12) || [];
              const h = dir.find(b => String(b.id || '').includes('273260415') || String(b.name || '').includes('口腔医院'))
                || dir.find(b => String(b.name || '').includes('医院'));
              if (!h) return null;
              return {
                x: Number.isFinite(h.cx) ? Number(h.cx) : Number(h.x),
                z: Number.isFinite(h.cz) ? Number(h.cz) : Number(h.z),
                half: Math.max(Number(h.footprintWidthM) || 12, Number(h.footprintDepthM) || 12) * 0.5,
              };
            }"""
        )
        if not isinstance(hosp, dict):
            return _missing_sample("hospital_clock", "missing_hospital_building")

        _restore_near_point(page, float(hosp["x"]), float(hosp["z"]), [hosp["half"] + 2.5, hosp["half"] + 5.0, hosp["half"] + 8.0])
        page.wait_for_timeout(250)
        enter_btn = page.locator('#street-life-bar [data-street-action="venue-enter"], #interact-btn').first
        if enter_btn.count() > 0 and enter_btn.is_visible():
            try:
                enter_btn.click(timeout=2_000)
            except Exception:
                page.keyboard.press("KeyE")
        else:
            page.keyboard.press("KeyE")
        page.wait_for_timeout(400)

        indoor = page.evaluate(
            """async () => {
              const g = window.__game;
              const w = g?.world;
              let vi = w?.getVenueInteraction?.() || {};
              for (let i = 0; i < 12; i++) {
                if (vi.inside === true) break;
                await new Promise(r => setTimeout(r, 200));
                vi = w?.getVenueInteraction?.() || {};
              }
              const readGameClock = () => {
                if (typeof w?.getTimeOfDay === 'function') return Number(w.getTimeOfDay());
                const ws = w?.getState?.() || {};
                for (const k of ['clockMinutes', 'timeOfDay', 'timeHours', 'hour', 'simTime']) {
                  if (ws[k] !== null && ws[k] !== undefined && Number.isFinite(Number(ws[k]))) return Number(ws[k]);
                }
                const clk = ws.clock;
                if (clk && Number.isFinite(Number(clk.hour))) {
                  return Number(clk.hour) + (Number.isFinite(Number(clk.minute)) ? Number(clk.minute) / 60 : 0);
                }
                return null;
              };
              const c0 = readGameClock();
              await new Promise(r => setTimeout(r, 3500));
              const c1 = readGameClock();
              const bodyText = (document.body?.innerText || '');
              const hasMedical = /口腔|医院|门诊|挂号|诊室|导诊/.test(bodyText);
              const noOfficeLobby = !bodyText.includes('写字楼首层大堂');
              const rawDelta = (c0 !== null && c1 !== null) ? (((c1 - c0) % 24 + 24) % 24) : null;
              return {
                inside: Boolean(vi.inside),
                venue_name: String(vi.venue?.name || vi.venueName || ''),
                has_medical: hasMedical,
                no_office_lobby: noOfficeLobby,
                clock_before: c0,
                clock_after: c1,
                game_clock_delta: rawDelta !== null ? Number(rawDelta.toFixed(6)) : null,
              };
            }"""
        ) or {}

        # Exit door via visible exit interaction UI only (no direct exitVenue fallback)
        exit_btn = page.locator('#street-life-bar [data-street-action="venue-exit"], #street-life-bar [data-action="venue-exit"]').first
        has_exit_ui = exit_btn.count() > 0 and exit_btn.is_visible()
        if has_exit_ui:
            exit_btn.click(timeout=2_500)
            page.wait_for_timeout(300)
        inside_after_exit = bool(page.evaluate("() => Boolean(window.__game?.world?.getVenueInteraction?.()?.inside)"))

        delta = indoor.get("game_clock_delta")
        ok = bool(
            indoor.get("inside") is True
            and indoor.get("has_medical") is True
            and indoor.get("no_office_lobby") is True
            and delta is not None
            and 0.0 < float(delta) <= 4.0
            and has_exit_ui is True
            and inside_after_exit is False
        )
        return {"passed": ok, "sample": {**indoor, "has_exit_ui": has_exit_ui, "inside_after_exit": inside_after_exit}}
    except Exception as exc:
        _record_error(context, "hospital_clock", exc)
        return _missing_sample("hospital_clock", "probe_exception", str(exc))


def probe_spawn_tea(context: dict[str, Any]) -> dict[str, Any]:
    """Strictly assert finite pitch in [0.0, 0.15], night-shot 8m facing wuyi-tea, size > 10KB & luma_std > 5."""
    page = None
    try:
        import math
        from PIL import Image  # type: ignore

        state, page = _stage_page(context, "spawn_tea")
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("spawn_tea", "game_handle_unavailable")
        _reset_probe_state(page)

        meta = page.evaluate(
            """() => {
              const g = window.__game;
              const ws = g?.world?.getState?.() || {};
              const initPitch = (window.__r16InitialSpawnPitch !== undefined && Number.isFinite(Number(window.__r16InitialSpawnPitch)))
                ? Number(window.__r16InitialSpawnPitch)
                : ((ws.pitch !== null && ws.pitch !== undefined && Number.isFinite(Number(ws.pitch))) ? Number(ws.pitch) : null);
              return {
                pitch: initPitch,
                y: Number.isFinite(Number(ws.y)) ? Number(ws.y) : null,
              };
            }"""
        ) or {}
        tea_spot = _fetch_spot(page, "wuyi-tea")
        if tea_spot and tea_spot.get("x") is not None:
            page.evaluate("() => { if (typeof window.__game?.setTestTime === 'function') window.__game.setTestTime(20.5); }")
            _restore_near_point(page, float(tea_spot["x"]), float(tea_spot["z"]), [8.0])
            page.wait_for_timeout(400)

        out_dir = _out_dir(context)
        out_dir.mkdir(parents=True, exist_ok=True)
        shot_path = out_dir / "spawn_tea_desktop.png"
        page.screenshot(path=str(shot_path), timeout=20_000)
        size = shot_path.stat().st_size if shot_path.is_file() else 0

        luma_std = 0.0
        if size > 0:
            img = Image.open(shot_path).convert("RGB").resize((64, 36))
            pixels = list(img.getdata())
            n = len(pixels) or 1
            ls = [0.2126 * r + 0.7152 * g + 0.0722 * b for r, g, b in pixels]
            mean = sum(ls) / n
            luma_std = round(math.sqrt(max(0.0, sum((v - mean) ** 2 for v in ls) / n)), 2)

        pitch = meta.get("pitch")
        pitch_ok = (pitch is not None) and (0.0 <= float(pitch) <= 0.15)
        ok = bool(pitch_ok and size > 10_240 and luma_std > 5.0)
        return {
            "passed": ok,
            "pitch": pitch,
            "pitch_ok": pitch_ok,
            "luma_std": luma_std,
            "screenshot_path": str(shot_path),
            "screenshot_bytes": size,
            "note": "Night 8m shot saved to out_dir for visual review.",
        }
    except Exception as exc:
        _capture_failure(context, "spawn_tea", exc, page=page)
        _record_error(context, "spawn_tea", exc)
        return _missing_sample("spawn_tea", "probe_exception", str(exc))


def probe_ultra_rain(context: dict[str, Any]) -> dict[str, Any]:
    """Switch to quality='high' + weather='rain', assert rain_instances > 0, sample >=60 RAF frames (p50<=33.3, p95<=50)."""
    try:
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("ultra_rain", "game_handle_unavailable")
        _reset_probe_state(page)

        res = page.evaluate(
            """async () => {
              const g = window.__game;
              const w = g?.world;
              try {
                if (typeof w?.setQuality === 'function') w.setQuality('high');
                if (typeof w?.setWeather === 'function') w.setWeather('rain');
              } catch {}
              await new Promise(r => setTimeout(r, 400));
              return await new Promise((resolve) => {
                const deltas = [];
                let last = performance.now();
                const timer = setTimeout(() => {
                  const rs = w?.getRenderStats?.() || {};
                  const ws = w?.getState?.() || {};
                  resolve({
                    weather: ws.weather || (typeof w?.getWeather === 'function' ? w.getWeather() : null),
                    rain_instances: Number(rs.rainInstances ?? ws.rainInstances ?? 0),
                    frame_count: deltas.length,
                    p50_ms: 999,
                    p95_ms: 999,
                    timed_out: true,
                  });
                }, 10000);
                const step = (now) => {
                  deltas.push(now - last);
                  last = now;
                  if (deltas.length >= 60) {
                    clearTimeout(timer);
                    const sorted = deltas.slice().sort((a, b) => a - b);
                    const p50 = sorted[Math.floor(sorted.length * 0.5)];
                    const p95 = sorted[Math.floor(sorted.length * 0.95)];
                    const rs = w?.getRenderStats?.() || {};
                    const ws = w?.getState?.() || {};
                    const weather = ws.weather || (typeof w?.getWeather === 'function' ? w.getWeather() : null);
                    const rainInstances = Number(
                      rs.rainInstances
                      ?? rs.rainCount
                      ?? rs.weather?.rainCount
                      ?? rs.weather?.instances
                      ?? ws.rainInstances
                      ?? ws.rainCount
                      ?? ws.weatherStats?.rainCount
                      ?? 0
                    );
                    resolve({
                      weather,
                      rain_instances: rainInstances,
                      frame_count: deltas.length,
                      p50_ms: Number(p50.toFixed(2)),
                      p95_ms: Number(p95.toFixed(2)),
                    });
                    return;
                  }
                  requestAnimationFrame(step);
                };
                requestAnimationFrame(step);
              });
            }"""
        ) or {}
        ok = bool(
            res.get("weather") == "rain"
            and int(res.get("rain_instances") or 0) > 0
            and int(res.get("frame_count") or 0) >= 60
            and float(res.get("p50_ms", 999)) <= 33.3
            and float(res.get("p95_ms", 999)) <= 50.0
        )
        return {"passed": ok, "sample": res}
    except Exception as exc:
        _record_error(context, "ultra_rain", exc)
        return _missing_sample("ultra_rain", "probe_exception", str(exc))


STAGES = {
    "dist_integrity": probe_dist_integrity,
    "route_json_integrity": probe_route_json_integrity,
    "welcome_first_click": probe_welcome_first_click,
    "first_reveal_frame": probe_first_reveal_frame,
    "gpu_d3d11": probe_gpu_d3d11,
    "desktop_point_lights": probe_desktop_point_lights,
    "mobile_point_lights": probe_mobile_point_lights,
    "walk_delivery": probe_walk_delivery,
    "endpoint_recovery": probe_endpoint_recovery,
    "interaction_identity": probe_interaction_identity,
    "food_order": probe_food_order,
    "map_layout": probe_map_layout,
    "ride_kind": probe_ride_kind,
    "hospital_clock": probe_hospital_clock,
    "spawn_tea": probe_spawn_tea,
    "ultra_rain": probe_ultra_rain,
    "zero_runtime_errors": probe_zero_runtime_errors,
    "dist_recheck": probe_dist_recheck,
}


def run_stages(context: dict[str, Any]) -> dict[str, Any]:
    results: dict[str, Any] = {}
    try:
        for name, fn in STAGES.items():
            try:
                before_stage(context, name)
                results[name] = fn(context)
            finally:
                after_stage(context, name)
        return results
    finally:
        close_sessions(context)
