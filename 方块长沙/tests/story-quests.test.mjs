import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createJourney} from '../src/journey.mjs';
import {
  ACT2_QUEST, NAMED_NPCS, STORY_ARCHIVES, getActiveQuestSummary, getNamedNpcDialog, applyNamedNpcChoice, getSteamedEggStatus,
  recordQuestLocationVisit, recordQuestPhotoEvidence,
} from '../src/story-quests.mjs';
import {evaluatePhotoShot} from '../src/photo-scoring.mjs';
import {disposeTree, hasNpcSpawnSlot, hitsFurniture, storyPassageSpaceAt} from '../src/world.mjs';
import {decorateWuyiEntrances} from '../src/wuyi-entrances.mjs';
import {COURT_TRANSIT} from '../src/wuyi-transit.mjs';
import {createWalkSurfaceIndex, walkFootprintFits, walkSurfaceAt} from '../src/walk-spaces.mjs';
import {visibleObjectSubjects} from '../src/scene-subjects.mjs';

const main = 'old-town-story', egg = 'steamed-egg';
const choose = (journey,npc,id,nowMs) => applyNamedNpcChoice(journey,npc,id,{namedNpcId:npc,nowMs});
const visit = (journey,space,distance) => recordQuestLocationVisit(journey,{questPassageSpaceId:space,distanceWalked:distance});
function crossPassage(journey, from = '6C', to = '6D') {
  assert.equal(visit(journey,`wuyi-portal-${from}`,100),true);
  assert.equal(visit(journey,'wuyi-station-ne',110),true);
  assert.equal(visit(journey,`wuyi-portal-${to}`,147),true);
}
const towers = ['527545453','527545451'].map(id=>({objectId:`osm:way/${id}`,name:id,visibleSamples:3}));
const heiwado = [{objectId:'osm:way/52072595',name:'平和堂',visibleSamples:2}];
const shot = (id, time='sunset', visibleSubjects=towers, hour) =>
  ({id,time,visibleSubjects,...(hour===undefined?{}:{timeOfDay:{hour}})});
function saveShot(journey, photo, score=82, options) {
  journey.savedPhoto(photo);
  return recordQuestPhotoEvidence(journey,photo,{score},options);
}

test('v1/v2 旧档安全归一化，新增状态可快照、恢复、合并且无外部引用',()=>{
  for(const schemaVersion of [1,2]){
    const journey=createJourney({saved:{schemaVersion,trackedTarget:'old',photos:{old:{id:'old'}},quests:[],npcMemory:null}});
    const {quests,npcMemory,unlocks,photos,trackedTarget}=journey.snapshot();
    assert.deepEqual({quests,npcMemory,unlocks},{quests:{},npcMemory:{},unlocks:{}});
    assert.equal(photos.old.id,'old');
    assert.equal(trackedTarget,'old');
    assert.equal(choose(journey,'zhou','egg-first').changed,true);
    journey.mergeNpcMemory('zhou',{note:{name:'蒸蛋'}});
    assert.equal(journey.grantUnlock('test-item',{source:'quest'}),true);
    const restored=createJourney({saved:journey.snapshot()});
    assert.equal(restored.getQuest(main).phase,'awaiting-egg');
    assert.equal(restored.getNpcMemory('zhou').firstChoice,'egg-first');
    const note=restored.getNpcMemory('zhou').note;
    note.name='修改';
    assert.equal(restored.getNpcMemory('zhou').note.name,'蒸蛋');
    assert.deepEqual(restored.getUnlock('test-item'),{source:'quest'});
    assert.equal(restored.grantUnlock('test-item'),false);
  }
});

test('旧照、未保存、空主体、单塔和越序交付均不推进',()=>{
  const journey=createJourney();
  const old=shot('old');
  journey.savedPhoto(old);
  assert.equal(choose(journey,'chen','deliver-photo').changed,false);
  assert.equal(choose(journey,'aman','tell-story').changed,false);
  assert.equal(applyNamedNpcChoice(journey,'zhou','photo-first',{namedNpcId:'chen'}).changed,false);
  choose(journey,'zhou','photo-first');
  assert.equal(recordQuestPhotoEvidence(journey,old,{score:99}),false);
  assert.equal(recordQuestPhotoEvidence(journey,shot('unsaved'),{score:99}),false);
  assert.equal(saveShot(journey,{...shot('caption','sunset',[]),place:'国金双塔'}),false);
  assert.equal(saveShot(journey,shot('only-one','sunset',towers.slice(0,1))),false);
  assert.equal(choose(journey,'chen','deliver-egg').changed,false);
  assert.equal(saveShot(journey,shot('fresh')),true);
  assert.equal(choose(journey,'chen','deliver-photo').changed,false);
  assert.equal(getActiveQuestSummary(journey).phase,'awaiting-chen');
});

