import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const appPath=new URL('../src/app.mjs',import.meta.url);
const appBuffer=readFileSync(appPath);
const appSource=appBuffer.toString('utf8').replaceAll('\r\n','\n');

const DOM_WRITE_RE=/\.textContent\s*=|\.innerHTML\s*(\+)?=|\.replaceChildren\s*\(|\.style\.|\.insertAdjacentHTML\s*\(/;
const RECT_READ_RE=/getBoundingClientRect\s*(?:\?\.)?\s*\(/;

function extractSelectPoi(src=appSource){
  const start=src.indexOf('function selectPoi(p){');
  const end=src.indexOf('\nfunction selectMetroExit(',start);
  assert.ok(start>=0&&end>start,'selectPoi in src/app.mjs must be extractable');
  return src.slice(start,end);
}

function findWriteThenReadReflow(fnSource,windowLines=30){
  const lines=fnSource.split('\n');
  const findings=[];
  for(let i=0;i<lines.length;i++){
    if(!RECT_READ_RE.test(lines[i]))continue;
    for(let j=Math.max(0,i-windowLines);j<=i;j++){
      if(DOM_WRITE_RE.test(lines[j]))findings.push({writeLine:j+1,readLine:i+1});
    }
  }
  return findings;
}

function tagBuilder(strings,...values){
  return strings.reduce((acc,s,i)=>acc+s+(i<values.length?String(values[i]):''),'');
}

function makeFixture({rect={width:1000,height:800},tours=null}={}){
  const events=[];
  const cityMapCalls=[];
  const makeEl=(tag='div')=>{
    const el={
      tag,className:'',lang:'',type:'',title:'',hidden:false,open:false,scrollTop:123,
      dataset:{},attrs:{},children:[],style:{},onclick:null,_innerHTML:'',_textContent:'',
      setAttribute(k,v){this.attrs[k]=String(v);},
      append(...nodes){events.push({type:'append',el:this});this.children.push(...nodes);return nodes;},
      appendChild(node){events.push({type:'append',el:this});this.children.push(node);return node;},
      insertBefore(node){events.push({type:'append',el:this});this.children.push(node);return node;},
      insertAdjacentHTML(pos,markup){
        events.push({type:'html-write',el:this});
        if(!this._insertedBtn)this._insertedBtn=makeEl('button');
        return undefined;
      },
      replaceChildren(...nodes){events.push({type:'replace',el:this});this.children=[...nodes];},
      querySelector(sel){
        if(this._queries?.has(sel))return this._queries.get(sel);
        return null;
      },
      querySelectorAll(){return [];},
      get textContent(){return this._textContent;},
      set textContent(v){this._textContent=String(v);events.push({type:'textContent',el:this,value:String(v)});},
      get innerHTML(){return this._innerHTML;},
      set innerHTML(v){
        this._innerHTML=String(v);
        if(this._queries)for(const child of this._queries.values())child.children=[];
        events.push({type:'innerHTML',el:this});
      },
      get firstElementChild(){return this._insertedBtn??this.children[0]??null;},
    };
    return el;
  };

  const detailEl=makeEl('section');
  detailEl.id='poi-detail';
  const detailBody=makeEl('div'),actionsEl=makeEl('div'),listEl=makeEl('div'),componentsEl=makeEl('div');
  detailEl._queries=new Map([
    ['.poi-detail-body',detailBody],
    ['.poi-actions',actionsEl],
    ['.scenic-stops',listEl],
    ['.poi-components',componentsEl],
  ]);

  const cityMapEl=makeEl('canvas');
  cityMapEl.id='city-map';
  cityMapEl.getBoundingClientRect=()=>{
    cityMapCalls.push(events.length);
    events.push({type:'city-map-rect',el:cityMapEl});
    return {...rect};
  };

  const defaultTour={
    id:'tour-yuelu',poiId:'poi-1',objectId:'obj-1',name:'岳麓山',metres:1200,
    stops:[
      {id:'stop-a',name:'岳麓书院',world:{x:10,z:20}},
      {id:'stop-b',name:'爱晚亭',world:{x:30,z:40}},
    ],
    legs:[{points:[[100,0,-50],[300,0,150]]}],
  };
  const scenicTours=tours??[defaultTour];
  const stopsGuideEnCalls=[];
  const stopGuideEnBase={
    id:'guide-en-1',transcript:'English audio guide transcript for stop',
  };

  const sandbox={
    selectedPoi:null,selectedMetro:null,quickTravelRequest:null,planningPoi:null,pendingRoute:null,
    mapView:{cx:0,cz:0,scale:0.06},mapFavorites:new Set(),pois:[],
    t:s=>s,
    message:tagBuilder,
    html:tagBuilder,
    escapeHtml:s=>String(s),
    sourceUrl:()=>'https://example.com/source',
    getLocale:()=>'zh-CN',
    localizedText:({zh,en})=>zh||en,
    MAP_CAT_META:{leisure:{label:'休闲',glyph:'·'}},
    classifyPlaceForMap:()=>'leisure',
    formatPlaceDistance:()=>'120 米',
    districtLabel:()=>'岳麓区',
    placeCategoryLabel:()=>'景点',
    placeComponents:()=>[],
    hasMapPosition:p=>Boolean(p?.world),
    visible:()=>false,
    syncMapRouteBanner(){},cancelMapPlan(){},clearMapClusterPicker(){},renderPoiList(){},drawMap(){},
    appendPoiVisuals(){},appendPoiAudioGuide(){},toggleMapFavorite(){},
    planningLabel:()=>'取消路线',planRoute(){},cancelRoute(){},
    quickTravelTarget:()=>null,cancelQuickTravel(){},quickTravel(){},
    poiNarratives:null,poiNarrativesEn:null,poiChronicles:null,currentTime:10,
    resolvePoiChronicle:()=>null,
    pack6Art:null,resolveRouteBanner:()=>null,
    audioGuidesV2:{},audioGuidesEn:{byId:{[stopGuideEnBase.id]:stopGuideEnBase}},
    resolveScenicStopGuide:(guides,tourId,stopId)=>({id:`zh-${tourId}-${stopId}`,transcript:`中文导览词 ${stopId}`}),
    resolveScenicStopGuideEn:(guides,tourId,stopId)=>{
      stopsGuideEnCalls.push({tourId,stopId});
      return {id:`en-${tourId}-${stopId}`,transcript:stopGuideEnBase.transcript};
    },
    audio:{guideState:()=>({id:null,status:'idle'})},
    guideDuration:()=>42,
    toggleAudioGuide:()=>Promise.resolve(),
    toggleAudioGuideEn:()=>Promise.resolve(),
    world:{getScenicRoutes:()=>scenicTours},
    document:{createElement:tag=>makeEl(tag)},
    $:id=>id==='city-map'?cityMapEl:detailEl,
  };

  const fnSource=extractSelectPoi();
  const selectPoi=runInNewContext(`${fnSource}\n;selectPoi;`,sandbox);

  function collectEnTranscripts(node,out=[]){
    if(node?.lang==='en'&&node?.tag==='p')out.push(node);
    for(const child of node?.children??[])collectEnTranscripts(child,out);
    return out;
  }

  return {sandbox,selectPoi,events,cityMapCalls,listEl,stopsGuideEnCalls,collectEnTranscripts};
}

test('WP-V071-APP static: selectPoi has no DOM write followed within 30 lines by getBoundingClientRect',()=>{
  const fnSource=extractSelectPoi();
  assert.deepEqual(findWriteThenReadReflow(fnSource,30),[]);

  const lines=fnSource.split('\n');
  const rectLine=lines.findIndex(l=>RECT_READ_RE.test(l));
  const firstTranscriptWrite=lines.findIndex(l=>/enTranscript\.textContent\s*=/.test(l));
  const firstLoopAppend=lines.findIndex(l=>/list\.append\(/.test(l));
  assert.ok(rectLine>=0,'selectPoi must still read city-map layout rect');
  assert.ok(firstTranscriptWrite>=0,'selectPoi must still render enTranscript textContent');
  assert.ok(rectLine<firstTranscriptWrite,'city-map rect read must precede enTranscript.textContent writes');
  assert.ok(rectLine<firstLoopAppend,'city-map rect read must precede list.append DOM mutations');

  // Stronger invariant: the rect read precedes every DOM write in selectPoi (not only the 30-line window).
  const firstDomWrite=lines.findIndex(l=>DOM_WRITE_RE.test(l));
  assert.ok(rectLine<firstDomWrite,'city-map rect read must happen before any DOM write in selectPoi');
});

test('WP-V071-APP static: city-map sizing formula, transcript rendering and redlines are preserved',()=>{
  assert.equal(appBuffer[0]===0xEF&&appBuffer[1]===0xBB&&appBuffer[2]===0xBF,false,'src/app.mjs must be UTF-8 without BOM');
  assert.doesNotMatch(appSource,/\bPointLight\b/,'app.mjs must keep zero PointLight');

  const fnSource=extractSelectPoi();
  assert.match(fnSource,/city-map'\)\?\.getBoundingClientRect\?\.\(\)/);
  assert.match(fnSource,/changed\?\(\$\('city-map'\)/,'city-map rect read must be gated by changed');
  assert.match(fnSource,/mapView\.cx=\(Math\.min\(\.\.\.xs\)\+Math\.max\(\.\.\.xs\)\)\/2/);
  assert.match(fnSource,/mapView\.cz=\(Math\.min\(\.\.\.zs\)\+Math\.max\(\.\.\.zs\)\)\/2/);
  assert.match(fnSource,/mapView\.scale=Math\.min\(r\.width\/\(Math\.max\(\.\.\.xs\)-Math\.min\(\.\.\.xs\)\+180\),r\.height\/\(Math\.max\(\.\.\.zs\)-Math\.min\(\.\.\.zs\)\+180\)\)\*\.85/);
  assert.equal((fnSource.match(/enTranscript\.textContent=stopGuideEn\.transcript/g)??[]).length,2,'both EN transcript branches must remain');
  assert.equal((fnSource.match(/enBtn\.dataset\.stopGuideEnId=stopGuideEn\.id/g)??[]).length,2,'dataset.stopGuideEnId contract must remain');
});

test('WP-V071-APP runtime: changed=true reads city-map rect once before transcript DOM writes and computes identical mapView',()=>{
  const f=makeFixture();
  const poi={id:'poi-1',name:'岳麓山',world:{x:100,z:-50}};
  f.selectPoi(poi);

  assert.equal(f.cityMapCalls.length,1,'city-map getBoundingClientRect must be called exactly once on change');
  const rectEventIndex=f.events.findIndex(e=>e.type==='city-map-rect');
  const firstTextWriteIndex=f.events.findIndex(e=>e.type==='textContent'&&e.value==='English audio guide transcript for stop');
  const firstListAppendIndex=f.events.findIndex(e=>e.type==='append'&&e.el===f.listEl);
  assert.ok(rectEventIndex>=0&&firstTextWriteIndex>=0&&firstListAppendIndex>=0);
  assert.ok(rectEventIndex<firstTextWriteIndex,`rect read (event ${rectEventIndex}) must happen before EN transcript write (event ${firstTextWriteIndex})`);
  assert.ok(rectEventIndex<firstListAppendIndex,`rect read (event ${rectEventIndex}) must happen before list.append (event ${firstListAppendIndex})`);

  const xs=[100,300],zs=[-50,150],r={width:1000,height:800};
  const expectedScale=Math.min(r.width/(Math.max(...xs)-Math.min(...xs)+180),r.height/(Math.max(...zs)-Math.min(...zs)+180))*.85;
  assert.equal(f.sandbox.mapView.cx,(Math.min(...xs)+Math.max(...xs))/2);
  assert.equal(f.sandbox.mapView.cz,(Math.min(...zs)+Math.max(...zs))/2);
  assert.equal(f.sandbox.mapView.scale,expectedScale);

  const transcripts=f.collectEnTranscripts({children:f.listEl.children});
  assert.equal(transcripts.length,2,'both tour stops must render EN transcript');
  assert.deepEqual(transcripts.map(el=>el.textContent),['English audio guide transcript for stop','English audio guide transcript for stop']);
  assert.equal(f.stopsGuideEnCalls.length,2);
});

test('WP-V071-APP runtime: changed=false skips getBoundingClientRect and keeps prior mapView while still rendering subtitles',()=>{
  const f=makeFixture();
  const poi={id:'poi-1',name:'岳麓山',world:{x:100,z:-50}};
  f.selectPoi(poi);
  assert.equal(f.cityMapCalls.length,1);

  f.cityMapCalls.length=0;
  f.events.length=0;
  f.sandbox.mapView.cx=777;f.sandbox.mapView.cz=888;f.sandbox.mapView.scale=0.123;

  f.selectPoi({...poi});
  assert.equal(f.cityMapCalls.length,0,'changed=false must not call getBoundingClientRect');
  assert.deepEqual({...f.sandbox.mapView},{cx:777,cz:888,scale:0.123},'changed=false must not overwrite mapView');
  assert.equal(f.collectEnTranscripts({children:f.listEl.children}).length,2,'transcript DOM rendering still runs on same-POI refresh');
});

test('WP-V071-APP runtime: non-scenic or unlocated POI never overwrites mapView and rect read stays ahead of DOM writes',()=>{
  const noTour=makeFixture({tours:[]});
  noTour.sandbox.mapView.cx=11;noTour.sandbox.mapView.cz=22;noTour.sandbox.mapView.scale=0.5;
  noTour.selectPoi({id:'poi-no-tour',name:'普通点位',world:{x:0,z:0}});
  assert.deepEqual({...noTour.sandbox.mapView},{cx:11,cz:22,scale:0.5},'POI without scenic tour must keep mapView untouched');
  const noTourRectIdx=noTour.events.findIndex(e=>e.type==='city-map-rect');
  const noTourFirstWriteIdx=noTour.events.findIndex(e=>e.type==='textContent'||e.type==='innerHTML'||e.type==='html-write');
  assert.ok(noTourRectIdx===-1||noTourRectIdx<noTourFirstWriteIdx,'rect read must stay ahead of DOM writes');

  const unlocated=makeFixture();
  unlocated.sandbox.mapView.cx=33;unlocated.sandbox.mapView.cz=44;unlocated.sandbox.mapView.scale=0.7;
  unlocated.selectPoi({id:'poi-unlocated',name:'仅资料点位'});
  assert.deepEqual({...unlocated.sandbox.mapView},{cx:33,cz:44,scale:0.7},'unlocated POI must keep mapView untouched');
  unlocated.cityMapCalls.length=0;
  unlocated.selectPoi({id:'poi-unlocated',name:'仅资料点位'});
  assert.equal(unlocated.cityMapCalls.length,0,'changed=false on unlocated POI must also skip rect read');
});

test('WP-V071-APP negative control: reflow detector flags legacy write-then-read within 30 lines and ignores read-before-write',()=>{
  const legacySample=[
    'for(const stop of tour.stops){',
    '  const enTranscript=document.createElement("p");enTranscript.textContent=stopGuideEn.transcript;',
    '  list.append(enTranscript);',
    '}',
    'if(changed){const r=$("city-map").getBoundingClientRect();mapView.scale=r.width/100;}',
  ].join('\n');
  assert.ok(findWriteThenReadReflow(legacySample,30).length>0,'legacy pattern must be detected');

  const farWriteSample=[
    'el.textContent="early write";',
    ...Array.from({length:31},(_,i)=>`void ${i};`),
    'const r=$("city-map").getBoundingClientRect();',
  ].join('\n');
  assert.equal(findWriteThenReadReflow(farWriteSample,30).length,0,'writes outside the 30-line window must not false-positive');

  const fixedSample=extractSelectPoi();
  assert.equal(findWriteThenReadReflow(fixedSample,30).length,0);
});
