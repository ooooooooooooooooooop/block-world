import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBuildingLevels,finishedFloorAnchor} from '../src/building-levels.mjs';
import {indoorRetailVolumes,resolveIndoorRetail,renderIndoorRetail} from '../src/indoor-retail.mjs';
import {hitsBuilding,hitsFurniture,mergeStaticMeshes} from '../src/world.mjs';
import {IFS_INDOOR_RETAIL} from '../src/wuyi-indoor-retail.mjs';
import {IFS_CIRCULATION} from '../src/wuyi-circulation-plan.mjs';
import {createCirculation,renderCirculation} from '../src/circulation.mjs';
import {createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {WUYI_LEVELS} from '../src/wuyi-levels.mjs';

const levels=createBuildingLevels({id:'nonuniform',datum:'G',points:[{id:'G',elevationMeters:0,kind:'floor'},{id:'M',elevationMeters:6,kind:'floor'},{id:'T',elevationMeters:13,kind:'cap'}]});
const polygon=[[0,0],[10,0],[10,10],[0,10]],cut=[[1,0],[10,0],[10,10],[1,10]];
const f={id:'source-unit',level:'G',nextLevel:'M',start:[0,1],end:[0,9],nx:-1,nz:0,depth:1,tenant:'Current tenant',unit:'G8',sourceAreaId:21,profile:'gallery',sign:true};
const plan={id:'mall',source:'official map',mapVersion:'A',finishOffset:.1,slabThickness:.22,headerFraction:.28,fronts:[f],cuts:[{level:'G',sourcePolygon:polygon,sourceHoles:[],regions:[{polygon:cut,holes:[]}]}]};
const bindings=baseElevation=>({baseElevation,floors:[{level:'G',y:baseElevation+.1,anchor:finishedFloorAnchor({id:'public-G',level:'G',datumElevation:baseElevation,bottom:.1})}]});

test('a showcase cut affects only its named vertical window; foot slab and upper wall remain solid',()=>{
 const volumes=indoorRetailVolumes([{id:'wall',polygon,minHeight:0,maxHeight:6}],plan,levels,bindings(0));
 const blocked=y=>volumes.some(v=>hitsBuilding({...v,minY:v.minHeight,maxY:v.maxHeight},.5,5,y));
 assert.equal(blocked(.1),false);assert.equal(blocked(4.2),true);
 assert.ok(volumes.some(v=>v.maxHeight===.1));
 assert.equal(hitsBuilding({polygon:volumes.find(v=>v.id==='wall-showcase-0').polygon,minY:.1,maxY:4.1896},2,5,.1),true);
 assert.throws(()=>indoorRetailVolumes([{id:'stale',polygon:[[20,0],[30,0],[30,10],[20,10]],minHeight:0,maxHeight:6}],plan,levels,bindings(0)),/stale/);
});
test('source identity/coordinates survive a common datum shift and nonuniform floor heights',()=>{
 const a=resolveIndoorRetail(plan,{levels,...bindings(20)}),b=resolveIndoorRetail(plan,{levels,...bindings(85)});
 assert.equal(a[0].tenant,'Current tenant');assert.equal(a[0].sourceAreaId,21);
 assert.equal(a[0].x,b[0].x);assert.equal(b[0].floorY-a[0].floorY,65);assert.equal(b[0].topY-a[0].topY,65);
 assert.ok(Math.abs(a[0].height-4.0896)<1e-8);
});
test('rotated source windows render inside their pocket, stop entry with real glazing, and share material batches',()=>{
 const material=new THREE.MeshBasicMaterial(),m=Object.fromEntries(['floor','back','wall','ceiling','metal','light','glass','stone','wood','display','mannequin'].map(k=>[k,material]));
 const box=(g,mat,x,y,z,w,h,d)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);mesh.position.set(x,y+h/2,z);g.add(mesh);return mesh;};
 const entry={originX:-20,originZ:-30,furniture:[]},fronts=resolveIndoorRetail(plan,{levels,...bindings(20)});
 const root=renderIndoorRetail([...fronts,{...fronts[0],id:'second',z:17}],entry,{materials:m,box,sign:()=>{}});
 assert.equal(entry.indoorRetail.length,2);assert.equal(root.children.every(o=>o.isMesh),true);
 assert.equal(hitsFurniture(entry,-.045,5,20.1),true);assert.equal(hitsFurniture(entry,-2,5,20.1),false);
 root.updateMatrixWorld(true);const before=new THREE.Box3().setFromObject(root);mergeStaticMeshes(root,material);root.updateMatrixWorld(true);
 assert.equal(root.children.length,1);const after=new THREE.Box3().setFromObject(root);
 assert.ok(before.min.distanceTo(after.min)<1e-4&&before.max.distanceTo(after.max)<1e-4);
 assert.equal(hitsFurniture(entry,-.045,5,26.1),false);
});
test('the full official four-floor plan creates hundreds of distinct source instances without modifying circulation',()=>{
 const snapshot=JSON.stringify(IFS_CIRCULATION),fronts=resolveIndoorRetail(IFS_INDOOR_RETAIL,{levels:WUYI_LEVELS['527545435'],baseElevation:64,floors:createCirculation(IFS_CIRCULATION,{levels:WUYI_LEVELS['527545435'],baseElevation:64}).floors});
 assert.equal(fronts.length,905);assert.equal(new Set(fronts.map(f=>f.id)).size,905);
 assert.equal(new Set(fronts.filter(f=>f.sign).map(f=>f.level+':'+f.sourceAreaId)).size,259);
 assert.equal(IFS_INDOOR_RETAIL.calibration.sha256,IFS_CIRCULATION.sourceRegistration.sha256);
 assert.deepEqual([...new Set(fronts.map(f=>f.level))],['L1','L2','L3','L4']);assert.equal(JSON.stringify(IFS_CIRCULATION),snapshot);
});


