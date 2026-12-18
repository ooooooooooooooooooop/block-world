import {appBody} from './helpers/app-vm.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createPlaySession} from '../src/play-session.mjs';
import {PHOTO_FILTERS,normalizePhotoFilter} from '../src/photo-filters.mjs';
import {ALBUM_TIMES,ALBUM_WEATHERS,getAlbumFacets,filterAlbumPhotos} from '../src/photo-album.mjs';
import * as i18n from '../src/i18n.mjs';
import {MAP_MAX_SCALE,MAP_MIN_SCALE,computeUndergroundMapView,createUndergroundMapFocusState,drawUndergroundMapBadge,drawUndergroundMapLayer,formatMapScaleText,isUndergroundMapActive,measureUndergroundMapBadge} from '../src/game-hud.mjs';
import {createExportLock} from '../src/postcard-zip.mjs';
import {RENTAL_SHOPS} from '../src/rental-shop.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const app=appBody();
const html=read('../index.html');
const png=new Blob(['original'],{type:'image/png'});
const original={id:'legacy',place:'长沙漫游',blob:png,createdAt:'2026-06-01',width:2,height:2};
const recent={...original,id:'recent',createdAt:'2026-06-02',weather:'rain'};

function fixture(){
  const items=new Map(),created=[],revoked=[],requests=[],exports=[],downloads=[],calls=[];
  const node=()=>({hidden:true,style:{},dataset:{},value:'all',children:[],options:[],
    append(child){this.children.push(child);},replaceChildren(...children){this.children=children;},
    add(option){this.options.push(option);if(this.options.length===1&&this.value!=='all')this.value=option.value;},
    setAttribute(){},removeAttribute(name){delete this[name];},
    querySelector(selector){return this[selector]??=node();},
  });
  for(const [,id] of html.matchAll(/\bid="([^"]+)"/g))items.set(id,node());
  const get=id=>{assert.ok(items.has(id),id);return items.get(id);};
  const session=createPlaySession();session.start();
  const document={createElement:node,getElementById:get};
  const URL={
    createObjectURL(blob){assert.ok(blob instanceof Blob);const url='blob:'+created.length;created.push(url);return url;},
    revokeObjectURL(url){assert.ok(created.includes(url));assert.ok(!revoked.includes(url));revoked.push(url);},
  };
  const api=runInNewContext(app+`
    dbAction=(mode,fn)=>new Promise((resolve,reject)=>requests.push({resolve,reject,query:fn({getAll:()=>null,get:id=>id})}));
    download=(blob,name)=>downloads.push({blob,name});
    world={stopMovement(){calls.push('stop');},getState:()=>({mobility:{mode:'walk'}}),
      setPhotoMode(){},setCameraFov(){},getClockState:()=>({hour:12,time:'day',phase:'正午',weather:'clear'})};
    hud={update(){},setArrivalBanner(){}};
    input={clear(){calls.push('clear');}};
    syncPhotoFrame=()=>{};
    syncWeatherControls=()=>{};
    syncClockControls=()=>{};
    getAlbumController();
    bindPhotoControls();
    ({saveWhilePreviewing(roaming){
        world.getState=()=>({distanceWalked:24,cameraFov:35,time:'sunset',weather:'rain',clock:{hour:17.5}});
        world.getClockState=options=>options?.roaming?roaming:{time:'sunset',weather:'rain',kind:'preset',hour:17.5,playing:false};
        world.getPhotoResumeFov=()=>65;
        manifest={version:1};
        journey={observeDistance(){},snapshot:()=>({})};
        return JSON.parse(JSON.stringify(progress()));
      },openAlbum,openPhotoById,openAlbumPhoto,closePanels,showPanel,exportCustomPostcard,suspendPhotoPage,resumePhotoPage,syncPhotoFilter,
      enterPhoto,exitPhoto,
      async preview(photo){previewMeta=photo;previewBlob=photo.blob;await showPreviewImage();showPanel('photo-preview');}});
  `,{...i18n,document:{...document,body:{classList:{add(){},remove(){}}}},performance,createPlaySession:()=>session,createDialoguePicker:()=>null,createArrivalBannerTracker:()=>({update(){}}),
    formatClockHour:String,RENTAL_SHOPS,
    PHOTO_FILTERS,normalizePhotoFilter,ALBUM_TIMES,ALBUM_WEATHERS,getAlbumFacets,filterAlbumPhotos,URL,
    pickAlbumCaption:()=>null,setTimeout:()=>null,clearTimeout(){},
    Option:class{constructor(label,value){Object.assign(this,{label,value});}},
    requests,exports,downloads,calls,renderCustomPostcard:photo=>new Promise((resolve,reject)=>exports.push({photo,resolve,reject})),
    postcardFilename:photo=>photo.id+'.png',createExportLock,focusModal(){},restoreModalFocus(){},
    MAP_MAX_SCALE,MAP_MIN_SCALE,computeUndergroundMapView,createUndergroundMapFocusState,drawUndergroundMapBadge,drawUndergroundMapLayer,formatMapScaleText,isUndergroundMapActive,measureUndergroundMapBadge});
  return {api,session,get,created,revoked,requests,exports,downloads,calls};
}

