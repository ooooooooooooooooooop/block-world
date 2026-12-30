import assert from 'node:assert/strict';
import test from 'node:test';
import streetLife from '../data/street-life.json' with {type:'json'};
import {createRiverPlay} from '../src/river-play.mjs';
import {FISHING_BAITS,FISHING_RODS,quoteProduct} from '../src/economy-catalog.mjs';
import {quoteCatch} from '../src/fish-market.mjs';
import {createEconomyState,ECONOMY_CODES as C} from '../src/economy-core.mjs';
import {SOCIAL_CAPABILITY} from '../src/room-protocol.mjs';
import {fixture,ledgerFixture} from './economy-app-integration.test.mjs';

const spot=streetLife.spots.find(node=>node.interactionKind==='river-fishing');
const position={x:0,y:0,z:0,yaw:0,mode:'fish',heldItem:null};
const gearPrice=quoteProduct('bamboo-rod')+quoteProduct('plain-bait-pack');

async function buyFishingGear(f){
  f.visit('stall');
  assert.ok((await f.api.click('purchase','bamboo-rod')).ok);
  assert.ok((await f.api.click('purchase','plain-bait-pack')).ok);
  assert.ok((await f.api.click('select-rod','bamboo-rod')).ok);
  assert.ok((await f.api.click('select-bait','plain-bait-pack')).ok);
  f.visit('market');
}

function fishingFixture(ledger=ledgerFixture({...createEconomyState(),balance:gearPrice})){
  const rolls=[0,0,.95];
  const river=createRiverPlay({rng:()=>rolls.shift()??0});
  const loadouts=[],writes=[];
  let sequence=0,loadout;
  const f=fixture(ledger,(world,api)=>{
    const applyCommitted=async(method,request,onCommit)=>{
      const result=await api.commitFishingAction(method,request);
      if(result.ok)onCommit();
      api.syncStreetPlay();
      return result;
    };
    const baseState=world.getStreetPlayState;
    world.getStreetPlayState=()=>{
      const state=river.getState();
      return {...baseState(),spot:state.spot,candidate:state.spot?null:spot,river:state};
    };
    world.setFishingLoadout=value=>{loadout=value;loadouts.push(value);};
    world.actStreetPlay=(action)=>{
      f.streetActions.push(action);
      if(action==='exit'||action==='charge-cancel'){river.exit();return true;}
      if(action==='charge-start'||action==='cast')river.enter(spot);
      if(action==='cast'){
        const castId='cast:test-'+(++sequence);
        const {rodSku,baitSku}=loadout;
        writes.push(applyCommitted('beginFishingCast',{castId,rodSku,baitSku},()=>river.act('cast',{
          castId,rodEffects:FISHING_RODS[rodSku].effect,baitEffects:FISHING_BAITS[baitSku].effect,
        })));
      }else if(action==='keep'||action==='release'){
        const {catchId,id:speciesId,weightG,lengthCm}=river.getState().catch;
        writes.push(applyCommitted(action==='keep'?'keepCatch':'releaseCatch',{catchId,speciesId,weightG,lengthCm},
          ()=>river.act(action)));
      }else river.act(action);
      return true;
    };
  });
  const actions=f.byId('street-life-actions');
  let captured;
  actions.setPointerCapture=id=>{captured=id;};
  actions.hasPointerCapture=id=>captured===id;
  actions.releasePointerCapture=()=>{captured=undefined;};
  function dispatch(node,type,{target,...props}){
    const event=new Event(type,{cancelable:true});
    Object.assign(event,props);
    if(target)Object.defineProperty(event,'target',{value:target});
    node.dispatchEvent(event);
    return event;
  }
  f.api.bindStreetInput();
  return {...f,river,loadouts,writes,button:action=>actions.children.find(node=>node.dataset.streetAction===action),
    key:(type,props)=>dispatch(f.window,type,{code:'KeyE',...props}),
    pointer:(type,props)=>dispatch(type==='pointerdown'||type==='click'?actions:f.window,type,{
      pointerId:1,button:0,isPrimary:true,pointerType:'touch',...props,
    }),get captured(){return captured;},get socket(){return f.socket;},get room(){return f.room;},
  };
}

