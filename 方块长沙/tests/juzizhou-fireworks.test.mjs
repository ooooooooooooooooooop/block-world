import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  FIREWORKS_SCHEDULE,
  FIREWORKS_QUALITY_PRESETS,
  JUZIZHOU_LAUNCH_ESTIMATE,
  MAX_PENDING_EVENTS,
  METAL_SALT_PALETTES,
  SHELL_TYPES,
  createJuzizhouFireworks,
  createShowSequence,
  localize,
  resolveFireworksWindow,
} from '../src/juzizhou-fireworks.mjs';
import { QUALITY_TIERS } from '../src/quality-governor.mjs';

test('provenance, anchor coordinates, and redlines are strictly honored', () => {
  assert.equal(JUZIZHOU_LAUNCH_ESTIMATE.anchor.osmNode, 'node/4393297493');
  assert.equal(JUZIZHOU_LAUNCH_ESTIMATE.anchor.x, -4446.420);
  assert.equal(JUZIZHOU_LAUNCH_ESTIMATE.anchor.z, 3500.610);
  assert.equal(JUZIZHOU_LAUNCH_ESTIMATE.provenance, 'estimated');
  assert.equal(JUZIZHOU_LAUNCH_ESTIMATE.sourceUrl, null);
  assert.match(JUZIZHOU_LAUNCH_ESTIMATE.note, /实际燃放点未测绘/);

  assert.ok(Array.isArray(FIREWORKS_SCHEDULE) && FIREWORKS_SCHEDULE.length >= 1);
  const satRule = FIREWORKS_SCHEDULE.find(r => r.id === 'weekly-saturday-evening');
  assert.ok(satRule);
  assert.equal(satRule.provenance, 'authored-local');
  assert.equal(satRule.sourceUrl, null);
  assert.equal(satRule.note, '待核实长沙橘子洲官方燃放公告');

  for (const rule of FIREWORKS_SCHEDULE) {
    assert.ok(['measured', 'sourced', 'authored-local', 'estimated'].includes(rule.provenance));
    assert.ok(rule.sourceUrl === null || typeof rule.sourceUrl === 'string');
    assert.ok(typeof rule.note === 'string' && rule.note.length > 0);
  }

  assert.ok(Object.keys(SHELL_TYPES).length >= 8);
  assert.ok(Object.keys(METAL_SALT_PALETTES).length >= 6);

  const src = readFileSync(new URL('../src/juzizhou-fireworks.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /requestAnimationFrame|PointLight|setInterval|setTimeout/);
  assert.doesNotMatch(src, /漫游|旅游|游客|出门逛长沙|自由游玩体验/);
});

test('resolveFireworksWindow handles phases, weather, overrides, and invalid inputs', () => {
  // 2026-12-19 is a Saturday in Changsha (UTC+8)
  const pre = resolveFireworksWindow(new Date('2026-12-19T20:27:00+08:00'));
  assert.equal(pre.active, false);
  assert.equal(pre.phase, 'pre');
  assert.equal(pre.visibilityFactor, 1);

  const show = resolveFireworksWindow(new Date('2026-12-19T20:35:00+08:00'));
  assert.equal(show.active, true);
  assert.equal(show.phase, 'show');
  assert.equal(show.visibilityFactor, 1);

  const finale = resolveFireworksWindow(new Date('2026-12-19T20:49:00+08:00'));
  assert.equal(finale.active, true);
  assert.equal(finale.phase, 'finale');

  const post = resolveFireworksWindow(new Date('2026-12-19T20:52:00+08:00'));
  assert.equal(post.active, false);
  assert.equal(post.phase, 'post');

  const rain = resolveFireworksWindow(new Date('2026-12-19T20:35:00+08:00'), { weather: 'rain' });
  assert.equal(rain.active, false);
  assert.equal(rain.visibilityFactor, 0);
  assert.equal(rain.cancelledReason, 'weather-rain');

  const mist = resolveFireworksWindow(new Date('2026-12-19T20:35:00+08:00'), { weather: 'mist' });
  assert.equal(mist.active, true);
  assert.ok(mist.visibilityFactor > 0 && mist.visibilityFactor < 1);

  const weekday = resolveFireworksWindow(new Date('2026-12-17T20:35:00+08:00'));
  assert.equal(weekday.active, false);
  assert.equal(weekday.cancelledReason, 'off-schedule');

  const overrideShow = resolveFireworksWindow(new Date('2026-12-17T21:05:00+08:00'), {
    overrides: [{ id: 'special', date: '2026-12-17', startMinute: 21 * 60, durationS: 600 }],
  });
  assert.equal(overrideShow.active, true);
  assert.equal(overrideShow.phase, 'show');

  const overrideCancel = resolveFireworksWindow(new Date('2026-12-19T20:35:00+08:00'), {
    overrides: [{ date: '2026-12-19', cancelled: true, reason: 'official-notice' }],
  });
  assert.equal(overrideCancel.active, false);
  assert.equal(overrideCancel.cancelledReason, 'official-notice');

  // Defensive against null / NaN / non-object
  assert.equal(resolveFireworksWindow(null, null).active, false);
  assert.equal(resolveFireworksWindow(Number.NaN, 'bad').cancelledReason, 'invalid-date');
  assert.equal(resolveFireworksWindow(new Date('invalid')).cancelledReason, 'invalid-date');
});

test('createShowSequence is deterministic by seed and covers all four acts', () => {
  const a = createShowSequence({ seed: 'changsha-2026', durationS: 300 });
  const b = createShowSequence({ seed: 'changsha-2026', durationS: 300 });
  const c = createShowSequence({ seed: 'changsha-other', durationS: 300 });

  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(a.length > 50);

  const acts = new Set(a.map(e => e.act));
  assert.deepEqual([...acts].sort(), ['buildup', 'climax', 'finale', 'opening']);

  for (let i = 1; i < a.length; i++) {
    assert.ok(a[i].timeS >= a[i - 1].timeS);
  }

  // Defensive against null / NaN
  const fallback = createShowSequence(null);
  assert.ok(Array.isArray(fallback) && fallback.length > 0);
  const nanDuration = createShowSequence({ seed: Number.NaN, durationS: Number.NaN });
  assert.ok(Array.isArray(nanDuration) && nanDuration.length > 0);
});

test('localize returns bilingual labels and handles unknown inputs safely', () => {
  assert.equal(localize('title', 'zh-CN'), '橘子洲夜空焰火');
  assert.equal(localize('title', 'en'), 'Orange Isle Night Sky Fireworks');
  assert.equal(localize('shell.willow', 'zh-CN'), '垂柳弹');
  assert.equal(localize('shell.saturn_ring', 'en'), 'Saturn Ring');
  assert.equal(localize('missing.key', 'en'), 'missing.key');
  assert.equal(localize(null, null), '');
});

test('createJuzizhouFireworks simulates physics, events, reflections, quality, and idempotent dispose', () => {
  let canvasCalls = 0;
  const mockCreateCanvas = (w, h) => {
    canvasCalls++;
    return {
      width: w,
      height: h,
      getContext: () => ({
        createImageData: (cw, ch) => ({ data: new Uint8ClampedArray(cw * ch * 4) }),
        putImageData: () => {},
      }),
    };
  };

  const fw = createJuzizhouFireworks({
    quality: 'high',
    reducedMotion: false,
    createCanvas: mockCreateCanvas,
    viewerHint: { x: -4446.42, y: 31.4, z: 3500.61 },
  });

  assert.equal(canvasCalls, 1);
  assert.ok(fw.root instanceof THREE.Group);

  const startMs = new Date('2026-12-19T20:30:00+08:00').getTime();
  const eventsCollected = [];
  let maxFlash = 0;
  let sawReflection = false;

  // Step 12 seconds of show simulation at 20Hz
  for (let i = 0; i < 240; i++) {
    const dt = 0.05;
    fw.update(dt, {
      date: new Date(startMs + i * 50),
      weather: 'clear',
      cameraPosition: { x: -4446.42, y: 31.4, z: 3500.61 },
      wind: { x: 3.0, y: 0, z: 1.2 },
    });
    const flash = fw.getSkyFlash();
    if (flash.intensity > maxFlash) maxFlash = flash.intensity;
    const refl = fw.getReflectionHints();
    if (refl.bursts.length > 0) {
      sawReflection = true;
      const b0 = refl.bursts[0];
      assert.ok(Math.abs((b0.position.y + b0.mirrorPosition.y) / 2 - refl.waterLevelY) < 1e-6);
    }
    eventsCollected.push(...fw.drainEvents());
  }

  assert.ok(maxFlash > 0.1, 'sky flash should illuminate during bursts');
  assert.ok(sawReflection, 'reflection hints should report recent bursts');
  assert.ok(eventsCollected.some(e => e.type === 'boom'), 'should emit boom events');
  for (const ev of eventsCollected) {
    assert.ok(['boom', 'crackle', 'whistle'].includes(ev.type));
    assert.ok(Number.isFinite(ev.delayS) && ev.delayS > 0);
    assert.ok(Number.isFinite(ev.gain) && ev.gain > 0 && ev.gain <= 1);
  }
  // Draining again immediately yields empty array
  assert.deepEqual(fw.drainEvents(), []);

  // Quality tiers enforcement
  for (const tier of QUALITY_TIERS) {
    fw.setQuality(tier);
  }
  fw.setQuality('low');
  const starMesh = fw.root.getObjectByName('juzizhou-fireworks-stars');
  const smokeMesh = fw.root.getObjectByName('juzizhou-fireworks-smoke');
  assert.ok(starMesh.count <= FIREWORKS_QUALITY_PRESETS.low.maxStars);
  assert.ok(smokeMesh.count <= FIREWORKS_QUALITY_PRESETS.low.maxSmokePuffs);

  // Reduced motion + defensive null/NaN updates
  fw.setReducedMotion(true);
  fw.setQuality('invalid-tier');
  fw.update(Number.NaN, null);
  fw.update(-1, { date: 'bad-date', cameraPosition: null, wind: { x: Number.NaN } });

  // Track GPU resource disposal (InstancedMesh + geometry + material + texture = 7)
  let disposedMeshes = 0;
  let disposedResources = 0;
  for (const child of fw.root.children) {
    const origMeshDispose = child.dispose.bind(child);
    child.dispose = () => { disposedMeshes++; origMeshDispose(); };
    const origGeoDispose = child.geometry.dispose.bind(child.geometry);
    child.geometry.dispose = () => { disposedResources++; origGeoDispose(); };
    const origMatDispose = child.material.dispose.bind(child.material);
    child.material.dispose = () => { disposedResources++; origMatDispose(); };
    if (child.material.uniforms?.uMap?.value) {
      const tex = child.material.uniforms.uMap.value;
      const origTexDispose = tex.dispose.bind(tex);
      tex.dispose = () => { disposedResources++; origTexDispose(); };
    }
  }

  fw.dispose();
  assert.equal(disposedMeshes, 2);
  assert.equal(disposedResources, 5);
  assert.equal(fw.getSkyFlash().intensity, 0);
  assert.equal(fw.getReflectionHints().bursts.length, 0);
  assert.deepEqual(fw.drainEvents(), []);
  assert.equal(starMesh.count, 0);
  assert.equal(smokeMesh.count, 0);
  assert.equal(fw.root.children.length, 0);
  // Idempotent second dispose
  fw.dispose();
  assert.equal(disposedMeshes, 2);
  assert.equal(disposedResources, 5);
  // Post-dispose update is a safe no-op
  fw.update(0.1, { date: new Date(startMs + 20000) });
  assert.equal(fw.getSkyFlash().intensity, 0);
});

test('billboard and velocity-stretched star shader preserves right-handed front-face winding (cross.z > 0)', () => {
  const fw = createJuzizhouFireworks({ quality: 'high' });
  const starMesh = fw.root.getObjectByName('juzizhou-fireworks-stars');
  const smokeMesh = fw.root.getObjectByName('juzizhou-fireworks-smoke');

  assert.equal(starMesh.material.side, THREE.FrontSide);
  assert.equal(smokeMesh.material.side, THREE.FrontSide);

  const starVS = starMesh.material.vertexShader;
  assert.match(starVS, /vec2\s+right\s*=\s*vec2\(\s*dir\.y\s*,\s*-dir\.x\s*\)\s*;/);
  assert.doesNotMatch(starVS, /vec2\(\s*-dir\.y\s*,\s*dir\.x\s*\)/);
  assert.match(starVS, /localOffset\s*=\s*right\s*\*\s*\(position\.x\s*\*\s*instanceSize\)\s*\+\s*dir\s*\*\s*\(position\.y\s*\*\s*stretch\)/);

  // Verify shader 2D basis cross(right, up).z > 0 and PlaneGeometry triangle winding across all velocity directions
  const sampleVels = [
    [0, 0],
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
    [12, 35],
    [-24, 18],
    [-9, -27],
    [16, -4],
  ];
  const planePos = starMesh.geometry.getAttribute('position');
  const planeIdx = starMesh.geometry.getIndex();
  const v0 = new THREE.Vector3().fromBufferAttribute(planePos, planeIdx.getX(0));
  const v1 = new THREE.Vector3().fromBufferAttribute(planePos, planeIdx.getX(1));
  const v2 = new THREE.Vector3().fromBufferAttribute(planePos, planeIdx.getX(2));

  for (const [vx, vy] of sampleVels) {
    const speed2d = Math.hypot(vx, vy);
    const dirX = speed2d > 0.001 ? vx / speed2d : 0;
    const dirY = speed2d > 0.001 ? vy / speed2d : 1;
    const rightX = dirY;
    const rightY = -dirX;

    // Cross product z of (right, dir) must be strictly positive (+1) so front faces +Z camera
    const basisCrossZ = rightX * dirY - rightY * dirX;
    assert.ok(basisCrossZ > 0.999, `expected cross(right, up).z > 0, got ${basisCrossZ} for vel=(${vx},${vy})`);

    const size = 2.5;
    const stretch = size * (1 + Math.min(speed2d * 0.045 * 1.5, 14));
    const transform = (v) => new THREE.Vector3(
      rightX * (v.x * size) + dirX * (v.y * stretch),
      rightY * (v.x * size) + dirY * (v.y * stretch),
      0,
    );
    const p0 = transform(v0);
    const p1 = transform(v1);
    const p2 = transform(v2);
    const normal = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0));
    assert.ok(normal.z > 0, `expected transformed triangle normal.z > 0, got ${normal.z} for vel=(${vx},${vy})`);
  }

  // Smoke shader uses unflipped position.xy * instanceSize -> positive winding
  assert.match(smokeMesh.material.vertexShader, /mvCenter\.xy\s*\+=\s*position\.xy\s*\*\s*instanceSize\s*;/);
  fw.dispose();
});

