import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createFoodPlay, FOOD_PLAY_RADIUS, NOODLE_STYLES} from '../src/food-play.mjs';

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
