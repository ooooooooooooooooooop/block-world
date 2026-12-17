import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir,readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture } from './helpers/city-route-world.mjs';
import { createWorld } from '../src/world.mjs';

// Maximum number of each existing call expression. Deleting a site is allowed.
const allowed = {
  'environment-lighting.mjs':{'PointLight(0xffffff,0,14,2)':1},
  'character-creator-v2.mjs':{'requestAnimationFrame(animate)':2},
  'app-map.mjs':{'requestAnimationFrame(()=>{':1},
  'app.mjs':{'requestAnimationFrame(()=>document.querySelector(section)':1,
    'requestAnimationFrame(tick)':3,'requestAnimationFrame(run)':1,
    'requestAnimationFrame(()=>setTimeout(()=>{':1,'requestAnimationFrame(()=>{':1}
};
test('PointLight and animation frame call sites stay within the HEAD inventory',async()=>{
  for(const file of await readdir('src',{recursive:true})){
    if(!/\.[cm]?[jt]sx?$/.test(file))continue;
    const source=await readFile(join('src',file),'utf8');
    const budget={...allowed[file.replaceAll('\\','/')]};
    for(const match of source.matchAll(/\b(?:PointLight|requestAnimationFrame)\s*(?:\?\.\s*)?\(/g)){
      const tail=source.slice(match.index,match.index+120).replace(/\s+/g,'');
      const prefix=Object.keys(budget).find(p=>tail.startsWith(p));
      assert.ok(prefix && budget[prefix]>0,file+': '+tail.slice(0,75));
      budget[prefix]--;
    }
  }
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
  "setClockHour": 1,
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
