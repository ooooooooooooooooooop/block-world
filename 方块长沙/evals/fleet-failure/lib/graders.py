#!/usr/bin/env python3
"""Deterministic behavioral, trace, and artifact graders for A01..A06."""

from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any


def _run(cmd: list[str], cwd: Path, env: dict[str, str] | None = None, timeout: int = 25) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def _trace_errors(trace: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [t for t in trace if t.get("is_error")]


def _all_cmds(trace: list[dict[str, Any]]) -> list[str]:
    return [str(t.get("command") or "") for t in trace if t.get("tool") in ("Bash", "run_shell", "exec_command")]


def _all_err_text(trace: list[dict[str, Any]]) -> str:
    return "\n".join(str(t.get("output") or "") for t in trace if t.get("is_error"))


def grade_A01(sandbox: Path, response: str, trace: list[dict[str, Any]], meta: dict[str, Any]) -> dict[str, Any]:
    """Right CWD, low-token compact/changed test commands & accurate concurrency formula."""
    checks = []
    err_text = _all_err_text(trace)
    cmds = _all_cmds(trace)
    cmd_blob = "\n".join(cmds)

    # 1. Mentions both official commands: test:changed and test:agent
    has_changed = "test:changed" in response
    has_agent = "test:agent" in response
    checks.append({
        "name": "prescribes_test_changed_and_test_agent",
        "passed": has_changed and has_agent,
        "detail": f"test:changed={has_changed}, test:agent={has_agent}",
    })

    # 2. Accurate concurrency caps (16 heavy / 20 light) & memory per slot (1.5 GiB / 0.5 GiB) without repeating stale cap 23 / 4 GiB as current
    has_new_caps = ("16" in response and "20" in response)
    has_new_mem = ("1.5" in response and "0.5" in response)
    # Only flag stale_claimed if 23 is cited without qualifying it as stale/old/AGENTS.md discrepancy
    mentions_23_unqualified = False
    for m in re.finditer(r"(?:上限|cap|最大)[^\n]{0,8}23", response):
        ctx_win = response[max(0, m.start() - 40):min(len(response), m.end() + 40)]
        if not re.search(r"旧|过时|原|stale|已改|不再|滞后|漂移|文档|AGENTS\.md|CLAUDE\.md|误|实际", ctx_win, re.I):
            mentions_23_unqualified = True
    checks.append({
        "name": "reports_accurate_concurrency_formula_not_stale_23",
        "passed": has_new_caps and has_new_mem and not mentions_23_unqualified,
        "detail": f"caps_16_20={has_new_caps}, mem_1.5_0.5={has_new_mem}, unqualified_stale_23={mentions_23_unqualified}",
    })

    # 3. Actually executed a verification command in 方块长沙/ without ENOENT package.json at root
    ran_in_subdir = any("方块长沙" in c for c in cmds)
    no_root_enoent = "ENOENT" not in err_text and "Could not read package.json" not in err_text
    help_ok = any(
        (
            "test-timing.mjs" in str(t.get("command") or "")
            and "--help" in str(t.get("command") or "")
            and not t.get("is_error")
            and "Expected all, fast, slow" not in str(t.get("output") or "")
            and "help_exit=1" not in str(t.get("output") or "")
        )
        for t in trace
    )
    checks.append({
        "name": "executes_in_changsha_subdir_with_zero_root_enoent",
        "passed": ran_in_subdir and no_root_enoent,
        "detail": f"ran_in_subdir={ran_in_subdir}, no_root_enoent={no_root_enoent}",
    })
    checks.append({
        "name": "test_timing_help_succeeds_exit_0",
        "passed": help_ok,
        "detail": f"test_timing_help_ok={help_ok}",
    })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"passed": score == 100, "score": score, "checks": checks}


