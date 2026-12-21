import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {classifyRelativeDirection, describeNearestInteractableHint} from '../src/nearby-interaction.mjs';

test('classifyRelativeDirection maps all cardinal and diagonal directions using world yaw', () => {
  // yaw = 0: forward = (0, -1), right = (1, 0)
  assert.equal(classifyRelativeDirection(0, -10, 0), '正前方');
  assert.equal(classifyRelativeDirection(10, -10, 0), '右前方');
  assert.equal(classifyRelativeDirection(-10, -10, 0), '左前方');
  assert.equal(classifyRelativeDirection(10, 0, 0), '右侧');
  assert.equal(classifyRelativeDirection(-10, 0, 0), '左侧');
  assert.equal(classifyRelativeDirection(0, 10, 0), '身后');

  // yaw = +PI/2: forward = (1, 0), right = (0, 1)
  const east = Math.PI / 2;
  assert.equal(classifyRelativeDirection(10, 0, east), '正前方');
  assert.equal(classifyRelativeDirection(0, 10, east), '右侧');
  assert.equal(classifyRelativeDirection(0, -10, east), '左侧');
  assert.equal(classifyRelativeDirection(-10, 0, east), '身后');

  // yaw = PI: forward = (0, 1), right = (-1, 0)
  assert.equal(classifyRelativeDirection(0, 10, Math.PI), '正前方');
  assert.equal(classifyRelativeDirection(-10, 0, Math.PI), '右侧');
  assert.equal(classifyRelativeDirection(10, 0, Math.PI), '左侧');
  assert.equal(classifyRelativeDirection(0, -10, Math.PI), '身后');

  // yaw = -PI/2: forward = (-1, 0), right = (0, -1)
  const west = -Math.PI / 2;
  assert.equal(classifyRelativeDirection(-10, 0, west), '正前方');
  assert.equal(classifyRelativeDirection(0, -10, west), '右侧');
  assert.equal(classifyRelativeDirection(0, 10, west), '左侧');
  assert.equal(classifyRelativeDirection(10, 0, west), '身后');
});

test('describeNearestInteractableHint guides toward nearest NPC with direction and distance', () => {
  const player = {x: 0, y: 0, z: 0, yaw: 0};
  const npcs = [
    {root: {position: {x: 16, y: 0, z: -16}, parent: {}}},
  ];
  const desktop = describeNearestInteractableHint({player, npcs, touch: false});
  assert.match(desktop, /右前方约 23 米有位路人/);
  assert.match(desktop, /E/);
  assert.doesNotMatch(desktop, /步行路径/);

  const touch = describeNearestInteractableHint({player, npcs, touch: true});
  assert.match(touch, /右前方约 23 米有位路人/);
  assert.doesNotMatch(touch, /\bE\b/);
});

test('describeNearestInteractableHint tells player to turn around when target is behind within 4m', () => {
  const player = {x: 0, y: 0, z: 0, yaw: 0};
  const npcMsg = describeNearestInteractableHint({
    player,
    npcs: [{root: {position: {x: 0, y: 0, z: 2.5}, parent: {}}}],
  });
  assert.match(npcMsg, /身后就有位路人，转身即可互动/);

  const spotMsg = describeNearestInteractableHint({
    player,
    streetSpots: [{x: 0, y: 0, z: 3, mounted: true}],
  });
  assert.match(spotMsg, /身后就有街头摊位，转身即可互动/);
});

test('describeNearestInteractableHint excludes unmounted, different-level, decorative, and out-of-range targets', () => {
  const player = {x: 0, y: 0, z: 0, yaw: 0};
  const msg = describeNearestInteractableHint({
    player,
    npcs: [
      {root: {position: {x: 0, y: 0, z: -5}, parent: null}},
      {mounted: false, root: {position: {x: 0, y: 0, z: -6}, parent: {}}},
      {root: {position: {x: 0, y: 6, z: -5}, parent: {}}},
      {root: {position: {x: 0, y: 0, z: -95}, parent: {}}},
    ],
    streetSpots: [
      {x: 0, y: 0, z: -4, mounted: false},
      {x: 0, y: 0, z: -4, decorative: true},
      {x: 0, y: 5, z: -4, mounted: true},
      {x: 0, y: 0, z: -120, mounted: true},
    ],
    touch: false,
  });
  assert.equal(msg, '走近一位路人，再按 E 打个招呼。');

  const touchFallback = describeNearestInteractableHint({player, npcs: [], streetSpots: [], touch: true});
  assert.doesNotMatch(touchFallback, /\bE\b/);
});

test('describeNearestInteractableHint prefers nearer mounted street spot over farther NPC', () => {
  const player = {x: 0, y: 0, z: 0, yaw: 0};
  const msg = describeNearestInteractableHint({
    player,
    npcs: [{root: {position: {x: 0, y: 0, z: -40}, parent: {}}}],
    streetSpots: [{x: -10, y: 0, z: -10, mounted: true}],
    touch: true,
  });
  assert.match(msg, /左前方约 14 米有街头摊位/);
  assert.doesNotMatch(msg, /\bE\b/);
});

test('world.mjs spawn logic allows forward 12-32m pedestrians on the anchor chunk', () => {
  const src = fs.readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');
  assert.match(src, /const isAnchorChunk=entry\.key===keyAt\(anchor\.x,anchor\.z\);/);
  assert.match(src, /if\(sameLevel&&distSq<6\*6\)continue;/);
  assert.match(src, /inForwardVisible=isAnchorChunk&&!cached&&sameLevel&&distSq>=12\*12&&distSq<=32\*32/);
  assert.match(src, /let anchorForwardPlaced=0;/);
  assert.match(src, /if\(!isAnchorChunk\|\|anchorForwardPlaced>=2\)break;/);
  assert.match(src, /if\(isAnchorChunk&&spawnInForwardVisible\)anchorForwardPlaced\+\+;/);
  assert.doesNotMatch(src, /if\(!isAnchorChunk\|\|npcs\.length-namedCount>=2\)break;/);
  assert.match(src, /describeNearestInteractableHint\(\{player,npcs,streetSpots,touch\}\)/);
});
