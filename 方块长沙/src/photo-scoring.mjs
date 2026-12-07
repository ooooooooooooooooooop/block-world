import {PHOTO_LOOKOUTS} from './city-experience.mjs';
import {subjectIdentity} from './place-bindings.mjs';

const film = ['xiangjiang-film','retro-stamp'];
const neon = ['wuyi-neon','neon-night'];
const street = ['street-life-photographer'];
export const GOLDEN_HOUR_RANGE = Object.freeze([17.0,19.0]);
export const PHOTO_CHALLENGES = Object.freeze([
  ['dusk-towers','暮色双塔','Twin towers at dusk',film],
  ['rain-neon','雨夜霓虹','Rainy night neon',neon],
  ['street-life','街巷人间','Faces of the street',street],
  ['city-lookout','长沙取景台','Changsha lookout',film],
].map(([id,label,labelEn,rewards])=>Object.freeze({id,label,labelEn,rewards:Object.freeze(rewards)})));

const list = value=>Array.isArray(value) ? value : [];
const unit = value=>Math.min(1,Math.max(0,value));

export function photoLightPeriod(evidence) {
  const clock = evidence.timeOfDay;
  const periods = {dawn:'sunrise',dusk:'sunset',sunrise:'sunrise',sunset:'sunset',night:'night',day:'day',
    '夜晚':'night','黎明':'sunrise','早晨':'day','正午':'day','黄昏':'sunset','蓝调时分':'twilight'};
  const hour = typeof clock==='number' ? clock : clock?.hour;
  if (Number.isFinite(hour) && hour>=0 && hour<24) {
    const [start,end] = GOLDEN_HOUR_RANGE;
    if (hour<5 || hour>=21) return 'night';
    if (hour<8) return 'sunrise';
    if (hour>=end) return 'twilight';
    return hour>=start ? 'sunset' : 'day';
  }
  for (const value of [clock?.phase,clock]) {
    if (typeof value==='string' && Object.hasOwn(periods,value)) return periods[value];
  }
  return Object.hasOwn(periods,evidence.time) ? periods[evidence.time] : 'unknown';
}

// Capture orders subjects by projected prominence. Older captures lack geometry,
// so give their observed visibility partial composition credit.
export function evaluatePhotoShot(evidence={}, options={}) {
  const subjects=list(evidence.visibleSubjects).filter(s=>s?.name && Number.isFinite(s.visibleSamples) && s.visibleSamples>0);
  const primary=subjects[0], ids=new Set(subjects.map(subjectIdentity));
  const place=evidence.placeBinding?.objectId;
  const location=primary && (subjectIdentity(primary) || primary.poiId || primary.poiIds?.[0] || primary.name);
  const time=photoLightPeriod(evidence);
  const weather=['clear','mist','rain'].includes(evidence.weather) ? evidence.weather : 'unknown';
  const lookouts=PHOTO_LOOKOUTS.filter(goal=>goal.objectIds.length && goal.objectIds.every((id,i)=>
    ids.has(id) || (goal.subjects?.[i] && ids.has(goal.subjects[i]))));
  const matched=evidence.lookoutMatched ?? options.lookoutMatched;
  const lookout=lookouts.length>0 || matched===true || PHOTO_LOOKOUTS.some(goal=>goal.id===matched);
  const people=new Map();
  for (const p of list(evidence.visiblePeople)) {
    if (p?.id && (p.visibleSamples===undefined || p.visibleSamples>=2)) people.set(p.id,people.get(p.id)||p.faceVisible===true);
  }
  const faces=[...people.values()].filter(Boolean).length;
  const samples=primary ? unit(primary.visibleSamples/3) : 0;
  const subject=primary ? Math.round(19+12*samples+(lookout?4:0)) : 0;
  const area=Number.isFinite(primary?.area) ? unit(primary.area/.16) : .5*samples;
  // The capture exports proximity to centre (1), not the raw NDC distance.
  const centre=Number.isFinite(primary?.centrality) ? unit(primary.centrality) : .5*samples;
  const composition=Math.round(18*area+12*centre);
  const golden=time==='sunrise'||time==='sunset', rainyNight=time==='night'&&weather==='rain';
  const atmosphere=golden||rainyNight ? 20 : (time==='twilight'?14:time==='night'?10:time==='day'?5:0)+(weather==='mist'||weather==='rain'?4:0);
  const life=Math.min(15,people.size*4+faces*4);
  const score=subject+composition+atmosphere+life;
  const stars=score>=90?5:score>=75?4:score>=50?3:score>=25?2:1;
  const hits=[time==='sunset' && lookouts.some(g=>g.id==='photo:ifs-pair'),rainyNight && Boolean(location||place),
    people.size>=2 && faces>0,lookout];
  const challengeMatched=PHOTO_CHALLENGES.filter((_,i)=>hits[i]).map(c=>c.id);
  const critique=hits[0] ? {zh:'暮色勾出了国金双塔的轮廓。',en:'Dusk outlines both IFS towers.'}
    : rainyNight ? {zh:'雨夜给街景添了几分电影感。',en:'Night rain gives the scene a cinematic mood.'}
    : faces ? {zh:'镜头里的人物给街景添了烟火气。',en:'A face brings the street scene to life.'}
    : golden ? {zh:'暖光给画面镀上了一层金色。',en:'Golden light warms the frame.'}
    : primary ? {zh:'主体清晰入镜，试试另一种光线。',en:'The subject is visible. Try it in a different light.'}
    : {zh:'找一处清晰可见的地标入镜。',en:'Bring a visible landmark into the frame.'};
  return {score,stars,breakdown:{subject,composition,atmosphere,life},
    dedupeKey:JSON.stringify([location||place||null,time,weather]),critique,challengeMatched};
}

// History consists of evaluatePhotoShot results. Unlocks are flat, persistable IDs.
export function evaluatePhotoUnlocks(history=[],currentUnlocks=[]) {
  const keys=new Set(), challenges=new Set();
  const prior=new Set(Array.isArray(currentUnlocks)||currentUnlocks instanceof Set ? currentUnlocks : Object.keys(currentUnlocks??{}));
  for (const shot of history) {
    if (shot?.dedupeKey && (shot.score>=75 || shot.stars>=4)) keys.add(shot.dedupeKey);
    for (const id of list(shot?.challengeMatched)) challenges.add(id);
  }
  const unlocks=new Set(prior);
  if (keys.size>=3) for (const id of film) unlocks.add(id);
  for (const challenge of PHOTO_CHALLENGES) {
    if (challenges.has(challenge.id)) for (const id of challenge.rewards) unlocks.add(id);
  }
  return {unlocks:[...unlocks],newlyUnlocked:[...unlocks].filter(id=>!prior.has(id)),highScoreCount:keys.size};
}
