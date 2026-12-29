import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {appBody} from './helpers/app-vm.mjs';
import {createPlaySession} from '../src/play-session.mjs';
import {bindCarpoolControls} from '../src/lan-panel.mjs';
import {vehicleSpec} from '../src/vehicle-contract.mjs';
import {createEconomyUi,formatCoins,formatEconomyError} from '../src/economy-ui.mjs';
import {createEconomyState,ECONOMY_CODES as economyCodes,economyResult} from '../src/economy-core.mjs';
import {openEconomyStore} from '../src/economy-store.mjs';
import {createScooterSession} from '../src/scooter-session.mjs';
import {DELIVERY_ROUTES,getDeliveryRoute} from '../src/delivery-routes.mjs';
import {qualifyDeliveryPickup} from '../src/delivery.mjs';
import {DEFAULT_FISHING_LOADOUT,PRODUCTS,quoteProduct,quoteSharedRideFee,quoteVehicleRental} from '../src/economy-catalog.mjs';
import {quoteCatch} from '../src/fish-market.mjs';
import {RENTAL_SHOPS} from '../src/rental-shop.mjs';
import {isWeatherMode} from '../src/city-weather.mjs';
import {createStreetOrders,STREET_ORDER_COOK_DURATION_SECONDS} from '../src/street-orders.mjs';
import {FOOD_RECIPES,NOODLE_STYLES} from '../src/food-play.mjs';
import {createUndergroundMapFocusState,streetPlayControls,updateFishingMeter} from '../src/game-hud.mjs';
import {createExportLock} from '../src/postcard-zip.mjs';
import {createAdaptiveStartupBudget} from '../src/startup-scheduler.mjs';
import {createSpawnHydrationCoordinator} from '../src/spawn-hydration-coordinator.mjs';
import {BOOT_PHASES,createBootPrefetchStateMachine} from '../src/world/welcome-director.mjs';
import {loadGameplayRuntime} from '../src/gameplay-runtime-loader.mjs';
import {applyStreetActionPriority,pickPrimaryStreetAction} from '../src/street-action-priority.mjs';
import * as i18n from '../src/i18n.mjs';
import * as clientModule from '../src/multiplayer-client.mjs';
import * as protocol from '../src/room-protocol.mjs';

const markup=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const app=appBody().replace(/import\('\.(\/[^']+)'\)/g,"loadModule('.$1')");
const orderReward={activityId:'street-stall-order',settlementId:'order-1',outcome:'excellent'};
const position={x:0,y:0,z:0};

export function ledgerFixture(initial){
  let committed=initial&&structuredClone(initial),holdCommit,queue=Promise.resolve();
  const indexedDB={open(){
    const request={result:{
      close(){},
      transaction(_,mode){
        const operations=[];
        let aborted=false,draft;
        const tx={
          abort(){aborted=true;},
          objectStore(){return {
            get(){
              const read={};
              operations.push(()=>{read.result=draft;read.onsuccess();});
              return read;
            },
            put(value){operations.push(()=>{draft=structuredClone(value);});},
          };},
        };
        queue=queue.then(async()=>{
          draft=structuredClone(committed);
          while(operations.length&&!aborted)operations.shift()();
          if(mode==='readwrite'&&holdCommit){
            const hold=holdCommit;holdCommit=null;
            await hold(tx);
          }
          if(aborted)return tx.onabort();
          if(mode==='readwrite')committed=draft;
          tx.oncomplete();
        });
        return tx;
      },
    }};
    queueMicrotask(()=>request.onsuccess());
    return request;
  }};
  return {open:options=>openEconomyStore({...options,indexedDB}),beforeCommit(fn){holdCommit=fn;},read:()=>structuredClone(committed)};
}

