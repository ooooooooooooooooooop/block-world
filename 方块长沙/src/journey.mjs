import {createItineraryProgress,LANDMARK_STAMPS} from './itineraries.mjs';
import {ALBUM_TIMES,ALBUM_WEATHERS} from './photo-album.mjs';
import {subjectIdentity} from './place-bindings.mjs';
import {PHOTO_LOOKOUTS} from './city-experience.mjs';
import {dedupePhotoSubjects} from './scene-subjects.mjs';
// Travel progress is shared by the HUD, journal, field guide and local save.
// Only completed world interactions and successful photo transactions enter it.
const records = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const streetFindId = /^[a-z][a-z0-9-]{0,47}$/;
const finiteDistance = (value) => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;

export function guideSubjects(data) {
  const aliases = new Map();
  const register = (alias, key) => {
    if (alias && key) aliases.set(alias, aliases.has(alias) && aliases.get(alias) !== key ? null : key);
  };
  for (const [savedKey, subject] of Object.entries(data.subjects ?? {})) {
    const key = subject?.objectId ?? subject?.key ?? savedKey;
    const typed = key.match?.(/^osm:(?:way|node|relation)\/(\d+)$/);
    if (typed) register('osm:'+typed[1], key);
  }
  for (const photo of Object.values(data.photos ?? {})) {
    for (const subject of Array.isArray(photo?.subjects) ? photo.subjects : []) {
      const key = subject.objectId ?? (subject.osmType ? subjectIdentity(subject) : null);
      if (!key) continue;
      for (const alias of subject.legacySubjectKeys ?? []) register(alias, key);
      if (subject.osmId != null) register('osm:'+subject.osmId, key);
    }
  }
  const unique = new Map();
  for (const [savedKey, subject] of Object.entries(data.subjects ?? {})) {
    if (!subject?.name) continue;
    const identity = subject.objectId ?? subject.key ?? savedKey;
    const key = aliases.get(identity) ?? identity;
    if (!unique.has(key) || identity === key) unique.set(key, {...subject,key,objectId:key});
  }
  return dedupePhotoSubjects([...unique.values()]).map(subject=>({...subject,key:subject.objectId}));
}

