import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as T from 'three';
import {walkSurface,walkSolid,createWalkSurfaceIndex,walkFootprintFits} from '../src/walk-spaces.mjs';
import {createWalkCorridor} from '../src/walk-corridors.mjs';
import {footprintClearance,boundarySegment} from '../src/space-boundaries.mjs';
import {roadStation,roadPedestrianLayout} from '../src/road-sections.mjs';
import {createPlanarIndex} from '../src/planar-index.mjs';
const near=(a,b,e=.011)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b}`);
function floor(polygon,y=0,holes=[]){
 const shape=new T.Shape(polygon.map(([x,z])=>new T.Vector2(x,-z)));
 shape.holes=holes.map(h=>new T.Path(h.map(([x,z])=>new T.Vector2(x,-z))));
 const mesh=walkSurface(new T.Mesh(new T.ShapeGeometry(shape).rotateX(-Math.PI/2)),{id:'fixture-floor'});mesh.position.y=y;return mesh;
}
function entry(mesh){const group=new T.Group();group.add(mesh);return{group,walkSurfaceIndex:createWalkSurfaceIndex(group)};}
function dispose(...entries){for(const e of entries){e.walkSurfaceIndex.dispose();e.group.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});}}
const path=(points,width=1.3)=>({id:'corridor-fixture',kind:'footway',authored:true,width,points:points.map(([x,z])=>({x,y:0,z}))});

test('body support uses the union of actual triangles across owner seams',()=>{
 const a=entry(floor([[-3,-3],[0,-3],[0,3],[-3,3]])),b=entry(floor([[0,-3],[3,-3],[3,3],[0,3]]));
 assert.equal(walkFootprintFits([a,b],0,0,0,.525),true);
 assert.equal(walkFootprintFits([a],0,0,0,.525),false);
 assert.equal(walkFootprintFits([b,a],0,0,0,.525),true);
 dispose(a,b);assert.equal(walkFootprintFits([a,b],0,0,0,.525),false);
});
test('an interior hole under a body is rejected even when its centre and perimeter have support',()=>{
 const e=entry(floor([[-3,-3],[3,-3],[3,3],[-3,3]],0,[[[.2,.2],[.3,.2],[.3,.3],[.2,.3]]]));
 assert.equal(walkFootprintFits([e],0,0,0,.525),false);
 assert.equal(walkFootprintFits([e],-1,-1,0,.525),true);dispose(e);
});
test('stacked floors retain the correct level and finite body clearance at an edge',()=>{
 const a=entry(floor([[-3,-3],[3,-3],[3,3],[-3,3]],0)),b=entry(floor([[-3,-3],[3,-3],[3,3],[-3,3]],4));
 assert.equal(walkFootprintFits([a,b],0,0,2,.525),false);
 assert.equal(walkFootprintFits([a,b],0,0,4,.525),true);
 assert.equal(walkFootprintFits([a,b],2.49,0,4,.525),false);dispose(a,b);
});
test('transformed and mirrored finished floors share world-metre footprint checks',()=>{
 for(const mirror of[1,-1]){const m=floor([[-2,-2],[2,-2],[2,2],[-2,2]],3),g=new T.Group();g.position.set(1024,0,-2048);g.rotation.y=.63;g.scale.x=mirror;g.add(m);const e={group:g,walkSurfaceIndex:createWalkSurfaceIndex(g)},p=new T.Vector3(.4,3,.6).applyMatrix4(g.matrixWorld);
  assert.equal(walkFootprintFits([e],p.x,p.z,p.y,.525),true);dispose(e);}
});
test('signed boundary clearance uses exact circle, AABB and oriented wall footprints',()=>{
 near(footprintClearance({x:0,z:0,radius:1},3,0),2);near(footprintClearance({x:0,z:0,halfX:1,halfZ:2},2,3),Math.SQRT2);
 const a={x:-2,z:-2,minY:0,maxY:3},b={x:2,z:2,minY:0,maxY:3},wall=boundarySegment(a,b,.4);
 near(footprintClearance(wall,-Math.SQRT1_2,Math.SQRT1_2),.8,1e-6);assert.ok(footprintClearance(wall,0,0)<0);
});
test('actual net width replaces an intent width without rewriting its source claim',()=>{
 const source=path([[0,0],[10,0]]),corridor=createWalkCorridor(source,{fits:p=>Math.abs(p.z)<=1.475});
 const at=corridor.at(5);near(at.minLane,-1.475);near(at.maxLane,1.475);assert.equal(source.width,1.3);
 assert.ok(at.maxLane-at.minLane>1.05);near(corridor.layout(5,0).laneOffset,-.75);
});
test('a genuinely narrow corridor stays single file rather than inventing passing room',()=>{
 const c=createWalkCorridor(path([[0,0],[10,0]]),{fits:p=>Math.abs(p.z)<=.125});const p=c.at(4);
 assert.ok(p.maxLane-p.minLane<1.05);assert.equal(c.allows(4,.5),false);
});
test('asymmetric free intervals do not span a post or fill a missing centre',()=>{
 const c=createWalkCorridor(path([[0,0],[10,0]]),{fits:p=>p.z>=-1.6&&p.z<=1.1&&Math.abs(p.z)>.35});
 const a=c.at(4,-1),b=c.at(4,1);assert.equal(a.intervals.length,2);assert.ok(a.maxLane<0&&b.minLane>0);assert.equal(c.allows(4,0),false);
});
test('rotated and mirrored elbows have continuous station frames and fitted body footprints',()=>{
 for(const mirror of[1,-1])for(const angle of[0,.73]){
  const transform=([x,z])=>[1200+mirror*x*Math.cos(angle)-z*Math.sin(angle),-2050+mirror*x*Math.sin(angle)+z*Math.cos(angle)],source=path([[0,0],[8,0],[8,6]].map(transform));
  const polygon=[[0,-2],[10,-2],[10,6],[6,6],[6,2],[0,2]].map(transform),e=entry(floor(polygon));
  const c=createWalkCorridor(source,{fits:p=>walkFootprintFits([e],p.x,p.z,p.y,.525)}),a=c.station(7.999),b=c.station(8.001),lane=.75;
  assert.ok(Math.hypot(a.x+a.nx*lane-b.x-b.nx*lane,a.z+a.nz*lane-b.z-b.nz*lane)<.003);
  assert.equal(c.allows(8,.75),true);assert.equal(c.allows(8,-.75),true);dispose(e);
 }
});
test('interpolated station checks reject an unsampled small obstacle',()=>{
 const c=createWalkCorridor(path([[0,0],[5,0]]),{fits:p=>!(p.x>2.1&&p.x<2.3&&Math.abs(p.z)<.2)});
 assert.equal(c.at(2.2).usable,true);assert.equal(c.allows(2.2,0),false);assert.equal(c.allows(2.2,.75),true);
});
test('a taper follows continuous sides instead of intersecting slices into an artificial blockage',()=>{
 const c=createWalkCorridor(path([[0,0],[5,0]]),{fits:p=>{const t=Math.max(0,Math.min(.5,p.x-4));return p.z>=-.3-.6*t&&p.z<=.2-t;}}),at=c.at(4.4,-.5);
 assert.ok(at.minLane<-.52&&at.maxLane>-.22);assert.equal(c.allows(4.4,-.5),true);
});
test('changing interval topology and disjoint narrow slices are measured at the actual station',()=>{
 const c=createWalkCorridor(path([[0,0],[5,0]]),{fits:p=>Math.abs(p.z-(p.x-2))<.09});
 const at=c.at(2.25);assert.ok(at.minLane>.15&&at.maxLane<.35);assert.equal(c.allows(2.25,.25),true);
 assert.ok(c.evidence().refinements.length>0);
});
test('queued widths share nearby probes and cannot authorize a blocked exact endpoint',()=>{
 const source=path([[0,0],[5,0]]),tasks=[];
 let calls=0;
 const fits=p=>{calls++;return Math.abs(p.z-(p.x-2))<.09&&!(p.x>2.23&&p.x<2.25);};
 const corridor=createWalkCorridor(source,{fits}),enqueue=task=>tasks.push(task);
 const finish=()=>{
  while(tasks.length){
   const before=calls;
   if(tasks[0]())tasks.shift();
   assert.ok(calls-before<=1);
  }
 };
 const request=d=>corridor.at(d,.235,enqueue);
 assert.equal(request(2.235).usable,false);
 assert.equal(calls,0);
 finish();
 assert.equal(request(2.235).usable,false);
 assert.equal(request(2.26).usable,false);
 assert.equal(tasks.length,1);
 finish();
 const blocked=request(2.235),clear=request(2.26);
 assert.deepEqual(blocked.intervals,clear.intervals);
 assert.equal(corridor.evidence().refinements.length,1);
 assert.equal(corridor.fitsNpcEndpoint(clear,.235),true);
 assert.equal(corridor.fitsNpcEndpoint(blocked,.235),false);
});
test('prepared slices preserve every coarse and binary probe in both route directions',()=>{
 for(const points of [[[0,0],[5,0]],[[5,0],[0,0]]]){
  const source=path(points),plain=[],scoped=[],boxes=[];
  const fit=p=>Math.abs(p.z-(p.x-2))<.09;
  const before=createWalkCorridor(source,{fits:p=>{plain.push(p);return fit(p);}});
  let endpointAllowed=true;
  const after=createWalkCorridor(source,{fits:p=>endpointAllowed&&fit(p),prepareFits:(p,limit)=>{
   boxes.push(p);
   return q=>{
    assert.ok(Math.abs(q.x-p.x)<=Math.abs(p.nx*limit)+1e-12);
    assert.ok(Math.abs(q.z-p.z)<=Math.abs(p.nz*limit)+1e-12);
    scoped.push(q);
    return fit(q);
   };
  }});
  for(const distance of [2,2.25,2.5,2.75,3])assert.deepEqual(after.at(distance),before.at(distance));
  assert.ok(after.evidence().refinements.length>0);
  assert.deepEqual(scoped,plain);
  assert.equal(boxes.length,after.evidence().rows.length+after.evidence().refinements.length);
  const p=after.at(2.25),lane=(p.minLane+p.maxLane)/2;
  assert.equal(after.allows(2.25,lane),true);
  endpointAllowed=false;
  assert.equal(after.allows(2.25,lane),false);
 }
});
test('prepared planar candidates keep exact cell-edge membership and traversal order',()=>{
 const items=[
  {minX:1,minZ:0,maxX:3,maxZ:2},
  {minX:-1,minZ:-1,maxX:2,maxZ:2},
  {minX:-2,minZ:-1,maxX:-.5,maxZ:0},
  {minX:0,minZ:0,maxX:1,maxZ:1}
 ];
 const index=createPlanarIndex(items,item=>item,{cellSize:1}),scoped=index.within(-2,-2,4,4);
 const probes=[-1,-.5,-1e-8,0,1-1e-8,1,1+1e-8,2,3];
 for(const x of probes)for(const z of probes)for(const r of [0,.31,.73]){
  assert.deepEqual(scoped.query(x-r,z-r,x+r,z+r),index.query(x-r,z-r,x+r,z+r));
 }
});
test('occupancy-only boxes use their actual transformed body without inventing a standing top',()=>{
 const g=new T.Group();g.position.set(1024,3,-2048);g.rotation.y=.63;const mesh=walkSolid(new T.Mesh(new T.BoxGeometry(.25,3.2,.25)),{id:'under-deck-post',kind:'gallery-support'});mesh.position.y=1.6;g.add(mesh);
 const index=createWalkSurfaceIndex(g),b=index.obstacles[0];near(b.minY,3);near(b.maxY,6.2);near(b.halfAlong,.125);near(b.halfAcross,.125);assert.equal(b.kind,'gallery-support');assert.equal(index.evidence().surfaces,0);assert.deepEqual(index.candidates(1024,-2048),[]);index.dispose();g.traverse(o=>o.geometry?.dispose());
});
test('lazy profiles cache rows but new geometry ownership creates fresh intervals',()=>{
 let calls=0;const source=path([[0,0],[5,0]]),c=createWalkCorridor(source,{fits:p=>{calls++;return Math.abs(p.z)<1;}});
 c.at(2.1);const n=calls;c.at(2.2);assert.equal(calls,n);assert.equal(c.evidence().rows.length,2);
 const revised=createWalkCorridor(source,{fits:p=>Math.abs(p.z)<.2});assert.ok(revised.at(2).maxLane<c.at(2).maxLane);
});
test('a source-only segment keeps its declared band and invalid routes fail explicitly',()=>{
 const p=path([[0,0],[5,0]]),c=createWalkCorridor(p,{hasModel:()=>false,fits:()=>{throw Error('no authored floor');}}),band=roadPedestrianLayout(p);
 const a=c.at(2);assert.equal(a.minLane,band.minLane);assert.equal(a.maxLane,band.maxLane);assert.equal(c.allows(2,.1),true);
 assert.equal(createWalkCorridor(path([[0,0],[5,0]],.8),{hasModel:()=>false,fits:()=>true}).at(2).usable,false);
 near(c.station(2).x,roadStation(p.points,c.frames,2).x);assert.throws(()=>createWalkCorridor(path([[0,0],[0,0]]),{fits:()=>true}));
});


test('real Float32 gallery triangles keep their shared support seam after owner transforms',()=>{
 const f=JSON.parse(readFileSync(new URL('./fixtures/wuyi-floor-seam-r75.json',import.meta.url)));
 for(const mirror of[1,-1])for(const angle of[0,.63]){
  const positions=f.triangles.flat(2).map((v,i)=>i%3===0?v-f.originX:i%3===2?v-f.originZ:v),geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  const mesh=walkSurface(new T.Mesh(geometry),{id:'actual-gallery-seam'}),group=new T.Group();group.position.set(f.originX,0,f.originZ);group.rotation.y=angle;group.scale.x=mirror;group.add(mesh);const e={group,walkSurfaceIndex:createWalkSurfaceIndex(group)},point=new T.Vector3(f.point.x-f.originX,f.point.y,f.point.z-f.originZ).applyMatrix4(group.matrixWorld);
  assert.equal(walkFootprintFits([e],point.x,point.z,point.y,.525),true,`mirror ${mirror}, angle ${angle}`);dispose(e);
 }
});

test('quantized support contact keeps millimetre holes, open seams and true ledges blocked',()=>{
 const base=252,e=entry(floor([[base-2,-2],[base+2,-2],[base+2,2],[base-2,2]],0,[[[base+.2,.2],[base+.201,.2],[base+.201,.201],[base+.2,.201]]]));
 assert.equal(walkFootprintFits([e],base,0,0,.525),false,'a real 1mm interior hole remains unsupported');dispose(e);
 const a=entry(floor([[base-2,-2],[base+.2,-2],[base+.2,2],[base-2,2]])),b=entry(floor([[base+.201,-2],[base+2,-2],[base+2,2],[base+.201,2]]));
 assert.equal(walkFootprintFits([a,b],base,0,0,.525),false,'a real 1mm seam remains open');dispose(a,b);
 const c=entry(floor([[base-1,-2],[base+1,-2],[base+1,2],[base-1,2]]));assert.equal(walkFootprintFits([c],base+.49,0,0,.525),false,'a physical ledge is retained');assert.equal(walkFootprintFits([c],base+.47,0,0,.525),true);dispose(c);
});
