import {openPhotoAlbum,readAlbumSnapshot,storeAlbumPhoto,getAlbumFacets,ALBUM_TIMES,ALBUM_WEATHERS,filterAlbumPhotos} from './photo-album.mjs';
import {evaluatePhotoShot,evaluatePhotoUnlocks,PHOTO_CHALLENGES} from './photo-scoring.mjs';
import {message,t,getLocale,localizedText,html} from './i18n.mjs';
import {pickAlbumCaption} from './city-stories.mjs';
import {photoId} from './browser-crypto.mjs';
import {formatClockHour} from './time-of-day.mjs';
import {PHOTO_LOOKOUTS} from './city-experience.mjs';
import {PHOTO_FILTERS,UNLOCKABLE_PHOTO_FILTERS,getAvailablePhotoFilters,normalizePhotoFilter,applyPhotoFilterById,applyPhotoFilter} from './photo-filters.mjs';
import {POSTCARD_FRAMES,renderCustomPostcard,postcardFilename,prepareBatchPostcard} from './custom-postcard.mjs';
import {exportPostcardZip} from './postcard-zip.mjs';
import {resolvePhotoCaptionContext} from './photo-caption-context.mjs';

export function describePhotoScoreScope(meta, shot) {
  if (!meta || typeof meta !== 'object') return null;
  const isGroupOrPortrait = meta.photoView === 'group-photo' || meta.photoView === 'selfie' || Boolean(meta.companionId);
  if (!isGroupOrPortrait) return null;
  const hasLandmarkSubject = Array.isArray(meta.visibleSubjects) &&
    meta.visibleSubjects.some(subject => subject?.name && Number.isFinite(subject.visibleSamples) && subject.visibleSamples > 0);
  const subjectScore = shot?.breakdown?.subject;
  if (hasLandmarkSubject && (subjectScore === undefined || subjectScore > 0)) return null;
  return {
    zh: '评分适用范围说明：当前 100 分评分仅依据地标主体、构图、光线与街头人气计算，不含人物合影主体专项判据；未入镜地标时主体与构图项为 0，不代表合影画面效果不佳。',
    en: 'Scoring scope: the 100-point rubric evaluates landmark subjects, framing, light, and street life; it does not score portrait/group-photo subjects, so 0 subject/composition points without a landmark do not reflect portrait quality.',
  };
}

