import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createBuildingExteriorResolver,clipBuildingExterior,validateBuildingExteriors} from '../src/building-exteriors.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';

const ring=(x,z,w,d)=>[[x,z],[x+w,z],[x+w,z+d],[x,z+d],[x,z]];
const source=(id,polygon,height=10,base=0,extra={})=>({id,polygon,height,heightSource:'height-tag',assetSource:{key:'way/'+id,tags:{building:'apartments',height:String(height)}},baseDatum:{x:0,z:0,elevation:base},...extra});
const walls=(s,kind='coincident')=>s.polygon.slice(0,-1).map((a,i)=>({a,b:s.polygon[i+1],from:0,to:Math.hypot(s.polygon[i+1][0]-a[0],s.polygon[i+1][1]-a[1]),kind}));
const catalog=records=>({schemaVersion:1,units:'metres',method:'exposed-source-surfaces',coordinateStepMeters:.01,sourceSha256:'a'.repeat(64),records});
const resolver=c=>createBuildingExteriorResolver(c,{resolveDimensions:resolveBuildingDimensions,resolveBase:b=>b.baseDatum.elevation});
function make(s,c,{entry={originX:0,originZ:0},dimensions=resolveBuildingDimensions(s)}={}){
 const {geometry}=createBuildingGeometry(s,entry,dimensions),evidence=clipBuildingExterior(geometry,{plan:c.forBuilding(s),entry,baseElevation:s.baseDatum.elevation});
 return{geometry,evidence};
}
function hit(g,x,y,z,dx,dy,dz,far=Infinity){const material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide});try{return new THREE.Raycaster(new THREE.Vector3(x,y,z),new THREE.Vector3(dx,dy,dz),0,far).intersectObject(new THREE.Mesh(g,material)).length;}finally{material.dispose();}}

test('coincident independent sources draw one exterior and retain the taller exposed wall',()=>{
 const a=source('1',ring(0,0,10,10),20),b=source('2',ring(0,0,10,10),8),cap={polygon:a.polygon};
 const c=resolver(catalog([{source:a,neighbours:[{peer:1,walls:walls(a),caps:[cap]}]},{source:b,neighbours:[{peer:0,walls:walls(b),caps:[cap]}]}]));
 const high=make(a,c),low=make(b,c);
 try{
  assert.ok(hit(high.geometry,5,4,-1,0,0,1));assert.equal(hit(low.geometry,5,4,-1,0,0,1),0);
  assert.ok(hit(high.geometry,5,18,-1,0,0,1));assert.equal(low.geometry.attributes.position.count,0);
  assert.ok(high.evidence.hiddenArea>=0);assert.equal(a.height,20);assert.equal(b.height,8);
 }finally{high.geometry.dispose();low.geometry.dispose();}
});

test('independent bases and raised peer preserve the gap and roof below its underside',()=>{
 const a=source('1',ring(0,0,10,10),20),b=source('2',ring(0,0,10,10),8,3,{assetSource:{key:'way/2',tags:{building:'apartments',height:'8',min_height:'4'}}});
 const c=resolver(catalog([{source:a,neighbours:[{peer:1,walls:walls(a,'buried'),caps:[{polygon:a.polygon}]}]},{source:b,neighbours:[{peer:0,walls:[],caps:[]}]}]));
 const made=make(a,c);
 try{assert.ok(hit(made.geometry,5,3,-1,0,0,1));assert.equal(hit(made.geometry,5,8,-1,0,0,1),0);assert.ok(hit(made.geometry,5,15,-1,0,0,1));}finally{made.geometry.dispose();}
});

test('roof masks preserve actual courtyard holes and all interpolated channels',()=>{
 const a=source('1',ring(0,0,20,20),10),b=source('2',ring(0,0,20,20),20,0,{holes:[ring(5,5,10,10)]});
 const c=resolver(catalog([{source:a,neighbours:[{peer:1,walls:[],caps:[{polygon:b.polygon,holes:b.holes}]}]},{source:b,neighbours:[{peer:0,walls:[],caps:[]}]}]));
 const made=make(a,c);
 try{assert.ok(hit(made.geometry,10,15,10,0,-1,0));assert.equal(hit(made.geometry,2,15,2,0,-1,0),0);
  for(const attribute of Object.values(made.geometry.attributes)){assert.equal(attribute.count,made.geometry.attributes.position.count);assert.ok([...attribute.array].every(Number.isFinite));}
 }finally{made.geometry.dispose();}
});

