import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {regionShape,regionContains,createSurfaceOpenings} from './surface-openings.mjs';
import {regionClearance} from './space-boundaries.mjs';
import {conformGroundGeometry,conformGroundGeometrySteps,terrainEdgeCuts,cutGroundGeometry,cutGroundGeometrySteps} from './city-surfaces.mjs';
import {curvedRoofGeometry,roofProfileSections,gablePanelGeometry,gableRidgeGeometry,roofSlabFromCap} from './heritage-roofs.mjs';
import {walkSolid,walkSurface} from './walk-spaces.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';
import {assembleElevatedWalkway} from './elevated-walkways.mjs';
import {createBuildingLevels,levelElevation} from './building-levels.mjs';
import {createCirculation,renderCirculation,stairFootprint} from './circulation.mjs';
import {createSceneSignTexture} from './scene-signs.mjs';
import {drawFittedText} from './typography.mjs';
import {boxSurfaceUV} from './pixel-surfaces.mjs';
import {gradingTargetHeight} from './site-grading.mjs';
import {compactRenderGeometry} from './exact-index.mjs';

const version='source-compounds-r117';
// Metre members use matched upper/lower XZ stations. This closed, sheared
// section satisfies the shared vertical-profile occupancy contract in one batch.
export function linearMemberGeometry(members,entry){
 const positions=[],normals=[],uvs=[],indices=[];
 for(const m of members){
  if(![...m.from,...m.to,m.width].every(Number.isFinite)||!(m.width>0)||m.from.length!==3||m.to.length!==3)throw new RangeError('Invalid linear member');
  const a=new THREE.Vector3(m.from[0]-entry.originX,m.from[1],m.from[2]-entry.originZ),b=new THREE.Vector3(m.to[0]-entry.originX,m.to[1],m.to[2]-entry.originZ),d=b.clone().sub(a);if(d.length()<1e-6)throw new RangeError('Empty linear member');
  const run=Math.hypot(d.x,d.z);let g;
  if(run<1e-6)g=new THREE.BoxGeometry(m.width,Math.abs(d.y),m.depth??m.width);
  else{const tx=d.x/run,tz=d.z/run,slope=d.y/run,thickness=(m.depth??m.width)*Math.sqrt(1+slope*slope),basis=new THREE.Matrix4().makeBasis(new THREE.Vector3(tz,0,-tx),new THREE.Vector3(0,1,0),new THREE.Vector3(tx,slope,tz));g=new THREE.BoxGeometry(m.width,thickness,run).applyMatrix4(basis);}
  g.translate(...a.add(b).multiplyScalar(.5).toArray());
  const offset=positions.length/3;positions.push(...g.attributes.position.array);normals.push(...g.attributes.normal.array);uvs.push(...g.attributes.uv.array);indices.push(...Array.from(g.index.array,i=>i+offset));g.dispose();
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));g.setIndex(indices);return g;
}
// A metre profile is assembled from closed voxel bands. The exact rendered
// extrusions also provide occupancy, including round or square base variants.
export function stoneProfileSlices(extra){
 const sections=extra.sections,sides=extra.sides??4,step=extra.sliceMetres??.25;
 if(!Array.isArray(sections)||sections.length<2||!Number.isInteger(sides)||sides<4||!(step>0)||sections.some((s,i)=>![s.y,s.width,s.depth].every(Number.isFinite)||s.width<0||s.depth<0||i&&s.y<=sections[i-1].y))throw new RangeError('Invalid stone profile');
 const out=[];for(let i=1;i<sections.length;i++){const a=sections[i-1],b=sections[i],count=Math.ceil((b.y-a.y)/step);for(let j=0;j<count;j++){const t=(j+.5)/count;out.push({from:extra.bottom+a.y+(b.y-a.y)*j/count,to:extra.bottom+a.y+(b.y-a.y)*(j+1)/count,width:a.width+(b.width-a.width)*t,depth:a.depth+(b.depth-a.depth)*t,sides});}}return out;
}
// Closed horizontal bands subtract every arched opening from one wall profile.
// The same solids supply both drawing and occupancy, for any world orientation.
export function portalProfileSlices(extra){
 const {width,height,openings}=extra,step=extra.sliceMetres??.125;
 if(!(width>0&&height>0&&step>0)||!Array.isArray(openings)||openings.some(o=>!(o.width>0&&o.springHeight>0)||Math.abs(o.centre)+o.width/2>width/2||o.springHeight+o.width/2>height))throw new RangeError('Invalid portal profile');
 const out=[],n=Math.ceil(height/step);
 for(let i=0;i<n;i++){
  const from=height*i/n,to=height*(i+1)/n,y=from,voids=openings.flatMap(o=>{const dy=Math.max(0,y-o.springHeight),radius=o.width/2;if(dy>=radius)return[];const half=y<=o.springHeight?radius:Math.sqrt(radius*radius-dy*dy);return[[o.centre-half,o.centre+half]];}).sort((a,b)=>a[0]-b[0]);
  let cursor=-width/2;for(const [a,b]of voids){if(a>cursor+1e-6)out.push({from:extra.bottom+from,to:extra.bottom+to,left:cursor,right:a});cursor=Math.max(cursor,b);}if(cursor<width/2-1e-6)out.push({from:extra.bottom+from,to:extra.bottom+to,left:cursor,right:width/2});
 }return out;
}
// Convex radial caps retain their exact apex instead of losing it to metre-grid
// sampling. The same closed roof slab supplies rendering and profiled collision.
export function radialRoofCap(r,entry){
 const [cx,cz]=r.radialCentre,vertices=[],points=r.region.polygon;
 if(r.radialProfile){
  const {segments=8,edgeSegments=3,cornerLift=0,curvePower=1.45}=r.radialProfile;
  if(!Number.isInteger(segments)||segments<2||!Number.isInteger(edgeSegments)||edgeSegments<1||!(curvePower>0)||!(cornerLift>=0))throw new RangeError('Invalid polygonal roof profile');
  const vertex=(a,b,u,t)=>{const x=a[0]+(b[0]-a[0])*u,z=a[1]+(b[1]-a[1])*u;return[cx+(x-cx)*t-entry.originX,r.from+(r.to-r.from)*(1-t)**curvePower+cornerLift*t**5*Math.abs(2*u-1)**3,cz+(z-cz)*t-entry.originZ];};
  for(let i=1;i<points.length;i++)for(let j=0;j<edgeSegments;j++)for(let k=0;k<segments;k++){
   const a=points[i-1],b=points[i],u=j/edgeSegments,v=(j+1)/edgeSegments,lo=k/segments,hi=(k+1)/segments,p=vertex(a,b,u,lo),q=vertex(a,b,v,lo),s=vertex(a,b,u,hi),t=vertex(a,b,v,hi);
   vertices.push(...p,...t,...s);if(k)vertices.push(...p,...q,...t);
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.computeVertexNormals();return g;
 }
 for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];vertices.push(cx-entry.originX,r.to,cz-entry.originZ,b[0]-entry.originX,r.from,b[1]-entry.originZ,a[0]-entry.originX,r.from,a[1]-entry.originZ);}
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.computeVertexNormals();return geometry;
}
export function compoundLevels(site){
 const seen=new Map();for(const p of site.levelPoints)seen.set(p.id,{id:p.id,elevationMeters:p.y-site.baseY,kind:'floor',displayName:p.label});
 const points=[...seen.values()].sort((a,b)=>a.elevationMeters-b.elevationMeters);
 // Distinct source floors can share a metre plane. Keep one schedule identity
 // per physical plane and retain floor aliases in the public plan itself.
 const aliases={},unique=[];for(const p of points){const same=unique.find(q=>Math.abs(q.elevationMeters-p.elevationMeters)<1e-5);if(same)aliases[p.id]=same.id;else{unique.push(p);aliases[p.id]=p.id;}}
 const zero=unique.find(p=>Math.abs(p.elevationMeters)<1e-5);if(!zero)throw new RangeError('Compound has no zero floor datum');
 unique.push({id:'exterior-top',elevationMeters:Math.max(site.topY-site.baseY,site.heightMeters??0)+.01,kind:'cap'});
 return {levels:createBuildingLevels({id:site.id+':levels',ownerId:site.objectId,datum:zero.id,dimensionsEstimated:true,metricBasis:'Retained metre source region and source DEM courtyard sections; explicit height claims remain separate',points:unique}),aliases};
}

