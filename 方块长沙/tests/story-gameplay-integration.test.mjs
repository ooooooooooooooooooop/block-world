import {appControllers} from './helpers/app-vm.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {createJourney} from '../src/journey.mjs';
import {ITINERARIES} from '../src/itineraries.mjs';
import {completionReceiptText,createGameHud,formatWorldTimeText,itineraryChapter,itineraryFinale,storyObjective,storyArchiveMarkup} from '../src/game-hud.mjs';
import {getLocale,localizedText,message,setLocale,t,TIME_EASTER_EGG_NOTICE} from '../src/i18n.mjs';
import * as story from '../src/story-quests.mjs';
import * as scoring from '../src/photo-scoring.mjs';
import * as filters from '../src/photo-filters.mjs';
import {resolvePhotoCaptionContext} from '../src/photo-caption-context.mjs';
import {POSTCARD_FRAMES} from '../src/custom-postcard.mjs';
import {RENTAL_SHOPS} from '../src/rental-shop.mjs';

import * as THREE from 'three';
import {visibleObjectSubjects} from '../src/scene-subjects.mjs';
import {createWorld} from '../src/world.mjs';
import {COURT_TRANSIT} from '../src/wuyi-transit.mjs';
import {fixture} from './helpers/city-route-world.mjs';

test('photo scoring accepts a landmark whose mesh comes from a different OSM element',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(60,1,.1,100);
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());
  mesh.position.z=-4;
  scene.add(mesh);
  try{
    const objectId='osm:node/3741318540',sourceKeys=['way/123'];
    const visibleSubjects=visibleObjectSubjects([{objectId,name:'橘子洲头',sourceKeys,roots:[mesh]}],camera,scene);
    assert.equal(visibleSubjects[0].osmType,'node');
    assert.equal(visibleSubjects[0].osmId,'3741318540');
    assert.deepEqual(visibleSubjects[0].sourceKeys,sourceKeys);
    assert.ok(scoring.evaluatePhotoShot({visibleSubjects}).breakdown.subject>0);
  }finally{mesh.geometry.dispose();mesh.material.dispose();}
});