test('主动进入相机只读取仍存在的界面元素，退出与重复进入状态一致',()=>{
  const f=fixture();
  assert.doesNotMatch(html,/id="(?:objectives|story-note|first-photo-hint)"/);
  f.api.enterPhoto();
  assert.equal(f.session.photography,true);
  assert.equal(f.get('photo-panel').hidden,false);
  assert.equal(f.get('toolbar').hidden,true);
  f.api.exitPhoto();
  assert.equal(f.session.photography,false);
  assert.equal(f.get('photo-panel').hidden,true);
  assert.equal(f.get('toolbar').hidden,false);
  f.api.enterPhoto();
  assert.equal(f.session.photography,true);
  assert.equal(f.get('photo-panel').hidden,false);
  assert.equal(f.get('toolbar').hidden,true);
});

test('摄影预览滤镜只作用于活动构图，聚焦筛选控件时屏蔽游戏快捷键',()=>{
  const f=fixture();f.session.enterPhoto();f.get('photo-panel').hidden=false;
  f.get('photo-filter').value='night-neon';f.api.syncPhotoFilter();
  assert.match(f.get('world').style.filter,/brightness/);
  assert.equal(f.get('photo-vignette').hidden,false);
  f.api.showPanel('settings-panel');
  assert.equal(f.get('world').style.filter,'');
  assert.equal(f.get('photo-vignette').hidden,true);
  f.api.closePanels();
  assert.match(f.get('world').style.filter,/brightness/);
  for(const id of ['photo-filter','album-filter-type','album-filter-time','album-filter-weather','album-filter-filter']){
    const control=f.get(id);
    control.onfocus();
    assert.deepEqual(f.calls.slice(-2),['clear','stop']);
    let stopped=0;
    for(const code of ['KeyF','Escape'])control.onkeydown({code,stopPropagation(){stopped++;}});
    assert.equal(stopped,1);
  }
});

test('列表筛选、切图、页面挂起和恢复后卡片及大图 URL 逐一释放',async()=>{
  const f=fixture();
  const listing=f.api.openAlbum();
  await Promise.resolve();
  f.requests.shift().resolve([original,recent]);await listing;
  assert.equal(f.get('album-filter-count').textContent,'显示 2 张，共 2 张');
  assert.match(f.get('album-grid').children[1].innerHTML,/原色（默认）/);
  const weather=f.get('album-filter-weather');
  weather.value='rain';await weather.onchange();
  assert.equal(f.get('album-filter-count').textContent,'显示 1 张，共 2 张');
  assert.equal(f.created.length-f.revoked.length,1);
  weather.value='mist';await weather.onchange();
  assert.match(f.get('album-grid').children[0].textContent,/没有符合/);
  assert.equal(f.created.length,f.revoked.length);
  f.get('album-reset-filters').onclick();
  await Promise.resolve();
  f.api.suspendPhotoPage();assert.equal(f.created.length,f.revoked.length);
  f.api.resumePhotoPage();
  await Promise.resolve();
  f.requests.shift().resolve([original,recent]);
  await Promise.resolve();await Promise.resolve();
  assert.equal(f.created.length-f.revoked.length,2);
  f.get('album-grid').children[1]['.album-open'].onclick();
  assert.equal(f.created.length-f.revoked.length,1);
  f.api.suspendPhotoPage();assert.equal(f.created.length,f.revoked.length);
  f.api.resumePhotoPage();
  await Promise.resolve();
  assert.equal(f.created.length-f.revoked.length,1);
  f.get('album-photo-download').onclick();
  assert.equal(f.downloads[0].blob,png);
  f.api.closePanels();
  assert.equal(f.created.length,f.revoked.length);
  const reopened=f.api.openAlbum();
  await Promise.resolve();
  f.requests.shift().resolve([original,recent]);await reopened;
  assert.equal(f.created.length-f.revoked.length,2);
  f.api.closePanels();
  assert.equal(f.created.length,f.revoked.length);
});

