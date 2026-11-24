import {buildingObjectId,spatialLevelReference} from './place-bindings.mjs';
// Named level identities and metre elevations are separate from source floor
// counts. Consumers share these records instead of parsing labels or fractions.
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
export function createBuildingLevels(definition){
 if(!definition||typeof definition!=='object')throw new RangeError('Invalid building level schedule');
 const value=structuredClone(definition),{id,datum,points}=value;
 if(typeof id!=='string'||!id||!Array.isArray(points)||points.length<2)throw new RangeError('Invalid building level schedule');
 const ids=new Set();let previous=-Infinity;
 for(const point of points){
  if(typeof point.id!=='string'||!point.id||ids.has(point.id)||!Number.isFinite(point.elevationMeters)||point.elevationMeters<=previous||!['floor','terrace','cap'].includes(point.kind))throw new RangeError('Invalid or unordered building level');
  ids.add(point.id);previous=point.elevationMeters;
 }
 if(!points.some(p=>p.id===datum&&p.elevationMeters===0)||previous<=0)throw new RangeError('Invalid building level datum or top');
 return freeze({...value,topMeters:previous});
}
export function levelElevation(schedule,reference){
 const id=typeof reference==='string'?reference:reference?.sourceLevel??reference?.id,offset=typeof reference==='string'?0:reference?.offset??0;
 if(reference?.objectId&&schedule.ownerId&&reference.objectId!==schedule.ownerId||reference?.scheduleId&&reference.scheduleId!==schedule.id)throw new RangeError('Source level owner or schedule mismatch');
 const point=schedule?.points?.find(p=>p.id===id);
 if(!point||!Number.isFinite(offset))throw new RangeError(`Unknown building level: ${id}`);
 return point.elevationMeters+offset;
}
export function bindRetailLevels(record,schedule){
 if(schedule.ownerId&&record.buildingId&&schedule.ownerId!==buildingObjectId(record.buildingId))throw new RangeError('Retail level schedule belongs to another object');
 const definition=record.levelSpan;if(!definition)throw new RangeError('Missing retail level span');
 const inset=definition.topInset??0,bottom=levelElevation(schedule,definition.from),top=levelElevation(schedule,definition.to)-inset,refs=definition.floorRefs??[definition.from];
 if(!(Number.isFinite(inset)&&inset>=0&&Number.isFinite(top)&&top>bottom&&top<=schedule.topMeters)||!Array.isArray(refs)||!refs.length||refs[0]!==definition.from)throw new RangeError('Invalid retail level span');
 const floors=refs.map((id,index)=>({id,bottom:levelElevation(schedule,id),top:index+1<refs.length?levelElevation(schedule,refs[index+1]):top}));
 if(floors.some(f=>f.bottom<bottom||f.top<=f.bottom||f.top>top))throw new RangeError('Invalid retail floor boundaries');
 const next=schedule.points.find(p=>p.elevationMeters>bottom);
 return {...record,storeyHeight:next.elevationMeters-bottom,verticalSpan:{scheduleId:schedule.id,from:definition.from,to:definition.to,
  minHeightMeters:bottom,maxHeightMeters:top,heightMeters:top-bottom,floors,dimensionsEstimated:schedule.dimensionsEstimated,metricBasis:schedule.metricBasis}};
}

export function levelReference(schedule,level,{objectId=schedule.ownerId,spaceId=schedule.id,sourceVersion=null,y=null,source=null}={}){
 const p=schedule.points.find(p=>p.id===level);if(!p||!objectId||schedule.ownerId&&objectId!==schedule.ownerId)throw new RangeError('Source level owner or identity mismatch');
 return spatialLevelReference({objectId,spaceId,sourceLevel:level,label:p.displayName??p.id,scheduleId:schedule.id,sourceVersion,y,source,estimated:schedule.dimensionsEstimated??true});
}

// A finished floor is an attachment frame, not a second height sampler. Factories
// build its cross-section and mount floor-standing objects at the same top.
export function finishedFloorAnchor({id,level=null,levelRef=null,datumElevation,bottom=0,thickness=0}){
 if(typeof id!=='string'||!id||![datumElevation,bottom,thickness].every(Number.isFinite)||thickness<0)throw new RangeError('Invalid finished floor anchor');
 const bottomY=datumElevation+bottom,offset=bottom+thickness,y=datumElevation+offset;
 if(![bottomY,offset,y].every(Number.isFinite))throw new RangeError('Invalid finished floor anchor');
 return Object.freeze({id,kind:'finished-floor',level,...(levelRef?{levelRef}:{}),datumElevation,bottom,thickness,bottomY,offset,y});
}
