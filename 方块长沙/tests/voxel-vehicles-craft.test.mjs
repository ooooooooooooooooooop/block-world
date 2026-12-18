import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  VEHICLE_MODELS,
  VEHICLE_CRAFT_PALETTE,
  vehicleParts,
  createVehicleModelBatch,
} from '../src/voxel-vehicles.mjs';

const SOURCE_PATH = fileURLToPath(new URL('../src/voxel-vehicles.mjs', import.meta.url));

test('VEHICLE_MODELS preserves exact physical dimensions and collision bounds contract', () => {
  assert.deepEqual(VEHICLE_MODELS, {
    sedan: { width: 1.8, length: 4.6, height: 1.45, halfAxle: 1.35, lampY: .48 },
    taxi: { width: 1.82, length: 4.72, height: 1.48, halfAxle: 1.39, lampY: .49 },
    suv: { width: 1.88, length: 4.7, height: 1.72, halfAxle: 1.39, lampY: .59 },
    bus: { width: 2.5, length: 10.9, height: 3.0, halfAxle: 2.76, lampY: 1.05 },
  });

  for (const [type, dims] of Object.entries(VEHICLE_MODELS)) {
    const parts = vehicleParts(type);
    assert.ok(parts.length > 0, `${type} emits parts`);
    const roof = parts.find(p => p.role === 'roof');
    assert.ok(roof, `${type} has roof`);
    assert.ok(Math.abs(roof.y + roof.sy / 2 - dims.height) < 1e-8, `${type} roof top aligns with height`);

    const tires = parts.filter(p => p.role === 'tire');
    assert.equal(tires.length, 4, `${type} has 4 tires`);
    for (const tire of tires) {
      assert.ok(tire.y - tire.sy / 2 >= -1e-9, `${type} tire stays on or above road`);
    }

    const halfWidth = Math.max(...parts.map(p => Math.abs(p.x) + p.sx / 2));
    const halfLength = Math.max(...parts.map(p => Math.abs(p.z) + p.sz / 2));
    assert.ok(halfWidth <= dims.width / 2 + .14, `${type} halfWidth stays within mirror/hub clearance`);
    assert.ok(halfLength <= dims.length / 2 + 1e-6, `${type} halfLength stays within nominal length`);
    for (const part of parts) {
      for (const key of ['x', 'y', 'z', 'sx', 'sy', 'sz', 'glow']) {
        assert.ok(Number.isFinite(part[key]), `${type}.${part.role}.${key} is finite`);
      }
      assert.ok(part.sx > 0 && part.sy > 0 && part.sz > 0, `${type}.${part.role} has positive dimensions`);
    }
  }
});

test('Changsha blue-white NEV taxi has sloped windshield, pearl-white livery, glowing TAXI sign and layered lighting', () => {
  const parts = vehicleParts('taxi');
  const byRole = role => parts.filter(p => p.role === role);

  const [ws] = byRole('windshield');
  assert.ok(ws && ws.sz >= .40, 'taxi windshield has aerodynamic slope depth');
  assert.equal(ws.color, VEHICLE_CRAFT_PALETTE.glass);

  const [roof] = byRole('roof');
  assert.equal(roof.color, VEHICLE_CRAFT_PALETTE.taxiPearlWhite, 'taxi roof cap is pearl white');
  assert.equal(byRole('two-tone-stripe').length, 2, 'taxi has pearl-white two-tone stripes');
  assert.equal(byRole('taxi-accent-stripe').length, 2, 'taxi has lake-blue waistline accent');
  assert.equal(byRole('taxi-sign-base').length, 1, 'taxi roof sign has mounting base');

  const [sign] = byRole('taxi-sign');
  assert.ok(sign && Math.abs(sign.glow - .65) < 1e-6, 'taxi sign glows with glyph channel');
  assert.equal(byRole('b-pillar').length, 2, 'taxi has gloss-black B-pillars');
  assert.equal(byRole('lamp-drl').length, 2, 'taxi has front DRL strips');
  assert.equal(byRole('tail-bar').length, 1, 'taxi has full-width rear light bar');
  assert.equal(byRole('mirror').length, 2, 'taxi has side mirrors');
});

test('Changsha modern electric bus has panoramic window band, amber LED route strip, AC pods and double-door seams', () => {
  const parts = vehicleParts('bus');
  const byRole = role => parts.filter(p => p.role === role);

  assert.equal(byRole('window-band').length, 2, 'bus has continuous panoramic dark window bands');
  assert.equal(byRole('side-window').length, 10, 'bus has 5 side window bays per side');
  assert.equal(byRole('bus-livery-stripe').length, 2, 'bus has fresh mint/teal livery stripe');
  assert.equal(byRole('ac-pod').length, 3, 'bus has roof AC pods');
  assert.equal(byRole('door-seam').length, 4, 'bus has front and mid double-door seams');
  assert.equal(byRole('tail-bar').length, 1, 'bus has high-contrast rear light bar');

  const [dest] = byRole('destination-strip');
  assert.ok(dest && Math.abs(dest.glow - .8) < 1e-6, 'bus front LED route strip glows');
  assert.equal(dest.color, VEHICLE_CRAFT_PALETTE.busLedAmber);
});

