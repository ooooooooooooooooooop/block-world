import * as THREE from 'three';
import {closeRoadDeckGeometry,roadBridgeSection,ROAD_SECTION_DEFAULTS} from './road-sections.mjs';
import {walkSolid} from './walk-spaces.mjs';
import {resolveBridgeNightProgram} from './bridge-night-program.mjs';

import {clamp} from './util/geom.mjs';
export function catenaryOrdinate(t,m){
 if(!Number.isFinite(t)||!Number.isFinite(m)||m<=1||m>20)throw new RangeError('Invalid catenary parameter');
 return (m-Math.cosh(Math.acosh(m)*(2*clamp(t,0,1)-1)))/(m-1);
}
export function archBridgeLayout(length,c){
 const positive=['ribWidth','ribDepth','riseRatio','crownDrop','spandrelDepth','transverseDepth','pierWidth','pierLegOffset','pierLegWidth','pierCapDepth','pierDepth','pierFootDepth','sampleMetres'];
 if(!Number.isFinite(length)||!c?.id||!c.source||c.estimated!==true||c.independentMeasurement!==false||!Number.isFinite(c.coefficient)||c.coefficient<=1||c.coefficient>20||positive.some(k=>!Number.isFinite(c[k])||c[k]<=0)||![c.startInset,c.endInset,c.centreOffset].every(Number.isFinite)||c.startInset<0||c.endInset<0||!Array.isArray(c.spans)||!c.spans.length||c.spans.some(n=>!Number.isFinite(n)||n<=0)||!Array.isArray(c.ribOffsets)||c.ribOffsets.length<2||c.ribOffsets.some((n,i)=>!Number.isFinite(n)||i&&n<=c.ribOffsets[i-1])||!Number.isInteger(c.spandrelCount)||c.spandrelCount<2)throw new RangeError('Invalid arch bridge reconstruction');
 for(const field of ['stationAdjustments','supportRiseLimits','pierLegOffsets'])for(const [key,value] of Object.entries(c[field]??{})){
  const i=Number(key);if(!Number.isInteger(i)||i<0||i>c.spans.length)throw new RangeError('Invalid arch support override');
  if(field==='pierLegOffsets'?!Array.isArray(value)||value.length!==2||value.some(n=>!Number.isFinite(n)||Math.abs(n)+c.pierLegWidth/2>c.pierWidth/2)||Math.abs(value[0]-value[1])<=c.pierLegWidth:!Number.isFinite(value)||field==='supportRiseLimits'&&value<=0)throw new RangeError('Invalid arch support override');
 }
 if(c.pierLegOffset+c.pierLegWidth/2>c.pierWidth/2||c.pierLegWidth>=2*c.pierLegOffset)throw new RangeError('Invalid arch pier section');
 if(c.sharedStartEndInset!=null&&(!Number.isFinite(c.sharedStartEndInset)||c.sharedStartEndInset<=c.endInset||c.sharedStartEndInset>length))throw new RangeError('Invalid shared arch support station');
 const taper=c.sectionTaper;
 if(taper&&(!Number.isFinite(taper.startFromEnd)||taper.startFromEnd<taper.length||taper.startFromEnd>length||!Number.isFinite(taper.length)||taper.length<=0||!Number.isFinite(taper.scale)||taper.scale<=0||!Number.isFinite(taper.shift)))throw new RangeError('Invalid arch section taper');
 if(c.transverseCoefficient!=null)catenaryOrdinate(.5,c.transverseCoefficient);
 const start=c.sharedStartEndInset==null?c.startInset:length-c.sharedStartEndInset;
 const end=length-c.endInset,total=c.spans.reduce((a,b)=>a+b,0),scale=(end-start)/total;
 if(!(scale>0))throw new RangeError('Invalid arch bridge station range');
 let cursor=start;
 const supports=[cursor];for(const [i,n] of c.spans.entries()){cursor+=n*scale;supports.push((i===c.spans.length-1?end:cursor)+(c.stationAdjustments?.[i+1]??0));}
 if(supports.some((s,i)=>!Number.isFinite(s)||i&&s-supports[i-1]<10)||supports.at(-1)!==end)throw new RangeError('Invalid arch bridge supports');
 const spans=c.spans.map((nominal,i)=>({index:i,nominal,start:supports[i],end:supports[i+1],rise:(supports[i+1]-supports[i])*c.riseRatio}));
 const springDrops=supports.map((_,i)=>Math.min(Math.max(spans[i-1]?.rise??0,spans[i]?.rise??0),c.supportRiseLimits?.[i]??Infinity));
 if(springDrops.some(n=>!Number.isFinite(n)||n<=0))throw new RangeError('Invalid arch spring depth');
 return{supports,spans,springDrops,scale,estimated:true};
}

