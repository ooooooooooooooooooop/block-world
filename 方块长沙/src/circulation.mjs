import * as THREE from 'three';
import {levelElevation,levelReference,finishedFloorAnchor} from './building-levels.mjs';
import {buildingObjectId} from './place-bindings.mjs';
import {walkSolid,walkSurface} from './walk-spaces.mjs';
import {closeRoadDeckGeometry} from './road-sections.mjs';
import {regionShape} from './surface-openings.mjs';
import {boundarySegment} from './space-boundaries.mjs';
import {registerWalkConnection} from './walk-connections.mjs';

function contains(x,z,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
 const a=ring[j],b=ring[i];if((a[1]>z)!==(b[1]>z)&&x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])inside=!inside;
}return inside;}
const inRegion=(x,z,r)=>contains(x,z,r.polygon)&&!(r.holes??[]).some(h=>contains(x,z,h));
import {clamp} from './util/geom.mjs';
function sameRing(a,b){
 const close=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])<1e-6;
 const ring=r=>r.length>1&&close(r[0],r.at(-1))?r.slice(0,-1):r;
 a=ring(a);b=ring(b);if(a.length!==b.length)return false;
 for(let j=0;j<b.length;j++)if(close(a[0],b[j]))for(const direction of[-1,1])if(a.every((p,i)=>close(p,b[(j+direction*i+b.length)%b.length])))return true;
 return false;
}

// Compiled openings retain the vertical reason why a source floor can coexist
// with a flight. Compatible named-level changes keep the source plan; unsafe
// combinations require regeneration instead of reintroducing occupied floors.
function validateLevelSections(plan,levels){
 const section=plan.levelSections;if(!section)return;
 if(!(section.clearanceMetres>0&&section.treadThicknessMetres>0&&Array.isArray(section.bindings)))throw new RangeError('Invalid circulation section contract');
 for(const binding of section.bindings){
  const s=plan.stairs.find(s=>s.id===binding.connectorId),f=plan.floors.find(f=>f.level===binding.level);
  if(!s||!f||binding.along?.length!==2||!binding.along.every(Number.isFinite))throw new RangeError('Invalid circulation section binding');
  const length=Math.hypot(s.to.x-s.from.x,s.to.z-s.from.z),fromY=levelElevation(levels,s.from.level)+plan.finishOffset,toY=levelElevation(levels,s.to.level)+plan.finishOffset,rise=toY-fromY,steps=Math.ceil(rise/s.maxRiser),profile={...s,length,fromY,toY,steps,tread:(length-2*s.landingLength)/steps,riser:rise/steps},floorY=levelElevation(levels,f.level)+plan.finishOffset;
  if(binding.along[0]<0||binding.along[1]>length+1e-6||binding.along[1]<binding.along[0])throw new RangeError('Invalid circulation section interval');
  const clearance=binding.relationship==='floor-above-flight'?floorY-plan.slabThickness-plan.finishOffset-stairElevation(profile,binding.along[1]):binding.relationship==='floor-below-flight'?stairElevation(profile,binding.along[0])-section.treadThicknessMetres-floorY:NaN;
  if(!Number.isFinite(clearance)||clearance<section.clearanceMetres-1e-5)throw new RangeError('Circulation section is stale: regenerate against current named levels');
 }
}

