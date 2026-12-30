#!/usr/bin/env python3
"""Pack-3 texture post-processing. Standard library + Pillow only."""

import argparse
import colorsys
import hashlib
import json
import math
import os
import statistics
import sys
import tempfile
from collections import Counter
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    if _stream is not None and hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageStat

ROOT = Path(__file__).resolve().parent.parent
CATALOG_FILE = ROOT / "scripts" / "lib" / "texture-catalog.json"
CACHE_DIR = ROOT / ".openai-cache" / "textures"
ATLAS = {"columns": 8, "tileSize": 68, "padding": 2, "innerSize": 64}
ROLE_NAMES = ("wall", "glass", "frame", "roof")
ROLE_COLOURS = ((211, 199, 174), (67, 145, 172), (64, 70, 75), (104, 139, 105))
# Top-down PNG coordinates (y=0 at roof/signboard top, y=63 at plinth bottom), flipped from building-assets.mjs bottom-up rects.
OPENINGS = {
    "unknown": {"frame": [12, 11, 52, 49], "pane": [15, 15, 49, 45]},
    "residential": {"frame": [12, 11, 52, 49], "pane": [15, 15, 49, 45]},
    "house": {"frame": [19, 13, 46, 43], "pane": [19, 13, 46, 43]},
    "commercial": {
        "frame": [7, 14, 57, 45],
        "pane": [7, 14, 57, 45],
        "zones": {"ground": {"frame": [5, 21, 59, 58], "pane": [6, 22, 58, 56]}},
    },
    "office": {
        "frame": [0, 0, 64, 64],
        "pane": [3, 0, 64, 60],
        "zones": {"ground": {"pane": [4, 0, 64, 55]}},
    },
    "civic": {"frame": [18, 10, 47, 49], "pane": [18, 10, 47, 49]},
    "industrial": {"frame": [5, 8, 60, 22], "pane": [5, 8, 60, 22]},
}


def _flat_pixels(image):
    return image.get_flattened_data() if hasattr(image, "get_flattened_data") else image.getdata()


def load_catalog():
    with CATALOG_FILE.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def safe_name(value):
    return "".join(char if char.isascii() and (char.isalnum() or char in "._-") else "-" for char in value)