// Original source stations survive clipping and resampling. Never restart span
// numbering at a chunk boundary, nor use local polyline length as global chainage.
export function sourceBridgeStation(road,s){
 if(!Number.isFinite(s))throw new RangeError('Invalid source bridge station');
 const ss=road.stations;
 if(!ss||ss.length!==road.points.length||s<ss[0]-1e-6||s>ss.at(-1)+1e-6)return null;
 let lo=0,hi=ss.length-1;while(hi-lo>1){const mid=(lo+hi)>>1;if(ss[mid]<=s)lo=mid;else hi=mid;}
 const d=ss[hi]-ss[lo];if(!(d>0))throw new RangeError('Invalid source bridge stations');
 const t=clamp((s-ss[lo])/d,0,1),a=road.points[lo],b=road.points[hi],f=road.frames[lo],g=road.frames[hi];
 return{x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t,nx:f[0]+(g[0]-f[0])*t,nz:f[1]+(g[1]-f[1])*t};
}
function ribbon(rows,entry,depth){
 const positions=rows.flatMap(row=>row.flatMap(p=>[p.x-entry.originX,p.y,p.z-entry.originZ])),indices=[];
 for(let i=1;i<rows.length;i++){const j=2*(i-1);indices.push(j,j+2,j+1,j+1,j+2,j+3);}
 const top=new THREE.BufferGeometry();top.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));top.setIndex(indices);top.userData.roadBandTopology='shared-indexed-strip';
 return closeRoadDeckGeometry(top,entry,depth,3);
}
// Every member is a vertical profiled solid, sharing its exact visible mesh
// with the existing physical index, as in the Han bridge assembly.
export function* createArchBridgePartsSteps(road,entry,c,{groundAt},{sliced=true}={}){
 if(typeof groundAt!=='function'||!road?.bridge||String(road.id)!==c.hostRoad||road.points?.length!==road.stations?.length||road.frames?.length!==road.points?.length||!road.stations?.every((s,i)=>Number.isFinite(s)&&(!i||s>=road.stations[i-1])))throw new RangeError('Invalid arch source binding');
 const layout=archBridgeLayout(road.sourceLength,c),parts=[],reflectionSegments=[];
 const deckDepth=roadBridgeSection(road,{role:'carriageway'})?.depth;
 if(!Number.isFinite(deckDepth))throw new RangeError('Invalid arch host deck section');
 const taper=c.sectionTaper,taperStart=taper?road.sourceLength-taper.startFromEnd:Infinity;
 const at=(s,offset,y)=>{
  const p=sourceBridgeStation(road,s);if(!p)return null;
  const t=taper?clamp((s-taperStart)/taper.length,0,1):0;
  const lateral=c.centreOffset+offset+(taper?t*(taper.shift+offset*(taper.scale-1)):0);
  return{x:p.x+p.nx*lateral,y:y??p.y+ROAD_SECTION_DEFAULTS.surfaceY-deckDepth,z:p.z+p.nz*lateral};
 };
 const owns=p=>p&&p.x>=entry.originX&&p.x<entry.originX+entry.terrain.size&&p.z>=entry.originZ&&p.z<entry.originZ+entry.terrain.size;
 const add=(id,kind,rows,depth,metadata={})=>{parts.push({id:c.id+':'+id,kind,geometry:ribbon(rows,entry,depth),...metadata});};
 const strip=(id,kind,ss,offset,width,depth,height,metadata)=>{
  let rows=[],stations=[],run=0;
  const flush=()=>{
   if(rows.length>1){
    add(id+':'+run++,kind,rows,depth,{...metadata,stations});
    if(kind==='arch-rib'&&offset===0){
     const span=layout.spans[metadata.span],length=span.end-span.start;
     const start=stations[0],end=stations.at(-1);
     reflectionSegments.push({start:at(start,offset),end:at(end,offset),
      width:c.ribOffsets.at(-1)-c.ribOffsets[0]+c.ribWidth,
      from:(start-span.start)/length,to:(end-span.start)/length});
    }
   }
   rows=[];stations=[];
  };
  for(let j=1;j<ss.length;j++){
   const a=ss[j-1],b=ss[j];if(!owns(at((a+b)/2,offset))){flush();continue;}
   const pair=[a,b].map(s=>[-width/2,width/2].map(w=>at(s,offset+w,height(s))));
   if(pair.flat().some(p=>!p))throw new RangeError('Missing buffered source arch section');
   if(!rows.length){rows.push(pair[0]);stations.push(a);}rows.push(pair[1]);stations.push(b);
  }
  flush();
 };
 for(const span of layout.spans){
   if(sliced)yield;
   const length=span.end-span.start,n=Math.ceil(length/c.sampleMetres),ss=Array.from({length:n+1},(_,i)=>i===n?span.end:span.start+length*i/n);
   if(taper)for(const s of [taperStart,taperStart+taper.length])if(s>span.start&&s<span.end&&!ss.some(n=>Math.abs(n-s)<1e-6))ss.splice(ss.findIndex(n=>n>s),0,s);
  const leftRise=layout.springDrops[span.index],rightRise=layout.springDrops[span.index+1];
   const ribY=s=>{const p=sourceBridgeStation(road,s),t=(s-span.start)/length;return p?p.y+ROAD_SECTION_DEFAULTS.surfaceY-deckDepth-c.crownDrop-(leftRise+(rightRise-leftRise)*t)*(1-catenaryOrdinate(t,c.coefficient)):NaN;};
  for(const [r,offset] of c.ribOffsets.entries()){
   if(sliced)yield;
   strip('span-'+span.index+':rib-'+r,'arch-rib',ss,offset,c.ribWidth,c.ribDepth,ribY,{span:span.index,rib:r});
   // Open spandrels: small secondary arches follow the lower arch envelope;
   // their springings share columns with it, leaving real visible openings.
   for(let bay=0;bay<c.spandrelCount;bay++){
    const a=span.start+length*bay/c.spandrelCount,b=span.start+length*(bay+1)/c.spandrelCount,mid=(a+b)/2;
    const secondaryY=s=>{const p=sourceBridgeStation(road,s),drop=.45+1.25*(1-catenaryOrdinate((s-a)/(b-a),c.coefficient));return p?p.y+ROAD_SECTION_DEFAULTS.surfaceY-deckDepth-drop:NaN;};
    // The crown zone has no height for an opening; retain the main rib/deck.
    if(secondaryY(mid)-c.spandrelDepth<=ribY(mid)+.35)continue;
    strip('span-'+span.index+':spandrel-'+r+'-'+bay,'spandrel-arch',Array.from({length:9},(_,i)=>a+(b-a)*i/8),offset,c.ribWidth,c.spandrelDepth,secondaryY,{span:span.index});
   }
   for(let k=1;k<c.spandrelCount;k++){
    const s=span.start+length*k/c.spandrelCount,p=at(s,offset);if(!owns(p))continue;
    const top=p.y,low=ribY(s);if(top-low<.2)continue;
    const half=.2,rows=[s-half,s+half].map(t=>[-c.ribWidth/2,c.ribWidth/2].map(w=>at(t,offset+w,top)));
    if(rows.flat().every(Boolean))add('span-'+span.index+':column-'+r+'-'+k,'spandrel-column',rows,top-low,{span:span.index});
   }
  }
  // Shallow transverse vaults between longitudinal ribs give the concrete
  // body its second curvature. Vault rise/thickness are labelled estimates.
  for(let r=1;r<c.ribOffsets.length;r++)for(let k=0;k<6;k++){
   if(sliced&&k===0)yield;
   const a=c.ribOffsets[r-1],b=c.ribOffsets[r],u=k/6,v=(k+1)/6,offset=a+(b-a)*(u+v)/2;
   let rows=[],run=0;const flush=()=>{if(rows.length>1)add('span-'+span.index+':vault-'+r+'-'+k+'-'+run++,'arch-vault',rows,.16,{span:span.index});rows=[];};
   for(let j=1;j<ss.length;j++){
    if(!owns(at((ss[j-1]+ss[j])/2,offset))){flush();continue;}
     const pair=[ss[j-1],ss[j]].map(s=>[u,v].map(t=>at(s,a+(b-a)*t,ribY(s)+.24*catenaryOrdinate(t,c.transverseCoefficient??c.coefficient))));
    if(pair.flat().some(p=>!p))throw new RangeError('Missing buffered transverse vault');
    if(!rows.length)rows.push(pair[0]);rows.push(pair[1]);
   }flush();
  }
  // Transverse ties make the parallel arch ribs a shared bridge body rather
  // than two unrelated carriageway decorations. They sit at the arch crown.
  const s=(span.start+span.end)/2,p=at(s,0);if(owns(p)){
   const width=c.ribOffsets.at(-1)-c.ribOffsets[0]+c.ribWidth,rows=[s-.18,s+.18].map(t=>[-width/2,width/2].map(w=>at(t,w,ribY(t))));
   add('span-'+span.index+':tie','arch-transverse',rows,c.transverseDepth,{span:span.index});
  }
 }
 for(const [i,s] of layout.supports.entries()){
   if(i===0&&c.sharedStartEndInset!=null)continue; // existing bent owns both spring lines
  const p=at(s,0);if(!owns(p))continue;
  const rise=layout.springDrops[i],top=p.y-c.crownDrop-rise;
  // Open twin-leg bent, not a solid wall across a mapped lower promenade.
  // Leg/cap dimensions and this conservative reconstruction type are estimates.
  const rowsFor=(offset,width,y)=>[s-c.pierDepth/2,s+c.pierDepth/2].map(t=>[-width/2,width/2].map(w=>at(t,offset+w,y)));
  const cap=rowsFor(0,c.pierWidth,top);
  if(cap.flat().some(p=>!p))throw new RangeError('Missing buffered pier section');
  add('pier-'+i+':cap','pier-cap',cap,c.pierCapDepth,{support:i,station:s});
  for(const [side,offset] of (c.pierLegOffsets?.[i]??[-c.pierLegOffset,c.pierLegOffset]).entries()){
   const foot=at(s,offset),base=Math.min(top-c.pierCapDepth-.5,groundAt(foot.x,foot.z)-c.pierFootDepth);
   if(!Number.isFinite(base)||top-base<=c.pierCapDepth)throw new RangeError('Invalid arch pier leg datum');
   add('pier-'+i+':leg-'+side,'bridge-pier',rowsFor(offset,c.pierLegWidth,top),top-base,{support:i,station:s,top,bottom:base});
  }
 }
 return{parts,layout,reflectionSegments};
}
export function createArchBridgeParts(road,entry,c,options){
 return createArchBridgePartsSteps(road,entry,c,options,{sliced:false}).next().value;
}
export const ARCH_RIB_GLOW=Object.freeze({day:0,sunset:.18,night:.55});