// Horizontal Boolean operations are compiled from source plans. Runtime named
// levels split the current shell, keeping terrain/pitch changes coherent.
export function circulationVolumes(volumes,plan,levels,{spaceBaseElevation=0,hostBaseElevation=spaceBaseElevation,hostId=null}={}){
 validateLevelSections(plan,levels);
 if(![spaceBaseElevation,hostBaseElevation].every(Number.isFinite))throw new RangeError('Invalid circulation host datum');
 const offset=spaceBaseElevation-hostBaseElevation;
 const stages=plan.volumeStages?.map(s=>({id:s.id,lo:levelElevation(levels,s.from)+offset,hi:levelElevation(levels,s.to)+offset}));
 if(!stages?.length||Math.abs(stages[0].lo-offset)>1e-7||stages.some((s,i)=>!s.id||s.hi<=s.lo||i&&Math.abs(s.lo-stages[i-1].hi)>1e-6))throw new RangeError('Invalid circulation floor intervals');
 const terminal=plan.terminalBoundary;
 if(terminal){
  if(!['closed','open'].includes(terminal.kind)||!levels.points.some(p=>p.id===terminal.level))throw new RangeError('Invalid circulation terminal boundary');
  const last=stages.at(-1),top=levelElevation(levels,terminal.level)+offset,capId=terminal.level+'Slab';
  if(Math.abs(last.hi-top)>1e-6||terminal.kind==='closed'&&(!(plan.slabThickness>0)||last.id!==capId||Math.abs(last.hi-last.lo-plan.slabThickness)>1e-6)||terminal.kind==='open'&&stages.some(s=>s.id===capId))throw new RangeError('Circulation terminal interval is stale: regenerate against the declared boundary');
 }
 const bottom=stages[0].lo,top=stages.at(-1).hi;
 const out=[];
 for(const v of volumes){
  if(v.maxHeight<=bottom+1e-7||v.minHeight>=top-1e-7){out.push(Math.abs(v.minHeight-top)<1e-7?{...v,ceilingMaterial:'interiorCeiling'}:v);continue;}
  const variant=plan.variants.find(p=>(!p.hostId||p.hostId===hostId)&&sameRing(p.sourcePolygon,v.polygon)&&(p.sourceHoles??[]).length===(v.holes??[]).length&&(p.sourceHoles??[]).every(h=>(v.holes??[]).some(r=>sameRing(h,r))));
  if(!variant)throw new RangeError('Circulation plan is stale: regenerate against the current retail shell');
  if(v.minHeight<bottom-1e-7)out.push({...v,id:v.id+'-below-circulation',maxHeight:bottom});
  for(const stage of stages){const minHeight=Math.max(v.minHeight,stage.lo),maxHeight=Math.min(v.maxHeight,stage.hi);if(maxHeight-minHeight<1e-6)continue;
   for(const [i,p]of variant.cuts[stage.id].entries())out.push({...v,...p,id:`${v.id}-${stage.id}-${i}`,minHeight,maxHeight,canonical:v.canonical??v.polygon,interiorMaterial:'interiorWall',ceilingMaterial:'interiorCeiling'});
  }
  if(v.maxHeight>top)out.push({...v,id:v.id+'-above-circulation',minHeight:top,ceilingMaterial:'interiorCeiling'});
 }
 return out;
}

