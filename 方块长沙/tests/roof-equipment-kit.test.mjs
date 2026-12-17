import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  planRoofEquipment,
  ROOF_EQUIPMENT_MODULES,
  ROOF_EQUIPMENT_MAX_HEIGHT,
  ROOF_EQUIPMENT_MAX_PIECES,
  ROOF_EQUIPMENT_MARGIN,
} from '../src/roof-equipment-kit.mjs';
import {flatRoofDetails} from '../src/building-roofs.mjs';
import {MAX_ROOF_ADDITION_HEIGHT} from '../src/building-crown-podium.mjs';

test('ROOF_EQUIPMENT_MAX_HEIGHT matches MAX_ROOF_ADDITION_HEIGHT and metadata is honest', () => {
  assert.equal(ROOF_EQUIPMENT_MAX_HEIGHT, 2.5);
  assert.equal(ROOF_EQUIPMENT_MAX_HEIGHT, MAX_ROOF_ADDITION_HEIGHT);
  const expectedIds = [
    'cooling-tower',
    'pv-array',
    'stilt-tank',
    'solar-heater',
    'roof-garden',
    'lift-room',
    'duct-run',
  ];
  assert.deepEqual(Object.keys(ROOF_EQUIPMENT_MODULES).sort(), expectedIds.sort());
  for (const mod of Object.values(ROOF_EQUIPMENT_MODULES)) {
    assert.equal(mod.estimated, true);
    assert.equal(mod.provenance, 'authored-estimate');
    assert.ok(mod.maxHeight <= ROOF_EQUIPMENT_MAX_HEIGHT);
  }
});

test('planRoofEquipment enforces height limit, parapet margin, avoid clearance, piece cap, determinism, and finite values', () => {
  const avoid = [{x: 4.5, z: -2.2, w: 4.2, d: 3.0}];
  const configs = [
    {halfA: 14, halfB: 9, top: 15, family: 'office'},
    {halfA: 14, halfB: 9, top: 36, family: 'commercial'},
    {halfA: 12, halfB: 8, top: 18, family: 'civic'},
    {halfA: 12, halfB: 8, top: 15, family: 'residential', levels: 5},
    {halfA: 12, halfB: 8, top: 32, family: 'residential', levels: 11},
  ];

  for (const cfg of configs) {
    for (let seed = 0; seed < 40; seed++) {
      const input = {...cfg, seed, area: 4 * cfg.halfA * cfg.halfB, avoid};
      const pieces = planRoofEquipment(input);
      // Determinism: identical seed produces identical output
      assert.deepEqual(planRoofEquipment(input), pieces);
      // Budget cap
      assert.ok(pieces.length <= ROOF_EQUIPMENT_MAX_PIECES, `pieces ${pieces.length} > ${ROOF_EQUIPMENT_MAX_PIECES}`);
      for (const p of pieces) {
        for (const key of ['x', 'z', 'width', 'depth', 'bottom', 'height', 'color']) {
          assert.ok(Number.isFinite(p[key]), `non-finite ${key} in ${p.kind}`);
        }
        assert.ok(p.width > 0 && p.depth > 0 && p.height > 0);
        // Height limit <= 2.5m above roof top
        assert.ok(p.bottom >= cfg.top - 1e-6);
        assert.ok(p.bottom - cfg.top + p.height <= ROOF_EQUIPMENT_MAX_HEIGHT + 1e-6,
          `${p.kind} top ${(p.bottom - cfg.top + p.height).toFixed(3)} exceeds ${ROOF_EQUIPMENT_MAX_HEIGHT}`);
        // Stay >= 0.35m inside roof edge
        assert.ok(Math.abs(p.x) + p.width * 0.5 <= cfg.halfA - ROOF_EQUIPMENT_MARGIN + 1e-5,
          `${p.kind} exceeds halfA margin`);
        assert.ok(Math.abs(p.z) + p.depth * 0.5 <= cfg.halfB - ROOF_EQUIPMENT_MARGIN + 1e-5,
          `${p.kind} exceeds halfB margin`);
        // Never intersect avoid rectangle (stair bulkhead)
        for (const a of avoid) {
          const overlapX = Math.abs(p.x - a.x) < (p.width + a.w) * 0.5 - 1e-4;
          const overlapZ = Math.abs(p.z - a.z) < (p.depth + a.d) * 0.5 - 1e-4;
          assert.ok(!(overlapX && overlapZ), `${p.kind} overlaps avoid bulkhead`);
        }
      }
    }
  }
});

