import * as THREE from 'three';
import {regionContains,regionShape} from './surface-openings.mjs';
import {horizontalSurfaceUV} from './city-surfaces.mjs';
import {ROAD_SECTION_DEFAULTS,closeRoadDeckGeometry,prepareRoadSection} from './road-sections.mjs';
import {walkSurface,walkSolid} from './walk-spaces.mjs';
import {registerWalkConnection} from './walk-connections.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z),xy=p=>({x:p[0],y:p[1],z:p[2]});
function convex(points){let sign=0;for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length],c=points[(i+2)%points.length],v=(b.x-a.x)*(c.z-b.z)-(b.z-a.z)*(c.x-b.x),rounding=.011*(distance(a,b)+distance(b,c));if(Math.abs(v)<=rounding)continue;if(sign&&Math.sign(v)!==sign)return false;sign=Math.sign(v);}return sign!==0;}
function segmentsIntersect(a,b,c,d){const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]),on=(p,q,r)=>Math.abs(cross(p,q,r))<1e-7&&r[0]>=Math.min(p[0],q[0])-1e-7&&r[0]<=Math.max(p[0],q[0])+1e-7&&r[1]>=Math.min(p[1],q[1])-1e-7&&r[1]<=Math.max(p[1],q[1])+1e-7;const [u,v,w,t]=[cross(a,b,c),cross(a,b,d),cross(c,d,a),cross(c,d,b)];return (u*v<0&&w*t<0)||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);}
function overlaps(area,other){if(!other?.polygon?.length)return false;const a=area.polygon,b=other.polygon;if(a.some(p=>regionContains(other,...p))||b.some(p=>regionContains(area,...p)))return true;for(let i=1;i<a.length;i++)for(let j=1;j<b.length;j++)if(segmentsIntersect(a[i-1],a[i],b[j-1],b[j]))return true;return false;}
function pathCrosses(area,raw){if(raw.length<2)return false;const a=area.polygon,ps=raw.map(p=>[p[0],p[2]]),xs=a.map(p=>p[0]),zs=a.map(p=>p[1]),minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);if(Math.max(...ps.map(p=>p[0]))<minX||Math.min(...ps.map(p=>p[0]))>maxX||Math.max(...ps.map(p=>p[1]))<minZ||Math.min(...ps.map(p=>p[1]))>maxZ)return false;if(ps.some(p=>regionContains(area,...p)))return true;for(let i=1;i<ps.length;i++)for(let j=1;j<a.length;j++)if(segmentsIntersect(ps[i-1],ps[i],a[j-1],a[j]))return true;return false;}

