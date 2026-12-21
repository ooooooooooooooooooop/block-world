import {
  SCENIC_COMPOUNDS,
  COMPOUND_BINDINGS,
  ensureScenicCompoundsLoaded,
  getLoadedScenicCompounds,
  hasScenicCompoundOverlap,
  isScenicCompoundsLoaded,
  onScenicCompoundsLoaded,
} from './scenic-compounds-loader.mjs';
import {compoundLevels} from './source-architecture.mjs';
import {poiObjectId} from './place-bindings.mjs';
import {regionContains} from './surface-openings.mjs';
export {
  SCENIC_COMPOUNDS,
  COMPOUND_BINDINGS,
  ensureScenicCompoundsLoaded,
  getLoadedScenicCompounds,
  isScenicCompoundsLoaded,
  onScenicCompoundsLoaded,
};
export const COMPOUND_DRY_GROUND=COMPOUND_BINDINGS.flatMap(s=>s.dryGroundRegions??[]);
// Source-bound placements use the existing environment factory and one tile
// owner. Their feet follow the same current grading as the public assembly.
export function compoundEnvironmentObjects(entry,heightAt){
 if(!isScenicCompoundsLoaded()){
  if(hasScenicCompoundOverlap(entry))void ensureScenicCompoundsLoaded();
  return[];
 }
 const size=entry.terrain.size;
 return COMPOUND_BINDINGS.flatMap(s=>(s.environmentObjects??[]).filter(o=>o.x>=entry.originX&&o.x<entry.originX+size&&o.z>=entry.originZ&&o.z<entry.originZ+size).map(o=>{const y=heightAt(o.x,o.z);if(!Number.isFinite(y)||!o.id||o.objectId!==s.objectId)throw new RangeError('Invalid compound environment placement');return{...o,y};}));
}
// Source-backed authored venues may not have a row in the original OSM POIs.
// Publish their factual representative before loading, while public destinations
// continue to resolve from the actual loaded circulation and entrance geometry.
export function withCompoundPlaces(records){
 const out=[...records],ids=new Set(records.map(p=>p.id)),objects=new Set(records.map(poiObjectId));
 for(const s of COMPOUND_BINDINGS){const p=s.catalogEntry;if(!p)continue;if(p.id!==s.poiId||p.objectId!==s.objectId)throw new RangeError('Compound catalogue identity mismatch');if(ids.has(p.id)||objects.has(p.objectId))continue;out.push(structuredClone(p));ids.add(p.id);objects.add(p.objectId);}
 return out;
}
export function compoundAirClearances(entry){
 const x=entry.originX,z=entry.originZ,size=entry.terrain.size;
 return COMPOUND_BINDINGS.flatMap(s=>s.extras.filter(e=>e.kind==='gondola-span').flatMap((e,j)=>e.points.slice(1).map((to,i)=>({id:s.id+':air:'+j+':'+i,objectId:s.objectId,source:s.source,from:e.points[i],to,width:5.6,below:4.1,above:.3})))).filter(c=>Math.max(c.from[0],c.to[0])+12>=x&&Math.min(c.from[0],c.to[0])-12<x+size&&Math.max(c.from[2],c.to[2])+12>=z&&Math.min(c.from[2],c.to[2])-12<z+size);
}
function withGroundedRoofSupports(site){
 if(site.id!=='academy-hexi'||!Array.isArray(site.roofs)||site.roofs.length<2)return site;
 const centerRoof=site.roofs[1],ring=centerRoof?.region?.polygon;
 if(!Array.isArray(ring)||ring.length<4)return site;
 const verts=ring.slice(0,4),cx=verts.reduce((a,p)=>a+p[0],0)/4,cz=verts.reduce((a,p)=>a+p[1],0)/4;
 const existing=site.columns??[],inset=0.82;
 const added=verts.map(([x,z])=>{
  const dx=x-cx,dz=z-cz,len=Math.hypot(dx,dz)||1,scale=Math.max(0.5,(len-inset)/len);
  return{point:[cx+dx*scale,cz+dz*scale],from:site.baseY,to:centerRoof.from,radius:0.22};
 }).filter(c=>!existing.some(e=>Math.hypot(e.point[0]-c.point[0],e.point[1]-c.point[1])<0.6));
 return added.length?{...site,columns:[...existing,...added]}:site;
}
export function compoundSitesForEntry(entry){
 if(!hasScenicCompoundOverlap(entry))return[];
 if(!isScenicCompoundsLoaded()){
  void ensureScenicCompoundsLoaded();
  return[];
 }
 const size=entry.terrain.size,x0=entry.originX,z0=entry.originZ;
 return COMPOUND_BINDINGS.filter(s=>s.sourceBounds[0]-4<x0+size&&s.sourceBounds[2]+4>x0&&s.sourceBounds[1]-4<z0+size&&s.sourceBounds[3]+4>z0).map(s=>{const grounded=withGroundedRoofSupports(s);return{...grounded,renderOwner:grounded.owner===entry.key,appearance:{palette:grounded.palette},levels:compoundLevels(grounded).levels,platform:{region:grounded.sourceRegion,mountY:grounded.baseY-.18,topY:grounded.baseY,bottomY:Math.min(...grounded.floors.map(f=>f.bottom))}};});
}
export function compoundGroundCuts(site){
 const cuts=site.floors.filter(f=>f.groundConnection!=='elevated').flatMap(f=>f.regions.map((r,i)=>({id:site.id+':'+f.id+':ground:'+i,...r,layers:['ground'],source:site.source,objectId:site.objectId,role:'source-compound-floor-replacement',estimated:true})));
 for(const a of site.groundApproaches??[])if(a.groundReplacement)for(const[r,i]of a.regions.map((r,i)=>[r,i]))cuts.push({id:site.id+':'+a.id+':ground:'+i,...r,layers:['ground'],source:site.source,objectId:site.objectId,role:'source-public-ground-replacement',estimated:true});
 for(const s of site.stairs){const a=s.from.point,b=s.to.point,dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz),nx=-dz/length*(s.width/2+.2),nz=dx/length*(s.width/2+.2);cuts.push({id:site.id+':'+s.id+':ground',polygon:[[a[0]+nx,a[1]+nz],[b[0]+nx,b[1]+nz],[b[0]-nx,b[1]-nz],[a[0]-nx,a[1]-nz]],holes:[],layers:['ground'],source:site.source,objectId:site.objectId,role:'source-compound-stair-clearance',estimated:true});}
 return{gradeOpenings:cuts};
}
// A neighbouring tile can cut its ground before the owning model's public
// floor is loaded. Resolve the real owner instead of restoring onto that void.
export function compoundSupportOwners(entry,x,z){
 return [...new Set((entry?.heritageSites??[]).filter(s=>s.shape==='source-compound'&&s.owner!==entry.key&&compoundGroundCuts(s).gradeOpenings.some(r=>regionContains(r,x,z))).map(s=>s.owner))];
}

