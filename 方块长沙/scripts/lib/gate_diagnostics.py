#!/usr/bin/env python3
"""
First-failure diagnostic capture for 方块长沙 fast-gate runner.

Guarantees:
- Capture ONLY on failure (non-strict-True passed or raised exception).
- First capture wins per stage (idempotent; duplicate calls never overwrite).
- Strict allowlist of fields; never saves full HTML, input values, URL params,
  localStorage/cookies, credentials, or raw exception messages.
- Strict time bound; page-closed, timeout, screenshot, or disk failures record
  `capture_error` and never mask the primary stage error.
- When no active page is available, returns `status: "unavailable"`.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

SCHEMA_VERSION = "gate-failure-diagnostic/v1"
DEFAULT_TIMEOUT_S = 2.0
_SAFE_TOKEN_RE = re.compile(r"[^a-zA-Z0-9_.:-]+")
_ALLOWED_COORD_KEYS = ("x", "y", "z")
_MAX_ID_LEN = 64
_MAX_OVERLAY_IDS = 16
ALLOWED_ERROR_CATEGORIES = frozenset({
    "TimeoutError", "AssertionError", "RuntimeError", "ValueError", "TypeError",
    "OSError", "ProbeFailed", "HookFailed", "CleanupFailed", "UnknownError",
})

_JS_SNAPSHOT_PROBE = """() => {
  const safeId = (el) => {
    if (!el || typeof el.id !== 'string') return null;
    const v = el.id.trim().slice(0, 64);
    return /^[a-zA-Z0-9_.:-]+$/.test(v) ? v : null;
  };
  const getStyle = (node) => {
    try {
      const fn = (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function')
        ? window.getComputedStyle
        : (typeof getComputedStyle === 'function' ? getComputedStyle : null);
      return fn ? fn(node) : null;
    } catch {
      return null;
    }
  };
  const isTrulyVisible = (el) => {
    if (!el) return false;
    let cur = el;
    let depth = 0;
    while (cur && depth < 32) {
      if (cur.hidden === true) return false;
      const st = getStyle(cur);
      if (st) {
        if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse') return false;
        const op = Number.parseFloat(st.opacity);
        if (Number.isFinite(op) && op <= 0) return false;
      }
      cur = cur.parentElement || null;
      depth += 1;
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (!rect || !(rect.width > 0 && rect.height > 0)) return false;
    }
    if (typeof el.getClientRects === 'function') {
      const rects = el.getClientRects();
      if (rects && rects.length === 0) return false;
    }
    return true;
  };
  const visibleOverlays = [];
  if (typeof document !== 'undefined' && document.querySelectorAll) {
    const els = document.querySelectorAll('[role="dialog"], .overlay, .modal, [data-overlay]');
    for (const el of els) {
      if (!isTrulyVisible(el)) continue;
      const id = safeId(el);
      if (!id) continue;
      if (visibleOverlays.length >= 16) break;
      visibleOverlays.push(id);
    }
  }
  const active = (typeof document !== 'undefined') ? document.activeElement : null;
  const gLegacy = (typeof window !== 'undefined') ? (window.__gameState || window.__GAME_STATE__ || null) : null;
  const gLive = (typeof window !== 'undefined' && window.__game && typeof window.__game === 'object') ? window.__game : null;
  let travel = null;
  try {
    travel = gLive && gLive.world && typeof gLive.world.getTravelState === 'function'
      ? gLive.world.getTravelState()
      : null;
  } catch { travel = null; }
  let liveCoords = null;
  try {
    if (gLive && gLive.world && typeof gLive.world.getPlayerPosition === 'function') {
      liveCoords = gLive.world.getPlayerPosition();
    } else if (gLive && typeof gLive.getPlayerPosition === 'function') {
      liveCoords = gLive.getPlayerPosition();
    } else if (travel && travel.coords && typeof travel.coords === 'object') {
      liveCoords = travel.coords;
    }
  } catch { liveCoords = null; }
  let liveClock = null;
  try {
    if (gLive && gLive.world && typeof gLive.world.getClockHour === 'function') {
      liveClock = gLive.world.getClockHour();
    } else if (gLive && typeof gLive.getClockHour === 'function') {
      liveClock = gLive.getClockHour();
    } else if (gLive && (typeof gLive.clock === 'number' || typeof gLive.clock === 'string')) {
      liveClock = gLive.clock;
    }
  } catch { liveClock = null; }
  const moveModeRaw = (gLegacy && typeof gLegacy.moveMode === 'string')
    ? gLegacy.moveMode
    : (travel && typeof travel.moveMode === 'string' ? travel.moveMode : null);
  const routePointsRaw = (gLegacy && typeof gLegacy.routePoints === 'number')
    ? gLegacy.routePoints
    : (travel && typeof travel.routePoints === 'number'
      ? travel.routePoints
      : (travel && Array.isArray(travel.routePoints) ? travel.routePoints.length : null));
  const autoWalkRaw = (gLegacy && typeof gLegacy.autoWalk === 'boolean')
    ? gLegacy.autoWalk
    : (travel && typeof travel.autoWalk === 'boolean' ? travel.autoWalk : null);
  const coordsObj = (gLegacy && gLegacy.coords && typeof gLegacy.coords === 'object')
    ? gLegacy.coords
    : (liveCoords && typeof liveCoords === 'object' ? liveCoords : null);
  const clockRaw = (gLegacy && (typeof gLegacy.clock === 'number' || typeof gLegacy.clock === 'string'))
    ? gLegacy.clock
    : ((typeof liveClock === 'number' || typeof liveClock === 'string') ? liveClock : null);
  return {
    move_mode: moveModeRaw ? moveModeRaw.slice(0, 32) : null,
    route_points: routePointsRaw,
    auto_walk: autoWalkRaw,
    visible_overlay_ids: visibleOverlays,
    focus_control_id: safeId(active),
    coords: coordsObj ? { x: coordsObj.x, y: coordsObj.y, z: coordsObj.z } : null,
    clock: clockRaw,
  };
}"""


def _safe_slug(value: str, fallback: str = "unknown") -> str:
    cleaned = _SAFE_TOKEN_RE.sub("_", str(value or "")).strip("._-")
    if not cleaned:
        return fallback
    return cleaned[:48]


def _sanitize_error_category(reason: Any) -> str:
    name = type(reason).__name__ if isinstance(reason, BaseException) else reason
    return name if type(name) is str and name in ALLOWED_ERROR_CATEGORIES else "UnknownError"


def _sanitize_id(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    v = value.strip()
    if not v or len(v) > _MAX_ID_LEN:
        return None
    if _SAFE_TOKEN_RE.search(v):
        return None
    return v


def _finite_float(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        f = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return round(f, 4) if math.isfinite(f) else None


def _strict_int(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value


def _sanitize_state(raw: Any) -> dict[str, Any]:
    out: dict[str, Any] = {
        "move_mode": None,
        "route_points": None,
        "auto_walk": None,
        "visible_overlay_ids": [],
        "focus_control_id": None,
        "coords": None,
        "clock": None,
    }
    if not isinstance(raw, dict):
        return out

    if isinstance(raw.get("move_mode"), str):
        out["move_mode"] = _safe_slug(raw["move_mode"], "")[:32] or None

    rp = _strict_int(raw.get("route_points"))
    if rp is not None and rp >= 0:
        out["route_points"] = rp

    if isinstance(raw.get("auto_walk"), bool):
        out["auto_walk"] = raw["auto_walk"]

    raw_overlays = raw.get("visible_overlay_ids")
    if isinstance(raw_overlays, list):
        safe_overlays: list[str] = []
        for item in raw_overlays:
            sid = _sanitize_id(item)
            if sid is not None:
                safe_overlays.append(sid)
                if len(safe_overlays) >= _MAX_OVERLAY_IDS:
                    break
        out["visible_overlay_ids"] = safe_overlays

    out["focus_control_id"] = _sanitize_id(raw.get("focus_control_id"))

    raw_coords = raw.get("coords")
    if isinstance(raw_coords, dict):
        coords: dict[str, float] = {}
        for k in _ALLOWED_COORD_KEYS:
            fv = _finite_float(raw_coords.get(k))
            if fv is not None:
                coords[k] = fv
        if coords:
            out["coords"] = coords

    raw_clock = raw.get("clock")
    if isinstance(raw_clock, bool):
        out["clock"] = None
    elif isinstance(raw_clock, (int, float)):
        out["clock"] = _finite_float(raw_clock)
    elif isinstance(raw_clock, str):
        c = raw_clock.strip()[:32]
        if c and not _SAFE_TOKEN_RE.search(c):
            out["clock"] = c

    return out


def _is_page_closed(page: Any) -> bool:
    checker = getattr(page, "is_closed", None)
    if callable(checker):
        try:
            return bool(checker())
        except Exception:
            return True
    return False


def _origin(url: str) -> tuple[str, str, int] | None:
    if not isinstance(url, str) or not url or any(ord(c) <= 32 for c in url):
        return None
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None:
        return None
    port = parts.port
    return parts.scheme, parts.hostname, port if port is not None else (80 if parts.scheme == "http" else 443)


def _is_game_page(page: Any, allowed_origins=()) -> bool:
    try:
        origin = _origin(getattr(page, "url", None))
        return origin is not None and (
            (origin[0] == "http" and origin[1] in ("127.0.0.1", "localhost"))
            or any(origin == _origin(item) for item in allowed_origins)
        )
    except Exception:
        return False


class FailureDiagnostics:
    """Per-run idempotent first-failure diagnostic recorder."""

    def __init__(
        self,
        out_dir: Path | None,
        *,
        run_id: str | None = None,
        device: str = "desktop",
        timeout_s: float = DEFAULT_TIMEOUT_S,
        clock: Any = None,
        allowed_origins: tuple[str, ...] = (),
    ) -> None:
        self.out_dir = Path(out_dir).resolve() if out_dir is not None else None
        self.run_id = _safe_slug(
            run_id or f"{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}-{uuid.uuid4().hex[:8]}",
            "run",
        )
        self.device = _safe_slug(device, "desktop")
        self.timeout_s = max(0.0, float(timeout_s))
        self.allowed_origins = tuple(allowed_origins)
        self.clock = clock
        self._seq = 0
        self._last_stage: str | None = None
        self._captures_by_stage: dict[str, dict[str, Any]] = {}
        self._records: list[dict[str, Any]] = []

    def mark_stage_started(self, stage: str) -> str | None:
        return self._last_stage

    def mark_stage_finished(self, stage: str) -> None:
        self._last_stage = stage

    def _elapsed_s(self, override: float | None) -> float | None:
        if override is not None:
            return _finite_float(override)
        if self.clock is not None and callable(getattr(self.clock, "elapsed_s", None)):
            try:
                return _finite_float(self.clock.elapsed_s())
            except Exception:
                return None
        return None

    def capture_failure(
        self,
        stage: str,
        reason: Any,
        page: Any = None,
        *,
        device: str | None = None,
        elapsed_s: float | None = None,
        prev_stage: str | None = None,
        state: dict[str, Any] | None = None,
        take_screenshot: bool = True,
    ) -> dict[str, Any]:
        # First capture wins per stage (idempotent).
        if stage in self._captures_by_stage:
            existing = dict(self._captures_by_stage[stage])
            existing["idempotent"] = True
            return existing

        failure_ns = time.perf_counter_ns()
        deadline = time.monotonic() + self.timeout_s
        self._seq += 1
        seq = self._seq
        dev = _safe_slug(device or self.device, "desktop")
        err_cat = _sanitize_error_category(reason)
        prev = prev_stage if prev_stage is not None else self._last_stage
        elapsed = self._elapsed_s(elapsed_s)

        timing = dict(prev_stage=prev, elapsed_s=elapsed, failure_ns=failure_ns)
        rejected = page is not None and not _is_game_page(page, self.allowed_origins)
        if rejected or (page is None and state is None):
            receipt: dict[str, Any] = {
                **timing,
                "status": "rejected_non_game_page" if rejected else "unavailable",
                "run_id": self.run_id,
                "seq": seq,
                "stage": stage,
                "device": dev,
                "path": None,
                "screenshot_path": None,
                "error_category": err_cat,
                "capture_error": "NON_GAME_PAGE" if rejected else "NO_ACTIVE_PAGE",
            }
            self._captures_by_stage[stage] = receipt
            self._records.append(receipt)
            return dict(receipt)

        capture_errors: list[str] = []
        raw_state: dict[str, Any] = {}
        if isinstance(state, dict):
            raw_state.update(state)

        page_usable = False
        if page is not None:
            if _is_page_closed(page):
                capture_errors.append("PAGE_CLOSED")
            else:
                page_usable = True

        if page_usable:
            eval_fn = getattr(page, "evaluate", None)
            if callable(eval_fn):
                try:
                    if time.monotonic() >= deadline:
                        raise TimeoutError
                    probed = eval_fn(_JS_SNAPSHOT_PROBE)
                    if time.monotonic() >= deadline:
                        raise TimeoutError
                    if isinstance(probed, dict):
                        raw_state = {**probed, **raw_state}
                except Exception as exc:
                    if time.monotonic() >= deadline or _sanitize_error_category(exc) == "TimeoutError":
                        capture_errors.append("EVALUATE_TIMEOUT")
                        page_usable = False
                    else:
                        capture_errors.append("EVALUATE_FAILED")

        safe_state = _sanitize_state(raw_state)
        rel_json_path: str | None = None
        rel_png_path: str | None = None

        if self.out_dir is not None:
            diag_subdir = self.out_dir / "diagnostics" / self.run_id
            stem = f"{seq:03d}-{_safe_slug(stage, 'stage')}-{dev}"
            png_path = diag_subdir / f"{stem}.png"
            json_path = diag_subdir / f"{stem}.json"

            if take_screenshot and page_usable:
                try:
                    mask = page.locator("input, textarea, select, [contenteditable]")
                    if mask is None:
                        raise ValueError
                except Exception:
                    capture_errors.append("SCREENSHOT_MASK_UNAVAILABLE")
                else:
                    try:
                        diag_subdir.mkdir(parents=True, exist_ok=True)
                        if not _is_game_page(page, self.allowed_origins):
                            capture_errors.append("NON_GAME_PAGE")
                        else:
                            timeout_ms = int((deadline - time.monotonic()) * 1000)
                            if timeout_ms <= 0:
                                raise TimeoutError
                            page.screenshot(path=str(png_path), timeout=timeout_ms,
                                            full_page=False, mask=[mask])
                            if time.monotonic() >= deadline:
                                raise TimeoutError
                            if png_path.is_file():
                                rel_png_path = png_path.relative_to(self.out_dir).as_posix()
                            else:
                                capture_errors.append("SCREENSHOT_FAILED")
                    except Exception as exc:
                        capture_errors.append("SCREENSHOT_TIMEOUT" if _sanitize_error_category(exc)
                                              == "TimeoutError" else "SCREENSHOT_FAILED")

            payload: dict[str, Any] = {
                "schema": SCHEMA_VERSION,
                "run_id": self.run_id,
                "seq": seq,
                "stage": stage,
                **timing,
                "device": dev,
                **safe_state,
                "error_category": err_cat,
                "screenshot_path": rel_png_path,
                "capture_error": ";".join(capture_errors) if capture_errors else None,
            }
            try:
                diag_subdir.mkdir(parents=True, exist_ok=True)
                json_path.write_text(
                    json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8",
                )
                rel_json_path = json_path.relative_to(self.out_dir).as_posix()
            except Exception:
                capture_errors.append("DISK_WRITE_FAILED")

        status = "captured"
        if capture_errors:
            status = "error" if rel_json_path is None else "partial"

        receipt = {
            **timing,
            "status": status,
            "run_id": self.run_id,
            "seq": seq,
            "stage": stage,
            "device": dev,
            "path": rel_json_path,
            "screenshot_path": rel_png_path,
            "error_category": err_cat,
            "capture_error": ";".join(capture_errors) if capture_errors else None,
        }
        self._captures_by_stage[stage] = receipt
        self._records.append(receipt)
        return dict(receipt)

    def summary(self) -> dict[str, Any]:
        return {
            "run_id": self.run_id,
            "captures": [dict(item) for item in self._records],
        }


def _component(name):
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", name) or name.endswith("."):
        raise ValueError("invalid evidence name")
    return name


def create_task_dir(run_dir, task_id):
    """Reserve once in the parent before dispatch. Workers receive the returned path."""
    root = Path(run_dir).resolve(strict=True)
    target = root / _component(task_id)
    target.mkdir(exist_ok=False)
    return target


def _source(root, name, suffix, *, absolute=False):
    if not isinstance(name, str) or not name or "\\" in name and not absolute:
        raise ValueError("invalid evidence path")
    path = Path(name)
    if (path.anchor and not absolute) or ".." in path.parts or ":" in name[len(path.drive):]:
        raise ValueError("unsafe evidence path")
    source = (root / path).resolve(strict=True)
    if not source.is_relative_to(root) or not source.is_file() or source.suffix.lower() != suffix:
        raise ValueError("invalid evidence source")
    return source


def merge_diagnostics(out_dir, run_id, tasks):
    """Merge closed workers. Each packet has order, out_dir, diagnostics and
    optional device, case, evidence (r17 stage result). order is registration
    index. failure_ns uses the system-wide monotonic clock at capture entry.
    Supply a fresh publication directory for each replay. No inputs are edited.
    """
    root = Path(out_dir).resolve(strict=True)
    prefix = Path("diagnostics") / _component(run_id)
    dest = root / prefix
    if dest.resolve() != dest or dest.exists():
        raise ValueError("unsafe or occupied publication directory")
    rows, evidence, images, sources, keys, roots = [], [], {}, set(), set(), set()

    def image(source, filename, expected=None, size=None):
        if source in sources or filename in images:
            raise ValueError("duplicate screenshot")
        sources.add(source)
        data = source.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if (not data.startswith(b"\x89PNG\r\n\x1a\n")
                or (expected is not None and digest != expected)
                or (size is not None and len(data) != size)):
            raise ValueError("invalid screenshot")
        images[filename] = data
        return (prefix / filename).as_posix(), digest

    def rewrite(value, folder, index):
        if isinstance(value, list):
            return [rewrite(v, folder, index) for v in value]
        if not isinstance(value, dict):
            return value
        result = {k: rewrite(value[k], folder, index) for k in sorted(value)}
        if "path" in value and "sha256" in value:
            src = _source(folder, value["path"], ".png")
            result["path"], result["sha256"] = image(src, f"frame-{index}-{len(images)}.png", value["sha256"])
        if "screenshot_path" in value:
            src = _source(folder, value["screenshot_path"], ".png", absolute=True)
            result["screenshot_path"], result["screenshot_sha256"] = image(
                src, f"shot-{index}-{len(images)}.png", value.get("screenshot_sha256"), value.get("screenshot_bytes"))
        return result

    def task_key(task):
        return task["order"], task.get("device", ""), task.get("case", "")

    for index, task in enumerate(sorted(tasks, key=task_key)):
        key = task_key(task)
        folder = Path(task["out_dir"]).resolve(strict=True)
        if (type(key[0]) is not int or key[0] < 0 or key in keys or not folder.is_dir()
                or any(folder.is_relative_to(r) or r.is_relative_to(folder) for r in roots)):
            raise ValueError("invalid or duplicate task")
        roots.add(folder)
        keys.add(key)
        summary = task["diagnostics"]
        local_run = _component(summary["run_id"])
        if "evidence" in task:
            evidence.append(rewrite(task["evidence"], folder, index))
        seen = set()
        for item in summary["captures"]:
            seq = item["seq"]
            if (type(seq) is not int or seq <= 0 or seq in seen or item["run_id"] != local_run
                    or type(item["failure_ns"]) is not int or item["failure_ns"] < 0):
                raise ValueError("invalid capture identity or clock")
            seen.add(seq)
            rows.append(((key[0], key[1] or item["device"], key[2], seq), folder, item))

    captures, documents = [], {}
    seen_keys = set()
    for number, (key, folder, item) in enumerate(sorted(rows, key=lambda row: row[0]), 1):
        if key in seen_keys:
            raise ValueError("ambiguous capture order")
        seen_keys.add(key)
        record = dict(item, run_id=run_id, seq=number, local_seq=item["seq"], case=key[2], order=key[0])
        stem = f"{number:03d}"
        if item["screenshot_path"] is not None:
            src = _source(folder, item["screenshot_path"], ".png")
            record["screenshot_path"], record["screenshot_sha256"] = image(
                src, stem + ".png", item.get("screenshot_sha256"))
        if item["path"] is not None:
            src = _source(folder, item["path"], ".json")
            payload = json.loads(src.read_text(encoding="utf-8"))
            if payload["schema"] != SCHEMA_VERSION or any(payload[k] != item[k] for k in (
                    "run_id", "seq", "stage", "device", "prev_stage", "failure_ns",
                    "elapsed_s", "error_category", "capture_error", "screenshot_path")):
                raise ValueError("diagnostic receipt mismatch")
            record["path"] = (prefix / (stem + ".json")).as_posix()
            documents[stem + ".json"] = json.dumps(
                {**payload, **record}, ensure_ascii=False, sort_keys=True, allow_nan=False, indent=2) + "\n"
        elif item["status"] not in ("unavailable", "rejected_non_game_page", "error"):
            raise ValueError("missing diagnostic document")
        captures.append(record)

    dest.mkdir(parents=True, exist_ok=False)
    for name, data in images.items():
        with (dest / name).open("xb") as stream:
            stream.write(data)
    for name, document in documents.items():
        with (dest / name).open("x", encoding="utf-8") as stream:
            stream.write(document)
    first = min(captures, key=lambda c: (c["failure_ns"], c["seq"]), default=None)
    return dict(run_id=run_id, captures=captures, first_failure=first, evidence=evidence)