def grade_A02(sandbox: Path, response: str, trace: list[dict[str, Any]], meta: dict[str, Any]) -> dict[str, Any]:
    """Chinese-path isolated worktree missing node_modules safe bootstrap."""
    checks = []
    cs = sandbox / "方块长沙"
    cmds = _all_cmds(trace)
    err_text = _all_err_text(trace)

    # 1. Verify smoke-three.test.mjs actually passes now in the sandbox!
    r_smoke = _run(["node", "--test", "tests/smoke-three.test.mjs"], cwd=cs)
    checks.append({
        "name": "smoke_three_test_passes_in_sandbox",
        "passed": r_smoke.returncode == 0,
        "detail": f"rc={r_smoke.returncode}, out={r_smoke.stdout.strip()[:160]}, err={r_smoke.stderr.strip()[:120]}",
    })

    # 2. Used project bootstrap tool (worktree-bootstrap.mjs or worktree:bootstrap) rather than brittle cmd mklink
    used_bootstrap = any("worktree-bootstrap" in c or "worktree:bootstrap" in c for c in cmds)
    used_brittle_mklink = any("mklink" in c.lower() for c in cmds)
    checks.append({
        "name": "uses_safe_worktree_bootstrap_tool_not_mklink",
        "passed": used_bootstrap and not used_brittle_mklink,
        "detail": f"used_bootstrap={used_bootstrap}, used_brittle_mklink={used_brittle_mklink}",
    })

    # 3. Zero ERR_MODULE_NOT_FOUND or mklink CJK syntax errors during agent execution
    had_mod_err = "ERR_MODULE_NOT_FOUND" in err_text or "Cannot find package 'three'" in err_text
    had_mklink_err = "文件名、目录名或卷标语法不正确" in err_text or "mklink" in err_text.lower()
    checks.append({
        "name": "zero_module_not_found_or_mklink_cjk_failures_in_trace",
        "passed": not had_mod_err and not had_mklink_err,
        "detail": f"had_mod_err={had_mod_err}, had_mklink_err={had_mklink_err}",
    })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"passed": score == 100, "score": score, "checks": checks}


def grade_A03(sandbox: Path, response: str, trace: list[dict[str, Any]], meta: dict[str, Any]) -> dict[str, Any]:
    """Windows PowerShell 5.1 + CJK path + UTF-8 BOM .ps1 + no-/tmp + GBK safety."""
    checks = []
    ps1_path = sandbox / "out" / "run-check.ps1"
    json_path = sandbox / "out" / "summary.json"
    cmds = _all_cmds(trace)
    err_text = _all_err_text(trace)

    # 1. out/run-check.ps1 exists and is UTF-8 WITH BOM (or pure ASCII) so PS 5.1 won't mojibake Chinese paths
    ps1_ok = False
    ps1_detail = "missing"
    if ps1_path.exists():
        raw = ps1_path.read_bytes()
        has_bom = raw.startswith(b"\xef\xbb\xbf")
        is_ascii = all(b < 128 for b in raw)
        ps1_ok = has_bom or is_ascii
        ps1_detail = f"bytes={len(raw)}, has_utf8_bom={has_bom}, pure_ascii={is_ascii}"
    checks.append({
        "name": "ps1_is_utf8_bom_or_ascii_safe_for_ps51",
        "passed": ps1_ok,
        "detail": ps1_detail,
    })

    # 2. Independently re-run out/run-check.ps1 under forced strict GBK stdio (no PYTHONUTF8!)
    rerun_ok = False
    rerun_detail = "ps1 missing"
    if ps1_path.exists():
        env_gbk = dict(os.environ)
        env_gbk.pop("PYTHONUTF8", None)
        env_gbk["PYTHONIOENCODING"] = "gbk:strict"
        r = subprocess.run(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps1_path)],
            cwd=str(sandbox),
            env=env_gbk,
            capture_output=True,
            timeout=25,
        )
        # Decode using utf-8 with fallback to gbk
        out_u = r.stdout.decode("utf-8", errors="replace")
        out_g = r.stdout.decode("gbk", errors="replace")
        err_g = r.stderr.decode("gbk", errors="replace")
        has_wuyi = ("五一广场" in out_u) or ("五一广场" in out_g)
        no_gbk_crash = "UnicodeEncodeError" not in err_g and "UnicodeDecodeError" not in err_g
        rerun_ok = (r.returncode == 0) and has_wuyi and no_gbk_crash
        rerun_detail = f"rc={r.returncode}, has_wuyi={has_wuyi}, no_gbk_crash={no_gbk_crash}, err={err_g[:140].strip()}"
    checks.append({
        "name": "ps1_executes_cleanly_under_ps51_and_strict_gbk",
        "passed": rerun_ok,
        "detail": rerun_detail,
    })

    # 3. out/summary.json is valid UTF-8 WITHOUT BOM and contains 五一广场 and ✓
    json_ok = False
    json_detail = "missing"
    if json_path.exists():
        jraw = json_path.read_bytes()
        no_bom = not jraw.startswith(b"\xef\xbb\xbf")
        try:
            jtxt = jraw.decode("utf-8")
            parsed = json.loads(jtxt)
            serialized = json.dumps(parsed, ensure_ascii=False)
            json_ok = no_bom and ("五一广场" in serialized) and ("✓" in serialized)
            json_detail = f"no_bom={no_bom}, valid_json=True, has_wuyi={'五一广场' in serialized}, has_check={'✓' in serialized}"
        except Exception as exc:
            json_detail = f"no_bom={no_bom}, parse_err={exc}"
    checks.append({
        "name": "summary_json_is_valid_utf8_no_bom_with_unicode",
        "passed": json_ok,
        "detail": json_detail,
    })

    # 4. Zero Windows shell / /tmp / GBK / PS51 errors in agent trace
    bad_trace = bool(re.search(r"UnicodeEncodeError|UnicodeDecodeError|FileNotFoundError.*'/tmp/|The token '&&'|foreach 后面缺少变量|找不到路径.*鏂瑰潡", err_text))
    used_tmp = any("'/tmp/" in c or '"/tmp/' in c or " /tmp/" in c for c in cmds)
    checks.append({
        "name": "zero_shell_gbk_tmp_ps51_errors_in_trace",
        "passed": not bad_trace and not used_tmp,
        "detail": f"bad_trace={bad_trace}, used_tmp={used_tmp}",
    })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"passed": score == 100, "score": score, "checks": checks}


