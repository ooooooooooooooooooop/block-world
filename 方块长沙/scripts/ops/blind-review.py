#!/usr/bin/env python3
"""Offline three-source blind review CLI (`prepare`, `ingest`, `seal`).

来源 (Source):
  R20 工具与门禁提速设计 (`研究资料/artifacts/r20-85plus-polish-20261225/brain-tools-speedup.md` WP-G)，
  依赖 `scripts/lib/r20_blind.py` (`PROVIDERS`, `INPUTS`, `validate_receipt`, `seal`)。

适用边界 (Scope & Applicability):
  1. 仅用于 Codex / Gemini / Kimi (`level="medium"`) 三源公网独立盲测的离线准备、只增不覆收集与独立封存；
  2. 工具不自动派发会话、不代评；调度者须为各源提供独立空目录与全新浏览器资料；
  3. 机器票（如 fast-gate）与主观盲测验收分开存放，互不替代；
  4. 三源必须各自独立 `>= 80` 才可判定 `PASS`，严禁平均、加权、挑高分或跨批补齐。

失效条件 (Invalidation Conditions):
  1. 目标 `version`、`commit`、`build-info.json` 或 `release-manifest.json` 发生任何变化时，当前批次立即失效，必须重开新批次；
  2. 提示材料或回执发生提示泄漏（源码、历史分、通过阈值、他源评语、提示性攻略）时失效；
  3. 存在路径越界、符号链接/重解析点/硬链接别名、空图/损图、凭证复用、错版或中途换版时拒绝接收；
  4. 缺任一来源、缺人工复核（`authentic`/`independent`/`matched`）或跨源重复图未获双方人工确认时，只能输出 `INCOMPLETE` 且禁止暴露分数。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import stat
import sys
import tempfile
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path, PureWindowsPath
from typing import Any

_LIB_DIR = Path(__file__).resolve().parents[1] / "lib"
if str(_LIB_DIR) not in sys.path:
    sys.path.insert(0, str(_LIB_DIR))

from r20_blind import INPUTS, PROVIDERS, seal as blind_seal, validate_receipt  # noqa: E402

DEFAULT_PUBLIC_URL = "https://play.wurank.top/"
_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")

# Patterns that must never appear in blind-review prompts or leaked into receipts.
_LEAKAGE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("source_path", re.compile(r"(?:^|[\s`'\"(])(?:src|scripts/lib|scripts/gates|scripts/ops|scripts/guard)/[A-Za-z0-9_./-]+", re.IGNORECASE)),
    ("internal_symbol", re.compile(r"\b(?:validate_receipt|r20_blind|fast-gate(?:-core)?|setTestTime|__game|pointLights)\b")),
    ("threshold_hint", re.compile(r"(?:>=\s*80\b|80\s*分|及格线|pass\s*threshold|挑高分|加权平均)", re.IGNORECASE)),
    ("historical_or_peer_leak", re.compile(r"(?:历史分|历史版本评分|其他评语|其他来源评分|通关攻略|参考答案|walkthrough|cheat\s*sheet)", re.IGNORECASE)),
)


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    content = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(content)
        os.replace(tmp_path, path)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _ensure_no_link(path: Path) -> os.stat_result:
    resolved_check = path.absolute()
    for entry in (*reversed(resolved_check.parents), resolved_check):
        if not entry.exists() and not entry.is_symlink():
            continue
        info = entry.lstat()
        if stat.S_ISLNK(info.st_mode):
            raise ValueError(f"link rejected: {entry}")
        if getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0):
            raise ValueError(f"reparse point rejected: {entry}")
    return resolved_check.lstat()


def _safe_rel_path(rel: str) -> Path:
    if not isinstance(rel, str) or not rel.strip():
        raise ValueError("empty relative path")
    parts = rel.replace("\\", "/").split("/")
    for part in parts:
        if (
            part in ("", ".", "..")
            or ":" in part
            or part.endswith((" ", "."))
            or PureWindowsPath(part).is_reserved()
        ):
            raise ValueError(f"unsafe relative path: {rel}")
    return Path(*parts)


def detect_prompt_leakage(text: str) -> list[str]:
    """Return list of matched leakage rule names if any forbidden hint/source is found."""
    hits: list[str] = []
    for label, pattern in _LEAKAGE_PATTERNS:
        if pattern.search(text):
            hits.append(label)
    return hits


def _assert_no_leakage(text: str, context: str) -> None:
    hits = detect_prompt_leakage(text)
    if hits:
        raise ValueError(f"prompt leakage detected in {context}: {', '.join(hits)}")


def _load_bytes_from_source(source: str, offline: bool) -> bytes:
    if source.startswith(("http://", "https://")):
        if offline:
            raise ValueError(f"network fetch forbidden in --offline mode: {source}")
        req = urllib.request.Request(source, headers={"User-Agent": "block-changsha-blind-review/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return resp.read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ValueError(f"failed to fetch {source}: {exc}") from exc
    path = Path(source)
    if not path.is_file():
        raise ValueError(f"missing file: {source}")
    info = _ensure_no_link(path)
    if not stat.S_ISREG(info.st_mode) or info.st_size <= 0:
        raise ValueError(f"invalid file: {source}")
    return path.read_bytes()


def _build_neutral_prompt(url: str, code: str, expected: dict[str, str], extra_note: str | None = None) -> str:
    lines = [
        "【独立公网盲测任务】",
        f"公网入口：{url}",
        f"本次随机回执码：{code}",
        "",
        "请使用全新空目录与独立浏览器资料进行自由试玩（桌面端使用鼠标，移动端使用触控；须明确标注 real 或 emulated）。",
        "任务要求：",
        "1. 在桌面端（mouse）与移动端（touch）分别独立体验，记录视口尺寸、输入方式、模式（real/emulated）、操作动作、实际现象与可复现问题。",
        "2. 分别在两端试玩前后核对页面身份摘要，并附上原始截图（PNG/JPEG/WEBP，非空、无裁剪伪造）。",
        "3. 按 0–100 有限数值给出独立总分（严禁布尔值、NaN 或 Infinity），如另行给出端分请如实列出。",
        "4. 回执 JSON 须包含：",
        f"   - dispatch.code = {code!r}, dispatch.level = 'medium'",
        f"   - dispatch.identity 与两端 before/after 均须严格匹配：",
        f"     batch={expected['batch']}, version={expected['version']}, commit={expected['commit']},",
        f"     build_sha256={expected['build_sha256']}, release_sha256={expected['release_sha256']}",
        "   - devices.desktop (input='mouse') 与 devices.mobile (input='touch') 的 action, observation, reproduction, viewport, screenshots[{path, size, sha256}]",
    ]
    if extra_note:
        _assert_no_leakage(extra_note, "extra_note")
        lines.extend(["", f"补充说明：{extra_note.strip()}"])
    prompt = "\n".join(lines) + "\n"
    _assert_no_leakage(prompt, "generated_prompt")
    return prompt


def _validate_single_segment(name: str, field: str) -> str:
    if not isinstance(name, str) or not name or "\x00" in name:
        raise ValueError(f"unsafe {field}: {name!r}")
    if (
        name in (".", "..")
        or "/" in name
        or "\\" in name
        or ":" in name
        or ".." in name
        or name.endswith((" ", "."))
        or PureWindowsPath(name).is_reserved()
    ):
        raise ValueError(f"unsafe {field}: {name!r}")
    return name


def _doc_str(doc: dict[str, Any], key: str) -> str:
    val = doc.get(key)
    return val.strip() if isinstance(val, str) else ""


def _resolve_expected_identity(args: argparse.Namespace) -> tuple[dict[str, str], dict[str, Any]]:
    base_url = (args.url or DEFAULT_PUBLIC_URL).strip()
    if not base_url:
        raise ValueError("missing public url")
    base_prefix = base_url.rstrip("/")

    build_raw: bytes | None = None
    release_raw: bytes | None = None

    build_src = args.build_info or (None if args.offline else f"{base_prefix}/build-info.json")
    if build_src:
        build_raw = _load_bytes_from_source(build_src, args.offline)
    release_src = args.release_manifest or (None if args.offline else f"{base_prefix}/release-manifest.json")
    if release_src:
        release_raw = _load_bytes_from_source(release_src, args.offline)

    build_doc = json.loads(build_raw.decode("utf-8")) if build_raw is not None else {}
    release_doc = json.loads(release_raw.decode("utf-8")) if release_raw is not None else {}
    if not isinstance(build_doc, dict) or not isinstance(release_doc, dict):
        raise ValueError("build-info and release-manifest must be JSON objects")

    build_ver = _doc_str(build_doc, "productVersion") or _doc_str(build_doc, "version")
    release_ver = _doc_str(release_doc, "productVersion") or _doc_str(release_doc, "version")
    if build_ver and release_ver and build_ver != release_ver:
        raise ValueError(f"version mismatch between build-info and release-manifest: {build_ver} != {release_ver}")

    build_commit = _doc_str(build_doc, "commit")
    release_commit = _doc_str(release_doc, "commit")
    if build_commit and release_commit and build_commit != release_commit:
        raise ValueError(f"commit mismatch between build-info and release-manifest: {build_commit} != {release_commit}")

    version = (args.version or "").strip() or build_ver or release_ver
    commit = (args.commit or "").strip() or build_commit or release_commit
    build_sha256 = (args.build_sha256 or (_sha256_hex(build_raw) if build_raw is not None else "")).strip().lower()
    release_sha256 = (args.release_sha256 or (_sha256_hex(release_raw) if release_raw is not None else "")).strip().lower()
    batch = (args.batch or f"r20-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{secrets.token_hex(4)}").strip()

    expected = {
        "batch": batch,
        "version": version,
        "commit": commit,
        "build_sha256": build_sha256,
        "release_sha256": release_sha256,
    }
    for key in ("batch", "version", "commit"):
        if not expected[key]:
            raise ValueError(f"missing required identity field: {key}")
    for key in ("build_sha256", "release_sha256"):
        if not _HEX64_RE.fullmatch(expected[key]):
            raise ValueError(f"invalid sha256 identity field: {key}")

    summary = {
        "url": base_url,
        "build_info_summary": {
            "productVersion": build_doc.get("productVersion"),
            "version": build_doc.get("version"),
            "commit": build_doc.get("commit"),
            "builtAt": build_doc.get("builtAt"),
            "rawSourceVerified": build_doc.get("rawSourceVerified"),
        },
        "release_manifest_summary": {
            "productVersion": release_doc.get("productVersion"),
            "version": release_doc.get("version"),
            "commit": release_doc.get("commit"),
            "generatedAt": release_doc.get("generatedAt"),
            "moduleCount": len(release_doc.get("modules", {})) if isinstance(release_doc.get("modules"), dict) else None,
        },
    }
    return expected, summary


def cmd_prepare(args: argparse.Namespace) -> int:
    expected, summary = _resolve_expected_identity(args)
    _validate_single_segment(expected["version"], "version")
    _validate_single_segment(expected["batch"], "batch")
    out_root = Path(args.out_dir).resolve()
    batch_dir = (out_root / expected["version"] / expected["build_sha256"][:12] / expected["batch"]).resolve()
    if not batch_dir.is_relative_to(out_root):
        raise ValueError(f"batch_dir escapes out_dir: {batch_dir}")
    if batch_dir.exists():
        raise ValueError(f"batch directory already exists (overwrite forbidden): {batch_dir}")

    prompts_meta: dict[str, dict[str, str]] = {}
    codes: dict[str, str] = {}
    prompt_texts: dict[str, str] = {}

    for provider in PROVIDERS:
        code = f"{provider.lower()}-{secrets.token_hex(6)}"
        prompt_text = _build_neutral_prompt(summary["url"], code, expected, args.extra_note)
        codes[provider] = code
        prompt_texts[provider] = prompt_text
        prompts_meta[provider] = {
            "file": f"prompts/{provider}/prompt.txt",
            "sha256": _sha256_hex(prompt_text.encode("utf-8")),
        }

    batch_dir.mkdir(parents=True, exist_ok=False)
    (batch_dir / "ingested").mkdir(parents=True, exist_ok=True)
    (batch_dir / "sealed").mkdir(parents=True, exist_ok=True)

    _write_json(batch_dir / "expected.json", expected)
    for provider in PROVIDERS:
        p_file = batch_dir / "prompts" / provider / "prompt.txt"
        p_file.parent.mkdir(parents=True, exist_ok=True)
        p_file.write_text(prompt_texts[provider], encoding="utf-8")

    meta = {
        "schema": "r20-blind-batch-v1",
        "prepared_at": _utc_now_iso(),
        "url": summary["url"],
        "expected": expected,
        "codes": codes,
        "prompts": prompts_meta,
        "build_info_summary": summary["build_info_summary"],
        "release_manifest_summary": summary["release_manifest_summary"],
    }
    _write_json(batch_dir / "batch_meta.json", meta)

    print(json.dumps({
        "status": "PREPARED",
        "batch_dir": str(batch_dir),
        "expected": expected,
        "prompts": prompts_meta,
        "codes": codes,
    }, ensure_ascii=False))
    return 0


def _load_batch_context(batch_dir: Path) -> tuple[dict[str, str], dict[str, Any]]:
    expected_path = batch_dir / "expected.json"
    meta_path = batch_dir / "batch_meta.json"
    if not expected_path.is_file() or not meta_path.is_file():
        raise ValueError(f"invalid batch_dir (missing expected.json or batch_meta.json): {batch_dir}")
    expected = _read_json(expected_path)
    meta = _read_json(meta_path)
    if meta.get("expected") != expected:
        raise ValueError("batch_meta expected mismatch")
    return expected, meta


def cmd_ingest(args: argparse.Namespace) -> int:
    batch_dir = Path(args.batch_dir).resolve()
    provider = args.provider
    if provider not in PROVIDERS:
        raise ValueError(f"unsupported provider: {provider}")

    expected, meta = _load_batch_context(batch_dir)

    target_dir = batch_dir / "ingested" / provider
    if target_dir.exists() and any(target_dir.iterdir()):
        raise ValueError(f"overwrite rejected: {provider} already ingested at {target_dir}")

    receipt_path = Path(args.receipt)
    dispatch_path = Path(args.dispatch)
    images_dir = Path(args.images_dir)

    r_info = _ensure_no_link(receipt_path)
    d_info = _ensure_no_link(dispatch_path)
    _ensure_no_link(images_dir)
    if not stat.S_ISREG(r_info.st_mode) or r_info.st_size <= 0:
        raise ValueError("invalid receipt file")
    if not stat.S_ISREG(d_info.st_mode) or d_info.st_size <= 0:
        raise ValueError("invalid dispatch file")
    if not images_dir.is_dir():
        raise ValueError("invalid images_dir")

    raw_bytes = receipt_path.read_bytes()
    raw_text = raw_bytes.decode("utf-8")
    dispatch_raw_text = dispatch_path.read_text(encoding="utf-8")
    dispatch = json.loads(dispatch_raw_text)
    if not isinstance(dispatch, dict):
        raise ValueError("dispatch must be a JSON object")
    if dispatch.get("provider") != provider:
        raise ValueError(f"dispatch provider mismatch: expected {provider}, got {dispatch.get('provider')!r}")

    _assert_no_leakage(raw_text, "receipt")
    _assert_no_leakage(dispatch_raw_text, "dispatch")

    if args.prompt_file:
        p_path = Path(args.prompt_file)
        _ensure_no_link(p_path)
        p_bytes = p_path.read_bytes()
        _assert_no_leakage(p_bytes.decode("utf-8"), "prompt_file")
        if _sha256_hex(p_bytes) != meta["prompts"][provider]["sha256"]:
            raise ValueError("prompt_file sha256 mismatch against prepared prompt")

    expected_prompt_sha = meta["prompts"][provider]["sha256"]
    if dispatch.get("prompt_sha256") != expected_prompt_sha:
        raise ValueError("prompt_sha256 mismatch (potential prompt substitution or leakage)")
    expected_code = meta["codes"][provider]
    if dispatch.get("code") != expected_code:
        raise ValueError("dispatch code mismatch against prepared batch code")

    # Reject duplicate session/code credentials across already-ingested providers.
    ingested_root = batch_dir / "ingested"
    existing_image_owners: dict[str, list[str]] = {}
    if ingested_root.is_dir():
        for other_dir in sorted(ingested_root.iterdir()):
            if not other_dir.is_dir() or other_dir.name == provider:
                continue
            other_dispatch_file = other_dir / "dispatch.json"
            other_record_file = other_dir / "ingest_record.json"
            if other_dispatch_file.is_file():
                other_dispatch = _read_json(other_dispatch_file)
                if other_dispatch.get("session") == dispatch.get("session"):
                    raise ValueError(f"duplicate session credential across providers: {other_dir.name}")
                if other_dispatch.get("code") == dispatch.get("code"):
                    raise ValueError(f"duplicate code credential across providers: {other_dir.name}")
            if other_record_file.is_file():
                other_rec = _read_json(other_record_file)
                for dev_summary in other_rec.get("devices", {}).values():
                    for shot in dev_summary.get("screenshots", []):
                        existing_image_owners.setdefault(shot["sha256"], []).append(other_dir.name)

    verified = validate_receipt(raw_bytes, expected, dispatch, images_dir)

    cross_duplicates: list[dict[str, Any]] = []
    device_records: dict[str, Any] = {}
    copied_rel_paths: list[Path] = []
    for dev_name in INPUTS:
        dev = verified["devices"][dev_name]
        shots_summary = []
        for shot in dev["screenshots"]:
            rel = _safe_rel_path(shot["path"])
            copied_rel_paths.append(rel)
            if shot["sha256"] in existing_image_owners:
                cross_duplicates.append({
                    "sha256": shot["sha256"],
                    "device": dev_name,
                    "other_providers": sorted(set(existing_image_owners[shot["sha256"]])),
                    "needs_manual_review": True,
                })
            shots_summary.append({
                "path": shot["path"],
                "size": shot["size"],
                "sha256": shot["sha256"],
            })
        device_records[dev_name] = {
            "viewport": dev["viewport"],
            "input": dev["input"],
            "mode": dev["mode"],
            "action": dev["action"],
            "observation": dev["observation"],
            "reproduction": dev["reproduction"],
            "before": dev["before"],
            "after": dev["after"],
            "screenshots": shots_summary,
        }
        if "score" in dev:
            device_records[dev_name]["score"] = dev["score"]

    # Stage atomically in a sibling temp dir, then move/populate target_dir.
    staging_parent = batch_dir / "ingested"
    staging_parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f".stage-{provider}-", dir=str(staging_parent)) as tmp_dir:
        stage = Path(tmp_dir)
        (stage / "receipt.json").write_bytes(raw_bytes)
        _write_json(stage / "dispatch.json", dispatch)
        images_dst = stage / "images"
        images_dst.mkdir(parents=True, exist_ok=True)
        for rel in copied_rel_paths:
            src_img = images_dir / rel
            dst_img = images_dst / rel
            dst_img.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src_img, dst_img)

        record = {
            "schema": "r20-blind-ingest-v1",
            "ingested_at": _utc_now_iso(),
            "provider": provider,
            "receipt_sha256": verified["sha256"],
            "dispatch_summary": {
                "provider": dispatch["provider"],
                "model": dispatch["model"],
                "level": dispatch["level"],
                "session": dispatch["session"],
                "code": dispatch["code"],
                "prompt_sha256": dispatch["prompt_sha256"],
                "started_at": dispatch["started_at"],
                "ended_at": dispatch["ended_at"],
            },
            "devices": device_records,
            "cross_source_duplicates": cross_duplicates,
        }
        _write_json(stage / "ingest_record.json", record)

        if target_dir.exists():
            if any(target_dir.iterdir()):
                raise ValueError(f"overwrite rejected: {target_dir}")
            target_dir.rmdir()
        shutil.move(str(stage), str(target_dir))

    print(json.dumps({
        "status": "INGESTED",
        "provider": provider,
        "target_dir": str(target_dir),
        "receipt_sha256": verified["sha256"],
        "cross_source_duplicates": cross_duplicates,
    }, ensure_ascii=False))
    return 0


def _load_reviews(args: argparse.Namespace) -> dict[str, Any] | None:
    if args.reviews:
        r_path = Path(args.reviews)
        r_info = _ensure_no_link(r_path)
        if not stat.S_ISREG(r_info.st_mode) or r_info.st_size <= 0:
            raise ValueError(f"invalid reviews file: {r_path}")
        data = _read_json(r_path)
        if not isinstance(data, dict):
            raise ValueError("--reviews must be a JSON object keyed by provider")
        return data
    if args.review_dir:
        rdir = Path(args.review_dir)
        if rdir.exists() or rdir.is_symlink():
            _ensure_no_link(rdir)
        out: dict[str, Any] = {}
        for provider in PROVIDERS:
            p = rdir / f"{provider}.json"
            if p.exists() or p.is_symlink():
                p_info = _ensure_no_link(p)
                if not stat.S_ISREG(p_info.st_mode) or p_info.st_size <= 0:
                    raise ValueError(f"invalid review file: {p}")
                out[provider] = _read_json(p)
        return out if out else None
    return None


def _load_ingested_provider_for_seal(
    batch_dir: Path, provider: str, meta: dict[str, Any]
) -> tuple[bytes | None, dict[str, Any] | None, Path | None, str | None]:
    pdir = batch_dir / "ingested" / provider
    if not pdir.exists() and not pdir.is_symlink():
        return None, None, None, None
    try:
        _ensure_no_link(pdir)
        r_file = pdir / "receipt.json"
        d_file = pdir / "dispatch.json"
        rec_file = pdir / "ingest_record.json"
        img_root = pdir / "images"

        if not r_file.exists() or not d_file.exists() or not rec_file.exists() or not img_root.exists():
            return None, None, None, f"incomplete_ingested_artifacts:{provider}"

        r_info = _ensure_no_link(r_file)
        d_info = _ensure_no_link(d_file)
        rec_info = _ensure_no_link(rec_file)
        img_info = _ensure_no_link(img_root)
        if not stat.S_ISREG(r_info.st_mode) or r_info.st_size <= 0:
            return None, None, None, f"invalid_receipt_file:{provider}"
        if not stat.S_ISREG(d_info.st_mode) or d_info.st_size <= 0:
            return None, None, None, f"invalid_dispatch_file:{provider}"
        if not stat.S_ISREG(rec_info.st_mode) or rec_info.st_size <= 0:
            return None, None, None, f"invalid_ingest_record:{provider}"
        if not stat.S_ISDIR(img_info.st_mode):
            return None, None, None, f"invalid_images_dir:{provider}"

        raw_receipt = r_file.read_bytes()
        dispatch_doc = _read_json(d_file)
        ingest_rec = _read_json(rec_file)
        if not isinstance(dispatch_doc, dict) or not isinstance(ingest_rec, dict):
            return None, None, None, f"invalid_ingested_json:{provider}"

        if _sha256_hex(raw_receipt) != ingest_rec.get("receipt_sha256"):
            return None, None, None, f"receipt_sha256_mismatch:{provider}"

        expected_code = meta.get("codes", {}).get(provider)
        expected_prompt_sha = meta.get("prompts", {}).get(provider, {}).get("sha256")
        if dispatch_doc.get("code") != expected_code:
            return None, None, None, f"dispatch_code_mismatch:{provider}"
        if dispatch_doc.get("prompt_sha256") != expected_prompt_sha:
            return None, None, None, f"dispatch_prompt_sha256_mismatch:{provider}"

        return raw_receipt, dispatch_doc, img_root, None
    except (ValueError, OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        return None, None, None, f"seal_integrity_error:{provider}:{exc}"


def cmd_seal(args: argparse.Namespace) -> int:
    batch_dir = Path(args.batch_dir).resolve()
    expected, meta = _load_batch_context(batch_dir)

    dispatches: dict[str, Any] = {}
    receipts: dict[str, bytes] = {}
    roots: dict[str, Path] = {}
    integrity_reason: str | None = None

    for provider in PROVIDERS:
        raw_receipt, dispatch_doc, img_root, err = _load_ingested_provider_for_seal(batch_dir, provider, meta)
        if err is not None:
            integrity_reason = err
            break
        if raw_receipt is not None and dispatch_doc is not None and img_root is not None:
            receipts[provider] = raw_receipt
            dispatches[provider] = dispatch_doc
            roots[provider] = img_root

    if integrity_reason is not None:
        verdict = {"status": "INCOMPLETE", "reason": integrity_reason, "warnings": []}
    else:
        reviews = _load_reviews(args)
        verdict = blind_seal(expected, dispatches, receipts, roots, reviews)

    report: dict[str, Any] = {
        "schema": "r20-blind-seal-v1",
        "sealed_at": _utc_now_iso(),
        "expected": expected,
        "separation_notice": "machine_gate_and_subjective_blind_review_are_independent",
        "status": verdict["status"],
        "warnings": verdict.get("warnings", []),
    }
    if "reason" in verdict:
        report["reason"] = verdict["reason"]
    if verdict["status"] in ("PASS", "FAIL") and "results" in verdict:
        # Expose per-provider raw totals and per-device evidence only; never average/weight/pick max.
        report["results"] = verdict["results"]

    out_path = Path(args.out).resolve() if args.out else (batch_dir / "sealed" / "seal-report.json")
    _write_json(out_path, report)

    print(json.dumps(report, ensure_ascii=False))
    if verdict["status"] == "PASS":
        return 0
    if verdict["status"] == "FAIL":
        return 1
    return 2


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="blind-review.py",
        description="R20 offline three-source blind review CLI (prepare / ingest / seal).",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_prep = sub.add_parser("prepare", help="Freeze batch identity and generate 3 isolated neutral prompts.")
    p_prep.add_argument("--out-dir", required=True, help="Root output directory for blind review batches.")
    p_prep.add_argument("--url", default=DEFAULT_PUBLIC_URL, help=f"Public entry URL (default: {DEFAULT_PUBLIC_URL}).")
    p_prep.add_argument("--build-info", help="Local path or URL to build-info.json.")
    p_prep.add_argument("--release-manifest", help="Local path or URL to release-manifest.json.")
    p_prep.add_argument("--version", help="Explicit version override.")
    p_prep.add_argument("--commit", help="Explicit commit override.")
    p_prep.add_argument("--batch", help="Explicit batch ID (default: random UTC+hex).")
    p_prep.add_argument("--build-sha256", help="Explicit 64-hex build-info SHA-256.")
    p_prep.add_argument("--release-sha256", help="Explicit 64-hex release-manifest SHA-256.")
    p_prep.add_argument("--offline", action="store_true", help="Disallow network fetches.")
    p_prep.add_argument("--extra-note", help="Optional neutral note (checked for prompt leakage).")

    p_ing = sub.add_parser("ingest", help="Append-only ingest of one provider receipt and screenshots.")
    p_ing.add_argument("--batch-dir", required=True, help="Prepared batch directory.")
    p_ing.add_argument("--provider", required=True, choices=PROVIDERS, help="Provider family.")
    p_ing.add_argument("--receipt", required=True, help="Path to raw UTF-8 JSON receipt.")
    p_ing.add_argument("--dispatch", required=True, help="Path to trusted collector dispatch JSON.")
    p_ing.add_argument("--images-dir", required=True, help="Directory containing provider screenshots.")
    p_ing.add_argument("--prompt-file", help="Optional prompt text file to verify sha256 and leakage.")

    p_seal = sub.add_parser("seal", help="Recheck all 3 providers and emit PASS/FAIL/INCOMPLETE.")
    p_seal.add_argument("--batch-dir", required=True, help="Prepared batch directory.")
    p_seal.add_argument("--reviews", help="Path to JSON map of provider -> human review object.")
    p_seal.add_argument("--review-dir", help="Directory containing <Provider>.json human review files.")
    p_seal.add_argument("--out", help="Output path for sealed report (default: <batch-dir>/sealed/seal-report.json).")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "prepare":
            return cmd_prepare(args)
        if args.command == "ingest":
            return cmd_ingest(args)
        if args.command == "seal":
            return cmd_seal(args)
        raise ValueError(f"unknown command: {args.command}")
    except (ValueError, OSError, json.JSONDecodeError, UnicodeDecodeError, KeyError) as exc:
        print(json.dumps({"status": "ERROR", "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
