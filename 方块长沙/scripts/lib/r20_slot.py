"""R20 persistent worker slot process management and message pump.

Manages long-lived spawned worker processes, Windows Job Object / POSIX pgid
process-tree attachment, pipe handshake, sequence-checked request/reply pump,
single-task deadlines, idle_ttl / max_tasks rotation, and fail-closed tree
reaping with zero-active-process verification.

By design, this module contains zero Playwright or browser probe code;
browser/lease lifecycle callbacks are injected by the caller.
"""

from __future__ import annotations

import inspect
import json
import math
import multiprocessing as mp
import os
import signal
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor


class SlotError(RuntimeError):
    """Fail-closed slot protocol, lifecycle, or cleanup error."""


class SlotTimeoutError(TimeoutError):
    """Fail-closed slot handshake, task, or shutdown timeout."""


def _reject_json_constant(token: str) -> None:
    raise ValueError(f"invalid JSON constant: {token}")


def _loads_strict(raw: bytes) -> dict:
    data = json.loads(raw, parse_constant=_reject_json_constant)
    if not isinstance(data, dict):
        raise SlotError("slot packet must be a JSON object")
    return data


def _dumps_strict(obj: dict) -> bytes:
    return json.dumps(obj, allow_nan=False).encode("utf-8")


def _accepts_lease(worker) -> bool:
    try:
        sig = inspect.signature(worker)
    except (TypeError, ValueError):
        return False
    positional = 0
    for param in sig.parameters.values():
        if param.kind == inspect.Parameter.VAR_POSITIONAL:
            return True
        if param.kind in (
            inspect.Parameter.POSITIONAL_ONLY,
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
        ):
            positional += 1
    return positional >= 2


def _attach_job(pid: int):
    import win32api
    import win32job as job

    handle = job.CreateJobObject(None, "r20-slot-" + uuid.uuid4().hex)
    info = job.QueryInformationJobObject(handle, job.JobObjectExtendedLimitInformation)
    info["BasicLimitInformation"]["LimitFlags"] |= job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    job.SetInformationJobObject(handle, job.JobObjectExtendedLimitInformation, info)
    process = win32api.OpenProcess(0x0101, False, pid)  # SET_QUOTA | TERMINATE
    try:
        job.AssignProcessToJobObject(handle, process)
    finally:
        process.Close()
    return handle


def _query_active_processes(handle) -> int:
    import win32job as job

    return int(
        job.QueryInformationJobObject(handle, job.JobObjectBasicAccountingInformation)[
            "ActiveProcesses"
        ]
    )


