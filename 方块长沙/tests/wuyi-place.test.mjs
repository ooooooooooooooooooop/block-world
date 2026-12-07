import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import{WUYI}from'../src/wuyi-data.mjs';
import{heiwadoCurvedFootprint,heiwadoFascias,inPolygon,WUYI_PATHS}from'../src/wuyi-site.mjs';
import{HEIWADO_RETAIL,retailRecess,LANDSCAPE_CORES,COURT_PORTALS,courtPortalAt,COURT_SECTION,CENTRAL_COURT,inCentralCourt}from'../src/wuyi-place.mjs';
import{undergroundOffset,undergroundBoundary,flightAt,courtEdgesAt,SUNKEN_COURT}from'../src/wuyi-underground.mjs';
import{decorateWuyiEntrances}from'../src/wuyi-entrances.mjs';
import{disposeTree,hitsFurniture,hitsBuilding}from'../src/world.mjs';
import{batchScenicStaticMeshes,SCENIC_QUERY_LAYER}from'../src/scenic-static-batches.mjs';
import{SURFACE_METRO_EXITS,surfaceExitOffset}from'../src/wuyi-metro-exits.mjs';
import{decorateSurfaceMetroExits}from'../src/wuyi-metro-render.mjs';
const area=p=>Math.abs(p.reduce((a,v,i)=>{const w=p[(i+1)%p.length];return a+v[0]*w[1]-w[0]*v[1]},0))/2;
const materials=()=>{const m=new THREE.MeshLambertMaterial();return Object.fromEntries(['cream','trim','clearGlass','pavement','hedge','leaf','dark','orange','glow','aqua','white','wood'].map(k=>[k,m]));};
test('official three-storey storefront cuts real volume from either runtime podium winding without changing the GIS ring',()=>{
 const source=WUYI.features['52072595'].polygon,original=structuredClone(source);
 for(const ring of[source,[...source].reverse()]){
  const curved=heiwadoCurvedFootprint(ring),r=retailRecess(curved,heiwadoFascias(curved).north);
  assert.ok(Math.abs(area(curved)-area(r.polygon)-r.width*HEIWADO_RETAIL.depth)<1e-6);
  const x=(r.start[0]+r.end[0])/2-r.nx*2,z=(r.start[1]+r.end[1])/2-r.nz*2;
  assert.equal(inPolygon(x,z,curved),true);assert.equal(inPolygon(x,z,r.polygon),false);
  const lower={polygon:r.polygon,minY:62.5,maxY:62.5+r.height},upper={polygon:curved,minY:62.5+r.height,maxY:172.5};
  assert.equal(hitsBuilding(lower,x,z,62.6),false);assert.equal(hitsBuilding(upper,x,z,62.6),false);assert.equal(hitsBuilding(upper,x,z,62.5+r.height),true);
 }
 assert.deepEqual(source,original);assert.deepEqual(HEIWADO_RETAIL.floors,[1,2,3]);assert.equal(HEIWADO_RETAIL.positionAccuracyProven,false);
});
test('three partial landscape cores remain inside actual canopy rings and clear authored public path centres',()=>{
 assert.equal(Object.keys(LANDSCAPE_CORES).length,3);
 for(const[id,c]of Object.entries(LANDSCAPE_CORES)){
  for(let i=0;i<c.polygon.length;i++){const a=c.polygon[i],b=c.polygon[(i+1)%c.polygon.length];for(let t=0;t<1;t+=.1)assert.equal(inPolygon(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,WUYI.features[id].polygon),true);}
  for(const p of WUYI_PATHS)for(const[x,z]of p.points)assert.equal(inPolygon(x,z,c.polygon),false,`${p.id} crosses ${id}`);
 }
});
test('6C and 6D retain traceable provider positions and estimated geometry',()=>{
 const source=COURT_PORTALS[0].source;
 const report=readFileSync(new URL('../../'+source,import.meta.url),'utf8');
 for(const portal of COURT_PORTALS){
  assert.equal(portal.positionSource??portal.source,source);
  assert.deepEqual([portal.positionAccuracyProven,portal.dimensionsEstimated,portal.connectionEstimated],[false,true,true]);
  assert.ok(report.includes(`| ${portal.id} | ${portal.gcj02.map(n=>n.toFixed(6)).join(', ')} |`));
  for(const reference of [portal.source,portal.sourcePhoto,portal.floorSource].filter(Boolean)){
   if(!reference.startsWith('https://'))assert.ok(readFileSync(new URL('../../'+reference,import.meta.url)).length);
  }
 }
 assert.match(COURT_PORTALS[0].basis,/historical decision JSON and local interior photo are absent/);
});
test('6C reconstructed foyer has a continuous below-grade route, physical walls and no surface opening',()=>{
 const portal=COURT_PORTALS.find(p=>p.id==='6C'),g=new THREE.Group(),e={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};decorateWuyiEntrances(g,e,()=>62.5,materials(),()=>{});
 const path=e.pedestrianPaths.find(p=>p.id==='wuyi-6C-reconstructed-foyer');assert.ok(path);
 for(let i=1;i<path.points.length;i++){const a=path.points[i-1],b=path.points[i];for(let t=0;t<=1;t+=.02){const x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t;assert.equal(undergroundOffset(x,z,-SUNKEN_COURT.depth),-SUNKEN_COURT.depth);assert.equal(undergroundBoundary(x,z,-SUNKEN_COURT.depth),false);assert.equal(hitsFurniture(e,x,z,62.5-SUNKEN_COURT.depth+.1),false,`blocked foyer at ${x},${z}`);}}
 assert.equal(undergroundOffset(portal.x+1.3,portal.z,0),null);assert.equal(undergroundBoundary(portal.x+1.3,portal.z,0),false);
 assert.equal(courtPortalAt(portal.x-1,portal.z),null);assert.ok(COURT_SECTION.clearStorey>=3);assert.equal(portal.positionAccuracyProven,false);
});

