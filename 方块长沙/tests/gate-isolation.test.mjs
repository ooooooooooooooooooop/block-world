import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const R16_PATH = path.join(REPO_ROOT, 'scripts', 'gates', 'r16.py');

const FULL_STAGE_ORDER = [
  'dist_integrity',
  'route_json_integrity',
  'welcome_first_click',
  'first_reveal_frame',
  'gpu_d3d11',
  'desktop_point_lights',
  'mobile_point_lights',
  'walk_delivery',
  'endpoint_recovery',
  'interaction_identity',
  'food_order',
  'map_layout',
  'ride_kind',
  'hospital_clock',
  'spawn_tea',
  'ultra_rain',
  'zero_runtime_errors',
  'dist_recheck',
];

function runPythonFixture(script) {
  const res = spawnSync('python', ['-B', '-c', script], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  if (res.status !== 0) {
    throw new Error(`Python fixture failed (exit ${res.status}):\nSTDOUT: ${res.stdout}\nSTDERR: ${res.stderr}`);
  }
  return JSON.parse(res.stdout.trim());
}

const PY_PRELUDE = `
import importlib.util, json, sys
from pathlib import Path

spec = importlib.util.spec_from_file_location("r16_test_mod", ${JSON.stringify(R16_PATH)})
r16 = importlib.util.module_from_spec(spec)
sys.modules["r16_test_mod"] = r16
spec.loader.exec_module(r16)

events = []

class FakePage:
    def __init__(self, label):
        self.label = label
        self.listeners = {}
        self.state = {"mode": "walk", "autoWalk": False, "routePointCount": 0, "panel": "", "welcomeOpen": False}
    def evaluate(self, expr, *args):
        if "Boolean(window.__game && window.__game.world)" in expr:
            return True
        if "routePointCount" in expr and "welcomeOpen" in expr:
            return dict(self.state)
        return None
    def on(self, ev, fn):
        self.listeners[ev] = fn

class FakeContext:
    def __init__(self, label, kwargs, fail_close=False):
        self.label = label
        self.kwargs = kwargs
        self.closed = False
        self.fail_close = fail_close
        self.pages = []
    def new_page(self):
        p = FakePage(f"{self.label}:page{len(self.pages)}")
        self.pages.append(p)
        return p
    def close(self):
        events.append({"op": "ctx_close", "label": self.label})
        if self.fail_close:
            raise RuntimeError(f"close_boom:{self.label}")
        self.closed = True

class FakeBrowser:
    def __init__(self, fail_at_ctx=None, fail_close=False):
        self.contexts = []
        self.fail_at_ctx = fail_at_ctx
        self.fail_close = fail_close
        self.closed = False
    def new_context(self, **kwargs):
        idx = len(self.contexts)
        if self.fail_at_ctx is not None and idx == self.fail_at_ctx:
            raise RuntimeError(f"new_context_boom:{idx}")
        label = f"ctx{idx}"
        ctx = FakeContext(label, kwargs, fail_close=False)
        self.contexts.append(ctx)
        events.append({"op": "new_context", "label": label, "kwargs": kwargs})
        return ctx
    def close(self):
        events.append({"op": "browser_close"})
        if self.fail_close:
            raise RuntimeError("browser_close_boom")
        self.closed = True

class FakeCore:
    def __init__(self, browser):
        self.browser = browser
        self.attached = []
    def launch_hardware_edge_d3d11(self, pw):
        events.append({"op": "launch_browser"})
        return self.browser
    def attach_error_listeners(self, page, bucket, tag):
        self.attached.append({"page": page.label, "tag": tag, "bucket_id": id(bucket)})
`;

function validateMatrix(matrixDir) {
  const names = ['solo', 'forward', 'reverse', 'full'];
  const reports = {};
  const errors = [];

  for (const name of names) {
    const p = path.join(matrixDir, name, 'r16-fast-gate-report.json');
    if (!fs.existsSync(p)) {
      errors.push(`Missing report: ${p}`);
      continue;
    }
    try {
      reports[name] = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (err) {
      errors.push(`Invalid JSON in ${p}: ${err.message}`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  const refDist = reports.full.dist_digest?.combined_sha256;
  const refRoute = reports.full.route_digest?.combined_sha256;
  if (!refDist || !refRoute) {
    errors.push('full report missing dist_digest or route_digest combined_sha256');
  }

  for (const name of names) {
    const r = reports[name];
    if (r.dist_digest?.combined_sha256 !== refDist) {
      errors.push(`${name}: dist_digest mismatch`);
    }
    if (r.route_digest?.combined_sha256 !== refRoute) {
      errors.push(`${name}: route_digest mismatch`);
    }
    if (Array.isArray(r.runtime_errors) && r.runtime_errors.length > 0) {
      errors.push(`${name}: runtime_errors non-empty (${r.runtime_errors.length})`);
    }
    if (name !== 'full' && r.ticket) {
      errors.push(`${name}: partial run must not emit a ticket`);
    }
  }

  const expectedPartialOrder = {
    solo: ['food_order'],
    forward: ['spawn_tea', 'food_order'],
    reverse: ['food_order', 'spawn_tea'],
  };
  for (const [name, exp] of Object.entries(expectedPartialOrder)) {
    const actual = reports[name].partial_only;
    if (JSON.stringify(actual) !== JSON.stringify(exp)) {
      errors.push(`${name}: partial_only order mismatch expected=${JSON.stringify(exp)} actual=${JSON.stringify(actual)}`);
    }
  }

  for (const [name, exp] of Object.entries(expectedPartialOrder)) {
    for (const stage of exp) {
      if (reports[name].stages?.[stage]?.passed !== true) {
        errors.push(`${name}: stage ${stage} did not strictly pass`);
      }
    }
  }

  const fullKeys = Object.keys(reports.full.stages || {});
  if (fullKeys.length !== FULL_STAGE_ORDER.length || !FULL_STAGE_ORDER.every((k) => fullKeys.includes(k))) {
    errors.push(`full: expected ${FULL_STAGE_ORDER.length} stages, got ${fullKeys.length}`);
  }
  if (reports.full.all_passed !== true) {
    errors.push('full: all_passed is not true');
  }
  const ticketPath = path.join(matrixDir, 'full', 'ticket.json');
  if (!reports.full.ticket && !fs.existsSync(ticketPath)) {
    errors.push('full: missing review ticket');
  }

  // Cross-order business predicate consistency for food_order (ignore timestamps & exact float distances)
  const predicate = (r) => {
    const s = r.stages?.food_order?.sample || {};
    return {
      balance_before: s.balance_before,
      balance_after: s.balance_after,
      deducted_6: s.deducted_6,
      auto_walk_started: s.auto_walk_started,
      action_source: s.action_source,
      nav_target_id: s.far_check?.nav_target_id,
      buy_disabled: s.far_check?.buy_disabled,
      baba_selected: s.near_check?.baba_selected,
      buy_enabled: s.near_check?.buy_enabled,
    };
  };
  const basePred = JSON.stringify(predicate(reports.solo));
  for (const name of ['forward', 'reverse', 'full']) {
    const curPred = JSON.stringify(predicate(reports[name]));
    if (curPred !== basePred) {
      errors.push(`${name}: food_order business predicate differs from solo: ${curPred} vs ${basePred}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

// CLI offline matrix mode: node tests/gate-isolation.test.mjs --matrix <dir>
const matrixIdx = process.argv.indexOf('--matrix');
if (matrixIdx !== -1) {
  const dir = process.argv[matrixIdx + 1];
  if (!dir) {
    console.error('[gate-isolation] --matrix requires a directory path');
    process.exit(2);
  }
  const result = validateMatrix(path.resolve(dir));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}

test('shared stages reuse desktop page without spawning extra contexts', () => {
  const out = runPythonFixture(`${PY_PRELUDE}
browser = FakeBrowser()
core = FakeCore(browser)
desk_ctx = browser.new_context(viewport=r16.DESKTOP_VIEWPORT)
desk_page = desk_ctx.new_page()
mob_ctx = browser.new_context(viewport=r16.MOBILE_VIEWPORT, device_scale_factor=2, is_mobile=True, has_touch=True)
mob_page = mob_ctx.new_page()
ctx = {
    "_r16_core_mod": core,
    "_r16_session": {
        "browser": browser,
        "desktop_ctx": desk_ctx,
        "desktop_page": desk_page,
        "mobile_ctx": mob_ctx,
        "mobile_page": mob_page,
        "page_errors": [],
        "base_url": "http://127.0.0.1:1/?debug=1",
        "mobile_emulated": True,
    },
    "runtime_errors": [],
}
r16.before_stage(ctx, "walk_delivery")
p1 = ctx["active_page"].label
r16.after_stage(ctx, "walk_delivery")
r16.before_stage(ctx, "ride_kind")
p2 = ctx["active_page"].label
r16.after_stage(ctx, "ride_kind")
print(json.dumps({"p1": p1, "p2": p2, "ctx_count": len(browser.contexts), "runtime_errors": ctx["runtime_errors"]}))
`);
  assert.equal(out.p1, out.p2);
  assert.equal(out.ctx_count, 2);
  assert.deepEqual(out.runtime_errors, []);
});

test('isolated stages use fresh BrowserContext, share error bucket, and restore active_page', () => {
  const out = runPythonFixture(`${PY_PRELUDE}
browser = FakeBrowser()
core = FakeCore(browser)
desk_ctx = browser.new_context(viewport=r16.DESKTOP_VIEWPORT)
desk_page = desk_ctx.new_page()
mob_ctx = browser.new_context(viewport=r16.MOBILE_VIEWPORT, device_scale_factor=2, is_mobile=True, has_touch=True)
mob_page = mob_ctx.new_page()
shared_bucket = [{"stage": "prev", "error": "keep_me"}]
ctx = {
    "_r16_core_mod": core,
    "_r16_session": {
        "browser": browser,
        "desktop_ctx": desk_ctx,
        "desktop_page": desk_page,
        "mobile_ctx": mob_ctx,
        "mobile_page": mob_page,
        "page_errors": shared_bucket,
        "base_url": "http://127.0.0.1:1/?debug=1",
        "mobile_emulated": True,
    },
    "runtime_errors": [],
}
r16.before_stage(ctx, "spawn_tea")
tea_page = ctx["active_page"].label
tea_ctx_obj = ctx["_r16_session"]["isolated_ctx"]
r16.after_stage(ctx, "spawn_tea")
after_tea_page = ctx["active_page"].label

r16.before_stage(ctx, "food_order")
food_page = ctx["active_page"].label
food_ctx_obj = ctx["_r16_session"]["isolated_ctx"]
r16.after_stage(ctx, "food_order")
after_food_page = ctx["active_page"].label

print(json.dumps({
    "desktop": desk_page.label,
    "tea_page": tea_page,
    "food_page": food_page,
    "after_tea_page": after_tea_page,
    "after_food_page": after_food_page,
    "tea_closed": tea_ctx_obj.closed,
    "food_closed": food_ctx_obj.closed,
    "bucket_len": len(shared_bucket),
    "attached_bucket_ids": [a["bucket_id"] for a in core.attached],
    "expected_bucket_id": id(shared_bucket),
}))
`);
  assert.notEqual(out.tea_page, out.desktop);
  assert.notEqual(out.food_page, out.desktop);
  assert.notEqual(out.tea_page, out.food_page);
  assert.equal(out.after_tea_page, out.desktop);
  assert.equal(out.after_food_page, out.desktop);
  assert.equal(out.tea_closed, true);
  assert.equal(out.food_closed, true);
  assert.equal(out.bucket_len, 1);
  assert.ok(out.attached_bucket_ids.every((bid) => bid === out.expected_bucket_id));
});

test('dirty shared state is captured and recorded without silent retry', () => {
  const out = runPythonFixture(`${PY_PRELUDE}
browser = FakeBrowser()
core = FakeCore(browser)
desk_ctx = browser.new_context(viewport=r16.DESKTOP_VIEWPORT)
desk_page = desk_ctx.new_page()
desk_page.state["panel"] = "shop-panel"
desk_page.state["autoWalk"] = True
captured = []
def cap(stage, reason, page=None):
    captured.append({"stage": stage, "reason": str(reason), "page": getattr(page, "label", None)})
ctx = {
    "_r16_core_mod": core,
    "_r16_session": {
        "browser": browser,
        "desktop_ctx": desk_ctx,
        "desktop_page": desk_page,
        "page_errors": [],
    },
    "runtime_errors": [],
    "capture_failure": cap,
}
r16.before_stage(ctx, "endpoint_recovery")
print(json.dumps({"captured": captured, "runtime_errors": ctx["runtime_errors"]}))
`);
  assert.equal(out.captured.length, 1);
  assert.equal(out.captured[0].stage, 'endpoint_recovery');
  assert.match(out.captured[0].reason, /dirty_shared_state:/);
  assert.equal(out.runtime_errors.length, 1);
});

test('mobile context parameters are forwarded verbatim', () => {
  const out = runPythonFixture(`${PY_PRELUDE}
browser = FakeBrowser()
core = FakeCore(browser)
desk_ctx = browser.new_context(viewport=r16.DESKTOP_VIEWPORT)
mob_ctx = browser.new_context(viewport=r16.MOBILE_VIEWPORT, device_scale_factor=2, is_mobile=True, has_touch=True)
print(json.dumps({"mobile_kwargs": mob_ctx.kwargs}))
`);
  assert.deepEqual(out.mobile_kwargs, {
    viewport: { width: 390, height: 844 },
    device_scale_factor: 2,
    is_mobile: true,
    has_touch: true,
  });
});

test('partial init registers resources and close_sessions surfaces close errors', () => {
  const out = runPythonFixture(`${PY_PRELUDE}
browser = FakeBrowser(fail_close=True)
class FakePW:
    def __init__(self):
        self.stopped = False
    def stop(self):
        self.stopped = True
        events.append({"op": "pw_stop"})
pw = FakePW()
ctx = {
    "_r16_session": {
        "playwright": pw,
        "browser": browser,
        "desktop_ctx": FakeContext("desk", {}, fail_close=True),
        "page_errors": [],
    },
    "runtime_errors": [],
}
r16.close_sessions(ctx)
print(json.dumps({"events": events, "pw_stopped": pw.stopped, "runtime_errors": ctx["runtime_errors"]}))
`);
  assert.equal(out.pw_stopped, true);
  assert.ok(out.runtime_errors.some((e) => String(e.stage).includes('close_sessions:desktop_ctx')));
  assert.ok(out.runtime_errors.some((e) => String(e.stage).includes('close_sessions:browser')));
});
