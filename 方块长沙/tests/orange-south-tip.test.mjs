import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {heritageGradingFields} from '../src/site-grading.mjs';
import {createSurfaceOpenings} from '../src/surface-openings.mjs';
import {precinctGroundOpenings} from '../src/heritage-precinct.mjs';
import {prepareRoadSection,roadBandGeometry} from '../src/road-sections.mjs';
import {conformGroundGeometry,terrainFootprintRange} from '../src/city-surfaces.mjs';
import {walkSurface,createWalkSurfaceIndex,walkFootprintFits,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {traceWalk} from '../src/walk-trace.mjs';
import {disposeTree,sampleBaseTerrain,roadOrTerrainHeight,carveSurfaceOpenings,hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url)));

test('the OSM south-tip objects use two ground cuts and a bidirectional physical approach',()=>{
 const data=read('chunks/-5_3.json'),pois=read('pois.json').records;
 const entry={...data,originX:-5120,originZ:3072,group:new THREE.Group()};
 entry.group.position.set(entry.originX,0,entry.originZ);
 const heightAt=(x,z)=>sampleBaseTerrain(entry,x,z);
 entry.roads=[prepareRoadSection({...data.roads.find(r=>r.id==='1353595021'),groundConforming:true,
  points:data.roads.find(r=>r.id==='1353595021').points.map(([x,,z])=>({x,y:heightAt(x,z),z}))},entry)];
 const kit=createHeritageKit({signs:false});
 const precincts=kit.prepare(entry,data,pois,sampleBaseTerrain);
 const sites=entry.heritageSites.filter(s=>s.shape==='viewpoint-platform'||s.shape==='monument-stone');
 assert.deepEqual(sites.map(s=>s.claims.key),['node/4393297493','node/4393295094','node/12669416201']);
 for(const site of sites){
  const poi=pois.find(p=>p.id===site.poiId);
  assert.deepEqual([site.name,site.x,site.z],[poi.name,poi.world.x,poi.world.z]);
  for(const [key,value] of Object.entries(site.claims.tags))assert.equal(value,poi.position.osmTags[key]);
  assert.equal(site.dimensionsEstimated.estimated,true);
  assert.ok(terrainFootprintRange(site.platform.region,entry,heightAt).minY>=site.bottom,site.id);
 }
 assert.deepEqual(heritageGradingFields(sites,data),[]);
 const openings=precinctGroundOpenings(precincts,createSurfaceOpenings([]));
 assert.equal(openings.evidence().filter(o=>o.objectId===sites[0].objectId).length,2);
 assert.ok(sites.slice(1).every(s=>!openings.at(s.x,s.z)));
 kit.decorate(entry,data,pois,sampleBaseTerrain);
 const platform=entry.heritage.find(h=>h.id==='wentian-platform');
 assert.equal(platform.rails.length,7);
 assert.equal(platform.connection.approachRoadId,'1353595021');
 assert.equal(platform.precinct.joints.length,1);
 const patch=new THREE.PlaneGeometry(40,52).rotateX(-Math.PI/2).translate(-4446-entry.originX,0,3487-entry.originZ);
 const ground=new THREE.Mesh(carveSurfaceOpenings(conformGroundGeometry(patch,entry,sampleBaseTerrain,0),entry,openings),new THREE.MeshBasicMaterial());
 entry.group.add(walkSurface(ground,{id:'test-finished-ground',footprintOnly:true}));
 const [road]=entry.roads;
 for(const band of road.crossSection.bands){
  const g=conformGroundGeometry(roadBandGeometry(road,band,entry),entry,sampleBaseTerrain,band.y);
  entry.group.add(walkSurface(new THREE.Mesh(g,new THREE.MeshBasicMaterial()),{id:'approach-road-'+band.role,footprintOnly:true}));
 }
 const index=createWalkSurfaceIndex(entry.group);
 entry.walkSurfaceIndex=index;entry.furniture.push(...index.obstacles);
 const ray=new THREE.Raycaster(),path=platform.connection.points;
 assert.ok(hitsFurniture(entry,-4453.3,3500,29.4,ACTOR_BODY));
 const floor=(x,z,y)=>walkSurfaceAt([entry],x,z,y)?.y??roadOrTerrainHeight(entry,x,z,y);
 for(const points of [path,[...path].reverse()])for(let i=1;i<points.length;i++){
  const from=points[i-1],to=points[i];
  const result=traceWalk(from,to,{spacing:.075,probeStep(previous,next){
   const {x,z}=next,y=floor(x,z,previous.y);
   assert.ok(walkFootprintFits([entry],x,z,y,.525),JSON.stringify({x,y,z}));
   assert.ok(!hitsFurniture(entry,x,z,y,ACTOR_BODY),JSON.stringify({x,y,z}));
   assert.ok(!segmentHitsFurniture(entry,previous,{x,y,z},floor,ACTOR_BODY),JSON.stringify({previous,x,y,z}));
   ray.set(new THREE.Vector3(x,y+3,z),new THREE.Vector3(0,-1,0));
   assert.ok(ray.intersectObject(entry.group,true).some(h=>Math.abs(h.point.y-y)<=.02),JSON.stringify({x,y,z}));
   return {y};
  }});
  assert.ok(result.allowed,JSON.stringify(result));
 }
 for(const x of [-4447.2,-4446.42,-4445.7]){
  assert.ok(Math.abs(floor(x,3492.609,29.4)-floor(x,3492.611,29.4))<=.02);
 }
 index.dispose();disposeTree(entry.group);kit.dispose();
});
