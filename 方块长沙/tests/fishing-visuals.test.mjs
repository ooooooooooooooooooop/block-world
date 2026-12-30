import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createFishingVisuals,
  FISHING_ROD_STYLES,
} from '../src/fishing-visuals.mjs';
import {
  makeBlockPerson,
  FISH_TROPHY_PALETTE,
  CHARACTER_BODY,
} from '../src/character.mjs';

function countPointLights(root) {
  let count = 0;
  root.traverse((node) => {
    if (node.isPointLight) count += 1;
  });
  return count;
}

function getRodTipY(rodMesh) {
  const pos = rodMesh.geometry.attributes.position;
  // Last ring of 4 vertices represents the rod tip.
  const start = pos.count - 4;
  let sumY = 0;
  for (let i = start; i < pos.count; i += 1) sumY += pos.getY(i);
  return sumY / 4;
}

test('fishing-visuals：闲置 0 DrawCall、0 PointLight、共享几何材质与零每帧重建 Mesh', () => {
  const scene = new THREE.Group();
  const visuals = createFishingVisuals({ parent: scene, maxActors: 4 });

  // Idle state: strictly 0 draw calls and 0 PointLight
  assert.equal(visuals.root.parent, scene);
  assert.equal(visuals.root.visible, false);
  assert.equal(visuals.getState().drawCalls, 0);
  assert.equal(visuals.getState().pointLights, 0);
  assert.equal(countPointLights(scene), 0);

  // Idle / seated / escaped phases stay hidden with 0 draw calls
  for (const phase of ['idle', 'seated', 'escaped']) {
    assert.equal(visuals.update('local', { origin: { x: 0, y: 30, z: 0 }, yaw: 0, phase }, 0.016), false);
    assert.equal(visuals.getState().drawCalls, 0);
  }

  // Activate local and remote peers on the same shared visual system
  assert.equal(visuals.update('local', {
    origin: { x: 0, y: 30, z: 0 },
    facing: { x: 0, z: -1 },
    water: { x: 0, y: 29.1, z: -5.2 },
    phase: 'waiting',
    rodSku: 'basic-rod',
    rod: { castProgress: 1, charge: 0, tension: 0.1, bend: 0.05, bobber: { lateralOffsetM: 0, heightOffsetM: 0, submerged: false } },
  }, 0.016), true);

  assert.equal(visuals.update('peer-1', {
    origin: { x: 3, y: 30, z: 0 },
    yaw: 0,
    fishing: { phase: 'waiting', rodSku: 'basic-rod', bend: 0.05, tension: 0.1, castProgress: 1, fishId: null, weightG: null },
  }, 0.016), true);

  assert.equal(visuals.getState().visibleActors, 2);
  assert.ok(visuals.getState().drawCalls > 0);
  assert.equal(countPointLights(scene), 0);

  const localRig = visuals.root.getObjectByName('fishing-rig-local');
  const peerRig = visuals.root.getObjectByName('fishing-rig-peer-1');
  const localRod = localRig.getObjectByName('fishing-rod');
  const peerRod = peerRig.getObjectByName('fishing-rod');
  const localLine = localRig.getObjectByName('fishing-line');
  const peerLine = peerRig.getObjectByName('fishing-line');
  const localBobber = localRig.getObjectByName('fishing-bobber');
  const peerBobber = peerRig.getObjectByName('fishing-bobber');
  const localLeap = localRig.getObjectByName('fishing-leap-fish');
  const peerLeap = peerRig.getObjectByName('fishing-leap-fish');

  // Shared geometries & materials across actors
  assert.equal(localRod.material, peerRod.material);
  assert.equal(localLine.material, peerLine.material);
  assert.equal(localBobber.geometry, peerBobber.geometry);
  assert.equal(localBobber.material, peerBobber.material);
  assert.equal(localLeap.geometry, peerLeap.geometry);
  assert.equal(localRod.geometry.attributes.position.usage, THREE.DynamicDrawUsage);
  assert.equal(localLine.geometry.attributes.position.usage, THREE.DynamicDrawUsage);

  // 60 frames of updates must NOT rebuild any Mesh or BufferGeometry
  const rodGeoBefore = localRod.geometry;
  const lineGeoBefore = localLine.geometry;
  for (let i = 0; i < 60; i += 1) {
    visuals.update('local', {
      origin: { x: 0, y: 30, z: 0 },
      facing: { x: 0, z: -1 },
      water: { x: 0, y: 29.1, z: -5.2 },
      phase: 'fighting',
      rodSku: 'elastic-rod',
      rod: { castProgress: 1, tension: 0.65, bend: 0.72 },
      catch: { id: 'common-carp', weightG: 1850 },
    }, 0.016);
  }
  assert.equal(localRig.getObjectByName('fishing-rod'), localRod);
  assert.equal(localRig.getObjectByName('fishing-line'), localLine);
  assert.equal(localRod.geometry, rodGeoBefore);
  assert.equal(localLine.geometry, lineGeoBefore);
  assert.equal(localRod.material.color.getHex(), FISHING_ROD_STYLES['fiberglass-rod'].color);

  visuals.dispose();
});

