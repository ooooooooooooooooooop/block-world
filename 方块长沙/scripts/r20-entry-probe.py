#!/usr/bin/env python3
"""R20 WP-F：首屏进入与自然发现实测探针（只读、真实输入）。

测量口径（全部使用页面 performance.now() 时钟，单页同文档）：
- nav_to_welcome_ms：导航开始 → 欢迎页可操作（#welcome[data-boot-state="ready"]、
  #start-button 非 disabled/非 aria-busy 且可见）。
- valid_confirm_to_r14_ms：真实提交事件（一次有效 submit，记录独立时间戳）→ 本次
  提交后首个新增 r14-enter-movable 里程碑标记（保留旧 R14 标记，不覆盖、不重试）。
- confirm_to_displacement_ms / nav_to_displacement_ms：有效提交 → 首个可见位移。
  出生稳定后注入真实输入（桌面 1440×900 键鼠 KeyW；手机 390×844 触屏摇杆向上），
  比较水平坐标沿输入方向连续两帧（a→b→c 两段）的变化；排除传送、漂移、反方向、
  侧向偏离、自动镜头（yaw 跳变）、autoWalk 与非步行载具。
- post_entry_frame_p50_ms / post_entry_frame_p95_ms：释放输入后入城 10 秒 rAF 帧间隔。

约束：
- 始终 headless 启动固定参数浏览器，不提供 headful 入口；
- 自启只读静态服务指向 dist/（仅 GET/HEAD，禁止目录列表），不注入作弊/发布接口；
- 调试钩子（?debug=1 的 window.__game）仅只读读取坐标与状态；
- 失败与超时样本单列保留，绝不删样；每个样本均计入分母。
- 纯函数判定可经 --stub 离线调用（单元测试使用隔离桩数据）。

用法：
  python -B scripts/r20-entry-probe.py --mode baseline --samples 20 --out baseline.json
  python -B scripts/r20-entry-probe.py --mode candidate --samples 20 --compare baseline.json --out candidate.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import mimetypes
import os
import platform
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit


def configure_stdio() -> None:
    """Force UTF-8 stdio with replacement so Windows GBK consoles never crash on Unicode output."""
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


configure_stdio()

PROBE_VERSION = "1.0.0"
REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DIST_DIR = REPO_ROOT / "dist"

DEVICE_PROFILES = {
    "desktop": {
        "viewport": {"width": 1440, "height": 900},
        "device_scale_factor": 1,
        "is_mobile": False,
        "has_touch": False,
        "input": "keyboard_mouse",
    },
    "mobile": {
        "viewport": {"width": 390, "height": 844},
        "device_scale_factor": 2,
        "is_mobile": True,
        "has_touch": True,
        "input": "touch_joystick",
    },
}
DEFAULT_DEVICES = ("desktop", "mobile")
DEFAULT_CONFIRM_PATTERNS = ("immediate", "stay5")
CACHE_STATES = ("cold", "warm")

METRIC_NAMES = (
    "nav_to_welcome_ms",
    "valid_confirm_to_r14_ms",
    "confirm_to_displacement_ms",
    "nav_to_displacement_ms",
    "post_entry_frame_p50_ms",
    "post_entry_frame_p95_ms",
)

# 位移判定阈值（水平面，单位：米 / 米每秒 / 弧度）。
MIN_STEP_M = 0.004
MAX_STEP_M = 0.75
MAX_SPEED_MPS = 10.0
MIN_ALIGNMENT = 0.6
MAX_YAW_STEP_RAD = 0.5

LAUNCH_ARGS = [
    "--use-gl=angle",
    "--use-angle=d3d11",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-features=CalculateNativeWinOcclusion",
]
SOFTWARE_GPU_MARKERS = ("swiftshader", "software", "basic render", "llvmpipe", "softpipe", "swangle")

WARM_CLEAR_STORAGE_TYPES = (
    "cookies,local_storage,indexeddb,websql,service_workers,cache_storage,file_systems"
)

# 页面脚本：仅只读观察与真实输入事件记录，不调用任何作弊/发布接口。
_STORAGE_CLEAR_INIT = """
(() => {
  try { window.localStorage.clear(); } catch (error) {}
  try { window.sessionStorage.clear(); } catch (error) {}
})();
"""

JS_WELCOME_READY = """
() => {
  const w = document.getElementById('welcome');
  const b = document.getElementById('start-button');
  if (!w || !b) return false;
  if (w.dataset.bootState !== 'ready') return false;
  if (w.hidden) return false;
  const ws = getComputedStyle(w);
  if (ws.display === 'none' || ws.visibility === 'hidden') return false;
  if (b.disabled || b.getAttribute('aria-busy') === 'true') return false;
  if (b.getClientRects().length === 0) return false;
  const bs = getComputedStyle(b);
  if (bs.display === 'none' || bs.visibility === 'hidden') return false;
  const rect = b.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  return performance.now();
}
"""

# 在真实提交前安装只读观察器：记录本次 submit 的独立时间戳、昵称长度与旧 R14 标记基线。
JS_INSTALL_CONFIRM_OBSERVER = """
() => {
  const p = window.__r20Probe = window.__r20Probe || {};
  p.r14BaselineCount = performance.getEntriesByName('r14-confirm-resident').length;
  p.r14MovableBaselineCount = performance.getEntriesByName('r14-enter-movable').length;
  p.submitAtMs = null;
  p.submitCount = 0;
  p.submitNicknameLength = null;
  if (!p.submitObserverInstalled) {
    p.submitObserverInstalled = true;
    document.addEventListener('submit', (event) => {
      const target = event.target;
      if (!target || target.id !== 'character-resident') return;
      p.submitAtMs = performance.now();
      p.submitCount = (p.submitCount || 0) + 1;
      const nick = document.getElementById('character-nickname');
      p.submitNicknameLength = nick && typeof nick.value === 'string' ? nick.value.trim().length : 0;
    }, true);
  }
  return {
    r14BaselineCount: p.r14BaselineCount,
    r14MovableBaselineCount: p.r14MovableBaselineCount
  };
}
"""

JS_RESIDENT_READY = """
() => {
  const ed = document.getElementById('character-editor');
  const r = document.getElementById('character-resident');
  const b = document.getElementById('character-confirm');
  if (!ed || !r || !b) return false;
  if (ed.getAttribute('data-step') !== 'name') return false;
  if (r.hidden || r.inert) return false;
  const rs = getComputedStyle(r);
  if (rs.display === 'none' || rs.visibility === 'hidden') return false;
  if (b.disabled || b.getClientRects().length === 0) return false;
  const bs = getComputedStyle(b);
  if (bs.display === 'none' || bs.visibility === 'hidden') return false;
  return performance.now();
}
"""

JS_SUBMIT_OBSERVED = """
() => {
  const p = window.__r20Probe;
  return p && p.submitAtMs != null ? p.submitAtMs : false;
}
"""

# 本次有效提交后首个新增的 R14 里程碑（enter-movable）标记。
JS_R14_OBSERVED = """
() => {
  const p = window.__r20Probe || {};
  if (p.submitAtMs == null) return false;
  const marks = performance.getEntriesByName('r14-enter-movable');
  if (marks.length <= (p.r14MovableBaselineCount || 0)) return false;
  return performance.now();
}
"""

JS_READ_MARKS = """
() => {
  const p = window.__r20Probe || {};
  const names = ['r14-confirm-resident', 'r14-enter-movable', 'r14-enter-world-start', 'r14-input-ready'];
  const marks = {};
  for (const name of names) {
    marks[name] = performance.getEntriesByName(name).map((entry) => entry.startTime);
  }
  let r14MeasureMs = null;
  try {
    const entries = performance.getEntriesByName('r14-confirm-to-movable');
    if (entries.length) r14MeasureMs = entries[entries.length - 1].duration;
  } catch (error) {}
  let firstRevealFrame = null;
  try {
    firstRevealFrame = window.__r15FirstRevealFrame ? {
      latched_at_ms: window.__r15FirstRevealFrame.latched_at_ms,
      cover_visible: window.__r15FirstRevealFrame.cover_visible,
      width: window.__r15FirstRevealFrame.width,
      height: window.__r15FirstRevealFrame.height,
      unique_colors: window.__r15FirstRevealFrame.unique_colors,
      luma_std: window.__r15FirstRevealFrame.luma_std
    } : null;
  } catch (error) {}
  return {
    submitAtMs: p.submitAtMs,
    submitCount: p.submitCount,
    submitNicknameLength: p.submitNicknameLength,
    r14BaselineCount: p.r14BaselineCount || 0,
    r14MovableBaselineCount: p.r14MovableBaselineCount || 0,
    marks,
    r14MeasureMs,
    welcomeMaskReleasedAtMs: typeof window.__r15WelcomeMaskReleasedAtMs === 'number'
      ? window.__r15WelcomeMaskReleasedAtMs : null,
    firstRevealFrame
  };
}
"""

JS_ENTRY_READY = """
() => {
  const g = window.__game;
  const world = g && g.world;
  if (!world || typeof world.getTravelState !== 'function') return false;
  const t = world.getTravelState();
  if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.z) || !Number.isFinite(t.yaw)) return false;
  const w = document.getElementById('welcome');
  const l = document.getElementById('loading');
  const m = document.getElementById('minimap-button');
  if (!w || !w.hidden) return false;
  if (l && !l.hidden) return false;
  if (!m || m.hidden) return false;
  return performance.now();
}
"""

# 等待出生稳定：连续至少 8 帧、≥150ms 水平位移 <2mm，且非 autoWalk、处于步行模式。
JS_STABILIZE = """
(opts) => new Promise((resolve) => {
  const timeoutMs = Number(opts && opts.timeoutMs) || 8000;
  const needStable = 8;
  const minWindowMs = 150;
  const t0 = performance.now();
  let last = null;
  let stable = 0;
  let firstStableAt = null;
  const out = { ok: false, reason: null, at_ms: null, stable_frames: 0, focused: false, active_element: null };
  function read() {
    const g = window.__game;
    const world = g && g.world;
    const t = world && typeof world.getTravelState === 'function' ? world.getTravelState() : null;
    if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.z) || !Number.isFinite(t.yaw)) return null;
    const mode = t.mobility && t.mobility.mode ? t.mobility.mode : null;
    return { x: t.x, z: t.z, yaw: t.yaw, auto_walk: Boolean(t.autoWalk), mode, blocked: Boolean(t.blocked) };
  }
  function focusState() {
    const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : false;
    const el = document.activeElement;
    return { focused, active_element: el ? (el.id || el.tagName || null) : null };
  }
  function finish(reason) {
    const fs = focusState();
    out.reason = reason;
    out.at_ms = performance.now();
    out.stable_frames = stable;
    out.focused = fs.focused;
    out.active_element = fs.active_element;
    resolve(out);
  }
  function tick(now) {
    const s = read();
    if (!s) {
      last = null; stable = 0; firstStableAt = null;
    } else {
      const moved = last ? Math.hypot(s.x - last.x, s.z - last.z) : 0;
      const okFrame = !s.auto_walk && (s.mode === null || s.mode === 'walk') && moved < 0.002;
      stable = okFrame ? stable + 1 : 0;
      if (okFrame && firstStableAt === null) firstStableAt = now;
      last = s;
      if (stable >= needStable && firstStableAt !== null && now - firstStableAt >= minWindowMs && now - t0 >= minWindowMs) {
        out.ok = true;
        out.x = s.x;
        out.z = s.z;
        out.yaw = s.yaw;
        finish(null);
        return;
      }
    }
    if (now - t0 > timeoutMs) {
      finish(s ? 'unstable' : 'missing_state');
      return;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})
