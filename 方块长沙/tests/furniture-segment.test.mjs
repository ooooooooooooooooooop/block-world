import test from 'node:test';
import assert from 'node:assert/strict';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {hitsBuilding,hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';
test('a segment catches a ten-centimetre screen skipped by endpoints and handles rotated screens',()=>{
 for(const angle of[0,.017334,Math.PI/4]){
  const tx=Math.cos(angle),tz=Math.sin(angle),entry={furniture:[{x:10,z:20,alongX:tx,alongZ:tz,halfAlong:3,halfAcross:.05,minY:0,maxY:4}]};
  const a={x:10-tz*(-.12),z:20+tx*(-.12),y:0},b={x:10-tz*.12,z:20+tx*.12,y:0};
  assert.equal(hitsFurniture(entry,a.x,a.z,0),false);assert.equal(hitsFurniture(entry,b.x,b.z,0),false);
  assert.equal(segmentHitsFurniture(entry,a,b,()=>0),true);
  assert.equal(segmentHitsFurniture(entry,{x:10+tx*5,z:20+tz*5},{x:10+tx*6,z:20+tz*6},()=>0),false);
  assert.equal(segmentHitsFurniture(entry,a,b,()=>5),false);
  assert.equal(segmentHitsFurniture(entry,{...a,y:2},{...b,y:2}),true);
  assert.equal(segmentHitsFurniture(entry,{...a,y:5},{...b,y:5}),false);
 }
});
test('a thin circular post is caught between samples and floor support clears a stair underside',()=>{
 const entry={furniture:[{x:0,z:0,radius:.02,minY:0,maxY:3}]};
 assert.equal(segmentHitsFurniture(entry,{x:-.1,z:0},{x:.1,z:0},()=>0),true);
 assert.equal(segmentHitsFurniture(entry,{x:-.1,z:.03},{x:.1,z:.03},()=>0),false);
 const tread={furniture:[{x:0,z:0,halfX:.2,halfZ:.2,minY:1.84,maxY:1.999}]};
 assert.equal(segmentHitsFurniture(tread,{x:-.3,z:0},{x:.3,z:0},()=>2),false);
 assert.equal(segmentHitsFurniture(tread,{x:-.3,z:0},{x:.3,z:0},()=>1),true);
});
test('a translated actor touching a floor or ceiling stays clear while real penetration still collides',()=>{
 for(const base of[0,62.5,63.4,1200]){
  const y=base+13.2+.1,top=base+(13.2+.1),solid={polygon:[[-1,-1],[1,-1],[1,1],[-1,1]],minY:top-.32,maxY:top};
  const entry={furniture:[{x:0,z:0,halfX:1,halfZ:1,minY:solid.minY,maxY:solid.maxY}]};
  for(const feet of[y,top-Number.EPSILON*Math.max(1,top)]){
   assert.equal(hitsBuilding(solid,0,0,feet),false);assert.equal(hitsFurniture(entry,0,0,feet),false);
   assert.equal(segmentHitsFurniture(entry,{x:-2,z:0,y:feet},{x:2,z:0,y:feet}),false);
   assert.equal(segmentHitsFurniture(entry,{x:-2,z:0},{x:2,z:0},()=>feet),false);
  }
  assert.equal(hitsBuilding(solid,0,0,top-.001),true);assert.equal(hitsFurniture(entry,0,0,top-.001),true);
  const ceiling={...solid,minY:y+ACTOR_BODY.height,maxY:y+2.2};assert.equal(hitsBuilding(ceiling,0,0,y),false);assert.equal(hitsBuilding(ceiling,0,0,y+.001),true);
 }
});
