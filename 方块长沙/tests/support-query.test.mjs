import test from 'node:test';
import assert from 'node:assert/strict';
import {createSurfaceOpenings} from '../src/surface-openings.mjs';
import {walkFootprintFits} from '../src/walk-spaces.mjs';
import {readFileSync} from 'node:fs';

function triangulatedArea(openings,positions,options){
 const indices=Array.from({length:positions.length/3-2},(_,i)=>[0,i+1,i+2]).flat(),rest=openings.cut(positions,indices,options);let area=0;
 for(let i=0;i<rest.indices.length;i+=3){const[a,b,c]=rest.indices.slice(i,i+3).map(n=>rest.positions.slice(n*3,n*3+3));area+=Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]))/2;}return area;
}

test('whole convex footprint preserves coverage of holes, overlaps and height-bounded floors against the existing mesh cut',()=>{
 const square=(x,z,r)=>[[x-r,z-r],[x+r,z-r],[x+r,z+r],[x-r,z+r]];
 const openings=createSurfaceOpenings([{id:'perforated',polygon:square(0,0,2),holes:[square(.2,.1,.0005)],layers:['support'],minY:-.1,maxY:.1},{id:'adjacent',polygon:square(2,0,1),layers:['support']},{id:'other-floor',polygon:square(0,0,8),layers:['support'],minY:3,maxY:4}]);
 for(let i=0;i<300;i++){
  const x=Math.sin(i*13.17)*3,z=Math.cos(i*8.3)*2.5,r=.525/Math.cos(Math.PI/12),positions=Array.from({length:12},(_,k)=>{const a=(k+.5)*Math.PI/6;return[x+r*Math.cos(a),0,z+r*Math.sin(a)];}).flat(),old=triangulatedArea(openings,positions,{layer:'support'}),current=openings.uncoveredArea(positions,{layer:'support'});
  assert.ok(Math.abs(old-current)<1e-7,`query ${i}: ${old} vs ${current}`);assert.equal(current<1e-7,old<1e-7);
 }
 const body=Array.from({length:12},(_,i)=>[.6*Math.cos(i*Math.PI/6),0,.6*Math.sin(i*Math.PI/6)]).flat();assert.ok(openings.uncoveredArea(body,{layer:'support'})>8e-7,'real one-millimetre interior hole remains open');
});

test('coverage keeps source frames and winding while rejecting a non-convex subject',()=>{
 for(const originX of[-8192,0,8192]){
  const o=createSurfaceOpenings([{id:'floor',polygon:[[originX-2,-2],[originX+2,-2],[originX+2,2],[originX-2,2]],layers:['ground']}]),p=[-3,0,-1,3,0,-1,3,0,1,-3,0,1];
  assert.equal(o.uncoveredArea(p,{originX}),4);assert.equal(o.uncoveredArea([[-3,0,-1],[-3,0,1],[3,0,1],[3,0,-1]].flat(),{originX}),4);
 }
 const o=createSurfaceOpenings([]);assert.throws(()=>o.uncoveredArea([0,0,0,2,0,0,1,0,.5,2,0,2,0,0,2]),/convex/);assert.throws(()=>o.uncoveredArea([0,NaN,0,1,0,0,0,0,1]),/Invalid/);
});

test('three actual upper-gallery footprints stay supported without fan-generated false gaps',()=>{
 const fixture=JSON.parse(readFileSync(new URL('./fixtures/wuyi-support-coverage-r78.json',import.meta.url)));
 for(const c of fixture.cases){const q=c.point,entries=c.owners.map(o=>({walkSurfaceIndex:{footprintPatches:()=>o.patches}}));assert.equal(c.referenceUncoveredArea,'0');assert.equal(walkFootprintFits(entries,q.x,q.z,q.y,q.radius,{maxStep:q.maxStep}),true,`real source query ${c.index}`);}
});
