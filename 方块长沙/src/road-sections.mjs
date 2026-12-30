import * as THREE from 'three';
import {classifyRideBand} from './bike-motion.mjs';
import {createSurfaceOpenings} from './surface-openings.mjs';
import {roadSurfaceProfile,terrainEdgeCuts} from './city-surfaces.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';
import roadProfiles from '../data/road-profiles.json' with {type:'json'};
import roadDimensions from '../data/road-dimensions.json' with {type:'json'};

// World +Z is south. Positive lateral distances are RIGHT of the OSM way.
// Width is carriageway width, excluding attached sidewalks (OSM Key:width).
export const ROAD_SECTION_DEFAULTS=Object.freeze(roadProfiles.section);
const walking=/^(footway|path|pedestrian|steps|bridleway|cycleway)$/;
import {clamp} from './util/geom.mjs';

export function allowsMotorMarkings(road) {
  const tags = road.sourceTags ?? {};
  const motorKind = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/;
  if (!motorKind.test(road.kind ?? tags.highway) || road.areaSpine || tags.area === 'yes') return false;
  if (tags.highway && !motorKind.test(tags.highway)) return false;
  const access = tags.motorcar ?? tags.motor_vehicle ?? tags.vehicle ?? tags.access;
  if (access === 'no' || access === 'private') return false;
  const bands = road.crossSection?.bands;
  // Older sections supplied widths without assigning band roles.
  const typedBands = bands?.some(band => band.role) ? bands : roadCrossSection(road).bands;
  return typedBands.some(band => band.role === 'carriageway');
}
const sidewalkReferences=new Map();
for(const section of roadDimensions.sidewalkSections??[])for(const key of section.ways){
  const id=key+':'+section.side;
  if(sidewalkReferences.has(id))throw new RangeError('Duplicate sidewalk reference: '+id);
  sidewalkReferences.set(id,section);
}
function metres(value){const m=String(value??'').match(/^\s*(\d+(?:\.\d+)?)\s*(m|ft|feet)?\s*$/i);return m&&Number(m[1])>0?Number(m[1])*(/^(ft|feet)$/i.test(m[2]??'')?.3048:1):null;}
function sideValue(tags,side,key){return tags[`sidewalk:${side}:${key}`]??tags[`sidewalk:both:${key}`];}
function sidewalkPresence(tags,side){
  const direct=tags[`sidewalk:${side}`]??tags['sidewalk:both'];
  if(direct!=null)return direct;
  const both=tags.sidewalk;
  return both==='both'||both===side?'yes':both==='left'||both==='right'||both==='no'||both==='none'?'no':both??'unknown';
}
// A class default is an input estimate, not a measured road. Resolve an
// evidence-backed source dimension once before all section consumers, while
// retaining the original claim and respecting explicit tags/authored profiles.
export function resolveRoadDimensions(road,references=roadDimensions.sourceDimensions){
 const key=road.sourceKey??'way/'+road.id,reference=references[key];
 if(!reference||road.widthSource!=='default-estimate')return road;
 if(!(reference.widthMetres>0)||!Number.isFinite(reference.widthMetres)||!reference.id||!reference.source||!reference.basis)throw new TypeError('Invalid source road dimension: '+key);
 const extent=reference.widthMetres/2*Math.max(1,...(road.frames??[]).map(f=>Math.hypot(f[0],f[1])));if(Number.isFinite(road.renderMargin)&&extent>road.renderMargin+1e-6)throw new RangeError('Reference road width exceeds original tile buffer: '+key);
 return{...road,width:reference.widthMetres,widthSource:'reference-dimension-profile',widthProvenance:{method:'reference-dimension-profile',profileId:reference.id,adoptedWidthMetres:reference.widthMetres,source:reference.source,basis:reference.basis,independentMeasurement:false,uncertainty:reference.uncertainty??null,rawWidth:road.width,rawWidthSource:road.widthSource,rawWidthProvenance:road.widthProvenance??null},sourceClaims:{...road.sourceClaims,width:road.sourceClaims?.width??road.width,widthProvenance:road.sourceClaims?.widthProvenance??road.widthProvenance??null}};
}
export function roadCrossSection(road){
  road=resolveRoadDimensions(road);
  const tags=road.sourceTags??{},width=Math.max(.5,Number(road.width)||roadProfiles.defaultWidths[road.kind]||roadProfiles.defaultRoadWidth),bounded=walking.test(road.kind??'');
  const bands=[{role:bounded?'walkway':'carriageway',side:'centre',min:-width/2,max:width/2,y:ROAD_SECTION_DEFAULTS.surfaceY,profile:roadSurfaceProfile(road),basis:road.widthSource??'legacy-width'}];
  const sidewalkStates={};
  if(!bounded)for(const side of ['left','right']){
    const presence=sidewalkPresence(tags,side);sidewalkStates[side]=presence;
    if(presence!=='yes')continue;
    const reference=sidewalkReferences.get((road.sourceKey??'way/'+road.id)+':'+side);
    const supplied=metres(sideValue(tags,side,'width'));
    const sw=supplied??reference?.widthMetres??ROAD_SECTION_DEFAULTS.sidewalkWidth;
    const kerb=sideValue(tags,side,'kerb'),rise=kerb==='flush'||kerb==='no'?0:kerb==='lowered'?.03:ROAD_SECTION_DEFAULTS.kerbRise;
    const sign=side==='right'?1:-1,edge=sign*width/2,outer=edge+sign*sw,kw=Math.min(ROAD_SECTION_DEFAULTS.kerbWidth,sw/4);
    const taggedSurface=sideValue(tags,side,'surface');
    const surface=reference?.surface??taggedSurface;
    const surfaceProvenance=reference?.surface?{method:'dated-sidewalk-renovation',source:reference.surfaceSource,rawSurface:taggedSurface??null}:null;
    const profile=roadSurfaceProfile({kind:'footway',surface,surfaceProvenance});
    if(!surface)profile.basis='labelled-sidewalk-material-default';
    const basis=supplied?'osm-sidewalk-width':reference?'documented-sidewalk-section':'labelled-sidewalk-width-default';
    const y=ROAD_SECTION_DEFAULTS.surfaceY+rise;
    if(rise>0)bands.push({role:'kerb',side,min:Math.min(edge,edge+sign*kw),max:Math.max(edge,edge+sign*kw),y,drop:rise,profile:{texture:'kerb',basis:'labelled-kerb-material-default'},basis:'labelled-kerb-size-default'});
    const inner=edge+sign*(rise>0?kw:0);
    const band={role:'sidewalk',side,min:Math.min(inner,outer),max:Math.max(inner,outer),y,drop:rise,profile,basis};
    if(reference){
      band.reference={id:reference.id,widthSource:reference.widthSource,originalTagWidth:supplied};
      const strip=reference.guideStrip;
      if(strip){
        const a=outer-sign*strip.outerInsetMetres,b=a-sign*strip.widthMetres;
        if(strip.widthMetres>0&&strip.outerInsetMetres>=0&&Math.min(a,b)>=band.min&&Math.max(a,b)<=band.max){
          band.guideStrip={min:Math.min(a,b),max:Math.max(a,b),y:y+.015,source:reference.surfaceSource};
        }
      }
    }
    bands.push(band);
  }
  for(const band of bands)band.rideBand=classifyRideBand(road,band);
  return{version:1,width,widthSource:road.widthSource??'legacy-width',widthProvenance:road.widthProvenance??null,sidewalkStates,bands};
}

