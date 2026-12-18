import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createFoodPlay } from '../src/food-play.mjs';
import { makeBlockPerson, FOOD_HAND_PRIORITY } from '../src/character.mjs';
import {
  FOOD_ACTION_TIMINGS,
  MILK_TEA_CUP_PROFILES,
  normalizeFoodPropSpec,
} from '../src/character-food-props.mjs';

function collectMeshes(root) {
  const meshes = [];
  root.traverse((node) => {
    if (node.isMesh) meshes.push(node);
  });
  return meshes;
}

function countPointLights(root) {
  let count = 0;
  root.traverse((node) => {
    if (node.isPointLight) count += 1;
  });
  return count;
}

function worldBoxOf(node) {
  return new THREE.Box3().setFromObject(node);
}

test('milk tea cup sizes scale proportionally and reflect hot/cold and toppings with 0 PointLights', () => {
  const person = makeBlockPerson();
  const hand = person.root.getObjectByName('street-life-hand');
  const dims = {};

  for (const cupSize of ['medium', 'large', 'bucket']) {
    person.setFoodHeld({
      id: 'milk-tea',
      heldVisual: 'tea-cup',
      biteCount: MILK_TEA_CUP_PROFILES[cupSize].cupSize === 'bucket' ? 5 : (cupSize === 'large' ? 4 : 3),
      steam: 0,
      selections: ['brown-pearl', 'cheese-foam', 'pecan'],
      milkTea: {
        cupSize,
        ice: 'normal',
        isHot: false,
        sweetness: 'half',
        toppings: ['brown-pearl', 'cheese-foam', 'pecan'],
        sipCount: cupSize === 'bucket' ? 5 : (cupSize === 'large' ? 4 : 3),
      },
    }, 'held');
    person.pose({ mode: 'idle', dt: 0.016 });
    person.root.updateMatrixWorld(true);

    const cupBody = hand.getObjectByName('milk-tea-cup-body');
    assert.ok(cupBody, `cup body exists for ${cupSize}`);
    dims[cupSize] = {
      width: cupBody.geometry.parameters.width,
      height: cupBody.geometry.parameters.height,
      hasHandle: Boolean(hand.getObjectByName('milk-tea-bucket-handle-top')),
      hasIce: Boolean(hand.getObjectByName('milk-tea-ice')),
      hasPearl: Boolean(hand.getObjectByName('milk-tea-pearl')),
      hasFoam: Boolean(hand.getObjectByName('milk-tea-foam')),
      hasPecan: Boolean(hand.getObjectByName('milk-tea-pecan')),
    };
    assert.equal(countPointLights(person.root), 0);
  }

  assert.ok(dims.medium.width < dims.large.width && dims.large.width < dims.bucket.width);
  assert.ok(dims.medium.height < dims.large.height && dims.large.height < dims.bucket.height);
  assert.equal(dims.medium.hasHandle, false);
  assert.equal(dims.large.hasHandle, false);
  assert.equal(dims.bucket.hasHandle, true);
  assert.ok(dims.medium.hasIce && dims.medium.hasPearl && dims.medium.hasFoam && dims.medium.hasPecan);

  // Hot milk tea gets insulated sleeve + steam, no ice
  person.setFoodHeld({
    id: 'milk-tea',
    heldVisual: 'tea-cup',
    biteCount: 3,
    steam: 1,
    selections: ['taro-paste'],
    milkTea: { cupSize: 'medium', ice: 'hot', isHot: true, sweetness: 'seven', toppings: ['taro-paste'], sipCount: 3 },
  }, 'held');
  assert.ok(hand.getObjectByName('milk-tea-sleeve'));
  assert.ok(hand.getObjectByName('milk-tea-steam-a'));
  assert.ok(hand.getObjectByName('milk-tea-taro'));
  assert.equal(hand.getObjectByName('milk-tea-ice'), undefined);
  assert.equal(countPointLights(person.root), 0);
  person.disposeFoodProps();
});

