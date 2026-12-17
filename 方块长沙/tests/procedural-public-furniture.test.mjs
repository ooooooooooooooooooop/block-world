import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {eligibleFurnitureRoad,furnitureStations,generatePublicFurniture} from '../src/procedural-public-furniture.mjs';
import {createWalkSurfaceIndex,walkSurface} from '../src/walk-spaces.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {createSurfaceOpenings} from '../src/surface-openings.mjs';
import {disposeTree} from '../src/world.mjs';

const ring=(x,z,a,b)=>[[x,z],[a,z],[a,b],[x,b]];
function road(extra={}){
 return {id:'120',kind:'footway',width:2,stations:[0,330],sourceLength:330,
  points:[{x:25,z:125},{x:355,z:125}],...extra};
}
function generate({roads=[road()],landuse=[{kind:'park',sourceKey:'way/19',polygon:ring(0,0,400,400)}],
 water=[],decorations=[],heightAt=()=>0,openings=[],deck=null,sweepBlocked}={}){
 const entry={key:'0_0',originX:0,originZ:0,terrain:{size:400},roads,water,group:new THREE.Group(),
  groundOpenings:createSurfaceOpenings(openings),furnitureIndex:createPlanarIndex([],furnitureBounds)};
 const mesh=(id,x,z,w,d,height)=>{
  const surface=new THREE.Mesh(new THREE.PlaneGeometry(w,d),new THREE.MeshBasicMaterial());
  surface.geometry.rotateX(-Math.PI/2);
  const positions=surface.geometry.attributes.position;
  for(let i=0;i<positions.count;i++)positions.setY(i,height(x+positions.getX(i),z+positions.getZ(i)));
  surface.position.set(x,0,z);
  entry.group.add(walkSurface(surface,{id,footprintOnly:true}));
 };
 mesh('0_0-terrain',200,200,400,400,heightAt);
 if(deck!==null)mesh('0_0-road-bridge',200,125,400,20,()=>deck);
 entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);
 try{return generatePublicFurniture(entry,{landuse,decorations,heightAt,roadHeightAt:heightAt,sweepBlocked});}
 finally{entry.walkSurfaceIndex.dispose();disposeTree(entry.group);}
}

test('source station indices survive clip endpoints and reject restricted and non-ground roads',()=>{
 const original=[...furnitureStations(road())],clipped=road({stations:[110,280],points:[{x:135,z:125},{x:305,z:125}]});
 assert.deepEqual([...furnitureStations(clipped)].map(s=>[s.index,s.distance]),original.filter(s=>s.distance>=110&&s.distance<=280).map(s=>[s.index,s.distance]));
 for(const extra of [{bridge:true},{tunnel:true},{layer:1},{areaSpine:true},{authored:true},{walkable:false},
   {sourceTags:{footway:'crossing'}},{sourceTags:{access:'private'}},{sourceTags:{construction:'yes'}},
   {stations:[]},{stations:[0,Infinity]},{id:'invented'}])assert.equal(eligibleFurnitureRoad(road(extra)),false);
 const d=original[1].distance;
 assert.ok(![...furnitureStations(road({stations:[0,d,330],points:[{x:25,z:125},{x:25+d,z:125},{x:25+d,z:400}]}))].some(s=>s.index===original[1].index));
});

test('flat public paths produce deterministic grounded benches, bounded lamps and reachable front anchors',()=>{
 const rows=[road(),road({id:'121',points:[{x:25,z:250},{x:355,z:250}]})];
 const {objects,diagnostics}=generate({roads:rows});
 assert.deepEqual(objects,generate({roads:rows.toReversed()}).objects);
 assert.equal(diagnostics.counts.bench,8);
 assert.equal(diagnostics.counts.lamp,2);
 assert.ok(objects.every(o=>o.estimated&&o.contextKey==='way/19'&&o.support.range===0));
 for(const o of objects.filter(o=>o.kind==='bench')){
  assert.equal(o.form.shape.source,null);
  assert.equal(o.standingSpot.y,0);
  assert.ok(o.standingSpot.z<o.z===o.approachFrom.z<o.z);
  assert.equal(o.interactiveAuthored,true);
 }
 assert.ok(objects.filter(o=>o.kind==='lamp').every(o=>o.emitLight===false));
});

test('island holes qualify on a real bank while a chunk clipping edge never does',()=>{
 const hole=ring(18,121.5,382,138),water=[{sourceKey:'relation/2',polygon:ring(0,0,400,400),holes:[hole]}];
 const island=generate({water,landuse:[]});
 assert.ok(island.diagnostics.counts.railing>0);
 assert.ok(island.objects.every(o=>o.context==='shoreline'&&o.contextKey==='relation/2'));
 const clipped=[{sourceKey:'way/13',polygon:ring(-10,0,0,400),shoreLines:[[[0,0],[0,400]]]}];
 assert.equal(generate({landuse:[],water:clipped,roads:[road({points:[{x:20,z:25},{x:20,z:355}]})]}).objects.length,0);
});

test('slopes, ground openings, decorative clearance and bridge layers fail closed',()=>{
 const flat=generate(),heightAt=x=>x*.5;
 assert.equal(generate({heightAt}).diagnostics.counts.bench,0);
 assert.equal(generate({openings:[{id:'cut',layers:['ground'],polygon:ring(0,105,400,145)}]}).objects.length,0);
 assert.equal(generate({decorations:[{x:200,z:125,halfX:200,halfZ:10,minY:-1,maxY:4}]}).objects.length,0);
 assert.equal(generate({sweepBlocked:()=>true}).diagnostics.counts.bench,0);
 assert.equal(generate({deck:1.5}).objects.length,0);
 assert.deepEqual(generate({deck:5}).objects,flat.objects);
});
