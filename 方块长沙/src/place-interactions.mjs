import {bearingTo,productionPlaces} from './city-experience.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import {COURT_TRANSIT} from './wuyi-transit.mjs';

const courtRooms=new Map(COURT_TRANSIT.rooms.map(room=>[room.id,room]));
export const WUYI_TRANSIT_EXITS=Object.freeze({
  '6C':'下沉庭院',
  '6D':'商业 G2',
});

export const PUBLIC_FACILITY_KINDS=Object.freeze({
  'bus-shelter':Object.freeze({
    kind:'bus-shelter',
    action:'check-bus-lines',
    defaultName:'公交候车亭',
    prompt:'查看公交线路与到站信息',
    freeToUse:true,
    requiresPhoto:false,
  }),
  'recycling-bin':Object.freeze({
    kind:'recycling-bin',
    action:'sort-trash',
    defaultName:'分类垃圾箱',
    prompt:'分类投放垃圾（可回收/厨余/有害/其他）',
    freeToUse:true,
    requiresPhoto:false,
  }),
  'campus-court':Object.freeze({
    kind:'campus-court',
    action:'campus-workout',
    defaultName:'校园操场球场/跑道',
    prompt:'随时免费开练：投篮挑战 / 400m 跑圈',
    freeToUse:true,
    requiresPhoto:false,
  }),
  'hospital-pharmacy':Object.freeze({
    kind:'hospital-pharmacy',
    action:'hospital-supply',
    defaultName:'医院便民药房',
    prompt:'1:1 便民补给 / 免费量血压与轮椅体验',
    freeToUse:true,
    requiresPhoto:false,
  }),
  'hospital-aed':Object.freeze({
    kind:'hospital-aed',
    action:'inspect-aed',
    defaultName:'AED 自动体外除颤仪',
    prompt:'查看 AED 急救位置与操作指引',
    freeToUse:true,
    requiresPhoto:false,
  }),
});

const DEFAULT_TRASH_CATEGORIES=Object.freeze(['可回收物','厨余垃圾','有害垃圾','其他垃圾']);
const DEFAULT_AED_STEPS=Object.freeze([
  '确认现场安全并轻拍双肩确认意识与呼吸',
  '立即拨打 120 并请旁人取来 AED',
  '打开电源按语音提示贴放电极片',
  '听从语音分析心律，需要除颤时确保无人接触后按键',
]);

function isFinitePoint(point) {
  return Boolean(point&&typeof point==='object'&&Number.isFinite(point.x)&&Number.isFinite(point.z));
}

function facilityAnchorsOf(facility) {
  if (Array.isArray(facility.anchors)&&facility.anchors.length) {
    return facility.anchors.filter(isFinitePoint).map(anchor=>Object.freeze({
      x:anchor.x,
      y:Number.isFinite(anchor.y)?anchor.y:0,
      z:anchor.z,
      ...(anchor.id!==undefined?{id:anchor.id}:{}),
    }));
  }
  if (isFinitePoint(facility)) {
    return [Object.freeze({
      x:facility.x,
      y:Number.isFinite(facility.y)?facility.y:0,
      z:facility.z,
      id:`${facility.id}:center`,
    })];
  }
  return [];
}

function buildFacilityPayload(facility, spec) {
  const name=typeof facility.name==='string'&&facility.name.trim()?facility.name.trim():spec.defaultName;
  switch (spec.kind) {
    case 'bus-shelter': {
      const lines=Array.isArray(facility.lines)
        ? facility.lines.filter(line=>typeof line==='string'&&line.trim()).map(line=>line.trim())
        : ['旅1路','立珊专线','202路'];
      return Object.freeze({
        stationName:name,
        lines:Object.freeze(lines),
        nextArrivalMinutes:Number.isFinite(facility.nextArrivalMinutes)&&facility.nextArrivalMinutes>=0
          ? Math.round(facility.nextArrivalMinutes)
          : null,
      });
    }
    case 'recycling-bin': {
      const categories=Array.isArray(facility.categories)&&facility.categories.length
        ? facility.categories.filter(c=>typeof c==='string'&&c.trim())
        : DEFAULT_TRASH_CATEGORIES;
      return Object.freeze({
        categories:Object.freeze([...categories]),
        civicNote:'分类投放举手之劳，保持街区清爽整洁',
      });
    }
    case 'campus-court': {
      const modes=Array.isArray(facility.modes)&&facility.modes.length
        ? facility.modes.filter(m=>typeof m==='string'&&m.trim())
        : ['basketball-shootout','track-400m'];
      return Object.freeze({
        modes:Object.freeze([...modes]),
        freeToPlay:true,
        requiresUnlock:false,
      });
    }
    case 'hospital-pharmacy': {
      const services=Array.isArray(facility.services)&&facility.services.length
        ? facility.services.filter(s=>typeof s==='string'&&s.trim())
        : ['便民常备补给','免费自助量血压','免费轮椅体验'];
      return Object.freeze({
        services:Object.freeze([...services]),
        pricingRule:'1:1 现实长沙物价',
      });
    }
    case 'hospital-aed': {
      return Object.freeze({
        aedStatus:typeof facility.aedStatus==='string'&&facility.aedStatus.trim()?facility.aedStatus.trim():'ready',
        steps:DEFAULT_AED_STEPS,
      });
    }
    default:
      return Object.freeze({});
  }
}

