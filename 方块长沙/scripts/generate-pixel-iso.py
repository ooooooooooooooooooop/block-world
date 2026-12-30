#!/usr/bin/env python3
"""Strict 2:1 isometric pixel-art draft & silhouette generator for Block Changsha.

Pure Python 3 + Pillow. Generates:
  - 39 Changsha stamp-landmark 2:1 isometric drafts (768x512 PNG, 4x NEAREST from 192x128)
  - 1 comprehensive panoramic welcome-cover draft (960x540 PNG, 4x NEAREST from 240x135)
  - 6 scenic route banner 2:1 isometric drafts (768x512 PNG, 4x NEAREST from 192x128, under banners/)
  - 39 landmark 128x128 RGBA lossless WebP silhouettes (<= 16 KiB each) + atomic merge
    into data/poi-visuals.json
"""

import argparse
import hashlib
import io
import json
import os
import re
import sys
import tempfile
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    if _stream is not None and hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DRAFTS_DIR = ROOT / ".openai-cache" / "pixel-iso-drafts"
DEFAULT_SILHOUETTES_DIR = ROOT / "assets" / "ui" / "silhouettes"
DEFAULT_MANIFEST_FILE = ROOT / "data" / "poi-visuals.json"

# Strict 2:1 isometric projection constants
ISO_W = 16
ISO_H = 8
ISO_Z = 16

DRAFT_BASE_SIZE = (192, 128)
DRAFT_SCALE = 4
DRAFT_FINAL_SIZE = (DRAFT_BASE_SIZE[0] * DRAFT_SCALE, DRAFT_BASE_SIZE[1] * DRAFT_SCALE)  # 768x512

WELCOME_BASE_SIZE = (240, 135)
WELCOME_SCALE = 4
WELCOME_FINAL_SIZE = (WELCOME_BASE_SIZE[0] * WELCOME_SCALE, WELCOME_BASE_SIZE[1] * WELCOME_SCALE)  # 960x540

SILHOUETTE_SIZE = (128, 128)
SILHOUETTE_LIMIT = 16 * 1024
SILHOUETTE_FILL = (36, 56, 68, 255)
SILHOUETTE_EDGE = (138, 174, 192, 255)


def safe_id(poi_id: str) -> str:
    value = re.sub(r"[^A-Za-z0-9._-]+", "-", str(poi_id)).strip("-")
    if not value or value in (".", ".."):
        raise ValueError(f"无法生成安全文件名：{poi_id}")
    return value


def _rgb(hex_color: str):
    h = hex_color.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


# 4-color material palettes: {top, lit, dark, edge}
PAL = {
    "crimson":    {"top": _rgb("#d9483b"), "lit": _rgb("#b93b2e"), "dark": _rgb("#85261e"), "edge": _rgb("#4a1410")},
    "vermilion":  {"top": _rgb("#e65c3a"), "lit": _rgb("#c84b31"), "dark": _rgb("#91301e"), "edge": _rgb("#4e170e")},
    "gold":       {"top": _rgb("#f2cc68"), "lit": _rgb("#d9a944"), "dark": _rgb("#a67b26"), "edge": _rgb("#593f10")},
    "tile":       {"top": _rgb("#546878"), "lit": _rgb("#3f505e"), "dark": _rgb("#2b3842"), "edge": _rgb("#172026")},
    "slate":      {"top": _rgb("#788692"), "lit": _rgb("#5c6873"), "dark": _rgb("#424b54"), "edge": _rgb("#23292e")},
    "stone":      {"top": _rgb("#d2c9b8"), "lit": _rgb("#b8ae9c"), "dark": _rgb("#8f8675"), "edge": _rgb("#4c463c")},
    "granite":    {"top": _rgb("#a8a39a"), "lit": _rgb("#8d8880"), "dark": _rgb("#6b665f"), "edge": _rgb("#393632")},
    "concrete":   {"top": _rgb("#c7c9c6"), "lit": _rgb("#aeb1ae"), "dark": _rgb("#858986"), "edge": _rgb("#464947")},
    "white":      {"top": _rgb("#f2efe9"), "lit": _rgb("#dcd7cd"), "dark": _rgb("#b5afa3"), "edge": _rgb("#5d5952")},
    "cream":      {"top": _rgb("#eee2cc"), "lit": _rgb("#d8c7ab"), "dark": _rgb("#b09d7f"), "edge": _rgb("#594d3b")},
    "brick_red":  {"top": _rgb("#b85d4b"), "lit": _rgb("#9a4838"), "dark": _rgb("#703125"), "edge": _rgb("#3d1812")},
    "brick_gray": {"top": _rgb("#8e9499"), "lit": _rgb("#72787d"), "dark": _rgb("#54595e"), "edge": _rgb("#2b2e32")},
    "wood":       {"top": _rgb("#9c6b44"), "lit": _rgb("#7f5331"), "dark": _rgb("#5c3a20"), "edge": _rgb("#321e0f")},
    "glass_blue": {"top": _rgb("#8ecae6"), "lit": _rgb("#5fa8d3"), "dark": _rgb("#39739c"), "edge": _rgb("#1c3d57")},
    "glass_cyan": {"top": _rgb("#9ad9db"), "lit": _rgb("#68b6be"), "dark": _rgb("#3f828a"), "edge": _rgb("#1e4449")},
    "water":      {"top": _rgb("#4e94b5"), "lit": _rgb("#3b7999"), "dark": _rgb("#295c78"), "edge": _rgb("#163649")},
    "water_hi":   {"top": _rgb("#7abbd6"), "lit": _rgb("#589ab8"), "dark": _rgb("#3a7491"), "edge": _rgb("#1d4254")},
    "grass":      {"top": _rgb("#6ea35a"), "lit": _rgb("#558544"), "dark": _rgb("#3b612e"), "edge": _rgb("#1e3616")},
    "forest":     {"top": _rgb("#4f8048"), "lit": _rgb("#3b6636"), "dark": _rgb("#284a24"), "edge": _rgb("#142912")},
    "maple":      {"top": _rgb("#e0533c"), "lit": _rgb("#c23b28"), "dark": _rgb("#8f2416"), "edge": _rgb("#4d1008")},
    "maple_gold": {"top": _rgb("#e8933c"), "lit": _rgb("#c97324"), "dark": _rgb("#944e12"), "edge": _rgb("#4f2706")},
    "road":       {"top": _rgb("#6a7075"), "lit": _rgb("#53595e"), "dark": _rgb("#3d4247"), "edge": _rgb("#212428")},
    "plaza":      {"top": _rgb("#c9bfa8"), "lit": _rgb("#b0a58e"), "dark": _rgb("#8a806b"), "edge": _rgb("#4a4437")},
    "lantern":    {"top": _rgb("#ff6e4a"), "lit": _rgb("#e63e2e"), "dark": _rgb("#a82218"), "edge": _rgb("#520d08")},
    "copper":     {"top": _rgb("#7fa898"), "lit": _rgb("#5f8778"), "dark": _rgb("#416357"), "edge": _rgb("#20362e")},
    "sakura":     {"top": _rgb("#f5b8c8"), "lit": _rgb("#e394aa"), "dark": _rgb("#b86b82"), "edge": _rgb("#5e2e3d")},
    "sand":       {"top": _rgb("#e8d094"), "lit": _rgb("#d1b472"), "dark": _rgb("#a38748"), "edge": _rgb("#54441e")},
    "rice_gold":  {"top": _rgb("#e6bc53"), "lit": _rgb("#cca038"), "dark": _rgb("#99731e"), "edge": _rgb("#4f3a0b")},
    "reed":       {"top": _rgb("#9ca868"), "lit": _rgb("#7e8c4c"), "dark": _rgb("#596632"), "edge": _rgb("#2c3316")},
    "dolphin":    {"top": _rgb("#6898b8"), "lit": _rgb("#4c7a9c"), "dark": _rgb("#325773"), "edge": _rgb("#182c3d")},
}

SKY_THEMES = {
    "warm_day":   (_rgb("#a8d4e8"), _rgb("#e6dfc8")),
    "sunset":     (_rgb("#7ea2c4"), _rgb("#f0c492")),
    "clear_blue": (_rgb("#8ec2e2"), _rgb("#d9e8ec")),
    "autumn":     (_rgb("#89b4d4"), _rgb("#ecd0a8")),
    "dusk":       (_rgb("#5c7ea6"), _rgb("#e6b086")),
}


class IsoCanvas:
    """Strict 2:1 isometric pixel renderer with painter's order & 1px crisp edges."""

    def __init__(self, width: int, height: int, ox: float, oy: float, unit_scale: float = 1.0, transparent: bool = False):
        self.width = width
        self.height = height
        self.ox = ox
        self.oy = oy
        self.w = ISO_W * unit_scale
        self.h = ISO_H * unit_scale
        self.z = ISO_Z * unit_scale
        self.transparent = transparent
        mode = "RGBA" if transparent else "RGB"
        bg = (0, 0, 0, 0) if transparent else (0, 0, 0)
        self.image = Image.new(mode, (width, height), bg)
        self.draw = ImageDraw.Draw(self.image)
        self._commands = []
        self._seq = 0

    def _color(self, rgb):
        if self.transparent:
            return (rgb[0], rgb[1], rgb[2], 255)
        return rgb

    def fill_sky(self, theme_name: str = "warm_day"):
        if self.transparent:
            return
        top_c, bot_c = SKY_THEMES.get(theme_name, SKY_THEMES["warm_day"])
        for y in range(self.height):
            t = y / max(1, self.height - 1)
            # Quantize to 6 clean pixel-art sky bands
            tb = int(t * 6) / 6.0
            c = (
                int(top_c[0] + (bot_c[0] - top_c[0]) * tb),
                int(top_c[1] + (bot_c[1] - top_c[1]) * tb),
                int(top_c[2] + (bot_c[2] - top_c[2]) * tb),
            )
            self.draw.line([(0, y), (self.width - 1, y)], fill=c)

    def proj(self, x: float, y: float, z: float):
        sx = self.ox + (x - y) * (self.w * 0.5)
        sy = self.oy + (x + y) * (self.h * 0.5) - z * self.z
        return (int(round(sx)), int(round(sy)))

    def _queue(self, layer: int, depth: float, z_key: float, fn):
        self._seq += 1
        self._commands.append((layer, depth, z_key, self._seq, fn))

    def shadow(self, x0: float, y0: float, x1: float, y1: float, z: float = 0.0, pad: float = 0.15):
        if self.transparent:
            return
        pts = [
            self.proj(x0 - pad, y0 - pad, z),
            self.proj(x1 + pad, y0 - pad, z),
            self.proj(x1 + pad, y1 + pad, z),
            self.proj(x0 - pad, y1 + pad, z),
        ]
        # Blend shadow directly onto existing ground after ground layer
        def _draw():
            overlay = Image.new("RGBA", self.image.size, (0, 0, 0, 0))
            od = ImageDraw.Draw(overlay)
            od.polygon(pts, fill=(18, 26, 32, 72))
            composited = Image.alpha_composite(self.image.convert("RGBA"), overlay)
            self.image.paste(composited.convert("RGB"))
        self._queue(1, (x0 + x1 + y0 + y1) * 0.5, z, _draw)

    def box(self, x0: float, y0: float, z0: float, x1: float, y1: float, z1: float, pal_name: str, layer: int = 2, outline: bool = True):
        pal = PAL[pal_name]
        p_t0 = self.proj(x0, y0, z1)
        p_t1 = self.proj(x1, y0, z1)
        p_t2 = self.proj(x1, y1, z1)
        p_t3 = self.proj(x0, y1, z1)
        p_b1 = self.proj(x1, y0, z0)
        p_b2 = self.proj(x1, y1, z0)
        p_b3 = self.proj(x0, y1, z0)
        edge = self._color(pal["edge"]) if outline else None
        top_c = self._color(pal["top"])
        lit_c = self._color(pal["lit"])
        dark_c = self._color(pal["dark"])

        def _draw():
            # Left-front (lit) face
            if z1 > z0:
                self.draw.polygon([p_t3, p_t2, p_b2, p_b3], fill=lit_c, outline=edge)
                # Right-front (dark) face
                self.draw.polygon([p_t2, p_t1, p_b1, p_b2], fill=dark_c, outline=edge)
            # Top face
            self.draw.polygon([p_t0, p_t1, p_t2, p_t3], fill=top_c, outline=edge)

        depth = (x0 + x1) * 0.5 + (y0 + y1) * 0.5
        self._queue(layer, depth, z0, _draw)

    def pyramid_roof(self, x0: float, y0: float, z0: float, x1: float, y1: float, z_apex: float, pal_name: str, layer: int = 2):
        pal = PAL[pal_name]
        mx = (x0 + x1) * 0.5
        my = (y0 + y1) * 0.5
        apex = self.proj(mx, my, z_apex)
        p0 = self.proj(x0, y0, z0)
        p1 = self.proj(x1, y0, z0)
        p2 = self.proj(x1, y1, z0)
        p3 = self.proj(x0, y1, z0)
        edge = self._color(pal["edge"])
        top_c = self._color(pal["top"])
        lit_c = self._color(pal["lit"])
        dark_c = self._color(pal["dark"])

        def _draw():
            self.draw.polygon([p0, p1, apex], fill=top_c, outline=edge)
            self.draw.polygon([p0, p3, apex], fill=top_c, outline=edge)
            self.draw.polygon([p3, p2, apex], fill=lit_c, outline=edge)
            self.draw.polygon([p2, p1, apex], fill=dark_c, outline=edge)

        depth = mx + my + 0.05
        self._queue(layer, depth, z0, _draw)

    def gable_roof(self, x0: float, y0: float, z0: float, x1: float, y1: float, z_ridge: float, pal_name: str, axis: str = "x", layer: int = 2):
        pal = PAL[pal_name]
        edge = self._color(pal["edge"])
        top_c = self._color(pal["top"])
        lit_c = self._color(pal["lit"])
        dark_c = self._color(pal["dark"])
        if axis == "x":
            my = (y0 + y1) * 0.5
            r0 = self.proj(x0, my, z_ridge)
            r1 = self.proj(x1, my, z_ridge)
            p0 = self.proj(x0, y0, z0)
            p1 = self.proj(x1, y0, z0)
            p2 = self.proj(x1, y1, z0)
            p3 = self.proj(x0, y1, z0)

            def _draw():
                self.draw.polygon([p0, p1, r1, r0], fill=top_c, outline=edge)
                self.draw.polygon([p3, p2, r1, r0], fill=lit_c, outline=edge)
                self.draw.polygon([p1, p2, r1], fill=dark_c, outline=edge)
        else:
            mx = (x0 + x1) * 0.5
            r0 = self.proj(mx, y0, z_ridge)
            r1 = self.proj(mx, y1, z_ridge)
            p0 = self.proj(x0, y0, z0)
            p1 = self.proj(x1, y0, z0)
            p2 = self.proj(x1, y1, z0)
            p3 = self.proj(x0, y1, z0)

            def _draw():
                self.draw.polygon([p0, p3, r1, r0], fill=top_c, outline=edge)
                self.draw.polygon([p1, p2, r1, r0], fill=dark_c, outline=edge)
                self.draw.polygon([p3, p2, r1], fill=lit_c, outline=edge)

        depth = (x0 + x1) * 0.5 + (y0 + y1) * 0.5 + 0.05
        self._queue(layer, depth, z0, _draw)

    def tree(self, x: float, y: float, z: float, foliage: str = "grass", h: float = 0.75, r: float = 0.42, layer: int = 2):
        self.box(x - 0.10, y - 0.10, z, x + 0.10, y + 0.10, z + h * 0.45, "wood", layer=layer)
        self.box(x - r, y - r, z + h * 0.35, x + r, y + r, z + h * 0.85, foliage, layer=layer)
        self.box(x - r * 0.65, y - r * 0.65, z + h * 0.80, x + r * 0.65, y + r * 0.65, z + h * 1.15, foliage, layer=layer)

    def pillars_rect(self, x0: float, y0: float, x1: float, y1: float, z0: float, z1: float, pal_name: str = "crimson", r: float = 0.14, layer: int = 2):
        for px, py in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
            self.box(px - r, py - r, z0, px + r, py + r, z1, pal_name, layer=layer)

    def render(self) -> Image.Image:
        self._commands.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
        for _, _, _, _, fn in self._commands:
            fn()
        return self.image


# ---------------------------------------------------------------------------
# 18 Core Changsha Landmark Builders
# ---------------------------------------------------------------------------