test('assembled 6C and 6D frames and arch colliders retain their portal sources',()=>{
 const g=new THREE.Group(),e={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};
 decorateWuyiEntrances(g,e,()=>62.5,materials(),()=>{});
 for(const portal of COURT_PORTALS.filter(p=>['6C','6D'].includes(p.id))){
  const frame=e.undergroundEvidence.portalFrames.find(f=>f.id===portal.id);
  const source=portal.sourcePhoto??portal.source;
  assert.match(source,/\S/);
  assert.equal(frame.source,source,portal.id);
  const colliders=e.furniture.filter(c=>c.id?.startsWith(`${frame.passageId}:arch:`));
  assert.ok(colliders.some(c=>c.kind==='portal-frame'),portal.id);
  assert.ok(colliders.some(c=>c.kind==='portal-arch-head'),portal.id);
  for(const collider of colliders)assert.equal(collider.source,source,collider.id);
 }
});

function mockPassageCanvas(t){
 const previousDocument=globalThis.document;
 const paintedText=[], strokes=[];
 const context={
  fillRect(){},beginPath(){},moveTo(){},lineTo(){},save(){},restore(){},translate(){},
  stroke(){strokes.push({color:this.strokeStyle,width:this.lineWidth});},
  measureText:text=>({width:text.length*28}),fillText(text){paintedText.push(text);}
 };
 globalThis.document={createElement:()=>({getContext(){context.canvas=this;return context;}})};
 t.after(()=>{
  if(previousDocument)globalThis.document=previousDocument;
  else delete globalThis.document;
 });
 return {paintedText,strokes};
}

