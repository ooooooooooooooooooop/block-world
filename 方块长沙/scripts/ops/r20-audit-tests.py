#!/usr/bin/env python3
"""Read-only test fixture & browser suite coverage auditor (R20).

Usage:
  python -B scripts/ops/r20-audit-tests.py --repo <repo_root> [--json-out <path>]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path
from typing import Any

UTF8_BOM = b"\xef\xbb\xbf"

SUITES_BLOCK_RE = re.compile(r"\bSUITES\s*=\s*\[(?P<body>.*?)\]", re.DOTALL)
STRING_LITERAL_RE = re.compile(r"""['"]([^'"]+)['"]""")
LINE_COMMENT_RE = re.compile(r"//[^\n]*")

VM_PATTERN = re.compile(r"\bvm\.runInNewContext\b|\brunInNewContext\s*\(|app-vm\.mjs")
NEW_FUNCTION_PATTERN = re.compile(r"\bnew\s+Function\s*\(")
FAKE_DOM_PATTERN = re.compile(
    r"(?:globalThis|global)\s*\.\s*document\s*="
    r"|(?:globalThis|global)\s*\.\s*document\s*\.\s*(?:createElement|getElementById|querySelector)\s*="
    r"|\bcreateElement\s*:\s*"
    r"|\bcreateElement\s*\([^)]*\)\s*\{"
    r"|\bgetElementById\s*:\s*"
    r"|\bquerySelector\s*:\s*"
    r"|\b(?:makeMockEl|mockDocument|fakeDocument|fakeDom|createFakeDom)\b"
)


def resolve_project_root(repo_path: Path) -> Path:
    """Resolve the project directory containing `tests/` and `scripts/`."""
    if not repo_path.exists() or not repo_path.is_dir():
        raise ValueError(f"Repository path does not exist or is not a directory: {repo_path}")

    if (repo_path / "tests").is_dir() and (repo_path / "scripts").is_dir():
        return repo_path

    nested = repo_path / "方块长沙"
    if (nested / "tests").is_dir() and (nested / "scripts").is_dir():
        return nested

    raise ValueError(
        f"Invalid repository root (expected tests/ and scripts/ under {repo_path} or {nested})"
    )


def _to_posix_rel(path: Path, root: Path) -> str:
    return path.relative_to(root).as_posix()


def parse_registered_browser_suites(run_browser_path: Path) -> tuple[bool, list[str]]:
    """Extract registered suite paths from scripts/run-browser-tests.mjs."""
    if not run_browser_path.is_file():
        return False, []

    text = run_browser_path.read_text(encoding="utf-8", errors="replace")
    match = SUITES_BLOCK_RE.search(text)
    if not match:
        return True, []

    body_no_comments = LINE_COMMENT_RE.sub("", match.group("body"))
    suites = [m.group(1).replace("\\", "/").lstrip("./") for m in STRING_LITERAL_RE.finditer(body_no_comments)]
    # Preserve order while deduplicating
    seen: set[str] = set()
    unique_suites: list[str] = []
    for item in suites:
        if item not in seen:
            seen.add(item)
            unique_suites.append(item)
    return True, unique_suites


def discover_browser_scripts(project_root: Path) -> list[str]:
    """Find browser*.mjs under scripts/ and tests/, excluding *.test.mjs unit tests."""
    found: set[str] = set()
    for folder_name in ("scripts", "tests"):
        base = project_root / folder_name
        if not base.is_dir():
            continue
        for path in base.rglob("browser*.mjs"):
            if not path.is_file():
                continue
            if path.name.endswith(".test.mjs"):
                continue
            found.add(_to_posix_rel(path, project_root))
    return sorted(found)


def audit_repository(repo_path: Path) -> dict[str, Any]:
    """Run all read-only test health audits and return structured results."""
    start = time.perf_counter()
    project_root = resolve_project_root(repo_path)

    # 1. Orphan browser scripts
    run_browser_path = project_root / "scripts" / "run-browser-tests.mjs"
    runner_present, registered_suites = parse_registered_browser_suites(run_browser_path)
    registered_set = set(registered_suites)
    discovered_browser = discover_browser_scripts(project_root)
    discovered_set = set(discovered_browser)

    orphan_scripts = sorted(discovered_set - registered_set)
    missing_registered = sorted(
        s for s in registered_suites if not (project_root / s).is_file()
    )

    # 2 & 3. Fragile fixtures + UTF-8 BOM / empty test files
    tests_dir = project_root / "tests"
    unit_test_files = sorted(
        p for p in tests_dir.rglob("*.test.mjs") if p.is_file()
    )

    vm_files: list[str] = []
    new_function_files: list[str] = []
    fake_dom_files: list[str] = []
    all_fragile_set: set[str] = set()

    utf8_bom_files: list[str] = []
    empty_test_files: list[str] = []

    for test_path in unit_test_files:
        rel = _to_posix_rel(test_path, project_root)
        raw = test_path.read_bytes()

        has_bom = raw.startswith(UTF8_BOM)
        if has_bom:
            utf8_bom_files.append(rel)

        body_bytes = raw[len(UTF8_BOM) :] if has_bom else raw
        if not body_bytes.strip():
            empty_test_files.append(rel)

        text = body_bytes.decode("utf-8", errors="replace")

        if VM_PATTERN.search(text):
            vm_files.append(rel)
            all_fragile_set.add(rel)
        if NEW_FUNCTION_PATTERN.search(text):
            new_function_files.append(rel)
            all_fragile_set.add(rel)
        if FAKE_DOM_PATTERN.search(text):
            fake_dom_files.append(rel)
            all_fragile_set.add(rel)

    elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

    return {
        "schema_version": "r20-audit-tests/v1",
        "repo_root": str(repo_path.resolve()),
        "project_root": str(project_root.resolve()),
        "elapsed_ms": elapsed_ms,
        "applicability": {
            "scope": (
                "Read-only static audit of unit test files (tests/**/*.test.mjs) "
                "and Playwright browser scripts (scripts/**/browser*.mjs, tests/**/browser*.mjs) "
                "against scripts/run-browser-tests.mjs."
            ),
            "read_only": True,
            "excludes": [
                "tests/**/*.test.mjs from orphan browser script detection (e.g. browser-crypto.test.mjs)",
                "Runtime test execution or browser launch",
            ],
        },
        "invalidation_conditions": [
            "Browser suite registration moves out of SUITES in scripts/run-browser-tests.mjs",
            "Unit tests are placed outside tests/**/*.test.mjs or adopt a different file suffix",
            "Fragile VM/eval/fake-DOM helpers are imported indirectly without matching static patterns",
        ],
        "summary": {
            "unit_test_files_total": len(unit_test_files),
            "browser_scripts_total": len(discovered_browser),
            "registered_browser_suites_total": len(registered_suites),
            "orphan_browser_scripts_count": len(orphan_scripts),
            "missing_registered_suites_count": len(missing_registered),
            "fragile_vm_files_count": len(vm_files),
            "fragile_new_function_files_count": len(new_function_files),
            "fragile_fake_dom_files_count": len(fake_dom_files),
            "fragile_any_files_count": len(all_fragile_set),
            "utf8_bom_files_count": len(utf8_bom_files),
            "empty_test_files_count": len(empty_test_files),
        },
        "orphan_browser_scripts": {
            "runner_present": runner_present,
            "registered_suites": registered_suites,
            "discovered_browser_scripts": discovered_browser,
            "orphan_scripts": orphan_scripts,
            "missing_registered_suites": missing_registered,
        },
        "fragile_fixtures": {
            "vm_run_in_new_context_or_app_vm": vm_files,
            "new_function_eval": new_function_files,
            "fake_dom": fake_dom_files,
            "all_fragile_files": sorted(all_fragile_set),
        },
        "file_hygiene": {
            "utf8_bom_files": utf8_bom_files,
            "empty_test_files": empty_test_files,
        },
    }


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(
        description="Read-only test fixture and browser suite coverage auditor."
    )
    parser.add_argument(
        "--repo",
        default=".",
        help="Path to repository root (or project root containing tests/ and scripts/).",
    )
    parser.add_argument(
        "--json-out",
        default=None,
        help="Optional output path to write UTF-8 (no BOM) JSON report.",
    )
    args = parser.parse_args(argv)

    repo_path = Path(args.repo)
    try:
        report = audit_repository(repo_path)
    except ValueError as exc:
        print(f"[r20-audit-tests] {exc}", file=sys.stderr)
        return 2

    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"

    if args.json_out:
        out_path = Path(args.json_out)
        try:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(payload, encoding="utf-8")
        except OSError as exc:
            print(f"[r20-audit-tests] Failed to write --json-out {out_path}: {exc}", file=sys.stderr)
            return 2

    sys.stdout.write(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