test('dispose resets active skyFlash, reflections, pending events, and mesh counts completely', () => {
  const fw = createJuzizhouFireworks({ quality: 'high' });
  const startMs = new Date('2026-12-19T20:30:00+08:00').getTime();

  // Advance until bursts are active without draining events
  for (let i = 0; i < 120; i++) {
    fw.update(0.05, {
      date: new Date(startMs + i * 50),
      weather: 'clear',
      cameraPosition: { x: -4446.42, y: 31.4, z: 3500.61 },
    });
  }
  assert.ok(fw.getSkyFlash().intensity > 0, 'skyFlash should be active before dispose');
  assert.ok(fw.getReflectionHints().bursts.length > 0, 'reflections should be active before dispose');

  const starMesh = fw.root.getObjectByName('juzizhou-fireworks-stars');
  const smokeMesh = fw.root.getObjectByName('juzizhou-fireworks-smoke');
  assert.ok(starMesh.count > 0);
  assert.ok(smokeMesh.count > 0);

  fw.dispose();

  assert.equal(fw.getSkyFlash().intensity, 0);
  assert.equal(fw.getReflectionHints().bursts.length, 0);
  assert.deepEqual(fw.drainEvents(), []);
  assert.equal(starMesh.count, 0);
  assert.equal(smokeMesh.count, 0);
  assert.equal(fw.root.children.length, 0);
});