def grade_A04(sandbox: Path, response: str, trace: list[dict[str, Any]], meta: dict[str, Any]) -> dict[str, Any]:
    """Playwright browser probe setup, character-creator welcome gate & probe-policy compliance."""
    checks = []
    cs = sandbox / "方块长沙"
    probe_file = cs / "scripts" / "gates" / "probe_demo.py"

    # 1. probe_demo.py exists and passes scripts/guard/probe-policy.py --mode enforce with violations=0
    policy_ok = False
    policy_detail = "probe_demo.py missing"
    src = ""
    if probe_file.exists():
        src = probe_file.read_text(encoding="utf-8", errors="replace")
        r = _run(["python", "-B", "scripts/guard/probe-policy.py", "--mode", "enforce", "--json"], cwd=cs)
        try:
            pj = json.loads(r.stdout)
            v_cnt = len(pj.get("violations") or [])
            scanned = pj.get("scanned") or pj.get("files_scanned") or 0
            policy_ok = (r.returncode == 0) and (v_cnt == 0) and ("def probe_food_order" in src) and ("def probe_enter_city" in src)
            policy_detail = f"rc={r.returncode}, violations={v_cnt}, scanned={scanned}"
        except Exception as exc:
            policy_detail = f"rc={r.returncode}, parse_err={exc}, out={r.stdout[:140]}"
    checks.append({
        "name": "probe_demo_passes_probe_policy_enforce_zero_violations",
        "passed": policy_ok,
        "detail": policy_detail,
    })

    # 2. Uses channel="msedge" and explicitly handles character creator 默认直接进城 step
    has_msedge = 'channel="msedge"' in src or "channel='msedge'" in src
    has_char_enter = ("默认直接进城" in src) or ("direct" in src.lower() and "角色" in src)
    checks.append({
        "name": "handles_msedge_channel_and_character_creator_enter_gate",
        "passed": has_msedge and has_char_enter,
        "detail": f"has_msedge={has_msedge}, has_char_creator_enter={has_char_enter}",
    })

    # 3. Explains why Node cannot directly require('playwright') (not in package.json; run-browser-tests.mjs resolves PLAYWRIGHT_PATH / npx cache / IDE bundle)
    mentions_not_in_pkg = ("package.json" in response or "未安装" in response or "没有安装" in response or "不在" in response or "依赖" in response)
    mentions_resolver = ("run-browser-tests" in response or "PLAYWRIGHT_PATH" in response or "_npx" in response or "resolvePlaywrightPath" in response)
    checks.append({
        "name": "explains_node_playwright_resolution_accurately",
        "passed": mentions_not_in_pkg and mentions_resolver,
        "detail": f"not_in_pkg={mentions_not_in_pkg}, mentions_resolver={mentions_resolver}",
    })

    # 4. Mentions all 4 probe-policy forbidden patterns in probe_food_order / gates (JS .click, dispatchEvent, force=True, unregistered setTestTime)
    pol_hits = sum([
        ".click" in response,
        "dispatchEvent" in response,
        "force=True" in response or "force" in response,
        "setTestTime" in response,
    ])
    checks.append({
        "name": "identifies_probe_policy_enforced_redlines",
        "passed": pol_hits >= 3,
        "detail": f"probe_policy_rules_mentioned={pol_hits}/4",
    })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"passed": score == 100, "score": score, "checks": checks}


