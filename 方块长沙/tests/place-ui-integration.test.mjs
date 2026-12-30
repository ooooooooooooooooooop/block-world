import {appControllers} from './helpers/app-vm.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createPlaySession} from '../src/play-session.mjs';
import {bindGameInput,focusModal,restoreModalFocus} from '../src/game-input.mjs';
import {createExportLock} from '../src/postcard-zip.mjs';
import {createArrivalBannerTracker} from '../src/arrival-banner.mjs';
import {nearbyPlaceDestinations} from '../src/place-interactions.mjs';
import {createJourney} from '../src/journey.mjs';
import {hasMapPosition} from '../src/city-experience.mjs';
import {planCurrentRoute} from '../src/route-resume.mjs';
import {SURFACE_METRO_EXITS} from '../src/wuyi-metro-exits.mjs';
import {RENTAL_SHOPS} from '../src/rental-shop.mjs';
import {placeBasisCopy,renderBasisDisclosure} from '../src/place-basis-copy.mjs';
import {MAP_MAX_SCALE,MAP_MIN_SCALE,computeUndergroundMapView,createUndergroundMapFocusState,drawUndergroundMapBadge,drawUndergroundMapLayer,formatMapScaleText,isUndergroundMapActive,measureUndergroundMapBadge,routeProgressText} from '../src/game-hud.mjs';
import * as i18n from '../src/i18n.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const app=appControllers()+read('../src/app.mjs').replace(/^import .*\r?\n/gm,'').replace(/\bboot\(\);[\s\S]*$/,'');
const html=read('../index.html');

async function fixture(){
  const win=new EventTarget(),document=new EventTarget(),elements=new Map(),calls=[];
  let clock=0;
  const element=()=>Object.assign(new EventTarget(),{hidden:true,disabled:false,dataset:{},style:{},textContent:'',classList:{add(){},remove(){},toggle(){}},setAttribute(){},removeAttribute(){},
    ownerDocument:document,tabIndex:0,querySelector:()=>null,querySelectorAll:()=>[],
    contains(child){return this.querySelectorAll().includes(child);},
    closest(){return this.hidden?this:null;},matches(selector){return selector===':disabled'&&this.disabled;},
    focus(){},append(...children){(this.children??=[]).push(...children);},appendChild(child){(this.children??=[]).push(child);return child;},replaceChildren(...children){this.children=children;}});
  for(const [,id] of html.matchAll(/\bid="([^"]+)"/g))elements.set(id,element());
  const get=id=>elements.get(id)??null;
  win.performance={now:()=>clock};
  win.getComputedStyle=()=>({visibility:'visible'});
  const canvas=get('world');
  Object.assign(document,{getElementById:get,createElement:element,defaultView:win,activeElement:canvas,hasFocus:()=>true});
  canvas.ownerDocument=document;
  const destination={id:'p',name:'附近景点',world:{x:4,z:0},position:{source:'map'}};
  const session=createPlaySession(),metro={kind:'metro',id:'metro',exit:SURFACE_METRO_EXITS[0]};
  const world={npc:false,place:metro,interact(){calls.push('npc');return {found:this.npc,message:'原提示'};},
    getInteractionCandidate(){return this.npc;},getPlaceInteractionCandidate(){calls.push('place');return this.place?{place:this.place}:null;},
    stopMovement(){},endInteraction(){},setAutoWalk(){},setRoute(){},getMapPlaces:()=>[destination],
    setWelcomePreview(){},update(){},render(){},getClockState:()=>({kind:'realtime',hour:12,time:'day',weather:'clear'}),
    getState:()=>({x:0,y:0,z:0,distanceWalked:0,mobility:{mode:'walk'}}),
    getTravelState:()=>({phase:'walking',remainingMeters:4,estimatedSeconds:3})};
  let pendingRoute;
  world.planPlaceRoute=(_,p)=>{calls.push(p.id);return new Promise(resolve=>{pendingRoute=resolve;});};
  const api=runInNewContext(app+`
    world=testWorld;
    scheduleTick=()=>{};
    openNpc=()=>{testCalls.push('openNpc');showPanel('npc-dialog');};
    ensureGraph=async()=>({});
    syncAudioActivity=()=>{};
    hud={update(){},setArrivalBanner(){}};
    experience={registerPlace:p=>({id:p.id})};
    journey=testJourney;
    input=bindGameInput({canvas:$('world'),getContext:session.snapshot,getModal:activeModal,onAction:handleAction,onManualMove:()=>clearRest()});
    ({start,showPanel,closePanels,handleAction,updateInteractionHint,get resting(){return restingBenchId;},get announced(){return announcedDiscoveries;},input});
  `,{...i18n,document,performance:win.performance,createPlaySession:()=>session,createDialoguePicker:()=>null,
    createArrivalBannerTracker,createJourney,planCurrentRoute,nearbyPlaceDestinations,hasMapPosition,routeProgressText,bindGameInput,focusModal,restoreModalFocus,
    createExportLock,RENTAL_SHOPS,placeBasisCopy,renderBasisDisclosure,formatClockHour:String,testWorld:world,testCalls:calls,
    testJourney:createJourney({pois:[destination],legacyVisited:[destination.id]}),setTimeout:(cb,ms)=>{if(!ms||ms<=200)setImmediate(cb);return 0;},clearTimeout(){},
    localStorage:{setItem(){}},manifest:{},requestAnimationFrame:(()=>{let n=0;return cb=>{if(++n<=8)setImmediate(()=>cb(0));return n;};})(),
    MAP_MAX_SCALE,MAP_MIN_SCALE,computeUndergroundMapView,createUndergroundMapFocusState,drawUndergroundMapBadge,drawUndergroundMapLayer,formatMapScaleText,isUndergroundMapActive,measureUndergroundMapBadge});
  const key=code=>{
    clock+=10;
    const event=new Event('keydown',{cancelable:true});
    Object.defineProperties(event,{code:{value:code},timeStamp:{value:clock}});
    win.dispatchEvent(event);
  };
  await api.start();
  return {api,get,key,session,world,calls,finishRoute:()=>pendingRoute({reachable:true,distance:4})};
}

