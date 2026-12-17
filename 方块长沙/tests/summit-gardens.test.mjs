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
test('galleries and the modern station retain source identity, footprint and original cable alignment',()=>{
 for(const [p,h]of Object.entries(SCENIC_COMPOUNDS.inputAuthoring))assert.equal(createHash('sha256').update(fs.readFileSync(p)).digest('hex'),h);
 for(const id of['summit-gallery','academy-stele-gallery','academy-garden-hall','summit-cable-station']){const s=SCENIC_COMPOUNDS.sites.find(s=>s.id===id);assert.ok(s);assert.ok(s.sourceKeys.length);assert.ok(s.claims.decision.includes('estimates'));assert.ok(s.paths.length);}
 const stele=SCENIC_COMPOUNDS.sites.find(s=>s.id==='academy-stele-gallery');assert.equal(stele.floors.length,4);assert.equal(stele.claims.tangStele.totalHeightMetres,4.1);assert.equal(stele.entryGroups[0].level,'gallery-3');
 const station=SCENIC_COMPOUNDS.sites.find(s=>s.id==='summit-cable-station'),raw=json('data/authoring/summit-gardens-r122/aerialway-source.json').ways.find(w=>w.sourceKey==='way/390176560');assert.deepEqual(station.claims.cable.nativeWorldEndpoints,raw.world);assert.equal(station.claims.cable.displayedApproachSpanMetres,225);assert.equal(station.extras[0].cabins,6);
 assert.ok(SCENIC_COMPOUNDS.sites.find(s=>s.id==='summit-gallery').columns.length>=16,'An open roof must retain its two physical support rows outside the reserved lane');
});
test('all new gallery lanes and exterior entries have real bidirectional body support and clear solids',()=>{
 for(const key of['-7_1','-7_0']){
  const {e,kit}=assemble(key),paths=e.walkConnections.filter(p=>['summit-gallery:','academy-stele-gallery:','summit-cable-station:','academy-fengyu:'].some(id=>p.id.startsWith(id)));assert.ok(paths.length>0);
  const surface=(x,z,y)=>walkSurfaceAt([e],x,z,y)?.y??sampleTerrain(e,x,z);
  for(const path of paths)for(const reverse of[false,true]){const points=reverse?[...path.points].reverse():path.points;
   for(let i=1;i<points.length;i++){
    const result=traceWalk(points[i-1],points[i],{probeStep:(a,b)=>{const y=surface(b.x,b.z,a.y),point=hitsFurniture(e,b.x,b.z,y,ACTOR_BODY),swept=segmentHitsFurniture(e,a,{...b,y},(x,z)=>surface(x,z,a.y),ACTOR_BODY),water=hitsUnbridgedWater(e,b.x,b.z,y),solids=point?e.furnitureIndex.query(b.x-1,b.z-1,b.x+1,b.z+1).filter(o=>hitsFurniture({furniture:[o]},b.x,b.z,y,ACTOR_BODY)).slice(0,4).map(o=>({id:o.spaceId??o.id,kind:o.kind})):[];return{y,blocked:point||swept||water,reason:JSON.stringify({point,swept,water,solids,position:{...b,y}})};}});
    assert.equal(result.allowed,true,JSON.stringify({id:path.id,reverse,i,result}));
   }
  }
  for(const path of paths.filter(p=>p.id.endsWith('gallery-tour')))for(const p of path.points)assert.ok(walkFootprintFits([e],p.x,p.z,p.y,ACTOR_BODY.radius+ACTOR_BODY.gap/2,{maxStep:.2}),path.id+' full body contact');
  for(const c of e.circulations.filter(c=>c.id.includes('summit-gallery')||c.id.includes('stele-gallery'))){const names=c.stairs.map(s=>s.id);assert.equal(new Set(names).size,names.length,'entry groups must not create duplicate automatic flights');}
  e.walkSurfaceIndex.dispose();kit.dispose();
 }
});
test('explicit entry landing changes follow their named floor, and invalid landing references are rejected',()=>{
 const {e,kit,sites}=assemble('-7_1'),s=sites.find(s=>s.id==='summit-gallery');
 const east=e.walkConnections.find(p=>p.id==='summit-gallery:east-entry'),west=e.walkConnections.find(p=>p.id==='summit-gallery:west-entry');assert.ok(east&&west);assert.equal(east.points.at(-1).level,'gallery-1');assert.equal(west.points.at(-1).level,'gallery-0');assert.ok(Math.abs(east.points.at(-1).y-west.points.at(-1).y)>.5);
 const bad={...s,entryGroups:[{...s.entryGroups[0],level:'missing-floor'}]};assert.throws(()=>kit.assemble(bad,{...e,group:new THREE.Group()},()=>290),/no named landing/);
 e.walkSurfaceIndex.dispose();kit.dispose();
});
test('actual compound roots register against the full POI registry without merging a child into its parent',()=>{
 const bindings=createPlaceBindings(pois);for(const key of['-7_1','-7_0']){const {e,kit}=assemble(key);e.group.traverse(root=>{const h=root.userData.heritage;if(h)bindings.register({objectId:h.objectId,name:h.name,poiIds:[h.poiId],sourceKeys:h.sourceKeys,kind:'heritage'},root,{owner:key});});e.walkSurfaceIndex.dispose();kit.dispose();}
 assert.equal(bindings.get('osm-node-4394565692').objectId,'osm:node/4394565692');assert.equal(bindings.get('osm-node-4810794223').objectId,'osm:node/4810794223');
 assert.equal(bindings.get('cs-prd-4612f9c845').objectId,'osm:way/272516791');assert.equal(bindings.get('scene:osm:way/1544638597').objectId,'osm:way/1544638597');
});
test('garden landscape fields retain their source place while a metre offset positions the subspace',()=>{
 const e={originX:-7168,originZ:1024,terrain:{size:1024}},s=landscapeSitesForEntry(pois,e).find(s=>s.id==='academy-garden-context'),p=pois.find(p=>p.id==='cs-prd-4612f9c845');assert.ok(s);assert.equal(s.poiId,p.id);assert.deepEqual(s.centre,{x:p.world.x+20,z:p.world.z+60});
 const original=LANDSCAPE_SITES.find(s=>s.id==='aiwan-context'),a=landscapeSitesForEntry(pois,e,{recipes:[original]})[0],anchor=pois.find(p=>p.position?.osmId===4394591392);assert.deepEqual(a.centre,{x:anchor.world.x,z:anchor.world.z});
 assert.throws(()=>landscapeSitesForEntry(pois,e,{recipes:[{...original,offset:[NaN,0]}]}),/Invalid landscape anchor/);
});
test('vegetation occupation includes a source building body even when only its exterior floor is public',()=>{
 const {e,kit,sites}=assemble('-7_0'),s=sites.find(s=>s.id==='summit-cable-station'),[x,z]=s.frame.centre;assert.equal(s.floors.some(f=>f.regions.some(r=>regionContains(r,x,z))),false);assert.ok(e.heritageFootprints.some(r=>regionContains(r,x,z)),'Station body must reserve cover proxies and planting, independently of walkable floor extent');e.walkSurfaceIndex.dispose();kit.dispose();
});
test('every retained gallery column meets its actual generated roof profile across different floor levels',()=>{
 for(const s of SCENIC_COMPOUNDS.sites.filter(s=>s.claims.gallery))for(const c of s.columns){const caps=s.roofs.filter(r=>regionContains(r.region,...c.point)).map(r=>r.from+(r.to-r.from)*Math.min(1,Math.max(0,-regionClearance(r.region,...c.point))/r.halfSpan)**1.35);assert.ok(caps.length);assert.ok(Math.abs(c.to-Math.min(...caps)-.05)<1e-6,s.id+' continuous roof support');}
});

