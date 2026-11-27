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

export function buildItineraries(data = SCENIC_DATA) {
  return themes.flatMap(([id,title,selection]) => {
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
          scenicAreaId:id,destinationAnchorId:key}};
    })}];
  });
}

export const ITINERARIES = buildItineraries();
const byId = new Map(ITINERARIES.map(theme => [theme.id,theme]));
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const validReceipt = (receipt,stop) => receipt?.stopKey === stop.key &&
  receipt.anchorId === stop.key && receipt.role === stop.role &&
  receipt.sourceVersion === stop.sourceVersion && Number.isFinite(Date.parse(receipt.at));

export function createItineraryProgress(saved) {
  const source = object(saved);
  const crossings = Object.fromEntries(Object.entries(object(source.crossings)).filter(([name,at]) =>
    DISTRICTS.includes(name) && Number.isFinite(Date.parse(at))));
  const completed = {};
  for (const [id,trip] of Object.entries(object(source.completed))) {
    const theme = byId.get(id);
    if (theme?.stops.every(stop => validReceipt(trip?.receipts?.[stop.key],stop))) completed[id] = structuredClone(trip);
  }
  let active = null;
  const restored = source.active, theme = byId.get(restored?.id);
  if (theme) {
    const keys = theme.stops.map(stop => stop.key);
    const order = Array.isArray(restored.order) ? [...new Set(restored.order.filter(key => keys.includes(key)))] : [];
    if (order.length === keys.length) {
      const receipts = Object.fromEntries(theme.stops.filter(stop => validReceipt(restored.receipts?.[stop.key],stop))
        .map(stop => [stop.key,structuredClone(restored.receipts[stop.key])]));
      active = {id:theme.id,order,index:Math.min(keys.length, Math.max(0, Math.trunc(Number(restored.index)||0))),
        receipts,paused:true};
    }
  }
  function current() {
    return byId.get(active?.id)?.stops.find(stop => stop.key === active.order[active.index]) ?? null;
  }
  function start(id) {
    if (active || !byId.has(id)) return false;
    active = {id,order:byId.get(id).stops.map(stop => stop.key),index:0,receipts:{},paused:true};
    return true;
  }
  function arrive(arrival, at = new Date().toISOString()) {
    const stop = current();
    if (!stop || active.paused || active.receipts[stop.key]) return false;
    const {anchorId,role,sourceVersion} = arrival ?? {};
    const receipt = {stopKey:stop.key,at,anchorId,role,sourceVersion};
    if (!validReceipt(receipt,stop)) return false;
    active.receipts[stop.key] = receipt;
    if (active.order.every(key => active.receipts[key])) completed[active.id] = {at,receipts:structuredClone(active.receipts)};
    return true;
  }
  function moveRemaining(key,delta) {
    if (!active || ![-1,1].includes(delta)) return false;
    const i = active.order.indexOf(key), j = i + delta;
    if (Math.min(i,j) <= active.index || Math.max(i,j) >= active.order.length) return false;
    [active.order[i],active.order[j]] = [active.order[j],active.order[i]];
    return true;
  }
  return {current,start,arrive,moveRemaining,
    go(){if (!current() || active.receipts[current().key]) return null;active.paused=false;return current();},
    pause(){if(active)active.paused=true;},
    next(){if(current()){active.index++;active.paused=true;}},
    retrySkipped(){
      if (!active || current()) return false;
      const arrived = active.order.filter(key => active.receipts[key]);
      if (arrived.length === active.order.length) return false;
      active.order = [...arrived,...active.order.filter(key => !active.receipts[key])];
      active.index = arrived.length;active.paused = true;return true;
    },
    end(){active=null;},
    cross(name,at = new Date().toISOString()){
      if (!DISTRICTS.includes(name) || crossings[name]) return false;
      crossings[name]=at;return true;
    },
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
