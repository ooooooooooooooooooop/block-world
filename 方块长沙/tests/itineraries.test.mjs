import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SCENIC_DATA} from '../src/scenic-data.mjs';
import {buildItineraries,createItineraryProgress,createPassportLedger,ITINERARIES} from '../src/itineraries.mjs';

const at = '2026-11-28T12:00:00.000Z';
const arrival = stop => ({anchorId:stop.key,role:stop.role,sourceVersion:stop.sourceVersion});

test('themes select only qualified scenic source stops and preserve observation-only stops', () => {
  assert.deepEqual(ITINERARIES.map(theme => [theme.id,theme.stops.length]), [
    ['orange-isle',11],['yuelu-mountain',5],['yanghu-wetland',5],['houhu-art-park',5],
    ['old-town',6],['xiangjiang-night',4],['yanghu-houhu-ride',4],['xiangjiang-culture',3],
  ]);
  for(const theme of ITINERARIES){
    assert.ok(theme.title&&!/[?\uFFFD]/.test(theme.title),`corrupted itinerary title: ${theme.id}`);
    for(const stop of theme.stops){
      assert.ok(stop.name&&!/[?\uFFFD]/.test(stop.name),`corrupted stop name: ${stop.key}`);
    }
  }
  assert.equal(SCENIC_DATA.areas.length,6);
  for(const theme of ITINERARIES.slice(0,4)){
    const area=SCENIC_DATA.areas.find(a=>a.id===theme.id);
    const original=area.stops.filter(s=>theme.id!=='yuelu-mountain'||['academy','fengyu-garden','academy-museum','aiwan','lushan'].includes(s.id));
    assert.deepEqual(theme.stops.map(s=>[s.key,s.role,s.sourceVersion]),
      original.map(s=>[`${area.id}:${s.id}:arrival`,s.role,SCENIC_DATA.version]));
  }
  assert.deepEqual(ITINERARIES[1].stops.map(stop => stop.key.split(':')[1]),
    ['academy','fengyu-garden','academy-museum','aiwan','lushan']);
  assert.equal(ITINERARIES[0].stops[3].poiId,null);
  assert.equal(ITINERARIES[0].stops[3].key,'orange-isle:entry:arrival');
  const damaged=structuredClone(SCENIC_DATA);
  damaged.areas[0].stops[0].nodeId=0;
  assert.equal(buildItineraries(damaged).some(theme=>theme.id==='orange-isle'),false);
});

test('active stop receipts survive reload, skipping preserves gaps, and replay starts empty', () => {
  let trip=createItineraryProgress();
  trip.start('houhu-art-park');
  const first=trip.current();
  assert.equal(trip.arrive(arrival(first),at),false);
  assert.equal(trip.go(),first);
  assert.equal(trip.arrive({...arrival(first),sourceVersion:'stale'},at),false);
  assert.equal(trip.arrive({...arrival(first),anchorId:'other'},at),false);
  assert.equal(trip.arrive(arrival(first),at),true);
  assert.equal(trip.arrive(arrival(first),at),false);
  const restored=createItineraryProgress(trip.snapshot());
  assert.equal(restored.snapshot().active.paused,true);
  assert.equal(restored.snapshot().active.receipts[first.key].anchorId,first.key);
  trip=restored;
  trip.next();
  const skipped=trip.current();
  const last=trip.snapshot().active.order.at(-1);
  assert.equal(trip.moveRemaining(last,-1),true);
  trip.next();
  while(trip.current()){assert.equal(trip.arrive(arrival(trip.go()),at),true);trip.next();}
  assert.deepEqual(trip.snapshot().completed,{});
  assert.equal(trip.retrySkipped(),true);
  assert.equal(trip.current().key,skipped.key);
  assert.equal(trip.arrive(arrival(trip.go()),at),true);
  assert.equal(Object.keys(trip.snapshot().completed['houhu-art-park'].receipts).length,5);
  trip.end();trip.start('houhu-art-park');
  assert.deepEqual(trip.snapshot().active.receipts,{});
});

test('passport uses primary district, keeps children and scene discoveries exclusive of totals', () => {
  const places=[
    {id:'p',district:'岳麓区',districts:['岳麓区','望城区'],world:{x:0,z:0}},
    {id:'p',district:'望城区'},
    {id:'c',parentId:'p',district:'岳麓区'},
    {id:'u',district:null},
    {id:'closed',district:'宁乡市',productionScope:{status:'excluded'}},
    {id:'scene:example',district:'岳麓区'},
  ];
  const ledger=createPassportLedger(places)({discoveries:{p:{id:'p'},c:{id:'c'},'scene:example':{id:'scene:example'}}});
  assert.equal(ledger.total,2);
  assert.equal(ledger.pending,1);
  assert.equal(ledger.rows.length,10);
  assert.equal(ledger.rows.find(r=>r.name==='岳麓区').visited,1);
  assert.equal(ledger.rows.find(r=>r.name==='岳麓区').children,1);
  assert.equal(ledger.rows.find(r=>r.name==='望城区').total,0);
  assert.equal(ledger.rows.find(r=>r.name==='归属待核').total,1);
  assert.equal(ledger.rows.find(r=>r.name==='宁乡市').open,false);
  assert.deepEqual(ledger.alongWay.map(p=>p.id),['scene:example']);
  const records=JSON.parse(readFileSync(new URL('../data/pois.json',import.meta.url),'utf8')).records;
  const production=createPassportLedger(records)();
  assert.equal(production.rows.filter(row=>!row.open).reduce((sum,row)=>sum+row.total,0),0);
});
