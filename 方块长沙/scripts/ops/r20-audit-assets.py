#!/usr/bin/env python3
"""Read-only asset, chunk manifest, POI quality, and dist size auditor for 方块长沙."""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MAX_BLOB_BYTES = 50 * 1024 * 1024  # 50 MiB
MIB = 1024 * 1024


def _is_finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _to_mib(num_bytes: int, digits: int = 2) -> float:
    return round(num_bytes / MIB, digits)


def _load_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _scan_dir_sizes(root_dir: Path, rel_base: Path, *, skip_dir: Path | None = None) -> list[tuple[str, int, str]]:
    """Fast recursive file size scan using os.scandir() (avoids extra NTFS stat syscalls).

    Returns list of (rel_posix_from_rel_base, size_bytes, full_path_str).
    """
    results: list[tuple[str, int, str]] = []
    skip_norm = os.path.normcase(os.path.abspath(str(skip_dir))) if skip_dir is not None else None
    base_str = os.path.abspath(str(rel_base))
    root_str = os.path.abspath(str(root_dir))
    if root_str == base_str:
        init_prefix = ""
    else:
        init_prefix = os.path.relpath(root_str, base_str).replace("\\", "/")

    stack: list[tuple[str, str]] = [(root_str, init_prefix)]
    while stack:
        cur_dir, prefix = stack.pop()
        if skip_norm is not None and os.path.normcase(cur_dir) == skip_norm:
            continue
        try:
            with os.scandir(cur_dir) as it:
                for entry in it:
                    name = entry.name
                    rel = f"{prefix}/{name}" if prefix else name
                    if entry.is_dir(follow_symlinks=False):
                        stack.append((entry.path, rel))
                    else:
                        size = entry.stat(follow_symlinks=True).st_size
                        results.append((rel, size, entry.path))
        except OSError:
            continue
    return results


def audit_chunks(data_dir: Path, manifest: dict[str, Any]) -> tuple[dict[str, Any], list[tuple[str, int]]]:
    raw_chunks = manifest.get("chunks")
    if not isinstance(raw_chunks, dict):
        raise ValueError("world-manifest.json missing 'chunks' object")

    declared_map: dict[str, str] = {}
    for key, rel_path in raw_chunks.items():
        if isinstance(rel_path, str):
            declared_map[str(key)] = rel_path.replace("\\", "/").lstrip("./")

    chunks_dir = data_dir / "chunks"
    disk_files: dict[str, int] = {}
    chunk_entries: list[tuple[str, int]] = []
    if chunks_dir.is_dir():
        game_dir = data_dir.parent
        for rel_from_game, size, _ in _scan_dir_sizes(chunks_dir, game_dir):
            disk_files[rel_from_game] = size
            chunk_entries.append((rel_from_game, size))

    declared_paths = set(declared_map.values())
    disk_paths = set(disk_files.keys())

    missing = sorted(
        (
            {"key": k, "path": p}
            for k, p in declared_map.items()
            if p not in disk_paths
        ),
        key=lambda item: item["path"],
    )

    orphan_paths = sorted(disk_paths - declared_paths)
    matched_paths = declared_paths & disk_paths

    declared_matched_bytes = sum(disk_files[p] for p in matched_paths)
    disk_total_bytes = sum(disk_files.values())
    orphan_bytes = sum(disk_files[p] for p in orphan_paths)

    return (
        {
            "manifest_path": "data/world-manifest.json",
            "chunks_dir": "data/chunks",
            "declared_count": len(declared_map),
            "disk_count": len(disk_files),
            "matched_count": len(matched_paths),
            "missing_count": len(missing),
            "orphan_count": len(orphan_paths),
            "declared_matched_bytes": declared_matched_bytes,
            "declared_matched_mib": _to_mib(declared_matched_bytes),
            "disk_total_bytes": disk_total_bytes,
            "disk_total_mib": _to_mib(disk_total_bytes),
            "orphan_bytes": orphan_bytes,
            "orphan_mib": _to_mib(orphan_bytes),
            "missing_chunks": missing,
            "orphan_chunks": orphan_paths,
        },
        chunk_entries,
    )


