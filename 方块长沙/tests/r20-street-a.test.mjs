import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {productionPlaces} from '../src/city-experience.mjs';
import {VENUES} from '../src/venue-registry.mjs';
import {wuyiStart} from '../src/wuyi-bounds.mjs';
import {resolveSpawnOrientation} from '../src/spawn-presets.mjs';
import {streetLifePlacement} from '../src/street-life.mjs';
import {prepareRoadSection,roadSectionSurfaceAt} from '../src/road-sections.mjs';
import {classifyRideBand} from '../src/bike-motion.mjs';
import {regionContains} from '../src/surface-openings.mjs';
import {sampleBaseTerrain} from '../src/world.mjs';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const {spots}=read('street-life');
const original=spots.slice(0,20),added=spots.slice(20);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const byId=id=>spots.find(s=>s.id===id);
const docks=['bike-dock','scooter-dock'];
const coverage=(list,p)=>docks.map(kind=>list.some(s=>s.kind===kind&&distance(s,p)<=250));

test('R20 estimates have distinct identities, clear spawn, entrances and other footprints',()=>{
  assert.equal(original.at(-1).id,'wuyi-bike-dock');
  assert.equal(added.length,22);
  assert.equal(new Set(spots.map(s=>s.id)).size,spots.length);
  const radius=s=>Math.hypot(s.width,s.depth)/2;
  for(const s of added){
    assert.ok(s.id&&s.surface&&s.district&&s.label);
    assert.equal(s.estimated,true);
    assert.equal(s.source,'curated-street-life-estimate');
    assert.match(s.evidenceNote,/fc6b9dc3.+米.+精度未知.+非实测/);
    assert.ok(!['gps','lon','lat'].some(k=>k in s));
    assert.ok(distance(s,wuyiStart)>radius(s)+3,s.id);
    for(const v of VENUES)for(const p of [v.door,...v.outdoorReturnPoints])
      assert.ok(distance(s,p)>radius(s)+1,s.id+' / '+v.id);
    for(const other of spots)if(other!==s)
      assert.ok(distance(s,other)>radius(s)+radius(other)+1,s.id+' / '+other.id);
    if(docks.includes(s.kind))assert.equal(s.kind,s.interactionKind);
    if(s.kind==='tea')assert.equal(s.serviceId,s.id==='juzizhou-tea'?'orange-isle':'youlan');
  }
  assert.equal(byId('huangxing-tofu').interactionKind,'food-stinky-tofu');
  const tea=byId('wuyi-south-tea'),bench=byId('wuyi-south-bench');
  const {yaw}=resolveSpawnOrientation('wuyi',wuyiStart);
  assert.ok(distance(tea,wuyiStart)<=40&&distance(bench,wuyiStart)<=60);
  assert.ok((tea.x-wuyiStart.x)*Math.sin(yaw)-(tea.z-wuyiStart.z)*Math.cos(yaw)>0);
});

const areas=read('public-areas').chunks;
const {chunkSize}=read('world-manifest');
const surfaces=new Map();
function surfaceFor({x,z}){
  const key=Math.floor(x/chunkSize)+'_'+Math.floor(z/chunkSize);
  if(surfaces.has(key))return surfaces.get(key);
  const chunk=read('chunks/'+key),local=areas[key]??[];
  const entry={originX:chunk.ix*chunkSize,originZ:chunk.iz*chunkSize,terrain:chunk.terrain};
  const roads=chunk.roads.filter(r=>!local.some(a=>a.id===r.id)).map(r=>prepareRoadSection({
    ...r,points:r.points.map(([x,y,z])=>({x,y,z})),groundConforming:r.elevationMode==='ground',
  },entry));
  const site={areas:local,roads,water:chunk.water,heightAt:(x,z)=>sampleBaseTerrain(entry,x,z),
    blocked:(x,z)=>chunk.buildings.some(b=>regionContains(b,x,z))};
  surfaces.set(key,site);
  return site;
}

