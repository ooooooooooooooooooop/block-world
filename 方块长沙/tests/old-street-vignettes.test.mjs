import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { QUALITY_TIERS } from '../src/quality-governor.mjs';
import {
  VIGNETTE_KINDS,
  PERFORMER_STYLES,
  TEAHOUSE_ACTIVITIES,
  PROVENANCE_RECORDS,
  QUALITY_PROFILES,
  localize,
  evaluateOperatingIntensity,
  getHeatSourceOffset,
  createOldStreetVignettes,
} from '../src/old-street-vignettes.mjs';

function makeMockCanvasFactory() {
  let created = 0;
  const createCanvas = (w = 64, h = 64) => {
    created++;
    const grad = { addColorStop() {} };
    const ctx = {
      clearRect() {},
      createRadialGradient: () => grad,
      fillRect() {},
      beginPath() {},
      arc() {},
      fill() {},
      fillStyle: '',
    };
    return { width: w, height: h, getContext: () => ctx };
  };
  return { createCanvas, getCount: () => created };
}

test('source redlines: zero forbidden engine APIs, zero old tourism terms, strict import whitelist', () => {
  const source = readFileSync(new URL('../src/old-street-vignettes.mjs', import.meta.url), 'utf8');
  const forbiddenApis = [
    ['request', 'Animation', 'Frame'].join(''),
    ['Point', 'Light'].join(''),
    ['set', 'Interval'].join(''),
    ['set', 'Timeout'].join(''),
  ];
  for (const token of forbiddenApis) {
    assert.equal(source.includes(token), false, `Forbidden API token found in source: ${token}`);
  }
  const forbiddenWords = [
    ['漫', '游'].join(''),
    ['旅', '游'].join(''),
    ['游', '客'].join(''),
    ['出门', '逛', '长沙'].join(''),
    ['自由', '游玩', '体验'].join(''),
  ];
  for (const word of forbiddenWords) {
    assert.equal(source.includes(word), false, `Forbidden cultural-tourism term found: ${word}`);
  }
  assert.doesNotMatch(source, /\b(?:window|document)\b/, 'must not touch window/document directly');

  const imports = [...source.matchAll(/^\s*import\s+.*?from\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
  assert.deepEqual(imports.sort(), ['./quality-governor.mjs', 'three']);
});

test('exports, bilingual localization, and provenance metadata', () => {
  assert.deepEqual([...VIGNETTE_KINDS], [
    'noodle-steam',
    'stinky-tofu-smoke',
    'sugar-oil-baba',
    'bbq-charcoal',
    'street-performer',
    'teahouse-zipai',
  ]);
  assert.equal(Object.isFrozen(VIGNETTE_KINDS), true);

  for (const kind of VIGNETTE_KINDS) {
    const zh = localize(`vignette.${kind}`, 'zh-CN');
    const en = localize(`vignette.${kind}`, 'en');
    assert.ok(zh.length > 0 && zh !== `vignette.${kind}`);
    assert.ok(en.length > 0 && en !== `vignette.${kind}`);
    assert.notEqual(zh, en);

    const prov = PROVENANCE_RECORDS[kind];
    assert.equal(prov.provenance, 'authored-local');
    assert.equal(prov.sourceUrl, null);
    assert.match(prov.note, /待核实/);
  }

  assert.equal(localize(null, 'en'), '');
  assert.equal(localize(undefined, null), '');
  assert.equal(localize('unknown.key', 'en'), 'unknown.key');
});

test('operating-hour curves enforce Changsha daily rhythms and strict zero outside hours', () => {
  // Breakfast noodle rush
  assert.ok(evaluateOperatingIntensity('noodle-steam', 8.0) > 0.9);
  assert.equal(evaluateOperatingIntensity('noodle-steam', 3.0), 0);
  assert.equal(evaluateOperatingIntensity('noodle-steam', 22.5), 0);

  // Stinky tofu stall
  assert.ok(evaluateOperatingIntensity('stinky-tofu-smoke', 19.5) > 0.9);
  assert.equal(evaluateOperatingIntensity('stinky-tofu-smoke', 7.0), 0);

  // Sugar-oil baba
  assert.ok(evaluateOperatingIntensity('sugar-oil-baba', 16.0) > 0.9);
  assert.equal(evaluateOperatingIntensity('sugar-oil-baba', 2.0), 0);

  // Late-night charcoal BBQ wraps across midnight
  assert.ok(evaluateOperatingIntensity('bbq-charcoal', 22.0) > 0.9);
  assert.ok(evaluateOperatingIntensity('bbq-charcoal', 0.5) > 0.9);
  assert.equal(evaluateOperatingIntensity('bbq-charcoal', 10.0), 0);
  assert.equal(evaluateOperatingIntensity('bbq-charcoal', 15.0), 0);

  // Street performer & afternoon teahouse
  assert.ok(evaluateOperatingIntensity('street-performer', 19.5) > 0.9);
  assert.equal(evaluateOperatingIntensity('street-performer', 9.0), 0);
  assert.ok(evaluateOperatingIntensity('teahouse-zipai', 15.0) > 0.9);
  assert.equal(evaluateOperatingIntensity('teahouse-zipai', 3.0), 0);

  // Outside hours, runtime emits zero particles and zero audio gain
  const v = createOldStreetVignettes({
    sites: [
      { kind: 'noodle-steam', position: { x: 0, y: 0, z: 0 }, facing: 0, seed: 1 },
      { kind: 'bbq-charcoal', position: { x: 4, y: 0, z: 0 }, facing: 0, seed: 2 },
    ],
    quality: 'high',
  });
  for (let i = 0; i < 20; i++) {
    v.update(0.1, { hour: 4.0, weather: 'clear', wind: { x: 1, z: 0 }, cameraPosition: { x: 0, y: 1.7, z: 6 } });
  }
  const smokeMesh = v.root.getObjectByName('vignette-smoke-pool');
  const glowMesh = v.root.getObjectByName('vignette-emissive-glow-pool');
  const sparkMesh = v.root.getObjectByName('vignette-spark-pool');
  assert.equal(smokeMesh.count, 0);
  assert.equal(glowMesh.count, 0);
  assert.equal(sparkMesh.count, 0);
  assert.ok(v.getAudioCues().every(c => c.gain === 0 && c.active === false));
  v.dispose();
});

test('canvas injection, camera-facing billboarding, wind drift, eave lingering, and rain boost', () => {
  const { createCanvas, getCount } = makeMockCanvasFactory();
  const clearV = createOldStreetVignettes({
    sites: [
      { kind: 'noodle-steam', position: { x: 0, y: 0, z: 0 }, facing: 0, seed: 101 },
      { kind: 'stinky-tofu-smoke', position: { x: 10, y: 0, z: 0 }, facing: 0, seed: 202 },
    ],
    quality: 'high',
    createCanvas,
  });
  assert.ok(getCount() >= 1, 'injected createCanvas should be used');

  const rainV = createOldStreetVignettes({
    sites: [
      { kind: 'noodle-steam', position: { x: 0, y: 0, z: 0 }, facing: 0, seed: 101 },
    ],
    quality: 'high',
  });

  const cam = { x: 0, y: 2, z: 12 };
  for (let i = 0; i < 45; i++) {
    clearV.update(0.1, { hour: 8.0, weather: 'clear', wind: { x: 2.5, z: 0 }, cameraPosition: cam });
    rainV.update(0.1, { hour: 8.0, weather: 'rain', wind: { x: 0.5, z: 0 }, cameraPosition: cam });
  }

  const clearSmoke = clearV.root.getObjectByName('vignette-smoke-pool');
  const rainSmoke = rainV.root.getObjectByName('vignette-smoke-pool');
  assert.ok(clearSmoke.count > 0, 'noodle steam should emit during breakfast');
  assert.ok(rainSmoke.count >= clearSmoke.count, 'rainy weather should produce denser/longer-lived steam');

  // Verify camera-facing billboard orientation and wind drift (+x)
  const mat = new THREE.Matrix4();
  let driftedPositiveX = false;
  for (let i = 0; i < clearSmoke.count; i++) {
    clearSmoke.getMatrixAt(i, mat);
    const e = mat.elements;
    const px = e[12], py = e[13], pz = e[14];
    assert.ok(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz));
    if (px > 0.3) driftedPositiveX = true;
    // Column 2 (e[8..10]) is the billboard forward vector toward camera
    const toCamX = cam.x - px;
    const toCamY = cam.y - py;
    const toCamZ = cam.z - pz;
    const dot = e[8] * toCamX + e[9] * toCamY + e[10] * toCamZ;
    assert.ok(dot > 0, 'billboard quad must face cameraPosition');
  }
  assert.equal(driftedPositiveX, true, 'positive x wind should drift steam in +x');

  // Stinky tofu oil smoke lingers around eave height (~2.55m) during evening
  const tofuV = createOldStreetVignettes({
    sites: [{ kind: 'stinky-tofu-smoke', position: { x: 0, y: 0, z: 0 }, facing: 0, seed: 303 }],
    quality: 'high',
  });
  for (let i = 0; i < 90; i++) {
    tofuV.update(0.1, { hour: 19.0, weather: 'clear', wind: { x: 1.5, z: 0 }, cameraPosition: cam });
  }
  const tofuSmoke = tofuV.root.getObjectByName('vignette-smoke-pool');
  assert.ok(tofuSmoke.count > 0);
  let maxY = 0;
  for (let i = 0; i < tofuSmoke.count; i++) {
    tofuSmoke.getMatrixAt(i, mat);
    if (mat.elements[13] > maxY) maxY = mat.elements[13];
  }
  assert.ok(maxY > 1.5 && maxY < 4.0, `oil smoke should linger under eaves, got maxY=${maxY}`);

  clearV.dispose();
  rainV.dispose();
  tofuV.dispose();
});

test('bbq charcoal ember glow, fan-gust spark bursts, and reducedMotion dampening', () => {
  const normal = createOldStreetVignettes({
    sites: [
      { kind: 'bbq-charcoal', position: { x: 0, y: 0, z: 0 }, facing: 0, seed: 42 },
      { kind: 'sugar-oil-baba', position: { x: 3, y: 0, z: 0 }, facing: 0, seed: 43 },
    ],
    quality: 'ultra',
    reducedMotion: false,
  });
  const calm = createOldStreetVignettes({
    sites: [{ kind: 'bbq-charcoal', position: { x: 0, y: 0, z: 0 }, facing: 0, seed: 42 }],
    quality: 'ultra',
    reducedMotion: true,
  });

  const cam = { x: 0, y: 1.7, z: 8 };
  let sawSparksNormal = 0;
  let sawFanGust = false;
  let sawSparksCalm = 0;

  for (let i = 0; i < 160; i++) {
    normal.update(0.1, { hour: 21.0, weather: 'clear', wind: { x: 0.4, z: 0.1 }, cameraPosition: cam });
    calm.update(0.1, { hour: 21.0, weather: 'clear', wind: { x: 0.4, z: 0.1 }, cameraPosition: cam });
    const nSparks = normal.root.getObjectByName('vignette-spark-pool').count;
    const cSparks = calm.root.getObjectByName('vignette-spark-pool').count;
    sawSparksNormal = Math.max(sawSparksNormal, nSparks);
    sawSparksCalm = Math.max(sawSparksCalm, cSparks);
    if (normal.getAudioCues().some(c => c.accentEvent === 'fan-gust')) {
      sawFanGust = true;
    }
  }

  assert.ok(normal.root.getObjectByName('vignette-emissive-glow-pool').count >= 1, 'emissive glow active');
  assert.ok(sawSparksNormal >= 3, 'bbq should emit spark bursts on fan gusts');
  assert.equal(sawFanGust, true, 'fan-gust accent event should surface in audio cues');
  assert.ok(sawSparksCalm <= sawSparksNormal, 'reducedMotion should dampen spark burst intensity');

  normal.dispose();
  calm.dispose();
});

test('street-performer and teahouse-zipai output NPC pose hints without humanoid meshes', () => {
  const sites = [
    ...PERFORMER_STYLES.map((style, i) => ({
      id: `perf-${style}`,
      kind: 'street-performer',
      style,
      position: { x: i * 4, y: 0, z: 0 },
      facing: 0.5,
      seed: 1000 + i,
    })),
    ...TEAHOUSE_ACTIVITIES.map((activity, i) => ({
      id: `tea-${activity}`,
      kind: 'teahouse-zipai',
      activity,
      position: { x: i * 4, y: 0, z: 6 },
      facing: 1.0,
      seed: 2000 + i,
    })),
  ];

  const v = createOldStreetVignettes({ sites, quality: 'high' });

  // No humanoid meshes: root only contains instanced quad pool meshes
  v.root.traverse(obj => {
    if (obj !== v.root) {
      assert.equal(obj.isInstancedMesh, true, `unexpected non-instanced child: ${obj.name}`);
    }
  });

  const cam = { x: 4, y: 1.7, z: 3 };
  v.update(0.1, { hour: 17.5, weather: 'clear', wind: { x: 0, z: 0 }, cameraPosition: cam });
  const initialHints = v.getNpcPoseHints();
  assert.equal(initialHints.length, sites.length);

  const byStyle = new Map(initialHints.filter(h => h.kind === 'street-performer').map(h => [h.style, h]));
  assert.equal(byStyle.get('guitar').pose, 'strum');
  assert.equal(byStyle.get('erhu').pose, 'bow');
  assert.equal(byStyle.get('changsha-tanci').pose, 'clapper');
  assert.equal(byStyle.get('huaguxi').pose, 'sing');
  for (const h of byStyle.values()) {
    assert.ok(h.tempo >= 60 && h.tempo <= 130);
    assert.equal(h.active, true);
  }

  const phaseBefore = byStyle.get('guitar').beatPhase;
  let sawClimax = false;
  const seenTeahousePoses = new Set();

  for (let i = 0; i < 180; i++) {
    v.update(0.1, { hour: 17.5, weather: 'clear', wind: { x: 0, z: 0 }, cameraPosition: cam });
    const hints = v.getNpcPoseHints();
    for (const h of hints) {
      if (h.kind === 'teahouse-zipai') {
        seenTeahousePoses.add(h.pose);
        if (h.climaxActive && h.climaxType === 'table-slap') sawClimax = true;
      }
    }
  }

  const phaseAfter = v.getNpcPoseHints().find(h => h.siteId === 'perf-guitar').beatPhase;
  assert.notEqual(phaseAfter, phaseBefore, 'beatPhase must advance with dt');
  assert.equal(sawClimax, true, 'teahouse should produce occasional table-slap climax event');
  assert.ok(seenTeahousePoses.has('slap-card') && seenTeahousePoses.size >= 2);

  v.dispose();
});

test('audio distance attenuation, interaction descriptors with null priceCny, and quality tiers', () => {
  const v = createOldStreetVignettes({
    sites: [
      { id: 's1', kind: 'street-performer', position: { x: 0, y: 0, z: 0 }, facing: 0, seed: 11 },
      { id: 's2', kind: 'teahouse-zipai', position: { x: 5, y: 0, z: 0 }, facing: 0, seed: 12 },
      { id: 's3', kind: 'stinky-tofu-smoke', position: { x: 8, y: 0, z: 0 }, facing: 0, seed: 13 },
    ],
    quality: 'ultra',
  });

  v.update(0.1, { hour: 18.0, weather: 'clear', wind: { x: 0, z: 0 }, cameraPosition: { x: 0, y: 1.7, z: 2 } });
  const nearGain = v.getAudioCues().find(c => c.siteId === 's1').gain;

  v.update(0.1, { hour: 18.0, weather: 'clear', wind: { x: 0, z: 0 }, cameraPosition: { x: 0, y: 1.7, z: 24 } });
  const midGain = v.getAudioCues().find(c => c.siteId === 's1').gain;

  v.update(0.1, { hour: 18.0, weather: 'clear', wind: { x: 0, z: 0 }, cameraPosition: { x: 0, y: 1.7, z: 200 } });
  const farGain = v.getAudioCues().find(c => c.siteId === 's1').gain;

  assert.ok(nearGain > midGain && midGain > farGain && farGain === 0);

  const descriptors = v.getInteractionDescriptors();
  assert.deepEqual(descriptors.map(d => d.kind), ['tip', 'sit', 'watch']);
  for (const d of descriptors) {
    assert.equal(d.priceCny, null);
    assert.equal(d.provenance.provenance, 'authored-local');
    assert.equal(d.provenance.sourceUrl, null);
    assert.match(d.provenance.note, /待核实/);
  }

  // Quality tier switching controls particle cap and activation radius
  for (const tier of QUALITY_TIERS) {
    assert.equal(v.setQuality(tier), tier);
  }
  assert.equal(v.setQuality('invalid-tier'), 'low');
  assert.equal(v.setQuality(null), 'low');
  assert.equal(v.setQuality(NaN), 'low');

  // Verify low tier activation radius culls a site at distance 50 (> 40)
  v.setQuality('low');
  for (let i = 0; i < 20; i++) {
    v.update(0.1, { hour: 18.0, weather: 'clear', wind: { x: 0, z: 0 }, cameraPosition: { x: 58, y: 0, z: 0 } });
  }
  assert.equal(v.root.getObjectByName('vignette-smoke-pool').count, 0);
  assert.ok(QUALITY_PROFILES.ultra.maxParticlesPerEmitter > QUALITY_PROFILES.low.maxParticlesPerEmitter);

  v.dispose();
});

test('null/NaN resilience and idempotent dispose', () => {
  const v = createOldStreetVignettes({
    sites: [
      null,
      undefined,
      { kind: 'nonexistent', position: { x: 0, y: 0, z: 0 } },
      { kind: 'noodle-steam', position: [NaN, Infinity, undefined], facing: NaN, seed: NaN },
      { kind: 'bbq-charcoal', position: null, facing: null, seed: null },
      { kind: 'teahouse-zipai', position: { x: 1, y: 0, z: 2 } },
    ],
    quality: 'not-a-tier',
    reducedMotion: null,
  });

  // Malformed update calls must not throw or poison state with NaN
  v.update(NaN, null);
  v.update(-5, undefined);
  v.update(Infinity, { hour: NaN, weather: null, wind: NaN, cameraPosition: { x: NaN, y: 0, z: 0 } });
  v.update(0.1, { hour: 20, weather: { kind: 'rain', intensity: 0.9 }, wind: [NaN, Infinity], cameraPosition: [0, 1.7, 5] });

  for (const cue of v.getAudioCues()) {
    assert.ok(Number.isFinite(cue.gain));
    assert.ok(Number.isFinite(cue.scheduleIntensity));
  }
  for (const hint of v.getNpcPoseHints()) {
    assert.ok(Number.isFinite(hint.beatPhase));
    assert.ok(Number.isFinite(hint.intensity));
  }

  // Track dispose calls on InstancedMesh, geometries, materials, textures
  const disposedFlags = [];
  let instancedDisposed = 0;
  v.root.traverse(obj => {
    if (obj.isInstancedMesh) {
      obj.addEventListener('dispose', () => { instancedDisposed++; });
    }
    if (obj.geometry) {
      const orig = obj.geometry.dispose.bind(obj.geometry);
      obj.geometry.dispose = () => { disposedFlags.push('geom'); orig(); };
    }
    if (obj.material) {
      const orig = obj.material.dispose.bind(obj.material);
      obj.material.dispose = () => { disposedFlags.push('mat'); orig(); };
      const tex = obj.material.uniforms?.uMap?.value;
      if (tex) {
        const origTex = tex.dispose.bind(tex);
        tex.dispose = () => { disposedFlags.push('tex'); origTex(); };
      }
    }
  });

  v.dispose();
  const countAfterFirst = disposedFlags.length;
  assert.ok(countAfterFirst >= 3, 'should dispose geometries, materials, and textures');
  assert.equal(instancedDisposed, 3, 'should dispatch dispose on all 3 InstancedMesh pools');
  assert.equal(v.root.children.length, 0);
  assert.deepEqual(v.getNpcPoseHints(), []);
  assert.deepEqual(v.getAudioCues(), []);
  assert.deepEqual(v.getInteractionDescriptors(), []);

  // Idempotent second & third dispose
  v.dispose();
  v.dispose();
  assert.equal(disposedFlags.length, countAfterFirst, 'dispose must be idempotent');
  assert.equal(instancedDisposed, 3, 'InstancedMesh dispose must be idempotent');
  v.update(0.1, { hour: 20, cameraPosition: { x: 0, y: 0, z: 5 } });
});

test('distinct smoke tints, rain opacity boost, setReducedMotion, empty/null init, and canvas fallback', () => {
  // Null/empty options & throwing createCanvas must not throw
  const empty = createOldStreetVignettes(null);
  assert.equal(empty.root.children.length, 0);
  empty.update(0.1, { hour: 12 });
  assert.deepEqual(empty.getNpcPoseHints(), []);
  assert.deepEqual(empty.getAudioCues(), []);
  assert.deepEqual(empty.getInteractionDescriptors(), []);
  empty.dispose();

  const fallback = createOldStreetVignettes({
    sites: [
      { id: 'noodle', kind: 'noodle-steam', position: { x: 0, y: 0, z: 0 }, seed: 1 },
      { id: 'tofu', kind: 'stinky-tofu-smoke', position: { x: 2, y: 0, z: 0 }, seed: 2 },
      { id: 'baba', kind: 'sugar-oil-baba', position: { x: 4, y: 0, z: 0 }, seed: 3 },
    ],
    quality: 'high',
    createCanvas() {
      throw new Error('canvas unavailable');
    },
  });

  // Verify hour wrapping, smooth breakfast-to-lunch transition, and unknown kind
  assert.ok(evaluateOperatingIntensity('noodle-steam', 10.75) > 0);
  assert.equal(evaluateOperatingIntensity('bbq-charcoal', -2), evaluateOperatingIntensity('bbq-charcoal', 22));
  assert.equal(evaluateOperatingIntensity('bbq-charcoal', 24.5), evaluateOperatingIntensity('bbq-charcoal', 0.5));
  assert.equal(evaluateOperatingIntensity('unknown-kind', 12), 0);

  // Verify setReducedMotion toggles cleanly
  assert.equal(fallback.setReducedMotion(true), true);
  assert.equal(fallback.setReducedMotion(false), false);

  // Verify white noodle steam vs blue-grey tofu oil smoke vs warm caramel baba steam tints
  const cam = { x: 2, y: 1.7, z: 8 };
  for (let i = 0; i < 30; i++) {
    fallback.update(0.1, { hour: 12.0, weather: 'clear', wind: { x: 0, z: 0 }, cameraPosition: cam });
  }
  const smokeMesh = fallback.root.getObjectByName('vignette-smoke-pool');
  const glowMesh = fallback.root.getObjectByName('vignette-emissive-glow-pool');
  assert.ok(smokeMesh.count > 0);
  assert.equal(glowMesh.count, 1, 'sugar-oil-baba caramel pan glow should be active at noon');

  const tintAttr = smokeMesh.geometry.getAttribute('aTint').array;
  const opacityAttr = smokeMesh.geometry.getAttribute('aOpacity').array;
  let sawWhite = false;
  let sawBlueGrey = false;
  let sawWarmCaramel = false;
  let clearOpacitySum = 0;
  for (let i = 0; i < smokeMesh.count; i++) {
    const r = tintAttr[i * 3];
    const g = tintAttr[i * 3 + 1];
    const b = tintAttr[i * 3 + 2];
    clearOpacitySum += opacityAttr[i];
    if (r > 0.9 && g > 0.9 && b > 0.9) sawWhite = true;
    if (b > r + 0.1 && r < 0.7) sawBlueGrey = true;
    if (r > 0.9 && g > 0.8 && b < 0.8) sawWarmCaramel = true;
  }
  assert.equal(sawWhite, true, 'noodle-steam should emit white steam tint');
  assert.equal(sawBlueGrey, true, 'stinky-tofu-smoke should emit blue-grey oil smoke tint');
  assert.equal(sawWarmCaramel, true, 'sugar-oil-baba should emit warm caramel steam tint');
  const clearMeanOpacity = clearOpacitySum / smokeMesh.count;

  // Rainy weather should increase mean opacity on same site configuration
  const rainy = createOldStreetVignettes({
    sites: [
      { id: 'noodle', kind: 'noodle-steam', position: { x: 0, y: 0, z: 0 }, seed: 1 },
      { id: 'tofu', kind: 'stinky-tofu-smoke', position: { x: 2, y: 0, z: 0 }, seed: 2 },
      { id: 'baba', kind: 'sugar-oil-baba', position: { x: 4, y: 0, z: 0 }, seed: 3 },
    ],
    quality: 'high',
  });
  for (let i = 0; i < 30; i++) {
    rainy.update(0.1, { hour: 12.0, weather: 'rain', wind: { x: 0, z: 0 }, cameraPosition: cam });
  }
  const rainSmoke = rainy.root.getObjectByName('vignette-smoke-pool');
  const rainOp = rainSmoke.geometry.getAttribute('aOpacity').array;
  let rainOpacitySum = 0;
  for (let i = 0; i < rainSmoke.count; i++) rainOpacitySum += rainOp[i];
  const rainMeanOpacity = rainOpacitySum / rainSmoke.count;
  assert.ok(rainMeanOpacity > clearMeanOpacity, `rain mean opacity (${rainMeanOpacity}) should exceed clear (${clearMeanOpacity})`);

  fallback.dispose();
  rainy.dispose();
});

test('getHeatSourceOffset aligns particle and glow spawn origin to stall heat source top surface', () => {
  for (const kind of VIGNETTE_KINDS) {
    const off = getHeatSourceOffset(kind);
    assert.equal(Array.isArray(off), true);
    assert.equal(off.length, 3);
    assert.ok(off.every(Number.isFinite));
  }
  assert.deepEqual(getHeatSourceOffset('unknown-kind'), [0, 0, 0]);

  const v = createOldStreetVignettes({
    sites: [{ id: 'baba-rot', kind: 'sugar-oil-baba', position: { x: 0, y: 10, z: 0 }, facing: Math.PI * 0.5, seed: 7 }],
    quality: 'high',
  });
  const cam = { x: 0, y: 11.7, z: 6 };
  v.update(0.1, { hour: 16.0, weather: 'clear', wind: { x: 0, z: 0 }, cameraPosition: cam });
  const glowMesh = v.root.getObjectByName('vignette-emissive-glow-pool');
  assert.equal(glowMesh.count, 1);
  const mat = new THREE.Matrix4();
  glowMesh.getMatrixAt(0, mat);
  const [dx, dy, dz] = getHeatSourceOffset('sugar-oil-baba');
  const expectedX = dx * Math.cos(Math.PI * 0.5) + dz * Math.sin(Math.PI * 0.5);
  const expectedZ = -dx * Math.sin(Math.PI * 0.5) + dz * Math.cos(Math.PI * 0.5);
  assert.ok(Math.abs(mat.elements[12] - expectedX) < 0.02);
  assert.ok(Math.abs(mat.elements[13] - (10 + dy + 0.03)) < 0.02);
  assert.ok(Math.abs(mat.elements[14] - expectedZ) < 0.02);
  v.dispose();
});