def _build_aiwanting(c: IsoCanvas, bg: bool):
    # 1. 爱晚亭：双层四角攒尖飞檐古亭 + 朱柱 + 枫林山石基座
    if bg:
        c.fill_sky("autumn")
    c.box(-3.8, -3.8, -0.35, 3.8, 3.8, 0.0, "grass", layer=0)
    c.box(-3.2, -3.2, 0.0, 3.2, 3.2, 0.32, "granite", layer=0)
    c.shadow(-2.0, -2.0, 2.0, 2.0, z=0.32)
    # Stone terrace & steps
    c.box(-2.0, -2.0, 0.32, 2.0, 2.0, 0.72, "stone", layer=2)
    c.box(-0.7, 2.0, 0.32, 0.7, 2.6, 0.56, "stone", layer=2)
    c.box(-0.7, 2.6, 0.32, 0.7, 3.1, 0.42, "stone", layer=2)
    # Lower crimson pillars + inner core
    c.pillars_rect(-1.4, -1.4, 1.4, 1.4, 0.72, 1.95, "crimson", r=0.16)
    c.box(-0.55, -0.55, 0.72, 0.55, 0.55, 1.85, "wood", layer=2)
    # First tier flying eaves + gold trim
    c.box(-2.25, -2.25, 1.92, 2.25, 2.25, 2.08, "gold", layer=2)
    c.pyramid_roof(-2.35, -2.35, 2.05, 2.35, 2.35, 2.85, "tile", layer=2)
    # Upper pavilion tier + second flying roof + golden finial
    c.pillars_rect(-0.85, -0.85, 0.85, 0.85, 2.55, 3.15, "crimson", r=0.12)
    c.box(-1.55, -1.55, 3.10, 1.55, 1.55, 3.22, "gold", layer=2)
    c.pyramid_roof(-1.65, -1.65, 3.20, 1.65, 1.65, 4.10, "tile", layer=2)
    c.box(-0.14, -0.14, 4.05, 0.14, 0.14, 4.45, "gold", layer=2)
    # Maple trees around stone base
    c.tree(-2.9, -2.2, 0.32, "maple", h=1.15, r=0.58)
    c.tree(-2.6, 1.6, 0.32, "maple_gold", h=1.05, r=0.52)
    c.tree(2.6, -2.1, 0.32, "maple", h=1.20, r=0.56)
    c.tree(2.7, 1.4, 0.32, "forest", h=0.95, r=0.46)


def _build_dufujiangge(c: IsoCanvas, bg: bool):
    # 2. 杜甫江阁：湘江水基 + 高石台基石阶 + 四层重檐朱柱青瓦金檐
    if bg:
        c.fill_sky("sunset")
    c.box(-4.2, -3.2, -0.35, 4.2, 4.4, 0.0, "water", layer=0)
    c.box(-4.2, 2.6, -0.32, 4.2, 3.1, 0.02, "water_hi", layer=0)
    # Stone river embankment & stepped plinth
    c.box(-3.2, -3.0, 0.0, 3.2, 1.8, 0.55, "granite", layer=0)
    c.box(-2.4, -2.2, 0.55, 2.4, 1.4, 1.10, "stone", layer=2)
    c.box(-0.9, 1.4, 0.55, 0.9, 2.0, 0.90, "stone", layer=2)
    c.box(-0.9, 2.0, 0.0, 0.9, 2.5, 0.55, "granite", layer=2)
    c.shadow(-2.0, -1.8, 2.0, 1.2, z=1.10)
    # Four-tier pavilion
    tiers = [
        (1.9, 1.10, 1.85, 2.35, 2.15),
        (1.55, 2.05, 2.70, 1.95, 2.95),
        (1.22, 2.85, 3.45, 1.55, 3.70),
        (0.92, 3.60, 4.10, 1.25, 4.75),
    ]
    for half, z0, z1, rhalf, ztop in tiers:
        c.box(-half * 0.72, -half * 0.72 - 0.2, z0, half * 0.72, half * 0.72 - 0.2, z1, "cream", layer=2)
        c.pillars_rect(-half, -half - 0.2, half, half - 0.2, z0, z1, "crimson", r=0.12)
        c.box(-rhalf - 0.10, -rhalf - 0.30, z1 - 0.08, rhalf + 0.10, rhalf - 0.10, z1 + 0.08, "gold", layer=2)
        c.pyramid_roof(-rhalf, -rhalf - 0.2, z1 + 0.06, rhalf, rhalf - 0.2, ztop, "tile", layer=2)
    c.box(-0.18, -0.38, 4.70, 0.18, -0.02, 5.10, "gold", layer=2)
    c.tree(-2.7, -2.3, 0.55, "forest", h=0.9, r=0.42)
    c.tree(2.7, -2.3, 0.55, "grass", h=0.85, r=0.40)


def _build_ifs_pair(c: IsoCanvas, bg: bool):
    # 3. 国金双塔同框：商业裙楼与入口雨棚 + T1/T2 多级收分幕墙双塔 + 屋顶雕塑层次 + 街角行道树
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.6, -0.30, 4.2, 3.6, 0.0, "plaza", layer=0)
    c.box(-4.2, 2.3, -0.28, 4.2, 3.6, 0.02, "road", layer=0)
    c.box(2.7, -3.6, -0.28, 4.2, 3.6, 0.02, "road", layer=0)
    c.shadow(-3.2, -2.3, 2.9, 1.9, z=0.0)
    # Multi-tier commercial podium + recessed glass storefronts + entrance canopy
    c.box(-3.1, -2.2, 0.0, 2.8, 1.7, 0.92, "cream", layer=2)
    c.box(-2.85, 1.35, 0.06, 2.55, 1.75, 0.72, "glass_cyan", layer=2)
    c.box(-1.0, 1.55, 0.0, 1.0, 2.05, 0.24, "stone", layer=2)
    c.box(-1.15, 1.65, 0.72, 1.15, 2.15, 0.88, "glass_blue", layer=2)
    c.box(-3.15, -2.25, 0.90, 2.85, 1.75, 1.06, "stone", layer=2)
    # Podium upper terrace + rooftop sculptural accent
    c.box(-2.7, -1.8, 1.06, 2.5, 1.35, 1.32, "white", layer=2)
    c.box(-0.25, 0.55, 1.32, 0.45, 1.10, 1.78, "slate", layer=2)
    c.box(0.55, 0.60, 1.32, 1.10, 1.08, 1.72, "brick_red", layer=2)
    # T1 super-tall main tower (left-back) with multi-step setbacks & curtain-wall bands
    c.box(-2.45, -1.75, 1.32, -0.35, 0.35, 2.65, "glass_blue", layer=2)
    c.box(-2.50, -1.80, 2.00, -0.30, 0.40, 2.12, "white", layer=2)
    c.box(-2.30, -1.60, 2.65, -0.50, 0.20, 3.85, "glass_blue", layer=2)
    c.box(-2.35, -1.65, 3.22, -0.45, 0.25, 3.34, "white", layer=2)
    c.box(-2.12, -1.42, 3.85, -0.68, 0.02, 4.72, "glass_cyan", layer=2)
    c.box(-1.90, -1.20, 4.72, -0.90, -0.20, 5.18, "white", layer=2)
    c.box(-1.68, -0.98, 5.18, -1.12, -0.42, 5.55, "gold", layer=2)
    # T2 secondary tower (right-front) with setback & crown
    c.box(0.45, -1.25, 1.32, 2.25, 0.55, 2.65, "glass_blue", layer=2)
    c.box(0.40, -1.30, 2.00, 2.30, 0.60, 2.12, "white", layer=2)
    c.box(0.62, -1.08, 2.65, 2.08, 0.38, 3.72, "glass_cyan", layer=2)
    c.box(0.58, -1.12, 3.20, 2.12, 0.42, 3.30, "white", layer=2)
    c.box(0.85, -0.85, 3.72, 1.85, 0.15, 4.18, "white", layer=2)
    # Street corner trees
    c.tree(-3.5, 1.6, 0.0, "grass", h=0.78, r=0.38)
    c.tree(-2.0, 2.0, 0.0, "forest", h=0.72, r=0.34)
    c.tree(1.9, 1.9, 0.0, "grass", h=0.76, r=0.36)
    c.tree(2.4, -2.4, 0.0, "forest", h=0.74, r=0.36)


def _build_tianxinge(c: IsoCanvas, bg: bool):
    # 4. 长沙天心阁：古城墙高台基城垛 + 主阁与双翼副阁重檐青瓦朱墙
    if bg:
        c.fill_sky("sunset")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "grass", layer=0)
    c.shadow(-3.5, -2.0, 3.5, 1.8, z=0.0)
    # Ancient city wall bastion + battlements
    c.box(-3.5, -1.8, 0.0, 3.5, 1.6, 1.25, "brick_gray", layer=2)
    for bx in (-3.2, -2.2, -1.2, -0.2, 0.8, 1.8, 2.8):
        c.box(bx, 1.35, 1.25, bx + 0.55, 1.65, 1.52, "granite", layer=2)
    # Archway gate in front wall
    c.box(-0.65, 1.50, 0.0, 0.65, 1.72, 0.85, "crimson", layer=2)
    # Main central pavilion (double eaves)
    c.box(-1.35, -1.1, 1.25, 1.35, 0.9, 2.20, "crimson", layer=2)
    c.box(-1.65, -1.35, 2.15, 1.65, 1.15, 2.28, "gold", layer=2)
    c.gable_roof(-1.75, -1.4, 2.25, 1.75, 1.2, 2.90, "tile", axis="x", layer=2)
    c.box(-0.95, -0.75, 2.80, 0.95, 0.55, 3.45, "crimson", layer=2)
    c.gable_roof(-1.30, -1.05, 3.42, 1.30, 0.85, 4.15, "tile", axis="x", layer=2)
    c.box(-0.12, -0.22, 4.12, 0.12, 0.02, 4.38, "gold", layer=2)
    # Left & right wing pavilions
    for sx in (-2.55, 2.55):
        c.box(sx - 0.65, -0.75, 1.25, sx + 0.65, 0.65, 2.05, "crimson", layer=2)
        c.pyramid_roof(sx - 0.88, -0.95, 2.02, sx + 0.88, 0.85, 2.85, "tile", layer=2)
    c.tree(-3.6, 2.2, 0.0, "forest", h=0.95, r=0.45)
    c.tree(3.6, 2.1, 0.0, "forest", h=0.95, r=0.45)


def _build_juzizhou(c: IsoCanvas, bg: bool):
    # 5. 橘子洲：湘江水带 + 狭长洲头绿岛 + 观景台与江心亭廊
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.4, -3.6, -0.30, 4.4, 3.6, 0.0, "water", layer=0)
    c.box(-4.4, -2.5, -0.28, 4.4, -2.0, 0.02, "water_hi", layer=0)
    c.box(-4.4, 2.1, -0.28, 4.4, 2.6, 0.02, "water_hi", layer=0)
    # Elongated green island
    c.box(-3.6, -1.4, 0.0, 3.4, 1.4, 0.35, "stone", layer=1)
    c.box(-3.3, -1.15, 0.35, 2.8, 1.15, 0.55, "grass", layer=1)
    # Pointed prow observation deck at east/south tip
    c.box(2.5, -0.85, 0.0, 3.8, 0.85, 0.48, "plaza", layer=2)
    c.shadow(-1.2, -0.9, 1.2, 0.9, z=0.55)
    # River-view pavilion & covered corridor
    c.box(-2.4, -0.55, 0.55, -0.4, 0.55, 1.25, "cream", layer=2)
    c.gable_roof(-2.55, -0.75, 1.22, -0.25, 0.75, 1.75, "tile", axis="x", layer=2)
    c.pillars_rect(0.4, -0.8, 1.8, 0.8, 0.55, 1.65, "crimson", r=0.13)
    c.box(0.25, -0.95, 1.62, 1.95, 0.95, 1.74, "gold", layer=2)
    c.pyramid_roof(0.2, -1.0, 1.72, 2.0, 1.0, 2.55, "tile", layer=2)
    # Citrus / willow trees along island
    c.tree(-3.0, -0.8, 0.55, "forest", h=0.95, r=0.45)
    c.tree(-1.5, 0.85, 0.55, "grass", h=0.85, r=0.42)
    c.tree(2.3, -0.65, 0.55, "maple_gold", h=0.80, r=0.38)


def _build_juzizhou_statue(c: IsoCanvas, bg: bool):
    # 6. 橘子洲青年毛泽东艺术雕塑：阶梯基座 + 纪念碑式雕塑体块轮廓 + 两侧绿化
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.box(-4.2, -3.4, -0.28, -2.5, 3.4, 0.05, "grass", layer=0)
    c.box(2.5, -3.4, -0.28, 4.2, 3.4, 0.05, "grass", layer=0)
    c.shadow(-2.4, -1.4, 2.4, 1.4, z=0.0)
    # Stepped granite plinth
    c.box(-2.4, -1.5, 0.0, 2.4, 1.5, 0.45, "granite", layer=2)
    c.box(-2.0, -1.2, 0.45, 2.0, 1.2, 0.90, "stone", layer=2)
    c.box(-1.2, 1.2, 0.0, 1.2, 2.1, 0.35, "stone", layer=2)
    # Monumental sculpted granite mass (wide shoulders + sculpted head profile)
    c.box(-2.1, -0.95, 0.90, 2.1, 0.95, 1.85, "granite", layer=2)
    c.box(-1.65, -0.85, 1.85, 1.65, 0.85, 2.75, "stone", layer=2)
    c.box(-1.25, -0.75, 2.75, 1.25, 0.75, 3.65, "stone", layer=2)
    c.box(-1.35, -0.82, 3.55, 1.15, 0.70, 4.25, "granite", layer=2)
    # Side greenery
    c.tree(-3.3, -1.5, 0.05, "forest", h=1.05, r=0.48)
    c.tree(-3.2, 1.3, 0.05, "grass", h=0.90, r=0.44)
    c.tree(3.3, -1.4, 0.05, "forest", h=1.05, r=0.48)
    c.tree(3.2, 1.4, 0.05, "grass", h=0.90, r=0.44)


def _build_yuelu_academy(c: IsoCanvas, bg: bool):
    # 7. 岳麓书院：牌坊门楼 + 青砖灰瓦院墙 + 讲堂重檐屋顶 + 古树庭院
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    # Courtyard gray brick walls
    c.box(-3.3, -2.6, 0.0, 3.3, -2.25, 1.05, "brick_gray", layer=2)
    c.box(-3.3, -2.6, 0.0, -2.95, 2.2, 1.05, "brick_gray", layer=2)
    c.box(2.95, -2.6, 0.0, 3.3, 2.2, 1.05, "brick_gray", layer=2)
    c.box(-3.3, 1.85, 0.0, -1.2, 2.2, 1.05, "brick_gray", layer=2)
    c.box(1.2, 1.85, 0.0, 3.3, 2.2, 1.05, "brick_gray", layer=2)
    c.shadow(-2.3, -1.9, 2.3, 0.2, z=0.0)
    # Main lecture hall with double-eave roof
    c.box(-2.2, -1.8, 0.0, 2.2, 0.0, 1.35, "cream", layer=2)
    c.pillars_rect(-2.0, -1.6, 2.0, -0.1, 0.0, 1.35, "crimson", r=0.12)
    c.gable_roof(-2.5, -2.05, 1.32, 2.5, 0.25, 2.20, "tile", axis="x", layer=2)
    c.box(-1.4, -1.45, 2.05, 1.4, -0.35, 2.60, "cream", layer=2)
    c.gable_roof(-1.7, -1.65, 2.58, 1.7, -0.15, 3.25, "tile", axis="x", layer=2)
    # Front ceremonial archway gatehouse
    c.pillars_rect(-1.1, 1.75, 1.1, 2.25, 0.0, 1.55, "crimson", r=0.14)
    c.box(-1.35, 1.70, 1.45, 1.35, 2.30, 1.65, "gold", layer=2)
    c.gable_roof(-1.5, 1.55, 1.62, 1.5, 2.45, 2.25, "tile", axis="x", layer=2)
    # Ancient courtyard trees
    c.tree(-2.2, 0.9, 0.0, "forest", h=1.15, r=0.52)
    c.tree(2.2, 0.9, 0.0, "maple", h=1.05, r=0.48)


def _build_yuelu_mountain(c: IsoCanvas, bg: bool):
    # 8. 岳麓山：自然多峰层叠山脊 + 半山红柱爱晚亭 + 山顶电视塔 + 红枫林
    if bg:
        c.fill_sky("autumn")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "grass", layer=0)
    # Foothill irregular ridges (west & east shoulders)
    c.box(-3.8, -2.4, 0.0, 1.2, 2.6, 0.65, "forest", layer=2)
    c.box(-0.6, -3.0, 0.0, 3.7, 1.9, 0.60, "grass", layer=2)
    c.box(-3.1, -1.8, 0.65, -0.4, 1.8, 1.35, "grass", layer=2)
    c.box(-1.6, -2.5, 0.60, 2.5, 0.9, 1.45, "forest", layer=2)
    # Secondary west ridge & main central summit peak
    c.box(-2.5, -1.2, 1.35, -0.9, 0.8, 2.05, "forest", layer=2)
    c.box(-1.2, -2.0, 1.45, 1.5, 0.2, 2.30, "grass", layer=2)
    c.box(-0.7, -1.6, 2.30, 0.9, -0.2, 2.95, "forest", layer=2)
    # Winding stone mountain steps
    c.box(-0.5, 1.8, 0.0, 0.5, 2.9, 0.30, "stone", layer=2)
    c.box(-0.3, 1.0, 0.60, 0.6, 1.8, 0.95, "stone", layer=2)
    # Mid-slope red-column Aiwan Pavilion
    c.box(0.7, 0.5, 0.60, 2.3, 2.0, 0.95, "granite", layer=2)
    c.pillars_rect(0.95, 0.75, 2.05, 1.75, 0.95, 1.65, "crimson", r=0.11)
    c.box(0.80, 0.60, 1.62, 2.20, 1.90, 1.74, "gold", layer=2)
    c.pyramid_roof(0.70, 0.50, 1.72, 2.30, 2.00, 2.38, "tile", layer=2)
    # Summit TV tower on main peak
    c.box(-0.25, -1.25, 2.95, 0.35, -0.65, 3.60, "white", layer=2)
    c.box(-0.12, -1.12, 3.60, 0.22, -0.78, 4.35, "crimson", layer=2)
    c.box(-0.04, -1.04, 4.35, 0.14, -0.86, 4.95, "white", layer=2)
    # Rich autumn maple & pine forest clusters across ridges
    c.tree(-3.0, 1.8, 0.65, "maple", h=0.95, r=0.48)
    c.tree(-1.8, 1.1, 1.35, "maple_gold", h=0.90, r=0.45)
    c.tree(-1.8, -0.3, 2.05, "maple", h=0.88, r=0.44)
    c.tree(2.6, 1.2, 0.60, "maple", h=0.92, r=0.46)
    c.tree(2.4, -1.5, 0.60, "forest", h=0.98, r=0.48)
    c.tree(1.3, -1.2, 1.45, "maple_gold", h=0.85, r=0.42)
    c.tree(-2.9, -1.4, 0.65, "forest", h=0.95, r=0.46)