test('需要连续进出 6C、站厅和 6D，近邻或中途绕出均不得认作穿越',()=>{
  const journey=createJourney();
  choose(journey,'zhou','egg-first');
  assert.equal(visit(journey,'wuyi-portal-6C',10),true);
  assert.equal(visit(journey,'wuyi-portal-6D',11),true);
  assert.equal(journey.getQuest(main).crossedPassage,undefined);
  visit(journey,'wuyi-station-ne',20);
  assert.equal(visit(journey,null,22),true);
  assert.equal(recordQuestLocationVisit(journey,{place:{spaceId:'wuyi-portal-6C'},distanceWalked:40}),false);
  assert.equal(choose(journey,'chen','deliver-egg').changed,false);
  crossPassage(journey,'6D','6C');
  assert.equal(choose(journey,'chen','deliver-egg').changed,true);
  assert.equal(visit(journey,'wuyi-portal-6D',160),false);
});

test('分支影响三位角色，先送蒸蛋需要交付后再拍',()=>{
  const eggFirst=createJourney(), photoFirst=createJourney();
  choose(eggFirst,'zhou','egg-first');
  choose(photoFirst,'zhou','photo-first');
  for(const journey of [eggFirst,photoFirst])crossPassage(journey);
  assert.equal(saveShot(eggFirst,shot('premature')),false);
  choose(eggFirst,'chen','deliver-egg');
  assert.equal(recordQuestPhotoEvidence(eggFirst,shot('premature'),{score:97}),false);
  assert.equal(saveShot(eggFirst,shot('gold')),true);
  assert.equal(saveShot(photoFirst,shot('gold')),true);
  choose(photoFirst,'chen','deliver-egg');
  for(const journey of [eggFirst,photoFirst])choose(journey,'chen','deliver-photo');
  for(const npc of ['zhou','chen','aman']){
    assert.notDeepEqual(getNamedNpcDialog(npc,eggFirst).lines,getNamedNpcDialog(npc,photoFirst).lines);
    assert.equal(getNamedNpcDialog(npc,eggFirst,{},'en-US').title,NAMED_NPCS[npc].name.en);
  }
  assert.equal(eggFirst.getQuest(egg).status,'delivered');
  assert.equal(photoFirst.getQuest(egg).status,'delivered');
});

test('自然暮色达标获档案，手动切时、夜拍和低分均可银奖结案',()=>{
  for(const [time,hour,score,expected,manual] of [
    ['sunset',17,75,'gold'],['sunset',18.99,99,'gold'],['sunset',19,99,'silver'],
    ['night',undefined,99,'silver'],['sunset',undefined,74,'silver'],
    ['sunset',17.25,99,'silver',true],['sunset',undefined,99,'gold'],
  ]){
    const journey=createJourney();
    choose(journey,'zhou','photo-first');
    crossPassage(journey);
    const photo=shot('delivery',time,heiwado,hour);
    assert.equal(saveShot(journey,photo,score,{manualTimeOrWeatherSwitch:manual}),true);
    assert.equal(recordQuestPhotoEvidence(journey,photo,{score:100}),false);
    const review = choose(journey,'chen','deliver-photo');
    assert.equal(journey.getQuest(main).photo.tier,expected);
    assert.deepEqual(review.unlocked,expected==='gold'?['wuyi-archive-clue']:[]);
    if(manual)assert.match(review.feedback,/拨快/);
    assert.equal(journey.getQuest(egg).status,'skipped');
    assert.equal(choose(journey,'chen','deliver-photo').changed,false);
    assert.deepEqual(choose(journey,'aman','tell-story').unlocked,['story-commemorative']);
    assert.deepEqual(choose(journey,'aman','tell-story').unlocked,[]);
    assert.equal(getActiveQuestSummary(journey).id,ACT2_QUEST.id);
  }
  const [archive]=STORY_ARCHIVES;
  assert.equal(archive.id,'wuyi-archive-clue');
  assert.match(archive.note.zh,/1988 年 11 月.*虚构/);
  assert.ok(archive.body.zh.length>100 && archive.body.en.length>200);
});

