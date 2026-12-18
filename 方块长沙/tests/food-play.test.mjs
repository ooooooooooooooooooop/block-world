import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
  BABA_GLAZES,
  CRAYFISH_FLAVORS,
  createFoodPlay,
  describeBabaGlaze,
  describeCrayfishFlavor,
  describeMilkTeaCup,
  FOOD_ITEM_KINDS,
  FOOD_PLAY_RADIUS,
  FOOD_RECIPES,
  getFoodConsumeAction,
  MILK_TEA_CUP_OPTIONS,
  NOODLE_STYLES,
} from '../src/food-play.mjs';

const {spots} = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const tofu = spots.find(spot => spot.interactionKind === 'food-stinky-tofu');
const noodles = spots.find(spot => spot.interactionKind === 'food-noodles');
const at = (spot, offset = 0) => ({x: spot.x + offset, z: spot.z});

function observedPlay() {
  const events = [];
  const play = createFoodPlay({onChange: (state, event) => events.push({state, event})});
  return {play, events, latest: () => events.at(-1)};
}

test('idle and invalid actions have no side effects', () => {
  const {play, events} = observedPlay();
  const idle = play.getState();
  assert.equal(idle.phase, 'idle');
  assert.equal(idle.stallId, null);
  assert.equal(idle.held, null);
  assert.equal(play.start({...tofu, interactionKind: 'toString'}, at(tofu)), false);
  assert.equal(play.start(spots.find(spot => spot.kind === 'tea'), at(tofu)), false);
  assert.equal(play.start(tofu, at(tofu, 4.51)), false);
  assert.equal(play.start(tofu, {x: Infinity, z: 0}), false);
  assert.equal(play.start({...tofu, x: NaN}, at(tofu)), false);
  assert.equal(play.start(noodles, at(noodles), {noodleStyle: 'wide'}), false);
  assert.equal(play.update(1, at(tofu)), false);
  assert.equal(play.select('chili'), false);
  assert.equal(play.serve(), false);
  assert.equal(play.bite(), false);
  assert.equal(play.exit(), false);
  assert.equal(play.getState(), idle);
  assert.deepEqual(events, []);
});

test('tofu sizzles, shows heat progress and allows optional seasoning before serving', () => {
  const {play, latest} = observedPlay();
  assert.equal(play.start(tofu, at(tofu)), true);
  const frying = play.getState();
  assert.equal(latest().state, frying);
  assert.equal(latest().event.sound, 'tofu-sizzle');
  assert.equal(frying.phase, 'frying');
  assert.equal(frying.interactionKind, 'food-stinky-tofu');
  assert.equal(frying.progress, 0);
  assert.equal(frying.effects.lightbox, 'warm');
  assert.equal(frying.effects.counter, 'frying');
  assert.equal(play.select('chili'), false);
  assert.equal(play.serve(), false);
  assert.equal(play.start(tofu, at(tofu)), false);
  play.update(1.5, at(tofu));
  const half = play.getState();
  assert.equal(half.progress, .5);
  assert.ok(half.effects.steam > frying.effects.steam);
  assert.ok(half.effects.bubbleRate > frying.effects.bubbleRate);
  play.update(1.5, at(tofu));
  assert.equal(play.getState().phase, 'seasoning');
  assert.equal(play.getState().progress, 1);
  assert.equal(play.getState().effects.bubbleRate, 0);
  assert.deepEqual(play.getState().choices.map(choice => choice.id), ['garlic-water', 'chili', 'cilantro']);
  assert.equal(play.select('shredded-pork'), false);
  play.select('garlic-water');
  play.select('chili');
  play.select('cilantro');
  play.select('chili');
  assert.equal(play.update(600, at(tofu)), false);
  assert.equal(play.serve(), true);
  assert.equal(play.getState().phase, 'served');
  assert.equal(play.serve(), false);
  assert.deepEqual(play.getState().held, {
    id: 'stinky-tofu', labelZh: '臭豆腐', labelEn: 'Stinky tofu', heldVisual: 'tofu-cup',
    biteCount: 3, steam: 1, noodleStyle: null, selections: ['garlic-water', 'cilantro'],
    intact: true, partiallyConsumed: false,
  });
  assert.ok(latest().event.bubble.zh);
  assert.ok(latest().event.bubble.en);
});

