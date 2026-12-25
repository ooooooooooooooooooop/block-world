import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {createThirdPersonRig} from '../src/camera-rig.mjs';
import {computeCascadeShadowBias, createCascadedShadows} from '../src/cascaded-shadows.mjs';
import {createG4ContactShadows} from '../src/g4-contact-shadows.mjs';
import {createShadowBasis, setCelestialDirection} from '../src/city-lighting.mjs';

const pose = {x:0, y:0, z:0, yaw:0, pitch:0, orbitMeters:4, dt:0};
function fixture(aspect, near=.1) {
  const camera = new THREE.PerspectiveCamera(65, aspect, near, 6000);
  return {camera, rig:createThirdPersonRig(camera)};
}
function corner(camera) {
  camera.updateMatrixWorld();
  return new THREE.Vector3(1, 1, -1).unproject(camera);
}
function sliver(point) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(.012,.012,.003), new THREE.MeshBasicMaterial());
  mesh.position.copy(point);
  mesh.name = 'thin-eave';
  mesh.updateMatrixWorld();
  return mesh;
}

for (const aspect of [16/9, 9/16]) {
  test('0/16/49 ms corner-only crossing and recovery, aspect ' + aspect, () => {
    const {camera,rig} = fixture(aspect);
    rig.update(pose);
    const a = corner(camera);
    const turn = {...pose,yaw:Math.PI/2,dt:.016};
    rig.update(turn);
    const mesh = sliver(a.lerp(corner(camera),.5));
    const occluders = [mesh];
    rig.reset();
    assert.equal(rig.update({...pose,occluders}).blocked,false);
    const hit = rig.update({...turn,occluders});
    assert.equal(hit.frameSweepHits,1);
    assert.equal(hit.obstruction,mesh.name);
    assert.ok(hit.solvedDistance < hit.idealDistance);
    mesh.position.y += 5;
    mesh.updateMatrixWorld();
    const clear = rig.update({...turn,dt:.033,occluders});
    assert.equal(clear.blocked,false);
    assert.ok(clear.solvedDistance > hit.solvedDistance && clear.solvedDistance < clear.idealDistance);
    const late = rig.update({...turn,dt:60,occluders});
    assert.equal(late.solvedDistance,late.idealDistance);
    assert.ok([...camera.position,...camera.quaternion].every(Number.isFinite));
    mesh.position.y -= 5;
    mesh.updateMatrixWorld();
    for (const mode of ['transparent','portal','reset']) {
      mesh.material.transparent = mode === 'transparent';
      rig.reset();
      rig.update({...pose,occluders});
      if (mode === 'reset') rig.reset();
      const result = rig.update({...turn,occluders,portalTransition:mode === 'portal'});
      assert.equal(result.solvedDistance,result.idealDistance,mode);
    }
  });
}

test('final projected corner outside old 22 cm danger margin catches a thin lip', () => {
  const {camera,rig} = fixture(2,.4);
  rig.update(pose);
  const mesh = sliver(corner(camera).lerp(camera.position,.12));
  rig.reset();
  const result = rig.update({...pose,occluders:[mesh]});
  assert.equal(result.finalCornerHits,1);
  assert.ok(result.nearClipProtected && result.blocked);
});

test('fixed sun: independently disable cascade and contact layers and bound all bias levels', t => {
  const {camera} = fixture(16/9);
  const scene = new THREE.Scene(), sun = new THREE.DirectionalLight();
  scene.add(sun,sun.target);
  const csm = createCascadedShadows(scene,sun);
  const contact = createG4ContactShadows({addPass:()=>()=>{}},{quality:'high',enabled:true,sunElevationDeg:32});
  t.after(()=>{contact.dispose(); csm.release();});
  csm.setQuality('high');
  const direction = setCelestialDirection(113,32);
  for (const [cascadeOn,contactOn] of [[true,true],[false,true],[true,false]]) {
    csm.setMode(cascadeOn?'full':'off');
    csm.stageNear(camera,createShadowBasis(direction),0,0);
    contact.setConfig({enabled:contactOn});
    assert.equal(contact.evidence().active,contactOn);
    assert.ok([sun,...csm.farLights].every(light=>light.castShadow===cascadeOn));
  }
  for (const [i,lo,hi,min,max] of [[0,.14,.44,.00048,.002],[1,.24,.84,.00072,.0029],[2,.36,1.42,.00094,.0039]]) {
    for (const [extent,size] of [[16,16384],[80,2048],[900,256]]) {
      const {normalBias,bias} = computeCascadeShadowBias(extent,size,direction.y,i===0,i);
      assert.ok(normalBias>=lo && normalBias<=hi && -bias>=min && -bias<=max);
    }
  }
});