test('milk tea raise -> sip -> lower timeline aligns straw tip to mouth without face clipping or wrist flip across body morphs', () => {
  const morphs = [
    undefined,
    { height: 148, build: -35, shoulders: -45, head: 40, legs: -15 },
    { height: 202, build: 55, shoulders: 40, head: -20, legs: 35 },
  ];

  for (const bodyMorph of morphs) {
    for (const cupSize of ['medium', 'large', 'bucket']) {
      const person = makeBlockPerson(bodyMorph ? { playerAppearance: { bodyMorph } } : {});
      const foodPlay = createFoodPlay({
        onChange: (state, event) => person.syncFoodPlay(state, event),
      });
      foodPlay.hold({ id: 'milk-tea', cupSize, ice: 'less', sweetness: 'half', toppings: ['brown-pearl'] });
      const initialBites = foodPlay.getState().held.biteCount;

      person.pose({ mode: 'idle', dt: 0.016 });
      assert.equal(person.getFoodActionState().phase, 'hold');

      // Trigger first sip via WP12-06 foodPlay
      assert.equal(foodPlay.bite(), true);
      // Character layer never mutates foodPlay's bite count
      assert.equal(foodPlay.getState().held.biteCount, initialBites - 1);

      // Phase 1: raise
      person.pose({ mode: 'idle', dt: 0.15 });
      assert.equal(person.getFoodActionState().phase, 'raise');

      // Phase 2: sip (middle of sip phase)
      person.pose({ mode: 'idle', dt: 0.35 });
      assert.equal(person.getFoodActionState().phase, 'sip');
      person.root.updateMatrixWorld(true);

      const hand = person.root.getObjectByName('street-life-hand');
      const head = person.root.getObjectByName('head');
      const mouth = person.root.getObjectByName('mouth');
      const cupBody = hand.getObjectByName('milk-tea-cup-body');

      const headBox = worldBoxOf(head);
      const cupBox = worldBoxOf(cupBody);
      assert.equal(cupBox.intersectsBox(headBox), false, `cup must not intersect head (${cupSize})`);

      const mouthWorld = mouth.getWorldPosition(new THREE.Vector3());
      const anchorLocal = hand.userData.foodMeta.contactAnchor.clone();
      const strawTipWorld = hand.localToWorld(anchorLocal);
      const tipToMouth = strawTipWorld.distanceTo(mouthWorld);
      assert.ok(strawTipWorld.z < mouthWorld.z - 0.015, `straw tip must stay in front of face (${cupSize})`);
      assert.ok(tipToMouth >= 0.02 && tipToMouth <= 0.16, `straw tip near mouth: ${tipToMouth.toFixed(4)}`);

      // No floating prop: bottom of cup stays close to right palm
      const rightPalmWorld = person.getContactPoints().hands[1];
      const cupBottomDist = Math.abs(cupBox.min.y - rightPalmWorld.y);
      assert.ok(cupBottomDist < 0.09, `cup sits in palm without floating: ${cupBottomDist.toFixed(4)}`);

      // No wrist flip: cup upright axis points upward
      const cupUp = new THREE.Vector3(0, 1, 0).applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()));
      assert.ok(cupUp.y > 0.85, `cup remains upright without wrist flip: up.y=${cupUp.y.toFixed(3)}`);

      // Phase 3: lower
      person.pose({ mode: 'idle', dt: 0.45 });
      assert.equal(person.getFoodActionState().phase, 'lower');

      // Complete action -> returns to hold
      person.pose({ mode: 'idle', dt: 0.50 });
      assert.equal(person.getFoodActionState().phase, 'hold');
      assert.equal(person.getFoodActionState().acting, false);

      person.disposeFoodProps();
    }
  }
});

