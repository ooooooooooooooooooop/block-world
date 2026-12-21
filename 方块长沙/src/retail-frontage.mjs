import * as THREE from 'three';
import {registerWalkConnection} from './walk-connections.mjs';
import {facadeWallFrame} from './facade-wall-plan.mjs';
import {walkSurface} from './walk-spaces.mjs';
import {finishedFloorAnchor} from './building-levels.mjs';
import {buildingObjectId,spatialLevelReference} from './place-bindings.mjs';
import {boundarySegment} from './space-boundaries.mjs';

// A finish is an assembly dimension, not a second standing-height override.
export const RETAIL_FLOOR_FINISH=Object.freeze({bottom:.015,thickness:.065});

// Metre-based pane divisions shared by multi-storey street stores and shallow
// court windows. Door clear width is an input, never inferred from the grid.
export function frontageFramePlan({width,bottom,top,spacing=2.6,frameWidth=.065,transoms=[],door=null}){
 if(![width,bottom,top,spacing,frameWidth].every(Number.isFinite)||width<=0||top<=bottom||spacing<=0||frameWidth<=0||frameWidth>=width||transoms.some(t=>!Number.isFinite(t)||t<=0||t>=1)||door&&(![door.x,door.width,door.height].every(Number.isFinite)||door.width<=0||Math.abs(door.x)+door.width/2>width/2))throw new RangeError('Invalid frontage frame dimensions');
 const n=Math.max(1,Math.ceil(width/spacing)),vertical=[],horizontal=[];
 for(let i=1;i<n;i++){const x=-width/2+width*i/n,lo=door&&Math.abs(x-door.x)<door.width/2+frameWidth/2?Math.max(bottom,door.height):bottom;if(top>lo)vertical.push({x,bottom:lo,top,width:frameWidth});}
 for(const t of transoms){const y=bottom+(top-bottom)*t;if(door&&y<door.height){for(const [a,b]of[[-width/2,door.x-door.width/2],[door.x+door.width/2,width/2]])if(b>a)horizontal.push({x:(a+b)/2,bottom:y,top:y+frameWidth,width:b-a});}else horizontal.push({x:0,bottom:y,top:y+frameWidth,width});}
 return{width,bottom,top,maximumSpacing:width/n,vertical,horizontal,door:door?{...door}:null};
}

