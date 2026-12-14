import {PHOTO_LOOKOUTS} from './city-experience.mjs';
import {SCENIC_COMPOUNDS} from './scenic-compounds-data.mjs';
import {WUYI_PATHS} from './wuyi-site.mjs';
import {COURT_TRANSIT} from './wuyi-transit.mjs';
import {COURT_SECTION} from './wuyi-place.mjs';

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
const eggErrand = bilingual('蒸蛋给陈爹。他在 6D 门厅。','The eggs are for Chen in the 6D foyer.');
const choices = {
  'egg-first':[bilingual('带上蒸蛋','Take the steamed eggs'),eggErrand],
  'deliver-egg':[bilingual('递上蒸蛋','Hand over the eggs'),bilingual('这是周姨留给你的。','Auntie Zhou saved this for you.')],
};

function availableChoices(npcId, side) {
  if (npcId === 'zhou' && (!side.status || side.status === 'skipped')) return ['egg-first'];
  if (npcId === 'chen' && side.status === 'carrying') return ['deliver-egg'];
  return [];
}

// The old story records remain in the save. The egg errand lives in NPC dialogue.
export function getActiveQuestSummary() {
  return null;
}

const opener = {
  zhou:bilingual('莫急咯，坐会儿。陈爹在 6D 门厅，这儿还有碗给他的蒸蛋。','Easy now, sit a while. There’s a bowl of eggs here for Chen by the 6D foyer.'),
  chen:bilingual('我跟你讲咯，这条公共通道把 6C 和 6D 连在一起。以前这里可热闹了。','Let me tell you, this public link joins 6C and 6D. It used to get quite lively down here.'),
  aman:bilingual('我在这画街坊。陈爹老说，茶摊打烊时还会给过路人留一盏灯。','I paint the neighbours here. Chen says the tea stall always left a lamp on for passers-by after closing.'),
};
const chenEgg = {
  hot:bilingual('掀盖还冒气咧！','Still steaming!'),
  warm:bilingual('还带点温气。我趁热吃。','Still a little warm. I’ll eat it while I can.'),
  cool:bilingual('这碗倒是比我先凉快下来了。我拿去回个锅咯。','This bowl cooled off before I did. I’ll warm it up again.'),
};
const amanEgg = {
  hot:bilingual('陈爹说掀盖还冒气。我就在画上留一团白雾。','Chen said there was still steam. I’ll leave a white curl in the painting.'),
  warm:bilingual('陈爹说碗还有余温。我给碗沿留一圈暖色。','Chen said the bowl was still warm. I’ll give its rim a ring of colour.'),
  cool:bilingual('陈爹把蒸蛋重新热上了。我画碗，也画他守着的灶台。','Chen reheated the eggs. I’ll paint the bowl and the stove he stood by.'),
};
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
  const npc = NAMED_NPCS[npcId], side = journey.getQuest(egg.id);
  const memory = journey.getNpcMemory(npcId);
  const offered = availableChoices(npcId,side);
  const lines = [opener[npcId]];
  if (npcId === 'zhou' && side.status === 'carrying') {
    lines.push(bilingual('碗盖严了。你路过陈爹那头，顺手递给他就行。','The lid is on tight. Just pass the bowl to Chen whenever you’re over his way.'));
  }
  if (memory.eggDelivered) {
    if (npcId === 'zhou') lines.push(bilingual('碗已经送到，我也放心了。','I’m glad the bowl made it there.'));
    if (npcId === 'chen') lines.push(chenEgg[memory.eggTier] ?? chenEgg.warm);
    if (npcId === 'aman') lines.push(amanEgg[memory.eggTier] ?? amanEgg.warm);
  }
  if (npcId === 'aman' && memory.completed) {
    lines.push(bilingual('画装进「老城烟火」相框了。','The painting is in the Old Town Keepsake frame.'));
  }
  const mood = npcId === 'aman' ? 'reflective' : 'welcoming';
  return {title:translate(npc.name,locale),role:translate(npc.role,locale),badge:translate(story.title,locale),
    lines:lines.map(line=>translate(line,locale)),mood,
    deepTalkLines:deepTalk[npcId].map(line=>translate(line,locale)),voiceBucketRole:voiceRoles[npcId],
    choices:offered.map(id=>({id,label:translate(choices[id][0],locale),detail:translate(choices[id][1],locale)}))};
}

export function applyNamedNpcChoice(journey, npcId, choiceId, context = {}) {
  const locale = context?.locale ?? 'zh';
  const side = journey.getQuest(egg.id);
  const unlocked = [];
  function result(changed, feedback) { return {changed,feedback:translate(feedback,locale),unlocked}; }
  if ((context?.namedNpcId && context.namedNpcId !== npcId) || !availableChoices(npcId,side).includes(choiceId)) {
    return result(false,bilingual('下回碰见了再聊。','We’ll talk next time we meet.'));
  }
  if (choiceId === 'egg-first') {
    journey.mergeQuest(egg.id,{status:'carrying',eggPickedAtMs:context.nowMs ?? Date.now()});
    return result(true,eggErrand);
  }
  const {tier,tempPct} = getSteamedEggStatus(journey,context.nowMs);
  journey.mergeQuest(egg.id,{status:'delivered',tempPct});
  for (const id of Object.keys(NAMED_NPCS)) journey.mergeNpcMemory(id,{eggDelivered:true,eggTier:tier});
  if (journey.grantUnlock(story.eggReward)) unlocked.push(story.eggReward);
  return result(true,chenEgg[tier]);
}

// Legacy call sites can still call these while old quest data stays untouched.
export function recordQuestPhotoEvidence() { return false; }
export function recordQuestLocationVisit() { return false; }