// Only an entire compact, convex source area with two independently connected
// stair endpoints can use this provisional, endpoint-constrained section. It is
// neither a bridge survey nor a rule for arbitrary long or multilevel bridges.
// The 20 m extent and 20% grade are conservative eligibility limits, not
// measurements of the physical place; ambiguous sections remain deferred.
export function compactAreaDecks(data,entry,kit){
 const deferred=new Set((kit?.catalog?.deferred??[]).filter(x=>x.reason==='separate-level-needs-physical-section').map(x=>x.sourceKey));
 const all=data.roads??[],result=[];
 for(const road of all){
  if(!deferred.has('way/'+road.id)||!road.bridge||!['pedestrian','footway'].includes(road.kind)||road.authored)continue;
  const points=(road.points??[]).map(xy),ids=road.nativeNodeIds??[];
  if(points.length<4||ids.length!==points.length||ids[0]==null||ids[0]!==ids.at(-1)||distance(points[0],points.at(-1))>.015)continue;
  const ring=points.slice(0,-1),unique=new Set(ids.slice(0,-1)),xs=ring.map(p=>p.x),zs=ring.map(p=>p.z);if(unique.size!==ring.length||!convex(ring)||Math.hypot(Math.max(...xs)-Math.min(...xs),Math.max(...zs)-Math.min(...zs))>20)continue;
  if(ring.some(p=>p.x<entry.originX||p.x>entry.originX+entry.terrain.size||p.z<entry.originZ||p.z>entry.originZ+entry.terrain.size))continue;
  const polygon=[...ring.map(p=>[p.x,p.z]),[ring[0].x,ring[0].z]],area={id:road.id,sourceKey:'way/'+road.id,kind:road.kind,name:road.name,surface:road.surface,polygon,holes:[]};
  if([...data.water??[],...data.buildings??[]].some(o=>overlaps(area,o)))continue;
  const shared=[];let unsupported=false;
  for(const other of all){if(other===road||other.id===road.id)continue;const oi=other.nativeNodeIds??[];let sourceJoint=false;for(let i=0;i<oi.length;i++){const id=oi[i];if(id==null||!unique.has(id))continue;sourceJoint=true;if(other.kind!=='steps'||i!==0&&i!==oi.length-1){unsupported=true;continue;}const p=xy(other.points[i]),index=ids.indexOf(id),q=points[index];if(distance(p,q)>.02||Math.abs(p.y-q.y)>.025){unsupported=true;continue;}shared.push({id,point:q,road:other.id});}if(!sourceJoint&&pathCrosses(area,other.points??[]))unsupported=true;}
  if(unsupported||shared.length!==2||shared[0].id===shared[1].id)continue;
  const [a,b]=shared.map(x=>x.point),span=distance(a,b);if(span<2*(ACTOR_BODY.radius+ACTOR_BODY.gap)||Math.abs(a.y-b.y)/span>.2)continue;
  const ux=(b.x-a.x)/span,uz=(b.z-a.z)/span,height=(x,z)=>a.y+((x-a.x)*ux+(z-a.z)*uz)/span*(b.y-a.y);
  const margin=ACTOR_BODY.radius+ACTOR_BODY.gap/2+.08,inset=1,inner=[inset,span-inset].map(d=>({x:a.x+ux*d,z:a.z+uz*d}));
  let fits=inner[0]&&inner[1]&&span>inset*2;
  for(let d=inset;fits&&d<=span-inset+.001;d+=.25){const x=a.x+ux*d,z=a.z+uz*d;for(let j=0;j<16;j++){const t=j*Math.PI/8;if(!regionContains(area,x+margin*Math.cos(t),z+margin*Math.sin(t))){fits=false;break;}}}
  if(!fits)continue;
  result.push({...area,anchors:shared,boundaryNodeIds:ids,height,interior:inner.map(p=>({...p,y:height(p.x,p.z)+ROAD_SECTION_DEFAULTS.surfaceY})),heightBasis:'Linear plane through the two existing estimated native stair-top heights; not a measured platform elevation.'});
 }
 return result;
}
export function assembleCompactAreaDeck(area,entry,material,landingCuts,carve){
 let g=new THREE.ShapeGeometry(regionShape(area,entry));g.rotateX(-Math.PI/2);const p=g.attributes.position;for(let i=0;i<p.count;i++)p.setY(i,area.height(p.getX(i)+entry.originX,p.getZ(i)+entry.originZ)+ROAD_SECTION_DEFAULTS.surfaceY);p.needsUpdate=true;g.computeVertexNormals();g=carve(g,entry,landingCuts);g=horizontalSurfaceUV(g,entry,material.map?.userData.repeatMetres??2);g=closeRoadDeckGeometry(g,entry,.36,material.map?.userData.repeatMetres??2);
 const mesh=new THREE.Mesh(g,material),id=entry.key+'-compact-public-deck-'+area.id;mesh.receiveShadow=true;walkSurface(mesh,{id,priority:0,defaultPriority:2,kind:'native-bridge',public:true,maxLeadingRise:.2,sourceKey:area.sourceKey});walkSolid(mesh,{id,kind:'native-bridge-deck',mode:'profiled-solid',contactGroup:entry.key+'-native-walking-caps',walkableCap:true,footContactSkin:.025});entry.group.add(mesh);
 const path=prepareRoadSection({id:'area-interior:'+area.id,kind:'footway',width:1.2,walkable:true,authored:false,points:area.interior},entry);entry.pedestrianPaths??=[];entry.pedestrianPaths.push(path);
 registerWalkConnection(entry,{id:path.id,spaceId:'public-deck:'+area.id,kind:'public-floor-path',width:path.width,source:'OSM '+area.sourceKey+' area and its shared stair nodes; height is estimated',terminal:'the two actual shared source nodes',physicalValidation:'body',points:area.anchors.map(a=>({...a.point,y:a.point.y+ROAD_SECTION_DEFAULTS.surfaceY,nativeNodeId:a.id,nativeSource:area.sourceKey,roadAccess:false}))});
 return mesh;
}