for (const {id: style} of NOODLE_STYLES) {
  test(`${style} noodles boil and can be served with the chosen topping`, () => {
    const {play, latest} = observedPlay();
    assert.equal(play.start(noodles, at(noodles), {noodleStyle: style}), true);
    assert.equal(play.getState().phase, 'boiling');
    assert.equal(play.getState().noodleStyle, style);
    assert.equal(latest().event.sound, 'noodles-simmer');
    play.update(1, at(noodles));
    assert.equal(play.getState().progress, .5);
    play.update(10, at(noodles));
    assert.equal(play.getState().phase, 'topping');
    assert.equal(play.getState().progress, 1);
    assert.deepEqual(play.getState().choices.map(choice => choice.id), ['chili-pork', 'shredded-pork', 'pickled-long-beans']);
    assert.equal(play.select('garlic-water'), false);
    assert.equal(play.select('chili-pork'), true);
    assert.equal(play.select('shredded-pork'), true);
    assert.equal(play.select('pickled-long-beans'), true);
    assert.equal(play.select('pickled-long-beans'), false);
    assert.equal(play.serve(), true);
    const {held} = play.getState();
    assert.equal(held.heldVisual, 'noodle-bowl');
    assert.equal(held.noodleStyle, style);
    assert.deepEqual(held.selections, ['pickled-long-beans']);
    assert.ok(latest().event.bubble.zh);
    assert.ok(latest().event.bubble.en);
  });
}

for (const stall of [tofu, noodles]) {
  for (const [stage, time] of [['cooking', 0], ['dressing', 3], ['served', 3]]) {
    test(`${stall.id} can exit ${stage} manually or by walking beyond 4.5 m`, () => {
      const {play, latest} = observedPlay();
      for (const reason of ['manual', 'distance']) {
        assert.equal(play.start(stall, at(stall, FOOD_PLAY_RADIUS)), true);
        play.update(time, at(stall, FOOD_PLAY_RADIUS));
        if (stage === 'served') play.serve();
        const {held, phase} = play.getState();
        assert.equal(phase, stage === 'served' ? 'served' : stall === tofu
          ? (time ? 'seasoning' : 'frying') : (time ? 'topping' : 'boiling'));
        assert.equal(play.update(0, at(stall, FOOD_PLAY_RADIUS)), false);
        assert.equal(play.getState().phase, phase);
        const exited = reason === 'manual' ? play.exit() : play.update(30, at(stall, FOOD_PLAY_RADIUS + .01));
        assert.equal(exited, true);
        assert.equal(play.getState().phase, 'idle');
        assert.equal(play.getState().held, held);
        assert.deepEqual(play.getState().effects, {steam: 0, bubbleRate: 0, lightbox: 'ambient', counter: 'clear'});
        assert.deepEqual(latest().event, {type: 'exit', reason, resetStallId: stall.id});
      }
    });
  }

  test(`${stall.id} can be carried off and eaten with a puff and a distinct bubble per bite`, () => {
    const {play, latest} = observedPlay();
    play.start(stall, at(stall));
    play.update(3, at(stall));
    play.serve();
    const item = play.getState().held;
    play.update(0, at(stall, 20));
    assert.equal(play.getState().held, item);
    const lines = new Set();
    for (const count of [2, 1, 0]) {
      assert.equal(play.bite(), true);
      assert.equal(play.getState().held?.biteCount ?? 0, count);
      assert.equal(play.getState().held?.steam ?? 0, count / 3);
      const {event} = latest();
      assert.equal(event.puff, 1);
      assert.equal(event.heldVisual, item.heldVisual);
      assert.ok(event.bubble.en);
      lines.add(event.bubble.zh);
    }
    assert.equal(lines.size, 3);
    assert.equal(play.getState().held, null);
    assert.equal(play.bite(), false);
  });
}

test('snapshots, events and source stall coordinates are isolated from caller mutation', () => {
  const {play, latest} = observedPlay();
  const spot = {...tofu};
  play.start(spot, at(tofu));
  const cooking = play.getState();
  spot.x += 20;
  assert.equal(play.update(NaN, at(tofu)), false);
  assert.equal(play.update(-1, at(tofu)), false);
  assert.equal(play.update(3, {x: NaN, z: 0}), false);
  assert.equal(play.update(3, at(tofu)), true);
  assert.equal(cooking.phase, 'frying');
  const dressing = play.getState();
  assert.throws(() => { dressing.effects.counter = 'clear'; }, TypeError);
  assert.throws(() => { dressing.choices[0].id = 'other'; }, TypeError);
  play.select('cilantro');
  play.serve();
  assert.throws(() => play.getState().held.selections.push('chili'), TypeError);
  assert.throws(() => { latest().event.bubble.zh = ''; }, TypeError);
  assert.deepEqual(dressing.selections, []);
});