"""

JS_INSTALL_INPUT_OBSERVER = """
(arg) => {
  const p = window.__r20Probe = window.__r20Probe || {};
  p.inputStartMs = null;
  p.inputKind = (arg && arg.kind) || 'keyboard';
  if (p.inputKind === 'keyboard') {
    if (!p.keyboardObserverInstalled) {
      p.keyboardObserverInstalled = true;
      window.addEventListener('keydown', (event) => {
        if (event.code === 'KeyW' && p.inputStartMs == null) {
          p.inputStartMs = performance.now();
        }
      }, true);
    }
  } else {
    if (!p.padObserverInstalled) {
      p.padObserverInstalled = true;
      window.addEventListener('pointerdown', (event) => {
        if (event.pointerType !== 'touch' || p.inputStartMs != null) return;
        const pad = document.getElementById('touch-move');
        if (pad && (event.target === pad || pad.contains(event.target))) {
          p.inputStartMs = performance.now();
        }
      }, true);
    }
  }
  return true;
}
"""

JS_INPUT_OBSERVED = """
() => {
  const p = window.__r20Probe;
  return p && p.inputStartMs != null ? p.inputStartMs : false;
}
"""

JS_START_SAMPLER = """
() => {
  const p = window.__r20Probe = window.__r20Probe || {};
  const s = p.sampler = { frames: [], stop: false, startedAt: performance.now(), errors: [] };
  function frame(now) {
    if (s.stop) return;
    try {
      const g = window.__game;
      const world = g && g.world;
      const t = world && typeof world.getTravelState === 'function' ? world.getTravelState() : null;
      if (t && Number.isFinite(t.x) && Number.isFinite(t.z) && Number.isFinite(t.yaw)) {
        s.frames.push({
          t_ms: now,
          x: t.x,
          z: t.z,
          yaw: t.yaw,
          auto_walk: Boolean(t.autoWalk),
          mobility_mode: t.mobility && t.mobility.mode ? t.mobility.mode : null,
          blocked: Boolean(t.blocked)
        });
      } else {
        s.frames.push({ t_ms: now, missing: true });
      }
    } catch (error) {
      if (s.errors.length < 10) s.errors.push(String(error));
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return { startedAt: s.startedAt };
}
"""

JS_READ_SAMPLER = """
(from) => {
  const p = window.__r20Probe || {};
  const s = p.sampler;
  if (!s) return { frames: [], total: 0, stop: false, errors: ['missing_sampler'] };
  return {
    frames: s.frames.slice(from),
    total: s.frames.length,
    stop: s.stop,
    errors: s.errors.slice()
  };
}
"""

JS_STOP_SAMPLER = """
() => {
  const p = window.__r20Probe;
  const s = p && p.sampler;
  if (!s) return false;
  s.stop = true;
  return true;
}
"""

JS_RAF_WINDOW = """
(durationMs) => new Promise((resolve) => {
  const deltas = [];
  let last = null;
  const startedAtMs = performance.now();
  let count = 0;
  function tick(now) {
    if (last !== null) deltas.push(now - last);
    last = now;
    count += 1;
    if (now - startedAtMs < durationMs) {
      requestAnimationFrame(tick);
    } else {
      resolve({ startedAtMs, elapsedMs: now - startedAtMs, frames: count, deltas });
    }
  }
  requestAnimationFrame(tick);
})
"""

JS_GPU_PROBE = """
() => {
  const out = { ok: false, renderer: null, vendor: null, webgl2: false };
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return out;
    out.ok = true;
    out.webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    out.renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    out.vendor = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
    return out;
  } catch (error) {
    out.error = String(error);
    return out;
  }
}
"""


# ---------------------------------------------------------------------------
# 纯函数：统计、位移判定、汇总、序列、准入（可被 --stub 离线调用）
# ---------------------------------------------------------------------------

def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _is_finite_number(value):
    return _is_number(value)


def _r3(value):
    if value is None:
        return None
    return round(float(value), 3)


def percentile(values, q):
    """线性插值百分位（与 numpy 默认 method='linear' 一致）。"""
    if not isinstance(values, (list, tuple)):
        raise ValueError("values 必须是列表")
    qf = float(q)
    if not (0.0 <= qf <= 100.0):
        raise ValueError("q 必须在 0..100 之间")
    nums = sorted(float(v) for v in values if _is_number(v))
    if not nums:
        return None
    if len(nums) == 1:
        return nums[0]
    pos = (len(nums) - 1) * qf / 100.0
    lower = int(math.floor(pos))
    upper = int(math.ceil(pos))
    if lower == upper:
        return nums[lower]
    frac = pos - lower
    return nums[lower] + (nums[upper] - nums[lower]) * frac


def summarize_frame_intervals(deltas_ms):
    """汇总 rAF 帧间隔（毫秒）：仅接受有限且 >0 的间隔，其余计入 invalid_count。"""
    if deltas_ms is None:
        deltas_ms = []
    if not isinstance(deltas_ms, (list, tuple)):
        raise ValueError("deltas_ms 必须是列表")
    valid = []
    invalid = 0
    for value in deltas_ms:
        if _is_number(value) and float(value) > 0.0:
            valid.append(float(value))
        else:
            invalid += 1
    if not valid:
        return {
            "count": 0,
            "p50_ms": None,
            "p95_ms": None,
            "p99_ms": None,
            "mean_ms": None,
            "min_ms": None,
            "max_ms": None,
            "frames_over_50ms": 0,
            "invalid_count": invalid,
        }
    return {
        "count": len(valid),
        "p50_ms": _r3(percentile(valid, 50)),
        "p95_ms": _r3(percentile(valid, 95)),
        "p99_ms": _r3(percentile(valid, 99)),
        "mean_ms": _r3(sum(valid) / len(valid)),
        "min_ms": _r3(min(valid)),
        "max_ms": _r3(max(valid)),
        "frames_over_50ms": sum(1 for v in valid if v > 50.0),
        "invalid_count": invalid,
    }


def input_direction(yaw, forward=1.0, right=0.0):
    """world.mjs 约定的水平输入方向：yaw=0 面朝 -Z；返回归一化 (x, z)。"""
    f = float(forward or 0.0)
    r = float(right or 0.0)
    fx = math.sin(yaw) * f + math.cos(yaw) * r
    fz = -math.cos(yaw) * f + math.sin(yaw) * r
    length = math.hypot(fx, fz)
    if length <= 1e-12:
        return 0.0, 0.0
    return fx / length, fz / length


def _normalize_frame(frame):
    if not isinstance(frame, dict):
        return {"missing": True}
    out = dict(frame)
    for key in ("t_ms", "x", "z", "yaw"):
        if key in out:
            value = out[key]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                out[key] = None
            else:
                try:
                    out[key] = float(value)
                except (TypeError, ValueError, OverflowError):
                    out[key] = None
    return out


def _frame_valid(frame):
    if not isinstance(frame, dict) or frame.get("missing"):
        return False
    for key in ("t_ms", "x", "z", "yaw"):
        value = frame.get(key)
        if not _is_number(value):
            return False
    return True


def _frame_auto(frame):
    return bool(frame.get("auto_walk", frame.get("autoWalk", False)))


def _frame_mode(frame):
    mode = frame.get("mobility_mode")
    if mode is None:
        mobility = frame.get("mobility")
        if isinstance(mobility, dict):
            mode = mobility.get("mode")
    return mode


def _frame_blocked(frame):
    return bool(frame.get("blocked"))


def _wrap_angle(angle):
    return math.remainder(angle, 2.0 * math.pi)


def _classify_step(from_frame, to_frame, yaw, forward, right, thresholds):
    dt_ms = to_frame["t_ms"] - from_frame["t_ms"]
    dx = to_frame["x"] - from_frame["x"]
    dz = to_frame["z"] - from_frame["z"]
    dist = math.hypot(dx, dz)
    dirx, dirz = input_direction(yaw, forward, right)
    proj = dx * dirx + dz * dirz
    alignment = (proj / dist) if dist > 0.0 else None
    speed = (dist / (dt_ms / 1000.0)) if dt_ms > 0.0 else None
    detail = {
        "from_t_ms": _r3(from_frame["t_ms"]),
        "to_t_ms": _r3(to_frame["t_ms"]),
        "dt_ms": _r3(dt_ms),
        "dx_m": round(dx, 6),
        "dz_m": round(dz, 6),
        "dist_m": round(dist, 6),
        "speed_mps": None if speed is None else round(speed, 6),
        "direction_x": round(dirx, 6),
        "direction_z": round(dirz, 6),
        "projection_m": round(proj, 6),
        "alignment": None if alignment is None else round(alignment, 6),
    }
    reason = None
    if dt_ms <= 0.0:
        reason = "time_unstable"
    elif dist > thresholds["max_step_m"]:
        reason = "teleport_step"
    elif speed is not None and speed > thresholds["max_speed_mps"]:
        reason = "teleport_speed"
    elif dist < thresholds["min_step_m"]:
        reason = "drift"
    elif alignment is None or alignment <= 0.0:
        reason = "opposite"
    elif alignment < thresholds["min_alignment"]:
        reason = "off_direction"
    elif proj < thresholds["min_step_m"]:
        reason = "drift"
    return {"reason": reason, "detail": detail}


def judge_first_visible_displacement(
    frames,
    *,
    input_started_ms,
    input_forward=1.0,
    input_right=0.0,
    min_step_m=MIN_STEP_M,
    max_step_m=MAX_STEP_M,
    max_speed_mps=MAX_SPEED_MPS,
    min_alignment=MIN_ALIGNMENT,
    max_yaw_step_rad=MAX_YAW_STEP_RAD,
):
    """判断真实输入后是否出现“沿输入方向连续两帧”的可见位移。

    frames 元素字段：t_ms, x, z, yaw（必填）；auto_walk, mobility_mode, blocked,
    missing（可选）。候选使用三帧 (a, b, c)，要求三帧时间均不早于
    input_started_ms、非 autoWalk、步行模式、未 blocked、yaw 无剧烈跳变（排除自动
    镜头）；a→b 与 b→c 两段都必须通过：非瞬移（单步位移与速度上限）、非漂移
    （沿输入方向投影 ≥ min_step_m）、方向一致（投影对齐度 ≥ min_alignment 且非反
    方向）。命中即返回首个位移帧 b 与确认帧 c；否则返回 detected=False 及分类拒绝
    计数，不修改输入。
    """
    if not isinstance(frames, list):
        raise ValueError("frames 必须是列表")
    if not _is_number(input_started_ms):
        raise ValueError("input_started_ms 必须是有限数值")
    start_ms = float(input_started_ms)
    forward = float(input_forward) if _is_number(input_forward) else 0.0
    right = float(input_right) if _is_number(input_right) else 0.0
    if not (_is_number(min_step_m) and _is_number(max_step_m) and _is_number(max_speed_mps)
            and _is_number(min_alignment) and _is_number(max_yaw_step_rad)):
        raise ValueError("阈值必须为有限数值")
    thresholds = {
        "min_step_m": float(min_step_m),
        "max_step_m": float(max_step_m),
        "max_speed_mps": float(max_speed_mps),
        "min_alignment": float(min_alignment),
        "max_yaw_step_rad": float(max_yaw_step_rad),
    }
    if input_direction(0.0, forward, right) == (0.0, 0.0):
        raise ValueError("input_forward 与 input_right 不能同时为 0")

    normalized = [_normalize_frame(frame) for frame in frames]
    rejections = {}

    def reject(reason):
        rejections[reason] = rejections.get(reason, 0) + 1

    evaluated = 0
    count = len(normalized)
    for k in range(1, count - 1):
        evaluated += 1
        a, b, c = normalized[k - 1], normalized[k], normalized[k + 1]
        if not (_frame_valid(a) and _frame_valid(b) and _frame_valid(c)):
            reject("invalid_frame")
            continue
        if a["t_ms"] < start_ms or b["t_ms"] < start_ms or c["t_ms"] < start_ms:
            reject("before_input")
            continue
        if b["t_ms"] <= a["t_ms"] or c["t_ms"] <= b["t_ms"]:
            reject("time_unstable")
            continue
        if _frame_auto(a) or _frame_auto(b) or _frame_auto(c):
            reject("auto_walk")
            continue
        mode_a, mode_b, mode_c = _frame_mode(a), _frame_mode(b), _frame_mode(c)
        if any(mode not in (None, "walk") for mode in (mode_a, mode_b, mode_c)):
            reject("not_walking")
            continue
        if _frame_blocked(a) or _frame_blocked(b) or _frame_blocked(c):
            reject("blocked")
            continue
        yaw_ab = _wrap_angle(b["yaw"] - a["yaw"])
        yaw_bc = _wrap_angle(c["yaw"] - b["yaw"])
        if abs(yaw_ab) > thresholds["max_yaw_step_rad"] or abs(yaw_bc) > thresholds["max_yaw_step_rad"]:
            reject("yaw_unstable")
            continue
        step1 = _classify_step(a, b, b["yaw"], forward, right, thresholds)
        step2 = _classify_step(b, c, c["yaw"], forward, right, thresholds)
        reasons = [reason for reason in (step1["reason"], step2["reason"]) if reason]
        if reasons:
            reject(reasons[0])
            continue
        return {
            "detected": True,
            "first_frame_index": k,
            "confirm_frame_index": k + 1,
            "first_displacement_ms": _r3(b["t_ms"]),
            "confirmed_ms": _r3(c["t_ms"]),
            "input_forward": forward,
            "input_right": right,
            "steps": [step1["detail"], step2["detail"]],
            "thresholds": thresholds,
            "evaluated_candidates": evaluated,
            "rejections": dict(rejections),
        }

    return {
        "detected": False,
        "first_frame_index": None,
        "confirm_frame_index": None,
        "first_displacement_ms": None,
        "confirmed_ms": None,
        "input_forward": forward,
        "input_right": right,
        "steps": [],
        "thresholds": thresholds,
        "evaluated_candidates": evaluated,
        "rejections": dict(rejections),
    }


def _stat_block(values):
    nums = sorted(float(v) for v in values if _is_number(v))
    if not nums:
        return {
            "valid_count": 0,
            "p50_ms": None,
            "p95_ms": None,
            "min_ms": None,
            "max_ms": None,
            "mean_ms": None,
        }
    return {
        "valid_count": len(nums),
        "p50_ms": _r3(percentile(nums, 50)),
        "p95_ms": _r3(percentile(nums, 95)),
        "min_ms": _r3(nums[0]),
        "max_ms": _r3(nums[-1]),
        "mean_ms": _r3(sum(nums) / len(nums)),
    }


def aggregate_samples(samples, group_fields=("device", "confirm_pattern", "cache")):
    """按 设备×确认方式×缓存 汇总样本；失败与超时样本单列保留，绝不删样。"""
    if not isinstance(samples, list):
        raise ValueError("samples 必须是列表")
    grouped = {}
    order = []
    for idx, raw_sample in enumerate(samples):
        sample = raw_sample if isinstance(raw_sample, dict) else {
            "status": "failed",
            "error": "malformed_sample",
            "stage": "input",
            "metrics": {},
        }
        key = "|".join(str(sample.get(field, "unknown")) for field in group_fields)
        if key not in grouped:
            grouped[key] = []
            order.append(key)
        grouped[key].append((idx, sample))

    all_failures = []
    all_missing_hooks = []
    groups = {}
    totals = {"total": 0, "ok": 0, "failed": 0, "timeout": 0, "other": 0}
    for key in order:
        items = grouped[key]
        parts = key.split("|")
        device = parts[0] if len(parts) > 0 else "unknown"
        pattern = parts[1] if len(parts) > 1 else "unknown"
        cache = parts[2] if len(parts) > 2 else "unknown"
        statuses = [(idx, sample, sample.get("status")) for idx, sample in items]
        ok_items = [(idx, sample) for idx, sample, status in statuses if status == "ok"]
        failed = sum(1 for _, _, status in statuses if status == "failed")
        timeout = sum(1 for _, _, status in statuses if status == "timeout")
        other = sum(1 for _, _, status in statuses if status not in ("ok", "failed", "timeout"))
        total = len(items)
        failures = []
        for idx, sample, status in statuses:
            if status == "ok":
                continue
            failure = {
                "group": key,
                "sample_index": idx,
                "device": device,
                "confirm_pattern": pattern,
                "cache": cache,
                "status": status if status in ("failed", "timeout") else "failed",
                "error": sample.get("error"),
                "stage": sample.get("stage"),
            }
            failures.append(failure)
            all_failures.append(failure)
        missing_hooks = []
        for idx, sample in ok_items:
            metrics = sample.get("metrics") if isinstance(sample.get("metrics"), dict) else {}
            missing = [name for name in METRIC_NAMES if not _is_number(metrics.get(name))]
            if missing:
                entry = {
                    "group": key,
                    "sample_index": idx,
                    "device": device,
                    "confirm_pattern": pattern,
                    "cache": cache,
                    "missing": missing,
                }
                missing_hooks.append(entry)
                all_missing_hooks.append(entry)
        metric_summaries = {}
        for name in METRIC_NAMES:
            values = []
            for _, sample in ok_items:
                metrics = sample.get("metrics") if isinstance(sample.get("metrics"), dict) else {}
                value = metrics.get(name)
                if _is_number(value):
                    values.append(float(value))
            block = _stat_block(values)
            block["missing_count"] = total - block["valid_count"]
            block["total"] = total
            metric_summaries[name] = block
        pooled_deltas = []
        pooled_samples = 0
        for _, sample in ok_items:
            raw = sample.get("raw") if isinstance(sample.get("raw"), dict) else {}
            deltas = raw.get("post_entry_deltas_ms")
            if isinstance(deltas, list) and deltas:
                pooled_deltas.extend(deltas)
                pooled_samples += 1
        post_entry_pooled = None
        if pooled_deltas:
            ps = summarize_frame_intervals(pooled_deltas)
            post_entry_pooled = {
                "samples": pooled_samples,
                "count": ps["count"],
                "p50_ms": ps["p50_ms"],
                "p95_ms": ps["p95_ms"],
                "p99_ms": ps["p99_ms"],
                "max_ms": ps["max_ms"],
                "frames_over_50ms": ps["frames_over_50ms"],
                "invalid_count": ps["invalid_count"],
            }
        groups[key] = {
            "device": device,
            "confirm_pattern": pattern,
            "cache": cache,
            "total": total,
            "ok": len(ok_items),
            "failed": failed,
            "timeout": timeout,
            "other": other,
            "ok_rate": round(len(ok_items) / total, 4) if total else 0.0,
            "failures": failures,
            "timeouts": timeout,
            "missing_timing_hooks": missing_hooks,
            "metrics": metric_summaries,
            "post_entry_pooled": post_entry_pooled,
        }
        totals["total"] += total
        totals["ok"] += len(ok_items)
        totals["failed"] += failed
        totals["timeout"] += timeout
        totals["other"] += other

    summary = dict(totals)
    summary["ok_rate"] = round(totals["ok"] / totals["total"], 4) if totals["total"] else 0.0
    summary["failures"] = all_failures
    summary["missing_timing_hooks"] = all_missing_hooks
    summary["timing_hooks_complete"] = not all_missing_hooks
    summary["groups"] = groups
    return summary


def build_alternating_sequence(
    samples,
    devices=DEFAULT_DEVICES,
    cache_states=CACHE_STATES,
    confirm_patterns=DEFAULT_CONFIRM_PATTERNS,
    rotate_start=True,
    start_with="cold",
):
    """生成冷/暖交替取样序列：每个（设备×确认方式）单元内冷/暖严格交替。

    samples 为每个单元的样本数（默认即 --samples）；奇数时起始态比另一态多 1。
    rotate_start=True 时按单元轮换起始缓存态，避免系统性的先后次序偏差。
    """
    if isinstance(samples, bool) or not isinstance(samples, int) or samples < 1:
        raise ValueError("samples 必须是正整数")
    devices = tuple(devices)
    patterns = tuple(confirm_patterns)
    states = tuple(cache_states)
    if not devices or any(not isinstance(d, str) or not d for d in devices):
        raise ValueError("devices 必须是非空字符串列表")
    if not patterns or any(not isinstance(p, str) or not p for p in patterns):
        raise ValueError("confirm_patterns 必须是非空字符串列表")
    if len(set(devices)) != len(devices) or len(set(patterns)) != len(patterns):
        raise ValueError("devices / confirm_patterns 不允许重复")
    if set(states) != {"cold", "warm"} or len(states) != 2:
        raise ValueError("cache_states 必须恰好包含 cold 与 warm")
    if start_with not in ("cold", "warm"):
        raise ValueError("start_with 必须是 cold 或 warm")
    if not isinstance(rotate_start, bool):
        raise ValueError("rotate_start 必须是布尔值")
    first_state = start_with
    other_state = "warm" if start_with == "cold" else "cold"
    cells = [(device, pattern) for device in devices for pattern in patterns]
    sequence = []
    index = 0
    for cell_index, (device, pattern) in enumerate(cells):
        cell = f"{device}|{pattern}"
        if rotate_start and cell_index % 2 == 1:
            initial = other_state
        else:
            initial = first_state
        for slot in range(samples):
            cache = initial if slot % 2 == 0 else (other_state if initial == first_state else first_state)
            sequence.append({
                "index": index,
                "device": device,
                "confirm_pattern": pattern,
                "cache": cache,
                "cell": cell,
                "cell_index": cell_index,
                "slot": slot,
            })
            index += 1
    return sequence


def _report_groups(report):
    if not isinstance(report, dict):
        return {}
    if isinstance(report.get("groups"), dict):
        return report["groups"]
    summary = report.get("summary")
    if isinstance(summary, dict) and isinstance(summary.get("groups"), dict):
        return summary["groups"]
    if report and all(isinstance(v, dict) and "metrics" in v for v in report.values()):
        return report
    return {}


def _group_metric(groups, key, metric, stat):
    group = groups.get(key)
    if not isinstance(group, dict):
        return None
    metrics = group.get("metrics")
    if not isinstance(metrics, dict):
        return None
    block = metrics.get(metric)
    if not isinstance(block, dict):
        return None
    value = block.get(stat)
    return float(value) if _is_number(value) else None


def _group_frame_p95(groups, key):
    group = groups.get(key)
    if not isinstance(group, dict):
        return None, None
    pooled = group.get("post_entry_pooled")
    if isinstance(pooled, dict) and _is_number(pooled.get("p95_ms")):
        return float(pooled["p95_ms"]), "pooled"
    return _group_metric(groups, key, "post_entry_frame_p95_ms", "p95_ms"), "per_sample_p95"


def evaluate_admission(baseline_report, candidate_report):
    """按脑图 WP-F 准入线比较基线与候选报告。

    - 两端冷启动：confirm_to_displacement_ms p50 至少缩短 20%，p95 不退；
    - 暖缓存、欢迎可操作、导航到位移、入城后 10 秒帧间隔 p95 退化均 ≤5%；
    - 缺基线或计时钩子 → unverified；任一明确未达标 → fail；全部达标 → pass。
    """
    baseline_groups = _report_groups(baseline_report)
    candidate_groups = _report_groups(candidate_report)
    if not baseline_groups or not candidate_groups:
        reasons = []
        if not baseline_groups:
            reasons.append("missing_baseline")
        if not candidate_groups:
            reasons.append("missing_candidate")
        return {
            "verdict": "unverified",
            "reasons": reasons,
            "checks": [],
            "thresholds": {
                "cold_confirm_p50_improvement_min": 0.20,
                "cold_confirm_p95_no_regression": 1.0,
                "regression_max": 1.05,
            },
        }

    devices = []
    patterns = []
    for key in baseline_groups:
        parts = key.split("|")
        if len(parts) != 3:
            continue
        if parts[0] not in devices:
            devices.append(parts[0])
        if parts[1] not in patterns:
            patterns.append(parts[1])

    checks = []

    def add_check(name, device, pattern, cache, metric, stat, base_value, cand_value, rule, limit, source=None):
        entry = {
            "name": name,
            "device": device,
            "confirm_pattern": pattern,
            "cache": cache,
            "metric": metric,
            "stat": stat,
            "baseline": _r3(base_value),
            "candidate": _r3(cand_value),
            "rule": rule,
            "limit": limit,
            "delta_pct": None,
            "passed": None,
            "reason": None,
        }
        if source is not None:
            entry["source"] = source
        if base_value is None:
            entry["reason"] = "missing_baseline"
        elif cand_value is None:
            entry["reason"] = "missing_candidate"
        elif base_value <= 0.0:
            entry["reason"] = "zero_baseline"
        else:
            entry["delta_pct"] = round((cand_value - base_value) / base_value * 100.0, 3)
            if rule == "improve_at_least":
                entry["passed"] = ((base_value - cand_value) / base_value) >= (limit - 1e-9)
                if not entry["passed"]:
                    entry["reason"] = "insufficient_improvement"
            elif rule == "not_worse":
                entry["passed"] = cand_value <= base_value * (limit + 1e-9)
                if not entry["passed"]:
                    entry["reason"] = "regressed"
            elif rule == "regress_at_most":
                entry["passed"] = cand_value <= base_value * (limit + 1e-9)
                if not entry["passed"]:
                    entry["reason"] = "regressed"
            else:
                raise ValueError("未知准入规则: " + str(rule))
        checks.append(entry)

    for device in devices:
        for pattern in patterns:
            cold_key = f"{device}|{pattern}|cold"
            warm_key = f"{device}|{pattern}|warm"
            # 冷启动确认到位移：p50 至少缩短 20%，p95 不退。
            add_check(
                "cold_confirm_to_displacement_p50", device, pattern, "cold",
                "confirm_to_displacement_ms", "p50_ms",
                _group_metric(baseline_groups, cold_key, "confirm_to_displacement_ms", "p50_ms"),
                _group_metric(candidate_groups, cold_key, "confirm_to_displacement_ms", "p50_ms"),
                "improve_at_least", 0.20,
            )
            add_check(
                "cold_confirm_to_displacement_p95", device, pattern, "cold",
                "confirm_to_displacement_ms", "p95_ms",
                _group_metric(baseline_groups, cold_key, "confirm_to_displacement_ms", "p95_ms"),
                _group_metric(candidate_groups, cold_key, "confirm_to_displacement_ms", "p95_ms"),
                "not_worse", 1.0,
            )
            # 暖缓存确认到位移 p95 退化 ≤5%。
            add_check(
                "warm_confirm_to_displacement_p95", device, pattern, "warm",
                "confirm_to_displacement_ms", "p95_ms",
                _group_metric(baseline_groups, warm_key, "confirm_to_displacement_ms", "p95_ms"),
                _group_metric(candidate_groups, warm_key, "confirm_to_displacement_ms", "p95_ms"),
                "regress_at_most", 1.05,
            )
            for cache in CACHE_STATES:
                key = f"{device}|{pattern}|{cache}"
                add_check(
                    f"{cache}_nav_to_welcome_p95", device, pattern, cache,
                    "nav_to_welcome_ms", "p95_ms",
                    _group_metric(baseline_groups, key, "nav_to_welcome_ms", "p95_ms"),
                    _group_metric(candidate_groups, key, "nav_to_welcome_ms", "p95_ms"),
                    "regress_at_most", 1.05,
                )
                add_check(
                    f"{cache}_nav_to_displacement_p95", device, pattern, cache,
                    "nav_to_displacement_ms", "p95_ms",
                    _group_metric(baseline_groups, key, "nav_to_displacement_ms", "p95_ms"),
                    _group_metric(candidate_groups, key, "nav_to_displacement_ms", "p95_ms"),
                    "regress_at_most", 1.05,
                )
                base_frame, base_src = _group_frame_p95(baseline_groups, key)
                cand_frame, cand_src = _group_frame_p95(candidate_groups, key)
                add_check(
                    f"{cache}_post_entry_frame_p95", device, pattern, cache,
                    "post_entry_frame_intervals", "p95_ms",
                    base_frame, cand_frame,
                    "regress_at_most", 1.05,
                    source=cand_src or base_src,
                )

    failed = [c for c in checks if c["passed"] is False]
    unverified = [c for c in checks if c["passed"] is None]
    reasons = []
    for check in checks:
        if check["passed"] is None:
            reasons.append(f"{check['name']}:{check['reason']}")
        elif check["passed"] is False:
            reasons.append(f"{check['name']}:{check['reason']}")
    if not checks:
        verdict = "unverified"
        reasons = ["no_checks"]
    elif failed:
        verdict = "fail"
    elif unverified:
        verdict = "unverified"
    else:
        verdict = "pass"
    return {
        "verdict": verdict,
        "reasons": reasons,
        "checks": checks,
        "thresholds": {
            "cold_confirm_p50_improvement_min": 0.20,
            "cold_confirm_p95_no_regression": 1.0,
            "regression_max": 1.05,
        },
    }


# ---------------------------------------------------------------------------
# 离线桩模式（--stub）：只运行纯函数判定，不启动浏览器、不读取 dist
# ---------------------------------------------------------------------------

def run_stub(path):
    try:
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"[r20-entry-probe] 无法读取桩输入 {path}: {exc}", file=sys.stderr)
        return 2
    if not isinstance(payload, dict) or not isinstance(payload.get("operations"), list):
        print("[r20-entry-probe] 桩输入必须是包含 operations 数组的 JSON 对象", file=sys.stderr)
        return 2
    results = []
    for op_index, op in enumerate(payload["operations"]):
        try:
            if not isinstance(op, dict):
                raise ValueError("operation 必须是对象")
            kind = op.get("op")
            if kind == "displacement":
                thresholds = {}
                for name in ("min_step_m", "max_step_m", "max_speed_mps", "min_alignment", "max_yaw_step_rad"):
                    if name in op:
                        thresholds[name] = op[name]
                frames = op.get("frames")
                if not isinstance(frames, list):
                    raise ValueError("frames 必须是列表")
                result = judge_first_visible_displacement(
                    frames,
                    input_started_ms=op.get("input_started_ms"),
                    input_forward=op.get("input_forward", 1.0),
                    input_right=op.get("input_right", 0.0),
                    **thresholds,
                )
            elif kind == "frame_intervals":
                deltas = op.get("deltas_ms")
                if not isinstance(deltas, list):
                    raise ValueError("deltas_ms 必须是列表")
                result = summarize_frame_intervals(deltas)
            elif kind == "summarize_samples":
                samples = op.get("samples")
                if not isinstance(samples, list):
                    raise ValueError("samples 必须是列表")
                fields = tuple(op.get("group_fields", ("device", "confirm_pattern", "cache")))
                result = aggregate_samples(samples, group_fields=fields)
            elif kind == "sequence":
                result = build_alternating_sequence(
                    op.get("samples"),
                    devices=op.get("devices", DEFAULT_DEVICES),
                    cache_states=op.get("cache_states", CACHE_STATES),
                    confirm_patterns=op.get("confirm_patterns", DEFAULT_CONFIRM_PATTERNS),
                    rotate_start=op.get("rotate_start", True),
                    start_with=op.get("start_with", "cold"),
                )
            elif kind == "admission":
                result = evaluate_admission(op.get("baseline"), op.get("candidate"))
            else:
                raise ValueError(f"未知 op: {kind}")
        except Exception as exc:
            print(f"[r20-entry-probe] 桩操作 #{op_index} 失败: {exc}", file=sys.stderr)
            return 2
        results.append(result)
    print(json.dumps({"mode": "stub", "ok": True, "results": results}, ensure_ascii=False))
    return 0


# ---------------------------------------------------------------------------
# 只读静态服务
# ---------------------------------------------------------------------------

_MIME = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".wasm": "application/wasm",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".bin": "application/octet-stream",
    ".txt": "text/plain; charset=utf-8",
    ".map": "application/json; charset=utf-8",
}


def _guess_mime(path):
    suffix = path.suffix.lower()
    if suffix in _MIME:
        return _MIME[suffix]
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


class _ReadOnlyStaticHandler(BaseHTTPRequestHandler):
    server_version = "R20EntryProbe/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):  # noqa: A002 - silence access log
        return

    def _method_not_allowed(self):
        self.send_response(405)
        self.send_header("Allow", "GET, HEAD")
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def do_POST(self):
        self._method_not_allowed()

    def do_PUT(self):
        self._method_not_allowed()

    def do_DELETE(self):
        self._method_not_allowed()

    def do_PATCH(self):
        self._method_not_allowed()

    def do_OPTIONS(self):
        self._method_not_allowed()

    def do_HEAD(self):
        self._serve(head_only=True)

    def do_GET(self):
        self._serve(head_only=False)

    def _serve(self, head_only):
        parsed = urlsplit(self.path)
        rel = unquote(parsed.path or "/")
        if rel in ("", "/"):
            rel = "/index.html"
        if "\x00" in rel:
            self.send_error(400)
            return
        root = Path(self.server.root).resolve()
        try:
            target = (root / rel.lstrip("/")).resolve()
            target.relative_to(root)
        except ValueError:
            self.send_error(403)
            return
        except OSError:
            self.send_error(404)
            return
        if target.is_dir() or not target.is_file():
            self.send_error(404)
            return
        try:
            size = target.stat().st_size
        except OSError:
            self.send_error(404)
            return
        name = target.name.lower()
        if target.suffix.lower() in (".html", ".htm") or name in ("sw.js", "manifest.webmanifest", "build-info.json"):
            cache_control = "no-cache"
        else:
            cache_control = "public, max-age=3600"
        self.send_response(200)
        self.send_header("Content-Type", _guess_mime(target))
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", cache_control)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if head_only:
            return
        try:
            with target.open("rb") as handle:
                while True:
                    chunk = handle.read(64 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass


class _ProbeStaticServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, root):
        self.root = str(root)
        super().__init__(address, _ReadOnlyStaticHandler)


def start_read_only_server(root):
    server = _ProbeStaticServer(("127.0.0.1", 0), root)
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()
    host, port = server.server_address[0], server.server_address[1]
    return server, f"http://{host}:{port}/"


def read_dist_metadata(dist_dir):
    base = Path(dist_dir).resolve()
    meta = {"path": str(base), "files": {}, "build_info": None}
    for name in ("index.html", "build-info.json", "manifest.webmanifest"):
        path = base / name
        if path.is_file():
            data = path.read_bytes()
            meta["files"][name] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    build_info_path = base / "build-info.json"
    if build_info_path.is_file():
        try:
            raw = json.loads(build_info_path.read_text(encoding="utf-8"))
            keys = (
                "version", "commit", "dirty", "target", "bundled", "bundleFingerprint",
                "builtAt", "cacheVersion", "schemaVersion", "sourceSha256",
            )
            meta["build_info"] = {key: raw.get(key) for key in keys if key in raw}
        except Exception as exc:
            meta["build_info_error"] = str(exc)[:200]
    file_count = 0
    total_bytes = 0
    for path in base.rglob("*"):
        if path.is_file():
            file_count += 1
            try:
                total_bytes += path.stat().st_size
            except OSError:
                pass
    meta["file_count"] = file_count
    meta["total_bytes"] = total_bytes
    return meta


# ---------------------------------------------------------------------------
# 真实运行（Playwright，始终 headless）
# ---------------------------------------------------------------------------

PW_TIMEOUT_ERROR = None


def _wait_value(page, js, timeout_ms):
    handle = page.wait_for_function(js, timeout=timeout_ms, polling="raf")
    try:
        return handle.json_value()
    finally:
        try:
            handle.dispose()
        except Exception:
            pass


def _activate(page, selector, device, timeout_ms=15000):
    locator = page.locator(selector).first
    locator.wait_for(state="visible", timeout=timeout_ms)
    if device == "mobile":
        locator.tap(timeout=timeout_ms)
    else:
        locator.click(timeout=timeout_ms)


def _release_input(page, cdp, held):
    try:
        if held == "keyboard":
            page.keyboard.up("KeyW")
        elif held == "touch" and cdp is not None:
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    except Exception:
        pass


def _joystick_box(page, timeout_ms=4000):
    deadline = time.monotonic() + timeout_ms / 1000.0
    while True:
        box = None
        visible = False
        try:
            locator = page.locator("#touch-move").first
            visible = locator.is_visible()
            if visible:
                box = locator.bounding_box()
        except Exception:
            box = None
            visible = False
        if visible and box and box.get("width", 0) > 0 and box.get("height", 0) > 0:
            return box
        if time.monotonic() >= deadline:
            return None
        page.wait_for_timeout(50)


def _context_options(device):
    profile = DEVICE_PROFILES[device]
    return {
        "viewport": dict(profile["viewport"]),
        "device_scale_factor": profile["device_scale_factor"],
        "is_mobile": profile["is_mobile"],
        "has_touch": profile["has_touch"],
        "locale": "zh-CN",
        "timezone_id": "Asia/Shanghai",
        "color_scheme": "light",
        "service_workers": "block",
    }


def _is_software_gpu(gpu):
    text = " ".join(str(gpu.get(key) or "") for key in ("renderer", "vendor")).lower()
    return any(marker in text for marker in SOFTWARE_GPU_MARKERS)


def _execute_sample(args, page, cdp, device, pattern, cache, sample):
    details = sample["details"]
    # 1) 导航 → 欢迎可操作
    sample["stage"] = "welcome"
    url = sample["_url"]
    page.goto(url, wait_until="commit", timeout=int(args.welcome_timeout_s * 1000))
    welcome_ready_ms = _wait_value(page, JS_WELCOME_READY, int(args.welcome_timeout_s * 1000))
    sample["metrics"]["nav_to_welcome_ms"] = _r3(welcome_ready_ms)
    details["welcome_ready_ms"] = _r3(welcome_ready_ms)

    # 2) 进入角色创建 → 市民名片
    sample["stage"] = "creator"
    _activate(page, "#start-button", device, timeout_ms=15000)
    page.locator("#character-editor").wait_for(state="visible", timeout=30000)
    page.locator("#character-next").wait_for(state="visible", timeout=15000)
    _activate(page, "#character-next", device, timeout_ms=15000)
    page.locator('#character-editor[data-step="name"]').wait_for(state="visible", timeout=15000)
    page.locator("#character-nickname").wait_for(state="visible", timeout=10000)
    spawn_select = page.locator("#character-spawn-preset").first
    details["spawn_requested"] = args.spawn
    details["spawn_option_found"] = False
    if spawn_select.count() > 0 and args.spawn:
        try:
            options = spawn_select.evaluate("el => Array.from(el.options).map(o => o.value)")
        except Exception:
            options = []
        if args.spawn in options:
            spawn_select.select_option(args.spawn)
            details["spawn_option_found"] = True
        details["spawn_selected"] = spawn_select.input_value()
    page.locator("#character-nickname").fill(args.nickname)

    # 3) 在真实提交前安装只读 submit / R14 标记观察器
    page.evaluate(JS_INSTALL_CONFIRM_OBSERVER)
    resident_ready_ms = _wait_value(page, JS_RESIDENT_READY, 15000)
    details["resident_ready_ms"] = _r3(resident_ready_ms)
    if pattern == "stay5":
        page.wait_for_timeout(int(args.stay_ms))

    # 4) 有效确认 → R14 里程碑（本次提交后首个新增 r14-enter-movable）
    sample["stage"] = "confirm"
    _activate(page, "#character-confirm", device, timeout_ms=15000)
    try:
        submit_at_ms = _wait_value(page, JS_SUBMIT_OBSERVED, int(args.confirm_timeout_s * 1000))
    except Exception as exc:
        if PW_TIMEOUT_ERROR is not None and isinstance(exc, PW_TIMEOUT_ERROR):
            sample["status"] = "timeout"
            sample["error"] = "confirm_submit_missing"
            sample["stage"] = "confirm"
            try:
                details["marks"] = page.evaluate(JS_READ_MARKS)
            except Exception:
                pass
            return
        raise
    submit_at_ms = float(submit_at_ms)
    details["submit_at_ms"] = _r3(submit_at_ms)
    details["stay_elapsed_ms"] = _r3(submit_at_ms - float(resident_ready_ms))

    sample["stage"] = "r14"
    try:
        _wait_value(page, JS_R14_OBSERVED, int(args.entry_timeout_s * 1000))
    except Exception as exc:
        if PW_TIMEOUT_ERROR is not None and isinstance(exc, PW_TIMEOUT_ERROR):
            sample["status"] = "timeout"
            sample["error"] = "r14_milestone_timeout"
            sample["stage"] = "r14"
            try:
                details["marks"] = page.evaluate(JS_READ_MARKS)
            except Exception:
                pass
            return
        raise
    marks = page.evaluate(JS_READ_MARKS) or {}
    details["marks"] = marks
    confirm_baseline = int(marks.get("r14BaselineCount") or 0)
    movable_baseline = int(marks.get("r14MovableBaselineCount") or 0)
    all_marks = marks.get("marks") if isinstance(marks.get("marks"), dict) else {}
    new_confirm_marks = [float(v) for v in (all_marks.get("r14-confirm-resident") or [])[confirm_baseline:]]
    new_movable_marks = [float(v) for v in (all_marks.get("r14-enter-movable") or [])[movable_baseline:]]
    details["new_confirm_marks_ms"] = [_r3(v) for v in new_confirm_marks]
    details["new_movable_marks_ms"] = [_r3(v) for v in new_movable_marks]
    details["app_r14_measure_ms"] = _r3(marks.get("r14MeasureMs"))
    details["submit_count"] = marks.get("submitCount")
    details["submit_nickname_length"] = marks.get("submitNicknameLength")
    if int(marks.get("submitNicknameLength") or 0) <= 0:
        sample["status"] = "failed"
        sample["error"] = "confirm_invalid_nickname"
        sample["stage"] = "confirm"
        return
    if not new_movable_marks:
        sample["status"] = "timeout"
        sample["error"] = "r14_milestone_missing"
        sample["stage"] = "r14"
        return
    r14_movable_ms = new_movable_marks[0]
    details["r14_movable_ms"] = _r3(r14_movable_ms)
    sample["metrics"]["valid_confirm_to_r14_ms"] = _r3(max(0.0, r14_movable_ms - submit_at_ms))

    # 5) 等入城可交互（欢迎/加载遮罩隐藏、HUD 出现、状态可读）
    sample["stage"] = "entry"
    entry_ready_ms = _wait_value(page, JS_ENTRY_READY, int(args.entry_timeout_s * 1000))
    entry_ready_ms = float(entry_ready_ms)
    details["entry_ready_ms"] = _r3(entry_ready_ms)
    details["r14_to_entry_ready_ms"] = _r3(entry_ready_ms - r14_movable_ms)

    # 6) 出生稳定 + 聚焦
    sample["stage"] = "stabilize"
    try:
        page.bring_to_front()
    except Exception:
        pass
    stabilize = page.evaluate(JS_STABILIZE, {"timeoutMs": int(args.stabilize_timeout_s * 1000)})
    details["stabilize"] = stabilize
    if not isinstance(stabilize, dict) or not stabilize.get("ok"):
        sample["status"] = "timeout"
        sample["error"] = "stabilize_timeout"
        sample["stage"] = "stabilize"
        return
    if not stabilize.get("focused"):
        try:
            page.bring_to_front()
        except Exception:
            pass
        page.wait_for_timeout(150)
        details["focused_after_bring_to_front"] = bool(page.evaluate("() => document.hasFocus()"))

    # 7) 真实输入 → 连续两帧方向位移
    sample["stage"] = "input"
    page.evaluate(JS_INSTALL_INPUT_OBSERVER, {"kind": "keyboard" if device == "desktop" else "touch"})
    page.evaluate(JS_START_SAMPLER)
    input_started_ms = None
    input_held = None
    try:
        if device == "desktop":
            page.keyboard.down("KeyW")
            input_held = "keyboard"
        else:
            pad_box = _joystick_box(page, 4000)
            if not pad_box:
                sample["status"] = "timeout"
                sample["error"] = "joystick_missing"
                sample["stage"] = "input"
                return
            center_x = pad_box["x"] + pad_box["width"] / 2.0
            center_y = pad_box["y"] + pad_box["height"] / 2.0
            radius = pad_box["width"] * 0.32
            drag = max(radius * 0.95, 8.0)
            target_x = center_x
            target_y = center_y - drag
            details["joystick"] = {
                "center": [round(center_x, 2), round(center_y, 2)],
                "target": [round(target_x, 2), round(target_y, 2)],
                "radius_px": round(radius, 2),
                "drag_px": round(drag, 2),
            }
            cdp.send("Input.dispatchTouchEvent", {
                "type": "touchStart",
                "touchPoints": [{"x": round(center_x, 2), "y": round(center_y, 2), "id": 1}],
            })
            input_held = "touch"
            cdp.send("Input.dispatchTouchEvent", {
                "type": "touchMove",
                "touchPoints": [{"x": round(target_x, 2), "y": round(target_y, 2), "id": 1}],
            })
        try:
            input_started_ms = float(_wait_value(page, JS_INPUT_OBSERVED, 3000))
        except Exception as exc:
            if PW_TIMEOUT_ERROR is not None and isinstance(exc, PW_TIMEOUT_ERROR):
                sample["status"] = "timeout"
                sample["error"] = "input_not_received"
                sample["stage"] = "input"
                return
            raise
        details["input_started_ms"] = _r3(input_started_ms)

        sample["stage"] = "displacement"
        frames = []
        from_index = 0
        verdict = None
        poll_deadline = time.monotonic() + float(args.displacement_timeout_s)
        while True:
            chunk = page.evaluate(JS_READ_SAMPLER, from_index)
            if isinstance(chunk, dict):
                new_frames = chunk.get("frames") or []
                if new_frames:
                    frames.extend(new_frames)
                from_index = int(chunk.get("total") or len(frames))
            if frames:
                verdict = judge_first_visible_displacement(frames, input_started_ms=input_started_ms)
                if verdict["detected"]:
                    break
            if time.monotonic() >= poll_deadline:
                break
            page.wait_for_timeout(30)
    finally:
        if input_held is not None:
            _release_input(page, cdp, input_held)
            input_held = None
    # 释放输入后停止采样并读取剩余帧
    try:
        page.evaluate(JS_STOP_SAMPLER)
        chunk = page.evaluate(JS_READ_SAMPLER, from_index)
        if isinstance(chunk, dict):
            new_frames = chunk.get("frames") or []
            if new_frames:
                frames.extend(new_frames)
            from_index = int(chunk.get("total") or len(frames))
            details["sampler_errors"] = chunk.get("errors")
    except Exception:
        pass
    if frames:
        verdict = judge_first_visible_displacement(frames, input_started_ms=input_started_ms)
    details["displacement"] = verdict
    details["frames_total"] = len(frames)
    details["input_hold_ms"] = _r3(
        (verdict["confirmed_ms"] - input_started_ms) if verdict and verdict.get("detected") else None
    )
    if not args.no_raw:
        start_index = 0
        for i, frame in enumerate(frames):
            t = frame.get("t_ms") if isinstance(frame, dict) else None
            if _is_number(t) and float(t) >= input_started_ms:
                start_index = max(0, i - 3)
                break
        sample["raw"]["frames"] = frames[start_index:]
    if not verdict or not verdict.get("detected"):
        sample["status"] = "timeout"
        sample["error"] = "displacement_timeout"
        sample["stage"] = "displacement"
        return
    first_displacement_ms = float(verdict["first_displacement_ms"])
    sample["metrics"]["confirm_to_displacement_ms"] = _r3(first_displacement_ms - submit_at_ms)
    sample["metrics"]["nav_to_displacement_ms"] = _r3(first_displacement_ms)
    details["r14_to_displacement_ms"] = _r3(first_displacement_ms - r14_movable_ms)

    # 8) 入城后 10 秒帧间隔
    sample["stage"] = "post_entry"
    raf = page.evaluate(JS_RAF_WINDOW, int(args.post_entry_ms))
    deltas = []
    if isinstance(raf, dict):
        for value in raf.get("deltas") or []:
            if _is_number(value):
                deltas.append(float(value))
        details["post_entry"] = {
            "started_at_ms": _r3(raf.get("startedAtMs")),
            "elapsed_ms": _r3(raf.get("elapsedMs")),
            "frames": raf.get("frames"),
            "summary": summarize_frame_intervals(deltas),
        }
    else:
        details["post_entry"] = {"summary": summarize_frame_intervals([])}
    summary = summarize_frame_intervals(deltas)
    sample["metrics"]["post_entry_frame_p50_ms"] = summary["p50_ms"]
    sample["metrics"]["post_entry_frame_p95_ms"] = summary["p95_ms"]
    if not args.no_raw:
        sample["raw"]["post_entry_deltas_ms"] = [_r3(value) for value in deltas]

    missing = [name for name in METRIC_NAMES if not _is_number(sample["metrics"].get(name))]
    if missing:
        sample["status"] = "failed"
        sample["error"] = "missing_metric:" + ",".join(missing)
        sample["stage"] = "post_entry"
        details["missing_metrics"] = missing
        return
    sample["status"] = "ok"
    sample["error"] = None
    sample["stage"] = "complete"


def _run_sample(args, browser, base_url, origin, seq, acquire_context):
    global PW_TIMEOUT_ERROR
    t0 = time.perf_counter()
    device = seq["device"]
    pattern = seq["confirm_pattern"]
    cache = seq["cache"]
    sample = {
        "index": seq["index"],
        "device": device,
        "confirm_pattern": pattern,
        "cache": cache,
        "status": "failed",
        "error": None,
        "stage": "setup",
        "metrics": {name: None for name in METRIC_NAMES},
        "details": {},
        "raw": {},
        "_url": base_url + "?debug=1",
    }
    errors = []
    context = None
    owns_context = False
    page = None
    cdp = None

    def on_page_error(err):
        if len(errors) < 20:
            errors.append({"kind": "pageerror", "text": str(err)[:300]})

    def on_console(msg):
        try:
            if msg.type == "error" and len(errors) < 20:
                errors.append({"kind": "console.error", "text": msg.text[:300]})
        except Exception:
            pass

    try:
        context, owns_context, _warm_entry = acquire_context(device, cache)
        page = context.new_page()
        page.set_default_timeout(15000)
        page.on("pageerror", on_page_error)
        page.on("console", on_console)
        cdp = context.new_cdp_session(page)
        cdp.send("Network.enable")
        if cache == "cold":
            cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
        if args.cpu_throttle and float(args.cpu_throttle) != 1.0:
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": float(args.cpu_throttle)})
        if cache == "warm":
            try:
                cdp.send("Storage.clearDataForOrigin", {
                    "origin": origin,
                    "storageTypes": WARM_CLEAR_STORAGE_TYPES,
                })
            except Exception as exc:
                sample["details"]["warm_storage_clear_error"] = str(exc)[:200]
        _execute_sample(args, page, cdp, device, pattern, cache, sample)
    except Exception as exc:
        if PW_TIMEOUT_ERROR is not None and isinstance(exc, PW_TIMEOUT_ERROR):
            sample["status"] = "timeout"
            sample["error"] = f"{sample.get('stage') or 'unknown'}_timeout"
            sample["details"]["timeout_message"] = str(exc)[:300]
        else:
            sample["status"] = "failed"
            stage = sample.get("stage") or "unknown"
            sample["error"] = f"{stage}:{type(exc).__name__}: {str(exc)[:240]}"
            sample["details"]["exception_type"] = type(exc).__name__
    finally:
        try:
            if page is not None:
                page.close()
        except Exception:
            pass
        if context is not None and owns_context:
            try:
                context.close()
            except Exception:
                pass
        sample.pop("_url", None)
        sample["details"]["page_errors"] = errors[:20]
        sample["details"]["console_error_count"] = sum(1 for item in errors if item["kind"] == "console.error")
        sample["details"]["elapsed_wall_ms"] = round((time.perf_counter() - t0) * 1000.0, 1)
    if sample.get("status") not in ("ok", "failed", "timeout"):
        sample["status"] = "failed"
        sample["error"] = sample.get("error") or "unspecified_failure"
    return sample


def _build_parser():
    parser = argparse.ArgumentParser(
        prog="r20-entry-probe.py",
        description=(
            "R20 WP-F 首屏进入与自然发现实测探针：测量导航到欢迎可操作、有效确认到 R14、"
            "确认到首个可见位移、入城后 10 秒帧间隔（p50/p95）。只读采集，始终 headless "
            "启动固定参数的浏览器，不注入任何作弊或发布接口；失败与超时样本单列保留。"
        ),
        epilog=(
            "示例：python -B scripts/r20-entry-probe.py --mode baseline --samples 20 --out baseline.json；"
            "候选版使用 --mode candidate --compare baseline.json --out candidate.json。"
        ),
    )
    parser.add_argument("--mode", choices=("baseline", "candidate"), default="baseline",
                        help="运行模式：baseline 或 candidate（仅写入报告元数据，不改变流程）")
    parser.add_argument("--samples", type=_positive_int, default=20,
                        help="每个（设备×确认方式）单元的样本数；单元内冷/暖交替（默认 20）")
    parser.add_argument("--devices", type=_csv_arg(DEVICE_PROFILES), default=DEFAULT_DEVICES,
                        help="逗号分隔的设备档案：desktop,mobile（默认两者）")
    parser.add_argument("--confirm-patterns", type=_csv_arg(("immediate", "stay5")), default=DEFAULT_CONFIRM_PATTERNS,
                        help="逗号分隔的确认方式：immediate,stay5（默认两者）")
    parser.add_argument("--dist", default=str(DEFAULT_DIST_DIR),
                        help="待测静态构建目录（默认 <repo>/dist，需先 node scripts/build.mjs --target public）")
    parser.add_argument("--out", default=None, help="写入完整 JSON 报告的路径")
    parser.add_argument("--compare", default=None, help="基线报告路径；本次运行作为候选与其比较并输出准入判定")
    parser.add_argument("--fail-on-admission", action="store_true",
                        help="配合 --compare：准入判定不是 pass 时以非零退出")
    parser.add_argument("--channel", default="msedge",
                        help="Chromium 通道：msedge（默认固定 Edge）、chrome 或 bundled（Playwright 自带 Chromium）")
    parser.add_argument("--cpu-throttle", type=_positive_float, default=1.0,
                        help="CDP Emulation.setCPUThrottlingRate 倍率（默认 1，固定不改）")
    parser.add_argument("--stay-ms", type=_positive_int, default=5000,
                        help="stay5 确认方式在市民名片页停留的毫秒数（默认 5000）")
    parser.add_argument("--spawn", default="wuyi", help="角色创建时选择的出生点预设 id（默认 wuyi）")
    parser.add_argument("--nickname", default="R20探针", help="角色昵称（默认 R20探针）")
    parser.add_argument("--welcome-timeout-s", type=_positive_float, default=120.0,
                        help="等待欢迎页可操作的超时秒数（默认 120）")
    parser.add_argument("--confirm-timeout-s", type=_positive_float, default=15.0,
                        help="等待有效提交事件的超时秒数（默认 15）")
    parser.add_argument("--entry-timeout-s", type=_positive_float, default=180.0,
                        help="等待 R14 里程碑 / 入城可交互的超时秒数（默认 180）")
    parser.add_argument("--stabilize-timeout-s", type=_positive_float, default=8.0,
                        help="等待出生稳定（连续静止帧）的超时秒数（默认 8）")
    parser.add_argument("--displacement-timeout-s", type=_positive_float, default=15.0,
                        help="按住真实输入等待首个可见位移的超时秒数（默认 15）")
    parser.add_argument("--post-entry-ms", type=_positive_int, default=10000,
                        help="入城后采集 rAF 帧间隔的时长毫秒数（默认 10000）")
    parser.add_argument("--allow-software-gpu", action="store_true",
                        help="允许软件渲染 GPU（默认检测到 SwiftShader 等软件渲染时拒绝采样）")
    parser.add_argument("--no-raw", action="store_true",
                        help="不保存逐样本原始帧/帧间隔数组（仅保留汇总与判定）")
    parser.add_argument("--stub", default=None,
                        help="离线桩模式：读取 JSON 操作清单，仅运行纯函数判定并输出 JSON（不启动浏览器、不需要 dist）")
    return parser


def _positive_int(value):
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise argparse.ArgumentTypeError(f"必须是正整数：{value!r}")
    if number < 1:
        raise argparse.ArgumentTypeError(f"必须是正整数：{value!r}")
    return number


def _positive_float(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise argparse.ArgumentTypeError(f"必须是正数：{value!r}")
    if not math.isfinite(number) or number <= 0:
        raise argparse.ArgumentTypeError(f"必须是正数：{value!r}")
    return number


def _csv_arg(allowed):
    def parse(value):
        items = [part.strip() for part in str(value).split(",") if part.strip()]
        if not items:
            raise argparse.ArgumentTypeError("不能为空")
        for item in items:
            if item not in allowed:
                raise argparse.ArgumentTypeError(f"未知取值 {item!r}（可选：{', '.join(allowed)}）")
        return tuple(dict.fromkeys(items))
    return parse


def _utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _print_summary(report, admission):
    summary = report["summary"]
    print(
        f"[r20-entry-probe] mode={report['mode']} samples={summary['total']} "
        f"ok={summary['ok']} failed={summary['failed']} timeout={summary['timeout']} "
        f"other={summary.get('other', 0)} ok_rate={summary['ok_rate']}"
    )
    for key, group in summary["groups"].items():
        metrics = group["metrics"]
        def fmt(metric, stat):
            value = metrics[metric][stat]
            return "null" if value is None else f"{value:.1f}"
        print(
            f"  [{key}] total={group['total']} ok={group['ok']} failed={group['failed']} "
            f"timeout={group['timeout']} | welcome p50/p95={fmt('nav_to_welcome_ms', 'p50_ms')}/"
            f"{fmt('nav_to_welcome_ms', 'p95_ms')} | confirm→R14 p50/p95="
            f"{fmt('valid_confirm_to_r14_ms', 'p50_ms')}/{fmt('valid_confirm_to_r14_ms', 'p95_ms')} | "
            f"confirm→disp p50/p95={fmt('confirm_to_displacement_ms', 'p50_ms')}/"
            f"{fmt('confirm_to_displacement_ms', 'p95_ms')} | nav→disp p95="
            f"{fmt('nav_to_displacement_ms', 'p95_ms')} | frame10s p50/p95="
            f"{fmt('post_entry_frame_p50_ms', 'p50_ms')}/{fmt('post_entry_frame_p95_ms', 'p95_ms')}"
        )
    if summary["failures"]:
        print(f"  failures(保留未删样)={len(summary['failures'])}:")
        for failure in summary["failures"]:
            print(
                f"    - sample#{failure['sample_index']} [{failure['group']}] "
                f"{failure['status']} stage={failure['stage']} error={failure['error']}"
            )
    if summary["missing_timing_hooks"]:
        print(f"  missing_timing_hooks={len(summary['missing_timing_hooks'])}")
    if admission is not None:
        print(f"  admission={admission['verdict']} reasons={admission['reasons']}")


def run_probe(args):
    global PW_TIMEOUT_ERROR
    dist_dir = Path(args.dist).resolve()
    if not dist_dir.is_dir() or not (dist_dir / "index.html").is_file():
        print(
            f"[r20-entry-probe] dist 目录无效或缺少 index.html：{dist_dir}；"
            "请先执行 node scripts/build.mjs --target public",
            file=sys.stderr,
        )
        return 2
    baseline_report = None
    if args.compare:
        compare_path = Path(args.compare)
        try:
            baseline_report = json.loads(compare_path.read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"[r20-entry-probe] 无法读取基线报告 {compare_path}: {exc}", file=sys.stderr)
            return 2
    try:
        from playwright.sync_api import sync_playwright
        from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
    except Exception as exc:
        print(f"[r20-entry-probe] 无法导入 playwright：{exc}", file=sys.stderr)
        return 2
    PW_TIMEOUT_ERROR = PlaywrightTimeoutError

    started_at = _utc_now()
    sequence = build_alternating_sequence(
        int(args.samples),
        devices=args.devices,
        cache_states=CACHE_STATES,
        confirm_patterns=args.confirm_patterns,
        rotate_start=True,
        start_with="cold",
    )
    dist_meta = read_dist_metadata(dist_dir)
    server = None
    browser = None
    samples = []
    warm_contexts = {}
    environment = {}
    admission = None
    try:
        server, base_url = start_read_only_server(dist_dir)
        origin = base_url.rstrip("/")
        with sync_playwright() as pw:
            launch_kwargs = {"headless": True, "args": list(LAUNCH_ARGS)}
            if args.channel and args.channel not in ("bundled", "chromium"):
                launch_kwargs["channel"] = args.channel
            browser = pw.chromium.launch(**launch_kwargs)

            # GPU / 渲染器检测（软件渲染默认拒绝）
            gpu_ctx = browser.new_context(viewport={"width": 640, "height": 360})
            try:
                gpu_page = gpu_ctx.new_page()
                gpu = gpu_page.evaluate(JS_GPU_PROBE)
                gpu_page.close()
            finally:
                gpu_ctx.close()
            if not isinstance(gpu, dict):
                gpu = {"ok": False}
            gpu["software"] = _is_software_gpu(gpu)
            if not gpu.get("ok"):
                print(f"[r20-entry-probe] WebGL 不可用，拒绝采样：{gpu}", file=sys.stderr)
                return 2
            if gpu.get("software") and not args.allow_software_gpu:
                print(
                    f"[r20-entry-probe] 检测到软件渲染 GPU（{gpu.get('renderer')}），"
                    "固定硬件渲染要求未满足；如确需采样请显式传 --allow-software-gpu",
                    file=sys.stderr,
                )
                return 2
            environment = {
                "browser": "chromium",
                "channel": args.channel,
                "headless": True,
                "browser_version": browser.version,
                "launch_args": list(LAUNCH_ARGS),
                "gpu": gpu,
                "device_profiles": {name: dict(DEVICE_PROFILES[name]) for name in args.devices},
                "cache_policy": {
                    "cold": "全新浏览器上下文 + CDP Network.setCacheDisabled(true)",
                    "warm": "同设备复用上下文；样本前仅清除源存储（localStorage/IndexedDB/Cookie 等），保留 HTTP 缓存",
                    "service_workers": "block",
                    "storage_reset": "add_init_script 清空 localStorage/sessionStorage",
                },
                "network": "loopback 127.0.0.1（探针自启只读静态服务，无外部网络模拟）",
                "cpu_throttle": float(args.cpu_throttle),
                "locale": "zh-CN",
                "timezone_id": "Asia/Shanghai",
                "color_scheme": "light",
                "python": sys.version.split()[0],
                "platform": platform.platform(),
            }

            def acquire_context(device, cache):
                if cache == "warm":
                    entry = warm_contexts.get(device)
                    if entry is None:
                        ctx = browser.new_context(**_context_options(device))
                        ctx.add_init_script(_STORAGE_CLEAR_INIT)
                        entry = {"context": ctx, "warmup": None}
                        warm_contexts[device] = entry
                        wpage = ctx.new_page()
                        wcdp = ctx.new_cdp_session(wpage)
                        try:
                            if args.cpu_throttle and float(args.cpu_throttle) != 1.0:
                                wcdp.send("Emulation.setCPUThrottlingRate", {"rate": float(args.cpu_throttle)})
                            wpage.goto(base_url, wait_until="commit",
                                       timeout=int(args.welcome_timeout_s * 1000))
                            warm_ready_ms = _wait_value(wpage, JS_WELCOME_READY,
                                                        int(args.welcome_timeout_s * 1000))
                            wpage.wait_for_timeout(300)
                            entry["warmup"] = {"nav_to_welcome_ms": _r3(warm_ready_ms)}
                        finally:
                            try:
                                wpage.close()
                            except Exception:
                                pass
                            try:
                                wcdp.detach()
                            except Exception:
                                pass
                    return entry["context"], False, entry
                ctx = browser.new_context(**_context_options(device))
                ctx.add_init_script(_STORAGE_CLEAR_INIT)
                return ctx, True, None

            for seq in sequence:
                sample = _run_sample(args, browser, base_url, origin, seq, acquire_context)
                samples.append(sample)
                print(
                    f"[r20-entry-probe] #{sample['index']} {sample['device']}/{sample['confirm_pattern']}/"
                    f"{sample['cache']} status={sample['status']} error={sample['error']} "
                    f"stage={sample['stage']} wall={sample['details'].get('elapsed_wall_ms')}ms",
                    flush=True,
                )
            for device, entry in warm_contexts.items():
                try:
                    entry["context"].close()
                except Exception:
                    pass
            try:
                browser.close()
            except Exception:
                pass
            browser = None
    except Exception as exc:
        print(f"[r20-entry-probe] 运行失败：{type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    finally:
        if browser is not None:
            try:
                browser.close()
            except Exception:
                pass
        if server is not None:
            try:
                server.shutdown()
                server.server_close()
            except Exception:
                pass

    summary = aggregate_samples(samples)
    report = {
        "tool": "r20-entry-probe",
        "probe_version": PROBE_VERSION,
        "design": "R20 WP-F（brain-onboarding-perf.md）",
        "mode": args.mode,
        "started_at": started_at,
        "finished_at": _utc_now(),
        "dist": dist_meta,
        "environment": environment,
        "settings": {
            "samples_per_cell": int(args.samples),
            "devices": list(args.devices),
            "confirm_patterns": list(args.confirm_patterns),
            "cache_states": list(CACHE_STATES),
            "rotate_start": True,
            "stay_ms": int(args.stay_ms),
            "spawn": args.spawn,
            "nickname": args.nickname,
            "displacement_timeout_s": float(args.displacement_timeout_s),
            "post_entry_ms": int(args.post_entry_ms),
            "stabilize_timeout_s": float(args.stabilize_timeout_s),
            "welcome_timeout_s": float(args.welcome_timeout_s),
            "entry_timeout_s": float(args.entry_timeout_s),
            "confirm_timeout_s": float(args.confirm_timeout_s),
            "raw_saved": not args.no_raw,
            "displacement_thresholds": {
                "min_step_m": MIN_STEP_M,
                "max_step_m": MAX_STEP_M,
                "max_speed_mps": MAX_SPEED_MPS,
                "min_alignment": MIN_ALIGNMENT,
                "max_yaw_step_rad": MAX_YAW_STEP_RAD,
            },
            "probe_policy": {
                "read_only": True,
                "test_hooks_in_release": False,
                "debug_hook": "?debug=1 只读 window.__game.world.getTravelState()",
                "real_input": {"desktop": "keyboard KeyW", "mobile": "CDP touch joystick #touch-move"},
                "new_point_light": 0,
            },
        },
        "sequence": sequence,
        "warmup": {device: entry.get("warmup") for device, entry in warm_contexts.items()},
        "samples": samples,
        "summary": summary,
        "admission": None,
    }
    if baseline_report is not None:
        admission = evaluate_admission(baseline_report, report)
        report["admission"] = admission

    if args.out:
        out_path = Path(args.out)
        if out_path.parent and not out_path.parent.exists():
            out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        _print_summary(report, admission)
        print(f"[r20-entry-probe] report={out_path.resolve()}")
    else:
        print(json.dumps(report, ensure_ascii=False, indent=1))
    if args.fail_on_admission and admission is not None and admission.get("verdict") != "pass":
        return 1
    return 0


def main(argv=None):
    parser = _build_parser()
    args = parser.parse_args(argv)
    try:
        if args.stub is not None:
            return run_stub(args.stub)
        return run_probe(args)
    except BrokenPipeError:
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
