import test from 'node:test';import assert from 'node:assert/strict';
import {compileLandscapeAssembly} from '../src/landscape-assembly.mjs';
import {compoundAirClearances} from '../src/scenic-compounds.mjs';
const fixture=(kind='tree')=>({entry:{originX:0,originZ:0,terrain:{size:100}},data:{buildings:[],roads:[],water:[]},cover:{layerAt:()=> 'tree'},sites:[{id:'grove',objectId:'place:test',centre:{x:50,z:50},source:'fixture',fields:[{id:'field',kind,profile:kind==='tree'?'woodland-tree':'understorey',radius:[42,42],spacing:10,height:kind==='tree'?[14,18]:[.5,1],crown:kind==='tree'?[10,13]:[1,2],clearRadius:0,cover:['tree']}],rocks:[]}],heightAt:()=>2});
test('an empty planting field preserves existing cover trees instead of clearing its declared region',()=>{const a=fixture();a.cover={layerAt:()=> 'built'};const r=compileLandscapeAssembly(a);assert.equal(r.objects.length,0);assert.equal(r.suppressesProxy(50,50,4),false);});
test('understorey creates no false replacement canopy and real accepted crowns replace only their own vicinity',()=>{const a=compileLandscapeAssembly(fixture('shrub'));assert.ok(a.objects.length);assert.equal(a.suppressesProxy(50,50,1),false);const b=compileLandscapeAssembly(fixture()),tree=b.objects.find(o=>o.kind==='tree');assert.equal(b.suppressesProxy(tree.x,tree.z,1),true);assert.equal(b.suppressesProxy(-40,-40,1),false);});

test('the actual gondola envelope rejects tall vegetation but preserves planting below the cabins',()=>{
 const clearance={id:'cable',from:[0,12,50],to:[100,12,50],width:5.6,below:4.1,above:.3},a=fixture();a.airClearances=[clearance];const trees=compileLandscapeAssembly(a);assert.ok(trees.evidence.rejected.airClearance>0);assert.ok(trees.objects.every(o=>!trees.conflictsWithClearance(o)));
 assert.equal(trees.conflictsWithClearance({x:50,z:50,y:2,dimensions:{height:14,crownDiameter:8}}),true);
 assert.equal(trees.conflictsWithClearance({x:50,z:50,y:2,dimensions:{height:1,width:2,depth:2}}),false);
 const spans=compoundAirClearances({originX:-7168,originZ:0,terrain:{size:1024}});assert.equal(spans.length,9);assert.ok(spans.every(c=>c.objectId==='osm:node/4810794223'));assert.equal(compoundAirClearances({originX:0,originZ:0,terrain:{size:1024}}).length,0);
});

test('bank stones follow true shores, vary in layers and leave the public approach clear without changing source water',()=>{
 const a=fixture();a.sites[0].fields=[];a.sites[0].shorelines=[{sourceKey:'pond',spacing:1.45}];const water={sourceKey:'pond',polygon:[[20,20],[80,20],[80,80],[20,80]],surface:{mode:'level',level:0},shoreLines:[[[20,20],[80,20]]]};a.data.water=[water];a.paths=[{width:3,points:[{x:50,z:0},{x:50,z:40}]}];const original=JSON.stringify(water),result=compileLandscapeAssembly(a),rocks=result.objects;assert.ok(rocks.length>30);assert.ok(rocks.every(o=>Math.abs(o.z-20)<1&&Math.abs(o.x-50)>3));assert.ok(new Set(rocks.map(o=>o.y)).size>3);assert.ok(new Set(rocks.map(o=>o.dimensions.width)).size>3);assert.equal(new Set(rocks.map(o=>o.id)).size,rocks.length);assert.equal(JSON.stringify(water),original);
 a.data.water=[{...water,shoreLines:[]}];assert.equal(compileLandscapeAssembly(a).objects.length,0,'tile-cut polygon edges are not shores');
});

test('plant identity and position stay stable when the same field is assembled into adjacent chunks',()=>{
 const a=fixture(),all=compileLandscapeAssembly(a).objects;a.entry={...a.entry,terrain:{size:50}};const left=compileLandscapeAssembly(a).objects;a.entry={...a.entry,originX:50};const right=compileLandscapeAssembly(a).objects;
 const expected=all.filter(o=>o.z<50).map(o=>o.id).sort();assert.deepEqual([...left,...right].map(o=>o.id).sort(),expected);
});
