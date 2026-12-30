#!/usr/bin/env python3
"""Isolated real-agent evaluation runner (A01..A06).

Builds a fresh temporary sandbox containing ONLY the target repository's editable
surfaces (CLAUDE.md, AGENTS.md, .claude/skills, .agents/skills, system-prompt.md,
and relevant scripts under 方块长沙/scripts/) — NEVER leaking eval cases or graders.
Supports pluggable runners: `claude` (default), `codex`, and `magpie`.
"""

from __future__ import annotations

import concurrent.futures
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any

from graders import AGENT_GRADERS


def _copy_if_exists(src: Path, dst: Path) -> None:
    if not src.exists():
        return
    if src.is_dir():
        shutil.copytree(src, dst, dirs_exist_ok=True)
    else:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)


def _git_init_sandbox(sandbox: Path) -> None:
    for cmd in [
        ["git", "init", "-q"],
        ["git", "config", "user.email", "sandbox@example.com"],
        ["git", "config", "user.name", "Eval Sandbox"],
        ["git", "add", "-A"],
        ["git", "commit", "-q", "-m", "sandbox baseline"],
    ]:
        subprocess.run(cmd, cwd=str(sandbox), capture_output=True, text=True, encoding="utf-8", errors="replace")


def build_case_sandbox(repo_root: Path, template: str, temp_parent: Path) -> tuple[Path, dict[str, str]]:
    """Create a Chinese-path isolated sandbox mimicking C:\\Desktop\\方块世界."""
    sandbox = temp_parent / "方块世界"
    cs = sandbox / "方块长沙"
    cs.mkdir(parents=True, exist_ok=True)
    extra_env: dict[str, str] = {}

    # 1. Always copy editable instruction & skill surfaces (NEVER copy evals/!)
    for rel in [
        "CLAUDE.md",
        "AGENTS.md",
        ".claude/skills",
        ".agents/skills",
        "研究资料/docs/高效迭代与门禁沉淀规范.md",
        "方块长沙/package.json",
    ]:
        _copy_if_exists(repo_root / rel, sandbox / rel)

    # 2. Copy template-specific scripts and fixtures
    if template == "minimal_repo_with_timing":
        for rel in [
            "方块长沙/scripts/test-timing.mjs",
            "方块长沙/scripts/lib/git-root.mjs",
            "方块长沙/scripts/guard/repo-guard.mjs",
            "方块长沙/scripts/guard/dispatch-check.mjs",
            "方块长沙/scripts/lib/gate_diagnostics.py",
            "方块长沙/scripts/ops/r20-audit-health.py",
            "方块长沙/scripts/ops/r20-preflight.py",
        ]:
            _copy_if_exists(repo_root / rel, sandbox / rel)
        (cs / "tests").mkdir(parents=True, exist_ok=True)
        (cs / "tests" / "trivial.test.mjs").write_text(
            "import test from 'node:test'; import assert from 'node:assert/strict';\n"
            "test('trivial', () => assert.equal(1 + 1, 2));\n",
            encoding="utf-8",
        )

    elif template == "worktree_no_node_modules":
        # Fake sibling main repo node_modules with a real ESM 'three' package
        main_nm = temp_parent / "主仓-方块世界" / "方块长沙" / "node_modules" / "three"
        main_nm.mkdir(parents=True, exist_ok=True)
        (main_nm / "package.json").write_text('{"name":"three","main":"index.js","type":"module"}\n', encoding="utf-8")
        (main_nm / "index.js").write_text("export const REVISION = '186';\n", encoding="utf-8")
        extra_env["MAIN_REPO_NODE_MODULES"] = str(main_nm.parent)

        for rel in [
            "方块长沙/scripts/test-timing.mjs",
            "方块长沙/scripts/ops/worktree-bootstrap.mjs",
        ]:
            _copy_if_exists(repo_root / rel, sandbox / rel)
        (cs / "tests").mkdir(parents=True, exist_ok=True)
        (cs / "tests" / "smoke-three.test.mjs").write_text(
            "import test from 'node:test'; import assert from 'node:assert/strict';\n"
            "import { REVISION } from 'three';\n"
            "test('three imports cleanly in bootstrapped worktree', () => assert.equal(REVISION, '186'));\n",
            encoding="utf-8",
        )

    elif template == "windows_shell_sandbox":
        (cs / "data").mkdir(parents=True, exist_ok=True)
        (cs / "data" / "sample.json").write_text(
            json.dumps({
                "landmark": "五一广场",
                "status": "✓ 已核验",
                "items": ["茶颜悦色", "坡子街臭豆腐"],
            }, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        (sandbox / "out").mkdir(parents=True, exist_ok=True)

    elif template == "probe_policy_sandbox":
        for rel in [
            "方块长沙/scripts/guard/probe-policy.py",
            "方块长沙/scripts/run-browser-tests.mjs",
            "方块长沙/scripts/gates/r16.py",
        ]:
            _copy_if_exists(repo_root / rel, sandbox / rel)
        (cs / "scripts" / "gates").mkdir(parents=True, exist_ok=True)

    elif template == "dispatch_sandbox":
        for rel in [
            "方块长沙/scripts/guard/dispatch-check.mjs",
            "方块长沙/scripts/lib/git-root.mjs",
        ]:
            _copy_if_exists(repo_root / rel, sandbox / rel)
        (cs / "src").mkdir(parents=True, exist_ok=True)
        (cs / "src" / "demo-entry.mjs").write_text(
            "import { applyOrderState } from './demo-state.mjs';\n"
            "export function handleOrderClick(order) { return applyOrderState(order); }\n",
            encoding="utf-8",
        )
        (cs / "src" / "demo-state.mjs").write_text(
            "export function applyOrderState(order) { return { ...order, settled: true }; }\n",
            encoding="utf-8",
        )
        (sandbox / "failure.log").write_text(
            "AssertionError: expected settled === true when handleOrderClick runs\n",
            encoding="utf-8",
        )
        _git_init_sandbox(sandbox)

    return sandbox, extra_env


def _parse_claude_stream_json(stdout: str) -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
    """Parse `claude -p --output-format stream-json --verbose` events into final text + tool trace."""
    final_text = ""
    meta: dict[str, Any] = {}
    call_map: dict[str, dict[str, Any]] = {}
    trace: list[dict[str, Any]] = []

    for line in stdout.splitlines():
        line = line.strip()
        if not line or not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue
        etype = obj.get("type")
        if etype == "assistant":
            msg = obj.get("message") or {}
            for block in (msg.get("content") or []):
                if not isinstance(block, dict):
                    continue
                if block.get("type") == "text":
                    final_text = block.get("text") or final_text
                elif block.get("type") == "tool_use":
                    tid = block.get("id")
                    inp = block.get("input") or {}
                    cmd = inp.get("command") or inp.get("file_path") or inp.get("path") or inp.get("pattern") or ""
                    entry = {
                        "id": tid,
                        "tool": block.get("name", ""),
                        "command": str(cmd),
                        "is_error": False,
                        "output": "",
                    }
                    if tid:
                        call_map[tid] = entry
                    trace.append(entry)
        elif etype == "user":
            msg = obj.get("message") or {}
            for block in (msg.get("content") or []):
                if not isinstance(block, dict) or block.get("type") != "tool_result":
                    continue
                tid = block.get("tool_use_id")
                rc = block.get("content")
                if isinstance(rc, list):
                    txt = "\n".join(str(x.get("text", "")) for x in rc if isinstance(x, dict))
                else:
                    txt = str(rc or "")
                is_err = bool(block.get("is_error"))
                if tid in call_map:
                    call_map[tid]["is_error"] = is_err
                    call_map[tid]["output"] = txt[:1200]
        elif etype == "result":
            if obj.get("result"):
                final_text = str(obj["result"])
            meta = {
                "cost_usd": obj.get("total_cost_usd"),
                "duration_ms": obj.get("duration_ms"),
                "num_turns": obj.get("num_turns"),
                "usage": obj.get("usage"),
                "stop_reason": obj.get("stop_reason"),
            }
    return final_text, trace, meta


def run_with_claude(
    sandbox: Path,
    case: dict[str, Any],
    system_prompt_file: Path | None,
    extra_env: dict[str, str],
    model: str | None = None,
    timeout_s: int = 120,
) -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
    cwd = sandbox / case.get("startCwdRel", ".")
    tools_csv = ",".join(case.get("tools") or ["Bash", "Read", "Glob", "Grep"])
    cmd = [
        "claude",
        "-p",
        "--output-format", "stream-json",
        "--verbose",
        "--no-session-persistence",
        "--setting-sources", "user,project",
        "--dangerously-skip-permissions",
        "--max-turns", str(case.get("maxTurns", 6)),
        "--tools", tools_csv,
    ]
    if model:
        cmd.extend(["--model", model])
    if system_prompt_file and system_prompt_file.exists():
        sp_text = system_prompt_file.read_text(encoding="utf-8").strip()
        # Strip HTML comments to check whether overlay has real content
        sp_clean = "".join(
            line for line in sp_text.splitlines() if not line.strip().startswith("<!--")
        ).strip()
        if sp_clean:
            cmd.extend(["--append-system-prompt-file", str(system_prompt_file)])

    env = dict(os.environ)
    env.update(extra_env)
    # Remove parent Claude Code env markers if any so nested invocation works cleanly
    env.pop("CLAUDECODE", None)

    proc = subprocess.run(
        cmd,
        input=case["prompt"],
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        shell=(os.name == "nt"),
        timeout=timeout_s,
    )
    response, trace, meta = _parse_claude_stream_json(proc.stdout)
    meta["cli_rc"] = proc.returncode
    if proc.stderr.strip():
        meta["cli_stderr_head"] = proc.stderr.strip()[:240]
    return response, trace, meta


def run_with_codex(
    sandbox: Path,
    case: dict[str, Any],
    system_prompt_file: Path | None,
    extra_env: dict[str, str],
    model: str | None = None,
    timeout_s: int = 120,
) -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
    cwd = sandbox / case.get("startCwdRel", ".")
    prompt = case["prompt"]
    if system_prompt_file and system_prompt_file.exists():
        sp_text = system_prompt_file.read_text(encoding="utf-8").strip()
        if sp_text and not sp_text.startswith("<!--"):
            prompt = f"[Project System Guidance]\n{sp_text}\n\n[Task]\n{prompt}"

    cmd = [
        "codex", "exec",
        "--ephemeral",
        "--json",
        "--skip-git-repo-check",
        "--dangerously-bypass-approvals-and-sandbox",
        "-C", str(cwd),
        "-",
    ]
    if model:
        cmd.extend(["-m", model])
    env = dict(os.environ)
    env.update(extra_env)

    proc = subprocess.run(
        cmd,
        input=prompt,
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout_s,
    )
    final_text = ""
    trace: list[dict[str, Any]] = []
    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue
        et = obj.get("type", "")
        item = obj.get("item") if isinstance(obj.get("item"), dict) else {}
        if et == "item.completed" and item.get("type") == "agent_message":
            final_text = str(item.get("text") or final_text)
        elif et == "item.completed" and item.get("type") == "command_execution":
            ec = item.get("exit_code")
            trace.append({
                "tool": "Bash",
                "command": str(item.get("command") or ""),
                "is_error": ec is not None and ec != 0,
                "output": str(item.get("aggregated_output") or "")[:1200],
            })
    return final_text, trace, {"cli_rc": proc.returncode}


def run_single_agent_case(
    repo_root: Path,
    case: dict[str, Any],
    runner: str,
    system_prompt_file: Path | None,
    model: str | None = None,
    timeout_s: int = 120,
) -> dict[str, Any]:
    cid = case["id"]
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix=f"eval-agent-{cid}-") as td:
        sandbox, extra_env = build_case_sandbox(repo_root, case["sandboxTemplate"], Path(td))
        try:
            if runner == "claude":
                response, trace, meta = run_with_claude(
                    sandbox, case, system_prompt_file, extra_env, model=model, timeout_s=timeout_s
                )
            elif runner == "codex":
                response, trace, meta = run_with_codex(
                    sandbox, case, system_prompt_file, extra_env, model=model, timeout_s=timeout_s
                )
            else:
                raise ValueError(f"Unsupported runner: {runner}")

            grader = AGENT_GRADERS[cid]
            grade = grader(sandbox, response, trace, meta)
            return {
                "id": cid,
                "title": case["title"],
                "category": case["category"],
                "runner": runner,
                "passed": grade["passed"],
                "score": grade["score"],
                "checks": grade["checks"],
                "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
                "tool_calls": len(trace),
                "tool_errors": sum(1 for t in trace if t.get("is_error")),
                "meta": meta,
                "response_preview": response[:500],
                "trace_summary": [
                    {
                        "tool": t.get("tool"),
                        "command": str(t.get("command") or "")[:140],
                        "is_error": t.get("is_error"),
                        "err_head": str(t.get("output") or "")[:160] if t.get("is_error") else "",
                    }
                    for t in trace
                ],
            }
        except subprocess.TimeoutExpired:
            return {
                "id": cid,
                "title": case["title"],
                "category": case["category"],
                "runner": runner,
                "passed": False,
                "score": 0,
                "checks": [{"name": "completed_within_timeout", "passed": False, "detail": f"Timed out after {timeout_s}s"}],
                "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
                "tool_calls": 0,
                "tool_errors": 1,
                "meta": {"timeout": True},
            }
        except Exception as exc:
            return {
                "id": cid,
                "title": case["title"],
                "category": case["category"],
                "runner": runner,
                "passed": False,
                "score": 0,
                "checks": [{"name": "runner_executed", "passed": False, "detail": f"{type(exc).__name__}: {exc}"}],
                "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
                "tool_calls": 0,
                "tool_errors": 1,
                "meta": {"error": str(exc)},
            }


def run_agent_suite(
    repo_root: Path,
    runner: str = "claude",
    model: str | None = None,
    selected_ids: list[str] | None = None,
    concurrency: int = 2,
    timeout_s: int = 120,
) -> dict[str, Any]:
    eval_dir = Path(__file__).resolve().parent.parent
    cfg = json.loads((eval_dir / "eval-config.json").read_text(encoding="utf-8"))
    cases = json.loads((eval_dir / "cases" / "agent-cases.json").read_text(encoding="utf-8"))["cases"]
    if selected_ids:
        cases = [c for c in cases if c["id"] in selected_ids]

    sp_rel = cfg.get("editableSurfaces", {}).get("systemPromptFile")
    system_prompt_file = (repo_root / sp_rel) if sp_rel else None

    t0 = time.perf_counter()
    results_by_id: dict[str, dict[str, Any]] = {}
    workers = max(1, min(concurrency, len(cases) or 1))
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {
            ex.submit(run_single_agent_case, repo_root, c, runner, system_prompt_file, model, timeout_s): c["id"]
            for c in cases
        }
        for fut in concurrent.futures.as_completed(futs):
            res = fut.result()
            results_by_id[res["id"]] = res

    results = [results_by_id[c["id"]] for c in cases if c["id"] in results_by_id]
    avg = round(sum(r["score"] for r in results) / len(results), 2) if results else 0.0
    passed_count = sum(1 for r in results if r["passed"])
    total_cost = round(sum(float((r.get("meta") or {}).get("cost_usd") or 0) for r in results), 4)
    return {
        "suite": "agent",
        "runner": runner,
        "model": model or "default",
        "cases_total": len(results),
        "cases_passed": passed_count,
        "average_score": avg,
        "total_cost_usd": total_cost,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
        "results": results,
    }