test('sugar-oil baba sticky-pull, chew, and finish cadence animates off-hand skewer and sugar thread cleanly', () => {
  const person = makeBlockPerson();
  const foodPlay = createFoodPlay({
    onChange: (state, event) => person.syncFoodPlay(state, event),
  });
  foodPlay.hold({ id: 'sugar-oil-baba', selections: ['osmanthus'] });

  const hand = person.root.getObjectByName('street-life-hand');
  const offHand = person.root.getObjectByName('food-off-hand');
  assert.ok(hand.getObjectByName('baba-bowl-base'));
  assert.ok(hand.getObjectByName('baba-osmanthus-0'));

  // Bite 1: sticky-pull
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.10 });
  assert.equal(person.getFoodActionState().phase, 'pick');
  assert.equal(offHand.visible, true);
  assert.ok(offHand.getObjectByName('offhand-skewer-stick'));

  person.pose({ mode: 'idle', dt: 0.32 });
  assert.equal(person.getFoodActionState().phase, 'to-mouth');

  person.pose({ mode: 'idle', dt: 0.40 });
  assert.equal(person.getFoodActionState().phase, 'sticky-pull');
  assert.ok(offHand.getObjectByName('offhand-baba-sugar-thread'), 'sugar thread appears during sticky-pull');

  // Verify no face intersection at mouth
  person.root.updateMatrixWorld(true);
  const headBox = worldBoxOf(person.root.getObjectByName('head'));
  const biteBox = worldBoxOf(offHand.getObjectByName('offhand-baba-bite'));
  assert.equal(biteBox.intersectsBox(headBox), false, 'baba bite must not clip head');

  person.pose({ mode: 'idle', dt: 0.40 });
  assert.equal(person.getFoodActionState().phase, 'retract');
  person.pose({ mode: 'idle', dt: 0.50 });
  assert.equal(person.getFoodActionState().phase, 'hold');
  assert.equal(offHand.visible, false);

  // Bite 2: chew
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.65 });
  assert.equal(person.getFoodActionState().phase, 'chew');
  person.pose({ mode: 'idle', dt: 0.80 });

  // Bite 3: finish -> after action completes, prop is cleared and disposed
  foodPlay.bite();
  assert.equal(foodPlay.getState().heldState, 'finished');
  person.pose({ mode: 'idle', dt: 0.30 });
  assert.equal(person.getFoodActionState().acting, true);
  person.pose({ mode: 'idle', dt: 1.50 });
  assert.equal(person.getFoodActionState().acting, false);
  assert.equal(hand.children.length, 0);
  assert.equal(offHand.children.length, 0);
  assert.equal(countPointLights(person.root), 0);
});

test('spicy crayfish peel -> eat -> cleanup sequence tracks handsMessy/cleanedUp and switches off-hand props', () => {
  const person = makeBlockPerson();
  const foodPlay = createFoodPlay({
    onChange: (state, event) => person.syncFoodPlay(state, event),
  });
  foodPlay.hold({ id: 'spicy-crayfish', selections: ['shiso-spicy'] });

  const hand = person.root.getObjectByName('street-life-hand');
  const offHand = person.root.getObjectByName('food-off-hand');
  assert.ok(hand.getObjectByName('crayfish-box-base'));
  assert.ok(hand.getObjectByName('crayfish-shiso'));

  // Step 1: peel
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.10 });
  assert.equal(person.getFoodActionState().phase, 'pick');
  assert.equal(person.getFoodActionState().handsMessy, true);
  person.pose({ mode: 'idle', dt: 0.45 });
  assert.equal(person.getFoodActionState().phase, 'peel');
  assert.ok(offHand.getObjectByName('offhand-crayfish-shell'));

  // Verify box does not clip chest during peeling
  person.root.updateMatrixWorld(true);
  const chestBox = worldBoxOf(person.root.getObjectByName('shirt-body'));
  const boxBounds = worldBoxOf(hand.getObjectByName('crayfish-box-base'));
  assert.equal(boxBounds.intersectsBox(chestBox), false, 'crayfish tray must not clip torso');

  person.pose({ mode: 'idle', dt: 1.00 });
  assert.equal(person.getFoodActionState().phase, 'hold');

  // Step 2: eat
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.42 });
  assert.equal(person.getFoodActionState().phase, 'to-mouth');
  assert.ok(offHand.getObjectByName('offhand-crayfish-meat'));
  person.pose({ mode: 'idle', dt: 1.00 });

  // Step 3: cleanup
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.30 });
  assert.equal(person.getFoodActionState().phase, 'cleanup');
  assert.equal(person.getFoodActionState().handsMessy, false);
  assert.equal(person.getFoodActionState().cleanedUp, true);
  assert.ok(offHand.getObjectByName('offhand-tissue'));

  person.pose({ mode: 'idle', dt: 1.20 });
  assert.equal(person.getFoodActionState().acting, false);
  assert.equal(hand.children.length, 0);
  assert.equal(offHand.children.length, 0);
});

