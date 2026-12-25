import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function python(...args) {
  return spawnSync('python', ['-B', '-X', 'utf8', ...args], {
    encoding: 'utf8',
    timeout: 180000,
  });
}

test('diagnostic-reuse enforces built-in local parallel CLI guardrails', () => {
  const cases = [
    ['--diagnostic-reuse', '--profile', 'r16', '--workers', '2'],
    ['--diagnostic-reuse', '--profile', 'r17', '--target', 'public', '--workers', '2'],
    ['--diagnostic-reuse', '--profile', 'r17', '--workers', '1'],
    ['--diagnostic-reuse', '--profile', 'r17', '--workers', '2', '--only', 'dist_integrity'],
    ['--diagnostic-reuse', '--profile', 'r17', '--workers', '2', '--report', 'old.json'],
    ['--diagnostic-reuse', '--profile', 'r17', '--workers', '2', '--profiles', 'custom.json'],
    ['--diagnostic-reuse', '--profile', 'r17', '--workers', '2', '--emit-ticket', 'ticket.json'],
    ['--diagnostic-reuse', '--profile', 'r17', '--workers', '2', '--review-ready'],
  ];
  for (const args of cases) {
    const r = python('scripts/fast-gate.py', ...args);
    assert.equal(r.status, 2, `expected exit 2 for ${args.join(' ')}, got ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, /--diagnostic-reuse/);
  }
});

test('WP-F integration: diagnostic reuse, trace sidecars, LPT medians, stale ticket, partial, order, missing image, tail errors, and review rejection', () => {
  const r = python('-c', String.raw`
import base64, hashlib, json, os, runpy, shutil, subprocess, sys, tempfile
from pathlib import Path

c = runpy.run_path("scripts/lib/fast-gate-core.py")
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    dist = root / "dist"
    (dist / "src").mkdir(parents=True)
    for f in ("index.html", "styles.css", "src/home-shell.mjs", "src/app.mjs"):
        (dist / f).write_text(f, encoding="utf-8")
    (dist / "index.html").write_text(
        '<script type="module" src="./src/home-shell.mjs" data-app-entry="./src/app.mjs"></script>',
        encoding="utf-8",
    )
    release = json.loads(Path("package.json").read_text(encoding="utf-8"))["version"]
    (dist / "build-info.json").write_text(json.dumps(dict(version=release, commit="a" * 40)), encoding="utf-8")
    (dist / "route.json").write_text("{}", encoding="utf-8")
    build = c["r17_build"](dist)
    profile = c["load_gate_profile"]("r17")
    keys = list(c["_R17_CHECKS"])
    stages = {k: dict(passed=True) for k in profile["required_stages"]}
    for k in ("dist_integrity", "dist_recheck"):
        stages[k].update(observed_build=build, url="http://127.0.0.1:4173/?debug=1")
    for k in ("desktop", "mobile"):
        stages[k + "_point_lights"]["pointLights"] = 0
    stages["gpu_d3d11"]["renderer"] = "ANGLE (NVIDIA, RTX 5080 Direct3D11)"
    stages["ultra_rain"]["sample"] = dict(
        weather="rain", rain_instances=1, frame_count=60, p50_ms=33.3, p95_ms=50
    )
    stages["food_order"]["sample"] = dict(
        balance_before=8, balance_after=2, dist_before_walk=25, dist_after_walk=4,
        auto_walk_started=True, action_source="locator",
        near_check=dict(baba_selected=True, buy_enabled=True),
        far_check=dict(nav_target_id="commerce:pozi-tofu", buy_disabled=True,
                       has_far_reason=True, has_guide_btn=True, nav_clicked=True),
    )

    def frame(name, data):
        raw = base64.b64decode(data)
        (root / name).write_bytes(raw)
        return dict(path=name, sha256=hashlib.sha256(raw).hexdigest())

    first = frame("a.png", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
    last = frame("b.png", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=")

    def action(before, after, i=0):
        return dict(before=before, after=after, tMs=i * 2, endMs=i * 2 + 1, id=str(i),
                    targetId="x", action_source="locator", beforeFrame=first, afterFrame=last)

    actions = {
        "ride_supply": [action(dict(dockId="x", vehicleKind=k, canScan=True, mounted=False, balance=8),
                               dict(dockId="x", vehicleKind=k, mounted=True, balance=6, fee=2), i)
                        for i, k in enumerate(("bike", "ebike"))],
        "tea_identity": [action(dict(promptId="x", enabled=bool(i), balance=2 + i, price=3),
                                dict(panelId="x", purchased=bool(i), balance=2 if not i else 0), i)
                         for i in range(2)],
        "delivery_progress": [action(dict(routeVersion=1, targetId="x", remainingMeters=5, pickedUp=False, balance=0),
                                     dict(routeVersion=1, targetId="x", remainingMeters=0, pickedUp=True,
                                          arrived=True, reward=8, balance=8))],
        "camera_clearance": [action(dict(sceneId="x", sweepHit=True, distance=1, clearCorners=4),
                                    dict(sceneId="x", sweepHit=False, distance=3, desiredDistance=3, clearCorners=4))],
        "hospital_map": [action(dict(indoors=False, filter="work", placeIds=[], placeCount=0, orderIds=["o"], orderCount=1),
                                dict(hospitalId="x", entered=True, mapClosedInside=True, indoors=False, filter="work"))],
    }
    for key in keys:
        stages[key]["sample"] = {
            d: dict(input=src, device=d, emulated=d == "mobile", gpu="NVIDIA", browser="Edge",
                    viewport=dict(width=800, height=600), dpr=1, target="local",
                    url="http://127.0.0.1:4173/?debug=1", build=build, actions=actions[key])
            for d, src in (("desktop", "mouse"), ("mobile", "touch"))
        }

    for file in ("fast-gate.py", "lib/fast-gate-core.py", "lib/fast-gate-profiles.json",
                 "lib/gate_diagnostics.py", "lib/r18_pool.py", "lib/r20_trace.py", "lib/r20_slot.py"):
        dest = root / "scripts" / file
        dest.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(Path("scripts") / file, dest)

    (root / "scripts/guard").mkdir()
    (root / "scripts/guard/architecture-guard.mjs").write_text("process.exitCode=0", encoding="utf-8")
    (root / "samples.json").write_text(json.dumps(stages), encoding="utf-8")
    (root / "scripts/gates").mkdir()
    (root / "scripts/gates/r17.py").write_text("""
import http.server, json, os, runpy, shutil, socketserver, subprocess, sys, time, types, uuid
from pathlib import Path

root = Path(__file__).resolve().parents[2]
core = types.SimpleNamespace(**runpy.run_path(str(root / "scripts/lib/fast-gate-core.py")))

class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

class _HighBacklogHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    request_queue_size = 64

legacy = types.SimpleNamespace(_QuietHandler=_QuietHandler, _HighBacklogHTTPServer=_HighBacklogHTTPServer)
CASES = {name: (None, values) for name, values in dict(
    ride_supply=("bike", "ebike"), tea_identity=(False, True), delivery_progress=(None,),
    camera_clearance=(None,), hospital_map=(None,),
).items()}
COLD_STAGES = frozenset({"welcome_first_click", "first_reveal_frame", "gpu_d3d11", "spawn_tea", "ultra_rain"})
samples = json.loads((root / "samples.json").read_bytes())
fault = os.getenv("FAULT", "")

def make_lease(meta=None):
    meta = dict(meta or {})
    meta["leased"] = True
    meta["pid"] = os.getpid()
    return meta

def close_lease(lease):
    if fault == "lease-cleanup-fail":
        raise RuntimeError("injected lease cleanup failure")
    return lease

def _probe(ctx, name):
    row = json.loads(json.dumps(samples[name]))
    if name in ("dist_integrity", "dist_recheck") and ctx.get("base_url"):
        row["url"] = ctx["base_url"]
    if name in CASES:
        for sample in row["sample"].values():
            if ctx.get("base_url"):
                sample["url"] = ctx["base_url"]
            for action in sample["actions"]:
                for key in ("beforeFrame", "afterFrame"):
                    frame = action[key]
                    dest = ctx["out_dir"] / (uuid.uuid4().hex + ".png")
                    if fault != "missing-image":
                        shutil.copyfile(root / frame["path"], dest)
                    frame["path"] = dest.name
    if name == "first_reveal_frame" and fault == "orphan":
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(25)"])
        (root / "child.pid").write_text(str(child.pid), encoding="utf-8")
    return row

def run_task(task, lease=None):
    name, device = task["stage"], task["device"]
    folder = Path(task["task_dir"])
    assert not any(folder.iterdir()), f"task_dir polluted: {list(folder.iterdir())}"
    order_dir = root / "order_events"
    order_dir.mkdir(exist_ok=True)
    (order_dir / f"{task['order']}-{device or 'stage'}.json").write_text(
        json.dumps({"stage": name, "device": device, "pid": os.getpid(),
                    "t_ns": time.monotonic_ns(),
                    "leased": bool(lease is not None and name not in COLD_STAGES)}),
        encoding="utf-8",
    )
    if fault == "lease-cleanup-fail" and lease is not None and name not in COLD_STAGES:
        pass
    row = _probe(dict(out_dir=folder, base_url=task["base_url"]), name)
    sequence = []
    if device:
        row = dict(passed=True, sample={device: row["sample"][device]})
        sequence = [dict(device=device, case=i) for i in CASES[name][1]]
    identity = {k: task[k] for k in ("run_id", "target", "dist_digest", "base_url", "order", "stage", "device")}
    return dict(identity, out_dir=str(folder), evidence=row, case_sequence=sequence,
                passed=True, cleanup_ok=True, runtime_errors=[], page_errors=[],
                diagnostics=dict(run_id=task["run_id"], captures=[]), failure_ns=None,
                timings_s=dict.fromkeys(("queue", "build_page", "operation", "wait", "capture", "close"), 0.0),
                lease={"mode": "slot" if (lease is not None and name not in COLD_STAGES) else "cold",
                       "pid": os.getpid()})

def merge_devices(packets):
    assert [p["device"] for p in packets] == ["desktop", "mobile"]
    sample = {}
    for p in packets:
        device = p["device"]
        sample[device] = p["evidence"]["sample"][device]
    return dict(passed=True, sample=sample)

def close_sessions(ctx):
    if fault == "late":
        ctx.setdefault("_r16_session", {})["page_errors"] = ["late"]

STAGES = {n: (lambda ctx, k=n: _probe(ctx, k)) for n in samples}
""", encoding="utf-8")

    out = root / "out"
    ticket = root / "ticket.json"
    medians_file = root / "medians.json"
    medians_file.write_text(json.dumps({
        "hospital_map:desktop": 120.0,
        "hospital_map:mobile": 110.0,
        "tea_identity:desktop": 5.0,
    }), encoding="utf-8")

    def run_fg(args, fault=""):
        return subprocess.run(
            [sys.executable, "-B", "-X", "utf8", str(root / "scripts/fast-gate.py"), *args],
            env=dict(os.environ, FAULT=fault),
            capture_output=True, text=True, encoding="utf8", timeout=60,
        )

    # 1. Formal parallel run with LPT medians -> issues ticket & updates current.json
    res_formal = run_fg(["--profile", "r17", "--target", "local", "--workers", "2",
                         "--dist", str(dist), "--out-dir", str(out),
                         "--emit-ticket", str(ticket), "--duration-medians", str(medians_file)])
    assert res_formal.returncode == 0, res_formal.stdout + res_formal.stderr
    assert ticket.exists()
    formal_current = (out / "current.json").read_bytes()
    issued = json.loads(ticket.read_bytes())
    formal_report_path = Path(issued["report_path"])

    # Verify LPT ordering: hospital_map started before tea_identity, after EXCLUSIVE stages
    seen = sorted(
        (json.loads(p.read_text(encoding="utf-8")) for p in (root / "order_events").glob("*.json")),
        key=lambda row: row["t_ns"],
    )
    seen_stages = [row["stage"] for row in seen]
    assert seen_stages.index("first_reveal_frame") < seen_stages.index("gpu_d3d11") < seen_stages.index("ultra_rain")
    assert seen_stages.index("ultra_rain") < seen_stages.index("hospital_map") < seen_stages.index("tea_identity")

    # 2. Diagnostic reuse mode (--diagnostic-reuse --workers 2)
    shutil.rmtree(root / "order_events")
    res_diag = run_fg(["--profile", "r17", "--target", "local", "--workers", "2",
                       "--diagnostic-reuse", "--dist", str(dist), "--out-dir", str(out),
                       "--duration-medians", str(root / "missing-medians.json")])
    assert res_diag.returncode == 0, res_diag.stdout + res_diag.stderr
    assert res_diag.stdout.strip(), f"empty stdout: stderr={res_diag.stderr}"
    diag_out = json.loads(res_diag.stdout)
    assert diag_out["diagnostic_only"] is True and diag_out["ticket_emitted"] is False
    # Formal current.json must remain untouched!
    assert (out / "current.json").read_bytes() == formal_current
    assert (out / "diagnostic-current.json").exists()
    diag_report_path = Path(diag_out["report_path"])
    diag_report = json.loads(diag_report_path.read_bytes())
    assert diag_report["diagnostic_only"] is True
    assert diag_report["diagnostic_mode"] == "r20_reuse"
    close_reports = diag_report["diagnostics"]["slot_close_reports"]
    assert len(close_reports) >= 2 and all(rep["tree_zeroed"] is True for rep in close_reports)

    # Verify r20_trace sidecars exist in work-<run_id>.diagnostics
    diag_trace_dir = out / f"work-{diag_report['run_id']}.diagnostics"
    assert diag_trace_dir.is_dir() and any(diag_trace_dir.glob("*.jsonl"))

    # Verify review-ready REJECTS diagnostic report and never emits a ticket
    diag_ticket = root / "diag-ticket.json"
    res_review_diag = run_fg(["--review-ready", "--profile", "r17", "--target", "local",
                              "--dist", str(dist), "--out-dir", str(out),
                              "--report", str(diag_report_path), "--emit-ticket", str(diag_ticket)])
    assert res_review_diag.returncode != 0 and not diag_ticket.exists(), res_review_diag.stdout + res_review_diag.stderr

    # 3. Stale ticket (旧票) rejection
    shutil.copyfile(ticket, root / "saved-ticket.json")
    ticket.write_text(json.dumps(dict(issued, report_sha256="stale")), encoding="utf-8")
    res_stale_ticket = run_fg(["--review-ready", "--profile", "r17", "--target", "local",
                               "--dist", str(dist), "--out-dir", str(out),
                               "--report", str(formal_report_path), "--emit-ticket", str(ticket)])
    assert res_stale_ticket.returncode != 0 and not ticket.exists()
    assert "ticket does not match" in res_stale_ticket.stderr

    # 4. Partial run (局部) never emits ticket
    partial_ticket = root / "partial-ticket.json"
    res_partial = run_fg(["--profile", "r17", "--target", "local", "--only", "dist_integrity",
                          "--dist", str(dist), "--out-dir", str(out), "--emit-ticket", str(partial_ticket)])
    assert res_partial.returncode == 1 and not partial_ticket.exists()

    # 5. Out-of-order / malformed packet (错序)
    runner = runpy.run_path(str(root / "scripts/fast-gate.py"))
    tasks = [dict(run_id="r", target="local", dist_digest="d", base_url="http://127.0.0.1:4173/?debug=1",
                  order=i, stage="test", device=None, task_dir=str(root)) for i in range(2)]
    a, b = [dict(t, evidence={}, out_dir=str(root), runtime_errors=[], page_errors=[]) for t in tasks]
    for bad_packets in ([a, a], [b], [a, dict(b, dist_digest="stale")]):
        try:
            runner["_ordered"](tasks, bad_packets)
        except ValueError:
            pass
        else:
            raise AssertionError("bad packets accepted")
    assert runner["_ordered"](tasks, [b, a]) == [a, b]

    # 6. Missing screenshot (缺截图)
    res_missing = run_fg(["--profile", "r17", "--target", "local", "--workers", "1",
                          "--dist", str(dist), "--out-dir", str(out), "--emit-ticket", str(ticket)],
                         fault="missing-image")
    assert res_missing.returncode != 0 and not ticket.exists()
    assert "FileNotFoundError" in res_missing.stdout + res_missing.stderr

    # 7. Tail-check exceptions (尾查异常): late error, orphan process, and slot lease cleanup failure
    res_late = run_fg(["--profile", "r17", "--target", "local", "--workers", "1",
                       "--dist", str(dist), "--out-dir", str(out), "--emit-ticket", str(ticket)],
                      fault="late")
    assert res_late.returncode != 0 and not ticket.exists()

    res_orphan = run_fg(["--profile", "r17", "--target", "local", "--workers", "2",
                         "--dist", str(dist), "--out-dir", str(out), "--emit-ticket", str(ticket)],
                        fault="orphan")
    assert res_orphan.returncode != 0 and not ticket.exists()
    assert "orphan process" in res_orphan.stderr

    res_lease_fail = run_fg(["--profile", "r17", "--target", "local", "--workers", "2",
                             "--diagnostic-reuse", "--dist", str(dist), "--out-dir", str(out)],
                            fault="lease-cleanup-fail")
    assert res_lease_fail.returncode != 0
`);
  assert.equal(r.status, 0, String(r.error ?? '') + r.stdout + r.stderr);
});
