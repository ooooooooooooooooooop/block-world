import * as THREE from 'three';
import {walkSurface,walkSolid} from './walk-spaces.mjs';
import {spatialLevelReference} from './place-bindings.mjs';
import {registerWalkConnection} from './walk-connections.mjs';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {ACTOR_BODY} from './actor-motion.mjs';

// One metre polyline owns the visible deck, closed structural section, edge
// barriers and walking connection. Curved ramps never acquire a second floor
// from the DEM or a flat bounding rectangle.
export function walkwayFrames(points){
 if(points?.length<2||points.some(p=>p.length!==3||!p.every(Number.isFinite)))throw new TypeError('Walkway needs finite XYZ stations');
 const segments=points.slice(1).map((b,i)=>{const a=points[i],dx=b[0]-a[0],dz=b[2]-a[2],length=Math.hypot(dx,dz);if(length<1e-5)throw new RangeError('Walkway has a vertical or repeated station');return{nx:-dz/length,nz:dx/length,length};});
 let along=0;return points.map((p,i)=>{const a=segments[Math.max(0,i-1)],b=segments[Math.min(i,segments.length-1)],nx=a.nx+b.nx,nz=a.nz+b.nz,size=Math.hypot(nx,nz);if(size<1e-7)throw new RangeError('Walkway reverses at a station');const ux=nx/size,uz=nz/size,dot=ux*a.nx+uz*a.nz;if(dot<.25)throw new RangeError('Walkway corner exceeds its miter limit');if(i)along+=segments[i-1].length;return{point:p,nx:ux/dot,nz:uz/dot,along};});
}

export function walkwayGeometry(points,{width,depth=.36,centreDepth=depth,originX=0,originZ=0,baseY=points?.[0]?.[1]??0}={}){
 if(!(width>0&&depth>0&&centreDepth>=depth)||![originX,originZ,baseY].every(Number.isFinite))throw new RangeError('Invalid walkway section');
 const frames=walkwayFrames(points),buckets=[{vertices:[],uv:[]},{vertices:[],uv:[]}];
 const at=(f,offset,below=0)=>[f.point[0]-originX+f.nx*offset,f.point[1]-baseY-below,f.point[2]-originZ+f.nz*offset];
 const tri=(a,b,c,material)=>{const out=buckets[material];for(const p of[a,c,b]){out.vertices.push(...p);out.uv.push(p[0]/2,p[2]/2);}};
 for(let i=1;i<frames.length;i++){
  const a=frames[i-1],b=frames[i],ta=[at(a,-width/2),at(a,0),at(a,width/2)],tb=[at(b,-width/2),at(b,0),at(b,width/2)],ba=[at(a,-width/2,depth),at(a,0,centreDepth),at(a,width/2,depth)],bb=[at(b,-width/2,depth),at(b,0,centreDepth),at(b,width/2,depth)];
  for(let j=0;j<2;j++){tri(ta[j],tb[j],tb[j+1],0);tri(ta[j],tb[j+1],ta[j+1],0);tri(ba[j],bb[j+1],bb[j],1);tri(ba[j],ba[j+1],bb[j+1],1);}
  tri(ta[0],ba[0],bb[0],1);tri(ta[0],bb[0],tb[0],1);tri(ta[2],tb[2],bb[2],1);tri(ta[2],bb[2],ba[2],1);
  if(i===1)for(let j=0;j<2;j++){tri(ta[j],ta[j+1],ba[j+1],1);tri(ta[j],ba[j+1],ba[j],1);}
  if(i===frames.length-1)for(let j=0;j<2;j++){tri(tb[j],bb[j+1],tb[j+1],1);tri(tb[j],bb[j],bb[j+1],1);}
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(buckets.flatMap(b=>b.vertices),3));g.setAttribute('uv',new THREE.Float32BufferAttribute(buckets.flatMap(b=>b.uv),2));let start=0;for(const[i,b]of buckets.entries()){g.addGroup(start,b.vertices.length/3,i);start+=b.vertices.length/3;}g.computeVertexNormals();return g;
}

