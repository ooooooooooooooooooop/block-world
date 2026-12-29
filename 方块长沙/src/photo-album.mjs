import {normalizePhotoFilter} from './photo-filters.mjs';
import {PHOTO_LOOKOUTS} from './city-experience.mjs';
import {subjectIdentity} from './place-bindings.mjs';
import {dedupePhotoSubjects} from './scene-subjects.mjs';

const STAMPS='photoStamps';

function normalizeAlbumSubjects(photo){
  if(!Array.isArray(photo.visibleSubjects))return photo;
  const visibleSubjects=dedupePhotoSubjects(photo.visibleSubjects.filter(subject=>subject&&typeof subject==='object'));
  if(visibleSubjects.length===photo.visibleSubjects.length&&visibleSubjects.every((s,i)=>
    s===photo.visibleSubjects[i]||JSON.stringify(s)===JSON.stringify(photo.visibleSubjects[i])))return photo;
  return {...photo,visibleSubjects};
}

export function stampReceipts(photo) {
  if (!(photo?.blob instanceof Blob) || !photo.blob.size || !Array.isArray(photo.visibleSubjects)) return [];
  const visible=new Set();
  for (const subject of photo.visibleSubjects) {
    if (!subject?.name || !Number.isFinite(subject.visibleSamples) || subject.visibleSamples<=0) continue;
    try {visible.add(subjectIdentity(subject));} catch {continue;}
  }
  return PHOTO_LOOKOUTS.filter(goal=>goal.objectIds.every((id,index)=>
    visible.has(id)||(goal.subjects?.[index]&&visible.has(goal.subjects[index]))))
    .map(goal=>({id:goal.id,photoId:photo.id}));
}

function addMissingStamps(store,photo,abort,added,existingStamps=null) {
  const receipts=stampReceipts(photo);
  if (!receipts.length) return;
  if (Array.isArray(existingStamps)) {
    const existingIds=new Set();
    for (const item of existingStamps) {
      if (item?.id) existingIds.add(item.id);
    }
    for (const receipt of receipts) {
      if (existingIds.has(receipt.id)) continue;
      try {
        store.add(receipt);
        existingIds.add(receipt.id);
        added?.push(receipt);
      } catch(error) {abort(error);}
    }
    return;
  }
  for (const receipt of receipts) {
    const existing=store.get(receipt.id);
    existing.onsuccess=()=>{
      if (existing.result) return;
      try {
        store.add(receipt);
        added?.push(receipt);
      } catch(error) {abort(error);}
    };
  }
}

export function openPhotoAlbum(indexedDB=globalThis.indexedDB) {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('block-changsha-album',2);
    let blocked=false;
    request.onblocked=()=>{
      blocked=true;
      reject(new Error('请关闭其他仍在使用旧相册的游戏标签页后重试。'));
    };
    request.onupgradeneeded=event=>{
      const db=request.result;
      if (!event.oldVersion) db.createObjectStore('photos',{keyPath:'id'});
      const stamps=db.createObjectStore(STAMPS,{keyPath:'id'});
      if (!event.oldVersion) return;
      const tx=request.transaction;
      const scan=tx.objectStore('photos').openCursor();
      scan.onsuccess=()=>{
        const cursor=scan.result;
        if (!cursor) return;
        try {
          addMissingStamps(stamps,cursor.value,()=>tx.abort());
          cursor.continue();
        } catch {tx.abort();}
      };
    };
    request.onsuccess=()=>{
      const db=request.result;
      if (blocked){db.close();return;}
      db.onversionchange=()=>db.close();
      resolve(db);
    };
    request.onerror=()=>reject(request.error);
  });
}

export function readPhotoStamps(db) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STAMPS,'readonly');
    const request=tx.objectStore(STAMPS).getAll();
    tx.oncomplete=()=>resolve(request.result);
    tx.onabort=()=>reject(tx.error||new Error('存储事务未完成'));
  });
}

