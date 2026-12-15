import assert from 'node:assert/strict';
import test from 'node:test';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createWorld} from '../src/world.mjs';
function testRenderer(render){
  return {shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render,setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){}};
}
test('createWorld keeps the published API enumerable keys',async t=>{
  const gradient={addColorStop(){}};
  const drawing=new Proxy({}, {get:(object,key)=>object[key]??(()=>gradient)});
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{delete globalThis.document;});
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const tile=(iz,points)=>({key:`0_${iz}`,ix:0,iz,terrain,roads:[
    {id:iz+1,kind:'residential',width:12,walkable:true,points},
  ]});
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  const manifest={schemaVersion:1,chunkSize:128,start:{x:44,z:120},chunks:{
    '0_0':tile(0,[[44,10,12],[44,10,129]]),
  }};
  let renderedPlayer;
  const rendererFactory=()=>testRenderer(scene=>{
    renderedPlayer=scene.getObjectByName('block-person-player')??renderedPlayer;
  });
  const world=await createWorld({canvas,manifest,rendererFactory,sourceModelFactory,playerAppearance:{shirtColor:2,eyeShape:2}});
  t.after(world.dispose);
  assert.ok(world.debug);
  for(const key of ['getStreetLifeSpots','findNearbyStreetLife','applyBrandSlot','getStreetPlayState','actStreetPlay',
    'attachFriends','inspectFriends','exitStreetPlay','applyStreetEconomyEffects','getStreetToyState',
    'restoreStreetToyEquipment','setStreetPeerPresentation','applyStreetPeerToyAction','removeStreetPeerPresentation',
    'setVehicleLoadout','canMountVehicle','requestVehicleMount','getRideDisplay','getDeliveryEvidence']){
    assert.deepEqual(Object.getOwnPropertyDescriptor(world,key),{
      value:world[key],enumerable:false,configurable:false,writable:false,
    },key);
    assert.equal(typeof world[key],'function',key);
  }
  assert.equal(world.getStreetPlayState().trick,null);
  assert.equal(world.actStreetPlay('trick-start'),false);
  assert.equal(world.actStreetPlay('trick-input','jump'),false);
  assert.equal(world.actStreetPlay('trick-cancel'),false);
  assert.equal(world.getStreetPlayState().trick,null);
  for(const key of Object.keys(world).filter(name=>/^(get|inspect|trace)/.test(name))){
    assert.equal(typeof world.debug[key],'function',key);
  }
  assert.deepEqual(world.debug.getMapPose(),world.getMapPose());
  assert.deepEqual(Object.keys(world).sort(),[
    'capture',
    'dispose',
    'endInteraction',
    'getAmbience',
    'getCitizenState',
    'getClockState',
    'getEyeLevelStreetscape',
    'getHistoricStreetsEvidence',
    'getInteractionCandidate',
    'getIntersectionSignalTime',
    'getLastCapture',
    'getLocalMap',
    'getLocalMapRevision',
    'getMapPlaces',
    'getMapPose',
    'getNpcMapPositions',
    'getNpcStates',
    'getPhotoResumeFov',
    'getPhotoSubjects',
    'getPlaceBindings',
    'getPlaceDestination',
    'getPlaceInteractionCandidate',
    'getPublicElevatedAreaMap',
    'getQuality',
    'getRenderGroundContacts',
    'getSceneEvidence',
    'getScenicArrival',
    'getScenicEvidence',
    'getScenicRoutes',
    'getSignalTraffic',
    'getSourceModelEvidence',
    'getStandingSupport',
    'getState',
    'getSurfaceEvidence',
    'getTravelState',
    'getVisibleSurfaceEvidence',
    'getWalkConnectionEvidence',
    'getWalkCorridorEvidence',
    'getWalkingSurfaceAt',
    'getWuyiLocationAt',
    'getWuyiUndergroundMap',
    'hasBuiltNeighborhood',
    'inspectBikeSite',
    'inspectStepContact',
    'inspectVehicleMotion',
    'interact',
    'planPlaceRoute',
    'planWalkingRoute',
    'planWuyiReturnToSurface',
    'pumpStreaming',
    'quickTravelTo',
    'render',
    'requestBikeDismount',
    'requestBikeToggle',
    'resetRealtimeClock',
    'resize',
    'restore',
    'restoreClock',
    'retryStreaming',
    'ringBikeBell',
    'setAutoWalk',
    'setCameraFov',
    'setCameraMode',
    'setClockHour',
    'setClockPlaying',
    'setClockSuspended',
    'setPhotoAspect',
    'setPhotoMode',
    'setPhotoView',
    'setPlayerAppearance',
    'setQuality',
    'setReviewLabelsVisible',
    'setRoute',
    'setTime',
    'setTimeFlow',
    'setTimeMode',
    'setTimeOfDay',
    'setWeather',
    'setWelcomePreview',
    'stopMovement',
    'traceWalk',
    'update',
  ]);
  world.render();
  const root=renderedPlayer, cameraProp=root.getObjectByName('travel-camera');
  assert.equal(root.getObjectByName('shirt-body').material.color.getHex(),0xad704f);
  assert.equal(root.getObjectByName('eye-white').scale.y,1.32);
  const mapPose=world.getMapPose();
  assert.equal(world.setPlayerAppearance({eyeSpacing:1,mouthShape:2,hairStyle:4}),true);
  assert.equal(world.setPlayerAppearance({eyeSpacing:1,mouthShape:2,hairStyle:4}),false);
  world.render();
  assert.equal(renderedPlayer,root);
  assert.equal(root.getObjectByName('travel-camera'),cameraProp);
  assert.equal(root.getObjectByName('eye-white').position.x,-.038);
  assert.equal(root.getObjectByName('mouth').scale.y,2.3);
  assert.ok(root.getObjectByName('hair-bun'));
  assert.deepEqual(world.getMapPose(),mapPose);
});