export function createCirculation(plan,{levels,baseElevation,heightAt=null}){
 const objectId=plan.objectId??buildingObjectId(plan.buildingId??plan.id),ref=(level,y=null)=>levelReference(levels,level,{objectId,spaceId:plan.id,sourceVersion:plan.mapVersion??null,y,source:plan.source});
 if(![baseElevation,plan.finishOffset].every(Number.isFinite)||!plan.id)throw new RangeError('Invalid circulation datum');
 if(new Set(plan.floors.map(f=>f.level)).size!==plan.floors.length)throw new RangeError('Duplicate circulation finished floor');
 // A platform may be supplied by another factory (for example heritage decks).
 // Its level still owns one anchor; do not manufacture a second visible floor.
  const references=new Set([...plan.floors.map(f=>f.level),...plan.stairs.flatMap(s=>[s.from,s.to]),...plan.route.points,...(plan.paths??[]).flatMap(p=>p.points),...(plan.navigation??[]).flatMap(p=>p.points)].map(p=>typeof p==='string'?p:p.bind==='outdoor-ground'&&!p.ownsLevel?null:p.level).filter(p=>p!=null));
 const anchors=new Map([...references].map(level=>[level,finishedFloorAnchor({id:plan.floors.find(f=>f.level===level)?.id??`${plan.id}:${level}`,level,levelRef:ref(level,baseElevation+levelElevation(levels,level)+plan.finishOffset),datumElevation:baseElevation+levelElevation(levels,level),bottom:plan.finishOffset})]));
 const floors=plan.floors.map(f=>({...f,y:anchors.get(f.level).y,anchor:anchors.get(f.level)}));
 const elevation=id=>{const anchor=anchors.get(id);if(!anchor)throw new RangeError('Missing circulation finished floor: '+id);return anchor.y;};
 const pointElevation=p=>{if(p.bind!=='outdoor-ground')return elevation(p.level);const y=heightAt?.(p.x,p.z);if(!Number.isFinite(y))throw new RangeError('Outdoor circulation endpoint needs actual ground');return y;};
 const stairs=plan.stairs.map(s=>{
  if(s.handrails!=null&&!['both','none'].includes(s.handrails))throw new RangeError('Invalid stair handrail policy');
  if(s.construction!=null&&!['grounded','open'].includes(s.construction))throw new RangeError('Invalid stair construction');
  if(s.sourceAccess&&(!['public','tenant','unresolved'].includes(s.sourceAccess.kind)||s.sourceAccess.publicNavigation!==(s.sourceAccess.kind==='public')||s.sourceAccess.endpoints?.length!==2||s.sourceAccess.endpoints.some((p,i)=>p.level!==(i?s.to:s.from).level||p.sourcePointId!==(i?s.to:s.from).sourcePointId)))throw new RangeError('Invalid circulation source access');
   const dx=s.to.x-s.from.x,dz=s.to.z-s.from.z,arc=s.arc,length=arc?arc.radius*Math.abs(arc.sweep):Math.hypot(dx,dz),fromY=pointElevation(s.from),toY=pointElevation(s.to),rise=toY-fromY;
   if(arc&&(![arc.x,arc.z,arc.radius,arc.start,arc.sweep].every(Number.isFinite)||arc.radius<=s.width/2||Math.abs(arc.sweep)>2*Math.PI+1e-8||s.construction==='grounded'||[[s.from,arc.start],[s.to,arc.start+arc.sweep]].some(([p,a])=>Math.hypot(p.x-arc.x-arc.radius*Math.cos(a),p.z-arc.z-arc.radius*Math.sin(a))>1e-6)))throw new RangeError('Invalid circulation arc');
  if(!(rise>0&&s.width>1&&s.landingLength>0&&length>2*s.landingLength+1&&s.maxRiser>0))throw new RangeError('Invalid circulation connector');
  const steps=Math.ceil(rise/s.maxRiser),run=length-2*s.landingLength;
   return {...s,length,fromY,toY,steps,tread:run/steps,riser:rise/steps,...(!arc?{tx:dx/length,tz:dz/length,nx:-dz/length,nz:dx/length}:{}),...(s.construction==='grounded'?{baseY:s.baseY??fromY-.22}:{})};
 });
 validateLevelSections(plan,levels);
 const path=route=>({...route,kind:'footway',authored:true,placement:plan.basis,points:route.points.map(p=>({...p,y:pointElevation(p)})),...(route.layoutPoints?{layoutPoints:route.layoutPoints.map(p=>({...p,y:pointElevation(p)}))}:{})});
 const primary=path(plan.route);
 return {id:plan.id,name:plan.name,objectId,entryPathId:plan.entryPathId??null,entryPathIds:plan.entryPathIds??(plan.entryPathId?[plan.entryPathId]:[]),levelReferences:Object.fromEntries([...references].map(level=>[level,anchors.get(level).levelRef])),buildingId:plan.buildingId,source:plan.source,mapVersion:plan.mapVersion,dimensionsEstimated:plan.dimensionsEstimated,
  baseElevation,levelScheduleId:levels.id,datumLevel:levels.datum,floors,stairs,guards:plan.guards??[],
   path:primary,paths:[primary,...(plan.paths??[]).map(path)],navigation:(plan.navigation??[]).map(path),approaches:plan.approaches??[]};
}

