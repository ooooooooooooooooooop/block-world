import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { decorateMetroEntrances } from '../src/metro-entrance-render.mjs';
import { entranceLocal } from '../src/metro-entrance-profile.mjs';
import { SURFACE_METRO_EXITS } from '../src/wuyi-metro-exits.mjs';

const base = 50.1;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
function render(exit, originX = exit.x) {
  const entry = { originX, originZ: exit.z };
  const group = new THREE.Group(), signs = [];
  const m = Object.fromEntries(['dark', 'trim', 'glow', 'totem', 'clearGlass', 'cream', 'pavement']
    .map(key => [key, new THREE.MeshStandardMaterial()]));
  decorateMetroEntrances(group, entry, () => 50, m, (_, text, x, y, z, width, height) =>
    signs.push({ text, y, height }), [exit], 64);
  function local(mesh, fraction = 0) {
    const v = mesh.localToWorld(new THREE.Vector3(0, 0, fraction * mesh.geometry.parameters.depth));
    return { ...entranceLocal(exit, v.x + originX, v.z + entry.originZ), y: v.y };
  }
  const parts = role => group.children.filter(o => (o.userData.metroDetail ?? o.userData.metroGlowRole) === role);
  return { entry, group, m, signs, local, parts };
}

test('segmented soffit and sign reveal share weather updates without covering text', () => {
  const exit = SURFACE_METRO_EXITS[0];
  const { group, m, signs, local, parts } = render(exit);
  const strips = parts('soffit-segment'), [reveal] = parts('totem-reveal');
  const [soffit] = parts('canopy-soffit');
  const underside = soffit.position.y - soffit.geometry.parameters.height / 2;
  near(underside, base + exit.profile.topRise + 4.05 - .08);
  assert.equal(strips.length, 6);
  assert.equal(reveal.material, m.totem);
  assert.ok(signs.some(s => s.text === exit.stationName));
  assert.ok(signs.some(s => s.text === exit.id + ' 出入口'));
  for (const s of signs) assert.ok(s.y - s.height / 2 > reveal.position.y + .0125);
  for (const side of [-1, 1]) {
    const row = strips.filter(o => Math.sign(local(o).lateral) === side);
    assert.equal(row.length, 3);
    let last = 1.21;
    for (const strip of row) {
      assert.equal(strip.material, m.glow);
      assert.ok(local(strip, -.5).along > last);
      near(strip.position.y + strip.geometry.parameters.height / 2, underside);
      last = local(strip, .5).along;
    }
    assert.ok(last < exit.profile.length);
  }
  for (const [hour, weather, expected] of [
    [12, 'clear', [0, 0, 0]], [22, 'clear', [1.48, 1.344, .161]],
    [22, 'rain', [1.1544, 1.0483, .1256]]
  ]) {
    group.userData.updateMetroNightGlow(hour, weather);
    assert.deepEqual([m.glow, m.totem, m.trim].map(mat => mat.emissiveIntensity), expected);
  }
});

