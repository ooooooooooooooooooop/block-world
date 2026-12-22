import {computeUndergroundMapView,measureUndergroundMapBadge,drawUndergroundMapLayer,layoutUndergroundExitLabels,layoutMapPlaces,drawUndergroundMapBadge,formatMapScaleText} from './game-hud.mjs';
import {mapProjection,visibleMapSegments,drawMapNavigation} from './map-navigation.mjs';
import {COMPOUND_DRY_GROUND} from './scenic-compounds.mjs';
import {canvasFont} from './typography.mjs';
import {t,getLocale} from './i18n.mjs';
import {hasMapPosition} from './city-experience.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import {drawMetroMarkers,layoutMetroMarkers} from './metro-map-layer.mjs';

export const MAP_TOUCH_HIT_SIZE = 44;

export const MAP_CATEGORY_META = Object.freeze({
  food: { id: 'food', label: '餐饮', color: '#d46331', stroke: '#ffffff' },
  work: { id: 'work', label: '工作', color: '#c4831b', stroke: '#ffffff' },
  transit: { id: 'transit', label: '交通', color: '#2464a3', stroke: '#ffffff' },
  shop: { id: 'shop', label: '商店', color: '#784ca8', stroke: '#ffffff' },
  leisure: { id: 'leisure', label: '休闲', color: '#2d7d62', stroke: '#ffffff' },
});

const FOOD_PATTERN = /茶|饮|餐|粉|菜|食|咖啡|小吃|夜市|酒|馆子|臭豆腐|坡子街|美食|摊|饭|面|火锅|烧烤|tea|cafe|food|drink|snack|restaurant/i;
const WORK_PATTERN = /配送|跑腿|快递|驿站|收购|鱼市|码头|工坊|写字楼|金融|中心|广场|政务|产业|园区|办公|work|delivery|market|office|station/i;
const TRANSIT_PATTERN = /地铁|车站|高铁|火车|客运|渡口|码头|公交|桥梁|大桥|站$|出入口|路口|metro|transit|ferry|bridge|exit|bus/i;
const SHOP_PATTERN = /商|店|百货|购物|车行|租车|超市|市场|步行街|街区|古镇|老街|文创|mall|shop|store|dealer|street|plaza/i;

export function classifyMapPlaceCategory(place) {
  if (!place || typeof place !== 'object') return 'leisure';
  const explicit = String(place.mapCategory ?? place.venueKind ?? '').toLowerCase();
  if (explicit && Object.hasOwn(MAP_CATEGORY_META, explicit)) return explicit;
  const text = `${place.category ?? ''} ${place.name ?? ''} ${place.grade ?? ''}`;
  if (TRANSIT_PATTERN.test(text)) return 'transit';
  if (FOOD_PATTERN.test(text)) return 'food';
  if (SHOP_PATTERN.test(text)) return 'shop';
  if (WORK_PATTERN.test(text) && !/公园|景区|山|湖|洲|寺|故居|博物馆|纪念|遗址|美术馆/.test(text)) return 'work';
  return 'leisure';
}

export function buildHitRect(cx, cy, minSize = MAP_TOUCH_HIT_SIZE) {
  const size = Math.max(MAP_TOUCH_HIT_SIZE, Number(minSize) || MAP_TOUCH_HIT_SIZE);
  return { x: cx - size / 2, y: cy - size / 2, width: size, height: size };
}