// Indoor geometry can be assembled without a terrain sampler. Public exterior
// approaches bind in a second, explicit stage when their owning world is loaded.
export function bindPublicApproaches(c,entry,{heightAt}){
 if(typeof heightAt!=='function')throw new TypeError('Public approaches need actual loaded ground');
 const paths=[];
 for(const source of c.approaches){
  if(!c.floors.some(f=>f.level===source.supportDomain?.level)||source.points?.length<2)throw new RangeError('Public approach needs its named indoor floor');
  const bind=p=>{const groundY=heightAt(p.x,p.z);if(!Number.isFinite(groundY))throw new RangeError('Public approach has missing ground');return{...p,y:p.supportRole==='indoor'?c.floors.find(f=>f.level===source.supportDomain.level).y:groundY,bind:'outdoor-ground',roadAccess:p.supportRole==='exterior'};},points=(source.layoutPoints??source.points).map(bind),endpoints=source.points.map(bind);
  const path={...source,points,owner:entry.key,spaceId:c.id,kind:'footway',authored:true,source:c.source,placement:'Registered public source edge; actual exterior ground and owned indoor floor'};
  entry.navigationPaths??=[];entry.navigationPaths.push(path);
  registerWalkConnection(entry,{...path,objectId:c.objectId,sourceVersion:c.mapVersion,points:endpoints,layoutPoints:points,layoutPolicy:'source-interface',spaceId:c.id,kind:'public-approach',sourceEndpoints:source.sourceEndpoints.map(p=>({...p,y:c.floors.find(f=>f.level===source.supportDomain.level).y}))});paths.push(path);
 }
 return paths;
}
export function stairCoordinates(s,x,z){
 if(s.arc){const a=s.arc,tau=2*Math.PI,theta=(Math.atan2(z-a.z,x-a.x)-a.start)*Math.sign(a.sweep);return{along:((theta%tau+tau)%tau)*a.radius,lateral:Math.hypot(x-a.x,z-a.z)-a.radius};}
 const dx=x-s.from.x,dz=z-s.from.z;return {along:dx*s.tx+dz*s.tz,lateral:dx*s.nx+dz*s.nz};
}
export function stairStation(s,along,lateral=0){
 if(s.arc){const a=s.arc,t=a.start+Math.sign(a.sweep)*along/a.radius,r=a.radius+lateral;return{x:a.x+r*Math.cos(t),z:a.z+r*Math.sin(t)};}
 return{x:s.from.x+s.tx*along+s.nx*lateral,z:s.from.z+s.tz*along+s.nz*lateral};
}
export function stairElevation(s,along){
 const step=clamp(Math.ceil((along-s.landingLength)/s.tread-1e-7),0,s.steps);
 return s.fromY+step*s.riser;
}
export function circulationSurfaceAt(circulations,x,z,referenceHeight=null){
 const candidates=[];
 for(const c of circulations??[]){
   for(const s of c.stairs){
    const p=stairCoordinates(s,x,z);if(p.along< -1e-5||p.along>s.length+1e-5||Math.abs(p.lateral)>s.width/2)continue;
    const fullTurnSeam=s.arc&&Math.abs(Math.abs(s.arc.sweep)-2*Math.PI)<1e-8&&Math.min(p.along,s.length-p.along)<1e-6;
    for(const y of fullTurnSeam?[s.fromY,s.toY]:[stairElevation(s,p.along)])candidates.push({id:s.id,kind:s.kind,priority:0,placeName:c.name,placeId:c.buildingId,level:s.from.level+' → '+s.to.level,y});
   }
  for(const f of c.floors)if((referenceHeight==null||Math.abs(f.y-referenceHeight)<=1.25)&&f.regions.some(r=>inRegion(x,z,r)))candidates.push({id:f.id,kind:'floor',priority:1,placeName:c.name,placeId:c.buildingId,level:f.level,y:f.y});
 }
 const usable=candidates.filter(c=>referenceHeight==null||Math.abs(c.y-referenceHeight)<=1.25);
 usable.sort((a,b)=>referenceHeight==null?a.y-b.y:a.priority-b.priority||Math.abs(a.y-referenceHeight)-Math.abs(b.y-referenceHeight));
 return usable[0]??null;
}