def _posix_pgid_alive(pgid: int) -> bool:
    try:
        os.killpg(pgid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _reap_tree(process, handle, *, pid: int | None, force: bool, wait_s: float = 10.0) -> dict:
    forced = False
    active_processes = 0
    exitcode = process.exitcode
    try:
        if handle is not None:
            import win32job as job

            if force:
                forced = True
                job.TerminateJobObject(handle, 1)
            deadline = time.monotonic() + max(0.2, wait_s)
            active_processes = _query_active_processes(handle)
            while active_processes > 0:
                if time.monotonic() > deadline:
                    if not forced:
                        forced = True
                        job.TerminateJobObject(handle, 1)
                        deadline = time.monotonic() + 5.0
                        active_processes = _query_active_processes(handle)
                        continue
                    raise SlotError(f"worker tree still active (active={active_processes})")
                time.sleep(0.01)
                active_processes = _query_active_processes(handle)
        elif os.name != "nt" and pid is not None:
            if force:
                forced = True
                try:
                    os.killpg(pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            deadline = time.monotonic() + max(0.2, wait_s)
            while _posix_pgid_alive(pid):
                if time.monotonic() > deadline:
                    if not forced:
                        forced = True
                        try:
                            os.killpg(pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        deadline = time.monotonic() + 5.0
                        continue
                    raise SlotError(f"worker process group {pid} still active")
                time.sleep(0.01)
            active_processes = 0
    finally:
        if handle is not None:
            handle.Close()
        if process.is_alive():
            forced = True
            process.kill()
        process.join(timeout=5.0)
        exitcode = process.exitcode
        try:
            process.close()
        except ValueError:
            pass

    return {
        "pid": pid,
        "exitcode": exitcode,
        "active_processes": active_processes,
        "tree_zeroed": active_processes == 0 and exitcode is not None,
        "forced_terminate": forced,
    }


def _slot_child(channel) -> None:
    with channel:
        if os.name != "nt":
            os.setsid()
        worker, lease_factory, lease_cleanup, slot_meta = channel.recv()
        accepts_lease = _accepts_lease(worker)
        lease = None
        try:
            if lease_factory is not None:
                lease = lease_factory(slot_meta)
            else:
                lease = dict(slot_meta, pid=os.getpid())
        except BaseException as exc:
            try:
                channel.send_bytes(
                    _dumps_strict(
                        {
                            "op": "ready",
                            "seq": 0,
                            "ok": False,
                            "error": f"{type(exc).__name__}: {exc}",
                        }
                    )
                )
            finally:
                sys.exit(1)

        channel.send_bytes(
            _dumps_strict({"op": "ready", "seq": 0, "ok": True, "pid": os.getpid()})
        )

        while True:
            try:
                raw = channel.recv_bytes()
            except EOFError:
                sys.exit(1)
            try:
                req = _loads_strict(raw)
            except BaseException as exc:
                channel.send_bytes(
                    _dumps_strict(
                        {
                            "op": "error",
                            "seq": -1,
                            "ok": False,
                            "error": f"{type(exc).__name__}: {exc}",
                        }
                    )
                )
                sys.exit(2)

            op = req.get("op")
            seq = req.get("seq")
            if op == "run":
                task = req.get("task")
                start = time.monotonic()
                try:
                    result = worker(task, lease) if accepts_lease else worker(task)
                    if not isinstance(result, dict) or not result:
                        raise TypeError("missing worker packet")
                    result.setdefault("timings_s", {})["worker"] = time.monotonic() - start
                    channel.send_bytes(
                        _dumps_strict({"op": "result", "seq": seq, "ok": True, "packet": result})
                    )
                except BaseException as exc:
                    try:
                        channel.send_bytes(
                            _dumps_strict(
                                {
                                    "op": "result",
                                    "seq": seq,
                                    "ok": False,
                                    "error": f"{type(exc).__name__}: {exc}",
                                }
                            )
                        )
                    finally:
                        sys.exit(1)
            elif op == "shutdown":
                try:
                    if lease_cleanup is not None:
                        lease_cleanup(lease)
                    elif hasattr(lease, "close") and callable(lease.close):
                        lease.close()
                except BaseException as exc:
                    try:
                        channel.send_bytes(
                            _dumps_strict(
                                {
                                    "op": "shutdown_ack",
                                    "seq": seq,
                                    "ok": False,
                                    "error": f"{type(exc).__name__}: {exc}",
                                }
                            )
                        )
                    finally:
                        sys.exit(1)
                channel.send_bytes(
                    _dumps_strict(
                        {"op": "shutdown_ack", "seq": seq, "ok": True, "pid": os.getpid()}
                    )
                )
                return
            else:
                channel.send_bytes(
                    _dumps_strict(
                        {
                            "op": "error",
                            "seq": seq if type(seq) is int else -1,
                            "ok": False,
                            "error": f"unknown op: {op!r}",
                        }
                    )
                )
                sys.exit(2)


class Slot:
    """Single persistent spawned worker process bound to one device."""

    def __init__(
        self,
        device: str,
        worker,
        lease_factory=None,
        lease_cleanup=None,
        *,
        slot_id: str | None = None,
        generation: int = 1,
        max_tasks: int | None = None,
        idle_ttl_s: float | None = None,
        handshake_timeout_s: float = 30.0,
        close_timeout_s: float = 10.0,
    ) -> None:
        if not isinstance(device, str) or not device:
            raise ValueError("slot device must be a non-empty string")
        if max_tasks is not None and (type(max_tasks) is not int or max_tasks < 1):
            raise ValueError("max_tasks must be a positive int or None")
        if idle_ttl_s is not None and (
            isinstance(idle_ttl_s, bool)
            or not isinstance(idle_ttl_s, (int, float))
            or not math.isfinite(idle_ttl_s)
            or idle_ttl_s <= 0
        ):
            raise ValueError("idle_ttl_s must be a finite positive number or None")
        if not 0 < handshake_timeout_s < float("inf"):
            raise ValueError("invalid handshake_timeout_s")
        if not 0 < close_timeout_s < float("inf"):
            raise ValueError("invalid close_timeout_s")

        self.device = device
        self.slot_id = slot_id or f"{device}-{uuid.uuid4().hex[:8]}"
        self.generation = generation
        self.max_tasks = max_tasks
        self.idle_ttl_s = float(idle_ttl_s) if idle_ttl_s is not None else None
        self.handshake_timeout_s = float(handshake_timeout_s)
        self.close_timeout_s = float(close_timeout_s)

        self.tasks_completed = 0
        self.created_at = time.monotonic()
        self.last_used_at = self.created_at
        self.closed = False
        self.broken = False
        self.close_status: dict | None = None

        self._seq = 0
        self._ctx = mp.get_context("spawn")
        self._parent, child = self._ctx.Pipe()
        self._process = self._ctx.Process(target=_slot_child, args=(child,))
        self._handle = None
        self._pid: int | None = None
        self._io = ThreadPoolExecutor(max_workers=1)

        slot_meta = {
            "slot_id": self.slot_id,
            "device": self.device,
            "generation": self.generation,
        }
        self._process.start()
        self._pid = self._process.pid
        child.close()
        try:
            if os.name == "nt":
                self._handle = _attach_job(self._pid)
            fut = self._io.submit(
                self._handshake_io,
                worker,
                lease_factory,
                lease_cleanup,
                slot_meta,
            )
            msg = self._await_io(fut, self.handshake_timeout_s, op_label="handshake")
            if msg.get("op") != "ready" or msg.get("seq") != 0 or msg.get("ok") is not True:
                raise SlotError(msg.get("error") or "slot handshake failed")
        except BaseException:
            self.abort()
            raise

    def _handshake_io(self, worker, lease_factory, lease_cleanup, slot_meta) -> dict:
        self._parent.send((worker, lease_factory, lease_cleanup, slot_meta))
        return _loads_strict(self._parent.recv_bytes())

    def _request_io(self, payload: bytes) -> dict:
        self._parent.send_bytes(payload)
        return _loads_strict(self._parent.recv_bytes())

    def _await_io(self, fut, timeout_s: float, *, op_label: str) -> dict:
        try:
            return fut.result(timeout=max(0.0, timeout_s))
        except TimeoutError as exc:
            raise SlotTimeoutError(f"slot {self.slot_id} {op_label} timeout") from exc
        except (EOFError, OSError) as exc:
            self._process.join(timeout=0.5)
            raise SlotError(
                f"slot {self.slot_id} {op_label} disconnected exit={self._process.exitcode}"
            ) from exc
        except ValueError as exc:
            raise SlotError(f"slot {self.slot_id} {op_label} malformed packet: {exc}") from exc

    def should_rotate(self, now: float | None = None) -> bool:
        if self.closed or self.broken:
            return True
        if self.max_tasks is not None and self.tasks_completed >= self.max_tasks:
            return True
        if self.idle_ttl_s is not None:
            current = time.monotonic() if now is None else now
            if (current - self.last_used_at) >= self.idle_ttl_s:
                return True
        return False

    def run_task(self, task: dict, timeout_s: float = 600.0) -> dict:
        if self.closed or self.broken:
            raise SlotError(f"slot {self.slot_id} is not active")
        if not 0 < timeout_s < float("inf"):
            raise ValueError("invalid timeout_s")
        try:
            if self._parent.poll(0):
                raise SlotError(f"slot {self.slot_id} had unexpected unread data before task")
            self._seq += 1
            seq = self._seq
            payload = _dumps_strict(
                {"op": "run", "seq": seq, "task": task, "deadline_s": timeout_s}
            )
            fut = self._io.submit(self._request_io, payload)
            msg = self._await_io(
                fut, timeout_s, op_label=str(task.get("stage", "run"))
            )
            if msg.get("op") != "result" or msg.get("seq") != seq:
                raise SlotError(
                    f"slot {self.slot_id} protocol mismatch: expected result seq={seq}, got {msg.get('op')!r} seq={msg.get('seq')!r}"
                )
            if msg.get("ok") is not True:
                raise SlotError(msg.get("error") or f"slot {self.slot_id} task failed")
            packet = msg.get("packet")
            if not isinstance(packet, dict) or not packet:
                raise SlotError(f"slot {self.slot_id} missing worker packet")
            self.tasks_completed += 1
            self.last_used_at = time.monotonic()
            return packet
        except BaseException:
            self.abort()
            raise

    def close(self, timeout_s: float | None = None) -> dict:
        if self.closed:
            return self.close_status or {}
        if self.broken:
            return self.abort()
        wait_s = self.close_timeout_s if timeout_s is None else float(timeout_s)
        deadline = time.monotonic() + wait_s
        try:
            if self._parent.poll(0):
                raise SlotError(f"slot {self.slot_id} had unexpected unread data before shutdown")
            self._seq += 1
            seq = self._seq
            payload = _dumps_strict({"op": "shutdown", "seq": seq})
            fut = self._io.submit(self._request_io, payload)
            msg = self._await_io(fut, max(0.0, deadline - time.monotonic()), op_label="shutdown")
            if msg.get("op") != "shutdown_ack" or msg.get("seq") != seq or msg.get("ok") is not True:
                raise SlotError(msg.get("error") or f"slot {self.slot_id} invalid shutdown_ack")
            self._process.join(timeout=max(0.05, deadline - time.monotonic()))
            if self._process.is_alive():
                raise SlotTimeoutError(f"slot {self.slot_id} did not exit after shutdown_ack")
            if self._process.exitcode != 0:
                raise SlotError(
                    f"slot {self.slot_id} non-zero exit after shutdown_ack: {self._process.exitcode}"
                )
            # Graceful exit verification: must have zero active processes in job/pgid.
            if self._handle is not None:
                active = _query_active_processes(self._handle)
                wait_zero_until = min(deadline, time.monotonic() + 1.0)
                while active > 0 and time.monotonic() < wait_zero_until:
                    time.sleep(0.01)
                    active = _query_active_processes(self._handle)
                if active > 0:
                    raise SlotError(
                        f"slot {self.slot_id} leaked {active} active descendant(s) on exit"
                    )
            elif os.name != "nt" and self._pid is not None and _posix_pgid_alive(self._pid):
                raise SlotError(f"slot {self.slot_id} leaked process group {self._pid} on exit")

            self._parent.close()
            self._io.shutdown(wait=True)
            reap_info = _reap_tree(
                self._process, self._handle, pid=self._pid, force=False, wait_s=1.0
            )
            self._handle = None
            self.closed = True
            self.close_status = {
                "slot_id": self.slot_id,
                "device": self.device,
                "generation": self.generation,
                "tasks_completed": self.tasks_completed,
                **reap_info,
            }
            if not self.close_status["tree_zeroed"]:
                raise SlotError(f"slot {self.slot_id} tree_zeroed verification failed")
            return self.close_status
        except BaseException:
            self.abort()
            raise

    def abort(self) -> dict:
        if self.closed:
            return self.close_status or {}
        self.broken = True
        try:
            self._parent.close()
        except OSError:
            pass
        reap_info = _reap_tree(
            self._process, self._handle, pid=self._pid, force=True, wait_s=10.0
        )
        self._handle = None
        self._io.shutdown(wait=True)
        self.closed = True
        self.close_status = {
            "slot_id": self.slot_id,
            "device": self.device,
            "generation": self.generation,
            "tasks_completed": self.tasks_completed,
            **reap_info,
        }
        return self.close_status


class SlotPool:
    """Thread-safe pool of persistent per-device Slots with rotation and eviction."""

    def __init__(
        self,
        worker,
        lease_factory=None,
        lease_cleanup=None,
        *,
        max_slots: int = 1,
        max_tasks: int | None = None,
        idle_ttl_s: float | None = None,
        handshake_timeout_s: float = 30.0,
        close_timeout_s: float = 10.0,
        slot_builder=None,
    ) -> None:
        if type(max_slots) is not int or max_slots < 1:
            raise ValueError("max_slots must be a positive int")
        self.worker = worker
        self.lease_factory = lease_factory
        self.lease_cleanup = lease_cleanup
        self.max_slots = max_slots
        self.max_tasks = max_tasks
        self.idle_ttl_s = idle_ttl_s
        self.handshake_timeout_s = handshake_timeout_s
        self.close_timeout_s = close_timeout_s
        self._slot_builder = slot_builder or Slot

        self._lock = threading.Lock()
        self._idle: dict[str, list[Slot]] = {}
        self._active: set[Slot] = set()
        self._generations: dict[str, int] = {}
        self._aborted = False
        self.close_reports: list[dict] = []

    def _live_count_locked(self) -> int:
        return len(self._active) + sum(len(items) for items in self._idle.values())

    def acquire(self, device: str) -> Slot:
        to_close: list[Slot] = []
        with self._lock:
            if self._aborted:
                raise SlotError("slot pool aborted")
            now = time.monotonic()
            queue = self._idle.get(device, [])
            chosen = None
            while queue:
                candidate = queue.pop(0)
                if candidate.should_rotate(now):
                    to_close.append(candidate)
                else:
                    chosen = candidate
                    break
            if chosen is not None:
                self._active.add(chosen)
                slot = chosen
            else:
                # Evict oldest idle slot if at capacity.
                while self._live_count_locked() >= self.max_slots:
                    oldest_dev = None
                    oldest_slot = None
                    for dev, items in self._idle.items():
                        if items:
                            if oldest_slot is None or items[0].last_used_at < oldest_slot.last_used_at:
                                oldest_slot = items[0]
                                oldest_dev = dev
                    if oldest_dev is None or oldest_slot is None:
                        break
                    self._idle[oldest_dev].pop(0)
                    to_close.append(oldest_slot)
                gen = self._generations.get(device, 0) + 1
                self._generations[device] = gen
                slot = None

        # Close rotated/evicted slots before spawning a new one; fail closed on error.
        for old in to_close:
            try:
                self.close_reports.append(old.close())
            except BaseException:
                self.abort_all()
                raise

        if slot is not None:
            return slot

        new_slot = self._slot_builder(
            device,
            self.worker,
            self.lease_factory,
            self.lease_cleanup,
            generation=gen,
            max_tasks=self.max_tasks,
            idle_ttl_s=self.idle_ttl_s,
            handshake_timeout_s=self.handshake_timeout_s,
            close_timeout_s=self.close_timeout_s,
        )
        with self._lock:
            if self._aborted:
                new_slot.abort()
                raise SlotError("slot pool aborted")
            self._active.add(new_slot)
        return new_slot

    def release(self, slot: Slot, *, healthy: bool = True) -> None:
        rotate = False
        with self._lock:
            self._active.discard(slot)
            if not healthy or slot.broken or self._aborted:
                pass
            elif slot.should_rotate():
                rotate = True
            else:
                self._idle.setdefault(slot.device, []).append(slot)
                return

        if not healthy or slot.broken or self._aborted:
            self.close_reports.append(slot.abort())
        elif rotate:
            try:
                self.close_reports.append(slot.close())
            except BaseException:
                self.abort_all()
                raise

    def run_task(self, task: dict, timeout_s: float = 600.0) -> dict:
        device = task.get("device")
        slot = self.acquire(device)
        healthy = False
        try:
            packet = slot.run_task(task, timeout_s=timeout_s)
            healthy = True
            return packet
        finally:
            self.release(slot, healthy=healthy)

    def close_all(self) -> list[dict]:
        with self._lock:
            slots = list(self._active) + [s for items in self._idle.values() for s in items]
            self._active.clear()
            self._idle.clear()
        reports: list[dict] = []
        for idx, slot in enumerate(slots):
            try:
                report = slot.close()
                reports.append(report)
                self.close_reports.append(report)
            except BaseException:
                for rem in slots[idx + 1 :]:
                    self.close_reports.append(rem.abort())
                raise
        return reports

    def abort_all(self) -> list[dict]:
        with self._lock:
            self._aborted = True
            slots = list(self._active) + [s for items in self._idle.values() for s in items]
            self._active.clear()
            self._idle.clear()
        reports: list[dict] = []
        for slot in slots:
            report = slot.abort()
            reports.append(report)
            self.close_reports.append(report)
        return reports