test('tofu-cup and noodle-bowl actions run pick -> to-mouth -> chew/slurp -> retract with off-hand utensils', () => {
  const person = makeBlockPerson();
  const foodPlay = createFoodPlay({
    onChange: (state, event) => person.syncFoodPlay(state, event),
  });
  const offHand = person.root.getObjectByName('food-off-hand');

  // Tofu cup
  foodPlay.hold({ id: 'stinky-tofu', selections: ['chili', 'cilantro', 'garlic-water'] });
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.40 });
  assert.equal(person.getFoodActionState().phase, 'to-mouth');
  assert.ok(offHand.getObjectByName('offhand-tofu-bite'));
  person.pose({ mode: 'idle', dt: 1.20 });

  // Noodle bowl
  foodPlay.hold({ id: 'rice-noodles', noodleStyle: 'flat', selections: ['chili-pork'] });
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.72 });
  assert.equal(person.getFoodActionState().phase, 'slurp');
  assert.ok(offHand.getObjectByName('offhand-chopstick-a'));
  assert.ok(offHand.getObjectByName('offhand-noodle-bundle'));
  person.pose({ mode: 'idle', dt: 0.90 });
  assert.equal(person.getFoodActionState().phase, 'hold');
  person.disposeFoodProps();
});

test('interrupt & restore clears props immediately and resumes remaining bites seamlessly', () => {
  const person = makeBlockPerson();
  const foodPlay = createFoodPlay({
    onChange: (state, event) => person.syncFoodPlay(state, event),
  });
  const hand = person.root.getObjectByName('street-life-hand');
  const offHand = person.root.getObjectByName('food-off-hand');

  foodPlay.hold({ id: 'milk-tea', cupSize: 'large', ice: 'less', sweetness: 'half', toppings: ['brown-pearl'] });
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.35 });
  assert.equal(person.getFoodActionState().phase, 'sip');
  const remainingBeforeInterrupt = foodPlay.getState().held.biteCount;

  // Interrupt mid-sip
  foodPlay.interrupt('dash');
  person.pose({ mode: 'idle', dt: 0.016 });
  assert.equal(person.getFoodActionState().heldState, 'interrupted');
  assert.equal(person.getFoodActionState().acting, false);
  assert.equal(hand.children.length, 0);
  assert.equal(offHand.children.length, 0);

  // Restore saved item with remaining bites
  foodPlay.restore({
    id: 'milk-tea',
    cupSize: 'large',
    ice: 'less',
    sweetness: 'half',
    toppings: ['brown-pearl'],
    biteCount: remainingBeforeInterrupt,
  });
  person.pose({ mode: 'idle', dt: 0.016 });
  assert.equal(person.getFoodActionState().phase, 'hold');
  assert.equal(person.getFoodActionState().cupSize, 'large');
  assert.ok(hand.getObjectByName('milk-tea-cup-body'));

  // Can continue sipping
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.35 });
  assert.equal(person.getFoodActionState().phase, 'sip');
  person.disposeFoodProps();
});