export function createAlbumController(ui){
const {$}=ui;
function initDb(){return openPhotoAlbum();}

async function restoreAlbumProgress(restorePhotos=false){
  const targetJourney=ui.journey;
  if(!targetJourney)return;
  try{
    if(!ui.db)ui.db=await initDb();
    if(ui.journey!==targetJourney)return;
    const {photos:items,photoStamps}=await readAlbumSnapshot(ui.db);
    if(ui.journey!==targetJourney)return;
    targetJourney.recordPhotoStamps(photoStamps,{restoring:true});
    for(const item of items){
      if(restorePhotos)targetJourney.savedPhoto(item);
      ui.photoScores.set(item.id,evaluatePhotoShot(item));
    }
    if(restorePhotos)grantPhotoUnlocks();
    syncPhotographyOptions();
    ui.refreshCompletionCard();
  }catch(e){ui.toast(message`相册进度暂不能读取：${e.message}`);}
}

async function takePhoto(event){
  const trigger=event?.currentTarget??document.activeElement;
  if(!ui.world||!ui.session.photography||ui.session.panel||$('shutter').disabled)return;const request=++ui.captureRequest;const cancelled=()=>request!==ui.captureRequest||!ui.session.photography||Boolean(ui.session.panel);$('shutter').disabled=true;
  try{
    if($('photo-countdown').checked){for(let i=3;i>0;i--){$('countdown').textContent=i;$('countdown').hidden=false;await new Promise(r=>setTimeout(r,1000));if(cancelled())return;}$('countdown').hidden=true;}
    const s=ui.world.getState();const ratio=$('photo-ratio').value;const [width,height]=ratio==='1:1'?[1440,1440]:ratio==='9:16'?[1080,1920]:[1920,1080];
    ui.encodingRequest=request;
    const capturedBlob=await ui.world.capture({width,height,hideNpcs:!$('photo-npcs').checked,filter:$('photo-filter').value});if(cancelled())return;
    const rawCaptured=ui.world.getLastCapture(capturedBlob);
    const captionContext=resolvePhotoCaptionContext({captured:rawCaptured,state:s});
    const captured={...rawCaptured,captionContext};
    const visibleSubjects=captionContext.visibleSubjects;
    const primaryPoiId=captionContext.chroniclePoiId;
    const existingPhotos=Object.values(ui.journey?.snapshot?.()?.photos??{});
    const firstVisit=Boolean(primaryPoiId)&&!existingPhotos.some(item=>item.poiId===primaryPoiId||item.chroniclePoiId===primaryPoiId||item.placeBinding?.poiIds?.includes(primaryPoiId));
    const albumCaption=primaryPoiId?pickAlbumCaption(ui.poiChronicles,primaryPoiId,{timeMode:captured.time,firstVisit}):null;
    ui.previewMeta={id:photoId(),place:captured.captionContext?.place??(captured.placeBinding?`${captured.placeBinding.name}${captured.placeBinding.level?' '+captured.placeBinding.level:''}`:visibleSubjects[0]?.name||(s.nearestPoi?.distance<150?s.nearestPoi.name:'长沙街头')),poiId:captionContext.poiId,chroniclePoiId:primaryPoiId,placeSource:captionContext.placeSource,albumCaption,placeBinding:rawCaptured.placeBinding,associationMethod:captionContext.associationMethod,visibleSubjects,captionSources:{placeSource:captionContext.placeSource,primarySubjectName:captionContext.primarySubject?.name??null,backgroundSubjectNames:captionContext.backgroundSubjects.map(subject=>subject.name).filter(Boolean),nearPlace:captionContext.sources.nearPlace?{...captionContext.sources.nearPlace}:null},createdAt:captured.capturedAt,visiblePeople:captured.visiblePeople,companionId:captured.companionId,photoView:captured.photoView,camera:{yaw:captured.yaw,pitch:captured.pitch,fov:captured.fov},world:{x:s.x,y:s.y,z:s.z},time:captured.time,weather:captured.weather,...(captured.timeOfDay?{timeOfDay:captured.timeOfDay}:{}),filter:captured.filter,ratio,width,height,manualTimeOrWeatherSwitch:ui.manualTimeOrWeatherSwitch};
    ui.previewBlob=capturedBlob;showPreviewImage();
    renderPhotoScore(evaluatePhotoShot(ui.previewMeta),ui.previewMeta);
    resetPostcardOptions('preview');
    const timeLabel = captured.timeOfDay
      ? formatClockHour(captured.timeOfDay.hour) + ' · ' + t(captured.timeOfDay.phase)
      : {day:t('晴日'),sunset:t('黄昏'),night:t('夜色')}[captured.time];
    const listSep=getLocale()==='en'?', ':'、';
    $('photo-caption').textContent=`${t(ui.previewMeta.place)} · ${timeLabel} · ${width} × ${height}${visibleSubjects.length?t(' · 画面主体：')+visibleSubjects.map(p=>t(p.name)).join(listSep):''}`;
    const caption=localizedPhotoCaption(ui.previewMeta,albumCaption);
    if(caption){$('photo-chronicle-caption').textContent=`「${caption}」`;$('photo-chronicle-caption').hidden=false;}else{$('photo-chronicle-caption').textContent='';$('photo-chronicle-caption').hidden=true;}
    syncPhotoSave();$('flash').hidden=false;setTimeout(()=>$('flash').hidden=true,200);ui.showPanel('photo-preview',trigger);
  }catch(e){ui.toast(message`拍摄未完成：${e.message}`);}finally{if(ui.encodingRequest===request)ui.encodingRequest=null;if(request===ui.captureRequest){$('countdown').hidden=true;$('shutter').disabled=false;}}
}

function syncPhotoSave(){
  const id=ui.previewMeta?.id,pending=ui.pendingPhotoSaves.has(id),saved=ui.savedPhotoIds.has(id);
  $('save-photo').disabled=pending||saved;$('save-photo').textContent=pending?t('正在存入…'):saved?t('已存入相册'):t('存入相册');
}

async function savePhoto(){
  if(!ui.previewBlob||!ui.previewMeta||!ui.journey)return;
  // The request owns this image even if the player closes it and shoots again.
  const photo={...ui.previewMeta,blob:ui.previewBlob};
  if(ui.pendingPhotoSaves.has(photo.id)||ui.savedPhotoIds.has(photo.id))return;
  ui.pendingPhotoSaves.add(photo.id);syncPhotoSave();
  try{
    if(!ui.db)ui.db=await initDb();
    const saved=await storeAlbumPhoto(ui.db,photo,{includePreviousStamps:true});ui.savedPhotoIds.add(photo.id);
    ui.journey.recordPhotoStamps(saved.previousStamps,{restoring:true});
    const previousCompletion=ui.currentCompletion;
    ui.journey.recordPhotoStamps(saved.stamps);
    ui.journey.savedPhoto(saved.photo);
    const score=evaluatePhotoShot(saved.photo);
    ui.photoScores.set(saved.photo.id,score);
    const unlocked=grantPhotoUnlocks();
    ui.refreshCompletionCard();
    const stamps=PHOTO_LOOKOUTS.filter(goal=>saved.stamps.some(receipt=>receipt.id===goal.id)).map(goal=>t(goal.stamp));
    ui.saveProgress();ui.hud.update(ui.world.getState());ui.updatePassport();
    const savedMessage=stamps.length?message`照片已存入相册 · 留下「${stamps.join(getLocale()==='en'?', ':'、')}」`:t('照片已保存在当前浏览器相册。');
    if(unlocked.length||ui.currentCompletion===previousCompletion)toastWithRewards(savedMessage,unlocked);
  }catch(e){ui.toast(message`相册保存未完成：${e.message} 仍可下载原图。`);}
  finally{ui.pendingPhotoSaves.delete(photo.id);if(ui.previewMeta?.id===photo.id)syncPhotoSave();}
}

function renderPhotoScore(shot, meta = ui.previewMeta){
  const ratings=Object.entries({subject:['主体',35],composition:['构图',30],atmosphere:['光线与天气',20],life:['街头人气',15]});
  const scopeNote=describePhotoScoreScope(meta, shot);
  $('photo-score').innerHTML=`<strong>${ui.escapeHtml(message`${'★'.repeat(shot.stars)} · ${shot.score}/100`)}</strong>
    <ul>${ratings.map(([key,[label,total]])=>`<li>${ui.escapeHtml(t(label))} ${shot.breakdown[key]}/${total}</li>`).join('')}</ul>
    <p>${ui.escapeHtml(localizedText(shot.critique))}</p>${scopeNote?`<p class="photo-score-scope">${ui.escapeHtml(localizedText(scopeNote))}</p>`:''}`;
}

function photographyFilters(){return [...(typeof PHOTO_FILTERS==='undefined'?[]:PHOTO_FILTERS),...(typeof UNLOCKABLE_PHOTO_FILTERS==='undefined'?[]:UNLOCKABLE_PHOTO_FILTERS)];}

function rewardNames(){return {...Object.fromEntries([...photographyFilters(),...POSTCARD_FRAMES].map(item=>[item.id,item.label])),
  'wuyi-archive-clue':'五一旧相册线索'};}

function toastWithRewards(feedback,ids){
  const unlockNames=rewardNames();
  const labels=ids.map(id=>t(unlockNames[id]??id));
  ui.toast(labels.length?message`${feedback} · 新解锁 ${labels.join(getLocale()==='en'?', ':'、')}`:feedback);
}

function grantPhotoUnlocks(){
  if(!ui.journey?.grantUnlock||!ui.journey.snapshot)return [];
  const {newlyUnlocked}=evaluatePhotoUnlocks([...ui.photoScores.values()],ui.journey.snapshot().unlocks??{});
  for(const id of newlyUnlocked)ui.journey.grantUnlock(id);
  if(newlyUnlocked.length)syncPhotographyOptions();
  return newlyUnlocked;
}

function unlockHint(id){
  const names=PHOTO_CHALLENGES.filter(challenge=>challenge.rewards.includes(id))
    .map(challenge=>getLocale()==='en'?challenge.labelEn:challenge.label);
  if(id==='xiangjiang-film'||id==='retro-stamp')names.push(t('三张不同场景条件的四星照片'));
  if(id==='old-street-tea')names.push(localizedText({zh:'将蒸蛋送给陈爹',en:'Deliver the steamed eggs to Chen'}));
  if(id==='changsha-light-collector'||id==='story-commemorative')
    names.push(localizedText({zh:'旧版存档奖励',en:'Legacy save reward'}));
  return names.join(t(' 或 '));
}

function syncPhotographyOptions(){
  if(!ui.journey?.snapshot||typeof getAvailablePhotoFilters!=='function')return;
  const allFilters=photographyFilters();
  const ids=Object.keys(ui.journey.snapshot().unlocks??{});
  const filters=getAvailablePhotoFilters(ids);
  const filterIds=new Set(filters.map(item=>item.id));
  const update=(id,presets,available,first)=>{
    const select=$(id),previous=select.value;
    const choices=presets.map(item=>{
      const unlocked=available(item.id);
      const option=new Option(unlocked?t(item.label):message`${item.label}（解锁：${unlockHint(item.id)}）`,item.id);
      option.disabled=!unlocked;
      return option;
    });
    select.replaceChildren(...(first?[new Option(t(first.label),first.id)]:[]),...choices);
    if(Array.from(select.options).some(option=>option.value===previous&&!option.disabled))select.value=previous;
  };
  update('photo-filter',allFilters,id=>filterIds.has(id));
  update('album-filter-filter',filters,()=>true,{id:'all',label:'全部'});
  for(const scope of ui.postcardScopes){
    update(scope+'-postcard-filter',allFilters.filter(item=>item.id!=='none'),id=>filterIds.has(id),{id:'none',label:'沿用原图'});
    update(scope+'-postcard-frame',POSTCARD_FRAMES,id=>id==='classic'||ids.includes(id));
  }
}

function setPhotographyFilter(value){
  const select=$('photo-filter');
  const id=normalizePhotoFilter(value);
  select.value=Array.from(select.options).some(option=>option.value===id&&!option.disabled)?id:'none';
}

function clearStyledPostcard(scope){
  const entry=ui.postcardPreviews.get(scope);
  if(entry?.url)URL.revokeObjectURL(entry.url);
  ui.postcardPreviews.delete(scope);
  const image=$(scope+'-postcard-image');
  image.hidden=true;image.removeAttribute('src');
  $(scope+'-postcard-preview').disabled=false;
}

function resetPostcardOptions(scope){
  clearStyledPostcard(scope);
  const filter=$(scope+'-postcard-filter');
  filter.value='none';
  $(scope+'-postcard-frame').value='classic';
  const details=filter.closest?.('details');
  if(details)details.open=false;
}

function clearPreview(keepPhoto=false){
  clearStyledPostcard('preview');
  if(ui.previewUrl){URL.revokeObjectURL(ui.previewUrl);ui.previewUrl=null;$('preview-image').removeAttribute('src');}
  if(!keepPhoto){ui.previewBlob=null;ui.previewMeta=null;}
}

function showPreviewImage(){
  if(ui.photoPageHidden||!ui.previewBlob||(ui.session.panel&&ui.session.panel!=='photo-preview'))return;
  if(ui.previewUrl)URL.revokeObjectURL(ui.previewUrl);
  ui.previewUrl=URL.createObjectURL(ui.previewBlob);
  $('preview-image').src=ui.previewUrl;
}

function releaseAlbumCardUrls(){
  for(const url of ui.albumUrls.splice(0))URL.revokeObjectURL(url);
  for(const {image} of ui.albumCards.values())image.removeAttribute('src');
}

function restoreAlbumCardUrls(){
  for(const {image,item} of ui.albumCards.values()){
    const url=URL.createObjectURL(item.blob);ui.albumUrls.push(url);image.src=url;
  }
}

function clearAlbumCards(){
  releaseAlbumCardUrls();
  ui.albumCards.clear();
  $('album-grid').replaceChildren();
}

function clearAlbum(keepPhoto=false){
  ui.albumRequest++;
  if(ui.session.panel==='album-panel'||!keepPhoto)clearAlbumCards();
  clearAlbumViewer(keepPhoto);
  if(!keepPhoto){ui.albumItems=null;ui.selectedPhotos.clear();}
}

function clearAlbumViewer(keepPhoto=false){
  clearStyledPostcard('album');
  if(ui.albumViewerUrl){URL.revokeObjectURL(ui.albumViewerUrl);ui.albumViewerUrl=null;$('album-full-image').removeAttribute('src');}
  if(!keepPhoto){ui.albumViewerPhoto=null;$('album-photo-download').onclick=null;}
}

function syncAlbumSelection(){
  for(const [id,{checkbox}] of ui.albumCards)checkbox.checked=ui.selectedPhotos.has(id);
  $('album-selected-count').textContent=message`已选择 ${ui.selectedPhotos.size} 张`;
  $('album-select-all').disabled=![...ui.albumCards.keys()].some(id=>!ui.selectedPhotos.has(id));
  $('album-clear-selection').disabled=!ui.selectedPhotos.size;
  $('album-export-batch').disabled=!ui.albumItems||!ui.selectedPhotos.size||ui.postcardExport.pending;
}

function albumStatus(message){
  const status=document.createElement('div');
  status.className='empty-state';status.setAttribute('role','status');status.textContent=message;
  $('album-grid').replaceChildren(status);
}

function albumBadges(item){
  const {time,weather,filter}=getAlbumFacets(item);
  const labels=[
    t(ALBUM_TIMES[time])+(item.time===time?'':t('（默认）')),
    t(ALBUM_WEATHERS[weather])+(item.weather===weather?'':t('（默认）')),
    t(photographyFilters().find(preset=>preset.id===filter).label)+(item.filter===filter?'':t('（默认）')),
  ];
  return labels.map(label=>`<span class="photo-badge">${label}</span>`).join('');
}

function localizedPhotoCaption(item, fallback) {
  const narrative=ui.poiNarrativesEn?.byId?.[item.chroniclePoiId||item.poiId];
  return getLocale()==='en'&&narrative?.tagline?narrative.tagline:fallback;
}

function renderAlbum(){
  if(!ui.albumItems||ui.photoPageHidden||ui.session.panel!=='album-panel')return;
  clearAlbumCards();
  syncAlbumSelection();
  const filters=Object.fromEntries(ui.albumDimensions.map(key=>[key,$('album-filter-'+key).value]));
  const items=filterAlbumPhotos(ui.albumItems,filters);
  $('album-filter-count').textContent=message`显示 ${items.length} 张，共 ${ui.albumItems.length} 张`;
  if(!ui.albumItems.length){albumStatus(t('还没有照片。按 C 举起相机，留下喜欢的画面。'));return;}
  if(!items.length){albumStatus(t('没有符合筛选条件的照片。'));return;}
  for(const item of items){
    const caption=localizedPhotoCaption(item,item.albumCaption||pickAlbumCaption(ui.poiChronicles,item.chroniclePoiId||item.poiId,{timeMode:item.time||'day',firstVisit:false}));
    const card=document.createElement('article');card.className='album-item';
    card.innerHTML=html`<button class="album-open" aria-label="回看${ui.escapeHtml(t(item.place))}的照片"><img alt="${ui.escapeHtml(t(item.place))}的游戏照片"></button><p>${ui.escapeHtml(t(item.place))}<small>${new Date(item.createdAt).toLocaleString(getLocale())}</small></p><div class="photo-badges">${albumBadges(item)}</div>${caption?`<p class="album-caption">「${ui.escapeHtml(caption)}」</p>`:''}<label class="album-select"><input type="checkbox">${ui.escapeHtml(message`选择照片：${t(item.place)} · ${new Date(item.createdAt).toLocaleString(getLocale())}`)}</label><div class="actions"><button data-action="download">下载原图</button><button data-action="delete">删除</button></div>`;
    const checkbox=card.querySelector('.album-select input');
    ui.albumCards.set(item.id,{item,checkbox,image:card.querySelector('img')});
    checkbox.onchange=()=>{
      if(checkbox.checked)ui.selectedPhotos.add(item.id);else ui.selectedPhotos.delete(item.id);
      syncAlbumSelection();
    };
    card.querySelector('.album-open').onclick=event=>openAlbumPhoto(item,event?.currentTarget);
    card.querySelector('[data-action="download"]').onclick=()=>ui.download(item.blob,`方块长沙-${item.place}-${item.id.slice(0,8)}.png`);
    const deleteBtn=card.querySelector('[data-action="delete"]');
    deleteBtn.onclick=async event=>{
      if(typeof ui.confirm!=='function')return;
      const accepted=await ui.confirm({
        title:t('删除本地照片'),
        message:t('删除这张本地相册照片？下载到设备的文件不受影响。'),
        confirmLabel:t('确认删除'),
        cancelLabel:t('取消'),
        trigger:event?.currentTarget??deleteBtn,
      });
      if(!accepted)return;
      const revision=ui.panelRevision;
      try{
        await ui.dbAction('readwrite',store=>store.delete(item.id));
        if(revision===ui.panelRevision&&ui.session.panel==='album-panel')await loadAlbum();
      }catch(e){ui.toast(message`删除未完成：${e.message}`);}
    };
    $('album-grid').append(card);
  }
  restoreAlbumCardUrls();syncAlbumSelection();
}

function openAlbum(trigger){
  ui.showPanel('album-panel',trigger);
  return loadAlbum();
}

async function loadAlbum(){
  const request=++ui.albumRequest,revision=ui.panelRevision;
  const current=()=>request===ui.albumRequest&&revision===ui.panelRevision&&!ui.photoPageHidden&&ui.session.panel==='album-panel';
  ui.albumItems=null;clearAlbumCards();$('album-filter-count').textContent='';
  syncAlbumSelection();
  albumStatus(t('正在打开相册…'));
  try{
    const items=await ui.dbAction('readonly',store=>store.getAll());
    if(!current())return;
    const existing=new Set(items.map(item=>item.id));
    for(const id of ui.selectedPhotos)if(!existing.has(id))ui.selectedPhotos.delete(id);
    ui.albumItems=items;renderAlbum();
  }catch(e){if(current()){ui.albumItems=null;clearAlbumCards();albumStatus(message`相册暂时无法读取：${e.message}`);}}
}

function openAlbumPhoto(item,trigger){
  ui.showPanel('album-viewer',trigger);ui.albumViewerPhoto=item;resetPostcardOptions('album');renderAlbumPhoto(item);
}

function renderAlbumPhoto(item){
  if(ui.photoPageHidden||ui.session.panel!=='album-viewer'||!item?.blob||ui.albumViewerPhoto!==item)return;
  if(ui.albumViewerUrl)URL.revokeObjectURL(ui.albumViewerUrl);
  ui.albumViewerUrl=URL.createObjectURL(item.blob);$('album-full-image').src=ui.albumViewerUrl;
  $('album-photo-title').textContent=t(item.place);
  const caption=localizedPhotoCaption(item,item.albumCaption||pickAlbumCaption(ui.poiChronicles,item.chroniclePoiId||item.poiId,{timeMode:item.time||'day',firstVisit:false}));
  if(caption){$('album-photo-caption').textContent=`「${caption}」`;$('album-photo-caption').hidden=false;}else{$('album-photo-caption').textContent='';$('album-photo-caption').hidden=true;}
  $('album-photo-info').textContent=`${new Date(item.createdAt).toLocaleString(getLocale())} · ${item.width} × ${item.height}${item.visiblePeople?.length?' · '+item.visiblePeople.map(p=>p.name).join('、'):''}`;
  $('album-photo-badges').innerHTML=albumBadges(item);
  $('album-photo-download').onclick=()=>ui.download(item.blob,`方块长沙-${item.place}-${item.id.slice(0,8)}.png`);
}

async function openPhotoById(id){
  const request=++ui.photoLookupRequest,revision=ui.panelRevision;
  const current=()=>request===ui.photoLookupRequest&&revision===ui.panelRevision&&!ui.photoPageHidden;
  try{
    const item=await ui.dbAction('readonly',store=>store.get(id));
    if(!current())return;
    if(item)openAlbumPhoto(item);else ui.toast(t('这张照片已从本地相册移除。'));
  }catch(e){if(current())ui.toast(message`照片暂时无法读取：${e.message}`);}
}

function photoCanvasBlob(canvas){
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?.size?resolve(blob):
    reject(new Error(t('明信片 PNG 编码失败'))),'image/png'));
}

