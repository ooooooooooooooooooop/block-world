"""R17 gate. Each probe owns fresh browser contexts, including each supply case."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import importlib.util
import math
from pathlib import Path
import re
import time
from typing import Any
from urllib.parse import urljoin, urlsplit
from uuid import uuid4

_spec = importlib.util.spec_from_file_location("r17_legacy", Path(__file__).with_name("r16.py"))
legacy = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(legacy)
core = legacy._load_core({})
_missing_sample = legacy._missing_sample
_record_error = legacy._record_error
_close_open_overlays = legacy._close_open_overlays
_read_wallet_balance = legacy._read_wallet_balance
_fetch_spot = legacy._fetch_spot
_capture_failure = legacy._capture_failure
_select_food_chip = legacy._select_food_chip
_open_shop_panel = legacy._open_shop_panel
_probe_locations = legacy._probe_locations
_out_dir = legacy._out_dir
_ensure_browser_sessions = legacy._ensure_browser_sessions
_stage_page = legacy._stage_page
close_sessions = legacy.close_sessions


def _url(context):
    if context["target"] == "public":
        if context["base_url"] != core.R17_PUBLIC:
            raise ValueError("unexpected public origin")
        return core.R17_PUBLIC + "?debug=1"
    if context["target"] != "local":
        raise ValueError("unknown target")
    url = context.get("base_url") or legacy._ensure_static_server(context)
    if not core._origin(url, "local"):
        raise ValueError("unexpected local origin")
    return url


def before_stage(context, name):
    state = context.setdefault("_r16_session", {})
    if any(state.get(k) is not None for k in ("desktop_page", "mobile_page", "desktop_ctx", "mobile_ctx")):
        raise RuntimeError("previous stage retained a browser context")
    if name in ("route_json_integrity", "zero_runtime_errors"):
        return
    state["base_url"] = _url(context)
    if context["target"] == "public" and context.get("diagnostics") is not None:
        context["diagnostics"].allowed_origins = (core.R17_PUBLIC,)
    if "browser" not in state:
        from playwright.sync_api import sync_playwright
        state["playwright"] = sync_playwright().start()
        state["browser"] = core.launch_hardware_edge_d3d11(state["playwright"])
    state["mobile_emulated"] = True
    context["_page_factory"] = _new_page
    # Legacy --only exercises partial initialization and teardown of both contexts.
    legacy_only = context.get("only") and "device" not in context
    if name == "map_layout" or legacy_only:
        devices = ("desktop", "mobile")
    elif name in CASES:
        devices = _devices(context)
    else:
        devices = ("mobile" if name == "mobile_point_lights" else "desktop",)
    _ensure_browser_sessions(context, devices)
    if name == "mobile_point_lights":
        context["active_page"] = state["mobile_page"]


def _devices(context):
    device = context.get("device")
    return ("desktop", "mobile") if device is None else (device,)


@contextmanager
def _timed(context, phase):
    timings = context.get("timings_s")
    if timings is None:
        yield
        return
    outer = context.get("_phase")
    context["_phase"] = phase
    start = time.perf_counter()
    try:
        yield
    finally:
        elapsed = time.perf_counter() - start
        timings[phase] += elapsed
        if outer:
            timings[outer] -= elapsed
        context["_phase"] = outer


def _new_page(context, device):
    with _timed(context, "build_page"):
        return _create_page(context, device)


def _create_page(context, device):
    state = context["_r16_session"]
    mobile = device == "mobile"
    old = state.get(device + "_ctx")
    if old:
        old.close()
    ctx = state["browser"].new_context(
        viewport=legacy.MOBILE_VIEWPORT if mobile else legacy.DESKTOP_VIEWPORT,
        device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile,
        service_workers="block", extra_http_headers={"Cache-Control": "no-cache"})
    state[device + "_ctx"] = ctx
    page = ctx.new_page()
    state[device + "_page"] = page
    context["active_page"] = page
    core.attach_error_listeners(page, state.setdefault("page_errors", []), device)
    page.set_default_timeout(8000)
    if "timings_s" in context:
        page._r18_timings = context
        # Instrument this page only. Implicit Playwright auto-waits remain operation time.
        for method in ("wait_for_function", "wait_for_timeout", "wait_for_selector", "goto", "screenshot"):
            phase = "capture" if method == "screenshot" else "wait"
            setattr(page, method, _timed(context, phase)(getattr(page, method)))
    expected = urlsplit(state["base_url"])
    def guard(route):
        u = urlsplit(route.request.url)
        if (u.scheme, u.netloc) != (expected.scheme, expected.netloc) and (
                route.request.is_navigation_request() or u.hostname in ("127.0.0.1", "::1", "localhost")
                or u.path.lstrip("/") in core.R17_ENTRIES or u.path.startswith("/assets/bundles/")):
            _record_error(context, "origin", u.netloc)
            route.abort()
        else:
            route.continue_()
    ctx.route("**/*", guard)
    responses = {}
    def observe(response):
        path = urlsplit(response.url).path.lstrip("/")
        if path in core.R17_ENTRIES or path.startswith("assets/bundles/") and path.endswith(".js"):
            responses.setdefault(path, []).append(response)
    page.on("response", observe)
    state[device + "_responses"] = responses
    return page


def after_stage(context, name):
    state = context["_r16_session"]
    for device in ("desktop", "mobile"):
        ctx = state.pop(device + "_ctx", None)
        state.pop(device + "_page", None)
        state.pop(device + "_responses", None)
        state.pop(device + "_entries", None)
        if ctx:
            try:
                ctx.close()
            except Exception as exc:
                _record_error(context, name + ":cleanup", exc)
    if name == "dist_recheck" and state.get("page_errors"):
        _record_error(context, name, "page error during gate")
    context["active_page"] = None


def _observed(context, device):
    state = context["_r16_session"]
    page = state[device + "_page"]
    if not core._origin(page.url, context["target"]) or urlsplit(page.url).netloc != urlsplit(state["base_url"]).netloc:
        raise ValueError("origin mismatch: " + page.url)
    info_url = urljoin(state["base_url"], "build-info.json")
    response = page.request.get(info_url, max_redirects=0, timeout=10000)
    if response.status != 200 or response.url != info_url:
        raise ValueError("build-info unavailable")
    info = response.json()
    entries = {}
    paths = dict(zip(core.R17_ENTRIES, core.R17_ENTRIES))
    if info.get("bundled") is True:
        pair = page.evaluate("""() => {
          const entry=document.querySelector('script[type=module][data-app-entry]');
          if(!entry) return [];
          return [entry.src,entry.dataset.appEntry].map(x=>new URL(x,document.baseURI).href);
        }""")
        if len(pair) != 2 or len(set(pair)) != 2 or any(
                not url.startswith(urljoin(state["base_url"], "assets/bundles/")) for url in pair):
            raise ValueError("invalid bundle entry URLs")
        paths = dict(zip(core.R17_ENTRIES, [urlsplit(url).path.lstrip("/") for url in pair]))
    state[device + "_entries"] = paths
    for key, path in paths.items():
        loaded = state[device + "_responses"].get(path, [])
        if not loaded or any(r.status != 200 or r.request.resource_type != "script" for r in loaded):
            raise ValueError("missing entry script: " + path)
        hashes = {hashlib.sha256(r.body()).hexdigest() for r in loaded}
        if len(hashes) != 1:
            raise ValueError("mixed entry scripts: " + path)
        entries[key] = hashes.pop()
    return dict(version=info["version"], commit=info["commit"], entries=entries)


def _build(context, name):
    result = legacy.STAGES[name](context)
    state = context["_r16_session"]
    page = state["desktop_page"]
    result.update(url=state["base_url"], observed_build={})
    try:
        _ready(page, state["base_url"])
        result.update(url=page.url, observed_build=_observed(context, "desktop"))
        result["entry_paths"] = state["desktop_entries"]
        if result["observed_build"] != core.r17_build(Path(context["dist_dir"])):
            raise ValueError("build mismatch")
    except Exception as exc:
        result.update(passed=False, error=str(exc), url=page.url)
    return result


def _wait_for(locator, **options):
    with _timed(getattr(locator.page, "_r18_timings", {}), "wait"):
        locator.wait_for(**options)


def _press(page, selector):
    button = page.locator(selector).first
    if page.evaluate("navigator.maxTouchPoints > 0"):
        button.tap(timeout=6000)
    else:
        button.click(timeout=6000)


def _ready(page, url):
    if page.url == "about:blank":
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
    if urlsplit(page.url).netloc != urlsplit(url).netloc:
        raise RuntimeError("redirected game")
    if page.locator("#minimap-button").is_visible():
        page.wait_for_function("() => Boolean(window.__game?.world)")
        return True
    _press(page, "#start-button")
    _wait_for(page.locator("#character-next:visible, #character-nickname:visible, #minimap-button:visible").first, timeout=35000)
    if page.locator("#character-next").is_visible():
        _press(page, "#character-next")
    if not page.locator("#minimap-button").is_visible():
        page.locator("#character-nickname").fill("R17Gate", timeout=10000)
        _press(page, "#character-confirm")
    _wait_for(page.locator("#minimap-button"), timeout=35000)
    page.wait_for_function("() => Boolean(window.__game?.world)", timeout=10000)
    return True


# Only this private module instance uses the R17 local/public navigation helper.
legacy._ensure_game_ready = _ensure_game_ready = _ready


def _reset_probe_state(page):
    _close_open_overlays(page)
    if page.locator("#cancel-route").is_visible():
        _press(page, "#cancel-route")
    page.wait_for_function("""() => {
      const s = window.__game.world.getState();
      return s.mobility.mode === 'walk' && !s.autoWalk && s.routePointCount === 0;
    }""", timeout=4000)


def _plan(page):
    _press(page, "#minimap-button")
    if page.locator("#map-sheet-toggle[aria-expanded=false]").is_visible():
        _press(page, "#map-sheet-toggle")
    page.locator("#poi-search").fill("湘韵茶铺")
    _press(page, '#poi-list [data-poi-id="wuyi-tea"]')
    _press(page, "#poi-detail .poi-route-button")
    _wait_for(page.locator("#auto-walk"), timeout=15000)


def _walk(page, hospital=False):
    if hospital:
        # The actual starter handoff is alongside the dental hospital.
        _delivery(page)
        page.wait_for_function("""() => {
          const v=window.__game.world.getVenueInteraction();
          return v && !v.inside && v.venue.name.includes('口腔医院');
        }""")
        return
    _plan(page)
    _press(page, "#auto-walk")
    deadline = time.monotonic() + 120
    for attempt in range(3):
        remaining = int((deadline - time.monotonic()) * 1000)
        if remaining <= 0:
            raise TimeoutError("tea walk exceeded 120s")
        travel = page.wait_for_function("""() => {
          const t=window.__game.world.getTravelState();
          if(t.arrived === true) return t;
          const button=document.querySelector('#auto-walk');
          return !t.autoWalk && t.phase==='blocked' && button && !button.disabled &&
            button.innerText.trim()==='重新规划路线' ? t : false;
        }""", timeout=remaining).json_value()
        if travel["arrived"]:
            return
        if attempt == 2:
            raise RuntimeError(f"tea walk still blocked: {travel}")
        _press(page, "#auto-walk:visible:enabled")
        page.wait_for_function("""version => {
          const t=window.__game.world.getTravelState();
          return t.routeVersion!==version && (t.autoWalk || t.arrived);
        }""", arg=travel["routeVersion"], timeout=min(15000, max(1, int((deadline-time.monotonic())*1000))))


def probe_welcome_first_click(context):
    state = context["_r16_session"]
    page = state["desktop_page"]
    page.goto(state["base_url"], wait_until="domcontentloaded")
    start = time.monotonic()
    _wait_for(page.locator("#start-button:enabled"))
    preload = page.evaluate("() => document.querySelector('#welcome').dataset.bootState === 'ready'")
    _press(page, "#start-button")
    queued = page.evaluate("""() => new Promise(resolve => requestAnimationFrame(()=>resolve(
        Boolean(document.querySelector('#character-editor:not([hidden]), #minimap-button:not([hidden])') ||
        document.querySelector('#start-button')?.innerText.includes('自动进入') ||
        document.querySelector('#welcome-boot-status')?.textContent.includes('准备') ||
        document.querySelector('#start-button')?.getAttribute('aria-busy')==='true'))))""")
    _wait_for(page.locator("#character-editor:visible, #minimap-button:visible").first, timeout=30000)
    sample = dict(click_count=1, enter_count=1, preload_done_at_click=preload, next_raf_queued_or_entered=queued,
                  creator_reached_at_ms=int((time.monotonic()-start)*1000))
    return {**legacy._load_r15_helpers(context).evaluate_welcome_first_click(sample), "sample": sample}


def _locate_starter_pickup(page):
    # A far offer only starts asynchronous navigation. Confirm the actual
    # pickup route before leaving the phone, including on the return trip.
    _press(page, '.delivery-offer-card[data-delivery-route="wuyi-walk-starter"][data-delivery-pickup="far"]')
    page.wait_for_function("""() => {
      const s = window.__game.world.getTravelState();
      return s.targetId === 'delivery:wuyi-walk-starter:pickup' && s.remainingMeters > 0;
    }""", timeout=15000)
    if page.locator("#phone-close-button").is_visible():
        _press(page, "#phone-close-button")
    _wait_for(page.locator("#smartphone-shell"), state="hidden", timeout=6000)


def _delivery(page, evidence=None, *, expected_initial=0):
    start = time.monotonic()
    initial = _read_wallet_balance(page)
    _press(page, "#phone-toggle")
    _press(page, '[data-phone-app="delivery"]')
    card = page.locator('.delivery-offer-card[data-delivery-route="wuyi-walk-starter"]').first
    reward = _amount(card.locator(".delivery-offer-reward").inner_text())
    _locate_starter_pickup(page)
    started = False
    run = None
    arrival = None
    idle_since = None
    while time.monotonic() - start <= 90:
        snap = page.evaluate("""() => {
          const t=window.__game.world.getTravelState(), b=document.querySelector('#delivery-board').dataset;
          return {...b, routeVersion:t.routeVersion,targetId:t.targetId,remainingMeters:t.remainingMeters,
            arrived:t.arrived,autoWalk:t.autoWalk,balance:window.__game.getActiveRental().balance};
        }""")
        # A previous receipt can remain visible while walking to the next pickup.
        if snap["deliveryStage"] == "completed" and run:
            if not started or initial != expected_initial or snap["balance"] != initial + reward or reward != 8:
                raise ValueError(f"delivery closure inconsistent: {snap}")
            if evidence is not None:
                if not arrival:
                    raise ValueError("missing same-route arrival")
                evidence.finish(dict(**arrival, pickedUp=bool(run), reward=reward, balance=snap["balance"]))
            return dict(runId=run, balance_before=initial, balance_after=snap["balance"],
                        auto_walk_started=started, elapsed_s=time.monotonic()-start, completed=True)
        if snap.get("deliveryRunId"):
            if snap["deliveryRouteId"] != "wuyi-walk-starter" or run and run != snap["deliveryRunId"]:
                raise ValueError("delivery run changed")
            run = snap["deliveryRunId"]
        if evidence is not None and not run and not evidence.actions and snap.get("targetId") and (snap.get("remainingMeters") or 0)>0:
            evidence.begin(snap["targetId"], dict(snap, pickedUp=bool(run)))
        if evidence is not None and evidence.actions and snap["arrived"] and snap["remainingMeters"] == 0:
            if snap["targetId"] == evidence.actions[0]["targetId"]:
                arrival = {k:snap[k] for k in ("routeVersion","targetId","remainingMeters","arrived")}
        started |= snap["autoWalk"] is True
        # Pickup requires explicit acceptance. Active runs can auto-settle.
        if snap["autoWalk"] or not snap["targetId"]:
            idle_since = None
        elif idle_since is None:
            idle_since = time.monotonic()
        elif time.monotonic() - idle_since >= 1:
            # Only act after the route remains stationary across multiple frames.
            if (not run and snap["arrived"]) or (run and snap["deliveryStage"] == "ready"):
                # A delayed generic interact can enter the adjacent hospital
                # after auto-settlement. Bind the fallback to this delivery.
                _press(page, "#phone-toggle")
                _press(page, '[data-phone-app="delivery"]')
                action = ('#delivery-board[data-delivery-stage="ready"] #delivery-action'
                          if run else '.delivery-offer-card[data-delivery-route="wuyi-walk-starter"][data-delivery-pickup="ready"]')
                if page.locator(action).first.is_visible():
                    _press(page, action)
                if page.locator("#phone-close-button").is_visible():
                    _press(page, "#phone-close-button")
            elif snap["targetId"] and not snap["arrived"] and page.locator("#auto-walk:visible:enabled").count():
                _press(page, "#auto-walk")
            idle_since = None
        page.wait_for_timeout(50)
    raise TimeoutError(f"starter delivery exceeded 90s: {page.evaluate('() => window.__game.world.getTravelState()')}")


def _earn_starter_delivery_on_page(page):
    return _delivery(page)["completed"]


def probe_walk_delivery(context):
    state = context["_r16_session"]
    page = state["desktop_page"]
    _ready(page, state["base_url"])
    sample = _delivery(page)
    return dict(passed=sample["elapsed_s"] <= 90, sample=sample)


def probe_endpoint_recovery(context):
    state = context["_r16_session"]
    p = state["desktop_page"]
    _ready(p, state["base_url"])
    _plan(p)
    before = p.evaluate("() => window.__game.world.getTravelState()")
    _press(p, "#auto-walk")
    p.wait_for_function("() => window.__game.world.getTravelState().arrived", timeout=45000)
    def read_pos():
        return p.evaluate("() => {const s=window.__game.world.getState();return {x:s.x,z:s.z,blocked:s.blocked}}")
    a = read_pos()
    _press(p, "#phone-toggle")
    _press(p, '[data-phone-app="settings"]')
    _press(p, '#smartphone-shell button:has-text("安全脱困")')
    _wait_for(p.get_by_text("当前位置已处于开阔安全处", exact=False).first)
    b = read_pos()
    delta = math.hypot(a["x"]-b["x"], a["z"]-b["z"])
    return dict(passed=before["remainingMeters"]>=1 and not before["arrived"] and not a["blocked"] and delta<=.05,
                sample=dict(before=before, arrived=a, after=b, recovery_delta_m=delta, recovery_reason="already-safe"))


def probe_interaction_identity(context):
    state = context["_r16_session"]
    page = state["desktop_page"]
    _ready(page, state["base_url"])
    samples = []
    for hospital in (False, True):
        if hospital:
            page = _new_page(context, "desktop")
            _ready(page, state["base_url"])
        _walk(page, hospital)
        selector = '#street-life-actions button[aria-keyshortcuts="E"]:visible'
        # A live locator can resolve to a different button on each frame.
        sample = page.locator(selector).evaluate("""button => ({
          active:window.__game.getActiveInteraction(), action:button.dataset.streetAction,
          target:button.dataset.targetId || button.dataset.value, text:button.innerText
        })""")
        active, action, target, text = (sample[k] for k in ("active", "action", "target", "text"))
        if hospital:
            venue = page.evaluate("() => window.__game.world.getVenueInteraction().venue")
            if target == venue.get("portalId") and target:
                target = venue["id"]
                if active and active["targetId"] == venue["portalId"]:
                    active = dict(active, targetId=target, portalId=venue["portalId"])
        page.keyboard.press("KeyE")
        if hospital:
            page.wait_for_function("() => window.__game.world.getVenueInteraction()?.inside")
            opened = page.evaluate("() => window.__game.world.getVenueInteraction().venue.id")
        else:
            opened = page.locator("#shop-panel [data-tea-anchor]").get_attribute("data-tea-anchor")
            _press(page, '[data-close="shop-panel"]')
        samples.append(dict(active=active, text=text, action=action, targetId=target, opened=opened))
    return dict(passed=all(s["active"] and s["targetId"] and s["targetId"] == s["opened"]
                           and s["action"] == s["active"]["action"]
                           and s["active"]["targetId"] == s["targetId"]
                           for s in samples), sample=samples)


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
        # Reach the neighborhood with ordinary map controls before the timed
        # near/far check. The shop guide still has to plan a separate route.
        _press(page, "#minimap-button")
        page.locator("#poi-search").fill("坡子街炸豆腐")
        _press(page, '#poi-list [data-poi-id="pozi-tofu"]')
        _press(page, "#poi-detail .poi-route-button")
        _press(page, "#auto-walk")
        approach_deadline = time.monotonic() + 420
        last_stop = None
        detours = 0
        while time.monotonic() < approach_deadline:
            approach = page.evaluate("""({tx,tz}) => {
              const s=window.__game.world.getTravelState();
              return {walking:s.autoWalk, gap:Math.hypot(tx-s.x,tz-s.z),
                      target:s.targetId, blocked:s.blocked, remaining:s.remainingMeters};
            }""", target)
            if approach["gap"] < 18:
                if approach["walking"]:
                    _press(page, "#auto-walk")
                break
            if not approach["walking"] and page.locator("#auto-walk:visible:enabled").count():
                # Replanning at the same blocked crossing can select the same
                # road again. Step sideways before requesting another route.
                if approach["blocked"]:
                    if last_stop is not None and abs(last_stop - approach["gap"]) < 2:
                        direction = ("a", "d", "d", "a")[detours % 4]
                        detours += 1
                        page.keyboard.down(direction)
                        try:
                            page.wait_for_timeout(1500)
                        finally:
                            page.keyboard.up(direction)
                    last_stop = approach["gap"]
                _press(page, "#auto-walk")
                page.wait_for_timeout(1000)
            page.wait_for_timeout(300)
        else:
            raise TimeoutError(f"unable to reach the market neighborhood: {approach}")
        _reset_probe_state(page)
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
              const guideBtn = panel ? panel.querySelector('#city-food-counter button[data-economy-action="locate-shop"][data-sku="pozi-tofu"]') : null;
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
            guide_btn = page.locator('#city-food-counter button[data-economy-action="locate-shop"][data-sku="pozi-tofu"]')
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
        _wait_for(page.locator("#shop-panel"), state="hidden", timeout=3_000)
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
        state = _ensure_browser_sessions(context)
        dpage = state["desktop_page"]
        mpage = state["mobile_page"]
        if not _ensure_game_ready(dpage, state["base_url"]):
            return _missing_sample("map_layout", "desktop_game_handle_unavailable")
        if not _ensure_game_ready(mpage, state["base_url"]):
            return _missing_sample("map_layout", "mobile_game_handle_unavailable")
        state["mobile_loaded"] = True

        _press(dpage, "#minimap-button")
        _press(dpage, "#poi-list [data-poi-id]")
        _press(mpage, "#minimap-button")
        desktop_res = dpage.evaluate(
            """async () => {
              const panel = document.getElementById('map-panel');
              const panelVisible = Boolean(panel && !panel.hidden && getComputedStyle(panel).display !== 'none');
              const poiItem = document.querySelector('#poi-list [data-poi-id], #poi-list li, #poi-list button');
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


def _amount(text):
    return float(re.search(r"\d+(?:\.\d+)?", text).group())


def _mobility(page, kind):
    if not page.locator("#smartphone-shell").is_visible():
        _press(page, "#phone-toggle")
    if not page.locator("[data-mobility-select]:visible").count():
        _press(page, '[data-phone-app="shared-ride"]')
    _press(page, f'[data-mobility-select="{kind}"]')
    billing = page.locator(".v7-mobility-billing:visible").first.inner_text()
    selected = page.locator("[data-selected-vehicle]:visible").first.get_attribute("data-selected-vehicle")
    fee, minutes = (2,30) if kind=="bike" else (3,15)
    if selected not in (kind, "shared-"+kind) or not re.search(
            rf"起步\s*{fee}\s*长沙币\s*[（(]含\s*{minutes}\s*分钟[）)]", billing):
        raise ValueError(f"wrong selection or rate: {selected}, {billing}")
    return dict(kind=kind, selected=selected, billing=billing, fee=fee)


def probe_ride_kind(context):
    state = context["_r16_session"]
    page = state["desktop_page"]
    _ready(page, state["base_url"])
    checks = [_mobility(page, kind) for kind in ("bike","ebike","bike")]
    return dict(passed=True, sample=checks)


def probe_hospital_clock(context: dict[str, Any]) -> dict[str, Any]:
    """Enter real 长沙口腔医院 indoor, verify medical text (no office lobby), verify real game clock delta > 0, exit."""
    try:
        state = _ensure_browser_sessions(context)
        page = state["desktop_page"]
        if not _ensure_game_ready(page, state["base_url"]):
            return _missing_sample("hospital_clock", "game_handle_unavailable")
        _reset_probe_state(page)
        _walk(page, True)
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
            for _ in range(5):
                _press(page, "#world-time")
            _press(page, '[data-hour="21"]')
            page.wait_for_function("() => window.__game.world.getClockState().hour >= 21")
            _plan(page)
            _press(page, "#auto-walk")
            page.wait_for_function("""spot => {
              const s=window.__game.world.getState();
              return Math.abs(Math.hypot(s.x-spot.x,s.z-spot.z)-8)<.6;
            }""",arg=tea_spot,timeout=60000)
            _press(page, "#auto-walk")
        else:
            raise ValueError("tea spot missing")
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

        _press(page, "#phone-toggle")
        _press(page, '[data-phone-app="settings"]')
        _press(page, '#smartphone-shell button:has-text("打开完整游戏设置")')
        page.locator("#quality-setting").select_option("high")
        page.locator("#weather-setting").select_option("rain")
        _press(page, '[data-close="settings-panel"]')
        res = page.evaluate(
            """async () => {
              const g = window.__game;
              const w = g?.world;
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
        ok = _rain_ok(res)
        return {"passed": ok, "sample": res}
    except Exception as exc:
        _record_error(context, "ultra_rain", exc)
        return _missing_sample("ultra_rain", "probe_exception", str(exc))


def _rain_ok(r):
    return (not r.get("timed_out") and r.get("weather") == "rain"
            and type(r.get("rain_instances")) is int and r["rain_instances"] > 0
            and type(r.get("frame_count")) is int and r["frame_count"] >= 60
            and core._numbers(r.get("p50_ms"), r.get("p95_ms"))
            and 0 < r["p50_ms"] <= 33.3 and r["p50_ms"] <= r["p95_ms"] <= 50)


class Evidence:
    def __init__(self, page, root, actions):
        self.page, self.root, self.actions = page, root, actions

    def frame(self):
        name = uuid4().hex + ".png"
        data = self.page.screenshot(path=str(self.root / name), timeout=10000)
        if not data.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("empty or invalid PNG")
        return dict(path=name, sha256=hashlib.sha256(data).hexdigest())

    def begin(self, target, before):
        self.actions.append(dict(id=uuid4().hex, targetId=target, before=before,
                                 action_source="locator", tMs=time.perf_counter_ns()/1e6,
                                 beforeFrame=self.frame()))

    def finish(self, after):
        action = self.actions[-1]
        action.update(after=after, afterFrame=self.frame(), endMs=time.perf_counter_ns()/1e6)
        if action["beforeFrame"]["sha256"] == action["afterFrame"]["sha256"]:
            raise ValueError("unchanged screenshot")


def _ride(e, kind):
    p = e.page
    _delivery(p)
    rate = _mobility(p, kind)
    def read_nearest():
        return p.evaluate("kind => window.__game.world.getNearestVehicle(250,'shared-'+kind)", kind)
    dock = read_nearest()
    if not dock["canScan"]:
        _press(p, '[data-mobility-action="track-nearest"]')
        # Tracking starts walking itself. A second click would pause the route.
        # The mobile walk to the dock covers ~270 m across a chunk border and
        # needs 115-119 s even when idle, so keep headroom for the parallel
        # gate load while the wait stays bounded.
        budget = 240
        deadline = time.monotonic() + budget
        pending_kind = None
        pending_since = None
        recoveries = 0
        while time.monotonic() < deadline:
            dock = read_nearest()
            if dock["canScan"]:
                break
            travel = p.evaluate("""() => {
              const {targetId,autoWalk,arrived,blocked,phase,remainingMeters}=window.__game.world.getTravelState();
              const visible=el=>Boolean(el&&!el.hidden&&!el.disabled&&(el.offsetWidth||el.offsetHeight||el.getClientRects().length));
              const button=document.getElementById('auto-walk');
              const buttonText=button?.textContent.trim()||'';
              const routePhase=document.getElementById('route-phase')?.textContent||'';
              const routeDetail=document.getElementById('route-distance')?.textContent||'';
              const trace=window.__r14SharedTrackTrace||null;
              return {targetId,autoWalk,arrived,blocked:Boolean(blocked),blockedCode:blocked?.code??null,blockedReason:blocked?.reason??null,blockedMessage:blocked?.message??null,phase,remainingMeters,routePhase,routeDetail,buttonText,
                trace: trace?{outcome:trace.outcome,invalidationReason:trace.invalidationReason,panelRevisionBefore:trace.panelRevisionBefore,panelRevisionAfterClose:trace.panelRevisionAfterClose,routePlanRequestBefore:trace.routePlanRequestBefore}:null,
                actionable:!autoWalk&&visible(button)&&['重新规划路线','沿路线前行'].includes(buttonText)};
            }""")
            if travel["arrived"]:
                raise ValueError(f"arrived outside scan range: {dock}")
            if travel["autoWalk"]:
                # Walking is in progress. A block while autoWalk stays enabled
                # is the product's own yield window; never interrupt it.
                pending_kind = pending_since = None
            elif not travel["actionable"]:
                # Planning in progress (button disabled), or no route card yet.
                pending_kind = pending_since = None
            elif pending_kind != travel["buttonText"] or pending_since is None:
                pending_kind, pending_since = travel["buttonText"], time.monotonic()
            elif time.monotonic() - pending_since >= 1:
                if recoveries >= 8:
                    raise RuntimeError(f"tracking stalled after {recoveries} recoveries: {travel}, {dock}")
                if travel["targetId"] and travel["targetId"] != "shared-dock:" + dock["dockId"]:
                    raise ValueError(f"dock changed while tracking: {travel['targetId']}, {dock}")
                # "追踪失败" (plan failure) and "路线受阻" both keep the
                # destination and expose the product's own replan button.
                _press(p, "#auto-walk:visible:enabled")
                recoveries += 1
                pending_kind = pending_since = None
            p.wait_for_timeout(150)
        else:
            raise TimeoutError(f"not scannable within {budget}s: {dock}, {travel}")
        rate = _mobility(p, kind)
        dock = read_nearest()
    def read_rental():
        return p.evaluate("() => window.__game.getActiveRental()")
    before = read_rental()
    normalized = {"shared-bike":"bike", "shared-ebike":"ebike", "scooter":"ebike"}
    observed = normalized.get(dock["vehicleKind"], dock["vehicleKind"])
    if observed != kind:
        raise ValueError(f"wrong vehicle supply: {dock}")
    e.begin(dock["dockId"], dict(dock, vehicleKind=observed, mounted=before["mounted"], balance=before["balance"]))
    _press(p, '[data-mobility-action="ride"]')
    p.wait_for_function("() => window.__game.getActiveRental().mounted")
    after = read_rental()
    frame_id = p.evaluate("() => window.__game.world.getState().mobility.frameId")
    if not after["rentalId"] or after["balance"] != before["balance"] or frame_id != dock["dockId"]:
        raise ValueError("rental start inconsistent")
    # The tariff is collected on return. Retain both observations explicitly.
    mounted_frame = e.frame()
    _press(p, "#phone-toggle")
    _press(p, '[data-phone-app="shared-ride"]')
    _press(p, '[data-mobility-action="park"]')
    p.wait_for_function("() => !window.__game.getActiveRental().mounted")
    p.wait_for_function("() => !window.__game.getActiveRental().active")
    settled = read_rental()
    e.finish(dict(mounted=after["mounted"], dockId=frame_id,
                  vehicleKind=normalized.get(after["vehicleType"], after["vehicleType"]),
                  mountedObservation=after, mountedFrame=mounted_frame, settlement=settled,
                  balance=settled["balance"], fee=rate["fee"], billing=rate["billing"]))


def _tea(e, funded):
    p = e.page
    if funded:
        _delivery(p)
        # Return from the hospital to the pickup neighborhood first. Stop
        # before accepting anything so the second timed run starts on foot.
        _press(p, "#phone-toggle")
        _press(p, '[data-phone-app="delivery"]')
        _locate_starter_pickup(p)
        p.wait_for_function("""() => {
          const s=window.__game.world.getTravelState();
          return s.targetId==='delivery:wuyi-walk-starter:pickup' &&
            s.remainingMeters>10 && s.remainingMeters<34 && s.autoWalk;
        }""",timeout=90000)
        _press(p, "#cancel-route")
        _delivery(p, expected_initial=8)
    _walk(p)
    selector = '#street-life-actions [data-street-action="tea-menu"]:visible'
    button = p.locator(selector)
    prompt_id = button.get_attribute("data-target-id") or button.get_attribute("data-value")
    prompt = p.evaluate("() => window.__game.getActiveInteraction()")
    if not prompt_id or not prompt or prompt["action"] != "tea-menu" or prompt["targetId"] != prompt_id:
        raise ValueError(f"tea prompt and dispatcher disagree: {prompt_id}, {prompt}")
    _press(p, selector)
    panel = p.locator("#shop-panel [data-tea-anchor]")
    panel_id = panel.get_attribute("data-tea-anchor")
    buy = '#shop-panel [data-economy-action="buy-food"][data-sku="milk-tea"]'
    # Two 8-yuan jobs fund the 16-yuan oolong.
    _press(p, '#shop-panel label.v7-chip:has(input[data-food-field="drinkId"][value="oolong-milk"])')
    price = _amount(panel.locator(".v7-receipt-amount").inner_text())
    balance = _read_wallet_balance(p)
    enabled = p.locator(buy).is_enabled()
    e.begin(prompt_id, dict(promptId=prompt_id, dispatcher=prompt, price=price, enabled=enabled, balance=balance))
    if enabled:
        _press(p, buy)
        p.wait_for_function("b => window.__game.getActiveRental().balance < b", arg=balance)
    else:
        _press(p, '[data-close="shop-panel"]')
    after = _read_wallet_balance(p)
    e.finish(dict(panelId=panel_id, purchased=after < balance, balance=after))


def _camera(e, _):
    p = e.page
    _plan(p)
    p.wait_for_function("() => Boolean(window.__game.world.getTravelState().targetId)")
    scene = p.evaluate("() => window.__game.world.getTravelState().targetId")
    # Observe the rendered frame, including one-frame sweeps between Python calls.
    observer = p.evaluate_handle("""scene => {
      const w=window.__game.world, o={hit:null, clear:null, frames:0, blocked:0, sweeps:0};
      const until=performance.now()+90000;
      function read() {
        const r=w.getThirdPersonCameraEvidence(), id=w.getTravelState().targetId;
        if(r && id===scene && Number.isInteger(r.frameSweepHits) && Number.isInteger(r.finalCornerHits)){
          o.frames++; o.last=[r.candidateMeshes,r.solvedDistance,r.idealDistance,w.getState().yaw];
          if(r.blocked)o.blocked++;
          if(r.frameSweepHits)o.sweeps++;
          const frame={...r, sceneId:id, sweepHit:r.frameSweepHits>0, distance:r.solvedDistance,
            desiredDistance:r.idealDistance, clearCorners:r.finalCornerHits===0?4:null};
          if(frame.clearCorners===4 && frame.sweepHit && frame.distance>0 && frame.distance<frame.desiredDistance && !o.hit)
            o.hit=frame;
          if(o.hit && o.captured && !frame.sweepHit && frame.clearCorners===4 &&
             frame.distance>o.hit.distance && Math.abs(frame.distance-frame.desiredDistance)<1e-6)o.clear=frame;
        }
        if(!o.clear && performance.now()<until)requestAnimationFrame(read);
      }
      requestAnimationFrame(read);
      return o;
    }""",scene)
    _press(p, "#auto-walk")
    deadline=time.monotonic()+90
    width,height=p.viewport_size["width"],p.viewport_size["height"]
    touch=p.context.new_cdp_session(p) if p.evaluate("navigator.maxTouchPoints>0") else None
    if not touch:
        p.mouse.move(width//2,height//2)
        for _ in range(3):
            p.mouse.wheel(0,220)
            p.wait_for_timeout(120)
    def turn():
        y=round(height*.47)
        x1,x2=round(width*.19),round(width*.81 if touch else width*.51)
        if touch:
            for event,x in (("touchStart",x1),("touchMove",x2),("touchEnd",None)):
                touch.send("Input.dispatchTouchEvent",dict(type=event,touchPoints=[] if x is None else [dict(x=x,y=y)]))
        else:
            p.mouse.move(x1,y)
            p.mouse.down()
            p.mouse.move(x2,y)
            p.mouse.up()
    while time.monotonic()<deadline:
        frame=observer.evaluate("o=>o.hit")
        if frame:
            e.begin(scene,frame)
            observer.evaluate("o=>{o.captured=true}")
            break
        turn()
        p.wait_for_timeout(100)
    else:
        raise TimeoutError("no clear near-plane sweep on approach")
    while time.monotonic()<deadline:
        frame=observer.evaluate("o=>o.clear")
        if frame:
            e.finish(frame)
            return
        turn()
        p.wait_for_timeout(1800)
    raise TimeoutError("camera failed to recover")


def _hospital(e, _):
    p = e.page
    _walk(p, True)
    def read_venue():
        return p.evaluate("() => window.__game.world.getVenueInteraction()")
    outside = read_venue()
    _press(p, "#minimap-button")
    work = '[data-map-cat="work"]'
    if p.locator("#map-sheet-toggle[aria-expanded=false]").is_visible():
        _press(p, "#map-sheet-toggle")
    _press(p, work)
    p.locator("#poi-search").fill("R17-no-place-7391")
    _wait_for(p.locator("#r13-work-orders [data-route-id]").first)
    def read_map():
        return p.evaluate(r"""() => {
      const ids=(s,k)=>Array.from(document.querySelectorAll(s),el=>el.dataset[k]);
      const label=document.querySelector('#poi-count').innerText;
      const heading=document.querySelector('.r13-work-orders-head')?.innerText;
      return {filter:document.querySelector('[data-map-cat][aria-pressed=true]')?.dataset.mapCat,
        placeIds:ids('#poi-list [data-poi-id]','poiId'),orderIds:ids('#r13-work-orders [data-route-id]','routeId'),
        placeCount:label.match(/[0-9]+/)?Number(label.match(/[0-9]+/)[0]):null,orderCount:parseInt((heading+' '+label).match(/([0-9]+)\s*(?:单|个订单|条订单)/)?.[1],10)||null,
        label,heading};
    }""")
    counts = read_map()
    target = outside.get("venue", {}).get("id") or outside.get("venueId") or outside.get("id")
    e.begin(target, dict(counts, indoors=outside["inside"]))
    _press(p, '[data-close="map-panel"]')
    _press(p, '[data-street-action="venue-enter"]')
    p.wait_for_function("() => window.__game.world.getVenueInteraction()?.inside")
    inside = read_venue()
    closed = p.locator("#map-panel").is_hidden()
    _press(p, '[data-street-action="venue-exit"]')
    p.wait_for_function("() => !window.__game.world.getVenueInteraction()?.inside")
    _press(p, "#minimap-button")
    restored = read_map()
    e.finish(dict(hospitalId=inside.get("venue", {}).get("id") or inside.get("venueId"),
                  entered=inside["inside"], mapClosedInside=closed,
                  indoors=read_venue()["inside"], filter=restored["filter"], restored=restored))


CASES = {
    "ride_supply": (_ride, ("bike", "ebike")),
    "delivery_progress": (lambda e, _: _delivery(e.page, e), (None,)),
    "tea_identity": (_tea, (False, True)),
    "camera_clearance": (_camera, (None,)),
    "hospital_map": (_hospital, (None,)),
}


def _dual(context, name):
    root = Path(context["out_dir"]).resolve()
    root.mkdir(parents=True, exist_ok=True)
    state = context["_r16_session"]
    expected = core.r17_build(Path(context["dist_dir"]))
    sample, errors = {}, []
    probe, cases = CASES[name]
    for device in _devices(context):
        mobile = device == "mobile"
        record = sample[device] = dict(actions=[], device=device, emulated=mobile,
                                       target=context["target"], input="touch" if mobile else "mouse")
        for i, case in enumerate(cases):
            context.setdefault("case_sequence", []).append(dict(device=device, case=case))
            page = None
            try:
                page = _new_page(context, device) if i else state[device+"_page"]
                context["active_page"] = page
                _ready(page, state["base_url"])
                build = _observed(context, device)
                gpu = page.evaluate("""() => {
                  const gl=document.createElement('canvas').getContext('webgl2');
                  const ext=gl.getExtension('WEBGL_debug_renderer_info');
                  return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
                }""")
                record.update(url=page.url, build=build, entry_paths=state[device+"_entries"], browser="Edge "+state["browser"].version,
                              gpu=gpu, viewport=page.viewport_size, dpr=page.evaluate("devicePixelRatio"))
                if not expected or build != expected or not core.evaluate_gpu_renderer({"renderer":gpu})["passed"]:
                    raise ValueError("unexpected build or renderer")
                probe(Evidence(page, root, record["actions"]), case)
                if _observed(context, device) != build:
                    raise ValueError("build changed during action")
            except Exception as exc:
                errors.append(f"{device}/{case}: {exc}")
                record.setdefault("failures", []).append(dict(case=case, reason=type(exc).__name__))
                if callable(context.get("capture_failure")):
                    context["capture_failure"](name+"_"+device+"_"+str(i), exc, page=page, device=device)
        try:
            if not core._device_evidence(name, device, record, context["target"], expected, root):
                errors.append(f"{device}: invalid {name} observations")
        except (KeyError, TypeError, ValueError, OSError) as exc:
            errors.append(f"{device}: incomplete evidence: {exc}")
        if device == "desktop" and "mobile" in _devices(context):
            # The desktop evidence has been sealed. Do not keep rendering
            # another city in the background during the mobile measurement.
            state["desktop_ctx"].close()
            state["desktop_ctx"] = state["desktop_page"] = None
            context["active_page"] = state["mobile_page"]
    result = dict(passed=not errors, sample=sample)
    if errors:
        result["error"] = " | ".join(errors)
    return result


STAGES = {
    "dist_integrity": lambda c: _build(c, "dist_integrity"),
    "route_json_integrity": legacy.probe_route_json_integrity,
    "welcome_first_click": probe_welcome_first_click,
    "first_reveal_frame": legacy.probe_first_reveal_frame,
    "gpu_d3d11": legacy.probe_gpu_d3d11,
    "desktop_point_lights": legacy.probe_desktop_point_lights,
    "mobile_point_lights": legacy.probe_mobile_point_lights,
    "walk_delivery": probe_walk_delivery,
    "endpoint_recovery": probe_endpoint_recovery,
    "interaction_identity": probe_interaction_identity,
    "food_order": probe_food_order,
    "map_layout": probe_map_layout,
    "ride_kind": probe_ride_kind,
    "hospital_clock": probe_hospital_clock,
    "spawn_tea": probe_spawn_tea,
    "ultra_rain": probe_ultra_rain,
    **{name: (lambda c, key=name: _dual(c, key)) for name in CASES},
    "zero_runtime_errors": legacy.probe_zero_runtime_errors,
    "dist_recheck": lambda c: _build(c, "dist_recheck"),
}


def run_task(task):
    """Spawn entry point. parent_clock_origin is in monotonic seconds, order is zero based."""
    task = json.loads(json.dumps(task, allow_nan=False))
    name, order, device = task["stage"], task["order"], task.get("device")
    if (type(order) is not int or not 2 <= order < len(STAGES) - 2
            or list(STAGES)[order] != name or device not in (None, "desktop", "mobile")
            or (device is not None and name not in CASES)):
        raise ValueError("invalid worker stage or device")
    root = Path(task["task_dir"]).resolve(strict=True)
    dist = Path(task.get("dist_dir", legacy._repo_root({}) / "dist")).resolve(strict=True)
    if not root.is_dir() or any(root.iterdir()) or root.is_relative_to(dist):
        raise ValueError("expected private empty task directory outside dist")
    origin = task["parent_clock_origin"]
    if not core._text(task["run_id"]) or not core._numbers(origin) or origin > time.monotonic() or not task["base_url"]:
        raise ValueError("missing parent service or invalid clock")
    target = task["target"]
    _url(dict(target=target, base_url=task["base_url"]))
    digest = task["dist_digest"]
    actual = core.compute_dist_digest(dist)
    if not actual["file_count"] or digest not in (actual["combined_sha256"], actual):
        raise ValueError("worker dist digest mismatch")
    diag = legacy._load_sibling_module("r18_diagnostics", Path(__file__).resolve().parents[1] / "lib/gate_diagnostics.py")
    diagnostics = diag.FailureDiagnostics(root, run_id=task["run_id"],
                                          device=device or ("mobile" if name == "mobile_point_lights" else "desktop"))
    timings = dict.fromkeys(("queue", "build_page", "operation", "wait", "capture", "close"), 0.0)
    failures = []

    class ErrorLog(list):
        def append(self, error):
            failures.append(time.perf_counter_ns())
            super().append(error)

    errors, state = ErrorLog(), dict(page_errors=ErrorLog())
    context = dict(profile="r17", target=target, base_url=task["base_url"], dist_dir=dist,
                   out_dir=root, only=[name], runtime_errors=errors, active_page=None,
                   diagnostics=diagnostics, device=device, timings_s=timings, _r16_session=state)

    def capture(stage, reason, **kwargs):
        failures.append(time.perf_counter_ns())
        with _timed(context, "capture"):
            return diagnostics.capture_failure(stage, reason, elapsed_s=time.monotonic()-origin, **kwargs)

    context["capture_failure"] = capture
    diagnostics.mark_stage_started(name)
    phase = "before_stage"
    try:
        with _timed(context, "build_page"):
            before_stage(context, name)
        phase = "probe"
        with _timed(context, "operation"):
            result = STAGES[name](context)
        if result.get("passed") is not True:
            capture(name, result.get("error") or result.get("reason") or "STAGE_FAILED", page=context["active_page"])
    except Exception as exc:
        _record_error(context, name, exc)
        receipt = capture(name, exc, page=context["active_page"])
        result = dict(passed=False, phase=phase, error=str(exc), error_category=receipt["error_category"],
                      capture_path=receipt["path"])
    finally:
        count = len(errors)
        with _timed(context, "close"):
            for hook, args in ((after_stage, (context, name)), (close_sessions, (context,))):
                try:
                    hook(*args)
                except Exception as exc:
                    _record_error(context, hook.__name__, exc)
        diagnostics.mark_stage_finished(name)
    cleanup_ok = len(errors) == count
    page_errors = state.get("page_errors", [])
    passed = result.get("passed") is True and not errors and not page_errors
    return dict(run_id=task["run_id"], target=target, dist_digest=digest, base_url=task["base_url"],
                order=order, stage=name, device=device, out_dir=str(root), passed=passed,
                case_sequence=context.get("case_sequence", []), evidence=result,
                failure_ns=failures[0] if failures else (None if passed else time.perf_counter_ns()),
                diagnostics=diagnostics.summary(), page_errors=list(page_errors), runtime_errors=list(errors),
                cleanup_ok=cleanup_ok, timings_s=timings)


def merge_devices(packets):
    """Reassemble already path-rewritten evidence without changing action clocks."""
    packets = sorted(packets, key=lambda p: p["device"])
    if [p["device"] for p in packets] != ["desktop", "mobile"]:
        raise ValueError("expected both devices exactly once")
    left, right = packets
    name = left["stage"]
    if name not in CASES or any(left[k] != right[k] for k in
                                ("run_id", "target", "dist_digest", "base_url", "order", "stage")):
        raise ValueError("mixed device identities")
    sample, errors = {}, []
    for packet in packets:
        device, raw = packet["device"], packet["evidence"]
        records = raw.get("sample", {})
        expected = [dict(device=device, case=case) for case in CASES[name][1]]
        if (packet["passed"] is not True or raw.get("passed") is not True or not packet["cleanup_ok"]
                or packet["page_errors"] or packet["runtime_errors"] or list(records) != [device]
                or packet["case_sequence"] != expected):
            errors.append(raw.get("error") or f"{device}: failed or incomplete task")
        if device in records:
            sample[device] = records[device]
    result = dict(passed=not errors, sample=sample)
    if errors:
        result["error"] = " | ".join(errors)
    return result