test('touching opposing walls are removed without inventing a new cut surface',()=>{
 const a=source('1',ring(-10,-20,10,10),10),b=source('2',ring(0,-20,10,10),10),w={a:[0,-20],b:[0,-10],from:0,to:10,kind:'buried'};
 const c=resolver(catalog([{source:a,neighbours:[{peer:1,walls:[w],caps:[]}]},{source:b,neighbours:[{peer:0,walls:[w],caps:[]}]}]));
 const made=make(a,c);
 try{assert.equal(hit(made.geometry,-1,5,-15,1,0,0),0);assert.ok(hit(made.geometry,-11,5,-15,1,0,0));}finally{made.geometry.dispose();}
});

test('one adopted height consumer propagates to mask bounds and all source instances',()=>{
 const a=source('1',ring(0,0,10,10),20),b=source('2',ring(0,0,10,10),8);
 const data=catalog([{source:a,neighbours:[{peer:1,walls:walls(a,'buried'),caps:[]}]},{source:b,neighbours:[{peer:0,walls:[],caps:[]}]}]);
 const makeResolver=height=>createBuildingExteriorResolver(data,{resolveDimensions:s=>resolveBuildingDimensions(s,{'2':{heightMeters:height,levels:2,decision:'test-current-height'}}),resolveBase:s=>s.baseDatum.elevation});
 const low=make(a,makeResolver(8)),high=make(a,makeResolver(16));
 try{assert.ok(hit(low.geometry,5,12,-1,0,0,1));assert.equal(hit(high.geometry,5,12,-1,0,0,1),0);}finally{low.geometry.dispose();high.geometry.dispose();}
});

test('canonical lookup survives reverse winding and source-wide signed chunk cuts',()=>{
 const a=source('1',ring(-1100,-10,120,20),20),b=source('2',ring(-1100,-10,120,20),8);
 const c=resolver(catalog([{source:a,neighbours:[{peer:1,walls:walls(a),caps:[]}]},{source:b,neighbours:[{peer:0,walls:walls(b),caps:[]}]}]));
 const cut={...a,polygon:ring(-1024,-10,44,20),sourceFootprint:{polygon:[...a.polygon].reverse()}};
 assert.equal(c.forBuilding(cut).own.index,0);
 assert.equal(c.forBuilding({...cut,sourceFootprint:{polygon:[a.polygon[0],...a.polygon].reverse()}}).own.index,0);
 const made=make(cut,c,{entry:{originX:-1024,originZ:-1024}});
 try{assert.ok([...made.geometry.attributes.position.array].every(Number.isFinite));assert.equal(made.evidence.peerCount,1);}finally{made.geometry.dispose();}
});

test('invalid catalog references fail explicitly and existing authored sources can be excluded',()=>{
 const a=source('1',ring(0,0,10,10)),b=source('2',ring(0,0,10,10));
 const data=catalog([{source:a,neighbours:[{peer:1,walls:[],caps:[]}]},{source:b,neighbours:[{peer:0,walls:[],caps:[]}]}]);
 assert.throws(()=>validateBuildingExteriors(data,'b'.repeat(64)),/identity/);
 const wrong=structuredClone(data);wrong.records[0].neighbours[0].peer=9;assert.throws(()=>validateBuildingExteriors(wrong),/peer/);
 const c=createBuildingExteriorResolver(data,{resolveDimensions:resolveBuildingDimensions,resolveBase:b=>b.baseDatum.elevation,excludedSourceKeys:new Set(['way/1'])});assert.equal(c.forBuilding(a),null);assert.equal(c.forBuilding(b),null);
});