test('orders can repeat immediately and switching dishes preserves the held item until serving', () => {
  const {play, latest} = observedPlay();
  play.start(tofu, at(tofu));
  play.update(3, at(tofu));
  play.select('chili');
  play.serve();
  const tofuItem = play.getState().held;
  assert.equal(play.start(tofu, at(tofu)), true);
  assert.equal(play.getState().progress, 0);
  assert.deepEqual(play.getState().selections, []);
  assert.equal(play.getState().held, tofuItem);
  play.exit();
  assert.equal(play.getState().held, tofuItem);
  play.start(tofu, at(tofu));
  play.update(3, at(tofu));
  play.serve();
  const plainTofu = play.getState().held;
  assert.deepEqual(plainTofu.selections, []);
  assert.equal(play.start(noodles, at(noodles)), true);
  assert.equal(latest().event.resetStallId, tofu.id);
  assert.equal(play.getState().held, plainTofu);
  assert.equal(play.getState().noodleStyle, 'flat');
  play.bite();
  assert.equal(latest().event.heldVisual, 'tofu-cup');
  play.update(2, at(noodles));
  play.serve();
  assert.equal(play.getState().held.heldVisual, 'noodle-bowl');
  assert.equal(play.getState().held.biteCount, 3);
});

test('held food tracks eating, last-bite, stow, and keeps handoff/delivery strictly mutually exclusive with biting', () => {
  const {play, latest} = observedPlay();
  assert.equal(play.getState().heldState, 'none');
  assert.equal(play.deliver({id: 'neighbor', ...at(noodles)}, {player: at(noodles)}), false);
  assert.equal(play.stow(), false);

  // Serve -> walk away -> eat -> last-bite -> finish; delivering after a bite is forbidden
  play.start(noodles, at(noodles));
  play.update(2, at(noodles));
  play.select('chili-pork');
  play.serve();
  assert.equal(play.getState().heldState, 'held');
  play.update(0.5, at(noodles, 10)); // walking away keeps held bowl
  assert.equal(play.getState().heldState, 'held');

  assert.equal(play.bite(), true);
  assert.equal(play.getState().heldState, 'eating');
  assert.equal(latest().event.remainingBites, 2);
  assert.equal(latest().event.isLastBite, false);
  // Mutually exclusive: once bitten, cannot deliver/handoff
  assert.equal(play.deliver({id: 'neighbor', ...at(noodles)}, {player: at(noodles)}), false);

  assert.equal(play.bite(), true);
  assert.equal(play.getState().heldState, 'last-bite');
  assert.equal(latest().event.remainingBites, 1);
  assert.equal(latest().event.isLastBite, false);

  assert.equal(play.bite(), true);
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'finished');
  assert.equal(latest().event.remainingBites, 0);
  assert.equal(latest().event.isLastBite, true);

  // Serve -> deliver untouched bowl -> cannot bite or deliver again
  play.start(tofu, at(tofu));
  play.update(3, at(tofu));
  play.serve();
  assert.equal(play.deliver({id: 'friend', x: tofu.x + 10, z: tofu.z}, {player: at(tofu)}), false);
  assert.equal(play.deliver({id: 'friend', ...at(tofu, 1)}, {player: at(tofu)}), true);
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'delivered');
  assert.equal(latest().event.type, 'deliver');
  assert.equal(latest().event.recipientId, 'friend');
  assert.equal(play.bite(), false);
  assert.equal(play.deliver('friend'), false);

  // Serve -> stow -> cannot bite or deliver
  play.start(tofu, at(tofu));
  play.update(3, at(tofu));
  play.serve();
  assert.equal(play.stow(), true);
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'stowed');
  assert.equal(latest().event.type, 'stow');
  assert.equal(play.bite(), false);
  assert.equal(play.deliver('friend'), false);
});

