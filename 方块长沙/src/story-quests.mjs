import {PHOTO_LOOKOUTS} from './city-experience.mjs';
import {subjectIdentity} from './place-bindings.mjs';
import {SCENIC_COMPOUNDS} from './scenic-compounds-data.mjs';
import {WUYI_PATHS} from './wuyi-site.mjs';
import {COURT_TRANSIT} from './wuyi-transit.mjs';
import {COURT_SECTION} from './wuyi-place.mjs';
import {GOLDEN_HOUR_RANGE, photoLightPeriod} from './photo-scoring.mjs';

const bilingual = (zh, en) => Object.freeze({zh, en});
const translate = (text, locale) => String(locale).startsWith('en') ? text.en : text.zh;
const southPath = WUYI_PATHS.find(path => path.id === 'south-promenade');
const taiping = SCENIC_COMPOUNDS.sites.find(site => site.id === 'taiping-historic-street');
const taipingPath = taiping.paths.find(path => path.id === 'source-445814171');
const foyer = COURT_TRANSIT.paths.find(path => path.spaceId === 'wuyi-portal-6D');
const [zhouX, zhouZ] = southPath.points[29];

function character(id, name, role, personality, catchphrase, anchor, shirt) {
  return Object.freeze({id, name, role, personality, catchphrase, anchor:Object.freeze(anchor), shirt});
}

export const NAMED_NPCS = Object.freeze({
  zhou: character('zhou', bilingual('周姨','Auntie Zhou'), bilingual('五一广场茶摊街坊','Wuyi Square tea-stall neighbour'),
    bilingual('热心，怕熟人饿肚子','Warm-hearted, never lets a neighbour go hungry'), bilingual('莫急咯','Easy now'),
    {x:zhouX, z:zhouZ, y:62.5, bind:'outdoor-ground', source:'wuyi-south-promenade', estimated:true}, 0xa6554d),
  chen: character('chen-die', bilingual('陈爹','Uncle Chen'), bilingual('6C–6D 公共通道守望者','6C–6D passage caretaker'),
    bilingual('念旧，讲话带点俏皮','Nostalgic, with a dry wit'), bilingual('我跟你讲咯','Let me tell you'),
    {x:foyer.points[2][0]+.9, z:(foyer.points[2][1]+foyer.points[3][1])/2, y:62.5-COURT_SECTION.depth,
      spaceId:foyer.spaceId, source:foyer.id, estimated:true}, 0x566d83),
  aman: character('aman', bilingual('阿满','Aman'), bilingual('太平街画师','Taiping Street painter'),
    bilingual('话少，会记住别人随口说的小事','Quiet, remembers details people mention in passing'), bilingual('这笔我记得','I remember that stroke'),
    {x:taipingPath.points[1].point[0], z:taipingPath.points[1].point[1], y:taiping.baseY,
      bind:'outdoor-ground', source:taipingPath.sourceKey}, 0x9c7658),
});

// Preserve the existing quest and portrait keys when the world reports a character ID.
export const namedNpcStoryKey = id => id === NAMED_NPCS.chen.id ? 'chen' : id;

const story = Object.freeze({
  id:'old-town-story', title:bilingual('老城烟火','Hearth of the Old Town'), estimatedMinutes:10,
  rewards:Object.freeze(['story-commemorative']), eggReward:'old-street-tea', archiveReward:'wuyi-archive-clue',
});
const egg = Object.freeze({id:'steamed-egg', title:bilingual('热腾腾的蒸蛋','A Bowl of Steamed Eggs')});
const eggDurationSec = 180;
const [duskStart,duskEnd] = GOLDEN_HOUR_RANGE;

