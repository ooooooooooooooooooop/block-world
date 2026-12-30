import assert from 'node:assert/strict';
import test from 'node:test';
import {createAlbumController} from '../src/app-album.mjs';
import {createJourney} from '../src/journey.mjs';
import {PHOTO_LOOKOUTS} from '../src/city-experience.mjs';
import {evaluatePhotoUnlocks} from '../src/photo-scoring.mjs';

test('album preserves original bytes with no filter and releases decoded images on failure',async t=>{
  const album=createAlbumController({});
  const original=new Blob(['photo']);
  assert.equal(await album.postcardFilter(original,'none'),original);
  let released=false;
  const oldBitmap=globalThis.createImageBitmap,oldDoc=globalThis.document;
  t.after(()=>{globalThis.createImageBitmap=oldBitmap;globalThis.document=oldDoc;});
  globalThis.createImageBitmap=async()=>({width:2,height:3,close(){released=true;}});
  globalThis.document={createElement:()=>({getContext(){throw Error('canvas unavailable');}})};
  await assert.rejects(album.postcardFilter(original,'night-neon'),/canvas unavailable/);
  assert.equal(released,true);
});

async function checkHighScoreSave(t,saved){
  const goal=PHOTO_LOOKOUTS.find(item=>item.id==='photo:ifs-pair');
  const photo={
    id:'dusk-towers',createdAt:'2026-12-14T10:00:00.000Z',time:'sunset',timeOfDay:{hour:18},weather:'clear',
    visibleSubjects:goal.objectIds.map(objectId=>({
      objectId,name:goal.title,visibleSamples:3,area:.2,centrality:1,
    })),
    visiblePeople:['a','b'].map(id=>({id,visibleSamples:3,faceVisible:true})),
  };
  const stores={photos:new Map(),photoStamps:new Map()};
  const db={transaction(){
    const queue=[];
    const request=read=>{
      const result={};
      queue.push(()=>{result.result=read();result.onsuccess?.();});
      return result;
    };
    const tx={objectStore(name){
      const store=stores[name];
      return {
        get:id=>request(()=>store.get(id)),
        getAll:()=>request(()=>[...store.values()]),
        count:()=>request(()=>store.size),
        add:item=>store.set(item.id,item),
      };
    }};
    setImmediate(()=>{
      for (const settle of queue) settle();
      tx.oncomplete();
    });
    return tx;
  }};
  const controls=new Map(),toasts=[];
  const oldOption=Object.getOwnPropertyDescriptor(globalThis,'Option');
  globalThis.Option=function(label,value){this.label=label;this.value=value;};
  t.after(()=>{
    if (oldOption) Object.defineProperty(globalThis,'Option',oldOption);
    else delete globalThis.Option;
  });
  let persisted;
  const ui={
    $(id){
      if (!controls.has(id)) controls.set(id,{value:'',replaceChildren(...options){this.options=options;}});
      return controls.get(id);
    },
    db,journey:createJourney({saved}),previewMeta:photo,previewBlob:new Blob(['capture']),
    photoScores:new Map(),pendingPhotoSaves:new Set(),savedPhotoIds:new Set(),postcardScopes:['preview'],
    dbAction:async (_mode,action)=>action({getAll:()=>[...stores.photos.values()]}),
    refreshCompletionCard(){},updatePassport(){},world:{getState:()=>({})},hud:{update(){}},
    saveProgress(){persisted=ui.journey.snapshot();},
    toast:message=>toasts.push(message),
  };
  const album=createAlbumController(ui);
  await album.savePhoto();
  assert.equal(stores.photos.get(photo.id).blob.size,ui.previewBlob.size);
  const score=ui.photoScores.get(photo.id);
  assert.equal(score.score,100);
  const receipt=stores.photoStamps.get(goal.id);
  assert.deepEqual(receipt,{id:goal.id,photoId:photo.id});

  const expected=createJourney({saved});
  expected.savedPhoto(photo);
  expected.recordPhotoStamps([receipt]);
  const {newlyUnlocked}=evaluatePhotoUnlocks([score],saved?.unlocks);
  assert.ok(newlyUnlocked.length);
  for (const id of newlyUnlocked) expected.grantUnlock(id);
  assert.deepEqual(persisted,expected.snapshot());
  assert.equal(toasts.length,1);
  assert.match(toasts[0],/已存入相册/);
  assert.doesNotMatch(toasts[0],/交卷|采风集|长沙币/);

  ui.journey=createJourney({saved});
  ui.photoScores.clear();
  await album.restoreAlbumProgress(true);
  assert.deepEqual(ui.journey.snapshot(),persisted);
  assert.equal(ui.photoScores.get(photo.id).score,100);
  assert.equal(toasts.length,1);
}

test('新档高分照片可保存与恢复，不开启故事或发放货币',t=>checkHighScoreSave(t));
test('等待交卷的旧档保存高分照片时只更新相册和摄影收藏',t=>checkHighScoreSave(t,{
  quests:{'old-town-story':{phase:'awaiting-photo'}},unlocks:{'old-street-tea':true},
}));