export function resolvePublicFacilityInteractions(from, facilities, options={}) {
  if (!isFinitePoint(from)||!Array.isArray(facilities)) return Object.freeze([]);
  const safeOptions=options&&typeof options==='object'?options:{};
  const fromY=Number.isFinite(from.y)?from.y:0;
  const defaultRadius=Number.isFinite(safeOptions.radius)&&safeOptions.radius>0?safeOptions.radius:4;
  const maxLevelDifference=Number.isFinite(safeOptions.maxLevelDifference)&&safeOptions.maxLevelDifference>=0
    ? safeOptions.maxLevelDifference
    : 1.2;
  const canReach=typeof safeOptions.canReach==='function'?safeOptions.canReach:()=>true;
  const limit=Number.isInteger(safeOptions.limit)&&safeOptions.limit>=0?safeOptions.limit:Infinity;
  const kindFilter=Array.isArray(safeOptions.kinds)
    ? new Set(safeOptions.kinds.filter(kind=>typeof kind==='string'))
    : null;

  const candidates=[];
  for (const facility of facilities) {
    if (!facility||typeof facility!=='object') continue;
    const spec=typeof facility.kind==='string'&&Object.hasOwn(PUBLIC_FACILITY_KINDS,facility.kind)
      ? PUBLIC_FACILITY_KINDS[facility.kind]
      : null;
    if (!spec) continue;
    if (kindFilter&&!kindFilter.has(spec.kind)) continue;
    const id=typeof facility.id==='string'&&facility.id.trim()?facility.id.trim():null;
    if (!id) continue;
    const facilityRadius=Number.isFinite(facility.radius)&&facility.radius>0?facility.radius:defaultRadius;
    const anchors=facilityAnchorsOf(facility);
    let bestAnchor=null;
    let bestDistance=Infinity;
    for (const anchor of anchors) {
      const dy=anchor.y-fromY;
      if (Math.abs(dy)>maxLevelDifference) continue;
      const horizontal=Math.hypot(anchor.x-from.x,anchor.z-from.z);
      const distance=Math.hypot(horizontal,dy);
      if (distance>facilityRadius) continue;
      if (!canReach(from,anchor,facility)) continue;
      if (distance<bestDistance) {
        bestDistance=distance;
        bestAnchor=anchor;
      }
    }
    if (!bestAnchor) continue;
    const name=typeof facility.name==='string'&&facility.name.trim()?facility.name.trim():spec.defaultName;
    candidates.push(Object.freeze({
      id,
      kind:spec.kind,
      name,
      action:spec.action,
      prompt:typeof facility.prompt==='string'&&facility.prompt.trim()?facility.prompt.trim():spec.prompt,
      anchor:bestAnchor,
      distance:Number(bestDistance.toFixed(3)),
      freeToUse:spec.freeToUse,
      requiresUnlock:false,
      requiresPhoto:false,
      payload:buildFacilityPayload(facility,spec),
    }));
  }

  candidates.sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id));
  return Object.freeze(Number.isFinite(limit)?candidates.slice(0,limit):candidates);
}

export function findPublicFacilityInteraction(from, facilities, options={}) {
  const matches=resolvePublicFacilityInteractions(from,facilities,{...(options&&typeof options==='object'?options:{}),limit:1});
  return matches[0]??null;
}

export function wuyiTransitRoomForPath(record) {
  const room=courtRooms.get(record.spaceId);
  const id=room?.portalId?`wuyi-${room.portalId}-reconstructed-foyer`:COURT_TRANSIT.id;
  return room&&record.id===id?room:null;
}

function transitAnchors(from,points,standingAt) {
  const anchors=[...points];
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z;
    const t=Math.max(0,Math.min(1,((from.x-a.x)*dx+(from.z-a.z)*dz)/(dx*dx+dz*dz||1)));
    anchors.push({x:a.x+t*dx,y:a.y+t*(b.y-a.y),z:a.z+t*dz});
  }
  return anchors.filter(p=>Math.abs(p.y-from.y)<=.9&&Math.hypot(p.x-from.x,p.z-from.z)<=3)
    .flatMap(p=>{
      const support=standingAt(p);
      return support&&Math.abs(support.y-p.y)<=.2?[{...p,y:support.y}]:[];
    });
}

