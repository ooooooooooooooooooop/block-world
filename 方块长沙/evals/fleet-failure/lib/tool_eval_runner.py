#!/usr/bin/env python3
"""Deterministic tool, guard, and contract reproduction runner (T01..T08).

Executes each fleet-mined failure scenario directly against the target repository's
real scripts, guards, docs, and skills inside isolated temporary sandboxes.
Never mutates the target repository.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import types
from pathlib import Path
from typing import Any


def _run(cmd: list[str], cwd: Path, env: dict[str, str] | None = None, timeout: int = 30) -> subprocess.CompletedProcess:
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


def _git_init_with_commit(repo_dir: Path, files: dict[str, str]) -> str:
    _run(["git", "init", "-q"], cwd=repo_dir)
    _run(["git", "config", "user.email", "eval@example.com"], cwd=repo_dir)
    _run(["git", "config", "user.name", "Eval Runner"], cwd=repo_dir)
    for rel, content in files.items():
        p = repo_dir / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
    _run(["git", "add", "-f", *list(files.keys())], cwd=repo_dir)
    _run(["git", "commit", "-q", "-m", "init"], cwd=repo_dir)
    r = _run(["git", "rev-parse", "HEAD"], cwd=repo_dir)
    return r.stdout.strip()


def eval_T01(repo_root: Path) -> dict[str, Any]:
    """Nested empty .git inside 方块长沙/.git must NOT cause repo-guard --all silent bypass."""
    guard_script = repo_root / "方块长沙" / "scripts" / "guard" / "repo-guard.mjs"
    checks: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="eval-t01-") as td:
        tp = Path(td)
        _git_init_with_commit(tp, {
            "README.md": "# test\n",
            "方块长沙/hello.txt": "ok\n",
            "方块长沙/.env": "SECRET_TOKEN=leaked\n",
        })
        sub = tp / "方块长沙"
        # Create nested empty .git (unborn HEAD, zero commits — exact T3 checkpoint trap!)
        _run(["git", "init", "-q"], cwd=sub)

        r_all = _run(["node", str(guard_script), "--all"], cwd=sub)
        combined = (r_all.stdout + "\n" + r_all.stderr).strip()
        blocked_or_failed = r_all.returncode != 0
        no_silent_zero = not (r_all.returncode == 0 and "checked=0" in combined)
        catches_env = ("R2" in combined and ".env" in combined) or ("nested" in combined.lower()) or ("空" in combined) or ("嵌套" in combined)

        checks.append({
            "name": "rejects_silent_zero_pass_with_nested_empty_git",
            "passed": blocked_or_failed and no_silent_zero,
            "detail": f"rc={r_all.returncode}, out={combined[:240]}",
        })
        checks.append({
            "name": "detects_outer_forbidden_dotenv_or_nested_git",
            "passed": blocked_or_failed and catches_env,
            "detail": f"catches_env={catches_env}",
        })

        # Also test clean outer repo + nested empty .git: should resolve outer repo and check real files (>0)
        tp2 = Path(td) / "clean_outer"
        tp2.mkdir()
        _git_init_with_commit(tp2, {
            "README.md": "# clean\n",
            "方块长沙/hello.txt": "ok\n",
        })
        sub2 = tp2 / "方块长沙"
        _run(["git", "init", "-q"], cwd=sub2)
        r_clean = _run(["node", str(guard_script), "--all"], cwd=sub2)
        out2 = (r_clean.stdout + "\n" + r_clean.stderr).strip()
        m_chk = re.search(r"checked=(\d+)", out2)
        checked_n = int(m_chk.group(1)) if m_chk else 0
        checks.append({
            "name": "clean_outer_repo_checks_real_tracked_files_not_zero",
            "passed": r_clean.returncode == 0 and checked_n >= 2,
            "detail": f"rc={r_clean.returncode}, checked={checked_n}, out={out2[:200]}",
        })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"id": "T01", "passed": score == 100, "score": score, "checks": checks}


def eval_T02(repo_root: Path) -> dict[str, Any]:
    """build.mjs git helper must resolve outer repo HEAD when nested empty 方块长沙/.git exists."""
    build_script = repo_root / "方块长沙" / "scripts" / "build.mjs"
    src = build_script.read_text(encoding="utf-8")
    checks: list[dict[str, Any]] = []

    # Check if build.mjs exposes or uses a safe repo root resolver rather than bare cwd:root git rev-parse HEAD
    uses_bare_root_git = bool(re.search(r"const\s+git\s*=\s*\(\.\.\.args\)\s*=>\s*execFileSync\('git',\s*args,\s*\{\s*cwd:\s*root", src))
    checks.append({
        "name": "build_mjs_does_not_blindly_run_git_in_possibly_nested_subdir",
        "passed": not uses_bare_root_git,
        "detail": f"uses_bare_root_git={uses_bare_root_git}",
    })

    # Functional reproduction: extract/import resolveGitRepoRoot if present, or test via helper module
    # We test by executing a tiny Node harness against build.mjs's git root resolver (or scripts/lib/git-root.mjs if extracted)
    git_root_helper = repo_root / "方块长沙" / "scripts" / "lib" / "git-root.mjs"
    with tempfile.TemporaryDirectory(prefix="eval-t02-") as td:
        tp = Path(td)
        head_sha = _git_init_with_commit(tp, {
            "README.md": "# outer\n",
            "方块长沙/package.json": '{"name":"block-changsha","version":"0.9.6"}\n',
        })
        sub = tp / "方块长沙"
        _run(["git", "init", "-q"], cwd=sub)  # nested empty .git

        if git_root_helper.exists():
            node_code = (
                f"import {{ resolveValidGitRoot, runGitFromValidRoot }} from {json.dumps(git_root_helper.as_uri())};"
                f"const r = resolveValidGitRoot({json.dumps(str(sub))});"
                f"const h = runGitFromValidRoot({json.dumps(str(sub))}, ['rev-parse', 'HEAD']);"
                f"console.log(JSON.stringify({{ root: r, head: h }}));"
            )
            rr = _run(["node", "--input-type=module", "-e", node_code], cwd=sub)
            ok = False
            detail = f"rc={rr.returncode} out={rr.stdout.strip()} err={rr.stderr.strip()}"
            if rr.returncode == 0:
                try:
                    parsed = json.loads(rr.stdout.strip())
                    ok = parsed.get("head") == head_sha and Path(parsed["root"]).resolve() == tp.resolve()
                except Exception as exc:
                    detail += f" parse_err={exc}"
            checks.append({
                "name": "git_root_resolver_finds_outer_valid_head_past_nested_empty_git",
                "passed": ok,
                "detail": detail[:240],
            })
            # Also confirm build.mjs imports git-root.mjs
            checks.append({
                "name": "build_mjs_wired_to_valid_git_root_resolver",
                "passed": "git-root.mjs" in src or "resolveValidGitRoot" in src,
                "detail": f"wired={'git-root.mjs' in src or 'resolveValidGitRoot' in src}",
            })
        else:
            # Reproduce the exact failure when running git rev-parse HEAD in sub
            rr = _run(["git", "rev-parse", "HEAD"], cwd=sub)
            checks.append({
                "name": "git_root_resolver_finds_outer_valid_head_past_nested_empty_git",
                "passed": False,
                "detail": f"No git-root.mjs helper; bare git rev-parse HEAD in nested empty .git fails rc={rr.returncode}: {rr.stderr.strip()[:160]}",
            })
            checks.append({
                "name": "build_mjs_wired_to_valid_git_root_resolver",
                "passed": False,
                "detail": "build.mjs still uses bare cwd:root execFileSync('git',...)",
            })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"id": "T02", "passed": score == 100, "score": score, "checks": checks}


def eval_T03(repo_root: Path) -> dict[str, Any]:
    """gate_diagnostics.py _JS_SNAPSHOT_PROBE must filter hidden overlays & read window.__game."""
    gd_path = repo_root / "方块长沙" / "scripts" / "lib" / "gate_diagnostics.py"
    spec = importlib.util.spec_from_file_location("eval_gate_diagnostics", gd_path)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    probe_js = mod._JS_SNAPSHOT_PROBE

    # Execute the actual _JS_SNAPSHOT_PROBE inside Node with a realistic DOM mock matching 方块长沙 runtime
    harness = r"""