export function ribbonFrames(points){
  const normals=[];
  for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz)||1;normals.push([-dz/len,dx/len]);}
  return points.map((_,i)=>{
    const a=normals[Math.max(0,i-1)]??[0,1],b=normals[Math.min(normals.length-1,i)]??a;
    const len=Math.hypot(a[0]+b[0],a[1]+b[1]);if(len<1e-6)return b;
    const x=(a[0]+b[0])/len,z=(a[1]+b[1])/len,scale=Math.min(ROAD_SECTION_DEFAULTS.miterLimit,1/Math.max(.01,x*b[0]+z*b[1]));
    return[x*scale,z*scale];
  });
}
// On short source segments a change of miter can advance the inside edge
// farther than the centreline. Relax only conflicting pairs of section normals.
function bridgeFrames(road) {
  const frames=road.frames.map(frame=>frame.slice());
  const extent=Math.max(...road.crossSection.bands.flatMap(b=>[Math.abs(b.min),Math.abs(b.max)]));
  for(let pass=0;pass<64;pass++){
    let changed=false;
    for(let i=1;i<frames.length;i++){
      const a=frames[i-1],b=frames[i],p=road.points[i-1],q=road.points[i];
      const dx=q.x-p.x,dz=q.z-p.z;
      const twist=Math.abs(a[0]*b[1]-a[1]*b[0])*extent;
      if(twist<=.98*Math.min(dx*a[1]-dz*a[0],dx*b[1]-dz*b[0]))continue;
      const average=[(a[0]+b[0])/2,(a[1]+b[1])/2];
      frames[i-1]=average;frames[i]=average;changed=true;
    }
    if(!changed)break;
  }
  return frames;
}
export function prepareRoadSection(road,entry={originX:0,originZ:0}){
  Object.assign(road,resolveRoadDimensions(road));
  road.crossSection=roadCrossSection(road);
  road.sectionOrigin={originX:entry.originX,originZ:entry.originZ};
  road.frames=road.frames?.length===road.points.length?road.frames:ribbonFrames(road.points);
  if(road.bridge && !walking.test(road.kind))road.frames=bridgeFrames(road);
  if(Number.isFinite(road.renderMargin)){
    for(const band of road.crossSection.bands.filter(b=>b.reference)){
      const offset=Math.max(Math.abs(band.min),Math.abs(band.max));
      if(road.frames.some(([x,z])=>Math.hypot(x,z)*offset>road.renderMargin+1e-6)){
        throw new RangeError('Referenced sidewalk exceeds the available tile buffer: '+road.id);
      }
    }
  }
  const extent=Math.max(...road.crossSection.bands.flatMap(b=>[Math.abs(b.min),Math.abs(b.max)]))*ROAD_SECTION_DEFAULTS.miterLimit;
  road.sectionBounds={minX:Math.min(...road.points.map(p=>p.x))-extent,maxX:Math.max(...road.points.map(p=>p.x))+extent,minZ:Math.min(...road.points.map(p=>p.z))-extent,maxZ:Math.max(...road.points.map(p=>p.z))+extent};
  return road;
}
function bandVertices(road,band,entry=road.sectionOrigin??{originX:0,originZ:0}){
  const frames=road.frames??ribbonFrames(road.points);
  return road.points.map((p,i)=>[band.min,band.max].map(offset=>({x:Math.fround(p.x+frames[i][0]*offset-entry.originX)+entry.originX,y:Math.fround(p.y+band.y),z:Math.fround(p.z+frames[i][1]*offset-entry.originZ)+entry.originZ})));
}
export function roadSidewalkEdge(road,band){
  if(band.role!=='sidewalk')throw new RangeError('Expected a sidewalk band');
  const side=band.side==='right'?1:0;
  return bandVertices(road,band).map(row=>row[side]);
}
// Keep the same rounded world vertices for drawing and standing queries.
function packedBand(road,band,entry){
  const frames=road.frames??ribbonFrames(road.points);
  const vertices=new Float64Array(road.points.length*6);
  for(let i=0;i<road.points.length;i++){
    const p=road.points[i],[fx,fz]=frames[i];
    for(let side=0;side<2;side++){
      const at=i*6+side*3,offset=side?band.max:band.min;
      vertices[at]=Math.fround(p.x+fx*offset-entry.originX)+entry.originX;
      vertices[at+1]=Math.fround(p.y+band.y);
      vertices[at+2]=Math.fround(p.z+fz*offset-entry.originZ)+entry.originZ;
    }
  }
  return vertices;
}
export function roadBandGeometry(road,band,entry){
  const vertices=packedBand(road,band,entry),positions=new Float32Array(vertices.length);
  for(let i=0;i<vertices.length;i+=3){
    positions[i]=vertices[i]-entry.originX;positions[i+1]=vertices[i+1];positions[i+2]=vertices[i+2]-entry.originZ;
  }
  const count=road.points.length;
  const Index=count*2>65535?Uint32Array:Uint16Array;
  const indices=new Index(Math.max(0,count-1)*6);
  for(let i=1;i<count;i++){
    const a=(i-1)*2,b=i*2,at=(i-1)*6;
    indices[at]=a;indices[at+1]=a+1;indices[at+2]=b;
    indices[at+3]=a+1;indices[at+4]=b+1;indices[at+5]=b;
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(positions,3));
  g.setIndex(new THREE.BufferAttribute(indices,1));g.computeVertexNormals();g.userData.roadBandTopology='shared-indexed-strip';return g;
}

