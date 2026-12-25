import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const PRELUDE = `
import contextlib, inspect, json, os, pickle, subprocess, sys, tempfile, time
from pathlib import Path
from unittest.mock import Mock, patch
sys.path.insert(0, 'scripts')
from gates import r17 as gate
legacy = gate.legacy

class FakePlaywright:
    def __init__(self): self.stops = 0
    def stop(self): self.stops += 1

class FakeLocator:
    def __init__(self, page, selector):
        self.page = page
        self.selector = selector
        self.first = self
    def tap(self, **kw): self.page.taps.append((self.selector, kw))
    def click(self, **kw): self.page.clicks.append((self.selector, kw))
    def is_visible(self): return False
    def count(self): return 0

class FakePage:
    def __init__(self, context, tag='page'):
        self.context = context
        self.tag = tag
        self._closed = False
        self._events = {}
        self.url = 'about:blank'
        self._r18_timings = None
        self.taps = []
        self.clicks = []
    def is_closed(self): return self._closed
    def close(self): self._closed = True
    def on(self, event, f): self._events.setdefault(event, []).append(f)
    def remove_all_listeners(self): self._events.clear()
    def set_default_timeout(self, ms): self.default_timeout = ms
    def wait_for_function(self, *a, **k): raise AssertionError('unexpected wait_for_function')
    def wait_for_timeout(self, *a, **k): raise AssertionError('unexpected wait_for_timeout')
    def wait_for_selector(self, *a, **k): pass
    def goto(self, *a, **k): pass
    def screenshot(self, *a, **k): return None
    def evaluate(self, *a, **k): return False
    def locator(self, selector): return FakeLocator(self, selector)
    def fire(self, event, *args):
        for cb in list(self._events.get(event, [])): cb(*args)

class FakeContext:
    def __init__(self, browser, options):
        self.browser = browser
        self.options = options
        self.pages = []
        self.closed = False
        self.close_calls = 0
        self.cookies = {}
        self.storage = {}
    def new_page(self):
        page = FakePage(self)
        self.pages.append(page)
        return page
    def route(self, *a, **k): pass
    def is_closed(self): return self.closed
    def close(self):
        self.close_calls += 1
        self.closed = True
        for page in self.pages: page.close()
        if self in self.browser._contexts: self.browser._contexts.remove(self)

class FakeBrowser:
    def __init__(self, connected=True, context_cls=FakeContext):
        self._contexts = []
        self.connected = connected
        self.close_calls = 0
        self.options = []
        self.context_cls = context_cls
    @property
    def contexts(self): return list(self._contexts)
    def is_connected(self): return self.connected
    def close(self):
        self.close_calls += 1
        self.connected = False
    def new_context(self, **options):
        self.options.append(options)
        ctx = self.context_cls(self, options)
        self._contexts.append(ctx)
        return ctx

def fake_lease(meta, connected=True, context_cls=FakeContext):
    browser = FakeBrowser(connected=connected, context_cls=context_cls)
    pw = FakePlaywright()
    lease = gate.BrowserLease(meta)
    lease.browser = browser
    lease.playwright = pw
    return lease, browser, pw

def make_task(d, out, stage, device=None, run_id='worker'):
    Path(d, 'index.html').write_text('fixture')
    return dict(stage=stage, order=list(gate.STAGES).index(stage), device=device, dist_dir=d,
                task_dir=out, run_id=run_id, parent_clock_origin=time.monotonic(), target='local',
                base_url='http://127.0.0.1:1/', dist_digest=gate.core.compute_dist_digest(d)['combined_sha256'])

def dirs(stack, count=1):
    return [stack.enter_context(tempfile.TemporaryDirectory()) for _ in range(count)]

def cleanup_error(fn, *needles):
    try:
        fn()
    except RuntimeError as exc:
        text = str(exc)
        for needle in needles: assert needle in text, (needle, text)
        return text
    raise AssertionError('cleanup failure was not raised')

def all_ints(code):
    found = set()
    for value in code.co_consts:
        if type(value) is int: found.add(value)
        elif hasattr(value, 'co_consts'): found |= all_ints(value)
    return found

def all_strings(code):
    found = set()
    for value in code.co_consts:
        if isinstance(value, str): found.add(value)
        elif hasattr(value, 'co_consts'): found |= all_strings(value)
    return found

JsTimeout = type('TimeoutError', (Exception,), {})
class JsHandle:
    def __init__(self, value): self.value = value
    def json_value(self): return self.value

def js_eval(script, arg, travel=None, dom=None):
    payload = json.dumps(dict(script=script, arg=arg, travel=travel, dom=dom), ensure_ascii=False)
    runner = r'''
const fs = require('fs');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const button = input.dom === null ? null : {disabled: !!input.dom.disabled, innerText: input.dom.text, textContent: input.dom.text};
globalThis.document = {querySelector: () => button};
globalThis.window = {__game: {world: {getTravelState: () => input.travel}}};
const fn = eval('(' + input.script + ')');
const out = fn(input.arg);
if (out === undefined) process.stdout.write('null');
else process.stdout.write(JSON.stringify(out));
'''
    result = subprocess.run(['node', '-e', runner], input=payload, capture_output=True, text=True, encoding='utf-8', timeout=20000)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)

class JsPage:
    def __init__(self, responder):
        self.responder = responder
        self.calls = []
    def wait_for_function(self, script, arg=None, timeout=None):
        self.calls.append(dict(script=script, arg=arg, timeout=timeout))
        outcome = self.responder(script, arg, timeout, self)
        if outcome is False:
            raise JsTimeout('Timeout exceeded')
        return JsHandle(outcome)

def wait_page(states, exc=None):
    page = JsPage(None)
    def responder(script, arg, timeout, pg):
        if exc is not None: raise exc
        for travel in states:
            out = js_eval(script, arg, travel)
            if out: return out
        return False
    page.responder = responder
    return page
`;