// A closed display frontage follows the same path/levels as its host. Metric
// mullions belong to the whole bay, independent of its source-curve segments.
// Public openings clip glass, trim, canopy and physical boundaries together.
export function createPathFrontage({id,path,from=0,to=path.length,offset=.24,levels,entry,materials,source,spacing=2.6,cutLine=(a,b)=>[[a,b]],kind='path-frontage-glazing'}){
 if(!id||!levels?.length||!materials.glass||!materials.frame||!materials.back||!(to>from))throw new RangeError('Invalid path frontage');
 const group=new THREE.Group(),evidence=[];group.name=id;entry.furniture??=[];
 const beam=(a,b,width,material)=>{const p=new THREE.Vector3(a.x-entry.originX,a.y,a.z-entry.originZ),q=new THREE.Vector3(b.x-entry.originX,b.y,b.z-entry.originZ),d=q.clone().sub(p);if(d.length()<1e-7)return;const mesh=new THREE.Mesh(new THREE.BoxGeometry(width,d.length(),width),material);mesh.position.copy(p.add(q).multiplyScalar(.5));mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);return mesh;};
 const pane=(a,b,loA,loB,hiA,hiB,material,normal,depth=0,u0=0,u1=1)=>{const points=[[a[0]+normal[0]*depth,loA,a[1]+normal[1]*depth],[a[0]+normal[0]*depth,hiA,a[1]+normal[1]*depth],[b[0]+normal[0]*depth,hiB,b[1]+normal[1]*depth],[b[0]+normal[0]*depth,loB,b[1]+normal[1]*depth]],g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(points.flatMap(([x,y,z])=>[x-entry.originX,y,z-entry.originZ]),3));const sign=(b[1]-a[1])*normal[0]-(b[0]-a[0])*normal[1];g.setIndex(sign>0?[0,1,2,0,2,3]:[2,1,0,3,2,0]);g.setAttribute('uv',new THREE.Float32BufferAttribute([u0,0,u0,1,u1,1,u1,0],2));g.computeVertexNormals();const mesh=new THREE.Mesh(g,material);mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);return mesh;};
 for(const level of levels){const {sill=.48,height=2.55,frameWidth=.065,transoms=[.64]}=level;if(!level.id||typeof level.floorAt!=='function'||!(height>0&&sill>=0))throw new RangeError('Invalid path frontage level');const frame=frontageFramePlan({width:to-from,bottom:sill,top:sill+height,spacing,frameWidth,transoms}),pieces=[];
  // Preserve atlas phase across curve segments and clipped openings.
   const atlasU=level.glassAtlasColumns ? Math.ceil((to-from)/spacing)/((to-from)*level.glassAtlasColumns) : null;
  for(const p of path.panels({from,to,offset}))for(const [a,b]of cutLine(p.a,p.b,level)){const width=Math.hypot(b[0]-a[0],b[1]-a[1]);if(width<.10)continue;const t=q=>((q[0]-p.a[0])*p.tx+(q[1]-p.a[1])*p.tz)/p.length,lo=p.from+(p.to-p.from)*t(a),hi=p.from+(p.to-p.from)*t(b),ya=level.floorAt(...a),yb=level.floorAt(...b);if(![ya,yb].every(Number.isFinite))throw new RangeError('Path frontage has no source floor');
   const partId=`${id}:${level.id}:${pieces.length}`,normal=[p.nx,p.nz];pane(a,b,ya+sill,yb+sill,ya+sill+height,yb+sill+height,materials.back,normal,-.2);const glass=pane(a,b,ya+sill,yb+sill,ya+sill+height,yb+sill+height,level.glassMaterial??materials.glass,normal,0,atlasU===null?0:(lo-from)*atlasU,atlasU===null?1:(hi-from)*atlasU);glass.name=partId;glass.userData.frontage={id,level:level.id,source,closed:true,from:lo,to:hi};
   entry.furniture.push(boundarySegment({x:a[0],z:a[1],minY:ya+sill,maxY:ya+sill+height},{x:b[0],z:b[1],minY:yb+sill,maxY:yb+sill+height},.08,{id:partId,kind,source,frontageId:id,sourceLevel:level.id}));pieces.push({a,b,from:lo,to:hi,minY:[ya+sill,yb+sill],maxY:[ya+sill+height,yb+sill+height]});
   for(const h of frame.horizontal){const start=from+(to-from)/2+h.x-h.width/2,end=start+h.width,aS=Math.max(lo,start),bS=Math.min(hi,end);if(bS-aS<1e-7)continue;const u=path.at(aS,offset+.035),v=path.at(bS,offset+.035);beam({...u,y:level.floorAt(u.x,u.z)+h.bottom},{...v,y:level.floorAt(v.x,v.z)+h.bottom},frameWidth,materials.frame);}
   if(materials.fascia){const y=level.fasciaAt??sill+height;pane(a,b,ya+y,yb+y,ya+y+(level.fasciaHeight??.18),yb+y+(level.fasciaHeight??.18),materials.fascia,normal,.045);}
   if(level.canopy&&materials.canopy){const x=(a[0]+b[0])/2+p.nx*level.canopy.depth/2,z=(a[1]+b[1])/2+p.nz*level.canopy.depth/2,bottom=Math.max(ya,yb)+level.canopy.at,mesh=new THREE.Mesh(new THREE.BoxGeometry(width,level.canopy.thickness,level.canopy.depth),materials.canopy);mesh.position.set(x-entry.originX,bottom+level.canopy.thickness/2,z-entry.originZ);mesh.rotation.y=Math.atan2(-p.tz,p.tx);mesh.castShadow=mesh.receiveShadow=true;mesh.userData={courtShopAwning:kind==='court-frontage-glazing',side:level.side,underGallery:Boolean(level.underGallery),upperDeckY:level.upperDeckAt?.(x,z)??Infinity,frontageId:id,sourceLevel:level.id};group.add(mesh);}
  }
  for(const v of [{x:-(to-from)/2,bottom:sill,top:sill+height},...frame.vertical,{x:(to-from)/2,bottom:sill,top:sill+height}]){const s=from+(to-from)/2+v.x;if(!pieces.some(p=>s>=p.from-1e-7&&s<=p.to+1e-7))continue;const p=path.at(s,offset+.035),y=level.floorAt(p.x,p.z);beam({...p,y:y+v.bottom},{...p,y:y+v.top},frameWidth,materials.frame);}
  evidence.push({id,level:level.id,source,tenantIdentity:'unknown',from,to,pathLength:path.length,offset,pieces,...frame});
 }
 return{group,evidence};
}

// These routines consume evidence-bearing metre records. They never choose a
// tenant, storey or storefront location from the appearance of a building.
export function retailEdgeAt(polygon,anchor,width,outward={x:-1,z:0}) {
  if(![anchor?.x,anchor?.z,width,outward.x,outward.z].every(Number.isFinite)||width<=0)throw new RangeError('Invalid retail anchor');
  let area=0;for(let i=0;i<polygon.length;i++){const a=polygon[i],b=polygon[(i+1)%polygon.length];area+=a[0]*b[1]-b[0]*a[1];}
  const side=area>=0?1:-1,candidates=[];
  for(let i=0;i<polygon.length;i++){
    const a=polygon[i],b=polygon[(i+1)%polygon.length];if(Math.hypot(b[0]-a[0],b[1]-a[1])<width+1)continue;
    const {dx,dz,length,nx,nz}=facadeWallFrame(a,b,{normalSign:side});if(nx*outward.x+nz*outward.z<.8)continue;
    const t=Math.max((width/2+.5)/length,Math.min(1-(width/2+.5)/length,((anchor.x-a[0])*dx+(anchor.z-a[1])*dz)/(length*length)));
    const x=a[0]+dx*t,z=a[1]+dz*t;candidates.push({a,b,dx,dz,length,nx,nz,center:{x,z},distance:Math.hypot(x-anchor.x,z-anchor.z),from:t-width/(2*length),to:t+width/(2*length)});
  }
  candidates.sort((a,b)=>a.distance-b.distance);if(!candidates.length||candidates[0].distance>5)throw new Error('Retail anchor does not match the documented facade');
  return candidates[0];
}

