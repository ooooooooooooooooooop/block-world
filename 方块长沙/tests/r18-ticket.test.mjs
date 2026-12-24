import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function python(...args) {
  return spawnSync('python', ['-B', '-X', 'utf8', ...args], {encoding:'utf8', timeout:150000});
}

test('only a direct Windows console host without children is exempt from orphan cleanup', () => {
  const r = python('-c', String.raw`
import os, psutil, runpy, sys
from unittest.mock import Mock, patch
check = runpy.run_path("scripts/fast-gate.py")["_check_children"]
for platform, name, direct, nested, denied, exempt in [
    ("win32", "ConHost.EXE", True, False, False, True),
    ("win32", "conhost.exe", True, True, False, False),
    ("win32", "conhost.exe", False, False, False, False),
    ("win32", "conhost.exe", True, False, True, False),
    ("linux", "conhost.exe", True, False, False, False),
    *(("win32", n, True, False, False, False) for n in ("msedge.exe","node.exe","python.exe","cmd.exe"))
]:
    child, grandchild = Mock(), Mock()
    child.ppid.return_value = os.getpid() if direct else -1
    child.name.return_value = name
    child.children.return_value = [grandchild] if nested else []
    if denied:
        child.children.side_effect = psutil.AccessDenied()
    grandchild.name.return_value = "node.exe"
    tree = [child] + child.children.return_value
    def wait(group, timeout):
        return ([], group) if timeout == 2 else (group, [])
    with patch.object(sys, "platform", platform), patch.object(psutil, "Process") as proc, patch.object(psutil, "wait_procs", wait):
        proc.return_value.children.return_value = tree
        try:
            check()
        except RuntimeError as exc:
            assert not exempt and "orphan process" in str(exc) and "remaining=0" in str(exc), exc
        else:
            assert exempt, (platform, name, direct, nested, denied)
        for process in tree:
            assert process.kill.call_count == int(not exempt)
`);
  assert.equal(r.status, 0, r.stderr);
});

test('workers are opt-in and cannot promote subsets, custom rules or legacy profiles', () => {
  for (const args of [['--profile','r16'], ['--profile','r17','--only','gpu_d3d11'],
    ['--profile','r17','--profiles','custom.json'], ['--profile','r17','--report','old.json']]) {
    const r = python('scripts/fast-gate.py','--workers','2', ...args);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /full built-in r17/);
  }
});

