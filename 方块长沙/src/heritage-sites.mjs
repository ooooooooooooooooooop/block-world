import * as THREE from 'three';
import {createBuildingLevels} from './building-levels.mjs';
import {createCirculation,renderCirculation,renderOpenGuard,stairStation} from './circulation.mjs';
import {createTianxinPavilion,landmarkPrism} from './landmarks.mjs';
import {boundarySegment} from './space-boundaries.mjs';
import {rectangleFrame} from './building-roofs.mjs';
import {SCENIC_HERITAGE_BINDINGS,scenicHeritageSites} from './scenic-sites.mjs';
import {COMPOUND_BINDINGS,compoundSitesForEntry} from './scenic-compounds.mjs';
import {terrainFootprintRange} from './city-surfaces.mjs';
import {poiObjectId} from './place-bindings.mjs';
import {ORANGE_SOUTH_TIP_SITES} from './orange-south-tip.mjs';
import {ORANGE_MID_NORTH_SITES,orangeMidNorthSites} from './orange-mid-north.mjs';
import {ORANGE_TIP_LOCALITY,orangeTipLocality} from './orange-tip-locality.mjs';
import {regionContains} from './surface-openings.mjs';

export const MEMORIAL_FACADES = Object.freeze({
 'way/1561869870': {
  name:'贾谊故居', description:'贾谊在西汉任长沙王太傅。太平街上的故居纪念这段历史。',
  approach:{x:-3314.1374884034035,y:47.74261242145722,z:443.77956521193977},
  trim:0x582e23, plaque:0x47332b,
 },
 'way/1527129546': {
  name:'航务局旧址', description:'这里是招商局湘潭分公司长沙办事处旧址，留有湘江沿岸航运业的历史印记。',
  approach:{x:-3370.6521322726608,y:45.22461436983755,z:402.00357356827783},
  trim:0x887963, plaque:0x634d36,
 },
});

function buildingPolygonClearance(bounds, skip, px, pz) {
 let minDist = Infinity;
 for (const {other,minX,maxX,minZ,maxZ,pad} of bounds) {
  if (other === skip || Math.max(minX-px,px-maxX,minZ-pz,pz-maxZ)>minDist+pad) continue;
  if (regionContains(other, px, pz)) return 0;
  const ring = other.polygon;
  for (let i = 0; i < ring.length; i++) {
   const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
   const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
   const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
   const d = Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
   if (d < minDist) minDist = d;
  }
 }
 return minDist;
}

