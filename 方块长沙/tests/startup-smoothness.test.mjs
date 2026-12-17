import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createStartupStages} from '../src/startup-scheduler.mjs';
import {allowSignFonts,drawFittedText,loadCityFonts,refreshSignTextures} from '../src/typography.mjs';

const app=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
test('font readiness selects the visible title sample without enumerating faces',async()=>{
  const calls=[];
  const doc={documentElement:{},querySelector:()=>({textContent:'长沙 Changsha'}),
    defaultView:{getComputedStyle:()=>({getPropertyValue:()=>'"City Sans",sans-serif'})},
    fonts:{load:(...args)=>calls.push(args),get ready(){throw Error('global readiness');}}};
  await loadCityFonts(doc);
  assert.deepEqual(calls,[['600 16px "City Sans"','长沙 Changsha']]);
});

test('atlas labels render a fallback then repaint and upload together',async()=>{
  const requests=[],drawn=[];
  const doc={fonts:{check:()=>false,load:async(face,text)=>requests.push({face,text})},
    createElement:()=>({getContext:()=>({drawImage(){}})})};
  const canvas={ownerDocument:doc};
  const context={canvas,getTransform:()=>({a:1,b:0,c:0,d:1,e:12,f:4}),
    save(){},restore(){},resetTransform(){},setTransform(){},clearRect(){},drawImage(){},
    measureText:()=>({width:20}),fillText(text){drawn.push([text,this.font]);}};
  const options={width:80,height:16,family:'"City Sans",sans-serif'};
  drawFittedText(context,'茶 A',options);drawFittedText(context,'长沙',options);
  assert.ok(drawn.every(([,font])=>!font.includes('City Sans')));
  assert.equal(requests.length,0);
  allowSignFonts();await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(requests.length,1);assert.equal(requests[0].text,'茶 A长沙');
  assert.ok(drawn.slice(2).every(([,font])=>font.includes('City Sans')));
  let uploads=0;
  const texture={image:canvas,set needsUpdate(value){if(value)uploads++;}};
  const scene={traverse:visit=>visit({material:[{map:texture},{map:texture}]})};
  refreshSignTextures(scene);refreshSignTextures(scene);
  assert.equal(uploads,1);
});

test('stage marks are idempotent and demand changes the serial idle order',async()=>{
  const callbacks=[],marks=[],ran=[];
  const stages=createStartupStages({clock:{mark:key=>marks.push(key)},idle:fn=>callbacks.push(fn)});
  stages.mark('start-button-ready');stages.mark('start-button-ready');
  assert.deepEqual(marks,['city-start-button-ready']);
  let release;
  stages.enqueue('guide',()=>ran.push('guide'));
  stages.enqueue('language',()=>new Promise(done=>{ran.push('language');release=done;}));
  stages.prioritize(['language']);
  assert.equal(callbacks.length,0);
  stages.allowWarmup();stages.allowWarmup();
  const first=callbacks.shift()();
  stages.enqueue('sources',()=>ran.push('sources'));
  assert.deepEqual(ran,['language']);assert.equal(callbacks.length,0);
  release();await first;
  await callbacks.shift()();await callbacks.shift()();
  assert.deepEqual(ran,['language','guide','sources']);assert.equal(callbacks.length,0);
});

test('entry keeps visual enhancements outside required promises and passes the imported street catalog',()=>{
  assert.match(app,/import streetLifeCatalog from '[^']+street-life\.json'/);
  assert.match(app,/createWorld\(\{[^\n]*\bstreetLifeCatalog,/);
  const boot=app.slice(app.indexOf('async function boot()'));
  const barrier=boot.slice(boot.indexOf('=await Promise.all(['),boot.indexOf('manifest=worldManifest'));
  assert.ok(barrier.includes('environmentObjectsPromise'));assert.doesNotMatch(barrier,/fontsPromise|pack6Art/);
  assert.match(app,/session\.started && startup\.has\('neighborhood-ready'\)[^\n]+world\.hasBuiltNeighborhood\(\)/);
  assert.match(app,/startup\.mark\('catalog-warmup'\);startup\.allowWarmup\(\)/);
  const catalogs=app.slice(app.indexOf('function queueBackgroundCatalogs'),app.indexOf('function prioritizeCatalogs'));
  assert.doesNotMatch(catalogs,/Promise\.all/);
  assert.equal([...catalogs.matchAll(/^ catalog\('/gm)].length+1,11);
});