const babaSpot = {id: 'pozi-baba', interactionKind: 'food-sugar-oil-baba', x: tofu.x + 2, z: tofu.z};
const crayfishSpot = {id: 'pozi-crayfish', interactionKind: 'food-spicy-crayfish', x: tofu.x + 4, z: tofu.z};
const milkTeaSpot = {id: 'wuyi-milk-tea', interactionKind: 'food-milk-tea', x: tofu.x + 6, z: tofu.z};

test('sugar-oil baba follows unified lifecycle with sticky chew progression and clean finish', () => {
  const {play, latest} = observedPlay();
  assert.equal(BABA_GLAZES.length, 3);
  assert.equal(describeBabaGlaze(null).id, 'brown-sugar');
  assert.equal(describeBabaGlaze(['osmanthus']).id, 'osmanthus');

  assert.equal(play.start(babaSpot, at(babaSpot)), true);
  assert.equal(play.getState().phase, 'simmering');
  assert.equal(latest().event.sound, 'baba-simmer');
  assert.equal(play.getState().effects.steamCurve, 'sugar-simmer');

  assert.equal(play.update(1.5, at(babaSpot)), true);
  assert.equal(play.getState().progress, 0.5);
  assert.equal(play.update(1.5, at(babaSpot)), true);
  assert.equal(play.getState().phase, 'glazing');
  assert.deepEqual(play.getState().choices.map(choice => choice.id), ['brown-sugar', 'osmanthus', 'sesame']);

  assert.equal(play.select('osmanthus'), true);
  assert.equal(latest().event.glazeReview.id, 'osmanthus');
  // Duplicate single-select is rejected
  assert.equal(play.select('osmanthus'), false);
  assert.equal(play.select('sesame'), true);
  assert.equal(latest().event.glazeReview.id, 'sesame');

  assert.equal(play.serve(), true);
  assert.equal(play.serve(), false);
  assert.equal(play.getState().heldState, 'held');
  assert.equal(play.getState().held.id, 'sugar-oil-baba');
  assert.equal(play.getState().held.heldVisual, 'sugar-oil-baba');
  assert.equal(play.getState().held.biteCount, 3);
  assert.equal(play.getState().held.steam, 1);

  // Bite 1: sticky pull -> cannot deliver once bitten
  assert.equal(play.bite(), true);
  assert.equal(latest().event.stepKind, 'sticky-pull');
  assert.equal(latest().event.actionCue, 'baba-sticky-pull');
  assert.equal(latest().event.remainingBites, 2);
  assert.equal(latest().event.isLastBite, false);
  assert.match(latest().event.bubble.zh, /拉丝|黏糯|软糯/);
  assert.equal(play.getState().heldState, 'eating');
  assert.equal(play.deliver('friend'), false);

  // Bite 2: chewy core -> last-bite state
  assert.equal(play.consume(), true);
  assert.equal(latest().event.stepKind, 'chew');
  assert.equal(latest().event.actionCue, 'baba-chewy-core');
  assert.equal(latest().event.remainingBites, 1);
  assert.equal(play.getState().heldState, 'last-bite');

  // Bite 3: sweet finish -> clears held
  assert.equal(play.bite(), true);
  assert.equal(latest().event.stepKind, 'finish');
  assert.equal(latest().event.actionCue, 'baba-sweet-finish');
  assert.equal(latest().event.remainingBites, 0);
  assert.equal(latest().event.isLastBite, true);
  assert.match(latest().event.bubble.zh, /收净|收尾/);
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'finished');
  // Duplicate bite on empty hands returns false
  assert.equal(play.bite(), false);
});