export function memorialFacadesForEntry(entry, buildings, heightAt) {
 if(!buildings.some(building=>MEMORIAL_FACADES[building.assetSource?.key]))return [];
 const bounds=[];
 for(const other of buildings){
  if(!(other.polygon?.length>=3))continue;
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity,pad=1e-8;
  const ring=other.polygon;
  for(let i=0;i<ring.length;i++){
   const [x,z]=ring[i], [nextX,nextZ]=ring[(i+1)%ring.length];
   minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
   const longest=Math.max(Math.abs(nextX-x),Math.abs(nextZ-z));
   if(longest>0)pad=Math.max(pad,1e-8+1e-8/longest);
  }
  // Match the tolerance of the ring boundary test before pruning candidates.
  bounds.push({other,minX,maxX,minZ,maxZ,pad});
 }
 return buildings.flatMap(building=>{
  const sourceKey=building.assetSource?.key, recipe=MEMORIAL_FACADES[sourceKey];
  if(!recipe)return [];
  const ring=building.polygon;
  const centre=ring.reduce((sum,[x,z])=>[sum[0]+x/ring.length,sum[1]+z/ring.length],[0,0]);
  const jiayi=sourceKey==='way/1561869870';
  const offset=jiayi?.18:.045;
  const candidates=[];
  for(let i=0;i<ring.length;i++){
   const [ax,az]=ring[i],[bx,bz]=ring[(i+1)%ring.length],length=Math.hypot(bx-ax,bz-az);
   if(length<3)continue;
   const ux=(bx-ax)/length,uz=(bz-az)/length;
   const mx=(ax+bx)/2,mz=(az+bz)/2;
   const side=Math.sign((mx-centre[0])*-uz+(mz-centre[1])*ux)||1;
   const nx=-uz*side,nz=ux*side;
   const tApproach=Math.max(1.35,Math.min(length-1.35,(recipe.approach.x-ax)*ux+(recipe.approach.z-az)*uz));
   const samples=[tApproach];
   const steps=Math.max(1,Math.ceil((length-2.7)/1.6));
   for(let k=0;k<=steps;k++)samples.push(1.35+(length-2.7)*k/steps);
   for(const t of samples){
    const px=ax+t*ux,pz=az+t*uz;
    const fx=px+nx*offset,fz=pz+nz*offset;
    const approachDist=Math.hypot(px-recipe.approach.x,pz-recipe.approach.z);
    for(const standoff of [2.2,2.6,3.1,1.7]){
     const sx=fx+nx*standoff,sz=fz+nz*standoff;
     const centerClear=buildingPolygonClearance(bounds,building,sx,sz);
     const leftClear=buildingPolygonClearance(bounds,building,sx-ux*1.35,sz-uz*1.35);
     const rightClear=buildingPolygonClearance(bounds,building,sx+ux*1.35,sz+uz*1.35);
     const midClear=buildingPolygonClearance(bounds,building,fx+nx*standoff*.5,fz+nz*standoff*.5);
     const lateralClear=Math.min(leftClear,rightClear);
     const viewClear=Math.min(centerClear,lateralClear,midClear);
     // Prefer an unobstructed viewing pocket near the public approach with room on both sides.
     const openBonus=Math.min(viewClear,2.4)*3.2+Math.min(centerClear,3.0)*.9;
     const pinchPenalty=viewClear<1.2?(1.2-viewClear)*10:0;
     const standoffScore=-Math.abs(standoff-2.5)*.65;
     const score=openBonus-pinchPenalty+standoffScore-approachDist*.55;
     candidates.push({x:fx,z:fz,ux,uz,nx,nz,spot:{x:sx,z:sz},standoff,centerClear,lateralClear,viewClear,approachDist,score});
    }
   }
  }
  candidates.sort((a,b)=>b.score-a.score);
  const chosen=candidates[0];
  if(!chosen)return [];
  const {x,z,ux,uz,spot,standoff,centerClear,lateralClear,viewClear}=chosen;
  const y=jiayi?heightAt(spot.x,spot.z):entry.buildingBases?.get(String(building.id))??heightAt(spot.x,spot.z);
  if(!Number.isFinite(y))return [];
  const viewYaw=Math.atan2(-(x-spot.x),-(z-spot.z));
  return [{...recipe,id:'memorial:'+sourceKey,sourceKey,kind:'memorial',x,y,z,
   yaw:Math.atan2(-uz,ux),viewYaw,spots:[recipe.approach,{...spot,yaw:viewYaw}],
   clearance:{standoff,center:centerClear,lateral:lateralClear,min:viewClear},
   estimated:true,curated:true,
   basis:'依附 OSM 建筑足迹，立面与铭牌按场景估算。'}];
 });
}

// The retained north gate predates the current road grading. Keep its mapped
// footprint and pier bases, and refit the existing upper assembly to the road.
export function fitTaipingNorthGate(entry, surfaceAt) {
 const site=entry.heritageSites?.find(s=>s.id==='taiping-historic-street'&&s.owner===entry.key);
 if(!site)return null;
 const {frame,centreClearWidthEstimated,centreClearHeightEstimated}=site.claims.gate;
 const [x,z]=frame.centre,[ux,uz]=frame.u,[vx,vz]=frame.v,half=centreClearWidthEstimated/2;
 const floor=Math.max(...[-1,0,1].flatMap(v=>Array.from({length:25},(_,i)=>{
  const u=half*(i/12-1);
  return surfaceAt(x+ux*u+vx*v,z+uz*u+vz*v,site.baseY)??site.baseY;
 })));
 const inGate=([px,pz])=>Math.abs((px-x)*vx+(pz-z)*vz)<1.11&&Math.abs((px-x)*ux+(pz-z)*uz)<7;
 const isGateShell=shell=>shell.regions.every(r=>r.polygon.every(inGate));
 const lowestBeam=Math.min(...site.shells.filter(s=>isGateShell(s)&&s.from>site.baseY+2).map(s=>s.from));
 const lift=Math.max(0,floor+3.48-lowestBeam);
 const sourceKey=site.claims.gate.key;
 const raise=shape=>({...shape,from:shape.from+lift,to:shape.to+lift,sourceKey});
 site.shells=site.shells.map(shell=>{
  if(!isGateShell(shell))return shell;
  if(shell.from>site.baseY+2)return raise(shell);
  return {...shell,sourceKey,to:shell.to>site.baseY+2?shell.to+lift:shell.to};
 });
 site.columns=site.columns.map(column=>inGate(column.point)?raise(column):column);
 site.roofs=site.roofs.map(roof=>roof.sourceKey===site.claims.gate.key?raise(roof):roof);
 site.signs=(site.signs??[]).map(sign=>inGate(sign.point)?{...sign,y:sign.y+lift,sourceKey}:sign);
 site.independentGate={sourceKey,name:'太平街北口牌坊'};
 return {floor,beamBottom:site.baseY+centreClearHeightEstimated+lift,lift};
}

