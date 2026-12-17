import * as THREE from 'three';
import {regionContains,regionShape} from './surface-openings.mjs';
import {horizontalSurfaceUV} from './city-surfaces.mjs';
import {closeRoadDeckGeometry,prepareRoadSection,roadBandGeometry,ROAD_SECTION_DEFAULTS} from './road-sections.mjs';
import {walkSurface,walkSolid} from './walk-spaces.mjs';
import {registerWalkConnection} from './walk-connections.mjs';
import {waterHeightAt} from './water-bodies.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';

const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z),point=p=>({x:p[0],y:p[1],z:p[2]}),clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const polylineLength=points=>points.slice(1).reduce((n,p,i)=>n+dist(points[i],p),0);
function station(points,t){let remaining=clamp(t,0,1)*polylineLength(points);for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],n=dist(a,b);if(remaining<=n||i===points.length-1){const k=n?clamp(remaining/n,0,1):0;return{x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k,z:a.z+(b.z-a.z)*k};}remaining-=n;}return points.at(-1);}
function arc(points,ids,from,to){const start=ids.indexOf(from),end=ids.indexOf(to),n=ids.length-1;if(start<0||end<0||start===end)return null;const result=[points[start]];let i=start;while(i!==end){i=(i+1)%n;result.push(points[i]);if(result.length>n+1)return null;}return result;}

// Resampling inserts anonymous points between original source nodes. Preserve
// consecutive *native* identities for runtime body checks after that sampling.
export function sourceAreaBindings(areas){
 const nativeAreaEdges=new Map(),nativeAreaNodes=new Map();
 for(const area of areas){
  for(const anchor of area.anchors??[])nativeAreaNodes.set(area.sourceKey+'#'+String(anchor.id),{id:anchor.id,x:anchor.point.x,z:anchor.point.z});
  const ids=(area.boundaryNodeIds??[]).filter(id=>id!=null);
  for(let i=1;i<ids.length;i++)nativeAreaEdges.set([String(ids[i-1]),String(ids[i])].sort().join('/'),area.sourceKey);
 }
 return{nativeAreaEdges,nativeAreaNodes};
}

