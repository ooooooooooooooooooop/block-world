#!/usr/bin/env python3
"""
Static AST policy guard for active gate plugins under `scripts/gates/*.py`.

Rules (v1):
- Scans only `scripts/gates/*.py` (never historical `scripts/r11..r15*.py`).
- Uses Python `ast` to inspect `evaluate` / `evaluate_handle` static JS strings
  and Playwright `force=True` keyword args, scoped by enclosing function name.
- Dynamic / non-literal expressions passed to `evaluate` / `evaluate_handle` are
  emitted in `manual_review` (this script does not claim full JS semantics).
- In `enforce` mode, blocks:
  - `probe_food_order`: JS `.click()`, `dispatchEvent(...)`, and `force=True`.
  - Unregistered `setTestTime(...)` calls anywhere in `scripts/gates/*.py`.
  - Allowlisted `setTestTime` calls that exceed their exact count or move to a
    different file/function or change normalized content.
  - Python syntax errors in target gate plugins.
- In `observe` mode (default), reports findings and exits 0.
"""

from __future__ import annotations

import argparse
import ast
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

# Exact allowlist: (relative_posix_path, function_name, normalized_js, exact_count)
ALLOWLIST_SET_TEST_TIME: tuple[tuple[str, str, str, int], ...] = (
    (
        "scripts/gates/r16.py",
        "probe_spawn_tea",
        "() => { if (typeof window.__game?.setTestTime === 'function') window.__game.setTestTime(20.5); }",
        1,
    ),
)

ENFORCED_CLICK_FUNCTIONS = frozenset({"probe_food_order"})
EVALUATE_METHODS = frozenset({"evaluate", "evaluate_handle"})

_JS_LINE_COMMENT_RE = re.compile(r"//[^\r\n]*")
_JS_BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
_WS_RE = re.compile(r"\s+")
_JS_CLICK_RE = re.compile(r"\.click\s*\(")
_JS_DISPATCH_EVENT_RE = re.compile(r"\bdispatchEvent\s*\(")
_JS_SET_TEST_TIME_RE = re.compile(r"\bsetTestTime\s*\(")


def strip_js_comments(code: str) -> str:
    """Remove JS // and /* */ comments before regex checks."""
    code = _JS_BLOCK_COMMENT_RE.sub(" ", code)
    code = _JS_LINE_COMMENT_RE.sub(" ", code)
    return code


def normalize_js(code: str) -> str:
    """Normalize whitespace in a JS expression string for exact allowlist matching."""
    return _WS_RE.sub(" ", code).strip()


def _is_true_literal(node: ast.AST) -> bool:
    return isinstance(node, ast.Constant) and node.value is True


class _ProbePolicyVisitor(ast.NodeVisitor):
    def __init__(self, rel_path: str) -> None:
        self.rel_path = rel_path
        self._func_stack: list[str] = []
        self.violations: list[dict[str, Any]] = []
        self.report: list[dict[str, Any]] = []
        self.manual_review: list[dict[str, Any]] = []
        self.set_test_time_hits: list[dict[str, Any]] = []

    @property
    def current_func(self) -> str:
        return self._func_stack[-1] if self._func_stack else "<module>"

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self._func_stack.append(node.name)
        self.generic_visit(node)
        self._func_stack.pop()

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        self._func_stack.append(node.name)
        self.generic_visit(node)
        self._func_stack.pop()

    def visit_Call(self, node: ast.Call) -> None:
        func_name = self.current_func

        # 1. Check force=True keyword argument (e.g. locator.click(force=True))
        for kw in node.keywords:
            if kw.arg == "force" and _is_true_literal(kw.value):
                entry = {
                    "code": "force_click",
                    "file": self.rel_path,
                    "function": func_name,
                    "line": node.lineno,
                    "message": f"检测到 force=True 调用（函数 {func_name}）",
                }
                if func_name in ENFORCED_CLICK_FUNCTIONS:
                    self.violations.append(entry)
                else:
                    self.report.append(entry)

        # 2. Check .evaluate(...) / .evaluate_handle(...) calls
        if isinstance(node.func, ast.Attribute) and node.func.attr in EVALUATE_METHODS:
            expr_node: ast.AST | None = None
            if node.args:
                expr_node = node.args[0]
            else:
                for kw in node.keywords:
                    if kw.arg == "expression":
                        expr_node = kw.value
                        break

            if expr_node is not None:
                if isinstance(expr_node, ast.Constant) and isinstance(expr_node.value, str):
                    self._inspect_static_js(expr_node.value, node.lineno, func_name)
                else:
                    self.manual_review.append(
                        {
                            "file": self.rel_path,
                            "function": func_name,
                            "line": node.lineno,
                            "reason": f"动态 {node.func.attr} 表达式，静态检查无法判定 JS 语义",
                        }
                    )

        self.generic_visit(node)

    def _inspect_static_js(self, raw_js: str, line: int, func_name: str) -> None:
        cleaned = strip_js_comments(raw_js)
        normalized = normalize_js(cleaned)

        if _JS_SET_TEST_TIME_RE.search(cleaned):
            self.set_test_time_hits.append(
                {
                    "file": self.rel_path,
                    "function": func_name,
                    "line": line,
                    "normalized": normalized,
                }
            )

        if _JS_CLICK_RE.search(cleaned):
            entry = {
                "code": "js_click",
                "file": self.rel_path,
                "function": func_name,
                "line": line,
                "message": f"检测到 evaluate 内 JS .click() 调用（函数 {func_name}）",
            }
            if func_name in ENFORCED_CLICK_FUNCTIONS:
                self.violations.append(entry)
            else:
                self.report.append(entry)

        if _JS_DISPATCH_EVENT_RE.search(cleaned):
            entry = {
                "code": "dispatch_event",
                "file": self.rel_path,
                "function": func_name,
                "line": line,
                "message": f"检测到 evaluate 内伪造事件 dispatchEvent 调用（函数 {func_name}）",
            }
            if func_name in ENFORCED_CLICK_FUNCTIONS:
                self.violations.append(entry)
            else:
                self.report.append(entry)


