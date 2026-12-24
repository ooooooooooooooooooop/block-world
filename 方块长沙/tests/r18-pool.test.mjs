import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// Python -c has no importable __main__. Recreate the fixed test callable in
// each spawned interpreter without writing a helper module into the checkout.
function python(body) {
  const result = spawnSync('python', ['-B', '-c', String.raw`
import os, sys, time, socket, subprocess
from scripts.lib.r18_pool import run_pool, preflight

fixture = """
import os, time, socket, subprocess, sys
from scripts.lib.r18_pool import phase
def probe(task):
    start = time.monotonic()
    timings = {}
    if task['stage'] == 'empty':
        return {}
    if 'port' in task:
        code = "import socket,time,os; s=socket.socket(type=socket.SOCK_DGRAM); s.sendto(str(os.getpid()).encode(), ('127.0.0.1', %d)); time.sleep(30)" % task['port']
        subprocess.Popen([sys.executable, '-B', '-c', code])
        time.sleep(.4)
        if task['stage'] == 'crash':
            os._exit(17)
        time.sleep(30)
    with phase(timings, 'operation'):
        time.sleep(task.get('delay', .02))
    return dict(task, pid=os.getpid(), start=start, end=time.monotonic(), timings_s=timings)
"""
class Fixture:
    def __reduce__(self):
        return eval, ("(lambda ns: (exec(" + repr(fixture) + ", ns), ns['probe'])[1])({})",)
worker = Fixture()
${body}
`], { encoding: 'utf8', timeout: 25000 });
  assert.equal(result.status, 0, String(result.error ?? '') + result.stdout + result.stderr);
  if (result.stdout) console.log(result.stdout.trim());
}

test('parent checks retain digests and reject live pages, duplicate and parent-only work', () => python(`
context = {}
def stage(c, name):
    c[name] = 'digest'
    return dict(passed=True)
preflight(context, stage)
assert list(context) == ['dist_integrity', 'route_json_integrity']
context['active_page'] = object()
try: preflight(context, stage)
except RuntimeError: pass
else: raise AssertionError('live page')
for names in [['dist_recheck'], ['zero_runtime_errors'], ['food_order']*2]:
    try: run_pool([dict(stage=x) for x in names], worker)
    except ValueError: pass
    else: raise AssertionError(names)
`));

test('empty worker result cannot become a successful timing-only packet', () => python(`
try: run_pool([dict(stage='empty')], worker)
except RuntimeError as exc: assert 'missing packet' in str(exc)
else: raise AssertionError('empty packet accepted')
`));

test('spawn isolates GPU windows, prioritizes long jobs and restores registration order', () => python(`
names = ['map_layout','ultra_rain','gpu_d3d11','first_reveal_frame','tea_identity','delivery_progress']
tasks = [dict(stage=n, delay=.55 if n in names[-2:] else .04) for n in names]
rows = run_pool(tasks, worker, workers=2)
assert [r['stage'] for r in rows] == names
assert len({r['pid'] for r in rows}) == len(rows)
assert all(r['pid'] != os.getpid() and r['timings_s']['operation'] > 0 for r in rows)
short, rain, gpu, frame, a, b = rows
assert frame['end'] <= gpu['start'] <= gpu['end'] <= rain['start']
assert rain['end'] <= min(a['start'], b['start'])
overlap = min(a['end'], b['end']) - max(a['start'], b['start'])
assert overlap > 0 and short['start'] >= min(a['end'], b['end'])
print('ordinary overlap_s', round(overlap, 3), 'distinct processes', len(rows))
assert run_pool([dict(stage='food_order', data='x'*2000000)], dict)[0]['data'] == 'x'*2000000
`));

for (const name of ['crash', 'timeout']) {
  test(name + ' fails closed and reaps a real descendant', () => python(`
with socket.socket(type=socket.SOCK_DGRAM) as listener:
    listener.bind(('127.0.0.1', 0))
    listener.settimeout(3)
    try:
        run_pool([dict(stage='${name}', port=listener.getsockname()[1])], worker, timeout_s=2)
    except ${name === 'crash' ? 'RuntimeError' : 'TimeoutError'} as exc:
        print(str(exc))
        ${name === 'crash' ? "assert 'missing packet exit=17' in str(exc)" : ''}
    else: raise AssertionError('false pass')
    pid = int(listener.recvfrom(64)[0])
    if os.name == 'nt':
        import win32api, win32event, pywintypes
        try: handle = win32api.OpenProcess(0x100000, False, pid)
        except pywintypes.error as exc: assert exc.winerror == 87
        else: assert win32event.WaitForSingleObject(handle, 0) == 0
    else:
        try: os.kill(pid, 0)
        except ProcessLookupError: pass
        else: raise AssertionError('orphan')
    print('descendant exited', pid)
`));
}