def atomic_json(file, value):
    file = Path(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=file.name + ".", suffix=".tmp", dir=file.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.replace(temporary, file)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def atomic_image(file, image):
    file = Path(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=file.name + ".", suffix=".png", dir=file.parent)
    os.close(fd)
    try:
        image.save(temporary, format="PNG")
        os.replace(temporary, file)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def center_stable_crop(image):
    """Discard a conservative 2.5% incidental canvas rim, then crop 1:1."""
    image = image.convert("RGB")
    width, height = image.size
    trim = max(1, round(min(width, height) * 0.025))
    if width > trim * 2 + 16 and height > trim * 2 + 16:
        image = image.crop((trim, trim, width - trim, height - trim))
    width, height = image.size
    side = min(width, height)
    left = (width - side) // 2
    top = (height - side) // 2
    return image.crop((left, top, left + side, top + side))


def _edge_difference(first, second):
    return sum(ImageStat.Stat(ImageChops.difference(first, second)).mean) / (3 * 255)


def seam_scores(image):
    """Normalized opposite-edge discontinuity; H compares left/right."""
    image = image.convert("RGB")
    width, height = image.size
    horizontal = _edge_difference(image.crop((0, 0, 1, height)), image.crop((width - 1, 0, width, height)))
    vertical = _edge_difference(image.crop((0, 0, width, 1)), image.crop((0, height - 1, width, height)))
    return {"seamScoreH": round(horizontal, 6), "seamScoreV": round(vertical, 6)}


def _cross_feather_mask(width, height, horizontal=True, vertical=True, feather=0.09):
    masks = []
    if horizontal:
        line = Image.new("L", (width, 1))
        center = width / 2
        radius = max(2, width * feather)
        line.putdata([round(255 * max(0, 1 - abs(x - center) / radius)) for x in range(width)])
        masks.append(line.resize((width, height)))
    if vertical:
        line = Image.new("L", (1, height))
        center = height / 2
        radius = max(2, height * feather)
        line.putdata([round(255 * max(0, 1 - abs(y - center) / radius)) for y in range(height)])
        masks.append(line.resize((width, height)))
    return ImageChops.lighter(masks[0], masks[1]) if len(masks) == 2 else masks[0]


def repair_seams(image, facade=False):
    scores = seam_scores(image)
    width, height = image.size
    needs_h = scores["seamScoreH"] > 0.045
    needs_v = scores["seamScoreV"] > 0.045 and not facade
    if not needs_h and not needs_v:
        return image, scores, False
    shifted = ImageChops.offset(image, width // 2 if needs_h else 0, height // 2 if needs_v else 0)
    mask = _cross_feather_mask(width, height, needs_h, needs_v)
    repaired = Image.composite(image, shifted, mask)
    return repaired, seam_scores(repaired), True


def align_night_grid(image):
    """Gently reinforce the locked 4x8 window frame lines at 128px."""
    if image.size != (128, 128):
        raise ValueError("grid-4x8 surfaces must be 128x128")
    result = image.copy()
    pixels = result.load()
    for y in range(128):
        for x in range(128):
            if y % 32 in (0, 1, 30, 31) or x % 16 == 0:
                original = pixels[x, y]
                target = (190, 201, 198)
                pixels[x, y] = tuple(round(a * 0.76 + b * 0.24) for a, b in zip(original, target))
    return result


def calibrate_grayscale(image, target):
    gray = image.convert("L")
    mean = ImageStat.Stat(gray).mean[0]
    scale = max(0.9, min(1.1, target / max(mean, 1)))
    lookup = [max(125, min(250, round((value - mean) * scale + target))) for value in range(256)]
    return gray.point(lookup).convert("RGB")


def calibrate_low_saturation(image, target):
    source = image.convert("RGB")
    mean = sum(ImageStat.Stat(source).mean) / 3
    output = []
    for red, green, blue in _flat_pixels(source):
        pixel_mean = (red + green + blue) / 3
        spread = max(red, green, blue) - min(red, green, blue)
        chroma_scale = min(1, 12 / spread) if spread else 1
        base = target + (pixel_mean - mean) * 0.92
        values = [base + (channel - pixel_mean) * chroma_scale for channel in (red, green, blue)]
        output.append(tuple(max(0, min(255, round(value))) for value in values))
    result = Image.new("RGB", source.size)
    result.putdata(output)
    return result


def calibrate_pastel(image, target):
    mean = sum(ImageStat.Stat(image).mean) / 3
    delta = max(-24, min(24, target - mean))
    return image.point(lambda value: max(0, min(255, round(value + delta))))


def honest_yard(image):
    output = []
    for red, green, blue in _flat_pixels(image.convert("RGB")):
        if green > red + 10 and green > blue + 10:
            neutral = (153, 149, 142)
            output.append(tuple(round(channel * 0.25 + base * 0.75) for channel, base in zip((red, green, blue), neutral)))
        else:
            output.append((red, green, blue))
    result = Image.new("RGB", image.size)
    result.putdata(output)
    return result


def quantize_controlled(image):
    return image.quantize(colors=40, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).convert("RGB")


def _inside(rect, x, y):
    return bool(rect and rect[0] <= x < rect[2] and rect[1] <= y < rect[3])


def _opening_for(slot):
    definition = OPENINGS.get(slot.get("baseFamily", slot.get("family")))
    if not definition:
        return None
    zone_name = ("ground", "upper", "roof")[slot["zone"]]
    return {**definition, **definition.get("zones", {}).get(zone_name, {})}


def classify_facade_roles(image, slot):
    """Return a 64x64 L mask whose values are strictly 0,1,2,3."""
    if image.size != (64, 64):
        raise ValueError("facade role classification requires a 64x64 image")
    if slot["zone"] == 2:
        return Image.new("L", (64, 64), 3)
    source = image.convert("RGB")
    pixels = source.load()
    base_family = slot.get("baseFamily", slot.get("family"))
    # Compute outer-margin wall baseline so real glass/frame contrast separates cleanly from wall masonry.
    border_samples = []
    for x in range(64):
        border_samples.append(pixels[x, 2])
        border_samples.append(pixels[x, 61])
    for y in range(64):
        border_samples.append(pixels[2, y])
        border_samples.append(pixels[61, y])
    wall_luma = statistics.median((r * 0.299 + g * 0.587 + b * 0.114) / 255 for r, g, b in border_samples)
    roles = [[0 for _ in range(64)] for _ in range(64)]
    glass_points = set()
    is_shop_ground = base_family == "commercial" and slot["zone"] == 0
    for y in range(64):
        for x in range(64):
            red, green, blue = pixels[x, y]
            hue, saturation, value = colorsys.rgb_to_hsv(red / 255, green / 255, blue / 255)
            luma = (red * 0.299 + green * 0.587 + blue * 0.114) / 255
            in_margin = x < 3 or x >= 61 or y < 3 or y >= 61
            cool_glass = (0.44 <= hue <= 0.69) and (saturation >= 0.11) and (value <= 0.88) and (blue >= red + 6)
            dark_glass = (value <= 0.44) and (not in_margin) and (luma <= wall_luma - 0.18)
            warm_shop_window = (
                is_shop_ground and 22 <= y <= 57 and 4 <= x <= 59
                and (cool_glass or (value <= 0.72 and luma <= wall_luma - 0.12) or (saturation >= 0.20 and 0.04 <= hue <= 0.16 and value >= 0.42))
            )
            if (not in_margin or base_family == "office") and (cool_glass or dark_glass or warm_shop_window):
                roles[y][x] = 1
                glass_points.add((x, y))
    # Fallback to spatial opening prior only if image had almost zero detected glass (<2%) on non-shelter tiles.
    if len(glass_points) < 80 and base_family != "shelter":
        opening = _opening_for(slot)
        pane = opening.get("pane") if opening else None
        if pane:
            for y in range(pane[1], pane[3]):
                for x in range(pane[0], pane[2]):
                    red, green, blue = pixels[x, y]
                    luma = (red * 0.299 + green * 0.587 + blue * 0.114) / 255
                    if luma < wall_luma - 0.06 or blue > red + 4:
                        roles[y][x] = 1
                        glass_points.add((x, y))
    # One-pixel external frame dilation around glass + dark thin structural lines touching glass.
    for x, y in sorted(glass_points):
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                xx, yy = x + dx, y + dy
                if 0 <= xx < 64 and 0 <= yy < 64 and roles[yy][xx] == 0:
                    roles[yy][xx] = 2
    # Remove isolated 3x3 role speckles without changing the value domain.
    smoothed = [row[:] for row in roles]
    for y in range(1, 63):
        for x in range(1, 63):
            counts = Counter(roles[yy][xx] for yy in range(y - 1, y + 2) for xx in range(x - 1, x + 2))
            role, count = counts.most_common(1)[0]
            if role != roles[y][x] and count >= 6 and counts[roles[y][x]] == 1:
                smoothed[y][x] = role
    mask = Image.new("L", (64, 64))
    mask.putdata([value for row in smoothed for value in row])
    return mask


def role_statistics(image, mask):
    groups = [[] for _ in ROLE_NAMES]
    for colour, role in zip(_flat_pixels(image.convert("RGB")), _flat_pixels(mask)):
        groups[role].append(colour)
    references = []
    coverage = {}
    for index, colours in enumerate(groups):
        coverage[ROLE_NAMES[index]] = round(len(colours) / (64 * 64), 6)
        if not colours:
            references.append(None)
            continue
        mode = Counter(colours).most_common(1)[0][0]
        median = [round(statistics.median(colour[channel] for colour in colours)) for channel in range(3)]
        references.append({"mode": list(mode), "median": median, "count": len(colours)})
    return references, coverage


def _stable_hash(*parts):
    digest = hashlib.sha256("\x1f".join(str(part) for part in parts).encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


def _night_style(slot):
    if slot.get("nightStyle"):
        return slot["nightStyle"]
    family = slot.get("baseFamily", slot.get("family", "unknown"))
    if family == "commercial" and (slot.get("heightBand") == "low" or "historic" in slot.get("family", "")):
        return "historic"
    return family


DEFAULT_NIGHT_PALETTES = {
    "residential": ((255, 196, 105), (238, 177, 91), (190, 216, 235)),
    "house": ((230, 166, 88), (190, 126, 68), (208, 145, 78)),
    "office": ((190, 220, 240), (225, 232, 222), (255, 204, 125)),
    "commercial": ((255, 177, 75), (255, 206, 125), (236, 112, 74)),
    "historic": ((174, 108, 58), (198, 133, 73), (157, 72, 43)),
    "civic": ((220, 167, 94), (189, 151, 100), (204, 183, 139)),
    "industrial": ((220, 167, 94), (183, 198, 199), (235, 190, 117)),
    "unknown": ((235, 179, 96), (187, 205, 217), (214, 157, 87)),
    "shelter": ((190, 139, 78),),
}


def bake_emissive(slot, mask, night_palettes=None):
    """Bake deterministic window/fascia light; wall, frames and roofs remain #000000."""
    if mask.size != (64, 64):
        raise ValueError("emissive baking requires a 64x64 role mask")
    style = _night_style(slot)
    palette = (night_palettes or {}).get(style) or DEFAULT_NIGHT_PALETTES.get(style, DEFAULT_NIGHT_PALETTES["unknown"])
    occupancy = 0.45 + (_stable_hash(slot["slotKey"], "occupancy") % 21) / 100
    output = Image.new("RGB", (64, 64), (0, 0, 0))
    source = mask.load()
    pixels = output.load()
    for y in range(64):
        for x in range(64):
            role = source[x, y]
            colour = None
            if role == 1:
                lit = True
                if style in ("residential", "office", "unknown", "civic", "industrial") and slot["zone"] != 0:
                    cell_hash = _stable_hash(slot["slotKey"], x // 4, y // 4)
                    lit = (cell_hash % 10_000) < round(occupancy * 10_000)
                if lit:
                    colour = palette[_stable_hash(slot["slotKey"], x // 4, y // 4, "colour") % len(palette)]
                    if style == "historic" and _stable_hash(slot["slotKey"], x // 8, y // 8, "lantern") % 9 == 0:
                        colour = (164, 58, 38)
            elif role == 0 and slot["zone"] == 0 and style in ("commercial", "historic") and 4 <= y < 18 and 4 <= x < 60:
                # The authored ground-floor prior reserves this band for a blank fascia/lightbox.
                base = palette[_stable_hash(slot["slotKey"], x // 8, "fascia") % len(palette)]
                scale = 0.62 if style == "commercial" else 0.38
                colour = tuple(round(channel * scale) for channel in base)
            if colour is not None:
                pixels[x, y] = colour
    return output


def extract_night_palettes(catalog, model):
    """Optionally harvest bright colours from already-cached night references; never requires them."""
    palettes = {}
    for slot in catalog.get("nightFacades", []):
        raw_dir = CACHE_DIR / "raw" / safe_name(model)
        files = sorted(raw_dir.glob(f"{safe_name(slot['slotKey'])}-c*.png"))
        if not files:
            continue
        with Image.open(files[0]) as source:
            result = process_image(source, slot)
        bright = [colour for colour in _flat_pixels(result["image"])
                  if max(colour) >= 180 and sum(colour) / 3 >= 115]
        if len(bright) >= 12:
            palettes.setdefault(slot.get("nightStyle", slot.get("family", "unknown")), []).extend(bright)
    return {style: tuple(colours) for style, colours in palettes.items()}


def process_image(image, slot):
    cropped = center_stable_crop(image)
    is_facade = slot["slotKey"].startswith("facade/")
    repaired, scores, repaired_flag = repair_seams(cropped, facade=is_facade)
    intermediate = repaired.resize((256, 256), Image.Resampling.LANCZOS)
    intermediate = intermediate.filter(ImageFilter.UnsharpMask(radius=1.0, percent=70, threshold=4))
    target_size = (slot["width"], slot["height"])
    result = intermediate.resize(target_size, Image.Resampling.BOX)
    tint_mode = slot.get("tintMode")
    if tint_mode == "grid-4x8":
        result = align_night_grid(result)
    if tint_mode == "tintable-grayscale":
        result = calibrate_grayscale(result, slot["targetMean"])
    elif tint_mode == "low-sat-stone":
        result = calibrate_low_saturation(result, slot["targetMean"])
    elif tint_mode == "honest-yard":
        result = honest_yard(result)
    else:
        if tint_mode == "tintable-pastel":
            result = calibrate_pastel(result, slot["targetMean"])
        result = quantize_controlled(result)
    mask = classify_facade_roles(result, slot) if is_facade else None
    metrics = {**scores, "seamRepaired": repaired_flag}
    references = None
    coverage = None
    if mask:
        references, coverage = role_statistics(result, mask)
        metrics["roleCoverage"] = coverage
    return {"image": result, "mask": mask, "metrics": metrics, "references": references, "roleCoverage": coverage}


def mask_preview(mask):
    preview = Image.new("RGB", mask.size)
    preview.putdata([ROLE_COLOURS[value] for value in _flat_pixels(mask)])
    return preview


def _tint_region(image, colour, box=None, mask=None):
    base = image.copy()
    region = image if box is None else image.crop(box)
    tinted = ImageChops.multiply(region, Image.new("RGB", region.size, colour))
    if mask is not None:
        region_mask = mask if box is None else mask.crop(box)
        wall = region_mask.point(lambda value: 255 if value == 0 else 0)
        tinted = Image.composite(tinted, region, wall)
    if box is None:
        return tinted
    base.paste(tinted, box[:2])
    return base


def tint_simulation(result, slot):
    image, mask = result["image"], result["mask"]
    width, height = image.size
    if slot["slotKey"] == "surfaces/roof-tile":
        output = image.copy()
        colours = ((0x72, 0x9A, 0x80), (0x50, 0x5A, 0x59), (0xBD, 0x89, 0x3B))
        for index, colour in enumerate(colours):
            top = index * height // 3
            bottom = (index + 1) * height // 3
            output = _tint_region(output, colour, (0, top, width, bottom))
        return output
    if mask is not None:
        output = _tint_region(image, (0xA8, 0x75, 0x61), (0, 0, width, height // 2), mask)
        return _tint_region(output, (0x93, 0x99, 0x9B), (0, height // 2, width, height), mask)
    output = _tint_region(image, (0xB8, 0xA2, 0x86), (0, 0, width, height // 2))
    return _tint_region(output, (0x93, 0x99, 0x9B), (0, height // 2, width, height))


def _fit_center(canvas, image):
    x = (canvas.width - image.width) // 2
    y = (canvas.height - image.height) // 2
    canvas.paste(image, (x, y))


def comparison_cell(image=None):
    cell = Image.new("RGB", (512, 512), (30, 34, 37))
    if image is not None:
        _fit_center(cell, image)
    return cell


def pilot_command(catalog):
    raw_dir = CACHE_DIR / "pilot" / "raw"
    if not raw_dir.exists():
        raise FileNotFoundError(f"缺少试跑原图目录：{raw_dir}")
    by_safe_key = {safe_name(slot["slotKey"]): slot for slot in catalog["facades"] + catalog["surfaces"]}
    entries = []
    for file in sorted(raw_dir.glob("*/*.png")):
        slot = by_safe_key.get(file.stem)
        if not slot:
            continue
        with Image.open(file) as source:
            original = center_stable_crop(source)
            result = process_image(source, slot)
        entries.append({"model": file.parent.name, "slot": slot, "original": original, **result})
    if not entries:
        raise RuntimeError("试跑目录没有可识别的 PNG 原图")
    header, row_height = 64, 584
    sheet = Image.new("RGB", (512 * 5, header + row_height * len(entries)), (22, 25, 28))
    draw = ImageDraw.Draw(sheet)
    headings = ("original 256", "pixel nearest 4x", "2x2 tile", "role mask / seam", "tint simulation")
    for column, heading in enumerate(headings):
        draw.text((column * 512 + 12, 24), heading, fill=(235, 235, 230))
    metrics_rows = []
    for row, entry in enumerate(entries):
        y = header + row * row_height
        slot = entry["slot"]
        image = entry["image"]
        draw.text((12, y + 10), f"{entry['model']} | {slot['slotKey']}", fill=(245, 245, 240))
        cells_y = y + 56
        sheet.paste(comparison_cell(entry["original"].resize((256, 256), Image.Resampling.LANCZOS)), (0, cells_y))
        enlarged = image.resize((image.width * 4, image.height * 4), Image.Resampling.NEAREST)
        sheet.paste(comparison_cell(enlarged), (512, cells_y))
        tiled = Image.new("RGB", (image.width * 2, image.height * 2))
        for ty in range(2):
            for tx in range(2):
                tiled.paste(image, (tx * image.width, ty * image.height))
        sheet.paste(comparison_cell(tiled.resize((512, 512), Image.Resampling.NEAREST)), (1024, cells_y))
        if entry["mask"] is not None:
            fourth = mask_preview(entry["mask"]).resize((256, 256), Image.Resampling.NEAREST)
        else:
            fourth = Image.new("RGB", (256, 256), (38, 43, 46))
            fourth_draw = ImageDraw.Draw(fourth)
            fourth_draw.text((12, 100), f"H {entry['metrics']['seamScoreH']:.5f}", fill=(240, 240, 235))
            fourth_draw.text((12, 124), f"V {entry['metrics']['seamScoreV']:.5f}", fill=(240, 240, 235))
        sheet.paste(comparison_cell(fourth), (1536, cells_y))
        tint = tint_simulation(entry, slot)
        sheet.paste(comparison_cell(tint.resize((tint.width * 4, tint.height * 4), Image.Resampling.NEAREST)), (2048, cells_y))
        metrics_rows.append({
            "model": entry["model"], "slotKey": slot["slotKey"], **entry["metrics"],
            "references": entry["references"],
        })
    CACHE_DIR.joinpath("pilot").mkdir(parents=True, exist_ok=True)
    atomic_image(CACHE_DIR / "pilot" / "compare-sheet.png", sheet)
    atomic_json(CACHE_DIR / "pilot" / "pilot-metrics.json", {"schemaVersion": 1, "entries": metrics_rows})
    print(f"试跑后处理完成：{len(entries)} 行；未修改 assets/ 或 data/。")


def candidate_score(result, slot):
    metrics = result["metrics"]
    score = metrics["seamScoreH"] + metrics["seamScoreV"]
    if result["mask"] is not None and slot["zone"] != 2:
        coverage = result["roleCoverage"]
        if slot.get("baseFamily") != "shelter":
            score += 0.35 if coverage["glass"] < 0.015 else abs(coverage["glass"] - 0.28) * 0.08
            score += 0.20 if coverage["frame"] < 0.01 else 0
        score += 0.25 if coverage["wall"] < 0.05 else 0
    return round(score, 8)


def read_selection(file):
    if not file:
        return {}
    with Path(file).open("r", encoding="utf-8") as handle:
        value = json.load(handle)
    return value.get("slots", value)


def choose_candidate(slot, model, selection):
    raw_dir = CACHE_DIR / "raw" / safe_name(model)
    files = sorted(raw_dir.glob(f"{safe_name(slot['slotKey'])}-c*.png"))
    override = selection.get(slot["slotKey"])
    if override is not None:
        if isinstance(override, dict) and "path" in override:
            files = [Path(override["path"])]
        else:
            candidate = override.get("candidate") if isinstance(override, dict) else override
            files = [raw_dir / f"{safe_name(slot['slotKey'])}-c{int(candidate)}.png"]
    if not files:
        raise FileNotFoundError(f"槽位 {slot['slotKey']} 没有 {model} 原图")
    candidates = []
    for file in files:
        if not file.exists():
            raise FileNotFoundError(file)
        with Image.open(file) as source:
            result = process_image(source, slot)
        candidates.append({"file": file, "result": result, "score": candidate_score(result, slot)})
    if override is not None:
        return candidates[0]
    return min(candidates, key=lambda item: (item["score"], str(item["file"])))


def _clamped_tile(image):
    tile = Image.new(image.mode, (68, 68))
    tile.paste(image, (2, 2))
    for offset in range(2):
        tile.paste(image.crop((0, 0, 1, 64)), (offset, 2))
        tile.paste(image.crop((63, 0, 64, 64)), (66 + offset, 2))
        tile.paste(image.crop((0, 0, 64, 1)), (2, offset))
        tile.paste(image.crop((0, 63, 64, 64)), (2, 66 + offset))
    corners = ((0, 0), (1, 0), (66, 63), (67, 63))
    for x, source_x in corners:
        for y, source_y in corners:
            tile.putpixel((x, y), image.getpixel((source_x, source_y)))
    return tile


def pack_atlas(entries):
    rows = math.ceil((max(slot["tileIndex"] for slot, _, _ in entries) + 1) / ATLAS["columns"])
    atlas = Image.new("RGB", (544, rows * 68))
    roles = Image.new("L", atlas.size, 0)
    for slot, image, mask in entries:
        x = slot["tileIndex"] % 8 * 68
        y = slot["tileIndex"] // 8 * 68
        atlas.paste(_clamped_tile(image), (x, y))
        roles.paste(_clamped_tile(mask), (x, y))
    return atlas, roles


def pack_emissive_atlas(entries, night_palettes=None):
    rows = math.ceil((max(slot["tileIndex"] for slot, _, _ in entries) + 1) / ATLAS["columns"])
    atlas = Image.new("RGB", (544, rows * 68), (0, 0, 0))
    for slot, _, mask in entries:
        emissive = bake_emissive(slot, mask, night_palettes)
        x = slot["tileIndex"] % 8 * 68
        y = slot["tileIndex"] // 8 * 68
        atlas.paste(_clamped_tile(emissive), (x, y))
    return atlas


def relative_path(file):
    return Path(file).resolve().relative_to(ROOT).as_posix()


def pack_command(catalog, args):
    maximum = {"base": 1, "recommended": 2, "top": 3}[args.tier]
    slots = [slot for slot in catalog["facades"] + catalog["surfaces"] if slot["tier"] <= maximum]
    selection = read_selection(args.select_file)
    chosen = {slot["slotKey"]: choose_candidate(slot, args.model, selection) for slot in slots}
    facade_entries = []
    manifest_facades = []
    manifest_surfaces = []
    preview_tiles = []
    for slot in slots:
        picked = chosen[slot["slotKey"]]
        result = picked["result"]
        image = result["image"]
        stem = safe_name(slot["slotKey"])
        record = {
            "slotKey": slot["slotKey"], "name": slot["name"], "tier": slot["tier"],
            "model": args.model, "source": relative_path(picked["file"]), "selectionScore": picked["score"],
            "width": slot["width"], "height": slot["height"], "metrics": result["metrics"],
        }
        if slot["slotKey"].startswith("facade/"):
            image_file = ROOT / "assets" / "textures" / "facade" / f"{stem}.png"
            mask_file = ROOT / "assets" / "textures" / "facade" / f"{stem}.mask.png"
            atomic_image(image_file, image)
            atomic_image(mask_file, result["mask"])
            facade_entries.append((slot, image, result["mask"]))
            record.update({
                "family": slot["family"], "baseFamily": slot["baseFamily"], "zone": slot["zone"],
                "profileIndex": slot["profileIndex"], "tileIndex": slot["tileIndex"], "heightBand": slot["heightBand"],
                "path": relative_path(image_file), "maskPath": relative_path(mask_file),
                "references": result["references"], "roleCoverage": result["roleCoverage"],
            })
            manifest_facades.append(record)
            preview_tiles.append((slot, image, mask_preview(result["mask"])))
        else:
            image_file = ROOT / "assets" / "textures" / "surfaces" / f"{slot['family']}.png"
            atomic_image(image_file, image)
            record.update({"repeatMetres": slot["repeatMetres"], "tintMode": slot["tintMode"], "path": relative_path(image_file)})
            manifest_surfaces.append(record)
            preview_tiles.append((slot, image, None))
    atlas, roles = pack_atlas(facade_entries)
    emissive = pack_emissive_atlas(facade_entries, extract_night_palettes(catalog, args.model))
    atlas_file = ROOT / "assets" / "textures" / "packed" / "facade-atlas.png"
    roles_file = ROOT / "assets" / "textures" / "packed" / "facade-roles-mask.png"
    emissive_file = ROOT / "assets" / "textures" / "packed" / "facade-emissive-atlas.png"
    atomic_image(atlas_file, atlas)
    atomic_image(roles_file, roles)
    atomic_image(emissive_file, emissive)
    contact = Image.new("RGB", (4 * 272, math.ceil(len(preview_tiles) / 4) * 300), (28, 31, 34))
    draw = ImageDraw.Draw(contact)
    for index, (slot, image, mask) in enumerate(preview_tiles):
        x, y = index % 4 * 272, index // 4 * 300
        contact.paste(image.resize((128, 128), Image.Resampling.NEAREST), (x + 4, y + 24))
        if mask:
            contact.paste(mask.resize((128, 128), Image.Resampling.NEAREST), (x + 136, y + 24))
        draw.text((x + 4, y + 6), slot["slotKey"], fill=(240, 240, 235))
    preview_file = CACHE_DIR / "preview" / f"contact-{args.tier}-{safe_name(args.model)}.png"
    atomic_image(preview_file, contact)
    manifest = {
        "schemaVersion": 1, "model": args.model, "tier": args.tier,
        "atlas": {**ATLAS, "rows": atlas.height // 68, "width": atlas.width, "height": atlas.height,
                  "path": relative_path(atlas_file), "rolesMaskPath": relative_path(roles_file),
                  "emissiveAtlas": relative_path(emissive_file)},
        "facades": manifest_facades, "surfaces": manifest_surfaces,
        "preview": relative_path(preview_file),
    }
    atomic_json(ROOT / "data" / "texture-manifest.json", manifest)
    print(f"材质包完成：{len(manifest_facades)} 立面、{len(manifest_surfaces)} 表面；atlas {atlas.width}x{atlas.height}。")


def self_test():
    with tempfile.TemporaryDirectory(prefix="pack5-self-test-") as temporary:
        catalog = load_catalog()
        facade = next(slot for slot in catalog["facades"] if slot["slotKey"] == "facade/commercial-ground")
        roof_facade = next(slot for slot in catalog["facades"] if slot["slotKey"] == "facade/commercial-roof")
        roof = next(slot for slot in catalog["surfaces"] if slot["slotKey"] == "surfaces/roof-tile")
        stone = next(slot for slot in catalog["surfaces"] if slot["slotKey"] == "surfaces/stone")
        synthetic = Image.new("RGB", (256, 256))
        synthetic.putdata([((x * 7 + y * 3) % 150 + 80, (x * 5 + y * 2) % 120 + 90, (x * 3 + y * 7) % 130 + 85)
                           for y in range(256) for x in range(256)])
        facade_result = process_image(synthetic, facade)
        roof_result = process_image(synthetic, roof)
        assert facade_result["image"].size == (64, 64)
        assert roof_result["image"].size == (128, 128)
        assert set(_flat_pixels(facade_result["mask"])) <= {0, 1, 2, 3}
        assert set(_flat_pixels(classify_facade_roles(facade_result["image"], roof_facade))) == {3}
        gray = calibrate_grayscale(synthetic, 200)
        assert abs(ImageStat.Stat(gray).mean[0] - 200) < 3
        assert all(red == green == blue for red, green, blue in _flat_pixels(gray))
        assert min(gray.getchannel("R").getextrema()) >= 125 and max(gray.getchannel("R").getextrema()) <= 250
        low_sat = calibrate_low_saturation(synthetic, 192)
        assert all(max(pixel) - min(pixel) <= 14 for pixel in _flat_pixels(low_sat))
        assert abs(sum(ImageStat.Stat(low_sat).mean) / 3 - 192) < 3
        assert seam_scores(Image.new("RGB", (64, 64), (180, 180, 180))) == {"seamScoreH": 0.0, "seamScoreV": 0.0}
        split = Image.new("RGB", (64, 64), (100, 100, 100))
        split.paste((220, 220, 220), (32, 0, 64, 64))
        assert seam_scores(split)["seamScoreH"] > 0.045
        base_entries = []
        for slot in catalog["facades"][:24]:
            image = Image.new("RGB", (64, 64), (190, 190, 190))
            mask = Image.new("L", (64, 64), 3 if slot["zone"] == 2 else 0)
            base_entries.append((slot, image, mask))
        atlas, roles = pack_atlas(base_entries)
        assert atlas.size == (544, 204) and roles.size == (544, 204)
        for y in range(68):
            for x in range(68):
                assert atlas.getpixel((x, y)) == (190, 190, 190), f"unfilled padding at {(x, y)}"
        all_entries = []
        masks = {}
        for slot in catalog["facades"]:
            mask = Image.new("L", (64, 64), 3 if slot["zone"] == 2 else 0)
            if slot["zone"] != 2:
                draw_mask = ImageDraw.Draw(mask)
                draw_mask.rectangle((8, 8, 55, 55), fill=1)
            masks[slot["slotKey"]] = mask
            all_entries.append((slot, Image.new("RGB", (64, 64), (190, 190, 190)), mask))
        assert pack_atlas(all_entries[:48])[0].size == (544, 408)
        atlas96, roles96 = pack_atlas(all_entries)
        emissive96 = pack_emissive_atlas(all_entries)
        assert atlas96.size == (544, 816) and roles96.size == (544, 816)
        assert emissive96.size == (544, 816)

        residential = next(slot for slot in catalog["facades"] if slot["slotKey"] == "facade/residential-upper")
        residential_mask = masks[residential["slotKey"]]
        emissive = bake_emissive(residential, residential_mask)
        assert emissive.tobytes() == bake_emissive(residential, residential_mask).tobytes()
        glass_pixels = [pixel for pixel, role in zip(_flat_pixels(emissive), _flat_pixels(residential_mask)) if role == 1]
        lit_ratio = sum(pixel != (0, 0, 0) for pixel in glass_pixels) / len(glass_pixels)
        assert 0.40 <= lit_ratio <= 0.70, f"residential lit ratio {lit_ratio}"
        for pixel, role in zip(_flat_pixels(emissive), _flat_pixels(residential_mask)):
            if role != 1:
                assert pixel == (0, 0, 0)
        roof_emissive = bake_emissive(roof_facade, Image.new("L", (64, 64), 3))
        assert set(_flat_pixels(roof_emissive)) == {(0, 0, 0)}
        shop = next(slot for slot in catalog["facades"] if slot["slotKey"] == "facade/commercial-ground")
        shop_emissive = bake_emissive(shop, masks[shop["slotKey"]])
        assert shop_emissive.getpixel((12, 10)) != (0, 0, 0)

        packed = Path(temporary) / "packed"
        atlas_file = packed / "facade-atlas.png"
        roles_file = packed / "facade-roles-mask.png"
        emissive_file = packed / "facade-emissive-atlas.png"
        atomic_image(atlas_file, atlas96)
        atomic_image(roles_file, roles96)
        atomic_image(emissive_file, emissive96)
        manifest_file = Path(temporary) / "texture-manifest.json"
        atomic_json(manifest_file, {
            "schemaVersion": 1,
            "atlas": {**ATLAS, "rows": 12, "width": 544, "height": 816,
                      "path": "packed/facade-atlas.png", "rolesMaskPath": "packed/facade-roles-mask.png",
                      "emissiveAtlas": "packed/facade-emissive-atlas.png"},
            "facades": [{"slotKey": slot["slotKey"], "heightBand": slot["heightBand"]} for slot in catalog["facades"]],
        })
        with Image.open(emissive_file) as check:
            assert check.size == (544, 816)
        with manifest_file.open("r", encoding="utf-8") as handle:
            manifest = json.load(handle)
        assert len(manifest["facades"]) == 96
        assert manifest["atlas"]["emissiveAtlas"] == "packed/facade-emissive-atlas.png"
        assert all(slot["heightBand"] in ("low", "mid", "high", "any") for slot in manifest["facades"])
    print("pack5 self-test: 64/128、标定、角色值域、修缝、48/96 动态打包、夜景自发光与临时 manifest 全部通过")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--pilot", action="store_true")
    mode.add_argument("--pack", action="store_true")
    mode.add_argument("--self-test", action="store_true")
    parser.add_argument("--tier", choices=("base", "recommended", "top"), default="recommended")
    parser.add_argument("--model", default="gpt-image-2.6-sunburst")
    parser.add_argument("--select-file")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    catalog = load_catalog()
    if args.pilot:
        pilot_command(catalog)
    else:
        pack_command(catalog, args)


if __name__ == "__main__":
    main()
