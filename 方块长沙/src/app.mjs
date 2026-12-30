import {bindHomeMenu} from './home-menu.mjs';
import {encodePlayerAppearance,normalizePlayerAppearance} from './player-appearance.mjs';
import {normalizeCharacterIdentityV2} from './character-creator-v2.mjs';
// lazy-loaded via dynamic import(): lan-panel.mjs
import {cityServerUrl,connectCity,createOnlineClient} from './online-client.mjs';
import {resolveSpawnPresets, pickSpawnPreset} from './spawn-presets.mjs';
import {parseEntryIntent, createEntryAttempts, isCommunityConfirmation} from './entry-intent.mjs';
import {createInvitationSession} from './room-invitation.mjs';
import {mountServerPanel} from './server-panel.mjs';
import {prepareEntryConnection} from './online-client.mjs';
import {createCityContext} from './city-context.mjs';
import {normalizePortableProfile} from './profile-portable.mjs';
import {portableImportFingerprints,isPortableImportRetry} from './portable-import-guard.mjs';
import {resolveUniversalVehicleEntitlement,vehicleSpec} from './vehicle-contract.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: economy-store.mjs
import {createDriverSession,getDriverVehicleEligibility} from './driver-session.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: housing-catalog.mjs
import {createOverlayManager,resolvePhoneLayoutMode} from './overlay-manager.mjs';
import {computeSafeTouchLayout} from './touch-controls.mjs';
import {copyDiagnosticsReport,createBetaDiagnostics} from './beta-diagnostics.mjs';
import {createActivityCoordinator} from './activity-coordinator.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: night-market.mjs
// lazy-loaded via dynamic import(): changsha-easter-eggs.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: economy-ui.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: changsha-milktea.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: noodle-shop.mjs
import {MOVE_SPEED} from './motion.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: economy-core.mjs
import {DEFAULT_FISHING_LOADOUT,PRODUCTS,quoteSharedRideFee} from './economy-catalog.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: scooter-session.mjs
import {PHONE_CATALOG,STARTER_PHONE_ID,getPhoneModel} from './phone-catalog.mjs';
import {createSmartphoneOS,PHONE_APPS} from './smartphone-os.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: phone-app-features.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: game-hud.mjs (phone map & driver line)
import {RENTAL_SHOPS} from './rental-shop.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: fashion-barber.mjs
import streetLifeCatalog from '../data/street-life.json' with {type:'json'};
import {buildCommerceRouteTarget} from './commerce-route-target.mjs';
import {quoteTaxiFare} from './taxi-service.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: delivery-routes.mjs
// lazy-loaded via dynamic import(): delivery.mjs
// lazy-loaded via dynamic import(): food-play.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: food-purchase-handoff.mjs
import {prefetchSpawnChunk} from './chunk-streaming.mjs';
import {createAdaptiveStartupBudget,createStartupStages,driveStartupFrames} from './startup-scheduler.mjs';
import {createSpawnHydrationCoordinator} from './spawn-hydration-coordinator.mjs';
import {BOOT_PHASES,createBootPrefetchStateMachine} from './world/welcome-director.mjs';
import {createWelcomeEntry,createWelcomeRevealGate,WELCOME_QUEUED_MESSAGE} from './app/welcome-entry.mjs';
import {createFrameBudgetScheduler,DEFAULT_FRAME_BUDGET_MS,DEFAULT_STAGE_QUOTAS_MS} from './frame-budget.mjs';
import {createFrameMetrics} from './frame-metrics.mjs';
import {bindStaticLocale,getLocale,html,localizedText,LOCALE_KEY,message,PROGRESS_KEY,TIME_EASTER_EGG_NOTICE,readLocale,registerPlaceNames,setLocale,setLocaleAsync,t} from './i18n.mjs';
import { formatClockHour, PRESET_HOURS } from './time-of-day.mjs';
import {WebGLRenderer} from 'three';
import {allowSignFonts,loadCityFonts,refreshSignTextures} from './typography.mjs';
import {withCompoundPlaces} from './scenic-compounds.mjs';
import {createWalletTicker} from './wallet-ticker.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: mobility-sheet-ui.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: mobility-sheet-ui.mjs (namespace)
import {applyStreetActionPriority,pickPrimaryStreetAction} from './street-action-priority.mjs';
import {applyHudEntryMap} from './hud-entry-map.mjs';
import {createSoloRideChallenge,formatSoloRideTelemetry,resolveSoloRideEligibility,SOLO_RIDE_REQUIRE_VEHICLE_EN,SOLO_RIDE_REQUIRE_VEHICLE_ZH} from './solo-ride-challenge.mjs';
import {placeBasisCopy,renderBasisDisclosure} from './place-basis-copy.mjs';
import {buildEmoteWheel} from './emote-wheel-ui.mjs';
import {buildPisTicker} from './transit-pis-hud.mjs';
import {createRouteLifecycle,normalizeReachableFallback,formatDestinationHint} from './app/route-lifecycle.mjs';
import {mergePlaceEntries,rankPlacesByQuery} from './app/place-search.mjs';
import {expandRuntimePois} from './pois-slim.mjs';
import {createChunkedBuildingExteriorResolver} from './building-exteriors.mjs';
// lazy-loaded via dynamic import(): social-emotes.mjs
import {buildTaxiRoadGraph,createWorld,planTaxiRoadTrip} from './world.mjs';
import {runActorFrame} from './actor-motion.mjs';
import {buildGraphAsync,loadGraphViaWorker,routeProjections} from './routes.mjs';

import {createJourney} from './journey.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: story-quests.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: photo-scoring.mjs
import {planCurrentRoute,resumeDestination} from './route-resume.mjs';
import {CITY_ITINERARIES,createPassportLedger,UNKNOWN_DISTRICT,DISTRICTS} from './itineraries.mjs';
import {createBreadcrumbTrail} from './map-navigation.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: game-hud.mjs
import {createPlaySession} from './play-session.mjs';
import {isWeatherMode} from './city-weather.mjs';
import {bindGameInput,bindMinimapTap,focusModal,restoreModalFocus} from './game-input.mjs';
import {nearbyPlaceDestinations} from './place-interactions.mjs';
import {compileDistrictBoundaries,createArrivalBannerTracker,districtAt} from './arrival-banner.mjs';
import {createDistrictFacadeContext} from './building-facade-look.mjs';
import {createChunkedHeightEvidenceResolver,expandRuntimeHeightEvidence} from './building-dimensions.mjs';



import {normalizePhotoFilter} from './photo-filters.mjs';
import {sha256} from './browser-crypto.mjs';
import {createCityExperience,bearingTo,canQuickTravel,filterPlacesForVisit,hasMapPosition,placeComponents,playerDistrict,productionPlaces,streetLifePlacesForMap,summarizeMapPlaces} from './city-experience.mjs';
import {dockVehicleKind} from './shared-dock-locator.mjs';
import {resolveOfficeLobbyDirectory} from './changsha-building-interiors.mjs';
import {VENUES} from './venue-registry.mjs';
import {settlementOffer,formatCoins} from './r17-offers.mjs';
import {resolvePrimary} from './r17-primary-action.mjs';
import {createVenueEntryInputGuard,resolveUnifiedInteractionFrame} from './actor-interaction.mjs';
import {describeNearestInteractableHint,resolveDistrictNpcGreeting} from './nearby-interaction.mjs';
import {buildMetroSearchEntries,summarizeMetroMarkerCounts} from './metro-map-layer.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
// lazy-loaded via gameplay-runtime-loader.mjs: npc-dialogue.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: poi-visuals.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: audio-guide-v2.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: city-stories.mjs
// lazy-loaded via gameplay-runtime-loader.mjs: hud-motion-a11y.mjs
import {createBootOrchestrator} from './app/boot-orchestrator.mjs';
import {createHudPresenter} from './app/hud-presenter.mjs';
import {prefetchExternalTextureManifest} from './pixel-surfaces.mjs';
import {loadGameplayRuntime,warmEntryModules} from './gameplay-runtime-loader.mjs';

const $=id=>document.getElementById(id);
const districts=['芙蓉区','天心区','岳麓区','开福区','雨花区','望城区'];
let journey,hud,hudPresenter=null,bootOrchestrator=null,input,experience,npcConversation,captureRequest=0,encodingRequest=null,audio,lastAudio=0,syncStaticLocale;
const session=createPlaySession();
let world,manifest,publicAreaCatalog,buildingHeightEvidence=null,pois=[],poiNarratives=null,poiNarrativesEn=null,npcDialogues=null,npcDialoguesV2=null,audioGuides=null,audioGuidesV2=null,audioGuidesEn=null,poiVisuals=null,pack6Art=null,walkStories=null,walkStoriesEn=null,walkRadioLang=getLocale()==='en'?'en':'zh',poiChronicles=null,dialoguePicker=null,sources={},report={},graph,mapData,selectedPoi,route,pendingRoute,auto=false,manualSimulation=false;
let easterEggFeed=null;
const EASTER_EGG_ACTIVITY_MAP=Object.freeze({walk:'walking',ride:'riding'});
let recentEasterAction=null;
function recordEasterEggAction(action,ttlMs=120000){
  if(typeof action==='string'&&action)recentEasterAction={action,until:performance.now()+ttlMs};
}
function currentEasterEggAction(now=performance.now()){
  if(!recentEasterAction)return null;
  if(now>recentEasterAction.until){recentEasterAction=null;return null;}
  return recentEasterAction.action;
}
let _easterEggLoadPromise=null;
let _deliveryMod=null,_deliveryLoadPromise=null;
let _foodPlayMod=null,_foodPlayLoadPromise=null;
let _socialEmotesMod=null,_socialEmotesLoadPromise=null;
let _runtimeLoadPromise=null;
let _mobilitySheetUiMod=null,mobilitySheetUi={};
let _fashionBarberMod=null,BARBER_SERVICES=[],BARBER_SHOP=null,FASHION_ITEMS=[],SERVICE_SHOPS=[];
let _nightMarketMod=null,NIGHT_MARKET_STALL=null;
let _noodleShopMod=null,NOODLE_SHOPS=[];
let _milkTeaMod=null,MILK_TEA_BRANDS=[];
let _foodPurchaseHandoffMod=null;
let _phoneAppFeaturesMod=null;
let _npcDialogueMod=null,DIALOGUE_ZONE_LABELS={};
let _economyStoreMod=null;
let _gameHudMod=null,MAP_MAX_SCALE=3,MAP_MIN_SCALE=0.0002,MAP_PLACE_CLUSTER_SCALE=0.04;
let _economyUiMod=null;
let _economyCoreMod=null,economyCodes={};
let _scooterSessionMod=null;
let _hudMotionA11yMod=null;
let _housingCatalogMod=null,HOUSING_CATALOG={};
let _deliveryRoutesMod=null,DELIVERY_INTERACTION_ROUTES=[];
let _storyQuestsMod=null;
let _photoScoringMod=null;
let _poiVisualsMod=null;
let _audioGuideV2Mod=null;
let _cityStoriesMod=null;
let _hudInitPromise=null;
const buildSharedRideSheet=(...args)=>_mobilitySheetUiMod?.buildSharedRideSheet?.(...args)??'';
const buildTaxiSheet=(...args)=>_mobilitySheetUiMod?.buildTaxiSheet?.(...args)??'';
const venueEntryGuard=createVenueEntryInputGuard();
let lastUnifiedInteractionFrame=null;
let deliveryRunCleaner=null;
let clockMinuteSub=null;
let taxiDefaultDeliveryRunId=null;
let taxiPreflightSeq=0;
let taxiPreflightState=null;
const getDeliveryRunCleaner=()=>{
  if(!deliveryRunCleaner&&typeof _gameHudMod?.createDeliveryRunCleaner==='function'){
    deliveryRunCleaner=_gameHudMod.createDeliveryRunCleaner();
  }
  return deliveryRunCleaner;
};
const getClockMinuteSub=()=>{
  if(!clockMinuteSub&&typeof _gameHudMod?.createClockMinuteSubscription==='function'){
    clockMinuteSub=_gameHudMod.createClockMinuteSubscription();
  }
  return clockMinuteSub;
};
const isNearServiceShop=(...args)=>_fashionBarberMod?.isNearServiceShop?.(...args)??false;
const quoteServiceTransaction=(...args)=>_fashionBarberMod?.quoteServiceTransaction?.(...args)??{ok:false};
const getNightMarketRushWave=(...args)=>_nightMarketMod?.getNightMarketRushWave?.(...args)??null;
const getNightMarketStall=(...args)=>_nightMarketMod?.getNightMarketStall?.(...args)??null;
const quoteNightMarketOrder=(...args)=>_nightMarketMod?.quoteNightMarketOrder?.(...args)??{ok:false,code:'INVALID_FOOD_ORDER'};
const isNearNightMarketStall=(...args)=>_nightMarketMod?.isNearNightMarketStall?.(...args)??false;
const createNoodleShopShift=(...args)=>_noodleShopMod?.createNoodleShopShift?.(...args);
const isNearNoodleShop=(...args)=>_noodleShopMod?.isNearNoodleShop?.(...args)??false;
const resolveMilkTeaShop=(...args)=>_milkTeaMod?.resolveMilkTeaShop?.(...args)??null;
const quoteMilkTeaOrder=(...args)=>_milkTeaMod?.quoteMilkTeaOrder?.(...args)??{ok:false,code:'INVALID_FOOD_ORDER'};
const isNearMilkTeaShop=(...args)=>_milkTeaMod?.isNearMilkTeaShop?.(...args)??false;
const canPickupMilkTea=(...args)=>_milkTeaMod?.canPickupMilkTea?.(...args)??false;
const createFoodPurchaseHandoff=(...args)=>_foodPurchaseHandoffMod?.createFoodPurchaseHandoff?.(...args);
const applyCameraFilterToImageData=(...args)=>_phoneAppFeaturesMod?.applyCameraFilterToImageData?.(...args);
const cameraFilterLabel=(...args)=>_phoneAppFeaturesMod?.cameraFilterLabel?.(...args)??(args[0]==='natural'?'原图自然':'');
const getAvailableCameraFilters=(...args)=>{
  const list=_phoneAppFeaturesMod?.getAvailableCameraFilters?.(...args);
  return Array.isArray(list)&&list.length?list:['natural'];
};
const resolveSplitViewState=(...args)=>_phoneAppFeaturesMod?.resolveSplitViewState?.(...args)??{ok:false,splitView:null};
const createDialoguePicker=(...args)=>_npcDialogueMod?.createDialoguePicker?.(...args)??null;
const representativeDialogue=(...args)=>_npcDialogueMod?.representativeDialogue?.(...args)??null;
const resolveDialogueZone=(...args)=>_npcDialogueMod?.resolveDialogueZone?.(...args)??'';
const resolveDialogueZoneV2=(...args)=>_npcDialogueMod?.resolveDialogueZoneV2?.(...args)??'';
const resolveNpcPersona=(...args)=>_npcDialogueMod?.resolveNpcPersona?.(...args)??{role:'',roleKey:''};
const commitDriverOrderSettlement=(...args)=>_economyStoreMod?.commitDriverOrderSettlement?.(...args);
const commitNightMarketPickup=(...args)=>_economyStoreMod?.commitNightMarketPickup?.(...args);
const openEconomyStore=(...args)=>_economyStoreMod?.openEconomyStore?.(...args);
const commitCityLifeDebit=(...args)=>_economyUiMod?.commitCityLifeDebit?.(...args);
const commitFoodOrder=(...args)=>_economyUiMod?.commitFoodOrder?.(...args);
const commitNoodleShiftPay=(...args)=>_economyUiMod?.commitNoodleShiftPay?.(...args);
const createEconomyUi=(...args)=>_economyUiMod?.createEconomyUi?.(...args)??null;

const formatEconomyError=(...args)=>_economyUiMod?.formatEconomyError?.(...args)??'';
const mountVehicleComparison=(...args)=>_economyUiMod?.mountVehicleComparison?.(...args);
const economyResult=(code,snapshot=null,effects=[])=>_economyCoreMod?.economyResult?_economyCoreMod.economyResult(code,snapshot,effects):{ok:code==='ok',code:code??null,snapshot,effects:Array.isArray(effects)?effects:[]};
const readEconomyState=(...args)=>_economyCoreMod?.readEconomyState?.(...args)??null;
const createScooterSession=(...args)=>_scooterSessionMod?.createScooterSession?.(...args)??null;
const driverJobLine=(...args)=>_gameHudMod?.driverJobLine?.(...args)??'';
const paintPhoneMap=(...args)=>_gameHudMod?.paintPhoneMap?.(...args);
const bindAudioControls=(...args)=>_gameHudMod?.bindAudioControls?.(...args);
const classifyPostcardSeries=(...args)=>_gameHudMod?.classifyPostcardSeries?.(...args)??'';
const completionReceiptText=(...args)=>_gameHudMod?.completionReceiptText?.(...args)??'';
const createGameHud=(...args)=>_gameHudMod?.createGameHud?.(...args)??null;
const createUndergroundMapFocusState=(...args)=>_gameHudMod?.createUndergroundMapFocusState?.(...args)??{__stub:true,active:false,stationId:null,sync:()=>false,shouldAutoFocus:()=>false,markFocused:()=>{},hasSavedSurfaceView:()=>false,isAutoFocused:()=>false,reset:()=>{}};
const formatWorldTimeText=(...args)=>_gameHudMod?.formatWorldTimeText?.(...args)??'';
const isUndergroundMapActive=(...args)=>_gameHudMod?.isUndergroundMapActive?.(...args)??false;
const itineraryChapter=(...args)=>_gameHudMod?.itineraryChapter?.(...args)??null;
const itineraryFinale=(...args)=>_gameHudMod?.itineraryFinale?.(...args)??null;
const postcardSeriesLabel=(...args)=>_gameHudMod?.postcardSeriesLabel?.(...args)??'';
const renderPassport=(...args)=>_gameHudMod?.renderPassport?.(...args)??'';
const routeProgressText=(...args)=>_gameHudMod?.routeProgressText?.(...args)??'';
const pickMapMarker=(...args)=>_gameHudMod?.pickMapMarker?.(...args)??null;
const streetPlayControls=(...args)=>_gameHudMod?.streetPlayControls?.(...args)??'';
const syncAudioControlElements=(...args)=>_gameHudMod?.syncAudioControlElements?.(...args);
const taxiRideControls=(...args)=>_gameHudMod?.taxiRideControls?.(...args)??'';
const updateFishingMeter=(...args)=>_gameHudMod?.updateFishingMeter?.(...args);
const resolveDeliveryPrimaryInteract=(...args)=>_gameHudMod?.resolveDeliveryPrimaryInteract?.(...args)??null;
const buildDeliveryTemporaryMapPlaces=(...args)=>_gameHudMod?.buildDeliveryTemporaryMapPlaces?.(...args)??[];
const computeScaledLayout=(...args)=>_hudMotionA11yMod?.computeScaledLayout?.(...args)??{scale:1,width:0,height:0,hudMaxWidth:1000};
const createHudMotion=(...args)=>_hudMotionA11yMod?.createHudMotion?.(...args)??{__stub:true,reduced:false,observe:()=>{},dispose:()=>{},trigger:()=>{},animateCounter:()=>{},pushToast:()=>{},dismissToast:()=>{},flush:()=>{}};
const createLiveAnnouncer=(...args)=>_hudMotionA11yMod?.createLiveAnnouncer?.(...args)??{__stub:true,announce:()=>{},dispose:()=>{}};
const haptic=(...args)=>_hudMotionA11yMod?.haptic?.(...args);
const resolveMotionPreference=(...args)=>_hudMotionA11yMod?.resolveMotionPreference?.(...args)??{reducedMotion:false,source:'default'};
const safeAreaInsets=(...args)=>_hudMotionA11yMod?.safeAreaInsets?.(...args)??{top:0,right:0,bottom:0,left:0};
const housingSpec=(...args)=>_housingCatalogMod?.housingSpec?.(...args)??null;
const resolveDeliveryRouteForRun=(...args)=>_deliveryRoutesMod?.resolveDeliveryRouteForRun?.(...args)??null;
const quoteDeliveryRoute=(...args)=>_deliveryRoutesMod?.quoteDeliveryRoute?.(...args)??null;
const applyNamedNpcChoice=(...args)=>_storyQuestsMod?.applyNamedNpcChoice?.(...args)??null;
const getNamedNpcDialog=(...args)=>_storyQuestsMod?.getNamedNpcDialog?.(...args)??null;
const namedNpcStoryKey=(...args)=>_storyQuestsMod?.namedNpcStoryKey?.(...args)??null;
const evaluatePhotoShot=(...args)=>_photoScoringMod?.evaluatePhotoShot?.(...args)??null;
const isPoiStampUnlocked=(...args)=>_poiVisualsMod?.isPoiStampUnlocked?.(...args)??false;
const loadPoiVisuals=(...args)=>_poiVisualsMod?.loadPoiVisuals?.(...args)??Promise.resolve(null);
const resolvePoiPostcard=(...args)=>_poiVisualsMod?.resolvePoiPostcard?.(...args)??null;
const resolvePoiSilhouette=(...args)=>_poiVisualsMod?.resolvePoiSilhouette?.(...args)??null;
const resolvePoiStamp=(...args)=>_poiVisualsMod?.resolvePoiStamp?.(...args)??null;
const resolveScenicStopGuide=(...args)=>_audioGuideV2Mod?.resolveScenicStopGuide?.(...args)??null;
const resolveScenicStopGuideEn=(...args)=>_audioGuideV2Mod?.resolveScenicStopGuideEn?.(...args)??null;
const validAudioGuidesEn=(...args)=>_audioGuideV2Mod?.validAudioGuidesEn?.(...args)??false;
const validAudioGuidesV2=(...args)=>_audioGuideV2Mod?.validAudioGuidesV2?.(...args)??false;
const resolveNpcPortrait=(...args)=>_cityStoriesMod?.resolveNpcPortrait?.(...args)??null;
const resolvePoiChronicle=(...args)=>_cityStoriesMod?.resolvePoiChronicle?.(...args)??null;
const resolveRouteBanner=(...args)=>_cityStoriesMod?.resolveRouteBanner?.(...args)??null;
const validNpcDialoguesV2=(...args)=>_cityStoriesMod?.validNpcDialoguesV2?.(...args)??false;
const validPack6Art=(...args)=>_cityStoriesMod?.validPack6Art?.(...args)??false;
const validPoiChronicles=(...args)=>_cityStoriesMod?.validPoiChronicles?.(...args)??false;
const validPoiNarrativesEn=(...args)=>_cityStoriesMod?.validPoiNarrativesEn?.(...args)??false;
const validWalkStories=(...args)=>_cityStoriesMod?.validWalkStories?.(...args)??false;
const validWalkStoriesEn=(...args)=>_cityStoriesMod?.validWalkStoriesEn?.(...args)??false;
function hydrateGameplayRuntime(rt){
  if(!rt)return null;
  _mobilitySheetUiMod=rt.mobilitySheetUi;mobilitySheetUi=rt.mobilitySheetUi??{};
  _fashionBarberMod=rt.fashionBarber;BARBER_SERVICES=rt.fashionBarber?.BARBER_SERVICES??[];BARBER_SHOP=rt.fashionBarber?.BARBER_SHOP??null;FASHION_ITEMS=rt.fashionBarber?.FASHION_ITEMS??[];SERVICE_SHOPS=rt.fashionBarber?.SERVICE_SHOPS??[];
  _nightMarketMod=rt.nightMarket;NIGHT_MARKET_STALL=rt.nightMarket?.NIGHT_MARKET_STALL??null;
  _noodleShopMod=rt.noodleShop;NOODLE_SHOPS=rt.noodleShop?.NOODLE_SHOPS??[];
  _milkTeaMod=rt.changshaMilkTea;MILK_TEA_BRANDS=rt.changshaMilkTea?.MILK_TEA_BRANDS??[];
  if(Array.isArray(teaCounters))teaCounters.splice(0,teaCounters.length,...MILK_TEA_BRANDS);
  if(Array.isArray(noodleCounters))noodleCounters.splice(0,noodleCounters.length,...NOODLE_SHOPS);
  if(Array.isArray(foodCounters))foodCounters.splice(0,foodCounters.length,...teaCounters,...noodleCounters);
  if(Array.isArray(shopLocations)){
    const baseShops=shopLocations.filter(s=>!s.anchorId);
    const seenIds=new Set(baseShops.map(s=>s.id));
    const extras=[
      ...foodCounters.map(({id,anchorId,name})=>({id,anchorId,name})),
      ...streetLifeCatalog.spots
        .filter(s=>s?.id&&(s.kind==='tea'||(s.kind==='tofu'&&s.interactionKind==='food-stinky-tofu')))
        .map(s=>({id:s.id,anchorId:s.id,name:s.label||s.district||s.id,mapCategory:'food',category:'茶饮小吃'})),
    ].filter(s=>{if(!s?.id||seenIds.has(s.id))return false;seenIds.add(s.id);return true;});
    shopLocations.splice(0,shopLocations.length,...baseShops,...extras);
  }
  _foodPurchaseHandoffMod=rt.foodPurchaseHandoff;
  _phoneAppFeaturesMod=rt.phoneAppFeatures;
  syncPhoneCameraControl();
  _npcDialogueMod=rt.npcDialogue;DIALOGUE_ZONE_LABELS=rt.npcDialogue?.DIALOGUE_ZONE_LABELS??{};
  if(!dialoguePicker&&_npcDialogueMod?.createDialoguePicker){dialoguePicker=_npcDialogueMod.createDialoguePicker(npcDialoguesV2,npcDialogues,{useLocalFallback:true});}
  _economyStoreMod=rt.economyStore;
  _gameHudMod=rt.gameHud;
  if(Number.isFinite(rt.gameHud?.MAP_MAX_SCALE))MAP_MAX_SCALE=rt.gameHud.MAP_MAX_SCALE;
  if(Number.isFinite(rt.gameHud?.MAP_MIN_SCALE))MAP_MIN_SCALE=rt.gameHud.MAP_MIN_SCALE;
  if(Number.isFinite(rt.gameHud?.MAP_PLACE_CLUSTER_SCALE))MAP_PLACE_CLUSTER_SCALE=rt.gameHud.MAP_PLACE_CLUSTER_SCALE;
  if(undergroundMapFocus?.__stub&&rt.gameHud?.createUndergroundMapFocusState){undergroundMapFocus=rt.gameHud.createUndergroundMapFocusState();}
  if(audio&&!audioControls&&rt.gameHud?.bindAudioControls){attachAudioListeners();}
  _economyUiMod=rt.economyUi;
  _economyCoreMod=rt.economyCore;
  if(rt.economyCore?.ECONOMY_CODES)economyCodes=rt.economyCore.ECONOMY_CODES;
  _scooterSessionMod=rt.scooterSession;
  _hudMotionA11yMod=rt.hudMotionA11y;
  _housingCatalogMod=rt.housingCatalog;HOUSING_CATALOG=rt.housingCatalog?.HOUSING_CATALOG??{};
  _deliveryRoutesMod=rt.deliveryRoutes;DELIVERY_INTERACTION_ROUTES=rt.deliveryRoutes?.DELIVERY_INTERACTION_ROUTES??[];
  soloRideChallenge?.setDeliveryRoutes(DELIVERY_INTERACTION_ROUTES);
  _storyQuestsMod=rt.storyQuests;
  _photoScoringMod=rt.photoScoring;
  _poiVisualsMod=rt.poiVisualsMod;
  _audioGuideV2Mod=rt.audioGuideV2;
  _cityStoriesMod=rt.cityStories;
  if(hudMotion?.__stub)hudMotion=null;
  if(liveAnnouncer?.__stub)liveAnnouncer=null;
  if(typeof syncHudAccessibility==='function')syncHudAccessibility();
  return rt;
}
async function ensureGameplayHud(){
  if(hud)return hud;
  if(!_hudInitPromise){
    _hudInitPromise=(async()=>{
      await ensureGameplayRuntime();
      if(!journey){
        const stored=readProgress();
        journey=createJourney({pois,saved:stored?.journey,legacyVisited:stored?.visited||[],distance:stored?.distanceWalked,distanceRidden:stored?.mobility?.distanceRidden});
        visited=new Set(stored?.visited||[]);
        experience=createCityExperience(pois,poiNarratives);
      }
      if(!hud&&_gameHudMod?.createGameHud){
        hud=createGameHud({world,pois,getRoute:()=>route,getTrail:()=>trail,getJourney:()=>journey,experience,onTrack:trackLookout,onPhoto:openPhotoById,onPostcard:openPostcardLightbox,narratives:poiNarratives,narrativesEn:poiNarrativesEn,audioGuides,audioGuidesV2,audioGuidesEn,pack6Art,onGuide:toggleAudioGuide,onVoiceClip:playNpcVoice,getGuideState:()=>audio?.guideState?.()??{id:null,status:'idle'},
          getStreetMiniPlaces:()=>streetLifeMapPlaces,
          getDeliveryState:deliveryHudState,onDeliveryAction:deliveryAction,getRideChallenge:rideChallengeHudState,onRideChallengeAction:()=>handleAction('ride-leave'),
          getNavigationFocus:()=>navigationFocus.snapshot(),
          getStreetSnapshot:streetLifeHudSnapshot,openStreetDetail:openStreetLifeDetail,
        });
        if(typeof hud?.update==='function'){
          const rawHudUpdate=hud.update.bind(hud);
          hud.update=(...args)=>{
            const out=rawHudUpdate(...args);
            if(world?.getClockState)syncClockControls();
            return out;
          };
        }
        if(poiVisuals)hud.setGuideContent({narratives:poiNarratives,narrativesEn:poiNarrativesEn,audioGuidesV2,audioGuidesEn,poiVisuals});
        try{hudPresenter?.dispose?.();}catch{}
        hudPresenter=createHudPresenter({minIntervalMs:500});
        hudPresenter.registerSlot('building-plate',{
          signature:snap=>({building:snap?.building??null,locale:snap?.locale??''}),
          render:snap=>{
            if(typeof hud?.updateBuildingPlate==='function'){
              hud.updateBuildingPlate(snap?.building??null);
            }
          },
          clear:()=>{
            hud?.updateBuildingPlate?.(null);
          },
        });
      }
      if(!hud)_hudInitPromise=null;
      return hud;
    })().catch((err)=>{_hudInitPromise=null;throw err;});
  }
  return _hudInitPromise;
}
function ensureGameplayRuntime(){
  if(!_runtimeLoadPromise){
    _runtimeLoadPromise=loadGameplayRuntime().then(hydrateGameplayRuntime).catch(()=>{_runtimeLoadPromise=null;return null;});
  }
  return _runtimeLoadPromise;
}
function loadGameplayModules(){
  const tasks=[ensureGameplayRuntime()];
  if(!easterEggFeed&&!_easterEggLoadPromise){
    _easterEggLoadPromise=import('./changsha-easter-eggs.mjs').then(m=>{
      if(typeof m.createEasterEggFeed==='function')easterEggFeed=m.createEasterEggFeed({cooldownSeconds:30});
      return m;
    }).catch(()=>{_easterEggLoadPromise=null;return null;});
  }
  if(_easterEggLoadPromise)tasks.push(_easterEggLoadPromise);
  if(!_deliveryMod&&!_deliveryLoadPromise){
    _deliveryLoadPromise=import('./delivery.mjs').then(m=>{_deliveryMod=m;return m;}).catch(()=>{_deliveryLoadPromise=null;return null;});
  }
  if(_deliveryLoadPromise)tasks.push(_deliveryLoadPromise);
  if(!_foodPlayMod&&!_foodPlayLoadPromise){
    _foodPlayLoadPromise=import('./food-play.mjs').then(m=>{_foodPlayMod=m;return m;}).catch(()=>{_foodPlayLoadPromise=null;return null;});
  }
  if(_foodPlayLoadPromise)tasks.push(_foodPlayLoadPromise);
  if(!_socialEmotesMod&&!_socialEmotesLoadPromise){
    _socialEmotesLoadPromise=import('./social-emotes.mjs').then(m=>{_socialEmotesMod=m;return m;}).catch(()=>{_socialEmotesLoadPromise=null;return null;});
  }
  if(_socialEmotesLoadPromise)tasks.push(_socialEmotesLoadPromise);
  return Promise.all(tasks);
}
let announcedRushWaveId=null;
let currentWeather='clear';
let previewBlob,previewMeta,previewUrl,currentTime='day',viewMode='third',toastTimer,db;
const pendingPhotoSaves=new Set(),savedPhotoIds=new Set();
const photoScores=new Map();
let mapPromise,graphPromise,last=performance.now(),lastHud=0,lastSave=0,visited=new Set(),visitSince=new Map();
let routePlanRequest=0,planningPoi=null,lastRender=0,quickTravelRequest=null,welcomeStreaming=true,welcomeFrames=0;
const QUICK_TRAVEL_STAGE_LABELS={
  hydrate:{zh:'正在准备场景模块…',en:'Preparing scene modules…'},
  compounds:{zh:'正在加载片区建筑…',en:'Loading district buildings…'},
  chunks:{zh:'正在加载目的地周边…',en:'Loading destination surroundings…'},
  landing:{zh:'正在定位安全落点…',en:'Locating safe landing spot…'},
};
const quickTravelState={startAt:0,stage:'',label:'',timerId:null};
function stopQuickTravelTimer(){
  if(quickTravelState.timerId!==null){clearInterval(quickTravelState.timerId);quickTravelState.timerId=null;}
  quickTravelState.startAt=0;
  quickTravelState.stage='';
  quickTravelState.label='';
}
function formatQuickTravelStatus(){
  const stageEntry=QUICK_TRAVEL_STAGE_LABELS[quickTravelState.stage]??QUICK_TRAVEL_STAGE_LABELS.hydrate;
  const localize=typeof localizedText==='function'?localizedText:entry=>entry.zh;
  const label=localize({zh:quickTravelState.label||stageEntry.zh,en:stageEntry.en});
  const elapsed=quickTravelState.startAt?Math.max(0,Math.floor((Date.now()-quickTravelState.startAt)/1000)):0;
  return localize({zh:`${label}（已等待 ${elapsed} 秒）`,en:`${label} (${elapsed}s elapsed)`});
}
function syncQuickTravelStatusText(){
  const statusEl=$('poi-detail')?.querySelector?.('.quick-travel-status');
  if(!statusEl)return;
  const textNode=statusEl.querySelector?.('.quick-travel-status-text')??statusEl.lastElementChild??statusEl;
  textNode.textContent=formatQuickTravelStatus();
}
let trail,passportLedger,lastWalkPosition,passportSignature='',panelReturnFocus=null;
let photoReturnFocus=null;
let parentModal=null;
let graphicsPaused=false;
let mapFrame=0,tickFrame=0,mapObserver,appSuspended=false;
let pendingStart=null,startup,firstSpawn,cancelPendingServerEntry;
let backgroundSystemsPromise=null,hudReadyPromise=null,resolveHudReady=null,unsubscribeGuide=null,unsubscribeRadio=null;
let characterCreator,playerAppearance,resumingJourney=false;
let savedCharacter=false, newCharacterConfirmed=false;
let restingBenchId=null,panelRevision=0,districtBoundaries=[],announcedDiscoveries=new Set();
let streetButtonsKey='',lastStreetHud=-Infinity,lastVenuePortalKey='';
let economyUi,economyReady,economyDisposed=false;
let scooterSession,deliveryFeedback,locatedDeliveryRouteId=null;
const DELIVERY_COMPLETED_BANNER_TTL_MS=4000;
let deliveryCompletedSeq=0,deliveryCompletedTimer=null;
function monotonicNowMs(){return globalThis.performance?.now?.()??Date.now();}
function clearDeliveryCompletedTimer(){
  if(deliveryCompletedTimer!==null){clearTimeout(deliveryCompletedTimer);deliveryCompletedTimer=null;}
}
function recordDeliveryCompletedBanner({runId=null,routeId=null,reward}){
  clearDeliveryCompletedTimer();
  const eventId=`delivery-complete-${++deliveryCompletedSeq}`;
  const createdAtMs=monotonicNowMs();
  const completed=Object.freeze({
    eventId,runId,routeId,reward,createdAtMs,
    expiresAtMs:createdAtMs+DELIVERY_COMPLETED_BANNER_TTL_MS,
  });
  deliveryFeedback={completed};
  deliveryCompletedTimer=setTimeout(()=>{
    deliveryCompletedTimer=null;
    expireDeliveryCompletedBanner(eventId);
  },DELIVERY_COMPLETED_BANNER_TTL_MS);
  return completed;
}
function expireDeliveryCompletedBanner(eventId){
  const current=deliveryFeedback?.completed;
  if(!current||current.eventId!==eventId)return false;
  if(monotonicNowMs()<current.expiresAtMs)return false;
  deliveryFeedback=undefined;
  hud?.syncRideHud?.({...world?.getTravelState?.(),photoMode:!explorationVisible()});
  return true;
}
function dismissDeliveryCompletedBanner(){
  if(!deliveryFeedback?.completed)return false;
  clearDeliveryCompletedTimer();
  deliveryFeedback=undefined;
  return true;
}
function syncDeliveryCompletedExpiry(){
  const current=deliveryFeedback?.completed;
  if(current&&Number.isFinite(current.expiresAtMs)&&monotonicNowMs()>=current.expiresAtMs){
    clearDeliveryCompletedTimer();
    deliveryFeedback=undefined;
  }
}
const navigationFocus=(()=>{
  let activeSource='none',deliverySuppressed=false,placeTarget=null,deliveryTarget=null,revision=0;
  const snapshot=()=>{
    const activeTarget=activeSource==='delivery'?deliveryTarget:activeSource==='place'?placeTarget:null;
    return Object.freeze({
      activeSource,deliverySuppressed,activeTarget,
      backgroundDelivery:activeSource!=='delivery'&&deliveryTarget?deliveryTarget:null,
      backgroundPlace:activeSource!=='place'&&placeTarget?placeTarget:null,
      activeTargetCount:activeTarget?1:0,revision,
    });
  };
  return {
    selectPlace(target){
      placeTarget=target?Object.freeze({...target,source:'place'}):null;
      if(placeTarget){activeSource='place';if(deliveryTarget)deliverySuppressed=true;}
      else if(activeSource==='place')activeSource='none';
      revision+=1;return snapshot();
    },
    selectDelivery(target){
      deliveryTarget=target?Object.freeze({...target,source:'delivery'}):null;
      if(deliveryTarget){activeSource='delivery';deliverySuppressed=false;}
      else{deliverySuppressed=false;if(activeSource==='delivery')activeSource='none';}
      revision+=1;return snapshot();
    },
    clearPlace(){placeTarget=null;if(activeSource==='place')activeSource='none';revision+=1;return snapshot();},
    clearDelivery(){deliveryTarget=null;deliverySuppressed=false;if(activeSource==='delivery')activeSource=placeTarget?'place':'none';revision+=1;return snapshot();},
    resumeDelivery(){if(!deliveryTarget)return snapshot();activeSource='delivery';deliverySuppressed=false;revision+=1;return snapshot();},
    snapshot,
  };
})();
let deliveryAutoAdvance=null;
let deliveryNavGen=0;
let activeDeliveryNavBinding=null;
function clearDeliveryAutoAdvance(){deliveryAutoAdvance=null;}
function resolveDeliveryTargetSnapshot({run=null,locatedRouteId=null}={}){
  if(run?.status==='active'){
    const delRoute=resolveDeliveryRouteForRun(run.routeId,run);
    const cps=Array.isArray(delRoute?.checkpoints)?delRoute.checkpoints:[];
    if(!delRoute||!cps.length)return null;
    const lastIndex=cps.length-1;
    const nextIndex=Math.max(0,Math.min(lastIndex,Number(run.nextCheckpoint)||0));
    const isWaypoint=nextIndex<lastIndex;
    const stage=isWaypoint?'waypoint':'handoff';
    const point=cps[nextIndex];
    if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.z))return null;
    return Object.freeze({
      runId:run.runId??null,
      routeId:delRoute.routeId,
      stage,
      deliveryTargetKind:stage,
      checkpointIndex:nextIndex,
      checkpointId:point.id??null,
      poiId:isWaypoint?`delivery:${delRoute.routeId}:waypoint:${point.id??nextIndex}`:`delivery:${delRoute.routeId}:handoff`,
      name:isWaypoint?`途经点 · ${delRoute.name}`:`送达点 · ${delRoute.name}`,
      world:Object.freeze({x:point.x,y:point.y??0,z:point.z}),
      interactionRadius:Math.max(4,Number(point.radius)||(isWaypoint?9:4)),
    });
  }
  if(locatedRouteId){
    const delRoute=resolveDeliveryRouteForRun(locatedRouteId);
    const pickup=delRoute?.pickup;
    if(!delRoute||!pickup||!Number.isFinite(pickup.x)||!Number.isFinite(pickup.z))return null;
    return Object.freeze({
      runId:null,
      routeId:delRoute.routeId,
      stage:'pickup',
      deliveryTargetKind:'pickup',
      checkpointIndex:null,
      checkpointId:null,
      poiId:`delivery:${delRoute.routeId}:pickup`,
      name:`取货点 · ${delRoute.name}`,
      world:Object.freeze({x:pickup.x,y:pickup.y??0,z:pickup.z}),
      interactionRadius:Math.max(4,Number(pickup.radius)||4),
    });
  }
  return null;
}
function isDeliveryPoiOwnedBy(poi,{runId=null,routeId=null}={}){
  if(!poi||typeof poi!=='object')return false;
  const isDelivery=Boolean(poi.deliveryTargetKind||poi.deliveryStage||String(poi.id??'').startsWith('delivery'));
  if(!isDelivery)return false;
  if(runId&&poi.runId)return String(poi.runId)===String(runId);
  if(routeId&&poi.routeId)return String(poi.routeId)===String(routeId);
  return true;
}
function cleanupDeliveryNavigation({runId=null,routeId=null,reason='completed',clearBanner=true}={}){
  deliveryNavGen+=1;
  const resolvedRouteId=routeId??(activeDeliveryNavBinding&&(!runId||!activeDeliveryNavBinding.runId||String(activeDeliveryNavBinding.runId)===String(runId))?activeDeliveryNavBinding.routeId:null);
  const match={runId,routeId:resolvedRouteId};
  if(isDeliveryPoiOwnedBy(planningPoi,match)){
    routePlanRequest+=1;
    planningPoi=null;
  }
  const activeRouteOwned=isDeliveryPoiOwnedBy(route?.requestPoi,match)||isDeliveryPoiOwnedBy(pendingRoute?.poi,match);
  if(activeRouteOwned){
    cancelRoute({renderSelection:false});
  }
  if(deliveryAutoAdvance&&(!runId||!deliveryAutoAdvance.runId||String(deliveryAutoAdvance.runId)===String(runId))&&(!resolvedRouteId||!deliveryAutoAdvance.routeId||String(deliveryAutoAdvance.routeId)===String(resolvedRouteId))){
    clearDeliveryAutoAdvance();
  }
  deliveryInteractQueue?.cancelPending?.();
  if(reason==='completed'||(resolvedRouteId&&locatedDeliveryRouteId===resolvedRouteId)){
    locatedDeliveryRouteId=null;
  }
  if(!activeDeliveryNavBinding||(!runId||!activeDeliveryNavBinding.runId||String(activeDeliveryNavBinding.runId)===String(runId))){
    activeDeliveryNavBinding=null;
  }
  const resumeTracked=navigationFocus.snapshot().activeSource==='delivery';
  navigationFocus.clearDelivery();
  if(resumeTracked)restoreTrackedPlace();
  world?.clearBlockedState?.();
  if(!runId||!taxiDefaultDeliveryRunId||String(taxiDefaultDeliveryRunId)===String(runId)){
    taxiDefaultDeliveryRunId=null;
  }
  if(clearBanner){
    dismissDeliveryCompletedBanner();
    deliveryFeedback=undefined;
  }
  if(world&&hud){
    hud.update?.(world.getState());
    hud.syncRideHud?.({...world.getTravelState?.(),photoMode:!explorationVisible()});
  }
  return {cleaned:true,activeRouteOwned,deliveryNavGen};
}
function planDeliveryTargetSnapshot(snapshot,{walk=true,fromMap=false}={}){
  if(!snapshot?.world)return null;
  navigationFocus.selectDelivery({...snapshot,kind:snapshot.stage});
  suppressNonDeliveryRouteForDeliveryFocus();
  activeDeliveryNavBinding={
    runId:snapshot.runId??null,
    routeId:snapshot.routeId,
    stage:snapshot.stage,
    checkpointIndex:snapshot.checkpointIndex,
    planGen:routePlanRequest+1,
  };
  return planRoute({
    id:snapshot.poiId,
    name:snapshot.name,
    world:snapshot.world,
    interactionRadius:snapshot.interactionRadius,
    streetAnchor:true,
    fromOrderCard:fromMap,
    deliveryTargetKind:snapshot.stage,
    deliveryStage:snapshot.stage,
    checkpointIndex:snapshot.checkpointIndex,
    routeId:snapshot.routeId,
    runId:snapshot.runId,
  },{track:false,closePanel:fromMap,walk,streetAnchor:true,forceWalk:walk&&!fromMap});
}
function formatDeliverySettlementNotice(rewardAmount,balance){
  const safeReward=Math.max(0,Number(rewardAmount)||0);
  const safeBalance=Math.max(0,Number(balance)||0);
  const affordable=[];
  const offer=settlementOffer(safeBalance,quoteSharedRideFee,economyPricingContext());
  if(offer.affordable)affordable.push(message`共享单车（${formatCoins(offer.price)}起）`);
  for(const item of offer.products)affordable.push(`${t(item.name)}（${formatCoins(item.price)}）`);
  const base=localizedText({
    zh:`已到账 +${formatCoins(safeReward)}，当前余额 ${formatCoins(safeBalance)}`,
    en:`Received +${formatCoins(safeReward)}, balance ${formatCoins(safeBalance)}`,
  });
  return affordable.length
    ? localizedText({
      zh:`${base} · 可消费：${affordable.join('、')}`,
      en:`${base} · Affordable: ${affordable.join(', ')}`,
    })
    : base;
}
function stepDeliveryAutoAdvance(){
  if(!explorationVisible())return;
  const dState=deliveryHudState();
  if(!dState)return;
  if(dState.run?.status==='active'){
    const snap=resolveDeliveryTargetSnapshot({run:dState.run});
    if(snap&&activeDeliveryNavBinding&&activeDeliveryNavBinding.routeId===snap.routeId&&
       (activeDeliveryNavBinding.stage!==snap.stage||activeDeliveryNavBinding.checkpointIndex!==snap.checkpointIndex)){
      void planDeliveryTargetSnapshot(snap,{walk:auto||Boolean(deliveryAutoAdvance)});
    }
  }
  if(!deliveryAutoAdvance||deliveryAutoAdvance.triggered)return;
  if(deliveryAutoAdvance.kind==='active'){
    if(dState.run?.status!=='active'){clearDeliveryAutoAdvance();return;}
    if(dState.canComplete&&dState.run.runId){
      deliveryAutoAdvance.triggered=true;
      void deliveryAction('complete',dState.run.runId);
    }
  }
}
function suppressNonDeliveryRouteForDeliveryFocus(){
  if(route&&!route.requestPoi?.deliveryTargetKind){
    routePlanRequest++;planningPoi=null;route=null;pendingRoute=null;auto=false;
    world?.setAutoWalk?.(false);world?.setRoute?.(null);
    const card=$('route-card');if(card)card.hidden=true;
    const btn=$('auto-walk');if(btn)btn.disabled=false;
  }
}
let deliveryInteractQueue=null;
const deliveryInteractLogs=[];
function recordDeliveryInteractLog(entry){
  deliveryInteractLogs.push(Object.freeze(entry));
  if(deliveryInteractLogs.length>40)deliveryInteractLogs.splice(0,deliveryInteractLogs.length-40);
  if(typeof window!=='undefined')window.__r11DeliveryInteractLog=deliveryInteractLogs;
}
function ensureDeliveryInteractQueue(){
  if(deliveryInteractQueue)return deliveryInteractQueue;
  if(typeof _gameHudMod?.createDeliveryPrimaryInteractQueue==='function'){
    deliveryInteractQueue=_gameHudMod.createDeliveryPrimaryInteractQueue({
      loadModule:()=>loadGameplayModules(),
      resolveState:()=>({
        delivery:deliveryHudState(),
        position:world?.getTravelState?.()??world?.getState?.()??null,
        locatedRouteId:locatedDeliveryRouteId,
      }),
      executeBegin:routeId=>deliveryAction('begin',routeId),
      executeComplete:runId=>deliveryAction('complete',runId),
      onFeedback:fb=>{
        if(!fb?.text)return;
        deliveryFeedback={notice:fb.text};
        if(!economyDisposed&&!document.hidden)toast(fb.text);
        hud?.syncRideHud?.({...world?.getTravelState?.(),photoMode:!explorationVisible()});
      },
      now:monotonicNowMs,
    });
  }
  return deliveryInteractQueue;
}
function resolvePrimaryDeliveryInteractForCurrentFrame(){
  const dState=deliveryHudState();
  if(!dState)return null;
  const position=world?.getTravelState?.()??world?.getState?.()??null;
  if(typeof _gameHudMod?.resolveDeliveryPrimaryInteract==='function'){
    return resolveDeliveryPrimaryInteract({
      delivery:dState,position,locatedRouteId:locatedDeliveryRouteId,nowMs:monotonicNowMs(),
    });
  }
  if(dState.run?.status==='active'&&dState.canComplete){
    return {action:'complete',consume:true,loading:Boolean(dState.loading),runId:dState.run.runId,routeId:dState.run.routeId,locatedRouteId:null,distance:null,label:t('交货'),reason:'active-handoff-ready',atMs:monotonicNowMs()};
  }
  if(!dState.run&&locatedDeliveryRouteId){
    const offer=dState.offers?.find(o=>o.routeId===locatedDeliveryRouteId);
    if(offer?.pickupState==='ready')return {action:'begin',consume:true,loading:false,runId:null,routeId:locatedDeliveryRouteId,locatedRouteId:locatedDeliveryRouteId,distance:offer.pickupDistance??null,label:message`取货接单 · ${t(offer.name)}`,reason:'located-pickup-ready',atMs:monotonicNowMs()};
    if(dState.loading&&offer&&Number.isFinite(offer.pickupDistance)&&offer.pickupDistance<=(offer.pickup?.radius??4)){
      return {action:'begin-loading',consume:true,loading:true,runId:null,routeId:locatedDeliveryRouteId,locatedRouteId:locatedDeliveryRouteId,distance:offer.pickupDistance,label:message`正在准备取货 · ${t(offer.name)}`,reason:'located-pickup-loading-in-range',atMs:monotonicNowMs()};
    }
    return null;
  }
  const ready=!dState.run?dState.offers?.find(o=>o.pickupState==='ready'):null;
  return ready?{action:'begin',consume:true,loading:false,runId:null,routeId:ready.routeId,locatedRouteId:null,distance:ready.pickupDistance??null,label:message`取货接单 · ${t(ready.name)}`,reason:'unlocated-nearest-ready',atMs:monotonicNowMs()}:null;
}
let phoneOS,phoneEconomy,renderPhoneModels,syncPhoneApps;
let overlays,managedPanel,garageTransition,garageActivePurchase,lastHousingRefresh=0;
let driverSession,driverOrders=[],driverLoading,driverError,driverSettling,driverRetryAt=0,driverPhoneRefresh;
let diagnostics;
const TAXI_RECEIPT_PREFIX='block-changsha-pending-taxi-v1:';
const TAXI_PHONE_TIERS={taxi:'巡游出租车',comfort:'舒适快车',luxury:'行政专车'};
let taxiSession,taxiPlanning=false,taxiError,taxiReceipt,taxiPhoneRefresh,taxiPassenger=false,taxiBumpPhase=0,taxiLandingSample=-1;
let sharedTransition,sharedEndAt,sharedRideMeterTimer=null,sharedRideMeterRefresh=null;
function clearSharedRideMeterTimer(){
  if(sharedRideMeterTimer!==null){clearInterval(sharedRideMeterTimer);sharedRideMeterTimer=null;}
  sharedRideMeterRefresh=null;
}
let fishingLoadout,fishingPress=null;
const activities=typeof createActivityCoordinator==='function'?createActivityCoordinator({
  onChange:()=>overlays?.resetAllInputs('activity-change'),
}):null;
let venueServiceToken=null;

function dealershipSwapAllowed(){
  const interior=world?.getVenueInteraction?.();
  return Boolean(interior?.inside&&interior.venue?.kind==='dealership'&&economyLocationContext().atDealer);
}

function activityAllowed(action,notify=true){
  const decision=activities?.guardAction(action);
  const ok=(decision?.ok??true)||(action==='swap_vehicle'&&decision?.reason==='activity_busy'
    &&activities?.getSnapshot().mode==='indoor'&&dealershipSwapAllowed());
  if(!ok&&notify)toast(t('请先结束当前活动。'));
  return ok;
}

function syncMotionActivity(){
  if(!activities)return;
  const mode=activities.getSnapshot().mode;
  if(mode==='fishing'){
    if(world.getStreetPlayState().spot?.interactionKind!=='river-fishing')activities.exit(mode);
  }else if(mode==='indoor'){
    if(!world.getVenueInteraction?.()?.inside){venueServiceToken=null;activities.exit(mode);}
  }else if(mode==='passenger'){
    if(!taxiPassenger)activities.exit(mode);
  }else if(mode==='walk'||mode==='driving'){
    if(mode==='walk'&&world.insideVenue){
      activities.enter('indoor');
      if(typeof input!=='undefined')input?.clear();
      if(typeof clearRest==='function')clearRest();
      if(typeof trail!=='undefined')trail?.breakSegment();
      if(typeof lastWalkPosition!=='undefined')lastWalkPosition=null;
      return;
    }
    const riding=Boolean(world.getRideDisplay());
    if(mode==='walk'&&riding)activities.enter('driving');
    else if(mode==='driving'&&!riding)activities.exit(mode);
  }
}
const arrivalBanner=createArrivalBannerTracker();
let currentCompletion=null;
let routePostcardPending=false,manualTimeOrWeatherSwitch=false;

const mapView={cx:0,cz:0,scale:1,drag:false,lastX:0,lastY:0};
let mapMarkers=[],selectedMetro=null;
let undergroundMapFocus=createUndergroundMapFocusState();
const visible=id=>!$(id).hidden;
const economyPanels={'shop-panel':'shop','inventory-panel':'inventory'};
const panelIds=['home-network','server-panel','map-panel','album-panel','settings-panel','photo-preview','npc-dialog','journey-panel','guide-panel','tasks-panel','help-panel','album-viewer','lan-panel','account-panel','online-panel','place-panel','friends-panel',...Object.keys(economyPanels)];
let homeMenu,friendsPanel,onlinePanels,cityConnection,profileMetadata;
let lanPanelModulePromise=null;
function loadLanPanelModule(){
  if(!lanPanelModulePromise){
    lanPanelModulePromise=import('./lan-panel.mjs').catch(error=>{
      lanPanelModulePromise=null;
      throw error;
    });
  }
  return lanPanelModulePromise;
}
function createLazyPanelCoordinator({load,onError}={}){
  let instance=null;
  let pendingPromise=null;
  let pendingAction=null;
  let pendingOnError=null;
  function startLoad(){
    if(instance)return Promise.resolve(instance);
    if(!pendingPromise){
      const current=Promise.resolve().then(()=>load()).then(
        value=>{
          instance=value;
          if(pendingPromise===current)pendingPromise=null;
          const nextAction=pendingAction;
          pendingAction=null;
          pendingOnError=null;
          if(typeof nextAction==='function')nextAction(value);
          return value;
        },
        error=>{
          if(pendingPromise===current)pendingPromise=null;
          pendingAction=null;
          const handler=pendingOnError;
          pendingOnError=null;
          if(typeof handler==='function'){
            try{handler(error);}catch{}
          }
          return null;
        },
      );
      pendingPromise=current;
    }
    return pendingPromise;
  }
  return {
    getInstance(){return instance;},
    preload(){return startLoad();},
    run(action,{onError:callOnError}={}){
      if(instance){
        if(typeof action==='function')action(instance);
        return Promise.resolve(instance);
      }
      pendingAction=typeof action==='function'?action:null;
      pendingOnError=typeof callOnError==='function'?callOnError:(typeof onError==='function'?onError:null);
      return startLoad();
    },
  };
}
let portableId,welcomePanel;
const hudIds=['topbar','compass','minimap-button','toolbar'];
const modalBackgroundIds=['world','touch-controls','loading','topbar','target-bearing','compass','arrival-banner','minimap-button','welcome','walk-hint','route-card','toolbar','photo-panel','npc-hint','guide-player','street-life-bar','delivery-board','ride-challenge','completion-card','attribution'];
let wasModalOrShopOpen=false;
function syncModalOverlay(){
  const phoneOpen=Boolean($('smartphone-shell')?.open);
  if(document?.documentElement)document.documentElement.dataset.phoneOpen=phoneOpen?'true':'';
  if(!phoneOpen)overlays?.close('smartphone-shell');
  const lightboxOpen=visible('postcard-lightbox');
  const confirmOpen=visible('confirm-dialog');
  const activePanel=session.panel??welcomePanel;
  if((phoneOpen||Boolean(activePanel))&&expansionPanels?.isOpen?.()){
    expansionPanels.close();
  }
  const hasModal=Boolean(activePanel)||lightboxOpen||confirmOpen;
  const modalNow=hasModal||phoneOpen||isCharacterCreatorOpen();
  if(modalNow&&(!wasModalOrShopOpen||toastText)){
    toastEpoch+=1;
    clearToast();
  }
  wasModalOrShopOpen=modalNow;
  const backdrop=$('modal-backdrop');
  if(backdrop)backdrop.hidden=!hasModal;
  if(managedPanel!==activePanel){
    if(managedPanel)overlays?.close(managedPanel);
    managedPanel=activePanel;
    if(activePanel)overlays?.open(activePanel,{layer:'modal',onClose:()=>{
      if((session.panel??welcomePanel)===activePanel)dismissPanel();
    },restoreFocusEl:panelReturnFocus,
      resolveFinalFocus:typeof explorationFocusTarget==='function'?explorationFocusTarget:undefined});
  }
  if(lightboxOpen)overlays?.open('postcard-lightbox',{layer:'confirm',onClose:()=>{
    if(visible('postcard-lightbox'))closePostcardLightbox();
  }});
  else overlays?.close('postcard-lightbox');
  if(confirmOpen)overlays?.open('confirm-dialog',{layer:'confirm',onClose:()=>{
    if(visible('confirm-dialog'))settleConfirmDialog(false);
  }});
  else overlays?.close('confirm-dialog');
  for(const id of modalBackgroundIds){
    const el=$(id);
    if(el&&id!=='world')el.inert=hasModal||phoneOpen;
  }
  for(const id of panelIds){
    const el=$(id);
    if(el)el.inert=confirmOpen||lightboxOpen||(Boolean(activePanel)&&activePanel!==id);
  }
  const lightbox=$('postcard-lightbox');
  if(lightbox)lightbox.inert=confirmOpen||(Boolean(activePanel)&&!lightboxOpen);
  _gameHudMod?.syncOverlayLocationCapsule?.(document,hasModal||phoneOpen);
  _gameHudMod?.syncPhoneMovementPauseHint?.(document,phoneOpen);
  _gameHudMod?.deduplicateFriendsEntries?.(document);
  _gameHudMod?.ensureWalkHintDismissible?.(document);
}
const panelOpen=()=>!session.started||Boolean(session.panel)||Boolean(overlays?.isWorldInputBlocked());
const activeModal=()=>$('smartphone-shell')?.open?$('smartphone-shell'):
  visible('confirm-dialog')?$('confirm-dialog'):
  visible('postcard-lightbox')?$('postcard-lightbox'):(session.panel??welcomePanel)?$(session.panel??welcomePanel):null;
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const loadJson=async path=>{const r=await fetch(path);if(!r.ok)throw new Error(`${path} 读取失败 (${r.status})`);return r.json();};
const loadHeightEvidenceJson=async()=>{
  const hasWindow=typeof globalThis.window!=='undefined';
  const dataArtifacts=hasWindow?(globalThis.window?.__BLOCK_CHANGSHA_BUILD__?.dataArtifacts??null):null;
  const tryIndex=!hasWindow||dataArtifacts?.heightEvidenceIndex===true;
  const tryRuntime=!hasWindow||dataArtifacts?.heightEvidenceRuntime===true;
  if(tryIndex){
    const indexUrl='./data/building-height-evidence-index.json';
    const idxRes=await fetch(indexUrl);
    if(idxRes.ok){
      const index=await idxRes.json();
      return {
        __chunkedHeightEvidenceConfig:true,
        index,
        loadChunkHeightEvidence:key=>loadJson(`./data/building-height-evidence-chunks/${key}.json`),
      };
    }
    if(idxRes.status!==404)throw new Error(`${indexUrl} 读取失败 (${idxRes.status})`);
  }
  if(tryRuntime){
    const primary='./data/building-height-evidence.runtime.json';
    const r=await fetch(primary);
    if(r.ok)return expandRuntimeHeightEvidence(await r.json());
    if(r.status!==404)throw new Error(`${primary} 读取失败 (${r.status})`);
  }
  return expandRuntimeHeightEvidence(await loadJson('./data/building-height-evidence.json'));
};
const loadPoisJson=async()=>{
  const hasWindow=typeof globalThis.window!=='undefined';
  const dataArtifacts=hasWindow?(globalThis.window?.__BLOCK_CHANGSHA_BUILD__?.dataArtifacts??null):null;
  if(!hasWindow||dataArtifacts?.poisRuntime===true){
    const primary='./data/pois.runtime.json';
    const r=await fetch(primary);
    if(r.ok)return expandRuntimePois(await r.json());
    if(r.status!==404)throw new Error(`${primary} 读取失败 (${r.status})`);
  }
  return loadJson('./data/pois.json');
};
const loadBuildingExteriorsJson=async()=>{
  const hasWindow=typeof globalThis.window!=='undefined';
  const dataArtifacts=hasWindow?(globalThis.window?.__BLOCK_CHANGSHA_BUILD__?.dataArtifacts??null):null;
  const tryIndex=!hasWindow||dataArtifacts?.buildingExteriorsIndex===true;
  const tryRuntime=!hasWindow||dataArtifacts?.buildingExteriorsRuntime===true;
  if(tryIndex){
    const indexUrl='./data/building-exteriors-index.json';
    const idxRes=await fetch(indexUrl);
    if(idxRes.ok){
      const index=await idxRes.json();
      return {
        __chunkedExteriorConfig:true,
        index,
        loadChunkExteriors:key=>loadJson(`./data/building-exteriors-chunks/${key}.json`),
      };
    }
    if(idxRes.status!==404)throw new Error(`${indexUrl} 读取失败 (${idxRes.status})`);
  }
  if(tryRuntime){
    const primary='./data/building-exteriors.runtime.json';
    const r=await fetch(primary);
    if(r.ok)return r.json();
    if(r.status!==404)throw new Error(`${primary} 读取失败 (${r.status})`);
  }
  return loadJson('./data/building-exteriors.json');
};
const buildInfo=globalThis.window?.__BLOCK_CHANGSHA_BUILD__;
const pageLocation=globalThis.location??globalThis.window?.location;
const authReturn = /^#auth=(ok|pending|error)$/.exec(pageLocation?.hash??'')?.[1];
if (authReturn && typeof history!=='undefined') history.replaceState(history.state, '', (pageLocation?.pathname??'') + (pageLocation?.search??''));
const onlineEnabled=buildInfo?.onlineEnabled!==false;
const lanControlEnabled=buildInfo?.lanControlEnabled!==false&&pageLocation?.protocol!=='https:';
const friendCityWss=onlineEnabled&&(buildInfo?.officialCityWss||
  (pageLocation?.protocol==='https:'?'wss://play.wurank.top/city':null));
const loadOptionalJson=async(path,validator)=>{try{const r=await fetch(path);if(!r.ok)throw new Error(`${path} 读取失败 (${r.status})`);const data=await r.json();if(!validator(data))throw new Error(`${path} 结构不符合可选内容约定`);return data;}catch(e){console.warn(`可选内容未加载：${e.message}`);return null;}};
const validNarratives=data=>data?.schemaVersion===1&&data?.contentScope==='expressive-narrative-only'&&data?.byId&&typeof data.byId==='object'&&!Array.isArray(data.byId);
const validNpcDialogues=data=>data?.schemaVersion===1&&data?.contentScope==='expressive-dialogue-only'&&data?.byBucket&&typeof data.byBucket==='object'&&!Array.isArray(data.byBucket);
const validAudioGuides=data=>data?.schemaVersion===1&&data?.contentScope==='expressive-audio-guide-only'&&data?.byId&&typeof data.byId==='object'&&!Array.isArray(data.byId);
let hudMotion=null,liveAnnouncer=null,activeHudToastId=null,lastWalletBalance=null,hudMotionLocale='zh-CN',hudMotionReduced=false,hudLayoutMetrics=null,hudMotionMediaQuery=null,hudMotionMediaListener=null;
let walletTicker=null,walletTickerLast=0;
let audioEventBridge=null,audioBridgeLast=0,lastVignetteFeed=0,lastPisFeed=0,lastStallFeed=0,stallFeedSignature='',foodFeedSignature='',foodFeedSeq=0;
let emoteWheel=null,emoteConsent=null,emotePointer=null;
let pisTicker=null,pisLastRefresh=0;
let expansionDrawer=null,expansionPanels=null,expansionPanelsUiPromise=null;
function loadExpansionPanelsUi(){return expansionPanelsUiPromise??=import('./expansion-panels-ui.mjs');}
function silenceToastAria(el){
  if(!el)return;
  if(typeof el.removeAttribute==='function')el.removeAttribute('role');
  else el.setAttribute?.('role','presentation');
  el.setAttribute?.('aria-hidden','true');
}
function silenceHudToastNode(docRef,toastId){
  if(!docRef||!toastId)return;
  let node=typeof docRef.querySelector==='function'?docRef.querySelector(`[data-toast-id="${toastId}"]`):null;
  if(!node){
    const host=docRef.body??docRef.documentElement;
    const list=host?.children?Array.from(host.children):[];
    for(const child of list){
      const sub=child?.children?Array.from(child.children):[];
      const match=sub.find(item=>item?.getAttribute?.('data-toast-id')===toastId);
      if(match){node=match;break;}
    }
  }
  silenceToastAria(node);
}
function hudGlobal(name){
  const win=typeof window!=='undefined'?window:null;
  if(typeof globalThis!=='undefined'&&globalThis[name]!==undefined)return globalThis[name];
  return win?.[name];
}
function isHapticEnabled(){
  try{
    if(typeof localStorage==='undefined')return true;
    const raw=localStorage.getItem('block-changsha-haptics-v1');
    return raw!=='false'&&raw!=='0';
  }catch{
    return true;
  }
}
function currentHudLocale(){
  return typeof getLocale==='function'?getLocale():hudMotionLocale;
}
function syncHudAccessibility(){
  const docRef=typeof document!=='undefined'?document:null;
  const winRef=typeof window!=='undefined'?window:null;
  const matchMediaFn=typeof hudGlobal('matchMedia')==='function'?hudGlobal('matchMedia').bind(globalThis):null;
  const getComputedStyleFn=typeof hudGlobal('getComputedStyle')==='function'?hudGlobal('getComputedStyle').bind(globalThis):null;
  if(typeof resolveMotionPreference==='function'){
    const prefs=resolveMotionPreference({matchMedia:matchMediaFn});
    hudMotionReduced=Boolean(prefs?.reducedMotion);
  }
  if(docRef?.documentElement?.dataset){
    docRef.documentElement.dataset.reducedMotion=String(hudMotionReduced);
  }
  if(typeof safeAreaInsets==='function'&&typeof computeScaledLayout==='function'){
    const insets=safeAreaInsets({getComputedStyle:getComputedStyleFn,document:docRef});
    hudLayoutMetrics=computeScaledLayout({
      viewportWidth:Number.isFinite(winRef?.innerWidth)?winRef.innerWidth:1280,
      viewportHeight:Number.isFinite(winRef?.innerHeight)?winRef.innerHeight:720,
      insets,
    });
    const style=docRef?.documentElement?.style;
    if(typeof style?.setProperty==='function'){
      style.setProperty('--hud-safe-top',`${insets.top}px`);
      style.setProperty('--hud-safe-bottom',`${insets.bottom}px`);
      style.setProperty('--hud-max-width',`${hudLayoutMetrics.hudMaxWidth}px`);
    }
  }
}
function ensureHudMotionAndA11y(){
  const docRef=typeof document!=='undefined'?document:null;
  const matchMediaFn=typeof hudGlobal('matchMedia')==='function'?hudGlobal('matchMedia').bind(globalThis):null;
  hudMotionLocale=currentHudLocale();
  if(!hudMotion&&typeof createHudMotion==='function'){
    hudMotion=createHudMotion({document:docRef,matchMedia:matchMediaFn,locale:hudMotionLocale});
  }
  if(!liveAnnouncer&&typeof createLiveAnnouncer==='function'){
    liveAnnouncer=createLiveAnnouncer({document:docRef});
  }
  if(liveAnnouncer){
    silenceToastAria($('toast'));
  }
  if(!hudMotionMediaQuery&&matchMediaFn){
    try{
      const mq=matchMediaFn('(prefers-reduced-motion: reduce)');
      if(mq){
        hudMotionMediaQuery=mq;
        if(typeof mq.addEventListener==='function'){
          hudMotionMediaListener=()=>{
            syncHudAccessibility();
            if(world&&!session.started&&!mq.matches){last=performance.now();scheduleTick();}
          };
          mq.addEventListener('change',hudMotionMediaListener);
        }
      }
    }catch{}
  }
  syncHudAccessibility();
}
function disposeHudMotionAndA11y(){
  clearTimeout(toastTimer);
  toastTimer=null;
  activeHudToastId=null;
  if(hudMotionMediaQuery&&hudMotionMediaListener&&typeof hudMotionMediaQuery.removeEventListener==='function'){
    try{hudMotionMediaQuery.removeEventListener('change',hudMotionMediaListener);}catch{}
  }
  hudMotionMediaQuery=null;
  hudMotionMediaListener=null;
  hudMotion?.dispose?.();
  hudMotion=null;
  liveAnnouncer?.dispose?.();
  liveAnnouncer=null;
  disposeWalletTicker();
}
function disposeWalletTicker(){
  try{walletTicker?.dispose?.();}catch{}
  walletTicker=null;
  walletTickerLast=0;
}
function ensureWalletTicker(){
  if(walletTicker)return walletTicker;
  const el=$('wallet-balance'),badgeEl=$('wallet-delta');
  if(!el||typeof createWalletTicker!=='function')return null;
  try{walletTicker=createWalletTicker({el,badgeEl:badgeEl??null,reducedMotion:()=>hudMotionReduced});}
  catch{walletTicker=null;}
  return walletTicker;
}
function syncWalletMotion(nextBalance,{initial=false}={}){
  if(!Number.isFinite(nextBalance))return;
  ensureHudMotionAndA11y();
  const ticker=ensureWalletTicker();
  const walletEl=$('wallet-balance');
  const previous=lastWalletBalance;
  lastWalletBalance=nextBalance;
  if(initial||!Number.isFinite(previous)){
    if(hudMotion?.animateCounter&&walletEl){
      try{hudMotion.animateCounter(walletEl,{from:nextBalance,to:nextBalance,initial:true,ticker,formatter:n=>String(Math.round(n))});}
      catch{try{ticker?.set(nextBalance,{initial:true});}catch{}}
    }else{
      try{ticker?.set(nextBalance,{initial:true});}catch{}
    }
    return;
  }
  if(previous===nextBalance)return;
  const delta=nextBalance-previous;
  if(hudMotion?.animateCounter&&walletEl){
    try{hudMotion.animateCounter(walletEl,{from:previous,to:nextBalance,ticker,formatter:n=>String(Math.round(n))});}
    catch{try{ticker?.set(nextBalance);}catch{}}
  }else{
    try{ticker?.set(nextBalance);}catch{}
  }
  const hudBalanceEl=$('hud-balance');
  if(hudBalanceEl&&typeof hudBalanceEl.setAttribute==='function'){
    hudBalanceEl.setAttribute('data-delta-sign',delta>0?'positive':'negative');
  }
  if(audioEventBridge?.ingestUi){try{audioEventBridge.ingestUi(delta>0?'coin-in':'coin-out');}catch{}}
  if(typeof haptic==='function'&&isHapticEnabled()){
    haptic(delta>0?'success':'tap',{enabled:true,navigator:hudGlobal('navigator')});
  }
  if(liveAnnouncer?.announce){
    const rounded=Math.round(Math.abs(delta)*100)/100;
    const signed=delta>0?`+${rounded}`:`-${rounded}`;
    const notice=typeof localizedText==='function'
      ?localizedText({zh:`余额变动 ${signed} 长沙币，当前 ${nextBalance} 长沙币`,en:`Balance ${signed}, now ${nextBalance} coins`})
      :`余额变动 ${signed} 长沙币，当前 ${nextBalance} 长沙币`;
    liveAnnouncer.announce(notice,{politeness:'polite'});
  }
}
const TOAST_MAX_TTL_MS=4400;
let toastText='',toastExpiresAt=0,toastEpoch=0;
let keyHintTimer=null,keyHintCleanup=null;
function isModalOrShopOpen(){
  return Boolean(
    session.panel||
    welcomePanel||
    $('smartphone-shell')?.open||
    visible('confirm-dialog')||
    visible('postcard-lightbox')||
    isCharacterCreatorOpen()
  );
}
function syncDesktopKeyHintLayout(){
  const el=$('r13-keys');
  if(!el||el.hidden)return;
  const vh=typeof window!=='undefined'&&Number.isFinite(window.innerHeight)?window.innerHeight:800;
  const vw=typeof window!=='undefined'&&Number.isFinite(window.innerWidth)?window.innerWidth:1280;
  const keyRect=typeof el.getBoundingClientRect==='function'?el.getBoundingClientRect():null;
  const keyLeft=keyRect&&keyRect.width>0?keyRect.left:vw*0.2;
  const keyRight=keyRect&&keyRect.width>0?keyRect.right:vw*0.8;
  const obstacleIds=['street-life-bar','npc-hint','toolbar','walk-hint','chat-dock','room-chat','friends-chat','delivery-board','route-card'];
  let minTop=vh-106;
  for(const id of obstacleIds){
    const node=$(id);
    if(!node||node.hidden)continue;
    const rect=typeof node.getBoundingClientRect==='function'?node.getBoundingClientRect():null;
    if(!rect||rect.width<=0||rect.height<=0)continue;
    const overlapsX=rect.right>keyLeft-8&&rect.left<keyRight+8;
    if(overlapsX&&rect.top<minTop&&rect.bottom>vh*0.45){
      minTop=rect.top;
    }
  }
  const requiredBottom=Math.max(106,Math.ceil(vh-minTop+10));
  if(el.style)el.style.bottom=`${requiredBottom}px`;
}
function hideDesktopKeyHint(){
  clearTimeout(keyHintTimer);
  keyHintTimer=null;
  if(typeof keyHintCleanup==='function'){try{keyHintCleanup();}catch{}keyHintCleanup=null;}
  const el=$('r13-keys');
  if(el){el.hidden=true;el.textContent='';if(el.style)el.style.bottom='';}
}
function showDesktopKeyHint(){
  if(isMobileDevice)return;
  const el=$('r13-keys');
  if(!el)return;
  hideDesktopKeyHint();
  el.textContent=localizedText({
    zh:'WASD 移动 · Shift 快走 · 空格 跳跃 · 点击转视角 · E 互动 · U 手机 · H 帮助 · Esc 返回',
    en:'WASD Move · Shift Run · Space Jump · Click Look · E Interact · U Phone · H Help · Esc Back',
  });
  el.hidden=false;
  syncDesktopKeyHintLayout();
  const dismiss=()=>hideDesktopKeyHint();
  if(typeof window!=='undefined'){
    window.addEventListener('keydown',dismiss,{capture:true,once:true});
    window.addEventListener('pointerdown',dismiss,{capture:true,once:true});
    keyHintCleanup=()=>{
      window.removeEventListener('keydown',dismiss,{capture:true});
      window.removeEventListener('pointerdown',dismiss,{capture:true});
    };
  }
  keyHintTimer=setTimeout(hideDesktopKeyHint,6000);
}
function expireToastIfDue(now=monotonicNowMs()){
  if(toastExpiresAt>0&&now>=toastExpiresAt)clearToast();
}
function toast(message,options={}){
  const text=t(message);
  if(!text){clearToast();return;}
  if(options?.epoch!==undefined&&options.epoch!==toastEpoch)return;
  if(isModalOrShopOpen()&&options?.allowInModal!==true){
    clearToast();
    return;
  }
  const now=monotonicNowMs();
  if(toastExpiresAt>0&&now>=toastExpiresAt)clearToast();
  if(text===toastText&&toastExpiresAt>now)return;
  const toastEl=$('toast');
  clearTimeout(toastTimer);
  toastTimer=null;
  if(activeHudToastId&&hudMotion?.dismissToast){
    hudMotion.dismissToast(activeHudToastId);
    activeHudToastId=null;
  }
  if(hudMotion?.getToasts&&hudMotion?.dismissToast){
    for(const item of hudMotion.getToasts()){
      if(item?.id)hudMotion.dismissToast(item.id);
    }
  }
  const requestedMs=Number(options?.durationMs);
  const ttl=Math.min(TOAST_MAX_TTL_MS,Math.max(800,Number.isFinite(requestedMs)&&requestedMs>0?requestedMs:TOAST_MAX_TTL_MS));
  const myEpoch=toastEpoch;
  toastText=text;
  toastExpiresAt=now+ttl;
  if(toastEl){
    toastEl.textContent=text;
    toastEl.classList?.add?.('show');
  }
  toastTimer=setTimeout(()=>{if(myEpoch===toastEpoch)expireToastIfDue();},ttl);
  ensureHudMotionAndA11y();
  const isSafety=options?.safety===true||options?.category==='safety';
  if(liveAnnouncer?.announce){
    if(toastEl)silenceToastAria(toastEl);
    liveAnnouncer.announce(text,{politeness:isSafety?'assertive':'polite',...(isSafety?{safety:true,category:'safety'}:{})});
  }
  if(!toastEl&&hudMotion?.pushToast){
    const pushed=hudMotion.pushToast({message:text,tone:isSafety?'warning':(options?.tone??'info')});
    activeHudToastId=pushed?.id??null;
    if(liveAnnouncer&&activeHudToastId){
      silenceHudToastNode(typeof document!=='undefined'?document:null,activeHudToastId);
    }
  }
}
function clearToast(){
  clearTimeout(toastTimer);
  toastTimer=null;
  toastText='';
  toastExpiresAt=0;
  const toastEl=$('toast');
  if(toastEl){
    toastEl.textContent='';
    toastEl.classList?.remove?.('show');
  }
  if(activeHudToastId&&hudMotion?.dismissToast){
    hudMotion.dismissToast(activeHudToastId);
    activeHudToastId=null;
  }
  if(hudMotion?.getToasts&&hudMotion?.dismissToast){
    for(const item of hudMotion.getToasts()){
      if(item?.id)hudMotion.dismissToast(item.id);
    }
  }
}
function economyGiftTarget(){
  const peer=friendsPanel?.giftTarget();
  if(peer)return {id:'room:'+peer};
  return world?.getInteractionCandidate?.();
}
// Reuse the authored riverside interaction point for the catch-buying service.
const fishMarketSpotId='dufu-fishing';
const dealerSpotIds=new Set(RENTAL_SHOPS.map(shop=>shop.anchorId));
const shopKinds=new Set(['tea','tofu','noodles']);
// The app can also be embedded by hosts that supply only the base economy bindings.
const teaCounters=typeof MILK_TEA_BRANDS==='undefined'?[]:MILK_TEA_BRANDS;
const noodleCounters=typeof NOODLE_SHOPS==='undefined'?[]:NOODLE_SHOPS;
const foodCounters=[...teaCounters,...noodleCounters];
let noodleShift,preparedFood,foodHandoff,foodHandoffWorld,audioControls,activeNightMarketStallId=null;
const foodHandoffEffects=new Map();
function getHeldFood(){
  return world?.foodPlay?.getState?.()?.held??world?.getStreetPlayState?.()?.held??null;
}
function hudState(state=world?.getState?.()){
  return state?{...state,held:getHeldFood()}:state;
}
function getFoodHandoff(){
  const fp=world?.foodPlay;
  if(!fp||!scooterSession)return null;
  if(foodHandoff&&foodHandoffWorld===world)return foodHandoff;
  const wallet={
    getState:()=>scooterSession.view?.()?.snapshot??phoneEconomy??null,
    getBalance:()=>scooterSession.view?.()?.snapshot?.balance??phoneEconomy?.balance??0,
    async debitFood({operationId,kind,order,playerPosition}){
      const res=await scooterSession.commit(store=>commitFoodOrder(store,{operationId,kind,order,playerPosition}));
      foodHandoffEffects.set(operationId,res?.effects??[]);
      if(!res?.ok){
        return {
          ok:false,code:res?.code,replayed:false,amount:0,
          balanceAfter:res?.snapshot?.balance??wallet.getBalance(),
          snapshot:res?.snapshot??wallet.getState(),effects:res?.effects??[],
        };
      }
      const amount=Math.abs(res.receipt?.amount??0);
      return {
        ok:true,code:economyCodes.OK,replayed:Boolean(res.replayed),amount,
        balanceAfter:res.snapshot?.balance??wallet.getBalance(),
        snapshot:res.snapshot??wallet.getState(),
        receipt:res.receipt??null,
        ticket:res.ticket??res.snapshot?.nightMarketTickets?.[`night-market:${operationId}`]??null,
        effects:res.effects??[],
      };
    },
    async advanceNightMarket({operationId,action='pickup',playerPosition,handsFull,stallId,anchorId}){
      const res=await scooterSession.commit(store=>commitNightMarketPickup(store,{
        operationId,action,playerPosition,
        ...(stallId?{stallId}:{}),
        ...(anchorId?{anchorId}:{}),
        handsFull:handsFull??(()=>Boolean(getHeldFood())),
      }));
      foodHandoffEffects.set(operationId,res?.effects??[]);
      if(!res?.ok){
        return {ok:false,code:res?.code,effects:res?.effects??[],snapshot:res?.snapshot??wallet.getState()};
      }
      return {
        ok:true,code:economyCodes.OK,replayed:Boolean(res.replayed),
        ticket:res.ticket??res.snapshot?.nightMarketTickets?.[`night-market:${operationId}`]??null,
        effects:res.effects??[],snapshot:res.snapshot??wallet.getState(),
      };
    },
  };
  foodHandoff=createFoodPurchaseHandoff({
    foodPlay:fp,
    wallet,
    isHandsFull:()=>Boolean(fp.getState().held),
  });
  foodHandoffWorld=world;
  return foodHandoff;
}
const shopLocations=[
  ...RENTAL_SHOPS.map(({anchorId:id,name})=>({id,name})),
  {id:'wuyi-tea',name:{zh:'五一广场 · 湘韵茶铺',en:'Wuyi Square · Xiangyun Tea Stall'},mapCategory:'food',category:'茶饮小吃'},
  {id:'pozi-tofu',name:{zh:'坡子街 · 夜市小吃摊',en:'Pozi Street · Night Market Stall'},mapCategory:'food',category:'茶饮小吃'},
  {id:'taiping-tofu',name:{zh:'太平街 · 老街臭豆腐',en:'Taiping Old Street · Stinky Tofu Stall'}},
  {id:fishMarketSpotId,name:{zh:'杜甫江阁南侧 · 鱼获收购',en:'South of Dufu Pavilion · Fish Market'}},
  ...streetLifeCatalog.spots
    .filter(s=>s?.id&&!['wuyi-tea','pozi-tofu','taiping-tofu'].includes(s.id)&&(s.kind==='tea'||(s.kind==='tofu'&&s.interactionKind==='food-stinky-tofu')))
    .map(s=>({id:s.id,anchorId:s.id,name:s.label||s.district||s.id,mapCategory:'food',category:'茶饮小吃'})),
  ...foodCounters.map(({id,anchorId,name})=>({id,anchorId,name})),
];
function foodShopsAt(position){
  if(!position||position.mobility?.mode!=='walk')return [];
  const counters=world.findNearbyStreetLife?.(position.x,position.z,5)??[];
  const ids=[];
  const seen=new Set();
  for(const shop of foodCounters){
    if(counters.some(spot=>spot.id===shop.anchorId&&Math.abs(spot.y-position.y)<1.2)){
      if(!seen.has(shop.id)){seen.add(shop.id);ids.push(shop.id);}
    }
  }
  for(const spot of counters){
    if(!spot?.id||Math.abs(spot.y-position.y)>=1.2||spot.kind!=='tea')continue;
    const branch=resolveMilkTeaShop(spot.id);
    if(branch&&!seen.has(branch.anchorId)){
      seen.add(branch.anchorId);
      ids.push(branch.anchorId);
    }
  }
  return ids;
}
function teaAnchorAt(position,preferredSpotId=null){
  if(!position||position.mobility?.mode!=='walk')return null;
  const counters=(world.findNearbyStreetLife?.(position.x,position.z,5)??[])
    .filter(spot=>spot?.id&&spot.kind==='tea'&&Math.abs(spot.y-position.y)<1.2&&Boolean(resolveMilkTeaShop(spot.id)));
  if(!counters.length)return null;
  if(preferredSpotId){
    const preferred=counters.find(spot=>spot.id===preferredSpotId);
    if(preferred)return preferred.id;
  }
  counters.sort((a,b)=>(a.distance??Infinity)-(b.distance??Infinity));
  return counters[0].id;
}
function nightMarketStallAt(position,preferredStallId=null){
  if(!NIGHT_MARKET_STALL||world?.getVenueInteraction?.()?.inside)return null;
  if(!position||position.mobility?.mode!=='walk'||taxiPassenger||friendsPanel?.isPassenger())return null;
  const nearby=(world.findNearbyStreetLife?.(position.x,position.z,Math.max(5,NIGHT_MARKET_STALL.radiusMeters??4.5))??[])
    .filter(spot=>spot?.id&&Math.abs(spot.y-position.y)<1.2&&Boolean(getNightMarketStall(spot.id))&&isNearNightMarketStall(position,spot.id));
  if(!nearby.length)return null;
  if(preferredStallId){
    const matched=nearby.find(spot=>spot.id===preferredStallId);
    return matched?getNightMarketStall(matched.id):null;
  }
  const candId=world.getStreetPlayState?.()?.candidate?.id??null;
  const preferred=nearby.find(spot=>spot.id===candId)
    ??(activeNightMarketStallId?nearby.find(spot=>spot.id===activeNightMarketStallId):null)
    ??nearby[0];
  return preferred?getNightMarketStall(preferred.id):null;
}
function economyLocationContext(){
  const position=world?.getTravelState?.()??world?.getState();
  const interior=world?.getVenueInteraction?.();
  if(interior?.inside){
    const {kind,serviceId}=interior.venue;
    const valid=Boolean(venueServiceToken&&world.venueServicePosition(venueServiceToken));
    return {atDealer:valid&&kind==='dealership',atShop:false,atFishMarket:false,atNightMarket:false,
      nightMarketStallId:null,foodAnchorId:null,
      foodShops:valid&&['tea','noodles'].includes(kind)?[serviceId]:[],
      serviceShops:valid&&['fashion','barber'].includes(kind)?[serviceId]:[]};
  }
  const nearby=position?world.findNearbyStreetLife?.(position.x,position.z,3)??[]:[];
  const spots=nearby.filter(spot=>Math.abs(spot.y-position.y)<1.2);
  const activeCandidateId=world?.getStreetPlayState?.()?.candidate?.id??null;
  const activeNightStall=nightMarketStallAt(position);
  return {
    atDealer:Boolean(position&&(world.findDealership?dealerAtPlayer(undefined,position):
      world.findNearbyStreetLife(position.x,position.z,18)
        .some(spot=>dealerSpotIds.has(spot.id)&&Math.abs(spot.y-position.y)<1.2))),
    atShop:spots.some(spot=>shopKinds.has(spot.kind)),
    atFishMarket:spots.some(spot=>spot.id===fishMarketSpotId),
    fishMarketPricing:world?.getFishMarketPricing?.(),
    atNightMarket:Boolean(activeNightStall),
    nightMarketStallId:activeNightStall?.id??null,
    hour:world?.getClockState?.({roaming:true})?.hour,
    weather:world?.getState?.()?.weather,
    foodAnchorId:teaAnchorAt(position,activeCandidateId),
    foodShops:foodShopsAt(position),
    serviceShops:playerAppearance&&world?.findNearbyStreetLife?SERVICE_SHOPS.filter(shop=>isNearServiceShop(position,shop.id)&&
      world.findNearbyStreetLife(position.x,position.z,shop.radiusMeters)
        .some(spot=>spot.id===shop.anchorId&&Math.abs(spot.y-position.y)<1.2)).map(shop=>shop.id):[],
  };
}

function nightMarketPosition(stallId=null){
  const position=world?.getTravelState?.();
  return nightMarketStallAt(position,stallId)?position:null;
}
function locateEconomyShop(shop){
  const target=buildCommerceRouteTarget({
    shop,
    spots:streetLifeCatalog.spots,
    localizedName:localizedText(shop?.name),
  });
  if(target){
    void planRoute(target,{track:false,streetAnchor:true});
  }
}

function housingAction(action,id,selection){
  const [homeId,value]=id.split('|');
  if(action==='home-locate'){
    const home=housingSpec(homeId);
    if(!home)return economyResult(economyCodes.INVALID_ID);
    locateEconomyShop(home);
    return economyResult(economyCodes.OK);
  }
  if(!scooterSession||friendsPanel?.joined()||activities?.getSnapshot().mode==='driver_job')return economyResult('activity_busy');
  if(action==='home-contract')return scooterSession.commit(store=>store.signHousingContract({
    homeId,mode:value,operationId:newEconomyOperationId(),
  }));
  if(action==='home-end')return scooterSession.commit(store=>store.endHomeLease({homeId}));
  if(action==='home-spawn')return scooterSession.commit(store=>store.setHomeSpawn({homeId:homeId==='default'?null:homeId}));
  if(garageTransition)return garageTransition;
  garageTransition=operateGarage(action,homeId,value,selection).finally(()=>{garageTransition=null;});
  return garageTransition;
}

async function operateGarage(action,id,slotId,selectedPurchase){
  const park=action==='garage-park';
  const purchaseId=park?selectedPurchase:id;
  const location=phoneEconomy?.vehicleLocations?.[purchaseId];
  const home=housingSpec(park?id:location?.homeId);
  if(!home)return economyResult('vehicle-unavailable');
  const pose=world.getTravelState();
  if(Math.hypot(pose.x-home.anchor.x,pose.z-home.anchor.z)>24)return economyResult('garage-nearby-required');
  if(pose.mobility.mode!=='walk')return economyResult('garage-stop-required');
  const commit=(step,input)=>scooterSession.commit(store=>store.updatePrivateGarage(step,{purchaseId,...input}));
  if(park){
    const vehicleId=Object.keys(phoneEconomy.vehiclePurchaseIds??{}).find(kind=>phoneEconomy.vehiclePurchaseIds[kind]===purchaseId);
    const parked=world.getGarageParkedVehicle?.();
    if(!vehicleId||parked?.vehicleKind!==vehicleId||Math.hypot(parked.x-home.anchor.x,parked.z-home.anchor.z)>24){
      return economyResult('garage-stop-required');
    }
    const result=await commit('park',{vehicleId,homeId:home.id,slotId});
    if(result.ok){
      world.removeParkedGarageVehicle?.(vehicleId);
      if(garageActivePurchase===purchaseId)garageActivePurchase=null;
    }
    return result;
  }
  if(location.state==='reserved'&&action==='garage-pickup'){
    return commit('rollback',{reservationId:location.reservationId});
  }
  const reclaim=action==='garage-reclaim';
  const reserved=reclaim?null:await commit('reserve');
  if(reserved&&!reserved.ok)return reserved;
  const reservationId=reserved?.reservationId;
  const site=world.garageDeparture?.(home.id,location.vehicleId);
  if(!site||!world.mountGarageVehicle(location.vehicleId,site)){
    if(reservationId)await commit('rollback',{reservationId});
    return economyResult(economyCodes.MOUNT_FAILED);
  }
  const result=await commit(reclaim?'reclaim':'commit',{reservationId});
  if(!result.ok){
    world.requestBikeDismount();
    world.removeParkedGarageVehicle?.(location.vehicleId);
    if(reservationId)await commit('rollback',{reservationId});
    return result;
  }
  garageActivePurchase=purchaseId;
  closePanels();
  syncMotionActivity();
  return result;
}

async function bindEconomy(){
  await ensureGameplayRuntime();
  economyUi=createEconomyUi({
    deferHiddenPanels:true,
    available:false,
    onPurchase:request=>commitEconomyAction('purchase',request),
    onUse:request=>commitEconomyAction('use',request),
    onEquip:request=>commitEconomyAction('equip',request),
    onGift:request=>commitEconomyAction('use',request),
    onSelectFishingGear:request=>commitFishingAction('selectFishingGear',request),
    onSellCatch:request=>commitFishingAction('sellCatch',request),
    onReleaseCatch:request=>commitFishingAction('releaseCatch',request),
    getGiftTarget:economyGiftTarget,
    onEquipVehiclePart:({sku})=>handleAction('vehicle-equip',sku),
    onSelectVehicle:kind=>handleAction('vehicle-select',kind),
    onStartTestDrive:request=>handleAction('vehicle-test-drive',request),
    onRentVehicle:request=>handleAction('vehicle-rent',request),
    onTradeInVehicle:request=>handleAction('vehicle-trade-in',request),
    getPricingContext:economyPricingContext,
    getLocationContext:economyLocationContext,
    shopLocations,
    onLocateShop:locateEconomyShop,
    getAppearance:()=>playerAppearance,
    onServicePurchase:purchaseAppearanceService,
    quoteTea:request=>{
      const quote=quoteMilkTeaOrder(request);
      return quote?.ok&&quote.quoteKey!=null&&quote.quoteId==null?{...quote,quoteId:quote.quoteKey}:quote;
    },
    quoteSnack:request=>{
      const stall=nightMarketStallAt(world?.getTravelState?.(),request?.stallId??request?.spotId??activeNightMarketStallId)
        ??(activeNightMarketStallId?getNightMarketStall(activeNightMarketStallId):null);
      return quoteNightMarketOrder(stall?{...request,stallId:stall.id,playerPos:stall}:request);
    },
    onFoodOrder:purchasePreparedFood,
    onNightMarketPickup:completeNightMarketPickup,
    onNoodleShift:runNoodleShift,
    onHousingAction:housingAction,
    getNoodleShift:()=>noodleShift,
  getLanNoodleShift:()=>friendsPanel?.noodleView(),
    onClose:id=>{if(session.panel===id)closePanels();},
  });
  // The session may issue a vehicle only while the player is at a visible shop.
  const dealerWorld=Object.create(world,{
    canMountVehicle:{value:(kind,loadout)=>{
      if(isGaragedVehicle(kind))return false;
      if(!world.stageDealerVehicle)return nearVehicleShop()&&world.canMountVehicle?.(kind,loadout);
      const shop=dealerAtPlayer(kind);
      return shop&&world.canMountVehicle(kind,loadout,shop.id);
    }},
    requestVehicleMount:{value:kind=>{
      if(isGaragedVehicle(kind))return {accepted:false,reason:'vehicle-unavailable'};
      if(!world.stageDealerVehicle)return nearVehicleShop()?world.requestVehicleMount(kind,{fromDock:true}):
        {accepted:false,reason:'vehicle-not-nearby'};
      const shop=dealerAtPlayer(kind);
      if(!shop)return {accepted:false,reason:'vehicle-not-nearby'};
      return world.requestVehicleMount(kind,{fromDock:true,shopId:shop.id});
    }},
  });
  scooterSession=createScooterSession({world:dealerWorld,openStore:openEconomyStore,newOperationId:newEconomyOperationId,
    getPricingContext:economyPricingContext,
    getLocationContext:economyLocationContext,
    canMove:()=>!graphicsPaused&&!appSuspended&&explorationVisible(),onChange:()=>friendsPanel?.renderRideInvites(),
    onCommit(result,{initial}){
      if(result.ok){
        phoneEconomy=result.snapshot;
        if(!initial)onlinePanels?.scheduleSync();
        const phoneId=result.snapshot.equipment.phone;
        const previousPhone=phoneOS?.getState().phoneId;
        if(phoneOS)phoneOS.switchPhone(getPhoneModel(phoneId)?phoneId:STARTER_PHONE_ID);
        syncPhoneStatus();
        renderPhoneModels?.();
        restoreFishingLoadout(result.snapshot);
        economyUi.render(result.snapshot,initial?{available:true,errorCode:null}:undefined);
        syncWalletMotion(result.snapshot?.balance,{initial});
        const phoneChanged=previousPhone!==phoneOS?.getState().phoneId;
        if(phoneChanged)syncPhoneCameraControl();
        syncPhoneApps?.(phoneChanged);
        if(initial){
          world.restoreStreetToyEquipment(result.snapshot.equipment);
          const ride=result.snapshot.sharedRide;
          if(ride){
            const lastSaveTime=Date.parse(readProgress()?.savedAt);
            sharedEndAt=Number.isFinite(lastSaveTime)?Math.max(ride.startedAt,lastSaveTime):ride.startedAt;
          }
        }
        const reward=result.effects.find(effect=>effect.type==='reward-settled'&&effect.runId);
        if(reward){
          const cleaner=getDeliveryRunCleaner();
          const claimed=!cleaner||cleaner.tryClaimSettlement(reward.runId);
          if(claimed){
            const activeRunId=route?.requestPoi?.runId??route?.requestPoi?.routeId??null;
            cleaner?.cleanupRun(reward.runId,{
              activeRouteRunId:activeRunId,
              taxiDefaultRunId:taxiDefaultDeliveryRunId,
              clearRoute:()=>{},
              clearBlocked:()=>{world?.clearBlockedState?.();},
              clearFeedback:()=>{},
              resetTaxiDefault:()=>{taxiDefaultDeliveryRunId=null;},
            });
            cleanupDeliveryNavigation({
              runId:reward.runId,
              routeId:reward.routeId??null,
              reason:'completed',
              clearBanner:true,
            });
            if(!session.panel&&!document.hidden){
              recordDeliveryCompletedBanner({runId:reward.runId,routeId:reward.routeId??null,reward:reward.amount});
            }
            if(!document.hidden)toast(formatDeliverySettlementNotice(reward.amount,result.snapshot?.balance??reward.amount));
          }
        }
      }else economyUi.render(undefined,{available:false,errorCode:result.code});
    },
  });
  economyReady=scooterSession.initialize();
  return economyReady;
}
async function releaseStaleGarageVehicles(){
  if(world.getTravelState().mobility.mode!=='walk')return;
  for(const [purchaseId,location] of Object.entries(phoneEconomy?.vehicleLocations??{})){
    if(location.state==='active'&&purchaseId!==garageActivePurchase){
      await scooterSession.commit(store=>store.updatePrivateGarage('release',{purchaseId}),`garage-release:${purchaseId}`);
    }
  }
}
function isGaragedVehicle(kind){
  const id=phoneEconomy?.vehiclePurchaseIds?.[kind];
  const location=phoneEconomy?.vehicleLocations?.[id];
  return Boolean(location&&location.state!=='active');
}
function economyPricingContext(){
  const {hour,weather}=world?.getClockState?.({roaming:true})??{};
  if(!Number.isFinite(hour)||hour<0||hour>=24||!isWeatherMode(weather))return undefined;
  return {hour,weather};
}
function newEconomyOperationId(){
  return globalThis.crypto?.randomUUID?.()??`${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function foodServicePosition(shopId,near,token=venueServiceToken,anchorId=undefined){
  const venue=world.getVenueInteraction?.();
  if(venue?.inside||token){
    const position=token&&venue?.venue.serviceId===shopId&&world.venueServicePosition(token);
    return position&&near(position,shopId,anchorId)?position:null;
  }
  const position=world.getTravelState();
  if(!position)return null;
  const nearbyShops=foodShopsAt(position);
  if(near===isNearMilkTeaShop&&anchorId){
    const branch=resolveMilkTeaShop(shopId,anchorId);
    if(!branch)return null;
    const atBranch=nearbyShops.includes(branch.anchorId)||(branch.shopId===branch.brandId&&nearbyShops.includes(branch.shopId));
    return atBranch&&isNearMilkTeaShop(position,shopId,branch.anchorId)?position:null;
  }
  return near(position,shopId)&&nearbyShops.includes(shopId)?position:null;
}

async function purchasePreparedFood(kind,order){
  const handoff=getFoodHandoff();
  if(kind==='night-market'){
    const hour=world.getClockState({roaming:true}).hour;
    const weatherNow=world.getState().weather;
    const operationId=newEconomyOperationId();
    const targetStall=nightMarketStallAt(world?.getTravelState?.(),order?.stallId??order?.spotId??activeNightMarketStallId);
    const stallId=order?.stallId??order?.spotId??targetStall?.id??activeNightMarketStallId??NIGHT_MARKET_STALL?.id;
    const nightOrder={...order,hour,...(stallId?{stallId}:{})};
    const stallPosition=()=>nightMarketPosition(stallId);
    if(handoff){
      const res=await handoff.purchaseNightMarket({
        operationId,order:nightOrder,hour,weather:weatherNow,rain:weatherNow==='rain',
        playerPosition:stallPosition,immediatePickup:false,
      });
      const effects=foodHandoffEffects.get(operationId)??res.effects??[];
      foodHandoffEffects.delete(operationId);
      return {...res,effects};
    }
    return scooterSession.commit(store=>commitFoodOrder(store,{
      operationId,kind,order:nightOrder,
      playerPosition:stallPosition,
    }));
  }
  const tea=kind==='milk-tea';
  const near=tea?isNearMilkTeaShop:isNearNoodleShop;
  const token=venueServiceToken;
  const operationId=newEconomyOperationId();
  const teaAnchor=tea?(order?.anchorId??order?.branchId??order?.spotId??undefined):undefined;
  let teaOrderPayload=order;
  if(tea&&order&&typeof order==='object'){
    const quoteKey=order.quoteKey??order.quoteId;
    let quoteContext=order.quoteContext;
    if(!quoteContext&&order.pricingContext){
      const preview=quoteMilkTeaOrder({...order,quoteKey:undefined});
      if(preview?.ok&&preview.quoteContext)quoteContext=preview.quoteContext;
    }
    teaOrderPayload={
      ...order,
      ...(teaAnchor?{anchorId:teaAnchor}:{}),
      ...(quoteContext?{quoteContext}:{}),
      ...(quoteKey!=null?{quoteKey}:{}),
    };
  }
  let result;
  if(tea&&handoff){
    const res=await handoff.purchaseMilkTea({
      operationId,order:teaOrderPayload,playerPosition:()=>foodServicePosition(teaOrderPayload.shopId,near,token,teaAnchor),
    });
    const effects=foodHandoffEffects.get(operationId)??res.effects??[];
    foodHandoffEffects.delete(operationId);
    result={...res,effects};
  }else{
    if(!tea&&world?.foodPlay&&getHeldFood()){
      return economyResult('HANDS_FULL');
    }
    result=await scooterSession.commit(store=>commitFoodOrder(store,{
      operationId,kind,order:teaOrderPayload,playerPosition:()=>foodServicePosition(teaOrderPayload.shopId,near,token,teaAnchor),
    }));
    if(!tea&&result.ok&&!result.replayed&&!economyDisposed&&world?.foodPlay?.hold){
      const selections=[];
      if(typeof order?.main==='string')selections.push(order.main);
      if(Array.isArray(order?.sides)&&order.sides.includes('sour-beans'))selections.push('pickled-long-beans');
      world.foodPlay.hold({
        interactionKind:'food-noodles',
        id:'rice-noodles',
        noodleStyle:order?.noodle==='round'?'round':'flat',
        selections,
      });
    }
  }
  const effect=result.effects.find(effect=>effect.type==='prepared-food');
  if(effect&&!economyDisposed){
    preparedFood={...effect,until:performance.now()+effect.durationSec*1000};
    if(tea)world.applyStreetEconomyEffects(economyResult(economyCodes.OK,null,[{
      type:'apply-drink-status',sku:effect.status==='warm'?'hot-milk-tea':'iced-drink',target:'self',
    }]));
    toast(t(effect.moodNote));
    syncStreetPlay();
  }
  return result;
}

async function consumeHeldFood(){
  const handoff=getFoodHandoff();
  const held=world?.foodPlay?.getState?.()?.held??null;
  const activeOrder=handoff?.getState?.()?.activeOrder??null;
  if(held){
    const matchesActiveOrder=Boolean(
      activeOrder&&(
        (activeOrder.kind==='milk-tea'&&held.id==='milk-tea')
        ||(activeOrder.kind==='night-market'&&(activeOrder.itemId===held.id||activeOrder.spec?.id===held.id))
      ),
    );
    if(handoff&&matchesActiveOrder){
      let res=await handoff.consumeHeld();
      if(activeOrder.kind==='milk-tea'&&res?.ok)recordEasterEggAction('buy-milktea');
      if(activeOrder.kind==='night-market'&&res?.ok&&(res.finished||res.ticketResult?.ticket?.status==='eaten')){
        recordEasterEggAction('night-snack');
        res=await settleNightMarketRushIfReady(activeOrder.operationId,res);
      }
      if(!economyDisposed)syncStreetPlay();
      return res;
    }
    const acted=Boolean(world.actStreetPlay?.('bite')||world.foodPlay?.bite?.());
    if(acted&&!economyDisposed)syncStreetPlay();
    return acted?economyResult(economyCodes.OK):economyResult('NO_HELD_FOOD');
  }
  const heldTicket=phoneEconomy?.nightMarketTickets?.[phoneEconomy.nightMarketHeldTicketId];
  if(handoff&&heldTicket?.status==='picked_up'){
    return completeNightMarketPickup('eat',heldTicket.operationId);
  }
  const acted=world.actStreetPlay?.('bite');
  if(acted&&!economyDisposed)syncStreetPlay();
  return acted?economyResult(economyCodes.OK):economyResult('NO_HELD_FOOD');
}

async function settleNightMarketRushIfReady(operationId,result){
  if(!result?.ok||!scooterSession?.commit)return result;
  const rushOpId=result.order?.operationId??result.ticket?.operationId??result.ticketResult?.ticket?.operationId??operationId;
  if(!rushOpId)return result;
  const rushTicketId=`night-market:${rushOpId}`;
  const latestSnapshot=result.snapshot??result.ticketResult?.snapshot??scooterSession.view?.()?.snapshot??phoneEconomy;
  const ticketStatus=result.ticket?.status??result.ticketResult?.ticket?.status??latestSnapshot?.nightMarketTickets?.[rushTicketId]?.status;
  const pendingRush=latestSnapshot?.nightMarketRushRewards?.[rushTicketId]??result.effects?.find(item=>item?.rushReward)?.rushReward??null;
  if(ticketStatus!=='eaten'||!pendingRush||pendingRush.claimed)return result;
  const rushRes=await scooterSession.commit(store=>store.settleNightMarketRushReward({operationId:rushOpId}));
  if(!rushRes?.ok)return result;
  if(!rushRes.replayed&&!economyDisposed){
    const creditedYuan=Number(rushRes.creditedYuan??0);
    const creditedCents=Number(rushRes.creditedCents??0);
    const pendingCents=Number(rushRes.pendingCents??0);
    if(creditedYuan>0){
      toast(pendingCents>0
        ?localizedText({
          zh:`🌙 夜市爆单加奖已入账 +${creditedYuan} 长沙币（本次 +${(creditedCents/100).toFixed(2)} 元，零钱池余 ${(pendingCents/100).toFixed(2)} 元）`,
          en:`🌙 Night market rush bonus credited: +${creditedYuan} Changsha Coins (+${(creditedCents/100).toFixed(2)} CNY, ${(pendingCents/100).toFixed(2)} CNY in change pool)`,
        })
        :localizedText({
          zh:`🌙 夜市爆单加奖已入账 +${creditedYuan} 长沙币`,
          en:`🌙 Night market rush bonus credited: +${creditedYuan} Changsha Coins`,
        }));
    }else if(creditedCents>0){
      toast(localizedText({
        zh:`🌙 夜市爆单加奖 +${(creditedCents/100).toFixed(2)} 元已存入零钱池（当前 ${(pendingCents/100).toFixed(2)}/1.00 元，满 1 元自动入账）`,
        en:`🌙 Night market rush bonus +${(creditedCents/100).toFixed(2)} CNY saved to change pool (${(pendingCents/100).toFixed(2)}/1.00 CNY, auto-credits at 1 CNY)`,
      }));
    }
  }
  return {...result,rushSettlement:rushRes,...(rushRes.snapshot?{snapshot:rushRes.snapshot}:{})};
}

async function completeNightMarketPickup(action,operationId){
  const handoff=getFoodHandoff();
  const ticket=phoneEconomy?.nightMarketTickets?.[`night-market:${operationId}`]??null;
  const ticketStallId=ticket?.order?.stallId??null;
  const currentStallId=nightMarketStallAt(world?.getTravelState?.())?.id??null;
  const pickupStallId=currentStallId??ticketStallId;
  const pickupPosition=()=>nightMarketPosition(ticketStallId);
  let result;
  if(handoff&&(action==='pickup'||action==='eat')){
    const pickupRes=await handoff.pickupNightMarket({
      operationId,playerPosition:pickupPosition,
      ...(pickupStallId?{stallId:pickupStallId,anchorId:pickupStallId}:{}),
    });
    if(!pickupRes.ok||action!=='eat'){
      const effects=foodHandoffEffects.get(operationId)??pickupRes.effects??[];
      foodHandoffEffects.delete(operationId);
      result={...pickupRes,effects};
    }else{
      const consumeResult=await handoff.consumeHeld();
      const effectOpId=consumeResult?.order?.operationId??operationId;
      const ticketResult=consumeResult?.ticketResult??null;
      const cachedEffects=foodHandoffEffects.get(effectOpId)??foodHandoffEffects.get(operationId);
      foodHandoffEffects.delete(operationId);
      if(effectOpId!==operationId)foodHandoffEffects.delete(effectOpId);
      if(!consumeResult?.ok){
        result={...(consumeResult??economyResult(economyCodes.TRANSACTION_ABORTED)),effects:[]};
      }else if(ticketResult&&!ticketResult.ok){
        result={
          ...pickupRes,
          ...consumeResult,
          ok:false,
          code:ticketResult.code??consumeResult.code??economyCodes.TRANSACTION_ABORTED,
          ticketResult,
          ...(ticketResult.snapshot?{snapshot:ticketResult.snapshot}:{}),
          effects:[],
        };
      }else{
        const effects=(consumeResult.finished||ticketResult)
          ?(ticketResult?.effects??cachedEffects??[])
          :[];
        result={
          ...pickupRes,
          ...consumeResult,
          ticket:ticketResult?.ticket??pickupRes.ticket??null,
          ticketResult,
          ...(ticketResult?.snapshot?{snapshot:ticketResult.snapshot}:{}),
          effects,
        };
      }
    }
  }else{
    result=await scooterSession.commit(store=>commitNightMarketPickup(store,{
      operationId,action,playerPosition:pickupPosition,
      ...(ticketStallId?{stallId:ticketStallId,anchorId:ticketStallId}:{}),
      handsFull:()=>Boolean(getHeldFood()),
    }));
  }
  const effect=result.ok?result.effects?.find(item=>item.type==='night-market-food'):null;
  if(effect&&!economyDisposed){
    preparedFood={...effect,until:performance.now()+effect.durationSec*1000};
    world.reactToNightMarketFood?.();
    world.applyStreetEconomyEffects(economyResult(economyCodes.OK,null,[{
      type:'apply-drink-status',sku:'hot-milk-tea',target:'self',
    }]));
    toast(t(effect.moodNote));
    recordEasterEggAction('night-snack');
    result=await settleNightMarketRushIfReady(operationId,result);
    syncStreetPlay();
  }else if(result.ok&&action==='eat'&&!economyDisposed){
    recordEasterEggAction('night-snack');
    result=await settleNightMarketRushIfReady(operationId,result);
    syncStreetPlay();
  }
  return result;
}

async function runNoodleShift(action,shopId,preparation){
  if(action==='lan-leave')return friendsPanel?.noodleAction(action)??economyResult('NOODLE_ROOM_REQUIRED');
  if(action.startsWith('lan-')&&!friendsPanel?.joined())return economyResult('NOODLE_ROOM_REQUIRED');
  if(!foodServicePosition(shopId,isNearNoodleShop))return economyResult('OUT_OF_SHOP_RANGE');
  if(action.startsWith('lan-'))return shopId==='pozi-noodles'?
    friendsPanel.noodleAction(action,preparation):economyResult('OUT_OF_SHOP_RANGE');
  if(action==='solo'){
    if(noodleShift)return economyResult('NOODLE_WRONG_STEP');
    const shift=createNoodleShopShift({mode:'solo',shopId,participants:['self']});
    const seed=Math.floor(Math.random()*120);
    noodleShift={shopId,shift,order:shift.spawnOrder(seed).order};
    return economyResult(economyCodes.OK);
  }
  if(!noodleShift||noodleShift.shopId!==shopId)return economyResult('NOODLE_WRONG_STEP');
  if(!noodleShift.settlement){
    const selection=noodleShift.order.order;
    if((action==='boil'&&preparation!==selection.noodle)||(action==='top'&&preparation!==selection.main)){
      return economyResult('NOODLE_WRONG_PREPARATION');
    }
    const result=noodleShift.shift.advanceStep(noodleShift.order.id,action,'self');
    if(!result.ok)return economyResult(result.code);
    noodleShift.order=result.event?null:result.order;
    if(!result.event)return economyResult(economyCodes.OK);
    [noodleShift.settlement]=result.event.receipts;
  }
  const receipt=noodleShift.settlement;
  const paid=await scooterSession.commit(store=>commitNoodleShiftPay(store,receipt,'self'));
  if(paid.ok){
    noodleShift=null;
    if(!paid.replayed)toast(message`米粉铺工钱 +${receipt.amount} 长沙币`);
  }
  return paid;
}

function syncPhoneStatus(){
  const clockOverride=arguments[0]??null;
  const shell=$('smartphone-shell');
  if(!shell||!phoneOS)return;
  const clock=clockOverride??world?.getClockState?.();
  const weather=isWeatherMode(clock?.weather)?clock.weather:'clear';
  const sub=typeof getClockMinuteSub==='function'?getClockMinuteSub():null;
  const published=sub?sub.publish({...clock,weather}).snapshot:null;
  phoneOS.updateStatus({nowMs:Date.now(),weather});
  const {phone,statusBar}=phoneOS.getState();
  if(shell.dataset.phoneStyle!==phone.frameStyle)shell.dataset.phoneStyle=phone.frameStyle;
  if(shell.dataset.screenShape!==phone.screenShape)shell.dataset.screenShape=phone.screenShape;
  const displayTime=published?.formatted||(Number.isFinite(clock?.hour)?formatClockHour(clock.hour):statusBar.time);
  if($('phone-time').textContent!==displayTime)$('phone-time').textContent=displayTime;
  const weatherLabel=t({clear:'晴天',mist:'薄雾',rain:'小雨'}[statusBar.weather]);
  if($('phone-weather').textContent!==weatherLabel)$('phone-weather').textContent=weatherLabel;
  const bars=String(statusBar.signalBars);
  if($('phone-signal').dataset.bars!==bars)$('phone-signal').dataset.bars=bars;
}

function purchaseAppearanceService({shopId,itemId,changes}){
  const catalog=shopId===BARBER_SHOP?.id?BARBER_SERVICES:FASHION_ITEMS;
  const token=venueServiceToken;
  return scooterSession.commit(store=>commitCityLifeDebit(store,{
    operationId:newEconomyOperationId(),kind:'appearance-service',intent:{shopId,itemId,changes},quote:state=>{
      const context=economyLocationContext();
      if(!context.serviceShops.includes(shopId))return economyResult('OUT_OF_SHOP_RANGE');
      const playerPos=token?world.venueServicePosition(token):world.getTravelState();
      const quote=quoteServiceTransaction({shopId,itemId,changes,playerPos,
        balance:state.balance,appearance:playerAppearance});
      return quote.ok?{ok:true,amount:quote.priceYuan,label:catalog.find(item=>item.id===itemId).name,
        appearance:quote.appearance,meta:{shopId,itemId}}:quote;
    },
  }).then(result=>{
    const appearance=result.effects.find(effect=>effect.type==='appearance-purchased')?.appearance;
    if(appearance&&!economyDisposed){
      playerAppearance=appearance;
      world.setPlayerAppearance(appearance);
      saveProgress();
    }
    return result;
  }));
}

function readPendingTaxiReceipt(){
  try{
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);
      if(!key?.startsWith(TAXI_RECEIPT_PREFIX))continue;
      const receipt=JSON.parse(localStorage.getItem(key));
      if(/^taxi:[a-z0-9-]+$/i.test(receipt?.settlementId)&&Object.hasOwn(TAXI_PHONE_TIERS,receipt.tier)&&
        Number.isSafeInteger(receipt.fareYuan)&&receipt.fareYuan>0&&Number.isFinite(receipt.distanceKm)&&receipt.distanceKm>=0)return receipt;
    }
  }catch{}
  return null;
}

function saveTaxiReceipt(receipt){
  try{localStorage.setItem(TAXI_RECEIPT_PREFIX+receipt.settlementId,JSON.stringify(receipt));}catch{}
}

async function settleTaxiBill(receipt){
  taxiReceipt=receipt;
  saveTaxiReceipt(receipt);
  const result=await scooterSession.commit(store=>commitCityLifeDebit(store,{
    operationId:receipt.settlementId,kind:'taxi-fare',quote:()=>({ok:true,amount:receipt.fareYuan,
      label:TAXI_PHONE_TIERS[receipt.tier],meta:{settlementId:receipt.settlementId,tier:receipt.tier,distanceKm:receipt.distanceKm}}),
  }),receipt.settlementId);
  if(result.ok){
    try{localStorage.removeItem(TAXI_RECEIPT_PREFIX+receipt.settlementId);}catch{}
    taxiReceipt=readPendingTaxiReceipt();
    if(!document.hidden)toast(message`已支付车费 ${formatCoins(receipt.fareYuan)}`);
  }
  taxiError=result.ok?null:result.code;
  if(taxiError&&!document.hidden)toast(taxiRideControls({settlement:receipt,error:taxiError}).line);
  return result;
}

function taxiDisplay(){
  const ride=taxiSession?.snapshot();
  if(!ride&&!taxiReceipt&&!taxiPlanning&&!taxiError)return null;
  const waiting=hasPendingTaxiBill(ride);
  return {...ride,status:taxiPlanning?'planning':waiting?'unpaid':ride?.status??'idle',
    settlement:taxiReceipt??(ride?.status==='riding'?ride.settlement:undefined),error:taxiError??ride?.settlementError};
}

function hasPendingTaxiBill(ride){
  return taxiReceipt&&(!ride||ride.status==='settled'||ride.settlement?.settlementId!==taxiReceipt.settlementId);
}

function taxiAction(action){
  if(action==='taxi-retry'){
    if(taxiReceipt)void (hasPendingTaxiBill(taxiSession?.snapshot())?settleTaxiBill(taxiReceipt):taxiSession.settle());
    return true;
  }
  const ride=taxiSession?.snapshot();
  if(!ride)return false;
  if(action==='taxi-cancel'&&['dispatching','arriving','boarding'].includes(ride.status)){
    taxiSession.cancel();taxiError=null;
    return true;
  }
  if(action==='taxi-board'&&ride.status==='boarding'){
    if(!activityAllowed('board'))return true;
    const player=world.getTravelState();
    if(player.mobility.mode!=='walk'||Math.abs(player.y-ride.position.y)>2.4||
      Math.hypot(player.x-ride.position.x,player.z-ride.position.z)>18){
      toast(t('请走到接驾车辆旁上车。'));
      return true;
    }
    input?.clear();world.stopMovement();cancelRoute();
    taxiSession.board();
    if(taxiSession.snapshot().status==='riding'){
      activities?.enter('passenger');
      taxiPassenger=true;
    }
    return true;
  }
  if(action==='taxi-exit'&&ride.status==='riding'&&!ride.settlement){
    taxiSession.requestPullOver();
    return true;
  }
  return false;
}

function stepTaxi(dt){
  if(!taxiSession)return;
  const before=taxiSession.snapshot();
  // The state machine also supports auto-boarding. The phone ride waits for
  // the player's explicit boarding input once the vehicle reaches the pickup.
  const ride=before.status==='boarding'?before:taxiSession.step(dt);
  if(ride.status==='boarding'&&before.status!=='boarding')toast(t('车辆已到达'));
  const inCabin=ride.status==='riding'&&!ride.settlement;
  if(inCabin){
    taxiBumpPhase+=dt*8;
    world.syncTaxiPassenger(taxiSession.getPassengerCameraState({roadBump:Math.sin(taxiBumpPhase)*.035}),ride);
    const sample=Math.floor(ride.distanceKm*40);
    if(sample!==taxiLandingSample){taxiLandingSample=sample;world.setTaxiLanding(ride);}
  }else if(taxiPassenger){
    world.setTaxiLanding(ride);
    world.syncTaxiPassenger(null,ride);
    saveProgress();
  }
  taxiPassenger=inCabin;
  if(!inCabin)activities?.exit('passenger');
}

async function callTaxi(tier,destination){
  if(friendsPanel?.isPassenger()||taxiPlanning||taxiReceipt||['dispatching','arriving','boarding','riding'].includes(taxiSession?.snapshot().status))return;
  if(!activityAllowed('board'))return;
  const requestSeq=++taxiPreflightSeq;
  taxiError=null;taxiPlanning=true;
  const start=world.getTravelState(),hour=world.getClockState({roaming:true}).hour;
  const precheck=_gameHudMod?.evaluateTaxiPreflight?.({
    position:start,originSnapshot:start,destination:{world:destination},
    balance:phoneEconomy?.balance??null,estimatedFare:quoteTaxiFare({tier,hour,distanceMeters:0}),
    quoteVersion:requestSeq,expectedQuoteVersion:taxiPreflightSeq,
    mobilityMode:start.mobility.mode,hasPendingReceipt:Boolean(taxiReceipt),
  });
  if(precheck&&!precheck.canRequest){
    taxiPreflightState=precheck;
    taxiError=precheck.code??'INVALID_TAXI_ROUTE';
    taxiPlanning=false;taxiPhoneRefresh?.();
    return;
  }
  taxiPreflightState={status:'checking',label:'检查中',canRequest:false};
  taxiPhoneRefresh?.();
  try{
    if(world.getTravelState().mobility.mode!=='walk'){taxiError='TAXI_WALK_REQUIRED';return;}
    if(!phoneEconomy){taxiError=economyCodes.DB_UNAVAILABLE;return;}
    if(phoneEconomy.balance<quoteTaxiFare({tier,hour,distanceMeters:0})){taxiError='INSUFFICIENT_FUNDS';return;}
    const size=manifest.chunkSize;
    const keys=[];
    for(let x=Math.floor((Math.min(start.x,destination.x)-200)/size);x<=Math.floor((Math.max(start.x,destination.x)+200)/size);x++){
      for(let z=Math.floor((Math.min(start.z,destination.z)-200)/size);z<=Math.floor((Math.max(start.z,destination.z)+200)/size);z++){
        const path=manifest.chunks[`${x}_${z}`];
        if(path)keys.push(path);
      }
    }
    const roads=[];
    for(let i=0;i<keys.length;i+=3){
      const batch=await Promise.all(keys.slice(i,i+3).map(path=>loadJson('./'+path)));
      roads.push(...batch.map(({roads})=>({roads})));
    }
    let sliceStarted=performance.now();
    const trip=await planTaxiRoadTrip(roads,start,destination,{tier,checkpoint:async()=>{
      if(performance.now()-sliceStarted>9){await new Promise(resolve=>setTimeout(resolve,0));sliceStarted=performance.now();}
    }});
    if(economyDisposed||appSuspended||!activityAllowed('board',false))return;
    const now=world.getTravelState();
    const fare=trip?quoteTaxiFare({tier,hour,distanceMeters:trip.rideRoute.distance+30}):quoteTaxiFare({tier,hour,distanceMeters:0});
    const postcheck=_gameHudMod?.evaluateTaxiPreflight?.({
      position:now,originSnapshot:start,destination:{world:destination},
      pickupRoute:trip?.pickup?trip.pickup:null,rideRoute:trip?.rideRoute??null,
      balance:phoneEconomy.balance,estimatedFare:fare,
      quoteVersion:requestSeq,expectedQuoteVersion:taxiPreflightSeq,
      mobilityMode:now.mobility.mode,hasPendingReceipt:Boolean(taxiReceipt),
    });
    if(postcheck?.discard)return;
    if(postcheck&&!postcheck.canRequest){
      taxiPreflightState=postcheck;
      taxiError=postcheck.code??(tier==='taxi'?'TAXI_HAIL_ROAD_REQUIRED':'INVALID_TAXI_ROUTE');
      return;
    }
    if(!trip||Math.hypot(now.x-start.x,now.z-start.z)>4||Math.abs(now.y-start.y)>1){
      taxiError=tier==='taxi'?'TAXI_HAIL_ROAD_REQUIRED':'INVALID_TAXI_ROUTE';return;
    }
    if(phoneEconomy.balance<fare){taxiError='INSUFFICIENT_FUNDS';return;}
    taxiPreflightState={status:'ready',label:'可叫',canRequest:true,code:null};
    world.stopMovement();
    taxiLandingSample=-1;
    taxiSession=world.openTaxiSession(settleTaxiBill);
    const result=taxiSession.requestRide({...trip,tier,hour,balance:phoneEconomy.balance});
    if(!result.ok)taxiError=result.code;
  }catch{taxiError='INVALID_TAXI_ROUTE';}
  finally{taxiPlanning=false;taxiPhoneRefresh?.();}
}

async function loadDriverOrders(){
  if(driverLoading||driverSession&&activities?.getSnapshot().mode==='driver_job')return;
  driverLoading=true;
  driverError=null;
  try{
    const origin=world.getTravelState();
    const distance=point=>Math.hypot(point.x-origin.x,point.z-origin.z);
    const targets=pois.filter(poi=>poi.world&&distance(poi.world)>180&&distance(poi.world)<1800)
      .sort((a,b)=>distance(a.world)-distance(b.world)).slice(0,8);
    const size=manifest.chunkSize,paths=new Set(),points=[origin,...targets.map(poi=>poi.world)];
    const xs=points.map(point=>point.x),zs=points.map(point=>point.z);
    for(let x=Math.floor((Math.min(...xs)-200)/size);x<=Math.floor((Math.max(...xs)+200)/size);x++){
      for(let z=Math.floor((Math.min(...zs)-200)/size);z<=Math.floor((Math.max(...zs)+200)/size);z++){
        const path=manifest.chunks[`${x}_${z}`];
        if(path)paths.add(path);
      }
    }
    const roads=[],files=[...paths];
    for(let i=0;i<files.length;i+=3){
      const batch=await Promise.allSettled(files.slice(i,i+3).map(path=>loadJson('./'+path)));
      for(const result of batch)if(result.status==='fulfilled')roads.push({roads:result.value.roads});
    }
    const hour=world.getClockState({roaming:true}).hour,offers=[];
    let slice=performance.now();
    const checkpoint=async()=>{
      if(performance.now()-slice<8)return;
      await new Promise(resolve=>setTimeout(resolve,0));
      slice=performance.now();
    };
    const roadGraph=await buildTaxiRoadGraph(roads,{checkpoint});
    const pickup=routeProjections(roadGraph,origin,150).find(candidate=>
      candidate.edge.roadClass&&candidate.verticalDistance<=2.4)?.point;
    if(!pickup){
      driverOrders=[];
      driverError='DRIVER_NO_ROAD';
      return;
    }
    for(const poi of targets){
      const tier=['economy','taxi','comfort','luxury'][offers.length];
      const trip=await planTaxiRoadTrip([],pickup,poi.world,{tier,checkpoint,roadGraph});
      if(!trip)continue;
      offers.push({orderId:crypto.randomUUID(),tier,hour,pickup:trip.pickup,
        destination:trip.rideRoute.points.at(-1),estimatedDistanceM:trip.rideRoute.distance,
        expiresAt:Date.now()+5*60_000,name:poi.name,route:trip.rideRoute});
      if(offers.length===4)break;
    }
    driverOrders=offers;
    if(!offers.length)driverError='DRIVER_NO_ROAD';
  }catch{
    driverError='DRIVER_NO_ROAD';
  }finally{
    driverLoading=false;
    driverPhoneRefresh?.();
  }
}

function driverEntitlement(){
  const vehicleId=world?.getRideDisplay()?.kind;
  const entitlement=resolveUniversalVehicleEntitlement(phoneEconomy,vehicleId,Date.now());
  const lease=phoneEconomy?.vehicleRental;
  if(entitlement.source==='rental'&&lease?.kind===vehicleId&&lease.commercialUse===true){
    return {...entitlement,commercialUse:true,expiresAt:lease.expiresAt};
  }
  return entitlement;
}

function acceptDriverOrder(order,closePhone){
  const delivery=scooterSession?.view().run;
  if(friendsPanel?.joined()||taxiPlanning||taxiReceipt||
    ['dispatching','arriving','boarding','riding'].includes(taxiSession?.snapshot().status)||
    delivery?.status==='active'||garageTransition||activities?.getSnapshot().mode!=='driving')return;
  const entitlement=driverEntitlement();
  const candidate=createDriverSession({orders:driverOrders,
    onSettle:receipt=>scooterSession.commit(
      store=>commitDriverOrderSettlement(store,{...receipt,actorId:'self'},'self'),receipt.settlementKey)});
  const offered=candidate.offerOrder(order.orderId);
  const accepted=offered.ok?candidate.acceptOrder({vehicleId:entitlement.kind,entitlement}):offered;
  if(!accepted.ok){
    driverError=accepted.code;
    driverPhoneRefresh?.();
    return;
  }
  activities.exit('driving');
  if(!activities.enter('driver_job',{activityKey:order.orderId,assetKey:entitlement.kind}).ok){
    syncMotionActivity();
    return;
  }
  driverSession=candidate;
  driverError=null;
  driverRetryAt=0;
  candidate.startPickup();
  cancelRoute();
  closePhone();
}

function finishDriverActivity(){
  activities?.exit('driver_job');
  world.setRoute(null);
  syncMotionActivity();
  driverPhoneRefresh?.();
}

function stepDriverJob(dt){
  if(activities?.getSnapshot().mode!=='driver_job'||!driverSession)return;
  const before=driverSession.snapshot();
  const current=['pickup','onboard','driving'].includes(before.status)?driverSession.sampleMotion(world.getDriverMotion?.(dt)):before;
  if(current.requiresReview){
    driverError='DRIVER_MOTION_LOST';
    driverSession.cancel();
    finishDriverActivity();
    toast(t(driverError));
    return;
  }
  if(before.status==='pickup'&&current.status==='onboard'){
    world.setRoute(driverOrders.find(order=>order.orderId===current.order.orderId)?.route);
  }
  if(current.status!=='arrived'||driverSettling||performance.now()<driverRetryAt)return;
  driverSettling=true;
  void driverSession.settle().then(result=>{
    if(result.ok){
      driverOrders=driverOrders.filter(order=>order.orderId!==result.settlement.orderId);
      driverError=null;
      finishDriverActivity();
      toast(driverJobLine(driverSession.snapshot(),world.getTravelState()));
    }else{
      driverError=result.code;
      driverRetryAt=performance.now()+3000;
    }
  }).finally(()=>{driverSettling=false;});
}

const phoneDetails={
  'pixel-mini':'紧凑直屏 · 单手操作 · 复古像素滤镜',
  'outdoor-rugged':'防水护角 · 雨天弱信号增强',
  'photo-ultra':'大底传感器 · 长焦 · 胶片与夜景滤镜',
  'sleek-titanium':'轻薄钛金属 · 胶囊状态栏',
  'fold-pro':'内外双屏 · 展开支持分屏',
};

function bindSmartphone(listen){
  const shell=$('smartphone-shell'),toggle=$('phone-toggle');
  if(!shell||!toggle)return;
  const splitApps=['map','car-dealer','delivery','wallet'];
  let activeSplitTab=0,layoutMode;
  const home=$('phone-home'),view=$('phone-app-view'),title=$('phone-app-title'),content=$('phone-app-content');
  const foldButton=document.createElement('button');
  foldButton.type='button';
  foldButton.className='phone-fold-toggle';
  shell.querySelector('.phone-status').append(foldButton);
  const closePhone=()=>{
    if(!shell.open)return;
    if(typeof hud!=='undefined'&&typeof hud?.closePhone==='function')hud.closePhone();
    else shell.close();
  };
  const addButton=(container,label,action,phoneAction)=>{
    const button=document.createElement('button');
    button.type='button';
    button.textContent=t(label);
    button.onclick=action;
    if(phoneAction)button.dataset.phoneAction=phoneAction;
    container.append(button);
  };
  const showView=appId=>{
    home.hidden=true;
    view.hidden=false;
    title.textContent=t(PHONE_APPS[appId].name);
  };
  function renderApp(appId,target){
    target.dataset.phonePaneApp=appId;
    if(appId==='car-dealer'){
      mountVehicleComparison(target,{
        selection:phoneOS.getAppState(appId).filters.selection,
        onChange:selection=>phoneOS.setAppState(appId,{filters:{selection}}),
        onLocate:id=>{
          const shop=RENTAL_SHOPS.find(entry=>entry.id===id);
          if(!shop)return;
          if(!phoneOS.getState().splitView)closePhone();
          locateEconomyShop({id:shop.anchorId,name:shop.name});
        },
      });
    }else if(appId==='map'){
      const canvas=document.createElement('canvas');
      canvas.id='phone-live-map';
      canvas.setAttribute('aria-label',t('附近地图'));
      target.append(canvas);
      paintPhoneMap(canvas);
      addButton(target,'查看完整地图',()=>{closePhone();void openMap(null,toggle);});
    }else if(appId==='delivery'){
      hud?.placePhoneDelivery?.(target);
    }else if(appId==='wallet'){
      economyUi?.renderPhoneWallet(target);
    }else if(appId==='album'){
      const label=document.createElement('label');
      label.textContent=t('拍摄滤镜');
      const select=document.createElement('select');
      populatePhoneCameraSelect(select);
      select.onchange=()=>setPhoneCameraFilter(select.value);
      label.append(select);
      target.append(label);
      addButton(target,'打开相机',()=>{closePhone();enterPhoto();},'camera');
      addButton(target,'查看已保存照片',()=>{closePhone();void openAlbum(toggle);},'album');
    }
  }
  function renderPhonePanes(){
    const state=phoneOS.getState();
    const {splitView}=resolveSplitViewState(state.phoneId,state);
    const appId=state.activeAppId;
    hud?.placePhoneDelivery?.(null);
    content.replaceChildren();
    layoutMode=resolvePhoneLayoutMode({width:window.innerWidth,height:window.innerHeight});
    shell.toggleAttribute('data-phone-split',Boolean(splitView));
    shell.toggleAttribute('data-phone-tabs',Boolean(splitView&&layoutMode==='tabs'));
    showView(appId);
    if(!splitView){
      const pane=document.createElement('div');
      content.append(pane);
      renderApp(appId,pane);
      return;
    }
    title.textContent=t('双屏');
    const ids=[splitView.primaryAppId,splitView.secondaryAppId];
    if(layoutMode==='tabs'){
      const tabs=document.createElement('div');
      tabs.className='phone-screen-tabs';
      tabs.setAttribute('role','tablist');
      for(const [index,id] of ids.entries()){
        addButton(tabs,PHONE_APPS[id].name,()=>{
          activeSplitTab=index;
          renderPhonePanes();
          content.querySelectorAll('[role="tab"]')[index]?.focus();
        });
        const tab=tabs.lastElementChild;
        tab.setAttribute('role','tab');
        tab.setAttribute('aria-selected',String(index===activeSplitTab));
      }
      content.append(tabs);
    }
    for(const [index,id] of ids.entries()){
      if(layoutMode==='tabs'&&index!==activeSplitTab)continue;
      const pane=document.createElement('section');
      pane.className='phone-split-pane';
      const label=document.createElement('label');
      label.textContent=t(index===0?'左屏':'右屏');
      const select=document.createElement('select');
      select.replaceChildren(...splitApps.map(app=>new Option(t(PHONE_APPS[app].name),app)));
      select.value=id;
      select.onchange=()=>{
        const next=[...ids];
        next[index]=select.value;
        if(next[0]===next[1])next[1-index]=id;
        phoneOS.openSplitView(...next);
        renderPhonePanes();
        content.querySelectorAll('.phone-split-pane > label > select')[layoutMode==='tabs'?0:index]?.focus();
      };
      label.append(select);
      pane.append(label);
      const body=document.createElement('div');
      pane.append(body);
      content.append(pane);
      renderApp(id,body);
    }
  }
  let phoneLifeFeedEl=null,phoneLifeFeedSig='',phoneLifeFeedLoading=false;
  const resolvePhoneDistrictId=()=>{
    const travel=typeof world!=='undefined'?(world?.getTravelState?.()??world?.getState?.()??null):null;
    const rawDistrict=travel&&typeof districtAt==='function'&&typeof districtBoundaries!=='undefined'?(districtAt(travel,districtBoundaries)?.name||''):'';
    const placeText=(($('place-name')?.textContent||'')+' '+($('district-name')?.textContent||'')+' '+rawDistrict);
    const zoneId=travel&&typeof _npcDialogueMod!=='undefined'&&_npcDialogueMod&&typeof pois!=='undefined'
      ?(typeof npcDialoguesV2!=='undefined'&&npcDialoguesV2?resolveDialogueZoneV2(travel,new Map(pois.map(p=>[p.id,p])),{}):resolveDialogueZone(travel,new Map(pois.map(p=>[p.id,p])),{}))
      :'';
    const probe=`${zoneId} ${placeText}`.toLowerCase();
    if(/juzizhou|orange-isle|橘子洲/.test(probe))return 'juzizhou';
    if(/yuelu|campus|hexi|岳麓|湖大|溁湾镇|桃子湖/.test(probe))return 'yuelu';
    if(/xiangjiang|riverfront|waterfront|dufu|湘江|杜甫江阁/.test(probe))return 'xiangjiang';
    if(/pozi|taiping|old-street|坡子街|太平街/.test(probe))return 'pozi';
    if(/nanmenkou|dongguashan|old-neighborhood|南门口|冬瓜山/.test(probe))return 'nanmenkou';
    return 'wuyi';
  };
  const syncPhoneLifeFeed=(force=false,allowHidden=false)=>{
    if(!home||!shell.open||(!allowHidden&&home.hidden))return;
    const featuresMod=typeof _phoneAppFeaturesMod!=='undefined'?_phoneAppFeaturesMod:null;
    const buildFeed=featuresMod?.buildChangshaLifeFeed;
    const estimateTransit=featuresMod?.estimateNearbyTransitArrivals;
    if(typeof buildFeed!=='function'||typeof estimateTransit!=='function'){
      if(!phoneLifeFeedLoading&&typeof loadGameplayRuntime==='function'){
        phoneLifeFeedLoading=true;
        void loadGameplayRuntime().then(rt=>{
          if(rt&&typeof hydrateGameplayRuntime==='function')hydrateGameplayRuntime(rt);
          phoneLifeFeedLoading=false;
          syncPhoneLifeFeed(true);
        }).catch(()=>{phoneLifeFeedLoading=false;});
      }
      return;
    }
    const clock=typeof world!=='undefined'?(world?.getClockState?.({roaming:true})??world?.getClockState?.()??null):null;
    const worldState=typeof world!=='undefined'?(world?.getState?.()??null):null;
    const nowDate=new Date();
    const hour=Number.isFinite(clock?.hour)?clock.hour:nowDate.getHours()+nowDate.getMinutes()/60;
    const fallbackWeather=typeof currentWeather==='string'?currentWeather:'clear';
    const weather=clock?.weather||worldState?.weather||fallbackWeather||'clear';
    const district=resolvePhoneDistrictId();
    const dayOfWeek=nowDate.getDay();
    const lang=(typeof getLocale==='function'?getLocale():'zh-CN')==='en'?'en':'zh';
    const sig=`${Math.round(hour*60)}|${weather}|${district}|${dayOfWeek}|${lang}`;
    if(!force&&sig===phoneLifeFeedSig&&phoneLifeFeedEl?.isConnected)return;
    phoneLifeFeedSig=sig;
    const feed=buildFeed({hour,weather,district,dayOfWeek});
    const transit=estimateTransit({hour,weather,district});
    if(!phoneLifeFeedEl){
      phoneLifeFeedEl=document.createElement('section');
      phoneLifeFeedEl.id='phone-life-feed';
      phoneLifeFeedEl.className='phone-life-feed';
    }
    phoneLifeFeedEl.setAttribute('aria-label',lang==='en'?'Changsha life feed and nearby transit':'长沙此刻生活情报与附近出行');
    const dock=home.querySelector('.phone-dock');
    if(phoneLifeFeedEl.parentElement!==home){
      if(dock)home.insertBefore(phoneLifeFeedEl,dock);
      else home.append(phoneLifeFeedEl);
    }
    const makeEl=(tag,cls,text)=>{
      const el=document.createElement(tag);
      if(cls)el.className=cls;
      if(text!==undefined&&text!==null)el.textContent=String(text);
      return el;
    };
    const lifeCard=makeEl('article','phone-life-card');
    lifeCard.dataset.phoneLifeCard='life';
    lifeCard.dataset.weather=feed.meta.weather;
    lifeCard.dataset.district=feed.meta.district;
    const lifeHead=makeEl('header','phone-life-card-head');
    lifeHead.append(
      makeEl('h3','phone-life-card-title',lang==='en'?'Changsha Now':'长沙此刻'),
      makeEl('span','phone-life-card-meta',`${feed.meta.districtName[lang]} · ${feed.meta.timeText}`),
    );
    const lifeSummary=makeEl('p','phone-life-summary',feed.comfort.summary[lang]);
    const lifeTip=makeEl('p','phone-life-tip',feed.comfort.travelTip[lang]);
    const lifeWaterfront=makeEl('p','phone-life-waterfront',feed.waterfrontSchedule.headline[lang]);
    const lifeList=makeEl('ul','phone-life-list');
    for(const item of (feed.localWordOfMouth??[]).slice(0,2)){
      const li=makeEl('li','phone-life-item');
      li.dataset.lifeItem=item.id;
      const waitTxt=lang==='en'?`~${item.waitMinutes}m`:`约等${item.waitMinutes}分`;
      li.textContent=lang==='en'
        ?`${item.spotName.en} ${item.itemName.en} · ¥${item.priceYuan} · ${waitTxt}`
        :`${item.spotName.zh}${item.itemName.zh} · ¥${item.priceYuan} · ${waitTxt}`;
      lifeList.append(li);
    }
    lifeCard.append(lifeHead,lifeSummary,lifeTip,lifeWaterfront,lifeList);

    const transitCard=makeEl('article','phone-life-card');
    transitCard.dataset.phoneLifeCard='transit';
    transitCard.dataset.period=transit.period;
    const periodLabel=transit.allRailClosed
      ?(lang==='en'?'Closed':'夜间收班')
      :transit.period==='peak'
        ?(lang==='en'?'Peak':'高峰加密')
        :transit.period==='late-service'
          ?(lang==='en'?'Late':'末班前')
          :(lang==='en'?'Regular':'常态运营');
    const transitHead=makeEl('header','phone-life-card-head');
    transitHead.append(
      makeEl('h3','phone-life-card-title',lang==='en'?'Nearby Transit':'附近实时到站'),
      makeEl('span','phone-life-card-meta',periodLabel),
    );
    const transitList=makeEl('ul','phone-life-transit-list');
    const featured=[...(transit.metro??[]).slice(0,2),...(transit.bus??[]).slice(0,1)];
    for(const svc of featured){
      const li=makeEl('li','phone-life-transit-row');
      li.dataset.transitMode=svc.mode;
      li.dataset.inService=String(Boolean(svc.inService));
      const lineRow=makeEl('div','phone-life-transit-line');
      lineRow.append(
        makeEl('strong','',svc.name[lang]),
        makeEl('span','phone-life-transit-stop',(svc.station||svc.stop)?.[lang]??''),
      );
      const statusRow=makeEl('span','phone-life-transit-status',svc.statusText[lang]);
      li.append(lineRow,statusRow);
      transitList.append(li);
    }
    transitCard.append(transitHead,transitList);
    if(transit.fallbackAdvice?.[lang]){
      transitCard.append(makeEl('p','phone-life-fallback',transit.fallbackAdvice[lang]));
    }
    phoneLifeFeedEl.replaceChildren(lifeCard,transitCard);
  };
  if(typeof MutationObserver==='function'){
    const lifeObserver=new MutationObserver(()=>{
      if(shell.open&&!home.hidden)syncPhoneLifeFeed();
    });
    const timeEl=$('phone-time'),weatherEl=$('phone-weather');
    if(timeEl)lifeObserver.observe(timeEl,{childList:true,characterData:true,subtree:true});
    if(weatherEl)lifeObserver.observe(weatherEl,{childList:true,characterData:true,subtree:true});
    if(document.documentElement)lifeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  }
  syncPhoneApps=(changed=false)=>{
    const state=phoneOS.getState();
    const split=resolveSplitViewState(state.phoneId,state);
    foldButton.hidden=!split.ok;
    foldButton.textContent=t(split.unfolded?'合起单屏':'展开双屏');
    foldButton.setAttribute('aria-pressed',String(Boolean(split.unfolded)));
    if(!shell.open)return;
    if(changed&&(shell.hasAttribute('data-phone-split')||state.activeAppId==='album')){
      renderPhonePanes();
    }else{
      const wallet=content.querySelector('[data-phone-pane-app="wallet"]');
      if(wallet)economyUi?.renderPhoneWallet(wallet);
    }
    syncPhoneLifeFeed(changed);
  };
  listen(foldButton,'click',()=>{
    const state=phoneOS.getState();
    if(!resolveSplitViewState(state.phoneId,state).ok)return;
    renderPhoneModels=undefined;
    taxiPhoneRefresh=undefined;
    phoneOS.setUnfolded(!state.unfolded);
    if(!state.unfolded){
      const primary=splitApps.includes(state.activeAppId)?state.activeAppId:'map';
      phoneOS.openSplitView(primary,primary==='car-dealer'?'map':'car-dealer');
    }
    renderPhonePanes();
    syncPhoneApps();
    foldButton.focus();
  });
  listen(toggle,'click',()=>{
    if(!shell.open)return;
    if(session.panel)closePanels();
    toastEpoch+=1;
    clearToast();
    overlays?.open(shell.id,{layer:'modal',element:shell,restoreFocusEl:toggle,onClose:closePhone,
      resolveFinalFocus:typeof explorationFocusTarget==='function'?explorationFocusTarget:undefined});
    syncModalOverlay();
    phoneOS.expand();
    syncPhoneStatus();
    syncPhoneApps();
    if(typeof syncPhoneLifeFeed==='function')syncPhoneLifeFeed(true);
  });
  listen(shell,'close',()=>{
    if(shell.open)return;
    if(typeof clearSharedRideMeterTimer==='function')clearSharedRideMeterTimer();
    dismissDeliveryCompletedBanner();
    overlays?.close(shell.id);
    syncModalOverlay();
    phoneOS.collapse();
    phoneOS.setUnfolded(false);
    phoneOS.goHome();
    shell.removeAttribute('data-phone-split');
    shell.removeAttribute('data-phone-tabs');
    renderPhoneModels=undefined;
    taxiPhoneRefresh=undefined;
    driverPhoneRefresh=undefined;
    if(explorationVisible()&&!graphicsPaused&&!appSuspended){
      if(scooterSession){
        scooterSession.sampleDelivery?.();
        const advGen=deliveryNavGen;
        const adv=scooterSession.advanceDelivery?.();
        if(adv&&typeof adv.then==='function'){
          void adv.then(result=>{
            if(advGen!==deliveryNavGen)return;
            if(result&&result.code!==economyCodes.INVALID_RIDE_EVIDENCE){
              deliveryFeedback=result.ok?undefined:{errorCode:result.code};
            }
            hud?.syncRideHud?.({...world?.getTravelState?.(),photoMode:!explorationVisible()});
          });
        }
        hud?.syncRideHud?.({...world?.getTravelState?.(),photoMode:!explorationVisible()});
      }
      if(world){lastStreetHud=performance.now();syncStreetPlay();}
    }
  });
  listen(window,'resize',()=>{
    const next=resolvePhoneLayoutMode({width:window.innerWidth,height:window.innerHeight});
    if(shell.open&&shell.hasAttribute('data-phone-split')&&next!==layoutMode)renderPhonePanes();
  });
  // The HUD shows the desktop for both buttons, even with a split route on the stack.
  const returnToPhoneHome=()=>{
    clearSharedRideMeterTimer();
    dismissDeliveryCompletedBanner();
    phoneOS.goHome();
    phoneOS.setUnfolded(false);
    shell.removeAttribute('data-phone-split');
    shell.removeAttribute('data-phone-tabs');
    renderPhoneModels=undefined;
    taxiPhoneRefresh=undefined;
    driverPhoneRefresh=undefined;
    syncPhoneApps();
    syncPhoneLifeFeed(true,true);
  };
  listen($('phone-back-button'),'click',returnToPhoneHome);
  listen($('phone-home-button'),'click',returnToPhoneHome);
  listen(window,'keydown',event=>{
    if(event.code!=='Tab'||event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    if(shell.open||!explorationVisible()||event.target?.closest?.('input, select, textarea, [contenteditable]'))return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(event.repeat)return;
    toggle.click();
  },{capture:true});
  const openGarageFromPhone=()=>{
    clearSharedRideMeterTimer();
    if(shell.open)shell.close();
    if(typeof overlays!=='undefined'&&typeof overlays?.close==='function')overlays.close(shell.id);
    if(typeof showPanel==='function')showPanel('shop-panel',toggle);
    if(typeof attachPhoneReturn==='function')attachPhoneReturn(toggle);
    const garageRevision=panelRevision;
    const shopEl=$('shop-panel');
    if(shopEl&&typeof overlays!=='undefined'&&typeof overlays?.open==='function'){
      overlays.close('garage-phone-return');
      let cleanupObserver=null;
      const stopObserver=()=>{cleanupObserver?.disconnect();cleanupObserver=null;};
      overlays.open('garage-phone-return',{layer:'modal',element:shopEl,onClose:()=>{
        stopObserver();
        if(session.panel!=='shop-panel'||panelRevision!==garageRevision)return;
        if(typeof closePanels==='function')closePanels();
        toggle.click();
      }});
      if(typeof MutationObserver==='function'){
        cleanupObserver=new MutationObserver(()=>{
          if(shopEl.hidden||session.panel!=='shop-panel'||panelRevision!==garageRevision){
            stopObserver();
            overlays.close('garage-phone-return');
          }
        });
        cleanupObserver.observe(shopEl,{attributes:true,attributeFilter:['hidden']});
      }
    }
    requestAnimationFrame(()=>{
      if(session.panel!=='shop-panel'||panelRevision!==garageRevision)return;
      const picker=document.querySelector('#vehicle-picker');
      picker?.scrollIntoView({block:'start'});
      const heading=picker?.querySelector('h3, h2')??picker;
      if(heading&&typeof heading.focus==='function'){
        if(!heading.hasAttribute('tabindex'))heading.setAttribute('tabindex','-1');
        heading.focus({preventScroll:true});
      }
    });
  };
  const findNearestCarDealership=(position=world?.getTravelState?.())=>{
    const carShops=RENTAL_SHOPS.filter(shop=>shop.supportedCategories.some(cat=>cat==='car'||cat==='luxury'));
    if(!carShops.length)return null;
    if(!Number.isFinite(position?.x)||!Number.isFinite(position?.z))return carShops[0];
    return carShops.reduce((best,shop)=>
      Math.hypot(position.x-shop.x,position.z-shop.z)<Math.hypot(position.x-best.x,position.z-best.z)?shop:best,
      carShops[0]);
  };
  const navigateToCarDealership=()=>{
    const shop=findNearestCarDealership();
    if(!shop)return null;
    clearSharedRideMeterTimer();
    if(shell.open)shell.close();
    if(typeof overlays!=='undefined'&&typeof overlays?.close==='function')overlays.close(shell.id);
    locateEconomyShop({id:shop.anchorId,name:shop.name});
    return shop;
  };
  listen(shell,'phone-app-open',event=>{
    const {appId,content,closePhone}=event.detail;
    if(!Object.hasOwn(PHONE_APPS,appId))return;
    dismissDeliveryCompletedBanner();
    const phoneStateBefore=phoneOS.getState();
    const inSplitView=Boolean(resolveSplitViewState(phoneStateBefore.phoneId,phoneStateBefore).splitView);
    if(appId==='garage'){
      event.preventDefault();
      openGarageFromPhone();
      return;
    }
    if((appId==='map'&&!inSplitView)||['friends','bag'].includes(appId)){
      event.preventDefault();
      clearSharedRideMeterTimer();
      closePhone();
      // Native close events are queued. Retire the phone overlay before panel focus.
      if(typeof overlays!=='undefined'&&typeof overlays?.close==='function')overlays.close(shell.id);
      if(appId==='map'){
        if(typeof openMap==='function')void openMap(null,toggle);
      }else{
        // Friends may route to LAN or online play depending on the host.
        $(appId==='friends'?'friends-button':'inventory-button')?.click();
      }
      if(typeof attachPhoneReturn==='function')attachPhoneReturn(toggle);
      return;
    }
    phoneOS.openApp(appId);
    clearSharedRideMeterTimer();
    renderPhoneModels=undefined;
    taxiPhoneRefresh=undefined;
    if(splitApps.includes(appId)||appId==='album'){
      event.preventDefault();
      renderPhonePanes();
      title.focus();
      return;
    }
    if(!['shared-ride','taxi','settings'].includes(appId))return;
    event.preventDefault();
    $('phone-home').hidden=true;
    $('phone-app-view').hidden=false;
    $('phone-app-title').textContent=t(PHONE_APPS[appId].name);
    $('phone-app-title').focus();

    if(appId==='shared-ride'){
      let sharedRideRefreshSeq=0;
      let sharedRideQueryToken=0;
      let sharedRideSelectedKind=(()=>{
        const sel=scooterSession?.view?.()?.selected;
        return sel==='ebike'||sel==='shared-ebike'?'shared-ebike':'shared-bike';
      })();
      const renderSharedRide=(refreshSeq=0,expectedToken=++sharedRideQueryToken)=>{
        if(expectedToken!==sharedRideQueryToken)return;
        const mode=sharedRideSelectedKind;
        const current=()=>expectedToken===sharedRideQueryToken&&mode===sharedRideSelectedKind&&shell.open&&sheet.isConnected;
        const scanned=world.getSharedRideCandidate(mode,null);
        const hasMountable=Boolean(scanned);
        const nearestVehicle=hasMountable?null:world.getNearestVehicle(undefined,mode);
        const candidate=scanned??(nearestVehicle?{nearestVehicle}:null);
        const mobility=world.getTravelState?.()?.mobility??world.getState?.()?.mobility??null;
        const sharedRide=phoneEconomy?.sharedRide??null;
        const activeRideId=sharedRide?.rideId??null;
        const nowMs=Date.now();
        const onPark=()=>{
          if(!current())return;
          const liveMobility=world.getTravelState?.()?.mobility??world.getState?.()?.mobility;
          const liveRide=phoneEconomy?.sharedRide;
          if(!liveRide||!activeRideId||liveRide.rideId!==activeRideId){
            toast(t('当前没有进行中的共享骑行订单。'));
            return;
          }
          if(sharedTransition)return;
          if(liveMobility?.mode&&liveMobility.mode!=='walk'){
            clearSharedRideMeterTimer();
            closePhone();
            void toggleRide();
            return;
          }
          if(sharedEndAt===undefined)sharedEndAt=Date.now();
          clearSharedRideMeterTimer();
          closePhone();
          sharedTransition=reportScooterResult(settleSharedScooter(liveRide,sharedEndAt))
            .finally(()=>{sharedTransition=undefined;});
        };
        const balance=Number.isFinite(phoneEconomy?.balance)?phoneEconomy.balance:null;
        const worldHydrated=typeof world.isSpawnChunkHydrated==='function'?world.isSpawnChunkHydrated()===true:true;
        const loaded=worldHydrated&&typeof world.getStreetPlayState==='function'&&typeof world.getNearestVehicle==='function';
        const trackingNearest=Boolean(route?.reachable&&String(route?.poiId??'').startsWith('shared-dock:'));
        const sheet=buildSharedRideSheet(document,{
          candidate,
          nearShop:nearVehicleShop(),
          selected:sharedRideSelectedKind,
          mobility,
          sharedRide,
          nowMs,
          busy:Boolean(sharedTransition),
          loaded,
          balance,
          refreshSeq,
          trackingNearest,
          onSelectVehicle:kind=>{
            if(!current())return;
            sharedRideSelectedKind=kind==='shared-ebike'?'shared-ebike':'shared-bike';
            clearSharedRideMeterTimer();
            renderSharedRide(++sharedRideRefreshSeq,++sharedRideQueryToken);
          },
          onTrackNearest:dock=>{
            if(!current())return;
            const x=dock?.x??dock?.world?.x,z=dock?.z??dock?.world?.z;
            if(!Number.isFinite(x)||!Number.isFinite(z)){
              toast(t('附近停放点坐标暂不可用。'));
              return;
            }
            const trace={
              dockId:dock.id??`${Math.round(x)}_${Math.round(z)}`,
              x,z,
              label:dock.label||dock.name||'最近共享车停放点',
              interactionRadius:dock.interactionRadius??dock.radius??null,
              panelRevisionBefore:panelRevision,
              routePlanRequestBefore:routePlanRequest,
              phoneOpenBefore:Boolean(shell?.open),
              panelRevisionAfterClose:null,
              outcome:'pending',
              invalidationReason:null,
            };
            clearSharedRideMeterTimer();
            overlays?.close?.(shell.id);
            closePhone();
            syncModalOverlay();
            trace.panelRevisionAfterClose=panelRevision;
            if(typeof window!=='undefined')window.__r14SharedTrackTrace=trace;
            const dockPoi={
              id:`shared-dock:${trace.dockId}`,
              name:trace.label,
              world:{x,z},
              interactionRadius:dock.interactionRadius??dock.radius,
              streetAnchor:true,
              sharedDockTrack:true,vehicleKind:mode,dockId:trace.dockId,
            };
            void Promise.resolve(planRoute(dockPoi,{track:false,closePanel:false,walk:true,streetAnchor:true,forceWalk:true}))
              .then(res=>{
                if(res?.reachable){
                  trace.outcome='tracking';
                }else{
                  trace.outcome='failed';
                  trace.invalidationReason=res?.reason??'cancelled-or-unreachable';
                }
              })
              .catch(err=>{
                trace.outcome='error';
                trace.invalidationReason=err?.message??'plan-error';
              });
          },
          onPark,
          t,
          onRide:vehicle=>{
            if(!current()||!vehicle?.shared)return;
            clearSharedRideMeterTimer();closePhone();void toggleRide(mode,vehicle.dockId??vehicle.id);
          },
          onRefresh:()=>{if(!current())return;clearSharedRideMeterTimer();renderSharedRide(++sharedRideRefreshSeq,++sharedRideQueryToken);},
          onDealerPickup:()=>{clearSharedRideMeterTimer();closePhone();void dealerPickup();},
        });
        content.replaceChildren(sheet);
        if(activeRideId&&typeof mobilitySheetUi.updateSharedRideMeter==='function'){
          const refreshSharedRideMeter=()=>{
            if(!current())return;
            if(typeof document!=='undefined'&&document.hidden)return;
            const activeRide=phoneEconomy?.sharedRide;
            if(!activeRide||activeRide.rideId!==activeRideId){clearSharedRideMeterTimer();return;}
            mobilitySheetUi.updateSharedRideMeter(sheet,{sharedRide:activeRide,nowMs:Date.now()});
          };
          sharedRideMeterRefresh=refreshSharedRideMeter;
          sharedRideMeterTimer=setInterval(refreshSharedRideMeter,1000);
        }else if(!hasMountable&&nearestVehicle&&typeof mobilitySheetUi.formatNearestDockText==='function'){
          const refreshNearestDock=()=>{
            if(!current())return;
            if(typeof document!=='undefined'&&document.hidden)return;
            if(phoneEconomy?.sharedRide){clearSharedRideMeterTimer();return;}
            const dirEl=sheet.querySelector?.('[data-shared-ride-direction]');
            if(!dirEl){clearSharedRideMeterTimer();return;}
            const nextNearest=world.getNearestVehicle(undefined,mode);
            if(!nextNearest||!Number.isFinite(nextNearest.distance))return;
            const nextText=mobilitySheetUi.formatNearestDockText(nextNearest,t);
            if(dirEl.textContent!==nextText)dirEl.textContent=nextText;
          };
          sharedRideMeterRefresh=refreshNearestDock;
          sharedRideMeterTimer=setInterval(refreshNearestDock,500);
        }
      };
      renderSharedRide();
      return;
    }

    if(appId==='taxi'){
      const start=world.getTravelState(),hour=world.getClockState({roaming:true}).hour;
      const distanceTo=point=>Math.hypot(point.x-start.x,point.z-start.z);
      const buildDestinations=(query='')=>{
        if(typeof _gameHudMod?.buildTaxiDestinationList==='function'){
          return _gameHudMod.buildTaxiDestinationList({
            start,route:route?.requestPoi?.deliveryTargetKind&&!taxiDefaultDeliveryRunId?null:route,
            pois,minNearbyMeters:120,maxServiceMeters:4200,maxNearby:12,query,
          });
        }
        const mapped=route?.destination?.world??route?.requestPoi?.world;
        const nearby=pois.filter(p=>p.world&&distanceTo(p.world)>120&&distanceTo(p.world)<4200)
          .sort((a,b)=>distanceTo(a.world)-distanceTo(b.world)).slice(0,12);
        return [...(mapped&&distanceTo(mapped)<4200?[{world:mapped,name:route.requestPoi?.name??'地图目的地'}]:[]),...nearby];
      };
      let destinations=buildDestinations();
      content.innerHTML=`
        <label>${escapeHtml(t('搜索目的地'))}<input type="search" data-taxi-search placeholder="${escapeHtml(t('搜索坡子街、橘子洲、岳麓书院…'))}"></label>
        <label>${escapeHtml(t('目的地'))}<select data-taxi-destination>
          ${destinations.map((poi,index)=>`<option value="${index}">${escapeHtml(t(poi.name))}${poi.outOfServiceRange?`（${escapeHtml(t('超范围'))}）`:''}</option>`).join('')}
        </select></label>
        <p class="quiet" data-taxi-range-note hidden role="status"></p>
        <label>${escapeHtml(t('车型'))}<select data-taxi-tier>
          ${Object.entries(TAXI_PHONE_TIERS).map(([tier,label])=>`<option value="${tier}">${escapeHtml(t(label))}</option>`).join('')}
        </select></label>
        <div data-taxi-sheet></div><div data-taxi-extra></div>
        <button type="button" data-taxi-map>${escapeHtml(t('在地图上查看目的地'))}</button>`;
      const passenger=document.createElement('section'),driver=document.createElement('section');
      passenger.append(...content.childNodes);
      const tabs=document.createElement('div');
      tabs.className='phone-screen-tabs';
      const initialTab=phoneOS.getAppState('taxi').filters.tab;
      function selectTaxiTab(tab){
        passenger.hidden=tab==='driver';
        driver.hidden=!passenger.hidden;
        phoneOS.setAppState('taxi',{filters:{tab}});
        for(const [index,button] of [...tabs.children].entries())button.setAttribute('aria-pressed',String(index===Number(passenger.hidden)));
        if(tab==='driver'){
          if(!driverOrders.length&&!driverLoading&&!driverError)void loadDriverOrders();
          driverPhoneRefresh?.();
        }
      }
      addButton(tabs,'乘客叫车',()=>selectTaxiTab('passenger'));
      addButton(tabs,'司机接单',()=>selectTaxiTab('driver'));
      content.append(tabs,passenger,driver);
      driverPhoneRefresh=()=>{
        if(driver.hidden||!driver.isConnected)return;
        const current=driverSession?.snapshot(),pose=world.getTravelState();
        const active=activities?.getSnapshot().mode==='driver_job';
        const available=driverOrders.filter(order=>order.expiresAt>Date.now());
        const entitlement=driverEntitlement();
        const eligibility=getDriverVehicleEligibility(entitlement.kind,entitlement);
        const status=driverError?formatEconomyError(driverError):driverJobLine(current,pose);
        const signature=JSON.stringify([available.map(order=>order.orderId),active,status,
          driverLoading,eligibility.tiers,friendsPanel?.joined(),getLocale()]);
        if(driver.dataset.signature===signature)return;
        driver.dataset.signature=signature;
        const line=document.createElement('p');
        line.setAttribute('role','status');
        const ineligibleHint=localizedText({
          zh:'需驾驶自有四轮汽车（出租车、经济快车、舒适专车、豪华商务；步行、两轮车与普通租车不可接单），请前往实体车行购车。',
          en:'Drive an owned 4-wheel car (Taxi, Economy, Comfort, or Luxury; walking, two-wheelers, and standard rentals are ineligible). Visit a car dealership to buy one.',
        });
        const eligibleHint=eligibility.ok
          ?localizedText({
            zh:`当前车辆可接单（${eligibility.tiers.map(tier=>t(TAXI_PHONE_TIERS[tier]??'经济快车')).join(' / ')}）。`,
            en:`Current vehicle eligible (${eligibility.tiers.map(tier=>({taxi:'Taxi',economy:'Economy',comfort:'Comfort',luxury:'Luxury'}[tier]??tier)).join(' / ')}).`,
          })
          :ineligibleHint;
        line.textContent=status||(driverLoading?t('正在寻找附近订单…'):eligibleHint);
        driver.replaceChildren(line);
        if(active){
          if(['pickup','onboard','driving'].includes(current.status))addButton(driver,'取消司机订单',()=>{
            if(driverSession.cancel().ok)finishDriverActivity();
          });
          return;
        }
        if(!eligibility.ok){
          const guideBtn=document.createElement('button');
          guideBtn.type='button';
          guideBtn.className='secondary';
          guideBtn.dataset.driverDealershipGuide='true';
          guideBtn.textContent=localizedText({zh:'导航前往车行购车',en:'Navigate to Car Dealership'});
          guideBtn.onclick=()=>navigateToCarDealership();
          driver.append(guideBtn);
        }
        addButton(driver,'刷新附近订单',()=>void loadDriverOrders());
        driver.lastElementChild.disabled=Boolean(driverLoading);
        for(const order of available){
          const card=document.createElement('article');
          card.className='economy-card';
          const name=document.createElement('strong');
          name.textContent=`${t(order.name)} · ${t(TAXI_PHONE_TIERS[order.tier]??'经济快车')}`;
          const quote=document.createElement('span');
          quote.textContent=`${t('预计车费')} ${formatCoins(quoteTaxiFare({
            tier:order.tier,hour:order.hour,distanceMeters:order.estimatedDistanceM,
          }))}`;
          card.append(name,quote);
          addButton(card,'接单',()=>acceptDriverOrder(order,closePhone));
          card.lastElementChild.disabled=!eligibility.tiers?.includes(order.tier)||Boolean(friendsPanel?.joined());
          driver.append(card);
        }
      };
      selectTaxiTab(initialTab==='driver'?'driver':'passenger');
      const find=attr=>passenger.querySelector(`[data-taxi-${attr}]`);
      const tier=find('tier'),destination=find('destination'),searchInput=find('search'),rangeNote=find('range-note'),sheetHost=find('sheet'),extraHost=find('extra');
      const refillDestinations=(query='')=>{
        destinations=buildDestinations(query);
        destination.innerHTML=destinations.map((poi,index)=>`<option value="${index}">${escapeHtml(t(poi.name))}${poi.outOfServiceRange?`（${escapeHtml(t('超范围'))}）`:''}</option>`).join('');
      };
      if(searchInput)searchInput.oninput=()=>{refillDestinations(searchInput.value);taxiPhoneRefresh?.();};
      taxiPhoneRefresh=()=>{
        const state=taxiDisplay();
        const {line,buttons}=taxiRideControls(state);
        const selectedDest=destinations[Number(destination.value)]??null;
        const outOfRange=Boolean(selectedDest?.outOfServiceRange);
        if(rangeNote){
          rangeNote.hidden=!outOfRange;
          rangeNote.textContent=outOfRange?(selectedDest.outOfRangeReason||t('目的地超出当前打车服务范围。')):'';
        }
        const estimate=quoteTaxiFare({tier:tier.value,hour,distanceMeters:0});
        const active=['dispatching','arriving','boarding','riding'].includes(state?.status);
        const disabled=!selectedDest||outOfRange||taxiPlanning||Boolean(taxiReceipt)||active;
        const quote=Number.isFinite(state?.fareYuan)&&state?.status==='riding'
          ?{startFare:estimate,fareYuan:state.fareYuan,distanceMeters:Number.isFinite(state.distanceKm)?Math.round(state.distanceKm*1000):undefined}
          :{startFare:estimate};
        const sheetState={
          status:state?.status??'idle',
          line:line||(outOfRange?selectedDest.outOfRangeReason:(taxiPreflightState?.reason??'')),
          preflightStatus:taxiPreflightState?.status??(outOfRange?'unreachable':undefined),
          tierLabel:t(TAXI_PHONE_TIERS[tier.value]??'经济快车'),
          fareYuan:Number.isFinite(state?.fareYuan)?state.fareYuan:undefined,
          disabled,
          cancellable:buttons.some(button=>button.action==='taxi-cancel'),
        };
        const sheetBalance=Number.isFinite(phoneEconomy?.balance)?phoneEconomy.balance:null;
        const serviceAvailable=Boolean(selectedDest&&!outOfRange&&!taxiReceipt&&taxiPreflightState?.status!=='pickup-unavailable');
        const sheetSignature=JSON.stringify([sheetState,quote,sheetBalance,serviceAvailable,getLocale()]);
        if(sheetHost.dataset.signature!==sheetSignature){
          sheetHost.dataset.signature=sheetSignature;
          sheetHost.replaceChildren(buildTaxiSheet(document,{
            quote,state:sheetState,balance:sheetBalance,serviceAvailable,t,formatCoins,
            onRequest:()=>{if(selectedDest&&!outOfRange)void callTaxi(tier.value,selectedDest.world);},
            onCancel:()=>{taxiAction('taxi-cancel');taxiPhoneRefresh?.();},
            onOpenDelivery:()=>{
              if(phoneOS){
                phoneOS.openApp('delivery');
                syncPhoneApps?.();
              }else{
                closePhone?.();
              }
            },
          }));
        }
        tier.disabled=destination.disabled=Boolean(taxiPlanning||Boolean(taxiReceipt)||active);
        const extra=buttons.filter(button=>button.action!=='taxi-cancel');
        const extraSignature=JSON.stringify(extra);
        if(extraHost.dataset.signature!==extraSignature){
          extraHost.dataset.signature=extraSignature;
          extraHost.replaceChildren(...extra.map(({action,label})=>{
            const button=document.createElement('button');
            button.type='button';button.textContent=label;
            button.onclick=()=>{
              taxiAction(action);
              if(action==='taxi-board'&&taxiSession?.snapshot().status==='riding')closePhone();
              taxiPhoneRefresh?.();
            };
            return button;
          }));
        }
      };
      tier.onchange=destination.onchange=()=>taxiPhoneRefresh?.();
      find('map').onclick=()=>{closePhone();void openMap();};
      taxiPhoneRefresh();
      return;
    }

    const settingsPane=document.createElement('section');
    const soundBtn=document.createElement('button');
    soundBtn.type='button';
    soundBtn.id='phone-sound-button';
    soundBtn.onclick=()=>$('hud-sound-button')?.click();
    const settings=document.createElement('button');
    settings.type='button';settings.dataset.phoneAction='game-settings';settings.textContent=t('打开完整游戏设置');
    settings.onclick=()=>{
      if(typeof closePhone==='function')closePhone();
      // Native dialog close events are queued. Retire its overlay before opening settings.
      if(typeof overlays!=='undefined'&&typeof overlays?.close==='function')overlays.close(shell.id);
      if(typeof showPanel==='function')showPanel('settings-panel',toggle);
    };
    const recoverBtn=document.createElement('button');
    recoverBtn.type='button';
    recoverBtn.className='secondary';
    recoverBtn.textContent=t('安全脱困（回到附近安全地面）');
    const recoverStatus=document.createElement('p');
    recoverStatus.className='quiet';
    recoverStatus.setAttribute('role','status');
    recoverStatus.hidden=true;
    recoverBtn.onclick=()=>{
      triggerNearbyRecovery({closeOrigin:closePhone,statusEl:recoverStatus});
    };
    const controlsHint=document.createElement('p');
    controlsHint.className='quiet';
    controlsHint.textContent=t('画质、音量与操控键位可在完整游戏设置中调整。');
    settingsPane.append(soundBtn,recoverBtn,recoverStatus,settings,controlsHint);
    const modelsPane=document.createElement('section');
    const models=document.createElement('div'),status=document.createElement('p');
    status.setAttribute('role','status');
    modelsPane.append(models,status);
    const settingsTabs=document.createElement('div');
    settingsTabs.className='phone-screen-tabs';
    const selectSettingsTab=tab=>{
      const showModels=tab==='models';
      settingsPane.hidden=showModels;
      modelsPane.hidden=!showModels;
      phoneOS.setAppState('settings',{filters:{tab}});
      for(const [index,btn] of [...settingsTabs.children].entries()){
        btn.setAttribute('aria-pressed',String(index===Number(showModels)));
      }
    };
    const gameTabBtn=document.createElement('button');
    gameTabBtn.type='button';gameTabBtn.textContent=t('游戏设置');
    gameTabBtn.onclick=()=>selectSettingsTab('game');
    const modelsTabBtn=document.createElement('button');
    modelsTabBtn.type='button';modelsTabBtn.textContent=t('更换手机');
    modelsTabBtn.onclick=()=>selectSettingsTab('models');
    settingsTabs.append(gameTabBtn,modelsTabBtn);
    content.replaceChildren(settingsTabs,settingsPane,modelsPane);
    if(typeof syncAudioControlElements==='function')syncAudioControlElements(document,audio);
    selectSettingsTab(phoneOS.getAppState('settings').filters.tab==='models'?'models':'game');
    let pending=false;
    renderPhoneModels=()=>{
      const {phoneId}=phoneOS.getState();
      models.innerHTML=Object.values(PHONE_CATALOG).map(phone=>{
        const owned=phone.id===STARTER_PHONE_ID||phoneEconomy?.inventory?.[phone.id]>0;
        const current=phone.id===phoneId;
        return `<div class="economy-card">
          <strong>${escapeHtml(t(phone.name))}</strong>
          <small>${escapeHtml(t(phoneDetails[phone.id]??'基础直屏'))}</small>
          <button type="button" data-phone-model="${phone.id}" ${current||!phoneEconomy||pending?'disabled':''}>
            ${escapeHtml(current?t('当前使用'):owned?t('切换'):`${t('购买')} · ${formatCoins(phone.price)}`)}
          </button></div>`;
      }).join('');
    };
    models.onclick=async event=>{
      const button=event.target.closest('[data-phone-model]');
      if(!button||pending||!phoneEconomy)return;
      const sku=button.dataset.phoneModel,owned=sku===STARTER_PHONE_ID||phoneEconomy.inventory[sku]>0;
      pending=true;
      renderPhoneModels?.();
      try{
        const result=await commitEconomyAction(owned?'equip':'purchase',{sku,quantity:1});
        status.textContent=result.ok?(owned?t('已切换手机'):t('购买成功，可切换使用')):formatEconomyError(result.code);
      }finally{
        pending=false;
        renderPhoneModels?.();
        models.querySelector(`[data-phone-model="${sku}"]:not(:disabled)`)?.focus();
      }
    };
    renderPhoneModels();
  });
}
function restoreFishingLoadout(snapshot){
  const loadout=snapshot.fishingLoadout??DEFAULT_FISHING_LOADOUT;
  if(fishingLoadout?.rodSku===loadout.rodSku&&fishingLoadout?.baitSku===loadout.baitSku)return;
  fishingLoadout=loadout;
  world.setFishingLoadout?.(loadout);
}
async function commitFishingAction(method,request={}){
  if(!scooterSession||economyDisposed)return economyResult(economyCodes.STORE_CLOSED);
  const activity=activities?.getSnapshot();
  const locks=activity?.mode==='fishing'&&['beginFishingCast','keepCatch','releaseCatch'].includes(method)
    ? activities.setSettling(true,{...activity,actionKinds:['board','quick_travel','shortcut','switch_network']}).ok:false;
  const result=await scooterSession.commit(store=>{
    if(method==='sellCatch'&&!economyLocationContext().atFishMarket)return economyResult('fish_market_required');
    if(method==='purchase'&&!economyLocationContext().atShop)return economyResult('shop_required');
    if(method==='beginFishingCast')request={...request,requirePaidGear:true};
    if(method==='selectFishingGear'){
      const {sku,rodSku,baitSku}=request;
      const loadout=fishingLoadout??DEFAULT_FISHING_LOADOUT;
      request={
        rodSku:rodSku??(PRODUCTS[sku]?.kind==='fishing-rod'?sku:loadout.rodSku),
        baitSku:baitSku??(PRODUCTS[sku]?.kind==='fishing-bait'?sku:loadout.baitSku),
        operationId:request.operationId??newEconomyOperationId(),
      };
    }
    if(method==='purchase'||method==='sellCatch'){
      request={...request,pricingContext:economyPricingContext()};
      if(method==='sellCatch'&&world.getFishMarketPricing){
        request.pricingContext={...request.pricingContext,...world.getFishMarketPricing()};
      }
    }
    return store[method](request);
  }).finally(()=>{if(locks)activities.setSettling(false,activity);});
  if(!result.ok&&!economyDisposed&&!document.hidden){
    const missingGear=method==='beginFishingCast'&&result.code===economyCodes.INSUFFICIENT_STOCK;
    toast(missingGear
      ? localizedText({zh:'请先租购鱼竿和鱼饵，再到江边抛竿。',en:'Rent or buy a rod and bait before casting.'})
      : formatEconomyError(result.code));
    if(missingGear&&explorationVisible()){
      showPanel('shop-panel');
      void economyUi?.handleAction?.('open-fishing-gear');
    }
  }
  return result;
}
async function commitEconomyAction(method,request){
  const {sku,target}=request;
  const kind=PRODUCTS[sku]?.kind;
  if(kind==='phone'){
    const action=method==='use'?'equip':method;
    return reportScooterResult(scooterSession.commit(store=>{
      if(action==='purchase'&&!economyLocationContext().atShop)return economyResult('shop_required');
      return store[action]({...request,operationId:newEconomyOperationId()});
    },`phone:${sku}`));
  }
  if(['vehicle','vehicle-part','vehicle-rental'].includes(kind)){
    if(method==='purchase')return dealerTransaction(sku,()=>scooterSession.writeVehicle('purchase',request),kind==='vehicle');
    if(method==='equip'&&kind==='vehicle-part')return scooterSession.writeVehicle('equipVehiclePart',request);
    return economyResult(economyCodes.NOT_USABLE);
  }
  if(kind==='fishing-rod'||kind==='fishing-bait'){
    if(method==='equip')return commitFishingAction('selectFishingGear',request);
    if(method==='purchase')return commitFishingAction('purchase',{...request,operationId:newEconomyOperationId()});
    return economyResult(economyCodes.NOT_USABLE);
  }
  const roomTarget=target?.startsWith('room:')?target.slice(5):null;
  const invite=roomTarget?friendsPanel?.prepareGift(roomTarget,sku):null;
  if((roomTarget&&!invite)||(target&&!roomTarget&&economyGiftTarget()?.id!==target)){
    return economyResult(economyCodes.INVALID_TARGET);
  }
  const toy=world.getStreetToyState?.();
  if(method==='use'&&(toy?.blocked||(sku==='novelty-horn'&&toy?.hornReady===false))){
    toast(sku==='novelty-horn'&&!toy?.blocked?'喇叭歇一会儿再按。':'回到街头再使用。');
    return economyResult('use_unavailable');
  }
  const operationId=newEconomyOperationId();
  const result=await scooterSession.commit(store=>{
    if(method==='purchase'&&!economyLocationContext().atShop)return economyResult('shop_required');
    return store[method]({...request,operationId,
      ...(method==='purchase'&&{pricingContext:economyPricingContext()}),
    });
  });
  if(result.ok&&!economyDisposed){
    world.applyStreetEconomyEffects(result);
    if(method==='equip'&&kind==='wearable')friendsPanel?.wear(sku);
    invite?.();
    syncStreetPlay();
  }
  return result;
}
async function settleStreetActivity(activity){
  if(!scooterSession||economyDisposed)return;
  const result=await scooterSession.commit(async store=>{
    const first=await store.settle(activity);
    return first.code===economyCodes.TRANSACTION_ABORTED&&!economyDisposed?store.settle(activity):first;
  });
  if(economyDisposed)return;
  if(result.ok){
    if(!document.hidden)toast('+'+formatCoins(result.effects[0].amount));
  }else if(result.code!==economyCodes.DUPLICATE_SETTLEMENT){
    const unavailable=result.code===economyCodes.DB_UNAVAILABLE||result.code===economyCodes.STORE_CLOSED;
    economyUi.render(undefined,{...(unavailable&&{available:false}),errorCode:result.code});
    if(!document.hidden)toast(formatEconomyError(result.code));
  }
}
function refreshCompletionCard(){
  if(!currentCompletion||!journey)return;
  const {title,detail}=completionReceiptText(currentCompletion);
  $('completion-title').textContent=title;
  $('completion-detail').textContent=detail;
  const finale=itineraryFinale(currentCompletion,journey.snapshot(),photoScores.values());
  $('completion-finale').hidden=!finale;
  if(finale){
    $('completion-ending').textContent=finale.ending;
    $('completion-stats').innerHTML=finale.stats.map(line=>`<li>${escapeHtml(line)}</li>`).join('');
  }
}
function showCompletion(receipt){
  currentCompletion=receipt;
  refreshCompletionCard();
  clearToast();
  $('completion-card').hidden=false;
  $('completion-announcement').textContent=[$('completion-title').textContent,$('completion-detail').textContent,
    ...(!$('completion-finale').hidden?[$('completion-ending').textContent]:[])].join(' · ');
}
function dismissCompletion(){
  currentCompletion=null;
  $('completion-card').hidden=true;
}
async function saveRoutePostcard(){
  const receipt=currentCompletion;
  if(!receipt||!journey||routePostcardPending)return;
  const finale=itineraryFinale(receipt,journey.snapshot(),photoScores.values());
  if(!finale)return;
  const button=$('save-route-postcard');
  routePostcardPending=button.disabled=true;
  try{
    const photos=await dbAction('readonly',store=>store.getAll());
    let best=null,scoreBadge=null;
    for(const photo of photos){
      if(!photo.blob?.size)continue;
      const score=photoScores.get(photo.id)??evaluatePhotoShot(photo);
      if(!best||score.score>scoreBadge.score){best=photo;scoreBadge=score;}
    }
    let blob=best?.blob;
    if(!blob){
      const response=await fetch(finale.cover);
      if(!response.ok)throw new Error(t('路线封面读取失败'));
      blob=await response.blob();
    }
    const at=new Date(receipt.at||Date.now());
    const {renderCustomPostcard}=await loadCustomPostcardModule();
    const card=await renderCustomPostcard({...best,blob,createdAt:at.toISOString(),
      albumCaption:[finale.ending,...finale.stats].join(' · ')},{
      frameStyle:'story-commemorative',chapterStamp:finale.title,scoreBadge});
    if(currentCompletion===receipt&&!photoPageHidden)download(card,`${finale.title} - ${t('路线纪念明信片')}.png`);
  }catch(error){toast(message`明信片导出未完成：${error.message}`,{safety:true});}
  finally{routePostcardPending=button.disabled=false;}
}
function cancelCapture(){captureRequest++;$('countdown').hidden=true;$('shutter').disabled=false;}
function clearRest(){if(restingBenchId){restingBenchId=null;$('npc-hint').hidden=true;}}
function hideExplorationFeedback({keepStreet=false}={}){
  finishFishingPress({cancel:true});
  clearRest();$('npc-hint').hidden=true;
  if(!keepStreet)world?.actStreetPlay?.('exit');
  const streetBar=$('street-life-bar');
  if(streetBar)streetBar.hidden=true;
  hud?.setArrivalBanner(arrivalBanner.update({visible:false}));
}
function explorationVisible(){return audioInForeground()&&session.snapshot().movement&&!visible('postcard-lightbox')&&!visible('confirm-dialog');}
function canResumeExploration(){
  return session.started&&!session.panel&&!welcomePanel&&!graphicsPaused&&!appSuspended&&
    !$('smartphone-shell')?.open&&!overlays?.isWorldInputBlocked?.()&&
    !(typeof isCharacterCreatorOpen==='function'&&isCharacterCreatorOpen())&&
    typeof explorationVisible==='function'&&explorationVisible();
}
function explorationFocusTarget(trigger){
  if(typeof canResumeExploration!=='function'||!canResumeExploration())return trigger;
  const canvas=$('world');
  if(!canvas)return trigger;
  input?.clear();
  if(document.activeElement?.matches?.('button, summary'))document.activeElement.blur?.();
  return canvas;
}
function release({keepExposure=false,keepStreet=false}={}){hideExplorationFeedback({keepStreet});if(!keepExposure)cancelCapture();input?.clear();scooterSession?.resetMotion();world?.stopMovement();if(auto){auto=false;world?.setAutoWalk(false);$('auto-walk').textContent=t('沿路线前行');}if(document.pointerLockElement)document.exitPointerLock();}
function closeToolsMenu(trigger=document.activeElement){
  const menu=$('tools-menu');
  if(!menu?.open)return trigger;
  menu.open=false;
  return menu.contains(trigger)?$('tools-menu-toggle'):trigger;
}
let detachPhoneReturn;
function attachPhoneReturn(toggle){
  const id=session.panel,revision=panelRevision;
  if(!id||!session.started)return;
  const panel=$(id),button=document.createElement('button');
  button.type='button';
  button.className='secondary';
  button.textContent=localizedText({zh:'返回手机',en:'Back to phone'});
  const current=()=>session.started&&session.panel===id&&panelRevision===revision;
  button.onclick=()=>{
    if(!current()||typeof closePanels!=='function')return;
    closePanels();
    toggle.click();
  };
  const mount=()=>{
    if(current()&&!panel.contains(button))panel.querySelector('[data-close]')?.before(button);
  };
  mount();
  // Shop and inventory rebuild their headers when the economy snapshot changes.
  const observer=economyPanels[id]&&typeof MutationObserver==='function'?new MutationObserver(mount):null;
  observer?.observe(panel,{childList:true});
  detachPhoneReturn=()=>{
    observer?.disconnect();
    button.remove();
    detachPhoneReturn=undefined;
  };
}
function closePanels(nextPanel=null){
  if(typeof detachPhoneReturn==='function')detachPhoneReturn();
  $('poi-search')?.blur?.();
  clearToast();
  if(session.panel==='map-panel'&&planningPoi?.fromOrderCard)cancelOrderPlan();
  if((session.panel??welcomePanel)==='server-panel'&&nextPanel!=='server-panel')cancelPendingServerEntry?.();
  quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
  const wasOpen=Boolean(session.panel??welcomePanel);
  if(wasOpen&&!nextPanel&&audioEventBridge?.ingestUi){try{audioEventBridge.ingestUi('panel-close');}catch{}}
  const wasWelcomePanel=Boolean(welcomePanel);
  welcomePanel=null;
  panelRevision++;
  if(session.panel==='photo-preview')clearPreview();
  if(session.panel==='album-panel'||session.panel==='album-viewer'||parentModal?.id==='album-panel')clearAlbum();
  parentModal=null;
  if(visible('confirm-dialog'))settleConfirmDialog(false,{restoreFocus:false});
  if(visible('postcard-lightbox'))closePostcardLightbox();
  if(session.panel==='npc-dialog'){audio?.stopVoiceClip();world?.endInteraction();}
  for(const id of panelIds){const panel=$(id);if(panel)panel.hidden=true;}
  session.close();economyUi?.close();activeNightMarketStallId=null;input?.clear();stopMapDrawing();
  if(wasWelcomePanel)syncModalOverlay();
  if(!nextPanel){
    syncPhotoFilter();
    const target=panelReturnFocus;
    panelReturnFocus=null;
    if(wasOpen)restoreModalFocus(typeof explorationFocusTarget==='function'?explorationFocusTarget(target):target,$('world'));
    if(typeof world!=='undefined'&&world&&wasOpen&&explorationVisible()&&!graphicsPaused&&!appSuspended){
      lastStreetHud=performance.now();
      syncStreetPlay();
    }
  }
}
function showPanel(id,trigger=document.activeElement){
  cancelStreetTouch();
  if(startup)prioritizeCatalogs(id);
  toastEpoch+=1;
  clearToast();
  if($('smartphone-shell')?.open){
    overlays?.close?.('smartphone-shell');
    $('smartphone-shell').close();
  }
  const activePanel=session.panel??welcomePanel;
  const fromSettings=id==='account-panel'&&['settings-account','settings-profile'].includes(trigger?.id);
  if(fromSettings&&(!visible('settings-panel')||activePanel&&activePanel!=='settings-panel'))return;
  if(typeof detachPhoneReturn==='function')detachPhoneReturn();
  const previous=id==='account-panel'&&visible('settings-panel')&&!activePanel?'settings-panel':activePanel;
  trigger=closeToolsMenu(trigger);
  if(!previous)panelReturnFocus=trigger;
  release({keepStreet:Boolean(economyPanels[id])||id==='friends-panel'||
    id==='map-panel'&&activities?.getSnapshot().mode==='fishing'});
  if((['album-panel','journey-panel','guide-panel'].includes(previous)&&id==='album-viewer')||
      (id==='server-panel'&&['friends-panel','lan-panel'].includes(previous))||
      (['settings-panel','home-network'].includes(previous)&&['lan-panel','account-panel','online-panel','server-panel'].includes(id))){
    parentModal={id:previous,trigger};
    panelRevision++;
    if(previous==='album-panel')releaseAlbumCardUrls();
    $(previous).hidden=true;
  }else if(id!==previous||!parentModal){
    closePanels(id);
  }else{
    panelRevision++;
  }
  if(id==='account-panel'&&previous!=='settings-panel')$('settings-panel').hidden=true;
  welcomePanel=session.open(id)?null:id;
  if(previous!==id&&audioEventBridge?.ingestUi){try{audioEventBridge.ingestUi('panel-open');}catch{}}
  const panelEl=$(id);
  panelEl.hidden=false;
  syncModalOverlay();syncPhotoFilter();
  if(id==='settings-panel'){
    panelEl.scrollTop=0;
    for(const scroller of panelEl.querySelectorAll?.('.panel-body, .dialog-body, .settings-body')??[]){
      scroller.scrollTop=0;
    }
  }
  if(id==='journey-panel')updatePassport();
  if(id==='map-panel')drawMap();
  if(economyPanels[id])economyUi?.open(economyPanels[id],panelReturnFocus);
  else focusModal(panelEl);
}
function dismissPanel(){
  clearToast();
  if(session.panel==='map-panel'&&planningPoi?.fromOrderCard)cancelOrderPlan();
  if((session.panel??welcomePanel)==='server-panel')cancelPendingServerEntry?.();
  if(!parentModal){
    closePanels();
    return;
  }
  const {id,trigger}=parentModal;
  parentModal=null;
  panelRevision++;
  input?.clear();
  if(session.panel==='album-viewer')clearAlbumViewer();
  $(session.panel??welcomePanel).hidden=true;
  welcomePanel=null;session.close();
  welcomePanel=session.open(id)?null:id;
  $(id).hidden=false;
  syncModalOverlay();syncPhotoFilter();
  if(id==='album-panel'){
    if(albumItems)restoreAlbumCardUrls();
    else void loadAlbum();
  }
  focusModal($(id),trigger);
}

function syncClockControls(clock = world.getClockState()) {
  if (!clock) return;
  currentTime = clock.time;
  const worldTimeEl = $('world-time');
  const weather = clock.weather || currentWeather || 'clear';
  if (worldTimeEl) {
    const hour = Number.isFinite(clock.hour) ? clock.hour : null;
    const phaseRaw = clock.phase || ({ day: '白天', sunset: '黄昏', night: '夜晚' }[clock.time] || '白天');
    const timeSlotText = hour !== null
      ? `${formatClockHour(hour)} · ${t(phaseRaw)}`
      : t(phaseRaw);
    const weatherMap = { clear: '晴朗', cloudy: '多云', mist: '薄雾', rain: '小雨' };
    const weatherSlotText = t(weatherMap[weather] || '晴朗');
    if (typeof document !== 'undefined' && typeof document.createElement === 'function' && typeof worldTimeEl.querySelector === 'function' && typeof worldTimeEl.replaceChildren === 'function') {
      let timeSlot = worldTimeEl.querySelector('[data-clock-slot="time"]');
      let weatherSlot = worldTimeEl.querySelector('[data-clock-slot="weather"]');
      if (!timeSlot || !weatherSlot) {
        timeSlot = document.createElement('span');
        timeSlot.className = 'hud-clock-time-slot';
        timeSlot.dataset.clockSlot = 'time';
        const sep = document.createElement('span');
        sep.className = 'hud-clock-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = ' · ';
        weatherSlot = document.createElement('span');
        weatherSlot.className = 'hud-clock-weather-slot';
        weatherSlot.dataset.clockSlot = 'weather';
        worldTimeEl.replaceChildren(timeSlot, sep, weatherSlot);
      }
      if (timeSlot.textContent !== timeSlotText) timeSlot.textContent = timeSlotText;
      if (weatherSlot.textContent !== weatherSlotText) weatherSlot.textContent = weatherSlotText;
    } else {
      const combined = `${timeSlotText} · ${weatherSlotText}`;
      if (worldTimeEl.textContent !== combined) worldTimeEl.textContent = combined;
    }
    if (worldTimeEl.dataset) {
      if (worldTimeEl.dataset.weather !== weather) worldTimeEl.dataset.weather = weather;
      if (worldTimeEl.dataset.timePhase !== phaseRaw) worldTimeEl.dataset.timePhase = phaseRaw;
      if (worldTimeEl.dataset.clockSlots !== 'split') worldTimeEl.dataset.clockSlots = 'split';
    }
  }
  const sub = getClockMinuteSub();
  if (sub) {
    const { changed } = sub.publish({ ...clock, weather });
    if (changed && $('smartphone-shell')?.open) syncPhoneStatus(clock);
  }
}
function markManualSwitch(){
  const phase=journey?.getQuest?.('old-town-story')?.phase;
  if(['awaiting-egg','awaiting-photo','awaiting-chen','awaiting-aman'].includes(phase))manualTimeOrWeatherSwitch=true;
}
function syncPhotoHour(hour) {
  $('photo-hour').value = Math.min(1439, Math.floor(hour * 60 + 1e-9));
  $('photo-hour-value').value = formatClockHour(hour);
}
function setPhotoHour(hour) {
  markManualSwitch();
  world.setTimeOfDay(hour);
  syncPhotoHour(hour);
}
function setTestTime(hour, {playing = false} = {}) {
  if (!Number.isFinite(hour) || world.getState().photoMode) return;
  markManualSwitch();
  world.setClockHour(hour, {playing, immediate:true});
  syncClockControls();
}
function hideTimeEasterEgg() {
  $('time-easter-egg').hidden = true;
  $('world-time').setAttribute('aria-expanded','false');
}
function resetRealtimeClock() {
  world.resetRealtimeClock();
  hideTimeEasterEgg();
  syncClockControls();
}
function formatTimeDetailSummary(clock){
  const hour=Number.isFinite(clock?.hour)?clock.hour:12;
  const hhmm=formatClockHour(hour);
  const phase=clock?.phase||({day:'白天',sunset:'黄昏',night:'夜晚'}[clock?.time]||'白天');
  const weatherLabel={clear:'晴朗',cloudy:'多云',rain:'小雨'}[clock?.weather||currentWeather||'clear']||'晴朗';
  const modeLabel=clock?.kind==='realtime'
    ?localizedText({zh:'实时昼夜同步',en:'Realtime cycle'})
    :localizedText({zh:'预设时刻',en:'Preset time'});
  return localizedText({
    zh:`当前时段：${hhmm} · ${phase} · ${weatherLabel}（${modeLabel}）`,
    en:`Current period: ${hhmm} · ${t(phase)} · ${t(weatherLabel)} (${modeLabel})`,
  });
}
function bindTimeEasterEgg() {
  const clockButton = $('world-time'), panel = $('time-easter-egg');
  let clicks = [];
  clockButton.onclick = () => {
    if (!panel.hidden) return;
    const now = performance.now();
    clicks = clicks.filter(at => now - at <= 3000);
    clicks.push(now);
    const clock = world.getClockState();
    const detailText = formatTimeDetailSummary(clock);
    if (clockButton.dataset) clockButton.dataset.timeDetail = detailText;
    clockButton.title = detailText;
    if (clicks.length < 5) {
      toast(detailText);
      return;
    }
    clicks = [];
    const {hour, time:mode} = clock;
    panel.hidden = false;
    clockButton.setAttribute('aria-expanded','true');
    toast(TIME_EASTER_EGG_NOTICE);
    window.dispatchEvent(new CustomEvent('block-changsha:time-easter-egg', {
      detail:{unlocked:true,hour,mode},
    }));
  };
  panel.onclick = event => {
    const {hour} = event.target.dataset;
    if (hour === undefined) return;
    setTestTime(Number(hour));
    saveProgress();
  };
  $('time-easter-egg-close').onclick = $('time-easter-egg-reset').onclick = () => {
    resetRealtimeClock();
    saveProgress();
    clockButton.focus();
  };
}
// Device defaults are only used for a first entry without a character save.
function persistRoamingSetting(key,value){
  try{localStorage.setItem('block-changsha-'+key,value);}catch{}
  if(session.started&&typeof saveProgress==='function')saveProgress();
}
function restoreRoamingSettings(state){
  let weather=state?.weather,mode=state?.viewMode;
  if(!state){
    try{
      weather=localStorage.getItem('block-changsha-weather');
      mode=localStorage.getItem('block-changsha-viewMode');
    }catch{}
  }
  if(typeof isWeatherMode!=='function'||!isWeatherMode(weather))weather='clear';
  if(typeof world.restoreClock==='function')world.restoreClock({kind:'realtime',weather});
  if(typeof syncWeatherControls==='function')syncWeatherControls(weather);
  viewMode=mode==='first'?'first':'third';
  if(typeof world.setCameraMode==='function')world.setCameraMode(viewMode);
  $('view-setting').value=viewMode;
}
function changeViewMode(mode){
  if((mode!=='first'&&mode!=='third')||session.photography)return;
  viewMode=mode;
  if(typeof world?.setCameraMode==='function')world.setCameraMode(mode);
  $('view-setting').value=mode;
  if(typeof persistRoamingSetting==='function')persistRoamingSetting('viewMode',mode);
}
function setWeather(value,{preview=false}={}){
  if(!isWeatherMode(value))return;
  markManualSwitch();
  const isFirstRain=value==='rain'&&!bootOrchestrator?.getTelemetrySnapshot?.()?.milestones?.firstRainSwitch;
  const t0=isFirstRain?performance.now():0;
  world?.setWeather(value);
  if(isFirstRain){
    const dt=Math.max(0,performance.now()-t0);
    bootOrchestrator?.markMilestone?.('firstRainSwitch',{mainThreadMs:dt});
  }
  syncWeatherControls(value);
  if(!preview&&!session.photography&&typeof persistRoamingSetting==='function')persistRoamingSetting('weather',value);
}
function syncWeatherControls(value){
  currentWeather=value;
  for(const id of ['weather-setting','photo-weather'])$(id).value=value;
  if(world)syncClockControls();
  if(world&&audio)audio.update(world.getAmbience());
}
function worldVersion(){return manifest.buildingExteriors?.chunksSha256??manifest.version??1;}
function progress(){const {clock,...state}=world.getState();const {time,weather,kind,hour,playing}=world.getClockState({roaming:true});journey.observeDistance(state.distanceWalked,state.mobility?.distanceRidden);return {...state,...(playerAppearance&&{playerAppearance:encodePlayerAppearance(playerAppearance)}),manualTimeOrWeatherSwitch,locale:getLocale(),cameraFov:world.getPhotoResumeFov(),journey:journey.snapshot(),visited:[...visited],time,weather,clockV1:{kind,hour,playing},viewMode,routePoiId:planningPoi?.id??route?.poiId??pendingRoute?.poi.id??null,routeItineraryStopKey:planningPoi?.itineraryStopKey??route?.itineraryStopKey??pendingRoute?.poi.itineraryStopKey??null,helpOpen:session.panel==='help-panel',savedAt:new Date().toISOString(),worldVersion:worldVersion(),photoPreferences:{fov:Number($('photo-zoom').value),ratio:$('photo-ratio').value,npcs:$('photo-npcs').checked,filter:normalizePhotoFilter($('photo-filter').value),phoneFilter:selectedPhoneCameraFilter}};}
const PENDING_RESIDENT_KEY='changsha.pendingResident.v1';
function savePendingResidentDraft({appearance,name,spawnPresetId}={}){
  try{
    localStorage.setItem(PENDING_RESIDENT_KEY,JSON.stringify({
      version:1,
      appearance:appearance??null,
      name:typeof name==='string'?name:'',
      spawnPresetId:spawnPresetId??null,
      savedAt:new Date().toISOString(),
    }));
  }catch{}
}
function readPendingResidentDraft(){
  try{
    const raw=JSON.parse(localStorage.getItem(PENDING_RESIDENT_KEY)||'null');
    if(!raw||raw.version!==1||!raw.appearance||typeof raw.appearance!=='object')return null;
    return raw;
  }catch{return null;}
}
function clearPendingResidentDraft(){
  try{localStorage.removeItem(PENDING_RESIDENT_KEY);}catch{}
}
let progressCacheRaw;
let progressCacheValue=null;
let progressCacheValid=false;
function invalidateProgressCache(){progressCacheValid=false;progressCacheRaw=undefined;progressCacheValue=null;}
function writeProgress(value){
  const raw=JSON.stringify(value);
  localStorage.setItem(PROGRESS_KEY,raw);
  progressCacheRaw=raw;
  progressCacheValue=value;
  progressCacheValid=true;
  return raw;
}
function saveProgress(announce=false){if(!world||!session.started||friendsPanel?.isPassenger())return;try{writeProgress({...progress(),characterIdentity:playerAppearance,portableImport:profileMetadata?.importId});clearPendingResidentDraft();onlinePanels?.scheduleSync();if(announce)toast(localizedText({zh:'生活进度已保存，下次可以从这里继续。',en:'Progress saved. You can continue from here next time.'}));}catch{invalidateProgressCache();toast(t('浏览器未能保存进度，请检查存储空间或隐私设置。'),{safety:true});}}
function readProgress(){
  try{
    const raw=localStorage.getItem(PROGRESS_KEY);
    if(progressCacheValid&&raw===progressCacheRaw)return progressCacheValue;
    const parsed=JSON.parse(raw||'null');
    progressCacheRaw=raw;
    progressCacheValue=parsed;
    progressCacheValid=true;
    return parsed;
  }catch{
    invalidateProgressCache();
    return null;
  }
}
if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  window.addEventListener('storage',event=>{if(!event?.key||event.key===PROGRESS_KEY)invalidateProgressCache();});
}
let welcomeBootStallTimer=null;
function clearWelcomeBootStallTimer(){
  if(welcomeBootStallTimer!=null){
    clearTimeout(welcomeBootStallTimer);
    welcomeBootStallTimer=null;
  }
}
function isCharacterCreatorOpen(){
  const editor=$('character-editor');
  return Boolean(editor&&!editor.hidden);
}
function setWelcomeBootStatus(messageText){
  const status=$('welcome-boot-status');
  const progressBar=$('welcome-boot-progress');
  const retryButton=$('welcome-boot-retry');
  if(status){
    status.textContent=messageText||'';
    status.style.opacity=messageText?'1':'0';
  }
  if(progressBar)progressBar.hidden=!messageText;
  if(retryButton){
    retryButton.hidden=true;
    retryButton.onclick=()=>location.reload();
  }
  clearWelcomeBootStallTimer();
  if(messageText&&typeof setTimeout==='function'){
    welcomeBootStallTimer=setTimeout(()=>{
      const btn=$('welcome-boot-retry');
      if(btn&&$('welcome')?.dataset.bootState!=='ready')btn.hidden=false;
    },10000);
  }
}
const startupBudgetController=createAdaptiveStartupBudget();
const isMobileDevice=(()=>{
  const nav=globalThis.navigator;
  const isAppleMobile=/iPhone|iPad|iPod/.test(nav?.userAgent??'')||(nav?.platform==='MacIntel'&&nav.maxTouchPoints>1);
  const isMobileUA=isAppleMobile||(nav?.userAgentData?.mobile??/Android|Mobile/i.test(nav?.userAgent??''));
  const coarsePointer=globalThis.matchMedia?.('(pointer: coarse)').matches;
  const shortSidePx=Math.min(globalThis.innerWidth??0,globalThis.innerHeight??0);
  const hasTouch=(nav?.maxTouchPoints??0)>0;
  return Boolean(isMobileUA||(coarsePointer&&nav?.maxTouchPoints!==0&&(shortSidePx<=1024||!shortSidePx))||(coarsePointer==null&&hasTouch&&shortSidePx>0&&shortSidePx<=600));
})();
const bootPrefetchMachine=createBootPrefetchStateMachine({
  spawnChunkKey:'-3_0',
  isMobile:isMobileDevice,
});
let welcomeBudgetAuth=null;
let spawnPrefetchTriggered=false;
function releaseWelcomeBudgetAuth(){
  if(welcomeBudgetAuth!==null){
    startupBudgetController.release(welcomeBudgetAuth);
    welcomeBudgetAuth=null;
  }
}
function ensureWelcomeBudgetAuth(phase){
  if(welcomeBudgetAuth===null){
    welcomeBudgetAuth=startupBudgetController.authorize('welcome',{phase,isMobile:isMobileDevice});
  }
}
function driveWelcomeIdlePrefetch(snap){
  if(isMobileDevice)return;
  if(snap.phase!==BOOT_PHASES.WELCOME_IDLE_PREFETCH||snap.paused||snap.spawnReady||spawnPrefetchTriggered)return;
  if(!world?.prefetchChunk)return;
  spawnPrefetchTriggered=true;
  void Promise.resolve().then(()=>world.prefetchChunk(snap.spawnChunkKey,{priority:'prefetch'})).catch(()=>{
    spawnPrefetchTriggered=false;
  });
}
if(typeof document!=='undefined'&&document.addEventListener){
  document.addEventListener('visibilitychange',()=>{
    const snap=bootPrefetchMachine.update({documentHidden:document.hidden});
    if(snap.phase===BOOT_PHASES.WELCOME_IDLE_PREFETCH&&!snap.paused)driveWelcomeIdlePrefetch(snap);
  });
}
const spawnHydrationCoordinator=createSpawnHydrationCoordinator({
  getWorld:()=>world,
  onBeforeHydrate:()=>{
    const enterSnap=bootPrefetchMachine.enterWorld({isMobile:isMobileDevice});
    return startupBudgetController.authorize('spawn',{phase:enterSnap.phase,isMobile:isMobileDevice});
  },
  onHydrateSuccess:()=>{
    bootPrefetchMachine.completeEnter({isMobile:isMobileDevice});
    releaseWelcomeBudgetAuth();
  },
  onHydrateFinally:({token})=>{
    startupBudgetController.release(token);
  },
});
function invalidateSpawnHydration(){
  return spawnHydrationCoordinator.invalidate();
}
let spawnHydrationAbort=null;
let spawnHydrationRestoreTick=false;
let entryStallTimeoutMs=45000;
function stopSpawnHydrationDriver(){
  if(spawnHydrationAbort){
    spawnHydrationAbort.abort();
    spawnHydrationAbort=null;
  }
  spawnHydrationRestoreTick=false;
}
function createEntryDriverError(code){
  const error=new Error(code);
  error.code=code;
  return error;
}
function driveWithStartupFrames(ready,{targetKey='spawn',takeover=false,stallTimeoutMs=null,rejectOnAbort=false}={}){
  const timeoutMs=Number.isFinite(stallTimeoutMs)&&stallTimeoutMs>0?stallTimeoutMs:0;
  if(!frameScheduler||session.started||appSuspended||graphicsPaused){
    if(!timeoutMs)return ready;
    let timer=null;
    return Promise.race([
      Promise.resolve(ready).finally(()=>{if(timer){clearTimeout(timer);timer=null;}}),
      new Promise((_,reject)=>{
        timer=setTimeout(()=>{
          timer=null;
          reject(createEntryDriverError('entry-stall-timeout'));
        },timeoutMs);
      }),
    ]);
  }
  let inheritedRestoreTick=false;
  if(spawnHydrationAbort){
    if(!takeover)return ready;
    inheritedRestoreTick=spawnHydrationRestoreTick;
    stopSpawnHydrationDriver();
  }
  const hadTickFrame=inheritedRestoreTick||Boolean(tickFrame);
  if(tickFrame&&typeof cancelAnimationFrame==='function'){
    cancelAnimationFrame(tickFrame);
    tickFrame=0;
  }
  const abort=new AbortController();
  spawnHydrationAbort=abort;
  spawnHydrationRestoreTick=hadTickFrame;
  const requestFrame=typeof requestAnimationFrame==='function'?requestAnimationFrame:()=>null;
  const cancelFrame=typeof cancelAnimationFrame==='function'?cancelAnimationFrame:()=>{};
  const cleanupDriverState=()=>{
    const isCurrent=spawnHydrationAbort===abort;
    if(isCurrent){
      spawnHydrationAbort=null;
      spawnHydrationRestoreTick=false;
    }
    abort.abort();
    if(isCurrent&&(hadTickFrame||session.started)&&!tickFrame&&!appSuspended&&!graphicsPaused)scheduleTick();
  };
  const driver=driveStartupFrames(ready,{
    scheduler:frameScheduler,
    requestFrame,
    cancelFrame,
    targetKey,
    signal:abort.signal,
    fallbackDelayMs:28,
  });
  if(!timeoutMs&&!rejectOnAbort){
    return driver.finally(cleanupDriverState);
  }
  let settled=false;
  let stallTimer=null;
  let rejectGuard=null;
  const clearGuard=()=>{
    if(stallTimer){clearTimeout(stallTimer);stallTimer=null;}
    abort.signal.removeEventListener('abort',onExternalAbort);
  };
  const failGuard=code=>{
    if(settled)return;
    settled=true;
    clearGuard();
    cleanupDriverState();
    rejectGuard?.(createEntryDriverError(code));
  };
  const onExternalAbort=()=>failGuard('entry-aborted');
  const guardPromise=new Promise((_,reject)=>{
    rejectGuard=reject;
    abort.signal.addEventListener('abort',onExternalAbort,{once:true});
    if(timeoutMs){
      stallTimer=setTimeout(()=>failGuard('entry-stall-timeout'),timeoutMs);
    }
  });
  const settledDriver=driver.then(
    value=>{
      if(!settled){settled=true;clearGuard();cleanupDriverState();}
      return value;
    },
    error=>{
      if(!settled){settled=true;clearGuard();cleanupDriverState();}
      throw error;
    },
  );
  settledDriver.catch(()=>{});
  return Promise.race([settledDriver,guardPromise]);
}
function driveEntryStep(ready){
  return driveWithStartupFrames(ready,{targetKey:'spawn',takeover:true,stallTimeoutMs:entryStallTimeoutMs,rejectOnAbort:true});
}
function hydrateSpawnChunkCoalesced(){
  return driveWithStartupFrames(spawnHydrationCoordinator.hydrateCoalesced(),{targetKey:'spawn'});
}
let welcomeEntryController=null;
let welcomeRevealGate=null;
function bindWelcomeStarts(requireAccount){
  function enterSinglePlayer(){
    startup?.mark('entry-click');
    if(savedCharacter)return continueJourney();
    if(newCharacterConfirmed)return start();
    // Keep welcomeLazyChunkCount=0 while player is still in welcome/character-creator.
    return openCharacterCreator({enter:true});
  }
  const button=$('start-button');
  button.disabled=false;
  welcomeEntryController=createWelcomeEntry({
    start:()=>enterSinglePlayer(),
    onState:state=>{
      if(state.phase==='queued'){
        button.setAttribute('aria-busy','true');
        button.disabled=false;
        button.textContent=t('排队中…');
        setWelcomeBootStatus(t(state.message||WELCOME_QUEUED_MESSAGE));
      }else if(state.phase==='starting'||state.phase==='ready'){
        button.removeAttribute('aria-busy');
        button.disabled=Boolean(pendingStart||resumingJourney||startingWorld||enteringWorld);
        button.textContent=savedCharacter?t('继续游玩'):t('进入世界');
      }else if(state.phase==='failed'){
        button.removeAttribute('aria-busy');
        button.disabled=Boolean(pendingStart||resumingJourney||startingWorld||enteringWorld);
        if(state.message)setWelcomeBootStatus(t(state.message));
      }
    },
  });
  button.onclick=()=>{
    if(requireAccount?.(button,()=>{
      closePanels();
      void welcomeEntryController.request();
    }))return;
    return welcomeEntryController.request();
  };
}
function setWelcomeEntryDisabled(disabled){
  $('start-button').disabled=disabled;
}
function syncWelcomeSave(saved){
  savedCharacter=Boolean(saved);
  setWelcomeEntryDisabled(Boolean(pendingStart||resumingJourney));
  const btn=$('start-button');
  if(btn&&!pendingStart&&!resumingJourney&&btn.getAttribute('aria-busy')!=='true'){
    btn.textContent=savedCharacter?t('继续游玩'):t('进入世界');
  }
}
function queueWelcomeEntry(action){
  if(pendingStart)return;
  pendingStart=action;
  setWelcomeEntryDisabled(true);
  setWelcomeBootStatus(t('正在准备街区 2/3 · 加载出生街景…'));
}
let enteringWorld=false;
let startingWorld=false;
let entryAttemptGen=0;
let entryAttemptSeq=0;
let pendingConfirmAttempt=null;
const entryAttemptHistory=[];
let welcomeStableForWarmup=false;
let entryWarmGen=0;
let entryWarmScheduled=null;
let entryWarmState={status:'idle',gen:0,result:null};
let activeEntryPrewarm=null;
let activeEntryTiming=null;
let pendingEnterRetry=null;
function entryNow(){
  return typeof performance?.now==='function'?performance.now():Date.now();
}
function invalidateEntryModuleWarmup(reason='invalidated'){
  entryWarmGen+=1;
  if(entryWarmScheduled?.timerId){
    clearTimeout(entryWarmScheduled.timerId);
  }
  entryWarmScheduled=null;
  entryWarmState={status:'invalidated',gen:entryWarmGen,reason,result:null};
  return entryWarmState;
}
function isWelcomeEntryStableForWarmup(){
  const welcomeEl=$('welcome');
  const welcomeStable=Boolean(welcomeStableForWarmup||welcomeEl?.dataset?.bootState==='ready');
  const creatorInteractive=Boolean(typeof isCharacterCreatorOpen==='function'&&isCharacterCreatorOpen());
  return welcomeStable&&creatorInteractive&&!session.started&&!enteringWorld&&!startingWorld&&!appSuspended;
}
function canBackgroundPrewarm(){
  const connection=globalThis.navigator?.connection;
  if(globalThis.document?.hidden)return false;
  if(connection?.saveData)return false;
  if(['slow-2g','2g','3g'].includes(connection?.effectiveType))return false;
  return true;
}
function scheduleEntryModuleWarmup(reason='creator-ready'){
  if(!isWelcomeEntryStableForWarmup()){
    return {status:'deferred',reason:'not-ready',gen:entryWarmGen};
  }
  const connection=globalThis.navigator?.connection;
  const hidden=Boolean(globalThis.document?.hidden);
  if(connection?.saveData)return {status:'skipped',reason:'saveData',gen:entryWarmGen};
  if(hidden)return {status:'skipped',reason:'hidden',gen:entryWarmGen};
  if(['slow-2g','2g','3g'].includes(connection?.effectiveType)){
    return {status:'skipped',reason:'weak-network',gen:entryWarmGen};
  }
  if(entryWarmScheduled&&entryWarmScheduled.gen===entryWarmGen){
    return {status:'scheduled',gen:entryWarmGen};
  }
  const myWarmGen=entryWarmGen;
  const timerId=setTimeout(()=>{
    if(entryWarmScheduled?.timerId===timerId)entryWarmScheduled=null;
    if(myWarmGen!==entryWarmGen||!isWelcomeEntryStableForWarmup())return;
    const liveConnection=globalThis.navigator?.connection;
    const liveHidden=Boolean(globalThis.document?.hidden);
    entryWarmState={status:'warming',gen:myWarmGen,reason,result:null};
    void Promise.resolve()
      .then(()=>warmEntryModules({connection:liveConnection,hidden:liveHidden}))
      .then(result=>{
        if(myWarmGen!==entryWarmGen)return null;
        entryWarmState={status:result?.status||'ready',gen:myWarmGen,reason,result};
        return result;
      })
      .catch(error=>{
        if(myWarmGen!==entryWarmGen)return null;
        entryWarmState={status:'failed',gen:myWarmGen,reason,result:{status:'failed',retryable:true,error}};
        return null;
      });
  },0);
  entryWarmScheduled={gen:myWarmGen,timerId};
  return {status:'scheduled',gen:myWarmGen};
}
function createConfirmAttempt(source='start'){
  const attemptId=`r20-entry-${++entryAttemptSeq}`;
  const confirmedAtMs=entryNow();
  if(typeof performance?.mark==='function'){
    try{performance.mark('r14-confirm-resident');}catch{}
    try{performance.mark(`r20-confirm-${attemptId}`);}catch{}
  }
  return {attemptId,source,confirmedAtMs};
}
function publishEntryAttemptsSnapshot(){
  try{
    globalThis.__r20EntryAttempts=Object.freeze(entryAttemptHistory.map(item=>Object.freeze({
      ...item,
      stages:Object.freeze({...item.stages}),
      checks:item.checks?Object.freeze({...item.checks}):null,
    })));
  }catch{}
}
function isEnglishLocale(){
  return typeof getLocale==='function'&&/^en(?:-|$)/i.test(String(getLocale()||''));
}
function resolveEntryTargetInfo(homeSpec=null){
  const en=isEnglishLocale();
  if(firstSpawn?.target?.kind==='anchor'&&!readProgress()){
    const label=(en?firstSpawn.name?.en:firstSpawn.name?.zh)||firstSpawn.name?.zh||firstSpawn.name?.en||firstSpawn.id||t('目标地点');
    return {mode:'first-spawn',label,chunkKey:firstSpawn.expectedChunk||null,id:firstSpawn.id||null};
  }
  if(homeSpec){
    const label=(en?homeSpec.nameEn:homeSpec.name)||homeSpec.name||t('住所');
    return {mode:'home',label,chunkKey:homeSpec.expectedChunk||null,id:homeSpec.id||null};
  }
  const presetLabel=(en?firstSpawn?.name?.en:firstSpawn?.name?.zh)||firstSpawn?.name?.zh||t('五一广场');
  return {mode:'default',label:presetLabel,chunkKey:firstSpawn?.expectedChunk||'-3_0',id:firstSpawn?.id||'wuyi'};
}
function entryStageMessage(targetLabel,zhStage,enStage){
  const place=targetLabel||t('五一广场');
  return localizedText({
    zh:`正在前往${place} · ${zhStage}`,
    en:`Heading to ${place} · ${enStage}`,
  });
}
function invalidateEntryPrewarm(){
  activeEntryPrewarm=null;
}
function prewarmSingleEntryChunk(chunkKey,gen){
  if(!chunkKey||typeof world?.prefetchChunk!=='function'||appSuspended)return null;
  if(activeEntryPrewarm&&activeEntryPrewarm.key===chunkKey&&activeEntryPrewarm.gen===gen){
    return activeEntryPrewarm.promise;
  }
  const request={key:chunkKey,gen,promise:null};
  activeEntryPrewarm=request;
  request.promise=Promise.resolve()
    .then(()=>world.prefetchChunk(chunkKey,{priority:'explicit'}))
    .catch(()=>null)
    .then(result=>(activeEntryPrewarm===request&&entryAttemptGen===gen?result:null));
  return request.promise;
}
function beginEntryTiming(targetInfo,attempt=null){
  const confirmedAt=Number.isFinite(attempt?.confirmedAtMs)?attempt.confirmedAtMs:entryNow();
  const attemptId=attempt?.attemptId||`r20-entry-${++entryAttemptSeq}`;
  const timing={
    attemptId,
    source:attempt?.source||'start',
    gen:entryAttemptGen,
    mode:targetInfo.mode,
    targetId:targetInfo.id,
    targetLabel:targetInfo.label,
    targetChunkKey:targetInfo.chunkKey,
    confirmedAt,
    maskHiddenAtMs:null,
    inputReadyAtMs:null,
    checks:null,
    stages:{},
    outcome:'in-progress',
    failureReason:null,
  };
  activeEntryTiming=timing;
  entryAttemptHistory.push(timing);
  if(entryAttemptHistory.length>16)entryAttemptHistory.shift();
  try{globalThis.__r8EntryTiming=timing;}catch{}
  publishEntryAttemptsSnapshot();
  return timing;
}
function finishEntryTiming(timing,outcome,failureReason=null){
  if(!timing||timing.outcome!=='in-progress')return;
  timing.outcome=outcome;
  timing.failureReason=failureReason;
  timing.totalMs=Math.max(0,entryNow()-timing.confirmedAt);
  try{globalThis.__r8EntryTiming={...timing,stages:{...timing.stages}};}catch{}
  publishEntryAttemptsSnapshot();
}
function recordEnterFrameTiming(enterStart,frameWaitStart){
  if(!activeEntryTiming||activeEntryTiming.outcome!=='in-progress')return;
  activeEntryTiming.stages.firstFrameMs=Math.max(0,entryNow()-frameWaitStart);
  activeEntryTiming.stages.enterWorldMs=Math.max(0,entryNow()-enterStart);
}
function yieldLoadingPaint(){
  return new Promise(resolve=>{
    let done=false,rafId=0,timerId=0;
    const finish=()=>{
      if(done)return;
      done=true;
      if(rafId&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(rafId);
      if(timerId)clearTimeout(timerId);
      resolve();
    };
    timerId=setTimeout(finish,16);
    if(typeof requestAnimationFrame==='function')rafId=requestAnimationFrame(finish);
  });
}
function setEnterLoadingStage(messageText,{retry=false,onRetry=null}={}){
  const watch=setEnterLoadingStage._watch??(setEnterLoadingStage._watch={token:0,elapsedTimer:null,timeoutTimer:null});
  const clearTimers=()=>{
    watch.token+=1;
    if(watch.elapsedTimer!=null){globalThis.clearInterval?.(watch.elapsedTimer);watch.elapsedTimer=null;}
    if(watch.timeoutTimer!=null){globalThis.clearTimeout?.(watch.timeoutTimer);watch.timeoutTimer=null;}
  };
  setEnterLoadingStage._clear=clearTimers;
  clearTimers();
  const myToken=watch.token;
  const loading=$('loading'),label=$('loading-text');
  if(loading)loading.hidden=false;
  if(label)label.textContent=messageText;
  const bindRetryButton=()=>{
    let retryBtn=$('loading-retry');
    if(!retryBtn&&loading){
      retryBtn=document.createElement('button');
      retryBtn.id='loading-retry';
      retryBtn.type='button';
      retryBtn.className='secondary';
      retryBtn.textContent=t('重试进入世界');
      loading.append(retryBtn);
    }
    if(retryBtn){
      let retryFired=false;
      retryBtn.disabled=false;
      retryBtn.onclick=()=>{
        if(retryFired)return;
        retryFired=true;
        clearTimers();
        retryBtn.disabled=true;
        retryBtn.remove();
        void (onRetry?onRetry():enterWorld());
      };
    }
  };
  if(retry){
    bindRetryButton();
  }else{
    const retryBtn=$('loading-retry');
    if(retryBtn)retryBtn.remove();
    if(loading){
      const startedAt=Date.now();
      watch.elapsedTimer=globalThis.setInterval?.(()=>{
        if(watch.token!==myToken||!loading||loading.hidden){clearTimers();return;}
        const sec=Math.max(1,Math.floor((Date.now()-startedAt)/1000));
        if(label)label.textContent=`${messageText} (${sec}s)`;
      },1000)??null;
      watch.elapsedTimer?.unref?.();
      watch.timeoutTimer=globalThis.setTimeout?.(()=>{
        if(watch.token!==myToken||!loading||loading.hidden){clearTimers();return;}
        bindRetryButton();
      },15000)??null;
      watch.timeoutTimer?.unref?.();
    }
  }
}
function resetEnterWorldState(){
  characterCreator?.close({restoreFocus:false});
  world.setPlayerAppearance?.(playerAppearance);trail?.reset();lastWalkPosition=null;arrivalBanner.reset();
  announcedDiscoveries=new Set(Object.keys(journey?.snapshot().discoveries??{}));
}
function setTargetStage(zh,en){
  const label=activeEntryTiming?.targetLabel||resolveEntryTargetInfo().label;
  setEnterLoadingStage(entryStageMessage(label,zh,en));
}
async function refreshHomeLease(){
  const r=await scooterSession.commit(s=>s.refreshHousingLeases());
  return r?.ok?{ok:true,homeId:r.snapshot?.homeSpawnId??null}:{ok:false,reason:r?.code||'lease-failed'};
}
async function prepareEnterWorldSpawn(onRetry){
  invalidateSpawnHydration();world.pumpStreaming?.();
  if(!await hydrateSpawnChunkCoalesced()||!world.isSpawnChunkHydrated()){
    finishEntryTiming(activeEntryTiming,'failed','spawn-not-hydrated');
    world.setWelcomePreview?.(true);setEnterLoadingStage(t('起点地形暂未就绪，请稍后重试。'),{retry:true,onRetry});
    setWelcomeEntryDisabled(false);return false;
  }
  return true;
}
function markEnterPhase(phase,elapsedMs){
  if(typeof performance?.mark==='function'){
    try{performance.mark(`r13-${phase}`);}catch{}
  }
  bootOrchestrator?.markPhase?.(phase,{mainThreadMs:elapsedMs});
  if(activeEntryTiming?.stages&&Number.isFinite(elapsedMs)){
    activeEntryTiming.stages[phase]=Math.max(0,elapsedMs);
  }
}
function yieldNextRenderSlice(){
  return new Promise(resolve=>{
    if(typeof requestAnimationFrame!=='function'){setTimeout(resolve,0);return;}
    // Hidden tabs can pause animation frames indefinitely. Keep the normal
    // post-paint task, but release the pending frame if the timeout wins.
    let expired=false;
    const timeout=setTimeout(()=>{
      expired=true;
      if(typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);
      resolve();
    },100);
    const frame=requestAnimationFrame(()=>{
      if(expired)return;
      clearTimeout(timeout);
      setTimeout(resolve,0);
    });
  });
}
function scheduleDeferredEnterWork(tasks){
  let idx=0;
  const runNext=()=>{
    if(idx>=tasks.length||appSuspended)return;
    const task=tasks[idx++];
    Promise.resolve().then(()=>task()).catch(error=>console.warn('[r13-defer] deferred enter task failed:',error)).finally(()=>{
      if(idx<tasks.length){
        if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>setTimeout(runNext,0));
        else setTimeout(runNext,0);
      }
    });
  };
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>setTimeout(runNext,0));
  else setTimeout(runNext,0);
}
async function enterWorld(){
  if(enteringWorld)return false;
  const onRetry=pendingEnterRetry||enterWorld;pendingEnterRetry=null;
  const t0=entryNow();enteringWorld=true;setWelcomeEntryDisabled(true);
  if(typeof performance?.mark==='function'){try{performance.mark('r14-enter-world-start');}catch{}}
  try{
    const settleStart=entryNow();
    setTargetStage('加载出生街景…','loading…');resetEnterWorldState();
    void ensureGameplayRuntime?.().catch?.(()=>{});
    if(typeof world.isSpawnChunkHydrated==='function'&&!world.isSpawnChunkHydrated()){
      world.setWelcomePreview?.(false,{skipSpawnHydrate:true});
      if(!await prepareEnterWorldSpawn(onRetry))return false;
    }
    markEnterPhase('enter-settle',entryNow()-settleStart);
    await yieldNextRenderSlice();
    const assetsStart=entryNow();
    session.start();syncAudioActivity();setTargetStage('准备系统…','systems…');
    await ensureGameplayRuntime();if(!hud)await ensureGameplayHud();
    markEnterPhase('enter-assets',entryNow()-assetsStart);
    if(!hud||!journey){
      finishEntryTiming(activeEntryTiming,'failed','required-module-missing');
      world.setWelcomePreview?.(true);
      setEnterLoadingStage(t('基础系统加载失败，请重试。'),{retry:true,onRetry:session.started?enterWorld:onRetry});
      setWelcomeEntryDisabled(false);
      return false;
    }
    await yieldNextRenderSlice();
    const restoreStart=entryNow();
    last=performance.now();scheduleTick();
    setTargetStage('准备首帧…','frame…');await waitFirstWorldFrame();
    markEnterPhase('enter-restore',entryNow()-restoreStart);
    bootOrchestrator?.markMilestone?.('spawnChunk');
    bootOrchestrator?.markMilestone?.('collisionReady',{mainThreadMs:Math.max(0,entryNow()-t0)});
    const collisionReady=typeof world.isSpawnChunkHydrated==='function'?world.isSpawnChunkHydrated():true;
    const inputReady=Boolean(input||session.started)&&!appSuspended;
    const systemsReady=Boolean(hud&&journey);
    const worldState=typeof world.getState==='function'?world.getState():null;
    const spawnVisualReady=!worldState?.blocked;
    const economyConsistent=Boolean(economyUi||!scooterSession);
    const entryChecks={collisionReady,inputReady,systemsReady,spawnVisualReady,economyConsistent};
    if(activeEntryTiming)activeEntryTiming.checks=entryChecks;
    if(!(collisionReady&&inputReady&&systemsReady&&spawnVisualReady&&economyConsistent)){
      finishEntryTiming(activeEntryTiming,'failed','entry-gate-incomplete');
      world.setWelcomePreview?.(true);
      setEnterLoadingStage(t('出生画面暂未就绪，请重试。'),{retry:true,onRetry:session.started?enterWorld:onRetry});
      setWelcomeEntryDisabled(false);
      return false;
    }
    if(collisionReady&&inputReady){
      $('loading').hidden=true;$('welcome').hidden=true;
      setEnterLoadingStage._clear?.();
    }
    const maskHiddenAtMs=entryNow();
    if(activeEntryTiming)activeEntryTiming.maskHiddenAtMs=maskHiddenAtMs;
    markEnterPhase('enter-mask-hidden',maskHiddenAtMs-t0);
    recordEnterFrameTiming(t0,last);
    for(const id of hudIds)$(id).hidden=false;
    if(typeof document!=='undefined'&&document.activeElement&&document.activeElement!==$('world')){
      try{document.activeElement.blur?.();}catch{}
    }
    try{$('world')?.focus?.({preventScroll:true});}catch{}
    const inputReadyAtMs=entryNow();
    if(activeEntryTiming)activeEntryTiming.inputReadyAtMs=inputReadyAtMs;
    markEnterPhase('enter-movable',inputReadyAtMs-t0);
    if(typeof performance?.mark==='function'){
      try{
        performance.mark('r14-enter-movable');
        performance.measure('r14-confirm-to-movable','r14-confirm-resident','r14-enter-movable');
      }catch{}
    }
    hud?.update(worldState??world.getState());
    showDesktopKeyHint();
    markEnterPhase('enter-first-responsive-frame',entryNow()-t0);
    scheduleDeferredEnterWork([
      ()=>loadGameplayModules(),
      ()=>mountV7Overlays(),
      async()=>{
        if(!economyUi){
          await bindEconomy();
          await releaseStaleGarageVehicles();
          taxiReceipt=readPendingTaxiReceipt();
        }
      },
      ()=>{
        if(!canBackgroundPrewarm()||navigator.onLine===false)return;
        void ensureMap().catch(()=>{});
      },
    ]);
    finishEntryTiming(activeEntryTiming,'ok');
    return true;
  }catch(error){
    console.error('进入世界失败',error);
    finishEntryTiming(activeEntryTiming,'failed',error?.message||'enter-world-error');
    setEnterLoadingStage(t('进入世界失败，请重试。'),{retry:true,onRetry:session.started?enterWorld:onRetry});
    setWelcomeEntryDisabled(false);
    return false;
  }finally{
    enteringWorld=false;
  }
}
async function start(){
  if(session.started||resumingJourney||startingWorld||pendingStart)return;
  if(!world){queueWelcomeEntry('start');return;}
  bootOrchestrator?.markMilestone?.('confirm');
  const confirmAttempt=pendingConfirmAttempt||createConfirmAttempt('start');
  pendingConfirmAttempt=null;
  startingWorld=true;
  const myGen=++entryAttemptGen;
  invalidateEntryPrewarm();
  invalidateEntryModuleWarmup('confirm');
  const initialHome=phoneEconomy?.homeSpawnId&&housingSpec(phoneEconomy.homeSpawnId);
  let targetInfo=resolveEntryTargetInfo(initialHome);
  const timing=beginEntryTiming(targetInfo,confirmAttempt);
  const abortWithRetry=(zhMsg,enMsg,reason)=>{
    if(myGen===entryAttemptGen)entryAttemptGen+=1;
    stopSpawnHydrationDriver();
    invalidateEntryPrewarm();
    world.setWelcomePreview?.(true);
    const msg=localizedText({zh:zhMsg,en:enMsg});
    finishEntryTiming(timing,appSuspended?'suspended':'failed',reason);
    setWelcomeBootStatus(msg);
    setEnterLoadingStage(msg,{retry:true,onRetry:start});
    toast(msg,{safety:true});
  };
  setEnterLoadingStage(entryStageMessage(targetInfo.label,'准备系统…','preparing systems…'));
  try{
  // Explicitly left welcome phase after confirm: promote only the single latest target chunk while systems warm up.
  if(targetInfo.chunkKey&&!appSuspended){
    world.setWelcomePreview?.(false,{skipSpawnHydrate:true,deferNeighborhoodReload:true});
    void prewarmSingleEntryChunk(targetInfo.chunkKey,myGen);
  }
  const sysStart=entryNow();
  if((hudReadyPromise||backgroundSystemsPromise)&&(!hud||!journey)){
    resumingJourney=true;
    setWelcomeEntryDisabled(true);
    setWelcomeBootStatus(entryStageMessage(targetInfo.label,'准备基础系统（后台服务）…','preparing background services…'));
    setEnterLoadingStage(entryStageMessage(targetInfo.label,'准备基础系统（后台服务）…','preparing background services…'));
    try{await (hudReadyPromise||backgroundSystemsPromise);}
    catch(error){console.error('后台系统初始化失败',error);setWelcomeBootStatus(t('基础系统加载失败，请重试。'));setEnterLoadingStage(t('基础系统加载失败，请重试。'),{retry:true,onRetry:start});}
    finally{resumingJourney=false;setWelcomeEntryDisabled(false);}
  }
  if(!hud||!journey){
    resumingJourney=true;
    setWelcomeEntryDisabled(true);
    setWelcomeBootStatus(entryStageMessage(targetInfo.label,'加载街区功能模块…','loading district modules…'));
    setEnterLoadingStage(entryStageMessage(targetInfo.label,'加载街区功能模块…','loading district modules…'));
    try{await ensureGameplayRuntime();await ensureGameplayHud();}
    catch(error){console.error('后台系统初始化失败',error);setWelcomeBootStatus(t('基础系统加载失败，请重试。'));setEnterLoadingStage(t('基础系统加载失败，请重试。'),{retry:true,onRetry:start});}
    finally{resumingJourney=false;setWelcomeEntryDisabled(false);}
  }
  timing.stages.systemsMs=Math.max(0,entryNow()-sysStart);
  if(myGen!==entryAttemptGen){finishEntryTiming(timing,'superseded','superseded-after-systems');return;}
  if(appSuspended){abortWithRetry('页面已挂起，请点击重试继续进入。','Page was suspended. Tap retry to continue.','suspended-after-systems');return;}
  if(!hud||!journey){finishEntryTiming(timing,'failed','runtime-not-ready');setEnterLoadingStage(t('基础系统加载失败，请重试。'),{retry:true,onRetry:start});return;}
  const econStart=entryNow();
  if(!economyUi){
    resumingJourney=true;
    setWelcomeEntryDisabled(true);
    try{await bindEconomy();await releaseStaleGarageVehicles();taxiReceipt=readPendingTaxiReceipt();}
    catch(error){console.error('经济系统初始化失败',error);}
    finally{resumingJourney=false;setWelcomeEntryDisabled(false);}
  }
  timing.stages.economyMs=Math.max(0,entryNow()-econStart);
  if(myGen!==entryAttemptGen){finishEntryTiming(timing,'superseded','superseded-after-economy');return;}
  if(appSuspended){abortWithRetry('页面已挂起，请点击重试继续进入。','Page was suspended. Tap retry to continue.','suspended-after-economy');return;}
  const home=phoneEconomy?.homeSpawnId&&housingSpec(phoneEconomy.homeSpawnId);
  targetInfo=resolveEntryTargetInfo(home);
  timing.mode=targetInfo.mode;timing.targetLabel=targetInfo.label;timing.targetChunkKey=targetInfo.chunkKey;
  if(firstSpawn?.target.kind==='anchor'&&!readProgress()){
    const travelStart=entryNow();
    const travelOutcome=await spawnHydrationCoordinator.runFirstSpawnTravel({
      target:firstSpawn.target,
      quickTravel:(params,opts={})=>driveEntryStep(world.quickTravelTo(params,{...opts,timeoutMs:opts?.timeoutMs??entryStallTimeoutMs})),
      setWelcomePreview:(enabled,opts)=>world.setWelcomePreview?.(enabled,opts),
      onBeforeStart:()=>{resumingJourney=true;setWelcomeEntryDisabled(true);setEnterLoadingStage(entryStageMessage(targetInfo.label,'加载出生街景…','loading starting streets…'));},
      onPermanentFailure:({poiId,anchorId,reason})=>{
        console.warn('[v3-spawn] 所选出生点锚点不可用，降级默认出生点:',{poiId,anchorId,reason});
        firstSpawn=null;
        toast(t('所选落点暂不可用，将从城市起点进入。'),{safety:true});
      },
      onTransientFailure:({poiId,anchorId,reason,error})=>{
        if(error)console.warn('[v3-spawn] 首次出生点传送异常，保留选点待重试:',error);
        else console.warn('[v3-spawn] 首次出生点传送临时失败，保留选点待重试:',{poiId,anchorId,reason});
      },
      onFinally:()=>{stopSpawnHydrationDriver();resumingJourney=false;setWelcomeEntryDisabled(false);},
    });
    timing.stages.travelMs=Math.max(0,entryNow()-travelStart);
    if(myGen!==entryAttemptGen){finishEntryTiming(timing,'superseded','superseded-after-travel');return;}
    if(appSuspended){abortWithRetry('页面已挂起，请点击重试继续进入。','Page was suspended. Tap retry to continue.','suspended-after-travel');return;}
    if(travelOutcome.abortStart){
      abortWithRetry(`${targetInfo.label}街景暂未就绪，请点击重试。`,`${targetInfo.label} is not ready yet. Please retry.`,travelOutcome.reason||'first-spawn-transient-failure');
      return;
    }
  }else if(home){
    resumingJourney=true;setWelcomeEntryDisabled(true);setTargetStage('恢复落户点…','home…');
    invalidateSpawnHydration();world.setWelcomePreview?.(false,{skipSpawnHydrate:true,deferNeighborhoodReload:true});
    let homeErr=null,t0=entryNow();
    try{
      const r=await refreshHomeLease();
      if(!r.ok)homeErr=r.reason;
      else if(r.homeId===home.id&&!await driveEntryStep(world.restoreHomeSpawn(home.id)))homeErr='restore-home-false';
    }catch(e){homeErr=e?.message||'restore-home-error';}
    finally{invalidateSpawnHydration();stopSpawnHydrationDriver();resumingJourney=false;setWelcomeEntryDisabled(false);}
    timing.stages.restoreMs=Math.max(0,entryNow()-t0);
    if(myGen!==entryAttemptGen){finishEntryTiming(timing,'superseded','superseded-after-home');return;}
    if(appSuspended){abortWithRetry('页面已挂起，请点击重试继续进入。','Page was suspended. Tap retry to continue.','suspended-after-home');return;}
    if(homeErr){
      abortWithRetry(`${targetInfo.label}落点暂未就绪，请点击重试。`,`Could not restore ${targetInfo.label}. Please retry.`,homeErr);
      return;
    }
  }
  if(!appSuspended){
    if(world?.ensureSpawnChunkHydrated){
      const hydrateStart=entryNow();
      setWelcomeEntryDisabled(true);
      setWelcomeBootStatus(entryStageMessage(targetInfo.label,'加载出生街景…','loading starting streets…'));
      setEnterLoadingStage(entryStageMessage(targetInfo.label,'加载出生街景…','loading starting streets…'));
      // Exit welcome preview before hydrating spawn chunk so chunk pipeline prioritizes target spawn.
      world.setWelcomePreview?.(false,{skipSpawnHydrate:true});
      let hydrated=false;
      try{hydrated=Boolean(await hydrateSpawnChunkCoalesced());}
      catch{hydrated=false;}
      finally{setWelcomeEntryDisabled(false);}
      timing.stages.hydrateMs=Math.max(0,entryNow()-hydrateStart);
      if(myGen!==entryAttemptGen){finishEntryTiming(timing,'superseded','superseded-after-hydrate');return;}
      if(!hydrated||appSuspended){
        abortWithRetry(`${targetInfo.label}地形暂未就绪，请稍后重试。`,`${targetInfo.label} terrain is not ready yet. Please retry.`,appSuspended?'suspended-after-hydrate':'hydrate-false');
        return;
      }
      bootOrchestrator?.markMilestone?.('spawnChunk',{mainThreadMs:timing.stages.hydrateMs});
      world.scheduleSpawnCameraWarmup?.();
    }
    setWelcomeBootStatus(t('已就绪，正在进入长沙…'));
    setEnterLoadingStage(entryStageMessage(targetInfo.label,'准备首帧画面…','rendering first frame…'));
    pendingEnterRetry=start;
    if(typeof restoreRoamingSettings==='function')restoreRoamingSettings(typeof readProgress==='function'?readProgress():null);
    if(!await enterWorld())return;
    saveProgress();
  }else{
    abortWithRetry('页面已挂起，请点击重试继续进入。','Page was suspended. Tap retry to continue.','suspended-before-enter');
  }
  }finally{
    startingWorld=false;
  }
}
async function continueJourney(){
  if(!activityAllowed('load_save'))return;
  if(session.started||resumingJourney||pendingStart)return;
  if(!world){queueWelcomeEntry('continue');return;}
  const state=readProgress();
  if(!state)return start();
  resumingJourney=true;
  setWelcomeEntryDisabled(true);
  setWelcomeBootStatus(t('正在准备系统…'));
  setEnterLoadingStage(t('正在准备系统…'));
  try{
    await yieldLoadingPaint();
    if((hudReadyPromise||backgroundSystemsPromise)&&(!hud||!journey)){
      setWelcomeBootStatus(t('正在准备基础系统…'));
      setEnterLoadingStage(t('正在准备基础系统…'));
      try{await (hudReadyPromise||backgroundSystemsPromise);}
      catch(error){console.error('后台系统初始化失败',error);}
    }
    if(!hud||!journey){
      setWelcomeBootStatus(t('正在准备基础系统…'));
      setEnterLoadingStage(t('正在准备基础系统…'));
      await ensureGameplayRuntime();await ensureGameplayHud();
    }
    if(!hud||!journey)throw new Error(t('基础系统暂未就绪'));
    setWelcomeBootStatus(t('正在恢复存档进度…'));
    setEnterLoadingStage(t('正在恢复存档进度…'));
    const changed=state.worldVersion!=null&&state.worldVersion!==worldVersion();
    if(!economyUi)await bindEconomy();
    await economyReady;
    await releaseStaleGarageVehicles();
    const savedVehicle=state.mobility?.vehicleKind;
    const ownsVehicle=scooterSession?.entitlement(savedVehicle).source==='owned'&&!isGaragedVehicle(savedVehicle);
    const eligibleState=savedVehicle&&savedVehicle!=='bike'&&!ownsVehicle
      ?{...state,mobility:{...state.mobility,mode:'walk',vehicleKind:'bike'}}:state;
    if(savedVehicle&&ownsVehicle)await scooterSession.select(savedVehicle,{restore:true});
    const resume=changed?{...eligibleState,x:manifest.start.x,z:manifest.start.z,y:undefined,
      yaw:0,pitch:-.12,mobility:{distanceRidden:state.mobility?.distanceRidden}}:eligibleState;
    world.setWelcomePreview?.(false,{skipSpawnHydrate:true,deferNeighborhoodReload:true});
    setWelcomeBootStatus(t('正在加载出生街景…'));
    setEnterLoadingStage(t('正在加载出生街景…'));
    const safeStart=changed?world.getState():null;
    let restored=await driveWithStartupFrames(world.restore(resume),{targetKey:'restore',takeover:true});
    if(changed&&!restored){
      restored=await driveWithStartupFrames(world.restore({...resume,x:safeStart.x,z:safeStart.z,y:safeStart.y}),{targetKey:'restore',takeover:true});
    }
    if(appSuspended){
      if(!session.started&&!$('welcome').hidden)world.setWelcomePreview?.(true);
      const suspendedMsg=t('页面已挂起，请点击重试继续恢复。');
      setWelcomeBootStatus(suspendedMsg);
      setEnterLoadingStage(suspendedMsg,{retry:true,onRetry:continueJourney});
      return;
    }
    if(changed&&!restored){
      stopSpawnHydrationDriver();
      if(!session.started&&!$('welcome').hidden)world.setWelcomePreview?.(true);
      const failedMsg=localizedText({
        zh:'地图已更新，起点区块暂未就绪，已保留原存档，请点击重试。',
        en:'The map changed and the starting block is not ready yet. Your save was kept; please retry.',
      });
      setWelcomeBootStatus(failedMsg);
      setEnterLoadingStage(failedMsg,{retry:true,onRetry:continueJourney});
      toast(failedMsg,{safety:true});
      return;
    }
    if(restored)world.scheduleSpawnCameraWarmup?.();
    if(changed)toast(localizedText({zh:'地图已更新，已保留生活进度并返回安全起点。',en:'The map changed. Your progress was kept and you returned to a safe starting point.'}),{safety:true});
    else if(!restored)toast(t('原位置暂不可用，将从当前安全起点继续。'),{safety:true});
    manualTimeOrWeatherSwitch=Boolean(state.manualTimeOrWeatherSwitch);
    visited=new Set(state.visited||[]);
    journey=createJourney({pois,saved:state.journey,legacyVisited:state.visited||[],distance:state.distanceWalked,distanceRidden:state.mobility?.distanceRidden});
    await restoreAlbumProgress(true);
    if(typeof restoreRoamingSettings==='function')restoreRoamingSettings(state);
    const pref=state.photoPreferences;
    syncPhotographyOptions();
    setPhotographyFilter(pref?.filter);
    setPhoneCameraFilter(pref?.phoneFilter,{persist:false});
    if(Number.isFinite(pref?.fov))$('photo-zoom').value=pref.fov;
    if(['16:9','1:1','9:16'].includes(pref?.ratio))$('photo-ratio').value=pref.ratio;
    if(typeof pref?.npcs==='boolean')$('photo-npcs').checked=pref.npcs;
    world.setCameraFov(state.cameraFov||65);
    let appearance=state.characterIdentity;
    if(!appearance){
      if(state.playerAppearance){
        const {readPlayerAppearance}=await loadCharacterCreatorModule();
        appearance=readPlayerAppearance(state.playerAppearance);
      }else appearance=normalizePlayerAppearance(undefined);
    }
    playerAppearance=normalizeCharacterIdentityV2(appearance);
    setWelcomeBootStatus(t('已就绪，正在进入长沙…'));
    setEnterLoadingStage(t('正在准备街景…'));
    pendingEnterRetry=continueJourney;
    if(!await enterWorld())return;
    if(state.helpOpen===true)showPanel('help-panel');
    const destination=resumeDestination(state,journey.exploration,pois);
    if(destination)void planRoute(destination,{track:false,closePanel:false});
  }catch(error){
    stopSpawnHydrationDriver();
    if(!session.started&&!$('welcome').hidden)world.setWelcomePreview?.(true);
    const msg=localizedText({zh:error?.message?`生活进度暂时无法恢复：${error.message}`:'生活进度暂时无法恢复，请重试。',en:error?.message?`Could not restore your progress: ${error.message}`:'Could not restore your progress. Please retry.'});
    setWelcomeBootStatus(msg);
    setEnterLoadingStage(msg,{retry:true,onRetry:continueJourney});
    toast(msg,{safety:true});
  }finally{
    stopSpawnHydrationDriver();
    pendingEnterRetry=null;
    resumingJourney=false;
    setWelcomeEntryDisabled(false);
  }
}

let selectedPhoneCameraFilter='natural';
const availablePhoneCameraFilters=()=>getAvailableCameraFilters(phoneOS?.getState().phoneId);
const currentPhoneCameraFilter=()=>availablePhoneCameraFilters().includes(selectedPhoneCameraFilter)
  ?selectedPhoneCameraFilter:'natural';

function populatePhoneCameraSelect(select){
  select.replaceChildren(...availablePhoneCameraFilters().map(id=>new Option(t(cameraFilterLabel(id)),id)));
  select.value=currentPhoneCameraFilter();
}
function syncPhoneCameraControl(){
  if(!phoneOS)return;
  const select=$('phone-camera-filter');
  if(select)populatePhoneCameraSelect(select);
}
function setPhoneCameraFilter(id,{persist=true}={}){
  selectedPhoneCameraFilter=typeof id==='string'?id:'natural';
  syncPhoneCameraControl();
  if(persist)saveProgress();
}

// Preserve the world's capture evidence while the album receives the processed PNG.
const processedCaptureEvidence=new WeakMap();
const albumCaptureWorld={
  getState:()=>world.getState(),
  getLastCapture:blob=>processedCaptureEvidence.get(blob)??world.getLastCapture(blob),
  async capture(options){
    const filter=currentPhoneCameraFilter();
    const raw=await world.capture({...options,filter:'none'});
    if(filter==='natural')return raw;
    const evidence=world.getLastCapture(raw);
    const bitmap=await createImageBitmap(raw);
    const canvas=document.createElement('canvas');
    canvas.width=bitmap.width;
    canvas.height=bitmap.height;
    try{
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(bitmap,0,0);
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
      ctx.putImageData(applyCameraFilterToImageData(pixels,filter),0,0);
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(
        value=>value?resolve(value):reject(new Error(t('照片编码失败'))),'image/png'));
      processedCaptureEvidence.set(blob,evidence);
      return blob;
    }finally{
      bitmap.close();
      canvas.width=canvas.height=0;
    }
  },
};

let customPostcardModulePromise=null;
function loadCustomPostcardModule(){return customPostcardModulePromise??=import('./custom-postcard.mjs');}
let characterCreatorModulePromise=null,characterCreatorPromise=null,pendingCharacterCreatorOptions=null,openCharacterCreator=async options=>{
  pendingCharacterCreatorOptions=options??{};
};
function loadCharacterCreatorModule(){
  return characterCreatorModulePromise??=import('./app-character-creator.mjs').catch(error=>{
    characterCreatorModulePromise=null;
    throw error;
  });
}
let albumController=null,albumControllerPromise=null,postcardExport=null;
function albumUiContext(){return {
  $,
  get journey(){return journey;},
  get db(){return db;},set db(value){db=value;},
  get dbAction(){return dbAction;},
  get photoScores(){return photoScores;},
  get refreshCompletionCard(){return refreshCompletionCard;},
  get toast(){return toast;},
  get world(){return phoneOS&&world ? albumCaptureWorld : world;},
  get session(){return session;},
  get captureRequest(){return captureRequest;},set captureRequest(value){captureRequest=value;},
  get encodingRequest(){return encodingRequest;},set encodingRequest(value){encodingRequest=value;},
  get poiChronicles(){return poiChronicles;},
  get previewMeta(){return previewMeta;},set previewMeta(value){previewMeta=value;},
  get manualTimeOrWeatherSwitch(){return manualTimeOrWeatherSwitch;},
  get previewBlob(){return previewBlob;},set previewBlob(value){previewBlob=value;},
  get showPanel(){return showPanel;},
  get pendingPhotoSaves(){return pendingPhotoSaves;},
  get savedPhotoIds(){return savedPhotoIds;},
  get currentCompletion(){return currentCompletion;},
  get saveProgress(){return saveProgress;},
  get hud(){return hud;},
  get updatePassport(){return updatePassport;},
  get escapeHtml(){return escapeHtml;},
  get postcardScopes(){return postcardScopes;},
  get postcardPreviews(){return postcardPreviews;},
  get previewUrl(){return previewUrl;},set previewUrl(value){previewUrl=value;},
  get albumUrls(){return albumUrls;},
  get albumCards(){return albumCards;},
  get albumRequest(){return albumRequest;},set albumRequest(value){albumRequest=value;},
  get albumItems(){return albumItems;},set albumItems(value){albumItems=value;},
  get selectedPhotos(){return selectedPhotos;},
  get albumViewerUrl(){return albumViewerUrl;},set albumViewerUrl(value){albumViewerUrl=value;},
  get albumViewerPhoto(){return albumViewerPhoto;},set albumViewerPhoto(value){albumViewerPhoto=value;},
  get postcardExport(){return postcardExport;},
  get poiNarrativesEn(){return poiNarrativesEn;},
  get photoPageHidden(){return photoPageHidden;},
  get albumDimensions(){return albumDimensions;},
  get download(){return download;},
  get panelRevision(){return panelRevision;},
  get photoLookupRequest(){return photoLookupRequest;},set photoLookupRequest(value){photoLookupRequest=value;},
  get postcardButtons(){return postcardButtons;},
  get confirm(){return requestConfirm;}
};}
function getAlbumController(){
  if(albumController)return Promise.resolve(albumController);
  if(typeof createAlbumController==='function'){
    if(!postcardExport&&typeof createExportLock==='function')postcardExport=createExportLock();
    albumController=createAlbumController(albumUiContext());
    return Promise.resolve(albumController);
  }
  return albumControllerPromise??=(async()=>{
    const [{createAlbumController:create},{createExportLock:createLock}]=await Promise.all([
      import('./app-album.mjs'),
      import('./postcard-zip.mjs'),
    ]);
    postcardExport??=createLock();
    albumController=create(albumUiContext());
    albumController.syncPhotographyOptions();
    return albumController;
  })();
}
const initDb=()=>getAlbumController().then(c=>c.initDb());
const restoreAlbumProgress=(...args)=>getAlbumController().then(c=>c.restoreAlbumProgress(...args));
const takePhoto=(...args)=>getAlbumController().then(c=>c.takePhoto(...args));
const savePhoto=(...args)=>getAlbumController().then(c=>c.savePhoto(...args));
const photographyFilters=()=>albumController?albumController.photographyFilters():[];
const toastWithRewards=(...args)=>albumController?albumController.toastWithRewards(...args):getAlbumController().then(c=>c.toastWithRewards(...args));
const syncPhotographyOptions=()=>albumController?.syncPhotographyOptions();
const setPhotographyFilter=(...args)=>{if(albumController)albumController.setPhotographyFilter(...args);else void getAlbumController().then(c=>c.setPhotographyFilter(...args));};
const clearStyledPostcard=(...args)=>albumController?.clearStyledPostcard(...args);
const clearPreview=(...args)=>albumController?.clearPreview(...args);
const showPreviewImage=(...args)=>getAlbumController().then(c=>c.showPreviewImage(...args));
const releaseAlbumCardUrls=()=>albumController?.releaseAlbumCardUrls();
const restoreAlbumCardUrls=()=>albumController?.restoreAlbumCardUrls();
const clearAlbum=(...args)=>albumController?.clearAlbum(...args);
const clearAlbumViewer=(...args)=>albumController?.clearAlbumViewer(...args);
const syncAlbumSelection=()=>albumController?.syncAlbumSelection();
const renderAlbum=(...args)=>getAlbumController().then(c=>c.renderAlbum(...args));
const openAlbum=(...args)=>getAlbumController().then(c=>c.openAlbum(...args));
const loadAlbum=(...args)=>getAlbumController().then(c=>c.loadAlbum(...args));
const renderAlbumPhoto=(...args)=>getAlbumController().then(c=>c.renderAlbumPhoto(...args));
const openPhotoById=(...args)=>getAlbumController().then(c=>c.openPhotoById(...args));
const postcardFilter=scope=>albumController?albumController.postcardFilter(scope):'';
const exportCustomPostcard=(...args)=>getAlbumController().then(c=>c.exportCustomPostcard(...args));
const exportAlbumBatch=(...args)=>getAlbumController().then(c=>c.exportAlbumBatch(...args));
const grantPhotoUnlocks=(...args)=>albumController?albumController.grantPhotoUnlocks(...args):getAlbumController().then(c=>c.grantPhotoUnlocks(...args));
const openAlbumPhoto=(...args)=>getAlbumController().then(c=>c.openAlbumPhoto(...args));


async function dbAction(mode,fn){if(!db)db=await initDb();return new Promise((resolve,reject)=>{const tx=db.transaction('photos',mode);let result;try{result=fn(tx.objectStore('photos'));}catch(e){reject(e);return;}tx.oncomplete=()=>resolve(result?.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error(t('存储事务未完成')));});}
function download(blob,filename){
  const run=({downloadBlob:dl})=>{dl(blob,filename);toast(t('已触发照片下载，请在浏览器下载记录中查看。'));};
  if(typeof downloadBlob==='function')run({downloadBlob});
  else void import('./postcard-zip.mjs').then(run).catch(error=>toast(error?.message||t('下载未完成'),{safety:true}));
}




const albumDimensions=['type','time','weather','filter'];
const albumUrls=[];
const albumCards=new Map(),selectedPhotos=new Set();
let albumViewerUrl,albumRequest=0,albumItems=null,albumViewerPhoto=null,photoPageHidden=false;
const postcardButtons=['export-preview-postcard','export-album-postcard'];
const postcardScopes=['preview','album'];
const postcardPreviews=new Map();



























let photoLookupRequest=0;






function trackLookout(id){
  if(id&&!experience.get(id))return;
  journey.track(id);
  if(id){
    const place=experience.get(id);
    navigationFocus.selectPlace({id,name:place?.name??id,world:place?.world});
  }else{
    navigationFocus.clearPlace();
  }
  saveProgress();
  hud.update(world.getState());
  hud?.syncRideHud?.({...world?.getTravelState?.(),photoMode:!explorationVisible()});
}
let voiceUnsupportedNotified=false;
function playNpcVoice(audioPath){
  if(!audio||!audioPath)return Promise.resolve(false);
  return audio.playVoiceClip(audioPath,{onUnsupported:message=>{if(!voiceUnsupportedNotified){voiceUnsupportedNotified=true;toast(message);}}});
}
function syncNpcPortrait(role,seed){
  const portrait=resolveNpcPortrait(pack6Art,role,seed);
  if(portrait){
    $('npc-portrait').src='./'+portrait.path;
    $('npc-portrait').alt=message`${portrait.name||t('路人')}像素立绘`;
    $('npc-portrait-frame').hidden=false;
  }else{
    $('npc-portrait-frame').hidden=true;
  }
  return portrait;
}
function syncNpcVoiceButton(audioPath){
  if(audioPath){$('npc-voice').hidden=false;$('npc-voice').dataset.voicePath=audioPath;}
  else{$('npc-voice').hidden=true;delete $('npc-voice').dataset.voicePath;}
}
// Each silhouette has its own headwear, costume and handheld prop on a 32px grid.
const neighbourArt={
  zhou:{coat:'#9f4840',sky:'#f4cb96',hair:'M7 13V8h3V5h9v2h4v6h-4V9h-7v4z M21 7V4h5v5z',
    detail:'<path fill="#f3d8a1" d="M10 22h3v3h6v-3h3v10H10z"/><path fill="#476660" d="M19 26h9v3h-2v2h-6z"/><path stroke="#fff0c4" d="M22 24v-2h1v-2m3 5v-3"/>'},
  chen:{coat:'#4f687a',sky:'#bbcccd',hair:'M7 12V8h2V6h12v2h3v4h-4V9h-9v4z',
    detail:'<path fill="none" stroke="#504c47" d="M9 13h5v3H9zm5 1h3m0-1h5v3h-5z"/><path fill="#ddd0ad" d="M13 18h6v1h-6z M9 23l5 3-2 2z"/><path fill="#ceac75" d="M19 24h7v7h-7z"/><path fill="#695944" d="M21 26h4v2h-4z"/>'},
  aman:{coat:'#446b62',sky:'#e9baaf',hair:'M7 19V9h3V6h11v2h3v14h-4V11h-4V9h-4v4H9v7z',
    detail:'<path fill="#963f42" d="M7 9V7h2V5h5V3h6v2h4v3h-3v2z"/><path fill="#d1af81" d="M10 23h3v3h7v-3h2v9H10z"/><path stroke="#613f35" stroke-width="2" d="m22 29 5-11"/><path fill="#37516a" d="M26 19v-4h2v4z M13 28h3v2h-3z"/>'}
};
function namedPortrait(id){
  const art=neighbourArt[id];
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges"><rect width="32" height="32" fill="${art.sky}"/><path fill="#fff1ce" d="M2 4h5v1H2zm23 9h6v1h-6z"/><path fill="${art.coat}" d="M2 32v-5h3v-4h6v-2h9v2h6v3h3v6z"/><path fill="#bd8364" d="M13 18h6v6h-6z"/><path fill="#f1bc91" d="M9 9h13v8h-2v3h-3v1h-4v-2h-3v-3H8v-4h1z"/><path fill="#523e39" d="${art.hair} M11 13h2v1h-2zm7 0h2v1h-2z"/><path fill="#b97860" d="M15 14h1v3h-2v-1h1zm-2 4h5v1h-5z"/>${art.detail}</svg>`;
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}
function renderNamedNpc(feedback){
  const context={...npcConversation,locale:getLocale()};
  const dialogue=getNamedNpcDialog(context.namedNpcId,journey,context,getLocale());
  $('npc-name').textContent=dialogue.title;
  $('npc-zone').textContent=`${dialogue.badge} · ${dialogue.role}`;
  $('npc-message').textContent=[...new Set([...dialogue.lines,...(feedback?[feedback]:[])])].join('\n');
  npcConversation.deepTalkLines=dialogue.deepTalkLines??dialogue.lines;
  $('npc-more').hidden=!npcConversation.deepTalkLines.length;
  $('npc-more').textContent=t('继续深聊');
  const choices=$('npc-story-choices');
  choices.hidden=!dialogue.choices.length;
  choices.replaceChildren(...dialogue.choices.map(choice=>{
    const button=document.createElement('button');
    button.type='button';button.className='secondary';button.dataset.storyChoice=choice.id;
    const detail=document.createElement('small');detail.textContent=choice.detail;
    button.append(choice.label,detail);
    button.onclick=()=>{
      const result=applyNamedNpcChoice(journey,context.namedNpcId,choice.id,context);
      if(result.changed){
        if(result.unlocked.length)syncPhotographyOptions();
        saveProgress();hud.update(world.getState());
        renderNamedNpc(result.feedback);
        (choices.firstElementChild??$('npc-done')).focus();
      }
      if(result.unlocked.length)toastWithRewards(result.feedback,result.unlocked);
    };
    return button;
  }));
  return dialogue;
}
function openNpc(result){
  world.pauseNpcForInteraction?.(result.npcId??result.id??result.npcSeed);
  $('npc-ask').hidden=Boolean(result.namedNpcId);
  if(result.namedNpcId){
    if(!journey)return;
    const storyKey=namedNpcStoryKey(result.namedNpcId);
    npcConversation={...result,namedNpcId:storyKey};
    journey.mergeNpcMemory(storyKey,{met:true});
    const dialogue=renderNamedNpc();
    $('npc-portrait').src=namedPortrait(storyKey);
    $('npc-portrait').alt=message`${dialogue.title}像素立绘`;
    $('npc-portrait-frame').hidden=false;
    const role=dialogue.voiceBucketRole??{zhou:'shop-assistant',chen:'local-elder',aman:'student'}[storyKey];
    const buckets=Object.values(npcDialoguesV2?.byBucket??{}).filter(bucket=>bucket.roleKey===role);
    const bucket=buckets.find(b=>b.zoneId==='wuyi'&&b.time===currentTime)??buckets[0];
    const entry=bucket?.entries?.[storyKey==='chen'?1:0]??bucket?.entries?.[0];
    npcConversation.activeVoicePath=entry?.audioPath;
    npcConversation.turn=0;
    syncNpcVoiceButton(entry?.audioPath);
    if(entry?.audioPath)void playNpcVoice(entry.audioPath);
    showNpcDialog();
    journey.talk({...result,name:dialogue.title,role:dialogue.role,message:$('npc-message').textContent});
    saveProgress();hud.update(world.getState());
    return;
  }
  $('npc-story-choices').hidden=true;
  $('npc-story-choices').replaceChildren();
  const local=representativeDialogue(result.representativePlace,currentTime);
  const state=world.getState(),poiMap=new Map(pois.map(p=>[p.id,p])),zoneOpts={inWuyi:result.inWuyi,ambience:world.getAmbience()};
  const zoneId=npcDialoguesV2?resolveDialogueZoneV2(state,poiMap,zoneOpts):resolveDialogueZone(state,poiMap,zoneOpts);
  const persona=resolveNpcPersona(result.npcSeed,result.role,zoneId);
  const npcClockHour=world.getClockState?.({roaming:true})?.hour??null;
  const npcDistrict=districtAt(state,districtBoundaries)?.name||local?.label||DIALOGUE_ZONE_LABELS[zoneId]||null;
  const npcHeld=getHeldFood();
  const pickOptions={
    zoneId,role:persona,time:currentTime,weather:state.weather,npcSeed:result.npcSeed,
    hour:Number.isFinite(npcClockHour)?npcClockHour:null,
    district:npcDistrict,
    held:npcHeld?{kind:npcHeld.kind??null,sku:npcHeld.sku??npcHeld.id??null,name:npcHeld.name??null}:null,
  };
  recordEasterEggAction('talk-npc');
  const dialogue=dialoguePicker?.pick(pickOptions)??null;
  const roleLabel=dialogue?.role||persona.role||result.name;
  const roleKey=dialogue?.roleKey||persona.roleKey;
  const portrait=syncNpcPortrait(roleKey,result.npcSeed);
  const greetingAudioPath=local?null:dialogue?.greetingAudioPath||dialogue?.audioPath||null;
  npcConversation={...result,zoneId,persona,dialogue,pickOptions,local,turn:0,portrait,activeVoicePath:greetingAudioPath};
  $('npc-name').textContent=t(dialogue?roleLabel:result.name);
  $('npc-zone').textContent=t(local?.label||dialogue?.zoneLabel||DIALOGUE_ZONE_LABELS[zoneId]||'长沙街头');
  const choices={
    '散步的市民':t('我在这边走走。想找哪处风景，可以问我一个方向；路还是要沿着入口和人行道走。'),
    '旅行者':t('我也在找拍照的位置。同一个地方，换个方向看会很不一样。要不要一起留张合影？'),
    '附近的上班族':t('歇一会儿再走吧。想找附近的地方，可以看看地图，也可以问我方向。'),
  };
  const districtGreeting=resolveDistrictNpcGreeting({
    district:local?.label||dialogue?.zoneLabel||DIALOGUE_ZONE_LABELS[zoneId]||'',
    zoneId,
    locale:getLocale(),
  });
  $('npc-message').textContent=local?.line||dialogue?.greeting||districtGreeting||choices[result.role]||t('你好，今天想去哪里逛逛？');
  $('npc-more').hidden=!dialogue;
  $('npc-more').textContent=t('再聊聊');
  syncNpcVoiceButton(greetingAudioPath);
  showNpcDialog();
  if(greetingAudioPath)void playNpcVoice(greetingAudioPath);
  journey.talk({...result,name:dialogue?roleLabel:result.name,role:roleLabel,roleKey,zoneId,message:$('npc-message').textContent,portraitPath:portrait?.path??null,greetingAudioPath});saveProgress();hud.update(world.getState());
}
function showNpcDialog(){
  showPanel('npc-dialog');
  // Start on the text instead of the close button. Tab still reaches the controls.
  const message=$('npc-message');
  message.tabIndex=-1;
  message.focus({preventScroll:true});
}
function refocusNpcDialogText(event){
  const panel=$('npc-dialog');
  if(session.panel!=='npc-dialog'||panel.hidden||!panel.contains(event.target))return;
  if(event.target.closest('button, a, input, textarea, select, summary, [contenteditable]'))return;
  $('npc-message').focus({preventScroll:true});
}
function advanceNpcDialogKey(event){
  if(session.panel!=='npc-dialog'||$('npc-dialog')?.hidden!==false||$('npc-more')?.hidden!==false)return;
  if(event.defaultPrevented||event.repeat||event.ctrlKey||event.metaKey||event.altKey||event.isComposing||event.keyCode===229)return;
  if(!['Enter','Space','KeyE'].includes(event.code))return;
  const active=document.activeElement;
  if(active?.isContentEditable||['BUTTON','A','INPUT','TEXTAREA','SELECT','SUMMARY'].includes(active?.tagName))return;
  const canAdvance=npcConversation?.namedNpcId ? npcConversation.deepTalkLines?.length : npcConversation?.dialogue;
  if(!canAdvance)return;
  event.preventDefault();
  moreNpc();
}
function moreNpc(){
  if(npcConversation?.namedNpcId){
    const lines=npcConversation.deepTalkLines;
    if(lines?.length)$('npc-message').textContent=localizedText(lines[npcConversation.turn++%lines.length]);
    return;
  }
  if(!npcConversation?.dialogue)return;
  const current=npcConversation.dialogue;
  if(npcConversation.turn===0&&current.followUp){
    npcConversation.turn=1;
    const followUpAudioPath=current.followUpAudioPath||current.audio?.followUp?.audioPath||null;
    npcConversation.activeVoicePath=followUpAudioPath;
    $('npc-message').textContent=current.followUp;
    $('npc-more').textContent=current.storyTurn?t('听听街角故事'):t('再聊聊');
    syncNpcVoiceButton(followUpAudioPath);
    if(followUpAudioPath)void playNpcVoice(followUpAudioPath);else audio?.stopVoiceClip();
    return;
  }
  if(npcConversation.turn===1&&current.storyTurn){
    npcConversation.turn=2;
    const storyTurnAudioPath=current.storyTurnAudioPath||current.audio?.storyTurn?.audioPath||null;
    npcConversation.activeVoicePath=storyTurnAudioPath;
    $('npc-message').textContent=current.storyTurn;
    $('npc-more').textContent=t('换个话题');
    syncNpcVoiceButton(storyTurnAudioPath);
    if(storyTurnAudioPath)void playNpcVoice(storyTurnAudioPath);else audio?.stopVoiceClip();
    return;
  }
  const next=dialoguePicker?.pick(npcConversation.pickOptions)??null;if(!next)return;
  npcConversation.dialogue=next;npcConversation.turn=0;
  npcConversation.activeVoicePath=next.greetingAudioPath||next.audioPath||null;
  npcConversation.portrait=syncNpcPortrait(next.roleKey||npcConversation.persona.roleKey,npcConversation.npcSeed);
  $('npc-name').textContent=t(next.role||npcConversation.persona.role||npcConversation.name);
  $('npc-message').textContent=next.greeting;
  $('npc-more').textContent=t('再聊聊');
  syncNpcVoiceButton(npcConversation.activeVoicePath);
  if(npcConversation.activeVoicePath)void playNpcVoice(npcConversation.activeVoicePath);else audio?.stopVoiceClip();
}
function askNpc(){
  const saved=journey.snapshot(),state=world.getState();
  const goal=experience.tracked(saved,state)||experience.nearby(state,saved).find(g=>!g.done)||experience.nearby(state,saved)[0];
  if(!goal){$('npc-message').textContent=localizedText({zh:'打开城市地图，找一个想去的地方。',en:'Open the city map to find somewhere to go.'});return;}
  const direction=bearingTo(state,goal.world);trackLookout(goal.id);
  const lead=npcConversation?.dialogue?.directionLead?`${npcConversation.dialogue.directionLead} `:'';
  $('npc-message').textContent=message`${lead}${goal.short}在你${direction.label}方向，直线大约${Math.round(direction.distance)}米。先沿可以通行的路找视野；具体步行路线可以在地图里规划。`;
}

function syncPhotoFilter(){
  const active=!phoneOS&&session.photography&&!session.panel&&!$('photo-panel').hidden&&!photoPageHidden;
  const id=active?normalizePhotoFilter($('photo-filter').value):'none';
  const preset=photographyFilters().find(item=>item.id===id);
  const liveTone={'xiangjiang-film':'sepia(.12) saturate(.85)','wuyi-neon':'saturate(1.35) hue-rotate(8deg)','old-street-tea':'sepia(.28) saturate(1.08)'};
  $('world').style.filter=id==='none'?'':preset?.tone??liveTone[id]??'';
  const vignette=$('photo-vignette');
  vignette.hidden=!preset?.vignette;
  vignette.style.background=preset?.vignette?`radial-gradient(circle farthest-corner, transparent 55%, rgba(0,0,0,${preset.vignette}) 100%)`:'';
}
function syncPhotoFrame(){
  if(!session.photography)return;
  const [a,b]=$('photo-ratio').value.split(':').map(Number);
  world.setPhotoAspect(a/b);
  const r=$('world').getBoundingClientRect();
  Object.assign($('photo-frame').style,{inset:'auto',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
  syncPhotoFilter();
}
function enterPhoto({companionId=null,view=world?.getStreetPlayState?.().held?'selfie':'first'}={}){
  if(world.getVenueInteraction?.()?.inside)return;
  if(taxiPassenger||friendsPanel?.isPassenger())return;
  if(!session.started)return;
  if((world.getTravelState?.()?.mobility?.mode??world.getState().mobility.mode)!=='walk'){
    world.requestBikeDismount(()=>enterPhoto({companionId,view}));return;
  }
  hideTimeEasterEgg();
  const trigger=closeToolsMenu();
  if(trigger===$('tools-menu-toggle'))photoReturnFocus=trigger;
  release();closePanels();session.enterPhoto();document.body.classList.add('photo-mode');
  world.setPhotoMode(true,{view,companionId,pose:$('photo-pose').value,hideNpcs:!$('photo-npcs').checked});
  world.setCameraFov(Number($('photo-zoom').value));$('photo-panel').hidden=false;syncPhotoFrame();
  for(const id of [...hudIds,'route-card','walk-hint','target-bearing','npc-hint'])$(id).hidden=true;
  if(hudPresenter)hudPresenter.present({photography:true},performance.now());
  else hud?.updateBuildingPlate?.(null);
  $('photo-weather').value=currentWeather;$('photo-time').value='custom';$('photo-view').value=view;
  syncPhoneCameraControl();
  syncPhotoHour(world.getClockState().hour);
  const companionName=npcConversation?.dialogue?.role||npcConversation?.persona?.role||npcConversation?.name||t('路人');
  $('photo-context').textContent=companionId?message`与${companionName}合影`:t('摄影模式');
  const photoLineAudioPath=npcConversation?.dialogue?.photoLineAudioPath||npcConversation?.dialogue?.audio?.photoLine?.audioPath||null;
  if(companionId&&npcConversation?.dialogue?.photoLine){
    $('photo-npc-line').textContent=`${companionName}：「${npcConversation.dialogue.photoLine}」`;
    $('photo-npc-line').hidden=false;
    if(photoLineAudioPath)void playNpcVoice(photoLineAudioPath);
  }else{
    $('photo-npc-line').textContent='';
    $('photo-npc-line').hidden=true;
  }
}
function exitPhoto(){
  if(!session.photography)return;cancelCapture();audio?.stopVoiceClip();$('photo-npc-line').hidden=true;world.setPhotoMode(false);session.exitPhoto();document.body.classList.remove('photo-mode');
  syncWeatherControls(world.getClockState().weather);syncClockControls();$('photo-panel').hidden=true;closePanels();for(const id of hudIds)$(id).hidden=false;
  restoreModalFocus(photoReturnFocus??$('world'),$('world'));photoReturnFocus=null;
  if(planningPoi||route?.reachable||pendingRoute)$('route-card').hidden=false;
  const stateAfterPhoto=world.getState();hud.update(stateAfterPhoto);
  if(hudPresenter){
    const nearbyBuilding=(session.started && !session.photography && typeof world.getNearbyBuildingDirectory==='function')
      ?(world.getNearbyBuildingDirectory(stateAfterPhoto.x,stateAfterPhoto.z,26,3)?.[0]??null)
      :null;
    hudPresenter.present({hidden:!session.started||session.photography,building:nearbyBuilding,locale:getLocale()},performance.now());
  }
}

async function ensureGraph(){
  if(!graphPromise){
    graphPromise=(async()=>{
      if(typeof loadGraphViaWorker==='function'){
        const workerGraph=await loadGraphViaWorker('./data/graph.json').catch(()=>null);
        if(workerGraph){graph=workerGraph;return workerGraph;}
      }
      const data=await loadJson('./data/graph.json');
      // Idle callbacks give scheduler.yield() background priority. Keep the
      // 12ms slices on ordinary tasks so continuous rendering cannot starve
      // the required graph initialization after its first yield.
      const yieldWork=()=>new Promise(r=>setTimeout(r,0));
      let lastYield=performance.now();
      const cooperativeCheckpoint=async()=>{
        const now=performance.now();
        if(now-lastYield>=12){await yieldWork();lastYield=performance.now();}
      };
      const value=await buildGraphAsync(data,{checkpoint:cooperativeCheckpoint});
      graph=value;
      return value;
    })().catch(e=>{graphPromise=null;throw e;});
  }
  return graphPromise;
}
let mapController=null,mapControllerPromise=null;
function mapUiContext(){return {
  mapView,undergroundMapFocus,visible,$,
  get mapPromise(){return mapPromise;},set mapPromise(value){mapPromise=value;},
  get loadJson(){return loadJson;},
  get mapData(){return mapData;},set mapData(value){mapData=value;},
  get manifest(){return manifest;},
  get world(){return world;},
  get mapFrame(){return mapFrame;},set mapFrame(value){mapFrame=value;},
  get appSuspended(){return appSuspended;},
  get mapBase(){return mapBase;},set mapBase(value){mapBase=value;},
  get mapBaseSignature(){return mapBaseSignature;},set mapBaseSignature(value){mapBaseSignature=value;},
  get publicAreaCatalog(){return publicAreaCatalog;},
  get selectedPoi(){return selectedPoi;},
  get route(){return route;},
  get trail(){return trail;},
  get selectedMetro(){return selectedMetro;},set selectedMetro(value){selectedMetro=value;},
  get mapMarkers(){return mapMarkers;},set mapMarkers(value){mapMarkers=value;},
  get journey(){return journey;},
  get filteredPois(){return filteredPois;},
  get favorites(){return mapFavorites;},
  get visited(){return visited;}
};}
function getMapController(){
  if(mapController)return Promise.resolve(mapController);
  if(typeof createMapController==='function'){
    mapController=createMapController(mapUiContext());
    return Promise.resolve(mapController);
  }
  return mapControllerPromise??=import('./app-map.mjs')
    .then(m=>(mapController=m.createMapController(mapUiContext())))
    .catch(err=>{mapControllerPromise=null;throw err;});
}
const ensureMap=()=>getMapController().then(c=>c.ensureMap());
const resetMap=()=>mapController?.resetMap();
const syncUndergroundMapFocus=(...args)=>mapController?.syncUndergroundMapFocus(...args)??false;
const focusUndergroundMap=(...args)=>mapController?.focusUndergroundMap(...args)??false;
const stopMapDrawing=()=>mapController?.stopMapDrawing();
const drawMap=()=>mapController?.drawMap();

let mapInitialFocusApplied=false;
async function openMap(district=null,trigger){
 if(!session.started)return;
 if(typeof district==='string'){
   $('district-filter').value=district;$('poi-search').value='';
   selectedPoi=null;selectedMetro=null;$('poi-detail').hidden=true;
 }
 showPanel('map-panel',trigger);
 const openRevision=panelRevision;
 const renderMapStatusOverlay=(state,errorMessage='')=>{
  const host=$('city-map')?.parentElement;
  if(!host)return;
  let el=host.querySelector('#map-status');
  if(!el){
   el=document.createElement('div');
   el.id='map-status';
   el.className='map-status';
   el.setAttribute('role','status');
   el.setAttribute('aria-live','polite');
   host.appendChild(el);
  }
  el.dataset.state=state;
  if(state==='ready'){el.hidden=true;el.replaceChildren();return;}
  el.hidden=false;
  const text=document.createElement('span');
  text.className='map-status-text';
  if(state==='loading'){
   const dot=document.createElement('span');
   dot.className='map-status-spinner';
   dot.setAttribute('aria-hidden','true');
   text.textContent=t('正在加载长沙城市底图…');
   el.replaceChildren(dot,text);
   return;
  }
  text.textContent=errorMessage?`${t('地图底图加载失败')}：${errorMessage}`:t('地图底图加载失败，请检查网络后重试。');
  const retry=document.createElement('button');
  retry.type='button';
  retry.className='map-status-retry';
  retry.textContent=t('重试加载');
  retry.onclick=()=>{void openMap(null,trigger);};
  el.replaceChildren(text,retry);
 };
 if(!mapData){
  if(mapController?.setMapStatus)mapController.setMapStatus('loading');
  else renderMapStatusOverlay('loading');
 }
 let usedFallbackSearch=false;
 const loadBaseMap=async()=>{
  await ensureMap();
  if(panelRevision!==openRevision||!visible('map-panel'))return;
  // A late controller adds dealer locations and the full search provider.
  if(usedFallbackSearch)renderPoiList();
  const underground=typeof world?.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null;
  syncUndergroundMapFocus(underground);
  if(undergroundMapFocus.shouldAutoFocus(underground))focusUndergroundMap(underground);
  else if(typeof district!=='string'&&!isUndergroundMapActive(underground)&&!mapInitialFocusApplied){
   if(mapController?.locatePlayer?.(0.055))mapInitialFocusApplied=true;
  }
  drawMap();
 };
 try{
  const mapReady=loadBaseMap();
  // A failed import may settle before the first paint. Consume it below.
  mapReady.catch(()=>{});
  const undergroundNow=typeof world?.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null;
  syncUndergroundMapFocus(undergroundNow);
  if(typeof district==='string'&&mapData&&!isUndergroundMapActive(undergroundNow))resetMap();
  await yieldNextRenderSlice();
  if(panelRevision!==openRevision||!visible('map-panel'))return;
  usedFallbackSearch=!mapController;
  if(selectedMetro)selectMetroExit(selectedMetro);else if(selectedPoi)selectPoi(selectedPoi);else renderPoiList();
  clearMapClusterPicker();
  syncMapRouteBanner();
  await mapReady;
 }catch(e){
  if(panelRevision===openRevision&&visible('map-panel')){
   if(mapController?.setMapStatus)mapController.setMapStatus('error',e?.message||'');
   else renderMapStatusOverlay('error',e?.message||'');
   toast(e.message,{safety:true});
  }
 }
}
let mapNearestOnly=false,mapNearestIds=null,mapCategoryFilter='all',lastMapRouteError='',lastReachableAlternative=null;
const streetLifeMapPlaces=Object.freeze(streetLifePlacesForMap(streetLifeCatalog,{fishMarketSpotId}));
const metroSearchMapPlaces=Object.freeze(buildMetroSearchEntries(SURFACE_METRO_EXITS));
function isWuyiTeaPlace(p){
 if(!p||typeof p!=='object')return false;
 return p.id==='wuyi-tea'||p.id==='street:wuyi-tea'||p.streetAnchorId==='wuyi-tea'||p.anchorId==='wuyi-tea';
}
function getReadOnlyMapPlaces(){
 const base=world?.getMapPlaces?.()??pois??[];
 const dealers=mapController?.dealerMapPlaces??[];
 const out=[],seen=new Set();
 for(const p of [...dealers,...base,...(streetLifeMapPlaces??[]),...(metroSearchMapPlaces??[])]){
  if(!p?.id||seen.has(p.id)||p.deliveryTargetKind)continue;
  seen.add(p.id);
  out.push(isWuyiTeaPlace(p)?{...p,mapCategory:'food'}:p);
 }
 return out;
}
function getUnifiedMapPlaces(){
 const base=world?.getMapPlaces?.()??pois;
 const deliveryTemp=buildDeliveryTemporaryMapPlaces(deliveryHudState({map:true})).map(place=>{
  if(place.deliveryTargetKind!=='pickup')return place;
  const target=resolveDeliveryTargetSnapshot({locatedRouteId:place.routeId});
  return target?Object.freeze({...place,world:target.world,radius:target.interactionRadius}):place;
 });
 if(typeof window!=='undefined')window.__blockChangshaDeliveryTargets=deliveryTemp;
 const out=[],seen=new Set();
 for(const p of [...deliveryTemp,...(mapController?.dealerMapPlaces??[]),...base,...streetLifeMapPlaces,...metroSearchMapPlaces]){
  if(!p?.id||seen.has(p.id))continue;
  seen.add(p.id);
  out.push(isWuyiTeaPlace(p)?{...p,mapCategory:'food'}:p);
 }
 return out;
}
const MAP_FAVORITES_KEY='block-changsha-map-favorites-v1';
const mapFavorites=(()=>{
 try{
  const raw=JSON.parse(globalThis.localStorage?.getItem(MAP_FAVORITES_KEY)||'[]');
  return new Set(Array.isArray(raw)?raw.filter(id=>typeof id==='string'&&id):[]);
 }catch{return new Set();}
})();
function saveMapFavorites(){
 try{globalThis.localStorage?.setItem(MAP_FAVORITES_KEY,JSON.stringify([...mapFavorites]));}catch{}
}
function toggleMapFavorite(poiId){
 if(!poiId)return false;
 if(mapFavorites.has(poiId))mapFavorites.delete(poiId);
 else mapFavorites.add(poiId);
 saveMapFavorites();
 return mapFavorites.has(poiId);
}
const MAP_CAT_META={
 food:{label:'餐饮',glyph:'☕'},
 work:{label:'工作',glyph:'💼'},
 transit:{label:'交通',glyph:'🚇'},
 shop:{label:'商店',glyph:'🛍'},
 leisure:{label:'休闲',glyph:'🌿'},
};
function classifyPlaceForMap(p){
 if(isWuyiTeaPlace(p))return 'food';
 if(mapController?.classifyPlace)return mapController.classifyPlace(p);
 if(!p||typeof p!=='object')return 'leisure';
 if(p.deliveryTargetKind||String(p.id??'').startsWith('delivery:'))return 'work';
 const explicit=String(p.mapCategory??p.venueKind??'').toLowerCase();
 if(explicit&&Object.hasOwn(MAP_CAT_META,explicit))return explicit;
 const text=`${p.category??''} ${p.name??''} ${p.grade??''}`;
 if(/地铁|车站|高铁|火车|客运|渡口|码头|公交|桥梁|大桥|站$|出入口|路口|metro|transit|ferry|bridge|exit|bus/i.test(text))return 'transit';
 if(/茶|饮|餐|粉|菜|食|咖啡|小吃|夜市|酒|馆子|臭豆腐|坡子街|美食|摊|饭|面|火锅|烧烤|tea|cafe|food|drink|snack|restaurant/i.test(text))return 'food';
 if(/五一广场|国金|悦方|平和堂|王府井|海信|商|店|百货|购物|车行|租车|超市|市场|步行街|街区|古镇|老街|文创|mall|shop|store|dealer|street|plaza/i.test(text))return 'shop';
 if(/配送|跑腿|快递|驿站|收购|鱼市|工坊|写字楼|金融|政务|产业|园区|办公|work|delivery|market|office/i.test(text)&&!/公园|景区|山|湖|洲|寺|故居|博物馆|纪念|遗址|美术馆|五一广场/.test(text))return 'work';
 return 'leisure';
}
function formatMetersText(meters,{straight=false}={}){
 if(!Number.isFinite(meters)||meters<0)return '';
 if(meters<1000){
  const rounded=Math.round(meters);
  return straight
   ?localizedText({zh:`直线约 ${rounded} 米`,en:`~${rounded} m straight`})
   :localizedText({zh:`步行约 ${rounded} 米`,en:`~${rounded} m walk`});
 }
 const km=(meters/1000).toFixed(1);
 return straight
  ?localizedText({zh:`直线约 ${km} 公里`,en:`~${km} km straight`})
  :localizedText({zh:`步行约 ${km} 公里`,en:`~${km} km walk`});
}
function resolveActiveRouteMeters(travel=world?.getTravelState?.(),activeRoute=typeof route!=='undefined'?route:null,targetPoiId=null){
 if(!activeRoute?.reachable)return null;
 if(targetPoiId&&activeRoute.poiId!==targetPoiId&&travel?.targetId!==targetPoiId)return null;
 if(Number.isFinite(travel?.remainingMeters))return Math.max(0,travel.remainingMeters);
 if(Number.isFinite(activeRoute.distance))return Math.max(0,activeRoute.distance);
 if(Number.isFinite(activeRoute.distanceMeters))return Math.max(0,activeRoute.distanceMeters);
 return null;
}
function formatPlaceDistance(p,pose=world?.getMapPose?.()){
 const activeMeters=resolveActiveRouteMeters(world?.getTravelState?.(),typeof route!=='undefined'?route:null,p?.id??null);
 if(Number.isFinite(activeMeters))return formatMetersText(activeMeters,{straight:false});
 if(!hasMapPosition(p)||!pose||!Number.isFinite(pose.x)||!Number.isFinite(pose.z))return '';
 const d=Math.hypot(p.world.x-pose.x,p.world.z-pose.z);
 if(!Number.isFinite(d))return '';
 return formatMetersText(d,{straight:true});
}
function clearMapClusterPicker(){
 const picker=$('map-cluster-picker');
 if(!picker)return;
 picker.hidden=true;
 picker.replaceChildren?.();
}
function renderMapClusterPicker(places){
 const picker=$('map-cluster-picker');
 if(!picker||!Array.isArray(places)||!places.length)return;
 const sidebar=$('map-sidebar');
 if(sidebar?.dataset.sheetCollapsed==='true'){
  sidebar.dataset.sheetCollapsed='false';
  $('map-sheet-toggle')?.setAttribute('aria-expanded','true');
  const lbl=$('map-sheet-toggle-label');
  if(lbl)lbl.textContent=t('收起附近地点');
 }
 picker.replaceChildren();
 const head=document.createElement('div');
 head.className='map-cluster-picker-head';
 const titleEl=document.createElement('strong');
 titleEl.textContent=localizedText({zh:`此处共有 ${places.length} 处地点`,en:`${places.length} places at this spot`});
 const closeBtn=document.createElement('button');
 closeBtn.type='button';
 closeBtn.className='map-cluster-picker-close';
 closeBtn.textContent='×';
 closeBtn.setAttribute('aria-label',t('关闭同址列表'));
 closeBtn.onclick=clearMapClusterPicker;
 head.append(titleEl,closeBtn);
 const list=document.createElement('div');
 list.className='map-cluster-picker-list';
 const pose=world?.getMapPose?.();
 for(const p of places){
  const btn=document.createElement('button');
  btn.type='button';
  btn.className='poi-row';
  const cat=classifyPlaceForMap(p);
  const dist=formatPlaceDistance(p,pose);
  btn.innerHTML=`<span class="poi-symbol map-cat-badge map-cat-${cat}">${mapPlaceGlyph(p,MAP_CAT_META[cat]?.glyph??'🌿')}</span><span><strong>${escapeHtml(t(p.name))}</strong><small>${escapeHtml(t(MAP_CAT_META[cat]?.label??'休闲'))}${dist?' · '+escapeHtml(dist):''}</small></span><span class="loc-state">${t('查看')}</span>`;
  btn.onclick=()=>selectPoiFromUser(p);
  list.append(btn);
 }
 picker.append(head,list);
 picker.hidden=false;
 list.firstElementChild?.focus?.();
}
function syncMapRouteBanner(errorMessage=lastMapRouteError,alternative=lastReachableAlternative){
 lastMapRouteError=errorMessage||'';
 lastReachableAlternative=errorMessage?alternative??null:null;
 const banner=$('map-route-banner');
 if(!banner)return;
 const activeRoute=typeof route!=='undefined'?route:null;
 if(activeRoute?.reachable){
  const travel=world?.getTravelState?.();
  const routeMeters=resolveActiveRouteMeters(travel,activeRoute);
  const distText=Number.isFinite(routeMeters)?formatMetersText(routeMeters,{straight:false}):'';
  if(banner.dataset)banner.dataset.state='active';
  banner.replaceChildren?.();
  const text=document.createElement('span');
  text.textContent=localizedText({
    zh:`路线预览：前往 ${t(activeRoute.name)}${distText?' · '+distText:''}`,
    en:`Route preview: to ${t(activeRoute.name)}${distText?' · '+distText:''}`,
  });
  const cancelBtn=document.createElement('button');
  cancelBtn.type='button';
  cancelBtn.className='map-route-cancel';
  cancelBtn.textContent=t('取消路线');
  cancelBtn.onclick=()=>cancelRoute();
  banner.append?.(text,cancelBtn);
  banner.hidden=false;
  return;
 }
 if(lastMapRouteError){
  if(banner.dataset)banner.dataset.state='unreachable';
  banner.replaceChildren?.();
  const text=document.createElement('span');
  text.textContent=lastMapRouteError;
  const nodes=[text];
  if(lastReachableAlternative&&Number.isFinite(lastReachableAlternative.x)&&Number.isFinite(lastReachableAlternative.z)){
   const altBtn=document.createElement('button');
   altBtn.type='button';
   altBtn.className='map-route-cancel';
   const gap=Number.isFinite(lastReachableAlternative.distance)?Math.round(lastReachableAlternative.distance):null;
   altBtn.textContent=gap!=null
    ?localizedText({zh:`前往最近可达点（距目标约 ${gap} 米）`,en:`Route to nearest reachable (${gap} m away)`})
    :t('前往最近可达点');
   const altTarget={
    id:`reachable:${lastReachableAlternative.targetId??'spot'}`,
    name:lastReachableAlternative.name?`${lastReachableAlternative.name}（最近可达点，非目的门店）`:'最近可达点',
    world:{x:lastReachableAlternative.x,z:lastReachableAlternative.z},
    streetAnchor:true,
    isFallbackNearestPoint:true,
   };
   altBtn.onclick=()=>{syncMapRouteBanner('');void planRoute(altTarget,{track:false,streetAnchor:true});};
   nodes.push(altBtn);
  }
  const dismissBtn=document.createElement('button');
  dismissBtn.type='button';
  dismissBtn.className='map-route-cancel';
  dismissBtn.textContent=t('知道了');
  dismissBtn.onclick=()=>{lastMapRouteError='';lastReachableAlternative=null;banner.hidden=true;banner.replaceChildren?.();};
  nodes.push(dismissBtn);
  banner.append?.(...nodes);
  banner.hidden=false;
  return;
 }
 banner.hidden=true;
 banner.replaceChildren?.();
}
function computeNearestPoiIds(){
 const pose=world?.getMapPose?.();
 if(!pose||!Number.isFinite(pose.x)||!Number.isFinite(pose.z))return null;
 const places=getUnifiedMapPlaces();
 const scored=[];
 for(const p of places){
  if(!hasMapPosition(p))continue;
  const x=p.world?.x??p.world?.[0];
  const z=p.world?.z??p.world?.[1];
  if(!Number.isFinite(x)||!Number.isFinite(z))continue;
  scored.push({id:p.id,d:Math.hypot(x-pose.x,z-pose.z)});
 }
 scored.sort((a,b)=>a.d-b.d);
 return new Set(scored.slice(0,10).map(item=>item.id));
}
function searchMapPlaces(offers=[]){
 const places=getUnifiedMapPlaces();
 for(const p of places)if(p.visitPoiId)experience.registerPlace(p);
 const district=$('district-filter').value;
 let scope=district===UNKNOWN_DISTRICT?places.filter(p=>!DISTRICTS.includes(p.district)&&!p.id.startsWith('scene:')):places;
 if(mapNearestOnly&&mapNearestIds)scope=scope.filter(p=>mapNearestIds.has(p.id));
 if(mapCategoryFilter==='favorite')scope=scope.filter(p=>mapFavorites.has(p.id));
 else if(mapCategoryFilter&&mapCategoryFilter!=='all')scope=scope.filter(p=>classifyPlaceForMap(p)===mapCategoryFilter);
 const query=$('poi-search').value,origin=world?.getMapPose();
 const localizedAliases=p=>getLocale()==='en'?[poiNarrativesEn?.byId?.[p.id]?.englishName,t(p.name)].filter(Boolean):[];
 const area=district===UNKNOWN_DISTRICT?'':district;
 if(mapController)return mapController.mapSearchResults({places,scopedPlaces:scope,query,district:area,origin,localizedAliases,offers});
 return {results:filterPlacesForVisit(scope,query,area,origin,localizedAliases),orderCount:offers.length};
}
function filteredPois(){return searchMapPlaces().results;}
function districtLabel(p){return (p.districts?.length?p.districts:[p.district]).map(name=>t(playerDistrict(name))).join(' / ');}
let guideController=null,guideControllerPromise=null;
function guideUiContext(){return {
  $,
  get currentTime(){return currentTime;},
  get audioGuidesV2(){return audioGuidesV2;},
  get audioGuides(){return audioGuides;},
  get audioGuidesEn(){return audioGuidesEn;},
  get audio(){return audio;},
  get walkStories(){return walkStories;},
  get walkStoriesEn(){return walkStoriesEn;},
  get walkRadioLang(){return walkRadioLang;},set walkRadioLang(value){walkRadioLang=value;},
  get pois(){return pois;},
  get pack6Art(){return pack6Art;},
  get planRoute(){return planRoute;},
  get toast(){return toast;},
  get selectedPoi(){return selectedPoi;},
  get visible(){return visible;}
};}
function getGuideController(){
  if(guideController)return Promise.resolve(guideController);
  if(typeof createGuideController==='function'){
    guideController=createGuideController(guideUiContext());
    return Promise.resolve(guideController);
  }
  return guideControllerPromise??=import('./app-guide.mjs').then(m=>(guideController=m.createGuideController(guideUiContext())));
}
const audioGuideFor=(...args)=>guideController?.audioGuideFor(...args)??null;
const guideDuration=entry=>guideController?.guideDuration(entry)??0;
const playAudioGuide=entry=>getGuideController().then(c=>c.playAudioGuide(entry));
const toggleAudioGuide=entry=>getGuideController().then(c=>c.toggleAudioGuide(entry));
const syncGuidePlayer=()=>guideController?.syncGuidePlayer();
const syncWalkRadioButtons=()=>guideController?.syncWalkRadioButtons();
const renderWalkRadioSection=()=>{if(guideController)guideController.renderWalkRadioSection();else void getGuideController().then(c=>c.renderWalkRadioSection());};
const syncPoiAudioGuideUi=()=>guideController?.syncPoiAudioGuideUi();
const appendPoiAudioGuide=(...args)=>{if(guideController)guideController.appendPoiAudioGuide(...args);else void getGuideController().then(c=>c.appendPoiAudioGuide(...args));};






function renderScenicRoutesSection(){
 const section=$('scenic-routes-section'),grid=$('scenic-routes-grid');
 if(!section||!grid)return;
 const routes=world?.getScenicRoutes?.()??[];
 if(!routes.length||!pack6Art?.banners?.length){section.hidden=true;return;}
 grid.replaceChildren();
 for(const area of routes){
  const banner=resolveRouteBanner(pack6Art,area.id);
  const card=document.createElement('article');card.className='scenic-route';
  if(banner){
   const img=document.createElement('img');img.className='scenic-route-banner';
   img.src='./'+banner.path;img.alt=t(area.name);img.loading='lazy';img.decoding='async';
   img.width=banner.width||768;img.height=banner.height||512;
   card.append(img);
  }
  const body=document.createElement('div');body.className='scenic-route-body';
  const title=document.createElement('strong');title.textContent=t(area.name);
  const meta=document.createElement('small');
  const km=(area.metres/1000).toFixed(2);
  meta.textContent=localizedText({zh:`步行约 ${km} 公里 · ${area.stops.length} 处地点`,en:`About ${km} km on foot · ${area.stops.length} places`});
  const btn=document.createElement('button');btn.type='button';btn.className='secondary';btn.textContent=localizedText({zh:'前往路线起点 ↗',en:'Go to the start ↗'});
  btn.onclick=()=>{
   const target=pois.find(p=>p.id===area.poiId&&p.world)||pois.find(p=>p.objectId===area.objectId&&p.world);
   if(target)void planRoute(target,{walk:true});
   else toast(t('该景区入口坐标暂未就绪。'));
  };
  body.append(title,meta,btn);card.append(body);grid.append(card);
 }
 section.hidden=false;
}




let confirmDialogPending=null;
function settleConfirmDialog(accepted,{restoreFocus=true}={}){
  const pending=confirmDialogPending;
  confirmDialogPending=null;
  const dialog=$('confirm-dialog');
  if(dialog){
    dialog.hidden=true;
    dialog.onkeydown=null;
  }
  const cancelBtn=$('confirm-dialog-cancel');
  const acceptBtn=$('confirm-dialog-accept');
  if(cancelBtn)cancelBtn.onclick=null;
  if(acceptBtn)acceptBtn.onclick=null;
  syncModalOverlay();
  if(restoreFocus){
    const target=pending?.returnFocus??null;
    if(session.panel)focusModal($(session.panel),target);
    else restoreModalFocus(target,$('world'));
  }
  input?.clear();
  pending?.resolve(Boolean(accepted));
}
function requestConfirm({title,message:body,host='',confirmLabel,cancelLabel,trigger}={}){
  const dialog=$('confirm-dialog');
  const titleEl=$('confirm-dialog-title');
  const msgEl=$('confirm-dialog-message');
  const hostEl=$('confirm-dialog-host');
  const cancelBtn=$('confirm-dialog-cancel');
  const acceptBtn=$('confirm-dialog-accept');
  if(!dialog||!msgEl||!cancelBtn||!acceptBtn)return Promise.resolve(false);
  if(confirmDialogPending)settleConfirmDialog(false,{restoreFocus:false});
  const returnFocus=trigger??document.activeElement??null;
  if(titleEl)titleEl.textContent=title??t('请确认');
  msgEl.textContent=body??'';
  if(hostEl){
    hostEl.textContent=host?String(host):'';
    hostEl.hidden=!host;
  }
  cancelBtn.textContent=cancelLabel??t('取消');
  acceptBtn.textContent=confirmLabel??t('确认');
  return new Promise(resolve=>{
    confirmDialogPending={resolve,returnFocus};
    cancelBtn.onclick=()=>settleConfirmDialog(false);
    acceptBtn.onclick=()=>settleConfirmDialog(true);
    dialog.onkeydown=event=>{
      if(event?.key==='Escape'||event?.code==='Escape'){
        event.preventDefault?.();
        event.stopPropagation?.();
        settleConfirmDialog(false);
      }
    };
    dialog.hidden=false;
    syncModalOverlay();
    input?.clear();
    focusModal(dialog,cancelBtn);
  });
}

let lightboxReturnFocus=null;
function openPostcardLightbox(postcard,trigger){
 if(!postcard)return;lightboxReturnFocus=trigger;
 clearToast();
 hideExplorationFeedback();
 const series=classifyPostcardSeries(poiVisuals,postcard);
 const lightbox=$('postcard-lightbox');
 lightbox.dataset.postcardSeries=series;
 const badge=$('postcard-lightbox-series');
 if(badge){badge.textContent=postcardSeriesLabel(series);badge.dataset.postcardSeries=series;badge.hidden=false;}
 $('postcard-lightbox-image').src='./'+postcard.path;
 $('postcard-lightbox-image').alt=message`${postcard.name}艺术明信片`;
 $('postcard-lightbox-title').textContent=t(postcard.name);
 lightbox.hidden=false;syncModalOverlay();input?.clear();focusModal(lightbox);
}
function closePostcardLightbox(){
 $('postcard-lightbox').hidden=true;
 syncModalOverlay();
 if(session.panel)focusModal($(session.panel),lightboxReturnFocus);
 else restoreModalFocus(lightboxReturnFocus,$('world'));
 lightboxReturnFocus=null;input?.clear();
}
function appendPoiVisuals(container,poi){
 const postcard=resolvePoiPostcard(poiVisuals,poi.id);if(!postcard)return;
 const section=document.createElement('div');section.className='poi-visuals';
 const series=classifyPostcardSeries(poiVisuals,postcard);
 const button=document.createElement('button');button.className='poi-postcard postcard-frame';button.type='button';button.dataset.postcardSeries=series;button.setAttribute('aria-label',message`查看${postcard.name}明信片大图`);
 const media=document.createElement('span');media.className='postcard-media';
 const image=document.createElement('img');image.src='./'+postcard.path;image.alt=message`${postcard.name}艺术明信片`;image.loading='lazy';image.decoding='async';image.width=postcard.width||640;image.height=postcard.height||426;
 const badge=document.createElement('span');badge.className='postcard-series-badge';badge.dataset.postcardSeries=series;badge.textContent=postcardSeriesLabel(series);
 media.append(image,badge);
 const caption=document.createElement('span');caption.className='poi-postcard-caption';caption.textContent=t('星城明信片 · 点击查看大图');button.append(media,caption);button.onclick=()=>openPostcardLightbox(postcard,button);section.append(button);
 container.prepend(section);
}
const mapCount=list=>{
 const s=summarizeMapPlaces(list);
 const details=[];
 if(s.streetLifeCount>0)details.push(localizedText({zh:`生活服务 ${s.streetLifeCount} 处`,en:`${s.streetLifeCount} street life`}));
 if(s.sceneCount>0)details.push(localizedText({zh:`附近建筑 ${s.sceneCount} 处`,en:`${s.sceneCount} nearby`}));
 if(s.referenceOnly>0)details.push(localizedText({zh:`仅资料 ${s.referenceOnly} 处`,en:`${s.referenceOnly} ref-only`}));
 const base=message`当前地图显示 ${s.total} 处 · ${s.located} 处可在地图查看`;
 return details.length?`${base}（${details.join(' · ')}）`:base;
};
const placeCategoryLabel=p=>p.grade||p.category?t(p.grade||p.category):localizedText({zh:'城市地点',en:'City place'});
function clearMapSearchFilters(query=''){
 $('poi-search').value=typeof query==='string'?query:'';
 $('district-filter').value='';
 mapNearestOnly=false;
 mapNearestIds=null;
 mapCategoryFilter='all';
 const nearest=$('poi-nearest-toggle');
 if(nearest){
  nearest.setAttribute('aria-pressed','false');nearest.classList.remove('active');nearest.textContent=t('离我最近');
 }
 const host=$('map-category-filters');
 if(host){
  for(const chip of host.querySelectorAll('[data-map-cat]')){
   const active=chip.dataset.mapCat==='all';
   chip.classList.toggle('active',active);
   chip.setAttribute('aria-pressed',String(active));
  }
 }
 clearMapClusterPicker();
 renderPoiList();
 drawMap();
}
function blockRepeatedEscape(event){
 if(event.repeat&&(event.key==='Escape'||event.code==='Escape')){
  event.preventDefault();
  event.stopImmediatePropagation();
 }
}
const dockKinds=dockVehicleKind;
const dockByAnchor=new Map(streetLifeCatalog.spots
  .map(s=>[s.id,dockKinds(s.kind)??dockKinds(s.interactionKind)])
  .filter(([,kind])=>Boolean(kind)));
function mapPlaceGlyph(place,fallback){
 const kind=place?.vehicleKind??dockByAnchor.get(place?.streetAnchorId)??dockKinds(place?.kind);
 return kind==='shared-bike'?'🚲':kind==='shared-ebike'?'🛵':fallback;
}
function deliveryEndpoint(offer){
 const end=offer.checkpoints?.at(-1),start=offer.pickup;
 if(![start?.x,start?.z,end?.x,end?.z].every(Number.isFinite))return null;
 const dx=end.x-start.x,dz=end.z-start.z;
 const bearing=Math.round(Math.atan2(dz,dx)*4/Math.PI+8)%8;
 return {end,meters:Math.hypot(dx,dz),bearing};
}
function deliveryChoices(offer,balance,pricingContext,activeRide=false){
 const endpoint=deliveryEndpoint(offer);
 if(!endpoint)return null;
 const {end}=endpoint;
 const distance=p=>Math.hypot(p.x-end.x,p.z-end.z);
 const nearby=[];
 // These street counters and docks have no time gate. Exclude scheduled markets
 // and venues without a verified offer. Actual interaction still requires arrival.
 const add=(spot,price)=>{
  const meters=distance(spot);
  if(meters<=400&&Number.isFinite(balance)&&Number.isFinite(price)&&price>0&&price<=balance)
   nearby.push({name:spot.name??spot.label,district:spot.district,meters,price});
 };
 for(const spot of streetLifeCatalog.spots){
  const kind=dockByAnchor.get(spot.id);
  if(kind&&!activeRide)add(spot,quoteSharedRideFee(kind,1));
 }
 const minimum=quotes=>Math.min(...quotes.filter(q=>q?.ok).map(q=>q.amount));
 for(const shop of MILK_TEA_BRANDS)add(shop,minimum(Object.keys(shop.drinks).map(drinkId=>
  _milkTeaMod.quoteMilkTeaOrder({drinkId,pricingContext}))));
 for(const shop of NOODLE_SHOPS)add(shop,minimum(Object.keys(_noodleShopMod.NOODLE_MAINS).map(main=>
  _noodleShopMod.quoteNoodleBowl({shopId:shop.id,main,pricingContext}))));
 return {...endpoint,nearby:nearby.sort((a,b)=>a.meters-b.meters)};
}
function appendDeliveryDetails(meta,offer){
 const choice=deliveryEndpoint(offer);
 if(!choice)return;
 const details=document.createElement('details'),summary=document.createElement('summary');
 const m=Math.round(choice.meters),i=choice.bearing;
 summary.textContent=localizedText({
  zh:`送达点 · 取货点往${['东','东南','南','西南','西','西北','北','东北'][i]}直线 ${m} 米 · 看附近`,
  en:`Drop-off · ${m} m ${['E','SE','S','SW','W','NW','N','NE'][i]} of pickup (straight line) · Nearby`,
 });
 details.append(summary);
 details.ontoggle=()=>{
  if(!details.open||!details.isConnected)return;
  void ensureGraph().catch(()=>{}); // Foreground planning retries a failed warm-up.
  const wallet=scooterSession?.view?.()?.snapshot??phoneEconomy;
  const {nearby}=deliveryChoices(offer,wallet?.balance,economyPricingContext(),wallet?.sharedRide);
  const note=document.createElement('small');
  note.textContent=localizedText({zh:'按当前余额 · 距送达点直线 400 米内 · 到场办理',en:'Within budget now · 400 m straight-line radius · On site only'});
  details.replaceChildren(summary,note);
  for(const item of nearby){
   const line=document.createElement('div'),price=formatCoins(item.price);
   line.textContent=`${t(item.district)} · ${t(item.name)} · ${Math.round(item.meters)} m · ${localizedText({zh:price+'起',en:'from '+price})}`;
   details.append(line);
  }
  if(!nearby.length)note.textContent+=localizedText({zh:' · 暂无匹配',en:' · No matches'});
 };
 meta.append(details);
}
function cancelMapPlan(){
 if(planningPoi?.fromOrderCard)cancelOrderPlan();
 else if(planningPoi)cancelRoute({renderSelection:false});
}
function cancelOrderPlan(){
 const id=planningPoi.routeId;
 cancelRoute({renderSelection:false});
 void deliveryAction('clear-locate',id);
}
function planningLabel(){
 return localizedText(graph?{zh:'正在寻路 · 取消规划',en:'Finding route · Cancel'}:{zh:'加载路网 · 取消规划',en:'Loading roads · Cancel'});
}
function renderMapWorkOrders(){
 const host=$('r13-work-orders');
 if(!host)return;
 if(mapCategoryFilter!=='work'){
  if(planningPoi?.fromOrderCard)cancelOrderPlan();
  host.hidden=true;
  host.replaceChildren();
  return;
 }
 host.hidden=false;
 host.replaceChildren();
 const dState=deliveryHudState({map:true});
 const pose=world?.getTravelState?.()??world?.getState?.()??null;
 const pricingContext=economyPricingContext();
 const offers=Array.isArray(dState?.offers)&&dState.offers.length
  ? dState.offers
  : (Array.isArray(DELIVERY_INTERACTION_ROUTES)?DELIVERY_INTERACTION_ROUTES:[]).map(item=>{
     const pickupDistance=Number.isFinite(pose?.x)&&Number.isFinite(pose?.z)
      ? Math.hypot(pose.x-item.pickup.x,pose.z-item.pickup.z)
      : null;
     const canPickup=_deliveryMod?Boolean(_deliveryMod.qualifyDeliveryPickup(item,pose,'pickup-check')):false;
     const quotedReward=typeof quoteDeliveryRoute==='function'
      ? (quoteDeliveryRoute(item,{cargoTier:'single',pricingContext})?.reward??item.reward)
      : item.reward;
     return {...item,quotedReward,pickupDistance,canPickup,pickupState:canPickup?'ready':'far'};
    }).sort((a,b)=>(a.pickupDistance??Infinity)-(b.pickupDistance??Infinity));
 const heading=document.createElement('div');
 heading.className='r13-work-orders-head';
 heading.textContent=localizedText({zh:'实时跑腿订单（零门槛步行/骑行）',en:'Live delivery orders'});
 host.append(heading);
 if(dState?.run?.status==='active'){
  const activeRoute=resolveDeliveryRouteForRun(dState.run.routeId,dState.run);
  const reward=dState.run.lockedReward??activeRoute?.reward;
  const activeRow=document.createElement('div');
  activeRow.className='r13-work-order-row is-active';
  const info=document.createElement('span');
  info.textContent=localizedText({
   zh:`进行中：${activeRoute?.name??dState.run.routeId} · ${Number.isFinite(reward)?formatCoins(reward):'—'}`,
   en:`Active: ${activeRoute?.name??dState.run.routeId} · ${Number.isFinite(reward)?formatCoins(reward):'—'}`,
  });
  const btn=document.createElement('button');
  btn.type='button';
  btn.className='primary';
  btn.textContent=dState.canComplete?t('交货结算'):t('继续指引');
  btn.onclick=()=>{
   closePanels();
   if(dState.canComplete)void deliveryAction('complete',dState.run.runId);
   else void deliveryAction('resume-nav');
  };
  activeRow.append(info,btn);
  host.append(activeRow);
  return;
 }
 const displayed=offers.slice(0,4);
 for(const offer of displayed){
  const row=document.createElement('div');
  row.className='r13-work-order-row';
  row.dataset.routeId=offer.routeId;
  const distText=Number.isFinite(offer.pickupDistance)
   ? `${Math.round(offer.pickupDistance)}m`
   : '—';
  const reward=offer.quotedReward??offer.reward;
  const meta=document.createElement('span');
  meta.className='r13-work-order-meta';
  meta.innerHTML=`<strong>${escapeHtml(t(offer.name))}</strong><small>${escapeHtml(localizedText({zh:`距取货点直线 ${distText} · ${formatCoins(reward)}${offer.walkable?' · 徒步可接':''}`,en:`Pickup (straight line) ${distText} · ${formatCoins(reward)}`}))}</small>`;
  const btn=document.createElement('button');
  btn.type='button';
  btn.className='primary r13-work-order-btn';
  btn.dataset.deliveryOrderRoute=offer.routeId;
  appendDeliveryDetails(meta,offer);
  btn.textContent=offer.canPickup||offer.pickupState==='ready'?t('立即接单'):t('导航到取货点，到达后接单');
  if(planningPoi?.routeId===offer.routeId)btn.textContent=planningLabel();
  btn.onclick=()=>{
   if(planningPoi?.routeId===offer.routeId){cancelOrderPlan();renderMapWorkOrders();return;}
   if(offer.canPickup||offer.pickupState==='ready'){closePanels();void deliveryAction('begin',offer.routeId);}
   else void deliveryAction('locate',offer.routeId,{fromMap:true});
  };
  row.append(meta,btn);
  host.append(row);
 }
 return displayed;
}
function renderPoiList(){
 const search=searchMapPlaces(renderMapWorkOrders()??[]);
 const list=search.results;
 const pose=world?.getMapPose?.();
 $('poi-count').textContent=mapCount(list)+(mapCategoryFilter==='work'
  ?localizedText({zh:` · 可接订单 ${search.orderCount} 单`,en:` · ${search.orderCount} available orders`}):'');
 $('poi-list').replaceChildren();
 if(!list.length){
  const empty=document.createElement('div');
  empty.className='poi-empty-state';
  const queryText=$('poi-search')?.value??'';
  const suggestion=_gameHudMod?.suggestCategoryForBrandQuery?.(queryText)??null;
  const msg=document.createElement('p');
  const crossHint=search.buttonLabel;
  msg.textContent=crossHint
    ? localizedText({zh:'当前筛选下没有匹配地点，全城有匹配结果。',en:'Matches found outside the current filters.'})
    : suggestion
    ? localizedText({zh:`未找到品牌「${queryText.trim()}」，可按品类浏览「${suggestion.label}」。`,en:`No exact match for "${queryText.trim()}". Try browsing ${suggestion.label}.`})
    : t('未找到匹配的地点，可尝试搜索“钓鱼”“鱼竿”“收购”“茶饮”“米粉”“地铁”或清空筛选。');
  empty.append(msg);
  if(crossHint){
   const resetScopeBtn=document.createElement('button');
   resetScopeBtn.type='button';
   resetScopeBtn.className='primary';
   resetScopeBtn.textContent=crossHint;
   resetScopeBtn.onclick=()=>clearMapSearchFilters(queryText);
   empty.append(resetScopeBtn);
  }
  if(suggestion){
   const suggestBtn=document.createElement('button');
   suggestBtn.type='button';
   suggestBtn.className='primary';
   suggestBtn.textContent=localizedText({zh:`查看${suggestion.label}`,en:`Browse ${suggestion.label}`});
   suggestBtn.onclick=()=>{
    $('poi-search').value=suggestion.suggestedQuery;
    mapCategoryFilter=suggestion.category;
    renderPoiList();drawMap();
   };
   empty.append(suggestBtn);
  }
  const resetBtn=document.createElement('button');
  resetBtn.type='button';
  resetBtn.className='secondary';
  resetBtn.textContent=t('清空筛选');
  resetBtn.onclick=clearMapSearchFilters;
  empty.append(resetBtn);
  $('poi-list').append(empty);
  return;
 }
 for(const p of list){
  const cat=classifyPlaceForMap(p);
  const meta=MAP_CAT_META[cat]??MAP_CAT_META.leisure;
  const dist=formatPlaceDistance(p,pose);
  const favMark=mapFavorites.has(p.id)?'★ ':'';
  const row=document.createElement('button');
  row.type='button';
  row.className='poi-row'+(selectedPoi?.id===p.id?' selected':'');
  row.dataset.poiId=String(p.streetAnchorId??p.anchorId??(String(p.id??'').startsWith('street:')?String(p.id).slice(7):p.id??''));
  row.innerHTML=`<span class="poi-symbol map-cat-badge map-cat-${cat}">${mapPlaceGlyph(p,meta.glyph)}</span><span><strong>${favMark}${escapeHtml(t(p.name))}</strong><small>${escapeHtml(districtLabel(p))} · ${escapeHtml(t(meta.label))}${dist?' · '+escapeHtml(dist):''}</small></span><span class="loc-state">${hasMapPosition(p)?'↗':placeComponents(p,pois).length?t('查看分区'):t('仅资料')}</span>`;
  row.onclick=()=>selectPoiFromUser(p);
  $('poi-list').append(row);
 }
}
function selectPoiFromUser(p,rect){
 $('poi-search')?.blur?.();
 renderPoiSelection(p,true,rect);
}
function selectPoi(p){
 renderPoiSelection(p);
}
function renderPoiSelection(p,fromUser=false,rect){
 const changed=selectedPoi?.id!==p.id;
 const cityMapRect=rect??(changed?($('city-map')?.getBoundingClientRect?.()??null):null);
 const tour=world.getScenicRoutes().find(a=>a.poiId===p.id||(p.objectId!=null&&a.objectId===p.objectId));
 if(fromUser&&changed&&!tour&&hasMapPosition(p)){
  const underground=world.getWuyiUndergroundMap?.();
  if(!underground?.level||!underground.passages?.length){
   const view=mapController?.computePoiFocusView?.(world.getMapPose(),p.world,cityMapRect,MAP_MIN_SCALE,MAP_MAX_SCALE);
   if(view)Object.assign(mapView,view);
  }
 }
 if(changed){
  quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
  syncMapRouteBanner('');
  if(visible('map-panel'))cancelMapPlan();
 }
 clearMapClusterPicker();
 selectedMetro=null;selectedPoi=p;renderPoiList();$('poi-detail').hidden=false;
 const located=hasMapPosition(p);
 const d=$('poi-detail'),components=placeComponents(p,pois);
 const cat=classifyPlaceForMap(p);
 const distText=formatPlaceDistance(p);
 const statusFacts=[districtLabel(p),t(MAP_CAT_META[cat]?.label??'休闲'),placeCategoryLabel(p),distText].filter(Boolean).join(' · ');
 const placeNote=p.serviceNote
  ?t(p.serviceNote)
  :(located?t('可规划前往该地点附近的步行路线。'):components.length
  ?localizedText({zh:'选择下方地点查看详情和规划路线。',en:'Choose a place below for details or a walking route.'})
  :localizedText({zh:'此地点目前仅提供资料。',en:'Only reference material is available for this place.'}));
 d.innerHTML=html`<div class="poi-detail-actions"><div class="poi-actions"></div></div><div class="poi-detail-body"><h3>${escapeHtml(t(p.name))}</h3><p>${escapeHtml(statusFacts)}<br>${placeNote}</p><div class="scenic-stops"></div><div class="poi-components"></div><p>资料来源 <a href="${escapeHtml(sourceUrl(p))}" target="_blank" rel="noreferrer">查看原始来源</a></p></div>`;
 const detailBody=d.querySelector('.poi-detail-body');
 if(detailBody)detailBody.scrollTop=0;
 appendPoiVisuals(detailBody??d,p);
 const actions=d.querySelector('.poi-actions');
 const favBtn=document.createElement('button');
 favBtn.type='button';
 favBtn.className='secondary detail-action poi-favorite-btn';
 const syncFavBtn=()=>{
  const saved=mapFavorites.has(p.id);
  favBtn.textContent=saved?t('★ 已收藏'):t('☆ 收藏地点');
  favBtn.setAttribute('aria-pressed',String(saved));
 };
 syncFavBtn();
 favBtn.onclick=()=>{
  toggleMapFavorite(p.id);
  syncFavBtn();
  renderPoiList();
  drawMap();
 };
 actions.append(favBtn);
 if(located){
  const planningHere=planningPoi?.id===p.id&&!planningPoi.itineraryStopKey;
  actions.insertAdjacentHTML('afterbegin',html`<button type="button" class="primary detail-action poi-route-button">规划步行路线 ↗</button>`);
  const routeButton=actions.firstElementChild;
  if(planningHere)routeButton.textContent=planningLabel();
  routeButton.onclick=planningHere?()=>cancelRoute():()=>planRoute(p);
  const quickTarget=quickTravelTarget(p);
  if(quickTarget){
   actions.insertAdjacentHTML('beforeend',html`<button type="button" class="detail-action quick-travel-btn" data-action="quick-travel">快速前往</button>`);
   const quickButton=actions.querySelector('.quick-travel-btn');
   if(quickTravelRequest){
    quickButton.textContent=t('取消快速前往');
    quickButton.classList.add('is-loading');
    quickButton.setAttribute('aria-busy','true');
    const status=document.createElement('p');
    status.className='quick-travel-status';
    status.setAttribute('role','status');
    status.setAttribute('aria-live','polite');
    const spinner=document.createElement('span');
    spinner.className='quick-travel-spinner';
    spinner.setAttribute('aria-hidden','true');
    const label=document.createElement('span');
    label.className='quick-travel-status-text';
    label.textContent=formatQuickTravelStatus();
    status.append(spinner,label);
    actions.insertAdjacentElement('afterend',status);
   }
   quickButton.onclick=()=>quickTravelRequest?cancelQuickTravel():void quickTravel(p,quickTarget);
  }
 }
 const narrativeEn=poiNarrativesEn?.byId?.[p.id];
 const narrative=(getLocale()==='zh-CN'||!narrativeEn)?poiNarratives?.byId?.[p.id]:null;
 if(narrative){
  const section=document.createElement('div');section.className='poi-narrative';
  const appendText=(tag,className,text)=>{if(!text)return;const element=document.createElement(tag);element.className=className;element.textContent=text;section.append(element);};
  appendText('p','poi-narrative-tagline',narrative.tagline);
  appendText('p','poi-narrative-intro',narrative.culturalIntro);
  const photo=narrative.photoGuide;
  if(photo){
   const details=document.createElement('details');details.className='poi-photo-guide';
   const summary=document.createElement('summary'),timeLabel={day:t('晴日'),sunset:t('黄昏'),night:t('夜色')}[photo.suggestedTime]||t('晴日');summary.textContent=message`摄影看点 · 建议${timeLabel}`;details.append(summary);
   for(const text of [message`视觉焦点：${photo.visualFocus??''}`,message`构图建议：${photo.framing??''}`,message`光线理由：${photo.timeReason??''}`]){const paragraph=document.createElement('p');paragraph.textContent=text;details.append(paragraph);}
   section.append(details);
  }
  appendText('p','poi-narrative-note',t('文化导览与取景建议仅作表达性参考'));
  (detailBody??d).insertBefore(section,d.querySelector('.scenic-stops'));
 }
 if(narrativeEn){
  const detailsEn=document.createElement('details');detailsEn.className='poi-narrative-en';detailsEn.lang='en';detailsEn.open=getLocale()==='en';
  const sumEn=document.createElement('summary');sumEn.textContent=`English Field Guide · ${narrativeEn.englishName||p.name}`;
  detailsEn.append(sumEn);
  for(const [cls,txt] of [['poi-narrative-tagline',narrativeEn.tagline],['poi-narrative-intro',narrativeEn.culturalIntro],['poi-narrative-detail',narrativeEn.detail],['poi-narrative-stamp',narrativeEn.stamp?`Stamp: ${narrativeEn.stamp} — ${narrativeEn.stampNote||''}`:'']]){
   if(!txt)continue;const el=document.createElement('p');el.className=cls;el.textContent=txt;detailsEn.append(el);
  }
  if(narrativeEn.photoGuide){
   const pg=document.createElement('p');pg.className='poi-photo-guide-en';
   pg.textContent=`Photo tip (${narrativeEn.photoGuide.suggestedTime||'day'}): ${narrativeEn.photoGuide.visualFocus||''} ${narrativeEn.photoGuide.framing||''}`.trim();
   detailsEn.append(pg);
  }
  (detailBody??d).insertBefore(detailsEn,d.querySelector('.scenic-stops'));
 }
 const chronicle=getLocale()==='zh-CN'?resolvePoiChronicle(poiChronicles,p.id,currentTime):null;
 if(chronicle){
  const section=document.createElement('div');section.className='poi-chronicle';
  const tag=document.createElement('p');tag.className='poi-chronicle-tag';tag.textContent=message`${chronicle.timeLabel}风物 · 随昼夜切换`;
  const vignette=document.createElement('p');vignette.className='poi-chronicle-vignette';vignette.textContent=chronicle.vignette;
  const details=document.createElement('details');details.className='poi-deep-essay';
  const summary=document.createElement('summary');summary.textContent=t('风物深读');
  const essay=document.createElement('p');essay.textContent=chronicle.deepEssay;
  details.append(summary,essay);
  section.append(tag,vignette,details);
  (detailBody??d).insertBefore(section,d.querySelector('.scenic-stops'));
 }
 appendPoiAudioGuide(detailBody??d,p.id);
 if(tour&&located){
  const list=d.querySelector('.scenic-stops');
  const routeBanner=resolveRouteBanner(pack6Art,tour.id);
  if(routeBanner){
   const bannerImg=document.createElement('img');bannerImg.className='poi-scenic-banner';
   bannerImg.src='./'+routeBanner.path;bannerImg.alt=t(tour.name);bannerImg.loading='lazy';bannerImg.decoding='async';
   bannerImg.width=routeBanner.width||768;bannerImg.height=routeBanner.height||512;
   list.append(bannerImg);
  }
  const intro=document.createElement('p');
  const km=(tour.metres/1000).toFixed(2);
  intro.textContent=localizedText({zh:`路线约 ${km} 公里 · 沿开放步道前行`,en:`About ${km} km along public paths`});list.append(intro);
  for(const [i,stop] of tour.stops.entries()){
   const stopGuideEn=resolveScenicStopGuideEn(audioGuidesEn,tour.id,stop.id);
   const stopGuide=getLocale()==='en'&&stopGuideEn?null:resolveScenicStopGuide(audioGuidesV2,tour.id,stop.id);
   const button=document.createElement('button');button.className=(stopGuide||stopGuideEn)?'poi-row scenic-stop-nav':'poi-row';button.textContent=`${i+1}. ${t(stop.name)} ↗`;
   button.onclick=()=>planRoute({id:tour.poiId,name:stop.name,world:stop.world,objectId:tour.objectId,scenicAreaId:tour.id,destinationAnchorId:tour.id+':'+stop.id+':arrival'},{track:false});
   if(stopGuide){
    const row=document.createElement('div');row.className='scenic-stop-item';
    const audioBtn=document.createElement('button');audioBtn.type='button';audioBtn.className='secondary scenic-stop-audio';
    audioBtn.dataset.stopGuideId=stopGuide.id;
    const current=audio?.guideState?.()??{id:null,status:'idle'},active=current.id===stopGuide.id&&['loading','playing'].includes(current.status);
    audioBtn.textContent=active?t('停止导览'):t('收听子站导览');
    audioBtn.title=message`${t(stop.name)}语音导览（约 ${guideDuration(stopGuide)} 秒）`;
    audioBtn.onclick=()=>toggleAudioGuide(stopGuide);
    const details=document.createElement('details');details.className='guide-transcript';
    if(current.status==='unsupported'&&current.id===stopGuide.id)details.open=true;
    const summary=document.createElement('summary');summary.textContent=t('查看导览词');
    const transcript=document.createElement('p');transcript.textContent=stopGuide.transcript;
    details.append(summary,transcript);
    row.append(button,audioBtn);
    if(stopGuideEn){
     const enBtn=document.createElement('button');enBtn.type='button';enBtn.className='secondary scenic-stop-audio scenic-stop-audio-en';
     enBtn.dataset.stopGuideEnId=stopGuideEn.id;
     const enActive=current.id===stopGuideEn.id&&['loading','playing'].includes(current.status);
     enBtn.textContent=getLocale()==='en'?(enActive?t('停止导览'):t('收听子站导览')):enActive?t('停止 EN'):'EN';
     enBtn.title=`${t(stop.name)} English Audio Guide (~${guideDuration(stopGuideEn)}s)`;
     enBtn.setAttribute('aria-label',message`${t(stop.name)} 英文语音导览`);
     const enDetails=document.createElement('details');enDetails.className='guide-transcript guide-transcript-en';
     if(current.status==='unsupported'&&current.id===stopGuideEn.id)enDetails.open=true;
     const enSummary=document.createElement('summary');enSummary.textContent='EN Transcript';
     const enTranscript=document.createElement('p');enTranscript.lang='en';enTranscript.textContent=stopGuideEn.transcript;
     enDetails.append(enSummary,enTranscript);
     enBtn.onclick=()=>{enDetails.open=true;void toggleAudioGuide(stopGuideEn);};
     row.append(enBtn,details,enDetails);
    }else row.append(details);
    list.append(row);
   }else if(stopGuideEn){
    const row=document.createElement('div');row.className='scenic-stop-item';
    const current=audio?.guideState?.()??{id:null,status:'idle'},enActive=current.id===stopGuideEn.id&&['loading','playing'].includes(current.status);
    const enBtn=document.createElement('button');enBtn.type='button';enBtn.className='secondary scenic-stop-audio scenic-stop-audio-en';
    enBtn.dataset.stopGuideEnId=stopGuideEn.id;
    enBtn.textContent=getLocale()==='en'?(enActive?t('停止导览'):t('收听子站导览')):enActive?t('停止 EN'):'EN';
    enBtn.title=`${t(stop.name)} English Audio Guide (~${guideDuration(stopGuideEn)}s)`;
    enBtn.setAttribute('aria-label',message`${t(stop.name)} 英文语音导览`);
    const enDetails=document.createElement('details');enDetails.className='guide-transcript guide-transcript-en';
    if(current.status==='unsupported'&&current.id===stopGuideEn.id)enDetails.open=true;
    const enSummary=document.createElement('summary');enSummary.textContent='EN Transcript';
    const enTranscript=document.createElement('p');enTranscript.lang='en';enTranscript.textContent=stopGuideEn.transcript;
    enDetails.append(enSummary,enTranscript);
    enBtn.onclick=()=>{enDetails.open=true;void toggleAudioGuide(stopGuideEn);};
    row.append(button,enBtn,enDetails);
    list.append(row);
   }else list.append(button);
  }
  if(changed&&cityMapRect){const points=tour.legs.flatMap(l=>l.points),xs=points.map(p=>p[0]),zs=points.map(p=>p[2]),r=cityMapRect;mapView.cx=(Math.min(...xs)+Math.max(...xs))/2;mapView.cz=(Math.min(...zs)+Math.max(...zs))/2;mapView.scale=Math.min(r.width/(Math.max(...xs)-Math.min(...xs)+180),r.height/(Math.max(...zs)-Math.min(...zs)+180))*.85;}
 }
 for(const child of components){const button=document.createElement('button');button.className='poi-row';button.textContent=`${t(child.name)} · ${districtLabel(child)} ${hasMapPosition(child)?'↗':t('· 仅资料')}`;button.onclick=()=>selectPoiFromUser(child);d.querySelector('.poi-components').append(button);}
 drawMap();
}
function selectMetroExit(marker){
 if(planningPoi)cancelMapPlan();
 quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
 selectedPoi=null;selectedMetro=marker;renderPoiList();
 const d=$('poi-detail'),{exit,underground}=marker;
 d.hidden=false;
 if(underground){
  const title=exit?message`${exit.id} 出口 · 通往${t(exit.destination)}`:t('五一广场站公共连接');
  const copy=placeBasisCopy({kind:'foyer',estimated:true,source:exit?.source??marker?.source??''},{localizedText});
  d.innerHTML=html`<h3>${escapeHtml(title)}</h3><p>${escapeHtml(t('6C 通往下沉庭院，6D 通往商业 G2。'))}</p>`;
  d.append(renderBasisDisclosure(document,copy,{localizedText}));
 }else{
  const copy=placeBasisCopy({kind:'metro-exit',wgs84:Boolean(exit?.wgs84),estimated:!exit?.wgs84,source:exit?.source??''},{localizedText});
  d.innerHTML=html`<h3>${escapeHtml(message`${exit.stationName} ${exit.id} 号口`)}</h3>`;
  d.append(renderBasisDisclosure(document,copy,{localizedText}));
 }
 drawMap();
}
function selectMapStop({stop,itinerary}){
 quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
 if(planningPoi)cancelMapPlan();
 selectedMetro=null;
 const d=$('poi-detail');
 d.hidden=false;
 d.innerHTML=html`<h3>${escapeHtml(t(stop.name))}</h3><button type="button" class="primary detail-action">前往本站</button>`;
 d.querySelector('button').onclick=()=>itinerary?goToItineraryStop():void planRoute(stop,{track:false,walk:true});
}
function sourceUrl(p){const source=Array.isArray(sources)?sources.find(s=>s.id===p.sourceIds?.[0]):sources[p.sourceIds?.[0]];return p.sceneSource?.url||source?.url||source?.sourceUrl||'https://whhlyt.hunan.gov.cn/whhlyt/cyfz/ggxxcx/lyajjqcx/index.html';}
function showRoadApproach(state){
  if(!pendingRoute)return;const direction=bearingTo(state,pendingRoute.roadStart);
  $('route-distance').textContent=direction.distance<4?t('已接近标记道路，可以重新规划路线。'):message`道路方向：${direction.label} · ${Math.round(direction.distance)}米。沿可通行步道走近后重新规划。`;
}
function updatePassport(){
  if(!journey||!passportLedger||!visible('journey-panel'))return;
  const data=journey.snapshot(),ledger=passportLedger(data),milestones=journey.milestones(ledger);
  const playerPos=world?.player;
  const signature=JSON.stringify([ledger,data.explorationV1,milestones,data.photoCollection,data.quests,data.npcMemory,data.unlocks,data.streetFinds,playerPos?.x,playerPos?.z]);
  if(signature===passportSignature){
    if(data.quests?.['steamed-egg']?.status==='carrying')_gameHudMod?.syncPassportEggHeat(journey);
    return;
  }
  passportSignature=signature;
  const {passport,value}=document.activeElement?.dataset??{};
  renderPassport({ledger,progress:data.explorationV1,milestones,photoCollection:data.photoCollection,storyData:data,playerPos});
  if(passport){
    const controls=[...$('journey-panel').querySelectorAll('[data-passport]:enabled')];
    (controls.find(b=>b.dataset.passport===passport&&b.dataset.value===value)||
      controls.find(b=>b.dataset.passport==='go'||b.dataset.passport==='next')||$('journey-panel').querySelector('[data-close]')).focus();
  }
}

function passportAction(e){
  const button=e.target.closest('[data-passport]');
  if(!button||session.panel!=='journey-panel')return;
  const {passport,value}=button.dataset,trip=journey.exploration;
  if(passport==='district')return openMap(value);
  if(passport==='finale'){
    const completed=trip.snapshot().completed[value];
    if(completed){
      closePanels();
      showCompletion({kind:'itinerary',id:value,at:completed.at});
      $('save-route-postcard').focus();
    }
    return;
  }
  if(['pause','next','end'].includes(passport)){
    if(hasItineraryRoute())cancelRoute();
    trip[passport]();
  }else if(passport==='start')trip.start(value);
  else if(passport==='retry')trip.retrySkipped();
  else if(passport==='up'||passport==='down')trip.moveRemaining(value,passport==='up'?-1:1);
  else if(passport==='go')return goToItineraryStop();
  updatePassport();saveProgress();
}

function goToItineraryStop(){
  const stop=journey.exploration.go();
  updatePassport();
  if(stop)void planRoute({...stop.destination,itineraryStopKey:stop.key},{track:false,walk:true});
}

function hasItineraryRoute(){
  return Boolean(planningPoi?.itineraryStopKey||route?.itineraryStopKey||pendingRoute?.poi.itineraryStopKey);
}
function hasNamedPlaceTarget(place){
  return Boolean(place&&typeof place.name==='string'&&place.name.trim());
}
function restoreTrackedPlace({preserveDelivery=false}={}){
  const id=journey.snapshot().trackedTarget;
  const place=id&&experience.get(id);
  if(!hasNamedPlaceTarget(place)){
    navigationFocus.clearPlace();
    return;
  }
  if(preserveDelivery&&navigationFocus.snapshot().activeSource==='delivery')return;
  navigationFocus.selectPlace({id,name:place.name.trim(),world:place.world});
}
function cancelRoute({renderSelection=true}={}){
  const hadItinerary=hasItineraryRoute();
  const cancelledPoi=planningPoi??pendingRoute?.poi??route?.requestPoi;
  const wasDeliveryRoute=Boolean(cancelledPoi?.deliveryTargetKind);
  routePlanRequest++;planningPoi=null;route=null;pendingRoute=null;auto=false;
  if(wasDeliveryRoute)clearDeliveryAutoAdvance();
  world.setAutoWalk(false);world.setRoute(null);$('route-card').hidden=true;$('auto-walk').disabled=false;
  if(!wasDeliveryRoute){
    const trackedId=journey.snapshot().trackedTarget;
    if(trackedId&&!hasNamedPlaceTarget(experience.get(trackedId)))journey.track(null);
    restoreTrackedPlace({preserveDelivery:true});
  }else if(renderSelection){
    restoreTrackedPlace();
  }else if(navigationFocus.snapshot().activeSource==='place'&&!hasNamedPlaceTarget(navigationFocus.snapshot().activeTarget)){
    navigationFocus.clearPlace();
  }
  if(hadItinerary){journey.exploration.pause();updatePassport();}
  hud.update(world.getState());
  if(renderSelection&&selectedPoi&&visible('map-panel'))selectPoi(selectedPoi);
  syncMapRouteBanner('');
  saveProgress();
}
function quickTravelTarget(p){
  if(!hasMapPosition(p)||!pois.some(poi=>poi.id===p.id))return null;
  if(p.id==='cs-prd-04272c9c79'){
    const curated=CITY_ITINERARIES.flatMap(trip=>trip.stops).find(stop=>stop.poiId===p.id);
    if(curated?.destination)return curated.destination;
  }
  const destination=world.getPlaceDestination(p);
  if(canQuickTravel(p,destination))return p;
  if(destination?.role==='observation'&&destination.qualification==='source-walking-node-awaiting-loaded-support'){
    return {...p,destinationAnchorId:destination.id};
  }
  const stop=CITY_ITINERARIES.flatMap(trip=>trip.stops).find(stop=>stop.poiId===p.id&&stop.observationId);
  return stop?stop.destination:null;
}
function cancelQuickTravel(){
  quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
  if(selectedPoi&&visible('map-panel'))selectPoi(selectedPoi);
  toast(t('已取消快速前往。'));
}
async function quickTravel(p,target,{timeoutMs=15000}={}){
  $('poi-search')?.blur?.();
  if(taxiPassenger||friendsPanel?.isPassenger())return;
  if(!activityAllowed('quick_travel'))return;
  cancelRoute({renderSelection:false});
  if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
  const request=new AbortController(),revision=panelRevision,version=routePlanRequest;
  quickTravelRequest=request;
  if(typeof quickTravelState==='object'&&quickTravelState){
    quickTravelState.startAt=Date.now();
    quickTravelState.stage='hydrate';
    quickTravelState.label='正在准备场景模块…';
  }
  const isCurrent=()=>quickTravelRequest===request&&panelRevision===revision&&routePlanRequest===version&&
    session.panel==='map-panel'&&selectedPoi?.id===p.id&&!document.hidden&&activityAllowed('quick_travel',false);
  selectPoi(p);
  if(typeof quickTravelState==='object'&&quickTravelState&&typeof setInterval==='function'){
    quickTravelState.timerId=setInterval(()=>{
      if(!isCurrent()){if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();return;}
      if(typeof syncQuickTravelStatusText==='function')syncQuickTravelStatusText();
    },1000);
  }
  toast(t('正在准备目的地…'));
  const result=await world.quickTravelTo(target,{
    isCurrent,
    signal:request.signal,
    timeoutMs,
    onProgress:({stage,label}={})=>{
      if(!isCurrent())return;
      if(typeof quickTravelState==='object'&&quickTravelState){
        if(stage)quickTravelState.stage=stage;
        if(label)quickTravelState.label=label;
      }
      if(typeof syncQuickTravelStatusText==='function')syncQuickTravelStatusText();
    },
  });
  if(!isCurrent()){
    if(quickTravelRequest===request){quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();if(visible('map-panel'))selectPoi(p);}
    return;
  }
  quickTravelRequest=null;
  if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
  if(!result.ok){
    selectPoi(p);
    const localize=typeof localizedText==='function'?localizedText:entry=>entry.zh;
    const messageText=result.reason==='timeout'
      ?localize({zh:'加载超时，请检查网络或稍后重试。',en:'Loading timed out. Please check your connection or try again later.'})
      :t({
        'unsafe-landing':'入口暂时无法安全抵达，请稍后再试。',
        'landing-occupied':'入口落点暂时被占用，请稍后再试。',
        'unverified-anchor':'此处暂时没有可用的公共入口或观景点。',
        'navigation-cancelled':'已取消快速前往。',
      }[result.reason]??'目的地暂时无法加载，请稍后再试。');
    toast(messageText,result.reason==='unsafe-landing'?{safety:true}:undefined);
    return;
  }
  visitSince.clear();
  const registered=experience.registerPlace(p);
  if(hasNamedPlaceTarget(registered))journey.track(registered.id);
  else{
    const trackedId=journey.snapshot().trackedTarget;
    if(trackedId&&!hasNamedPlaceTarget(experience.get(trackedId)))journey.track(null);
  }
  if(navigationFocus.snapshot().activeSource==='place'&&!hasNamedPlaceTarget(navigationFocus.snapshot().activeTarget)){
    navigationFocus.clearPlace();
  }
  closePanels();syncUndergroundMapFocus();
  const latest=world.getState();
  const travel=world.getTravelState?.()??latest;
  const syncedState={...latest,x:travel.x??latest.x,y:travel.y??latest.y,z:travel.z??latest.z,
    ...(travel.mobility?{mobility:travel.mobility}:{})};
  hud.update(syncedState);syncBikeControls(syncedState.mobility);saveProgress();
  toast(message`已抵达 ${t(p.name)}。`);
}
function routeArrived(travel){
  return Boolean(route?.reachable&&travel&&(travel.phase==='arrived'||travel.arrived||travel.canComplete)
    &&(!travel.targetId||travel.targetId===(route.targetId??route.poiId)));
}
function startRouteWalk(){
  if(routeArrived(world.getTravelState()))return;
  if(!activityAllowed('shortcut'))return;
  if(taxiPassenger||friendsPanel?.isPassenger())return;
  if(!route||!session.started||document.hidden||!session.snapshot().movement||visible('postcard-lightbox')||visible('confirm-dialog'))return;
  if(world.getTravelState().mobility.mode!=='walk'){
    const current=route;
    world.requestBikeDismount(()=>{
      if(route===current&&explorationVisible())void planRoute(current.requestPoi,{track:!current.itineraryStopKey,walk:true});
    });
    return;
  }
  world.setAutoWalk(true);auto=world.getTravelState().autoWalk;
  syncRouteLocale();
}
async function planRoute(p,{track=true,closePanel=true,walk=false,streetAnchor=false,forceWalk=false}={}){
  if(!hasMapPosition(p))return null;
  if(planningPoi?.fromOrderCard&&!p.fromOrderCard)cancelOrderPlan();
  quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();toast(t('正在沿真实道路规划路线…'));
  const hadItinerary=hasItineraryRoute();
  const isDeliveryPoi=Boolean(p?.deliveryTargetKind||p?.deliveryStage);
  const deliveryGenAtStart=isDeliveryPoi?deliveryNavGen:null;
  const request=++routePlanRequest;
  const isCurrent=()=>request===routePlanRequest&&(deliveryGenAtStart===null||deliveryGenAtStart===deliveryNavGen);
  planningPoi=p;route=null;pendingRoute=null;auto=false;world.setRoute(null);world.setAutoWalk(false);
  if(!p.itineraryStopKey&&hadItinerary){journey.exploration.pause();updatePassport();}
  if(hadItinerary)hud.update(world.getState());
  $('route-phase').textContent=t('规划中');$('route-name').textContent=t(p.name);$('route-distance').textContent=t('正在核对附近道路与通道…');
  $('auto-walk').hidden=false;$('auto-walk').disabled=true;$('route-card').hidden=false;
  if(selectedPoi&&visible('map-panel'))selectPoi(selectedPoi);
  saveProgress();
  const originPanel=session.panel,originRevision=panelRevision;
  if(isDeliveryPoi&&closePanel&&visible('map-panel'))renderMapWorkOrders();
  const closeOriginPanel=()=>{if(closePanel&&isCurrent()&&panelRevision===originRevision&&session.panel===originPanel)closePanels();};
  try{
  const useStreetAnchor=Boolean(streetAnchor||p.streetAnchor);
  const rawInteractionRadius=Number(p?.interactionRadius??p?.radius??p?.world?.interactionRadius??p?.world?.radius);
  const interactionRadius=Number.isFinite(rawInteractionRadius)&&rawInteractionRadius>0?rawInteractionRadius:3;
  const maxTargetSnapDistance=useStreetAnchor?Math.max(68,interactionRadius+4):Math.max(12,interactionRadius+4);
  const reachabilityOptions={verifyTargetReachable:true,interactionRadius,maxTargetSnapDistance,targetId:p.id,streetAnchorId:p.streetAnchorId??p.dockId};
  syncMapRouteBanner('');
  const result=await planCurrentRoute({prepare:ensureGraph,plan:current=>{
    if(current()&&p.id&&visible('map-panel')){
      const button=isDeliveryPoi
        ?Array.from($('r13-work-orders').querySelectorAll('[data-delivery-order-route]')).find(el=>el.dataset.deliveryOrderRoute===p.routeId)
        :selectedPoi?.id===p.id?$('poi-detail').querySelector('.poi-route-button'):null;
      if(button)button.textContent=planningLabel();
    }
    return useStreetAnchor
    ?world.planWalkingRoute(graph,p.world,{...reachabilityOptions,isCurrent:current})
    :world.planPlaceRoute(graph,p,{...reachabilityOptions,isCurrent:current});},isCurrent});
  if(!isCurrent()||!result)return null;
  planningPoi=null;
  if(!result.reachable){
    if(result.reason==='off-road-start'&&result.startRoadPosition){
      route=null;auto=false;world.setRoute(null);world.setAutoWalk(false);
      pendingRoute={poi:p,roadStart:result.startRoadPosition,walk};
      $('route-phase').textContent=t('先到道路');$('route-name').textContent=t(p.name);showRoadApproach(world.getState());
      $('auto-walk').textContent=t('重新规划路线');$('route-card').hidden=false;
      if(track&&!isDeliveryPoi&&!p.isFallbackNearestPoint&&!journey.snapshot().trackedTarget)journey.track(experience.registerPlace(p).id);closeOriginPanel();hud.update(world.getState());saveProgress();
      toast(t('目的地已保留。先沿步道走到道路附近，再继续规划。'));return result;
    }
    if(p.itineraryStopKey){journey.exploration.pause();updatePassport();}
    const reasons={
      'scenic-anchor-unavailable':t('本站公开观景锚点尚不可用，请稍后重试。'),
      'unreachable-start-layer':t('当前位置与附近路线之间的入口或楼层尚未接通，请沿现有通道走近后重试。'),
      'layer-mismatch':t('起点与目标楼层或通道尚未贯通，请沿公共步道靠近后重试。'),
      'disconnected-road-network':t('现有道路与空间连接中这段路线未连通。'),
      'graph-disconnected':t('现有道路与空间连接中这段路线未连通。'),
      'no-nearby-road-node':t('附近缺少可核实道路节点，请靠近道路后再试。'),
      'no-walkable-node':t('附近无可用步行节点，请靠近道路后重试。'),
      'validation-failed':t('路段通行校验未通过，请改选附近入口或手动走近。'),
      'chunk-not-resident':t('目标街区仍在加载中，请稍候片刻再重试。'),
      'start-too-far-from-road':t('请先走到附近道路。'),
      'target-too-far-from-road':t('景点入口与道路尚未完成核对。'),
      'target-off-road-unreachable':t('目的地偏离可步行道路过远，暂时无法直达。'),
      'target-final-leg-blocked':t('目的地末段存在障碍阻挡，暂时无法直达。'),
    };
    const reasonText=reasons[result.reason]||t('暂时无法规划步行路线，请选择附近地点重试。');
    const altPoint=result.lastReachablePoint&&Number.isFinite(result.lastReachablePoint.x)&&Number.isFinite(result.lastReachablePoint.z)
      ?{x:result.lastReachablePoint.x,z:result.lastReachablePoint.z,distance:result.lastReachableDistance,targetId:p.id,name:p.name}
      :null;
    if(p?.sharedDockTrack||String(p?.id??'').startsWith('shared-dock:')){
      pendingRoute={poi:p,walk:true,retryable:true,reason:result.reason||'unreachable'};
      $('route-phase').textContent=t('追踪失败');
      $('route-name').textContent=t(p.name);
      $('route-distance').textContent=`${reasonText}\n${t('点击“重新规划路线”重试。')}`;
      $('auto-walk').textContent=t('重新规划路线');
      $('auto-walk').disabled=false;
      $('route-card').hidden=false;
    }
    syncMapRouteBanner(reasonText,altPoint);
    toast(reasonText);return result;
  }
    pendingRoute=null;route={...result,poiId:p.id,name:p.name,requestPoi:p,planGen:request,...(p.itineraryStopKey?{itineraryStopKey:p.itineraryStopKey}:{})};auto=false;world.setRoute(route);
    if(isDeliveryPoi){
      const stage=p.deliveryStage??p.deliveryTargetKind;
      activeDeliveryNavBinding={
        runId:p.runId??null,
        routeId:p.routeId??null,
        stage,
        checkpointIndex:p.checkpointIndex??null,
        planGen:request,
      };
      navigationFocus.selectDelivery({
        kind:stage,stage,routeId:p.routeId??null,runId:p.runId??null,
        poiId:p.id,name:p.name,world:p.world,checkpointIndex:p.checkpointIndex??null,
      });
    }else{
      navigationFocus.selectPlace({id:p.id,name:p.name,world:p.world});
    }
    syncMapRouteBanner('');
    $('route-phase').textContent=t('步行前往');$('route-name').textContent=t(p.name);
    syncRouteLocale();
    $('route-card').hidden=false;
    if(track&&!isDeliveryPoi&&!p.isFallbackNearestPoint&&!journey.snapshot().trackedTarget)journey.track(experience.registerPlace(p).id);
    const samePanel=panelRevision===originRevision&&session.panel===originPanel;
    closeOriginPanel();
    if(walk&&(forceWalk||samePanel||!closePanel)&&explorationVisible())startRouteWalk();
    hud.update(world.getState());saveProgress();toast(t('步行路线已规划。'));return result;
  }catch(e){if(isCurrent()){if(p.itineraryStopKey){journey.exploration.pause();updatePassport();}const reasons={'navigation-environment-changed':t('附近地图已更新，请重新规划路线。'),'navigation-destination-unavailable':t('目的地地图未能加载，请稍后重试。'),'navigation-chunk-budget':t('这处入口暂时无法准备完整地图，请改选附近地点。')};const errText=reasons[e.message]??t('暂时无法规划步行路线，请选择附近地点重试。');if(p?.sharedDockTrack||String(p?.id??'').startsWith('shared-dock:')){pendingRoute={poi:p,walk:true,retryable:true,reason:e?.message||'plan-error'};$('route-phase').textContent=t('追踪失败');$('route-name').textContent=t(p.name);$('route-distance').textContent=`${errText}\n${t('点击“重新规划路线”重试。')}`;$('auto-walk').textContent=t('重新规划路线');$('auto-walk').disabled=false;$('route-card').hidden=false;}
    toast(errText,{allowInModal:Boolean(p.itineraryStopKey&&session.panel==='journey-panel')});
   }return null;}
  finally{
    if(isCurrent()){
      planningPoi=null;$('auto-walk').disabled=false;
      if(isDeliveryPoi&&visible('map-panel'))renderMapWorkOrders();
      if(selectedPoi&&visible('map-panel'))selectPoi(selectedPoi);
      if(!route&&!pendingRoute){$('route-card').hidden=true;saveProgress();}
    }
  }
}
function startWuyiReturnToSurfaceRoute(surfaceRoute){
  if(!surfaceRoute?.reachable||!surfaceRoute.points?.length)return false;
  const hadItinerary=hasItineraryRoute();
  quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
  routePlanRequest++;
  planningPoi=null;
  pendingRoute=null;
  auto=false;
  world.setAutoWalk(false);
  if(hadItinerary){journey.exploration.pause();updatePassport();}
  const requestPoi={id:`surface-return:${surfaceRoute.stairId??'wuyi'}`,name:'五一广场地面出口',world:surfaceRoute.target};
  route={
    ...surfaceRoute,
    poiId:null,
    name:requestPoi.name,
    requestPoi,
    targetKind:'surface-return',
    destination:{world:surfaceRoute.target,role:'surface-return'},
  };
  world.setRoute(route);
  syncRouteLocale();
  $('route-card').hidden=false;
  $('auto-walk').disabled=false;
  closePanels();
  hud.update(world.getState());
  saveProgress();
  toast(t('已规划返回地面路线，请沿通道与楼梯步行返回地面。'));
  return true;
}
function syncRouteLocale(){
  const target=planningPoi??pendingRoute?.poi??route?.requestPoi;
  if(!target)return;
  const travel=!planningPoi&&!pendingRoute?world.getTravelState():null;
  const isBlocked=Boolean(travel&&(travel.phase==='blocked'||travel.blocked));
  const arrived=routeArrived(travel);
  $('auto-walk').hidden=arrived;
  $('route-name').textContent=t(target.name);
  $('route-phase').textContent=arrived?t('已到达'):planningPoi?t('规划中'):pendingRoute?(pendingRoute.retryable?t('追踪失败'):t('先到道路')):isBlocked?t('路线受阻'):route?.targetKind==='surface-return'?t('返回地面'):t('步行前往');
  $('auto-walk').textContent=arrived?t('已到达'):pendingRoute||isBlocked?t('重新规划路线'):auto?t('暂停前行'):t('沿路线前行');
  if(planningPoi)$('route-distance').textContent=t('正在核对附近道路与通道…');
  else if(pendingRoute){
    if(pendingRoute.roadStart)showRoadApproach(world.getState());
  }
  else {
    const recoverBtn=$('route-recover');
    const canRecover=Boolean(isBlocked||travel?.stopReason?.recoveryActions?.includes?.('recover-nearby')||travel?.blocked?.recoverable);
    if(recoverBtn)recoverBtn.hidden=!canRecover;
    const liveSpeed=Number.isFinite(travel?.mobility?.speed)&&travel.mobility.speed>0.5?travel.mobility.speed:MOVE_SPEED;
    const dynamicEtaSec=Number.isFinite(travel?.remainingMeters)&&travel.remainingMeters>=0
      ? travel.remainingMeters/liveSpeed
      : travel?.estimatedSeconds;
    const progressLine=(()=>{
      if(!isBlocked&&(travel?.phase==='arrived'||travel?.canComplete))return routeProgressText(travel);
      if(Number.isFinite(travel?.remainingMeters)&&Number.isFinite(dynamicEtaSec)){
        const distStr=travel.remainingMeters<1000?message`${Math.round(travel.remainingMeters)} 米`:message`${(travel.remainingMeters/1000).toFixed(2)} 公里`;
        const etaStr=dynamicEtaSec<60
          ? localizedText({zh:`约 ${Math.max(1,Math.round(dynamicEtaSec))} 秒步行`,en:`~${Math.max(1,Math.round(dynamicEtaSec))}s walk`})
          : localizedText({zh:`约 ${Math.max(1,Math.ceil(dynamicEtaSec/60))} 分钟步行`,en:`~${Math.max(1,Math.ceil(dynamicEtaSec/60))} min on foot`});
        const base=`${localizedText({zh:'剩余',en:'Left'})} ${distStr} · ${etaStr}`;
        const stopMsg=travel?.stopReason?.message||travel?.blocked?.message||'';
        return stopMsg?`${base}\n${t(stopMsg)}`:base;
      }
      return routeProgressText(travel);
    })();
    const destination=typeof formatDestinationHint==='function'
      ?formatDestinationHint(route,{t,localizedText,alreadyWalking:Boolean(auto||travel?.autoWalk)})
      :(route.targetKind==='surface-return'?t('沿现有通道与楼梯返回地面。'):
      route.targetKind==='scenic-observation'?localizedText({zh:'终点位于该地点的公共步道上。',en:'The route ends on the public path at this location.'}):
      route.destination?.role==='entrance'?t('终点就在公共入口处。'):
      route.targetSnapDistance>4?t('沿步道走到附近，最后一段请步行。'):
      t('终点在附近街边。'));
    const reflection=itineraryChapter(route.itineraryStopKey?.split(':')[0],route.itineraryStopKey).reflection;
    const blockedLine=canRecover?t('路线受阻，可点击“安全脱困”移至附近安全地面或手动绕行。'):'';
    const detail=[progressLine,blockedLine,arrived?'':destination,...(reflection?[reflection]:[])].filter(Boolean).join('\n');
    if($('route-distance').textContent!==detail)$('route-distance').textContent=detail;
  }
}
// The ledger and import recovery record use the economy store's existing
// database so a profile replacement and its backup commit in one transaction.
function portableLedger(mode, readOrWrite){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('block-changsha-economy-offline',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('ledger');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      let transaction;
      try{transaction=db.transaction('ledger',mode);}
      catch(error){db.close();reject(error);return;}
      let value;
      transaction.oncomplete=()=>{db.close();resolve(value);};
      transaction.onabort=()=>{db.close();reject(transaction.error??new Error('Profile transaction aborted'));};
      try{
        const store=transaction.objectStore('ledger');
        const read=store.get('portable-profile');
        read.onsuccess=()=>{
          try{value=readOrWrite(store,read.result);}catch{transaction.abort();}
        };
      }catch{transaction.abort();}
    };
  });
}
function portableProgress(){
  const saved=session.started?world.getState():readProgress();
  const point=saved&&Object.fromEntries(['x','y','z','yaw','pitch'].filter(key=>Number.isFinite(saved[key]))
    .map(key=>[key,saved[key]]));
  return point?.x!==undefined&&point?.z!==undefined?
    {...point,worldVersion:session.started?worldVersion():saved.worldVersion??'portable'}:null;
}
async function readLocalPortableProfile(){
  await ensureGameplayRuntime();
  const store=openEconomyStore();
  try{
    const saved=await store.snapshot();
    if(!saved.ok)throw Error('Profile unavailable');
    portableId??=profileMetadata?.profileId??localStorage.getItem('block-world-profile-id')??newEconomyOperationId();
    localStorage.setItem('block-world-profile-id',portableId);
    const cityState={...profileMetadata?.cityState};
    const position=portableProgress();
    if(position||saved.snapshot.homeSpawnId){
      cityState.changsha={...cityState.changsha,...(position&&{position}),
        homeSpawnId:saved.snapshot.homeSpawnId??null};
    }
    return normalizePortableProfile({schemaVersion:3,profileId:portableId,avatarV2:playerAppearance,
      economy:saved.snapshot,cityState,catalogVersion:profileMetadata?.catalogVersion??'changsha-1',updatedAt:Date.now()});
  }finally{store.close();}
}
function portableProfileReady(){
  return Boolean(world&&(scooterSession||!session.started))&&!friendsPanel?.joined()&&!cityConnection&&
    !taxiReceipt&&!taxiPlanning&&!phoneEconomy?.vehicleRide&&!phoneEconomy?.sharedRide&&
    (!session.started||activities?.getSnapshot().mode==='walk')&&world.getTravelState().mobility.mode==='walk';
}
function importedProgress(profile,previous){
  const position=profile.cityState.changsha?.position;
  const safe=position&&Number.isFinite(position.x)&&Number.isFinite(position.z)&&
    [position.x,position.z].every(value=>Math.abs(value)<=1e7);
  const point=safe?Object.fromEntries(['x','y','z','yaw','pitch'].filter(key=>Number.isFinite(position[key]))
    .map(key=>[key,position[key]])):{};
  return {...previous,...point,worldVersion:safe?position.worldVersion??'portable':previous?.worldVersion,
    mobility:{mode:'walk'},characterIdentity:profile.avatarV2,portableImport:profile.importId};
}
async function applyLocalPortableProfile(profile,backup){
  if(!portableProfileReady())throw Error('Profile is in use');
  await ensureGameplayRuntime();
  if(!portableProfileReady())throw Error('Profile is in use');
  const homeSpawnId=profile.cityState.changsha?.homeSpawnId;
  const economy={...profile.economy,vehicleRide:null,sharedRide:null,
    homeSpawnId:Object.hasOwn(profile.economy.homes,homeSpawnId)?homeSpawnId:null};
  if(!readEconomyState(economy)?.ok)throw Error('Invalid economy');
  const record={...portableImportFingerprints(profile,economy),profileId:profile.profileId,avatarV2:profile.avatarV2,
    catalogVersion:profile.catalogVersion,cityState:profile.cityState};
  const writePortable=async store=>{
    await portableLedger('readwrite',(ledger,existing)=>{
      const current=ledger.get('offline');
      current.onsuccess=()=>{
        try{
          if(isPortableImportRetry(existing,record,current.result)){
            record.importId=existing.importId;
            return;
          }
          record.importId=newEconomyOperationId();
          const latest=normalizePortableProfile({...backup,economy:current.result??backup.economy});
          ledger.put(economy,'offline');
          ledger.put({...record,backup:latest},'portable-profile');
        }catch{ledger.transaction.abort();}
      };
    });
    return store.snapshot();
  };
  let result;
  if(scooterSession){
    result=await scooterSession.commit(writePortable);
  }else{
    const store=openEconomyStore();
    try{result=await writePortable(store);}
    finally{store.close();}
  }
  if(!result?.ok)throw Error('Profile refresh failed');
  profileMetadata=record;portableId=record.profileId;
  playerAppearance=record.avatarV2;
  world.setPlayerAppearance(playerAppearance);
  world.restoreStreetToyEquipment(result.snapshot.equipment);
  const progressState=importedProgress(record,readProgress());
  if(session.started&&progressState.worldVersion===worldVersion()&&Number.isFinite(progressState.x)){
    await world.restore(progressState);
  }
  localStorage.setItem(PROGRESS_KEY,JSON.stringify(progressState));
  syncWelcomeSave(progressState);
}
async function joinPublicCity({endpoint,host,city,ticket,roomCode,roomId,admission,confirmation,entryKind,signal,active,onStatus}){
  const {createMultiplayerPeers}=await import('./multiplayer-peers.mjs');
  if(!city.networkHash){
    const [cityManifest,{assets:sharedCatalog}]=await Promise.all([
      loadJson('./cities/changsha/manifest.json'),loadJson('./shared-assets/catalog.json'),
    ]);
    const context=createCityContext({cityManifest,sharedCatalog});
    city={id:context.id,packVersion:context.manifest.packVersion,networkHash:context.networkHash};
  }
  if(!active())return;
  friendsPanel?.leave();
  const demo=city.demo?await loadJson('./cities/'+city.id+'/demo-world.json'):null;
  if(!active())return;
  let lineEpoch,buffer,admitted=false,failed=false;
  const peers=demo?null:world.attachFriends(({scene,surfaces})=>{
    const view=createMultiplayerPeers({scene,surfaces,getLocale});
    return {...view,frame(at,{renderOriginX,renderOriginZ,x,z},readState){
      if(!admitted||!session.started)return;
      cityConnection?.position(at,{...readState(),x,z});
      view.render(at,renderOriginX,renderOriginZ,x,z);
    },dispose(){view.clear();}};
  });
  let connection;
  cityConnection?.close();
  connection=connectCity({endpoint,confirmedHost:host,city,ticket,roomCode,roomId,admission,confirmation,entryKind,signal,appearance:{
    hair:String(playerAppearance.hair??0),outfit:String(playerAppearance.outfit??0),palette:String(playerAppearance.top??0),
  },onMessage(message){
    if(!active())return;
    if(message.type==='welcome'){
      admitted=true;lineEpoch=message.lineEpoch;
      onStatus('joined',message.lineId);
      if(demo){
        const [x,y,z]=demo.spawn;
        connection.position(performance.now(),{x,y,z});
      }else if(!session.started){
        const enter=readProgress()?continueJourney:start;
        closePanels();
        void enter().then(()=>{
          if(roomCode&&active()&&admitted&&session.started&&!session.panel)showPanel('lan-panel',$('friends-button'));
        }).catch(()=>{
          if(active())onStatus('failed');
          failed=true;
          connection.close();
        });
      }
    }else if(message.type==='error'&&!admitted){
      failed=true;onStatus(message.code);connection.close();
    }else if(message.type==='aoi_reset'){
      buffer=null;peers?.clear();
    }else if(peers&&message.type==='aoi'&&message.lineEpoch===lineEpoch){
      const {seq,part,parts}=message;
      if(!Number.isSafeInteger(seq)||!Number.isInteger(part)||!Number.isInteger(parts)||
         part<1||part>parts||parts>64||![message.enter,message.delta,message.leave].every(Array.isArray))return;
      if(part===1)buffer={seq,parts,next:1,frames:[]};
      if(buffer?.seq!==seq||buffer.parts!==parts||buffer.next!==part){
        buffer=null;connection.resync();return;
      }
      buffer.frames.push(message);buffer.next++;
      if(part!==parts)return;
      for(const frame of buffer.frames){
        for(const id of frame.leave)if(typeof id==='string')peers.remove(id);
        for(const {actorId,state} of [...frame.enter,...frame.delta].filter(item=>item&&typeof item==='object')){
          if(typeof actorId!=='string'||!state||![state.x,state.y,state.z].every(Number.isFinite))continue;
          const ride=vehicleSpec(state.vehicleId)?{kind:state.vehicleId,stunt:'none',phase:0,lean:0,pitch:0}:null;
          const avatar=normalizeCharacterIdentityV2(Object.fromEntries(['hair','outfit'].map(key=>
            [key,Number(state.appearance?.[key])])));
          peers.receive({peerId:actorId,name:t('联机玩家'),avatar:encodePlayerAppearance(avatar),
            state:{x:state.x,y:state.y,z:state.z,yaw:0,mode:ride?'bike':'walk',ride}},'state',performance.now());
        }
      }
      buffer=null;
    }
  },onClose(){
    peers?.clear();
    if(cityConnection===connection)cityConnection=null;
    if(!failed)onStatus(admitted?'closed':'failed');
    admitted=false;
  }});
  cityConnection=connection;
}
function bindFriendsPanel(){
  if(!lanControlEnabled){
    const button=$('friends-button'),panel=friendCityWss?'lan-panel':'online-panel';
    button.hidden=!onlineEnabled;
    button.setAttribute('aria-controls',panel);
    button.onclick=e=>showPanel(panel,e.currentTarget);
    return null;
  }
  const form=$('friends-form'), room=$('friends-room'), server=$('friends-server'), name=$('friends-name');
  const bubble=$('friends-bubble'), pose=$('friends-pose'), invite=$('friends-invite');
  const params=new URLSearchParams(location.search);
  room.value=(params.get('room')??'').slice(0,12);
  // Embedded hosts can supply a loopback transport without an HTTP location.
  const localRoomUrl=location.protocol==='http:'?`ws://${location.host}/__game_room`:
    location.protocol?'':'ws://localhost';
  server.value=(params.get('roomServer')??localRoomUrl).slice(0,512);
  let client, presets, loading=false, generation=0, status='idle', copyNotice='';
  let coopProtocol, carpoolPose, carpoolSeat, carpoolRide, lastLandingAt=0;
  let receiptSocket, connectionRoom;
  const receiptProtocols=new Map();
  const roomPeers=new Map(), incomingDrinks=new Map();
  let announcedSeat=null,outgoingUntil=0,inviteDuration=0,inviteTimer;
  const invitations=document.createElement('div');
  $('friends-actions').append(invitations);
  const rideInvitations=document.createElement('div');
  $('friends-actions').append(rideInvitations);
  const carpoolErrors={
    CARPOOL_WALK_REQUIRED:'请先回到步行状态再上车。',
    CARPOOL_DRIVER_REQUIRED:'好友当前无法载客。',
    CARPOOL_OUT_OF_RANGE:'请走到好友的车旁再上车。',
    NO_PASSENGER_SEAT:'这辆车没有乘客座位。',
    VEHICLE_FULL:'这辆车已经坐满了。',
  };
  const taxiBusy=()=>taxiPlanning||['dispatching','arriving','boarding','riding'].includes(taxiSession?.snapshot().status);
  const alight=()=>client?.act('carpool_alight');
  let carpoolController=null,latestCarpoolArgs=null;
  const carpoolPanelLoader=createLazyPanelCoordinator({
    load:()=>loadLanPanelModule().then(mod=>{
      if(!carpoolController){
        carpoolController=mod.bindCarpoolControls({document,panel:$('friends-actions'),onAlight:alight,onBoard:id=>{
          if(!activityAllowed('board'))return;
          if(taxiBusy()||world.getTravelState().mobility.mode!=='walk')return toast(carpoolErrors.CARPOOL_WALK_REQUIRED);
          world.exitStreetPlay();input?.clear();world.stopMovement();saveProgress();
          if(!client.act('carpool_board',{targetId:id}))toast('房间操作暂未送达，请重试。',{safety:true});
        }});
      }
      return carpoolController;
    }),
    onError:()=>toast(t('搭车功能加载失败，请重试。'),{safety:true}),
  });
  const renderCarpool=args=>{
    latestCarpoolArgs=args;
    const controller=carpoolPanelLoader.getInstance();
    if(controller){controller(args);return;}
    if(!args?.candidates?.length&&!args?.seat)return;
    void carpoolPanelLoader.run(ctrl=>{
      if(latestCarpoolArgs)ctrl(latestCarpoolArgs);
    });
  };
  function updateCarpoolControls(){
    if(!client?.supportsCoop()&&!carpoolSeat)return;
    let candidates=[];
    if(!carpoolSeat&&visible('friends-panel')){
      const {x,y,z}=world.getTravelState();
      candidates=[...roomPeers.values()].filter(({state,coop})=>coop&&state?.mode==='bike'&&
        vehicleSpec(state.ride?.kind??'bike')?.rideFeel.passengerCapacity>0&&
        Math.hypot(state.x-x,state.y-y,state.z-z)<=coopProtocol.CARPOOL_BOARD_RANGE)
        .map(({peerId,name,state})=>({id:peerId,name,vehicleId:state.ride?.kind??'bike'}));
    }
    renderCarpool({candidates,seat:carpoolSeat,showHud:explorationVisible()});
  }
  function finishCarpool(){
    if(!carpoolSeat&&!carpoolRide)return;
    carpoolSeat=null;
    activities?.exit('carpool');
    if(carpoolRide){
      world.setTaxiLanding(carpoolRide);
      world.syncTaxiPassenger(null,carpoolRide);
      carpoolRide=null;
      saveProgress();
    }
    input?.clear();trail?.breakSegment();lastWalkPosition=null;
    updateCarpoolControls();
  }
  function coopEvent(event){
    if(event.type==='noodle_state'&&visible('shop-panel'))economyUi.render();
    if(event.type==='coop_error'){
      if(event.action.startsWith('noodle_')&&visible('shop-panel'))economyUi.setError(event.code);
      else toast(carpoolErrors[event.code]??'房间操作暂未送达，请重试。',{safety:true});
    }
    if(event.type==='carpool_state'&&event.peerId===event.selfId){
      if(!event.driverId)return finishCarpool();
      if(taxiBusy()||world.getTravelState().mobility.mode!=='walk'){alight();return;}
      if(!carpoolSeat&&activities&&!activities.enter('carpool').ok){alight();return;}
      carpoolSeat=event;
      lastLandingAt=0;
      quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
      if(session.photography)exitPhoto();
      closePanels();
      input?.clear();world.stopMovement();world.setAutoWalk(false);
      trail?.breakSegment();lastWalkPosition=null;
      updateCarpoolControls();
    }
  }
  // Receive wallet events on the room socket without changing the room-state client.
  function openRoomSocket(url){
    const key=`block-changsha-noodle-receipts:${url}:${connectionRoom}`;
    let protocol=receiptProtocols.get(key);
    if(!protocol){
      try{protocol=sessionStorage.getItem(key);}catch{}
      if(!coopProtocol.noodleReceiptProtocolOK(protocol)){
        const bytes=crypto.getRandomValues(new Uint8Array(16));
        protocol=coopProtocol.NOODLE_RECEIPT_PROTOCOL_PREFIX+
          Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
        try{sessionStorage.setItem(key,protocol);}catch{}
      }
      receiptProtocols.set(key,protocol);
    }
    const socket=new WebSocket(url,protocol);
    receiptSocket=socket;
    socket.addEventListener('message',({data})=>{
      if(receiptSocket!==socket||!client?.supportsCoop()||socket.protocol!==protocol||
          typeof data!=='string'||data.length>coopProtocol.MAX_PAYLOAD_BYTES)return;
      let raw;
      try{raw=JSON.parse(data);}catch{return;}
      if(raw?.type!=='noodle_receipt')return;
      const event=coopProtocol.readCoopEvent(raw);
      if(event?.receipt.actorId===client.selfId)void receiveNoodlePay(event.receipt,client.selfId,socket);
    });
    return socket;
  }
  async function receiveNoodlePay(receipt,selfId,socket){
    const paid=await scooterSession.commit(store=>commitNoodleShiftPay(store,receipt,selfId));
    if(!paid.ok){
      toast(formatEconomyError(paid.code));
      return;
    }
    if(receiptSocket===socket&&client.selfId===selfId){
      client.act('noodle_receipt_ack',{eventId:receipt.eventId});
    }
    if(!paid.replayed)toast(message`米粉铺工钱 +${receipt.amount} 长沙币`);
  }
  function stepCarpool(now){
    if(!carpoolSeat)return;
    const driver=carpoolPose?.(carpoolSeat.driverId);
    if(!driver)return;
    const seat=coopProtocol.seatPose(driver,carpoolSeat);
    const sin=Math.sin(seat.yaw),cos=Math.cos(seat.yaw);
    carpoolRide={vehicleId:carpoolSeat.vehicleId,position:driver,yaw:driver.yaw};
    // Use the world's passenger camera and collision-checked landing path.
    world.syncTaxiPassenger({
      position:{x:seat.x+sin*4.7,y:seat.y+2.7,z:seat.z+cos*4.7},
      target:{x:seat.x-sin*3,y:seat.y+.9,z:seat.z-cos*3},cabinIsolation:0,
    },{position:seat,yaw:seat.yaw});
    if(now-lastLandingAt>=300){lastLandingAt=now;world.setTaxiLanding(carpoolRide);}
  }
  function noodleView(){
    const view=client?.getNoodleState();
    if(!view)return null;
    return {...view,selfId:client.selfId,working:view.participants.includes(client.selfId),
      peerName:id=>roomPeers.get(id)?.name??t('好友')};
  }
  function noodleAction(action,preparation){
    if(!client?.supportsCoop())return economyResult('NOODLE_UNSUPPORTED');
    const view=noodleView();
    let sent;
    if(action==='lan-coop')sent=client.act('noodle_join');
    else if(action==='lan-leave')sent=client.act('noodle_leave');
    else if(action.startsWith('lan-claim-'))sent=client.act('noodle_claim',{station:action.slice(10)});
    else if(action.startsWith('lan-step-')){
      sent=client.act('noodle_step',{station:action.slice(9),orderId:view?.order?.id,preparation});
    }
    return economyResult(sent?economyCodes.OK:'COOP_SEND_FAILED');
  }
  let rideInviteSignature;
  function renderRideInvites(){
    const candidates=[...roomPeers.values()].filter(peer=>client?.supportsRide(peer.peerId));
    const challenge=scooterSession?.view().challenge;
    const incoming=challenge?.status==='invited'&&challenge.participantIds[1]===challenge.selfId;
    const signature=JSON.stringify([getLocale(),incoming?challenge.challengeId:null,candidates.map(({peerId,name})=>[peerId,name])]);
    if(signature===rideInviteSignature)return;
    rideInviteSignature=signature;
    const rows=candidates.map(peer=>{
      const row=document.createElement('p'),select=document.createElement('select'),button=document.createElement('button');
      select.setAttribute('aria-label',localizedText({zh:'比拼路线',en:'Challenge route'}));
      for(const route of DELIVERY_INTERACTION_ROUTES)select.add(new Option(t(route.name),route.routeId));
      button.type='button';button.textContent=getLocale()==='en'?`Race ${peer.name}`:`邀请 ${peer.name} 比拼`;
      button.onclick=()=>{
        if(handleAction('ride-invite',{targetId:peer.peerId,routeId:select.value}))closePanels();
      };
      row.append(select,button);return row;
    });
    if(incoming){
      const row=document.createElement('p'),peer=roomPeers.get(challenge.participantIds[0]);
      const route=resolveDeliveryRouteForRun(challenge.route.id);
      row.append([peer?.name,route&&t(route.name),localizedText({zh:'骑行比拼邀请',en:'Ride challenge invitation'})].filter(Boolean).join(' · '));
      for(const [accept,label] of [[true,'接受'],[false,'婉拒']]){
        const button=document.createElement('button');button.type='button';button.textContent=t(label);
        button.onclick=()=>{if(handleAction('ride-reply',accept)&&accept)closePanels();};
        row.append(button);
      }
      rows.unshift(row);
    }
    rideInvitations.replaceChildren(...rows);
  }
  function renderInvitations(){
    clearTimeout(inviteTimer);
    const now=performance.now();
    for(const [peerId,invite] of incomingDrinks)if(invite.expires<=now)incomingDrinks.delete(peerId);
    invitations.replaceChildren(...[...incomingDrinks.values()].map(invite=>{
      const row=document.createElement('p');
      row.append(message`${roomPeers.get(invite.peerId)?.name??t('好友')} 想送你${t(PRODUCTS[invite.drinkId].name)}。`);
      for(const [accepted,label] of [[true,'接受'],[false,'婉拒']]){
        const button=document.createElement('button');
        button.type='button';button.className='secondary';button.textContent=t(label);
        button.onclick=()=>{
          if(!client.act('drink_reply',{targetId:invite.peerId,inviteSeq:invite.inviteSeq,accepted}))return;
          incomingDrinks.delete(invite.peerId);renderInvitations();$('friends-leave').focus();
        };
        row.append(button);
      }
      return row;
    }));
    const next=Math.min(...[...incomingDrinks.values()].map(invite=>invite.expires));
    if(Number.isFinite(next))inviteTimer=setTimeout(renderInvitations,Math.max(1,next-now));
  }
  function dropPeer(id){
    roomPeers.delete(id);incomingDrinks.delete(id);
    world.removeStreetPeerPresentation(id);
    renderInvitations();renderRideInvites();
  }
  function social(event){
    if(event.type==='sit'||event.type==='stand')return;
    if(event.type==='error'){
      if(event.code==='seat_occupied'){
        announcedSeat=null;world.actStreetPlay('stand');
        toast('这张凳子已经有人坐了。');
      }else toast('房间互动暂未送达。',{safety:true});
      return;
    }
    if(event.type==='drink_invite'){
      incomingDrinks.set(event.peerId,event);renderInvitations();
      toast('收到赠饮邀请，打开好友面板回应。');
    }else if(event.type==='drink_result'){
      const sender=roomPeers.get(event.peerId);
      if(sender){
        incomingDrinks.delete(event.peerId);renderInvitations();
        if(event.accepted)world.applyStreetPeerToyAction(event.peerId,{action:'drink',sku:event.drinkId,target:'local'});
      }else outgoingUntil=0;
      toast(event.accepted?'好友已分享饮品。':'赠饮邀请已婉拒。');
    }
  }
  function nearbyGiftPeer(id){
    const player=world.getState();
    return [...roomPeers.values()].filter(peer=>peer.state&&(!id||id===peer.peerId)&&client.supportsSocial(peer.peerId))
      .map(peer=>({id:peer.peerId,distance:Math.hypot(peer.state.x-player.x,peer.state.y-player.y,peer.state.z-player.z)}))
      .filter(peer=>peer.distance<=4).sort((a,b)=>a.distance-b.distance)[0]?.id;
  }
  function giftTarget(){
    if(status==='joined'&&outgoingUntil<=performance.now())return nearbyGiftPeer();
  }
  function prepareGift(targetId,drinkId){
    if(status!=='joined'||outgoingUntil>performance.now()||!nearbyGiftPeer(targetId))return null;
    const roomGeneration=generation;
    return ()=>{
      if(roomGeneration===generation&&client.act('drink_invite',{targetId,drinkId})){
        outgoingUntil=performance.now()+inviteDuration;
        toast('赠饮邀请已发出。');
      }else toast('赠饮已记入账本，但房间邀请未送达。',{safety:true});
    };
  }
  function presentStreetEvent(event){
    if(status!=='joined'||!client.supportsSocial())return;
    if(event.type==='presentation'){
      const seat=event.state.seatId;
      if(seat===announcedSeat)return;
      if(announcedSeat)client.releaseSeat(announcedSeat);
      announcedSeat=seat&&client.act('sit',{seatId:seat})?seat:null;
    }else if(event.type==='action'&&['confetti','bubble','horn'].includes(event.action)){
      client.act('toy',{productId:event.sku});
    }
  }
  const poseLabels={'wave':'挥手','peace':'比耶','hold-bowl':'端碗','raise-fish':'举鱼'};
  function render(){
    const joined=status==='joined';
    form.hidden=joined;
    $('friends-actions').hidden=!joined;
    for(const field of form.elements)field.disabled=loading||status==='connecting';
    const messages={
      idle:'',connecting:t('正在加入房间…'),joined:t('已加入房间'),
      invalid:t('请检查昵称、邀请码和联机服地址。'),failed:t('无法连接联机服，请检查地址后重试。'),
      full:t('房间已满。'),disconnected:t('联机已断开。'),
    };
    $('friends-status').textContent=copyNotice?t(copyNotice):messages[status];
    $('friends-button').classList.toggle('friends-connected',joined);
  }
  function locale(){
    for(const option of bubble.options)option.textContent=presets.find(p=>p.id===option.value)[getLocale()==='en'?'en':'zh'];
    for(const option of pose.options)option.textContent=t(poseLabels[option.value]);
    render();renderInvitations();renderRideInvites();updateCarpoolControls();
  }
  $('friends-button').onclick=e=>showPanel('friends-panel',e.currentTarget);
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!activityAllowed('switch_network'))return;
    if(loading||status==='connecting'||status==='joined')return;
    const request={server:server.value,roomCode:room.value.trim(),name:name.value.trim()};
    if(request.server.trim()!==localRoomUrl){
      let host='';
      try{
        request.server=cityServerUrl(request.server);
        host=new URL(request.server).host;
      }catch{toast(t('请输入有效的 WSS 地址。'),{safety:true});return;}
      const accepted=await requestConfirm({
        title:t('确认连接外部服务器'),
        message:t('即将连接到外部联机服务器，请确认服务器地址可信后再继续。'),
        host,
        confirmLabel:t('确认连接'),
        cancelLabel:t('取消'),
        trigger:event?.submitter??document.activeElement,
      });
      if(!accepted||loading||status==='connecting'||status==='joined')return;
    }
    onlinePanels?.disconnect();
    const attempt=++generation;
    copyNotice='';invite.hidden=true;loading=true;status='connecting';render();
    try{
      if(!client){
        const [{createMultiplayerClient,POSE_DURATION_MS,HELD_ITEMS},{createMultiplayerPeers,applyFriendPose,carpoolSeatPose},protocol]=await Promise.all([
          import('./multiplayer-client.mjs'),import('./multiplayer-peers.mjs'),import('./room-protocol.mjs'),
        ]);
        if(attempt!==generation)return;
        presets=protocol.BUBBLE_PRESETS;
        coopProtocol={...protocol,seatPose:carpoolSeatPose};
        inviteDuration=protocol.GIFT_INVITE_MS;
        for(const preset of presets)bubble.add(new Option('',preset.id));
        for(const id of protocol.POSE_IDS)pose.add(new Option('',id));
        let localPose, posedPerson, restoreHeld;
        const resetPose=()=>{
          if(posedPerson){posedPerson.setStreetProp(restoreHeld);posedPerson.pose();}
          localPose=posedPerson=undefined;
        };
        const friends=world.attachFriends(({scene,surfaces})=>{
          const peers=createMultiplayerPeers({scene,surfaces,getLocale,onRideHorn:({sku})=>audio?.ringBikeBell(sku??null)});
          carpoolPose=peers.getPose;
          client=createMultiplayerClient({
            WebSocketType:openRoomSocket,
            onPeer(member,event,at,action){
              if(event==='state'||event==='seat'){
                const isNew=!roomPeers.has(member.peerId);
                roomPeers.set(member.peerId,member);
                if(isNew)renderRideInvites();
              }
              peers.receive(member,event,at,action);
            },
            onDrop(id){dropPeer(id);peers.remove(id);},
            onClear(){
              receiptSocket=null;
              world.cancelFishing?.();
              for(const id of roomPeers.keys())world.removeStreetPeerPresentation(id);
              roomPeers.clear();incomingDrinks.clear();renderInvitations();renderRideInvites();
              scooterSession?.setRoom(null);
              finishCarpool();
              renderCarpool({candidates:[],seat:null,showHud:false});
              if(visible('shop-panel'))economyUi.render();
              announcedSeat=null;outgoingUntil=0;peers.clear();resetPose();
            },
            onSocial:social,
            onCoop:coopEvent,
            onParty:event=>{
              if(event?.type==='party_error'){
                toast(localizedText({zh:`派对活动提示：${event.code}`,en:`Party notice: ${event.code}`}));
                return;
              }
              if(event?.type==='party_state'&&event.status==='active'){
                toast(localizedText({zh:'派对活动已开始，随时参与！',en:'Party event is now active!'}));
              } else if(event?.type==='party_state'&&event.status==='settled'){
                toast(localizedText({zh:'派对活动已结算。',en:'Party event settled.'}));
              }
            },
            onChallenge:event=>{
              scooterSession?.receiveChallenge(event);
              if(event.status==='invited'&&event.participantIds[1]===event.selfId)toast(localizedText({zh:'收到比拼邀请，打开好友面板回应。',en:'Open Friends to answer your ride challenge invitation.'}));
              if(event.status==='unavailable')toast(localizedText({zh:'这场比拼暂不可用。',en:'This race is unavailable.'}));
            },
            onStatus:next=>{
              const prev=status;
              status=next;render();
              if(next==='disconnected'&&prev==='joined'){
                toast(t('联机已断开。'),{safety:true});
              }else if(next==='failed'){
                toast(t('无法连接联机服，请检查地址后重试。'),{safety:true});
              }
              if(next==='joined'){
                scooterSession?.setRoom(client);
                renderRideInvites();
                const seatId=world.getStreetPlayState().seat?.seatId??null;
                presentStreetEvent({type:'presentation',state:{seatId}});
                for(const sku of Object.values(world.getStreetToyState().equipment)){
                  if(PRODUCTS[sku]?.kind==='wearable')client.act('wear',{productId:sku});
                }
              }
            },
          });
          return {
            frame(at,{renderOriginX,renderOriginZ,x,z},readState,person,held){
              if(client.status!=='joined')return;
              let localDriver;
              client.update(()=>{
                localDriver=readState();
                return {...localDriver,heldItem:HELD_ITEMS.includes(localDriver.heldItem)?localDriver.heldItem:null};
              },at);
              peers.render(at,renderOriginX,renderOriginZ,x,z,{
                selfId:client.selfId,getSeat:client.getCarpool,
                localDriver:client.hasLocalPassengers()?(localDriver??readState()):null,
              });
              for(const peer of roomPeers.values()){
                world.setStreetPeerPresentation(peer.peerId,{seatId:peer.seatId??null});
              }
              if(localPose?.expires>at&&person){
                const {id}=localPose;
                restoreHeld=held;posedPerson=person;
                person.setStreetProp(id==='hold-bowl'?'noodle-bowl':id==='raise-fish'?'fish-trophy':held);
                applyFriendPose(person,id,at/1000);
              }else if(posedPerson){
                restoreHeld=held;
                resetPose();
              }
            },
            actors:peers.actors,inspect:peers.inspect,dispose:client.leave,
            pose(id){localPose={id,expires:performance.now()+POSE_DURATION_MS};},
          };
        });
        $('friends-strike-pose').onclick=()=>{
          if(client.act('pose',{poseId:pose.value})){friends.pose(pose.value);closePanels();}
        };
        locale();
      }
      connectionRoom=request.roomCode.toUpperCase();
      client.join({...request,avatar:encodePlayerAppearance(playerAppearance)});
    }catch{
      if(attempt===generation)status='failed';
    }finally{
      if(attempt===generation){loading=false;render();}
    }
  };
  $('friends-send').onclick=()=>{if(client?.act('bubble',{presetId:bubble.value}))closePanels();};
  function leave(){
    generation++;loading=false;copyNotice='';invite.hidden=true;
    if(client)client.leave();else{status='idle';render();}
  }
  $('friends-leave').onclick=()=>{leave();$('friends-room').focus();};
  $('friends-copy').onclick=async()=>{
    const link=new URL(location.pathname,location.origin);
    link.searchParams.set('room',room.value.trim().toUpperCase());
    if(server.value.trim()!==localRoomUrl)link.searchParams.set('roomServer',server.value.trim());
    try{await navigator.clipboard.writeText(link.href);copyNotice='已复制邀请链接。';}
    catch{
      if(status!=='joined')return;
      invite.hidden=false;invite.value=link.href;invite.focus();invite.select();
      let copied=false;
      try{copied=document.execCommand('copy');}catch{}
      if(copied){invite.hidden=true;$('friends-copy').focus();}
      copyNotice=copied?'已复制邀请链接。':'邀请链接已选中，请复制。';
    }
    if(status==='joined')render();
  };
  return {locale,leave,giftTarget,prepareGift,presentStreetEvent,renderRideInvites,wear:sku=>client?.act('wear',{productId:sku}),
    joined:()=>status==='joined',noodleView,noodleAction,stepCarpool,updateCarpoolControls,alight,
    isPassenger:()=>Boolean(carpoolSeat)};
}

function syncLocale() {
  syncStaticLocale?.();
  const nextLocale=currentHudLocale();
  if(hudMotion&&hudMotionLocale!==nextLocale){
    hudMotion.dispose?.();
    hudMotion=null;
  }
  hudMotionLocale=nextLocale;
  syncHudAccessibility();
  if($('smartphone-shell')?.open&&phoneOS?.getState().activeAppId==='taxi')taxiPhoneRefresh?.();
  driverPhoneRefresh?.();
  characterCreator?.locale();
  friendsPanel?.locale();
  onlinePanels?.locale();
  homeMenu?.locale();
  economyUi?.render();
  for(const id of ['language-setting','welcome-language'])$(id).value=getLocale();
  if(!world||!audio||!hud)return;
  syncPhotographyOptions();
  syncPhoneCameraControl();
  for(const option of $('district-filter').options)if(option.value)option.textContent=t(playerDistrict(option.value));
  walkRadioLang=getLocale()==='en'?'en':'zh';
  renderScenicRoutesSection();renderWalkRadioSection();
  syncAudioSettings();syncClockControls();syncRouteLocale();syncGuidePlayer();
  const state=world.getState();
  hud.resetLocale();hud.update(state);syncPhoneStatus();syncBikeControls(state.mobility);
  syncStreetPlay();
  passportSignature='';updatePassport();refreshCompletionCard();
  if(visible('map-panel')){if(selectedMetro)selectMetroExit(selectedMetro);else if(selectedPoi)selectPoi(selectedPoi);else renderPoiList();drawMap();}
  $('data-status').textContent=mapCount(productionPlaces(pois));
}
function chooseLocale(value) {
  if(value===getLocale())return;
  const switchingToEn=value==='en';
  const localeReady=setLocaleAsync(value,()=>{
    if(switchingToEn&&syncStaticLocale)syncLocale();
  }).catch(()=>{});
  if(startup)prioritizeCatalogs(session.panel);
  audio?.stopGuide();audio?.stopRadio();
  clearToast();
  syncLocale();
  try {
    localStorage.setItem(LOCALE_KEY,getLocale());
    if(session.started)saveProgress();
  } catch {
    toast(t('保存语言设置失败，请检查浏览器存储空间。'),{safety:true});
  }
  return localeReady;
}



let mapBase, mapBaseSignature='';




const FIRST_VISIT_AUDIO_PREFERENCES=Object.freeze({enabled:true,volume:.35,musicVolume:.4});
function readAudioPreferences(){
  try{
    const raw=localStorage.getItem('block-changsha-audio-v1');
    if(raw===null)return {...FIRST_VISIT_AUDIO_PREFERENCES};
    return JSON.parse(raw);
  }catch{return null;}
}
function saveAudioPreferences(){if(!audio)return;try{localStorage.setItem('block-changsha-audio-v1',JSON.stringify(audio.preferences()));}catch{toast(t('声音设置暂未保存，请检查浏览器存储空间。'),{safety:true});}}
function readGuideAudioPreferences(){try{return JSON.parse(localStorage.getItem('block-changsha-guide-audio-v1')||'null');}catch{return null;}}
function saveGuideAudioPreferences(){if(!audio)return;try{localStorage.setItem('block-changsha-guide-audio-v1',JSON.stringify(audio.guidePreferences()));}catch{toast(t('导览设置暂未保存，请检查浏览器存储空间。'),{safety:true});}}
function syncAudioSettings(){
  if(!audio)return;
  syncAudioControlElements(document,audio);
  const guide=audio.guidePreferences();
  const text=(id,value)=>{if($(id).textContent!==value)$(id).textContent=value;};
  const toggle=(id,label,enabled)=>{
    text(id,label+(enabled?t('开启'):t('关闭')));
    if($(id).getAttribute?.('aria-checked')!==String(enabled))$(id).setAttribute('aria-checked',String(enabled));
  };
  toggle('guide-sound-button',t('语音导览：'),guide.enabled);
  toggle('guide-autoplay-button',t('自动播报：'),guide.autoPlay);
  const volume=String(Math.round(guide.volume*100));
  if($('guide-volume').value!==volume)$('guide-volume').value=volume;
  text('guide-volume-value',volume+'%');
}
function audioInForeground(){return session.started&&!document.hidden&&document.hasFocus();}
function syncAudioActivity(){
  const active=audioInForeground();
  if(!active)visitSince.clear();
  audio?.setActive(active).then(syncAudioSettings).catch(e=>toast(t('环境声暂未启动：')+e.message));
}
function bindPhotoControls(){
  let filter=$('photo-filter');
  if(phoneOS){
    const label=filter.parentElement;
    const phoneFilter=document.createElement('select');
    phoneFilter.id='phone-camera-filter';
    filter.hidden=true;
    label.append(phoneFilter);
    label.after(filter);
    filter=phoneFilter;
  }
  syncPhotographyOptions();
  syncPhoneCameraControl();
  filter.onchange=phoneOS?()=>setPhoneCameraFilter(filter.value):()=>{syncPhotoFilter();saveProgress();};
  for(const key of albumDimensions)$('album-filter-'+key).onchange=renderAlbum;
  const reset=$('album-reset-filters');
  reset.onclick=()=>{
    for(const key of albumDimensions)$('album-filter-'+key).value='all';
    renderAlbum();
  };
  const postcardOptions=postcardScopes.flatMap(scope=>['filter','frame'].map(key=>$(scope+'-postcard-'+key)));
  for(const control of [filter,reset,...albumDimensions.map(key=>$('album-filter-'+key)),...postcardOptions]){
    control.onfocus=()=>{input.clear();world.stopMovement();};
    const stopHotkey=e=>{if(e.code!=='Escape'&&e.code!=='Tab')e.stopPropagation();};
    control.onkeydown=control.onkeyup=stopHotkey;
  }
  for(const scope of postcardScopes){
    $('export-'+scope+'-postcard').onclick=()=>exportCustomPostcard(scope);
    $(scope+'-postcard-preview').onclick=()=>exportCustomPostcard(scope,{previewOnly:true});
    for(const key of ['filter','frame'])$(scope+'-postcard-'+key).onchange=()=>clearStyledPostcard(scope);
  }
  $('album-select-all').onclick=()=>{
    for(const id of albumCards.keys())selectedPhotos.add(id);
    syncAlbumSelection();
  };
  $('album-clear-selection').onclick=()=>{selectedPhotos.clear();syncAlbumSelection();};
  $('album-export-batch').onclick=exportAlbumBatch;
}
function suspendPhotoPage(){
  photoPageHidden=true;panelRevision++;
  cancelCapture();clearAlbum(true);clearPreview(true);syncPhotoFilter();
}
function resumePhotoPage(){
  photoPageHidden=false;
  if(session.panel==='album-panel')void loadAlbum();
  if(session.panel==='album-viewer'&&albumViewerPhoto)renderAlbumPhoto(albumViewerPhoto);
  if(session.panel==='photo-preview'&&previewBlob&&!previewUrl)showPreviewImage();
  syncPhotoFilter();
}
function bind(){
  $('dismiss-completion').onclick=dismissCompletion;
  $('save-route-postcard').onclick=saveRoutePostcard;
  for(const id of ['language-setting','welcome-language']){
    const control=$(id);
    control.onchange=()=>chooseLocale(control.value);
    control.onkeydown=control.onkeyup=event=>{
      if(event.code!=='Escape'&&event.code!=='Tab')event.stopPropagation();
    };
  }
  bindPhotoControls();
  friendsPanel=bindFriendsPanel();
  for(const [button,panel] of [['wallet-button','shop-panel'],['shop-button','shop-panel'],['inventory-button','inventory-panel']]){
    $(button).onclick=e=>showPanel(panel,e.currentTarget);
  }
  for(const id of ['map-button','minimap-button'])$(id).onclick=e=>openMap(null,e.currentTarget);
  $('camera-button').onclick=()=>enterPhoto();
  $('album-button').onclick=e=>openAlbum(e.currentTarget);
  $('settings-button').onclick=e=>showPanel('settings-panel',e.currentTarget);
  for(const name of ['journey','guide','tasks','help']){
    const id=name+'-panel';
    $(name+'-button').onclick=e=>visible(id)?closePanels():showPanel(id,e.currentTarget);
  }
  $('postcard-lightbox-close').onclick=closePostcardLightbox;$('postcard-lightbox').onclick=e=>{if(e.target===$('postcard-lightbox'))closePostcardLightbox();};
  for(const id of ['weather-setting','photo-weather']){
    const select=$(id);
    select.onchange=e=>{
      if(typeof setWeather==='function')setWeather(e.target.value,{preview:id==='photo-weather'});
    };
    select.onfocus=()=>{input.clear();world?.stopMovement();};
    select.onkeydown=e=>{if(e.code!=='Escape'&&e.code!=='Tab')e.stopPropagation();};
  }
  bindTimeEasterEgg();
  for(const id of ['photo-time','photo-hour']){
    $(id).onfocus=()=>{input.clear();world.stopMovement();};
    $(id).onkeydown=e=>{if(e.code!=='Escape'&&e.code!=='Tab')e.stopPropagation();};
  }
  $('photo-hour').oninput=e=>{
    $('photo-time').value='custom';
    setPhotoHour(Number(e.target.value)/60);
  };
  $('photo-time').onchange=e=>{
    if(Object.hasOwn(PRESET_HOURS,e.target.value))setPhotoHour(PRESET_HOURS[e.target.value]);
  };
  syncClockControls();
  $('view-button').onclick=()=>{
    if(typeof changeViewMode==='function')changeViewMode(viewMode==='third'?'first':'third');
  };
  $('view-setting').onchange=e=>{
    if(typeof changeViewMode==='function')changeViewMode(e.target.value);
  };
  const qualitySetting=$('quality-setting');
  if(qualitySetting){
    let savedQuality;
    try{savedQuality=localStorage.getItem('block-changsha-quality');}catch{}
    if(['low','medium','high','ultra'].includes(savedQuality))world.setQuality(savedQuality);
    qualitySetting.value=world.getBetaRenderState?.().activeQuality??'high';
    qualitySetting.onchange=()=>{
      world.setQuality(qualitySetting.value);
      try{localStorage.setItem('block-changsha-quality',qualitySetting.value);}catch{}
    };
  }
  $('save-progress').onclick=()=>saveProgress(true);
  $('npc-dialog').onkeydown=advanceNpcDialogKey;
  $('npc-dialog').onclick=refocusNpcDialogText;
  $('npc-done').onclick=()=>closePanels();$('npc-voice').onclick=()=>{if(npcConversation?.activeVoicePath)void playNpcVoice(npcConversation.activeVoicePath);};$('npc-more').onclick=moreNpc;$('npc-ask').onclick=askNpc;$('npc-photo').onclick=()=>enterPhoto({companionId:npcConversation.npcId,view:'selfie'});$('photo-view').onchange=e=>world.setPhotoView(e.target.value);$('photo-pose').onchange=e=>world.setPhotoMode(true,{pose:e.target.value});$('photo-zoom').oninput=e=>world.setCameraFov(e.target.value);$('exit-photo').onclick=exitPhoto;$('photo-grid').onclick=()=>{$('grid-lines').hidden=!$('grid-lines').hidden;$('photo-grid').setAttribute('aria-pressed',String(!$('grid-lines').hidden));};$('photo-ratio').onchange=syncPhotoFrame;$('photo-npcs').onchange=()=>world.setPhotoMode(true,{hideNpcs:!$('photo-npcs').checked});$('shutter').onclick=takePhoto;$('save-photo').onclick=savePhoto;$('download-photo').onclick=()=>previewBlob&&download(previewBlob,`方块长沙-${t(previewMeta.place)}-${previewMeta.id.slice(0,8)}.png`);
  $('auto-walk').onclick=()=>{
    if(pendingRoute){const {poi,walk}=pendingRoute;void planRoute(poi,{track:!poi.itineraryStopKey,walk:Boolean(walk),streetAnchor:Boolean(poi.streetAnchor),forceWalk:Boolean(poi.sharedDockTrack)});return;}
    const travel=world?.getTravelState?.();
    if(route?.requestPoi&&(travel?.phase==='blocked'||travel?.blocked)){
      const poi=route.requestPoi;
      void planRoute(poi,{track:!poi.itineraryStopKey,walk:true,streetAnchor:Boolean(poi.streetAnchor),forceWalk:true});
      return;
    }
    if(!auto)startRouteWalk();
    else{clearDeliveryAutoAdvance();world.setAutoWalk(false);auto=false;syncRouteLocale();}
  };$('cancel-route').onclick=()=>cancelRoute();
  [...districts,UNKNOWN_DISTRICT].forEach(name=>$('district-filter').add(new Option(t(playerDistrict(name)),name)));
  const clearUnfilteredSelectedPoi=()=>{
    if(selectedPoi&&!filteredPois().some(p=>p.id===selectedPoi.id)){
      quickTravelRequest?.abort();quickTravelRequest=null;if(typeof stopQuickTravelTimer==='function')stopQuickTravelTimer();
      if(planningPoi)cancelMapPlan();
      selectedPoi=null;$('poi-detail').hidden=true;
    }
  };
  const nearestToggle=$('poi-nearest-toggle');
  if(nearestToggle){
    nearestToggle.onclick=()=>{
      mapNearestOnly=!mapNearestOnly;
      mapNearestIds=mapNearestOnly?computeNearestPoiIds():null;
      nearestToggle.setAttribute('aria-pressed',String(mapNearestOnly));
      nearestToggle.classList.toggle('active',mapNearestOnly);
      nearestToggle.textContent=mapNearestOnly?t('显示全部'):t('离我最近');
      clearUnfilteredSelectedPoi();
      renderPoiList();drawMap();
    };
  }
  $('district-filter').onchange=$('poi-search').oninput=()=>{
    clearMapClusterPicker();
    clearUnfilteredSelectedPoi();
    renderPoiList();drawMap();
  };
  const catFilterHost=$('map-category-filters');
  if(catFilterHost){
    catFilterHost.onclick=e=>{
      const btn=e.target?.closest?.('[data-map-cat]');
      if(!btn)return;
      mapCategoryFilter=btn.dataset.mapCat||'all';
      for(const chip of catFilterHost.querySelectorAll('[data-map-cat]')){
        const active=chip===btn;
        chip.classList.toggle('active',active);
        chip.setAttribute('aria-pressed',String(active));
      }
      clearMapClusterPicker();
      clearUnfilteredSelectedPoi();
      renderPoiList();drawMap();
    };
  }
  const sheetToggle=$('map-sheet-toggle');
  if(sheetToggle){
    sheetToggle.onclick=()=>{
      const sidebar=$('map-sidebar');
      if(!sidebar)return;
      const collapsed=sidebar.dataset.sheetCollapsed!=='true';
      sidebar.dataset.sheetCollapsed=String(collapsed);
      sheetToggle.setAttribute('aria-expanded',String(!collapsed));
      const label=$('map-sheet-toggle-label');
      if(label)label.textContent=collapsed?t('展开附近地点'):t('收起附近地点');
      mapController?.resize?.();
      drawMap();
    };
  }
  const locateBtn=$('map-locate-me');
  if(locateBtn)locateBtn.onclick=()=>{mapController?.locatePlayer?.();};
  const helpRecoverBtn=$('help-recover-button');
  if(helpRecoverBtn)helpRecoverBtn.onclick=()=>{
    triggerNearbyRecovery({closeOrigin:closePanels,statusEl:$('help-recover-status')});
  };
  const routeRecoverBtn=$('route-recover');
  if(routeRecoverBtn)routeRecoverBtn.onclick=()=>{
    triggerNearbyRecovery();
  };
  $('map-zoom-in').onclick=()=>{mapView.scale=Math.min(MAP_MAX_SCALE,mapView.scale*1.5);drawMap();};$('map-zoom-out').onclick=()=>{mapView.scale=Math.max(MAP_MIN_SCALE,mapView.scale/1.5);drawMap();};$('map-reset').onclick=resetMap;
  const canvas=$('city-map');let moved=false;canvas.onpointerdown=e=>{mapView.drag=true;mapView.lastX=e.clientX;mapView.lastY=e.clientY;moved=false;canvas.setPointerCapture(e.pointerId);};canvas.onpointermove=e=>{if(!mapView.drag)return;const dx=e.clientX-mapView.lastX,dy=e.clientY-mapView.lastY;if(Math.abs(dx)+Math.abs(dy)>2)moved=true;mapView.cx-=dx/mapView.scale;mapView.cz-=dy/mapView.scale;mapView.lastX=e.clientX;mapView.lastY=e.clientY;drawMap();};canvas.onpointerup=e=>{
   mapView.drag=false;
   if(moved)return;
   const rect=canvas.getBoundingClientRect();
   const x=e.clientX-rect.left,y=e.clientY-rect.top;
   const marker=mapController?.pickMarker?mapController.pickMarker(mapMarkers,x,y):pickMapMarker(mapMarkers,x,y);
   if(!marker)return;
   if(marker.exit||marker.underground)selectMetroExit(marker);
   else if(marker.place)selectPoiFromUser(marker.place,rect);
   else if(marker.stop)selectMapStop(marker);
   else if(marker.places.length===1)selectPoiFromUser(marker.places[0],rect);
   else{
    const sameSpot=Boolean(mapController?.isSameLocationCluster?.(marker.places));
    const xs=marker.places.map(p=>p.world.x),zs=marker.places.map(p=>p.world.z);
    const minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
    if(sameSpot||mapView.scale>=MAP_PLACE_CLUSTER_SCALE||Math.hypot(maxX-minX,maxZ-minZ)<18){
     renderMapClusterPicker(marker.places);
     return;
    }
    mapView.cx=(minX+maxX)/2;mapView.cz=(minZ+maxZ)/2;
    const fit=Math.min((rect.width-36)/(maxX-minX||1),(rect.height-36)/(maxZ-minZ||1));
    mapView.scale=Math.min(MAP_MAX_SCALE,Math.max(mapView.scale*2,Math.min(MAP_PLACE_CLUSTER_SCALE,fit)));
    drawMap();
   }
  };canvas.onwheel=e=>{e.preventDefault();mapView.scale*=e.deltaY>0?.85:1.15;mapView.scale=Math.max(MAP_MIN_SCALE,Math.min(MAP_MAX_SCALE,mapView.scale));drawMap();};
  canvas.onkeydown=e=>{
   const panStep=80/(mapView.scale||0.02);
   if(e.key==='ArrowUp'){e.preventDefault();mapView.cz-=panStep;drawMap();}
   else if(e.key==='ArrowDown'){e.preventDefault();mapView.cz+=panStep;drawMap();}
   else if(e.key==='ArrowLeft'){e.preventDefault();mapView.cx-=panStep;drawMap();}
   else if(e.key==='ArrowRight'){e.preventDefault();mapView.cx+=panStep;drawMap();}
   else if(e.key==='+'||e.key==='='){e.preventDefault();mapView.scale=Math.min(MAP_MAX_SCALE,mapView.scale*1.5);drawMap();}
   else if(e.key==='-'||e.key==='_'){e.preventDefault();mapView.scale=Math.max(MAP_MIN_SCALE,mapView.scale/1.5);drawMap();}
   else if(e.key==='0'){e.preventDefault();resetMap();}
   else if(e.key==='l'||e.key==='L'){e.preventDefault();mapController?.locatePlayer?.();}
  };
  canvas.onpointercancel=canvas.onlostpointercapture=()=>{mapView.drag=false;};
  $('journey-panel').onclick=passportAction;
  $('album-photo-back').onclick=()=>parentModal?.id==='album-panel'?dismissPanel():openAlbum();
  mapObserver=new ResizeObserver(drawMap);mapObserver.observe(canvas);
  input=bindGameInput({canvas:$('world'),movePad:$('touch-move'),getContext:()=>{
    const context=session.snapshot();
    return {...context,movement:context.movement&&!scooterSession?.mountPending&&!sharedTransition&&!garageTransition&&!overlays?.isWorldInputBlocked(),
      mobility:(world.getTravelState?.()??world.getState()).mobility};
  },getModal:activeModal,onAction:handleAction,
    onInputBlocked:()=>{scooterSession?.resetMotion();world.stopMovement();},
    onTouchStop:()=>world.stopMovement({preserveDismount:true}),
    onManualMove:meta=>{clearRest();if(meta?.isSprintOnly||meta?.directionTakeover===false)return;clearDeliveryAutoAdvance();if(auto){auto=false;world.setAutoWalk(false);$('auto-walk').textContent=t('沿路线前行');}},
    onLockError:()=>toast(t('可以按住鼠标左键或右键拖动视角。'))});
  $('bike-button').onclick=()=>handleAction('bike');
  $('bell-button').onclick=()=>handleAction('bell');
  overlays.registerInputReset(reason=>{
    cancelStreetTouch();
    input.clear();
    if(reason!=='activity-change'||activities?.getSnapshot().mode!=='fishing')finishFishingPress({cancel:true});
    scooterSession?.resetMotion();
    world.stopMovement({preserveDismount:true});
    if(document.pointerLockElement)document.exitPointerLock();
  });
  const unsubscribeSession=session.subscribe(state=>{input.clear();scooterSession?.resetMotion();document.body.dataset.playMode=state.mode;document.body.dataset.panel=state.panel||'';
    syncModalOverlay();
    for(const button of $('toolbar').querySelectorAll('button')){if(button.id==='bike-button'||button.id==='bell-button')continue;button.setAttribute('aria-pressed',String(state.panel===(button.getAttribute('aria-controls')??button.id.replace('-button','-panel'))));}});
  const appListeners=new AbortController();
  const listen=(target,type,fn,options)=>target.addEventListener(type,fn,{...options,signal:appListeners.signal});
  bindMinimapTap($('minimap-button'),button=>openMap(null,button),listen);
  listen(document,'click',event=>{
    const target=event.target?.closest?.('button, summary, [role="button"]');
    if(target&&!target.disabled&&audioEventBridge?.ingestUi){try{audioEventBridge.ingestUi('chip');}catch{}}
  });
  const EMOTE_TAP_MAX_MS=220;
  let emotePressAt=0,emoteToggleLatched=false,emotePointerMovedToSector=false;
  const resetEmoteKeyState=()=>{emotePressAt=0;emoteToggleLatched=false;emotePointerMovedToSector=false;};
  listen(window,'keydown',event=>{
    const inEditable=Boolean(event.target?.isContentEditable||event.target?.closest?.('input, select, textarea, [contenteditable]'));
    if(emoteWheel?.isOpen()){
      const code=event.code||event.key||'';
      if(code==='Escape'){event.preventDefault();event.stopImmediatePropagation();resetEmoteKeyState();emoteWheel.close({cancelled:true});return;}
      if(code==='KeyT'){
        if(!event.repeat&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!inEditable&&emoteToggleLatched){
          event.preventDefault();event.stopImmediatePropagation();
          resetEmoteKeyState();
          emoteWheel.close({cancelled:true});
        }
        return;
      }
      if(!inEditable&&emoteWheel.handleKeyDown(event)){
        event.stopImmediatePropagation();
        if(!emoteWheel.isOpen())resetEmoteKeyState();
        return;
      }
      return;
    }
    if(event.code!=='KeyT'||event.repeat||event.ctrlKey||event.metaKey||event.altKey)return;
    if(inEditable)return;
    if(appSuspended||document.hidden||!explorationVisible()||$('smartphone-shell')?.open||session.panel||overlays?.isWorldInputBlocked?.())return;
    if(!emoteWheel)mountV7Overlays();
    if(!emoteWheel)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const x=Number.isFinite(emotePointer?.x)?emotePointer.x:(window.innerWidth||1280)/2;
    const y=Number.isFinite(emotePointer?.y)?emotePointer.y:(window.innerHeight||720)/2;
    emotePressAt=performance.now();
    emoteToggleLatched=false;
    emotePointerMovedToSector=false;
    emoteWheel.open(x,y);
    if(audioEventBridge?.ingestUi){try{audioEventBridge.ingestUi('chip');}catch{}}
  },{capture:true});
  listen(window,'keyup',event=>{
    if(event.code!=='KeyT'||!emoteWheel?.isOpen())return;
    event.preventDefault();
    if(emoteToggleLatched)return;
    const heldMs=emotePressAt>0?performance.now()-emotePressAt:EMOTE_TAP_MAX_MS;
    const activeIdx=Number(emoteWheel.el?.dataset?.activeIndex??-1);
    if(heldMs<EMOTE_TAP_MAX_MS&&!emotePointerMovedToSector&&!(activeIdx>=0)){
      emoteToggleLatched=true;
      return;
    }
    resetEmoteKeyState();
    emoteWheel.confirm();
  },{capture:true});
  listen(window,'pointermove',event=>{
    emotePointer={x:event.clientX,y:event.clientY};
    if(emoteWheel?.isOpen()){
      const idx=emoteWheel.pointerMove(event.clientX,event.clientY);
      if(!emoteToggleLatched&&idx>=0)emotePointerMovedToSector=true;
    }
  });
  bindSmartphone(listen);
  const detachDiagnostics=diagnostics?.attachWindowListeners(window);
  listen(window,'online',onlinePanels.scheduleSync);
  listen(window,'offline',onlinePanels.disconnect);
  listen(window,'pagehide',onlinePanels.disconnect);
  listen(document,'visibilitychange',()=>{if(!document.hidden)onlinePanels.scheduleSync();});
  bindBetaDiagnostics(listen);
  bindSafeTouchLayout(listen);
  for(const id of Object.keys(economyPanels)){
    let previousAction;
    listen($(id),'click',event=>{
      const action=event.target?.closest?.('[data-economy-action]')?.dataset;
      const repeated=action&&previousAction&&action.economyAction===previousAction.economyAction
        &&action.sku===previousAction.sku&&action.catchId===previousAction.catchId;
      previousAction=action;
      if(event.detail>1&&repeated)event.stopImmediatePropagation();
    },{capture:true});
  }
  bindStreetActionInput(listen);
  const recovery=$('graphics-recovery');
  let contextLostCount=0;
  listen($('world'),'webglcontextlost',event=>{
    event.preventDefault();
    contextLostCount++;
    graphicsPaused=true;
    release();
    cancelAnimationFrame(tickFrame);tickFrame=0;
    saveProgress();
    recovery.hidden=false;
    recovery.textContent=t('图形上下文丢失，正在恢复。点击刷新页面');
  });
  listen($('world'),'webglcontextrestored',()=>{
    if(!graphicsPaused)return;
    if(contextLostCount<=2){
      try{
        world.setQuality?.('low');
        if(qualitySetting)qualitySetting.value='low';
        try{localStorage.setItem('block-changsha-quality','low');}catch{}
      }catch{}
      graphicsPaused=false;
      recovery.hidden=true;
      scheduleTick();
      if(world&&explorationVisible()&&!appSuspended){lastStreetHud=performance.now();syncStreetPlay();}
      toast(localizedText({zh:'画面已自动恢复（已切至流畅档）',en:'Graphics recovered automatically (switched to Low).'}));
      return;
    }
    recovery.textContent=localizedText({zh:'画面已恢复，刷新页面即可继续。',en:'Graphics recovered. Reload the page to continue.'});
  });
  listen(recovery,'click',()=>{saveProgress();location.reload();});
  for(const [id,action] of [['touch-interact','interact'],['touch-bike','bike'],['touch-photo','camera']]){
    listen($(id),'click',()=>handleAction(action));
  }
  const breakWalk=()=>{trail.breakSegment();lastWalkPosition=null;};
  listen(window,'blur',()=>{
    breakWalk();
    // Focus can leave the window while the visible camera is encoding a PNG.
    release({keepExposure:!document.hidden&&encodingRequest===captureRequest});
    saveProgress();syncAudioActivity();
  });
  listen(window,'focus',()=>{
    syncAudioActivity();
    if(world&&explorationVisible()&&!graphicsPaused&&!appSuspended){lastStreetHud=performance.now();syncStreetPlay();}
  });
  listen(window,'online',()=>{world.retryStreaming();audio?.retryMusic();});
  const unlockAmbience=()=>{if(!appSuspended&&audioInForeground()&&audio?.needsUnlock())void audio.unlock().then(syncAudioSettings);};
  listen(window,'pointerup',unlockAmbience);
  listen(window,'keydown',unlockAmbience);
  listen(document,'visibilitychange',()=>{
    if(document.hidden){invalidateEntryModuleWarmup('hidden');breakWalk();stopMapDrawing();release();saveProgress();}
    else{
      drawMap();
      if(typeof sharedRideMeterRefresh==='function')sharedRideMeterRefresh();
      if(world&&explorationVisible()&&!graphicsPaused&&!appSuspended){lastStreetHud=performance.now();syncStreetPlay();}
    }
    syncAudioActivity();
  });
  listen(window,'beforeunload',()=>{disposeHudMotionAndA11y();});
  listen(window,'pagehide',e=>{
    invalidateEntryModuleWarmup('pagehide');
    friendsPanel?.leave();
    if(!e.persisted&&taxiPassenger){
      void taxiSession.cancel();
      const receipt=taxiSession.snapshot().settlement;
      if(receipt)saveTaxiReceipt(receipt);
      world.setTaxiLanding(taxiSession.snapshot());
      world.syncTaxiPassenger(null,taxiSession.snapshot());
    }
    appSuspended=true;breakWalk();release();saveProgress();suspendPhotoPage();visitSince.clear();stopMapDrawing();
    cancelAnimationFrame(tickFrame);tickFrame=0;mapObserver.disconnect();
    if(e.persisted){
      routePlanRequest++;
      audio?.setActive(false).catch(console.error);return;
    }
    if(typeof detachPhoneReturn==='function')detachPhoneReturn();
    if(typeof clearSharedRideMeterTimer==='function')clearSharedRideMeterTimer();
    economyDisposed=true;activities?.dispose();overlays.dispose();detachDiagnostics?.();economyUi?.dispose();scooterSession?.dispose();
    try{audioEventBridge?.dispose?.();}catch{}
    audioEventBridge=null;
    try{emoteWheel?.dispose?.();}catch{}
    emoteWheel=null;
    pisTicker=null;
    try{hudPresenter?.dispose?.();}catch{}
    hudPresenter=null;
    try{bootOrchestrator?.dispose?.();}catch{}
    bootOrchestrator=null;
    disposeHudMotionAndA11y();
    routePlanRequest++;window.removeEventListener('keydown',blockRepeatedEscape,true);appListeners.abort();unsubscribeSession();unsubscribeGuide?.();unsubscribeRadio?.();input.dispose();hud?.dispose();
    $('journey-panel').onclick=null;
    canvas.onpointerdown=canvas.onpointermove=canvas.onpointerup=canvas.onwheel=canvas.onpointercancel=canvas.onlostpointercapture=null;
    audioControls?.dispose?.();audioControls=null;
    canvas.width=canvas.height=0;mapBase=null;world.dispose();db?.close();audio?.dispose().catch(console.error);
  });
  listen(window,'pageshow',()=>{
    if(appSuspended){
      appSuspended=false;last=performance.now();input.clear();mapObserver.observe(canvas);
      scheduleTick();drawMap();
      if(world&&explorationVisible()&&!graphicsPaused){lastStreetHud=performance.now();syncStreetPlay();}
      if(planningPoi)void planRoute(planningPoi,{track:!planningPoi.itineraryStopKey,closePanel:false});
    }
    resumePhotoPage();syncAudioActivity();
  });
  listen(window,'resize',()=>{world.resize();syncPhotoFrame();drawMap();syncHudAccessibility();syncDesktopKeyHintLayout();});
  $('guide-sound-button').onclick=()=>{if(!audio)return;audio.setGuidePreferences({enabled:!audio.guidePreferences().enabled});saveGuideAudioPreferences();syncAudioSettings();};
  $('guide-autoplay-button').onclick=()=>{if(!audio)return;audio.setGuidePreferences({autoPlay:!audio.guidePreferences().autoPlay});saveGuideAudioPreferences();syncAudioSettings();};
  $('guide-volume').oninput=e=>{if(!audio)return;audio.setGuidePreferences({volume:Number(e.target.value)/100});saveGuideAudioPreferences();syncAudioSettings();};
  $('guide-player-stop').onclick=()=>{audio?.stopGuide();audio?.stopRadio();};
  if(audio)attachAudioListeners();
}
function attachAudioListeners(){
  if(!audio)return;
  unsubscribeGuide?.();
  unsubscribeRadio?.();
  audioControls?.dispose?.();
  audioControls=bindAudioControls({
    doc:document,
    audio,
    onSync:()=>{syncAudioSettings();},
    onPersistError:()=>toast(t('声音设置暂未保存，请检查浏览器存储空间。'),{safety:true}),
  });
  unsubscribeGuide=audio.onGuideChange(()=>{syncGuidePlayer();syncPoiAudioGuideUi();if(journey&&world&&hud)hud.update(hudState());});
  unsubscribeRadio=audio.onRadioChange(()=>{syncGuidePlayer();syncWalkRadioButtons();});
  syncGuidePlayer();
  syncAudioSettings();
}
function openPlace({place}){
  if(place.kind==='bench'){
    input.clear();world.stopMovement();world.setAutoWalk(false);
    if(auto){auto=false;$('auto-walk').textContent=t('沿路线前行');}
    restingBenchId=place.id;updateInteractionHint();return;
  }
  const metro=place.kind==='metro',foyer=place.kind==='foyer',memorial=place.kind==='memorial';
  $('place-title').textContent=metro?message`${place.exit.stationName} ${place.exit.id} 号口`:t(place.name);
  const basisEl=$('place-basis'),basisHost=$('place-basis-disclosure');
  let basisCopy=null;
  if(metro){
    basisCopy=placeBasisCopy({kind:'metro-exit',wgs84:Boolean(place.exit?.wgs84),estimated:!place.exit?.wgs84,source:place.exit?.source??''},{localizedText});
    basisEl.textContent=message`1 / 2 号线 · ${basisCopy.summary}`;
  }else if(foyer){
    basisCopy=placeBasisCopy({kind:'foyer',estimated:Boolean(place.estimated),source:place.source??''},{localizedText});
    basisEl.textContent=basisCopy.summary;
  }else if(memorial||place.kind==='landmark-guide'){
    basisEl.textContent=place.basis??'';
  }else{
    basisCopy=placeBasisCopy({kind:'scenic',wgs84:false,estimated:Boolean(place.estimated),source:place.source??''},{localizedText});
    basisEl.textContent=basisCopy.summary;
  }
  basisEl.hidden=!basisEl.textContent;
  if(basisHost){
    try{
      if(basisCopy)basisHost.replaceChildren(renderBasisDisclosure(document,basisCopy,{localizedText}));
      else basisHost.replaceChildren();
    }catch{basisHost.textContent='';}
  }
  $('place-description').textContent=metro?t('本出口仅建模至楼梯端墙。地下站厅暂未开放，请沿地面步行。'):foyer?t(place.description||'当前可在已建公共连接内步行。其余站厅及乘车区域暂未开放，请沿现有通道返回地面。'):'';
  $('place-description').hidden=!$('place-description').textContent;
  if(memorial||place.kind==='landmark-guide'){
    basisEl.hidden=false;
    basisEl.textContent=place.basis;
    $('place-description').hidden=false;
    $('place-description').textContent=place.description;
  }
  const places=foyer?[]:world.getMapPlaces();
  const nearby=nearbyPlaceDestinations(world.getState(),places);
  const foyerExits=foyer&&place.exits?Object.entries(place.exits):[];
  $('place-nearby-heading').hidden=foyer?!foyerExits.length:!nearby.length;
  $('place-nearby-heading').textContent=foyer?t('已建公共出口'):metro?t('附近地点'):t('附近地点 · 地图估算');
  $('place-nearby').replaceChildren(...(foyer?foyerExits.map(([exitId,destination])=>{
    const li=document.createElement('li');
    li.textContent=message`${exitId} 出口 · 通往${destination}`;
    return li;
  }):nearby.map(p=>{
    const li=document.createElement('li');
    li.textContent=message`${p.name} · ${p.direction} · 约 ${Math.round(p.distanceMeters)} 米（直线）`;
    return li;
  })));
  const destination=places.find(p=>p.id===nearby[0]?.poiId),button=$('place-route');
  button.disabled=false;
  button.textContent=t('导航到最近地点');
  button.hidden=!metro||!destination;
  button.onclick=metro&&destination?()=>void planRoute(destination):null;
  showPanel('place-panel');
  if(foyer&&typeof world.planWuyiReturnToSurface==='function'){
    const openRevision=panelRevision;
    Promise.resolve(world.planWuyiReturnToSurface()).then(surfaceRoute=>{
      if(panelRevision!==openRevision||session.panel!=='place-panel')return;
      if(!surfaceRoute?.reachable||!surfaceRoute.points?.length)return;
      button.textContent=t('返回地面');
      button.hidden=false;
      button.disabled=false;
      button.onclick=()=>startWuyiReturnToSurfaceRoute(surfaceRoute);
    }).catch(()=>{});
  }
}

function openOfficeLobbyDirectoryPanel(dir){
  if(!dir)return;
  const titleEl=$('place-title'),basisEl=$('place-basis'),basisHost=$('place-basis-disclosure');
  const descEl=$('place-description'),headingEl=$('place-nearby-heading'),listEl=$('place-nearby'),routeBtn=$('place-route');
  if(!titleEl||!listEl)return;
  titleEl.textContent=localizedText({zh:`${dir.buildingName} · 首层大堂`,en:`${dir.buildingName} · Ground Lobby`});
  if(basisEl){
    basisEl.hidden=false;
    basisEl.textContent=localizedText({zh:dir.usageZh||'写字楼首层大堂',en:dir.usageEn||'Office tower ground lobby'});
  }
  basisHost?.replaceChildren?.();
  if(descEl){
    descEl.hidden=false;
    descEl.textContent=localizedText({zh:dir.noticeZh||'',en:dir.noticeEn||''});
  }
  const shops=Array.isArray(dir.nearbyShops)?dir.nearbyShops:[];
  if(headingEl){
    headingEl.hidden=!shops.length;
    headingEl.textContent=t('周边真实营业门店');
  }
  const navigateToShop=shop=>{
    const action=shop?.locateAction;
    if(!action||!Number.isFinite(action.x)||!Number.isFinite(action.z))return;
    closePanels();
    if(world?.getVenueInteraction?.()?.inside){
      const exited=exitCurrentVenue({explicit:true,source:'lobby-directory'});
      if(!exited.ok)return;
    }
    void planRoute({
      id:`venue:${action.venueId??shop.venueId}`,
      name:shop.name,
      world:{x:action.x,z:action.z},
      streetAnchor:true,
    },{track:false,streetAnchor:true});
  };
  listEl.replaceChildren(...shops.map(shop=>{
    const li=document.createElement('li');
    li.className='place-lobby-shop-row';
    const dirLabel=localizedText({zh:shop.directionZh||'',en:shop.directionEn||''});
    const distLabel=Number.isFinite(shop.distanceMeters)
      ?localizedText({zh:`约 ${shop.distanceMeters} 米（直线）`,en:`~${shop.distanceMeters} m straight`})
      :'';
    const info=document.createElement('span');
    info.textContent=[shop.name,dirLabel,distLabel].filter(Boolean).join(' · ');
    li.append(info);
    if(shop.locateAction){
      const btn=document.createElement('button');
      btn.type='button';
      btn.className='secondary';
      btn.textContent=t('步行前往');
      btn.onclick=()=>navigateToShop(shop);
      li.append(btn);
    }
    return li;
  }));
  if(routeBtn){
    const firstShop=shops.find(s=>s?.locateAction);
    routeBtn.hidden=!firstShop;
    routeBtn.disabled=false;
    routeBtn.textContent=firstShop?localizedText({zh:`步行前往 ${firstShop.name}`,en:`Walk to ${firstShop.name}`}):t('导航到最近地点');
    routeBtn.onclick=firstShop?()=>navigateToShop(firstShop):null;
  }
  showPanel('place-panel');
}

function streetControls(state){
  if(state.venue?.inside||state.spot?.interactionKind==='river-fishing')return streetPlayControls(state);
  const taxi=taxiDisplay();
  if(taxi&&['dispatching','arriving','boarding','riding'].includes(taxi.status)&&!taxi.settlement)return taxiRideControls(taxi);
  const commerce=economyLocationContext();
  const service=commerce.serviceShops[0];
  const foodButtons=[];
  const teaAnchor=commerce.foodAnchorId??null;
  if(!state.seat&&(teaAnchor||commerce.foodShops.some(id=>teaCounters.some(shop=>shop.id===id)))){
    foodButtons.push({action:'food-counter',value:'milk-tea',label:t('长沙茶饮定制'),...(teaAnchor?{spotId:teaAnchor}:{})});
  }
  if(!state.seat&&commerce.foodShops.some(id=>noodleCounters.some(shop=>shop.id===id))){
    foodButtons.push({action:'food-counter',value:'noodles',label:t('坡子街米粉铺')});
  }
  if(commerce.atNightMarket&&!state.seat&&!state.spot){
    const nightStall=commerce.nightMarketStallId?getNightMarketStall(commerce.nightMarketStallId):null;
    foodButtons.push({
      action:'food-counter',value:'night-market',
      label:t(nightStall?.name||'坡子街夜市小吃'),
      ...(commerce.nightMarketStallId?{spotId:commerce.nightMarketStallId}:{}),
    });
  }
  const heldTicket=phoneEconomy?.nightMarketTickets?.[phoneEconomy.nightMarketHeldTicketId];
  const holdingFood=state.held?.kind==='food'||Boolean(state.food?.held);
  let hasPickedTicket=false;
  if(heldTicket?.status==='picked_up'&&!state.spot&&!holdingFood){
    hasPickedTicket=true;
    foodButtons.push({action:'night-eat',value:heldTicket.operationId,label:t('趁热吃')});
  }
  const holdingConsumable=holdingFood||hasPickedTicket;
  if(state.venue&&state.venue.visible!==false&&!state.spot){
    const controls=streetPlayControls(state);
    return {...controls,buttons:applyStreetActionPriority([...controls.buttons,...foodButtons],{holdingConsumable})};
  }
  const sitButtons=()=>{
    if(state.seat||state.spot)return [];
    const nearby=world.getPlaceInteractionCandidate?.();
    return nearby?.place?.kind==='plastic-stool'&&nearby.anchor?.seatId
      ?[{action:'sit',value:nearby.anchor.seatId,label:t('坐塑料凳')}]:[];
  };
  const candidatePool=[state.spot,state.candidate,...(Array.isArray(state.candidates)?state.candidates:[])].filter(Boolean);
  const findCandidateById=id=>id?candidatePool.find(c=>c?.id===id)??null:null;
  const enrichStreetButtons=(list,{includeAlternates=false}={})=>{
    const primaryCandidate=state.spot??state.candidate;
    if(!state.seat){
      for(const btn of list){
        if(btn.action==='interact'||btn.action==='tea-menu'||btn.action==='accept-order'||btn.action==='order-start'){
          const lookupId=btn.spotId??((btn.action==='interact'||btn.action==='tea-menu')?btn.value:null);
          const matched=findCandidateById(lookupId)??primaryCandidate;
          if(!matched?.id)continue;
          if(btn.spotId==null)btn.spotId=matched.id;
          if(btn.serviceId==null&&matched.serviceId!=null)btn.serviceId=matched.serviceId;
          if(btn.targetId==null){
            btn.targetId=matched.interactionKind==='river-fishing'?`fishing:${matched.id}`:`street:${matched.id}`;
          }
          if(btn.value==null&&(btn.action==='interact'||btn.action==='tea-menu'))btn.value=matched.id;
        }
      }
    }
    if(!includeAlternates||state.spot||state.seat||(state.order&&state.order.phase!=='idle')
        ||!Array.isArray(state.candidates)||state.candidates.length<=1)return;
    for(const cand of state.candidates){
      if(!cand?.id||cand.id===state.candidate?.id||cand.interactionKind==='river-fishing'
          ||cand.visible===false||cand.available===false)continue;
      const kind=cand.interactionKind??cand.kind;
      const isTea=['tea','tea-kiosk','food-milk-tea','tea-shop','milk-tea','wuyi-tea'].includes(kind);
      list.push({
        action:isTea?'tea-menu':'interact',
        value:cand.id,
        spotId:cand.id,
        targetId:`street:${cand.id}`,
        ...(cand.serviceId!=null?{serviceId:cand.serviceId}:{}),
        label:t(cand.label||cand.name||'街头互动'),
      });
    }
  };
  const filterExecutableButtons=list=>{
    const frameCandidates=state.interactionFrame?.candidates;
    if(!Array.isArray(frameCandidates))return list;
    return list.filter(button=>{
      const needsCandidate=button.action==='tea-menu'||button.action==='order-start'
        ||(button.action==='interact'&&Boolean(button.spotId));
      if(!needsCandidate)return true;
      const matched=matchStreetCandidate(frameCandidates,button);
      return Boolean(matched&&matched.visible!==false&&matched.available!==false);
    });
  };
  if(service&&!state.spot&&!state.seat&&(!state.order||state.order.phase==='idle')){
    const shop=SERVICE_SHOPS.find(({id})=>id===service);
    const controls=streetPlayControls(state);
    enrichStreetButtons(controls.buttons,{includeAlternates:true});
    const merged=[{action:'service-shop',label:t(shop.name),value:service,key:true},...foodButtons,...controls.buttons,...sitButtons()]
      .map(button=>button.action==='accept-order'?{...button,action:'order-start'}:button);
    return {...controls,buttons:applyStreetActionPriority(filterExecutableButtons(merged),{holdingConsumable})};
  }
  const {order,seat,toys}=state;
  if(state.candidate?.vehicleKind&&!seat&&(!order||order.phase==='idle')){
    const controls=streetPlayControls(state);
    enrichStreetButtons(controls.buttons,{includeAlternates:true});
    const merged=[{
      action:'interact',label:t('扫码骑走'),value:state.candidate.id,
      spotId:state.candidate.id,targetId:`street:${state.candidate.id}`,vehicleKind:state.candidate.vehicleKind,key:true,
    },...foodButtons,...controls.buttons];
    return {line:t(state.candidate.label),buttons:applyStreetActionPriority(filterExecutableButtons(merged),{holdingConsumable})};
  }
  function tasteLine(){
    const target=order.order?.targetHeat??{};
    const ideal=Number.isFinite(target.ideal)?target.ideal:0.95;
    const perfectTolerance=Number.isFinite(target.perfectTolerance)?target.perfectTolerance:0.1;
    const taste=order.order?.taste;
    const ready=order.phase==='ready';
    const name=localizedText({
      zh:{regular:'普通',tender:'外酥里嫩',crispy:'焦脆'}[taste]??'普通',
      en:{regular:'Classic',tender:'Tender inside',crispy:'Extra crispy'}[taste]??'Classic',
    });
    const early=order.heatStage==='almost';
    const prime=order.heatStage==='prime';
    const cue=ready?localizedText({
      zh:prime?'正合口味':early?'过早偏生':order.heatStage==='scorched'?'过火微焦':'过火偏老',
      en:prime?'Just right':early?'Too early':order.heatStage==='scorched'?'Scorched':'Overdone',
    }):localizedText({
      zh:prime?'正合口味':(order.heatLabel||'刚下锅'),
      en:prime?'Just right':early?'Almost there':order.heatStage==='scorched'?'Scorched':order.heatStage==='well-done'?'Overdone':'Heating',
    });
    const range=Math.round((ideal-perfectTolerance)*100)+'–'+Math.round((ideal+perfectTolerance)*100)+'%';
    const rawHeat=ready?order.platedHeat:order.heat;
    const safeHeat=Number.isFinite(rawHeat)?Math.max(0,Math.min(2,rawHeat)):0;
    const heat=safeHeat*100;
    // A rounded reading just outside the window must not look like a hit.
    const percent=prime?Math.round(heat):heat<ideal*100?Math.floor(heat):Math.ceil(heat);
    return name+' '+range+' · '+cue+' '+percent+'%';
  }
  if(order?.phase==='cooking'){
    if(!_foodPlayMod){loadGameplayModules();return {line:t('短单准备中…'),buttons:[{action:'order-cancel',label:t('取消接单')}]};}
    const recipe=_foodPlayMod.FOOD_RECIPES[order.interactionKind];
    const required=order.order.requiredSelections;
    const choiceLabel=choice=>localizedText({zh:choice.labelZh,en:choice.labelEn});
    const styles=order.interactionKind==='food-noodles'?_foodPlayMod.NOODLE_STYLES:[];
    const items=recipe.choices.filter(choice=>required.includes(choice.id)).map(choiceLabel);
    const style=styles.find(option=>option.id===order.order.requiredNoodleStyle);
    if(style)items.unshift(choiceLabel(style));
    return {
      line:order.order.taste?items.join('、')+' · '+tasteLine()
        :message`短单 · ${items.join('、')} · 火候 ${Math.round(order.heat*100)}%（目标 ${Math.round(order.order.targetHeat.ideal*100)}%）`,
      buttons:[
        ...styles.map(option=>({action:'order-noodles',value:option.id,label:choiceLabel(option),pressed:order.noodleStyle===option.id})),
        ...recipe.choices.map(option=>({action:'order-select',value:option.id,label:choiceLabel(option),pressed:order.selections.includes(option.id)})),
        {action:'order-plate',label:t('端碗'),key:true},
        {action:'order-cancel',label:t('取消接单')},
      ],
    };
  }
  if(order?.phase==='ready')return {
    line:order.order.taste?tasteLine()+' · '+t('把这碗送回摊位。'):t('把这碗送回摊位。'),
    buttons:[{action:'order-deliver',label:t('交付'),key:true},{action:'order-cancel',label:t('取消接单')}],
  };
  if(toys?.blocked)return {buttons:[],line:''};
  const {buttons,line}=seat
    ?{buttons:[{action:'stand',label:t('起身'),key:true},...(holdingFood?streetPlayControls(state).buttons.filter(b=>b.action==='bite'||b.action==='stow'):[])],line:''}
    :streetPlayControls(state);
  enrichStreetButtons(buttons,{includeAlternates:true});
  buttons.push(...sitButtons());
  const mergedButtons=[...buttons,...foodButtons].filter(button=>button.action!=='share'&&button.action!=='use-toy')
    .map(button=>button.action==='accept-order'?{...button,action:'order-start'}:button);
  return {line,buttons:applyStreetActionPriority(filterExecutableButtons(mergedButtons),{holdingConsumable})};
}
function fishingInput(state=world?.getStreetPlayState?.()){
  if(!state||state.seat||state.toys?.blocked||
      (state.order&&state.order.phase!=='idle'))return null;
  const spot=state.spot??state.candidate;
  if(spot?.interactionKind!=='river-fishing')return null;
  return {spotId:spot.id,phase:state.spot?state.river?.phase??'idle':'idle',castId:state.river?.castId};
}
function fishingPressAction(action,input){
  if(!input||!['interact','cast','charge-start','hook','reel','reel-start'].includes(action))return null;
  if(['idle','charging','escaped'].includes(input.phase)&&['interact','cast','charge-start'].includes(action))return 'charge-start';
  if(input.phase==='biting'&&['interact','hook','reel'].includes(action))return 'hook';
  if(input.phase==='fighting'&&['interact','reel','reel-start'].includes(action))return 'reel-start';
  return null;
}
function startFishingPress(source,action,control){
  const current=fishingInput();
  const pressAction=fishingPressAction(action,current);
  if(!pressAction)return false;
  if(!fishingPress){
    fishingPress={...current,source,action:pressAction,control};
    if(current.phase!=='charging'&&!streetAction(pressAction))fishingPress=null;
  }
  return true;
}
function finishFishingPress({cancel=false}={}){
  const press=fishingPress;
  if(!press)return;
  fishingPress=null;
  const current=fishingInput();
  if(current?.spotId===press.spotId){
    if(press.action==='reel-start'&&current.castId===press.castId)streetAction('reel-stop');
    if(press.action==='charge-start'&&current.phase==='charging'){
      streetAction(cancel||!explorationVisible()?'charge-cancel':'cast');
    }
  }
  if(typeof press.source==='number'){
    const actions=$('street-life-actions');
    if(actions.hasPointerCapture?.(press.source))actions.releasePointerCapture(press.source);
  }
  syncStreetPlay();
}
function interactionFrame(streetSnap=world.getStreetPlayState?.(),{explicitSelection=null}={}){
  const nowSec=monotonicNowMs()/1000;
  const pose=world.getTravelState?.()??world.getState();
  const venueSnap=world.getVenueInteraction?.();
  const taxiSnap=taxiSession?.snapshot?.();
  const deliverySnap=resolvePrimaryDeliveryInteractForCurrentFrame();
  const local=streetSnap&&(!venueSnap||venueSnap.visible===false)&&!streetSnap.spot&&!streetSnap.candidate&&!streetSnap.seat
    ?pickPrimaryStreetAction(streetControls(streetSnap).buttons):null;
  const fallback=local?{id:`${local.action}:${local.value??''}`,label:local.label}:null;
  const npcSnap=world.getInteractionCandidate?.()??null;
  const placeSnap=world.getPlaceInteractionCandidate?.()??null;
  const previous=lastUnifiedInteractionFrame?.entranceOrigin;
  const continuous=previous&&nowSec<=lastUnifiedInteractionFrame.primary.expiresAtSec
    &&Math.abs(pose.y-previous.y)<=.9&&Math.hypot(pose.x-previous.x,pose.z-previous.z)<=3;
  return resolveUnifiedInteractionFrame({
    from:pose,yaw:pose?.yaw??0,
    viewDir:world.getStreetPlayState?.viewDirection,
    previousTargetId:continuous&&!explicitSelection?lastUnifiedInteractionFrame.primary.targetId:null,
    delivery:deliverySnap,venue:venueSnap?.inside?{...venueSnap,allowIndependentExit:true,exitButtonVisible:venueSnap.exitButtonVisible===true}:venueSnap,
    fishing:streetSnap?.spot?.interactionKind==='river-fishing'||streetSnap?.candidate?.interactionKind==='river-fishing'
      ?{spotId:(streetSnap.spot??streetSnap.candidate).id,active:Boolean(streetSnap.spot),inCircle:true,hasPaidGear:Boolean(fishingLoadout?.rodSku&&fishingLoadout?.baitSku)}
      :null,
    taxi:taxiSnap,
    streetCandidate:streetSnap?.spot??streetSnap?.candidate??streetSnap?.seat??fallback,
    streetCandidates:Array.isArray(streetSnap?.candidates)?streetSnap.candidates:null,
    explicitSelection,
    placeCandidate:npcSnap?null:placeSnap,npc:npcSnap,nowSec,
  });
}
function verifyInteraction(expected,source='key',event,explicitSelection=null){
  const frame=interactionFrame(undefined,{explicitSelection});
  let checkExpected=expected;
  if(source==='button'&&expected&&Array.isArray(frame?.candidates)){
    const liveMatch=matchStreetCandidate(frame.candidates,{
      candidateAction:expected.action,
      targetId:expected.targetId,
      spotId:expected.spotId??explicitSelection?.spotId??null,
      serviceId:expected.serviceId,
      hasServiceId:true,
    });
    const liveFresh=liveMatch&&liveMatch.visible!==false&&liveMatch.available!==false
      &&!(Number.isFinite(frame.nowSec)&&Number.isFinite(liveMatch.expiresAtSec)&&frame.nowSec>liveMatch.expiresAtSec);
    if(liveFresh&&Number.isFinite(expected.expiresAtSec)&&Number.isFinite(frame.nowSec)&&frame.nowSec>expected.expiresAtSec){
      checkExpected={...expected,expiresAtSec:liveMatch.expiresAtSec};
    }
  }
  const primary=resolvePrimary(frame,{expected:checkExpected,source,event,activeElement:document.activeElement,guard:venueEntryGuard});
  lastInteractionResolution=primary;
  if(primary.action)return primary;
  updateInteractionHint();
  syncStreetPlay();
  return null;
}
let lastInteractionResolution=null;
const normalizeStreetServiceId=value=>(value==null||value==='')?null:String(value);
function streetButtonMatchesCandidateAction(buttonAction,candidateAction){
  if(!candidateAction)return false;
  if(buttonAction?.startsWith('venue-'))return candidateAction===buttonAction;
  if(buttonAction==='tea-menu'||buttonAction==='order-start'||buttonAction==='accept-order'||buttonAction==='interact'){
    return candidateAction==='street-interact'||candidateAction==='vehicle-scan'
      ||candidateAction.startsWith('fishing-')||candidateAction===buttonAction;
  }
  return candidateAction===buttonAction;
}
function matchStreetCandidate(candidates,spec){
  if(!Array.isArray(candidates)||!candidates.length||!spec)return undefined;
  const buttonAction=spec.buttonAction??spec.action??null;
  const candidateAction=spec.candidateAction??null;
  const spotId=spec.spotId!=null&&spec.spotId!==''
    ?String(spec.spotId)
    :(buttonAction==='tea-menu'&&typeof spec.value==='string'&&spec.value.trim()?spec.value.trim():null);
  const targetId=spec.targetId!=null&&spec.targetId!==''?String(spec.targetId):null;
  const hasServiceConstraint=spec.hasServiceId===true||spec.serviceId!==undefined;
  const serviceId=hasServiceConstraint?normalizeStreetServiceId(spec.serviceId):null;
  const actionOk=c=>candidateAction
    ?c.action===candidateAction
    :streetButtonMatchesCandidateAction(buttonAction,c.action);
  const serviceOk=c=>!hasServiceConstraint||normalizeStreetServiceId(c.serviceId)===serviceId;
  if(buttonAction?.startsWith('venue-')&&!candidateAction){
    return candidates.find(c=>c.action===buttonAction
      &&(!targetId||c.targetId===targetId)
      &&(spec.value==null||c.value==null||c.value===spec.value)
      &&serviceOk(c));
  }
  if(targetId||spotId){
    const exact=candidates.find(c=>actionOk(c)
      &&(!targetId||c.targetId===targetId)
      &&(!spotId||c.spotId===spotId||(c.action.startsWith('fishing-')&&c.value===spotId)||c.targetId===`street:${spotId}`)
      &&serviceOk(c));
    if(exact)return exact;
    if(spotId&&!targetId&&!candidateAction){
      return candidates.find(c=>c.action.startsWith('fishing-')&&c.value===spotId&&serviceOk(c));
    }
    return undefined;
  }
  if(candidateAction){
    return candidates.find(c=>c.action===candidateAction&&serviceOk(c));
  }
  if(!spec.key)return undefined;
  return candidates.find(c=>actionOk(c)&&serviceOk(c));
}
function captureStreetButtonIntent(control){
  const expected=displayedActions.get(control);
  const {streetAction:action,value,spotId,targetId,serviceId}=control.dataset;
  return {
    action:action??null,
    value:value??null,
    spotId:spotId??expected?.spotId??(action==='tea-menu'?value??null:null),
    targetId:targetId??expected?.targetId??null,
    serviceId:serviceId!==undefined?normalizeStreetServiceId(serviceId):normalizeStreetServiceId(expected?.serviceId),
    candidateAction:expected?.action??null,
    expected,
  };
}
const displayedActions=new WeakMap();
const streetIdentities=new WeakMap();
let streetTouch=null,consumedTouch=null;
function cancelStreetTouch(){
  if(!streetTouch)return;
  consumedTouch={...streetTouch,until:performance.now()+800};
  streetTouch=null;
}
function bindStreetActionInput(listen){
  const actions=$('street-life-actions');
  const button=event=>event.target?.closest?.('button[data-street-action]');
  const enabled=()=>!document.hidden&&!appSuspended&&!graphicsPaused&&explorationVisible();
  const changed=()=>{
    updateInteractionHint();
    syncStreetPlay();
    toast(localizedText({zh:'附近目标已变化，请重新选择。',en:'Nearby actions changed. Please select again.'}));
  };
  const dispatch=(control,event,pressIntent=null)=>{
    const {streetAction:action,value,spotId,targetId,serviceId}=control.dataset;
    // These proximity controls can exist outside the unified world candidate pool.
    if(['sit','service-shop','food-counter'].includes(action))syncStreetPlay();
    if(!actions.contains(control)||$('street-life-bar').hidden)return changed();
    if(action==='reel'||action==='reel-start')return;
    const expected=displayedActions.get(control);
    const resolvedSpotId=expected?.spotId??spotId??(action==='tea-menu'?value??null:null);
    const resolvedTargetId=expected?.targetId??targetId??null;
    const resolvedServiceId=expected?normalizeStreetServiceId(expected.serviceId):normalizeStreetServiceId(serviceId);
    if(pressIntent&&(pressIntent.action!==action
        ||pressIntent.spotId!==resolvedSpotId
        ||pressIntent.targetId!==resolvedTargetId
        ||pressIntent.serviceId!==resolvedServiceId)){
      return changed();
    }
    if(displayedActions.has(control)){
      if(!expected)return changed();
      const explicitSelection=(resolvedTargetId||resolvedSpotId)
        ?{targetId:resolvedTargetId,spotId:resolvedSpotId,action:expected.action}
        :null;
      const live=verifyInteraction(expected,'button',event,explicitSelection);
      if(!live){
        toast(localizedText({zh:'互动已失效，请重新选择。',en:'This action is no longer available.'}));
        return;
      }
      if(normalizeStreetServiceId(live.serviceId)!==normalizeStreetServiceId(expected.serviceId))return changed();
    }
    streetAction(action,value,expected?.action==='street-interact',resolvedSpotId??null);
    if(action==='venue-enter')venueEntryGuard.markInputReleased();
  };
  const moved=(event,press)=>Math.hypot(event.clientX-press.x,event.clientY-press.y)>14;
  const endPointer=(event,cancel)=>{
    if(fishingPress?.source===event.pointerId)finishFishingPress({cancel});
    const press=streetTouch;
    if(!press||press.pointerId!==event.pointerId)return;
    cancelStreetTouch();
    if(cancel||press.slid||moved(event,press)||!enabled())return;
    const {control,identity,intent}=press;
    if(press.invalid||!actions.contains(control)||streetIdentities.get(control)!==identity)return changed();
    const rect=control.getBoundingClientRect();
    if(control.disabled||!rect.width||!rect.height||event.clientX<rect.left||event.clientX>rect.right||
        event.clientY<rect.top||event.clientY>rect.bottom)return;
    dispatch(control,event,intent);
  };
  listen(actions,'pointerdown',event=>{
    const control=button(event);
    if(!enabled()||!control||control.disabled||event.button!==0)return;
    if(event.isPrimary===false&&(event.pointerType!=='touch'||control.dataset.fishingPress||streetTouch))return;
    consumedTouch=null;
    if(!control.dataset.fishingPress){
      if(event.pointerType==='touch'){
        streetTouch={control,identity:streetIdentities.get(control),intent:captureStreetButtonIntent(control),pointerId:event.pointerId,x:event.clientX,y:event.clientY};
        control.setPointerCapture?.(event.pointerId);
      }
      return;
    }
    if(!verifyInteraction(displayedActions.get(control),'button',event))return;
    if(!startFishingPress(event.pointerId,control.dataset.streetAction,control))return;
    event.preventDefault();
    if(fishingPress?.source===event.pointerId)actions.setPointerCapture?.(event.pointerId);
  });
  listen(window,'pointermove',event=>{
    if(streetTouch?.pointerId===event.pointerId&&moved(event,streetTouch))streetTouch.slid=true;
  },{capture:true});
  listen(window,'pointerup',event=>{venueEntryGuard.markInputReleased();endPointer(event,false);},{capture:true});
  listen(window,'pointercancel',event=>{venueEntryGuard.markInputReleased();endPointer(event,true);},{capture:true});
  listen(actions,'lostpointercapture',event=>endPointer(event,true));
  const cancelAll=()=>{cancelStreetTouch();finishFishingPress({cancel:true});};
  listen(window,'blur',cancelAll);
  listen(document,'visibilitychange',()=>{if(document.hidden)cancelAll();});
  listen(actions,'focusout',event=>{
    if(typeof fishingPress?.source==='string'&&fishingPress.control===event.target)finishFishingPress({cancel:true});
  });
  listen(actions,'click',event=>{
    const control=button(event);
    if(!enabled()||!control||control.disabled)return;
    if(control.dataset.fishingPress&&(event.detail>0||event.pointerType||event.sourceCapabilities?.firesTouchEvents))return;
    if(consumedTouch&&performance.now()<=consumedTouch.until&&
       (event.pointerType==='touch'&&(event.pointerId===consumedTouch.pointerId||control===consumedTouch.control)||
        !event.pointerType&&control===consumedTouch.control&&(event.detail>0||event.sourceCapabilities?.firesTouchEvents))){
      consumedTouch=null;
      return;
    }
    dispatch(control,event);
  });
  listen(window,'keydown',event=>{
    if(event.defaultPrevented||!enabled()||event.isComposing||event.ctrlKey||event.altKey||event.metaKey)return;
    const control=button(event);
    const target=event.target;
    const inEditable=Boolean(target?.isContentEditable||target?.closest?.('textarea, input, select, [contenteditable]'));
    const interact=event.code==='KeyE'&&!inEditable;
    const action=interact?'interact':
      control&&actions.contains(control)&&!control.disabled&&['Space','Enter'].includes(event.code)?control.dataset.streetAction:null;
    if(!action)return;
    if(!event.repeat&&fishingPressAction(action,fishingInput())){
      const primary=verifyInteraction(interact?lastUnifiedInteractionFrame?.primary:displayedActions.get(control),interact?'key':'button',event);
      if(!primary){event.preventDefault();return;}
      if(!primary.action.startsWith('fishing-'))return;
    }
    if(fishingPress?.source===event.code||
        (event.repeat?fishingPressAction(action,fishingInput()):startFishingPress(event.code,action,interact?null:control))){
      event.preventDefault();
    }
  },{capture:true});
  listen(window,'keyup',event=>{
    if(event.code==='KeyE')venueEntryGuard.markInputReleased();
    if(fishingPress?.source!==event.code)return;
    event.preventDefault();
    finishFishingPress({cancel:!enabled()});
  },{capture:true});
}
function hasStandaloneTouchInteractTarget(){
  if(!explorationVisible())return false;
  const primaryDelivery=resolvePrimaryDeliveryInteractForCurrentFrame();
  if(primaryDelivery?.consume&&primaryDelivery.label)return true;
  const npc=world.getInteractionCandidate?.();
  if(npc)return true;
  const candidate=world.getPlaceInteractionCandidate?.();
  const kind=candidate?.place?.kind;
  if(!kind)return false;
  if(isMobileDevice&&(kind==='metro'||kind==='foyer'))return false;
  return kind==='guidepost'||kind==='bench'||kind==='memorial'||kind==='landmark-guide'||kind==='metro'||kind==='foyer';
}
function syncTouchInteractButton(hasStreetBarActions){
  const btn=$('touch-interact');
  if(!btn)return;
  const hidden=Boolean(hasStreetBarActions)||!hasStandaloneTouchInteractTarget();
  if(btn.hidden!==hidden)btn.hidden=hidden;
}
// The HUD key consists of portal identity, side and automatic entry eligibility.
let lastAutoPortalEligible=false;
function syncPortalEligibility(rawVenue){
  const eligible=rawVenue?.autoPortalEligible===true;
  if(eligible!==lastAutoPortalEligible)lastVenuePortalKey=null;
  lastAutoPortalEligible=eligible;
}

function syncStreetPlay(){
  const bar=$('street-life-bar');
  if(!bar)return;
  const state=explorationVisible()?world.getStreetPlayState?.():null;
  if(state){
    const rawVenue=world.getVenueInteraction?.();
    if(typeof syncPortalEligibility==='function')syncPortalEligibility(rawVenue);
    lastVenuePortalKey=rawVenue?`${rawVenue.inside?'in':'out'}:${rawVenue.venue?.portalId??rawVenue.venue?.id??''}`:'';
    state.venue=rawVenue?.inside?{...rawVenue,allowIndependentExit:true,exitButtonVisible:rawVenue.exitButtonVisible===true}:rawVenue;
  }else{
    lastVenuePortalKey='';
  }
  updateFishingMeter(document,state?.spot?.interactionKind==='river-fishing'?state.river:null);
  if(!state){
    if(streetTouch)streetTouch.invalid=true;
    lastUnifiedInteractionFrame=null;if(!bar.hidden)bar.hidden=true;syncTouchInteractButton(false);return;
  }
  const frame=lastUnifiedInteractionFrame=interactionFrame(state);
  state.interactionFrame=frame;
  const {buttons,line:streetLine}=streetControls(state);
  const bindings=buttons.map(button=>matchStreetCandidate(frame.candidates,button));
  buttons.forEach((button,i)=>{
    if(button.key&&bindings[i]!==frame.primary)button.key=false;
  });
  const foodLine=preparedFood?.until>performance.now() ? t(preparedFood.moodNote) : '';
  const line=[streetLine,foodLine].filter(Boolean).join(' · ');
  const hideBar=!buttons.length&&!line;
  if(bar.hidden!==hideBar)bar.hidden=hideBar;
  syncTouchInteractButton(!bar.hidden&&buttons.length>0);
  const status=$('street-life-line');
  if(status.hidden!==!line)status.hidden=!line;
  if(status.textContent!==line)status.textContent=line;
  const actions=$('street-life-actions');
  const input=fishingInput(state);
  const identities=buttons.map(({action,value,spotId,targetId,serviceId,holdAction},i)=>{
    const candidate=bindings[i];
    return JSON.stringify([action,value,spotId??candidate?.spotId??null,
      normalizeStreetServiceId(serviceId??candidate?.serviceId),holdAction,fishingPressAction(action,input),
      candidate?.action,candidate?.targetId??targetId??null,normalizeStreetServiceId(candidate?.serviceId)]);
  });
  const key=JSON.stringify(buttons.map(({label,key},i)=>[identities[i],label,key]));
  let controls=actions.children;
  if(key!==streetButtonsKey){
    if(fishingPress?.control&&actions.contains(fishingPress.control))return;
    const focused=actions.contains(document.activeElement)?document.activeElement:null;
    const unused=new Set(actions.children);
    controls=buttons.map(({action,label,value,spotId,targetId,serviceId,key,holdAction},i)=>{
      const existing=[...unused].find(node=>streetIdentities.get(node)===identities[i]);
      const button=existing??document.createElement('button');
      unused.delete(button);
      streetIdentities.set(button,identities[i]);
      button.type='button';
      button.dataset.streetAction=action;
      const pressAction=fishingPressAction(action,input);
      if(pressAction)button.dataset.fishingPress='true';
      else delete button.dataset.fishingPress;
      if(holdAction||pressAction==='charge-start'||pressAction==='reel-start'){
        button.dataset.holdAction=holdAction??pressAction;
      }else delete button.dataset.holdAction;
      if(value)button.dataset.value=value;
      else delete button.dataset.value;
      const resolvedSpotId=spotId??bindings[i]?.spotId??null;
      if(resolvedSpotId)button.dataset.spotId=resolvedSpotId;
      else delete button.dataset.spotId;
      const resolvedTargetId=bindings[i]?.targetId??targetId??null;
      if(resolvedTargetId)button.dataset.targetId=resolvedTargetId;
      else delete button.dataset.targetId;
      const resolvedServiceId=serviceId??bindings[i]?.serviceId??null;
      if(resolvedServiceId)button.dataset.serviceId=resolvedServiceId;
      else delete button.dataset.serviceId;
      if(button.getAttribute('aria-pressed')!=null)button.removeAttribute?.('aria-pressed');
      button.textContent=label;
      if(key){
        button.setAttribute('aria-keyshortcuts','E');
        const hint=document.createElement('kbd');
        hint.textContent='E';
        button.prepend(hint);
      }else button.removeAttribute?.('aria-keyshortcuts');
      return button;
    });
    if(streetTouch&&unused.has(streetTouch.control))streetTouch.invalid=true;
    // Keep pointer capture on the original node. Reorder after release, even if only priority changed.
    const pinned=streetTouch&&controls.includes(streetTouch.control);
    if(actions.insertBefore){
      for(const node of unused)node.remove();
      controls.forEach((node,i)=>{
        if(pinned){if(!actions.contains(node))actions.append(node);}
        else if(actions.children[i]!==node)actions.insertBefore(node,actions.children[i]??null);
      });
    }else actions.replaceChildren(...controls);
    streetButtonsKey=pinned&&controls.some((node,i)=>actions.children[i]!==node)?'':key;
    if(focused&&!actions.contains(focused))(actions.firstElementChild??$('world')).focus({preventScroll:true});
  }
  buttons.forEach(({pressed,action,spotId},i)=>{
    const control=controls[i];
    const requiresCandidate=action.startsWith('venue-')||action==='tea-menu'||action==='order-start'||(action==='interact'&&spotId);
    if(bindings[i]||requiresCandidate)displayedActions.set(control,bindings[i]);
    else displayedActions.delete(control);
    if(pressed===undefined)return;
    const value=String(pressed);
    if(control.getAttribute('aria-pressed')!==value)control.setAttribute('aria-pressed',value);
  });
  syncDesktopKeyHintLayout();
}

function exitCurrentVenue({explicit=true,source='venue-exit',statusEl=null,closeOrigin=null}={}){
  const portal=world?.getVenueInteraction?.();
  if(!portal?.inside)return {ok:false,reason:'not-inside',source};
  let raw;
  try{
    raw=world.exitVenue?.({explicit:Boolean(explicit)});
  }catch(error){
    raw={ok:false,reason:error?.message||'exit-error'};
  }
  const ok=raw===true||Boolean(raw&&typeof raw==='object'&&raw.ok===true);
  if(ok){
    venueServiceToken=null;
    venueEntryGuard.reset();
    activities?.exit?.('indoor');
    trail?.breakSegment?.();
    lastWalkPosition=null;
    if(session.panel)closePanels();
    if($('time-easter-egg')&&!$('time-easter-egg').hidden)hideTimeEasterEgg();
    closeOrigin?.();
    input?.clear?.();
    clearToast();
    if(typeof document!=='undefined'){
      const worldEl=$('world');
      if(worldEl&&typeof worldEl.focus==='function'){
        try{worldEl.focus({preventScroll:true});}catch{}
      }
    }
    if(statusEl){
      const doneMsg=t('已离开室内返回街头安全位置。');
      statusEl.textContent=doneMsg;
      statusEl.hidden=false;
    }
    syncStreetPlay();
    hud?.update?.(world.getState());
    return {ok:true,source,result:raw};
  }
  const reasonCode=(raw&&typeof raw==='object'&&raw.reason)||'exit-unavailable';
  const reasonMap={
    'no-safe-exit-landing':'室外落点暂不可用，请稍后重试。',
    'chunk-not-resident':'室外街区仍在加载中，请稍候再试出门。',
    'too-far-from-door':'当前位置暂时无法出门，请重试。',
    'cooldown':'刚刚进入室内，请稍候片刻再出门。',
    'exit-unavailable':'暂时无法离开室内，请稍后重试。',
  };
  const msg=t(reasonMap[reasonCode]||'暂时无法离开室内，请稍后重试。');
  if(statusEl){statusEl.textContent=msg;statusEl.hidden=false;}
  toast(msg,{safety:true});
  syncStreetPlay();
  return {ok:false,source,reason:reasonCode,message:msg};
}

function streetAction(action,value,streetOnly=false,explicitSpotId=null){
  const portal=streetOnly?null:world.getVenueInteraction?.();
  if(portal?.inside||action.startsWith('venue-')||action==='interact'&&portal&&portal.visible!==false){
    if(portal?.inside){
      if(action==='exit')return false;
      if(action==='venue-exit'){
        exitCurrentVenue({explicit:true,source:'venue-exit'});
        return true;
      }
      if(action==='interact'){
        if(!venueEntryGuard.canAcceptInteract())return true;
        // 自由度与真实感优先：室内按 E 优先服务柜台，绝不在逛店途中僵硬踢出门。
        // 出门可通过物理走过门洞门槛或点击独立「出门」按钮（venue-exit）触发。
        if(portal.station){
          return streetAction('venue-service',portal.station.id);
        }
        if(portal.atExit){
          exitCurrentVenue({explicit:true,source:'interact'});
          return true;
        }
        return true;
      }
      if(action==='venue-service'&&portal.station){
        const isMedicalVenue=portal.venue.kind==='hospital'||portal.venue.archetypeId==='hospital-lobby'||portal.station.id==='triage';
        if(isMedicalVenue){
          const dir=portal.lobbyDirectory??resolveOfficeLobbyDirectory({
            buildingName:portal.venue.buildingName||portal.venue.name||'医疗门诊大厅',
            buildingPos:portal.venue.door??portal.venue.world??null,
            venues:VENUES,
          });
          openOfficeLobbyDirectoryPanel(dir);
          syncStreetPlay();
          return true;
        }
        const isOfficeLobby=portal.venue.kind==='office'||portal.venue.archetypeId==='office-lobby-directory'||portal.station.id==='concierge';
        if(isOfficeLobby){
          const dir=portal.lobbyDirectory??resolveOfficeLobbyDirectory({
            buildingName:portal.venue.buildingName||portal.venue.name||'写字楼首层大堂',
            buildingPos:portal.venue.door??portal.venue.world??null,
            venues:VENUES,
          });
          openOfficeLobbyDirectoryPanel(dir);
          syncStreetPlay();
          return true;
        }
        const token=world.issueVenueServiceToken(value??portal.station.id);
        if(token){
          venueServiceToken=token;
          const {kind,serviceId}=portal.venue;
          if(kind==='fashion'||kind==='barber')openAppearanceShop(serviceId);
          else{
            showPanel('shop-panel');
            if(kind==='tea'||kind==='noodles'||kind==='shop'||portal.venue.archetypeId==='shop-milktea-bar'){
              const foodKind=kind==='noodles'?'noodles':'milk-tea';
              void economyUi.handleAction('open-food',foodKind);
            }else economyUi.focusDealership?.();
          }
        }
      }
    }else if(portal&&portal.visible!==false&&activityAllowed('board')){
      const targetPortalId=typeof value==='string'&&value?value:portal.venue?.portalId;
      if(targetPortalId&&world.enterVenue(targetPortalId)){
        venueEntryGuard.markEntered(monotonicNowMs());
        activities?.enter('indoor');
        input?.clear();clearRest();trail?.breakSegment();lastWalkPosition=null;
        if(auto){auto=false;$('auto-walk').textContent=t('沿路线前行');}
      }
    }
    syncStreetPlay();
    return true;
  }
  if(action.startsWith('taxi-')){taxiAction(action);syncStreetPlay();return true;}
  if(action==='night-eat'){
    void reportScooterResult(
      completeNightMarketPickup('eat',value).catch(()=>economyResult(economyCodes.TRANSACTION_ABORTED)),
    );
    clearRest();
    return true;
  }
  if(action==='bite'){
    void reportScooterResult(
      consumeHeldFood().catch(()=>economyResult(economyCodes.TRANSACTION_ABORTED)),
    );
    clearRest();
    return true;
  }
  if(action==='stow'){
    const stowedViaHandoff=Boolean(getHeldFood()&&getFoodHandoff()?.stowHeld?.()?.ok);
    const acted=world.actStreetPlay?.('stow');
    if(!stowedViaHandoff&&!acted)return false;
    syncMotionActivity();
    clearRest();
    syncStreetPlay();
    return true;
  }
  if(action==='tea-menu'){
    const anchorId=value||explicitSpotId||economyLocationContext().foodAnchorId||'wuyi-tea';
    showPanel('shop-panel');
    if(typeof economyUi?.openTeaMenu==='function')economyUi.openTeaMenu(anchorId,panelReturnFocus);
    else void economyUi.handleAction('open-food','milk-tea');
    return true;
  }
  if(action==='service-shop')return openAppearanceShop(value);
  if(action==='food-counter'){
    if(value==='night-market'){
      activeNightMarketStallId=explicitSpotId??economyLocationContext().nightMarketStallId??null;
    }else{
      activeNightMarketStallId=null;
    }
    showPanel('shop-panel');
    if(value==='milk-tea'&&(explicitSpotId||economyLocationContext().foodAnchorId)&&typeof economyUi?.openTeaMenu==='function'){
      economyUi.openTeaMenu(explicitSpotId||economyLocationContext().foodAnchorId,panelReturnFocus);
    }else{
      void economyUi.handleAction('open-food',value);
    }
    return true;
  }
  if(action==='interact'){
    const state=world.getStreetPlayState?.();
    const requestedSpotId=typeof value==='string'&&value.trim()?value.trim():explicitSpotId;
    if(state?.order?.phase==='cooking')action='order-plate';
    else if(state?.order?.phase==='ready')action='order-deliver';
    else{
      const fishing=fishingInput(state);
      if(fishing){
        if(state?.river?.held&&fishing.phase==='idle')return true;
        if(['idle','charging','escaped'].includes(fishing.phase))action='cast';
        else if(fishing.phase==='biting')action='hook';
        else if(fishing.phase==='caught'&&(state.river.catch?.kind==='fish'||(state.river.catch?.ruleVersion!==2&&state.river.catch?.kind==='crustacean')))action='keep';
        else return true;
      }
      if(!fishing&&state&&!requestedSpotId){
        const primary=pickPrimaryStreetAction(streetControls(state).buttons);
        if(primary?.action==='bite'||primary?.action==='night-eat'||primary?.action==='service-shop'||primary?.action==='tea-menu'){
          return streetAction(primary.action,primary.value,false,primary.spotId??null);
        }
      }
      const matchedCandidate=requestedSpotId
        ?((state?.candidate?.id===requestedSpotId?state.candidate:null)
          ??state?.candidates?.find?.(item=>item?.id===requestedSpotId)??null)
        :state?.candidate;
      if(matchedCandidate?.vehicleKind){
        const dockKind=dockVehicleKind(matchedCandidate.kind)??dockVehicleKind(matchedCandidate.interactionKind)
          ??(matchedCandidate.vehicleKind==='shared-bike'||matchedCandidate.vehicleKind==='bike'?'shared-bike':'shared-ebike');
        void toggleRide(dockKind,matchedCandidate.dockId??matchedCandidate.id);
        return true;
      }
      if(matchedCandidate&&(matchedCandidate.kind==='tea'||matchedCandidate.interactionKind==='tea-kiosk')){
        return streetAction('tea-menu',matchedCandidate.id,false,matchedCandidate.id);
      }
      if(!state?.spot&&!state?.seat&&!state?.candidate&&(!state?.order||state.order.phase==='idle')){
        if(state?.held?.kind==='food'||Boolean(getHeldFood())){
          return streetAction('bite');
        }
        const heldTicket=phoneEconomy?.nightMarketTickets?.[phoneEconomy.nightMarketHeldTicketId];
        if(heldTicket?.status==='picked_up'){
          return streetAction('night-eat',heldTicket.operationId);
        }
      }
    }
  }
  if(action==='reel')action=fishingInput()?.phase==='biting'?'hook':'reel-start';
  const startsFishing=['interact','charge-start','cast'].includes(action)&&
    world.getStreetPlayState?.().candidate?.interactionKind==='river-fishing';
  if(startsFishing&&(!activityAllowed('board')||activities&&!activities.canEnter('fishing')))return true;
  if(action==='exit'&&fishingPress)finishFishingPress({cancel:true});
  const acted=world.actStreetPlay?.(action,value??explicitSpotId);
  if(!acted)return action==='order-plate'||action==='order-deliver';
  if(startsFishing&&world.getStreetPlayState?.().spot?.interactionKind==='river-fishing')activities?.enter('fishing');
  syncMotionActivity();
  if(['interact','charge-start','cast','order-start','sit'].includes(action)&&auto){
    auto=false;$('auto-walk').textContent=t('沿路线前行');
  }
  clearRest();
  syncStreetPlay();
  return true;
}

function updateInteractionHint(){
  const hint=$('npc-hint');
  if(!explorationVisible()){clearRest();if(!hint.hidden)hint.hidden=true;return;}
  const street=world.getStreetPlayState?.();
  const venueHint=world.getVenueInteraction?.();
  if(street?.spot||street?.candidate||street?.seat||(venueHint&&venueHint.visible!==false)){if(!hint.hidden)hint.hidden=true;return;}
  const primaryDelivery=resolvePrimaryDeliveryInteractForCurrentFrame();
  if(primaryDelivery?.consume&&primaryDelivery.label){
    const message=primaryDelivery.label;
    if(hint.dataset.message!==(message??'')||hint.dataset.touch!==String(isMobileDevice)){
      hint.dataset.message=message;
      hint.dataset.touch=String(isMobileDevice);
      if(isMobileDevice){
        hint.replaceChildren(`${t('点击互动')} ${message}`);
      }else{
        const key=document.createElement('kbd');key.textContent='E';
        hint.replaceChildren(key,` ${message}`);
      }
    }
    if(hint.hidden)hint.hidden=false;
    return;
  }
  const npc=world.getInteractionCandidate(),candidate=npc?null:world.getPlaceInteractionCandidate();
  if(restingBenchId&&candidate?.place.id!==restingBenchId)clearRest();
  const suppressMobileFakePlaceHint=Boolean(isMobileDevice&&(candidate?.place?.kind==='metro'||candidate?.place?.kind==='foyer'));
  const action=npc?t('聊聊长沙'):suppressMobileFakePlaceHint?undefined:{metro:t('查看出入口'),foyer:t('查看出入口'),guidepost:t('查看路牌'),bench:t('小憩'),memorial:t('阅读纪念铭牌')}[candidate?.place.kind];
  const bench=candidate?.place.kind==='bench'?candidate.place:null;
  const note=bench?.proceduralPublicFurniture?` · ${bench.basis}`:bench?.estimated?t(' · 景点设施位置按地图道路边缘估算'):'';
  const message=restingBenchId?t('小憩片刻 · 移动即可起身')+note:action&&action+note;
  if(hint.dataset.message!==(message??'')||hint.dataset.touch!==String(isMobileDevice)){
    hint.dataset.message=message??'';
    hint.dataset.touch=String(isMobileDevice);
    if(restingBenchId||!action){
      hint.replaceChildren(message??'');
    }else if(isMobileDevice){
      hint.replaceChildren(`${t('点击互动')} ${message}`);
    }else{
      const key=document.createElement('kbd');key.textContent='E';
      hint.replaceChildren(key,` ${message}`);
    }
  }
  if(hint.hidden!==!message)hint.hidden=!message;
  const streetBar=$('street-life-bar');
  syncTouchInteractButton(Boolean(streetBar&&!streetBar.hidden&&$('street-life-actions')?.children?.length));
}

function reportScooterResult(task){
  return task?.then(result=>{
    if(result&&!result.ok&&result.code&&result.code!==economyCodes.DUPLICATE_SETTLEMENT&&!economyDisposed&&!document.hidden){
      toast(formatEconomyError(result.code));
    }
    return result;
  });
}

function nearVehicleShop(){
  return economyLocationContext().atDealer;
}

function dealerAtPlayer(kind,position=world?.getTravelState?.()){
  return position?world.findDealership?.(kind,position)??null:null;
}

async function dealerTransaction(kind,commit,stage=true){
  if(!world.stageDealerVehicle)return commit();
  const interior=world.getVenueInteraction?.();
  const shop=stage?(interior?.inside
    ? dealerAtPlayer(kind,venueServiceToken&&world.venueServicePosition(venueServiceToken))
    : dealerAtPlayer(kind)):null;
  if(stage&&(!shop||interior?.inside&&shop.id!==interior.venue.serviceId)||
    !stage&&!economyLocationContext().atDealer)return economyResult('dealer_required');
  const result=await commit();
  if(result?.ok&&stage&&!economyDisposed){
    await scooterSession.select(kind,{restore:true});
    const loadout=scooterSession.entitlement(kind).loadout;
    if(!world.stageDealerVehicle(shop.id,kind,loadout))toast(t('提车位暂时无法使用，请到车行后重试提车。'));
  }
  return result;
}

function openAppearanceShop(shopId=economyLocationContext().serviceShops[0]){
  if(!shopId)return false;
  showPanel('shop-panel');
  void economyUi.handleAction('open-service',shopId);
  return true;
}

async function dealerPickup(){
  if(!explorationVisible()||!nearVehicleShop()||sharedTransition||scooterSession.view().selected==='bike')return;
  if(!activityAllowed('board'))return;
  input?.clear();
  world.stopMovement();
  const result=await reportScooterResult(scooterSession.toggleVehicle());
  return afterRideToggle(result);
}

function afterRideToggle(result){
  if(result?.accepted){
    if(typeof cancelRoute==='function')cancelRoute({renderSelection:false});
    dismissDeliveryCompletedBanner();
    input?.clear();trail?.breakSegment();lastWalkPosition=null;
  }
  syncBikeControls(world.getTravelState?.()?.mobility??world.getState().mobility);
  syncMotionActivity();
  if(result?.reason==='vehicle-unavailable')toast(t('请先在车库选用这辆车'));
  return result;
}

function settleSharedScooter(ride,endedAt){
  return scooterSession.commit(store=>store.settleSharedRide({
    operationId:newEconomyOperationId(),rideId:ride.rideId,nowMs:endedAt,
  }),`shared-end:${ride.rideId}`).then(result=>{
    if(result.ok)sharedEndAt=undefined;
    return result;
  });
}

function toggleRide(mode=null,id=null){
  if(taxiPassenger||friendsPanel?.isPassenger())return;
  if(sharedTransition)return sharedTransition;
  if(activities?.getSnapshot().mode==='driver_job'||garageTransition){
    toast(t('请先结束当前活动。'));
    return;
  }
  if(world.getTravelState?.()?.mobility?.mode==='walk'&&isGaragedVehicle(world.getStreetPlayState?.().candidate?.vehicleKind)){
    return afterRideToggle({accepted:false,reason:'vehicle-unavailable'});
  }
  const mobilityMode=world.getTravelState?.()?.mobility?.mode??world.getState().mobility.mode;
  if(mobilityMode==='walk'&&!activityAllowed('board'))return;
  const tracked=route?.requestPoi;
  if(!mode&&tracked?.sharedDockTrack&&tracked.vehicleKind&&world.getSharedRideCandidate(tracked.vehicleKind,tracked.dockId)){
    mode=tracked.vehicleKind;id=tracked.dockId;
  }
  const candidate=mode?world.getSharedRideCandidate(mode,id):world.getStreetPlayState?.().candidate;
  const candidateKind=candidate
    ?(dockVehicleKind(candidate.kind)??dockVehicleKind(candidate.interactionKind)
      ??(candidate.vehicleKind==='shared-bike'||candidate.vehicleKind==='bike'?'shared-bike'
        :candidate.vehicleKind==='shared-ebike'||candidate.vehicleKind==='ebike'?'shared-ebike':null))
    :null;
  if(mode&&(!candidate?.shared||(candidateKind&&candidateKind!==mode)||mobilityMode!=='walk'))return;
  if(mobilityMode!=='walk'||!candidate?.shared){
    return afterRideToggle(world.requestBikeToggle());
  }
  mode??=candidateKind??'shared-ebike';
  id??=candidate.dockId??candidate.id;
  input?.clear();world.stopMovement();
  sharedTransition=(async()=>{
    const outstanding=phoneEconomy?.sharedRide;
    if(outstanding){
      const settled=await settleSharedScooter(outstanding,sharedEndAt??Date.now());
      if(!settled.ok){toast(formatEconomyError(settled.code));return settled;}
    }
    const ridePrep=typeof world.prepareRide==='function'
      ?world.prepareRide(candidate,{mode})
      :null;
    if(ridePrep&&ridePrep.ok===false){
      toast(t(ridePrep.message||'当前车辆周围空间不足，暂时无法上车。'),{safety:true});
      return {accepted:false,reason:ridePrep.reason||'ride-blocked'};
    }
    const start=await scooterSession.commit(store=>store.startSharedRide({
      kind:mode,operationId:newEconomyOperationId(),
    }));
    if(!start.ok){toast(formatEconomyError(start.code));return start;}
    const ride=start.snapshot.sharedRide;
    const canMount=explorationVisible()&&activityAllowed('board',false)&&Boolean(
      candidate.interactionKind==='parked-vehicle'?world.getStreetPlayState().candidate?.id===candidate.id:
        world.getSharedRideCandidate(mode,id));
    let rawMount=null;
    if(canMount){
      if(ridePrep&&typeof world.commitRide==='function'){
        rawMount=world.commitRide(ridePrep.token??ridePrep);
      }else{
        rawMount=world.requestBikeToggle();
      }
    }
    const result=rawMount?afterRideToggle(rawMount):null;
    if(!result?.accepted)await settleSharedScooter(ride,ride.startedAt);
    return result;
  })().finally(()=>{sharedTransition=undefined;});
  return sharedTransition;
}

function resolveStreetShopLowestOffer(shop,kind,pricingContext){
  if(!shop||typeof shop!=='object')return {item:null,priceYuan:null};
  let best=null;
  const consider=(name,price)=>{
    if(typeof name!=='string'||!name||!Number.isFinite(price)||price<=0)return;
    if(!best||price<best.priceYuan)best={item:name,priceYuan:price};
  };
  if(kind==='milk-tea'&&shop.drinks&&typeof _milkTeaMod?.quoteMilkTeaOrder==='function'){
    for(const [drinkId,drink] of Object.entries(shop.drinks)){
      const quote=_milkTeaMod.quoteMilkTeaOrder({drinkId,pricingContext});
      if(quote?.ok)consider(drink?.name,quote.amount);
    }
  }else if(kind==='noodle'&&_noodleShopMod?.NOODLE_MAINS&&typeof _noodleShopMod?.quoteNoodleBowl==='function'){
    for(const [mainId,main] of Object.entries(_noodleShopMod.NOODLE_MAINS)){
      const quote=_noodleShopMod.quoteNoodleBowl({shopId:shop.id,main:mainId,pricingContext});
      if(quote?.ok)consider(main?.name,quote.amount);
    }
  }else if(kind==='service'){
    const catalog=typeof _fashionBarberMod?.getShopCatalog==='function'
      ?_fashionBarberMod.getShopCatalog(shop.id)
      :(shop.id===BARBER_SHOP?.id?BARBER_SERVICES:FASHION_ITEMS);
    if(Array.isArray(catalog)){
      for(const entry of catalog)consider(entry?.name,entry?.priceYuan);
    }
  }
  return best??{item:null,priceYuan:null};
}
function streetLifeHudSnapshot(){
  const insideVenue=Boolean(world?.getVenueInteraction?.()?.inside);
  const balanceYuan=Number.isFinite(phoneEconomy?.balance)?phoneEconomy.balance:null;
  if(!world||graphicsPaused||appSuspended||insideVenue){
    return {offers:[],places:[],activeDelivery:false,insideVenue,balanceYuan};
  }
  const pos=world.getTravelState?.()??world.getState?.()??null;
  const straightDistanceM=target=>{
    const tx=Number.isFinite(target?.x)?target.x:target?.world?.x;
    const tz=Number.isFinite(target?.z)?target.z:target?.world?.z;
    if(!Number.isFinite(pos?.x)||!Number.isFinite(pos?.z)||!Number.isFinite(tx)||!Number.isFinite(tz))return null;
    return Math.hypot(pos.x-tx,pos.z-tz);
  };
  const dState=deliveryHudState();
  const activeDelivery=Boolean(dState?.run?.status==='active');
  const offers=!activeDelivery&&Array.isArray(dState?.offers)
    ?dState.offers
      .filter(offer=>offer&&(offer.routeId||offer.id)&&offer.name)
      .map(offer=>({
        id:String(offer.routeId??offer.id),
        name:String(offer.name),
        walkable:offer.walkable===true,
        ready:Boolean(offer.pickupState==='ready'||offer.canPickup===true),
        distanceM:Number.isFinite(offer.pickupDistance)?offer.pickupDistance:null,
        rewardYuan:Number.isFinite(offer.quotedReward)
          ?offer.quotedReward
          :(Number.isFinite(offer.reward)?offer.reward:null),
      }))
    :[];
  const pricingContext=typeof economyPricingContext==='function'?economyPricingContext():undefined;
  const readOnlyPlaces=(typeof getReadOnlyMapPlaces==='function'?getReadOnlyMapPlaces():[])
    .filter(p=>p&&p.id&&p.name&&!p.deliveryTargetKind);
  const places=[];
  const seenIds=new Set();
  const pushPlace=(id,name,distanceM,item=null,priceYuan=null)=>{
    if(!id||!name||seenIds.has(id))return;
    seenIds.add(id);
    places.push({
      id:String(id),
      name:String(name),
      distanceM:Number.isFinite(distanceM)?distanceM:null,
      item:typeof item==='string'&&item?item:null,
      priceYuan:Number.isFinite(priceYuan)&&priceYuan>0?priceYuan:null,
    });
  };
  const addCatalogShops=(shops,kind)=>{
    if(!Array.isArray(shops))return;
    for(const shop of shops){
      if(!shop?.id||!shop?.name)continue;
      const {item,priceYuan}=resolveStreetShopLowestOffer(shop,kind,pricingContext);
      pushPlace(shop.id,shop.name,straightDistanceM(shop),item,priceYuan);
    }
  };
  addCatalogShops(MILK_TEA_BRANDS,'milk-tea');
  addCatalogShops(NOODLE_SHOPS,'noodle');
  addCatalogShops(SERVICE_SHOPS,'service');
  const nearbyLimit=12;
  const nearbyWithDist=[];
  const nearbyNoCoord=[];
  for(const place of readOnlyPlaces){
    if(seenIds.has(place.id))continue;
    const dist=straightDistanceM(place);
    if(Number.isFinite(dist))nearbyWithDist.push({place,dist});
    else nearbyNoCoord.push({place,dist:null});
  }
  nearbyWithDist.sort((a,b)=>a.dist-b.dist);
  const selectedNearby=nearbyWithDist.length>=nearbyLimit
    ?nearbyWithDist.slice(0,nearbyLimit)
    :[...nearbyWithDist,...nearbyNoCoord.slice(0,nearbyLimit-nearbyWithDist.length)];
  for(const {place,dist} of selectedNearby){
    pushPlace(place.id,place.name,dist,null,null);
  }
  return {offers,places,activeDelivery,insideVenue,balanceYuan};
}
function openStreetLifeDetail(kind,id){
  const refreshHud=()=>{
    try{hud?.update?.(world?.getState?.());}catch{}
  };
  if(typeof id!=='string'||!id){
    refreshHud();
    return {ok:false,kind,id:id??null,expired:true,refreshed:true};
  }
  if(kind==='work'||kind==='offer'){
    const latest=streetLifeHudSnapshot();
    const matched=latest.offers.find(offer=>offer.id===id);
    if(!matched){
      refreshHud();
      return {ok:false,kind:'work',id,expired:true,refreshed:true};
    }
    const shell=$('smartphone-shell');
    const toggle=$('phone-toggle');
    if(phoneOS&&shell){
      if(!shell.open&&typeof toggle?.click==='function')toggle.click();
      if(shell.open){
        const deliveryBtn=shell.querySelector?.('[data-phone-app="delivery"]')
          ??(typeof document!=='undefined'?document.querySelector?.('[data-phone-app="delivery"]'):null);
        if(typeof deliveryBtn?.click==='function'){
          deliveryBtn.click();
        }else if(typeof shell.dispatchEvent==='function'&&typeof CustomEvent==='function'){
          shell.dispatchEvent(new CustomEvent('phone-app-open',{
            bubbles:true,
            cancelable:true,
            detail:{
              appId:'delivery',
              closePhone:()=>shell.close?.(),
              content:$('phone-app-content'),
            },
          }));
        }else{
          phoneOS.openApp('delivery');
          syncPhoneApps?.(true);
        }
        return {ok:true,kind:'work',id,opened:'phone-delivery'};
      }
    }
    mapCategoryFilter='work';
    selectedPoi=null;
    selectedMetro=null;
    if(visible('map-panel'))renderPoiList();
    else void openMap(null);
    return {ok:true,kind:'work',id,opened:'map-work-list'};
  }
  if(kind==='place'){
    const readOnlyPlaces=(typeof getReadOnlyMapPlaces==='function'?getReadOnlyMapPlaces():[])
      .filter(p=>p&&p.id&&!p.deliveryTargetKind);
    let targetPlace=readOnlyPlaces.find(p=>p.id===id)||null;
    if(!targetPlace){
      const allShops=[...(MILK_TEA_BRANDS??[]),...(NOODLE_SHOPS??[]),...(SERVICE_SHOPS??[])];
      const shop=allShops.find(s=>s?.id===id)||null;
      if(shop){
        const isMilkTea=Boolean(MILK_TEA_BRANDS?.includes(shop));
        const isNoodle=Boolean(NOODLE_SHOPS?.includes(shop));
        targetPlace={
          id:shop.id,
          name:shop.name,
          district:shop.district||'长沙城区',
          category:isMilkTea?'奶茶饮品':(isNoodle?'长沙米粉':'街头服务'),
          mapCategory:isMilkTea||isNoodle?'food':'shop',
          serviceNote:isMilkTea
            ?`${shop.name}，到店可点选现制饮品。`
            :(isNoodle?`${shop.name}，到店可现煮米粉与配菜。`:`${shop.name}，到店可消费造型或服饰服务。`),
          streetAnchor:true,
          world:Number.isFinite(shop.x)&&Number.isFinite(shop.z)?{x:shop.x,z:shop.z}:undefined,
          interactionRadius:shop.radiusMeters??5,
          sourceIds:[],
        };
      }
    }
    if(!targetPlace){
      refreshHud();
      return {ok:false,kind:'place',id,expired:true,refreshed:true};
    }
    selectedMetro=null;
    selectedPoi=targetPlace;
    if(visible('map-panel'))selectPoi(targetPlace);
    else void openMap(null);
    return {ok:true,kind:'place',id,opened:'place-detail'};
  }
  refreshHud();
  return {ok:false,kind,id,expired:true,refreshed:true};
}
function deliveryHudState({map=false}={}){
  if(!scooterSession||(!map&&!explorationVisible())||graphicsPaused||appSuspended)return null;
  if(world?.getVenueInteraction?.()?.inside)return null;
  syncDeliveryCompletedExpiry();
  const {run,available,canComplete,advancePending}=scooterSession.view();
  const position=world.getTravelState?.()??world.getState();
  const loading=Boolean(available&&!_deliveryMod);
  if(loading)loadGameplayModules();
  if(run?.status==='active')locatedDeliveryRouteId=null;
  const pricingContext=economyPricingContext();
  const offers=available?DELIVERY_INTERACTION_ROUTES.map(item=>{
    const pickupDistance=Number.isFinite(position?.x)&&Number.isFinite(position?.z)
      ?Math.hypot(position.x-item.pickup.x,position.z-item.pickup.z):null;
    const canPickup=_deliveryMod?Boolean(_deliveryMod.qualifyDeliveryPickup(item,position,'pickup-check')):false;
    const pickupState=loading?'loading':canPickup?'ready':'far';
    const quotedReward=quoteDeliveryRoute(item,{cargoTier:'single',pricingContext})?.reward??item.reward;
    return {...item,quotedReward,pickupDistance,canPickup,pickupState};
  }).sort((a,b)=>(a.pickupDistance??Infinity)-(b.pickupDistance??Infinity)):[];
  const navSnap=navigationFocus.snapshot();
  const targetSnapshot=resolveDeliveryTargetSnapshot({
    run,
    locatedRouteId:run?.status==='active'?null:locatedDeliveryRouteId,
  });
  return {
    run,offers,loading,
    route:run?.status==='active'?resolveDeliveryRouteForRun(run.routeId,run):null,
    locatedRouteId:run?.status==='active'?null:locatedDeliveryRouteId,
    canComplete,advancePending,
    targetSnapshot,
    navigationSuppressed:navSnap.deliverySuppressed,
    activeNavSource:navSnap.activeSource,
    ...deliveryFeedback,
  };
}

async function deliveryAction(action,value,{fromMap=false}={}){
  if(action==='resume-nav'){
    navigationFocus.resumeDelivery();
    suppressNonDeliveryRouteForDeliveryFocus();
    hud?.update?.(world.getState());
    hud?.syncRideHud?.({...world?.getTravelState?.(),photoMode:!explorationVisible()});
    return {ok:true,action:'resume-nav'};
  }
  if(action==='locate'){
    const delRoute=resolveDeliveryRouteForRun(value);
    if(!delRoute)return economyResult(economyCodes.UNKNOWN_DELIVERY_ROUTE);
    dismissDeliveryCompletedBanner();
    deliveryNavGen+=1;
    locatedDeliveryRouteId=delRoute.routeId;
    const snap=resolveDeliveryTargetSnapshot({locatedRouteId:delRoute.routeId});
    const position=world.getTravelState?.()??world.getState();
    const dist=Number.isFinite(position?.x)&&Number.isFinite(position?.z)
      ?Math.round(Math.hypot(position.x-delRoute.pickup.x,position.z-delRoute.pickup.z)):null;
    const notice=dist!==null
      ?message`已定位${t(delRoute.name)}取货点（直线 ${dist} 米），抵达后可接单。`
      :message`已定位${t(delRoute.name)}取货点，抵达后可接单。`;
    deliveryFeedback={notice};
    if(!economyDisposed&&!document.hidden)toast(notice);
    if(snap){
      clearDeliveryAutoAdvance(); // Navigation never accepts an order on arrival.
      void planDeliveryTargetSnapshot(snap,{walk:true,fromMap});
    }else{
      navigationFocus.selectDelivery({kind:'pickup',routeId:delRoute.routeId,name:delRoute.name});
      suppressNonDeliveryRouteForDeliveryFocus();
    }
    hud?.update?.(world.getState());
    hud?.syncRideHud?.({...position,photoMode:!explorationVisible()});
    return {ok:true,action:'locate',routeId:delRoute.routeId,targetSnapshot:snap};
  }
  if(action==='clear-locate'){
    cleanupDeliveryNavigation({routeId:locatedDeliveryRouteId,reason:'cancelled',clearBanner:true});
    return {ok:true,action:'clear-locate'};
  }
  if(action==='begin'||action==='cancel')dismissDeliveryCompletedBanner();
  const command=action==='complete'?'delivery-action':`delivery-${action}`;
  const result=await handleAction(command,value);
  if(result?.ok){
    if(action==='begin'){
      deliveryNavGen+=1;
      locatedDeliveryRouteId=null;
      const activeRun=scooterSession?.view?.()?.run??null;
      taxiDefaultDeliveryRunId=activeRun?.runId??value;
      const delRoute=resolveDeliveryRouteForRun(value,activeRun);
      const snap=resolveDeliveryTargetSnapshot({
        run:activeRun?.status==='active'?activeRun:{status:'active',runId:taxiDefaultDeliveryRunId,routeId:value,routeVersion:delRoute?.version,nextCheckpoint:0},
      });
      const notice=delRoute?message`已接单：${t(delRoute.name)}，按指引前往配送。`:t('已接单，按指引前往配送。');
      deliveryFeedback={notice};
      if(!economyDisposed&&!document.hidden)toast(notice);
      if(snap){
        deliveryAutoAdvance={kind:'active',routeId:snap.routeId,runId:snap.runId,triggered:false};
        void planDeliveryTargetSnapshot(snap,{walk:true});
      }else{
        navigationFocus.selectDelivery({kind:'active',routeId:value,name:delRoute?.name??value});
        suppressNonDeliveryRouteForDeliveryFocus();
      }
    }else if(action==='cancel'){
      const cancelRouteId=activeDeliveryNavBinding?.routeId??scooterSession?.view?.()?.run?.routeId??null;
      getDeliveryRunCleaner()?.cleanupRun(value,{
        activeRouteRunId:route?.requestPoi?.runId??route?.requestPoi?.routeId??null,
        taxiDefaultRunId:taxiDefaultDeliveryRunId,
        clearRoute:()=>{},
        clearBlocked:()=>{world?.clearBlockedState?.();},
        clearFeedback:()=>{},
        resetTaxiDefault:()=>{taxiDefaultDeliveryRunId=null;},
      });
      cleanupDeliveryNavigation({runId:value,routeId:cancelRouteId,reason:'cancelled',clearBanner:true});
    }else if(action==='complete'){
      const doneRunId=value??activeDeliveryNavBinding?.runId??null;
      const doneRouteId=activeDeliveryNavBinding?.routeId??null;
      cleanupDeliveryNavigation({runId:doneRunId,routeId:doneRouteId,reason:'completed',clearBanner:false});
    }else if(result.effects?.every(effect=>effect.type!=='reward-settled')){
      deliveryFeedback=undefined;
    }
  }else if(result&&result.code!==economyCodes.DUPLICATE_SETTLEMENT){
    if(action==='complete'&&deliveryAutoAdvance?.kind==='active')deliveryAutoAdvance.triggered=false;
    deliveryFeedback={errorCode:result.code};
    if(result.code==='activity_busy'&&!economyDisposed&&!document.hidden)toast(formatEconomyError(result.code));
  }else if(!result){
    if(action==='complete'&&deliveryAutoAdvance?.kind==='active')deliveryAutoAdvance.triggered=false;
    const notice=t('当前暂时无法接单，请返回街道后重试。');
    deliveryFeedback={notice};
    if(!economyDisposed&&!document.hidden)toast(notice);
  }
  hud?.update?.(world.getState());
  hud?.syncRideHud?.({...world?.getTravelState?.(),photoMode:!explorationVisible()});
  return result;
}

// Legacy VM integrations strip static imports before evaluating the app.
const soloRideChallenge=typeof createSoloRideChallenge==='function'?createSoloRideChallenge():null;
let soloRideChallengeBar=null,soloRideChallengeText=null,soloRideChallengeRouteBtn=null,soloRideChallengeStartBtn=null;

function isMultiplayerRideChallengeActive(){
  const view=scooterSession?.view?.();
  return Boolean(view&&(view.challenge||view.inviting));
}

function soloRideOverlayBlocked(){
  // phoneOS persists after collapse. The shell tracks actual visibility.
  return Boolean(session.panel||session.photography||$('smartphone-shell')?.open||
    emoteWheel?.isOpen?.()||visible('confirm-dialog')||visible('postcard-lightbox'));
}

function ensureSoloRideChallengeBar(){
  if(!soloRideChallenge)return null;
  if(soloRideChallengeBar)return soloRideChallengeBar;
  if(typeof document==='undefined')return null;
  const host=document.querySelector('.ride-hud');
  if(!host)return null;
  const bar=document.createElement('section');
  bar.id='solo-ride-challenge-bar';
  bar.className='ride-hud-card';
  bar.setAttribute('aria-label',localizedText({zh:'单人环形骑行挑战',en:'Solo Loop Ride Challenge'}));
  bar.hidden=true;
  const row=document.createElement('div');
  row.className='ride-hud-row';
  const text=document.createElement('span');
  text.id='solo-ride-challenge-text';
  text.setAttribute('role','status');
  const routeBtn=document.createElement('button');
  routeBtn.id='solo-ride-challenge-route';
  routeBtn.type='button';
  routeBtn.addEventListener('click',()=>handleAction('solo-ride-route'));
  const startBtn=document.createElement('button');
  startBtn.id='solo-ride-challenge-start';
  startBtn.type='button';
  startBtn.addEventListener('click',()=>handleAction('solo-ride-start'));
  row.append(text,routeBtn,startBtn);
  bar.append(row);
  const rideChallengeCard=$('ride-challenge');
  if(rideChallengeCard&&rideChallengeCard.parentElement===host){
    rideChallengeCard.insertAdjacentElement('afterend',bar);
  }else{
    host.append(bar);
  }
  const actionBtn=$('ride-challenge-action');
  if(actionBtn&&!actionBtn.dataset.soloRideDismissBound){
    actionBtn.dataset.soloRideDismissBound='true';
    actionBtn.addEventListener('click',()=>{
      if(!isMultiplayerRideChallengeActive()&&!soloRideOverlayBlocked()&&soloRideChallenge.getState()?.status==='finished'){
        soloRideChallenge.leave();
        syncSoloRideChallengeBar();
      }
    });
  }
  soloRideChallengeBar=bar;
  soloRideChallengeText=text;
  soloRideChallengeRouteBtn=routeBtn;
  soloRideChallengeStartBtn=startBtn;
  if(globalThis.window){
    globalThis.window.__soloRideChallenge={
      getState:()=>soloRideChallenge.getState(),
      getHudChallenge:()=>soloRideChallenge.getHudChallenge(),
      listRoutes:()=>soloRideChallenge.listRoutes(),
      start:routeId=>startSoloRideChallenge(routeId),
      cycleRoute:()=>handleAction('solo-ride-route'),
      leave:()=>handleAction('ride-leave'),
    };
  }
  return bar;
}

function syncSoloRideChallengeBar(travelState=world?.getTravelState?.()){
  const bar=ensureSoloRideChallengeBar();
  if(!bar)return;
  const foreground=session.started&&explorationVisible()&&!appSuspended&&!graphicsPaused&&!soloRideOverlayBlocked();
  const multiplayerActive=isMultiplayerRideChallengeActive();
  if(!foreground||multiplayerActive||!soloRideChallenge.listRoutes().length){
    if(!bar.hidden)bar.hidden=true;
    return;
  }
  const activeState=soloRideChallenge.getState();
  const insideVenue=Boolean(world?.getVenueInteraction?.()?.inside);
  const inTransit=Boolean(travelState?.inTransit||activities?.getSnapshot?.()?.mode==='transit');
  const eligibility=resolveSoloRideEligibility({travelState,insideVenue,inTransit});
  if(!activeState&&!eligibility.ok){
    if(!bar.hidden)bar.hidden=true;
    return;
  }
  if(!activeState&&travelState){
    soloRideChallenge.pickNearestRoute(travelState);
  }
  const selectedRoute=soloRideChallenge.getSelectedRoute();
  const locale=getLocale();
  const text=formatSoloRideTelemetry({
    state:activeState,
    selectedRoute,
    playerPos:travelState,
    locale,
    translate:t,
  });
  if(soloRideChallengeText.textContent!==text)soloRideChallengeText.textContent=text;
  const showControls=!activeState||activeState.status==='finished';
  soloRideChallengeRouteBtn.hidden=!showControls||soloRideChallenge.listRoutes().length<2;
  soloRideChallengeStartBtn.hidden=!showControls;
  if(showControls){
    const routeLabel=localizedText({zh:'换线',en:'Route'});
    const startLabel=activeState?.status==='finished'
      ?localizedText({zh:'再来一圈',en:'Race Again'})
      :localizedText({zh:'开始环形挑战',en:'Start Loop'});
    if(soloRideChallengeRouteBtn.textContent!==routeLabel)soloRideChallengeRouteBtn.textContent=routeLabel;
    if(soloRideChallengeStartBtn.textContent!==startLabel)soloRideChallengeStartBtn.textContent=startLabel;
  }
  bar.hidden=false;
}

function startSoloRideChallenge(routeId=null){
  if(!soloRideChallenge)return {ok:false,reason:'unavailable'};
  if(isMultiplayerRideChallengeActive())return {ok:false,reason:'multiplayer-active'};
  if(soloRideOverlayBlocked())return {ok:false,reason:'overlay-blocked'};
  if(DELIVERY_INTERACTION_ROUTES.length&&!soloRideChallenge.listRoutes().length){
    soloRideChallenge.setDeliveryRoutes(DELIVERY_INTERACTION_ROUTES);
  }
  const travelState=world?.getTravelState?.()??null;
  const insideVenue=Boolean(world?.getVenueInteraction?.()?.inside);
  const inTransit=Boolean(travelState?.inTransit||activities?.getSnapshot?.()?.mode==='transit');
  const result=soloRideChallenge.start({routeId,travelState,insideVenue,inTransit,atMs:performance.now()});
  if(!result.ok){
    const msg=result.reason==='no-routes'||result.reason==='invalid-route'
      ?localizedText({zh:'当前暂无可用环形路线',en:'No loop routes available right now'})
      :localizedText({zh:SOLO_RIDE_REQUIRE_VEHICLE_ZH,en:SOLO_RIDE_REQUIRE_VEHICLE_EN});
    toast(msg,{durationMs:2600});
    syncSoloRideChallengeBar(travelState);
    return result;
  }
  syncSoloRideChallengeBar(travelState);
  hud?.syncRideHud?.({...travelState,photoMode:!explorationVisible()});
  if(result.startedImmediately){
    toast(localizedText({zh:`已开表：${t(result.state.routeName)}（共 ${result.state.laps} 圈）`,en:`Timer started: ${t(result.state.routeName)} (${result.state.laps} laps)`}),{durationMs:2400});
  }else{
    toast(localizedText({zh:`已开启环形挑战：骑到「${t(result.state.routeName)}」起点自动开表`,en:`Loop armed: ride to ${t(result.state.routeName)} start gate`}),{durationMs:2600});
  }
  return result;
}

function stepSoloRideChallenge(nowMs){
  if(!soloRideChallenge)return;
  const travelState=world?.getTravelState?.()??null;
  if(isMultiplayerRideChallengeActive()){
    if(soloRideChallenge.isActive())soloRideChallenge.leave();
    syncSoloRideChallengeBar(travelState);
    return;
  }
  const paused=!session.started||!explorationVisible()||appSuspended||graphicsPaused||soloRideOverlayBlocked();
  const insideVenue=Boolean(world?.getVenueInteraction?.()?.inside);
  const inTransit=Boolean(travelState?.inTransit||activities?.getSnapshot?.()?.mode==='transit');
  if(soloRideChallenge.isActive()){
    const stepRes=soloRideChallenge.step({travelState,paused,insideVenue,inTransit,atMs:nowMs});
    if(stepRes.changed){
      if(stepRes.event==='dismounted'){
        toast(localizedText({zh:'已下车，单人环形挑战已结束',en:'Dismounted; solo loop challenge ended'}),{durationMs:2200});
      }else if(stepRes.event==='race-started'){
        toast(localizedText({zh:`已通过起点：${t(stepRes.state.routeName)} 开表！`,en:`Start gate cleared: ${t(stepRes.state.routeName)}! Go!`}),{durationMs:2000});
      }else if(stepRes.event==='lap'){
        const lapSec=(stepRes.completedLapMs/1000).toFixed(2);
        toast(localizedText({zh:`完成第 ${stepRes.split.lap} 圈（${lapSec} 秒）`,en:`Lap ${stepRes.split.lap} complete (${lapSec}s)`}),{durationMs:2000});
      }else if(stepRes.event==='finished'){
        const totalSec=(stepRes.totalTimeMs/1000).toFixed(2);
        toast(localizedText({zh:`环形挑战完赛：${t(stepRes.state.routeName)} · ${totalSec} 秒`,en:`Loop finished: ${t(stepRes.state.routeName)} · ${totalSec}s`}),{durationMs:3200});
      }
    }
  }
  syncSoloRideChallengeBar(travelState);
}

function rideChallengeHudState(){
  if(!explorationVisible()||appSuspended||graphicsPaused)return null;
  const view=scooterSession?.view();
  if(view&&(view.challenge||view.inviting))return {...view.challenge,inviting:view.inviting,ride:scooterSession.ride()};
  return !soloRideChallenge||soloRideOverlayBlocked()?null:soloRideChallenge.getHudChallenge();
}

function formatRecoveryReason(reason){
  const map={
    'inside-venue':'当前在室内场所中，请先离开场所后再使用脱困。',
    'riding-vehicle':'当前正在骑行或乘车中，请先下车后再使用脱困。',
    'transaction-active':'当前正在对话或交易中，请先结束后再使用脱困。',
    'activity-active':'当前正在进行街头活动，请先结束后再使用脱困。',
    'photo-mode':'当前处于拍照模式，请先返回街头后再使用脱困。',
    'no-safe-spot-nearby':'附近 18 米内暂未找到安全落脚点，请尝试调整方向。',
    'world-not-ready':'世界尚未就绪，暂无法执行脱困。',
  };
  return t(map[reason]||'暂时无法执行脱困，请稍后再试。');
}

function triggerNearbyRecovery({closeOrigin=null,statusEl=null}={}){
  if(world?.getVenueInteraction?.()?.inside){
    return exitCurrentVenue({explicit:true,source:'recovery',closeOrigin,statusEl});
  }
  if(typeof world?.recoverNearby!=='function'){
    const msg=t('世界尚未就绪，暂无法执行脱困。');
    if(statusEl){statusEl.textContent=msg;statusEl.hidden=false;}
    toast(msg,{safety:true});
    return {ok:false,reason:'world-not-ready'};
  }
  const result=world.recoverNearby();
  if(result?.ok){
    auto=false;
    let msg;
    if(result.reason==='already-safe'){
      msg=t('当前位置已处于开阔安全处，无需脱困。');
    }else{
      const meters=Number.isFinite(result.movedMeters)&&result.movedMeters>=0.2?Math.round(result.movedMeters*10)/10:0;
      msg=meters>0
        ?localizedText({zh:`已脱离卡点，移动 ${meters} 米至附近安全位置。`,en:`Recovered to nearby safe ground (${meters} m).`})
        :t('已脱离卡点，移动至附近安全位置。');
    }
    if(statusEl){statusEl.textContent=msg;statusEl.hidden=false;}
    closeOrigin?.();
    toast(msg);
    hud?.update?.(world.getState());
    return result;
  }
  const msg=formatRecoveryReason(result?.reason);
  if(statusEl){statusEl.textContent=msg;statusEl.hidden=false;}
  toast(msg,{safety:true});
  return result??{ok:false,reason:'unknown'};
}

function tryPrimaryDeliveryInteract(){
  const queue=ensureDeliveryInteractQueue();
  if(queue){
    const res=queue.trigger();
    const latest=queue.getLogs().at(-1);
    if(latest)recordDeliveryInteractLog(latest);
    return Boolean(res?.consumed);
  }
  const resolved=resolvePrimaryDeliveryInteractForCurrentFrame();
  if(!resolved?.consume){
    recordDeliveryInteractLog({
      loading:Boolean(!_deliveryMod),runId:scooterSession?.view?.()?.run?.runId??null,
      routeId:null,locatedRouteId:locatedDeliveryRouteId,distance:null,
      action:'pass-through',reason:'no-eligible-delivery-interact',atMs:monotonicNowMs(),
    });
    return false;
  }
  recordDeliveryInteractLog(resolved);
  if(resolved.action==='complete'){
    void deliveryAction('complete',resolved.runId);
    return true;
  }
  if(resolved.action==='begin'){
    void deliveryAction('begin',resolved.routeId);
    return true;
  }
  if(resolved.action==='begin-loading'){
    const targetRouteId=resolved.routeId;
    const notice=t('配送模块加载中，就绪后自动确认取货…');
    deliveryFeedback={notice};
    if(!economyDisposed&&!document.hidden)toast(notice);
    void loadGameplayModules().then(()=>{
      const recheck=resolvePrimaryDeliveryInteractForCurrentFrame();
      if(recheck?.action==='begin'&&recheck.routeId===targetRouteId){
        recordDeliveryInteractLog({...recheck,reason:'post-load-reverified-begin'});
        void deliveryAction('begin',targetRouteId);
      }else{
        recordDeliveryInteractLog({
          loading:Boolean(!_deliveryMod),runId:scooterSession?.view?.()?.run?.runId??null,
          routeId:targetRouteId,locatedRouteId:locatedDeliveryRouteId,distance:recheck?.distance??null,
          action:'begin-aborted',reason:'post-load-out-of-range-or-unready',atMs:monotonicNowMs(),
        });
      }
    });
    return true;
  }
  return false;
}

function handleAction(action,value){
  if(action==='back'){
    if(typeof document!=='undefined'&&document.pointerLockElement){
      try{document.exitPointerLock();}catch{}
      return;
    }
    if(emoteWheel?.isOpen?.()){emoteWheel.close({cancelled:true});return;}
    if(visible('confirm-dialog')){settleConfirmDialog(false);return;}
    if(visible('postcard-lightbox')){closePostcardLightbox();return;}
    if($('smartphone-shell')?.open){overlays?.close?.('smartphone-shell');$('smartphone-shell').close();clearToast();syncModalOverlay();return;}
    if(session.panel){dismissPanel();return;}
    if(expansionPanels?.isOpen?.()){expansionPanels.close();return;}
    if($('time-easter-egg')&&!$('time-easter-egg').hidden){hideTimeEasterEgg();return;}
    if($('tools-menu')?.open){closeToolsMenu();$('tools-menu-toggle').focus();return;}
    if(currentCompletion){dismissCompletion();return;}
    if(streetAction('exit'))return;
    if(session.photography){release();exitPhoto();return;}
    if(typeof canResumeExploration==='function'&&canResumeExploration()&&
        typeof showPanel==='function')showPanel('settings-panel',$('world'));
    return;
  }
  if(!session.started)return;
  if(['vehicle-select','vehicle-equip','vehicle-trade-in'].includes(action)&&!activityAllowed('swap_vehicle'))return economyResult('activity_busy');
  if(action==='vehicle-select')return reportScooterResult(scooterSession?.select(value));
  if(action==='vehicle-equip')return reportScooterResult(scooterSession?.writeVehicle('equipVehiclePart',{sku:value}));
  if(action==='vehicle-test-drive')return dealerTransaction(value.vehicleId,()=>scooterSession?.startTestDrive(value));
  if(action==='vehicle-rent')return dealerTransaction(value.vehicleId,()=>scooterSession?.rentVehicle(value));
  if(action==='vehicle-trade-in')return scooterSession?.tradeInVehicle(value);
  if(action==='ride-invite'){
    const sent=scooterSession?.challengeAction('invite',value);
    if(!sent)toast(localizedText({zh:'比拼邀请暂未送达。',en:'The race invitation could not be sent.'}),{safety:true});
    return sent;
  }
  if(action==='ride-reply'&&(!session.panel||session.panel==='friends-panel')){
    return scooterSession?.challengeAction('reply',{accepted:value});
  }
  if(action==='sound'){
    if(audioControls){void audioControls.toggle({gesture:true});}
    else if(typeof audio?.toggleSound==='function'){
      const pending=audio.toggleSound({gesture:true});
      if(typeof saveAudioPreferences==='function')saveAudioPreferences();
      if(typeof syncAudioSettings==='function'){
        syncAudioSettings();
        void pending.then(syncAudioSettings,syncAudioSettings);
      }
    }
    return;
  }
  if(action==='phone'){
    clearToast();
    const shell=$('smartphone-shell');
    if(!shell)return;
    if(shell.open){shell.close();return;}
    if(session.panel)closePanels();
    $('phone-toggle')?.click();
    return;
  }
  const panels={map:'map',album:'album',journey:'journey',guide:'guide',tasks:'tasks',help:'help',inventory:'inventory'};
  if(panels[action]){
    const id=panels[action]+'-panel';if(session.panel===id){closePanels();return;}
    if(action==='map')openMap();else if(action==='album')openAlbum();else showPanel(id);return;
  }
  if(session.panel)return;
  if(friendsPanel?.isPassenger()){
    if(action==='interact'||action==='bike')return friendsPanel.alight();
    return;
  }
  if(action==='interact'&&explorationVisible()){
    if(taxiPassenger)return taxiAction('taxi-exit');
    if((world.getTravelState?.()?.mobility?.mode??world.getState().mobility.mode)!=='walk')return toggleRide();
    const primary=verifyInteraction(lastUnifiedInteractionFrame?.primary);
    if(!primary){
      const reason=lastInteractionResolution?.reason;
      if(isModalOrShopOpen()||(reason&&reason!=='no-primary'&&reason!=='missing-frame'))return;
    }else{
      if(primary.kind==='delivery')return tryPrimaryDeliveryInteract();
      if(primary.action.startsWith('venue-')){
        const portalId=typeof primary.value==='string'&&primary.value?primary.value:(typeof primary.portalId==='string'&&primary.portalId?primary.portalId:null);
        return streetAction('interact',portalId);
      }
      if(primary.action==='taxi-board'){
        if(activityAllowed('board',false)&&taxiAction('taxi-board'))dismissDeliveryCompletedBanner();
        return;
      }
      if(primary.action==='vehicle-scan')return toggleRide();
      if(primary.action==='street-interact'||primary.action.startsWith('fishing-'))return streetAction('interact',undefined,true,primary?.spotId??null);
    }
  }
  if(taxiPassenger)return;
  if(action==='delivery-begin'){
    if(activities?.getSnapshot().mode==='driver_job')return economyResult('activity_busy');
    return reportScooterResult(scooterSession?.beginDelivery(value));
  }
  if(['delivery-cancel','delivery-retry','delivery-action'].includes(action)){
    const currentRun=scooterSession?.view?.()?.run??null;
    if(value&&value!==currentRun?.runId)return economyResult(economyCodes.NO_ACTIVE_DELIVERY);
    const runId=value??currentRun?.runId??null;
    const routeId=currentRun?.routeId??activeDeliveryNavBinding?.routeId??null;
    const task=action==='delivery-cancel'?scooterSession?.cancelDelivery():action==='delivery-retry'?
      scooterSession?.advanceDelivery({retry:true}):scooterSession?.completeDelivery();
    return Promise.resolve(reportScooterResult(task)).then(res=>{
      if(res?.ok&&(action==='delivery-action'||action==='delivery-cancel')){
        cleanupDeliveryNavigation({
          runId,routeId,
          reason:action==='delivery-cancel'?'cancelled':'completed',
          clearBanner:action==='delivery-cancel',
        });
      }
      return res;
    });
  }
  if(action==='ride-leave'){
    if(isMultiplayerRideChallengeActive())return scooterSession?.challengeAction('leave');
    if(soloRideChallenge?.isActive()){
      if(soloRideOverlayBlocked())return;
      soloRideChallenge.leave();
      syncSoloRideChallengeBar();
      hud?.syncRideHud?.({...world?.getTravelState?.(),photoMode:!explorationVisible()});
      return true;
    }
    return scooterSession?.challengeAction('leave');
  }
  if(action==='solo-ride-start')return startSoloRideChallenge(value);
  if(action==='solo-ride-route'){
    if(!soloRideChallenge||isMultiplayerRideChallengeActive()||soloRideOverlayBlocked())return null;
    const next=soloRideChallenge.cycleRoute(1);
    syncSoloRideChallengeBar();
    return next;
  }
  if(action==='bike'||action==='bell'){
    if(!explorationVisible())return;
    if(action==='bell'){
      if(world.ringBikeBell()){
        const ride=scooterSession?.ride();
        audio?.ringBikeBell(ride?.horn??null);scooterSession?.sendHorn(ride);
      }
      return;
    }
    if(restingBenchId){clearRest();return;}
    if((world.getTravelState?.()?.mobility?.mode??world.getState().mobility.mode)==='walk'&&!activityAllowed('board'))return;
    streetAction('exit');
    return toggleRide();
  }
  if(action==='camera'){session.photography?exitPhoto():enterPhoto();return;}
  if(action==='view'){
    if(session.photography){const views=['first','third','selfie'];const view=views[(views.indexOf($('photo-view').value)+1)%views.length];$('photo-view').value=view;world.setPhotoView(view);}
    else $('view-button').click();return;
  }
  if(action==='shutter'&&session.photography){takePhoto();return;}
  if(action==='interact'&&explorationVisible()){
    if((world.getTravelState?.()?.mobility?.mode??world.getState().mobility.mode)!=='walk')return toggleRide();
    const result=world.interact({touch:isMobileDevice});
    if(result?.found){clearRest();openNpc(result);return;}
    const candidate=result?.placeCandidate??world.getPlaceInteractionCandidate();
    if(candidate){openPlace(candidate);return;}
    const rawMsg=result?.message
      ? (isMobileDevice?String(result.message).replace(/再按\s*E\s*/g,'点击互动').replace(/按\s*E\s*/g,'点击互动'):String(result.message))
      : (typeof describeNearestInteractableHint==='function'
        ? describeNearestInteractableHint({
          player:world.getTravelState?.()??world.getState?.(),
          npcs:world.getNpcStates?.()??[],
          places:pois,
          touch:isMobileDevice,
          locale:getLocale(),
          translate:t,
        })
        : '');
    const localizedMsg=rawMsg&&typeof describeNearestInteractableHint?.localize==='function'
      ? describeNearestInteractableHint.localize(rawMsg,{locale:getLocale(),translate:t})
      : rawMsg;
    toast(localizedMsg||t('附近暂无可互动对象。'),{durationMs:2600});
  }
}
function syncBikeControls(mobility){
  if(!mobility)return;
  const riding=mobility.mode!=='walk', button=$('bike-button');
  if(button.getAttribute?.('aria-pressed')!==String(riding))button.setAttribute('aria-pressed',String(riding));
  const label=button.querySelector('span'),text=riding?t('下车'):t('骑行');
  if(label.textContent!==text)label.textContent=text;
  const touchBike=$('touch-bike'), touchLabel=riding?t('刹停下车'):t('骑行');
  if(touchBike.textContent!==touchLabel){
    touchBike.textContent=touchLabel;
    touchBike.setAttribute('aria-pressed',String(riding));
  }
  const disabled=mobility.mode!=='ride';
  if($('bell-button').disabled!==disabled)$('bell-button').disabled=disabled;
  const hint=$('bike-status'), message=riding?
    (mobility.stopReason==='chunk-loading'?t('前方地面正在加载'):
      mobility.stopReason==='chunk-unavailable'?t('前方地图暂不可用，已安全停车'):
      mobility.stopReason==='missing-chunk'?t('前方地图未开放'):
      mobility.stopReason==='dismount'?t('正在停车'):
      mobility.stopReason==='no-dismount'?t('这里没有安全落脚点'):
      Math.round(mobility.speed*3.6)+' km/h'):'';
  if(hint.textContent!==message)hint.textContent=message;
  if(hint.hidden!==!message)hint.hidden=!message;
}
function syncDirectionDHud(){
  const hud=$('driver-job-hud');
  if(!hud)return;
  const active=activities?.getSnapshot().mode==='driver_job';
  const line=active&&explorationVisible()&&!$('smartphone-shell')?.open
    ?driverJobLine(driverSession?.snapshot(),world.getTravelState()):'';
  if(hud.textContent!==line)hud.textContent=line;
  if(hud.hidden!==!line)hud.hidden=!line;
}

function syncPrivateGarage(){
  if(!phoneEconomy||!session.started)return;
  const {homes,vehicleLocations,homeSpawnId,lastSeenMs}=phoneEconomy;
  const now=Math.max(Date.now(),lastSeenMs??0);
  const activeHomes=Object.values(HOUSING_CATALOG).filter(({id})=>
    homes[id]?.owned||homes[id]?.lease?.expiresAt>now&&!homes[id].lease.endedAt);
  const pose=world.getTravelState();
  const nearby=activeHomes.find(({anchor})=>Math.hypot(pose.x-anchor.x,pose.z-anchor.z)<24);
  const parked=nearby?Object.entries(vehicleLocations).filter(([,location])=>location.homeId===nearby.id&&
    ['stored','reserved'].includes(location.state)).map(([purchaseId,location])=>({purchaseId,...location})):[];
  world.syncPrivateGarage?.(nearby?.id,parked);
  const allowed=id=>activeHomes.some(home=>home.id===id);
  const observeLease=Object.values(homes).some(({lease}={})=>lease&&!lease.endedAt&&
    (lease.expiresAt<=now&&lease.expiresAt>(lastSeenMs??0)||
      lease.expiresAt>now&&now-(lastSeenMs??0)>=30_000));
  if(observeLease||(homeSpawnId&&!allowed(homeSpawnId))||Object.values(vehicleLocations).some(location=>
    ['stored','reserved'].includes(location.state)&&!allowed(location.homeId))){
    void scooterSession.commit(store=>store.refreshHousingLeases(),'housing-expiry');
  }
  if(garageActivePurchase&&!garageTransition&&pose.mobility.mode==='walk'){
    const purchaseId=garageActivePurchase;
    void scooterSession.commit(store=>store.updatePrivateGarage('release',{purchaseId}),`garage-release:${purchaseId}`)
      .then(result=>{if(result.ok&&garageActivePurchase===purchaseId)garageActivePurchase=null;});
  }
}

function bindSafeTouchLayout(listen){
  const root=document.body;
  function resizeTouch(){
    const style=getComputedStyle(root);
    const safeInsets=Object.fromEntries(['top','right','bottom','left'].map(edge=>[edge,parseFloat(style.getPropertyValue(`--safe-${edge}`))||0]));
    const {joystick,primary}=computeSafeTouchLayout({width:window.innerWidth,height:window.innerHeight,safeInsets});
    if(joystick)root.style.setProperty('--safe-joystick-size',`${joystick.width}px`);
    if(primary)root.style.setProperty('--safe-touch-button',`${primary.width}px`);
  }
  resizeTouch();
  listen(window,'resize',resizeTouch);
  listen(window,'orientationchange',resizeTouch);
}

function bindBetaDiagnostics(listen){
  const button=$('copy-beta-diagnostics');
  if(!button)return;
  const fallback=$('beta-diagnostics-fallback'),status=$('beta-diagnostics-status');
  listen(button,'click',async()=>{
    const playerPos=world.getTravelState(),size=Number(manifest.chunkSize)||1024;
    const report=diagnostics.buildReport({
      viewport:{width:window.innerWidth,height:window.innerHeight},
      ...world.getBetaRenderState?.(),requestedQuality:$('quality-setting')?.value,
      playerPos,chunkId:`${Math.floor(playerPos.x/size)}_${Math.floor(playerPos.z/size)}`,
      activityMode:activities?.getSnapshot().mode,frameMetrics:frameMetrics.snapshot(),
      swState:!navigator.serviceWorker?'unsupported':navigator.serviceWorker.controller?'controlled':'uncontrolled',
      platformHint:navigator.userAgent,
    });
    const result=await copyDiagnosticsReport(report);
    fallback.hidden=result.ok;
    fallback.value=result.ok?'':result.text;
    status.textContent=t(result.ok?'已复制内测诊断信息。':'剪贴板不可用，诊断文本已选中。');
    if(!result.ok){fallback.focus();fallback.select();}
  });
}
function audioBridgeListenerPose(){
  try{
    const pose=world?.getTravelState?.();
    if(pose&&Number.isFinite(pose.x)&&Number.isFinite(pose.z))return {x:pose.x,y:Number.isFinite(pose.y)?pose.y:0,z:pose.z,yaw:Number.isFinite(pose.yaw)?pose.yaw:undefined};
  }catch{}
  return null;
}
function feedStallAudioBridge(bridge){
  let state=null;
  try{state=world?.getStreetPlayState?.();}catch{}
  if(!state)return;
  const order=state.order??null;
  const food=state.food??null;
  if(order){
    const orderId=order.order?.id??order.order?.settlementId??null;
    const phase=order.phase??'idle';
    const completedId=order.lastCompleted?.settlementId??order.lastCompleted?.orderId??null;
    const sig=`${orderId??''}|${order.interactionKind??''}|${phase}|${completedId??''}`;
    if(sig!==stallFeedSignature){
      const prev=stallFeedSignature;
      stallFeedSignature=sig;
      const kind=order.interactionKind??order.order?.interactionKind??'';
      if(phase==='cooking'&&!prev.includes('|cooking|')){
        bridge.ingestStall({cue:kind==='food-noodles'?'noodles-simmer':'tofu-sizzle',eventId:`order|${orderId??'x'}|cooking`,intensity:1});
      }else if(phase==='ready'&&!prev.includes('|ready|')){
        bridge.ingestStall({cue:'ladle-clink',eventId:`order|${orderId??'x'}|ready`,intensity:1});
      }
      if(completedId&&!prev.includes(String(completedId))){
        bridge.ingestStall({cue:'plate-serve',eventId:`order|${completedId}|serve`,intensity:1});
      }
    }
  }
  if(!food||!food.phase||food.phase==='idle'){foodFeedSignature='';return;}
  const key=`${food.stallId??''}|${food.interactionKind??''}|${food.phase}`;
  if(key===foodFeedSignature)return;
  foodFeedSignature=key;
  foodFeedSeq++;
  let cue=null;
  if(food.phase==='frying')cue='tofu-sizzle';
  else if(food.phase==='boiling')cue='noodles-simmer';
  else if(food.phase==='serving'||food.phase==='served')cue='plate-serve';
  else if(food.phase==='seasoning'||food.phase==='topping')cue='ladle-clink';
  if(cue)bridge.ingestStall({cue,eventId:`food|${food.stallId??'stall'}|${food.phase}|${foodFeedSeq}`,intensity:1});
}
function transitPisSummary(){
  let travel=null;
  try{travel=world?.getTravelState?.();}catch{}
  const mode=travel?.mobility?.mode;
  if(!mode||mode==='walk')return null;
  let summary=null;
  try{summary=world?.debug?.wave6?.getTransitPisLive?.()??null;}catch{}
  if(!summary&&typeof world?.getTransitPisSummary==='function'){
    try{summary=world.getTransitPisSummary({locale:getLocale(),reducedMotion:hudMotionReduced,style:'lcd-platform'});}catch{}
  }
  if(!summary||typeof summary!=='object')return null;
  return {...summary,riding:true,locale:typeof summary.locale==='string'?summary.locale:getLocale(),reducedMotion:hudMotionReduced,style:summary.style??'lcd-platform'};
}
function feedAudioEventBridge(now){
  const bridge=audioEventBridge;
  if(!bridge)return;
  const w6=world?.debug?.wave6;
  const listener=audioBridgeListenerPose();
  try{
    const fireworksEvents=w6?.fireworks?.drainEvents?.();
    if(Array.isArray(fireworksEvents)&&fireworksEvents.length)bridge.ingestFireworks(fireworksEvents,listener);
  }catch{}
  try{
    const ecologyEvents=w6?.seasonalEcology?.drainEvents?.();
    if(Array.isArray(ecologyEvents)&&ecologyEvents.length)bridge.ingestEcology(ecologyEvents);
  }catch{}
  const dtSec=audioBridgeLast?Math.min(.25,Math.max(0,(now-audioBridgeLast)/1000)):0;
  audioBridgeLast=now;
  try{bridge.tick(dtSec);}catch{}
  if(now-lastVignetteFeed>=250){
    lastVignetteFeed=now;
    try{
      const sites=w6?.vignetteSites;
      const hour=world?.getClockState?.({roaming:true})?.hour;
      if(Array.isArray(sites)&&sites.length)bridge.ingestVignettes(sites,listener,Number.isFinite(hour)?hour:undefined);
    }catch{}
  }
  if(now-lastStallFeed>=250){
    lastStallFeed=now;
    try{feedStallAudioBridge(bridge);}catch{}
  }
  if(now-lastPisFeed>=250){
    lastPisFeed=now;
    const summary=transitPisSummary();
    if(summary){try{bridge.ingestPis(summary);}catch{}}
  }
}
function syncTransitPisTicker(now){
  if(!pisTicker)return;
  if(now>=pisLastRefresh&&now-pisLastRefresh<250)return;
  pisLastRefresh=now;
  const summary=transitPisSummary();
  if(!summary){try{pisTicker.hide();}catch{}return;}
  let shown=false;
  try{shown=pisTicker.update(summary);}catch{shown=false;}
  if(!shown){try{pisTicker.hide();}catch{}}
}
function handleEmotePick(pick){
  const emoteId=pick?.emoteId??pick?.id;
  if(typeof emoteId!=='string'||!emoteId||typeof world?.triggerSocialEmote!=='function')return;
  if(pick?.requiresConsent||pick?.consent){
    if(typeof world?.createPairEmoteConsent!=='function')return;
    try{
      emoteConsent=emoteConsent??world.createPairEmoteConsent();
      const proposed=emoteConsent.propose({
        from:'local-player',
        to:'nearby-peer',
        emoteId,
        nonce:`emote-${Date.now()}-${Math.floor(Math.random()*1e6)}`,
        now:performance.now()/1000,
      });
      if(proposed?.ok)toast(t('双人互动需要对方同意，已发出邀请。'));
    }catch{}
    return;
  }
  try{world.triggerSocialEmote(emoteId);}catch{}
}
function mountV7Overlays(){
  try{applyHudEntryMap(document);}catch{}
  const host=document.body;
  if(!host)return;
  if(!pisTicker&&typeof buildPisTicker==='function'){
    try{
      pisTicker=buildPisTicker(document,{t});
      host.appendChild(pisTicker.el);
      pisTicker.el.hidden=true;
    }catch{pisTicker=null;}
  }
  if(!emoteWheel&&typeof buildEmoteWheel==='function'){
    if(_socialEmotesMod?.EMOTES){
      try{
        emoteWheel=buildEmoteWheel(document,{
          emotes:_socialEmotesMod.EMOTES,
          t,
          requiresConsent:(id,emote)=>Boolean(emote?.pair),
          onPick:handleEmotePick,
          onCancel:()=>{},
        });
        host.appendChild(emoteWheel.el);
      }catch{emoteWheel=null;}
    }else{
      loadGameplayModules().then(()=>{ if(_socialEmotesMod?.EMOTES && !emoteWheel) mountV7Overlays(); });
    }
  }
  if(!expansionPanels){
    try{
      const drawer=document.createElement('aside');
      drawer.id='v7-expansion-drawer';
      drawer.className='v7-exp-drawer';
      drawer.hidden=true;
      const bar=document.createElement('div');
      bar.className='v7-exp-drawer-bar';
      const tabs=document.createElement('div');
      tabs.className='v7-exp-drawer-tabs';
      const bodySlot=document.createElement('div');
      bodySlot.className='v7-exp-drawer-body';
      let activeKind=null;
      const tabSpecs=[
        ['transit',localizedText({zh:'公共交通',en:'Transit'})],
        ['home',localizedText({zh:'屋里空间',en:'Home'})],
        ['precinct',localizedText({zh:'高校医院',en:'Campus'})],
        ['street',localizedText({zh:'街头玩耍',en:'Street'})],
      ];
      let streetPlayMetaPromise=null;
      const loadStreetPlayMeta=()=>streetPlayMetaPromise??=Promise.all([
        import('./street-toys.mjs'),
        import('./street-tricks.mjs'),
      ]).then(([toysMod,tricksMod])=>({
        toys:typeof toysMod.listLocalStreetToys==='function'?toysMod.listLocalStreetToys():Object.values(toysMod.LOCAL_STREET_TOY_PROPS||{}),
        presets:typeof tricksMod.listStreetTrickPresets==='function'?tricksMod.listStreetTrickPresets():Object.values(tricksMod.STREET_TRICK_PRESETS||{}),
        actions:Array.isArray(tricksMod.TRICK_ACTIONS)?tricksMod.TRICK_ACTIONS:['step-left','step-right','hop','spin','clap'],
      }));
      let streetRefreshTimer=0;
      const stopStreetRefresh=()=>{
        if(streetRefreshTimer){clearInterval(streetRefreshTimer);streetRefreshTimer=0;}
      };
      const tabButtons=new Map();
      const MAGLEV_STOP_NAMES={
        'maglev-south':'磁浮高铁站',
        'maglev-langli':'磁浮㮾梨',
        'maglev-airport':'磁浮机场站',
      };
      let triggerBtn=null;
      let closingDrawer=false;
      const syncTriggerExpanded=()=>{
        if(!triggerBtn)return;
        const openNow=!drawer.hidden;
        triggerBtn.setAttribute('aria-expanded',openNow?'true':'false');
        triggerBtn.dataset.open=openNow?'true':'false';
      };
      const closeDrawer=()=>{
        if(closingDrawer)return;
        closingDrawer=true;
        try{
          stopStreetRefresh();
          activeKind=null;
          drawer.hidden=true;
          syncTriggerExpanded();
          bodySlot.replaceChildren?.();
          while(bodySlot.firstChild)bodySlot.removeChild(bodySlot.firstChild);
          if(typeof overlays!=='undefined'&&typeof overlays?.close==='function'){
            overlays.close('v7-expansion-drawer');
          }
        }finally{
          closingDrawer=false;
        }
      };
      const renderCard=async(kind)=>{
        const targetKind=kind||activeKind||'transit';
        activeKind=targetKind;
        for(const [k,btn] of tabButtons){
          btn.dataset.active=k===targetKind?'true':'false';
        }
        const [uiMod,bridges]=await Promise.all([
          loadExpansionPanelsUi(),
          world?.ensureExpansionBridgesLoaded
            ?world.ensureExpansionBridgesLoaded()
            :Promise.resolve(world?.getExpansionBridges?.()??null),
        ]);
        const {buildTransitRideCard,buildHomeLivingCard,buildPrecinctActivityCard,buildStreetPlayCard}=uiMod;
        if(targetKind!=='street')stopStreetRefresh();
        const store=scooterSession?.store??null;
        let card=null;
        if(targetKind==='transit'){
          const transit=bridges?.transit;
          const intercity=bridges?.intercity;
          const transitSnap=transit?.getSnapshot?.()??null;
          const intercitySnap=intercity?.getSnapshot?.()??null;
          const maglevSnap=intercitySnap?.maglev??null;
          const railSnap=intercitySnap?.rail??null;
          const maglevActive=intercitySnap?.activeMode==='maglev'&&maglevSnap?.status&&maglevSnap.status!=='idle';
          const railActive=intercitySnap?.activeMode==='rail'&&railSnap?.state&&railSnap.state!=='idle';
          let snapshot=transitSnap;
          if(!(transitSnap&&(transitSnap.active||transitSnap.mode!=='none'))){
            if(maglevActive){
              const fromName=maglevSnap.currentStationName||MAGLEV_STOP_NAMES[maglevSnap.fromStationId]||t('磁浮高铁站');
              const toName=maglevSnap.nextStationName||MAGLEV_STOP_NAMES[maglevSnap.toStationId]||t('磁浮机场站');
              const arrived=maglevSnap.status==='arrived'||maglevSnap.status==='arrivedPortal';
              snapshot={
                active:true,
                mode:'maglev',
                status:arrived?'alighting':maglevSnap.status,
                lineName:t('长沙磁浮快线'),
                direction:toName,
                currentStopName:arrived?toName:fromName,
                nextStopName:arrived?'':toName,
                fare:{amountYuan:maglevSnap.fareYuan},
              };
            }else if(railActive){
              const ticket=railSnap.ticket??null;
              const arrived=railSnap.state==='arrived'||railSnap.state==='alighted';
              snapshot={
                active:true,
                mode:'rail',
                status:arrived?'alighting':railSnap.state,
                lineName:ticket?.lineName||t('长株潭城际铁路'),
                direction:ticket?.toStationName||'',
                currentStopName:arrived?(ticket?.toStationName||''):(ticket?.fromStationName||''),
                nextStopName:arrived?'':(ticket?.toStationName||''),
                fare:{amountYuan:ticket?.fareYuan??railSnap.receipt?.amountYuan},
              };
            }
          }
          card=buildTransitRideCard(document,{
            snapshot,
            t,
            formatCoins,
            onBoardBus:async()=>{try{const r=await transit?.boardBus?.({lineId:'2'});if(r&&!r.ok)toast(r.code==='INSUFFICIENT_FUNDS'||r.code==='FARE_DEBIT_REJECTED'?t('余额不足，无法乘公交'):r.code==='STORE_UNAVAILABLE'?t('离线账本暂不可用，无法乘公交'):t('当前暂无可上车公交线路'));}catch{toast(t('公交乘车暂不可用'));}void renderCard('transit');},
            onBoardMetro:async()=>{try{if(!store){toast(t('离线账本暂不可用，无法乘地铁'));void renderCard('transit');return;}let params={lineId:'line-2',fromStationId:'station:五一广场',toStationId:'station:光达'};if(store?.snapshot){const snapRes=await store.snapshot();if(snapRes&&snapRes.ok===false&&(snapRes.code===economyCodes.DB_UNAVAILABLE||snapRes.code===economyCodes.STORE_CLOSED)){toast(t('离线账本暂不可用，无法乘地铁'));void renderCard('transit');return;}const bal=snapRes?.snapshot?.balance;if(Number.isSafeInteger(bal))params.balance=bal;}const r=await transit?.boardMetro?.(params);if(r&&!r.ok)toast(r.code==='INSUFFICIENT_FUNDS'||r.code==='FARE_DEBIT_REJECTED'?t('余额不足，无法乘地铁'):r.code==='STORE_UNAVAILABLE'?t('离线账本暂不可用，无法乘地铁'):t('当前暂无可乘地铁班次'));}catch{toast(t('地铁乘车暂不可用'));}void renderCard('transit');},
            onStartMaglev:async()=>{try{let params={};if(store?.snapshot){const snapRes=await store.snapshot();const bal=snapRes?.snapshot?.balance;if(Number.isSafeInteger(bal))params={balance:bal};}const r=await intercity?.startMaglevTrip?.(params);if(r&&!r.ok)toast(r.code==='INSUFFICIENT_FUNDS'?t('余额不足，无法购票乘磁浮'):t('磁浮快线暂不可发车'));}catch{toast(t('磁浮快线暂不可用'));}void renderCard('transit');},
            onSkipStop:()=>{
              try{
                const curTransit=transit?.getSnapshot?.()??null;
                const curIntercity=intercity?.getSnapshot?.()??null;
                if(curTransit&&(curTransit.active||curTransit.mode!=='none')){
                  transit?.skipToNextStop?.();
                }else if(curIntercity?.activeMode==='maglev'&&curIntercity?.maglev?.status&&curIntercity.maglev.status!=='idle'){
                  if(typeof intercity?.step==='function'){
                    let next=intercity.step(300);
                    if(next?.maglev?.status==='portalTransition')intercity.step(5);
                    toast(t('磁浮快线已抵达目的地，可点击下车'));
                  }else{
                    toast(t('磁浮快线直达站点，暂不支持跳站'));
                  }
                }else if(curIntercity?.activeMode==='rail'&&curIntercity?.rail?.state&&curIntercity.rail.state!=='idle'){
                  if(typeof intercity?.step==='function'){
                    intercity.step(300);
                    toast(t('城际列车已推进行程，可点击下车'));
                  }else{
                    toast(t('城际列车直达终点，可直接点击下车'));
                  }
                }
              }catch{toast(t('跳站暂不可用'));}
              void renderCard('transit');
            },
            onAlight:async()=>{
              try{
                const curTransit=transit?.getSnapshot?.()??null;
                const curIntercity=intercity?.getSnapshot?.()??null;
                if(curTransit&&(curTransit.active||curTransit.mode!=='none')){
                  const r=await transit?.alight?.();
                  if(r&&r.ok===false)toast(t('下车结算未完成，请检查余额'));
                }else if(curIntercity?.activeMode==='maglev'&&curIntercity?.maglev?.status&&curIntercity.maglev.status!=='idle'){
                  let st=curIntercity.maglev.status;
                  if(st!=='arrived'&&st!=='arrivedPortal'&&typeof intercity?.step==='function'){
                    let next=intercity.step(300);
                    if(next?.maglev?.status==='portalTransition')next=intercity.step(5);
                    st=next?.maglev?.status;
                  }
                  const r=await intercity?.alight?.();
                  if(r&&r.ok===false)toast(t('磁浮下车未完成，请稍后重试'));
                }else if(curIntercity?.activeMode==='rail'&&curIntercity?.rail?.state&&curIntercity.rail.state!=='idle'){
                  const r=await intercity?.alight?.();
                  if(r&&r.ok===false)toast(t('城际列车下车未完成，请稍后重试'));
                }
              }catch{toast(t('下车暂不可用'));}
              void renderCard('transit');
            },
          });
        }else if(targetKind==='home'){
          const homeLiving=bridges?.homeLiving;
          let homeState=homeLiving?.getHomeState?.()??null;
          const toysState=homeLiving?.getToysState?.()??null;
          const homeId=homeState?.homeId||'wuyi-studio';
          let placements=[];
          let inventory=[];
          if(store){
            try{
              const [placedRes,snapRes]=await Promise.all([
                store.getHomePlacements?.(homeId),
                store.snapshot?.(),
              ]);
              if(placedRes?.ok===false||snapRes?.ok===false){
                toast(t('离线账本暂不可用，当前以访客模式体验屋里空间'));
              }
              if(Array.isArray(placedRes?.list))placements=placedRes.list;
              const inv=snapRes?.snapshot?.furnitureOwned||snapRes?.snapshot?.inventory;
              if(inv&&typeof inv==='object'){
                inventory=Object.entries(inv)
                  .filter(([,qty])=>Number.isFinite(qty)&&qty>0)
                  .map(([furnitureId,quantity])=>({furnitureId,quantity}));
              }
            }catch(err){
              console.warn('[home-living] load placements failed:',err);
              toast(t('离线账本读取失败，当前仅展示屋里空间'));
            }
          }else{
            toast(t('离线账本暂不可用，当前以访客模式体验屋里空间'));
          }
          if(homeLiving&&!homeState?.mounted&&typeof homeLiving.setHome==='function'){
            const specAnchor=housingSpec(homeId)?.anchor;
            const anchor=specAnchor&&Number.isFinite(specAnchor.x)&&Number.isFinite(specAnchor.z)
              ?{x:specAnchor.x,y:0,z:specAnchor.z}
              :(homeState?.anchor??{x:0,y:0,z:0});
            try{
              const mountRes=homeLiving.setHome({homeId,anchor,placements,skipInvalid:true});
              homeState=homeLiving.getHomeState?.()??mountRes??homeState;
              if(mountRes?.skippedCount>0){
                console.warn('[home-living] skipped invalid placements:',mountRes.skipped);
                toast(t(`已跳过 ${mountRes.skippedCount} 条异常家具存档，其余正常加载`));
              }
            }catch(err){
              console.warn('[home-living] setHome failed:',err);
              toast(t('屋里空间挂载失败，请稍后重试'));
            }
          }
          const runFurnitureOp=async(fn,okMsg)=>{
            if(!store){
              toast(t('离线账本暂不可用，家具变更未保存'));
              return;
            }
            if(!homeLiving?.getHomeState?.()?.mounted){
              toast(t('屋里空间尚未挂载，请重新打开后再试'));
              return;
            }
            try{
              const opRes=await fn(store);
              if(opRes&&opRes.ok===false){
                toast(t(`家具操作未生效：${opRes.code||opRes.error||'请检查房源或库存'}`));
              }else{
                const refreshed=await store.getHomePlacements?.(homeId);
                if(Array.isArray(refreshed?.list)){
                  homeLiving?.syncPlacements?.(refreshed.list,{skipInvalid:true});
                }
                if(okMsg)toast(t(okMsg));
              }
            }catch(err){
              console.warn('[home-living] furniture op failed:',err);
              toast(t('家具操作失败，请稍后重试'));
            }
            void renderCard('home');
          };
          const displayPlacements=placements.map(item=>{
            if(!item||typeof item!=='object'||item.state!==undefined)return item;
            const vals=item.interactions&&typeof item.interactions==='object'?Object.values(item.interactions):[];
            return vals.length>0?{...item,state:vals[0]}:item;
          });
          card=buildHomeLivingCard(document,{
            homeState,
            toysState,
            inventory,
            placements:displayPlacements,
            t,
            formatCoins,
            onPlace:(furnitureId)=>void runFurnitureOp(s=>s.placeFurniture?.({homeId,slotId:'1',instanceId:newEconomyOperationId('furn-inst'),furnitureId,x:0,z:0,yaw:0,operationId:newEconomyOperationId('furn-place')}),'家具已摆放'),
            onMove:(instanceId)=>void runFurnitureOp(s=>s.moveFurniture?.({homeId,instanceId,x:0.5,z:0.5,yaw:0,operationId:newEconomyOperationId('furn-move')}),'家具已移动'),
            onRemove:(instanceId)=>void runFurnitureOp(s=>s.removeFurniture?.({homeId,instanceId,operationId:newEconomyOperationId('furn-remove')}),'家具已收起'),
            onToggleInteract:(instanceId,placement)=>{
              let toggleRes=null;
              try{toggleRes=homeLiving?.toggleFurnitureInteraction?.(instanceId)??null;}catch(err){console.warn('[home-living] toggle interaction failed:',err);}
              const placementRecord=(placement&&typeof placement==='object')
                ?placement
                :(placements.find(item=>(item?.instanceId||item?.id)===instanceId)??null);
              const interactionType=(typeof toggleRes?.type==='string'&&toggleRes.type)
                ||(placementRecord?.interactions&&typeof placementRecord.interactions==='object'
                  ?Object.keys(placementRecord.interactions)[0]
                  :null);
              const nextValue=typeof toggleRes?.value==='string'?toggleRes.value:undefined;
              if(!interactionType){
                toast(t('该家具暂不支持互动'));
                void renderCard('home');
                return;
              }
              const fId=placementRecord?.furnitureId||placementRecord?.id||'';
              const okMsg=fId==='floor-lamp'
                ?(nextValue==='on'?'已开灯':'已关灯')
                :fId==='oscillating-fan'
                  ?(nextValue==='on'?'已开启摇头风扇':'已关闭摇头风扇')
                  :(nextValue?`家具互动已切换（${nextValue}）`:'家具互动已更新');
              void runFurnitureOp(s=>s.interactWithFurniture?.({
                homeId,
                instanceId,
                type:interactionType,
                ...(nextValue!==undefined?{value:nextValue}:{}),
                operationId:newEconomyOperationId('furn-act'),
              }),okMsg);
            },
            onDrawDialect:()=>{try{homeLiving?.drawDialectSlip?.();}catch{}void renderCard('home');},
            onPluckChime:(idx)=>{try{homeLiving?.pluckChime?.(idx);}catch{}void renderCard('home');},
            onSpinSnack:()=>{try{homeLiving?.spinSnackWheel?.();}catch{}void renderCard('home');},
          });
        }else if(targetKind==='precinct'){
          const precincts=bridges?.precincts;
          const pos=world?.getState?.();
          const updateRes=pos&&precincts?.update?precincts.update({x:pos.x,z:pos.z}):null;
          const nearbyPrecinct=updateRes?.nearestPrecinct??null;
          card=buildPrecinctActivityCard(document,{
            nearbyPrecinct,
            t,
            formatCoins,
            onShootBasketball:()=>{
              try{
                if(typeof precincts?.shootBasketball!=='function'){
                  toast(localizedText({zh:'操场篮球场尚未就绪，请稍后再试',en:'Campus basketball court is not ready yet; please try again shortly'}));
                  return;
                }
                const shotSeq=(drawer._w6ShotSeq=(drawer._w6ShotSeq||0)+1);
                const streak=Number.isInteger(drawer._w6ShotStreak)&&drawer._w6ShotStreak>=0?drawer._w6ShotStreak:0;
                const r=precincts.shootBasketball({power:0.66,arcDeg:47,distanceM:4.6,streak,seed:shotSeq});
                if(!r||r.ok===false){
                  drawer._w6ShotStreak=0;
                  toast(r?.message||localizedText({zh:`投篮失败（${r?.reason||'未知原因'}）`,en:`Basketball shot failed (${r?.reason||'unknown'})`}));
                  return;
                }
                if(typeof r.made==='boolean'){
                  drawer._w6ShotStreak=Number.isInteger(r.nextStreak)?r.nextStreak:(r.made?streak+1:0);
                  if(r.made){
                    const shotTypeZh=r.isThreePointer?'三分':'两分';
                    const shotTypeEn=r.isThreePointer?'3PT':'2PT';
                    const outcomeZh=r.outcome==='swish'?'空心入网':(r.outcome==='bank'?'打板入筐':'命中');
                    const outcomeEn=r.outcome==='swish'?'Swish':(r.outcome==='bank'?'Bank shot':'Made');
                    const pts=Number.isFinite(r.pointsEarned)?r.pointsEarned:(r.isThreePointer?3:2);
                    const streakZh=drawer._w6ShotStreak>=2?` · ${drawer._w6ShotStreak}连中`:'';
                    const streakEn=drawer._w6ShotStreak>=2?` · ${drawer._w6ShotStreak} streak`:'';
                    const tipZh=r.tip||r.message||'';
                    toast(localizedText({
                      zh:`${shotTypeZh}${outcomeZh} +${pts}分${streakZh}${tipZh?` · ${tipZh}`:''}`,
                      en:`${shotTypeEn} ${outcomeEn} +${pts} pts${streakEn}${r.isThreePointer?' · Downtown bucket!':' · Clean finish!'}`,
                    }));
                  }else{
                    const missZh=r.outcome==='rim-out'?'打铁弹出':(r.outcome==='airball'?'三不沾':'未命中');
                    const missEn=r.outcome==='rim-out'?'Rim out':(r.outcome==='airball'?'Airball':'Missed');
                    const tipZh=r.tip||r.message||'调整出手力度与弧线再来一球';
                    const tipEn=r.outcome==='airball'?'find your rhythm and try again!':'adjust power and arc angle for the next shot.';
                    toast(localizedText({zh:`${missZh} · ${tipZh}`,en:`${missEn} · ${tipEn}`}));
                  }
                }else if(r.message){
                  toast(r.message);
                }else{
                  toast(localizedText({zh:'投篮完成，状态已记录',en:'Basketball shot recorded'}));
                }
              }catch(err){
                toast(localizedText({zh:`投篮异常：${err?.message||'请稍后重试'}`,en:`Basketball shot error: ${err?.message||'please retry'}`}));
              }
            },
            onRunTrack400m:()=>{
              try{
                if(typeof precincts?.runTrack400m!=='function'){
                  toast(localizedText({zh:'400m 跑道尚未就绪，请稍后再试',en:'400m track is not ready yet; please try again shortly'}));
                  return;
                }
                const trackSeq=(drawer._w6TrackSeq=(drawer._w6TrackSeq||0)+1);
                const r=precincts.runTrack400m({durationSeconds:92,laps:1,settlementId:`track-${Date.now()}-${trackSeq}`});
                if(!r||r.ok===false){
                  toast(r?.message||localizedText({zh:`400m 跑圈失败（${r?.reason||'未知原因'}）`,en:`400m track run failed (${r?.reason||'unknown'})`}));
                  return;
                }
                const act=r.completedActivity;
                if(act){
                  const pace=act.paceLabel||(Number.isFinite(act.paceSecPerKm)?`${Math.round(act.paceSecPerKm)}s/km`:'');
                  const dur=Number.isFinite(act.durationSeconds)?`${act.durationSeconds}s`:'92s';
                  const gradeEnMap={'sprint-pro':'Sprint Pro','steady-runner':'Steady Runner','leisure-jog':'Leisure Jogger'};
                  const honorZh=act.honorTitle||act.grade||'完赛';
                  const honorEn=gradeEnMap[act.grade]||act.grade||'Finished';
                  toast(localizedText({
                    zh:`400m 第${trackSeq}圈完赛 · 用时 ${dur}${pace?` · 配速 ${pace}`:''} · ${honorZh}`,
                    en:`400m Lap #${trackSeq} · ${dur}${pace?` · Pace ${pace}`:''} · ${honorEn}`,
                  }));
                }else if(r.message){
                  toast(r.message);
                }else{
                  toast(localizedText({zh:`400m 第${trackSeq}圈完赛`,en:`400m Lap #${trackSeq} completed`}));
                }
              }catch(err){
                toast(localizedText({zh:`400m 跑圈异常：${err?.message||'请稍后重试'}`,en:`400m track error: ${err?.message||'please retry'}`}));
              }
            },
            onQuoteHospitalSupply:(itemId)=>{try{const r=precincts?.quoteHospitalSupply?.({itemId,quantity:1});if(r?.ok)toast(`${itemId}: ${formatCoins(r.totalYuan??0)}`);}catch{}},
            onTriggerHospitalExperience:(experienceId)=>{try{const r=precincts?.triggerHospitalExperience?.({experienceId});if(r?.message)toast(r.message);}catch{}},
          });
        }else if(targetKind==='street'){
          const meta=await loadStreetPlayMeta().catch(()=>({toys:[],presets:[],actions:['step-left','step-right','hop','spin','clap']}));
          const streetState=world?.getStreetPlayState?.()??null;
          const explainStreetFail=(kind,detail)=>{
            const st=world?.getStreetPlayState?.()??null;
            const toysSt=st?.toys??null;
            const trickSt=st?.trick??null;
            const mobilityMode=world?.getTravelState?.()?.mobility?.mode;
            const isBlocked=Boolean(toysSt?.blocked||session?.photography||(mobilityMode&&mobilityMode!=='walk'));
            if(isBlocked){
              return localizedText({
                zh:'骑行中、室内或拍照模式下无法街头玩耍，请下车回到户外后再试',
                en:'Unavailable while riding, indoors, or in photo mode. Step outside on foot to try again.',
              });
            }
            if(kind==='toy-hold'){
              if(detail&&toysSt?.held===detail){
                return localizedText({zh:'已手持该道具，点击「玩一下」即可互动',en:'Already holding this prop. Click Play to use it.'});
              }
              return localizedText({zh:'当前无法手持该道具，请确认已在户外步行状态',en:'Cannot hold this prop right now. Walk outdoors to try again.'});
            }
            if(kind==='toy-use-prop'){
              if(toysSt?.hornReady===false){
                return localizedText({zh:'喇叭仍在 1.25 秒冷却中，请稍后再试',en:'Horn is on 1.25s cooldown; please wait a moment.'});
              }
              return localizedText({zh:'道具互动未触发，请确认已在户外步行状态',en:'Prop action did not trigger. Walk outdoors to try again.'});
            }
            if(kind==='toy-stow')return localizedText({zh:'当前没有手持街头道具可收起',en:'No street prop is currently held.'});
            if(kind==='toy-wave')return localizedText({zh:'需先佩戴荧光手环才可挥手应援',en:'Equip a glow bracelet first to wave.'});
            if(kind==='toy-nod')return localizedText({zh:'需先佩戴小黄鸭摇摆帽才可点头互动',en:'Equip a bouncing duck hat first to nod.'});
            if(kind==='toy-unequip')return localizedText({zh:'该槽位当前未佩戴饰品',en:'No accessory equipped in that slot.'});
            if(kind==='trick-start'){
              if(trickSt?.phase==='active'){
                return localizedText({zh:'已有街头节拍正在进行中，可先完成或结束本轮',en:'A street trick is already active. Finish or cancel it first.'});
              }
              return localizedText({zh:'节拍套路启动失败，请确认已在户外步行状态',en:'Could not start street trick. Walk outdoors to try again.'});
            }
            if(kind==='trick-input'){
              const fbMsg=uiMod.streetTrickFeedbackText(trickSt?.lastFeedback);
              if(typeof fbMsg==='string'&&fbMsg)return fbMsg;
              return localizedText({zh:'未命中当前节拍，看清下一步提示再按',en:'Missed the beat. Watch the next prompt.'});
            }
            if(kind==='trick-cancel')return localizedText({zh:'当前没有进行中的街头节拍',en:'No active street trick to cancel.'});
            return localizedText({zh:'街头互动暂未生效，请稍后再试',en:'Street action did not trigger. Please try again.'});
          };
          const handleTrickInputAction=(trickAction)=>{
            try{
              const ok=Boolean(world?.actStreetPlay?.('trick-input',trickAction));
              const after=world?.getStreetPlayState?.()??null;
              if(ok){
                const fb=uiMod.streetTrickFeedbackText(after?.trick?.lastFeedback);
                if(!after?.trick){
                  toast(uiMod.streetTrickFeedbackText({type:'complete'}));
                }else if(fb){
                  toast(fb);
                }
              }else{
                toast(explainStreetFail('trick-input',trickAction));
              }
            }catch{
              toast(localizedText({zh:'节拍输入异常，请稍后重试',en:'Trick input error; please retry.'}));
            }
            if(!drawer.hidden&&activeKind==='street')void renderCard('street');
          };
          drawer._handleStreetTrickInput=handleTrickInputAction;
          card=buildStreetPlayCard(document,{
            toys:meta.toys,
            presets:meta.presets,
            actions:meta.actions,
            toysState:streetState?.toys??null,
            trickState:streetState?.trick??null,
            t,
            onHoldToy:(sku,toy)=>{
              try{
                const ok=Boolean(world?.actStreetPlay?.('toy-hold',sku));
                if(ok){
                  toast(localizedText({zh:`已手持${toy?.name||sku}`,en:`Holding ${sku}`}));
                }else{
                  toast(explainStreetFail('toy-hold',sku));
                }
              }catch{toast(localizedText({zh:'手持道具失败，请稍后重试',en:'Failed to hold prop.'}));}
              void renderCard('street');
            },
            onUseProp:(sku,toy)=>{
              try{
                const ok=Boolean(world?.actStreetPlay?.('toy-use-prop',sku));
                if(ok){
                  toast(localizedText({zh:`已触发${toy?.name||sku}互动`,en:`Used ${sku}`}));
                }else{
                  toast(explainStreetFail('toy-use-prop',sku));
                }
              }catch{toast(localizedText({zh:'道具互动失败，请稍后重试',en:'Failed to use prop.'}));}
              void renderCard('street');
            },
            onStowToy:()=>{
              try{
                const ok=Boolean(world?.actStreetPlay?.('toy-stow'));
                toast(ok?localizedText({zh:'已收起街头道具',en:'Street prop stowed'}):explainStreetFail('toy-stow'));
              }catch{toast(localizedText({zh:'收起道具失败，请稍后重试',en:'Failed to stow prop.'}));}
              void renderCard('street');
            },
            onUnequipSlot:(slot)=>{
              try{
                const ok=Boolean(world?.actStreetPlay?.('toy-unequip',slot));
                toast(ok?localizedText({zh:'已卸下街头饰品',en:'Accessory unequipped'}):explainStreetFail('toy-unequip',slot));
              }catch{toast(localizedText({zh:'卸下饰品失败，请稍后重试',en:'Failed to unequip accessory.'}));}
              void renderCard('street');
            },
            onWave:()=>{
              try{
                const ok=Boolean(world?.actStreetPlay?.('toy-wave'));
                toast(ok?localizedText({zh:'挥手应援！',en:'Waving!'}):explainStreetFail('toy-wave'));
              }catch{toast(localizedText({zh:'挥手互动失败，请稍后重试',en:'Wave action failed.'}));}
              void renderCard('street');
            },
            onNod:()=>{
              try{
                const ok=Boolean(world?.actStreetPlay?.('toy-nod'));
                toast(ok?localizedText({zh:'点头摇摆！',en:'Nodding!'}):explainStreetFail('toy-nod'));
              }catch{toast(localizedText({zh:'点头互动失败，请稍后重试',en:'Nod action failed.'}));}
              void renderCard('street');
            },
            onStartTrick:(presetId,preset)=>{
              try{
                const ok=Boolean(world?.actStreetPlay?.('trick-start',{presetId}));
                if(ok){
                  toast(localizedText({
                    zh:`已开始「${preset?.name||presetId}」：按 1–5 或点击按钮踩拍`,
                    en:`Started "${presetId}": press 1–5 or click buttons on the beat`,
                  }));
                }else{
                  toast(explainStreetFail('trick-start',presetId));
                }
              }catch{toast(localizedText({zh:'节拍套路启动异常，请稍后重试',en:'Failed to start trick.'}));}
              void renderCard('street');
            },
            onTrickInput:handleTrickInputAction,
            onCancelTrick:()=>{
              try{
                const ok=Boolean(world?.actStreetPlay?.('trick-cancel','manual'));
                toast(ok?uiMod.streetTrickFeedbackText({type:'cancel'}):explainStreetFail('trick-cancel'));
              }catch{toast(localizedText({zh:'结束节拍失败，请稍后重试',en:'Failed to cancel trick.'}));}
              void renderCard('street');
            },
          });
          if(streetState?.trick?.phase==='active'){
            if(!streetRefreshTimer){
              streetRefreshTimer=setInterval(()=>{
                if(drawer.hidden||activeKind!=='street'){stopStreetRefresh();return;}
                const cur=world?.getStreetPlayState?.();
                if(!cur?.trick||cur.trick.phase!=='active'){stopStreetRefresh();}
                void renderCard('street');
              },250);
            }
          }else{
            stopStreetRefresh();
          }
        }
        bodySlot.replaceChildren?.();
        while(bodySlot.firstChild)bodySlot.removeChild(bodySlot.firstChild);
        if(card)bodySlot.appendChild(card);
        const wasHidden=drawer.hidden;
        drawer.hidden=false;
        syncTriggerExpanded();
        if(wasHidden&&typeof overlays!=='undefined'&&typeof overlays?.open==='function'){
          overlays.open('v7-expansion-drawer',{
            layer:'activity',
            onClose:()=>{if(!drawer.hidden)closeDrawer();},
            element:drawer,
            restoreFocusEl:triggerBtn||document.activeElement,
          });
        }
        return card;
      };
      for(const [kind,label] of tabSpecs){
        const btn=document.createElement('button');
        btn.type='button';
        btn.className='v7-exp-btn-chip';
        btn.textContent=t(label);
        btn.dataset.expansionTab=kind;
        btn.onclick=()=>{void renderCard(kind);};
        tabButtons.set(kind,btn);
        tabs.appendChild(btn);
      }
      const closeBtn=document.createElement('button');
      closeBtn.type='button';
      closeBtn.className='v7-exp-btn-chip';
      closeBtn.textContent='×';
      closeBtn.setAttribute('aria-label',t('关闭'));
      closeBtn.onclick=closeDrawer;
      bar.appendChild(tabs);
      bar.appendChild(closeBtn);
      drawer.appendChild(bar);
      drawer.appendChild(bodySlot);
      host.appendChild(drawer);
      if(!document.getElementById?.('expansion-drawer-button')){
        const trigger=document.createElement('button');
        trigger.id='expansion-drawer-button';
        trigger.type='button';
        const triggerTitle=localizedText({zh:'出行 / 居家 / 校园医院',en:'City Life: Transit, Home & Campus'});
        trigger.title=triggerTitle;
        trigger.setAttribute('aria-label',triggerTitle);
        trigger.setAttribute('aria-controls','v7-expansion-drawer');
        trigger.setAttribute('aria-expanded','false');
        const labelSpan=document.createElement('span');
        labelSpan.textContent=localizedText({zh:'生活',en:'City Life'});
        trigger.appendChild(labelSpan);
        trigger.onclick=()=>{if(drawer.hidden)void renderCard(activeKind);else closeDrawer();};
        host.appendChild(trigger);
        triggerBtn=trigger;
      }else{
        triggerBtn=document.getElementById('expansion-drawer-button');
      }
      if(typeof overlays!=='undefined'&&typeof overlays?.registerInputReset==='function'){
        try{
          overlays.registerInputReset(reason=>{
            if(reason==='overlay-open'&&!drawer.hidden)closeDrawer();
          });
        }catch{}
      }
      const phoneShellEl=document.getElementById?.('smartphone-shell');
      if(phoneShellEl&&typeof MutationObserver==='function'){
        try{
          new MutationObserver(()=>{
            if(phoneShellEl.open&&!drawer.hidden)closeDrawer();
          }).observe(phoneShellEl,{attributes:true,attributeFilter:['open']});
        }catch{}
      }
      const STREET_TRICK_KEY_ACTIONS=['step-left','step-right','hop','spin','clap'];
      if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
        window.addEventListener('keydown',event=>{
          if(event.isComposing||event.keyCode===229)return;
          if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.repeat)return;
          const idx=event.code?.startsWith?.('Digit')
            ?Number(event.code.slice(5))-1
            :(typeof event.key==='string'&&/^[1-5]$/.test(event.key)?Number(event.key)-1:-1);
          if(idx<0||idx>=STREET_TRICK_KEY_ACTIONS.length)return;
          const activeEl=event.target||document.activeElement;
          const tag=activeEl?.tagName?.toUpperCase?.()||'';
          if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||activeEl?.isContentEditable||activeEl?.closest?.('[contenteditable="true"]'))return;
          if(!session?.started||session?.panel||session?.photography)return;
          if(Boolean($('tools-menu')?.open))return;
          if(phoneShellEl?.open||emoteWheel?.isOpen?.())return;
          if((typeof visible==='function')&&(visible('confirm-dialog')||visible('postcard-lightbox')))return;
          const trick=world?.getStreetPlayState?.()?.trick;
          if(!trick||trick.phase!=='active')return;
          event.preventDefault();
          const action=STREET_TRICK_KEY_ACTIONS[idx];
          if(typeof drawer._handleStreetTrickInput==='function'){
            drawer._handleStreetTrickInput(action);
          }else{
            const ok=Boolean(world?.actStreetPlay?.('trick-input',action));
            if(!ok){
              const feedback=world?.getStreetPlayState?.()?.trick?.lastFeedback;
              const missed=()=>toast(localizedText({zh:'未命中当前节拍，看清下一步提示再按',en:'Missed the beat. Watch the next prompt.'}));
              if(feedback)void loadExpansionPanelsUi().then(ui=>toast(ui.streetTrickFeedbackText(feedback)),missed);
              else missed();
            }
            if(!drawer.hidden&&activeKind==='street')void renderCard('street');
          }
        });
      }
      expansionDrawer=drawer;
      expansionPanels={
        el:drawer,
        open:(kind='transit')=>renderCard(kind),
        render:(kind)=>renderCard(kind),
        close:closeDrawer,
        isOpen:()=>!drawer.hidden,
        getActiveKind:()=>activeKind,
      };
      if(globalThis.window)globalThis.window.__v7ExpansionPanels=expansionPanels;
    }catch{expansionPanels=null;}
  }
}
let frameMetrics,frameScheduler,lastFrameChunk;
let firstWorldFrameWaiter=null;
function notifyFirstWorldFrame(){
  const done=firstWorldFrameWaiter;
  if(!done)return;
  firstWorldFrameWaiter=null;
  done();
}
function waitFirstWorldFrame(timeoutMs=120){
  if(appSuspended||graphicsPaused||typeof requestAnimationFrame!=='function')return Promise.resolve();
  return new Promise(resolve=>{
    let settled=false,timer=0;
    const finish=()=>{
      if(settled)return;
      settled=true;
      if(timer)clearTimeout(timer);
      if(firstWorldFrameWaiter===finish)firstWorldFrameWaiter=null;
      resolve();
    };
    firstWorldFrameWaiter=finish;
    timer=setTimeout(finish,timeoutMs);
  });
}

// Only these two CSS layouts have an opaque, edge-to-edge background.
// The desktop phone and inset panels still show the world around them.
const fullPhoneLayout=globalThis.matchMedia?.('(max-width: 640px) and (orientation: portrait)');
let worldWasCovered=false;
function scheduleTick(){
  if(tickFrame||appSuspended||graphicsPaused)return;
  stopSpawnHydrationDriver();
  tickFrame=requestAnimationFrame(tick);
}

function tick(rafTimestamp){
  tickFrame=0;
  if(appSuspended||graphicsPaused){notifyFirstWorldFrame();return;}
  try{
  frameScheduler.beginFrame(rafTimestamp);
  const now=performance.now(),start=Math.max(last,now-250);last=now;
  const welcomeReducedMotion=!session.started && Boolean(
    typeof hudMotionMediaQuery!=='undefined'&&hudMotionMediaQuery
      ? hudMotionMediaQuery.matches
      : window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
  const welcomeStaticCover=!session.started && welcomeReducedMotion;
  const preparingWelcome=welcomeStreaming && !session.started;
  frameScheduler.runStage('sim',()=>{
    if(!manualSimulation && !preparingWelcome && !welcomeStaticCover){
      const advanceClock=explorationVisible()&&!$('smartphone-shell')?.open;
      const inCarpool=friendsPanel?.isPassenger();
      if(inCarpool)friendsPanel.stepCarpool(now);
      const simulate=(step,controls,present)=>{
        if(!inCarpool&&audioInForeground())stepTaxi(step);
        if(!advanceClock&&activities?.getSnapshot().mode==='fishing')return;
        let movement=controls;
        if(preparedFood?.until>now&&Number.isFinite(preparedFood.walkSpeedBoost)&&!controls.run&&(controls.forward||controls.right)&&
            world.getTravelState().mobility.mode==='walk'){
          movement={...controls,walkSpeedBoost:preparedFood.walkSpeedBoost};
        }
        world.update(step,taxiPassenger||inCarpool?{}:movement,advanceClock,now,present);
        if(startup && !startup.has('input-ready') && advanceClock && !world.getTravelState().blocked){
          startup.mark('input-ready');
          if(typeof performance?.mark==='function'){try{performance.mark('r14-input-ready');}catch{}}
        }
        if(advanceClock&&!taxiPassenger&&!inCarpool){
          if(activities?.getSnapshot().mode==='driver_job'){
            const sample=world.getDeliveryEvidence?.();
            if(sample?.dtMs>0)stepDriverJob(sample.dtMs/1000);
          }else scooterSession?.sampleDelivery();
        }
      };
      // Hold one step so the final update can present before its delivery sample.
      let pendingStep,pendingControls;
      runActorFrame(input.consumeFrame(start,now),(step,controls)=>{
        if(pendingControls!==undefined)simulate(pendingStep,pendingControls,false);
        pendingStep=step;
        pendingControls=controls;
      });
      if(pendingControls!==undefined)simulate(pendingStep,pendingControls,true);
      syncMotionActivity();
      if(advanceClock&&!inCarpool){
        const advGen=deliveryNavGen;
        const advance=scooterSession?.advanceDelivery();
        if(advance)void advance.then(result=>{
          if(advGen!==deliveryNavGen)return;
          if(result.code!==economyCodes.INVALID_RIDE_EVIDENCE)deliveryFeedback=result.ok?undefined:{errorCode:result.code};
        });
        const shared=phoneEconomy?.sharedRide;
        if(!shared)void scooterSession?.observeMobility();
        else if(!sharedTransition&&sharedEndAt===undefined&&world.getTravelState().mobility.mode==='walk'){
          sharedEndAt=Date.now();
          sharedTransition=reportScooterResult(settleSharedScooter(shared,sharedEndAt))
            .finally(()=>{sharedTransition=undefined;});
        }
      }
    }else input.consumeFrame(now,now);
  });
  frameScheduler.runStage('present',()=>{
    const pose=world.getMapPose(),size=Number(manifest.chunkSize)||1024;
    const key=`${Math.floor(pose.x/size)}_${Math.floor(pose.z/size)}`;
    if(lastFrameChunk!==undefined&&key!==lastFrameChunk)frameMetrics.markCrossChunk();
    lastFrameChunk=key;
    if(undergroundMapFocus.isAutoFocused())syncUndergroundMapFocus();
  });
  frameMetrics.recordStage('chunks',0);
  const preTickStreaming=world.getBetaRenderState?.();
  const welcomeAllVisibleReady=preTickStreaming
    ? Boolean(preTickStreaming.welcomeHeroReady && preTickStreaming.neighborhoodReady && preTickStreaming.welcomeChunksReady)
    : !welcomeStreaming;
  if(!session.started && (welcomeStreaming || !welcomeAllVisibleReady)){
    if(bootPrefetchMachine.phase===BOOT_PHASES.BOOTING){
      bootPrefetchMachine.startWelcomeReveal({isMobile:isMobileDevice});
    }
    ensureWelcomeBudgetAuth(bootPrefetchMachine.phase);
    const recentFrameMs=frameMetrics.getSnapshot?.().lastFrameMs;
    const coverStillOpaque=$('welcome')?.dataset?.sceneReady!=='true';
    const budgetMs=coverStillOpaque
      ? 12
      : startupBudgetController.computeBudgetMs(frameScheduler,{recentFrameMs});
    frameScheduler.drainBudget('chunks',{forceUrgent:true,budgetMs});
  }else if(session.started){
    if(bootPrefetchMachine.phase!==BOOT_PHASES.PLAYING){
      bootPrefetchMachine.completeEnter({isMobile:isMobileDevice});
    }
    releaseWelcomeBudgetAuth();
    world.pumpStreaming();
  }else{
    const prefetchSnap=bootPrefetchMachine.update({
      welcomeChunkReady:true,
      documentHidden:document.hidden,
      recentFrameMs:frameMetrics.getSnapshot?.().lastFrameMs,
      isMobile:isMobileDevice,
    });
    driveWelcomeIdlePrefetch(prefetchSnap);
    world.pumpStreaming();
  }
  // The map and passport own navigation input during route planning.
  // Keep their panels live while the 3D background waits for the new route.
  // Menus need a quiet background, while movement and live photography keep
  // their normal render cadence and resolution. Simulation remains unchanged.
  const panelThrottled=Boolean(session.panel);
  const routePanel=planningPoi&&(visible('map-panel')||visible('journey-panel'));
  // Keep the first welcome image on screen while the remaining chunks commit.
  // Render the finished neighborhood together, or resume immediately on entry.
  const waitingForWelcomeNeighborhood=preparingWelcome && lastRender>0;
  const builtWelcomeNeighborhood=waitingForWelcomeNeighborhood && world.hasBuiltNeighborhood();
  if(startup && !startup.has('neighborhood-ready') && (builtWelcomeNeighborhood || session.started && world.hasBuiltNeighborhood())){
    startup.mark('neighborhood-ready');
  }
  if(startup && session.started && startup.has('neighborhood-ready') && !startup.has('catalog-warmup') && world.hasBuiltNeighborhood()){
    startup.mark('catalog-warmup');startup.allowWarmup();allowSignFonts();
  }
  if(builtWelcomeNeighborhood)performance.mark('city-welcome-neighborhood-ready');
  const streamingStatus=world.getBetaRenderState?.();
  const loadedChunks=Number(streamingStatus?.loadedChunks??streamingStatus?.loaded??0);
  const welcomeChunksReady=streamingStatus?.welcomeChunksReady===true;
  const hasValidWelcomeNeighborhood=streamingStatus
    ?(welcomeChunksReady && loadedChunks>0)
    :(world.hasBuiltNeighborhood() && !world.getTravelState().loading);
  const welcomeHeroReady=streamingStatus
    ?(loadedChunks>0 && (typeof streamingStatus.welcomeHeroReady==='boolean'
      ? streamingStatus.welcomeHeroReady
      : (streamingStatus.welcomeChunksReady && streamingStatus.neighborhoodReady)))
    :hasValidWelcomeNeighborhood;
  const welcomeHeroFallbackReady=Boolean(
    streamingStatus?.failedChunks>0
    && welcomeChunksReady
    && loadedChunks>0
    && now>=12000
  );
  const welcomeNeighborhoodReady=waitingForWelcomeNeighborhood && hasValidWelcomeNeighborhood;
  if(hasValidWelcomeNeighborhood||session.started){
    welcomeStreaming=false;
    if(session.started){
      bootPrefetchMachine.completeEnter({isMobile:isMobileDevice});
      releaseWelcomeBudgetAuth();
    }else if(hasValidWelcomeNeighborhood && welcomeHeroReady && streamingStatus?.neighborhoodReady){
      const idleSnap=bootPrefetchMachine.update({
        welcomeChunkReady:true,
        documentHidden:document.hidden,
        isMobile:isMobileDevice,
      });
      releaseWelcomeBudgetAuth();
      driveWelcomeIdlePrefetch(idleSnap);
    }
  }
  const welcomeShadersReady=streamingStatus?.welcomeShadersReady!==false;
  const welcomeSceneReady=!welcomeStreaming && (welcomeHeroReady || welcomeHeroFallbackReady) && !welcomeStaticCover;
  const welcomeRenderReady=welcomeSceneReady && welcomeShadersReady;
  frameScheduler.runStage('render',()=>{
    const warmingWelcomeShaders=!session.started && !welcomeStaticCover && !welcomeShadersReady;
    const shouldRenderWelcome=!welcomeStaticCover || lastRender===0;
    const waitingForHiddenHero=!session.started && !welcomeRenderReady && !warmingWelcomeShaders && lastRender>0;
    const covered=!session.photography&&session.panel!=='photo-preview'&&encodingRequest==null&&
      !firstWorldFrameWaiter&&(isCharacterCreatorOpen()||
        (fullPhoneLayout?.matches&&$('smartphone-shell')?.open));
    // Keep simulation, streaming and UI running. Force a fresh frame on the
    // first uncovered tick, including a transition into camera or preview.
    if(covered&&lastRender>0){worldWasCovered=true;return;}
    if(worldWasCovered&&!document.hidden){lastRender=0;worldWasCovered=false;}
    if(!document.hidden && !routePanel && shouldRenderWelcome && !waitingForHiddenHero &&
       (warmingWelcomeShaders || welcomeNeighborhoodReady || (!waitingForWelcomeNeighborhood && (!panelThrottled || lastRender===0 || now-lastRender>=1000/30)))){
      world.render(now);
      if(!session.started && !welcomeStaticCover && welcomeRenderReady)welcomeFrames++;
      if(welcomeRenderReady && welcomeFrames>=2 && $('welcome').dataset.sceneReady!=='true'){
        world.setWelcomeCoverRevealed?.(true);
        $('welcome').dataset.sceneReady='true';
      }
      if(!warmingWelcomeShaders)lastRender=now;
    }
  });
  frameScheduler.runStage('ui',()=>{
    if(session.started){
      const walletDt=walletTickerLast?Math.min(120,Math.max(0,now-walletTickerLast)):0;
      walletTickerLast=now;
      if(walletTicker){
        let displayValue=NaN;
        try{displayValue=walletTicker.tick(walletDt);}catch{}
        const walletEl=$('wallet-balance');
        if(walletEl&&Number.isFinite(displayValue)){
          const expected=Math.round(displayValue).toLocaleString('zh-CN');
          if(walletEl.textContent!==expected)walletEl.textContent=expected;
        }
      }
      feedAudioEventBridge(now);
      syncTransitPisTicker(now);
      if(!session.photography)syncClockControls();
    }
    // Arrival or venue portal transitions can switch the E target inside one HUD
    // interval. Publish it in the same frame before accepting another input.
    const walkStopped=auto&&!world.getTravelState().autoWalk;
    if(walkStopped){auto=false;syncRouteLocale();}
    const rawVenue=session.started&&explorationVisible()?world.getVenueInteraction?.():null;
    if(typeof syncPortalEligibility==='function')syncPortalEligibility(rawVenue);
    const venuePortalKey=rawVenue?`${rawVenue.inside?'in':'out'}:${rawVenue.venue?.portalId??rawVenue.venue?.id??''}`:'';
    const venueChanged=venuePortalKey!==lastVenuePortalKey;
    if(venueChanged)lastVenuePortalKey=venuePortalKey;
    if(walkStopped||venueChanged||now-lastStreetHud>=(activities?.getSnapshot().mode==='fishing'?33:100)){
      lastStreetHud=now;syncStreetPlay();
      friendsPanel?.updateCarpoolControls();
      if($('smartphone-shell')?.open){
        taxiPhoneRefresh?.();
        driverPhoneRefresh?.();
      }
      syncDirectionDHud();
      stepSoloRideChallenge(now);
      hud?.syncRideHud?.({...world.getTravelState?.(),photoMode:!explorationVisible()});
    }
    if(!preparingWelcome && audio && now-lastAudio>100){lastAudio=now;audio.update(world.getAmbience());}
    if(!preparingWelcome && hud && journey && now-lastHud>500){
      syncAudioSettings();
      lastHud=now;const state=world.getState();journey.observeDistance(state.distanceWalked,state.mobility?.distanceRidden);syncBikeControls(state.mobility);
      const nearbyBuilding=(session.started && !session.photography && typeof world.getNearbyBuildingDirectory==='function')
        ?(world.getNearbyBuildingDirectory(state.x,state.z,26,3)?.[0]??null)
        :null;
      if(hudPresenter){
        hudPresenter.present({hidden:!session.started||session.photography,building:nearbyBuilding,locale:getLocale()},now);
      }else if(session.started && !session.photography && typeof hud.updateBuildingPlate==='function'){
        hud.updateBuildingPlate(nearbyBuilding);
      }else{
        hud?.updateBuildingPlate?.(null);
      }
      if(new URLSearchParams(location.search).has('inspect')){const c=$('world');c.dataset.worldState=JSON.stringify(state);c.dataset.npcStates=JSON.stringify(world.getNpcStates());c.dataset.sceneEvidence=JSON.stringify(world.getSceneEvidence());}
      const foreground=explorationVisible(),newDiscoveries=[];
      if(foreground&&lastWalkPosition){
        const district=districtAt(lastWalkPosition,districtBoundaries);
        if(district&&journey.exploration.cross(district.name))saveProgress();
        lastWalkPosition=null;
      }
      const stop=foreground&&route?.itineraryStopKey?journey.exploration.current():null;
      if(stop&&stop.key===route.itineraryStopKey&&journey.exploration.arrive(world.getScenicArrival(stop.destination))){
        cancelRoute();
        const {reflection}=itineraryChapter(journey.exploration.snapshot().active?.id,stop.key);
        toast(reflection||message`已到达 ${t(stop.name)}。按 B 查看主题路线。`);
      }
      const arrivals=foreground?state.arrivals??[]:[],eligibleIds=new Set(arrivals.map(a=>a.poiId));
      for(const arrival of arrivals){
        const id=arrival.poiId;if(!visitSince.has(id))visitSince.set(id,now);
        if(now-visitSince.get(id)>10000&&!visited.has(id)){
          visited.add(id);
          if(journey.discover({id,name:arrival.name},undefined,arrival)&&!announcedDiscoveries.has(id)){
            announcedDiscoveries.add(id);newDiscoveries.push({id,name:arrival.name});
          }
          const guide=audioGuideFor(id,currentTime);
          if(guide&&audio?.guidePreferences().autoPlay){
            const current=audio.guideState();
            if(!(current.id===guide.id&&['loading','playing'].includes(current.status)))void playAudioGuide(guide);
          }
          saveProgress();
        }
      }
      for(const id of visitSince.keys())if(!eligibleIds.has(id))visitSince.delete(id);
      // Let the world's bounded stall controller try a swept side step at
      // corners. Cancelling here every 500 ms preempts its two-second timer.
      if(state.blocked&&auto&&!['chunk-loading','chunk-unavailable','actor-collision','vehicle-collision','building-collision','street-furniture'].includes(state.blocked.code)){auto=false;world.setAutoWalk(false);syncRouteLocale();if(state.blocked.message)toast(state.blocked.message,{safety:true});}
      hud.setArrivalBanner(arrivalBanner.update({now,district:foreground?districtAt(state,districtBoundaries):null,newDiscoveries,visible:foreground}));
      expireToastIfDue();
      updateInteractionHint();syncDesktopKeyHintLayout();stepDeliveryAutoAdvance();hud.update(hudState(state));syncPhoneStatus();syncRouteLocale();updatePassport();
      if(visible('map-panel'))drawMap();
      if(foreground){
        const clockHour=world.getClockState?.({roaming:true})?.hour;
        const rushWave=Number.isFinite(clockHour)?getNightMarketRushWave({hour:clockHour,weather:state.weather}):null;
        if(rushWave?.active&&rushWave.waveId&&rushWave.waveId!==announcedRushWaveId&&nightMarketPosition()){
          announcedRushWaveId=rushWave.waveId;
          toast(localizedText({zh:'🌙 坡子街夜市正在爆单：双拼/三拼小单享 2%–3% 现做加奖',en:'🌙 Pozi Street night market rush: small 2–3% bonus on combo orders'}));
        }
        if(state.distanceMeters>12&&easterEggFeed){
          const mappedActivity=EASTER_EGG_ACTIVITY_MAP[state.mobility?.mode]??state.mobility?.mode;
          const eggResult=easterEggFeed.evaluateTrigger({
            nowSeconds:now/1000,
            district:districtAt(state,districtBoundaries)?.name??null,
            hour:clockHour,
            weather:state.weather,
            activity:mappedActivity,
            recentAction:currentEasterEggAction(now),
          });
          const eggCopy=eggResult?.egg?.line??eggResult?.egg?.text??'';
          if(eggResult?.triggered&&eggCopy){
            toast(`💬 ${eggCopy}`);
          }
        }
      }
    }
    if(now-lastHousingRefresh>=1000){
      lastHousingRefresh=now;
      syncPrivateGarage();
    }
    if(now-lastSave>30000){lastSave=now;saveProgress();}
  });
  if(!welcomeStaticCover)scheduleTick();
  }finally{notifyFirstWorldFrame();}
}

async function loadEnvironmentObjects(manifest,preloaded=undefined){
 if(!manifest.environmentObjects)return null;
 const binding=manifest.environmentObjects;if(binding.catalogFile!=='data/environment-objects.json')throw new Error(t('环境资料路径不受支持'));
 let bytes;
 if(preloaded!==undefined){
  if(preloaded.error)throw preloaded.error;
  if(!preloaded.ok)throw new Error(t('无法加载环境资料'));
  bytes=preloaded.bytes;
 }else{
  const response=await fetch('./'+binding.catalogFile);if(!response.ok)throw new Error(t('无法加载环境资料'));
  bytes=await response.arrayBuffer();
 }
 const hash=await sha256(bytes);
 if(hash!==binding.catalogSha256)throw new Error(t('环境资料与当前地图版本不一致'));return JSON.parse(new TextDecoder().decode(bytes));
}
function ensureCityFontStylesheet(){
 if(typeof document==='undefined'||!document.head)return;
 if(document.head.querySelector('link[data-city-font-sheet],link[href*="city-sans.css"]'))return;
 const link=document.createElement('link');
 link.rel='stylesheet';
 link.href='./assets/fonts/city-sans.css';
 link.dataset.cityFontSheet='true';
 document.head.appendChild(link);
}
function queueBackgroundCatalogs(){
 const object=data=>data && typeof data==='object';
 const catalog=(id,validate,apply)=>startup.enqueue(id,async()=>{
   await ensureGameplayRuntime();
   const data=await loadOptionalJson('./data/'+id+'.json',validate);
   if(data){apply(data);refreshGuideContent();}
 });
 const dialogue=()=>{if(_npcDialogueMod?.createDialoguePicker)dialoguePicker=createDialoguePicker(npcDialoguesV2,npcDialogues,{useLocalFallback:true});};
 function refreshGuideContent(){
   hud?.setGuideContent({narratives:poiNarratives,narrativesEn:poiNarrativesEn,audioGuidesV2,audioGuidesEn,poiVisuals});
   if(session.panel)syncLocale();
 }
 catalog('pack6-art',validPack6Art,data=>{pack6Art=data;hud?.setPack6Art(data);});
 catalog('poi-narratives',validNarratives,data=>{poiNarratives=data;experience?.setNarratives(data);});
 catalog('npc-dialogues',validNpcDialogues,data=>{npcDialogues=data;dialogue();});
 catalog('npc-dialogues-v2',validNpcDialoguesV2,data=>{npcDialoguesV2=data;dialogue();});
 catalog('audio-guides-v2',validAudioGuidesV2,data=>{audioGuidesV2=data;});
 catalog('walk-stories',validWalkStories,data=>{walkStories=data;});
 catalog('poi-chronicles',validPoiChronicles,data=>{poiChronicles=data;});
 startup.enqueue('poi-visuals',async()=>{await ensureGameplayRuntime();poiVisuals=await loadPoiVisuals();refreshGuideContent();});
 catalog('sources',object,data=>{sources=data.sources??data;});
 catalog('data-report',object,data=>{report=data;});
 catalog('poi-narratives-en',validPoiNarrativesEn,data=>{poiNarrativesEn=data;registerPlaceNames(pois,data);});
 startup.enqueue('audio-guides-en',async()=>{
   await ensureGameplayRuntime();
   const data=await loadOptionalJson('./data/audio-guides-en.json',validAudioGuidesEn);
   if(data){audioGuidesEn=data;refreshGuideContent();}
 });
 catalog('walk-stories-en',validWalkStoriesEn,data=>{walkStoriesEn=data;});
 prioritizeCatalogs(session.panel);
}
function prioritizeCatalogs(panel){
 const english=getLocale()==='en';
 const keys=panel==='settings-panel'?['sources','data-report']:
   panel==='npc-dialog'?['npc-dialogues-v2','npc-dialogues']:
   ['guide-panel','place-panel','journey-panel','map-panel'].includes(panel)?
     ['poi-narratives','audio-guides-v2','poi-visuals','poi-chronicles','walk-stories']:[];
 startup?.prioritize(english?['poi-narratives-en','audio-guides-en','walk-stories-en',...keys]:keys);
 // A requested panel can pause neighborhood building before idle warmup starts.
 if(keys.length)startup?.allowWarmup();
}

async function readEntryCity(currentCityId){
 let city=buildInfo?.cityDescriptors?.find(item=>item.id===currentCityId);
 if(!city?.spawnPresets || !city.networkHash){
   const [cityManifest,shared]=await Promise.all([loadJson('./cities/changsha/manifest.json'),loadJson('./shared-assets/catalog.json')]);
   const context=createCityContext({cityManifest,sharedCatalog:shared.assets});
   city={...cityManifest,networkHash:context.networkHash,...city};
 }
 return city;
}

async function boot(){try{
 // The first visit can exceed the browser's default 250 timing entries
 // before the worker takes control, including the spawn chunk and textures.
 if(isSecureContext&&'serviceWorker' in navigator)performance.setResourceTimingBufferSize?.(1024);
 // T=0ms: fire core world JSON & spawn chunk (-4_1) requests in parallel before any awaits
 const textureManifestPrefetchPromise=typeof prefetchExternalTextureManifest==='function'
  ?prefetchExternalTextureManifest('./data/texture-manifest.json').catch(()=>null)
  :fetch('./data/texture-manifest.json').catch(()=>null);
 void fetch('./assets/models/landmarks/catalog.json',{cache:'default'}).catch(()=>null);
 const manifestPromise=loadJson('./data/world-manifest.json');
 const environmentObjectsPromise=fetch('./data/environment-objects.json')
  .then(async r=>r.ok?{ok:true,bytes:await r.arrayBuffer()}:{ok:false})
  .catch(error=>({ok:false,error}));
 const environmentObjectsReady=Promise.all([manifestPromise,environmentObjectsPromise])
  .then(([worldManifest,environmentObjectsPreload])=>loadEnvironmentObjects(worldManifest,environmentObjectsPreload));
 const poisPromise=loadPoisJson();
 const buildingAssetsPromise=loadJson('./data/building-assets.json');
 const heightEvidencePromise=loadHeightEvidenceJson();
 const exteriorCatalogPromise=loadBuildingExteriorsJson();
 const publicAreasPromise=loadJson('./data/public-areas.json');
 const facadeData=Promise.all([
  Promise.resolve(null),
  loadOptionalJson('./data/water-bodies.json',data=>Array.isArray(data?.bodies)),
 ]);
 const spawnPrefetch=manifestPromise.then(m=>{
  const size=Number(m?.chunkSize)||1024;
  return m?.chunks?.['-4_1']?prefetchSpawnChunk({...m,start:{x:-4*size,z:1*size}}):null;
 }).catch(()=>null);
 for(const p of [manifestPromise,environmentObjectsReady,poisPromise,buildingAssetsPromise,heightEvidencePromise,exteriorCatalogPromise,publicAreasPromise])p.catch(()=>{});
 const currentCityId=buildInfo?.cityDescriptors?.find(item=>!item.demo)?.id??'changsha';
 const entryCityPromise=readEntryCity(currentCityId);
 entryCityPromise.catch(()=>{});
 const launchUrl=new URL(location.href);
 const legacyLanInvite=location.protocol==='http:' && launchUrl.searchParams.getAll('room').length===1 &&
   /^[a-z0-9]{4,12}$/i.test(launchUrl.searchParams.get('room')) &&
   !launchUrl.searchParams.has('server') && !launchUrl.searchParams.has('offline');
 const offline=new URLSearchParams(location.search).get('offline')==='1';
 let invitationStorage;
 try{invitationStorage=window.sessionStorage;}catch{}
 const invitationSession=createInvitationSession({storage:invitationStorage,origin:location.origin});
 let entryIntent,invalidLink=false;
 try{
   if(legacyLanInvite){
     invitationSession.clear();
     launchUrl.searchParams.delete('room');
   }
   entryIntent=parseEntryIntent(launchUrl.href,{cityId:currentCityId,session:invitationSession,replaceUrl:path=>{
     const clean=new URL(path,location.origin);
     if(offline)clean.searchParams.set('offline','1');
     history.replaceState(history.state,'',clean);
   }});
 }catch{invalidLink=true;}
 startup=createStartupStages();
 const startupStageOrder=['start-button-ready','first-3d-frame','neighborhood-ready','input-ready'];
 const syncStartupProgress=snapshot=>{
  const bar=$('welcome-boot-progress');
  if(!bar||!snapshot)return;
  const doneCount=startupStageOrder.filter(s=>snapshot.stages?.includes(s)).length;
  const pct=Math.round((doneCount/startupStageOrder.length)*100);
  bar.setAttribute('aria-valuemin','0');
  bar.setAttribute('aria-valuemax','100');
  bar.setAttribute('aria-valuenow',String(pct));
  bar.dataset.stage=snapshot.currentStage||'booting';
  const fill=bar.querySelector('span');
  if(fill&&pct>0)fill.style.width=`${pct}%`;
 };
 startup.subscribe?.(syncStartupProgress);
 syncStartupProgress(startup.getProgress?.());
 diagnostics=createBetaDiagnostics({buildInfo});
 phoneOS=createSmartphoneOS();
 const narrowMap=window.matchMedia('(max-width: 700px)');
 const syncMapLegend=()=>{$('map-metro-legend').open=!narrowMap.matches;};
 syncMapLegend();
 narrowMap.addEventListener('change',syncMapLegend);
 let initialLocale;
 try { initialLocale=readLocale(window.localStorage); } catch { initialLocale=undefined; }
 syncStaticLocale=bindStaticLocale(document);
 void setLocaleAsync(initialLocale,()=>{
   if(getLocale()==='en'&&syncStaticLocale)syncLocale();
 }).catch(()=>{});
 try{
   profileMetadata=await portableLedger('readonly',(_store,record)=>record);
   const local=readProgress();
   if(profileMetadata&&local?.portableImport!==profileMetadata.importId){
     localStorage.setItem(PROGRESS_KEY,JSON.stringify(importedProgress(profileMetadata,local)));
   }
 }catch{}
 const saved=readProgress();
 syncWelcomeSave(saved);
 const pendingResident=!saved?readPendingResidentDraft():null;
 let initialAppearance=saved?.characterIdentity??pendingResident?.appearance;
 if(!initialAppearance){
  if(saved?.playerAppearance){
   const {readPlayerAppearance}=await loadCharacterCreatorModule();
   initialAppearance=readPlayerAppearance(saved.playerAppearance);
  }else initialAppearance=normalizePlayerAppearance(undefined);
 }
 playerAppearance=normalizeCharacterIdentityV2(initialAppearance);
 const city=await entryCityPromise;
 const spawnPresets=resolveSpawnPresets(city);
 const initialSpawnPresetId=pendingResident?.spawnPresetId||city.defaultSpawnPresetId;
 const ensureCharacterCreator=()=>{
  if(characterCreator)return Promise.resolve(characterCreator);
  return characterCreatorPromise??=loadCharacterCreatorModule().then(({bindCharacterCreator})=>{
   characterCreator=bindCharacterCreator({document,spawnPresets,initialSpawnId:initialSpawnPresetId,getAppearance:()=>playerAppearance,isNewSave:()=>!savedCharacter,onConfirm:(value,{enter,spawnId})=>{
    if(session.started)return;
    invalidateEntryModuleWarmup('confirm');
    if(savedCharacter){
      const saved=readProgress();
      if(saved)localStorage.setItem(PROGRESS_KEY,JSON.stringify({...saved,characterIdentity:value,playerAppearance:encodePlayerAppearance(value)}));
    }else{
      savePendingResidentDraft({appearance:value,name:value?.nickname??'',spawnPresetId:spawnId});
      firstSpawn=pickSpawnPreset(spawnPresets,spawnId);
      invalidateEntryPrewarm();
    }
    newCharacterConfirmed=!savedCharacter;
    playerAppearance=value;
    if(enter){
      pendingConfirmAttempt=createConfirmAttempt('creator-confirm');
      void start();
    }else{
      pendingConfirmAttempt=null;
    }
   }});
   return characterCreator;
  }).catch(error=>{
   characterCreatorPromise=null;
   throw error;
  });
 };
 openCharacterCreator=async options=>{
  try{
    const creator=await ensureCharacterCreator();
    await creator.open(options);
  }catch(error){
    characterCreator?.close?.();
    if(typeof toast==='function')toast(t('造型工坊打开失败，请重试。'),{safety:true,allowInModal:true});
    throw error;
  }
  scheduleEntryModuleWarmup('creator-open');
  if(!session.started&&!appSuspended&&canBackgroundPrewarm()){
    globalThis.setTimeout?.(()=>{
      if(session.started||appSuspended||!canBackgroundPrewarm())return;
      void ensureGameplayRuntime().catch(()=>{});
    },120);
  }
 };
 if(pendingCharacterCreatorOptions){
  const queuedCreatorOptions=pendingCharacterCreatorOptions;
  pendingCharacterCreatorOptions=null;
  void openCharacterCreator(queuedCreatorOptions).catch(()=>{});
 }
 window.addEventListener('pagehide',event=>{
   invalidateEntryModuleWarmup('pagehide');
   if(!event.persisted)characterCreator?.close({restoreFocus:false});
 });
 syncLocale();
 $('welcome-language').onchange=()=>chooseLocale($('welcome-language').value);
 $('welcome-language').onkeydown=$('welcome-language').onkeyup=event=>{
  if(event.code!=='Escape'&&event.code!=='Tab')event.stopPropagation();
 };
 const localHost=/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(location.hostname);
 const requireBetaSession=Boolean(onlineEnabled&&buildInfo?.apiBaseUrl&&buildInfo.target!=='local'&&!localHost&&
   !offline);
 window.addEventListener('keydown',blockRepeatedEscape,true);
 overlays=createOverlayManager({window,document,worldEl:$('world')});
 document.querySelectorAll('[data-close]').forEach(button=>{
   if(!economyPanels[button.dataset.close])button.onclick=dismissPanel;
 });
 for(const id of [...panelIds,'postcard-lightbox','confirm-dialog']){
   const panel=$(id);
   if(!panel)continue;
   panel.setAttribute('role','dialog');
   panel.setAttribute('aria-modal','true');
   panel.tabIndex=-1;
 }
 if($('modal-backdrop'))$('modal-backdrop').onclick=()=>{
   if(visible('confirm-dialog')){settleConfirmDialog(false);return;}
   if(session.panel??welcomePanel)dismissPanel();
 };
 const client=createOnlineClient({apiBaseUrl:buildInfo?.apiBaseUrl});
 const entryAttempts=createEntryAttempts();
 let joiningServer=false;
 const onlinePanelsLoader=createLazyPanelCoordinator({
   load:()=>loadLanPanelModule().then(({bindOnlinePanels})=>bindOnlinePanels({
     document,openPanel:showPanel,onlineEnabled,requireBetaSession,authReturn,
     offline,client,
     cities:buildInfo?.cityDescriptors??[{id:'changsha'}],officialCityWss:buildInfo?.officialCityWss,
     friendCityWss,prepareCharacter(onCreated){
       if(savedCharacter||newCharacterConfirmed||session.started)return false;
       closePanels();
       void openCharacterCreator({onCreated}).catch(()=>{});
       return true;
     },
     readProfile:readLocalPortableProfile,applyProfile:applyLocalPortableProfile,
     joinCity:joinPublicCity,leaveCity:()=>{cancelPendingServerEntry?.();entryAttempts.cancel();cityConnection?.close();},
     networkReady:()=>Boolean(world)&&activityAllowed('switch_network'),profileReady:portableProfileReady,
   })),
   onError:()=>toast(t('账号与联机面板加载失败，请重试。'),{safety:true}),
 });
 onlinePanels={
   scheduleSync(){onlinePanelsLoader.getInstance()?.scheduleSync();},
   disconnect(){onlinePanelsLoader.getInstance()?.disconnect();},
   locale(){onlinePanelsLoader.getInstance()?.locale();},
   requestSignIn(trigger,resume){void onlinePanelsLoader.run(panel=>panel.requestSignIn(trigger,resume));},
   requireAccount(trigger,resume){
     const loaded=onlinePanelsLoader.getInstance();
     if(loaded)return loaded.requireAccount(trigger,resume);
     if(!requireBetaSession||client.signedIn)return false;
     void onlinePanelsLoader.run(panel=>{
       if(!panel.requireAccount(trigger,resume))resume?.();
     },{
       onError:()=>toast(t('登录面板加载失败，请再次点击重试。'),{safety:true}),
     });
     return true;
   },
 };
 $('welcome-account').disabled=false;
 $('settings-account').hidden=$('online-account').hidden=!onlineEnabled;
 $('settings-online').hidden=!onlineEnabled;
 $('welcome-online').disabled=$('home-official').disabled=!onlineEnabled;
 for(const id of ['welcome-account','home-signin','settings-account','online-account','settings-profile','settings-online','welcome-online','home-official']){
   const el=$(id);
   if(!el)continue;
   const lazyClick=event=>{
     const target=event?.currentTarget??el;
     const revision=panelRevision;
     void onlinePanelsLoader.run(()=>{
       if(id.startsWith('settings-')&&(revision!==panelRevision||!visible('settings-panel')))return;
       if(typeof el.onclick==='function'&&el.onclick!==lazyClick)el.onclick({currentTarget:target});
     });
   };
   el.onclick=lazyClick;
 }
 if(requireBetaSession||authReturn){
   void onlinePanelsLoader.preload();
 }
 const serverButton=$('settings-rooms'), serverEnter=$('server-enter'), serverStatus=$('server-status');
 const syncEntryButton=()=>{
   const target=entryIntent?.target;
   serverEnter.disabled=!hud || joiningServer || !target || target.type==='community'&&!isCommunityConfirmation(target.confirmation,target.endpoint);
 };
 cancelPendingServerEntry=()=>{
   if(!joiningServer)return;
   entryAttempts.cancel();
   joiningServer=false;
   syncEntryButton();
 };
 mountServerPanel({container:$('server-controls'),getCity:()=>city,getDraft:()=>({spawnChoice:firstSpawn?.id??city.defaultSpawnPresetId}),
   initialIntent:entryIntent,invitationSession,officialAvailable:Boolean(buildInfo?.officialCityWss),
   onSelect(intent){
     cancelPendingServerEntry();
     entryIntent=intent;serverStatus.textContent='';syncEntryButton();}});
 syncEntryButton();
 for(const trigger of document.querySelectorAll('[data-server-panel]')){
   trigger.hidden=!onlineEnabled||offline;
   trigger.onclick=()=>showPanel('server-panel',trigger);
 }
 const enterSelected=async()=>{
   const intent=entryIntent;
   if(!intent || !world || !activityAllowed('switch_network'))return;
   if(intent.target.type==='official'&&!client.signedIn){
     onlinePanels.requestSignIn(serverEnter,()=>{showPanel('server-panel');void enterSelected();});
     return;
   }
   if(!savedCharacter&&!newCharacterConfirmed&&!session.started){
     closePanels();
     void openCharacterCreator({onCreated:()=>{showPanel('server-panel');void enterSelected();}}).catch(()=>{});
     return;
   }
   onlinePanels.disconnect();
   const attempt=entryAttempts.start(intent);
   joiningServer=true;
   syncEntryButton();
   try{
     const options=await prepareEntryConnection({attempt,city,officialEndpoint:buildInfo?.officialCityWss,
       requestOfficialTicket:(...args)=>client.requestCityTicket(...args)});
     if(!attempt.active())return;
     if(!options){
       joiningServer=false;
       closePanels();
       if(!session.started)await (savedCharacter?continueJourney():start());
       syncEntryButton();
       return;
     }
     serverStatus.textContent=t('正在连接城市…');
     await joinPublicCity({...options,host:options.confirmedHost,active:attempt.active,onStatus(next,line){
       if(!attempt.active())return;
       joiningServer=false;
       syncEntryButton();
       serverStatus.textContent=next==='joined'?t('已连接线路')+' '+line:t('在线连接失败，请核对地址和城市版本。');
       if(next==='joined')invitationSession.clear();
     }});
   }catch(error){
     if(!attempt.active())return;
     joiningServer=false;
     syncEntryButton();
     const errors={PACK_MISMATCH:'服务器城市版本与本机不兼容。',ROOM_FULL:'房间已满。',
       ROOM_EXPIRED:'邀请已失效。',ROOM_UNAVAILABLE:'本站暂未开放私密房。'};
     serverStatus.textContent=t(errors[error.code]??'在线连接失败，请核对地址和城市版本。');
   }
 };
 serverEnter.onclick=enterSelected;
 const lanAvailable=lanControlEnabled||Boolean(friendCityWss);
 const lanFriendOnly=!lanControlEnabled&&Boolean(friendCityWss);
 $('welcome-lan').disabled=!lanAvailable;
 $('settings-lan').hidden=!lanAvailable;
 $('lan-local').hidden=!lanControlEnabled;
 $('lan-friend-room').hidden=!friendCityWss;
 if(lanFriendOnly){
   const label=t('好友房间');
   $('welcome-lan').textContent=label;
   if($('settings-lan'))$('settings-lan').textContent=label;
   if($('lan-title'))$('lan-title').textContent=label;
 }
 if(lanAvailable){
   const lanPanelLoader=createLazyPanelCoordinator({
     load:()=>loadLanPanelModule().then(({bindLanPanel})=>bindLanPanel({document,openPanel:showPanel,lanControlEnabled,friendRoomsEnabled:Boolean(friendCityWss)})),
     onError:()=>toast(t('局域网与好友房间面板加载失败，请重试。'),{safety:true}),
   });
   const openLazyLan=event=>{
     const target=event?.currentTarget;
     void lanPanelLoader.run(panel=>panel?.open({currentTarget:target}));
   };
   $('welcome-lan').onclick=$('settings-lan').onclick=openLazyLan;
 }
 homeMenu=bindHomeMenu({document,buildInfo,showPanel});
 bindWelcomeStarts(onlinePanels.requireAccount);
 const hasLocalSave=Boolean(readProgress());
 savedCharacter=hasLocalSave;
 setWelcomeEntryDisabled(false);
 if(hasLocalSave){
   $('start-button').setAttribute('aria-busy','true');
 }else{
   $('start-button').removeAttribute('aria-busy');
 }
 $('welcome').dataset.bootState='loading';
 setWelcomeBootStatus(t('读取城市与景点资料 1/3…'));
 $('loading').hidden=true;$('welcome').hidden=false;
 if(!serverButton.hidden && (invalidLink || ['community','invitation'].includes(entryIntent?.target.type))){
   showPanel('server-panel',serverButton);
   serverStatus.textContent=t(invalidLink?'邀请链接无效。':entryIntent.target.type==='invitation'?'已选择邀请中的好友房间。':'请核对社区服域名。');
 }
 startup.mark('start-button-ready');
 const [[worldManifest,poiData,buildingAssets,heightEvidence,exteriorCatalog,publicAreas],environmentObjects,[districtData,waterBodies]]=await Promise.all([
  Promise.all([
   manifestPromise,poisPromise,
   buildingAssetsPromise,
   heightEvidencePromise,
   exteriorCatalogPromise,publicAreasPromise,
  ]),
  environmentObjectsReady,
  facadeData,
 ]);
 manifest=worldManifest;
 publicAreaCatalog=publicAreas;
 const placeRecords=Array.isArray(poiData)?poiData:poiData.records;
 pois=productionPlaces(withCompoundPlaces(placeRecords));
 registerPlaceNames(pois);
 passportLedger=createPassportLedger(placeRecords);trail=createBreadcrumbTrail();
 districtBoundaries=compileDistrictBoundaries(districtData,manifest.origin);
 const districtContext=createDistrictFacadeContext({districts:districtBoundaries,waterBodies});
 setWelcomeBootStatus(t('正在准备街区 2/3 · 加载出生街景…'));
 const perfOptions=new URLSearchParams(location.search);
 frameMetrics=createFrameMetrics();
 const maxRenderReservation=DEFAULT_FRAME_BUDGET_MS-DEFAULT_STAGE_QUOTAS_MS.sim-
   DEFAULT_STAGE_QUOTAS_MS.chunks-DEFAULT_STAGE_QUOTAS_MS.ui-DEFAULT_STAGE_QUOTAS_MS.headroom;
 frameScheduler=createFrameBudgetScheduler({metrics:{
   ...frameMetrics,
   // Preserve a chunks allowance after a slow render. Metrics retain the full sample.
   renderP95:()=>Math.min(frameMetrics.renderP95(),maxRenderReservation),
 }});
  if(heightEvidence?.__chunkedHeightEvidenceConfig&&buildingAssets?.sourceSha256&&heightEvidence.index?.sourceSha256!==buildingAssets.sourceSha256){
   throw new TypeError('建筑高度资料与当前城市源数据版本不一致，请重新导入高度资料。');
  }
  const buildingHeightEvidenceResolver=heightEvidence?.__chunkedHeightEvidenceConfig
   ?createChunkedHeightEvidenceResolver({index:heightEvidence.index,loadChunkHeightEvidence:heightEvidence.loadChunkHeightEvidence})
   :null;
  const resolvedHeightEvidence=buildingHeightEvidenceResolver?null:heightEvidence;
  if(exteriorCatalog?.__chunkedExteriorConfig&&buildingAssets?.sourceSha256&&exteriorCatalog.index?.sourceSha256!==buildingAssets.sourceSha256){
   throw new TypeError('Invalid building exterior index identity');
  }
  const buildingExteriorResolver=exteriorCatalog?.__chunkedExteriorConfig
   ?Object.assign(opts=>createChunkedBuildingExteriorResolver({index:exteriorCatalog.index,loadChunkExteriors:exteriorCatalog.loadChunkExteriors},opts),{index:exteriorCatalog.index})
   :null;
  const resolvedExteriorCatalog=buildingExteriorResolver?null:exteriorCatalog;
  welcomeRevealGate=createWelcomeRevealGate({requiredPresentedFrames:2});
  let welcomeMaskReleased=false;
  const tryReleaseWelcomeMask=()=>{
    if(welcomeMaskReleased)return;
    if(!welcomeRevealGate?.getState().canReveal)return;
    welcomeMaskReleased=true;
    welcomeStableForWarmup=true;
    if(typeof window!=='undefined'&&window.__r15WelcomeMaskReleasedAtMs===undefined){
      window.__r15WelcomeMaskReleasedAtMs=performance.now();
    }
    // A fast confirmation can beat the delayed first welcome render. Never
    // switch the live spawn back to welcome geometry during that handoff.
    if(enteringWorld||session.started||pendingStart||resumingJourney)return;
    $('loading').hidden=true;
    if(!isCharacterCreatorOpen()){
      $('welcome').hidden=false;
      world?.setWelcomePreview?.(true);
    }else{
      scheduleEntryModuleWarmup('welcome-stable');
    }
  };
  let firstRevealFrameLatched=false;
  const isFirstRevealProbeEnabled=()=>{
    if(typeof window==='undefined')return false;
    if(window.__enableFirstRevealProbe||window.__r15Probe||window.__r20Probe)return true;
    if(perfOptions.get('debug')==='1'||perfOptions.has('inspect'))return true;
    try{return ['1','true'].includes(localStorage.getItem('debug'));}catch{return false;}
  };
  const latchFirstRevealFrameOnce=renderer=>{
    if(firstRevealFrameLatched||typeof window==='undefined')return;
    if(!welcomeRevealGate?.getState().canReveal)return;
    if(typeof renderer?.getRenderTarget==='function'&&renderer.getRenderTarget()!==null)return;
    const welcomeEl=$('welcome');
    const loadingEl=$('loading');
    const coverVisible=Boolean(welcomeEl&&!welcomeEl.hidden&&getComputedStyle(welcomeEl).display!=='none'&&getComputedStyle(welcomeEl).visibility!=='hidden');
    const loadingVisible=Boolean(loadingEl&&!loadingEl.hidden&&getComputedStyle(loadingEl).display!=='none');
    if(coverVisible||loadingVisible||isCharacterCreatorOpen())return;
    if(!isFirstRevealProbeEnabled()){
      firstRevealFrameLatched=true;
      return;
    }
    const gl=renderer?.getContext?.();
    const w=Number(gl?.drawingBufferWidth||0);
    const h=Number(gl?.drawingBufferHeight||0);
    if(!gl||w<=0||h<=0)return;
    const grid=16;
    let buf=null;
    let bufW=w;
    let bufH=h;
    if(typeof gl.blitFramebuffer==='function'&&typeof gl.createFramebuffer==='function'&&typeof gl.createRenderbuffer==='function'){
      let samples=1;
      try{samples=Number(gl.getParameter(gl.SAMPLES)||0);}catch{samples=1;}
      if(samples===0){
        let fbo=null,rbo=null;
        const prevRead=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
        const prevDraw=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
        const prevRbo=gl.getParameter(gl.RENDERBUFFER_BINDING);
        try{
          fbo=gl.createFramebuffer();
          rbo=gl.createRenderbuffer();
          if(fbo&&rbo){
            gl.bindRenderbuffer(gl.RENDERBUFFER,rbo);
            gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA8,grid,grid);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,fbo);
            gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,rbo);
            if(gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE){
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
              gl.blitFramebuffer(0,0,w,h,0,0,grid,grid,gl.COLOR_BUFFER_BIT,gl.NEAREST);
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fbo);
              const small=new Uint8Array(grid*grid*4);
              gl.readPixels(0,0,grid,grid,gl.RGBA,gl.UNSIGNED_BYTE,small);
              if(gl.getError()===gl.NO_ERROR){
                buf=small;bufW=grid;bufH=grid;
              }
            }
          }
        }catch{
          buf=null;
        }finally{
          try{
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER,prevRead);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,prevDraw);
            gl.bindRenderbuffer(gl.RENDERBUFFER,prevRbo);
            if(fbo)gl.deleteFramebuffer(fbo);
            if(rbo)gl.deleteRenderbuffer(rbo);
          }catch{}
        }
      }
    }
    if(!buf){
      try{
        buf=new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
      }catch{
        return;
      }
    }
    const seen=new Set();
    let sum=0,sumSq=0,count=0;
    for(let gy=0;gy<grid;gy++){
      const py=bufH===grid?gy:Math.min(bufH-1,Math.max(0,Math.floor(((gy+0.5)/grid)*bufH)));
      for(let gx=0;gx<grid;gx++){
        const px=bufW===grid?gx:Math.min(bufW-1,Math.max(0,Math.floor(((gx+0.5)/grid)*bufW)));
        const idx=(py*bufW+px)*4;
        const r=buf[idx],g=buf[idx+1],b=buf[idx+2];
        seen.add(((r>>3)<<10)|((g>>3)<<5)|(b>>3));
        const luma=0.2126*r+0.7152*g+0.0722*b;
        sum+=luma;sumSq+=luma*luma;count+=1;
      }
    }
    firstRevealFrameLatched=true;
    const mean=count>0?sum/count:0;
    const variance=count>0?Math.max(0,sumSq/count-mean*mean):0;
    const snapshot=Object.freeze({
      raf_offset:0,
      cover_visible:false,
      width:w,
      height:h,
      unique_colors:seen.size,
      luma_std:Number(Math.sqrt(variance).toFixed(3)),
      sample_grid:grid,
      latched_at_ms:Number(performance.now().toFixed(2)),
    });
    Object.defineProperty(window,'__r15FirstRevealFrame',{value:snapshot,writable:false,configurable:false,enumerable:true});
  };
  const worldReady=createWorld({canvas:$('world'),manifest,pois,playerAppearance,environmentObjects,waterBodies,streetLifeCatalog,spawnPrefetch,publicAreas:publicAreaCatalog,buildingHeightEvidence:resolvedHeightEvidence,buildingHeightEvidenceResolver,buildingSourceSha256:buildingAssets.sourceSha256,buildingExteriorCatalog:resolvedExteriorCatalog,buildingExteriorResolver,facadeLookOptions:{districtContext},visualDetails:{streamingRenderDetails:true},budgetNpcCorridorWidths:perfOptions.get('npcCorridorBudget')!=='0',welcomePreview:true,onStreetFind:(kind,id)=>{if(journey?.recordStreetFind(kind,id))saveProgress();},onFootstep:step=>audio?.footstep(step),
  onDebitFare:async payload=>{
    const amount=Math.trunc(Number(payload?.amountYuan??payload?.fareYuan??0));
    if(!Number.isSafeInteger(amount)||amount<=0)return {ok:false,code:'INVALID_FARE_AMOUNT'};
    const mode=payload?.mode==='metro'?'metro':'bus';
    if(!scooterSession?.store||typeof _economyUiMod?.commitCityLifeDebit!=='function'){
      if(!document.hidden)toast(t('离线账本暂不可用，无法扣款乘车'));
      return {ok:false,code:'STORE_UNAVAILABLE'};
    }
    const opId=newEconomyOperationId();
    const label=mode==='metro'
      ?`${t('长沙地铁')}${payload?.lineId?` ${payload.lineId}`:''}`
      :`${t('长沙公交')}${payload?.lineId?` ${payload.lineId}路`:''}`;
    try{
      const result=await scooterSession.commit(store=>{
        if(!store)return economyResult(economyCodes.DB_UNAVAILABLE);
        return commitCityLifeDebit(store,{
          operationId:opId,
          kind:mode==='metro'?'metro-fare':'bus-fare',
          quote:()=>({
            ok:true,
            amount,
            label,
            meta:{
              settlementId:opId,
              transitSettlementId:payload?.settlementId??null,
              mode,
              lineId:payload?.lineId??null,
              routeId:payload?.routeId??null,
              fromStopId:payload?.fromStopId??payload?.fromStationId??null,
              toStationId:payload?.toStationId??null,
              distanceMeters:Number.isFinite(payload?.distanceMeters)?payload.distanceMeters:0,
            },
          }),
        });
      },opId);
      if(result?.ok){
        if(!document.hidden)toast(message`已支付车费 ${formatCoins(amount)}`);
        return {ok:true,amountYuan:amount,settlementId:opId,balance:result.snapshot?.balance};
      }
      const code=result?.code===economyCodes.INSUFFICIENT_FUNDS
        ?'INSUFFICIENT_FUNDS'
        :(result?.code===economyCodes.DB_UNAVAILABLE||result?.code===economyCodes.STORE_CLOSED
          ?'STORE_UNAVAILABLE'
          :(result?.code||'FARE_DEBIT_REJECTED'));
      if(!document.hidden){
        if(code==='INSUFFICIENT_FUNDS')toast(mode==='metro'?t('余额不足，无法支付地铁车费'):t('余额不足，无法支付公交车费'));
        else if(code==='STORE_UNAVAILABLE')toast(t('离线账本暂不可用，无法扣款乘车'));
      }
      return {ok:false,code};
    }catch(err){
      if(!document.hidden)toast(t('车费扣款失败，请稍后重试'));
      return {ok:false,code:'FARE_DEBIT_FAILED',message:err?.message??String(err)};
    }
  },
  rendererFactory:options=>{
    const renderer=new WebGLRenderer(options),render=renderer.render.bind(renderer);
    let firstFrameMarked=false;
    renderer.render=(scene,camera)=>{
      if(!firstFrameMarked){
        firstFrameMarked=true;
        if(typeof performance?.mark==='function')performance.mark('v3-first-3d-render-start');
        refreshSignTextures(scene);render(scene,camera);
        if(typeof performance?.mark==='function'){
          performance.mark('v3-first-3d-render-end');
          try{performance.measure('v3-first-3d-render','v3-first-3d-render-start','v3-first-3d-render-end');}catch{}
        }
        startup.mark('first-3d-frame');
        const canvasEl=options?.canvas||$('world');
        welcomeRevealGate?.update({shadersReady:true,width:canvasEl?.width||1,height:canvasEl?.height||1});
        welcomeRevealGate?.recordPresentedFrame();
        tryReleaseWelcomeMask();
        latchFirstRevealFrameOnce(renderer);
        return;
      }
      refreshSignTextures(scene);render(scene,camera);startup.mark('first-3d-frame');
      const canvasEl=options?.canvas||$('world');
      welcomeRevealGate?.update({shadersReady:true,width:canvasEl?.width||1,height:canvasEl?.height||1});
      welcomeRevealGate?.recordPresentedFrame();
      tryReleaseWelcomeMask();
      latchFirstRevealFrameOnce(renderer);
    };
    return renderer;
  },
  frameScheduler,useWorker:perfOptions.get('useWorker')!=='0',useSlicedPipeline:perfOptions.get('useSlicedPipeline')!=='0',
  onStreetActivityComplete:activity=>void settleStreetActivity(activity),
   onFishingAction:commitFishingAction,fishingRuleVersion:2,
  cityAudio:{playFishingCue:(...args)=>audio?.playFishingCue(...args),playStallCue:(...args)=>audio?.playStallCue(...args),playEventCue:(...args)=>audio?.playEventCue(...args)},
  onStreetToyEvent:event=>friendsPanel?.presentStreetEvent(event),
  onWalkStep:(from,to)=>{
    if(!session.snapshot().movement||appSuspended||document.hidden||!document.hasFocus())return;
    trail.walk(from,to,performance.now());lastWalkPosition=to;
  },onPositionReset:()=>{
    trail.breakSegment();lastWalkPosition=null;input?.clear();scooterSession?.resetPosition();
  },onNotice:message=>{const text=typeof message==='string'?message:message?.message;const safety=Boolean(message&&typeof message==='object'&&(message.safety===true||message.category==='safety'||message.severity==='safety'||message.code==='unsafe-landing'||message.code==='safety-boundary'));if(text)toast(text,safety?{safety:true}:undefined);}});
 setWelcomeBootStatus(t('正在渲染街景 3/3 · 即将就绪…'));
 world=await driveStartupFrames(worldReady,{scheduler:frameScheduler,
  budgetController:createAdaptiveStartupBudget({minBudgetMs:isMobileDevice?7:10,maxBudgetMs:isMobileDevice?10:12,defaultRenderMs:0,safetyMarginMs:0}),
  requestFrame:run=>requestAnimationFrame(run),cancelFrame:id=>cancelAnimationFrame(id),
 });
 if(world.getState().blocked)throw new Error(world.getState().blocked.message||world.getState().blocked.code||'world-blocked');
 bind();syncLocale();syncWelcomeSave(readProgress());$('start-button').removeAttribute('aria-busy');$('welcome').dataset.bootState='ready';welcomeStableForWarmup=true;setWelcomeBootStatus('');const canvasEl=$('world');welcomeRevealGate?.update({spawnChunksReady:true,landmarkReady:true,shadersReady:true,width:canvasEl?.width||1,height:canvasEl?.height||1});tryReleaseWelcomeMask();if(!welcomeMaskReleased){$('loading').hidden=true;if(!isCharacterCreatorOpen()){$('welcome').hidden=false;world.setWelcomePreview?.(true);}}if(isCharacterCreatorOpen())scheduleEntryModuleWarmup('welcome-boot-ready');welcomeEntryController?.ready();scheduleTick();
 bootOrchestrator=createBootOrchestrator({navigationStartMs:0});
 bootOrchestrator.markMilestone('navigation',{timestamp:0});
 bootOrchestrator.markMilestone('firstImage',{mainThreadMs:performance.now()});
 bootOrchestrator.markPhase?.('world-ready',{atMs:performance.now()});
 {
  const onFirstInput=()=>{
   if(!session.started)return;
   bootOrchestrator?.markMilestone?.('firstInput');
   window.removeEventListener('keydown',onFirstInput,true);
   window.removeEventListener('pointerdown',onFirstInput,true);
   window.removeEventListener('touchstart',onFirstInput,true);
  };
  window.addEventListener('keydown',onFirstInput,true);
  window.addEventListener('pointerdown',onFirstInput,true);
  window.addEventListener('touchstart',onFirstInput,true);
 }
 hudReadyPromise=new Promise(resolve=>{resolveHudReady=resolve;});
 backgroundSystemsPromise=(async()=>{
  bootOrchestrator.registerStage('env-integrity',{
   critical:false,
   run:async()=>({verified:true,count:Array.isArray(environmentObjects?.objects)?environmentObjects.objects.length:0}),
  });
  bootOrchestrator.registerStage('texture-prefetch',{
   critical:false,
   run:async()=>await textureManifestPrefetchPromise,
  });
  bootOrchestrator.registerStage('economy-init',{
   critical:false,
   run:async()=>{
    if(!session.started)return {ready:false,deferred:true};
    await bindEconomy();
    await releaseStaleGarageVehicles();
    taxiReceipt=readPendingTaxiReceipt();
    return {ready:true};
   },
  });
  bootOrchestrator.registerStage('audio-lazy',{
   critical:false,
   run:async()=>{
    const [{ createCityAudio }, { createAudioEventBridge }] = await Promise.all([import('./city-audio.mjs'), import('./audio-event-bridge.mjs')]);
    audio=createCityAudio({foreground:false,preferences:readAudioPreferences(),guidePreferences:readGuideAudioPreferences(),onGuideUnsupported:message=>toast(message)});
    audio?.update?.(world.getAmbience());
    audioEventBridge=createAudioEventBridge({
     now:()=>performance.now()/1000,
     play:(cueId,opts,whenSec)=>{
      if(!audio?.playEventCue)return false;
      const nowSec=performance.now()/1000;
      const delaySec=Number.isFinite(whenSec)?Math.max(0,whenSec-nowSec):(Number.isFinite(opts?.delaySec)?Math.max(0,opts.delaySec):0);
      try{return Boolean(audio.playEventCue(cueId,{...opts,delaySec}));}catch{return false;}
     },
     playStall:(cue,opts)=>Boolean(audio?.playStallCue?.(cue,opts)),
    });
    attachAudioListeners();
    return {ready:Boolean(audio)};
   },
  });
  bootOrchestrator.registerStage('hud-and-overlays',{
   dependsOn:['economy-init'],
   critical:true,
   run:async()=>{
    const stored=readProgress();
    journey=createJourney({pois,saved:stored?.journey,legacyVisited:stored?.visited||[],distance:stored?.distanceWalked,distanceRidden:stored?.mobility?.distanceRidden});
    visited=new Set(stored?.visited||[]);
    experience=createCityExperience(pois,poiNarratives);
    if(session.started)loadGameplayModules();
    if(session.started)await ensureGameplayHud();
    if(session.started)mountV7Overlays();
    syncLocale();
    syncEntryButton();
    resolveHudReady?.();
    if(pendingStart){
     const queued=pendingStart;
     pendingStart=null;
     setWelcomeEntryDisabled(false);
     if(queued==='continue')void continueJourney();else void start();
    }
    return session.started?{ready:Boolean(hud)}:{ready:false,deferred:true};
   },
  });
  const bootSummary=await bootOrchestrator.runAll();
  bootOrchestrator?.markMilestone?.('interactive');
  resolveHudReady?.();
  if(!bootSummary.ok){
   const firstCriticalId=bootSummary.failedCritical?.[0];
   const firstErr=firstCriticalId?bootSummary.stages[firstCriticalId]?.error:null;
   throw new Error(firstErr?.message||'后台系统初始化失败');
  }
  return bootSummary;
 })();
 void backgroundSystemsPromise.catch(error=>console.error('后台系统初始化失败',error));
 syncEntryButton();
 let debug=new URLSearchParams(location.search).get('debug')==='1';
 try{debug ||= ['1','true'].includes(localStorage.getItem('debug'));}catch{}
 if(debug)window.__game={world,get audio(){return audio;},get bootSnapshot(){return bootOrchestrator?.getSnapshot?.()??null;},get hudPresenterSnapshot(){return hudPresenter?.getSnapshot?.()??null;},getJourney(){return journey??null;},getActiveInteraction(){const state=world?.getStreetPlayState?.();if(!state)return null;const rawVenue=world?.getVenueInteraction?.();state.venue=rawVenue?.inside?{...rawVenue,allowIndependentExit:true,exitButtonVisible:rawVenue.exitButtonVisible===true}:rawVenue;state.interactionFrame=interactionFrame(state);const {buttons}=streetControls(state);const first=pickPrimaryStreetAction(buttons);if(!first)return null;return {action:String(first.action||''),targetId:String(first.targetId||first.value||first.action||''),label:String(first.label||''),source:'street-controls'};},getActiveRental(){const mobility=world?.getTravelState?.()?.mobility??world?.getState?.()?.mobility;const mode=mobility?.mode||'walk';const ride=phoneEconomy?.sharedRide||null;const nv=world?.getNearestVehicle?.()||null;return {active:Boolean(ride)||mode!=='walk',mounted:mode!=='walk',frameId:mobility?.frameId||nv?.id||'',rentalId:ride?.rideId||'',vehicleType:ride?.kind||(mode!=='walk'?mode:''),mobilityMode:mode,balance:Number(phoneEconomy?.balance??0)};},manifest,pois,get frameMetrics(){return frameMetrics.snapshot();},setTestTime,resetRealtimeClock,get narratives(){return poiNarratives;},get narrativesEn(){return poiNarrativesEn;},get dialogues(){return npcDialogues;},get dialoguesV2(){return npcDialoguesV2;},audioGuides,get audioGuidesV2(){return audioGuidesV2;},get audioGuidesEn(){return audioGuidesEn;},get poiVisuals(){return poiVisuals;},get pack6Art(){return pack6Art;},get walkStories(){return walkStories;},get walkStoriesEn(){return walkStoriesEn;},get poiChronicles(){return poiChronicles;},setManualSimulation(enabled){manualSimulation=Boolean(enabled);world.setClockSuspended(manualSimulation);},get graph(){return graph;},ensureGraph,planRoute,start,get route(){return route;},get pendingRoute(){return pendingRoute?{poiId:pendingRoute.poi.id,name:pendingRoute.poi.name,roadStart:{...pendingRoute.roadStart}}:null;},takePhoto,get photo(){return previewBlob;},get report(){return report;}};
 // The displayed target is refreshed on the HUD cadence. It may still be
 // different from the live spatial query just after restoring a distant pose.
 if(debug)window.__game.getDisplayedInteraction=()=>lastUnifiedInteractionFrame?.primary??null;
 const runAfterWelcomeReady=(fn)=>{
  const welcomeEl=$('welcome');
  if(!welcomeEl||welcomeEl.hidden||welcomeEl.dataset.sceneReady==='true'||session.started){fn();return;}
  const check=()=>{
   if(!welcomeEl||welcomeEl.hidden||welcomeEl.dataset.sceneReady==='true'||session.started){fn();return;}
   setTimeout(check,250);
  };
  setTimeout(check,250);
 };
 requestAnimationFrame(()=>setTimeout(()=>{
  const entry=pendingStart;
  pendingStart=null;
  if(entry){
   setWelcomeEntryDisabled(false);
   if(entry==='continue')void continueJourney();else start();
  }
  runAfterWelcomeReady(()=>{
   ensureCityFontStylesheet();
   void loadCityFonts().catch(()=>{});
   void loadOptionalJson('./data/district-boundaries.geojson',data=>Array.isArray(data?.features)).then(data=>{
    if(!data)return;
    districtBoundaries=compileDistrictBoundaries(data,manifest.origin);
    Object.assign(districtContext,createDistrictFacadeContext({districts:districtBoundaries,waterBodies}));
   }).catch(()=>{});
   queueBackgroundCatalogs();
   void initDb().then(opened=>{db=opened;return restoreAlbumProgress();}).catch(()=>{});
  });
 },0));
 console.info('方块长沙 ready',{pois:pois.length,chunks:Object.keys(manifest.chunks).length});
 if(isSecureContext&&'serviceWorker' in navigator){
  const prepareOffline=()=>void import('./pwa.mjs').then(({registerOffline})=>registerOffline()).catch(()=>{});
  runAfterWelcomeReady(()=>{
   if(typeof requestIdleCallback==='function')requestIdleCallback(prepareOffline,{timeout:4000});
   else setTimeout(prepareOffline,1500);
  });
 }
}catch(e){console.error(e);characterCreator?.close({restoreFocus:false});$('welcome').hidden=true;world?.setWelcomePreview?.(false);$('loading').hidden=false;$('loading').innerHTML=html`<strong>城市暂未准备好</strong><p>${escapeHtml(e.message)}</p><p>请确认游戏文件完整、本地服务正在运行，然后刷新重试。</p>`;}}
boot();
globalThis.__BW_BUNDLE_REV__ = 'r3-2';
