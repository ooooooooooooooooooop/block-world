"""Per-task timing sidecars. Wrap the parent and each worker separately with
span("parent", work_dir=..., run_id=..., task_id=..., generation=...).
Nested spans inherit identity and the earliest deadline (monotonic ns).
Only a complete root end with result=ok can indicate successful completion.
"""

import json
import os
import time
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from uuid import uuid4


_active = ContextVar("r20_trace", default=None)


def _append(path, event):
    with path.open("a", encoding="utf-8", newline="\n") as stream:
        stream.write(json.dumps(event, ensure_ascii=False, allow_nan=False) + "\n")


@contextmanager
def span(name, **identity):
    """Yield the JSONL path. A root requires the work directory, never a task
    output file. Each synchronous call tree owns one exclusive file.
    timeout_s limits the measured budget only, it never cancels work.
    """
    parent = _active.get()
    if parent and parent["pid"] != os.getpid():
        parent = None
    work_dir = identity.pop("work_dir", None)
    deadline = identity.pop("deadline_ns", None)
    timeout = identity.pop("timeout_s", None)
    uid = uuid4().hex
    if parent is None:
        if work_dir is None:
            raise ValueError("root span requires work_dir")
        work = Path(work_dir).resolve()
        directory = work.with_name(work.name + ".diagnostics")
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / (uid + ".jsonl")
        path.touch(exist_ok=False)
        fields = dict.fromkeys(("stage", "order", "device", "case", "run_id", "task_id"))
        fields["generation"] = 0
    else:
        if work_dir is not None:
            raise ValueError("only a root span accepts work_dir")
        path = parent["path"]
        fields = parent["fields"].copy()
        if timeout is None:
            timeout = parent["timeout_s"]
    fields.update(identity)
    start = time.monotonic_ns()
    limits = [deadline, parent and parent["deadline_ns"]]
    if timeout is not None:
        limits.append(start + int(timeout * 1_000_000_000))
    deadline = min((n for n in limits if n is not None), default=None)
    frame = dict(pid=os.getpid(), path=path, fields=fields, span_id=uid,
                 deadline_ns=deadline, timeout_s=timeout, children_ns=0, child_failed=False)
    base = dict(fields, name=name, span_id=uid, parent_id=parent and parent["span_id"],
                pid=frame["pid"], start_ns=start, deadline_ns=deadline, timeout_s=timeout)

    def remaining(now):
        return None if deadline is None else max(0, deadline - now)

    _append(path, dict(base, event="start", remaining_ns=remaining(start)))
    token = _active.set(frame)
    result, error = "ok", None
    try:
        yield path
    except BaseException as exc:
        result = "timeout" if isinstance(exc, TimeoutError) else "error"
        error = type(exc).__name__
        raise
    finally:
        end = time.monotonic_ns()
        _active.reset(token)
        elapsed = end - start
        # Direct children are sequential. Their inclusive time already
        # contains grandchildren. Root self time is the unattributed bucket.
        own = elapsed - frame["children_ns"]
        if parent:
            parent["children_ns"] += elapsed
        expired = deadline is not None and end >= deadline
        if expired and result == "ok":
            result = "timeout"
        if frame["child_failed"] and result == "ok":
            result = "error"
        if parent and result != "ok":
            parent["child_failed"] = True
        _append(path, dict(base, event="end", end_ns=end, elapsed_ns=elapsed,
                           exclusive_ns=own, unattributed_ns=0 if parent else own,
                           result=result, error_type=error, timed_out=expired or result == "timeout",
                           remaining_ns=remaining(end)))