test('fishing-visuals：竿身 bend 弯曲、浮漂咬钩下沉、鱼跃、远端合成与隐藏/重入/槽位复用/销毁', () => {
  const ripples = [];
  const visuals = createFishingVisuals({ maxActors: 2, onRipple: (r) => ripples.push(r) });

  // Waiting with bend = 0
  visuals.update('local', {
    origin: { x: 0, y: 30, z: 0 },
    yaw: 0,
    water: { x: 0, y: 29.1, z: -5 },
    phase: 'waiting',
    rodSku: 'carbon-rod',
    bend: 0,
    tension: 0.05,
    castProgress: 1,
  }, 0.02);
  const rig = visuals.root.getObjectByName('fishing-rig-local');
  const rod = rig.getObjectByName('fishing-rod');
  const bobber = rig.getObjectByName('fishing-bobber');
  const leapFish = rig.getObjectByName('fishing-leap-fish');
  const heldFish = rig.getObjectByName('fishing-held-fish');

  const tipYRelaxed = getRodTipY(rod);
  const bobberYWaiting = bobber.position.y;
  assert.equal(ripples.length, 1, 'entering waiting emits initial splash ripple');

  // Fighting with high bend & tension: rod tip drops, bobber dips, fish leaps
  visuals.update('local', {
    origin: { x: 0, y: 30, z: 0 },
    yaw: 0,
    water: { x: 0, y: 29.1, z: -5 },
    phase: 'fighting',
    rodSku: 'carbon-rod',
    bend: 0.85,
    tension: 0.8,
    castProgress: 1,
    fishId: 'bighead-carp',
    weightG: 2600,
  }, 0.05);
  const tipYBent = getRodTipY(rod);
  assert.ok(tipYBent < tipYRelaxed - 0.5, `expected rod tip to bend downward: ${tipYBent} < ${tipYRelaxed}`);
  assert.ok(bobber.position.y < bobberYWaiting - 0.05, 'bobber should submerge during fighting');
  assert.equal(leapFish.visible, true);
  assert.equal(leapFish.material.color.getHex(), FISH_TROPHY_PALETTE['bighead-carp'].body);

  // Caught with showHeldFish
  visuals.update('local', {
    origin: { x: 0, y: 30, z: 0 },
    yaw: 0,
    phase: 'caught',
    fishId: 'catfish',
    weightG: 1400,
    showHeldFish: true,
  }, 0.02);
  assert.equal(heldFish.visible, true);
  assert.equal(heldFish.material.color.getHex(), FISH_TROPHY_PALETTE.catfish.body);

  // Remote peer without water synthesizes shoreline point along yaw (yaw = 0 -> -Z)
  visuals.update('peer-a', {
    origin: { x: 4, y: 30, z: 10 },
    yaw: 0,
    fishing: { phase: 'biting', rodSku: 'elastic-rod', bend: 0.3, tension: 0.25, castProgress: 1, fishId: null, weightG: null },
  }, 0.02);
  const peerRig = visuals.root.getObjectByName('fishing-rig-peer-a');
  const peerBobber = peerRig.getObjectByName('fishing-bobber');
  assert.equal(peerBobber.visible, true);
  assert.ok(peerBobber.position.z < 10 - 3, 'synthesized bobber should project forward along -Z');
  assert.ok(peerBobber.position.y < 30 - 0.7, 'synthesized bobber should sit near water level');

  // Hide one actor -> other remains visible; reclaim hidden slot when maxActors is full
  visuals.hide('peer-a');
  assert.equal(peerRig.visible, false);
  assert.equal(visuals.getState().visibleActors, 1);

  assert.equal(visuals.update('peer-b', {
    origin: { x: -2, y: 30, z: 10 },
    yaw: Math.PI / 2,
    fishing: { phase: 'waiting', rodSku: 'basic-rod', bend: 0, tension: 0, castProgress: 1, fishId: null, weightG: null },
  }, 0.02), true);
  assert.equal(visuals.getState().activeActors, 2, 'hidden rig slot should be reclaimed without exceeding maxActors');

  // Hide all -> 0 draw calls; re-enter -> reuses meshes without increasing meshCount
  const meshCountBefore = visuals.getState().meshCount;
  visuals.hide();
  assert.equal(visuals.root.visible, false);
  assert.equal(visuals.getState().drawCalls, 0);
  visuals.update('local', { origin: { x: 0, y: 30, z: 0 }, yaw: 0, phase: 'casting', castProgress: 0.4 }, 0.02);
  assert.equal(visuals.getState().meshCount, meshCountBefore);
  assert.ok(visuals.getState().drawCalls > 0);

  // Dispose is idempotent and blocks subsequent updates cleanly
  visuals.dispose();
  visuals.dispose();
  assert.equal(visuals.getState().disposed, true);
  assert.equal(visuals.getState().drawCalls, 0);
  assert.equal(visuals.update('local', { origin: { x: 0, y: 30, z: 0 }, yaw: 0, phase: 'waiting' }, 0.02), false);
  assert.equal(visuals.getState().drawCalls, 0);
});

