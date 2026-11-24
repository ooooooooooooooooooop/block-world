import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gradeTerrainHeight,gradeTerrainGrid,gradedSourceDatum,roadHeightForDatum} from '../src/terrain-grading.mjs';
import {roadOrTerrainHeight} from '../src/world.mjs';
import {prepareRoadSection} from '../src/road-sections.mjs';

const grading=JSON.parse(readFileSync(new URL('../data/terrain-grading.json',import.meta.url),'utf8'));
test('ground reconstruction fades at its boundary while a solved bridge retains its independent height',()=>{
 const field=grading.fields,ground=gradeTerrainHeight(field,-2864,124,73.31);
 assert.ok(Math.abs(ground-62.5)<1e-10);
 assert.equal(gradeTerrainHeight(field,-3320,124,73.31),73.31);
 const bridge=roadHeightForDatum({mode:'elevated',groundY:ground,profileY:67.5,legacyProfileY:ground,compiled:true});
 assert.equal(bridge,67.5);assert.equal(bridge-ground,5);
 assert.equal(roadHeightForDatum({mode:'ground',groundY:ground,profileY:72,compiled:true}),ground);
 assert.equal(roadHeightForDatum({mode:'elevated',profileY:72,legacyProfileY:63,compiled:false}),63);
});
test('terrain remains available under an unrelated upper road at the same plan position',()=>{
 const entry={originX:0,originZ:0,terrain:{size:100,resolution:2,heights:[10,10,10,10]},roads:[]};
 entry.roads.push(prepareRoadSection({id:'upper',kind:'primary',bridge:true,layer:'1',width:8,points:[{x:40,y:15,z:50},{x:60,y:15,z:50}]},entry));
 assert.equal(roadOrTerrainHeight(entry,50,50,10),10);
 assert.ok(Math.abs(roadOrTerrainHeight(entry,50,50,15.15)-15.15)<1e-6);
});
test('a canonical building datum uses the same compiled ground correction in every fragment',()=>{
 const datum={x:-3239.48,z:-137.56,elevation:44.703825,terrainGrading:{datum:grading.datum,correction:10.795588}};
 const fallback=()=>{throw Error('A compiled datum must not be independently regraded');};
 assert.ok(Math.abs(gradedSourceDatum(datum,grading,fallback)-55.499413)<1e-8);
 assert.throws(()=>gradedSourceDatum(datum,{datum:'other'},fallback),/datums differ/);
});
test('a refined bank tile and its coarse neighbour have identical entire graded edge',()=>{
 const size=1024,fields=grading.fields,grade=(x,z,y)=>gradeTerrainHeight(fields,x,z,y);
 const tile=(ix,r)=>({resolution:r,heights:Array.from({length:r*r},(_,i)=>50+(ix+(i%r)/(r-1))*2+(Math.floor(i/r)/(r-1))*3)});
 const fine=gradeTerrainGrid(tile(-4,65),-4,0,size,grade),coarse=gradeTerrainGrid(tile(-3,17),-3,0,size,grade);
 for(let z=0;z<=64;z++){
  const a=Math.min(15,Math.floor(z/4)),t=z/4-a,reference=coarse[a*17]*(1-t)+coarse[(a+1)*17]*t;
  assert.ok(Math.abs(fine[z*65+64]-reference)<1e-9,`edge at ${z*16}m`);
 }
});
test('overlapping estimates retain the full coarse and refined edge across negative coordinates',()=>{
 const size=1024,fields=grading.fields,grade=(x,z,y)=>gradeTerrainHeight(fields,x,z,y);
 const iz=-1,tile=(ix,r)=>({resolution:r,heights:Array.from({length:r*r},(_,i)=>50+(ix+(i%r)/(r-1))*2+(iz+Math.floor(i/r)/(r-1))*3)});
 const fine=gradeTerrainGrid(tile(-3,65),-3,iz,size,grade),coarse=gradeTerrainGrid(tile(-2,17),-2,iz,size,grade);
 for(let z=0;z<=64;z++){
  const a=Math.min(15,Math.floor(z/4)),t=z/4-a,reference=coarse[a*17]*(1-t)+coarse[(a+1)*17]*t;
  assert.ok(Math.abs(fine[z*65+64]-reference)<1e-9,`overlapping edge at ${iz*size+z*16}m`);
 }
});
