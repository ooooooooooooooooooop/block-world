import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {SCENIC_COMPOUNDS} from '../src/scenic-compounds-data.mjs';
import {fitTaipingNorthGate} from '../src/heritage-sites.mjs';
import {assembleSourceArchitecture} from '../src/source-architecture.mjs';

const source=SCENIC_COMPOUNDS.sites.find(s=>s.id==='taiping-historic-street');
const key='way/1382705166';
function build(floor,edit=()=>{}){
 const site=structuredClone(source),heightAt=()=>floor;
 const entry={key:site.owner,originX:-4096,originZ:0,heritageSites:[site],pedestrianPaths:[]};
 const fit=fitTaipingNorthGate(entry,heightAt);
 // Retain the actual fitted gate and omit unrelated street blocks.
 site.shells=site.shells.filter(s=>s.sourceKey===key);
 site.roofs=site.roofs.filter(r=>r.sourceKey===key);
 site.columns=site.columns.filter(c=>c.sourceKey===key);
 site.windows=[];site.extras=[];site.groundApproaches=[];
 for(const floor of site.floors)floor.regions=[];
 edit(site);
 const material=(_,role,light)=>new THREE.MeshStandardMaterial({name:role,userData:{light}});
 const {group,gateRoot,evidence}=assembleSourceArchitecture(site,entry,{heightAt,material,signs:false,profile:{roofThickness:.2}});
 const trim=[],solids=[];
 for(const root of [group,gateRoot])root?.traverse(m=>{
  assert.ok(!m.isPointLight);
  if(m.name.includes(':north-gate-'))trim.push(m);
  if(m.userData.walkSolid)solids.push([m.name,m.userData.walkSolid,new THREE.Box3().setFromObject(m)]);
 });
 return {fit,gateRoot,evidence,trim,solids};
}

test('north gate owns four opaque details with one eave material and unchanged solids',()=>{
 const {gateRoot,evidence,trim,solids}=build(53.5);
 const baseline=build(53.5,s=>{delete s.claims.gate;});
 assert.equal(gateRoot.userData.sourceComponent.objectId,'osm:'+key);
 assert.deepEqual(trim.map(m=>m.name.split(':north-gate-')[1]),['shadow','gilt','plaque-backing','eave']);
 assert.equal(evidence.components,baseline.evidence.components+4);
 assert.deepEqual(trim.map(m=>m.material.userData.light),[null,null,null,'eave']);
 for(const m of trim){
  assert.equal(m.parent,gateRoot);
  assert.equal(m.material.transparent,false);
  assert.ok(!m.userData.walkSolid&&!m.userData.walkSurface);
 }
 assert.ok(solids.length>0);
 assert.deepEqual(solids,baseline.solids);
});

test('all details follow the fitted beam above the original central opening',()=>{
 const low=build(source.baseY),high=build(53.5);
 assert.equal(low.fit.lift,0);
 assert.ok(Math.abs(high.fit.lift-3.421519)<1e-6);
 const centre=source.claims.gate.frame.centre;
 const beams=high.solids.map(([, ,box])=>box).filter(box=>
  box.min.x<centre[0]+4096&&box.max.x>centre[0]+4096&&
  box.min.z<centre[1]&&box.max.z>centre[1]);
 assert.ok(Math.abs(Math.min(...beams.map(b=>b.min.y))-high.fit.floor-4.58)<1e-5);
 assert.equal(high.trim.length,4);
 for(const [i,m] of high.trim.entries()){
  assert.ok(Math.abs(m.position.y-low.trim[i].position.y-high.fit.lift)<1e-6);
  assert.ok(new THREE.Box3().setFromObject(m).min.y>=high.fit.beamBottom);
 }
});

test('unrelated sites and missing or mismatched source bindings skip all trim',()=>{
 for(const edit of [
  s=>{s.id='jiayi-front';},s=>{delete s.independentGate;},
  s=>{s.independentGate.sourceKey='way/other';},s=>{delete s.claims.gate;},
  s=>{delete s.signs[0].sourceKey;},s=>{for(const b of s.shells)delete b.sourceKey;},
 ])assert.equal(build(53.5,edit).trim.length,0);
});