test('rail tips and channels meet both slope endpoints inside existing guard widths', () => {
  for (const exit of SURFACE_METRO_EXITS) {
    const { group, local, parts, m } = render(exit);
    const p = exit.profile, scale = p.width / 6.4;
    const railLength = Math.hypot(p.length - p.landingLength, p.topRise + p.depth);
    const caps = parts('rail-cap'), channels = parts('glass-channel');
    assert.equal(caps.length, 12);
    assert.equal(channels.length, 4);
    const rails = [-3.01 * scale, -1.29 * scale];
    for (const center of [-.22, 1.55]) {
      for (const side of [-1, 1]) rails.push(center * scale + side * (.69 * scale + .12));
    }
    for (const [index, lateral] of rails.entries()) {
      const onRail = o => Math.abs(local(o).lateral - lateral) < 1e-6;
      const railWidth = index < 2 ? .075 : .12;
      const railHeight = index < 2 ? .075 : .1;
      const guardWidth = index < 2 ? .12 : .18;
      const mainRails = group.children.filter(o =>
        o.material === m.dark &&
        o.geometry?.parameters?.width === railWidth &&
        o.geometry?.parameters?.height === railHeight &&
        onRail(o)
      );
      assert.equal(mainRails.length, 1);
      near(mainRails[0].geometry.parameters.depth, railLength);
      const tips = caps.filter(onRail).sort((a, b) => local(a).along - local(b).along);
      assert.equal(tips.length, 2);
      const grooves = channels.filter(onRail);
      assert.equal(grooves.length, index < 2 ? 0 : 1);
      for (const end of [0, 1]) {
        const mainPt = local(mainRails[0], end - .5);
        near(mainPt.along, end ? p.length : p.landingLength);
        near(mainPt.y, base + (end ? -p.depth : p.topRise) + (index < 2 ? 1.12 : 1));
        for (const mesh of [tips[end], ...grooves]) {
          assert.equal(mesh.material, m.trim);
          const pt = local(mesh, end - .5);
          near(pt.along, end ? p.length : p.landingLength);
          near(pt.y, base + (end ? -p.depth : p.topRise) +
            (index < 2 ? 1.12 : mesh === tips[end] ? 1 : .125));
          if (mesh === tips[end]) {
            assert.ok(mesh.geometry.parameters.width > railWidth);
            assert.ok(mesh.geometry.parameters.height > railHeight);
            assert.ok(mesh.geometry.parameters.width <= guardWidth);
          } else {
            assert.ok(mesh.geometry.parameters.width <= .12);
          }
        }
      }
    }
    near(local(caps[2]).lateral - local(caps[0]).lateral, 1.72 * scale);
    assert.ok(local(caps[2]).lateral - local(caps[0]).lateral - caps[0].geometry.parameters.width >= 1.72 * scale - .12);
  }
});

test('one owner tile, unchanged tactile strips, collision inventory and walk connection, zero lights', () => {
  for (const exit of SURFACE_METRO_EXITS) {
    const p = exit.profile;
    const { group, entry, m, local, parts } = render(exit);
    const neighbour = render(exit, exit.x - 64);
    assert.equal(neighbour.group.children.length, 0);
    assert.equal(neighbour.entry.furniture.length, 0);
    assert.deepEqual(entry.surfaceMetroEvidence, [exit]);
    group.traverse(o => assert.ok(!o.isPointLight));
    const tactile = group.children.filter(o => o.material === m.tactile);
    assert.equal(tactile.length, 2);
    tactile.forEach((mesh, i) => {
      near(local(mesh).along, i ? p.landingLength - .22 : .18);
      near(local(mesh).lateral, 0);
      near(mesh.geometry.parameters.width, p.width - .35);
      near(mesh.geometry.parameters.depth, .16);
    });
    const beads = parts('glass-bead');
    assert.ok(beads.length > 0);
    for (const bead of beads) {
      assert.ok(Math.abs(local(bead).lateral) - bead.geometry.parameters.width / 2 > (p.width - .35) / 2);
    }
    for (const mesh of [...parts('rail-cap'), ...parts('glass-channel')]) {
      const front = local(mesh, -.5).along - mesh.geometry.parameters.height / 2;
      assert.ok(front > local(tactile[1], .5).along);
    }
    const stairPosts = 1 + Math.floor((p.length - p.landingLength) / 1.8);
    const panels = Math.ceil(p.length / 2);
    const sidePosts = Math.floor(panels / 2) + 1;
    // Six continuous guards, paired posts and panels, one terminal wall.
    assert.equal(entry.furniture.length, 7 + 2 * (stairPosts + panels + sidePosts));
    assert.equal(entry.walkConnections.length, 1);
    near(entry.walkConnections[0].width, 1.72 * p.width / 6.4);
  }
});
