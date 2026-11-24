import {BufferGeometry,Float32BufferAttribute,Vector3} from 'three';
import {createPlanarIndex} from './planar-index.mjs';
import {createSurfaceOpenings} from './surface-openings.mjs';

// A visible finish may be private (a glazed display pocket). Its visual claim
// is independent of walking permission and never creates physical support.
export function ownVisibleSurface(mesh,{id,priority=1,...metadata}){
 if(!mesh?.isMesh||typeof id!=='string'||!id||!Number.isFinite(priority))throw new TypeError('Invalid visible surface owner');
 mesh.userData.visibleSurfaceOwner={...metadata,id,priority};return mesh;
}
const area=poly=>{let sum=0;for(let i=1;i+1<poly.length;i++)sum+=Math.abs((poly[i][0]-poly[0][0])*(poly[i+1][2]-poly[0][2])-(poly[i][2]-poly[0][2])*(poly[i+1][0]-poly[0][0]))/2;return sum;};
const bounds=points=>({minX:Math.min(...points.map(p=>p[0])),maxX:Math.max(...points.map(p=>p[0])),minZ:Math.min(...points.map(p=>p[2])),maxZ:Math.max(...points.map(p=>p[2]))});
const components=['getX','getY','getZ','getW'];

// Resolve an immutable assembly before render batching, after physical indices
// have copied their source triangles. Neither anchors nor solids are displaced.
export function resolveVisibleSurfaces(root){
 const began=performance.now(),report={version:1,frame:'actual assembly world frame',claims:0,finishedOwners:0,structuralOwners:0,claimTriangles:0,changedMeshes:0,removedSquareMetres:0,receivers:[]};
 root.updateWorldMatrix(true,true);const ox=root.matrixWorld.elements[12],oz=root.matrixWorld.elements[14],meshes=[],references=new Map(),claims=[];
 root.traverse(mesh=>{if(!mesh.isMesh||mesh.isInstancedMesh)return;references.set(mesh.geometry,(references.get(mesh.geometry)??0)+1);const walk=mesh.userData.walkSurface,owner=mesh.userData.visibleSurfaceOwner??(walk&&!walk.footprintOnly?walk:null);if(owner||mesh.userData.buildingVolume)meshes.push({mesh,owner,priority:owner?.priority??100,key:owner?owner.id+':'+mesh.name:'structure:'+mesh.userData.buildingVolume+':'+mesh.name,order:meshes.length});});
 const triangles=({mesh})=>{
  const g=mesh.geometry,p=g.attributes.position,ix=g.index,total=ix?.count??p.count,out=[],sign=Math.sign(mesh.matrixWorld.determinant()),m=mesh.matrixWorld.elements;
  const start=g.drawRange.start,end=Math.min(total,start+g.drawRange.count);
  for(let at=start;at+2<end;at+=3){
   const ids=[0,1,2].map(k=>ix?ix.getX(at+k):at+k),points=ids.map(i=>new Vector3().fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld).sub(new Vector3(ox,0,oz))),normal=new Vector3().subVectors(points[1],points[0]).cross(new Vector3().subVectors(points[2],points[0])).multiplyScalar(sign);
   let tolerance=1e-7;if((p.array??p.data?.array)instanceof Float32Array)for(const i of ids){const error=[p.getX(i),p.getY(i),p.getZ(i)].reduce((s,v,k)=>s+2**(Math.floor(Math.log2(Math.max(1,Math.abs(v))))-23)*Math.abs(m[1+k*4]),0);tolerance=Math.max(tolerance,error*2);}
   const flat=normal.length()>1e-12&&normal.y/normal.length()>.999999&&Math.max(...points.map(p=>p.y))-Math.min(...points.map(p=>p.y))<=tolerance;
   out.push({at,ids,points:points.map(p=>p.toArray()),y:points.reduce((s,p)=>s+p.y/3,0),tolerance,flat});
  }return out;
 };
 for(const row of meshes){row.triangles=triangles(row);report.claims++;if(row.owner)report.finishedOwners++;else report.structuralOwners++;for(const t of row.triangles)if(t.flat){const id=String(claims.length);claims.push({...bounds(t.points),id,row,y:t.y,tolerance:t.tolerance,polygon:t.points.map(p=>[p[0],p[2]]),layers:['finish']});}}
 report.claimTriangles=claims.length;report.timings={collect:performance.now()-began};if(!claims.length)return{...report,elapsedMs:performance.now()-began};
 const index=createPlanarIndex(claims,c=>c,{cellSize:8}),cut=createSurfaceOpenings(claims).compileCut({layer:'finish'});
 report.timings.compile=performance.now()-began-report.timings.collect;
 for(const row of meshes){
  const {mesh}=row,g=mesh.geometry,attrs=Object.entries(g.attributes),values=attrs.map(()=>[]),groups=[],inverse=mesh.matrixWorld.clone().invert();let removed=0,changed=0;
  if(Object.keys(g.morphAttributes).length)throw new TypeError('Visible surface receiver cannot have morph targets');
  const emit=(vertices,materialIndex,world=false)=>{
   const start=values[0].length/attrs[0][1].itemSize;
   for(let i=1;i+1<vertices.length;i++)for(const v of[vertices[0],vertices[i],vertices[i+1]]){
    let offset=3;const p=world?new Vector3(v[0]+ox,v[1],v[2]+oz).applyMatrix4(inverse):null;
    attrs.forEach(([name,a],j)=>{if(name==='position'){values[j].push(...(p?[p.x,p.y,p.z]:v.slice(0,3)));}else{values[j].push(...v.slice(offset,offset+a.itemSize));offset+=a.itemSize;}});
   }
   const count=values[0].length/attrs[0][1].itemSize-start;if(g.groups.length&&count){const last=groups.at(-1);if(last&&last.materialIndex===materialIndex)last.count+=count;else groups.push({start,count,materialIndex});}
  };
  for(const t of row.triangles){
   const original=t.ids.map(i=>[g.attributes.position.getX(i),g.attributes.position.getY(i),g.attributes.position.getZ(i),...attrs.filter(([name])=>name!=='position').flatMap(([,a])=>Array.from({length:a.itemSize},(_,k)=>a[components[k]](i)))]),materialIndex=g.groups.find(s=>t.at>=s.start&&t.at<s.start+s.count)?.materialIndex??0;
   if(!t.flat){emit(original,materialIndex);continue;}
   const b=bounds(t.points),near=index.query(b.minX,b.minZ,b.maxX,b.maxZ).filter(c=>c.row!==row&&(c.row.priority<row.priority||c.row.priority===row.priority&&(c.row.key<row.key||c.row.key===row.key&&c.row.order<row.order))&&Math.abs(c.y-t.y)<=Math.max(c.tolerance,t.tolerance)).sort((a,b)=>a.row.priority-b.row.priority||(a.row.key<b.row.key?-1:a.row.key>b.row.key?1:0)||Number(a.id)-Number(b.id));
   if(!near.length){emit(original,materialIndex);continue;}
   const packed=t.points.map((p,i)=>[...p,...original[i].slice(3)]),pieces=cut.cutPolygon(packed,{ids:near.map(c=>c.id)}),delta=area(t.points)-pieces.reduce((s,p)=>s+area(p),0);
   if(delta<=1e-8){emit(original,materialIndex);continue;}
   removed+=delta;changed++;for(const p of pieces)emit(p,materialIndex,true);
  }
  if(!changed)continue;
  const next=new BufferGeometry();attrs.forEach(([name,a],i)=>next.setAttribute(name,new Float32BufferAttribute(values[i],a.itemSize)));for(const group of groups)next.addGroup(group.start,group.count,group.materialIndex);next.userData={...g.userData};next.name=g.name;next.computeBoundingBox();next.computeBoundingSphere();mesh.geometry=next;
  references.set(g,references.get(g)-1);if(references.get(g)===0)g.dispose();
  const evidence={name:mesh.name,id:row.owner?.id??mesh.userData.buildingVolume,kind:row.owner?'finish':'structure',changedTriangles:changed,removedSquareMetres:removed};mesh.userData.visibleSurfaceResolution=evidence;report.receivers.push(evidence);report.changedMeshes++;report.removedSquareMetres+=removed;
 }
 report.timings.resolve=performance.now()-began-report.timings.collect-report.timings.compile;return{...report,elapsedMs:performance.now()-began};
}
