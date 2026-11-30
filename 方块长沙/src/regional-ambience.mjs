import {createPlanarIndex} from './planar-index.mjs';
import {waterHeightAt} from './water-bodies.mjs';

// Mapped extents are facts. Audible reach, levels and time response are artistic
// estimates, shared across places; these are not Changsha field recordings.
export const AMBIENCE_RULES=Object.freeze({greenReach:24,roadReach:85,waterReach:32,verticalReach:8,nightRoad:.58});
const clamp=v=>Math.max(0,Math.min(1,v)),smooth=v=>{v=clamp(v);return v*v*(3-2*v);};

export function footstepSurface(support,road) {
 const material=(support?.surface??support?.material??road?.material??road?.band?.profile?.texture??'').toString().toLowerCase();
 if(/wood|timber|plank|boardwalk/.test(material)||(!material&&support?.kind==='elevated-walkway')||(!support&&road?.bridge&&!/asphalt|concrete/.test(material)))return 'wood';
 if(/asphalt|tarmac/.test(material))return 'asphalt';
 if(/grass|earth|dirt|gravel|sand|soil/.test(material))return 'grass';
 return support||road?'stone':'grass';
}

export function acousticEnclosure(shelter, historicAlley = false) {
 return shelter==='interior'?1:shelter==='bridge'?.67:historicAlley?.42:0;
}

export function passingTrafficSound(vehicle, player) {
 if(!vehicle||vehicle.speed<=2)return null;
 const dx=vehicle.x-player.x,dz=vehicle.z-player.z,distance=Math.hypot(dx,dz);
 const weight=activityFalloff(dx,vehicle.y-player.y,dz,14,4);
 if(!weight)return null;
 const approach=-(dx*Math.sin(vehicle.yaw)+dz*Math.cos(vehicle.yaw))/Math.max(1,distance);
 return {gain:.055*weight*clamp(vehicle.speed/9),frequency:520+135*approach+200*weight,
  pan:Math.max(-1,Math.min(1,(dx*Math.cos(player.yaw)+dz*Math.sin(player.yaw))/Math.max(4,distance)))*.8};
}
export function activityFalloff(dx,dy,dz,radius,height){
 const horizontal=dx*dx+dz*dz,vertical=Math.abs(dy);
 if(horizontal>=radius*radius||vertical>=height)return 0;
 return smooth(1-Math.sqrt(horizontal)/radius)*smooth(1-vertical/height);
}
export function nearbyNpcDensity(player,npcs){
 let density=0;
 for(let i=0;i<npcs.length&&i<40;i++){
  const p=npcs[i].root.position;
  density+=activityFalloff(p.x-player.x,p.y-player.y,p.z-player.z,26,4);
 }
 return Math.min(1,density/6);
}
function inside(x,z,ring){let yes=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const[a,b]=ring[i],[c,d]=ring[j];if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)yes=!yes;}return yes;}
function nearestEdge(x,z,points,closed=false){
 let best={distance:Infinity};
 for(let i=1;i<points.length+(closed?1:0);i++){
  const a=points[i-1],b=points[i%points.length],dx=b[0]-a[0],dz=b[1]-a[1];
  const t=clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1));
  const px=a[0]+t*dx,pz=a[1]+t*dz,distance=Math.hypot(x-px,z-pz);
  if(distance<best.distance)best={x:px,z:pz,distance};
 }
 return best;
}
function polygonInfluence({x,y,z},record,rules,includeTarget=false){
 const inOuter=inside(x,z,record.polygon),holes=record.holes??[];
 const hole=holes.find(ring=>inside(x,z,ring)),within=inOuter&&!hole;
 let edge=within&&!includeTarget?null:nearestEdge(x,z,hole??record.polygon,true);
 if(within&&includeTarget)for(const ring of holes){
  const candidate=nearestEdge(x,z,ring,true);
  if(candidate.distance<edge.distance)edge=candidate;
 }
 let weight=smooth(1-(within?0:edge.distance)/record.reach);
 if(record.kind==='water')weight*=smooth(1-Math.abs(y-waterHeightAt(record.water,x,z))/rules.verticalReach);
 return {weight,edge};
}