export const STORY_ARCHIVES = Object.freeze([Object.freeze({
  id:story.archiveReward,
  title:bilingual('五一广场地下商街 · 收摊灯','Wuyi Square Underground Shops · The Closing Lamp'),
  era:bilingual('20 世纪 80 年代末','Late 1980s'),
  body:bilingual(
    '陈爹翻出一张发黄的照片。那年五一广场有了地下通道，他下晚班便从新开的楼梯口穿过去。地上车铃催得急，到了地下，只剩脚步声和柜台拉下卷帘的响动。卖茶的街坊总给最后过路的人留一盏灯。陈爹有一回走错出口，茶摊主就在照片背面画了个转角，指给他回家的方向。多年后，阿满照着那张纸把灯画了下来，留了一块空白给今天仍从广场穿过的人。',
    'Chen takes out a yellowed photograph. When Wuyi Square gained an underpass, he began using its new stairs after his late shift. Bicycle bells clamoured above. Below, he heard footsteps and shutters rattling down. A tea seller always left a lamp lit for the last person through. When Chen took the wrong exit, the seller drew a turn on the back of the photograph to show him the way home. Years later, Aman painted the lamp from that scrap of paper and left a little room for everyone still crossing the square today.'),
  note:bilingual(
    '年代注记：五一广场于 1980 年代兴建地下商场，地下通道于 1988 年 11 月开放。茶摊、相片和人物为游戏虚构。',
    'Historical note: An underground shopping centre was built at Wuyi Square in the 1980s. The underpass opened in November 1988. The tea stall, photograph and characters are fictional.'),
  sources:Object.freeze([
    'https://www.hunantoday.cn/news/xhn/202405/19929757.html',
    'https://hn.rednet.cn/c/2018/07/03/838756.htm',
  ]),
})]);

export const ACT2_QUEST = Object.freeze({
  id:'changsha-after-dark', title:bilingual('阿满的长沙夜色采风集','Aman’s Changsha After Dark Portfolio'),
  rewards:Object.freeze(['changsha-light-collector-badge','changsha-light-collector']),
  goals:Object.freeze([
    ['photo:ifs-pair','sunset',null,85,bilingual('暮色双塔：双塔均清晰入镜，评分至少 85。','Dusk twins: keep both IFS towers clear and score at least 85.')],
    ['photo:xie-zilong-museum','twilight',null,77,bilingual('湘江西岸蓝调：19:00 至 21:00 拍摄谢子龙影像艺术馆，评分至少 77。','West-bank blue hour: shoot Xie Zilong Image Art Museum from 19:00 to 21:00 and score at least 77.')],
    ['photo:taiping-north-gate','night','rain',82,bilingual('太平街雨夜：雨中拍下北口牌坊，评分至少 82。','Taiping in the rain: photograph the north gate on a rainy night and score at least 82.')],
  ].map(([id,period,weather,minScore,detail])=>Object.freeze({
    ...PHOTO_LOOKOUTS.find(goal=>goal.id===id),period,weather,minScore,detail,
  }))),
});

export const STORY_QUESTS = Object.freeze({[story.id]:story,[egg.id]:egg,[ACT2_QUEST.id]:ACT2_QUEST});

const eggTemperatures = {
  hot:bilingual('滚烫','Piping hot'),
  warm:bilingual('微温','Lukewarm'),
  cool:bilingual('微凉','Cool'),
};

export function getSteamedEggStatus(journey, nowMs = Date.now()) {
  const side = journey.getQuest(egg.id);
  const active = side.status === 'carrying', delivered = side.status === 'delivered';
  const elapsed = Number.isFinite(side.eggPickedAtMs)
    ? Math.min(eggDurationSec,Math.max(0,(nowMs-side.eggPickedAtMs)/1000)) : eggDurationSec;
  const tempPct = active ? 100-80*elapsed/eggDurationSec : delivered ? side.tempPct ?? 20 : 20;
  const tier = tempPct>=55 ? 'hot' : tempPct>20 ? 'warm' : 'cool';
  return {active,delivered,tempPct,tier,remainingSec:active ? Math.ceil(eggDurationSec-elapsed) : 0,
    labelZh:eggTemperatures[tier].zh,labelEn:eggTemperatures[tier].en};
}