const source=await readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
const appBody=appControllers()+source.slice(source.indexOf('const $=')).replace(/\bboot\(\);[\s\S]*$/,'');
const markup=await readFile(new URL('../index.html',import.meta.url),'utf8');
const noop=()=>{};
function appHarness(){
  const elements=new Map(),notifications=[],downloads=[], paints=[],events=[];
  let now=0;
  let written=true;
  const gallery=[],covers=[],cards=[];
  function element(){
    return {hidden:true,style:{},dataset:{},options:[],children:[],value:'',textContent:'',classList:{add:noop,remove:noop,toggle:noop},
      replaceChildren(...items){this.children=items;this.options=items;this.value=items[0]?.value??'';},
      get firstElementChild(){return this.children[0];},
      closest:()=>({open:false}),removeAttribute:noop,setAttribute:noop,remove:noop,focus:noop,
      listeners:new Map(),addEventListener(type,fn){this.listeners.set(type,fn);},
      append(...nodes){this.children.push(...nodes);},
    };
  }
  const byId=id=>{
    if(!elements.has(id))elements.set(id,element());
    return elements.get(id);
  };
  byId('photo-ratio').value='16:9';
  const canvas={
    getContext:()=>({fillRect:noop,strokeRect:noop,fillText:value=>paints.push(value)}),
    toBlob:callback=>callback(new Blob(['png'],{type:'image/png'})),
  };
  const context=createContext({...filters,...story,...scoring,resolvePhotoCaptionContext,POSTCARD_FRAMES,createJourney,RENTAL_SHOPS,
    _storyInit:story,_scoringInit:scoring,_gameHudInit:{completionReceiptText,itineraryFinale,storyObjective,formatWorldTimeText},
    loadGameplayRuntime:async()=>({storyQuests:story,photoScoring:scoring,gameHud:{completionReceiptText,itineraryFinale,storyObjective,formatWorldTimeText}}),
    completionReceiptText,itineraryFinale,getLocale,t,message,localizedText,storyObjective,formatWorldTimeText,TIME_EASTER_EGG_NOTICE,
    PHOTO_LOOKOUTS:[], canvasFont:()=> '18px serif',formatClockHour:()=> '17:45',
    createPlaySession:()=>({panel:null,started:true,photography:true,
      start(){this.started=true;this.photography=false;},snapshot(){return {movement:!this.photography&&!this.panel};}}),createDialoguePicker:noop,
    createArrivalBannerTracker:()=>({reset:noop}),createUndergroundMapFocusState:noop,createExportLock:noop,
    document:{getElementById:byId,createElement:tag=>tag==='canvas'?canvas:element(),hasFocus:()=>true},
    Option:function(label,value){this.label=label;this.value=value;},
    gallery,fetch:async path=>{covers.push(path);return {ok:true,blob:async()=>new Blob(['cover'])};},
    renderCustomPostcard:async(photo,options)=>{cards.push({photo,options});return new Blob(['card'],{type:'image/png'});},
    performance:{now:()=>now},URL,Blob,CustomEvent,window:{dispatchEvent:event=>events.push(event)},
    setTimeout:(cb,ms)=>{if(!ms||ms<=200)setImmediate(cb);return 0;},clearTimeout:noop,requestAnimationFrame:(()=>{let n=0;return cb=>{if(++n<=8)setImmediate(()=>cb(0));return n;};})(),downloadBlob:(blob,name)=>downloads.push({blob,name}),
    storeAlbumPhoto:async(db,photo)=>{
      if(!written)throw Error('failed transaction');
      return {photo,previousStamps:[],stamps:[]};
    },pickAlbumCaption:()=>null,photoId:()=> 'captured',
  });
  runInContext(appBody+`
    _storyQuestsMod=_storyInit;_photoScoringMod=_scoringInit;_gameHudMod=_gameHudInit;
    scheduleTick=()=>{};
    journey=createJourney({onComplete:showCompletion});
    db={};dbAction=async()=>gallery;
    world={getState:()=>({x:0,y:62,z:0,mobility:{mode:'walk'}}),getClockState:()=>({kind:'realtime',hour:12}),
      capture:async()=>new Blob(['image']),
      getLastCapture:()=>testCapture};
    hud={update(){}};
    showPanel=id=>{session.panel=id;document.getElementById(id).hidden=false;};
    toast=text=>messages.push(text);
    saveProgress=()=>{};
    updatePassport=()=>{};
    loadCustomPostcardModule=async()=>({renderCustomPostcard});
    getAlbumController();
  `,Object.assign(context,{messages:notifications}));
  return {context,byId,notifications,downloads,paints,cards,covers,gallery,events,setNow:value=>{now=value;},evaluate:code=>runInContext(code,context),
    setWrite:value=>{written=value;}};
}

test('welcome opens free roaming on the realtime clock with no story note or tutorial',async t=>{
  const {evaluate,byId,context}=appHarness();
  const previousDocument=globalThis.document;
  globalThis.document={getElementById:byId,hidden:true};
  t.after(()=>{try{context.activeHud?.dispose();}finally{globalThis.document=previousDocument;}});
  context.activeHud=createGameHud({world:evaluate('world'),pois:[],getJourney:()=>evaluate('journey'),
    experience:{nearby:()=>[],tracked:()=>null}});
  evaluate(`hud=activeHud;session.started=false;
    world.getClockState=()=>({kind:'realtime',hour:6});
    world.setClockHour=()=>{throw Error('unexpected override');};
    world.setWelcomePreview=()=>{};world.update=()=>{};world.render=()=>{};
    syncAudioActivity=()=>{};bindWelcomeStarts();welcomeEntryController?.ready?.();`);
  evaluate(`characterCreator={open:({enter})=>{if(enter)return start();},close(){}};
    openCharacterCreator=async options=>characterCreator.open(options);`);
  byId('start-button').onclick();
  for(let i=0;i<15;i++)await new Promise(setImmediate);
  assert.match(markup,/id="start-button"[^>]*>(?:单人游戏|正在准备…)/);
  assert.doesNotMatch(markup,/id="welcome-(photo|egg)"/);
  assert.doesNotMatch(markup,/id="(?:objectives|story-objective|story-note|story-show|story-guide)"/);
  assert.equal(evaluate('world.getClockState().hour'),6);
  assert.equal(evaluate('session.started'),true);
  assert.equal(evaluate('session.panel'),null);
  assert.equal(byId('walk-hint').hidden,true);
  assert.equal(evaluate('storyObjective(journey,world.getState())'),null);

  evaluate(`world.interact=()=>({found:true,npcId:'zhou',namedNpcId:'zhou'});
    world.getInteractionCandidate=()=>({id:'zhou',namedNpc:true,distance:1});
    world.getPlaceInteractionCandidate=()=>null;
    handleAction('interact');`);
  assert.deepEqual(byId('npc-story-choices').children.map(button=>button.dataset.storyChoice),['egg-first']);
  byId('npc-story-choices').children[0].onclick();
  assert.equal(evaluate('storyObjective(journey,world.getState())'),null);
  assert.equal(byId('target-bearing').hidden,true);
});