export function createLabelCollisionGrid(width, height, cellSize = 16) {
  const safeCell = Math.max(8, cellSize);
  const cols = Math.max(1, Math.ceil((width || 1) / safeCell));
  const rows = Math.max(1, Math.ceil((height || 1) / safeCell));
  const grid = new Uint8Array(cols * rows);
  function cellBounds(rect, pad = 2) {
    const x0 = Math.max(0, Math.floor((rect.x - pad) / safeCell));
    const y0 = Math.max(0, Math.floor((rect.y - pad) / safeCell));
    const x1 = Math.min(cols - 1, Math.floor((rect.x + rect.width + pad) / safeCell));
    const y1 = Math.min(rows - 1, Math.floor((rect.y + rect.height + pad) / safeCell));
    return { x0, y0, x1, y1 };
  }
  function canPlace(rect, pad = 2) {
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    if (rect.x < 2 || rect.y < 2 || rect.x + rect.width > width - 2 || rect.y + rect.height > height - 2) return false;
    const { x0, y0, x1, y1 } = cellBounds(rect, pad);
    for (let r = y0; r <= y1; r++) {
      const rowOffset = r * cols;
      for (let c = x0; c <= x1; c++) {
        if (grid[rowOffset + c]) return false;
      }
    }
    return true;
  }
  function occupy(rect, pad = 2) {
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const { x0, y0, x1, y1 } = cellBounds(rect, pad);
    for (let r = y0; r <= y1; r++) {
      const rowOffset = r * cols;
      for (let c = x0; c <= x1; c++) grid[rowOffset + c] = 1;
    }
  }
  return { canPlace, occupy };
}

export function isSameLocationCluster(places, thresholdMeters = 16) {
  if (!Array.isArray(places) || places.length < 2) return false;
  const first = places[0]?.world;
  if (!first || !Number.isFinite(first.x) || !Number.isFinite(first.z)) return false;
  for (let i = 1; i < places.length; i++) {
    const w = places[i]?.world;
    if (!w || !Number.isFinite(w.x) || !Number.isFinite(w.z)) return false;
    if (Math.hypot(w.x - first.x, w.z - first.z) > thresholdMeters) return false;
  }
  return true;
}

export function pickCityMapMarker(markers, x, y) {
  if (!Array.isArray(markers) || !markers.length) return null;
  let best = null;
  let bestScore = Infinity;
  for (const marker of markers) {
    const hit = marker.hitRect ?? marker.rect;
    if (!hit) continue;
    if (x < hit.x || y < hit.y || x > hit.x + hit.width || y > hit.y + hit.height) continue;
    const vis = marker.rect ?? hit;
    const cx = vis.x + vis.width / 2;
    const cy = vis.y + vis.height / 2;
    const dist = Math.hypot(x - cx, y - cy);
    const priorityBias = marker.place ? -14 : (marker.exit || marker.underground || marker.stop) ? -8 : 0;
    const score = dist + priorityBias;
    if (score < bestScore) {
      bestScore = score;
      best = marker;
    }
  }
  return best;
}