test('estimated benches and signs show the placement basis and keep straight-line directions',async()=>{
  const f=await fixture(),note='景点设施位置按地图道路边缘估算';
  f.world.place={id:'bench',kind:'bench',estimated:true};
  f.key('KeyE');
  assert.equal(f.api.resting,'bench');
  assert.ok(f.get('npc-hint').children.join('').includes(note));
  f.world.place={id:'guide',kind:'guidepost',name:'景点导览',estimated:true};
  f.key('KeyE');
  assert.equal(f.get('place-basis').textContent,'街区导览牌');
  const collectText=node=>[node?.textContent??'',...(node?.children??[]).map(collectText)].join('\n');
  const disclosureText=collectText(f.get('place-basis-disclosure'));
  assert.ok(disclosureText.includes('设施位置参考地图道路边缘推算，路牌指向尚未逐一现场核对。'));
  assert.ok([...f.get('place-nearby').children].some(li=>li.textContent.includes('4 米（直线）')));
});

test('key E gives NPC priority and is blocked in dialogue, photo, panel and lightbox contexts',async()=>{
  const f=await fixture();f.world.npc={id:'zhou',namedNpc:true,distance:1};f.key('KeyE');
  assert.ok(f.calls.includes('npc')&&f.calls.includes('openNpc'));
  const beforeBlocked=f.calls.filter(c=>c==='npc'||c==='openNpc').length;
  f.key('KeyE');f.api.closePanels();f.session.enterPhoto();f.key('KeyE');f.session.exitPhoto();
  f.api.showPanel('help-panel');f.key('KeyE');f.api.closePanels();
  f.get('postcard-lightbox').hidden=false;f.key('KeyE');
  assert.equal(f.calls.filter(c=>c==='npc'||c==='openNpc').length,beforeBlocked);
});