const [endC, hall, endD] = ['wuyi-portal-6C','wuyi-station-ne','wuyi-portal-6D'];
export const isStoryPassage = id => id === endC || id === hall || id === endD;
const photoGoals = PHOTO_LOOKOUTS.filter(goal => ['photo:heiwado','photo:ifs-pair'].includes(goal.id));
const qualityThreshold = 75;
const steps = {
  'not-started':['zhou',bilingual('去五一广场南侧找周姨。','Find Auntie Zhou on the south side of Wuyi Square.')],
  'awaiting-egg':['chen',bilingual('从 6C 穿过站厅抵达 6D，把热蒸蛋交给陈爹。','Walk through the hall from 6C to 6D and bring Uncle Chen the hot eggs.')],
  'awaiting-photo':['zhou',bilingual('保存国金双塔同框照或平和堂街角照。赶上夕阳可获更高评价。','Save a shot of both IFS towers or the Heiwado corner. Sunset light earns higher praise.')],
  'awaiting-chen':['chen',bilingual('穿过 6C–6D 公共通道，把照片交给陈爹。','Walk through the 6C–6D public link and show Uncle Chen the photo.')],
  'awaiting-aman':['aman',bilingual('去太平街北口找阿满，把陈爹的老照片故事讲给她。','Find Aman by the north end of Taiping Street and tell her the story of Chen’s old photo.')],
};

const choices = {
  'egg-first':[bilingual('先送热蒸蛋','Deliver the eggs first'),bilingual('趁热送到陈爹手里，再回广场取景。','Get them to Chen while they are hot, then return for the photo.')],
  'photo-first':[bilingual('先拍暮色','Catch the light first'),bilingual('先保存照片，再顺路把蒸蛋带给陈爹。','Save the shot first, then bring the eggs along if you like.')],
  'deliver-egg':[bilingual('递上热蒸蛋','Hand over the hot eggs'),bilingual('这是周姨留给你的。','Auntie Zhou saved this for you.')],
  'deliver-photo':[bilingual('交上照片','Hand over the photo'),bilingual('听听照片里的街角让他想起了什么。','Hear what the street corner brings back to him.')],
  'tell-story':[bilingual('把老照片的故事讲给阿满','Tell Aman about the old photo'),bilingual('请她把这一段长沙画下来。','Ask her to paint this piece of Changsha.')],
};

function availableChoices(npcId, quest, side) {
  if (npcId === 'zhou' && !quest.phase) return ['egg-first','photo-first'];
  if (npcId === 'chen' && quest.crossedPassage) {
    if (quest.phase === 'awaiting-egg') return ['deliver-egg'];
    if (quest.phase === 'awaiting-chen') return side.status === 'carrying' ? ['deliver-egg','deliver-photo'] : ['deliver-photo'];
  }
  return npcId === 'aman' && quest.phase === 'awaiting-aman' ? ['tell-story'] : [];
}

export function getActiveQuestSummary(journey, locale = 'zh') {
  const quest = journey.getQuest(story.id);
  const phase = quest.phase ?? 'not-started';
  if (phase === 'completed') {
    const act = journey.getQuest(ACT2_QUEST.id);
    if (act.phase === 'completed') return null;
    const goals = ACT2_QUEST.goals.map(goal=>({...goal,detail:translate(goal.detail,locale),
      completed:Boolean(act.photos?.[goal.id])}));
    return {id:ACT2_QUEST.id,title:translate(ACT2_QUEST.title,locale),phase:'active',
      detail:goals.filter(goal=>!goal.completed).map(goal=>goal.detail).join(' · '),
      npcId:'aman',npcName:translate(NAMED_NPCS.aman.name,locale),anchor:NAMED_NPCS.aman.anchor,
      goals,progress:goals.filter(goal=>goal.completed).length,total:goals.length,sideQuest:null};
  }
  if (!Object.hasOwn(steps,phase)) return null;
  const [npcId, detail] = steps[phase];
  const npc = NAMED_NPCS[npcId];
  const side = journey.getQuest(egg.id);
  return {id:story.id,title:translate(story.title,locale),phase,detail:translate(detail,locale),
    npcId,npcName:translate(npc.name,locale),anchor:npc.anchor,estimatedMinutes:story.estimatedMinutes,
    sideQuest:side.status ? {id:egg.id,title:translate(egg.title,locale),status:side.status,
      ...getSteamedEggStatus(journey)} : null};
}