const ZERO_ARCH_NIGHT_ACCENT=Object.freeze({ribGoldGlow:0,deckRailGlow:0,pierReflectionBias:0,accentHex:0});
const ARCH_NIGHT_WEATHER=Object.freeze({
 clear:Object.freeze({glow:1,refl:1,desat:0}),
 overcast:Object.freeze({glow:.92,refl:.9,desat:.04}),
 mist:Object.freeze({glow:.8,refl:.78,desat:.12}),
 fog:Object.freeze({glow:.74,refl:.7,desat:.16}),
 rain:Object.freeze({glow:.78,refl:.84,desat:.1}),
 storm:Object.freeze({glow:.66,refl:.68,desat:.18}),
});
const ARCH_DEEP_GOLD_RGB=Object.freeze({r:1,g:191/255,b:117/255});
const ARCH_BLUE_GOLD_RGB=Object.freeze({r:1,g:180/255,b:76/255});

function archSmoothstep(e0,e1,x){
 if(!Number.isFinite(x)||e1<=e0)return 0;
 const t=clamp((x-e0)/(e1-e0),0,1);
 return t*t*(3-2*t);
}
function round4(v){return Number.isFinite(v)?Math.round(v*1e4)/1e4:0;}
function normalizeArchWeather(weather){
 const raw=weather&&typeof weather==='object'?(weather.type??weather.mode??weather.weather??''):weather;
 const key=typeof raw==='string'?raw.trim().toLowerCase():'';
 if(key==='storm'||key==='rainstorm'||key==='heavy-rain'||key==='heavy_rain')return 'storm';
 if(key==='rain'||key==='rainy'||key==='drizzle'||key==='shower')return 'rain';
 if(key==='fog'||key==='foggy')return 'fog';
 if(key==='mist'||key==='misty'||key==='haze'||key==='smog')return 'mist';
 if(key==='overcast'||key==='cloudy')return 'overcast';
 return 'clear';
}
function mixArchAccentHex(blueWeight,desat){
 const t=clamp(blueWeight,0,1),d=clamp(desat,0,1);
 let r=ARCH_DEEP_GOLD_RGB.r+(ARCH_BLUE_GOLD_RGB.r-ARCH_DEEP_GOLD_RGB.r)*t;
 let g=ARCH_DEEP_GOLD_RGB.g+(ARCH_BLUE_GOLD_RGB.g-ARCH_DEEP_GOLD_RGB.g)*t;
 let b=ARCH_DEEP_GOLD_RGB.b+(ARCH_BLUE_GOLD_RGB.b-ARCH_DEEP_GOLD_RGB.b)*t;
 if(d>0){const lum=r*.299+g*.587+b*.114;r+=(lum-r)*d;g+=(lum-g)*d;b+=(lum-b)*d;}
 const ri=Math.round(clamp(r,0,1)*255),gi=Math.round(clamp(g,0,1)*255),bi=Math.round(clamp(b,0,1)*255);
 return clamp((ri<<16)|(gi<<8)|bi,0,0xffffff);
}

