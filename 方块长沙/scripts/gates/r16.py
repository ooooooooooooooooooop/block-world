#!/usr/bin/env python3
"""
R16 lightweight scene gate plugin skeleton for 方块长沙.

Plugins only register and execute concrete probes and return raw per-stage
observation dicts. Global `all_passed` and `partial_run` verdicts are owned
exclusively by scripts/lib/fast-gate-core.py via scripts/fast-gate.py.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

PROFILE_ID = "r16"
REQUIRED_STAGES = ("dist_integrity",)


def probe_dist_integrity(context: dict[str, Any]) -> dict[str, Any]:
    dist_dir = Path(context["dist_dir"])
    required = ("index.html", "styles.css", "build-info.json")
    missing = [name for name in required if not (dist_dir / name).is_file()]
    return {
        "passed": len(missing) == 0,
        "checked_files": list(required),
        "missing_files": missing,
    }


STAGES = {
    "dist_integrity": probe_dist_integrity,
}


def run_stages(context: dict[str, Any]) -> dict[str, Any]:
    return {name: fn(context) for name, fn in STAGES.items()}
