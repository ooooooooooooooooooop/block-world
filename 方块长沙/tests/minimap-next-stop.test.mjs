import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutNextStop,updateNextStopLabel} from '../src/game-hud.mjs';
import {mapProjection} from '../src/map-navigation.mjs';

const size=196,project=mapProjection(0,0,size/440,size,size);
const stop={key:'line:second',name:'江神庙'};
const active={order:['line:first',stop.key],index:1,paused:false,receipts:{}};
const route={reachable:true,itineraryStopKey:stop.key,destination:{world:{x:110,z:-55}}};
const player={x:86,y:86,width:24,height:24};
const marker=(r=route,s=stop,a=active)=>layoutNextStop(r,s,a,project,size,[player]);

test('the hollow marker projects the route destination and clears the player arrow',()=>{
  assert.deepEqual(marker(),{x:147,y:73.5,angle:null,label:''});
  const near=marker({...route,destination:{world:{x:0,z:0}}});
  assert.equal(Math.hypot(near.x-98,near.y-98),23);
});

test('an off-map stop intersects the inner square along its original bearing',()=>{
  const far={...route,destination:{world:{x:880,z:-440}}};
  assert.deepEqual(marker(far),{x:166,y:64,angle:Math.atan2(-1,2),label:'下一站 · 江神庙'});
});

test('mismatched and unreachable routes, cancellation and arrival clear marker and label',()=>{
  const label={textContent:'',hidden:true};
  const far={...route,destination:{world:{x:880,z:-440}}};
  for(const cleared of [
    marker({...far,itineraryStopKey:'line:other'}),
    marker({...far,reachable:false}),
    marker(null),
    marker(far,stop,null),
    marker(far,stop,{...active,paused:true}),
    marker(far,stop,{...active,receipts:{[stop.key]:{stopKey:stop.key}}}),
    marker(far,stop,{...active,index:0}),
  ]){
    updateNextStopLabel(label,marker(far));
    assert.deepEqual(label,{textContent:'下一站 · 江神庙',hidden:false});
    assert.equal(cleared,null);
    updateNextStopLabel(label,cleared);
    assert.deepEqual(label,{textContent:'',hidden:true});
  }
  updateNextStopLabel(label,marker(far));
  updateNextStopLabel(label,marker());
  assert.deepEqual(label,{textContent:'',hidden:true});
});
