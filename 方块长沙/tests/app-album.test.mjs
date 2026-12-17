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