test('real r17 CLI and independent default audit, WP-P positive controls and fail-closed injections', () => {
  const r = python('-c', String.raw`
import runpy, tempfile, json, hashlib, sys, subprocess, base64, shutil, os
from pathlib import Path
c = runpy.run_path("scripts/lib/fast-gate-core.py")
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    # R17-K evidence fixture, with separate images for every action and device.
    dist = root / "dist"
    (dist / "src").mkdir(parents=True)
    for f in ("index.html", "styles.css", "src/home-shell.mjs", "src/app.mjs"):
        (dist/f).write_text(f)
    (dist/"index.html").write_text('<script type="module" src="./src/home-shell.mjs" data-app-entry="./src/app.mjs"></script>')
    # Match scripts/build.mjs so the CLI and audit exercise every release bump.
    release = json.loads(Path("package.json").read_text(encoding="utf-8"))["version"]
    (dist/"build-info.json").write_text(json.dumps(dict(version=release,commit="a"*40)))
    (dist/"route.json").write_text("{}")
    build = c["r17_build"](dist)
    assert build.get("version") == release, (release, build)
    url = "https://play.wurank.top/"
    profile = c["load_gate_profile"]("r17")
    keys = list(c["_R17_CHECKS"])
    stages = {k:dict(passed=True) for k in profile["required_stages"]}
    for k in ("dist_integrity","dist_recheck"):
        stages[k].update(observed_build=build,url=url)
    for k in ("desktop","mobile"):
        stages[k+"_point_lights"]["pointLights"] = 0
    stages["gpu_d3d11"]["renderer"] = "ANGLE (NVIDIA, RTX 5080 Direct3D11)"
    stages["ultra_rain"]["sample"] = dict(weather="rain",rain_instances=1,frame_count=60,p50_ms=33.3,p95_ms=50)
    stages["food_order"]["sample"] = dict(balance_before=8,balance_after=2,dist_before_walk=25,dist_after_walk=4,
        auto_walk_started=True,action_source="locator",near_check=dict(baba_selected=True,buy_enabled=True),
        far_check=dict(nav_target_id="commerce:pozi-tofu",buy_disabled=True,has_far_reason=True,has_guide_btn=True,nav_clicked=True))
    def frame(name, data):
        data = base64.b64decode(data)
        (root/name).write_bytes(data)
        return dict(path=name,sha256=hashlib.sha256(data).hexdigest())
    first = frame("a.png","iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
    last = frame("b.png","iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=")
    def action(before,after,i=0):
        return dict(before=before,after=after,tMs=i*2,endMs=i*2+1,id=str(i),targetId="x",
                    action_source="locator",beforeFrame=first,afterFrame=last)
    actions = {
        "ride_supply":[action(dict(dockId="x",vehicleKind=k,canScan=True,mounted=False,balance=8),
                       dict(dockId="x",vehicleKind=k,mounted=True,balance=6,fee=2),i) for i,k in enumerate(("bike","ebike"))],
        "tea_identity":[action(dict(promptId="x",enabled=bool(i),balance=2+i,price=3),
                        dict(panelId="x",purchased=bool(i),balance=2 if not i else 0),i) for i in range(2)],
        "delivery_progress":[action(dict(routeVersion=1,targetId="x",remainingMeters=5,pickedUp=False,balance=0),
                             dict(routeVersion=1,targetId="x",remainingMeters=0,pickedUp=True,arrived=True,reward=8,balance=8))],
        "camera_clearance":[action(dict(sceneId="x",sweepHit=True,distance=1,clearCorners=4),
                            dict(sceneId="x",sweepHit=False,distance=3,desiredDistance=3,clearCorners=4))],
        "hospital_map":[action(dict(indoors=False,filter="work",placeIds=[],placeCount=0,orderIds=["o"],orderCount=1),
                        dict(hospitalId="x",entered=True,mapClosedInside=True,indoors=False,filter="work"))],
    }
    for key in keys:
        stages[key]["sample"] = {d:dict(input=src,device=d,emulated=d=="mobile",gpu="NVIDIA",browser="Edge",
            viewport=dict(width=800,height=600),dpr=1,target="public",url=url,build=build,actions=actions[key])
            for d,src in (("desktop","mouse"),("mobile","touch"))}
    for file in ("fast-gate.py","lib/fast-gate-core.py","lib/fast-gate-profiles.json",
                 "lib/gate_diagnostics.py","lib/r18_pool.py"):
        dest = root/"scripts"/file
        dest.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(Path("scripts")/file, dest)
    gates = root/"scripts/gates"
    gates.mkdir()
    (root/"scripts/guard").mkdir()
    (root/"scripts/guard/architecture-guard.mjs").write_text("process.exitCode=0")
    (root/"samples.json").write_text(json.dumps(stages))
    (gates/"r17.py").write_text("""
import time, os, json, shutil, subprocess, sys, types, runpy, uuid
from pathlib import Path
root = Path(__file__).resolve().parents[2]
core = types.SimpleNamespace(**runpy.run_path(str(root/'scripts/lib/fast-gate-core.py')))
CASES = {name: (None, values) for name, values in dict(
    ride_supply=('bike','ebike'), tea_identity=(False,True), delivery_progress=(None,),
    camera_clearance=(None,), hospital_map=(None,)).items()}
samples = json.loads((root/'samples.json').read_bytes())
fault = os.getenv('FAULT')
def probe(ctx, name):
    row = samples[name]
    if name in CASES:
        for sample in row['sample'].values():
            for action in sample['actions']:
                for key in ('beforeFrame','afterFrame'):
                    frame = action[key]
                    dest = ctx['out_dir']/(uuid.uuid4().hex+'.png')
                    if fault != 'missing-image':
                        shutil.copyfile(root/frame['path'],dest)
                    frame['path'] = dest.name
    if name == 'dist_recheck' and fault == 'wrong-build':
        row['observed_build']['commit'] = 'stale'
    if name == 'first_reveal_frame' and fault in ('orphan', 'normal-exit'):
        delay = 25 if fault == 'orphan' else 0.15
        child = subprocess.Popen([sys.executable,'-c',f'import time;time.sleep({delay})'])
        (root/'child.pid').write_text(str(child.pid))
    return row
def run_task(task):
    assert set(task) == set('run_id target base_url dist_dir dist_digest parent_clock_origin order stage device task_dir'.split())
    name, device = task['stage'], task['device']
    folder = Path(task['task_dir'])
    assert not any(folder.iterdir()) and task['parent_clock_origin'] <= time.monotonic()
    assert task['dist_digest'] == core.compute_dist_digest(Path(task['dist_dir']))['combined_sha256']
    assert list(STAGES)[task['order']] == name and task['base_url'] == core.R17_PUBLIC
    assert device in (('desktop','mobile') if name in CASES else (None,))
    row = probe(dict(out_dir=folder), name)
    sequence = []
    if device:
        row = dict(passed=True,sample={device:row['sample'][device]})
        sequence = [dict(device=device,case=i) for i in CASES[name][1]]
    identity = {k:task[k] for k in ('run_id','target','dist_digest','base_url','order','stage','device')}
    return dict(identity, out_dir=str(folder), evidence=row, case_sequence=sequence,
                passed=fault!='packet', cleanup_ok=fault!='cleanup',
                runtime_errors=['runtime'] if fault=='runtime' else [],
                page_errors=['page'] if fault=='page' else [],
                diagnostics=dict(run_id=task['run_id'],captures=[]), failure_ns=None,
                timings_s=dict.fromkeys(('queue','build_page','operation','wait','capture','close'),0.0))
def merge_devices(packets):
    assert [p['device'] for p in packets] == ['desktop','mobile']
    sample = {}
    for p in packets:
        device = p['device']
        assert p['case_sequence'] == [dict(device=device,case=i) for i in CASES[p['stage']][1]]
        sample[device] = p['evidence']['sample'][device]
        assert sample[device]['actions'][0]['beforeFrame']['path'].startswith('diagnostics/')
    return dict(passed=fault!='merge',sample=sample)
if fault == 'missing-interface':
    del merge_devices
def close_sessions(ctx):
    if fault == 'late':
        ctx.setdefault('_r16_session',{})['page_errors'] = ['late']
STAGES = {n: (lambda ctx, k=n: probe(ctx,k)) for n in samples}
""")
    ticket = root/"ticket.json"
    out = root/"out"
    cmd = [sys.executable,"-B","-X","utf8",str(root/"scripts/fast-gate.py"),"--profile","r17",
           "--target","public","--dist",str(dist),"--out-dir",str(out),"--emit-ticket",str(ticket)]
    def invoke(fault="", *args):
        return subprocess.run([*cmd,*args],env=dict(os.environ,FAULT=fault),capture_output=True,text=True,
                              encoding="utf8",timeout=40)
    import psutil
    serial = invoke()
    assert serial.returncode == 0 and ticket.exists(), serial
    ok = invoke("", "--workers","2")
    assert ok.returncode == 0, (ok.stdout,ok.stderr)
    issued = json.loads(ticket.read_bytes())
    path = Path(issued["report_path"])
    assert issued["report_sha256"] == hashlib.sha256(path.read_bytes()).hexdigest()
    assert issued["run_id"] == path.parent.name
    assert len(json.loads(path.read_bytes())["diagnostics"]["timings_s"]) == 24
    runner = runpy.run_path(str(root/"scripts/fast-gate.py"))
    reviewed = invoke("", "--review-ready","--report",str(path))
    assert reviewed.returncode == 0 and json.loads(ticket.read_bytes()) == issued, reviewed
    assert json.loads(reviewed.stdout)["ticket_emitted"] is False
    shutil.copyfile(ticket,root/"saved.json")
    ticket.write_text(json.dumps(dict(issued,report_sha256="stale")))
    refused = invoke("", "--review-ready","--report",str(path))
    assert refused.returncode and not ticket.exists() and "ticket does not match" in refused.stderr, refused
    with runner["_exclusive_run"]():
        blocked = invoke()
        assert blocked.returncode and "another r17 run" in blocked.stderr and not ticket.exists(), blocked
    for fault, reason in (("wrong-build","R17_EVIDENCE_INVALID"),("late","runtime_errors"),
                          ("missing-image","FileNotFoundError")):
        bad = invoke(fault,"--workers","1")
        assert bad.returncode and not ticket.exists() and reason in bad.stdout+bad.stderr, (fault,bad)
    for workers in ("1","2"):
        normal = invoke("normal-exit","--workers",workers)
        assert normal.returncode == 0 and ticket.exists(), normal
        assert not psutil.pid_exists(int((root/"child.pid").read_text()))
        bad = invoke("orphan","--workers",workers)
        assert bad.returncode and not ticket.exists() and "orphan process" in bad.stderr, bad
        assert "python" in bad.stderr.lower().split("orphan process after close:")[-1] and "remaining=0" in bad.stderr, bad
        assert not psutil.pid_exists(int((root/"child.pid").read_text()))
    bad = invoke("missing-interface","--workers","2")
    assert bad.returncode == 2 and "requires run_task and merge_devices" in bad.stderr and not ticket.exists(), bad
    for fault in ("packet","cleanup","page","runtime","merge"):
        bad = invoke(fault,"--workers","2")
        assert bad.returncode and not ticket.exists(), (fault,bad)
        current = json.loads((out/"current.json").read_bytes())
        report = json.loads(Path(current["report_path"]).read_bytes())
        assert not report["all_passed"] if fault == "merge" else report["runtime_errors"], (fault,bad)
    shutil.copyfile(root/"saved.json",ticket)
    stale = invoke("", "--review-ready","--report",str(path))
    assert stale.returncode and not ticket.exists() and "not the current report" in stale.stderr, stale
    tasks = [dict(run_id="r",target="public",dist_digest="d",base_url=url,order=i,
                  stage="test",device=None,task_dir=str(root)) for i in range(2)]
    a,b = [dict(t,evidence={},out_dir=str(root),runtime_errors=[],page_errors=[]) for t in tasks]
    for packets in ([a,a],[b],[a,dict(b,dist_digest="stale")]):
        try: runner["_ordered"](tasks,packets)
        except ValueError: pass
        else: raise AssertionError("bad packets accepted")
        assert not ticket.exists()
    assert runner["_ordered"](tasks,[b,a]) == [a,b]
`);
  assert.equal(r.status, 0, String(r.error ?? '') + r.stdout + r.stderr);
});