const samePoint=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<.001;
const sourceRing=polygon=>samePoint(polygon[0],polygon.at(-1))?polygon.slice(0,-1):polygon;
const winding=ring=>Math.sign(ring.reduce((s,a,i)=>{const b=ring[(i+1)%ring.length];return s+a[0]*b[1]-b[0]*a[1];},0));
function insideSource(p,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
 const a=ring[j],b=ring[i],dx=b[0]-a[0],dz=b[1]-a[1],len2=dx*dx+dz*dz,t=len2?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/len2)):0;
 if(Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dz)<1e-6)return true;
 if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
}return inside;}
function hasCrossedEdges(ring){const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const on=(a,b,p)=>Math.abs(cross(a,b,p))<1e-7&&p[0]>=Math.min(a[0],b[0])-1e-7&&p[0]<=Math.max(a[0],b[0])+1e-7&&p[1]>=Math.min(a[1],b[1])-1e-7&&p[1]<=Math.max(a[1],b[1])+1e-7;
 for(let i=0;i<ring.length-1;i++)for(let j=i+2;j<ring.length-1;j++){
  if(i===0&&j===ring.length-2)continue;const a=ring[i],b=ring[i+1],c=ring[j],d=ring[j+1];
  if(cross(a,b,c)*cross(a,b,d)<-1e-8&&cross(c,d,a)*cross(c,d,b)<-1e-8)return true;
  if(on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b))return true;
 }return false;
}
export function retailEdgeForSpan(polygon,span){
 const ring=sourceRing(polygon),side=winding(ring);
 for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length],forward=samePoint(a,span.a)&&samePoint(b,span.b),reverse=samePoint(a,span.b)&&samePoint(b,span.a);
  if(!forward&&!reverse)continue;const frame=facadeWallFrame(a,b,{normalSign:side});
  return{...frame,from:forward?span.from:1-span.to,to:forward?span.to:1-span.from};
 }throw new Error('Retail span no longer matches the source footprint');
}
// Compose all openings in edge order once. Sequentially inserting notches into
// the same old edge can create crossed rings and erase a neighbouring tenant.
export function recessRetailFrontages(polygon,requests){
 const ring=sourceRing(polygon),side=winding(ring),slots=new Map(),frontages=[];
 for(const {edge,record} of requests){
  if(!([record.from,record.to,record.depth,record.storeyHeight].every(Number.isFinite)&&record.from>=0&&record.to<=1&&record.from<record.to&&record.depth>0&&record.storeyHeight>0&&record.floors?.length))throw new RangeError('Invalid retail frontage dimensions');
  const index=ring.findIndex((a,i)=>samePoint(a,edge.a)&&samePoint(ring[(i+1)%ring.length],edge.b));if(index<0)throw new Error('Retail frontage missing from source footprint');
  const a=ring[index],b=ring[(index+1)%ring.length],{dx,dz,length,nx,nz}=facadeWallFrame(a,b,{normalSign:side});
  const point=t=>[a[0]+dx*t,a[1]+dz*t],start=point(record.from),end=point(record.to),back=p=>[p[0]-nx*record.depth,p[1]-nz*record.depth];
  const height=record.verticalSpan?.heightMeters??record.storeyHeight*record.floors.length;
  if(!Number.isFinite(height)||height<=0)throw new RangeError('Invalid retail level height');
  const verticalFloors=record.verticalSpan?.floors.map(f=>({id:f.id,offset:f.bottom-record.verticalSpan.minHeightMeters,height:f.top-f.bottom}));
  const frontage={start,end,backStart:back(start),backEnd:back(end),nx,nz,width:length*(record.to-record.from),height,record,...(verticalFloors?{verticalFloors}:{})};
  if(![frontage.backStart,frontage.backEnd,back(point((record.from+record.to)/2))].every(p=>insideSource(p,ring)))throw new RangeError('Retail recess leaves the source footprint');
  if(!(slots.has(index)))slots.set(index,[]);slots.get(index).push(frontage);frontages.push(frontage);
 }
 const result=[];const append=p=>{if(!result.length||!samePoint(result.at(-1),p))result.push([...p]);};
 for(let i=0;i<ring.length;i++){
  append(ring[i]);const cuts=(slots.get(i)??[]).sort((a,b)=>a.record.from-b.record.from);
  for(let j=0;j<cuts.length;j++){
   const f=cuts[j];if(j&&f.record.from<cuts[j-1].record.to+1e-7)throw new RangeError('Overlapping or touching retail frontages');
   for(const p of [f.start,f.backStart,f.backEnd,f.end])append(p);
  }
 }
 if(!samePoint(result[0],result.at(-1)))result.push([...result[0]]);
 if(hasCrossedEdges(result))throw new RangeError('Retail recesses cross inside the source footprint');
 return{polygon:result,frontages};
}
export function recessRetailFrontage(polygon,edge,record){const made=recessRetailFrontages(polygon,[{edge,record}]);return{...made.frontages[0],polygon:made.polygon};}

