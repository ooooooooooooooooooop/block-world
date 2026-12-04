import { WUYI } from './wuyi-data.mjs';
import {SCENIC_COMPOUNDS} from './scenic-compounds-data.mjs';
import {poiObjectId,connectionEntranceAnchors} from './place-bindings.mjs';
export const playerDistrict = name => !name || /待核/.test(name) ? '其他地点' : name;
export const hasMapPosition = place => Number.isFinite(place?.world?.x) && Number.isFinite(place?.world?.z);
export function canQuickTravel(place, destination) {
  return hasMapPosition(place) && destination?.public === true &&
    ['entrance','observation'].includes(destination.role);
}
const center = id => {
  const points = WUYI.features[id].polygon.slice(0,-1);
  return { x: points.reduce((sum,p)=>sum+p[0],0)/points.length,
    z: points.reduce((sum,p)=>sum+p[1],0)/points.length };
};
const towerA=center('527545453'), towerB=center('527545451');
const [gateX,gateZ]=SCENIC_COMPOUNDS.sites.find(site=>site.id==='taiping-historic-street').claims.gate.frame.centre;
export const PHOTO_LOOKOUTS = Object.freeze([
  { id:'photo:heiwado', title:'平和堂街角', short:'平和堂', type:'photo',
    world:center('52072595'),pointRole:'representative',objectIds:['osm:way/52072595'],observationWorld:{x:-2868,z:120},observationSource:'artifacts/commercial-envelope-r108/plan.json; actual supported wide-street render A-heiwado-wide',subjects:['osm:52072595'],
    detail:'寻找能看清平和堂外观的机位，取景后把照片存入相册。',
    stamp:'街角留影', source:'OSM way 52072595 / wuyi-data.mjs' },
  { id:'photo:ifs-pair', title:'国金双塔同框', short:'国金双塔', type:'photo',
    world:{x:(towerA.x+towerB.x)/2,z:(towerA.z+towerB.z)/2},
    pointRole:'representative',objectIds:['osm:way/527545453','osm:way/527545451'],subjects:['osm:527545453','osm:527545451'],
    detail:'找开阔视野，用风景模式抬头取景，让双塔出现在同一张已保存照片中。',
    stamp:'城市天际线', source:'OSM ways 527545453 / 527545451 / wuyi-data.mjs' },
  { id:'photo:taiping-north-gate', title:'老街牌坊', short:'太平街北口牌坊', type:'photo',
    world:{x:gateX,z:gateZ},pointRole:'representative',observationWorld:null,objectIds:['osm:way/1382705166'],
    detail:'在太平街北口取景，让牌坊出现在照片中，再把照片存入相册。',
    stamp:'老街留影', source:'OSM way 1382705166 / scenic-compounds-data.mjs' },
  { id:'photo:xie-zilong-museum', title:'谢子龙影像艺术馆', short:'谢子龙影像艺术馆', type:'photo',
    world:{x:-5724.337,z:8748.462},pointRole:'representative',observationWorld:null,objectIds:['osm:way/1272447370'],
    detail:'找能看清清水混凝土外墙的位置取景，再把照片存入相册。',
    stamp:'影像馆留影', source:'OSM way 1272447370 / pois.json' },
  { id:'photo:li-zijian-museum', title:'李自健美术馆', short:'李自健美术馆', type:'photo',
    world:{x:-5496.015,z:8616.006},pointRole:'representative',observationWorld:null,objectIds:['osm:way/1272447369'],
    detail:'找能看清美术馆圆形玻璃外廊的位置取景，再把照片存入相册。',
    stamp:'美术馆留影', source:'OSM way 1272447369 / pois.json' },
]);
export function bearingTo(from, to) {
  const dx=to.x-from.x, dz=to.z-from.z;
  const yaw=Math.atan2(dx,-dz), index=((Math.round(yaw/(Math.PI/4))%8)+8)%8;
  return {yaw,distance:Math.hypot(dx,dz),label:['北','东北','东','东南','南','西南','西','西北'][index]};
}
export function completedLookout(goal, saved) {
  if (goal.type==='visit') return Boolean(saved.discoveries?.[goal.poiId]);
  if (saved.photoStamps?.includes(goal.id)) return true;
  return Object.values(saved.photos||{}).some(photo =>
    (goal.objectIds??goal.subjects).every((key,index) => (photo.subjectKeys||[]).includes(key)||(goal.subjects?.[index]&&(photo.subjectKeys||[]).includes(goal.subjects[index]))));
}
export function createCityExperience(pois=[],narratives=null) {
  let narrativeById=narratives?.byId??narratives;
  const located=p=>p.id&&Number.isFinite(p.world?.x)&&Number.isFinite(p.world?.z);
  const visitGoal=p=>{const poiId=p.visitPoiId??p.id,n=narrativeById?.[poiId];return {id:'visit:'+poiId,poiId,objectId:poiObjectId(p),pointRole:p.pointRole??'representative',title:'走近'+p.name,short:p.name,type:'visit',world:p.world,
      district:p.district,detail:n?.detail??'沿可通行的道路走近并停留，留下到访记录；入口以现场通行条件为准。',stamp:n?.stamp??p.name+'足迹',stampNote:n?.stampNote??'',hasNarrative:Boolean(n?.detail)};};
  const visits=pois.filter(located).map(visitGoal);
  const all=[...PHOTO_LOOKOUTS.map(g=>({...g,representativeWorld:g.world,world:g.observationWorld??g.world,pointRole:g.observationWorld?'observation':g.pointRole})),...visits];
  const byId = new Map(all.map(g=>[g.id,g]));
  function registerPlace(place){
    if(!located(place))return null;
    const goal=visitGoal(place);
    if(!byId.has(goal.id)){byId.set(goal.id,goal);all.push(goal);}
    byId.set('visit:'+place.id,byId.get(goal.id));
    return byId.get(goal.id);
  }
  for(const p of pois.filter(p=>p.visitPoiId))registerPlace(p);
  const resolved=(goal,state)=>{const target=goal.type==='visit'?state?.visitTargets?.[goal.poiId]:null;if(!target)return goal;const accessHint=target.pointRole==='entrance'?'沿开放步道至入口停留':'至公共观景点停留';return goal.hasNarrative?{...goal,...target,accessHint,detail:`${goal.detail}（${accessHint}）`}:{...goal,...target,detail:target.pointRole==='entrance'?'沿开放步道到达入口，停留片刻留下足迹。':'走到公共观景点，停留片刻留下足迹。'};};
  return {
    setNarratives(value){
      narrativeById=value?.byId??value;
      for(const goal of all){
        if(goal.type!=='visit')continue;
        const narrative=narrativeById?.[goal.poiId];
        if(narrative?.detail){goal.detail=narrative.detail;goal.hasNarrative=true;}
        if(narrative?.stamp)goal.stamp=narrative.stamp;
        if(narrative?.stampNote)goal.stampNote=narrative.stampNote;
      }
    },
    registerPlace,
    get:id=>byId.get(id)||null,
    nearby(state,saved) {
      const annotated=all.map(g=>{const goal=resolved(g,state);return {...goal,...bearingTo(state,goal.world),done:completedLookout(goal,saved)};});
      const photos=annotated.filter(g=>g.type==='photo'&&g.distance<1800).sort((a,b)=>a.distance-b.distance);
      const places=annotated.filter(g=>g.type==='visit'&&(state.visitTargets?.[g.poiId]||state.arrivals?.some(a=>a.poiId===g.poiId))&&g.distance<5000).sort((a,b)=>a.distance-b.distance).slice(0,4);
      return [...photos,...places];
    },
    tracked(saved,state=null) { let original=byId.get(saved.trackedTarget);
      if(!original&&saved.trackedTarget?.startsWith('visit:')){
        const key=saved.trackedTarget.slice(6);
        for(const [poiId,target] of Object.entries(state?.visitTargets??{})){
          if(target.name&&(poiId===key||'scene:'+target.objectId===key)){
            original=registerPlace({...target,id:'scene:'+target.objectId,visitPoiId:poiId});break;
          }
        }
      }
      const goal=original?resolved(original,state):null;return goal?{...goal,done:completedLookout(goal,saved)}:null; },
  };
}