export function fixture(ledger=ledgerFixture(),extendWorld){
  const document=new EventTarget();
  const window=new EventTarget();
  document.hidden=false;
  document.hasFocus=()=>true;
  class Element extends EventTarget {
    hidden=true;
    dataset={};
    options=[];
    elements=[];
    children=[];
    classList={toggle(){}};
    style={};
    attributes=new Map();
    focus(){document.activeElement=this;}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    prepend(...children){this.children.unshift(...children);}
    get firstElementChild(){return this.children[0];}
    contains(target){return target===this||this.children.some(child=>child.contains?.(target));}
    closest(selector){return selector==='button[data-street-action]'&&this.dataset.streetAction?this:null;}
    querySelector(selector){return selector==='span'?(this.label??=new Element()):null;}
    querySelectorAll(){return [];}
    setAttribute(key,value){this.attributes.set(key,value);}
    getAttribute(key){return this.attributes.get(key);}
    add(option){this.options.push(option);}
  }
  const nodes=new Map([...markup.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element()]));
  const byId=id=>nodes.get(id)??null;
  for(const id of ['welcome','loading'])if(byId(id))byId(id).hidden=true;
  document.getElementById=byId;document.createElement=()=>new Element();document.hasFocus=()=>true;
  document.body=new Element();
  const session=createPlaySession();session.start();
  const effects=[],restored=[],roomEvents=[],streetActions=[],settlements=[];
  let socket,room,onComplete,seat=null;
  class Socket extends EventTarget {
    constructor(){super();socket=this;this.messages=[];}
    open(){this.readyState=1;this.dispatchEvent(new Event('open'));}
    close(){this.readyState=3;}
    send(data){this.messages.push(JSON.parse(data));}
    receive(message){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({v:1,...message})}));}
  }
  const stall={...position,id:'taiping-tofu',kind:'tofu',interactionKind:'food-stinky-tofu'};
  const shops={stall,dealer:{...position,id:RENTAL_SHOPS[0].anchorId},market:{...position,id:'dufu-fishing'}};
  let nearby=stall;
  const onActivityChange=(_,event)=>{
    if(event.type==='complete')settlements.push(onComplete(event.completedActivity));
  };
  const orders=createStreetOrders({onChange:onActivityChange});
  const worldMock={
    getState:()=>position,getInteractionCandidate:()=>null,getStreetToyState:()=>({equipment:{}}),
    findNearbyStreetLife:()=>nearby?[nearby]:[],
    getStreetPlayState:()=>({order:orders.getState(),trick:null,candidate:nearby===stall?stall:null,seat}),
    getPlaceInteractionCandidate:()=>({place:{kind:'plastic-stool'},anchor:{seatId:'stall:stool:0'}}),
    applyStreetEconomyEffects(result){effects.push(result.effects[0]);},
    restoreStreetToyEquipment(equipment){restored.push(equipment);},
    actStreetPlay(action,value){
      streetActions.push(action);
      if(action==='order-start')return orders.accept(stall,position);
      if(action==='order-select')return orders.select(value);
      if(action==='order-plate')return orders.plate();
      if(action==='order-deliver')return orders.deliver(position);
      if(action==='sit'||action==='stand'){
        seat=action==='sit'?{seatId:value}:null;
        api.present({type:'presentation',state:{seatId:seat?.seatId??null}});
        return true;
      }
      return false;
    },
    stopMovement(){},setAutoWalk(){},setRoute(){},
    attachFriends(factory){room=factory({});return room;},
    setStreetPeerPresentation(id,state){roomEvents.push(['seat',id,state.seatId]);},
    removeStreetPeerPresentation(id){roomEvents.push(['drop',id]);},
    applyStreetPeerToyAction(id,action){roomEvents.push(['drink',id,action.sku]);},
  };
  const loadModule=async id=>{
    if(id.endsWith('room-protocol.mjs'))return protocol;
    if(id.endsWith('multiplayer-client.mjs'))return {...clientModule,
      createMultiplayerClient:options=>clientModule.createMultiplayerClient({...options,WebSocketType:Socket})};
    if(id.endsWith('food-play.mjs'))return {FOOD_RECIPES,NOODLE_STYLES};
    if(id.endsWith('delivery.mjs'))return {qualifyDeliveryPickup};
    assert.equal(id,'./multiplayer-peers.mjs');
    return {createMultiplayerPeers:()=>({
      receive(member,event){roomEvents.push([event,member.peerId,member.state?.fishing]);},
      render(){},actors:()=>[],remove(){},clear(){},
    })};
  };
  const api=runInNewContext(app+`
    world=worldMock; hud={update(){},setArrivalBanner(){}}; journey={snapshot:()=>({trackedTarget:null})}; experience={get:()=>null}; syncPhotoFilter=()=>{}; _foodPlayMod={FOOD_RECIPES,NOODLE_STYLES};
    ({bindEconomy,settleStreetActivity,commitEconomyAction,commitFishingAction,streetAction,syncStreetPlay,showPanel,closePanels,handleAction,
      dealerPickup,deliveryAction,deliveryHudState,rideChallengeHudState,get scooter(){return scooterSession;},
      bindStreetInput(){bindStreetActionInput((target,type,fn,options)=>target.addEventListener(type,fn,options));},
      join(){friendsPanel=bindFriendsPanel();return $('friends-form').onsubmit({preventDefault(){}});},
      present(event){friendsPanel.presentStreetEvent(event);},
      click(action,sku){return economyUi.handleAction(action,sku);},
      close(){friendsPanel?.leave();economyDisposed=true;economyUi.dispose();scooterSession.dispose();}});
  `,{
    ...i18n,document,window,performance,URLSearchParams,location:{search:'?room=ROOM&roomServer=ws%3A%2F%2Flocalhost'},
    createPlaySession:()=>session,createDialoguePicker:()=>null,createArrivalBannerTracker:()=>({update(){}}),
    bindCarpoolControls,vehicleSpec,hasMapPosition:()=>false,quoteSharedRideFee,
    openEconomyStore:ledger.open,createEconomyUi:options=>createEconomyUi({...options,deferHiddenPanels:false,doc:document}),
    createScooterSession,DELIVERY_ROUTES,getDeliveryRoute,qualifyDeliveryPickup,isWeatherMode,
    economyCodes,economyResult,formatCoins,formatEconomyError,DEFAULT_FISHING_LOADOUT,PRODUCTS,streetPlayControls,updateFishingMeter,
    createUndergroundMapFocusState,createExportLock,createAdaptiveStartupBudget,createSpawnHydrationCoordinator,BOOT_PHASES,createBootPrefetchStateMachine,
    applyStreetActionPriority,pickPrimaryStreetAction,
    loadGameplayRuntime:async()=>{
      const rt=await loadGameplayRuntime();
      return {
        ...rt,
        economyStore:{...rt.economyStore,openEconomyStore:ledger.open},
        economyUi:{...rt.economyUi,createEconomyUi:options=>createEconomyUi({...options,deferHiddenPanels:false,doc:document})},
      };
    },
    FOOD_RECIPES,NOODLE_STYLES,RENTAL_SHOPS,
    loadModule,worldMock,Option:class{constructor(label,value){Object.assign(this,{label,value});}},
    encodePlayerAppearance:()=>undefined,setTimeout:()=>0,clearTimeout(){},focusModal(){},restoreModalFocus(target){target?.focus();},
  });
  extendWorld?.(worldMock,api);
  onComplete=api.settleStreetActivity;
  return {api,session,document,window,orders,byId,ledger,effects,restored,roomEvents,streetActions,settlements,
    visit(shop){nearby=shops[shop]??null;},
    get socket(){return socket;},get room(){return room;}};
}

