#!/usr/bin/env python3
"""Run Python pipeline unit tests in CI.

On clean clones where the gitignored local OSM dump
(`data/raw/changsha-world.osm.json`) is not present (excluded from Git by R1/R2),
skip only the 4 test files that require that untracked local raw file and run
all remaining self-contained `tests/*_test.py` suites.
"""

from __future__ import annotations

import os
import sys
import time
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2] / "方块长沙"
TESTS_DIR = PROJECT_ROOT / "tests"
RAW_OSM_FILE = PROJECT_ROOT / "data" / "raw" / "changsha-world.osm.json"

# Tests that directly open untracked `data/raw/changsha-world.osm.json`.
RAW_OSM_DEPENDENT_TESTS = frozenset(
    {
        "height_pipeline_test.py",
        "urban_scope_test.py",
        "water_bodies_test.py",
        "water_junctions_test.py",
    }
)


def main() -> int:
    os.chdir(PROJECT_ROOT)
    (PROJECT_ROOT / "build").mkdir(exist_ok=True)

    for entry in (str(PROJECT_ROOT), str(TESTS_DIR), str(PROJECT_ROOT / "scripts")):
        if entry not in sys.path:
            sys.path.insert(0, entry)

    has_raw_osm = RAW_OSM_FILE.is_file()
    all_files = sorted(TESTS_DIR.glob("*_test.py"))
    selected: list[Path] = []
    skipped: list[Path] = []

    for path in all_files:
        if not has_raw_osm and path.name in RAW_OSM_DEPENDENT_TESTS:
            skipped.append(path)
        else:
            selected.append(path)

    print(
        f"[py-tests] discovered={len(all_files)} running={len(selected)} "
        f"skipped={len(skipped)} has_raw_osm={has_raw_osm}",
        flush=True,
    )
    if skipped:
        print(
            "[py-tests] skipped (require untracked local data/raw/changsha-world.osm.json): "
            + ", ".join(p.name for p in skipped),
            flush=True,
        )

    loader = unittest.TestLoader()
    suite = unittest.TestSuite()
    for path in selected:
        suite.addTests(loader.loadTestsFromName(path.stem))

    started = time.monotonic()
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    elapsed = time.monotonic() - started
    print(
        f"[py-tests] done tests={result.testsRun} failures={len(result.failures)} "
        f"errors={len(result.errors)} skipped={len(result.skipped)} elapsed={elapsed:.2f}s",
        flush=True,
    )
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())