export function assembleElevatedWalkway(extra,site,entry,material,{version='source-compounds-r117'}={}){
 const {points,width,depth=.36,centreDepth=1.7,guardHeight=1.2}=extra;if(!extra.id||!(width>1&&guardHeight>=1))throw new RangeError('Invalid public elevated walkway');
 const group=new THREE.Group(),baseY=points[0][1],id=site.id+':'+extra.id,spaceId=site.id+':walkways',frames=walkwayFrames(points),ref=spatialLevelReference({objectId:site.objectId,spaceId,sourceLevel:extra.id,label:extra.label??site.name,sourceVersion:version,y:null,source:site.source});
 const make=(ps,w,d,cd,mats,name,{solid=false,surface=false}={})=>{const mesh=new THREE.Mesh(walkwayGeometry(ps,{width:w,depth:d,centreDepth:cd,originX:entry.originX,originZ:entry.originZ,baseY}),mats);mesh.position.y=baseY;mesh.name=id+':'+name;mesh.castShadow=mesh.receiveShadow=true;if(solid)walkSolid(mesh,{id:mesh.name,kind:'elevated-walkway-solid',source:site.source,mode:'profiled-solid',footContactSkin:surface?.025:0});if(surface)walkSurface(mesh,{id:mesh.name,priority:0,objectId:site.objectId,spaceId,kind:'elevated-walkway',placeName:site.name,placeId:site.poiId,level:ref.label,levelRef:ref,public:true,source:site.source});group.add(mesh);return mesh;};
 make(points,width,depth,centreDepth,[material(extra.surfaceRole??'floor'),material(extra.structureRole??'wall')],'deck',{solid:true,surface:true});
 // A ground connection reserves a standing/turning mouth in its side guards.
 // Retain the complete deck and clip only guards to that shared body envelope.
 const length=frames.at(-1).along,start=extra.guardStartMetres??(extra.groundStart?Math.min(length/4,width/2+ACTOR_BODY.radius+ACTOR_BODY.gap/2):0),end=extra.guardEndMetres??(extra.groundEnd?Math.min(length/4,width/2+ACTOR_BODY.radius+ACTOR_BODY.gap/2+(extra.groundEndRunMetres??0)):0);
 if(!(start>=0&&end>=0&&start+end<length))throw new RangeError('Invalid walkway guard mouths');
 const frameAt=d=>{let i=frames.findIndex(f=>f.along>=d);if(i<1)return frames[0];const a=frames[i-1],b=frames[i],t=(d-a.along)/(b.along-a.along);return{along:d,point:a.point.map((n,j)=>n+(b.point[j]-n)*t),nx:a.nx+(b.nx-a.nx)*t,nz:a.nz+(b.nz-a.nz)*t};},guardFrames=[frameAt(start),...frames.filter(f=>f.along>start&&f.along<length-end),frameAt(length-end)];
 const timber=extra.guardStyle==='timber-baluster';
 if(extra.guardStyle!=null&&!['glass','timber-baluster'].includes(extra.guardStyle))throw new RangeError('Unknown walkway guard style');
 for(const side of[-1,1]){
  const edge=guardFrames.map(f=>[f.point[0]+f.nx*side*(width/2-.07),f.point[1]+guardHeight,f.point[2]+f.nz*side*(width/2-.07)]);
  if(timber){
   const wood=material(extra.guardRole??'wood');
   for(const h of[.18,guardHeight-.15,guardHeight])make(edge.map(p=>[p[0],p[1]-guardHeight+h,p[2]]),.13,.12,.12,[wood,wood],'timber-rail-'+side+'-'+h,{solid:true});
   const parts=[];
   for(let i=1;i<edge.length;i++){
    const a=edge[i-1],b=edge[i],length=Math.hypot(b[0]-a[0],b[2]-a[2]),count=Math.max(1,Math.ceil(length/.24));
    for(let j=i===1?0:1;j<=count;j++){
     const t=j/count,x=a[0]+(b[0]-a[0])*t,z=a[2]+(b[2]-a[2])*t,top=a[1]+(b[1]-a[1])*t,h=guardHeight-.10,w=j===count?.12:.055;
     parts.push(new THREE.BoxGeometry(w,h,w).translate(x-entry.originX,top-baseY-h/2,z-entry.originZ));
    }
   }
   const mesh=new THREE.Mesh(mergeGeometries(parts),wood);parts.forEach(g=>g.dispose());mesh.position.y=baseY;mesh.name=id+':timber-balusters-'+side;mesh.castShadow=mesh.receiveShadow=true;walkSolid(mesh,{id:mesh.name,kind:'walkway-guard',mode:'profiled-solid'});group.add(mesh);
  }else{
   make(edge,.10,guardHeight-.04,guardHeight-.04,[material('glass'),material('glass')],'guard-'+side,{solid:true});
   make(edge,.10,.065,.065,[material('metal'),material('metal')],'handrail-'+side);
  }
 }
 const path={id,kind:'footway',name:extra.label??site.name,authored:true,width:width-.4,source:site.source,placement:'One source-bound XYZ deck owns rendering, support, guards and navigation',points:points.map(([x,y,z],i)=>({x,y,z,level:extra.id,roadAccess:Boolean(i===0&&extra.groundStart||i===points.length-1&&extra.groundEnd)}))};
 entry.pedestrianPaths??=[];entry.pedestrianPaths.push(path);registerWalkConnection(entry,{...path,objectId:site.objectId,spaceId,kind:'public-floor-path',sourceVersion:version,anchorRole:extra.entrance?'entrance':null});
 group.userData.elevatedWalkway={id,objectId:site.objectId,spaceId,width,depth,centreDepth,guardHeight,guardStyle:extra.guardStyle??'glass',guardStartMetres:start,guardEndMetres:end,stations:points.length,levelRef:ref,source:site.source};return group;
}