test('the loaded world exits photo lighting at the current realtime hour',async t=>{
  const local = minute => new Date(2026,11,7,12,minute).getTime();
  t.mock.timers.enable({apis:['Date'],now:local(15)});
  const {options}=fixture(t);
  const world=await createWorld(options);
  t.after(()=>world.dispose());
  assert.equal(world.getClockState().hour,6);
  t.mock.timers.setTime(local(30));
  world.update(0,{},false);
  assert.equal(world.getClockState().hour,12);
  world.setClockHour(21,{playing:false,immediate:true});
  assert.equal(world.getClockState().hour,21);
  world.setClockPlaying(true);
  assert.equal(world.getClockState().playing,true);
  world.setTimeMode('day');
  assert.equal(world.getClockState().kind,'preset');
  world.resetRealtimeClock();
  assert.equal(world.getClockState().kind,'realtime');
  world.setPhotoMode(true);
  world.setTimeOfDay(17.5);
  t.mock.timers.setTime(local(45));
  world.update(.1);
  assert.equal(world.getClockState().hour,17.5);
  world.setPhotoMode(false);
  assert.equal(world.getClockState().kind,'realtime');
  assert.equal(world.getClockState().hour,18);
});

test('five HUD clicks inside three seconds expose Wuyi clockwork and either exit restores realtime',()=>{
  const {evaluate,byId,setNow,events,notifications}=appHarness();
  evaluate(`
    world.clock={kind:'realtime',hour:12,time:'day',phase:'正午'};
    world.getClockState=()=>world.clock;
    world.setClockHour=(hour,{playing,immediate})=>{world.clock={kind:'clock',hour,time:'night',playing,immediate};};
    world.resetRealtimeClock=()=>{world.clock={kind:'realtime',hour:12,time:'day',phase:'正午'};};
    bindTimeEasterEgg();
  `);
  evaluate('setTestTime(19,{playing:true})');
  assert.equal(evaluate('world.clock.hour'),19);
  assert.equal(evaluate('world.clock.playing'),true);
  assert.equal(evaluate('world.clock.immediate'),true);
  evaluate('resetRealtimeClock();manualTimeOrWeatherSwitch=false');
  const clock=byId('world-time'),panel=byId('time-easter-egg');
  for(const time of [0,100,200,300,3301]){
    setNow(time);
    clock.onclick();
  }
  assert.equal(events.length,0);
  assert.equal(panel.hidden,true);
  for(const time of [3400,3500,3600,3700]){
    setNow(time);
    clock.onclick();
  }
  assert.equal(panel.hidden,false);
  assert.equal(events[0].type,'block-changsha:time-easter-egg');
  assert.deepEqual({...events[0].detail},{unlocked:true,hour:12,mode:'day'});
  assert.equal(notifications.at(-1),TIME_EASTER_EGG_NOTICE);
  panel.onclick({target:{dataset:{hour:'21'}}});
  assert.equal(evaluate('world.clock.hour'),21);
  assert.equal(evaluate('world.clock.playing'),false);
  assert.equal(evaluate('manualTimeOrWeatherSwitch'),false);
  byId('time-easter-egg-reset').onclick();
  assert.equal(panel.hidden,true);
  assert.equal(evaluate('world.clock.kind'),'realtime');
  for(let i=0;i<5;i++)clock.onclick();
  assert.equal(events.length,2);
  panel.onclick({target:{dataset:{hour:'6'}}});
  byId('time-easter-egg-close').onclick();
  assert.equal(panel.hidden,true);
  assert.equal(evaluate('world.clock.kind'),'realtime');
});

