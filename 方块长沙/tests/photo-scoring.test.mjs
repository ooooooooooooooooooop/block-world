import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluatePhotoShot,evaluatePhotoUnlocks,GOLDEN_HOUR_RANGE,PHOTO_CHALLENGES} from '../src/photo-scoring.mjs';
import {ACT2_QUEST,STORY_QUESTS} from '../src/story-quests.mjs';
import {PHOTO_FILTERS,UNLOCKABLE_PHOTO_FILTERS,getAvailablePhotoFilters,applyPhotoFilterById} from '../src/photo-filters.mjs';
import {POSTCARD_FRAMES,renderCustomPostcard} from '../src/custom-postcard.mjs';

const tower={objectId:'osm:way/527545453',name:'国金中心',visibleSamples:3,area:.2,centrality:1};
const second={...tower,objectId:'osm:way/527545451'};
const shot=(extra={})=>evaluatePhotoShot({visibleSubjects:[tower],time:'day',weather:'clear',...extra});
const person={id:'citizen:1',visibleSamples:2,faceVisible:false};

test('四项分数随各自证据变化，兼容旧照片和时钟阶段',()=>{
  const {breakdown}=shot();
  for(const change of [{area:.005},{centrality:.01}]) {
    assert.ok(shot({visibleSubjects:[{...tower,...change}]}).breakdown.composition<breakdown.composition);
  }
  assert.ok(shot({visibleSubjects:[{...tower,visibleSamples:1}]}).breakdown.subject<breakdown.subject);
  const legacy=shot({visibleSubjects:[{name:tower.name,visibleSamples:3}]});
  assert.ok(legacy.breakdown.composition>0 && legacy.breakdown.composition<breakdown.composition);
  const dusk=shot({timeOfDay:{hour:18,phase:'黄昏'}});
  assert.ok(dusk.breakdown.atmosphere>breakdown.atmosphere);
  assert.equal(dusk.dedupeKey,shot({time:'sunset'}).dedupeKey);
  const rain=shot({time:'night',weather:'rain'});
  assert.ok(rain.breakdown.atmosphere>shot({time:'night'}).breakdown.atmosphere);
  assert.deepEqual(rain.challengeMatched,['rain-neon']);
  const crowd=[person,{...person,id:'citizen:2',faceVisible:true}];
  assert.ok(shot({visiblePeople:[person]}).breakdown.life>0);
  assert.ok(shot({visiblePeople:[{...person,faceVisible:true}]}).breakdown.life>shot({visiblePeople:[person]}).breakdown.life);
  assert.deepEqual(shot({visiblePeople:crowd}).challengeMatched,['street-life']);
  assert.equal(shot({visiblePeople:[{...person,visibleSamples:1}]}).breakdown.life,0);
  const best=shot({visibleSubjects:[tower,second],time:'sunset',visiblePeople:[...crowd,{...person,id:'3'}]});
  assert.deepEqual([best.score,best.stars],[100,5]);
  assert.equal(best.score,Object.values(best.breakdown).reduce((a,b)=>a+b));
  assert.ok(best.challengeMatched.includes('dusk-towers') && !dusk.challengeMatched.includes('dusk-towers'));
  assert.ok(best.critique.zh && best.critique.en);
  const empty=evaluatePhotoShot({});
  assert.deepEqual([empty.score,empty.stars],[0,1]);
});

test('连拍与取景参数变化不重复计数，第三个独立高分画面解锁一套奖励',()=>{
  const a=shot({time:'sunset'}),burst=shot({timeOfDay:'dusk',yaw:1});
  const b=shot({time:'sunset',weather:'mist'}),c=shot({time:'sunset',visibleSubjects:[second]});
  const history=[shot(),a,burst,b];
  assert.deepEqual(evaluatePhotoUnlocks(history),{unlocks:[],newlyUnlocked:[],highScoreCount:2});
  const result=evaluatePhotoUnlocks([...history,c]);
  assert.equal(result.highScoreCount,3);
  assert.deepEqual(result.newlyUnlocked,['xiangjiang-film','retro-stamp']);
  assert.deepEqual(evaluatePhotoUnlocks([...history,c],result.unlocks).newlyUnlocked,[]);
  assert.equal(evaluatePhotoUnlocks([{score:74,stars:4,dedupeKey:'legacy'}]).highScoreCount,1);
  const place=id=>shot({visibleSubjects:[],placeBinding:{objectId:id}}).dedupeKey;
  assert.notEqual(place('site:a'),place('site:b'));
});