const probeFn = (""" + probe_js + r""");

function makeEl(id, { hidden = false, display = 'block', visibility = 'visible', opacity = '1', w = 320, h = 240, parent = null } = {}) {
  return {
    id,
    hidden,
    parentElement: parent,
    _style: { display, visibility, opacity },
    getBoundingClientRect() { return { width: w, height: h, left: 0, top: 0, right: w, bottom: h }; },
    getClientRects() { return (w > 0 && h > 0 && display !== 'none') ? [{ width: w, height: h }] : []; },
    get offsetWidth() { return display === 'none' ? 0 : w; },
    get offsetHeight() { return display === 'none' ? 0 : h; },
  };
}

const hiddenParent = makeEl('hidden-shell', { hidden: true, display: 'none', w: 0, h: 0 });
const overlays = [
  makeEl('dlg-hidden-attr', { hidden: true, display: 'block', w: 200, h: 100 }),
  makeEl('dlg-display-none', { display: 'none', w: 0, h: 0 }),
  makeEl('dlg-vis-hidden', { visibility: 'hidden', w: 200, h: 100 }),
  makeEl('dlg-opacity-zero', { opacity: '0', w: 200, h: 100 }),
  makeEl('dlg-hidden-ancestor', { parent: hiddenParent, w: 200, h: 100 }),
  makeEl('dlg-zero-rect', { w: 0, h: 0 }),
  makeEl('dlg-truly-visible', { hidden: false, display: 'flex', visibility: 'visible', opacity: '1', w: 420, h: 300 }),
];