// The same stair profile creates actual treads, handrails, physical barriers
// and actor support. Furniture records use world coordinates, meshes tile local.
export function stairFootprint(s,{margin=0}={}){
 if(s.arc)throw new RangeError('A linear stair footprint cannot represent an arc');
 const overlap=s.landingOverlapMetres??0,w=s.width/2+margin,a=-overlap-margin,b=s.length+overlap+margin;
 if(![s.from.x,s.from.z,s.tx,s.tz,s.nx,s.nz,w,a,b].every(Number.isFinite)||w<=0||b<=a)throw new RangeError('Invalid resolved stair footprint');
 return{polygon:[[a,-w],[b,-w],[b,w],[a,w]].map(([t,l])=>[s.from.x+s.tx*t+s.nx*l,s.from.z+s.tz*t+s.nz*l]),holes:[]};
}
// Only decorative boxes share matrices. Treads and floor meshes keep their
// individual source geometry for support, ownership and spatial queries.
function trimBoxes(group){
 const buckets=new Map(),matrix=new THREE.Matrix4(),scale=new THREE.Vector3();
 return {
  add(material,position,rotation,x,y,z,shadows=false){
   const key=material.id+':'+shadows;
   if(!buckets.has(key))buckets.set(key,{material,shadows,parts:[]});
   const {parts}=buckets.get(key);
   matrix.compose(position,rotation,scale.set(x,y,z)).toArray(parts,parts.length);
  },
  flush(){
   for(const {material,shadows,parts} of buckets.values()){
    const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),material,parts.length/16);
    mesh.instanceMatrix.array.set(parts);
    mesh.castShadow=mesh.receiveShadow=shadows;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    group.add(mesh);
   }
  }
 };
}
function guardBeam(group,entry,a,b,width,material,trim){
 const av=new THREE.Vector3(a.x-entry.originX,a.y,a.z-entry.originZ),bv=new THREE.Vector3(b.x-entry.originX,b.y,b.z-entry.originZ),d=bv.clone().sub(av);
 const length=d.length(),position=av.add(bv).multiplyScalar(.5);
 const rotation=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());
 if(trim)return trim.add(material,position,rotation,width,length,width,true);
 const o=new THREE.Mesh(new THREE.BoxGeometry(width,length,width),material);
 o.position.copy(position);o.quaternion.copy(rotation);o.castShadow=o.receiveShadow=true;group.add(o);
}
// Open metal guarding: drawing and occupied strip use the same end stations.
export function renderOpenGuard(group,entry,points,material,{id,kind,source,trim}){
 entry.furniture??=[];
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],lerp=t=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});
  if(Math.hypot(b.x-a.x,b.z-a.z)<1e-6)continue;
  for(const height of [.12,1.08])guardBeam(group,entry,{...a,y:a.y+height},{...b,y:b.y+height},.065,material,trim);
  const n=Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.22);
  for(let j=i===1?0:1;j<=n;j++){const p=lerp(j/n);guardBeam(group,entry,p,{...p,y:p.y+1.08},.042,material,trim);}
  entry.furniture.push(boundarySegment({...a,minY:a.y,maxY:a.y+1.12},{...b,minY:b.y,maxY:b.y+1.12},.12,{id:id+':'+i,kind,source}));
 }
}