const opener = {
  zhou:bilingual('莫急咯！太阳一落，双塔就换一张脸。帮我拍张双塔同框，平和堂街角也成。陈爹在 6D 门厅，还有一碗蒸蛋等着送。','Easy now! The towers change faces when the sun drops. Get both in a shot, or take one at the Heiwado corner. Chen is by the 6D foyer, and there’s a bowl of eggs waiting to go.'),
  chen:bilingual('我跟你讲咯，这条公共通道把 6C 和 6D 连在一起。你走过站厅，我们再慢慢讲。','Let me tell you, this public link joins 6C and 6D. Walk through the hall, then we can talk.'),
  aman:bilingual('我在这画街坊。你若从陈爹那儿来，替我问问他还记不记得那张老照片。','I paint the neighbours here. If you see Chen, ask him if he still remembers that old photo.'),
};
const chenEgg = {
  hot:bilingual('掀盖还冒气咧！老街那味暖茶，给你留一份。','Still steaming! I’ll save you some Old Street Tea.'),
  warm:bilingual('还带点温气。我趁热吃，等下就给你找相册。','Still a little warm. I’ll eat it while I can, then find the album.'),
  cool:bilingual('这碗倒是比我先凉快下来了。我拿去回个锅咯。','This bowl cooled off before I did. I’ll warm it up again.'),
};
const amanEgg = {
  hot:bilingual('陈爹说掀盖还冒气。我就在画上留一团白雾。','Chen said there was still steam. I’ll leave a white curl in the painting.'),
  warm:bilingual('陈爹说碗还有余温。我给碗沿留一圈暖色。','Chen said the bowl was still warm. I’ll give its rim a ring of colour.'),
  cool:bilingual('陈爹把蒸蛋重新热上了。我画碗，也画他守着的灶台。','Chen reheated the eggs. I’ll paint the bowl and the stove he stood by.'),
};
const firstPhoto = bilingual('你先去抢那一点天光了。','You went after the last of the light first.');
const golden = bilingual('楼尖上那道金边，你给留住了。老相册背后有茶摊主画的小地图，把这事讲给太平街的阿满。','You kept the gold along the rooftops. The tea seller drew a little map on the back of the old album. Tell Aman on Taiping Street about it.');
const later = bilingual('晚了半拍咯，太阳收工比我还快。照片照样收下，去太平街跟阿满说说，当年茶摊打烊时还总留着一盏灯。','Half a beat late. The sun clocks out even faster than I do. I’ll keep the photo. Tell Aman on Taiping Street how the stall always left one lamp burning after closing.');
const softSunset = bilingual('赶着夕阳了，街角再多留半步就更好了。照片我收下。去太平街跟阿满说说，老茶摊收摊总留着一盏灯。','You caught the light. A little more room for the street would have helped. I’ll keep it. Tell Aman how the stall always left one lamp burning after closing.');
const switched = bilingual('嚯，你连天都能拨快！街景我收下，相册背面那张图还是留给赶上真暮色的人。','Well, you can set the sky by your watch! I’ll keep the picture. The map is for whoever catches the evening light as it comes.');
const warm = bilingual('这笔我记得。你先去送蒸蛋，我便先画那只碗。','I remember that stroke. You delivered the eggs first, so I’ll paint the bowl first.');
const light = bilingual('这笔我记得。你先追了天光，我把那一笔留给照片里的屋顶。','I remember that stroke. You went after the light first, so I’ll save that stroke for the rooftops.');
const amanGolden = bilingual('金边我留在纸上，再把相册背面的小地图画进角落。','I’ll keep that gold on paper and draw the little map from the back of the album in the corner.');
const amanLater = bilingual('天光散了，我就在画里补一盏陈爹说的收摊灯。','The daylight is gone, so I’ll add the lamp Chen remembers from closing time.');
const isGold = tier => tier === 'gold' || tier === 'golden';
const review = photo => isGold(photo.tier) ? golden : photo.manualTimeOrWeatherSwitch ? switched : photo.sunset ? softSunset : later;