test('蒸蛋温度跨存档连续冷却，送达时冻结温度并改变两人台词和奖励',()=>{
  const picked=5000;
  const legacy=createJourney({saved:{schemaVersion:2,quests:{[egg]:{status:'carrying'}}}});
  assert.equal(getSteamedEggStatus(legacy,picked).tier,'cool');
  const replies=[];
  for(const [elapsed,tier,expectedReward] of [
    [101250,'hot',['old-street-tea']],[101251,'warm',[]],[180000,'cool',[]],
  ]){
    let journey=createJourney();
    choose(journey,'zhou','photo-first',picked);
    assert.equal(journey.getQuest(egg).eggPickedAtMs,picked);
    assert.deepEqual(getSteamedEggStatus(journey,picked),
      {active:true,delivered:false,tempPct:100,tier:'hot',remainingSec:180,labelZh:'滚烫',labelEn:'Piping hot'});
    journey=createJourney({saved:journey.snapshot()});
    assert.equal(getSteamedEggStatus(journey,picked+elapsed).tier,tier);
    crossPassage(journey);
    saveShot(journey,shot('snapshot','night'));
    const delivery=choose(journey,'chen','deliver-egg',picked+elapsed);
    assert.deepEqual(delivery.unlocked,expectedReward);
    const delivered=getSteamedEggStatus(journey,picked+360000);
    assert.deepEqual([delivered.active,delivered.delivered,delivered.tier,delivered.remainingSec],[false,true,tier,0]);
    if(tier==='cool')assert.equal(delivered.tempPct,20);
    choose(journey,'chen','deliver-photo');
    replies.push(['chen','aman'].map(npc=>{
      assert.equal(journey.getNpcMemory(npc).eggTier,tier);
      return getNamedNpcDialog(npc,journey).lines;
    }));
    for(const npc of Object.keys(NAMED_NPCS)){
      const zh=getNamedNpcDialog(npc,journey),en=getNamedNpcDialog(npc,journey,{},'en');
      assert.equal(zh.deepTalkLines.length,2);
      assert.notDeepEqual(zh.deepTalkLines,en.deepTalkLines);
      assert.equal(zh.voiceBucketRole,npc==='aman'?'photographer':'local-elder');
    }
  }
  for(const [a,b] of [[0,1],[1,2]])for(const npc of [0,1])assert.notDeepEqual(replies[a][npc],replies[b][npc]);
});

test('保存的手动天时标记经重载保留，单独传入 false 仍只评银奖',()=>{
  let journey=createJourney();
  choose(journey,'zhou','photo-first');
  const photo={...shot('manual','sunset',heiwado,17.25),manualTimeOrWeatherSwitch:true};
  journey.savedPhoto(photo);
  journey=createJourney({saved:journey.snapshot()});
  assert.equal(recordQuestPhotoEvidence(journey,{id:photo.id},{score:99},{manualTimeOrWeatherSwitch:false}),true);
  assert.equal(journey.getQuest(main).photo.tier,'silver');
});

test('二幕依次收实拍，拒绝旧照片、错时段、错天气和弱构图，完成后授徽章和相框',()=>{
  let journey=createJourney();
  choose(journey,'zhou','photo-first');
  crossPassage(journey);
  assert.equal(saveShot(journey,shot('main-photo')),true);
  choose(journey,'chen','deliver-photo');
  const [towerGoal,museumGoal,rainGoal]=ACT2_QUEST.goals;
  function actPhoto(goal,id,hour,weather='clear',area=.2){
    return {...shot(id,hour<19?'sunset':'night',goal.objectIds.map(objectId=>
      ({objectId,name:objectId,visibleSamples:3,area,centrality:1})),hour),weather,
      visiblePeople:[{id:'npc-1',visibleSamples:3,faceVisible:true}]};
  }
  function record(photo){journey.savedPhoto(photo);return recordQuestPhotoEvidence(journey,photo,evaluatePhotoShot(photo));}
  const old=actPhoto(towerGoal,'old',18);
  journey.savedPhoto(old);
  choose(journey,'aman','tell-story');
  assert.equal(record(old),false);
  assert.equal(record(actPhoto(museumGoal,'wrong-time',18)),false);
  assert.equal(record(actPhoto(rainGoal,'dry',21)),false);
  assert.equal(record(actPhoto(towerGoal,'tiny',18,'clear',.01)),false);
  assert.equal(record(actPhoto(towerGoal,'tower',18)),true);
  assert.equal(record(actPhoto(towerGoal,'duplicate',18)),false);
  journey=createJourney({saved:journey.snapshot()});
  assert.equal(getActiveQuestSummary(journey).progress,1);
  assert.equal(record(actPhoto(museumGoal,'blue',19.5)),true);
  assert.equal(record(actPhoto(rainGoal,'rain',21,'rain')),true);
  assert.equal(record(actPhoto(rainGoal,'again',21,'rain')),false);
  assert.equal(getActiveQuestSummary(journey),null);
  for(const id of ACT2_QUEST.rewards)assert.equal(journey.getUnlock(id),true);
});

