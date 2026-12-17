import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import * as THREE from 'three';
import {SCENIC_COMPOUNDS} from '../src/scenic-compounds.mjs';import {SCENIC_DATA} from '../src/scenic-data.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';import {heritageSitesForEntry} from '../src/heritage-sites.mjs';
import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {sampleBaseTerrain,sampleTerrain,hitsFurniture,segmentHitsFurniture,hitsUnbridgedWater} from '../src/world.mjs';
import {createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';import {traceWalk} from '../src/walk-trace.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {createPixelPalette,surfacePixels} from '../src/pixel-surfaces.mjs';
const json=p=>JSON.parse(fs.readFileSync(p)),raw=json('data/chunks/-5_2.json'),pois=json('data/pois.json').records,ids=['isle-metro','isle-heritage'];
function assemble(){
 const e={...raw,key:'-5_2',originX:-5120,originZ:2048,group:new THREE.Group(),furniture:[],pedestrianPaths:[{id:'existing-natural-route'}]};e.group.position.set(e.originX,0,e.originZ);
 const sites=heritageSitesForEntry(e,raw,pois,(x,z)=>sampleBaseTerrain(e,x,z));e.siteGrading=createSiteGrading(heritageGradingFields(sites,raw),e,(x,z)=>sampleBaseTerrain(e,x,z));const surfaces=createPixelPalette(),kit=createHeritageKit({signs:false,surfaces});
 for(const s of sites)e.group.add(kit.assemble(s,e,(x,z)=>sampleTerrain(e,x,z)).group);
 e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture.push(...e.walkSurfaceIndex.obstacles);e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);return{e,kit,surfaces};
}
test('museum identity, documented storeys and estimated reconstruction do not replace raw height claims',()=>{
 for(const id of ids){const s=SCENIC_COMPOUNDS.sites.find(s=>s.id===id),b=raw.buildings.find(b=>b.assetSource.key===s.sourceKeys[0]);assert.equal(s.objectId,'osm:'+b.assetSource.key);assert.deepEqual(s.sourceRegion.polygon,b.polygon);assert.equal(s.claims.rawSourceHeight,6);assert.deepEqual(s.claims.heightProvenance,b.heightProvenance);assert.equal(s.claims.heightDecision.documentedStoreys,2);assert.equal(s.heightMeters,s.claims.heightDecision.reconstructionMetresEstimated);assert.ok(s.heightMeters>6);assert.ok(s.claims.heightDecision.frontOrientation.includes('not surveyed'));}
 const metro=SCENIC_COMPOUNDS.sites.find(s=>s.id===ids[0]),heritage=SCENIC_COMPOUNDS.sites.find(s=>s.id===ids[1]);assert.equal(metro.entryGroups.length,2);assert.ok(metro.roofs.some(r=>r.ridge));assert.ok(metro.shells.some(s=>s.role==='brick'));assert.equal(heritage.entryGroups.length,1);assert.ok(heritage.columns.length>0&&heritage.columns.every(c=>c.role==='wall'));assert.ok(heritage.roofs.some(r=>r.to-r.from>2));
 for(const s of [metro,heritage]){const{alongRight:u,outward:v}=s.claims.facadeAxes;assert.ok(u[0]*v[1]-u[1]*v[0]>.99,'Facade stations must retain viewing handedness');}
 const exit=metro.signs.find(s=>s.text==='出口'),entry=metro.signs.find(s=>s.text==='入口'),right=metro.claims.facadeAxes.alongRight;assert.ok((entry.point[0]-exit.point[0])*right[0]+(entry.point[1]-exit.point[1])*right[1]>0,'Actual reference has exit on the left and entry on the right');
 const area=SCENIC_DATA.areas.find(a=>a.id==='orange-isle');for(const s of [metro,heritage])assert.ok(area.stops.some(p=>p.poiId===s.poiId));assert.equal(area.stops.length,11);
});
test('museum public approaches and separate doors clear full actor height and foot support in both directions',()=>{
 const {e,kit,surfaces}=assemble(),paths=e.walkConnections.filter(p=>ids.some(id=>p.id.startsWith(id+':')));assert.equal(paths.length,9);
 const surface=(x,z,y)=>walkSurfaceAt([e],x,z,y)?.y??sampleTerrain(e,x,z);
 for(const path of paths)for(const reverse of [false,true]){const points=reverse?[...path.points].reverse():path.points;for(let i=1;i<points.length;i++){
  const result=traceWalk(points[i-1],points[i],{probeStep:(a,b)=>{const y=surface(b.x,b.z,a.y),point=hitsFurniture(e,b.x,b.z,y,ACTOR_BODY),swept=segmentHitsFurniture(e,a,{...b,y},(x,z)=>surface(x,z,a.y),ACTOR_BODY),water=hitsUnbridgedWater(e,b.x,b.z,y);return{y,blocked:point||swept||water,reason:JSON.stringify({point,swept,water,at:{...b,y},solids:point?e.furnitureIndex.query(b.x-1,b.z-1,b.x+1,b.z+1).filter(o=>hitsFurniture({furniture:[o]},b.x,b.z,y,ACTOR_BODY)).map(o=>o.id):[]})};}});assert.equal(result.allowed,true,JSON.stringify({path:path.id,reverse,i,result}));
 }}
 assert.deepEqual(e.pedestrianPaths,[{id:'existing-natural-route'}]);e.walkSurfaceIndex.dispose();kit.dispose();surfaces.dispose();
});
test('brick scale and optional glass framing propagate through the common renderer while old window defaults remain',()=>{
 const p=surfacePixels('brick');assert.equal(p.size/p.repeatMetres,32);for(let i=0;i<p.data.length;i+=4)assert.equal(p.data[i],p.data[i+2]);
 const {e,kit,surfaces}=assemble(),roles=new Map();e.group.traverse(o=>{if(o.name?.startsWith('isle-metro:window-')&&o.isMesh)roles.set(o.name,o.material.color.getHex());});assert.equal(roles.get('isle-metro:window-0'),0x587878);
 let brick=0,frames=0;e.group.traverse(o=>{if(o.name?.startsWith('isle-metro:')&&o.isMesh){if(o.material.map?.userData?.pixelSurface==='brick')brick++;if(o.name.includes('window-mullion')&&o.material.color.getHex()===0x3a4444)frames++;}});assert.ok(brick>0&&frames>0);e.walkSurfaceIndex.dispose();kit.dispose();surfaces.dispose();
});
