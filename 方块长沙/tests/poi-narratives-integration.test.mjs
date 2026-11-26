import test from 'node:test';
import assert from 'node:assert/strict';
import {createCityExperience} from '../src/city-experience.mjs';

const pois=[
 {id:'story',name:'有文案地点',world:{x:10,y:0,z:20}},
 {id:'plain',name:'无文案地点',world:{x:30,y:0,z:40}},
];
const fallbackDetail='沿可通行的道路走近并停留，留下到访记录；入口以现场通行条件为准。';
const narratives={byId:{story:{detail:'沿树影缓步走近，留意街巷转角的光影。',stamp:'巷里拾光',stampNote:'收下一段街巷与树影交织的漫步记忆'}}};

function resolved(experience,poiId,pointRole='entrance'){
 return experience.tracked({trackedTarget:'visit:'+poiId},{visitTargets:{[poiId]:{world:{x:1,y:0,z:2},pointRole}}});
}

test('可选文案缺失、null 与部分落盘时均保持兼容并逐点回退',()=>{
 const withoutNarratives=createCityExperience(pois),withNull=createCityExperience(pois,null);
 assert.deepEqual(withoutNarratives.get('visit:story'),withNull.get('visit:story'));
 assert.deepEqual(withoutNarratives.get('visit:plain'),withNull.get('visit:plain'));
 const experience=createCityExperience(pois,narratives),story=experience.get('visit:story'),plain=experience.get('visit:plain');
 assert.equal(story.detail,narratives.byId.story.detail);
 assert.equal(story.stamp,'巷里拾光');
 assert.equal(story.stampNote,narratives.byId.story.stampNote);
 assert.equal(story.hasNarrative,true);
 assert.equal(plain.detail,fallbackDetail);
 assert.equal(plain.stamp,'无文案地点足迹');
 assert.equal(plain.stampNote,'');
 assert.equal(plain.hasNarrative,false);
});

test('visitTargets 命中时有文案目标保留叙述并拼合通行提示',()=>{
 const experience=createCityExperience(pois,narratives);
 const entrance=resolved(experience,'story');
 assert.equal(entrance.accessHint,'沿开放步道至入口停留');
 assert.equal(entrance.detail,`${narratives.byId.story.detail}（沿开放步道至入口停留）`);
 assert.equal(entrance.world.x,1);
 const lookout=resolved(experience,'story','observation');
 assert.equal(lookout.accessHint,'至公共观景点停留');
 assert.equal(lookout.detail,`${narratives.byId.story.detail}（至公共观景点停留）`);
});

test('visitTargets 命中时无文案目标严格保留原覆盖文案',()=>{
 const experience=createCityExperience(pois,narratives);
 const entrance=resolved(experience,'plain');
 assert.equal(entrance.detail,'沿开放步道到达入口，停留片刻留下足迹。');
 assert.equal('accessHint' in entrance,false);
 const lookout=resolved(experience,'plain','observation');
 assert.equal(lookout.detail,'走到公共观景点，停留片刻留下足迹。');
 assert.equal('accessHint' in lookout,false);
});

test('可直接传 byId 映射，印章与注记缺失时逐字段回退',()=>{
 const direct=createCityExperience(pois,narratives.byId);
 assert.equal(direct.get('visit:story').stamp,'巷里拾光');
 const partial=createCityExperience(pois,{byId:{story:{detail:'沿旧街慢走，细看墙边的日常光影。'}}}).get('visit:story');
 assert.equal(partial.stamp,'有文案地点足迹');
 assert.equal(partial.stampNote,'');
 assert.equal(partial.hasNarrative,true);
});