def _build_hunan_museum(c: IsoCanvas, bg: bool):
    # 9. 湖南省博物馆：大跨度悬挑石材巨顶 + 通透玻璃中庭 + 入口台阶
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.shadow(-3.2, -2.0, 3.2, 1.8, z=0.0)
    # Wide stone entrance stairs
    c.box(-2.2, 1.5, 0.0, 2.2, 2.4, 0.35, "stone", layer=2)
    c.box(-1.8, 1.2, 0.35, 1.8, 1.7, 0.65, "stone", layer=2)
    # Transparent glass atrium & bronze/dark stone core
    c.box(-2.6, -1.6, 0.0, 2.6, 1.2, 1.85, "glass_blue", layer=2)
    c.box(-2.8, -1.7, 0.0, -1.8, 1.25, 1.85, "granite", layer=2)
    c.box(1.8, -1.7, 0.0, 2.8, 1.25, 1.85, "granite", layer=2)
    # Dramatic cantilevered stone mega-roof (tripod/ding inspired)
    c.box(-3.4, -2.2, 1.85, 3.4, 1.8, 2.45, "stone", layer=2)
    c.box(-3.6, -2.4, 2.45, 3.6, 2.0, 2.95, "cream", layer=2)
    c.box(-2.8, -1.8, 2.95, 2.8, 1.4, 3.30, "copper", layer=2)
    c.tree(-3.5, 2.2, 0.0, "grass", h=0.85, r=0.40)
    c.tree(3.5, 2.2, 0.0, "grass", h=0.85, r=0.40)


def _build_meixihu_arts(c: IsoCanvas, bg: bool):
    # 10. 梅溪湖国际文化艺术中心：滨湖平台 + 三瓣阶梯体块大剧院与艺术馆 + 白色肋壳
    if bg:
        c.fill_sky("sunset")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "water", layer=0)
    c.box(-4.2, 2.2, -0.28, 4.2, 2.8, 0.02, "water_hi", layer=0)
    # Lakeside platform
    c.box(-3.6, -2.4, 0.0, 3.6, 1.8, 0.42, "plaza", layer=1)
    c.shadow(-3.2, -2.0, 3.2, 1.4, z=0.42)
    # Petal 1: Grand Theatre (left-center, tallest stepped white ribbed shell)
    c.box(-2.8, -1.7, 0.42, -0.2, 0.8, 1.35, "glass_cyan", layer=2)
    c.box(-3.0, -1.9, 1.35, 0.0, 1.0, 2.05, "white", layer=2)
    c.box(-2.5, -1.5, 2.05, -0.4, 0.6, 2.65, "white", layer=2)
    c.box(-1.9, -1.1, 2.65, -0.8, 0.2, 3.05, "cream", layer=2)
    # Petal 2: Art Museum (right-back)
    c.box(0.5, -2.0, 0.42, 3.0, -0.1, 1.25, "glass_blue", layer=2)
    c.box(0.3, -2.1, 1.25, 3.2, 0.1, 1.95, "white", layer=2)
    c.box(0.8, -1.7, 1.95, 2.7, -0.3, 2.40, "white", layer=2)
    # Petal 3: Small Theatre (front-right)
    c.box(0.8, 0.4, 0.42, 2.8, 1.6, 1.05, "glass_cyan", layer=2)
    c.box(0.6, 0.2, 1.05, 3.0, 1.75, 1.55, "white", layer=2)
    c.tree(-3.3, 1.2, 0.42, "grass", h=0.70, r=0.35)


def _build_xiezilong(c: IsoCanvas, bg: bool):
    # 11. 谢子龙影像艺术馆：极简清水混凝土方盒 + 大拱门挑廊 + 倒影水池
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    # Reflection pool in foreground
    c.box(-3.4, 1.2, -0.15, 3.4, 3.0, 0.05, "water", layer=1)
    c.box(-2.8, 1.8, -0.12, 2.8, 2.3, 0.07, "water_hi", layer=1)
    c.shadow(-3.0, -2.2, 3.0, 1.0, z=0.0)
    # Minimalist fair-faced concrete cube + giant arched colonnade opening
    c.box(-3.0, -2.1, 0.0, -1.1, 0.9, 2.80, "concrete", layer=2)
    c.box(1.1, -2.1, 0.0, 3.0, 0.9, 2.80, "concrete", layer=2)
    c.box(-1.1, -2.1, 0.0, 1.1, -0.6, 2.80, "slate", layer=2)
    # Giant stepped arch lintel over entry
    c.box(-1.1, -0.6, 1.95, 1.1, 0.9, 2.80, "concrete", layer=2)
    c.box(-0.7, -0.6, 1.65, -1.1, 0.9, 1.95, "concrete", layer=2)
    c.box(0.7, -0.6, 1.65, 1.1, 0.9, 1.95, "concrete", layer=2)
    # Clean roof parapet
    c.box(-3.05, -2.15, 2.80, 3.05, 0.95, 3.05, "white", layer=2)
    c.tree(-3.6, 0.4, 0.0, "grass", h=0.80, r=0.38)
    c.tree(3.6, 0.4, 0.0, "grass", h=0.80, r=0.38)


def _build_lizijian(c: IsoCanvas, bg: bool):
    # 12. 李自健美术馆：滨水基座 + 挑檐方正展馆 + 大悬挑屋顶 + 水景广场
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "water", layer=0)
    c.box(-3.8, -2.6, 0.0, 3.8, 2.4, 0.32, "plaza", layer=1)
    c.box(-2.8, 1.6, 0.10, 2.8, 2.3, 0.34, "water_hi", layer=1)
    c.shadow(-2.8, -1.9, 2.8, 1.2, z=0.32)
    # Gallery boxy hall with warm stone + glass
    c.box(-2.6, -1.7, 0.32, 2.6, 1.0, 1.95, "cream", layer=2)
    c.box(-1.8, 0.75, 0.32, 1.8, 1.05, 1.65, "glass_blue", layer=2)
    # Large overhanging flat roof slab + skylight box
    c.box(-3.4, -2.3, 1.95, 3.4, 1.6, 2.38, "stone", layer=2)
    c.box(-1.8, -1.2, 2.38, 1.8, 0.6, 2.75, "white", layer=2)
    c.tree(-3.4, 1.7, 0.32, "grass", h=0.85, r=0.40)
    c.tree(3.4, 1.7, 0.32, "forest", h=0.85, r=0.40)


def _build_martyrs_park(c: IsoCanvas, bg: bool):
    # 13. 烈士公园：高台石阶 + 高耸烈士纪念塔 + 周边绿林湖畔
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "grass", layer=0)
    c.box(2.0, -3.4, -0.25, 4.2, 3.4, 0.02, "water", layer=0)
    # High stepped stone terrace
    c.box(-2.4, -2.4, 0.0, 1.6, 1.6, 0.55, "granite", layer=2)
    c.box(-1.8, -1.8, 0.55, 1.0, 1.0, 1.05, "stone", layer=2)
    c.box(-1.0, 1.0, 0.0, 0.2, 2.4, 0.45, "stone", layer=2)
    c.shadow(-1.3, -1.3, 0.5, 0.5, z=1.05)
    # Tall Martyrs Memorial Tower
    c.box(-1.1, -1.1, 1.05, 0.3, 0.3, 2.20, "cream", layer=2)
    c.box(-1.25, -1.25, 2.15, 0.45, 0.45, 2.32, "tile", layer=2)
    c.box(-0.9, -0.9, 2.32, 0.1, 0.1, 4.15, "white", layer=2)
    c.pyramid_roof(-1.05, -1.05, 4.12, 0.25, 0.25, 4.80, "tile", layer=2)
    c.box(-0.52, -0.52, 4.78, -0.28, -0.28, 5.20, "gold", layer=2)
    # Surrounding pine/green forest
    c.tree(-3.3, -2.0, 0.0, "forest", h=1.10, r=0.50)
    c.tree(-3.2, 1.6, 0.0, "forest", h=1.00, r=0.46)
    c.tree(-2.0, 2.5, 0.0, "grass", h=0.90, r=0.42)
    c.tree(1.5, 2.2, 0.0, "grass", h=0.85, r=0.40)


def _build_wuyi_square(c: IsoCanvas, bg: bool):
    # 14. 五一广场：十字街口 + 中心地铁雨棚与广场雕塑 + 阶梯绿化 + 四周商圈错落体量
    if bg:
        c.fill_sky("sunset")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    # Crossroad intersection
    c.box(-4.2, -0.85, -0.25, 4.2, 0.85, 0.02, "road", layer=0)
    c.box(-0.85, -3.4, -0.25, 0.85, 3.4, 0.02, "road", layer=0)
    # Central plaza island with stepped planters, metro glass canopies & landmark sculpture
    c.shadow(-1.35, -1.35, 1.35, 1.35, z=0.02)
    c.box(-1.30, -1.30, 0.02, 1.30, 1.30, 0.28, "stone", layer=2)
    c.box(-1.10, 0.55, 0.28, 1.10, 1.12, 0.50, "grass", layer=2)
    # Metro entrance glass canopies (left & right wings)
    c.box(-1.15, -0.95, 0.28, -0.35, 0.35, 0.92, "glass_cyan", layer=2)
    c.box(-1.20, -1.00, 0.90, -0.30, 0.40, 1.02, "white", layer=2)
    c.box(0.40, -0.95, 0.28, 1.15, 0.35, 0.88, "glass_cyan", layer=2)
    c.box(0.35, -1.00, 0.86, 1.20, 0.40, 0.98, "white", layer=2)
    # Central red & gold plaza sculpture
    c.box(-0.28, -0.45, 0.28, 0.28, 0.15, 1.95, "crimson", layer=2)
    c.box(-0.42, -0.35, 1.45, 0.42, 0.05, 1.72, "gold", layer=2)
    c.box(-0.18, -0.35, 1.95, 0.18, 0.05, 2.48, "gold", layer=2)
    # Staggered surrounding commercial district towers
    c.box(-3.85, -3.15, 0.0, -1.45, -1.25, 1.45, "cream", layer=2)
    c.box(-3.65, -2.95, 1.45, -1.65, -1.45, 2.75, "glass_blue", layer=2)
    c.box(-3.70, -3.00, 2.72, -1.60, -1.40, 2.92, "white", layer=2)
    c.box(1.45, -3.15, 0.0, 3.85, -1.25, 1.20, "stone", layer=2)
    c.box(1.65, -2.95, 1.20, 3.65, -1.45, 2.45, "cream", layer=2)
    c.box(1.95, -2.65, 2.45, 3.35, -1.75, 3.25, "glass_blue", layer=2)
    c.box(2.05, -2.55, 3.25, 3.25, -1.85, 3.48, "gold", layer=2)
    c.box(-3.75, 1.35, 0.0, -1.65, 3.05, 1.55, "brick_gray", layer=2)
    c.box(-3.55, 1.55, 1.55, -1.85, 2.85, 2.15, "glass_cyan", layer=2)
    # Stepped corner greenery & street trees
    c.box(1.65, 1.45, 0.0, 3.45, 2.95, 0.25, "stone", layer=2)
    c.box(1.85, 1.65, 0.25, 3.25, 2.75, 0.48, "grass", layer=2)
    c.tree(2.2, 2.1, 0.48, "grass", h=0.85, r=0.40)
    c.tree(3.0, 1.9, 0.48, "forest", h=0.80, r=0.38)
    c.tree(-1.9, 1.1, 0.0, "grass", h=0.72, r=0.34)


def _build_heiwado(c: IsoCanvas, bg: bool):
    # 15. 平和堂街角：街角玻璃幕墙 + 红底橱窗骑楼 + 多层石材檐线 + 顶层红金灯箱
    if bg:
        c.fill_sky("dusk")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.box(-4.2, 1.75, -0.28, 4.2, 3.4, 0.02, "road", layer=0)
    c.box(1.95, -3.4, -0.28, 4.2, 3.4, 0.02, "road", layer=0)
    # Crosswalk stripes at intersection
    for cx in (-1.2, -0.4, 0.4, 1.2):
        c.box(cx, 1.95, 0.02, cx + 0.35, 2.85, 0.05, "white", layer=1, outline=False)
    c.shadow(-2.9, -2.4, 1.7, 1.5, z=0.0)
    # Ground-floor crimson arcade storefront with illuminated gold windows
    c.box(-2.9, -2.3, 0.0, 1.45, 1.35, 0.98, "crimson", layer=2)
    for wx in (-2.55, -1.60, -0.65):
        c.box(wx, 1.15, 0.12, wx + 0.65, 1.40, 0.78, "gold", layer=2)
    c.box(1.25, -1.75, 0.12, 1.50, 0.35, 0.78, "gold", layer=2)
    # Multi-story warm cream stone facade with distinct horizontal stone cornice lines
    c.box(-2.9, -2.3, 0.98, 1.45, 1.35, 3.35, "cream", layer=2)
    c.box(-2.96, -2.36, 1.72, 1.50, 1.40, 1.84, "stone", layer=2)
    c.box(-2.96, -2.36, 2.52, 1.50, 1.40, 2.64, "stone", layer=2)
    # Illuminated upper window bays along left facade
    for wz in (1.15, 1.95, 2.75):
        c.box(-2.55, 1.25, wz, -0.15, 1.40, wz + 0.42, "glass_cyan", layer=2)
    # Prominent chamfered corner glass curtain wall facing street corner
    c.box(0.30, 0.20, 0.98, 1.62, 1.52, 3.35, "glass_blue", layer=2)
    c.box(0.26, 0.16, 1.72, 1.66, 1.56, 1.84, "white", layer=2)
    c.box(0.26, 0.16, 2.52, 1.66, 1.56, 2.64, "white", layer=2)
    # Roof parapet cornice
    c.box(-2.98, -2.38, 3.30, 1.66, 1.56, 3.50, "white", layer=2)
    # Rooftop red & gold lightbox sign structure (no text!)
    c.box(-1.65, -0.85, 3.50, 0.85, 0.85, 4.22, "crimson", layer=2)
    c.box(-1.50, -0.70, 4.22, 0.70, 0.70, 4.48, "gold", layer=2)
    c.tree(-3.4, 1.1, 0.0, "grass", h=0.82, r=0.38)
    c.tree(1.3, 2.2, 0.0, "grass", h=0.76, r=0.36)


def _build_taiping_street(c: IsoCanvas, bg: bool):
    # 16. 太平街：古牌楼 + 青砖坡顶明清骑楼 + 红灯笼 + 石板街
    if bg:
        c.fill_sky("dusk")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "granite", layer=0)
    c.box(-1.1, -3.4, -0.25, 1.1, 3.4, 0.03, "stone", layer=0)
    # Ming-Qing gray-brick arcade shophouses flanking stone alley
    c.box(-3.6, -2.6, 0.0, -1.2, 1.4, 1.65, "brick_gray", layer=2)
    c.gable_roof(-3.75, -2.7, 1.62, -1.05, 1.5, 2.35, "tile", axis="y", layer=2)
    c.box(1.2, -2.6, 0.0, 3.6, 1.4, 1.65, "brick_gray", layer=2)
    c.gable_roof(1.05, -2.7, 1.62, 3.75, 1.5, 2.35, "tile", axis="y", layer=2)
    # Ancient street archway (Paifang) at entrance
    c.shadow(-1.7, 1.4, 1.7, 2.4, z=0.03)
    c.pillars_rect(-1.45, 1.65, 1.45, 2.15, 0.03, 2.20, "crimson", r=0.14)
    c.box(-1.65, 1.60, 1.85, 1.65, 2.20, 2.15, "gold", layer=2)
    c.gable_roof(-1.85, 1.45, 2.15, 1.85, 2.35, 2.95, "tile", axis="x", layer=2)
    # Glowing red lanterns
    for lx, ly, lz in ((-1.05, 0.6, 1.35), (1.05, 0.6, 1.35), (-1.05, -0.8, 1.35), (1.05, -0.8, 1.35)):
        c.box(lx - 0.18, ly - 0.18, lz, lx + 0.18, ly + 0.18, lz + 0.35, "lantern", layer=2)


