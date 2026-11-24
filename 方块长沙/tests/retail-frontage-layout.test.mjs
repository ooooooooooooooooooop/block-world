import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {WUYI} from '../src/wuyi-data.mjs';
import {APPLE_RETAIL} from '../src/wuyi-place.mjs';
import {IFS_STREET_RETAIL} from '../src/wuyi-retail.mjs';
import {retailEdgeAt,retailEdgeForSpan,recessRetailFrontages,composeRetailShell,retailFrame,retailPoint,createRetailFrontage} from '../src/retail-frontage.mjs';
import {hitsBuilding,hitsFurniture} from '../src/world.mjs';
const ring=WUYI.features['527545435'].polygon;
const area=p=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-a[1]*b[0];},0))/2;
const near=(a,b,t=1e-5)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
function requests(polygon=ring){const apple=retailEdgeAt(polygon,APPLE_RETAIL.anchor,24,APPLE_RETAIL.outward);return[{edge:apple,record:{...APPLE_RETAIL,from:apple.from,to:apple.to}},...IFS_STREET_RETAIL.map(record=>{const edge=retailEdgeForSpan(polygon,record.sourceSpan);return{edge,record:{...record,from:edge.from,to:edge.to}};})];}

test('four unequal adjacent source units and the west Apple cut compose once without crossing order or mutating the source',()=>{
 const before=JSON.stringify(ring),made=recessRetailFrontages(ring,requests());
 near(area(ring)-area(made.polygon),made.frontages.reduce((s,f)=>s+f.width*f.record.depth,0),.001);
 assert.equal(made.frontages.length,5);assert.equal(JSON.stringify(ring),before);
 const reversed=recessRetailFrontages([...ring].reverse(),requests([...ring].reverse()));
 for(const f of made.frontages){const a=retailFrame(f,62.5),b=retailFrame(reversed.frontages.find(g=>g.record.id===f.record.id),62.5);near(a.x,b.x);near(a.z,b.z);near(a.nx,b.nx);near(a.nz,b.nz);near(a.width,b.width);}
 assert.ok(new Set(made.frontages.map(f=>Math.round(f.width*10))).size>=4);
});

test('each independent storefront closes at its own top and the full source body returns above all openings',()=>{
 const shell=composeRetailShell(ring,requests(),{baseElevation:62.5,ceilingHeight:37.2,floorAt:()=>62.5});
 for(const f of shell.frontages){const frame=retailFrame(f,f.floorElevation),p=retailPoint(frame,-2,frame.doorOffset);
  const solid=y=>shell.volumes.some(v=>hitsBuilding({polygon:v.polygon,minY:62.5+v.minHeight,maxY:62.5+v.maxHeight},p.x,p.z,y));
  assert.equal(solid(frame.walkingElevation),false);assert.equal(solid(62.5+f.height+.01),true);
 }
 const last=shell.volumes.at(-1);near(last.maxHeight,37.2);near(area(last.polygon),area(ring),.001);
});

test('overlap, touching units, stale source spans and out-of-shell elevations fail explicitly',()=>{
 const req=requests(),one=req[1];
 assert.throws(()=>recessRetailFrontages(ring,[one,one]),/Overlapping/);
 assert.throws(()=>recessRetailFrontages(ring,[one,{edge:one.edge,record:{...one.record,from:one.record.to,to:one.record.to+(1-one.record.to)/2}}]),/touching/);
 assert.throws(()=>retailEdgeForSpan(ring,{...one.record.sourceSpan,a:[0,0]}),/source footprint/);
 assert.throws(()=>composeRetailShell(ring,req,{baseElevation:62.5,ceilingHeight:10,floorAt:()=>62.5}),/ceiling/);
 assert.throws(()=>composeRetailShell(ring,req,{baseElevation:62.5,ceilingHeight:37.2,floorAt:()=>NaN}),/ceiling/);
});