// Terrain sets the entry floor. The building datum sets all upper slabs/caps;
// raising an entry therefore reduces its first clear height, not every level.
export function alignRetailToLevels(retail,{baseElevation,floorElevation}){
 if(![baseElevation,floorElevation].every(Number.isFinite))throw new RangeError('Invalid retail level datum');
 retail.floorElevation=floorElevation;
 const span=retail.record.verticalSpan;if(!span)return retail;
 const height=baseElevation+span.maxHeightMeters-floorElevation;
 const floors=span.floors.map((f,i)=>{
  const bottom=i===0?floorElevation:baseElevation+f.bottom,top=baseElevation+f.top;
  return{id:f.id,offset:bottom-floorElevation,height:top-bottom};
 });
 if(height<=0||floors.some(f=>f.offset<0||f.height<=0))throw new RangeError('Retail terrain exceeds its level span');
 retail.height=height;retail.verticalFloors=floors;retail.levelDatum=baseElevation;return retail;
}

// Every storefront closes at its own top. The same resulting rings are consumed
// by the shared solid assembler for rendering and collision.
export function composeRetailShell(polygon,requests,{baseElevation,ceilingHeight,floorAt}){
 if(![baseElevation,ceilingHeight].every(Number.isFinite)||ceilingHeight<=0||typeof floorAt!=='function')throw new RangeError('Invalid retail shell frame');
 const {frontages}=recessRetailFrontages(polygon,requests),tops=[];
 for(const f of frontages){
  const floorElevation=floorAt((f.start[0]+f.end[0])/2,(f.start[1]+f.end[1])/2);
  if(!Number.isFinite(floorElevation))throw new RangeError('Retail frontage exceeds shell ceiling: invalid floor');
  alignRetailToLevels(f,{baseElevation,floorElevation});const top=f.floorElevation+f.height-baseElevation;
  if(!Number.isFinite(top)||top<=0||top>=ceilingHeight)throw new RangeError('Retail frontage exceeds shell ceiling');tops.push(top);
 }
 const breaks=[...new Set([0,...tops,ceilingHeight])].sort((a,b)=>a-b),volumes=[];
 for(let i=0;i<breaks.length-1;i++){
  const minHeight=breaks[i],maxHeight=breaks[i+1];if(maxHeight-minHeight<1e-6)continue;
  const active=requests.filter((_,j)=>tops[j]>minHeight+1e-7),cut=recessRetailFrontages(polygon,active);
  volumes.push({id:`retail-shell-${i}`,polygon:cut.polygon,canonical:polygon,minHeight,maxHeight});
 }
 return{frontages,volumes};
}

export function retailFrame(retail,baseElevation,floorFinish=RETAIL_FLOOR_FINISH) {
  if(![floorFinish?.bottom,floorFinish?.thickness].every(Number.isFinite)||floorFinish.bottom<0||floorFinish.thickness<=0||floorFinish.bottom+floorFinish.thickness>=retail.height-.38)throw new RangeError('Invalid retail floor finish');
  const {record}=retail,doorOffset=(record.doorOffsetFraction??0)*retail.width;if(!(Number.isFinite(baseElevation)&&Number.isFinite(doorOffset)&&record.doorWidth>0&&Math.abs(doorOffset)+record.doorWidth/2<retail.width/2))throw new RangeError('Invalid retail doorway');
  const floorAnchor=finishedFloorAnchor({id:record.id+'-ground-floor',level:record.levelSpan?.from??'首层',datumElevation:baseElevation,...floorFinish});
  return{id:record.id,x:(retail.start[0]+retail.end[0])/2,z:(retail.start[1]+retail.end[1])/2,nx:retail.nx,nz:retail.nz,tx:retail.nz,tz:-retail.nx,
    width:retail.width,depth:record.depth,height:retail.height,doorWidth:record.doorWidth,floorElevation:baseElevation,walkingElevation:floorAnchor.y,floorAnchor,
    tenant:record.tenant,source:record.source,sourcePhoto:record.image,positionBasis:record.planBasis,dimensionsEstimated:record.dimensionsEstimated??true,sourceFloors:record.floors,doorOffset,
    facadeVersion:record.facadeVersion??null,facadeFeatures:record.facade??null,upperFloorAccess:record.continuousFacade?'visual only; no general upper-floor traversal yet':null,
    ...(record.verticalSpan?{verticalSpan:record.verticalSpan,verticalFloors:retail.verticalFloors,levelDatum:retail.levelDatum??baseElevation}:{})};
}
export function retailPoint(frame,along,lateral=0) {return{x:frame.x+frame.nx*along+frame.tx*lateral,z:frame.z+frame.nz*along+frame.tz*lateral};}
export function retailFloorAt(frontages,x,z,referenceHeight=null) {
  for(const f of frontages??[]){const dx=x-f.x,dz=z-f.z,along=dx*f.nx+dz*f.nz,lateral=dx*f.tx+dz*f.tz;
    if(along>0||along< -f.depth||Math.abs(lateral)>f.width/2)continue;
    if(referenceHeight!=null&&Math.abs(referenceHeight-f.walkingElevation)>1.5)continue;
    return f.walkingElevation;
  }return null;
}

