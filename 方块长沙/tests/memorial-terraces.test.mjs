import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import * as THREE from 'three';
import {SCENIC_COMPOUNDS} from '../src/scenic-compounds.mjs';import {SCENIC_DATA} from '../src/scenic-data.mjs';import {stoneProfileSlices} from '../src/source-architecture.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';import {heritageSitesForEntry} from '../src/heritage-sites.mjs';import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {sampleBaseTerrain,sampleTerrain,hitsFurniture,segmentHitsFurniture,hitsUnbridgedWater} from '../src/world.mjs';import {createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';import {traceWalk} from '../src/walk-trace.mjs';import {ACTOR_BODY} from '../src/actor-motion.mjs';import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
const json=p=>JSON.parse(fs.readFileSync(p)),id='huang-xing-memorial',site=SCENIC_COMPOUNDS.sites.find(s=>s.id===id);
function assemble({flush=true}={}){
 const data=json('data/chunks/-8_1.json'),otherData=json('data/chunks/-7_1.json'),pois=json('data/pois.json').records,entries=[];
 const kitsites=(entry,d)=>heritageSitesForEntry(entry,d,pois,(x,z)=>sampleBaseTerrain(entry,x,z)).map(s=>s.id===id?{...s,floors:s.floors.map(f=>({...f,...(!flush?{groundConnection:undefined}:{})}))}:s);
 for(const d of[data,otherData]){const e={...d,key:d.key,originX:d.ix*1024,originZ:d.iz*1024,group:new THREE.Group(),furniture:[],pedestrianPaths:[{id:'existing-natural-route'}]};e.group.position.set(e.originX,0,e.originZ);e.sites=kitsites(e,d);e.siteGrading=createSiteGrading(heritageGradingFields(e.sites,d),e,(x,z)=>sampleBaseTerrain(e,x,z));entries.push(e);}
 const e=entries[0],kit=createHeritageKit({signs:false});for(const s of e.sites)e.group.add(kit.assemble(s,e,(x,z)=>sampleTerrain(entries.find(t=>t.ix===Math.floor(x/1024)&&t.iz===Math.floor(z/1024))??e,x,z)).group);e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture.push(...e.walkSurfaceIndex.obstacles);e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);
 const surface=(x,z,y)=>walkSurfaceAt([e],x,z,y)?.y??sampleTerrain(entries.find(t=>t.ix===Math.floor(x/1024)&&t.iz===Math.floor(z/1024))??e,x,z);return{e,kit,surface};
}
test('typed node identity, documented main flights and native arrival remain distinct from estimated precinct geometry',()=>{
 assert.equal(site.objectId,'osm:node/4810794224');assert.equal(site.poiId,'osm-node-4810794224');assert.equal(site.claims.rawSourceHeight,null);assert.equal(site.claims.memorial.heightTextClaim.approximatelyMetres,10);assert.equal(site.stairs.length,3);assert.equal(site.floors.length,4);assert.equal(site.extras[0].height,10);assert.ok(site.claims.memorial.datumRiseMetresEstimated>13);assert.ok(site.claims.memorial.upperAreaMetres2Estimated>1100);assert.equal(site.claims.memorial.rawDEMPreserved,true);
 const stop=SCENIC_DATA.areas.find(a=>a.id==='yuelu-mountain').stops.find(p=>p.id==='huang-xing');assert.equal(stop.poiId,site.poiId);assert.equal(stop.nodeId,4448436606);assert.ok(stop.snapMetres<.01,'Centimetre-rounded reference resolves the same native node after full-precision graph regeneration');assert.equal(stop.snapMetres,Math.hypot(stop.world.x-stop.requestedWorld[0],stop.world.z-stop.requestedWorld[1]));
});
test('source arrival, three rising flights, peer landings and complete terrace loop pass full-body checks both ways',()=>{
 const {e,kit}=assemble(),paths=e.walkConnections.filter(p=>p.id.startsWith(id+':'));assert.ok(paths.length>=6);const surface=(x,z,y)=>walkSurfaceAt([e],x,z,y)?.y??sampleTerrain(e,x,z);
 for(const path of paths)for(const reverse of[false,true]){const points=reverse?[...path.points].reverse():path.points;for(let i=1;i<points.length;i++){
  const result=traceWalk(points[i-1],points[i],{probeStep:(a,b)=>{const y=surface(b.x,b.z,a.y),point=hitsFurniture(e,b.x,b.z,y,ACTOR_BODY),swept=segmentHitsFurniture(e,a,{...b,y},(x,z)=>surface(x,z,a.y),ACTOR_BODY),water=hitsUnbridgedWater(e,b.x,b.z,y);return{y,blocked:point||swept||water,reason:JSON.stringify({point,swept,water,at:{...b,y},solids:point?e.furnitureIndex.query(b.x-1,b.z-1,b.x+1,b.z+1).filter(o=>hitsFurniture({furniture:[o]},b.x,b.z,y,ACTOR_BODY)).map(o=>o.spaceId):[]})};}});assert.equal(result.allowed,true,JSON.stringify({path:path.id,reverse,i,result}));
 }}
 assert.deepEqual(e.pedestrianPaths,[{id:'existing-natural-route'}]);e.walkSurfaceIndex.dispose();kit.dispose();
});
test('one metric stone profile preserves exact height and continuous square/round voxel bands',()=>{
 for(const sides of [4,24]){const extra={bottom:12,sides,sections:[{y:0,width:4,depth:4},{y:2,width:4,depth:4},{y:10,width:0,depth:0}]},bands=stoneProfileSlices(extra);assert.equal(bands[0].from,12);assert.equal(bands.at(-1).to,22);assert.ok(bands.every(b=>b.sides===sides&&b.width>0&&b.depth>0));for(let i=1;i<bands.length;i++)assert.equal(bands[i-1].to,bands[i].from);}
 assert.throws(()=>stoneProfileSlices({sections:[{y:1,width:1,depth:1},{y:0,width:1,depth:1}]}),RangeError);
});
test('flush outdoor arrival propagates to grading and foundation across its source tile boundary',()=>{
 for(const flush of [false,true]){const {e,kit,surface}=assemble({flush}),a={x:-7142.05,z:1790.49},b={x:-7149.5710657,z:1781.58001486,y:site.baseY};a.y=surface(a.x,a.z);const result=traceWalk(a,b,{probeStep:(from,to)=>{const y=surface(to.x,to.z,from.y),blocked=hitsFurniture(e,to.x,to.z,y,ACTOR_BODY)||segmentHitsFurniture(e,from,{...to,y},(x,z)=>surface(x,z,from.y),ACTOR_BODY);return{y,blocked};}});assert.equal(result.allowed,flush,JSON.stringify({flush,result}));e.walkSurfaceIndex.dispose();kit.dispose();}
});
