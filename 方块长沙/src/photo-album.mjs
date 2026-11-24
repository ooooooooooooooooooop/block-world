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