const AIWAN_SOURCE='https://whhlyt.hunan.gov.cn/ggwh/201408/t20140804_5430585.html';
const DUFU_SOURCE='https://www.csudgroup.com/portal/article/index/navId/59/id/2589/cid/43.html';
const APPEARANCE={
 aiwan:{frontAxis:'u',infill:'painted-lattice',ceiling:true,palette:{roof:0x729a80,wood:0x8a3c32,soffit:0xc8d6cd,stone:0xe0e3dc,masonry:0xd1cbbf,wall:0xd3d9d0,dark:0x34443d,lattice:0xb8ccc2,gold:0xdac580},basis:'Official east/west plaques and painted caisson ceiling; 2021 restored and 2026 official multi-season photographs. Colours and coffer pattern are editable reference estimates, not measured albedos or an exact painting.'},
 dufu:{frontAxis:'v',infill:'pale-panel',ceiling:true,palette:{roof:0x505a59,wood:0x4d312c,soffit:0x9e9788,stone:0xd6d2c7,masonry:0x9b968a,floor:0xbcb6aa,wall:0xded9ce,dark:0x313632,lattice:0xb2b6ad,gold:0xd4b878},basis:'2022 side, 2023 street/river and 2024 operator entry views: dark timber/tile, warm granite plinth/terrace paving, and pale carved balustrades/infill; dates retained per image. Interior-facing soffit treatment is a simplified visible construction estimate.'}
};
export const HERITAGE_BINDINGS=Object.freeze({
 ...Object.fromEntries(ORANGE_SOUTH_TIP_SITES.map(site=>[site.id,site])),
 ...Object.fromEntries(ORANGE_MID_NORTH_SITES.map(site=>[site.id,site])),
 [ORANGE_TIP_LOCALITY.id]:ORANGE_TIP_LOCALITY,
 aiwan:Object.freeze({id:'aiwan-pavilion',objectId:'osm:node/4394591392',poiId:'cs-prd-4bedd46839',name:'爱晚亭',sourceKeys:[],observation:{offset:{x:20,z:0},source:'artifacts/experience-layout-r101/layout.json#B1'},source:AIWAN_SOURCE,photo:'https://www.hunan.gov.cn/hnszf/hnyw/jdt2/202110/t20211002_20704681.html'}),
 dufu:Object.freeze({id:'dufu-pavilion',objectId:'osm:way/1304229071',poiId:'cs-prd-8fd28c3acb',name:'杜甫江阁',mainSourceKeys:['way/1304229071','way/1304229072','way/1304229073','way/1554827506'],sourceKeys:['way/1304229071','way/1304229072','way/1304229073','way/1554827506','way/1554824410','way/1554824408','way/1554824409'],publicRealmSourceKey:'way/1555181677',observation:{offset:{x:35,z:0},approach:{x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504},graphNode:12097223136,source:'East forecourt edge of OSM pedestrian way/1555181677, facing the pavilion. Camera offset estimated from source geometry.'},source:DUFU_SOURCE,photo:'https://www.csudgroup.com/portal/article/index/navId/62/id/1730/cid/45.html'})
});
export const HERITAGE_SOURCE_KEYS=new Set([...Object.values(HERITAGE_BINDINGS),...Object.values(SCENIC_HERITAGE_BINDINGS),...COMPOUND_BINDINGS].flatMap(b=>b.sourceKeys));
export const HERITAGE_POI_IDS=new Set([...Object.values(HERITAGE_BINDINGS),...Object.values(SCENIC_HERITAGE_BINDINGS),...COMPOUND_BINDINGS].map(b=>b.poiId));
export function heritageBindingForPoi(poi){
 const id=poiObjectId(poi);return [...Object.values(HERITAGE_BINDINGS),...Object.values(SCENIC_HERITAGE_BINDINGS),...COMPOUND_BINDINGS].find(b=>(b.poiId&&b.poiId===poi.id)||b.objectId===id||b.sourceKeys.some(key=>'osm:'+key===id))??null;
}
const localPoint=(frame,x,z)=>{const dx=x-frame.centre[0],dz=z-frame.centre[1];return[dx*frame.u[0]+dz*frame.u[1],dx*frame.v[0]+dz*frame.v[1]];};
const worldPoint=(frame,x,z)=>({x:frame.centre[0]+frame.u[0]*x+frame.v[0]*z,z:frame.centre[1]+frame.u[1]*x+frame.v[1]*z});
const rectangle=(frame,u,v)=>[[-u,-v],[u,-v],[u,v],[-u,v]].map(p=>{const w=worldPoint(frame,...p);return[w.x,w.z];});
const levels=(id,points)=>createBuildingLevels({id:id+'-visual-levels',ownerId:HERITAGE_BINDINGS[id].objectId,datum:'public-floor',dimensionsEstimated:true,metricBasis:'Visible exterior bands calibrated to primary photographs; not a claim of surveyed storey elevations',points:points.map(([id,elevationMeters,kind='cap'])=>({id,elevationMeters,kind,...(id==='public-floor'?{displayName:'公共平台'}:{})}))});