def _build_pozi_street(c: IsoCanvas, bg: bool):
    # 17. 坡子街：高大中式牌坊 + 飞檐商铺 + 红灯笼夜市街口
    if bg:
        c.fill_sky("dusk")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.box(-1.4, -3.4, -0.25, 1.4, 3.4, 0.03, "road", layer=0)
    # Flanking flying-eave night-market shophouses
    c.box(-3.8, -2.5, 0.0, -1.6, 1.2, 1.85, "cream", layer=2)
    c.box(-3.8, -2.5, 0.0, -1.55, 1.2, 0.75, "crimson", layer=2)
    c.gable_roof(-3.95, -2.6, 1.82, -1.45, 1.3, 2.55, "tile", axis="y", layer=2)
    c.box(1.6, -2.5, 0.0, 3.8, 1.2, 1.85, "cream", layer=2)
    c.box(1.55, -2.5, 0.0, 3.8, 1.2, 0.75, "crimson", layer=2)
    c.gable_roof(1.45, -2.6, 1.82, 3.95, 1.3, 2.55, "tile", axis="y", layer=2)
    # Tall multi-tier Chinese Paifang archway
    c.shadow(-2.0, 1.3, 2.0, 2.3, z=0.03)
    c.pillars_rect(-1.8, 1.55, 1.8, 2.05, 0.03, 2.60, "crimson", r=0.16)
    c.pillars_rect(-0.85, 1.55, 0.85, 2.05, 0.03, 3.05, "crimson", r=0.15)
    c.box(-2.0, 1.50, 2.25, 2.0, 2.10, 2.55, "gold", layer=2)
    c.gable_roof(-2.2, 1.40, 2.55, 2.2, 2.20, 3.15, "tile", axis="x", layer=2)
    c.gable_roof(-1.2, 1.40, 3.05, 1.2, 2.20, 3.85, "tile", axis="x", layer=2)
    c.box(-0.15, 1.65, 3.82, 0.15, 1.95, 4.10, "gold", layer=2)
    # Red lanterns along night market
    for lx, ly in ((-1.35, 0.4), (1.35, 0.4), (-1.35, -1.0), (1.35, -1.0)):
        c.box(lx - 0.20, ly - 0.20, 1.45, lx + 0.20, ly + 0.20, 1.85, "lantern", layer=2)


def _build_chaozong_street(c: IsoCanvas, bg: bool):
    # 18. 潮宗街文化旅游区：麻石古街 + 红砖洋房与青砖老宅错落 + 街口标识牌楼
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "granite", layer=0)
    c.box(-1.0, -3.4, -0.25, 1.0, 3.4, 0.03, "stone", layer=0)
    # Red-brick Republic-era villa (left)
    c.box(-3.6, -2.2, 0.0, -1.2, 1.2, 2.15, "brick_red", layer=2)
    c.box(-3.65, -2.25, 1.05, -1.15, 1.25, 1.18, "cream", layer=2)
    c.gable_roof(-3.75, -2.3, 2.12, -1.05, 1.3, 2.85, "tile", axis="y", layer=2)
    # Gray-brick old Changsha courtyard house (right)
    c.box(1.2, -2.4, 0.0, 3.6, 0.9, 1.60, "brick_gray", layer=2)
    c.gable_roof(1.05, -2.5, 1.58, 3.75, 1.0, 2.30, "tile", axis="y", layer=2)
    # Entrance heritage gate arch
    c.shadow(-1.5, 1.4, 1.5, 2.3, z=0.03)
    c.pillars_rect(-1.25, 1.65, 1.25, 2.10, 0.03, 1.95, "brick_red", r=0.16)
    c.box(-1.45, 1.60, 1.80, 1.45, 2.15, 2.15, "cream", layer=2)
    c.gable_roof(-1.60, 1.50, 2.12, 1.60, 2.25, 2.65, "tile", axis="x", layer=2)
    c.tree(2.4, 1.8, 0.0, "grass", h=0.90, r=0.42)


# ---------------------------------------------------------------------------
# 21 Additional Stamp-Landmark Builders (completing 39/39 full stamp wall)
# ---------------------------------------------------------------------------

def _build_window_of_world(c: IsoCanvas, bg: bool):
    # 19. 长沙世界之窗：金字塔 + 欧式尖顶城堡群
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.box(-3.6, 1.5, -0.20, 3.6, 2.8, 0.04, "water", layer=0)
    c.shadow(-3.2, -2.2, 3.2, 1.2, z=0.0)
    # Egyptian pyramid (left-front)
    c.pyramid_roof(-3.3, -0.9, 0.0, -0.4, 1.6, 2.45, "sand", layer=2)
    # European fairy-tale castle cluster (right-back)
    c.box(0.0, -2.2, 0.0, 3.0, 0.9, 1.45, "cream", layer=2)
    c.box(0.3, -1.9, 1.45, 2.7, 0.6, 2.35, "white", layer=2)
    # Central tall castle spire + flanking turrets
    c.box(1.0, -1.3, 2.35, 2.0, -0.3, 3.25, "white", layer=2)
    c.pyramid_roof(0.85, -1.45, 3.22, 2.15, -0.15, 4.55, "glass_blue", layer=2)
    c.box(0.05, -0.2, 1.45, 0.85, 0.6, 2.70, "cream", layer=2)
    c.pyramid_roof(-0.05, -0.3, 2.68, 0.95, 0.7, 3.65, "crimson", layer=2)
    c.box(2.2, -2.1, 1.45, 3.0, -1.3, 2.80, "cream", layer=2)
    c.pyramid_roof(2.1, -2.2, 2.78, 3.1, -1.2, 3.75, "glass_blue", layer=2)
    c.tree(-3.5, -2.2, 0.0, "grass", h=0.85, r=0.40)
    c.tree(3.4, 1.2, 0.0, "forest", h=0.85, r=0.40)


def _build_underwater_world(c: IsoCanvas, bg: bool):
    # 20. 长沙海底世界：流线海洋馆穹顶 + 浪花/跃起海豚体块
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "water", layer=0)
    c.box(-4.2, 1.8, -0.26, 4.2, 2.4, 0.03, "water_hi", layer=0)
    c.box(-3.4, -2.4, 0.0, 3.4, 1.6, 0.35, "plaza", layer=1)
    c.shadow(-2.8, -2.0, 2.8, 1.1, z=0.35)
    # Streamlined oceanarium stepped dome
    c.box(-2.8, -1.9, 0.35, 2.6, 1.0, 1.25, "glass_cyan", layer=2)
    c.box(-2.5, -1.6, 1.25, 2.3, 0.7, 1.95, "white", layer=2)
    c.box(-1.9, -1.2, 1.95, 1.7, 0.3, 2.55, "glass_blue", layer=2)
    c.box(-1.2, -0.8, 2.55, 1.0, -0.1, 2.95, "white", layer=2)
    # Leaping dolphin arch & wave splash blocks in front pool
    c.box(-1.4, 1.5, 0.0, 1.6, 2.5, 0.35, "water_hi", layer=2)
    c.box(-0.9, 1.7, 0.35, -0.2, 2.2, 0.95, "dolphin", layer=2)
    c.box(-0.4, 1.65, 0.85, 0.5, 2.25, 1.38, "dolphin", layer=2)
    c.box(0.3, 1.7, 0.45, 0.95, 2.2, 1.02, "dolphin", layer=2)
    c.tree(-3.2, 1.2, 0.35, "grass", h=0.75, r=0.36)
    c.tree(3.1, 1.2, 0.35, "grass", h=0.75, r=0.36)


def _build_eco_zoo(c: IsoCanvas, bg: bool):
    # 21. 长沙生态动物园：园区大门拱廊 + 长颈鹿剪影体块
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "grass", layer=0)
    c.box(-1.2, -3.4, -0.25, 1.2, 3.4, 0.03, "plaza", layer=0)
    c.shadow(-2.8, -0.8, 2.6, 1.4, z=0.0)
    # Zoo entrance wooden/stone arch colonnade
    c.box(-3.0, -0.4, 0.0, -1.4, 0.9, 1.65, "stone", layer=2)
    c.box(1.4, -0.4, 0.0, 3.0, 0.9, 1.65, "stone", layer=2)
    c.box(-3.1, -0.5, 1.65, 3.1, 1.0, 2.18, "wood", layer=2)
    c.gable_roof(-3.25, -0.65, 2.15, 3.25, 1.15, 2.85, "grass", axis="x", layer=2)
    # Giraffe voxel silhouette behind/beside gate
    c.box(-1.8, -2.2, 0.0, -0.4, -1.2, 1.35, "maple_gold", layer=2)
    c.box(-1.6, -2.0, 1.35, -1.0, -1.4, 3.35, "maple_gold", layer=2)
    c.box(-1.7, -2.05, 3.35, -0.65, -1.35, 3.82, "sand", layer=2)
    # Lush zoo foliage
    c.tree(2.3, -2.0, 0.0, "forest", h=1.20, r=0.55)
    c.tree(-3.2, -2.1, 0.0, "forest", h=1.10, r=0.50)
    c.tree(3.1, 2.0, 0.0, "grass", h=0.95, r=0.45)
    c.tree(-3.1, 2.0, 0.0, "grass", h=0.95, r=0.45)


def _build_botanical_garden(c: IsoCanvas, bg: bool):
    # 22. 湖南省森林植物园：樱花湖畔观景亭 + 层叠树冠
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "grass", layer=0)
    c.box(-4.2, 0.8, -0.25, 4.2, 3.4, 0.02, "water", layer=0)
    c.box(-3.2, 1.8, -0.22, 3.2, 2.4, 0.04, "water_hi", layer=0)
    # Lakeside viewing pavilion on stone terrace
    c.box(-1.6, -1.3, 0.0, 1.6, 1.1, 0.45, "stone", layer=2)
    c.shadow(-1.4, -1.1, 1.4, 0.9, z=0.45)
    c.pillars_rect(-1.15, -0.85, 1.15, 0.65, 0.45, 1.55, "crimson", r=0.12)
    c.box(-1.45, -1.10, 1.52, 1.45, 0.90, 1.66, "gold", layer=2)
    c.pyramid_roof(-1.65, -1.25, 1.64, 1.65, 1.05, 2.55, "tile", layer=2)
    c.box(-0.14, -0.24, 2.52, 0.14, 0.04, 2.85, "gold", layer=2)
    # Layered sakura cherry blossom & lush green canopies
    c.tree(-2.9, -1.8, 0.0, "sakura", h=1.25, r=0.62)
    c.tree(-2.4, 0.2, 0.0, "sakura", h=1.05, r=0.52)
    c.tree(2.7, -1.7, 0.0, "sakura", h=1.20, r=0.60)
    c.tree(2.5, 0.2, 0.0, "sakura", h=1.00, r=0.50)
    c.tree(0.0, -2.5, 0.0, "forest", h=1.30, r=0.62)
    c.tree(-1.5, -2.4, 0.0, "grass", h=1.15, r=0.54)


def _build_yanghu_wetland(c: IsoCanvas, bg: bool):
    # 23. 长沙市洋湖湿地景区：湿地观鸟塔 + 木栈道
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "water", layer=0)
    c.box(-4.2, 1.4, -0.26, 4.2, 2.0, 0.02, "water_hi", layer=0)
    # Wetland reed islands
    c.box(-3.6, -2.6, 0.0, 1.4, 0.4, 0.28, "grass", layer=1)
    c.box(-3.3, -2.3, 0.28, -1.2, -0.2, 0.52, "reed", layer=1)
    c.box(1.5, -2.4, 0.0, 3.7, -0.2, 0.30, "reed", layer=1)
    # Winding wooden boardwalk over water
    c.box(-3.2, 0.6, 0.0, 0.8, 1.35, 0.34, "wood", layer=2)
    c.box(0.0, 0.6, 0.0, 0.8, 2.8, 0.34, "wood", layer=2)
    c.box(0.8, 1.8, 0.0, 3.4, 2.55, 0.34, "wood", layer=2)
    # Tall wetland birdwatching tower (white + wood + glass observation deck)
    c.shadow(-1.3, -1.9, 0.9, 0.2, z=0.28)
    c.box(-1.1, -1.7, 0.28, 0.7, 0.0, 1.15, "stone", layer=2)
    c.box(-0.9, -1.5, 1.15, 0.5, -0.2, 2.85, "white", layer=2)
    c.box(-1.15, -1.75, 2.85, 0.75, 0.05, 3.55, "glass_cyan", layer=2)
    c.pyramid_roof(-1.35, -1.95, 3.52, 0.95, 0.25, 4.35, "wood", layer=2)
    c.tree(-2.6, -1.5, 0.52, "forest", h=0.95, r=0.45)
    c.tree(2.6, -1.3, 0.30, "grass", h=0.88, r=0.42)


def _build_binjiang_culture(c: IsoCanvas, bg: bool):
    # 24. 长沙滨江文化园景区：三馆一厅错落现代几何体块群
    if bg:
        c.fill_sky("sunset")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "water", layer=0)
    c.box(-3.8, -2.8, 0.0, 3.8, 1.9, 0.38, "plaza", layer=1)
    c.shadow(-3.4, -2.4, 3.4, 1.5, z=0.38)
    # Three halls + one concert hall angular modern geometric masses
    c.box(-3.3, -2.2, 0.38, -1.1, 0.4, 2.15, "granite", layer=2)
    c.box(-3.0, -1.9, 2.15, -1.3, 0.1, 2.65, "glass_blue", layer=2)
    c.box(-0.8, -2.4, 0.38, 1.3, -0.2, 2.85, "stone", layer=2)
    c.box(-0.5, -2.1, 2.85, 1.0, -0.5, 3.35, "white", layer=2)
    c.box(1.5, -1.8, 0.38, 3.4, 0.8, 1.95, "concrete", layer=2)
    c.box(1.8, -1.4, 1.95, 3.1, 0.4, 2.45, "glass_cyan", layer=2)
    # Front-left cantilevered hall + slender landscape tower
    c.box(-2.4, 0.5, 0.38, 0.6, 1.65, 1.45, "cream", layer=2)
    c.box(0.8, 0.5, 0.38, 1.35, 1.05, 4.15, "white", layer=2)
    c.box(0.88, 0.58, 4.15, 1.27, 0.97, 4.55, "gold", layer=2)


def _build_liuyang_wedding(c: IsoCanvas, bg: bool):
    # 25. 浏阳河婚庆文化园：白色欧式尖顶礼堂 + 拱桥
    if bg:
        c.fill_sky("sunset")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "grass", layer=0)
    c.box(-4.2, 1.1, -0.25, 4.2, 3.4, 0.02, "water", layer=0)
    c.shadow(-2.4, -2.4, 2.4, 0.8, z=0.0)
    # White European wedding chapel nave + tall steeple
    c.box(-2.2, -2.1, 0.0, 2.2, 0.5, 1.55, "white", layer=2)
    c.gable_roof(-2.35, -2.25, 1.52, 2.35, 0.65, 2.45, "cream", axis="y", layer=2)
    c.box(-0.75, -0.4, 1.55, 0.75, 0.65, 3.15, "white", layer=2)
    c.box(-0.42, 0.45, 1.85, 0.42, 0.72, 2.55, "glass_blue", layer=2)
    c.pyramid_roof(-0.90, -0.55, 3.12, 0.90, 0.80, 4.55, "gold", layer=2)
    # Arched white pedestrian bridge over Liuyang River
    c.box(-2.6, 1.5, 0.0, -1.2, 2.3, 0.55, "stone", layer=2)
    c.box(1.2, 1.5, 0.0, 2.6, 2.3, 0.55, "stone", layer=2)
    c.box(-1.4, 1.5, 0.45, 1.4, 2.3, 0.92, "white", layer=2)
    c.tree(-3.3, -1.6, 0.0, "sakura", h=1.00, r=0.48)
    c.tree(3.3, -1.5, 0.0, "grass", h=1.00, r=0.46)


def _build_science_museum(c: IsoCanvas, bg: bool):
    # 26. 湖南省科学技术馆：巨大球幕影院 + 弧形展馆主楼
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.shadow(-3.4, -2.3, 3.4, 1.7, z=0.0)
    # Curved/stepped main science exhibition hall (back-right)
    c.box(-1.6, -2.4, 0.0, 3.5, 0.8, 1.45, "concrete", layer=2)
    c.box(-1.2, -2.1, 1.45, 3.2, 0.5, 2.15, "glass_blue", layer=2)
    c.box(-1.5, -2.3, 2.15, 3.4, 0.7, 2.55, "white", layer=2)
    # Giant spherical IMAX dome theatre (front-left)
    c.box(-3.2, -0.5, 0.0, -0.2, 2.1, 0.95, "glass_cyan", layer=2)
    c.box(-3.0, -0.3, 0.95, -0.4, 1.9, 1.85, "white", layer=2)
    c.box(-2.6, 0.0, 1.85, -0.8, 1.6, 2.55, "white", layer=2)
    c.box(-2.1, 0.35, 2.55, -1.3, 1.25, 3.00, "glass_cyan", layer=2)
    c.tree(3.3, 2.1, 0.0, "grass", h=0.85, r=0.40)
    c.tree(-3.5, -2.2, 0.0, "forest", h=0.85, r=0.40)


def _build_fishermans_wharf(c: IsoCanvas, bg: bool):
    # 27. 长沙渔人码头旅游景区：临江欧式钟楼尖塔 + 码头长廊
    if bg:
        c.fill_sky("dusk")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "water", layer=0)
    c.box(-4.2, 2.1, -0.26, 4.2, 2.7, 0.03, "water_hi", layer=0)
    # Wooden waterfront pier promenade
    c.box(-3.8, -2.4, 0.0, 3.8, 1.5, 0.40, "wood", layer=1)
    c.shadow(-3.2, -2.0, 3.2, 0.9, z=0.40)
    # European waterfront arcade buildings
    c.box(-3.4, -2.0, 0.40, -0.6, 0.5, 1.75, "cream", layer=2)
    c.gable_roof(-3.55, -2.1, 1.72, -0.45, 0.6, 2.45, "brick_red", axis="x", layer=2)
    c.box(1.1, -2.0, 0.40, 3.4, 0.5, 1.65, "brick_red", layer=2)
    c.gable_roof(0.95, -2.1, 1.62, 3.55, 0.6, 2.35, "tile", axis="x", layer=2)
    # Iconic European clock tower spire
    c.box(-0.55, -1.65, 0.40, 1.05, 0.25, 3.15, "brick_red", layer=2)
    c.box(-0.25, 0.05, 2.25, 0.75, 0.32, 2.95, "gold", layer=2)
    c.box(-0.65, -1.75, 3.10, 1.15, 0.35, 3.30, "cream", layer=2)
    c.pyramid_roof(-0.70, -1.80, 3.28, 1.20, 0.40, 4.65, "tile", layer=2)
    c.box(0.15, -0.80, 4.62, 0.35, -0.60, 4.98, "gold", layer=2)
    # Pier lanterns
    for lx in (-2.6, -1.2, 2.2):
        c.box(lx - 0.14, 1.0, 0.40, lx + 0.14, 1.28, 1.15, "lantern", layer=2)


