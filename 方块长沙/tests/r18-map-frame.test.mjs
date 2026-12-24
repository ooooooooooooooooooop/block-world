import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createMapController} from '../src/app-map.mjs';

const data=JSON.parse(readFileSync(new URL('../data/map.json',import.meta.url),'utf8'));

function fixture(t){
 const frames=new Map(),rect={width:900,height:600};
 let serial=0;
 function canvas(){
  const node={getBoundingClientRect:()=>rect,strokes:[],images:[]};
  const ctx=new Proxy({
   canvas:node,stroke(){node.strokes.push(this.strokeStyle);},
   drawImage(image){node.images.push(image);},measureText:s=>({width:s.length*6}),
  },{get:(obj,key)=>obj[key]??(()=>{})});
  node.getContext=()=>ctx;
  return node;
 }
 const display=canvas();
 for(const [name,value] of Object.entries({
  document:{hidden:false,createElement:canvas},
  requestAnimationFrame:fn=>{frames.set(++serial,fn);return serial;},
  cancelAnimationFrame:id=>frames.delete(id),
 })){
  const previous=Object.getOwnPropertyDescriptor(globalThis,name);
  t.after(()=>{if(previous)Object.defineProperty(globalThis,name,previous);else delete globalThis[name];});
  globalThis[name]=value;
 }
 const ui={
  $:id=>id==='city-map'?display:{hidden:true,getBoundingClientRect:()=>({width:0,height:0})},visible:id=>id==='map-panel',
  mapView:{cx:0,cz:0,scale:.08},mapData:data,
  world:{getPublicElevatedAreaMap:()=>[],getScenicRoutes:()=>[],getMapPose:()=>({x:0,z:0,yaw:0})},
  trail:{points:()=>[]},journey:{exploration:{current:()=>null}},filteredPois:()=>[],visited:new Set(),
 };
 const map=createMapController(ui);
 function tick(){
  assert.equal(frames.size,1);
  const [[id,fn]]=frames;frames.delete(id);fn();
 }
 return {ui,map,display,frames,tick,rect};
}

test('real city preview precedes complete road cache and repeated paints reuse it',t=>{
 const {ui,map,display,tick,frames}=fixture(t);
 map.drawMap();map.drawMap();tick();
 assert.equal(ui.mapBaseSignature,undefined);
 assert.equal(ui.mapBase,undefined);
 const terrain=display.images[0];
 assert.ok(terrain.strokes.includes('#6daac0'));
 assert.ok(display.strokes.includes('#f7d27d'));
 const count=terrain.strokes.length;
 tick();
 assert.equal(ui.mapBase,terrain);
 assert.ok(terrain.strokes.length>=count+data.roads.length);
 assert.ok(terrain.strokes.includes('#9b9485'));
 const complete=terrain.strokes.length;
 map.drawMap();tick();
 assert.equal(display.images.at(-1),terrain);
 assert.equal(terrain.strokes.length,complete);
 assert.equal(frames.size,0);
});

test('zero rect recovers, changed view discards pending work, close cancels and reopen completes',t=>{
 const {ui,map,display,tick,frames,rect}=fixture(t);
 rect.width=0;map.drawMap();tick();
 assert.equal(display.images.length,0);
 rect.width=900;tick();
 const first=display.images.at(-1);
 ui.mapView.cx+=100;tick();
 const second=display.images.at(-1);
 assert.notEqual(second,first);
 assert.equal(ui.mapBase,undefined);
 map.stopMapDrawing();
 assert.equal(frames.size,0);
 map.drawMap();tick();tick();
 assert.notEqual(ui.mapBase,second);
 assert.equal(display.images.at(-1),ui.mapBase);
 assert.equal(frames.size,0);
});

test('failed road stroke never replaces a completed cache and retry can finish',t=>{
 const {ui,map,display,tick}=fixture(t);
 map.drawMap();tick();tick();
 const old=ui.mapBase,signature=ui.mapBaseSignature;
 ui.mapView.scale=.0137;map.drawMap();tick();
 display.images.at(-1).getContext().stroke=()=>{throw Error('canvas lost');};
 assert.throws(tick,/canvas lost/);
 assert.equal(ui.mapBase,old);
 assert.equal(ui.mapBaseSignature,signature);
 map.drawMap();tick();tick();
 assert.notEqual(ui.mapBase,old);
 assert.notEqual(ui.mapBaseSignature,signature);
});
