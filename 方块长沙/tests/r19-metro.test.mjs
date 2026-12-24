import test from 'node:test';
import assert from 'node:assert/strict';
import {SURFACE_METRO_EXITS as exits} from '../src/wuyi-metro-exits.mjs';
import {mapProjection} from '../src/map-navigation.mjs';
import {computeMinimapView} from '../src/game-hud.mjs';
import {pickCityMapMarker, buildHitRect} from '../src/app-map.mjs';
import {centeredMapRect, formatMetroClusterLabel, layoutMetroMarkers} from '../src/metro-map-layer.mjs';

const center = {x:-2850,z:130};
function view(width, height, scale, locale) {
  return {width,height,locale,project:mapProjection(center.x,center.z,scale,width,height),
    protectedRects:[centeredMapRect(width/2,height/2,24,24)],
    protectedSegments:[[[0,12],[width,12]]]};
}
const repeats = markers => markers.length - new Set(markers.map(m => m.label)).size;
function overlapArea(a,b) {
  return Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)) *
    Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
}

for (const locale of ['zh','en']) {
  for (const [width,height,scale] of [[960,540,.36],[320,280,.36],[160,160,computeMinimapView(160,center).scale]]) {
    test(`Wuyi ${width}x${height} ${locale}: repeated counts become distinct without moving any pick target`,()=>{
      const options = view(width,height,scale,locale);
      const before = layoutMetroMarkers(exits,{...options,formatClusterLabel:n=>formatMetroClusterLabel(n,locale)});
      const after = layoutMetroMarkers(exits,options);
      assert.equal(repeats(before),1);
      assert.equal(repeats(after),0);
      assert.deepEqual(after.map(m=>m.label),['M1·M8','M2·M4','M7','M5']);
      assert.deepEqual(after.map(({label,...rest})=>rest),before.map(({label,...rest})=>rest));
      assert.deepEqual(layoutMetroMarkers([...exits].reverse(),options),after);
      const hits = after.map(m=>({...m,exit:exits.find(e=>e.id===m.exitIds[0]),
        hitRect:buildHitRect(m.rect.x+m.rect.width/2,m.rect.y+m.rect.height/2)}));
      for (const {rect,exitIds} of hits) {
        for (const other of [...options.protectedRects,...after.map(m=>m.rect)]) {
          if (other!==rect) assert.equal(overlapArea(rect,other),0);
        }
        assert.ok(rect.y>14);
        for (const offset of [1,rect.width/2,rect.width-1]) {
          const pick=pickCityMapMarker(hits,rect.x+offset,rect.y+rect.height/2);
          assert.deepEqual(pick.exitIds,exitIds);
          assert.equal(pick.exit.id,exitIds[0]);
        }
      }
      assert.deepEqual(after.flatMap(m=>m.exitIds).sort(),['1','2','4','5','7','8']);
    });
  }
}

test('measured wide combinations fall back in place, without suppressing the other group',()=>{
  const options=view(320,280,.36,'zh');
  const markers=layoutMetroMarkers(exits,{...options,measureText:text=>text==='M1·M8'?120:40});
  assert.deepEqual(markers.map(m=>m.label),['2 个地铁口','M2·M4','M7','M5']);
  assert.equal(markers[0].rect.width,56);
});

test('default canvas measurement uses the drawing font and respects the padded width boundary',()=>{
  const previous=globalThis.document;
  const context={
    measureText(text) {
      assert.equal(this.font,'700 10px TestMapFont');
      // The original Chinese count occupies 67 px, including 12 px padding.
      return {width:text==='M1·M8'?55.1:55};
    },
  };
  try {
    globalThis.document={
      documentElement:{},
      defaultView:{getComputedStyle:()=>({getPropertyValue:()=> 'TestMapFont'})},
      createElement:()=>({getContext:()=>context}),
    };
    const markers=layoutMetroMarkers(exits,view(320,280,.36,'zh'));
    assert.deepEqual(markers.map(m=>m.label),['2 个地铁口','M2·M4','M7','M5']);
  } finally {
    if (previous===undefined) delete globalThis.document;
    else globalThis.document=previous;
  }
});

test('mixed stations, unknown station or missing exit number retain the count',()=>{
  for (const change of [{stationName:'另一站'},{stationName:''},{id:undefined},{id:''}]) {
    const sample=exits.map(e=>e.id==='8'?{...e,...change}:e);
    const markers=layoutMetroMarkers(sample,view(320,280,.36,'en'));
    assert.deepEqual(markers.map(m=>m.label),['2 metro exits','M2·M4','M7','M5']);
  }
});

test('zoom keeps unique counts and single exits, with numeric ordering only in display text',()=>{
  const sample=exits.map(e=>e.id==='4'?{...e,id:'10'}:e);
  const pair=layoutMetroMarkers(sample,view(320,280,.36,'zh')).find(m=>m.label==='M2·M10');
  assert.deepEqual(pair.exitIds,['10','2']);
  for (const locale of ['zh','en']) {
    const far=layoutMetroMarkers(exits,view(960,540,.03,locale));
    assert.deepEqual(far.map(m=>m.label),[locale==='zh'?'6 个地铁口':'6 metro exits']);
    const near=layoutMetroMarkers(exits,view(960,540,1,locale));
    assert.deepEqual(near.map(m=>m.label).sort(),['M1','M2','M4','M5','M7','M8']);
  }
});