test('common factory preserves source facade phase, height and foundation occupancy after partial visibility cuts',()=>{
 const a=source('1',ring(0,0,10,10),20),b=source('2',ring(0,0,5,10),30),entry={originX:0,originZ:0},dimensions=resolveBuildingDimensions(a);
 const data=catalog([{source:a,neighbours:[{peer:1,walls:[{a:[0,0],b:[10,0],from:0,to:5,kind:'coincident'}],caps:[{polygon:b.polygon}]}]},{source:b,neighbours:[{peer:0,walls:[],caps:[]}]}]),r=resolver(data);
 const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),sourceBefore=structuredClone(a),meshes=[];
 try{
  for(const plan of [null,r.forBuilding(a)]){const made=createBuildingGeometry(a,entry,dimensions);meshes.push(kit.create(a,made.geometry,0,entry,dimensions,{sampleGround:()=>-2,exteriorPlan:plan}));}
  const [before,after]=meshes;
  assert.deepEqual(after.userData.building.wallLayouts,before.userData.building.wallLayouts);
  assert.equal(after.userData.building.heightMeters,20);assert.equal(after.userData.building.foundationDropMetres,2);
  assert.ok(after.userData.building.exteriorComposition.hiddenArea>100);assert.deepEqual(a,sourceBefore);
  assert.equal(hit(after.geometry,2,8,-1,0,0,1,2),0);assert.ok(hit(after.geometry,8,8,-1,0,0,1,2));
 }finally{for(const m of meshes)m.geometry.dispose();kit.dispose();surfaces.dispose();}
});

test('centimetre-serialized chunk cuts match their canonical slanted wall without an arbitrary angular gate',()=>{
 const whole=[[3538.68,-4098.11],[3539.33,-4076.48],[3549.33,-4076.48],[3548.68,-4098.11],[3538.68,-4098.11]],
  a=source('1',whole,20),b=source('2',whole,30),c=resolver(catalog([{source:a,neighbours:[{peer:1,walls:walls(a),caps:[{polygon:whole,sourceBoundaryEdges:[[0,0],[0,1],[0,2],[0,3]]}]}]},{source:b,neighbours:[{peer:0,walls:[],caps:[]}]}]));
 const cut={...a,sourceFootprint:{polygon:whole},polygon:[[3538.74,-4096],[3539.33,-4076.48],[3549.33,-4076.48],[3548.74,-4096],[3538.74,-4096]]},entry={originX:3072,originZ:-4096},made=make(cut,c,{entry});
 try{assert.equal(made.geometry.attributes.position.count,0);assert.equal(made.evidence.ruleVersion,3);}finally{made.geometry.dispose();}
});

test('independently rounded full and chunk outlines share the combined coordinate error bound',()=>{
 const whole=[[-5724.39,-5103.62],[-5663.82,-5104.15],[-5664.01,-5127.93],[-5724.35,-5127.04],[-5724.39,-5103.62]],
  adjacent=[[-5779.19,-5102.98],[-5724.39,-5103.62],[-5724.35,-5127.04],[-5778.96,-5126.23],[-5779.19,-5102.98]],a=source('1',whole,20),b=source('2',adjacent,30),
  c=resolver(catalog([{source:a,neighbours:[{peer:1,walls:[{a:[-5724.35,-5127.04],b:[-5724.39,-5103.62],from:0,to:Math.hypot(.04,23.42),kind:'buried'}],caps:[]}]},{source:b,neighbours:[{peer:0,walls:[],caps:[]}]}]));
 const cut={...a,sourceFootprint:{polygon:whole},polygon:[[-5724.35,-5127.04],[-5724.37,-5120],[-5663.95,-5120],[-5664.01,-5127.93],[-5724.35,-5127.04]]},made=make(cut,c,{entry:{originX:-6144,originZ:-6144}});
 try{assert.equal(hit(made.geometry,419.62,8,1020.48,1,0,0,.05),0);assert.ok(made.geometry.attributes.position.count>0);assert.ok(made.evidence.hiddenArea>10);}finally{made.geometry.dispose();}
});
