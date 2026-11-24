import {levelElevation} from './building-levels.mjs';

const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
// Texture topology and physical opening rhythm belong to one definition.
// These dimensions are editable modelling estimates, not surveyed windows.
export const FACADE_PATTERNS=freeze({
 glazing:{columns:4,rows:1,bayWidth:2.4,phaseBays:.5,
  frame:{material:'facadeMetal',width:.085,depth:.18},
  border:{material:'facadeMetal',width:.12,depth:.24}}
});
export const APPEARANCE_VERSION=1;

function height(reference,{levels,parameters}){
 if(Number.isFinite(reference))return reference;
 if(reference?.parameter){
  const value=parameters[reference.parameter],offset=reference.offset??0;
  if(!Number.isFinite(value)||!Number.isFinite(offset))throw new RangeError(`Unknown appearance parameter: ${reference.parameter}`);
  return value+offset;
 }
 return levelElevation(levels,reference);
}
function span(reference,context){
 if(Number.isFinite(reference))return reference;
 if(!reference||reference.from==null||reference.to==null)throw new RangeError('Invalid appearance repeat span');
 return height(reference.to,context)-height(reference.from,context);
}
function surface(record,context){
 const {from,to,...rest}=record;
 const minHeight=height(from??rest.minHeight,context),maxHeight=height(to??rest.maxHeight,context);
 if(!Number.isFinite(minHeight)||!Number.isFinite(maxHeight)||minHeight<context.baseMeters||maxHeight<=minHeight||maxHeight>context.topMeters+1e-6||typeof rest.material!=='string'||!rest.material)throw new RangeError('Invalid appearance surface span or material');
 const out={...rest,minHeight,maxHeight,appearanceVersion:APPEARANCE_VERSION,levelScheduleId:context.levels?.id??null,
  source:rest.source??context.source,dimensionsEstimated:rest.dimensionsEstimated??context.dimensionsEstimated};
 if(rest.relief)out.relief=structuredClone(rest.relief);
 if(!out.source)throw new RangeError('Appearance surfaces require a source or explicit authored basis');
 if(record.module){
  const spec=record.module,pattern=context.patterns[spec.pattern];
  if(!pattern)throw new RangeError(`Unknown facade pattern: ${spec.pattern}`);
  const bayWidth=spec.bayWidth??pattern.bayWidth,floorHeight=span(spec.floorHeight,context);
  if(![bayWidth,floorHeight,pattern.columns,pattern.rows].every(v=>Number.isFinite(v)&&v>0)||![pattern.columns,pattern.rows].every(Number.isInteger)||!Number.isFinite(pattern.phaseBays)||record.repeatWidth!=null||record.repeatHeight!=null)throw new RangeError('Invalid or conflicting facade module metrics');
  out.repeatWidth=bayWidth*pattern.columns;out.repeatHeight=floorHeight*pattern.rows;
  out.uOriginMeters=bayWidth*pattern.phaseBays;out.vOriginMeters=height(spec.origin??context.levels?.datum??0,context);
  out.module={pattern:spec.pattern,bayWidth,floorHeight,columns:pattern.columns,rows:pattern.rows,estimated:true};
  out.relief={vertical:{...pattern.frame,spacing:bayWidth,borders:true},horizontal:{...pattern.border,repeat:false,borders:true},...structuredClone(record.relief??{})};
 }else{
  out.repeatWidth=record.repeatWidth??4;out.repeatHeight=span(record.repeatHeight??3,context);
 }
 if(![out.repeatWidth,out.repeatHeight].every(v=>Number.isFinite(v)&&v>0))throw new RangeError('Invalid appearance texture metrics');
 if(out.relief)for(const detail of Object.values(out.relief))if(detail.rows)detail.rows=detail.rows.map(r=>height(r,context));
 if(out.labels)out.labels=out.labels.map(label=>({...label,atHeight:height(label.atHeight,context)}));
 return out;
}

// Compile data, not a place-specific renderer or a general grammar language.
// Bindings provide factual wall frames; profiles provide reusable compositions.
// The existing surface partitioner remains responsible for geometric clipping.
export function compileBuildingAppearance(definition,{levels,baseMeters=0,topMeters=levels?.topMeters,parameters={},patterns=FACADE_PATTERNS}={}){
 if(!definition?.id||!Number.isFinite(topMeters)||!Number.isFinite(baseMeters)||baseMeters<0||topMeters<=baseMeters||levels&&Math.abs(levels.topMeters-topMeters)>1e-6)throw new RangeError('Invalid appearance identity or building top');
 const context={levels,baseMeters,topMeters,parameters,patterns,source:definition.source,dimensionsEstimated:definition.dimensionsEstimated??true};
 const bands=(definition.bands??[]).map(b=>surface(b,context)),regions=[],ids=new Set();
 for(const [index,band]of bands.entries()){
  if(!band.id||ids.has(band.id)||Math.abs(band.minHeight-(index?bands[index-1].maxHeight:baseMeters))>1e-6)throw new RangeError('Appearance bands must have unique IDs and continuous coverage');
  ids.add(band.id);
 }
 if(bands.length&&Math.abs(bands.at(-1).maxHeight-topMeters)>1e-6)throw new RangeError('Appearance bands must cover the building top');
 for(const face of definition.faces??[]){
  const rows=definition.profiles?.[face.profile];
  if(!face.id||!Array.isArray(rows)||!rows.length)throw new RangeError('Unknown appearance face profile');
  for(const [index,row]of rows.entries()){
   const id=`${face.id}-${row.id??index}`;
   if(ids.has(id))throw new RangeError('Duplicate appearance surface ID');ids.add(id);
   const compiled=surface({...row,source:row.source??face.source},context);
   if(compiled.module)compiled.uOriginMeters+=face.minAlong??0;
   regions.push({...face,...compiled,id,referenceProfile:face.profile,
    ...(compiled.module?{uvFrame:'region'}:{})});
  }
 }
 return {id:definition.id,version:APPEARANCE_VERSION,levelScheduleId:levels?.id??null,bands,regions,
  source:definition.source,dimensionsEstimated:context.dimensionsEstimated};
}
