import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapController,formatMapDisplayName} from '../src/app-map.mjs';
import {formatMapScaleText} from '../src/game-hud.mjs';

test('map scales use unrounded metres for the threshold and keep legacy kilometre calls',()=>{
  for(const [meters,surface,legacy] of [
    [80/3,'27 m','0.0 km'],[50,'50 m','0.1 km'],[200,'200 m','0.2 km'],
    [800,'800 m','0.8 km'],[999,'999 m','1.0 km'],[999.9,'1000 m','1.0 km'],
    [1000,'1.0 km','1.0 km'],[1500,'1.5 km','1.5 km'],[1600,'1.6 km','1.6 km'],
  ]){
    const scale=80/meters;
    assert.equal(formatMapScaleText(scale,80,{underground:false}),surface);
    assert.equal(formatMapScaleText(scale,80,{underground:true}),Math.round(meters)+' m');
    assert.equal(formatMapScaleText(scale),legacy);
    assert.equal(formatMapScaleText(scale,80,{}),legacy);
  }
  for(const scale of [0,-1,NaN,Infinity,Number.MIN_VALUE,Number.MAX_VALUE]){
    for(const underground of [true,false]){
      assert.doesNotMatch(formatMapScaleText(scale,80,{underground}),/^0\.0 km$|NaN|Infinity/);
    }
  }
  assert.equal(formatMapScaleText(1e6,80,{underground:false}),'1 m');
});

// Exercise the controller's paint pass with a cached base and viewport-relative DOM boxes.
function paint({width=390,height=180,px=80,py=60,textWidth=40,boxes={},selected,underground}={}){
  const left=37,top=91;
  const label=formatMapDisplayName('我在这里');
  const fills=[],strokes=[],pins=[];
  const ctx=new Proxy({
    measureText:text=>({width:text===label?textWidth:text.length*10}),
    fillText:(text,x,y)=>{if(text===label)fills.push([x,y]);},
    strokeText:(text,x,y)=>{if(text===label)strokes.push([x,y]);},
    arc:(x,y,r)=>{if(r===7.5)pins.push([x,y]);},
  },{get:(target,key)=>target[key]??(()=>{})});
  const elements={
    'city-map':{getBoundingClientRect:()=>({left,top,width,height}),getContext:()=>ctx},
    'map-scale':{},'map-metro-legend':{},
  };
  for(const [id,[x,y,w,h]] of Object.entries(boxes)){
    elements[id]={getBoundingClientRect:()=>({left:left+x,top:top+y,width:w,height:h})};
  }
  const worldAt=(x,y)=>({x:(x-width/2)/3,z:(y-height/2)/3});
  const ui={
    $:id=>elements[id],visible:()=>true,mapView:{cx:0,cz:0,scale:3},
    mapData:{},
    world:{getPublicElevatedAreaMap:()=>[],getScenicRoutes:()=>[],
      getMapPose:()=>({...worldAt(px,py),yaw:0}),getWuyiUndergroundMap:()=>underground},
    selectedPoi:selected&&{id:'shop',name:'餐饮店',world:worldAt(...selected)},
    trail:{points:()=>[]},journey:{exploration:{current:()=>null}},filteredPois:()=>[],
  };
  const previous=['document','requestAnimationFrame','devicePixelRatio'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  try{
    const noopCtx=new Proxy({},{get:()=>()=>{}});
    Object.assign(globalThis,{document:{hidden:false,createElement:()=>({width:0,height:0,getContext:()=>noopCtx})},requestAnimationFrame:cb=>cb(),devicePixelRatio:1});
    createMapController(ui).drawMap();
  }finally{
    for(const [key,descriptor] of previous){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  }
  assert.deepEqual(pins,[[px,py]]);
  assert.deepEqual(strokes,fills);
  assert.equal(elements['map-scale'].textContent,'27 m');
  return {fills,markers:ui.mapMarkers};
}

test('right, left, below and above follow actual legend and control bounds without moving the pin',()=>{
  assert.deepEqual(paint().fills,[[92,64]]);
  assert.deepEqual(paint({width:1280,px:1260,textWidth:92}).fills,[[1156,64]]);
  assert.deepEqual(paint({selected:[92,60]}).fills,[[28,64]]);
  const boxes={'map-navigation-legend':[90,50,180,20]};
  assert.deepEqual(paint({boxes}).fills,[[28,64]]);
  boxes['map-zoom-controls']=[12,50,58,20];
  assert.deepEqual(paint({boxes}).fills,[[60,84]]);
  boxes['map-route-banner']=[10,76,290,34];
  assert.deepEqual(paint({boxes}).fills,[[60,44]]);
  boxes['map-metro-legend']=[10,8,200,34];
  assert.deepEqual(paint({boxes}).fills,[]);
});

test('narrow top corners, legend edge and underground badge exclude obstructed text',()=>{
  const boxes={'map-navigation-legend':[0,0,260,40],'map-zoom-controls':[270,0,50,120]};
  assert.deepEqual(paint({width:320,px:24,py:32,boxes}).fills,[[4,56]]);
  assert.deepEqual(paint({width:320,px:296,py:24,boxes}).fills,[]);
  assert.deepEqual(paint({width:320,px:80,py:48,boxes,textWidth:94}).fills,[[33,72]]);
  const underground={level:'B1',passages:[{}],exits:[]};
  assert.deepEqual(paint({px:12,py:56,boxes}).fills,[[24,60]]);
  assert.deepEqual(paint({px:12,py:56,boxes,underground}).fills,[]);
});

test('expanded selected pill avoids the legend and impossible placements leave no hit target',()=>{
  const boxes={'map-navigation-legend':[0,0,300,44]};
  const {markers}=paint({boxes,selected:[80,36],px:180,py:100});
  const pill=markers.find(m=>m.place);
  assert.ok(pill.rect.y>=44);
  assert.equal(pill.labelRect,pill.rect);
  assert.ok(pill.hitRect.y<=pill.rect.y);
  const blocked=paint({boxes:{'map-navigation-legend':[0,0,390,180]},selected:[80,36]});
  assert.deepEqual(blocked.fills,[]);
  assert.deepEqual(blocked.markers,[]);
});