test('spicy crayfish follows peel -> eat -> cleanup rhythm and clears held on cleanup', () => {
  const {play, latest} = observedPlay();
  assert.equal(CRAYFISH_FLAVORS.length, 3);
  assert.equal(describeCrayfishFlavor(undefined).id, 'shiso-spicy');
  assert.equal(describeCrayfishFlavor(['garlic']).id, 'garlic');

  assert.equal(play.start(crayfishSpot, at(crayfishSpot)), true);
  assert.equal(play.getState().phase, 'braising');
  assert.equal(latest().event.sound, 'crayfish-braise');
  assert.equal(play.update(3, at(crayfishSpot)), true);
  assert.equal(play.getState().phase, 'spicing');
  assert.equal(play.select('garlic'), true);
  assert.equal(play.select('garlic'), false);
  assert.equal(play.serve(), true);
  assert.equal(play.getState().held.id, 'spicy-crayfish');
  assert.equal(play.getState().held.biteCount, 3);

  // Step 1: peel
  assert.equal(play.bite(), true);
  assert.equal(latest().event.stepKind, 'peel');
  assert.equal(latest().event.actionCue, 'crayfish-peel');
  assert.equal(latest().event.handsMessy, true);
  assert.equal(latest().event.cleanedUp, false);
  assert.equal(latest().event.remainingBites, 2);
  assert.match(latest().event.bubble.zh, /剥开|剥/);
  assert.equal(play.getState().heldState, 'eating');
  // Already peeled -> cannot deliver as intact
  assert.equal(play.deliver('neighbor'), false);

  // Step 2: eat
  assert.equal(play.bite(), true);
  assert.equal(latest().event.stepKind, 'eat');
  assert.equal(latest().event.actionCue, 'crayfish-eat');
  assert.equal(latest().event.handsMessy, true);
  assert.equal(latest().event.cleanedUp, false);
  assert.equal(latest().event.remainingBites, 1);
  assert.match(latest().event.bubble.zh, /入口|虾肉/);
  assert.equal(play.getState().heldState, 'last-bite');

  // Step 3: cleanup -> clears held
  assert.equal(play.bite(), true);
  assert.equal(latest().event.stepKind, 'cleanup');
  assert.equal(latest().event.actionCue, 'crayfish-cleanup');
  assert.equal(latest().event.handsMessy, false);
  assert.equal(latest().event.cleanedUp, true);
  assert.equal(latest().event.remainingBites, 0);
  assert.equal(latest().event.isLastBite, true);
  assert.match(latest().event.bubble.zh, /擦干净|清爽/);
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'finished');
  assert.equal(play.bite(), false);
});

test('custom milk tea preserves cup size, ice/hot temperature, sweetness, and up to 3 toppings', () => {
  const {play, latest} = observedPlay();
  assert.equal(MILK_TEA_CUP_OPTIONS.maxToppings, 3);
  assert.equal(play.start(milkTeaSpot, at(milkTeaSpot), {cupSize: 'huge'}), false);
  assert.equal(play.start(milkTeaSpot, at(milkTeaSpot), {sweetness: 'extra'}), false);
  assert.equal(play.start(milkTeaSpot, at(milkTeaSpot), {ice: 'frozen'}), false);

  // Bucket iced milk tea -> 5 sips, steam = 0, puff = 0
  assert.equal(play.start(milkTeaSpot, at(milkTeaSpot), {
    cupSize: 'bucket',
    sweetness: 'three',
    ice: 'normal',
    drinkId: 'dancong-lemon',
    drinkName: '手打鸭屎香柠茶',
    brandId: 'orange-isle',
    brandName: '橘洲暴打柠',
  }), true);
  assert.equal(play.getState().phase, 'shaking');
  assert.equal(play.getState().effects.steam, 0);
  assert.equal(play.update(2, at(milkTeaSpot)), true);
  assert.equal(play.getState().phase, 'toppings');

  assert.equal(play.select('pecan'), true);
  assert.equal(play.select('crystal-boba'), true);
  assert.equal(play.select('tea-jelly'), true);
  // 4th topping exceeds cap of 3
  assert.equal(play.select('cheese-foam'), false);
  // Toggling an existing topping off works, then adding cheese-foam works
  assert.equal(play.select('pecan'), true);
  assert.equal(play.select('cheese-foam'), true);

  assert.equal(play.serve(), true);
  const icedCup = play.getState().held;
  assert.equal(icedCup.id, 'milk-tea');
  assert.equal(icedCup.heldVisual, 'tea-cup');
  assert.equal(icedCup.biteCount, 5);
  assert.equal(icedCup.steam, 0);
  assert.equal(icedCup.milkTea.cupSize, 'bucket');
  assert.equal(icedCup.milkTea.sweetness, 'three');
  assert.equal(icedCup.milkTea.ice, 'normal');
  assert.equal(icedCup.milkTea.isHot, false);
  assert.deepEqual(icedCup.milkTea.toppings, ['crystal-boba', 'tea-jelly', 'cheese-foam']);
  assert.equal(Object.isFrozen(icedCup.milkTea), true);
  assert.equal(Object.isFrozen(icedCup.milkTea.toppings), true);

  for (const expectedRemaining of [4, 3, 2, 1, 0]) {
    assert.equal(play.bite(), true);
    assert.equal(latest().event.remainingBites, expectedRemaining);
    assert.equal(latest().event.puff, 0);
    assert.equal(play.getState().held?.steam ?? 0, 0);
    if (expectedRemaining === 1) assert.equal(play.getState().heldState, 'last-bite');
    if (expectedRemaining === 0) {
      assert.equal(latest().event.isLastBite, true);
      assert.equal(latest().event.actionCue, 'tea-straw-finish');
      assert.equal(play.getState().held, null);
      assert.equal(play.getState().heldState, 'finished');
    }
  }
  assert.equal(play.bite(), false);

  // Hot medium milk tea -> 3 sips, steam > 0, puff = 1, distinct description
  assert.equal(play.hold({
    id: 'milk-tea',
    cupSize: 'medium',
    sweetness: 'seven',
    ice: 'hot',
    toppings: ['brown-pearl'],
    drinkId: 'taro-milk',
    drinkName: '芋泥波波厚乳',
  }), true);
  const hotCup = play.getState().held;
  assert.equal(hotCup.biteCount, 3);
  assert.equal(hotCup.steam, 1);
  assert.equal(hotCup.milkTea.isHot, true);
  assert.notEqual(
    describeMilkTeaCup(hotCup.milkTea).zh,
    describeMilkTeaCup(icedCup.milkTea).zh,
  );
  assert.equal(play.bite(), true);
  assert.equal(latest().event.puff, 1);
  assert.equal(latest().event.actionCue, 'tea-warm-sip');
  assert.equal(play.getState().held.steam, 2 / 3);
});