test('touch charges until release, E taps to hook and held E reels against the live meter',async t=>{
  const f=fishingFixture(),{api,river,writes}=f;
  t.after(api.close);
  await api.bindEconomy();
  assert.equal((await api.commitFishingAction('beginFishingCast',{castId:'cast:no-gear'})).code,C.INSUFFICIENT_STOCK);
  await buyFishingGear(f);
  api.closePanels();
  api.syncStreetPlay();
  const button=f.button('interact');
  assert.equal(f.pointer('pointerdown',{target:button}).defaultPrevented,true);
  assert.equal(f.captured,1);
  river.update(.8);
  api.syncStreetPlay();
  assert.equal(f.button('interact'),button);
  assert.equal(f.byId('fishing-charge').dataset.value,'0.640');
  f.pointer('pointerup');
  assert.equal(f.captured,undefined);
  f.pointer('click',{target:button,detail:1});
  assert.equal(writes.length,1);
  assert.equal((await writes[0]).ok,true);
  assert.equal(river.getState().rod.charge,.64);

  assert.equal(river.update(3.7).phase,'biting');
  f.key('keydown');
  f.key('keydown',{repeat:true});
  f.key('keyup');
  assert.equal(river.getState().phase,'fighting');
  assert.equal(f.streetActions.filter(action=>action==='hook').length,1);
  assert.equal(f.streetActions.includes('reel-start'),false);
  f.key('keydown');
  f.key('keydown',{repeat:true});
  river.update(.3);
  api.syncStreetPlay();
  assert.ok(Number(f.byId('fishing-tension').dataset.value)>.5);
  assert.ok(Number(f.byId('fishing-stamina').dataset.value)<1);
  const before=river.getState().rod.lineLengthM;
  f.key('keyup');
  river.update(.15);
  assert.ok(river.getState().rod.lineLengthM>before);
  assert.deepEqual(f.streetActions.slice(-2),['reel-start','reel-stop']);
});

test('pointer cancellation and focus loss stop input and leave E available for a new short cast',async t=>{
  const f=fishingFixture(),{api,river,writes}=f;
  t.after(api.close);
  await api.bindEconomy();
  await buyFishingGear(f);
  api.closePanels();
  api.syncStreetPlay();
  f.pointer('pointerdown',{target:f.button('interact')});
  f.pointer('pointercancel');
  assert.equal(f.captured,undefined);
  assert.equal(writes.length,0);
  f.key('keydown');
  f.window.dispatchEvent(new Event('blur'));
  f.key('keyup');
  assert.equal(writes.length,0);
  f.key('keydown');
  f.key('keyup');
  assert.equal((await writes[0]).ok,true);
  assert.equal(river.getState().rod.charge,0);
  river.update(3.7);
  f.key('keydown');
  f.key('keyup');
  f.pointer('pointerdown',{target:f.button('reel')});
  assert.equal(f.captured,1);
  f.window.dispatchEvent(new Event('blur'));
  assert.equal(f.captured,undefined);
  f.pointer('pointerup');
  assert.deepEqual(f.streetActions.slice(-2),['reel-start','reel-stop']);
});