export function createJourney({ pois = [], saved, legacyVisited = [], distance = 0, distanceRidden = 0, onComplete } = {}) {
  const restored = records(saved);
  const exploration = createItineraryProgress(restored.explorationV1,onComplete);
  const lookoutIds = PHOTO_LOOKOUTS.map(goal=>goal.id);
  const savedStamps = Array.isArray(restored.photoStamps)?restored.photoStamps:[];
  const photoStamps = new Set(savedStamps.filter(id=>lookoutIds.includes(id)));
  let photoCollection = null;
  const validDate = value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
  if (photoStamps.size===lookoutIds.length) {
    photoCollection = {at:validDate(restored.photoCollection?.at)?restored.photoCollection.at:null};
  }
  const state = {
    schemaVersion: 2,
    trackedTarget: typeof restored.trackedTarget === 'string' ? restored.trackedTarget : null,
    discoveries: { ...records(restored.discoveries) },
    photos: { ...records(restored.photos) },
    subjects: { ...records(restored.subjects) },
    encounters: { ...records(restored.encounters) },
    quests: structuredClone(records(restored.quests)),
    npcMemory: structuredClone(records(restored.npcMemory)),
    unlocks: structuredClone(records(restored.unlocks)),
    streetFinds: Object.fromEntries(['food','catch'].map(kind=>[kind,Object.fromEntries(
      Object.entries(records(restored.streetFinds?.[kind]))
        .filter(([id,count])=>streetFindId.test(id)&&Number.isSafeInteger(count)&&count>0),
    )])),
    distance: Math.max(finiteDistance(distance), finiteDistance(restored.distance)),
    distanceRidden: Math.max(finiteDistance(distanceRidden), finiteDistance(restored.distanceRidden)),
  };
  for (const id of Array.isArray(legacyVisited)?legacyVisited:[]) {
    const poi = pois.find((p) => p.id === id);
    if (poi && !state.discoveries[id]) state.discoveries[id] = { id, name: poi.name, kind: 'place', restored: true };
  }
  let contentRevision = 0;
  let distanceRevision = 0;
  let photoStampsRevision = 0;
  let cachedPhotoStamps = [...photoStamps];
  let cachedPhotoStampsRev = 0;
  let cachedReadonly = null;
  let cachedContentRev = -1;
  let cachedDistanceRev = -1;
  let cachedExplorationRev = -1;
  let sharedDiscoveries = false;
  let sharedPhotos = false;
  let sharedSubjects = false;
  let sharedEncounters = false;
  let sharedStreetFinds = false;
  function getPhotoStampsArray() {
    if (cachedPhotoStampsRev !== photoStampsRevision) {
      cachedPhotoStamps = [...photoStamps];
      cachedPhotoStampsRev = photoStampsRevision;
    }
    return cachedPhotoStamps;
  }
  function readonlySnapshot() {
    const expRev = exploration.revision;
    if (
      cachedReadonly &&
      cachedContentRev === contentRevision &&
      cachedDistanceRev === distanceRevision &&
      cachedExplorationRev === expRev
    ) {
      return cachedReadonly;
    }
    if (
      cachedReadonly &&
      cachedContentRev === contentRevision &&
      cachedExplorationRev === expRev
    ) {
      cachedReadonly = {
        ...cachedReadonly,
        distance: state.distance,
        distanceRidden: state.distanceRidden,
      };
      cachedDistanceRev = distanceRevision;
      return cachedReadonly;
    }
    sharedDiscoveries = true;
    sharedPhotos = true;
    sharedSubjects = true;
    sharedEncounters = true;
    sharedStreetFinds = true;
    cachedReadonly = {
      ...state,
      photoStamps: getPhotoStampsArray(),
      photoCollection,
      explorationV1: exploration.readonlySnapshot(),
    };
    cachedContentRev = contentRevision;
    cachedDistanceRev = distanceRevision;
    cachedExplorationRev = expRev;
    return cachedReadonly;
  }
  function discover(poi, at = new Date().toISOString(), arrival = null) {
    if (!poi?.id || state.discoveries[poi.id]) return false;
    if (sharedDiscoveries) {
      state.discoveries = { ...state.discoveries };
      sharedDiscoveries = false;
    }
    state.discoveries[poi.id] = { id: poi.id, name: poi.name, kind: 'place', at, ...(arrival?{arrival:structuredClone(arrival)}:{}) };
    contentRevision++;
    return true;
  }
  function savedPhoto(meta) {
    if (!meta?.id) return false;
    const previous = state.photos[meta.id];
    const time = Object.hasOwn(ALBUM_TIMES,meta.time) ? meta.time : null;
    const weather = Object.hasOwn(ALBUM_WEATHERS,meta.weather) ? meta.weather : null;
    if (previous) {
      const hydration = {};
      if (time && !Object.hasOwn(ALBUM_TIMES,previous.time)) hydration.time=time;
      if (weather && !Object.hasOwn(ALBUM_WEATHERS,previous.weather)) hydration.weather=weather;
      if (meta.manualTimeOrWeatherSwitch === true && !previous.manualTimeOrWeatherSwitch) hydration.manualTimeOrWeatherSwitch=true;
      if (!Object.keys(hydration).length) return false;
      if (sharedPhotos) {
        state.photos = { ...state.photos };
        sharedPhotos = false;
      }
      state.photos[meta.id] = {...previous,...hydration};
      contentRevision++;
      return true;
    }
    // A location caption never unlocks a building. Retain the ray-tested result.
    const capturedAt = meta.createdAt || new Date().toISOString();
    const subjects = Array.isArray(meta.visibleSubjects) ? meta.visibleSubjects.filter((s) => (s.objectId||s.osmId) && s.name && s.visibleSamples > 0) : [];
    const subjectKeys = subjects.map(subjectIdentity);
    const timeOfDay = Number.isFinite(meta.timeOfDay?.hour) ? {hour:meta.timeOfDay.hour} : null;
    if (sharedPhotos) {
      state.photos = { ...state.photos };
      sharedPhotos = false;
    }
    state.photos[meta.id] = { id: meta.id, place: meta.place || '长沙街头', at: capturedAt,placeBinding:structuredClone(meta.placeBinding??null),...(time?{time}:{}),...(timeOfDay?{timeOfDay}:{}),...(weather?{weather}:{}),
      ...(meta.manualTimeOrWeatherSwitch === true ? {manualTimeOrWeatherSwitch:true} : {}),
      subjects:structuredClone(subjects),subjectKeys, people: (meta.visiblePeople || []).filter(p => p.id && p.visibleSamples >= 2).map(p => ({id:p.id,name:p.name})) };
    for (let i = 0; i < subjects.length; i++) {
      const subject = subjects[i];
      const key=subjectKeys[i];
      for(const alias of subject.legacySubjectKeys??[]){
        if(alias!==key&&state.subjects[alias]){
          if (sharedSubjects) { state.subjects = { ...state.subjects }; sharedSubjects = false; }
          state.subjects[key]??={...state.subjects[alias],key,objectId:key};
          delete state.subjects[alias];
        }
      }
      if (!state.subjects[key]) {
        if (sharedSubjects) { state.subjects = { ...state.subjects }; sharedSubjects = false; }
        state.subjects[key] = {key,objectId:subject.objectId??null,name:subject.name,poiIds:structuredClone(subject.poiIds??[]),sourceRefs:structuredClone(subject.sourceRefs??[]),firstPhotoId:meta.id,at:capturedAt,method:'visible-ray-samples'};
      }
    }
    contentRevision++;
    return true;
  }
  function talk(result, at = new Date().toISOString()) {
    if (!result?.found || !result.npcId || state.encounters[result.npcId]) return false;
    if (sharedEncounters) {
      state.encounters = { ...state.encounters };
      sharedEncounters = false;
    }
    state.encounters[result.npcId] = {
      id: result.npcId,
      name: result.name,
      place: result.place || '长沙街头',
      message: result.message || '',
      at,
      ...(result.role ? { role: result.role } : {}),
      ...(result.roleKey ? { roleKey: result.roleKey } : {}),
      ...(Number.isFinite(result.npcSeed) ? { npcSeed: result.npcSeed } : {}),
      ...(result.portraitPath ? { portraitPath: result.portraitPath } : {}),
      ...(result.greetingAudioPath ? { greetingAudioPath: result.greetingAudioPath } : {}),
    };
    contentRevision++;
    return true;
  }
  function observeDistance(walked, ridden) {
    const nextDistance = Math.max(state.distance, finiteDistance(walked));
    const nextRidden = Math.max(state.distanceRidden, finiteDistance(ridden));
    if (nextDistance !== state.distance || nextRidden !== state.distanceRidden) {
      state.distance = nextDistance;
      state.distanceRidden = nextRidden;
      distanceRevision++;
    }
  }
  function goals() {
    const photoCount = Object.keys(state.photos).length, chatCount = Object.keys(state.encounters).length;
    return [
      { id: 'first-photo', title: '留下第一张长沙', detail: '用相机取景，把照片存入相册。', done: photoCount > 0, progress: Math.min(1, photoCount), target: 1, stamp: '城市初见' },
      { id: 'first-chat', title: '听听街角的长沙', detail: '靠近一位路人，按 E 打个招呼。', done: chatCount > 0, progress: Math.min(1, chatCount), target: 1, stamp: '街角相遇' },
      { id: 'first-walk', title: '沿街走一段', detail: '沿着街道走过 100 米。', done: state.distance >= 100, progress: Math.min(100, Math.floor(state.distance)), target: 100, stamp: '步履长沙' },
    ];
  }
  function recordPhotoStamps(receipts,{restoring=false,at=new Date().toISOString()}={}) {
    let changed = false;
    for (const receipt of Array.isArray(receipts)?receipts:[]) {
      if (lookoutIds.includes(receipt?.id) && !photoStamps.has(receipt.id)) {
        photoStamps.add(receipt.id);
        changed = true;
      }
    }
    let completedCollection = false;
    if (!photoCollection && photoStamps.size===lookoutIds.length) {
      photoCollection = {at:!restoring&&validDate(at)?at:null};
      changed = true;
      completedCollection = !restoring;
    }
    if (changed) {
      photoStampsRevision++;
      contentRevision++;
    }
    if (completedCollection) onComplete?.({kind:'photo',...photoCollection});
  }
  function milestones(ledger, distanceRidden=state.distanceRidden) {
    const photos = Object.values(state.photos), progress = exploration.readonlySnapshot();
    const goal = (id,title,detail,count,target=1) => ({
      id,title,detail,done:count>=target,progress:Math.min(target,count),target,
    });
    return [...goals(),
      goal('first-ride','首骑 1 公里','累计骑行 1000 米。',Math.floor(finiteDistance(distanceRidden)),1000),
      goal('district-footprints','三个区县留下足迹','在三个不同区县步行或留下到访记录。',ledger.rows.filter(row=>row.walked).length,3),
      goal('landmark-stamps','三枚指定地标朱印',LANDMARK_STAMPS.map(stamp=>stamp.name).join('、'),
        LANDMARK_STAMPS.filter(stamp=>Object.hasOwn(state.discoveries,stamp.id)).length,3),
      goal('night-photo','保存夜景照','将夜晚拍摄的照片保存到相册。',photos.filter(photo=>photo.time==='night').length),
      goal('rain-photo','保存雨景照','将雨中拍摄的照片保存到相册。',photos.filter(photo=>photo.weather==='rain').length),
      goal('themed-itinerary','完成一条主题路线','在同一次游览中到达路线的每一站。',Object.keys(progress.completed).length),
    ];
  }
  return { discover, savedPhoto, recordPhotoStamps, talk, observeDistance, goals, milestones, exploration,
    recordStreetFind(kind,id){
      if(!Object.hasOwn(state.streetFinds,kind)||typeof id!=='string'||!streetFindId.test(id))return false;
      const finds=state.streetFinds[kind];
      const count=Object.hasOwn(finds,id)?finds[id]:0;
      if(count===Number.MAX_SAFE_INTEGER)return false;
      if (sharedStreetFinds) {
        state.streetFinds = { food: { ...state.streetFinds.food }, catch: { ...state.streetFinds.catch } };
        sharedStreetFinds = false;
      }
      state.streetFinds[kind][id]=count+1;
      contentRevision++;
      return true;
    },
    getSavedPhotoIds: () => Object.keys(state.photos),
    getSavedPhoto: id => Object.hasOwn(state.photos,id) ? structuredClone(state.photos[id]) : null,
    getQuest: id => structuredClone(Object.hasOwn(state.quests,id)?records(state.quests[id]):{}),
    getNpcMemory: id => structuredClone(Object.hasOwn(state.npcMemory,id)?records(state.npcMemory[id]):{}),
    getUnlock: id => Object.hasOwn(state.unlocks,id) ? structuredClone(state.unlocks[id]) : null,
    mergeQuest(id, patch) {
      const previous=Object.hasOwn(state.quests,id)?records(state.quests[id]):{};
      state.quests={...state.quests,[id]:{...previous,...structuredClone(records(patch))}};
      contentRevision++;
    },
    mergeNpcMemory(id, patch) {
      const previous=Object.hasOwn(state.npcMemory,id)?records(state.npcMemory[id]):{};
      state.npcMemory={...state.npcMemory,[id]:{...previous,...structuredClone(records(patch))}};
      contentRevision++;
    },
    grantUnlock(id, value=true) {
      if(Object.hasOwn(state.unlocks,id))return false;
      state.unlocks={...state.unlocks,[id]:structuredClone(value)};
      contentRevision++;
      return true;
    },
    track(id) {
      const next = typeof id === 'string' ? id : null;
      if (state.trackedTarget !== next) {
        state.trackedTarget = next;
        contentRevision++;
      }
    },
    get revision() { return contentRevision + distanceRevision + exploration.revision; },
    get contentRevision() { return contentRevision + exploration.revision; },
    get distanceRevision() { return distanceRevision; },
    readonlySnapshot,
    peek: readonlySnapshot,
    snapshot: () => structuredClone({...state,photoStamps:getPhotoStampsArray(),photoCollection,explorationV1:exploration.readonlySnapshot()}),
  };
}