def _build_yuhua_ich(c: IsoCanvas, bg: bool):
    # 28. 湖南雨花非遗馆：传统飞檐门楼 + 对称展馆屋脊
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.box(-3.4, -2.4, 0.0, 3.4, 1.8, 0.35, "stone", layer=1)
    c.shadow(-3.2, -2.1, 3.2, 1.4, z=0.35)
    # Symmetrical left & right exhibition hall wings
    c.box(-3.3, -1.9, 0.35, -1.0, 0.6, 1.75, "cream", layer=2)
    c.gable_roof(-3.45, -2.05, 1.72, -0.85, 0.75, 2.55, "tile", axis="x", layer=2)
    c.box(1.0, -1.9, 0.35, 3.3, 0.6, 1.75, "cream", layer=2)
    c.gable_roof(0.85, -2.05, 1.72, 3.45, 0.75, 2.55, "tile", axis="x", layer=2)
    # Central grand flying-eave gatehouse
    c.box(-1.2, -1.5, 0.35, 1.2, 1.1, 2.15, "crimson", layer=2)
    c.box(-1.5, -1.7, 2.10, 1.5, 1.3, 2.26, "gold", layer=2)
    c.gable_roof(-1.65, -1.85, 2.24, 1.65, 1.45, 3.25, "tile", axis="x", layer=2)
    c.box(-0.18, -0.32, 3.22, 0.18, -0.02, 3.55, "gold", layer=2)
    c.tree(-3.3, 2.1, 0.0, "forest", h=0.90, r=0.42)
    c.tree(3.3, 2.1, 0.0, "maple", h=0.90, r=0.42)


def _build_meixi_lake(c: IsoCanvas, bg: bool):
    # 29. 梅溪湖：中国结步行桥体块 + 湖心岛
    if bg:
        c.fill_sky("sunset")
    c.box(-4.4, -3.6, -0.30, 4.4, 3.6, 0.0, "water", layer=0)
    c.box(-4.4, 1.8, -0.26, 4.4, 2.4, 0.03, "water_hi", layer=0)
    # Green lake island (back-right)
    c.box(0.8, -2.8, 0.0, 3.8, -0.4, 0.38, "stone", layer=1)
    c.box(1.0, -2.6, 0.38, 3.6, -0.6, 0.62, "grass", layer=1)
    c.tree(2.4, -1.8, 0.62, "forest", h=1.05, r=0.50)
    c.tree(1.6, -1.2, 0.62, "grass", h=0.85, r=0.42)
    # Iconic vermilion Chinese Knot Pedestrian Bridge (intertwining stepped arches)
    c.box(-3.6, -0.4, 0.0, -2.2, 0.8, 0.65, "vermilion", layer=2)
    c.box(-2.4, -0.6, 0.55, -0.8, 0.9, 1.35, "crimson", layer=2)
    c.box(-1.0, -0.9, 1.20, 0.9, 0.6, 1.95, "vermilion", layer=2)
    c.box(-0.6, 0.3, 0.85, 1.3, 1.4, 1.55, "crimson", layer=2)
    c.box(0.8, -0.3, 0.55, 2.4, 1.0, 1.25, "vermilion", layer=2)
    c.box(2.1, -0.2, 0.0, 3.5, 0.9, 0.65, "vermilion", layer=2)
    # Gold bridge rail accents
    c.box(-0.9, -0.85, 1.95, 0.8, -0.55, 2.15, "gold", layer=2)


def _build_houhu(c: IsoCanvas, bg: bool):
    # 30. 后湖：湖岸错落艺术工作室 + 临水栈桥
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "water", layer=0)
    c.box(-4.2, 1.8, -0.26, 4.2, 2.4, 0.03, "water_hi", layer=0)
    # Lakeshore embankment
    c.box(-4.0, -3.2, 0.0, 4.0, 0.6, 0.35, "grass", layer=1)
    # Staggered modern pitched-roof lakeside art studios
    c.box(-3.5, -2.3, 0.35, -1.3, 0.1, 1.75, "white", layer=2)
    c.box(-3.2, -0.1, 0.45, -1.6, 0.15, 1.45, "glass_cyan", layer=2)
    c.gable_roof(-3.65, -2.4, 1.72, -1.15, 0.2, 2.55, "slate", axis="x", layer=2)
    c.box(-0.9, -2.6, 0.35, 1.3, -0.3, 2.10, "brick_red", layer=2)
    c.gable_roof(-1.05, -2.7, 2.08, 1.45, -0.2, 2.90, "tile", axis="y", layer=2)
    c.box(1.6, -2.1, 0.35, 3.6, 0.2, 1.65, "cream", layer=2)
    c.gable_roof(1.45, -2.2, 1.62, 3.75, 0.3, 2.35, "slate", axis="x", layer=2)
    # Curved/stepped timber footbridge over lake
    c.box(-2.4, 0.6, 0.0, -1.6, 2.1, 0.34, "wood", layer=2)
    c.box(-1.6, 1.4, 0.0, 2.0, 2.1, 0.45, "wood", layer=2)
    c.box(1.4, 0.6, 0.0, 2.2, 2.1, 0.34, "wood", layer=2)
    c.tree(-3.6, 0.2, 0.35, "grass", h=0.95, r=0.45)
    c.tree(3.5, 0.1, 0.35, "forest", h=0.95, r=0.45)


def _build_duzheng_street(c: IsoCanvas, bg: bool):
    # 31. 都正街：古巷牌坊 + 马头墙屋檐
    if bg:
        c.fill_sky("dusk")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "granite", layer=0)
    c.box(-1.0, -3.4, -0.25, 1.0, 3.4, 0.03, "stone", layer=0)
    # Left & right shophouses with iconic stepped Matouqiang (horse-head walls)
    c.box(-3.6, -2.5, 0.0, -1.2, 1.1, 1.65, "white", layer=2)
    c.gable_roof(-3.5, -2.4, 1.62, -1.3, 1.0, 2.25, "tile", axis="y", layer=2)
    # Stepped white/tile horse-head gable wall tiers (left)
    c.box(-3.65, 0.95, 1.65, -1.15, 1.25, 2.25, "white", layer=2)
    c.box(-3.15, 0.95, 2.25, -1.65, 1.25, 2.65, "white", layer=2)
    c.box(-3.72, 0.90, 2.22, -1.08, 1.30, 2.34, "tile", layer=2)
    c.box(-3.22, 0.90, 2.62, -1.58, 1.30, 2.74, "tile", layer=2)
    # Right side horse-head shophouse
    c.box(1.2, -2.5, 0.0, 3.6, 1.1, 1.65, "white", layer=2)
    c.gable_roof(1.3, -2.4, 1.62, 3.5, 1.0, 2.25, "tile", axis="y", layer=2)
    c.box(1.15, 0.95, 1.65, 3.65, 1.25, 2.25, "white", layer=2)
    c.box(1.65, 0.95, 2.25, 3.15, 1.25, 2.65, "white", layer=2)
    c.box(1.08, 0.90, 2.22, 3.72, 1.30, 2.34, "tile", layer=2)
    c.box(1.58, 0.90, 2.62, 3.22, 1.30, 2.74, "tile", layer=2)
    # Alley Paifang archway at front
    c.pillars_rect(-1.35, 1.70, 1.35, 2.15, 0.03, 2.15, "crimson", r=0.14)
    c.box(-1.55, 1.65, 1.85, 1.55, 2.20, 2.12, "gold", layer=2)
    c.gable_roof(-1.75, 1.50, 2.10, 1.75, 2.35, 2.85, "tile", axis="x", layer=2)
    for lx in (-0.95, 0.95):
        c.box(lx - 0.16, 0.5, 1.35, lx + 0.16, 0.82, 1.70, "lantern", layer=2)


def _build_lushan_temple(c: IsoCanvas, bg: bool):
    # 32. 麓山寺：古寺歇山顶大殿 + 山门牌楼
    if bg:
        c.fill_sky("autumn")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "forest", layer=0)
    c.box(-3.2, -2.5, 0.0, 3.2, 2.2, 0.42, "stone", layer=1)
    c.box(-0.9, 2.2, 0.0, 0.9, 3.1, 0.25, "granite", layer=1)
    c.shadow(-2.4, -2.0, 2.4, 0.4, z=0.42)
    # Main Xieshan double-eave temple hall
    c.box(-2.3, -1.9, 0.42, 2.3, 0.2, 1.65, "crimson", layer=2)
    c.box(-2.55, -2.10, 1.60, 2.55, 0.40, 1.74, "gold", layer=2)
    c.gable_roof(-2.70, -2.20, 1.72, 2.70, 0.50, 2.55, "tile", axis="x", layer=2)
    c.box(-1.55, -1.55, 2.45, 1.55, -0.15, 3.10, "crimson", layer=2)
    c.gable_roof(-1.90, -1.80, 3.08, 1.90, 0.10, 3.95, "tile", axis="x", layer=2)
    c.box(-0.18, -0.95, 3.92, 0.18, -0.65, 4.22, "gold", layer=2)
    # Front mountain gate archway
    c.pillars_rect(-1.2, 1.55, 1.2, 2.05, 0.42, 1.65, "crimson", r=0.13)
    c.box(-1.4, 1.50, 1.55, 1.4, 2.10, 1.75, "gold", layer=2)
    c.gable_roof(-1.6, 1.38, 1.72, 1.6, 2.22, 2.35, "tile", axis="x", layer=2)
    c.tree(-3.3, 0.6, 0.0, "forest", h=1.25, r=0.55)
    c.tree(3.3, 0.6, 0.0, "maple", h=1.15, r=0.52)


def _build_xiwenmiaoping(c: IsoCanvas, bg: bool):
    # 33. 西文庙坪：老街坡屋顶民居 + 石牌坊
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "granite", layer=0)
    c.box(-1.1, -3.4, -0.25, 1.1, 3.4, 0.03, "stone", layer=0)
    # Old street pitched-roof residential houses (staggered heights)
    c.box(-3.6, -2.6, 0.0, -1.2, 0.2, 1.55, "brick_gray", layer=2)
    c.gable_roof(-3.75, -2.7, 1.52, -1.05, 0.3, 2.28, "tile", axis="y", layer=2)
    c.box(-3.4, 0.2, 0.0, -1.2, 1.5, 1.25, "cream", layer=2)
    c.gable_roof(-3.55, 0.1, 1.22, -1.05, 1.6, 1.85, "tile", axis="y", layer=2)
    c.box(1.2, -2.4, 0.0, 3.6, 1.2, 1.70, "brick_gray", layer=2)
    c.gable_roof(1.05, -2.5, 1.68, 3.75, 1.3, 2.42, "tile", axis="y", layer=2)
    # Historic stone archway (Shipaifang) at front
    c.shadow(-1.8, 1.5, 1.8, 2.4, z=0.03)
    c.pillars_rect(-1.55, 1.70, 1.55, 2.15, 0.03, 2.25, "stone", r=0.16)
    c.pillars_rect(-0.65, 1.70, 0.65, 2.15, 0.03, 2.65, "stone", r=0.14)
    c.box(-1.75, 1.65, 2.05, 1.75, 2.20, 2.35, "granite", layer=2)
    c.gable_roof(-1.90, 1.55, 2.32, 1.90, 2.30, 2.95, "stone", axis="x", layer=2)
    c.gable_roof(-1.00, 1.55, 2.65, 1.00, 2.30, 3.35, "granite", axis="x", layer=2)
    c.tree(2.6, 2.1, 0.0, "grass", h=0.88, r=0.40)


def _build_jiayi_residence(c: IsoCanvas, bg: bool):
    # 34. 贾谊故居：湘楚硬山顶院落 + 古井亭
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    # Xiang-Chu courtyard brick walls
    c.box(-3.4, -2.6, 0.0, 3.4, -2.25, 1.05, "brick_gray", layer=2)
    c.box(-3.4, -2.6, 0.0, -3.05, 2.2, 1.05, "brick_gray", layer=2)
    c.box(3.05, -2.6, 0.0, 3.4, 2.2, 1.05, "brick_gray", layer=2)
    c.box(-3.4, 1.85, 0.0, -0.9, 2.2, 1.05, "brick_gray", layer=2)
    c.box(0.9, 1.85, 0.0, 3.4, 2.2, 1.05, "brick_gray", layer=2)
    # Main flush-gable courtyard hall (Yingshanding)
    c.shadow(-2.4, -2.0, 2.4, -0.1, z=0.0)
    c.box(-2.3, -1.9, 0.0, 2.3, -0.1, 1.45, "cream", layer=2)
    c.pillars_rect(-2.1, -1.7, 2.1, -0.2, 0.0, 1.45, "wood", r=0.12)
    c.gable_roof(-2.45, -2.05, 1.42, 2.45, 0.05, 2.45, "tile", axis="x", layer=2)
    # Ancient Taifu Well Pavilion in courtyard (right-front)
    c.box(0.8, 0.4, 0.0, 2.2, 1.5, 0.32, "granite", layer=2)
    c.box(1.25, 0.75, 0.32, 1.75, 1.15, 0.72, "stone", layer=2)
    c.pillars_rect(0.95, 0.52, 2.05, 1.38, 0.32, 1.35, "crimson", r=0.10)
    c.pyramid_roof(0.75, 0.35, 1.32, 2.25, 1.55, 2.05, "tile", layer=2)
    c.tree(-2.0, 0.9, 0.0, "forest", h=1.10, r=0.50)


def _build_bamboo_slips_museum(c: IsoCanvas, bg: bool):
    # 35. 长沙简牍博物馆：竹简斜坡幕墙 + 方正台基
    if bg:
        c.fill_sky("clear_blue")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.shadow(-3.4, -2.4, 3.4, 1.9, z=0.0)
    # Square monumental granite plinth + front steps
    c.box(-3.4, -2.3, 0.0, 3.4, 1.7, 0.65, "granite", layer=2)
    c.box(-1.4, 1.7, 0.0, 1.4, 2.5, 0.38, "stone", layer=2)
    # Sloped bamboo-slip ribbed curtain-wall museum mass
    c.box(-2.9, -1.9, 0.65, 2.9, 1.2, 1.45, "wood", layer=2)
    c.box(-2.6, -1.65, 1.45, 2.6, 0.95, 2.25, "cream", layer=2)
    c.box(-2.3, -1.4, 2.25, 2.3, 0.7, 2.95, "wood", layer=2)
    # Vertical glass slip incisions along facade
    for gx in (-1.8, -0.6, 0.6, 1.8):
        c.box(gx - 0.16, 0.65, 0.72, gx + 0.16, 1.22, 2.85, "glass_blue", layer=2)
    # Overhanging flat modern cornice roof
    c.box(-3.1, -2.0, 2.95, 3.1, 1.2, 3.35, "stone", layer=2)
    c.tree(-3.6, 2.2, 0.0, "grass", h=0.82, r=0.38)
    c.tree(3.6, 2.2, 0.0, "forest", h=0.82, r=0.38)


def _build_yunlu_palace(c: IsoCanvas, bg: bool):
    # 36. 云麓宫：山巅道观飞檐望湘亭 + 石阶
    if bg:
        c.fill_sky("autumn")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "forest", layer=0)
    # Mountain summit stone ridge & ascending stairs
    c.box(-3.4, -2.6, 0.0, 3.4, 1.8, 0.75, "granite", layer=2)
    c.box(-2.8, -2.1, 0.75, 2.8, 1.1, 1.30, "stone", layer=2)
    c.box(-0.85, 1.1, 0.75, 0.85, 2.0, 1.05, "stone", layer=2)
    c.box(-0.95, 1.8, 0.0, 0.95, 2.8, 0.65, "granite", layer=2)
    # Main Taoist palace hall (back)
    c.box(-2.2, -1.8, 1.30, 1.0, -0.2, 2.40, "crimson", layer=2)
    c.box(-2.4, -1.95, 2.36, 1.2, -0.05, 2.48, "gold", layer=2)
    c.gable_roof(-2.55, -2.10, 2.46, 1.35, 0.10, 3.30, "tile", axis="x", layer=2)
    # Iconic Wangxiang Pavilion (front-right overlooking Xiangjiang)
    c.pillars_rect(1.15, -0.45, 2.45, 0.85, 1.30, 2.45, "crimson", r=0.11)
    c.box(1.00, -0.60, 2.42, 2.60, 1.00, 2.54, "gold", layer=2)
    c.pyramid_roof(0.85, -0.75, 2.52, 2.75, 1.15, 3.55, "tile", layer=2)
    c.box(1.68, 0.08, 3.52, 1.92, 0.32, 3.85, "gold", layer=2)
    c.tree(-3.0, 1.4, 0.0, "maple", h=1.05, r=0.48)
    c.tree(3.1, 1.5, 0.0, "forest", h=1.00, r=0.46)