export function evaluateArchBridgeNightAccent(hour,weather='clear'){
 if(typeof hour!=='number'||!Number.isFinite(hour))return ZERO_ARCH_NIGHT_ACCENT;
 const h=((hour%24)+24)%24;
 const nightMask=h>=17.2?archSmoothstep(17.2,18.6,h):h<=6.8?(1-archSmoothstep(5.2,6.8,h)):0;
 if(nightMask<=1e-6)return ZERO_ARCH_NIGHT_ACCENT;
 const w=ARCH_NIGHT_WEATHER[normalizeArchWeather(weather)]??ARCH_NIGHT_WEATHER.clear;
 const blueHourWeight=clamp(archSmoothstep(18.1,18.75,h)*(1-archSmoothstep(19.35,20.1,h)),0,1);
 const lateNightCalm=h>=23?archSmoothstep(23,24,h):h<=4.5?(1-archSmoothstep(3.5,4.5,h)):0;
 const ribGoldGlow=round4(clamp(nightMask*(.55+.24*blueHourWeight-.06*lateNightCalm)*w.glow,0,1));
 const deckRailGlow=round4(clamp(nightMask*(.28+.14*blueHourWeight-.04*lateNightCalm)*w.glow,0,1));
 const pierReflectionBias=round4(clamp(nightMask*(.44+.22*blueHourWeight-.05*lateNightCalm)*w.refl,0,1));
 const accentHex=mixArchAccentHex(blueHourWeight,w.desat);
 return Object.freeze({ribGoldGlow,deckRailGlow,pierReflectionBias,accentHex});
}