// Preserve the complete native walking band at a public stair mouth. Guard
// geometry starts after that band and the same body clearance used in walking.
export function publicLandingGuardSetback(point,direction,roads,y){
 let inset=0;for(const road of roads??[]){
  if(road.authored||! /^(footway|path|pedestrian|steps|cycleway|bridleway)$/.test(road.kind)||!(road.width>0))continue;
  const points=road.points.map(p=>Array.isArray(p)?{x:p[0],y:p[1],z:p[2]}:p);
  for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);if(!length)continue;
   const along=((point.x-a.x)*dx+(point.z-a.z)*dz)/(length*length);if(along<0||along>1)continue;
   const nx=-dz/length,nz=dx/length,d=(point.x-a.x)*nx+(point.z-a.z)*nz,margin=road.width/2+ACTOR_BODY.radius+ACTOR_BODY.gap,rate=direction.x*nx+direction.z*nz;
   if(Math.abs(d)>road.width/2+.05||Math.abs(rate)<.2||Number.isFinite(y)&&Number.isFinite(a.y)&&Math.abs(a.y+(b.y-a.y)*along-y)>.72)continue;
   inset=Math.max(inset,(Math.sign(rate)*margin-d)/rate);
  }
 }return inset;
}

// A finished cap, its slab edge and its supporting foundation share one section.
// Raw compiler depths are retained as claims; new local grading can lower the
// actual ground below that old depth. Elevated slabs never extend to terrain.
export function sourceFloorSection(f,region,entry,heightAt,adjacentFloors=[]){
 const elevated=f.groundConnection==='elevated',topY=f.y,thickness=f.slabThickness??.22;
 if(!Number.isFinite(topY)||!Number.isFinite(f.bottom)||!(thickness>0))throw new RangeError('Invalid source floor section');
 let bottomY=elevated?topY-thickness:Math.min(topY-.22,f.bottom),minGroundY=Infinity,samples=0,finishedContacts=0;
 const peers=[...new Set([...adjacentFloors,...(entry.heritageSites??[]).flatMap(s=>s.floors??[])])].filter(p=>p!==f&&p.y<topY-1e-5);
 if(!elevated)for(const ring of[region.polygon,...(region.holes??[])])for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length];if(Math.hypot(a[0]-b[0],a[1]-b[1])<1e-7)continue;
  for(const t of terrainEdgeCuts(a,b,entry)){const x=a[0]+(b[0]-a[0])*t,z=a[1]+(b[1]-a[1])*t;let y=heightAt(x,z);if(!Number.isFinite(y))throw new RangeError('Source floor boundary has no finished ground');for(const p of peers)if(p.y<y&&p.regions.some(r=>regionClearance(r,x,z)<=1e-5)){y=p.y;finishedContacts++;}minGroundY=Math.min(minGroundY,y);samples++;}
 }
 if(!elevated)bottomY=Math.min(bottomY,minGroundY-.05);
 return{floorId:f.id,kind:elevated?'elevated-slab':'ground-foundation',bottomY,topY,compiledBottom:f.bottom,groundMinimum:elevated?null:minGroundY,groundSamples:samples,finishedContacts,thickness:elevated?thickness:topY-bottomY};
}

