"""Offline receipt checks. The collector supplies trusted inputs separately.

validate_receipt(raw, expected, dispatch, root) raises ValueError on rejection.
seal(expected, dispatches, receipts, roots, reviews) takes provider-keyed maps.
raw and receipts values are original UTF-8 JSON bytes or strings. Each root
contains that provider's images. expected contains batch, version, commit,
build_sha256 and release_sha256. See the fixture in r20-blind.test.mjs.
Reviews bind human checks to the original bytes, including image digests.
Only the collector may supply dispatches and reviews. Hashes cannot establish
independence, provenance or correspondence between narrative and screenshots.
"""

import hashlib
import io
import json
import math
import re
import stat
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path, PureWindowsPath

from PIL import Image


PROVIDERS = ("Codex", "Gemini", "Kimi")
INPUTS = {"desktop": "mouse", "mobile": "touch"}


def _require(condition, field):
    if not condition:
        raise ValueError(field)


def _unique(pairs):
    result = {}
    for key, value in pairs:
        _require(key not in result, "duplicate key")
        result[key] = value
    return result


def _finite(value):
    number = float(value)
    _require(math.isfinite(number), "nonfinite")
    _require(Decimal(value) == Decimal(str(number)), "lossy number")
    return number


def _score(value):
    _require(type(value) in (int, float) and 0 <= value <= 100, "score")


def _strings(obj, *fields):
    _require(isinstance(obj, dict), "object")
    for field in fields:
        value = obj.get(field)
        _require(isinstance(value, str) and value.strip(), field)


def _timestamp(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    _require(dt.utcoffset() == timezone.utc.utcoffset(dt), "UTC")
    return dt


def _size(value):
    _require(isinstance(value, list) and len(value) == 2 and
             all(type(n) is int and n > 0 for n in value), "dimensions")


def _image(root, shot):
    _strings(shot, "path", "sha256")
    _size(shot.get("size"))
    parts = shot["path"].replace(chr(92), "/").split("/")
    path = Path(root).absolute()
    for component in parts:
        _require(component not in ("", ".", "..") and ":" not in component
                 and not component.endswith((" ", "."))
                 and not PureWindowsPath(component).is_reserved(), "path")
        path /= component
    for entry in (*reversed(path.parents), path):
        info = entry.lstat()
        _require(not stat.S_ISLNK(info.st_mode) and
                 not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                 "link")
    _require(stat.S_ISREG(info.st_mode) and info.st_size > 0 and info.st_nlink == 1, "image")
    data = path.read_bytes()
    _require(hashlib.sha256(data).hexdigest() == shot["sha256"], "image digest")
    with Image.open(io.BytesIO(data), formats=("PNG", "JPEG", "WEBP")) as image:
        _require(list(image.size) == shot["size"], "image dimensions")
        image.verify()
    with Image.open(io.BytesIO(data), formats=("PNG", "JPEG", "WEBP")) as image:
        image.load()


def _validate(raw, expected, dispatch, root):
    if isinstance(raw, str):
        raw = raw.encode("utf-8")
    _require(isinstance(raw, bytes), "raw")
    doc = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique,
                     parse_float=_finite, parse_constant=_finite)
    _strings(expected, "batch", "version", "commit", "build_sha256", "release_sha256")
    for field in ("build_sha256", "release_sha256"):
        _require(re.fullmatch("[0-9a-f]{64}", expected[field]), field)
    _strings(dispatch, "provider", "model", "session", "code", "prompt_sha256",
             "started_at", "ended_at")
    _require(dispatch["provider"] in PROVIDERS and dispatch.get("level") == "medium", "family")
    full_model = dispatch["model"].lower()
    model = full_model.rsplit("/", 1)[-1]
    prefixes = {"Codex": ("gpt", "codex"), "Gemini": ("gemini",),
                "Kimi": ("kimi", "k2", "k3", "moonshot")}
    matches = model.startswith(prefixes[dispatch["provider"]])
    if dispatch["provider"] == "Kimi" and full_model.startswith("kimi/"):
        # A namespace must not override an explicit competing family.
        matches = bool(model.strip()) and not model.startswith(
            prefixes["Codex"] + prefixes["Gemini"] + ("claude",))
    _require(matches, "model family")
    _require(re.fullmatch("[0-9a-f]{64}", dispatch["prompt_sha256"]), "prompt")
    _require(_timestamp(dispatch["started_at"]) < _timestamp(dispatch["ended_at"]), "time")
    _require(dispatch.get("identity") == expected, "dispatch identity")
    _require(isinstance(doc, dict) and doc.get("dispatch") == dispatch, "dispatch")
    _score(doc.get("total"))
    devices = doc.get("devices")
    _require(isinstance(devices, dict) and devices.keys() == INPUTS.keys(), "devices")
    seen = set()
    for name, method in INPUTS.items():
        device = devices[name]
        _strings(device, "action", "observation", "reproduction")
        _require(device.get("input") == method and device.get("mode") in
                 ("real", "emulated"), "input")
        _size(device.get("viewport"))
        for phase in ("before", "after"):
            _require(device.get(phase) == expected and
                     dispatch.get("checks", {}).get(name, {}).get(phase) == expected, phase)
        if "score" in device:
            _score(device["score"])
        shots = device.get("screenshots")
        _require(isinstance(shots, list) and shots, "screenshots")
        for shot in shots:
            _image(root, shot)
            _require(shot["sha256"] not in seen, "duplicate screenshot")
            seen.add(shot["sha256"])
    return {"total": doc["total"], "devices": devices,
            "sha256": hashlib.sha256(raw).hexdigest()}