if(import.meta.main)test('short order, shop, consumable and equipment persist with one settlement and one action per click',async()=>{
  const f=fixture(),{api,byId,ledger,orders}=f;
  await api.bindEconomy();
  const buttons=()=>byId('street-life-actions').children.map(button=>button.dataset.streetAction);
  api.syncStreetPlay();
  assert.ok(buttons().includes('order-start'));
  api.streetAction('order-start');
  assert.ok(buttons().includes('order-select'));
  for(const id of orders.getState().order.requiredSelections)api.streetAction('order-select',id);
  orders.update(STREET_ORDER_COOK_DURATION_SECONDS*.95,position);
  api.streetAction('interact');
  assert.ok(buttons().includes('order-deliver'));
  const trigger=byId('inventory-button');
  api.showPanel('inventory-panel',trigger);
  assert.equal(orders.getState().phase,'ready');
  api.closePanels();
  assert.ok(f.document.activeElement===trigger||f.document.activeElement===byId('world'));
  api.streetAction('interact');
  await Promise.all(f.settlements);
  for(let i=0;i<4;i++)api.syncStreetPlay();
  assert.equal(byId('wallet-balance').textContent,'25');
  await api.settleStreetActivity(orders.getState().lastCompleted);
  assert.equal(ledger.read().balance,25);

  assert.ok(!buttons().includes('trick-start'));
  await api.settleStreetActivity(orderReward);
  assert.equal(ledger.read().balance,50);
  let finishWrite,enteredWrite;
  const inFlight=new Promise(resolve=>{enteredWrite=resolve;});
  ledger.beforeCommit(()=>new Promise(resolve=>{finishWrite=resolve;enteredWrite();}));
  api.showPanel('shop-panel',byId('wallet-button'));
  const buy=api.click('purchase','confetti-cannon');
  await inFlight;
  api.showPanel('inventory-panel',byId('inventory-button'));
  f.document.hidden=true;
  assert.equal((await api.click('purchase','confetti-cannon')).code,economyCodes.DUPLICATE_OPERATION);
  assert.equal(f.effects.length,0);
  finishWrite();
  assert.equal((await buy).ok,true);
  f.document.hidden=false;
  assert.equal(ledger.read().inventory['confetti-cannon'],1);
  await api.click('use','confetti-cannon');
  await api.click('purchase','glow-bracelet');
  await api.click('equip','glow-bracelet');
  const remaining=50-quoteProduct('confetti-cannon')-quoteProduct('glow-bracelet');
  assert.equal(ledger.read().balance,remaining);
  assert.deepEqual(f.effects.map(effect=>effect.type),
    ['purchase-completed','burst-confetti','purchase-completed','set-avatar-accessory']);
  assert.ok(Object.keys(ledger.read().operations).every(id=>id.length>0));
  api.close();

  const refreshed=fixture(ledger);
  await refreshed.api.bindEconomy();
  assert.equal(refreshed.byId('wallet-balance').textContent,String(remaining));
  assert.deepEqual(refreshed.restored,[{wrist:'glow-bracelet'}]);
  assert.match(refreshed.byId('inventory-panel').innerHTML,/发光手环/);
  assert.doesNotMatch(refreshed.byId('inventory-panel').innerHTML,/data-sku="confetti-cannon"/);
  assert.match(refreshed.byId('inventory-panel').innerHTML,/<td>彩纸炮<\/td>/);
  assert.deepEqual(refreshed.effects,[]);
  refreshed.api.close();
});

