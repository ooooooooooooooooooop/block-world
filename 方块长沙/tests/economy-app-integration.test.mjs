import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {appBody} from './helpers/app-vm.mjs';
import {createPlaySession} from '../src/play-session.mjs';
import {createEconomyUi,formatCoins,formatEconomyError} from '../src/economy-ui.mjs';
import {ECONOMY_CODES as economyCodes,economyResult} from '../src/economy-core.mjs';
import {openEconomyStore} from '../src/economy-store.mjs';
import {DEFAULT_FISHING_LOADOUT,PRODUCTS} from '../src/economy-catalog.mjs';
import {createStreetOrders,STREET_ORDER_COOK_DURATION_SECONDS} from '../src/street-orders.mjs';
import {FOOD_RECIPES,NOODLE_STYLES} from '../src/food-play.mjs';
import {createUndergroundMapFocusState,streetPlayControls,updateFishingMeter} from '../src/game-hud.mjs';
import {createStreetTricks,TRICK_ACTIONS} from '../src/street-tricks.mjs';
import {createExportLock} from '../src/postcard-zip.mjs';
import * as i18n from '../src/i18n.mjs';
import * as clientModule from '../src/multiplayer-client.mjs';
import * as protocol from '../src/room-protocol.mjs';

const markup=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const app=appBody().replace(/import\('\.(\/[^']+)'\)/g,"loadModule('.$1')");
const orderReward={activityId:'street-stall-order',settlementId:'order-1',outcome:'excellent'};
const position={x:0,y:0,z:0};

