import test from 'node:test';
import assert from 'node:assert/strict';
import {facadeWallFrame,wallAlong,wallPoint,wallRunAlong,sourceFacadeWalls,fitFacadeBays,planFacadeWalls} from '../src/facade-wall-plan.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
test('rotated signed metre wall coordinates round-trip and keep the outward normal separate from along',()=>{
  const wall=facadeWallFrame([-105,-230],[-89,-218]);
  near(wall.length,20);near(wall.nx,.6);near(wall.nz,-.8);
  for(const along of [0,3.2,17,20])for(const depth of [-3,0,2]){const [x,z]=wallPoint(wall,along,depth);near(wallAlong(wall,x,z),along);}
  assert.throws(()=>facadeWallFrame([0,0],[0,0]),/Degenerate/);
  assert.throws(()=>facadeWallFrame([0,NaN],[0,1]),/Invalid/);
});
test('non-integral wall lengths produce whole bays between explicit corner strips; tiny returns stay solid',()=>{
  for(const length of [2.9,7.1,13.83,27.6,111.37]){
    const b=fitFacadeBays(length,4);assert.ok(b.count>0);near(b.start+b.pitch*b.count,b.end);
    assert.equal(b.start,.3);near(length-b.end,.3);
    for(let i=0;i<b.count;i++){const lo=b.start+i*b.pitch,hi=lo+b.pitch;assert.ok(lo>=.3-1e-7&&hi<=length-.3+1e-7);}
  }
  for(const length of [.04,.9,1.7,2.1,2.5])assert.equal(fitFacadeBays(length,4).count,0);
  assert.throws(()=>fitFacadeBays(10,0),/Invalid/);
});
test('closed, reversed and subdivided collinear source outlines share the same wall frames and hole-facing normals',()=>{
  const outer=[[0,0],[7,0],[19,0],[19,12],[0,12],[0,0]],hole=[[4,3],[4,8],[10,8],[10,3],[4,3]];
  const before=JSON.stringify([outer,hole]),walls=sourceFacadeWalls([outer,hole]),reverse=sourceFacadeWalls([[...outer].reverse(),[...hole].reverse()]);
  const signature=w=>[...w.a,...w.b,w.nx,w.nz,w.role].join(',');
  assert.equal(walls.length,8);assert.deepEqual(walls.map(signature).sort(),reverse.map(signature).sort());assert.equal(JSON.stringify([outer,hole]),before);
  const inner=walls.find(w=>w.role==='courtyard'&&w.a[0]===4&&w.b[0]===4);near(inner.nx,1);near(inner.nz,0);
  const jog=sourceFacadeWalls([[[0,0],[7,.02],[19,0],[19,12],[0,12]]]);assert.equal(jog.length,5);
});
test('shared bay width changes both differing source wall plans while preserving their coordinates',()=>{
  for(const ring of [[[0,0],[31,0],[31,13],[0,13]],[[1003,103],[1038,108],[1036,124],[1001,119]]]){
    const a=planFacadeWalls([ring],{bayWidth:3.4}),b=planFacadeWalls([ring],{bayWidth:6.8});
    assert.deepEqual(a.map(w=>[w.a,w.b]),b.map(w=>[w.a,w.b]));assert.ok(b.reduce((s,w)=>s+w.bays.count,0)<a.reduce((s,w)=>s+w.bays.count,0));
  }
});
test('many short circular facets form one closed wall run with continuous phase instead of solid returns',()=>{
  const ring=Array.from({length:32},(_,i)=>[5*Math.cos(i*Math.PI/16),5*Math.sin(i*Math.PI/16)]),walls=planFacadeWalls([ring],{bayWidth:3.4});
  assert.equal(walls.length,32);assert.equal(new Set(walls.map(w=>w.runId)).size,1);
  assert.ok(walls.every(w=>w.runClosed&&w.bays.count>0&&w.bays.cornerMargin===0&&!w.hardStart&&!w.hardEnd&&w.length<2));
  for(const p of ring){const touching=walls.filter(w=>Math.hypot(w.a[0]-p[0],w.a[1]-p[1])<1e-6||Math.hypot(w.b[0]-p[0],w.b[1]-p[1])<1e-6);assert.equal(touching.length,2);
    const [a,b]=touching.map(w=>wallRunAlong(w,...p)),delta=Math.abs(a-b);assert.ok(Math.min(delta,Math.abs(delta-walls[0].runLength))<1e-6);
  }
  const signature=w=>[...w.a,...w.b,w.runOffset,w.runDirection,w.bays.count].map(v=>typeof v==='number'?v.toFixed(6):v).join(',');
  assert.deepEqual(walls.map(signature).sort(),planFacadeWalls([[...ring.slice(7),...ring.slice(0,7)].reverse()],{bayWidth:3.4}).map(signature).sort());
});
test('a rounded corner keeps its arc-length phase while real right-angle corners retain margins',()=>{
  const arc=Array.from({length:7},(_,i)=>[10+2*Math.cos(-Math.PI/2+i*Math.PI/12),2+2*Math.sin(-Math.PI/2+i*Math.PI/12)]);
  const ring=[[0,0],...arc,[12,8],[0,8]],walls=planFacadeWalls([ring],{bayWidth:3.4});
  const curved=walls.filter(w=>w.runLength>w.length+1e-6);assert.ok(curved.length>=7);assert.ok(curved.every(w=>w.bays.count>0));
  assert.ok(walls.some(w=>w.hardStart||w.hardEnd));assert.ok(walls.every(w=>!w.runClosed&&w.bays.cornerMargin===.3));
});
