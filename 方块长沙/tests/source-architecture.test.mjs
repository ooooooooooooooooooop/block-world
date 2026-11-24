import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {createHash} from 'node:crypto';import * as THREE from 'three';
import {SCENIC_COMPOUNDS,compoundSitesForEntry} from '../src/scenic-compounds.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';import {heritageSitesForEntry} from '../src/heritage-sites.mjs';
import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';import {sampleBaseTerrain,sampleTerrain} from '../src/world.mjs';
import {regionContains} from '../src/surface-openings.mjs';import {createPlaceBindings,surfacePlaceBinding} from '../src/place-bindings.mjs';
import {hitsFurniture,segmentHitsFurniture,hitsUnbridgedWater} from '../src/world.mjs';import {createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';import {traceWalk} from '../src/walk-trace.mjs';import {ACTOR_BODY} from '../src/actor-motion.mjs';import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
const json=p=>JSON.parse(fs.readFileSync(p)),pois=json('data/pois.json').records,sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function entry(key){const data=json('data/chunks/'+key+'.json'),e={...data,key,originX:data.ix*1024,originZ:data.iz*1024,group:new THREE.Group(),furniture:[],pedestrianPaths:[{id:'existing-natural-route'}]};e.group.position.set(e.originX,0,e.originZ);const sites=heritageSitesForEntry(e,data,pois,(x,z)=>sampleBaseTerrain(e,x,z));e.siteGrading=createSiteGrading(heritageGradingFields(sites,data),e,(x,z)=>sampleBaseTerrain(e,x,z));return{e,data,sites};}
test('source-compound data retains exact source holes and current terrain/compiler dependencies',()=>{
 assert.equal(SCENIC_COMPOUNDS.sites.length,44);const a=SCENIC_COMPOUNDS.sites.find(s=>s.id==='academy-axis'),source=json('data/chunks/-7_1.json').buildings.find(b=>b.assetSource.key==='relation/21144307');assert.deepEqual(a.sourceRegion.holes,source.holes);assert.equal(a.sourceCourtyardCount,6);assert.equal(a.floors.length,4);
 for(const [p,h]of Object.entries(SCENIC_COMPOUNDS.inputChunks))assert.equal(sha(p),h);assert.equal(sha('scripts/compile_scenic_architecture.py'),SCENIC_COMPOUNDS.compilerSha256);
 const eye=SCENIC_COMPOUNDS.sites.find(s=>s.id==='summit-eye');assert.equal(eye.heightMeters,88);assert.equal(eye.extras[0].viewFloor,45);assert.equal(eye.claims.selected.observationAltitude,324.5);assert.equal(eye.claims.rawSourceHeight,6);
});

test('the Changsha L-plan villa keeps its flat main roof, pitched wing and turret within the exterior cap',()=>{
 const s=SCENIC_COMPOUNDS.sites.find(s=>s.id==='isle-tang'),f=s.frame,x=f.centre[0]+f.u[0]*5-f.v[0],z=f.centre[1]+f.u[1]*5-f.v[1];
 assert.ok(s.roofs.some(r=>r.role==='stone'&&r.from===r.to&&regionContains(r.region,x,z)),'Official main roof is flat');assert.ok(s.roofs.some(r=>r.role==='roof'&&r.to-r.from>2),'Wing retains its separate pitched roof');
 assert.ok(s.topY>=s.extras[0].bottom+s.extras[0].height);for(const id of ['isle-mobil','isle-customs'])assert.ok(SCENIC_COMPOUNDS.sites.find(s=>s.id===id).roofs.some(r=>r.role==='stone'&&r.from===r.to),'An intermediate balcony is not another pitched tiled roof');
});
test('six academy courtyard centres remain outside source roof occupation',()=>{
 const a=SCENIC_COMPOUNDS.sites.find(s=>s.id==='academy-axis');for(const hole of a.sourceRegion.holes){const points=hole.slice(0,-1),x=points.reduce((n,p)=>n+p[0],0)/points.length,z=points.reduce((n,p)=>n+p[1],0)/points.length;if(!regionContains({polygon:hole},x,z))continue;assert.equal(a.roofs.some(r=>regionContains(r.region,x,z)),false,'roof must not fill the real courtyard');}
 assert.ok(a.stairs.length>=3);assert.ok(a.paths[0].points.some(p=>p.level==='floor-0'));assert.ok(a.paths[0].points.some(p=>p.level==='floor-3'));
});
test('canonical cross-tile building has one render owner and one shared grading datum',()=>{
 const a=entry('-5_-1'),b=entry('-4_-1'),sa=compoundSitesForEntry(a.e).find(s=>s.id==='isle-gongji'),sb=compoundSitesForEntry(b.e).find(s=>s.id==='isle-gongji');assert.equal(sa.renderOwner,true);assert.equal(sb.renderOwner,false);assert.deepEqual(sa.sourceRegion,sb.sourceRegion);assert.equal(sa.baseY,sb.baseY);
 for(const z of [-409,-403,-397])assert.ok(Math.abs(a.e.siteGrading.sample(-4096,z)-b.e.siteGrading.sample(-4096,z))<1e-6);
 assert.throws(()=>createSiteGrading([{id:'unscoped',targetY:1,blend:4,regions:[sa.sourceRegion]}],b.e,()=>0),/declared source owner/);
});
test('common assembly reserves its own navigation paths without removing existing natural citizen routes',()=>{
 const {e,sites}=entry('-5_0'),kit=createHeritageKit({signs:false}),site=sites.find(s=>s.id==='isle-mobil');kit.assemble(site,e,(x,z)=>sampleTerrain(e,x,z));assert.deepEqual(e.pedestrianPaths.map(p=>p.id),['existing-natural-route']);assert.ok(e.navigationPaths.some(p=>p.id===site.id+':entry'));assert.ok(e.walkConnections.some(p=>p.anchorRole==='entrance'));kit.dispose();
});
test('a library source floor can retain identity without becoming a public arrival',()=>{
 const p=pois.find(p=>p.id==='osm-way-1544638586'),b=createPlaceBindings([p]),objectId=b.get(p).objectId,place={objectId,spaceId:'library',levelRef:{sourceLevel:'floor'},public:false};assert.deepEqual(b.arrivals({x:1,y:2,z:3},{place,canReach:()=>true}),[]);
 assert.equal(surfacePlaceBinding({placeName:'御书楼',objectId,spaceId:'library',level:'floor',public:false}).public,false);
});

test('the complete academy flight clears its real roof and meets adjoining floors in both directions',()=>{
 const {e,sites}=entry('-7_1'),kit=createHeritageKit({signs:false});for(const s of sites.filter(s=>s.shape==='source-compound'&&s.renderOwner))e.group.add(kit.assemble(s,e,(x,z)=>sampleTerrain(e,x,z)).group);
 e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture.push(...e.walkSurfaceIndex.obstacles);e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);
 const surface=(x,z,y)=>walkSurfaceAt([e],x,z,y)?.y??sampleTerrain(e,x,z),flights=e.walkConnections.filter(p=>/^academy-axis:axis-steps-/.test(p.id));assert.equal(flights.length,3);
 const check=(p,label)=>{const result=traceWalk(p[0],p[1],{probeStep:(a,b)=>{const y=surface(b.x,b.z,a.y),blocked=hitsFurniture(e,b.x,b.z,y,ACTOR_BODY)||segmentHitsFurniture(e,a,{...b,y},(x,z)=>surface(x,z,a.y),ACTOR_BODY);return{y,blocked};}});assert.equal(result.allowed,true,label+JSON.stringify(result));};
 for(const flight of flights)for(const reverse of [false,true])check(reverse?[...flight.points].reverse():flight.points,flight.id+' '+(reverse?'descending':'ascending'));
 const left=e.walkConnections.find(p=>p.id==='academy-hexi:entry'),right=e.walkConnections.find(p=>p.id==='academy-hexi:entry-1');check([left.points[0],right.points[0]],'Two open-stage public approaches meet outside the flight rails');
 e.walkSurfaceIndex.dispose();kit.dispose();
});

