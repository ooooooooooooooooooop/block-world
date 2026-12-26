import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function python(code) {
  const result = spawnSync('python', ['-B', '-c', `
import json, sys, tempfile, time
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.request import urlopen
sys.path.insert(0, 'scripts')
from gates import r17 as gate
legacy = gate.legacy
def rejected(fn):
    try: fn()
    except ValueError: return
    raise AssertionError("invalid task accepted")
` + code], { encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('identity samples one visible shortcut, sends real E and rejects a stale shop target',()=>python(`
for stale in (False,True):
    tea, hospital=Mock(),Mock()
    diag=dict(venue=None,npc=None,place=None,spot=None,toysBlocked=False)
    tea.locator.return_value.evaluate.return_value=dict(
        active=dict(action='tea-menu',targetId='wuyi-tea'),action='tea-menu',
        target='wuyi-fashion' if stale else 'wuyi-tea',text='E Tea',diag=diag)
    tea.locator.return_value.get_attribute.return_value='wuyi-tea'
    hospital.locator.return_value.evaluate.return_value=dict(
        active=dict(action='venue-enter',targetId='venue:h'),action='venue-enter',target='venue:h',text='E Enter',
        diag=dict(diag,venue=dict(id='h',portalId='venue:h',inside=False)))
    hospital.evaluate.side_effect=[dict(id='h',portalId='venue:h'),'h']
    with patch.object(gate,'_ready'), patch.object(gate,'_new_page',return_value=hospital), patch.object(gate,'_walk'), patch.object(gate,'_press'):
        result=gate.probe_interaction_identity(dict(_r16_session=dict(desktop_page=tea,base_url='local')))
    assert result['passed'] == (not stale)
    for page in (tea,hospital):
        page.keyboard.press.assert_called_once_with('KeyE')
        page.locator.return_value.evaluate.assert_called_once()
`));

test('tea walk accepts only arrival and bounds real replan attempts on a persistent obstruction',()=>python(`
for blocks in (0, 1, 3):
    p=Mock()
    waits=[]
    for version in range(blocks):
        waits.append(Mock(json_value=Mock(return_value=dict(arrived=False, routeVersion=version))))
        if version<2: waits.append(True)
    if blocks<3: waits.append(Mock(json_value=Mock(return_value=dict(arrived=True))))
    p.wait_for_function.side_effect=waits
    with patch.object(gate,'_plan'), patch.object(gate,'_press') as press:
        try: gate._walk(p)
        except RuntimeError as exc:
            assert blocks==3 and 'still blocked' in str(exc)
        else: assert blocks<3
        assert [c.args[1] for c in press.call_args_list]==['#auto-walk']+['#auto-walk:visible:enabled']*min(2,blocks)
        assert all(0<c.kwargs['timeout']<=120000 for c in p.wait_for_function.call_args_list)
`));

test('one parent socket survives borrowed sessions and serves the original dist', () => python(`
with tempfile.TemporaryDirectory() as d:
    Path(d, 'index.html').write_text('fixture')
    parent = dict(dist_dir=d)
    url = legacy._ensure_static_server(parent)
    try:
        assert url == legacy._ensure_static_server(parent)
        assert parent['_r16_session']['httpd'].server_address[1] > 0
        child = dict(base_url=url)
        assert legacy._ensure_static_server(child) == url
        assert 'httpd' not in child['_r16_session']
        legacy.close_sessions(child)
        assert urlopen(url, timeout=3).read() == b'fixture'
        rejected(lambda: legacy._ensure_static_server(dict(base_url='https://example.org/')))
    finally: legacy.close_sessions(parent)
`));

test('R16 opens just the requested page and R17 preserves guarded device selection', () => python(`
state = dict(browser=Mock())
ctx = dict(_r16_session=state)
for device in ('mobile','mobile','desktop'):
    legacy._ensure_browser_sessions(ctx, (device,))
    assert ctx['active_page'] is state[device+'_page']
assert state['browser'].new_context.call_count == 2
for name, device, expected in [
    ('mobile_point_lights',None,['mobile']), ('gpu_d3d11',None,['desktop']),
    ('map_layout',None,['desktop','mobile']), ('ride_supply',None,['desktop','mobile']),
    ('tea_identity','mobile',['mobile'])]:
    browser = Mock()
    ctx = dict(_r16_session=dict(browser=browser),target='local',base_url='http://127.0.0.1:1234/',device=device)
    with patch.object(gate.core, 'attach_error_listeners') as listen:
        gate.before_stage(ctx,name)
        assert [call.args[2] for call in listen.call_args_list] == expected
        assert browser.new_context.return_value.route.call_count == len(expected)
        assert ctx['active_page'] is ctx['_r16_session'][expected[0]+'_page']
        gate.after_stage(ctx,name)
        assert ctx['active_page'] is None
`));

test('all five split probes retain case order, fresh contexts and deterministic recombination', () => python(`
with tempfile.TemporaryDirectory() as d:
    for name, cases in dict(ride_supply=['bike','ebike'], tea_identity=[False,True],
                            delivery_progress=[None], camera_clearance=[None], hospital_map=[None]).items():
        packets = []
        for device in ('mobile','desktop'):
            state = dict(browser=Mock(version='1'),base_url='http://localhost/',desktop_entries={},mobile_entries={})
            ctx = dict(out_dir=d,dist_dir=d,target='local',device=device,_r16_session=state)
            pages = [Mock(url=state['base_url'], viewport_size={}) for _ in cases]
            for page in pages: page.evaluate.return_value = 1
            state[device+'_page'] = pages[0]
            calls = []
            def probe(e,case):
                calls.append((e.page,case))
                e.actions.append(dict(id=str(case),tMs=31))
            with patch.dict(gate.CASES,{name:(probe,gate.CASES[name][1])}), patch.object(gate,'_ready'), patch.object(gate,'_observed',return_value={'v':1}), patch.object(gate.core,'r17_build',return_value={'v':1}), patch.object(gate.core,'evaluate_gpu_renderer',return_value={'passed':True}), patch.object(gate.core,'_device_evidence',return_value=True), patch.object(gate,'_new_page',side_effect=pages[1:]):
                raw = gate.STAGES[name](ctx)
            assert calls == list(zip(pages,cases)) and raw['passed']
            packets.append(dict(run_id='r',target='local',base_url=state['base_url'],dist_digest='d',
                                stage=name,order=list(gate.STAGES).index(name),device=device,evidence=raw,
                                case_sequence=ctx['case_sequence'],passed=True,cleanup_ok=True,page_errors=[],runtime_errors=[]))
        merged = gate.merge_devices(packets)
        assert merged['passed'] and list(merged['sample']) == ['desktop','mobile']
        assert merged['sample']['mobile']['actions'][0]['tMs'] == 31
        rejected(lambda:gate.merge_devices(packets[:1]))
        rejected(lambda:gate.merge_devices([packets[0],dict(packets[1],dist_digest='other')]))
        packets[0]['case_sequence'].pop()
        assert not gate.merge_devices(packets)['passed']
`));

test('ride tracking presses the product replan button for an idle retryable route and never interrupts active auto-walk',()=>python(`
class StopLoop(Exception): pass

def run_ride(travel_fn, on_retry=None):
    clock=[0.0]
    state=dict(canScan=False, travel=None, polls=0, pressed=[], retries=0)
    def evaluate(script, *args):
        if script.startswith('kind =>'):
            return dict(dockId='wuyi-dock', vehicleKind='shared-ebike', canScan=state['canScan'], distance=193.0)
        state['polls']+=1
        state['travel']=travel_fn(state)
        return state['travel']
    def press(page, selector):
        state['pressed'].append(selector)
        if selector=='#auto-walk:visible:enabled':
            state['retries']+=1
            if on_retry: on_retry(state)
    class Page:
        def evaluate(self, script, *args): return evaluate(script, *args)
        def wait_for_timeout(self, ms): clock[0]+=ms/1000.0
    e=Mock(page=Page(), actions=[])
    with patch.object(gate,'_delivery'), patch.object(gate,'_mobility',side_effect=[dict(fee=3,billing='x'), StopLoop()]), patch.object(gate,'_press',side_effect=press), patch.object(gate.time,'monotonic',side_effect=lambda:clock[0]):
        try: gate._ride(e,'ebike')
        except StopLoop: pass
        else: raise AssertionError('ride did not reach rental')
    return state, clock[0]

# A failed shared-dock plan leaves targetId null and autoWalk false while the product exposes its own retry button.
state, elapsed = run_ride(
    lambda s: dict(targetId=None, autoWalk=False, arrived=False, blocked=False, phase='idle', buttonText='重新规划路线', actionable=True),
    lambda s: s.update(canScan=True))
assert state['pressed']==['[data-mobility-action="track-nearest"]','#auto-walk:visible:enabled'], state['pressed']
assert 1.0<=elapsed<3.0, elapsed

# Chunk-loading and vehicle yield keep autoWalk true: recovery must wait instead of interrupting the walk.
def blocked_walk(s):
    if s['polls']>=12: s['canScan']=True
    return dict(targetId='shared-dock:wuyi-dock', autoWalk=True, arrived=False, blocked=True, blockedCode='chunk-loading', phase='blocked', buttonText='重新规划路线', actionable=False)
state, elapsed = run_ride(blocked_walk)
assert state['pressed']==['[data-mobility-action="track-nearest"]'], state['pressed']
assert elapsed<5.0, elapsed
`));

test('ride tracking aborts a persistent retryable route with bounded diagnostics',()=>python(`
clock=[0.0]
state=dict(polls=0, retries=0)
def evaluate(script, *args):
    if script.startswith('kind =>'):
        return dict(dockId='wuyi-dock', vehicleKind='shared-ebike', canScan=False, distance=193.0)
    state['polls']+=1
    return dict(targetId=None, autoWalk=False, arrived=False, blocked=False, phase='idle', buttonText='重新规划路线', actionable=True)
def press(page, selector):
    if selector=='[data-mobility-action="track-nearest"]': return
    assert selector=='#auto-walk:visible:enabled', selector
    state['retries']+=1
class Page:
    def evaluate(self, script, *args): return evaluate(script, *args)
    def wait_for_timeout(self, ms): clock[0]+=ms/1000.0
with patch.object(gate,'_delivery'), patch.object(gate,'_mobility',side_effect=[dict(fee=3,billing='x')]), patch.object(gate,'_press',side_effect=press), patch.object(gate.time,'monotonic',side_effect=lambda:clock[0]):
    try: gate._ride(Mock(page=Page(), actions=[]),'ebike')
    except RuntimeError as exc:
        assert 'tracking stalled after 8 recoveries' in str(exc), str(exc)
        assert '重新规划路线' in str(exc), str(exc)
    else: raise AssertionError('persistent retryable route did not fail')
assert state['retries']==8, state['retries']
assert clock[0]<20.0, clock[0]
`));

test('worker rejects bad identity before browser launch and reports late errors and cleanup failures', () => python(`
with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as out:
    Path(d,'index.html').write_text('fixture')
    task = dict(stage='welcome_first_click',order=2,device=None,dist_dir=d,task_dir=out,run_id='worker',
                parent_clock_origin=time.monotonic(),target='local',base_url='http://127.0.0.1:1/',
                dist_digest=gate.core.compute_dist_digest(d)['combined_sha256'])
    for changes in [dict(order=0),dict(device='mobile'),dict(base_url=''),dict(dist_digest='bad'),
                    dict(stage='map_layout',order=11,device='desktop'),dict(stage='dist_recheck',order=22)]:
        rejected(lambda:gate.run_task(dict(task,**changes)))
    def late(ctx):
        ctx['_r16_session']['page_errors'].append(dict(kind='pageerror'))
        raise RuntimeError('close failed')
    with patch.object(gate,'before_stage'), patch.object(gate,'close_sessions',late), patch.dict(gate.STAGES,{'welcome_first_click':lambda c:dict(passed=True)}):
        p = json.loads(json.dumps(gate.run_task(task),allow_nan=False))
    assert not p['passed'] and p['evidence']['passed'] and not p['cleanup_ok']
    assert p['page_errors'] and p['runtime_errors'] and p['failure_ns'] > 0
    assert set(p['timings_s']) == {'queue','build_page','operation','wait','capture','close'}
    with patch.object(gate,'before_stage',side_effect=TimeoutError('failed')):
        p = gate.run_task(task)
    assert not p['passed'] and p['cleanup_ok'] and p['diagnostics']['captures']
    assert p['evidence']['phase'] == 'before_stage' and p['failure_ns'] > 0
`));
