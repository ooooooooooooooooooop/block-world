import {isWuyiGarden} from '../src/wuyi-site.mjs';
import {clipTilePolygon}from'../src/wuyi.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {WUYI} from '../src/wuyi-data.mjs';
import {SCULPTURE_SITE,inPolygon,heiwadoCurvedFootprint,WUYI_PATHS} from '../src/wuyi-site.mjs';
import {undergroundOffset,undergroundBoundary,GROUND_FLIGHTS} from '../src/wuyi-underground.mjs';
import {clipGroundWalkPath} from '../src/walk-connections.mjs';
import {regionClearance} from '../src/space-boundaries.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';

test('real public ground sections retain the complete paving curve and stair targets resolve across owners',()=>{
 const records=[];
 for(const path of WUYI_PATHS){
  assert.deepEqual(path.sections.flatMap((s,i)=>i?s.points.slice(1):s.points),path.points);
  for(const section of path.sections)for(const originZ of[-1024,0]){
   const clips=clipGroundWalkPath(section.points.map(([x,z])=>({x,z})),{minX:-3072,maxX:-2048,minZ:originZ,maxZ:originZ+1024},()=>62.5);
   for(const [part,points]of clips.entries())records.push({id:'wuyi-'+path.id+':'+section.index+(clips.length>1?':part-'+part:''),originZ,points});
  }
  // The real -3_-1/-3_0 seam must remain the same source contact.
  const clips=[-1024,0].map(originZ=>clipGroundWalkPath(path.points.map(([x,z])=>({x,z})),{minX:-3072,maxX:-2048,minZ:originZ,maxZ:originZ+1024},()=>62.5));
  const seam=clips.map(parts=>parts.flat().filter(p=>Math.abs(p.z)<1e-8));
  assert.deepEqual(seam[0].map(p=>p.x).sort(),seam[1].map(p=>p.x).sort());
 }
 for(const flight of GROUND_FLIGHTS){const targets=records.filter(r=>r.id===flight.groundJoint.targetRecord);assert.equal(targets.length,1,flight.id+' has one actual source section');if(flight.id==='north-commercial-stair')assert.equal(targets[0].originZ,-1024,'the stair extends beyond its own positive-Z owner');}
 for(const path of WUYI_PATHS)for(const join of path.joins??[])assert.equal(records.filter(r=>r.id==='wuyi-'+join.targetPath+':'+join.targetSection).length,1);
});
test('the sculpture bed stays inside the actual park and out of its southern building notch',()=>{const s=SCULPTURE_SITE;for(const dx of[-s.width/2,s.width/2])for(const dz of[-s.depth/2,s.depth/2])assert.equal(inPolygon(s.x+dx,s.z+dz,WUYI.features['268748336'].polygon),true);assert.equal(inPolygon(-2748,63,WUYI.features['268748336'].polygon),false);});

test('the corrected southern source path stays outside the actual building footprint for the whole actor body',async()=>{
 const {readFile}=await import('node:fs/promises'),chunk=JSON.parse(await readFile(new URL('../data/chunks/-3_0.json',import.meta.url),'utf8')),building=chunk.buildings.find(b=>String(b.id)==='1545897829'),path=WUYI_PATHS.find(p=>p.id==='south-promenade');let samples=0;
 for(const section of path.sections.filter(s=>s.index>=4))for(let i=1;i<section.points.length;i++){const a=section.points[i-1],b=section.points[i],steps=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.14);for(let n=0;n<=steps;n++){const x=a[0]+(b[0]-a[0])*n/steps,z=a[1]+(b[1]-a[1])*n/steps;assert.ok(regionClearance(building,x,z)>=ACTOR_BODY.radius+ACTOR_BODY.gap/2,`${section.index} at ${x},${z}`);assert.equal(isWuyiGarden(x,z,WUYI.features['268748336'].polygon,[building]),false,'the same path input clears planting placement');samples++;}}
 assert.ok(samples>400);assert.equal(path.sections.length,7);
});
test('an unverified vestibule does not create a walkable extension outside the traced court',()=>{const x=-2830,z=88;assert.equal(undergroundOffset(x,z,0),null);assert.equal(undergroundOffset(x,z,-5.2),null);});

test('photo-informed Heiwado curve keeps endpoints and follows a continuous ellipse instead of the coarse diagonal',()=>{const ps=WUYI.features['52072595'].polygon,curved=heiwadoCurvedFootprint(ps);assert.ok(curved.length>ps.length);assert.deepEqual(curved[0],curved.at(-1));assert.ok(curved.some(([x,z])=>Math.abs(x+2818.12)<.2&&Math.abs(z-187.25)<.2));assert.deepEqual(ps,WUYI.features['52072595'].polygon);});

test('cross-tile ground polygons clip before height sampling and are never duplicated outside their owner',()=>{assert.deepEqual(clipTilePolygon([[1100,10],[1200,10],[1150,30]]),[]);const p=clipTilePolygon([[-20,100],[20,100],[20,120],[-20,120]]);assert.ok(p.length>=4&&p.every(([x,z])=>x>=0&&x<=1024&&z>=0&&z<=1024));const area=Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1]},0))/2;assert.equal(area,400);});

test('bridge landing is never classified as a planting bed',()=>{
 const park=[[-2860,-110],[-2680,-110],[-2680,120],[-2860,120]];assert.equal(isWuyiGarden(-2803.65,6.05,park),false);
});

// Use the actual processed chunk: its winding differs from WUYI.features.
test('the runtime OSM ring also produces the photographed curve and preserves its input',async()=>{
 const {readFile}=await import('node:fs/promises');const chunk=JSON.parse(await readFile(new URL('../data/chunks/-3_0.json',import.meta.url),'utf8'));const ps=chunk.buildings.find(b=>String(b.id)==='52072595').polygon,original=structuredClone(ps);
 for(const ring of[ps,[...ps].reverse()]){const curved=heiwadoCurvedFootprint(ring);assert.ok(curved.length>33);assert.ok(curved.some(([x,z])=>Math.abs(x+2818.12)<.2&&Math.abs(z-187.25)<.2));assert.deepEqual(curved[0],curved.at(-1));}
 assert.deepEqual(ps,original);
});

test('lower commercial awnings remain below the intermediate gallery floor in the real rendered geometry',async()=>{
 const THREE=await import('three');const {decorateWuyiEntrances}=await import('../src/wuyi-entrances.mjs');
 const group=new THREE.Group(),material=new THREE.MeshLambertMaterial();const entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};const m=Object.fromEntries(['cream','trim','clearGlass','pavement','hedge','leaf','dark','orange','glow','aqua','white','wood'].map(k=>[k,material]));
 decorateWuyiEntrances(group,entry,()=>62.5,m,null);group.updateMatrixWorld(true);const awnings=[];
 group.traverse(o=>{if(o.userData.courtShopAwning&&o.userData.underGallery)awnings.push(o)});assert.ok(awnings.length>=5);
 for(const o of awnings){const bounds=new THREE.Box3().setFromObject(o);assert.ok(bounds.max.y<=o.userData.upperDeckY-.05,JSON.stringify({top:bounds.max.y,deck:o.userData.upperDeckY}));}
 group.traverse(o=>o.geometry?.dispose());material.dispose();
});