async function postcardFilter(blob,id){
  if(id==='none')return blob;
  const bitmap=await createImageBitmap(blob);
  const canvas=document.createElement('canvas');
  let filtered=canvas;
  try{
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    const c=canvas.getContext('2d');
    c.drawImage(bitmap,0,0);
    if(UNLOCKABLE_PHOTO_FILTERS.some(item=>item.id===id))applyPhotoFilterById(c,canvas.width,canvas.height,id);
    else filtered=applyPhotoFilter(canvas,id);
    return await photoCanvasBlob(filtered);
  }finally{
    bitmap.close();
    filtered.width=filtered.height=canvas.width=canvas.height=0;
  }
}

async function exportCustomPostcard(scope,{previewOnly=false}={}){
  if(scope==='album-viewer')scope='album';
  if(scope==='photo-preview')scope='preview';
  const preview=scope==='preview',panel=preview?'photo-preview':'album-viewer';
  const identity=preview?ui.previewMeta:ui.albumViewerPhoto;
  if(ui.postcardExport.pending||ui.photoPageHidden||ui.session.panel!==panel||!identity)return;
  const photo=preview?{...identity,blob:ui.previewBlob}:identity;
  const filter=$(scope+'-postcard-filter').value;
  const selectedFrame=$(scope+'-postcard-frame').value;
  const frameStyle=selectedFrame&&selectedFrame!=='all'?selectedFrame:'classic';
  const revision=ui.panelRevision;
  const current=()=>revision===ui.panelRevision&&!ui.photoPageHidden&&ui.session.panel===panel&&
    identity===(preview?ui.previewMeta:ui.albumViewerPhoto);
  const render=async()=>{
    const caption=localizedPhotoCaption(photo,photo.albumCaption);
    if(frameStyle==='classic'&&(!filter||['none','all'].includes(filter)))
      return renderCustomPostcard(caption?{...photo,albumCaption:caption}:photo,{frameStyle});
    const blob=await postcardFilter(photo.blob,filter);
    return renderCustomPostcard({...photo,blob,albumCaption:localizedPhotoCaption(photo,photo.albumCaption)},
      frameStyle==='classic'?{frameStyle}:{frameStyle,scoreBadge:evaluatePhotoShot(photo)});
  };
  if(!previewOnly){
    return runPostcardExport(current,async()=>{
      const blob=await render();
      if(current())ui.download(blob,postcardFilename(photo));
    });
  }
  clearStyledPostcard(scope);
  const entry={url:null};
  ui.postcardPreviews.set(scope,entry);
  const drawing=()=>current()&&ui.postcardPreviews.get(scope)===entry;
  $(scope+'-postcard-preview').disabled=true;
  try{
    const blob=await render();
    if(!drawing())return;
    entry.url=URL.createObjectURL(blob);
    const image=$(scope+'-postcard-image');
    image.src=entry.url;image.hidden=false;
  }catch(error){if(drawing())ui.toast(message`明信片导出未完成：${error.message}`);}
  finally{if(drawing())$(scope+'-postcard-preview').disabled=false;}
}

