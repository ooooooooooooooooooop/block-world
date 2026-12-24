import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
function python(...args) {
  const p = spawnSync('python', ['-B', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' },
  });
  assert.equal(p.status, 0, p.stderr + p.stdout);
}

test('R17 runner defaults local, propagates public and closes on offline partial probes without tickets', () => {
  python('-c', String.raw`
import runpy, tempfile, json, types
from pathlib import Path
runner = runpy.run_path("scripts/fast-gate.py")
main = runner["main"]
assert runner["parse_args"]([]).target == "local"
assert main(["--only", " , "]) == 2
assert main(["--profile", "r16", "--target", "public"]) == 2
closed = []
def offline(ctx):
    closed.append(ctx["base_url"])
    raise ConnectionError("offline")
plugin = types.SimpleNamespace(STAGES={"ride_supply": offline}, close_sessions=lambda ctx: closed.append(ctx["target"]))
main.__globals__["_load_plugin"] = lambda profile: plugin
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    ticket = root / "ticket.json"
    assert main(["--profile","r17","--target","public","--only","ride_supply",
                 "--dist",tmp,"--out-dir",tmp,"--emit-ticket",str(ticket)]) == 1
    report = json.loads(next(root.glob("*report.json")).read_text(encoding="utf8"))
    assert closed == ["https://play.wurank.top/", "public"] and not ticket.exists() and report["target"] == "public"
    assert report["partial_run"] and report["runtime_errors"][0]["phase"] == "probe"
    assert report["stages"]["ride_supply"]["passed"] is False
`);
});