export function createSeatOccupancy() {
  const seatToRecord=new Map();
  const actorToSeat=new Map();

  function sit(seatId,actorId,{chunkKey=null,spotId=null}={}) {
    if(typeof seatId!=='string'||!seatId||typeof actorId!=='string'||!actorId){
      return {ok:false,reason:'invalid-args'};
    }
    const existing=seatToRecord.get(seatId);
    if(existing&&existing.actorId!==actorId){
      return {ok:false,reason:'occupied',occupiedBy:existing.actorId};
    }
    if(existing&&existing.actorId===actorId){
      return {ok:true,seatId,actorId,alreadySeated:true};
    }
    const previousSeat=actorToSeat.get(actorId);
    if(previousSeat)seatToRecord.delete(previousSeat);
    const record=Object.freeze({seatId,actorId,chunkKey,spotId});
    seatToRecord.set(seatId,record);
    actorToSeat.set(actorId,seatId);
    return {ok:true,seatId,actorId,previousSeatId:previousSeat??null};
  }

  function standUp(actorId) {
    if(typeof actorId!=='string'||!actorId)return {ok:false,reason:'invalid-args'};
    const seatId=actorToSeat.get(actorId);
    if(!seatId)return {ok:false,reason:'not-seated'};
    actorToSeat.delete(actorId);
    seatToRecord.delete(seatId);
    return {ok:true,seatId,actorId};
  }

  function isOccupied(seatId,viewerActorId=null) {
    const record=seatToRecord.get(seatId);
    return Boolean(record&&record.actorId!==viewerActorId);
  }

  function releaseChunk(chunkKey) {
    const released=[];
    for(const [seatId,record] of seatToRecord.entries()){
      if(record.chunkKey!==chunkKey)continue;
      seatToRecord.delete(seatId);
      if(actorToSeat.get(record.actorId)===seatId)actorToSeat.delete(record.actorId);
      released.push(record);
    }
    return Object.freeze(released);
  }

  return {
    sit,
    standUp,
    isOccupied,
    getOccupant:seatId=>seatToRecord.get(seatId)?.actorId??null,
    getActorSeat:actorId=>{
      const seatId=actorToSeat.get(actorId);
      return seatId?seatToRecord.get(seatId)??null:null;
    },
    releaseChunk,
    getState:()=>Object.freeze({
      seats:Object.freeze([...seatToRecord.values()]),
      occupiedCount:seatToRecord.size,
    }),
  };
}

export function findPlaceInteraction(from, places, {
  canReach=()=>true,
  radius=3,
  maxLevelDifference=.9,
  isSeatOccupied=null,
  actorId=null,
}={}) {
  const candidates=[];
  for (const place of places) for (const anchor of place.anchors) {
    const seatId=anchor.seatId??(place.kind==='plastic-stool'?anchor.id:null);
    if (seatId) {
      if (typeof isSeatOccupied==='function'&&isSeatOccupied(seatId,actorId)) continue;
      if (anchor.occupiedBy!=null&&anchor.occupiedBy!==actorId) continue;
    }
    const dy=anchor.y-from.y, horizontal=Math.hypot(anchor.x-from.x,anchor.z-from.z);
    const distance=Math.hypot(horizontal,dy);
    if ((place.kind==='landmark-guide'?horizontal:distance)<=radius && Math.abs(dy)<=maxLevelDifference) candidates.push({place,anchor,distance});
  }
  candidates.sort((a,b)=>a.distance-b.distance || a.place.id.localeCompare(b.place.id) || String(a.anchor.seatId??a.anchor.id??'').localeCompare(String(b.anchor.seatId??b.anchor.id??'')));
  return candidates.find(({anchor,place})=>canReach(from,anchor,place))??null;
}

export function nearbyPlaceDestinations(from, pois, {limit=3,maxDistance=500}={}) {
  return productionPlaces(pois).filter(p=>p.id&&p.name&&Number.isFinite(p.world?.x)&&Number.isFinite(p.world?.z)&&
    (p.position?.source||p.sceneSource?.url||p.sourceIds?.length)).map(p=>{
    const {distance,label}=bearingTo(from,p.world);
    return {poiId:p.id,name:p.name,direction:label,distanceMeters:distance,pointRole:p.pointRole??'representative'};
  }).filter(p=>p.distanceMeters<=maxDistance).sort((a,b)=>a.distanceMeters-b.distanceMeters||a.poiId.localeCompare(b.poiId)).slice(0,limit);
}

