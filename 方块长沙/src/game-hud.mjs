import { getLocale, html, localizedPack, message, preferredGuide, t } from './i18n.mjs';
import {drawMapNavigation,mapProjection,visibleMapSegments} from './map-navigation.mjs';
import {ITINERARIES} from './itineraries.mjs';
import {canvasFont} from './typography.mjs';
import {COMPOUND_DRY_GROUND} from './scenic-compounds.mjs';
import {bearingTo,PHOTO_LOOKOUTS} from './city-experience.mjs';
import {buildStampWallEntries,resolvePoiPostcard,resolvePoiStamp} from './poi-visuals.mjs';
import {guideDurationSeconds,pickDefaultGuideChapter,resolvePoiGuideChapters} from './audio-guide-v2.mjs';
import {resolveNpcPortrait} from './city-stories.mjs';
import {centeredMapRect,drawMetroMarkers,layoutMetroMarkers} from './metro-map-layer.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import { formatClockHour } from './time-of-day.mjs';
const $ = id => document.getElementById(id);
const escape = text => String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const subjectName = s => ({'527545451':t('长沙国金中心 T2'),'527545453':t('长沙国金中心 T1')}[s.key?.replace('osm:','')] || s.name);
const formatDistance = m => m<1000?message`${Math.round(m)} 米`:message`${(m/1000).toFixed(1)} 公里`;

export function layoutNextStop(route, stop, active, project, size, protectedRects) {
  const key=stop?.key??stop?.id, destination=route?.destination?.world;
  if(!key||!active||active.paused||active.receipts?.[key]||
     active.order[active.index]!==key||route?.reachable!==true||
     (route.itineraryStopKey??route.stopKey??route.stopId)!==key||
     ![destination?.x,destination?.z].every(Number.isFinite))return null;
  const [x,y]=project(destination.x,destination.z);
  if(x<0||y<0||x>size||y>size){
    const center=size/2,dx=x-center,dy=y-center;
    // Allow clearance for the arrow outline, north mark and scale at corners.
    const t=(center-30)/Math.max(Math.abs(dx),Math.abs(dy));
    return {x:center+dx*t,y:center+dy*t,angle:Math.atan2(dy,dx),label:message`下一站 · ${stop.name}`};
  }
  const clearance=11, clamp=value=>Math.max(clearance,Math.min(size-clearance,value));
  const xs=[clamp(x)],ys=[clamp(y)];
  for(const rect of protectedRects){
    xs.push(clamp(rect.x-clearance),clamp(rect.x+rect.width+clearance));
    ys.push(clamp(rect.y-clearance),clamp(rect.y+rect.height+clearance));
  }
  let marker=null,distance=Infinity;
  for(const cx of xs)for(const cy of ys){
    const offset=Math.hypot(cx-x,cy-y);
    if(offset>=distance||protectedRects.some(r=>cx>r.x-clearance&&cx<r.x+r.width+clearance&&
       cy>r.y-clearance&&cy<r.y+r.height+clearance))continue;
    marker={x:cx,y:cy,angle:null,label:''};distance=offset;
  }
  return marker;
}

export function updateNextStopLabel(element, marker) {
  const label=marker?.label??'';
  element.hidden=!label;
  if(element.textContent!==label)element.textContent=label;
}

function drawNextStop(c, marker) {
  c.save();c.translate(marker.x,marker.y);c.beginPath();
  if(marker.angle===null)c.arc(0,0,7,0,Math.PI*2);
  else {
    c.rotate(marker.angle);
    c.moveTo(9,0);c.lineTo(-6,-6);c.lineTo(-3,0);c.lineTo(-6,6);c.closePath();
    c.fillStyle='#741996';c.fill();
  }
  c.lineJoin='round';c.lineWidth=5;c.strokeStyle='#fff5fd';c.stroke();
  c.lineWidth=2.5;c.strokeStyle='#741996';c.stroke();c.restore();
}