if(import.meta.main)test('Escape closes the tools menu, restores summary focus and keeps the held bowl',async()=>{
  const {api,byId,document,streetActions}=fixture();
  await api.bindEconomy();
  byId('tools-menu').open=true;
  byId('tools-menu').append(byId('album-button'));
  byId('album-button').focus();
  api.handleAction('back');
  assert.equal(byId('tools-menu').open,false);
  assert.equal(document.activeElement,byId('tools-menu-toggle'));
  assert.deepEqual(streetActions,[]);
  api.close();
});

if(import.meta.main)test('only committed local actions emit effects and room messages stay outside the ledger',async t=>{
  const f=fixture(),{api,ledger,byId}=f;
  await api.bindEconomy();
  t.after(()=>api.close());
  await api.settleStreetActivity(orderReward);
  byId('friends-name').value='小林';
  await api.join();
  const socket=f.socket;
  socket.open();
  socket.receive({type:'welcome',peerId:'self',roomCode:'ROOM',social:protocol.SOCIAL_CAPABILITY,
    peers:[{peerId:'friend',name:'朋友',social:protocol.SOCIAL_CAPABILITY,state:{...position,yaw:0,mode:'walk',heldItem:null,seq:0}}]});
  api.syncStreetPlay();
  const sit=byId('street-life-actions').children.find(({dataset})=>dataset.streetAction==='sit');
  api.streetAction(sit.dataset.streetAction,sit.dataset.value);
  assert.ok(socket.messages.some(message=>message.type==='sit'));
  api.streetAction('stand');
  assert.ok(socket.messages.some(message=>message.type==='stand'));
  const before=ledger.read();
  socket.receive({type:'peer_sit',peerId:'friend',seatId:'stall:stool:1'});
  f.room.frame(100,{renderOriginX:0,renderOriginZ:0,...position},()=>({...position,yaw:0,mode:'walk'}));
  socket.receive({type:'peer_toy',peerId:'friend',productId:'confetti-cannon'});
  socket.receive({type:'peer_wear',peerId:'friend',productId:'glow-bracelet'});
  socket.receive({type:'drink_invite',peerId:'friend',drinkId:'iced-drink',inviteSeq:0});
  byId('friends-actions').children[0].children[0].children[1].onclick();
  assert.ok(socket.messages.some(message=>message.type==='drink_reply'&&message.accepted));
  socket.receive({type:'drink_result',peerId:'friend',targetId:'self',drinkId:'iced-drink',inviteSeq:0,accepted:true});
  assert.ok(f.roomEvents.some(([type,id,sku])=>type==='drink'&&id==='friend'&&sku==='iced-drink'));
  assert.ok(f.roomEvents.some(([type,id,seat])=>type==='seat'&&id==='friend'&&seat==='stall:stool:1'));
  assert.ok(f.roomEvents.some(([type])=>type==='wear'));
  assert.ok(f.roomEvents.some(([type])=>type==='toy'));
  assert.deepEqual(ledger.read(),before);

  await api.click('purchase','iced-drink');
  ledger.beforeCommit(tx=>tx.abort());
  assert.equal((await api.click('gift','iced-drink')).code,economyCodes.TRANSACTION_ABORTED);
  assert.equal(ledger.read().inventory['iced-drink'],1);
  assert.equal(f.effects.length,1);
  assert.equal(socket.messages.filter(message=>message.type==='drink_invite').length,0);
  assert.equal((await api.click('gift','iced-drink')).ok,true);
  assert.equal(ledger.read().inventory['iced-drink'],undefined);
  assert.equal(socket.messages.filter(message=>message.type==='drink_invite').length,1);
});