test('Private sedan and SUV feature sculpted aero details, grille, light bars and restrained paint palette', () => {
  for (const type of ['sedan', 'suv']) {
    const parts = vehicleParts(type);
    const byRole = role => parts.filter(p => p.role === role);
    assert.equal(byRole('hood-slope').length, 1, `${type} has sloped hood`);
    assert.equal(byRole('grille').length, 1, `${type} has front grille`);
    assert.equal(byRole('grille-slat').length, 3, `${type} has layered grille slats`);
    assert.equal(byRole('b-pillar').length, 2, `${type} has gloss-black B-pillars`);
    assert.equal(byRole('window-sill').length, 2, `${type} has chrome window sill trim`);
    assert.equal(byRole('lamp-drl').length, 2, `${type} has front DRL strips`);
    assert.equal(byRole('tail-bar').length, 1, `${type} has rear light bar`);
    assert.equal(byRole('wheel-arch').length, 4, `${type} has 4 wheel-arch lips`);
  }
  assert.ok(vehicleParts('sedan').some(p => p.role === 'front-lip'));
  assert.ok(vehicleParts('sedan').some(p => p.role === 'rear-diffuser'));
  assert.ok(vehicleParts('suv').some(p => p.role === 'roof-rail'));
  assert.ok(vehicleParts('suv').some(p => p.role === 'front-skid'));
  assert.ok(vehicleParts('suv').some(p => p.role === 'rear-skid'));

  const paints = VEHICLE_CRAFT_PALETTE.privatePaints;
  assert.deepEqual(Object.keys(paints), [
    'pearlWhite',
    'obsidianBlack',
    'nebulaSilver',
    'champagneGold',
    'deepSeaBlue',
    'restrainedBurgundy',
  ]);
});

test('createVehicleModelBatch builds valid instanced meshes with zero lights, zero rAF and healthy shaders', t => {
  const source = readFileSync(SOURCE_PATH, 'utf8');
  assert.doesNotMatch(source, /PointLight/, 'no PointLight in voxel-vehicles.mjs');
  assert.doesNotMatch(source, /requestAnimationFrame/, 'no requestAnimationFrame in voxel-vehicles.mjs');

  const lighting = { value: 0.5 };
  const painted = createVehicleModelBatch(true, 16, lighting);
  const trim = createVehicleModelBatch(false, 16, lighting);
  t.after(() => {
    for (const mesh of [painted, trim]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  });

  for (const [label, mesh] of [['painted', painted], ['trim', trim]]) {
    assert.ok(mesh.isInstancedMesh, `${label} is InstancedMesh`);
    assert.equal(mesh.count, 16);
    assert.ok(mesh.geometry.index && mesh.geometry.index.count > 0, `${label} has index buffer`);
    assert.ok(mesh.geometry.getAttribute('position').count > 0, `${label} has vertices`);
    assert.ok(mesh.geometry.getAttribute('normal').count === mesh.geometry.getAttribute('position').count);
    assert.ok(mesh.geometry.getAttribute('vehicleModel').count === 16);

    mesh.traverse(node => {
      assert.equal(Boolean(node.isLight), false, `${label} contains no light nodes`);
    });

    for (let m = 0; m < 4; m++) {
      const posAttr = mesh.geometry.getAttribute('variantPosition' + m);
      assert.ok(posAttr && posAttr.itemSize === 4, `${label} has variantPosition${m}`);
      for (let i = 0; i < posAttr.array.length; i++) {
        assert.ok(Number.isFinite(posAttr.array[i]), `${label} variantPosition${m}[${i}] is finite`);
      }
      if (label === 'trim') {
        const tintAttr = mesh.geometry.getAttribute('variantTint' + m);
        assert.ok(tintAttr && tintAttr.itemSize === 3, `trim has variantTint${m}`);
      }
    }
  }

  const paintShader = {
    uniforms: {},
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <emissivemap_fragment>',
  };
  painted.material.onBeforeCompile(paintShader);
  assert.match(paintShader.vertexShader, /vVehicleModel/);
  assert.match(paintShader.fragmentShader, /vLocalY/);
  assert.match(paintShader.fragmentShader, /clearcoat/);

  const trimShader = {
    uniforms: {},
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <emissivemap_fragment>',
  };
  trim.material.onBeforeCompile(trimShader);
  assert.match(trimShader.vertexShader, /vehicleSignUV = abs\(normal\.z\) > \.5 \? uv : vec2\(-1\.0\)/);
  assert.match(trimShader.fragmentShader, /signInk/);
  assert.match(trimShader.fragmentShader, /ledScan/);
  assert.equal(trimShader.uniforms.vehicleLighting, lighting);
});