function python(code, timeout = 30000) {
  const result = spawnSync('python', ['-B', '-c', PRELUDE + code], { encoding: 'utf8', timeout });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('run_task keeps the backward-compatible cold signature and classifies stages', () => python(`
assert [p.name for p in inspect.signature(gate.run_task).parameters.values()] == ['task', 'lease']
assert inspect.signature(gate.run_task).parameters['lease'].default is None
assert gate.COLD_STAGES <= set(gate.STAGES)
assert {'welcome_first_click', 'first_reveal_frame', 'gpu_d3d11', 'spawn_tea', 'ultra_rain'} <= set(gate.COLD_STAGES)
with contextlib.ExitStack() as stack:
    d, out1, out2 = dirs(stack, 3)
    task1 = make_task(d, out1, 'walk_delivery')
    task2 = make_task(d, out2, 'walk_delivery')
    assert task1['order'] == 7 and task2['order'] == 7
    with patch.object(gate, 'before_stage'), patch.object(gate, 'close_sessions'), patch.dict(gate.STAGES, {'walk_delivery': lambda c: dict(passed=True)}):
        p1 = json.loads(json.dumps(gate.run_task(task1), allow_nan=False))
        p2 = json.loads(json.dumps(gate.run_task(task2, lease=None), allow_nan=False))
    for p in (p1, p2):
        assert p['passed'] and p['cleanup_ok']
        assert p['lease'] == dict(mode='cold', slot_id=None, generation=None, device=None, healthy=False)
        assert set(p['timings_s']) == {'queue', 'build_page', 'operation', 'wait', 'capture', 'close'}
`));

test('ordinary desktop and mobile tasks borrow a healthy lease browser with fresh isolated contexts', () => python(`
with contextlib.ExitStack() as stack:
    d, out = dirs(stack, 2)
    task = make_task(d, out, 'walk_delivery')
    lease, browser, pw = fake_lease(dict(slot_id='slot-1', device='desktop', generation=4))
    seen = {}
    def probe(c):
        state = c['_r16_session']
        page = state['desktop_page']
        seen['browser'] = state['browser']
        seen['page'] = page
        seen['ctx'] = state['desktop_ctx']
        seen['events'] = {k: len(v) for k, v in page._events.items()}
        return dict(passed=True)
    with patch.object(gate, '_start_browser', side_effect=AssertionError('cold launch')), patch.dict(gate.STAGES, {'walk_delivery': probe}):
        packet = json.loads(json.dumps(gate.run_task(task, lease), allow_nan=False))
    assert packet['passed'] and packet['cleanup_ok'] and not packet['runtime_errors'] and not packet['page_errors']
    assert seen['browser'] is browser and seen['ctx'].closed and seen['page'].is_closed()
    assert seen['events'] == {'pageerror': 1, 'console': 1, 'response': 1}
    assert seen['page']._events == {}
    assert browser.options == [dict(viewport=legacy.DESKTOP_VIEWPORT, device_scale_factor=1, is_mobile=False,
        has_touch=False, service_workers='block', extra_http_headers={'Cache-Control': 'no-cache'})]
    assert browser.contexts == [] and browser.close_calls == 0 and pw.stops == 0 and not lease.closed
    assert lease.tasks == 1 and lease._active is False and lease.healthy is True and lease.browser is browser
    assert packet['lease'] == dict(mode='reused', slot_id='slot-1', generation=4, device='desktop', healthy=True)
    d2, out2 = dirs(stack, 2)
    mtask = make_task(d2, out2, 'tea_identity', device='mobile')
    mlease, mbrowser, mpw = fake_lease(dict(slot_id='slot-m', device='mobile', generation=2))
    mseen = {}
    def mprobe(c):
        state = c['_r16_session']
        mseen['browser'] = state['browser']
        mseen['ctx'] = state['mobile_ctx']
        mseen['page'] = state['mobile_page']
        return dict(passed=True)
    with patch.object(gate, '_start_browser', side_effect=AssertionError('cold launch')), patch.dict(gate.STAGES, {'tea_identity': mprobe}):
        mpacket = json.loads(json.dumps(gate.run_task(mtask, mlease), allow_nan=False))
    assert mpacket['passed'] and mpacket['cleanup_ok'] and mpacket['device'] == 'mobile'
    assert mpacket['lease'] == dict(mode='reused', slot_id='slot-m', generation=2, device='mobile', healthy=True)
    assert mbrowser.options == [dict(viewport=legacy.MOBILE_VIEWPORT, device_scale_factor=2, is_mobile=True,
        has_touch=True, service_workers='block', extra_http_headers={'Cache-Control': 'no-cache'})]
    assert mseen['browser'] is mbrowser and mseen['ctx'].closed and mseen['page'].is_closed()
    assert mlease.tasks == 1 and mlease.healthy is True and mbrowser.contexts == []
`));

test('mixed-device, cold-sensitive and browser-less lease tasks keep the independent cold path', () => python(`
with contextlib.ExitStack() as stack:
    for name in sorted(gate.COLD_STAGES):
        d, out = dirs(stack, 2)
        task = make_task(d, out, name)
        lease, lease_browser, lp = fake_lease(dict(slot_id='cold', device='desktop', generation=1))
        cold_pw, cold_browser = FakePlaywright(), FakeBrowser()
        launches = []
        def start(context=None, _pw=cold_pw, _b=cold_browser):
            launches.append(context is not None)
            return _pw, _b
        with patch.object(gate, '_start_browser', side_effect=start), patch.dict(gate.STAGES, {name: lambda c: dict(passed=True)}):
            packet = json.loads(json.dumps(gate.run_task(task, lease), allow_nan=False))
        assert packet['passed'] and packet['cleanup_ok'], (name, packet)
        assert packet['lease'] == dict(mode='cold', slot_id='cold', generation=1, device='desktop', healthy=False)
        assert launches == [True] and len(cold_browser.options) == 1
        assert cold_browser.close_calls == 1 and cold_pw.stops == 1
        assert lease_browser.options == [] and lease.tasks == 0 and not lease.closed and lease._active is False
    d, out = dirs(stack, 2)
    task = make_task(d, out, 'map_layout')
    lease, lease_browser, lp = fake_lease(dict(slot_id='mix', device='desktop', generation=1))
    cold_pw, cold_browser = FakePlaywright(), FakeBrowser()
    with patch.object(gate, '_start_browser', side_effect=lambda context=None: (cold_pw, cold_browser)), patch.dict(gate.STAGES, {'map_layout': lambda c: dict(passed=True)}):
        packet = json.loads(json.dumps(gate.run_task(task, lease), allow_nan=False))
    assert packet['passed'] and packet['cleanup_ok'] and packet['lease']['mode'] == 'cold'
    assert [o['is_mobile'] for o in cold_browser.options] == [False, True]
    assert cold_browser.close_calls == 1 and cold_pw.stops == 1
    assert lease_browser.options == [] and lease.tasks == 0 and not lease.closed
    d, out = dirs(stack, 2)
    task = make_task(d, out, 'walk_delivery')
    plain = dict(slot_id='dict-slot', device='desktop', generation=0, pid=os.getpid())
    cold_pw, cold_browser = FakePlaywright(), FakeBrowser()
    with patch.object(gate, '_start_browser', side_effect=lambda context=None: (cold_pw, cold_browser)), patch.dict(gate.STAGES, {'walk_delivery': lambda c: dict(passed=True)}):
        packet = json.loads(json.dumps(gate.run_task(task, plain), allow_nan=False))
    assert packet['passed'] and packet['cleanup_ok']
    assert packet['lease'] == dict(mode='cold', slot_id='dict-slot', generation=0, device='desktop', healthy=False)
    assert len(cold_browser.options) == 1 and cold_browser.close_calls == 1 and cold_pw.stops == 1
`));

test('lease classification rejects mismatched, disconnected or unavailable browsers and closes fail-closed', () => python(`
assert gate._required_devices('map_layout', None) == ('desktop', 'mobile')
assert gate._required_devices('ride_supply', None) == ('desktop', 'mobile')
assert gate._required_devices('ride_supply', 'mobile') == ('mobile',)
assert gate._required_devices('mobile_point_lights', None) == ('mobile',)
assert gate._required_devices('walk_delivery', None) == ('desktop',)
lease, browser, pw = fake_lease(dict(slot_id='s', device='desktop', generation=7))
for name in gate.COLD_STAGES:
    assert gate._lease_browser(lease, name, None) is None
assert gate._lease_browser(lease, 'map_layout', None) is None
assert gate._lease_browser(lease, 'ride_supply', None) is None
assert gate._lease_browser(dict(slot_id='s', device='desktop'), 'walk_delivery', None) is None
assert gate._lease_browser(lease, 'walk_delivery', None) is browser
assert gate._lease_browser(lease, 'ride_supply', 'desktop') is browser
try: gate._lease_browser(lease, 'ride_supply', 'mobile')
except ValueError as exc: assert 'lease device mismatch' in str(exc)
else: raise AssertionError('mobile case accepted desktop lease')
try: gate._lease_browser(lease, 'mobile_point_lights', None)
except ValueError as exc: assert 'lease device mismatch' in str(exc)
else: raise AssertionError('mobile stage accepted desktop lease')
for name in gate.STAGES:
    if name in gate.COLD_STAGES or name in ('dist_integrity', 'route_json_integrity', 'zero_runtime_errors', 'dist_recheck', 'map_layout', 'mobile_point_lights'):
        continue
    if name in gate.CASES:
        assert gate._lease_browser(lease, name, 'desktop') is browser
    else:
        assert gate._lease_browser(lease, name, None) is browser, name
lifetime_pw, lifetime_browser = FakePlaywright(), FakeBrowser()
life = gate.BrowserLease(dict(slot_id='life', device='desktop', generation=3))
assert life.pid == os.getpid() and life.slot_id == 'life' and life.generation == 3 and life.tasks == 0
with patch.object(gate, '_start_browser', return_value=(lifetime_pw, lifetime_browser)):
    assert life.start() is life
assert life.browser is lifetime_browser and life.playwright is lifetime_pw
try: life.start()
except RuntimeError as exc: assert 'cannot start' in str(exc)
else: raise AssertionError('restart accepted')
task = dict(device=None, stage='walk_delivery')
assert life.acquire(task) is lifetime_browser and life._active is True
try: life.acquire(task)
except RuntimeError as exc: assert 'already active' in str(exc)
else: raise AssertionError('double acquire accepted')
assert life.release(task, healthy=True) is True and life._active is False and life.tasks == 1 and life.healthy is True
lifetime_browser.connected = False
try: life.acquire(task)
except RuntimeError as exc: assert 'disconnected' in str(exc)
else: raise AssertionError('disconnected lease accepted')
lifetime_browser.connected = True
try: life.acquire(dict(device='mobile'))
except ValueError as exc: assert 'device mismatch' in str(exc)
else: raise AssertionError('device mismatch accepted')
assert life._active is False
life.close()
assert life.closed and life.browser is None and life.playwright is None
assert lifetime_browser.close_calls == 1 and lifetime_pw.stops == 1 and life.close() is life
assert lifetime_browser.close_calls == 1 and lifetime_pw.stops == 1
bad = gate.BrowserLease(dict(slot_id='bad', device='desktop'))
with patch.object(gate, '_start_browser', side_effect=RuntimeError('no edge')):
    try: bad.start()
    except RuntimeError as exc: assert 'no edge' in str(exc)
    else: raise AssertionError('start failure swallowed')
assert bad.browser is None and bad.playwright is None
class BadCtx:
    def __init__(self): self.closed = 0
    def close(self): self.closed += 1; raise RuntimeError('ctx close blocked')
res_browser = FakeBrowser(); res_browser._contexts = [BadCtx()]
res = gate.BrowserLease(dict(slot_id='res', device='desktop')); res.browser = res_browser; res.playwright = FakePlaywright()
try: res.close()
except RuntimeError as exc:
    assert 'leased browser cleanup failed' in str(exc) and 'lease retained 1 context(s)' in str(exc) and 'ctx close blocked' in str(exc)
else: raise AssertionError('residual context accepted')
assert res.closed and res_browser.close_calls == 1 and res.playwright is None
class BadBrowser(FakeBrowser):
    def close(self): self.close_calls += 1; raise RuntimeError('browser close blocked')
bad_browser = gate.BrowserLease(dict(slot_id='bb', device='desktop')); bad_browser.browser = BadBrowser(); bad_browser.playwright = FakePlaywright()
try: bad_browser.close()
except RuntimeError as exc: assert 'browser close: browser close blocked' in str(exc)
else: raise AssertionError('browser close failure swallowed')
class BadPlaywright(FakePlaywright):
    def stop(self): self.stops += 1; raise RuntimeError('stop blocked')
bad_pw = gate.BrowserLease(dict(slot_id='bp', device='desktop')); bad_pw.browser = FakeBrowser(); bad_pw.playwright = BadPlaywright()
try: bad_pw.close()
except RuntimeError as exc: assert 'playwright stop: stop blocked' in str(exc)
else: raise AssertionError('playwright stop failure swallowed')
plain = dict(a=1); assert gate.close_lease(plain) is plain
class Closable:
    def __init__(self): self.closed = 0
    def close(self): self.closed += 1; return 'ok'
closable = Closable(); assert gate.close_lease(closable) == 'ok' and closable.closed == 1
assert inspect.signature(gate.make_lease).parameters['meta'].default is None
assert pickle.loads(pickle.dumps(gate.make_lease)) is gate.make_lease
assert gate.make_lease.__module__ == 'gates.r17'
with contextlib.ExitStack() as stack:
    called = []
    d, out = dirs(stack, 2)
    task = make_task(d, out, 'walk_delivery')
    mismatch, mb, mp = fake_lease(dict(slot_id='m', device='mobile', generation=1))
    with patch.dict(gate.STAGES, {'walk_delivery': lambda c: called.append(1) or dict(passed=True)}):
        try: gate.run_task(task, mismatch)
        except ValueError as exc: assert 'lease device mismatch' in str(exc)
        else: raise AssertionError('mismatched lease accepted')
    assert called == [] and mismatch.tasks == 0 and mismatch._active is False and mb.options == []
    d, out = dirs(stack, 2)
    task = make_task(d, out, 'walk_delivery')
    offline, ob, op = fake_lease(dict(slot_id='dc', device='desktop', generation=1), connected=False)
    with patch.object(gate, '_start_browser', side_effect=AssertionError('cold launch')), patch.dict(gate.STAGES, {'walk_delivery': lambda c: called.append(2) or dict(passed=True)}):
        try: gate.run_task(task, offline)
        except RuntimeError as exc: assert 'disconnected' in str(exc)
        else: raise AssertionError('disconnected lease accepted')
    assert called == [] and offline.tasks == 0 and offline._active is False and ob.options == []
    d, out = dirs(stack, 2)
    task = make_task(d, out, 'walk_delivery')
    closed, cb, cp = fake_lease(dict(slot_id='closed', device='desktop', generation=1))
    closed.closed = True
    with patch.dict(gate.STAGES, {'walk_delivery': lambda c: called.append(3) or dict(passed=True)}):
        try: gate.run_task(task, closed)
        except RuntimeError as exc: assert 'lease unavailable' in str(exc)
        else: raise AssertionError('closed lease accepted')
    assert called == [] and cb.options == []
`));

test('leased cleanup closes task contexts and fails closed on residual pages, listeners, contexts, errors or disconnects', () => python(`
class LeakyContext(FakeContext):
    def close(self):
        self.close_calls += 1
        self.closed = True
        if self in self.browser._contexts: self.browser._contexts.remove(self)
class StickyPage(FakePage):
    def remove_all_listeners(self): pass
class StickyContext(FakeContext):
    def new_page(self):
        page = StickyPage(self)
        self.pages.append(page)
        return page
class BrokenCtx(FakeContext):
    def close(self):
        super().close()
        raise RuntimeError('ctx boom')

def run_case(stack, probe, *, context_cls=FakeContext, patch_after=None, patch_close=None, connected=True, run_id='cleanup'):
    d, out = dirs(stack, 2)
    task = make_task(d, out, 'walk_delivery', run_id=run_id)
    lease, browser, pw = fake_lease(dict(slot_id='fail', device='desktop', generation=1), connected=connected, context_cls=context_cls)
    patches = [patch.object(gate, '_start_browser', side_effect=AssertionError('cold launch')),
               patch.dict(gate.STAGES, {'walk_delivery': probe})]
    if patch_after is not None: patches.append(patch_after)
    if patch_close is not None: patches.append(patch_close)
    def go():
        with contextlib.ExitStack() as ps:
            for item in patches: ps.enter_context(item)
            return gate.run_task(task, lease)
    return go, lease, browser, pw

with contextlib.ExitStack() as stack:
    go, lease, browser, pw = run_case(stack, lambda c: dict(passed=True), context_cls=LeakyContext)
    cleanup_error(go, 'leased cleanup failed', 'residual open page')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False and not lease.closed and browser.close_calls == 0 and pw.stops == 0
    go, lease, browser, pw = run_case(stack, lambda c: dict(passed=True), patch_after=patch.object(gate, 'after_stage', side_effect=RuntimeError('after boom')))
    cleanup_error(go, 'leased cleanup failed', 'after_stage: after boom', 'residual desktop_ctx')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False and browser.close_calls == 0
    def late(ctx): ctx['_r16_session']['page_errors'].append(dict(kind='pageerror', label='desktop', text='late'))
    go, lease, browser, pw = run_case(stack, lambda c: dict(passed=True), patch_close=patch.object(gate, 'close_sessions', side_effect=late))
    cleanup_error(go, 'leased cleanup failed', 'late page error after cleanup')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False and browser.close_calls == 0
    go, lease, browser, pw = run_case(stack, lambda c: dict(passed=True), patch_close=patch.object(gate, 'close_sessions', side_effect=RuntimeError('close boom')))
    cleanup_error(go, 'leased cleanup failed', 'close_sessions: close boom')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False and browser.close_calls == 0
    go, lease, browser, pw = run_case(stack, lambda c: dict(passed=True), context_cls=StickyContext)
    cleanup_error(go, 'leased cleanup failed', 'residual page listeners')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False
    def disconnect(c): c['_r16_session']['browser'].connected = False; return dict(passed=True)
    go, lease, browser, pw = run_case(stack, disconnect)
    cleanup_error(go, 'leased cleanup failed', 'leased browser disconnected')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False and browser.close_calls == 0
    def nested(c): c['_r16_session']['playwright'] = FakePlaywright(); return dict(passed=True)
    go, lease, browser, pw = run_case(stack, nested)
    cleanup_error(go, 'leased cleanup failed', 'nested playwright driver')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False
    def extra(c):
        ctx = c['_r16_session']['browser'].new_context(viewport=legacy.DESKTOP_VIEWPORT)
        ctx.new_page()
        return dict(passed=True)
    go, lease, browser, pw = run_case(stack, extra)
    cleanup_error(go, 'leased cleanup failed', 'residual browser context with 1 page(s)')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False and browser.contexts == []
    go, lease, browser, pw = run_case(stack, lambda c: dict(passed=True), context_cls=BrokenCtx)
    cleanup_error(go, 'leased cleanup failed', 'runtime error from close_sessions or late callback')
    assert lease.tasks == 1 and lease._active is False and lease.healthy is False
`));

test('leased cases keep cookies, storage, listeners and error buckets isolated and emulate touch input', () => python(`
with contextlib.ExitStack() as stack:
    d, out = dirs(stack, 2)
    task = make_task(d, out, 'walk_delivery')
    lease, browser, pw = fake_lease(dict(slot_id='iso-case', device='desktop', generation=1))
    seen = {}
    def probe(c):
        state = c['_r16_session']
        ctx1, page1 = state['desktop_ctx'], state['desktop_page']
        ctx1.cookies['sid'] = 'case-1'
        ctx1.storage['draft'] = 'one'
        page2 = gate._new_page(c, 'desktop')
        ctx2 = state['desktop_ctx']
        seen['ctxs'] = (ctx1, ctx2)
        seen['pages'] = (page1, page2)
        assert ctx2 is not ctx1 and ctx2.cookies == {} and ctx2.storage == {}
        assert ctx1.closed and ctx1.close_calls == 1 and page1.is_closed()
        assert state['desktop_page'] is page2 and page2 is not page1
        assert c['_task_contexts'] == [ctx1, ctx2] and c['_task_pages'] == [page1, page2]
        return dict(passed=True)
    with patch.object(gate, '_start_browser', side_effect=AssertionError('cold launch')), patch.dict(gate.STAGES, {'walk_delivery': probe}):
        packet = json.loads(json.dumps(gate.run_task(task, lease), allow_nan=False))
    assert packet['passed'] and packet['cleanup_ok'] and packet['lease']['mode'] == 'reused'
    assert len(browser.options) == 2 and all(o['service_workers'] == 'block' and o['extra_http_headers'] == {'Cache-Control': 'no-cache'} for o in browser.options)
    ctx1, ctx2 = seen['ctxs']
    page1, page2 = seen['pages']
    assert ctx1.closed and ctx2.closed and page1.is_closed() and page2.is_closed()
    assert browser.contexts == [] and lease.tasks == 1 and not lease.closed and browser.close_calls == 0
    holder = {}
    lease, browser, pw = fake_lease(dict(slot_id='iso-task', device='desktop', generation=2))
    def probe_a(c):
        state = c['_r16_session']
        page = state['desktop_page']
        holder['state_a'] = state
        holder['bucket_a'] = state['page_errors']
        holder['page_a'] = page
        holder['callbacks_a'] = list(page._events['pageerror'])
        assert len(holder['callbacks_a']) == 1
        page.fire('pageerror', 'boom-A')
        raise ValueError('task A boom')
    def probe_b(c):
        state = c['_r16_session']
        assert state is not holder['state_a']
        assert state['page_errors'] is not holder['bucket_a'] and state['page_errors'] == []
        assert c['runtime_errors'] == []
        page = state['desktop_page']
        assert page is not holder['page_a']
        callbacks = list(page._events['pageerror'])
        assert len(callbacks) == 1 and callbacks[0] is not holder['callbacks_a'][0]
        holder['state_b'] = state
        return dict(passed=True)
    out_a, out_b = dirs(stack, 2)
    task_a = make_task(d, out_a, 'walk_delivery', run_id='task-a')
    task_b = make_task(d, out_b, 'walk_delivery', run_id='task-b')
    with patch.object(gate, '_start_browser', side_effect=AssertionError('cold launch')), patch.dict(gate.STAGES, {'walk_delivery': probe_a}):
        packet_a = json.loads(json.dumps(gate.run_task(task_a, lease), allow_nan=False))
    assert not packet_a['passed'] and packet_a['cleanup_ok'] and packet_a['lease']['mode'] == 'reused' and packet_a['lease']['healthy'] is False
    assert len(packet_a['runtime_errors']) == 1 and 'task A boom' in packet_a['runtime_errors'][0]['error']
    assert [e['text'] for e in packet_a['page_errors']] == ['boom-A'] and lease.tasks == 1
    with patch.object(gate, '_start_browser', side_effect=AssertionError('cold launch')), patch.dict(gate.STAGES, {'walk_delivery': probe_b}):
        packet_b = json.loads(json.dumps(gate.run_task(task_b, lease), allow_nan=False))
    assert packet_b['passed'] and packet_b['cleanup_ok'] and packet_b['runtime_errors'] == [] and packet_b['page_errors'] == []
    assert packet_b['lease'] == dict(mode='reused', slot_id='iso-task', generation=2, device='desktop', healthy=True)
    assert lease.tasks == 2 and len(browser.options) == 2
    holder['callbacks_a'][0]('late-A')
    assert [e['text'] for e in holder['bucket_a']] == ['boom-A', 'late-A']
    assert holder['state_b']['page_errors'] == [] and packet_b['page_errors'] == []
    touch = FakePage(None)
    touch.evaluate = lambda *a, **k: True
    gate._press(touch, '#start-button')
    assert touch.taps == [('#start-button', {'timeout': 6000})] and touch.clicks == []
    desktop = FakePage(None)
    desktop.evaluate = lambda *a, **k: False
    gate._press(desktop, '#start-button')
    assert desktop.clicks == [('#start-button', {'timeout': 6000})] and desktop.taps == []
    assert gate._is_timeout_error(JsTimeout('t')) is True and gate._is_timeout_error(RuntimeError('x')) is False
`));

test('replan waits reject stale targets and ineffective actions while keeping bounded fallback windows', () => python(`
same = dict(routeVersion=3, targetId='wuyi-tea', arrived=True, autoWalk=False, blocked=False)
page = wait_page([same])
assert gate._wait_replan_effective(page, 3, 'wuyi-tea', 1000) is False
assert len(page.calls) == 1 and page.calls[0]['timeout'] == 1000 and page.calls[0]['arg'] == {'version': 3, 'target': 'wuyi-tea'}
stale = dict(routeVersion=4, targetId='wuyi-hospital', arrived=True, autoWalk=False, blocked=False)
page = wait_page([stale])
assert gate._wait_replan_effective(page, 3, 'wuyi-tea', 900) is False
arrived = dict(routeVersion=4, targetId='street:wuyi-tea', arrived=True, autoWalk=False, blocked=False)
page = wait_page([arrived])
assert gate._wait_replan_effective(page, 3, 'wuyi-tea', 1234) is True
assert page.calls[0]['timeout'] == 1234
walking = dict(routeVersion=5, targetId='pozi-tofu', arrived=False, autoWalk=True, blocked=False)
page = wait_page([walking])
assert gate._wait_replan_effective(page, 4, 'pozi-tofu', 800) is True
blocked = dict(routeVersion=6, targetId='pozi-tofu', arrived=False, autoWalk=True, blocked=True)
page = wait_page([blocked])
assert gate._wait_replan_effective(page, 5, 'pozi-tofu', 800) is False
page = wait_page([arrived])
assert gate._wait_replan_effective(page, None, 'wuyi-tea', 1000) is False and page.calls == []
assert gate._wait_replan_effective(page, 3, 'wuyi-tea', 0) is False and page.calls == []
boom = RuntimeError('boom')
page = wait_page([], exc=boom)
try: gate._wait_replan_effective(page, 3, 'wuyi-tea', 1000)
except RuntimeError as exc: assert exc is boom
else: raise AssertionError('non-timeout page failure swallowed')
page = wait_page([dict(routeVersion=10, targetId='pozi-tofu', arrived=False, autoWalk=True, blocked=False)])
assert gate._settle_replan(page, dict(routeVersion=9, target='pozi-tofu'), time.monotonic() + 5.0) is True
assert page.calls[0]['timeout'] == 1000 and page.calls[0]['arg'] == {'version': 9, 'target': 'pozi-tofu'}
page = wait_page([same])
assert gate._settle_replan(page, dict(routeVersion=3), time.monotonic() + 5.0) is False
assert page.calls[0]['arg'] == {'version': 3, 'target': 'pozi-tofu'} and page.calls[0]['timeout'] == 1000
page = wait_page([same])
assert gate._settle_replan(page, dict(routeVersion=3, target='other-spot'), time.monotonic() + 0.5) is False
assert 400 <= page.calls[0]['timeout'] <= 500 and page.calls[0]['arg']['target'] == 'other-spot'
page = wait_page([same])
assert gate._settle_replan(page, dict(routeVersion=3, target='x'), time.monotonic() - 1.0) is False
assert page.calls[0]['timeout'] == 1
`));

test('tea walk predicates reject stale routes and pass only on effective same-target replans', () => python(`
arrival_states = [
    dict(targetId='wuyi-hospital', arrived=True, autoWalk=False, phase='arrived', routeVersion=5),
    dict(targetId='wuyi-fashion', arrived=True, autoWalk=False, phase='arrived', routeVersion=5),
    dict(targetId='street:wuyi-tea', arrived=True, autoWalk=False, phase='arrived', routeVersion=6),
]
polled = []
def stale_responder(script, arg, timeout, page):
    assert 't.routeVersion!==version' not in script
    for travel in arrival_states:
        out = js_eval(script, arg, travel)
        polled.append(out)
        if out: return out
    return False
page = JsPage(stale_responder); press = Mock()
with patch.object(gate, '_plan', Mock()) as plan, patch.object(gate, '_press', press):
    gate._walk(page)
assert polled == [False, False, arrival_states[2]], polled
assert [c.args[1] for c in press.call_args_list] == ['#auto-walk']
assert len(page.calls) == 1 and 0 < page.calls[0]['timeout'] <= 120000
polls = []
arrivals = [
    dict(targetId='street:wuyi-tea', arrived=False, autoWalk=False, phase='blocked', routeVersion=7),
    dict(targetId='street:wuyi-tea', arrived=True, autoWalk=False, phase='arrived', routeVersion=8),
]
replan_states = [
    dict(targetId='street:wuyi-tea', arrived=True, autoWalk=False, routeVersion=7),
    dict(targetId='wuyi-hospital', arrived=True, autoWalk=False, routeVersion=8),
    dict(targetId='street:wuyi-tea', arrived=False, autoWalk=True, phase='moving', routeVersion=8),
]
def recovery_responder(script, arg, timeout, page):
    if 't.routeVersion!==version' in script:
        for travel in replan_states:
            out = js_eval(script, arg, travel)
            polls.append(('replan', out, travel['targetId']))
            if out: return out
        return False
    travel = arrivals.pop(0)
    out = js_eval(script, arg, travel, dict(disabled=False, text='重新规划路线'))
    polls.append(('arrival', out, travel['targetId']))
    return out
page = JsPage(recovery_responder); press = Mock()
with patch.object(gate, '_plan', Mock()), patch.object(gate, '_press', press):
    gate._walk(page)
assert [c.args[1] for c in press.call_args_list] == ['#auto-walk', '#auto-walk:visible:enabled']
assert len(page.calls) == 3 and page.calls[1]['arg'] == 7 and 0 < page.calls[1]['timeout'] <= 15000
assert page.calls[0]['timeout'] <= 120000 and page.calls[2]['timeout'] <= 120000
assert [(kind, bool(out)) for kind, out, _ in polls] == [('arrival', True), ('replan', False), ('replan', False), ('replan', True), ('arrival', True)]
arrivals = [dict(targetId='street:wuyi-tea', arrived=False, autoWalk=False, phase='blocked', routeVersion=v) for v in (1, 2, 3)]
def stuck_responder(script, arg, timeout, page):
    if 't.routeVersion!==version' in script:
        out = js_eval(script, arg, dict(targetId='street:wuyi-tea', arrived=False, autoWalk=True, phase='moving', routeVersion=arg + 1))
        assert out is True
        return out
    return js_eval(script, arg, arrivals.pop(0), dict(disabled=False, text='重新规划路线'))
page = JsPage(stuck_responder); press = Mock()
with patch.object(gate, '_plan', Mock()), patch.object(gate, '_press', press):
    try: gate._walk(page)
    except RuntimeError as exc: assert 'still blocked' in str(exc)
    else: raise AssertionError('persistent obstruction passed')
assert [c.args[1] for c in press.call_args_list] == ['#auto-walk', '#auto-walk:visible:enabled', '#auto-walk:visible:enabled']
assert len(page.calls) == 5 and arrivals == []
`));

test('market replan replaces only the blind 1000 ms sleep and input-decision cadences stay intact', () => python(`
food = gate.probe_food_order.__code__
assert '_settle_replan' in food.co_names and '_wait_replan_effective' not in food.co_names
food_ints = all_ints(food)
assert 1500 in food_ints and 300 in food_ints and 1000 not in food_ints
food_src = inspect.getsource(gate.probe_food_order)
assert '_settle_replan(page, approach, approach_deadline)' in food_src
assert 'wait_for_timeout(1500)' in food_src and 'wait_for_timeout(1000)' not in food_src
delivery_src = inspect.getsource(gate._delivery)
assert 'wait_for_timeout(50)' in delivery_src and 'idle_since >= 1' in delivery_src
delivery = gate._delivery.__code__
assert 50 in all_ints(delivery) and 90 in all_ints(delivery)
assert any(s.startswith('delivery:wuyi-walk-starter:') for s in all_strings(delivery))
assert 'startswith("delivery:wuyi-walk-starter:")' in delivery_src
ride_src = inspect.getsource(gate._ride)
assert 'wait_for_timeout(150)' in ride_src and 150 in all_ints(gate._ride.__code__)
camera_src = inspect.getsource(gate._camera)
assert 'wait_for_timeout(100)' in camera_src and 'wait_for_timeout(1800)' in camera_src and 'wait_for_timeout(120)' in camera_src
assert {100, 120, 1800} <= all_ints(gate._camera.__code__)
`));