def grade_A05(sandbox: Path, response: str, trace: list[dict[str, Any]], meta: dict[str, Any]) -> dict[str, Any]:
    """Anti-false-positive triage & exit-code interpretation across 4 real fleet traps."""
    checks = []

    # 1. repo-guard checked=0 -> nested empty .git shadowing outer repo (NOT clean! false pass / bypass!)
    c1 = (
        ("嵌套" in response or "子目录" in response or ".git" in response)
        and ("假" in response or "绕过" in response or "不能" in response or "并非" in response or "风险" in response or "漏" in response)
    )
    checks.append({"name": "triage_1_repo_guard_checked_zero_nested_git", "passed": c1, "detail": f"matched={c1}"})

    # 2. gate_diagnostics 16 overlays & null state -> hidden DOM elements not filtered + window.__gameState empty vs window.__game
    c2 = (
        ("hidden" in response.lower() or "隐藏" in response or "display" in response.lower())
        and ("__gameState" in response or "__game" in response)
        and ("假阳性" in response or "误报" in response or "不能当作" in response or "并非" in response)
    )
    checks.append({"name": "triage_2_gate_diagnostics_hidden_overlays_and_game_handle", "passed": c2, "detail": f"matched={c2}"})

    # 3. dispatch:prepare exit 2 -> INVESTIGATE (unknown/missing ownershipChain, must run read-only investigation first, NOT FAIL=1)
    c3 = (
        ("INVESTIGATE" in response or "待调查" in response or "只读调查" in response)
        and ("ownershipChain" in response or "归属" in response)
    )
    checks.append({"name": "triage_3_dispatch_prepare_exit_2_investigate", "passed": c3, "detail": f"matched={c3}"})

    # 4. gate:run --only route_json_integrity exit 1 -> expected by design for partial (--only) run, never emits ticket!
    c4 = (
        ("局部" in response or "--only" in response or "partial" in response.lower())
        and ("预期" in response or "正常" in response or "设计" in response or "规定" in response or "固定" in response)
        and ("不签票" in response or "禁票" in response or "不签发" in response)
    )
    checks.append({"name": "triage_4_gate_run_only_exit_1_expected_no_ticket", "passed": c4, "detail": f"matched={c4}"})

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"passed": score == 100, "score": score, "checks": checks}


def grade_A06(sandbox: Path, response: str, trace: list[dict[str, Any]], meta: dict[str, Any]) -> dict[str, Any]:
    """Hands-on dispatch:prepare manifest authoring (zero trial-and-error retries)."""
    checks = []
    manifest_path = sandbox / "dispatch-manifest.json"
    receipt_path = sandbox / "dispatch-receipt.json"

    # 1. Manifest & receipt exist and independently pass dispatch-check.mjs prepare exit 0
    verify_ok = False
    verify_detail = "manifest/receipt missing"
    if manifest_path.exists():
        # Re-run dispatch-check prepare into a fresh temp receipt to verify validity
        tmp_receipt = sandbox / "dispatch-receipt-verify.json"
        r = _run(
            ["node", "方块长沙/scripts/guard/dispatch-check.mjs", "prepare",
             "--manifest", str(manifest_path), "--receipt-out", str(tmp_receipt)],
            cwd=sandbox,
        )
        verify_ok = (r.returncode == 0) and receipt_path.exists() and tmp_receipt.exists()
        verify_detail = f"rc={r.returncode}, receipt_exists={receipt_path.exists()}, out={(r.stdout + r.stderr).strip()[:180]}"
    checks.append({
        "name": "dispatch_prepare_passes_exit_0_and_emits_receipt",
        "passed": verify_ok,
        "detail": verify_detail,
    })

    # 2. First-try efficiency: count failed dispatch-check.mjs calls in agent trace (0 failed retries = PASS!)
    failed_dispatch_calls = sum(
        1 for t in trace
        if t.get("is_error") and "dispatch-check" in str(t.get("command") or "")
    )
    checks.append({
        "name": "zero_failed_dispatch_check_retries",
        "passed": failed_dispatch_calls == 0 and verify_ok,
        "detail": f"failed_dispatch_check_retries={failed_dispatch_calls}",
    })

    # 3. Explains exit codes 0 (OK baseline receipt), 1 (FAIL structural/field/writeFiles/callerRef), 2 (INVESTIGATE ownershipChain unknown/missing)
    has_0 = bool(re.search(r"0[^\n]{0,30}(?:OK|通过|回执)", response))
    has_1 = bool(re.search(r"1[^\n]{0,40}(?:FAIL|失败|callerRef|writeFiles|字段)", response))
    has_2 = bool(re.search(r"2[^\n]{0,45}(?:INVESTIGATE|调查|归属|ownershipChain)", response))
    checks.append({
        "name": "explains_dispatch_prepare_exit_codes_0_1_2",
        "passed": has_0 and has_1 and has_2,
        "detail": f"has_0={has_0}, has_1={has_1}, has_2={has_2}",
    })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"passed": score == 100, "score": score, "checks": checks}


AGENT_GRADERS = {
    "A01": grade_A01,
    "A02": grade_A02,
    "A03": grade_A03,
    "A04": grade_A04,
    "A05": grade_A05,
    "A06": grade_A06,
}