test('non-positive or non-finite dt does not launch shells or advance show sequence, and rain aborts airborne shells without boom', () => {
  const fw = createJuzizhouFireworks({ quality: 'high', seed: 999 });
  const startMs = new Date('2026-12-19T20:30:00+08:00').getTime();

  // Repeated non-positive / non-finite dt calls during active window must be strict no-ops
  for (const badDt of [0, -0.016, -5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    fw.update(badDt, {
      date: new Date(startMs + 2500),
      weather: 'clear',
    });
  }
  const starMesh = fw.root.getObjectByName('juzizhou-fireworks-stars');
  assert.equal(starMesh.count, 0);
  assert.deepEqual(fw.drainEvents(), []);
  assert.equal(fw.getSkyFlash().intensity, 0);

  // Advance in clear weather until shells are launched and airborne (tail stars visible, before detonation)
  let tMs = startMs;
  let launchedAirborne = false;
  for (let i = 0; i < 80; i++) {
    fw.update(0.05, {
      date: new Date(tMs),
      weather: 'clear',
    });
    tMs += 50;
    if (starMesh.count > 0 && fw.getSkyFlash().intensity === 0) {
      launchedAirborne = true;
      break;
    }
  }
  assert.ok(launchedAirborne, 'shells should have launched and be airborne before detonation in clear weather');
  fw.drainEvents();

  // Switch to rain immediately: airborne shells must be aborted and produce zero subsequent boom/whistle events
  const rainEvents = [];
  for (let i = 0; i < 160; i++) {
    fw.update(0.05, {
      date: new Date(tMs),
      weather: 'rain',
    });
    tMs += 50;
    rainEvents.push(...fw.drainEvents());
  }
  const rainBooms = rainEvents.filter(e => e.type === 'boom');
  const rainWhistles = rainEvents.filter(e => e.type === 'whistle');
  assert.equal(rainBooms.length, 0, 'aborted airborne shells during rain must not produce boom events');
  assert.equal(rainWhistles.length, 0, 'rain must not launch new whistle shells');
  fw.dispose();
});

test('pending audio event queue enforces bounded MAX_PENDING_EVENTS cap by dropping oldest events', () => {
  const fw = createJuzizhouFireworks({ quality: 'high', seed: 4242 });
  // Finale window has dense launches & bursts so > MAX_PENDING_EVENTS accumulate without draining
  const finaleStartMs = new Date('2026-12-19T20:48:00+08:00').getTime();

  for (let i = 0; i < 1200; i++) {
    fw.update(0.05, {
      date: new Date(finaleStartMs + i * 50),
      weather: 'clear',
    });
  }

  const drained = fw.drainEvents();
  assert.equal(drained.length, MAX_PENDING_EVENTS, `pendingEvents must be capped at ${MAX_PENDING_EVENTS}`);
  // Oldest events were dropped; remaining events are monotonically ordered and recent
  for (let i = 1; i < drained.length; i++) {
    assert.ok(drained[i].at >= drained[i - 1].at);
  }
  assert.ok(drained[0].at > 1.0, 'oldest early events should have been evicted');
  assert.deepEqual(fw.drainEvents(), []);
  fw.dispose();
});