// Closed caps for non-rectangular treads/landings. The same triangles provide
// contact and underside occupancy, including the inner edge of the stairwell.
export function renderCirculationSlab(group,entry,rows,material,{depth,metadata,contactGroup,kind='walking-solid',footContactSkin=0}){
 const positions=rows.flatMap(row=>row.flatMap(p=>[p.x-entry.originX,p.y,p.z-entry.originZ])),indices=[];
 for(let i=1;i<rows.length;i++){const a=2*(i-1);indices.push(a,a+1,a+2,a+1,a+3,a+2);}
 const top=new THREE.BufferGeometry();top.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));top.setIndex(indices);top.userData.roadBandTopology='shared-indexed-strip';
 const mesh=new THREE.Mesh(closeRoadDeckGeometry(top,entry,depth),material);mesh.name=metadata.id;mesh.castShadow=mesh.receiveShadow=true;
 walkSurface(mesh,metadata);walkSolid(mesh,{id:metadata.id,mode:'profiled-solid',kind,contactGroup,walkableCap:true,footContactSkin});group.add(mesh);return mesh;
}
export function renderCirculation(c,entry,{floor,metal,glass,light,instanceTrim=false}){
 entry.furniture??=[];
 const group=new THREE.Group();group.name=c.id;
 let boundaryIndex=0;
 const obstacle=(a,b,width,minY,maxY,kind,endMinY=minY,endMaxY=maxY,options={})=>entry.furniture.push(boundarySegment({...a,minY,maxY},{...b,minY:endMinY,maxY:endMaxY},width,{...options,id:`${c.id}:${kind}:${boundaryIndex++}`,kind,circulationId:c.id,source:c.source}));
 const trim=instanceTrim?trimBoxes(group):null;
 const beam=(a,b,width,material)=>guardBeam(group,entry,a,b,width,material,trim);
 for(const f of c.floors)for(const [index,r]of f.regions.entries()){
  const shape=regionShape(r,entry);
  const g=new THREE.ShapeGeometry(shape);g.rotateX(-Math.PI/2);const p=g.attributes.position,uv=new Float32Array(p.count*2);for(let i=0;i<p.count;i++){uv[i*2]=p.getX(i)/3;uv[i*2+1]=p.getZ(i)/3;}g.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  const mesh=new THREE.Mesh(g,floor);mesh.position.y=f.anchor.y;mesh.name=`circulation-floor-${f.id}-${index}`;mesh.userData.circulationFloor={id:f.id,y:f.y};mesh.receiveShadow=true;walkSurface(mesh,{id:`${c.id}:${f.id}`,objectId:c.objectId,spaceId:c.id,levelRef:f.anchor.levelRef,mountAnchor:f.anchor,kind:'floor',placeName:c.name,placeId:c.buildingId,level:f.level,source:c.source});group.add(mesh);
 }
  for(const s of c.stairs){
   if(s.arc){
    const cuts=[0,...Array.from({length:s.steps+1},(_,i)=>s.landingLength+s.tread*i),s.length];
    const meta={objectId:c.objectId,spaceId:c.id,levelRefs:[c.levelReferences[s.from.level],c.levelReferences[s.to.level]],levels:[s.from.level,s.to.level],kind:s.kind,priority:0,placeName:c.name,level:s.from.level+' → '+s.to.level,source:c.source,public:true,steppedTread:true};
    for(let i=1;i<cuts.length;i++){
     const a=cuts[i-1],b=cuts[i],n=Math.ceil((b-a)/.24),y=stairElevation(s,(a+b)/2),rows=Array.from({length:n+1},(_,j)=>[-s.width/2,s.width/2].map(w=>({...stairStation(s,a+(b-a)*j/n,w),y})));
     const mesh=renderCirculationSlab(group,entry,rows,floor,{depth:.22,metadata:{...meta,id:s.id+':tread-'+(i-1)}});
     mesh.userData.circulationTread={connector:s.id,index:i-1,topY:y,bottomY:y-.22,construction:'open'};
    }
    if(s.handrails!=='none')for(const side of[-1,1]){
     const count=Math.ceil(s.length/.32),points=Array.from({length:count+1},(_,i)=>{const d=s.length*i/count,y=s.fromY+(s.toY-s.fromY)*clamp((d-s.landingLength)/(s.length-2*s.landingLength),0,1);return{...stairStation(s,d,side*s.width/2),y};});
     renderOpenGuard(group,entry,points,glass,{id:s.id+':rail:'+side,kind:'circulation-handrail',source:c.source,trim});
    }
    continue;
   }
  const position=(along,lateral=0)=>({x:s.from.x+s.tx*along+s.nx*lateral,z:s.from.z+s.tz*along+s.nz*lateral});
  if(s.construction==='grounded'&&(!Number.isFinite(s.baseY)||s.baseY>=s.fromY))throw new RangeError('Grounded stair needs a lower foundation');
  const tread=(a,b,y,index)=>{const thickness=s.construction==='grounded'?y-s.baseY:s.treadThicknessRatio==null?.16:Math.min(.16,s.riser*s.treadThicknessRatio),p=position((a+b)/2),o=new THREE.Mesh(new THREE.BoxGeometry(s.width,thickness,b-a),metal);o.position.set(p.x-entry.originX,y-thickness/2,p.z-entry.originZ);o.rotation.y=Math.atan2(s.tx,s.tz);o.name=`circulation-tread-${s.id}-${index}`;o.userData.circulationTread={connector:s.id,index,topY:y,construction:s.construction??'open',bottomY:y-thickness};o.castShadow=o.receiveShadow=true;walkSurface(o,{id:`${c.id}:${s.id}`,objectId:c.objectId,spaceId:c.id,levelRefs:[c.levelReferences[s.from.level],c.levelReferences[s.to.level]].filter(Boolean),levels:[s.from.level,s.to.level],kind:s.kind,priority:0,solid:true,placeName:c.name,placeId:c.buildingId,level:s.from.level+' → '+s.to.level,source:c.source});group.add(o);
   if(s.steppedTread){
    o.userData.walkSurface.steppedTread=true;
    walkSolid(o,{id:o.name,walkableCap:true});
   }
   const q=position(b-.03),center=new THREE.Vector3(q.x-entry.originX,y+.01,q.z-entry.originZ);
   if(trim)trim.add(light,center,o.quaternion,s.width-.12,.018,.055);
   else{
    const lip=new THREE.Mesh(new THREE.BoxGeometry(s.width-.12,.018,.055),light);
    lip.position.copy(center);lip.rotation.y=o.rotation.y;group.add(lip);
   }
  };
  const overlap=s.landingOverlapMetres??0;
  tread(-overlap,s.landingLength,s.fromY,0);
  for(let i=1;i<=s.steps;i++)tread(s.landingLength+(i-1)*s.tread,s.landingLength+i*s.tread,s.fromY+i*s.riser,i);
  tread(s.length-s.landingLength,s.length+overlap,s.toY,s.steps+1);
  // A visible, physically modelled stair can lead into a tenant rather than
  // the public corridor. Retain its source model without advertising that
  // unmodelled private destination as a public navigation connection.
  if(!s.sourceAccess||s.sourceAccess.publicNavigation)registerWalkConnection(entry,{id:s.id,objectId:c.objectId,sourceVersion:c.mapVersion,spaceId:c.id,kind:'level-connector',width:s.width,source:c.source,sourceAccess:s.sourceAccess,
   points:[{...s.from,y:s.fromY},{...s.to,y:s.toY}]});
  for(const side of(s.handrails==='none'?[]:[-1,1])){
   const begin=s.guardStartMetres??0,end=s.length-(s.guardEndMetres??0),stations=begin<end?[begin,...[s.landingLength,s.length-s.landingLength].filter(t=>t>begin&&t<end),end]:[];
   for(let i=1;i<stations.length;i++){
    const a=position(stations[i-1],side*s.width/2),b=position(stations[i],side*s.width/2),ya=stairElevation(s,stations[i-1]),yb=stairElevation(s,stations[i]);
    beam({...a,y:ya+1.05},{...b,y:yb+1.05},.10,metal);
    // Small barrier sections follow the slope; a whole tall AABB would block
    // the lower landing or people passing beneath an upper flight.
    const count=Math.ceil((stations[i]-stations[i-1])/.45);
    for(let k=0;k<count;k++){const u=stations[i-1]+(stations[i]-stations[i-1])*k/count,v=stations[i-1]+(stations[i]-stations[i-1])*(k+1)/count,ya=stairElevation(s,u),yb=stairElevation(s,v);obstacle(position(u,side*s.width/2),position(v,side*s.width/2),.16,ya,ya+1.2+s.riser,'circulation-handrail',yb,yb+1.2+s.riser);}
   }
   for(let at=0;at<=s.length;at+=2.4){const p=position(at,side*s.width/2),y=stairElevation(s,at);beam({...p,y},{...p,y:y+1.05},.06,metal);}
  }
 }
 for(const guard of c.guards){const f=c.floors.find(f=>f.level===guard.level),a={x:guard.a[0],z:guard.a[1]},b={x:guard.b[0],z:guard.b[1]};
  beam({...a,y:f.y+1.05},{...b,y:f.y+1.05},.07,metal);obstacle(a,b,.14,f.y,f.y+1.15,'circulation-guard');
  const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);if(len>.1){
   const center=new THREE.Vector3((a.x+b.x)/2-entry.originX,f.y+.53,(a.z+b.z)/2-entry.originZ);
   const yaw=-Math.atan2(dz,dx);
   if(trim)trim.add(glass,center,new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw),len,.93,.035);
   else{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(len,.93,.035),glass);
    mesh.position.copy(center);mesh.rotation.y=yaw;group.add(mesh);
   }
  }
  for(const p of[a,b])beam({...p,y:f.y},{...p,y:f.y+1.05},.045,metal);
 }
  trim?.flush();
  entry.circulations??=[];entry.circulations.push(c);entry.pedestrianPaths??=[];entry.pedestrianPaths.unshift(...c.paths.filter(path=>path.ambientPatrol!==false));
  for(const path of c.paths)registerWalkConnection(entry,{id:path.id,objectId:c.objectId,sourceVersion:c.mapVersion,anchorRole:c.entryPathIds.includes(path.id)?'entrance':null,spaceId:c.id,kind:'public-floor-path',width:path.width,source:c.source,...(path.physicalValidation?{physicalValidation:path.physicalValidation}:{}),...(path.contactPolicy?{contactPolicy:path.contactPolicy}:{}),points:path.points.map(p=>({...p,roadAccess:p.roadAccess??(p.level===c.datumLevel)}))});
   entry.navigationPaths??=[];entry.navigationPaths.push(...c.paths.filter(path=>path.ambientPatrol===false),...c.navigation??[]);
  for(const path of c.navigation??[])registerWalkConnection(entry,{id:path.id,objectId:c.objectId,sourceVersion:c.mapVersion,spaceId:c.id,kind:'public-floor-source-edge',layoutPolicy:'source-corridor',width:path.width,oneWay:path.oneWay,source:c.source,sourcePointIds:path.sourcePointIds,...(path.layoutPoints?{layoutPoints:path.layoutPoints}:{}),points:path.points.map(p=>({...p,roadAccess:p.level===c.datumLevel}))});
 return group;
}