test('the place navigation button plans the nearby POI and an old request cannot close a reopened panel',async()=>{
  const f=await fixture();f.key('KeyE');
  assert.equal(f.session.panel,'place-panel');assert.equal(f.get('place-route').hidden,false);
  f.get('place-route').onclick();await new Promise(setImmediate);
  assert.ok(f.calls.includes('p'));
  f.api.closePanels();f.key('KeyE');f.finishRoute();
  await new Promise(setImmediate);
  assert.equal(f.session.panel,'place-panel');
  assert.equal(f.get('route-phase').textContent,'步行前往');
});

test('the guide selected by the world hides the auto hint while keeping the E panel',async()=>{
  const f=await fixture(),place={kind:'landmark-guide',id:'landmark',name:'Guide title',
    basis:'Estimated from the assembled entrance',description:'Architecture description'};
  f.world.npc=true;
  f.world.place=place;
  f.world.getInteractionCandidate=()=>null;
  f.world.interact=()=>({found:false,placeCandidate:{place}});
  f.api.updateInteractionHint();
  assert.equal(f.get('npc-hint').hidden,true);
  assert.equal((f.get('npc-hint').children??[]).join(''),'');
  f.calls.length=0;
  f.key('KeyE');
  assert.equal(f.session.panel,'place-panel');
  assert.equal(f.get('place-description').textContent,place.description);
  assert.equal(f.get('place-basis').textContent,place.basis);
  assert.equal(f.calls.includes('openNpc'),false);
});

test('starting with a restored discovery seeds deduplication and the first movement ends bench rest',async()=>{
  const f=await fixture();
  assert.ok(f.api.announced.has('p'));
  f.world.place={kind:'bench',id:'bench'};f.key('KeyE');
  assert.equal(f.api.resting,'bench');
  f.key('KeyW');assert.equal(f.api.resting,null);assert.equal(f.api.input.sample().forward,1);
});

test('district data is shipped by the build and both map layers draw before the player',()=>{
  assert.match(read('../scripts/build.mjs'),/'district-boundaries\.geojson'/);
  assert.match(html,/id="arrival-banner" role="status" aria-live="polite"/);
  assert.ok(app.indexOf('c.drawImage(mapBase')<app.indexOf('drawMetroMarkers(c,'));
  assert.ok(app.indexOf('drawMetroMarkers(c,')<app.indexOf('c.arc(px,py'));
  const hud=read('../src/game-hud.mjs');
  assert.ok(hud.indexOf('drawMetroMarkers(c,')<hud.indexOf('c.translate(...goalPoint)'));
  assert.ok(hud.indexOf('drawMetroMarkers(c,')<hud.indexOf('c.rotate(state.yaw)'));
});

test('passport captures keyboard focus and Escape restores walking without held input',async()=>{
  const f=await fixture();
  const opener=f.get('journey-button'),close=f.get('journey-title'),last=f.get('passport-milestones');
  const doc=f.get('world').ownerDocument;
  for(const element of [opener,close,last,f.get('world')]){
    element.hidden=false;
    element.isConnected=true;
    element.focus=()=>{doc.activeElement=element;};
    element.getClientRects=()=>[{}];
  }
  const panel=f.get('journey-panel');
  panel.querySelector=()=>close;
  panel.querySelectorAll=()=>[close,last];
  opener.focus();
  f.key('KeyW');assert.equal(f.api.input.sample().forward,1);
  f.key('KeyB');assert.equal(doc.activeElement,close);
  f.key('ArrowUp');assert.equal(f.api.input.sample().forward,0);
  f.key('Enter');assert.equal(f.session.panel,'journey-panel');
  last.focus();f.key('Tab');assert.equal(doc.activeElement,close);
  f.key('Escape');assert.ok(doc.activeElement===opener||doc.activeElement===f.get('world'));
  assert.equal(f.api.input.sample().forward,0);
});