export function ledgerFixture(){
  let committed,holdCommit,queue=Promise.resolve();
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
  return {open:()=>openEconomyStore({indexedDB}),beforeCommit(fn){holdCommit=fn;},read:()=>structuredClone(committed)};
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
    querySelectorAll(){return [];}
    setAttribute(key,value){this.attributes.set(key,value);}
    getAttribute(key){return this.attributes.get(key);}
    add(option){this.options.push(option);}
  }
  const nodes=new Map([...markup.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element()]));
  const byId=id=>nodes.get(id)??null;
  document.getElementById=byId;document.createElement=()=>new Element();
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
  const stall={...position,id:'stall',interactionKind:'food-stinky-tofu'};
  const onActivityChange=(_,event)=>{
    if(event.type==='complete')settlements.push(onComplete(event.completedActivity));
  };
  const orders=createStreetOrders({onChange:onActivityChange});
  const tricks=createStreetTricks({onChange:onActivityChange});
  const worldMock={
    getState:()=>position,getInteractionCandidate:()=>null,getStreetToyState:()=>({equipment:{}}),
    getStreetPlayState:()=>({order:orders.getState(),trick:tricks.getState(),candidate:stall,seat}),
    getPlaceInteractionCandidate:()=>({place:{kind:'plastic-stool'},anchor:{seatId:'stall:stool:0'}}),
    applyStreetEconomyEffects(result){effects.push(result.effects[0]);},
    restoreStreetToyEquipment(equipment){restored.push(equipment);},
    actStreetPlay(action,value){
      streetActions.push(action);
      if(action==='order-start')return orders.accept(stall,position);
      if(action==='order-select')return orders.select(value);
      if(action==='order-plate')return orders.plate();
      if(action==='order-deliver')return orders.deliver(position);
      if(action==='trick-start')return tricks.start(position);
      if(action==='trick-input')return tricks.input(value,position);
      if(action==='sit'||action==='stand'){
        seat=action==='sit'?{seatId:value}:null;
        api.present({type:'presentation',state:{seatId:seat?.seatId??null}});
        return true;
      }
      return false;
    },
    stopMovement(){},setAutoWalk(){},
    attachFriends(factory){room=factory({});return room;},
    setStreetPeerPresentation(id,state){roomEvents.push(['seat',id,state.seatId]);},
    removeStreetPeerPresentation(id){roomEvents.push(['drop',id]);},
    applyStreetPeerToyAction(id,action){roomEvents.push(['drink',id,action.sku]);},
  };
  const loadModule=async id=>{
    if(id.endsWith('room-protocol.mjs'))return protocol;
    if(id.endsWith('multiplayer-client.mjs'))return {...clientModule,
      createMultiplayerClient:options=>clientModule.createMultiplayerClient({...options,WebSocketType:Socket})};
    assert.equal(id,'./multiplayer-peers.mjs');
    return {createMultiplayerPeers:()=>({
      receive(member,event){roomEvents.push([event,member.peerId,member.state?.fishing]);},
      render(){},actors:()=>[],remove(){},clear(){},
    })};
  };
  const api=runInNewContext(app+`
    world=worldMock; syncPhotoFilter=()=>{};
    ({bindEconomy,settleStreetActivity,commitEconomyAction,commitFishingAction,streetAction,syncStreetPlay,showPanel,closePanels,handleAction,
      bindStreetInput(){bindStreetActionInput((target,type,fn,options)=>target.addEventListener(type,fn,options));},
      join(){friendsPanel=bindFriendsPanel();return $('friends-form').onsubmit({preventDefault(){}});},
      present(event){friendsPanel.presentStreetEvent(event);},
      click(action,sku){return economyUi.handleAction(action,sku);},
      close(){friendsPanel?.leave();economyUi.dispose();economyStore.close();}});
  `,{
    ...i18n,document,window,performance,URLSearchParams,location:{search:'?room=ROOM&roomServer=ws%3A%2F%2Flocalhost'},
    createPlaySession:()=>session,createDialoguePicker:()=>null,createArrivalBannerTracker:()=>({update(){}}),
    openEconomyStore:ledger.open,createEconomyUi:options=>createEconomyUi({...options,doc:document}),
    economyCodes,economyResult,formatCoins,formatEconomyError,DEFAULT_FISHING_LOADOUT,PRODUCTS,streetPlayControls,updateFishingMeter,
    createUndergroundMapFocusState,createExportLock,FOOD_RECIPES,NOODLE_STYLES,TRICK_ACTIONS,
    loadModule,worldMock,Option:class{constructor(label,value){Object.assign(this,{label,value});}},
    encodePlayerAppearance:()=>undefined,setTimeout:()=>0,clearTimeout(){},focusModal(){},restoreModalFocus(target){target?.focus();},
  });
  extendWorld?.(worldMock,api);
  onComplete=api.settleStreetActivity;
  return {api,session,document,window,orders,tricks,byId,ledger,effects,restored,roomEvents,streetActions,settlements,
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
  assert.equal(f.document.activeElement,trigger);
  api.streetAction('interact');
  await Promise.all(f.settlements);
  for(let i=0;i<4;i++)api.syncStreetPlay();
  assert.equal(byId('wallet-balance').textContent,'25');
  await api.settleStreetActivity(orders.getState().lastCompleted);
  assert.equal(ledger.read().balance,25);

  api.streetAction('trick-start');
  assert.ok(buttons().includes('trick-input'));
  while(f.tricks.getState().phase==='active'){
    const {currentStep,elapsedSeconds}=f.tricks.getState();
    f.tricks.update(currentStep.idealTime-elapsedSeconds,position);
    api.streetAction('trick-input',currentStep.action);
  }
  await Promise.all(f.settlements);
  assert.equal(ledger.read().balance,60);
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
  assert.equal(ledger.read().balance,33);
  assert.deepEqual(f.effects.map(effect=>effect.type),
    ['purchase-completed','burst-confetti','purchase-completed','set-avatar-accessory']);
  assert.ok(Object.keys(ledger.read().operations).every(id=>id.length>0));
  api.close();

  const refreshed=fixture(ledger);
  await refreshed.api.bindEconomy();
  assert.equal(refreshed.byId('wallet-balance').textContent,'33');
  assert.deepEqual(refreshed.restored,[{wrist:'glow-bracelet'}]);
  assert.match(refreshed.byId('inventory-panel').innerHTML,/发光手环/);
  assert.doesNotMatch(refreshed.byId('inventory-panel').innerHTML,/彩纸炮/);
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