test('fishing-visuals：updateAll 满池换人先回收离场槽位，新角色首帧不丢失', () => {
  const visuals = createFishingVisuals({ maxActors: 1 });
  const actorA = {
    actorId: 'peer-a',
    origin: { x: 0, y: 30, z: 0 },
    yaw: 0,
    fishing: { phase: 'waiting', rodSku: 'basic-rod', bend: 0, tension: 0, castProgress: 1, fishId: null, weightG: null },
  };
  const actorB = {
    actorId: 'peer-b',
    origin: { x: 4, y: 30, z: 2 },
    yaw: Math.PI / 2,
    fishing: { phase: 'fighting', rodSku: 'carbon-rod', bend: 0.6, tension: 0.5, castProgress: 1, fishId: 'common-carp', weightG: 1500 },
  };

  const visibleCounts = [];
  for (const frameEntries of [[actorA], [actorB], [actorB]]) {
    visuals.updateAll(frameEntries, 0.016);
    visibleCounts.push(visuals.getState().visibleActors);
  }

  assert.deepEqual(visibleCounts, [1, 1, 1]);
  assert.equal(visuals.getState().activeActors, 1);
  assert.equal(visuals.root.visible, true);
  assert.ok(visuals.root.getObjectByName('fishing-rig-peer-b')?.visible);

  visuals.dispose();
});

test('character fish-trophy：10 种鱼配色与重量缩放、未知鱼种安全回退、保持 6.692 头身比与七维捏脸', () => {
  const person = makeBlockPerson();
  const { root } = person;
  const hand = root.getObjectByName('street-life-hand');

  // Verify distinct canonical species & heldVisual aliases
  const expectedSpecies = [
    ['topmouth-culter', 'silver-culter'],
    ['mandarin-fish', 'spotted-mandarin-fish'],
    ['grass-carp', 'olive-grass-carp'],
    ['crucian-carp', 'bronze-crucian-carp'],
    ['common-carp', 'gold-common-carp'],
    ['silver-carp', 'pearl-silver-carp'],
    ['bighead-carp', 'mottled-bighead-carp'],
    ['catfish', 'dark-amur-catfish'],
    ['yellow-catfish', 'golden-yellow-catfish'],
    ['black-carp', 'ink-black-carp'],
  ];
  assert.equal(Object.keys(FISH_TROPHY_PALETTE).length, expectedSpecies.length);
  const bodyColors = new Set();
  for (const [speciesId, heldVisual] of expectedSpecies) {
    person.setStreetProp('fish-trophy', { fishId: speciesId, weightG: 600 });
    const hexById = hand.children[0].material.color.getHex();
    assert.equal(hexById, FISH_TROPHY_PALETTE[speciesId].body);
    bodyColors.add(hexById);

    person.setStreetProp(heldVisual, { weightG: 600 });
    assert.equal(hand.children[0].material.color.getHex(), hexById, `alias ${heldVisual} should match ${speciesId}`);
  }
  assert.equal(bodyColors.size, expectedSpecies.length, 'all fish species must have distinct body colors');

  // Weight scaling: heavier fish produces a larger mesh than lighter fish
  person.setStreetProp('fish-trophy', { fishId: 'grass-carp', weightG: 120 });
  const lightWidth = hand.children[0].geometry.parameters.width;
  person.setStreetProp('fish-trophy', { fishId: 'grass-carp', weightG: 3200 });
  const heavyWidth = hand.children[0].geometry.parameters.width;
  assert.ok(heavyWidth > lightWidth * 1.4, `expected heavy fish (${heavyWidth}) to scale larger than light fish (${lightWidth})`);

  // Unknown species & invalid weight safely fall back without throwing
  person.setStreetProp('fish-trophy', { fishId: 'unknown-river-monster', weightG: -50 });
  assert.equal(hand.children[0].material.color.getHex(), 0x8eb8b2);
  assert.equal(hand.userData.fishTrophy.speciesId, null);
  assert.equal(hand.userData.fishTrophy.weightScale, 1);

  // Clear prop, verify 6.692 head-to-body ratio and 7-dimension face appearance stay intact
  person.setStreetProp(null);
  person.setPlayerAppearance({ skinTone: 2, hairStyle: 3, hairColor: 1, eyeShape: 2, eyeSpacing: 1, mouthShape: 2, shirtColor: 4 });
  root.updateMatrixWorld(true);
  const ratio = CHARACTER_BODY.crownY / CHARACTER_BODY.headHeight;
  assert.ok(Math.abs(ratio - 6.6923076923) < 1e-4, `head-to-body ratio should remain ~6.692, got ${ratio}`);
  assert.equal(root.getObjectByName('eye-white').scale.y, 1.32);
  assert.equal(root.getObjectByName('mouth').scale.y, 2.3);
  assert.equal(countPointLights(root), 0);
});