const voiceRoles = {zhou:'local-elder',chen:'local-elder',aman:'photographer'};
const deepTalk = {
  zhou:[
    bilingual('五一路那些单位从前隔着围墙，后来沿街开店。那时候走几步就有人喊你来看看。','The offices along Wuyi Road once sat behind walls. When the shops opened, someone would call you over every few steps.'),
    bilingual('我记得最牢的是收摊前的水声。最后一壶茶倒完，才拿水去冲台面。','What I remember best is water at closing time. We poured the last tea before rinsing the counter.'),
  ],
  chen:[
    bilingual('老地下通道一开，过街不用再等车流让一步。楼梯上来，街角还在，声音已经换了一截。','Once the old underpass opened, you could cross without waiting for a gap in traffic. Up the stairs, it was the same corner with a different sound.'),
    bilingual('我留下的照片正面是地方，背面是人。看背面才想得起来，谁领我过的街。','The fronts of my photographs hold the places. On the backs I remember the people who showed me the way.'),
  ],
  aman:[
    bilingual('太平街的牌坊好画，难画的是旁边的人。停下来等他的同伴，你就知道该从哪儿留白。','The Taiping Street gate is easy to draw. The people beside it are harder. Wait for someone’s friend to catch up and you’ll see where to leave space.'),
    bilingual('河西影像馆的墙到傍晚只剩几道明暗。我喜欢等灯亮一点，再把街上最后一点蓝画进去。','At dusk the gallery across the river falls into a few bands of light and shade. I wait for a lamp to come on before painting the last of the blue.'),
  ],
};

export function getNamedNpcDialog(npcId, journey, context, locale = context?.locale ?? 'zh') {
  if (!Object.hasOwn(NAMED_NPCS,npcId)) return null;
  const npc = NAMED_NPCS[npcId], quest = journey.getQuest(story.id), side = journey.getQuest(egg.id);
  const memory = journey.getNpcMemory(npcId);
  const offered = availableChoices(npcId,quest,side);
  let lines = [opener[npcId]], mood = 'welcoming';
  if (npcId === 'zhou' && memory.firstChoice) {
    lines = [memory.firstChoice === 'egg-first'
      ? bilingual('你肯先照看人，周姨记得。蒸蛋送到了，回来再拍，晚了也有街灯。','You put someone first. I’ll remember. Once the eggs are delivered, come back for the photo. The street lamps will still be here.')
      : bilingual('你去追光，周姨替你把碗盖严。带上照片去找陈爹，他会认得那条街。','Go catch the light. I’ll keep the lid tight. Take the photo to Chen. He’ll recognise the street.')];
    if (memory.eggDelivered) lines.push(bilingual('碗已经送到，我也放心了。','I’m glad the bowl made it there.'));
  } else if (npcId === 'chen' && quest.crossedPassage) {
    lines = [memory.firstChoice === 'egg-first'
      ? bilingual('我先接过碗，等你照完再聊。','I’ll take the bowl. We can talk once you’ve got the shot.')
      : firstPhoto];
    if (memory.eggDelivered) lines.push(chenEgg[memory.eggTier] ?? chenEgg.warm);
    if (quest.photo) {
      lines.push(review(quest.photo));
      mood = isGold(quest.photo.tier) ? 'delighted' : 'teasing';
    }
  } else if (npcId === 'aman' && memory.photoTier) {
    lines = [memory.firstChoice === 'egg-first' ? warm : light, isGold(memory.photoTier) ? amanGolden : amanLater];
    if (memory.eggDelivered) lines.push(amanEgg[memory.eggTier] ?? amanEgg.warm);
    if (memory.completed) {
      lines.push(bilingual('画装进「老城烟火」相框了。','The painting is in the Old Town Keepsake frame.'));
      const act = journey.getQuest(ACT2_QUEST.id);
      lines.push(act.phase==='completed'
        ? bilingual('三张都收到了。你把这城入夜的几个时辰留全了。','All three came through. You’ve kept these hours of the city after dark.')
        : bilingual('再帮我收三张。去看双塔的暮色、河西影像馆的蓝调，还有太平街飘雨的时候。','Bring me three more: the towers at dusk, the west-bank gallery at blue hour, and Taiping Street in the night rain.'));
    }
    mood = 'reflective';
  }
  return {title:translate(npc.name,locale),role:translate(npc.role,locale),badge:translate(story.title,locale),
    lines:lines.map(line=>translate(line,locale)),mood,
    deepTalkLines:deepTalk[npcId].map(line=>translate(line,locale)),voiceBucketRole:voiceRoles[npcId],
    choices:offered.map(id=>({id,label:translate(choices[id][0],locale),detail:translate(choices[id][1],locale)}))};
}