test('r17.v1 CLI audits both devices and rejects inconsistent observations independently of passed', () => {
  python('-c', String.raw`
import runpy, tempfile, json, copy, hashlib, sys, subprocess, base64
from pathlib import Path
core = "scripts/lib/fast-gate-core.py"
c = runpy.run_path(core)
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    dist = root / "dist"
    (dist / "src").mkdir(parents=True)
    for f in ("index.html", "styles.css", "src/home-shell.mjs", "src/app.mjs"):
        (dist/f).write_text(f)
    (dist/"index.html").write_text('<script type="module" src="./src/home-shell.mjs" data-app-entry="./src/app.mjs"></script>')
    def manifest(version):
        (dist/"build-info.json").write_text(json.dumps(dict(version=version,commit="a"*40)))
        return c["r17_build"](dist)
    for version in ("0.6.0", "1.2.3-rc.1+build.007", "0.5.0"):
        assert manifest(version)["version"] == version
    for invalid in (None, False, 6, [], {}, "", " ", "0.6", "v0.6.0", "00.6.0",
                    "0.6.0-01", "0.6.0-a..b", "0.6.0+", "0.6.0\n", "０.6.0"):
        assert manifest(invalid) == {}, invalid
    manifest("0.5.0")
    (dist/"route.json").write_text("{}")
    build = c["r17_build"](dist)
    url = "https://play.wurank.top/"
    profile = c["load_gate_profile"]("r16")
    keys = ["ride_supply","tea_identity","delivery_progress","camera_clearance","hospital_map"]
    profile["required_stages"] += keys
    profile["rules"]["evidence_version"] = "r17.v1"
    profile["rules"]["stage_evidence"].update({k:k for k in keys})
    profiles = root/"profiles.json"
    profiles.write_text(json.dumps({"schema_version":1,"profiles":{"r17":profile}}))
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
    report = c["build_final_report"](stages=stages,required_keys=profile["required_stages"],
        dist_digest=c["compute_dist_digest"](dist),route_digest=c["compute_route_digest"](dist),
        profile="r17",runtime_errors=[])
    report.update(target="public",build=build,evidence_version="r17.v1")
    path = root/"report.json"
    def audit(data,cli=False):
        path.write_text(json.dumps(data))
        if cli:
            p = subprocess.run([sys.executable,"-B",core,"--audit-report",str(path),"--dist",str(dist),
                "--profiles",str(profiles),"--profile","r17"],capture_output=True,text=True)
            result = json.loads(p.stdout)
            assert result["exit_code"] == p.returncode
            return result
        return c["audit_report"](path,dist,"r17",profiles)
    result = audit(report,True)
    assert result["ok"], result
    assert not c["audit_report"](path,dist,"r17",profiles,expected_target="local")["ok"]
    local = json.loads(json.dumps(report).replace(url,"http://127.0.0.1:4173/").replace('"public"','"local"'))
    assert audit(local,True)["ok"]
    local["runtime_errors"] = [dict(phase="close_sessions",stage="close_sessions")]
    assert not audit(local)["ok"]
    del local["stages"]["ride_supply"]["sample"]["mobile"]["actions"][0]["before"]["canScan"]
    local["runtime_errors"] = []
    assert not audit(local)["ok"]
    for field,value in [
        ("dist_integrity.observed_build.version","0.6.0"),
        ("dist_recheck.observed_build.version","0.6.0"),
        ("dist_integrity.url","http://localhost:4173/"),("dist_recheck.observed_build.commit","old"),
        ("dist_recheck.observed_build.entries.src/app.mjs","bad"),
        ("ride_supply.sample.mobile.actions.1.id","0"),("ride_supply.sample.mobile.actions.0.endMs",0),
        ("ride_supply.sample.mobile.actions.1.tMs",1),("ride_supply.sample.mobile.actions.0.after.balance",True),
        ("delivery_progress.sample.desktop.actions.0.after.routeVersion",2),
        ("tea_identity.sample.mobile.actions.0.after.purchased",True),
        ("camera_clearance.sample.desktop.actions.0.after.distance",float("inf")),
        ("camera_clearance.sample.mobile.actions.0.after.clearCorners",3),
        ("hospital_map.sample.desktop.actions.0.before.orderCount",0),
        ("tea_identity.sample.desktop",None),("food_order.sample",None),("ultra_rain.sample.frame_count",59),
        ("ride_supply.sample.desktop.actions",[]),("hospital_map.sample.mobile.actions.0.beforeFrame.path","../outside.png")
    ]:
        data = json.loads(json.dumps(report))
        obj = data["stages"]
        parts = field.replace("src/app.mjs","ENTRY").split(".")
        for part in parts[:-1]:
            obj = obj[int(part) if part.isdigit() else part]
        obj[parts[-1].replace("ENTRY","src/app.mjs")] = value
        assert not audit(data,field=="dist_integrity.url")["ok"], field
    dist = root/"public"
    (dist/"assets/bundles").mkdir(parents=True)
    (dist/"styles.css").write_text("styles.css")
    (dist/"route.json").write_text("{}")
    (dist/"build-info.json").write_text(json.dumps(dict(version="0.5.0",commit="a"*40,bundled=True)))
    paths = {"src/home-shell.mjs":"assets/bundles/home-shell-A.js","src/app.mjs":"assets/bundles/app-B.js"}
    html = '<script type="module" src="./assets/bundles/home-shell-A.js" data-app-entry="./assets/bundles/app-B.js"></script>'
    (dist/"index.html").write_text(html)
    for key, name in paths.items():
        body = ("// bundle " + key).encode()
        (dist/name).write_bytes(body)
        build["entries"][key] = hashlib.sha256(body).hexdigest()
    assert not (dist/"src").exists() and c["r17_build"](dist) == build
    for phase in ("dist_integrity","dist_recheck"):
        stages[phase].update(entry_paths=paths,observed_build=build)
    for key in keys:
        for sample in stages[key]["sample"].values():
            sample.update(entry_paths=paths,build=build)
    def public_report():
        data = c["build_final_report"](stages=stages,required_keys=profile["required_stages"],
            dist_digest=c["compute_dist_digest"](dist),route_digest=c["compute_route_digest"](dist),
            profile="r17",runtime_errors=[])
        data.update(target="public",build=build,evidence_version="r17.v1")
        return data
    report = public_report()
    result = audit(report,True)
    assert result["ok"], result
    drift = json.loads(json.dumps(report))
    drift["stages"]["ride_supply"]["sample"]["mobile"]["entry_paths"]["src/app.mjs"] = "assets/bundles/old.js"
    assert not audit(drift)["ok"]
    for name in paths.values():
        file = dist/name
        original = file.read_bytes()
        file.write_bytes(original+b"changed")
        assert not audit(public_report(),True)["ok"]
        file.write_bytes(original)
    for bad in ("home-shell-A.js","../app-B.js","missing.js"):
        (dist/"index.html").write_text(html.replace("app-B.js",bad))
        assert not c["r17_build"](dist)
    (dist/"index.html").write_text(html)
    assert audit(report)["ok"]
    (root/"a.png").write_bytes(b"changed")
    assert not audit(report,True)["ok"]
`);
});