export function citizenScenery(position,entries,rules=AMBIENCE_RULES){
 let bestWater=null,bestGreen=null,region='street';
 for(const entry of entries)for(const record of entry.ambienceRegions?.query(position.x,position.z)??[]){
  if(!record.polygon)continue;
  const {weight,edge}=polygonInfluence(position,record,rules,true);
  if(weight<=(record.kind==='water'?.45:.55))continue;
  if(record.kind==='water'){
   region='waterfront';
   if(!bestWater||weight>bestWater.weight||weight===bestWater.weight&&record.id<bestWater.id)bestWater={weight,edge,id:record.id};
  }else{
   if(region==='street')region='park';
   if(!bestGreen||weight>bestGreen.weight||weight===bestGreen.weight&&record.id<bestGreen.id)bestGreen={weight,edge,id:record.id};
  }
 }
 const edge=(bestWater??bestGreen)?.edge;
 return {region,target:edge&&edge.distance>=.25?{x:edge.x,z:edge.z}:null};
}
export function createAmbienceRegions(entry,data,rules=AMBIENCE_RULES){
 const records=[];
 for(const a of data.landuse??[])if(/^(park|garden|forest|wood|grass|recreation_ground)$/.test(a.kind)&&a.polygon?.length>=3)records.push({kind:'green',sourceKey:a.sourceKey,polygon:a.polygon,holes:a.holes??[],reach:rules.greenReach});
 for(const a of entry.water??[])if(a.polygon?.length>=3)records.push({kind:'water',sourceKey:a.sourceKey,polygon:a.polygon,holes:a.holes??[],water:a,reach:rules.waterReach});
 for(const a of entry.roads??[])if(/^(primary|secondary|tertiary|residential|unclassified|living_street|service|primary_link|secondary_link|tertiary_link)$/.test(a.kind)&&!a.tunnel&&a.points.length>1)records.push({kind:'road',sourceKey:a.sourceKey??'way/'+a.id,points:a.points.map(p=>[p.x,p.z]),road:a,reach:rules.roadReach,halfWidth:(a.width??5)/2});
 for(let i=0;i<records.length;i++)records[i]={...records[i],id:`${entry.key}:${records[i].kind}:${records[i].sourceKey}:${i}`,owner:entry.key};
 let index=createPlanarIndex(records,r=>{const points=r.polygon??r.points,pad=r.reach+(r.halfWidth??0);return{minX:Math.min(...points.map(p=>p[0]))-pad,maxX:Math.max(...points.map(p=>p[0]))+pad,minZ:Math.min(...points.map(p=>p[1]))-pad,maxZ:Math.max(...points.map(p=>p[1]))+pad};},{cellSize:64});
 return{query:(x,z)=>index?.query(x,z)??[],evidence:()=>({owner:entry.key,records:records.length,byKind:Object.fromEntries(['green','water','road'].map(k=>[k,records.filter(r=>r.kind===k).length])),disposed:!index}),dispose(){index=null;records.length=0;}};
}
export function regionalAmbience(player,entries,{support=null,time='day',rules=AMBIENCE_RULES,trafficActivity,npcDensity,weather='clear',underBridge=false}={}){
 const weights={green:0,road:0,water:0},contributors={};
 for(const entry of entries)for(const r of entry.ambienceRegions?.query(player.x,player.z)??[]){
  let value=r.polygon?polygonInfluence(player,r,rules).weight
   :smooth(1-Math.max(0,nearestEdge(player.x,player.z,r.points).distance-r.halfWidth)/r.reach);
  if(r.kind==='road'){
   let best=Infinity,y=player.y;for(let i=1;i<r.road.points.length;i++){const a=r.road.points[i-1],b=r.road.points[i],dx=b.x-a.x,dz=b.z-a.z,t=clamp(((player.x-a.x)*dx+(player.z-a.z)*dz)/(dx*dx+dz*dz||1)),dist=Math.hypot(player.x-a.x-t*dx,player.z-a.z-t*dz);if(dist<best){best=dist;y=a.y+t*(b.y-a.y);}}
   value*=smooth(1-Math.abs(player.y-y)/rules.verticalReach);
  }
  if(value>weights[r.kind]||(value>0&&value===weights[r.kind]&&r.id<(contributors[r.kind]?.id??''))){weights[r.kind]=value;contributors[r.kind]={id:r.id,owner:r.owner,sourceKey:r.sourceKey,weight:value};}
 }
 const interior=support?.acoustics?.enclosure==='interior',outside=interior?.08:1;
 const mix={air:(.28+.30*weights.green+.20*weights.water)*outside,foliage:.65*weights.green*outside,road:weights.road*(time==='night'?rules.nightRoad:1)*(interior?.16:1),water:weights.water*.45*outside,room:interior?.75:0};
 const hasTraffic=Number.isFinite(trafficActivity)&&trafficActivity>=0&&trafficActivity<=1;
 const legacyRoad=mix.road;
 if(hasTraffic)mix.road*= (0.75+0.25*trafficActivity)*(time==='sunset'?.9:1);
 if(Number.isFinite(npcDensity)&&npcDensity>=0&&npcDensity<=1)mix.crowd=npcDensity*(time==='night'?.35:time==='sunset'?.8:1)*outside;
 const scene={version:1,time,enclosure:interior?'interior':'outdoor',spaceId:interior?support.id:null,label:interior?'室内与地下通道':weights.water>.45?'滨水':weights.green>.55?'公园绿地':weights.road>.2?'城市街道':'室外',weights,mix,contributors,basis:'mapped geometry + explicit model support enclosure; sound mix and reach estimated'};
 if(weather==='rain'||weather==='mist'){
  scene.weather=weather;
  mix.rain=weather==='rain'?(interior?.08:underBridge?.35:1):0;
 }
 if(hasTraffic)scene.legacyRoad=legacyRoad;
 return scene;
}