// Close the *finished* top after terrain/opening processing. Boundary edges
// include hole rings; internal triangulation edges never become side walls.
// This uses the exact Float32 cap, not another centreline or support height.
export function closeRoadDeckGeometry(top,entry,depth=.36,repeatMetres=2){
 if(!(depth>0&&repeatMetres>0)||![depth,repeatMetres].every(Number.isFinite))throw new RangeError('Invalid road deck depth or texture scale');
 const p=top.attributes.position,ix=top.index,uv=top.attributes.uv,count=ix?.count??p.count,positions=[],texcoords=[],edges=new Map(),unique=new Map();
 const vertex=i=>[p.getX(i),p.getY(i),p.getZ(i)],key=a=>a.join(','),lower=a=>[a[0],Math.fround(a[1]-depth),a[2]];
 if(top.userData.roadBandTopology!=='shared-indexed-strip')for(let i=0;i<p.count;i++){const a=vertex(i);unique.set(key(a),a);}const vertices=[...unique.values()];let refinedFaces=0;
 const emit=(a,b,c,coords)=>{positions.push(...a,...b,...c);texcoords.push(...coords);};
 const cap=(v,u)=>{const[a,b,c]=v,area=(b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]);if(Math.abs(area)<1e-12)return;
  // A sharp source ribbon can locally reverse its indexed winding. Keep the
  // visible top and the exact collision cap upward, with the underside down.
  if(area>0){v=[v[0],v[2],v[1]];u=[u[0],u[2],u[1]];}
  emit(...v,u.flat());emit(lower(v[0]),lower(v[2]),lower(v[1]),[...u[0],...u[2],...u[1]]);for(let j=0;j<3;j++){const a=v[j],b=v[(j+1)%3],k=[key(a),key(b)].sort().join('/'),old=edges.get(k);if(old)old.count++;else edges.set(k,{a,b,count:1});}};
 for(let i=0;i<count;i+=3){
  const ids=[0,1,2].map(k=>ix?ix.getX(i+k):i+k),v=ids.map(vertex),u=ids.map(k=>uv?[uv.getX(k),uv.getY(k)]:[(p.getX(k)+entry.originX)/2,(p.getZ(k)+entry.originZ)/2]),ring=[],coords=[];
  // Opening cutters can leave one long edge against several short ones.
  // Normalize these T-junctions before extrusion; they are not real walls.
  const splits=[[],[],[]];
  for(const q of vertices){
   // A skinny cut triangle can put the same nearby vertex within tolerance
   // of two edges, including its own third vertex. Assign a true T-junction
   // once to its closest edge; a near-endpoint is not an interior split.
   if(v.some(a=>key(a)===key(q)))continue;let best=null;
   for(let j=0;j<3;j++){
    const a=v[j],b=v[(j+1)%3],dx=b[0]-a[0],dz=b[2]-a[2],length=dx*dx+dz*dz,tolerance=2**(Math.floor(Math.log2(Math.max(1,...a.map(Math.abs),...b.map(Math.abs))))-22),t=((q[0]-a[0])*dx+(q[2]-a[2])*dz)/length;
    if(!(t>1e-7&&t<1-1e-7)||Math.hypot(...q.map((value,k)=>value-a[k]))<=tolerance||Math.hypot(...q.map((value,k)=>value-b[k]))<=tolerance)continue;
    const lateral=Math.hypot(q[0]-a[0]-dx*t,q[2]-a[2]-dz*t),vertical=Math.abs(q[1]-a[1]-(b[1]-a[1])*t);
    if(lateral>tolerance||vertical>tolerance)continue;const error=Math.hypot(lateral,vertical);if(!best||error<best.error)best={j,q,t,error};
   }
   if(best)splits[best.j].push(best);
  }
  for(let j=0;j<3;j++){
   ring.push(v[j]);coords.push(u[j]);for(const{q,t}of splits[j].sort((a,b)=>a.t-b.t)){ring.push(q);coords.push(u[j].map((c,k)=>c+(u[(j+1)%3][k]-c)*t));}
  }
  if(ring.length===3)cap(v,u);else{refinedFaces++;const c=[0,1,2].map(k=>(v[0][k]+v[1][k]+v[2][k])/3),cu=[0,1].map(k=>(u[0][k]+u[1][k]+u[2][k])/3);for(let j=0;j<ring.length;j++)cap([c,ring[j],ring[(j+1)%ring.length]],[cu,coords[j],coords[(j+1)%ring.length]]);}
 }
 for(const{a,b,count}of edges.values()){
  if(count>2)throw new RangeError('Road deck top has a non-manifold edge');if(count!==1)continue;
  const aa=lower(a),bb=lower(b),dx=b[0]-a[0],dz=b[2]-a[2],length=Math.hypot(dx,dz)||1,u=v=>((v[0]+entry.originX)*dx+(v[2]+entry.originZ)*dz)/length/repeatMetres,coord=v=>[u(v),v[1]/repeatMetres];
  emit(a,aa,b,[...coord(a),...coord(aa),...coord(b)]);emit(b,aa,bb,[...coord(b),...coord(aa),...coord(bb)]);
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(texcoords,2));g.computeVertexNormals();g.userData.roadDeckSection={depth,basis:'labelled-pedestrian-bridge-structure-estimate',top:'finished road cap; Float32 edge normalization after cuts',closed:true,refinedFaces};top.dispose();return g;
}
export function roadBridgeSection(road,band){
 if(!road.bridge||road.groundConforming)return null;
 const pedestrian=walking.test(road.kind??'');
 if(pedestrian?band.role!=='walkway':!['carriageway','sidewalk','kerb'].includes(band.role))return null;
 return{depth:roadProfiles.bridge.deckDepth,basis:pedestrian?'labelled-pedestrian-bridge-structure-estimate':'labelled-road-bridge-structure-estimate'};
}
// Two mapped pedestrian ways meeting at a source endpoint have separate butt
// caps. Their different normals leave a wedge over water even when the centre
// node is connected. Close only that endpoint's convex section envelope; the
// exact visible patch also supplies support. Mid-segment crossings stay apart.
const endpointSurfaces=new WeakMap();
const legacyRoadLayer=road=>Number(road.layer)||(road.bridge?1:road.tunnel?-1:0);
const carriagewayLayer=road=>road.layer==null||road.layer===''?legacyRoadLayer(road):Number(road.layer);

