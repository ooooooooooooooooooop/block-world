import {resolvePoiGuideChapters,pickDefaultGuideChapter,guideDurationSeconds} from './audio-guide-v2.mjs';
import {getLocale,preferredGuide,t,message} from './i18n.mjs';
import {resolveRouteBanner} from './city-stories.mjs';

export function createGuideController(ui){
const {$}=ui;
function audioGuideFor(id,timeMode=ui.currentTime){
 const chapters=resolvePoiGuideChapters(ui.audioGuidesV2,ui.audioGuides,id,getLocale()==='en'?ui.audioGuidesEn:null);
 return (preferredGuide(chapters)||pickDefaultGuideChapter(chapters,timeMode))?.entry??null;
}

function guideDuration(entry){return guideDurationSeconds(entry);}

function playAudioGuide(entry){
 const title=getLocale()==='en'?t(entry.name||entry.title):entry.title||entry.name;
 return ui.audio.playGuide({id:entry.id,url:'/'+entry.audioPath,title,transcript:entry.transcript});
}

function toggleAudioGuide(entry){
 if(!entry||!ui.audio)return Promise.resolve(false);
 const current=ui.audio.guideState();if(current.id===entry.id&&['loading','playing'].includes(current.status)){ui.audio.stopGuide();return Promise.resolve(true);}
 return playAudioGuide(entry);
}

function toggleRadioEpisode(routeItem,episode){
 if(!episode||!ui.audio)return Promise.resolve(false);
 const current=ui.audio.radioState();
 if(current.key===episode.key&&['loading','playing'].includes(current.status)){ui.audio.stopRadio();return Promise.resolve(true);}
 return ui.audio.playRadioEpisode({...episode,routeId:routeItem.routeId,title:message`${routeItem.title} · 第${episode.episodeNumber||''}集 ${episode.title}`});
}

function syncGuidePlayer(){
 const guideState=ui.audio?.guideState()??{status:'idle'};
 const radioState=ui.audio?.radioState()??{status:'idle'};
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

function syncWalkRadioButtons(){
 const state=ui.audio?.radioState()??{status:'idle'};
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
 const hasZh=Boolean(ui.walkStories?.routes?.length),hasEn=Boolean(ui.walkStoriesEn?.routes?.length);
 if(!hasZh&&!hasEn){section.hidden=true;return;}
 if(ui.walkRadioLang==='en'&&!hasEn)ui.walkRadioLang='zh';
 if(ui.walkRadioLang==='zh'&&!hasZh)ui.walkRadioLang='en';
 const activeStories=ui.walkRadioLang==='en'?ui.walkStoriesEn:ui.walkStories;
 const routes=activeStories?.routes??[];
 if(!routes.length){section.hidden=true;return;}
 list.replaceChildren();
 if(hasZh&&hasEn){
  const switcher=document.createElement('div');switcher.className='walk-radio-lang-tabs';
  for(const [lang,label] of [['zh',t('中文电台')],['en','EN Radio']]){
   const btn=document.createElement('button');btn.type='button';
   btn.className=ui.walkRadioLang===lang?'primary':'secondary';
   btn.dataset.radioLang=lang;btn.textContent=label;
   btn.onclick=()=>{if(ui.walkRadioLang!==lang){ui.walkRadioLang=lang;renderWalkRadioSection();}};
   switcher.append(btn);
  }
  list.append(switcher);
 }
 const poiById=new Map(ui.pois.map(p=>[p.id,p]));
 for(const [routeIndex,routeItem] of routes.entries()){
  const card=document.createElement('article');card.className='walk-radio-card';
  const head=document.createElement('div');head.className='walk-radio-head';
  const banner=routeItem.scenicAreaId?resolveRouteBanner(ui.pack6Art,routeItem.scenicAreaId):null;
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
  goBtn.onclick=()=>{if(firstPoi)void ui.planRoute(firstPoi,{walk:true});else ui.toast(t('该漫游线首个地标暂未定位。'));};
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
 if(!ui.selectedPoi||!ui.visible('map-panel'))return;
 const current=ui.audio?.guideState()??{status:'idle'};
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
 const {audioGuidesV2,audioGuides,audioGuidesEn}=ui;
 const chapters=resolvePoiGuideChapters(audioGuidesV2,audioGuides,poiId,audioGuidesEn);if(!chapters.length)return;
 const current=ui.audio.guideState();
 let activeChapter=chapters.find(c=>c.entry.id===current.id&&current.status!=='idle')||preferredGuide(chapters)||pickDefaultGuideChapter(chapters,ui.currentTime)||chapters[0];
 const section=document.createElement('div');section.className='poi-audio-guide';
 const multi=chapters.length>1;
 const tabButtons=[];
 const button=document.createElement('button');button.type='button';button.className='secondary guide-play-button';
 const details=document.createElement('details'),summary=document.createElement('summary'),transcript=document.createElement('p');
 summary.textContent=t('查看导览词');details.append(summary,transcript);
 const renderChapter=()=>{
  const entry=activeChapter.entry,state=ui.audio.guideState(),playing=state.id===entry.id&&['loading','playing'].includes(state.status);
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
    const state=ui.audio.guideState();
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
return {audioGuideFor,guideDuration,playAudioGuide,toggleAudioGuide,syncGuidePlayer,syncWalkRadioButtons,renderWalkRadioSection,syncPoiAudioGuideUi,appendPoiAudioGuide};
}