test('the real world clock, HUD and photo preview agree on the full dusk interval',async t=>{
  const {options}=fixture(t);
  const world=await createWorld({...options,rendererFactory:()=>({...options.rendererFactory(),compile:noop})});
  t.after(()=>world.dispose());
  assert.equal(world.getClockState().kind,'realtime');
  assert.match(formatWorldTimeText(world.getClockState()),/^\d{2}:\d{2} · [^·]+$/);
  world.setClockHour(17.5);
  for(let i=0;i<9;i++)world.update(.1,{},false);
  const dusk=world.getClockState();
  assert.match(formatWorldTimeText(dusk),/^17:30 · 黄昏/);
  for(const [hour,phase,period] of [[16+59/60,'下午','day'],[17,'下午','sunset'],[17+29/60,'下午','sunset'],[17.5,'黄昏','sunset'],[18+59/60,'黄昏','sunset'],[19,'蓝调时分','twilight']]){
    world.setTimeOfDay(hour);
    const timeOfDay=world.getClockState();
    assert.equal(timeOfDay.phase,phase);
    assert.equal(scoring.photoLightPeriod({timeOfDay}),period);
  }
  const {evaluate,context,byId}=appHarness();
  context.testCapture={...photo,timeOfDay:dusk};
  await evaluate('takePhoto()');
  assert.match(byId('photo-caption').textContent,/黄昏/);
});

function walkTo(world,[x,z],stopDistance=.13){
  world.stopMovement();
  for(let i=0;i<750;i++){
    const state=world.getTravelState(),dx=x-state.x,dz=z-state.z;
    const distance=Math.hypot(dx,dz);
    if(distance<=stopDistance)return state;
    world.update(.05,{yawDelta:Math.atan2(dx,-dz)-state.yaw,forward:Math.min(1,distance*3),analog:true},false,i);
  }
  assert.fail(JSON.stringify({target:[x,z],state:world.getTravelState()}));
}

test('production pavement and public passage support a direct walk to Zhou and an uninterrupted egg handoff to Chen',async t=>{
  const {options}=fixture(t),states=[],stages=[];
  const {evaluate,context,byId}=appHarness();
  const journey=evaluate('journey');
  const world=await createWorld({...options,onWalkStep:(from,to,location)=>{
    states.push(location.questPassageSpaceId);
    if(story.recordQuestLocationVisit(journey,location)){
      stages.push(storyObjective(journey,to).target);
    }
  }});
  t.after(()=>world.dispose());
  const initial=world.getTravelState(),zhou=story.NAMED_NPCS.zhou.anchor;
  const distance=Math.hypot(initial.x-zhou.x,initial.z-zhou.z);
  assert.ok(distance>=10&&distance<=18,distance);
  const approach=walkTo(world,[zhou.x,zhou.z],1.25);
  assert.equal(approach.blocked,null);
  assert.equal(world.interact().namedNpcId,'zhou');
  assert.ok(world.getState().distanceWalked<=distance);
  world.endInteraction();

  const [hall,foyer]=COURT_TRANSIT.paths;
  const [x,z]=hall.points[0];
  assert.equal(await world.restore({x,z,y:story.NAMED_NPCS.chen.anchor.y}),true);
  world.update(.1,{},false);
  assert.equal(story.applyNamedNpcChoice(journey,'zhou','egg-first').changed,true);
  assert.equal(storyObjective(journey,world.getTravelState()),null);
  for(const point of hall.points.slice(1))walkTo(world,point);
  for(const point of foyer.points.slice(1,3))walkTo(world,point);
  const chen=story.NAMED_NPCS.chen.anchor;
  walkTo(world,[foyer.points[2][0],chen.z+1]);
  assert.deepEqual(states.filter((id,i)=>id&&id!==states[i-1]),['wuyi-portal-6C','wuyi-station-ne','wuyi-portal-6D']);
  assert.deepEqual(stages,[]);
  const result=world.interact();
  assert.equal(result.namedNpcId,'chen-die');
  assert.equal(result.npcId,'chen');
  context.result=result;
  evaluate('openNpc(result)');
  const [button]=byId('npc-story-choices').children;
  assert.equal(button.children[0],'递上蒸蛋');
  button.onclick();
  assert.equal(journey.getQuest('steamed-egg').status,'delivered');
  assert.equal(journey.getUnlock('old-street-tea'),true);

  const aman=story.NAMED_NPCS.aman.anchor;
  assert.equal(await world.restore({x:aman.x,z:aman.z-4}),true);
  world.update(.1,{},false);
  assert.equal(walkTo(world,[aman.x,aman.z],1.25).blocked,null);
  assert.equal(world.interact().namedNpcId,'aman');
});