function nativeCarriagewayEnd(road,index){
  const id=road.nativeNodeIds?.[index];
  if(id==null||id===''||road.tunnel)return false;
  const first=index===0,last=index===road.points.length-1;
  if(!road.stations)return first||last;
  return (first&&Math.abs(road.stations[index])<=.001)||
    (last&&Math.abs(road.stations[index]-road.sourceLength)<=.001);
}

function carriagewayJoin(a,b){
  if((!a.road.bridge&&!b.road.bridge)||!(Math.abs(a.y-b.y)<=.015))return false;
  const la=carriagewayLayer(a.road),lb=carriagewayLayer(b.road);
  if(la===lb)return true;
  const [bridge,approach]=la===1?[a,b]:[b,a];
  return carriagewayLayer(bridge.road)===1&&bridge.road.bridge&&
    carriagewayLayer(approach.road)===0&&!approach.road.bridge;
}

// Keep the existing ribbon triangles authoritative on either side of the wedge.
function cutCarriagewayJoint(positions,indices,records,entry){
  const openings=[];
  // Only blend continuous raised decks. Mixed bridge/approach joints retain
  // the clipped hull heights that provide their existing walking support.
  const blendDecks=records.every(({road})=>road.bridge&&!road.groundConforming&&road.elevationMode==='elevated')&&
    carriagewayLayer(records[0].road)===carriagewayLayer(records[1].road);
  const edges=records.map(({road,index})=>{
    const edges=[];
    const start=index===0?0:index-1;
    for(const band of road.crossSection.bands){
      const [a,b,c,d]=bandVertices(road,band,entry).slice(start,start+2).flat();
      for(const vertices of [[a,b,c],[b,d,c]]){
        const [p,q,r]=vertices;
        if(Math.abs((q.x-p.x)*(r.z-p.z)-(q.z-p.z)*(r.x-p.x))<=1e-8)continue;
        openings.push({id:String(openings.length),layers:['joint'],polygon:vertices.map(p=>[p.x,p.z])});
        if(blendDecks)for(const [from,to] of [[p,q],[q,r],[r,p]])edges.push({from,to});
      }
    }
    return edges;
  });
  const cut=createSurfaceOpenings(openings).cut(positions,indices,{...entry,layer:'joint'});
  if(!blendDecks)return cut;
  // At a clipped ribbon edge retain its height. Across the gap, blend the
  // incident edge profiles using distance measured in the horizontal plane.
  const nearest=(x,z,edges)=>{
    let distance=Infinity,height=0;
    for(const {from,to} of edges){
      const dx=to.x-from.x,dz=to.z-from.z,length2=dx*dx+dz*dz;
      if(length2===0)continue;
      const t=Math.max(0,Math.min(1,((x-from.x)*dx+(z-from.z)*dz)/length2));
      const px=from.x+dx*t,pz=from.z+dz*t,d=Math.hypot(x-px,z-pz);
      if(d>=distance)continue;
      distance=d;
      height=from.y+(to.y-from.y)*t;
    }
    return {distance,height};
  };
  for(let i=0;i<cut.positions.length;i+=3){
    const x=cut.positions[i]+entry.originX,z=cut.positions[i+2]+entry.originZ;
    const [a,b]=edges.map(record=>nearest(x,z,record)),sum=a.distance+b.distance;
    if(Number.isFinite(sum))cut.positions[i+1]=sum>1e-7?
      (a.height*b.distance+b.height*a.distance)/sum:(a.height+b.height)/2;
  }
  return cut;
}