function glassPanel(group,material,x,bottom,z,width,height,gradient=null) {
  const g=new THREE.PlaneGeometry(width,height,1,gradient?16:1);
  if(gradient){const p=g.attributes.position,colors=[];for(let i=0;i<p.count;i++){
    const t=(bottom+p.getY(i)+height/2)/gradient.height,a=Math.max(0,Math.min(1,(t-.26)/.48)),alpha=.08+.85*a*a*(3-2*a);
    colors.push(.30-.05*t,.34-.06*t,.43-.07*t,alpha);
  }g.setAttribute('color',new THREE.Float32BufferAttribute(colors,4));}
  const mesh=new THREE.Mesh(g,material);mesh.position.set(x,bottom+height/2,z);group.add(mesh);return mesh;
}
function appleMark(group,x,y,z,size) {
  // Original vector reconstruction of the observed sign, not a photograph texture.
  const s=new THREE.Shape();s.moveTo(0,.27);s.bezierCurveTo(-.15,.36,-.37,.31,-.4,.1);s.bezierCurveTo(-.45,-.14,-.2,-.47,-.08,-.42);s.bezierCurveTo(.01,-.38,.05,-.38,.14,-.42);s.bezierCurveTo(.26,-.44,.37,-.27,.41,-.16);s.bezierCurveTo(.24,-.11,.22,.12,.38,.19);s.bezierCurveTo(.3,.34,.14,.37,0,.27);
  const leaf=new THREE.Shape();leaf.moveTo(0,.34);leaf.bezierCurveTo(-.01,.49,.14,.61,.24,.6);leaf.bezierCurveTo(.25,.46,.14,.34,0,.34);
  const material=new THREE.MeshBasicMaterial({color:0xffffff,side:THREE.DoubleSide,toneMapped:false});
  // The owning storefront root releases this local sign material on unload.
  for(const shape of[s,leaf]){const o=new THREE.Mesh(new THREE.ShapeGeometry(shape,12),material);o.position.set(x,y,z);o.scale.setScalar(size);group.add(o);}
}

