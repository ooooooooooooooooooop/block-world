import test from 'node:test';import assert from 'node:assert/strict';
import {createPlaceBindings} from '../src/place-bindings.mjs';
import {createJourney} from '../src/journey.mjs';
import {createCityExperience} from '../src/city-experience.mjs';
const poi=(id,n,x=0)=>({id,name:id,world:{x,y:0,z:0},position:{osmType:'way',osmId:n}});
const anchor=(id,x=100,y=8)=>({id,role:'observation',owner:'loaded',public:true,world:{x,y,z:0},source:{url:'real public ground'},sourceVersion:'v1'});
test('arrival belongs to the supported public anchor, not the representative radius or nearest child',()=>{
 const parent=poi('park',1),child=poi('statue',2,100),b=createPlaceBindings([parent,child]);
 for(const p of [parent,child])b.addAnchor(b.get(p).objectId,anchor(p.id));
 assert.deepEqual(b.arrivals({x:0,y:8,z:0},{canReach:()=>true}),[],'standing at the representative is not arrival');
 const visits=b.arrivals({x:99,y:8,z:0},{canReach:()=>true});assert.deepEqual(new Set(visits.map(v=>v.poiId)),new Set(['park','statue']));
 assert.ok(visits.every(v=>v.role==='observation'&&v.distance===1));
});
test('public arrival rejects a wall, another storey, private point and unloaded owner',()=>{
 const p=poi('museum',3),b=createPlaceBindings([p]);b.addAnchor(b.get(p).objectId,anchor('view'));
 assert.equal(b.arrivals({x:99,y:8,z:0},{canReach:()=>false}).length,0,'physical wall blocks short-range eligibility');
 assert.equal(b.arrivals({x:100,y:12,z:0},{canReach:()=>true}).length,0);
 b.addAnchor(b.get(p).objectId,{...anchor('private',0),public:false});assert.equal(b.arrivals({x:0,y:8,z:0},{canReach:()=>true}).length,0);
 b.release('loaded');assert.equal(b.arrivals({x:100,y:8,z:0},{canReach:()=>true}).length,0);
});
test('fitted public entrances drive both visit targets and immutable saved arrival evidence',()=>{
 const p=poi('museum',4),b=createPlaceBindings([p]),records=[{id:'door',objectId:b.get(p).objectId,spaceId:'entry',owner:'loaded',layoutStatus:'fitted',anchorRole:'entrance',source:'door source',sourceVersion:'v2',points:[{x:200,y:8,z:0},{x:202,y:8,z:0}]}];
 const targets=b.publicDestinations({x:198,y:8,z:0},{records}),visits=b.arrivals({x:198,y:8,z:0},{records,canReach:()=>true});
 assert.equal(targets.museum.world.x,200);assert.equal(visits[0].anchorId,'door');
 const experience=createCityExperience([p]),state={x:198,z:0,visitTargets:targets};assert.equal(experience.nearby(state,{})[0].distance,2);
 const journey=createJourney();journey.discover(p,undefined,visits[0]);visits[0].source='mutated';
 const saved=journey.snapshot();assert.equal(saved.discoveries.museum.arrival.source,'door source');
 assert.deepEqual(createJourney({saved}).snapshot().discoveries,saved.discoveries);
});