test('every public passage arrow points along the next leg toward its named exit',t=>{
 mockPassageCanvas(t);
 const root=new THREE.Group(),entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};
 decorateWuyiEntrances(root,entry,()=>62.5,materials(),()=>{});
 root.position.set(entry.originX,0,entry.originZ);
 root.updateMatrixWorld(true);

 const pathPoints=id=>entry.pedestrianPaths.find(path=>path.id===id).points;
 const foyer6C=pathPoints('wuyi-6C-reconstructed-foyer');
 const station=pathPoints('wuyi-station-ne-public');
 const foyer6D=pathPoints('wuyi-6D-reconstructed-foyer');
 // Each sign uses the local leg of the connected route before the next turn.
 const legs=new Map([
  ['wuyi-portal-6C:wall:0',['6C',foyer6C[1],foyer6C[0]]],
  ['wuyi-portal-6C:wall:5',['6D',foyer6C[1],foyer6C[2]]],
  ['wuyi-station-ne:wall:0',['6C',station[3],station[2]]],
  ['wuyi-station-ne:wall:1',['6C',station[4],station[3]]],
  ['wuyi-station-ne:wall:2',['6D',station[4],station[5]]],
  ['wuyi-station-ne:wall:3',['6D',station[6],station[7]]],
  ['wuyi-portal-6D:wall:1',['6C',foyer6D[2],foyer6D[1]]],
  ['wuyi-portal-6D:wall:2',['6D',foyer6D[2],foyer6D[3]]]
 ]);
 const checked=[],misdirected=[];
 root.traverse(mesh=>{
  const sign=mesh.userData.passageFinish;
  if(!sign?.text || !/[←→]/.test(sign.text))return;
  const id=sign.wallId.match(/^.+:wall:\d+/)[0];
  assert.ok(legs.has(id),id);
  const [exit,from,to]=legs.get(id);
  assert.deepEqual(sign.text.match(/6[CD]/g),[exit],id);
  const arrows=sign.text.match(/[←→]/g);
  assert.equal(arrows.length,1,id);
  const arrow=new THREE.Vector3(arrows[0]==='←'?-1:1,0,0).transformDirection(mesh.matrixWorld);
  const route=new THREE.Vector3(to.x-from.x,0,to.z-from.z).normalize();
  const dot=arrow.dot(route);
  const result=`${id} → ${exit} (${arrow.x.toFixed(3)}, ${arrow.z.toFixed(3)}) dot=${dot.toFixed(3)}`;
  t.diagnostic(result);
  if(!(dot>0))misdirected.push(result);
  checked.push(id);
 });
 assert.deepEqual(checked.sort(),[...legs.keys()].sort());
 assert.deepEqual(misdirected,[]);
});

test('public passage finishes share one draw, stay flush and release on each reload',t=>{
 const {paintedText,strokes}=mockPassageCanvas(t);
 for(let round=0;round<10;round++){
  paintedText.length=strokes.length=0;
  const root=new THREE.Group(),entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};
  decorateWuyiEntrances(root,entry,()=>62.5,materials(),()=>{});
  const finishes=root.children.filter(mesh=>mesh.userData.passageFinish);
  const {material}=finishes[0];
  assert.ok(finishes.every(mesh=>mesh.material===material && mesh.userData.passageFinish.estimated));
  assert.equal(root.children.filter(object=>object.isPointLight).length,0);
  const byKind=kind=>finishes.filter(mesh=>mesh.userData.passageFinish.kind===kind);
  const passages=entry.undergroundEvidence.passages;
  assert.deepEqual(byKind('ceiling-light-band').map(m=>m.userData.passageFinish.passageId),passages.map(p=>p.id));
  assert.deepEqual(byKind('floor').map(m=>m.position.y),passages.map(p=>p.floorY));
  assert.deepEqual(byKind('portal').map(m=>m.name),['6C','6D']);
  assert.deepEqual(new Set(byKind('direction').map(m=>m.userData.passageFinish.passageId)),new Set(passages.map(p=>p.id)));
  assert.deepEqual(byKind('boundary').map(m=>m.name),['乘车区域未建 · 仅开放 6C–6D 公共通道']);
  const signText=finishes.map(mesh=>mesh.userData.passageFinish.text).filter(Boolean);
  assert.deepEqual(paintedText.slice(-signText.length),signText);
  assert.deepEqual(paintedText.slice(0,-signText.length),[
   '1·2','五一广场','地铁 1 / 2 号线','IFS','国金中心 IFS','商业 G2 · 五一商圈','步','坡子街','城市漫步 · 长沙老街'
  ]);
  const fittings=root.getObjectByName('wuyi-passage-fittings');
  assert.equal(fittings.material.map,material.map);
  assert.ok(fittings.geometry.attributes.uv.array.some((value,i)=>i%2===1&&value<.15));
  assert.ok(strokes.length>=5&&strokes.every(stroke=>stroke.width>0));
  for(const mesh of finishes){
   const {kind,wallId,passageId}=mesh.userData.passageFinish;
   const room=passages.find(p=>p.id===passageId);
   if(kind==='ceiling-light-band'){
    assert.equal(mesh.position.y,room.ceilingY);
    assert.ok(mesh.geometry.attributes.position.array.every((v,i)=>i%3!==1||Math.abs(v)<1e-5));
   }
   if(!wallId)continue;
   const wall=entry.furniture.find(item=>item.id===wallId);
   const normal=new THREE.Vector3(Math.sin(mesh.rotation.y),0,Math.cos(mesh.rotation.y));
   assert.ok(Math.abs((mesh.position.x+entry.originX-wall.x)*normal.x+
    (mesh.position.z+entry.originZ-wall.z)*normal.z-wall.halfAcross)<1e-8);
   assert.ok(mesh.position.y-mesh.geometry.parameters.height/2>=room.floorY-1e-8);
   assert.ok(mesh.position.y+mesh.geometry.parameters.height/2<=room.ceilingY);
  }
  batchScenicStaticMeshes(root);
  const batches=root.children.filter(mesh=>mesh.material===material&&mesh.layers.mask===1);
  assert.equal(batches.length,1);
  assert.ok(finishes.every(mesh=>mesh.layers.isEnabled(SCENIC_QUERY_LAYER)));
  const resources=[material,material.map,batches[0].geometry,...finishes.map(mesh=>mesh.geometry)];
  const disposals=resources.map(()=>0);
  resources.forEach((resource,i)=>resource.addEventListener('dispose',()=>disposals[i]++));
  disposeTree(root);
  assert.ok(disposals.every(count=>count===1),`reload ${round+1}`);
 }
});