test('Fengyu uses the documented open stone-column thatched pavilion with a genuine pond and bank approach',()=>{
 const s=SCENIC_COMPOUNDS.sites.find(s=>s.id==='academy-fengyu');assert.equal(s.objectId,'osm:way/1544616076');assert.equal(s.columns.length,6);assert.ok(s.columns.every(c=>c.role==='stone'));assert.equal(s.roofs[0].role,'thatch');assert.equal(s.roofs[0].region.polygon.length,33);assert.equal(s.claims.garden.waterSourceKey,'way/1544616075');assert.equal(s.claims.garden.bridgeRoadSourceKey,'way/1557932320');
});

test('radial thatched cap preserves the exact apex, upward faces and contact of its supporting stone columns',()=>{
 const s=SCENIC_COMPOUNDS.sites.find(s=>s.id==='academy-fengyu'),r=s.roofs[0],g=radialRoofCap(r,{originX:-7168,originZ:1024}),p=g.attributes.position,n=g.attributes.normal;assert.ok(Math.abs(Math.max(...Array.from({length:p.count},(_,i)=>p.getY(i)))-r.to)<.00001);assert.ok(Array.from({length:n.count},(_,i)=>n.getY(i)).every(y=>y>0));const radius=Math.hypot(r.region.polygon[0][0]-r.radialCentre[0],r.region.polygon[0][1]-r.radialCentre[1]);for(const c of s.columns){const d=Math.hypot(c.point[0]-r.radialCentre[0],c.point[1]-r.radialCentre[1]),roofY=r.from+(r.to-r.from)*(1-d/radius);assert.ok(roofY-c.to>=.09&&roofY-c.to<.12);}g.dispose();
});