def _build_tianxin_wall(c: IsoCanvas, bg: bool):
    # 37. 天心阁古城墙：古城墙垛口 + 重檐阁楼侧影
    if bg:
        c.fill_sky("sunset")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "grass", layer=0)
    c.shadow(-3.8, -2.2, 3.8, 2.0, z=0.0)
    # Long angled ancient city wall rampart + corner watch bastion
    c.box(-3.8, -0.6, 0.0, 3.6, 1.5, 1.55, "brick_gray", layer=2)
    c.box(-3.8, -2.6, 0.0, -1.4, -0.6, 1.55, "brick_gray", layer=2)
    # Stone battlements (crenellations) along rampart top
    for bx in (-3.6, -2.6, -1.6, -0.6, 0.4, 1.4, 2.4, 3.1):
        c.box(bx, 1.22, 1.55, bx + 0.50, 1.55, 1.88, "granite", layer=2)
    for by in (-2.4, -1.5):
        c.box(-3.82, by, 1.55, -3.48, by + 0.50, 1.88, "granite", layer=2)
    # Arched city wall gate tunnel
    c.box(0.5, 1.38, 0.0, 1.6, 1.62, 1.00, "slate", layer=2)
    # Side-profile double-eave corner pavilion rising on left bastion
    c.box(-3.3, -2.1, 1.55, -1.5, -0.1, 2.45, "crimson", layer=2)
    c.gable_roof(-3.55, -2.35, 2.42, -1.25, 0.15, 3.10, "tile", axis="y", layer=2)
    c.box(-2.95, -1.75, 3.00, -1.85, -0.45, 3.60, "crimson", layer=2)
    c.gable_roof(-3.25, -2.05, 3.58, -1.55, -0.15, 4.30, "tile", axis="y", layer=2)
    c.box(-2.52, -1.22, 4.28, -2.28, -0.98, 4.55, "gold", layer=2)
    c.tree(2.8, 2.2, 0.0, "forest", h=0.95, r=0.44)


def _build_kaifu_temple(c: IsoCanvas, bg: bool):
    # 38. 开福寺：山门牌楼 + 双层重檐佛殿
    if bg:
        c.fill_sky("sunset")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "plaza", layer=0)
    c.shadow(-2.7, -2.2, 2.7, 0.4, z=0.0)
    # Grand double-eave Buddhist Mahavira Hall (back)
    c.box(-2.6, -2.1, 0.0, 2.6, 0.2, 0.45, "stone", layer=2)
    c.box(-2.4, -1.9, 0.45, 2.4, 0.0, 1.70, "vermilion", layer=2)
    c.box(-2.65, -2.12, 1.65, 2.65, 0.22, 1.80, "gold", layer=2)
    c.gable_roof(-2.85, -2.25, 1.78, 2.85, 0.35, 2.65, "tile", axis="x", layer=2)
    c.box(-1.65, -1.55, 2.55, 1.65, -0.30, 3.20, "vermilion", layer=2)
    c.box(-1.85, -1.72, 3.15, 1.85, -0.12, 3.28, "gold", layer=2)
    c.gable_roof(-2.05, -1.88, 3.26, 2.05, 0.05, 4.18, "tile", axis="x", layer=2)
    c.box(-0.18, -1.05, 4.15, 0.18, -0.75, 4.45, "gold", layer=2)
    # Incense burner in courtyard
    c.box(-0.35, 0.55, 0.0, 0.35, 1.15, 0.72, "copper", layer=2)
    # Front 3-bay temple gate Paifang
    c.pillars_rect(-1.65, 1.65, 1.65, 2.15, 0.0, 1.85, "crimson", r=0.14)
    c.box(-1.85, 1.60, 1.72, 1.85, 2.20, 1.95, "gold", layer=2)
    c.gable_roof(-2.05, 1.48, 1.92, 2.05, 2.32, 2.65, "tile", axis="x", layer=2)
    c.tree(-3.3, 1.2, 0.0, "forest", h=1.05, r=0.46)
    c.tree(3.3, 1.2, 0.0, "forest", h=1.05, r=0.46)


def _build_longping_rice_museum(c: IsoCanvas, bg: bool):
    # 39. 隆平水稻博物馆：稻穗流线屋顶 + 水田阶梯
    if bg:
        c.fill_sky("warm_day")
    c.box(-4.2, -3.4, -0.30, 4.2, 3.4, 0.0, "grass", layer=0)
    # Terraced paddy fields (foreground water + golden rice steps)
    c.box(-3.8, 1.1, -0.10, 3.8, 3.1, 0.12, "water", layer=1)
    c.box(-3.5, 1.3, 0.12, 3.5, 2.1, 0.28, "rice_gold", layer=1)
    c.box(-3.2, 2.2, 0.12, 3.2, 2.9, 0.24, "grass", layer=1)
    c.shadow(-3.3, -2.3, 3.3, 0.9, z=0.0)
    # Streamlined rice-grain pod exhibition halls (3 overlapping curved organic masses)
    c.box(-3.3, -1.9, 0.0, -0.5, 0.6, 1.15, "glass_cyan", layer=2)
    c.box(-3.5, -2.1, 1.15, -0.3, 0.8, 1.85, "sand", layer=2)
    c.box(-2.9, -1.7, 1.85, -0.9, 0.4, 2.35, "rice_gold", layer=2)
    c.box(-0.6, -2.4, 0.0, 2.2, 0.2, 1.35, "cream", layer=2)
    c.box(-0.8, -2.6, 1.35, 2.4, 0.4, 2.15, "sand", layer=2)
    c.box(-0.2, -2.2, 2.15, 1.8, 0.0, 2.75, "rice_gold", layer=2)
    c.box(1.4, -1.1, 0.0, 3.5, 0.9, 1.05, "glass_cyan", layer=2)
    c.box(1.2, -1.3, 1.05, 3.6, 1.05, 1.65, "sand", layer=2)


# ---------------------------------------------------------------------------
# 6 Scenic Route Banner Builders (768x512, 3:2, strict 2:1 iso)
# ---------------------------------------------------------------------------

def _build_banner_orange_isle(c: IsoCanvas, bg: bool):
    # 橘子洲游线横幅：湘江宽阔水面 + 修长绿洲步道 + 洲头望江亭 + 远岸天际线
    if bg:
        c.fill_sky("sunset")
    c.box(-5.5, -4.4, -0.35, 5.5, 4.4, 0.0, "water", layer=0)
    c.box(-5.5, -2.4, -0.32, 5.5, -1.8, 0.02, "water_hi", layer=0)
    c.box(-5.5, 2.2, -0.32, 5.5, 2.8, 0.02, "water_hi", layer=0)
    # Distant east-bank skyline silhouette
    c.box(2.6, -4.2, 0.0, 5.2, -1.2, 0.40, "plaza", layer=1)
    c.box(3.0, -3.8, 0.40, 4.1, -2.6, 2.65, "glass_blue", layer=2)
    c.box(4.2, -3.1, 0.40, 5.0, -2.1, 2.05, "glass_cyan", layer=2)
    # Elongated Orange Isle green island + promenade + prow pavilion
    c.box(-4.2, -1.4, 0.0, 3.4, 1.5, 0.36, "stone", layer=1)
    c.box(-3.9, -1.15, 0.36, 2.8, 1.25, 0.56, "grass", layer=1)
    c.box(-3.6, -0.25, 0.56, 2.5, 0.25, 0.62, "plaza", layer=1)
    c.box(2.4, -0.9, 0.0, 3.9, 0.9, 0.48, "plaza", layer=2)
    c.pillars_rect(0.7, -0.7, 2.0, 0.7, 0.56, 1.65, "crimson", r=0.12)
    c.box(0.55, -0.85, 1.62, 2.15, 0.85, 1.74, "gold", layer=2)
    c.pyramid_roof(0.45, -0.95, 1.72, 2.25, 0.95, 2.58, "tile", layer=2)
    c.tree(-3.2, -0.7, 0.56, "forest", h=0.95, r=0.45)
    c.tree(-1.6, 0.8, 0.56, "grass", h=0.88, r=0.42)
    c.tree(-0.4, -0.8, 0.56, "maple_gold", h=0.85, r=0.40)


def _build_banner_yuelu_mountain(c: IsoCanvas, bg: bool):
    # 岳麓山游线横幅：多峰层叠苍翠山脊 + 石阶步道 + 红柱爱晚亭 + 红枫与山顶塔
    if bg:
        c.fill_sky("autumn")
    c.box(-5.2, -4.2, -0.35, 5.2, 4.2, 0.0, "grass", layer=0)
    c.box(-4.6, -3.2, 0.0, 1.8, 2.8, 0.75, "forest", layer=2)
    c.box(-0.8, -3.6, 0.0, 4.6, 2.2, 0.65, "grass", layer=2)
    c.box(-3.6, -2.4, 0.75, -0.2, 1.6, 1.55, "grass", layer=2)
    c.box(-1.8, -3.0, 0.65, 2.8, 0.8, 1.65, "forest", layer=2)
    c.box(-1.1, -2.4, 1.65, 1.5, -0.2, 2.55, "grass", layer=2)
    # Stone trail steps
    c.box(-0.6, 1.6, 0.0, 0.6, 3.2, 0.35, "stone", layer=2)
    # Mid-slope Aiwan Pavilion
    c.pillars_rect(1.0, 0.4, 2.3, 1.6, 0.65, 1.55, "crimson", r=0.12)
    c.box(0.85, 0.25, 1.52, 2.45, 1.75, 1.65, "gold", layer=2)
    c.pyramid_roof(0.75, 0.15, 1.62, 2.55, 1.85, 2.35, "tile", layer=2)
    # Summit tower
    c.box(-0.2, -1.6, 2.55, 0.4, -1.0, 3.55, "white", layer=2)
    c.box(-0.08, -1.48, 3.55, 0.28, -1.12, 4.35, "crimson", layer=2)
    # Autumn maple & pine clusters
    c.tree(-3.3, 1.7, 0.75, "maple", h=1.00, r=0.48)
    c.tree(-2.0, 0.9, 1.55, "maple_gold", h=0.92, r=0.46)
    c.tree(3.0, 1.1, 0.65, "maple", h=0.95, r=0.46)
    c.tree(2.6, -1.8, 0.65, "forest", h=1.05, r=0.50)


def _build_banner_yanghu_wetland(c: IsoCanvas, bg: bool):
    # 洋湖湿地游线横幅：开阔湿地湖面 + 蜿蜒亲水木栈桥 + 芦苇草洲 + 远方白色高塔
    if bg:
        c.fill_sky("clear_blue")
    c.box(-5.4, -4.2, -0.35, 5.4, 4.2, 0.0, "water", layer=0)
    c.box(-5.4, 1.6, -0.30, 5.4, 2.3, 0.03, "water_hi", layer=0)
    # Reed & grass islets
    c.box(-4.4, -3.0, 0.0, 0.8, 0.2, 0.30, "grass", layer=1)
    c.box(-4.0, -2.6, 0.30, -1.4, -0.4, 0.52, "reed", layer=1)
    c.box(1.6, -2.8, 0.0, 4.4, 0.2, 0.34, "reed", layer=1)
    # Winding wooden boardwalk across wetland
    c.box(-4.2, 0.7, 0.0, 0.4, 1.4, 0.34, "wood", layer=2)
    c.box(-0.2, 0.7, 0.0, 0.6, 2.9, 0.34, "wood", layer=2)
    c.box(0.6, 2.0, 0.0, 4.2, 2.7, 0.34, "wood", layer=2)
    # Distant white wetland tower
    c.box(-1.0, -2.2, 0.30, 0.4, -0.8, 2.75, "white", layer=2)
    c.box(-1.2, -2.4, 2.75, 0.6, -0.6, 3.45, "glass_cyan", layer=2)
    c.pyramid_roof(-1.35, -2.55, 3.42, 0.75, -0.45, 4.15, "wood", layer=2)
    c.tree(-3.0, -1.5, 0.52, "forest", h=0.95, r=0.45)
    c.tree(3.0, -1.4, 0.34, "grass", h=0.92, r=0.44)


def _build_banner_houhu_art_park(c: IsoCanvas, bg: bool):
    # 后湖艺术园游线横幅：静谧湖湾 + 临湖现代坡顶艺术院落群 + 弧线湖上步桥 + 垂柳
    if bg:
        c.fill_sky("warm_day")
    c.box(-5.4, -4.2, -0.35, 5.4, 4.2, 0.0, "water", layer=0)
    c.box(-5.4, 2.0, -0.30, 5.4, 2.7, 0.03, "water_hi", layer=0)
    c.box(-5.0, -3.6, 0.0, 5.0, 0.5, 0.35, "grass", layer=1)
    # Lakeside art studios cluster
    c.box(-4.2, -2.6, 0.35, -1.6, 0.0, 1.75, "white", layer=2)
    c.box(-3.8, -0.15, 0.45, -2.0, 0.08, 1.40, "glass_cyan", layer=2)
    c.gable_roof(-4.35, -2.7, 1.72, -1.45, 0.1, 2.55, "slate", axis="x", layer=2)
    c.box(-1.1, -2.9, 0.35, 1.4, -0.4, 2.15, "brick_red", layer=2)
    c.gable_roof(-1.25, -3.0, 2.12, 1.55, -0.3, 2.95, "tile", axis="y", layer=2)
    c.box(1.8, -2.4, 0.35, 4.3, 0.1, 1.65, "cream", layer=2)
    c.gable_roof(1.65, -2.5, 1.62, 4.45, 0.2, 2.38, "slate", axis="x", layer=2)
    # Lake footbridge
    c.box(-2.8, 0.5, 0.0, -2.0, 2.1, 0.35, "wood", layer=2)
    c.box(-2.0, 1.5, 0.0, 2.4, 2.2, 0.48, "wood", layer=2)
    c.box(1.8, 0.5, 0.0, 2.6, 2.1, 0.35, "wood", layer=2)
    c.tree(-4.4, 0.1, 0.35, "grass", h=0.95, r=0.45)
    c.tree(4.2, 0.1, 0.35, "forest", h=0.95, r=0.45)


def _build_banner_hunan_botanical(c: IsoCanvas, bg: bool):
    # 湖南省森林植物园游线横幅：樱花湖畔 + 盛放粉白花树林 + 花海草坪游道 + 观景亭
    if bg:
        c.fill_sky("warm_day")
    c.box(-5.4, -4.2, -0.35, 5.4, 4.2, 0.0, "grass", layer=0)
    c.box(-5.4, 1.0, -0.30, 5.4, 4.2, 0.02, "water", layer=0)
    c.box(-4.2, 2.1, -0.26, 4.2, 2.8, 0.04, "water_hi", layer=0)
    # Winding park promenade
    c.box(-4.8, 0.1, 0.0, 4.8, 0.85, 0.08, "plaza", layer=1)
    # Viewing pavilion
    c.box(-1.5, -1.6, 0.0, 1.5, 0.4, 0.40, "stone", layer=2)
    c.pillars_rect(-1.1, -1.25, 1.1, 0.05, 0.40, 1.48, "crimson", r=0.12)
    c.box(-1.4, -1.45, 1.45, 1.4, 0.25, 1.58, "gold", layer=2)
    c.pyramid_roof(-1.6, -1.65, 1.55, 1.6, 0.45, 2.45, "tile", layer=2)
    # Rich sakura blossom groves
    c.tree(-3.8, -1.8, 0.0, "sakura", h=1.25, r=0.62)
    c.tree(-2.6, -0.6, 0.0, "sakura", h=1.10, r=0.55)
    c.tree(2.7, -0.7, 0.0, "sakura", h=1.12, r=0.56)
    c.tree(3.9, -1.9, 0.0, "sakura", h=1.25, r=0.62)
    c.tree(0.0, -2.8, 0.0, "forest", h=1.28, r=0.60)
    c.tree(-1.8, -2.7, 0.0, "sakura", h=1.15, r=0.55)


def _build_banner_meixi_lake(c: IsoCanvas, bg: bool):
    # 梅溪湖游线横幅：宽阔湖泊 + 朱红中国结步行桥 + 柳堤步道 + 远岸白色艺术中心剪影
    if bg:
        c.fill_sky("sunset")
    c.box(-5.4, -4.2, -0.35, 5.4, 4.2, 0.0, "water", layer=0)
    c.box(-5.4, 2.0, -0.30, 5.4, 2.7, 0.03, "water_hi", layer=0)
    # Far bank platform + white arts center silhouette
    c.box(-4.2, -3.8, 0.0, 4.4, -1.4, 0.36, "plaza", layer=1)
    c.box(-3.2, -3.3, 0.36, -0.4, -1.7, 1.45, "white", layer=2)
    c.box(-2.7, -3.0, 1.45, -0.9, -2.0, 2.15, "white", layer=2)
    c.box(0.6, -3.2, 0.36, 3.2, -1.8, 1.25, "glass_cyan", layer=2)
    c.box(0.4, -3.3, 1.25, 3.4, -1.7, 1.85, "white", layer=2)
    # Vermilion Chinese Knot Bridge spanning foreground lake
    c.box(-4.2, 0.0, 0.0, -2.6, 1.1, 0.65, "vermilion", layer=2)
    c.box(-2.8, -0.2, 0.55, -0.9, 1.2, 1.38, "crimson", layer=2)
    c.box(-1.1, -0.5, 1.25, 1.1, 0.9, 2.02, "vermilion", layer=2)
    c.box(-0.6, 0.6, 0.90, 1.4, 1.7, 1.58, "crimson", layer=2)
    c.box(0.9, 0.0, 0.55, 2.8, 1.2, 1.28, "vermilion", layer=2)
    c.box(2.5, 0.1, 0.0, 4.2, 1.1, 0.65, "vermilion", layer=2)
    c.box(-0.95, -0.45, 2.02, 0.95, -0.15, 2.20, "gold", layer=2)
    c.tree(-3.9, -1.7, 0.36, "grass", h=0.85, r=0.40)
    c.tree(3.9, -1.7, 0.36, "forest", h=0.85, r=0.40)


