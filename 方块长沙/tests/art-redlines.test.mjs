import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir,readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture } from './helpers/city-route-world.mjs';
import { createWorld } from '../src/world.mjs';

// Maximum number of each existing call expression. Deleting a site is allowed.
const allowed = {
  'character-creator-v2.mjs':{
    'requestAnimationFrame(animate)':2,
    'requestAnimationFrame(runNextStage)':2,
  },
  'app-map.mjs':{'requestAnimationFrame(()=>{':1},
  'home-shell.mjs':{'requestAnimationFrame(()=>{rafId=null;startNow();})':1},
  'app.mjs':{'requestAnimationFrame(()=>document.querySelector':2,
    'requestAnimationFrame(tick)':3,'requestAnimationFrame(run)':1,
    'requestAnimationFrame(finish)':1,
    'requestAnimationFrame(()=>setTimeout(runNext,0))':2,
    'requestAnimationFrame(()=>setTimeout(()=>{':3,
    'requestAnimationFrame(()=>{if(expired)return;':1,
    'requestAnimationFrame(()=>{':1}
};

const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'throw', 'case', 'default', 'delete', 'void', 'typeof',
  'await', 'yield', 'in', 'instanceof', 'new', 'else', 'do', 'of',
]);
const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$]/;
const NUMBER_START = /[0-9]/;

function stripJsComments(source){
  let out='',i=0,quote=null,templateDepth=0,expectRegex=true;
  const braceStack=[];
  while(i<source.length){
    const ch=source[i],next=source[i+1];
    if(quote){
      out+=ch;
      if(ch==='\\'&&i+1<source.length){out+=next;i+=2;continue;}
      if(quote==='`'&&ch==='$'&&next==='{'){out+=next;braceStack.push(0);templateDepth++;quote=null;expectRegex=true;i+=2;continue;}
      if(ch===quote){quote=null;expectRegex=false;}
      i++;continue;
    }
    if(ch==='/'&&next==='/'){
      while(i<source.length&&source[i]!=='\n'){out+=' ';i++;}
      continue;
    }
    if(ch==='/'&&next==='*'){
      out+='  ';i+=2;
      while(i<source.length&&!(source[i]==='*'&&source[i+1]==='/')){
        out+=source[i]==='\n'?'\n':' ';
        i++;
      }
      if(i<source.length){out+='  ';i+=2;}
      continue;
    }
    if(ch==='/'&&expectRegex){
      out+=ch;i++;
      let inCharClass=false;
      while(i<source.length){
        const rc=source[i];
        if(rc==='\n'||rc==='\r')break;
        out+=rc;i++;
        if(rc==='\\'&&i<source.length&&source[i]!=='\n'&&source[i]!=='\r'){
          out+=source[i];i++;continue;
        }
        if(rc==='['&&!inCharClass){inCharClass=true;continue;}
        if(rc===']'&&inCharClass){inCharClass=false;continue;}
        if(rc==='/'&&!inCharClass)break;
      }
      while(i<source.length&&/[a-zA-Z]/.test(source[i])){out+=source[i];i++;}
      expectRegex=false;
      continue;
    }
    if(ch==='\''||ch==='"'||ch==='`'){quote=ch;out+=ch;i++;continue;}
    if(templateDepth>0){
      if(ch==='{')braceStack[braceStack.length-1]++;
      else if(ch==='}'){
        if(braceStack[braceStack.length-1]===0){braceStack.pop();templateDepth--;quote='`';out+=ch;i++;continue;}
        braceStack[braceStack.length-1]--;
      }
    }
    if(/\s/.test(ch)){out+=ch;i++;continue;}
    if((ch==='+'&&next==='+')||(ch==='-'&&next==='-')){out+=ch+next;i+=2;continue;}
    if(IDENT_START.test(ch)){
      let word=ch;
      out+=ch;i++;
      while(i<source.length&&IDENT_PART.test(source[i])){word+=source[i];out+=source[i];i++;}
      expectRegex=REGEX_PREFIX_KEYWORDS.has(word);
      continue;
    }
    if(NUMBER_START.test(ch)||(ch==='.'&&NUMBER_START.test(next))){
      out+=ch;i++;
      while(i<source.length&&/[0-9A-Za-z_.]/.test(source[i])){out+=source[i];i++;}
      expectRegex=false;
      continue;
    }
    expectRegex=!(')]'.includes(ch));
    out+=ch;i++;
  }
  return out;
}