test('public finished floors author every showcase anchor after one finish or pitch edit, ignoring the old private copy',()=>{
 const baseElevation=64,ls=WUYI_LEVELS['527545435'],a=createCirculation(IFS_CIRCULATION,{levels:ls,baseElevation}),b=createCirculation({...IFS_CIRCULATION,finishOffset:.22},{levels:ls,baseElevation});
 const first=resolveIndoorRetail(IFS_INDOOR_RETAIL,{levels:ls,baseElevation,floors:a.floors}),second=resolveIndoorRetail({...IFS_INDOOR_RETAIL,finishOffset:999},{levels:ls,baseElevation,floors:b.floors});
 for(let i=0;i<first.length;i++){const x=first[i],y=second[i];assert.ok(Math.abs(y.floorY-x.floorY-.12)<1e-9);assert.equal(y.floorAnchor,b.floors.find(f=>f.level===y.level).anchor);assert.equal(x.tenant,y.tenant);assert.deepEqual(x.start,y.start);assert.ok(y.height<x.height);}
 const changedBindings=bindings(0);changedBindings.floors[0]={...changedBindings.floors[0],y:.22,anchor:finishedFloorAnchor({id:'public-G',level:'G',datumElevation:0,bottom:.22})};
 const cuts=indoorRetailVolumes([{id:'wall',polygon,minHeight:0,maxHeight:6}],{...plan,finishOffset:999},levels,changedBindings);assert.ok(cuts.some(v=>v.maxHeight===.22));assert.ok(cuts.some(v=>v.minHeight===.22));
 for(const floors of[undefined,[],[a.floors[0],a.floors[0]],a.floors.map(f=>({...f,anchor:{...f.anchor,level:'wrong'}})),a.floors.map(f=>({...f,y:f.y+.1}))])assert.throws(()=>resolveIndoorRetail(IFS_INDOOR_RETAIL,{levels:ls,baseElevation,floors}),/finished floor/);
});

test('visible public floors, staircase landings, paths and display-pocket floors have exact common finished elevations',()=>{
 const ls=WUYI_LEVELS['527545435'],baseElevation=64,c=createCirculation({...IFS_CIRCULATION,finishOffset:.22},{levels:ls,baseElevation}),entry={originX:-3072,originZ:0,furniture:[]},m=new THREE.MeshBasicMaterial();
 const group=renderCirculation(c,entry,{floor:m,metal:m,glass:m,light:m});group.position.x=entry.originX;entry.walkSurfaceIndex=createWalkSurfaceIndex(group);
 group.traverse(o=>{const f=o.userData.circulationFloor;if(f)assert.equal(o.position.y,c.floors.find(x=>x.id===f.id).anchor.y);});
 for(const s of c.stairs){assert.equal(s.fromY,c.floors.find(f=>f.level===s.from.level).anchor.y);assert.equal(s.toY,c.floors.find(f=>f.level===s.to.level).anchor.y);}
 for(const path of c.paths)for(const p of path.points)assert.equal(p.y,c.floors.find(f=>f.level===p.level).anchor.y);
 const f=resolveIndoorRetail(plan,{levels,...bindings(20)})[0],box=(g,mat,x,y,z,w,h,d)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);mesh.position.set(x,y+h/2,z);g.add(mesh);return mesh;},materials=new Proxy({},{get:()=>m}),e={originX:0,originZ:0,furniture:[]},pocket=renderIndoorRetail([f],e,{materials,box,sign:()=>{}});pocket.updateMatrixWorld(true);
 const floor=pocket.children[0],bounds=new THREE.Box3().setFromObject(floor);assert.ok(Math.abs(bounds.max.y-f.floorAnchor.y)<1e-8);assert.equal(e.furniture[0].minY,f.floorAnchor.y);
 const bases=pocket.children.filter(o=>o.userData.floorAnchorId);assert.ok(bases.length);for(const pedestal of bases){const bounds=new THREE.Box3().setFromObject(pedestal);assert.ok(Math.abs(bounds.min.y-f.floorAnchor.y)<1e-8);assert.equal(pedestal.userData.floorAnchorId,f.floorAnchor.id);}
 entry.walkSurfaceIndex.dispose();for(const g of[group,pocket])g.traverse(o=>o.geometry?.dispose());m.dispose();
});
