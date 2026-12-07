import {prefetchSpawnChunk} from './chunk-streaming.mjs';
import {afterFirstPaint} from './startup-scheduler.mjs';
import { bindStaticLocale, getLocale, html, localizedText, LOCALE_KEY, message, preferredGuide, PROGRESS_KEY, TIME_EASTER_EGG_NOTICE, readLocale, registerPlaceNames, setLocale, t } from './i18n.mjs';
import { formatClockHour, PRESET_HOURS } from './time-of-day.mjs';
import {canvasFont,loadCityFonts} from './typography.mjs';
import {COMPOUND_DRY_GROUND,withCompoundPlaces} from './scenic-compounds.mjs';
import {createCityAudio} from './city-audio.mjs';
import {createWorld} from './world.mjs';
import {runActorFrame} from './actor-motion.mjs';
import {buildGraph,buildGraphAsync} from './routes.mjs';
import {toGeo} from './geo.mjs';
import {createJourney} from './journey.mjs';
import {applyNamedNpcChoice,getNamedNpcDialog,namedNpcStoryKey,recordQuestLocationVisit,recordQuestPhotoEvidence} from './story-quests.mjs';
import {evaluatePhotoShot,evaluatePhotoUnlocks,PHOTO_CHALLENGES} from './photo-scoring.mjs';
import {planCurrentRoute,resumeDestination} from './route-resume.mjs';
import {CITY_ITINERARIES,createPassportLedger,UNKNOWN_DISTRICT,DISTRICTS} from './itineraries.mjs';
import {createBreadcrumbTrail,drawMapNavigation,mapProjection,visibleMapSegments} from './map-navigation.mjs';
import {MAP_MAX_SCALE,MAP_MIN_SCALE,MAP_PLACE_CLUSTER_SCALE,classifyPostcardSeries,completionReceiptText,computeUndergroundMapView,createGameHud,createUndergroundMapFocusState,drawUndergroundMapBadge,drawUndergroundMapLayer,formatMapScaleText,formatWorldTimeText,isUndergroundMapActive,itineraryChapter,itineraryFinale,measureUndergroundMapBadge,postcardSeriesLabel,renderPassport,routeProgressText,layoutUndergroundExitLabels,layoutMapPlaces,pickMapMarker} from './game-hud.mjs';
import {createPlaySession} from './play-session.mjs';
import {isWeatherMode} from './city-weather.mjs';
import {bindGameInput,focusModal,restoreModalFocus} from './game-input.mjs';
import {nearbyPlaceDestinations} from './place-interactions.mjs';
import {compileDistrictBoundaries,createArrivalBannerTracker,districtAt} from './arrival-banner.mjs';
import {createDistrictFacadeContext} from './building-facade-look.mjs';
import {drawMetroMarkers} from './metro-map-layer.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import {ALBUM_TIMES,ALBUM_WEATHERS,filterAlbumPhotos,getAlbumFacets,openPhotoAlbum,readPhotoStamps,storeAlbumPhoto} from './photo-album.mjs';
import {PHOTO_FILTERS,UNLOCKABLE_PHOTO_FILTERS,applyPhotoFilter,applyPhotoFilterById,getAvailablePhotoFilters,normalizePhotoFilter} from './photo-filters.mjs';
import {POSTCARD_FRAMES,postcardFilename,prepareBatchPostcard,renderCustomPostcard} from './custom-postcard.mjs';
import {createExportLock,downloadBlob,exportPostcardZip} from './postcard-zip.mjs';
import {photoId,sha256} from './browser-crypto.mjs';
import {bindLanPanel} from './lan-panel.mjs';
import {createCityExperience,bearingTo,canQuickTravel,filterPlacesForVisit,hasMapPosition,placeComponents,playerDistrict,productionPlaces,PHOTO_LOOKOUTS} from './city-experience.mjs';
import {createDialoguePicker,DIALOGUE_ZONE_LABELS,representativeDialogue,resolveDialogueZone,resolveDialogueZoneV2,resolveNpcPersona} from './npc-dialogue.mjs';
import {buildStampWallEntries,isPoiStampUnlocked,loadPoiVisuals,resolvePoiPostcard,resolvePoiSilhouette,resolvePoiStamp} from './poi-visuals.mjs';
import {guideDurationSeconds,pickDefaultGuideChapter,resolvePoiGuideChapters,resolveScenicStopGuide,resolveScenicStopGuideEn,validAudioGuidesEn,validAudioGuidesV2} from './audio-guide-v2.mjs';
import {pickAlbumCaption,resolveNpcPortrait,resolvePoiChronicle,resolveRouteBanner,validNpcDialoguesV2,validPack6Art,validPoiChronicles,validPoiNarrativesEn,validWalkStories,validWalkStoriesEn} from './city-stories.mjs';

const $=id=>document.getElementById(id);
const districts=['芙蓉区','天心区','岳麓区','开福区','雨花区','望城区'];
let journey,hud,input,experience,npcConversation,captureRequest=0,encodingRequest=null,audio,lastAudio=0,syncStaticLocale;
const session=createPlaySession();
let world,manifest,publicAreaCatalog,pois=[],poiNarratives=null,poiNarrativesEn=null,npcDialogues=null,npcDialoguesV2=null,audioGuides=null,audioGuidesV2=null,audioGuidesEn=null,poiVisuals=null,pack6Art=null,walkStories=null,walkStoriesEn=null,walkRadioLang=getLocale()==='en'?'en':'zh',poiChronicles=null,dialoguePicker=createDialoguePicker(null),sources={},report={},graph,mapData,selectedPoi,route,pendingRoute,auto=false,manualSimulation=false;
let currentWeather='clear';
let previewBlob,previewMeta,previewUrl,currentTime='day',viewMode='third',toastTimer,db;
const pendingPhotoSaves=new Set(),savedPhotoIds=new Set();
const photoScores=new Map();
let mapPromise,graphPromise,last=performance.now(),lastHud=0,lastSave=0,visited=new Set(),visitSince=new Map();
let routePlanRequest=0,planningPoi=null,lastRender=0,quickTravelRequest=null,welcomeStreaming=true;
let trail,passportLedger,lastWalkPosition,passportSignature='',panelReturnFocus=null;
let parentModal=null;
let mapFrame=0,tickFrame=0,mapObserver,appSuspended=false;
let pendingStart=null;
let restingBenchId=null,panelRevision=0,districtBoundaries=[],announcedDiscoveries=new Set();
const arrivalBanner=createArrivalBannerTracker();
let currentCompletion=null;
let routePostcardPending=false,manualTimeOrWeatherSwitch=false;

const mapView={cx:0,cz:0,scale:1,drag:false,lastX:0,lastY:0};
let mapMarkers=[],selectedMetro=null;
const undergroundMapFocus=createUndergroundMapFocusState();
const visible=id=>!$(id).hidden;
const panelIds=['map-panel','album-panel','settings-panel','photo-preview','npc-dialog','journey-panel','guide-panel','tasks-panel','help-panel','album-viewer','lan-panel','place-panel'];
const hudIds=['topbar','objectives','compass','minimap-button','toolbar'];
const modalBackgroundIds=['world','touch-controls','loading','topbar','objectives','target-bearing','compass','arrival-banner','minimap-button','welcome','walk-hint','route-card','toolbar','photo-panel','npc-hint','guide-player','completion-card','attribution'];
function syncModalOverlay(){
  const lightboxOpen=visible('postcard-lightbox');
  const activePanel=session.panel||null;
  const hasModal=Boolean(activePanel)||lightboxOpen;
  const backdrop=$('modal-backdrop');
  if(backdrop)backdrop.hidden=!hasModal;
  for(const id of modalBackgroundIds){
    const el=$(id);
    if(el)el.inert=hasModal;
  }
  for(const id of panelIds){
    const el=$(id);
    if(el)el.inert=lightboxOpen||(Boolean(activePanel)&&activePanel!==id);
  }
  const lightbox=$('postcard-lightbox');
  if(lightbox)lightbox.inert=Boolean(activePanel)&&!lightboxOpen;
}
const panelOpen=()=>!session.started||Boolean(session.panel);
const activeModal=()=>visible('postcard-lightbox')?$('postcard-lightbox'):session.panel?$(session.panel):null;
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const loadJson=async path=>{const r=await fetch(path);if(!r.ok)throw new Error(`${path} 读取失败 (${r.status})`);return r.json();};
const loadOptionalJson=async(path,validator)=>{try{const r=await fetch(path);if(!r.ok)throw new Error(`${path} 读取失败 (${r.status})`);const data=await r.json();if(!validator(data))throw new Error(`${path} 结构不符合可选内容约定`);return data;}catch(e){console.warn(`可选内容未加载：${e.message}`);return null;}};
const validNarratives=data=>data?.schemaVersion===1&&data?.contentScope==='expressive-narrative-only'&&data?.byId&&typeof data.byId==='object'&&!Array.isArray(data.byId);
const validNpcDialogues=data=>data?.schemaVersion===1&&data?.contentScope==='expressive-dialogue-only'&&data?.byBucket&&typeof data.byBucket==='object'&&!Array.isArray(data.byBucket);
const validAudioGuides=data=>data?.schemaVersion===1&&data?.contentScope==='expressive-audio-guide-only'&&data?.byId&&typeof data.byId==='object'&&!Array.isArray(data.byId);
function toast(message){$('toast').textContent=t(message);clearTimeout(toastTimer);toastTimer=setTimeout(clearToast,4400);}
function clearToast(){
  clearTimeout(toastTimer);
  $('toast').textContent='';
}
function refreshCompletionCard(){
  if(!currentCompletion||!journey)return;
  const {title,detail}=completionReceiptText(currentCompletion);
  $('completion-title').textContent=title;
  $('completion-detail').textContent=detail;
  const finale=itineraryFinale(currentCompletion,journey.snapshot(),photoScores.values());
  $('completion-finale').hidden=!finale;
  if(finale){
    $('completion-ending').textContent=finale.ending;
    $('completion-stats').innerHTML=finale.stats.map(line=>`<li>${escapeHtml(line)}</li>`).join('');
  }
}
function showCompletion(receipt){
  currentCompletion=receipt;
  refreshCompletionCard();
  clearToast();
  $('completion-card').hidden=false;
  $('completion-announcement').textContent=[$('completion-title').textContent,$('completion-detail').textContent,
    ...(!$('completion-finale').hidden?[$('completion-ending').textContent]:[])].join(' · ');
}
function dismissCompletion(){
  currentCompletion=null;
  $('completion-card').hidden=true;
}
async function saveRoutePostcard(){
  const receipt=currentCompletion;
  if(!receipt||!journey||routePostcardPending)return;
  const finale=itineraryFinale(receipt,journey.snapshot(),photoScores.values());
  if(!finale)return;
  const button=$('save-route-postcard');
  routePostcardPending=button.disabled=true;
  try{
    const photos=await dbAction('readonly',store=>store.getAll());
    let best=null,scoreBadge=null;
    for(const photo of photos){
      if(!photo.blob?.size)continue;
      const score=photoScores.get(photo.id)??evaluatePhotoShot(photo);
      if(!best||score.score>scoreBadge.score){best=photo;scoreBadge=score;}
    }
    let blob=best?.blob;
    if(!blob){
      const response=await fetch(finale.cover);
      if(!response.ok)throw new Error(t('路线封面读取失败'));
      blob=await response.blob();
    }
    const at=new Date(receipt.at||Date.now());
    const card=await renderCustomPostcard({...best,blob,createdAt:at.toISOString(),
      albumCaption:[finale.ending,...finale.stats].join(' · ')},{
      frameStyle:'story-commemorative',chapterStamp:finale.title,scoreBadge});
    if(currentCompletion===receipt&&!photoPageHidden)download(card,`${finale.title} - ${t('路线纪念明信片')}.png`);
  }catch(error){toast(message`明信片导出未完成：${error.message}`);}
  finally{routePostcardPending=button.disabled=false;}
}
function cancelCapture(){captureRequest++;$('countdown').hidden=true;$('shutter').disabled=false;}
function clearRest(){if(restingBenchId){restingBenchId=null;$('npc-hint').hidden=true;}}
function hideExplorationFeedback(){
  clearRest();$('npc-hint').hidden=true;
  hud?.setArrivalBanner(arrivalBanner.update({visible:false}));
}
function explorationVisible(){return audioInForeground()&&session.snapshot().movement&&!visible('postcard-lightbox');}
function release({keepExposure=false}={}){hideExplorationFeedback();if(!keepExposure)cancelCapture();input?.clear();world?.stopMovement();if(auto){auto=false;world?.setAutoWalk(false);$('auto-walk').textContent=t('沿路线前行');}if(document.pointerLockElement)document.exitPointerLock();}
function closePanels(nextPanel=null){
  quickTravelRequest?.abort();quickTravelRequest=null;
  const wasOpen=Boolean(session.panel);
  panelRevision++;
  if(session.panel==='photo-preview')clearPreview();
  if(session.panel==='album-panel'||session.panel==='album-viewer'||parentModal?.id==='album-panel')clearAlbum();
  parentModal=null;
  if(visible('postcard-lightbox'))closePostcardLightbox();
  if(session.panel==='npc-dialog'){audio?.stopVoiceClip();world?.endInteraction();}
  for(const id of panelIds)$(id).hidden=true;
  session.close();input?.clear();stopMapDrawing();
  if(!nextPanel){
    syncPhotoFilter();
    const target=panelReturnFocus;
    panelReturnFocus=null;
    if(wasOpen)restoreModalFocus(target,$('world'));
  }
}
function showPanel(id,trigger=document.activeElement){
  clearToast();
  const previous=session.panel;
  if(!previous)panelReturnFocus=trigger;
  release();
  if((['album-panel','journey-panel','guide-panel'].includes(previous)&&id==='album-viewer')||
      (previous==='settings-panel'&&id==='lan-panel')){
    parentModal={id:previous,trigger};
    panelRevision++;
    if(previous==='album-panel')releaseAlbumCardUrls();
    $(previous).hidden=true;
  }else if(id!==previous||!parentModal){
    closePanels(id);
  }else{
    panelRevision++;
  }
  session.open(id);$(id).hidden=false;syncPhotoFilter();
  if(id==='journey-panel')updatePassport();
  if(id==='map-panel')drawMap();
  focusModal($(id));
}
function dismissPanel(){
  if(!parentModal){
    closePanels();
    return;
  }
  const {id,trigger}=parentModal;
  parentModal=null;
  panelRevision++;
  input?.clear();
  if(session.panel==='album-viewer')clearAlbumViewer();
  $(session.panel).hidden=true;
  session.open(id);$(id).hidden=false;syncPhotoFilter();
  if(id==='album-panel'){
    if(albumItems)restoreAlbumCardUrls();
    else void loadAlbum();
  }
  focusModal($(id),trigger);
}

function syncClockControls(clock = world.getClockState()) {
  currentTime = clock.time;
  const worldTimeEl = $('world-time');
  const text = formatWorldTimeText(clock);
  if (worldTimeEl.textContent !== text) worldTimeEl.textContent = text;
  const weather = clock.weather || currentWeather || 'clear';
  if (worldTimeEl.dataset.weather !== weather) worldTimeEl.dataset.weather = weather;
}
function markManualSwitch(){
  const phase=journey?.getQuest?.('old-town-story')?.phase;
  if(['awaiting-egg','awaiting-photo','awaiting-chen','awaiting-aman'].includes(phase))manualTimeOrWeatherSwitch=true;
}
function markManualClockAtQuestStart() {
  manualTimeOrWeatherSwitch = world.getClockState().kind !== 'realtime';
}
function syncPhotoHour(hour) {
  $('photo-hour').value = Math.min(1439, Math.floor(hour * 60 + 1e-9));
  $('photo-hour-value').value = formatClockHour(hour);
}
function setPhotoHour(hour) {
  markManualSwitch();
  world.setTimeOfDay(hour);
  syncPhotoHour(hour);
}
function setTestTime(hour, {playing = false} = {}) {
  if (!Number.isFinite(hour) || world.getState().photoMode) return;
  markManualSwitch();
  world.setClockHour(hour, {playing, immediate:true});
  syncClockControls();
}
function hideTimeEasterEgg() {
  $('time-easter-egg').hidden = true;
  $('world-time').setAttribute('aria-expanded','false');
}
function resetRealtimeClock() {
  world.resetRealtimeClock();
  hideTimeEasterEgg();
  syncClockControls();
}
function bindTimeEasterEgg() {
  const clockButton = $('world-time'), panel = $('time-easter-egg');
  let clicks = [];
  clockButton.onclick = () => {
    if (!panel.hidden) return;
    const now = performance.now();
    clicks = clicks.filter(at => now - at <= 3000);
    clicks.push(now);
    if (clicks.length < 5) return;
    clicks = [];
    const {hour, time:mode} = world.getClockState();
    panel.hidden = false;
    clockButton.setAttribute('aria-expanded','true');
    toast(TIME_EASTER_EGG_NOTICE);
    window.dispatchEvent(new CustomEvent('block-changsha:time-easter-egg', {
      detail:{unlocked:true,hour,mode},
    }));
  };
  panel.onclick = event => {
    const {hour} = event.target.dataset;
    if (hour === undefined) return;
    setTestTime(Number(hour));
    saveProgress();
  };
  $('time-easter-egg-close').onclick = $('time-easter-egg-reset').onclick = () => {
    resetRealtimeClock();
    saveProgress();
    clockButton.focus();
  };
}
function setWeather(value){
  if(!isWeatherMode(value))return;
  markManualSwitch();
  world?.setWeather(value);
  syncWeatherControls(value);
}
function syncWeatherControls(value){
  currentWeather=value;
  for(const id of ['weather-setting','photo-weather'])$(id).value=value;
  if(world)syncClockControls();
  if(world&&audio)audio.update(world.getAmbience());
}
function progress(){const {clock,...state}=world.getState();const {time,weather,kind,hour,playing}=world.getClockState({roaming:true});journey.observeDistance(state.distanceWalked,state.mobility?.distanceRidden);return {...state,manualTimeOrWeatherSwitch,locale:getLocale(),cameraFov:world.getPhotoResumeFov(),journey:journey.snapshot(),visited:[...visited],time,weather,clockV1:{kind,hour,playing},viewMode,routePoiId:planningPoi?.id??route?.poiId??pendingRoute?.poi.id??null,routeItineraryStopKey:planningPoi?.itineraryStopKey??route?.itineraryStopKey??pendingRoute?.poi.itineraryStopKey??null,helpOpen:session.panel==='help-panel',savedAt:new Date().toISOString(),worldVersion:manifest.version||1,photoPreferences:{fov:Number($('photo-zoom').value),ratio:$('photo-ratio').value,npcs:$('photo-npcs').checked,filter:normalizePhotoFilter($('photo-filter').value)}};}
function saveProgress(announce=false){if(!world||!session.started)return;try{localStorage.setItem(PROGRESS_KEY,JSON.stringify(progress()));if(announce)toast(t('旅程已保存，下次可以从这里继续。'));}catch{toast(t('浏览器未能保存进度，请检查存储空间或隐私设置。'));}}
function readProgress(){try{return JSON.parse(localStorage.getItem(PROGRESS_KEY)||'null');}catch{return null;}}
function syncFirstPhotoHint(){
  let hint=$('first-photo-hint');
  if(!hint){
    hint=document.createElement('span');hint.id='first-photo-hint';$('walk-hint').append(hint);
  }
  hint.textContent=Object.keys(journey?.snapshot?.().photos??{}).length?'':' · '+t('按 C 拍下并保存第一张照片，开启留影集章。');
}
function setWelcomeBootStatus(messageText){
  const welcome=$('welcome');
  if(!welcome)return;
  let status=$('welcome-boot-status');
  if(!messageText){
    if(status)status.hidden=true;
    return;
  }
  if(!status&&typeof welcome.append==='function'){
    status=document.createElement('p');
    status.id='welcome-boot-status';
    status.className='quiet';
    status.setAttribute?.('role','status');
    status.setAttribute?.('aria-live','polite');
    welcome.append(status);
  }
  if(status){status.textContent=messageText;status.hidden=false;}
}
function bindWelcomeStarts(){
  $('start-button').onclick=()=>start();
  $('welcome-photo').onclick=()=>start('photo-first');
  $('welcome-egg').onclick=()=>start('egg-first');
}
function start(choice='start'){
  if(!world||!hud||!journey){
    pendingStart=choice;
    setWelcomeBootStatus(t('铺好脚下的道路，准备附近的风景…'));
    return;
  }
  pendingStart=null;
  if(choice==='photo-first'||choice==='egg-first'){
    journey.mergeNpcMemory('zhou',{met:true});
    applyNamedNpcChoice(journey,'zhou',choice);
    markManualClockAtQuestStart();
  }
  syncFirstPhotoHint();trail?.reset();lastWalkPosition=null;arrivalBanner.reset();announcedDiscoveries=new Set(Object.keys(journey.snapshot().discoveries));session.start();syncAudioActivity();$('welcome').hidden=true;world.setWelcomePreview?.(false);for(const id of hudIds)$(id).hidden=false;$('walk-hint').hidden=false;setTimeout(()=>$('walk-hint').hidden=true,6500);hud.update(world.getState());
}
async function continueJourney(){
  if(!world||!hud||!journey){
    pendingStart='continue';
    setWelcomeBootStatus(t('铺好脚下的道路，准备附近的风景…'));
    return;
  }
  pendingStart=null;
  const state=readProgress();
  if(!state)return start();
  if($('continue-button').disabled)return;
  $('continue-button').disabled=$('start-button').disabled=true;
  try{
    if(!await world.restore(state))toast(t('原位置暂不可用，将从当前安全起点继续。'));
    manualTimeOrWeatherSwitch=Boolean(state.manualTimeOrWeatherSwitch);
    visited=new Set(state.visited||[]);
    journey=createJourney({pois,saved:state.journey,legacyVisited:state.visited||[],distance:state.distanceWalked,distanceRidden:state.mobility?.distanceRidden,onComplete:showCompletion});
    await restoreAlbumProgress(true);
    world.restoreClock({kind:'realtime',weather:state.weather??'clear'});
    syncClockControls();syncWeatherControls(world.getClockState().weather);
    viewMode=state.viewMode||'third';world.setCameraMode(viewMode);$('view-setting').value=viewMode;
    const pref=state.photoPreferences;
    syncPhotographyOptions();
    setPhotographyFilter(pref?.filter);
    if(Number.isFinite(pref?.fov))$('photo-zoom').value=pref.fov;
    if(['16:9','1:1','9:16'].includes(pref?.ratio))$('photo-ratio').value=pref.ratio;
    if(typeof pref?.npcs==='boolean')$('photo-npcs').checked=pref.npcs;
    world.setCameraFov(state.cameraFov||65);
    start();
    if(state.helpOpen===true)showPanel('help-panel');
    const destination=resumeDestination(state,journey.exploration,pois);
    if(destination)void planRoute(destination,{track:false,closePanel:false});
  }catch(error){
    toast(message`旅程暂时无法恢复：${error.message}`);
  }finally{
    $('continue-button').disabled=$('start-button').disabled=false;
  }
}