if(import.meta.main)test('app publishes the committed scooter and the same ride display to the room, horn and challenge',async t=>{
  const ledger=ledgerFixture({...createEconomyState(),balance:PRODUCTS.scooter.price+300});
  const route=DELIVERY_ROUTES[0],horn='scooter-horn-dual',heard=[];
  let loadout,mode='walk';
  const getRideDisplay=()=>mode==='ride'?{...loadout,kind:'scooter',stunt:'wheelie',phase:.2}:null;
  const f=fixture(ledger,world=>Object.assign(world,{
    getState:()=>({...position,mobility:{mode,vehicleKind:mode==='ride'?'scooter':'bike',speed:0}}),
    getRideDisplay,
    setVehicleLoadout:value=>{loadout=value;},requestVehicleMount(kind,{fromDock}){
      assert.equal(kind,'scooter');assert.equal(fromDock,true);mode='ride';return {accepted:true};
    },
    requestBikeToggle(){mode='walk';return {accepted:true};},
    ringBikeBell(){heard.push(loadout.horn);return true;},
  }));
  const {api,byId}=f;
  await api.bindEconomy();
  t.after(()=>api.close());
  assert.equal((await api.handleAction('vehicle-select','scooter')).code,'dealer_required');
  f.visit('dealer');
  assert.equal((await api.handleAction('vehicle-select','scooter')).code,'vehicle_required');
  ledger.beforeCommit(tx=>tx.abort());
  assert.equal((await api.click('purchase','scooter')).code,'transaction_aborted');
  assert.equal(loadout.modelId,'bike');
  assert.ok((await api.click('purchase','scooter')).ok);
  assert.ok((await api.click('purchase',horn)).ok);
  api.showPanel('inventory-panel',byId('inventory-button'));
  assert.ok((await api.click('equip-vehicle-part',horn)).ok);
  assert.ok((await api.handleAction('vehicle-select','scooter')).ok);
  api.closePanels();
  assert.ok((await api.dealerPickup()).accepted);

  byId('friends-name').value='小林';
  await api.join();
  const {socket,room}=f;
  socket.open();
  socket.receive({type:'welcome',peerId:'self',roomCode:'ROOM',ride:protocol.RIDE_CAPABILITY,
    peers:[{peerId:'friend',name:'朋友',ride:protocol.RIDE_CAPABILITY,state:{...position,yaw:0,mode:'walk',heldItem:null,seq:0}}]});
  room.frame(100,{renderOriginX:0,renderOriginZ:0,...position},()=>({...position,yaw:0,mode:'bike',ride:getRideDisplay()}));
  const sent=socket.messages.find(message=>message.type==='state');
  assert.equal(sent.ride.kind,'scooter');
  assert.equal(sent.ride.horn,horn);
  api.handleAction('bell');
  assert.deepEqual(heard,[horn]);
  assert.ok(socket.messages.some(message=>message.type==='ride_horn'));
  const before=ledger.read();
  api.showPanel('friends-panel',byId('friends-button'));
  socket.receive({type:'ride_challenge',challengeId:'race-1',seq:0,status:'invited',remainingMs:15000,elapsedMs:0,
    route:{id:route.routeId,start:route.pickup,finish:route.checkpoints.at(-1)},participantIds:['friend','self'],
    riders:[{peerId:'friend',ready:false,vehicle:null,timeMs:null},{peerId:'self',ready:false,vehicle:null,timeMs:null}],winnerId:null});
  assert.ok(api.handleAction('ride-reply',true));
  assert.ok(socket.messages.some(message=>message.type==='ride_reply'&&message.accepted));
  api.closePanels();
  assert.deepEqual(api.rideChallengeHudState().ride,sent.ride);
  assert.ok(api.handleAction('ride-leave'));
  assert.deepEqual(ledger.read(),before);
  assert.ok((await api.handleAction('bike')).accepted);
  room.frame(200,{renderOriginX:0,renderOriginZ:0,...position},()=>({...position,yaw:0,mode:'walk'}));
  assert.equal(socket.messages.filter(message=>message.type==='state').at(-1).ride,null);
});