export function createGameHud({world,pois,getJourney,experience,onTrack,onPhoto,narratives=null,narrativesEn=null,audioGuides=null,audioGuidesV2=null,audioGuidesEn=null,pack6Art:initialPack6Art=null,onGuide=()=>{},onVoiceClip=()=>{},getGuideState=()=>({status:'idle'}),getRoute=()=>null,getTrail=()=>null}) {
  let signature='',poiVisuals=null,pack6Art=initialPack6Art,lastTime='day';
  const selectedChapters=new Map();
  const listeners=new AbortController();
  let miniBase, miniBaseKey='', miniFrameKey='', miniSegmentsKey=[], miniRoute=[], miniTrail=[];
  const listen=(id,fn)=>$(id).addEventListener('click',fn,{signal:listeners.signal});
  function resolveHudGuide(poiId,timeMode=lastTime,guideState=getGuideState(),{preferPlaying=true}={}){
    const chapters=resolvePoiGuideChapters(audioGuidesV2,audioGuides,poiId,audioGuidesEn);
    if(!chapters.length)return {chapters:[],active:null};
    if(preferPlaying&&['loading','playing'].includes(guideState?.status)){
      const playing=chapters.find(c=>c.entry.id===guideState.id);
      if(playing)return {chapters,active:playing};
    }
    const chosen=selectedChapters.get(poiId);
    const active=(chosen&&chapters.find(c=>c.chapter===chosen))||preferredGuide(chapters)||pickDefaultGuideChapter(chapters,timeMode);
    return {chapters,active};
  }
  for(const id of ['tracked-goals','task-list']) listen(id,e=>{
    const button=e.target.closest('[data-track]');if(button)onTrack(button.dataset.track||null);
  });
  listen('encounter-list',e=>{
    const button=e.target.closest('[data-voice-path]');
    if(button?.dataset.voicePath)void onVoiceClip(button.dataset.voicePath);
  });
  listen('guide-subjects',e=>{const button=e.target.closest('[data-photo-id]');if(button)onPhoto(button.dataset.photoId);});
  listen('guide-places',e=>{
    const tab=e.target.closest('[data-guide-chapter]');
    if(tab){
      const poiId=tab.dataset.guidePoi,chapter=tab.dataset.guideChapter;
      if(!poiId||!chapter)return;
      selectedChapters.set(poiId,chapter);
      const {active}=resolveHudGuide(poiId,lastTime,getGuideState(),{preferPlaying:false});
      if(active?.entry){
        const cur=getGuideState();
        if(!(cur?.id===active.entry.id&&['loading','playing'].includes(cur?.status)))void onGuide(active.entry);
      }
      signature='';if(world&&getJourney())update(world.getState());
      return;
    }
    const button=e.target.closest('[data-guide-poi],[data-guide-id]');
    if(!button)return;
    const poiId=button.dataset.guidePoi||button.dataset.guideId;
    const {active}=resolveHudGuide(poiId,lastTime);
    if(active?.entry)void onGuide(active.entry);
  });
  function goalTitle(goal){
    return goal.type==='visit'&&getLocale()==='en'?message`走近${goal.short}`:t(goal.title);
  }
  function row(g,selected=false){
    const detail=getLocale()==='en'&&g.type==='visit'
      ? narrativesEn?.byId?.[g.poiId]?.detail||t('沿可通行的道路走近并停留，留下到访记录；入口以现场通行条件为准。')
      : t(g.detail);
    return `<li class="${g.done?'done':''}${selected?' selected':''}"><span class="goal-check">${g.done?'✓':g.type==='photo'?'▣':'◇'}</span><div><strong>${escape(goalTitle(g))}</strong><small>${g.done?t('已留下记录'):escape(detail)}</small><span class="lookout-bearing">${escape(t(g.label||''))} · ${formatDistance(g.distance||0)}${g.type==='photo'?t(' · 摄影'):t(' · 到访')}</span></div><button class="track-lookout" data-track="${selected?'':escape(g.id)}" aria-label="${selected?t('取消关注'):(t('关注')+escape(goalTitle(g)))}">${selected?t('取消'):t('关注')}</button></li>`;}
  function update(state){
    const journey=getJourney();journey.observeDistance(state.distanceWalked);const data=journey.snapshot();
    const narrativeById=localizedPack(narratives,narrativesEn)?.byId??narratives;
    const nearest=pois.find(p=>p.id===state.nearestPoi?.id);
    $('place-name').textContent=state.place?`${t(state.place.name)}${state.place.level?' · '+t(state.place.level):''}`:state.arrivals?.length?t(state.arrivals[0].name):nearest&&state.nearestPoi.distance<350?message`${nearest.name}附近`:t('长沙街头');
    $('district-name').textContent=!state.place&&nearest?.district?message`长沙 · ${nearest.district}`:t('长沙市');
    $('world-time').textContent=state.clock?.kind==='clock'?formatClockHour(state.clock.hour)+' · '+t(state.clock.phase):{day:t('白天'),sunset:t('黄昏'),night:t('夜晚')}[state.time]||t('白天');
    $('compass-direction').textContent=[t('北'),t('东北'),t('东'),t('东南'),t('南'),t('西南'),t('西'),t('西北')][((Math.round(state.yaw/(Math.PI/4))%8)+8)%8];
    const nearby=experience.nearby(state,data),tracked=experience.tracked(data,state);
    const trackedRow=tracked?{...tracked,...bearingTo(state,tracked.world)}:null;
    const goals=trackedRow?[trackedRow,...nearby.filter(g=>g.id!==tracked.id).slice(0,1)]:nearby.slice(0,2);
    const timeMode=state.time||'day';
    if(timeMode!==lastTime){lastTime=timeMode;selectedChapters.clear();}
    const guideState=getGuideState();
    const next=JSON.stringify([nearby.map(g=>[g.id,g.done,Math.round(g.distance/10),g.label]),data.trackedTarget,tracked?.id??null,Object.keys(data.photos),data.photoStamps,Object.keys(data.discoveries),Object.keys(data.encounters),Math.floor(data.distance/10),timeMode,guideState?.id,guideState?.status,[...selectedChapters.entries()]]);
    if(next!==signature){signature=next;
      $('tracked-goals').innerHTML=goals.map(g=>row(g,g.id===tracked?.id)).join('')||html`<li>打开地图，选择想去的地方。</li>`;
      $('task-list').innerHTML=nearby.map(g=>row(g,g.id===tracked?.id)).join('')||html`<li>附近暂无已登记看点，可在游览地图中选择目的地。</li>`;
      $('task-summary').textContent=tracked?message`正在关注：${goalTitle(tracked)} · 随时可以更换`:t('挑一个想看的地方，也可以直接自由行走。');
      $('journey-stats').innerHTML=html`<div><strong>${formatDistance(data.distance)}</strong><span>走过的路</span></div><div><strong>${message`${Object.keys(data.photos).length} 张`}</strong><span>留下的照片</span></div><div><strong>${message`${Object.keys(data.discoveries).length} 处`}</strong><span>到访地点</span></div><div><strong>${message`${Object.keys(data.encounters).length} 位`}</strong><span>街角相遇</span></div>`;
      const achieved=Object.values(data.discoveries).map(p=>{const n=narrativeById?.[p.id];return {stamp:n?.stamp||(p.name+t('足迹')),stampNote:n?.stampNote??''};});
      const stampWall=buildStampWallEntries(poiVisuals,Object.keys(data.discoveries)).filter(stamp=>!PHOTO_LOOKOUTS.some(goal=>goal.id===stamp.id));
      if(stampWall.length){
        $('travel-stamps').className='stamp-wall';
        $('travel-stamps').innerHTML=html`<p class="stamp-wall-heading">星城集章陈列墙 · 走近地标，点亮朱印</p>`+stampWall.map((stamp,index)=>html`<article class="stamp-wall-entry ${stamp.visited?'visited':'unvisited'} tilt-${index%3}"><span class="stamp-paper"><img src="/${escape(stamp.path)}" alt="${escape(t(stamp.name))}朱印" loading="lazy" decoding="async" width="128" height="128"></span><strong>${escape(t(stamp.name))}</strong><small>${stamp.visited?t('已盖章'):t('待盖章')}</small></article>`).join('');
      }else{
        $('travel-stamps').className='';
        $('travel-stamps').innerHTML=achieved.map(g=>`<span class="travel-stamp"${g.stampNote?` title="${escape(g.stampNote)}"`:''}>${escape(g.stamp)}${g.stampNote?`<small class="stamp-note">${escape(g.stampNote)}</small>`:''}</span>`).join('')||html`<p class="empty-note">喜欢的地方与照片，会成为这趟旅程的记录。</p>`;
      }
      $('travel-stamps').innerHTML+=html`<section class="photo-stamp-wall" aria-label="留影朱印"><h4 class="stamp-wall-heading">留影朱印</h4>${PHOTO_LOOKOUTS.map(goal=>{
        const stamped=data.photoStamps?.includes(goal.id),visual=resolvePoiStamp(poiVisuals,goal.id);
        return `<article class="stamp-wall-entry ${stamped?'visited':'unvisited'}" data-photo-stamp-id="${escape(goal.id)}"><span class="stamp-paper">${visual?`<img src="/${escape(visual.path)}" alt="" loading="lazy" decoding="async" width="128" height="128">`:`<span class="photo-stamp-seal">${escape(t(goal.stamp))}</span>`}</span><strong>${escape(t(goal.short))}</strong><small>${stamped?t('已盖章'):t('待盖章')}</small></article>`;
      }).join('')}</section>`;
      $('encounter-list').innerHTML=Object.values(data.encounters).map(e=>{
        const portrait=e.portraitPath?{path:e.portraitPath,name:e.name}:resolveNpcPortrait(pack6Art,e.roleKey||e.role||e.name,e.npcSeed??e.id);
        return `<article class="field-card encounter-card">${portrait?html`<div class="npc-portrait-frame"><img src="/${escape(portrait.path)}" alt="${escape(portrait.name||e.name)}立绘" width="58" height="58" loading="lazy" decoding="async"></div>`:''}<div class="encounter-body"><small>${escape(t(e.place))}</small><h3>${escape(t(e.name))}</h3><p>${escape(e.message)}</p>${e.greetingAudioPath?html`<button type="button" class="secondary encounter-voice-button" data-voice-path="${escape(e.greetingAudioPath)}">重听市民语音</button>`:''}</div></article>`;
      }).join('')||html`<p class="empty-note">路上遇见人时，可以聊聊、问方向，或邀请合影。</p>`;
      const subjects=Object.values(data.subjects),discoveries=Object.values(data.discoveries);
      $('guide-summary').textContent=message`${subjects.length} 个入镜建筑 · ${discoveries.length} 处足迹`;
      $('guide-subjects').innerHTML=subjects.map(s=>html`<article class="field-card"><small>镜头里的长沙</small><h3>${escape(t(subjectName(s)))}</h3><button class="secondary" data-photo-id="${escape(s.firstPhotoId)}">回看这张照片</button></article>`).join('')||html`<p class="empty-note">画面中清晰可见的建筑，会随保存的照片记在这里。人物与沿途风景也可以自由拍摄。</p>`;
      $('guide-places').innerHTML=discoveries.map(p=>{
        const n=narrativeById?.[p.id],photo=n?.photoGuide,timeLabel={day:t('晴日'),sunset:t('黄昏'),night:t('夜色')}[photo?.suggestedTime];
        const {chapters,active}=resolveHudGuide(p.id,timeMode,guideState),guide=active?.entry??null;
        const guideActive=guide&&guideState?.id===guide.id&&['loading','playing'].includes(guideState?.status);
        const guideExpanded=Boolean(guide&&((guideState?.id===guide.id&&guideState?.status==='unsupported')||selectedChapters.has(p.id)));
        const chapterTabs=chapters.length>1?html`<div class="guide-chapter-tabs" role="group" aria-label="导览章节">${chapters.map(c=>`<button type="button" class="guide-chapter-tab${c.chapter===active.chapter?' active':''}" data-guide-poi="${escape(p.id)}" data-guide-chapter="${escape(c.chapter)}" aria-pressed="${c.chapter===active.chapter?'true':'false'}">${escape(t(c.label))}</button>`).join('')}</div>`:'';
        const transcriptSummary=active?.entry?.language==='en'?t('查看英文导览词'):t('查看导览词');
        const transcriptLang=active?.entry?.language==='en'?' lang="en"':'';
        const postcard=resolvePoiPostcard(poiVisuals,p.id);
        const guideButtonLabel=guide?(chapters.length>1?message`${guideActive?'停止':'收听'}${active.label}语音导览（约 ${guideDurationSeconds(guide)} 秒）`:message`${guideActive?'停止':'收听'}语音导览（约 ${guideDurationSeconds(guide)} 秒）`):'';
        return html`<article class="field-card guide-place-card">${postcard?html`<img class="guide-place-postcard" src="/${escape(postcard.path)}" alt="${escape(t(postcard.name))}明信片缩略图" loading="lazy" decoding="async" width="${Number(postcard.width)||640}" height="${Number(postcard.height)||426}">`:''}<small>已到访</small><h3>${escape(t(p.name))}</h3>${n?.culturalIntro?`<p class="guide-narrative">${escape(n.culturalIntro)}</p>`:''}${photo?.framing?html`<p class="guide-narrative">摄影看点 · ${escape(photo.framing)}${timeLabel?message` · 建议${timeLabel}`:''}</p>`:''}${guide?html`${chapterTabs}<button class="secondary guide-audio-button" data-guide-poi="${escape(p.id)}" data-guide-id="${escape(guide.id)}">${escape(guideButtonLabel)}</button><details class="guide-transcript"${guideExpanded?' open':''}><summary>${transcriptSummary}</summary><p${transcriptLang}>${escape(guide.transcript)}</p></details>`:''}${n?.stampNote?`<small class="stamp-note">${escape(n.stampNote)}</small>`:''}</article>`;
      }).join('')||html`<p class="empty-note">走近并停留，留下自己的足迹。</p>`;
    }
    $('target-bearing').hidden=!trackedRow;
    if(trackedRow)$('target-bearing').textContent=`${trackedRow.done?t('✓ 已记录'):t(trackedRow.label)} · ${t(trackedRow.short)} · ${formatDistance(trackedRow.distance)}`;
    if (!document.hidden && !$("minimap-button").hidden) drawMinimap(state,data);
  }
  function drawMinimap(state, data) {
    const canvas = $('mini-map'), size = canvas.clientWidth||196, dpr = Math.min(devicePixelRatio || 1, 2), scale = size / 440;
    const pixels=Math.round(size*dpr), padding=16, extent=size+2*padding;
    const grid=padding/scale, cx=Math.round(state.x/grid)*grid, cz=Math.round(state.z/grid)*grid;
    const baseKey=[size,dpr,cx,cz,world.getLocalMapRevision()].join('/');
    const route=getRoute(),trail=getTrail(),routePoints=route?.reachable?route.points:null;
    const xy=mapProjection(state.x,state.z,scale,size,size);
    const goal=experience.tracked(data);
    let goalPoint=null;
    if(goal){const [gx,gy]=xy(goal.world.x,goal.world.z);const dx=gx-size/2,dy=gy-size/2;
      const ratio=Math.min(1,(size/2-12)/Math.max(Math.abs(dx),Math.abs(dy),1));
      goalPoint=[size/2+dx*ratio,size/2+dy*ratio];}
    const protectedRects=[centeredMapRect(size/2,size/2,24,24),{x:size-60,y:size-20,width:56,height:16},{x:4,y:3,width:20,height:18}];
    if(goalPoint)protectedRects.push(centeredMapRect(...goalPoint,18,18));
    const marker=layoutNextStop(route,getJourney().exploration?.current(),data.explorationV1?.active,xy,size,protectedRects);
    updateNextStopLabel($('mini-next-stop'),marker);
    const npcs=world.getNpcMapPositions().filter(n=>Math.abs(n.x-state.x)<220&&Math.abs(n.z-state.z)<220);
    const frameKey=JSON.stringify([baseKey,state.x,state.z,state.yaw,trail?.revision,data.trackedTarget,
      Object.keys(data.discoveries),npcs,marker]);
    if(frameKey===miniFrameKey && miniSegmentsKey[0]===routePoints)return;
    miniFrameKey=frameKey;
    if(!miniBase||miniBaseKey!==baseKey){
      miniBaseKey=baseKey;
      miniBase??=document.createElement('canvas');
      miniBase.width=Math.ceil(extent*dpr);miniBase.height=Math.ceil(extent*dpr);
      const c=miniBase.getContext('2d'),xy=mapProjection(cx,cz,scale,extent,extent);
      c.setTransform(dpr,0,0,dpr,0,0);c.fillStyle='#a8b58b';c.fillRect(0,0,extent,extent);
      function path(points, close = false) { c.beginPath();points.forEach((p, i) => { const q = Array.isArray(p) ? xy(p[0], p[1]) : xy(p.x, p.z);i ? c.lineTo(...q) : c.moveTo(...q); });if (close) c.closePath(); }
      const local = world.getLocalMap();
      for (const water of local.water) { path(water.polygon, true);for (const hole of water.holes || []) { const q = xy(...hole[0]);c.moveTo(...q);hole.slice(1).forEach((p) => c.lineTo(...xy(...p)));c.closePath(); }c.fillStyle = '#73aeb6';c.fill('evenodd'); }
      for(const ground of COMPOUND_DRY_GROUND){path(ground.polygon,true);for(const hole of ground.holes??[]){c.moveTo(...xy(...hole[0]));hole.slice(1).forEach(p=>c.lineTo(...xy(...p)));c.closePath();}c.fillStyle='#a8b58b';c.fill('evenodd');}
      for(const area of local.areas??[]){path(area.polygon,true);for(const hole of area.holes??[]){c.moveTo(...xy(...hole[0]));hole.slice(1).forEach(p=>c.lineTo(...xy(...p)));c.closePath();}c.fillStyle='#ded6bc';c.fill('evenodd');}
      for (const road of local.roads) { path(road.points);c.lineWidth = Math.max(1.3, Math.min(14, road.width * scale));c.lineCap = 'round';c.strokeStyle = road.tunnel ? '#adb1a0' : '#ded6bc';c.stroke(); }
      for (const b of local.buildings) { path(b.polygon, true);for (const hole of b.holes || []) { c.moveTo(...xy(...hole[0]));hole.slice(1).forEach((p) => c.lineTo(...xy(...p)));c.closePath(); }c.fillStyle = '#8c9691';c.fill('evenodd');c.strokeStyle = '#6d7d77';c.lineWidth = .7;c.stroke(); }
    }
    if(canvas.width!==pixels||canvas.height!==pixels){canvas.width=pixels;canvas.height=pixels;}
    const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);
    c.drawImage(miniBase,-padding+(cx-state.x)*scale,-padding+(cz-state.z)*scale,miniBase.width/dpr,miniBase.height/dpr);
    const segmentKey=[routePoints,trail?.revision,state.x,state.z,size];
    if(segmentKey.some((value,i)=>value!==miniSegmentsKey[i])){
      miniSegmentsKey=segmentKey;
      miniRoute=visibleMapSegments(routePoints??[],xy,size,size);
      miniTrail=visibleMapSegments(trail?.points()??[],xy,size,size);
    }
    drawMapNavigation(c,miniRoute,miniTrail);
    for (const poi of pois) {
      if (!poi.world) continue;const [x, y] = xy(poi.world.x, poi.world.z);if (x < 8 || y < 8 || x > size - 8 || y > size - 8) continue;
      c.fillStyle = data.discoveries[poi.id] ? '#f3cb68' : '#f5edda';c.fillRect(x - 3, y - 3, 6, 6);c.strokeStyle = '#384947';c.strokeRect(x - 3, y - 3, 6, 6);
    }
    if(marker)protectedRects.push(centeredMapRect(marker.x,marker.y,24,24));
    const protectedSegments=miniRoute;
    drawMetroMarkers(c,layoutMetroMarkers(SURFACE_METRO_EXITS,{project:xy,width:size,height:size,protectedRects,protectedSegments}),{width:size,height:size,font:canvasFont(10,700)});
    if(goalPoint){c.save();c.translate(...goalPoint);c.rotate(Math.PI/4);
      c.fillStyle='#ffd56c';c.fillRect(-4,-4,8,8);c.strokeStyle='#242a31';c.strokeRect(-4,-4,8,8);c.restore();}
    for (const n of npcs) { const [x, y] = xy(n.x, n.z);if (x > 2 && y > 2 && x < size - 2 && y < size - 2) { c.fillStyle = '#765348';c.fillRect(x - 1, y - 1, 3, 3); } }
    c.save();c.translate(size / 2, size / 2);c.rotate(state.yaw);c.beginPath();c.moveTo(0, -9);c.lineTo(6, 7);c.lineTo(0, 3);c.lineTo(-6, 7);c.closePath();c.fillStyle = '#fff9e6';c.fill();c.strokeStyle = '#283a38';c.lineWidth = 2;c.stroke();c.restore();
    c.fillStyle = '#253b37';c.font = canvasFont(12,700);c.fillText(t('北'), 9, 17);c.fillStyle = '#f5eccc';c.fillRect(size - 57, size - 17, 50, 11);c.fillStyle = '#354740';c.font = canvasFont(10);c.fillText(t('100米'), size - 52, size - 8);
    if(marker)drawNextStop(c,marker);
  }
  function setPoiVisuals(value){poiVisuals=value;signature='';if(world&&getJourney())update(world.getState());}
  function setPack6Art(value){pack6Art=value;signature='';if(world&&getJourney())update(world.getState());}
  function setArrivalBanner(event){
    const banner=$('arrival-banner');
    const message=event?`${event.kind==='discovery'?t('到访'):t('进入')} · ${t(event.name)}`:'';
    banner.hidden=!event;
    if(banner.textContent!==message)banner.textContent=message;
  }
  return {update,setPoiVisuals,setPack6Art,setArrivalBanner,
    resetLocale(){signature=miniFrameKey='';selectedChapters.clear();},
    dispose(){
      listeners.abort();miniBase=null;miniRoute=[];miniTrail=[];
      const canvas=$('mini-map');canvas.width=canvas.height=0;
      updateNextStopLabel($('mini-next-stop'),null);
    },
  };
}