test('interrupt, switching, empty-hand guards and anti-laundering delivery mutex work across all foods', () => {
  const {play, events, latest} = observedPlay();

  // Empty hands: all actions return false with zero events
  assert.equal(play.bite(), false);
  assert.equal(play.consume(), false);
  assert.equal(play.deliver('npc-1'), false);
  assert.equal(play.handoff('npc-1'), false);
  assert.equal(play.stow(), false);
  assert.equal(play.interrupt('ride-scooter'), false);
  assert.deepEqual(events, []);

  // Hold intact crayfish -> deliver once -> duplicate deliver fails
  assert.equal(play.hold({id: 'spicy-crayfish', selections: ['braised']}), true);
  assert.equal(play.deliver('npc-1'), true);
  assert.equal(play.getState().heldState, 'delivered');
  assert.equal(play.deliver('npc-1'), false);
  assert.equal(play.bite(), false);

  // Switch held items cleanly via hold(): half-eaten baba -> fresh milk tea
  assert.equal(play.hold({id: 'sugar-oil-baba', selections: ['osmanthus']}), true);
  assert.equal(play.bite(), true);
  const halfEatenBaba = play.getState().held;
  assert.equal(halfEatenBaba.biteCount, 2);

  assert.equal(play.hold({id: 'milk-tea', cupSize: 'large', sweetness: 'half', ice: 'less', toppings: ['pecan']}), true);
  assert.equal(latest().event.type, 'hold');
  assert.equal(latest().event.interrupted, true);
  assert.equal(latest().event.replacedItem, halfEatenBaba);
  assert.equal(play.getState().held.id, 'milk-tea');
  assert.equal(play.getState().held.biteCount, 4);

  // Interrupt mid-sip while also cooking at a stall
  assert.equal(play.bite(), true);
  assert.equal(play.start(tofu, at(tofu)), true);
  assert.equal(play.interrupt('enter-venue'), true);
  assert.equal(latest().event.type, 'interrupt');
  assert.equal(latest().event.reason, 'enter-venue');
  assert.equal(latest().event.resetStallId, tofu.id);
  assert.equal(latest().event.wasPartiallyConsumed, true);
  assert.equal(latest().event.remainingBites, 3);
  assert.equal(play.getState().phase, 'idle');
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'interrupted');
  // Repeated interrupt is a no-op
  assert.equal(play.interrupt('enter-venue'), false);

  // Anti-laundering: re-holding a half-eaten snapshot cannot make it deliverable
  assert.equal(play.hold(halfEatenBaba), true);
  assert.equal(play.getState().heldState, 'eating');
  assert.equal(play.deliver('npc-2'), false);
  assert.equal(play.handoff('npc-2'), false);
  // Anti-laundering with explicit partiallyConsumed flag
  assert.equal(play.hold({id: 'sugar-oil-baba', biteCount: 3, partiallyConsumed: true}), true);
  assert.equal(play.deliver('npc-2'), false);
});