// Keep incomplete source records visible, while putting usable destinations first.
export function productionPlaces(records) {
  return records.filter(p=>!p.productionScope||['included-urban','included-components'].includes(p.productionScope.status));
}

// The factual attraction catalogue and a loaded public scene are different
// sources. Expose assembled named objects with real public entrances through
// the existing map/route UI, deduplicating typed identity rather than names.
export function registeredPlacesForMap(records,bindings=[],connections=[]){
 const out=[...records],ids=new Set(records.map(p=>p.id)),objects=new Set(records.map(poiObjectId));
 for(const b of bindings){if(!b.renderedRoots||!b.name||objects.has(b.objectId)||b.poiIds?.some(id=>ids.has(id)))continue;const entrance=[...(b.anchors??[]),...connectionEntranceAnchors(b.objectId,connections)].find(a=>a.role==='entrance'&&a.public),representative=b.representatives?.find(p=>p.role==='representative'&&Number.isFinite(p.world?.x)&&Number.isFinite(p.world?.z));if(!entrance)continue;const world=representative?.world??entrance.world;if(!Number.isFinite(world?.x)||!Number.isFinite(world?.z))continue;
  const typed=b.objectId.match(/^osm:(node|way|relation)\/(\d+)$/),source=b.sources?.find(s=>/^https?:/.test(s.url??''))??{url:typed?'https://www.openstreetmap.org/'+typed[1]+'/'+typed[2]:null};out.push({id:'scene:'+b.objectId,visitPoiId:b.poiIds?.[0]??'scene:'+b.objectId,objectId:b.objectId,name:b.name,category:'城市地标',district:'长沙城区',world:{...world},pointRole:representative?'representative':'entrance',position:{...(typed?{osmType:typed[1],osmId:typed[2]}:{}),source:source.url,coordinateMethod:representative?'registered-source-representative':'registered-public-entrance'},sceneSource:{...source,kind:'loaded-public-scene'},sourceIds:[]});objects.add(b.objectId);
 }return out;
}

export function filterPlacesForVisit(records,query='',district='',origin=null,localizedAliases=()=>[]) {
  const text=query.trim().toLowerCase();
  return orderPlacesForVisit(productionPlaces(records).filter(p=>(!district||p.district===district||p.districts?.includes(district))&&
    (!text||[p.name,...(p.aliases??[]),...localizedAliases(p)].some(name=>name.toLowerCase().includes(text)))),text,origin);
}

export function placeComponents(place,records) {
  const ids=new Set([...(place.childIds??[]),...(place.relatedPoiIds??[])]);
  return records.filter(p=>p.id!==place.id&&ids.has(p.id));
}

export function orderPlacesForVisit(records,query='',origin=null) {
  const located=p=>Number.isFinite(p.world?.x)&&Number.isFinite(p.world?.z);
  const exact=p=>Boolean(query.trim())&&p.name.toLowerCase()===query.trim().toLowerCase();
  const distance=p=>located(p)&&origin?Math.hypot(p.world.x-origin.x,p.world.z-origin.z):Infinity;
  return [...records].sort((a,b)=>Number(located(b))-Number(located(a))||Number(exact(b))-Number(exact(a))||(distance(a)-distance(b)||0));
}
