import test from 'node:test';
import assert from 'node:assert/strict';
import {buildingIntersectsMinimap,updateFishingMeter} from '../src/game-hud.mjs';
import {bindMinimapTap,focusModal,modalTabStops} from '../src/game-input.mjs';

test('minimap consumes a single tap once and ignores drags, cancellations and multiple fingers',()=>{
 const events={},button={},point={identifier:1,clientX:44,clientY:50};
 let opened=0,prevented=0;
 bindMinimapTap(button,target=>{assert.equal(target,button);opened++;},(_,type,fn)=>{events[type]=fn;});
 const down=()=>events.touchstart({touches:[point]});
 const up=()=>events.touchend({touches:[],changedTouches:[point],cancelable:true,preventDefault(){prevented++;}});
 down();events.touchmove({touches:[{...point,clientX:90}]});up();
 down();events.touchcancel();up();
 down();events.touchstart({touches:[point,{...point,identifier:2}]});up();
 assert.deepEqual([opened,prevented],[0,0]);
 down();up();up();
 assert.deepEqual([opened,prevented],[1,1]);
});

test('minimap includes crossing buildings, edge strokes and object vertices but rejects distant footprints',()=>{
 const cache=new WeakMap(),inside=ring=>buildingIntersectsMinimap(ring,0,0,10,cache);
 const crossing=[[-30,-1],[30,-1],[30,1],[-30,1]];
 assert.ok(inside(crossing));
 assert.ok(inside([{x:10,z:10},{x:21,z:10},{x:21,z:20}]));
 assert.ok(!inside([[11,0],[14,0],[13,1]]));
 assert.ok(!inside([]));
 assert.ok(!buildingIntersectsMinimap(crossing,0,20,10,cache));
});

test('opening a modal reads layout only up to the first visible priority stop',()=>{
 let reads=0,focused;
 const doc={defaultView:{getComputedStyle:el=>({visibility:el.visibility})}};
 const control=(tabIndex,visibility='visible')=>({
  isConnected:true,ownerDocument:doc,tabIndex,visibility,
  matches:()=>false,closest:()=>null,getClientRects(){reads++;return [{}];},focus(){focused=this;},
 });
 const natural=control(0),later=control(2),hidden=control(1,'hidden'),first=control(1);
 const panel={contains:()=>false,querySelector:()=>null,querySelectorAll:()=>[natural,later,hidden,first]};
 focusModal(panel);
 assert.equal(focused,first);
 assert.equal(reads,2);
 assert.deepEqual(modalTabStops(panel),[first,later,natural]);
});

test('inactive fishing HUD stops writing after reset and still handles the next cast',()=>{
 let writes=0;
 const meter={hidden:false,dataset:new Proxy({},{set(obj,key,value){writes++;obj[key]=value;return true;}})};
 const doc={getElementById:id=>id==='fishing-meter'?meter:null};
 updateFishingMeter(doc,null);
 const reset=writes;
 assert.ok(reset>0);
 for(let frame=0;frame<60;frame++)updateFishingMeter(doc,null);
 assert.equal(writes,reset);
 updateFishingMeter(doc,{phase:'charging',rod:{charge:.5}});
 assert.equal(meter.hidden,false);
 updateFishingMeter(doc,null);
 assert.equal(meter.hidden,true);
 assert.equal(meter.dataset.phase,'idle');
});