export function createRetailFrontage({retail,entry,baseElevation,materials:m,box,beam,sign,floorFinish=RETAIL_FLOOR_FINISH,sampleGround}) {
  const record=retail.record,frame=retailFrame(retail,baseElevation,floorFinish),rw=frame.width,rd=frame.depth;
  const floors=record.continuousFacade?[{offset:0,height:retail.height}]:(retail.verticalFloors??record.floors.map((_,i)=>({offset:i*record.storeyHeight,height:record.storeyHeight})));
  const sh=floors[0].height,door=frame.doorWidth,doorX=frame.doorOffset,facade=record.facade;
  if(facade){
    const fraction=v=>Number.isFinite(v)&&v>=0&&v<=1;
    if(!(Number.isFinite(facade.mullionSpacing)&&facade.mullionSpacing>0)||!['skin','floor','back','side','ceiling'].every(k=>facade[k]==null||m[facade[k]]))throw new RangeError('Invalid storefront recipe materials or spacing');
    if(!(facade.transoms??[]).every(fraction)||(facade.solidBands??[]).some(b=>!fraction(b.from)||!fraction(b.to)||b.to<=b.from||b.from*retail.height<(record.doorHeight??sh-.38)))throw new RangeError('Invalid storefront solid band');
    for(const pier of facade.piers??[])if(![pier.x,pier.width].every(Number.isFinite)||pier.width<=0||Math.abs(pier.x)+pier.width/2>.5||Math.abs(rw*pier.x-doorX)<rw*pier.width/2+door/2)throw new RangeError('Facade pier crosses door or frontage boundary');
    if(facade.screen&&(!(Number.isFinite(facade.screen.spacing)&&facade.screen.spacing>0)||!fraction(facade.screen.heightFraction)||!(facade.screen.depth>0&&facade.screen.depth<rd)||!m[facade.metal??'trim']))throw new RangeError('Invalid storefront screen');
  }
  const group=new THREE.Group();group.name=record.id;group.position.set(frame.x-entry.originX,baseElevation,frame.z-entry.originZ);group.rotation.y=Math.atan2(frame.nx,frame.nz);
  group.userData.retailFrontage=frame;entry.retailFrontages??=[];entry.retailFrontages.push(frame);entry.furniture??=[];
  const obstacle=(x,z,width,depth,height,kind,bottom=0)=>{const p=retailPoint(frame,z,x);entry.furniture.push({...p,alongX:frame.tx,alongZ:frame.tz,halfAlong:width/2,halfAcross:depth/2,minY:baseElevation+bottom,maxY:baseElevation+height,kind,storefrontId:frame.id});};
  let displayIndex=0;
  const floorDisplay=(anchor,build)=>{
    const mount=new THREE.Group();mount.name=`${record.id}:display:${displayIndex++}`;mount.position.y=anchor.y-baseElevation;mount.userData.floorAnchor=anchor;build(mount);
    // Derive finite occupation from the same mounted geometry, before attaching
    // to the rotated storefront. No second copy of its height or footprint.
    if(anchor===frame.floorAnchor){const bounds=new THREE.Box3().setFromObject(mount),size=bounds.getSize(new THREE.Vector3()),centre=bounds.getCenter(new THREE.Vector3());
      obstacle(centre.x,centre.z,size.x,size.z,bounds.max.y,'retail-display',bounds.min.y);entry.furniture.at(-1).mountAnchorId=anchor.id;
    }
    group.add(mount);
  };
  const gradient=record.glazing==='gradient-double',doorHeight=Math.min(record.doorHeight??sh-.38,sh-.38),panes=[[-rw/2,doorX-door/2],[doorX+door/2,rw/2]];
  const objectId=buildingObjectId(record.buildingId??record.id),levelRef=spatialLevelReference({objectId,spaceId:record.id,sourceLevel:record.verticalSpan?.from??'ground-floor',label:record.verticalSpan?.from??'首层',scheduleId:record.verticalSpan?.scheduleId??null,source:record.source,sourceVersion:record.sourceVersion??null,y:frame.walkingElevation,estimated:record.dimensionsEstimated??true});
  walkSurface(box(group,m[facade?.floor??'pavement'],0,frame.floorAnchor.bottom,-rd/2,rw,frame.floorAnchor.thickness,rd),{id:frame.floorAnchor.id,objectId,spaceId:record.id,levelRef,mountAnchor:frame.floorAnchor,placeId:record.id,placeName:record.tenant,level:'首层',kind:'retail-floor',acoustics:{enclosure:'interior',basis:'same factory builds recessed shop ceiling'},source:record.source,dimensionsEstimated:record.dimensionsEstimated??true});
  box(group,m[facade?.back??'glow'],0,.08,-rd+.12,rw,retail.height-.2,.12);
  for(const side of[-1,1])box(group,m[facade?.side??'cream'],side*(rw/2-.04),.08,-rd/2,.08,retail.height-.2,rd);
  for(const [floor,section]of floors.entries()){
    const fy=section.offset,sh=section.height;if(floor)box(group,m.cream,0,fy-.18,-rd/2,rw,.22,rd);
    const ceiling=box(group,m[facade?.ceiling??'cream'],0,fy+sh-.28,-rd/2,rw,.22,rd);
    ceiling.name=`retail-ceiling-${record.id}-${floor}`;
    ceiling.userData.retailLevelBoundary={kind:'ceiling',topOffset:fy+sh,level:section.id??record.levelSpan?.to??null};
    if(!gradient)box(group,m.cream,0,fy+sh-.28,-.04,rw,.28,.6);
    if(floor)glassPanel(group,m.clearGlass,0,fy+.1,.065,rw-.15,sh-.38);
    else{
      for(const [a,b] of panes)glassPanel(group,gradient?m.gradientGlass:m.clearGlass,(a+b)/2,.1,.065,b-a,sh-.38,gradient?{height:sh}:null);
      if(sh-.28>doorHeight)glassPanel(group,gradient?m.gradientGlass:m.clearGlass,doorX,doorHeight,.065,door,sh-.28-doorHeight,gradient?{height:sh}:null);
      if(gradient)for(const [a,b] of panes)glassPanel(group,m.clearGlass,(a+b)/2,.1,-.16,b-a,sh-.38);
      for(const [a,b] of panes)obstacle((a+b)/2,.065,b-a,.26,sh,'retail-glazing');
      if(facade)obstacle(doorX,.065,door,.26,sh,'retail-transom',doorHeight);
    }
    const spacing=facade?.mullionSpacing??(gradient?rw/(record.panelCount??8):3.5);
    const framePlan=frontageFramePlan({width:rw,bottom:fy+.1,top:fy+sh-.28,spacing,frameWidth:facade?.frameWidth??(gradient?.055:.1),door:floor?null:{x:doorX,width:door,height:doorHeight}}),frameMaterial=m[facade?.frameMaterial??(gradient||facade?'dark':'trim')];
    for(const p of framePlan.vertical)box(group,frameMaterial,p.x,p.bottom,0,p.width,p.top-p.bottom,.12);
    (group.userData.frontageFrames??=[]).push({level:section.id,source:record.image??record.source,...framePlan});
    if(record.display==='apparel'&&(floor||!facade))for(const xx of[-rw*.34,rw*.34]){
      const anchor=floor?finishedFloorAnchor({id:`${record.id}-display-floor-${floor}`,level:section.id,datumElevation:baseElevation+fy,bottom:-.18,thickness:.22}):frame.floorAnchor;
      floorDisplay(anchor,mount=>{
        box(mount,m.cream,xx,0,-rd*.65,3.3,.75,1.2);
        for(let n=0;n<5;n++)box(mount,n%2?m.cream:m.orange,xx-1.1+n*.55,.85,-rd*.69,.42,.82,.22);
        beam(mount,m.trim,[xx-1.5,1.95,-rd*.69],[xx+1.5,1.95,-rd*.69],.055);
      });
    }
  }
  for(const side of[-1,1])box(group,m.trim,doorX+side*door/2,.08,.04,.08,doorHeight-.08,.12);
  box(group,m.trim,doorX,doorHeight,.04,door,.08,.12);
  if(facade){
    const skin=m[facade.skin],metal=m[facade.metal??'trim'];if(!skin||!metal)throw new Error('Missing storefront recipe material');
    for(const side of[-1,1])box(group,skin,side*(rw/2-.2),.08,.08,.4,retail.height-.16,.35);
    box(group,skin,0,retail.height-.32,.08,rw,.32,.35);
    for(const fraction of facade.transoms??[])box(group,m.dark,0,retail.height*fraction,.08,rw,.1,.2);
    for(const band of facade.solidBands??[])box(group,skin,0,retail.height*band.from,.15,rw,retail.height*(band.to-band.from),.35);
    for(const pier of facade.piers??[]){const xx=rw*pier.x,width=rw*pier.width;box(group,skin,xx,.08,.12,width,retail.height-.16,.45);}
    if(facade.screen){
      const {spacing,heightFraction,depth}=facade.screen,top=retail.height*heightFraction;
      for(let xx=-rw/2+.3;xx<rw/2-.2;xx+=spacing){const bottom=Math.abs(xx-doorX)<door/2+.06?doorHeight:.1;if(top>bottom)box(group,metal,xx,bottom,-depth,.045,top-bottom,.07);}
      for(const [a,b]of panes)obstacle((a+b)/2,-depth,b-a,.1,top,'retail-screen');
      for(const fraction of facade.screen.ribbonFractions??[])for(let i=0;i<24;i++){
        const x1=-rw/2+rw*i/24,x2=-rw/2+rw*(i+1)/24,curve=x=>retail.height*(fraction+.055*Math.sin(x/rw*Math.PI*2));
        beam(group,metal,[x1,curve(x1),-depth],[x2,curve(x2),-depth],.065);
      }
    }
    const mark=facade.wordmark;if(mark)sign(group,record.wordmark??record.tenant,rw*mark.x,retail.height*mark.y,.38,Math.min(mark.width,rw-.8),mark.height,0,null,mark.color??'#fff5df');
    if(record.continuousFacade){const slab=retail.verticalFloors?.[1]?.offset??record.storeyHeight;box(group,m.cream,0,slab-.16,-rd*.78,rw-.4,.16,rd*.42);}
    // Simplified visible displays, not a claim to have surveyed private rooms.
    for(const side of[-1,1]){
      const xx=side*rw*.33,zz=-rd*.66;floorDisplay(frame.floorAnchor,mount=>{box(mount,m.wood,xx,0,zz,2.8,.22,1.6);
      if(facade.display==='leather'){
        for(let i=0;i<3;i++){box(mount,i%2?m.cream:m.orange,xx-.8+i*.8,.30,zz,.5,.4,.2);beam(mount,metal,[xx-.8+i*.8-.13,.70,zz],[xx-.8+i*.8+.13,.70,zz],.045);}
      }else for(const offset of[-.65,.65]){
        for(const leg of[-1,1])box(mount,m.dark,xx+offset+leg*.1,.24,zz,.13,.7,.17);
        box(mount,side<0?m.dark:m.cream,xx+offset,.94,zz,.43,.58,.23);box(mount,m.cream,xx+offset,1.57,zz,.19,.22,.19);
        for(const arm of[-1,1])box(mount,m.cream,xx+offset+arm*.28,1.02,zz,.11,.48,.13);
      }
      });
      box(group,m.glow,xx,retail.height-.5,-rd*.45,2.5,.08,.35);
    }
    group.userData.facadeRecipe={...facade,tenant:record.tenant,sourcePhoto:record.image};
  }
  if(record.display==='electronics'){
    for(const side of[-1,1]){
      box(group,m.cream,side*rw*.27,.1,-rd*.44,1.15,retail.height-.4,1.15);obstacle(side*rw*.27,-rd*.44,1.15,1.15,retail.height,'retail-column');
      for(const fraction of[.25,.56,.8]){const xx=side*rw*.2,zz=-rd*fraction;floorDisplay(frame.floorAnchor,mount=>{box(mount,m.wood,xx,.76,zz,3.1,.12,1.15);box(mount,m.cream,xx,0,zz,2.6,.76,.72);
        for(let n=0;n<3;n++){box(mount,m.dark,xx-1+n,.89,zz,.42,.045,.3);box(mount,m.trim,xx-1+n,.935,zz,.3,.018,.2);}});}
    }
    box(group,m.dark,0,1.6,-rd+.25,8,4.4,.2);box(group,m.cream,0,1.8,-rd+.37,7.6,4,.035);
    for(let i=0;i<5;i++)box(group,i%2?m.aqua:m.orange,-2.8+i*1.4,2.7,-rd+.4,.9,1.6,.03);
    appleMark(group,0,retail.height*.72,.16,2.2);
  }
  if(record.fascia){box(group,m.red,0,retail.height-.88,.15,rw,.64,.2);sign(group,record.fascia,0,retail.height-.55,.27,12,.58,0,'#c52c36','#ffffff');}
  for(const logo of record.upperLogos??[]){
    const lx=rw*logo.xFraction,lw=logo.width,lh=logo.height;
    box(group,m.dark,lx,logo.y-(lh+.12)/2,.12,lw+.14,lh+.12,.16);
    box(group,m.trim,lx,logo.y+lh/2+.03,.18,lw+.18,.06,.12);
    box(group,m.trim,lx,logo.y-lh/2-.09,.18,lw+.18,.06,.12);
    sign(group,logo.text,lx,logo.y,.23,Math.max(.5,lw-.14),Math.max(.5,lh-.14),0,'#b82630','#f8f6f2',true);
  }
  // Path width is physical clear space, like ordinary footways. The common
  // pedestrian layout subtracts body radius; doing it here again collapses
  // a two-way doorway to one lane and traps opposing walkers at the threshold.
  const street=retailPoint(frame,4,doorX),streetY=sampleGround?sampleGround(street.x,street.z):frame.walkingElevation;
  if(!Number.isFinite(streetY))throw new RangeError('Retail street contact needs a finite ground height');
  entry.pedestrianPaths??=[];entry.pedestrianPaths.push({id:record.id+'-foyer',kind:'footway',width:door,widthBasis:'source doorway clear width; actor clearance applied by common path layout',authored:true,placement:record.planBasis,points:[{...street,y:streetY},{...retailPoint(frame,-2.3,doorX),y:frame.walkingElevation}]});
  registerWalkConnection(entry,{id:record.id+'-foyer',objectId,anchorRole:'entrance',levelRef,spaceId:record.id,kind:'street-door',width:door,source:record.source??record.planBasis,terminal:'modeled-foyer-back-wall',points:entry.pedestrianPaths.at(-1).points.map((p,i)=>({...p,level:i?'首层':'地面',...(i===0?{bind:'outdoor-ground',roadAccess:true}:{})}))});
  return{group,frame};
}
// Projected trim is only admitted against an exterior street and a checked
// support envelope. No element extends into pedestrian headroom.
export const SHOPFRONT_HEADROOM=2.75;
export const SHOPFRONT_OVERHANG=.44;
const shopBands=[0x6e4435,0x365653,0x76532c,0x4c5240];

