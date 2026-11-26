#!/usr/bin/env python3
"""Pack-6 banners & NPC portraits post-processing. Standard library + Pillow only."""

import argparse
import hashlib
import io
import json
import math
import os
import subprocess
import tempfile
from collections import deque
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageStat

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".openai-cache" / "pack6-art"
RAW_DIR = CACHE_DIR / "raw"
CATALOG_FILE = CACHE_DIR / "catalog.json"
PREVIEW_DIR = CACHE_DIR / "preview"
ASSETS_DIR = ROOT / "assets" / "ui"
MANIFEST_FILE = ROOT / "data" / "pack6-art.json"

WELCOME_COVER_SIZE = (960, 540)
ROUTE_BANNER_SIZE = (768, 512)
PORTRAIT_SIZE = (128, 128)

WELCOME_COVER_LIMIT = 180 * 1024
ROUTE_BANNER_LIMIT = 140 * 1024
PORTRAIT_LIMIT = 36 * 1024


def _flat_pixels(image):
    return image.get_flattened_data() if hasattr(image, "get_flattened_data") else image.getdata()


def load_catalog(persist=True):
    """Regenerate from the Node catalog so Pack-6 slots stay single-source-of-truth."""
    cmd = ["node", "scripts/generate-pack6-art.mjs", "--dump-catalog"]
    if not persist:
        cmd.append("--stdout")
    result = subprocess.run(
        cmd,
        cwd=ROOT,
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if result.returncode:
        raise RuntimeError(f"Node 包 6 清册导出失败：{result.stderr.strip() or result.stdout.strip()}")
    if persist:
        with CATALOG_FILE.open("r", encoding="utf-8") as handle:
            catalog = json.load(handle)
    else:
        catalog = json.loads(result.stdout)
    if len(catalog.get("banners", [])) != 7 or len(catalog.get("portraits", [])) != 14:
        raise ValueError("包 6 清册必须精确包含 7 张全景横幅与 14 款路人立绘")
    return catalog


def atomic_write(file, content):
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


def atomic_json(file, value):
    content = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    atomic_write(file, content)


def atomic_image(file, image, image_format="PNG"):
    buffer = io.BytesIO()
    image.save(buffer, format=image_format)
    atomic_write(file, buffer.getvalue())


def sha256(content):
    return hashlib.sha256(content).hexdigest()


def encode_webp(image, qualities, byte_limit):
    last = b""
    for quality in qualities:
        buffer = io.BytesIO()
        image.save(buffer, format="WEBP", quality=quality, method=6)
        last = buffer.getvalue()
        if len(last) <= byte_limit:
            return last, quality
    raise ValueError(f"WebP 在最低质量 {qualities[-1]} 仍为 {len(last)} bytes，超过上限 {byte_limit} bytes")


def center_crop_aspect(image, target_aspect):
    image = image.convert("RGB")
    width, height = image.size
    if width <= 0 or height <= 0:
        raise ValueError("原图尺寸无效")
    current_aspect = width / height
    if abs(current_aspect - target_aspect) < 1e-4:
        return image
    if current_aspect > target_aspect:
        crop_width = max(1, round(height * target_aspect))
        left = (width - crop_width) // 2
        return image.crop((left, 0, left + crop_width, height))
    crop_height = max(1, round(width / target_aspect))
    top = (height - crop_height) // 2
    return image.crop((0, top, width, top + crop_height))


def process_banner(image, target_width, target_height, byte_limit):
    cropped = center_crop_aspect(image, target_width / target_height)
    output = cropped.resize((target_width, target_height), Image.Resampling.LANCZOS)
    output = output.filter(ImageFilter.UnsharpMask(radius=0.8, percent=40, threshold=3))
    qualities = (84, 80, 76, 72, 68, 64) if target_width >= 900 else (82, 78, 74, 70, 66, 62)
    content, quality = encode_webp(output, qualities, byte_limit)
    return {
        "image": output,
        "bytes": content,
        "quality": quality,
        "width": target_width,
        "height": target_height,
    }


def process_welcome_cover(image):
    return process_banner(image, WELCOME_COVER_SIZE[0], WELCOME_COVER_SIZE[1], WELCOME_COVER_LIMIT)


def process_route_banner(image):
    return process_banner(image, ROUTE_BANNER_SIZE[0], ROUTE_BANNER_SIZE[1], ROUTE_BANNER_LIMIT)


def has_transparent_border(image):
    if image.mode not in ("RGBA", "LA"):
        return False
    alpha = image.convert("RGBA").getchannel("A")
    width, height = alpha.size
    border = list(_flat_pixels(alpha.crop((0, 0, width, 1))))
    border += list(_flat_pixels(alpha.crop((0, height - 1, width, height))))
    border += list(_flat_pixels(alpha.crop((0, 1, 1, max(1, height - 1)))))
    border += list(_flat_pixels(alpha.crop((width - 1, 1, width, max(1, height - 1)))))
    return bool(border) and sum(value < 16 for value in border) / len(border) > 0.15


def _near_white(pixel, corner=None):
    red, green, blue = pixel[:3]
    if min(red, green, blue) >= 200 and max(red, green, blue) - min(red, green, blue) <= 45:
        return True
    if corner is None:
        return False
    return math.sqrt(sum((a - b) ** 2 for a, b in zip((red, green, blue), corner))) <= 42


def remove_white_background(image):
    """Flood only corner-connected light/white background pixels; enclosed white details stay opaque."""
    rgba = image.convert("RGBA")
    width, height = rgba.size
    pixels = rgba.load()
    corners = ((0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1))
    visited = bytearray(width * height)
    queue = deque()
    for x, y in corners:
        index = y * width + x
        if visited[index]:
            continue
        pixel = pixels[x, y]
        if pixel[3] < 16:
            visited[index] = 1
            queue.append((x, y, None))
        elif _near_white(pixel):
            visited[index] = 1
            queue.append((x, y, pixel[:3]))
    while queue:
        x, y, seed_rgb = queue.popleft()
        pixel = pixels[x, y]
        if pixel[3] >= 16 and not _near_white(pixel, seed_rgb):
            continue
        next_seed = seed_rgb if seed_rgb is not None else (pixel[:3] if pixel[3] >= 16 else None)
        pixels[x, y] = (pixel[0], pixel[1], pixel[2], 0)
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < width and 0 <= ny < height:
                index = ny * width + nx
                if not visited[index]:
                    neighbor = pixels[nx, ny]
                    if neighbor[3] < 16 or _near_white(neighbor, next_seed):
                        visited[index] = 1
                        queue.append((nx, ny, next_seed))
    return rgba


def process_portrait(image):
    source = image.convert("RGBA")
    if not has_transparent_border(source):
        source = remove_white_background(source)
    alpha = source.getchannel("A")
    bbox = alpha.getbbox()
    if not bbox:
        raise ValueError("路人立绘没有非透明内容，无法裁切")
    content = source.crop(bbox)
    # Longest side occupies ~89% of 128x128 so head/shoulders keep clean safety margins.
    scale = min(114 / content.width, 114 / content.height)
    resized = content.resize(
        (max(1, round(content.width * scale)), max(1, round(content.height * scale))),
        Image.Resampling.LANCZOS,
    )
    output = Image.new("RGBA", PORTRAIT_SIZE, (0, 0, 0, 0))
    offset_x = (PORTRAIT_SIZE[0] - resized.width) // 2
    offset_y = (PORTRAIT_SIZE[1] - resized.height) // 2
    output.alpha_composite(resized, (offset_x, offset_y))
    content_bytes, quality = encode_webp(output, (86, 82, 78, 74, 70, 66), PORTRAIT_LIMIT)
    return {
        "image": output,
        "bytes": content_bytes,
        "quality": quality,
        "width": PORTRAIT_SIZE[0],
        "height": PORTRAIT_SIZE[1],
    }


def banner_score(result):
    image = result["image"]
    gray = image.convert("L")
    sharpness = ImageStat.Stat(gray.filter(ImageFilter.FIND_EDGES)).mean[0]
    contrast = ImageStat.Stat(gray).stddev[0]
    width, height = image.size
    rim_x = max(1, round(width * 0.025))
    rim_y = max(1, round(height * 0.025))
    rims = [
        image.crop((0, 0, width, rim_y)),
        image.crop((0, height - rim_y, width, height)),
        image.crop((0, rim_y, rim_x, height - rim_y)),
        image.crop((width - rim_x, rim_y, width, height - rim_y)),
    ]
    pixels = [pixel for rim in rims for pixel in _flat_pixels(rim)]
    white_border = sum(min(pixel) >= 242 for pixel in pixels) / max(1, len(pixels))
    score = min(sharpness, 35) / 35 - abs(contrast - 54) / 90 - 2.5 * white_border
    return score, {
        "sharpness": sharpness,
        "contrast": contrast,
        "whiteBorderRatio": white_border,
    }


def portrait_score(result):
    image = result["image"]
    alpha = image.getchannel("A")
    values = list(_flat_pixels(alpha))
    occupancy = sum(value >= 32 for value in values) / max(1, len(values))
    bbox = alpha.getbbox()
    center_x = (bbox[0] + bbox[2]) / 2 if bbox else 0
    center_y = (bbox[1] + bbox[3]) / 2 if bbox else 0
    center_offset = (abs(center_x - 64) + abs(center_y - 64)) / 128

    width, height = image.size
    corners = (
        alpha.getpixel((0, 0)),
        alpha.getpixel((width - 1, 0)),
        alpha.getpixel((0, height - 1)),
        alpha.getpixel((width - 1, height - 1)),
    )
    transparent_corners = sum(value < 16 for value in corners) / 4

    gray = image.convert("L")
    sharpness = ImageStat.Stat(gray.filter(ImageFilter.FIND_EDGES)).mean[0]
    if 0.25 <= occupancy <= 0.78:
        occupancy_score = 1 - abs(occupancy - 0.50) / 0.50
    else:
        occupancy_score = -min(1, min(abs(occupancy - 0.25), abs(occupancy - 0.78)))
    score = occupancy_score + max(0, 1 - center_offset * 8) + transparent_corners + min(sharpness, 35) / 70
    return score, {
        "occupancy": occupancy,
        "centerOffset": center_offset,
        "transparentCorners": transparent_corners,
        "sharpness": sharpness,
    }


def select_candidate(item, raw_dir):
    kind_dir = Path(raw_dir) / item["kind"]
    files = sorted(kind_dir.glob(item["safeId"] + "-c*.png"))
    if not files:
        raise FileNotFoundError(f"缺少 {item['kind']}/{item['id']} 的候选原图：{kind_dir}")
    best = None
    metrics = []
    for file in files:
        with Image.open(file) as source:
            if item["kind"] == "banners":
                result = process_welcome_cover(source) if item.get("slotType") == "welcome-cover" else process_route_banner(source)
                score, details = banner_score(result)
            else:
                result = process_portrait(source)
                score, details = portrait_score(result)
        metrics.append({"candidate": file.name, "score": score, **details})
        if best is None or score > best[0]:
            best = (score, result, file)
    return best[1], {"id": item["id"], "selected": best[2].name, "candidates": metrics}


def relative_asset_path(item):
    if item.get("slotType") == "welcome-cover":
        return "assets/ui/welcome-cover.webp"
    if item["kind"] == "banners":
        return f"assets/ui/banners/{item['safeId']}.webp"
    return f"assets/ui/portraits/{item['safeId']}.webp"


def output_file_for(item, assets_dir):
    assets_dir = Path(assets_dir)
    if item.get("slotType") == "welcome-cover":
        return assets_dir / "welcome-cover.webp"
    if item["kind"] == "banners":
        return assets_dir / "banners" / f"{item['safeId']}.webp"
    return assets_dir / "portraits" / f"{item['safeId']}.webp"


def banner_record(item, result):
    base = {
        "id": item["id"],
        "name": item["name"],
        "path": relative_asset_path(item),
        "width": result["width"],
        "height": result["height"],
        "bytes": len(result["bytes"]),
        "sha256": sha256(result["bytes"]),
    }
    if item.get("slotType") == "route-banner":
        base["routeId"] = item.get("routeId") or item["id"]
        if item.get("poiId"):
            base["poiId"] = item["poiId"]
    return base


def portrait_record(item, result):
    return {
        "id": item["id"],
        "role": item["role"],
        "roleLabel": item["roleLabel"],
        "variant": item["variant"],
        "name": item["name"],
        "path": relative_asset_path(item),
        "width": result["width"],
        "height": result["height"],
        "bytes": len(result["bytes"]),
        "sha256": sha256(result["bytes"]),
    }


def manifest_document(welcome_cover, route_banners, portraits_by_role):
    return {
        "schemaVersion": 1,
        "contentScope": "expressive-visual-only",
        "factualSource": "scenic-routes.mjs+PACKB_ROLES",
        "welcomeCover": welcome_cover,
        "banners": route_banners,
        "portraitsByRole": portraits_by_role,
    }


def write_contact_sheet(entries, kind, file):
    columns = 2 if kind == "banners" else 7
    cell_width, cell_height = (420, 270) if kind == "banners" else (164, 184)
    rows = math.ceil(len(entries) / columns)
    sheet = Image.new("RGB", (columns * cell_width, 50 + rows * cell_height), "#202a2c")
    draw = ImageDraw.Draw(sheet)
    draw.text((16, 16), f"PACK6 {kind.upper()} | expressive visual only", fill="#f2e8d5")
    for index, (item, image) in enumerate(entries):
        x = (index % columns) * cell_width
        y = 50 + (index // columns) * cell_height
        if kind == "banners":
            thumb_h = 216
            thumb_w = min(384, round(thumb_h * image.width / max(1, image.height)))
            thumb = image.convert("RGB").resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
            sheet.paste(thumb, (x + (cell_width - thumb_w) // 2, y + 8))
        else:
            panel = Image.new("RGBA", (140, 140), "#1b302d")
            thumb = image.convert("RGBA").resize((128, 128), Image.Resampling.LANCZOS)
            panel.alpha_composite(thumb, (6, 6))
            sheet.paste(panel.convert("RGB"), (x + 12, y + 8))
        draw.text((x + 12, y + cell_height - 26), item["safeId"][:34], fill="#f2e8d5")
    atomic_image(file, sheet)


def pack_catalog(catalog, *, raw_dir=RAW_DIR, assets_dir=ASSETS_DIR, manifest_file=MANIFEST_FILE, preview_dir=PREVIEW_DIR):
    welcome_cover = None
    route_banners = []
    portraits_by_role = {}
    preview_entries = {"banners": [], "portraits": []}
    selection_metrics = {}

    for item in catalog["banners"]:
        result, metrics = select_candidate(item, raw_dir)
        selection_metrics[f"banners:{item['id']}"] = metrics
        target_path = output_file_for(item, assets_dir)
        atomic_write(target_path, result["bytes"])
        record = banner_record(item, result)
        if item.get("slotType") == "welcome-cover":
            welcome_cover = record
        else:
            route_banners.append(record)
        preview_entries["banners"].append((item, result["image"]))

    for item in catalog["portraits"]:
        result, metrics = select_candidate(item, raw_dir)
        selection_metrics[f"portraits:{item['id']}"] = metrics
        target_path = output_file_for(item, assets_dir)
        atomic_write(target_path, result["bytes"])
        record = portrait_record(item, result)
        portraits_by_role.setdefault(item["role"], []).append(record)
        preview_entries["portraits"].append((item, result["image"]))

    if welcome_cover is None or len(route_banners) != 6:
        raise ValueError("包 6A 打包结果必须包含 1 张欢迎页主封面与 6 张景区路线封面")
    if len(portraits_by_role) != 7 or any(len(items) != 2 for items in portraits_by_role.values()):
        raise ValueError("包 6B 打包结果必须包含 7 类角色 × 2 造型共 14 款立绘")

    if preview_dir is not None:
        write_contact_sheet(preview_entries["banners"], "banners", Path(preview_dir) / "banners-contact-sheet.png")
        write_contact_sheet(preview_entries["portraits"], "portraits", Path(preview_dir) / "portraits-contact-sheet.png")
        atomic_json(Path(preview_dir) / "selection-metrics.json", selection_metrics)

    document = manifest_document(welcome_cover, route_banners, portraits_by_role)
    atomic_json(manifest_file, document)
    return document


def _make_synthetic_banner(seed_index, *, white_frame=False):
    base = (248, 248, 248) if white_frame else (196, 168, 134)
    image = Image.new("RGB", (1536, 1024), base)
    draw = ImageDraw.Draw(image)
    margin = 80 if white_frame else 0
    for band in range(10):
        x0 = margin + band * 135
        y0 = margin + 220 + ((band + seed_index) % 5) * 42
        draw.rectangle(
            (x0, y0, min(1536 - margin, x0 + 160), 1024 - margin),
            fill=(65 + (band * 13 + seed_index * 17) % 120, 95 + (band * 9) % 90, 88 + (seed_index * 11) % 85),
        )
    draw.ellipse((240 + seed_index * 30, 140, 420 + seed_index * 30, 320), fill=(238, 184, 110))
    return image


def _make_synthetic_portrait(seed_index, *, transparent=False, bg="#F7F3EC"):
    image = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0) if transparent else bg)
    draw = ImageDraw.Draw(image)
    coat = (
        62 + (seed_index * 29) % 130,
        88 + (seed_index * 19) % 110,
        96 + (seed_index * 23) % 115,
        255,
    )
    draw.ellipse((320, 170, 704, 554), fill=(228, 188, 156, 255))
    draw.arc((310, 155, 714, 420), start=180, end=360, fill=(45, 36, 32, 255), width=48)
    draw.rounded_rectangle((220, 520, 804, 880), radius=90, fill=coat)
    # Enclosed white shirt collar inside the bust must remain opaque after corner BFS.
    draw.polygon(((455, 530), (569, 530), (512, 650)), fill=(255, 255, 255, 255))
    draw.ellipse((430, 320, 466, 356), fill=(255, 255, 255, 255))
    draw.ellipse((558, 320, 594, 356), fill=(255, 255, 255, 255))
    draw.ellipse((442, 330, 458, 346), fill=(32, 28, 26, 255))
    draw.ellipse((570, 330, 586, 346), fill=(32, 28, 26, 255))
    return image if transparent else image.convert("RGB")


def self_test():
    catalog = load_catalog(persist=False)
    with tempfile.TemporaryDirectory(prefix="pack6-self-test-") as temporary:
        temp_root = Path(temporary)
        temp_raw = temp_root / "raw"
        temp_assets = temp_root / "assets" / "ui"
        temp_preview = temp_root / "preview"
        temp_manifest = temp_root / "data" / "pack6-art.json"

        # 1) Unit checks on crop, resize, WebP encoding, white-background BFS, and dark corner safety.
        welcome_res = process_welcome_cover(_make_synthetic_banner(0))
        assert welcome_res["image"].size == WELCOME_COVER_SIZE
        assert len(welcome_res["bytes"]) <= WELCOME_COVER_LIMIT
        with Image.open(io.BytesIO(welcome_res["bytes"])) as saved:
            assert saved.format == "WEBP" and saved.size == WELCOME_COVER_SIZE

        route_res = process_route_banner(_make_synthetic_banner(1))
        assert route_res["image"].size == ROUTE_BANNER_SIZE
        assert len(route_res["bytes"]) <= ROUTE_BANNER_LIMIT
        with Image.open(io.BytesIO(route_res["bytes"])) as saved:
            assert saved.format == "WEBP" and saved.size == ROUTE_BANNER_SIZE

        transparent_res = process_portrait(_make_synthetic_portrait(0, transparent=True))
        assert transparent_res["image"].size == PORTRAIT_SIZE and transparent_res["image"].mode == "RGBA"
        assert transparent_res["image"].getpixel((0, 0))[3] == 0
        assert len(transparent_res["bytes"]) <= PORTRAIT_LIMIT

        white_portrait = _make_synthetic_portrait(1, transparent=False, bg="#F6F1E7")
        white_res = process_portrait(white_portrait)
        assert white_res["image"].getpixel((0, 0))[3] == 0
        assert white_res["image"].getpixel((127, 0))[3] == 0
        # Enclosed collar center near (64, 77) should stay opaque.
        assert white_res["image"].getpixel((64, 77))[3] > 240, "封闭白色衣领不得被洪泛误抠"

        dark_corners = Image.new("RGB", (128, 128), "#F5EFE6")
        draw = ImageDraw.Draw(dark_corners)
        draw.rectangle((0, 0, 24, 24), fill="#334455")
        dark_cut = remove_white_background(dark_corners)
        assert dark_cut.getpixel((0, 0)) == (51, 68, 85, 255), "深色角点不得被误抠"
        assert dark_cut.getpixel((127, 0))[3] == 0, "米白角及连通底色应正常抠除"

        # 2) End-to-end synthetic 21-slot x 2-candidate pack test inside temp dir only.
        for index, item in enumerate(catalog["banners"]):
            atomic_image(temp_raw / "banners" / f"{item['safeId']}-c1.png", _make_synthetic_banner(index, white_frame=True))
            atomic_image(temp_raw / "banners" / f"{item['safeId']}-c2.png", _make_synthetic_banner(index, white_frame=False))

        for index, item in enumerate(catalog["portraits"]):
            atomic_image(temp_raw / "portraits" / f"{item['safeId']}-c1.png", _make_synthetic_portrait(index, transparent=False, bg="#FFFFFF"))
            atomic_image(temp_raw / "portraits" / f"{item['safeId']}-c2.png", _make_synthetic_portrait(index, transparent=True))

        packed = pack_catalog(
            catalog,
            raw_dir=temp_raw,
            assets_dir=temp_assets,
            manifest_file=temp_manifest,
            preview_dir=temp_preview,
        )
        loaded = json.loads(temp_manifest.read_text(encoding="utf-8"))
        assert loaded["schemaVersion"] == 1
        assert loaded["contentScope"] == "expressive-visual-only"
        assert loaded["welcomeCover"]["path"] == "assets/ui/welcome-cover.webp"
        assert loaded["welcomeCover"]["width"] == 960 and loaded["welcomeCover"]["height"] == 540
        assert (temp_assets / "welcome-cover.webp").is_file()
        assert len(loaded["banners"]) == 6
        for entry in loaded["banners"]:
            banner_file = temp_assets / "banners" / f"{entry['routeId']}.webp"
            assert banner_file.is_file()
            raw_bytes = banner_file.read_bytes()
            assert entry["bytes"] == len(raw_bytes)
            assert entry["sha256"] == sha256(raw_bytes)
            assert entry["width"] == 768 and entry["height"] == 512

        assert len(loaded["portraitsByRole"]) == 7
        total_portraits = 0
        for role, entries in loaded["portraitsByRole"].items():
            assert len(entries) == 2
            for entry in entries:
                total_portraits += 1
                portrait_file = temp_assets / "portraits" / f"{role}-{entry['variant']}.webp"
                assert portrait_file.is_file()
                raw_bytes = portrait_file.read_bytes()
                assert entry["bytes"] == len(raw_bytes)
                assert entry["sha256"] == sha256(raw_bytes)
                assert entry["width"] == 128 and entry["height"] == 128
                with Image.open(portrait_file) as saved:
                    assert saved.format == "WEBP" and saved.size == (128, 128)
                    assert saved.convert("RGBA").getpixel((0, 0))[3] == 0
        assert total_portraits == 14
        assert packed["welcomeCover"]["sha256"] == loaded["welcomeCover"]["sha256"]

    print("pack6 self-test: 960x540 主封面、768x512 路线横幅、128x128 透明立绘与 pack6-art.json 校验全部通过")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--pack", action="store_true")
    mode.add_argument("--self-test", action="store_true")
    parser.add_argument("--raw-dir", default=str(RAW_DIR))
    parser.add_argument("--assets-dir", default=str(ASSETS_DIR))
    parser.add_argument("--manifest-file", default=str(MANIFEST_FILE))
    args = parser.parse_args()

    if args.self_test:
        self_test()
        return

    catalog = load_catalog(persist=True)
    document = pack_catalog(
        catalog,
        raw_dir=Path(args.raw_dir),
        assets_dir=Path(args.assets_dir),
        manifest_file=Path(args.manifest_file),
        preview_dir=PREVIEW_DIR,
    )
    portrait_count = sum(len(items) for items in document["portraitsByRole"].values())
    print(f"pack6 完成：1 张主封面 + {len(document['banners'])} 张景区路线封面 + {portrait_count} 款路人立绘；data/pack6-art.json 已原子写出。")


if __name__ == "__main__":
    main()