// Each configuration is source-specific; this assembly never infers a bridge
// identity, a floor elevation or a shore connection from proximity alone.
// Layer spacing, pier locations and colour are visual estimates, not surveys.
export function spanningPublicDecks(data,entry,configurations){
 const roads=data.roads??[],out=[];
 for(const c of configurations){
  if(!(Number.isFinite(c?.baySpacing)&&c.baySpacing>=2&&c.baySpacing<=20&&Array.isArray(c.pierFractions)&&c.pierFractions.every(t=>Number.isFinite(t)&&t>0&&t<1)))continue;
  const road=roads.find(r=>String(r.id)===c.sourceId),west=roads.find(r=>String(r.id)===c.shoreRoads[0]),east=roads.find(r=>String(r.id)===c.shoreRoads[1]);
  if(!road?.bridge||road.kind!=='pedestrian'||!west||!east||!Array.isArray(road.nativeNodeIds))continue;
  const ids=road.nativeNodeIds,ps=road.points.map(point);if(ps.length!==ids.length||ids[0]!==ids.at(-1)||dist(ps[0],ps.at(-1))>.02)continue;
  const pairs=c.shoreNodes;if(pairs.length!==2||pairs.some((pair,i)=>pair.some(id=>!ids.includes(id)||!(i?east:west).nativeNodeIds?.includes(id))))continue;
  if(ps.some(p=>p.x<entry.originX||p.x>entry.originX+entry.terrain.size||p.z<entry.originZ||p.z>entry.originZ+entry.terrain.size))continue;
  const a=arc(ps,ids,pairs[0][1],pairs[1][1]),reverse=arc(ps,ids,pairs[1][0],pairs[0][0]);if(!a||!reverse)continue;
  const b=[...reverse].reverse(),lengths=[polylineLength(a),polylineLength(b)],span=dist(station(a,0),station(a,1));
  if(lengths.some(n=>n<c.minimumSpan||n>c.maximumSpan)||span<c.minimumSpan*.8)continue;
  const polygon=ps.map(p=>[p.x,p.z]),area={id:road.id,sourceKey:'way/'+road.id,kind:road.kind,name:road.name,surface:road.surface,polygon,holes:[]},centre=t=>{const u=station(a,t),v=station(b,t);return{x:(u.x+v.x)/2,y:(u.y+v.y)/2,z:(u.z+v.z)/2};};
  if(!data.water?.some(w=>regionContains(w,centre(.5).x,centre(.5).z)))continue;
  const anchor=(id,bank)=>{const i=ids.indexOf(id),k=bank.nativeNodeIds.indexOf(id),p=ps[i],q=point(bank.points[k]);if(dist(p,q)>.02||Math.abs(p.y-q.y)>.025)return null;return{id,point:p,road:bank.id};};
  const anchors=[...pairs[0].map(id=>anchor(id,west)),...pairs[1].map(id=>anchor(id,east))];if(anchors.some(x=>!x))continue;
  const w=centre(0),e=centre(1),dx=e.x-w.x,dz=e.z-w.z,den=dx*dx+dz*dz;if(den<1)continue;
  // Preserve each of the four source shore elevations, rather than averaging
  // two unequal bank contacts into a lip below/inside the finished platform.
  const [w0,w1,e0,e1]=anchors.map(a=>a.point);
  const height=(x,z)=>{
   let t=clamp(((x-w.x)*dx+(z-w.z)*dz)/den,0,1),u=.5;
   for(let i=0;i<5;i++){
    const bx=w0.x+(e0.x-w0.x)*t,bz=w0.z+(e0.z-w0.z)*t,vx=(w1.x-w0.x)+((e1.x-e0.x)-(w1.x-w0.x))*t,vz=(w1.z-w0.z)+((e1.z-e0.z)-(w1.z-w0.z))*t;
    u=clamp(((x-bx)*vx+(z-bz)*vz)/(vx*vx+vz*vz||1),0,1);
    const ax=w0.x+(w1.x-w0.x)*u,az=w0.z+(w1.z-w0.z)*u,xx=(e0.x+(e1.x-e0.x)*u)-ax,zz=(e0.z+(e1.z-e0.z)*u)-az;
    t=clamp(((x-ax)*xx+(z-az)*zz)/(xx*xx+zz*zz||1),0,1);
   }
   return (1-t)*(w0.y+(w1.y-w0.y)*u)+t*(e0.y+(e1.y-e0.y)*u);
  };
  // The bank nodes are mapped; assigning them to the upper deck follows
  // photographic evidence. Floor elevations and the profile are estimates.
  const profile=c.levelProfile;
  if(!profile||!Number.isFinite(profile.lowerDepth)||!(profile.lowerDepth>0)||!Array.isArray(profile.rise)||profile.rise.length<2||profile.rise.some((v,i)=>!Array.isArray(v)||v.length!==2||!v.every(Number.isFinite)||v[0]<0||v[0]>1||v[1]<0||i&&v[0]<=profile.rise[i-1][0])||profile.rise[0][0]!==0||profile.rise[0][1]!==0||profile.rise.at(-1)[0]!==1||profile.rise.at(-1)[1]!==0||profile.plantingBands!=null&&(!Array.isArray(profile.plantingBands)||profile.plantingBands.some(b=>!b||![b.left,b.right,b.start,b.spacing,b.length].every(Number.isFinite)||b.left<0||b.right>1||b.right<=b.left||b.start<0||b.start>=.5||b.spacing<=0||b.length<=0||!Number.isInteger(b.count)||b.count<0||b.count>100))||!Array.isArray(profile.approaches)||profile.approaches.length!==2||profile.approaches.some(a=>!a||!c.shoreRoads.includes(a.road)||!Array.isArray(a.hint)||a.hint.length!==2||!a.hint.every(Number.isFinite)||!Array.isArray(a.via)||a.via.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))||!Number.isFinite(a.t)||a.t<=0||a.t>=1||![0,1].includes(a.side??0))||profile.approaches[0].t+.07>=profile.approaches[1].t)continue;
  const rise=t=>{t=clamp(t,0,1);for(let i=1;i<profile.rise.length;i++){const [ta,ya]=profile.rise[i-1],[tb,yb]=profile.rise[i];if(t<=tb)return ya+(yb-ya)*(t-ta)/(tb-ta);}return profile.rise.at(-1)[1];};
  const centres=Array.from({length:21},(_,i)=>centre(i/20)),interior=centres.map((p,i)=>({...p,y:height(p.x,p.z)+ROAD_SECTION_DEFAULTS.surfaceY+rise(i/20)}));
  const bodyMargin=ACTOR_BODY.radius+ACTOR_BODY.gap/2+.08;
  if(interior.slice(1,-1).some(p=>Array.from({length:12},(_,i)=>i*Math.PI/6).some(t=>!regionContains(area,p.x+bodyMargin*Math.cos(t),p.z+bodyMargin*Math.sin(t)))))continue;
  out.push({...area,anchors,boundaryNodeIds:ids,height,centre,rise,interior,sides:[a,b],config:c,spanKind:'two-level-truss',heightBasis:'Upper bank datum from mapped road heights; variable profile and lower level are photo- and structural-envelope-informed estimates, not surveyed floor elevations.'});
 }
 return out;
}
// Strip sections follow both source boundary curves. This permits a real
// longitudinal profile: a polygon with corner vertices alone cannot express it.
function strip(area,entry,{from=0,to=1,left=0,right=1,steps=100,level='upper',lift=0}={}){
 const positions=[],indices=[],lower=area.config.levelProfile.lowerDepth;
 for(let i=0;i<=steps;i++){
  const t=from+(to-from)*i/steps,a=station(area.sides[0],t),b=station(area.sides[1],t);
  for(const k of [left,right]){const x=a.x+(b.x-a.x)*k,z=a.z+(b.z-a.z)*k,y=area.height(x,z)+ROAD_SECTION_DEFAULTS.surfaceY+(level==='upper'?area.rise(t):-lower)+lift;positions.push(x-entry.originX,y,z-entry.originZ);}
 }
 for(let i=0;i<steps;i++){const j=2*i;indices.push(j,j+2,j+1,j+1,j+2,j+3);}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setIndex(indices);g.computeVertexNormals();g.userData.roadBandTopology='shared-indexed-strip';return g;
}
function cap(area,entry,material,id,level){
 let g=strip(area,entry,{level});horizontalSurfaceUV(g,entry,material.map?.userData?.repeatMetres??4);g=closeRoadDeckGeometry(g,entry,.35,material.map?.userData?.repeatMetres??4);
 const mesh=new THREE.Mesh(g,material);mesh.receiveShadow=true;walkSurface(mesh,{id,priority:0,defaultPriority:2,kind:'native-bridge',level,public:true,maxLeadingRise:.2,sourceKey:area.sourceKey});
 walkSolid(mesh,{id,kind:'native-bridge-deck',mode:'profiled-solid',contactGroup:entry.key+'-'+area.id+'-'+level,walkableCap:true,footContactSkin:.025});entry.group.add(mesh);return mesh;
}
function underside(area,entry,material){const g=strip(area,entry,{level:'upper',lift:-.355});entry.group.add(new THREE.Mesh(g,material));}
function planting(area,entry,material){
 // Aerial imagery supports two long green bands and pedestrian gaps. Their
 // species, detailed contents and exact edges remain approximate.
 for(const band of area.config.levelProfile.plantingBands??[])for(let i=0;i<band.count;i++){
  const {left,right,start,spacing,length}=band,from=start+i*spacing,to=Math.min(1-start,from+length);if(!(left>=0&&right<=1&&right>left&&to>from))continue;
  const g=strip(area,entry,{from,to,left,right,steps:12,lift:.018});horizontalSurfaceUV(g,entry,material.map?.userData?.repeatMetres??4);const m=new THREE.Mesh(g,material);m.receiveShadow=true;entry.group.add(m);
 }
}
function dashedCentre(area,entry,material){
 const points=area.interior,length=polylineLength(points),positions=[],lower=area.config.levelProfile.lowerDepth;
 for(let d=4;d<length-4;d+=4.8){
  const a=station(points,d/length),b=station(points,Math.min(1,(d+1.4)/length)),dx=b.x-a.x,dz=b.z-a.z,n=Math.hypot(dx,dz);if(n<.1)continue;
  const nx=-dz/n*.07,nz=dx/n*.07,v=(p,x,z)=>[p.x+x-entry.originX,area.height(p.x+x,p.z+z)+ROAD_SECTION_DEFAULTS.surfaceY-lower+.012,p.z+z-entry.originZ];
  const al=v(a,nx,nz),ar=v(a,-nx,-nz),bl=v(b,nx,nz),br=v(b,-nx,-nz);positions.push(...al,...bl,...ar,...bl,...br,...ar);
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.computeVertexNormals();entry.group.add(new THREE.Mesh(g,material));
}
function rail(entry,a,b,y0,y1,material,id){
 const dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);if(length<.1)return;
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(length,1.18,.12),material);mesh.position.set((a.x+b.x)/2-entry.originX,(y0+y1)/2+.59,(a.z+b.z)/2-entry.originZ);mesh.rotation.y=-Math.atan2(dz,dx);
 mesh.visible=false;walkSolid(mesh,{id,kind:'bridge-railing'});entry.group.add(mesh);
}
function makeInstances(entry,segments,material){
 if(!segments.length)return;const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),material,segments.length),dummy=new THREE.Object3D(),up=new THREE.Vector3(0,1,0);
 for(const [i,s] of segments.entries()){const a=new THREE.Vector3(s.a.x-entry.originX,s.a.y,s.a.z-entry.originZ),b=new THREE.Vector3(s.b.x-entry.originX,s.b.y,s.b.z-entry.originZ),delta=b.clone().sub(a);dummy.position.copy(a).add(b).multiplyScalar(.5);dummy.quaternion.setFromUnitVectors(up,delta.clone().normalize());dummy.scale.set(s.width,delta.length(),s.width);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);}
 mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();entry.group.add(mesh);
}
function nearestOnRoad(road,x,z){
 let best=null;for(let i=1;i<road.points.length;i++){const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z,t=clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1),0,1),p={x:a.x+dx*t,y:a.y+(b.y-a.y)*t,z:a.z+dz*t},d=Math.hypot(x-p.x,z-p.z);if(!best||d<best.d)best={...p,d};}return best;
}
// Resolve contacts against the actual tessellated host surface, not a
// second analytic height field. An overlap a few centimetres out of level
// behaves as a curb and can break a full-body trace in one direction.
function finishedCapSampler(mesh,entry){
 const p=mesh.geometry.attributes.position,ray=new THREE.Ray(new THREE.Vector3(),new THREE.Vector3(0,-1,0)),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),hit=new THREE.Vector3();
 return(x,z)=>{ray.origin.set(x-entry.originX,10000,z-entry.originZ);let top=null;for(let i=0;i<p.count;i+=3){a.fromBufferAttribute(p,i);b.fromBufferAttribute(p,i+1);c.fromBufferAttribute(p,i+2);if(ray.intersectTriangle(a,b,c,false,hit)&&(top==null||hit.y>top))top=hit.y;}return top;};
}
function approach(area,entry,materials,spec,side,sampleLower){
 const bank=entry.roads.find(r=>String(r.id)===spec.road);if(!bank)return null;const foot=nearestOnRoad(bank,...spec.hint),edge=station(area.sides[spec.side??0],spec.t),inside=area.centre(spec.t+(side===0?.035:-.035));
 if(!foot||foot.d>3)return null;
 // Horizontal guide points are digitised approximately from aerial imagery;
 // vertical heights interpolate the existing source datum and model floor.
 const controls=[foot,...spec.via.map(([x,z])=>({x,z})),edge].map(p=>new THREE.Vector3(p.x,0,p.z)),curve=new THREE.CatmullRomCurve3(controls,false,'centripetal'),samples=curve.getSpacedPoints(12),lower=area.config.levelProfile.lowerDepth,edgeY=(sampleLower(edge.x,edge.z)??(area.height(edge.x,edge.z)+ROAD_SECTION_DEFAULTS.surfaceY-lower))-ROAD_SECTION_DEFAULTS.surfaceY;
 const points=samples.map((p,i)=>({x:p.x,z:p.z,y:foot.y+(edgeY-foot.y)*i/(samples.length-1)}));points.push({...inside,y:(sampleLower(inside.x,inside.z)??(area.height(inside.x,inside.z)+ROAD_SECTION_DEFAULTS.surfaceY-lower))-ROAD_SECTION_DEFAULTS.surfaceY});
 const road=prepareRoadSection({id:'photo-spur:'+area.id+':'+side,kind:'footway',width:4,bridge:true,layer:'1',walkable:true,points},entry),band=road.crossSection.bands.find(b=>b.role==='walkway');
 let g=roadBandGeometry(road,band,entry);const vertices=g.attributes.position;
 for(let i=0;i<vertices.count;i++){const y=sampleLower(vertices.getX(i)+entry.originX,vertices.getZ(i)+entry.originZ);if(y!=null)vertices.setY(i,y);}vertices.needsUpdate=true;g.computeVertexNormals();
 horizontalSurfaceUV(g,entry,materials.lower.map?.userData?.repeatMetres??4);g=closeRoadDeckGeometry(g,entry,.35,materials.lower.map?.userData?.repeatMetres??4);
 const mesh=new THREE.Mesh(g,materials.lower),id=entry.key+'-'+road.id;mesh.receiveShadow=true;walkSurface(mesh,{id,priority:0,defaultPriority:2,kind:'native-bridge',level:'lower',public:true,maxLeadingRise:.2,sourceKey:area.sourceKey});walkSolid(mesh,{id,kind:'native-bridge-deck',mode:'profiled-solid',contactGroup:entry.key+'-'+area.id+'-lower',walkableCap:true,footContactSkin:.025});entry.group.add(mesh);
 return{road,points:points.map(p=>({...p,y:p.y+ROAD_SECTION_DEFAULTS.surfaceY})),foot,edge};
}
export function assembleSpanningPublicDeck(area,entry,materials,water){
 const id=entry.key+'-spanning-public-'+area.id,lowerDepth=area.config.levelProfile.lowerDepth,lower=cap(area,entry,materials.lower,id+'-lower','lower'),upper=cap(area,entry,materials.upper,id+'-upper','upper');
 underside(area,entry,materials.underside);planting(area,entry,materials.planting);dashedCentre(area,entry,materials.marking);
 const bars=[],cols=[],beams=[],railBeams=[];let rails=0;
 for(const [sideIndex,side] of area.sides.entries()){
  const length=polylineLength(side),count=Math.max(2,Math.ceil(length/area.config.baySpacing));
  for(let i=1;i<count;i++){
   const t=i/count,p=station(side,t),q=station(side,Math.min(1,(i+1)/count)),base=area.height(p.x,p.z)+ROAD_SECTION_DEFAULTS.surfaceY,baseQ=area.height(q.x,q.z)+ROAD_SECTION_DEFAULTS.surfaceY;
   cols.push({a:{...p,y:base-lowerDepth+.18},b:{...p,y:base+area.rise(t)},width:.28});
   bars.push({a:{...p,y:base-lowerDepth+.18},b:{...q,y:baseQ+area.rise(Math.min(1,(i+1)/count))},width:.16});
  }
  for(let i=1;i<count-1;i++){
   const t=i/count,t2=(i+1)/count,a=station(side,t),b=station(side,t2),ya=area.height(a.x,a.z)+ROAD_SECTION_DEFAULTS.surfaceY,yb=area.height(b.x,b.z)+ROAD_SECTION_DEFAULTS.surfaceY,ua=ya+area.rise(t),ub=yb+area.rise(t2),open=area.config.levelProfile.approaches.some(spec=>(spec.side??0)===sideIndex&&Math.abs(t-spec.t)<.045);
   if(!open){rail(entry,a,b,ya-lowerDepth,yb-lowerDepth,materials.rail,id+'-lower-rail-'+sideIndex+'-'+i);rails++;for(const h of [.08,1.1])railBeams.push({a:{...a,y:ya-lowerDepth+h},b:{...b,y:yb-lowerDepth+h},width:.1});}
   rail(entry,a,b,ua,ub,materials.rail,id+'-upper-rail-'+sideIndex+'-'+i);rails++;
   for(const h of [.08,1.1])railBeams.push({a:{...a,y:ua+h},b:{...b,y:ub+h},width:.1});
   beams.push({a:{...a,y:ua},b:{...b,y:ub},width:.32});
  }
 }
 makeInstances(entry,cols,materials.frame);makeInstances(entry,bars,materials.brace);makeInstances(entry,beams,materials.frame);makeInstances(entry,railBeams,materials.rail);
 const piers=[];for(const t of area.config.pierFractions){const a=station(area.sides[0],t),b=station(area.sides[1],t);for(const k of [.33,.67]){const x=a.x+(b.x-a.x)*k,z=a.z+(b.z-a.z)*k,top=area.height(x,z)+ROAD_SECTION_DEFAULTS.surfaceY-lowerDepth-.35,bottom=waterHeightAt(water,x,z)-.5,h=top-bottom;if(h<=0)continue;const m=new THREE.Mesh(new THREE.BoxGeometry(1.3,h,1.3),materials.pier);m.position.set(x-entry.originX,bottom+h/2,z-entry.originZ);walkSolid(m,{id:id+'-pier-'+piers.length,kind:'bridge-pier'});entry.group.add(m);piers.push({x,z,top,bottom});}}
 // Mapped bank nodes meet the upper surface. The separate lower approaches
 // follow photo evidence and intentionally carry no invented OSM identity.
 for(let lane=0;lane<2;lane++){
  const start=area.anchors[lane],end=area.anchors[lane+2],points=[{...start.point,y:area.height(start.point.x,start.point.z)+ROAD_SECTION_DEFAULTS.surfaceY,nativeNodeId:start.id,nativeSource:area.sourceKey},...area.interior.slice(1,-1),{...end.point,y:area.height(end.point.x,end.point.z)+ROAD_SECTION_DEFAULTS.surfaceY,nativeNodeId:end.id,nativeSource:area.sourceKey}];
  registerWalkConnection(entry,{id:'spanning-upper:'+area.id+':'+lane,spaceId:'spanning-deck:'+area.id,kind:'public-floor-path',width:4,source:'Mapped area '+area.sourceKey+' and shore nodes; photo-informed profile is estimated',terminal:'original mapped shore nodes',physicalValidation:'body',points});
 }
 const sampleLower=finishedCapSampler(lower,entry),spurs=area.config.levelProfile.approaches.map((s,i)=>approach(area,entry,materials,s,i,sampleLower));
 if(spurs.every(Boolean)){
  const start=area.config.levelProfile.approaches[0].t+.035,end=area.config.levelProfile.approaches[1].t-.035,middle=area.interior.filter((p,i)=>i/(area.interior.length-1)>start&&i/(area.interior.length-1)<end).map(p=>({...p,y:sampleLower(p.x,p.z)??(area.height(p.x,p.z)+ROAD_SECTION_DEFAULTS.surfaceY-lowerDepth)})),points=[...spurs[0].points,...middle,...spurs[1].points.slice().reverse()];points[0].roadAccess=true;points[0].bind='outdoor-ground';points.at(-1).roadAccess=true;points.at(-1).bind='outdoor-ground';
  registerWalkConnection(entry,{id:'spanning-lower:'+area.id,spaceId:'spanning-deck:'+area.id,kind:'public-floor-path',width:4,source:'Photo-informed side approaches; connection, horizontal alignments and all heights approximate',terminal:'existing bank roads, physically checked',physicalValidation:'body',points});
  entry.pedestrianPaths??=[];entry.pedestrianPaths.push(prepareRoadSection({id:'spanning-lower:'+area.id,kind:'footway',width:4,walkable:true,authored:false,points},entry));
 }
 entry.pedestrianPaths??=[];entry.pedestrianPaths.push(prepareRoadSection({id:'spanning-upper:'+area.id,kind:'footway',width:4,walkable:true,authored:false,points:area.interior},entry));
 return{lower,upper,rails,piers,posts:cols.length,braces:bars.length,upperAccess:'four mapped bank contacts, body trace required',lowerAccess:spurs.every(Boolean)?'photo-guided approximate approaches, body trace required':'approaches unavailable',profile:{lowerDepth,rise:area.config.levelProfile.rise,provenance:'structural envelope and photograph informed model; floor elevations not surveyed'}};
}

