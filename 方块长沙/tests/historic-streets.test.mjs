import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {SCENIC_COMPOUNDS,compoundRoadProfile} from '../src/scenic-compounds.mjs';import {roadCrossSection,roadPedestrianLayout} from '../src/road-sections.mjs';import {regionContains} from '../src/surface-openings.mjs';
import * as THREE from 'three';
import {createStreetscapeKit} from '../src/streetscape-details.mjs';
import {fitTaipingNorthGate,memorialFacadesForEntry} from '../src/heritage-sites.mjs';
import {compoundSitesForEntry} from '../src/scenic-compounds.mjs';
import {disposeTree,segmentHitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {BIKE_BODY} from '../src/bike-motion.mjs';
const input=JSON.parse(fs.readFileSync('data/authoring/historic-streets-r131/layout.json')),sites=SCENIC_COMPOUNDS.sites,street=id=>sites.find(s=>s.id===id),raw=k=>JSON.parse(fs.readFileSync('data/chunks/'+k+'.json'));
test('historic street instances retain all exact source footprints and separate point from district identity',()=>{
 for(const id of ['taiping-historic-street','jiayi-front','chaozong-historic-street']){const s=street(id);assert.ok(s);assert.equal(s.publicInterior,false);for(const key of s.sourceKeys){const b=input.sourceBuildings[key],source=b.sourceFootprint??b;assert.ok(source);const map=s.buildingRegions.find(r=>r.polygon.length===source.polygon.length&&r.polygon.every((p,i)=>Math.hypot(p[0]-source.polygon[i][0],p[1]-source.polygon[i][1])<.000001));assert.ok(map,key);}}
 const j=street('jiayi-front');assert.equal(j.objectId,'osm:node/8263101817');assert.equal(j.sourceKeys.length,1);assert.ok(regionContains(j.sourceRegion,-3300.104,435.095));assert.equal(street('taiping-historic-street').objectId,'osm:way/445814171');assert.equal(street('chaozong-historic-street').objectId,'osm:way/185145060');
});
test('authored street width and stone surface enter the same road cross section without source mutation',()=>{
 for(const [chunk,id,width]of [['-4_0','445814171',7],['-4_-1','185145060',9],['-3_-1','185145060',9]]){const source=raw(chunk).roads.find(r=>r.id===id),before=structuredClone(source),road=compoundRoadProfile(source),section=roadCrossSection(road);assert.equal(section.width,width);assert.equal(section.bands[0].profile.texture,'paving');assert.equal(road.surface,'sett');assert.deepEqual(source,before);assert.deepEqual(road.sourceClaims.widthProvenance,source.widthProvenance);assert.equal(road.widthProvenance.independentMeasurement,false);}
 const profiled=compoundRoadProfile(raw('-4_0').roads.find(r=>r.id==='445814171'));assert.equal(roadCrossSection(profiled).bands[0].profile.basis,'reference-street-profile');
 const untouched=raw('-4_0').roads.find(r=>r.id!=='445814171'&&!input.sourceObjects.some(s=>s.key==='way/'+r.id));assert.equal(compoundRoadProfile(untouched),untouched);
});
test('north stone gate has no wall or column across its central full-body entrance',()=>{
 const s=street('taiping-historic-street'),f=s.claims.gate.frame,y=s.baseY+1.7,point=(u,v)=>[f.centre[0]+f.u[0]*u+f.v[0]*v,f.centre[1]+f.u[1]*u+f.v[1]*v];
 for(let u=-2.7;u<2.8;u+=.2)for(let v=-2;v<2.1;v+=.2){const p=point(u,v);assert.ok(!s.shells.some(w=>w.from<y&&w.to>y&&w.regions.some(r=>regionContains(r,...p))));assert.ok(!s.columns.some(c=>c.from<y&&c.to>y&&Math.hypot(c.point[0]-p[0],c.point[1]-p[1])<c.radius+.4));}
 assert.equal(s.claims.gate.key,'way/1382705166');assert.equal(s.roofs.filter(r=>r.sourceKey==='way/1382705166').length,3);
});
test('church reconstruction has three visual window bands and one ground datum, with no invented tower or upper access',()=>{
 const s=street('chaozong-historic-street'),c=s.claims.church;assert.equal(c.sourceKey,'way/1262659651');assert.equal(c.visualLevels,3);assert.equal(c.publicUpperFloors,0);assert.equal(s.floors.filter(f=>f.id==='church-ground').length,1);assert.ok(s.roofs.some(r=>r.sourceKey===c.sourceKey&&r.ridge));assert.ok(s.paths.find(p=>p.id==='church-threshold').points.every(p=>p.outdoor));assert.ok(!s.extras.length);
});
test('both source street endpoints are independently public entrances and the memorial screen overrides house windows',()=>{
 for(const id of['taiping-historic-street','chaozong-historic-street']){const s=street(id),main=s.paths[0],opposite=s.paths.find(p=>p.id==='opposite-main-entrance');assert.equal(main.role,'entrance');assert.equal(opposite.role,'entrance');assert.deepEqual(opposite.points[0].point,main.points.at(-1).point);assert.ok(opposite.points.every(p=>p.outdoor));}
 const s=street('jiayi-front'),front=Math.min(...s.sourceRegion.polygon.map(p=>p[0]));assert.ok(s.windows.every(w=>w.point[0]>front+1||w.role==='wood'&&w.width===3.9));assert.ok(s.roofs.some(r=>r.id==='jiayi-door-cap'&&r.profile));assert.equal(s.floors.length,1);
 const z=street('chaozong-historic-street').paths.find(p=>p.sourceKey==='way/1523744481'),source=input.sourceObjects.find(p=>p.key===z.sourceKey);assert.equal(z.sourceDirection,'reversed-to-main-street');assert.deepEqual(z.points.map(p=>p.point),source.polygon.slice().reverse());
});

test('four historic gates and two labelled façades share three batches with warm lantern glow',()=>{
 const kit=createStreetscapeKit({surfaces:{texture:()=>null},createMaterial:color=>new THREE.MeshLambertMaterial({color})});
 const ownerRoads={'-4_0':'184960645','-4_-1':'1523744469','-3_1':'185008691'};
 const results=Object.entries(ownerRoads).map(([key,id])=>{
  const [ix,iz]=key.split('_').map(Number),data=raw(key),heightAt=()=>53.5;
  const source=data.roads.find(r=>r.id===id);
  const entry={key,originX:ix*1024,originZ:iz*1024,terrain:{size:1024},group:new THREE.Group(),
   roads:[{...source,kind:'footway',crossSection:roadCrossSection(source),points:source.points.map(([x,y,z])=>({x,y,z}))}]};
  entry.heritageSites=compoundSitesForEntry(entry);
  const taipingSite=entry.heritageSites.find(s=>s.id==='taiping-historic-street');
  const origSignY=taipingSite?.signs?.[0]?.y;
  const taipingGate=fitTaipingNorthGate(entry,heightAt);
  if(taipingGate&&taipingSite?.signs?.length){
   assert.ok(taipingGate.lift>0);
   assert.ok(Math.abs(taipingSite.signs[0].y-(origSignY+taipingGate.lift))<1e-6,'Taiping gate sign must lift with beam');
  }
  const memorials=memorialFacadesForEntry(entry,data.buildings,heightAt);
  return kit.buildChunkDetails(entry,{heightAt,taipingGate,memorials}).historic;
 });
 const gates=results.flatMap(r=>r.gates),memorials=results.flatMap(r=>r.memorials);
 assert.equal(gates.length,4);
 assert.equal(results.reduce((n,r)=>n+r.drawCalls,0),6);
 for(const r of results){
  assert.ok(r.eaveMesh,'each chunk with a non-reused gate should emit one historic-gate-eave mesh');
  assert.equal(r.eaveMesh.name,'historic-gate-eave');
  assert.equal(r.eaveMesh.material.userData.worldShared,true);
  assert.deepEqual(r.eaveMesh.raycast(),undefined);
 }
 for(const gate of gates){
  if(gate.reused){
   assert.equal(gate.eave,false);
  }else{
   assert.equal(gate.eave,true);
   assert.ok(gate.itemCount>=40,`expected >= 40 items for ${gate.name}, got ${gate.itemCount}`);
  }
  assert.ok(gate.lowest>=gate.floor+3.48,`expected lowest >= floor+3.48 for ${gate.name}`);
 }
 assert.deepEqual(memorials.map(m=>m.sourceKey).sort(),['way/1527129546','way/1561869870']);
 assert.ok(memorials.every(m=>m.estimated&&m.curated&&m.description&&m.spots.length));
 const material=results[0].mesh.material;
 for(const {mesh,colliders,gates} of results){
  assert.equal(mesh.material,material);
  assert.ok(mesh.userData.estimated&&mesh.userData.curated);
  mesh.parent.traverse(child=>assert.ok(!child.isPointLight));
  const transform=new THREE.Matrix4(),position=new THREE.Vector3(),rotation=new THREE.Quaternion(),scale=new THREE.Vector3();
  const glow=mesh.geometry.getAttribute('lanternGlow');
  const lanternBottom=Array.from(glow.array.keys()).filter(i=>glow.getX(i)>0).map(i=>{
   mesh.getMatrixAt(i,transform);
   transform.decompose(position,rotation,scale);
   return position.y-scale.y/2;
  });
  assert.ok(Math.min(...lanternBottom)>=53.5+3.2);
  for(const gate of gates){
   assert.ok(gate.clearance>=3.2&&gate.estimated&&gate.curated);
   const {x,z,ux,uz}=gate.span;
   const from={x:x-uz*2,y:gate.floor,z:z+ux*2},to={x:x+uz*2,y:gate.floor,z:z-ux*2};
   for(const body of [ACTOR_BODY,BIKE_BODY]){
    assert.equal(segmentHitsFurniture({furniture:colliders},from,to,null,body),false);
    for(const foot of gate.feet){
     assert.equal(segmentHitsFurniture({furniture:colliders},foot,foot,null,body),true);
    }
   }
  }
 }
 assert.deepEqual([...new Set(results[0].mesh.geometry.getAttribute('memorialLabel').array)].sort(),[0,1,2,3]);
 assert.deepEqual([...new Set(results[1].mesh.geometry.getAttribute('memorialLabel').array)].sort(),[0,4]);
 assert.deepEqual([...new Set(results[2].mesh.geometry.getAttribute('memorialLabel').array)].sort(),[0,5]);
 const glowCounts=results.map(r=>{
  const g=r.mesh.geometry.getAttribute('lanternGlow');
  return Array.from(g.array).filter(v=>v>0).length;
 });
 assert.deepEqual(glowCounts,[30,10,10]);
 const colliderCounts=results.map(r=>r.colliders.length);
 assert.deepEqual(colliderCounts,[2,2,2]);
 const sample=(a,b,weight)=>kit.setLightingSample({time:a,pmrem:{a,b,weight}});
 sample('day','sunset',0);assert.equal(material.emissiveIntensity,0);
 sample('day','sunset',.5);assert.equal(material.emissiveIntensity,.16);
 sample('sunset','night',.5);assert.equal(material.emissiveIntensity,.55);
 sample('night','day',0);assert.equal(material.emissiveIntensity,.78);
 let materialDisposals=0,eaveMaterialDisposals=0,meshDisposals=0,eaveGeoDisposals=0;
 material.addEventListener('dispose',()=>materialDisposals++);
 results[0].eaveMesh.material.addEventListener('dispose',()=>eaveMaterialDisposals++);
 for(const {mesh,eaveMesh} of results){
  mesh.addEventListener('dispose',()=>meshDisposals++);
  eaveMesh.geometry.addEventListener('dispose',()=>eaveGeoDisposals++);
  const group=mesh.parent;
  group.removeFromParent();
  disposeTree(group);
 }
 assert.equal(meshDisposals,3);
 assert.equal(eaveGeoDisposals,3);
 assert.equal(materialDisposals,0);
 assert.equal(eaveMaterialDisposals,0);
 kit.dispose();
 assert.equal(materialDisposals,1);
 assert.equal(eaveMaterialDisposals,1);
});