test('restoreAlbumProgress 用单次只读双表事务原子恢复照片与印章，并保留 restorePhotos 开关与竞态守卫',async t=>{
  const goal=PHOTO_LOOKOUTS.find(item=>item.id==='photo:ifs-pair');
  const photo={
    id:'single-tx-shot',createdAt:'2026-12-29T08:00:00.000Z',time:'sunset',timeOfDay:{hour:18},weather:'clear',
    blob:new Blob(['png'],{type:'image/png'}),
    visibleSubjects:goal.objectIds.map(objectId=>({
      objectId,name:goal.title,visibleSamples:3,area:.2,centrality:1,
    })),
    visiblePeople:['a','b'].map(id=>({id,visibleSamples:3,faceVisible:true})),
  };
  const receipt={id:goal.id,photoId:photo.id};
  const stores={photos:new Map([[photo.id,photo]]),photoStamps:new Map([[receipt.id,receipt]])};
  const txLog=[];
  const pendingReleases=[];
  let deferReads=false;
  const db={
    transaction(names,mode){
      txLog.push({names:Array.isArray(names)?[...names]:names,mode});
      const queue=[];
      const request=read=>{
        const result={};
        queue.push(()=>{result.result=read();result.onsuccess?.();});
        return result;
      };
      const tx={
        objectStore(name){
          const store=stores[name];
          assert.ok(store,name);
          return {getAll:()=>request(()=>[...store.values()])};
        },
      };
      const flush=()=>{
        for (const settle of queue) settle();
        tx.oncomplete?.();
      };
      if (deferReads) pendingReleases.push(flush);
      else setImmediate(flush);
      return tx;
    },
  };
  const oldOption=Object.getOwnPropertyDescriptor(globalThis,'Option');
  globalThis.Option=function(label,value){this.label=label;this.value=value;};
  t.after(()=>{
    if (oldOption) Object.defineProperty(globalThis,'Option',oldOption);
    else delete globalThis.Option;
  });
  const controls=new Map();
  let dbActionCalls=0,refreshCalls=0;
  const toasts=[];
  const ui={
    $(id){
      if (!controls.has(id)) controls.set(id,{value:'',replaceChildren(...options){this.options=options;}});
      return controls.get(id);
    },
    db,journey:createJourney(),photoScores:new Map(),postcardScopes:['preview'],
    dbAction:async ()=>{dbActionCalls++;throw new Error('restoreAlbumProgress should not open a second dbAction tx');},
    refreshCompletionCard(){refreshCalls++;},
    toast:msg=>toasts.push(msg),
  };
  const album=createAlbumController(ui);

  // 1) restorePhotos=false：单事务恢复印章与评分，不向 journey.photos 写入也不触发解锁
  await album.restoreAlbumProgress(false);
  assert.deepEqual(txLog,[{names:['photos','photoStamps'],mode:'readonly'}]);
  assert.equal(dbActionCalls,0);
  assert.equal(refreshCalls,1);
  assert.deepEqual(ui.journey.snapshot().photoStamps,[goal.id]);
  assert.deepEqual(ui.journey.snapshot().photos,{});
  assert.deepEqual(ui.journey.snapshot().unlocks,{});
  assert.equal(ui.photoScores.get(photo.id)?.score,100);
  assert.deepEqual(toasts,[]);

  // 2) restorePhotos=true：单事务恢复印章、照片、评分与解锁
  txLog.length=0;
  ui.journey=createJourney();
  ui.photoScores.clear();
  await album.restoreAlbumProgress(true);
  assert.deepEqual(txLog,[{names:['photos','photoStamps'],mode:'readonly'}]);
  assert.equal(dbActionCalls,0);
  assert.equal(refreshCalls,2);
  assert.deepEqual(ui.journey.snapshot().photoStamps,[goal.id]);
  assert.ok(ui.journey.snapshot().photos[photo.id]);
  assert.ok(Object.keys(ui.journey.snapshot().unlocks).length>0);
  assert.equal(ui.photoScores.get(photo.id)?.score,100);

  // 3) 竞态守卫：读取在途时 ui.journey 切换，不污染旧/新 journey、photoScores 或 UI
  txLog.length=0;
  deferReads=true;
  const staleJourney=createJourney();
  const nextJourney=createJourney();
  ui.journey=staleJourney;
  ui.photoScores.clear();
  const inFlight=album.restoreAlbumProgress(true);
  assert.equal(txLog.length,1);
  ui.journey=nextJourney;
  pendingReleases.shift()();
  await inFlight;
  assert.deepEqual(staleJourney.snapshot().photoStamps,[]);
  assert.deepEqual(staleJourney.snapshot().photos,{});
  assert.deepEqual(nextJourney.snapshot().photoStamps,[]);
  assert.deepEqual(nextJourney.snapshot().photos,{});
  assert.equal(ui.photoScores.size,0);
  assert.equal(refreshCalls,2);
  assert.deepEqual(toasts,[]);

  // 4) 事务中止/错误时优雅提示，不悬挂也不抛未捕获异常
  ui.db={
    transaction(){
      const tx={error:new Error('idb aborted'),objectStore:()=>({getAll:()=>({})})};
      setImmediate(()=>tx.onabort?.());
      return tx;
    },
  };
  await album.restoreAlbumProgress(true);
  assert.equal(toasts.length,1);
  assert.match(toasts[0],/相册进度暂不能读取：idb aborted/);
});