// Exact source identity chooses the adapter. An attraction name never invents
// another building. Raw source heights/floor counts remain separate claims.
export function heritageSitesForEntry(entry,data,pois,heightAt){
 const sites=[];
const mount=(site,polygon)=>{const region={polygon,holes:[]},terrain=terrainFootprintRange(region,entry,heightAt);return{...site,appearance:site.appearance??(site.objectId===HERITAGE_BINDINGS.aiwan.objectId?APPEARANCE.aiwan:APPEARANCE.dufu),platform:{region,bottomY:Math.min(terrain.minY-.06,(site.sharedLanding?.floorY??terrain.maxY+.4)-.4),mountY:(site.sharedLanding?.floorY??terrain.maxY+.4)-.4,topY:site.sharedLanding?.floorY??terrain.maxY+.4,terrain},worldPoint:(x,z)=>worldPoint(site.frame,x,z)};};
 const aiwan=pois.find(p=>p.id===HERITAGE_BINDINGS.aiwan.poiId)??pois.find(p=>heritageBindingForPoi(p)?.id===HERITAGE_BINDINGS.aiwan.id);
 if(aiwan?.world&&Math.floor(aiwan.world.x/entry.terrain.size)===entry.ix&&Math.floor(aiwan.world.z/entry.terrain.size)===entry.iz){
  const frame={centre:[aiwan.world.x,aiwan.world.z],u:[1,0],v:[0,1]},side=6.23,site={...HERITAGE_BINDINGS.aiwan,poiId:aiwan.id,frame,shape:'open-double-pyramid',columnSpan:side,
   claims:{selected:{heightMeters:12,outerColumns:4,innerColumns:4,columnSpanMeters:side,plinthMeters:.4,source:AIWAN_SOURCE},alternatives:[{areaM2:50,source:AIWAN_SOURCE},{areaM2:100,source:'https://sdaj.hunan.gov.cn/sdaj/ggfw/hnts/lyzy/202105/t20210510_16528293.html'}],decision:'The stated side is used for the column square; area scope/orientation differ between articles. Roof, terrace and inner-column sizes are photo estimates.'},
   levels:levels('aiwan',[['public-floor',0,'floor'],['lower-eave',4.65],['upper-wall',6.5],['upper-eave',8.1],['roof-top',11.6]]),
   roofs:[{id:'lower',halfU:5,halfV:5,from:'lower-eave',to:'upper-wall',innerU:1.85,innerV:1.85,cornerLift:.85},{id:'upper',halfU:3.25,halfV:3.25,from:'upper-eave',to:'roof-top',innerU:0,innerV:0,cornerLift:.65}],
   port:{side:'west',width:2.4},publicPath:{axis:'x',offset:0,halfLength:3.4,width:2.4},dimensionsEstimated:['roof extents','inner column span','terrace extent','orientation','visual band elevations','unmeasured terrain datum']};
  sites.push(mount(site,rectangle(frame,3.65,3.65)));
 }
 const parts=HERITAGE_BINDINGS.dufu.mainSourceKeys.map(key=>data.buildings?.find(b=>b.assetSource?.key===key));
 if(parts.some(Boolean)){
  if(parts.some(p=>!p))throw new RangeError('Incomplete Du Fu source assembly: keep all source parts in their owning chunk');
  const frames=parts.slice(1).map(p=>rectangleFrame(p.polygon));if(frames.some(f=>!f))throw new RangeError('Du Fu roof source is no longer rectangular; review the binding');
  const frame=frames[0],roofs=frames.map((f,i)=>({id:['lower','middle','upper'][i],halfU:f.halfU,halfV:f.halfV,centre:localPoint(frame,...f.centre),sourceKey:parts[i+1].assetSource.key,from:['lower-eave','middle-eave','upper-eave'][i],to:['lower-throat','middle-throat','roof-top'][i],innerU:i<2?frames[i+1].halfU*.77:f.halfU*.70,innerV:i<2?frames[i+1].halfV*.77:0,cornerLift:i<2?.75:.6,gable:i===2}));
  const site={...HERITAGE_BINDINGS.dufu,poiId:pois.find(p=>heritageBindingForPoi(p)?.id===HERITAGE_BINDINGS.dufu.id)?.id??HERITAGE_BINDINGS.dufu.poiId,frame,shape:'enclosed-three-eaves',roofs,
   levels:levels('dufu',[['public-floor',0,'floor'],['base-balcony',4.6,'terrace'],['lower-eave',10.4],['lower-throat',14.2],['middle-eave',18.8],['middle-throat',22.1],['upper-eave',25.6],['roof-top',31.6]]),
   claims:{selected:{heightMeters:32,storeys:7,source:DUFU_SOURCE},alternatives:[{heightMeters:33,source:'https://whhlyt.hunan.gov.cn/whhlyt/news/sxxw/201909/t20190910_5475088.html'}],rawParts:parts.map(p=>({key:p.assetSource.key,height:p.height,structure:p.structure,source:'https://www.openstreetmap.org/'+p.assetSource.key})),decision:'Current operator total height is selected; seven storeys are not seven visible roofs. Three eave extents retain actual source part rectangles. Exterior band heights are estimates from photographs, without invented upper-floor access.'},
   port:{side:'east',width:3.6},publicPath:{axis:'x',offset:frame.halfV-2.8,halfLength:frame.halfU-2.8,width:2.4},dimensionsEstimated:['exterior band elevations','enclosure inset','door and column bays','terrace datum from unmeasured DEM'],publicSource:'https://www.csudgroup.com/portal/article/index/navId/59/id/2595/cid/43.html'};
  const galleryRecipes=[{id:'north-gallery',sourceKey:'way/1554824410',path:[[-3620.98,1267.04],[-3620.98,1250.1],[-3608.8,1250.1],[-3605.2,1246.3],[-3601.1,1243.4],[-3597.4,1241.8],[-3597.4,1237.0]]},{id:'south-gallery',sourceKey:'way/1554824408',path:[[-3622.77,1299.9],[-3623.0,1311.3],[-3628.8,1316.6],[-3629.0,1326.0],[-3620.3,1326.0],[-3620.3,1343.0],[-3621.4,1360.0]]},{id:'south-pavilion',sourceKey:'way/1554824409',path:[[-3620.3,1343.0],[-3606.0,1343.6],[-3604.2,1343.6]],jointParent:'south-gallery'}];
  site.annexes=galleryRecipes.map(recipe=>{const source=data.buildings.find(b=>b.assetSource?.key===recipe.sourceKey);if(!source)throw new RangeError('Missing exact gallery source: '+recipe.sourceKey);return{...recipe,polygon:source.polygon.map(p=>[...p]),source:'https://www.openstreetmap.org/'+recipe.sourceKey,sourceTags:{...source.assetSource.tags},sourceHeight:source.height,guard:true,roof:{eave:3.4,rise:1.4,halfSpan:recipe.id==='south-pavilion'?3.3:2.4},routeWidth:1.5,estimated:true,basis:'2022 gallery and 2024 operator photographs with exact source outline; common public floor is an authored estimate, layer=1 is not a measured elevation'};});
  site.externalPorts=[{id:'north-gallery-entry',width:2.4,roadFrom:[-3586.9,1240.85],approach:[[-3588.2,1230.4],[-3597.4,1230.4]],from:[-3597.4,1231.6],to:[-3597.4,1235.3],inside:[-3597.4,1238.0]},{id:'south-pavilion-entry',width:2.4,roadFrom:[-3590.05,1335.15],from:[-3600.8,1343.6],to:[-3603.4,1343.6],inside:[-3606.0,1343.6]}].map(p=>({...p,id:site.id+':'+p.id,source:'https://www.hunantoday.cn/news/xhn/202412/21474287.html',basis:'Physical gallery/pavilion connection reconstructed from source geometry and dated forecourt/entry photos; exact route and dimensions estimated, no claim of current ticket operations'}));
  // Ground planting reads these footprints before scattering grass across the chunk.
  const forecourt=data.roads?.find(road=>'way/'+road.id===site.publicRealmSourceKey);
  if(forecourt && !entry.heritageFootprints?.some(region=>region.sourceKey===site.publicRealmSourceKey)){
    (entry.heritageFootprints??=[]).push({sourceKey:site.publicRealmSourceKey,
      polygon:forecourt.points.map(([x,,z])=>[x,z]),holes:[]});
  }
  sites.push(mount(site,parts[0].polygon));
 }
  for(const site of scenicHeritageSites(entry,data))sites.push(mount(site,site.sourcePolygon));
  sites.push(...compoundSitesForEntry(entry));
  sites.push(...orangeMidNorthSites(entry,data,pois,heightAt));
  const tip=orangeTipLocality(entry,data,pois,heightAt);
  if(tip)sites.push(tip);
  if(entry.key==='-5_3')for(const site of ORANGE_SOUTH_TIP_SITES){
   const poi=pois.find(p=>heritageBindingForPoi(p)?.id===site.id);
   sites.push({...site,poiId:poi?.id??site.poiId});
  }
  return sites;
}
export const TIANXIN_POI_ID = 'cs-a-2025-0022';

