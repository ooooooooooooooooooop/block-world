import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {fontStack,canvasFont,drawFittedText} from '../src/typography.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {createBuildingKit,createBuildingGeometry,FACADE_RULES} from '../src/building-facade.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createMetroEntranceNetwork,entranceTreads,entrancePoint} from '../src/metro-entrance-profile.mjs';
import {decorateMetroEntrances} from '../src/metro-entrance-render.mjs';

function geometry(b,height){const shape=new THREE.Shape();b.polygon.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z));shape.closePath();for(const ring of b.holes??[]){const h=new THREE.Path();ring.forEach(([x,z],i)=>i?h.lineTo(x,-z):h.moveTo(x,-z));h.closePath();shape.holes.push(h);}const g=new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false});g.rotateX(-Math.PI/2);g.computeVertexNormals();return g;}
const sampleBuildings=[{id:'diagonal',height:24,polygon:[[0,0],[12,12],[7,17],[-5,5],[0,0]]},{id:'courtyard',height:40,polygon:[[20,0],[50,0],[50,30],[20,30],[20,0]],holes:[[[30,10],[30,20],[40,20],[40,10],[30,10]]]}];

test('one CSS font definition reaches map text and newly generated fitted scene text',()=>{
 let family='"City Sans", sans-serif';const doc={documentElement:{},defaultView:{getComputedStyle:()=>({getPropertyValue:()=>family})}};
 const context={canvas:{ownerDocument:doc},measureText:()=>({width:200}),fillText(){this.drawnFont=this.font;}};
 assert.equal(fontStack(doc),family);drawFittedText(context,'长沙',{width:100,height:30});assert.match(context.drawnFont,/City Sans/);
 family='"Replacement Face", sans-serif';drawFittedText(context,'长沙',{width:100,height:30});
 assert.ok(canvasFont(11,400,doc).includes('Replacement Face'));assert.ok(context.drawnFont.includes('Replacement Face'));assert.ok(context.drawnFont.startsWith('600 '));
 assert.throws(()=>canvasFont(0),RangeError);family='';assert.throws(()=>fontStack(doc),/Missing shared/);
});

test('dimension normalization consumes actual processed source levels while keeping estimated heights reviewable',()=>{
 const b={id:'source',height:21,heightSource:'levels-estimate',heightProvenance:{rawHeightTag:null,rawBuildingLevelsTag:'6',adoptedHeightMeters:21,reviewRequired:true}};
 const d=resolveBuildingDimensions(b);assert.equal(d.levels,6);assert.equal(d.heightMeters,21);assert.equal(d.sourceHeightMeters,null);assert.equal(d.reviewRequired,true);
 assert.equal(resolveBuildingDimensions({heightTag:'452.1 m',levelsTag:'94'}).heightMeters,452.1);
 assert.equal(resolveBuildingDimensions({heightTag:'garbage',levelsTag:'8'}).heightMeters,24);
 assert.equal(resolveBuildingDimensions({height:0,heightProvenance:{adoptedHeightMeters:12,rawBuildingLevelsTag:'4'}}).levels,4);
 assert.equal(resolveBuildingDimensions({id:'way/7',height:10},{'7':{heightMeters:31,levels:9,decision:'verified-source',reviewRequired:false,sourceHeightMeters:10}}).heightMeters,31);
});

test('a shared facade edit propagates across oblique and courtyard buildings without altering dimensions or footprints',()=>{
 const surfaces=createPixelPalette(),normal=createBuildingKit({surfaces}),wide=createBuildingKit({surfaces,rules:{...FACADE_RULES,bayWidth:8}}),a=[],b=[];
 for(const building of sampleBuildings){const before=JSON.stringify(building),entry={originX:0,originZ:0};const m=normal.create(building,geometry(building,building.height),6,entry),w=wide.create(building,geometry(building,building.height),6,{originX:0,originZ:0});a.push(m);b.push(w);
  assert.equal(JSON.stringify(building),before);assert.equal(m.position.y,6);m.geometry.computeBoundingBox();assert.ok(Math.abs(m.geometry.boundingBox.max.y-building.height)<1e-5);
  const p=m.geometry.attributes.position,n=m.geometry.attributes.normal,u=m.geometry.attributes.uv,wu=w.geometry.attributes.uv;
  for(let i=0;i<p.count;i++){if(Math.abs(n.getY(i))<.5)assert.ok(Math.abs(u.getX(i)/2-wu.getX(i))<1e-5);else {assert.ok(Math.abs(u.getX(i)-3/64)<1e-7);assert.ok(Math.abs(u.getY(i)-3/64)<1e-7);}}
  assert.equal(entry.facadeEvidence.length,1);assert.match(m.userData.building.verification,/require place review/);
 }
 assert.equal(a[0].material,a[1].material);assert.equal(a[0].material.map,b[1].material.map);
 for(const mesh of [...a,...b])mesh.geometry.dispose();normal.dispose();wide.dispose();surfaces.dispose();
});