if(import.meta.main)test('app delivery keeps its wallet and reward receipt behind the commit boundary',async t=>{
  const [route]=DELIVERY_ROUTES,[bend,finish]=route.checkpoints;
  let evidence={...route.pickup,dtMs:100,kind:'bike',positionRevision:0,
    mobility:{mode:'ride',vehicleKind:'bike',speed:0,distanceRidden:0}};
  const f=fixture(undefined,world=>Object.assign(world,{getState:()=>evidence,getDeliveryEvidence:()=>evidence}));
  const {api,ledger,byId}=f;
  await api.bindEconomy();
  t.after(()=>api.close());
  assert.ok((await api.deliveryAction('begin',route.routeId)).ok);
  api.scooter.sampleDelivery();
  function sample(point,speed){
    const distance=Math.hypot(point.x-evidence.x,point.z-evidence.z);
    evidence={...evidence,x:point.x,y:point.y,z:point.z,
      mobility:{...evidence.mobility,speed,distanceRidden:evidence.mobility.distanceRidden+distance}};
    api.scooter.sampleDelivery();
  }
  for(const [start,end] of [[route.pickup,bend],[bend,finish]]){
    const ticks=Math.ceil(Math.hypot(end.x-start.x,end.z-start.z)/.5);
    for(let i=1;i<=ticks;i++)sample(Object.fromEntries(['x','y','z'].map(axis=>[axis,start[axis]+(end[axis]-start[axis])*i/ticks])),5);
    assert.ok((await api.scooter.advanceDelivery()).ok);
  }
  for(let i=0;i<6;i++)sample(finish,0);
  assert.equal(api.deliveryHudState().canComplete,true);
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  ledger.beforeCommit(async()=>{entered.resolve();await release.promise;});
  const handoff=api.deliveryAction('complete');
  const repeat=api.deliveryAction('complete');
  await entered.promise;
  assert.equal(api.deliveryHudState().completed,undefined);
  assert.equal(byId('wallet-balance').textContent,'0');
  api.showPanel('inventory-panel',byId('inventory-button'));
  release.resolve();
  assert.ok((await handoff).ok);
  assert.ok((await repeat).ok);
  api.closePanels();
  assert.equal(api.deliveryHudState().completed,undefined);
  assert.equal(byId('wallet-balance').textContent,String(route.reward));
  assert.equal(Object.keys(ledger.read().settlements).length,1);
});