def validate_receipt(raw, expected, dispatch, root):
    """Return verified evidence to the collector. Never infer a missing total."""
    try:
        return _validate(raw, expected, dispatch, root)
    except (OSError, TypeError, AttributeError, KeyError, OverflowError, RecursionError,
            SyntaxError, InvalidOperation, Image.DecompressionBombError) as exc:
        raise ValueError("invalid evidence") from exc


def seal(expected, dispatches, receipts, roots, reviews):
    """Recheck every original. Never expose scores for an incomplete batch."""
    pending = {"status": "INCOMPLETE", "warnings": []}
    families = set(PROVIDERS)
    if any(not isinstance(m, dict) or m.keys() != families
           for m in (dispatches, receipts, roots)):
        return pending
    results, owners = {}, {}
    sessions, codes = set(), set()
    try:
        for family in PROVIDERS:
            ticket = dispatches[family]
            result = validate_receipt(receipts[family], expected, ticket, roots[family])
            _require(ticket["provider"] == family, "family")
            _require(ticket["session"] not in sessions and ticket["code"] not in codes,
                     "duplicate credential")
            sessions.add(ticket["session"])
            codes.add(ticket["code"])
            results[family] = result
            for device in result["devices"].values():
                for shot in device["screenshots"]:
                    owners.setdefault(shot["sha256"], []).append(family)
    except ValueError as exc:
        pending["reason"] = str(exc)
        return pending

    duplicates = {digest: names for digest, names in owners.items() if len(names) > 1}
    pending["warnings"] = [{"duplicate_sha256": key, "providers": names}
                           for key, names in duplicates.items()]
    if not isinstance(reviews, dict) or reviews.keys() != families:
        return pending
    for family, result in results.items():
        review = reviews[family]
        if not isinstance(review, dict) or review.get("sha256") != result["sha256"]:
            return pending
        if any(review.get(key) is not True for key in ("authentic", "independent", "matched")):
            return pending
        required = sorted(key for key, names in duplicates.items() if family in names)
        if review.get("confirmed_duplicates", []) != required:
            return pending
    verdict = "PASS" if all(r["total"] >= 80 for r in results.values()) else "FAIL"
    return {"status": verdict, "warnings": pending["warnings"], "results": results}
