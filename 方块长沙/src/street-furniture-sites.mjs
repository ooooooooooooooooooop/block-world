import {roadStation} from './road-sections.mjs';
import {inPolygon,pathDistance} from './wuyi-site.mjs';
import {resolveEnvironmentObject} from './environment-objects.mjs';

export const FURNITURE_EXCLUSIONS=Object.freeze([{id:'ifs-open-west-forecourt',kind:'lamp',layer:'ground',polygon:[[-2860,350],[-2818,350],[-2818,515],[-2860,515]],source:'https://www.hunantoday.cn/news/xhn/202205/14540018.html',basis:'Open completed forecourt has no lamp posts; polygon fitted to existing frontage, not surveyed'}]);
export function furniturePlacementAllowed(record,regions=FURNITURE_EXCLUSIONS){return!regions.some(r=>r.kind===record.kind&&r.layer===(record.layer??'ground')&&inPolygon(record.x,record.z,r.polygon));}

// Station and lateral offset are measured along a path, independent of tessellation.
export function furnitureAtStation(path,{id,kind,station,side=1,clearance=.6,dimensions={},...rest},heightAt,definitions={}){
 if(!Number.isFinite(station)||station<0||![-1,1].includes(side)||!(clearance>=0)||!Number.isFinite(clearance)||!(path.width>0)||path.points.length<2)throw new RangeError('Invalid furniture station');
 const total=path.points.slice(1).reduce((n,p,i)=>n+Math.hypot(p.x-path.points[i].x,p.z-path.points[i].z),0);if(station>total)throw new RangeError('Furniture station beyond path');
 const d=resolveEnvironmentObject({id,kind,x:0,z:0,...rest,dimensions},definitions).dimensions,p=roadStation(path.points,null,station),depth=kind==='bench'?d.depth:d.poleWidth,offset=side*(path.width/2+clearance+depth/2),x=p.x+p.nx*offset,z=p.z+p.nz*offset,y=heightAt(x,z);if(!Number.isFinite(y))throw new RangeError('Furniture station has no ground');
 return{id,kind,...rest,dimensions,x,y,z,yaw:Math.atan2(-p.tz,p.tx)+(side<0?Math.PI:0),layout:{pathId:path.id,station,side,clearance,offset,layer:'ground',basis:'Photo-informed path-side relation; georeferenced reconstruction estimate'}};
}
const source='https://www.archina.com/index.php?a=show&g=works&id=5230&m=index',sourceKey='way/756634143';
const controls=[[-6865,-4545],[-6860,-4530],[-6850,-4515],[-6830,-4500],[-6820,-4480]];
export function streetFurnitureSite(entry,data,heightAt,definitions={}){
 const park=(data.landuse??[]).find(p=>p.sourceKey===sourceKey);if(!park)return{roads:[],objects:[],suppressesProxy:()=>false};
 const points=[];for(let i=1;i<controls.length;i++){const a=controls[i-1],b=controls[i],length=Math.hypot(b[0]-a[0],b[1]-a[1]),count=Math.ceil(length/4);for(let j=0;j<count;j++){const t=j/count,x=a[0]+(b[0]-a[0])*t,z=a[1]+(b[1]-a[1])*t;points.push({x,y:heightAt(x,z),z});}}const[x,z]=controls.at(-1);points.push({x,y:heightAt(x,z),z});
 if(points.some(p=>!Number.isFinite(p.y)||!inPolygon(p.x,p.z,park.polygon)))throw new RangeError('Furniture reconstruction leaves its source park');
 const path={id:'bafang-photo-west-garden',name:'八方公园照片重建局部步道',kind:'footway',width:2.8,walkable:true,authored:true,elevationMode:'ground',widthSource:'photo-estimate',sourceTags:{highway:'footway',surface:'paving_stones'},sourceKey,source:{state:'photo-informed-estimate',url:source,observedPeriod:'2017 completed / 2020 published',basis:'Source park boundary; path geometry and fixture coordinates reconstructed, not independently located in photos'},points};
 const specs=[{id:'bafang:paired-bench:1',kind:'bench',variant:'park-armrest-bench',station:38},{id:'bafang:paired-bench:2',kind:'bench',variant:'park-armrest-bench',station:40.5},{id:'bafang:stone-seat:1',kind:'bench',variant:'stone-seat-wall',station:13,side:-1,dimensions:{length:3.2}},{id:'bafang:stone-seat:2',kind:'bench',variant:'stone-seat-wall',station:65,side:-1,dimensions:{length:4.2}},...[[8,'park-curved-arm'],[29,'park-straight-arm'],[57,'park-curved-arm'],[78,'park-straight-arm']].map(([station,variant],i)=>({id:'bafang:lamp:'+(i+1),kind:'lamp',variant,station,side:1,clearance:.4}))];
 const all=specs.map(s=>furnitureAtStation(path,{...s,formSource:{state:'photo-observed-form',source,explanation:'Bafang completed photographs; all metric dimensions estimated'},source:{...path.source,positionBasis:'station along photo-reconstructed path'}},heightAt,definitions)),owned=o=>o.x>=entry.originX&&o.x<entry.originX+1024&&o.z>=entry.originZ&&o.z<entry.originZ+1024;
 return{roads:[{...path,points:path.points.map(p=>[p.x,p.y,p.z])}],objects:all.filter(owned),source:park.sourceKey,suppressesProxy:(x,z,radius=0)=>pathDistance(x,z,{points:points.map(p=>[p.x,p.z])})<path.width/2+radius+1.5||all.some(o=>Math.hypot(x-o.x,z-o.z)<(o.kind==='bench'?(o.dimensions.length??1.8)/2+.8:.5)+radius)};
}