export function createTianxinTerrace(building,entry,heightAt) {
  const id='tianxin-terrace', objectId='osm:way/481120086';
  const source={url:'https://www.openstreetmap.org/way/481120086',snapshot:'data/chunks/-3_1.json',
    estimated:true,curated:true};
  const sourceKey='way/481120086', evidence={source,sourceKey,estimated:true,curated:true};
  const x=-2370,z=1434.5, west=x-10,east=x+10,north=1426,south=1444;
  const outline=[[west,north],[east,north],[east,south],[west,south]];
  const top=Math.max(...outline.map(([u,v])=>heightAt(u,v)),heightAt(x,z))+1.15;
  const width=3.6, left=x-width/2,right=x+width/2;
  const from={x,z:south+17,level:'ground',bind:'outdoor-ground'};
  const to={x,z:south,level:'terrace'};
  const anchor={x:x+6,z:south-3,y:top,level:'terrace'};
  const circuit=[to,{x,z:south-3},anchor,{x:east-3,z:north+3},{x:west+3,z:north+3},
    {x:west+3,z:south-3},{x,z:south-3}].map(p=>({...p,level:'terrace'}));
  const ground=heightAt(from.x,from.z);
  const circulation=createCirculation({id,objectId,buildingId:String(building.id),name:'天心阁',source,
    basis:'按 OSM 足迹与地形设计的登临设施',finishOffset:0,dimensionsEstimated:true,
    floors:[{id:id+'-deck',level:'terrace',regions:[{polygon:outline}]}],
    stairs:[{id:id+'-stairs',from,to,width,maxRiser:.16,landingLength:.85,construction:'grounded',
      baseY:ground-1,landingOverlapMetres:.06}],
    route:{id:id+'-loop',width:2.4,ambientPatrol:false,points:circuit}
  },{baseElevation:ground,heightAt,levels:{id,datum:'ground',points:[
    {id:'ground',elevationMeters:0},{id:'terrace',elevationMeters:top-ground}]}});
  const stone=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.94});
  const root=renderCirculation(circulation,entry,{floor:stone,metal:stone,glass:stone,light:stone});
  root.userData={...evidence,role:'tianxin-terrace'};
  renderOpenGuard(root,entry,[[east,south],[east,north],[west,north],[west,south]].map(([x,z])=>({x,z,y:top})),
    stone,{id:id+'-guard',kind:'circulation-guard',source});
  const tint=(mesh,color)=>{
    const count=mesh.geometry.attributes.position.count,values=new Float32Array(count*3),c=new THREE.Color(color);
    for(let i=0;i<count;i++)c.toArray(values,i*3);
    mesh.geometry.setAttribute('color',new THREE.BufferAttribute(values,3));
    mesh.castShadow=false;
    mesh.receiveShadow=true;
    mesh.userData.estimated=mesh.userData.curated=true;
    return mesh;
  };
  for(const mesh of root.children)tint(mesh,mesh.userData.circulationTread?0x777870:0x8a8980);
  const foundationBottom=Math.min(ground,...outline.map(([u,v])=>heightAt(u,v)))-.5;
  const addPrism=(ring,bottom,cap,color)=>{
    const mesh=tint(new THREE.Mesh(landmarkPrism(ring,entry,bottom,cap),stone),color);
    root.add(mesh);
    return mesh;
  };
  const apronBottom=Math.min(...building.polygon.map(([u,v])=>heightAt(u,v)))-.7;
  const apron=addPrism(building.polygon,apronBottom,apronBottom+1,0x69706e);
  const vertices=apron.geometry.attributes.position;
  for(let i=0;i<vertices.count;i++)if(vertices.getY(i)>apronBottom+.5)
    vertices.setY(i,heightAt(vertices.getX(i)+entry.originX,vertices.getZ(i)+entry.originZ)+.025);
  apron.geometry.computeVertexNormals();
  addPrism(outline,foundationBottom,top-.018,0x6a706d);
  entry.buildings.push({id:id+'-foundation',sourceKey,polygon:outline,minY:foundationBottom,maxY:top-.018,noStreetscape:true});
  for(const [a,b] of [[west,left],[right,east]]){
    const masonry=(lo,hi,y0,y1,color)=>addPrism([[lo,south-.24],[hi,south-.24],[hi,south],[lo,south]],y0,y1,color);
    masonry(a,b,top,top+.68,0x4b504e);
    for(let row=0;row<3;row++){
      for(let u=a-(row%2)*.48;u<b;u+=.96){
        const lo=Math.max(a,u+.012),hi=Math.min(b,u+.948);
        if(hi<=lo)continue;
        addPrism([[lo,south-.246],[hi,south-.246],[hi,south+.008],[lo,south+.008]],
          top+row*.226+.012,top+(row+1)*.226-.008,(row+Math.round(u))%2===0?0x696f69:0x747970);
      }
    }
    const count=Math.floor((b-a)/1.15);
    for(let i=0;i<count;i++){
      const u=a+(b-a)*(i+.5)/count;
      masonry(u-.36,u+.36,top+.68,top+1.14,i%2===0?0x797c75:0x6b706c);
    }
    const end=x=>({x,z:south-.12,minY:top,maxY:top+1.14});
    entry.furniture.push(boundarySegment(end(a),end(b),.26,{id:id+'-parapet-'+a,kind:'circulation-guard',source}));
  }
  const pavilion=createTianxinPavilion();
  pavilion.position.set(x-entry.originX,top-1.4,z-entry.originZ);
  root.add(pavilion);
  entry.buildings.push({id:String(building.id),sourceKey,
    polygon:[[x-2.9,z-2.5],[x+2.9,z-2.5],[x+2.9,z+2.5],[x-2.9,z+2.5]],minY:top,maxY:top+16.72,noStreetscape:true});
  const [stair]=circulation.stairs;
  const steps=[{...from,y:ground},...Array.from({length:stair.steps},(_,i)=>({
    ...stairStation(stair,stair.landingLength+(i+.5)*stair.tread),y:ground+(i+1)*stair.riser
  })),{...to,y:top}];
  entry.surfaceEvidence.push({...evidence,role:'tianxin-terrace',footprint:building.polygon,
    width,riser:stair.riser,tread:stair.tread,steps,circuit:circulation.path.points,anchor,
    guardProbe:[{x:east-1,y:top,z},{x:east+1,y:top,z}]},
    {...evidence,role:'tianxin-south-battlements'});
  return {root,pavilion,anchor,evidence};
}
