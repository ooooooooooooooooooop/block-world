import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function python(body) {
  const result = spawnSync('python', ['-B', '-c', String.raw`
import os, sys, time, socket, subprocess, json
from scripts.lib.r18_pool import run_pool
from scripts.lib.r20_slot import Slot, SlotPool, SlotError, SlotTimeoutError

fixture = """
import os, time, socket, subprocess, sys
def make_lease(meta):
    return {"slot_id": meta["slot_id"], "device": meta["device"], "generation": meta["generation"], "pid": os.getpid(), "cleaned": False}
def clean_lease(lease):
    if os.environ.get("R20_FAIL_CLEANUP") == "1":
        raise RuntimeError("injected cleanup failure")
    lease["cleaned"] = True
def probe(task, lease=None):
    start = time.monotonic()
    stage = task["stage"]
    if stage == "empty":
        return {}
    if "port" in task:
        code = "import socket,time,os; s=socket.socket(type=socket.SOCK_DGRAM); s.sendto(str(os.getpid()).encode(), ('127.0.0.1', %d)); time.sleep(30)" % task["port"]
        subprocess.Popen([sys.executable, "-B", "-c", code])
        time.sleep(0.35)
        if stage == "crash":
            os._exit(17)
        if stage == "hang":
            time.sleep(30)
    time.sleep(task.get("delay", 0.02))
    return dict(
        task,
        pid=os.getpid(),
        lease_gen=lease["generation"] if isinstance(lease, dict) else None,
        lease_slot=lease["slot_id"] if isinstance(lease, dict) else None,
        start=start,
        end=time.monotonic(),
        timings_s={"operation": time.monotonic() - start},
    )
"""
class PicklableFn:
    def __init__(self, name):
        self.name = name
    def __reduce__(self):
        return eval, ("(lambda ns: (exec(" + repr(fixture) + ", ns), ns[" + repr(self.name) + "])[1])({})",)

worker = PicklableFn("probe")
lease_factory = PicklableFn("make_lease")
lease_cleanup = PicklableFn("clean_lease")
${body}
`], { encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, String(result.error ?? '') + result.stdout + result.stderr);
  if (result.stdout) console.log(result.stdout.trim());
}

test('r20_slot.py contains zero Playwright or browser probe code', () => python(`
import ast, pathlib
src = pathlib.Path('scripts/lib/r20_slot.py').read_text(encoding='utf-8')
tree = ast.parse(src)
for node in ast.walk(tree):
    if isinstance(node, ast.Import):
        for alias in node.names:
            assert 'playwright' not in alias.name.lower(), alias.name
    elif isinstance(node, ast.ImportFrom):
        assert 'playwright' not in (node.module or '').lower(), node.module
    elif isinstance(node, ast.Attribute):
        assert node.attr not in ('new_context', 'evaluate_handle', 'chromium', 'msedge'), node.attr
`));

test('SlotPool reuses per-device slot, separates devices, and verifies tree_zeroed on close', () => python(`
pool = SlotPool(worker, lease_factory, lease_cleanup, max_slots=2)
tasks = [
    {"stage": "tea_identity", "device": "desktop"},
    {"stage": "food_order", "device": "desktop"},
    {"stage": "tea_identity", "device": "mobile"},
    {"stage": "food_order", "device": "mobile"},
]
rows = run_pool(tasks, worker, workers=1, slot_factory=pool)
assert [(r["stage"], r["device"]) for r in rows] == [(t["stage"], t["device"]) for t in tasks]
assert rows[0]["pid"] == rows[1]["pid"]
assert rows[2]["pid"] == rows[3]["pid"]
assert rows[0]["pid"] != rows[2]["pid"]
assert len(pool.close_reports) == 2
assert all(rep["tree_zeroed"] is True and rep["active_processes"] == 0 and rep["exitcode"] == 0 for rep in pool.close_reports)
print("reused desktop pid", rows[0]["pid"], "mobile pid", rows[2]["pid"], "closed", len(pool.close_reports))
`));

test('duration_medians sorts longest-first per device, handles malformed entries, and restores input order', () => python(`
# Verify ordering via a custom single-worker slot recorder
order_seen = []
class FakeSlot:
    def __init__(self, device):
        self.device = device
    def run_task(self, task, timeout_s=600):
        order_seen.append((task["stage"], task.get("device")))
        return dict(task, timings_s={"operation": 0.01})
    def close(self):
        return {"tree_zeroed": True}

tasks = [
    {"stage": "map_layout", "device": "desktop"},
    {"stage": "hospital_map", "device": "desktop"},
    {"stage": "hospital_map", "device": "mobile"},
    {"stage": "walk_delivery", "device": "desktop"},
    {"stage": "tea_identity", "device": "desktop"},
]
medians = {
    ("hospital_map", "mobile"): 42.0,
    ("walk_delivery", "desktop"): 15.0,
    ("hospital_map", "desktop"): 15.0,  # tie with walk_delivery -> input order (hospital_map before walk_delivery)
    ("tea_identity", "desktop"): float("nan"),  # malformed -> fallback to PRIORITY
    ("map_layout", "desktop"): -5,  # malformed -> fallback to PRIORITY
}
rows = run_pool(tasks, worker, workers=1, slot_factory=FakeSlot, duration_medians=medians)
assert [(r["stage"], r["device"]) for r in rows] == [(t["stage"], t["device"]) for t in tasks]
assert order_seen == [
    ("hospital_map", "mobile"),
    ("hospital_map", "desktop"),
    ("walk_delivery", "desktop"),
    ("tea_identity", "desktop"),  # PRIORITY(0) before map_layout(unlisted)
    ("map_layout", "desktop"),
]
# Completely malformed duration_medians falls back to PRIORITY
order_seen.clear()
run_pool(tasks, worker, workers=1, slot_factory=FakeSlot, duration_medians=["bad"])
assert order_seen[0] == ("tea_identity", "desktop")
assert order_seen[1] == ("walk_delivery", "desktop")
print("median order verified", order_seen)
`));

test('exclusive tasks and cold/mixed-device tasks bypass slots and isolate cold windows', () => python(`
pool = SlotPool(worker, lease_factory, lease_cleanup, max_slots=2)
tasks = [
    {"stage": "tea_identity", "device": "desktop", "delay": 0.05},
    {"stage": "ultra_rain", "device": "desktop", "delay": 0.05},
    {"stage": "gpu_d3d11", "device": "desktop", "delay": 0.05},
    {"stage": "first_reveal_frame", "device": "desktop", "delay": 0.05},
    {"stage": "food_order", "device": "desktop", "delay": 0.05},
    {"stage": "map_layout", "device": "both", "delay": 0.05},
    {"stage": "ride_supply", "device": "desktop", "cold": True, "delay": 0.05},
]
rows = run_pool(tasks, worker, workers=2, slot_factory=pool)
assert [r["stage"] for r in rows] == [t["stage"] for t in tasks]
tea, rain, gpu, frame, food, both_task, cold_task = rows
assert frame["end"] <= gpu["start"] <= gpu["end"] <= rain["start"]
assert rain["end"] <= min(tea["start"], food["start"], both_task["start"], cold_task["start"])
assert tea["lease_slot"] is not None and food["lease_slot"] is not None
assert both_task["lease_gen"] is None and cold_task["lease_gen"] is None
assert len({frame["pid"], gpu["pid"], rain["pid"], both_task["pid"], cold_task["pid"]}) == 5
assert tea["pid"] not in {frame["pid"], gpu["pid"], rain["pid"], both_task["pid"], cold_task["pid"]}
assert food["pid"] not in {frame["pid"], gpu["pid"], rain["pid"], both_task["pid"], cold_task["pid"]}
print("exclusive + cold isolation verified")
`));

test('max_tasks rotation closes old slot cleanly and opens new generation', () => python(`
pool = SlotPool(worker, lease_factory, lease_cleanup, max_slots=1, max_tasks=2)
gens = []
pids = []
for idx in range(5):
    res = pool.run_task({"stage": f"s{idx}", "device": "desktop"})
    gens.append(res["lease_gen"])
    pids.append(res["pid"])
reports = pool.close_all()
assert gens == [1, 1, 2, 2, 3]
assert pids[0] == pids[1] != pids[2] == pids[3] != pids[4]
assert len(pool.close_reports) == 3
assert all(r["tree_zeroed"] is True and r["active_processes"] == 0 for r in pool.close_reports)
print("max_tasks rotation gens", gens)
`));

test('idle_ttl_s rotation retires expired idle slot and opens new generation', () => python(`
pool = SlotPool(worker, lease_factory, lease_cleanup, max_slots=1, idle_ttl_s=0.15)
s1 = pool.acquire("desktop")
r1 = s1.run_task({"stage": "a", "device": "desktop"})
pool.release(s1, healthy=True)
time.sleep(0.25)
s2 = pool.acquire("desktop")
r2 = s2.run_task({"stage": "b", "device": "desktop"})
pool.release(s2, healthy=True)
pool.close_all()
assert r1["lease_gen"] == 1 and r2["lease_gen"] == 2
assert r1["pid"] != r2["pid"]
assert len(pool.close_reports) == 2
assert all(r["tree_zeroed"] is True for r in pool.close_reports)
print("idle_ttl_s rotation verified", r1["pid"], "->", r2["pid"])
`));

test('out-of-order seq/op packet fails closed and aborts slot', () => python(`
slot = Slot("desktop", worker, lease_factory, lease_cleanup)
# Send a raw request with mismatched seq expectation by corrupting internal _seq
slot._seq = 10
# Child receives seq=11, replies seq=11, but let's test direct protocol mismatch via a custom worker
slot.close()

# Inject protocol mismatch by having child send wrong seq via pipe
bad_slot = Slot("desktop", worker, lease_factory, lease_cleanup)
bad_slot._parent.send_bytes(json.dumps({"op": "run", "seq": 999, "task": {"stage": "x"}}).encode())
time.sleep(0.1)
try:
    bad_slot.run_task({"stage": "y"})
except SlotError as exc:
    assert "unexpected unread data" in str(exc) or "protocol mismatch" in str(exc)
    assert bad_slot.closed is True and bad_slot.broken is True
    assert bad_slot.close_status["tree_zeroed"] is True
else:
    raise AssertionError("out-of-order packet accepted")
print("protocol mismatch fail-closed verified")
`));

for (const mode of ['crash', 'hang']) {
  test(`slot ${mode} fails closed, aborts pool, and reaps real descendant`, () => python(`
with socket.socket(type=socket.SOCK_DGRAM) as listener:
    listener.bind(('127.0.0.1', 0))
    listener.settimeout(3)
    pool = SlotPool(worker, lease_factory, lease_cleanup, max_slots=2)
    tasks = [
        {"stage": "tea_identity", "device": "desktop", "delay": 0.05},
        {"stage": "${mode}", "device": "mobile", "port": listener.getsockname()[1]},
    ]
    try:
        run_pool(tasks, worker, workers=2, timeout_s=1.5, slot_factory=pool)
    except ${mode === 'crash' ? 'SlotError' : 'SlotTimeoutError'} as exc:
        print("${mode} caught:", exc)
    else:
        raise AssertionError("false pass on ${mode}")
    pid = int(listener.recvfrom(64)[0])
    if os.name == "nt":
        import win32api, win32event, pywintypes
        try:
            handle = win32api.OpenProcess(0x100000, False, pid)
        except pywintypes.error as exc:
            assert exc.winerror == 87
        else:
            assert win32event.WaitForSingleObject(handle, 0) == 0
    else:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            pass
        else:
            raise AssertionError("orphan")
    assert all(r["tree_zeroed"] is True for r in pool.close_reports)
    print("${mode} descendant reaped:", pid)
`));
}

test('cleanup failure on close fails closed and reaps slot tree', () => python(`
os.environ["R20_FAIL_CLEANUP"] = "1"
try:
    slot = Slot("desktop", worker, lease_factory, lease_cleanup)
    res = slot.run_task({"stage": "ok", "device": "desktop"})
    assert res["stage"] == "ok"
    try:
        slot.close()
    except SlotError as exc:
        assert "injected cleanup failure" in str(exc)
        assert slot.closed is True and slot.close_status["tree_zeroed"] is True
        print("cleanup failure caught:", exc)
    else:
        raise AssertionError("cleanup failure ignored")
finally:
    os.environ.pop("R20_FAIL_CLEANUP", None)
`));

test('leaked descendant on clean shutdown_ack is detected, reaped, and fails closed', () => python(`
with socket.socket(type=socket.SOCK_DGRAM) as listener:
    listener.bind(('127.0.0.1', 0))
    listener.settimeout(3)
    slot = Slot("desktop", worker, lease_factory, lease_cleanup)
    # Spawn an orphan descendant during a normal task that returns a valid packet!
    code = "import socket,time,os; s=socket.socket(type=socket.SOCK_DGRAM); s.sendto(str(os.getpid()).encode(), ('127.0.0.1', %d)); time.sleep(30)" % listener.getsockname()[1]
    # Run a task that spawns orphan via lease_cleanup or worker; let's use a custom one-liner worker
    slot.close()

    orphan_fixture = """
import os, socket, subprocess, sys
def leak_worker(task, lease=None):
    code = "import socket,time,os; s=socket.socket(type=socket.SOCK_DGRAM); s.sendto(str(os.getpid()).encode(), ('127.0.0.1', %d)); time.sleep(30)" % task["port"]
    subprocess.Popen([sys.executable, "-B", "-c", code])
    return {"stage": task["stage"], "ok": True}
"""
    class LeakWorker:
        def __reduce__(self):
            return eval, ("(lambda ns: (exec(" + repr(orphan_fixture) + ", ns), ns['leak_worker'])[1])({})",)

    slot2 = Slot("desktop", LeakWorker())
    res = slot2.run_task({"stage": "leak", "port": listener.getsockname()[1]})
    assert res["ok"] is True
    pid = int(listener.recvfrom(64)[0])
    try:
        slot2.close()
    except SlotError as exc:
        assert "leaked" in str(exc) or "active" in str(exc)
        assert slot2.closed is True and slot2.close_status["tree_zeroed"] is True
        print("leaked descendant caught & reaped:", pid)
    else:
        raise AssertionError("leaked descendant not caught on close")
    if os.name == "nt":
        import win32api, win32event, pywintypes
        try:
            handle = win32api.OpenProcess(0x100000, False, pid)
        except pywintypes.error as exc:
            assert exc.winerror == 87
        else:
            assert win32event.WaitForSingleObject(handle, 0) == 0
`));