test('scanning 200 seeds covers all 7 roof equipment modules and their structural details', () => {
  const seen = new Set();
  const detailKinds = new Set();
  const avoid = [{x: 5, z: -2.5, w: 3.8, d: 2.6}];

  const profiles = [
    {halfA: 14, halfB: 9, top: 32, family: 'office'},
    {halfA: 14, halfB: 9, top: 18, family: 'commercial'},
    {halfA: 13, halfB: 8.5, top: 18, family: 'civic'},
    {halfA: 12, halfB: 8, top: 15, family: 'residential', levels: 5},
    {halfA: 12, halfB: 8, top: 30, family: 'residential', levels: 10},
  ];

  for (let seed = 0; seed < 200; seed++) {
    const profile = profiles[seed % profiles.length];
    const pieces = planRoofEquipment({...profile, seed, area: 4 * profile.halfA * profile.halfB, avoid});
    for (const p of pieces) {
      if (Object.hasOwn(ROOF_EQUIPMENT_MODULES, p.kind)) seen.add(p.kind);
      detailKinds.add(p.kind);
    }
  }

  for (const modId of Object.keys(ROOF_EQUIPMENT_MODULES)) {
    assert.ok(seen.has(modId), `module ${modId} did not appear across 200 seeds`);
  }
  // Verify key sub-parts from the detail checklist appear
  for (const sub of [
    'fan-shroud',
    'cooling-louver',
    'pv-frame',
    'stilt-tank-leg',
    'stilt-tank-channel',
    'solar-tube',
    'solar-bracket',
    'roof-garden-foliage',
    'roof-garden-bucket',
    'lift-louver',
    'lift-ladder',
  ]) {
    assert.ok(detailKinds.has(sub), `expected sub-part ${sub} to be generated`);
  }
});

test('flatRoofDetails preserves baseline prefix pieces, visualEvidence, and appends equipment within envelope', () => {
  const polygon = [[40, 43], [68, 43], [68, 60], [40, 60]];
  const roof = {status: 'flat', topMeters: 18};
  const evidence = {};
  const pieces = flatRoofDetails(polygon, roof, {
    family: 'office',
    seed: 0,
    decorativeRoof: true,
    visualEvidence: evidence,
  });
  const legacyMode = flatRoofDetails(polygon, roof, {
    family: 'office',
    seed: 0,
    decorativeRoof: false,
  });

  // Baseline prefix order preserved: 4 parapet + 4 coping + bulkhead + bulkhead-cap + planter/hvac
  assert.deepEqual(pieces.slice(0, 8), legacyMode.slice(0, 8));
  assert.equal(pieces[8].kind, 'bulkhead');
  assert.equal(pieces[9].kind, 'bulkhead-cap');
  assert.equal(pieces[10].kind, 'planter');
  assert.equal(legacyMode[10].kind, 'hvac');
  assert.equal(pieces.length, legacyMode.length);
  assert.ok(pieces.length > 11, 'should append roof equipment modules beyond legacy 11 pieces');
  assert.deepEqual(evidence, {eligible: true, reason: 'adopted'});

  // Every piece stays inside polygon and <= 2.5m above roof top
  for (const p of pieces) {
    assert.ok(p.bottom >= roof.topMeters);
    assert.ok(p.bottom - roof.topMeters + p.height <= ROOF_EQUIPMENT_MAX_HEIGHT + 1e-6);
  }

  // Every equipment piece stays >= 0.35m inside the parapet inner edge
  const parapets = pieces.filter((p) => p.kind === 'parapet');
  assert.equal(parapets.length, 4);
  const roofCentre = [
    parapets.reduce((s, p) => s + p.centre[0], 0) / 4,
    parapets.reduce((s, p) => s + p.centre[1], 0) / 4,
  ];
  const uParapet = parapets.find((p) => p.width > p.depth);
  const vParapet = parapets.find((p) => p.depth > p.width);
  const dot = (dx, dz, axis) => dx * axis[0] + dz * axis[1];
  const innerHalfV = Math.abs(dot(uParapet.centre[0] - roofCentre[0], uParapet.centre[1] - roofCentre[1], uParapet.v)) - uParapet.depth * 0.5;
  const innerHalfU = Math.abs(dot(vParapet.centre[0] - roofCentre[0], vParapet.centre[1] - roofCentre[1], vParapet.u)) - vParapet.width * 0.5;
  for (const eq of pieces.slice(11)) {
    const dx = eq.centre[0] - roofCentre[0];
    const dz = eq.centre[1] - roofCentre[1];
    const clearanceU = innerHalfU - (Math.abs(dot(dx, dz, eq.u)) + eq.width * 0.5);
    const clearanceV = innerHalfV - (Math.abs(dot(dx, dz, eq.v)) + eq.depth * 0.5);
    assert.ok(clearanceU >= ROOF_EQUIPMENT_MARGIN - 1e-6, `${eq.kind} clearanceU ${clearanceU.toFixed(4)} < ${ROOF_EQUIPMENT_MARGIN}`);
    assert.ok(clearanceV >= ROOF_EQUIPMENT_MARGIN - 1e-6, `${eq.kind} clearanceV ${clearanceV.toFixed(4)} < ${ROOF_EQUIPMENT_MARGIN}`);
  }
});
