import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function python(source) {
  const result = spawnSync('python', ['-B', '-c', String.raw`
from pathlib import Path
from unittest.mock import Mock, patch
import runpy, hashlib
cli = runpy.run_path('scripts/fast-gate.py')
gate = cli['_load_plugin']('r17')
core = gate.core
` + source], {encoding:'utf8', timeout:30000});
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('R17 registry preserves the 18 R16 stages, thresholds and food proof', () => {
  const raw = readFileSync('scripts/lib/fast-gate-profiles.json');
  assert.notEqual(raw[0], 0xef);
  const {r15,r16,r17} = JSON.parse(raw).profiles;
  assert.equal(r15.required_stages.length,16);
  assert.equal(r16.required_stages.length,18);
  assert.equal(new Set(r17.required_stages).size,23);
  assert.equal(r17.required_stages.at(-1),'dist_recheck');
  for (const key of r16.required_stages) assert.ok(r17.required_stages.includes(key));
  assert.deepEqual(r17.required_dist_files,r16.required_dist_files);
  assert.deepEqual({...r17.rules,evidence_version:'r16.v2',stage_evidence:{food_order:'food_order'}},r16.rules);
  python(String.raw`
profile = core.load_gate_profile('r17')
assert list(gate.STAGES) == profile['required_stages']
assert profile['rules']['evidence_version'] == 'r17.v1'
assert set(gate.CASES) == set(core._R17_CHECKS)
assert profile['rules']['stage_evidence'] == {k:k for k in ['food_order', *gate.CASES]}
`);
});

test('rain rejects zero/16 ms empty frames, one frame, timeout and threshold overruns', () => {
  python(String.raw`
valid = dict(weather='rain',rain_instances=1,frame_count=60,p50_ms=33.3,p95_ms=50)
assert gate._rain_ok(valid)
for change in [dict(frame_count=0,p50_ms=n,p95_ms=n) for n in (0,16)] + [
        dict(frame_count=1),dict(frame_count=59),dict(frame_count=True),dict(timed_out=True),
        dict(weather='clear'),dict(rain_instances=0),dict(p50_ms=0),dict(p50_ms=33.31),
        dict(p95_ms=50.01),dict(p95_ms=float('nan')),dict(p95_ms=16)]:
    assert not gate._rain_ok({**valid,**change}),change
`);
});

test('real Python loader enforces public origin and hashes actual script bodies', () => {
  python(String.raw`
url = core.R17_PUBLIC
ctx = dict(target='public',base_url=url)
with patch.object(gate.legacy,'_ensure_static_server',side_effect=AssertionError('fallback')):
    assert gate._url(ctx).startswith(url)
    try: gate._url(dict(ctx,base_url='http://localhost:4173/'))
    except ValueError: pass
    else: raise AssertionError('local fallback')
page = Mock(url=url)
res = page.request.get.return_value
res.url,res.status = url+'build-info.json',200
res.json.return_value = dict(version='0.5.0',commit='abc')
responses = {}
for key in core.R17_ENTRIES:
    response = Mock(status=200)
    response.request.resource_type='script'
    response.body.return_value=Path(key).read_bytes()
    responses[key]=[response]
ctx['_r16_session']=dict(desktop_page=page,desktop_responses=responses,base_url=url)
build=gate._observed(ctx,'desktop')
assert build['entries']=={k:hashlib.sha256(Path(k).read_bytes()).hexdigest() for k in responses}
bundles=['assets/bundles/home-shell-TEST.js','assets/bundles/chunk-app-TEST.js']
res.json.return_value['bundled']=True
page.evaluate.return_value=[url+path for path in bundles]
ctx['_r16_session']['desktop_responses']=dict(zip(bundles,responses.values()))
assert gate._observed(ctx,'desktop')==build
assert list(ctx['_r16_session']['desktop_entries'].values())==bundles
page.evaluate.return_value[1]='http://localhost:4173/'+bundles[1]
try: gate._observed(ctx,'desktop')
except ValueError: pass
else: raise AssertionError('cross-origin bundle accepted')
ctx['_r16_session']['desktop_responses']=responses
res.json.return_value['bundled']=False
extra = Mock(status=200)
extra.request.resource_type='script'
extra.body.return_value=b'stale'
responses[key].append(extra)
for origin in [url,'http://127.0.0.1:4173/']:
    page.url=origin
    try: gate._observed(ctx,'desktop')
    except ValueError: pass
    else: raise AssertionError('drift or redirect')
    responses[key]=[response]
`);
});

test('cross-stage residue fails, timeouts close both contexts even if first close fails', () => {
  python(String.raw`
desktop,mobile=Mock(),Mock()
desktop.close.side_effect=RuntimeError('close failed')
state=dict(desktop_ctx=desktop,mobile_ctx=mobile,desktop_page=Mock(),mobile_page=Mock())
ctx=dict(_r16_session=state,runtime_errors=[])
try: gate.before_stage(ctx,'ride_supply')
except RuntimeError as exc: assert 'retained' in str(exc)
else: raise AssertionError('stage reuse')
try:
    try: raise TimeoutError('probe')
    finally: gate.after_stage(ctx,'ride_supply')
except TimeoutError: pass
desktop.close.assert_called_once()
mobile.close.assert_called_once()
assert not state and ctx['active_page'] is None and ctx['runtime_errors']
assert not gate.STAGES['zero_runtime_errors'](ctx)['passed']
`);
});

test('empty screenshots and repeated single-frame success are rejected', () => {
  python(String.raw`
page=Mock()
e=gate.Evidence(page,Path.cwd(),[])
page.screenshot.return_value=b''
try: e.begin('x',{})
except ValueError: pass
else: raise AssertionError('empty')
page.screenshot.return_value=b'\x89PNG\r\n\x1a\nsample'
e.begin('x',{})
try: e.finish({})
except ValueError: pass
else: raise AssertionError('same frame')
assert e.actions[0]['tMs'] < e.actions[0]['endMs']
`);
});

test('CLI executor cleans partially opened sessions and reports a probe timeout', () => {
  python(String.raw`
for fail_initialization in (True,False):
    browser,driver,desktop,mobile = Mock(),Mock(),Mock(),Mock()
    browser.new_context.side_effect=[desktop,TimeoutError('context') if fail_initialization else mobile]
    driver.chromium.launch.return_value=browser
    def prepare(c, name):
        c['_r16_session']=dict(browser=browser,playwright=driver)
        original(c,name)
    original=gate.before_stage
    with patch.object(gate,'before_stage',prepare), patch.dict(gate.STAGES,{'ride_kind':Mock(side_effect=TimeoutError('probe'))}):
        stages,errors,_=cli['_run_plugin_stages'](gate,'r17',Path('dist'),['ride_kind'],core.BudgetClock(),target='public')
    assert stages['ride_kind']['passed'] is False and errors
    assert stages['ride_kind']['phase']==('before_stage' if fail_initialization else 'probe')
    desktop.close.assert_called_once()
    if not fail_initialization: mobile.close.assert_called_once()
    browser.close.assert_called_once()
    driver.stop.assert_called_once()
`);
});
