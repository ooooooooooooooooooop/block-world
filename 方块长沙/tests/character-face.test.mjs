import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  makeBlockPerson,
  CHARACTER_PART_BUDGET,
  CHARACTER_SURFACE_PART_LIMITS,
  EXPRESSION_TRANSFORMS,
} from '../src/character.mjs';
import { FACE_PIXEL_GRIDS, sampleFaceFrame } from '../src/social-emotes.mjs';
import { createPixelPalette } from '../src/pixel-surfaces.mjs';
import { createPeopleBatch } from '../src/people-batch.mjs';
import {
  citizenAppearance,
  npcStreetAccessory,
  NPC_STREET_ACCESSORIES,
} from '../src/shared-people-visuals.mjs';

function collectMeshes(root) {
  const list = [];
  root.traverse((node) => {
    if (node.isMesh) list.push(node);
  });
  return list;
}

function releasePerson(root) {
  const parts = collectMeshes(root);
  for (const part of parts) part.geometry.dispose();
  for (const mat of new Set(parts.map((part) => part.material))) mat.dispose();
}

function snapshotFace(root) {
  const parts = collectMeshes(root).filter((m) =>
    m.name === 'eye-white' || m.name === 'eye-pupil' || m.name === 'mouth',
  );
  return parts.map((m) => ({
    name: m.name,
    position: m.position.toArray(),
    scale: m.scale.toArray(),
    rotation: [m.rotation.x, m.rotation.y, m.rotation.z],
    material: m.material,
    color: m.material.color.getHex(),
    surface: m.material.userData.pixelSurface,
    visible: m.visible,
    renderEnabled: m.userData.renderEnabled ?? true,
  }));
}

test('EXPRESSION_TRANSFORMS covers all 8 eyes and 8 mouths from FACE_PIXEL_GRIDS with distinct transforms', () => {
  const eyeKeys = Object.keys(FACE_PIXEL_GRIDS.eyes);
  const mouthKeys = Object.keys(FACE_PIXEL_GRIDS.mouth);
  assert.equal(eyeKeys.length, 8);
  assert.equal(mouthKeys.length, 8);
  assert.deepEqual(Object.keys(EXPRESSION_TRANSFORMS.eyes).sort(), [...eyeKeys].sort());
  assert.deepEqual(Object.keys(EXPRESSION_TRANSFORMS.mouth).sort(), [...mouthKeys].sort());

  const person = makeBlockPerson();
  const eyeSnapshots = new Set();
  for (const eyes of eyeKeys) {
    person.setFaceExpression({ eyes, mouth: 'neutral', blink: false });
    const snap = snapshotFace(person.root);
    for (const part of snap) {
      assert.equal(part.surface, 'flat');
      assert.ok(part.position.every(Number.isFinite));
      assert.ok(part.scale.every(Number.isFinite));
      assert.ok(part.rotation.every(Number.isFinite));
    }
    eyeSnapshots.add(JSON.stringify(snap.map((p) => ({ ...p, material: p.material.uuid }))));
  }
  assert.equal(eyeSnapshots.size, eyeKeys.length);

  const mouthSnapshots = new Set();
  for (const mouth of mouthKeys) {
    person.setFaceExpression({ eyes: 'neutral', mouth, blink: false });
    const snap = snapshotFace(person.root);
    for (const part of snap) {
      assert.equal(part.surface, 'flat');
    }
    mouthSnapshots.add(JSON.stringify(snap.map((p) => ({ ...p, material: p.material.uuid }))));
  }
  assert.equal(mouthSnapshots.size, mouthKeys.length);
  releasePerson(person.root);
});

