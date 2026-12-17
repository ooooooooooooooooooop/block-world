import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createJourney} from '../src/journey.mjs';
import {
  ACT2_QUEST, NAMED_NPCS, STORY_ARCHIVES, getActiveQuestSummary, getNamedNpcDialog, applyNamedNpcChoice, getSteamedEggStatus,
  recordQuestLocationVisit, recordQuestPhotoEvidence,
} from '../src/story-quests.mjs';
import {disposeTree, hasNpcSpawnSlot, hitsFurniture, storyPassageSpaceAt} from '../src/world.mjs';
import {decorateWuyiEntrances} from '../src/wuyi-entrances.mjs';
import {COURT_TRANSIT} from '../src/wuyi-transit.mjs';
import {createWalkSurfaceIndex, walkFootprintFits, walkSurfaceAt} from '../src/walk-spaces.mjs';
import {visibleObjectSubjects} from '../src/scene-subjects.mjs';

const main = 'old-town-story', egg = 'steamed-egg';
const choose = (journey,npc,id,nowMs) => applyNamedNpcChoice(journey,npc,id,{namedNpcId:npc,nowMs});
test('新档零摄影即可找三位街坊交谈，蒸蛋可直接送给陈爹',()=>{
  const journey=createJourney();
  for (const [npc,choices] of [['aman',[]],['chen',[]],['zhou',['egg-first']]]) {
    const dialog=getNamedNpcDialog(npc,journey);
    assert.ok(dialog.lines.length);
    assert.equal(dialog.deepTalkLines.length,2);
    assert.equal(getNamedNpcDialog(npc,journey,{},'en-US').title,NAMED_NPCS[npc].name.en);
    assert.deepEqual(dialog.choices.map(choice=>choice.id),choices);
  }
  assert.equal(getActiveQuestSummary(journey),null);
  assert.equal(applyNamedNpcChoice(journey,'zhou','egg-first',{namedNpcId:'chen'}).changed,false);
  assert.equal(choose(journey,'zhou','egg-first',5000).changed,true);
  assert.equal(getActiveQuestSummary(journey),null);
  assert.deepEqual(getNamedNpcDialog('chen',journey).choices.map(choice=>choice.id),['deliver-egg']);
  assert.deepEqual(choose(journey,'chen','deliver-egg',5000).unlocked,['old-street-tea']);
  assert.equal(choose(journey,'chen','deliver-egg',5000).changed,false);
  assert.deepEqual(journey.getSavedPhotoIds(),[]);
  assert.deepEqual(journey.getQuest(main),{});
});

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
    assert.equal(restored.getQuest(egg).status,'carrying');
    const note=restored.getNpcMemory('zhou').note;
    note.name='修改';
    assert.equal(restored.getNpcMemory('zhou').note.name,'蒸蛋');
    assert.deepEqual(restored.getUnlock('test-item'),{source:'quest'});
    assert.equal(restored.grantUnlock('test-item'),false);
  }
});

