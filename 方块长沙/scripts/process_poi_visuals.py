#!/usr/bin/env python3
"""Pack-4 postcard/stamp post-processing. Standard library + Pillow only."""

import argparse
import hashlib
import io
import json
import math
import os
import subprocess
import sys
import tempfile
from collections import deque
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    if _stream is not None and hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

from PIL import Image, ImageDraw, ImageFilter, ImageStat

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".openai-cache" / "poi-visuals"
CATALOG_FILE = CACHE_DIR / "catalog.json"
PILOT_DIR = CACHE_DIR / "pilot"
PREVIEW_DIR = CACHE_DIR / "preview"
ASSETS_DIR = ROOT / "assets" / "ui"
MANIFEST_FILE = ROOT / "data" / "poi-visuals.json"
POSTCARD_LIMIT = 110 * 1024
STAMP_LIMIT = 32 * 1024


def _flat_pixels(image):
    return image.get_flattened_data() if hasattr(image, "get_flattened_data") else image.getdata()


def load_catalog():
    """Always regenerate from the Node catalog so POI selection has one source of truth."""
    result = subprocess.run(
        ["node", "--input-type=module", "-e", """
            import fs from 'node:fs';
            import * as poi from './scripts/lib/poi-visuals-catalog.mjs';
            import { AUDIO_GUIDE_ALIASES } from './scripts/lib/pack2-validator.mjs';
            const records = JSON.parse(fs.readFileSync('data/pois.json')).records;
            const narratives = 'data/poi-narratives.json';
            const byId = fs.existsSync(narratives) ? JSON.parse(fs.readFileSync(narratives)).byId : {};
            console.log(JSON.stringify({
                schemaVersion: poi.POI_VISUALS_SCHEMA_VERSION,
                contentScope: poi.POI_VISUALS_CONTENT_SCOPE,
                factualSource: poi.POI_VISUALS_FACTUAL_SOURCE,
                aliases: AUDIO_GUIDE_ALIASES,
                ...poi.buildPoiVisualsCatalog(records, byId ?? {}),
            }));
        """],
        cwd=ROOT,
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if result.returncode:
        raise RuntimeError(f"Node 清册导出失败：{result.stderr.strip() or result.stdout.strip()}")
    catalog = json.loads(result.stdout)
    if len(catalog.get("postcards", [])) != 80 or len(catalog.get("stamps", [])) != 39:
        raise ValueError("包 4 清册必须精确包含 80 张明信片与 39 枚朱印")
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


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def png_bytes(image):
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def _commit_staged_writes(staged_writes):
    prepared = []
    committed = []
    temporary_paths = []
    errors = []
    failure = None

    def stage(target, suffix, content):
        with tempfile.NamedTemporaryFile(dir=target.parent, prefix=target.name + ".",
                                         suffix=suffix, delete=False) as handle:
            path = Path(handle.name)
            temporary_paths.append(path)
            handle.write(content)
            handle.flush()
        return path

    try:
        for path, content in staged_writes:
            target = Path(path)
            target.parent.mkdir(parents=True, exist_ok=True)
            temp = stage(target, ".tmp", content)
            backup = stage(target, ".bak", target.read_bytes()) if target.exists() else None
            prepared.append((target, temp, backup))

        for target, temp, backup in prepared:
            try:
                os.replace(temp, target)
            finally:
                # A wrapper may report failure after the rename completed.
                if not temp.exists():
                    committed.append((target, backup))
    except BaseException as exc:
        failure = exc
        for target, backup in reversed(committed):
            try:
                if backup is None:
                    target.unlink(missing_ok=True)
                else:
                    os.replace(backup, target)
            except Exception as error:
                errors.append(f"restore {target}: {error}")
        raise
    finally:
        for path in temporary_paths:
            try:
                path.unlink(missing_ok=True)
            except Exception as error:
                errors.append(f"remove {path}: {error}")
        if errors:
            details = RuntimeError("\n".join(errors))
            if failure is not None:
                raise failure from details
            raise details


def encode_webp(image, qualities, byte_limit):
    last = b""
    for quality in qualities:
        buffer = io.BytesIO()
        image.save(buffer, format="WEBP", quality=quality, method=6)
        last = buffer.getvalue()
        if len(last) <= byte_limit:
            return last, quality
    raise ValueError(f"WebP 在最低质量 {qualities[-1]} 仍为 {len(last)} bytes，超过上限 {byte_limit} bytes")


def center_crop_3x2(image):
    image = image.convert("RGB")
    width, height = image.size
    if width <= 0 or height <= 0:
        raise ValueError("明信片原图尺寸无效")
    if width / height > 1.5:
        crop_width = round(height * 1.5)
        left = (width - crop_width) // 2
        return image.crop((left, 0, left + crop_width, height))
    crop_height = round(width / 1.5)
    top = (height - crop_height) // 2
    return image.crop((0, top, width, top + crop_height))


def process_postcard(image):
    cropped = center_crop_3x2(image)
    output = cropped.resize((640, 426), Image.Resampling.LANCZOS)
    output = output.filter(ImageFilter.UnsharpMask(radius=0.8, percent=45, threshold=3))
    content, quality = encode_webp(output, (82, 78, 74, 70, 66, 62), POSTCARD_LIMIT)
    return {"image": output, "bytes": content, "quality": quality, "width": 640, "height": 426}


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
    """Flood only corner-connected white/near-white pixels; enclosed white details stay opaque."""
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


def process_stamp(image):
    source = image.convert("RGBA")
    if not has_transparent_border(source):
        source = remove_white_background(source)
    alpha = source.getchannel("A")
    bbox = alpha.getbbox()
    if not bbox:
        raise ValueError("朱印没有非透明内容，无法裁切")
    content = source.crop(bbox)
    # The longest dimension occupies 86%, leaving at least 7% safety space on both sides.
    scale = min(110 / content.width, 110 / content.height)
    resized = content.resize(
        (max(1, round(content.width * scale)), max(1, round(content.height * scale))),
        Image.Resampling.LANCZOS,
    )
    output = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    output.alpha_composite(resized, ((128 - resized.width) // 2, (128 - resized.height) // 2))
    content_bytes, quality = encode_webp(output, (86, 82, 78, 74, 70, 66), STAMP_LIMIT)
    return {"image": output, "bytes": content_bytes, "quality": quality, "width": 128, "height": 128}


def postcard_score(result):
    image = result["image"]
    gray = image.convert("L")
    sharpness = ImageStat.Stat(gray.filter(ImageFilter.FIND_EDGES)).mean[0]
    contrast = ImageStat.Stat(gray).stddev[0]
    width, height = image.size
    rim_x = max(1, round(width * 0.025))
    rim_y = max(1, round(height * 0.025))
    rims = [
        image.crop((0, 0, width, rim_y)), image.crop((0, height - rim_y, width, height)),
        image.crop((0, rim_y, rim_x, height - rim_y)), image.crop((width - rim_x, rim_y, width, height - rim_y)),
    ]
    pixels = [pixel for rim in rims for pixel in _flat_pixels(rim)]
    white_border = sum(min(pixel) >= 242 for pixel in pixels) / max(1, len(pixels))
    score = min(sharpness, 35) / 35 - abs(contrast - 54) / 90 - 2.5 * white_border
    return score, {"sharpness": sharpness, "contrast": contrast, "whiteBorderRatio": white_border}


def stamp_score(result):
    alpha = result["image"].getchannel("A")
    values = list(_flat_pixels(alpha))
    occupancy = sum(value >= 32 for value in values) / len(values)
    bbox = alpha.getbbox()
    center_x = (bbox[0] + bbox[2]) / 2 if bbox else 0
    center_y = (bbox[1] + bbox[3]) / 2 if bbox else 0
    center_offset = (abs(center_x - 64) + abs(center_y - 64)) / 128
    red_pixels = 0
    opaque_pixels = 0
    for red, green, blue, alpha_value in _flat_pixels(result["image"]):
        if alpha_value >= 32:
            opaque_pixels += 1
            if red >= 70 and red > green * 1.25 and red > blue * 1.20:
                red_pixels += 1
    red_ratio = red_pixels / max(1, opaque_pixels)
    if 0.28 <= occupancy <= 0.78:
        occupancy_score = 1 - abs(occupancy - 0.52) / 0.52
    else:
        occupancy_score = -min(1, min(abs(occupancy - 0.28), abs(occupancy - 0.78)))
    score = occupancy_score + max(0, 1 - center_offset * 8) + red_ratio
    return score, {"occupancy": occupancy, "centerOffset": center_offset, "vermilionRatio": red_ratio}


def resolve_reference_sha(item, reference_dir):
    ref_dir = Path(reference_dir)
    if not ref_dir.is_dir():
        raise FileNotFoundError(f"--reference-dir 目录不存在：{ref_dir}")
    ref_path = ref_dir / f"{item['safeId']}.png"
    if not ref_path.is_file():
        raise FileNotFoundError(f"缺少参考图（{item['id']}）：{ref_path}")
    return sha256(ref_path.read_bytes())


def selected_candidate(item, kind, model, cache_dir=CACHE_DIR, reference_sha=None):
    raw_dir = Path(cache_dir) / "raw" / kind / model
    if reference_sha:
        ref_tag = str(reference_sha)[:12]
        files = sorted(raw_dir.glob(f"{item['safeId']}-c*-ref-{ref_tag}.png"))
        if not files:
            raise FileNotFoundError(f"缺少 {kind}/{item['id']} 对应参考图 SHA ({ref_tag}) 的 {model} 候选原图：{raw_dir}")
    else:
        files = sorted(raw_dir.glob(item["safeId"] + "-c*.png"))
        if not files:
            raise FileNotFoundError(f"缺少 {kind}/{item['id']} 的 {model} 候选原图：{raw_dir}")
        ref_files = [file for file in files if "-ref-" in file.stem]
        if ref_files:
            files = ref_files
    best = None
    metrics = []
    for file in files:
        with Image.open(file) as source:
            result = process_postcard(source) if kind == "postcards" else process_stamp(source)
        score, details = postcard_score(result) if kind == "postcards" else stamp_score(result)
        metrics.append({"candidate": file.name, "score": score, **details})
        if best is None or score > best[0]:
            best = (score, result, file)
    return best[1], {"id": item["id"], "selected": best[2].name, "candidates": metrics}


def sha256(content):
    return hashlib.sha256(content).hexdigest()


def manifest_record(item, kind, result):
    relative = f"assets/ui/{kind}/{item['safeId']}.webp"
    return {
        "id": item["id"],
        "name": item["name"],
        "path": relative,
        "width": result["width"],
        "height": result["height"],
        "bytes": len(result["bytes"]),
        "sha256": sha256(result["bytes"]),
    }


def manifest_document(catalog, postcards, stamps, silhouettes=None):
    doc = {
        "schemaVersion": 1,
        "contentScope": "expressive-visual-only",
        "factualSource": "pois.json+PHOTO_LOOKOUTS",
        "aliases": catalog.get("aliases", {}),
        "postcards": postcards,
        "stamps": stamps,
    }
    if silhouettes is not None:
        doc["silhouettes"] = silhouettes
    return doc


def contact_sheet_bytes(entries, kind):
    columns = 4 if kind == "postcards" else 6
    cell_width, cell_height = (280, 220) if kind == "postcards" else (164, 184)
    rows = math.ceil(len(entries) / columns)
    sheet = Image.new("RGB", (columns * cell_width, 50 + rows * cell_height), "#202a2c")
    draw = ImageDraw.Draw(sheet)
    draw.text((16, 16), f"PACK4 {kind.upper()} | expressive visual only", fill="#f2e8d5")
    for index, (item, image) in enumerate(entries):
        x = (index % columns) * cell_width
        y = 50 + (index // columns) * cell_height
        if kind == "postcards":
            thumb = image.convert("RGB").resize((256, 171), Image.Resampling.LANCZOS)
            sheet.paste(thumb, (x + 12, y + 8))
        else:
            panel = Image.new("RGBA", (140, 140), "#1b302d")
            thumb = image.convert("RGBA").resize((128, 128), Image.Resampling.LANCZOS)
            panel.alpha_composite(thumb, (6, 6))
            sheet.paste(panel.convert("RGB"), (x + 12, y + 8))
        draw.text((x + 12, y + cell_height - 26), item["safeId"][:34], fill="#f2e8d5")
    return png_bytes(sheet)


def _load_existing_manifest(manifest_file):
    manifest_file = Path(manifest_file)
    if not manifest_file.is_file():
        return None
    return json.loads(manifest_file.read_text(encoding="utf-8"))


def _resolve_partial_postcard_items(catalog, ids_arg):
    raw_ids = [part.strip() for part in str(ids_arg).split(",") if part.strip()]
    if not raw_ids:
        raise ValueError("--ids 不得为空")
    by_key = {}
    for item in catalog["postcards"]:
        by_key[item["id"]] = item
        by_key[item["safeId"]] = item
    selected = []
    seen = set()
    for token in raw_ids:
        item = by_key.get(token)
        if item is None:
            raise ValueError(f"--ids 中存在未知明信片 ID：{token}")
        if item["id"] not in seen:
            seen.add(item["id"])
            selected.append(item)
    return selected


def pack_command(
    catalog,
    args,
    *,
    cache_dir=CACHE_DIR,
    assets_dir=ASSETS_DIR,
    manifest_file=MANIFEST_FILE,
    preview_dir=PREVIEW_DIR,
    reference_dir=None,
    catalog_file=None,
):
    cache_dir = Path(cache_dir)
    assets_dir = Path(assets_dir)
    manifest_file = Path(manifest_file)
    preview_dir = Path(preview_dir) if preview_dir is not None else None
    ref_dir_arg = reference_dir if reference_dir is not None else getattr(args, "reference_dir", None)
    ref_dir = Path(ref_dir_arg) if ref_dir_arg else None
    if ref_dir is not None and not ref_dir.is_dir():
        raise FileNotFoundError(f"--reference-dir 目录不存在：{ref_dir}")

    existing = _load_existing_manifest(manifest_file)
    preserved_silhouettes = existing.get("silhouettes") if isinstance(existing, dict) and "silhouettes" in existing else None

    ids_arg = getattr(args, "ids", None)
    if ids_arg:
        if not isinstance(existing, dict) or not isinstance(existing.get("postcards"), list) or not isinstance(existing.get("stamps"), list):
            raise FileNotFoundError(f"--ids 局部合并模式要求既有 manifest 存在且有效：{manifest_file}")
        targets = _resolve_partial_postcard_items(catalog, ids_arg)
        ref_shas = {
            item["safeId"]: resolve_reference_sha(item, ref_dir)
            for item in targets
        } if ref_dir is not None else {}

        staged_writes = [(catalog_file, json_bytes(catalog))] if catalog_file else []
        updated_by_id = {}
        selection_metrics = {}
        for item in targets:
            result, metrics = selected_candidate(
                item,
                "postcards",
                args.postcard_model,
                cache_dir=cache_dir,
                reference_sha=ref_shas.get(item["safeId"]),
            )
            selection_metrics[f"postcards:{item['id']}"] = metrics
            record = manifest_record(item, "postcards", result)
            staged_writes.append((assets_dir / "postcards" / f"{item['safeId']}.webp", result["bytes"]))
            updated_by_id[item["id"]] = record

        merged_postcards = [
            updated_by_id.get(entry["id"], entry)
            for entry in existing["postcards"]
        ]
        existing_ids = {entry["id"] for entry in existing["postcards"]}
        for item in targets:
            if item["id"] not in existing_ids:
                merged_postcards.append(updated_by_id[item["id"]])

        doc = manifest_document(
            {"aliases": existing.get("aliases", catalog.get("aliases", {}))},
            merged_postcards,
            existing["stamps"],
            silhouettes=preserved_silhouettes,
        )

        if preview_dir is not None:
            staged_writes.append((preview_dir / "partial-selection-metrics.json", json_bytes(selection_metrics)))
        staged_writes.append((manifest_file, json_bytes(doc)))
        _commit_staged_writes(staged_writes)
        print(f"pack4 局部合并完成：更新 {len(targets)} 张明信片，其余明信片、{len(existing['stamps'])} 枚朱印及 silhouettes 原样保留。")
        return doc

    models = {"postcards": args.postcard_model, "stamps": args.stamp_model}
    ref_shas = {}
    if ref_dir is not None:
        for kind in ("postcards", "stamps"):
            for item in catalog[kind]:
                if item["safeId"] not in ref_shas:
                    ref_shas[item["safeId"]] = resolve_reference_sha(item, ref_dir)

    staged_writes = [(catalog_file, json_bytes(catalog))] if catalog_file else []
    manifest_records = {"postcards": [], "stamps": []}
    preview_entries = {"postcards": [], "stamps": []}
    selection_metrics = {}
    for kind in ("postcards", "stamps"):
        for item in catalog[kind]:
            result, metrics = selected_candidate(
                item,
                kind,
                models[kind],
                cache_dir=cache_dir,
                reference_sha=ref_shas.get(item["safeId"]),
            )
            selection_metrics[f"{kind}:{item['id']}"] = metrics
            record = manifest_record(item, kind, result)
            staged_writes.append((assets_dir / kind / f"{item['safeId']}.webp", result["bytes"]))
            manifest_records[kind].append(record)
            preview_entries[kind].append((item, result["image"]))
    doc = manifest_document(
        catalog,
        manifest_records["postcards"],
        manifest_records["stamps"],
        silhouettes=preserved_silhouettes,
    )

    if preview_dir is not None:
        for kind in ("postcards", "stamps"):
            staged_writes.append((preview_dir / f"{kind}-contact-sheet.png", contact_sheet_bytes(preview_entries[kind], kind)))
        staged_writes.append((preview_dir / "selection-metrics.json", json_bytes(selection_metrics)))
    staged_writes.append((manifest_file, json_bytes(doc)))
    _commit_staged_writes(staged_writes)
    print(f"pack4 完成：{len(manifest_records['postcards'])} 张明信片 + {len(manifest_records['stamps'])} 枚朱印；manifest 与接触表已原子写出。")
    return doc


def _draw_label(draw, x, y, text, colour="#f4ead8"):
    draw.text((x, y), text, fill=colour)


def pilot_command(catalog):
    raw_root = PILOT_DIR / "raw"
    if not raw_root.is_dir():
        raise FileNotFoundError(f"缺少试跑原图目录：{raw_root}")
    item_by_safe = {}
    for kind, singular in (("postcards", "postcard"), ("stamps", "stamp")):
        for item in catalog[kind]:
            item_by_safe[(singular, item["safeId"])] = (kind, item)
    outputs = {CATALOG_FILE: json_bytes(catalog)}
    records = []
    for model_dir in sorted(path for path in raw_root.iterdir() if path.is_dir()):
        model = model_dir.name
        for file in sorted(model_dir.glob("*.png")):
            singular, separator, safe_id = file.stem.partition("-")
            if not separator or (singular, safe_id) not in item_by_safe:
                continue
            kind, item = item_by_safe[(singular, safe_id)]
            with Image.open(file) as source:
                result = process_postcard(source) if kind == "postcards" else process_stamp(source)
            output = PILOT_DIR / "processed" / model / f"{singular}-{safe_id}.webp"
            outputs[output] = result["bytes"]
            records.append({
                "id": item["id"], "safeId": safe_id, "kind": kind, "singular": singular,
                "model": model, "path": str(output.relative_to(ROOT)).replace(os.sep, "/"),
                "width": result["width"], "height": result["height"],
                "bytes": len(result["bytes"]), "quality": result["quality"],
            })
    if not records:
        raise ValueError("试跑目录没有可识别的 postcard-/stamp- PNG")
    models = sorted({record["model"] for record in records})
    postcard_rows = [[r for r in records if r["model"] == model and r["kind"] == "postcards"] for model in models]
    stamp_rows = [[r for r in records if r["model"] == model and r["kind"] == "stamps"] for model in models]
    width = 2020
    postcard_row_height = 486
    stamp_row_height = 250
    upper_height = 58 + len(models) * postcard_row_height
    height = upper_height + 58 + len(models) * stamp_row_height + 30
    sheet = Image.new("RGB", (width, height), "#172023")
    draw = ImageDraw.Draw(sheet)
    _draw_label(draw, 20, 18, "PACK4 PILOT | POSTCARDS | 640x426 WebP")
    for row_index, model in enumerate(models):
        y = 58 + row_index * postcard_row_height
        _draw_label(draw, 20, y + 190, model[:22])
        for column, record in enumerate(postcard_rows[row_index]):
            x = 210 + column * 595
            with Image.open(io.BytesIO(outputs[ROOT / record["path"]])) as image:
                preview = image.convert("RGB").resize((560, 373), Image.Resampling.LANCZOS)
            panel = Image.new("RGB", (576, 436), "#222b37")
            panel.paste(preview, (8, 8))
            sheet.paste(panel, (x, y))
            _draw_label(draw, x + 10, y + 390, f"{record['safeId']} | {record['bytes'] / 1024:.1f} KB | q{record['quality']}")
    stamp_top = upper_height
    _draw_label(draw, 20, stamp_top + 18, "PACK4 PILOT | VERMILION STAMPS | 128x128 transparent WebP")
    for row_index, model in enumerate(models):
        y = stamp_top + 58 + row_index * stamp_row_height
        _draw_label(draw, 20, y + 90, model[:22])
        for column, record in enumerate(stamp_rows[row_index]):
            x = 310 + column * 600
            panel = Image.new("RGBA", (560, 210), "#1b302d")
            with Image.open(io.BytesIO(outputs[ROOT / record["path"]])) as image:
                stamp = image.convert("RGBA")
            panel.alpha_composite(stamp, (20, 28))
            sheet.paste(panel.convert("RGB"), (x, y))
            _draw_label(draw, x + 175, y + 65, record["safeId"])
            _draw_label(draw, x + 175, y + 95, f"{record['bytes'] / 1024:.1f} KB | q{record['quality']}")
    outputs[PILOT_DIR / "pilot-compare-sheet.png"] = png_bytes(sheet)
    outputs[PILOT_DIR / "pilot-metrics.json"] = json_bytes({"count": len(records), "models": models, "records": records})
    _commit_staged_writes(outputs.items())
    print(f"pack4 试跑后处理完成：{len(records)} 张；对比图与 metrics 均仅写入 .openai-cache。")


def self_test():
    with tempfile.TemporaryDirectory(prefix="pack4-self-test-") as temporary:
        temporary = Path(temporary)
        postcard = Image.new("RGB", (1536, 1024), "#d8b58c")
        draw = ImageDraw.Draw(postcard)
        for index in range(12):
            draw.rectangle((index * 128, 360 + index * 9, index * 128 + 150, 1024), fill=(90 + index * 8, 110 + index * 5, 105 + index * 4))
        postcard_result = process_postcard(postcard)
        assert postcard_result["image"].size == (640, 426)
        assert len(postcard_result["bytes"]) <= POSTCARD_LIMIT
        with Image.open(io.BytesIO(postcard_result["bytes"])) as saved:
            assert saved.format == "WEBP" and saved.size == (640, 426)

        transparent = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
        draw = ImageDraw.Draw(transparent)
        draw.rectangle((180, 180, 844, 844), outline="#b93b2e", width=90)
        draw.ellipse((330, 330, 694, 694), fill="#c84b31")
        stamp_result = process_stamp(transparent)
        assert stamp_result["image"].size == (128, 128) and stamp_result["image"].mode == "RGBA"
        assert stamp_result["image"].getpixel((0, 0))[3] == 0
        assert len(stamp_result["bytes"]) <= STAMP_LIMIT
        with Image.open(io.BytesIO(stamp_result["bytes"])) as saved:
            assert saved.format == "WEBP" and saved.size == (128, 128)
            assert saved.convert("RGBA").getpixel((0, 0))[3] == 0

        white = Image.new("RGB", (1024, 1024), "white")
        draw = ImageDraw.Draw(white)
        draw.rectangle((200, 200, 824, 824), fill="#b93b2e")
        draw.rectangle((390, 390, 634, 634), fill="white")
        flood_result = process_stamp(white)
        assert flood_result["image"].getpixel((0, 0))[3] == 0
        assert flood_result["image"].getpixel((64, 64))[3] > 240, "封闭白色内孔不得被四角洪泛抠除"

        cream = Image.new("RGB", (512, 512), "#F5EFE6")
        draw = ImageDraw.Draw(cream)
        draw.rectangle((64, 64, 448, 448), fill="#E6DAC6")
        draw.rectangle((128, 128, 384, 384), fill="#b93b2e")
        draw.ellipse((192, 192, 320, 320), fill="#c84b31")
        cream_cut = remove_white_background(cream)
        assert cream_cut.getpixel((0, 0))[3] == 0, "米白底角点应抠透明"
        assert cream_cut.getpixel((32, 32))[3] == 0, "米白底外围像素应抠透明"
        assert cream_cut.getpixel((96, 96))[3] == 0, "与米白角点色差 <= 42 的暖米色邻域应被沿用 seed_rgb 抠透明"
        assert cream_cut.getpixel((256, 256)) == (200, 75, 49, 255), "朱砂主体应完好保留"
        cream_stamp = process_stamp(cream)
        assert cream_stamp["image"].getpixel((0, 0))[3] == 0
        assert cream_stamp["image"].getpixel((64, 64))[3] > 240
        assert cream_stamp["image"].getpixel((64, 64))[0] > 170

        dark_corners = Image.new("RGB", (128, 128), "#F5EFE6")
        draw = ImageDraw.Draw(dark_corners)
        draw.rectangle((0, 0, 24, 24), fill="#b93b2e")
        draw.rectangle((103, 103, 127, 127), fill="#2b1d1a")
        dark_cut = remove_white_background(dark_corners)
        assert dark_cut.getpixel((0, 0)) == (185, 59, 46, 255), "深红非白角不得被误抠"
        assert dark_cut.getpixel((127, 127)) == (43, 29, 26, 255), "深色非白角不得被误抠"
        assert dark_cut.getpixel((127, 0))[3] == 0, "浅色米白角及连通底色应正常抠除"
        assert dark_cut.getpixel((64, 64))[3] == 0, "由浅色角连通的米白区域应抠透明"

        all_dark = Image.new("RGB", (64, 64), "#b93b2e")
        all_dark_cut = remove_white_background(all_dark)
        for corner in ((0, 0), (63, 0), (0, 63), (63, 63)):
            assert all_dark_cut.getpixel(corner)[3] == 255, "全深红角点不得被误抠"

        item = {"id": "synthetic", "safeId": "synthetic", "name": "合成测试"}
        record = manifest_record(item, "postcards", postcard_result)
        document = manifest_document({"aliases": {}}, [record], [])
        manifest = temporary / "poi-visuals.json"
        atomic_write(manifest, json_bytes(document))
        loaded = json.loads(manifest.read_text(encoding="utf-8"))
        assert loaded["schemaVersion"] == 1 and loaded["contentScope"] == "expressive-visual-only"
        assert loaded["postcards"][0]["sha256"] == sha256(postcard_result["bytes"])
        assert loaded["postcards"][0]["bytes"] == len(postcard_result["bytes"])
    print("pack4 self-test: 640x426 WebP、128x128 透明 WebP、白底洪泛与 manifest 校验全部通过")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--pilot", action="store_true")
    mode.add_argument("--pack", action="store_true")
    mode.add_argument("--self-test", action="store_true")
    parser.add_argument("--postcard-model", default="gpt-image-2")
    parser.add_argument("--stamp-model", default="gpt-image-2")
    parser.add_argument("--ids", default=None, help="逗号分隔的明信片 ID，局部合并更新指定明信片并保留其余条目与 silhouettes")
    parser.add_argument("--reference-dir", default=None, help="参考图目录；指定时仅筛选文件名包含对应参考图 SHA 的候选原图")
    parser.add_argument("--cache-dir", default=str(CACHE_DIR))
    parser.add_argument("--assets-dir", default=str(ASSETS_DIR))
    parser.add_argument("--manifest-file", default=str(MANIFEST_FILE))
    parser.add_argument("--preview-dir", default=str(PREVIEW_DIR))
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    catalog = load_catalog()
    if args.pilot:
        pilot_command(catalog)
    else:
        pack_command(
            catalog,
            args,
            catalog_file=CATALOG_FILE,
            cache_dir=Path(args.cache_dir),
            assets_dir=Path(args.assets_dir),
            manifest_file=Path(args.manifest_file),
            preview_dir=Path(args.preview_dir),
            reference_dir=Path(args.reference_dir) if args.reference_dir else None,
        )


if __name__ == "__main__":
    main()
