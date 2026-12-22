import test from 'node:test';
import assert from 'node:assert/strict';
import {SURFACE_METRO_EXITS} from '../src/wuyi-metro-exits.mjs';
import {centeredMapRect,drawMetroMarkers,layoutMetroMarkers} from '../src/metro-map-layer.mjs';

test('the six source points aggregate when zoomed out, then split at their CSS-pixel coordinates',()=>{
  const transform=scale=>(x,z)=>[(x+3000)*scale+20,(z-80)*scale+20];
  const dimensions={width:400,height:200};
  const far=layoutMetroMarkers(SURFACE_METRO_EXITS,{...dimensions,project:transform(.03)});
  assert.deepEqual(far.map(m=>[m.label,m.exitIds]),[['6 个地铁口',['1','2','4','5','7','8']]]);
  const farEn=layoutMetroMarkers(SURFACE_METRO_EXITS,{...dimensions,project:transform(.03),locale:'en'});
  assert.deepEqual(farEn.map(m=>[m.label,m.exitIds]),[['6 metro exits',['1','2','4','5','7','8']]]);
  const near=layoutMetroMarkers(SURFACE_METRO_EXITS,{...dimensions,project:transform(1)});
  assert.equal(near.length,6);
  for(const marker of near){
    const exit=SURFACE_METRO_EXITS.find(e=>e.id===marker.exitIds[0]);
    assert.deepEqual(marker.anchor,transform(1)(exit.x,exit.z));
  }
  const clipped=layoutMetroMarkers(SURFACE_METRO_EXITS,{width:80,height:200,project:transform(1)});
  assert.deepEqual(clipped.flatMap(m=>m.exitIds).sort(),['1','8']);
});

test('layout offsets markers away from symbols and route lines, omitting when no rectangle fits',()=>{
  const exits=[{id:'1',x:60,z:60}],project=(x,z)=>[x,z];
  const protectedRects=[centeredMapRect(60,60,25,25)];
  const protectedSegments=[[[0,43],[120,43]],[[87,0],[87,120]]];
  const config={project,width:120,height:120,protectedRects,protectedSegments};
  const [marker]=layoutMetroMarkers(exits,config);
  assert.deepEqual(marker.anchor,[60,60]);
  const {x,y,width,height}=marker.rect;
  assert.ok(y>=72.5||y+height<=47.5||x>=72.5||x+width<=47.5);
  assert.ok(marker.rect.y>45||marker.rect.y+marker.rect.height<41);
  assert.ok(marker.rect.x+marker.rect.width<85||marker.rect.x>89);
  assert.deepEqual(layoutMetroMarkers(exits,{...config,protectedRects:[{x:0,y:0,width:120,height:120}]}),[]);
});

test('draw uses the caller transform, clips in CSS pixels, and draws leaders before badges',()=>{
  const calls=[];
  const ctx=new Proxy({}, {get:(_,name)=>(...args)=>calls.push([name,...args])});
  drawMetroMarkers(ctx,[{anchor:[20,30],label:'M1',rect:{x:8,y:2,width:24,height:16}}],{width:110,height:110,font:'10px sans-serif'});
  assert.deepEqual(calls.slice(0,4),[['save'],['beginPath'],['rect',0,0,110,110],['clip']]);
  assert.ok(calls.findIndex(([method])=>method==='stroke')<calls.findIndex(([method])=>method==='fillRect'));
  assert.deepEqual(calls.find(([method])=>method==='fillText'),['fillText','M1',20,10]);
  assert.ok(!calls.some(([method])=>method==='setTransform'||method==='scale'));
  assert.deepEqual(calls.at(-1),['restore']);
});