export function genericShopfrontDetails(wall,{base,groundTop,seed=0,clearance}){
 if(wall.length<4||!clearance||!Number.isFinite(base)||!Number.isFinite(groundTop)||groundTop<3.24)return [];
 const width=Math.min(7,wall.length-.9);
 const along=wall.length/2, bottom=Math.max(2.90,groundTop*.72);
 const centre=depth=>[wall.a[0]+wall.tx*along+wall.nx*depth,wall.a[1]+wall.tz*along+wall.nz*depth];
 const u=[wall.tx,wall.tz],v=[wall.nx,wall.nz];
 const envelope={centre:centre(SHOPFRONT_OVERHANG/2),u,v,width,depth:SHOPFRONT_OVERHANG};
 const support=clearance(envelope);
 if(!Number.isFinite(support)||base+bottom-support<SHOPFRONT_HEADROOM||bottom+.34>groundTop)return [];
 const box=(kind,w,front,y,height,color,back=-.035)=>({kind,centre:centre((front+back)/2),u,v,width:w,depth:front-back,bottom:y,height,color});
 return [
  box('canopy',width,SHOPFRONT_OVERHANG,bottom,.095,0x483b33),
  box('canopy-step',width-.12,.34,bottom+.095,.06,0x9b8974),
  box('signboard',width-.28,.14,bottom+.155,.18,shopBands[seed%shopBands.length]),
  box('geometric-sign-band',width-.62,.15,bottom+.221,.046,0xe0ba7c,.137),
 ];
}