if(import.meta.main)test('shop transactions use the current roaming clock and publish committed ledger rows',async t=>{
  let clock;
  const balance=PRODUCTS.scooter.price+PRODUCTS['folding-bike'].price+300;
  const ledger=ledgerFixture({...createEconomyState(),balance});
  const f=fixture(ledger,world=>{
    world.getClockState=({roaming})=>{assert.equal(roaming,true);return clock;};
  });
  const {api,byId}=f;
  t.after(api.close);
  await api.bindEconomy();
  f.visit('dealer');
  const buy=await api.click('purchase','folding-bike');
  assert.ok(buy.ok);
  assert.equal(buy.effects[0].amount,quoteProduct('folding-bike'));
  clock={hour:23,weather:'clear'};
  api.showPanel('shop-panel',byId('wallet-button'));
  const buyAtNight=await api.click('purchase','scooter');
  assert.ok(buyAtNight.ok);
  assert.notEqual(quoteProduct('scooter',clock),quoteProduct('scooter'));
  assert.equal(buyAtNight.effects[0].amount,quoteProduct('scooter',clock));
  assert.ok((await api.click('trade-in-vehicle','scooter')).ok);

  clock={hour:7,weather:'rain'};
  const testDrive=await api.click('test-drive','micro-ev');
  assert.ok(testDrive.ok);
  assert.equal(api.scooter.view().selected,'micro-ev');
  assert.equal(api.scooter.entitlement('micro-ev').mode,'test-drive');
  const beforeRent=ledger.read();
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  ledger.beforeCommit(async()=>{entered.resolve();await release.promise;});
  const rent=api.click('day-rent','micro-ev');
  await entered.promise;
  assert.equal(api.scooter.entitlement('micro-ev').mode,'test-drive');
  assert.equal(byId('wallet-balance').textContent,String(beforeRent.balance));
  release.resolve();
  assert.ok((await rent).ok);
  assert.equal(api.scooter.entitlement('micro-ev').mode,'day-rent');
  const rentAmount=quoteVehicleRental('micro-ev','day-rent',clock);
  assert.equal(ledger.read().ledger.at(-1).amount,-rentAmount);

  const fish={catchId:'cast:live-price',speciesId:'grass-carp',weightG:1200,lengthCm:42};
  f.visit('stall');
  for(const sku of ['bamboo-rod','plain-bait-pack'])assert.ok((await api.click('purchase',sku)).ok);
  assert.ok((await api.click('select-rod','bamboo-rod')).ok);
  assert.ok((await api.click('select-bait','plain-bait-pack')).ok);
  f.visit('market');
  assert.ok((await api.commitFishingAction('beginFishingCast',{castId:fish.catchId})).ok);
  assert.ok((await api.commitFishingAction('keepCatch',fish)).ok);
  const sold=await api.click('sell-catch',fish.catchId);
  const fishPrice=quoteCatch(fish,clock);
  assert.ok(sold.ok);
  assert.notEqual(fishPrice,quoteCatch(fish));
  const committed=ledger.read();
  assert.equal(committed.ledger.at(-1).amount,fishPrice);
  assert.equal(committed.ledger.at(-1).balanceAfter,committed.balance);
  assert.equal(byId('wallet-balance').textContent,String(committed.balance));
  assert.match(byId('inventory-panel').innerHTML,new RegExp(`\\+${fishPrice} 长沙币`));
});
