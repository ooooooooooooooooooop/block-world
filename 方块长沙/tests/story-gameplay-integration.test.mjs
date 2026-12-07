import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {createJourney} from '../src/journey.mjs';
import {ITINERARIES} from '../src/itineraries.mjs';
import {completionReceiptText,formatWorldTimeText,itineraryChapter,itineraryFinale,storyObjective,storyArchiveMarkup} from '../src/game-hud.mjs';
import {getLocale,localizedText,message,setLocale,t,TIME_EASTER_EGG_NOTICE} from '../src/i18n.mjs';
import * as story from '../src/story-quests.mjs';
import * as scoring from '../src/photo-scoring.mjs';
import * as filters from '../src/photo-filters.mjs';
import {POSTCARD_FRAMES} from '../src/custom-postcard.mjs';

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
const appBody=source.slice(source.indexOf('const $=')).replace(/\bboot\(\);\s*$/,'');
const markup=await readFile(new URL('../index.html',import.meta.url),'utf8');
const noop=()=>{};
function appHarness(){
  const elements=new Map(),notifications=[],downloads=[], paints=[],events=[];
  let now=0;
  let written=true;
  const gallery=[],covers=[],cards=[];
  function element(){
    return {hidden:true,style:{},dataset:{},options:[],children:[],value:'',textContent:'',
      replaceChildren(...items){this.children=items;this.options=items;this.value=items[0]?.value??'';},
      get firstElementChild(){return this.children[0];},
      closest:()=>({open:false}),removeAttribute:noop,setAttribute:noop,focus:noop,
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
  const context=createContext({...filters,...story,...scoring,POSTCARD_FRAMES,createJourney,
    completionReceiptText,itineraryFinale,getLocale,t,message,localizedText,storyObjective,formatWorldTimeText,TIME_EASTER_EGG_NOTICE,
    PHOTO_LOOKOUTS:[], canvasFont:()=> '18px serif',formatClockHour:()=> '17:45',
    createPlaySession:()=>({panel:null,started:true,photography:true,start:noop}),createDialoguePicker:noop,
    createArrivalBannerTracker:()=>({reset:noop}),createUndergroundMapFocusState:noop,createExportLock:noop,
    document:{getElementById:byId,createElement:tag=>tag==='canvas'?canvas:element()},
    Option:function(label,value){this.label=label;this.value=value;},
    gallery,fetch:async path=>{covers.push(path);return {ok:true,blob:async()=>new Blob(['cover'])};},
    renderCustomPostcard:async(photo,options)=>{cards.push({photo,options});return new Blob(['card'],{type:'image/png'});},
    performance:{now:()=>now},URL,Blob,CustomEvent,window:{dispatchEvent:event=>events.push(event)},
    setTimeout:()=>0,clearTimeout:noop,downloadBlob:(blob,name)=>downloads.push({blob,name}),
    storeAlbumPhoto:async(db,photo)=>{
      if(!written)throw Error('failed transaction');
      return {photo,previousStamps:[],stamps:[]};
    },pickAlbumCaption:()=>null,photoId:()=> 'captured',
  });
  runInContext(appBody+`
    journey=createJourney({onComplete:showCompletion});
    db={};dbAction=async()=>gallery;
    world={getState:()=>({x:0,y:62,z:0}),getClockState:()=>({kind:'realtime',hour:12}),
      capture:async()=>new Blob(['image']),
      getLastCapture:()=>testCapture};
    hud={update(){}};
    showPanel=id=>{session.panel=id;document.getElementById(id).hidden=false;};
    toast=text=>messages.push(text);
    saveProgress=()=>{};
    updatePassport=()=>{};
  `,Object.assign(context,{messages:notifications}));
  return {context,byId,notifications,downloads,paints,cards,covers,gallery,events,setNow:value=>{now=value;},evaluate:code=>runInContext(code,context),
    setWrite:value=>{written=value;}};
}

test('welcome starts free exploration and both story hooks on the realtime clock',()=>{
  for(const [button,phase] of [['start-button',undefined],['welcome-photo','awaiting-photo'],['welcome-egg','awaiting-egg']]){
    const {evaluate,byId}=appHarness();
    evaluate("world.getClockState=()=>({kind:'realtime',hour:6});world.setClockHour=()=>{throw Error('unexpected override');};syncAudioActivity=()=>{};bindWelcomeStarts()");
    byId(button).onclick();
    assert.equal(evaluate('world.getClockState().hour'),6);
    if(phase)assert.equal(evaluate("journey.getQuest('old-town-story').phase"),phase);
  }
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
    applyNamedNpcChoice(journey,'zhou','photo-first');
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
  assert.equal(evaluate('manualTimeOrWeatherSwitch'),true);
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
  world.setClockHour(17.25);
  for(let i=0;i<9;i++)world.update(.1,{},false);
  const dusk=world.getClockState();
  assert.match(formatWorldTimeText(dusk),/^17:15 · 黄昏/);
  for(const [hour,phase,period] of [[16.99,'正午','day'],[17,'黄昏','sunset'],[18+59/60,'黄昏','sunset'],[19,'蓝调时分','twilight']]){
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
  assert.match(storyObjective(journey,world.getTravelState()).target,/6C/);
  for(const point of hall.points.slice(1))walkTo(world,point);
  for(const point of foyer.points.slice(1,3))walkTo(world,point);
  const chen=story.NAMED_NPCS.chen.anchor;
  walkTo(world,[foyer.points[2][0],chen.z+1]);
  assert.deepEqual(states.filter((id,i)=>id&&id!==states[i-1]),['wuyi-portal-6C','wuyi-station-ne','wuyi-portal-6D']);
  assert.deepEqual(stages,['五一广场站公共连接','6D 门厅','陈爹']);
  const result=world.interact();
  assert.equal(result.namedNpcId,'chen-die');
  assert.equal(result.npcId,'chen');
  context.result=result;
  evaluate('openNpc(result)');
  const [button]=byId('npc-story-choices').children;
  assert.equal(button.children[0],'递上热蒸蛋');
  button.onclick();
  assert.equal(journey.getQuest('steamed-egg').status,'delivered');
  assert.equal(journey.getUnlock('old-street-tea'),true);

  const aman=story.NAMED_NPCS.aman.anchor;
  assert.equal(await world.restore({x:aman.x,z:aman.z-4}),true);
  world.update(.1,{},false);
  assert.equal(walkTo(world,[aman.x,aman.z],1.25).blocked,null);
  assert.equal(world.interact().namedNpcId,'aman');
});

test('saving the final portfolio shot unlocks the frame and passport badge immediately',async()=>{
  const {evaluate,byId,context,notifications}=appHarness();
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
  assert.match(page(),/完成阿满的三张采风照/);
  await evaluate('savePhoto()');
  assert.equal(frame().disabled,false);
  assert.match(page(),/id="changsha-light-collector-badge" class="collector-badge earned"/);
  assert.ok(notifications.some(line=>line.includes('徽章和相框已解锁')));
});

const towers=['527545453','527545451'].map(id=>({
  objectId:`osm:way/${id}`,name:id,visibleSamples:3,area:.2,centrality:.95,
}));
const photo={visibleSubjects:towers,visiblePeople:[{id:'local',visibleSamples:3,faceVisible:true}],
  time:'sunset',weather:'clear',filter:'none',capturedAt:'2026-12-07T09:45:00Z'};

test('welcome sets up the dilemma and both real NPC branches reach the ending through saved evidence',async()=>{
  assert.match(markup,/暮色将至.*周姨.*陈爹.*热蒸蛋/);
  assert.ok(markup.indexOf('id="story-objective"')<markup.indexOf('id="tracked-goals"'));
  assert.match(source,/foreground&&recordQuestLocationVisit\(journey,state\)/);
  for(const branch of ['egg-first','photo-first']){
    const app=appHarness(),{evaluate,byId}=app;
    app.context.testCapture=photo;
    const open=id=>evaluate(`openNpc({found:true,npcId:'named:${id}',namedNpcId:'${story.NAMED_NPCS[id].id}'})`);
    const choose=id=>byId('npc-story-choices').children.find(button=>button.dataset.storyChoice===id).onclick();
    const cross=()=>evaluate(`['wuyi-portal-6C','wuyi-station-ne','wuyi-portal-6D'].forEach((questPassageSpaceId,i)=>
      recordQuestLocationVisit(journey,{questPassageSpaceId,distanceWalked:i*20}));`);
    assert.match(evaluate('storyObjective(journey,{x:0,z:0}).waypoint'),/周姨.*米|周姨.*公里/);
    open('zhou');
    assert.deepEqual(byId('npc-story-choices').children.map(button=>button.dataset.storyChoice),['egg-first','photo-first']);
    choose(branch);
    if(branch==='egg-first'){
      evaluate('markManualSwitch()');
      assert.equal(evaluate('manualTimeOrWeatherSwitch'),true);
      evaluate('manualTimeOrWeatherSwitch=false');
      cross();open('chen');choose('deliver-egg');
      assert.equal(evaluate("journey.getNpcMemory('zhou').eggDelivered"),true);
    }
    evaluate('session.panel=null');
    await evaluate('takePhoto()');
    assert.equal(byId('photo-preview').hidden,false);
    assert.equal(byId('save-photo').disabled,false);
    assert.match(byId('photo-score').innerHTML,/★{4,5} · \d+\/100.*\n.*主体.*构图.*光线与天气.*街头人气/);
    app.setWrite(false);
    await evaluate('savePhoto()');
    assert.equal(evaluate("journey.getQuest('old-town-story').phase"),'awaiting-photo');
    app.setWrite(true);
    await evaluate('savePhoto()');
    assert.equal(evaluate("journey.getQuest('old-town-story').phase"),'awaiting-chen');
    assert.equal(evaluate("journey.getUnlock('retro-stamp')"),true);
    if(branch==='photo-first'){
      open('chen');
      assert.equal(byId('npc-story-choices').hidden,true);
      cross();
    }
    open('chen');
    assert.ok(byId('npc-story-choices').children.some(button=>button.children[0]==='交上照片'));
    choose('deliver-photo');open('aman');
    assert.match(byId('npc-message').textContent,branch==='egg-first'?/蒸蛋/:/天光/);
    choose('tell-story');
    assert.equal(evaluate('storyObjective(journey,{x:0,z:0}).id'),story.ACT2_QUEST.id);
    assert.equal(evaluate("createJourney({saved:journey.snapshot()}).getNpcMemory('aman').completed"),true);
    assert.ok(app.notifications.some(line=>line.includes('老城烟火纪念框')));
    assert.equal(Boolean(evaluate("journey.getUnlock('old-street-tea')")),branch==='egg-first');
    assert.equal(byId('album-postcard-frame').options.find(option=>option.value==='story-commemorative').disabled,false);
  }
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
  assert.match(downloads[0].name,/湘江文博漫游线.*路线纪念明信片\.png/);
  assert.deepEqual(covers,['/assets/ui/postcards/cs-a-2025-0023.webp']);
  assert.equal(cards[0].options.frameStyle,'story-commemorative');
  assert.match(cards[0].options.chapterStamp,/湘江文博漫游线/);
  const best=new Blob(['my best shot']);
  gallery.push({id:'lower',blob:new Blob(['lower'])},{id:'higher',blob:best});
  evaluate("photoScores.set('lower',{score:12,stars:1});photoScores.set('higher',{score:89,stars:5});currentCompletion.at=null;");
  await evaluate('saveRoutePostcard()');
  assert.equal(cards[1].photo.blob,best);
  assert.equal(cards[1].options.scoreBadge.score,89);
  assert.ok(Date.now()-Date.parse(cards[1].photo.createdAt)<10000);
  assert.equal(covers.length,1);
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

test('accepting the errand keeps realtime and a manual switch follows the saved photo',async()=>{
  const {evaluate,byId,context}=appHarness();
  context.testCapture=photo;
  evaluate(`world.getState=()=>({time:'day',x:0,y:62,z:0});
    world.getClockState=()=>({kind:'realtime',hour:8});
    world.setTimeOfDay=value=>world.appliedHour=value;
    setPhotoHour(21);
    openNpc({namedNpcId:'zhou'});`);
  assert.equal(evaluate('manualTimeOrWeatherSwitch'),false);
  evaluate('manualTimeOrWeatherSwitch=true');
  byId('npc-story-choices').children.find(b=>b.dataset.storyChoice==='photo-first').onclick();
  assert.equal(evaluate('world.appliedHour'),21);
  assert.equal(evaluate('manualTimeOrWeatherSwitch'),false);
  evaluate("setPhotoHour(17.5);session.panel=null;");
  await evaluate('takePhoto()');
  await evaluate('savePhoto()');
  assert.equal(evaluate("journey.getQuest('old-town-story').photo.manualTimeOrWeatherSwitch"),true);
});
