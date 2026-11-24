import test from'node:test';import assert from'node:assert/strict';import{sweptFootHeight}from'../src/walk-trace.mjs';
test('a raised leading-foot contact keeps its accepted height through a lower centre-sampled approach',()=>{assert.ok(Math.abs(sweptFootHeight({x:0,y:55.9,z:0},{x:1,y:55.8,z:0},.5,0,55.3)-55.85)<1e-10);});
test('a real higher tread remains above the interpolated movement sweep',()=>{assert.equal(sweptFootHeight({x:0,y:0,z:0},{x:1,y:.3,z:0},.5,0,.3),.3);});
test('committed feet endpoints never fill a missing floor sample',()=>{assert.equal(sweptFootHeight({x:0,y:.3,z:0},{x:1,y:.3,z:0},.5,0,null),null);});