// Local visual dimensions are estimates referenced to the retained doorway.
// The paired inscription is documented by the academy: https://ylsy.hnu.edu.cn/info/1011/9014.htm
function addAcademyGateDetails({group,entry,site,sign,heightAt,signs}){
 const parts=[],[tx,tz]=sign.axis,[nx,nz]=sign.normal,[x,z]=sign.point;
 const world=(u,v)=>[x+tx*u+nx*v,z+tz*u+nz*v];
 const frame=new THREE.Matrix4().makeBasis(new THREE.Vector3(-tx,0,-tz),new THREE.Vector3(0,1,0),new THREE.Vector3(nx,0,nz));
 const whiteUv=[.94,.08],ink=0x241e19,gold=0xbd974b,lacquer=0x85382d,stone=0xaba69c,tile=0x484c47,wood=0x493128;
 const canvas=signs&&globalThis.document?document.createElement('canvas'):null;
 if(canvas){canvas.width=1024;canvas.height=512;}
 const ctx=canvas?.getContext('2d');
 if(ctx){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,1024,512);}
 const add=(geometry,u,y,v,color,uv=null)=>{
  const [px,pz]=world(u,v);
  geometry.applyMatrix4(frame).translate(px-entry.originX,y,pz-entry.originZ);
  const rgb=new THREE.Color(color),tex=geometry.attributes.uv,colors=new Float32Array(tex.count*3);
  for(let i=0;i<tex.count;i++){
   rgb.toArray(colors,i*3);
   tex.setXY(i,...(uv?uv(tex.getX(i),tex.getY(i)):whiteUv));
  }
  geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
  parts.push(geometry);
 };
 const box=(u,y,v,w,h,d,color)=>add(new THREE.BoxGeometry(w,h,d),u,y+h/2,v,color);
 const flagstone=(u,v,color)=>{
  const g=new THREE.PlaneGeometry(.893,1.028).rotateX(-Math.PI/2),p=g.attributes.position;
  for(let i=0;i<p.count;i++)p.setY(i,heightAt(...world(u-p.getX(i),v+p.getZ(i)))+.035);
  g.computeVertexNormals();
  add(g,u,0,v,color);
 };
 const board=(text,u,y,v,w,h,rect,vertical=false)=>{
  box(u,y-h/2-.045,v,w+.09,h+.09,.14,gold);
  box(u,y-h/2,v+.035,w,h,.095,ink);
  if(!ctx)return;
  const [left,top,width,height]=rect;
  ctx.save();ctx.translate(left,top);ctx.fillStyle='#201b16';ctx.fillRect(0,0,width,height);
  const lines=vertical?[...text]:[text];
  for(const [i,line]of lines.entries()){
   ctx.save();ctx.translate(0,i*height/lines.length);
   drawFittedText(ctx,line,{width,height:height/lines.length,color:'#f2ce77',padding:.07,maxHeight:.8,weight:700});
   ctx.restore();
  }
  ctx.restore();
  add(new THREE.PlaneGeometry(w,h),u,y,v+.086,0xffffff,(a,b)=>[(left+.5+a*(width-1))/1024,1-(top+.5+(1-b)*(height-1))/512]);
 };
 board(sign.text,0,sign.y,0,sign.width,.75,[4,4,620,130]);
 const floor=site.floors.find(f=>f.id==='floor-3')?.y??sign.y-3.25;
 box(0,sign.y+.47,-.35,23,.16,.37,ink);
 for(let u=-10;u<=10;u+=1.25)for(let i=0;i<3;i++){
  box(u,sign.y+.13+i*.16,-.37,.22+i*.18,.16,.28+i*.15,wood);
 }
 box(0,sign.y+3.73,-2.35,17.8,.28,.36,tile);
 for(const side of [-1,1]){
  for(let i=0;i<4;i++)box(side*(8.75+i*.16),sign.y+3.73+i*.12,-2.35,.35,.24,.47,tile);
  // Viewer right is negative along the retained gate axis.
  board(side===-1?'惟楚有材':'于斯为盛',side*2.08,floor+1.62,-.39,.43,2.42,
   [side===-1?636:750,4,100,492],true);
  box(side*2.10,floor+.19,-.61,.74,2.82,.24,lacquer);
  box(side*2.36,floor+.34,-.475,.075,2.51,.07,0xb65b3a);
  for(const y of [.71,1.06,1.41,1.76,2.11,2.46])box(side*2.32,floor+y,-.44,.055,.055,.055,gold);
  box(side*2.10,floor,-.61,.81,.20,.37,stone);

  const u=side*3.85,v=5.2,y=heightAt(...world(u,v));
  box(u,y-.04,v,1.26,.21,1.40,0x817a70);
  box(u,y+.17,v,1.08,.23,1.18,stone);
  box(u,y+.40,v-.16,.64,.62,.67,stone);
  for(const leg of [-1,1])box(u+leg*.24,y+.42,v+.33,.23,.42,.46,stone);
  box(u,y+.91,v+.08,.61,.49,.57,0x908880);
  box(u,y+1.06,v+.40,.38,.21,.23,stone);
  for(const ear of [-1,1]){
   box(u+ear*.24,y+1.33,v+.06,.14,.19,.17,stone);
   box(u+ear*.16,y+1.19,v+.367,.07,.07,.035,ink);
  }
  const railU=side*2.72;
  for(const v of [1.9,2.85,3.8]){
   const y=heightAt(...world(railU,v));
   box(railU,y-.03,v,.25,.92,.25,stone);
   box(railU,y+.84,v,.33,.13,.33,tile);
   box(railU,y+.51,v,.15,.15,.95,stone);
  }
  // Flank apron runs parallel to the axial route at terrain height.
  for(let row=0;row<7;row++)for(let col=0;col<4;col++){
   const u=side*(2.3+col*.91),v=4.5+row*1.05;
   flagstone(u,v,col===3?0x727972:row%2?0x9b998d:0xa9a598);
  }
  const screenU=side*(side===-1?7.55:10.25);
  for(let i=0;i<6;i++){
   const v=1.8+i*1.58,y=heightAt(...world(screenU,v));
   box(screenU,y-.15,v,.43,1.79,1.61,0xd7d1bf);
   box(screenU,y-.09,v,.51,.32,1.61,stone);
   box(screenU,y+1.62,v,.78,.14,1.61,tile);
   box(screenU,y+1.76,v,.45,.13,1.61,0x575b53);
  }
  const shrubU=screenU+side*.82,shrubV=2.28,shrubY=heightAt(...world(shrubU,shrubV));
  box(shrubU,shrubY+.72,shrubV,1.33,1.60,2.25,0x445d31);
  box(shrubU+side*.24,shrubY+1.87,shrubV-.25,1.36,1.23,1.63,0x506b38);
  for(const [u,v,scale] of [[screenU+side*1.2,2.9,1],[screenU+side*.95,8.6,.76]]){
   const y=heightAt(...world(u,v));
   box(u,y,v,.8*scale,5.6*scale,.72*scale,0x5b422f);
   for(const [dx,dz,dy,w,h,d,color] of [
    [-1.56,0,3.8,2.5,1.50,3.25,0x354b29],[1.6,.1,4.15,2.8,1.43,3.24,0x436035],
    [0,-.7,4.43,4.05,1.57,3.9,0x496537],[.25,.35,5.65,3.35,1.41,2.93,0x557443],
    [-.44,-.36,6.72,2.14,.86,1.63,0x607d44],[-1.44,.8,5.65,1.48,1.05,1.4,0x4e7039],
    [1.34,-.63,5.77,1.30,1.12,1.54,0x52723c],[-2.24,.12,4.18,1.5,1.17,1.28,0x405831],
   ])box(u+dx*scale,y+dy*scale,v+dz*scale,w*scale,h*scale,d*scale,color);
  }
 }
 const geometry=mergeGeometries(parts);
 for(const part of parts)part.dispose();
 const map=ctx?new THREE.CanvasTexture(canvas):null;
 if(map){map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;}
 const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({map,vertexColors:true,roughness:.87}));
 mesh.name='academy-gate-craft';mesh.castShadow=mesh.receiveShadow=true;
 mesh.userData.inscription=[sign.text,'惟楚有材','于斯为盛'];
 mesh.userData.decorativeVisual=true;
 group.add(mesh);
}

function addTaipingGateTrim(site,gateRoot,entry,add){
 const key=site.independentGate?.sourceKey,claim=site.claims?.gate;
 if(!gateRoot||site.id!=='taiping-historic-street'||key!=='way/1382705166'||claim?.key!==key||!claim.frame?.centre)return;
 const sign=site.signs.find(s=>s.sourceKey===key);
 if(!sign?.normal||!sign.axis)return;
 const [x,z]=claim.frame.centre,[nx,nz]=sign.normal;
 const beam=site.shells.find(s=>s.sourceKey===key&&s.from<sign.y&&s.to>sign.y&&
  s.regions.some(r=>regionContains(r,x,z)));
 if(!beam)return;
 // Use the fitted centre beam's front face and the existing sign plane, in metres.
 const projection=([px,pz])=>(px-x)*nx+(pz-z)*nz;
 const front=Math.max(...beam.regions.flatMap(r=>r.polygon.map(projection)));
 const gap=projection(sign.point)-front,width=claim.centreClearWidthEstimated;
 const height=sign.height??.75;
 if(!(gap>0&&width>sign.width+.4&&sign.y-height/2>beam.from+.32&&sign.y+height/2<beam.to-.46))return;
 const strip=(id,y,w,h,depth,offset,role,lightingRole=null)=>{
  const mesh=add(new THREE.BoxGeometry(w,h,depth),role,'north-gate-'+id,{parent:gateRoot,solid:false,lightingRole});
  mesh.position.set(x-entry.originX+nx*offset,y,z-entry.originZ+nz*offset);
  mesh.rotation.y=-Math.atan2(sign.axis[1],sign.axis[0]);
 };
 strip('shadow',beam.from+.15,width-.08,.18,.09,front+.04,'dark');
 strip('gilt',beam.from+.19,width-.24,.045,.04,front+.095,'gold');
 strip('plaque-backing',sign.y,sign.width+.4,height+.28,gap+.02,front+gap/2,'dark');
 strip('eave',beam.to-.31,width-.32,.055,.08,front+.035,'gold','eave');
}

