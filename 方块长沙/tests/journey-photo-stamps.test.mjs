import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {PHOTO_LOOKOUTS,completedLookout} from '../src/city-experience.mjs';
import {createJourney,guideSubjects} from '../src/journey.mjs';
import {openPhotoAlbum,readPhotoStamps,storeAlbumPhoto} from '../src/photo-album.mjs';
import {visibleObjectSubjects} from '../src/scene-subjects.mjs';

test('guide collapses legacy canopy pieces and typed aliases, preserving distinct same-name places',()=>{
  const subjects=Object.fromEntries([
    ['osm:1552467172','五一广场钢廊架'],['osm:way/1552467173','五一广场钢廊架'],['site:wuyi-steel-canopy','五一广场钢廊架'],
    ['osm:54321','旧街'],['osm:way/54321','旧街'],['osm:relation/12345','旧街'],
  ].map(([key,name])=>[key,{key,name,firstPhotoId:key}]));
  assert.deepEqual(guideSubjects({subjects}).map(subject=>subject.key),['site:wuyi-steel-canopy','osm:way/54321','osm:relation/12345']);
  assert.equal(Object.keys(subjects).length,6);
});

test('journey restores independent cycling mileage and keeps the walking-only goal',()=>{
  const journey=createJourney({saved:{schemaVersion:2,distance:45},distanceRidden:250});
  journey.observeDistance(49,1250);
  const restored=createJourney({saved:journey.snapshot(),distance:20,distanceRidden:5});
  assert.equal(restored.snapshot().distance,49);
  assert.equal(restored.snapshot().distanceRidden,1250);
  assert.equal(restored.goals().find(g=>g.id==='first-walk').done,false);
  assert.equal(restored.milestones({rows:[]}).find(g=>g.id==='first-ride').done,true);
});

// Exercise the request ordering and keep writes private until the commit event.
function albumFixture(legacy=null) {
  const stores=new Map();
  let version=legacy?1:0;
  if(legacy)stores.set('photos',new Map(legacy.map(photo=>[photo.id,photo])));
  let failure, beforeCommit;
  function transaction(names,mode,commit=()=>{}) {
    const draft=new Map([...stores].map(([name,records])=>[name,new Map(records)]));
    const queue=[];
    let aborted=false;
    function enqueue(action,request={}) {
      queue.push(()=>{request.result=action();if(!aborted)request.onsuccess?.();});
      return request;
    }
    function objectStore(name) {
      const records=draft.get(name);
      assert.ok(records,name);
      return {
        get:key=>enqueue(()=>records.get(key)),
        getAll:()=>enqueue(()=>[...records.values()]),
        count:()=>enqueue(()=>records.size),
        delete:key=>enqueue(()=>records.delete(key)),
        add:record=>enqueue(()=>{
          if(failure?.store===name){tx.error=failure.error;failure=null;tx.abort();return;}
          assert.ok(!records.has(record.id));
          records.set(record.id,structuredClone(record));
        }),
        openCursor(){
          const remaining=records.values(),request={};
          const next=()=>enqueue(()=>{
            const {done,value}=remaining.next();
            return done?null:{value,continue:next};
          },request);
          return next();
        },
      };
    }
    const tx={objectStore,abort(){aborted=true;},create(name){draft.set(name,new Map());return objectStore(name);}};
    setImmediate(()=>{
      while(queue.length&&!aborted)queue.shift()();
      if(mode==='readwrite'){beforeCommit?.(tx);beforeCommit=null;}
      if(aborted){tx.onabort?.();return;}
      for(const name of names)stores.set(name,draft.get(name));
      commit();
      tx.oncomplete?.();
    });
    return tx;
  }
  const db={transaction:(names,mode)=>transaction([names].flat(),mode),close(){}};
  const indexedDB={open(name,nextVersion){
    const request={result:db};
    assert.equal(name,'block-changsha-album');
    queueMicrotask(()=>{
      if(nextVersion===version){request.onsuccess();return;}
      const names=[...stores.keys()];
      const tx=transaction(names,'versionchange',()=>{version=nextVersion;request.onsuccess();});
      request.transaction=tx;
      db.createObjectStore=(store,{keyPath})=>{assert.equal(keyPath,'id');names.push(store);return tx.create(store);};
      request.onupgradeneeded({oldVersion:version});
    });
    return request;
  }};
  return {indexedDB,stores,fail(store,error){failure={store,error};},beforeCommit(check){beforeCommit=check;}};
}

