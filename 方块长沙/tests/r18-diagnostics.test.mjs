import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('WP-R replay, chronological first failure and rejection before publication', () => {
  const result = spawnSync('python', ['-B', '-c', String.raw`
from scripts.lib.gate_diagnostics import FailureDiagnostics, create_task_dir, merge_diagnostics
from pathlib import Path
from tempfile import TemporaryDirectory
from hashlib import sha256
from base64 import b64decode
from copy import deepcopy
import json, unittest
check = unittest.TestCase()
png = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
class Page:
    url = "http://localhost/"
    def locator(self, selector): return selector
    def screenshot(self, path, **kwargs): Path(path).write_bytes(png)

with TemporaryDirectory() as temp:
    root = Path(temp).resolve()
    a, b = [create_task_dir(root, k) for k in ("a", "b")]
    early = FailureDiagnostics(b, run_id="worker-b")
    early.mark_stage_finished("actual_previous")
    early.capture_failure("offline", TimeoutError("private"))
    late = FailureDiagnostics(a, run_id="worker-a")
    late.capture_failure("stage", AssertionError("private"), Page())
    late.capture_failure("cleanup", "CleanupFailed", state={})
    (a/"frame.png").write_bytes(png)
    frame = dict(path="frame.png", sha256=sha256(png).hexdigest())
    packets = [dict(order=0, out_dir=a, diagnostics=late.summary(), case="tea",
                    evidence=dict(beforeFrame=frame)), dict(order=1, out_dir=b, diagnostics=early.summary())]
    original = deepcopy(packets)
    left, right = [create_task_dir(root, k) for k in ("left", "right")]
    result = merge_diagnostics(left, "parent", packets)
    assert result == merge_diagnostics(right, "parent", packets[::-1])
    assert original == packets
    assert [r["stage"] for r in result["captures"]] == ["stage", "cleanup", "offline"]
    first = result["first_failure"]
    assert first["seq"] == 3 and first["prev_stage"] == "actual_previous"
    assert first["status"] == "unavailable" and first["error_category"] == "TimeoutError"
    assert "private" not in json.dumps(result)
    for r in result["captures"][:2]:
        payload = json.loads((left/r["path"]).read_text())
        assert all(payload[k] == v for k,v in r.items())
        assert (left/r["path"]).read_bytes() == (right/r["path"]).read_bytes()
    shot = result["captures"][0]
    assert sha256((left/shot["screenshot_path"]).read_bytes()).hexdigest() == shot["screenshot_sha256"]
    new = result["evidence"][0]["beforeFrame"]
    assert (left/new["path"]).read_bytes() == png and new["sha256"] == frame["sha256"]
    with check.assertRaises(ValueError): merge_diagnostics(left, "parent", packets)
    clean = dict(order=0, out_dir=b, diagnostics=FailureDiagnostics(b).summary())
    assert merge_diagnostics(root, "clean", [clean])["first_failure"] is None
    from unittest.mock import patch
    tied = []
    with patch("time.perf_counter_ns", return_value=100):
        for device, case in [("mobile", "a"), ("desktop", "b"), ("desktop", "a")]:
            folder = create_task_dir(root, device + case)
            recorder = FailureDiagnostics(folder, device=device)
            recorder.capture_failure(case, "ProbeFailed")
            tied.append(dict(order=2, device=device, case=case, out_dir=folder,
                             diagnostics=recorder.summary()))
    tie = merge_diagnostics(root, "tie", tied)
    assert [(r["device"], r["case"]) for r in tie["captures"]] == [
        ("desktop", "a"), ("desktop", "b"), ("mobile", "a")]
    assert tie["first_failure"] == tie["captures"][0]

    with check.assertRaises(FileExistsError): create_task_dir(root, "a")
    with check.assertRaises(ValueError): create_task_dir(root, "../bad")
    def reject(items):
        with check.assertRaises((ValueError, OSError)): merge_diagnostics(root, "bad", items)
        assert not (root/"diagnostics"/"bad").exists()
    reject(packets * 2)
    for path in ("../a/frame.png", "missing.png", str(a/"frame.png")):
        bad = deepcopy(packets)
        bad[0]["evidence"]["beforeFrame"]["path"] = path
        reject(bad)
    bad = deepcopy(packets)
    bad[0]["evidence"]["beforeFrame"]["sha256"] = "0"*64
    reject(bad)
    bad = deepcopy(packets)
    bad[0]["evidence"]["afterFrame"] = frame
    reject(bad)
    bad = deepcopy(packets)
    bad[0]["diagnostics"]["captures"][0]["stage"] = "wrong"
    reject(bad)
    (a/packets[0]["diagnostics"]["captures"][0]["screenshot_path"]).unlink()
    reject(packets)
`], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
  assert.equal(result.status, 0, result.stderr);
});