def audit_pois(pois_data: dict[str, Any], manifest: dict[str, Any]) -> dict[str, Any]:
    records = pois_data.get("records")
    if not isinstance(records, list):
        raise ValueError("pois.json missing 'records' array")

    bounds = manifest.get("bounds") if isinstance(manifest.get("bounds"), dict) else {}
    has_bounds = all(
        _is_finite_number(bounds.get(k)) for k in ("minX", "maxX", "minZ", "maxZ")
    )
    min_x = float(bounds["minX"]) if has_bounds else 0.0
    max_x = float(bounds["maxX"]) if has_bounds else 0.0
    min_z = float(bounds["minZ"]) if has_bounds else 0.0
    max_z = float(bounds["maxZ"]) if has_bounds else 0.0

    missing_position_count = 0
    missing_world_count = 0
    missing_coordinates_count = 0
    world_y_zero_count = 0
    out_of_manifest_bounds_count = 0
    in_manifest_bounds_count = 0
    out_of_bounds_samples: list[dict[str, Any]] = []

    for rec in records:
        if not isinstance(rec, dict):
            missing_position_count += 1
            missing_world_count += 1
            missing_coordinates_count += 1
            continue

        pos = rec.get("position")
        world = rec.get("world")

        pos_ok = (
            isinstance(pos, dict)
            and _is_finite_number(pos.get("lon"))
            and _is_finite_number(pos.get("lat"))
        )
        world_ok = (
            isinstance(world, dict)
            and _is_finite_number(world.get("x"))
            and _is_finite_number(world.get("z"))
        )

        if not pos_ok:
            missing_position_count += 1
        if not world_ok:
            missing_world_count += 1
        if not pos_ok or not world_ok:
            missing_coordinates_count += 1

        if isinstance(world, dict) and _is_finite_number(world.get("y")) and float(world["y"]) == 0.0:
            world_y_zero_count += 1

        if world_ok and has_bounds:
            wx = float(world["x"])
            wz = float(world["z"])
            if wx < min_x or wx > max_x or wz < min_z or wz > max_z:
                out_of_manifest_bounds_count += 1
                if len(out_of_bounds_samples) < 20:
                    out_of_bounds_samples.append({
                        "id": rec.get("id"),
                        "name": rec.get("name"),
                        "x": wx,
                        "z": wz,
                    })
            else:
                in_manifest_bounds_count += 1

    return {
        "pois_path": "data/pois.json",
        "total_records": len(records),
        "missing_coordinates_count": missing_coordinates_count,
        "missing_position_count": missing_position_count,
        "missing_world_count": missing_world_count,
        "world_y_zero_count": world_y_zero_count,
        "manifest_bounds_present": has_bounds,
        "in_manifest_bounds_count": in_manifest_bounds_count,
        "out_of_manifest_bounds_count": out_of_manifest_bounds_count,
        "out_of_bounds_samples": out_of_bounds_samples,
    }


def _classify_dist_domain(rel_path: str) -> str:
    norm = rel_path.replace("\\", "/").lstrip("./").lower()
    if norm.startswith("assets/audio/"):
        return "assets/audio"
    if norm.startswith("data/chunks/") or norm.startswith("chunks/"):
        return "chunks"
    if norm.startswith("data/"):
        return "data"
    return "js/other"


def audit_dist(dist_dir: Path) -> dict[str, Any]:
    if not dist_dir.exists():
        return {
            "status": "skipped",
            "reason": "dist directory not found",
            "dist_dir": str(dist_dir),
        }
    if not dist_dir.is_dir():
        return {
            "status": "skipped",
            "reason": "dist path is not a directory",
            "dist_dir": str(dist_dir),
        }

    domains: dict[str, dict[str, int]] = {
        "assets/audio": {"file_count": 0, "total_bytes": 0},
        "data": {"file_count": 0, "total_bytes": 0},
        "chunks": {"file_count": 0, "total_bytes": 0},
        "js/other": {"file_count": 0, "total_bytes": 0},
    }

    all_files: list[tuple[int, str, str]] = []
    total_files = 0
    total_bytes = 0

    for rel, size, _ in _scan_dir_sizes(dist_dir, dist_dir):
        domain = _classify_dist_domain(rel)
        domains[domain]["file_count"] += 1
        domains[domain]["total_bytes"] += size
        total_files += 1
        total_bytes += size
        all_files.append((size, rel, domain))

    all_files.sort(key=lambda item: (-item[0], item[1]))
    top_10 = [
        {
            "path": rel,
            "bytes": size,
            "mib": _to_mib(size, 4),
            "domain": domain,
        }
        for size, rel, domain in all_files[:10]
    ]

    domain_summary = {
        k: {
            "file_count": v["file_count"],
            "total_bytes": v["total_bytes"],
            "total_mib": _to_mib(v["total_bytes"]),
        }
        for k, v in domains.items()
    }

    return {
        "status": "ok",
        "dist_dir": str(dist_dir),
        "total_files": total_files,
        "total_bytes": total_bytes,
        "total_mib": _to_mib(total_bytes),
        "domains": domain_summary,
        "top_10_largest_files": top_10,
    }