export function roadStyleForScale(kind, scale) {
  const z = Math.max(0.002, Number(scale) || 0.01);
  const zoomFactor = Math.min(2.6, Math.max(0.65, Math.sqrt(z / 0.018)));
  if (kind === 'motorway' || kind === 'motorway_link') {
    return { casing: '#d5a142', fill: '#f7d27d', width: Math.max(2.0, 2.8 * zoomFactor), casingWidth: Math.max(3.2, 4.2 * zoomFactor), rank: 4 };
  }
  if (kind === 'trunk' || kind === 'trunk_link') {
    return { casing: '#c9b38c', fill: '#fdf3d6', width: Math.max(1.7, 2.3 * zoomFactor), casingWidth: Math.max(2.8, 3.6 * zoomFactor), rank: 3 };
  }
  if (kind === 'primary' || kind === 'primary_link') {
    return { casing: '#c8c2b5', fill: '#ffffff', width: Math.max(1.5, 2.0 * zoomFactor), casingWidth: Math.max(2.5, 3.2 * zoomFactor), rank: 3 };
  }
  if (kind === 'secondary' || kind === 'secondary_link') {
    return { casing: '#d1ccc0', fill: '#fcfbf7', width: Math.max(1.1, 1.5 * zoomFactor), casingWidth: Math.max(2.0, 2.5 * zoomFactor), rank: 2 };
  }
  if (kind === 'tertiary' || kind === 'tertiary_link' || kind === 'unclassified') {
    return { casing: '#dad5ca', fill: '#faf8f2', width: Math.max(0.85, 1.15 * zoomFactor), casingWidth: 0, rank: 1 };
  }
  if (kind === 'pedestrian' || kind === 'footway' || kind === 'cycleway' || kind === 'path' || kind === 'steps') {
    return { casing: '#dcd7cc', fill: '#ece8de', width: Math.max(0.65, 0.85 * zoomFactor), casingWidth: 0, rank: 0 };
  }
  return { casing: '#dbd6cb', fill: '#f6f3eb', width: Math.max(0.75, 1.0 * zoomFactor), casingWidth: 0, rank: 0 };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  if (typeof ctx.quadraticCurveTo !== 'function') {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    return;
  }
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function drawCategoryVectorGlyph(ctx, category, cx, cy, size = 5) {
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = 1.25;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const s = size;
  if (category === 'food') {
    // Cup / bowl silhouette
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.65, cy - s * 0.2);
    ctx.lineTo(cx + s * 0.65, cy - s * 0.2);
    ctx.lineTo(cx + s * 0.45, cy + s * 0.65);
    ctx.lineTo(cx - s * 0.45, cy + s * 0.65);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.25, cy - s * 0.65);
    ctx.lineTo(cx - s * 0.25, cy - s * 0.35);
    ctx.moveTo(cx + s * 0.25, cy - s * 0.65);
    ctx.lineTo(cx + s * 0.25, cy - s * 0.35);
    ctx.stroke();
  } else if (category === 'work') {
    // Briefcase / parcel outline
    ctx.strokeRect(cx - s * 0.65, cy - s * 0.3, s * 1.3, s * 0.95);
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.3, cy - s * 0.3);
    ctx.lineTo(cx - s * 0.3, cy - s * 0.6);
    ctx.lineTo(cx + s * 0.3, cy - s * 0.6);
    ctx.lineTo(cx + s * 0.3, cy - s * 0.3);
    ctx.stroke();
  } else if (category === 'transit') {
    // Transit front outline
    ctx.strokeRect(cx - s * 0.55, cy - s * 0.6, s * 1.1, s * 1.05);
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.55, cy);
    ctx.lineTo(cx + s * 0.55, cy);
    ctx.moveTo(cx - s * 0.35, cy + s * 0.7);
    ctx.lineTo(cx - s * 0.15, cy + s * 0.45);
    ctx.moveTo(cx + s * 0.35, cy + s * 0.7);
    ctx.lineTo(cx + s * 0.15, cy + s * 0.45);
    ctx.stroke();
  } else if (category === 'shop') {
    // Shopping bag outline
    ctx.strokeRect(cx - s * 0.58, cy - s * 0.25, s * 1.16, s * 0.9);
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.25, s * 0.32, Math.PI, 0);
    ctx.stroke();
  } else {
    // Leisure leaf / park diamond outline
    ctx.beginPath();
    ctx.moveTo(cx, cy - s * 0.72);
    ctx.lineTo(cx + s * 0.58, cy);
    ctx.lineTo(cx, cy + s * 0.72);
    ctx.lineTo(cx - s * 0.58, cy);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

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

function locatePlayer(scale=0.06){
 const state=ui.world?.getMapPose?.();
 if(!state||!Number.isFinite(state.x)||!Number.isFinite(state.z))return false;
 mapView.cx=state.x;
 mapView.cz=state.z;
 mapView.scale=Math.max(mapView.scale||0,scale);
 drawMap();
 return true;
}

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

function paintBaseLayer(c,w,h,xy,elevatedAreas){
 const path=(ctx,points)=>{if(!points?.length)return;ctx.beginPath();points.forEach((p,i)=>{const q=xy(Array.isArray(p)?p[0]:p.x,Array.isArray(p)?p[1]:p.z);i?ctx.lineTo(...q):ctx.moveTo(...q);});};
 // Modern real city map palette: warm gray blocks, muted green parks, cyan-blue Xiangjiang
 c.fillStyle='#e9e6de';
 c.fillRect(0,0,w,h);
 c.lineWidth=1;
 c.strokeStyle='#d7d2c6';
 for(const ring of ui.mapData.boundary||[]){
  path(c,ring);c.closePath();
  c.fillStyle='#f4f1ea';c.fill();c.stroke();
 }
 // Low-saturation green areas
 for(const ground of COMPOUND_DRY_GROUND){
  path(c,ground.polygon);c.closePath();
  for(const ring of ground.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}
  c.fillStyle='#cfe0c7';c.fill('evenodd');
  c.strokeStyle='#b8cdb0';c.lineWidth=0.8;c.stroke();
 }
 // Public & elevated plazas
 if(mapView.scale>=.007){
  c.fillStyle='#e5e0d4';
  for(const areas of Object.values(ui.publicAreaCatalog?.chunks??{})){
   for(const area of areas){
    path(c,area.polygon);c.closePath();
    for(const ring of area.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}
    c.fill('evenodd');
   }
  }
  for(const area of elevatedAreas){
   path(c,area.polygon);c.closePath();
   for(const ring of area.holes??[]){ring.forEach((p,i)=>{const q=xy(...p);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}
   c.fill('evenodd');
  }
 }
 // Xiangjiang river & water bodies (cyan-blue with soft shoreline)
 c.fillStyle='#8fc4d6';
 c.strokeStyle='#6daac0';
 c.lineWidth=1;
 for(const water of ui.mapData.water||[]){
  path(c,water.polygon);c.closePath();
  for(const ring of water.holes||[]){ring.forEach((p,i)=>{const q=xy(p[0],p[1]);i?c.lineTo(...q):c.moveTo(...q);});c.closePath();}
  c.fill('evenodd');
  c.stroke();
 }
 // Roads & bridges (continuous casing over water + dynamic zoom widths)
 const publicAreaIds=new Set([...(ui.publicAreaCatalog?.areaIds??[]),...elevatedAreas.map(a=>String(a.id))]);
 const visibleRoads=[];
 for(const road of ui.mapData.roads||[]){
  if(publicAreaIds.has(String(road.id)))continue;
  if(mapView.scale<.007&&!['motorway','trunk','primary','secondary'].includes(road.kind))continue;
  if(mapView.scale<.025&&!['motorway','trunk','primary','secondary','tertiary','unclassified','motorway_link','trunk_link','primary_link','secondary_link'].includes(road.kind))continue;
  visibleRoads.push({road,style:roadStyleForScale(road.kind,mapView.scale)});
 }
 visibleRoads.sort((a,b)=>a.style.rank-b.style.rank);
 c.lineCap='round';
 c.lineJoin='round';
 // Pass 1: casing & continuous bridge borders
 for(const {road,style} of visibleRoads){
  const isBridge=Boolean(road.bridge)||/桥|bridge/i.test(String(road.name??''));
  if(!style.casingWidth&&!isBridge)continue;
  c.strokeStyle=isBridge?'#9b9485':style.casing;
  c.lineWidth=isBridge?Math.max(style.casingWidth||style.width+1.6,style.width+1.8):style.casingWidth;
  path(c,road.points);c.stroke();
 }
 // Pass 2: road fills
 for(const {road,style} of visibleRoads){
  c.strokeStyle=style.fill;
  c.lineWidth=style.width;
  path(c,road.points);c.stroke();
 }
}

function paintDistrictLabels(c,places,xy,w,h,labelGrid){
 if(mapView.scale>=0.045)return;
 const buckets=new Map();
 for(const p of places){
  if(!hasMapPosition(p)||!p.district)continue;
  let b=buckets.get(p.district);
  if(!b){b={sx:0,sz:0,n:0};buckets.set(p.district,b);}
  b.sx+=p.world.x;b.sz+=p.world.z;b.n++;
 }
 c.save();
 c.font=canvasFont(11,700);
 c.textAlign='center';
 c.textBaseline='middle';
 for(const [district,b] of buckets){
  if(b.n<3)continue;
  const [dx,dy]=xy(b.sx/b.n,b.sz/b.n);
  if(dx<24||dy<20||dx>w-24||dy>h-20)continue;
  const label=t(district);
  const tw=c.measureText?.(label)?.width??label.length*11;
  const rect={x:dx-tw/2-4,y:dy-8,width:tw+8,height:16};
  if(!labelGrid.canPlace(rect,4))continue;
  labelGrid.occupy(rect,4);
  c.lineWidth=3;
  c.strokeStyle='rgba(244,241,234,0.92)';
  c.strokeText?.(label,dx,dy);
  c.fillStyle='#5f6861';
  c.fillText(label,dx,dy);
 }
 c.restore();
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
  const bc=ui.mapBase.getContext('2d');bc.setTransform(dpr,0,0,dpr,0,0);
  paintBaseLayer(bc,w,h,xy,elevatedAreas);
 }
 const {mapBase}=ui;
 const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.drawImage(mapBase,0,0,w,h);
 const scenic=ui.world.getScenicRoutes().find(a=>a.poiId===ui.selectedPoi?.id||a.objectId===ui.selectedPoi?.objectId);
 const state=ui.world.getMapPose(),[px,py]=xy(state.x,state.z);
 const labelGrid=createLabelCollisionGrid(w,h,16);
 const protectedRects=[{x:px-14,y:py-14,width:76,height:28},{x:w-95,y:h-34,width:84,height:24}];

 let legendBottom=0;
 for(const id of ['map-metro-legend','map-zoom-controls','map-navigation-legend']){
  const el=$(id);
  if(!el)continue;
  const box=el.getBoundingClientRect();
  const local={x:box.left-rect.left,y:box.top-rect.top,width:box.width,height:box.height};
  protectedRects.push(local);
  labelGrid.occupy(local,4);
  if(id==='map-navigation-legend'&&box.height>0)legendBottom=Math.max(legendBottom,local.y+local.height);
 }
 labelGrid.occupy({x:px-14,y:py-14,width:76,height:28},4);
 labelGrid.occupy({x:w-95,y:h-34,width:84,height:24},4);

 const filteredList=ui.filteredPois();
 paintDistrictLabels(c,filteredList,xy,w,h,labelGrid);

 const routeSegments=visibleMapSegments(ui.route?.reachable?ui.route.points??[]:[],xy,w,h);
 const trailSegments=visibleMapSegments(ui.trail.points(),xy,w,h);
 const underground=typeof ui.world.getWuyiUndergroundMap==='function'?ui.world.getWuyiUndergroundMap():null;
 const undergroundActive=Boolean(underground?.level&&underground.passages?.length);
 if(!undergroundActive&&ui.selectedMetro?.underground){ui.selectedMetro=null;$('poi-detail').hidden=true;}
 const undergroundBadgeY=Math.max(48,Math.ceil(legendBottom+8));
 const undergroundBadgeRect=undergroundActive?measureUndergroundMapBadge(c,underground,{x:12,y:undergroundBadgeY,width:w,font:canvasFont(11,700)}):null;
 if(undergroundBadgeRect){
  protectedRects.push(undergroundBadgeRect);
  labelGrid.occupy(undergroundBadgeRect,4);
 }
 if(undergroundActive)drawUndergroundMapLayer(c,underground,{project:xy,width:w,height:h,font:canvasFont(10,700),exits:false});

 ui.mapMarkers=undergroundBadgeRect?[{rect:undergroundBadgeRect,hitRect:buildHitRect(undergroundBadgeRect.x+undergroundBadgeRect.width/2,undergroundBadgeRect.y+undergroundBadgeRect.height/2),underground:true}]:[];
 if(scenic)for(const leg of scenic.legs){
  path(c,leg.points.map(p=>[p[0],p[2]]));c.setLineDash([5,4]);c.lineWidth=2;c.strokeStyle='#2d7d62';c.stroke();c.setLineDash([]);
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
 const special=[...selected,...stops];
 const layout=layoutUndergroundExitLabels(special,{project:xy,width:w,height:h,protectedRects});
 for(const marker of layout){
  const item=special.find(entry=>entry.id===marker.id);
  const cx=marker.rect.x+marker.rect.width/2,cy=marker.rect.y+marker.rect.height/2;
  const hit={...marker,...item,hitRect:buildHitRect(cx,cy)};
  ui.mapMarkers.push(hit);protectedRects.push(hit.rect);
  labelGrid.occupy(hit.rect,2);
 }
 const locale=typeof getLocale==='function'?getLocale():'zh';
 const surfaceLayout=layoutMetroMarkers(SURFACE_METRO_EXITS,{
  project:xy,width:w,height:h,protectedRects,protectedSegments:routeSegments,locale,
 });
 const surface=[];
 for(const marker of surfaceLayout){
  const exit=SURFACE_METRO_EXITS.find(entry=>entry.id===marker.exitIds[0])??null;
  const cx=marker.rect.x+marker.rect.width/2,cy=marker.rect.y+marker.rect.height/2;
  const hit={...marker,exit,hitRect:buildHitRect(cx,cy)};
  surface.push(hit);
  ui.mapMarkers.push(hit);
  protectedRects.push(hit.rect);
  labelGrid.occupy(hit.rect,2);
 }
 drawMetroMarkers(c,surface,{width:w,height:h,font:canvasFont(10,700)});

 if(undergroundActive)drawUndergroundMapLayer(c,underground,{project:xy,width:w,height:h,font:canvasFont(10,700),protectedRects,passages:false,
  onExitLayout:layouts=>{for(const marker of layouts){
   const exit=underground.exits.find(item=>item.id===marker.id);
   const cx=marker.rect.x+marker.rect.width/2,cy=marker.rect.y+marker.rect.height/2;
   ui.mapMarkers.push({...marker,exit,underground:true,hitRect:buildHitRect(cx,cy)});protectedRects.push(marker.rect);
  }},
 });

 // Compact vector icons + numeric badges (zero visited/stamp/large-circle clutter)
 const favorites=ui.favorites;
 const places=layoutMapPlaces(filteredList,{project:xy,width:w,height:h,scale:mapView.scale,selectedId:ui.selectedPoi?.id,protectedRects});
 for(const marker of places){
  const {rect,radius}=marker,x=rect.x+radius,y=rect.y+radius,cluster=marker.places.length>1;
  const primary=marker.places[0];
  const category=classifyMapPlaceCategory(primary);
  const meta=MAP_CATEGORY_META[category]??MAP_CATEGORY_META.leisure;
  const isFav=Boolean(favorites?.size&&marker.places.some(p=>favorites.has(p.id)));
  if(x!==marker.x||y!==marker.y){
   c.beginPath();c.moveTo(marker.x,marker.y);c.lineTo(x,y);c.strokeStyle='rgba(44, 62, 54, 0.55)';c.lineWidth=1;c.stroke();
  }
  const boxSize=cluster?18:16;
  const bx=x-boxSize/2,by=y-boxSize/2;
  c.save();
  drawRoundedRect(c,bx,by,boxSize,boxSize,cluster?5:8);
  c.fillStyle=meta.color;
  c.fill();
  c.strokeStyle=isFav?'#f5c542':'#ffffff';
  c.lineWidth=isFav?2:1.5;
  c.stroke();
  drawCategoryVectorGlyph(c,category,x,y,cluster?4.6:4.2);
  if(cluster){
   const badgeText=marker.places.length>99?'99+':String(marker.places.length);
   const bw=badgeText.length>2?20:badgeText.length>1?16:13;
   const bh=12;
   const rx=x+boxSize/2-4,ry=y-boxSize/2-5;
   drawRoundedRect(c,rx,ry,bw,bh,6);
   c.fillStyle='#1f2c36';
   c.fill();
   c.strokeStyle='#ffffff';
   c.lineWidth=1;
   c.stroke();
   c.font=canvasFont(9,700);
   c.textAlign='center';
   c.textBaseline='middle';
   c.fillStyle='#ffffff';
   c.fillText(badgeText,rx+bw/2,ry+bh/2+0.5);
  }else if(mapView.scale>=0.032){
   // Screen-grid collision-avoided place label at street zoom
   const label=t(primary.name);
   c.font=canvasFont(10,600);
   const tw=Math.min(110,c.measureText?.(label)?.width??label.length*10);
   const lRect={x:x+10,y:y-7,width:tw+4,height:14};
   if(labelGrid.canPlace(lRect,2)){
    labelGrid.occupy(lRect,2);
    c.textAlign='left';c.textBaseline='middle';
    c.lineWidth=2.5;c.strokeStyle='rgba(255,255,255,0.92)';
    c.strokeText?.(label,x+11,y,108);
    c.fillStyle='#24312d';
    c.fillText(label,x+11,y,108);
   }
  }
  c.restore();
  ui.mapMarkers.push({...marker,category,hitRect:buildHitRect(x,y)});
 }

 // Highest priority layer: navigation route & trail -> selected anchor -> player heading
 drawMapNavigation(c,routeSegments,trailSegments);

 for(const {anchor,rect:mRect,label,place,stop} of ui.mapMarkers){
  if(!place&&!stop)continue;
  const x=mRect.x+mRect.width/2,y=mRect.y+mRect.height/2;
  c.save();
  c.strokeStyle=place?'#d94e2a':'#2d7d62';
  c.lineWidth=1.8;
  c.beginPath();c.moveTo(...anchor);c.lineTo(x,y);c.stroke();
  // Anchor pin ring
  c.beginPath();c.arc(anchor[0],anchor[1],5.5,0,Math.PI*2);
  c.fillStyle=place?'#d94e2a':'#2d7d62';c.fill();
  c.strokeStyle='#ffffff';c.lineWidth=2;c.stroke();
  drawRoundedRect(c,mRect.x-2,mRect.y-1,mRect.width+4,mRect.height+2,5);
  c.fillStyle=place?'#202d38':'#f4f1e6';c.fill();
  c.strokeStyle=place?'#d94e2a':'#2d7d62';c.lineWidth=1.5;c.stroke();
  c.font=canvasFont(10,700);
  c.fillStyle=place?'#ffffff':'#1f332a';
  c.textAlign='center';c.textBaseline='middle';
  c.fillText(label,x,y,mRect.width-2);
  c.restore();
 }

 // Player location & heading cone (always top priority)
 c.save();
 c.translate(px,py);
 c.rotate(state.yaw);
 c.beginPath();c.moveTo(0,0);c.arc(0,0,20,-Math.PI/2-0.42,-Math.PI/2+0.42);c.closePath();
 c.fillStyle='rgba(29, 111, 232, 0.22)';c.fill();
 c.restore();
 c.beginPath();c.arc(px,py,7.5,0,Math.PI*2);c.fillStyle='#1d6fe8';c.fill();c.strokeStyle='#ffffff';c.lineWidth=2.5;c.stroke();
 c.save();c.translate(px,py);c.rotate(state.yaw);c.beginPath();c.moveTo(0,-4.8);c.lineTo(3.2,3.2);c.lineTo(0,1.2);c.lineTo(-3.2,3.2);c.closePath();c.fillStyle='#ffffff';c.fill();c.restore();
 c.save();
 c.font=canvasFont(10,700);
 c.lineWidth=2.5;c.strokeStyle='rgba(255,255,255,0.92)';
 c.strokeText?.(t('我在这里'),px+12,py+4);
 c.fillStyle='#154ea3';c.fillText(t('我在这里'),px+12,py+4);
 c.restore();

 if(undergroundActive)drawUndergroundMapBadge(c,underground,{x:12,y:undergroundBadgeY,width:w,font:canvasFont(11,700)});
 $('map-scale').textContent=formatMapScaleText(mapView.scale,80,{underground:undergroundActive});
 setMapStatus('ready');
}
return {ensureMap,resetMap,locatePlayer,syncUndergroundMapFocus,focusUndergroundMap,stopMapDrawing,drawMap,setMapStatus,pickMarker:pickCityMapMarker,isSameLocationCluster,classifyPlace:classifyMapPlaceCategory};
}