test('committed bait, catch sale and gear survive reload while room fishing stays visual',async t=>{
  const startingBalance=gearPrice+quoteProduct('elastic-rod');
  const ledger=ledgerFixture({...createEconomyState(),balance:startingBalance});
  const f=fishingFixture(ledger),{api,river,writes}=f;
  t.after(api.close);
  await api.bindEconomy();
  await buyFishingGear(f);
  f.visit('stall');
  for(const settlementId of ['order-first','order-second']){
    await api.settleStreetActivity({activityId:'street-stall-order',settlementId,outcome:'excellent'});
  }
  assert.equal((await api.click('purchase','quick-bait')).ok,true);
  assert.equal((await api.click('select-bait','quick-bait')).ok,true);
  assert.equal(f.loadouts.at(-1).baitSku,'quick-bait');
  const remaining=startingBalance-gearPrice+50-quoteProduct('quick-bait');
  assert.equal(f.byId('wallet-balance').textContent,String(remaining));

  ledger.beforeCommit(tx=>tx.abort());
  f.key('keydown');f.key('keyup');
  assert.equal((await writes[0]).code,C.TRANSACTION_ABORTED);
  assert.equal(ledger.read().inventory['quick-bait'],1);
  assert.equal(river.getState().phase,'charging');
  f.key('keydown');f.key('keyup');
  assert.equal((await writes[1]).ok,true);
  assert.equal(ledger.read().inventory['quick-bait'],undefined);
  assert.equal(river.update(2.95).phase,'biting');
  f.key('keydown');f.key('keyup');
  let reeling=false;
  for(let steps=0;river.getState().phase==='fighting'&&steps<650;steps++){
    const {tension}=river.getState().rod;
    if(!reeling&&tension<=.42){f.key('keydown');reeling=true;}
    if(reeling&&tension>=.58){f.key('keyup');reeling=false;}
    river.update(.1);
  }
  if(reeling)f.key('keyup');
  const {catch:fish}=river.getState();
  assert.ok(fish);
  const price=quoteCatch({...fish,speciesId:fish.id});
  ledger.beforeCommit(tx=>tx.abort());
  api.streetAction('keep');
  assert.equal((await writes[2]).code,C.TRANSACTION_ABORTED);
  assert.equal(river.getState().catch,fish);
  assert.deepEqual(ledger.read().fishBasket,{});
  api.streetAction('keep');
  assert.equal((await writes[3]).ok,true);
  assert.equal(ledger.read().fishBasket[fish.catchId].speciesId,fish.id);

  const reopened=fishingFixture(ledger);
  t.after(reopened.api.close);
  await reopened.api.bindEconomy();
  reopened.visit('market');
  assert.equal(reopened.loadouts[0].baitSku,'quick-bait');
  assert.match(reopened.byId('inventory-panel').innerHTML,/data-economy-action="sell-catch"/);
  ledger.beforeCommit(tx=>tx.abort());
  assert.equal((await reopened.api.click('sell-catch',fish.catchId)).code,C.TRANSACTION_ABORTED);
  assert.equal(reopened.byId('wallet-balance').textContent,String(remaining));
  assert.ok(ledger.read().fishBasket[fish.catchId]);
  assert.equal((await reopened.api.click('sell-catch',fish.catchId)).ok,true);
  assert.equal(ledger.read().balance,remaining+price);
  assert.deepEqual(ledger.read().fishBasket,{});
  assert.equal((await reopened.api.commitFishingAction('sellCatch',{catchId:fish.catchId})).code,C.DUPLICATE_SETTLEMENT);
  reopened.visit('stall');
  assert.equal((await reopened.api.click('purchase','elastic-rod')).ok,true);
  assert.equal((await reopened.api.click('select-bait','plain-bait-pack')).ok,true);

  reopened.byId('friends-name').value='小林';
  await reopened.api.join();
  const {socket,room}=reopened;
  socket.open();
  socket.receive({type:'welcome',peerId:'self',roomCode:'ROOM',social:SOCIAL_CAPABILITY,peers:[
    {peerId:'peer',name:'朋友',social:SOCIAL_CAPABILITY,state:{...position,seq:0}},
  ]});
  ledger.beforeCommit(tx=>tx.abort());
  assert.equal((await reopened.api.commitEconomyAction('equip',{sku:'elastic-rod'})).code,C.TRANSACTION_ABORTED);
  assert.equal(reopened.loadouts.at(-1).rodSku,'bamboo-rod');
  assert.equal((await reopened.api.commitEconomyAction('equip',{sku:'elastic-rod'})).ok,true);
  assert.equal(reopened.loadouts.at(-1).rodSku,'elastic-rod');
  assert.deepEqual(reopened.effects,[]);
  assert.equal(socket.messages.some(message=>message.type==='wear'),false);

  const fishing={phase:'caught',rodSku:'elastic-rod',bend:.5,tension:.4,castProgress:1,fishId:fish.id,weightG:fish.weightG};
  const before=ledger.read();
  assert.equal(before.balance,remaining+price-quoteProduct('elastic-rod'));
  room.frame(100,position,()=>Object.freeze({...position,fishing}));
  assert.deepEqual(socket.messages.find(message=>message.type==='state')?.fishing,fishing);
  socket.receive({type:'peer_state',peerId:'peer',...position,fishing,seq:1});
  const remote=reopened.roomEvents.filter(([event,id])=>event==='state'&&id==='peer').at(-1);
  assert.deepEqual(remote?.[2],fishing);
  room.frame(200,position,()=>({...position,mode:'walk',fishing:null}));
  assert.equal(socket.messages.filter(message=>message.type==='state').at(-1).fishing,null);
  assert.deepEqual(ledger.read(),before);

  const refreshed=fishingFixture(ledger);
  t.after(refreshed.api.close);
  await refreshed.api.bindEconomy();
  assert.deepEqual(refreshed.loadouts,[{rodSku:'elastic-rod',baitSku:'plain-bait-pack'}]);
});

test('a failed basket release stays retryable and a released catch cannot be sold',async t=>{
  const f=fishingFixture(),{api,ledger}=f;
  t.after(api.close);
  await api.bindEconomy();
  await buyFishingGear(f);
  const catchId='cast:basket-release';
  assert.equal((await api.commitFishingAction('beginFishingCast',{castId:catchId})).ok,true);
  assert.equal((await api.commitFishingAction('keepCatch',{
    catchId,speciesId:'grass-carp',weightG:1200,lengthCm:42,
  })).ok,true);
  ledger.beforeCommit(tx=>tx.abort());
  assert.equal((await api.click('release-catch',catchId)).code,C.TRANSACTION_ABORTED);
  assert.ok(ledger.read().fishBasket[catchId]);
  assert.equal((await api.click('release-catch',catchId)).ok,true);
  assert.deepEqual(ledger.read().fishBasket,{});
  assert.equal((await api.commitFishingAction('sellCatch',{catchId})).code,C.CATCH_NOT_IN_BASKET);
  assert.equal(ledger.read().balance,0);
});