test('legacy portfolio saves remain readable in passport without forcing new photo homework',async()=>{
  const {evaluate,byId,context}=appHarness();
  const act=story.ACT2_QUEST;
  context.finalSubject=act.goals[2].objectIds[0];
  evaluate(`journey.mergeQuest('old-town-story',{phase:'completed'});
    journey.mergeQuest('changsha-after-dark',{phase:'active',photos:{'photo:ifs-pair':{id:'p1'},'photo:xie-zilong-museum':{id:'p2'}}});
    syncPhotographyOptions();
    previewBlob=new Blob(['rain']);previewMeta={id:'rain',time:'night',weather:'rain',timeOfDay:{hour:22},
      visibleSubjects:[{objectId:finalSubject,name:finalSubject,visibleSamples:4,area:.2,centrality:1}],
      visiblePeople:[{id:'local',visibleSamples:3,faceVisible:true}]};`);
  const frame=()=>byId('album-postcard-frame').options.find(o=>o.value==='changsha-light-collector');
  const page=()=>storyArchiveMarkup(evaluate('journey.snapshot()'));
  assert.equal(frame().disabled,true);
  assert.doesNotMatch(page(),/完成阿满的三张采风照/);
  assert.match(page(),/2\/3/);
  assert.doesNotMatch(page(),/○/);
  await evaluate('savePhoto()');
  assert.equal(frame().disabled,true);
  evaluate(`journey.grantUnlock('changsha-light-collector-badge');journey.grantUnlock('changsha-light-collector');syncPhotographyOptions();`);
  assert.equal(frame().disabled,false);
  assert.match(page(),/id="changsha-light-collector-badge" class="collector-badge earned"/);
});

const towers=['527545453','527545451'].map(id=>({
  objectId:`osm:way/${id}`,name:id,visibleSamples:3,area:.2,centrality:.95,
}));
const photo={visibleSubjects:towers,visiblePeople:[{id:'local',visibleSamples:3,faceVisible:true}],
  time:'sunset',weather:'clear',filter:'none',capturedAt:'2026-12-07T09:45:00Z'};

