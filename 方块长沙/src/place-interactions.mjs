import {bearingTo,productionPlaces} from './city-experience.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import {COURT_TRANSIT} from './wuyi-transit.mjs';

const courtRooms=new Map(COURT_TRANSIT.rooms.map(room=>[room.id,room]));
export const WUYI_TRANSIT_EXITS=Object.freeze({
  '6C':'下沉庭院',
  '6D':'商业 G2',
});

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

export function findPlaceInteraction(from, places, {canReach=()=>true,radius=3,maxLevelDifference=.9}={}) {
  const candidates=[];
  for (const place of places) for (const anchor of place.anchors) {
    const dy=anchor.y-from.y, horizontal=Math.hypot(anchor.x-from.x,anchor.z-from.z);
    const distance=Math.hypot(horizontal,dy);
    if ((place.kind==='landmark-guide'?horizontal:distance)<=radius && Math.abs(dy)<=maxLevelDifference) candidates.push({place,anchor,distance});
  }
  candidates.sort((a,b)=>a.distance-b.distance || a.place.id.localeCompare(b.place.id));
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
  }
}