test('rotated footprints pass terrain, water, buildings and protected corridor checks',()=>{
  for(const s of added){
    const site=surfaceFor(s);
    assert.ok(Number.isFinite(streetLifePlacement(s,site)),s.id);
    assert.equal(streetLifePlacement(s,{...site,blocked:()=>true}),null);
    if(s.support==='verge')assert.equal(streetLifePlacement({...s,x:s.x+500},site),null);
  }
});

test('each new rack has a clear static riding strip on its host within scan radius',()=>{
  for(const s of added.filter(s=>docks.includes(s.kind))){
    const site=surfaceFor(s);
    const area=site.areas.find(a=>a.sourceKey===s.surface);
    const road=site.roads.find(r=>(r.sourceKey??'way/'+r.id)===s.surface);
    // Sweep parallel to the rack. Dynamic actors and actual mounts need live play.
    const free=(u,v)=>{
      const x=s.x+u*Math.cos(s.yaw)+v*Math.sin(s.yaw);
      const z=s.z-u*Math.sin(s.yaw)+v*Math.cos(s.yaw);
      if(site.blocked(x,z)||site.water.some(w=>regionContains(w,x,z)))return false;
      if(area)return regionContains(area,x,z)&&classifyRideBand({...area,outdoorPublicArea:true}).allowed;
      const band=roadSectionSurfaceAt(road,x,z,site.heightAt(x,z));
      return band&&road.crossSection.bands.some(b=>b.role===band.role&&b.rideBand.allowed);
    };
    const clear=[1.6,2,2.4,2.8,3].some(offset=>
      [-2,-1,0,1,2].every(u=>[-.45,0,.45].every(v=>free(u,offset+v))));
    assert.ok(clear,s.id);
  }
});

test('six fixed centres and spawn count physical entrances once at 150 m',()=>{
  const count=(list,p)=>[...list.filter(s=>s.interactionKind||s.kind==='tea'),...VENUES.map(v=>v.door)]
    .filter(s=>distance(s,p)<=150).length;
  for(const [x,z,before,after] of [
    [-2765.694,7.011,6,8],[-2895.7653113048677,824.7945085713209,0,4],
    [-3094.543,723.84,2,5],[-3619.95,1282.696,10,12],[-4299.465,1147.033,0,4],
    [-6357.486,1789.196,0,4],[wuyiStart.x,wuyiStart.z,6,8],
  ]){
    const p={x,z};
    assert.equal(count(original,p),before);
    assert.equal(count(spots,p),after);
    assert.deepEqual(coverage(spots,p),[true,true]);
    const nearby=spots.filter(s=>distance(s,p)<=150);
    assert.ok(nearby.some(s=>s.interactionKind==='river-bench'));
    assert.ok(nearby.some(s=>['tea','tofu','noodles'].includes(s.kind)));
  }
});

test('production POI coverage at 250 m is planar, independent of route availability',t=>{
  const records=productionPlaces(read('pois').records)
    .filter(p=>Number.isFinite(p.world?.x)&&Number.isFinite(p.world?.z));
  assert.equal(records.length,298);
  assert.equal(new Set(records.map(p=>p.name)).size,298);
  function stats(list){
    const pairs=records.map(p=>coverage(list,p.world));
    return [pairs.filter(([b])=>b).length,pairs.filter(([,e])=>e).length,
      pairs.filter(([b,e])=>b&&e).length,pairs.filter(([b,e])=>!b&&!e).length];
  }
  assert.deepEqual(stats(original),[2,21,2,277]);
  t.diagnostic('bike, ebike, both, neither = '+stats(spots));
  assert.deepEqual(stats(spots),[41,41,41,257]);
  for(const prefix of ['jiefang','taiping','fujia','xiangjiang-promenade'])
    assert.ok(distance(byId(prefix+'-dock'),byId(prefix+'-bike-dock'))<=25);
});