def audit_repo_guard_warnings(
    repo_root: Path,
    data_dir: Path,
    chunk_entries: list[tuple[str, int]] | None = None,
) -> dict[str, Any]:
    oversize_files: list[dict[str, Any]] = []
    raw_file_count = 0
    raw_total_bytes = 0
    raw_dir = data_dir / "raw"
    raw_prefix = raw_dir.relative_to(repo_root).as_posix() + "/"
    chunks_dir = data_dir / "chunks"

    if chunk_entries is not None:
        game_rel = data_dir.parent.relative_to(repo_root).as_posix()
        for rel_from_game, size in chunk_entries:
            if size > MAX_BLOB_BYTES:
                oversize_files.append({
                    "path": f"{game_rel}/{rel_from_game}" if game_rel != "." else rel_from_game,
                    "bytes": size,
                    "mib": _to_mib(size),
                })

    for rel_repo, size, _ in _scan_dir_sizes(
        data_dir,
        repo_root,
        skip_dir=chunks_dir if chunk_entries is not None else None,
    ):
        if rel_repo.startswith(raw_prefix):
            raw_file_count += 1
            raw_total_bytes += size
        if size > MAX_BLOB_BYTES:
            oversize_files.append({
                "path": rel_repo,
                "bytes": size,
                "mib": _to_mib(size),
            })

    oversize_files.sort(key=lambda item: (-item["bytes"], item["path"]))

    forbidden_warnings: list[dict[str, Any]] = []
    if raw_dir.is_dir() and raw_file_count > 0:
        forbidden_warnings.append({
            "rule_id": "R2-raw-data",
            "path": raw_dir.relative_to(repo_root).as_posix(),
            "file_count": raw_file_count,
            "total_bytes": raw_total_bytes,
            "total_mib": _to_mib(raw_total_bytes),
            "note": "raw data directory is forbidden for new git commits; keep ignored",
        })

    return {
        "threshold_bytes": MAX_BLOB_BYTES,
        "threshold_mib": _to_mib(MAX_BLOB_BYTES),
        "scan_scope": "方块长沙/data",
        "oversize_files_count": len(oversize_files),
        "oversize_files": oversize_files,
        "forbidden_path_warnings": forbidden_warnings,
    }


def run_audit(repo_root: Path, dist_dir_arg: str | None) -> dict[str, Any]:
    started = time.perf_counter()

    if not repo_root.exists() or not repo_root.is_dir():
        raise FileNotFoundError(f"Repository root not found or not a directory: {repo_root}")

    game_dir = repo_root / "方块长沙"
    data_dir = game_dir / "data"
    manifest_path = data_dir / "world-manifest.json"
    pois_path = data_dir / "pois.json"

    for required in (game_dir, data_dir, manifest_path, pois_path):
        if not required.exists():
            raise FileNotFoundError(f"Required path missing: {required}")

    manifest = _load_json(manifest_path)
    pois_data = _load_json(pois_path)

    if not isinstance(manifest, dict):
        raise ValueError("world-manifest.json must be a JSON object")
    if not isinstance(pois_data, dict):
        raise ValueError("pois.json must be a JSON object")

    resolved_dist = Path(dist_dir_arg).resolve() if dist_dir_arg else (game_dir / "dist")

    chunks_res, chunk_entries = audit_chunks(data_dir, manifest)
    pois_res = audit_pois(pois_data, manifest)
    dist_res = audit_dist(resolved_dist)
    guard_res = audit_repo_guard_warnings(repo_root, data_dir, chunk_entries=chunk_entries)

    duration_ms = round((time.perf_counter() - started) * 1000.0, 2)

    return {
        "schema_version": 1,
        "tool": "r20-audit-assets",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "repo_root": str(repo_root),
        "duration_ms": duration_ms,
        "applicability": {
            "target_project": "方块长沙",
            "version_window": "v0.7.0 -> v1.0.0",
            "mode": "read-only",
            "required_inputs": [
                "方块长沙/data/world-manifest.json",
                "方块长沙/data/pois.json",
                "方块长沙/data/chunks/",
            ],
            "optional_inputs": [
                "方块长沙/dist/ (or --dist-dir)",
            ],
        },
        "invalidation_conditions": [
            "方块长沙/data/world-manifest.json or 方块长沙/data/pois.json modified",
            "Files added, removed, or resized under 方块长沙/data/chunks/ or 方块长沙/data/",
            "Build re-executed (npm run build) changing dist/ contents",
            "Git R1/R2 guard thresholds or forbidden path rules updated",
        ],
        "chunks_reconciliation": chunks_res,
        "poi_quality": pois_res,
        "dist_audit": dist_res,
        "repo_guard_warnings": guard_res,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Read-only asset, chunk manifest, POI quality, and dist size auditor."
    )
    parser.add_argument(
        "--repo",
        required=True,
        help="Path to the repository root containing 方块长沙/.",
    )
    parser.add_argument(
        "--dist-dir",
        default=None,
        help="Optional path to dist directory (defaults to <repo>/方块长沙/dist).",
    )
    parser.add_argument(
        "--json-out",
        default=None,
        help="Optional path to write UTF-8 (no BOM) JSON report.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    repo_root = Path(args.repo).resolve()

    try:
        report = run_audit(repo_root, args.dist_dir)
    except (FileNotFoundError, ValueError, json.JSONDecodeError, OSError) as exc:
        print(f"[r20-audit-assets] ERROR: {exc}", file=sys.stderr)
        return 2

    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"

    if args.json_out:
        out_path = Path(args.json_out).resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload, encoding="utf-8")

    sys.stdout.write(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