test('hand priority: cycling, swimming, jumping, and photo suspend food; food overrides umbrella and restores umbrella when cleared', () => {
  assert.deepEqual(FOOD_HAND_PRIORITY.slice(0, 8), [
    'cycling', 'swimming', 'jumping', 'photographing', 'street-toy', 'food-action', 'food-hold', 'umbrella',
  ]);

  const person = makeBlockPerson();
  const foodPlay = createFoodPlay({
    onChange: (state, event) => person.syncFoodPlay(state, event),
  });
  const hand = person.root.getObjectByName('street-life-hand');
  const offHand = person.root.getObjectByName('food-off-hand');

  // Rainy weather -> umbrella opens when hands are free
  person.pose({ mode: 'idle', dt: 0.016 });
  person.presentWeather({ open: true, quality: 'medium' });
  const umbrella = person.root.getObjectByName('player-umbrella');
  assert.ok(umbrella && umbrella.visible, 'umbrella opens when hands are free');

  // Holding food closes player umbrella
  foodPlay.hold({ id: 'sugar-oil-baba', selections: ['sesame'] });
  person.pose({ mode: 'idle', dt: 0.016 });
  assert.equal(umbrella.visible, false, 'food holding overrides rain umbrella');
  assert.equal(hand.visible, true);

  // Start eating action, then interrupt with bike, scooter, swim, jump, selfie
  foodPlay.bite();
  person.pose({ mode: 'idle', dt: 0.35 });
  assert.equal(person.getFoodActionState().acting, true);
  const elapsedBeforeSuppress = person.getFoodActionState().elapsed;

  for (const [mode, expectedReason, expectHandHidden] of [
    ['bike', 'cycling', true],
    ['scooter', 'cycling', true],
    ['swim', 'swimming', true],
    ['jump', 'jumping', true],
    ['selfie', 'photographing', false],
  ]) {
    person.pose({ mode, phase: 0.8, steer: 0.1, dt: 0.20 });
    const st = person.getFoodActionState();
    assert.equal(st.suspended, true, `${mode} suspends food action`);
    assert.equal(st.suspendedReason, expectedReason);
    assert.equal(st.elapsed, elapsedBeforeSuppress, `${mode} freezes eating timer`);
    assert.equal(offHand.visible, false, `${mode} hides off-hand food prop`);
    assert.equal(hand.visible, !expectHandHidden, `${mode} main hand visibility`);
    assert.equal(umbrella.visible, false, `${mode} keeps umbrella closed`);
  }

  // Returning to idle resumes action cleanly from frozen point
  person.pose({ mode: 'idle', dt: 0.10 });
  assert.equal(person.getFoodActionState().suspended, false);
  assert.equal(person.getFoodActionState().acting, true);
  assert.ok(person.getFoodActionState().elapsed > elapsedBeforeSuppress);
  assert.equal(hand.visible, true);

  // Stow clears food and automatically restores rain umbrella
  foodPlay.stow();
  person.pose({ mode: 'idle', dt: 0.016 });
  assert.equal(hand.children.length, 0);
  assert.equal(umbrella.visible, true, 'umbrella restores after food is stowed');
});

test('negative cases and complete geometry/material disposal leave zero leaked resources', () => {
  const person = makeBlockPerson();
  const hand = person.root.getObjectByName('street-life-hand');
  const offHand = person.root.getObjectByName('food-off-hand');

  // Invalid inputs never throw or corrupt state
  assert.equal(normalizeFoodPropSpec(null), null);
  assert.equal(normalizeFoodPropSpec('unknown-snack'), null);
  assert.equal(person.triggerFoodEvent(null), false);
  assert.equal(person.triggerFoodEvent({ type: 'unknown-event' }), false);
  assert.equal(person.triggerFoodEvent({ type: 'bite', heldVisual: 'unknown-snack' }), false);
  person.pose({ mode: 'idle', dt: Number.NaN });
  person.pose({ mode: 'idle', dt: -5 });
  assert.equal(person.getFoodActionState().phase, 'idle');

  // Build main + off-hand props, track dispose events on every geometry and material
  person.setFoodHeld({
    id: 'spicy-crayfish',
    heldVisual: 'spicy-crayfish',
    biteCount: 3,
    selections: ['garlic'],
  }, 'held');
  person.triggerFoodEvent({ type: 'bite', heldVisual: 'spicy-crayfish', stepKind: 'peel', handsMessy: true, remainingBites: 2 });
  person.pose({ mode: 'idle', dt: 0.35 });

  const propMeshes = [...collectMeshes(hand), ...collectMeshes(offHand)];
  assert.ok(propMeshes.length >= 8, 'both main tray and off-hand crayfish meshes exist');
  const geometries = new Set(propMeshes.map(m => m.geometry));
  const materials = new Set(propMeshes.map(m => m.material));
  let disposedGeo = 0;
  let disposedMat = 0;
  for (const g of geometries) g.addEventListener('dispose', () => { disposedGeo += 1; });
  for (const m of materials) m.addEventListener('dispose', () => { disposedMat += 1; });

  const removedCount = person.disposeFoodProps();
  assert.equal(removedCount, geometries.size);
  assert.equal(disposedGeo, geometries.size);
  assert.equal(disposedMat, materials.size);
  assert.equal(hand.children.length, 0);
  assert.equal(offHand.children.length, 0);
  assert.equal(countPointLights(person.root), 0);
  assert.ok(FOOD_ACTION_TIMINGS['tea-cup'].sip.length === 3);
});