test('diagonal and reversed wall rings keep physical window width instead of a world-axis projection',()=>{
 const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces});
 for(const reversed of [false,true]){const building={...sampleBuildings[0],polygon:reversed?[...sampleBuildings[0].polygon].reverse():sampleBuildings[0].polygon};const m=kit.create(building,geometry(building,24),0,{originX:0,originZ:0});const p=m.geometry.attributes.position,n=m.geometry.attributes.normal,u=m.geometry.attributes.uv;
  for(let i=0;i<p.count;i+=3){if(Math.abs(n.getY(i))>.5)continue;for(let a=i;a<i+3;a++)for(let b=a+1;b<i+3;b++)if(Math.abs(p.getY(a)-p.getY(b))<1e-6){const metres=Math.hypot(p.getX(a)-p.getX(b),p.getZ(a)-p.getZ(b));assert.ok(Math.abs(Math.abs(u.getX(a)-u.getX(b))*FACADE_RULES.bayWidth-metres)<1e-5);}}
  m.geometry.dispose();
 }kit.dispose();surfaces.dispose();
});

test('exported source levels determine facade floor pitch without assuming the building has a fixed height',()=>{
 const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces});const building={...sampleBuildings[0],height:20,heightSource:'height-tag',heightProvenance:{rawHeightTag:'20',rawBuildingLevelsTag:'6'}};
 const m=kit.create(building,geometry(building,20),0,{originX:0,originZ:0});assert.equal(m.userData.building.floorCount,6);assert.equal(m.userData.building.levelsEstimated,false);assert.ok(Math.abs(m.userData.building.floorHeight-20/6)<1e-10);m.geometry.dispose();kit.dispose();surfaces.dispose();
});

const profile=Object.freeze({width:6.4,length:12,depth:2.1,approach:1.8,topRise:.3,landingLength:2,plinthSteps:3,stairSteps:24,boundaryBand:.7});
const exits=[{id:'A',x:100,z:100,dx:Math.SQRT1_2,dz:Math.SQRT1_2,profile,stationName:'测试甲站',lines:[{name:'甲线',color:'#00aa44'}],source:'fixture'},
 {id:'B',x:300,z:100,dx:-1,dz:0,profile:Object.freeze({...profile,width:8.4,length:20,depth:5,stairSteps:40}),stationName:'测试乙站',lines:[{name:'乙线',color:'#aa0044'}],source:'fixture'}];

test('independent records govern rotated entrance sampling, opening bounds and below-grade wall separation',()=>{
 const network=createMetroEntranceNetwork(exits);assert.equal(network.polygons(),network.polygons());
 for(const exit of exits){const q=entrancePoint(exit,exit.profile.length-.01),side=entrancePoint(exit,5,exit.profile.width/2+.3);assert.equal(network.at(q.x,q.z).exit.id,exit.id);assert.ok(Math.abs(network.offset(q.x,q.z)+exit.profile.depth)<1e-8);assert.equal(network.boundary(side.x,side.z,-1),true);assert.equal(network.boundary(side.x,side.z,0),false);const poly=network.polygons().find(p=>p.id===exit.id);assert.ok(q.x>=poly.minX&&q.x<=poly.maxX&&q.z>=poly.minZ&&q.z<=poly.maxZ);}
 assert.equal(network.at(-2900,150),null);assert.equal(network.offset(-2900,150),null);
 assert.throws(()=>createMetroEntranceNetwork([{...exits[0],dx:2}]),/Invalid entrance frame/);
 assert.throws(()=>createMetroEntranceNetwork([{...exits[0],profile:{...profile,landingLength:profile.length}}]),/Invalid entrance landing/);
 assert.throws(()=>createMetroEntranceNetwork([exits[0],exits[0]]),/Duplicate entrance/);
});

