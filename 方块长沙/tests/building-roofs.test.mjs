import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {resolveBuildingRoof,roofHeightAt,partitionRoofTriangle,ROOF_RULES,BUILDING_SURFACE as S} from '../src/building-roofs.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {hitsBuilding,nearestFootSurface,mergeStaticMeshes} from '../src/world.mjs';
const entry={originX:0,originZ:0,key:'test'};
const record=(shape='gabled',tags={})=>({id:'test',height:12,polygon:[[0,0],[20,0],[20,10],[0,10],[0,0]],assetSource:{key:'way/1',tags:{building:'yes','roof:shape':shape,...tags}}});
const nearly=(a,b,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`);
const area=polygon=>Math.abs(polygon.reduce((s,p,i)=>{const q=polygon[(i+1)%polygon.length];return s+p[0]*q[1]-p[1]*q[0];},0))/2;
function mesh(b,d=resolveBuildingDimensions(b),origin=entry){const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),made=createBuildingGeometry(b,origin,d);assert.equal(made.rejection,null);return {m:kit.create(b,made.geometry,0,origin,d,{sampleGround:()=>-1}),dispose(){made.geometry.dispose();kit.dispose();surfaces.dispose();}};}
const actual=['-5_0','-5_2','2_4'].flatMap(key=>JSON.parse(readFileSync(`data/chunks/${key}.json`)).buildings.filter(b=>b.assetSource?.tags['roof:shape']).map(b=>({key,b})));
const heights=JSON.parse(readFileSync('data/building-height-evidence.json'));

test('all seven real source roofs retain their rotated footprint, source identity and adopted top height',()=>{
 assert.equal(actual.length,7);const shapes=new Set();
 for(const {key,b}of actual){const before=JSON.stringify(b),d=resolveBuildingDimensions(b,{},heights),r=resolveBuildingRoof(b,d),[ix,iz]=key.split('_').map(Number),made=mesh(b,d,{originX:ix*1024,originZ:iz*1024,key});
  assert.equal(r.status,'pitched');assert.equal(r.shape,b.assetSource.tags['roof:shape']);assert.equal(r.sourceKey,b.assetSource.key);shapes.add(r.shape);
  assert.match(r.heightBasis,/authored/);assert.equal(r.reviewRequired,true);assert.ok(r.frame.sourceCornerDeviationMeters<.03);
  const g=made.m.geometry;g.computeBoundingBox();nearly(g.boundingBox.max.y,d.heightMeters);assert.equal(made.m.userData.building.heightMeters,d.heightMeters);
  nearly(roofHeightAt(r,...r.frame.centre),d.heightMeters);assert.ok(g.attributes.surfaceRole.array.includes(S.ROOF));
  for(const a of Object.values(g.attributes))assert.equal(a.count,g.attributes.position.count);
  assert.equal(JSON.stringify(b),before);made.dispose();
 }assert.deepEqual([...shapes].sort(),['gabled','hipped','pyramidal']);
});

test('a common rise allocation changes different source instances while preserving both total heights',()=>{
 const changed={...ROOF_RULES,estimatedHeightFraction:.2};
 for(const {b}of actual.filter(({b})=>['926321424','926321426'].includes(b.id))){const d=resolveBuildingDimensions(b),a=resolveBuildingRoof(b,d),c=resolveBuildingRoof(b,d,changed);
  assert.ok(c.riseMeters<a.riseMeters);assert.ok(c.eavesMeters>a.eavesMeters);assert.equal(c.topMeters,a.topMeters);
 }
});

test('roof source dimensions are consumed inside total height and conflicting dimensions remain explicit',()=>{
 const b=record('gabled',{'roof:height':'3','building:levels':'3'}),d=resolveBuildingDimensions(b),r=resolveBuildingRoof(b,d);
 assert.equal(r.topMeters,12);assert.equal(r.eavesMeters,9);assert.equal(r.heightBasis,'source-roof-height');
 const angle=record('gabled',{'roof:angle':'45'}),a=resolveBuildingRoof(angle,resolveBuildingDimensions(angle));nearly(a.riseMeters,5);assert.equal(a.heightBasis,'source-roof-angle');
 const bad=record('hipped',{'roof:height':'19'}),f=resolveBuildingRoof(bad,resolveBuildingDimensions(bad));assert.equal(f.status,'deferred');assert.match(f.issues[0],/conflicts/);assert.equal(f.topMeters,12);
});

test('roof planes partition actual projected triangles without overlapping area or an axis-aligned footprint',()=>{
 const b={...record('hipped'),polygon:[[0,0],[16,12],[10,20],[-6,8],[0,0]]},r=resolveBuildingRoof(b,resolveBuildingDimensions(b));assert.equal(r.status,'pitched');
 let total=0;for(const triangle of [[b.polygon[0],b.polygon[1],b.polygon[2]],[b.polygon[0],b.polygon[2],b.polygon[3]]])for(const p of partitionRoofTriangle(triangle,r))total+=area(p);
 nearly(total,area(b.polygon));assert.ok(Math.abs(r.frame.u[1])>.3);
});

test('steep roofs and gable ends have explicit surface roles and never receive window atlas bands',()=>{
 const b={...record('gabled',{'roof:height':'20','building:levels':'3','roof:colour':'red'}),height:30},made=mesh(b),{position:p,normal:n,surfaceRole:role,facadeTile:t}=made.m.geometry.attributes;
 let steep=0,gables=0,walls=0;
 for(let i=0;i<p.count;i+=3){
  if(role.getX(i)===S.ROOF){assert.equal(Math.round(t.getX(i))%3,2);if(n.getY(i)<.5)steep++;}
  else if(role.getX(i)===S.GABLE){gables++;assert.equal(Math.round(t.getX(i))%3,2);}
  else if(role.getX(i)===S.WALL){walls++;assert.ok(Math.max(...[0,1,2].map(k=>p.getY(i+k)))<=10.00001);}
 }
 assert.ok(steep&&gables&&walls);nearly(made.m.userData.building.floorHeight,10/3);made.dispose();
});

test('render roof and body collision share the same height field including lower eaves and raised gaps',()=>{
 const b=record('gabled',{'roof:height':'3',min_height:'4'}),d=resolveBuildingDimensions(b),r=resolveBuildingRoof(b,d),collider={polygon:b.polygon,minY:4,maxY:12,roofProfile:r,baseElevation:0};
 assert.equal(hitsBuilding(collider,10,.1,10),false);assert.equal(hitsBuilding(collider,10,5,10),true);assert.equal(hitsBuilding(collider,10,5,0),false);
 const made=mesh(b,d);made.m.updateMatrixWorld(true);
 const ray=new THREE.Raycaster(new THREE.Vector3(10,40,2),new THREE.Vector3(0,-1,0));const hit=ray.intersectObject(made.m)[0];assert.ok(hit);nearly(hit.point.y,roofHeightAt(r,10,2));made.dispose();
});

function clipX(ring,x,less){const out=[];for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length],da=less?x-a[0]:a[0]-x,db=less?x-b[0]:b[0]-x;if(da>=0)out.push(a);if((da>=0)!==(db>=0)){const t=da/(da-db);out.push([x,a[1]+(b[1]-a[1])*t]);}}return out;}
test('a rotated roof crossing chunk 1024 keeps one ridge and has no internal wall or seam step',()=>{
 const polygon=[[1000,100],[1040,120],[1030,140],[990,120]],sourceFootprint={polygon},base={...record('gabled',{'roof:height':'3'}),sourceFootprint};
 const parts=[mesh({...base,polygon:clipX(polygon,1024,true)}),mesh({...base,polygon:clipX(polygon,1024,false)},undefined,{originX:1024,originZ:0,key:'right'})];
 for(const[j,made]of parts.entries()){
  const {position:p,surfaceRole:role}=made.m.geometry.attributes;
  for(let i=0;i<p.count;i+=3)if(role.getX(i)===S.WALL||role.getX(i)===S.GABLE)assert.ok(![0,1,2].every(k=>Math.abs(p.getX(i+k)+(j?1024:0)-1024)<1e-5));
  made.m.position.x=j?1024:0;made.m.updateMatrixWorld(true);
 }
 const ys=parts.map(({m},j)=>new THREE.Raycaster(new THREE.Vector3(1024+(j?.001:-.001),40,126),new THREE.Vector3(0,-1,0)).intersectObject(m)[0]?.point.y);
 assert.ok(ys.every(Number.isFinite));nearly(ys[0],ys[1],.001);parts.forEach(p=>p.dispose());
});

test('courtyard, complex footprint, unsupported shape, and lower derived bands keep their gaps and source review reason',()=>{
 const courtyard={...record('hipped'),holes:[[[5,3],[7,3],[7,6],[5,6],[5,3]]]},complex={...record('hipped'),polygon:[[0,0],[20,0],[20,10],[10,10],[10,6],[0,6],[0,0]]};
 for(const b of [courtyard,complex,record('onion')]){const r=resolveBuildingRoof(b,resolveBuildingDimensions(b));assert.equal(r.status,'deferred');assert.ok(r.issues.length);}
 const made=mesh(courtyard);made.m.updateMatrixWorld(true);const ray=new THREE.Raycaster(new THREE.Vector3(6,30,4),new THREE.Vector3(0,-1,0));assert.equal(ray.intersectObject(made.m).length,0);made.dispose();
 const lower={...record('gabled'),volumeBounds:{minHeight:0,maxHeight:5},facadeBounds:{minHeight:0,maxHeight:12}},r=resolveBuildingRoof(lower,resolveBuildingDimensions(lower));assert.equal(r.status,'deferred');assert.equal(r.topMeters,5);
});

test('static building batching keeps roof/wall surface channels and shared material aligned',()=>{
 const a=mesh(record('gabled')),b=mesh({...record('hipped'),id:'second'}),group=new THREE.Group();
 b.m.material=a.m.material;b.m.position.x=40;group.add(a.m,b.m);const count=a.m.geometry.attributes.position.count+b.m.geometry.attributes.position.count;
 mergeStaticMeshes(group,a.m.material);assert.equal(group.children.length,1);const g=group.children[0].geometry;
 const drawnCount=g.index?g.index.count:g.attributes.position.count,uniqueCount=g.attributes.position.count;
 assert.equal(drawnCount,count);assert.ok(uniqueCount<=count);assert.equal(g.attributes.surfaceRole.count,uniqueCount);assert.equal(g.attributes.facadeTile.count,uniqueCount);
 assert.ok(g.attributes.surfaceRole.array.includes(S.ROOF));assert.ok(g.attributes.surfaceRole.array.includes(S.WALL));assert.ok(g.attributes.surfaceRole.array.includes(S.GABLE));
 g.dispose();a.dispose();b.dispose();
});

test('foot contact chooses the standing floor beneath an overhead deck, and still detects a floating actor',()=>{
 const ground={point:{y:20}},deck={point:{y:22}};
 assert.equal(nearestFootSurface([deck,ground],20),ground);assert.equal(nearestFootSurface([ground,deck],22),deck);
 assert.equal(nearestFootSurface([],20),null);assert.equal(Math.abs(nearestFootSurface([ground],21).point.y-21),1);
});

test('legacy authored slabs with only bottom and thickness produce finite geometry at their actual elevation',()=>{
 const b={...record(),assetSource:{key:'way/1',tags:{building:'yes'}}};
 for(const d of [{minHeightMeters:30.04,bodyHeightMeters:.2},{heightMeters:60,minHeightMeters:30.04,bodyHeightMeters:.2}]){
  const {geometry}=createBuildingGeometry(b,entry,d);assert.ok([...geometry.attributes.position.array].every(Number.isFinite));geometry.computeBoundingBox();
  nearly(geometry.boundingBox.min.y,30.04);nearly(geometry.boundingBox.max.y,30.24);geometry.dispose();
 }
});
