import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import life from '../data/street-life.json' with {type:'json'};
import {beginFishingCast, createEconomyState, keepCatch, purchase, releaseCatch,
  selectFishingGear, sellCatch} from '../src/economy-core.mjs';
import {FISHING_RODS} from '../src/economy-catalog.mjs';
import {createRiverPlay} from '../src/river-play.mjs';
import {streetPlayControls} from '../src/game-hud.mjs';

const spots = life.spots.filter(s => s.interactionKind === 'river-fishing');
const gear = {rodSku:'rod-rental', baitSku:'plain-bait-pack', requirePaidGear:true};
const controls = river => streetPlayControls({spot:river.spot, river});

function buy(rodSku = gear.rodSku) {
  let state = {...createEconomyState(), balance:100};
  for (const sku of [rodSku, gear.baitSku]) {
    const result = purchase(state, {sku, operationId:sku});
    assert.ok(result.ok);
    state = result.snapshot;
  }
  return state;
}

test('三钓位共用正式提交入口，调用者无法放开零价竿或饵', async () => {
  assert.equal(spots.length, 3);
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url),'utf8');
  const body = app.slice(app.indexOf('async function commitFishingAction('),app.indexOf('async function commitEconomyAction('));
  const state = buy();
  const commit = runInNewContext(`(${body.trim()})`, {
    economyDisposed:false, activities:null, document:{hidden:true},
    scooterSession:{commit:async fn => fn({beginFishingCast:input => beginFishingCast(state,input)})},
  });
  for (const spot of spots) {
    const play = createRiverPlay();
    const {line} = controls(play.enter(spot));
    assert.match(line,/租竿 10 元\/次.*45 元买断.*10 元\/20 份.*0\.50.*共 20 元/);
    for (const free of [{rodSku:'basic-rod'}, {baitSku:'plain-bait'}]) {
      const input = {...gear, ...free, castId:spot.id, requirePaidGear:false};
      const result = await commit('beginFishingCast',input);
      assert.equal(result.code,'insufficient_stock');
      assert.deepEqual(result.snapshot.inventory,state.inventory);
      assert.equal(selectFishingGear(state,{...input,operationId:spot.id,requirePaidGear:true}).ok,false);
    }
    assert.equal((await commit('beginFishingCast',{...gear,castId:spot.id})).effects[0].baitRemaining,19);
  }
});

test('租竿加整包首付 20，逃鱼重抛重验租次，拒绝时不耗饵', () => {
  const state = buy();
  assert.equal(state.balance,80);
  assert.equal(state.inventory[gear.baitSku],20);
  const play = createRiverPlay({seed:0,ruleVersion:2});
  play.enter(spots[0]);
  const first = beginFishingCast(state,{...gear,castId:'first'});
  assert.equal(first.effects[0].rodRentalConsumed,true);
  play.act('cast',{castId:'first'});
  assert.equal(play.update(15).phase,'escaped');
  const released = releaseCatch(first.snapshot,{catchId:'first'}).snapshot;
  for (const castId of ['first','retry']) {
    const failed = beginFishingCast(released,{...gear,castId});
    assert.equal(failed.code,castId === 'first' ? 'duplicate_cast' : 'insufficient_stock');
    assert.deepEqual(failed.snapshot.inventory,{'plain-bait-pack':19});
    assert.equal(failed.snapshot.balance,80);
  }
  const renewed = purchase(released,{sku:gear.rodSku,operationId:'again'}).snapshot;
  const retry = beginFishingCast(renewed,{...gear,castId:'retry'});
  assert.equal(retry.snapshot.balance,70);
  assert.equal(retry.effects[0].baitRemaining,18);
  assert.equal(play.act('cast',{castId:'retry'}).phase,'casting');
});

test('竹竿买断可重复用，一包只够 20 竿，折算成本不再扣款', () => {
  const rodSku = 'bamboo-rod';
  let state = buy(rodSku);
  for (let i=1;i<=21;i++) {
    const cast = beginFishingCast(state,{...gear,rodSku,castId:'cast-'+i});
    assert.equal(cast.ok,i<=20);
    state = cast.snapshot;
    assert.equal(state.inventory[gear.baitSku]??0,Math.max(0,20-i));
    assert.equal(state.inventory[rodSku],1);
    assert.equal(state.balance,45);
  }
});

function hook(rodSku) {
  const play = createRiverPlay({seed:0,ruleVersion:2,clockHour:18});
  play.enter(spots[1]);
  play.act('cast',{castId:'fish',rodEffects:FISHING_RODS[rodSku].effect});
  assert.equal(play.update(.8).rod.bobber.submerged,false);
  for(let i=0;i<110 && play.getState().phase==='waiting';i++) play.update(.1);
  assert.equal(play.getState().rod.bobber.submerged,true);
  assert.match(controls(play.getState()).line,/浮漂沉/);
  play.act('hook');
  return play;
}

test('同一尾鱼，不同竿拉力不同，冲刺、断线与脱钩分别可见', () => {
  const tight = hook('elastic-rod'), slack = hook('carbon-rod');
  assert.notEqual(tight.update(.2).rod.tension,slack.update(.2).rod.tension);
  tight.act('reel-start');
  assert.match(controls(tight.update(.3)).line,/⚠/);
  assert.match(controls(tight.update(.55)).line,/绷紧/);
  assert.match(controls(tight.update(3)).line,/断了/);
  assert.match(controls(slack.update(.95)).line,/线松/);
  assert.match(controls(slack.update(3)).line,/脱钩/);
});

test('大鱼举起后仍可入篓或放流，错配票据和重复出售均不入账', () => {
  const play = hook(gear.rodSku);
  for(let i=0;i<600 && play.getState().phase==='fighting';i++) {
    play.act(play.getState().rod.tension<.54?'reel-start':'reel-stop');
    play.update(.05);
  }
  const held = play.act('hold');
  assert.match(controls(held).line,/886g.*鱼王/);
  assert.deepEqual(controls(held).buttons.map(b=>b.action),['keep','release','exit']);
  assert.equal(play.act('cast').phase,'idle');
  const {catchId,id:speciesId,weightG,lengthCm} = held.held;
  const fish = {catchId,speciesId,weightG,lengthCm};
  const state = beginFishingCast(buy(),{...gear,castId:catchId,ruleVersion:2}).snapshot;
  const released = releaseCatch(state,fish).snapshot;
  assert.equal(keepCatch(released,fish).ok,false);
  assert.equal(sellCatch(released,fish).ok,false);
  const kept = keepCatch(state,fish).snapshot;
  assert.equal(play.act('keep').held,null);
  assert.equal(keepCatch(kept,fish).ok,false);
  assert.equal(sellCatch({...kept,fishBasket:{fish:{...fish,catchId:'other'}}},fish).ok,false);
  const sold = sellCatch(kept,fish);
  assert.ok(sold.ok);
  assert.equal(sold.snapshot.balance,80+sold.snapshot.fishReceipts.fish.amount);
  assert.equal(sellCatch(sold.snapshot,fish).code,'duplicate_settlement');
  assert.equal(releaseCatch(sold.snapshot,fish).ok,false);
});
