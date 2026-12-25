import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function run(t, body, status = 0) {
  const root = mkdtempSync(join(tmpdir(), 'r20-trace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  mkdirSync(join(work, 'empty'), { recursive: true });
  const proc = spawnSync('python', ['-B', '-c', `
import sys, os
sys.path.insert(0, 'scripts/lib')
import r20_trace as trace
from r20_trace import span
def task(name):
    return span(name, work_dir=sys.argv[1], run_id='run', task_id=name,
                stage='jobs', order=1, device='mobile', case='tea', generation=2)
${body}
`, work], { encoding: 'utf8' });
  assert.equal(proc.status, status, proc.stderr);
  assert.deepEqual(readdirSync(work), ['empty']);
  assert.deepEqual(readdirSync(join(work, 'empty')), []);
  const dir = work + '.diagnostics';
  return readdirSync(dir).map(file => {
    const data = readFileSync(join(dir, file), 'utf8');
    assert.ok(data.endsWith('\n'));
    return data.trimEnd().split('\n').map(line => JSON.parse(line));
  });
}

test('direct children cover grandchildren once and leave root gaps unattributed', t => {
  const [events] = run(t, `
trace.time.monotonic_ns = iter([0, 10, 20, 30, 50, 60, 75, 100]).__next__
with task('parent'):
    with span('order', timeout_s=1):
        with span('walk'):
            pass
    with span('close'):
        pass`);
  const [walk, order, close, root] = events.filter(e => e.event === 'end');
  assert.equal(walk.parent_id, order.span_id);
  assert.equal(walk.remaining_ns, 999999980);
  assert.equal(walk.generation, 2);
  assert.equal(walk.case, 'tea');
  assert.deepEqual([walk.exclusive_ns, order.exclusive_ns, close.exclusive_ns,
    root.unattributed_ns, root.elapsed_ns], [10, 30, 15, 45, 100]);
  assert.equal(root.result, 'ok');
});

test('parent finally records uncaught failure after successful work', t => {
  const [events] = run(t, `
with task('parent'):
    with span('worker'):
        pass
    raise RuntimeError('failure')`, 1);
  assert.equal(events.at(-2).result, 'ok');
  assert.equal(events.at(-1).error_type, 'RuntimeError');
  assert.equal(events.at(-1).result, 'error');
  assert.equal(events.at(-1).parent_id, null);
});

test('caught timeout and expired budget remain failures in separate sidecars', t => {
  const files = run(t, `
with task('first'):
    try:
        with span('wait'):
            raise TimeoutError()
    except TimeoutError:
        pass
with task('second'):
    with span('wait', timeout_s=0):
        pass`);
  assert.equal(files.length, 2);
  assert.deepEqual(files.map(f => f[0].task_id).sort(), ['first', 'second']);
  for (const events of files) {
    assert.equal(events.at(-2).result, 'timeout');
    assert.equal(events.at(-1).result, 'error');
  }
});

test('hard exit preserves completed events and open spans without fake success', t => {
  const [events] = run(t, `
with task('parent'):
    with span('done'):
        pass
    with span('interrupted'):
        os._exit(17)`, 17);
  assert.deepEqual(events.map(e => [e.name, e.event]), [
    ['parent', 'start'], ['done', 'start'], ['done', 'end'], ['interrupted', 'start'],
  ]);
});
