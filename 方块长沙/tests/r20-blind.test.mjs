import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const fixture = String.raw`
import hashlib, json, os, sys, tempfile
from pathlib import Path
from PIL import Image
sys.path.insert(0, "scripts/lib")
from r20_blind import PROVIDERS, seal, validate_receipt

def digest(data):
    return hashlib.sha256(data).hexdigest()

tmp = tempfile.TemporaryDirectory()
base = Path(tmp.name)
identity = dict(batch="b1", version="r20", commit="a"*40,
                build_sha256="b"*64, release_sha256="c"*64)
roots, tickets, docs, originals, reviews = {}, {}, {}, {}, {}
for index, family in enumerate(PROVIDERS):
    root = roots[family] = base / family
    root.mkdir()
    checks, devices = {}, {}
    for n, (name, method) in enumerate([("desktop", "mouse"), ("mobile", "touch")]):
        path = root / (name + ".png")
        Image.new("RGB", (12, 8), (index, n, 99)).save(path)
        shot = dict(path=path.name, size=[12, 8], sha256=digest(path.read_bytes()))
        checks[name] = dict(before=identity.copy(), after=identity.copy())
        devices[name] = dict(input=method, mode="emulated", viewport=[800, 600],
                             action="walk", observation="moved", reproduction="none",
                             screenshots=[shot], **checks[name])
    tickets[family] = dict(provider=family, model=["gpt-6", "gemini-4", "kimi-k2"][index],
                           session="s"+str(index), code="c"+str(index), level="medium",
                           started_at="2026-12-24T01:00:00Z", ended_at="2026-12-24T01:05:00Z",
                           prompt_sha256=digest(family.encode()), identity=identity, checks=checks)
    docs[family] = dict(total=80 if index == 0 else 100, devices=devices,
                        dispatch=json.loads(json.dumps(tickets[family])))

def collect():
    for family, doc in docs.items():
        raw = originals[family] = json.dumps(doc).encode()
        reviews[family] = dict(sha256=digest(raw), authentic=True, independent=True, matched=True)

def check(status):
    result = seal(identity, tickets, originals, roots, reviews)
    assert result["status"] == status, result.get("reason", result["status"])
    if status == "INCOMPLETE":
        assert "results" not in result
    return result

collect()
doc = docs["Codex"]
desktop = doc["devices"]["desktop"]
shot = desktop["screenshots"][0]
path = roots["Codex"] / shot["path"]
`;

function scenario(name, body) {
  test(name, () => {
    const run = spawnSync('python', ['-B', '-'], { input: fixture + body, encoding: 'utf8' });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
  });
}

scenario('individual totals decide, device scores are preserved', `
desktop["score"] = 17
collect()
assert check("PASS")["results"]["Codex"]["devices"]["desktop"]["score"] == 17
doc["total"] = 79.99
collect()
check("FAIL")
del doc["total"]
collect()
check("INCOMPLETE")
`);

scenario('Kimi accepts namespaced and bare aliases but rejects competing families', `
def set_model(model):
    tickets["Kimi"]["model"] = docs["Kimi"]["dispatch"]["model"] = model
    collect()

for model in ["kimi/k3.2-flash", "k3.2-flash", "k3.1-pro", "K2.5", "vendor/Moonshot-v1",
              "KIMI/experimental", "vendor/Kimi-latest"]:
    set_model(model)
    check("PASS")
for model in ["gpt-6.3-astra", "gemini-4-hydrogen", "claude-opus", "kimi/GPT-6.3-astra",
              "kimi/gemini-4-hydrogen", "kimi/claude-opus", "kimi/codex", "kimi/"]:
    set_model(model)
    assert check("INCOMPLETE")["reason"] == "model family", model
`);

scenario('strict JSON including nested duplicates and nonfinite numbers', `
raw = originals["Codex"]
for value in [b"true", b"false", b"NaN", b"Infinity", b"-Infinity", b"1e999", b"-1", b"101",
              b'80, "total": 100', b'"80"', b"79.99999999999999999"]:
    originals["Codex"] = raw.replace(b'"total": 80', b'"total": '+value)
    reviews["Codex"]["sha256"] = digest(originals["Codex"])
    check("INCOMPLETE")
desktop["score"] = True
collect()
check("INCOMPLETE")
`);

scenario('missing device or family never releases scores', `
del doc["devices"]["mobile"]
collect()
check("INCOMPLETE")
del originals["Codex"]
check("INCOMPLETE")
`);

scenario('wrong source, reused credentials and forged dispatch', `
for key, value in [("provider", "Gemini"), ("model", "gemini-4"), ("session", "s1"), ("code", "c1")]:
    old = tickets["Codex"][key]
    tickets["Codex"][key] = doc["dispatch"][key] = value
    collect()
    check("INCOMPLETE")
    tickets["Codex"][key] = doc["dispatch"][key] = old
doc["dispatch"]["model"] = "forged"
collect()
check("INCOMPLETE")
`);

scenario('wrong batch, stale build and mid-session switch', `
for key in ["batch", "version", "commit", "release_sha256", "build_sha256"]:
    for phase in ["before", "after"]:
        desktop[phase][key] = "wrong"
        doc["dispatch"]["checks"]["desktop"][phase][key] = "wrong"
        collect()
        check("INCOMPLETE")
        desktop[phase][key] = doc["dispatch"]["checks"]["desktop"][phase][key] = identity[key]
`);

scenario('shared image requires explicit human checks from both sources', `
other = roots["Gemini"] / path.name
other.write_bytes(path.read_bytes())
docs["Gemini"]["devices"]["desktop"]["screenshots"] = [shot]
collect()
assert check("INCOMPLETE")["warnings"][0]["duplicate_sha256"] == shot["sha256"]
for family in ["Gemini", "Codex"]:
    reviews[family]["confirmed_duplicates"] = [shot["sha256"]]
check("PASS")
`);

scenario('reject traversal, links, invalid image and altered evidence', `
for name in ["../Codex/desktop.png", str(path), "desktop.png:stream"]:
    shot["path"] = name
    collect()
    check("INCOMPLETE")
link = path.with_name("alias.png")
try:
    link.symlink_to(path)
except OSError:
    os.link(path, link)
shot["path"] = link.name
collect()
check("INCOMPLETE")
link.unlink()
shot["path"] = path.name
collect()
path.write_bytes((path.parent / "mobile.png").read_bytes())
check("INCOMPLETE")
for data in [b"", b"fake"]:
    path.write_bytes(data)
    shot["sha256"] = digest(data)
    collect()
    check("INCOMPLETE")
`);

scenario('review is external and bound to the original bytes', `
reviews["Kimi"]["matched"] = False
check("INCOMPLETE")
collect()
originals["Kimi"] += b" "
check("INCOMPLETE")
`);