test('street encounter keeps steamed-egg handoff optional without forced photography progression',async()=>{
  assert.doesNotMatch(markup,/id="(?:objectives|story-objective|story-note|story-show|story-guide)"/);
  const app=appHarness(),{evaluate,byId}=app;
  app.context.testCapture=photo;
  const open=id=>evaluate(`openNpc({found:true,npcId:'named:${id}',namedNpcId:'${story.NAMED_NPCS[id].id}'})`);
  const choose=id=>byId('npc-story-choices').children.find(button=>button.dataset.storyChoice===id).onclick();
  assert.equal(evaluate('storyObjective(journey,{x:0,z:0})'),null);
  open('zhou');
  assert.deepEqual(byId('npc-story-choices').children.map(button=>button.dataset.storyChoice),['egg-first']);
  choose('egg-first');
  assert.equal(evaluate('storyObjective(journey,{x:0,z:0})'),null);
  open('chen');
  assert.deepEqual(byId('npc-story-choices').children.map(button=>button.dataset.storyChoice),['deliver-egg']);
  choose('deliver-egg');
  assert.equal(evaluate("journey.getNpcMemory('zhou').eggDelivered"),true);
  assert.equal(evaluate("journey.getUnlock('old-street-tea')"),true);

  evaluate('session.panel=null');
  await evaluate('takePhoto()');
  assert.equal(byId('photo-preview').hidden,false);
  assert.equal(byId('save-photo').disabled,false);
  assert.match(byId('photo-score').innerHTML,/★{4,5} · \d+\/100.*\n.*主体.*构图.*光线与天气.*街头人气/);
  await evaluate('savePhoto()');
  assert.equal(evaluate("journey.getQuest('old-town-story').phase"),undefined);

  open('aman');
  assert.match(byId('npc-message').textContent,/冒气|余温|蒸蛋/);
  evaluate(`journey.mergeNpcMemory('aman',{completed:true});journey.grantUnlock('story-commemorative');syncPhotographyOptions();`);
  assert.equal(evaluate("createJourney({saved:journey.snapshot()}).getNpcMemory('aman').completed"),true);
  assert.equal(byId('album-postcard-frame').options.find(option=>option.value==='story-commemorative').disabled,false);
});

test('photo rewards use distinct shot conditions and surface unlock hints',()=>{
  const app=appHarness(),{evaluate,byId}=app;
  evaluate('syncPhotographyOptions()');
  const film=()=>byId('photo-filter').options.find(option=>option.value==='xiangjiang-film');
  assert.equal(film().disabled,true);
  assert.match(film().label,/三张不同场景条件/);
  app.context.highScore={score:81,stars:4,challengeMatched:[]};
  evaluate(`['a','a','b'].forEach((dedupeKey,i)=>photoScores.set(i,{...highScore,dedupeKey}));grantPhotoUnlocks();`);
  assert.equal(film().disabled,true);
  evaluate(`photoScores.set(3,{...highScore,dedupeKey:'c'});grantPhotoUnlocks();`);
  assert.equal(film().disabled,false);
});

test('all city stop reflections translate and the culmination downloads a standalone postcard',async()=>{
  const {evaluate,byId,downloads,cards,covers,gallery}=appHarness();
  assert.equal(ITINERARIES.length,8);
  for(const trip of ITINERARIES){
    for(const stop of trip.stops){
      const chinese=itineraryChapter(trip.id,stop.key);
      setLocale('en');
      try{
        const english=itineraryChapter(trip.id,stop.key);
        for(const key of ['intro','ending','reflection']){
          assert.ok(chinese[key]);
          assert.notEqual(chinese[key],english[key]);
        }
      }finally{setLocale('zh-CN');}
    }
  }
  assert.match(markup,/id="completion-card"[\s\S]*id="save-route-postcard"/);
  evaluate(`
    journey.observeDistance(1200,400);
    journey.mergeNpcMemory('zhou',{met:true});
    photoScores.set('best',{stars:4});
    journey.exploration.start('xiangjiang-culture');
    for(let i=0;i<3;i++){
      const stop=journey.exploration.go();
      journey.exploration.arrive({anchorId:stop.key,role:stop.role,sourceVersion:stop.sourceVersion});
      journey.exploration.next();
    }
  `);
  assert.equal(byId('completion-finale').hidden,false);
  assert.match(byId('completion-ending').textContent,/博物馆.*书院/);
  assert.match(byId('completion-stats').innerHTML,/1.6 公里.*3\/3.*★★★★.*1\/3/);
  await evaluate('saveRoutePostcard()');
  assert.equal(downloads[0].blob.type,'image/png');
  assert.match(downloads[0].name,/湘江文博路线.*路线纪念明信片\.png/);
  assert.deepEqual(covers,['/assets/ui/postcards/cs-a-2025-0023.webp']);
  assert.equal(cards[0].options.frameStyle,'story-commemorative');
  assert.match(cards[0].options.chapterStamp,/湘江文博路线/);
  const best=new Blob(['my best shot']);
  gallery.push({id:'lower',blob:new Blob(['lower'])},{id:'higher',blob:best});
  evaluate("photoScores.set('lower',{score:12,stars:1});photoScores.set('higher',{score:89,stars:5});currentCompletion.at=null;");
  await evaluate('saveRoutePostcard()');
  assert.equal(cards[1].photo.blob,best);
  assert.equal(cards[1].options.scoreBadge.score,89);
  assert.ok(Date.now()-Date.parse(cards[1].photo.createdAt)<10000);
  assert.equal(covers.length,1);
  evaluate('dismissCompletion()');
  assert.equal(byId('completion-card').hidden,true);
  await evaluate('saveRoutePostcard()');
  assert.equal(downloads.length,2);
});