export function roadJointPatches(roads,entry,sampleGround){
  const nodes=new Map(),carriageways=new Map(),patches=[];
  const append=(map,key,record)=>{
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(record);
  };
  // A fitted at-grade approach can leave terrain at its real abutment. Its
  // carriageway needs the same finite-width native joint as a footbridge;
  // proximity alone must never make a vehicle-road crossing into a landing.
  const approachNodes=new Set(roads.filter(r=>r.elevationClaim?.method==='native-joined-controlled-deck-approach')
    .flatMap(r=>[r.nativeNodeIds?.[0],r.nativeNodeIds?.at(-1)]).filter(id=>id!=null));
  for(const road of roads)endpointSurfaces.set(road,[]);
  for(const road of roads){
   const pedestrian=walking.test(road.kind??'');
   if(road.walkable===false||!pedestrian&&!road.nativeNodeIds)continue;
   const band=road.crossSection?.bands.find(b=>b.role===(pedestrian?'walkway':'carriageway'));if(!band)continue;
  const rows=bandVertices(road,band,entry);
  const identities=road.nativeNodeIds;
  if(identities&&identities.length!==road.points.length)throw new RangeError('Road native identities differ from ribbon points: '+road.id);
   const joints=identities?identities.flatMap((id,i)=>id==null||!pedestrian&&!approachNodes.has(id)&&!nativeCarriagewayEnd(road,i)?[]:[i]):[0,road.points.length-1];
  for(const i of joints){
   const p=road.points[i],nativeNodeId=identities?.[i]??null,key=nativeNodeId==null?'legacy:'+p.x.toFixed(2)+','+p.z.toFixed(2):'native:'+nativeNodeId,edge=rows[i].map(q=>({...q,y:road.groundConforming?sampleGround(entry,q.x,q.z)+band.y:q.y})),y=road.groundConforming?sampleGround(entry,p.x,p.z)+band.y:p.y+band.y,collar=[...edge];
   // A join has body width, not just a centre point or a zero-area butt line.
   // Use the existing incident bands for one body radius on either side;
   // the patch never connects unrelated nearby roads or distant crossings.
   for(const j of[i-1,i+1])if(rows[j]){const q=road.points[j],span=Math.hypot(q.x-p.x,q.z-p.z);if(span<1e-7)continue;const t=Math.min(1,(ACTOR_BODY.radius+ACTOR_BODY.gap)/span);for(let k=0;k<2;k++){const a=rows[i][k],b=rows[j][k],x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t;collar.push({x,z,y:road.groundConforming?sampleGround(entry,x,z)+band.y:a.y+(b.y-a.y)*t});}}
   const arm=(direction,distance)=>{let k=i,left=distance,travelled=0;while(road.points[k+direction]){const next=k+direction,a=road.points[k],b=road.points[next],length=Math.hypot(b.x-a.x,b.z-a.z);if(length<1e-7){k=next;continue;}const t=Math.min(1,left/length),result=rows[k].map((a,j)=>{const b=rows[next][j],x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t;return{x,z,y:road.groundConforming?sampleGround(entry,x,z)+band.y:a.y+(b.y-a.y)*t};});travelled+=Math.min(left,length);if(left<=length)return{edge:result,distance:travelled};left-=length;k=next;}return{edge:rows[k].map(q=>({...q,y:road.groundConforming?sampleGround(entry,q.x,q.z)+band.y:q.y})),distance:travelled};};
   const legacy=pedestrian||approachNodes.has(nativeNodeId);
   const record={road,band,p,edge,collar,y,nativeNodeId,arm,index:i,legacy,nextJoint(direction){let distance=0,k=i;while(road.points[k+direction]){const next=k+direction,a=road.points[k],b=road.points[next];distance+=Math.hypot(b.x-a.x,b.z-a.z);k=next;const id=identities?.[k];if(id!=null&&(nodes.get('native:'+id)??[]).some(record=>record.road.id!==road.id))return distance;}return Infinity;}};
   if(legacy)append(nodes,key,record);
   if(!pedestrian&&nativeCarriagewayEnd(road,i))append(carriageways,key,record);
  }
 }
 const cross=(a,b,c)=>(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
 for(const [groups,newCarriageway] of [[nodes,false],[carriageways,true]])
 for(const records of groups.values())for(let i=0;i<records.length;i++)for(let j=i+1;j<records.length;j++){
  const a=records[i],b=records[j],nativeJoin=a.nativeNodeId!=null&&a.nativeNodeId===b.nativeNodeId;
  if(newCarriageway&&(!nativeJoin||a.legacy&&b.legacy||!carriagewayJoin(a,b)))continue;
  const la=legacyRoadLayer(a.road),lb=legacyRoadLayer(b.road),landing=!a.road.tunnel&&!b.road.tunnel&&Boolean(a.road.bridge)!==Boolean(b.road.bridge)&&Math.min(la,lb)===0&&Math.max(la,lb)===1;if(!nativeJoin&&la!==lb&&!landing)continue;if(a.road.id===b.road.id||Math.hypot(a.p.x-b.p.x,a.p.z-b.p.z)>.015||Math.abs(a.y-b.y)>.72)continue;
  const platform=nativeJoin&&(Boolean(a.road.tunnel)!==Boolean(b.road.tunnel)||a.road.kind==='steps'||b.road.kind==='steps'),level=Math.max(a.y,b.y),reach=Math.max(Math.abs(a.band.min),Math.abs(a.band.max),Math.abs(b.band.min),Math.abs(b.band.max))+ACTOR_BODY.radius+ACTOR_BODY.gap,arms=[];
  // A junction platform belongs to the continuous main deck, which may slope.
  // Flattening it to the node height can bury the platform under a parallel
  // bridge sidewalk and obstruct an otherwise continuous path. Preserve the
  // local longitudinal grade, blending each branch back to its own surface.
  const principal=a.road.kind==='steps'&&b.road.kind!=='steps'?b:b.road.kind==='steps'&&a.road.kind!=='steps'?a:Boolean(a.road.bridge)!==Boolean(b.road.bridge)?(a.road.bridge?a:b):null;
  let grade=null;
  if(platform&&principal){
   const r=principal.road,i=principal.index,neighbour=direction=>{for(let j=i+direction;r.points[j];j+=direction){const p=r.points[j];if(Math.hypot(p.x-principal.p.x,p.z-principal.p.z)>1e-4)return p;}return principal.p;},lo=neighbour(-1),hi=neighbour(1),dx=hi.x-lo.x,dz=hi.z-lo.z,length=dx*dx+dz*dz;
   if(length>1e-8){const height=p=>r.groundConforming?sampleGround(entry,p.x,p.z)+principal.band.y:p.y+principal.band.y;grade={dx,dz,length,dy:height(hi)-height(lo)};}
  }
  const joinedY=p=>grade?level+((p.x-principal.p.x)*grade.dx+(p.z-principal.p.z)*grade.dz)*grade.dy/grade.length:level;
  const core=platform?[...a.edge,...b.edge].map(p=>({...p,y:joinedY(p)})):null;
  if(platform)for(const item of[a,b])for(const direction of[-1,1]){const horizon=item.nextJoint(direction)/2,inner=item.arm(direction,Math.min(reach,horizon)),outer=item.arm(direction,Math.min(reach+3,horizon));if(inner.distance>1e-6)core.push(...inner.edge.map(p=>({...p,y:joinedY(p)})));if(outer.distance>inner.distance+1e-6){const rows=[inner.edge.map(p=>({...p,y:joinedY(p)}))],count=Math.ceil((outer.distance-inner.distance)/.5);for(let k=1;k<=count;k++){const t=k/count,row=item.arm(direction,inner.distance+(outer.distance-inner.distance)*t);rows.push(row.edge.map((p,j)=>({...p,y:joinedY(p)+(outer.edge[j].y-joinedY(outer.edge[j]))*t})));}arms.push(rows);}}
  const sorted=(core??[...(nativeJoin?a.collar:a.edge),...(nativeJoin?b.collar:b.edge)]).sort((a,b)=>a.x-b.x||a.z-b.z),unique=sorted.filter((p,i)=>!i||Math.hypot(p.x-sorted[i-1].x,p.z-sorted[i-1].z)>1e-7);if(unique.length<3)continue;
  const half=ps=>{const out=[];for(const p of ps){while(out.length>1&&cross(out.at(-2),out.at(-1),p)<=1e-9)out.pop();out.push(p);}return out;},lo=half(unique),hi=half([...unique].reverse()),hull=[...lo.slice(0,-1),...hi.slice(0,-1)];if(hull.length<3)continue;
  const area=Math.abs(hull.reduce((n,p,i)=>{const q=hull[(i+1)%hull.length];return n+(p.x-a.p.x)*(q.z-a.p.z)-(q.x-a.p.x)*(p.z-a.p.z);},0))/2;if(area<1e-7)continue;
  const positions=hull.flatMap(p=>[p.x-entry.originX,p.y,p.z-entry.originZ]),indices=[];for(let k=1;k<hull.length-1;k++)indices.push(0,k+1,k);
  const add=(positions,indices,part,footprint)=>{const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setIndex(indices);geometry.computeVertexNormals();const triangles=[];for(let k=0;k<indices.length;k+=3)triangles.push(indices.slice(k,k+3).map(i=>({x:Math.fround(positions[i*3])+entry.originX,y:Math.fround(positions[i*3+1]),z:Math.fround(positions[i*3+2])+entry.originZ})));for(const item of[a,b])endpointSurfaces.get(item.road).push({triangles,bridge:a.road.bridge||b.road.bridge,material:a.band.profile.texture});patches.push({geometry,profile:a.band.profile,roads:[a.road.id,b.road.id],rideBands:[a,b].map(item=>({...item.band.rideBand,road:item.road})),point:{x:a.p.x,z:a.p.z},nativeNodeId:a.nativeNodeId,area,landing:platform,part,footprint});};
  if(newCarriageway){
    const cut=cutCarriagewayJoint(positions,indices,[a,b],entry);
    if(cut.indices.length){
      add(cut.positions,cut.indices,'core',hull.map(p=>[p.x,p.z]));
      patches.at(-1).carriageway=true;
    }
  }else add(positions,indices,'core',hull.map(p=>[p.x,p.z]));
  for(const rows of arms){const positions=rows.flatMap(row=>row.flatMap(p=>[p.x-entry.originX,p.y,p.z-entry.originZ])),indices=[];for(let j=1;j<rows.length;j++){const i=(j-1)*2,k=j*2;const pa=new THREE.Vector3(...positions.slice(i*3,i*3+3)),pb=new THREE.Vector3(...positions.slice((i+1)*3,(i+1)*3+3)),pc=new THREE.Vector3(...positions.slice(k*3,k*3+3));if(pb.sub(pa).cross(pc.sub(pa)).y>0)indices.push(i,i+1,k,i+1,k+1,k);else indices.push(i,k,i+1,i+1,k,k+1);}add(positions,indices,'approach',[...rows.map(r=>r[0]),...rows.map(r=>r[1]).reverse()].map(p=>[p.x,p.z]));}
 }
 return patches;
}
const surfaceRay=new THREE.Ray(new THREE.Vector3(),new THREE.Vector3(0,-1,0)),va=new THREE.Vector3(),vb=new THREE.Vector3(),vc=new THREE.Vector3(),surfaceHit=new THREE.Vector3();
function triangleY(p,a,b,c){
  surfaceRay.origin.set(p.x,Math.max(a.y,b.y,c.y)+1,p.z);va.set(a.x,a.y,a.z);vb.set(b.x,b.y,b.z);vc.set(c.x,c.y,c.z);
  return surfaceRay.intersectTriangle(va,vb,vc,false,surfaceHit)?.y??null;
}
const footprints=new WeakMap(),bandPointD=new THREE.Vector3();
export function roadSectionSurfaceAt(road,x,z,groundY){
  if(!road.crossSection)prepareRoadSection(road);
  const b=road.sectionBounds;if(x<b.minX||x>b.maxX||z<b.minZ||z>b.maxZ)return null;
  let data=footprints.get(road);if(!data){data=road.crossSection.bands.map(band=>({band,vertices:packedBand(road,band,road.sectionOrigin??{originX:0,originZ:0})}));footprints.set(road,data);}
  let result=null;
  for(const {band,vertices}of data)for(let at=0;at+11<vertices.length;at+=6){
    // Both standing rays are vertical. Reject only outside all four rounded
    // vertices, keeping seams and the original triangle order on shared edges.
    if((x<vertices[at]&&x<vertices[at+3]&&x<vertices[at+6]&&x<vertices[at+9])||
       (x>vertices[at]&&x>vertices[at+3]&&x>vertices[at+6]&&x>vertices[at+9])||
       (z<vertices[at+2]&&z<vertices[at+5]&&z<vertices[at+8]&&z<vertices[at+11])||
       (z>vertices[at+2]&&z>vertices[at+5]&&z>vertices[at+8]&&z>vertices[at+11]))continue;
    va.fromArray(vertices,at);vb.fromArray(vertices,at+3);vc.fromArray(vertices,at+6);
    surfaceRay.origin.set(x,Math.max(va.y,vb.y,vc.y)+1,z);
    let y=surfaceRay.intersectTriangle(va,vb,vc,false,surfaceHit)?.y;
    if(y==null){
      bandPointD.fromArray(vertices,at+9);
      surfaceRay.origin.y=Math.max(vb.y,bandPointD.y,vc.y)+1;
      y=surfaceRay.intersectTriangle(vb,bandPointD,vc,false,surfaceHit)?.y;
    }
    if(y==null)continue;
    const height=(road.groundConforming?groundY+band.y:y)+ROAD_SECTION_DEFAULTS.feetClearance;
    if(!result||height>result.y)result={y:height,role:band.role,side:band.side,material:band.profile.texture};
  }
  for(const patch of endpointSurfaces.get(road)??[])for(const triangle of patch.triangles){const y=triangleY({x,z},...triangle);if(y!=null&&(!result||y+ROAD_SECTION_DEFAULTS.feetClearance>result.y))result={y:y+ROAD_SECTION_DEFAULTS.feetClearance,role:'walkway',side:'centre',bridge:patch.bridge,joint:true,material:patch.material};}
  return result;
}

// Extrude only the original section outline, never internal triangulation
// edges. Split walls at the same DEM grid/diagonals; chunk cuts are not kerbs.
export function roadBandSides(road,band,entry,sampleGround){
  if(!(band.drop>0))return null;
  const rows=bandVertices(road,band,entry),edges=[],positions=[],size=entry.terrain.size;
  for(let i=1;i<rows.length;i++)edges.push([rows[i][0],rows[i-1][0]],[rows[i-1][1],rows[i][1]]);
  edges.push([rows[0][0],rows[0][1]],[rows.at(-1)[1],rows.at(-1)[0]]);
  for(const [a,b]of edges){
    const dx=b.x-a.x,dz=b.z-a.z;let lo=0,hi=1;
    for(const [v,d,min]of [[a.x,dx,entry.originX],[a.z,dz,entry.originZ]]){
      if(Math.abs(d)<1e-12){if(v<min||v>min+size){hi=-1;break;}}
      else{const t=(min-v)/d,u=(min+size-v)/d;lo=Math.max(lo,Math.min(t,u));hi=Math.min(hi,Math.max(t,u));}
    }
    if(hi<=lo+1e-10)continue;
    const cuts=road.groundConforming?terrainEdgeCuts([a.x,a.z],[b.x,b.z],entry,{lo,hi}):[lo,hi];
    const at=t=>{const x=a.x+dx*t,z=a.z+dz*t,y=road.groundConforming?sampleGround(entry,x,z)+band.y:a.y+(b.y-a.y)*t;return[x-entry.originX,y,z-entry.originZ];};
    for(let i=1;i<cuts.length;i++){if(cuts[i]-cuts[i-1]<1e-9)continue;const aa=at(cuts[i-1]),bb=at(cuts[i]),al=[aa[0],aa[1]-band.drop,aa[2]],bl=[bb[0],bb[1]-band.drop,bb[2]];positions.push(...aa,...al,...bb,...bb,...al,...bl);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.computeVertexNormals();return geometry;
}

export function roadPedestrianLayout(road,copy=0){
  const section=road.crossSection??roadCrossSection(road),sidewalks=section.bands.filter(b=>b.role==='sidewalk');
  const band=sidewalks[copy%sidewalks.length]??section.bands[0],width=band.max-band.min;
  const minLane=band.min+ACTOR_BODY.radius,maxLane=band.max-ACTOR_BODY.radius,centre=(band.min+band.max)/2;
  const offset=walking.test(road.kind??'')?(copy-1)*Math.min(.75,Math.max(0,width/2-ACTOR_BODY.radius)):centre;
  return{laneOffset:clamp(offset,Math.min(minLane,maxLane),Math.max(minLane,maxLane)),pathWidth:width,minLane:Math.min(centre,minLane),maxLane:Math.max(centre,maxLane),usable:width>=ACTOR_BODY.radius*2,bandRole:band.role,side:band.side};
}

export function roadStation(points,frames,distance){
  let cursor=distance,a=points[0],b=points[1],i=1;
  for(;i<points.length;i++){b=points[i];const len=Math.hypot(b.x-a.x,b.z-a.z);if(cursor<=len||i===points.length-1)break;cursor-=len;a=b;}
  const len=Math.hypot(b.x-a.x,b.z-a.z)||1,t=clamp(cursor/len,0,1),fa=frames?.[i-1],fb=frames?.[i];
  return{x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t,tx:(b.x-a.x)/len,tz:(b.z-a.z)/len,
    nx:fa&&fb?fa[0]+(fb[0]-fa[0])*t:-(b.z-a.z)/len,nz:fa&&fb?fa[1]+(fb[1]-fa[1])*t:(b.x-a.x)/len};
}

// A rebuilt landing replaces its incident caps; overlaying it on a sloping old
// slab would leave an invisible obstacle above the selected support. Unrelated
// bridge owners and lower roads retain their complete volume.
export function roadLandingCuts(joints,roadId,entry){
 return createSurfaceOpenings(joints.flatMap((q,j)=>{
  if(!q.landing||!q.roads.includes(roadId))return[];
  return [{id:'joint-'+j,layers:['ground'],polygon:q.footprint}];
 }));
}
