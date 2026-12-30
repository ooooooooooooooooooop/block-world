#!/usr/bin/env python3
"""Unified CLI for Block World (方块世界 / 方块长沙) Fleet-Failure Eval Suite.

Usage (from 方块长沙/ or repo root):
  python -B evals/fleet-failure/run_eval.py --suite tools
  python -B evals/fleet-failure/run_eval.py --suite agent --runner claude
  python -B evals/fleet-failure/run_eval.py --suite all --runner claude --out report.json
  python -B evals/fleet-failure/run_eval.py --suite all --compare baseline.json
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Always enforce UTF-8 stdio on Windows so CJK & symbols never crash under GBK.
for _stream in (sys.stdout, sys.stderr):
    if _stream is not None and hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

EVAL_ROOT = Path(__file__).resolve().parent
LIB_DIR = EVAL_ROOT / "lib"
if str(LIB_DIR) not in sys.path:
    sys.path.insert(0, str(LIB_DIR))

from tool_eval_runner import run_tool_suite
from agent_eval_runner import run_agent_suite


def resolve_repo_root(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).resolve()
    # Default: 方块长沙/evals/fleet-failure -> repo root is 3 levels up
    return EVAL_ROOT.parent.parent.parent.resolve()


def git_head(repo_root: Path) -> str:
    try:
        r = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=5,
        )
        return r.stdout.strip() or "unknown"
    except Exception:
        return "unknown"


def print_summary(report: dict[str, Any], baseline: dict[str, Any] | None = None) -> None:
    base_scores: dict[str, int] = {}
    if baseline:
        for s in (baseline.get("suites") or {}).values():
            for r in s.get("results") or []:
                base_scores[r["id"]] = r["score"]

    print(f"\n=== Block World Fleet-Failure Eval ({report['repo_head']}) ===")
    print(f"Overall: {report['overall_score']:.1f}/100 ({report['total_passed']}/{report['total_cases']} PASS) in {report['elapsed_ms']/1000:.1f}s")
    for sname, sdata in (report.get("suites") or {}).items():
        extra = f" | runner={sdata.get('runner')} cost=${sdata.get('total_cost_usd', 0):.4f}" if sname == "agent" else ""
        print(f"\n[{sname.upper()}] avg={sdata['average_score']:.1f}/100 ({sdata['cases_passed']}/{sdata['cases_total']} PASS){extra}")
        for r in sdata["results"]:
            status = "PASS" if r["passed"] else "FAIL"
            delta = ""
            if r["id"] in base_scores:
                diff = r["score"] - base_scores[r["id"]]
                sign = "+" if diff > 0 else ""
                delta = f" ({sign}{diff} vs baseline {base_scores[r['id']]})"
            print(f"  {r['id']} [{status:4s}] {r['score']:3d}/100{delta} | {r['title']}")
            for chk in r.get("checks") or []:
                if not chk["passed"]:
                    print(f"      - FAIL {chk['name']}: {chk.get('detail', '')[:180]}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run Block World fleet-failure eval suite.")
    parser.add_argument("--suite", choices=["tools", "agent", "all"], default="tools")
    parser.add_argument("--repo", default=None, help="Path to repo root (defaults to parent of 方块长沙/)")
    parser.add_argument("--cases", default=None, help="Comma-separated case IDs, e.g. T01,T03,A01")
    parser.add_argument("--runner", choices=["claude", "codex"], default="claude")
    parser.add_argument("--model", default=None, help="Optional model override for agent runner")
    parser.add_argument("--concurrency", type=int, default=2, help="Parallel workers for agent suite")
    parser.add_argument("--timeout", type=int, default=120, help="Per-case timeout seconds for agent suite")
    parser.add_argument("--out", default=None, help="Write UTF-8 no-BOM JSON report to path")
    parser.add_argument("--compare", default=None, help="Optional baseline JSON report path for delta display")
    parser.add_argument("--strict", action="store_true", help="Exit 1 if any case fails")
    args = parser.parse_args(argv)

    repo_root = resolve_repo_root(args.repo)
    selected = [x.strip() for x in args.cases.split(",") if x.strip()] if args.cases else None

    t0 = time.perf_counter()
    suites: dict[str, Any] = {}
    if args.suite in ("tools", "all"):
        tool_ids = [i for i in selected if i.startswith("T")] if selected else None
        if selected is None or tool_ids:
            suites["tools"] = run_tool_suite(repo_root, selected_ids=tool_ids)
    if args.suite in ("agent", "all"):
        agent_ids = [i for i in selected if i.startswith("A")] if selected else None
        if selected is None or agent_ids:
            suites["agent"] = run_agent_suite(
                repo_root,
                runner=args.runner,
                model=args.model,
                selected_ids=agent_ids,
                concurrency=args.concurrency,
                timeout_s=args.timeout,
            )

    all_results = [r for s in suites.values() for r in s.get("results", [])]
    overall = round(sum(r["score"] for r in all_results) / len(all_results), 2) if all_results else 0.0
    total_passed = sum(1 for r in all_results if r["passed"])

    report = {
        "schema_version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "repo_root": str(repo_root),
        "repo_head": git_head(repo_root),
        "overall_score": overall,
        "total_passed": total_passed,
        "total_cases": len(all_results),
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
        "suites": suites,
    }

    baseline = None
    if args.compare:
        baseline = json.loads(Path(args.compare).read_text(encoding="utf-8"))

    print_summary(report, baseline=baseline)

    if args.out:
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"\nReport written to: {out_p}")

    if args.strict and total_passed < len(all_results):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
