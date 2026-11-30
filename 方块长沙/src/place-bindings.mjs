// Semantic identity is independent of a POI marker, a mesh and its render chunk.
// OSM element types have independent ID spaces; a name never joins two objects.
export function osmObjectId(type,id){
 if(!['node','way','relation'].includes(type)||!/^\d+$/.test(String(id)))throw new TypeError('Invalid typed OSM identity');
 return `osm:${type}/${id}`;
}
export function poiObjectId(poi){
 const p=poi?.position,typed=p?.osmType&&p.osmId!=null?osmObjectId(p.osmType,p.osmId):null;
 if(poi?.objectId!=null){if(typeof poi.objectId!=='string'||!poi.objectId.includes(':'))throw new TypeError('POI needs a namespaced object identity');if(typed&&typed!==poi.objectId)throw new RangeError('POI source/object identity mismatch');return poi.objectId;}
 return typed??`poi:${poi.id}`;
}
// buildingId is explicitly a building-way reference or a locally owned site ID.
export function buildingObjectId(id){return /^\d+$/.test(String(id))?osmObjectId('way',id):`site:${id}`;}
export function subjectIdentity(subject){
 const typed=subject.osmType&&subject.osmId!=null?osmObjectId(subject.osmType,subject.osmId):null;
 if(subject.objectId?.startsWith('osm:')&&typed&&subject.objectId!==typed)throw new RangeError('Photo source/object identity mismatch');
 return subject.objectId??typed??(subject.osmId!=null?'osm:'+subject.osmId:null);
}
export function spatialLevelReference({objectId,spaceId,sourceLevel,label=sourceLevel,scheduleId=null,sourceVersion=null,y=null,source=null,estimated=true}){
 if(!objectId||!spaceId||!sourceLevel||typeof label!=='string'||y!=null&&!Number.isFinite(y))throw new TypeError('Invalid owned source level');
 return Object.freeze({key:JSON.stringify([objectId,spaceId,sourceLevel]),objectId,spaceId,sourceLevel,label,scheduleId,sourceVersion,y,source,estimated});
}
export function surfacePlaceBinding(surface){
 if(!surface?.placeName)return null;
 const refs=surface.levelRefs??(surface.levelRef?[surface.levelRef]:[]),ref=refs.length===1?refs[0]:null;
 return{name:surface.placeName,level:refs.length?refs.map(r=>r.label).join(' → '):surface.level,buildingId:surface.placeId,
  objectId:surface.objectId??ref?.objectId??null,spaceId:surface.spaceId??ref?.spaceId??null,levelRef:ref,transition:refs.length>1?refs:null,source:surface.source??null,...(surface.public!=null?{public:surface.public}:{})};
}
export function bindConnectionPlaces(record,surfaceAt){
 return{...record,spatialBindings:record.points.map(p=>({sourcePointId:p.sourcePointId??null,world:{x:p.x,y:p.y,z:p.z},place:surfacePlaceBinding(surfaceAt(p))}))};
}
const point=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z),separation=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z),copy=value=>structuredClone(value);
// Entrances are prepared from current circulation records, not necessarily
// stored as persistent object anchors. Map listing and destination resolution
// share this eligibility rule so neither can invent a door from a marker.
export function connectionEntranceAnchors(objectId,records=[]){
 const anchors=[];for(const record of records){
  if(record.objectId!==objectId||record.layoutStatus!=='fitted'||record.public===false||record.sourceAccess?.publicNavigation===false)continue;
  const portal=record.kind==='public-approach'&&record.points.some(p=>p.supportRole==='indoor')&&record.points.some(p=>p.supportRole==='exterior');
  if(!portal&&record.anchorRole!=='entrance')continue;const p=portal?record.points.find(p=>p.supportRole==='exterior'):record.points[0];
  anchors.push({id:record.id,objectId,role:'entrance',owner:record.owner,world:copy(p),spaceId:record.spaceId,sourceVersion:record.sourceVersion??null,source:record.source,connectionId:record.id,public:true});
 }return anchors;
}
export function createPlaceBindings(pois=[]){
 const objects=new Map(),byPoi=new Map(),bySource=new Map();
 const ensure=definition=>{
  const {objectId}=definition;if(typeof objectId!=='string'||!objectId.includes(':'))throw new TypeError('Object needs a namespaced identity');
  if(!objects.has(objectId))objects.set(objectId,{objectId,name:definition.name??objectId,poiIds:new Set(),sourceKeys:new Set(),legacySubjectKeys:new Set(),representatives:[],anchors:new Map(),spaces:new Map(),roots:new Map(),sources:[],kind:definition.kind??null});
  const object=objects.get(objectId);
  if(definition.kind&&object.kind==null)object.kind=definition.kind;
  for(const key of definition.legacySubjectKeys??[])object.legacySubjectKeys.add(key);
  if(definition.name){
   if(!object.canonicalName)object.name=definition.name;
   else if(definition.name!==object.canonicalName)object.sceneName=definition.name;
  }
  for(const id of definition.poiIds??[]){if(byPoi.has(id)&&byPoi.get(id)!==objectId)throw new RangeError('Conflicting POI object identity: '+id);byPoi.set(id,objectId);object.poiIds.add(id);}
  for(const key of definition.sourceKeys??[]){if(!/^(node|way|relation)\/\d+$/.test(key))throw new TypeError('Source key needs element type');if(bySource.has(key)&&bySource.get(key)!==objectId)throw new RangeError('Conflicting source object: '+key);bySource.set(key,objectId);object.sourceKeys.add(key);}
  for(const representative of definition.representatives??[]){if(!point(representative.world)||representative.role!=='representative')throw new TypeError('Invalid source representative');if(!object.representatives.some(p=>p.id===representative.id))object.representatives.push(copy(representative));}
  if(definition.source&&!object.sources.some(s=>JSON.stringify(s)===JSON.stringify(definition.source)))object.sources.push(copy(definition.source));
  return object;
 };
 for(const poi of pois){const objectId=poiObjectId(poi),p=poi.position,object=ensure({objectId,name:poi.name,poiIds:[poi.id],sourceKeys:p?.osmType&&p.osmId!=null?[`${p.osmType}/${p.osmId}`]:[],source:{url:p?.source??null,method:p?.coordinateMethod??null},kind:p?.osmTags?.artwork_type==='statue'?'sculpture':p?.osmTags?.place==='locality'?'locality':null});
  object.canonicalName=poi.name;
  if(point(poi.world))object.representatives.push({id:poi.id,role:'representative',world:copy(poi.world),source:copy(poi.position??{}),entranceVerified:false});
 }
 const get=id=>{if(id==null)return null;return objects.get(typeof id==='object'&&id.objectId?id.objectId:byPoi.get(typeof id==='object'?id.id:id)??(typeof id==='object'?poiObjectId(id):id))??objects.get(bySource.get(id))??null;};
 const addAnchor=(objectId,anchor)=>{
  const object=get(objectId);if(!object||!anchor?.id||!['entrance','observation'].includes(anchor.role)||!point(anchor.world)||!anchor.owner)throw new TypeError('Anchor needs object, role, loaded owner and position');
  if(anchor.levelRef&&anchor.levelRef.objectId!==object.objectId)throw new RangeError('Anchor source level belongs to another object');
  const old=object.anchors.get(anchor.id);if(old&&(old.owner!==anchor.owner||separation(old.world,anchor.world)>1e-5||Math.abs((old.world.y??0)-(anchor.world.y??0))>1e-5))throw new RangeError('Conflicting role anchor: '+anchor.id);
  object.anchors.set(anchor.id,copy({...anchor,objectId:object.objectId}));
 };
 const register=(definition,root,{owner,anchors=[]}={})=>{
  const object=ensure(definition);if(!root||!owner)throw new TypeError('Scene object needs a physical root and owner');object.roots.set(root,{owner});
  for(const anchor of anchors)addAnchor(object.objectId,{...anchor,owner});return object;
 };
 const registerSpace=(surface,owner)=>{
  const binding=surfacePlaceBinding(surface);if(!binding?.objectId||!owner)return;
  const object=ensure({objectId:binding.objectId,name:get(binding.objectId)?.name??surface.objectName??surface.placeName,source:{url:surface.source??null}}),refs=binding.levelRef?[binding.levelRef]:binding.transition??[];
  for(const ref of refs){if(ref.objectId!==object.objectId)throw new RangeError('Surface source level belongs to another object');object.spaces.set(JSON.stringify([owner,ref.key]),{owner,reference:copy(ref)});}
 };
 function destination(poi,{records=[],from={x:0,z:0}}={}){
  const object=get(poi);if(!object)return null;const anchors=[...object.anchors.values()];
  anchors.push(...connectionEntranceAnchors(object.objectId,records));
  for(const role of ['entrance','observation']){const eligible=anchors.filter(a=>a.role===role&&a.public&&(a.connectionId||a.defaultDestination)).sort((a,b)=>separation(a.world,from)-separation(b.world,from));if(eligible.length)return copy(eligible[0]);}
  const representative=object.representatives.find(p=>p.id===poi.id)??object.representatives[0];return representative?{...copy(representative),objectId:object.objectId,world:{x:representative.world.x,z:representative.world.z},connectionId:null,public:null}:null;
 }
 function release(owner){for(const object of objects.values()){for(const[root,binding]of object.roots)if(binding.owner===owner)object.roots.delete(root);for(const[id,anchor]of object.anchors)if(anchor.owner===owner)object.anchors.delete(id);for(const[key,space]of object.spaces)if(space.owner===owner)object.spaces.delete(key);}}
 function observationAt(position){
  let nearest=null;for(const object of objects.values())for(const anchor of object.anchors.values()){const distance=separation(position,anchor.world);if(anchor.role!=='observation'||!anchor.public||distance>4||Math.abs(position.y-anchor.world.y)>.35||nearest&&nearest.distance<=distance)continue;nearest={objectId:object.objectId,name:object.name,poiIds:[...object.poiIds],role:'observation',anchorId:anchor.id,level:null,levelRef:null,source:copy(anchor.source),sourceVersion:anchor.sourceVersion??null,distance};}return nearest;
 }
  function arrivals(position,{records=[],place=null,canReach}={}){
    if(![position?.x,position?.y,position?.z].every(Number.isFinite)||typeof canReach!=='function')throw new TypeError('Arrival needs a supported position and physical reachability');
    const out=[],connected=new Set(records.map(r=>r.objectId));
    for(const object of objects.values()){
      const sceneOnly=!object.poiIds.size;
      if(sceneOnly&&(!object.roots.size||(!object.anchors.size&&!connected.has(object.objectId))))continue;
      let hit=null;
      if(!sceneOnly&&place?.objectId===object.objectId&&place.spaceId&&place.levelRef&&place.public!==false){
        hit={role:'public-space',id:place.spaceId,world:{...position},levelRef:place.levelRef,source:place.source,distance:0};
      }else{
        const anchors=[...object.anchors.values(),...connectionEntranceAnchors(object.objectId,records)];
        for(const anchor of anchors){
          if(anchor.public!==true||(sceneOnly&&anchor.role!=='entrance')||!['entrance','observation'].includes(anchor.role)||![anchor.world?.x,anchor.world?.y,anchor.world?.z].every(Number.isFinite))continue;
          const distance=separation(position,anchor.world);
          if(distance>4||Math.abs(position.y-anchor.world.y)>.35||hit&&hit.distance<=distance||!canReach(anchor.world))continue;
          hit={...anchor,distance};
        }
      }
      if(hit)out.push({poiId:[...object.poiIds][0]??'scene:'+object.objectId,objectId:object.objectId,name:object.name,role:hit.role,anchorId:hit.id,world:copy(hit.world),distance:hit.distance,
        levelRef:copy(hit.levelRef??null),source:copy(hit.source??null),sourceVersion:hit.sourceVersion??null});
    }
    return out.sort((a,b)=>a.distance-b.distance||a.objectId.localeCompare(b.objectId));
  }
  function publicDestinations(from,{records=[]}={}){
    const candidates=new Set(records.filter(r=>r.objectId).map(r=>r.objectId)),out={};
    for(const object of objects.values())if(object.anchors.size||candidates.has(object.objectId)){
      const target=destination({objectId:object.objectId},{records,from});
      const ids=object.poiIds.size?object.poiIds:object.roots.size&&target?.role==='entrance'?['scene:'+object.objectId]:[];
      if(target?.public&&target.role!=='representative')for(const id of ids)out[id]={name:object.name,world:copy(target.world),pointRole:target.role,objectId:object.objectId,connectionId:target.connectionId};
    }
    return out;
  }
  return{get,ensure,register,registerSpace,addAnchor,destination,observationAt,arrivals,publicDestinations,release,
  subjects:()=>[...objects.values()].filter(o=>o.roots.size),
  evidence:()=>[...objects.values()].map(o=>({objectId:o.objectId,name:o.name,canonicalName:o.canonicalName,sceneName:o.sceneName,poiIds:[...o.poiIds],sourceKeys:[...o.sourceKeys],kind:o.kind,representatives:copy(o.representatives),anchors:copy([...o.anchors.values()]),spaces:copy([...o.spaces.values()]),sources:copy(o.sources),renderedRoots:o.roots.size,representation:o.roots.size?'assembled':o.spaces.size?'assembled-space':'unbuilt-or-not-loaded',owners:[...new Set([...o.roots.values()].map(b=>b.owner))]}))};
}
