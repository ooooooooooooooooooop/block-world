import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {createHash} from 'node:crypto';import * as THREE from 'three';
import {SCENIC_COMPOUNDS} from '../src/scenic-compounds.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';import {heritageSitesForEntry} from '../src/heritage-sites.mjs';
import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {sampleBaseTerrain,sampleTerrain,hitsFurniture,segmentHitsFurniture,hitsUnbridgedWater} from '../src/world.mjs';
import {createWalkSurfaceIndex,walkSurfaceAt,walkFootprintFits} from '../src/walk-spaces.mjs';
import {traceWalk} from '../src/walk-trace.mjs';import {ACTOR_BODY} from '../src/actor-motion.mjs';import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {landscapeSitesForEntry,LANDSCAPE_SITES} from '../src/landscape-sites.mjs';
import {createPlaceBindings} from '../src/place-bindings.mjs';
import {regionContains} from '../src/surface-openings.mjs';
import {radialRoofCap} from '../src/source-architecture.mjs';
import {regionClearance} from '../src/space-boundaries.mjs';
const json=p=>JSON.parse(fs.readFileSync(p)),pois=json('data/pois.json').records;
function assemble(key){
 const data=json('data/chunks/'+key+'.json'),e={...data,key,originX:data.ix*1024,originZ:data.iz*1024,group:new THREE.Group(),furniture:[],pedestrianPaths:[]};e.group.position.set(e.originX,0,e.originZ);
 const sites=heritageSitesForEntry(e,data,pois,(x,z)=>sampleBaseTerrain(e,x,z));e.siteGrading=createSiteGrading(heritageGradingFields(sites,data),e,(x,z)=>sampleBaseTerrain(e,x,z));const kit=createHeritageKit({signs:false});
 for(const s of sites)e.group.add(kit.assemble(s,e,(x,z)=>sampleTerrain(e,x,z)).group);
 e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture.push(...e.walkSurfaceIndex.obstacles);e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);return{e,kit,sites};
}
test('both source-bound temple courts and main colonnade landings are physically bidirectional',()=>{
 for(const key of['-7_1','-7_2']){
  const {e,kit}=assemble(key),paths=e.walkConnections.filter(p=>['lushan-courts:','yunlu-courts:'].some(id=>p.id.startsWith(id)));assert.ok(paths.length>0);
  const surface=(x,z,y)=>walkSurfaceAt([e],x,z,y)?.y??sampleTerrain(e,x,z);
  for(const path of paths)for(const reverse of[false,true]){const points=reverse?[...path.points].reverse():path.points;
   for(let i=1;i<points.length;i++){
    const result=traceWalk(points[i-1],points[i],{probeStep:(a,b)=>{const y=surface(b.x,b.z,a.y),point=hitsFurniture(e,b.x,b.z,y,ACTOR_BODY),swept=segmentHitsFurniture(e,a,{...b,y},(x,z)=>surface(x,z,a.y),ACTOR_BODY),water=hitsUnbridgedWater(e,b.x,b.z,y),solids=point?e.furnitureIndex.query(b.x-1,b.z-1,b.x+1,b.z+1).filter(o=>hitsFurniture({furniture:[o]},b.x,b.z,y,ACTOR_BODY)).slice(0,4).map(o=>({id:o.spaceId??o.id,kind:o.kind})):[];return{y,blocked:point||swept||water,reason:JSON.stringify({point,swept,water,solids,position:{...b,y}})};}});
    assert.equal(result.allowed,true,JSON.stringify({id:path.id,reverse,i,result}));
   }
  }
  e.walkSurfaceIndex.dispose();kit.dispose();
 }
});

test('court ownership retains the full source site and one shared datum per peer landing',()=>{
 for(const id of ['lushan-courts','yunlu-courts']){const s=SCENIC_COMPOUNDS.sites.find(s=>s.id===id);assert.ok(s.claims.court.sourceSiteRegion.polygon.length>4);assert.equal(s.claims.court.sharedPeerLanding,true);const {e,kit,sites}=assemble(s.owner),hall=sites.find(p=>p.sourceKeys.includes(s.peerLandings[0].sourceKey));assert.equal(hall.platform.topY,s.peerLandings[0].floorY);assert.equal(hall.port.sharedApproach,true);assert.equal(e.walkConnections.some(p=>p.id===hall.id+':entry-route'),false,'shared entrance has only one stair producer');assert.equal(hall.port.side,'south');e.walkSurfaceIndex.dispose();kit.dispose();}
});