function python(code) {
  const result = spawnSync('python', ['-B', '-c', `
import json, math, sys, time
from contextlib import ExitStack
from unittest.mock import Mock, patch
sys.path.insert(0, 'scripts')
from gates import r17 as gate
` + code], { encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('endpoint_recovery waits for arrival with replan recovery and reports terminal state on failure', () => python(`
before = dict(remainingMeters=4.0, directMeters=6.5, arrived=False, phase='walking', autoWalk=True, blocked=None, routeVersion=7)
pos = dict(x=10.0, z=20.0, blocked=False)
snapshot = dict(x=10.0, y=3.5, z=20.0, yaw=0.5, autoWalk=True, arrived=False, remainingMeters=4.2,
                directMeters=6.1, phase='walking', blocked=None, routeVersion=7, targetId='wuyi-tea',
                button=dict(disabled=False, text='暂停前行'))

def run(p):
    press = Mock()
    with ExitStack() as stack:
        for cm in (patch.object(gate, '_ready'), patch.object(gate, '_plan'), patch.object(gate, '_wait_for')):
            stack.enter_context(cm)
        stack.enter_context(patch.object(gate, '_press', press))
        try:
            return gate.probe_endpoint_recovery(dict(_r16_session=dict(desktop_page=p, base_url='http://local/'))), press, None
        except Exception as exc:
            return None, press, exc

# Blocked once -> press the product's own replan button -> arrive beyond the old hard 45s limit.
p = Mock()
p.wait_for_function.side_effect = [
    Mock(json_value=Mock(return_value=dict(arrived=False, routeVersion=7))),
    True,
    Mock(json_value=Mock(return_value=dict(arrived=True, routeVersion=8))),
]
p.evaluate.side_effect = [before, pos, pos]
got, press, err = run(p)
assert err is None, err
assert got['passed'] is True, got
assert [c.args[1] for c in press.call_args_list] == [
    '#auto-walk', '#auto-walk:visible:enabled', '#phone-toggle',
    '[data-phone-app="settings"]', '#smartphone-shell button:has-text("安全脱困")'], press.call_args_list
waits = p.wait_for_function.call_args_list
assert len(waits) == 3 and 45000 < waits[0].kwargs['timeout'] <= 120000, waits[0].kwargs
assert waits[1].kwargs['arg'] == 7, waits[1].kwargs

# A real timeout reports the terminal travel/player snapshot instead of a bare Playwright timeout.
p = Mock()
p.wait_for_function.side_effect = TimeoutError('Page.wait_for_function: Timeout 120000ms exceeded.')
p.evaluate.side_effect = [before, snapshot]
_, press, err = run(p)
msg = str(err)
assert type(err) is TimeoutError, type(err)
for key in ("'x': 10.0", "'z': 20.0", "'remainingMeters': 4.2", "'directMeters': 6.1", "'phase': 'walking'",
            "'autoWalk': True", "'blocked': None", "'routeVersion': 7", "'arrived': False"):
    assert key in msg, (key, msg)

# Three blocked windows exhaust the bounded replan loop and still explain the terminal state.
p = Mock()
p.wait_for_function.side_effect = [
    Mock(json_value=Mock(return_value=dict(arrived=False, routeVersion=0))), True,
    Mock(json_value=Mock(return_value=dict(arrived=False, routeVersion=1))), True,
    Mock(json_value=Mock(return_value=dict(arrived=False, routeVersion=2))),
]
p.evaluate.side_effect = [before, snapshot]
_, press, err = run(p)
msg = str(err)
assert type(err) is RuntimeError and 'still blocked' in msg, msg
assert "'routeVersion': 7" in msg and "'phase': 'walking'" in msg and "'remainingMeters': 4.2" in msg, msg
assert [c.args[1] for c in press.call_args_list].count('#auto-walk:visible:enabled') == 2, press.call_args_list
`));

test('camera_clearance mobile sweeps in fine touch steps and keeps observer counts and camera params on failure', () => python(`
class Touch:
    def __init__(self, state=None):
        self.state = state
        self.events = []
        self.start = None
    def send(self, method, payload):
        kind = payload['type']
        pts = payload.get('touchPoints', [])
        self.events.append((kind, pts))
        if kind == 'touchStart' and pts:
            self.start = pts[0]['x']
        elif kind == 'touchMove' and pts and self.state is not None and self.start is not None:
            dx = pts[0]['x'] - self.start
            if dx >= 200:
                self.state['chord_dx'] = dx
                if self.state.get('arm_hit'):
                    self.state['hit'] = dict(fake_hit='sweep')

class Page:
    def __init__(self, state):
        self.state = state
    def wait_for_timeout(self, ms):
        pass
    def locator(self, selector):
        m = Mock()
        m.bounding_box.return_value = dict(x=44.0, y=668.0, width=40.0, height=120.0)
        return m
    def evaluate(self, script, *args):
        return self.state['pose'](script, *args)

class Observer:
    def __init__(self, state):
        self.state = state
    def evaluate(self, script):
        s = self.state
        if script == 'o=>Boolean(o.hit)': return bool(s.get('hit'))
        if script == 'o=>o.hit': return s.get('hit')
        if script == 'o=>o.clear': return s.get('clear')
        if script == 'o=>{o.captured=true}': s['captured'] = True; return None
        if 'frames:o.frames' in script: return dict(s.get('diag', {}))
        raise AssertionError(script)

class Evidence:
    def __init__(self):
        self.calls = []
    def begin(self, target, frame):
        self.calls.append(('begin', target, frame['fake_hit']))
    def finish(self, frame):
        self.calls.append(('finish', frame['fake_hit']))

# One drag gesture becomes fine touchMove steps with bounded per-step yaw increments.
p = Mock()
touch = Touch()
gate._touch_drag(p, touch, 109, 397, 239, 397, steps=8, dt=20)
assert [k for k, _ in touch.events] == ['touchStart'] + ['touchMove'] * 8 + ['touchEnd'], touch.events
xs = [pts[0]['x'] for k, pts in touch.events if k == 'touchMove']
steps = [b - a for a, b in zip([109] + xs[:-1], xs)]
assert max(steps) <= 16.25 + 1e-9 and abs(sum(steps) - 130) < 1e-9, steps
assert max(steps) * 0.004 <= 0.065 + 1e-9 and abs(sum(steps) * 0.004 - 0.52) < 1e-9
assert touch.events[-1][1] == []

# The fine ring sweep stays on bare canvas and stops as soon as the observer latches a hit.
state = dict(hit=None)
touch = Touch(state)
def ring_check(script):
    if script == 'o=>Boolean(o.hit)' and sum(1 for k, _ in touch.events if k == 'touchStart') >= 3:
        state['hit'] = dict(fake_hit='ring')
    return script == 'o=>Boolean(o.hit)' and bool(state.get('hit'))
obs = Observer(state); obs.evaluate = lambda script: ring_check(script) if script == 'o=>Boolean(o.hit)' else Observer.evaluate(obs, script)
gate._touch_ring_sweep(Page(state), touch, obs, 390, 844, time.monotonic() + 30)
starts = [pts[0]['x'] for k, pts in touch.events if k == 'touchStart']
moves = [pts[0]['x'] for k, pts in touch.events if k == 'touchMove']
assert len(starts) == 3 and len(moves) == 24, (starts, len(moves))
assert all(0 < x < 390 for x in starts + moves), (starts, moves)
assert max(b - a for a, b in zip(moves, moves[1:]) if b > a) <= 16.25 + 1e-9

# With the short mobile arm pitched to the unblocked orbit ring, one touch swing's corner chord is
# centred on the trunk (both endpoints unblocked) and crosses it in a single rendered frame.
tree, foot = gate._CAMERA_TREE, gate._CAMERA_TREE_FOOT
ux, uz = tree[0] - foot[0], tree[1] - foot[1]
length = math.hypot(ux, uz)
gx, gz = tree[0] - ux / length * 3.30, tree[1] - uz / length * 3.30
orbit, rho = 3.9235, 3.30
r_c = rho / 0.90
cam_r = r_c + 0.0985
pitch0 = math.acos(cam_r / orbit)
assert abs(orbit * math.cos(pitch0) - 0.0985 - r_c) < 1e-9
vx, vz = tree[0] - gx, tree[1] - gz
psi_p = math.atan2(-vx, vz)
swing = 2 * math.acos(0.90)
psi_a = psi_p - swing / 2
assert abs(r_c * math.cos(swing / 2) - rho) < 1e-9
def pose(script, *args):
    if 'rig:r?' in script:
        return dict(x=gx, y=62.0, z=gz, yaw=psi_a, pitch=pitch0, cameraFov=65, cam=[gx - math.sin(psi_a) * cam_r, 62.5, gz + math.cos(psi_a) * cam_r],
                    rig=dict(orbitMeters=orbit, idealDistance=3.82, solvedDistance=3.82, blocked=False,
                             frameSweepHits=0, finalCornerHits=0, nearPlaneSweepHits=0, obstruction=None, candidateMeshes=54))
    raise AssertionError(script)
state = dict(hit=None, arm_hit=True)
touch = Touch(state)
page = Page(state); state['pose'] = pose
gate._touch_chord_sweeps(page, touch, Observer(state), 390, 844, tree, time.monotonic() + 30)
assert state['hit'] == dict(fake_hit='sweep') and state.get('chord_dx') == 226, (state, touch.events)
assert [k for k, _ in touch.events] == ['touchStart', 'touchMove', 'touchEnd'], touch.events
assert touch.events[1][1][0]['x'] - touch.events[0][1][0]['x'] == 226
assert 0 < touch.events[0][1][0]['x'] and touch.events[1][1][0]['x'] < 390

# The chord swing waits for the pull-in spring to return to idealDistance before taking the frame.
seq = [dict(blocked=True, solvedDistance=2.4, idealDistance=3.82), dict(blocked=False, solvedDistance=3.4, idealDistance=3.82),
       dict(blocked=False, solvedDistance=3.82, idealDistance=3.82)]
def pose_settle(script, *args):
    rig = seq.pop(0) if len(seq) > 1 else seq[0]
    return dict(x=gx, y=62.0, z=gz, yaw=psi_a, pitch=pitch0, cameraFov=65, cam=None, rig=dict(orbitMeters=orbit, **rig))
settle_page = Page(dict(pose=pose_settle))
assert gate._touch_wait_settle(settle_page) is True and len(seq) == 1, seq
seq = [dict(blocked=True, solvedDistance=2.4, idealDistance=3.82)]
settle_page = Page(dict(pose=lambda script, *args: dict(x=gx, y=62.0, z=gz, yaw=psi_a, pitch=pitch0, cameraFov=65, cam=None, rig=dict(orbitMeters=orbit, **seq[0]))))
assert gate._touch_wait_settle(settle_page, timeout_s=0.01) is False

# Mobile orchestration: approach the tree (3.30 m), sweep, begin evidence at the hit, finish on recovery.
state = dict(hit=None, clear=dict(fake_hit='clear'))
obs, touch, page, e = Observer(state), Touch(state), Page(state), Evidence()
goals = []
def walk(p, t, goal, width, height, **kw):
    goals.append(goal); return True
def chord(p, t, o, width, height, t_tree, deadline, **kw):
    state['hit'] = dict(fake_hit='sweep')
with patch.object(gate, '_wait_for_walk_arrival'), patch.object(gate, '_touch_walk_to', walk), \\
     patch.object(gate, '_touch_ring_sweep'), patch.object(gate, '_touch_chord_sweeps', chord):
    gate._camera_mobile(e, page, touch, obs, 'wuyi-tea', 390, 844)
assert abs(math.hypot(goals[0][0] - tree[0], goals[0][1] - tree[1]) - 3.30) < 1e-6, goals
assert state.get('captured') is True
assert e.calls == [('begin', 'wuyi-tea', 'sweep'), ('finish', 'clear')], e.calls

# Failure path keeps observer frames/blocked/sweeps/last and the camera/rig parameters.
state = dict(hit=None, diag=dict(frames=42, blocked=3, sweeps=0, captured=False,
             last=dict(candidateMeshes=54, solvedDistance=3.817, idealDistance=3.817, yaw=-1.95, pitch=0.317,
                       frameSweepHits=0, finalCornerHits=0, obstruction=None, blocked=False)))
def pose_fail(script, *args):
    if 'rig:r?' in script:
        return dict(x=-2792.8, y=62.1, z=-19.5, yaw=-1.95, pitch=0.317, cameraFov=65, cam=[-2789.3, 63.1, -20.9],
                    rig=dict(orbitMeters=3.9235, idealDistance=3.817, solvedDistance=3.817, blocked=False,
                             frameSweepHits=0, finalCornerHits=0, nearPlaneSweepHits=0, obstruction=None, candidateMeshes=54))
    raise AssertionError(script)
page = Page(state); state['pose'] = pose_fail
try:
    gate._camera_failure(page, Observer(state), 'no clear near-plane sweep on approach')
except TimeoutError as exc:
    msg = str(exc)
else:
    raise AssertionError('camera failure did not raise')
diag = json.loads(msg.split(': ', 1)[1])
assert diag['observer']['frames'] == 42 and diag['observer']['blocked'] == 3 and diag['observer']['sweeps'] == 0
assert diag['observer']['last']['candidateMeshes'] == 54 and diag['observer']['last']['pitch'] == 0.317
assert diag['camera']['rig']['orbitMeters'] == 3.9235 and diag['camera']['pitch'] == 0.317
assert diag['camera']['cam'] == [-2789.3, 63.1, -20.9]
for key in ('frames', 'blocked', 'sweeps', 'last', 'orbitMeters', 'pitch', 'yaw'):
    assert key in msg, key
`));

test('r17 camera probe routes touch devices through stepwise sweeps and keeps observer diagnostics', () => {
  const src = readFileSync(new URL('../scripts/gates/r17.py', import.meta.url), 'utf8');
  assert.match(src, /hit:null, clear:null, captured:false, frames:0, blocked:0, sweeps:0, last:null/);
  assert.match(src, /Math\.abs\(frame\.distance-frame\.desiredDistance\)<1e-6\)o\.clear=frame/);
  assert.match(src, /if touch is not None:\s*\n\s*_camera_mobile\(e, p, touch, observer, scene, width, height\)/);
  assert.match(src, /_touch_ring_sweep\(/);
  assert.match(src, /_touch_chord_sweeps\(/);
  assert.match(src, /_touch_wait_settle\(/);
  assert.match(src, /_camera_failure\(p, observer, "no clear near-plane sweep on approach"\)/);
  assert.match(src, /_camera_failure\(p, observer, "camera failed to recover"\)/);
  assert.doesNotMatch(src, /raise TimeoutError\("no clear near-plane sweep on approach"\)/);
  assert.doesNotMatch(src, /raise TimeoutError\("camera failed to recover"\)/);
});