test('a waterside public bridge clears columns and guards in both directions while keeping the pond',()=>{
 const {e,sites,data}=entry('-7_1'),kit=createHeritageKit({signs:false}),s=sites.find(s=>s.id==='academy-chuixiang');assert.ok(s);
 const assembled=kit.assemble(s,e,(x,z)=>sampleTerrain(e,x,z));e.group.add(assembled.group);e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture.push(...e.walkSurfaceIndex.obstacles);e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);
 const path=e.walkConnections.find(p=>p.id===s.id+':bridge-entry');assert.ok(path);assert.equal(path.anchorRole,'entrance');
 const surface=(x,z,y)=>walkSurfaceAt([e],x,z,y)?.y??sampleTerrain(e,x,z);
 for(const reverse of [false,true]){const points=reverse?[...path.points].reverse():path.points;for(let i=1;i<points.length;i++){
  const result=traceWalk(points[i-1],points[i],{probeStep:(a,b)=>{const y=surface(b.x,b.z,a.y);return{y,blocked:hitsUnbridgedWater(e,b.x,b.z,y)||hitsFurniture(e,b.x,b.z,y,ACTOR_BODY)||segmentHitsFurniture(e,a,{...b,y},(x,z)=>surface(x,z,a.y),ACTOR_BODY)};}});assert.equal(result.allowed,true,JSON.stringify(result));
 }}
 const pool=data.water.find(w=>w.sourceKey==='way/1557932308'),leafBatch=assembled.group.getObjectByName(s.id+':pond-leaves');assert.ok(leafBatch.count>100);
 const extra=s.extras.find(e=>e.kind==='pond-leaves');for(const leaf of extra.leaves){assert.ok(regionContains(pool,...leaf.point));assert.ok(leaf.y>pool.surface.level);assert.ok(leaf.y<s.baseY);}
 assert.equal(s.shells.every(shell=>shell.role==='stone'),true,'Pavilion has no occupied wall shell');assert.equal(s.columns.length,6);assert.equal(s.roofs[0].region.polygon.length,7);
 const bridge=path.points[1],inner=path.points.at(-1),mid={x:(bridge.x+inner.x)/2,z:(bridge.z+inner.z)/2};assert.ok(walkSurfaceAt([e],mid.x,mid.z,s.baseY));assert.ok(regionContains(pool,mid.x,mid.z),'Bridge passes above the unchanged source pond');
 e.walkSurfaceIndex.dispose();kit.dispose();
});
