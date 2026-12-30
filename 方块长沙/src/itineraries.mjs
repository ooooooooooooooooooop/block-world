import {SCENIC_DATA} from './scenic-data.mjs';
import {productionPlaces} from './city-experience.mjs';

export const URBAN_DISTRICTS = Object.freeze(['芙蓉区','天心区','岳麓区','开福区','雨花区','望城区']);
export const DISTRICTS = Object.freeze([...URBAN_DISTRICTS,'长沙县','浏阳市','宁乡市']);
export const UNKNOWN_DISTRICT = '归属待核';
export const LANDMARK_STAMPS = Object.freeze([
  {id:'cs-prd-04272c9c79', name:'橘子洲'},
  {id:'cs-prd-4612f9c845', name:'岳麓书院'},
  {id:'cs-prd-8fd28c3acb', name:'杜甫江阁'},
]);

const themes = [
  ['orange-isle','橘子洲全景线',11],
  ['yuelu-mountain','岳麓人文线',['academy','fengyu-garden','academy-museum','aiwan','lushan']],
  ['yanghu-wetland','湿地湖岸线',5],
  ['houhu-art-park','后湖艺术线',5],
];

// Node coordinates are copied from data/graph.json. Loaded chunks supply the
// actual walking elevation and the two existing observation anchors.
// OSM way/1165042478 representative point retained in data/pois.json.
export const sculptureView={viewTarget:{x:-4427.649,z:3216.379},pitch:.38};
// Frame the pavilion from the east plaza with a slight northward bias.
const dufuView={viewTarget:{x:-3620,z:1275.8},pitch:.50};
const cityThemes = [
  ['old-town', '老城烟火线', [
    ['cs-a-2025-0251','潮宗街',13889328422,-3132.9319604350017,48.83768310493586,-728.616882738151],
    ['cs-prd-70eee17876','太平街',4431625168,-3304.710214707644,48.642220925727614,313.24766052565286],
    ['cs-prd-94383b3f5e','贾谊故居',13918376407,-3314.1374884034035,47.74261242145722,443.77956521193977],
    ['cs-prd-713a4d0628','坡子街',1955253561,-3094.1057043209216,51.98897598511019,723.924450352371],
    ['cs-prd-738ac9ea06','都正街',1955841438,-2361.0224783878975,53.049119321668634,1116.6988322612594],
    ['cs-a-2025-0022','天心阁',13921195116,-2320.1676924861968,59.98479216377777,1438.5085139650048],
  ]],
  ['xiangjiang-night', '湘江夜景线', [
    ['osm-way-1527129546','航务局旧址',13918322097,-3370.6521322726608,45.22461436983755,402.00357356827783],
    ['cs-prd-8fd28c3acb','杜甫江阁',12097223136,-3578.444140009243,35.30777519356171,1283.013313766504,'dufu-pavilion:observation'],
    ['osm-way-547357069','湘江风光带',13915051285,-3630.343143638436,37.38416404304831,1725.8810793205396],
    ['cs-prd-04272c9c79','橘子洲',3741318546,-4376.861704537161,37.21165091043018,3216.150903134329],
  ]],
  ['yanghu-houhu-ride', '洋湖—后湖艺术骑行线', [
    ['cs-a-2025-0068','洋湖湿地',10185630760,-7950.876397860351,29.233802738650635,7816.068982235349],
    ['cs-prd-70f6972909','谢子龙影像艺术馆',14061980321,-5761.906564248092,34.37804121804294,8778.206652971921],
    ['cs-prd-c348ba0aff','李自健美术馆',14062794884,-5454.510804078471,39.15772574683675,8608.889904300448],
    ['osm-way-983563026','后湖国际艺术区',10026147393,-6049.908795683211,32.9,4247.741020984975],
  ]],
  ['xiangjiang-culture', '湘江文博路线', [
    ['cs-a-2025-0023','湖南省博物馆',11593563897,-1163.9351129396994,58.14860407277583,-1835.3192772865295],
    ['cs-prd-04272c9c79','橘子洲',3741318546,-4376.861704537161,37.21165091043018,3216.150903134329],
    ['cs-prd-4612f9c845','岳麓书院',14170551066,-6266.57929610956,64.33934808812195,1799.7479711197193],
  ]],
];

