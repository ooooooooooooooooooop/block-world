// U12: IndexedDB stores image Blobs; localStorage only holds small progress JSON.
export function openAlbum() {
 return new Promise((resolve,reject)=>{
   const request=indexedDB.open('island-photo-workshop',1);
   request.onupgradeneeded=()=>request.result.createObjectStore('photos',{keyPath:'id'});
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>reject(request.error);
   request.onblocked=()=>reject(new Error('Album database is blocked by another tab.'));
 });
}
export async function albumOperation(database,mode,operation) {
 const db=await database;
 return new Promise((resolve,reject)=>{
   const transaction=db.transaction('photos',mode);
   const request=operation(transaction.objectStore('photos'));
   transaction.oncomplete=()=>resolve(request?.result);
   transaction.onerror=()=>reject(transaction.error);
   transaction.onabort=()=>reject(transaction.error||new Error('Album transaction aborted.'));
 });
}