export function* loadedInteractionPlaces(entries, from, {standingAt,bodyRadius,transitSpaceId}) {
  for (const entry of entries) {
    for(const guide of entry.landmarkGuides??[]){
      const anchors=guide.anchors.flatMap(spot=>{
        if(Math.hypot(spot.x-from.x,spot.z-from.z)>3||Math.abs(spot.y-from.y)>1.1)return [];
        const support=standingAt(spot);
        return support&&Math.abs(support.y-spot.y)<=.2?[{...spot,y:support.y}]:[];
      });
      if(anchors.length)yield {...guide,anchors};
    }
    for (const memorial of entry.streetscape?.historic?.memorials??[]) {
      const anchors=memorial.spots.flatMap(spot=>{
        if(Math.hypot(spot.x-from.x,spot.z-from.z)>3) return [];
        const support=standingAt({...spot,y:spot.y??from.y});
        return support?[{...spot,y:support.y}]:[];
      });
      if(anchors.length)yield {...memorial,anchors};
    }
    for (const record of entry.walkConnections??[]) {
      if (record.terminal==='closed-modeled-run') {
        const exit=SURFACE_METRO_EXITS.find(e=>record.spaceId===`metro:${e.stationName}:${e.id}`);
        if (exit) yield {id:record.spaceId,kind:'metro',exit,anchors:record.points};
      } else if (record.kind==='public-floor-path') {
        const room=wuyiTransitRoomForPath(record);
        if(!room||transitSpaceId!==undefined&&transitSpaceId!==room.id)continue;
        const anchors=transitAnchors(from,record.points,standingAt);
        if(anchors.length)yield {
          id:room.id,kind:'foyer',name:room.level,anchors,estimated:true,basis:COURT_TRANSIT.basis,priorityOverNpc:true,
          description:'五一广场地下 6C–6D 公共连接（估算重建，乘车区域与站台未建）。6C 通往下沉庭院，6D 通往商业 G2。',
          exits:WUYI_TRANSIT_EXITS,
        };
      }
    }
    const mapped=entry.environmentEvidence?.mapped??[];
    const authored=(entry.environmentEvidence?.interactiveAuthored??[]).filter(o=>
      o.estimated===true&&typeof o.basis==='string'&&o.basis.trim());
    for (const object of [...mapped,...authored]) {
      const estimated=authored.includes(object);
      if (!['bench','guidepost'].includes(object.kind)||(!estimated&&!object.source?.url)||Math.hypot(object.x-from.x,object.z-from.z)>5) continue;
      if(object.proceduralPublicFurniture){
        const spot=object.standingSpot;
        if(!estimated||object.kind!=='bench'||!object.rule||!object.sourceRoadId||!object.contextKey||
          ![spot?.x,spot?.y,spot?.z].every(Number.isFinite))continue;
        const support=standingAt(spot);
        if(support&&Math.abs(support.y-spot.y)<=.2)yield {id:object.id,kind:'bench',name:'长椅',
          anchors:[{...spot,y:support.y}],estimated:true,basis:object.basis,
          sourceRoadId:object.sourceRoadId,rule:object.rule,contextKey:object.contextKey,proceduralPublicFurniture:true};
        continue;
      }
      const sin=Math.sin(object.yaw),cos=Math.cos(object.yaw);
      const offsets=object.kind==='bench'
        ? [[0,-object.dimensions.depth/2-bodyRadius-.18]]
        : estimated?[[0,-bodyRadius-.35]]:[[0,-bodyRadius-.35],[0,bodyRadius+.35],
          [-object.dimensions.width/2-bodyRadius-.18,0],[object.dimensions.width/2+bodyRadius+.18,0]];
      const anchors=offsets.flatMap(([u,v])=>{
        const anchor={x:object.x+u*cos+v*sin,y:object.y,z:object.z-u*sin+v*cos};
        const support=standingAt(anchor);
        return support?[{...anchor,y:support.y}]:[];
      });
      if(estimated&&!anchors.length)continue;
      yield {id:object.id,kind:object.kind,name:object.tags?.name??(object.kind==='bench'?'长椅':'路牌'),anchors,
        ...(estimated?{estimated:true,basis:object.basis}:{})};
    }
    if (entry.streetLifeStools?.length) {
      const grouped=new Map();
      for (const stool of entry.streetLifeStools) {
        if (Math.hypot(stool.x-from.x,stool.z-from.z)>5) continue;
        const support=standingAt(stool);
        if (!support||Math.abs(support.y-stool.y)>.25) continue;
        const spotId=stool.spotId??'street-life';
        if (!grouped.has(spotId)) grouped.set(spotId,[]);
        grouped.get(spotId).push({...stool,y:support.y});
      }
      for (const [spotId,anchors] of grouped.entries()) {
        yield {
          id:`${spotId}:stools`,
          kind:'plastic-stool',
          name:'塑料凳',
          spotId,
          anchors,
          estimated:true,
          basis:anchors[0].basis,
        };
      }
    }
  }
}