export const CITY_ITINERARIES = cityThemes.map(([id,title,rows]) => ({
  id,title,stops:rows.map(([poiId,name,nodeId,x,y,z,observationId]) => {
    const key = `${id}:${poiId}:arrival`;
    return {key,name,poiId,nodeId,observationId,role:'observation',sourceVersion:'city-itineraries-3c-v1',
      destination:{id:poiId,name,world:{x,y,z},destinationAnchorId:key,
        ...(nodeId===3741318546?sculptureView:{}),
        ...(observationId==='dufu-pavilion:observation'?dufuView:{})}};
  }),
}));

export function buildItineraries(data = SCENIC_DATA) {
  const scenicThemes = themes.flatMap(([id,title,selection]) => {
    const area = data.areas.find(a => a.id === id);
    if (!area?.poiId || !area.objectId || !data.version) return [];
    const stops = Array.isArray(selection) ? selection.map(key => area.stops.find(s => s.id === key)) : area.stops;
    const expected = Array.isArray(selection) ? selection.length : selection;
    const verified = stop => stop?.id && Number.isSafeInteger(stop.nodeId) &&
      stop.role === 'observation' && [stop.world?.x,stop.world?.y,stop.world?.z].every(Number.isFinite) &&
      area.legs.some(leg => (leg.from === stop.id || leg.to === stop.id) && leg.sourceNodeIds.includes(stop.nodeId));
    if (stops.length !== expected || !stops.every(verified) || new Set(stops.map(s => s.id)).size !== expected) return [];
    return [{id,title,stops:stops.map(stop => {
      const key = `${id}:${stop.id}:arrival`;
      return {key,name:stop.name,poiId:stop.poiId,role:stop.role,sourceVersion:data.version,
        destination:{id:area.poiId,name:stop.name,world:{...stop.world},objectId:area.objectId,
          scenicAreaId:id,destinationAnchorId:key,
          ...(key==='orange-isle:sculpture:arrival'?sculptureView:{})}};
    })}];
  });
  return [...scenicThemes,...CITY_ITINERARIES];
}

export const ITINERARIES = buildItineraries();
const byId = new Map(ITINERARIES.map(theme => [theme.id,theme]));
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const validReceipt = (receipt,stop) => receipt?.stopKey === stop.key &&
  receipt.anchorId === stop.key && receipt.role === stop.role &&
  receipt.sourceVersion === stop.sourceVersion && validDate(receipt.at);
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