export function applyNamedNpcChoice(journey, npcId, choiceId, context = {}) {
  const locale = context?.locale ?? 'zh';
  const quest = journey.getQuest(story.id), side = journey.getQuest(egg.id);
  const unlocked = [];
  function result(changed, feedback) { return {changed,feedback:translate(feedback,locale),unlocked}; }
  if ((context?.namedNpcId && context.namedNpcId !== npcId) || !availableChoices(npcId,quest,side).includes(choiceId)) {
    return result(false,bilingual('先完成当前委托步骤，再来交付。','Finish the current errand before turning it in.'));
  }
  if (choiceId === 'egg-first' || choiceId === 'photo-first') {
    const eggFirst = choiceId === 'egg-first';
    journey.mergeQuest(story.id,{phase:eggFirst?'awaiting-egg':'awaiting-photo',priorPhotoIds:journey.getSavedPhotoIds()});
    journey.mergeQuest(egg.id,{status:'carrying',eggPickedAtMs:context.nowMs ?? Date.now()});
    for (const id of Object.keys(NAMED_NPCS)) journey.mergeNpcMemory(id,{firstChoice:choiceId});
    return result(true,steps[eggFirst?'awaiting-egg':'awaiting-photo'][1]);
  }
  if (choiceId === 'deliver-egg') {
    const {tier,tempPct} = getSteamedEggStatus(journey,context.nowMs);
    journey.mergeQuest(egg.id,{status:'delivered',tempPct});
    for (const id of Object.keys(NAMED_NPCS)) journey.mergeNpcMemory(id,{eggDelivered:true,eggTier:tier});
    if (tier==='hot' && journey.grantUnlock(story.eggReward)) unlocked.push(story.eggReward);
    if (quest.phase === 'awaiting-egg') {
      journey.mergeQuest(story.id,{phase:'awaiting-photo',priorPhotoIds:journey.getSavedPhotoIds()});
    }
    return result(true,chenEgg[tier]);
  }
  if (choiceId === 'deliver-photo') {
    journey.mergeQuest(story.id,{phase:'awaiting-aman'});
    if (side.status === 'carrying') journey.mergeQuest(egg.id,{status:'skipped'});
    const high = isGold(quest.photo.tier);
    journey.mergeNpcMemory('aman',{photoTier:quest.photo.tier,clue:high?'album-map':'closing-lamp'});
    if (high && journey.grantUnlock(story.archiveReward)) unlocked.push(story.archiveReward);
    return result(true,review(quest.photo));
  }
  journey.mergeQuest(story.id,{phase:'completed'});
  journey.mergeQuest(ACT2_QUEST.id,{phase:'active',photos:{},priorPhotoIds:journey.getSavedPhotoIds()});
  journey.mergeNpcMemory('aman',{completed:true});
  for (const id of story.rewards) if(journey.grantUnlock(id)) unlocked.push(id);
  return result(true,bilingual('阿满收好了街坊故事，又托你拍三张长沙入夜的照片。','Aman saves the story and asks for three more pictures of Changsha after dark.'));
}