def _evaluate_set_test_time(
    hits: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    allow_map = {
        (file_path, func_name, norm_js): expected_count
        for file_path, func_name, norm_js, expected_count in ALLOWLIST_SET_TEST_TIME
    }
    counts: Counter[tuple[str, str, str]] = Counter()
    by_key: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    for hit in hits:
        key = (hit["file"], hit["function"], hit["normalized"])
        counts[key] += 1
        by_key.setdefault(key, []).append(hit)

    violations: list[dict[str, Any]] = []
    allowlisted: list[dict[str, Any]] = []

    for key, count in counts.items():
        file_path, func_name, norm_js = key
        first_line = by_key[key][0]["line"]
        if key in allow_map:
            expected = allow_map[key]
            if count == expected:
                allowlisted.append(
                    {
                        "file": file_path,
                        "function": func_name,
                        "line": first_line,
                        "count": count,
                        "expected_count": expected,
                        "normalized": norm_js,
                    }
                )
            else:
                violations.append(
                    {
                        "code": "set_test_time_count_mismatch",
                        "file": file_path,
                        "function": func_name,
                        "line": by_key[key][-1]["line"],
                        "message": (
                            f"已登记的 setTestTime 次数不符：函数 {func_name} 实际 {count} 次，"
                            f"登记精确次数为 {expected} 次"
                        ),
                    }
                )
        else:
            for hit in by_key[key]:
                violations.append(
                    {
                        "code": "unregistered_set_test_time",
                        "file": file_path,
                        "function": func_name,
                        "line": hit["line"],
                        "message": f"未登记的 setTestTime 调用（函数 {func_name}）：{norm_js}",
                    }
                )

    return violations, allowlisted


def scan_gate_plugins(root_dir: Path, mode: str) -> dict[str, Any]:
    gates_dir = root_dir / "scripts" / "gates"
    scanned_files: list[str] = []
    violations: list[dict[str, Any]] = []
    report: list[dict[str, Any]] = []
    manual_review: list[dict[str, Any]] = []
    set_test_time_hits: list[dict[str, Any]] = []

    if gates_dir.is_dir():
        for py_file in sorted(gates_dir.glob("*.py")):
            if not py_file.is_file():
                continue
            rel_path = py_file.relative_to(root_dir).as_posix()
            scanned_files.append(rel_path)
            try:
                source = py_file.read_text(encoding="utf-8")
                tree = ast.parse(source, filename=rel_path)
            except (SyntaxError, UnicodeDecodeError, OSError) as exc:
                violations.append(
                    {
                        "code": "syntax_error",
                        "file": rel_path,
                        "function": "<module>",
                        "line": getattr(exc, "lineno", 1) or 1,
                        "message": f"目标插件语法或读取错误：{exc}",
                    }
                )
                continue

            visitor = _ProbePolicyVisitor(rel_path)
            visitor.visit(tree)
            violations.extend(visitor.violations)
            report.extend(visitor.report)
            manual_review.extend(visitor.manual_review)
            set_test_time_hits.extend(visitor.set_test_time_hits)

    stt_violations, allowlisted = _evaluate_set_test_time(set_test_time_hits)
    violations.extend(stt_violations)

    ok = True if mode == "observe" else len(violations) == 0
    return {
        "ok": ok,
        "mode": mode,
        "scanned_files": scanned_files,
        "allowlisted": allowlisted,
        "violations": violations,
        "report": report,
        "manual_review": manual_review,
    }


def main(argv: list[str] | None = None) -> int:
    default_root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description="Static AST policy check for scripts/gates/*.py")
    parser.add_argument("--root", type=Path, default=default_root, help="Project root directory")
    parser.add_argument(
        "--mode",
        choices=("observe", "enforce"),
        default="observe",
        help="observe (default, exit 0) or enforce (exit 1 on violations)",
    )
    parser.add_argument("--json", action="store_true", help="Emit JSON output")
    args = parser.parse_args(argv)

    result = scan_gate_plugins(args.root.resolve(), args.mode)

    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(
            f"[probe-policy] mode={result['mode']} scanned={len(result['scanned_files'])} "
            f"allowlisted={len(result['allowlisted'])} violations={len(result['violations'])} "
            f"report={len(result['report'])} manual_review={len(result['manual_review'])}"
        )
        for item in result["violations"]:
            print(f"  [violation:{item['code']}] {item['file']}:{item['line']} ({item['function']}) {item['message']}")
        for item in result["report"]:
            print(f"  [report:{item['code']}] {item['file']}:{item['line']} ({item['function']}) {item['message']}")
        for item in result["manual_review"]:
            print(f"  [manual_review] {item['file']}:{item['line']} ({item['function']}) {item['reason']}")

    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
