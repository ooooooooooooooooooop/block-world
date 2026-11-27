import {normalizePhotoFilter} from './photo-filters.mjs';

// Identity, capacity and insertion share one transaction, including other tabs.
// A saved original is immutable; retrying the same id never replaces its image.
export function storeAlbumPhoto(db, photo, {limit=100}={}) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('photos','readwrite'),store=tx.objectStore('photos');
    let inserted=false,failure;
    const abort=error=>{failure=error;tx.abort();};
    tx.oncomplete=()=>resolve({inserted});
    tx.onabort=()=>reject(failure||tx.error||new Error('存储事务未完成'));
    const existing=store.get(photo.id);
    existing.onsuccess=()=>{
      if(existing.result)return;
      const count=store.count();
      count.onsuccess=()=>{
        if(count.result>=limit){abort(new Error(`相册已满${limit}张，请下载照片后清理。`));return;}
        try{store.add(photo);inserted=true;}catch(error){abort(error);}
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
  }).sort((a,b)=>String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
}
