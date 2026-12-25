"""R18 scheduling. Import as lib.r18_pool (scripts on sys.path) for spawn.

run_pool(tasks, worker, workers=1, timeout_s=600) returns packets in input order.
worker(task) is a module-level function owning the browser, contexts and cleanup.
It returns a JSON dict including any phase timings in timings_s. The parent owns
the run lock, shared server, preflight, error aggregation, recheck and publication.
"""
import json
import math
import multiprocessing as mp
import os
import signal
import threading
import time
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor, as_completed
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


def _is_valid_median(value):
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        and value > 0
    )


def _freeze_medians(duration_medians):
    if not isinstance(duration_medians, Mapping):
        return {}
    frozen = {}
    for key, value in duration_medians.items():
        if isinstance(value, Mapping):
            sub = {k: float(v) for k, v in value.items() if _is_valid_median(v)}
            if sub:
                frozen[key] = sub
        elif _is_valid_median(value):
            frozen[key] = float(value)
    return frozen


def _lookup_median(frozen_medians, stage, device):
    if not frozen_medians:
        return None
    for key in ((stage, device), f"{stage}:{device}" if device is not None else None):
        if key is not None and key in frozen_medians:
            val = frozen_medians[key]
            if _is_valid_median(val):
                return float(val)
    stage_entry = frozen_medians.get(stage)
    if isinstance(stage_entry, Mapping):
        val = stage_entry.get(device)
        if _is_valid_median(val):
            return float(val)
        return None
    if _is_valid_median(stage_entry):
        return float(stage_entry)
    return None


def _ordinary_sort_key(item, rank, frozen_medians):
    index, task = item
    stage = task["stage"]
    median = _lookup_median(frozen_medians, stage, task.get("device"))
    if median is not None:
        return (0, -median, index)
    return (1, rank.get(stage, len(rank)), index)


def _is_cold_task(task):
    if task.get("cold") or task.get("cold_only"):
        return True
    device = task.get("device")
    if not isinstance(device, str) or not device:
        return True
    return device in ("both", "all", "mixed")


class _CallableSlotCoordinator:
    """Adapts a callable slot_factory(device) into a bounded per-device pool."""

    def __init__(self, factory, max_slots):
        self._factory = factory
        self._max_slots = max_slots
        self._lock = threading.Lock()
        self._idle = {}
        self._active = set()
        self._aborted = False

    def _live_count_locked(self):
        return len(self._active) + sum(len(v) for v in self._idle.values())

    def acquire(self, device):
        to_close = []
        with self._lock:
            if self._aborted:
                raise RuntimeError("slot pool aborted")
            queue = self._idle.get(device, [])
            chosen = None
            while queue:
                candidate = queue.pop(0)
                if hasattr(candidate, "should_rotate") and candidate.should_rotate():
                    to_close.append(candidate)
                else:
                    chosen = candidate
                    break
            if chosen is not None:
                self._active.add(chosen)
                slot = chosen
            else:
                while self._live_count_locked() >= self._max_slots:
                    evicted = None
                    evicted_dev = None
                    for dev, items in self._idle.items():
                        if items:
                            evicted = items.pop(0)
                            evicted_dev = dev
                            break
                    if evicted is None:
                        break
                    to_close.append(evicted)
                slot = None
        for old in to_close:
            try:
                old.close()
            except BaseException:
                self.abort_all()
                raise
        if slot is not None:
            return slot
        created = self._factory(device)
        if created is None:
            return None
        with self._lock:
            if self._aborted:
                if hasattr(created, "abort"):
                    created.abort()
                else:
                    created.close()
                raise RuntimeError("slot pool aborted")
            self._active.add(created)
        return created

    def release(self, slot, *, healthy=True):
        rotate = False
        with self._lock:
            self._active.discard(slot)
            if not healthy or getattr(slot, "broken", False) or self._aborted:
                pass
            elif hasattr(slot, "should_rotate") and slot.should_rotate():
                rotate = True
            else:
                self._idle.setdefault(slot.device, []).append(slot)
                return
        if not healthy or getattr(slot, "broken", False) or self._aborted:
            if hasattr(slot, "abort"):
                slot.abort()
            else:
                slot.close()
        elif rotate:
            try:
                slot.close()
            except BaseException:
                self.abort_all()
                raise

    def close_all(self):
        with self._lock:
            slots = list(self._active) + [s for v in self._idle.values() for s in v]
            self._active.clear()
            self._idle.clear()
        for idx, slot in enumerate(slots):
            try:
                slot.close()
            except BaseException:
                for rem in slots[idx + 1 :]:
                    if hasattr(rem, "abort"):
                        rem.abort()
                    else:
                        rem.close()
                raise

    def abort_all(self):
        with self._lock:
            self._aborted = True
            slots = list(self._active) + [s for v in self._idle.values() for s in v]
            self._active.clear()
            self._idle.clear()
        for slot in slots:
            if hasattr(slot, "abort"):
                slot.abort()
            else:
                slot.close()


def _one_with_slot(item, worker, queued, timeout_s, coordinator):
    index, task = item
    if _is_cold_task(task):
        return _one(item, worker, queued, timeout_s)
    device = task["device"]
    slot = coordinator.acquire(device)
    if slot is None:
        return _one(item, worker, queued, timeout_s)
    start = time.monotonic()
    healthy = False
    try:
        packet = slot.run_task(task, timeout_s=timeout_s)
        if not isinstance(packet, dict) or not packet:
            raise RuntimeError(f"{task['stage']} missing packet")
        packet.setdefault("timings_s", {})
        packet["timings_s"].update(queue=start - queued, total=time.monotonic() - start)
        healthy = True
        return index, packet
    finally:
        coordinator.release(slot, healthy=healthy)


def run_pool(tasks, worker, workers=1, timeout_s=600, *, slot_factory=None, duration_medians=None):
    if type(workers) is not int or workers < 1 or not 0 < timeout_s < float("inf"):
        raise ValueError("invalid workers or timeout_s")
    queued = time.monotonic()
    tasks = json.loads(json.dumps(list(tasks), allow_nan=False))
    frozen_medians = _freeze_medians(duration_medians)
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
    ordinary.sort(key=lambda x: _ordinary_sort_key(x, rank, frozen_medians))

    coordinator = None
    if slot_factory is not None:
        if (
            hasattr(slot_factory, "acquire")
            and hasattr(slot_factory, "release")
            and hasattr(slot_factory, "close_all")
            and hasattr(slot_factory, "abort_all")
        ):
            coordinator = slot_factory
        elif callable(slot_factory):
            coordinator = _CallableSlotCoordinator(slot_factory, max_slots=workers)
        else:
            raise TypeError("slot_factory must be a SlotPool or callable(device)")

    # Threads supervise pipes only. Each probe gets a fresh spawned interpreter or leased slot.
    failed = False
    with ThreadPoolExecutor(max_workers=workers) as pool:
        if coordinator is None:
            futures = [pool.submit(_one, item, worker, queued, timeout_s) for item in ordinary]
        else:
            futures = [
                pool.submit(_one_with_slot, item, worker, queued, timeout_s, coordinator)
                for item in ordinary
            ]
        try:
            for future in as_completed(futures):
                i, packet = future.result()
                results[i] = packet
        except BaseException:
            failed = True
            for future in futures:
                future.cancel()
            if coordinator is not None:
                coordinator.abort_all()
            raise
        finally:
            if not failed and coordinator is not None:
                coordinator.close_all()
    return results