test('named neighbours show distinct portraits, replayable dialect and rotating story memories',async()=>{
  const {evaluate,context,byId}=appHarness();
  context.voices=JSON.parse(await readFile(new URL('../data/npc-dialogues-v2.json',import.meta.url),'utf8'));
  evaluate('npcDialoguesV2=voices');
  const portraits=new Set();
  for(const id of ['zhou','chen','aman']){
    evaluate(`openNpc({namedNpcId:'${id}'})`);
    portraits.add(byId('npc-portrait').src);
    assert.equal(byId('npc-portrait-frame').hidden,false);
    assert.match(byId('npc-voice').dataset.voicePath,/\.ogg$/);
    assert.equal(byId('npc-more').hidden,false);
    evaluate('moreNpc()');const first=byId('npc-message').textContent;
    evaluate('moreNpc()');assert.notEqual(byId('npc-message').textContent,first);
    evaluate('moreNpc()');assert.equal(byId('npc-message').textContent,first);
  }
  assert.equal(portraits.size,3);
});

test('passport archive exposes unlocked full text and portfolio receipts in both languages',()=>{
  const archive=story.STORY_ARCHIVES[0],act=story.ACT2_QUEST;
  for(const locale of ['zh-CN','en']){
    setLocale(locale);
    try{
      const data={unlocks:{},npcMemory:{chen:{met:true}},quests:{[act.id]:{photos:{[act.goals[0].id]:{id:'shot'}}}}};
      const body=localizedText(archive.body);
      assert.ok(!storyArchiveMarkup(data).includes(body));
      data.unlocks[archive.id]=true;
      const page=storyArchiveMarkup(data);
      assert.ok(page.includes(body)&&page.includes(localizedText(archive.note)));
      assert.match(page,/1\/3/);
      assert.match(page,/<svg/);
    }finally{setLocale('zh-CN');}
  }
});

test('accepting the steamed-egg errand keeps realtime without triggering photo quest state',async()=>{
  const {evaluate,byId,context}=appHarness();
  context.testCapture=photo;
  evaluate(`world.getState=()=>({time:'day',x:0,y:62,z:0});
    world.getClockState=()=>({kind:'realtime',hour:8});
    world.setTimeOfDay=value=>world.appliedHour=value;
    setPhotoHour(21);
    openNpc({namedNpcId:'zhou'});`);
  assert.equal(evaluate('manualTimeOrWeatherSwitch'),false);
  byId('npc-story-choices').children.find(b=>b.dataset.storyChoice==='egg-first').onclick();
  assert.equal(evaluate('world.appliedHour'),21);
  assert.equal(evaluate('manualTimeOrWeatherSwitch'),false);
  evaluate("setPhotoHour(17.5);session.panel=null;");
  await evaluate('takePhoto()');
  await evaluate('savePhoto()');
  assert.equal(evaluate("journey.getQuest('old-town-story').photo"),undefined);
});