function initDb(){return openPhotoAlbum();}
async function restoreAlbumProgress(restorePhotos=false){
  const targetJourney=journey;
  if(!targetJourney)return;
  try{
    if(!db)db=await initDb();
    targetJourney.recordPhotoStamps(await readPhotoStamps(db),{restoring:true});
    const items=await dbAction('readonly',s=>s.getAll());
    if(journey!==targetJourney)return;
    for(const item of items){
      if(restorePhotos)targetJourney.savedPhoto(item);
      photoScores.set(item.id,evaluatePhotoShot(item));
    }
    if(restorePhotos)grantPhotoUnlocks();
    syncPhotographyOptions();
    refreshCompletionCard();
  }catch(e){toast(message`相册进度暂不能读取：${e.message}`);}
}
async function dbAction(mode,fn){if(!db)db=await initDb();return new Promise((resolve,reject)=>{const tx=db.transaction('photos',mode);let result;try{result=fn(tx.objectStore('photos'));}catch(e){reject(e);return;}tx.oncomplete=()=>resolve(result?.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error(t('存储事务未完成')));});}
function download(blob,filename){downloadBlob(blob,filename);toast(t('已触发照片下载，请在浏览器下载记录中查看。'));}
async function takePhoto(event){
  const trigger=event?.currentTarget??document.activeElement;
  if(!world||!session.photography||session.panel||$('shutter').disabled)return;const request=++captureRequest;const cancelled=()=>request!==captureRequest||!session.photography||Boolean(session.panel);$('shutter').disabled=true;
  try{
    if($('photo-countdown').checked){for(let i=3;i>0;i--){$('countdown').textContent=i;$('countdown').hidden=false;await new Promise(r=>setTimeout(r,1000));if(cancelled())return;}$('countdown').hidden=true;}
    const s=world.getState();const ratio=$('photo-ratio').value;const [width,height]=ratio==='1:1'?[1440,1440]:ratio==='9:16'?[1080,1920]:[1920,1080];
    encodingRequest=request;
    const capturedBlob=await world.capture({width,height,hideNpcs:!$('photo-npcs').checked,filter:$('photo-filter').value});if(cancelled())return;
    const captured=world.getLastCapture(capturedBlob);const visibleSubjects=captured.visibleSubjects;
    const primaryPoiId=captured.placeBinding?.poiIds?.[0]??visibleSubjects.find(subject=>subject.poiIds?.[0])?.poiIds?.[0]??(s.nearestPoi?.distance<500?s.nearestPoi.id:null);
    const existingPhotos=Object.values(journey?.snapshot?.()?.photos??{});
    const firstVisit=Boolean(primaryPoiId)&&!existingPhotos.some(item=>item.poiId===primaryPoiId||item.chroniclePoiId===primaryPoiId||item.placeBinding?.poiIds?.includes(primaryPoiId));
    const albumCaption=primaryPoiId?pickAlbumCaption(poiChronicles,primaryPoiId,{timeMode:captured.time,firstVisit}):null;
    previewMeta={id:photoId(),place:captured.placeBinding?`${captured.placeBinding.name}${captured.placeBinding.level?' '+captured.placeBinding.level:''}`:visibleSubjects[0]?.name||(s.nearestPoi?.distance<500?s.nearestPoi.name:'长沙漫游'),poiId:captured.placeBinding?.poiIds?.[0]??null,chroniclePoiId:primaryPoiId,albumCaption,placeBinding:captured.placeBinding,associationMethod:'owned-space caption; visible source objects ray-tested separately',visibleSubjects,createdAt:captured.capturedAt,visiblePeople:captured.visiblePeople,companionId:captured.companionId,photoView:captured.photoView,camera:{yaw:captured.yaw,pitch:captured.pitch,fov:captured.fov},world:{x:s.x,y:s.y,z:s.z},time:captured.time,weather:captured.weather,...(captured.timeOfDay?{timeOfDay:captured.timeOfDay}:{}),filter:captured.filter,ratio,width,height,manualTimeOrWeatherSwitch};
    previewBlob=capturedBlob;showPreviewImage();
    renderPhotoScore(evaluatePhotoShot(previewMeta));
    resetPostcardOptions('preview');
    const timeLabel = captured.timeOfDay
      ? formatClockHour(captured.timeOfDay.hour) + ' · ' + t(captured.timeOfDay.phase)
      : {day:t('晴日'),sunset:t('黄昏'),night:t('夜色')}[captured.time];
    const listSep=getLocale()==='en'?', ':'、';
    $('photo-caption').textContent=`${t(previewMeta.place)} · ${timeLabel} · ${width} × ${height}${visibleSubjects.length?t(' · 画面主体：')+visibleSubjects.map(p=>t(p.name)).join(listSep):''}`;
    const caption=localizedPhotoCaption(previewMeta,albumCaption);
    if(caption){$('photo-chronicle-caption').textContent=`「${caption}」`;$('photo-chronicle-caption').hidden=false;}else{$('photo-chronicle-caption').textContent='';$('photo-chronicle-caption').hidden=true;}
    syncPhotoSave();$('flash').hidden=false;setTimeout(()=>$('flash').hidden=true,200);showPanel('photo-preview',trigger);
  }catch(e){toast(message`拍摄未完成：${e.message}`);}finally{if(encodingRequest===request)encodingRequest=null;if(request===captureRequest){$('countdown').hidden=true;$('shutter').disabled=false;}}
}
function syncPhotoSave(){
  const id=previewMeta?.id,pending=pendingPhotoSaves.has(id),saved=savedPhotoIds.has(id);
  $('save-photo').disabled=pending||saved;$('save-photo').textContent=pending?t('正在存入…'):saved?t('已存入相册'):t('存入相册');
}
async function savePhoto(){
  if(!previewBlob||!previewMeta||!journey)return;
  // The request owns this image even if the player closes it and shoots again.
  const photo={...previewMeta,blob:previewBlob};
  if(pendingPhotoSaves.has(photo.id)||savedPhotoIds.has(photo.id))return;
  pendingPhotoSaves.add(photo.id);syncPhotoSave();
  try{
    if(!db)db=await initDb();
    const saved=await storeAlbumPhoto(db,photo,{includePreviousStamps:true});savedPhotoIds.add(photo.id);
    journey.recordPhotoStamps(saved.previousStamps,{restoring:true});
    const previousCompletion=currentCompletion;
    journey.recordPhotoStamps(saved.stamps);
    journey.savedPhoto(saved.photo);
    const score=evaluatePhotoShot(saved.photo);
    photoScores.set(saved.photo.id,score);
    const advanced=journey&&recordQuestPhotoEvidence(journey,saved.photo,score,{manualTimeOrWeatherSwitch:photo.manualTimeOrWeatherSwitch});
    const portfolioCompleted=advanced&&journey.getQuest('changsha-after-dark').phase==='completed';
    const unlocked=grantPhotoUnlocks();
    if(portfolioCompleted)syncPhotographyOptions();
    syncFirstPhotoHint();
    refreshCompletionCard();
    const stamps=PHOTO_LOOKOUTS.filter(goal=>saved.stamps.some(receipt=>receipt.id===goal.id)).map(goal=>t(goal.stamp));
    saveProgress();hud.update(world.getState());updatePassport();
    const savedMessage=stamps.length?message`照片已存入相册 · 留下「${stamps.join(getLocale()==='en'?', ':'、')}」`:t('照片已保存在当前浏览器相册。');
    if(portfolioCompleted)toastWithRewards(t('阿满的采风集已完成！长沙光影收藏家徽章和相框已解锁。'),unlocked);
    else if(advanced||unlocked.length||currentCompletion===previousCompletion)
      toastWithRewards(advanced?(journey.getQuest('old-town-story').phase==='completed'
        ?t('照片已收进阿满的采风集。'):t('照片已交卷，穿过 6C–6D 去找陈爹。')):savedMessage,unlocked);
  }catch(e){toast(message`相册保存未完成：${e.message} 仍可下载原图。`);}
  finally{pendingPhotoSaves.delete(photo.id);if(previewMeta?.id===photo.id)syncPhotoSave();}
}
function renderPhotoScore(shot){
  const ratings=Object.entries({subject:['主体',35],composition:['构图',30],atmosphere:['光线与天气',20],life:['街头人气',15]});
  $('photo-score').innerHTML=`<strong>${escapeHtml(message`${'★'.repeat(shot.stars)} · ${shot.score}/100`)}</strong>
    <ul>${ratings.map(([key,[label,total]])=>`<li>${escapeHtml(t(label))} ${shot.breakdown[key]}/${total}</li>`).join('')}</ul>
    <p>${escapeHtml(localizedText(shot.critique))}</p>`;
}
const albumDimensions=['type','time','weather','filter'];
const albumUrls=[];
const albumCards=new Map(),selectedPhotos=new Set();
let albumViewerUrl,albumRequest=0,albumItems=null,albumViewerPhoto=null,photoPageHidden=false;
const postcardExport=createExportLock();
const postcardButtons=['export-preview-postcard','export-album-postcard'];
const postcardScopes=['preview','album'];
const postcardPreviews=new Map();
function photographyFilters(){return [...(typeof PHOTO_FILTERS==='undefined'?[]:PHOTO_FILTERS),...(typeof UNLOCKABLE_PHOTO_FILTERS==='undefined'?[]:UNLOCKABLE_PHOTO_FILTERS)];}
function rewardNames(){return {...Object.fromEntries([...photographyFilters(),...POSTCARD_FRAMES].map(item=>[item.id,item.label])),
  'wuyi-archive-clue':'五一旧相册线索'};}