export function* assembleSourceArchitectureSteps(site,entry,{material:siteMaterial,heightAt,profile,signs=true,lighting=null},{sliced=true}={}){
 const material=(site,role,lightRole=null)=>siteMaterial(site,role,role==='glass'&&lighting?.glassShells?'glass':lightRole);
 const terrainHeightAt=heightAt,publicPlanes=(site.groundApproaches??[]).filter(a=>a.grading);
 // A public ground recipe may cross its owner's tile. Its metre plane is
 // authoritative there; sampling the owner's clamped DEM would flatten it.
 if(publicPlanes.length)heightAt=(x,z)=>{const a=publicPlanes.find(a=>a.regions.some(r=>regionContains(r,x,z)));return a?gradingTargetHeight(a.grading,x,z):terrainHeightAt(x,z);};
 const group=new THREE.Group();group.name='heritage-'+site.id;group.userData.sourceCompound=true;
 const gate=site.independentGate,gateRoot=gate?new THREE.Group():null;
 if(gateRoot){
  gateRoot.name='heritage-taiping-north-gate';
  gateRoot.userData.sourceComponent={objectId:'osm:'+gate.sourceKey,name:gate.name,sourceKeys:[gate.sourceKey],kind:'heritage',
   source:{url:'https://www.openstreetmap.org/'+gate.sourceKey,snapshot:'src/scenic-compounds-data.mjs',assemblyVersion:version}};
 }
 const parentFor=shape=>gate&&shape.sourceKey===gate.sourceKey?gateRoot:group;
 const {levels,aliases}=compoundLevels(site),spaceId=site.id+':access',components=[];
 const academyGate=site.id==='academy-axis'?site.signs[0]:null;
 const add=(g,role,id,{solid=true,profiled=false,solidKind='heritage-solid',lightingRole=null,parent=group}={})=>{
  if(role==='glass'&&lighting?.glassShells){
   g.setAttribute('heritageLightWeight',new THREE.BufferAttribute(new Float32Array(g.attributes.position.count),1));
  }
  const mesh=new THREE.Mesh(g,material(site,role,lightingRole));mesh.name=site.id+':'+id;mesh.castShadow=mesh.receiveShadow=true;if(solid)walkSolid(mesh,{id:mesh.name,kind:solidKind,source:site.source,...(profiled?{mode:'profiled-solid'}:{})});parent.add(mesh);components.push(id);return mesh;
 };
 const prism=(r,lo,hi,role,id,{solid=true,solidKind='heritage-solid',finishedSection=false,topPlane=null,lightingRole=null,parent=group}={})=>{
  if(!(hi>lo))return null;const depth=hi-lo,g=new THREE.ExtrudeGeometry(regionShape(r,entry),{depth,bevelEnabled:false,steps:1,curveSegments:1}).rotateX(-Math.PI/2);boxSurfaceUV(g,material(site,role).map?.userData.repeatMetres??2);
  if(topPlane){
   const p=g.attributes.position;
   for(let i=0;i<p.count;i++)if(p.getY(i)>depth/2){const y=gradingTargetHeight({targetY:hi,targetPlane:topPlane},p.getX(i)+entry.originX,p.getZ(i)+entry.originZ);if(!Number.isFinite(y)||y<=lo)throw new RangeError('Sloped shell must retain positive thickness');p.setY(i,y-lo);}
   g.computeVertexNormals();g.translate(0,lo,0);return add(g,role,id,{solid,solidKind,profiled:true,parent});
  }
  if(!finishedSection){g.translate(0,lo,0);return add(g,role,id,{solid,solidKind,lightingRole,parent});}
  // Keep the physical top exactly at local zero (plus a double-precision
  // mount), avoiding Float32 world-height overlap with the finished cap.
  g.translate(0,-Math.fround(depth),0);const mesh=add(g,role,id,{solid,solidKind});mesh.position.y=hi;
  // Coincident source floors already have one unioned visible finish. Keep
  // this closed solid for occupancy, draw its sides/underside, and let that
  // single finish own the top. All vertices still belong to one material group.
  const n=g.attributes.normal;g.clearGroups();let start=0,current=n.getY(0)>.5?1:0;
  for(let i=3;i<=n.count;i+=3){const next=i<n.count?(n.getY(i)>.5?1:0):-1;if(next!==current){g.addGroup(start,i-start,current);start=i;current=next;}}
  mesh.material=[material(site,role),material(site,'section-cap')];return mesh;
 };
 const polygon=(x,z,r,n=8)=>({polygon:Array.from({length:n},(_,i)=>[x+Math.cos(i*2*Math.PI/n)*r,z+Math.sin(i*2*Math.PI/n)*r]),holes:[]});
 const beam=(a,b,width,role,id)=>{const av=new THREE.Vector3(a[0]-entry.originX,a[1],a[2]-entry.originZ),bv=new THREE.Vector3(b[0]-entry.originX,b[1],b[2]-entry.originZ),delta=bv.clone().sub(av),mesh=add(new THREE.BoxGeometry(width,delta.length(),width),role,id,{solid:false});mesh.position.copy(av.add(bv).multiplyScalar(.5));mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize());};
 let shellWork=0;
 for(const [i,shell]of site.shells.entries())for(const [j,r]of shell.regions.entries()){
  if(sliced&&++shellWork>=2){shellWork=0;yield;}
  const mesh=prism(r,shell.from,shell.to,shell.role,'shell-'+i+'-'+j,{solid:shell.solid!==false,topPlane:shell.heightPlane,parent:parentFor(shell)});
  if(mesh&&lighting?.glassShells?.includes(i)){
   const {geometry}=mesh,weights=geometry.attributes.heritageLightWeight.array;
   // ExtrudeGeometry places the side faces in slot 1 and the closing caps in slot 0.
   for(const {start,count,materialIndex} of geometry.groups)if(materialIndex===1)weights.fill(1,start,start+count);
  }
 }
 for(const [i,c]of site.columns.entries()){
  if(sliced&&(i&3)===3)yield;
  prism(polygon(...c.point,c.radius),c.from,c.to,c.role??'wood','column-'+i,{parent:parentFor(c)});
  prism(polygon(...c.point,c.radius+.08,4),c.from,c.from+.17,'stone','column-foot-'+i,{parent:parentFor(c)});
 }
 for(const [i,w]of (site.windows??[]).entries())if(w.to>w.from){
  if(sliced&&(i&3)===3)yield;
  const [x,z]=w.point,[tx,tz]=w.axis,nx=-tz,nz=tx,rectangle=(width,depth,along=0)=>({polygon:[[-width/2,-depth/2],[width/2,-depth/2],[width/2,depth/2],[-width/2,depth/2]].map(([a,b])=>[x+tx*(a+along)+nx*b,z+tz*(a+along)+nz*b]),holes:[]});
  const paper=lighting?.window==='paper';
  const lattice=academyGate&&Math.hypot(x-academyGate.point[0],z-academyGate.point[1])<13;
  const pane=prism(rectangle(w.width,.30),w.from,w.to,academyGate?'window':w.role??'dark','window-'+i,{solid:w.solid===true,lightingRole:lighting?.window??null});
  if(paper){
   const p=pane.geometry.attributes.position,weights=new Float32Array(p.count);
   const brightness=[.14,.58,.82,.38,1,.69,.26][i%7];
   for(let j=0;j<p.count;j++)weights[j]=brightness*(.62+.38*(p.getY(j)-w.from)/(w.to-w.from));
   pane.geometry.setAttribute('heritageLightWeight',new THREE.BufferAttribute(weights,1));
  }
  const spacing=w.mullionSpacing??(lattice?.27:null);
  const subdivisions=spacing==null?2:Math.max(2,Math.ceil(w.width/spacing));if(!Number.isFinite(subdivisions)||subdivisions>64)throw new RangeError('Invalid source window mullion spacing');
  for(const at of Array.from({length:subdivisions+1},(_,i)=>-w.width/2+w.width*i/subdivisions))prism(rectangle(.07,.34,at),w.from-.07,w.to+.07,w.frameRole??'wood','window-mullion-'+i+'-'+at,{solid:false});
  const rails=w.railHeights??(lattice?[w.from+.34,(w.from+w.to)/2,w.to-.34]:[]);
  for(const y of [w.from-.06,...rails,w.to])prism(rectangle(w.width+.12,.34),y,y+.07,w.frameRole??'wood','window-rail-'+i+'-'+y,{solid:false});
 }
 const undersideMaterial=(geometry,role)=>{
  lighting?.weightRoofUnderside?.(geometry);
  return material(site,role,lighting?.roof??null);
 };
 for(const [i,r]of site.roofs.entries()){
  if(sliced)yield;
  const addRoofPart=(geometry,role,id)=>add(geometry,role,id,{profiled:true,parent:parentFor(r)});
  if(r.profile){
   const p=r.profile;if(p.kind!=='hip-gable'||!p.frame)throw new RangeError('Invalid source roof profile');
   const sections=roofProfileSections(p,r.from,r.to,profile),f=p.frame,matrix=new THREE.Matrix4().makeBasis(new THREE.Vector3(f.u[0],0,f.u[1]),new THREE.Vector3(0,1,0),new THREE.Vector3(f.v[0],0,f.v[1])),place=g=>g.applyMatrix4(matrix).translate(f.centre[0]-entry.originX,0,f.centre[1]-entry.originZ),role=r.role??'roof';
   const geometry=place(curvedRoofGeometry(sections,{segments:profile.roofSegments,cornerPower:profile.cornerPower,thickness:profile.roofThickness,repeatMetres:4,undersideRepeatMetres:2,materialFaces:true})),mesh=addRoofPart(geometry,role,'source-roof-'+i);mesh.material=[material(site,role),undersideMaterial(geometry,p.soffitRole??'wood')];
   const compacted=compactRenderGeometry(mesh.geometry);if(compacted!==mesh.geometry){mesh.geometry.dispose();mesh.geometry=compacted;}
   if(p.gable)for(const side of[-1,1])addRoofPart(place(gablePanelGeometry({along:side*p.innerU,halfV:p.halfV*.66,shoulderY:r.from+(r.to-r.from)*.36,ridgeY:r.to-.55})),p.gableRole??'wall','source-gable-'+i+'-'+side);
   if(p.gable)addRoofPart(place(gableRidgeGeometry(p.innerU,r.to)),role,'source-ridge-'+i);
   continue;
  }
  const pts=r.region.polygon,minX=Math.floor(Math.min(...pts.map(p=>p[0])))-1,minZ=Math.floor(Math.min(...pts.map(p=>p[1])))-1,size=Math.ceil(Math.max(...pts.map(p=>p[0]-minX),...pts.map(p=>p[1]-minZ)))+1,virtual={originX:minX,originZ:minZ,terrain:{size,resolution:size+1}};
  const cap=new THREE.ShapeGeometry(regionShape(r.region,{originX:minX,originZ:minZ})).rotateX(-Math.PI/2),height=(_,x,z)=>r.from+(r.to-r.from)*Math.min(1,Math.max(0,-regionClearance(r.region,x,z))/r.halfSpan)**1.35;
  const roofHeight=r.ridge?(_,x,z)=>{const d=Math.abs((x-r.ridge.centre[0])*r.ridge.normal[0]+(z-r.ridge.centre[1])*r.ridge.normal[1]);return r.from+(r.to-r.from)*Math.max(0,1-d/r.ridge.halfSpan);}:height;
  if(r.heightPlane&&(![r.heightPlane.origin,r.heightPlane.gradient].every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))))throw new RangeError('Invalid source roof plane');
  const isAcademyGateRoof=academyGate&&regionContains(r.region,...academyGate.point.map((q,i)=>q-academyGate.normal[i]*2));
  const gateHeight=(_,x,z)=>{
   const dx=x-academyGate.point[0],dz=z-academyGate.point[1];
   const u=Math.abs(dx*academyGate.axis[0]+dz*academyGate.axis[1]),v=dx*academyGate.normal[0]+dz*academyGate.normal[1];
   const along=1-THREE.MathUtils.smoothstep(u,9.4,11.8),across=Math.max(0,1-Math.max(0,Math.abs(v+2.35)-.72)/3.35);
   const wing=THREE.MathUtils.smoothstep(u,8,11.8)*THREE.MathUtils.smoothstep(v,-2,0);
   const transition=THREE.MathUtils.smoothstep(v,-6.7,-4.6);
   return THREE.MathUtils.lerp(roofHeight(null,x,z),r.from+2.76*along*across**1.4+.55*wing,transition);
  };
  const finishedHeight=r.heightPlane?(_,x,z)=>gradingTargetHeight({targetY:r.from,targetPlane:r.heightPlane},x,z):isAcademyGateRoof?gateHeight:roofHeight;
  const conformed=r.radialCentre?radialRoofCap(r,entry):conformGroundGeometry(cap,virtual,finishedHeight,0);if(!r.radialCentre)conformed.translate(minX-entry.originX,0,minZ-entry.originZ);cap.dispose();
  const role=r.role??'roof',underside=r.undersideRole??'wood',sameMaterial=material(site,role)===material(site,underside),mesh=addRoofPart(roofSlabFromCap(conformed,{thickness:r.thickness??profile.roofThickness,repeatMetres:4,undersideRepeatMetres:2,materialFaces:!sameMaterial}),role,'source-roof-'+i);if(!sameMaterial)mesh.material=[material(site,role),undersideMaterial(mesh.geometry,underside)];conformed.dispose();
  const compacted=compactRenderGeometry(mesh.geometry);if(compacted!==mesh.geometry){mesh.geometry.dispose();mesh.geometry=compacted;}
  if(r.gableFrame){const f=r.gableFrame,role=r.gableRole??'brick',matrix=new THREE.Matrix4().makeBasis(new THREE.Vector3(f.u[0],0,f.u[1]),new THREE.Vector3(0,1,0),new THREE.Vector3(f.v[0],0,f.v[1]));for(const side of[-1,1]){const geometry=gablePanelGeometry({along:side*f.halfU,halfV:f.halfV,shoulderY:r.from,ridgeY:r.to}).applyMatrix4(matrix).translate(f.centre[0]-entry.originX,0,f.centre[1]-entry.originZ);boxSurfaceUV(geometry,material(site,role).map?.userData.repeatMetres??2);addRoofPart(geometry,role,'source-gable-'+i+'-'+side);}}
 }
 // Close to the exact finished plane, with one visible unioned cap below.
 // Ground foundations meet current grading; elevated floors keep their void.
 const floorSections=[];
 for(const f of site.floors)for(const [j,r]of f.regions.entries()){
  const section=sourceFloorSection(f,r,entry,heightAt,site.floors),mesh=prism(r,section.bottomY,section.topY,'stone','plinth-'+f.id+'-'+j,{solidKind:['flush','elevated'].includes(f.groundConnection)?'walking-solid':'heritage-solid',finishedSection:true});mesh.userData.floorSection={...section,part:j};floorSections.push({...section,part:j});
 }
 for(const extra of site.extras){
  if(extra.kind==='linear-members'){
   add(linearMemberGeometry(extra.members,entry),extra.role,'linear-members-'+extra.id,{solid:extra.solid!==false,profiled:true});
  }else if(extra.kind==='elevated-walkway'){
   group.add(assembleElevatedWalkway(extra,site,entry,role=>material(site,role),{version}));components.push('elevated-walkway-'+extra.id);
  }else if(extra.kind==='arched-portal'){
   for(const [i,b]of portalProfileSlices(extra).entries()){const r={polygon:[[b.left,-extra.depth/2],[b.right,-extra.depth/2],[b.right,extra.depth/2],[b.left,extra.depth/2]].map(([u,v])=>[extra.point[0]+extra.frame.u[0]*u+extra.frame.v[0]*v,extra.point[1]+extra.frame.u[1]*u+extra.frame.v[1]*v]),holes:[]};prism(r,b.from,b.to,extra.role??'wall','portal-band-'+i);}
  }else if(extra.kind==='stone-profile'){
   for(const [i,s]of stoneProfileSlices(extra).entries()){const offsets=s.sides===4?[[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]]:Array.from({length:s.sides},(_,j)=>[Math.cos(j*2*Math.PI/s.sides)/2,Math.sin(j*2*Math.PI/s.sides)/2]);const r={polygon:offsets.map(([u,v])=>[extra.point[0]+extra.frame.u[0]*u*s.width+extra.frame.v[0]*v*s.depth,extra.point[1]+extra.frame.u[1]*u*s.width+extra.frame.v[1]*v*s.depth]),holes:[]};prism(r,s.from,s.to,extra.role??'stone','stone-profile-'+i);}
  }else if(extra.kind==='radial-roof-trim'){
   const [cx,cz]=extra.centre;
   for(const [i,p]of extra.corners.entries()){
    const at=t=>[cx+(p[0]-cx)*t,extra.eaveY+(extra.apexY-extra.eaveY)*(1-t)**1.35,cz+(p[1]-cz)*t];
    for(let j=0;j<8;j++)beam(at(j/8),at((j+1)/8),extra.width,extra.role,'roof-hip-'+i+'-'+j);
   }
   prism(polygon(cx,cz,.16,8),extra.apexY-.04,extra.apexY+.33,extra.role,'roof-finial',{solid:false});
  }else if(extra.kind==='pond-leaves'){
   const geometry=new THREE.CylinderGeometry(1,1,1,8),mesh=new THREE.InstancedMesh(geometry,material(site,'leaf'),extra.leaves.length),dummy=new THREE.Object3D();
   for(const [i,leaf]of extra.leaves.entries()){dummy.position.set(leaf.point[0]-entry.originX,leaf.y,leaf.point[1]-entry.originZ);dummy.scale.set(leaf.radius,.045,leaf.radius);dummy.rotation.y=leaf.yaw;dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);}
   mesh.name=site.id+':pond-leaves';mesh.instanceMatrix.needsUpdate=true;mesh.receiveShadow=true;group.add(mesh);components.push('pond-leaves');
  }else if(extra.kind==='gondola-span'){
   const points=extra.points,first=points[0],last=points.at(-1),dx=last[0]-first[0],dz=last[2]-first[2],length=Math.hypot(dx,dz),nx=-dz/length,nz=dx/length,axis=[dx/length,dz/length];
   for(const side of[-1,1])for(let i=1;i<points.length;i++)beam([points[i-1][0]+nx*side*1.8,points[i-1][1],points[i-1][2]+nz*side*1.8],[points[i][0]+nx*side*1.8,points[i][1],points[i][2]+nz*side*1.8],.07,'metal','cable-'+side+'-'+i);
   for(let i=0;i<extra.cabins;i++){
    const station=(i+.6)/(extra.cabins+.2)*(points.length-1),j=Math.min(points.length-2,Math.floor(station)),t=station-j,a=points[j],b=points[j+1],side=i%2?1:-1,x=a[0]+(b[0]-a[0])*t+nx*side*1.8,z=a[2]+(b[2]-a[2])*t+nz*side*1.8,y=a[1]+(b[1]-a[1])*t;
    const hull=(w,d)=>({polygon:[[-w/2,-d/2],[-w*.35,-d/2-.15],[w*.35,-d/2-.15],[w/2,-d/2],[w/2,d/2],[w*.35,d/2+.15],[-w*.35,d/2+.15],[-w/2,d/2]].map(([u,v])=>[x+axis[0]*u+nx*v,z+axis[1]*u+nz*v]),holes:[]});
    beam([x,y-.05,z],[x,y-1.4,z],.13,'metal','cabin-hanger-'+i);
    prism(hull(2.0,1.65),y-3.75,y-3.0,'cabin','cabin-base-'+i);
    prism(hull(2.1,1.8),y-3,y-1.7,'dark','cabin-glazing-'+i);
    prism(hull(2.15,1.85),y-1.7,y-1.48,'cabin','cabin-roof-'+i);
    for(const side of[-1,1])beam([x+axis[0]*side*.9,y-3.1,z+axis[1]*side*.9],[x+axis[0]*side*.9,y-1.55,z+axis[1]*side*.9],.10,'cabin','cabin-frame-'+i+'-'+side);
   }
  }else if(extra.kind==='octagonal-turret'){
   const r=polygon(...extra.point,extra.radius);prism(r,extra.bottom,extra.bottom+extra.height*.7,'wall','turret');prism(polygon(...extra.point,extra.radius+.25),extra.bottom+extra.height*.7,extra.bottom+extra.height,'roof','turret-cap');
  }else if(extra.kind==='broadcast-tower'){
   const [x,z]=extra.point,y=extra.bottom;
   const cylinder=(r1,r2,lo,hi,role,id,sides=12)=>{const steps=r1===r2?1:6;for(let j=0;j<steps;j++)prism(polygon(x,z,r1+(r2-r1)*(j+.5)/steps,sides),lo+(hi-lo)*j/steps,lo+(hi-lo)*(j+1)/steps,role,id+'-'+j);};
   cylinder(3.2,2.8,y+5.8,y+40,'wall','tower-shaft',16);
   cylinder(3,9.0,y+40,y+42.2,'wall','observation-cone',12);
   cylinder(9.0,9.0,y+42.2,y+46.5,'dark','observation-glazing',12);
   cylinder(9.6,8.7,y+46.5,y+47.6,'wall','observation-roof',12);
   cylinder(2.8,2.3,y+47.6,y+56,'wall','upper-shaft',12);
   for(let i=0;i<8;i++)cylinder(Math.max(.16,1.1-i*.12),Math.max(.12,1.0-i*.12),y+56+i*4,y+60+i*4,i%2?'wall':'wood','mast-'+i,8);
   // Exterior windows and observation mullions follow the same metre planes.
   for(let i=0;i<12;i++){const a=i*Math.PI/6,px=x+Math.cos(a)*9.02,pz=z+Math.sin(a)*9.02;prism(polygon(px,pz,.11,4),y+42.2,y+46.5,'wall','observation-mullion-'+i);}
  }
 }
 const finishedFloors=new Map();for(const f of site.floors){const level=aliases[f.id];if(!finishedFloors.has(level))finishedFloors.set(level,{id:f.id,level,regions:[]});finishedFloors.get(level).regions.push(...f.regions);}
 const plan={id:spaceId,objectId:site.objectId,entryPathIds:site.paths.filter(p=>p.role==='entrance').map(p=>site.id+':'+p.id),name:site.name,buildingId:site.poiId,source:site.source,basis:'Source-region compound and attributed as-built access; source dimensions and public finishes are estimates',dimensionsEstimated:true,mapVersion:version,finishOffset:0,
  floors:site.finishPlanes?site.finishPlanes.map(f=>({id:f.id,level:aliases[f.id],regions:f.regions})):[...finishedFloors.values()],guards:[],stairs:site.stairs.map(s=>({id:site.id+':'+s.id,kind:'steps',from:{x:s.from.point[0],z:s.from.point[1],level:aliases[s.from.level]},to:{x:s.to.point[0],z:s.to.point[1],level:aliases[s.to.level]},width:s.width,landingLength:s.landingLength,maxRiser:s.maxRiser,...(s.treadThicknessRatio==null?{}:{treadThicknessRatio:s.treadThicknessRatio}),...(s.handrails==null?{}:{handrails:s.handrails})})),
  route:{id:site.id+':public-route',width:3,points:[]},paths:site.paths.map(p=>({id:site.id+':'+p.id,width:p.width,...(p.handrails==null?{}:{handrails:p.handrails}),points:p.points.map(q=>({x:q.point[0],z:q.point[1],...(q.outdoor?{bind:'outdoor-ground',level:levels.datum}:{level:aliases[q.level]})}))}))};
 for(const entrance of site.entryGroups??(site.entryCandidates?.length?[{pathId:site.paths[0].id,candidates:site.entryCandidates}]:[])){
  const level=entrance.level==null?levels.datum:aliases[entrance.level];
  if(!level)throw new RangeError('Compound entry has no named landing: '+site.id);
  const y=site.baseY+levelElevation(levels,level),candidates=entrance.candidates.map(c=>({...c,rise:y-heightAt(...c.outside)})),chosen=candidates.find(c=>(c.run+.01-1.2)/Math.max(1,Math.ceil(Math.abs(c.rise)/.16))>=.26);if(!chosen)throw new RangeError('No finished-terrain compound entry: '+site.id);
  const dx=chosen.outside[0]-chosen.upper[0],dz=chosen.outside[1]-chosen.upper[1],length=Math.hypot(dx,dz),p=plan.paths.find(p=>p.id===site.id+':'+entrance.pathId);p.points=[{x:chosen.outside[0]+dx/length*2.2,z:chosen.outside[1]+dz/length*2.2,bind:'outdoor-ground',level},{x:chosen.outside[0],z:chosen.outside[1],bind:'outdoor-ground',level},{x:chosen.upper[0],z:chosen.upper[1],level},{x:chosen.inside[0],z:chosen.inside[1],level}];
  if(Math.abs(chosen.rise)>.05)plan.stairs.push({id:p.id+'-steps',kind:'steps',from:p.points[chosen.rise>0?1:2],to:p.points[chosen.rise>0?2:1],width:p.width+.2,landingLength:.6,maxRiser:.16,...(p.handrails==null?{}:{handrails:p.handrails})});
 }
 // The compound's primary route is the existing access path; the renderer's
 // route registration is reused and its new paths remain navigation-only.
 if(plan.paths.length)plan.route=plan.paths.shift();
 else{
  const f=site.floors[0],p=f.regions[0].polygon;plan.route={id:site.id+':public-floor',width:1.2,points:p.slice(0,2).map(([x,z])=>({x,z,level:aliases[f.id]}))};
 }
 if(!site.entryCandidates&&!site.entryGroups)for(const path of [plan.route,...plan.paths])for(let i=1;i<path.points.length;i++){
  const a=path.points[i-1],b=path.points[i];if(a?.bind!=='outdoor-ground'||!b||b.bind==='outdoor-ground')continue;
  const landing=site.floors.find(f=>aliases[f.id]===b.level);if(landing.groundConnection==='flush')continue;
  const y=landing.y,rise=y-heightAt(a.x,a.z),length=Math.hypot(b.x-a.x,b.z-a.z);
  if(Math.abs(rise)>.05){if((length-1.2)/Math.ceil(Math.abs(rise)/.16)<.26)throw new RangeError('Source entrance needs a longer flight: '+site.id);plan.stairs.push({id:path.id+':'+i+':outer-steps',kind:'steps',from:rise>0?a:b,to:rise>0?b:a,width:path.width+.2,landingLength:.6,maxRiser:.16,...(path.handrails==null?{}:{handrails:path.handrails})});}
 }
 // These source-section landings meet independent floor polygons. A small
 // physical overlap closes their authored 2cm end cut; tread thickness stays
 // below its actual riser so a low riser cannot engulf the preceding foot.
 for(const s of plan.stairs){s.landingOverlapMetres=.08;s.treadThicknessRatio??=.7;const dx=s.to.x-s.from.x,dz=s.to.z-s.from.z,length=Math.hypot(dx,dz),direction={x:dx/length,z:dz/length};if(s.from.bind==='outdoor-ground')s.guardStartMetres=publicLandingGuardSetback(s.from,direction,entry.roads,heightAt(s.from.x,s.from.z));if(s.to.bind==='outdoor-ground')s.guardEndMetres=publicLandingGuardSetback(s.to,{x:-direction.x,z:-direction.z},entry.roads,heightAt(s.to.x,s.to.z));}
 const grounded=p=>{if(p.bind==='outdoor-ground')return true;const floors=site.floors.filter(f=>aliases[f.id]===p.level);return floors.length>0&&floors.every(f=>f.groundConnection!=='elevated');};
 for(const s of plan.stairs)s.construction??=grounded(s.from)&&grounded(s.to)?'grounded':'open';
 const circulation=createCirculation(plan,{levels,baseElevation:site.baseY,heightAt});
 const stairCuts=[];
 for(const s of circulation.stairs)if(s.construction==='grounded'){
  const region=stairFootprint(s);let base=s.fromY-.22;
  for(const[a,i]of region.polygon.map((p,i)=>[p,i])){const b=region.polygon[(i+1)%region.polygon.length];for(const t of terrainEdgeCuts(a,b,entry))base=Math.min(base,heightAt(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t)-.05);}
  s.baseY=base;stairCuts.push({id:s.id,...stairFootprint(s,{margin:.01}),layers:['ground']});
 }
 const groundCuts=createSurfaceOpenings([...stairCuts,...site.floors.filter(f=>f.groundConnection!=='elevated').flatMap(f=>f.regions.map((r,i)=>({id:f.id+':finish:'+i,...r,layers:['ground']})))]);
 const sectionVertices=new Map();
 for(const approach of site.groundApproaches??[])for(const [j,r]of approach.regions.entries()){
  const xs=r.polygon.map(p=>p[0]),zs=r.polygon.map(p=>p[1]),x=Math.floor(Math.min(...xs))-1,z=Math.floor(Math.min(...zs))-1,size=Math.ceil(Math.max(Math.max(...xs)-x,Math.max(...zs)-z))+1,owner={originX:x,originZ:z,terrain:{size,resolution:size+1}};
  // A declared affine section already defines every height. Keep its exact
  // polygon cap; terrain-grid subdivision adds no detail to that plane and
  // creates needless near-coincident edges at its cut boundaries.
  const ownedPlane=approach.sectionDepth!=null||approach.capMode==='affine';
  const cap=new THREE.ShapeGeometry(regionShape(r,ownedPlane?entry:owner)).rotateX(-Math.PI/2);
  let ground=ownedPlane?cap.clone():(yield* conformGroundGeometrySteps(cap,owner,(_,x,z)=>heightAt(x,z)+.018,0,{sliced}));cap.dispose();
  // Fixed-plane regions are already reserved against floors and stair mouths
  // by the checked compiler. Re-cutting them here creates tiny duplicate edges.
  if(!ownedPlane){ground=yield* cutGroundGeometrySteps(ground,owner,groundCuts,{useOpeningGrid:entry.useOpeningGrid,sliced});ground.translate(x-entry.originX,0,z-entry.originZ);}
  if(ownedPlane){const positions=ground.attributes.position;for(let i=0;i<positions.count;i++){
   const key=approach.surfaceRole+':'+positions.getX(i)+':'+positions.getZ(i),y=gradingTargetHeight(approach.grading,positions.getX(i)+entry.originX,positions.getZ(i)+entry.originZ)+.018,shared=sectionVertices.get(key);
   positions.setY(i,shared!=null&&Math.abs(shared-y)<.0001?shared:y);if(shared==null)sectionVertices.set(key,positions.getY(i));
  }ground.computeVertexNormals();}
  if(approach.sectionDepth!=null)try{
   // Cutting and changing local origins round XZ again. Evaluate the owned
   // finish plane at those final coordinates so equal stations have equal Y.
   const closed=roofSlabFromCap(ground,{thickness:approach.sectionDepth,repeatMetres:material(site,approach.surfaceRole??'floor').map?.userData.repeatMetres??2});ground.dispose();ground=closed;ground.userData.sourceGroundSection={depth:approach.sectionDepth,closed:true,basis:'Exact affine polygon cap with shared graph slab sides and underside'};
  }catch(error){throw new RangeError('Invalid graded ground section: '+site.id+':'+approach.id+':'+j,{cause:error});}
  const mesh=add(ground,approach.surfaceRole??'floor',approach.id+'-'+j,{solid:false});mesh.userData.sourceGroundApproach={id:approach.id,excludedStairs:stairCuts.map(s=>s.id),sectionDepth:approach.sectionDepth??null};
  if(approach.sectionDepth!=null)walkSolid(mesh,{id:site.id+':'+approach.id+':'+j,kind:'graded-ground',source:site.source,contactGroup:site.id+':graded:'+approach.surfaceRole,mode:'profiled-solid',walkableCap:true,footContactSkin:.025});
  if(approach.publicSupport)walkSurface(mesh,{id:site.id+':'+approach.id+':'+j,objectId:site.objectId,spaceId:site.id+':public-ground',kind:'public-ground',public:true,placeName:site.name,placeId:site.poiId,source:site.source});
 }
 if(!site.paths.length)circulation.paths=[];
 group.add(renderCirculation(circulation,entry,{floor:material(site,'stone'),metal:material(site,'stone'),glass:material(site,'dark'),light:material(site,'stone')}));
 if(site.publicInterior===false)group.traverse(o=>{if(o.userData.walkSurface)o.userData.walkSurface.public=false;});
 entry.pedestrianPaths=entry.pedestrianPaths.filter(p=>!circulation.paths.includes(p));entry.navigationPaths??=[];entry.navigationPaths.push(...circulation.paths);
 if(academyGate)addAcademyGateDetails({group,entry,site,sign:academyGate,heightAt,signs});
 addTaipingGateTrim(site,gateRoot,entry,add);
 for(const sign of site.signs){
  if(sign===academyGate)continue;
  const height=sign.height??.75;if(!(height>0))throw new RangeError('Invalid source sign height');
  const parent=parentFor(sign),g=new THREE.BoxGeometry(sign.width,height,.12),m=add(g,'wood','sign-'+sign.text,{solid:false,parent});m.position.set(sign.point[0]-entry.originX,sign.y,sign.point[1]-entry.originZ);m.rotation.y=-Math.atan2(sign.axis[1],sign.axis[0]);
  if(signs&&globalThis.document){const texture=createSceneSignTexture(sign.text,{width:sign.width,height,background:sign.background??'#3e3124',color:sign.color??'#d8bd73',padding:.12,weight:600,maxHeight:sign.height==null?.6:height*.85}),face=new THREE.Mesh(new THREE.PlaneGeometry(sign.width,height),new THREE.MeshStandardMaterial({map:texture}));face.position.copy(m.position);face.position.x+=sign.normal[0]*.075;face.position.z+=sign.normal[1]*.075;face.rotation.y=Math.atan2(sign.normal[0],sign.normal[1]);parent.add(face);}
 }
 const evidence={id:site.id,objectId:site.objectId,name:site.name,poiId:site.poiId,sourceKeys:site.sourceKeys,source:site.source,photo:site.photo,shape:site.shape,frame:site.frame,platform:{region:site.sourceRegion,topY:site.baseY,mountY:site.baseY-.18,bottomY:site.baseY-.3},levels,claims:site.claims,dimensionsEstimated:['photo-based exterior bands and columns','source DEM courtyard datums and stair allocation','public access station'],assemblyVersion:version,sourceCourtyardCount:site.sourceCourtyardCount??site.sourceRegion.holes.length,roofs:site.roofs.map(r=>({sourceKey:r.sourceKey??(site.sourceKeys.length===1?site.sourceKeys[0]:null),...(r.profile?{profile:r.profile}:{}),lowerY:r.from-site.baseY,topY:r.to-site.baseY,region:r.region})),components:components.length,publicRoute:circulation.path,sourceFloors:site.floors,floorSections};
 group.userData.heritage=gate?{...evidence,sourceKeys:evidence.sourceKeys.filter(key=>key!==gate.sourceKey)}:evidence;
 entry.heritage??=[];entry.heritage.push(evidence);entry.heritageFootprints??=[];entry.heritageFootprints.push(...(site.occupationRegions??[site.sourceRegion,...site.floors.flatMap(f=>f.regions)]));return{group,evidence,gateRoot};
}

export function assembleSourceArchitecture(site,entry,options){
 return assembleSourceArchitectureSteps(site,entry,options,{sliced:false}).next().value;
}