# ---------------------------------------------------------------------------
# Welcome Cover Panorama (960x540, 16:9, strict 2:1 iso)
# ---------------------------------------------------------------------------

def _build_welcome_cover(c: IsoCanvas, bg: bool):
    if bg:
        c.fill_sky("sunset")
    # Diagonal Xiangjiang river band across full canvas
    c.box(-6.5, -5.0, -0.35, 6.5, 5.0, 0.0, "water", layer=0)
    c.box(-6.5, -1.8, -0.32, 6.5, -1.1, 0.02, "water_hi", layer=0)
    c.box(-6.5, 1.4, -0.32, 6.5, 2.0, 0.02, "water_hi", layer=0)

    # West bank: Yuelu Mountain green ridge + red maple + summit pavilion
    c.box(-6.2, -4.6, 0.0, -2.4, 0.4, 0.85, "forest", layer=2)
    c.box(-5.6, -4.2, 0.85, -3.0, -0.6, 1.75, "grass", layer=2)
    c.box(-4.8, -3.6, 1.75, -3.5, -1.5, 2.45, "forest", layer=2)
    c.pillars_rect(-4.4, -2.9, -3.9, -2.4, 2.45, 2.95, "crimson", r=0.08)
    c.pyramid_roof(-4.55, -3.05, 2.92, -3.75, -2.25, 3.35, "tile", layer=2)
    c.tree(-3.2, -0.4, 0.85, "maple", h=0.80, r=0.40)
    c.tree(-4.9, -0.3, 0.85, "maple_gold", h=0.75, r=0.38)

    # Center: Orange Isle (橘子洲) narrow green island + prow pavilion
    c.box(-1.6, -3.2, 0.0, 0.2, 2.6, 0.32, "stone", layer=1)
    c.box(-1.4, -2.9, 0.32, 0.0, 2.1, 0.52, "grass", layer=1)
    c.pillars_rect(-1.05, 0.6, -0.35, 1.3, 0.52, 1.25, "crimson", r=0.09)
    c.pyramid_roof(-1.20, 0.45, 1.22, -0.20, 1.45, 1.80, "tile", layer=2)
    c.tree(-0.9, -1.8, 0.52, "forest", h=0.85, r=0.40)
    c.tree(-0.6, -0.4, 0.52, "grass", h=0.75, r=0.36)

    # East bank: riverbank plaza + Du Fu Pavilion + IFS Twin Towers skyline
    c.box(1.5, -4.2, 0.0, 6.2, 4.2, 0.45, "plaza", layer=1)
    # Du Fu Pavilion on riverfront
    c.box(1.8, 1.0, 0.45, 3.4, 2.6, 0.90, "stone", layer=2)
    c.pillars_rect(2.0, 1.2, 3.2, 2.4, 0.90, 1.55, "crimson", r=0.10)
    c.box(1.85, 1.05, 1.52, 3.35, 2.55, 1.62, "gold", layer=2)
    c.pyramid_roof(1.80, 1.00, 1.60, 3.40, 2.60, 2.35, "tile", layer=2)
    # IFS Twin Towers behind east bank
    c.box(2.5, -3.4, 0.45, 5.6, -0.6, 1.15, "cream", layer=2)
    c.box(2.8, -3.0, 1.15, 4.1, -1.7, 4.35, "glass_blue", layer=2)
    c.box(3.0, -2.8, 4.35, 3.9, -1.9, 4.75, "gold", layer=2)
    c.box(4.4, -2.2, 1.15, 5.5, -1.1, 3.45, "glass_cyan", layer=2)
    c.box(4.5, -2.1, 3.45, 5.4, -1.2, 3.70, "white", layer=2)


# ---------------------------------------------------------------------------
# Preset Registry (exact match to data/poi-visuals.json & poi-visuals-catalog.mjs)
# ---------------------------------------------------------------------------

CORE_LANDMARKS = [
    {
        "id": "cs-prd-4bedd46839",
        "safeId": safe_id("cs-prd-4bedd46839"),
        "name": "爱晚亭",
        "builder": _build_aiwanting,
        "ox": 96, "oy": 98, "unit_scale": 1.0,
        "check_colors": [PAL["crimson"]["lit"], PAL["tile"]["lit"], PAL["maple"]["top"], PAL["gold"]["top"]],
    },
    {
        "id": "cs-prd-8fd28c3acb",
        "safeId": safe_id("cs-prd-8fd28c3acb"),
        "name": "杜甫江阁",
        "builder": _build_dufujiangge,
        "ox": 96, "oy": 102, "unit_scale": 0.95,
        "check_colors": [PAL["water"]["top"], PAL["crimson"]["lit"], PAL["tile"]["lit"], PAL["gold"]["top"]],
    },
    {
        "id": "photo:ifs-pair",
        "safeId": safe_id("photo:ifs-pair"),
        "name": "国金双塔同框",
        "builder": _build_ifs_pair,
        "ox": 96, "oy": 104, "unit_scale": 0.95,
        "check_colors": [PAL["glass_blue"]["lit"], PAL["cream"]["lit"], PAL["gold"]["top"], PAL["grass"]["top"]],
    },
    {
        "id": "cs-a-2025-0022",
        "safeId": safe_id("cs-a-2025-0022"),
        "name": "长沙天心阁",
        "builder": _build_tianxinge,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["brick_gray"]["lit"], PAL["crimson"]["lit"], PAL["tile"]["lit"], PAL["gold"]["top"]],
    },
    {
        "id": "cs-prd-04272c9c79",
        "safeId": safe_id("cs-prd-04272c9c79"),
        "name": "橘子洲",
        "builder": _build_juzizhou,
        "ox": 96, "oy": 84, "unit_scale": 1.0,
        "check_colors": [PAL["water"]["top"], PAL["grass"]["top"], PAL["tile"]["lit"], PAL["crimson"]["lit"]],
    },
    {
        "id": "cs-prd-65a73941e5",
        "safeId": safe_id("cs-prd-65a73941e5"),
        "name": "橘子洲青年毛泽东艺术雕塑",
        "builder": _build_juzizhou_statue,
        "ox": 96, "oy": 96, "unit_scale": 1.0,
        "check_colors": [PAL["granite"]["lit"], PAL["stone"]["lit"], PAL["grass"]["top"], PAL["forest"]["top"]],
    },
    {
        "id": "cs-prd-4612f9c845",
        "safeId": safe_id("cs-prd-4612f9c845"),
        "name": "岳麓书院",
        "builder": _build_yuelu_academy,
        "ox": 96, "oy": 92, "unit_scale": 1.0,
        "check_colors": [PAL["brick_gray"]["lit"], PAL["tile"]["lit"], PAL["crimson"]["lit"], PAL["maple"]["top"]],
    },
    {
        "id": "cs-prd-7e7dbeef49",
        "safeId": safe_id("cs-prd-7e7dbeef49"),
        "name": "岳麓山",
        "builder": _build_yuelu_mountain,
        "ox": 96, "oy": 98, "unit_scale": 0.95,
        "check_colors": [PAL["forest"]["top"], PAL["grass"]["top"], PAL["maple"]["top"], PAL["white"]["lit"]],
    },
    {
        "id": "cs-a-2025-0023",
        "safeId": safe_id("cs-a-2025-0023"),
        "name": "湖南省博物馆",
        "builder": _build_hunan_museum,
        "ox": 96, "oy": 92, "unit_scale": 1.0,
        "check_colors": [PAL["stone"]["lit"], PAL["cream"]["top"], PAL["glass_blue"]["lit"], PAL["copper"]["top"]],
    },
    {
        "id": "cs-prd-c0042e3c70",
        "safeId": safe_id("cs-prd-c0042e3c70"),
        "name": "梅溪湖国际文化艺术中心",
        "builder": _build_meixihu_arts,
        "ox": 96, "oy": 88, "unit_scale": 1.0,
        "check_colors": [PAL["water"]["top"], PAL["white"]["top"], PAL["glass_cyan"]["lit"], PAL["plaza"]["top"]],
    },
    {
        "id": "cs-prd-70f6972909",
        "safeId": safe_id("cs-prd-70f6972909"),
        "name": "谢子龙影像艺术馆",
        "builder": _build_xiezilong,
        "ox": 96, "oy": 90, "unit_scale": 1.0,
        "check_colors": [PAL["concrete"]["lit"], PAL["white"]["top"], PAL["water"]["top"], PAL["slate"]["lit"]],
    },
    {
        "id": "cs-prd-c348ba0aff",
        "safeId": safe_id("cs-prd-c348ba0aff"),
        "name": "李自健美术馆",
        "builder": _build_lizijian,
        "ox": 96, "oy": 88, "unit_scale": 1.0,
        "check_colors": [PAL["water"]["top"], PAL["stone"]["top"], PAL["cream"]["lit"], PAL["glass_blue"]["lit"]],
    },
    {
        "id": "cs-prd-5e5f29b166",
        "safeId": safe_id("cs-prd-5e5f29b166"),
        "name": "烈士公园",
        "builder": _build_martyrs_park,
        "ox": 96, "oy": 100, "unit_scale": 0.95,
        "check_colors": [PAL["white"]["lit"], PAL["tile"]["lit"], PAL["gold"]["top"], PAL["forest"]["top"]],
    },
    {
        "id": "cs-prd-fccc3ef517",
        "safeId": safe_id("cs-prd-fccc3ef517"),
        "name": "五一广场",
        "builder": _build_wuyi_square,
        "ox": 96, "oy": 88, "unit_scale": 1.0,
        "check_colors": [PAL["road"]["top"], PAL["glass_cyan"]["lit"], PAL["crimson"]["lit"], PAL["glass_blue"]["lit"]],
    },
    {
        "id": "photo:heiwado",
        "safeId": safe_id("photo:heiwado"),
        "name": "平和堂街角",
        "builder": _build_heiwado,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["cream"]["lit"], PAL["glass_blue"]["lit"], PAL["crimson"]["lit"], PAL["gold"]["top"]],
    },
    {
        "id": "cs-prd-70eee17876",
        "safeId": safe_id("cs-prd-70eee17876"),
        "name": "太平街",
        "builder": _build_taiping_street,
        "ox": 96, "oy": 90, "unit_scale": 1.0,
        "check_colors": [PAL["brick_gray"]["lit"], PAL["tile"]["lit"], PAL["crimson"]["lit"], PAL["lantern"]["top"]],
    },
    {
        "id": "cs-prd-713a4d0628",
        "safeId": safe_id("cs-prd-713a4d0628"),
        "name": "坡子街",
        "builder": _build_pozi_street,
        "ox": 96, "oy": 94, "unit_scale": 0.95,
        "check_colors": [PAL["crimson"]["lit"], PAL["gold"]["top"], PAL["tile"]["lit"], PAL["lantern"]["top"]],
    },
    {
        "id": "cs-a-2025-0251",
        "safeId": safe_id("cs-a-2025-0251"),
        "name": "潮宗街文化旅游区",
        "builder": _build_chaozong_street,
        "ox": 96, "oy": 90, "unit_scale": 1.0,
        "check_colors": [PAL["brick_red"]["lit"], PAL["brick_gray"]["lit"], PAL["tile"]["lit"], PAL["stone"]["top"]],
    },
    {
        "id": "cs-a-2025-0014",
        "safeId": safe_id("cs-a-2025-0014"),
        "name": "长沙世界之窗",
        "builder": _build_window_of_world,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["sand"]["lit"], PAL["white"]["lit"], PAL["glass_blue"]["lit"], PAL["crimson"]["lit"]],
    },
    {
        "id": "cs-a-2025-0017",
        "safeId": safe_id("cs-a-2025-0017"),
        "name": "长沙海底世界",
        "builder": _build_underwater_world,
        "ox": 96, "oy": 90, "unit_scale": 1.0,
        "check_colors": [PAL["water"]["top"], PAL["glass_cyan"]["lit"], PAL["white"]["top"], PAL["dolphin"]["lit"]],
    },
    {
        "id": "cs-a-2025-0051",
        "safeId": safe_id("cs-a-2025-0051"),
        "name": "长沙生态动物园",
        "builder": _build_eco_zoo,
        "ox": 96, "oy": 94, "unit_scale": 0.98,
        "check_colors": [PAL["grass"]["top"], PAL["wood"]["lit"], PAL["maple_gold"]["lit"], PAL["stone"]["lit"]],
    },
    {
        "id": "cs-a-2025-0052",
        "safeId": safe_id("cs-a-2025-0052"),
        "name": "湖南省森林植物园",
        "builder": _build_botanical_garden,
        "ox": 96, "oy": 92, "unit_scale": 1.0,
        "check_colors": [PAL["sakura"]["top"], PAL["water"]["top"], PAL["tile"]["lit"], PAL["crimson"]["lit"]],
    },
    {
        "id": "cs-a-2025-0068",
        "safeId": safe_id("cs-a-2025-0068"),
        "name": "长沙市洋湖湿地景区",
        "builder": _build_yanghu_wetland,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["water"]["top"], PAL["wood"]["top"], PAL["white"]["lit"], PAL["reed"]["top"]],
    },
    {
        "id": "cs-a-2025-0120",
        "safeId": safe_id("cs-a-2025-0120"),
        "name": "长沙滨江文化园景区",
        "builder": _build_binjiang_culture,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["water"]["top"], PAL["granite"]["lit"], PAL["stone"]["lit"], PAL["white"]["lit"]],
    },
    {
        "id": "cs-a-2025-0219",
        "safeId": safe_id("cs-a-2025-0219"),
        "name": "浏阳河婚庆文化园",
        "builder": _build_liuyang_wedding,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["white"]["lit"], PAL["water"]["top"], PAL["gold"]["lit"], PAL["grass"]["top"]],
    },
    {
        "id": "cs-a-2025-0231",
        "safeId": safe_id("cs-a-2025-0231"),
        "name": "湖南省科学技术馆",
        "builder": _build_science_museum,
        "ox": 96, "oy": 90, "unit_scale": 1.0,
        "check_colors": [PAL["white"]["lit"], PAL["glass_cyan"]["lit"], PAL["concrete"]["lit"], PAL["glass_blue"]["lit"]],
    },
    {
        "id": "cs-a-2025-0232",
        "safeId": safe_id("cs-a-2025-0232"),
        "name": "长沙渔人码头旅游景区",
        "builder": _build_fishermans_wharf,
        "ox": 96, "oy": 98, "unit_scale": 0.95,
        "check_colors": [PAL["water"]["top"], PAL["brick_red"]["lit"], PAL["wood"]["top"], PAL["tile"]["lit"]],
    },
    {
        "id": "cs-a-2025-0233",
        "safeId": safe_id("cs-a-2025-0233"),
        "name": "湖南雨花非遗馆",
        "builder": _build_yuhua_ich,
        "ox": 96, "oy": 94, "unit_scale": 0.98,
        "check_colors": [PAL["crimson"]["lit"], PAL["cream"]["lit"], PAL["tile"]["lit"], PAL["gold"]["top"]],
    },
    {
        "id": "cs-prd-2771a121b4",
        "safeId": safe_id("cs-prd-2771a121b4"),
        "name": "梅溪湖",
        "builder": _build_meixi_lake,
        "ox": 96, "oy": 86, "unit_scale": 1.0,
        "check_colors": [PAL["water"]["top"], PAL["vermilion"]["lit"], PAL["crimson"]["lit"], PAL["grass"]["top"]],
    },
    {
        "id": "cs-prd-3377ea4fb8",
        "safeId": safe_id("cs-prd-3377ea4fb8"),
        "name": "后湖",
        "builder": _build_houhu,
        "ox": 96, "oy": 90, "unit_scale": 1.0,
        "check_colors": [PAL["water"]["top"], PAL["white"]["lit"], PAL["brick_red"]["lit"], PAL["wood"]["top"]],
    },
    {
        "id": "cs-prd-738ac9ea06",
        "safeId": safe_id("cs-prd-738ac9ea06"),
        "name": "都正街",
        "builder": _build_duzheng_street,
        "ox": 96, "oy": 92, "unit_scale": 1.0,
        "check_colors": [PAL["white"]["lit"], PAL["tile"]["lit"], PAL["crimson"]["lit"], PAL["stone"]["top"]],
    },
    {
        "id": "cs-prd-7b295601e3",
        "safeId": safe_id("cs-prd-7b295601e3"),
        "name": "麓山寺",
        "builder": _build_lushan_temple,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["crimson"]["lit"], PAL["tile"]["lit"], PAL["forest"]["top"], PAL["gold"]["top"]],
    },
    {
        "id": "cs-prd-884c9c0cc8",
        "safeId": safe_id("cs-prd-884c9c0cc8"),
        "name": "西文庙坪",
        "builder": _build_xiwenmiaoping,
        "ox": 96, "oy": 92, "unit_scale": 1.0,
        "check_colors": [PAL["brick_gray"]["lit"], PAL["stone"]["lit"], PAL["tile"]["lit"], PAL["granite"]["top"]],
    },
    {
        "id": "cs-prd-94383b3f5e",
        "safeId": safe_id("cs-prd-94383b3f5e"),
        "name": "贾谊故居",
        "builder": _build_jiayi_residence,
        "ox": 96, "oy": 90, "unit_scale": 1.0,
        "check_colors": [PAL["brick_gray"]["lit"], PAL["cream"]["lit"], PAL["tile"]["lit"], PAL["crimson"]["lit"]],
    },
    {
        "id": "cs-prd-bfcf83fa87",
        "safeId": safe_id("cs-prd-bfcf83fa87"),
        "name": "长沙简牍博物馆",
        "builder": _build_bamboo_slips_museum,
        "ox": 96, "oy": 92, "unit_scale": 1.0,
        "check_colors": [PAL["wood"]["lit"], PAL["cream"]["lit"], PAL["granite"]["lit"], PAL["glass_blue"]["lit"]],
    },
    {
        "id": "cs-prd-d54d76d804",
        "safeId": safe_id("cs-prd-d54d76d804"),
        "name": "云麓宫",
        "builder": _build_yunlu_palace,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["crimson"]["lit"], PAL["tile"]["lit"], PAL["stone"]["lit"], PAL["forest"]["top"]],
    },
    {
        "id": "cs-prd-e4f8ac08be",
        "safeId": safe_id("cs-prd-e4f8ac08be"),
        "name": "天心阁古城墙",
        "builder": _build_tianxin_wall,
        "ox": 96, "oy": 96, "unit_scale": 0.95,
        "check_colors": [PAL["brick_gray"]["lit"], PAL["granite"]["lit"], PAL["crimson"]["lit"], PAL["tile"]["lit"]],
    },
    {
        "id": "cs-prd-ea5ea0dc05",
        "safeId": safe_id("cs-prd-ea5ea0dc05"),
        "name": "开福寺",
        "builder": _build_kaifu_temple,
        "ox": 96, "oy": 98, "unit_scale": 0.95,
        "check_colors": [PAL["vermilion"]["lit"], PAL["tile"]["lit"], PAL["gold"]["top"], PAL["crimson"]["lit"]],
    },
    {
        "id": "cs-prd-fdf01f852b",
        "safeId": safe_id("cs-prd-fdf01f852b"),
        "name": "隆平水稻博物馆",
        "builder": _build_longping_rice_museum,
        "ox": 96, "oy": 90, "unit_scale": 1.0,
        "check_colors": [PAL["sand"]["lit"], PAL["rice_gold"]["top"], PAL["water"]["top"], PAL["glass_cyan"]["lit"]],
    },
]

