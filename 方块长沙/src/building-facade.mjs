import * as THREE from 'three';
import {resolveBuildingDimensions,buildingIdentity,positiveMetres} from './building-dimensions.mjs';
import {sourceFacadeWalls,planFacadeWalls,wallRunAlong,wallAlong} from './facade-wall-plan.mjs';
import {BUILDING_ASSETS,FACADE_ATLAS,resolveBuildingAsset,facadeLayout} from './building-assets.mjs';
import {resolveBuildingRoof,roofHeightAt,partitionRoofTriangle,roofEdgeBreaks,BUILDING_SURFACE as SURFACE} from './building-roofs.mjs';
import {terrainEdgeCuts} from './city-surfaces.mjs';
import {clipBuildingExterior} from './building-exteriors.mjs';
import {compileBuildingAppearance} from './building-appearance.mjs';
import {createCityMaterial} from './city-materials.mjs';
import {BUILDING_MATERIAL_VERSION,BUILDING_PALETTE_STYLES_PER_ROW,resolveBuildingMaterials,createBuildingMaterialPalette} from './building-materials.mjs';

// Common presentation rules. Window positions are authored, never survey claims.
export const FACADE_RULES=Object.freeze({version:4,bayWidth:4,floorHeight:3.5,roofShade:.79,cornerMarginMeters:.3,minBayFraction:.55,smoothAngleDegrees:35});
export function createBuildingGeometry(building,entry,dimensions=resolveBuildingDimensions(building)) {
  const rings=[building.polygon,...(building.holes??[])];
  for(let index=0;index<rings.length;index++) {
    const ring=rings[index];
    const finite=Array.isArray(ring)&&ring.length>=3&&ring.every(p=>Array.isArray(p)&&[p[0],p[1]].every(Number.isFinite));
    let area=0;
    if(finite){const [ox,oz]=ring[0];for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];area+=(a[0]-ox)*(b[1]-oz)-(b[0]-ox)*(a[1]-oz);}}
    if(!finite||Math.abs(area)<1e-7)return {geometry:null,rejection:{id:buildingIdentity(building),reason:finite?'zero-area-footprint':'invalid-footprint',ringIndex:index,source:building.heightProvenance??null}};
  }
  const roof=resolveBuildingRoof(building,dimensions),shape=new THREE.Shape();
  building.polygon.forEach(([x,z],i)=>i?shape.lineTo(x-entry.originX,-(z-entry.originZ)):shape.moveTo(x-entry.originX,-(z-entry.originZ)));shape.closePath();
  for(const ring of building.holes??[]){const hole=new THREE.Path();ring.forEach(([x,z],i)=>i?hole.lineTo(x-entry.originX,-(z-entry.originZ)):hole.moveTo(x-entry.originX,-(z-entry.originZ)));hole.closePath();shape.holes.push(hole);}
  const minHeight=dimensions.minHeightMeters??0,wallTop=roof.status==='pitched'?roof.eavesMeters:roof.topMeters;
  const geometry=new THREE.ExtrudeGeometry(shape,{depth:wallTop-minHeight,bevelEnabled:false,steps:1});geometry.rotateX(-Math.PI/2);geometry.translate(0,minHeight,0);geometry.computeVertexNormals();
  assembleRoof(geometry,building,entry,roof);
  // A chunk cut is not a real wall. Collision still uses the clipped footprint.
  if(building.sourceFootprint){
    const source=building.sourceFootprint,edges=edgesOf([source.polygon,...(source.holes??[])].map(r=>r.map(([x,z])=>[x-entry.originX,z-entry.originZ])));
    const p=geometry.attributes.position,n=geometry.attributes.normal,keep=[];let removed=0;
    for(let i=0;i<p.count;i+=3){
      const x=(p.getX(i)+p.getX(i+1)+p.getX(i+2))/3,z=(p.getZ(i)+p.getZ(i+1)+p.getZ(i+2))/3;
      const role=geometry.attributes.surfaceRole.getX(i);
      if((role===SURFACE.WALL||role===SURFACE.GABLE)&&nearestEdge(edges,x,z).distance>.05){removed++;continue;}
      keep.push(i,i+1,i+2);
    }
    for(const [name,attribute]of Object.entries(geometry.attributes)){
      const values=new Float32Array(keep.length*attribute.itemSize);
      keep.forEach((from,to)=>{for(let k=0;k<attribute.itemSize;k++)values[to*attribute.itemSize+k]=attribute.array[from*attribute.itemSize+k];});
      geometry.setAttribute(name,new THREE.BufferAttribute(values,attribute.itemSize));
    }
    geometry.clearGroups();geometry.userData.chunkCutWallTrianglesRemoved=removed;
  }
  return {geometry,rejection:null};
}
function assembleRoof(geometry,building,entry,roof){
  if(roof.status!=='pitched'){
    const n=geometry.attributes.normal,roles=new Float32Array(n.count);
    for(let i=0;i<n.count;i++)roles[i]=n.getY(i)>.5?SURFACE.ROOF:n.getY(i)<-.5?SURFACE.UNDERSIDE:SURFACE.WALL;
    geometry.setAttribute('surfaceRole',new THREE.BufferAttribute(roles,1));geometry.userData.roofProfile=roof;return;
  }
  const p=geometry.attributes.position,n=geometry.attributes.normal,positions=[],normals=[],roles=[];
  const emit=(triangle,role,wantedNormal=null)=>{
    const tri=triangle.map(p=>[...p]),normal=new THREE.Vector3(...tri[1]).sub(new THREE.Vector3(...tri[0])).cross(new THREE.Vector3(...tri[2]).sub(new THREE.Vector3(...tri[0])));
    if(normal.lengthSq()<1e-12)return;
    normal.normalize();
    if(role===SURFACE.ROOF?normal.y<0:wantedNormal&&normal.dot(wantedNormal)<0){[tri[1],tri[2]]=[tri[2],tri[1]];normal.negate();}
    for(const v of tri){positions.push(...v);normals.push(normal.x,normal.y,normal.z);roles.push(role);}
  };
  for(let i=0;i<p.count;i+=3){
    const tri=[0,1,2].map(k=>[p.getX(i+k),p.getY(i+k),p.getZ(i+k)]),up=n.getY(i)>.5;
    if(up&&roof.status==='pitched'){
      const world=tri.map(v=>[v[0]+entry.originX,v[2]+entry.originZ]);
      for(const polygon of partitionRoofTriangle(world,roof))for(let k=1;k<polygon.length-1;k++){
        emit([polygon[0],polygon[k],polygon[k+1]].map(([x,z])=>[x-entry.originX,roofHeightAt(roof,x,z),z-entry.originZ]),SURFACE.ROOF);
      }
    }else emit(tri,up?SURFACE.ROOF:n.getY(i)<-.5?SURFACE.UNDERSIDE:SURFACE.WALL);
  }
  if(roof.status==='pitched')for(const ring of [building.polygon,...(building.holes??[])]){
    let area=0;for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];area+=a[0]*b[1]-b[0]*a[1];}
    const winding=area>=0?1:-1;
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dz=b[1]-a[1];if(Math.hypot(dx,dz)<1e-7)continue;
      const normal=new THREE.Vector3(winding*dz,0,-winding*dx).normalize(),points=roofEdgeBreaks(a,b,roof);
      for(let k=0;k<points.length-1;k++){
        const lo=([x,z])=>[x-entry.originX,roof.eavesMeters,z-entry.originZ],hi=([x,z])=>[x-entry.originX,roofHeightAt(roof,x,z),z-entry.originZ],a=points[k],b=points[k+1];
        emit([lo(a),lo(b),hi(b)],SURFACE.GABLE,normal);emit([lo(a),hi(b),hi(a)],SURFACE.GABLE,normal);
      }
    }
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geometry.setAttribute('surfaceRole',new THREE.Float32BufferAttribute(roles,1));
  // The original extrusion UV no longer has the same topology. Facade UVs are
  // assigned below in metres, after foundations and roof assembly.
  geometry.deleteAttribute('uv');geometry.clearGroups();geometry.userData.roofProfile=roof;
}
function edgesOf(rings) {
  const edges=[];
  for(const ring of rings)for(let i=0;i<ring.length;i++) {
    let a=ring[i],b=ring[(i+1)%ring.length];
    if(a[0]>b[0]||a[0]===b[0]&&a[1]>b[1])[a,b]=[b,a];
    const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
    if(length>1e-7)edges.push({a,dx,dz,length});
  }
  return edges;
}
function nearestEdge(edges,x,z){
  let edge=null,distance=Infinity;
  for(const e of edges){const t=Math.max(0,Math.min(1,((x-e.a[0])*e.dx+(z-e.a[1])*e.dz)/(e.length*e.length))),d=Math.hypot(x-e.a[0]-e.dx*t,z-e.a[1]-e.dz*t);if(d<distance){distance=d;edge=e;}}
  return {edge,distance};
}
export function addBuildingFoundation(geometry,{building,entry,dimensions,baseElevation,sampleGround}){
  if(typeof sampleGround!=='function'||(dimensions.minHeightMeters??0)>0)return;
  const positions=Array.from(geometry.attributes.position.array),normals=Array.from(geometry.attributes.normal.array);
  const source=building.sourceFootprint??building,canonical=edgesOf([source.polygon,...(source.holes??[])].map(r=>r.map(([x,z])=>[x-entry.originX,z-entry.originZ])));
  let minimum=0,triangles=0;
  for(const [ringIndex,ring]of [building.polygon,...(building.holes??[])].entries()){
    let area=0;for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];area+=a[0]*b[1]-b[0]*a[1];}
    const winding=(area>=0?1:-1)*(ringIndex?-1:1);
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);if(length<1e-6)continue;
      if(nearestEdge(canonical,(a[0]+b[0])/2-entry.originX,(a[1]+b[1])/2-entry.originZ).distance>.05)continue;
      const count=Math.max(1,Math.ceil(length/16)),normal=[winding*dz/length,0,-winding*dx/length];
      const cuts=entry.terrain?terrainEdgeCuts(a,b,entry):Array.from({length:count+1},(_,i)=>i/count);
      for(let step=0;step<cuts.length-1;step++){
        const point=t=>{const x=a[0]+dx*t,z=a[1]+dz*t,ground=sampleGround(x,z);if(!Number.isFinite(ground))throw new Error(`Building ${buildingIdentity(building)} foundation has no terrain`);return[x-entry.originX,Math.min(0,ground-baseElevation),z-entry.originZ];};
        const loA=point(cuts[step]),loB=point(cuts[step+1]);minimum=Math.min(minimum,loA[1],loB[1]);
        const topA=[loA[0],0,loA[2]],topB=[loB[0],0,loB[2]];
        for(const tri of [[loA,topA,topB],[loA,topB,loB]]){
          const cross=new THREE.Vector3(...tri[1]).sub(new THREE.Vector3(...tri[0])).cross(new THREE.Vector3(...tri[2]).sub(new THREE.Vector3(...tri[0])));
          if(cross.lengthSq()<1e-10)continue;if(winding<0)[tri[1],tri[2]]=[tri[2],tri[1]];
          for(const v of tri){positions.push(...v);normals.push(...normal);}triangles++;
        }
      }
    }
  }
  for(const [name,a]of Object.entries(geometry.attributes))if(!['position','normal'].includes(name)){
    const values=new Float32Array(positions.length/3*a.itemSize);values.set(a.array);
    if(name==='surfaceRole')values.fill(SURFACE.FOUNDATION,a.count);
    geometry.setAttribute(name,new THREE.BufferAttribute(values,a.itemSize));
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geometry.boundingBox=null;geometry.boundingSphere=null;
  geometry.userData.foundationMinY=minimum;geometry.userData.foundationTriangles=triangles;
}
// Derive occupancy from the very solid used for rendering. Shared by ordinary
// buildings and authored combinations, including foundations and sloping tops.
export function buildingSolidFootprint(geometry,{building,dimensions,baseElevation}){
 const roof=geometry.userData.roofProfile;
 return {polygon:building.polygon,holes:building.holes??[],
  minY:baseElevation+Math.min(dimensions.minHeightMeters??0,geometry.userData.foundationMinY??Infinity),
  maxY:baseElevation+(dimensions.geometryTopMeters??roof?.topMeters??dimensions.heightMeters),
  ...(roof?.status==='pitched'?{roofProfile:roof,baseElevation}:{})};
}
export function applyFacadeUV(geometry,{rings,dimensions,rules=FACADE_RULES,repeatHeightMeters=null,wallFrame=null,uOriginMeters=0,vOriginMeters=0}={}) {
  if(!(rules.bayWidth>0&&rules.floorHeight>0))throw new RangeError('Facade spacing must be positive');
  if(repeatHeightMeters!=null&&!(Number.isFinite(repeatHeightMeters)&&repeatHeightMeters>0))throw new RangeError('Facade texture repeat must be positive');
  if(![uOriginMeters,vOriginMeters].every(Number.isFinite))throw new RangeError('Invalid facade texture origin');
  const p=geometry.attributes.position,n=geometry.attributes.normal,uv=new Float32Array(p.count*2),colors=new Float32Array(p.count*3),edges=sourceFacadeWalls(rings,{smoothAngleDegrees:rules.smoothAngleDegrees??FACADE_RULES.smoothAngleDegrees});
  const selected=wallFrame?facadeRegionFrame(wallFrame):null;
  if(!edges.length)throw new RangeError('Building needs a non-degenerate footprint');
  const floorCount=dimensions.levels??Math.max(1,Math.round(dimensions.heightMeters/rules.floorHeight));
  const floorHeight=dimensions.heightMeters/floorCount;
  const textureRepeatHeight=repeatHeightMeters??floorHeight;
  for(let i=0;i<p.count;i+=3) {
    const role=geometry.attributes.surfaceRole?.getX(i),foundation=role===SURFACE.FOUNDATION,cap=role!=null?role!==SURFACE.WALL&&!foundation:Math.abs(n.getY(i))>.5;let edge=null,best=Infinity;
    if(!cap){const x=(p.getX(i)+p.getX(i+1)+p.getX(i+2))/3,z=(p.getZ(i)+p.getZ(i+1)+p.getZ(i+2))/3;
      ({edge,distance:best}=nearestEdge(edges,x,z));
    }
    for(let k=i;k<i+3;k++) {
      const along=cap?0:selected?wallAlong(selected,p.getX(k),p.getZ(k)):wallRunAlong(edge,p.getX(k),p.getZ(k));
      uv[k*2]=cap?3/64:(along-uOriginMeters)/(foundation?4:rules.bayWidth);
      uv[k*2+1]=cap?3/64:(p.getY(k)-vOriginMeters)/(foundation?2:textureRepeatHeight);
      colors.fill(role===SURFACE.ROOF||role==null&&cap?rules.roofShade:1,k*3,k*3+3);
    }
  }
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
  return {floorCount,floorHeight,repeatHeightMeters:textureRepeatHeight,bayWidth:rules.bayWidth,levelsEstimated:dimensions.levels==null,
    projectionVersion:2,projectionFrame:selected?'bound-region':'canonical-continuous-wall-run',uOriginMeters,vOriginMeters};
}
function clipVertices(vertices,distance,positive){
  const out=[];
  for(let i=0;i<vertices.length;i++){
    const a=vertices[i],b=vertices[(i+1)%vertices.length],da=distance(a),db=distance(b),insideA=positive?da>=0:da<=0,insideB=positive?db>=0:db<=0;
    if(insideA)out.push(a);
    if(insideA!==insideB){const t=da/(da-db);out.push(a.map((v,k)=>v+(b[k]-v)*t));}
  }
  return out;
}
function clipAtHeight(vertices,height,lower){return clipVertices(vertices,v=>v[1]-height,!lower);}
export function facadeRegionFrame(region){
  const {a,b,normal}=region;
  if(![a,b,normal].every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))throw new RangeError('Invalid facade region frame');
  const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz),nl=Math.hypot(...normal);
  if(length<1e-5||nl<1e-5||Math.abs((dx*normal[0]+dz*normal[1])/(length*nl))>1e-4)throw new RangeError('Invalid facade region plane');
  const minAlong=region.minAlong??0,maxAlong=region.maxAlong??length;
  if(![minAlong,maxAlong,region.minHeight,region.maxHeight].every(Number.isFinite)||minAlong<0||maxAlong>length+1e-6||maxAlong<=minAlong||region.minHeight<0||region.maxHeight<=region.minHeight)throw new RangeError('Invalid facade region bounds');
  return {...region,minAlong,maxAlong,tx:dx/length,tz:dz/length,nx:normal[0]/nl,nz:normal[1]/nl,length,surfaceRegion:true};
}
const regionAlong=(r,v)=>(v[0]-r.a[0])*r.tx+(v[2]-r.a[1])*r.tz;
function splitRegion(vertices,r){
  let inside=vertices;const outside=[];
  for(const distance of[v=>regionAlong(r,v)-r.minAlong,v=>r.maxAlong-regionAlong(r,v),v=>v[1]-r.minHeight,v=>r.maxHeight-v[1]]){
    const rest=clipVertices(inside,distance,false);if(rest.length>=3)outside.push(rest);
    inside=clipVertices(inside,distance,true);if(inside.length<3)break;
  }
  return {inside,outside};
}
// Split the supplied surface, not its volume: no new walls, caps or openings.
// Every vertex channel is interpolated together so UV/colour/alpha stay aligned.
export function partitionFacadeBands(geometry,bands,{cap={id:'roof',material:'pavement'},foundation={id:'foundation',material:'pavement'},regions=[]}={}){
  const ordered=[...bands].sort((a,b)=>a.minHeight-b.minHeight);
  if(!ordered.length||!cap.id||ordered.some(b=>!b.id||b.id===cap.id||![b.minHeight,b.maxHeight].every(Number.isFinite)||b.maxHeight<=b.minHeight)||new Set(ordered.map(b=>b.id)).size!==ordered.length)throw new RangeError('Invalid facade bands');
  for(let i=1;i<ordered.length;i++)if(Math.abs(ordered[i].minHeight-ordered[i-1].maxHeight)>1e-6)throw new RangeError('Facade bands must cover continuously without overlap');
  if(!foundation.id||[...ordered,cap].some(b=>b.id===foundation.id))throw new RangeError('Invalid foundation band');
  const selected=regions.map(facadeRegionFrame),ids=new Set([...ordered,cap,foundation].map(b=>b.id));
  for(const r of selected){if(!r.id||ids.has(r.id)||r.maxHeight>ordered.at(-1).maxHeight+1e-6)throw new RangeError('Invalid or duplicate facade region');ids.add(r.id);}
  for(let i=0;i<selected.length;i++)for(const b of selected.slice(i+1)){
    const a=selected[i],plane=p=>Math.abs((p[0]-a.a[0])*a.nx+(p[1]-a.a[1])*a.nz);
    if(a.nx*b.nx+a.nz*b.nz<.9999||plane(b.a)>.02||plane(b.b)>.02)continue;
    const u=t=>regionAlong(a,[b.a[0]+b.tx*t,0,b.a[1]+b.tz*t]),ends=[u(b.minAlong),u(b.maxAlong)].sort((a,b)=>a-b);
    if(Math.min(a.maxAlong,ends[1])-Math.max(a.minAlong,ends[0])>1e-6&&Math.min(a.maxHeight,b.maxHeight)-Math.max(a.minHeight,b.minHeight)>1e-6)throw new RangeError('Overlapping facade regions');
  }
  const g=geometry.index?geometry.toNonIndexed():geometry;
  try{
    const p=g.attributes.position,n=g.attributes.normal;
    if(!p||!n||p.count%3)throw new TypeError('Facade bands need triangle positions and normals');
    const roles=g.attributes.surfaceRole;
    for(let i=0;i<p.count;i++)if((roles?.getX(i)!==SURFACE.FOUNDATION&&p.getY(i)<ordered[0].minHeight-1e-5)||p.getY(i)>ordered.at(-1).maxHeight+1e-5)throw new RangeError('Facade bands do not cover the supplied geometry');
    const attrs=[['position',p],...Object.entries(g.attributes).filter(([name])=>name!=='position')],read=['getX','getY','getZ','getW'],offsets=[];
    let stride=0;for(const[name,a]of attrs){if(a.count!==p.count||a.itemSize>4)throw new TypeError(`Unsupported facade channel ${name}`);offsets.push(stride);stride+=a.itemSize;}
    const slots = new Map([...ordered,...selected,cap,foundation].map(b => [b.id, {band:b, values:[]}]));
    const vertex=i=>attrs.flatMap(([,a])=>Array.from({length:a.itemSize},(_,k)=>a[read[k]](i)));
    const emit=(vertices,slot)=>{for(let k=1;k<vertices.length-1;k++){
      const tri=[vertices[0],vertices[k],vertices[k+1]],a=new THREE.Vector3(...tri[1].slice(0,3)).sub(new THREE.Vector3(...tri[0].slice(0,3))),b=new THREE.Vector3(...tri[2].slice(0,3)).sub(new THREE.Vector3(...tri[0].slice(0,3)));
      if(a.cross(b).lengthSq()<1e-12)continue;for(const v of tri)slot.values.push(...v);
    }};
    for(let i=0;i<p.count;i+=3){const tri=[vertex(i),vertex(i+1),vertex(i+2)];
      const role=roles?.getX(i);
      if(role===SURFACE.FOUNDATION){emit(tri,slots.get(foundation.id));continue;}
      if(role===SURFACE.ROOF||role===SURFACE.GABLE||role===SURFACE.UNDERSIDE||role==null&&Math.abs(n.getY(i))>.5){emit(tri,slots.get(cap.id));continue;}
      let remaining=[tri];
      const normal=new THREE.Vector3(...tri[1].slice(0,3)).sub(new THREE.Vector3(...tri[0].slice(0,3))).cross(new THREE.Vector3(...tri[2].slice(0,3)).sub(new THREE.Vector3(...tri[0].slice(0,3)))).normalize();
      for(const r of selected){
        if(normal.x*r.nx+normal.z*r.nz<.999||tri.some(v=>Math.abs((v[0]-r.a[0])*r.nx+(v[2]-r.a[1])*r.nz)>.02))continue;
        const next=[];for(const polygon of remaining){const cut=splitRegion(polygon,r);emit(cut.inside,slots.get(r.id));next.push(...cut.outside);}remaining=next;
      }
      for(const polygon of remaining)for(const band of ordered)emit(clipAtHeight(clipAtHeight(polygon,band.minHeight,false),band.maxHeight,true),slots.get(band.id));
    }
    const result=[];
    for(const{band,values}of slots.values())if(values.length){
      const made=new THREE.BufferGeometry(),count=values.length/stride;
      for(const[index,[name,a]]of attrs.entries()){
        const data=new Float32Array(count*a.itemSize);for(let i=0;i<count;i++)for(let k=0;k<a.itemSize;k++)data[i*a.itemSize+k]=values[i*stride+offsets[index]+k];
        made.setAttribute(name,new THREE.BufferAttribute(data,a.itemSize));
      }
      made.normalizeNormals();made.userData={...geometry.userData,facadeBand:band.id,facadeRegion:band.surfaceRegion?band.id:null};result.push({band,geometry:made});
    }
    return result;
  }finally{if(g!==geometry)g.dispose();}
}
function applyAssetFacade(geometry,{rings,dimensions,asset,rules}){
  const layout=facadeLayout(dimensions,asset,rules),edges=planFacadeWalls(rings,layout,rules),p=geometry.attributes.position,n=geometry.attributes.normal;
  const topMeters=layout.baseTop+layout.upperFloors*layout.upperFloorHeight;
  const appearance=compileBuildingAppearance({id:asset.sourceKey??`family-${asset.family}`,source:asset.basis,bands:[
    ...(layout.groundFloorHeight>0?[{id:'ground',from:layout.minHeightMeters,to:layout.baseTop,material:'facadeAtlas',zone:0,repeatWidth:layout.bayWidth,repeatHeight:layout.groundFloorHeight}]:[]),
    ...(layout.upperFloors>0?[{id:'upper',from:layout.baseTop,to:topMeters,material:'facadeAtlas',zone:1,repeatWidth:layout.bayWidth,repeatHeight:layout.upperFloorHeight}]:[])
  ]},{baseMeters:layout.minHeightMeters,topMeters});
  const ground=appearance.bands.find(b=>b.id==='ground'),upper=appearance.bands.find(b=>b.id==='upper');
  const positions=[],normals=[],uv=[],colors=[],tiles=[],roles=[],bayCounts=[];
  const emit=(vertices,normal,zone,edge,foundation=false,role=SURFACE.WALL)=>{
    for(let k=1;k<vertices.length-1;k++){
      const tri=[vertices[0],vertices[k],vertices[k+1]],a=new THREE.Vector3(...tri[1]).sub(new THREE.Vector3(...tri[0])),b=new THREE.Vector3(...tri[2]).sub(new THREE.Vector3(...tri[0]));
      if(a.cross(b).lengthSq()<1e-12)continue;
      for(const v of tri){
        positions.push(...v);normals.push(...normal);tiles.push(asset.profile.index*3+zone);roles.push(role);
        bayCounts.push(foundation||zone===2?-1:edge.bays.count);
        const shade=foundation?.7:role===SURFACE.ROOF?rules.roofShade:1;colors.push(shade,shade,shade);
        if(foundation)uv.push(((v[0]-edge.a[0])*edge.dx+(v[2]-edge.a[1])*edge.dz)/(edge.length*4),v[1]/2);
        else if(zone===2)uv.push(v[0]/4,v[2]/4);
        else uv.push(edge.bays.count?(wallRunAlong(edge,v[0],v[2])-edge.bays.start)/edge.bays.pitch:0,
          zone===0?(v[1]-ground.minHeight)/ground.repeatHeight:(v[1]-(upper?.minHeight??layout.baseTop))/(upper?.repeatHeight??layout.upperFloorHeight));
      }
    }
  };
  for(let i=0;i<p.count;i+=3){
    const tri=[0,1,2].map(k=>[p.getX(i+k),p.getY(i+k),p.getZ(i+k)]),normal=[n.getX(i),n.getY(i),n.getZ(i)];
    const role=geometry.attributes.surfaceRole?.getX(i)??(Math.abs(normal[1])>.5?SURFACE.ROOF:SURFACE.WALL);
    if(role===SURFACE.FOUNDATION){const {edge}=nearestEdge(edges,tri.reduce((s,v)=>s+v[0],0)/3,tri.reduce((s,v)=>s+v[2],0)/3);emit(tri,normal,2,edge,true,role);continue;}
    if(role!==SURFACE.WALL){emit(tri,normal,2,null,false,role);continue;}
    const x=tri.reduce((s,v)=>s+v[0],0)/3,z=tri.reduce((s,v)=>s+v[2],0)/3,{edge}=nearestEdge(edges,x,z);
    if(tri.every(v=>v[1]<=1e-8)&&tri.some(v=>v[1]<-1e-8)){emit(tri,normal,2,edge,true);continue;}
    if(ground){emit(clipAtHeight(tri,ground.maxHeight,true),normal,ground.zone,edge);emit(clipAtHeight(tri,ground.maxHeight,false),normal,upper?.zone??1,edge);}
    else emit(tri,normal,1,edge);
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setAttribute('facadeTile',new THREE.Float32BufferAttribute(tiles,1));geometry.clearGroups();
  geometry.setAttribute('surfaceRole',new THREE.Float32BufferAttribute(roles,1));
  geometry.setAttribute('facadeBays',new THREE.Float32BufferAttribute(bayCounts,1));
  return {...layout,appearanceVersion:appearance.version,appearanceBands:appearance.bands,wallLayoutVersion:2,wallLayouts:edges.map(e=>({a:e.a,b:e.b,length:e.length,role:e.role,ringIndex:e.ringIndex,
    runId:e.runId,runLength:e.runLength,runClosed:e.runClosed,runOffset:e.runOffset,runDirection:e.runDirection,hardStart:e.hardStart,hardEnd:e.hardEnd,...e.bays}))};
}
export const FACADE_NIGHT_GLOW_BY_TIME=Object.freeze({day:0.0,sunset:0.35,night:1.0});
export function resolveFacadeHeightBand(heightMeters){
  if(!Number.isFinite(heightMeters)||heightMeters<=0)return null;
  if(heightMeters<15)return 'low';
  if(heightMeters<40)return 'mid';
  return 'high';
}
export function useFacadeAtlas(material,{layers,palette,rows=FACADE_ATLAS.rows,emissiveMap=null,nightGlow=0.0}){
  const {columns,tileSize,padding,innerSize}=FACADE_ATLAS,cityAtlasRows={value:rows};
  const cityEmissiveMap={value:emissiveMap??null};
  const cityNightGlow={value:Number.isFinite(nightGlow)?Math.max(0,Math.min(1,nightGlow)):0.0};
  const hasEmissiveMap=Boolean(cityEmissiveMap.value);
  material.onBeforeCompile=shader=>{
    shader.uniforms??={};shader.uniforms.cityRoleLayers={value:layers};shader.uniforms.cityRolePalette=palette.uniform;shader.uniforms.cityAtlasRows=cityAtlasRows;
    shader.uniforms.cityEmissiveMap=cityEmissiveMap;shader.uniforms.cityNightGlow=cityNightGlow;
    const varyings='varying vec3 vCityWall; varying vec3 vCityGlass; varying vec3 vCityFrame; varying vec3 vCityRoof; varying float vCityPalette;\n';
    shader.vertexShader='attribute float facadeTile; attribute float facadeBays; attribute float facadePalette; attribute float surfaceRole; varying float vFacadeTile; varying float vFacadeBays; uniform sampler2D cityRolePalette;\n'+varyings+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
      vFacadeTile = facadeTile; vFacadeBays = facadeBays; vCityPalette = facadePalette;
      int cityZone = int(mod(floor(facadeTile + 0.5), 3.0));
      if (cityZone == 2 && surfaceRole != 1.0) cityZone = 3;
      int cityPaletteIndex = int(facadePalette + 0.5);
      int cityPaletteX = (cityPaletteIndex % ${BUILDING_PALETTE_STYLES_PER_ROW}) * 16 + cityZone * 4;
      int cityPaletteY = cityPaletteIndex / ${BUILDING_PALETTE_STYLES_PER_ROW};
      vCityWall = vec3(1.0); vCityGlass = vec3(1.0); vCityFrame = vec3(1.0); vCityRoof = vec3(1.0);
      if (cityPaletteIndex != 0) {
        vCityWall = texelFetch(cityRolePalette, ivec2(cityPaletteX, cityPaletteY), 0).rgb;
        vCityGlass = texelFetch(cityRolePalette, ivec2(cityPaletteX + 1, cityPaletteY), 0).rgb;
        vCityFrame = texelFetch(cityRolePalette, ivec2(cityPaletteX + 2, cityPaletteY), 0).rgb;
        vCityRoof = texelFetch(cityRolePalette, ivec2(cityPaletteX + 3, cityPaletteY), 0).rgb;
      }`);
    const emissiveHeader=hasEmissiveMap?'uniform sampler2D cityEmissiveMap; uniform float cityNightGlow;\n':'uniform float cityNightGlow;\n';
    shader.fragmentShader='varying float vFacadeTile; varying float vFacadeBays; uniform highp sampler2DArray cityRoleLayers; uniform float cityAtlasRows;\n'+emissiveHeader+varyings+shader.fragmentShader;
    const sample=layer=>`textureGrad(cityRoleLayers, vec3(cityFacadeUv, ${layer}.0), cityFacadeDx, cityFacadeDy)`;
    const roleSample=`(${sample(0)} * vec4(vCityWall, 1.0) + ${sample(1)} * vec4(vCityGlass, 1.0) + ${sample(2)} * vec4(vCityFrame, 1.0) + ${sample(3)} * vec4(vCityRoof, 1.0))`;
    const mapChunk=THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )','cityFacadeColour');
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec2 cityTile = vec2(mod(floor(vFacadeTile + 0.5), ${columns}.0), floor((vFacadeTile + 0.5) / ${columns}.0));
      vec2 cityRepeatUv = fract(vMapUv);
      if (vFacadeBays >= 0.0 && (vMapUv.x < 0.0 || vMapUv.x > vFacadeBays)) cityRepeatUv.x = 0.0;
      vec2 cityFacadeUv = (cityTile * ${tileSize}.0 + vec2(${padding}.0) + cityRepeatUv * ${innerSize}.0) / vec2(${columns*tileSize}.0, cityAtlasRows * ${tileSize}.0);
      vec2 cityFacadeDx = dFdx(vMapUv) * vec2(${innerSize/(columns*tileSize)},${innerSize}.0 / (cityAtlasRows * ${tileSize}.0));
      vec2 cityFacadeDy = dFdy(vMapUv) * vec2(${innerSize/(columns*tileSize)},${innerSize}.0 / (cityAtlasRows * ${tileSize}.0));
      vec4 cityFacadeColour;
      if (vCityPalette < 0.5) cityFacadeColour = textureGrad(map, cityFacadeUv, cityFacadeDx, cityFacadeDy);
      else cityFacadeColour = ${roleSample};
      ${mapChunk}`);
    if(hasEmissiveMap){
      shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      if (cityNightGlow > 0.0) {
        totalEmissiveRadiance += textureGrad(cityEmissiveMap, cityFacadeUv, cityFacadeDx, cityFacadeDy).rgb * cityNightGlow;
      }`);
    }
  };
  material.customProgramCacheKey=()=>`city-facade-atlas-${BUILDING_ASSETS.version}-wall-plan-2-material-roles-${BUILDING_MATERIAL_VERSION}-emissive-${hasEmissiveMap?1:0}`;
  material.userData.cityFacadeAtlas=true;material.userData.cityAtlasRows=cityAtlasRows;
  material.userData.cityNightGlow=cityNightGlow;material.userData.cityEmissiveMap=cityEmissiveMap;
  return material;
}
export function selectFacadeProfile(building,asset,facadeVariants,dimensions=null){
  const rawCandidates=facadeVariants?.[asset.family];
  if(!Array.isArray(rawCandidates)||rawCandidates.length===0)return asset.profile.index;
  const candidates=rawCandidates
    .map(entry=>typeof entry==='number'
      ?{profileIndex:entry,heightBand:null}
      :entry&&typeof entry==='object'&&Number.isInteger(entry.profileIndex)
        ?{profileIndex:entry.profileIndex,heightBand:typeof entry.heightBand==='string'?entry.heightBand:null}
        :null)
    .filter(Boolean);
  if(!candidates.length)return asset.profile.index;
  const rawHeight=dimensions?.heightMeters
    ??building?.heightMeters
    ??building?.height
    ??building?.sourceHeightMeters
    ??asset?.height
    ??positiveMetres(building?.tags?.height??building?.assetSource?.tags?.height);
  const height=typeof rawHeight==='number'?rawHeight:positiveMetres(rawHeight);
  const band=resolveFacadeHeightBand(height);
  let pool=candidates;
  if(band){
    const matched=candidates.filter(profile=>profile.heightBand===band||profile.heightBand==='any');
    if(matched.length>0)pool=matched;
  }
  if(pool.length===1)return pool[0].profileIndex;
  const key=String(asset.sourceKey??building?.id??buildingIdentity(building));let hash=2166136261;
  for(let i=0;i<key.length;i++)hash=Math.imul(hash^key.charCodeAt(i),16777619);
  return pool[(hash>>>0)%pool.length].profileIndex;
}
export function createBuildingKit({surfaces,rules=FACADE_RULES,catalog=BUILDING_ASSETS,createMaterial=createCityMaterial,materialDefaults,facadeVariants=null,facadeRows=FACADE_ATLAS.rows,facadeReferences=null,facadeEmissive}={}) {
  const palette=createBuildingMaterialPalette();
  if(facadeReferences)palette.recomputeReferences(facadeReferences);
  const emissiveMap=facadeEmissive!==undefined?facadeEmissive:(surfaces.getFacadeMeta?.()?.emissiveAtlas??null);
  const material=useFacadeAtlas(createMaterial(0xffffff,{map:surfaces.texture('buildingAtlas'),vertexColors:true}),{layers:surfaces.texture('buildingRoles'),palette,rows:facadeRows,emissiveMap});
  const cityAtlasRows=material.userData.cityAtlasRows,cityNightGlow=material.userData.cityNightGlow;
  material.userData.worldShared=true;
  const setNightGlow=intensity=>{
    if(!Number.isFinite(intensity))throw new RangeError('Facade night glow must be finite');
    cityNightGlow.value=Math.max(0,Math.min(1,intensity));
  };
  const setTime=mode=>{
    if(!Object.hasOwn(FACADE_NIGHT_GLOW_BY_TIME,mode))return;
    cityNightGlow.value=FACADE_NIGHT_GLOW_BY_TIME[mode];
  };
  return {
    create(building,geometry,y,entry,dimensions=resolveBuildingDimensions(building),{sampleGround,exteriorPlan=null}={}) {
      addBuildingFoundation(geometry,{building,entry,dimensions,baseElevation:y,sampleGround});
      const exteriorComposition=clipBuildingExterior(geometry,{plan:exteriorPlan,entry,baseElevation:y});
      const footprint=building.facadeFootprint??building.sourceFootprint??building,rings=[footprint.polygon,...(footprint.holes??[])].map(r=>r.map(([x,z])=>[x-entry.originX,z-entry.originZ]));
      const baseAsset=resolveBuildingAsset(building,catalog),profileIndex=selectFacadeProfile(building,baseAsset,facadeVariants,dimensions);
      const asset=profileIndex===baseAsset.profile.index?baseAsset:{...baseAsset,profile:{...baseAsset.profile,index:profileIndex}};
      const roof=geometry.userData.roofProfile,wallDimensions=roof?.status==='pitched'?{...dimensions,
        bodyHeightMeters:roof.eavesMeters-(dimensions.minHeightMeters??0),
        facadeBodyHeightMeters:roof.eavesMeters-(dimensions.facadeMinHeightMeters??dimensions.minHeightMeters??0)}:dimensions;
      const layout=asset.sourceType?applyAssetFacade(geometry,{rings,dimensions:wallDimensions,asset,rules}):applyFacadeUV(geometry,{rings,dimensions:wallDimensions,rules});
      if(!geometry.attributes.facadeTile){const tile=new Float32Array(geometry.attributes.position.count);for(let i=0;i<tile.length;i++)tile[i]=asset.profile.index*3+(Math.abs(geometry.attributes.normal.getY(i))>.5?2:1);geometry.setAttribute('facadeTile',new THREE.BufferAttribute(tile,1));}
      if(!geometry.attributes.facadeBays)geometry.setAttribute('facadeBays',new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(-1),1));
      const materialRoles=resolveBuildingMaterials(building,{defaults:materialDefaults}),paletteIndex=palette.register(materialRoles,asset.family,asset.profile.index);
      geometry.setAttribute('facadePalette',new THREE.Uint16BufferAttribute(new Uint16Array(geometry.attributes.position.count).fill(paletteIndex),1));
      const mesh=new THREE.Mesh(geometry,material);mesh.position.y=y;mesh.castShadow=mesh.receiveShadow=true;
      mesh.userData.building={id:buildingIdentity(building),chunkKey:entry.key??null,sourceKey:asset.sourceKey,family:asset.family,sourceType:asset.sourceType,
        heightMeters:dimensions.heightMeters,minHeightMeters:dimensions.minHeightMeters??0,bodyHeightMeters:dimensions.bodyHeightMeters??dimensions.heightMeters,
        heightDecision:dimensions.decision,sourceHeightMeters:dimensions.sourceHeightMeters,sourceLevels:dimensions.levels,
        ...(dimensions.heightEvidence?{heightEvidence:dimensions.heightEvidence}:{}),
        verticalWarnings:roof?.status==='pitched'?(dimensions.verticalWarnings??[]).filter(w=>w!=='non-flat-roof-needs-complete-geometry-source').concat(roof.issues):dimensions.verticalWarnings??[],roof,
        baseElevation:y,baseDatum:building.baseDatum??null,...(exteriorComposition?{exteriorComposition}:{}),
        canonicalFacade:Boolean(building.sourceFootprint),chunkCutWallTrianglesRemoved:geometry.userData.chunkCutWallTrianglesRemoved??0,
        foundationDropMetres:-(geometry.userData.foundationMinY??0),foundationTriangles:geometry.userData.foundationTriangles??0,
        foundationBasis:'render-terrain seam closure; authored plinth; source top height retained; not surveyed',
        ...layout,minHeightMeters:dimensions.minHeightMeters??0,geometryTopMeters:dimensions.geometryTopMeters??dimensions.heightMeters,
        facadeMinHeightMeters:layout.minHeightMeters,structure:building.structure??null,
        assetVersion:asset.version,facadeRuleVersion:rules.version,materialRoles:{...materialRoles,paletteIndex},
        verification:'shared-authored-facade; source roof shapes where supported; window layout and missing roof dimensions require place review'};
      entry.facadeEvidence??=[];entry.facadeEvidence.push(mesh.userData.building);
      return mesh;
    },
    evidence:()=>palette.evidence(),
    refreshReferences(refs){palette.recomputeReferences(refs);},
    setAtlasRows(rows){if(!Number.isFinite(rows)||rows<=0)throw new RangeError('Facade atlas rows must be positive');cityAtlasRows.value=rows;},
    setNightGlow,
    setTime,
    dispose(){material.dispose();palette.dispose();}
  };
}