function toastWithRewards(feedback,ids){
  const unlockNames=rewardNames();
  const labels=ids.map(id=>t(unlockNames[id]??id));
  toast(labels.length?message`${feedback} · 新解锁 ${labels.join(getLocale()==='en'?', ':'、')}`:feedback);
}
function grantPhotoUnlocks(){
  if(!journey?.grantUnlock||!journey.snapshot)return [];
  const {newlyUnlocked}=evaluatePhotoUnlocks([...photoScores.values()],journey.snapshot().unlocks??{});
  for(const id of newlyUnlocked)journey.grantUnlock(id);
  if(newlyUnlocked.length)syncPhotographyOptions();
  return newlyUnlocked;
}
function unlockHint(id){
  const names=PHOTO_CHALLENGES.filter(challenge=>challenge.rewards.includes(id))
    .map(challenge=>getLocale()==='en'?challenge.labelEn:challenge.label);
  if(id==='xiangjiang-film'||id==='retro-stamp')names.push(t('三张不同场景条件的四星照片'));
  if(id==='old-street-tea')names.push(t('趁热将蒸蛋送给陈爹'));
  if(id==='changsha-light-collector')names.push(t('完成阿满的三张采风照'));
  if(id==='story-commemorative')names.push(t('完成老城烟火委托'));
  return names.join(t(' 或 '));
}
function syncPhotographyOptions(){
  if(!journey?.snapshot||typeof getAvailablePhotoFilters!=='function')return;
  const allFilters=photographyFilters();
  const ids=Object.keys(journey.snapshot().unlocks??{});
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
  for(const scope of postcardScopes){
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
  const entry=postcardPreviews.get(scope);
  if(entry?.url)URL.revokeObjectURL(entry.url);
  postcardPreviews.delete(scope);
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
  if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null;$('preview-image').removeAttribute('src');}
  if(!keepPhoto){previewBlob=null;previewMeta=null;}
}
function showPreviewImage(){
  previewUrl=URL.createObjectURL(previewBlob);
  $('preview-image').src=previewUrl;
}
function releaseAlbumCardUrls(){
  for(const url of albumUrls.splice(0))URL.revokeObjectURL(url);
  for(const {image} of albumCards.values())image.removeAttribute('src');
}
function restoreAlbumCardUrls(){
  for(const {image,item} of albumCards.values()){
    const url=URL.createObjectURL(item.blob);albumUrls.push(url);image.src=url;
  }
}
function clearAlbumCards(){
  releaseAlbumCardUrls();
  albumCards.clear();
  $('album-grid').replaceChildren();
}
function clearAlbum(keepPhoto=false){
  albumRequest++;
  if(session.panel==='album-panel'||!keepPhoto)clearAlbumCards();
  clearAlbumViewer(keepPhoto);
  if(!keepPhoto){albumItems=null;selectedPhotos.clear();}
}
function clearAlbumViewer(keepPhoto=false){
  clearStyledPostcard('album');
  if(albumViewerUrl){URL.revokeObjectURL(albumViewerUrl);albumViewerUrl=null;$('album-full-image').removeAttribute('src');}
  if(!keepPhoto){albumViewerPhoto=null;$('album-photo-download').onclick=null;}
}
function syncAlbumSelection(){
  for(const [id,{checkbox}] of albumCards)checkbox.checked=selectedPhotos.has(id);
  $('album-selected-count').textContent=message`已选择 ${selectedPhotos.size} 张`;
  $('album-select-all').disabled=![...albumCards.keys()].some(id=>!selectedPhotos.has(id));
  $('album-clear-selection').disabled=!selectedPhotos.size;
  $('album-export-batch').disabled=!albumItems||!selectedPhotos.size||postcardExport.pending;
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
  const narrative=poiNarrativesEn?.byId?.[item.chroniclePoiId||item.poiId];
  return getLocale()==='en'&&narrative?.tagline?narrative.tagline:fallback;
}
function renderAlbum(){
  if(!albumItems||photoPageHidden||session.panel!=='album-panel')return;
  clearAlbumCards();
  syncAlbumSelection();
  const filters=Object.fromEntries(albumDimensions.map(key=>[key,$('album-filter-'+key).value]));
  const items=filterAlbumPhotos(albumItems,filters);
  $('album-filter-count').textContent=message`显示 ${items.length} 张，共 ${albumItems.length} 张`;
  if(!albumItems.length){albumStatus(t('还没有照片。按 C 举起相机，留下喜欢的画面。'));return;}
  if(!items.length){albumStatus(t('没有符合筛选条件的照片。'));return;}
  for(const item of items){
    const caption=localizedPhotoCaption(item,item.albumCaption||pickAlbumCaption(poiChronicles,item.chroniclePoiId||item.poiId,{timeMode:item.time||'day',firstVisit:false}));
    const card=document.createElement('article');card.className='album-item';
    card.innerHTML=html`<button class="album-open" aria-label="回看${escapeHtml(t(item.place))}的照片"><img alt="${escapeHtml(t(item.place))}的游戏照片"></button><p>${escapeHtml(t(item.place))}<small>${new Date(item.createdAt).toLocaleString(getLocale())}</small></p><div class="photo-badges">${albumBadges(item)}</div>${caption?`<p class="album-caption">「${escapeHtml(caption)}」</p>`:''}<label class="album-select"><input type="checkbox">${escapeHtml(message`选择照片：${t(item.place)} · ${new Date(item.createdAt).toLocaleString(getLocale())}`)}</label><div class="actions"><button data-action="download">下载原图</button><button data-action="delete">删除</button></div>`;
    const checkbox=card.querySelector('.album-select input');
    albumCards.set(item.id,{item,checkbox,image:card.querySelector('img')});
    checkbox.onchange=()=>{
      if(checkbox.checked)selectedPhotos.add(item.id);else selectedPhotos.delete(item.id);
      syncAlbumSelection();
    };
    card.querySelector('.album-open').onclick=event=>openAlbumPhoto(item,event?.currentTarget);
    card.querySelector('[data-action="download"]').onclick=()=>download(item.blob,`方块长沙-${item.place}-${item.id.slice(0,8)}.png`);
    card.querySelector('[data-action="delete"]').onclick=async()=>{
      if(!confirm(t('删除这张本地相册照片？下载到设备的文件不受影响。')))return;
      const revision=panelRevision;
      try{
        await dbAction('readwrite',store=>store.delete(item.id));
        if(revision===panelRevision&&session.panel==='album-panel')await loadAlbum();
      }catch(e){toast(message`删除未完成：${e.message}`);}
    };
    $('album-grid').append(card);
  }
  restoreAlbumCardUrls();syncAlbumSelection();
}
function openAlbum(trigger){
  showPanel('album-panel',trigger);
  return loadAlbum();
}
async function loadAlbum(){
  const request=++albumRequest,revision=panelRevision;
  const current=()=>request===albumRequest&&revision===panelRevision&&!photoPageHidden&&session.panel==='album-panel';
  albumItems=null;clearAlbumCards();$('album-filter-count').textContent='';
  syncAlbumSelection();
  albumStatus(t('正在打开相册…'));
  try{
    const items=await dbAction('readonly',store=>store.getAll());
    if(!current())return;
    const existing=new Set(items.map(item=>item.id));
    for(const id of selectedPhotos)if(!existing.has(id))selectedPhotos.delete(id);
    albumItems=items;renderAlbum();
  }catch(e){if(current()){albumItems=null;clearAlbumCards();albumStatus(message`相册暂时无法读取：${e.message}`);}}
}
function openAlbumPhoto(item,trigger){
  showPanel('album-viewer',trigger);albumViewerPhoto=item;resetPostcardOptions('album');renderAlbumPhoto(item);
}
function renderAlbumPhoto(item){
  if(albumViewerUrl)URL.revokeObjectURL(albumViewerUrl);
  albumViewerUrl=URL.createObjectURL(item.blob);$('album-full-image').src=albumViewerUrl;
  $('album-photo-title').textContent=t(item.place);
  const caption=localizedPhotoCaption(item,item.albumCaption||pickAlbumCaption(poiChronicles,item.chroniclePoiId||item.poiId,{timeMode:item.time||'day',firstVisit:false}));
  if(caption){$('album-photo-caption').textContent=`「${caption}」`;$('album-photo-caption').hidden=false;}else{$('album-photo-caption').textContent='';$('album-photo-caption').hidden=true;}
  $('album-photo-info').textContent=`${new Date(item.createdAt).toLocaleString(getLocale())} · ${item.width} × ${item.height}${item.visiblePeople?.length?' · '+item.visiblePeople.map(p=>p.name).join('、'):''}`;
  $('album-photo-badges').innerHTML=albumBadges(item);
  $('album-photo-download').onclick=()=>download(item.blob,`方块长沙-${item.place}-${item.id.slice(0,8)}.png`);
}
let photoLookupRequest=0;
async function openPhotoById(id){
  const request=++photoLookupRequest,revision=panelRevision;
  const current=()=>request===photoLookupRequest&&revision===panelRevision&&!photoPageHidden;
  try{
    const item=await dbAction('readonly',store=>store.get(id));
    if(!current())return;
    if(item)openAlbumPhoto(item);else toast(t('这张照片已从本地相册移除。'));
  }catch(e){if(current())toast(message`照片暂时无法读取：${e.message}`);}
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
  const identity=preview?previewMeta:albumViewerPhoto;
  if(postcardExport.pending||photoPageHidden||session.panel!==panel||!identity)return;
  const photo=preview?{...identity,blob:previewBlob}:identity;
  const filter=$(scope+'-postcard-filter').value;
  const selectedFrame=$(scope+'-postcard-frame').value;
  const frameStyle=selectedFrame&&selectedFrame!=='all'?selectedFrame:'classic';
  const revision=panelRevision;
  const current=()=>revision===panelRevision&&!photoPageHidden&&session.panel===panel&&
    identity===(preview?previewMeta:albumViewerPhoto);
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
      if(current())download(blob,postcardFilename(photo));
    });
  }
  clearStyledPostcard(scope);
  const entry={url:null};
  postcardPreviews.set(scope,entry);
  const drawing=()=>current()&&postcardPreviews.get(scope)===entry;
  $(scope+'-postcard-preview').disabled=true;
  try{
    const blob=await render();
    if(!drawing())return;
    entry.url=URL.createObjectURL(blob);
    const image=$(scope+'-postcard-image');
    image.src=entry.url;image.hidden=false;
  }catch(error){if(drawing())toast(message`明信片导出未完成：${error.message}`);}
  finally{if(drawing())$(scope+'-postcard-preview').disabled=false;}
}
async function runPostcardExport(current,task){
  if(postcardExport.pending)return;
  try{
    await postcardExport.run(()=>{
      for(const id of postcardButtons)$(id).disabled=true;
      syncAlbumSelection();
      return task();
    });
  }catch(e){if(current())toast(message`明信片导出未完成：${e.message}`);}
  finally{
    for(const id of postcardButtons)$(id).disabled=false;
    syncAlbumSelection();
  }
}
async function exportAlbumBatch(){
  if(postcardExport.pending||photoPageHidden||session.panel!=='album-panel'||!albumItems||!selectedPhotos.size)return;
  const revision=panelRevision;
  const current=()=>revision===panelRevision&&!photoPageHidden&&session.panel==='album-panel';
  const filename=t('方块长沙明信片.zip');
  await runPostcardExport(current,async()=>{
    const cards=albumItems.filter(photo=>selectedPhotos.has(photo.id)).map(photo=>prepareBatchPostcard({
      ...photo, albumCaption:localizedPhotoCaption(photo,photo.albumCaption||
        pickAlbumCaption(poiChronicles,photo.chroniclePoiId||photo.poiId,{timeMode:photo.time||'day',firstVisit:false})),
    }));
    const blob=await exportPostcardZip(cards,{current,render:renderCustomPostcard});
    if(blob&&current())download(blob,filename);
  });
}
function trackLookout(id){if(id&&!experience.get(id))return;journey.track(id);saveProgress();hud.update(world.getState());}
let voiceUnsupportedNotified=false;
function playNpcVoice(audioPath){
  if(!audio||!audioPath)return Promise.resolve(false);
  return audio.playVoiceClip(audioPath,{onUnsupported:message=>{if(!voiceUnsupportedNotified){voiceUnsupportedNotified=true;toast(message);}}});
}
function syncNpcPortrait(role,seed){
  const portrait=resolveNpcPortrait(pack6Art,role,seed);
  if(portrait){
    $('npc-portrait').src='/'+portrait.path;
    $('npc-portrait').alt=message`${portrait.name||t('路人')}像素立绘`;
    $('npc-portrait-frame').hidden=false;
  }else{
    $('npc-portrait-frame').hidden=true;
  }
  return portrait;
}
function syncNpcVoiceButton(audioPath){
  if(audioPath){$('npc-voice').hidden=false;$('npc-voice').dataset.voicePath=audioPath;}
  else{$('npc-voice').hidden=true;delete $('npc-voice').dataset.voicePath;}
}
// Each silhouette has its own headwear, costume and handheld prop on a 32px grid.
const neighbourArt={
  zhou:{coat:'#9f4840',sky:'#f4cb96',hair:'M7 13V8h3V5h9v2h4v6h-4V9h-7v4z M21 7V4h5v5z',
    detail:'<path fill="#f3d8a1" d="M10 22h3v3h6v-3h3v10H10z"/><path fill="#476660" d="M19 26h9v3h-2v2h-6z"/><path stroke="#fff0c4" d="M22 24v-2h1v-2m3 5v-3"/>'},
  chen:{coat:'#4f687a',sky:'#bbcccd',hair:'M7 12V8h2V6h12v2h3v4h-4V9h-9v4z',
    detail:'<path fill="none" stroke="#504c47" d="M9 13h5v3H9zm5 1h3m0-1h5v3h-5z"/><path fill="#ddd0ad" d="M13 18h6v1h-6z M9 23l5 3-2 2z"/><path fill="#ceac75" d="M19 24h7v7h-7z"/><path fill="#695944" d="M21 26h4v2h-4z"/>'},
  aman:{coat:'#446b62',sky:'#e9baaf',hair:'M7 19V9h3V6h11v2h3v14h-4V11h-4V9h-4v4H9v7z',
    detail:'<path fill="#963f42" d="M7 9V7h2V5h5V3h6v2h4v3h-3v2z"/><path fill="#d1af81" d="M10 23h3v3h7v-3h2v9H10z"/><path stroke="#613f35" stroke-width="2" d="m22 29 5-11"/><path fill="#37516a" d="M26 19v-4h2v4z M13 28h3v2h-3z"/>'}
};
function namedPortrait(id){
  const art=neighbourArt[id];
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges"><rect width="32" height="32" fill="${art.sky}"/><path fill="#fff1ce" d="M2 4h5v1H2zm23 9h6v1h-6z"/><path fill="${art.coat}" d="M2 32v-5h3v-4h6v-2h9v2h6v3h3v6z"/><path fill="#bd8364" d="M13 18h6v6h-6z"/><path fill="#f1bc91" d="M9 9h13v8h-2v3h-3v1h-4v-2h-3v-3H8v-4h1z"/><path fill="#523e39" d="${art.hair} M11 13h2v1h-2zm7 0h2v1h-2z"/><path fill="#b97860" d="M15 14h1v3h-2v-1h1zm-2 4h5v1h-5z"/>${art.detail}</svg>`;
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}
function renderNamedNpc(feedback){
  const context={...npcConversation,locale:getLocale()};
  const dialogue=getNamedNpcDialog(context.namedNpcId,journey,context,getLocale());
  $('npc-name').textContent=dialogue.title;
  $('npc-zone').textContent=`${dialogue.badge} · ${dialogue.role}`;
  $('npc-message').textContent=[...new Set([...dialogue.lines,...(feedback?[feedback]:[])])].join('\n');
  npcConversation.deepTalkLines=dialogue.deepTalkLines??dialogue.lines;
  $('npc-more').hidden=!npcConversation.deepTalkLines.length;
  $('npc-more').textContent=t('继续深聊');
  const choices=$('npc-story-choices');
  choices.hidden=!dialogue.choices.length;
  choices.replaceChildren(...dialogue.choices.map(choice=>{
    const button=document.createElement('button');
    button.type='button';button.className='secondary';button.dataset.storyChoice=choice.id;
    const detail=document.createElement('small');detail.textContent=choice.detail;
    button.append(choice.label,detail);
    button.onclick=()=>{
      const result=applyNamedNpcChoice(journey,context.namedNpcId,choice.id,context);
      if(result.changed){
        if(['egg-first','photo-first'].includes(choice.id))markManualClockAtQuestStart();
        if(result.unlocked.length)syncPhotographyOptions();
        saveProgress();hud.update(world.getState());
        renderNamedNpc(result.feedback);
        (choices.firstElementChild??$('npc-done')).focus();
      }
      toastWithRewards(result.feedback,result.unlocked);
    };
    return button;
  }));
  return dialogue;
}
function openNpc(result){
  $('npc-ask').hidden=Boolean(result.namedNpcId);
  if(result.namedNpcId){
    if(!journey)return;
    const storyKey=namedNpcStoryKey(result.namedNpcId);
    npcConversation={...result,namedNpcId:storyKey};
    journey.mergeNpcMemory(storyKey,{met:true});
    const dialogue=renderNamedNpc();
    $('npc-portrait').src=namedPortrait(storyKey);
    $('npc-portrait').alt=message`${dialogue.title}像素立绘`;
    $('npc-portrait-frame').hidden=false;
    const role=dialogue.voiceBucketRole??{zhou:'shop-assistant',chen:'local-elder',aman:'student'}[storyKey];
    const buckets=Object.values(npcDialoguesV2?.byBucket??{}).filter(bucket=>bucket.roleKey===role);
    const bucket=buckets.find(b=>b.zoneId==='wuyi'&&b.time===currentTime)??buckets[0];
    const entry=bucket?.entries?.[storyKey==='chen'?1:0]??bucket?.entries?.[0];
    npcConversation.activeVoicePath=entry?.audioPath;
    npcConversation.turn=0;
    syncNpcVoiceButton(entry?.audioPath);
    if(entry?.audioPath)void playNpcVoice(entry.audioPath);
    showPanel('npc-dialog');
    journey.talk({...result,name:dialogue.title,role:dialogue.role,message:$('npc-message').textContent});
    saveProgress();hud.update(world.getState());
    return;
  }
  $('npc-story-choices').hidden=true;
  $('npc-story-choices').replaceChildren();
  const local=representativeDialogue(result.representativePlace,currentTime);
  const state=world.getState(),poiMap=new Map(pois.map(p=>[p.id,p])),zoneOpts={inWuyi:result.inWuyi,ambience:world.getAmbience()};
  const zoneId=npcDialoguesV2?resolveDialogueZoneV2(state,poiMap,zoneOpts):resolveDialogueZone(state,poiMap,zoneOpts);
  const persona=resolveNpcPersona(result.npcSeed,result.role,zoneId),pickOptions={zoneId,role:persona,time:currentTime,npcSeed:result.npcSeed};
  const dialogue=dialoguePicker.pick(pickOptions);
  const roleLabel=dialogue?.role||persona.role||result.name;
  const roleKey=dialogue?.roleKey||persona.roleKey;
  const portrait=syncNpcPortrait(roleKey,result.npcSeed);
  const greetingAudioPath=local?null:dialogue?.greetingAudioPath||dialogue?.audioPath||null;
  npcConversation={...result,zoneId,persona,dialogue,pickOptions,local,turn:0,portrait,activeVoicePath:greetingAudioPath};
  $('npc-name').textContent=t(dialogue?roleLabel:result.name);
  $('npc-zone').textContent=t(local?.label||dialogue?.zoneLabel||DIALOGUE_ZONE_LABELS[zoneId]||'长沙街头');
  const choices={
    '散步的市民':t('我在这边走走。想找哪处风景，可以问我一个方向；路还是要沿着入口和人行道走。'),
    '旅行者':t('我也在找拍照的位置。同一个地方，换个方向看会很不一样。要不要一起留张合影？'),
    '附近的上班族':t('歇一会儿再走吧。想找附近的地方，可以看看地图，也可以问我方向。'),
  };
  $('npc-message').textContent=local?.line||dialogue?.greeting||choices[result.role]||t('你好，今天想去哪里逛逛？');
  $('npc-more').hidden=!dialogue;
  $('npc-more').textContent=t('再聊聊');
  syncNpcVoiceButton(greetingAudioPath);
  showPanel('npc-dialog');
  if(greetingAudioPath)void playNpcVoice(greetingAudioPath);
  journey.talk({...result,name:dialogue?roleLabel:result.name,role:roleLabel,roleKey,zoneId,message:$('npc-message').textContent,portraitPath:portrait?.path??null,greetingAudioPath});saveProgress();hud.update(world.getState());
}
function moreNpc(){
  if(npcConversation?.namedNpcId){
    const lines=npcConversation.deepTalkLines;
    if(lines?.length)$('npc-message').textContent=localizedText(lines[npcConversation.turn++%lines.length]);
    return;
  }
  if(!npcConversation?.dialogue)return;
  const current=npcConversation.dialogue;
  if(npcConversation.turn===0&&current.followUp){
    npcConversation.turn=1;
    const followUpAudioPath=current.followUpAudioPath||current.audio?.followUp?.audioPath||null;
    npcConversation.activeVoicePath=followUpAudioPath;
    $('npc-message').textContent=current.followUp;
    $('npc-more').textContent=current.storyTurn?t('听听街角故事'):t('再聊聊');
    syncNpcVoiceButton(followUpAudioPath);
    if(followUpAudioPath)void playNpcVoice(followUpAudioPath);else audio?.stopVoiceClip();
    return;
  }
  if(npcConversation.turn===1&&current.storyTurn){
    npcConversation.turn=2;
    const storyTurnAudioPath=current.storyTurnAudioPath||current.audio?.storyTurn?.audioPath||null;
    npcConversation.activeVoicePath=storyTurnAudioPath;
    $('npc-message').textContent=current.storyTurn;
    $('npc-more').textContent=t('换个话题');
    syncNpcVoiceButton(storyTurnAudioPath);
    if(storyTurnAudioPath)void playNpcVoice(storyTurnAudioPath);else audio?.stopVoiceClip();
    return;
  }
  const next=dialoguePicker.pick(npcConversation.pickOptions);if(!next)return;
  npcConversation.dialogue=next;npcConversation.turn=0;
  npcConversation.activeVoicePath=next.greetingAudioPath||next.audioPath||null;
  npcConversation.portrait=syncNpcPortrait(next.roleKey||npcConversation.persona.roleKey,npcConversation.npcSeed);
  $('npc-name').textContent=t(next.role||npcConversation.persona.role||npcConversation.name);
  $('npc-message').textContent=next.greeting;
  $('npc-more').textContent=t('再聊聊');
  syncNpcVoiceButton(npcConversation.activeVoicePath);
  if(npcConversation.activeVoicePath)void playNpcVoice(npcConversation.activeVoicePath);else audio?.stopVoiceClip();
}
function askNpc(){
  const saved=journey.snapshot(),state=world.getState();
  const goal=experience.tracked(saved,state)||experience.nearby(state,saved).find(g=>!g.done)||experience.nearby(state,saved)[0];
  if(!goal){$('npc-message').textContent=t('可以打开游览地图，先找一个想去的地方。');return;}
  const direction=bearingTo(state,goal.world);trackLookout(goal.id);
  const lead=npcConversation?.dialogue?.directionLead?`${npcConversation.dialogue.directionLead} `:'';
  $('npc-message').textContent=message`${lead}${goal.short}在你${direction.label}方向，直线大约${Math.round(direction.distance)}米。先沿可以通行的路找视野；具体步行路线可以在地图里规划。`;
}