export function applyArchBridgeNightAccent(materials,options={}){
 const opts=options&&typeof options==='object'?options:{};
 const accent=evaluateArchBridgeNightAccent(opts.hour,opts.weather);
 if(!materials||typeof materials!=='object')return accent;
 const ribMat=materials.isMaterial?materials:materials.archRibMaterial;
 const railMat=materials.isMaterial?null:materials.deckRailMaterial;
 if(ribMat&&typeof ribMat==='object'){
  if('emissiveIntensity' in ribMat)ribMat.emissiveIntensity=accent.ribGoldGlow;
  if(accent.ribGoldGlow>0&&ribMat.emissive?.setHex)ribMat.emissive.setHex(accent.accentHex);
 }
 if(railMat&&railMat!==ribMat&&typeof railMat==='object'){
  if('emissiveIntensity' in railMat)railMat.emissiveIntensity=accent.deckRailGlow;
  if(accent.deckRailGlow>0&&railMat.emissive?.setHex)railMat.emissive.setHex(accent.accentHex);
 }
 return accent;
}

export function resolveArchBridgeNightProgram(c){
 return resolveBridgeNightProgram(c);
}

export function* assembleArchBridgesSteps(entry,configurations,{groundAt,material,archRibMaterial=material,deckRailMaterial=null,hour,weather}={}, {sliced=true}={}){
 const evidence=[];
 let resolvedDeckRailMaterial=deckRailMaterial&&deckRailMaterial!==material?deckRailMaterial:null;
 if(!resolvedDeckRailMaterial&&hour!==undefined&&archRibMaterial!==material&&typeof material?.clone==='function'){
  resolvedDeckRailMaterial=material.clone();
  resolvedDeckRailMaterial.userData={...resolvedDeckRailMaterial.userData,estimated:true,archDeckRailAutoCloned:true};
  resolvedDeckRailMaterial.emissive?.setHex?.(0xffbf75);
  if('emissiveIntensity' in resolvedDeckRailMaterial)resolvedDeckRailMaterial.emissiveIntensity=0;
 }
 const nightAccent=hour===undefined?null:applyArchBridgeNightAccent({archRibMaterial:archRibMaterial!==material?archRibMaterial:null,deckRailMaterial:resolvedDeckRailMaterial},{hour,weather});
 for(const c of configurations){
  const road=entry.roads.find(r=>String(r.id)===c.hostRoad&&r.bridge);if(!road)continue;
  const {parts,layout,reflectionSegments}=yield* createArchBridgePartsSteps(road,entry,c,{groundAt},{sliced});
  if(sliced)yield;
  if(archRibMaterial!==material)(entry.archReflectionSegments??=[]).push(...reflectionSegments);
  const ribs=parts.filter(p=>p.kind==='arch-rib');
  const loadedSpans=[...new Set(ribs.map(p=>p.span))];
  const litRibs=archRibMaterial===material?[]:[...new Set(ribs.map(p=>p.span+':'+p.rib))];
  for(const p of parts){
   const partMaterial=p.kind==='arch-rib'?archRibMaterial:(resolvedDeckRailMaterial&&p.kind==='spandrel-arch'?resolvedDeckRailMaterial:material);
   const mesh=new THREE.Mesh(p.geometry,partMaterial);mesh.name=p.id;mesh.castShadow=mesh.receiveShadow=true;walkSolid(mesh,{id:p.id,kind:p.kind,mode:'profiled-solid'});entry.group.add(mesh);
  }
  evidence.push({id:c.id,role:'source-arch-bridge',sourceKey:'way/'+c.hostRoad,source:c.source,estimated:true,independentMeasurement:false,basis:c.basis,scope:c.scope,spanCount:layout.spans.length,loadedSpans,litRibs,loadedSpanCount:loadedSpans.length,litRibCount:litRibs.length,spanScale:layout.scale,supportStations:layout.supports,springDrops:layout.springDrops,clearanceAdaptation:{stationAdjustments:c.stationAdjustments,supportRiseLimits:c.supportRiseLimits,pierLegOffsets:c.pierLegOffsets,sectionTaper:c.sectionTaper,basis:c.clearanceBasis},nightProgram:resolveBridgeNightProgram(c),...(nightAccent?{nightAccent}:{}),parts:parts.length,piers:parts.filter(p=>p.kind==='bridge-pier').map(({id,station,top,bottom})=>({id,station,top,bottom}))});
 }
 if(resolvedDeckRailMaterial)entry.archBridgeDeckRailMaterial=resolvedDeckRailMaterial;
 if(nightAccent&&archRibMaterial!==material)entry.archBridgeNightAccent=nightAccent;
 entry.surfaceEvidence??=[];entry.surfaceEvidence.push(...evidence);return evidence;
}

export function assembleArchBridges(entry,configurations,options={}){
 return assembleArchBridgesSteps(entry,configurations,options,{sliced:false}).next().value;
}