test('sourced 6D is a G2 station boundary below the stair, preserving its ground and positional estimates',()=>{
 const p=COURT_PORTALS.find(p=>p.id==='6D');assert.equal(p.placed,true);assert.ok(flightAt(p.x,p.z));assert.equal(courtPortalAt(p.x,p.z).id,'6D');assert.equal(p.sourceFloor,'G2');assert.match(p.floorSource,/sse.com.cn/);assert.equal(p.positionAccuracyProven,false);assert.equal(p.connectionEstimated,true);
 const top=flightAt(p.x,p.z);assert.ok(top);assert.notEqual(undergroundOffset(p.x,p.z,0),-SUNKEN_COURT.depth);assert.equal(undergroundOffset(p.x,p.z,-SUNKEN_COURT.depth),-SUNKEN_COURT.depth);
});
test('each photograph-derived entrance keeps its rendered stair lane free at its own width and descent',()=>{
 const g=new THREE.Group(),e={originX:-3072,originZ:0,furniture:[]};decorateSurfaceMetroExits(g,e,()=>62.5,materials(),()=>{});
 for(const exit of SURFACE_METRO_EXITS.filter(p=>['5','7'].includes(p.id))){const lateral=-2.15*exit.profile.width/6.4;for(let along=0;along<exit.profile.length-.3;along+=.17){const x=exit.x+exit.dx*along-exit.dz*lateral,z=exit.z+exit.dz*along+exit.dx*lateral;assert.equal(hitsFurniture(e,x,z,62.6+surfaceExitOffset(x,z)),false);}}
});

test('the paved central court stays inside the real park and outside solid landscape cores and underground void',()=>{
 for(let i=0;i<64;i++){const t=i/64*Math.PI*2,x=CENTRAL_COURT.x+Math.cos(t)*CENTRAL_COURT.rx,z=CENTRAL_COURT.z+Math.sin(t)*CENTRAL_COURT.rz;
 assert.equal(inPolygon(x,z,WUYI.features['268748336'].polygon),true);assert.equal(undergroundOffset(x,z,0),null);for(const c of Object.values(LANDSCAPE_CORES))assert.equal(inPolygon(x,z,c.polygon),false);}
 assert.equal(inCentralCourt(-2765,-27),true);assert.equal(inCentralCourt(-2815,-27),false);
});