test('legacy and old save data restore cleanly while preserving half-eaten delivery mutex', () => {
  const {play, latest} = observedPlay();

  // Invalid / corrupted old data returns false without throwing or changing state
  for (const bad of [
    null,
    undefined,
    'stinky-tofu',
    [],
    {id: 'unknown-food'},
    {id: 'stinky-tofu', biteCount: -1},
    {id: 'stinky-tofu', biteCount: 99},
    {id: 'stinky-tofu', biteCount: NaN},
    {id: 'rice-noodles', noodleStyle: 'wide'},
    {id: 'milk-tea', cupSize: 'mega'},
  ]) {
    assert.equal(play.restore(bad), false);
  }
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'none');

  // Legacy v1 held snapshot: half-eaten stinky tofu (biteCount: 2)
  assert.equal(play.restore({
    held: {id: 'stinky-tofu', biteCount: 2, selections: ['chili', 'invalid-ignored']},
  }), true);
  assert.equal(latest().event.type, 'restore');
  assert.equal(latest().event.intact, false);
  assert.equal(play.getState().heldState, 'eating');
  assert.deepEqual(play.getState().held.selections, ['chili']);
  assert.equal(play.deliver('friend'), false);

  // Legacy last-bite noodles
  assert.equal(play.restore({id: 'rice-noodles', biteCount: 1, noodleStyle: 'round', selections: ['chili-pork']}), true);
  assert.equal(play.getState().heldState, 'last-bite');
  assert.equal(play.deliver('friend'), false);
  assert.equal(play.bite(), true);
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'finished');

  // Legacy night-market crayfish shape ({itemId, flavor: {id}})
  assert.equal(play.restore({itemId: 'spicy-crayfish', flavor: {id: 'garlic'}}), true);
  assert.equal(play.getState().held.id, 'spicy-crayfish');
  assert.deepEqual(play.getState().held.selections, ['garlic']);
  assert.equal(play.getState().heldState, 'held');
  assert.equal(play.deliver('friend'), true);

  // Legacy changsha-milktea shape ({drinkId, size, sugar, temperature, toppings})
  assert.equal(play.restore({
    drinkId: 'orchid-latte',
    drinkName: '兰香拿铁',
    shopId: 'youlan',
    size: 'large',
    sugar: 'seven',
    temperature: 'hot',
    toppings: ['pecan', 'cheese-foam'],
  }), true);
  assert.equal(play.getState().held.id, 'milk-tea');
  assert.equal(play.getState().held.biteCount, 4);
  assert.equal(play.getState().held.milkTea.cupSize, 'large');
  assert.equal(play.getState().held.milkTea.sweetness, 'seven');
  assert.equal(play.getState().held.milkTea.ice, 'hot');
  assert.deepEqual(play.getState().held.milkTea.toppings, ['pecan', 'cheese-foam']);

  // Restoring legacy 0-bite / null clears held cleanly
  assert.equal(play.restore({id: 'milk-tea', biteCount: 0}), true);
  assert.equal(play.getState().held, null);
  assert.equal(play.getState().heldState, 'none');
  // Clearing when already empty is a no-op
  assert.equal(play.restore({held: null}), false);
});

test('partially consumed milk tea persists integrity flags across repeated JSON snapshot round-trips', () => {
  const {play} = observedPlay();

  // Restore a full-biteCount milk tea explicitly marked partiallyConsumed
  assert.equal(play.restore({
    id: 'milk-tea',
    cupSize: 'large',
    sweetness: 'half',
    ice: 'less',
    toppings: ['pecan'],
    biteCount: 4,
    partiallyConsumed: true,
  }), true);
  assert.equal(play.getState().held.partiallyConsumed, true);
  assert.equal(play.getState().held.intact, false);
  assert.equal(play.getState().heldState, 'eating');
  assert.equal(play.deliver('friend'), false);

  // Round-trip 1: JSON serialize full state -> restore() -> deliver() must still fail
  const serialized1 = JSON.parse(JSON.stringify(play.getState()));
  assert.equal(serialized1.held.partiallyConsumed, true);
  assert.equal(serialized1.held.intact, false);
  assert.equal(play.restore(serialized1), true);
  assert.equal(play.getState().held.partiallyConsumed, true);
  assert.equal(play.getState().held.intact, false);
  assert.equal(play.getState().heldState, 'eating');
  assert.equal(play.deliver('friend'), false);

  // Round-trip 2: JSON serialize held item alone -> restore() and hold() -> deliver() must still fail
  const serializedHeld = JSON.parse(JSON.stringify(play.getState().held));
  assert.equal(play.restore(serializedHeld), true);
  assert.equal(play.deliver('friend'), false);
  assert.equal(play.hold(serializedHeld), true);
  assert.equal(play.getState().held.partiallyConsumed, true);
  assert.equal(play.getState().held.intact, false);
  assert.equal(play.deliver('friend'), false);

  // Also verify intact: false alone (without partiallyConsumed) blocks delivery across round-trips
  assert.equal(play.hold({id: 'milk-tea', cupSize: 'medium', biteCount: 3, intact: false}), true);
  assert.equal(play.getState().held.partiallyConsumed, true);
  assert.equal(play.getState().held.intact, false);
  assert.equal(play.deliver('friend'), false);
  const serializedIntactFalse = JSON.parse(JSON.stringify(play.getState()));
  assert.equal(play.restore(serializedIntactFalse), true);
  assert.equal(play.deliver('friend'), false);
});