test('setFaceExpression(null) restores baseline deeply, including NPCs with frames and iris colors', () => {
  const surfaces = createPixelPalette();
  const player = makeBlockPerson({ surfaces });
  const playerBaseline = snapshotFace(player.root);
  player.setFaceExpression({ eyes: 'happy', mouth: 'grin', blink: false });
  assert.notDeepEqual(snapshotFace(player.root), playerBaseline);
  player.setFaceExpression(null);
  assert.deepEqual(snapshotFace(player.root), playerBaseline);

  const npc = makeBlockPerson({
    isNpc: true,
    variant: 3,
    surfaces,
    appearance: {
      frames: '#3B322C',
      customColors: { iris: '#2a4d69' },
    },
  });
  const npcBaseline = snapshotFace(npc.root);
  for (const frame of [
    { eyes: 'squint', mouth: 'smirk', blink: false },
    { eyes: 'heart', mouth: 'slurp', blink: false },
    { eyes: 'happy', mouth: 'open', blink: true },
  ]) {
    npc.setFaceExpression(frame);
    npc.setFaceExpression(null);
    assert.deepEqual(snapshotFace(npc.root), npcBaseline);
  }
  releasePerson(player.root);
  releasePerson(npc.root);
  surfaces.dispose();
});

test('baseline consistency: neutral expression matches default face without new parts or lights', () => {
  const person = makeBlockPerson();
  const beforeCount = collectMeshes(person.root).length;
  const baseline = snapshotFace(person.root);
  person.setFaceExpression({ eyes: 'neutral', mouth: 'neutral', blink: false });
  assert.deepEqual(snapshotFace(person.root), baseline);
  person.setFaceExpression(null);
  assert.deepEqual(snapshotFace(person.root), baseline);
  assert.equal(collectMeshes(person.root).length, beforeCount);
  assert.equal(person.root.getObjectsByProperty('isPointLight', true).length, 0);
  releasePerson(person.root);
});

test('customization -> expression -> re-customization -> restore chain preserves and re-applies expressions', () => {
  const person = makeBlockPerson({
    playerAppearance: { eyeShape: 0, eyeSpacing: 0, mouthShape: 0 },
  });
  person.setPlayerAppearance({ eyeShape: 1, eyeSpacing: 2, mouthShape: 1 });
  const face1Baseline = snapshotFace(person.root);

  person.setFaceExpression({ eyes: 'heart', mouth: 'grin', blink: false });
  const exprOnFace1 = snapshotFace(person.root);
  assert.notDeepEqual(exprOnFace1, face1Baseline);

  assert.equal(person.setPlayerAppearance({ eyeShape: 2, eyeSpacing: 1, mouthShape: 2 }), true);
  const exprOnFace2 = snapshotFace(person.root);
  assert.notDeepEqual(exprOnFace2, exprOnFace1);
  // Heart pupil color and grin mouth color remain active after re-customization.
  const pupils = exprOnFace2.filter((p) => p.name === 'eye-pupil');
  const mouth = exprOnFace2.find((p) => p.name === 'mouth');
  assert.ok(pupils.every((p) => p.color === 0xe0475b));
  assert.equal(mouth.color, 0x8c2d38);

  person.setFaceExpression(null);
  const freshFace2 = makeBlockPerson({
    playerAppearance: { eyeShape: 2, eyeSpacing: 1, mouthShape: 2 },
  });
  const expectedFace2 = snapshotFace(freshFace2.root);
  assert.deepEqual(
    snapshotFace(person.root).map((p) => ({ ...p, material: null })),
    expectedFace2.map((p) => ({ ...p, material: null })),
  );

  releasePerson(person.root);
  releasePerson(freshFace2.root);
});

test('updateFace produces deterministic auto-blink when idle and yields to active expressions', () => {
  const a = makeBlockPerson({ isNpc: true, variant: 17 });
  const b = makeBlockPerson({ isNpc: true, variant: 17 });
  const sawBlink = [];
  for (let i = 0; i < 600; i++) {
    const t = i * 0.01;
    a.updateFace(t);
    b.updateFace(t);
    assert.deepEqual(
      snapshotFace(a.root).map((p) => ({ ...p, material: null })),
      snapshotFace(b.root).map((p) => ({ ...p, material: null })),
    );
    const pupil = a.root.getObjectByName('eye-pupil');
    if (pupil.userData.renderEnabled === false) sawBlink.push(t);
  }
  assert.ok(sawBlink.length > 0 && sawBlink.length < 600);

  // Active expression overrides updateFace.
  a.setFaceExpression({ eyes: 'wide', mouth: 'o', blink: false });
  const wideSnap = snapshotFace(a.root);
  a.updateFace(sawBlink[0]);
  assert.deepEqual(snapshotFace(a.root), wideSnap);

  // NaN / negative timeS guard.
  a.setFaceExpression(null);
  a.updateFace(Number.NaN);
  a.updateFace(-5);
  for (const part of snapshotFace(a.root)) {
    assert.ok(part.position.every(Number.isFinite));
    assert.ok(part.scale.every(Number.isFinite));
  }

  // sampleFaceFrame integration works end-to-end.
  const sampled = sampleFaceFrame('wave', 0.25, 17);
  a.setFaceExpression(sampled);
  assert.ok(snapshotFace(a.root).every((p) => p.surface === 'flat'));

  releasePerson(a.root);
  releasePerson(b.root);
});