async function runPostcardExport(current,task){
  if(ui.postcardExport.pending)return;
  try{
    await ui.postcardExport.run(()=>{
      for(const id of ui.postcardButtons)$(id).disabled=true;
      syncAlbumSelection();
      return task();
    });
  }catch(e){if(current())ui.toast(message`明信片导出未完成：${e.message}`,{allowInModal:true});}
  finally{
    for(const id of ui.postcardButtons)$(id).disabled=false;
    syncAlbumSelection();
  }
}

async function exportAlbumBatch(){
  if(ui.postcardExport.pending||ui.photoPageHidden||ui.session.panel!=='album-panel'||!ui.albumItems||!ui.selectedPhotos.size)return;
  const revision=ui.panelRevision;
  const current=()=>revision===ui.panelRevision&&!ui.photoPageHidden&&ui.session.panel==='album-panel';
  const filename=t('方块长沙明信片.zip');
  await runPostcardExport(current,async()=>{
    const cards=ui.albumItems.filter(photo=>ui.selectedPhotos.has(photo.id)).map(photo=>prepareBatchPostcard({
      ...photo, albumCaption:localizedPhotoCaption(photo,photo.albumCaption||
        pickAlbumCaption(ui.poiChronicles,photo.chroniclePoiId||photo.poiId,{timeMode:photo.time||'day',firstVisit:false})),
    }));
    const blob=await exportPostcardZip(cards,{current,render:renderCustomPostcard});
    if(blob&&current())ui.download(blob,filename);
  });
}
return {grantPhotoUnlocks,openAlbumPhoto,initDb,restoreAlbumProgress,takePhoto,savePhoto,photographyFilters,toastWithRewards,syncPhotographyOptions,setPhotographyFilter,clearStyledPostcard,clearPreview,showPreviewImage,releaseAlbumCardUrls,restoreAlbumCardUrls,clearAlbum,clearAlbumViewer,syncAlbumSelection,renderAlbum,openAlbum,loadAlbum,renderAlbumPhoto,openPhotoById,postcardFilter,exportCustomPostcard,exportAlbumBatch};
}