// Source claims remain immutable. Authored street profiles are applied once,
// before the shared road cross section, drawing, support and NPC consumers.
export function compoundRoadProfile(road){
 const key=road.sourceKey??'way/'+road.id,profile=COMPOUND_BINDINGS.flatMap(s=>s.roadProfiles??[]).find(p=>p.sourceKey===key);
 if(!profile)return road;
 if(profile.replacementId)return{...road,replacementId:profile.replacementId,sourceClaims:{sourceTags:road.sourceTags,points:road.points},replacementSource:profile.source};
 if(profile.width!=null&&!(profile.width>0))throw new RangeError('Invalid compound road width');
 const elevation=profile.verticalProfile?profileRoadElevation(road,profile.verticalProfile):{};
 return{...road,...elevation,...(profile.bridge==null?{}:{bridge:profile.bridge}),...(profile.color==null?{}:{surfaceColor:profile.color}),...(profile.width==null?{}:{width:profile.width,widthSource:'reference-street-profile',widthProvenance:{method:'reference-street-profile',adoptedWidthMetres:profile.width,source:profile.source,scope:profile.scope,rawWidthSource:road.widthSource,rawWidth:road.width,independentMeasurement:false}}),...(profile.surface?{surface:profile.surface}:{}),surfaceProvenance:{method:'reference-street-profile',source:profile.source,scope:profile.scope,rawSurface:road.surface??null},sourceClaims:{sourceTags:road.sourceTags,width:road.width,widthProvenance:road.widthProvenance,surface:road.surface??null,...(profile.verticalProfile?{points:road.points}: {})}};
}

// Reference heights are offsets above the line between the native endpoints.
// Keep the source XZ polyline and rebuild station-dependent caches together.
export function profileRoadElevation(road,{knots,sampleMetres=1}){
 if(!(sampleMetres>0)||!Array.isArray(knots)||knots.length<2||knots[0][0]!==0||knots.at(-1)[0]!==1||knots[0][1]!==0||knots.at(-1)[1]!==0||knots.some((k,i)=>k.length!==2||!k.every(Number.isFinite)||i&&k[0]<=knots[i-1][0]))throw new RangeError('Invalid reference road elevation');
 const ps=road.points,dist=[0];for(let i=1;i<ps.length;i++)dist.push(dist.at(-1)+Math.hypot(ps[i][0]-ps[i-1][0],ps[i][2]-ps[i-1][2]));
 const length=dist.at(-1);if(!(length>0))throw new RangeError('Empty reference road');
 if(road.nativeNodeIds&&road.nativeNodeIds.length!==ps.length)throw new RangeError('Reference road native identities differ from source points');
 const count=Math.ceil(length/sampleMetres),stations=[...new Set([...dist,...Array.from({length:count+1},(_,i)=>length*i/count)])].sort((a,b)=>a-b),points=stations.map(d=>{
  const t=d/length,j=Math.max(1,dist.findIndex(v=>v>=d)),a=ps[j-1],b=ps[j],u=(d-dist[j-1])/(dist[j]-dist[j-1]),k=Math.max(1,knots.findIndex(k=>k[0]>=t)),v=(t-knots[k-1][0])/(knots[k][0]-knots[k-1][0]),offset=knots[k-1][1]+v*(knots[k][1]-knots[k-1][1]);
  return[a[0]+(b[0]-a[0])*u,ps[0][1]+(ps.at(-1)[1]-ps[0][1])*t+offset,a[2]+(b[2]-a[2])*u];
 });
 const sourceIds=new Map(dist.map((d,i)=>[d,road.nativeNodeIds?.[i]??null]));
 return{points,stations,nativeNodeIds:road.nativeNodeIds?stations.map(d=>sourceIds.get(d)??null):undefined,frames:undefined,elevationMode:'elevated',elevationProvenance:{method:'reference-endpoint-relative-profile',knots,sampleMetres,rawElevationMode:road.elevationMode,independentMeasurement:false}};
}