test('shared recipes leave offset doors and foyer paths clear, while actual glazing, screens and transoms block',()=>{
 const material=new THREE.MeshLambertMaterial(),materials=Object.fromEntries(['pavement','glow','cream','clearGlass','dark','trim','orange','wood','aqua','red','retailMarble'].map(k=>[k,material]));
 const box=(g,m,x,y,z,w,h,d)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);o.position.set(x,y+h/2,z);g.add(o);return o;};
 const shell=composeRetailShell(ring,requests().slice(1),{baseElevation:62.5,ceilingHeight:37.2,floorAt:()=>62.5});
 for(const retail of shell.frontages){const entry={originX:-3072,originZ:0},made=createRetailFrontage({retail,entry,baseElevation:62.5,materials,box,beam:()=>{},sign:()=>{}}),f=made.frame;
  for(let a=2;a>=-3;a-=.25){const p=retailPoint(f,a,f.doorOffset);assert.equal(hitsFurniture(entry,p.x,p.z,62.6),false,`${f.id} blocks its offset entry`);}
  const glass=retailPoint(f,.065,f.width*.37);assert.equal(hitsFurniture(entry,glass.x,glass.z,62.6),true);
  const doorTop=retailPoint(f,.065,f.doorOffset);assert.equal(hitsFurniture(entry,doorTop.x,doorTop.z,64.5),true);
  const path=entry.pedestrianPaths[0];near((path.points[0].x-f.x)*f.tx+(path.points[0].z-f.z)*f.tz,f.doorOffset);
  if(retail.record.facade.screen){const screen=entry.furniture.find(o=>o.kind==='retail-screen');assert.ok(screen);assert.equal(hitsFurniture(entry,screen.x,screen.z,62.6),true);}
  assert.deepEqual(made.group.userData.facadeRecipe, {...retail.record.facade,tenant:retail.record.tenant,sourcePhoto:retail.record.image});made.group.traverse(o=>o.geometry?.dispose());
 }
 material.dispose();
});

test('physical store dates, mapping residuals and visual upper floors stay distinct from verified traversal',()=>{
 const hermes=IFS_STREET_RETAIL.find(r=>r.id==='ifs-hermes');assert.match(hermes.facadeVersion,/2025-12-18/);assert.match(hermes.image,/Fa%C3%A7ade/);
 assert.ok(IFS_STREET_RETAIL.every(r=>r.dimensionsEstimated&&!r.positionAccuracyProven&&r.projectionDistance>4&&r.projectionDistance<6));
 const layout=recessRetailFrontages(ring,requests());const f=retailFrame(layout.frontages.find(r=>r.record.id==='ifs-hermes'),62.5);assert.match(f.upperFloorAccess,/visual only/);
 assert.deepEqual(f.sourceFloors,[1,2]);
});

test('recesses cannot leave their owning footprint or overlap through opposing edges',()=>{
 const p=[[0,0],[20,0],[20,20],[0,20]],record={from:.2,to:.8,depth:8,storeyHeight:5,floors:[1]};
 const north={edge:{a:p[0],b:p[1]},record},south={edge:{a:p[2],b:p[3]},record:{...record,depth:15}};
 assert.throws(()=>recessRetailFrontages(p,[{...north,record:{...record,depth:22}}]),/leaves/);
 assert.throws(()=>recessRetailFrontages(p,[north,south]),/cross/);
});

test('invalid screen spacing, materials and solid parts fail before registering any walkable room or furniture',()=>{
 const material=new THREE.MeshBasicMaterial(),materials=Object.fromEntries(['pavement','glow','cream','clearGlass','dark','trim','orange','wood','aqua','red','retailMarble'].map(k=>[k,material]));
 const base=composeRetailShell(ring,requests().slice(1),{baseElevation:62.5,ceilingHeight:37.2,floorAt:()=>62.5}).frontages.find(f=>f.record.id==='ifs-hermes');
 for(const patch of [{screen:{...base.record.facade.screen,spacing:0}},{back:'missing'},{piers:[{x:0,width:.4}]},{solidBands:[{from:0,to:.1}]}]){
  const retail={...base,record:{...base.record,facade:{...base.record.facade,...patch}}},entry={originX:-3072,originZ:0};
  assert.throws(()=>createRetailFrontage({retail,entry,baseElevation:62.5,materials,box:()=>{throw new Error('Should not render invalid recipe');},beam:()=>{},sign:()=>{}}),/Invalid|pier/);
  assert.equal(entry.retailFrontages,undefined);assert.equal(entry.furniture,undefined);
 }material.dispose();
});
