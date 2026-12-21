import {computeUndergroundMapView,measureUndergroundMapBadge,drawUndergroundMapLayer,layoutUndergroundExitLabels,layoutMapPlaces,drawUndergroundMapBadge,formatMapScaleText} from './game-hud.mjs';
import {mapProjection,visibleMapSegments,drawMapNavigation} from './map-navigation.mjs';
import {COMPOUND_DRY_GROUND} from './scenic-compounds.mjs';
import {canvasFont} from './typography.mjs';
import {t} from './i18n.mjs';
import {hasMapPosition} from './city-experience.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import {drawMetroMarkers} from './metro-map-layer.mjs';

export function createMapController(ui){
const {mapView,undergroundMapFocus,visible,$}=ui;
let needsResetOnPaint=false,zeroRectRetries=0,mapLoadState='idle';

function getStatusEl(){
 const canvas=$('city-map');
 const host=canvas?.parentElement;
 if(!host||typeof document==='undefined'||typeof document.createElement!=='function')return null;
 let el=host.querySelector?.('#map-status')??null;
 if(!el){
  el=document.createElement('div');
  el.id='map-status';
  el.className='map-status';
  el.setAttribute('role','status');
  el.setAttribute('aria-live','polite');
  el.hidden=true;
  host.appendChild(el);
 }
 return el;
}

function setMapStatus(state,message=''){
 mapLoadState=state;
 const el=getStatusEl();
 if(!el)return;
 el.dataset.state=state;
 if(state==='ready'||state==='idle'){
  el.hidden=true;
  el.replaceChildren?.();
  return;
 }
 el.hidden=false;
 const text=document.createElement('span');
 text.className='map-status-text';
 if(state==='loading'){
  const dot=document.createElement('span');
  dot.className='map-status-spinner';
  dot.setAttribute('aria-hidden','true');
  text.textContent=message||t('正在加载长沙城市底图…');
  el.replaceChildren(dot,text);
  return;
 }
 text.textContent=message?`${t('地图底图加载失败')}：${message}`:t('地图底图加载失败，请检查网络后重试。');
 const retry=document.createElement('button');
 retry.type='button';
 retry.className='map-status-retry';
 retry.textContent=t('重试加载');
 retry.onclick=()=>{
  if(typeof ui.retryMap==='function')void ui.retryMap();
  else void ensureMap().catch(()=>{});
 };
 el.replaceChildren(text,retry);
}

async function ensureMap(){
 if(!ui.mapData){setMapStatus('loading');drawMap();}
 if(!ui.mapPromise)ui.mapPromise=ui.loadJson('/data/map.json').then(value=>{
  ui.mapData=value;
  resetMap();
  return value;
 }).catch(e=>{
  ui.mapPromise=null;
  setMapStatus('error',e?.message||'');
  throw e;
 });
 return ui.mapPromise;
}

function resetMap(){const b=ui.mapData?.bounds??ui.manifest.bounds;mapView.cx=(b.minX+b.maxX)/2;mapView.cz=(b.minZ+b.maxZ)/2;const rect=$('city-map').getBoundingClientRect();needsResetOnPaint=!rect.width||!rect.height;mapView.scale=Math.min((rect.width||800)/(b.maxX-b.minX),(rect.height||500)/(b.maxZ-b.minZ))*.85;drawMap();}

function syncUndergroundMapFocus(underground=typeof ui.world?.getWuyiUndergroundMap==='function'?ui.world.getWuyiUndergroundMap():null){
 const restored=undergroundMapFocus.sync(underground,mapView);
 if(restored&&visible('map-panel'))drawMap();
 return Boolean(restored);
}

function focusUndergroundMap(underground=typeof ui.world?.getWuyiUndergroundMap==='function'?ui.world.getWuyiUndergroundMap():null){
 const rect=$('city-map').getBoundingClientRect();
 const view=computeUndergroundMapView(underground,rect.width||800,rect.height||500);
 if(!view)return false;
 const surfaceSnapshot={cx:mapView.cx,cz:mapView.cz,scale:mapView.scale};
 mapView.cx=view.cx;mapView.cz=view.cz;mapView.scale=view.scale;
 undergroundMapFocus.markFocused(surfaceSnapshot);
 return true;
}

function stopMapDrawing(){
 if(ui.mapFrame)cancelAnimationFrame(ui.mapFrame);
 ui.mapFrame=0;mapView.drag=false;
}

function drawMap(){
 if(!ui.mapFrame&&!ui.appSuspended&&!document.hidden&&visible('map-panel'))ui.mapFrame=requestAnimationFrame(()=>{
   ui.mapFrame=0;paintMap();
 });
}

function paintPlaceholderMap(canvas,w,h,dpr){
 const c=canvas.getContext?.('2d');
 if(!c)return;
 c.setTransform(dpr,0,0,dpr,0,0);
 c.fillStyle='#e7ecdb';
 c.fillRect(0,0,w,h);
 c.strokeStyle='#d4ddc5';
 c.lineWidth=1;
 const step=48;
 c.beginPath();
 for(let x=step;x<w;x+=step){c.moveTo(x,0);c.lineTo(x,h);}
 for(let y=step;y<h;y+=step){c.moveTo(0,y);c.lineTo(w,y);}
 c.stroke();
}

function paintMap(){
 if(!visible('map-panel')||document.hidden||ui.appSuspended)return;
 const canvas=$('city-map'),rect=canvas.getBoundingClientRect(),dpr=Math.min(typeof devicePixelRatio==='number'?devicePixelRatio:1,2),w=rect.width,h=rect.height;
 if(!w||!h){
  if(zeroRectRetries<8){zeroRectRetries++;drawMap();}
  return;
 }
 zeroRectRetries=0;
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
 if(!ui.mapData){
  paintPlaceholderMap(canvas,w,h,dpr);
  if(mapLoadState!=='error')setMapStatus('loading');
  return;
 }
 if(needsResetOnPaint){
  needsResetOnPaint=false;
  const b=ui.mapData?.bounds??ui.manifest.bounds;
  mapView.cx=(b.minX+b.maxX)/2;mapView.cz=(b.minZ+b.maxZ)/2;
  mapView.scale=Math.min(w/(b.maxX-b.minX),h/(b.maxZ-b.minZ))*.85;
 }
 const xy=mapProjection(mapView.cx,mapView.cz,mapView.scale,w,h);
 const path=(ctx,points)=>{if(!points?.length)return;ctx.beginPath();points.forEach((p,i)=>{const q=xy(Array.isArray(p)?p[0]:p.x,Array.isArray(p)?p[1]:p.z);i?ctx.lineTo(...q):ctx.moveTo(...q);});};
 const elevatedAreas=ui.world.getPublicElevatedAreaMap(),signature=[w,h,dpr,mapView.cx,mapView.cz,mapView.scale,...elevatedAreas.map(a=>a.sourceKey).sort()].join('/');
 if(!ui.mapBase||signature!==ui.mapBaseSignature){
  ui.mapBaseSignature=signature;ui.mapBase=document.createElement('canvas');ui.mapBase.width=canvas.width;ui.mapBase.height=canvas.height;
  const c=ui.mapBase.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.fillStyle='#e7ecdb';c.fillRect(0,0,w,h);
  c.lineWidth=1;c.strokeStyle='#cbd5be';
  for(const ring of ui.mapData.boundary||[]){path(c,ring);c.closePath();c.fillStyle='#f1f2e5';c.fill();c.stroke();}
  c.fillStyle='#acc9c5';
  for(const water of ui.mapData.water||[]){path(c,water.polygon);c.closePath();for(const ring of water.holes||[]){ring.forEach((p,i)=>{const q=xy(p[0],p[1]);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}c.fill('evenodd');}
  for(const ground of COMPOUND_DRY_GROUND){path(c,ground.polygon);c.closePath();for(const ring of ground.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}c.fillStyle='#c6d5b2';c.fill('evenodd');}
  if(mapView.scale>=.007)for(const areas of Object.values(ui.publicAreaCatalog?.chunks??{}))for(const area of areas){path(c,area.polygon);c.closePath();for(const ring of area.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}c.fillStyle='#d9d8c4';c.fill('evenodd');}
  if(mapView.scale>=.007)for(const area of elevatedAreas){path(c,area.polygon);c.closePath();for(const ring of area.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}c.fillStyle='#d9d8c4';c.fill('evenodd');}
  const publicAreaIds=new Set([...(ui.publicAreaCatalog?.areaIds??[]),...elevatedAreas.map(a=>String(a.id))]);
  for(const road of ui.mapData.roads||[]){
   if(publicAreaIds.has(String(road.id)))continue;
   if(mapView.scale<.007&&!['motorway','trunk','primary','secondary'].includes(road.kind))continue;
   if(mapView.scale<.025&&!['motorway','trunk','primary','secondary','tertiary','unclassified'].includes(road.kind))continue;
   c.strokeStyle=['primary','secondary','trunk'].includes(road.kind)?'#c2bca3':'#d2d5c2';c.lineWidth=['primary','secondary'].includes(road.kind)?1.2:.6;path(c,road.points);c.stroke();
  }
 }
 const {mapBase}=ui;
 const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.drawImage(mapBase,0,0,w,h);
 const scenic=ui.world.getScenicRoutes().find(a=>a.poiId===ui.selectedPoi?.id||a.objectId===ui.selectedPoi?.objectId);
 const state=ui.world.getMapPose(),[px,py]=xy(state.x,state.z);
 const protectedRects=[{x:px-10,y:py-11,width:67,height:22},{x:w-95,y:h-34,width:84,height:24}];

 let legendBottom=0;
 for(const id of ['map-metro-legend','map-zoom-controls','map-navigation-legend']){
  const box=$(id).getBoundingClientRect();
  const local={x:box.left-rect.left,y:box.top-rect.top,width:box.width,height:box.height};
  protectedRects.push(local);
  if(id==='map-navigation-legend'&&box.height>0)legendBottom=Math.max(legendBottom,local.y+local.height);
 }
 const routeSegments=visibleMapSegments(ui.route?.reachable?ui.route.points??[]:[],xy,w,h);
 const trailSegments=visibleMapSegments(ui.trail.points(),xy,w,h);
 const underground=typeof ui.world.getWuyiUndergroundMap==='function'?ui.world.getWuyiUndergroundMap():null;
 const undergroundActive=Boolean(underground?.level&&underground.passages?.length);
 if(!undergroundActive&&ui.selectedMetro?.underground){ui.selectedMetro=null;$('poi-detail').hidden=true;}
 const undergroundBadgeY=Math.max(48,Math.ceil(legendBottom+8));
 const undergroundBadgeRect=undergroundActive?measureUndergroundMapBadge(c,underground,{x:12,y:undergroundBadgeY,width:w,font:canvasFont(11,700)}):null;
 if(undergroundBadgeRect)protectedRects.push(undergroundBadgeRect);
 if(undergroundActive)drawUndergroundMapLayer(c,underground,{project:xy,width:w,height:h,font:canvasFont(10,700),exits:false});
 drawMapNavigation(c,routeSegments,trailSegments);
 ui.mapMarkers=undergroundBadgeRect?[{rect:undergroundBadgeRect,underground:true}]:[];
 if(scenic)for(const leg of scenic.legs){
  path(c,leg.points.map(p=>[p[0],p[2]]));c.setLineDash([5,4]);c.lineWidth=2;c.strokeStyle='#4d7862';c.stroke();c.setLineDash([]);
 }
 const itineraryStop=ui.journey.exploration.current();
 const stops=(scenic?.stops??[]).map((stop,i)=>({
  id:String(i+1),point:stop.world,stop:{id:scenic.poiId,name:stop.name,world:stop.world,objectId:scenic.objectId,
   scenicAreaId:scenic.id,destinationAnchorId:scenic.id+':'+stop.id+':arrival'},
 }));
 if(itineraryStop){
  const existing=stops.findIndex(item=>item.stop.destinationAnchorId===itineraryStop.key);
  if(existing>=0)stops.splice(existing,1);
  stops.push({id:'current-stop',label:t('本站'),point:itineraryStop.destination.world,stop:itineraryStop.destination,itinerary:true});
 }
 const selected=hasMapPosition(ui.selectedPoi)?[{id:'selected',label:t(ui.selectedPoi.name),point:ui.selectedPoi.world,place:ui.selectedPoi}]:[];
 const exits=SURFACE_METRO_EXITS.map(exit=>({id:'M'+exit.id,point:exit,exit}));
 const special=[...selected,...stops,...exits];
 const layout=layoutUndergroundExitLabels(special,{project:xy,width:w,height:h,protectedRects});
 for(const marker of layout){
  const item=special.find(entry=>entry.id===marker.id);
  const hit={...marker,...item};
  ui.mapMarkers.push(hit);protectedRects.push(hit.rect);
 }
 const surface=ui.mapMarkers.filter(marker=>marker.exit&&!marker.underground);
 drawMetroMarkers(c,surface,{width:w,height:h,font:canvasFont(10,700)});
 c.beginPath();c.arc(px,py,7,0,Math.PI*2);c.fillStyle='#375d3e';c.fill();c.strokeStyle='#fff';c.lineWidth=2;c.stroke();
 c.save();c.translate(px,py);c.rotate(state.yaw);c.beginPath();c.moveTo(0,-5);c.lineTo(3,3);c.lineTo(0,1);c.lineTo(-3,3);c.closePath();c.fillStyle='#fff';c.fill();c.restore();
 c.font=canvasFont(10);c.fillStyle='#45653d';c.fillText(t('我在这里'),px+11,py+4);
 if(undergroundActive)drawUndergroundMapLayer(c,underground,{project:xy,width:w,height:h,font:canvasFont(10,700),protectedRects,passages:false,
  onExitLayout:layouts=>{for(const marker of layouts){
   const exit=underground.exits.find(item=>item.id===marker.id);
   ui.mapMarkers.push({...marker,exit,underground:true});protectedRects.push(marker.rect);
  }},
 });
 const places=layoutMapPlaces(ui.filteredPois(),{project:xy,width:w,height:h,scale:mapView.scale,selectedId:ui.selectedPoi?.id,protectedRects});
 for(const marker of places){
  const {rect,radius}=marker,x=rect.x+radius,y=rect.y+radius,cluster=marker.places.length>1;
  const p=marker.places[0],stamped=ui.visited.has(p.visitPoiId??p.id)||ui.visited.has(p.id);
  if(x!==marker.x||y!==marker.y){
   c.beginPath();c.moveTo(marker.x,marker.y);c.lineTo(x,y);c.strokeStyle='#425f3e';c.lineWidth=1;c.stroke();
  }
  c.beginPath();c.arc(x,y,cluster?radius:5,0,Math.PI*2);c.fillStyle=cluster||stamped?'#425f3e':'#f1f2e5';c.fill();c.strokeStyle='#425f3e';c.lineWidth=1.5;c.stroke();
  if(cluster||stamped){
   c.save();c.font=canvasFont(10,700);c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fffdf0';
   c.fillText(cluster?String(marker.places.length):'✓',x,y);c.restore();
  }
  ui.mapMarkers.push(marker);
 }
 for(const {anchor,rect,label,place,stop} of ui.mapMarkers){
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
 setMapStatus('ready');
}
return {ensureMap,resetMap,syncUndergroundMapFocus,focusUndergroundMap,stopMapDrawing,drawMap,setMapStatus};
}
