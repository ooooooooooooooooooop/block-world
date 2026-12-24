"""R18 scheduling. Import as lib.r18_pool (scripts on sys.path) for spawn.

run_pool(tasks, worker, workers=1, timeout_s=600) returns packets in input order.
worker(task) is a module-level function owning the browser, contexts and cleanup.
It returns a JSON dict including any phase timings in timings_s. The parent owns
the run lock, shared server, preflight, error aggregation, recheck and publication.
"""
import json
import multiprocessing as mp
import os
import signal
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager


FIRST = ("dist_integrity", "route_json_integrity")
LAST = ("zero_runtime_errors", "dist_recheck")
EXCLUSIVE = ("first_reveal_frame", "gpu_d3d11", "ultra_rain")
# Scout windows are ordering hints only, never timeout or acceptance limits.
PRIORITY = ("tea_identity", "delivery_progress", "food_order", "ride_supply",
            "camera_clearance", "walk_delivery", "hospital_map")


def preflight(context, run_stage):
    """run_stage(context, name) includes after_stage. Keep the same context for LAST."""
    results = {}
    for name in FIRST:
        results[name] = run_stage(context, name)
        if results[name].get("passed") is not True:
            raise RuntimeError(f"{name} failed")
    state = context.get("_r16_session", {})
    if context.get("active_page") is not None or any(
            state.get(d + suffix) is not None for d in ("desktop", "mobile")
            for suffix in ("_page", "_ctx")):
        raise RuntimeError("preflight retained rendering context")
    return results


@contextmanager
def phase(timings, name):
    """Accumulate actual build_page, operation, wait, capture or close seconds."""
    start = time.monotonic()
    try:
        yield
    finally:
        timings[name] = timings.get(name, 0) + time.monotonic() - start


def _child(channel):
    with channel:
        if os.name != "nt":
            os.setsid()
        # No user callback or browser starts until the parent owns the tree.
        worker = channel.recv()
        task = json.loads(channel.recv_bytes())
        start = time.monotonic()
        result = worker(task)
        if not isinstance(result, dict) or not result:
            raise TypeError("missing worker packet")
        result.setdefault("timings_s", {})["worker"] = time.monotonic() - start
        channel.send_bytes(json.dumps(result, allow_nan=False).encode())


def _attach(pid):
    import win32api
    import win32job as job
    import uuid
    handle = job.CreateJobObject(None, "r18-" + uuid.uuid4().hex)
    info = job.QueryInformationJobObject(handle, job.JobObjectExtendedLimitInformation)
    info["BasicLimitInformation"]["LimitFlags"] |= job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    job.SetInformationJobObject(handle, job.JobObjectExtendedLimitInformation, info)
    process = win32api.OpenProcess(0x0101, False, pid)  # SET_QUOTA | TERMINATE
    try:
        job.AssignProcessToJobObject(handle, process)
    finally:
        process.Close()
    return handle


def _reap(process, handle):
    try:
        if handle is not None:
            import win32job as job
            job.TerminateJobObject(handle, 1)
            deadline = time.monotonic() + 10
            while job.QueryInformationJobObject(
                    handle, job.JobObjectBasicAccountingInformation)["ActiveProcesses"]:
                if time.monotonic() > deadline:
                    raise RuntimeError("worker tree still active")
                time.sleep(.01)
        elif os.name != "nt":
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
    finally:
        if handle is not None:
            handle.Close()
        if process.is_alive():
            process.kill()
        process.join()
        process.close()


def _exchange(parent, worker, task):
    # Only the trusted parent sends a callable. Worker output is always JSON.
    parent.send(worker)
    parent.send_bytes(json.dumps(task, allow_nan=False).encode())
    return json.loads(parent.recv_bytes())


def _one(item, worker, queued, timeout_s):
    index, task = item
    start = time.monotonic()
    deadline = start + timeout_s
    ctx = mp.get_context("spawn")
    parent, child = ctx.Pipe()
    process = ctx.Process(target=_child, args=(child,))
    handle = None
    # Reap before waiting for the I/O thread: a blocked send or partial reply
    # must not extend the deadline indefinitely.
    with parent, child, ThreadPoolExecutor(max_workers=1) as io:
        process.start()
        child.close()
        try:
            if os.name == "nt":
                handle = _attach(process.pid)
            exchange = io.submit(_exchange, parent, worker, task)
            try:
                packet = exchange.result(timeout=max(0, deadline - time.monotonic()))
            except TimeoutError as exc:
                raise TimeoutError(task["stage"]) from exc
            except (EOFError, OSError) as exc:
                process.join(min(1, max(0, deadline - time.monotonic())))
                raise RuntimeError(f"{task['stage']} missing packet exit={process.exitcode}") from exc
            process.join(max(0, deadline - time.monotonic()))
            if process.exitcode is None or time.monotonic() > deadline:
                raise TimeoutError(task["stage"])
            if process.exitcode != 0:
                raise RuntimeError(f"{task['stage']} exit={process.exitcode}")
            packet["timings_s"].update(queue=start - queued, total=time.monotonic() - start)
            return index, packet
        finally:
            _reap(process, handle)


def run_pool(tasks, worker, workers=1, timeout_s=600):
    if type(workers) is not int or workers < 1 or not 0 < timeout_s < float("inf"):
        raise ValueError("invalid workers or timeout_s")
    queued = time.monotonic()
    tasks = json.loads(json.dumps(list(tasks), allow_nan=False))
    seen = set()
    exclusive, ordinary = [], []
    for i, task in enumerate(tasks):
        name = task["stage"]
        key = name, task.get("device")
        if not name or name in FIRST + LAST or key in seen:
            raise ValueError(f"duplicate or parent-only task {key}")
        seen.add(key)
        (exclusive if name in EXCLUSIVE else ordinary).append((i, task))
    results = [None] * len(tasks)
    for item in sorted(exclusive, key=lambda x: EXCLUSIVE.index(x[1]["stage"])):
        i, packet = _one(item, worker, queued, timeout_s)
        results[i] = packet
    rank = {name: i for i, name in enumerate(PRIORITY)}
    ordinary.sort(key=lambda x: rank.get(x[1]["stage"], len(rank)))
    # Threads supervise pipes only. Each probe gets a fresh spawned interpreter.
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(_one, item, worker, queued, timeout_s) for item in ordinary]
        try:
            for future in futures:
                i, packet = future.result()
                results[i] = packet
        finally:
            for future in futures:
                future.cancel()
    return results
