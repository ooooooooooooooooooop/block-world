import {BufferGeometry,BufferAttribute} from 'three';

// A roof is a vertical graph slab, not a tall filled bounding box. Every top
// vertex has its own bottom at the same XZ. Mesh and physical clearance share it.
export function graphSlabGeometry(points,faces,{thickness=.18,bottom=null,repeatMetres=4,undersideRepeatMetres=repeatMetres,materialFaces=false}={}){
 if(!Array.isArray(points)||!Array.isArray(faces)||!(thickness>0&&repeatMetres>0&&undersideRepeatMetres>0)
   ||points.some(p=>Array.isArray(p)?p.some(v=>!Number.isFinite(v)):!Number.isFinite(p)))throw new RangeError('Invalid heritage slab');
 const bands=[{vertices:[],uv:[]},{vertices:[],uv:[]}],edges=new Map();
 const low=p=>bottom==null?p[1]-thickness:bottom;
 const add=(a,b,c,top=false)=>{const band=bands[materialFaces&&!top?1:0],repeat=top?repeatMetres:undersideRepeatMetres;for(const p of[a,b,c]){band.vertices.push(...p);band.uv.push(p[0]/repeat,p[2]/repeat);}};
 for(const face of faces){
  let [a,b,c]=face.map(i=>points[i]);if(!a||!b||!c)throw new RangeError('Invalid heritage face');
  const normalY=(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]);if(Math.abs(normalY)<1e-9)continue;
  let ids=[...face];if(normalY<0){[b,c]=[c,b];ids=[ids[0],ids[2],ids[1]];}
  if([a,b,c].some(p=>low(p)>p[1]+1e-7))throw new RangeError('Heritage slab bottom is above its cap');
  add(a,b,c,true);add([c[0],low(c),c[2]],[b[0],low(b),b[2]],[a[0],low(a),a[2]]);
  for(let j=0;j<3;j++){const p=ids[j],q=ids[(j+1)%3],key=p<q?`${p}:${q}`:`${q}:${p}`;if(edges.has(key))edges.delete(key);else edges.set(key,[p,q]);}
 }
 for(const [i,j]of edges.values()){const a=points[i],b=points[j],c=[b[0],low(b),b[2]],d=[a[0],low(a),a[2]];add(a,d,c);add(a,c,b);}
 const [top,underside]=bands,g=new BufferGeometry();
 const positions=new Float32Array(top.vertices.length+underside.vertices.length);
 const uv=new Float32Array(top.uv.length+underside.uv.length);
 positions.set(top.vertices);positions.set(underside.vertices,top.vertices.length);
 uv.set(top.uv);uv.set(underside.uv,top.uv.length);
 g.setAttribute('position',new BufferAttribute(positions,3));g.setAttribute('uv',new BufferAttribute(uv,2));
 if(materialFaces){
  const topCount=top.vertices.length/3,undersideCount=underside.vertices.length/3;
  if(topCount)g.addGroup(0,topCount,0);
  if(undersideCount)g.addGroup(topCount,undersideCount,1);
 }
 g.computeVertexNormals();return g;
}

// Rings run around the same four corners. Inner rings can terminate at an
// apex/ridge; coincident vertices are welded before triangulation, so no cracks
// or duplicate side walls are introduced at the pyramid tip.
export function curvedRoofGeometry(sections,{segments=4,cornerPower=6,thickness=.18,repeatMetres=4,undersideRepeatMetres=repeatMetres,materialFaces=false}={}){
 if(!Array.isArray(sections)||sections.length<2||!Number.isInteger(segments)||segments<1||!(Number.isFinite(cornerPower)&&cornerPower>=1)||sections.some(s=>![s.halfU,s.halfV,s.y,s.cornerLift??0].every(Number.isFinite)||s.halfU<0||s.halfV<0))throw new RangeError('Invalid heritage roof profile');
 const points=[],faces=[],weld=new Map(),rings=[];
 const point=p=>{const key=p.map(v=>v.toFixed(8)).join(',');if(!weld.has(key)){weld.set(key,points.length);points.push(p);}return weld.get(key);};
 for(const s of sections){const corners=[[-s.halfU,-s.halfV],[s.halfU,-s.halfV],[s.halfU,s.halfV],[-s.halfU,s.halfV]],ring=[];
  for(let side=0;side<4;side++)for(let k=0;k<segments;k++){const t=k/segments,a=corners[side],b=corners[(side+1)%4];ring.push(point([a[0]+(b[0]-a[0])*t,s.y+(s.cornerLift??0)*Math.pow(Math.abs(2*t-1),cornerPower),a[1]+(b[1]-a[1])*t]));}rings.push(ring);
 }
 for(let j=1;j<rings.length;j++)for(let i=0;i<rings[j].length;i++){const n=(i+1)%rings[j].length,a=rings[j-1][i],b=rings[j-1][n],c=rings[j][n],d=rings[j][i];faces.push([a,b,c],[a,c,d]);}
 return graphSlabGeometry(points,faces,{thickness,repeatMetres,undersideRepeatMetres,materialFaces});
}