const mainCompleted={phase:'completed',crossedPassage:true,photo:{id:'old',tier:'gold'}};
for (const [label,legacy] of [
  ['awaiting-photo', {
    quests:{[main]:{phase:'awaiting-photo',priorPhotoIds:['old'],passageStart:{space:'wuyi-portal-6C',distance:15},visitedHall:true},
      [egg]:{status:'carrying',eggPickedAtMs:5000}},
    npcMemory:{zhou:{firstChoice:'photo-first'}},
    unlocks:{},
  }],
  ['第二幕半完成', {
    quests:{[main]:mainCompleted,[ACT2_QUEST.id]:{phase:'active',priorPhotoIds:['old'],
      photos:{[ACT2_QUEST.goals[1].id]:{id:'old',score:89}}}},
    npcMemory:{aman:{completed:true,photoTier:'gold',clue:'album-map'}},
    unlocks:{'story-commemorative':true},
  }],
  ['已解锁奖励', {
    quests:{[main]:mainCompleted,[ACT2_QUEST.id]:{phase:'completed',
      photos:Object.fromEntries(ACT2_QUEST.goals.map(goal=>[goal.id,{id:goal.id,score:95}]))}},
    npcMemory:{aman:{completed:true,photoTier:'gold'}},
    unlocks:{'old-street-tea':true,'wuyi-archive-clue':{source:main},'story-commemorative':true,
      ...Object.fromEntries(ACT2_QUEST.rewards.map(id=>[id,true]))},
  }],
]) {
  test('旧档往返保留 '+label+'，历史摄影流程不再推进',()=>{
    const journey=createJourney({saved:{schemaVersion:2,photos:{old:{id:'old'}},...legacy}});
    assert.equal(getActiveQuestSummary(journey),null);
    for (const [npc,choiceId] of [['zhou','photo-first'],['chen','deliver-photo'],['aman','tell-story'],['aman','accept-portfolio']]) {
      assert.ok(getNamedNpcDialog(npc,journey).choices.every(choice=>choice.id!==choiceId));
      assert.equal(choose(journey,npc,choiceId).changed,false);
    }
    assert.equal(recordQuestLocationVisit(journey,{questPassageSpaceId:'wuyi-portal-6D',distanceWalked:60}),false);
    const photo={id:'fresh',time:'sunset',timeOfDay:{hour:18},visibleSubjects:ACT2_QUEST.goals[0].objectIds
      .map(objectId=>({objectId,name:objectId,visibleSamples:3,area:.2,centrality:1}))};
    journey.savedPhoto(photo);
    assert.equal(recordQuestPhotoEvidence(journey,photo,{score:100,breakdown:{composition:30}}),false);
    const restored=createJourney({saved:JSON.parse(JSON.stringify(journey.snapshot()))});
    const {quests,npcMemory,unlocks,photos}=restored.snapshot();
    assert.deepEqual({quests,npcMemory,unlocks},legacy);
    assert.equal(photos.old.id,'old');
    assert.equal(photos.fresh.id,'fresh');
    assert.equal(getActiveQuestSummary(restored),null);
  });
}

test('档案保留历史奖励 ID、历史注记和双语内容',()=>{
  const [archive]=STORY_ARCHIVES;
  assert.equal(archive.id,'wuyi-archive-clue');
  assert.match(archive.note.zh,/1988 年 11 月.*虚构/);
  assert.ok(archive.body.zh.length>100 && archive.body.en.length>200);
});

test('蒸蛋温度跨存档只影响台词，放凉多日仍能交付并拿到暖茶',()=>{
  const picked=5000;
  const legacy=createJourney({saved:{schemaVersion:2,quests:{[egg]:{status:'carrying'}}}});
  assert.equal(getSteamedEggStatus(legacy,picked).tier,'cool');
  const replies=[];
  for(const [elapsed,tier] of [
    [101250,'hot'],[101251,'warm'],[7*24*60*60*1000,'cool'],
  ]){
    let journey=createJourney();
    choose(journey,'zhou','egg-first',picked);
    assert.equal(journey.getQuest(egg).eggPickedAtMs,picked);
    assert.deepEqual(getSteamedEggStatus(journey,picked),
      {active:true,delivered:false,tempPct:100,tier:'hot',remainingSec:180,labelZh:'滚烫',labelEn:'Piping hot'});
    journey=createJourney({saved:journey.snapshot()});
    assert.equal(getSteamedEggStatus(journey,picked+elapsed).tier,tier);
    const delivery=choose(journey,'chen','deliver-egg',picked+elapsed);
    assert.deepEqual(delivery.unlocked,['old-street-tea']);
    const delivered=getSteamedEggStatus(journey,picked+360000);
    assert.deepEqual([delivered.active,delivered.delivered,delivered.tier,delivered.remainingSec],[false,true,tier,0]);
    if(tier==='cool')assert.equal(delivered.tempPct,20);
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