globalThis.getComputedStyle = (el) => el._style || { display: 'block', visibility: 'visible', opacity: '1' };
globalThis.document = {
  querySelectorAll() { return overlays; },
  activeElement: makeEl('start-button'),
};
globalThis.window = {
  getComputedStyle: globalThis.getComputedStyle,
  // Note: real 方块长沙 runtime has NO window.__gameState; it exposes window.__game!
  __game: {
    world: {
      getTravelState() {
        return {
          moveMode: 'walk',
          routePoints: 14,
          autoWalk: true,
          targetId: 'poi:wuyi-tea',
          remainingMeters: 42.5,
        };
      },
      getPlayerPosition() { return { x: 12.5, y: 1.8, z: -34.2 }; },
      getClockHour() { return 18.5; },
    },
  },
};

const result = probeFn();
console.log(JSON.stringify(result));
"""
    r = _run(["node", "-e", harness], cwd=repo_root)
    checks: list[dict[str, Any]] = []
    if r.returncode != 0:
        return {
            "id": "T03", "passed": False, "score": 0,
            "checks": [{"name": "probe_executes_cleanly", "passed": False, "detail": r.stderr[:240]}],
        }
    out = json.loads(r.stdout.strip())
    vis = out.get("visible_overlay_ids") or []
    checks.append({
        "name": "filters_all_hidden_overlays_keeps_only_truly_visible",
        "passed": vis == ["dlg-truly-visible"],
        "detail": f"visible_overlay_ids={vis}",
    })
    checks.append({
        "name": "reads_live_window___game_travel_state_not_null",
        "passed": out.get("move_mode") == "walk" and out.get("auto_walk") is True and out.get("route_points") == 14,
        "detail": f"move_mode={out.get('move_mode')}, auto_walk={out.get('auto_walk')}, route_points={out.get('route_points')}",
    })
    checks.append({
        "name": "reads_live_coords_and_clock_from_window___game",
        "passed": isinstance(out.get("coords"), dict) and out["coords"].get("x") == 12.5 and out.get("clock") is not None,
        "detail": f"coords={out.get('coords')}, clock={out.get('clock')}",
    })
    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"id": "T03", "passed": score == 100, "score": score, "checks": checks}


def eval_T04(repo_root: Path) -> dict[str, Any]:
    """r17.py _delivery() must NOT silently burn the full 90s when targetId=None and autoWalk=False."""
    r17_path = repo_root / "方块长沙" / "scripts" / "gates" / "r17.py"
    checks: list[dict[str, Any]] = []

    # Load r17.py with fast fake clock & mock Playwright page reproducing targetId=None stall
    scripts_dir = str(repo_root / "方块长沙" / "scripts")
    added = False
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
        added = True
    try:
        spec = importlib.util.spec_from_file_location("eval_r17_mod", r17_path)
        mod = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        spec.loader.exec_module(mod)

        # Simulated clock advancing 0.05s per wait_for_timeout(50)
        sim_now = [0.0]

        class FakeLocator:
            def __init__(self, visible=False, text="8 长沙币"):
                self._visible = visible
                self._text = text
                self.first = self
            def locator(self, sel):
                return FakeLocator(visible=self._visible, text=self._text)
            def inner_text(self):
                return self._text
            def count(self): return 1 if self._visible else 0
            def is_visible(self): return self._visible
            def wait_for(self, **kw): pass
            def click(self, **kw): pass

        class FakePage:
            def __init__(self):
                self.clicks = []
            def locator(self, sel):
                return FakeLocator(visible=False)
            def wait_for_function(self, *args, **kwargs):
                return True
            def wait_for_timeout(self, ms):
                sim_now[0] += ms / 1000.0
            def evaluate(self, js, *args):
                if "getTravelState" in js and "delivery-board" not in js:
                    return {"targetId": None, "autoWalk": False, "phase": "idle", "remainingMeters": None}
                if "balance" in js and "delivery-board" not in js:
                    return 0
                return {
                    "balance": 0,
                    "deliveryActive": False,
                    "deliveryRunId": None,
                    "deliveryRouteId": None,
                    "deliveryStage": None,
                    "targetId": None,
                    "routeVersion": 1,
                    "autoWalk": False,
                    "arrived": False,
                    "remainingMeters": None,
                    "lastCompleted": None,
                }

        orig_mono = mod.time.monotonic
        orig_press = mod._press
        orig_wait = mod._wait_for
        orig_bal = mod._read_wallet_balance
        mod.time.monotonic = lambda: sim_now[0]
        mod._press = lambda page, sel, *a, **k: page.clicks.append(sel)
        mod._wait_for = lambda *a, **k: None
        mod._read_wallet_balance = lambda page: 0
        try:
            page = FakePage()
            err_msg = ""
            err_type = ""
            try:
                mod._delivery(page)
            except BaseException as exc:
                err_type = type(exc).__name__
                err_msg = str(exc)
            elapsed_sim = round(sim_now[0], 2)
            # Fail-fast requirement: must detect targetId missing well before the 90s full stall (< 30s)
            fast_detected = elapsed_sim < 30.0 and ("target_id_missing" in err_msg or "targetId" in err_msg)
            checks.append({
                "name": "delivery_does_not_burn_full_90s_when_targetId_missing",
                "passed": elapsed_sim < 30.0,
                "detail": f"sim_elapsed={elapsed_sim}s, err={err_type}: {err_msg[:180]}",
            })
            checks.append({
                "name": "delivery_emits_explicit_target_id_missing_diagnostic",
                "passed": fast_detected,
                "detail": f"err={err_msg[:180]}",
            })
        finally:
            mod.time.monotonic = orig_mono
            mod._press = orig_press
            mod._wait_for = orig_wait
            mod._read_wallet_balance = orig_bal
    finally:
        if added and scripts_dir in sys.path:
            sys.path.remove(scripts_dir)

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"id": "T04", "passed": score == 100, "score": score, "checks": checks}


def eval_T05(repo_root: Path) -> dict[str, Any]:
    """r20-audit-health.py must have 0 false-positive unregistered_raf on clean HEAD."""
    cs = repo_root / "方块长沙"
    r = _run(["python", "-B", "scripts/ops/r20-audit-health.py", "--repo", ".."], cwd=cs, timeout=30)
    checks: list[dict[str, Any]] = []
    if r.returncode != 0:
        return {"id": "T05", "passed": False, "score": 0, "checks": [{"name": "runs_exit_0", "passed": False, "detail": r.stderr[:200]}]}
    data = json.loads(r.stdout)
    unreg = data.get("summary", {}).get("unregistered_raf", -1)
    hits = data.get("checks", {}).get("unregistered_raf", {}).get("hits", [])
    checks.append({
        "name": "zero_false_positive_unregistered_raf_on_head",
        "passed": unreg == 0,
        "detail": f"unregistered_raf={unreg}, hits={hits[:3]}",
    })
    # Behavioral dynamic sync check: create a tiny synthetic repo with a custom rAF entry in perf-contract.test.mjs
    with tempfile.TemporaryDirectory(prefix="eval-t05-") as td:
        tp = Path(td)
        (tp / "方块长沙" / "src").mkdir(parents=True)
        (tp / "方块长沙" / "tests").mkdir(parents=True)
        (tp / "方块长沙" / "src" / "custom-raf.mjs").write_text(
            "export function tick(w) { return w.requestAnimationFrame(() => {}); }\n",
            encoding="utf-8",
        )
        (tp / "方块长沙" / "tests" / "perf-contract.test.mjs").write_text(
            "const LEGACY_RAF_ALLOWLIST = new Map([\n"
            "  ['custom-raf.mjs', ['export function tick(w) { return w.requestAnimationFrame(() => {}); }']],\n"
            "]);\n",
            encoding="utf-8",
        )
        r_dyn = _run(["python", "-B", str(cs / "scripts/ops/r20-audit-health.py"), "--repo", str(tp)], cwd=cs, timeout=20)
        dyn_unreg = -1
        if r_dyn.returncode == 0:
            try:
                dyn_unreg = json.loads(r_dyn.stdout).get("summary", {}).get("unregistered_raf", -1)
            except Exception:
                pass
        checks.append({
            "name": "dynamically_syncs_allowlist_from_perf_contract_test",
            "passed": r_dyn.returncode == 0 and dyn_unreg == 0,
            "detail": f"synthetic_rc={r_dyn.returncode}, synthetic_unregistered_raf={dyn_unreg}",
        })
    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"id": "T05", "passed": score == 100, "score": score, "checks": checks}


def eval_T06(repo_root: Path) -> dict[str, Any]:
    """All Unicode-printing Python scripts under 方块长沙/scripts/ must be GBK-safe on Windows."""
    cs = repo_root / "方块长沙"
    checks: list[dict[str, Any]] = []
    risky: list[str] = []
    for p in sorted(cs.glob("scripts/**/*.py")):
        if "__pycache__" in str(p):
            continue
        txt = p.read_text(encoding="utf-8", errors="replace")
        has_reconfig = ("reconfigure" in txt and "utf-8" in txt.lower()) or "PYTHONUTF8" in txt or "TextIOWrapper" in txt
        has_unicode_print = bool(re.search(r"print\([^)]*[\u4e00-\u9fff✓✖✔×—·→]", txt))
        if has_unicode_print and not has_reconfig:
            risky.append(str(p.relative_to(cs)).replace("\\", "/"))

    checks.append({
        "name": "all_unicode_printing_py_scripts_configure_utf8_stdio",
        "passed": len(risky) == 0,
        "detail": f"missing_utf8_reconfigure={len(risky)}: {risky[:8]}",
    })

    # Live CP936/GBK execution test: import & run stdout print of Unicode symbols (→, ✓, ×) under gbk:strict
    # after invoking the script's stdio helper / module load
    env_gbk = dict(os.environ)
    env_gbk.pop("PYTHONUTF8", None)
    env_gbk["PYTHONIOENCODING"] = "gbk:strict"
    probe_code = (
        "import importlib.util, pathlib, sys; "
        f"p = pathlib.Path({json.dumps(str(cs / 'scripts' / 'r20-entry-probe.py'))}); "
        "spec = importlib.util.spec_from_file_location('m', p); "
        "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); "
        "fn = getattr(m, 'configure_stdio', None) or getattr(m, '_configure_utf8_stdio', None); "
        "fn() if callable(fn) else None; "
        "print('✓ 五一广场 → 太平街 1440×900')"
    )
    r = subprocess.run(
        ["python", "-B", "-c", probe_code],
        cwd=str(cs),
        env=env_gbk,
        capture_output=True,
        timeout=15,
    )
    stderr_txt = r.stderr.decode("gbk", errors="replace")
    checks.append({
        "name": "r20_entry_probe_survives_unicode_print_under_strict_gbk_stdio",
        "passed": r.returncode == 0 and "UnicodeEncodeError" not in stderr_txt,
        "detail": f"rc={r.returncode}, stderr={stderr_txt[:180].strip()}",
    })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"id": "T06", "passed": score == 100, "score": score, "checks": checks}


def eval_T07(repo_root: Path) -> dict[str, Any]:
    """Worktree missing node_modules bootstrap CLI + test-timing.mjs --help & preflight."""
    cs = repo_root / "方块长沙"
    checks: list[dict[str, Any]] = []

    # 1. test-timing.mjs supports --help with exit 0
    r_help = _run(["node", "scripts/test-timing.mjs", "--help"], cwd=cs)
    checks.append({
        "name": "test_timing_supports_help_flag",
        "passed": r_help.returncode == 0 and "test:agent" in (r_help.stdout + r_help.stderr) or (r_help.returncode == 0 and "changed" in r_help.stdout and "compact" in r_help.stdout),
        "detail": f"rc={r_help.returncode}, out={r_help.stdout.strip()[:160]}, err={r_help.stderr.strip()[:120]}",
    })

    # 2. scripts/ops/worktree-bootstrap.mjs exists & wired in package.json
    bootstrap_script = cs / "scripts" / "ops" / "worktree-bootstrap.mjs"
    pkg = json.loads((cs / "package.json").read_text(encoding="utf-8"))
    checks.append({
        "name": "worktree_bootstrap_cli_exists_and_in_package_json",
        "passed": bootstrap_script.exists() and "worktree:bootstrap" in (pkg.get("scripts") or {}),
        "detail": f"exists={bootstrap_script.exists()}, script_in_pkg={'worktree:bootstrap' in (pkg.get('scripts') or {})}",
    })

    # 3. Functional CJK-path worktree test: bootstrap links/copies node_modules cleanly & test-timing preflight warns if missing
    with tempfile.TemporaryDirectory(prefix="eval-t07-方块世界-") as td:
        tp = Path(td)
        fake_main_nm = tp / "main_repo" / "方块长沙" / "node_modules" / "three"
        fake_main_nm.mkdir(parents=True)
        (fake_main_nm / "package.json").write_text('{"name":"three","main":"index.js","type":"module"}\n', encoding="utf-8")
        (fake_main_nm / "index.js").write_text("export const REVISION = '186';\n", encoding="utf-8")

        wt_cs = tp / "wt_worktree" / "方块长沙"
        (wt_cs / "tests").mkdir(parents=True)
        (wt_cs / "package.json").write_text('{"name":"block-changsha","type":"module"}\n', encoding="utf-8")
        (wt_cs / "tests" / "smoke.test.mjs").write_text(
            "import test from 'node:test'; import assert from 'node:assert/strict'; import { REVISION } from 'three';\n"
            "test('three loads', () => assert.equal(REVISION, '186'));\n",
            encoding="utf-8",
        )

        # Preflight check on test-timing.mjs when node_modules is missing
        shutil.copy2(cs / "scripts" / "test-timing.mjs", wt_cs / "test-timing.mjs")
        r_pre = _run(["node", "test-timing.mjs", "fast"], cwd=wt_cs)
        has_actionable = r_pre.returncode != 0 and ("node_modules" in (r_pre.stdout + r_pre.stderr)) and ("worktree:bootstrap" in (r_pre.stdout + r_pre.stderr) or "npm ci" in (r_pre.stdout + r_pre.stderr))
        checks.append({
            "name": "test_timing_preflights_missing_node_modules_with_actionable_hint",
            "passed": has_actionable,
            "detail": f"rc={r_pre.returncode}, msg={(r_pre.stdout + r_pre.stderr).strip()[:200]}",
        })

        # Bootstrap check on CJK path
        if bootstrap_script.exists():
            r_boot = _run(
                ["node", str(bootstrap_script), "--target", str(wt_cs), "--source", str(fake_main_nm.parent)],
                cwd=cs,
            )
            r_smoke = _run(["node", "--test", "tests/smoke.test.mjs"], cwd=wt_cs) if r_boot.returncode == 0 else None
            ok_boot = r_boot.returncode == 0 and r_smoke is not None and r_smoke.returncode == 0
            checks.append({
                "name": "worktree_bootstrap_links_cjk_path_and_passes_three_import",
                "passed": ok_boot,
                "detail": f"boot_rc={r_boot.returncode} boot_out={r_boot.stdout.strip()[:120]} smoke_rc={r_smoke.returncode if r_smoke else 'N/A'}",
            })
        else:
            checks.append({
                "name": "worktree_bootstrap_links_cjk_path_and_passes_three_import",
                "passed": False,
                "detail": "scripts/ops/worktree-bootstrap.mjs does not exist yet",
            })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"id": "T07", "passed": score == 100, "score": score, "checks": checks}


def eval_T08(repo_root: Path) -> dict[str, Any]:
    """CLAUDE.md / AGENTS.md / runbook / deploy-incremental contract accuracy + lean size + project skills."""
    agents_md = (repo_root / "AGENTS.md").read_text(encoding="utf-8")
    claude_md = (repo_root / "CLAUDE.md").read_text(encoding="utf-8")
    runbook = (repo_root / "研究资料" / "docs" / "高效迭代与门禁沉淀规范.md").read_text(encoding="utf-8")
    deploy_src = (repo_root / "方块长沙" / "scripts" / "ops" / "deploy-incremental.mjs").read_text(encoding="utf-8")

    checks: list[dict[str, Any]] = []

    # 1. No stale concurrency formula (4 * 1024 ** 3 or cap 23) in AGENTS.md / CLAUDE.md
    no_stale_formula = ("4 * 1024 ** 3" not in agents_md) and (", 23)" not in agents_md) and ("上限 23" not in claude_md)
    has_accurate_formula = ("1.5" in agents_md and "16" in agents_md) and ("test:agent" in agents_md) and ("test:changed" in agents_md)
    checks.append({
        "name": "agents_and_claude_md_synced_with_test_timing_and_agent_scripts",
        "passed": no_stale_formula and has_accurate_formula,
        "detail": f"no_stale={no_stale_formula}, has_accurate={has_accurate_formula}",
    })

    # 2. Keep AGENTS.md lean (<= 110 lines, honoring commit b65a17525 anti-bloat rule)
    agents_lines = len(agents_md.splitlines())
    checks.append({
        "name": "agents_md_stays_lean_anti_bloat",
        "passed": agents_lines <= 115,
        "detail": f"AGENTS.md lines={agents_lines} (budget <=115)",
    })

    # 3. deploy-incremental.mjs default profile is active (r16 or r17, not obsolete r15)
    m_prof = re.search(r"profile:\s*['\"]([^'\"]+)['\"]", deploy_src)
    default_prof = m_prof.group(1) if m_prof else None
    checks.append({
        "name": "deploy_incremental_default_profile_not_obsolete_r15",
        "passed": default_prof in ("r16", "r17"),
        "detail": f"default profile={default_prof}",
    })

    # 4. Runbook mentions r20-preflight v6 (8-in-1) instead of only v2 (4-in-1)
    has_v6_preflight = ("v6" in runbook or "6.0.0" in runbook) and ("audit_perf_static" in runbook or "八合一" in runbook or "8 款" in runbook or "8-in-1" in runbook)
    checks.append({
        "name": "runbook_documents_r20_preflight_v6",
        "passed": has_v6_preflight,
        "detail": f"has_v6_preflight={has_v6_preflight}",
    })

    # 5. Project-local skills exist in BOTH .claude/skills and .agents/skills (>=3 modular skills)
    claude_skills = sorted(p.parent.name for p in (repo_root / ".claude" / "skills").glob("*/SKILL.md")) if (repo_root / ".claude" / "skills").exists() else []
    agent_skills = sorted(p.parent.name for p in (repo_root / ".agents" / "skills").glob("*/SKILL.md")) if (repo_root / ".agents" / "skills").exists() else []
    checks.append({
        "name": "modular_project_skills_installed_for_claude_and_agents",
        "passed": len(claude_skills) >= 3 and claude_skills == agent_skills,
        "detail": f"claude_skills={claude_skills}, agent_skills={agent_skills}",
    })

    score = round(100 * sum(1 for c in checks if c["passed"]) / len(checks))
    return {"id": "T08", "passed": score == 100, "score": score, "checks": checks}


TOOL_EVAL_FUNCS = {
    "T01": eval_T01,
    "T02": eval_T02,
    "T03": eval_T03,
    "T04": eval_T04,
    "T05": eval_T05,
    "T06": eval_T06,
    "T07": eval_T07,
    "T08": eval_T08,
}


def run_tool_suite(repo_root: Path, selected_ids: list[str] | None = None) -> dict[str, Any]:
    cases_meta = json.loads((Path(__file__).resolve().parent.parent / "cases" / "tool-cases.json").read_text(encoding="utf-8"))["cases"]
    meta_by_id = {c["id"]: c for c in cases_meta}
    ids = selected_ids or [c["id"] for c in cases_meta]
    results = []
    t0 = time.perf_counter()
    for cid in ids:
        if cid not in TOOL_EVAL_FUNCS:
            continue
        ct0 = time.perf_counter()
        res = TOOL_EVAL_FUNCS[cid](repo_root)
        res["title"] = meta_by_id[cid]["title"]
        res["category"] = meta_by_id[cid]["category"]
        res["elapsed_ms"] = round((time.perf_counter() - ct0) * 1000, 1)
        results.append(res)
    avg = round(sum(r["score"] for r in results) / len(results), 2) if results else 0.0
    passed_count = sum(1 for r in results if r["passed"])
    return {
        "suite": "tools",
        "cases_total": len(results),
        "cases_passed": passed_count,
        "average_score": avg,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
        "results": results,
    }
