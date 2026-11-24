import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createSurfaceOpenings,regionShape} from '../src/surface-openings.mjs';
import {boundarySegment,boundarySpanAt,createPassageLayout} from '../src/space-boundaries.mjs';
import {hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {decorateWuyiEntrances} from '../src/wuyi-entrances.mjs';
import {COURT_PORTALS} from '../src/wuyi-place.mjs';
const near=(a,b,eps=1e-7)=>assert.ok(Math.abs(a-b)<eps,`${a} != ${b}`);
const area=mesh=>{let result=0;for(let i=0;i<mesh.indices.length;i+=3){const p=mesh.indices.slice(i,i+3).map(j=>mesh.positions.slice(j*3,j*3+3));result+=Math.abs((p[1][0]-p[0][0])*(p[2][2]-p[0][2])-(p[1][2]-p[0][2])*(p[2][0]-p[0][0]))/2;}return result;};
const square=[0,0,0,10,0,0,10,0,10,0,0,10],triangles=[0,2,1,0,3,2];

test('arbitrary concave openings and islands share clipping, containment and explicit layers in translated frames',()=>{
 const concave=[[1,1],[8,1],[8,3],[3,3],[3,8],[1,8]],island=[[1.5,1.5],[2.5,1.5],[2.5,2.5],[1.5,2.5]];
 for(const reverse of[false,true])for(const shift of[0,14000]){
  const move=r=>(reverse?[...r].reverse():r).map(([x,z])=>[x+shift,z-shift]);
  const openings=createSurfaceOpenings([{id:'other-city-court',layers:['street'],polygon:move(concave),holes:[move(island)],source:'fixture-plan'}]);
  const positions=square.map((v,i)=>i%3===1?7+square[i-1]*.2+square[i+1]*.3:v),cut=openings.cut(positions,triangles,{originX:shift,originZ:-shift,layer:'street'});
  near(area(cut),100-(24-1));for(let i=0;i<cut.positions.length;i+=3)near(cut.positions[i+1],7+cut.positions[i]*.2+cut.positions[i+2]*.3);
  assert.equal(openings.at(shift+7,-shift+2,'street').id,'other-city-court');assert.equal(openings.at(shift+7,-shift+7,'street'),null);assert.equal(openings.at(shift+2,-shift+2,'street'),null);
  assert.equal(openings.at(shift+7,-shift+2,'upper'),null);near(area(openings.cut(positions,triangles,{originX:shift,originZ:-shift,layer:'upper'})),100);
  assert.equal(openings.overlaps({minX:shift+1,maxX:shift+2,minZ:-shift+1,maxZ:-shift+2},'street'),true);
 }
});
test('overlapping convex openings subtract a union once and reject invalid identity, rings and triangle indices',()=>{
 const record={id:'a',layers:['ground'],polygon:[[1,1],[5,1],[5,5],[1,5]]},b={...record,id:'b',polygon:[[3,1],[7,1],[7,5],[3,5]]},o=createSurfaceOpenings([record,b]);near(area(o.cut(square,triangles)),76);
 assert.throws(()=>createSurfaceOpenings([record,record]),/unique/);assert.throws(()=>createSurfaceOpenings([{...record,layers:[]}]),/layers/);assert.throws(()=>createSurfaceOpenings([{...record,polygon:[[0,0],[0,1],[0,2]]}]),/area/);assert.throws(()=>o.cut(square,[0,1,-1]),/index/);
});
test('one region frame retains holes in actual upward floor geometry',()=>{
 const shape=regionShape({polygon:[[100,200],[110,200],[110,210],[100,210]],holes:[[[104,204],[106,204],[106,206],[104,206]]]},{originX:100,originZ:200}),g=new T.ShapeGeometry(shape);g.rotateX(-Math.PI/2);const mesh=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide})),ray=new T.Raycaster();mesh.updateMatrixWorld();
 ray.set(new T.Vector3(5,1,5),new T.Vector3(0,-1,0));assert.equal(ray.intersectObject(mesh).length,0);ray.set(new T.Vector3(2,1,2),new T.Vector3(0,-1,0));assert.ok(ray.intersectObject(mesh).length);g.dispose();mesh.material.dispose();
});
test('oriented walls keep real thickness without the phantom corners of their broad-phase boxes',()=>{
 const wall=boundarySegment({x:0,z:0,minY:0,maxY:4},{x:10,z:10,minY:0,maxY:4},.2),entry={furniture:[wall]};entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
 assert.equal(hitsFurniture(entry,2,8,0),false);assert.equal(hitsFurniture(entry,5,5,0),true);assert.equal(segmentHitsFurniture(entry,{x:4,z:6,y:0},{x:6,z:4,y:0}),true);assert.equal(segmentHitsFurniture(entry,{x:1,z:8,y:0},{x:2,z:9,y:0}),false);
 assert.throws(()=>boundarySegment({x:0,z:0,minY:0,maxY:1},{x:0,z:0,minY:0,maxY:1},.1),/boundary/);
});
test('sloped rail occupancy follows endpoint heights for point, native sweep and indexed candidate queries',()=>{
 for(const reverse of[false,true]){
  let a={x:0,z:0,minY:0,maxY:1.1},b={x:10,z:10,minY:6,maxY:7.1};if(reverse)[a,b]=[b,a];
  const rail=boundarySegment(a,b,.2,{kind:'rail'}),entry={furniture:[rail]};entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
  near(boundarySpanAt(rail,8,8).minY,4.8);assert.equal(hitsFurniture(entry,8,8,0),false);assert.equal(hitsFurniture(entry,8,8,4.8),true);assert.equal(hitsFurniture(entry,2,2,4.8),false);
  for(const floorAt of[null,()=>0])assert.equal(segmentHitsFurniture(entry,{x:7.8,z:8.2,y:0},{x:8.2,z:7.8,y:0},floorAt),false);
  for(const floorAt of[null,()=>4.8])assert.equal(segmentHitsFurniture(entry,{x:7.8,z:8.2,y:4.8},{x:8.2,z:7.8,y:4.8},floorAt),true);
  assert.equal(segmentHitsFurniture(entry,{x:0,z:0,y:5},{x:10,z:10,y:0}),true,'intersection lies between vertically clear endpoints');
 }
});
test('a finished-floor or clear-height change reaches passage ceiling and every wall while preserving the open edge',()=>{
 for(const floorY of[0,62.58])for(const clearHeight of[3.05,4.2]){
  const p=createPassageLayout({id:'passage',floorY,clearHeight,polygon:[[0,0],[10,0],[10,4],[0,4]],openEdges:[1],source:'estimated-plan'});near(p.ceilingY,floorY+clearHeight);assert.equal(p.walls.length,3);
  const entry={furniture:p.walls.map(w=>w.collision)};assert.equal(segmentHitsFurniture(entry,{x:9,z:2,y:floorY},{x:11,z:2,y:floorY}),false);assert.equal(segmentHitsFurniture(entry,{x:1,z:2,y:floorY},{x:-1,z:2,y:floorY}),true);
  for(const w of p.walls){near(w.collision.minY,floorY);near(w.collision.maxY,p.ceilingY);assert.equal(w.collision.source,'estimated-plan');}
 }
});
test('adjacent closed wall and rail segments have no point or sweep leak at their shared endpoints',()=>{
 for(const angle of[0,Math.PI/4,.017334])for(const base of[0,62.5]){
  const p=t=>({x:3000+Math.cos(angle)*t,z:-2000+Math.sin(angle)*t,minY:base+t*.2,maxY:base+t*.2+1.1}),entry={furniture:[boundarySegment(p(0),p(1),.2),boundarySegment(p(1),p(2),.2)]},at=p(1),normal={x:-Math.sin(angle),z:Math.cos(angle)};entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
  assert.equal(hitsFurniture(entry,at.x,at.z,at.minY),true);assert.equal(segmentHitsFurniture(entry,{x:at.x-normal.x,z:at.z-normal.z,y:at.minY},{x:at.x+normal.x,z:at.z+normal.z,y:at.minY}),true);assert.equal(segmentHitsFurniture(entry,{x:at.x-normal.x,z:at.z-normal.z},{x:at.x+normal.x,z:at.z+normal.z},()=>at.minY),true);
  const rail=entry.furniture[0];near(boundarySpanAt(rail,p(1).x,p(1).z).minY,p(1).minY);assert.equal(hitsFurniture(entry,at.x,at.z,base-3),false);
 }
});
test('the actual 6C ceiling, enclosing walls, court opening and pedestrian floor consume the same finished layout',()=>{
 const g=new T.Group(),entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]},material=new T.MeshBasicMaterial(),m=new Proxy({},{get:()=>material});decorateWuyiEntrances(g,entry,()=>62.5,m,null);
 const portal=COURT_PORTALS.find(p=>p.id==='6C'),p=entry.undergroundEvidence.passages.find(p=>p.id==='wuyi-portal-6C');near(p.ceilingY-p.floorY,portal.clearHeight);const d=entry.undergroundEvidence.passages.find(p=>p.id==='wuyi-portal-6D');assert.ok(d);near(d.floorY,p.floorY);near(d.clearHeight,2.85);
 const ceiling=g.getObjectByName('wuyi-portal-6C:ceiling');near(ceiling.position.y,p.ceilingY);for(const id of p.wallIds){const b=entry.furniture.find(b=>b.id===id);near(b.minY,p.floorY);near(b.maxY,p.ceilingY);}
 const cut=entry.furniture.filter(b=>b.id?.startsWith('court-wall:west:')&&Math.abs(b.z-portal.joinZ)<portal.width/2);assert.ok(cut.length);for(const b of cut)near(b.minY,p.ceilingY);
 for(const point of entry.pedestrianPaths.find(p=>p.id==='wuyi-6C-reconstructed-foyer').points)near(point.y,p.floorY);
 g.traverse(o=>o.geometry?.dispose());material.dispose();
});
