import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {SCENIC_DATA,prepareScenicRoutes,registerScenicPlaces,scenicDestination} from '../src/scenic-routes.mjs';
import {SCENIC_HERITAGE_BINDINGS,scenicHeritageSites} from '../src/scenic-sites.mjs';
import {createPlaceBindings} from '../src/place-bindings.mjs';
import {heritageSitesForEntry,heritageBindingForPoi} from '../src/heritage-sites.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {createWalkSurfaceIndex,walkFootprintFits} from '../src/walk-spaces.mjs';
import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {sampleBaseTerrain,hitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {resolveHeritageTerrainPort} from '../src/heritage-precinct.mjs';
const json=p=>JSON.parse(readFileSync(p));
const pois=json('data/pois.json').records;
test('whole-place source lines retain every native graph edge, source node and metre elevation',()=>{
 assert.equal(createHash('sha256').update(readFileSync('data/graph.json')).digest('hex'),SCENIC_DATA.graphSha256);
 const graph=json('data/graph.json'),nodes=new Map(graph.nodes.map(n=>[n[0],n])),edges=new Set(graph.edges.flatMap(([a,b])=>[a+':'+b,b+':'+a]));
 assert.equal(SCENIC_DATA.areas.length,6);
 for(const area of SCENIC_DATA.areas){assert.ok(area.metres>(area.id==='houhu-art-park'?250:area.id==='yanghu-wetland'?800:2000));for(const leg of area.legs){
  assert.deepEqual(leg.points,leg.sourceNodeIds.map(k=>nodes.get(k).slice(1)));
  for(let i=1;i<leg.sourceNodeIds.length;i++)assert.ok(edges.has(leg.sourceNodeIds[i-1]+':'+leg.sourceNodeIds[i])||(area.sourceEdges??[]).some(e=>e.from===leg.sourceNodeIds[i-1]&&e.to===leg.sourceNodeIds[i]||e.to===leg.sourceNodeIds[i-1]&&e.from===leg.sourceNodeIds[i]),'no shortcut through water or mountain');
 }}
});
test('both whole areas register physically qualified public arrivals while child and source identity stay distinct',()=>{
 const bindings=createPlaceBindings(pois);
 for(const area of SCENIC_DATA.areas)for(const stop of area.stops){
  const entry={key:'test',originX:Math.floor(stop.world.x/1024)*1024,originZ:Math.floor(stop.world.z/1024)*1024,terrain:{size:1024}};
  prepareScenicRoutes(entry,()=>70);registerScenicPlaces(entry,bindings,()=>({y:70}));
  const hits=bindings.arrivals({...stop.world,y:70},{canReach:()=>true});assert.ok(hits.some(a=>a.poiId===area.poiId));
  const nav=scenicDestination({...pois.find(p=>p.id===area.poiId),destinationAnchorId:area.id+':'+stop.id+':arrival'},stop.world,bindings);
  assert.equal(nav.public,true);assert.equal(nav.world.y,70);assert.equal(nav.role,'observation');
 }
 const p=SCENIC_DATA.areas[0],missing=createPlaceBindings(pois),nav=scenicDestination(pois.find(x=>x.id===p.poiId),p.stops[0].world,missing);
 assert.equal(nav.public,null);assert.equal(missing.arrivals(p.stops[0].world,{canReach:()=>true}).length,0,'unloaded source navigation is not an arrived place');
});
test('sixteen current source outlines feed one physical terrace/roof factory with differing real forms',()=>{
 let count=0;const groups=new Set();
 const kit=createHeritageKit({signs:false});
 for(const key of ['-7_1','-7_2','-5_3']){
  const data=json('data/chunks/'+key+'.json'),entry={ix:data.ix,iz:data.iz,key,originX:data.ix*1024,originZ:data.iz*1024,terrain:data.terrain,group:new THREE.Group(),buildings:[]};
  const only=scenicHeritageSites(entry,data),sites=heritageSitesForEntry(entry,data,pois,()=>100).filter(s=>only.some(o=>o.id===s.id));
  for(const site of sites){
   const source=data.buildings.find(b=>b.assetSource.key===site.sourceKeys[0]);assert.deepEqual(site.platform.region.polygon,source.polygon);
   const {group,evidence}=kit.assemble(site,entry,()=>100);entry.group.add(group);assert.ok(evidence.roofs.length===1||evidence.roofs.length===2);
   assert.equal(evidence.claims.rawSourceHeight,source.height);assert.ok(evidence.dimensionsEstimated.length);groups.add(site.objectId);count++;
  }
  entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);assert.ok(entry.walkSurfaceIndex.obstacles.length>0);
 }
 assert.equal(count,16);assert.equal(groups.size,3);
 for(const b of Object.values(SCENIC_HERITAGE_BINDINGS).filter(b=>b.id!=='orange-wangjiang'))assert.equal(heritageBindingForPoi(pois.find(p=>p.id===b.poiId)).objectId,b.objectId);
 kit.dispose();
});
test('source-clear approaches also fit real terrain and tread dimensions, rather than snapping outside a steep flight rail',()=>{
 const fitted=[];
 for(const key of ['-7_1','-7_2','-5_3']){
  const data=json('data/chunks/'+key+'.json'),entry={...data,key,originX:data.ix*1024,originZ:data.iz*1024},sites=heritageSitesForEntry(entry,data,pois,(x,z)=>sampleBaseTerrain(entry,x,z));
  const grading=createSiteGrading(heritageGradingFields(sites,data),entry,(x,z)=>sampleBaseTerrain(entry,x,z));
  for(const site of sites.filter(s=>s.port?.terrainCandidates)){
   const f=resolveHeritageTerrainPort(site,(x,z)=>grading.sample(x,z));assert.ok(f.port.terrainFit.selected.tread>=.26);assert.ok(f.port.terrainFit.selected.rise>0);assert.deepEqual(f.platform.region.polygon,site.platform.region.polygon);fitted.push(f);
  }
 }
 assert.equal(fitted.length,14);assert.equal(fitted.find(s=>s.id==='lushan-temple-1546322221').port.side,'north');assert.ok(fitted.find(s=>s.id==='yunlu-palace-1545897812').port.run>6);
});
test('thirteen hall centre lines retain continuous full-body floor support between the actual wall and column feet',()=>{
 const kit=createHeritageKit({signs:false});let count=0;
 for(const key of ['-7_1','-7_2']){
  const data=json('data/chunks/'+key+'.json'),entry={key,ix:data.ix,iz:data.iz,originX:data.ix*1024,originZ:data.iz*1024,terrain:data.terrain,group:new THREE.Group()};entry.group.position.set(entry.originX,0,entry.originZ);
  const sites=heritageSitesForEntry(entry,data,pois,()=>100).filter(s=>s.shape==='enclosed-hall');
  for(const site of sites)entry.group.add(kit.assemble(site,entry,()=>100).group);
  entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);entry.furniture=entry.walkSurfaceIndex.obstacles;
  for(const original of sites){
   const site=resolveHeritageTerrainPort(original,()=>100),p=site.publicPath,y=site.platform.topY,n=Math.ceil(p.halfLength*2/.3);assert.ok(p.width>ACTOR_BODY.radius*2+ACTOR_BODY.gap);
   for(let i=0;i<=n;i++){const u=-p.halfLength+2*p.halfLength*i/n,x=site.frame.centre[0]+site.frame.u[0]*u+site.frame.v[0]*p.offset,z=site.frame.centre[1]+site.frame.u[1]*u+site.frame.v[1]*p.offset;
    assert.equal(hitsFurniture(entry,x,z,y,ACTOR_BODY),false,site.id+' column/wall occupancy');assert.equal(walkFootprintFits([entry],x,z,y,ACTOR_BODY.radius+ACTOR_BODY.gap/2,{maxStep:.2}),true,site.id+' continuous body support');
   }count++;
  }
  entry.walkSurfaceIndex.dispose();
 }
 assert.equal(count,13);kit.dispose();
});