test('陈旧读取不能覆盖当前面板，导出仅允许一个在途并丢弃切图后的结果',async()=>{
  const f=fixture();
  const oldList=f.api.openAlbum(),newList=f.api.openAlbum();
  await Promise.resolve();
  const oldRequest=f.requests.shift(),newRequest=f.requests.shift();
  newRequest.resolve([recent]);await newList;
  oldRequest.resolve([original,recent]);await oldList;
  assert.equal(f.get('album-filter-count').textContent,'显示 1 张，共 1 张');

  const oldPhoto=f.api.openPhotoById('legacy'),newPhoto=f.api.openPhotoById('recent');
  await Promise.resolve();
  const oldLookup=f.requests.shift(),newLookup=f.requests.shift();
  newLookup.resolve(recent);await newPhoto;
  oldLookup.resolve(original);await oldPhoto;
  assert.equal(f.session.panel,'album-viewer');
  const late=f.api.exportCustomPostcard('album-viewer');
  await Promise.resolve();
  await f.api.exportCustomPostcard('album-viewer');
  assert.equal(f.exports.length,1);
  assert.equal(f.exports[0].photo,recent);
  await f.api.openAlbumPhoto(original);
  f.exports.shift().resolve(png);await late;
  assert.deepEqual(f.downloads,[]);

  const failed=f.api.exportCustomPostcard('album-viewer');
  await Promise.resolve();
  f.exports.shift().reject(new Error('encoding'));await failed;
  assert.match(f.get('toast').textContent,/encoding/);
  const current=f.api.exportCustomPostcard('album-viewer');
  await Promise.resolve();
  f.exports.shift().resolve(png);await current;
  assert.equal(f.downloads.length,1);
  assert.equal(f.downloads[0].blob,png);
  assert.equal(f.downloads[0].name,'legacy.png');
  f.api.closePanels();assert.equal(f.created.length,f.revoked.length);
});

test('预览导出等候时关面板，撤销预览 URL 并拦住迟到下载',async()=>{
  const f=fixture();
  await f.api.preview(original);
  const pending=f.get('export-preview-postcard').onclick();
  await Promise.resolve();
  assert.equal(f.exports[0].photo.blob,png);
  f.api.closePanels();
  f.exports.shift().resolve(png);await pending;
  assert.deepEqual(f.downloads,[]);
  assert.equal(f.created.length,f.revoked.length);
});

test('photo autosave uses the roaming hour, intent and weather',()=>{
  const f=fixture();
  f.session.enterPhoto();
  const saved=f.api.saveWhilePreviewing({kind:'clock',hour:23.99,playing:true,time:'night',weather:'mist'});
  assert.deepEqual({...saved.clockV1},{kind:'clock',hour:23.99,playing:true});
  assert.equal(saved.time,'night');
  assert.equal(saved.weather,'mist');
  assert.equal(saved.cameraFov,65);
  assert.equal(saved.clock,undefined);
});

test('同帧恢复后立即挂起不泄漏预览与相册大图 ObjectURL',async()=>{
  const f=fixture();
  await f.api.preview(original);
  f.api.suspendPhotoPage();
  assert.equal(f.created.length,f.revoked.length);
  f.api.resumePhotoPage();
  f.api.suspendPhotoPage();
  await new Promise(r=>setImmediate(r));
  assert.equal(f.created.length,f.revoked.length);
  f.api.closePanels();

  await f.api.openAlbumPhoto(original);
  f.api.suspendPhotoPage();
  assert.equal(f.created.length,f.revoked.length);
  f.api.resumePhotoPage();
  f.api.suspendPhotoPage();
  await new Promise(r=>setImmediate(r));
  assert.equal(f.created.length,f.revoked.length);
  f.api.closePanels();
});

test('同帧恢复后立即关闭面板不抛异常且零 ObjectURL 泄漏',async()=>{
  const f=fixture();
  await f.api.preview(original);
  f.api.suspendPhotoPage();
  assert.equal(f.created.length,f.revoked.length);
  f.api.resumePhotoPage();
  f.api.closePanels();
  await new Promise(r=>setImmediate(r));
  assert.equal(f.created.length,f.revoked.length);

  await f.api.openAlbumPhoto(original);
  f.api.suspendPhotoPage();
  assert.equal(f.created.length,f.revoked.length);
  f.api.resumePhotoPage();
  f.api.closePanels();
  await new Promise(r=>setImmediate(r));
  assert.equal(f.created.length,f.revoked.length);
});