function recordAct2Photo(journey, photo, scoreResult) {
  const act = journey.getQuest(ACT2_QUEST.id);
  if (act.phase==='completed' || act.priorPhotoIds?.includes(photo.id)) return false;
  const photos = act.photos ?? {};
  if (Object.values(photos).some(shot=>shot.id===photo.id)) return false;
  const subjects = new Set((photo.subjects??[]).filter(s=>s.visibleSamples>=2).map(subjectIdentity));
  const period = photoLightPeriod(photo);
  const score = scoreResult?.score;
  if (!Number.isFinite(score) || score>100 || !(scoreResult.breakdown?.composition>=24)) return false;
  const goal = ACT2_QUEST.goals.find(goal=>!photos[goal.id] && score>=goal.minScore && period===goal.period &&
    (!goal.weather || photo.weather===goal.weather) && goal.objectIds.every(id=>subjects.has(id)));
  if (!goal) return false;
  photos[goal.id] = {id:photo.id,score};
  const completed = ACT2_QUEST.goals.every(goal=>photos[goal.id]);
  journey.mergeQuest(ACT2_QUEST.id,{phase:completed?'completed':'active',photos,
    ...(completed?{priorPhotoIds:[]}: {})});
  if (completed) for (const id of ACT2_QUEST.rewards) journey.grantUnlock(id);
  return true;
}

// Call after the successful album transaction and journey.savedPhoto(meta).
export function recordQuestPhotoEvidence(journey, photoEvidence, scoreResult, options = {}) {
  const quest = journey.getQuest(story.id);
  const id = photoEvidence?.id;
  if (typeof id !== 'string' || !id) return false;
  const photo = journey.getSavedPhoto(id);
  if (!photo || !['day','sunset','night'].includes(photo.time)) return false;
  if (quest.phase==='completed' && id!==quest.photo?.id) return recordAct2Photo(journey,photo,scoreResult);
  if (quest.phase!=='awaiting-photo' || quest.priorPhotoIds?.includes(id)) return false;
  const subjects = new Set((photo.subjects??[]).filter(subject=>subject.visibleSamples>0).map(subjectIdentity));
  const goal = photoGoals.find(goal=>goal.id==='photo:ifs-pair'&&goal.objectIds.every(id=>subjects.has(id))) ??
    photoGoals.find(goal=>goal.objectIds.every(id=>subjects.has(id)));
  if (!goal) return false;
  const hour = photo.timeOfDay?.hour;
  const sunset = Number.isFinite(hour) ? hour>=duskStart && hour<duskEnd : photo.time==='sunset';
  const score = scoreResult?.score;
  const manualTimeOrWeatherSwitch = options.manualTimeOrWeatherSwitch === true || photo.manualTimeOrWeatherSwitch === true;
  const tier = sunset && !manualTimeOrWeatherSwitch && Number.isFinite(score) &&
    score>=qualityThreshold && score<=100 ? 'gold' : 'silver';
  journey.mergeQuest(story.id,{phase:'awaiting-chen',
    photo:{id,goalId:goal.id,tier,sunset,manualTimeOrWeatherSwitch},priorPhotoIds:[]});
  journey.mergeNpcMemory('chen',{photoTier:tier});
  journey.mergeNpcMemory('zhou',{photoTier:tier});
  return true;
}

export function recordQuestLocationVisit(journey, state) {
  const quest = journey.getQuest(story.id);
  if (!['awaiting-egg','awaiting-photo','awaiting-chen'].includes(quest.phase) || quest.crossedPassage) return false;
  const space = state?.questPassageSpaceId;
  const distance = state?.distanceWalked;
  const start = quest.passageStart;
  if (!isStoryPassage(space) || !Number.isFinite(distance) || distance<0 || (start && distance<start.distance)) {
    if (!start) return false;
    journey.mergeQuest(story.id,{passageStart:null,visitedHall:false});
    return true;
  }
  if (space === hall) {
    if (!start || quest.visitedHall) return false;
    journey.mergeQuest(story.id,{visitedHall:true});
    return true;
  }
  if (start?.space === space) return false;
  if (start && quest.visitedHall && distance-start.distance>=10) {
    journey.mergeQuest(story.id,{crossedPassage:true,passageStart:null,visitedHall:false});
  } else {
    journey.mergeQuest(story.id,{passageStart:{space,distance},visitedHall:false});
  }
  return true;
}