test('all 5 food recipes and public constants are frozen and contain zero pricing or currency fields', () => {
  assert.deepEqual(Object.keys(FOOD_ITEM_KINDS).sort(), [
    'milk-tea', 'rice-noodles', 'spicy-crayfish', 'stinky-tofu', 'sugar-oil-baba',
  ]);
  for (const [kind, recipe] of Object.entries(FOOD_RECIPES)) {
    assert.equal(Object.isFrozen(recipe), true, `${kind} should be frozen`);
    assert.equal('price' in recipe, false);
    assert.equal('priceYuan' in recipe, false);
    assert.equal('reward' in recipe, false);
    assert.equal('price' in recipe.item, false);
  }
  for (const option of [...MILK_TEA_CUP_OPTIONS.sizes, ...MILK_TEA_CUP_OPTIONS.toppings]) {
    assert.equal('price' in option, false);
    assert.equal('priceYuan' in option, false);
  }
});

test('getFoodConsumeAction returns dynamic step labels for crayfish, milk tea, baba, noodles and tofu', () => {
  const {play} = observedPlay();

  // Spicy crayfish: 剥虾壳 -> 吃虾肉 -> 擦擦手
  assert.equal(play.hold({id: 'spicy-crayfish', flavorId: 'shiso-spicy'}), true);
  assert.deepEqual(getFoodConsumeAction(play.getState().held), {stepKind: 'peel', zh: '剥虾壳', en: 'Peel shell'});
  assert.equal(play.bite(), true);
  assert.deepEqual(getFoodConsumeAction(play.getState().held), {stepKind: 'eat', zh: '吃虾肉', en: 'Eat tail'});
  assert.equal(play.bite(), true);
  assert.deepEqual(getFoodConsumeAction(play.getState().held), {stepKind: 'cleanup', zh: '擦擦手', en: 'Wipe hands'});
  assert.equal(play.bite(), true);
  assert.equal(play.getState().held, null);

  // Milk tea: 喝一口
  assert.equal(play.hold({id: 'milk-tea', cupSize: 'medium'}), true);
  assert.deepEqual(getFoodConsumeAction(play.getState().held), {stepKind: 'sip', zh: '喝一口', en: 'Take a sip'});

  // Sugar-oil baba: 咬一口
  assert.equal(play.hold({id: 'sugar-oil-baba'}), true);
  assert.deepEqual(getFoodConsumeAction(play.getState().held), {stepKind: 'bite', zh: '咬一口', en: 'Take a bite'});

  // Rice noodles: 嗦一口
  assert.equal(play.hold({id: 'rice-noodles', noodleStyle: 'round', selections: ['chili-pork']}), true);
  assert.deepEqual(getFoodConsumeAction(play.getState().held), {stepKind: 'slurp', zh: '嗦一口', en: 'Slurp noodles'});

  // Stinky tofu & fallback: 恰一口
  assert.equal(play.hold({id: 'stinky-tofu'}), true);
  assert.deepEqual(getFoodConsumeAction(play.getState().held), {stepKind: 'bite', zh: '恰一口', en: 'Take a bite'});
  assert.deepEqual(getFoodConsumeAction(null), {stepKind: 'bite', zh: '恰一口', en: 'Take a bite'});
});
