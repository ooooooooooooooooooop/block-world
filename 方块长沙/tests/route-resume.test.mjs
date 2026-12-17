import test from 'node:test';
import assert from 'node:assert/strict';
import {createJourney} from '../src/journey.mjs';
import {planCurrentRoute,resumeDestination} from '../src/route-resume.mjs';

const ordinary={id:'ordinary',world:{x:0,z:0}};
const pois=[ordinary];
const restore=saved=>createJourney({saved:saved.journey}).exploration;

test('a saved in-progress stop replans from the passport, including legacy saves without a route key',()=>{
  const journey=createJourney();
  journey.exploration.start('xiangjiang-night');
  const stop=journey.exploration.go();
  for(const routeItineraryStopKey of [undefined,stop.key,'obsolete:stop']){
    const saved={journey:journey.snapshot(),routePoiId:ordinary.id,routeItineraryStopKey};
    assert.deepEqual(resumeDestination(saved,restore(saved),pois),{...stop.destination,itineraryStopKey:stop.key});
  }
  journey.exploration.pause();
  const saved={journey:journey.snapshot(),routePoiId:ordinary.id};
  assert.equal(resumeDestination(saved,restore(saved),pois),ordinary);
  saved.routeItineraryStopKey=stop.key;
  assert.equal(resumeDestination(saved,restore(saved),pois),null);
});

test('a saved check-in suppresses both replan and duplicate receipt even with a stale saved destination',()=>{
  const journey=createJourney();
  journey.exploration.start('xiangjiang-night');
  const stop=journey.exploration.go();
  const arrival={anchorId:stop.key,role:stop.role,sourceVersion:stop.sourceVersion};
  assert.equal(journey.exploration.arrive(arrival),true);
  const saved={journey:journey.snapshot(),routePoiId:ordinary.id,routeItineraryStopKey:stop.key};
  const resumed=restore(saved);
  assert.equal(resumeDestination(saved,resumed,pois),null);
  assert.equal(resumed.arrive(arrival),false);
  assert.deepEqual(resumed.snapshot().active.receipts,saved.journey.explorationV1.active.receipts);
});

test('cancel during preparation skips planning and replacing a running request discards its result',async()=>{
  let revision=0;
  const request=(prepare,plan)=>{
    const id=++revision;
    return planCurrentRoute({prepare,plan,isCurrent:()=>id===revision});
  };
  const graph=Promise.withResolvers();
  const cancelled=request(()=>graph.promise,()=>assert.fail('cancelled request entered planner'));
  revision++;
  graph.resolve();
  assert.equal(await cancelled,null);

  const pending=Promise.withResolvers(),entered=Promise.withResolvers();
  const previous=request(()=>{},isCurrent=>{entered.resolve(isCurrent);return pending.promise;});
  const previousIsCurrent=await entered.promise;
  const next={reachable:true,poiId:ordinary.id};
  assert.equal(await request(()=>{},()=>next),next);
  assert.equal(previousIsCurrent(),false);
  pending.resolve({reachable:true,itineraryStopKey:'obsolete:stop'});
  assert.equal(await previous,null);
});

test('cold streaming invalidation replans the current intent, with bounded retries',async()=>{
  const result={reachable:true},changed=new Error('navigation-environment-changed');
  let attempts=0;
  assert.equal(await planCurrentRoute({prepare:()=>{},isCurrent:()=>true,plan:()=>{
    if(++attempts===1)throw changed;
    return result;
  }}),result);
  assert.equal(attempts,2);

  attempts=0;
  await assert.rejects(planCurrentRoute({prepare:()=>{},isCurrent:()=>true,plan:()=>{
    attempts++;
    throw changed;
  }}),changed);
  assert.equal(attempts,3);

  let current=true;
  assert.equal(await planCurrentRoute({prepare:()=>{},isCurrent:()=>current,plan:()=>{
    assert.equal(current,true);
    current=false;
    throw changed;
  }}),null);
});