test('changing common stair depth updates actual rendered tread tops, walking elevation and both records',()=>{
 for(const depth of [2.1,4.2]){
  const shared=Object.freeze({...profile,depth}),records=exits.map(e=>({...e,profile:shared})),network=createMetroEntranceNetwork(records),materials=Object.fromEntries(['pavement','cream','dark','trim','clearGlass','orange','glow','leaf','hedge'].map(k=>[k,new THREE.MeshLambertMaterial()]));
  for(const exit of records){const entry={originX:exit.x<256?0:256,originZ:0,terrain:{size:256},furniture:[]},group=new THREE.Group(),labels=[];decorateMetroEntrances(group,entry,()=>132.4,materials,(_g,text)=>labels.push(text),records);
   assert.ok(labels.includes(exit.stationName));assert.equal(entry.surfaceMetroEvidence.length,1);group.updateMatrixWorld(true);
   const solids=group.children.filter(m=>m.userData.entranceTread);assert.equal(solids.length,entranceTreads(shared).length);
   for(const tread of entranceTreads(shared)){const q=entrancePoint(exit,(tread.start+tread.end)/2,-2.15),ray=new THREE.Raycaster(new THREE.Vector3(q.x-entry.originX,150,q.z-entry.originZ),new THREE.Vector3(0,-1,0),0,50),hit=ray.intersectObjects(solids)[0];assert.ok(hit);assert.ok(Math.abs(hit.point.y-(132.5+network.offset(q.x,q.z)))<1e-5);}
   group.traverse(o=>{o.geometry?.dispose();});
  }
  for(const m of Object.values(materials))m.dispose();
 }
});

test('missing entrance datum fails explicitly instead of reusing Wuyi plaza elevation',()=>{
 const m=new THREE.MeshLambertMaterial(),materials=Object.fromEntries(['pavement','cream','dark','trim','clearGlass','orange','glow','leaf','hedge'].map(k=>[k,m]));assert.throws(()=>decorateMetroEntrances(new THREE.Group(),{originX:0,originZ:0},()=>null,materials,()=>{},[exits[0]]),/no terrain datum/);m.dispose();
});

import {createWuyiKit} from '../src/wuyi.mjs';
import {readFileSync} from 'node:fs';
test('the real building sign producer consumes shared fitted text and valid font metadata',()=>{
 const previous=globalThis.document,doc={documentElement:{},defaultView:{getComputedStyle:()=>({getPropertyValue:()=>'"City Sans", sans-serif'})}};
 doc.createElement=()=>{const canvas={width:256,height:256,ownerDocument:doc};const context=new Proxy({canvas,measureText:text=>({width:String(text).length*40})},{get:(o,k)=>k in o?o[k]:()=>{}});canvas.getContext=()=>context;return canvas;};globalThis.document=doc;
 let kit;
 try{kit=createWuyiKit();const chunk=JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json',import.meta.url),'utf8')),building=chunk.buildings.find(b=>b.id==='273260769');assert.ok(building);const local={...building,polygon:building.polygon.map(([x,z])=>[x+3072,z])};const group=kit.detailBuilding(building,geometry(local,building.height),62.5,{originX:-3072,originZ:0}),signs=[];group.traverse(o=>{if(o.material?.userData.sign)signs.push(o.material.userData.sign);});assert.ok(signs.length>0);assert.ok(signs.every(s=>s.fontSize>0&&s.font.includes('City Sans')));group.traverse(o=>o.geometry?.dispose());}
 finally{kit?.dispose();if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});

test('a real collapsed clipped polygon is explicitly rejected while another building still produces usable geometry',()=>{
 const chunk=JSON.parse(readFileSync(new URL('../data/chunks/-7_2.json',import.meta.url),'utf8')),bad=chunk.buildings.find(b=>b.id==='1541430911'),entry={originX:-7168,originZ:2048};
 const rejected=createBuildingGeometry(bad,entry);assert.equal(rejected.geometry,null);assert.equal(rejected.rejection.reason,'zero-area-footprint');assert.equal(rejected.rejection.id,bad.id);assert.equal(rejected.rejection.source,bad.heightProvenance);
 const good=chunk.buildings.find(b=>b.id!==bad.id),produced=createBuildingGeometry(good,entry);assert.equal(produced.rejection,null);assert.ok(produced.geometry.attributes.position.count>0);assert.ok(produced.geometry.attributes.position.array.every(Number.isFinite));produced.geometry.dispose();
});
