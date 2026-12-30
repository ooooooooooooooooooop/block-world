#!/usr/bin/env python3
"""Run Python pipeline unit tests in CI.

On clean clones where the gitignored local OSM dump
(`data/raw/changsha-world.osm.json`) is not present (excluded from Git by R1/R2),
skip only the specific test methods that directly open that untracked raw file
and run every other test across all `tests/*_test.py` suites.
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

# Individual (module_stem, test_method_name) pairs that require untracked
# `data/raw/changsha-world.osm.json`.
RAW_OSM_DEPENDENT_METHODS: frozenset[tuple[str, str]] = frozenset(
    {
        ("height_pipeline_test", "test_four_real_changsha_source_ids_match_existing_chunk_values"),
        ("poi_reconciliation_test", "test_curation_and_reconciliation_are_idempotent"),
        ("poi_reconciliation_test", "test_real_boundary_provenance_and_every_position_are_consistent"),
        ("urban_scope_test", "test_verified_routes_restore_full_coverage_without_counties"),
        ("water_bodies_test", "test_two_real_eastern_channels_keep_complete_banks_after_quantization"),
        ("water_junctions_test", "test_real_source_node_junctions_propagate_and_independent_static_surfaces_keep_their_level"),
    }
)


def iter_test_cases(suite: unittest.TestSuite):
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from iter_test_cases(item)
        else:
            yield item


def main() -> int:
    os.chdir(PROJECT_ROOT)
    (PROJECT_ROOT / "build").mkdir(exist_ok=True)

    for entry in (str(PROJECT_ROOT), str(TESTS_DIR), str(PROJECT_ROOT / "scripts")):
        if entry not in sys.path:
            sys.path.insert(0, entry)

    has_raw_osm = RAW_OSM_FILE.is_file()
    all_files = sorted(TESTS_DIR.glob("*_test.py"))

    loader = unittest.TestLoader()
    filtered_suite = unittest.TestSuite()
    skipped_methods: list[str] = []

    for path in all_files:
        mod_suite = loader.loadTestsFromName(path.stem)
        for case in iter_test_cases(mod_suite):
            method_name = getattr(case, "_testMethodName", "")
            if not has_raw_osm and (path.stem, method_name) in RAW_OSM_DEPENDENT_METHODS:
                skipped_methods.append(f"{path.stem}.{method_name}")
            else:
                filtered_suite.addTest(case)

    print(
        f"[py-tests] files={len(all_files)} running_cases={filtered_suite.countTestCases()} "
        f"skipped_raw_osm={len(skipped_methods)} has_raw_osm={has_raw_osm}",
        flush=True,
    )
    if skipped_methods:
        print(
            "[py-tests] skipped (require untracked local data/raw/changsha-world.osm.json): "
            + ", ".join(skipped_methods),
            flush=True,
        )

    started = time.monotonic()
    result = unittest.TextTestRunner(verbosity=2).run(filtered_suite)
    elapsed = time.monotonic() - started
    print(
        f"[py-tests] done tests={result.testsRun} failures={len(result.failures)} "
        f"errors={len(result.errors)} skipped={len(result.skipped)} elapsed={elapsed:.2f}s",
        flush=True,
    )
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())