function syncPhotoFilter(){
  const active=session.photography&&!session.panel&&!$('photo-panel').hidden&&!photoPageHidden;
  const id=active?normalizePhotoFilter($('photo-filter').value):'none';
  const preset=photographyFilters().find(item=>item.id===id);
  const liveTone={'xiangjiang-film':'sepia(.12) saturate(.85)','wuyi-neon':'saturate(1.35) hue-rotate(8deg)','old-street-tea':'sepia(.28) saturate(1.08)'};
  $('world').style.filter=id==='none'?'':preset?.tone??liveTone[id]??'';
  const vignette=$('photo-vignette');
  vignette.hidden=!preset?.vignette;
  vignette.style.background=preset?.vignette?`radial-gradient(circle farthest-corner, transparent 55%, rgba(0,0,0,${preset.vignette}) 100%)`:'';
}
function syncPhotoFrame(){
  if(!session.photography)return;
  const [a,b]=$('photo-ratio').value.split(':').map(Number);
  world.setPhotoAspect(a/b);
  const r=$('world').getBoundingClientRect();
  Object.assign($('photo-frame').style,{inset:'auto',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
  syncPhotoFilter();
}
function enterPhoto({companionId=null,view='first'}={}){
  if(!session.started)return;
  if(world.getState().mobility.mode!=='walk'){
    world.requestBikeDismount(()=>enterPhoto({companionId,view}));return;
  }
  hideTimeEasterEgg();
  release();closePanels();session.enterPhoto();document.body.classList.add('photo-mode');
  world.setPhotoMode(true,{view,companionId,pose:$('photo-pose').value,hideNpcs:!$('photo-npcs').checked});
  world.setCameraFov(Number($('photo-zoom').value));$('photo-panel').hidden=false;syncPhotoFrame();
  for(const id of [...hudIds,'route-card','walk-hint','target-bearing','npc-hint'])$(id).hidden=true;
  $('photo-weather').value=currentWeather;$('photo-time').value='custom';$('photo-view').value=view;
  syncPhotoHour(world.getClockState().hour);
  const companionName=npcConversation?.dialogue?.role||npcConversation?.persona?.role||npcConversation?.name||t('路人');
  $('photo-context').textContent=companionId?message`与${companionName}合影`:t('摄影模式');
  const photoLineAudioPath=npcConversation?.dialogue?.photoLineAudioPath||npcConversation?.dialogue?.audio?.photoLine?.audioPath||null;
  if(companionId&&npcConversation?.dialogue?.photoLine){
    $('photo-npc-line').textContent=`${companionName}：「${npcConversation.dialogue.photoLine}」`;
    $('photo-npc-line').hidden=false;
    if(photoLineAudioPath)void playNpcVoice(photoLineAudioPath);
  }else{
    $('photo-npc-line').textContent='';
    $('photo-npc-line').hidden=true;
  }
}
function exitPhoto(){
  if(!session.photography)return;cancelCapture();audio?.stopVoiceClip();$('photo-npc-line').hidden=true;world.setPhotoMode(false);session.exitPhoto();document.body.classList.remove('photo-mode');
  syncWeatherControls(world.getClockState().weather);syncClockControls();$('photo-panel').hidden=true;closePanels();for(const id of hudIds)$(id).hidden=false;
  if(planningPoi||route?.reachable||pendingRoute)$('route-card').hidden=false;hud.update(world.getState());
}

async function ensureGraph(){
  if(!graphPromise){
    graphPromise=(async()=>{
      const data=await loadJson('/data/graph.json');
      // Idle callbacks give scheduler.yield() background priority. Keep the
      // 12ms slices on ordinary tasks so continuous rendering cannot starve
      // the required graph initialization after its first yield.
      const yieldWork=()=>new Promise(r=>setTimeout(r,0));
      let lastYield=performance.now();
      const cooperativeCheckpoint=async()=>{
        const now=performance.now();
        if(now-lastYield>=12){await yieldWork();lastYield=performance.now();}
      };
      const value=await buildGraphAsync(data,{checkpoint:cooperativeCheckpoint});
      graph=value;
      return value;
    })().catch(e=>{graphPromise=null;throw e;});
  }
  return graphPromise;
}
async function ensureMap(){if(!mapPromise)mapPromise=loadJson('/data/map.json').then(value=>{mapData=value;resetMap();return value;}).catch(e=>{mapPromise=null;throw e;});return mapPromise;}
async function openMap(district=null,trigger){
 if(!session.started)return;
 if(typeof district==='string'){
   $('district-filter').value=district;$('poi-search').value='';
   selectedPoi=null;selectedMetro=null;$('poi-detail').hidden=true;
 }
 showPanel('map-panel',trigger);
 void ensureGraph().catch(()=>{});
 const openRevision=panelRevision;
 if(selectedMetro)selectMetroExit(selectedMetro);else if(selectedPoi)selectPoi(selectedPoi);else renderPoiList();
 const undergroundNow=typeof world?.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null;
 syncUndergroundMapFocus(undergroundNow);
 if(typeof district==='string'&&mapData&&!isUndergroundMapActive(undergroundNow))resetMap();
 try{
  await ensureMap();
  if(panelRevision!==openRevision||!visible('map-panel'))return;
  const underground=typeof world?.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null;
  syncUndergroundMapFocus(underground);
  if(undergroundMapFocus.shouldAutoFocus(underground))focusUndergroundMap(underground);
  drawMap();
 }catch(e){toast(e.message);}
}
function filteredPois(){
 const places=world?.getMapPlaces()??pois;
 for(const p of places)if(p.visitPoiId)experience.registerPlace(p);
 const district=$('district-filter').value;
 const scope=district===UNKNOWN_DISTRICT?places.filter(p=>!DISTRICTS.includes(p.district)&&!p.id.startsWith('scene:')):places;
 return filterPlacesForVisit(scope,$('poi-search').value,district===UNKNOWN_DISTRICT?'':district,world?.getMapPose(),p=>getLocale()==='en'?[poiNarrativesEn?.byId?.[p.id]?.englishName,t(p.name)].filter(Boolean):[]);}
function districtLabel(p){return (p.districts?.length?p.districts:[p.district]).map(name=>t(playerDistrict(name))).join(' / ');}
function audioGuideFor(id,timeMode=currentTime){
 const chapters=resolvePoiGuideChapters(audioGuidesV2,audioGuides,id,getLocale()==='en'?audioGuidesEn:null);
 return (preferredGuide(chapters)||pickDefaultGuideChapter(chapters,timeMode))?.entry??null;
}
function guideDuration(entry){return guideDurationSeconds(entry);}
function playAudioGuide(entry){
 const title=getLocale()==='en'?t(entry.name||entry.title):entry.title||entry.name;
 return audio.playGuide({id:entry.id,url:'/'+entry.audioPath,title,transcript:entry.transcript});
}
function toggleAudioGuide(entry){
 if(!entry||!audio)return Promise.resolve(false);
 const current=audio.guideState();if(current.id===entry.id&&['loading','playing'].includes(current.status)){audio.stopGuide();return Promise.resolve(true);}
 return playAudioGuide(entry);
}
function toggleRadioEpisode(routeItem,episode){
 if(!episode||!audio)return Promise.resolve(false);
 const current=audio.radioState();
 if(current.key===episode.key&&['loading','playing'].includes(current.status)){audio.stopRadio();return Promise.resolve(true);}
 return audio.playRadioEpisode({...episode,routeId:routeItem.routeId,title:message`${routeItem.title} · 第${episode.episodeNumber||''}集 ${episode.title}`});
}
function syncGuidePlayer(){
 const guideState=audio?.guideState()??{status:'idle'};
 const radioState=audio?.radioState()??{status:'idle'};
 const useRadio=guideState.status==='idle'&&radioState.status!=='idle';
 const state=useRadio?radioState:guideState;
 $('guide-player').hidden=state.status==='idle';
 if(state.status==='idle')return;
 if(useRadio){
  const clipTag=state.clipCount>0&&state.clipIndex>=0?`（${state.clipIndex+1}/${state.clipCount}${state.speaker?' · '+state.speaker:''}）`:'';
  $('guide-place').textContent=`${state.title||t('星城漫步电台')}${clipTag}`;
  $('guide-status').textContent=state.status==='paused'?t('电台暂停'):state.status==='loading'?t('电台准备中'):state.status==='unsupported'?t('电台文稿'):t('漫步电台');
  $('guide-transcript').textContent=state.text?`${state.speaker?state.speaker+'：':''}${state.text}\n\n${state.transcript||''}`:(state.transcript||'');
 }else{
  $('guide-place').textContent=state.title||t('语音导览');
  $('guide-status').textContent=state.status==='paused'?t('已暂停'):state.status==='loading'?t('正在准备'):state.status==='unsupported'?t('文本导览'):t('正在播放');
  $('guide-transcript').textContent=state.transcript||'';
 }
 const details=$('guide-player').querySelector('details');if(details&&state.status==='unsupported')details.open=true;
}
function renderWelcomeCover(){
 const cover=pack6Art?.welcomeCover;
 if(!cover?.path){$('welcome-cover').hidden=true;return;}
 const img=$('welcome-cover-image');
 img.src='/'+cover.path;img.alt=t(cover.name||'星城长沙全景');
 if(cover.width)img.width=cover.width;
 if(cover.height)img.height=cover.height;
 $('welcome-cover').hidden=false;
}
function renderScenicRoutesSection(){
 const section=$('scenic-routes-section'),grid=$('scenic-routes-grid');
 if(!section||!grid)return;
 const routes=world?.getScenicRoutes?.()??[];
 if(!routes.length||!pack6Art?.banners?.length){section.hidden=true;return;}
 grid.replaceChildren();
 for(const area of routes){
  const banner=resolveRouteBanner(pack6Art,area.id);
  const card=document.createElement('article');card.className='scenic-route';
  if(banner){
   const img=document.createElement('img');img.className='scenic-route-banner';
   img.src='/'+banner.path;img.alt=message`${area.name}景区游线横幅`;img.loading='lazy';img.decoding='async';
   img.width=banner.width||768;img.height=banner.height||512;
   card.append(img);
  }
  const body=document.createElement('div');body.className='scenic-route-body';
  const title=document.createElement('strong');title.textContent=t(area.name);
  const meta=document.createElement('small');meta.textContent=message`主游线约 ${(area.metres/1000).toFixed(2)} 公里 · ${area.stops.length} 个子站`;
  const btn=document.createElement('button');btn.type='button';btn.className='secondary';btn.textContent=t('前往游线起点 ↗');
  btn.onclick=()=>{
   const target=pois.find(p=>p.id===area.poiId&&p.world)||pois.find(p=>p.objectId===area.objectId&&p.world);
   if(target)void planRoute(target,{walk:true});
   else toast(t('该景区入口坐标暂未就绪。'));
  };
  body.append(title,meta,btn);card.append(body);grid.append(card);
 }
 section.hidden=false;
}
function syncWalkRadioButtons(){
 const state=audio?.radioState()??{status:'idle'};
 for(const row of document.querySelectorAll('.walk-episode-row[data-episode-key]')){
  const active=state.key===row.dataset.episodeKey&&['loading','playing'].includes(state.status);
  row.classList.toggle('playing',active);
  const btn=row.querySelector('.walk-episode-play');
  if(btn)btn.textContent=active?t('停止收听'):t('收听本集（双主播连播）');
 }
}
function renderWalkRadioSection(){
 const section=$('walk-radio-section'),list=$('walk-radio-list');
 if(!section||!list)return;
 const hasZh=Boolean(walkStories?.routes?.length),hasEn=Boolean(walkStoriesEn?.routes?.length);
 if(!hasZh&&!hasEn){section.hidden=true;return;}
 if(walkRadioLang==='en'&&!hasEn)walkRadioLang='zh';
 if(walkRadioLang==='zh'&&!hasZh)walkRadioLang='en';
 const activeStories=walkRadioLang==='en'?walkStoriesEn:walkStories;
 const routes=activeStories?.routes??[];
 if(!routes.length){section.hidden=true;return;}
 list.replaceChildren();
 if(hasZh&&hasEn){
  const switcher=document.createElement('div');switcher.className='walk-radio-lang-tabs';
  for(const [lang,label] of [['zh',t('中文电台')],['en','EN Radio']]){
   const btn=document.createElement('button');btn.type='button';
   btn.className=walkRadioLang===lang?'primary':'secondary';
   btn.dataset.radioLang=lang;btn.textContent=label;
   btn.onclick=()=>{if(walkRadioLang!==lang){walkRadioLang=lang;renderWalkRadioSection();}};
   switcher.append(btn);
  }
  list.append(switcher);
 }
 const poiById=new Map(pois.map(p=>[p.id,p]));
 for(const [routeIndex,routeItem] of routes.entries()){
  const card=document.createElement('article');card.className='walk-radio-card';
  const head=document.createElement('div');head.className='walk-radio-head';
  const banner=routeItem.scenicAreaId?resolveRouteBanner(pack6Art,routeItem.scenicAreaId):null;
  if(banner){
   const thumb=document.createElement('img');thumb.className='walk-radio-thumb';
   thumb.src='/'+banner.path;thumb.alt=message`${routeItem.title}风景横幅`;thumb.loading='lazy';thumb.decoding='async';
   head.append(thumb);
  }
  const meta=document.createElement('div');meta.className='walk-radio-meta';
  const title=document.createElement('strong');title.textContent=`${routeIndex+1}. ${routeItem.title}`;
  const sub=document.createElement('p');sub.textContent=routeItem.subtitle||routeItem.theme||'';
  const info=document.createElement('small');
  const districtsText=Array.isArray(routeItem.districts)&&routeItem.districts.length?routeItem.districts.map(t).join(' · '):t('长沙城区');
  info.textContent=message`${districtsText} · ${routeItem.episodes.length} 集双主播连播`;
  meta.append(title,sub,info);head.append(meta);
  const actions=document.createElement('div');actions.className='walk-radio-actions';
  const goBtn=document.createElement('button');goBtn.type='button';goBtn.className='primary';goBtn.textContent=t('沿本线出发 ↗');
  const firstPoi=routeItem.poiIds.map(id=>poiById.get(id)).find(p=>p?.world)||null;
  if(!firstPoi)goBtn.disabled=true;
  goBtn.onclick=()=>{if(firstPoi)void planRoute(firstPoi,{walk:true});else toast(t('该漫游线首个地标暂未定位。'));};
  const firstEpBtn=document.createElement('button');firstEpBtn.type='button';firstEpBtn.className='secondary';firstEpBtn.textContent=t('播放第 1 集');
  firstEpBtn.onclick=()=>{if(routeItem.episodes[0])void toggleRadioEpisode(routeItem,routeItem.episodes[0]);};
  actions.append(goBtn,firstEpBtn);
  const details=document.createElement('details');details.className='walk-radio-episodes';
  if(routeIndex===0)details.open=true;
  const summary=document.createElement('summary');summary.textContent=message`展开全部 ${routeItem.episodes.length} 集漫游电台`;
  const epList=document.createElement('ul');epList.className='walk-episode-list';
  for(const ep of routeItem.episodes){
   const row=document.createElement('li');row.className='walk-episode-row';row.dataset.episodeKey=ep.key;
   const epInfo=document.createElement('div');epInfo.className='walk-episode-info';
   const epTitle=document.createElement('strong');epTitle.textContent=message`第 ${ep.episodeNumber||''} 集 · ${ep.title}`;
   const epSub=document.createElement('small');
   const sec=Math.max(1,Math.round(Number(ep.estimatedDurationSeconds)||60));
   epSub.textContent=message`${ep.summary}（${ep.clips.length} 段连播 · 约 ${sec} 秒）`;
   epInfo.append(epTitle,epSub);
   const playBtn=document.createElement('button');playBtn.type='button';playBtn.className='secondary walk-episode-play';
   playBtn.textContent=t('收听本集（双主播连播）');
   playBtn.onclick=()=>toggleRadioEpisode(routeItem,ep);
   row.append(epInfo,playBtn);epList.append(row);
  }
  details.append(summary,epList);
  card.append(head,actions,details);
  list.append(card);
 }
 section.hidden=false;
 syncWalkRadioButtons();
}
function syncPoiAudioGuideUi(){
 if(!selectedPoi||!visible('map-panel'))return;
 const current=audio?.guideState()??{status:'idle'};
 const playBtn=$('poi-detail').querySelector('.poi-audio-guide .guide-play-button');
 if(playBtn){
  const active=current.id===playBtn.dataset.guidePlayId&&['loading','playing'].includes(current.status);
  const chapterPrefix=playBtn.dataset.guideMulti==='true'?(playBtn.dataset.guideLabel||''):'';
  playBtn.textContent=message`${active?t('停止'):t('收听')}${chapterPrefix}语音导览（约 ${playBtn.dataset.guideDuration||40} 秒）`;
  const details=$('poi-detail').querySelector('.poi-audio-guide details');
  if(details&&current.status==='unsupported'&&current.id===playBtn.dataset.guidePlayId)details.open=true;
 }
 for(const stopBtn of $('poi-detail').querySelectorAll('.scenic-stop-audio[data-stop-guide-id]')){
  const active=current.id===stopBtn.dataset.stopGuideId&&['loading','playing'].includes(current.status);
  stopBtn.textContent=active?t('停止导览'):t('收听子站导览');
  const stopDetails=stopBtn.closest('.scenic-stop-item')?.querySelector('details.guide-transcript');
  if(stopDetails&&current.status==='unsupported'&&current.id===stopBtn.dataset.stopGuideId)stopDetails.open=true;
 }
 for(const enBtn of $('poi-detail').querySelectorAll('.scenic-stop-audio-en[data-stop-guide-en-id]')){
  const active=current.id===enBtn.dataset.stopGuideEnId&&['loading','playing'].includes(current.status);
  enBtn.textContent=getLocale()==='en'?(active?t('停止导览'):t('收听子站导览')):active?t('停止 EN'):'EN';
  const enDetails=enBtn.closest('.scenic-stop-item')?.querySelector('details.guide-transcript-en');
  if(enDetails&&current.status==='unsupported'&&current.id===enBtn.dataset.stopGuideEnId)enDetails.open=true;
 }
}
function appendPoiAudioGuide(container,poiId){
 const chapters=resolvePoiGuideChapters(audioGuidesV2,audioGuides,poiId,audioGuidesEn);if(!chapters.length)return;
 const current=audio.guideState();
 let activeChapter=chapters.find(c=>c.entry.id===current.id&&current.status!=='idle')||preferredGuide(chapters)||pickDefaultGuideChapter(chapters,currentTime)||chapters[0];
 const section=document.createElement('div');section.className='poi-audio-guide';
 const multi=chapters.length>1;
 const tabButtons=[];
 const button=document.createElement('button');button.type='button';button.className='secondary guide-play-button';
 const details=document.createElement('details'),summary=document.createElement('summary'),transcript=document.createElement('p');
 summary.textContent=t('查看导览词');details.append(summary,transcript);
 const renderChapter=()=>{
  const entry=activeChapter.entry,state=audio.guideState(),playing=state.id===entry.id&&['loading','playing'].includes(state.status);
  const seconds=guideDuration(entry);
  button.dataset.guidePlayId=entry.id;button.dataset.guideLabel=activeChapter.label;button.dataset.guideDuration=String(seconds);button.dataset.guideMulti=String(multi);
  button.textContent=message`${playing?t('停止'):t('收听')}${multi?activeChapter.label:''}语音导览（约 ${seconds} 秒）`;
  summary.textContent=entry?.language==='en'?t('查看英文导览词'):t('查看导览词');
  transcript.lang=entry?.language==='en'?'en':'zh-CN';
  transcript.textContent=entry.transcript;
  if(state.status==='unsupported'&&state.id===entry.id)details.open=true;
  for(const {btn,chapter} of tabButtons){const chosen=chapter.chapter===activeChapter.chapter;btn.classList.toggle('active',chosen);btn.setAttribute('aria-pressed',String(chosen));}
 };
 if(multi){
  const tabs=document.createElement('div');tabs.className='guide-chapter-tabs';tabs.setAttribute('role','group');tabs.setAttribute('aria-label',t('导览章节'));
  for(const item of chapters){
   const tab=document.createElement('button');tab.type='button';tab.className='guide-chapter-tab';tab.dataset.chapter=item.chapter;tab.textContent=t(item.label);
   tab.onclick=()=>{
    activeChapter=item;details.open=true;renderChapter();
    const state=audio.guideState();
    if(!(state.id===item.entry.id&&['loading','playing'].includes(state.status)))void playAudioGuide(item.entry);
   };
   tabButtons.push({btn:tab,chapter:item});tabs.append(tab);
  }
  section.append(tabs);
 }
 button.onclick=()=>toggleAudioGuide(activeChapter.entry);
 renderChapter();
 section.append(button,details);
 const stopsSlot=container.querySelector('.scenic-stops');
 if(stopsSlot)container.insertBefore(section,stopsSlot);else container.append(section);
}
let lightboxReturnFocus=null;
function openPostcardLightbox(postcard,trigger){
 if(!postcard)return;lightboxReturnFocus=trigger;
 clearToast();
 hideExplorationFeedback();
 const series=classifyPostcardSeries(poiVisuals,postcard);
 const lightbox=$('postcard-lightbox');
 lightbox.dataset.postcardSeries=series;
 const badge=$('postcard-lightbox-series');
 if(badge){badge.textContent=postcardSeriesLabel(series);badge.dataset.postcardSeries=series;badge.hidden=false;}
 $('postcard-lightbox-image').src='/'+postcard.path;
 $('postcard-lightbox-image').alt=message`${postcard.name}艺术明信片`;
 $('postcard-lightbox-title').textContent=t(postcard.name);
 lightbox.hidden=false;syncModalOverlay();input?.clear();focusModal(lightbox);
}
function closePostcardLightbox(){
 $('postcard-lightbox').hidden=true;
 syncModalOverlay();
 if(session.panel)focusModal($(session.panel),lightboxReturnFocus);
 else restoreModalFocus(lightboxReturnFocus,$('world'));
 lightboxReturnFocus=null;input?.clear();
}
function appendPoiVisuals(container,poi){
 const postcard=resolvePoiPostcard(poiVisuals,poi.id),stamp=resolvePoiStamp(poiVisuals,poi.id);if(!postcard&&!stamp)return;
 const section=document.createElement('div');section.className='poi-visuals';
 if(postcard){
  const series=classifyPostcardSeries(poiVisuals,postcard);
  const button=document.createElement('button');button.className='poi-postcard postcard-frame';button.type='button';button.dataset.postcardSeries=series;button.setAttribute('aria-label',message`查看${postcard.name}明信片大图`);
  const media=document.createElement('span');media.className='postcard-media';
  const image=document.createElement('img');image.src='/'+postcard.path;image.alt=message`${postcard.name}艺术明信片`;image.loading='lazy';image.decoding='async';image.width=postcard.width||640;image.height=postcard.height||426;
  const badge=document.createElement('span');badge.className='postcard-series-badge';badge.dataset.postcardSeries=series;badge.textContent=postcardSeriesLabel(series);
  media.append(image,badge);
  const caption=document.createElement('span');caption.className='poi-postcard-caption';caption.textContent=t('星城明信片 · 点击查看大图');button.append(media,caption);button.onclick=()=>openPostcardLightbox(postcard,button);section.append(button);
 }
 if(stamp){
  const journeySnapshot=journey?.snapshot?.();
  const visitedIds=new Set([...visited,...Object.keys(journeySnapshot?.discoveries??{})]);
  const photoStamps=journeySnapshot?.photoStamps??[];
  const stampVisited=isPoiStampUnlocked(poiVisuals,poi,{visitedIds,photoStamps});
  const silhouette=!stampVisited?resolvePoiSilhouette(poiVisuals,poi.id):null;
  const badge=document.createElement('div');badge.className=`poi-stamp-badge ${stampVisited?'visited':'unvisited'}`;
  const paper=document.createElement('span');paper.className='stamp-paper';
  const image=document.createElement('img');
  if(silhouette){
   image.className='is-silhouette';
   image.src='/'+silhouette.path;
   image.addEventListener('error',()=>{image.classList.remove('is-silhouette');image.src='/'+stamp.path;},{once:true});
  }else{
   image.src='/'+stamp.path;
  }
  image.alt=message`${stamp.name}朱印徽章`;image.loading='lazy';image.decoding='async';image.width=silhouette?.width||stamp.width||128;image.height=silhouette?.height||stamp.height||128;paper.append(image);
  const label=document.createElement('span');label.textContent=stampVisited?t('已盖章'):t('待盖章');badge.append(paper,label);section.append(badge);
 }
 container.prepend(section);
}
const mapCount=list=>message`当前地图显示 ${list.length} 处 · ${list.filter(hasMapPosition).length} 处可在地图查看`;
function renderPoiList(){const list=filteredPois();$('poi-count').textContent=mapCount(list);$('poi-list').replaceChildren();for(const p of list){const row=document.createElement('button');row.className='poi-row'+(selectedPoi?.id===p.id?' selected':'');row.innerHTML=`<span class="poi-symbol">${p.category==='自然景观'?'♧':p.category==='博物馆'?'▥':'◇'}</span><span><strong>${escapeHtml(t(p.name))}</strong><small>${escapeHtml(districtLabel(p))} · ${escapeHtml(t(p.grade||p.category||'城市游览'))}</small></span><span class="loc-state">${hasMapPosition(p)?'↗':placeComponents(p,pois).length?t('查看分区'):t('仅资料')}</span>`;row.onclick=()=>selectPoi(p);$('poi-list').append(row);}}
function selectPoi(p){
 const changed=selectedPoi?.id!==p.id;
 if(changed){
  quickTravelRequest?.abort();quickTravelRequest=null;
  if(planningPoi&&visible('map-panel'))cancelRoute({renderSelection:false});
 }
 selectedMetro=null;selectedPoi=p;renderPoiList();$('poi-detail').hidden=false;
 const located=hasMapPosition(p);
 const d=$('poi-detail'),components=placeComponents(p,pois),tour=world.getScenicRoutes().find(a=>a.poiId===p.id||a.objectId===p.objectId);
 d.innerHTML=html`<h3>${escapeHtml(t(p.name))}</h3><p>${escapeHtml(districtLabel(p))} · ${escapeHtml(t(p.grade||p.category||'城市游览'))}<br>${located?t('可规划前往该地点附近的步行路线。'):components.length?t('选择下方地点分别查看和规划游览。'):t('此地点目前仅提供游览资料。')}</p><div class="poi-actions"></div><div class="scenic-stops"></div><div class="poi-components"></div><p>资料来源 <a href="${escapeHtml(sourceUrl(p))}" target="_blank" rel="noreferrer">查看原始来源</a></p>`;
 appendPoiVisuals(d,p);
 if(located){
  const actions=d.querySelector('.poi-actions'),planningHere=planningPoi?.id===p.id&&!planningPoi.itineraryStopKey;
  actions.innerHTML=html`<button type="button" class="primary detail-action poi-route-button">规划步行路线 ↗</button>`;
  const routeButton=actions.firstElementChild;
  if(planningHere)routeButton.textContent=t('取消规划');
  routeButton.onclick=planningHere?()=>cancelRoute():()=>planRoute(p);
  const quickTarget=quickTravelTarget(p);
  if(quickTarget){
   actions.insertAdjacentHTML('beforeend',html`<button type="button" class="detail-action quick-travel-btn" data-action="quick-travel">快速前往</button>`);
   const quickButton=actions.querySelector('.quick-travel-btn');
   if(quickTravelRequest)quickButton.textContent=t('取消快速前往');
   quickButton.onclick=()=>quickTravelRequest?cancelQuickTravel():void quickTravel(p,quickTarget);
  }
 }
 const narrativeEn=poiNarrativesEn?.byId?.[p.id];
 const narrative=(getLocale()==='zh-CN'||!narrativeEn)?poiNarratives?.byId?.[p.id]:null;
 if(narrative){
  const section=document.createElement('div');section.className='poi-narrative';
  const appendText=(tag,className,text)=>{if(!text)return;const element=document.createElement(tag);element.className=className;element.textContent=text;section.append(element);};
  appendText('p','poi-narrative-tagline',narrative.tagline);
  appendText('p','poi-narrative-intro',narrative.culturalIntro);
  const photo=narrative.photoGuide;
  if(photo){
   const details=document.createElement('details');details.className='poi-photo-guide';
   const summary=document.createElement('summary'),timeLabel={day:t('晴日'),sunset:t('黄昏'),night:t('夜色')}[photo.suggestedTime]||t('晴日');summary.textContent=message`摄影看点 · 建议${timeLabel}`;details.append(summary);
   for(const text of [message`视觉焦点：${photo.visualFocus??''}`,message`构图建议：${photo.framing??''}`,message`光线理由：${photo.timeReason??''}`]){const paragraph=document.createElement('p');paragraph.textContent=text;details.append(paragraph);}
   section.append(details);
  }
  appendText('p','poi-narrative-note',t('文化导览与取景建议仅作表达性参考'));
  d.insertBefore(section,d.querySelector('.scenic-stops'));
 }
 if(narrativeEn){
  const detailsEn=document.createElement('details');detailsEn.className='poi-narrative-en';detailsEn.lang='en';detailsEn.open=getLocale()==='en';
  const sumEn=document.createElement('summary');sumEn.textContent=`English Field Guide · ${narrativeEn.englishName||p.name}`;
  detailsEn.append(sumEn);
  for(const [cls,txt] of [['poi-narrative-tagline',narrativeEn.tagline],['poi-narrative-intro',narrativeEn.culturalIntro],['poi-narrative-detail',narrativeEn.detail],['poi-narrative-stamp',narrativeEn.stamp?`Stamp: ${narrativeEn.stamp} — ${narrativeEn.stampNote||''}`:'']]){
   if(!txt)continue;const el=document.createElement('p');el.className=cls;el.textContent=txt;detailsEn.append(el);
  }
  if(narrativeEn.photoGuide){
   const pg=document.createElement('p');pg.className='poi-photo-guide-en';
   pg.textContent=`Photo tip (${narrativeEn.photoGuide.suggestedTime||'day'}): ${narrativeEn.photoGuide.visualFocus||''} ${narrativeEn.photoGuide.framing||''}`.trim();
   detailsEn.append(pg);
  }
  d.insertBefore(detailsEn,d.querySelector('.scenic-stops'));
 }
 const chronicle=getLocale()==='zh-CN'?resolvePoiChronicle(poiChronicles,p.id,currentTime):null;
 if(chronicle){
  const section=document.createElement('div');section.className='poi-chronicle';
  const tag=document.createElement('p');tag.className='poi-chronicle-tag';tag.textContent=message`${chronicle.timeLabel}风物 · 随昼夜切换`;
  const vignette=document.createElement('p');vignette.className='poi-chronicle-vignette';vignette.textContent=chronicle.vignette;
  const details=document.createElement('details');details.className='poi-deep-essay';
  const summary=document.createElement('summary');summary.textContent=t('风物深读');
  const essay=document.createElement('p');essay.textContent=chronicle.deepEssay;
  details.append(summary,essay);
  section.append(tag,vignette,details);
  d.insertBefore(section,d.querySelector('.scenic-stops'));
 }
 appendPoiAudioGuide(d,p.id);
 if(tour&&located){
  const list=d.querySelector('.scenic-stops');
  const routeBanner=resolveRouteBanner(pack6Art,tour.id);
  if(routeBanner){
   const bannerImg=document.createElement('img');bannerImg.className='poi-scenic-banner';
   bannerImg.src='/'+routeBanner.path;bannerImg.alt=message`${tour.name}景区游线横幅`;bannerImg.loading='lazy';bannerImg.decoding='async';
   bannerImg.width=routeBanner.width||768;bannerImg.height=routeBanner.height||512;
   list.append(bannerImg);
  }
  const intro=document.createElement('p');intro.textContent=message`主游线约 ${(tour.metres/1000).toFixed(2)} 公里 · 沿开放步道串联游览`;list.append(intro);
  for(const [i,stop] of tour.stops.entries()){
   const stopGuideEn=resolveScenicStopGuideEn(audioGuidesEn,tour.id,stop.id);
   const stopGuide=getLocale()==='en'&&stopGuideEn?null:resolveScenicStopGuide(audioGuidesV2,tour.id,stop.id);
   const button=document.createElement('button');button.className=(stopGuide||stopGuideEn)?'poi-row scenic-stop-nav':'poi-row';button.textContent=`${i+1}. ${t(stop.name)} ↗`;
   button.onclick=()=>planRoute({id:tour.poiId,name:stop.name,world:stop.world,objectId:tour.objectId,scenicAreaId:tour.id,destinationAnchorId:tour.id+':'+stop.id+':arrival'},{track:false});
   if(stopGuide){
    const row=document.createElement('div');row.className='scenic-stop-item';
    const audioBtn=document.createElement('button');audioBtn.type='button';audioBtn.className='secondary scenic-stop-audio';
    audioBtn.dataset.stopGuideId=stopGuide.id;
    const current=audio.guideState(),active=current.id===stopGuide.id&&['loading','playing'].includes(current.status);
    audioBtn.textContent=active?t('停止导览'):t('收听子站导览');
    audioBtn.title=message`${t(stop.name)}语音导览（约 ${guideDuration(stopGuide)} 秒）`;
    audioBtn.onclick=()=>toggleAudioGuide(stopGuide);
    const details=document.createElement('details');details.className='guide-transcript';
    if(current.status==='unsupported'&&current.id===stopGuide.id)details.open=true;
    const summary=document.createElement('summary');summary.textContent=t('查看导览词');
    const transcript=document.createElement('p');transcript.textContent=stopGuide.transcript;
    details.append(summary,transcript);
    row.append(button,audioBtn);
    if(stopGuideEn){
     const enBtn=document.createElement('button');enBtn.type='button';enBtn.className='secondary scenic-stop-audio scenic-stop-audio-en';
     enBtn.dataset.stopGuideEnId=stopGuideEn.id;
     const enActive=current.id===stopGuideEn.id&&['loading','playing'].includes(current.status);
     enBtn.textContent=getLocale()==='en'?(enActive?t('停止导览'):t('收听子站导览')):enActive?t('停止 EN'):'EN';
     enBtn.title=`${t(stop.name)} English Audio Guide (~${guideDuration(stopGuideEn)}s)`;
     enBtn.setAttribute('aria-label',message`${t(stop.name)} 英文语音导览`);
     const enDetails=document.createElement('details');enDetails.className='guide-transcript guide-transcript-en';
     if(current.status==='unsupported'&&current.id===stopGuideEn.id)enDetails.open=true;
     const enSummary=document.createElement('summary');enSummary.textContent='EN Transcript';
     const enTranscript=document.createElement('p');enTranscript.lang='en';enTranscript.textContent=stopGuideEn.transcript;
     enDetails.append(enSummary,enTranscript);
     enBtn.onclick=()=>{enDetails.open=true;void toggleAudioGuide(stopGuideEn);};
     row.append(enBtn,details,enDetails);
    }else row.append(details);
    list.append(row);
   }else if(stopGuideEn){
    const row=document.createElement('div');row.className='scenic-stop-item';
    const current=audio.guideState(),enActive=current.id===stopGuideEn.id&&['loading','playing'].includes(current.status);
    const enBtn=document.createElement('button');enBtn.type='button';enBtn.className='secondary scenic-stop-audio scenic-stop-audio-en';
    enBtn.dataset.stopGuideEnId=stopGuideEn.id;
    enBtn.textContent=getLocale()==='en'?(enActive?t('停止导览'):t('收听子站导览')):enActive?t('停止 EN'):'EN';
    enBtn.title=`${t(stop.name)} English Audio Guide (~${guideDuration(stopGuideEn)}s)`;
    enBtn.setAttribute('aria-label',message`${t(stop.name)} 英文语音导览`);
    const enDetails=document.createElement('details');enDetails.className='guide-transcript guide-transcript-en';
    if(current.status==='unsupported'&&current.id===stopGuideEn.id)enDetails.open=true;
    const enSummary=document.createElement('summary');enSummary.textContent='EN Transcript';
    const enTranscript=document.createElement('p');enTranscript.lang='en';enTranscript.textContent=stopGuideEn.transcript;
    enDetails.append(enSummary,enTranscript);
    enBtn.onclick=()=>{enDetails.open=true;void toggleAudioGuide(stopGuideEn);};
    row.append(button,enBtn,enDetails);
    list.append(row);
   }else list.append(button);
  }
  if(changed){const points=tour.legs.flatMap(l=>l.points),xs=points.map(p=>p[0]),zs=points.map(p=>p[2]),r=$('city-map').getBoundingClientRect();mapView.cx=(Math.min(...xs)+Math.max(...xs))/2;mapView.cz=(Math.min(...zs)+Math.max(...zs))/2;mapView.scale=Math.min(r.width/(Math.max(...xs)-Math.min(...xs)+180),r.height/(Math.max(...zs)-Math.min(...zs)+180))*.85;}
 }
 for(const child of components){const button=document.createElement('button');button.className='poi-row';button.textContent=`${t(child.name)} · ${districtLabel(child)} ${hasMapPosition(child)?'↗':t('· 仅资料')}`;button.onclick=()=>selectPoi(child);d.querySelector('.poi-components').append(button);}
 drawMap();
}
function selectMetroExit(marker){
 if(planningPoi)cancelRoute({renderSelection:false});
 quickTravelRequest?.abort();quickTravelRequest=null;
 selectedPoi=null;selectedMetro=marker;renderPoiList();
 const d=$('poi-detail'),{exit,underground}=marker;
 d.hidden=false;
 if(underground){
  const title=exit?message`${exit.id} 出口 · 通往${t(exit.destination)}`:t('五一广场站公共连接');
  d.innerHTML=html`<h3>${escapeHtml(title)}</h3><p>五一广场地下 6C–6D 公共连接（估算重建，乘车区域与站台未建）。6C 通往下沉庭院，6D 通往商业 G2。</p>`;
 }else{
  d.innerHTML=html`<h3>${escapeHtml(message`${exit.stationName} ${exit.id} 号口`)}</h3><p>${exit.wgs84?t('地图来源点，未经实测'):t('位置约略 · 根据现场照片与周边街景估算。')}</p><p>资料来源 <a href="${escapeHtml(exit.source)}" target="_blank" rel="noreferrer">查看原始来源</a></p>`;
 }
 drawMap();
}
function selectMapStop({stop,itinerary}){
 quickTravelRequest?.abort();quickTravelRequest=null;
 if(planningPoi)cancelRoute({renderSelection:false});
 selectedMetro=null;
 const d=$('poi-detail');
 d.hidden=false;
 d.innerHTML=html`<h3>${escapeHtml(t(stop.name))}</h3><button type="button" class="primary detail-action">前往本站</button>`;
 d.querySelector('button').onclick=()=>itinerary?goToItineraryStop():void planRoute(stop,{track:false,walk:true});
}
function sourceUrl(p){const source=Array.isArray(sources)?sources.find(s=>s.id===p.sourceIds?.[0]):sources[p.sourceIds?.[0]];return p.sceneSource?.url||source?.url||source?.sourceUrl||'https://whhlyt.hunan.gov.cn/whhlyt/cyfz/ggxxcx/lyajjqcx/index.html';}
function showRoadApproach(state){
  if(!pendingRoute)return;const direction=bearingTo(state,pendingRoute.roadStart);
  $('route-distance').textContent=direction.distance<4?t('已接近标记道路，可以重新规划路线。'):message`道路方向：${direction.label} · ${Math.round(direction.distance)}米。沿可通行步道走近后重新规划。`;
}
function updatePassport(){
  if(!journey||!passportLedger||!visible('journey-panel'))return;
  const data=journey.snapshot(),ledger=passportLedger(data),milestones=journey.milestones(ledger);
  const signature=JSON.stringify([ledger,data.explorationV1,milestones,data.photoCollection,data.quests,data.npcMemory,data.unlocks]);
  if(signature===passportSignature)return;
  passportSignature=signature;
  const {passport,value}=document.activeElement?.dataset??{};
  renderPassport({ledger,progress:data.explorationV1,milestones,photoCollection:data.photoCollection,storyData:data});
  if(passport){
    const controls=[...$('journey-panel').querySelectorAll('[data-passport]:enabled')];
    (controls.find(b=>b.dataset.passport===passport&&b.dataset.value===value)||
      controls.find(b=>b.dataset.passport==='go'||b.dataset.passport==='next')||$('journey-panel').querySelector('[data-close]')).focus();
  }
}

function passportAction(e){
  const button=e.target.closest('[data-passport]');
  if(!button||session.panel!=='journey-panel')return;
  const {passport,value}=button.dataset,trip=journey.exploration;
  if(passport==='district')return openMap(value);
  if(passport==='finale'){
    const completed=trip.snapshot().completed[value];
    if(completed){
      closePanels();
      showCompletion({kind:'itinerary',id:value,at:completed.at});
      $('save-route-postcard').focus();
    }
    return;
  }
  if(['pause','next','end'].includes(passport)){
    if(hasItineraryRoute())cancelRoute();
    trip[passport]();
  }else if(passport==='start')trip.start(value);
  else if(passport==='retry')trip.retrySkipped();
  else if(passport==='up'||passport==='down')trip.moveRemaining(value,passport==='up'?-1:1);
  else if(passport==='go')return goToItineraryStop();
  updatePassport();saveProgress();
}

function goToItineraryStop(){
  const stop=journey.exploration.go();
  updatePassport();
  if(stop)void planRoute({...stop.destination,itineraryStopKey:stop.key},{track:false,walk:true});
}

function hasItineraryRoute(){
  return Boolean(planningPoi?.itineraryStopKey||route?.itineraryStopKey||pendingRoute?.poi.itineraryStopKey);
}
function cancelRoute({renderSelection=true}={}){
  const hadItinerary=hasItineraryRoute();
  routePlanRequest++;planningPoi=null;route=null;pendingRoute=null;auto=false;
  world.setAutoWalk(false);world.setRoute(null);$('route-card').hidden=true;$('auto-walk').disabled=false;
  if(hadItinerary){journey.exploration.pause();updatePassport();}
  hud.update(world.getState());
  if(renderSelection&&selectedPoi&&visible('map-panel'))selectPoi(selectedPoi);saveProgress();
}
function quickTravelTarget(p){
  if(!hasMapPosition(p)||!pois.some(poi=>poi.id===p.id))return null;
  if(p.id==='cs-prd-04272c9c79'){
    const curated=CITY_ITINERARIES.flatMap(trip=>trip.stops).find(stop=>stop.poiId===p.id);
    if(curated?.destination)return curated.destination;
  }
  const destination=world.getPlaceDestination(p);
  if(canQuickTravel(p,destination))return p;
  if(destination?.role==='observation'&&destination.qualification==='source-walking-node-awaiting-loaded-support'){
    return {...p,destinationAnchorId:destination.id};
  }
  const stop=CITY_ITINERARIES.flatMap(trip=>trip.stops).find(stop=>stop.poiId===p.id&&stop.observationId);
  return stop?stop.destination:null;
}
function cancelQuickTravel(){
  quickTravelRequest?.abort();quickTravelRequest=null;
  if(selectedPoi&&visible('map-panel'))selectPoi(selectedPoi);
  toast(t('已取消快速前往。'));
}
async function quickTravel(p,target){
  cancelRoute({renderSelection:false});
  const request=new AbortController(),revision=panelRevision,version=routePlanRequest;
  quickTravelRequest=request;
  const isCurrent=()=>quickTravelRequest===request&&panelRevision===revision&&routePlanRequest===version&&
    session.panel==='map-panel'&&selectedPoi?.id===p.id&&!document.hidden;
  selectPoi(p);
  toast(t('正在准备目的地…'));
  const result=await world.quickTravelTo(target,{isCurrent,signal:request.signal});
  if(!isCurrent()){
    if(quickTravelRequest===request){quickTravelRequest=null;if(visible('map-panel'))selectPoi(p);}
    return;
  }
  quickTravelRequest=null;
  if(!result.ok){
    selectPoi(p);
    const reason={
      'unsafe-landing':'入口暂时无法安全抵达，请稍后再试。',
      'unverified-anchor':'此处暂时没有可用的公共入口或观景点。',
      'navigation-cancelled':'已取消快速前往。',
    }[result.reason]??'目的地暂时无法加载，请稍后再试。';
    toast(t(reason));
    return;
  }
  visitSince.clear();
  journey.track(experience.registerPlace(p).id);
  closePanels();syncUndergroundMapFocus();
  const state=world.getState();
  hud.update(state);syncBikeControls(state.mobility);saveProgress();
  toast(message`已抵达 ${t(p.name)}。`);
}
function startRouteWalk(){
  if(!route||!explorationVisible())return;
  if(world.getTravelState().mobility.mode!=='walk'){
    const current=route;
    world.requestBikeDismount(()=>{
      if(route===current&&explorationVisible())void planRoute(current.requestPoi,{track:!current.itineraryStopKey,walk:true});
    });
    return;
  }
  world.setAutoWalk(true);auto=world.getTravelState().autoWalk;
  syncRouteLocale();
}
async function planRoute(p,{track=true,closePanel=true,walk=false}={}){
  if(!hasMapPosition(p))return null;
  quickTravelRequest?.abort();quickTravelRequest=null;toast(t('正在沿真实道路规划路线…'));
  const hadItinerary=hasItineraryRoute();
  const request=++routePlanRequest,isCurrent=()=>request===routePlanRequest;
  planningPoi=p;route=null;pendingRoute=null;auto=false;world.setRoute(null);world.setAutoWalk(false);
  if(!p.itineraryStopKey&&hadItinerary){journey.exploration.pause();updatePassport();}
  if(hadItinerary)hud.update(world.getState());
  $('route-phase').textContent=t('规划中');$('route-name').textContent=t(p.name);$('route-distance').textContent=t('正在核对附近道路与通道…');
  $('auto-walk').disabled=true;$('route-card').hidden=false;
  if(selectedPoi&&visible('map-panel'))selectPoi(selectedPoi);
  saveProgress();
  const originPanel=session.panel,originRevision=panelRevision;
  const closeOriginPanel=()=>{if(closePanel&&isCurrent()&&panelRevision===originRevision&&session.panel===originPanel)closePanels();};
  try{
    const result=await planCurrentRoute({prepare:ensureGraph,plan:current=>world.planPlaceRoute(graph,p,{isCurrent:current}),isCurrent});
    if(!isCurrent()||!result)return null;
    planningPoi=null;
    if(!result.reachable){
      if(result.reason==='off-road-start'&&result.startRoadPosition){
        route=null;auto=false;world.setRoute(null);world.setAutoWalk(false);
        pendingRoute={poi:p,roadStart:result.startRoadPosition,walk};
        $('route-phase').textContent=t('先到道路');$('route-name').textContent=t(p.name);showRoadApproach(world.getState());
        $('auto-walk').textContent=t('重新规划路线');$('route-card').hidden=false;
        if(track)journey.track(experience.registerPlace(p).id);closeOriginPanel();hud.update(world.getState());saveProgress();
        toast(t('目的地已保留。先沿步道走到道路附近，再继续规划。'));return result;
      }
      if(p.itineraryStopKey){journey.exploration.pause();updatePassport();}
       const reasons={'scenic-anchor-unavailable':t('本站公开观景锚点尚不可用，请稍后重试。'),'unreachable-start-layer':t('当前位置与附近路线之间的入口或楼层尚未接通，请沿现有通道走近后重试。'),'disconnected-road-network':t('现有道路与空间连接中这段路线未连通。'),'no-nearby-road-node':t('附近缺少可核实道路节点，请靠近道路后再试。'),'start-too-far-from-road':t('请先走到附近道路。'),'target-too-far-from-road':t('景点入口与道路尚未完成核对。')};
      toast(reasons[result.reason]||t('暂时无法规划步行路线，请选择附近地点重试。'));return result;
    }
    pendingRoute=null;route={...result,poiId:p.id,name:p.name,requestPoi:p,...(p.itineraryStopKey?{itineraryStopKey:p.itineraryStopKey}:{})};auto=false;world.setRoute(route);
    $('route-phase').textContent=t('步行前往');$('route-name').textContent=t(p.name);
    syncRouteLocale();
    $('route-card').hidden=false;$('auto-walk').textContent=t('沿路线前行');
    if(track)journey.track(experience.registerPlace(p).id);
    const samePanel=panelRevision===originRevision&&session.panel===originPanel;
    closeOriginPanel();
    if(walk&&samePanel&&explorationVisible())startRouteWalk();
    hud.update(world.getState());saveProgress();toast(t('步行路线已规划。'));return result;
  }catch(e){if(isCurrent()){if(p.itineraryStopKey){journey.exploration.pause();updatePassport();}const reasons={'navigation-environment-changed':t('附近地图已更新，请重新规划路线。'),'navigation-destination-unavailable':t('目的地地图未能加载，请稍后重试。'),'navigation-chunk-budget':t('这处入口暂时无法准备完整地图，请改选附近地点。')};toast(reasons[e.message]??t('暂时无法规划步行路线，请选择附近地点重试。'));}return null;}
  finally{
    if(isCurrent()){
      planningPoi=null;$('auto-walk').disabled=false;
      if(selectedPoi&&visible('map-panel'))selectPoi(selectedPoi);
      if(!route&&!pendingRoute){$('route-card').hidden=true;saveProgress();}
    }
  }
}
function startWuyiReturnToSurfaceRoute(surfaceRoute){
  if(!surfaceRoute?.reachable||!surfaceRoute.points?.length)return false;
  const hadItinerary=hasItineraryRoute();
  quickTravelRequest?.abort();quickTravelRequest=null;
  routePlanRequest++;
  planningPoi=null;
  pendingRoute=null;
  auto=false;
  world.setAutoWalk(false);
  if(hadItinerary){journey.exploration.pause();updatePassport();}
  const requestPoi={id:`surface-return:${surfaceRoute.stairId??'wuyi'}`,name:'五一广场地面出口',world:surfaceRoute.target};
  route={
    ...surfaceRoute,
    poiId:null,
    name:requestPoi.name,
    requestPoi,
    targetKind:'surface-return',
    destination:{world:surfaceRoute.target,role:'surface-return'},
  };
  world.setRoute(route);
  syncRouteLocale();
  $('route-card').hidden=false;
  $('auto-walk').disabled=false;
  closePanels();
  hud.update(world.getState());
  saveProgress();
  toast(t('已规划返回地面路线，请沿通道与楼梯步行返回地面。'));
  return true;
}
function syncRouteLocale(){
  const target=planningPoi??pendingRoute?.poi??route?.requestPoi;
  if(!target)return;
  $('route-name').textContent=t(target.name);
  $('route-phase').textContent=planningPoi?t('规划中'):pendingRoute?t('先到道路'):route?.targetKind==='surface-return'?t('返回地面'):t('步行前往');
  $('auto-walk').textContent=pendingRoute?t('重新规划路线'):auto?t('暂停前行'):t('沿路线前行');
  if(planningPoi)$('route-distance').textContent=t('正在核对附近道路与通道…');
  else if(pendingRoute)showRoadApproach(world.getState());
  else {
    const travel=world.getTravelState();
    const destination=route.targetKind==='surface-return'?t('沿现有通道与楼梯返回地面。'):
      route.targetKind==='scenic-observation'?t('终点位于本站打卡点。'):
      route.destination?.role==='entrance'?t('终点位于已建公共入口前。'):
      route.targetSnapDistance>4?message`终点距来源地图点约 ${Math.round(route.targetSnapDistance)} 米，请寻找实际入口。`:
      t('终点位于来源位置附近道路。');
    const reflection=itineraryChapter(route.itineraryStopKey?.split(':')[0],route.itineraryStopKey).reflection;
    const detail=[routeProgressText(travel),destination,...(reflection?[reflection]:[])].join('\n');
    if($('route-distance').textContent!==detail)$('route-distance').textContent=detail;
  }
}
function syncLocale() {
  syncStaticLocale();
  if(journey)syncFirstPhotoHint();
  for(const id of ['language-setting','welcome-language'])$(id).value=getLocale();
  if(!world||!audio||!hud)return;
  syncPhotographyOptions();
  for(const option of $('district-filter').options)if(option.value)option.textContent=t(playerDistrict(option.value));
  walkRadioLang=getLocale()==='en'?'en':'zh';
  renderWelcomeCover();renderScenicRoutesSection();renderWalkRadioSection();
  syncAudioSettings();syncClockControls();syncRouteLocale();syncGuidePlayer();
  const state=world.getState();
  hud.resetLocale();hud.update(state);syncBikeControls(state.mobility);
  passportSignature='';updatePassport();refreshCompletionCard();
  if(visible('map-panel')){if(selectedMetro)selectMetroExit(selectedMetro);else if(selectedPoi)selectPoi(selectedPoi);else renderPoiList();drawMap();}
  $('data-status').textContent=mapCount(productionPlaces(pois));
}
function chooseLocale(value) {
  if(value===getLocale())return;
  setLocale(value);
  audio?.stopGuide();audio?.stopRadio();
  clearToast();
  syncLocale();
  try {
    localStorage.setItem(LOCALE_KEY,getLocale());
    if(session.started)saveProgress();
    else {
      const saved=readProgress();
      if(saved&&typeof saved==='object'&&!Array.isArray(saved)){
        localStorage.setItem(PROGRESS_KEY,JSON.stringify({...saved,locale:getLocale()}));
      }
    }
  } catch {
    toast(t('保存语言设置失败，请检查浏览器存储空间。'));
  }
}
function resetMap(){const b=mapData?.bounds??manifest.bounds;mapView.cx=(b.minX+b.maxX)/2;mapView.cz=(b.minZ+b.maxZ)/2;const rect=$('city-map').getBoundingClientRect();mapView.scale=Math.min((rect.width||800)/(b.maxX-b.minX),(rect.height||500)/(b.maxZ-b.minZ))*.85;drawMap();}
function syncUndergroundMapFocus(underground=typeof world?.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null){
 const restored=undergroundMapFocus.sync(underground,mapView);
 if(restored&&visible('map-panel'))drawMap();
 return Boolean(restored);
}
function focusUndergroundMap(underground=typeof world?.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null){
 const rect=$('city-map').getBoundingClientRect();
 const view=computeUndergroundMapView(underground,rect.width||800,rect.height||500);
 if(!view)return false;
 const surfaceSnapshot={cx:mapView.cx,cz:mapView.cz,scale:mapView.scale};
 mapView.cx=view.cx;mapView.cz=view.cz;mapView.scale=view.scale;
 undergroundMapFocus.markFocused(surfaceSnapshot);
 return true;
}
let mapBase, mapBaseSignature='';
function stopMapDrawing(){
 if(mapFrame)cancelAnimationFrame(mapFrame);
 mapFrame=0;mapView.drag=false;
}
function drawMap(){
 if(!mapFrame&&!appSuspended&&!document.hidden&&visible('map-panel'))mapFrame=requestAnimationFrame(()=>{
   mapFrame=0;paintMap();
 });
}
function paintMap(){
 if(!mapData||!visible('map-panel')||document.hidden||appSuspended)return;
 const canvas=$('city-map'),rect=canvas.getBoundingClientRect(),dpr=Math.min(devicePixelRatio,2),w=rect.width,h=rect.height;
 if(!w||!h)return;
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
 const xy=mapProjection(mapView.cx,mapView.cz,mapView.scale,w,h);
 const path=(ctx,points)=>{if(!points?.length)return;ctx.beginPath();points.forEach((p,i)=>{const q=xy(Array.isArray(p)?p[0]:p.x,Array.isArray(p)?p[1]:p.z);i?ctx.lineTo(...q):ctx.moveTo(...q);});};
 const elevatedAreas=world.getPublicElevatedAreaMap(),signature=[w,h,dpr,mapView.cx,mapView.cz,mapView.scale,...elevatedAreas.map(a=>a.sourceKey).sort()].join('/');
 if(!mapBase||signature!==mapBaseSignature){
  mapBaseSignature=signature;mapBase=document.createElement('canvas');mapBase.width=canvas.width;mapBase.height=canvas.height;
  const c=mapBase.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.fillStyle='#e7ecdb';c.fillRect(0,0,w,h);
  c.lineWidth=1;c.strokeStyle='#cbd5be';
  for(const ring of mapData.boundary||[]){path(c,ring);c.closePath();c.fillStyle='#f1f2e5';c.fill();c.stroke();}
  c.fillStyle='#acc9c5';
  for(const water of mapData.water||[]){path(c,water.polygon);c.closePath();for(const ring of water.holes||[]){ring.forEach((p,i)=>{const q=xy(p[0],p[1]);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}c.fill('evenodd');}
  for(const ground of COMPOUND_DRY_GROUND){path(c,ground.polygon);c.closePath();for(const ring of ground.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}c.fillStyle='#c6d5b2';c.fill('evenodd');}
  if(mapView.scale>=.007)for(const areas of Object.values(publicAreaCatalog?.chunks??{}))for(const area of areas){path(c,area.polygon);c.closePath();for(const ring of area.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}c.fillStyle='#d9d8c4';c.fill('evenodd');}
  if(mapView.scale>=.007)for(const area of elevatedAreas){path(c,area.polygon);c.closePath();for(const ring of area.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}c.fillStyle='#d9d8c4';c.fill('evenodd');}
  const publicAreaIds=new Set([...(publicAreaCatalog?.areaIds??[]),...elevatedAreas.map(a=>String(a.id))]);
  for(const road of mapData.roads||[]){
   if(publicAreaIds.has(String(road.id)))continue;
   if(mapView.scale<.007&&!['motorway','trunk','primary','secondary'].includes(road.kind))continue;
   if(mapView.scale<.025&&!['motorway','trunk','primary','secondary','tertiary','unclassified'].includes(road.kind))continue;
   c.strokeStyle=['primary','secondary','trunk'].includes(road.kind)?'#c2bca3':'#d2d5c2';c.lineWidth=['primary','secondary'].includes(road.kind)?1.2:.6;path(c,road.points);c.stroke();
  }
 }
 const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.drawImage(mapBase,0,0,w,h);
 const scenic=world.getScenicRoutes().find(a=>a.poiId===selectedPoi?.id||a.objectId===selectedPoi?.objectId);
 const state=world.getMapPose(),[px,py]=xy(state.x,state.z);
 const protectedRects=[{x:px-10,y:py-11,width:67,height:22},{x:w-95,y:h-34,width:84,height:24}];

 let legendBottom=0;
 for(const id of ['map-metro-legend','map-zoom-controls','map-navigation-legend']){
  const box=$(id).getBoundingClientRect();
  const local={x:box.left-rect.left,y:box.top-rect.top,width:box.width,height:box.height};
  protectedRects.push(local);
  if(id==='map-navigation-legend'&&box.height>0)legendBottom=Math.max(legendBottom,local.y+local.height);
 }
 const routeSegments=visibleMapSegments(route?.reachable?route.points??[]:[],xy,w,h);
 const trailSegments=visibleMapSegments(trail.points(),xy,w,h);
 const underground=typeof world.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null;
 const undergroundActive=Boolean(underground?.level&&underground.passages?.length);
 if(!undergroundActive&&selectedMetro?.underground){selectedMetro=null;$('poi-detail').hidden=true;}
 const undergroundBadgeY=Math.max(48,Math.ceil(legendBottom+8));
 const undergroundBadgeRect=undergroundActive?measureUndergroundMapBadge(c,underground,{x:12,y:undergroundBadgeY,width:w,font:canvasFont(11,700)}):null;
 if(undergroundBadgeRect)protectedRects.push(undergroundBadgeRect);
 if(undergroundActive)drawUndergroundMapLayer(c,underground,{project:xy,width:w,height:h,font:canvasFont(10,700),exits:false});
 drawMapNavigation(c,routeSegments,trailSegments);
 mapMarkers=undergroundBadgeRect?[{rect:undergroundBadgeRect,underground:true}]:[];
 if(scenic)for(const leg of scenic.legs){
  path(c,leg.points.map(p=>[p[0],p[2]]));c.setLineDash([5,4]);c.lineWidth=2;c.strokeStyle='#4d7862';c.stroke();c.setLineDash([]);
 }
 const itineraryStop=journey.exploration.current();
 const stops=(scenic?.stops??[]).map((stop,i)=>({
  id:String(i+1),point:stop.world,stop:{id:scenic.poiId,name:stop.name,world:stop.world,objectId:scenic.objectId,
   scenicAreaId:scenic.id,destinationAnchorId:scenic.id+':'+stop.id+':arrival'},
 }));
 if(itineraryStop){
  const existing=stops.findIndex(item=>item.stop.destinationAnchorId===itineraryStop.key);
  if(existing>=0)stops.splice(existing,1);
  stops.push({id:'current-stop',label:t('本站'),point:itineraryStop.destination.world,stop:itineraryStop.destination,itinerary:true});
 }
 const selected=hasMapPosition(selectedPoi)?[{id:'selected',label:t(selectedPoi.name),point:selectedPoi.world,place:selectedPoi}]:[];
 const exits=SURFACE_METRO_EXITS.map(exit=>({id:'M'+exit.id,point:exit,exit}));
 const special=[...selected,...stops,...exits];
 const layout=layoutUndergroundExitLabels(special,{project:xy,width:w,height:h,protectedRects});
 for(const marker of layout){
  const item=special.find(entry=>entry.id===marker.id);
  const hit={...marker,...item};
  mapMarkers.push(hit);protectedRects.push(hit.rect);
 }
 const surface=mapMarkers.filter(marker=>marker.exit&&!marker.underground);
 drawMetroMarkers(c,surface,{width:w,height:h,font:canvasFont(10,700)});
 c.beginPath();c.arc(px,py,7,0,Math.PI*2);c.fillStyle='#375d3e';c.fill();c.strokeStyle='#fff';c.lineWidth=2;c.stroke();
 c.save();c.translate(px,py);c.rotate(state.yaw);c.beginPath();c.moveTo(0,-5);c.lineTo(3,3);c.lineTo(0,1);c.lineTo(-3,3);c.closePath();c.fillStyle='#fff';c.fill();c.restore();
 c.font=canvasFont(10);c.fillStyle='#45653d';c.fillText(t('我在这里'),px+11,py+4);
 if(undergroundActive)drawUndergroundMapLayer(c,underground,{project:xy,width:w,height:h,font:canvasFont(10,700),protectedRects,passages:false,
  onExitLayout:layouts=>{for(const marker of layouts){
   const exit=underground.exits.find(item=>item.id===marker.id);
   mapMarkers.push({...marker,exit,underground:true});protectedRects.push(marker.rect);
  }},
 });
 const places=layoutMapPlaces(filteredPois(),{project:xy,width:w,height:h,scale:mapView.scale,selectedId:selectedPoi?.id,protectedRects});
 for(const marker of places){
  const {rect,radius}=marker,x=rect.x+radius,y=rect.y+radius,cluster=marker.places.length>1;
  const p=marker.places[0],stamped=visited.has(p.visitPoiId??p.id)||visited.has(p.id);
  if(x!==marker.x||y!==marker.y){
   c.beginPath();c.moveTo(marker.x,marker.y);c.lineTo(x,y);c.strokeStyle='#425f3e';c.lineWidth=1;c.stroke();
  }
  c.beginPath();c.arc(x,y,cluster?radius:5,0,Math.PI*2);c.fillStyle=cluster||stamped?'#425f3e':'#f1f2e5';c.fill();c.strokeStyle='#425f3e';c.lineWidth=1.5;c.stroke();
  if(cluster||stamped){
   c.save();c.font=canvasFont(10,700);c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fffdf0';
   c.fillText(cluster?String(marker.places.length):'✓',x,y);c.restore();
  }
  mapMarkers.push(marker);
 }
 for(const {anchor,rect,label,place,stop} of mapMarkers){
  if(!place&&!stop)continue;
  const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
  c.save();c.strokeStyle=place?'#a64428':'#465b47';c.lineWidth=1.5;
  c.beginPath();c.moveTo(...anchor);c.lineTo(x,y);c.stroke();
  c.fillStyle='#f2e8ca';c.fillRect(rect.x,rect.y,rect.width,rect.height);
  c.strokeRect(rect.x,rect.y,rect.width,rect.height);
  c.font=canvasFont(10,700);c.fillStyle='#26392d';c.textAlign='center';c.textBaseline='middle';
  c.fillText(label,x,y,rect.width-4);c.restore();
 }
 if(undergroundActive)drawUndergroundMapBadge(c,underground,{x:12,y:undergroundBadgeY,width:w,font:canvasFont(11,700)});
 $('map-scale').textContent=formatMapScaleText(mapView.scale,80,{underground:undergroundActive});
}

function readAudioPreferences(){try{return JSON.parse(localStorage.getItem('block-changsha-audio-v1')||'null');}catch{return null;}}
function saveAudioPreferences(){try{localStorage.setItem('block-changsha-audio-v1',JSON.stringify(audio.preferences()));}catch{toast(t('声音设置暂未保存，请检查浏览器存储空间。'));}}
function readGuideAudioPreferences(){try{return JSON.parse(localStorage.getItem('block-changsha-guide-audio-v1')||'null');}catch{return null;}}
function saveGuideAudioPreferences(){try{localStorage.setItem('block-changsha-guide-audio-v1',JSON.stringify(audio.guidePreferences()));}catch{toast(t('导览设置暂未保存，请检查浏览器存储空间。'));}}
function syncAudioSettings(){const e=audio.evidence(),pref=e.preferences,guide=audio.guidePreferences();const text=(id,value)=>{if($(id).textContent!==value)$(id).textContent=value;};text('sound-button',t('环境声与音乐：')+(pref.enabled?t('开启'):t('关闭')));$('sound-button').setAttribute('aria-checked',String(pref.enabled));$('sound-volume').value=Math.round(pref.volume*100);text('sound-volume-value',Math.round(pref.volume*100)+'%');$('music-volume').value=Math.round(pref.musicVolume*100);text('music-volume-value',Math.round(pref.musicVolume*100)+'%');text('sound-status',pref.enabled?(pref.volume===0&&pref.musicVolume===0?t('已静音'):e.active?(e.ambienceIssue==='unavailable'?t('环境声不可用'):e.ambienceIssue==='blocked'?t('点击或按键后重试环境声'):t(e.scene?.label||'室外')):t('已暂停')):t('开启后随所在环境自然变化'));text('guide-sound-button',t('语音导览：')+(guide.enabled?t('开启'):t('关闭')));$('guide-sound-button').setAttribute('aria-checked',String(guide.enabled));text('guide-autoplay-button',t('自动播报：')+(guide.autoPlay?t('开启'):t('关闭')));$('guide-autoplay-button').setAttribute('aria-checked',String(guide.autoPlay));$('guide-volume').value=Math.round(guide.volume*100);text('guide-volume-value',Math.round(guide.volume*100)+'%');}
function audioInForeground(){return session.started&&!document.hidden&&document.hasFocus();}
function syncAudioActivity(){
  const active=audioInForeground();
  if(!active)visitSince.clear();
  audio?.setActive(active).then(syncAudioSettings).catch(e=>toast(t('环境声暂未启动：')+e.message));
}
function bindPhotoControls(){
  const filter=$('photo-filter');
  syncPhotographyOptions();
  filter.onchange=()=>{syncPhotoFilter();saveProgress();};
  for(const key of albumDimensions)$('album-filter-'+key).onchange=renderAlbum;
  const reset=$('album-reset-filters');
  reset.onclick=()=>{
    for(const key of albumDimensions)$('album-filter-'+key).value='all';
    renderAlbum();
  };
  const postcardOptions=postcardScopes.flatMap(scope=>['filter','frame'].map(key=>$(scope+'-postcard-'+key)));
  for(const control of [filter,reset,...albumDimensions.map(key=>$('album-filter-'+key)),...postcardOptions]){
    control.onfocus=()=>{input.clear();world.stopMovement();};
    const stopHotkey=e=>{if(e.code!=='Escape'&&e.code!=='Tab')e.stopPropagation();};
    control.onkeydown=control.onkeyup=stopHotkey;
  }
  for(const scope of postcardScopes){
    $('export-'+scope+'-postcard').onclick=()=>exportCustomPostcard(scope);
    $(scope+'-postcard-preview').onclick=()=>exportCustomPostcard(scope,{previewOnly:true});
    for(const key of ['filter','frame'])$(scope+'-postcard-'+key).onchange=()=>clearStyledPostcard(scope);
  }
  $('album-select-all').onclick=()=>{
    for(const id of albumCards.keys())selectedPhotos.add(id);
    syncAlbumSelection();
  };
  $('album-clear-selection').onclick=()=>{selectedPhotos.clear();syncAlbumSelection();};
  $('album-export-batch').onclick=exportAlbumBatch;
}
function suspendPhotoPage(){
  photoPageHidden=true;panelRevision++;
  cancelCapture();clearAlbum(true);clearPreview(true);syncPhotoFilter();
}
function resumePhotoPage(){
  photoPageHidden=false;
  if(session.panel==='album-panel')void loadAlbum();
  if(session.panel==='album-viewer'&&albumViewerPhoto)renderAlbumPhoto(albumViewerPhoto);
  if(session.panel==='photo-preview'&&previewBlob&&!previewUrl)showPreviewImage();
  syncPhotoFilter();
}
function bind(){
  $('dismiss-completion').onclick=dismissCompletion;
  $('save-route-postcard').onclick=saveRoutePostcard;
  for(const id of ['language-setting','welcome-language']){
    const control=$(id);
    control.onchange=()=>chooseLocale(control.value);
    control.onkeydown=control.onkeyup=event=>{
      if(event.code!=='Escape'&&event.code!=='Tab')event.stopPropagation();
    };
  }
  bindPhotoControls();
  bindLanPanel({document,openPanel:showPanel});
  bindWelcomeStarts();
  $('continue-button').onclick=continueJourney;
  for(const id of ['map-button','minimap-button'])$(id).onclick=e=>openMap(null,e.currentTarget);
  $('camera-button').onclick=()=>enterPhoto();
  $('album-button').onclick=e=>openAlbum(e.currentTarget);
  $('settings-button').onclick=e=>showPanel('settings-panel',e.currentTarget);
  for(const name of ['journey','guide','tasks','help']){
    const id=name+'-panel';
    $(name+'-button').onclick=e=>visible(id)?closePanels():showPanel(id,e.currentTarget);
  }
  $('toggle-goals').onclick=()=>{const collapsed=$('tracked-goals').hidden=!$('tracked-goals').hidden;$('toggle-goals').textContent=collapsed?'+':'−';$('toggle-goals').setAttribute('aria-expanded',String(!collapsed));};
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=dismissPanel);
  for(const id of [...panelIds,'postcard-lightbox']){
    $(id).setAttribute('role','dialog');
    $(id).setAttribute('aria-modal','true');
    $(id).tabIndex=-1;
  }
  $('postcard-lightbox-close').onclick=closePostcardLightbox;$('postcard-lightbox').onclick=e=>{if(e.target===$('postcard-lightbox'))closePostcardLightbox();};
  if($('modal-backdrop'))$('modal-backdrop').onclick=()=>{if(session.panel)dismissPanel();};
  for(const id of ['weather-setting','photo-weather']){
    const select=$(id);
    select.onchange=e=>setWeather(e.target.value);
    select.onfocus=()=>{input.clear();world.stopMovement();};
    select.onkeydown=e=>{if(e.code!=='Escape'&&e.code!=='Tab')e.stopPropagation();};
  }
  bindTimeEasterEgg();
  for(const id of ['photo-time','photo-hour']){
    $(id).onfocus=()=>{input.clear();world.stopMovement();};
    $(id).onkeydown=e=>{if(e.code!=='Escape'&&e.code!=='Tab')e.stopPropagation();};
  }
  $('photo-hour').oninput=e=>{
    $('photo-time').value='custom';
    setPhotoHour(Number(e.target.value)/60);
  };
  $('photo-time').onchange=e=>{
    if(Object.hasOwn(PRESET_HOURS,e.target.value))setPhotoHour(PRESET_HOURS[e.target.value]);
  };
  syncClockControls();
  $('view-button').onclick=()=>{viewMode=viewMode==='third'?'first':'third';world.setCameraMode(viewMode);$('view-setting').value=viewMode;};$('view-setting').onchange=e=>{viewMode=e.target.value;world.setCameraMode(viewMode);};if($('quality-setting')){const savedQ=(()=>{try{return localStorage.getItem('block-changsha-quality');}catch{return null;}})();if(savedQ&&['low','medium','high'].includes(savedQ)){$('quality-setting').value=savedQ;world.setQuality(savedQ);}$('quality-setting').onchange=e=>{const q=e.target.value;world.setQuality(q);try{localStorage.setItem('block-changsha-quality',q);}catch{}};}$('save-progress').onclick=()=>saveProgress(true);
  $('npc-done').onclick=()=>closePanels();$('npc-voice').onclick=()=>{if(npcConversation?.activeVoicePath)void playNpcVoice(npcConversation.activeVoicePath);};$('npc-more').onclick=moreNpc;$('npc-ask').onclick=askNpc;$('npc-photo').onclick=()=>enterPhoto({companionId:npcConversation.npcId,view:'selfie'});$('photo-view').onchange=e=>world.setPhotoView(e.target.value);$('photo-pose').onchange=e=>world.setPhotoMode(true,{pose:e.target.value});$('photo-zoom').oninput=e=>world.setCameraFov(e.target.value);$('exit-photo').onclick=exitPhoto;$('photo-grid').onclick=()=>{$('grid-lines').hidden=!$('grid-lines').hidden;$('photo-grid').setAttribute('aria-pressed',String(!$('grid-lines').hidden));};$('photo-ratio').onchange=syncPhotoFrame;$('photo-npcs').onchange=()=>world.setPhotoMode(true,{hideNpcs:!$('photo-npcs').checked});$('shutter').onclick=takePhoto;$('save-photo').onclick=savePhoto;$('download-photo').onclick=()=>previewBlob&&download(previewBlob,`方块长沙-${t(previewMeta.place)}-${previewMeta.id.slice(0,8)}.png`);
  $('auto-walk').onclick=()=>{
    if(pendingRoute){const {poi,walk}=pendingRoute;void planRoute(poi,{track:!poi.itineraryStopKey,walk});return;}
    if(!auto)startRouteWalk();
    else{world.setAutoWalk(false);auto=false;syncRouteLocale();}
  };$('cancel-route').onclick=()=>cancelRoute();
  [...districts,UNKNOWN_DISTRICT].forEach(name=>$('district-filter').add(new Option(t(playerDistrict(name)),name)));
  $('district-filter').onchange=$('poi-search').oninput=()=>{
    if(selectedPoi&&!filteredPois().some(p=>p.id===selectedPoi.id)){
      quickTravelRequest?.abort();quickTravelRequest=null;
      if(planningPoi)cancelRoute({renderSelection:false});
      selectedPoi=null;$('poi-detail').hidden=true;
    }
    renderPoiList();drawMap();
  };$('map-zoom-in').onclick=()=>{mapView.scale=Math.min(MAP_MAX_SCALE,mapView.scale*1.5);drawMap();};$('map-zoom-out').onclick=()=>{mapView.scale=Math.max(MAP_MIN_SCALE,mapView.scale/1.5);drawMap();};$('map-reset').onclick=resetMap;
  const canvas=$('city-map');let moved=false;canvas.onpointerdown=e=>{mapView.drag=true;mapView.lastX=e.clientX;mapView.lastY=e.clientY;moved=false;canvas.setPointerCapture(e.pointerId);};canvas.onpointermove=e=>{if(!mapView.drag)return;const dx=e.clientX-mapView.lastX,dy=e.clientY-mapView.lastY;if(Math.abs(dx)+Math.abs(dy)>2)moved=true;mapView.cx-=dx/mapView.scale;mapView.cz-=dy/mapView.scale;mapView.lastX=e.clientX;mapView.lastY=e.clientY;drawMap();};canvas.onpointerup=e=>{
   mapView.drag=false;
   if(moved)return;
   const rect=canvas.getBoundingClientRect(),marker=pickMapMarker(mapMarkers,e.clientX-rect.left,e.clientY-rect.top);
   if(!marker)return;
   if(marker.exit||marker.underground)selectMetroExit(marker);
   else if(marker.place)selectPoi(marker.place);
   else if(marker.stop)selectMapStop(marker);
   else if(marker.places.length===1)selectPoi(marker.places[0]);
   else{
    const xs=marker.places.map(p=>p.world.x),zs=marker.places.map(p=>p.world.z);
    const minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
    mapView.cx=(minX+maxX)/2;mapView.cz=(minZ+maxZ)/2;
    const fit=Math.min((rect.width-36)/(maxX-minX||1),(rect.height-36)/(maxZ-minZ||1));
    mapView.scale=Math.min(MAP_MAX_SCALE,Math.max(mapView.scale*2,Math.min(MAP_PLACE_CLUSTER_SCALE,fit)));
    drawMap();
   }
  };canvas.onwheel=e=>{e.preventDefault();mapView.scale*=e.deltaY>0?.85:1.15;mapView.scale=Math.max(MAP_MIN_SCALE,Math.min(MAP_MAX_SCALE,mapView.scale));drawMap();};
  canvas.onpointercancel=canvas.onlostpointercapture=()=>{mapView.drag=false;};
  $('journey-panel').onclick=passportAction;
  $('album-photo-back').onclick=()=>parentModal?.id==='album-panel'?dismissPanel():openAlbum();
  mapObserver=new ResizeObserver(drawMap);mapObserver.observe(canvas);
  input=bindGameInput({canvas:$('world'),movePad:$('touch-move'),getContext:()=>session.snapshot(),getModal:activeModal,onAction:handleAction,
    onInputBlocked:()=>world.stopMovement(),
    onTouchStop:()=>world.stopMovement({preserveDismount:true}),
    onManualMove:()=>{clearRest();if(auto){auto=false;world.setAutoWalk(false);$('auto-walk').textContent=t('沿路线前行');}},
    onLockError:()=>toast(t('可以按住鼠标左键或右键拖动视角。'))});
  $('bike-button').onclick=()=>handleAction('bike');
  $('bell-button').onclick=()=>handleAction('bell');
  const unsubscribeSession=session.subscribe(state=>{input.clear();document.body.dataset.playMode=state.mode;document.body.dataset.panel=state.panel||'';
    syncModalOverlay();
    for(const button of $('toolbar').querySelectorAll('button')){if(button.id==='bike-button'||button.id==='bell-button')continue;button.setAttribute('aria-pressed',String(state.panel===button.id.replace('-button','-panel')));}});
  const appListeners=new AbortController();
  const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal:appListeners.signal});
  for(const [id,action] of [['touch-interact','interact'],['touch-bike','bike'],['touch-photo','camera']]){
    listen($(id),'click',()=>handleAction(action));
  }
  const breakWalk=()=>{trail.breakSegment();lastWalkPosition=null;};
  listen(window,'blur',()=>{
    breakWalk();
    // Focus can leave the window while the visible camera is encoding a PNG.
    release({keepExposure:!document.hidden&&encodingRequest===captureRequest});
    saveProgress();syncAudioActivity();
  });
  listen(window,'focus',syncAudioActivity);
  listen(window,'online',()=>{world.retryStreaming();audio.retryMusic();});
  const unlockAmbience=()=>{if(!appSuspended&&audioInForeground()&&audio.needsUnlock())void audio.unlock().then(syncAudioSettings);};
  listen(window,'pointerup',unlockAmbience);
  listen(window,'keydown',unlockAmbience);
  listen(document,'visibilitychange',()=>{
    if(document.hidden){breakWalk();stopMapDrawing();release();saveProgress();}
    else drawMap();
    syncAudioActivity();
  });
  listen(window,'pagehide',e=>{
    appSuspended=true;breakWalk();release();saveProgress();suspendPhotoPage();visitSince.clear();stopMapDrawing();
    cancelAnimationFrame(tickFrame);tickFrame=0;mapObserver.disconnect();
    if(e.persisted){
      routePlanRequest++;
      audio.setActive(false).catch(console.error);return;
    }
    routePlanRequest++;appListeners.abort();unsubscribeSession();unsubscribeGuide();unsubscribeRadio();input.dispose();hud.dispose();
    $('journey-panel').onclick=null;
    canvas.onpointerdown=canvas.onpointermove=canvas.onpointerup=canvas.onwheel=canvas.onpointercancel=canvas.onlostpointercapture=null;
    canvas.width=canvas.height=0;mapBase=null;world.dispose();db?.close();audio.dispose().catch(console.error);
  });
  listen(window,'pageshow',()=>{
    if(appSuspended){
      appSuspended=false;last=performance.now();input.clear();mapObserver.observe(canvas);
      tickFrame=requestAnimationFrame(tick);drawMap();
      if(planningPoi)void planRoute(planningPoi,{track:!planningPoi.itineraryStopKey,closePanel:false});
    }
    resumePhotoPage();syncAudioActivity();
  });
  listen(window,'resize',()=>{world.resize();syncPhotoFrame();drawMap();});
  $('sound-button').onclick=()=>{const update=audio.setEnabled(!audio.preferences().enabled);saveAudioPreferences();syncAudioSettings();void update.then(syncAudioSettings);};
  $('sound-volume').oninput=e=>{audio.setVolume(Number(e.target.value)/100).catch(console.error);saveAudioPreferences();syncAudioSettings();};
  $('music-volume').oninput=e=>{audio.setMusicVolume(Number(e.target.value)/100).catch(console.error);saveAudioPreferences();syncAudioSettings();};
  $('guide-sound-button').onclick=()=>{audio.setGuidePreferences({enabled:!audio.guidePreferences().enabled});saveGuideAudioPreferences();syncAudioSettings();};
  $('guide-autoplay-button').onclick=()=>{audio.setGuidePreferences({autoPlay:!audio.guidePreferences().autoPlay});saveGuideAudioPreferences();syncAudioSettings();};
  $('guide-volume').oninput=e=>{audio.setGuidePreferences({volume:Number(e.target.value)/100});saveGuideAudioPreferences();syncAudioSettings();};
  $('guide-player-stop').onclick=()=>{audio.stopGuide();audio.stopRadio();};
  const unsubscribeGuide=audio.onGuideChange(()=>{syncGuidePlayer();syncPoiAudioGuideUi();if(journey&&world)hud.update(world.getState());});
  const unsubscribeRadio=audio.onRadioChange(()=>{syncGuidePlayer();syncWalkRadioButtons();});
  syncGuidePlayer();
  syncAudioSettings();
}
function openPlace({place}){
  if(place.kind==='bench'){
    input.clear();world.stopMovement();world.setAutoWalk(false);
    if(auto){auto=false;$('auto-walk').textContent=t('沿路线前行');}
    restingBenchId=place.id;updateInteractionHint();return;
  }
  const metro=place.kind==='metro',foyer=place.kind==='foyer',memorial=place.kind==='memorial';
  $('place-title').textContent=metro?message`${place.exit.stationName} ${place.exit.id} 号口`:t(place.name);
  $('place-basis').textContent=metro?message`1 / 2 号线 · ${place.exit.wgs84?t('地图来源点，未经实测'):t('位置约略 · 根据现场照片与周边街景估算。')}`:foyer?(place.estimated?t('五一广场地下公共连接 · 估算重建，非实测站厅'):''):place.estimated?t('景点设施位置按地图道路边缘估算 · 路牌指向未核实'):t('路牌指向未核实');
  $('place-basis').hidden=!$('place-basis').textContent;
  $('place-description').textContent=metro?t('本出口仅建模至楼梯端墙。地下站厅暂未开放，请沿地面步行。'):foyer?t(place.description||'当前可在已建公共连接内步行。其余站厅及乘车区域暂未开放，请沿现有通道返回地面。'):'';
  $('place-description').hidden=!$('place-description').textContent;
  if(memorial||place.kind==='landmark-guide'){
    $('place-basis').hidden=false;
    $('place-basis').textContent=place.basis;
    $('place-description').hidden=false;
    $('place-description').textContent=place.description;
  }
  const places=foyer?[]:world.getMapPlaces();
  const nearby=nearbyPlaceDestinations(world.getState(),places);
  const foyerExits=foyer&&place.exits?Object.entries(place.exits):[];
  $('place-nearby-heading').hidden=foyer?!foyerExits.length:!nearby.length;
  $('place-nearby-heading').textContent=foyer?t('已建公共出口'):metro?t('附近地点'):t('附近地点 · 地图估算');
  $('place-nearby').replaceChildren(...(foyer?foyerExits.map(([exitId,destination])=>{
    const li=document.createElement('li');
    li.textContent=message`${exitId} 出口 · 通往${destination}`;
    return li;
  }):nearby.map(p=>{
    const li=document.createElement('li');
    li.textContent=message`${p.name} · ${p.direction} · 约 ${Math.round(p.distanceMeters)} 米（直线）`;
    return li;
  })));
  const destination=places.find(p=>p.id===nearby[0]?.poiId),button=$('place-route');
  button.disabled=false;
  button.textContent=t('导航到最近地点');
  button.hidden=!metro||!destination;
  button.onclick=metro&&destination?()=>void planRoute(destination):null;
  showPanel('place-panel');
  if(foyer&&typeof world.planWuyiReturnToSurface==='function'){
    const openRevision=panelRevision;
    Promise.resolve(world.planWuyiReturnToSurface()).then(surfaceRoute=>{
      if(panelRevision!==openRevision||session.panel!=='place-panel')return;
      if(!surfaceRoute?.reachable||!surfaceRoute.points?.length)return;
      button.textContent=t('返回地面');
      button.hidden=false;
      button.disabled=false;
      button.onclick=()=>startWuyiReturnToSurfaceRoute(surfaceRoute);
    }).catch(()=>{});
  }
}

function updateInteractionHint(){
  const hint=$('npc-hint');
  if(!explorationVisible()){clearRest();hint.hidden=true;return;}
  const npc=world.getInteractionCandidate(),candidate=npc?null:world.getPlaceInteractionCandidate();
  if(restingBenchId&&candidate?.place.id!==restingBenchId)clearRest();
  const action=npc?t('聊聊长沙'):{metro:t('查看出入口'),foyer:t('查看出入口'),guidepost:t('查看路牌'),bench:t('小憩'),memorial:t('阅读纪念铭牌'),'landmark-guide':candidate?.place.name}[candidate?.place.kind];
  const bench=candidate?.place.kind==='bench'?candidate.place:null;
  const note=bench?.proceduralPublicFurniture?` · ${bench.basis}`:bench?.estimated?t(' · 景点设施位置按地图道路边缘估算'):'';
  const message=restingBenchId?t('小憩片刻 · 移动即可起身')+note:action&&action+note;
  if(hint.dataset.message!==message){
    hint.dataset.message=message??'';
    const key=document.createElement('kbd');key.textContent='E';
    hint.replaceChildren(...(restingBenchId||!action?[message??'']:[key,` ${message}`]));
  }
  hint.hidden=!message;
}

function handleAction(action){
  if(action==='back'){
    if(visible('postcard-lightbox')){closePostcardLightbox();return;}
    if(session.panel){release();dismissPanel();return;}
    if(currentCompletion){dismissCompletion();return;}
    release();if(session.photography)exitPhoto();
    return;
  }
  if(!session.started)return;
  const panels={map:'map',album:'album',journey:'journey',guide:'guide',tasks:'tasks',help:'help'};
  if(panels[action]){
    const id=panels[action]+'-panel';if(session.panel===id){closePanels();return;}
    if(action==='map')openMap();else if(action==='album')openAlbum();else showPanel(id);return;
  }
  if(session.panel)return;
  if(action==='bike'||action==='bell'){
    if(!explorationVisible())return;
    if(action==='bell'){if(world.ringBikeBell())audio?.ringBikeBell();return;}
    if(restingBenchId){clearRest();return;}
    if(world.requestBikeToggle().accepted){input.clear();trail.breakSegment();lastWalkPosition=null;}
    syncBikeControls(world.getState().mobility);return;
  }
  if(action==='camera'){session.photography?exitPhoto():enterPhoto();return;}
  if(action==='view'){
    if(session.photography){const views=['first','third','selfie'];const view=views[(views.indexOf($('photo-view').value)+1)%views.length];$('photo-view').value=view;world.setPhotoView(view);}
    else $('view-button').click();return;
  }
  if(action==='shutter'&&session.photography){takePhoto();return;}
  if(action==='interact'&&explorationVisible()){
    const result=world.interact();
    if(result.found){clearRest();openNpc(result);return;}
    const candidate=result.placeCandidate??world.getPlaceInteractionCandidate();
    if(candidate)openPlace(candidate);else toast(result.message);
  }
}
function syncBikeControls(mobility){
  const riding=mobility.mode!=='walk', button=$('bike-button');
  button.setAttribute('aria-pressed',String(riding));
  button.querySelector('span').textContent=riding?t('下车'):t('骑行');
  const touchBike=$('touch-bike'), touchLabel=riding?t('刹停下车'):t('骑行');
  if(touchBike.textContent!==touchLabel){
    touchBike.textContent=touchLabel;
    touchBike.setAttribute('aria-pressed',String(riding));
  }
  $('bell-button').disabled=mobility.mode!=='ride';
  const hint=$('bike-status'), message=riding?
    (mobility.stopReason==='chunk-loading'?t('前方地面正在加载'):
      mobility.stopReason==='chunk-unavailable'?t('前方地图暂不可用，已安全停车'):
      mobility.stopReason==='missing-chunk'?t('前方地图未开放'):
      mobility.stopReason==='dismount'?t('正在停车'):
      mobility.stopReason==='no-dismount'?t('这里没有安全落脚点'):
      mobility.stopReason==='bike-obstacle'||mobility.stopReason==='actor-collision'?t('前方有障碍'):
      mobility.stopReason?t('前方请下车步行'):Math.round(mobility.speed*3.6)+' km/h'):'';
  if(hint.textContent!==message)hint.textContent=message;
  hint.hidden=!message;
}
function tick(){
  if(appSuspended)return;
  const now=performance.now(),start=Math.max(last,now-250);last=now;
  const preparingWelcome=welcomeStreaming && !session.started;
  if(!manualSimulation && !preparingWelcome){
    const advanceClock=explorationVisible();
    runActorFrame(input.consumeFrame(start,now),(step,controls)=>world.update(step,controls,advanceClock,now));
  }else input.consumeFrame(now,now);
  world.pumpStreaming(now + 8);
  if(undergroundMapFocus.isAutoFocused())syncUndergroundMapFocus();
  // The map and passport own navigation input during route planning.
  // Keep their panels live while the 3D background waits for the new route.
  // Menus need a quiet background, while movement and live photography keep
  // their normal render cadence and resolution. Simulation remains unchanged.
  const menuBackground=!session.started||Boolean(session.panel);
  const routePanel=planningPoi&&(visible('map-panel')||visible('journey-panel'));
  // Keep the first welcome image on screen while the remaining chunks commit.
  // Render the finished neighborhood together, or resume immediately on entry.
  const waitingForWelcomeNeighborhood=preparingWelcome && lastRender>0;
  const builtWelcomeNeighborhood=waitingForWelcomeNeighborhood && world.hasBuiltNeighborhood();
  if(builtWelcomeNeighborhood)performance.mark('city-welcome-neighborhood-ready');
  const welcomeNeighborhoodReady=waitingForWelcomeNeighborhood &&
    (builtWelcomeNeighborhood || !world.getTravelState().loading);
  if(welcomeNeighborhoodReady||session.started)welcomeStreaming=false;
  if(!document.hidden && !routePanel &&
     (welcomeNeighborhoodReady || (!waitingForWelcomeNeighborhood && (!menuBackground || lastRender===0 || now-lastRender>=1000/30)))){
    world.render(now);lastRender=now;
  }
  if(session.started && !session.photography)syncClockControls();
  if(!preparingWelcome && now-lastAudio>100){lastAudio=now;audio.update(world.getAmbience());}
  if(!preparingWelcome && now-lastHud>500){
    syncAudioSettings();
    lastHud=now;const state=world.getState();journey.observeDistance(state.distanceWalked,state.mobility?.distanceRidden);syncBikeControls(state.mobility);
    if(new URLSearchParams(location.search).has('inspect')){const c=$('world');c.dataset.worldState=JSON.stringify(state);c.dataset.npcStates=JSON.stringify(world.getNpcStates());c.dataset.sceneEvidence=JSON.stringify(world.getSceneEvidence());}
    const foreground=explorationVisible(),newDiscoveries=[];
    if(foreground&&recordQuestLocationVisit(journey,state))saveProgress();
    if(foreground&&lastWalkPosition){
      const district=districtAt(lastWalkPosition,districtBoundaries);
      if(district&&journey.exploration.cross(district.name))saveProgress();
      lastWalkPosition=null;
    }
    const stop=foreground&&route?.itineraryStopKey?journey.exploration.current():null;
    const previousCompletion=currentCompletion;
    if(stop&&stop.key===route.itineraryStopKey&&journey.exploration.arrive(world.getScenicArrival(stop.destination))){
      cancelRoute();
      if(currentCompletion===previousCompletion){
        const {reflection}=itineraryChapter(journey.exploration.snapshot().active?.id,stop.key);
        toast(reflection||message`已到达 ${t(stop.name)}。按 B 查看主题路线。`);
      }
    }
    const arrivals=foreground?state.arrivals??[]:[],eligibleIds=new Set(arrivals.map(a=>a.poiId));
    for(const arrival of arrivals){
      const id=arrival.poiId;if(!visitSince.has(id))visitSince.set(id,now);
      if(now-visitSince.get(id)>10000&&!visited.has(id)){
        visited.add(id);
        if(journey.discover({id,name:arrival.name},undefined,arrival)&&!announcedDiscoveries.has(id)){
          announcedDiscoveries.add(id);newDiscoveries.push({id,name:arrival.name});
        }
        const guide=audioGuideFor(id,currentTime);
        if(guide&&audio.guidePreferences().autoPlay){
          const current=audio.guideState();
          if(!(current.id===guide.id&&['loading','playing'].includes(current.status)))void playAudioGuide(guide);
        }
        saveProgress();
      }
    }
    for(const id of visitSince.keys())if(!eligibleIds.has(id))visitSince.delete(id);
    if(auto&&!state.autoWalk){auto=false;$('auto-walk').textContent=t('沿路线前行');}
    if(state.blocked&&auto&&!['chunk-loading','chunk-unavailable','actor-collision','vehicle-collision'].includes(state.blocked.code)){auto=false;world.setAutoWalk(false);$('auto-walk').textContent=t('继续前行');toast(state.blocked.message);}
    hud.setArrivalBanner(arrivalBanner.update({now,district:foreground?districtAt(state,districtBoundaries):null,newDiscoveries,visible:foreground}));
    updateInteractionHint();hud.update(state);syncRouteLocale();updatePassport();
    if(visible('map-panel'))drawMap();
  }
  if(now-lastSave>30000){lastSave=now;saveProgress();}tickFrame=requestAnimationFrame(tick);
}

async function loadEnvironmentObjects(manifest){
 if(!manifest.environmentObjects)return null;
 const binding=manifest.environmentObjects;if(binding.catalogFile!=='data/environment-objects.json')throw new Error(t('环境资料路径不受支持'));
 const response=await fetch('/'+binding.catalogFile);if(!response.ok)throw new Error(t('环境资料加载失败'));const bytes=await response.arrayBuffer();
 const hash=await sha256(bytes);
 if(hash!==binding.catalogSha256)throw new Error(t('环境资料与当前地图版本不一致'));return JSON.parse(new TextDecoder().decode(bytes));
}
async function loadBackgroundCatalogs(){
 const [
  sourceData,reportData,narratives,dialogues,guidesV2,visuals,
  dialoguesV2,stories,chronicles,guidesEn,storiesEn,narrativesEn,
 ]=await Promise.all([
  loadOptionalJson('/data/sources.json',data=>data && typeof data==='object'),
  loadOptionalJson('/data/data-report.json',data=>data && typeof data==='object'),
  loadOptionalJson('/data/poi-narratives.json',validNarratives),
  loadOptionalJson('/data/npc-dialogues.json',validNpcDialogues),
  loadOptionalJson('./data/audio-guides-v2.json',validAudioGuidesV2),
  loadPoiVisuals(),
  loadOptionalJson('./data/npc-dialogues-v2.json',validNpcDialoguesV2),
  loadOptionalJson('./data/walk-stories.json',validWalkStories),
  loadOptionalJson('./data/poi-chronicles.json',validPoiChronicles),
  loadOptionalJson('./data/audio-guides-en.json',validAudioGuidesEn),
  loadOptionalJson('./data/walk-stories-en.json',validWalkStoriesEn),
  loadOptionalJson('./data/poi-narratives-en.json',validPoiNarrativesEn),
 ]);
 sources=sourceData?.sources??sourceData??{};
 report=reportData??{};
 poiNarratives=narratives;poiNarrativesEn=narrativesEn;
 npcDialogues=dialogues;npcDialoguesV2=dialoguesV2;
 audioGuidesV2=guidesV2;audioGuidesEn=guidesEn;
 poiVisuals=visuals;walkStories=stories;walkStoriesEn=storiesEn;poiChronicles=chronicles;
 dialoguePicker=createDialoguePicker(npcDialoguesV2,npcDialogues);
 registerPlaceNames(pois,poiNarrativesEn);
 experience.setNarratives(poiNarratives);
 hud.setGuideContent({narratives,narrativesEn,audioGuidesV2,audioGuidesEn,poiVisuals});
 syncLocale();
}

async function boot(){try{
 const narrowMap=window.matchMedia('(max-width: 700px)');
 const syncMapLegend=()=>{$('map-metro-legend').open=!narrowMap.matches;};
 syncMapLegend();
 narrowMap.addEventListener('change',syncMapLegend);
 try { setLocale(readLocale(window.localStorage)); } catch { setLocale(); }
 syncStaticLocale=bindStaticLocale(document);
 syncLocale();
 $('welcome-language').onchange=()=>chooseLocale($('welcome-language').value);
 $('welcome-language').onkeydown=$('welcome-language').onkeyup=event=>{
  if(event.code!=='Escape'&&event.code!=='Tab')event.stopPropagation();
 };
 bindWelcomeStarts();
 $('continue-button').onclick=continueJourney;
 $('start-button').setAttribute('aria-busy','true');
 $('continue-button').hidden=!readProgress();
 $('welcome').dataset.bootState='loading';
 setWelcomeBootStatus(t('读取城市与景点资料…'));
 $('loading').hidden=true;$('welcome').hidden=false;
 // The first visit can exceed the browser's default 250 timing entries
 // before the worker takes control, including the spawn chunk and textures.
 if(isSecureContext&&'serviceWorker' in navigator)performance.setResourceTimingBufferSize?.(1024);
 const manifestPromise=loadJson('/data/world-manifest.json');
 const environmentObjectsPromise=manifestPromise.then(loadEnvironmentObjects);
 const spawnPrefetch=manifestPromise.then(prefetchSpawnChunk).catch(()=>null);
 const fontsPromise=loadCityFonts();
 const dbPromise=initDb().then(opened=>{db=opened;return opened;}).catch(()=>null);
 const pack6ArtPromise=loadOptionalJson('./data/pack6-art.json',validPack6Art).then(data=>{
  if(data){pack6Art=data;renderWelcomeCover();}
  return data;
 });
 const facadeData=Promise.all([
  loadOptionalJson('/data/district-boundaries.geojson',data=>Array.isArray(data?.features)),
  loadOptionalJson('/data/water-bodies.json',data=>Array.isArray(data?.bodies)),
 ]);
 const [[worldManifest,poiData,heightEvidence,buildingAssets,exteriorCatalog,publicAreas],environmentObjects,[districtData,waterBodies]]=await Promise.all([
  Promise.all([
   manifestPromise,loadJson('/data/pois.json'),loadJson('/data/building-height-evidence.json'),
   loadJson('/data/building-assets.json'),loadJson('/data/building-exteriors.json'),loadJson('/data/public-areas.json'),
  ]),
  environmentObjectsPromise,
  facadeData,
  fontsPromise,
  pack6ArtPromise,
 ]);
 manifest=worldManifest;
 publicAreaCatalog=publicAreas;
 const placeRecords=Array.isArray(poiData)?poiData:poiData.records;
 pois=productionPlaces(withCompoundPlaces(placeRecords));
 registerPlaceNames(pois);
 passportLedger=createPassportLedger(placeRecords);trail=createBreadcrumbTrail();
 districtBoundaries=compileDistrictBoundaries(districtData,manifest.origin);
 const districtContext=createDistrictFacadeContext({districts:districtBoundaries,waterBodies});
 setWelcomeBootStatus(t('铺好脚下的道路，准备附近的风景…'));
 world=await createWorld({canvas:$('world'),manifest,pois,environmentObjects,waterBodies,spawnPrefetch,publicAreas:publicAreaCatalog,buildingHeightEvidence:heightEvidence,buildingSourceSha256:buildingAssets.sourceSha256,buildingExteriorCatalog:exteriorCatalog,facadeLookOptions:{districtContext},visualDetails:{streamingRenderDetails:true},budgetNpcCorridorWidths:new URLSearchParams(location.search).get('npcCorridorBudget')!=='0',onFootstep:step=>audio?.footstep(step),onWalkStep:(from,to,questLocation)=>{
    if(!session.snapshot().movement||appSuspended||document.hidden||!document.hasFocus())return;
    trail.walk(from,to,performance.now());lastWalkPosition=to;
    if(journey&&recordQuestLocationVisit(journey,questLocation))saveProgress();
  },onPositionReset:()=>{
    trail.breakSegment();lastWalkPosition=null;
    if(session.started&&journey&&recordQuestLocationVisit(journey,null))saveProgress();
  },onNotice:message=>toast(typeof message==='string'?message:message.message)});if(world.getState().blocked)throw new Error(world.getState().blocked.message);
 audio=createCityAudio({foreground:false,preferences:readAudioPreferences(),guidePreferences:readGuideAudioPreferences(),onGuideUnsupported:message=>toast(message)});audio.update(world.getAmbience());const stored=readProgress();journey=createJourney({pois,saved:stored?.journey,legacyVisited:stored?.visited||[],distance:stored?.distanceWalked,distanceRidden:stored?.mobility?.distanceRidden,onComplete:showCompletion});visited=new Set(stored?.visited||[]);experience=createCityExperience(pois,poiNarratives);
 hud=createGameHud({world,pois,getRoute:()=>route,getTrail:()=>trail,getJourney:()=>journey,experience,onTrack:trackLookout,onPhoto:openPhotoById,onPostcard:openPostcardLightbox,narratives:poiNarratives,narrativesEn:poiNarrativesEn,audioGuides,audioGuidesV2,audioGuidesEn,pack6Art,onGuide:toggleAudioGuide,onVoiceClip:playNpcVoice,getGuideState:()=>audio.guideState()});bind();syncLocale();$('continue-button').hidden=!readProgress();$('start-button').removeAttribute('aria-busy');$('welcome').dataset.bootState='ready';setWelcomeBootStatus('');$('loading').hidden=true;$('welcome').hidden=false;world.setWelcomePreview?.(true);tickFrame=requestAnimationFrame(tick);
 window.__game={world,audio,manifest,pois,setTestTime,resetRealtimeClock,get narratives(){return poiNarratives;},get narrativesEn(){return poiNarrativesEn;},get dialogues(){return npcDialogues;},get dialoguesV2(){return npcDialoguesV2;},audioGuides,get audioGuidesV2(){return audioGuidesV2;},get audioGuidesEn(){return audioGuidesEn;},get poiVisuals(){return poiVisuals;},pack6Art,get walkStories(){return walkStories;},get walkStoriesEn(){return walkStoriesEn;},get poiChronicles(){return poiChronicles;},setManualSimulation(enabled){manualSimulation=Boolean(enabled);world.setClockSuspended(manualSimulation);},get graph(){return graph;},ensureGraph,planRoute,start,get route(){return route;},get pendingRoute(){return pendingRoute?{poiId:pendingRoute.poi.id,name:pendingRoute.poi.name,roadStart:{...pendingRoute.roadStart}}:null;},takePhoto,get photo(){return previewBlob;},get report(){return report;}};
 afterFirstPaint(()=>{
  void loadBackgroundCatalogs();
  void dbPromise.then(()=>restoreAlbumProgress());
  if(pendingStart==='continue')void continueJourney();else if(pendingStart)start(pendingStart);
 });
 console.info('方块长沙 ready',{pois:pois.length,chunks:Object.keys(manifest.chunks).length});
 if(isSecureContext&&'serviceWorker' in navigator){
  const prepareOffline=()=>void import('./pwa.mjs').then(({registerOffline})=>registerOffline()).catch(()=>{});
  requestAnimationFrame(()=>{
   if(typeof requestIdleCallback==='function')requestIdleCallback(prepareOffline,{timeout:4000});
   else setTimeout(prepareOffline,1500);
  });
 }
}catch(e){console.error(e);$('welcome').hidden=true;world?.setWelcomePreview?.(false);$('loading').hidden=false;$('loading').innerHTML=html`<strong>城市暂未准备好</strong><p>${escapeHtml(e.message)}</p><p>请确认游戏文件完整、本地服务正在运行，然后刷新重试。</p>`;}}
boot();