export function createItineraryProgress(saved, onComplete) {
  const source = object(saved);
  const crossings = Object.fromEntries(Object.entries(object(source.crossings)).filter(([name,at]) =>
    DISTRICTS.includes(name) && validDate(at)));
  const completed = {};
  for (const [id,trip] of Object.entries(object(source.completed))) {
    const theme = byId.get(id);
    if (!theme?.stops.every(stop => validReceipt(trip?.receipts?.[stop.key],stop))) continue;
    const receipts = Object.fromEntries(theme.stops.map(({key}) => {
      const {stopKey,at,anchorId,role,sourceVersion}=trip.receipts[key];
      return [key,{stopKey,at,anchorId,role,sourceVersion}];
    }));
    const latest = Object.values(receipts).reduce((a,b)=>Date.parse(a.at)>=Date.parse(b.at)?a:b);
    completed[id] = {at:validDate(trip.at)?trip.at:latest.at,receipts};
  }
  let active = null;
  const restored = source.active, theme = byId.get(restored?.id);
  if (theme) {
    const keys = theme.stops.map(stop => stop.key);
    const order = Array.isArray(restored.order) ? [...new Set(restored.order.filter(key => keys.includes(key)))] : [];
    if (order.length === keys.length) {
      const receipts = Object.fromEntries(theme.stops.filter(stop => validReceipt(restored.receipts?.[stop.key],stop))
        .map(stop => [stop.key,structuredClone(restored.receipts[stop.key])]));
      const index = ['number','string'].includes(typeof restored.index)?Number(restored.index):0;
      active = {id:theme.id,order,index:Math.min(keys.length, Math.max(0, Math.trunc(index||0))),
        receipts,paused:true};
      if (!completed[theme.id] && Object.keys(receipts).length === keys.length) {
        const latest = Object.values(receipts).reduce((a,b)=>Date.parse(a.at)>=Date.parse(b.at)?a:b);
        completed[theme.id] = {at:latest.at,receipts:structuredClone(receipts)};
      }
    }
  }
  let revision = 0;
  let cachedReadonly = null;
  let cachedRevision = -1;
  function readonlySnapshot() {
    if (cachedRevision !== revision) {
      cachedReadonly = structuredClone({active,completed,crossings});
      cachedRevision = revision;
    }
    return cachedReadonly;
  }
  function current() {
    return byId.get(active?.id)?.stops.find(stop => stop.key === active.order[active.index]) ?? null;
  }
  function start(id) {
    if (active || !byId.has(id)) return false;
    active = {id,order:byId.get(id).stops.map(stop => stop.key),index:0,receipts:{},paused:true};
    revision++;
    return true;
  }
  function arrive(arrival, at = new Date().toISOString()) {
    const stop = current();
    if (!stop || active.paused || active.receipts[stop.key]) return false;
    const {anchorId,role,sourceVersion} = arrival ?? {};
    const receipt = {stopKey:stop.key,at,anchorId,role,sourceVersion};
    if (!validReceipt(receipt,stop)) return false;
    active.receipts[stop.key] = receipt;
    let completedTrip = false;
    if (!completed[active.id] && active.order.every(key => active.receipts[key])) {
      completed[active.id] = {at,receipts:structuredClone(active.receipts)};
      completedTrip = true;
    }
    revision++;
    if (completedTrip) onComplete?.({kind:'itinerary',id:active.id,at});
    return true;
  }
  function moveRemaining(key,delta) {
    if (!active || ![-1,1].includes(delta)) return false;
    const i = active.order.indexOf(key), j = i + delta;
    if (Math.min(i,j) <= active.index || Math.max(i,j) >= active.order.length) return false;
    [active.order[i],active.order[j]] = [active.order[j],active.order[i]];
    revision++;
    return true;
  }
  return {current,start,arrive,moveRemaining,
    go(){if (!current() || active.receipts[current().key]) return null;if(active.paused){active.paused=false;revision++;}return current();},
    pause(){if(active&&!active.paused){active.paused=true;revision++;}},
    next(){if(current()){active.index++;active.paused=true;revision++;}},
    retrySkipped(){
      if (!active || current()) return false;
      const arrived = active.order.filter(key => active.receipts[key]);
      if (arrived.length === active.order.length) return false;
      active.order = [...arrived,...active.order.filter(key => !active.receipts[key])];
      active.index = arrived.length;active.paused = true;revision++;return true;
    },
    end(){if(active!==null){active=null;revision++;}},
    cross(name,at = new Date().toISOString()){
      if (!DISTRICTS.includes(name) || crossings[name]) return false;
      crossings[name]=at;revision++;return true;
    },
    get revision(){return revision;},
    readonlySnapshot,
    snapshot:()=>structuredClone({active,completed,crossings}),
  };
}

export function createPassportLedger(records) {
  const rows = [...DISTRICTS,UNKNOWN_DISTRICT].map(name => ({
    name, open:URBAN_DISTRICTS.includes(name)||name===UNKNOWN_DISTRICT,
    total:0, pending:0, children:0,
  }));
  const byName = new Map(rows.map(row => [row.name,row]));
  const catalogue = new Map();
  for (const place of productionPlaces(records)) {
    if (!place.id || catalogue.has(place.id) || place.id.startsWith('scene:')) continue;
    const row = byName.get(place.district) ?? byName.get(UNKNOWN_DISTRICT);
    catalogue.set(place.id,{place,row});
    if (place.parentId) {row.children++;continue;}
    row.total++;
    if (![place.world?.x,place.world?.z].every(Number.isFinite)) row.pending++;
  }
  return ({discoveries={},explorationV1={}} = {}) => {
    const visited = new Map(), alongWay = [], footprint = new Set(Object.keys(explorationV1.crossings??{}));
    for (const [id,entry] of Object.entries(discoveries)) {
      if (id.startsWith('scene:')) alongWay.push(entry);
      const record = catalogue.get(id);
      if (!record) continue;
      if (record.row.name !== UNKNOWN_DISTRICT) footprint.add(record.row.name);
      if (!record.place.parentId) visited.set(record.row.name,(visited.get(record.row.name)??0)+1);
    }
    return {rows:rows.map(row => ({...row,visited:visited.get(row.name)??0,walked:footprint.has(row.name)})),
      total:rows.reduce((sum,row)=>sum+row.total,0),pending:rows.reduce((sum,row)=>sum+row.pending,0),alongWay};
  };
}