// Main slope rise and eave-corner uplift are independent dimensions. Dense
// radial sections avoid a single long flat strip followed by a pyramid face.
export function roofProfileSections(roof,lowerY,topY,{radialSegments=6,curvePower=1.65}={}){
 if(!(Number.isInteger(radialSegments)&&radialSegments>=2&&Number.isFinite(curvePower)&&curvePower>=1&&topY>lowerY))throw new RangeError('Invalid sampled roof profile');
 const end=roof.gable?{halfU:roof.innerU,halfV:roof.halfV*.66,y:lowerY+(topY-lowerY)*.36}:{halfU:roof.innerU,halfV:roof.innerV,y:topY};
 const sections=Array.from({length:radialSegments+1},(_,i)=>{const t=i/radialSegments;return{halfU:roof.halfU+(end.halfU-roof.halfU)*t,halfV:roof.halfV+(end.halfV-roof.halfV)*t,y:lowerY+(end.y-lowerY)*t**curvePower,cornerLift:(roof.cornerLift??0)*(1-t)**3};});
 if(roof.gable)for(let i=1;i<=radialSegments;i++){const t=i/radialSegments;sections.push({halfU:roof.innerU,halfV:end.halfV*(1-t),y:end.y+(topY-.55-end.y)*t**curvePower,cornerLift:0});}
 return sections;
}

// Grid-clipped source polygons duplicate vertices per triangle. Weld them
// before adding underside/edge faces so internal grid lines are not walls.
export function roofSlabFromCap(cap,options={}){
 const p=cap.attributes.position,index=cap.index,points=[],faces=[],weld=new Map(),ids=[];
 for(let i=0;i<p.count;i++){
  const x=p.getX(i),y=p.getY(i),z=p.getZ(i),key=`${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`;
  let id=weld.get(key);
  if(id===undefined){id=points.length;weld.set(key,id);points.push([x,y,z]);}
  ids.push(id);
 }
 const count=index?.count??p.count;
 for(let i=0;i<count;i+=3)faces.push(index?[ids[index.getX(i)],ids[index.getX(i+1)],ids[index.getX(i+2)]]:[ids[i],ids[i+1],ids[i+2]]);
 return graphSlabGeometry(points,faces,options);
}

export function gablePanelGeometry({along,halfV,shoulderY,ridgeY,thickness=.16}){
 if(!(halfV>0&&ridgeY>shoulderY&&thickness>0))throw new RangeError('Invalid gable panel');
 const points=[];for(const x of[along-thickness/2,along+thickness/2])for(const [z,y]of[[-halfV,shoulderY],[0,ridgeY],[halfV,shoulderY]])points.push([x,y,z]);
 return graphSlabGeometry(points,[[0,3,4],[0,4,1],[1,4,5],[1,5,2]],{bottom:shoulderY,thickness});
}

// One physical ridge completes the sampled hip/gable cap in both consumers.
export function gableRidgeGeometry(halfU,topY){
 if(!(halfU>0&&Number.isFinite(topY)))throw new RangeError('Invalid gable ridge');
 const points=[];for(const [x,h]of[[-halfU-.2,topY],[-halfU+.3,topY-.5],[0,topY-.55],[halfU-.3,topY-.5],[halfU+.2,topY]])for(const z of[-.13,.13])points.push([x,h,z]);
 const faces=[];for(let i=0;i<4;i++)faces.push([i*2,i*2+1,i*2+3],[i*2,i*2+3,i*2+2]);return graphSlabGeometry(points,faces,{thickness:.16});
}