const blob=new Blob(['capture'],{type:'image/png'});
const subjects=goal=>goal.objectIds.map(objectId=>({objectId,name:goal.title,visibleSamples:1}));

test('photo stamp is released at commit and survives duplicate photos, deletion and reload',async()=>{
  const fixture=albumFixture(),db=await openPhotoAlbum(fixture.indexedDB);
  const goal=PHOTO_LOOKOUTS[0],journey=createJourney();
  const photo={id:'original',blob,visibleSubjects:subjects(goal)};
  fixture.beforeCommit(()=>{
    assert.deepEqual(journey.snapshot().photoStamps,[]);
    assert.equal(fixture.stores.get('photoStamps').size,0);
  });
  const result=await storeAlbumPhoto(db,photo);
  journey.recordPhotoStamps(result.stamps);
  assert.deepEqual(journey.snapshot().photoStamps,[goal.id]);
  assert.deepEqual(result.stamps,[{id:goal.id,photoId:photo.id}]);
  const repeated=await storeAlbumPhoto(db,{...photo,id:'retry'});
  assert.equal(repeated.inserted,true);
  assert.deepEqual(repeated.stamps,[]);
  const tx=db.transaction('photos','readwrite');
  tx.objectStore('photos').delete(photo.id);
  tx.objectStore('photos').delete('retry');
  await new Promise(resolve=>{tx.oncomplete=resolve;});
  assert.equal(fixture.stores.get('photos').size,0);
  db.close();
  const reopened=await openPhotoAlbum(fixture.indexedDB),reloaded=createJourney();
  reloaded.recordPhotoStamps(await readPhotoStamps(reopened));
  reloaded.recordPhotoStamps(await readPhotoStamps(reopened));
  assert.deepEqual(reloaded.snapshot().photoStamps,[goal.id]);
  assert.equal(completedLookout(goal,reloaded.snapshot()),true);
});

test('abort, photo write failure and receipt write failure leave both stores empty',async()=>{
  const fixture=albumFixture(),db=await openPhotoAlbum(fixture.indexedDB);
  const photo={id:'failed',blob,visibleSubjects:subjects(PHOTO_LOOKOUTS[0])};
  fixture.beforeCommit(tx=>tx.abort());
  await assert.rejects(storeAlbumPhoto(db,photo),/存储事务未完成/);
  for(const store of ['photos','photoStamps']){
    const failure=new Error(store+' write failed');
    fixture.fail(store,failure);
    await assert.rejects(storeAlbumPhoto(db,photo),failure);
  }
  assert.equal(fixture.stores.get('photos').size,0);
  assert.deepEqual(await readPhotoStamps(db),[]);
  assert.equal((await storeAlbumPhoto(db,photo)).stamps.length,1);
});