test('单张挑战照只解锁摄影收藏，旧故事相框仍可读取',()=>{
  const ids=new Set([...UNLOCKABLE_PHOTO_FILTERS,...POSTCARD_FRAMES].map(p=>p.id));
  for(const c of PHOTO_CHALLENGES) assert.ok(c.rewards.every(id=>ids.has(id)));
  const result=evaluatePhotoUnlocks([shot({time:'night',weather:'rain',visibleSubjects:[],placeBinding:{objectId:'site:wuyi'}})]);
  assert.equal(result.highScoreCount,0);
  assert.deepEqual(result.newlyUnlocked,['wuyi-neon','neon-night']);
  const main=STORY_QUESTS['old-town-story'];
  const questRewards=[...main.rewards,main.eggReward,main.archiveReward,...ACT2_QUEST.rewards];
  assert.ok(PHOTO_CHALLENGES.every(c=>c.rewards.every(id=>!questRewards.includes(id))));
  assert.ok(POSTCARD_FRAMES.some(frame=>frame.id===ACT2_QUEST.rewards[1]));
  const oldRewards=Object.fromEntries(questRewards.map(id=>[id,true]));
  const saved=evaluatePhotoUnlocks([shot({visibleSubjects:[tower,second],time:'sunset'})],oldRewards);
  for (const id of questRewards) assert.ok(saved.unlocks.includes(id));
  assert.ok(saved.newlyUnlocked.every(id=>ids.has(id)&&!questRewards.includes(id)));
  assert.deepEqual(evaluatePhotoUnlocks([{challengeMatched:['street-life']}]).newlyUnlocked,['street-life-photographer']);
});

test('以时钟为准，17:00 起算暮色，19:00 结束',()=>{
  assert.deepEqual(GOLDEN_HOUR_RANGE,[17,19]);
  for(const [hour,expected] of [[16.99,false],[17,true],[17.25,true],[18.99,true],[19,false]]){
    const result=shot({visibleSubjects:[tower,second],time:'sunset',timeOfDay:{hour,phase:expected?'蓝调时分':'黄昏'}});
    assert.equal(result.challengeMatched.includes('dusk-towers'),expected);
  }
});

test('原始五项冻结，三套解锁配方输出不同 RGB 并保留 alpha',()=>{
  assert.ok(Object.isFrozen(PHOTO_FILTERS) && PHOTO_FILTERS.every(Object.isFrozen));
  assert.equal(PHOTO_FILTERS.length,5);
  assert.deepEqual(getAvailablePhotoFilters(),PHOTO_FILTERS);
  const outputs=new Set();
  for(const preset of UNLOCKABLE_PHOTO_FILTERS) {
    assert.equal(getAvailablePhotoFilters([preset.id]).at(-1),preset);
    const sample=[70,100,160,87], data=new Uint8ClampedArray(sample);
    let writes=0;
    applyPhotoFilterById({getImageData:()=>({data}),putImageData:image=>{assert.equal(image.data,data);writes++;}},1,1,preset.id);
    assert.equal(writes,1);
    assert.equal(data[3],87);
    assert.notDeepEqual([...data],sample);
    outputs.add(data.join());
  }
  assert.equal(outputs.size,3);
});

test('经典框忽略星级和章节，纪念相框将两者放在照片顶边上方',async()=>{
  async function render(options) {
    const ops=[],texts=[];
    const canvas={getContext:()=>ctx,toBlob(fn){ops.push([this.width,this.height]);fn(new Blob(['x'],{type:'image/png'}));}};
    const ctx={canvas,save(){},restore(){},translate(){},setLineDash(){},
      measureText:s=>({width:s.length*16}),fillText:s=>texts.push(s),drawImage(){},
      strokeRect(...args){ops.push([this.strokeStyle,...args]);},fillRect(...args){ops.push([this.fillStyle,...args]);}};
    const document={defaultView:{createImageBitmap:async()=>({width:1920,height:1080,close(){}})},createElement:()=>canvas};
    await renderCustomPostcard({albumCaption:'街头留影'},{document,...options});
    return {ops,texts};
  }
  const classic=await render({});
  assert.deepEqual(classic,await render({frameStyle:'classic'}));
  for(const frameStyle of [undefined,'classic']){
    assert.deepEqual(classic,await render({frameStyle,scoreBadge:{stars:4},chapterStamp:'第一章'}));
  }
  assert.deepEqual(classic.ops.at(-1),[1600,1060]);
  assert.deepEqual(classic.texts,['街头留影','方块','长沙']);
  const styles=new Set();
  for(const frame of POSTCARD_FRAMES.slice(1)) {
    const result=await render({frameStyle:frame.id,scoreBadge:{stars:4},chapterStamp:'第一章'});
    assert.ok(result.ops.length>classic.ops.length);
    assert.deepEqual(result.texts.slice(-2),['★★★★','第一章']);
    const [, , y, , height]=result.ops.find(op=>op[3]===190);
    assert.ok(y+height<56);
    styles.add(JSON.stringify(result.ops));
  }
  assert.equal(styles.size,POSTCARD_FRAMES.length-1);
});