test('joint overlaps and thumbs fit within budgets and street props work cleanly', () => {
  const player = makeBlockPerson();
  const sleeveCuff = player.root.getObjectByName('sleeve-cuff');
  const trouserCuff = player.root.getObjectByName('trouser-cuff');
  sleeveCuff.geometry.computeBoundingBox();
  trouserCuff.geometry.computeBoundingBox();
  assert.ok(sleeveCuff.position.y + sleeveCuff.geometry.boundingBox.max.y >= 0.035);
  assert.ok(trouserCuff.position.y + trouserCuff.geometry.boundingBox.max.y >= 0.04);
  const thumbs = collectMeshes(player.root).filter((m) => m.name === 'thumb');
  assert.equal(thumbs.length, 2);
  for (const thumb of thumbs) {
    assert.equal(thumb.material.userData.pixelSurface, 'skin');
  }

  player.setStreetProp('milk-tea-bag');
  assert.equal(player.root.getObjectByName('street-life-hand').children.length, 3);
  player.setStreetProp('folded-umbrella');
  assert.equal(player.root.getObjectByName('street-life-hand').children.length, 2);
  player.setStreetProp(null);
  assert.equal(player.root.getObjectByName('street-life-hand').children.length, 0);
  releasePerson(player.root);
});

test('2000 NPC variants stay within part budgets, BoxGeometry, surface limits, and batch cleanly', () => {
  const surfaces = createPixelPalette();
  const batch = createPeopleBatch({ surfaces, maxPeople: 40, idOf: (a) => a.id });
  const accessoryCounts = new Map();
  let withAccessory = 0;
  let actors = [];

  for (let seed = 0; seed < 2000; seed++) {
    const acc = npcStreetAccessory(seed);
    if (acc) {
      withAccessory++;
      accessoryCounts.set(acc, (accessoryCounts.get(acc) ?? 0) + 1);
    }
    const appearance = citizenAppearance(seed);
    const person = makeBlockPerson({ isNpc: true, variant: seed, appearance, surfaces });
    const parts = collectMeshes(person.root);
    assert.ok(parts.length <= CHARACTER_PART_BUDGET, `seed ${seed} parts=${parts.length}`);
    assert.equal(person.root.getObjectsByProperty('isPointLight', true).length, 0);

    const counts = Object.create(null);
    for (const part of parts) {
      assert.ok(part.geometry instanceof THREE.BoxGeometry, `${seed}:${part.name}`);
      const kind = part.material.userData.pixelSurface;
      assert.ok(Object.hasOwn(CHARACTER_SURFACE_PART_LIMITS, kind), `${seed}:${kind}`);
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    for (const [kind, count] of Object.entries(counts)) {
      assert.ok(count <= CHARACTER_SURFACE_PART_LIMITS[kind], `seed ${seed} ${kind}=${count}`);
    }

    person.pose({ mode: 'walk', speed: 1.3, phase: (seed % 8) * 0.4, umbrellaOpen: seed % 3 === 0 });
    person.root.updateMatrixWorld(true);
    actors.push({ ...person, id: seed, parts });

    if (actors.length === 40) {
      assert.doesNotThrow(() => batch.update(actors));
      for (const actor of actors) releasePerson(actor.root);
      actors = [];
    }
  }

  const rate = withAccessory / 2000;
  assert.ok(rate >= 0.15 && rate <= 0.25, `accessory rate ${rate}`);
  for (const kind of NPC_STREET_ACCESSORIES) {
    assert.ok((accessoryCounts.get(kind) ?? 0) > 0, `missing accessory ${kind}`);
  }

  batch.dispose();
  batch.dispose();
  surfaces.dispose();
});
