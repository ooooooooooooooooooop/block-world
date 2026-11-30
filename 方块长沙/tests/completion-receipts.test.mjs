import test from 'node:test';
import assert from 'node:assert/strict';
import {createJourney} from '../src/journey.mjs';
import {ITINERARIES} from '../src/itineraries.mjs';
import {PHOTO_LOOKOUTS} from '../src/city-experience.mjs';
import {completionReceiptText} from '../src/game-hud.mjs';
import {setLocale} from '../src/i18n.mjs';

const at='2026-11-30T08:00:00.000Z';
const stamps=PHOTO_LOOKOUTS.map(({id},i)=>({id,photoId:`photo-${i}`}));
const persist=journey=>JSON.parse(JSON.stringify(journey.snapshot()));

function finish(exploration,theme,check){
  assert.equal(exploration.start(theme.id),true);
  for(const [index,stop] of theme.stops.entries()){
    assert.equal(exploration.go(),stop);
    const {key:anchorId,role,sourceVersion}=stop;
    const arrival={anchorId,role,sourceVersion};
    assert.equal(exploration.arrive({...arrival,anchorId:'wrong'},at),false);
    assert.equal(exploration.arrive(arrival,at),true);
    check?.(index);
    assert.equal(exploration.arrive(arrival,at),false);
    exploration.next();
  }
  exploration.end();
}

test('each of eight themes completes only on its last check-in, even if replayed after reload',()=>{
  const events=[],onComplete=event=>events.push(event);
  const original=createJourney({onComplete});
  assert.equal(ITINERARIES.length,8);
  for(const [i,theme] of ITINERARIES.entries()){
    finish(original.exploration,theme,index=>assert.equal(events.length,i+Number(index===theme.stops.length-1)));
    assert.deepEqual(events[i],{kind:'itinerary',id:theme.id,at});
  }
  const saved=persist(original);
  const restored=createJourney({saved,onComplete});
  for(const theme of ITINERARIES)finish(restored.exploration,theme);
  assert.deepEqual(restored.snapshot().explorationV1,saved.explorationV1);
  assert.equal(events.length,8);
});

test('only the fifth distinct known stamp completes the collection, and reload stays silent',()=>{
  const events=[],onComplete=event=>events.push(event);
  const original=createJourney({onComplete});
  original.recordPhotoStamps([...stamps.slice(0,4),stamps[0],{id:'unknown'},null],{at});
  assert.equal(original.snapshot().photoCollection,null);
  assert.deepEqual(events,[]);
  original.recordPhotoStamps(stamps.slice(4),{at});
  original.recordPhotoStamps(stamps,{at});
  original.recordPhotoStamps([],{at});
  const saved=persist(original),restored=createJourney({saved,onComplete});
  restored.recordPhotoStamps(stamps,{at});
  assert.deepEqual(restored.snapshot(),saved);
  assert.deepEqual(saved.photoCollection,{at});
  assert.deepEqual(events,[{kind:'photo',at}]);
});

test('legacy album and itinerary evidence is reviewable, corrupt records are discarded silently',()=>{
  const onComplete=()=>assert.fail('restore announced a completion');
  const theme=ITINERARIES[0],original=createJourney();
  finish(original.exploration,theme);
  const saved=persist(original),trip=saved.explorationV1.completed[theme.id];
  trip.at={bad:true};
  trip.extra='discard';
  saved.explorationV1.completed.unknown=trip;
  saved.explorationV1.completed[ITINERARIES[1].id]={receipts:[]};
  saved.photoStamps=['unknown',null,stamps[0].id,stamps[0].id];
  saved.photoCollection={at};
  const restored=createJourney({saved,onComplete,legacyVisited:{bad:true}});
  assert.deepEqual(Object.keys(restored.snapshot().explorationV1.completed),[theme.id]);
  assert.deepEqual(restored.snapshot().explorationV1.completed[theme.id],{at,receipts:trip.receipts});
  assert.deepEqual(restored.snapshot().photoStamps,[stamps[0].id]);
  assert.equal(restored.snapshot().photoCollection,null);
  restored.recordPhotoStamps(stamps,{restoring:true});
  assert.deepEqual(restored.snapshot().photoCollection,{at:null});
  const oldSave=createJourney({saved:{photoStamps:stamps.map(stamp=>stamp.id)},onComplete});
  assert.deepEqual(oldSave.snapshot().photoCollection,{at:null});
});

test('receipt display and announcement strings are fully localized',t=>{
  t.after(()=>setLocale('zh-CN'));
  const trip={kind:'itinerary',id:'xiangjiang-night'},photo={kind:'photo'};
  setLocale('zh-CN');
  assert.deepEqual(completionReceiptText(trip),{title:'已完成：湘江夜景线',detail:'已打卡 4/4 站'});
  assert.deepEqual(completionReceiptText(photo),{title:'地标留影集齐了',detail:'已收集 5/5 枚地标留影朱印'});
  setLocale('en');
  assert.deepEqual(completionReceiptText(trip),{title:'Completed: Xiang River at Night',detail:'4/4 stops checked in'});
  assert.deepEqual(completionReceiptText(photo),{title:'Photo stamp collection complete',detail:'5/5 landmark photo stamps collected'});
  for(const {id} of ITINERARIES)assert.doesNotMatch(completionReceiptText({kind:'itinerary',id}).title,/\p{Script=Han}/u);
});