test('v1 upgrade backfills committed images with ray evidence and keeps the first receipt',async()=>{
  const first=PHOTO_LOOKOUTS[0],pair=PHOTO_LOOKOUTS.find(goal=>goal.objectIds.length===2);
  const fixture=albumFixture([
    {id:'a',blob,visibleSubjects:subjects(first)},
    {id:'b',blob,visibleSubjects:subjects(first)},
    {id:'north',blob,visibleSubjects:subjects(pair).slice(0,1)},
    {id:'south',blob,visibleSubjects:subjects(pair).slice(1)},
    {id:'nearby',blob,placeBinding:{objectId:PHOTO_LOOKOUTS[2].objectIds[0]}},
    {id:'no-image',visibleSubjects:subjects(PHOTO_LOOKOUTS[3])},
    {id:'not-visible',blob,visibleSubjects:[{...subjects(PHOTO_LOOKOUTS[4])[0],visibleSamples:0}]},
  ]);
  const db=await openPhotoAlbum(fixture.indexedDB);
  assert.deepEqual(await readPhotoStamps(db),[{id:first.id,photoId:'a'}]);
  assert.equal(fixture.stores.get('photos').size,7);
});

test('only opaque first hits count and the two towers must appear in a single shutter frame',async()=>{
  const pair=PHOTO_LOOKOUTS.find(goal=>goal.objectIds.length===2),root=new THREE.Group();
  const camera=new THREE.PerspectiveCamera(65,1,.1,100);
  const object=(x,z,width)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(width,5,.3),new THREE.MeshBasicMaterial());
    mesh.position.set(x,0,z);root.add(mesh);
    return mesh;
  };
  const towers=pair.objectIds.map((objectId,i)=>({objectId,name:pair.title,roots:[object(i?2:-2,-8,1)]}));
  const db=await openPhotoAlbum(albumFixture().indexedDB);
  const save=id=>storeAlbumPhoto(db,{id,blob,visibleSubjects:visibleObjectSubjects(towers,camera,root,{includeDecorativeOccluders:true})});
  const wall=object(-1, -4,2);
  wall.userData.decorativeVisual=true;
  assert.deepEqual((await save('occluded')).stamps,[]);
  camera.rotation.y=Math.PI;
  assert.deepEqual((await save('backwards')).stamps,[]);
  camera.rotation.y=0;
  await storeAlbumPhoto(db,{id:'non-target',blob,visibleSubjects:[{objectId:'osm:way/9',name:pair.title,visibleSamples:3}]})
    .then(result=>assert.deepEqual(result.stamps,[]));
  wall.material.transparent=true;
  wall.material.opacity=.5;
  assert.deepEqual((await save('pair')).stamps,[{id:pair.id,photoId:'pair'}]);
});

test('photo previewMeta.place prefers visibleSubjects[0].name over nearestPoi when placeBinding is absent',()=>{
  const appSource=readFileSync(new URL('../src/app-album.mjs',import.meta.url),'utf8');
  const placeExprMatch=appSource.match(/previewMeta=\{id:photoId\(\),place:([^,]+),poiId:/);
  assert.ok(placeExprMatch,'previewMeta.place expression should exist in src/app.mjs');
  const resolvePlace=new Function('captured','visibleSubjects','s',`return (${placeExprMatch[1]});`);
  assert.equal(
    resolvePlace(
      {placeBinding:null},
      [{objectId:'site:wuyi-steel-canopy',name:'五一广场钢廊架'}],
      {nearestPoi:{id:'osm-relation-13580383',name:'长沙府城',distance:120}},
    ),
    '五一广场钢廊架',
  );
  assert.equal(
    resolvePlace(
      {placeBinding:{name:'五一广场下沉商业',level:'G2'}},
      [{objectId:'site:wuyi-steel-canopy',name:'五一广场钢廊架'}],
      {nearestPoi:{id:'osm-relation-13580383',name:'长沙府城',distance:120}},
    ),
    '五一广场下沉商业 G2',
  );
  assert.equal(
    resolvePlace(
      {placeBinding:null},
      [],
      {nearestPoi:{id:'osm-relation-13580383',name:'长沙府城',distance:120}},
    ),
    '长沙府城',
  );
  assert.equal(
    resolvePlace(
      {placeBinding:null},
      [],
      {nearestPoi:{id:'far',name:'远郊',distance:800}},
    ),
    '长沙街头',
  );
});