export function completionReceiptText(receipt) {
  if (receipt.kind==='photo') return {
    title:t('地标留影集齐了'),
    detail:message`已收集 ${PHOTO_LOOKOUTS.length}/${PHOTO_LOOKOUTS.length} 枚地标留影朱印`,
  };
  const itinerary=ITINERARIES.find(item=>item.id===receipt.id);
  return {
    title:message`已完成：${itinerary.title}`,
    detail:message`已打卡 ${itinerary.stops.length}/${itinerary.stops.length} 站`,
  };
}

export function renderPassport({ledger,progress,milestones,photoCollection}) {
  const button=(action,label,{value='',disabled=false}={}) =>
    `<button type="button" class="secondary" data-passport="${action}" data-value="${escape(value)}" ${disabled?'disabled':''}>${escape(label)}</button>`;
  const {active,completed}=progress;
  const receipts=ITINERARIES.filter(item=>completed[item.id]).map(({id})=>({kind:'itinerary',id,...completed[id]}));
  if(photoCollection)receipts.push({kind:'photo',...photoCollection});
  $('passport-completions').hidden=!receipts.length;
  $('passport-receipts').innerHTML=receipts.map(receipt=>{
    const {title,detail}=completionReceiptText(receipt);
    const date=receipt.at?new Intl.DateTimeFormat(getLocale(),{dateStyle:'medium'}).format(new Date(receipt.at)):null;
    return `<li data-completion="${receipt.id??'photo'}"><strong>${escape(title)}</strong><small>${escape(detail)}${date?` · <time datetime="${escape(receipt.at)}">${escape(date)}</time>`:''}</small></li>`;
  }).join('');
  $('passport-summary').textContent=message`本版收录 ${ledger.total} 处 · 位置待核 ${ledger.pending} 处`;
  $('passport-districts').innerHTML=ledger.rows.map(row=>{
    const details=message`到访 ${row.visited}/${row.total} · 位置待核 ${row.pending}${row.children?message` · ${row.children} 个子地点`:''}${row.walked?t(' · 已留足迹'):''}`;
    return `<li>${row.open?button('district',t(row.name),{value:row.name}):escape(t(row.name))} <small>${row.open?details:t('当前版本未开放')}</small></li>`;
  }).join('');
  $('passport-discoveries').textContent=ledger.alongWay.map(place=>t(place.name)).join(getLocale()==='en'?', ':'、')||t('暂无记录');
  const theme=ITINERARIES.find(item=>item.id===active?.id);
  const controls=theme?[
    button('go',t('前往本站'),{disabled:!active.order[active.index]||Boolean(active.receipts[active.order[active.index]])}),
    button('next',t('下一站'),{disabled:!active.order[active.index]}),
    button('pause',t('暂停'),{disabled:active.paused}),
    button('end',t('结束')),
    ...(!active.order[active.index]&&active.order.some(key=>!active.receipts[key])?[button('retry',t('重访跳过站点'))]:[]),
  ].join(''):'';
  $('passport-itineraries').innerHTML=theme?`<h4>${escape(t(theme.title))}${active.paused&&active.order[active.index]?t(' · 已暂停'):''}</h4><div class="passport-actions">${controls}</div><ol>${active.order.map((key,i)=>{
    const stop=theme.stops.find(item=>item.key===key);
    const status=active.receipts[key]?t('已到达'):i<active.index?t('已跳过'):i===active.index?t('本站'):t('待游览');
    return `<li>${escape(t(stop.name))} <small>${status}</small>${i>active.index?` ${button('up',t('上移'),{value:key,disabled:i===active.index+1})} ${button('down',t('下移'),{value:key,disabled:i===active.order.length-1})}`:''}</li>`;
  }).join('')}</ol>`:ITINERARIES.map(item=>button('start',message`${item.title} · ${item.stops.length} 站${completed[item.id]?t(' · 已完成'):''}`,{value:item.id})).join(' ');
  $('passport-milestones').innerHTML=milestones.map(goal=>
    `<li><strong>${escape(t(goal.title))}</strong> <span>${goal.done?'✓ ':''}${goal.progress}/${goal.target}</span><small>${escape(t(goal.detail))}</small></li>`).join('');
}