test('具名生成预留三席，全局最多 40 人，站厅只容一位值守者',()=>{
  let ambient = 0, named = 0;
  while(hasNpcSpawnSlot(ambient+named,named))ambient++;
  assert.equal(ambient,37);
  for(const npc of Object.values(NAMED_NPCS)){
    assert.equal(hasNpcSpawnSlot(ambient+named,named,{named:true,spaceId:npc.anchor.spaceId}),true);
    named++;
  }
  assert.equal(ambient+named,40);
  assert.equal(hasNpcSpawnSlot(40,named,{named:true}),false);
  for(const spaceId of ['wuyi-portal-6C','wuyi-station-ne','wuyi-portal-6D']){
    assert.equal(hasNpcSpawnSlot(0,0,{spaceId}),false);
  }
  assert.equal(Object.values(NAMED_NPCS).filter(n=>n.anchor.spaceId?.startsWith('wuyi-')).length,1);
});

test('陈爹的 6D 锚点有实体地板、无家具阻挡且留出通行中心线',()=>{
  const root=new THREE.Group(), entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};
  const material=new THREE.MeshLambertMaterial();
  const materials=Object.fromEntries(['cream','trim','clearGlass','pavement','hedge','leaf','orange','dark','glow','aqua','white','wood'].map(key=>[key,material]));
  decorateWuyiEntrances(root,entry,()=>62.5,materials,()=>{});
  root.position.set(entry.originX,0,entry.originZ);
  root.updateMatrixWorld(true);
  entry.walkSurfaceIndex=createWalkSurfaceIndex(root);
  try{
    const {x,y,z,spaceId}=NAMED_NPCS.chen.anchor;
    assert.equal(walkSurfaceAt([entry],x,z,y)?.spaceId,spaceId);
    assert.equal(walkFootprintFits([entry],x,z,y,.35),true);
    assert.equal(hitsFurniture(entry,x,z,y),false);
    assert.equal(walkFootprintFits([entry],x-.9,z,y,.35),true);
    const threshold=COURT_TRANSIT.paths.find(path=>path.spaceId===spaceId);
    const [doorX,doorZ]=threshold.points[0];
    const seam=walkSurfaceAt([entry],doorX,doorZ-.5,y);
    assert.equal(seam.spaceId,'wuyi-sunken-commercial');
    assert.equal(storyPassageSpaceAt(doorX,doorZ-.5,seam),spaceId);
    assert.equal(storyPassageSpaceAt(doorX,doorZ-.5,{...seam,id:'wuyi-court-gallery'}),null);
    assert.equal(storyPassageSpaceAt(doorX,doorZ-.5,{...seam,kind:'stairs'}),null);
  }finally{
    entry.walkSurfaceIndex.dispose();
    disposeTree(root);
    material.dispose();
  }
});

test('真实主体返回屏占比及居中度，并保留可见采样字段',()=>{
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(60,1,.1,100);
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(1,2,1),new THREE.MeshBasicMaterial());
  mesh.position.z=-5;
  scene.add(mesh);
  const object={objectId:'site:test',name:'测试主体',roots:[mesh]};
  try{
    const [centered]=visibleObjectSubjects([object],camera,scene);
    mesh.position.x=1.25;
    const [offset]=visibleObjectSubjects([object],camera,scene);
    assert.equal(centered.objectId,object.objectId);
    assert.ok(centered.visibleSamples>0);
    assert.ok(centered.area>0&&centered.area<=1);
    assert.ok(offset.centrality>=0&&offset.centrality<centered.centrality&&centered.centrality<=1);
  }finally{
    disposeTree(scene);
  }
});