WELCOME_PRESET = {
    "id": "welcome-cover",
    "safeId": "welcome-cover",
    "name": "星城长沙全景",
    "builder": _build_welcome_cover,
    "ox": 120, "oy": 98, "unit_scale": 0.92,
    "check_colors": [PAL["water"]["top"], PAL["grass"]["top"], PAL["glass_blue"]["lit"], PAL["crimson"]["lit"], PAL["maple"]["top"]],
}

ROUTE_BANNERS = [
    {
        "id": "orange-isle",
        "safeId": safe_id("orange-isle"),
        "name": "橘子洲",
        "builder": _build_banner_orange_isle,
        "ox": 96, "oy": 86, "unit_scale": 0.88,
        "check_colors": [PAL["water"]["top"], PAL["grass"]["top"], PAL["crimson"]["lit"], PAL["tile"]["lit"]],
    },
    {
        "id": "yuelu-mountain",
        "safeId": safe_id("yuelu-mountain"),
        "name": "岳麓山",
        "builder": _build_banner_yuelu_mountain,
        "ox": 96, "oy": 94, "unit_scale": 0.88,
        "check_colors": [PAL["forest"]["top"], PAL["grass"]["top"], PAL["maple"]["top"], PAL["crimson"]["lit"]],
    },
    {
        "id": "yanghu-wetland",
        "safeId": safe_id("yanghu-wetland"),
        "name": "洋湖湿地",
        "builder": _build_banner_yanghu_wetland,
        "ox": 96, "oy": 94, "unit_scale": 0.88,
        "check_colors": [PAL["water"]["top"], PAL["wood"]["top"], PAL["white"]["lit"], PAL["reed"]["top"]],
    },
    {
        "id": "houhu-art-park",
        "safeId": safe_id("houhu-art-park"),
        "name": "后湖艺术园",
        "builder": _build_banner_houhu_art_park,
        "ox": 96, "oy": 90, "unit_scale": 0.88,
        "check_colors": [PAL["water"]["top"], PAL["white"]["lit"], PAL["brick_red"]["lit"], PAL["wood"]["top"]],
    },
    {
        "id": "hunan-botanical",
        "safeId": safe_id("hunan-botanical"),
        "name": "湖南省森林植物园",
        "builder": _build_banner_hunan_botanical,
        "ox": 96, "oy": 90, "unit_scale": 0.88,
        "check_colors": [PAL["sakura"]["top"], PAL["water"]["top"], PAL["grass"]["top"], PAL["tile"]["lit"]],
    },
    {
        "id": "meixi-lake",
        "safeId": safe_id("meixi-lake"),
        "name": "梅溪湖",
        "builder": _build_banner_meixi_lake,
        "ox": 96, "oy": 88, "unit_scale": 0.88,
        "check_colors": [PAL["water"]["top"], PAL["vermilion"]["lit"], PAL["white"]["lit"], PAL["crimson"]["lit"]],
    },
]


# ---------------------------------------------------------------------------
# Rendering, Silhouette & Self-Check
# ---------------------------------------------------------------------------

def render_draft(preset: dict, base_size=DRAFT_BASE_SIZE, scale=DRAFT_SCALE) -> Image.Image:
    canvas = IsoCanvas(
        base_size[0],
        base_size[1],
        ox=preset["ox"],
        oy=preset["oy"],
        unit_scale=preset.get("unit_scale", 1.0),
        transparent=False,
    )
    preset["builder"](canvas, bg=True)
    base_img = canvas.render()
    return base_img.resize((base_size[0] * scale, base_size[1] * scale), Image.Resampling.NEAREST)


def render_silhouette(preset: dict) -> tuple[Image.Image, bytes]:
    canvas = IsoCanvas(
        DRAFT_BASE_SIZE[0],
        DRAFT_BASE_SIZE[1],
        ox=preset["ox"],
        oy=preset["oy"],
        unit_scale=preset.get("unit_scale", 1.0),
        transparent=True,
    )
    preset["builder"](canvas, bg=False)
    rgba = canvas.render()
    alpha = rgba.getchannel("A")
    bbox = alpha.getbbox()
    if not bbox:
        raise ValueError(f"剪影为空：{preset['id']}")
    cropped = rgba.crop(bbox)
    # Fit inside 112x112 with crisp NEAREST scaling
    max_side = 112
    scale = min(max_side / cropped.width, max_side / cropped.height)
    new_w = max(1, int(round(cropped.width * scale)))
    new_h = max(1, int(round(cropped.height * scale)))
    resized = cropped.resize((new_w, new_h), Image.Resampling.NEAREST)

    out = Image.new("RGBA", SILHOUETTE_SIZE, (0, 0, 0, 0))
    ox = (SILHOUETTE_SIZE[0] - new_w) // 2
    oy = (SILHOUETTE_SIZE[1] - new_h) // 2
    out.alpha_composite(resized, (ox, oy))

    # Recolor opaque pixels: deep slate-blue fill + 1px light blue-gray contour highlight
    px = out.load()
    w, h = out.size
    mask = [[px[x, y][3] >= 128 for x in range(w)] for y in range(h)]
    result = Image.new("RGBA", SILHOUETTE_SIZE, (0, 0, 0, 0))
    rpx = result.load()
    for y in range(h):
        for x in range(w):
            if not mask[y][x]:
                continue
            is_edge = (
                x == 0 or y == 0 or x == w - 1 or y == h - 1
                or not mask[y - 1][x] or not mask[y + 1][x]
                or not mask[y][x - 1] or not mask[y][x + 1]
            )
            rpx[x, y] = SILHOUETTE_EDGE if is_edge else SILHOUETTE_FILL

    buf = io.BytesIO()
    result.save(buf, format="WEBP", lossless=True, method=6)
    data = buf.getvalue()
    if len(data) > SILHOUETTE_LIMIT:
        raise ValueError(f"剪影 {preset['safeId']}.webp 体积 {len(data)} bytes 超过 {SILHOUETTE_LIMIT} bytes 上限")
    return result, data


def _sky_band_colors():
    colors = set()
    for top_c, bot_c in SKY_THEMES.values():
        for band in range(6):
            tb = band / 6.0
            colors.add((
                int(top_c[0] + (bot_c[0] - top_c[0]) * tb),
                int(top_c[1] + (bot_c[1] - top_c[1]) * tb),
                int(top_c[2] + (bot_c[2] - top_c[2]) * tb),
            ))
    return colors


ALL_SKY_COLORS = _sky_band_colors()


def self_check(image: Image.Image, preset: dict, expected_size: tuple[int, int]) -> dict:
    if image.size != expected_size:
        raise AssertionError(f"{preset['safeId']}: 期望尺寸 {expected_size}，实际 {image.size}")
    rgb = image.convert("RGB")
    colors = rgb.getcolors(maxcolors=expected_size[0] * expected_size[1])
    if not colors:
        raise AssertionError(f"{preset['safeId']}: 无法统计颜色分布")
    color_counts = {color: count for count, color in colors}
    total_pixels = expected_size[0] * expected_size[1]
    sky_pixels = sum(count for color, count in color_counts.items() if color in ALL_SKY_COLORS)
    coverage = 1.0 - (sky_pixels / total_pixels)
    if not (0.20 <= coverage <= 0.96):
        raise AssertionError(f"{preset['safeId']}: 非空前景覆盖率异常 ({coverage:.3f})")

    missing = []
    for req_color in preset.get("check_colors", []):
        if color_counts.get(req_color, 0) < 16:
            missing.append(req_color)
    if missing:
        raise AssertionError(f"{preset['safeId']}: 关键特征色缺失或像素不足：{missing}")
    return {"id": preset["id"], "safeId": preset["safeId"], "size": expected_size, "coverage": round(coverage, 4)}


def atomic_write(file: Path, content: bytes):
    file = Path(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=file.name + ".", suffix=".tmp", dir=file.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(content)
        os.replace(temporary, file)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def atomic_write_json(file: Path, payload: dict):
    content = (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    atomic_write(file, content)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def generate_drafts(drafts_dir: Path) -> list[dict]:
    drafts_dir = Path(drafts_dir)
    drafts_dir.mkdir(parents=True, exist_ok=True)
    banners_dir = drafts_dir / "banners"
    banners_dir.mkdir(parents=True, exist_ok=True)
    reports = []
    for preset in CORE_LANDMARKS:
        img = render_draft(preset, DRAFT_BASE_SIZE, DRAFT_SCALE)
        report = self_check(img, preset, DRAFT_FINAL_SIZE)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        atomic_write(drafts_dir / f"{preset['safeId']}.png", buf.getvalue())
        reports.append(report)

    welcome_img = render_draft(WELCOME_PRESET, WELCOME_BASE_SIZE, WELCOME_SCALE)
    welcome_report = self_check(welcome_img, WELCOME_PRESET, WELCOME_FINAL_SIZE)
    buf = io.BytesIO()
    welcome_img.save(buf, format="PNG")
    atomic_write(drafts_dir / "welcome-cover.png", buf.getvalue())
    reports.append(welcome_report)

    for preset in ROUTE_BANNERS:
        img = render_draft(preset, DRAFT_BASE_SIZE, DRAFT_SCALE)
        report = self_check(img, preset, DRAFT_FINAL_SIZE)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        atomic_write(banners_dir / f"{preset['safeId']}.png", buf.getvalue())
        reports.append(report)
    return reports


def generate_silhouettes(silhouettes_dir: Path, manifest_file: Path) -> list[dict]:
    silhouettes_dir = Path(silhouettes_dir)
    silhouettes_dir.mkdir(parents=True, exist_ok=True)
    records = []
    for preset in CORE_LANDMARKS:
        img, data = render_silhouette(preset)
        assert img.size == SILHOUETTE_SIZE and img.mode == "RGBA"
        out_file = silhouettes_dir / f"{preset['safeId']}.webp"
        atomic_write(out_file, data)
        records.append({
            "id": preset["id"],
            "name": preset["name"],
            "path": f"assets/ui/silhouettes/{preset['safeId']}.webp",
            "width": SILHOUETTE_SIZE[0],
            "height": SILHOUETTE_SIZE[1],
            "bytes": len(data),
            "sha256": sha256_hex(data),
        })

    manifest_file = Path(manifest_file)
    if manifest_file.is_file():
        manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    else:
        manifest = {
            "schemaVersion": 1,
            "contentScope": "expressive-visual-only",
            "factualSource": "pois.json+PHOTO_LOOKOUTS",
            "aliases": {},
            "postcards": [],
            "stamps": [],
        }
    manifest["silhouettes"] = records
    atomic_write_json(manifest_file, manifest)
    return records


def verify_outputs(drafts_dir: Path, silhouettes_dir: Path, manifest_file: Path, check_silhouettes: bool = False) -> dict:
    drafts_dir = Path(drafts_dir)
    verified_drafts = 0
    for preset in CORE_LANDMARKS:
        path = drafts_dir / f"{preset['safeId']}.png"
        if not path.is_file():
            raise FileNotFoundError(f"缺少地标底稿：{path}")
        with Image.open(path) as img:
            self_check(img, preset, DRAFT_FINAL_SIZE)
        verified_drafts += 1

    welcome_path = drafts_dir / "welcome-cover.png"
    if not welcome_path.is_file():
        raise FileNotFoundError(f"缺少欢迎封面底稿：{welcome_path}")
    with Image.open(welcome_path) as img:
        self_check(img, WELCOME_PRESET, WELCOME_FINAL_SIZE)
    verified_drafts += 1

    banners_dir = drafts_dir / "banners"
    for preset in ROUTE_BANNERS:
        b_path = banners_dir / f"{preset['safeId']}.png"
        if not b_path.is_file():
            raise FileNotFoundError(f"缺少游线横幅底稿：{b_path}")
        with Image.open(b_path) as img:
            self_check(img, preset, DRAFT_FINAL_SIZE)
        verified_drafts += 1

    verified_silhouettes = 0
    if check_silhouettes:
        manifest = json.loads(Path(manifest_file).read_text(encoding="utf-8"))
        entries = manifest.get("silhouettes", [])
        if len(entries) != len(CORE_LANDMARKS):
            raise AssertionError(f"manifest silhouettes 数量应为 {len(CORE_LANDMARKS)}，实际 {len(entries)}")
        for entry in entries:
            s_path = Path(silhouettes_dir) / Path(entry["path"]).name
            if not s_path.is_file():
                raise FileNotFoundError(f"缺少剪影文件：{s_path}")
            raw = s_path.read_bytes()
            if len(raw) > SILHOUETTE_LIMIT:
                raise AssertionError(f"剪影超限：{s_path} ({len(raw)} bytes)")
            if entry["bytes"] != len(raw) or entry["sha256"] != sha256_hex(raw):
                raise AssertionError(f"剪影元数据不匹配：{entry['id']}")
            with Image.open(s_path) as img:
                if img.format != "WEBP" or img.size != SILHOUETTE_SIZE:
                    raise AssertionError(f"剪影格式或尺寸错误：{s_path}")
            verified_silhouettes += 1

    return {"drafts": verified_drafts, "silhouettes": verified_silhouettes}


def dump_ids_payload() -> list[dict]:
    return [{"id": p["id"], "safeId": p["safeId"], "name": p["name"]} for p in CORE_LANDMARKS]


def dump_banners_payload() -> list[dict]:
    return [{"id": p["id"], "safeId": p["safeId"], "name": p["name"]} for p in ROUTE_BANNERS]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--drafts-only", action="store_true", help="生成 39 地标 + 1 封面 + 6 横幅底稿并执行 self_check")
    parser.add_argument("--silhouettes", action="store_true", help="额外生成 39 张 128x128 剪影并原子合入 poi-visuals.json")
    parser.add_argument("--verify", action="store_true", help="校验磁盘产物与 self_check")
    parser.add_argument("--dump-ids", action="store_true", help="输出 39 朱印地标 JSON 列表")
    parser.add_argument("--dump-banners", action="store_true", help="输出 6 条游线横幅 JSON 列表")
    parser.add_argument("--drafts-dir", default=str(DEFAULT_DRAFTS_DIR))
    parser.add_argument("--silhouettes-dir", default=str(DEFAULT_SILHOUETTES_DIR))
    parser.add_argument("--manifest-file", default=str(DEFAULT_MANIFEST_FILE))
    args = parser.parse_args()

    if not any((args.drafts_only, args.silhouettes, args.verify, args.dump_ids, args.dump_banners)):
        parser.error("必须至少指定 --drafts-only、--silhouettes、--verify、--dump-ids 或 --dump-banners 之一")

    if args.dump_ids:
        print(json.dumps(dump_ids_payload(), ensure_ascii=False, indent=2))
        return

    if args.dump_banners:
        print(json.dumps(dump_banners_payload(), ensure_ascii=False, indent=2))
        return

    drafts_dir = Path(args.drafts_dir)
    silhouettes_dir = Path(args.silhouettes_dir)
    manifest_file = Path(args.manifest_file)

    if args.drafts_only:
        reports = generate_drafts(drafts_dir)
        print(
            f"pixel-iso drafts 完成：{len(reports)} 张底稿"
            f"（{len(CORE_LANDMARKS)} 地标 768x512 + 1 欢迎封面 960x540 + {len(ROUTE_BANNERS)} 游线横幅 768x512）"
            f"全部通过 self_check -> {drafts_dir}"
        )

    if args.silhouettes:
        records = generate_silhouettes(silhouettes_dir, manifest_file)
        print(f"pixel-iso silhouettes 完成：{len(records)} 张 128x128 无损 WebP 剪影已写出并原子合并至 {manifest_file}")

    if args.verify:
        summary = verify_outputs(drafts_dir, silhouettes_dir, manifest_file, check_silhouettes=args.silhouettes)
        print(f"pixel-iso verify 通过：drafts={summary['drafts']}, silhouettes={summary['silhouettes']}")


if __name__ == "__main__":
    main()