export function readAlbumSnapshot(db) {
  return new Promise((resolve,reject)=>{
    let settled=false;
    const fail=error=>{
      if(settled)return;
      settled=true;
      reject(error||new Error('存储事务未完成'));
    };
    const tx=db.transaction(['photos',STAMPS],'readonly');
    const photos=tx.objectStore('photos').getAll();
    const photoStamps=tx.objectStore(STAMPS).getAll();
    const onRequestError=request=>event=>fail(event?.target?.error||request.error||tx.error);
    photos.onerror=onRequestError(photos);
    photoStamps.onerror=onRequestError(photoStamps);
    tx.onerror=event=>fail(tx.error||event?.target?.error||photos.error||photoStamps.error);
    tx.onabort=event=>fail(tx.error||event?.target?.error||photos.error||photoStamps.error);
    tx.oncomplete=()=>{
      if(settled)return;
      settled=true;
      resolve({
        photos:photos.result??[],
        photoStamps:photoStamps.result??[],
      });
    };
  });
}

// Identity, capacity and insertion share one transaction, including other tabs.
// A saved original is immutable; retrying the same id never replaces its image.
export function storeAlbumPhoto(db, photo, {limit=100,includePreviousStamps=false}={}) {
  photo=normalizeAlbumSubjects(photo);
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['photos',STAMPS],'readwrite'),store=tx.objectStore('photos');
    const stampStore=tx.objectStore(STAMPS);
    const previousStamps=includePreviousStamps?stampStore.getAll():null;
    const stamps=[];
    let inserted=false,failure,saved=photo;
    const abort=error=>{failure=error;tx.abort();};
    tx.oncomplete=()=>resolve({inserted,photo:saved,stamps,
      ...(previousStamps?{previousStamps:previousStamps.result}:{})});
    tx.onabort=()=>reject(failure||tx.error||new Error('存储事务未完成'));
    const existing=store.get(photo.id);
    existing.onsuccess=()=>{
      if(existing.result){saved=normalizeAlbumSubjects(existing.result);return;}
      const count=store.count();
      count.onsuccess=()=>{
        if(count.result>=limit){abort(new Error(`相册已满${limit}张，请下载照片后清理。`));return;}
        try{
          store.add(photo);
          addMissingStamps(stampStore,photo,abort,stamps,previousStamps?.result);
          inserted=true;
        }catch(error){abort(error);}
      };
    };
  });
}

export const ALBUM_TIMES = Object.freeze({day:'白天',sunset:'黄昏',night:'夜色'});
export const ALBUM_WEATHERS = Object.freeze({clear:'晴',mist:'薄雾',rain:'烟雨'});

export function isVisibleLandmark(subject) {
  return typeof subject?.name === 'string' && Boolean(subject.name.trim()) &&
    Number.isFinite(subject.visibleSamples) && subject.visibleSamples > 0 &&
    (Boolean(subject.poiId) || (Array.isArray(subject.poiIds) && subject.poiIds.some(Boolean)));
}

export function getAlbumFacets(photo) {
  const people = Array.isArray(photo.visiblePeople) ? photo.visiblePeople : [];
  const visiblePeople = people.filter(person=>person?.id && Number.isFinite(person.visibleSamples) && person.visibleSamples >= 2);
  return {
    landmark: Array.isArray(photo.visibleSubjects) && photo.visibleSubjects.some(isVisibleLandmark),
    group: visiblePeople.some(person=>person.id==='player') && visiblePeople.some(person=>person.id!=='player'),
    time: Object.hasOwn(ALBUM_TIMES, photo.time) ? photo.time : 'day',
    weather: Object.hasOwn(ALBUM_WEATHERS, photo.weather) ? photo.weather : 'clear',
    filter: normalizePhotoFilter(photo.filter),
  };
}

export function filterAlbumPhotos(items, {type='all',time='all',weather='all',filter='all'} = {}) {
  return items.filter(photo=>{
    const facets = getAlbumFacets(photo);
    const typeMatches = type === 'all' || (type === 'landmark' && facets.landmark) || (type === 'group' && facets.group);
    return typeMatches && (time === 'all' || time === facets.time) &&
      (weather === 'all' || weather === facets.weather) && (filter === 'all' || filter === facets.filter);
  }).sort((a,b)=>String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))).map(normalizeAlbumSubjects);
}