function assertCallSiteInventory(file,source,inventory=allowed){
  const code=stripJsComments(source);
  const budget={...inventory[file.replaceAll('\\','/')]};
  for(const match of code.matchAll(/\b(?:PointLight|requestAnimationFrame)\s*(?:\?\.\s*)?\(/g)){
    const tail=code.slice(match.index,match.index+120).replace(/\s+/g,'');
    const prefix=Object.keys(budget).find(p=>tail.startsWith(p));
    assert.ok(prefix && budget[prefix]>0,file+': '+tail.slice(0,75));
    budget[prefix]--;
  }
}

test('PointLight and animation frame call sites stay within the HEAD inventory',async()=>{
  for(const file of await readdir('src',{recursive:true})){
    if(!/\.[cm]?[jt]sx?$/.test(file))continue;
    const source=await readFile(join('src',file),'utf8');
    assertCallSiteInventory(file,source);
  }
});

test('call-site inventory detector ignores comments while rejecting real PointLight and rAF additions',()=>{
  // Positive: comments mentioning PointLight / requestAnimationFrame do not trigger false positives.
  assert.doesNotThrow(()=>assertCallSiteInventory('app/hud-presenter.mjs',`
    /**
     * - Zero DOM globals, zero PointLight (0), zero requestAnimationFrame (headless Node safe).
     */
    // Also safe: new PointLight(0xffffff) and requestAnimationFrame(loop) in line comments
    export const ok = true;
  `));
  // Positive: existing allowlisted call within budget passes.
  assert.doesNotThrow(()=>assertCallSiteInventory('app-map.mjs','ui.mapFrame = requestAnimationFrame(()=>{ draw(); });'));

  // Negative: real PointLight constructor or call is rejected.
  assert.throws(()=>assertCallSiteInventory('app/hud-presenter.mjs','const l = new THREE.PointLight(0xffffff, 1);'));
  assert.throws(()=>assertCallSiteInventory('app/hud-presenter.mjs','const l = new PointLight(0xffffff, 1);'));
  // Negative: real rAF call (including optional chaining) in non-allowlisted file is rejected.
  assert.throws(()=>assertCallSiteInventory('app/hud-presenter.mjs','window.requestAnimationFrame(loop);'));
  assert.throws(()=>assertCallSiteInventory('app/hud-presenter.mjs','window.requestAnimationFrame?.(loop);'));
  // Negative: string containing // does not mask a real call on the same line.
  assert.throws(()=>assertCallSiteInventory('app/hud-presenter.mjs','const u = "https://example.com"; requestAnimationFrame(loop);'));
  // Negative: regex literal containing // inside [...] does not swallow subsequent calls on the same line.
  assert.throws(()=>assertCallSiteInventory('app/hud-presenter.mjs','const r = /[//]/; new PointLight();'));
  assert.throws(()=>assertCallSiteInventory('app/hud-presenter.mjs','const r = /[//]/; requestAnimationFrame(fn);'));
  assert.throws(()=>assertCallSiteInventory('app/hud-presenter.mjs','/[//]/; new PointLight(); requestAnimationFrame(fn);'));
  // Positive: division followed by line comment still strips the comment.
  assert.doesNotThrow(()=>assertCallSiteInventory('app/hud-presenter.mjs','const x = a / b; // new PointLight(); requestAnimationFrame(fn);'));
  // Negative: exceeding budget in an allowlisted file is rejected.
  assert.throws(()=>assertCallSiteInventory('app-map.mjs','requestAnimationFrame(()=>{}); requestAnimationFrame(()=>{});'));
});
const published={
  "capture": 0,
  "dispose": 0,
  "endInteraction": 0,
  "getAmbience": 0,
  "getCitizenState": 0,
  "getClockState": 0,
  "getEyeLevelStreetscape": 0,
  "getHistoricStreetsEvidence": 0,
  "getInteractionCandidate": 0,
  "getIntersectionSignalTime": 0,
  "getLastCapture": 0,
  "getLocalMap": 0,
  "getLocalMapRevision": 0,
  "getMapPlaces": 0,
  "getMapPose": 0,
  "getNpcMapPositions": 0,
  "getNpcStates": 0,
  "getPhotoResumeFov": 0,
  "getPhotoSubjects": 0,
  "getPlaceBindings": 0,
  "getPlaceDestination": 0,
  "getPlaceInteractionCandidate": 0,
  "getPublicElevatedAreaMap": 0,
  "getQuality": 0,
  "getRenderGroundContacts": 0,
  "getSceneEvidence": 0,
  "getScenicArrival": 0,
  "getScenicEvidence": 0,
  "getScenicRoutes": 0,
  "getSignalTraffic": 0,
  "getSourceModelEvidence": 0,
  "getStandingSupport": 0,
  "getState": 0,
  "getSurfaceEvidence": 0,
  "getTravelState": 0,
  "getVisibleSurfaceEvidence": 0,
  "getWalkConnectionEvidence": 0,
  "getWalkCorridorEvidence": 0,
  "getWalkingSurfaceAt": 0,
  "getWuyiLocationAt": 0,
  "getWuyiUndergroundMap": 0,
  "hasBuiltNeighborhood": 0,
  "inspectBikeSite": 0,
  "inspectStepContact": 0,
  "inspectVehicleMotion": 0,
  "interact": 0,
  "planPlaceRoute": 2,
  "planWalkingRoute": 2,
  "planWuyiReturnToSurface": 0,
  "pumpStreaming": 1,
  "quickTravelTo": 1,
  "render": 1,
  "requestBikeDismount": 0,
  "requestBikeToggle": 0,
  "resetRealtimeClock": 0,
  "resize": 0,
  "restore": 1,
  "restoreClock": 1,
  "retryStreaming": 0,
  "ringBikeBell": 0,
  "setAutoWalk": 1,
  "setCameraFov": 1,
  "setCameraMode": 1,
  "setClockHour": 0,
  "setClockPlaying": 1,
  "setClockSuspended": 1,
  "setPhotoAspect": 1,
  "setPhotoMode": 2,
  "setPhotoView": 1,
  "setPlayerAppearance": 1,
  "setQuality": 1,
  "setReviewLabelsVisible": 0,
  "setRoute": 1,
  "setTime": 1,
  "setTimeFlow": 1,
  "setTimeMode": 1,
  "setTimeOfDay": 1,
  "setWeather": 1,
  "setWelcomePreview": 1,
  "stopMovement": 1,
  "traceWalk": 0,
  "update": 1
};
const nonEnumerable={
  "actStreetPlay": 2,
  "applyBrandSlot": 1,
  "applyStreetEconomyEffects": 1,
  "applyStreetPeerToyAction": 1,
  "attachFriends": 1,
  "canMountVehicle": 0,
  "cancelFishing": 0,
  "debug": "object",
  "enterVenue": 1,
  "exitStreetPlay": 0,
  "exitVenue": 0,
  "findDealership": 1,
  "findNearbyStreetLife": 0,
  "garageDeparture": 2,
  "getBetaRenderState": 0,
  "getDeliveryEvidence": 0,
  "getDriverMotion": 1,
  "getFishMarketPricing": 0,
  "getGarageParkedVehicle": 0,
  "getRideDisplay": 0,
  "getStreetLifeSpots": 0,
  "getStreetPlayState": 0,
  "getStreetToyState": 0,
  "getVenueInteraction": 0,
  "inspectFriends": 0,
  "issueVenueServiceToken": 1,
  "mountGarageVehicle": 2,
  "openTaxiSession": 1,
  "reactToNightMarketFood": 0,
  "removeParkedGarageVehicle": 1,
  "removeStreetPeerPresentation": 1,
  "requestVehicleMount": 1,
  "restoreHomeSpawn": 1,
  "restoreStreetToyEquipment": 1,
  "setFishingAudio": 1,
  "setFishingLoadout": 0,
  "setStreetPeerPresentation": 2,
  "setTaxiLanding": 1,
  "setVehicleLoadout": 2,
  "stageDealerVehicle": 3,
  "syncPrivateGarage": 2,
  "syncTaxiPassenger": 2,
  "venueServicePosition": 1
};
test('createWorld preserves published and non-enumerable methods and signatures',async t=>{
  const {options}=fixture(t);
  const createEl=globalThis.document.createElement;
  globalThis.document.createElement=(...args)=>{
    const el=createEl(...args);
    const getCtx=el.getContext;
    el.getContext=(...cargs)=>new Proxy(getCtx(...cargs),{get:(target,key)=>key==='getImageData'?undefined:target[key]});
    return el;
  };
  const world=await createWorld(options);
  try {
    for(const [key,expected] of Object.entries({...published,...nonEnumerable})){
      assert.ok(Object.hasOwn(world,key),key);
      assert.equal(Object.prototype.propertyIsEnumerable.call(world,key),Object.hasOwn(published,key),key);
      const member=world[key];
      assert.equal(typeof member==='function'?member.length:typeof member,expected,key);
    }
  }finally{world.dispose();}
});
