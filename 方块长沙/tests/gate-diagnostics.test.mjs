import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const FAST_GATE_PY = path.join(REPO_ROOT, 'scripts', 'fast-gate.py');
const DIAG_PY = path.join(REPO_ROOT, 'scripts', 'lib', 'gate_diagnostics.py');

function runPy(code, env = {}) {
  const res = spawnSync('python', ['-B', '-c', code], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return res;
}

const HELPER_HEADER = `
import importlib.util, json, os, sys
from pathlib import Path

def _load(name, p):
    spec = importlib.util.spec_from_file_location(name, p)
    m = importlib.util.module_from_spec(spec)
    sys.modules[name] = m
    spec.loader.exec_module(m)
    return m

fg = _load("fast_gate_runner", ${JSON.stringify(FAST_GATE_PY)})
gd = _load("gate_diagnostics", ${JSON.stringify(DIAG_PY)})

class FakeClock:
    def elapsed_s(self):
        return 1.25

class FakePage:
    def __init__(self, url="http://127.0.0.1:4173/", closed=False, ss_fail=False, state=None):
        self.url = url
        self._closed = closed
        self._ss_fail = ss_fail
        self._state = state or {
            "move_mode": "walk",
            "route_points": 3,
            "auto_walk": True,
            "visible_overlay_ids": ["hud-panel", "bad id with spaces"],
            "focus_control_id": "btn-buy",
            "coords": {"x": 12.5, "y": float("nan"), "z": -4.0},
            "clock": 20.5,
        }
        self.screenshot_calls = 0
        self.eval_calls = 0
    def is_closed(self):
        return self._closed
    def evaluate(self, _script):
        self.eval_calls += 1
        return self._state
    def locator(self, selector):
        return selector
    def screenshot(self, path=None, **kwargs):
        self.options = kwargs
        self.screenshot_calls += 1
        if self._ss_fail:
            raise RuntimeError("GPU_LOST_SECRET_TOKEN=abc123")
        Path(path).write_bytes(b"FAKEPNG")
`;

test('success path performs zero captures, zero screenshots, and runs lifecycle hooks in order', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-diag-ok-'));
  try {
    const res = runPy(`${HELPER_HEADER}
events = []
page = FakePage()
class Plugin:
    STAGES = {"s1": lambda ctx: (events.append("probe:s1"), ctx.__setitem__("active_page", page), {"passed": True})[2]}
    @staticmethod
    def before_stage(ctx, name): events.append(f"before:{name}")
    @staticmethod
    def after_stage(ctx, name): events.append(f"after:{name}")
    @staticmethod
    def close_sessions(ctx): events.append("close_sessions")

stages, runtime_errors, summary = fg._run_plugin_stages(Plugin, "r16", Path(${JSON.stringify(tmpDir)}), [], FakeClock(), out_dir=Path(${JSON.stringify(tmpDir)}))
print(json.dumps({"events": events, "stages": stages, "runtime_errors": runtime_errors, "summary": summary, "ss": page.screenshot_calls, "ev": page.eval_calls}))
`);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.deepEqual(out.events, ['before:s1', 'probe:s1', 'after:s1', 'close_sessions']);
    assert.equal(out.ss, 0);
    assert.equal(out.ev, 0);
    assert.equal(out.summary.captures.length, 0);
    assert.equal(out.runtime_errors.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('captures first failure for False, missing passed, string "false", and raised exception', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-diag-fail-'));
  try {
    const res = runPy(`${HELPER_HEADER}
page = FakePage()
events = []
def s_false(ctx):
    ctx["active_page"] = page
    return {"passed": False, "error": "BAD_STATE"}
def s_missing(ctx):
    ctx["active_page"] = page
    return {"note": "no passed key"}
def s_str(ctx):
    ctx["active_page"] = page
    return {"passed": "false"}
def s_exc(ctx):
    ctx["active_page"] = page
    raise RuntimeError("boom secret=xyz123 http://host/?token=999")

class Plugin:
    STAGES = {"s_false": s_false, "s_missing": s_missing, "s_str": s_str, "s_exc": s_exc}
    @staticmethod
    def after_stage(ctx, name): events.append(f"after:{name}")
    @staticmethod
    def close_sessions(ctx): events.append("close_sessions")

stages, runtime_errors, summary = fg._run_plugin_stages(Plugin, "r16", Path(${JSON.stringify(tmpDir)}), [], FakeClock(), out_dir=Path(${JSON.stringify(tmpDir)}))
print(json.dumps({"events": events, "stages": stages, "runtime_errors": runtime_errors, "summary": summary}))
`);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.events.filter((e) => e === 'close_sessions').length, 1);
    assert.equal(out.summary.captures.length, 4);
    assert.equal(out.runtime_errors.length, 1);

    for (const cap of out.summary.captures) {
      assert.equal(cap.status, 'captured');
      const fullPath = path.join(tmpDir, cap.path);
      assert.equal(fs.existsSync(fullPath), true, `diagnostic file must exist: ${fullPath}`);
      const payload = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      assert.equal(payload.schema, 'gate-failure-diagnostic/v1');
      assert.deepEqual(payload.visible_overlay_ids, ['hud-panel']);
      assert.equal(payload.focus_control_id, 'btn-buy');
      assert.deepEqual(payload.coords, { x: 12.5, z: -4.0 });
      assert.equal(JSON.stringify(payload).includes('secret=xyz123'), false, 'must sanitize raw exception text');
      assert.equal(JSON.stringify(payload).includes('token=999'), false, 'must not leak URL query params');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('inner probe capture wins idempotently over outer fallback and duplicate stage calls', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-diag-idem-'));
  try {
    const res = runPy(`${HELPER_HEADER}
page = FakePage()
receipts = []
def s_inner(ctx):
    ctx["active_page"] = page
    r1 = ctx["capture_failure"]("s_inner", "ProbeFailed", page=page)
    r2 = ctx["capture_failure"]("s_inner", "HookFailed", page=page)
    receipts.extend([r1, r2])
    raise RuntimeError("OUTER_CAUSE")

class Plugin:
    STAGES = {"s_inner": s_inner}

stages, runtime_errors, summary = fg._run_plugin_stages(Plugin, "r16", Path(${JSON.stringify(tmpDir)}), [], FakeClock(), out_dir=Path(${JSON.stringify(tmpDir)}))
print(json.dumps({"receipts": receipts, "summary": summary}))
`);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.summary.captures.length, 1);
    assert.equal(out.receipts[0].error_category, 'ProbeFailed');
    assert.equal(out.receipts[1].idempotent, true);
    assert.equal(out.receipts[1].error_category, 'ProbeFailed');
    const saved = JSON.parse(fs.readFileSync(path.join(tmpDir, out.summary.captures[0].path), 'utf8'));
    assert.equal(saved.error_category, 'ProbeFailed');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('legacy run_stages exception captures failure, runs close_sessions once, and preserves primary error', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-diag-legacy-'));
  try {
    const res = runPy(`${HELPER_HEADER}
events = []
page = FakePage()
class Plugin:
    @staticmethod
    def run_stages(ctx):
        events.append("run_stages")
        ctx["active_page"] = page
        raise RuntimeError("LEGACY_BOOM")
    @staticmethod
    def close_sessions(ctx):
        events.append("close_sessions")

stages, runtime_errors, summary = fg._run_plugin_stages(Plugin, "r16", Path(${JSON.stringify(tmpDir)}), [], FakeClock(), out_dir=Path(${JSON.stringify(tmpDir)}))
print(json.dumps({"events": events, "stages": stages, "runtime_errors": runtime_errors, "summary": summary}))
`);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.deepEqual(out.events, ['run_stages', 'close_sessions']);
    assert.equal(out.summary.captures.length, 1);
    assert.equal(out.runtime_errors.length, 1);
    assert.equal(out.stages.run_stages.passed, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('screenshot failure and close_sessions failure preserve primary error and mark capture_error', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-diag-ssfail-'));
  try {
    const res = runPy(`${HELPER_HEADER}
page = FakePage(ss_fail=True)
class Plugin:
    STAGES = {"s1": lambda ctx: (ctx.__setitem__("active_page", page), {"passed": False, "error": "PRIMARY_FAIL"})[1]}
    @staticmethod
    def close_sessions(ctx):
        raise RuntimeError("CLOSE_FAIL")

stages, runtime_errors, summary = fg._run_plugin_stages(Plugin, "r16", Path(${JSON.stringify(tmpDir)}), [], FakeClock(), out_dir=Path(${JSON.stringify(tmpDir)}))
print(json.dumps({"stages": stages, "runtime_errors": runtime_errors, "summary": summary}))
`);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.stages.s1.error_category, 'UnknownError');
    assert.equal(out.summary.captures[0].status, 'partial');
    assert.match(out.summary.captures[0].capture_error, /SCREENSHOT_FAILED/);
    assert.equal(out.runtime_errors.length, 1);
    assert.equal(out.runtime_errors[0].stage, 'close_sessions');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('no active page returns status unavailable', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-diag-nopage-'));
  try {
    const res = runPy(`${HELPER_HEADER}
diag = gd.FailureDiagnostics(Path(${JSON.stringify(tmpDir)}))
r = diag.capture_failure("s1", "NO_PAGE_ERR", page=None)
print(json.dumps(r))
`);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.status, 'unavailable');
    assert.equal(out.capture_error, 'NO_ACTIVE_PAGE');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('custom --profiles forces diagnostic_only, suppresses ticket, and exits non-zero even if audit passes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-diag-profiles-'));
  try {
    const customProfiles = path.join(tmpDir, 'weak-profiles.json');
    fs.writeFileSync(customProfiles, JSON.stringify({ profiles: {} }, null, 2), 'utf8');
    const reportPath = path.join(tmpDir, 'report.json');
    fs.writeFileSync(reportPath, JSON.stringify({ all_passed: true }, null, 2), 'utf8');
    const ticketPath = path.join(tmpDir, 'ticket.json');

    const res = runPy(`${HELPER_HEADER}
fg._run_arch_guard = lambda: 0
class FakeCore:
    @staticmethod
    def audit_report(*args, **kwargs):
        return {"exit_code": 0, "ok": True}
fg._load_core = lambda: FakeCore()
rc = fg.main(["--review-ready", "--profile", "r16", "--profiles", ${JSON.stringify(customProfiles)}, "--report", ${JSON.stringify(reportPath)}, "--emit-ticket", ${JSON.stringify(ticketPath)}])
sys.exit(rc)
`);
    assert.notEqual(res.status, 0, 'custom --profiles --review-ready --report must exit non-zero');
    assert.equal(fs.existsSync(ticketPath), false, 'ticket must NOT be emitted with custom --profiles');
    const out = JSON.parse(res.stdout);
    assert.equal(out.diagnostic_only, true);
    assert.equal(out.ticket_suppressed, 'CUSTOM_PROFILES_DIAGNOSTIC_ONLY');

    // Default repo profiles path must NOT trigger diagnostic_only
    const checkDefault = runPy(`${HELPER_HEADER}
print(json.dumps({
    "none": fg._is_custom_profiles(None),
    "default": fg._is_custom_profiles(str(fg.DEFAULT_PROFILES_PATH)),
    "custom": fg._is_custom_profiles(${JSON.stringify(customProfiles)}),
}))
`);
    assert.equal(checkDefault.status, 0, checkDefault.stderr);
    assert.deepEqual(JSON.parse(checkDefault.stdout), { none: false, default: false, custom: true });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function checkCapture(code) {
  const res = runPy(`${HELPER_HEADER}
import tempfile, time
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    diag = gd.FailureDiagnostics(root, timeout_s=0.05)
${code.trim().split('\n').map(line => '    ' + line).join('\n')}
`);
  assert.equal(res.status, 0, res.stderr);
}

test('overflowing diagnostic numbers preserve the failure and the next stage', () => {
  checkCapture(`
huge = 10**400
state = {"coords": {"x": huge, "z": 3}, "clock": huge}
diag.capture_failure("direct", "PRIMARY", state=state, elapsed_s=huge)
record = json.loads(next((root / "diagnostics").rglob("*.json")).read_text("utf8"))
assert record["coords"] == {"z": 3} and record["clock"] is None and record["elapsed_s"] is None
def s1(ctx):
    ctx["active_page"] = FakePage(state=state)
    return {"passed": False, "error": "PRIMARY", "sample": {"value": huge}}
class Plugin:
    STAGES = {"s1": s1, "s2": lambda ctx: {"passed": True}}
fg._load_plugin = lambda profile: Plugin
fg.main(["--only", "s1,s2", "--out-dir", tmp, "--dist", str(root / "absent")])
report = json.loads((root / "r16-fast-gate-report.json").read_text("utf8"))
assert report["stages"]["s1"]["passed"] is False
assert report["stages"]["s1"]["sample"]["value"] == huge
assert report["stages"]["s2"]["passed"] is True
assert not report["runtime_errors"], report["runtime_errors"]
`);
});

test('B-1 rejects external, empty and missing URLs before evaluation or screenshot', () => {
  checkCapture(`
for i, url in enumerate(["https://example.invalid/unrelated", "", None,
                         "http://localhost.invalid/", "http://localhost@example.invalid/", "file:///game"]):
    page = FakePage(url)
    if url is None:
        del page.url
    r = diag.capture_failure(str(i), "ProbeFailed", page)
    assert r["status"] == "rejected_non_game_page" and r["path"] is None
    assert page.eval_calls == page.screenshot_calls == 0
assert not list(root.rglob("*"))
assert gd._is_game_page(FakePage("http://localhost:4173/"))
allowed = ["https://game.invalid"]
assert gd._is_game_page(FakePage("https://game.invalid/play"), allowed)
assert not gd._is_game_page(FakePage("https://game.invalid:444/play"), allowed)
`);
});

test('B-1 requires an explicit form mask and skips screenshots without a usable locator', () => {
  checkCapture(`
page = FakePage()
diag.capture_failure("valid", "ProbeFailed", page)
assert page.options["mask"] == ["input, textarea, select, [contenteditable]"]
assert 0 < page.options["timeout"] <= 50
def broken(selector):
    raise RuntimeError()
for i, locator in enumerate([None, broken, lambda selector: None]):
    page = FakePage()
    page.locator = locator
    r = diag.capture_failure(str(i), "ProbeFailed", page)
    assert page.screenshot_calls == 0 and r["capture_error"] == "SCREENSHOT_MASK_UNAVAILABLE"
`);
});

test('B-2 blocks screenshots after slow evaluation or an immediate timeout', () => {
  checkCapture(`
def timeout(script):
    raise TimeoutError()
for i, evaluate in enumerate([lambda script: time.sleep(0.08), timeout]):
    page = FakePage()
    page.evaluate = evaluate
    r = diag.capture_failure(str(i), "ProbeFailed", page)
    assert page.screenshot_calls == 0 and r["capture_error"] == "EVALUATE_TIMEOUT"
`);
});

test('B-2 never retries a screenshot without timeout after TypeError', () => {
  checkCapture(`
calls = []
def screenshot(**options):
    calls.append(options)
    raise TypeError()
page = FakePage()
page.screenshot = screenshot
r = diag.capture_failure("s", "ProbeFailed", page)
assert len(calls) == 1 and calls[0]["timeout"] > 0 and r["capture_error"] == "SCREENSHOT_FAILED"
`);
});

test('B-3 persists only allowlisted categories in runner report and diagnostic JSON', () => {
  checkCapture(`
class SECRET_TOKEN(Exception): pass
def probe(ctx):
    ctx["active_page"] = FakePage()
    raise RuntimeError("SECRET_TOKEN=xyz")
def returned(ctx):
    ctx["runtime_errors"].append({"stage": "returned", "error": "SECRET_TOKEN"})
    return {"passed": False, "error": "SECRET_TOKEN", "detail": "SECRET_TOKEN",
            "runtime_errors": list(ctx["runtime_errors"])}
class Plugin:
    STAGES = {"probe": probe, "returned": returned}
    @staticmethod
    def after_stage(ctx, name):
        raise SECRET_TOKEN("SECRET_TOKEN")
    @staticmethod
    def close_sessions(ctx):
        raise ValueError("SECRET_TOKEN")
fg._load_plugin = lambda profile: Plugin
fg.main(["--only", "probe,returned", "--out-dir", tmp, "--dist", str(root / "absent")])
report = json.loads((root / "r16-fast-gate-report.json").read_text("utf8"))
assert [e["error_category"] for e in report["runtime_errors"]] == [
    "RuntimeError", "UnknownError", "UnknownError", "UnknownError", "ValueError"]
assert report["stages"]["probe"]["error_category"] == "RuntimeError"
files = list((root / "diagnostics").rglob("*.json"))
assert len(files) == 2
for file in files:
    assert json.loads(file.read_text("utf8"))["error_category"] in gd.ALLOWED_ERROR_CATEGORIES
for file in root.rglob("*.json"):
    assert "SECRET_TOKEN" not in file.read_text("utf8")
`);
});
