import {matchProgress} from './r17-route-progress.mjs';
import {resolveHospitalEntryYaw} from './r17-hospital-layout.mjs';
import {createWorldClock} from './world-clock.mjs';
import {doorCoordinates,rearmStaticDoor,crossedStaticDoor,outdoorVenueInteraction,SERVICE_COUNTER_MAX_DIST,selectNearestServiceStation,isReplanWithinLimit,evaluateThresholdExit,evaluateRideCandidateClearance,selectClearRidePose,verifyRidePrepToken,verifyCommittedLandingPose} from './walk-safety.mjs';
import {createFrameContext} from './frame-context.mjs';
import {createSpatialGrid} from './spatial-grid.mjs';
import {createBuildingDirectory} from './world/building-directory.mjs';
import {classifyRetail} from './world/retail-classifier.mjs';
import {computeBuildingEntrance} from './world/retail-frontage.mjs';
import {createAtmosphereController} from './render/atmosphere-controller.mjs';
import {createVenueSession} from './gameplay/venue-session.mjs';
import {createWorldNpc} from './world-npc.mjs';
import {createWorldBike} from './world-bike.mjs';
import {createWorldPhoto} from './world-photo.mjs';
import {createStreetLife,streetLifePlacement,streetLifeStoolAnchors} from './street-life.mjs';
import {createAlignedOsmSignGroup} from './shopfront-kit.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import {entrancePoint} from './metro-entrance-profile.mjs';
import {findNearestSharedDock} from './shared-dock-locator.mjs';
import {createPlacementIndex} from './placement-index.mjs';
import {compactRenderGeometry} from './exact-index.mjs';
import {createFoodPlay,FOOD_PLAY_RADIUS} from './food-play.mjs';
import {ensureWorldGameplayModules,getWorldGameplayModules,FISHING_ACTIVE_PHASES} from './world-gameplay-loader.mjs';
// lazy-loaded via world-gameplay-loader.mjs: street-tricks.mjs
// lazy-loaded via world-gameplay-loader.mjs: street-toys.mjs
import {createRiverPlay,RIVER_FISHING_RANGE_M} from './river-play.mjs';
import {VENUES,getVenue,createOsmBuildingVenueSpec,ensureChangshaBuildingInteriors,isMedicalBuilding} from './venue-registry.mjs';
import {createVenueInstance,createVenueTransitionController} from './venue-runtime.mjs';
import {isYuefangTeaVenue,resolveTeaEntry} from './r8-venue-entry.mjs';
import {createSquareForegroundKit} from './r8-square.mjs';
import {beginCameraRayFrame,canUseFastIndex,enqueueCameraRayBvh,findFirstOpaqueHit,getOrBuildMeshBvh,hasOpaqueMaterial,prewarmInstancedMeshIndex,pumpCameraRayBvhQueue} from './camera-ray-index.mjs';
import {exposeWorldDebug} from './world-debug.mjs';
import {bikeBodyPoints,classifyRideBand,stepBike,stepScooter} from './bike-motion.mjs';
import {createBikeModel} from './bike-model.mjs';
import {createScooterModel,SCOOTER_PART_IDS} from './scooter-model.mjs';
import {createDefaultVehicleMotion,FIXED_PHYSICS_STEP,MAX_FRAME_DT,normalizeVehicleLoadout,sanitizeRideDisplay,VEHICLE_KINDS,vehicleProfile} from './scooter-contract.mjs';
import {vehicleSpec} from './vehicle-contract.mjs';
import {createVehicleModel} from './vehicle-models.mjs';
import {createDealershipShowcase, DEALERSHIP_LAYOUTS, getDeliveryBay} from './dealership-world.mjs';
import {dealershipSupportsVehicle, findDealershipAtPosition, RENTAL_SHOPS} from './rental-shop.mjs';
import {createTaxiRideSession} from './taxi-ride-session.mjs';
import {buildGraphAsync, findRouteAsync, routeProjections} from './routes.mjs';
import {canEnterRoadClass,createVehicleMotionState,stepUniversalVehicle,vehicleFootprintPoints} from './vehicle-motion.mjs';
import {applyPhotoFilter,normalizePhotoFilter} from './photo-filters.mjs';
import {compoundRoadProfile,compoundSupportOwners} from './scenic-compounds.mjs';
import {ensureScenicCompoundsLoaded,hasScenicCompoundOverlap,isScenicCompoundsLoaded,setScenicCompoundsDeferred} from './scenic-compounds-loader.mjs';
import {SCENIC_DATA,scenicAreaFor,scenicOwnsPoi,scenicForestAppearance,scenicDestination,prepareScenicRoutes,registerScenicPlaces,registerCityScenicPlaces,cityScenicDeparture,isScenicArrival,scenicSourceFootways,scenicFootwayElevations} from './scenic-routes.mjs';
import {createBuildingKit,createBuildingGeometry,buildingSolidFootprint} from './building-facade.mjs';
import {createFacadeReliefChunk} from './facade-relief.mjs';
import {roofHeightAt} from './building-roofs.mjs';
import {actorReachability,ACTOR_INTERACTION_RULES,createInteractionTargetLatch,formatInteractionPrompt,INTERACTION_HINT_MAX_DISTANCE,INTERACTION_STABILITY_RULES,resolveInteractionTarget} from './actor-interaction.mjs';
import {resolveSpawnOrientation,selectClearSpawnYaw} from './spawn-presets.mjs';
import {classifyRelativeDirection,collectStreetInteractionCandidates,describeNearestInteractableHint,selectPrimaryStreetCandidate} from './nearby-interaction.mjs';
import {createSeatOccupancy,findPlaceInteraction,loadedInteractionPlaces,wuyiTransitRoomForPath,WUYI_TRANSIT_EXITS} from './place-interactions.mjs';
// lazy-loaded via world-gameplay-loader.mjs: npc-dialogue.mjs
import {LOCAL_PLACES,LOCAL_PLACE_SOURCES,wuyiUndergroundSoundscape} from './place-soundscapes.mjs';
import {ITINERARIES} from './itineraries.mjs';

import {ACTOR_BODY,sweepActors,pedestrianLane,actorPathBlocked,planActorDetour,sampleActorVelocity,canPassOccupiedKnot,planActorRetreat,resolveAutoSprintSpeed} from './actor-motion.mjs';
import {acceptedActorSupport} from './actor-support.mjs';
import {createCitizenState,citizenActivity,holdCitizenActivity,releaseCitizenActivity,advanceCitizenActivity,citizenBehavior,citizenSpeed,companionPace,scenicHeading} from './citizen-state.mjs';
import * as THREE from 'three';
import {createPixelPalette} from './pixel-surfaces.mjs';
import {readGroundCover,coverTrees,coverArrayTexture,coverMaterial,naturalGroundMargins,featherGreenSurface,TREE_SHADES} from './ground-cover.mjs';
import {landSurfaceProfile,roadSurfaceProfile,conformGroundGeometry,conformGroundGeometrySteps,cutGroundGeometry,cutGroundGeometrySteps,horizontalSurfaceUV,verticalSurfaceUV,shoreSurfaceUV,useShoreWaterline} from './city-surfaces.mjs';
import {validatePublicAreas,createPublicAreaMesh,createPublicAreaMeshSteps,publicAreaContains,publicAreaStandingHeight} from './public-areas.mjs';
import {compactAreaDecks,assembleCompactAreaDeck} from './public-decks.mjs';
import {assemblePublicBridgeAccesses} from './public-bridge-access.mjs';
import {ORANGE_BRIDGE_ACCESSES,PUBLIC_BRIDGE_ACCESSES} from './public-bridge-access-data.mjs';
import {assembleIslandBridgeAccesses,registerOrangeBridgeEastWalk} from './island-bridge-access.mjs';
import {assembleArchBridges,assembleArchBridgesSteps,ARCH_RIB_GLOW,applyArchBridgeNightAccent} from './arch-bridges.mjs';
import {RIVER_BOAT_ROUTE_PLAN} from './river-boat-routes.mjs';
import {createRiverBoatSystem} from './river-boats.mjs';
import {ARCH_BRIDGES} from './arch-bridge-data.mjs';
import {spanningPublicDecks,assembleSpanningPublicDeck,sourceAreaBindings} from './spanning-decks.mjs';
import {createSurfaceOpenings,regionContains} from './surface-openings.mjs';
import {regionClearance} from './space-boundaries.mjs';
import {ROAD_SECTION_DEFAULTS,prepareRoadSection,roadBandGeometry,roadBandSides,roadJointPatches,roadLandingCuts,roadSectionSurfaceAt,roadPedestrianLayout,roadStation,roadBridgeSection,closeRoadDeckGeometry} from './road-sections.mjs';
import {waterHeightAt,applyWaterSurface,applyWaterSurfaceSteps,waterShoreGeometry,waterShoreGeometrySteps} from './water-bodies.mjs';
import {createPeopleBatch} from './people-batch.mjs';
import {partitionRenderGeometry,partitionTriangleCentres,partitionFacadeTrim,renderCellKey,RENDER_BATCH_TRIANGLES} from './render-batches.mjs';
import {createRenderPages} from './render-pages.mjs';
import {createChunkBufferUploads} from './chunk-pipeline.mjs';
import {createResourcePool} from './resource-pool.mjs';
import {createResourceRegistry} from './frame-metrics.mjs';
import {batchScenicStaticMeshes,SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';
import {cacheSceneryShadow,chunkCacheLimit,chunkGeometryBytes,createMobileMemoryGovernor,createRetailPortalSight,createShadowRefreshPolicy,detectMobileRenderProfile,indoorRetailVisible,resolveMobileMinDpr} from './world-render-policy.mjs';
import {createGarageShowcase} from './garage-runtime.mjs';
import {housingSpec} from './housing-catalog.mjs';
export {shadowRefreshDue} from './world-render-policy.mjs';
import {createSelectiveBloom} from './selective-bloom.mjs';
import {createPlanarReflection,createRiverVisibility,reflectionTier} from './planar-reflection.mjs';
import {createScreenSpaceReflections} from './screen-space-reflections.mjs';
import {createCityLighting,resolveCityLighting,SHADOW_TARGET_MOVE_METRES} from './city-lighting.mjs';
import {createCascadedShadows} from './cascaded-shadows.mjs';
import {createAmbientOcclusion} from './ambient-occlusion.mjs';
import {createCityClouds} from './city-clouds.mjs';
import {createFarAtmospherePass,createFarSkyline,loadFarSkyline} from './far-skyline.mjs';
import {createStreetCornerBatches,demoStreetCorners,fittedStreetCorners,loadChangshaStreetCornerContext} from './street-furniture.mjs';
import {createCityWeather,isWeatherMode,rainShelter} from './city-weather.mjs';
import {createAmbientLife} from './ambient-life.mjs';
import {createHeightRiverFog,resolveSceneFogRange} from './height-river-fog.mjs';
import {createCanopyFoliage} from './canopy-foliage.mjs';
import {createCityWater} from './city-water.mjs';
import {VEHICLE_MODELS} from './voxel-vehicles.mjs';
// lazy-loaded via world-gameplay-loader.mjs: fishing-visuals.mjs
import {DEFAULT_FISHING_LOADOUT,FISHING_RODS,FISHING_BAITS} from './economy-catalog.mjs';
import {isHistoricAlley,poleSiteClear} from './eye-level-streetscape.mjs';
import {createStreetscapeKit} from './streetscape-details.mjs';
import {buildPublicFurniture,buildPublicFurnitureSteps} from './procedural-public-furniture.mjs';
import {compileTrafficRoad,createTrafficSystem,vehicleObstaclePenetration} from './traffic-system.mjs';
import {createCityMaterialLibrary,configureCityColourOutput,cityColourEvidence} from './city-materials.mjs';
import {createEnvironmentKit,validateEnvironmentCatalog,resolveEnvironmentObject,environmentParts,environmentColliders,ENVIRONMENT_PROFILES} from './environment-objects.mjs';
import {streetFurnitureSite} from './street-furniture-sites.mjs';
import {createEnvironmentLighting} from './environment-lighting.mjs';
import {createNeonTrim} from './neon-trim.mjs';
import {createArtLayerHost} from './art-layers.mjs';
import {ROUTE_B_PROFILE_ID,NEXT_GEN4_PROFILE_ID,hasArtProfile} from './art-profile.mjs';
import {createG4SimplifiedGI} from './g4-simplified-gi.mjs';
import {createG4VolumetricAtmosphere} from './g4-volumetric-atmosphere.mjs';
import {createG4CloudShadows} from './g4-cloud-shadows.mjs';
import {createG4TaaTiltShift} from './g4-taa-tiltshift.mjs';
// lazy-loaded via dynamic import(): g4-water-micro-detail.mjs, g4-city-life-micro.mjs, g4-cinema-hud.mjs
import {createVoxelEdgeShaderPatch} from './voxel-grammar.mjs';
import {createBridgeVoxelDetailLayer} from './bridge-voxel-detail.mjs';
import {createStreetSemanticsLayer} from './street-semantics.mjs';
import {createBuildingCrownPodiumBatch} from './building-crown-podium.mjs';
// lazy-loaded via dynamic import(): ambient-city-life.mjs
import {createVoxelEmbankmentSkin} from './voxel-embankment.mjs';
import {createHillsideFoliageDetailLayer} from './hillside-foliage-detail.mjs';
import {createHlodProxyManager} from './hlod-proxy.mjs';
import {createQualityGovernor} from './quality-governor.mjs';
import {createAmbienceRegions,nearbyNpcDensity,regionalAmbience,citizenScenery,footstepSurface,acousticEnclosure,passingTrafficSound} from './regional-ambience.mjs';
import {createPlanarIndex,furnitureBounds} from './planar-index.mjs';
import {decodeDecalPixels} from './character-freedom.mjs';
import {citizenAppearance} from './shared-people-visuals.mjs';
import {CHARACTER_BODY,makeBlockPerson,setStreetProp} from './character.mjs';
import {applyCharacterV2Decorations, sameCharacterVisual, normalizeCharacterIdentityV2} from './character-creator-v2.mjs';
import {NAMED_NPCS,isStoryPassage,namedNpcStoryKey} from './story-quests.mjs';
// lazy-loaded via dynamic import(): juzizhou-fireworks.mjs
import {createSeasonalEcology,sampleCanopySeason} from './seasonal-ecology.mjs';
// lazy-loaded via dynamic import(): old-street-vignettes.mjs
import {applyEmotePose,createPairConsent,getEmote,sampleEmotePose,sampleFaceFrame} from './social-emotes.mjs';
import {buildAnnouncement,computeNextArrivals,describeForScreenReader,layoutPisBoard} from './transit-pis.mjs';
import {createWorldEmotePisBridge} from './world-emote-pis-bridge.mjs';
import {createWorldAmbientTransitBridge} from './world-ambient-transit-bridge.mjs';
import {COURT_TRANSIT} from './wuyi-transit.mjs';
import {inPolygon} from './wuyi-site.mjs';
import {clampCameraPitch,createThirdPersonRig,createPassageCameraClearance,snapshotCameraOccluders,snapshotCameraOccludersSteps,compactDetachedCameraOccluders,nearCameraOccluders,portraitFraming,resolvePortraitInitialPitch,createWalkingStride,evaluateCameraLivingFeel,STREET_ORBIT_METRES,PHOTO_ORBIT_METRES} from './camera-rig.mjs';
import {WALK_SPEED,MOVE_SPEED,RUN_SPEED,analogMoveSpeed,dampAngle,dampVelocity,arriveVelocity,bodyHeading} from './motion.mjs';
const AUTO_WALK_SPEED = 4.2;
import { chunkKey } from './geo.mjs';
import { createBudgetedChunkStreaming, createChunkStreamingScheduler, fetchChunkBytes, neighborPriority, shouldShortCircuitOfflineChunkLoad } from './chunk-streaming.mjs';
import { createWelcomeDirector, WELCOME_DIRECTOR_DEFAULTS } from './world/welcome-director.mjs';
import { createChunkDecodeStepper } from './chunk-worker.mjs';
import { advanceHour, blendPreset, cityShadowMode, presetClock, readClock, realtimeClock, realtimeHourFromDate, PRESET_HOURS, wrapHour } from './time-of-day.mjs';
import {createLandmark,setLandmarkTime,createMuseumExterior,MUSEUM_POI_IDS} from './landmarks.mjs';
import {createSourceModelKit} from './source-model-sites.mjs';
import {createNonGeoPropKit} from './nongeo-props.mjs';
import {createHeritageKit,HERITAGE_ASSEMBLY_VERSION} from './heritage-kit.mjs';
import {precinctGroundOpenings} from './heritage-precinct.mjs';
import {createSiteGrading,heritageGradingFields} from './site-grading.mjs';
import {gradeTerrainGrid,gradedSourceDatum,roadHeightForDatum} from './terrain-grading.mjs';
import {landscapeSitesForEntry} from './landscape-sites.mjs';
import {compileLandscapeAssembly} from './landscape-assembly.mjs';
import {compoundAirClearances,compoundEnvironmentObjects} from './scenic-compounds.mjs';
import {boundarySpanAt,footprintClearance,boundarySweepInterval,profiledBoundaryTriangles,triangleSweepInterval,triangleSolidHit,triangleSolidSweep} from './space-boundaries.mjs';
import { resolveWuyiHeight } from './wuyi-heights.mjs';
import {validateBuildingHeightEvidence,createChunkedHeightEvidenceResolver} from './building-dimensions.mjs';
import {validateBuildingExteriors,createBuildingExteriorResolver,createChunkedBuildingExteriorResolver} from './building-exteriors.mjs';
import { inWuyi, wuyiStart, wuyiGround, WUYI_FEATURE_IDS, WUYI_DISTRICT_CHUNKS } from './wuyi-bounds.mjs';
import {GROUND_FLIGHTS} from './wuyi-underground.mjs';
import {inCentralCourt} from './wuyi-place.mjs';
import { instanceFacadeRelief } from './facade-relief-instances.mjs';
import {walkSurface,walkSolid,createWalkSurfaceIndex,createWalkSurfaceIndexSteps,createWalkFootprintQuery,walkSurfaceAt,walkFootprintFits,walkStepContact} from './walk-spaces.mjs';
import {validateScenicFurniture,validateScenicFurnitureSteps} from './scenic-furniture.mjs';
import {WENTIAN_APPROACH_ROAD_ID} from './orange-south-tip.mjs';
import {createWalkCorridor} from './walk-corridors.mjs';
import {traceWalk,createWalkQuery,sweptFootHeight} from './walk-trace.mjs';
import {stableWalkPolicy,buildWalkNetwork,fitWalkConnection,executionWalkPath,findWalkRoute,traceLoadedWalk,publicApproachSupport} from './walk-connections.mjs';
import {segmentOverlapsCarriagewayLongitudinally} from './walk-road-bands.mjs';
import {fitSourceConnections} from './walk-source-layout.mjs';
import {createPlaceBindings,poiObjectId,surfacePlaceBinding,bindConnectionPlaces} from './place-bindings.mjs';
import {createDestinationReadiness} from './destination-readiness.mjs';
import {heritageBindingForPoi,memorialFacadesForEntry,fitTaipingNorthGate,createTianxinTerrace,TIANXIN_POI_ID} from './heritage-sites.mjs';
import {visibleObjectSubjects,isDecorativeVisual} from './scene-subjects.mjs';
import {contactGrade,createContactShadows} from './contact-shadows.mjs';
import {createG4ContactShadows} from './g4-contact-shadows.mjs';
import {createMaterialGrain,grainKindForSurface} from './material-grain.mjs';
import {applyWaterGlint} from './water-glint.mjs';
// lazy-loaded via world-gameplay-loader.mjs: old-street-stalls.mjs
import {PHOTO_LOOKOUTS,registeredPlacesForMap} from './city-experience.mjs';
import {resolveVisibleSurfaces,resolveVisibleSurfacesSteps} from './surface-ownership.mjs';

const ASSEMBLED_LANDMARK_GUIDES = [
  {objectId:'osm:way/1304229071',id:'cs-prd-8fd28c3acb',name:'杜甫江阁',
    anchorEnd:-1,connectionIds:['dufu-pavilion:north-gallery-entry','dufu-pavilion:south-pavilion-entry'],
    description:'三重檐层层出挑，压低了临江平台上方的楼阁轮廓。南北入口沿湘江岸线接入平台，可以从不同角度看屋檐与江岸的关系。'},
  {objectId:'osm:way/269856520',id:'cs-a-2025-0023',name:'湖南博物院',
    anchorEnd:0,connectionIds:['hunan-museum:entry'],
    description:'中央玻璃厅嵌在两侧石材体量之间，向前场打开。入夜后，玻璃厅的暖光勾出入口的位置。'},
  {objectId:'osm:way/466202947',id:'osm-way-466202947',name:'长沙博物馆',
    anchorEnd:0,connectionIds:['changsha-museum:entry'],
    description:'浅色石材体量逐层后退，形成深浅交错的阴影。玻璃开口嵌在退台之间，把入口与厚重的石材立面区分开。'},
  {objectId:'osm:way/272516791',id:'cs-prd-4612f9c845',name:'岳麓书院',
    anchorEnd:0,connectionIds:['academy-axis:axis-tour'],priorityOverNpc:true,
    description:'从入口沿中轴行进，可以看见门厅、庭院和讲堂前后相接。院落在一段段深檐之间留出开敞的空间。'},
  {objectId:'osm:way/448727040',id:'cs-prd-ea5ea0dc05',name:'开福寺',
    anchorEnd:0,connectionIds:['kaifu-temple:street-gate'],priorityOverNpc:true,
    description:'从山门前看，门洞把街道与寺内前院连在一起。沿中轴向内，层层殿宇的檐线随着院落进深逐渐抬升。'},
  {objectId:'osm:way/1382705167',id:'scene:osm:way/1382705167',name:'拱极楼',
    anchorEnd:0,connectionIds:['isle-gongji:entry'],priorityOverNpc:true,
    description:'入口步道通向楼前平台。从平台抬头，可以看见几层屋檐逐层收进，挑出的檐角把楼身轮廓映在江天之间。'},
  {objectId:'osm:way/1559407355',id:'scene:osm:way/1559407355',name:'江神庙',
    anchorEnd:0,connectionIds:['isle-jiangshen:entry'],priorityOverNpc:true,
    description:'从入口步道看，深色窗格与层叠的屋檐围合出庙前空间。傍晚，窗背和檐底亮起暖光，勾出殿宇的轮廓。'},
  {objectId:'osm:way/1165042478',id:'cs-prd-65a73941e5',name:'橘子洲青年毛泽东艺术雕塑',
    anchorEnd:-1,connectionIds:['orange-isle:sculpture:arrival'],priorityOverNpc:true,scenicObservation:true,
    description:'从公共游道望向雕塑，可以看见发梢向后扬起。退远一些，面部和肩部的起伏连成清晰的侧影。'},
  {objectId:'osm:node/4394591392',id:'cs-prd-4bedd46839',name:'爱晚亭',
    anchorEnd:0,connectionIds:['aiwan-pavilion:entry-route'],priorityOverNpc:true,
    description:'两重屋檐由朱红立柱托起，四面敞开。沿步道走近时，可以透过柱间看见亭后的山林。'},
  ...[
    ['yanghu-egret-tower:source-front-approach','landmark-yanghu-egret-tower','osm:way/1014491356','洋湖白鹭塔',
      '塔前平台连接公共步道。从平台抬头，可以看到层叠出挑的塔檐。'],
    ['houhu-t-art:hall-exterior','osm-way-1094105672','osm:way/1094105672','T当代艺术中心',
      '沿室外步道可以观察展厅的金属立面和外围框架。场景中的构件尺寸为估算。'],
    ['houhu-cloud-bridge:island-landing','scene:osm:way/1094105676','osm:way/1094105676','云裳桥',
      '云裳桥是后湖的步行桥。从桥端可以观察红色桥面和白色侧栏形成的弧线。'],
    ['qiatongxue-square:native-street-approach','scene:amap:B0JGBU77AI','amap:B0JGBU77AI','恰同学少年广场',
      '沿街步道接入广场，拱形门洞和砖墙界定了入口空间。'],
    ['huangxing-central-square:north-public-approach','scene:amap:B0FFHJ43SA','amap:B0FFHJ43SA','黄兴路步行街中心广场',
      '从北侧公共步道望向中心广场，可以观察步行街沿线的店面和檐口。',0],
    ['botanical-north-gate:north-public-entry','scene:amap:B0FFF65RS3','amap:B0FFF65RS3','湖南省植物园',
      '园区北门和西门分别接入公共步道。沿步道可以观察入口与园路的衔接。'],
    ['botanical-tianjiyuan:greenhouse-public-entry','scene:osm:relation/14336137','osm:relation/14336137','天际苑科研展览温室',
      '从温室入口可以观察玻璃外壳和支撑框架，分段屋面构成温室的外部轮廓。'],
    ['botanical-west-approach:west-public-entry','scene:amap:B0FFF65RS3','osm:way/1077033068','湖南省植物园',
      '园区北门和西门分别接入公共步道。沿步道可以观察入口与园路的衔接。'],
    ['meixi-ocean-park:public-entry','scene:amap:B0IAFC8XTG','amap:B0IAFC8XTG','梅溪海洋公园',
      '公共步道通向入口前场，玻璃开口与层叠的屋面界定了沿街立面。'],
    ['meixi-city-island:public-entry','osm-way-1277896393','osm:way/1277896393','梅溪湖城市岛',
      '沿入口步道可以观察城市岛的公共空间和湖岸之间的衔接。'],
    ['festival-changsha-star:native-east-entry','scene:osm:way/1350613155','osm:way/1350613155','长沙之星',
      '从东侧公共步道接近长沙之星，可以观察金属构件勾出的轮廓。'],
    ['festival-diamond-palace:front-steps','scene:osm:way/1350613156','osm:way/1350613156','钻石宫',
      '前场台阶通向钻石宫入口。玻璃外壳由多个折面组成，从不同方向看会呈现不同的轮廓。'],
    ['festival-white-beach:native-entrance','scene:osm:way/1350621387','osm:way/1350621387','白沙滩',
      '沿入口步道可以到达湖岸的沙滩空间，观察遮阳构架和开敞岸线。'],
    ['taohualing-north-precinct:valley-boardwalk','scene:amap:B0FFF0JR5S','amap:B0FFF0JR5S','桃花岭景区山谷栈道',
      '山谷栈道沿地形延伸，架空段可以看到步道与下方坡地之间的高差。'],
    ['hunan-geological-museum:eastern-public-approach','osm-way-492256966','osm:way/492256966','湖南省地质博物馆',
      '东侧公共步道连接前场与入口台阶。从前场可以观察石质墙体之间的玻璃门厅。'],
  ].map(([connectionId,id,objectId,name,description,anchorEnd=-1])=>({
    connectionIds:[connectionId],id,objectId,name,description,anchorEnd,priorityOverNpc:true,sourceApproach:true,
  })),
];

function registerAssembledLandmarkGuides(entry) {
  for (const {objectId,id,name,description,anchorEnd,connectionIds,priorityOverNpc=false,scenicObservation=false,sourceApproach=false} of ASSEMBLED_LANDMARK_GUIDES) {
    const anchors = (entry.walkConnections ?? [])
      .filter(path => connectionIds.includes(path.id))
      .flatMap(path => {
        const point=path.points.at(anchorEnd);
        if(!scenicObservation)return path.objectId===objectId&&path.anchorRole==='entrance'?
          [sourceApproach?{...point,connectionId:path.id}:point]:[];
        if(path.kind!=='public-approach')return [];
        const stop=entry.scenicStops.find(s=>s.id===path.id&&s.area.objectId===path.objectId&&s.stop.poiId===id&&s.stop.role==='observation');
        const arrival=stop&&entry.scenicArrivalEvidence.find(a=>a.areaId===stop.area.id&&a.stopId===stop.stop.id&&a.public);
        return arrival?[{...point,y:arrival.world.y}]:[];
      });
    if (!anchors.length) continue;
    (entry.landmarkGuides ??= []).push({objectId,id,kind:'landmark-guide',name:name+(sourceApproach?'导览':'建筑导览'),
      basis:sourceApproach?'导览位置沿用场景已装配的公共入口路径端点，属于场景估算。':scenicObservation?'导览位置沿用景区公共游道的观景端点，属于场景估算。':'建筑形制依据参考照片，导览位置沿用场景已装配入口路径，属于场景估算。',
      description,anchors,estimated:true,curated:true,priorityOverNpc});
  }
}
const LEGACY_SOUND_SOURCES = new Map([
  ['cs-prd-8fd28c3acb','dufu-pavilion'],
  ['cs-prd-4612f9c845','yuelu-academy'],
  ['cs-prd-4bedd46839','aiwan-pavilion'],
  ['cs-prd-ea5ea0dc05','kaifu-temple'],
  ['cs-prd-65a73941e5','orange-isle'],
  ['cs-prd-04272c9c79','orange-isle'],
  ['orange-isle:middle:arrival','orange-isle'],
]);
const PASSPORT_SOUND_STOPS = ITINERARIES.flatMap(({stops})=>stops);
const soundPlaceId = id=>LOCAL_PLACE_SOURCES.get(id)??LEGACY_SOUND_SOURCES.get(id);
import {clamp,pointInPolygon} from './util/geom.mjs';
const WALKING_EYE_HEIGHT = CHARACTER_BODY.eyeY;
const LANDMARK_FRAMING_HEIGHTS = new Map([
  ['cs-prd-8fd28c3acb', 10], // Du Fu Pavilion upper storeys
  ['cs-prd-04272c9c79', 1.72], // Authored Orange Isle panorama framing
  ['cs-prd-65a73941e5', 6], // Orange Isle sculpture
]);
export function resolveQuickTravelView(landing, anchor, poi, target, previousYaw, subjectPoi=poi) {
  const framingHeight = LANDMARK_FRAMING_HEIGHTS.get(subjectPoi.id);
  const subject = framingHeight == null ? null : {...subjectPoi.world, y: landing.y + framingHeight};
  const look = [target?.viewTarget, anchor.viewTarget, poi.viewTarget, subject].find(point =>
    [point?.x, point?.z].every(Number.isFinite) && Math.hypot(point.x - landing.x, point.z - landing.z) > .01);
  const approach = anchor.approach;
  const hasApproach = [approach?.x, approach?.z].every(Number.isFinite) &&
    Math.hypot(landing.x - approach.x, landing.z - approach.z) > .01;
  const yaw = [target?.yaw, anchor.yaw, poi.yaw].find(Number.isFinite) ??
    (look ? Math.atan2(look.x - landing.x, landing.z - look.z) :
      hasApproach ? Math.atan2(landing.x - approach.x, approach.z - landing.z) : previousYaw);
  const pitch = [target?.pitch, anchor.pitch, poi.pitch].find(Number.isFinite) ??
    (Number.isFinite(look?.y) ? Math.atan2(look.y - landing.y - WALKING_EYE_HEIGHT,
      Math.hypot(look.x - landing.x, look.z - landing.z)) : 0);
  return {yaw, pitch:clamp(pitch, -.85, .55)};
}

function nearViewCone(dx, dz, forwardX, forwardZ, range, cosine) {
  const dot = dx * forwardX + dz * forwardZ, distanceSquared = dx * dx + dz * dz;
  return dot > 0 && distanceSquared < range * range && dot * dot > distanceSquared * cosine * cosine;
}
const YICHUN_RETAINING_BUILDINGS = new Set(['way/1548347838', 'way/1548347859']);
const finite = (v) => Number.isFinite(Number(v));
const ACTOR_HEIGHT=ACTOR_BODY.height,OCCUPANCY_EPSILON=1e-6;
// Shared metre sums can differ by one floating-point ULP after a datum shift.
// A touching floor/ceiling is not an intersection; preserve real penetration.
const verticalOverlap=(y,minY,maxY,height=ACTOR_HEIGHT)=>y<(maxY??Infinity)-OCCUPANCY_EPSILON&&y+height>(minY??-Infinity)+OCCUPANCY_EPSILON;
const point3 = (p) => Array.isArray(p)
  ? { x: Number(p[0]), y: Number(p[1] ?? 0), z: Number(p[2]) }
  : { ...p,x: Number(p?.x), y: Number(p?.y ?? 0), z: Number(p?.z) };

export function npcPathLayout(road,copy){
 return roadPedestrianLayout(road,copy);
}

const storyCast=Object.values(NAMED_NPCS);
export function storyPassageSpaceAt(x,z,support){
  if(isStoryPassage(support?.spaceId))return support.spaceId;
  // At the 6D doorway the continuous public floor is owned by the lower court.
  if(support?.id!=='wuyi-court-lower'||support.kind!=='floor')return null;
  return COURT_TRANSIT.rooms.find(room=>inPolygon(x,z,room.polygon))?.id??null;
}

export function hasNpcSpawnSlot(npcCount,namedCount,{named=false,spaceId}={}){
  // The fixed caretaker owns the underground link; ambient routes must not
  // spill into the 6C bottleneck from either adjoining room.
  if(!named&&isStoryPassage(spaceId))return false;
  return npcCount<40&&(named||npcCount-namedCount<40-storyCast.length);
}


// Vertical occupancy is shared by player, NPCs and diagnostics. An upper floor
// must not block a real ground-level recess or a below-grade passage.
export function hitsBuilding(area,x,z,y=null,body=null){
 const height=body?.height??ACTOR_HEIGHT,topAt=(x,z)=>area.roofProfile?.status==='pitched'?(area.baseElevation??0)+roofHeightAt(area.roofProfile,x,z):area.maxY;
 // An unrelated storey cannot touch this body. Reject it before walking
 // potentially long outlines; pitched roofs retain their local top profile.
 if(y!=null&&(y+height<=(area.minY??-Infinity)+OCCUPANCY_EPSILON||area.roofProfile?.status!=='pitched'&&y>=(area.maxY??Infinity)-OCCUPANCY_EPSILON))return false;
 const filled=pointInPolygon(x,z,area.polygon)&&!(area.holes??[]).some(ring=>pointInPolygon(x,z,ring));
 if(filled&&(y==null||verticalOverlap(y,area.minY,topAt(x,z),height)))return true;
 if(!body||!(body.radius>0))return false;
 // Source/asset queries may ask about a point. Actors explicitly supply their
 // shared body, including near concave outlines and the inside of real holes.
 for(const ring of[area.polygon,...(area.holes??[])])for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dz=b[1]-a[1],length=dx*dx+dz*dz,t=length?clamp(((x-a[0])*dx+(z-a[1])*dz)/length,0,1):0,qx=a[0]+dx*t,qz=a[1]+dz*t;
  if(Math.hypot(x-qx,z-qz)<body.radius-OCCUPANCY_EPSILON&&(y==null||verticalOverlap(y,area.minY,topAt(qx,qz),height)))return true;
 }
 return false;
}
function buildingAt(entry,x,z,y,body=null){
 const items=entry?.buildings??[];if(!items.length)return false;
 const r=body?.radius??0,idx=entry?.buildingIndex;
 let candidates;
 if(idx?.isCurrent(items)){
  if(idx.overlaps&&!idx.overlaps(x-r,z-r,x+r,z+r))return false;
  candidates=idx.query(x-r,z-r,x+r,z+r);
 }else candidates=items;
 for(let i=0;i<candidates.length;i++)if(hitsBuilding(candidates[i],x,z,y,body))return true;
 return false;
}
// Stepping reserves the whole up/forward body envelope. Only the selected
// public tread solids may lie below the raised feet; walls and rails stay solid.
export function clearStepSweep(entries,from,to,allowedCaps,body=ACTOR_BODY,baseY=Math.min(from.y,to.y)){
 const bottom=Math.min(from.y,to.y,baseY),raised={...body,height:body.height+Math.max(from.y,to.y)-bottom},x0=Math.min(from.x,to.x)-body.radius,z0=Math.min(from.z,to.z)-body.radius,x1=Math.max(from.x,to.x)+body.radius,z1=Math.max(from.z,to.z)+body.radius;
 for(const entry of entries){
  if(buildingAt(entry,from.x,from.z,bottom,raised)||buildingAt(entry,to.x,to.z,bottom,raised))return false;
  for(const o of entry.furnitureIndex?.query(x0,z0,x1,z1)??entry.furniture??[]){
   const cap=o.walkableCap&&allowedCaps.has(o.spaceId),feet=cap?to.y:bottom,shape=cap?body:raised;
   const obstacle=!cap&&o.kind==='walking-solid'?{...o,kind:'step-sweep-solid'}:o;
   if(segmentHitsFurniture({furniture:[obstacle]},{...from,y:feet},to,()=>feet,shape))return false;
  }
 }
 return true;
}
export function clearStepDescent(entries,from,to,body=ACTOR_BODY){
 const owners=Array.from(entries),high={...to,y:from.y},noIgnoredCaps=new Set();
 return clearStepSweep(owners,from,high,noIgnoredCaps,body)&&clearStepSweep(owners,high,to,noIgnoredCaps,body);
}
// A bridge deck or tree crown above an actor is not the standing surface.
// Examine all upward-facing hits and retain the contact nearest to the feet;
// a real missing/floating floor still produces an error or no contact.
export function nearestFootSurface(hits,feetY){return hits.reduce((best,hit)=>!best||Math.abs(hit.point.y-feetY)<Math.abs(best.point.y-feetY)?hit:best,null);}

export function hitsFurniture(entry,x,z,y=null,body=null){
 const items=entry?.furniture??[];if(!items.length)return false;
 const r=body?.radius??ACTOR_BODY.radius,height=body?.height??ACTOR_HEIGHT,idx=entry?.furnitureIndex;
 let candidates;
 if(idx?.isCurrent(items)){
  if(idx.overlaps&&!idx.overlaps(x-r,z-r,x+r,z+r))return false;
  candidates=idx.query(x-r,z-r,x+r,z+r);
 }else candidates=items;
 return candidates.some(a=>{
  if(a.heightTriangle&&y!=null)return triangleSolidHit(a,{x,y,z},body?.radius??ACTOR_BODY.radius,height);
  if(body&&a.kind!=='walking-solid'){
   const profiles=profiledBoundaryTriangles(a);if(profiles&&y!=null)return profiles.some(t=>triangleSolidHit(t,{x,y,z},body.radius,height));
   if(y!=null&&a.minY!=null&&!verticalOverlap(y,a.minY,a.maxY,height))return false;
   return footprintClearance(a,x,z)<body.radius-OCCUPANCY_EPSILON;
  }
  if(y!=null&&a.minY!=null){const span=boundarySpanAt(a,x,z);if(!verticalOverlap(y,span.minY,span.maxY,height))return false;}
  if(a.triangle)return footprintClearance(a,x,z)<(a.kind==='walking-solid'?0:ACTOR_BODY.radius)-OCCUPANCY_EPSILON;
  const dx=x-a.x,dz=z-a.z;
  if(a.halfAlong!=null)return Math.abs(dx*a.alongX+dz*a.alongZ)<a.halfAlong&&Math.abs(-dx*a.alongZ+dz*a.alongX)<a.halfAcross;
  return a.halfX?Math.abs(dx)<a.halfX&&Math.abs(dz)<a.halfZ:Math.hypot(dx,dz)<a.radius;
 });
}

// A line/OBB (or line/circle) intersection catches thin barriers even when
// neither sampled endpoint lies inside them. Height comes from the same
// walking surface as the actor, so stepping onto a tread clears its underside.
export function segmentHitsFurniture(entry,from,to,floorAt=null,body=null){
 const items=entry?.furniture??[];if(!items.length)return false;
 const dx=to.x-from.x,dz=to.z-from.z;
 const r=body?.radius??ACTOR_BODY.radius,height=body?.height??ACTOR_HEIGHT,idx=entry?.furnitureIndex;
 let candidates;
 if(idx?.isCurrent(items)){
  const minX=(from.x<to.x?from.x:to.x)-r,minZ=(from.z<to.z?from.z:to.z)-r;
  const maxX=(from.x>to.x?from.x:to.x)+r,maxZ=(from.z>to.z?from.z:to.z)+r;
  if(idx.overlaps&&!idx.overlaps(minX,minZ,maxX,maxZ))return false;
  candidates=idx.query(minX,minZ,maxX,maxZ);
 }else candidates=items;
 if(!candidates.length)return false;
 return candidates.some(a=>{
  if(a.heightTriangle)return triangleSolidSweep(a,from,to,body?.radius??ACTOR_BODY.radius,height,floorAt);
  const profiles=body&&a.kind!=='walking-solid'?profiledBoundaryTriangles(a):null;
  if(profiles)return profiles.some(t=>triangleSolidSweep(t,from,to,body.radius,height,floorAt));
  let lo=0,hi=1;
  const slab=(p,d,half)=>{if(Math.abs(d)<1e-12)return Math.abs(p)<half;let u=(-half-p)/d,v=(half-p)/d;if(u>v)[u,v]=[v,u];lo=Math.max(lo,u);hi=Math.min(hi,v);return hi>lo+1e-10;};
  const px=from.x-a.x,pz=from.z-a.z;
  if(body&&a.kind!=='walking-solid'){const interval=boundarySweepInterval(a,from,to,body.radius);if(!interval)return false;[lo,hi]=interval;}
  else if(a.triangle){const interval=triangleSweepInterval(a.triangle,from,to,a.kind==='walking-solid'?0:ACTOR_BODY.radius);if(!interval)return false;[lo,hi]=interval;}
  else if(a.halfAlong!=null){if(!slab(px*a.alongX+pz*a.alongZ,dx*a.alongX+dz*a.alongZ,a.halfAlong)||!slab(-px*a.alongZ+pz*a.alongX,-dx*a.alongZ+dz*a.alongX,a.halfAcross))return false;}
  else if(a.halfX){if(!slab(px,dx,a.halfX)||!slab(pz,dz,a.halfZ))return false;}
  else{const aa=dx*dx+dz*dz,bb=2*(px*dx+pz*dz),cc=px*px+pz*pz-a.radius*a.radius;if(aa<1e-12){if(cc>=0)return false;}else{const disc=bb*bb-4*aa*cc;if(disc<=0)return false;const root=Math.sqrt(disc);lo=Math.max(0,(-bb-root)/(2*aa));hi=Math.min(1,(-bb+root)/(2*aa));if(hi<=lo)return false;}}
  if(a.minY==null)return true;
  if(!floorAt){
   const y=Number.isFinite(from.y)?from.y:0,delta=(Number.isFinite(to.y)?to.y:y)-y;
   const u=boundarySpanAt(a,from.x+dx*lo,from.z+dz*lo),v=boundarySpanAt(a,from.x+dx*hi,from.z+dz*hi),length=hi-lo;
   // On the OBB interval, both boundary heights and interpolated actor feet
   // are linear. Intersect both inequalities instead of sampling tall bounds.
   let start=0,end=1;
   const positive=(p,q)=>{if(Math.abs(q-p)<1e-12)return p>0;const t=-p/(q-p);if(q>p)start=Math.max(start,t);else end=Math.min(end,t);return end>start+1e-10;};
   if(Number.isFinite(a.maxY)&&!positive(u.maxY-(y+delta*lo)-OCCUPANCY_EPSILON,v.maxY-(y+delta*hi)-OCCUPANCY_EPSILON))return false;
   if(Number.isFinite(a.minY)&&!positive(y+delta*lo+height-u.minY-OCCUPANCY_EPSILON,y+delta*hi+height-v.minY-OCCUPANCY_EPSILON))return false;
   return length>1e-10&&end>start+1e-10;
  }
  const inset=Math.min(1e-4,(hi-lo)/4);
  return[lo+inset,(lo+hi)/2,hi-inset].some(t=>{const x=from.x+dx*t,z=from.z+dz*t,y=floorAt(x,z),span=boundarySpanAt(a,x,z);return y!=null&&verticalOverlap(y,span.minY,span.maxY,height);});
 });
}

export function carveSurfaceOpenings(geometry,entry,openings,options){
 const p=geometry.attributes.position;if(!p)return geometry;geometry.computeBoundingBox();const b=geometry.boundingBox;
 if(!openings.overlaps({minX:b.min.x+entry.originX,maxX:b.max.x+entry.originX,minZ:b.min.z+entry.originZ,maxZ:b.max.z+entry.originZ},'ground'))return geometry;
 return cutGroundGeometry(geometry,entry,openings,options);
}

function* carveSurfaceOpeningsSteps(geometry,entry,openings,options,sliced=true){
 const p=geometry.attributes.position;if(!p)return geometry;geometry.computeBoundingBox();const b=geometry.boundingBox;
 if(!openings.overlaps({minX:b.min.x+entry.originX,maxX:b.max.x+entry.originX,minZ:b.min.z+entry.originZ,maxZ:b.max.z+entry.originZ},'ground'))return geometry;
 return yield* cutGroundGeometrySteps(geometry,entry,openings,{...options,sliced});
}

function terrainValues(terrain) {
  const r = Number(terrain?.resolution), size = Number(terrain?.size);
  const raw = terrain?.heights;
  const heights = Array.isArray(raw?.[0]) ? raw.flat() : raw;
  if (!Number.isInteger(r) || r < 2 || !Number.isFinite(size) || size <= 0 || !Array.isArray(heights) || heights.length !== r * r) return null;
  const values = heights.map(Number);
  return values.every(Number.isFinite) ? { resolution: r, size, heights: values } : null;
}

export function sampleBaseTerrain(entry, x, z) {
  const t = entry?.terrain;
  if (!t) return null;
  const gx = clamp((x - entry.originX) / t.size * (t.resolution - 1), 0, t.resolution - 1);
  const gz = clamp((z - entry.originZ) / t.size * (t.resolution - 1), 0, t.resolution - 1);
  const x0 = Math.floor(gx), z0 = Math.floor(gz);
  const x1 = Math.min(t.resolution - 1, x0 + 1), z1 = Math.min(t.resolution - 1, z0 + 1);
  const tx = gx - x0, tz = gz - z0, r = t.resolution;
  const h00 = t.heights[z0 * r + x0], h10 = t.heights[z0 * r + x1];
  const h01 = t.heights[z1 * r + x0], h11 = t.heights[z1 * r + x1];
  // Match the two rendered triangles (a,c,b) and (b,c,d), not a bilinear patch.
  return tx + tz <= 1
    ? h00 + (h10 - h00) * tx + (h01 - h00) * tz
    : h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
}

export function sampleTerrain(entry,x,z){return entry?.siteGrading?.sample(x,z)??sampleBaseTerrain(entry,x,z);}

export function nearestRoadSurface(entry, x, z, referenceHeight = null) {
  const roads=entry?.roads??[];
  if(!roads.length)return null;
  const idx=entry?.roadIndex;
  let candidates;
  if(idx?.isCurrent(roads)){
    if(idx.overlaps&&!idx.overlaps(x,z))return null;
    candidates=idx.query(x,z);
  }else candidates=roads;
  if(!candidates.length)return null;
  const terrainY = sampleTerrain(entry,x,z) ?? -Infinity;
  const hasRef = Number.isFinite(referenceHeight);
  let singleKey, singleCand = null, layers = null;
  for (let ci = 0; ci < candidates.length; ci++) {
    const road = candidates[ci];
    const surface=roadSectionSurfaceAt(road,x,z,terrainY);if(!surface)continue;
    let distSq=Infinity;
    const pts=road.points;
    for(let i=1;i<pts.length;i++){
      const a=pts[i-1],b=pts[i],dx=b.x-a.x,dz=b.z-a.z,lenSq=dx*dx+dz*dz;
      const t=lenSq?clamp(((x-a.x)*dx+(z-a.z)*dz)/lenSq,0,1):0;
      const rx=x-a.x-dx*t,rz=z-a.z-dz*t,d2=rx*rx+rz*rz;
      if(d2<distSq)distSq=d2;
    }
    const distance=Math.sqrt(distSq);
    const score=hasRef?Math.abs(surface.y-referenceHeight)+distance*.025:distance;
    const layer=Number(road.layer)||(road.bridge?1:road.tunnel?-1:0);
    // Different ramps can share a nominal OSM layer while crossing at distinct heights.
    const key=road.bridge&&hasRef?'bridge:'+road.id:layer;
    const nextCand={...surface,score,distance,id:road.id,
      bridge:surface.bridge??road.bridge,sourceKey:road.sourceKey??road.id,elevationMode:road.elevationMode,historicAlley:isHistoricAlley(road)};
    if(!layers){
      if(!singleCand){singleKey=key;singleCand=nextCand;}
      else if(singleKey===key){if(surface.y>singleCand.y)singleCand=nextCand;}
      else{layers=new Map([[singleKey,singleCand],[key,nextCand]]);}
    }else{
      const current=layers.get(key);
      if(!current||surface.y>current.y)layers.set(key,nextCand);
    }
  }
  if(!layers)return singleCand;
  let closest=null;
  for(const candidate of layers.values())if(!closest||candidate.score<closest.score)closest=candidate;
  return closest;
}

// A road on another storey must not replace nearer supporting terrain merely
// because no ground road happens to cover this point.
export function roadOrTerrainHeight(entry,x,z,referenceHeight=null){
  const terrain=sampleTerrain(entry,x,z),road=nearestRoadSurface(entry,x,z,referenceHeight);
  if(!road)return terrain;
  if(Number.isFinite(referenceHeight)&&Number.isFinite(terrain)&&Math.abs(road.y-referenceHeight)>1.25&&Math.abs(terrain-referenceHeight)<Math.abs(road.y-referenceHeight))return terrain;
  // Bind the south-tip approach to the same visible cap as the ramp.
  const onWentianApproach=entry.key==='-5_3'&&String(road.id)===WENTIAN_APPROACH_ROAD_ID;
  return road.y-(onWentianApproach?ROAD_SECTION_DEFAULTS.feetClearance:0);
}

export function hitsUnbridgedWater(entry,x,z,y,supportEntries=[entry]){
  if((entry?.dryGroundRegions??[]).some(r=>pointInPolygon(x,z,r.polygon)&&!(r.holes??[]).some(h=>pointInPolygon(x,z,h))))return false;
  const water=entry?.water??[];
  const candidates=entry?.waterIndex?.isCurrent(water)?entry.waterIndex.query(x,z):water;
  const areas=candidates.filter(area=>pointInPolygon(x,z,area.polygon)&&!(area.holes??[]).some(ring=>pointInPolygon(x,z,ring)));
  if(!areas.length)return false;
  const road=nearestRoadSurface(entry,x,z,y);
  const dry=height=>areas.every(area=>height>waterHeightAt(area,x,z)+.03);
  if(road?.bridge&&dry(road.y))return false;
  // An assembled pier/bridge uses actual public support triangles rather than
  // a duplicate OSM road. Require dry foot contact across the whole body; a
  // roof overhead, submerged deck, private floor or partial edge cannot pass.
  // A long authored bridge can be owned by another loaded tile. Resolve the
  // same physical owners as standing support, while water stays source-local.
  const owners=Array.from(supportEntries),support=Number.isFinite(y)?walkSurfaceAt(owners,x,z,y):null;
  return !support||support.public===false||Math.abs(support.y-y)>.15||!dry(support.y)||!walkFootprintFits(owners,x,z,y,ACTOR_BODY.radius+ACTOR_BODY.gap/2,{maxStep:.15,acceptSurface:s=>!s.footprintOnly&&s.public!==false});
}

function polygonSurface(polygon, material, y = 0, holes = []) {
  if (!Array.isArray(polygon) || polygon.length < 3) return null;
  const shape = new THREE.Shape();
  shape.moveTo(Number(polygon[0][0]), -Number(polygon[0][1]));
  for (const p of polygon.slice(1)) shape.lineTo(Number(p[0]), -Number(p[1]));
  shape.closePath();
  for (const ring of holes) {
    if (ring.length < 3) continue;
    const hole = new THREE.Path(); hole.moveTo(Number(ring[0][0]), -Number(ring[0][1]));
    for (const p of ring.slice(1)) hole.lineTo(Number(p[0]), -Number(p[1]));
    hole.closePath(); shape.holes.push(hole);
  }
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = y;
  mesh.receiveShadow = true;
  return mesh;
}

// The last camera pose remains useful for NPC visibility until updateCamera
// runs. Express it in the new render frame before querying that frustum.
export function rebaseCameraPosition(camera,oldX,oldZ,newX,newZ){
  camera.position.x+=oldX-newX;
  camera.position.z+=oldZ-newZ;
}

function makeDisposer(resource) {
  return () => resource.dispose?.();
}

function resourceVisitor(visitResource) {
  const disposedMaterials = new Set(), disposedTextures = new Set(), disposedGeometries = new Set();
  return obj => {
    if(obj.isInstancedMesh && typeof obj.dispose === 'function') visitResource('geometry',obj,makeDisposer(obj));
    if(obj.geometry&&!obj.userData?.sharedGeometry&&!disposedGeometries.has(obj.geometry)){
      disposedGeometries.add(obj.geometry);
      const geometry=obj.geometry;
      visitResource('geometry',geometry,makeDisposer(geometry));
    }
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      if (!material || material.userData?.worldShared || material.userData?.immutablePooled || disposedMaterials.has(material)) continue;
      disposedMaterials.add(material);
      for (const texture of Object.values(material)) {
        if (!texture?.isTexture || texture.userData.sharedSurface || texture.userData.worldShared || disposedTextures.has(texture)) continue;
        disposedTextures.add(texture);
        visitResource('texture',texture,makeDisposer(texture));
      }
      for (const uniform of Object.values(material.uniforms ?? {})) {
        const texture = uniform?.value;
        if (!texture?.isTexture || texture.userData?.sharedSurface || texture.userData?.worldShared || disposedTextures.has(texture)) continue;
        disposedTextures.add(texture);
        visitResource('texture',texture,makeDisposer(texture));
      }
      visitResource('material',material,makeDisposer(material));
    }
  };
}

export function disposeTree(root, visitResource = (_kind, _id, release) => release()) {
  root?.traverse?.(resourceVisitor(visitResource));
}

function* sceneNodes(root, visibleOnly=false) {
  if(visibleOnly&&!root.visible)return;
  yield root;
  for(const child of root.children)yield* sceneNodes(child,visibleOnly);
}

function canWriteStaticBatch(mesh){
  const {attributes,index,drawRange}=mesh.geometry;
  const xyz=attribute=>attribute.itemSize===3&&!attribute.normalized&&attribute.array?.constructor===Float32Array&&!attribute.isInterleavedBufferAttribute;
  return xyz(attributes.position)&&xyz(attributes.normal)&&
    (!index||!index.normalized&&!index.isInterleavedBufferAttribute)&&
    Number.isInteger(drawRange.start)&&(drawRange.count===Infinity||Number.isInteger(drawRange.count))&&
    !Object.values(attributes).some(a=>a.isFloat16BufferAttribute);
}

function isStaticShell(mesh){
  const {renderDomain,building,buildingVolume,buildingSurfaceRole}=mesh.userData;
  if(renderDomain!==undefined)return renderDomain==='static-shell';
  return Boolean(building || buildingVolume&&buildingSurfaceRole==='exterior');
}

function setStaticBatchBounds(part,array,split){
  // Match Box3's signed-zero and NaN behavior on rounded positions.
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
  for(let i=0;i<array.length;i+=3){
    const x=array[i],y=array[i+1],z=array[i+2];
    minX=Math.min(minX,x);minY=Math.min(minY,y);minZ=Math.min(minZ,z);
    maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);maxZ=Math.max(maxZ,z);
  }
  if(!Number.isFinite(minX+minY+minZ+maxX+maxY+maxZ))return;
  const cx=(minX+maxX)*.5,cy=(minY+maxY)*.5,cz=(minZ+maxZ)*.5;
  let radiusSq=0;
  for(let i=0;i<array.length;i+=3){
    const x=cx-array[i],y=cy-array[i+1],z=cz-array[i+2];
    radiusSq=Math.max(radiusSq,x*x+y*y+z*z);
  }
  part.boundingSphere=new THREE.Sphere(new THREE.Vector3(cx,cy,cz),Math.sqrt(radiusSq));
  if(split){
    part.boundingBox=new THREE.Box3(new THREE.Vector3(minX,minY,minZ),new THREE.Vector3(maxX,maxY,maxZ));
    part.userData.renderCell=renderCellKey(cx,cy,cz);
  }
}

function writeStaticBatch(meshes,material,weightedHeritage,maxTriangles=RENDER_BATCH_TRIANGLES){
  const facade=material.userData?.cityFacadeAtlas;
  const colorSize=meshes.some(m=>m.geometry.attributes.color?.itemSize===4)?4:3;
  // The partitioner and established draw contract consume expanded triangles.
  const ranges=meshes.map(({geometry:g})=>{
    const start=Math.max(0,g.drawRange.start);
    const end=Math.min(g.index?.count??g.attributes.position.count,start+g.drawRange.count);
    return {start,count:Math.max(0,Math.floor((end-start)/3))*3};
  });
  const count=ranges.reduce((sum,range)=>sum+range.count,0);
  const sourcePositions=new Float32Array(count*3),normals=new Float32Array(count*3);
  const uvs=new Float32Array(count*2),colors=new Float32Array(count*colorSize);
  const hasColor=meshes.some(m=>m.geometry.attributes.color);
  if(!hasColor)colors.fill(1);
  const weights=weightedHeritage?new Float32Array(count):null;
  const tiles=facade&&count?new Float32Array(count):null;
  const roles=tiles?new Float32Array(count):null,bays=tiles?new Float32Array(count):null;
  const palettes=tiles?new Uint16Array(count):null;
  const contactHeights=tiles&&material.defaultAttributeValues?.facadeContactHeight?new Float32Array(count):null;
  const trimBays=facade&&meshes.some(m=>m.userData.building?.architecturalTrim)?new Float32Array(count):null;
  // Partition centres must use the rounded Float32 positions in winding order.
  let vertexOffset=0;
  const sources=[];
  for(let m=0;m<meshes.length;m++){
    const mesh=meshes[m],{index,attributes}=mesh.geometry,{start,count}=ranges[m];
    if(mesh.matrixAutoUpdate)mesh.updateMatrix();
    const reverse=mesh.matrix.determinant()<0;
    const p=attributes.position.array,e=mesh.matrix.elements;
    const indices=index?.array,indexSize=index?.itemSize;
    sources.push({mesh,indices,indexSize,start,count,reverse});
    if(trimBays&&attributes.facadeBays){
      for(let i=0;i<count;i+=3)trimBays[vertexOffset+i]=attributes.facadeBays.getX(indices?indices[(start+i)*indexSize]:start+i);
    }
    const translationOnly=e[0]===1&&e[5]===1&&e[10]===1&&e[15]===1&&
      e[1]===0&&e[2]===0&&e[3]===0&&e[4]===0&&e[6]===0&&e[7]===0&&e[8]===0&&e[9]===0&&e[11]===0&&
      !Object.is(e[12],-0)&&!Object.is(e[13],-0)&&!Object.is(e[14],-0);
    if(translationOnly&&!indices&&start+count<=attributes.position.count){
      const tx=e[12],ty=e[13],tz=e[14];
      let to=vertexOffset*3;
      for(let from=start*3,end=from+count*3;from<end;from+=3,to+=3){
        const x=p[from],y=p[from+1],z=p[from+2];
        if(Number.isFinite(x+y+z)){
          sourcePositions[to]=x+tx;sourcePositions[to+1]=y+ty;sourcePositions[to+2]=z+tz;
        }else{
          // The full homogeneous transform propagates a non-finite coordinate to XYZ.
          const w=1/(e[3]*x+e[7]*y+e[11]*z+e[15]);
          sourcePositions[to]=(e[0]*x+e[4]*y+e[8]*z+tx)*w;
          sourcePositions[to+1]=(e[1]*x+e[5]*y+e[9]*z+ty)*w;
          sourcePositions[to+2]=(e[2]*x+e[6]*y+e[10]*z+tz)*w;
        }
      }
      vertexOffset+=count;
      continue;
    }
    for(let triangle=start;triangle<start+count;triangle+=3)for(let vertex=0;vertex<3;vertex++){
      const ordered=triangle+(reverse&&vertex!==0?3-vertex:vertex);
      const source=indices?indices[ordered*indexSize]:ordered,from=source*3,to=vertexOffset*3;
      const x=p[from],y=p[from+1],z=p[from+2];
      // Match Vector3.applyMatrix4 and applyNormalMatrix before Float32 rounding.
      if(translationOnly&&Number.isFinite(x+y+z)){
        sourcePositions[to]=x+e[12];sourcePositions[to+1]=y+e[13];sourcePositions[to+2]=z+e[14];
      }else{
        const w=1/(e[3]*x+e[7]*y+e[11]*z+e[15]);
        sourcePositions[to]=(e[0]*x+e[4]*y+e[8]*z+e[12])*w;
        sourcePositions[to+1]=(e[1]*x+e[5]*y+e[9]*z+e[13])*w;
        sourcePositions[to+2]=(e[2]*x+e[6]*y+e[10]*z+e[14])*w;
      }
      vertexOffset++;
    }
  }
  const trim=trimBays&&partitionFacadeTrim(sourcePositions,trimBays,maxTriangles);
  const cells=trim?.rows??(count/3>maxTriangles?partitionTriangleCentres(sourcePositions,maxTriangles,true):[]);
  const split=cells?.length>1;
  const reorder=split||Boolean(trim);
  const destinations=reorder?new Uint32Array(count/3):null;
  const positions=reorder?new Float32Array(count*3):sourcePositions;
  const partSizes=split?cells.map(cell=>cell.length*3):[count];
  if(reorder){
    // Populate final position ranges and the inverse triangle permutation.
    const input=new Uint32Array(sourcePositions.buffer),output=new Uint32Array(positions.buffer);
    let dest=0;
    for(const cell of cells)for(let i=0;i<cell.length;i++){
      const vertex=cell[i];
      destinations[vertex/3]=dest;
      const from=vertex*3,to=dest*3;
      for(let j=0;j<9;j++)output[to+j]=input[from+j];
      dest+=3;
    }
  }
  const normalMatrix=new THREE.Matrix3();
  let ordinal=0;
  for(const {mesh,indices,indexSize,start,count,reverse} of sources){
    const {normal,uv,color,heritageLightWeight,facadeTile,surfaceRole,facadeBays,facadePalette,facadeContactHeight}=mesh.geometry.attributes;
    const n=normal.array,f=normalMatrix.getNormalMatrix(mesh.matrix).elements;
    const bits=new Uint32Array(n.buffer,n.byteOffset,n.length);
    let lastX,lastY,lastZ,normalX,normalY,normalZ;
    for(let triangle=start;triangle<start+count;triangle+=3,ordinal++){
      let dest=destinations?destinations[ordinal]:ordinal*3;
      for(let vertex=0;vertex<3;vertex++,dest++){
        const ordered=triangle+(reverse&&vertex!==0?3-vertex:vertex);
        const source=indices?indices[ordered*indexSize]:ordered,from=source*3,to=dest*3;
        const bx=bits[from],by=bits[from+1],bz=bits[from+2];
        // Adjacent vertices often share a face normal. Compare raw bits so
        // signed zero and non-finite inputs keep the same transform behavior.
        if(bx!==lastX||by!==lastY||bz!==lastZ||bx===undefined){
          const nx=n[from],ny=n[from+1],nz=n[from+2];
          const a=f[0]*nx+f[3]*ny+f[6]*nz,b=f[1]*nx+f[4]*ny+f[7]*nz,c=f[2]*nx+f[5]*ny+f[8]*nz;
          const scale=1/(Math.sqrt(a*a+b*b+c*c)||1);
          normalX=a*scale;normalY=b*scale;normalZ=c*scale;
          lastX=bx;lastY=by;lastZ=bz;
        }
        normals[to]=normalX;normals[to+1]=normalY;normals[to+2]=normalZ;
        if(uv){uvs[dest*2]=uv.getX(source)??0;uvs[dest*2+1]=uv.getY(source)??0;}
        if(hasColor){
          const base=dest*colorSize;
          colors[base]=color?.getX(source)??1;colors[base+1]=color?.getY(source)??1;colors[base+2]=color?.getZ(source)??1;
          if(colorSize===4)colors[base+3]=color?.itemSize===4?color.getW(source):1;
        }
        if(weights)weights[dest]=heritageLightWeight.getX(source);
        if(tiles){
          tiles[dest]=facadeTile?.getX(source)??1;roles[dest]=surfaceRole?.getX(source)??0;
          bays[dest]=facadeBays?.getX(source)??-1;palettes[dest]=facadePalette?.getX(source)??0;
          if(contactHeights)contactHeights[dest]=facadeContactHeight?.getX(source)??0;
        }
      }
    }
  }
  const channels=[['position',positions,3],['normal',normals,3],['uv',uvs,2],['color',colors,colorSize]];
  if(weights)channels.push(['heritageLightWeight',weights,1]);
  if(tiles){
    channels.push(['facadeTile',tiles,1],['surfaceRole',roles,1],['facadeBays',bays,1],['facadePalette',palettes,1]);
  }
  if(contactHeights)channels.push(['facadeContactHeight',contactHeights,1]);
  let first=0;
  const parts=partSizes.map((size,index)=>{
    const part=new THREE.BufferGeometry();
    for(const [name,array,itemSize] of channels){
      const values=split?array.subarray(first*itemSize,(first+size)*itemSize):array;
      part.setAttribute(name,new THREE.BufferAttribute(values,itemSize));
    }
    first+=size;
    if(cells!==null){
      const positions=part.attributes.position.array;
      setStaticBatchBounds(part,trim?positions.subarray(0,trim.baseSizes[index]*3):positions,split);
    }
    return part;
  });
  // Non-finite centroids stay on the established generic partition path.
  return cells===null?partitionRenderGeometry(parts[0],{maxTriangles,fastCopy:true}):parts;
}

function cloneStaticBatch(meshes,material,weightedHeritage){
  const positions=[],normals=[],uvs=[],colors=[],facadeTiles=[],surfaceRoles=[],facadeBays=[],facadePalettes=[],heritageLightWeights=[];
  const contactHeights=material.defaultAttributeValues?.facadeContactHeight?[]:null;
  const colorSize=meshes.some(m=>m.geometry.attributes.color?.itemSize===4)?4:3;
  for(const mesh of meshes){
    if(mesh.matrixAutoUpdate)mesh.updateMatrix();
    const g=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone();g.applyMatrix4(mesh.matrix);
    const {position,normal,uv,color}=g.attributes,start=Math.max(0,mesh.geometry.drawRange.start),end=Math.min(position.count,start+mesh.geometry.drawRange.count),order=mesh.matrix.determinant()<0?[0,2,1]:[0,1,2];
    for(let triangle=start;triangle+2<end;triangle+=3)for(const vertex of order){const i=triangle+vertex;
      positions.push(position.getX(i),position.getY(i),position.getZ(i));normals.push(normal.getX(i),normal.getY(i),normal.getZ(i));uvs.push(uv?.getX(i)??0,uv?.getY(i)??0);
      colors.push(color?.getX(i)??1,color?.getY(i)??1,color?.getZ(i)??1);
      if(colorSize===4)colors.push(color?.itemSize===4?color.getW(i):1);
      if(weightedHeritage)heritageLightWeights.push(g.attributes.heritageLightWeight.getX(i));
      if(contactHeights)contactHeights.push(g.attributes.facadeContactHeight?.getX(i)??0);
      if(material.userData?.cityFacadeAtlas){facadeTiles.push(g.attributes.facadeTile?.getX(i)??1);surfaceRoles.push(g.attributes.surfaceRole?.getX(i)??0);facadeBays.push(g.attributes.facadeBays?.getX(i)??-1);facadePalettes.push(g.attributes.facadePalette?.getX(i)??0);}
    }
    g.dispose();
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,colorSize));geometry.computeBoundingSphere();
  if(weightedHeritage)geometry.setAttribute('heritageLightWeight',new THREE.Float32BufferAttribute(heritageLightWeights,1));
  if(facadeTiles.length)geometry.setAttribute('facadeTile',new THREE.Float32BufferAttribute(facadeTiles,1));
  if(surfaceRoles.length)geometry.setAttribute('surfaceRole',new THREE.Float32BufferAttribute(surfaceRoles,1));
  if(facadeBays.length)geometry.setAttribute('facadeBays',new THREE.Float32BufferAttribute(facadeBays,1));
  if(facadePalettes.length)geometry.setAttribute('facadePalette',new THREE.Uint16BufferAttribute(facadePalettes,1));
  if(contactHeights)geometry.setAttribute('facadeContactHeight',new THREE.Float32BufferAttribute(contactHeights,1));
  return geometry;
}

// Three.js hasEventListener(type, listener) requires a specific callback.
const hasAnyEventListener=(target,type)=>Boolean(target._listeners?.[type]?.length);

export function mergeStaticMeshes(group, material, {volumeTriangles,fastStaticBatching=true,linearBatchRemoval=true,renderPageDomains=false} = {},scan) {
  // Baking must preserve the source draw contract, not just its material.
  // Animated/custom consumers and unknown vertex channels keep their meshes.
  if(Array.isArray(material)||group.userData.tianxinRefined)return;
  const facade=material.userData?.cityFacadeAtlas,weightedHeritage=material.userData?.heritageLighting?.vertexWeighted;
  const batches=new Map();
  const references=scan?.references??new Map();
  if(!scan)for(const mesh of group.children)if(mesh.isMesh)references.set(mesh.geometry,(references.get(mesh.geometry)??0)+1);
  for(const mesh of scan?.meshes??group.children){
    if(!mesh.isMesh||mesh.material!==material||mesh.isInstancedMesh||mesh.isSkinnedMesh||!mesh.visible||mesh.userData.sharedGeometry||mesh.userData.facadeRelief||references.get(mesh.geometry)>1||mesh.morphTargetInfluences?.length||mesh.onBeforeRender!==THREE.Object3D.prototype.onBeforeRender||mesh.onAfterRender!==THREE.Object3D.prototype.onAfterRender)continue;
    const {attributes,morphAttributes}=mesh.geometry;
    if(!attributes.position||!attributes.normal||Object.keys(morphAttributes).length)continue;
    if(Object.keys(attributes).some(k=>{
      switch(k){
        case 'position':case 'normal':case 'uv':case 'color':return false;
        case 'facadeTile':case 'surfaceRole':case 'facadeBays':case 'facadePalette':return !facade;
        case 'facadeContactHeight':return !facade||!material.defaultAttributeValues?.facadeContactHeight;
        case 'heritageLightWeight':return !weightedHeritage;
        default:return true;
      }
    }))continue;
    const volume=Boolean(volumeTriangles&&mesh.userData.buildingVolume&&!facade);
    const key=`${volume}:${mesh.castShadow??''}:${mesh.receiveShadow??''}:${mesh.layers.mask??''}:${mesh.renderOrder??''}:${mesh.frustumCulled??''}:${mesh.customDepthMaterial?.uuid??''}:${mesh.customDistanceMaterial?.uuid??''}`;
    if(!batches.has(key))batches.set(key,[]);batches.get(key).push(mesh);
  }
  // Preserve Object3D event order for callers observing the intermediate tree.
  const compact=linearBatchRemoval&&(scan||
    !hasAnyEventListener(group,'childremoved')&&!hasAnyEventListener(group,'childadded')&&
    ![...batches.values()].some(meshes=>meshes.length>1&&meshes.some(mesh=>
      hasAnyEventListener(mesh,'removed')||hasAnyEventListener(mesh.geometry,'dispose'))));
  let removed;
  try{for(const meshes of batches.values()){
    if(meshes.length<2)continue;
    const fast=fastStaticBatching&&meshes.every(canWriteStaticBatch);
    const volume=volumeTriangles&&meshes[0].userData.buildingVolume&&!material.userData?.cityFacadeAtlas;
    const maxTriangles=volume?volumeTriangles:undefined;
    const parts=fast?writeStaticBatch(meshes,material,weightedHeritage,maxTriangles):
      partitionRenderGeometry(cloneStaticBatch(meshes,material,weightedHeritage),{maxTriangles});
    for(const mesh of meshes){
      if(compact){(removed??=new Set()).add(mesh);mesh.parent=null;}
      else group.remove(mesh);
      mesh.geometry.dispose();
    }
    const staticShell=renderPageDomains&&meshes.every(isStaticShell);
    for(const part of parts){
      if(!part.boundingSphere)part.computeBoundingSphere();
      const compacted=compactRenderGeometry(part);
      const finalPart=compacted!==part?(part.dispose(),compacted):part;
      const merged=new THREE.Mesh(finalPart,material),source=meshes[0];merged.castShadow=source.castShadow;merged.receiveShadow=source.receiveShadow;merged.layers.mask=source.layers.mask;merged.renderOrder=source.renderOrder;merged.frustumCulled=source.frustumCulled;merged.customDepthMaterial=source.customDepthMaterial;merged.customDistanceMaterial=source.customDistanceMaterial;
      if(staticShell)merged.userData.renderDomain='static-shell';
      group.add(merged);
    }
  }}finally{
    if(removed){
      const children=group.children;
      let write=0;
      for(const child of children)if(!removed.has(child))children[write++]=child;
      children.length=write;
    }
  }
}

function* mergeChunkStaticMeshes(root,options){
  const groups=[];
  root.traverse(o=>{if(o.isGroup)groups.push(o);});
  for(const group of groups){
    if(group.children.length<2||group.userData.tianxinRefined)continue;
    const byMaterial=new Map(),references=new Map();
    let reusable=options.linearBatchRemoval!==false&&group.add===THREE.Object3D.prototype.add&&
      !hasAnyEventListener(group,'childadded')&&!hasAnyEventListener(group,'childremoved');
    for(const mesh of group.children){
      if(!mesh.isMesh)continue;
      references.set(mesh.geometry,(references.get(mesh.geometry)??0)+1);
      if(mesh.isInstancedMesh)continue;
      const siblings=byMaterial.get(mesh.material);
      if(siblings)siblings.push(mesh);else byMaterial.set(mesh.material,[mesh]);
      reusable&&=!hasAnyEventListener(mesh,'removed')&&!hasAnyEventListener(mesh.geometry,'dispose')&&
        mesh.geometry.dispose===THREE.BufferGeometry.prototype.dispose;
    }
    // When removals are unobserved, none of the new batches can change another
    // material's source list or its original geometry reference count.
    for(const [material,meshes] of byMaterial){
      if(!reusable)mergeStaticMeshes(group,material,options);
      else if(meshes.length>1){
        if(options.sliced){
          let start=0;
          while(start<meshes.length){
            let end=start+1,vertices=meshes[start].geometry.attributes.position?.count??0;
            while(end<meshes.length&&vertices+(meshes[end].geometry.attributes.position?.count??0)<=8192){
              vertices+=meshes[end++].geometry.attributes.position?.count??0;
            }
            if(end-start>1)mergeStaticMeshes(group,material,options,{references,meshes:meshes.slice(start,end)});
            start=end;
            yield;
          }
        }else mergeStaticMeshes(group,material,options,{references,meshes});
      }
      if(options.sliced)yield;
    }
  }
}

// Every key has one promise across fetching, queued builds and promotion.
import { message as localizedNotice } from './i18n.mjs';

function* compactChunkUnbatchedMeshesSteps(root, sliced = false) {
  const references = new Map();
  const candidates = [];
  root.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    references.set(o.geometry, (references.get(o.geometry) ?? 0) + 1);
    if (!o.isInstancedMesh && !o.isSkinnedMesh) candidates.push(o);
  });
  for (let i = 0; i < candidates.length; i++) {
    const mesh = candidates[i];
    const g = mesh.geometry;
    if (references.get(g) !== 1) continue;
    if (g.userData?.__exactIndexed) continue;
    if (mesh.userData?.sharedGeometry || mesh.userData?.worldShared || mesh.userData?.sharedSurface) continue;
    if (g.userData?.sharedGeometry || g.userData?.worldShared || g.userData?.sharedSurface) continue;
    if (hasAnyEventListener(g, 'dispose') || g.dispose !== THREE.BufferGeometry.prototype.dispose) continue;
    const compacted = compactRenderGeometry(g);
    if (compacted !== g) {
      g.dispose();
      mesh.geometry = compacted;
    }
    if (sliced) yield;
  }
}

export function createChunkFailures(notify, now=()=>performance.now()){
  const records=new Map();
  return {
    record(key,error,phase){
      const previous=records.get(key);
      if(previous?.broken)return;
      if(phase==='building'||error instanceof SyntaxError){
        records.set(key,{broken:true});
        console.error('Chunk build failed: '+key,error?.stack??error);
        notify(localizedNotice`地图分块 ${key} 构建失败，当前暂无法进入该区域。`);
        return;
      }
      const delay=Math.min(60000,(previous?.delay??1000)*2);
      records.set(key,{delay,retryAt:now()+delay});
    },
    blocked(key,explicit=false){
      const failure=records.get(key);
      return Boolean(failure&&(failure.broken||(!explicit&&now()<failure.retryAt)));
    },
    reconnect(){for(const record of records.values())if(!record.broken)record.retryAt=0;},
    has:key=>records.has(key),
    delete:key=>records.delete(key),
    get size(){return records.size;},
  };
}

export function createChunkBuildQueue({sources,build,keep,priority,onError,onChange,fetchChunk,prepare}){
  const tasks=new Map();
  const diagnostics=[];
  let nextGeneration=0;
  let disposed=false;
  const current=task=>tasks.get(task.key)===task;
  function recordDiag(task,{cancelReason=null,ready=false,groundHit=null}={}){
    if(diagnostics.length>=128)diagnostics.shift();
    diagnostics.push(Object.freeze({
      key:task.key,
      generation:task.generation,
      consumers:Object.freeze([...task.consumers]),
      cancelReason,
      ready:Boolean(ready),
      groundHit,
    }));
  }
  function finish(task,value,abort=false,cancelReason=null){
    if(!current(task))return;
    tasks.delete(task.key);
    task.data=null;
    if(abort){
      recordDiag(task,{cancelReason:cancelReason??'aborted',ready:false,groundHit:false});
      task.controller?.abort();
    }else{
      recordDiag(task,{cancelReason:null,ready:Boolean(value),groundHit:Boolean(value)});
    }
    task.resolve(value);
    onChange?.();
  }
  function fail(task,error){
    if(!current(task))return;
    onError?.(task.key,error,task.state);
    finish(task,null,true,error?.message??'error');
  }
  function commit(task){
    task.state='building';
    try{finish(task,build(task.key,task.data));}
    catch(error){fail(task,error);}
  }
  function ready(task,data){
    if(!current(task))return;
    task.data=data;
    task.state='queued';
    if(task.explicit)commit(task);
  }
  function request(key,explicit=false,{consumer=explicit?'explicit':'neighborhood'}={}){
    const source=sources[key];
    if(disposed||!source)return Promise.resolve(null);
    let task=tasks.get(key);
    if(task){
      task.explicit||=explicit;
      task.consumers.add(consumer);
      if(task.explicit&&task.state==='queued')commit(task);
      return task.promise;
    }
    task={key,generation:++nextGeneration,explicit,consumers:new Set([consumer]),state:'fetching'};
    task.promise=new Promise(resolve=>{task.resolve=resolve;});
    tasks.set(key,task);
    onChange?.();
    let dependency;
    try{dependency=prepare?.(key);}
    catch(error){task.state='building';fail(task,error);return task.promise;}
    if(typeof source==='object'){
      if(dependency)dependency.then(()=>ready(task,source),error=>fail(task,error));
      else ready(task,source);
    }
    else if(current(task)){
      task.controller=new AbortController();
      const data=Promise.resolve().then(()=>current(task)?fetchChunk(source,task.controller.signal):null);
      (dependency ? Promise.all([data,dependency]).then(([chunk])=>chunk) : data)
        .then(chunk=>ready(task,chunk),error=>fail(task,error));
    }
    return task.promise;
  }
  function releaseConsumer(key,consumer){
    const task=tasks.get(key);
    if(!task)return false;
    task.consumers.delete(consumer);
    if(task.consumers.size===0&&!task.explicit&&task.state!=='building'&&!keep(task.key)){
      finish(task,null,true,'last-consumer-released');
      return true;
    }
    return false;
  }
  function cancelStale(){
    for(const task of [...tasks.values()]){
      if(!task.explicit&&task.state!=='building'&&task.consumers.size<=1&&!keep(task.key)){
        finish(task,null,true,'stale-out-of-keep');
      }
    }
  }
  function pump(){
    cancelStale();
    let next=null,best=Infinity;
    for(const task of tasks.values())if(task.state==='queued'){
      const rank=priority(task.key);
      if(!next||rank<best||rank===best&&task.key<next.key){next=task;best=rank;}
    }
    if(!next)return 0;
    commit(next);
    return 1;
  }
  return {request,releaseConsumer,cancelStale,pump,getDiagnostics:()=>diagnostics.slice(),has:key=>tasks.has(key),get size(){return tasks.size;},
    dispose(){disposed=true;for(const task of [...tasks.values()])finish(task,null,true,'disposed');}};
}


function withinBounds(x, z, bounds) {
  return !bounds || ((bounds.minX == null || x >= bounds.minX) && (bounds.maxX == null || x <= bounds.maxX)
    && (bounds.minZ == null || z >= bounds.minZ) && (bounds.maxZ == null || z <= bounds.maxZ));
}

// Source-bound natural components need their own physical roots, just as a
// building wing does. Register the rendered mesh, never a nearby POI marker.
export function registerSourceComponents(entry,bindings){
  entry.group.traverse(root=>{const definition=root.userData.sourceComponent;if(definition)bindings.register(definition,root,{owner:entry.key});});
}

/** Create the local Three.js world. It renders supplied geodata only; missing chunks remain blocked. */
// An explicit 3D target must not silently snap to a road on another storey.
// A two-dimensional map/POI target still permits the usual nearest-road search.
export function routeTargetVerticalLimit(target,connectionId=null){return connectionId ? .35 : Number.isFinite(target?.y) ? 1.25 : Infinity;}

// Classify continuous zero-progress stalls into four explicit categories so
// recovery never treats signal/chunk waits as static disconnects.
export function classifyAutoWalkStall({ waitingForChunk = false, waitingForSignal = false, vehicleBlocked = false, actorBlocked = false, staticReason = null } = {}) {
  if (waitingForChunk) return 'waiting-chunk';
  if (waitingForSignal) return 'waiting-signal';
  if (vehicleBlocked || actorBlocked) return 'dynamic-congestion';
  if (staticReason) return 'static-disconnect';
  return 'static-disconnect';
}

// Reconstruct portrait welcome framing by viewport aspect ratio so Du Fu Pavilion
// and the Xiangjiang waterfront both remain composed without horizontal clipping.
export function computePortraitWelcomeShot(aspect, landscape, portrait) {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.2 ? aspect : 0.462;
  const basePortrait = portrait ?? {
    position: { x: -3852, y: 46.5, z: 1465 },
    target: { x: -3640, y: 38, z: 1262 },
    fov: 74,
  };
  const baseLandscape = landscape ?? {
    position: { x: -3762, y: 46.5, z: 1408 },
    target: { x: -3670, y: 61, z: 1222 },
    fov: 45,
  };
  // Narrower portrait viewports pull back along the viewing ray and widen vertical FOV
  // moderately (clamped to [62, 76] deg) so horizontal FOV stays balanced (~44-52 deg)
  // while keeping both Du Fu Pavilion (upper-mid) and Xiangjiang river surface (lower-mid) in frame.
  const narrowFactor = clamp((0.75 - safeAspect) / 0.35, 0, 1);
  const targetHfovRad = (46 + 4 * (1 - narrowFactor)) * Math.PI / 180;
  const derivedVfov = 2 * Math.atan(Math.tan(targetHfovRad / 2) / safeAspect) * 180 / Math.PI;
  const fov = Number(clamp(derivedVfov, 62, 76).toFixed(2));
  const dx = basePortrait.position.x - basePortrait.target.x;
  const dz = basePortrait.position.z - basePortrait.target.z;
  const dist = Math.hypot(dx, dz) || 1;
  const pullBack = narrowFactor * 26;
  const posX = basePortrait.position.x + (dx / dist) * pullBack;
  const posZ = basePortrait.position.z + (dz / dist) * pullBack;
  const posY = basePortrait.position.y + narrowFactor * 5.5;
  const targetY = basePortrait.target.y + (baseLandscape.target.y - basePortrait.target.y) * 0.16 * (1 - narrowFactor) + 2.0 * narrowFactor;
  return {
    position: { x: Number(posX.toFixed(2)), y: Number(posY.toFixed(2)), z: Number(posZ.toFixed(2)) },
    target: { x: basePortrait.target.x, y: Number(targetY.toFixed(2)), z: basePortrait.target.z },
    fov,
    aspect: Number(safeAspect.toFixed(4)),
  };
}

export function createArchBridgeLighting(archStructureMaterial) {
  archStructureMaterial.userData.worldShared=true;
  const archRibMaterial=archStructureMaterial.clone();
  archRibMaterial.userData.estimated=true;
  archRibMaterial.emissive.setHex(0xffbf75);
  archRibMaterial.emissiveIntensity=ARCH_RIB_GLOW.day;
  const deckRailMaterial=archStructureMaterial.clone();
  deckRailMaterial.userData.estimated=true;
  deckRailMaterial.emissive.setHex(0xffbf75);
  deckRailMaterial.emissiveIntensity=0;
  let disposed=false;
  let lastNightKey=null;
  let lastNightAccent=null;
  function syncNightAccent(hour,weather='clear',force=false){
    if(disposed||!Number.isFinite(hour))return lastNightAccent;
    const key=`${Math.round(hour*1000)}|${weather??'clear'}`;
    if(!force&&key===lastNightKey)return lastNightAccent;
    lastNightKey=key;
    lastNightAccent=applyArchBridgeNightAccent({archRibMaterial,deckRailMaterial},{hour,weather});
    return lastNightAccent;
  }
  return {
    archRibMaterial,
    deckRailMaterial,
    syncNightAccent,
    setTime(mode){
      lastNightKey=null;
      if(Object.hasOwn(ARCH_RIB_GLOW,mode)){
        archRibMaterial.emissiveIntensity=ARCH_RIB_GLOW[mode];
        deckRailMaterial.emissiveIntensity=mode==='day'?0:mode==='sunset'?.1:.28;
      }
    },
    setLightingSample(sample){
      if(Number.isFinite(sample?.hour)){
        syncNightAccent(sample.hour,sample.weather??'clear');
        return;
      }
      lastNightKey=null;
      archRibMaterial.emissiveIntensity=blendPreset(ARCH_RIB_GLOW,sample);
      deckRailMaterial.emissiveIntensity=archRibMaterial.emissiveIntensity*.5;
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      archStructureMaterial.dispose();
      archRibMaterial.dispose();
      deckRailMaterial.dispose();
    }
  };
}

export async function buildTaxiRoadGraph(chunks,{checkpoint}={}){
  const nodes=[], edges=[], seen=new Set();
  for(const chunk of chunks){
    await checkpoint?.();
    for(const road of chunk.roads){
      const tags=road.sourceTags??{}, kind=tags.highway??road.kind;
      if(!/^(trunk|primary|secondary|tertiary|residential|unclassified|living_street)(_link)?$/.test(kind)||
         road.areaSpine||road.tunnel||tags.construction||
         !['yes','designated','permissive'].includes(tags.motorcar??tags.motor_vehicle??tags.vehicle??tags.access??'yes'))continue;
      const direction=String(tags.oneway??(['roundabout','circular'].includes(tags.junction)?'yes':'no'));
      const oneWay=['yes','true','1','-1'].includes(direction);
      const roadClass=/^(trunk|primary|secondary|tertiary)$/.test(kind)?'avenue':
        /^(residential|unclassified)$/.test(kind)?'street':null;
      const ids=road.points.map(([x,y,z],index)=>{
        const id=road.nativeNodeIds?.[index]!=null?`osm:${road.nativeNodeIds[index]}`:
          `road:${road.id}:${Math.round(100*(road.stations?.[index]??index))}`;
        if(!seen.has(id)){seen.add(id);nodes.push([id,x,y,z]);}
        return id;
      });
      for(let i=1;i<ids.length;i++){
        const pair=direction==='-1'?[ids[i],ids[i-1]]:[ids[i-1],ids[i]];
        edges.push([...pair,undefined,oneWay,{roadClass}]);
      }
    }
  }
  return buildGraphAsync({nodes,edges,snapRadius:110},{checkpoint});
}

export async function planTaxiRoadTrip(chunks, start, destination, {tier,checkpoint,roadGraph}={}){
  const graph=roadGraph??await buildTaxiRoadGraph(chunks,{checkpoint});
  const trip=await findRouteAsync(graph,start,{x:destination.x,z:destination.z},{
    maxStartDistance:16,maxStartVertical:2.4,targetRadius:110,allStarts:true,
    startAccept:({edge})=>tier!=='taxi'||Boolean(edge.roadClass),
    targetAccept:({edge})=>Boolean(edge.roadClass),checkpoint,
  });
  if(!trip.reachable||trip.distance<25)return null;
  const pickup=trip.points[0];
  const projection=routeProjections(graph,pickup,.05).find(p=>p.edge.id===trip.segments[0]?.edgeId);
  if(!projection)return null;
  const {edge}=projection;
  const incoming=new Map();
  function bindIncoming(to,from,edgeId){
    if(!incoming.has(to.id))incoming.set(to.id,[]);
    incoming.get(to.id).push({from,edgeId});
  }
  for(const candidate of graph.edges){
    bindIncoming(candidate.to,candidate.from,candidate.id);
    if(candidate.reverse)bindIncoming(candidate.from,candidate.to,candidate.id);
  }
  const entries=[...(edge.reverse?[edge.to]:[]),edge.from].sort((a,b)=>
    Math.hypot(b.x-pickup.x,b.z-pickup.z)-Math.hypot(a.x-pickup.x,a.z-pickup.z));
  for(const junction of entries){
    const approach=[pickup], visited=new Set([junction.id]);
    let cursor=junction, distance=Math.hypot(cursor.x-pickup.x,cursor.z-pickup.z);
    if(distance>.02)approach.push(cursor);
    while(distance<45){
      const previous=incoming.get(cursor.id)?.find(link=>link.edgeId!==edge.id&&!visited.has(link.from.id))?.from;
      if(!previous)break;
      visited.add(previous.id);
      const leg=Math.hypot(previous.x-cursor.x,previous.z-cursor.z);
      if(leg>.02){
        const ratio=Math.min(1,(45-distance)/leg);
        approach.push({x:cursor.x+(previous.x-cursor.x)*ratio,
          y:cursor.y+(previous.y-cursor.y)*ratio,z:cursor.z+(previous.z-cursor.z)*ratio});
      }
      distance+=leg;
      cursor=previous;
    }
    if(approach.length>1)return {pickupRoute:approach.reverse(),rideRoute:trip,roadClass:edge.roadClass,pickup};
  }
  return null;
}

const WALL_SLIDE_ALLOWED_CODES = new Set(['building-collision', 'street-furniture', 'actor-collision']);
const WALL_SLIDE_HEAD_ON_RATIO = 0.08;

export function sharedDockKind(spot){
  const kind=spot?.interactionKind??spot?.kind;
  return kind==='bike-dock'?'shared-bike':kind==='scooter-dock'?'shared-ebike':null;
}

const DOCK_LEVEL_TOLERANCE=1.2;
const DOCK_HINT_RADIUS=250;

export function rideDenialNotice(kind,groundY,lookup){
  const fallback='请前往附近的停放点或车行';
  const mode=kind==='bike'?'shared-bike':kind==='scooter'?'shared-ebike':null;
  if(!mode||!Number.isFinite(groundY))return fallback;
  // The locator can search beyond the requested radius, even for a typed lookup.
  const dock=lookup(DOCK_HINT_RADIUS,mode);
  if(dock?.vehicleKind!==mode||!Number.isFinite(dock.y)||
    Math.abs(dock.y-groundY)>=DOCK_LEVEL_TOLERANCE||!dock.relativeDirection||
    !Number.isFinite(dock.distance)||dock.distance<=0||dock.distance>DOCK_HINT_RADIUS)return fallback;
  const meters=Math.max(1,Math.round(dock.distance));
  return mode==='shared-bike'
    ?localizedNotice`共享单车停放点 · ${dock.relativeDirection}约 ${meters} 米`
    :localizedNotice`共享电单车停放点 · ${dock.relativeDirection}约 ${meters} 米`;
}

export function scanSharedDock(spots,groundY,mode=null,id=null){
  const dock=spots.find(spot=>sharedDockKind(spot)&&(!mode||sharedDockKind(spot)===mode)
    &&(!id||id===spot.id)&&spot.distance<=3&&Math.abs(spot.y-groundY)<DOCK_LEVEL_TOLERANCE);
  if(!dock)return null;
  return {...dock,dockId:dock.id,interactionKind:dock.interactionKind??dock.kind,
    vehicleKind:sharedDockKind(dock),shared:true,canScan:true,reason:null};
}

export function stableVenueDoor(venues,at,previous){
  const distance=v=>Math.hypot(v.door.x-at.x,v.door.z-at.z);
  const nearest=venues.slice().sort((a,b)=>distance(a)-distance(b)||a.id.localeCompare(b.id))[0];
  return previous&&venues.includes(previous)&&distance(previous)<=distance(nearest)+.12?previous:nearest??null;
}

export function isMandatoryRouteWaypoint(knot) {
  if (!knot || typeof knot !== 'object') return false;
  return Boolean(
    knot.mandatory
    || knot.mustVisit
    || knot.waypoint
    || knot.kind === 'waypoint'
    || knot.kind === 'pickup'
    || knot.kind === 'handoff'
    || (knot.anchorId != null && knot.anchorId !== '')
  );
}

/**
 * Resolve tangential wall-sliding for manual movement.
 * - Rejects water, high steps, ledges, and missing-data collisions.
 * - Prevents head-on drift (zero tangential component stops cleanly).
 * - Checks every candidate with the same collision predicate (`moveIssue`).
 */
export function resolveWallSlideStep({
  x, z, nx, nz, moveDt = 1 / 60, issueCode, clearance = null, moveIssue,
} = {}) {
  if (!WALL_SLIDE_ALLOWED_CODES.has(issueCode) || typeof moveIssue !== 'function') {
    return { slid: false, x, z, vx: 0, vz: 0, reason: 'disallowed-issue' };
  }
  const mdx = nx - x;
  const mdz = nz - z;
  const mLen = Math.hypot(mdx, mdz);
  if (!(mLen > 1e-6) || !(moveDt > 0)) {
    return { slid: false, x, z, vx: 0, vz: 0, reason: 'zero-step' };
  }
  let headOn = false;
  let tangentialSign = 0;
  let nOutX = 0;
  let nOutZ = 0;
  let hasNormal = false;
  if (typeof clearance === 'function') {
    const h = 0.001;
    const gx = clearance(nx + h, nz) - clearance(nx - h, nz);
    const gz = clearance(nx, nz + h) - clearance(nx, nz - h);
    const tx = gz;
    const tz = -gx;
    const normSq = tx * tx + tz * tz;
    if (normSq > 1e-12) {
      const invLen = 1 / Math.sqrt(normSq);
      const tUnitX = tx * invLen;
      const tUnitZ = tz * invLen;
      nOutX = gx * invLen;
      nOutZ = gz * invLen;
      hasNormal = true;
      const along = mdx * tUnitX + mdz * tUnitZ;
      const tangentialRatio = Math.abs(along) / mLen;
      if (tangentialRatio <= WALL_SLIDE_HEAD_ON_RATIO) {
        headOn = true;
      } else {
        tangentialSign = Math.sign(along);
        for (const [scale, push] of [[1, 0], [1, 0.004], [0.75, 0.004], [0.5, 0.004]]) {
          const cx = x + tUnitX * along * scale + nOutX * push;
          const cz = z + tUnitZ * along * scale + nOutZ * push;
          if (Math.hypot(cx - x, cz - z) > 1e-6 && !moveIssue(cx, cz)) {
            return {
              slid: true,
              x: cx,
              z: cz,
              vx: (cx - x) / moveDt,
              vz: (cz - z) / moveDt,
              reason: 'tangent-projection',
            };
          }
        }
      }
    }
  }
  if (headOn) {
    return { slid: false, x, z, vx: 0, vz: 0, reason: 'head-on' };
  }
  // Fallback for corners/multi-segment railings only when tangential intent exists:
  // probe strictly along the tangential side (or symmetric when no gradient was available,
  // rejecting near-90deg drift if both sides are equally clear to avoid head-on drift).
  if (tangentialSign !== 0) {
    const baseAngles = [0.32, 0.62, 0.92, 1.18];
    for (const mag of baseAngles) {
      const angle = mag * tangentialSign;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const scale = Math.max(0.25, c);
      const cx = x + (mdx * c - mdz * s) * scale;
      const cz = z + (mdx * s + mdz * c) * scale;
      if (Math.hypot(cx - x, cz - z) > 1e-5 && !moveIssue(cx, cz)) {
        return {
          slid: true,
          x: cx,
          z: cz,
          vx: (cx - x) / moveDt,
          vz: (cz - z) / moveDt,
          reason: 'corner-deflection',
        };
      }
    }
  }
  // Residual tangential velocity projection when primary & corner probes fail:
  // project velocity onto surface tangent vT = v - (v·nOut)*nOut; if |vT| > 0.05,
  // try a single 0.25*moveDt damped short-step probe validated by moveIssue.
  // If still blocked, only attenuate velocity without forcing position.
  if (hasNormal) {
    const vx0 = mdx / moveDt;
    const vz0 = mdz / moveDt;
    const vDotN = vx0 * nOutX + vz0 * nOutZ;
    const vtx = vx0 - vDotN * nOutX;
    const vtz = vz0 - vDotN * nOutZ;
    const vtMag = Math.hypot(vtx, vtz);
    if (vtMag > 0.05) {
      const probeX = x + vtx * 0.25 * moveDt;
      const probeZ = z + vtz * 0.25 * moveDt;
      const tDirX = vtx / vtMag;
      const tDirZ = vtz / vtMag;
      if (
        Math.hypot(probeX - x, probeZ - z) > 1e-6
        && !moveIssue(probeX, probeZ)
        && !moveIssue(probeX + tDirX * 0.004, probeZ + tDirZ * 0.004)
      ) {
        return {
          slid: true,
          x: probeX,
          z: probeZ,
          vx: (probeX - x) / moveDt,
          vz: (probeZ - z) / moveDt,
          reason: 'tangent-residual',
        };
      }
      return {
        slid: false,
        x,
        z,
        vx: vtx * 0.25,
        vz: vtz * 0.25,
        reason: 'blocked',
      };
    }
  }
  return { slid: false, x, z, vx: 0, vz: 0, reason: 'blocked' };
}

/**
 * Third-person anti-occlusion camera avoidance:
 * - Pulls in fast on static wall occlusion, smooth-recovers when clear.
 * - When occluded by a vehicle or pulled too close (backpack close-up), tries
 *   safe lateral sidestep or elevation lift first so head and feet stay visible.
 */
export function resolveThirdPersonCameraAvoidance({
  anchorX, anchorY, anchorZ,
  shoulderY,
  camX, camY, camZ,
  desiredArm,
  minSafeArm = 1.65,
  staticHitDist = Infinity,
  vehicleHitDist = Infinity,
  probeCandidate = null,
  prevState = null,
  dt = 0,
} = {}) {
  const dx = camX - anchorX;
  const dy = camY - shoulderY;
  const dz = camZ - anchorZ;
  const currentArm = Math.hypot(dx, dy, dz);
  const effectiveDesired = Number.isFinite(desiredArm) && desiredArm > 0.25 ? desiredArm : currentArm;
  const vehicleOccluded = Number.isFinite(vehicleHitDist) && vehicleHitDist < effectiveDesired - 0.05;
  const staticOccluded = Number.isFinite(staticHitDist) && staticHitDist < effectiveDesired - 0.05;
  const tooClose = currentArm < minSafeArm;

  let targetX = camX;
  let targetY = camY;
  let targetZ = camZ;
  let strategy = 'clear';
  let chosenYawOffset = 0;
  let chosenLift = 0;

  if ((vehicleOccluded || (tooClose && !staticOccluded)) && typeof probeCandidate === 'function' && currentArm > 1e-4) {
    const horizLen = Math.hypot(dx, dz) || 1;
    const baseDirX = dx / horizLen;
    const baseDirZ = dz / horizLen;
    const armLen = Math.max(minSafeArm, effectiveDesired);
    const candidates = [
      { yaw: 0.34, lift: 0.12, kind: 'vehicle-sidestep-left' },
      { yaw: -0.34, lift: 0.12, kind: 'vehicle-sidestep-right' },
      { yaw: 0.0, lift: 0.55, kind: 'vehicle-lift' },
      { yaw: 0.62, lift: 0.25, kind: 'vehicle-sidestep-wide-left' },
      { yaw: -0.62, lift: 0.25, kind: 'vehicle-sidestep-wide-right' },
      { yaw: 0.0, lift: 0.95, kind: 'vehicle-lift-high' },
      { yaw: 0.92, lift: 0.40, kind: 'vehicle-sidestep-max-left' },
      { yaw: -0.92, lift: 0.40, kind: 'vehicle-sidestep-max-right' },
    ];
    for (const cand of candidates) {
      const c = Math.cos(cand.yaw);
      const s = Math.sin(cand.yaw);
      const rx = baseDirX * c - baseDirZ * s;
      const rz = baseDirX * s + baseDirZ * c;
      const cx = anchorX + rx * horizLen * (armLen / Math.max(currentArm, 0.5));
      const cz = anchorZ + rz * horizLen * (armLen / Math.max(currentArm, 0.5));
      const cy = Math.max(anchorY + 1.25, camY + cand.lift);
      const hit = probeCandidate(cx, cy, cz);
      const clearDist = hit?.distance ?? Infinity;
      const candArm = Math.hypot(cx - anchorX, cy - shoulderY, cz - anchorZ);
      if (!hit || clearDist >= Math.max(minSafeArm, candArm - 0.15)) {
        targetX = cx;
        targetY = cy;
        targetZ = cz;
        strategy = cand.kind;
        chosenYawOffset = cand.yaw;
        chosenLift = cand.lift;
        break;
      }
    }
  } else if (staticOccluded && currentArm > 0.25) {
    const safeArm = Math.max(0.95, staticHitDist - 0.22);
    if (safeArm < currentArm) {
      const ratio = safeArm / currentArm;
      targetX = anchorX + dx * ratio;
      targetY = Math.max(anchorY + 1.05, shoulderY + dy * ratio);
      targetZ = anchorZ + dz * ratio;
      strategy = 'wall-pull-in';
    }
  }

  const targetOffsetX = targetX - camX;
  const targetOffsetY = targetY - camY;
  const targetOffsetZ = targetZ - camZ;
  const targetArm = Math.hypot(targetX - anchorX, targetY - shoulderY, targetZ - anchorZ);

  let outX = targetX;
  let outY = targetY;
  let outZ = targetZ;
  if (prevState && dt > 0) {
    const prevArm = Number.isFinite(prevState.arm) ? prevState.arm : targetArm;
    const pullingIn = targetArm < prevArm - 0.02 || strategy !== 'clear';
    const rate = pullingIn ? 22.0 : 5.5;
    const alpha = 1 - Math.exp(-rate * dt);
    const ox = (prevState.offsetX ?? 0) + (targetOffsetX - (prevState.offsetX ?? 0)) * alpha;
    const oy = (prevState.offsetY ?? 0) + (targetOffsetY - (prevState.offsetY ?? 0)) * alpha;
    const oz = (prevState.offsetZ ?? 0) + (targetOffsetZ - (prevState.offsetZ ?? 0)) * alpha;
    outX = camX + ox;
    outY = camY + oy;
    outZ = camZ + oz;
  }

  const appliedArm = Math.hypot(outX - anchorX, outY - shoulderY, outZ - anchorZ);
  return {
    x: outX,
    y: outY,
    z: outZ,
    strategy,
    vehicleOccluded,
    staticOccluded,
    yawOffset: chosenYawOffset,
    lift: chosenLift,
    appliedArm,
    headAndFeetVisible: appliedArm >= minSafeArm - 0.25,
    state: {
      offsetX: outX - camX,
      offsetY: outY - camY,
      offsetZ: outZ - camZ,
      arm: appliedArm,
    },
  };
}

export function pruneDynamicBlockedZones(zones, nowSec = 0) {
  const entries = zones instanceof Map ? [...zones.values()] : (Array.isArray(zones) ? zones : []);
  return entries.filter(e => e && (e.expiresAt === Infinity || (Number.isFinite(e.expiresAt) && e.expiresAt > nowSec)));
}

/**
 * Finite edge-cost callback for pedestrian routing. Penalizes sustained walking
 * along motorized carriageways proportionally to intersection length and
 * direction, without hard-banning bridges, sidewalks, crossings, unique links,
 * or unknown road bands.
 */
export function scoreWalkRouteEdge(edge, dist, { alongCarriageway = false } = {}) {
  const baseDist = Number.isFinite(dist) && dist > 0 ? dist : 0;
  if (!edge || baseDist === 0) return baseDist;
  if (edge.uniqueConnection === true) return baseDist;
  if (edge.network === 'local' || ['bridge-sidewalk', 'sidewalk', 'walkway', 'derived-roadside', 'sidewalk-continuation', 'band-crossing'].includes(edge.kind) || edge.role === 'sidewalk' || edge.role === 'derived-roadside') {
    if (edge.kind === 'band-crossing' && edge.crossing === true) return baseDist * 1.15;
    return baseDist;
  }
  if (edge.role === 'carriageway' || edge.onCarriageway === true) {
    const segLen = Number.isFinite(edge.carriagewayLength) ? Math.max(0, Math.min(baseDist, edge.carriagewayLength)) : baseDist;
    const ratio = baseDist > 0 ? segLen / baseDist : 0;
    const isCrossing = edge.crossing === true || (!alongCarriageway && ratio < 0.35);
    const penaltyFactor = isCrossing ? 0.25 : 1.15;
    return baseDist * (1 + ratio * penaltyFactor);
  }
  if (edge.kind === 'source-ground-road') {
    return baseDist * 1.1;
  }
  return baseDist * 1.35;
}

/**
 * Shared walk-endpoint arrival predicate. Stops auto-walk and clears blocked
 * state ONLY when target ID matches, final chunk is loaded, pendingFinalLeg is
 * settled, distance is within interaction radius, vertical delta is within
 * limit, physical body path is allowed, and business eligibility holds.
 */
export function resolveWalkEndpoint({
  from,
  target,
  originalTarget=null,
  routeTargetId = null,
  targetId = null,
  interactionRadius = 3,
  verticalLimit = 1.2,
  finalChunkLoaded = true,
  pendingFinalLeg = false,
  pathAllowed = false,
  businessEligible = true,
  businessReason = null,
} = {}) {
  const resolvedTargetId = targetId ?? target?.id ?? routeTargetId ?? null;
  const hasCoords = Number.isFinite(from?.x) && Number.isFinite(from?.z) && Number.isFinite(target?.x) && Number.isFinite(target?.z);
  const remainingMeters = hasCoords ? Math.hypot(target.x - from.x, target.z - from.z) : null;
  const displayNotArrived = remainingMeters == null ? null : Math.max(1, Math.ceil(remainingMeters));
  if (routeTargetId != null && resolvedTargetId != null && routeTargetId !== resolvedTargetId) {
    return { arrived: false, remainingMeters, displayMeters: displayNotArrived, reason: 'target-mismatch', shouldStop: false, clearBlocked: false };
  }
  if (!finalChunkLoaded) {
    return { arrived: false, remainingMeters, displayMeters: displayNotArrived, reason: 'chunk-loading', shouldStop: false, clearBlocked: false };
  }
  if (pendingFinalLeg) {
    return { arrived: false, remainingMeters, displayMeters: displayNotArrived, reason: 'pending-final-leg', shouldStop: false, clearBlocked: false };
  }
  if (!hasCoords) {
    return { arrived: false, remainingMeters: null, displayMeters: null, reason: 'missing-coordinates', shouldStop: false, clearBlocked: false };
  }
  const serviceGap=originalTarget?Math.hypot(originalTarget.x-from.x,originalTarget.z-from.z):remainingMeters;
  if (remainingMeters > interactionRadius || !(serviceGap<=interactionRadius)) {
    return { arrived: false, remainingMeters, displayMeters: displayNotArrived, reason: 'out-of-range', shouldStop: false, clearBlocked: false };
  }
  const hasY = Number.isFinite(from?.y) && Number.isFinite(target?.y);
  if (hasY && Math.abs(target.y - from.y) > verticalLimit) {
    return { arrived: false, remainingMeters, displayMeters: displayNotArrived, reason: 'level-mismatch', shouldStop: false, clearBlocked: false };
  }
  if (!pathAllowed) {
    return { arrived: false, remainingMeters, displayMeters: displayNotArrived, reason: 'path-blocked', shouldStop: false, clearBlocked: false };
  }
  if (!businessEligible) {
    return { arrived: false, remainingMeters, displayMeters: displayNotArrived, reason: businessReason ?? 'business-ineligible', shouldStop: false, clearBlocked: false };
  }
  return { arrived: true, remainingMeters, displayMeters: 0, reason: null, shouldStop: true, clearBlocked: true };
}

/**
 * Evaluate whether the player's current position is genuinely safe or requires
 * recovery (preventing false `already-safe` when wedged in a car-wall corner
 * where only backing out is clear after recent continuous blockage).
 */
export function evaluateRecoverySafety(evalPoint, {
  hasActiveBlock = false,
  recentStuckAgeSec = Infinity,
  onlyBackwardClear = false,
  requiredExitMeters = 3.0,
  minSafeVehicleClearance = 1.2,
  stuckMemorySec = 4.0,
} = {}) {
  if (!evalPoint) return { status: 'no-safe-point', reason: 'no-safe-point' };
  const recentlyStuck = Number.isFinite(recentStuckAgeSec) && recentStuckAgeSec < stuckMemorySec;
  if (hasActiveBlock) return { status: 'needs-recovery', reason: 'active-block' };
  if (recentlyStuck && (onlyBackwardClear || (evalPoint.continuousExitCount ?? 0) < 2)) {
    return { status: 'needs-recovery', reason: 'recent-corner-block' };
  }
  if ((evalPoint.continuousExitCount ?? 0) >= 2 &&
      (evalPoint.maxExitMeters ?? 0) >= requiredExitMeters &&
      (evalPoint.vehicleClearance ?? 0) >= minSafeVehicleClearance &&
      !evalPoint.onCarriageway) {
    return { status: 'already-safe', reason: 'already-safe' };
  }
  return { status: 'needs-recovery', reason: 'insufficient-clearance' };
}

/**
 * Advance the world clock once per frame (used before the indoor early-return
 * so indoor and outdoor time stay synchronized without double-ticking).
 */
export function advanceWorldClock(clock, dt, {
  clockTransition = null,
  advanceClock = true,
  clockSuspended = false,
  photoMode = false,
  frame,
  syncRealtimeClock,
  applyClockLighting,
  wrapHourFn,
  advanceHourFn,
} = {}) {
  if (!clock) return { clockTransition, ticked: false };
  if (clock.kind === 'realtime') {
    syncRealtimeClock?.(frame);
    return { clockTransition, ticked: true };
  }
  if (dt && clockTransition) {
    const move = clockTransition;
    move.elapsed = Math.min(1, move.elapsed + dt / 0.8);
    const blend = move.elapsed ** 2 * (3 - 2 * move.elapsed);
    clock.hour = move.elapsed === 1 ? move.to : wrapHourFn(move.from + move.delta * blend);
    const nextTransition = move.elapsed === 1 ? null : move;
    applyClockLighting?.();
    return { clockTransition: nextTransition, ticked: true };
  }
  if (dt && advanceClock && !clockSuspended && !photoMode && clock.playing) {
    clock.hour = advanceHourFn(clock.hour, dt);
    applyClockLighting?.();
    return { clockTransition, ticked: true };
  }
  return { clockTransition, ticked: false };
}

/**
 * Rank recovery candidates by clearance, verified >=3m continuation, and
 * penalty against recent stuck locations so recovery never just nudges 1m into
 * the same trap.
 */
export function rankRecoveryCandidates(candidates, {
  stuckHistory = [],
  minExitMeters = 3.0,
  minSafeVehicleClearance = 1.2,
  minRecoveryMove = 0.5,
  stuckPenaltyRadius = 2.8,
} = {}) {
  const scored = [];
  for (const c of candidates ?? []) {
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
    if (Math.round((c.distance ?? 0) * 1000) / 1000 <= minRecoveryMove) continue;
    const maxExit = Number.isFinite(c.maxExitMeters) ? c.maxExitMeters : 0;
    if (maxExit < minExitMeters - 1e-6 || (c.continuousExitCount ?? 0) < 1) continue;
    const predictedClear = Number.isFinite(c.predictedVehicleClearance) ? c.predictedVehicleClearance : Infinity;
    if (predictedClear < 0.85) continue;
    const vehicleClear = Number.isFinite(c.vehicleClearance) ? c.vehicleClearance : 6;
    const clearVehicle = Math.min(vehicleClear, Number.isFinite(predictedClear) ? predictedClear : 6, 6);

    let nearStuckCount = 0;
    let minStuckDist = Infinity;
    for (const s of stuckHistory) {
      if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.z)) continue;
      const d = Math.hypot(c.x - s.x, c.z - s.z);
      if (d < minStuckDist) minStuckDist = d;
      if (d < stuckPenaltyRadius) nearStuckCount++;
    }
    const inBlocked = Boolean(c.inBlockedZone) || nearStuckCount > 0;
    const tier = (c.continuousExitCount ?? 0) >= 2 && clearVehicle >= minSafeVehicleClearance && !c.onCarriageway && !inBlocked
      ? 4
      : (c.continuousExitCount ?? 0) >= 1 && clearVehicle >= minSafeVehicleClearance && !c.onCarriageway && !inBlocked
        ? 3
        : (c.continuousExitCount ?? 0) >= 1 && clearVehicle >= 0.8 && !inBlocked
          ? 2
          : 1;
    const advanceBonus = c.forwardProgressVerified ? 35 : 0;
    const goalDeltaBonus = Math.max(-6, Math.min(12, c.goalAdvanceMeters ?? 0)) * 3.5;
    const routeBonus = (c.exitConnectsToRoute ? 25 : 0) + (c.routeDist != null ? Math.max(0, 12 - Math.min(c.routeDist, 12)) * 0.15 : 0);
    const stuckPenalty = nearStuckCount * 85 + (minStuckDist < 1.5 ? 60 : 0);
    const exitBonus = Math.min(maxExit, 6) * 4 + (c.continuousExitCount ?? 0) * 3;
    const score = tier * 100 + clearVehicle * 6 + exitBonus + advanceBonus + goalDeltaBonus + routeBonus - stuckPenalty - (c.distance ?? 0) * 0.65;
    scored.push({ candidate: c, score, tier, nearStuckCount, minStuckDist });
  }
  scored.sort((a, b) => b.score - a.score || (a.candidate.distance ?? 0) - (b.candidate.distance ?? 0));
  return scored;
}

// A 65 degree vertical field of view needs about four metres for a standing
// character to occupy a little over one third of the portrait frame.
export function indoorFraming(height, aspect, clearance = Infinity) {
  const tall = Math.max(0, Math.min(1, (height - 3.4) / 2));
  const portrait = Math.max(0, Math.min(1, (1.35 - aspect) / 0.85));
  const reach = 2.5 + tall * (0.95 + 0.5 * portrait);
  const boom = Math.max(0, Math.min(reach, clearance));
  const space = Math.min(1, boom / reach);
  return {
    boom,
    eye: Math.min(height - 0.25, 1.48 + tall * space * (0.36 + 0.13 * portrait)),
    tilt: 0.16 - tall * space * (0.035 + 0.025 * portrait),
  };
}

export function indoorSightScore(yaw, inward, ray) {
  const forward = ray(yaw, 24);
  const flanks = Math.min(ray(yaw - 0.23, 12), ray(yaw + 0.23, 12));
  const rear = ray(yaw + Math.PI, 4.2);
  // The wider central sweep catches objects between the lens and the shoulders.
  const shoulders = ray(yaw + Math.PI, 4.2, 0.42);
  return forward + flanks * 0.7 + rear + shoulders * 1.5
    + 3 * Math.cos(yaw - inward) - (forward < 1.6 ? 12 : 0);
}

export async function createWorld({ canvas, manifest, pois = [], spawnPrefetch = null, buildingHeightEvidence=null, buildingHeightEvidenceResolver=null, buildingSourceSha256=null, buildingExteriorCatalog=null, buildingExteriorResolver=null, environmentObjects=null, publicAreas=null, waterBodies=null, streetLifeCatalog, facadeLookOptions=null, visualDetails = {}, actorSpatialGridEnabled=true, reuseCorridorCandidates=true, budgetNpcCorridorWidths=true, fogCullHistoryChunks = true, woodPassBatching = true, scenicStaticBatching = true, frameScheduler, resourceRegistry, memoryGovernor: memoryGovernorOverride = null, useWorker=true, useSlicedPipeline=true, rendererFactory=options=>new THREE.WebGLRenderer(options), sourceModelFactory=createSourceModelKit, wuyiModuleLoader=null, onState, onNotice, onWalkStep, onFootstep, onPositionReset, onStreetFind, onStreetActivityComplete, onStreetToyEvent, onStreetToySound, onFishingAction, fishingRuleVersion=1, cityAudio, playerAppearance, welcomePreview: initialWelcomePreview = false, welcomeDirectorOptions = null, buildingDirectoryOptions = null, atmosphereControllerOptions = null, venueSessionOptions = null } = {}) {
  if (!canvas) throw new TypeError('createWorld requires a canvas');
  if (!manifest || manifest.schemaVersion !== 1) throw new TypeError('Unsupported or missing world manifest schemaVersion');
  const heightEvidenceCatalog=validateBuildingHeightEvidence(buildingHeightEvidence);
  const heightEvidenceResolver=typeof buildingHeightEvidenceResolver==='function'
    ?buildingHeightEvidenceResolver()
    :(buildingHeightEvidenceResolver&&typeof buildingHeightEvidenceResolver.ensureChunk==='function'
      ?buildingHeightEvidenceResolver
      :(buildingHeightEvidenceResolver&&typeof buildingHeightEvidenceResolver==='object'&&buildingHeightEvidenceResolver.index
        ?createChunkedHeightEvidenceResolver(buildingHeightEvidenceResolver)
        :null));
  const heightEvidenceSourceSha256=heightEvidenceCatalog?.sourceSha256??heightEvidenceResolver?.index?.sourceSha256??buildingHeightEvidenceResolver?.index?.sourceSha256??null;
  if(heightEvidenceCatalog&&heightEvidenceCatalog.sourceSha256!==buildingSourceSha256)throw new TypeError('建筑高度资料与当前城市源数据版本不一致，请重新导入高度资料。');
  if(heightEvidenceSourceSha256&&buildingSourceSha256&&heightEvidenceSourceSha256!==buildingSourceSha256)throw new TypeError('建筑高度资料与当前城市源数据版本不一致，请重新导入高度资料。');
  if(heightEvidenceResolver?.index?.sourceSha256&&buildingSourceSha256&&heightEvidenceResolver.index.sourceSha256!==buildingSourceSha256)throw new TypeError('建筑高度资料与当前城市源数据版本不一致，请重新导入高度资料。');
  const heightEvidence=heightEvidenceResolver?.asCatalog?.()??heightEvidenceCatalog;
  const exteriorCatalog=validateBuildingExteriors(buildingExteriorCatalog,buildingSourceSha256);
  if(buildingExteriorResolver&&typeof buildingExteriorResolver==='object'&&buildingExteriorResolver.index&&buildingSourceSha256&&buildingExteriorResolver.index.sourceSha256!==buildingSourceSha256){
    throw new TypeError('Invalid building exterior index identity');
  }
  const publicAreaKit=validatePublicAreas(publicAreas,manifest,buildingSourceSha256);
  if(streetLifeCatalog===undefined&&manifest.productionScope){
    streetLifeCatalog=await fetch(new URL('../data/street-life.json',import.meta.url))
      .then(response=>response.ok?response.json():null).catch(()=>null);
  }
  const streetLife=createStreetLife(streetLifeCatalog);
  let cornerContext=visualDetails.streetCorners===false?null:(visualDetails.streetCornerCityContext??null);
  const cornerContextPromise=visualDetails.streetCorners===false||cornerContext||!(manifest.productionScope&&streetLifeCatalog)
    ?null
    :loadChangshaStreetCornerContext().catch(error=>{console.warn('Shared street corners unavailable',error);return null;});
  // Decorations can be built off-scene. Their seats and interactions become
  // queryable at the same publication boundary as the terrain and collision.
  for(const name of ['getStreetLifeSpots','findNearbyStreetLife','findNearbyStools']){
    const query=streetLife[name];
    streetLife[name]=(...args)=>{
      const seen=new Set(),out=[];
      for(const item of query(...args)){
        if(!item||!entries.has(item.chunkKey??keyAt(item.x,item.z)))continue;
        const id=name==='findNearbyStools'?(item.seatId??item.id):item.id;
        if(id!=null){if(seen.has(id))continue;seen.add(id);}
        out.push(item);
      }
      return Object.freeze(out);
    };
  }
  const environmentSource=validateEnvironmentCatalog(environmentObjects,manifest);
  const exteriorChunksSha256=exteriorCatalog?.chunksSha256??buildingExteriorResolver?.index?.chunksSha256??null;
  if(manifest.buildingExteriors&&(!exteriorChunksSha256||exteriorChunksSha256!==manifest.buildingExteriors.chunksSha256))throw new TypeError('建筑表面资料与当前地图版本不一致，请重新生成表面计划。');
  const size = Number(manifest.chunkSize) || 1024;
  const terrainGrading=manifest.terrain?.grading??null;
  const roadHeightDatum=manifest.roadSections?.heightDatum??null;
  if(roadHeightDatum&&roadHeightDatum!==terrainGrading?.datum)throw new TypeError('Road and terrain height datums differ');
  const gradeGround=(x,z,y)=>wuyiGround(x,z,y,terrainGrading);
  const chunkSources = manifest.chunks && typeof manifest.chunks === 'object' ? manifest.chunks : {};
  const bounds = manifest.bounds ?? null;
  const win=canvas.ownerDocument?.defaultView??globalThis;
  const nav=win.navigator;
  const isAppleMobile=/iPhone|iPad|iPod/.test(nav?.userAgent??'')||
    (nav?.platform==='MacIntel'&&nav.maxTouchPoints>1);
  const mobileProfile=detectMobileRenderProfile({
    isAppleMobile,isMobileUA:isAppleMobile||(nav?.userAgentData?.mobile??/Android|Mobile/i.test(nav?.userAgent??'')),
    coarsePointer:win.matchMedia?.('(pointer: coarse)').matches, maxTouchPoints:nav?.maxTouchPoints,
    shortSidePx:Math.min(win.innerWidth??0,win.innerHeight??0),deviceMemoryGb:nav?.deviceMemory,
    hardwareConcurrency:nav?.hardwareConcurrency,
  });
  const {mobile}=mobileProfile;
  const memoryGovernor=memoryGovernorOverride??(mobile?createMobileMemoryGovernor(mobileProfile):null);
  const streamingRenderDetails=visualDetails.streamingRenderDetails===true;
  // The application owns a frame budget. Standalone scene consumers can opt in
  // when they drive both publication and cold pool retirement themselves.
  const renderPagesEnabled=visualDetails.renderPages??Boolean(frameScheduler);
  // The app opts into the bounded streaming profile. Direct assembly callers
  // can still accumulate the earlier full-detail scene between restores.
  const defaultCache = chunkCacheLimit(Number(manifest.cacheLimit)||(streamingRenderDetails?undefined:36),mobile);
  const maxCache = mobile?Math.min(defaultCache,mobileProfile.maxChunks):defaultCache;
  const trimFoggedHistory = streamingRenderDetails && !Number(manifest.cacheLimit) && fogCullHistoryChunks;
  const geometryBudget = (isAppleMobile ? 48 : mobile ? 96 : 128)*1024**2;
  let residentGeometryBytes=0;
  const fogCullMargin = 32;
  const QUALITY_PRESETS = {
    low: { maxDpr: 1.25, shadows: false, shadowIntervalMs: Infinity, fogNear: 450, fogFar: 1600, cameraFar: 6000, waterWaves: 1, waterBankLights: false },
    medium: { maxDpr: 1.25, shadows: true, shadowIntervalMs: 200, fogNear: 600, fogFar: 2100, cameraFar: 6000, waterWaves: 2, waterBankLights: true },
    high: { maxDpr: 1.5, shadows: true, shadowIntervalMs: mobile?120:260, fogNear: 700, fogFar: 2600, cameraFar: 6000, waterWaves: 3, waterBankLights: true },
    ultra: { maxDpr: 2.0, shadows: true, shadowIntervalMs: 200, fogNear: 820, fogFar: 3200, cameraFar: 6000, waterWaves: 4, waterBankLights: true },
  };
  let qualityMode = mobileProfile.quality ?? (mobile ? 'low' : 'high');
  let shadowDirty = true;
  let shadowPageVersion = 0, shadowMode;
  const shouldRefreshShadow=createShadowRefreshPolicy(Math.max(SHADOW_TARGET_MOVE_METRES,12),{throttleDirty:true}),lastShadowMatrix=new THREE.Matrix4();
  const retailPortalSight=createRetailPortalSight();
  let npcShadowDirty = false;
  const renderer = rendererFactory({ canvas, antialias: mobileProfile.antialias??true, alpha: false,
    preserveDrawingBuffer: false, powerPreference: mobile?'low-power':'high-performance' });
  if (renderer.debug) renderer.debug.checkShaderErrors = false;
  let pixelRatio = Math.min(win.devicePixelRatio || 1,mobileProfile.maxDpr??QUALITY_PRESETS[qualityMode].maxDpr);
  let lastMobileRender, lastGovernorFrame, appliedMobileDprCap, lastTextureSample=-Infinity, fixedTextureBytes=0;
  let sceneMountRevision=0, applyingGovernorTier=false, governorWarmupUntilMs=0, wasWelcomePreview=Boolean(initialWelcomePreview), consecutiveSlowFrames=0;
  const ownedTextureBytes=new Map();
  renderer.setPixelRatio(pixelRatio);
  const toneCurves=['agx','aces','neutral'];
  let toneMapping=toneCurves.includes(visualDetails.toneMapping)?visualDetails.toneMapping:undefined;
  if (!toneMapping && typeof visualDetails.acesEnabled==='boolean') toneMapping=visualDetails.acesEnabled?'aces':'neutral';
  let lutEnabled=visualDetails.lutEnabled!==false;
  let selectiveBloomEnabled=visualDetails.selectiveBloomEnabled??!mobile;
  const selectiveBloom=createSelectiveBloom(renderer);
  const gtao=createAmbientOcclusion(selectiveBloom);
  gtao.setQuality(qualityMode);
  const initialArtProfileId = typeof visualDetails.artProfile === 'string' && visualDetails.artProfile.trim()
    ? visualDetails.artProfile.trim()
    : NEXT_GEN4_PROFILE_ID;
  const artLayerHost = createArtLayerHost({
    scene: null,
    camera: null,
    profile: initialArtProfileId,
    qualityTier: qualityMode,
  });
  const qualityGovernor = createQualityGovernor({
    initialTier: qualityMode,
    onTierChange(event) {
      if (disposed || applyingGovernorTier) return;
      if (event.reason !== 'auto-downgrade' && event.reason !== 'auto-upgrade') return;
      if (event.to === qualityMode) return;
      applyingGovernorTier = true;
      try {
        setQuality(event.to, { fromGovernor: true });
      } finally {
        applyingGovernorTier = false;
      }
    },
  });
  const isArtBenchContext = Boolean(
    visualDetails.artBench
    || (typeof win?.location?.search === 'string' && /(?:^|[?&])(?:bench|art-bench|artBench)=/i.test(win.location.search)),
  );
  if (isArtBenchContext) {
    qualityGovernor.setArtBenchLock(true, qualityMode);
  } else if (mobile) {
    qualityGovernor.lockTier('mobile', qualityMode);
  }
  const activeArtProfileConfig = () => artLayerHost.getProfileConfig();
  const isModernArtProfile = (id) => id === ROUTE_B_PROFILE_ID || id === NEXT_GEN4_PROFILE_ID;
  gtao.setAdaptiveProfile(activeArtProfileConfig().ao?.mode === 'multi-scale', qualityMode);
  // G4 passes mounted in strict order: G4-a GI -> G4-b Volumetric -> D3 Cloud Shadows -> G4-c TAA/Tilt-Shift.
  // Constructed disabled; syncG4ProfileAndQuality() at startup enables them for next-gen4-preview and keeps 0 DC / 0 bytes under route-b-2024 / legacy-gen1.
  const g4SimplifiedGI = createG4SimplifiedGI(selectiveBloom, { quality: qualityMode, enabled: false });
  const g4VolumetricAtmosphere = createG4VolumetricAtmosphere(selectiveBloom, { quality: qualityMode, config: { enabled: false } });
  const g4CloudShadows = createG4CloudShadows(selectiveBloom, { quality: qualityMode, enabled: false });
  const g4ContactShadows = createG4ContactShadows(selectiveBloom, { quality: qualityMode, enabled: false });
  const g4TaaTiltShift = createG4TaaTiltShift(selectiveBloom, { quality: qualityMode, taaEnabled: false, tiltShiftEnabled: false });
  let g4WaterMicroDetail = null;
  let g4WaterMicroDetailLoading = null;
  let g4WaterMicroRoot = null;
  let g4CityLifeMicro = null;
  let g4CityLifeMicroLoading = null;
  let g4SyncGen = 0;
  const g4Toggles = {
    g4aSimplifiedGI: true,
    g4bVolumetricAtmosphere: true,
    g4cTaa: true,
    tiltShiftDof: true,
    volumetricCloudShadows: true,
    xiangjiangMicroDetail: true,
  };
  const g4TiltShift = {
    focusDistanceMeters: 85,
    apertureFStop: 4.0,
    tiltShiftBlurPx: 2.2,
  };
  let g4ElapsedSec = 0;
  let syncingG4Hud = false;
  const g4SunDir = new THREE.Vector3();
  const g4SunView = new THREE.Vector3();
  const cloudRingScratch = new THREE.Vector2();
  let lastFacadeReliefNightWeight = null;
  const g4DrawSize = new THREE.Vector2();
  selectiveBloom.setG4MemoryProviders({
    gi: () => g4SimplifiedGI.evidence().allocatedBytes,
    volumetric: () => g4VolumetricAtmosphere.evidence().allocatedBytes,
    taa: () => g4TaaTiltShift.evidence().allocatedBytes,
    contactShadows: () => g4ContactShadows.evidence().allocatedBytes,
    cloudShadows: () => g4CloudShadows.evidence().allocatedBytes,
    waterMicro: () => (g4WaterMicroDetail ? g4WaterMicroDetail.evidence().allocatedBytes : 0),
    cityLife: () => (g4CityLifeMicro ? g4CityLifeMicro.evidence().allocatedBytes : 0),
  });
  const voxelEdgePatch = isModernArtProfile(activeArtProfileConfig().profileId)
    ? createVoxelEdgeShaderPatch({ strengthMode: 'subtle' })
    : null;
  const selectedToneMapping=()=>toneMapping??'agx';
  configureCityColourOutput(renderer,{toneMapping:selectedToneMapping()});
  renderer.shadowMap.enabled = QUALITY_PRESETS[qualityMode].shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const scene = new THREE.Scene();
  scene.matrixAutoUpdate = false;
  scene.updateMatrix();
  scene.updateMatrixWorld(false);
  scene.background = new THREE.Color(0x88badb);
  scene.fog = new THREE.Fog(0x88badb, QUALITY_PRESETS[qualityMode].fogNear, QUALITY_PRESETS[qualityMode].fogFar);
  const canopyFoliage = visualDetails.canopyFoliage === false ? null : createCanopyFoliage({
    motionPreference: canvas.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)'),
  });
  const camera = new THREE.PerspectiveCamera(65, 1, 0.1, QUALITY_PRESETS[qualityMode].cameraFar);
  const cameraRig = createThirdPersonRig(camera), passageCamera=createPassageCameraClearance(camera), stride=createWalkingStride();
  const motionPreference=canvas.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const streetPresence=visualDetails.streetPresence!==false;
  let stepSequence=0,stepClock=0;
  const footsteps=[];
  const worldRoot = new THREE.Group();
  worldRoot.matrixAutoUpdate = false;
  worldRoot.updateMatrix();
  worldRoot.updateMatrixWorld(false);
  const npcRigPool = new THREE.Group();
  npcRigPool.name = 'npc-rig-pool';
  npcRigPool.matrixAutoUpdate = false;
  npcRigPool.updateMatrix();
  npcRigPool.updateMatrixWorld(false);
  let deliveryPickupMarker = null;
  let deliveryPickupMarkerTarget = null;
  const dealerships = new Map();
  const dealershipRevisions = new Map();
  const dealerDeliveries = new Map();
  let taxiSession, taxiCabin, passengerView, passengerLanding;
  let taxiChaseFallback = false, taxiCameraEvidence = null;
  let manualPitchTouched = false, spawnClearanceEvidence = null;
  const taxiRaycaster = new THREE.Raycaster();
  taxiRaycaster.layers.enable(SCENIC_QUERY_LAYER);
  const taxiTmpVecA = new THREE.Vector3(), taxiTmpVecB = new THREE.Vector3(), taxiTmpVecC = new THREE.Vector3();
  const taxiTmpBox = new THREE.Box3();
  scene.add(worldRoot);
  worldRoot.add(artLayerHost.root);

  // Register Route-B decorative art layers (strictly non-pickable, zero PointLight).
  // Skip registration entirely under legacy-gen1 to avoid building unused resources.
  if (activeArtProfileConfig().profileId !== 'legacy-gen1') {
    const archByHostRoad = new Map();
    for (const bridge of ARCH_BRIDGES) {
      archByHostRoad.set(String(bridge.hostRoad), bridge);
      for (const deckRoad of bridge.deckRoads ?? []) archByHostRoad.set(String(deckRoad), bridge);
    }
    const bridgeChunkLayers = new Map();
    artLayerHost.registerLayer({
      id: 'rb-3b-bridge-voxel-detail',
      order: 10,
      onProfileChange(profileConfig, ctx) {
        ctx.root.visible = isModernArtProfile(profileConfig.profileId);
      },
      mount(ctx) {
        ctx.root.visible = isModernArtProfile(ctx.getProfileConfig().profileId);
      },
      onChunkLoaded({ key, entry }, ctx) {
        const existing = bridgeChunkLayers.get(key);
        if (existing) {
          ctx.root.remove(existing.group);
          existing.dispose();
          bridgeChunkLayers.delete(key);
        }
        const bridgeSpans = [];
        let matchedBridge = null;
        for (const road of entry?.roads ?? []) {
          if (!road?.bridge || !Array.isArray(road.points) || road.points.length < 2) continue;
          const rid = String(road.id ?? '').replace(/^way\//, '');
          const skey = String(road.sourceKey ?? '').replace(/^way\//, '');
          const arch = archByHostRoad.get(rid) ?? archByHostRoad.get(skey) ?? null;
          if (!arch) continue;
          if (!matchedBridge) matchedBridge = arch;
          bridgeSpans.push({
            id: `${key}:${rid}`,
            points: road.points,
            width: Number.isFinite(road.width) && road.width > 4 ? road.width : 22,
            deckY: road.points[0]?.y,
          });
        }
        if (!bridgeSpans.length) return;
        const tier = ctx.getProfileConfig().qualityTier;
        const layer = createBridgeVoxelDetailLayer({
          bridgeSpans,
          qualityTier: tier === 'ultra' ? 'high' : tier,
          nightFactor: 0,
          bridgeId: matchedBridge?.id ?? bridgeSpans[0]?.id ?? null,
          era: matchedBridge?.nightProgram?.era ?? null,
          nightProgram: matchedBridge?.nightProgram ?? null,
        });
        bridgeChunkLayers.set(key, layer);
        ctx.root.add(layer.group);
      },
      onChunkDisposed(key, ctx) {
        const layer = bridgeChunkLayers.get(key);
        if (!layer) return;
        ctx.root.remove(layer.group);
        layer.dispose();
        bridgeChunkLayers.delete(key);
      },
      update(frame) {
        const tier = frame.qualityTier === 'ultra' ? 'high' : frame.qualityTier;
        for (const layer of bridgeChunkLayers.values()) {
          layer.update({ nightFactor: frame.nightFactor ?? 0, qualityTier: tier, timeSec: frame.deterministicTime });
        }
      },
      dispose(ctx) {
        for (const layer of bridgeChunkLayers.values()) {
          ctx.root.remove(layer.group);
          layer.dispose();
        }
        bridgeChunkLayers.clear();
      },
    });

    // RB-3A: Xiangjiang & Orange Isle stepped voxel embankment skin
    const embankmentChunkLayers = new Map();
    artLayerHost.registerLayer({
      id: 'rb-3a-voxel-embankment',
      order: 15,
      onProfileChange(profileConfig, ctx) {
        ctx.root.visible = isModernArtProfile(profileConfig.profileId);
      },
      mount(ctx) {
        ctx.root.visible = isModernArtProfile(ctx.getProfileConfig().profileId);
      },
      onChunkLoaded({ key, entry }, ctx) {
        const existing = embankmentChunkLayers.get(key);
        if (existing) {
          ctx.root.remove(existing.layer.group);
          existing.layer.dispose();
          embankmentChunkLayers.delete(key);
        }
        const waters = entry?.water ?? [];
        if (!waters.length) return;
        const bankSegments = [];
        for (const water of waters) {
          for (const line of water?.shoreLines ?? []) {
            if (!Array.isArray(line) || line.length < 2) continue;
            for (let i = 1; i < line.length; i++) {
              const a = line[i - 1];
              const b = line[i];
              if (!a || !b) continue;
              const mx = (a[0] + b[0]) * 0.5;
              const mz = (a[1] + b[1]) * 0.5;
              let wl;
              try { wl = waterHeightAt(water, mx, mz); } catch { continue; }
              if (!Number.isFinite(wl)) continue;
              bankSegments.push({ a, b, waterLevel: wl });
            }
          }
        }
        if (!bankSegments.length) return;
        const tier = ctx.getProfileConfig().qualityTier;
        const layer = createVoxelEmbankmentSkin({
          bankSegments,
          sampleGroundY: (x, z) => {
            const y = sampleTerrain(entry, x, z);
            return Number.isFinite(y) ? y : NaN;
          },
          isWater: (x, z) => waters.some(
            (w) => pointInPolygon(x, z, w.polygon ?? []) && !(w.holes ?? []).some((h) => pointInPolygon(x, z, h)),
          ),
          qualityTier: tier === 'ultra' ? 'high' : tier,
          originX: entry.originX,
          originZ: entry.originZ,
          bounds: {
            minX: entry.originX,
            maxX: entry.originX + size,
            minZ: entry.originZ,
            maxZ: entry.originZ + size,
          },
          maxVisibleDistance: tier === 'ultra' ? 1200 : tier === 'high' ? 650 : 420,
          enableRhythmProps: true,
        });
        if (!layer.drawCalls) {
          layer.dispose();
          return;
        }
        layer.group.position.set(entry.originX, 0, entry.originZ);
        embankmentChunkLayers.set(key, { layer });
        ctx.root.add(layer.group);
      },
      onChunkDisposed(key, ctx) {
        const item = embankmentChunkLayers.get(key);
        if (!item) return;
        ctx.root.remove(item.layer.group);
        item.layer.dispose();
        embankmentChunkLayers.delete(key);
      },
      update(frame) {
        const cam = frame.cameraWorld;
        const tier = frame.qualityTier;
        const maxDist = tier === 'ultra' ? 1200 : tier === 'high' ? 650 : 420;
        for (const item of embankmentChunkLayers.values()) {
          if (cam && Number.isFinite(cam.x) && Number.isFinite(cam.z)) {
            item.layer.setVisibleDistance(cam, maxDist);
          }
        }
      },
      dispose(ctx) {
        for (const item of embankmentChunkLayers.values()) {
          ctx.root.remove(item.layer.group);
          item.layer.dispose();
        }
        embankmentChunkLayers.clear();
      },
    });

    // RB-5C: Yuelu Mountain & riverside multi-layer voxel shrubs, grass tufts & scree
    const hillsideChunkLayers = new Map();
    artLayerHost.registerLayer({
      id: 'rb-5c-hillside-foliage',
      order: 25,
      onProfileChange(profileConfig, ctx) {
        ctx.root.visible = isModernArtProfile(profileConfig.profileId);
      },
      mount(ctx) {
        ctx.root.visible = isModernArtProfile(ctx.getProfileConfig().profileId);
      },
      onChunkLoaded({ key, entry }, ctx) {
        const existing = hillsideChunkLayers.get(key);
        if (existing) {
          ctx.root.remove(existing.layer.group);
          existing.layer.dispose();
          hillsideChunkLayers.delete(key);
        }
        const treePositions = [];
        for (const t of entry?.trees ?? []) {
          if (!Number.isFinite(t?.x) || !Number.isFinite(t?.z)) continue;
          treePositions.push({
            x: t.x - entry.originX,
            z: t.z - entry.originZ,
            radius: Math.max(0.85, (t.scale ?? 1) * 1.15),
          });
        }
        const slopeZones = [];
        const terrain = entry?.terrain;
        let maxH = -Infinity;
        let minH = Infinity;
        if (terrain?.heights?.length) {
          for (let i = 0; i < terrain.heights.length; i++) {
            const h = terrain.heights[i];
            if (h > maxH) maxH = h;
            if (h < minH) minH = h;
          }
        }
        const isHillsideChunk = Number.isFinite(maxH) && (maxH >= 62 || (maxH - minH) >= 12);
        if (isHillsideChunk) {
          const grid = 4;
          const cell = size / grid;
          const waters = entry?.water ?? [];
          const buildings = entry?.buildings ?? [];
          for (let gz = 0; gz < grid; gz++) {
            for (let gx = 0; gx < grid; gx++) {
              const lx0 = gx * cell;
              const lz0 = gz * cell;
              const cx = entry.originX + lx0 + cell * 0.5;
              const cz = entry.originZ + lz0 + cell * 0.5;
              const hC = sampleTerrain(entry, cx, cz);
              if (!Number.isFinite(hC)) continue;
              const hX = sampleTerrain(entry, cx + 4, cz);
              const hZ = sampleTerrain(entry, cx, cz + 4);
              const slope = Number.isFinite(hX) && Number.isFinite(hZ)
                ? Math.hypot((hX - hC) / 4, (hZ - hC) / 4)
                : 0;
              if (hC < 56 && slope < 0.14) continue;
              const inWater = waters.some((w) => pointInPolygon(cx, cz, w.polygon ?? []) && !(w.holes ?? []).some((h) => pointInPolygon(cx, cz, h)));
              if (inWater) continue;
              const inBldg = buildings.some((b) => Array.isArray(b.polygon) && pointInPolygon(cx, cz, b.polygon));
              if (inBldg) continue;
              slopeZones.push({
                minX: lx0 + 2,
                maxX: lx0 + cell - 2,
                minZ: lz0 + 2,
                maxZ: lz0 + cell - 2,
                density: slope >= 0.22 ? 1.15 : 0.85,
              });
            }
          }
          for (const road of entry?.roads ?? []) {
            if (!road || road.bridge || road.tunnel || !Array.isArray(road.points) || road.points.length < 2) continue;
            if (!/^(footway|path|track|steps)$/.test(String(road.kind ?? ''))) continue;
            const pts = road.points.map((p) => [p.x - entry.originX, p.z - entry.originZ]);
            slopeZones.push({
              points: pts,
              width: Number.isFinite(road.width) ? road.width : 2.2,
              trailEdge: true,
              density: 0.9,
            });
          }
        }
        if (!treePositions.length && !slopeZones.length) return;
        const tier = ctx.getProfileConfig().qualityTier;
        const layer = createHillsideFoliageDetailLayer({
          treePositions,
          slopeZones,
          sampleGroundY: (x, z) => {
            const y = sampleTerrain(entry, x, z);
            return Number.isFinite(y) ? y : NaN;
          },
          qualityTier: tier === 'ultra' ? 'high' : tier,
          seed: `${key}:rb5c`,
          canopyShadeContrast: ctx.getProfileConfig().profileId === NEXT_GEN4_PROFILE_ID ? 0.55 : 0,
          sunDirection: (() => {
            const dir = new THREE.Vector3().subVectors(sun.position, sun.target.position);
            return dir.lengthSq() > 1e-6 ? dir.normalize() : new THREE.Vector3(-180, 280, 120).normalize();
          })(),
          originX: entry.originX,
          originZ: entry.originZ,
        });
        if (!layer.drawCalls) {
          layer.dispose();
          return;
        }
        layer.group.position.set(entry.originX, 0, entry.originZ);
        hillsideChunkLayers.set(key, {
          layer,
          centerX: entry.originX + size * 0.5,
          centerZ: entry.originZ + size * 0.5,
        });
        ctx.root.add(layer.group);
      },
      onChunkDisposed(key, ctx) {
        const item = hillsideChunkLayers.get(key);
        if (!item) return;
        ctx.root.remove(item.layer.group);
        item.layer.dispose();
        hillsideChunkLayers.delete(key);
      },
      update(frame) {
        const cx = frame.cameraWorld?.x;
        const cz = frame.cameraWorld?.z;
        const maxDistSq = 360 * 360;
        for (const item of hillsideChunkLayers.values()) {
          if (Number.isFinite(cx) && Number.isFinite(cz)) {
            const dx = item.centerX - cx;
            const dz = item.centerZ - cz;
            item.layer.group.visible = (dx * dx + dz * dz) <= maxDistSq;
          }
        }
      },
      dispose(ctx) {
        for (const item of hillsideChunkLayers.values()) {
          ctx.root.remove(item.layer.group);
          item.layer.dispose();
        }
        hillsideChunkLayers.clear();
      },
    });

    const streetChunkLayers = new Map();
    artLayerHost.registerLayer({
      id: 'rb-4a-street-semantics',
      order: 20,
      onProfileChange(profileConfig, ctx) {
        ctx.root.visible = isModernArtProfile(profileConfig.profileId);
      },
      mount(ctx) {
        ctx.root.visible = isModernArtProfile(ctx.getProfileConfig().profileId);
      },
      onChunkLoaded({ key, entry }, ctx) {
        const existing = streetChunkLayers.get(key);
        if (existing) {
          ctx.root.remove(existing.layer.group);
          existing.layer.dispose();
          streetChunkLayers.delete(key);
        }
        const groundRoads = (entry?.roads ?? []).filter(
          (r) => r && !r.bridge && !r.tunnel && Array.isArray(r.points) && r.points.length >= 2,
        );
        if (!groundRoads.length) return;
        const tier = ctx.getProfileConfig().qualityTier;
        const layer = createStreetSemanticsLayer({
          roads: groundRoads,
          sampleGroundY: (x, z) => {
            const y = sampleTerrain(entry, x, z);
            return Number.isFinite(y) ? y : undefined;
          },
          qualityTier: tier === 'ultra' ? 'high' : tier,
          originX: entry.originX,
          originZ: entry.originZ,
        });
        layer.group.position.set(entry.originX, 0, entry.originZ);
        const centerX = entry.originX + size * 0.5;
        const centerZ = entry.originZ + size * 0.5;
        streetChunkLayers.set(key, { layer, centerX, centerZ });
        ctx.root.add(layer.group);
      },
      onChunkDisposed(key, ctx) {
        const item = streetChunkLayers.get(key);
        if (!item) return;
        ctx.root.remove(item.layer.group);
        item.layer.dispose();
        streetChunkLayers.delete(key);
      },
      update(frame) {
        const tier = frame.qualityTier === 'ultra' ? 'high' : frame.qualityTier;
        const cx = frame.cameraWorld?.x;
        const cz = frame.cameraWorld?.z;
        const maxDistSq = 340 * 340;
        for (const item of streetChunkLayers.values()) {
          if (Number.isFinite(cx) && Number.isFinite(cz)) {
            const dx = item.centerX - cx;
            const dz = item.centerZ - cz;
            item.layer.group.visible = (dx * dx + dz * dz) <= maxDistSq;
          }
          if (item.layer.group.visible) {
            item.layer.update({
              glow: frame.glow ?? 0,
              weather: frame.weather ?? 'clear',
              qualityTier: tier,
            });
          }
        }
      },
      dispose(ctx) {
        for (const item of streetChunkLayers.values()) {
          ctx.root.remove(item.layer.group);
          item.layer.dispose();
        }
        streetChunkLayers.clear();
      },
    });

    const crownChunkBatches = new Map();
    artLayerHost.registerLayer({
      id: 'rb-6a-building-crown-podium',
      order: 30,
      onProfileChange(profileConfig, ctx) {
        ctx.root.visible = isModernArtProfile(profileConfig.profileId);
      },
      mount(ctx) {
        ctx.root.visible = isModernArtProfile(ctx.getProfileConfig().profileId);
      },
      onChunkLoaded({ key, entry }, ctx) {
        const existing = crownChunkBatches.get(key);
        if (existing) {
          ctx.root.remove(existing.batch.root);
          existing.batch.dispose();
          crownChunkBatches.delete(key);
        }
        if (!Array.isArray(entry?.buildings) || entry.buildings.length === 0) return;
        const batch = createBuildingCrownPodiumBatch({
          buildings: entry.buildings,
          facadeReliefEdges: entry.facadeReliefEdges ?? [],
          qualityTier: ctx.getProfileConfig().qualityTier,
          originX: entry.originX,
          originZ: entry.originZ,
          nightFactor: 0,
        });
        batch.root.position.set(entry.originX, 0, entry.originZ);
        crownChunkBatches.set(key, { batch, originX: entry.originX, originZ: entry.originZ });
        ctx.root.add(batch.root);
      },
      onChunkDisposed(key, ctx) {
        const item = crownChunkBatches.get(key);
        if (!item) return;
        ctx.root.remove(item.batch.root);
        item.batch.dispose();
        crownChunkBatches.delete(key);
      },
      update(frame) {
        const cx = frame.cameraWorld?.x;
        const cz = frame.cameraWorld?.z;
        const tier = frame.qualityTier;
        const nf = frame.nightFactor ?? 0;
        const maxChunkEdgeDist = tier === 'ultra' ? 450 : tier === 'high' ? 450 : 320;
        for (const { batch, originX, originZ } of crownChunkBatches.values()) {
          if (Number.isFinite(cx) && Number.isFinite(cz) && Number.isFinite(maxChunkEdgeDist)) {
            const dx = cx < originX ? originX - cx : cx > originX + size ? cx - (originX + size) : 0;
            const dz = cz < originZ ? originZ - cz : cz > originZ + size ? cz - (originZ + size) : 0;
            const visible = Math.hypot(dx, dz) <= maxChunkEdgeDist;
            batch.root.visible = visible;
            if (!visible) continue;
          } else {
            batch.root.visible = true;
          }
          batch.setNightFactor(nf);
          if (Number.isFinite(cx) && Number.isFinite(cz)) {
            batch.updateLod(cx, cz, tier);
          }
          const roofFoliage = batch.root.getObjectByName('crown-roof-garden-foliage');
          if (roofFoliage) {
            roofFoliage.visible = !Number.isFinite(frame.cameraClearanceY) || frame.cameraClearanceY >= 8;
          }
        }
      },
      dispose(ctx) {
        for (const { batch } of crownChunkBatches.values()) {
          ctx.root.remove(batch.root);
          batch.dispose();
        }
        crownChunkBatches.clear();
      },
    });

    let ambientCityLife = null;
    let ambientCityLifeModule = null;
    let ambientCityLifeLoadPromise = null;
    let ambientCityDirty = true;
    const ambientChunkRoads = new Map();
    const FALLBACK_AMBIENT_PLAZAS = [
      { id: 'wuyi-square-far', center: [-2864, 48, 124], radius: 75, weight: 1.0 },
      { id: 'xiangjiang-riverfront-far', center: [-3630, 38, 1330], radius: 90, weight: 0.85 },
      { id: 'orange-isle-promenade-far', center: [-4268, 40, 105], radius: 85, weight: 0.8 },
    ];
    function rebuildAmbientCityLife(ctx) {
      if (ambientCityLife) {
        ctx.root.remove(ambientCityLife.root);
        ambientCityLife.dispose();
        ambientCityLife = null;
      }
      const roadPolylines = [];
      const bridgeLanes = [];
      for (const roads of ambientChunkRoads.values()) {
        for (const road of roads) {
          if (road.bridge) {
            bridgeLanes.push(road);
          } else {
            roadPolylines.push(road);
          }
        }
      }
      if (!roadPolylines.length && !bridgeLanes.length) {
        ambientCityDirty = false;
        return;
      }
      if (!ambientCityLifeModule) {
        if (!ambientCityLifeLoadPromise) {
          ambientCityLifeLoadPromise = import('./ambient-city-life.mjs').then((mod) => {
            ambientCityLifeModule = mod;
            ambientCityDirty = true;
            return mod;
          }).catch(() => { ambientCityLifeLoadPromise = null; return null; });
        }
        return;
      }
      const tier = ctx.getProfileConfig().qualityTier;
      ambientCityLife = ambientCityLifeModule.createAmbientCityLifeLayer({
        roadPolylines,
        bridgeLanes,
        plazaZones: FALLBACK_AMBIENT_PLAZAS,
        qualityTier: tier === 'ultra' ? 'high' : tier,
        deterministicSeed: 20261214,
        nearCutoff: 360,
        farCutoff: 1500,
      });
      ctx.root.add(ambientCityLife.root);
      ambientCityDirty = false;
    }
    artLayerHost.registerLayer({
      id: 'rb-7a-ambient-city-life',
      order: 40,
      onProfileChange(profileConfig, ctx) {
        ctx.root.visible = isModernArtProfile(profileConfig.profileId);
      },
      mount(ctx) {
        ctx.root.visible = isModernArtProfile(ctx.getProfileConfig().profileId);
      },
      onChunkLoaded({ key, entry }) {
        const selected = [];
        for (const road of entry?.roads ?? []) {
          if (!road || !Array.isArray(road.points) || road.points.length < 2) continue;
          const kind = String(road.kind ?? '');
          const isMajor = road.bridge || /^(motorway|trunk|primary|secondary|tertiary)/.test(kind);
          if (!isMajor) continue;
          let polyLen = 0;
          for (let i = 1; i < road.points.length; i++) {
            const a = road.points[i - 1];
            const b = road.points[i];
            polyLen += Math.hypot(b.x - a.x, (b.y ?? 0) - (a.y ?? 0), b.z - a.z);
          }
          // Skip short chunk-clipped ramp stubs to prevent curved-ramp vehicle bunching.
          if (polyLen < 20) continue;
          const roadWidth = Number.isFinite(road.width) ? road.width : 12;
          const lanes = roadWidth <= 7.5 ? 1 : (roadWidth <= 14 ? 2 : 4);
          selected.push({
            id: `${key}:${road.id ?? selected.length}`,
            points: road.points,
            width: roadWidth,
            lanes,
            oneway: Boolean(road.oneway),
            bridge: Boolean(road.bridge),
          });
        }
        if (selected.length) {
          ambientChunkRoads.set(key, selected);
          ambientCityDirty = true;
        }
      },
      onChunkDisposed(key) {
        if (ambientChunkRoads.delete(key)) {
          ambientCityDirty = true;
        }
      },
      update(frame, ctx) {
        const denseOccluded = Boolean(frame.inDenseUrbanCore) && Number.isFinite(frame.cameraClearanceY) && frame.cameraClearanceY < 8;
        ctx.root.visible = isModernArtProfile(ctx.getProfileConfig().profileId) && !denseOccluded;
        if (!ctx.root.visible) return;
        if (ambientCityDirty) rebuildAmbientCityLife(ctx);
        if (!ambientCityLife) return;
        ambientCityLife.update(frame.delta ?? 0, {
          cameraPosition: frame.cameraWorld,
          nightFactor: frame.nightFactor ?? 0,
          deterministicTime: frame.deterministicTime,
          weather: frame.weather,
          isRaining: frame.weather === 'rain',
          hour: frame.hour,
        });
      },
      dispose(ctx) {
        if (ambientCityLife) {
          ctx.root.remove(ambientCityLife.root);
          ambientCityLife.dispose();
          ambientCityLife = null;
        }
        ambientChunkRoads.clear();
        ambientCityDirty = false;
      },
    });

    // RB-9A: Mid-to-far super-chunk HLOD proxy system coupled with QualityGovernor budget
    const hlodProxy = createHlodProxyManager({
      chunkSize: size,
      superChunkSpan: 2,
      hlodDistance: qualityGovernor.getTierConfig().hlodDistance,
      hysteresis: qualityGovernor.getTierConfig().hlodHysteresis,
    });
    artLayerHost.registerLayer({
      id: 'rb-9a-hlod-proxy',
      order: 50,
      onProfileChange(profileConfig, ctx) {
        ctx.root.visible = isModernArtProfile(profileConfig.profileId);
      },
      mount(ctx) {
        ctx.root.visible = isModernArtProfile(ctx.getProfileConfig().profileId);
        ctx.root.add(hlodProxy.root);
      },
      onChunkLoaded({ key, entry }) {
        if (Array.isArray(entry?.buildings) && entry.buildings.length > 0) {
          hlodProxy.registerChunkBuildings(key, entry.buildings);
        }
      },
      onChunkDisposed(key) {
        hlodProxy.removeChunk(key);
      },
      update(frame, ctx) {
        if (!ctx.root.visible) return;
        hlodProxy.setNightFactor(frame.nightFactor ?? 0);
        hlodProxy.setDayContrast(ctx.getProfileConfig().profileId === NEXT_GEN4_PROFILE_ID ? 0.75 * (1 - (frame.nightFactor ?? 0)) : 0);
        const cam = frame.cameraWorld;
        if (cam && Number.isFinite(cam.x) && Number.isFinite(cam.z)) {
          const visibleLoadedChunks = new Set();
          for (const [k, e] of entries) {
            if (e?.group?.visible !== false) visibleLoadedChunks.add(k);
          }
          hlodProxy.updateVisibility(cam, visibleLoadedChunks, qualityGovernor.getTierConfig());
        }
      },
      dispose(ctx) {
        ctx.root.remove(hlodProxy.root);
        hlodProxy.dispose();
      },
    });
  }
  const bufferUploads=createChunkBufferUploads(frameScheduler && renderer.getContext?.());
  let compiledMaterials=new WeakMap();
  const pendingWelcomeShaderCompiles=new Set();
  let welcomeShadersReady=!renderer.compile;
  let welcomePrewarmStage=renderer.compile?'materials':'ready';
  let welcomePrewarmPrepDone=false;
  let welcomeEnvWarmed=!initialWelcomePreview;
  let welcomeShaderWarmupStartedMs=null;
  let welcomeShaderWarmupTimeoutReason=null;
  let welcomePrewarmFallbackReason=null;
  const WELCOME_SHADER_WARMUP_TIMEOUT_MS=15000;
  const renderPages=createRenderPages({
    scheduler:frameScheduler, maxPagesPerFrame:visualDetails.maxPagesPerFrame??(mobile?1:2),
    onSwap:()=>{shadowDirty=true;shadowPageVersion++;},
    prepareUpload(page){
      const batch=inflight.createUploadBatch();
      const seen=new Map();
      for(const resource of page.owned){
        if(resource.isBufferGeometry)bufferUploads.queueGeometry(resource,batch.queueUpload);
        if(resource.isInstancedMesh)bufferUploads.queueInstances(resource,batch.queueUpload);
      }
      for(const mesh of page.group.children)queueMeshPrograms(mesh,batch.queueUpload,seen);
      return batch;
    },
  });
  renderPages.root.name='static-render-pages';
  scene.add(renderPages.root);
  {
    const _rpAdd = renderPages.root.add.bind(renderPages.root);
    renderPages.root.__staticMatrixDirty = true;
    renderPages.root.add = function (...args) {
      this.__staticMatrixDirty = true;
      return _rpAdd(...args);
    };
    renderPages.root.updateMatrixWorld = function (force) {
      if (!force && !this.matrixWorldNeedsUpdate && !this.__staticMatrixDirty) return;
      this.__staticMatrixDirty = false;
      THREE.Object3D.prototype.updateMatrixWorld.call(this, true);
    };
  }
  resourceRegistry??=createResourceRegistry();
  const resourcePool=createResourcePool({resourceRegistry});
  const poolEvictionTask=Symbol('cold chunk resources');
  let poolEvictionQueued=false;
  const independentShells=new Map();
  let friends;
  const ambientLife = createAmbientLife(scene, sampleAmbientSite, motionPreference);
  
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.0);
  sun.position.set(-180, 280, 120);
  scene.add(sun);
  const cascades=createCascadedShadows(scene,sun);
  cascades.setQuality(qualityMode);
  cascades.setMode(QUALITY_PRESETS[qualityMode].shadows?'full':'off');

  const materials=createCityMaterialLibrary(),colorMaterial=materials.create;
  materials.prepareContinuous?.();
  // Explicit source and bank-node identities; upper entrances remain unverified.
  const spanningDeckConfig=[{sourceId:'708297569',shoreRoads:['389257508','638722035'],shoreNodes:[[6655624706,6655624707],[6655624714,6655624713]],minimumSpan:180,maximumSpan:350,baySpacing:5,pierFractions:[49.54/224,(49.54+120)/224],levelProfile:{lowerDepth:1.5,rise:[[0,0],[49.54/224,6],[(49.54+120)/224,6],[1,0]],plantingBands:[{left:.17,right:.28,start:.03,spacing:.105,length:.09,count:9},{left:.59,right:.7,start:.03,spacing:.105,length:.09,count:9}],approaches:[{road:'389257508',hint:[3560.4,-691.68],via:[[3562.5,-699],[3569,-706],[3574,-711]],t:.1},{road:'638722035',hint:[3781.59,-748.06],via:[[3774,-746],[3768,-748],[3763,-753]],t:.9}]}}];
  const bridgeReference={state:'reference-estimate',source:'https://www.icswb.com/h/160/20210224/700075.html'};
  const bridgeStructureMaterials={frame:colorMaterial(0xb6a27e,{colourSource:bridgeReference}),brace:colorMaterial(0x6f7372,{colourSource:bridgeReference}),pier:colorMaterial(0xa2a398,{colourSource:bridgeReference}),rail:colorMaterial(0x9ca9a5,{colourSource:bridgeReference}),underside:colorMaterial(0x686b68,{side:THREE.DoubleSide,colourSource:bridgeReference}),marking:colorMaterial(0xdfbd5a,{colourSource:bridgeReference})};
  for(const material of Object.values(bridgeStructureMaterials))material.userData.worldShared=true;
  const archStructureMaterial=ARCH_BRIDGES.length?colorMaterial(0xa2a398,{colourSource:{state:'reference-estimate',source:ARCH_BRIDGES[0].source}}):null;
  const archLighting=archStructureMaterial?createArchBridgeLighting(archStructureMaterial):null;
  const lighting=createCityLighting(scene,sun,{renderer,materials,cascades,artProfile:activeArtProfileConfig(),initialHour:initialWelcomePreview?19.05:null,initialWeather:'clear',deferEnvironment:Boolean(initialWelcomePreview)});
  const yieldMacrotask=()=>new Promise(resolve=>setTimeout(resolve,0));
  let deferredEnvTimer=null;
  const heightRiverFog=createHeightRiverFog(waterBodies,lighting.atmosphereUniforms);
  const farAtmosphere=createFarAtmospherePass(scene,camera,lighting.sky);
  const cityClouds=createCityClouds(farAtmosphere.scene);
  farAtmosphere.add(cityClouds.mesh);
  const skylineData=manifest.productionScope?.id==='changsha-urban-v1'
    ?loadFarSkyline(manifest,buildingSourceSha256).catch(error=>{
      console.warn('Far skyline unavailable:',error.message);
      return null;
    })
    :null;
  let streetCorners=cornerContext?createStreetCornerBatches(worldRoot,cornerContext):null;
  let streetCornersDisposed=false;
  const pendingStreetCornerChunks=new Map();
  streetCorners?.mount(cornerContext,demoStreetCorners(cornerContext));
  if(cornerContextPromise){
    void cornerContextPromise.then(loadedContext=>{
      if(streetCornersDisposed||!loadedContext||streetCorners){
        pendingStreetCornerChunks.clear();
        return;
      }
      cornerContext=loadedContext;
      streetCorners=createStreetCornerBatches(worldRoot,cornerContext);
      streetCorners.mount(cornerContext,demoStreetCorners(cornerContext));
      let mountedBackfill=false;
      for(const [entry,pending] of pendingStreetCornerChunks){
        if(!entry.streetCorners){
          entry.streetCorners=fittedStreetCorners(cornerContext,pending.furnishedSpots,pending.placeCorner);
        }
        if(entries.get(entry.key)===entry&&!entry.welcomeLite&&entry.streetCorners?.length&&!entry.streetCornersMounted){
          streetCorners.mount(entry,entry.streetCorners);
          entry.streetCornersMounted=true;
          mountedBackfill=true;
        }
      }
      pendingStreetCornerChunks.clear();
      if(mountedBackfill)shadowDirty=true;
    });
  }
  function sampleRainImpactSurface(worldX, worldZ, { cameraY } = {}) {
    const entry = findEntry(worldX, worldZ);
    if (!entry) return null;
    const refY = Number.isFinite(cameraY) ? cameraY - 1.6 : player.groundY;
    if (entry.water?.length) {
      for (let i = 0; i < entry.water.length; i += 1) {
        const area = entry.water[i];
        if (pointInPolygon(worldX, worldZ, area.polygon) && !(area.holes ?? []).some(ring => pointInPolygon(worldX, worldZ, ring))) {
          const wy = waterHeightAt(area, worldX, worldZ);
          if (Number.isFinite(wy)) {
            const road = nearestRoadSurface(entry, worldX, worldZ, refY);
            if (road?.bridge && road.y > wy + 0.03) return { kind: 'ground', y: road.y };
            return { kind: 'water', y: wy };
          }
        }
      }
    }
    const y = roadOrTerrainHeight(entry, worldX, worldZ, refY);
    if (!Number.isFinite(y)) return null;
    return { kind: 'ground', y };
  }
  const cityWeather=createCityWeather(scene,{quality:qualityMode,mobile,sampleSurface:sampleRainImpactSurface});
  let weatherPrewarmed=false,weatherPrewarmSkipFrames=0,bvhSceneSeeded=false,bvhSeedQueue=null;
  const surfaces=createPixelPalette({pixelArt:false,anisotropy:Math.min(8,renderer.capabilities.getMaxAnisotropy())});
  const [sourceModelKit,loadedSkyline]=await Promise.all([
    sourceModelFactory({anisotropy:Math.min(8,renderer.capabilities.getMaxAnisotropy()),
      deferModels:streamingRenderDetails && sourceModelFactory===createSourceModelKit}),
    skylineData,
    surfaces.loadExternalTextures().catch(e=>{console.warn('外部材质未加载：',e.message);return {loaded:0,fallback:true};}),
  ]);
  if(initialWelcomePreview)await yieldMacrotask();
  const nonGeoPropStart=(()=>{
    const rawStart=manifest.start??null;
    if(!rawStart)return null;
    return inWuyi(rawStart.x,rawStart.z)?{...rawStart,...wuyiStart}:rawStart;
  })();
  const nonGeoPropKit=createNonGeoPropKit({
    anisotropy:Math.min(8,renderer.capabilities.getMaxAnisotropy()),
    start:nonGeoPropStart,
    chunkSize:size,
    defer:true,
    shouldDeferLoad:()=>shouldShortCircuitOfflineChunkLoad(globalThis.navigator),
    onCollidersChanged:entry=>{
      if(entry?.furniture)entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
    },
  });
  const farSkyline=loadedSkyline?createFarSkyline(farAtmosphere.scene,loadedSkyline):null;
  if(farSkyline)farAtmosphere.add(farSkyline.mesh);
  const wetGround = {texture:'ground',...lighting.facadeSkyUniforms};
  const groundMat = cityWeather.roadWetness.apply(colorMaterial(0xffffff,{map:surfaces.texture('grass')}),wetGround);
  const bridgeMat = colorMaterial(0x8b8170);
  const facadeMeta=surfaces.getFacadeMeta();
  const cityBuildingKit=createBuildingKit({surfaces,createMaterial:materials.create,facadeReferences:facadeMeta.references,facadeRows:facadeMeta.rows,facadeVariants:facadeMeta.variantProfiles??facadeMeta.variants,facadeEmissive:facadeMeta.emissiveAtlas??null,enhancedFacades:true,facadeLookOptions,commercialNightBoost:.80,skyUniforms:lighting.facadeSkyUniforms,contactQuality:qualityMode,facadeV2:visualDetails.facadeV2??(qualityMode==='high'||qualityMode==='ultra'),voxelEdgePatch});
  const npcGlowThreshold=.02;
  let clock = realtimeClock(), clockSample = null, photoClock = null, clockSuspended = false;
  let clockTransition = null, lastRealtimeFrame;
  let facadeGlowCurrent=0,facadeGlowFrom=0,facadeGlowTarget=0,facadeGlowElapsed=0,facadeGlowDuration=0;
  const heritageKit=createHeritageKit({surfaces,createMaterial:materials.create});
  const cityWater = createCityWater({
    material: colorMaterial(0x437f92),
    quality: qualityMode,
    rippleParent: scene,
    dayWaterSaturationScale: isModernArtProfile(activeArtProfileConfig().profileId) ? 0.68 : 1.0,
  });
  const riverReflectionSource=RIVER_BOAT_ROUTE_PLAN.waterSource;
  const riverVisibility=createRiverVisibility(riverReflectionSource);
  const riverReflection=createPlanarReflection({uniforms:cityWater.uniforms,staticMaterials:new Set([
    groundMat,bridgeMat,archStructureMaterial,archLighting?.archRibMaterial,archLighting?.deckRailMaterial,...Object.values(bridgeStructureMaterials),
  ].filter(Boolean))});
  const metroNightGlowUpdaters = new Map();
  let lastMetroNightGlowKey = null;
  function currentNightCraftHour() {
    if (Number.isFinite(clockSample?.hour)) return clockSample.hour;
    if (Number.isFinite(clock?.hour)) return clock.hour;
    return PRESET_HOURS[timeMode] ?? 12;
  }
  const CHUNK_OSM_SIGN_MAX = 12;
  function mountChunkOsmSigns(entry, sampleGroundY) {
    const hasPoiCandidates = Array.isArray(pois) ? pois.length > 0 : Boolean(pois?.records?.length);
    const commercialBuildings = Array.isArray(entry.buildings) && entry.buildings.length ? entry.buildings : null;
    if (!hasPoiCandidates && !commercialBuildings) {
      entry.osmSigns = null;
      return null;
    }
    const handle = createAlignedOsmSignGroup({
      THREE,
      pois,
      chunkBounds: {
        minX: entry.originX,
        maxX: entry.originX + size,
        minZ: entry.originZ,
        maxZ: entry.originZ + size,
      },
      hour: currentNightCraftHour(),
      weather,
      maxSigns: CHUNK_OSM_SIGN_MAX,
      originX: entry.originX,
      originZ: entry.originZ,
      sampleGroundY,
      buildings: entry.buildings,
      commercialBuildings,
      roads: entry.roads,
      maxAnisotropy: renderer?.capabilities?.getMaxAnisotropy?.(),
    });
    if (!handle || handle.count <= 0) {
      handle?.dispose?.();
      entry.osmSigns = null;
      return null;
    }
    entry.osmSigns = handle;
    entry.group.add(handle.group);
    return handle;
  }
  function disposeChunkOsmSigns(entry) {
    if (!entry?.osmSigns) return;
    const handle = entry.osmSigns;
    entry.osmSigns = null;
    handle.dispose?.();
  }
  function syncNightCraftLighting(force = false) {
    if (disposed) return;
    const hour = currentNightCraftHour();
    archLighting?.syncNightAccent?.(hour, weather, force);
    const metroKey = `${Math.round(hour * 1000)}|${weather ?? 'clear'}`;
    if (force || metroKey !== lastMetroNightGlowKey) {
      lastMetroNightGlowKey = metroKey;
      for (const updateMetroNightGlow of metroNightGlowUpdaters.values()) {
        updateMetroNightGlow(hour, weather);
      }
      for (const entry of entries.values()) {
        entry.osmSigns?.updateLighting?.(hour, weather);
      }
    }
  }
  const screenReflections=createScreenSpaceReflections();
  let removePlanarPass,removeSSRPass,hdrReflectionsUnavailable=false;
  const waterMat = cityWater.material;
  const waterGlintHandle = applyWaterGlint(waterMat, { quality: qualityMode, enabled: false });
  const shoreMat=useShoreWaterline(colorMaterial(0xffffff,{map:surfaces.texture('revetment'),side:THREE.DoubleSide}));shoreMat.userData.worldShared=true;
  const waterCutMat=colorMaterial(0xffffff,{map:surfaces.texture('earth'),side:THREE.DoubleSide});waterCutMat.userData.worldShared=true;
  for (const material of [groundMat, bridgeMat, waterMat]) material.userData.worldShared = true;
  const terrainMaterial = groundMat;
  const coverArray=coverArrayTexture(surfaces.getPixels,Math.min(4,renderer.capabilities.getMaxAnisotropy()));
  const environmentKit=createEnvironmentKit({woodShadowFrustum:sun.shadow.getFrustum(),materialFor:role=>{
    const texture={bark:'bark',leaf:'leaf',stone:'stone',metal:'iron',wood:'wood'}[role],color={wood:0x946d45,metal:0x31464e,light:0xffeed0,sign:0xe1e6dc}[role]??0xffffff;
    const material=colorMaterial(color,{...(texture?{map:surfaces.texture(texture)}:{}),...(role==='light'?{emissive:0xffdf9d,emissiveIntensity:.15}:{})});
    if(role==='light')material.userData.bloomRole='lamp';
    return material;
  }});
  const streetLighting=createEnvironmentLighting(worldRoot,{setFacadeGlow:streetLife.setGlow,sampleSurface(x,z,referenceY){
    const entry=findEntry(x,z);
    if(!entry)return null;
    const y=walkingSurface(entry,x,z,referenceY);
    return Number.isFinite(y)&&!waterAt(entry,x,z,y)?y:null;
  }});
  const streetscapeKit=createStreetscapeKit({surfaces,createMaterial:materials.create,streamingRenderDetails});
  const trafficEnabled = visualDetails.traffic !== false;
  const ecologyEnabled = visualDetails.streetEcology !== false;
  const traffic = createTrafficSystem({worldRoot, quality:qualityMode, enabled:trafficEnabled});
  const riverBoats=createRiverBoatSystem({worldRoot,routePlan:RIVER_BOAT_ROUTE_PLAN,quality:qualityMode,enabled:visualDetails.riverBoats!==false});
  const riverBoatHulls=worldRoot.getObjectByName('Xiangjiang estimated river boats')?.getObjectByName('hulls');
  const surfaceMaterials=new Map();
  const roadOffsetMaterials=new Map();
  function offsetRoadMaterial(base,factor,units){
    const key=`${base.uuid}:${factor}:${units}`;
    let mat=roadOffsetMaterials.get(key);
    if(!mat){
      mat=base.clone();
      mat.polygonOffset=true;
      mat.polygonOffsetFactor=factor;
      mat.polygonOffsetUnits=units;
      mat.userData.worldShared=true;
      roadOffsetMaterials.set(key,mat);
    }
    return mat;
  }
  const materialGrain = createMaterialGrain({ quality: qualityMode });
  function grainKindForProfile(profile) {
    if (!profile) return null;
    const sourceTagged = profile.basis === 'osm-surface-tag' || Boolean(profile.source) || Boolean(profile.rawSourceValue);
    if (!sourceTagged) return null;
    return grainKindForSurface({
      roadSurface: profile.rawSourceValue ?? profile.sourceValue,
      landSurface: profile.sourceValue == null && profile.basis === 'osm-surface-tag' ? profile.texture : undefined,
      sourceTagged,
    });
  }
  const prepareOutdoorRoad=(material,texture)=>cityWeather.roadWetness.apply(material,{
    texture,reflections:true,...lighting.facadeSkyUniforms,
  });
  function surfaceMaterial(profile) {
    const color=profile.color??0xffffff, grainKind=grainKindForProfile(profile), key=profile.texture+':'+color+(grainKind?':'+grainKind:'');
    if (!surfaceMaterials.has(key)) {
      const material=colorMaterial(color,{map:surfaces.texture(profile.texture)});
      if (profile.texture==='asphalt'||profile.texture==='paving') prepareOutdoorRoad(material,profile.texture);
      else if (['grass','earth','gravel'].includes(profile.texture)) cityWeather.roadWetness.apply(material,wetGround);
      if (grainKind) materialGrain.apply(material, grainKind);
      material.userData.worldShared=true;
      surfaceMaterials.set(key,material);
    }
    return surfaceMaterials.get(key);
  }
  function disposePreMergeWalkSurfaces(entry){
    const cache=entry?._preMergeWalkSurfaces;
    if(!cache)return;
    for(const mesh of cache.children)mesh.geometry?.dispose?.();
    cache.clear();
    entry._preMergeWalkSurfaces=null;
  }
  function capturePreMergeWalkSurfaces(entry){
    disposePreMergeWalkSurfaces(entry);
    entry.group.updateMatrixWorld(true);
    const cache=new THREE.Group();
    entry.group.traverse(mesh=>{
      if(!mesh.isMesh||(!mesh.userData.walkSurface&&!mesh.userData.walkSolid)||!mesh.geometry)return;
      const clone=new THREE.Mesh(mesh.geometry.clone());
      clone.matrixAutoUpdate=false;
      clone.matrix.copy(mesh.matrixWorld);
      clone.matrixWorld.copy(mesh.matrixWorld);
      if(mesh.userData.walkSurface)clone.userData.walkSurface=mesh.userData.walkSurface;
      if(mesh.userData.walkSolid)clone.userData.walkSolid=mesh.userData.walkSolid;
      cache.add(clone);
    });
    entry._preMergeWalkSurfaces=cache;
  }
  function handleWuyiInteriorHydrated(entry,info){
    if(disposed||!entry||entries.get(entry.key)!==entry)return;
    const roots=info?.roots??[];
    const ownedGeometries=info?.rebuildWalk&&entry._preMergeWalkSurfaces?new Set():null;
    for(const root of roots){
      root?.traverse?.(node=>{
        if(ownedGeometries&&node.geometry)ownedGeometries.add(node.geometry);
        const surface=node.userData?.walkSurface;
        if(!surface)return;
        if(surface.spaceId==='wuyi-public-ground')surface.rideBand=sharedRide;
        placeBindings.registerSpace(surface,entry.key);
      });
    }
    registerSourceComponents(entry,placeBindings);
    if(info?.rebuildWalk&&entry.walkSurfaceIndex&&entry.group){
      entry.group.updateMatrixWorld(true);
      const oldObstacles=new Set(entry.walkSurfaceIndex.obstacles??[]);
      entry.walkSurfaceIndex.dispose?.();
      if(Array.isArray(entry.furniture)&&oldObstacles.size){
        for(let i=entry.furniture.length-1;i>=0;i--)if(oldObstacles.has(entry.furniture[i]))entry.furniture.splice(i,1);
      }
      const scanRoot=new THREE.Group();
      const preserved=entry._preMergeWalkSurfaces;
      if(preserved){
        for(const mesh of [...preserved.children])scanRoot.add(mesh);
      }else{
        entry.group.traverse(mesh=>{
          if(!mesh.isMesh||(!mesh.userData.walkSurface&&!mesh.userData.walkSolid)||!mesh.geometry)return;
          const proxy=new THREE.Mesh(mesh.geometry);
          proxy.matrixAutoUpdate=false;
          proxy.matrix.copy(mesh.matrixWorld);
          proxy.matrixWorld.copy(mesh.matrixWorld);
          if(mesh.userData.walkSurface)proxy.userData.walkSurface=mesh.userData.walkSurface;
          if(mesh.userData.walkSolid)proxy.userData.walkSolid=mesh.userData.walkSolid;
          scanRoot.add(proxy);
        });
      }
      if(preserved){
        for(const root of roots){
          root?.traverse?.(mesh=>{
            if(!mesh.isMesh||(!mesh.userData.walkSurface&&!mesh.userData.walkSolid)||!mesh.geometry)return;
            const proxy=new THREE.Mesh(mesh.geometry);
            proxy.matrixAutoUpdate=false;
            proxy.matrix.copy(mesh.matrixWorld);
            proxy.matrixWorld.copy(mesh.matrixWorld);
            if(mesh.userData.walkSurface)proxy.userData.walkSurface=mesh.userData.walkSurface;
            if(mesh.userData.walkSolid)proxy.userData.walkSolid=mesh.userData.walkSolid;
            scanRoot.add(proxy);
          });
        }
      }
      entry.walkSurfaceIndex=createWalkSurfaceIndex(scanRoot,{fastWalkExtraction:visualDetails.fastWalkExtraction,compactWalkContacts:visualDetails.compactWalkContacts});
      if(entry.walkBounds){
        entry.walkBounds.makeEmpty();
        const supportBounds=new THREE.Box3(),localSize=new THREE.Vector3();
        scanRoot.traverse(mesh=>{
          if(!mesh.userData.walkSurface&&!mesh.userData.walkSolid)return;
          const {geometry,matrixWorld}=mesh;
          if(!geometry.boundingBox)geometry.computeBoundingBox();
          const box=geometry.boundingBox;
          if(box.isEmpty())return;
          supportBounds.copy(box).applyMatrix4(matrixWorld);
          localSize.set(Math.max(Math.abs(box.min.x),Math.abs(box.max.x)),Math.max(Math.abs(box.min.y),Math.abs(box.max.y)),Math.max(Math.abs(box.min.z),Math.abs(box.max.z)));
          const m=matrixWorld.elements,gain=Math.max(Math.abs(m[0])+Math.abs(m[4])+Math.abs(m[8]),Math.abs(m[2])+Math.abs(m[6])+Math.abs(m[10]));
          entry.walkBounds.union(supportBounds.expandByScalar(.001+Math.max(1,localSize.x,localSize.y,localSize.z)*gain*2**-23));
        });
      }
      if(preserved){
        for(const mesh of scanRoot.children)if(mesh.geometry&&!ownedGeometries.has(mesh.geometry))mesh.geometry.dispose();
        preserved.clear();
        entry._preMergeWalkSurfaces=null;
      }
      if(Array.isArray(entry.furniture)){
        entry.furniture.push(...(entry.walkSurfaceIndex.obstacles??[]));
        entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
      }
      spatialRevision++;
      walkingGraphCache=null;
    }
  }
  let realWuyiKit=null;
  let wuyiKitPromise=null;
  let pendingWuyiTimeMode=null;
  let pendingWuyiLightingSample=null;
  const fallbackSurfaceOpenings=createSurfaceOpenings([]);
  const fallbackWuyiBuildings=new Map();
  const fallbackWuyiFeatures=Object.fromEntries(WUYI_FEATURE_IDS.map(id=>[id,{id}]));
  const wuyiKit={
    get WUYI(){return realWuyiKit?realWuyiKit.WUYI:{features:fallbackWuyiFeatures};},
    get surfaceOpenings(){return realWuyiKit?realWuyiKit.surfaceOpenings:fallbackSurfaceOpenings;},
    get buildings(){return realWuyiKit?realWuyiKit.buildings:fallbackWuyiBuildings;},
    detailBuilding(...args){return realWuyiKit?realWuyiKit.detailBuilding(...args):null;},
    decorate(...args){return realWuyiKit?realWuyiKit.decorate(...args):null;},
    *decorateSteps(...args){if(!realWuyiKit)return null;if(realWuyiKit.decorateSteps)return yield* realWuyiKit.decorateSteps(...args);return realWuyiKit.decorate(...args);},
    isInteriorLoaded(){return realWuyiKit?realWuyiKit.isInteriorLoaded():false;},
    requestInteriorHydrate(...args){return realWuyiKit?.requestInteriorHydrate?.(...args)??null;},
    hydrateInterior(...args){return realWuyiKit?.hydrateInterior?.(...args)??null;},
    updateIndoorResidency(...args){return realWuyiKit?.updateIndoorResidency?.(...args);},
    subjectObjects(){return realWuyiKit?realWuyiKit.subjectObjects():[];},
    environmentEvidence(){return realWuyiKit?realWuyiKit.environmentEvidence():{};},
    setScreenBloom(enabled){realWuyiKit?.setScreenBloom?.(enabled);},
    setTime(mode){pendingWuyiTimeMode=mode;realWuyiKit?.setTime?.(mode);},
    setLightingSample(sample){pendingWuyiLightingSample=sample;realWuyiKit?.setLightingSample?.(sample);},
    releaseEntry(entry){realWuyiKit?.releaseEntry?.(entry);},
    dispose(){realWuyiKit?.dispose?.();},
  };
  function ensureWuyiKitLoaded(){
    if(realWuyiKit)return Promise.resolve(realWuyiKit);
    if(!wuyiKitPromise){
      const loadWuyiModule=typeof wuyiModuleLoader==='function'?wuyiModuleLoader:()=>import('./wuyi.mjs');
      wuyiKitPromise=Promise.resolve().then(loadWuyiModule).then(({createWuyiKit})=>{
        if(disposed)return null;
        realWuyiKit=createWuyiKit({
          anisotropy:Math.min(8,renderer.capabilities.getMaxAnisotropy()),surfaces,createMaterial:materials.create,environmentSource,streamingRenderDetails,
          outdoorPavement:surfaceMaterial({texture:'paving'}),outdoorGrass:groundMat,prepareOutdoorRoad,onInteriorHydrated:handleWuyiInteriorHydrated,
        });
        if(pendingWuyiTimeMode)realWuyiKit.setTime?.(pendingWuyiTimeMode);
        if(pendingWuyiLightingSample)realWuyiKit.setLightingSample?.(pendingWuyiLightingSample);
        return realWuyiKit;
      }).catch(error=>{
        wuyiKitPromise=null;
        throw error;
      });
    }
    return wuyiKitPromise;
  }
  const gradingModels=new Map();let gradingRevision=0;
  let buildingEntry;
  const sourceBase=datum=>{
    const y=gradedSourceDatum(datum,terrainGrading,gradeGround);
    for(const [key,model] of gradingModels){
      const grading=key===buildingEntry?.key?buildingEntry.siteGrading:model;
      if(grading?.active(datum.x,datum.z))return grading.datum(datum.x,datum.z,y);
    }
    const local=buildingEntry?.siteGrading;
    return local?.active(datum.x,datum.z)?local.datum(datum.x,datum.z,y):y;
  };
  const exteriorResolverOptions={resolveDimensions:b=>resolveWuyiHeight(b,heightEvidence),resolveBase:b=>sourceBase(b.baseDatum),
    baseRevision:()=>buildingEntry?.siteGrading?.fields.length?`${gradingRevision}:${buildingEntry.key}`:gradingRevision,
    excludedSourceKeys:new Set([...Object.keys(wuyiKit.WUYI.features).map(id=>'way/'+id),...heritageKit.evidence().sourceBindings])};
  const exteriorResolver=typeof buildingExteriorResolver==='function'
    ?buildingExteriorResolver(exteriorResolverOptions)
    :(buildingExteriorResolver&&typeof buildingExteriorResolver.forBuilding==='function'
      ?buildingExteriorResolver
      :(buildingExteriorResolver&&typeof buildingExteriorResolver==='object'&&buildingExteriorResolver.index
        ?createChunkedBuildingExteriorResolver(buildingExteriorResolver,exteriorResolverOptions)
        :createBuildingExteriorResolver(exteriorCatalog,exteriorResolverOptions)));
  const entries = new Map(), failed = createChunkFailures(message=>emitNotice(message)), neighborhood = new Set(), restorePins=new Map();
  const squareForegroundKit = createSquareForegroundKit({ quality: qualityMode });
  const spawnTimingDiagnostics = {
    lastRestoreHome: null,
    lastHydrate: null,
    lastRestore: null,
  };
  const buildingDirectory = createBuildingDirectory(buildingDirectoryOptions ?? undefined);
  const atmosphereController = createAtmosphereController({
    waterProximityRadiusM: 450,
    defaultQuality: qualityMode,
    ...(atmosphereControllerOptions && typeof atmosphereControllerOptions === 'object' ? atmosphereControllerOptions : null),
  });
  function extractChunkWaterBounds(entry) {
    if (!entry?.water?.length) return null;
    const boxes = [];
    for (const wb of entry.water) {
      const pts = wb?.polygon;
      if (!Array.isArray(pts) || !pts.length) {
        boxes.push({ minX: entry.originX, maxX: entry.originX + size, minZ: entry.originZ, maxZ: entry.originZ + size });
        continue;
      }
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const pt of pts) {
        const px = Array.isArray(pt) ? pt[0] : pt.x, pz = Array.isArray(pt) ? pt[1] : pt.z;
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
      }
      if (Number.isFinite(minX)) boxes.push({ minX, maxX, minZ, maxZ });
    }
    return boxes.length ? boxes : null;
  }
  const fxGroundAt=(x,z)=>{const entry=entries.get(chunkKey(x,z,size))??null;const y=entry?sampleTerrain(entry,x,z):NaN;return Number.isFinite(y)?y:NaN;};
  const startupWindow=canvas.ownerDocument?.defaultView;
  const frameContext = createFrameContext({vectorCapacity:0,boxCapacity:0,matrixCapacity:0});
  const fogCameraWorld = new THREE.Vector3();
  const nearbyOwners = new Set();
  let visibilityRevision, visibilityNeighborhood, visibilityLimit, visibilityCull;
  const bikeAhead=new Map();
  let forwardX=0,forwardZ=0;
  const sceneryShadow=cacheSceneryShadow(renderer,sun,function*(){
    yield* renderPages.getCommittedPages();
    for(const casters of independentShells.values())yield* casters;
  },{fallbackNativePCF:visualDetails.fallbackNativePCF===true||!renderPagesEnabled,
    farLights:cascades.farLights,staticPages:()=>renderPages.getCommittedPages()});
  function onBloomContextLost(){
    selectiveBloom.contextLost();
    gtao.release();
    g4SimplifiedGI.release();
    g4VolumetricAtmosphere.release();
    g4CloudShadows.release();
    g4TaaTiltShift.resize(0,0);
    releaseShadowTargets();
    riverReflection.release();
    screenReflections.release();
    atmosphereController.onContextLost();
  }
  function onContextRestored(){
    selectiveBloom.contextRestored();
    gtao.release();
    g4TaaTiltShift.resetHistory();
    hdrReflectionsUnavailable=false;
    bufferUploads.reset();
    compiledMaterials=new WeakMap();
    pendingWelcomeShaderCompiles.clear();
    welcomeShadersReady=!renderer.compile;
    welcomePrewarmStage=renderer.compile?'materials':'ready';
    welcomePrewarmPrepDone=false;
    welcomeEnvWarmed=typeof lighting.warmEnvironmentStep!=='function';
    welcomeShaderWarmupStartedMs=null;
    welcomeShaderWarmupTimeoutReason=null;
    welcomePrewarmFallbackReason=null;
    releaseShadowTargets(true);
    shadowDirty=true;
    atmosphereController.onContextRestored();
  }
  canvas.addEventListener?.('webglcontextlost',onBloomContextLost);
  canvas.addEventListener?.('webglcontextrestored',onContextRestored);
  const welcomeDirectorConfig = {
    requiredChunk: WELCOME_DIRECTOR_DEFAULTS.requiredChunk,
    mobileSkylineChunk: WELCOME_DIRECTOR_DEFAULTS.mobileSkylineChunk,
    extraChunks: [...WELCOME_DIRECTOR_DEFAULTS.extraChunks],
    welcomeBurstBudgetMs: WELCOME_DIRECTOR_DEFAULTS.welcomeBurstBudgetMs,
    mobileWelcomeBurstBudgetMs: WELCOME_DIRECTOR_DEFAULTS.mobileWelcomeBurstBudgetMs,
    ...(visualDetails.welcomeDirector && typeof visualDetails.welcomeDirector === 'object' ? visualDetails.welcomeDirector : null),
    ...(welcomeDirectorOptions && typeof welcomeDirectorOptions === 'object' ? welcomeDirectorOptions : null),
  };
  const welcomeDirector = createWelcomeDirector({
    initialMode: initialWelcomePreview ? 'welcome' : 'playing',
    isMobile: mobile,
    requiredChunk: welcomeDirectorConfig.requiredChunk,
    mobileSkylineChunk: welcomeDirectorConfig.mobileSkylineChunk,
    extraChunks: welcomeDirectorConfig.extraChunks,
    postRevealChunks: welcomeDirectorConfig.postRevealChunks,
    welcomeBurstBudgetMs: welcomeDirectorConfig.welcomeBurstBudgetMs,
    mobileWelcomeBurstBudgetMs: welcomeDirectorConfig.mobileWelcomeBurstBudgetMs,
    playingBurstBudgetMs: welcomeDirectorConfig.playingBurstBudgetMs,
    availableChunks: chunkSources,
  });
  const MOBILE_WELCOME_SKYLINE_MAX_RETRIES = 3;
  const MOBILE_WELCOME_SKYLINE_BASE_BACKOFF_MS = 1000;
  const mobileWelcomeSkylineState = {
    status: 'idle',
    attempts: 0,
    nextRetryAt: 0,
    generation: 0,
  };
  function resetMobileWelcomeSkylineState({ resetAttempts = true } = {}) {
    mobileWelcomeSkylineState.status = entries.has(welcomeDirectorConfig.mobileSkylineChunk) ? 'loaded' : 'idle';
    if (resetAttempts) {
      mobileWelcomeSkylineState.attempts = 0;
      mobileWelcomeSkylineState.nextRetryAt = 0;
    }
    mobileWelcomeSkylineState.generation += 1;
  }
  function syncWelcomeDirectorReadiness() {
    const snap = welcomeDirector.getReadinessSnapshot();
    if (snap.mode !== 'welcome') return snap;
    const states = new Map();
    const keys = new Set([
      welcomeDirectorConfig.requiredChunk,
      ...snap.targetChunks,
      ...snap.postRevealChunks,
    ]);
    for (const key of keys) {
      if (entries.has(key)) states.set(key, 'ready');
      else if (failed.has(key)) states.set(key, 'failed');
      else if (inflight.has(key)) states.set(key, 'inflight');
      else states.set(key, 'pending');
    }
    return welcomeDirector.reportChunkStates(states, snap.generation);
  }
  function getWelcomeChunkPlan() {
    if (!welcomePreview || !canUseWelcomeDirector()) {
      return welcomeDirector.getChunkPlan({ isMobile: mobile, requiredReady: false, lowMemory: false });
    }
    const reqChunk = welcomeDirectorConfig.requiredChunk;
    const requiredReady = entries.has(reqChunk) && !failed.has(reqChunk);
    const lowMemory = Boolean(memoryGovernor?.getSnapshot().stopPrefetch);
    const plan = welcomeDirector.getChunkPlan({
      isMobile: mobile,
      requiredReady,
      lowMemory,
      loadedKeys: entries,
    });
    return !welcomeCoverRevealed ? { ...plan, burstBudgetMs: mobile ? 12 : 20 } : plan;
  }
  const pinned=key=>{
    if(restorePins.has(key)||venueSupportRefs.has(key)||destinationReadiness.isPinned(key))return true;
    if(welcomePreview&&canUseWelcomeDirector()){
      const prio=getWelcomeChunkPlan().priorityByKey[key];
      return prio==='underfoot'||prio==='explicit';
    }
    return false;
  };
  const venueSupportRefs=new Map();
  const isMobileWelcomeSkylineRetained=key=>{
    if(!mobile||!welcomePreview||!canUseWelcomeDirector())return false;
    if(memoryGovernor?.getSnapshot().stopPrefetch)return false;
    return key===welcomeDirectorConfig.mobileSkylineChunk&&getWelcomeChunkPlan().keepKeys.includes(key);
  };
  let scenicCompoundsLoadFailed = false;
  let scenicCompoundsGen = 0;
  let scenicCompoundsInflight = null;
  function ensureWorldScenicCompounds({ retry = false } = {}) {
    if (isScenicCompoundsLoaded()) {
      scenicCompoundsLoadFailed = false;
      return Promise.resolve(true);
    }
    if (scenicCompoundsInflight) {
      return scenicCompoundsInflight;
    }
    if (scenicCompoundsLoadFailed && !retry) {
      return Promise.resolve(false);
    }
    if (retry) scenicCompoundsLoadFailed = false;
    const reqGen = ++scenicCompoundsGen;
    const request = Promise.resolve()
      .then(() => ensureScenicCompoundsLoaded({ force: true }))
      .then(() => {
        if (!disposed && reqGen === scenicCompoundsGen) {
          scenicCompoundsLoadFailed = false;
        }
        return true;
      }, () => {
        if (!disposed && reqGen === scenicCompoundsGen) {
          scenicCompoundsLoadFailed = true;
        }
        return false;
      })
      .finally(() => {
        if (reqGen === scenicCompoundsGen) scenicCompoundsInflight = null;
      });
    scenicCompoundsInflight = request;
    return request;
  }
  const queueOptions={
    sources:chunkSources,build:commitChunk,keep:key=>{
      if(welcomePreview&&canUseWelcomeDirector()){
        if(key===keyAt(player.x,player.z))return true;
        return getWelcomeChunkPlan().keepKeys.includes(key);
      }
      if(bikeAhead.has(key)||pinned(key)||key===keyAt(player.x,player.z))return true;
      if(memoryGovernor?.getSnapshot().stopPrefetch)return false;
      return neighborhood.has(key)||[...entries.values()].some(e=>e.heritageSites?.some(site=>site.owner===key));
    },
    prepare:key=>{
      const [ix,iz]=key.split('_').map(Number);
      const originX=ix*size,originZ=iz*size;
      const modelDep=sourceModelKit.ensureChunk?.(originX,originZ,size);
      const scenicDep=!welcomePreview&&!isScenicCompoundsLoaded()&&!scenicCompoundsLoadFailed&&hasScenicCompoundOverlap({key,originX,originZ,terrain:{size}})
        ?ensureWorldScenicCompounds()
        :null;
      const wuyiDep=WUYI_DISTRICT_CHUNKS.has(key)&&!realWuyiKit&&(!welcomePreview||inWuyi(player.x,player.z))
        ?ensureWuyiKitLoaded().catch(()=>null)
        :null;
      const exteriorDep=typeof exteriorResolver.ensureChunk==='function'
        &&(!exteriorResolver.hasChunk||exteriorResolver.hasChunk(key))
        &&(!exteriorResolver.isChunkLoaded||!exteriorResolver.isChunkLoaded(key))
        ?exteriorResolver.ensureChunk(key)
        :null;
      const heightEvidenceDep=typeof heightEvidenceResolver?.ensureChunk==='function'
        &&(!heightEvidenceResolver.hasChunk||heightEvidenceResolver.hasChunk(key))
        &&(!heightEvidenceResolver.isChunkLoaded||!heightEvidenceResolver.isChunkLoaded(key))
        ?heightEvidenceResolver.ensureChunk(key)
        :null;
      const deps=[modelDep,scenicDep,wuyiDep,exteriorDep,heightEvidenceDep].filter(Boolean);
      if(deps.length>1)return Promise.all(deps);
      return deps[0]||undefined;
    },
    priority:key=>{
      if(welcomePreview&&canUseWelcomeDirector()){
        const plan=getWelcomeChunkPlan();
        const idx=plan.keepKeys.indexOf(key);
        if(idx===0&&plan.priorityByKey[key]==='underfoot')return -6;
        if(idx>=0)return -5+idx*0.1;
      }
      if(key===keyAt(player.x,player.z))return -5;
      if(bikeAhead.has(key))return -4+bikeAhead.get(key);
      const [ix,iz]=key.split('_').map(Number);
      const dx=player.x-clamp(player.x,ix*size,(ix+1)*size),dz=player.z-clamp(player.z,iz*size,(iz+1)*size);
      return dx*dx+dz*dz;
    },
    onChange:()=>{if(!disposed)notifyState(true);},
    onError:(key,error,phase)=>{
      failed.record(key,error,phase);
      rideLookahead=null;
    },
    async fetchChunk(source,signal,priority){
      if(spawnPrefetch){
        const pending=spawnPrefetch;
        spawnPrefetch=null;
        return pending.then(prefetched=>prefetched?.source===source?prefetched.data:fetchChunkBytes(source,signal,priority));
      }
      return fetchChunkBytes(source,signal,priority);
    },
  };
  const isStaleScenicChunk = entry => !welcomePreview
    && !scenicCompoundsLoadFailed
    && entry?.scenicCompoundsHydrated === false
    && hasScenicCompoundOverlap(entry);
  const inflight=frameScheduler?createBudgetedChunkStreaming({
    ...queueOptions,scheduler:frameScheduler,resourceRegistry,
    useWorker:useWorker&&typeof globalThis.Worker==='function',
    createWorker:()=>new Worker(new URL('./chunk-worker.mjs',import.meta.url),{type:'module'}),
    priority:key=>{
      if(welcomePreview&&canUseWelcomeDirector()){
        const planPriority=getWelcomeChunkPlan().priorityByKey[key];
        if(planPriority)return planPriority;
      }
      return neighborPriority(key,{cx:Math.floor(player.x/size),cz:Math.floor(player.z/size),
        fx:forwardX,fz:forwardZ,pinned:pinned(key),ahead:bikeAhead.has(key),nearby:neighborhood.has(key)});
    },
    maxBackgroundChunks:mobile?1:undefined,
    maxUploadBytesPerFrame:visualDetails.maxUploadBytesPerFrame??(mobile?256*1024:undefined),
    maxMaterialVariantsPerFrame:visualDetails.maxMaterialVariantsPerFrame,
    isCoverHidden:()=>Boolean(welcomePreview&&!welcomeCoverRevealed),
    isWelcomeLite:key=>Boolean(welcomePreview&&key!==keyAt(player.x,player.z)),
    stageSteps:[startChunkBuild,advanceChunkBuild,prepareChunkPublication],
    onPublish(key,staged){
      const {entry,trackResource}=staged;
      if(!canCommitChunk(key)||(entry.welcomeLite&&!welcomePreview)||isStaleScenicChunk(entry)){
        throw new DOMException('Chunk no longer fits working set','AbortError');
      }
      retireDepartingChunks(key);
      if(entries.size>=maxCache)evictChunks(key,true,1);
      publishChunk(key,entry,trackResource);
      if(frameScheduler&&entries.size<=maxCache){
        const evictId='publish-mount:evict';
        frameScheduler.cancelTask(evictId);
        frameScheduler.enqueueTask({
          id:evictId,
          stage:'chunks',
          priority:'visible',
          kind:'chunk-mount:evict',
          estimatedMs:0.5,
          step(){
            if(!disposed)evictChunks(key);
            return 'done';
          },
        });
      }else{
        evictChunks(key);
      }
      return entry;
    },
    onDetach:(_key,entry)=>detachChunk(entry),
    onReset:()=>renderPages.flushEmptyPages(),
    onRollback(_key,{entry,build,preparation}){
      if(!entry)return;
      build?.return();
      preparation?.return();
      if(entries.get(entry.key)===entry)detachChunk(entry);
      else discardChunkBuild(entry);
    },
  }):createChunkBuildQueue(queueOptions);
  let pendingPlacePlans=0;
  const streaming=createChunkStreamingScheduler({
    pump:()=>{
      if(frameScheduler){
        if(welcomePreview&&canUseWelcomeDirector()){
          const plan=getWelcomeChunkPlan();
          if(Number.isFinite(plan.burstBudgetMs)){
            return frameScheduler.drainBudget('chunks',{budgetMs:plan.burstBudgetMs});
          }
        }else{
          const curKey=keyAt(player.x,player.z);
          const underfootLoaded=entries.has(curKey);
          const speedSq=moveVelocity.x*moveVelocity.x+moveVelocity.z*moveVelocity.z;
          // A restore can start mid-stride, before simulation is suspended.
          // Its landing is foreground work even while the old velocity is held.
          if(restorePins.size&&inflight.hasCriticalPending())return inflight.pump();
          // During mid-chunk walking/sprinting far from any unloaded chunk boundary, defer
          // background neighbor chunk builds/publishes so movement frames stay stutter-free.
          if(!welcomePreview&&underfootLoaded&&!riding()&&speedSq>=1.0){
            const aheadKey=keyAt(player.x+moveVelocity.x*18,player.z+moveVelocity.z*18);
            if(aheadKey===curKey||entries.has(aheadKey)){
              return 0;
            }
          }
          // The walking graph belongs to a single spatial revision. Publishing
          // unrelated neighbors during a stationary search restarts the whole
          // search. Keep underfoot and requested destinations progressing.
          if(pendingPlacePlans&&underfootLoaded&&speedSq<.04&&!autoWalk&&!riding()){
            if(!inflight.hasCriticalPending())return 0;
            return frameScheduler.drainBudget('chunks',{budgetMs:3.5,forceUrgent:true});
          }
          if([...neighborhood].some(key=>inflight.has(key))){
            const movingNow=speedSq>=0.04||autoWalk;
            if(!movingNow||!underfootLoaded){
              return frameScheduler.drainBudget('chunks',{budgetMs:3.5,forceUrgent:!movingNow});
            }
          }
        }
      }
      return inflight.pump();
    },
    frameScheduler,
    hasNeighborhoodInflight:()=>[...neighborhood].some(key=>inflight.has(key)),
    currentChunkKey:()=>keyAt(player.x,player.z),
  });
  const destinationReadiness=createDestinationReadiness({limit:maxCache,load:async key=>{
    let entry=await loadChunkKey(key,true);
    if(!entry&&!disposed&&!welcomePreview&&!failed.has(key)){
      entry=await loadChunkKey(key,true);
    }
    return entry;
  },evict:evictChunks,
    initialKeys:(poi,{includeDeparture=true}={})=>{
      const destination=scenicDestination(poi,player,placeBindings)??placeBindings.destination(poi,{from:player}),binding=heritageBindingForPoi(poi);
      const points=[...sourceModelKit.destinationPoints(poiObjectId(poi))];
      if(!poi.itineraryStopKey&&!poi.destinationAnchorId)
        for(const stop of scenicAreaFor(poi)?.stops??[])points.push(stop.world);
      const departureKeys=includeDeparture
        ?[keyAt(player.x,player.z),...[...entries.values()].filter(e=>e.walkSurfaceIndex?.footprintPatches(player.x,player.z,ACTOR_BODY.radius+ACTOR_BODY.gap/2,player.groundY,.2).length).map(e=>e.key),...compoundSupportOwners(findEntry(player.x,player.z),player.x,player.z)]
        :[];
      return [...departureKeys,binding?.owner,...points.map(p=>keyAt(p.x,p.z)),...(destination?[keyAt(destination.world.x,destination.world.z)]:[])].filter(k=>chunkSources[k]);
    },
    dependentKeys:(poi,held)=>[...new Set([...held].flatMap(key=>{const entry=entries.get(key);return[...(entry?.heritageSites??[]).map(s=>s.owner),...(entry?.walkConnections??[]).filter(r=>r.objectId===poiObjectId(poi)).flatMap(r=>r.points.map(p=>keyAt(p.x,p.z)))];}))].filter(k=>chunkSources[k]),
  });
  const npcs = [], citizens = new Map();
  const npcId=n=>n.citizen.id;
  const actorSpatialGrid=createSpatialGrid({cellSize:16,enabled:actorSpatialGridEnabled});
  const actorBounds={minX:0,minZ:0,maxX:0,maxZ:0};
  function indexNpc(npc){
    const {x,z}=npc.root.position;
    actorBounds.minX=actorBounds.maxX=x;
    actorBounds.minZ=actorBounds.maxZ=z;
    // Anchored story actors are static. Each anchor can also retire independently
    // when the crowd radius shrinks before its source chunk is evicted.
    if(npc.namedNpc)actorSpatialGrid.registerStatic(npcId(npc),actorBounds,{owner:npc,data:npc});
    else actorSpatialGrid.upsertDynamic(npcId(npc),actorBounds,npc.spatialData??(npc.spatialData={data:npc}));
  }
  function unindexNpc(npc){
    const position=npc.root.position;
    delete position.set;
    delete position.copy;
    if(npc.namedNpc)actorSpatialGrid.removeOwner(npc);
    else actorSpatialGrid.removeDynamic(npcId(npc));
  }
  function registerNpc(npc){
    const position=npc.root.position;
    // Simulation and scene consumers both move the actor through its Three.js position.
    // Keep the grid current before either caller can issue another world query.
    const {set,copy}=position;
    position.set=function(x,y,z){
      const previousX=this.x,previousZ=this.z;
      set.call(this,x,y,z);
      if(this.x!==previousX||this.z!==previousZ)indexNpc(npc);
      return this;
    };
    position.copy=function(source){
      const previousX=this.x,previousZ=this.z;
      copy.call(this,source);
      if(this.x!==previousX||this.z!==previousZ)indexNpc(npc);
      return this;
    };
    npcs.push(npc);
    indexNpc(npc);
  }
  let activeConversation=null,photoAim=null,lastCaptureEvidence=null;
  let captureSequence=0,lastEncodedCapture=0;
  const captureEvidenceByBlob = new WeakMap();
  let playerLook=normalizeCharacterIdentityV2(playerAppearance);
  let lightEmittersCache = [], wetEmittersCache = [], lightEmittersDirty = true;
  function getLightEmitters() {
    if (lightEmittersDirty) {
      lightEmittersCache = [];
      wetEmittersCache = [];
      for (const entry of entries.values()) {
        if(entry.wetSignEmitters)wetEmittersCache.push(...entry.wetSignEmitters);
        if(!entry.environmentLightEmitters?.length)continue;
        const lampBases=new Map();
        for(const item of entry.furniture??[]){
          if(item.kind==='lamp'){
            lampBases.set(item.environmentId,Math.min(lampBases.get(item.environmentId)??Infinity,item.minY));
          }
        }
        for(const lamp of entry.environmentLightEmitters){
          const surfaceY=lampBases.get(lamp.environmentId)??sampleTerrain(entry,lamp.x,lamp.z);
          const emitter={...lamp,surfaceY};
          lightEmittersCache.push(emitter);
          wetEmittersCache.push({...emitter,gain:Math.min(1,lamp.intensity/180)});
        }
      }
      lightEmittersDirty = false;
    }
    return lightEmittersCache;
  }
  const _object3DUpdateMatrixWorld = THREE.Object3D.prototype.updateMatrixWorld;
  const _object3DAdd = THREE.Object3D.prototype.add;
  function freezeNpcRootMatrix(root) {
    if (!root) return;
    root.updateMatrixWorld = function (force) {
      if (force) _object3DUpdateMatrixWorld.call(this, true);
    };
  }
  function freezeStaticGroup(group) {
    if (!group) return;
    group.traverse(o => { o.matrixAutoUpdate = false; });
    _object3DUpdateMatrixWorld.call(group, true);
    group.__staticMatrixDirty = false;
    if (!group.__staticMatrixFrozen) {
      group.__staticMatrixFrozen = true;
      group.add = function (...args) {
        this.__staticMatrixDirty = true;
        return _object3DAdd.apply(this, args);
      };
      group.updateMatrixWorld = function (force) {
        if (!force && !this.matrixWorldNeedsUpdate && !this.__staticMatrixDirty) return;
        this.__staticMatrixDirty = false;
        _object3DUpdateMatrixWorld.call(this, true);
      };
    }
  }
  const peopleBatch=createPeopleBatch({surfaces,maxPeople:40,idOf:npcId});worldRoot.add(peopleBatch.root);
  const npcCameraDirection=new THREE.Vector3();
  let peopleDirty=true;
  let captureHidesNpcs=false;
  function syncNpcBatch(lightFrustum){
    if(!peopleDirty){
      if(lightFrustum && peopleBatch.takeShadowChanges(lightFrustum))npcShadowDirty=true;
      return;
    }
    peopleDirty=false;
    peopleBatch.setGlowIntensity(clockSample?.glow.npc ?? facadeGlowCurrent);
    worldRoot.updateWorldMatrix(false,false);
    for(const npc of npcs){
      if(npc._matrixDirty!==false){
        npc.root.updateMatrixWorld(true);
        npc._matrixDirty=false;
        npc._batchDirty=true;
      }
    }
    if(peopleBatch.update(npcs,lightFrustum) && lightFrustum)npcShadowDirty=true;
  }
  const emotePisBridge=createWorldEmotePisBridge();
  const playerMade = makeBlockPerson({surfaces,playerAppearance:playerLook,appearance:{bag:0}});
  emotePisBridge.attachPlayer(playerMade.root);
  let playerDecorations=applyCharacterV2Decorations(playerMade.root,playerLook);
  let playerAnchors=playerMade.getBodyAnchors();
  const playerEyes=[];
  playerMade.root.traverse(node=>{if(node.name==='eye-white')playerEyes.push(node);});
  const riderEye=new THREE.Vector3(), otherEye=new THREE.Vector3();
  function setPlayerAppearance(value) {
    if (disposed) return false;
    const look=normalizeCharacterIdentityV2(value);
    if(sameCharacterVisual(look,playerLook)){playerLook=look;return false;}
    if(sameCharacterVisual(look,playerLook,{ignoreDecal:true})&&Boolean(look.pixelDecal)===Boolean(playerLook.pixelDecal)){
      playerMade.root.userData.characterBody.decal.update(look.pixelDecal?decodeDecalPixels(look.pixelDecal.rgba):null);
    }else{
      playerDecorations.dispose({keepDecal:true});
      playerMade.setPlayerAppearance(look);
      emotePisBridge.attachPlayer(playerMade.root);
      playerDecorations=applyCharacterV2Decorations(playerMade.root,look);
      playerAnchors=playerMade.getBodyAnchors();
    }
    playerLook=look;
    shadowDirty=true;
    return true;
  }
  const JUMP_BUFFER_SECONDS = 0.12;
  const player = { x: NaN, y: NaN, groundY: NaN, z: NaN, yaw: 0, pitch: 0, distanceWalked: 0, safe: null,
    landingTime: 0, jumpVelocity: 0, jumpOffset: 0, jumpWasDown: false, jumpBufferTimer: 0 };
  const bike=createBikeModel(),scooter=createScooterModel(),sharedRide=classifyRideBand({outdoorPublicArea:true});
  // Photo-informed game bounds for the open Wuyi Road/Huangxing Road corner
  // apron described by the landscape designer. These are not surveyed limits.
  // https://www.hunantoday.cn/news/xhn/201902/14546786.html
  const wuyiApronRide=classifyRideBand({outdoorPublicArea:true,sharedPlaza:true});
  const inWuyiApron=(x,z,margin=0)=>x>=-2852+margin&&x<=-2846-margin&&z>=123+margin&&z<=128-margin;
  const isGroundPatch=(entry,metadata)=>metadata.id===entry.key+'-terrain'||metadata.id===entry.key+'-dry-ground';
  const mobility={...createDefaultVehicleMotion('bike'),version:1,mode:'walk',vehicleKind:'bike',
    distanceRidden:0,stopReason:null,phase:0,pitch:0};
  const mobilityState=()=>({version:1,mode:mobility.mode,vehicleKind:mobility.vehicleKind,heading:mobility.heading,speed:mobility.speed,
    distanceRidden:mobility.distanceRidden,stopReason:mobility.stopReason,frameId:riding()?mountedFrameId:null});
  const riding=()=>mobility.mode!=='walk';
  const activeVehicle=()=>universalVehicle??(mobility.vehicleKind==='scooter'?scooter:bike);
  let universalVehicle=null,parkedUniversal=null,sharedScooter=false,mountedFrameId=null;
  function releaseUniversalVehicle(){
    universalVehicle?.dispose();
    universalVehicle=null;
    parkedUniversal?.dispose();
    parkedUniversal=null;
  }
  let vehicleLoadout=normalizeVehicleLoadout(),scooterLoadout=vehicleLoadout;
  let deliveryCargoWeightKg=0;
  let scooterTime=0,rideFrame,rideFrameTime=0,rideSampleMs=0,positionRevision=0;
  let scooterVisual=null,scooterVisualDt=0,rideThrottle=0,rideBrake=false;
  function clearRideTiming(){
    scooterTime=rideFrameTime=rideSampleMs=0;rideFrame=undefined;
    rideThrottle=0;rideBrake=false;
  }
  function vehiclePositionReset(){
    clearRideTiming();positionRevision++;
    onPositionReset?.();
  }
  function getRideDisplay(){
    if(universalVehicle)return {kind:mobility.vehicleKind,stunt:'none',phase:0,lean:mobility.lean,pitch:mobility.pitch};
    return riding()?sanitizeRideDisplay({
      ...(mobility.vehicleKind==='scooter'?scooterLoadout:{}),kind:mobility.vehicleKind,
      stunt:mobility.stunt,phase:mobility.stuntPhase,lean:mobility.lean,pitch:mobility.pitch,
    }):null;
  }
  function getDeliveryEvidence(){
    // Consumers sample once per update and skip intervals with no simulated step.
    return {x:player.x,y:player.groundY,z:player.z,kind:mobility.vehicleKind,
      mobility:mobilityState(),blocked:blocked?{...blocked}:null,dtMs:rideSampleMs,positionRevision};
  }
  function syncScooterVisual(){
    if(!scooterVisual)return;
    scooter.update({...scooterVisual,dt:scooterVisualDt,speed:mobility.speed,wetness:Number(weather==='rain')});
    scooterVisual=null;scooterVisualDt=0;
  }
  // The controller commits movement once per batch. Actor input splits can share a render frame.
  const vehicleVisual={
    get root(){return activeVehicle().root;},
    update(pose){
      if(activeVehicle()===bike)bike.update(pose);
      else scooterVisual={...pose,distance:(scooterVisual?.distance??0)+(pose.distance??0)};
    },
    park(){syncScooterVisual();activeVehicle().park();},
    unpark(){scooterVisual=null;scooterVisualDt=0;bike.unpark();scooter.unpark();},
  };
  const ridePose=(dt=0)=>playerMade.pose({mode:universalVehicle?
    ({'folding-bike':'bike','retro-moped':'scooter','cargo-trike':'scooter','canopy-trike':'scooter'}[mobility.vehicleKind]??'idle'):
    mobility.vehicleKind,phase:mobility.phase,
    speed:mobility.speed,steer:mobility.steer,bikePitch:mobility.pitch,bikeLean:mobility.lean,dt});
  let bellAt=-Infinity, afterDismount=null, baseFov=camera.fov, bikeFov=0, bikeView=0, suppressJump=false;
  let orbitTarget=STREET_ORBIT_METRES, orbitDistance=STREET_ORBIT_METRES, lastOrbitZoom, cruiseYaw=null;
  let welcomePreview=Boolean(initialWelcomePreview);
  setScenicCompoundsDeferred(welcomePreview);
  const handlebars=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial(),6);
  handlebars.name='first-person-bike-handlebars';
  handlebars.visible=false;
  handlebars.position.set(0,-.30,-.82);
  const barPiece=new THREE.Object3D(),barColor=new THREE.Color();
  for(const [i,[x,y,z,w,h,d,color]] of [
    [0,0,0,.48,.033,.035,0xb7c4c9],
    [-.25,0,.025,.14,.047,.060,0x272c32],
    [.25,0,.025,.14,.047,.060,0x272c32],
    [0,-.065,-.025,.045,.14,.052,0xb7c4c9],
    [0,-.095,-.13,.27,.04,.19,0x1eaaa2],
    [0,-.054,-.22,.29,.12,.028,0x1eaaa2],
  ].entries()){
    barPiece.position.set(x,y,z);barPiece.scale.set(w,h,d);barPiece.updateMatrix();
    handlebars.setMatrixAt(i,barPiece.matrix);handlebars.setColorAt(i,barColor.setHex(color));
  }
  scene.add(camera);camera.add(handlebars);
  const streetHandView=new THREE.Group();
  streetHandView.position.set(.27,-.24,-.77);
  camera.add(streetHandView);
  bike.root.visible=scooter.root.visible=false;
  worldRoot.add(playerMade.root,bike.root,scooter.root);
  const contactShadows=createContactShadows(worldRoot, 40 + 1 + 96);
  let renderOriginX = 0, renderOriginZ = 0;
  let disposed = false, photoMode = false, photoOptions = {}, cameraMode = 'third', timeMode = 'day';
  let weather = 'clear', cameraShelter = 'outdoor', playerUnderBridge = false, lastShelterAt = -Infinity;
  let routeSuffix=[],travelVersion=0,stallTime=0,bestKnotDistance=Infinity,trackedKnot=-1,autoStallStage=0,autoRecoveryAttempts=0;
  let routeTargetId=null,autoBestRemainingMeters=Infinity,autoProgressResetMeters=Infinity,autoNoProgressSec=0,autoVehicleYieldSec=0;
  let manualProgress=null,manualRequest=null,manualRetryAt=0,routeVersion=0;
  let routeGoalGeneration=0,activeRouteMeta=null,autoWalkClockSec=0,replanInFlight=false,autoReplanCount=0,autoReplanAttempts=0;
  let replanZone=null,vehicleQueue=null;
  let autoDetourSide=1,autoDetourSideLockUntil=-Infinity;
  let lastRouteDiagnostics=null,venueEntryDiagnostics=null,passageCameraEvidence=null,passageArmDist=null,passageExitYaw=null;
  let thirdPersonCameraState=null,thirdPersonCameraEvidence=null,renderFrameCount=0;
  const autoWalkTrace=[];
  const recoveryStuckHistory=[];
  const routePlanMeta=new WeakMap();
  const blockedSegments=new Map();
  const VEHICLE_BLOCK_TTL_SEC=10.0;
  const interactionLatch=createInteractionTargetLatch();
  let pendingCameraPortalTransition=false;
  let routePoints = [], routeIndex = 0, autoWalk = false, blocked = null, lastStateEmit = 0, lastNeighborhood = '', lastNpcRefresh = 0;
  let routeLine = null, moveVelocity={x:0,z:0}, walkPhase=0,idlePhase=0,cameraFeetY=null;
  let streetSpot=null,streetEntryYaw=0,streetHeld=null,streetLine=null,streetLineTime=0,bitePuff=0;
  let streetSeat=null;
  let streetFxTime=0,benchBlend=0,benchCamera=null;
  let fishingLoadout=DEFAULT_FISHING_LOADOUT,fishingCast=null,fishingSequence=0,fishingPulse=0;
  const foodPlay=createFoodPlay({onChange(state,event){
    playerMade.syncFoodPlay?.(state,event);
    if(event.type==='serve'){
      holdStreetItem(state.held.heldVisual,'food');
      onStreetFind?.('food',state.held.id);
    }
    if((event.type==='hold'||event.type==='restore')&&state.held){
      holdStreetItem(state.held.heldVisual??'tofu-cup','food');
    }
    if(event.type==='bite'){
      bitePuff=.85;
      if(!state.held)holdStreetItem(null);
    }
    if((event.type==='interrupt'||event.type==='deliver'||event.type==='stow'||event.type==='restore')&&!state.held&&streetHeld?.kind==='food'){
      holdStreetItem(null);
    }
    if(event.bubble)showStreetLine(event.bubble);
  }});
  const streetSession=globalThis.crypto?.randomUUID?.()??`${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let streetOrdersReal=null,streetTricksReal=null,streetHornReal=null,streetToysReal=null,fishingVisualsReal=null,oldStreetStallsReal=null;
  let pendingStreetToyEffects=[],pendingStreetToyView=null,pendingStreetToyEquipment=null,pendingStreetToyPeers=new Map();
  let lastStallQuality=qualityMode,lastStallReducedMotion=false;
  const oldStreetStallsFallbackRoot=new THREE.Group();
  oldStreetStallsFallbackRoot.name='old-street-stalls-lazy-root';
  oldStreetStallsFallbackRoot.visible=false;
  const IDLE_STREET_ORDER_STATE=Object.freeze({phase:'idle',active:false,order:null,completedCount:0});
  const IDLE_STREET_TRICK_STATE=Object.freeze({phase:'idle',active:false,combo:0,bestScore:0});
  const IDLE_STREET_TOY_STATE=Object.freeze({equipment:{},held:null,status:null,statusRemainingMs:0,action:null,blocked:false,hornReady:true,particles:0});
  const streetOrders={
    getState:()=>streetOrdersReal?streetOrdersReal.getState():IDLE_STREET_ORDER_STATE,
    cancel:(...args)=>streetOrdersReal?.cancel?.(...args),
    accept:(...args)=>streetOrdersReal?.accept?.(...args),
    select:(...args)=>streetOrdersReal?.select?.(...args),
    setNoodleStyle:(...args)=>streetOrdersReal?.setNoodleStyle?.(...args),
    plate:(...args)=>streetOrdersReal?.plate?.(...args),
    deliver:(...args)=>streetOrdersReal?.deliver?.(...args),
    update:(...args)=>streetOrdersReal?.update?.(...args),
  };
  const streetTricks={
    getState:()=>streetTricksReal?streetTricksReal.getState():IDLE_STREET_TRICK_STATE,
    cancel:(...args)=>streetTricksReal?.cancel?.(...args),
    start:(...args)=>streetTricksReal?.start?.(...args),
    input:(...args)=>streetTricksReal?.input?.(...args),
    update:(...args)=>streetTricksReal?.update?.(...args),
  };
  const seats=createSeatOccupancy();
  const streetHorn={
    play:(...args)=>streetHornReal?.play?.(...args),
    dispose:()=>streetHornReal?.dispose?.(),
  };
  const toyHandView=new THREE.Group();
  toyHandView.position.copy(streetHandView.position);
  camera.add(toyHandView);
  const streetToys={
    getState:()=>streetToysReal?streetToysReal.getState():IDLE_STREET_TOY_STATE,
    releaseChunk:(...args)=>streetToysReal?.releaseChunk?.(...args),
    setView:(...args)=>{pendingStreetToyView=args;return streetToysReal?.setView?.(...args);},
    applyEffects:(effects)=>{if(streetToysReal)return streetToysReal.applyEffects?.(effects)??false;pendingStreetToyEffects.push(effects);return false;},
    setPeer:(id,...rest)=>{pendingStreetToyPeers.set(id,rest);return streetToysReal?.setPeer?.(id,...rest)??false;},
    removePeer:(id)=>{pendingStreetToyPeers.delete(id);return streetToysReal?.removePeer?.(id);},
    exit:(...args)=>streetToysReal?.exit?.(...args),
    act:(...args)=>streetToysReal?.act?.(...args),
    update:(...args)=>streetToysReal?.update?.(...args),
    restoreEquipment:(eq)=>{if(streetToysReal)return streetToysReal.restoreEquipment?.(eq)??false;pendingStreetToyEquipment=eq;return false;},
    applyPeerAction:(id,...rest)=>streetToysReal?.applyPeerAction?.(id,...rest),
    dispose:()=>streetToysReal?.dispose?.(),
  };
  const streetPeers=new Set();
  const streetPeerPosition=new THREE.Vector3();
  const fishingV2=fishingRuleVersion===2;
  const riverPlay=createRiverPlay({ruleVersion:fishingV2?2:1});
  const venueCamera=new THREE.PerspectiveCamera(65,1,.035,35);
  const venueFront=new THREE.Group();
  venueFront.name='venue-door';
  venueFront.visible=false;
  const doorGeometry=new THREE.BoxGeometry(1,1,1);
  const doorFrame=new THREE.MeshStandardMaterial({color:0x694c3d,roughness:.8});
  const doorSign=new THREE.MeshStandardMaterial({color:0xcba15c,emissive:0x9a551a,emissiveIntensity:.3});
  const doorPanel=new THREE.MeshStandardMaterial({color:0x45424c,roughness:.9});
  for(const [material,y,x,width,height,depth] of [
    [doorPanel,1.08,0,1.23,2.16,.12],[doorFrame,1.1,-.71,.16,2.2,.2],[doorFrame,1.1,.71,.16,2.2,.2],
    [doorFrame,2.18,0,1.58,.16,.23],[doorSign,2.42,0,1.28,.31,.17],[doorSign,1.02,.42,.09,.21,.23],
  ]){
    const piece=new THREE.Mesh(doorGeometry,material);
    piece.position.set(x,y,0);
    piece.scale.set(width,height,depth);
    venueFront.add(piece);
  }
  // Join the lintel to the authored stall above pedestrian clearance.
  const doorAwning=new THREE.Mesh(doorGeometry,doorFrame);
  doorAwning.name='venue-stall-awning';
  venueFront.add(doorAwning);
  venueFront.traverse(node=>{node.userData.renderDomain='mutable-slot';});
  scene.add(venueFront);
  let shownVenue=null,activeVenueSpec=null;
  let venueYaw=0,venuePitch=0,venueThresholdState={armed:false};
  let venueAvatarYaw=0,venueAvatarMoving=false,venueAvatarDt=0;
  const outdoorDoor={armed:true,cooldownUntilSec:0,lastDoor:null};
  const venues=createVenueTransitionController({checkOutdoorSafe:checkVenueLanding,canUsePortal:canUseVenuePortal});
  const streetFx=new THREE.Group();
  const fishingVisuals={
    hide:(...args)=>fishingVisualsReal?.hide?.(...args),
    update:(...args)=>fishingVisualsReal?.update?.(...args),
    dispose:()=>fishingVisualsReal?.dispose?.(),
  };
  const steam=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({
    color:0xece1c2,transparent:true,opacity:.55,depthWrite:false,
  }),12);
  steam.frustumCulled=false;
  const steamPiece=new THREE.Object3D();
  steam.visible=false;
  streetFx.add(steam);
  worldRoot.add(streetFx);
  const OLD_STREET_VIGNETTE_SITES=Object.freeze([
    Object.freeze({id:'pozi-noodle-steam',kind:'noodle-steam',district:'pozi-street',position:Object.freeze([-3096,52.0,718]),facing:0.4,seed:2801,estimated:true}),
    Object.freeze({id:'pozi-stinky-tofu',kind:'stinky-tofu-smoke',district:'pozi-street',position:Object.freeze([-3090,52.0,725]),facing:-1.1,seed:2802,estimated:true}),
    Object.freeze({id:'pozi-bbq-charcoal',kind:'bbq-charcoal',district:'pozi-street',position:Object.freeze([-3085,52.0,734]),facing:2.1,seed:2803,estimated:true}),
    Object.freeze({id:'pozi-street-performer',kind:'street-performer',district:'pozi-street',style:'changsha-tanci',position:Object.freeze([-3101,52.0,728]),facing:1.2,seed:2804,estimated:true}),
    Object.freeze({id:'taiping-sugar-oil-baba',kind:'sugar-oil-baba',district:'taiping-street',position:Object.freeze([-3303,48.65,316]),facing:-0.6,seed:2805,estimated:true}),
    Object.freeze({id:'taiping-stinky-tofu',kind:'stinky-tofu-smoke',district:'taiping-street',position:Object.freeze([-3308,48.65,309]),facing:0.9,seed:2806,estimated:true}),
    Object.freeze({id:'taiping-teahouse-zipai',kind:'teahouse-zipai',district:'taiping-street',activity:'zipai',position:Object.freeze([-3301,48.65,304]),facing:-1.5,seed:2807,estimated:true}),
    Object.freeze({id:'taiping-street-performer',kind:'street-performer',district:'taiping-street',style:'erhu',position:Object.freeze([-3310,48.65,322]),facing:0.3,seed:2808,estimated:true}),
  ]);
  let wave6ReducedMotionOverride=null;
  let wave6DateOverride=visualDetails.wave6Date instanceof Date&&Number.isFinite(visualDetails.wave6Date.getTime())
    ?new Date(visualDetails.wave6Date.getTime())
    :null;
  let seasonalEcologyExplicit=typeof visualDetails.seasonalEcology==='boolean'?visualDetails.seasonalEcology:null;
  const isWave6ReducedMotion=()=>wave6ReducedMotionOverride!==null
    ?wave6ReducedMotionOverride
    :Boolean(visualDetails.reducedMotion||motionPreference?.matches);
  let lastWave6ReducedMotion=isWave6ReducedMotion();
  let wave6TransitPisLive=null;
  let wave6TransitPisLastRefreshS=-Infinity;
  let wave6CanopySeasonLastS=-Infinity;
  let lastNpcFaceUpdateS=-Infinity;
  let juzizhouFireworksMod=null;
  let juzizhouFireworksPromise=null;
  let juzizhouFireworksReal=null;
  const juzizhouFireworksFallbackRoot=new THREE.Group();
  juzizhouFireworksFallbackRoot.visible=false;
  const ensureJuzizhouFireworks=()=>{
    if(welcomePreview)return null;
    if(juzizhouFireworksReal)return juzizhouFireworksReal;
    if(!juzizhouFireworksPromise){
      juzizhouFireworksPromise=import('./juzizhou-fireworks.mjs').then(mod=>{
        if(disposed)return null;
        juzizhouFireworksMod=mod;
        juzizhouFireworksReal=mod.createJuzizhouFireworks({
          launchSite:mod.JUZIZHOU_LAUNCH_ESTIMATE.position,
          waterLevelY:mod.JUZIZHOU_LAUNCH_ESTIMATE.waterLevelY,
          quality:qualityMode,
          reducedMotion:lastWave6ReducedMotion,
        });
        juzizhouFireworksReal.root.visible=false;
        worldRoot.add(juzizhouFireworksReal.root);
        return juzizhouFireworksReal;
      }).catch(()=>{juzizhouFireworksPromise=null;return null;});
    }
    return null;
  };
  const juzizhouFireworks={
    get root(){return juzizhouFireworksReal?juzizhouFireworksReal.root:juzizhouFireworksFallbackRoot;},
    update:(...args)=>juzizhouFireworksReal?.update?.(...args),
    setQuality:(...args)=>juzizhouFireworksReal?.setQuality?.(...args),
    setReducedMotion:(...args)=>juzizhouFireworksReal?.setReducedMotion?.(...args),
    dispose:()=>juzizhouFireworksReal?.dispose?.(),
  };
  const seasonalEcology=createSeasonalEcology({
    quality:qualityMode,
    reducedMotion:lastWave6ReducedMotion,
  });
  const isSeasonalEcologyEnabled=()=>seasonalEcologyExplicit===true||(seasonalEcologyExplicit!==false&&(qualityMode==='high'||qualityMode==='ultra'));
  seasonalEcology.root.visible=isSeasonalEcologyEnabled();
  worldRoot.add(seasonalEcology.root);
  let oldStreetVignettesMod=null;
  let oldStreetVignettesPromise=null;
  let oldStreetVignettesReal=null;
  let vignetteSmokeMesh=null,vignetteGlowMesh=null,vignetteSparkMesh=null;
  const oldStreetVignettesFallbackRoot=new THREE.Group();
  oldStreetVignettesFallbackRoot.visible=false;
  const ensureOldStreetVignettes=()=>{
    if(oldStreetVignettesReal)return oldStreetVignettesReal;
    if(!oldStreetVignettesPromise){
      oldStreetVignettesPromise=import('./old-street-vignettes.mjs').then(mod=>{
        if(disposed)return null;
        oldStreetVignettesMod=mod;
        oldStreetVignettesReal=mod.createOldStreetVignettes({
          sites:OLD_STREET_VIGNETTE_SITES,
          quality:qualityMode,
          reducedMotion:lastWave6ReducedMotion,
        });
        oldStreetVignettesReal.root.visible=false;
        vignetteSmokeMesh=oldStreetVignettesReal.root.getObjectByName('vignette-smoke-pool');
        vignetteGlowMesh=oldStreetVignettesReal.root.getObjectByName('vignette-emissive-glow-pool');
        vignetteSparkMesh=oldStreetVignettesReal.root.getObjectByName('vignette-spark-pool');
        worldRoot.add(oldStreetVignettesReal.root);
        return oldStreetVignettesReal;
      }).catch(()=>{oldStreetVignettesPromise=null;return null;});
    }
    return null;
  };
  const oldStreetVignettes={
    get root(){return oldStreetVignettesReal?oldStreetVignettesReal.root:oldStreetVignettesFallbackRoot;},
    update:(...args)=>oldStreetVignettesReal?.update?.(...args),
    setQuality:(...args)=>oldStreetVignettesReal?.setQuality?.(...args),
    setReducedMotion:(...args)=>oldStreetVignettesReal?.setReducedMotion?.(...args),
    dispose:()=>oldStreetVignettesReal?.dispose?.(),
  };
  const oldStreetStalls={
    get root(){return oldStreetStallsReal?oldStreetStallsReal.root:oldStreetStallsFallbackRoot;},
    update:(...args)=>oldStreetStallsReal?.update?.(...args),
    setQuality:(q)=>{lastStallQuality=q;oldStreetStallsReal?.setQuality?.(q);},
    setReducedMotion:(m)=>{lastStallReducedMotion=m;oldStreetStallsReal?.setReducedMotion?.(m);},
    dispose:()=>oldStreetStallsReal?.dispose?.(),
  };
  let worldGameplayHydratePromise=null;
  function hydrateWorldGameplayModules(){
    if(disposed)return Promise.resolve(null);
    if(streetOrdersReal)return Promise.resolve(getWorldGameplayModules());
    if(!worldGameplayHydratePromise){
      worldGameplayHydratePromise=ensureWorldGameplayModules().then(mod=>{
        if(disposed)return null;
        if(!streetOrdersReal){
          streetOrdersReal=mod.createStreetOrders({idPrefix:`street-order:${streetSession}`,onChange(state,event){
            if(event.type==='plate')holdStreetItem(state.interactionKind==='food-noodles'?'noodle-bowl':'tofu-cup','order');
            else if(state.phase==='idle'&&streetHeld?.kind==='order')holdStreetItem(null);
            if(event.type==='complete')onStreetActivityComplete?.(event.completedActivity);
          }});
        }
        if(!streetTricksReal){
          streetTricksReal=mod.createStreetTricks({idPrefix:`street-trick:${streetSession}`,onChange(_state,event){
            if(event.type==='complete')onStreetActivityComplete?.(event.completedActivity);
          }});
        }
        if(!streetHornReal){
          streetHornReal=mod.createStreetHorn();
        }
        if(!streetToysReal){
          streetToysReal=mod.createStreetToys({parent:worldRoot,playerRoot:playerMade.root,firstPersonMount:toyHandView,
            keyAt:(x,z)=>chunkKey(x,z,size),onEvent:event=>{
              if(event.type==='presentation')publishStreetPresentation(event.state);
              else onStreetToyEvent?.(event);
            },
            resolveRecipient:id=>{
              const npc=npcs.find(candidate=>npcId(candidate)===id);
              return npc?{id,position:npc.root.position}:null;
            },
            onSound:(sound,position)=>onStreetToySound?onStreetToySound(sound,position):streetHorn.play()});
          if(pendingStreetToyView!==null)streetToysReal.setView?.(...pendingStreetToyView);
          if(pendingStreetToyEffects.length){
            for(const eff of pendingStreetToyEffects)streetToysReal.applyEffects?.(eff);
            pendingStreetToyEffects.length=0;
          }
          if(pendingStreetToyEquipment!==null)streetToysReal.restoreEquipment?.(pendingStreetToyEquipment);
          for(const [id,rest] of pendingStreetToyPeers)streetToysReal.setPeer?.(id,...rest);
        }
        if(!fishingVisualsReal){
          fishingVisualsReal=mod.createFishingVisuals({parent:worldRoot,maxActors:1});
        }
        if(!oldStreetStallsReal){
          oldStreetStallsReal=mod.createOldStreetStalls({
            sites:OLD_STREET_VIGNETTE_SITES,
            quality:lastStallQuality,
            reducedMotion:lastStallReducedMotion||lastWave6ReducedMotion,
            groundAt:fxGroundAt,
          });
          worldRoot.add(oldStreetStallsReal.root);
        }
        return mod;
      }).catch(err=>{
        worldGameplayHydratePromise=null;
        throw err;
      });
    }
    return worldGameplayHydratePromise;
  }
  const ambientTransitBridge=createWorldAmbientTransitBridge({parent:worldRoot,quality:qualityMode});
  let expansionBridges=null;
  let expansionBridgesPromise=null;
  function disposeExpansionBridges(bridges){
    if(!bridges)return;
    bridges.transit?.dispose?.();
    bridges.homeLiving?.dispose?.();
    bridges.intercity?.dispose?.();
    bridges.precincts?.dispose?.();
  }
  const transitOnDebitFare=typeof arguments[0]?.onDebitFare==='function'?arguments[0].onDebitFare:undefined;
  async function loadOptionalTransitNetwork(url,importModule,exportName,label){
    if(typeof globalThis.fetch!=='function'||shouldShortCircuitOfflineChunkLoad(globalThis.navigator))return null;
    try{
      const [mod,res]=await Promise.all([importModule(),globalThis.fetch(url)]);
      if(!res?.ok){
        console.warn(`[transit] ${label} network fetch failed (${res?.status??'unknown'}): ${url}`);
        return null;
      }
      const doc=await res.json();
      if(disposed)return null;
      return mod[exportName](doc);
    }catch(err){
      console.warn(`[transit] ${label} network unavailable: ${err?.message??err}`);
      return null;
    }
  }
  function ensureExpansionBridgesLoaded(){
    if(disposed)return Promise.resolve(null);
    if(expansionBridges)return Promise.resolve(expansionBridges);
    if(!expansionBridgesPromise){
      expansionBridgesPromise=Promise.all([
        import('./transit-ride-bridge.mjs'),
        import('./home-living-bridge.mjs'),
        import('./intercity-rail-bridge.mjs'),
        import('./precinct-life-bridge.mjs'),
        loadOptionalTransitNetwork('./data/transit/bus-changsha.json',()=>import('./bus-network.mjs'),'loadBusNetwork','bus'),
        loadOptionalTransitNetwork('./data/transit/metro-changsha.json',()=>import('./metro-network.mjs'),'loadMetroNetwork','metro'),
      ]).then(([transitMod,homeLivingMod,intercityMod,precinctsMod,busNetwork,metroNetwork])=>{
        if(disposed){
          expansionBridgesPromise=null;
          return null;
        }
        const transitOpts={scene:worldRoot,groundAt:fxGroundAt,busNetwork,metroNetwork};
        if(transitOnDebitFare)transitOpts.onDebitFare=transitOnDebitFare;
        const created={
          transit:transitMod.createTransitRideBridge(transitOpts),
          homeLiving:homeLivingMod.createHomeLivingBridge({THREE,parent:worldRoot}),
          intercity:intercityMod.createIntercityRailBridge({parent:worldRoot}),
          precincts:precinctsMod.createPrecinctLifeBridge({THREE,parent:worldRoot,sampleGroundY:fxGroundAt}),
        };
        if(disposed){
          disposeExpansionBridges(created);
          expansionBridgesPromise=null;
          return null;
        }
        expansionBridges=created;
        return expansionBridges;
      }).catch(error=>{
        expansionBridgesPromise=null;
        throw error;
      });
    }
    return expansionBridgesPromise;
  }
  let transitRideActiveMode='none';
  let lastTransitRidePose=null;
  let pendingTransitGroundSnap=false;
  let pendingTransitGroundKey=null;
  function resolveTransitFallbackY(){
    if(Number.isFinite(player.groundY)&&player.groundY>1)return player.groundY;
    if(Number.isFinite(manifest?.origin?.y))return Number(manifest.origin.y);
    return 45;
  }
  function sampleTransitGroundY(x,z){
    const terrainY=fxGroundAt(x,z);
    if(!Number.isFinite(terrainY))return NaN;
    const entry=entries.get(keyAt(x,z))??null;
    const surfaceY=entry?walkingSurface(entry,x,z,terrainY):NaN;
    return Number.isFinite(surfaceY)?surfaceY:terrainY;
  }
  function syncPlayerAfterTransitAlight(){
    const pose=lastTransitRidePose;
    lastTransitRidePose=null;
    playerMade.root.visible=true;
    if(!pose||!Number.isFinite(pose.x)||!Number.isFinite(pose.z)){
      pendingTransitGroundSnap=false;
      pendingTransitGroundKey=null;
      shadowDirty=true;
      return;
    }
    const sampledY=sampleTransitGroundY(pose.x,pose.z);
    const targetKey=keyAt(pose.x,pose.z);
    const hasTargetChunk=Boolean(chunkSources[targetKey]);
    const safeY=Number.isFinite(sampledY)?sampledY:resolveTransitFallbackY();
    player.x=pose.x;
    player.z=pose.z;
    player.groundY=safeY;
    player.y=safeY;
    player.groundSampledHit=Number.isFinite(sampledY);
    player.jumpOffset=0;
    player.jumpVelocity=0;
    player.jumpWasDown=false;
    player.jumpBufferTimer=0;
    moveVelocity={x:0,z:0};
    if(Number.isFinite(pose.yaw))player.yaw=pose.yaw;
    if(Number.isFinite(sampledY)){
      player.safe={x:player.x,y:player.groundY,z:player.z};
      pendingTransitGroundSnap=false;
      pendingTransitGroundKey=null;
    }else if(hasTargetChunk){
      pendingTransitGroundSnap=true;
      pendingTransitGroundKey=targetKey;
    }else{
      pendingTransitGroundSnap=false;
      pendingTransitGroundKey=null;
    }
    playerMade.root.position.set(player.x,player.y,player.z);
    playerMade.root.rotation.y=-player.yaw;
    cameraFeetY=player.y;
    blocked=null;
    shadowDirty=true;
    rebaseIfNeeded();
    if(pendingTransitGroundSnap&&pendingTransitGroundKey&&chunkSources[pendingTransitGroundKey]){
      void loadChunkKey(pendingTransitGroundKey,true);
    }else{
      requestNeighborhood();
    }
    updateCamera(0,false);
  }
  function updateExpansionBridges(dt){
    if(disposed)return;
    if(!expansionBridges){
      if(!welcomePreview&&!expansionBridgesPromise){
        void ensureExpansionBridgesLoaded().catch(()=>{});
      void hydrateWorldGameplayModules().catch(()=>{});
      }
      return;
    }
    const transitBridge=expansionBridges.transit;
    const modeBeforeStep=transitBridge.getActiveMode();
    if(modeBeforeStep!=='none'){
      pendingTransitGroundSnap=false;
      pendingTransitGroundKey=null;
      const snap=transitBridge.step(dt);
      const anchor=snap?.cameraAnchor;
      const posePos=snap?.pose?.position??(anchor?.position?{
        x:anchor.position.x,
        y:anchor.position.y-(Number.isFinite(anchor.eyeHeight)?anchor.eyeHeight:1.7),
        z:anchor.position.z,
      }:null);
      const poseYaw=Number.isFinite(snap?.pose?.yaw)?snap.pose.yaw:(Number.isFinite(anchor?.yaw)?anchor.yaw:player.yaw);
      if(posePos&&Number.isFinite(posePos.x)&&Number.isFinite(posePos.z)){
        lastTransitRidePose={x:posePos.x,y:Number.isFinite(posePos.y)?posePos.y:player.groundY,z:posePos.z,yaw:poseYaw};
      }
      if(snap?.mode&&snap.mode!=='none'&&anchor?.position){
        transitRideActiveMode=snap.mode;
        camera.position.set(
          anchor.position.x-renderOriginX,
          anchor.position.y,
          anchor.position.z-renderOriginZ,
        );
        if(anchor.lookAt){
          camera.lookAt(
            anchor.lookAt.x-renderOriginX,
            anchor.lookAt.y,
            anchor.lookAt.z-renderOriginZ,
          );
        }
        camera.updateMatrixWorld();
        if(playerMade.root.visible){
          playerMade.root.visible=false;
          shadowDirty=true;
        }
        syncChunkVisibility();
      }else if(transitRideActiveMode!=='none'||modeBeforeStep!=='none'){
        transitRideActiveMode='none';
        syncPlayerAfterTransitAlight();
      }
    }else if(transitRideActiveMode!=='none'){
      transitRideActiveMode='none';
      syncPlayerAfterTransitAlight();
    }
    if(pendingTransitGroundSnap){
      const snapKey=keyAt(player.x,player.z);
      const resampY=sampleTransitGroundY(player.x,player.z);
      if(Number.isFinite(resampY)){
        player.y=resampY;
        player.groundY=resampY;
        player.groundSampledHit=true;
        player.safe={x:player.x,y:resampY,z:player.z};
        playerMade.root.position.set(player.x,resampY,player.z);
        playerMade.root.visible=true;
        cameraFeetY=resampY;
        shadowDirty=true;
        pendingTransitGroundSnap=false;
        pendingTransitGroundKey=null;
        requestNeighborhood();
        updateCamera(0,false);
      }else if(!chunkSources[snapKey]){
        pendingTransitGroundSnap=false;
        pendingTransitGroundKey=null;
        const safeFallbackY=player.safe&&Number.isFinite(player.safe.y)&&player.safe.y>1
          ?player.safe.y
          :resolveTransitFallbackY();
        if(!Number.isFinite(player.y)||player.y<=1){
          player.y=safeFallbackY;
          player.groundY=safeFallbackY;
          playerMade.root.position.set(player.x,safeFallbackY,player.z);
          cameraFeetY=safeFallbackY;
          shadowDirty=true;
          updateCamera(0,false);
        }
      }else{
        if(!inflight.has(snapKey)){
          void loadChunkKey(snapKey,true);
        }
        frameScheduler?.drainBudget?.('chunks',{budgetMs:28});
      }
    }
    if(expansionBridges.homeLiving.getHomeState().mounted){
      expansionBridges.homeLiving.update(dt);
    }
    if(!welcomePreview){
      const currentHour=Number.isFinite(clockSample?.hour)?clockSample.hour:clock.hour;
      expansionBridges.intercity?.update(dt,{clockHour:currentHour,weather});
      expansionBridges.precincts.update(player);
    }
  }
  let activeSocialEmote=null;
  function readPlayerEmoteBasePose(){
    const copyRot=node=>node?.rotation
      ?{x:node.rotation.x||0,y:node.rotation.y||0,z:node.rotation.z||0}
      :{x:0,y:0,z:0};
    const arms=playerMade.arms??[];
    const elbows=arms.map(arm=>arm?.children?.find(c=>c?.isGroup));
    const palms=elbows.map(elbow=>elbow?.children?.find(c=>c?.isGroup));
    const legs=playerMade.legs??[];
    const knees=legs.map(leg=>leg?.children?.find(c=>c?.isGroup));
    const rig=playerMade.root?.children?.find(c=>c?.isGroup);
    const torso=rig?.children?.find(c=>c?.isGroup)??null;
    const headPivot=torso?.children?.find(c=>c?.isGroup)??null;
    const head=headPivot?.children?.find(c=>c?.isGroup)??headPivot??null;
    return {
      arms:[copyRot(arms[0]),copyRot(arms[1])],
      elbows:[copyRot(elbows[0]),copyRot(elbows[1])],
      palms:[copyRot(palms[0]),copyRot(palms[1])],
      legs:[copyRot(legs[0]),copyRot(legs[1])],
      knees:[copyRot(knees[0]),copyRot(knees[1])],
      head:copyRot(head),
      torsoLean:copyRot(torso),
    };
  }
  function triggerSocialEmote(emoteId,opts={}){
    if(!emoteId){
      activeSocialEmote=null;
      emotePisBridge.triggerEmote(null,0);
      return {ok:true,active:false,emoteId:null};
    }
    const emote=getEmote(emoteId);
    if(!emote){
      return {ok:false,reason:'unknown-emote',active:Boolean(activeSocialEmote),emoteId:activeSocialEmote?.id??null};
    }
    const startAt=Number.isFinite(opts?.startAt)?Math.max(0,opts.startAt):0;
    const seed=opts?.seed??0;
    activeSocialEmote={
      id:emote.id,
      emote,
      elapsedS:startAt,
      lookTarget:opts?.lookTarget??null,
      seed,
      face:sampleFaceFrame(emote.id,startAt,seed),
    };
    emotePisBridge.triggerEmote(emote?.id||null,seed);
    return {
      ok:true,
      active:true,
      emoteId:emote.id,
      durationS:emote.durationS,
      loop:emote.loop,
      zh:emote.zh,
      en:emote.en,
    };
  }
  function getSocialEmoteState(){
    return {
      active:Boolean(activeSocialEmote),
      emoteId:activeSocialEmote?.id??null,
      elapsedS:activeSocialEmote?.elapsedS??0,
      durationS:activeSocialEmote?.emote?.durationS??0,
      loop:activeSocialEmote?.emote?.loop??false,
      face:activeSocialEmote?.face??null,
      reducedMotion:isWave6ReducedMotion(),
    };
  }
  function getTransitPisSummary(opts={}){
    const safeOpts=opts&&typeof opts==='object'?opts:{};
    const locale=typeof safeOpts.locale==='string'&&safeOpts.locale.toLowerCase().startsWith('en')?'en':'zh';
    const style=typeof safeOpts.style==='string'?safeOpts.style:'lcd-platform';
    const nowS=Number.isFinite(safeOpts.nowS)?safeOpts.nowS:stepClock;
    const reducedMotion=safeOpts.reducedMotion!==undefined?Boolean(safeOpts.reducedMotion):isWave6ReducedMotion();
    const announcement=buildAnnouncement({
      network:safeOpts.network,
      lineId:safeOpts.lineId,
      direction:safeOpts.direction,
      currentStopId:safeOpts.currentStopId,
      phase:safeOpts.phase,
      locale,
      changshaDialect:safeOpts.changshaDialect,
    });
    const headwayS=Number.isFinite(safeOpts.headwayS)&&safeOpts.headwayS>0?safeOpts.headwayS:240;
    const offsetS=Number.isFinite(safeOpts.offsetS)?safeOpts.offsetS:0;
    const count=Number.isFinite(safeOpts.count)?safeOpts.count:2;
    const provenance=typeof safeOpts.provenance==='string'&&safeOpts.provenance.trim()?safeOpts.provenance.trim():'estimated';
    const arrivals=Array.isArray(safeOpts.arrivals)
      ?safeOpts.arrivals
      :computeNextArrivals({headwayS,offsetS,nowS,count,provenance});
    const boardLines=Array.isArray(safeOpts.lines)
      ?safeOpts.lines
      :(announcement.lineId
        ?[{
            id:announcement.lineId,
            ref:announcement.lineName||announcement.lineId,
            name:announcement.lineName,
            nameEn:announcement.lineNameEn,
            colour:announcement.lineColour,
            terminus:announcement.terminusName,
            terminusEn:announcement.terminusNameEn,
            headwayS,
            offsetS,
            provenance,
          }]
        :[]);
    const board=layoutPisBoard({
      style,
      locale,
      nowS,
      reducedMotion,
      cyclePeriodS:safeOpts.cyclePeriodS,
      approaching:safeOpts.approaching,
      stationName:safeOpts.stationName??(announcement.currentStopName||undefined),
      stationNameEn:safeOpts.stationNameEn??(announcement.currentStopNameEn||undefined),
      lines:boardLines,
      arrivals,
    });
    const screenReaderZh=describeForScreenReader(board,'zh');
    const screenReaderEn=describeForScreenReader(board,'en');
    return {
      style:board.style??style,
      locale,
      nowS,
      reducedMotion,
      announcement,
      arrivals,
      board,
      screenReader:locale==='en'?screenReaderEn:screenReaderZh,
      screenReaderZh,
      screenReaderEn,
    };
  }
  function resolveWave6Date(){
    if(wave6DateOverride instanceof Date&&Number.isFinite(wave6DateOverride.getTime()))return wave6DateOverride;
    const now=new Date();
    const hour=Number.isFinite(clockSample?.hour)?clockSample.hour:clock.hour;
    if(clock?.mode==='realtime'||!Number.isFinite(hour))return now;
    const cstMs=8*3600*1000;
    const localMs=now.getTime()+cstMs;
    const dayStartMs=Math.floor(localMs/86400000)*86400000;
    const wrappedH=((hour%24)+24)%24;
    return new Date(dayStartMs+Math.round(wrappedH*3600*1000)-cstMs);
  }
  function updateWave6Systems(dt){
    if(disposed)return;
    const rm=isWave6ReducedMotion();
    const rmChanged=rm!==lastWave6ReducedMotion;
    if(rmChanged){
      lastWave6ReducedMotion=rm;
      juzizhouFireworks.setReducedMotion(rm);
      seasonalEcology.setReducedMotion(rm);
      oldStreetVignettes.setReducedMotion(rm);
      oldStreetStalls.setReducedMotion(rm);
    }
    if(!wave6TransitPisLive||rmChanged||Math.abs(stepClock-wave6TransitPisLastRefreshS)>=1.0){
      const pisSummary=getTransitPisSummary({nowS:stepClock,reducedMotion:rm});
      wave6TransitPisLive={
        ...pisSummary,
        updatedAtS:stepClock,
      };
      wave6TransitPisLastRefreshS=stepClock;
    }
    const camX=Number.isFinite(camera.position.x)?camera.position.x+renderOriginX:(Number.isFinite(player.x)?player.x:0);
    const camY=Number.isFinite(camera.position.y)?camera.position.y:(Number.isFinite(player.y)?player.y+1.6:2);
    const camZ=Number.isFinite(camera.position.z)?camera.position.z+renderOriginZ:(Number.isFinite(player.z)?player.z:0);
    const cameraWorld={x:camX,y:camY,z:camZ};
    const hour=Number.isFinite(clockSample?.hour)?clockSample.hour:clock.hour;
    const date=resolveWave6Date();
    if(Math.abs(stepClock-wave6CanopySeasonLastS)>=1.0){
      wave6CanopySeasonLastS=stepClock;
      canopyFoliage?.setSeason?.(sampleCanopySeason(date));
    }
    const wind=weather==='rain'?{x:2.6,y:0,z:1.1}:weather==='mist'?{x:0.9,y:0,z:0.4}:{x:1.4,y:0,z:0.5};
    const fwActiveMod=juzizhouFireworksMod??(ensureJuzizhouFireworks(),null);
    const fwWin=fwActiveMod?fwActiveMod.resolveFireworksWindow(date,{weather}):{active:false};
    if(fwWin.active&&juzizhouFireworksReal){
      juzizhouFireworksReal.update(dt,{date,weather,cameraPosition:cameraWorld,wind});
      juzizhouFireworksReal.root.visible=true;
    }else if(juzizhouFireworksReal){
      juzizhouFireworksReal.root.visible=false;
    }
    const ecoEnabled=isSeasonalEcologyEnabled();
    seasonalEcology.root.visible=ecoEnabled;
    if(ecoEnabled){
      seasonalEcology.update(dt,{date,hour,weather,wind,cameraPosition:cameraWorld,groundAt:fxGroundAt});
    }
    const vigProfiles=oldStreetVignettesMod?.QUALITY_PROFILES;
    const vigRadius=vigProfiles?(vigProfiles[qualityMode]??vigProfiles.high).activationRadius:120;
    const wakeRadiusSq=(vigRadius+20)**2;
    let nearOldStreet=false;
    for(let i=0;i<OLD_STREET_VIGNETTE_SITES.length;i++){
      const p=OLD_STREET_VIGNETTE_SITES[i].position;
      const dx=p[0]-camX,dy=p[1]-camY,dz=p[2]-camZ;
      if(dx*dx+dy*dy+dz*dz<=wakeRadiusSq){nearOldStreet=true;break;}
    }
    if(nearOldStreet){
      const vig=ensureOldStreetVignettes();
      if(vig){
        vig.update(dt,{hour,weather,wind,cameraPosition:cameraWorld});
        vig.root.visible=(vignetteSmokeMesh?.count??0)>0||(vignetteGlowMesh?.count??0)>0||(vignetteSparkMesh?.count??0)>0;
      }
    }else if(oldStreetVignettesReal){
      oldStreetVignettesReal.root.visible=false;
    }
    oldStreetStalls.update(dt,{hour,weather,cameraPosition:cameraWorld});
    emotePisBridge.update(dt,{hour,pisSummary:wave6TransitPisLive,activeEmote:activeSocialEmote});
    ambientTransitBridge.update(dt,{hour,weather,cameraPos:cameraWorld,renderOriginX:0,renderOriginZ:0,enabled:true});
    if(Math.abs(stepClock-lastNpcFaceUpdateS)>=0.1){
      lastNpcFaceUpdateS=stepClock;
      const faceRadiusSq=25*25, nearFaces=[];
      for(let i=0;i<npcs.length;i++){
        const npc=npcs[i], pos=npc.root?.position;
        if(!pos) continue;
        const dx=pos.x-camX, dy=pos.y-camY, dz=pos.z-camZ, d2=dx*dx+dy*dy+dz*dz;
        if(d2<=faceRadiusSq) nearFaces.push({npc,d2});
      }
      if(nearFaces.length>8) nearFaces.sort((a,b)=>a.d2-b.d2);
      const faceLimit=Math.min(8,nearFaces.length);
      for(let i=0;i<faceLimit;i++) nearFaces[i].npc.updateFace?.(stepClock);
    }
  }
  let spatialRevision=0,walkingGraphCache=null,pendingWalkingNetwork=null;
  let visitConnectionRevision=-1,visitConnections=[];
  let autoBypass=null,autoRetry=0,autoSide=1,autoYieldWait=0;
  const autoSteering={plans:0,completed:0,followSteps:0,waits:0,probes:0,passedOccupiedPoints:0,retreats:0,yieldWaits:0,maxPlanMs:0};
  let corridorRevision=-1;const corridors=new Map(),npcWidthTasks=new Set();
  const enqueueNpcWidth=budgetNpcCorridorWidths?task=>npcWidthTasks.add(task):null;
  const pedestrianExecutions=new WeakMap();
  const sourceFootprints=new WeakMap();
  const placeBindings=createPlaceBindings(pois);
  const sourceStart=manifest.start??{x:0,y:0,z:0};const start=inWuyi(sourceStart.x,sourceStart.z)?{...sourceStart,...wuyiStart}:sourceStart;
  const toIndex = (x, z) => [Math.floor(x / size), Math.floor(z / size)];
  const keyAt = (x, z) => chunkKey(x, z, size);
  const emitNotice = (message, detail = {}) => { try { onNotice?.(message, detail); } catch { /* consumer callback */ } };

  function findEntry(x, z) { return entries.get(keyAt(x, z)) ?? null; }
  const actorSupportReach=(ACTOR_BODY.radius+ACTOR_BODY.gap/2)/Math.cos(Math.PI/12);
  function* supportChunkKeys(x,z){
    for(const dx of [-actorSupportReach,0,actorSupportReach])for(const dz of [-actorSupportReach,0,actorSupportReach])
      yield keyAt(x+dx,z+dz);
  }
  const intersectsXZ=(box,x,z,r=0)=>x+r>=box.min.x&&x-r<=box.max.x&&z+r>=box.min.z&&z-r<=box.max.z;
  function supportOwners(x,z,r=0,owners=entries.values()){
    const matched=[];
    for(const entry of owners)if(entry.walkSurfaceIndex&&intersectsXZ(entry.walkBounds,x,z,r))matched.push(entry);
    return matched;
  }
  function authoredSurface(x,z,referenceHeight=null,owners){return walkSurfaceAt(supportOwners(x,z,0,owners),x,z,referenceHeight);}
  function waterAt(entry,x,z,y,owners=entries.values()){return hitsUnbridgedWater(entry,x,z,y,owners);}
  let representativeRevision=-1,representativeAnchors=[];
  function representativePlace(position){
    if(representativeRevision!==spatialRevision){
      representativeRevision=spatialRevision;
      representativeAnchors=[];
      const {x,z}=wuyiStart,y=sampleTerrain(findEntry(x,z),x,z);
      if(Number.isFinite(y))representativeAnchors.push({placeId:'wuyi-square',x,y,z});
      for(const entry of entries.values()){
        representativeAnchors.push(...entry.observationSoundAnchors??[]);
        for(const guide of entry.landmarkGuides??[]){
          const placeId=soundPlaceId(guide.objectId)??soundPlaceId(guide.id);
          if(placeId)for(const anchor of guide.anchors)representativeAnchors.push({...anchor,placeId});
        }
        for(const record of entry.walkConnections??[]){
          if(record.terminal!=='closed-modeled-run'||!record.spaceId?.startsWith('metro:五一广场站:')||!record.points.length)continue;
          const surface=record.points.reduce((top,point)=>point.y>top.y?point:top);
          representativeAnchors.push({...surface,placeId:'wuyi-square'});
        }
      }
      // Passport anchors are qualified against loaded public support.
      // Source graph heights are only for routing.
      for(const {key,poiId,destination} of PASSPORT_SOUND_STOPS){
        const anchor=placeBindings.get(destination.id)?.anchors.get(key);
        const placeId=soundPlaceId(key)??soundPlaceId(poiId);
        if(anchor?.public&&placeId)representativeAnchors.push({...anchor.world,placeId});
      }
    }
    return getWorldGameplayModules()?.representativePlaceAt?.(position,representativeAnchors)??null;
  }
  function strideGround(position){
    const support=authoredSurface(position.x,position.z,position.y);
    const road=nearestRoadSurface(findEntry(position.x,position.z),position.x,position.z,position.y);
    const surface=road&&Math.abs(road.y-position.y)<.15?road:null;
    const shelter=rainShelter({...position,y:position.y+playerAnchors.eyeY},support,entries.values());
    return {support,shelter,material:footstepSurface(support,surface),enclosure:acousticEnclosure(shelter,surface?.historicAlley)};
  }
  function ambienceAtPlayer(){
    const ground=streetPresence?strideGround({...player,y:player.groundY}):{
      support:authoredSurface(player.x,player.z,player.groundY),shelter:playerUnderBridge?'bridge':'outdoor',enclosure:0,
    };
    const underground=wuyiUndergroundSoundscape(player,ground.support);
    const support=Math.abs(player.y-ground.support?.y)<2?ground.support:null;
    const vehicle=riding()?vehicleSpec(mobility.vehicleKind):null;
    const rideSpeed=vehicle?Math.abs(mobility.speed):0;
    const ambience={...regionalAmbience(player,entries.values(),{
      support,time:timeMode,weather,underBridge:ground.shelter==='bridge',
      trafficActivity:traffic.activityAt(player.x,player.y,player.z),npcDensity:nearbyNpcDensity(player,npcs),
    }),...(underground?{...underground,legacyRoad:0}:{}),
      place:underground?{placeId:null,weight:0}:representativePlace({x:player.x,y:player.groundY,z:player.z}),
      bikeSpeed:rideSpeed,
      ride:vehicle?{kind:vehicle.id,chassis:vehicle.chassis,
        ...(vehicle.id==='scooter'?{horn:scooterLoadout.horn}:{}),
        speed:rideSpeed,throttle:rideThrottle,brake:rideBrake,stunt:mobility.stunt,
        reversing:mobility.reversing===true||mobility.speed<0,
        cargoWeightKg:Math.min(deliveryCargoWeightKg,vehicle.cargoWeightKg),
        slip:Math.abs(mobility.slip),wetness:Number(weather==='rain'&&ground.shelter==='outdoor')}:null,
      acousticEnclosure:ground.enclosure,
      footsteps:footsteps.filter(step=>stepClock-step.at<.3),
      passingTraffic:streetPresence&&!underground?passingTrafficSound(traffic.nearestMoving(player.x,player.y,player.z),player):null};
    if(!passengerView)return ambience;
    const outside=1-passengerView.cabinIsolation;
    return {...ambience,place:null,legacyRoad:ambience.legacyRoad*outside,
      mix:{...ambience.mix,road:ambience.mix.road*outside,crowd:ambience.mix.crowd*outside},
      acousticEnclosure:passengerView.cabinIsolation,footsteps:[],
      passingTraffic:ambience.passingTraffic&&{...ambience.passingTraffic,gain:ambience.passingTraffic.gain*outside}};
  }
  function walkingSurface(entry,x,z,referenceHeight=null,support=authoredSurface(x,z,referenceHeight)){
    if(support){
      const road=support.kind==='native-public-area'&&Number.isFinite(referenceHeight)?nearestRoadSurface(entry,x,z,referenceHeight):null;
      return publicAreaStandingHeight(support,road,referenceHeight);
    }
    // A source opening without a loaded physical floor is not standing ground.
    if((entry?.groundOpenings??wuyiKit.surfaceOpenings).at(x,z))return null;
    return roadOrTerrainHeight(entry,x,z,referenceHeight);
  }
  function furnitureAt(x,z,y=null,owners=entries.values()){
    for(const entry of owners)if(hitsFurniture(entry,x,z,y,ACTOR_BODY))return true;
    return false;
  }
  function buildingsAt(x,z,y,owners=entries.values()){
    for(const entry of owners)if(buildingAt(entry,x,z,y,ACTOR_BODY))return true;
    return false;
  }
  function furnitureAcross(from,to,referenceHeight,query=null){
    const floorAt=(x,z)=>sweptFootHeight(from,to,x,z,query?query.surfaceAt(x,z,referenceHeight):walkingSurface(findEntry(x,z),x,z,referenceHeight));
    const owners=query?.obstacleOwners&&Math.abs(to.x-from.x)<=1&&Math.abs(to.z-from.z)<=1
      ?query.obstacleOwners(to.x,to.z):entries.values();
    for(const entry of owners)if(segmentHitsFurniture(entry,from,to,floorAt,ACTOR_BODY))return true;
    return false;
  }
  function createBodyFootprintQuery(){
    const supportQueries=new WeakMap(),supportPlanes=new WeakMap();
    let selectedPatches=[];
    const supportPatches={walkSurfaceIndex:{footprintPatches:()=>selectedPatches}};
    return function bodyFootprintFits(entry,x,z,y,radius,maxStep,acceptSurface,owners){
      const outer=radius/Math.cos(Math.PI/12),patches=[];
      for(const owner of supportOwners(x,z,outer,owners))for(const patch of owner.walkSurfaceIndex.footprintPatches(x,z,outer,y,maxStep,acceptSurface)){
        let planes=supportPlanes.get(patch);
        if(!planes){
          const {a,b,c}=patch,sign=Math.sign((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]));
          planes=[[a,b],[b,c],[c,a]].map(([from,to])=>{
            const dx=to[0]-from[0],dz=to[2]-from[2];
            return {x:from[0],z:from[2],nx:-dz*sign,nz:dx*sign,length:Math.hypot(dx,dz)};
          });
          supportPlanes.set(patch,planes);
        }
        // A disk strictly inside one height-compatible triangle proves support
        // for the entire circumscribed body footprint without cutting a union.
        if(planes.every(p=>(x-p.x)*p.nx+(z-p.z)*p.nz>(outer+1e-7)*p.length))return true;
        patches.push(patch);
      }
      if(!patches.length)return false;
      let fits=supportQueries.get(entry);
      if(!fits){
        fits=createWalkFootprintQuery(supportPatches,entry.originX,entry.originZ);
        supportQueries.set(entry,fits);
      }
      selectedPatches=patches;
      try{return fits(x,z,y,radius,maxStep);}
      finally{selectedPatches=[];}
    };
  }
  const bodyFootprintFits=createBodyFootprintQuery();
  function standingSupport(p,{query=null,footprint=null,maxVertical=.72,maxStep=.72,resolvedY=undefined,supportReferenceY=undefined,endpointClear=false,owners,fitBody=bodyFootprintFits}={}){
    const {x,z}=p,entry=findEntry(x,z);if(!entry)return null;
    const surfaceAt=reference=>walkingSurface(entry,x,z,reference,authoredSurface(x,z,reference,owners));
    const reference=p.bind==='outdoor-ground'?surfaceAt(p.y)??sampleTerrain(entry,x,z):p.y,radius=ACTOR_BODY.radius+ACTOR_BODY.gap/2;
    let y=resolvedY??(query?query.surfaceAt(x,z,reference):surfaceAt(reference));
    if(resolvedY===undefined&&y!=null&&Number.isFinite(p.y)&&p.y>y+.05&&p.y-y<=.72){const contact=stepContact({x,y,z},{x,z},y,null,owners);if(contact&&Math.abs(contact.y-p.y)<.05){supportReferenceY=contact.supportReferenceY;y=contact.y;}}
    if(y==null||p.bind!=='outdoor-ground'&&Math.abs(y-p.y)>maxVertical||!endpointClear&&collisionReason(x,z,false,reference,p,{loadMissing:false,resolvedY:y,query,owners}))return null;
    if(supportReferenceY!=null&&Math.abs(y-supportReferenceY)>maxStep)return null;
    if(!(footprint?footprint.fits(x,z,y,radius,{maxStep}):fitBody(entry,x,z,supportReferenceY??y,radius,maxStep,undefined,owners)))return null;
    for(const entry of owners??entries.values())for(const b of entry.furnitureIndex?.query(x-radius,z-radius,x+radius,z+radius)??[]){
      // Treads supply the support union and retain the existing step test.
      // Expanding their solid bases as walls would incorrectly close stairs.
      if(b.kind==='walking-solid')continue;if(b.heightTriangle){if(triangleSolidHit(b,{x,y,z},radius,ACTOR_BODY.height))return null;continue;}const span=boundarySpanAt(b,x,z);
      if(y<(span.maxY??Infinity)-OCCUPANCY_EPSILON&&y+ACTOR_BODY.height>(span.minY??-Infinity)+OCCUPANCY_EPSILON&&footprintClearance(b,x,z)<radius)return null;
    }
    return{y};
  }
  function connectionStanding(record,p,options={}){
    return publicApproachSupport(record,p,{standingAt:q=>standingSupport(q,options),floorFits:(q,radius,level)=>{
      const patchSource=options.owners?options.owners.find(e=>e.key===record.owner)?.walkSurfaceIndex??null:undefined;
      return sourceFootprintFor(record,level)?.fits(q.x,q.z,q.y,radius,{maxStep:.2,patchSource})===true;
    }});
  }
  function standingSupportAt(p,{connectionId=null,owner=null}={}){
    if(!connectionId)return standingSupport(p,{maxVertical:.2});
    const records=[...entries.values()].flatMap(e=>e.walkConnections??[]).filter(r=>r.id===connectionId&&(owner==null||r.owner===owner));
    return records.length===1?connectionStanding(records[0],p,{maxVertical:.2}):null;
  }
  function invalidateCorridorsNear(entry){
    corridorRevision=spatialRevision;
    const wb=entry?.worldBounds;
    if(!wb||wb.isEmpty()){
      corridors.clear();npcWidthTasks.clear();
      return;
    }
    const pad=48;
    const minX=wb.min.x-pad,maxX=wb.max.x+pad,minZ=wb.min.z-pad,maxZ=wb.max.z+pad;
    let removed=false;
    for(const road of corridors.keys()){
      const pts=road?.points;
      if(!Array.isArray(pts)||!pts.length){
        corridors.delete(road);removed=true;continue;
      }
      let overlaps=false;
      for(let i=0;i<pts.length;i++){
        const p=pts[i];
        if(p.x>=minX&&p.x<=maxX&&p.z>=minZ&&p.z<=maxZ){overlaps=true;break;}
      }
      if(overlaps){corridors.delete(road);removed=true;}
    }
    if(removed)npcWidthTasks.clear();
  }
  function corridorFor(road){
    if(!road.authored)return null;
    if(corridorRevision!==spatialRevision){corridors.clear();npcWidthTasks.clear();corridorRevision=spatialRevision;}
    if(!corridors.has(road)){
      const fits=(p,options)=>Boolean(road.supportDomain?connectionStanding(road,p,options):standingSupport(p,options));
      const corridor=createWalkCorridor(road,{fits,prepareFits:reuseCorridorCandidates?(p,limit)=>{
        const options={owners:corridorCandidateOwners(p,limit)};
        return point=>fits(point,options);
      }:undefined,hasModel:p=>Boolean(road.supportDomain||authoredSurface(p.x,p.z,p.y))});
      road.frames=corridor.frames;corridors.set(road,corridor);
    }
    return corridors.get(road);
  }
  function corridorCandidateOwners(p,limit){
    // This scope includes every coarse and binary-search probe, including
    // the outer vertices of the standing footprint and same-point step checks.
    const pad=(ACTOR_BODY.radius+ACTOR_BODY.gap/2)/Math.cos(Math.PI/12)+1e-7;
    const dx=Math.abs(p.nx*limit),dz=Math.abs(p.nz*limit);
    const box=[p.x-dx-pad,p.z-dz-pad,p.x+dx+pad,p.z+dz+pad];
    const owners=[];
    for(const entry of entries.values()){
      const walkSurfaceIndex=entry.walkSurfaceIndex?.within(...box)??null;
      const buildingIndex=entry.buildingIndex?.within(...box);
      const scopedFurniture=entry.furnitureIndex?.within(...box);
      const furnitureIndex=scopedFurniture??(entry.furnitureIndex&&!entry.furnitureIndex.isCurrent(entry.furniture)?{
        query:()=>[],isCurrent:()=>false
      }:null);
      const buildings=entry.buildingIndex?.isCurrent(entry.buildings)&&!buildingIndex?[]:entry.buildings;
      const furniture=entry.furnitureIndex?.isCurrent(entry.furniture)&&!furnitureIndex?[]:entry.furniture;
      if(walkSurfaceIndex||buildings?.length||furniture?.length||furnitureIndex)owners.push({
        key:entry.key,walkBounds:entry.walkBounds,walkSurfaceIndex,buildingIndex,buildings,furnitureIndex,furniture
      });
    }
    return owners;
  }
  function connectionPath(entry,id){return entry?.pedestrianPaths?.find(p=>p.authored&&p.id===id)??entry?.navigationPaths?.find(p=>p.authored&&p.id===id);}
  function pedestrianExecution(entry,path){
    const record=entry.walkConnections?.find(c=>c.id===path.id&&c.kind==='public-floor-path');
    if(!record||!record.points.some(p=>p.sourcePointId))return path;
    if(pedestrianExecutions.has(path))return pedestrianExecutions.get(path).path;
    const connection=fitWalkConnection(record,{corridor:corridorFor(path),standingAt:p=>connectionStanding(record,p,{maxVertical:.2})}),execution=executionWalkPath(path,connection);
    if(!execution||execution.points.slice(1).some((p,i)=>!bodyWalk(execution.points[i],p,{countProbes:false}).allowed))return null;
    pedestrianExecutions.set(path,{path:execution,connection:{...connection,executionConsumers:['navigation','natural-pedestrians']}});return execution;
  }
  function sourceFootprintFor(record,level){
    const owner=entries.get(record.owner),index=owner?.walkSurfaceIndex;if(!index)return null;
    if(!sourceFootprints.has(index))sourceFootprints.set(index,new Map());const profiles=sourceFootprints.get(index),key=JSON.stringify([record.spaceId,level]);
    if(!profiles.has(key))profiles.set(key,index.compileFootprint({originX:owner.originX,originZ:owner.originZ,acceptSurface:m=>m.spaceId===record.spaceId&&(m.level===level||m.levels?.includes(level))}));
    return profiles.get(key);
  }
  function sourceFootprintEvidence(){return [...entries.values()].flatMap(e=>[...sourceFootprints.get(e.walkSurfaceIndex)??[]].map(([key,query])=>({owner:e.key,key,...query.evidence()})));}
  function fittedConnections({entrancesOnly=false}={}){
    return [...entries.values()].flatMap(entry=>(entry.walkConnections??[]).filter(record=>!entrancesOnly||record.anchorRole==='entrance'||record.kind==='public-approach').map(record=>{
      if(['source-corridor','source-interface'].includes(record.layoutPolicy))return record;
      const path=connectionPath(entry,record.id);
      if(path)pedestrianExecution(entry,path);
      if(path&&pedestrianExecutions.has(path))return pedestrianExecutions.get(path).connection;
      return fitWalkConnection(record,{corridor:path?corridorFor(path):null,standingAt:p=>connectionStanding(record,p,{maxVertical:.2})});
    }));
  }
  function walkCorridorEvidence({pathId,distances=[]}={}){
    const records=[];
    for(const entry of entries.values())for(const source of [...entry.pedestrianPaths??[],...entry.navigationPaths??[]]){
      const road=pedestrianExecutions.get(source)?.path??source;
      if(!road.authored||pathId&&road.id!==pathId)continue;
      const corridor=corridorFor(road);for(const d of distances)corridor.at(d);
      records.push({owner:entry.key,...corridor.evidence()});
    }
    return{revision:spatialRevision,records};
  }
  function sampleAt(x, z) {return walkingSurface(findEntry(x,z),x,z,player.groundY);}
  function makeTerrain(entry,data){
    for(const _ of buildTerrain(entry,data)){} // Standalone callers drive the same assembly synchronously.
  }
  function* buildTerrain(entry, data, preparedTerrain) {
    const commit=action=>entry.pendingMounts?entry.pendingMounts.push(action):action(placeBindings);
    const sliced=entry.pendingMounts&&useSlicedPipeline;
    const heightAt=sampleTerrain.bind(null,entry);
    const sourceModelGrading=sourceModelKit.prepare(entry,sampleBaseTerrain);
    entry.scenicCompoundsHydrated=isScenicCompoundsLoaded();
    const precincts=heritageKit.prepare(entry,data,pois,sampleBaseTerrain);
    entry.dryGroundRegions=(entry.heritageSites??[]).flatMap(s=>s.dryGroundRegions??[]);
    const gradingSource={originX:entry.originX,originZ:entry.originZ,terrain:entry.terrain};
    entry.siteGrading=createSiteGrading([...heritageGradingFields(entry.heritageSites,data),...sourceModelGrading],gradingSource,sampleBaseTerrain.bind(null,gradingSource));
    if(entry.siteGrading.fields.length&&!entry.pendingMounts){gradingModels.set(entry.key,entry.siteGrading);gradingRevision++;}
    entry.groundOpenings=precinctGroundOpenings(precincts,wuyiKit.surfaceOpenings);
    const furnitureSite=streetFurnitureSite(entry,data,heightAt);
    const t = entry.terrain;
    // Physical ground cover (remote sensing) where the producer supplied it;
    // older chunks without it keep the uniform grass ground.
    const cover=readGroundCover(data.groundCover,size);entry.groundCover=cover;
    const greenAreas=(data.landuse??[]).filter(a=>a.polygon?.length>=3&&landSurfaceProfile(a)?.texture==='grass');
    const margins=naturalGroundMargins(entry,greenAreas,data.water??[]);
    const baseMaterial=cover?cityWeather.roadWetness.apply(
      coverMaterial(coverArray,cover,entry,{createMaterial:materials.create,margins}),wetGround):terrainMaterial;
    const greenMaterials=new Map();
    if(cover)entry.surfaceEvidence.push({role:'ground-cover',source:'esa-worldcover-2021-v200',cell:cover.cell,shares:cover.shares,trees:cover.trees.length/4,appearance:baseMaterial.userData.groundCoverAppearance});
    if(data.dryGround){
      const local=ring=>ring.map(([x,z])=>[x-entry.originX,z-entry.originZ]);
      for(const area of data.dryGround){
        if(sliced)yield;
        const surface=polygonSurface(local(area.polygon),baseMaterial,0,(area.holes??[]).map(local));
        if(!surface)continue;
        let dryGeom=yield* conformGroundGeometrySteps(surface.geometry,entry,sampleTerrain,0,{sliced});
        dryGeom=yield* carveSurfaceOpeningsSteps(dryGeom,entry,entry.groundOpenings,undefined,sliced);
        surface.geometry=horizontalSurfaceUV(dryGeom,entry,8);walkSurface(surface,{id:entry.key+'-dry-ground',footprintOnly:true});surface.userData.renderDomain='static-shell';entry.group.add(surface);
      }
    }else{
      const geometry = new THREE.BufferGeometry();
      if(preparedTerrain){
        // Reuse the Worker topology, but apply the world's graded heights.
        for(let i=0;i<t.heights.length;i++)preparedTerrain.positions[i*3+1]=t.heights[i];
        geometry.setAttribute('position',new THREE.BufferAttribute(preparedTerrain.positions,3));
        geometry.setIndex(new THREE.BufferAttribute(preparedTerrain.indices,1));
      }else{
        const positions = [], indices = [];
        for (let iz = 0; iz < t.resolution; iz++) {
          for (let ix = 0; ix < t.resolution; ix++) {
            const n = iz * t.resolution + ix;
            positions.push(ix * t.size / (t.resolution - 1), t.heights[n], iz * t.size / (t.resolution - 1));
          }
        }
        for (let iz = 0; iz < t.resolution - 1; iz++) for (let ix = 0; ix < t.resolution - 1; ix++) {
          const a = iz * t.resolution + ix, b = a + 1, c = a + t.resolution, d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
        geometry.setIndex(indices);
      }
      geometry.computeVertexNormals();
      const ground=entry.siteGrading.fields.length?(yield* conformGroundGeometrySteps(geometry,entry,sampleTerrain,0,{sliced})):geometry;
      const carvedGround=yield* carveSurfaceOpeningsSteps(ground,entry,entry.groundOpenings,undefined,sliced);
      const mesh = new THREE.Mesh(horizontalSurfaceUV(carvedGround,entry,8), baseMaterial); mesh.receiveShadow = true; mesh.castShadow = false;
      walkSurface(mesh,{id:entry.key+'-terrain',footprintOnly:true});mesh.userData.renderDomain='static-shell';entry.group.add(mesh);
    }
    if(sliced)yield;

    const trees = cover?coverTrees(cover).filter(t=>!inWuyi(t.x+entry.originX,t.z+entry.originZ)).map(t=>({...t,y:sampleTerrain(entry,t.x+entry.originX,t.z+entry.originZ)})):[];
    const shoreTexels=margins?.image;
    for(const tree of trees){
      tree.habitat=tree.y>=70?'woodland':'park';
      if(shoreTexels){
        const col=clamp(Math.floor(tree.x/size*shoreTexels.width),0,shoreTexels.width-1);
        const row=clamp(Math.floor(tree.z/size*shoreTexels.height),0,shoreTexels.height-1);
        if(shoreTexels.data[(row*shoreTexels.width+col)*2+1]>0)tree.habitat='riverbank';
      }
    }
    for (const area of data.landuse ?? []) {
      if(sliced)yield;
      const profile=landSurfaceProfile(area);
      entry.surfaceEvidence.push({sourceKey:area.sourceKey,kind:area.kind,profile,holes:area.holes?.length??0});
      if(profile){
        let material=surfaceMaterial(profile);
        const local=ring=>ring.map(([x,z])=>[x-entry.originX,z-entry.originZ]);
        const surface=polygonSurface(local(area.polygon??[]),material,0,(area.holes??[]).map(local));
        if(surface&&(area.polygon??[]).every(([x,z])=>inWuyi(x,z)))surface.geometry.dispose();
        else if(surface){
          if(margins&&profile.texture==='grass'){
            if(!greenMaterials.has(material)){
              const feathered=cityWeather.roadWetness.apply(featherGreenSurface(material.clone(),entry,margins),wetGround);
              feathered.userData.worldShared=false;
              if(!cover&&greenMaterials.size===0)feathered.addEventListener('dispose',()=>margins.dispose());
              greenMaterials.set(material,feathered);
            }
            surface.material=greenMaterials.get(material);
          }
          let areaGeom=yield* conformGroundGeometrySteps(surface.geometry,entry,sampleTerrain,undefined,{sliced});
          areaGeom=yield* carveSurfaceOpeningsSteps(areaGeom,entry,entry.groundOpenings,undefined,sliced);
          surface.geometry=horizontalSurfaceUV(areaGeom,entry,material.map.userData.repeatMetres);entry.group.add(surface);
        }
      }
      if (!cover && /^(forest|wood)$/.test(area.kind) && area.polygon?.length >= 3) {
        const minX = Math.max(entry.originX, Math.min(...area.polygon.map(p=>p[0]))), maxX = Math.min(entry.originX+size, Math.max(...area.polygon.map(p=>p[0])));
        const minZ = Math.max(entry.originZ, Math.min(...area.polygon.map(p=>p[1]))), maxZ = Math.min(entry.originZ+size, Math.max(...area.polygon.map(p=>p[1])));
        for (let z=minZ+12;z<maxZ&&trees.length<100;z+=35) for(let x=minX+12;x<maxX&&trees.length<100;x+=35) {
          const jitter=Math.sin(x*.014+z*.021)*7,tx=x+jitter,tz=z-jitter;
          const occupied=(data.roads??[]).some(r=>(r.points??[]).some((p,i,points)=>{if(!i)return false;const a=points[i-1],dx=p[0]-a[0],dz=p[2]-a[2],t=clamp(((tx-a[0])*dx+(tz-a[2])*dz)/(dx*dx+dz*dz||1),0,1);return Math.hypot(tx-a[0]-t*dx,tz-a[2]-t*dz)<(r.width??4)/2+2;}))||[...(data.buildings??[]),...(data.water??[])].some(a=>pointInPolygon(tx,tz,a.polygon??[])&&!(a.holes??[]).some(h=>pointInPolygon(tx,tz,h)));
          if(!occupied&&!inWuyi(tx,tz)&&pointInPolygon(tx,tz,area.polygon)&&!(area.holes??[]).some(h=>pointInPolygon(tx,tz,h)))trees.push({x:tx-entry.originX,y:sampleTerrain(entry,tx,tz),z:tz-entry.originZ,scale:1,shade:0,habitat:'woodland'});
        }
      }
    }
    if(!cover&&!greenMaterials.size)margins?.dispose();
    for (const water of data.water ?? []) {
      if(sliced)yield;
      const local = (water.polygon ?? []).map(([x, z]) => [x - entry.originX, z - entry.originZ]);
      const holes = (water.holes ?? []).map(ring => ring.map(([x,z]) => [x-entry.originX,z-entry.originZ]));
      const mesh = polygonSurface(local, waterMat, 0, holes);
      if(mesh){
        if(water.surface?.mode==='flow-profile')mesh.geometry=yield* conformGroundGeometrySteps(mesh.geometry,entry,()=>0,0,{sliced});
        mesh.geometry=yield* applyWaterSurfaceSteps(mesh.geometry,water,entry,{sliced});
        mesh.geometry=yield* carveSurfaceOpeningsSteps(mesh.geometry,entry,entry.groundOpenings,undefined,sliced);
        const site=entry.heritageSites?.find(s=>s.sourceKeys?.includes(water.sourceKey));
        if(site){const component=new THREE.Group();component.userData.sourceComponent={objectId:site.objectId,name:site.name,poiIds:[site.poiId],sourceKeys:[water.sourceKey],source:{url:site.source,component:'source-water',sourceKey:water.sourceKey,shapeBasis:water.shapeBasis}};component.add(mesh);entry.group.add(component);}else entry.group.add(mesh);
      }
      const shore=yield* waterShoreGeometrySteps(water,entry,sampleTerrain,{sliced});
      if(shore.attributes.position.count)entry.group.add(new THREE.Mesh(shoreSurfaceUV(shore,entry,shoreMat.map.userData.repeatMetres,water.sourceKey),shoreMat));else shore.dispose();
      const groundCut=yield* waterShoreGeometrySteps({...water,shoreLines:water.groundCutLines??[]},entry,sampleTerrain,{sliced});
      if(groundCut.attributes.position.count)entry.group.add(new THREE.Mesh(verticalSurfaceUV(groundCut,entry,waterCutMat.map.userData.repeatMetres),waterCutMat));else groundCut.dispose();
      mesh?.geometry.computeBoundingBox();
      entry.water.push({...water,holes:water.holes??[],renderedSurfaceYRange:mesh?[mesh.geometry.boundingBox.min.y,mesh.geometry.boundingBox.max.y]:null,renderedVertices:mesh?.geometry.attributes.position.count??0});
      entry.surfaceEvidence.push({sourceKey:water.sourceKey,name:water.name,kind:water.kind,role:'water',shapeBasis:water.shapeBasis,surface:water.surface,holes:water.holes?.length??0,shoreLines:water.shoreLines?.length??0,groundCuts:water.groundCutLines?.length??0,groundCutBasis:water.groundCutBasis??null});
    }
    // A source polygon supplies its real interior, not a constant-width road
    // ribbon around its boundary. The original native graph remains intact.
    entry.publicAreas=publicAreaKit?.forChunk(entry.key)??[];
    for(const area of entry.publicAreas){
      if(sliced)yield;
      const profile=roadSurfaceProfile(area),material=surfaceMaterial(profile);
      const mesh=yield* createPublicAreaMeshSteps(area,entry,material,sampleTerrain,(g,e)=>
        carveSurfaceOpeningsSteps(g,e,e.groundOpenings,{rejectFlatFloat32Slivers:true},sliced),{sliced});
      mesh.userData.walkSurface.rideBand=classifyRideBand({...area,outdoorPublicArea:true});
      entry.group.add(mesh);
      entry.surfaceEvidence.push({sourceKey:area.sourceKey,name:area.name,kind:area.kind,role:'public-pedestrian-area',profile,basis:'OSM area=yes source outline; ground elevation uses the shared terrain datum'});
    }
    entry.elevatedPublicAreas=[...compactAreaDecks(data,entry,publicAreaKit),...spanningPublicDecks(data,entry,spanningDeckConfig)];
    const elevatedAreaIds=new Set(entry.elevatedPublicAreas.map(a=>String(a.id)));
    for (const sourceRoad of [...(data.roads??[]),...furnitureSite.roads]) {
      if(sliced)yield;
      const road=compoundRoadProfile(sourceRoad);
      if(road.replacementId)continue;
      if(publicAreaKit?.ownsRoad(road))continue;
      if(!road.authored&&elevatedAreaIds.has(String(road.id)))continue;
      const points = (road.points ?? []).map(point3).filter((p) => [p.x, p.y, p.z].every(Number.isFinite))
        .map(p=>{const inside=p.x>=entry.originX&&p.x<=entry.originX+size&&p.z>=entry.originZ&&p.z<=entry.originZ+size,compiled=roadHeightDatum!=null;
          const ground=inside?sampleTerrain(entry,p.x,p.z):(compiled?p.y:gradeGround(p.x,p.z,p.y));
          return{...p,y:roadHeightForDatum({mode:road.elevationMode,groundY:ground,profileY:p.y,legacyProfileY:compiled?p.y:gradeGround(p.x,p.z,p.y),compiled})};});
      if (points.length < 2) continue;
      const sectionRoad=prepareRoadSection({...road,points,groundConforming:road.elevationMode==='ground',bridge:Boolean(road.bridge),tunnel:Boolean(road.tunnel)},entry);
      entry.roads.push(sectionRoad);
    }
    for(const area of entry.elevatedPublicAreas){
      if(area.spanKind){
        for(const [i,a] of area.anchors.entries()){
          const inner=area.interior[i<2?1:area.interior.length-2];
          entry.roads.push(prepareRoadSection({id:area.id,sourceKey:area.sourceKey,kind:area.kind,points:[a.point,inner],nativeNodeIds:[a.id,null],width:4,bridge:true,layer:'1',walkable:true,elevationMode:'elevated',areaSpine:true},entry));
        }
      }else{
        const points=area.anchors.map(a=>a.point),ids=area.anchors.map(a=>a.id),width=Math.min(...area.anchors.map(a=>Number(data.roads.find(r=>r.id===a.road)?.width)||1.8));
        entry.roads.push(prepareRoadSection({id:area.id,sourceKey:area.sourceKey,kind:area.kind,points,nativeNodeIds:ids,width,bridge:true,layer:'1',walkable:true,elevationMode:'elevated',areaSpine:true},entry));
      }
    }
    const roadJoints=roadJointPatches(entry.roads,entry,sampleTerrain);
    for(const area of entry.elevatedPublicAreas){
      if(area.spanKind){
        const water=(data.water??[]).find(w=>regionContains(w,area.interior[10].x,area.interior[10].z));
        const bridge=assembleSpanningPublicDeck(area,entry,{...bridgeStructureMaterials,lower:surfaceMaterial({texture:'asphalt'}),upper:surfaceMaterial({texture:'paving',color:0xb7796b}),planting:surfaceMaterial({texture:'grass',color:0x77985a})},water);
        entry.surfaceEvidence.push({sourceKey:area.sourceKey,role:'source-spanning-bridge',kind:area.spanKind,anchors:area.anchors.map(a=>({id:a.id,road:a.road})),basis:area.heightBasis,posts:bridge.posts,braces:bridge.braces,rails:bridge.rails,piers:bridge.piers,upperAccess:bridge.upperAccess,lowerAccess:bridge.lowerAccess,profile:bridge.profile});
      }else{
        const profile=roadSurfaceProfile(area),material=surfaceMaterial(profile),cuts=roadLandingCuts(roadJoints,area.id,entry);
        assembleCompactAreaDeck(area,entry,material,cuts,(g,e,c)=>carveSurfaceOpenings(g,e,c));
        entry.surfaceEvidence.push({sourceKey:area.sourceKey,name:area.name,kind:area.kind,role:'public-elevated-area',profile,anchors:area.anchors.map(a=>({id:a.id,road:a.road})),basis:area.heightBasis});
      }
    }
    if (trafficEnabled) entry.trafficRoads = [];
    for(const sectionRoad of entry.roads){
      if(sliced)yield;
      const road=sectionRoad;if(road.areaSpine)continue;
      const landingCuts=roadLandingCuts(roadJoints,road.id,entry);
      for(const band of sectionRoad.crossSection.bands){
        const baseMaterial=surfaceMaterial(band.profile);
        const material=band.role==='carriageway'
          ?offsetRoadMaterial(baseMaterial,1,1)
          :(band.role==='walkway'||band.role==='sidewalk'||band.role==='kerb')
            ?offsetRoadMaterial(baseMaterial,-1,-1)
            :baseMaterial;
        let geometry=roadBandGeometry(sectionRoad,band,entry);
        if(sectionRoad.groundConforming)geometry=yield* conformGroundGeometrySteps(geometry,entry,sampleTerrain,band.y,{sliced});
        // Ground refinishes do not punch through a separate elevated road.
        if(sectionRoad.groundConforming||!sectionRoad.bridge)geometry=yield* carveSurfaceOpeningsSteps(geometry,entry,entry.groundOpenings,undefined,sliced);
        if(band.role==='walkway')geometry=yield* carveSurfaceOpeningsSteps(geometry,entry,landingCuts,undefined,sliced);
        if (trafficEnabled && band.role === 'carriageway') entry.trafficRoads.push(compileTrafficRoad(entry, road, geometry));
        if(material.map)horizontalSurfaceUV(geometry,entry,material.map.userData.repeatMetres);
        const bridgeSection=geometry.attributes.position.count?roadBridgeSection(sectionRoad,band):null;
        if(bridgeSection)geometry=closeRoadDeckGeometry(geometry,entry,bridgeSection.depth,material.map?.userData.repeatMetres??2);
        const publicBridge=Boolean(bridgeSection)&&road.walkable!==false;
        const mesh=new THREE.Mesh(geometry,material);mesh.receiveShadow=true;walkSurface(mesh,{id:entry.key+'-road-'+road.id+'-'+band.role+'-'+(band.side??''),footprintOnly:!publicBridge,rideBand:{...band.rideBand,road:sectionRoad,section:band},...(publicBridge?{priority:0,defaultPriority:2,kind:'native-bridge',public:true,maxLeadingRise:.2}: {})});entry.group.add(mesh);
        if(bridgeSection){walkSolid(mesh,{id:entry.key+'-bridge-'+road.id,kind:'native-bridge-deck',mode:'profiled-solid',contactGroup:entry.key+'-native-walking-caps',walkableCap:true,footContactSkin:.025});entry.surfaceEvidence.push({role:'bridge-structure',sourceKey:road.sourceKey??'way/'+road.id,...bridgeSection,top:'Exact finished road cap; drawing, underside and collision share one mesh',elevations:'Compiled road elevations',elevationClaim:road.elevationClaim??null});}
        if(band.guideStrip){
          const marking=offsetRoadMaterial(surfaceMaterial({texture:'stone',color:0xf5bf38}),-2,-2);
          let strip=roadBandGeometry(sectionRoad,band.guideStrip,entry);
          if(sectionRoad.groundConforming)strip=yield* conformGroundGeometrySteps(strip,entry,sampleTerrain,band.guideStrip.y,{sliced});
          if(sectionRoad.groundConforming||!sectionRoad.bridge)strip=yield* carveSurfaceOpeningsSteps(strip,entry,entry.groundOpenings,undefined,sliced);
          horizontalSurfaceUV(strip,entry,marking.map.userData.repeatMetres);
          const mesh=new THREE.Mesh(strip,marking);mesh.receiveShadow=true;entry.group.add(mesh);
          entry.surfaceEvidence.push({sourceKey:road.sourceKey??'way/'+road.id,role:'sidewalk-guide-strip',side:band.side,range:[band.guideStrip.min,band.guideStrip.max],source:band.guideStrip.source,dimensionsEstimated:true});
        }
        const sides=roadBandSides(sectionRoad,band,entry,sampleTerrain);
        if(sides){horizontalSurfaceUV(sides,entry,2);entry.group.add(new THREE.Mesh(sides,surfaceMaterial({texture:'kerb'})));}
        entry.surfaceEvidence.push({sourceKey:road.sourceKey??(road.authored?null:'way/'+road.id),source:road.source??null,name:road.name,kind:road.kind,profile:band.profile,role:band.role==='carriageway'||band.role==='walkway'?'road':band.role,side:band.side,range:[band.min,band.max],heightOffset:band.y,dimensionBasis:band.basis,...(band.reference?{sidewalkReference:band.reference}:{}),widthProvenance:sectionRoad.crossSection.widthProvenance,elevationMode:road.elevationMode??'legacy-profile'});
      }
    }
    const dufuPort=entry.heritageSites?.find(site=>site.id==='dufu-pavilion')?.precinct.ports[0];
    let jointOpenings=entry.groundOpenings;
    let dufuApproachRay=null,dufuLandingY=-Infinity;
    if(dufuPort){
      const {from,to,width}=dufuPort,length=Math.hypot(to[0]-from[0],to[1]-from[1]);
      const dx=(to[0]-from[0])/length,dz=(to[1]-from[1])/length;
      const polygon=[[-.1,-width/2],[length+.1,-width/2],[length+.1,width/2],[-.1,width/2]]
        .map(([along,side])=>[from[0]+dx*along-dz*side,from[1]+dz*along+dx*side]);
      jointOpenings=createSurfaceOpenings([...jointOpenings.evidence(),{
        id:dufuPort.id+':stair-clearance',layers:['ground'],polygon
      }]);
      const x=from[0]-.3*dx,z=from[1]-.3*dz;
      dufuApproachRay=new THREE.Raycaster(
        new THREE.Vector3(x-entry.originX,sampleTerrain(entry,x,z)+.5,z-entry.originZ),
        new THREE.Vector3(0,-1,0),0,.5);
    }
    for(const [i,joint] of roadJoints.entries()){
      if(sliced)yield;
      const baseJointMat=surfaceMaterial(joint.profile);
      const material=joint.carriageway?offsetRoadMaterial(baseJointMat,1,1):offsetRoadMaterial(baseJointMat,-1,-1);
      let geometry=yield* carveSurfaceOpeningsSteps(joint.geometry,entry,joint.landing?jointOpenings:entry.groundOpenings,undefined,sliced);horizontalSurfaceUV(geometry,entry,material.map?.userData.repeatMetres??2);
      if(joint.landing&&geometry.attributes.position.count)geometry=closeRoadDeckGeometry(geometry,entry,.12,material.map?.userData.repeatMetres??2);
      const mesh=new THREE.Mesh(geometry,material),id=entry.key+'-road-joint-'+joint.roads.join('-')+'-'+i;mesh.receiveShadow=true;walkSurface(mesh,{id,footprintOnly:!joint.landing,rideBands:joint.rideBands,...(joint.landing?{priority:joint.part==='core'?-2:-1,defaultPriority:2,kind:'native-landing',public:true,maxLeadingRise:.2}:{})});if(joint.landing)walkSolid(mesh,{id,kind:'walking-solid',mode:'profiled-solid',contactGroup:entry.key+'-native-walking-caps',walkableCap:true,footContactSkin:.025});entry.group.add(mesh);
      if(dufuApproachRay&&joint.landing){
        const hit=dufuApproachRay.intersectObject(mesh,false).find(hit=>hit.face.normal.y>.5);
        if(hit)dufuLandingY=Math.max(dufuLandingY,hit.point.y);
      }
      entry.surfaceEvidence.push({role:'road-joint',roads:joint.roads,point:joint.point,area:joint.area,nativeNodeId:joint.nativeNodeId,landing:joint.landing,part:joint.part,basis:'Actual shared source identity; full-width landing and incident approach surfaces share drawing, support and occupancy'});
    }
    // Resolve every source host before any member is assembled. A public space
    // may cut a tower built earlier than its owning podium in source order.
    entry.buildingBases=new Map((data.buildings??[]).map(building=>{
      const datum=building.baseDatum,ps=building.polygon??[],xs=ps.map(p=>p[0]),zs=ps.map(p=>p[1]);
      const y=datum&&[datum.x,datum.z,datum.elevation].every(Number.isFinite)?sourceBase(datum):sampleTerrain(entry,(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...zs)+Math.max(...zs))/2)??0;
      return[String(building.id),y];
    }));
    const refinedPoiIds=new Set();
    entry.refinedLandmarks=[];
    const landmarkGround=heightAt;
    const yichunFloors=entry.heritageSites?.find(site=>site.id==='yichun-stage')?.floors
      .filter(floor=>floor.groundConnection==='flush')??[];
    const architecturalTrim=visualDetails.architecturalTrim!==false;
    const outlineBounds=({polygon})=>({minX:Math.min(...polygon.map(p=>p[0])),
      maxX:Math.max(...polygon.map(p=>p[0])),minZ:Math.min(...polygon.map(p=>p[1])),maxZ:Math.max(...polygon.map(p=>p[1]))});
    if(entry.water.length)entry.waterIndex=createPlanarIndex(entry.water,outlineBounds,{cellSize:32});
    const shopObstacles=architecturalTrim?createPlanarIndex([...(data.buildings??[]),...entry.elevatedPublicAreas]
      .filter(r=>r.polygon?.length>=3&&r.polygon.every(p=>p.every(Number.isFinite))),outlineBounds):null;
    entry.roadIndex=createPlanarIndex(entry.roads,r=>{const pad=Math.max(...r.crossSection.bands.flatMap(b=>[Math.abs(b.min),Math.abs(b.max)]))+.1;return{minX:Math.min(...r.points.map(p=>p.x))-pad,maxX:Math.max(...r.points.map(p=>p.x))+pad,minZ:Math.min(...r.points.map(p=>p.z))-pad,maxZ:Math.max(...r.points.map(p=>p.z))+pad};},{cellSize:32});
    function shopfrontClearance(building,base,{centre,u,v,width,depth}){
      const x=centre[0]+entry.originX,z=centre[1]+entry.originZ;
      const hx=(Math.abs(u[0])*width+Math.abs(v[0])*depth)/2;
      const hz=(Math.abs(u[1])*width+Math.abs(v[1])*depth)/2;
      if(x-hx<entry.originX+1||z-hz<entry.originZ+1||x+hx>entry.originX+size-1||z+hz>entry.originZ+size-1)return NaN;
      if(shopObstacles.query(x-hx-.25,z-hz-.25,x+hx+.25,z+hz+.25).some(r=>r!==building))return NaN;
      const facesStreet=[1,2.5,4.5,7].some(distance=>{
        const px=x+v[0]*distance,pz=z+v[1]*distance;
        const road=nearestRoadSurface(entry,px,pz,base);
        return (road&&!road.bridge&&Math.abs(road.y-base)<1.25)||publicAreaContains(entry.publicAreas,px,pz);
      });
      if(!facesStreet)return NaN;
      let upper=-Infinity;
      const samples=Math.ceil(width/.35);
      for(let i=0;i<=samples;i++){
        const along=(i/samples-.5)*width;
        for(const across of [-depth/2,0,depth/2]){
          const px=x+u[0]*along+v[0]*across,pz=z+u[1]*along+v[1]*across;
          const terrain=landmarkGround(px,pz);
          if(!Number.isFinite(terrain))return NaN;
          upper=Math.max(upper,terrain);
          for(const road of entry.roadIndex.query(px,pz)){
            const surface=roadSectionSurfaceAt(road,px,pz,terrain);
            if(!surface)continue;
            if(road.bridge||road.elevationMode==='elevated')return NaN;
            upper=Math.max(upper,surface.y);
          }
        }
      }
      return upper+.08;
    }
    const terrainSampleCache=new Map();
    const cachedSampleTerrain=(e,x,z)=>{
      if(e!==entry)return sampleTerrain(e,x,z);
      const k=x+','+z;
      if(terrainSampleCache.has(k))return terrainSampleCache.get(k);
      const v=sampleTerrain(e,x,z);
      terrainSampleCache.set(k,v);
      return v;
    };
    const refinedLandmarkRoots=[];
    for (const building of data.buildings ?? []) {
      if(sliced)yield;
      const id=String(building.id), tianxin=entry.key==='-3_1'&&id==='481120086'&&visualDetails.refineTianxin!==false;
      const poiId=tianxin?TIANXIN_POI_ID:entry.key==='-6_8'?MUSEUM_POI_IDS[id]:null;
      if(poiId){
        const built=tianxin?createTianxinTerrace(building,entry,landmarkGround):createMuseumExterior(building,entry,landmarkGround);
        const {root,evidence}=built, anchor=built.anchor??{...built.spot,y:roadOrTerrainHeight(entry,built.spot.x,built.spot.z)};
        entry.group.add(root);
        refinedLandmarkRoots.push(root);
        entry.refinedLandmarks.push(built.pavilion??root);
        refinedPoiIds.add(poiId);
        commit(bindings=>bindings.register({objectId:'osm:'+evidence.sourceKey,name:building.name,poiIds:[poiId],
          sourceKeys:[evidence.sourceKey],source:evidence.source},root,{owner:entry.key}));
        entry.landmarkGuides??=[];
        entry.landmarkGuides.push({id:poiId,kind:'landmark-guide',
          name:tianxin?'登临天心阁 / 古城墙导览':building.name+'建筑导览',
          basis:'建筑外形与导览位置依据 OSM 足迹和场景地形估算',
          description:tianxin?'石阶通往环阁观景廊道。南侧砖石垛口沿城台展开。':
            id==='1272447370'?'清水混凝土体量之间的凹槽形成挑檐阴影，傍晚可见暖色窗光。':
            '浅米石材方台与圆形玻璃外廊构成天圆地方的轮廓。',
          anchors:[anchor],estimated:true,curated:true});
        continue;
      }
      if(heritageKit.ownsBuilding(building,entry)||sourceModelKit.ownsBuilding(building))continue;
      const polygon = building.polygon;
      if (!Array.isArray(polygon) || polygon.length < 3) continue;
      const local = polygon.map(([x, z]) => [Number(x) - entry.originX, Number(z) - entry.originZ]);
      if (!local.flat().every(Number.isFinite)) continue;
      const dimensions=resolveWuyiHeight(building,heightEvidence),height=dimensions.geometryTopMeters??dimensions.heightMeters;
      const produced=createBuildingGeometry(building,entry,dimensions);
      if(produced.rejection){entry.rejectedBuildings??=[];entry.rejectedBuildings.push(produced.rejection);continue;}
      const geometry=produced.geometry;
      const y=entry.buildingBases.get(String(building.id));
      const detailed=wuyiKit.detailBuilding(building,geometry,y,entry,{sampleGround:heightAt});
      // The north faces of these adjoining buildings retain the recessed
      // Yichun court. Their edge DEM is on the upper grade.
      // Continue its existing masonry to the lower finished contact.
      const foundationGround=yichunFloors.length&&YICHUN_RETAINING_BUILDINGS.has(building.assetSource?.key)
        ?(x,z)=>yichunFloors.reduce((ground,floor)=>floor.regions.some(region=>regionClearance(region,x,z)<1)
          ?Math.min(ground,floor.bottom-.30):ground,landmarkGround(x,z))
        :landmarkGround;
      const producedRoot=detailed||cityBuildingKit.create(building,geometry,y,entry,dimensions,{
        sampleGround:foundationGround,exteriorPlan:exteriorResolver.forBuilding(building),architecturalTrim,
        shopfrontClearance:envelope=>shopfrontClearance(building,y,envelope),
      }),named=placeBindings.get(building.assetSource?.key);let physicalRoot=producedRoot;
      if(named&&producedRoot.isMesh){physicalRoot=new THREE.Group();physicalRoot.add(producedRoot);}entry.group.add(physicalRoot);
      if(named)commit(bindings=>bindings.register({objectId:named.objectId,name:named.name,sourceKeys:[building.assetSource.key],source:{url:'https://www.openstreetmap.org/'+building.assetSource.key,snapshot:'data/chunks/'+entry.key+'.json'}},physicalRoot,{owner:entry.key}));
      if(!detailed?.userData.noSolidFootprint){
        const footprints=detailed?.userData.collisionFootprints??[{...buildingSolidFootprint(geometry,{building,dimensions,baseElevation:y}),polygon:detailed?.userData.collisionPolygon??polygon}];
        const buildingName=typeof building.name==='string'&&building.name.trim()?building.name.trim():null;
        const rawTags=building.assetSource?.tags??building.tags;
        let buildingTags=null;
        if(rawTags&&typeof rawTags==='object'){
          for(const tagKey of ['building','shop','amenity','residential','brand','office']){
            const tagValue=rawTags[tagKey];
            if(typeof tagValue==='string'&&tagValue.trim()){
              if(!buildingTags)buildingTags={};
              buildingTags[tagKey]=tagValue.trim();
            }
          }
        }
        const buildingId=String(building.id),sourceKey=building.assetSource?.key??null;
        for(const footprint of footprints){
          entry.buildings.push({id:buildingId,chunkKey:entry.key,volumeId:building.structure?.id??null,height,sourceKey,name:buildingName,tags:buildingTags,...footprint});
        }
      }
    }
    for (const poi of pois) {
      if(sliced)yield;
      if(refinedPoiIds.has(poi.id)||heritageKit.ownsPoi(poi)||sourceModelKit.ownsPoi(poi)||scenicOwnsPoi(poi))continue;
      if (!poi?.world || !finite(poi.world.x) || !finite(poi.world.z)) continue;
      const x = Number(poi.world.x), z = Number(poi.world.z);
      if (x < entry.originX || x >= entry.originX + size || z < entry.originZ || z >= entry.originZ + size) continue;
      const y = cachedSampleTerrain(entry, x, z);
      if (y == null) continue;
      const landmark = createLandmark(poi, {time:timeMode, refineTianxin:visualDetails.refineTianxin !== false});
      if (!landmark) continue;
      if (landmark.userData.tianxinRefined) entry.refinedLandmarks.push(landmark);
      landmark.position.set(x - entry.originX, y, z - entry.originZ);
      entry.group.add(landmark);
      commit(bindings=>bindings.register({objectId:poiObjectId(poi),name:poi.name,poiIds:[poi.id],source:{url:poi.position?.source??null,representation:'unverified-graybox'}},landmark,{owner:entry.key}));
    }
    for(const landmark of entry.refinedLandmarks)setLandmarkTime(landmark,clockSample??timeMode);
    if(sliced)yield;
    const streetSurface=roadOrTerrainHeight.bind(null,entry);
    const taipingGate=fitTaipingNorthGate(entry,streetSurface);
    yield* heritageKit.decorateSteps(entry,data,pois,(owner,x,z)=>{
      const terrain=sampleTerrain(owner,x,z);
      if(!dufuPort||Math.hypot(x-dufuPort.from[0],z-dufuPort.from[1])>1e-5)return terrain;
      // The foot of this flight meets the finished public junction cap.
      return Math.max(terrain,dufuLandingY);
    },{sliced});
    if(sliced)yield;
    const nightCraftHour = currentNightCraftHour();
    entry.metroNightGlowOptions = { hour: nightCraftHour, weather };
    const wuyiGroup = yield* wuyiKit.decorateSteps(entry,data,sampleTerrain,{sliced});
    if (wuyiGroup) entry.wuyiGroup = wuyiGroup;
    const updateMetroNightGlow = wuyiGroup?.userData?.updateMetroNightGlow ?? entry.updateMetroNightGlow ?? null;
    if (typeof updateMetroNightGlow === 'function') {
      entry.updateMetroNightGlow = updateMetroNightGlow;
      metroNightGlowUpdaters.set(entry.key, updateMetroNightGlow);
      updateMetroNightGlow(nightCraftHour, weather);
    }
    if(sliced)yield;
    sourceModelKit.decorate(entry,heightAt);
    if(sliced)yield;
    nonGeoPropKit.decorate(entry,heightAt);
    if(sliced)yield;
    prepareScenicRoutes(entry,streetSurface);
     const accessMaterials={floor:surfaceMaterial({texture:'paving'}),metal:surfaceMaterial({texture:'paving'}),glass:bridgeStructureMaterials.rail,light:bridgeStructureMaterials.rail,hedge:surfaceMaterial({texture:'grass',color:0x8da578})};
     assemblePublicBridgeAccesses(entry,PUBLIC_BRIDGE_ACCESSES,{
       groundAt:(x,z)=>{const ground=sampleTerrain(entry,x,z),road=nearestRoadSurface(entry,x,z,ground);return road&&Math.abs(road.y-ground)<1.25?road.y-ROAD_SECTION_DEFAULTS.feetClearance:ground;},
       materials:accessMaterials
     });
     if(sliced)yield;
     registerOrangeBridgeEastWalk(entry);
     const islandAccess=assembleIslandBridgeAccesses(entry,ORANGE_BRIDGE_ACCESSES,{groundAt:heightAt,materials:{...accessMaterials,structure:archStructureMaterial}});
     entry.surfaceEvidence.push(...islandAccess.map(fact=>({...fact,role:'island-bridge-access'})));
     if(sliced)yield;
    yield* assembleArchBridgesSteps(entry,ARCH_BRIDGES,{groundAt:heightAt,material:archStructureMaterial,archRibMaterial:archLighting.archRibMaterial,deckRailMaterial:archLighting.deckRailMaterial,hour:currentNightCraftHour(),weather},{sliced});
    if(sliced)yield;
    const mapped=[],conflicts=[];
    for(const source of environmentSource?.forChunk(entry.key)??[]){
      const y=sampleTerrain(entry,source.x,source.z);
      if(!Number.isFinite(y)||entry.buildings.some(b=>hitsBuilding(b,source.x,source.z,y))||hitsUnbridgedWater(entry,source.x,source.z,y)){conflicts.push({id:source.id,reason:'source position conflicts with current solid/water/ground; retained without relocation'});continue;}
      mapped.push({...source,y});
    }
    const protectedFootprints=[...(entry.heritageFootprints??[]),...(entry.sourceModelFootprints??[])];
    const landscape=compileLandscapeAssembly({entry,data,cover,airClearances:compoundAirClearances(entry),sites:landscapeSitesForEntry(pois,entry),heightAt,paths:entry.walkConnections??[],regions:protectedFootprints,sourceCrownOverlap:(p,r)=>environmentSource?.suppressesProxy(p.x,p.z,r)??false});
    if(sliced)yield;
    const proxyCrownRadius=ENVIRONMENT_PROFILES['canopy-proxy'].crownDiameter/2;
    // Match the sway allowance used by the landscape aerial clearance check.
    const procedural=trees.filter(t=>{
      const x=t.x+entry.originX,z=t.z+entry.originZ,radius=proxyCrownRadius*t.scale;
      return !publicAreaContains(entry.publicAreas,x,z)
        && !entry.elevatedPublicAreas.some(a=>regionContains(a,x,z)&&a.height(x,z)-(t.y??0)<3)
        && !landscape.suppressesProxy(x,z,radius)
        && !environmentSource?.suppressesProxy(x,z,radius)
        && !heritageKit.suppressesProxy(entry,x,z,t.y)
        && !protectedFootprints.some(region=>regionClearance(region,x,z)<radius+.18)
        && !furnitureSite.suppressesProxy(x,z,radius);
    });
    const proxies=procedural.map(t=>({id:`cover:${entry.key}:${Math.round(t.x*10)}:${Math.round(t.z*10)}`,kind:'canopy-proxy',...scenicForestAppearance(t.x+entry.originX,t.z+entry.originZ,t.y),x:t.x+entry.originX,z:t.z+entry.originZ,y:t.y,scale:t.scale,treeHabitat:t.habitat,leafTint:TREE_SHADES[t.shade],source:{state:'procedural-estimate',source:'ESA WorldCover 2021 class; existing deterministic representative, not a mapped individual tree',observedAt:null}})).filter(o=>!landscape.conflictsWithClearance(resolveEnvironmentObject(o)));
    const compoundObjects=compoundEnvironmentObjects(entry,heightAt);
    const objects=[...proxies,...landscape.objects,...mapped,...furnitureSite.objects,...compoundObjects].filter(o=>{
      if(!['lamp','guidepost'].includes(o.kind))return true;
      const object=resolveEnvironmentObject(o),y=o.y??sampleTerrain(entry,o.x,o.z);
      return environmentParts(object).every(part=>{
        const center=part.position??part.from.map((v,i)=>(v+part.to[i])/2);
        const extent=part.size??part.from.map((v,i)=>Math.abs(v-part.to[i])+part.width);
        const [px,py,pz]=center,[w,h,d]=extent,c=Math.cos(object.yaw),n=Math.sin(object.yaw);
        const bottom=py-h/2;
        return poleSiteClear(entry,o.x+c*px+n*pz,o.z-n*px+c*pz,y+bottom,Math.hypot(w,d)/2,h,bottom>1.8);
      });
    });
    const environment=environmentKit.build(entry,objects,{heightAt,woodPassBatching});
    const treeObjects=environment.objects.filter(o=>o.kind==='tree'||o.kind==='canopy-proxy');
    const wuyiObjects=entry.wuyiEnvironment?.objects??[];
    entry.staticContacts=[...treeObjects,...wuyiObjects.filter(o=>o.kind==='tree'),
      ...environment.objects.filter(o=>o.kind==='lamp'),...wuyiObjects.filter(o=>o.kind==='lamp')].map(o=>{
      const {x,y,z,yaw,dimensions}=o;
      const lamp=o.kind==='lamp',scale=o.scale??1;
      const width=lamp?Math.max(.95,dimensions.poleWidth*6*scale):clamp(dimensions.crownDiameter*scale*.43,1.25,3.2);
      // Wuyi's finished paving sits slightly above the terrain supporting the plinth.
      const baseY=lamp&&inWuyi(x,z)?Math.max(y,(sampleTerrain(entry,x,z)??y)+.027):y;
      return {x,y:baseY,z,yaw,width,...contactGrade(x,y,z,(sx,sz)=>sampleTerrain(entry,sx,sz))};
    });
    entry.trees=treeObjects.map(o=>({x:o.x,z:o.z,scale:o.scale??1,id:o.id}));
    const mappedIds=new Set(mapped.map(o=>o.id));
    const authoredIds=new Set([...furnitureSite.objects,...compoundObjects].map(o=>o.id));
    const landscapeIds=new Set(landscape.objects.map(o=>o.id));
    entry.environmentEvidence={version:1,mapped:environment.objects.filter(o=>mappedIds.has(o.id)),authored:environment.objects.filter(o=>authoredIds.has(o.id)),landscape:{...landscape.evidence,objects:environment.objects.filter(o=>landscapeIds.has(o.id))},procedural:{before:trees.length,count:proxies.length,suppressed:trees.length-proxies.length,profile:'canopy-proxy',basis:'coverage class representative; not individually observed'},conflicts,batches:environment.batches};
    // Capture owned source semantics alongside physics, before render batching
    // replaces individual floor meshes and their per-component metadata.
    entry.group.traverse(root=>{if(root.userData.walkSurface){
      const surface=root.userData.walkSurface;
      commit(bindings=>bindings.registerSpace(surface,entry.key));
    }});
    const outdoorDecks=new Map(entry.elevatedPublicAreas.map(area=>[area.sourceKey,area]));
    entry.group.traverse(mesh=>{
      const surface=mesh.userData.walkSurface;
      if(surface?.spaceId==='wuyi-public-ground')surface.rideBand=sharedRide;
      const deck=surface?.kind==='native-bridge'&&outdoorDecks.get(surface.sourceKey);
      if(deck&&!surface.rideBand)surface.rideBand=classifyRideBand({...deck,outdoorPublicArea:true});
    });
    if(sliced)yield;
    const isWelcomeLite=Boolean(welcomePreview&&entry.key!==keyAt(player.x,player.z));
    entry.welcomeLite=isWelcomeLite;
    let scenicFurniture={objects:[],rejected:[]};
    let priorFurniture=[];
    let streetLifePlacements=[];
    let placementIndex=null;
    if(isWelcomeLite){
      entry.walkSurfaceIndex=null;
      entry.walkBounds=new THREE.Box3();
      entry.furniture??=[];
      priorFurniture=[...entry.furniture];
      entry.furnitureIndex=createPlanarIndex(priorFurniture,furnitureBounds);
      entry.buildingIndex=createPlanarIndex(entry.buildings,outlineBounds);
    }else{
      entry.walkSurfaceIndex=yield* createWalkSurfaceIndexSteps(entry.group,{fastWalkExtraction:visualDetails.fastWalkExtraction,compactWalkContacts:visualDetails.compactWalkContacts,sliced});
      if(sliced)yield;
      entry.walkBounds=new THREE.Box3();
      const supportBounds=new THREE.Box3(),localSize=new THREE.Vector3();
      entry.group.traverse(mesh=>{
        if(!mesh.userData.walkSurface&&!mesh.userData.walkSolid)return;
        const {geometry,matrixWorld}=mesh;
        if(!geometry.boundingBox)geometry.computeBoundingBox();
        const box=geometry.boundingBox;
        if(box.isEmpty())return;
        supportBounds.copy(box).applyMatrix4(matrixWorld);
        localSize.set(Math.max(Math.abs(box.min.x),Math.abs(box.max.x)),Math.max(Math.abs(box.min.y),Math.abs(box.max.y)),Math.max(Math.abs(box.min.z),Math.abs(box.max.z)));
        const m=matrixWorld.elements,gain=Math.max(Math.abs(m[0])+Math.abs(m[4])+Math.abs(m[8]),Math.abs(m[2])+Math.abs(m[6])+Math.abs(m[10]));
        entry.walkBounds.union(supportBounds.expandByScalar(.001+Math.max(1,localSize.x,localSize.y,localSize.z)*gain*2**-23));
      });
      entry.furniture??=[];entry.furniture.push(...entry.walkSurfaceIndex.obstacles);
      scenicFurniture=yield* validateScenicFurnitureSteps(entry,heightAt,[
        ...entry.publicAreas,...entry.elevatedPublicAreas,...protectedFootprints
      ],{sliced});
      if(sliced)yield;
      const scenicColliders=scenicFurniture.objects.flatMap(o=>environmentColliders(o,{baseElevation:o.y}));
      entry.environmentEvidence.scenicRejected=scenicFurniture.rejected;
      entry.buildingIndex=createPlanarIndex(entry.buildings,outlineBounds);
      placementIndex=createPlacementIndex({roads:entry.roads,areas:entry.publicAreas,water:entry.water,paths:entry.walkConnections});
      let streetLifeBaseView;
      if(scenicColliders.length===0){
        priorFurniture=[...entry.furniture];
        entry.furnitureIndex=createPlanarIndex(priorFurniture,furnitureBounds);
        streetLifeBaseView={furniture:priorFurniture,furnitureIndex:entry.furnitureIndex};
      }else{
        streetLifeBaseView={furniture:entry.furniture,furnitureIndex:createPlanarIndex(entry.furniture,furnitureBounds)};
      }
      const addedStreetLifeColliders=[];
      const addedStreetLifeView={furniture:addedStreetLifeColliders};
      for(const spot of streetLife.forChunk(entry,size)){
        if(sliced)yield;
        const y=streetLifePlacement(spot,{
          roads:entry.roads,areas:entry.publicAreas,water:entry.water,heightAt,paths:entry.walkConnections,
          placementIndex,
          blocked:(x,z,height)=>buildingAt(entry,x,z,height,ACTOR_BODY)
            ||hitsFurniture(streetLifeBaseView,x,z,height,ACTOR_BODY)
            ||(addedStreetLifeColliders.length>0&&hitsFurniture(addedStreetLifeView,x,z,height,ACTOR_BODY)),
        });
        if(y==null)continue;
        streetLifePlacements.push({spot,y});
        // Match the roof tiers and the sign frame in street-life.mjs.
        const roofSlabTop=2.56+spot.depth*.13;
        const singleTierTop=Math.max(roofSlabTop+.14,2.76);
        const collider={
          id:spot.id,kind:'street-life',x:spot.x,z:spot.z,minY:y-.2,
          maxY:y+({tea:roofSlabTop+.24,tofu:singleTierTop,noodles:singleTierTop,neon:2.95,river:1.2,'scooter-dock':.87,'bike-dock':1.025}[spot.kind]),
          halfAlong:spot.width/2,halfAcross:spot.depth/2,alongX:Math.cos(spot.yaw),alongZ:-Math.sin(spot.yaw),
        };
        addedStreetLifeColliders.push(collider);
      }
      if(addedStreetLifeColliders.length)entry.furniture.push(...addedStreetLifeColliders);
      if(scenicColliders.length>0){
        priorFurniture=[...entry.furniture,...scenicColliders];
        entry.furnitureIndex=createPlanarIndex(priorFurniture,furnitureBounds);
      }else if(addedStreetLifeColliders.length){
        priorFurniture.push(...addedStreetLifeColliders);
        entry.furnitureIndex=createPlanarIndex(priorFurniture,furnitureBounds);
      }
    }
    const reservesAirOrObjects=(x,z,y,r,height)=>landscape.conflictsWithClearance({x,z,y,dimensions:{height,crownDiameter:r*2}})
      ||landscape.suppressesProxy(x,z,r)||environmentSource?.suppressesProxy(x,z,r)
      ||furnitureSite.suppressesProxy(x,z,r);
    const reservesFurniture=(x,z,y,r,height)=>landscape.reservesDecoration({x,z},r)
      ||streetLifePlacements.some(({spot})=>Math.hypot(x-spot.x,z-spot.z)<r+Math.hypot(spot.width,spot.depth)/2)
      ||heritageKit.suppressesProxy(entry,x,z,y)||reservesAirOrObjects(x,z,y,r,height);
    const landmarkClearances=refinedLandmarkRoots.map(root=>new THREE.Box3().setFromObject(root,true).expandByScalar(1.5));
    if(sliced)yield;
    entry.streetscape=yield* streetscapeKit.buildChunkDetailsSteps(entry,{heightAt,buildingsAt:(x,z,y)=>buildingAt(entry,x,z,y,ACTOR_BODY),
      ecologyEnabled, naturalEcology:visualDetails.naturalEcology!==false, eyeLevelStreetscape:visualDetails.eyeLevelStreetscape!==false, greenAreas:data.landuse ?? [],
      surfaceAt:streetSurface,taipingGate,deferAccents:true,
      eyeLevelReserved:(x,z,y,r,height,placement)=>reservesAirOrObjects(x,z,y,r,height)
        ||landmarkClearances.some(({min,max})=>x+r>=min.x&&x-r<=max.x&&z+r>=min.z&&z-r<=max.z)
        ||(placement==='verge' && reservesFurniture(x,z,y,r,height))
        ||(placement==='promenade' && heritageKit.suppressesProxy(entry,x,z,y)),
      memorials:memorialFacadesForEntry(entry,data.buildings??[],heightAt),
      waterAt:(e,x,z,y)=>hitsUnbridgedWater(e,x,z,y),
      roadHeight:(road,x,z)=>{
        const surface=roadSectionSurfaceAt(road,x,z,sampleTerrain(entry,x,z));
        return surface?.role==='carriageway'?surface.y-ROAD_SECTION_DEFAULTS.feetClearance:null;
      },
      reserved:(x,z,y,r,height)=>reservesFurniture(x,z,y,r,height)
        ||scenicFurniture.objects.some(o=>Math.hypot(x-o.x,z-o.z)<r+Math.max(o.footprint?.width??1,o.footprint?.depth??1)/2+.4)
    },{sliced});
    const gateFeet=entry.streetscape.historic.colliders;
    if(gateFeet.length){
      entry.furniture.push(...gateFeet);
      priorFurniture.push(...gateFeet);
      entry.furnitureIndex=createPlanarIndex(priorFurniture,furnitureBounds);
    }
    if(!isWelcomeLite){
      if(sliced)yield;
      const publicFurniture=yield* buildPublicFurnitureSteps(entry,environmentKit,scenicFurniture.objects,{
        landuse:data.landuse,decorations:entry.streetscape.occupancy,reserved:reservesFurniture,
        heightAt,roadHeightAt:(x,z,y)=>roadOrTerrainHeight(entry,x,z,y),
        buildingBlocked:({x,y,z},body)=>buildingAt(entry,x,z,y,body),
        sweepBlocked:(from,to,body)=>segmentHitsFurniture({furniture:priorFurniture,furnitureIndex:entry.furnitureIndex},
          from,to,(x,z)=>sweptFootHeight(from,to,x,z,roadOrTerrainHeight(entry,x,z,from.y)),body),
      },{sliced});
      entry.environmentEvidence.authored.push(...publicFurniture.objects.filter(o=>!o.proceduralPublicFurniture));
      entry.environmentEvidence.batches.push(...publicFurniture.batches);
      entry.environmentEvidence.interactiveAuthored=publicFurniture.interactiveAuthored;
      entry.environmentEvidence.publicFurniture={...publicFurniture.diagnostics,
        objects:publicFurniture.objects.filter(o=>o.proceduralPublicFurniture),batches:publicFurniture.batches};
      entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
    }
    entry.streetscape.occupancy.length=0;
    if(sliced)yield;
    if(entry.streetscape.finalizeAccentsSteps)yield* entry.streetscape.finalizeAccentsSteps({sliced});
    else entry.streetscape.finalizeAccents();
    if(sliced)yield;
    const decorationRoot=entry.streetscape.group,hasDecorations=decorationRoot.parent===entry.group;
    if(hasDecorations)entry.group.remove(decorationRoot);
    try{
      if(sliced)yield;
      entry.visibleSurfaceOwnership=yield* resolveVisibleSurfacesSteps(entry.group,{sliced});
      if(sliced)yield;
      if(isWelcomeLite){
        entry.cameraOccluders=[];
      }else if(sliced){
        entry.cameraOccluders=yield* snapshotCameraOccludersSteps(entry.group);
      }else{
        const occluderIter=snapshotCameraOccludersSteps(entry.group);
        let occluderStep=occluderIter.next();
        while(!occluderStep.done)occluderStep=occluderIter.next();
        entry.cameraOccluders=occluderStep.value;
      }
      environment.attachWoodPasses();
      if(!isWelcomeLite&&entry.pendingWuyiWalkHydration)capturePreMergeWalkSurfaces(entry);
      if(entry.instanceWuyiRelief)instanceFacadeRelief(entry.group,()=>reliefUnitBox??=new THREE.BoxGeometry(1,1,1));
      if(sliced)yield;
      yield* mergeChunkStaticMeshes(entry.group,{volumeTriangles:16384,sliced,fastStaticBatching:visualDetails.fastStaticBatching,
        linearBatchRemoval:visualDetails.linearBatchRemoval,renderPageDomains:renderPagesEnabled});
      if(sliced)yield;
      if(!isWelcomeLite)compactDetachedCameraOccluders(entry.cameraOccluders);
      if(sliced)yield;
      yield* compactChunkUnbatchedMeshesSteps(entry.group,sliced);
    }finally{if(hasDecorations)entry.group.add(decorationRoot);}
    if(entry.facadeReliefPlans?.length){
      // Preserve lightweight relief edge metadata for Route-B RB-6A crown/podium clearance.
      entry.facadeReliefEdges=entry.facadeReliefPlans.map(plan=>({
        buildingId:String(plan.buildingId??plan.id??''),
        family:plan.family??null,
        roofY:plan.roofY,
        hasCrownNeon:Boolean(plan.crownNeon||plan.hasCrownNeon),
      }));
      // Mount after occluder capture and static batching. The normal chunk
      // resource visitor owns these meshes, including their instance buffers.
      if(sliced)yield;
      entry.facadeRelief=createFacadeReliefChunk(entry.facadeReliefPlans,entry);
      entry.facadeRelief.setNightWeight?.(clockSample?.glow.facade??({day:0,sunset:.48,night:1}[timeMode]??0));
      entry.facadeReliefPlans=null;
      cityBuildingKit.syncRelief(entry.facadeRelief,camera.position.x+renderOriginX,camera.position.z+renderOriginZ);
      entry.group.add(entry.facadeRelief.root);
      if(sliced)yield;
      entry.neonTrim=createNeonTrim(entry.facadeRelief.root,entry);
      const commitReliefNightWeight=clockSample?.glow.facade??({day:0,sunset:.48,night:1}[timeMode]??0);
      const commitNeonHour=clockSample?.hour??clock.hour;
      const commitNeonGlow=commitReliefNightWeight>0?facadeGlowCurrent:0;
      entry.neonTrim?.sync(camera.position.x+renderOriginX,camera.position.z+renderOriginZ,qualityMode,commitNeonGlow,{hour:commitNeonHour});
      entry.neonTrim?.updateRhythm?.(stepClock,{hour:commitNeonHour,reducedMotion:Boolean(visualDetails.reducedMotion||motionPreference?.matches)});
    }
    if(isWelcomeLite)return;
    entry.r8SquareSource = {
      landuse: data.landuse ?? [],
      buildings: data.buildings ?? [],
      roads: data.roads ?? [],
      water: data.water ?? [],
    };
    const stoolSurface={
      roads:entry.roads,areas:entry.publicAreas,water:entry.water,heightAt,paths:entry.walkConnections,
      placementIndex,
      blocked:(x,z,y)=>buildingAt(entry,x,z,y,ACTOR_BODY)||hitsFurniture(entry,x,z,y),
    };
    const seatClearance=ACTOR_BODY.radius+ACTOR_BODY.gap/2+.025;
    const furnishedSpots=streetLifePlacements.map(({spot,y})=>{
      const anchors=streetLifeStoolAnchors(spot,stoolSurface,y);
      const sin=Math.sin(spot.yaw),cos=Math.cos(spot.yaw);
      const stools=anchors.flatMap(seat=>{
        // Fit the sitting character's clearance as well as the stool's footprint.
        const u=Math.sign(seat.u)*Math.max(Math.abs(seat.u),
          Math.abs(seat.u)>spot.width/2?spot.width/2+seatClearance:seatClearance);
        const v=Math.abs(seat.v)>spot.depth/2
          ?Math.sign(seat.v)*(spot.depth/2+seatClearance):seat.v;
        const x=spot.x+u*cos+v*sin,z=spot.z-u*sin+v*cos;
        const stoolY=streetLifePlacement({...spot,x,z,width:.38,depth:.38},stoolSurface);
        if(stoolY==null||Math.abs(y-stoolY)>.25||hitsFurniture(entry,x,z,stoolY,ACTOR_BODY))return [];
        return [{...seat,u,v,x,z,y:stoolY}];
      });
      return {spot,y,stools};
    });
    if(sliced)yield;
    streetLife.mountChunk(entry,furnishedSpots);
    if(sliced)yield;
    mountChunkOsmSigns(entry,heightAt);
    if(sliced)yield;
    emotePisBridge.mountChunkTransit(entry.key,entry.group,data,heightAt);
    const placeCorner=footprint=>streetLifePlacement(footprint,{...stoolSurface,
      blocked:(x,z,y)=>buildingAt(entry,x,z,y,ACTOR_BODY)});
    if(streetCorners){
      entry.streetCorners=fittedStreetCorners(cornerContext,furnishedSpots,placeCorner);
    }else if(cornerContextPromise&&!streetCornersDisposed){
      pendingStreetCornerChunks.set(entry,{furnishedSpots,placeCorner});
    }
  }

  function registerSceneSources(entry){
    for(const definition of wuyiKit.subjectObjects())for(const root of definition.roots)if(root.userData.ownerKey===entry.key)placeBindings.register({...definition,source:definition.sources[0]},root,{owner:entry.key});
    for(const definition of sourceModelKit.definitions(entry)){
      const {root,observation,sourceVersion,...record}=definition;placeBindings.register(record,root,{owner:entry.key});
      if(observation){const x=observation.x,z=observation.z,y=sampleTerrain(findEntry(x,z),x,z);if(Number.isFinite(y))placeBindings.addAnchor(record.objectId,{id:root.name+':observation',role:'observation',world:{x,y,z},owner:entry.key,public:Boolean(standingSupport({x,y,z})),connectionId:observation.connectionId??null,source:{basis:observation.source,estimated:true},sourceVersion,positionContext:'outdoor-ground'});}
    }
    const registerHeritage=root=>{const h=root.userData.heritage;if(!h)return;
      placeBindings.register({objectId:h.objectId,name:h.name,poiIds:h.poiId?[h.poiId]:[],sourceKeys:h.sourceKeys,kind:h.kind??'heritage',source:{url:h.source,photo:h.photo,snapshot:h.provenance??'src/heritage-sites.mjs',assemblyVersion:HERITAGE_ASSEMBLY_VERSION,...(h.estimated?{estimated:true}:{})}},root,{owner:entry.key});
      if(h.observation){const world={x:h.frame.centre[0]+h.observation.offset.x,z:h.frame.centre[1]+h.observation.offset.z},y=sampleTerrain(findEntry(world.x,world.z),world.x,world.z);
        if(h.observation.approach){
          const graphPoint=h.observation.approach;
          const start=standingSupportAt(graphPoint),end=standingSupportAt({...world,y});
          if(!start||!end)return;
          const approach={...graphPoint,y:start.y},target={...world,y:end.y};
          if(!bodyWalk(approach,target,{countProbes:false}).allowed||!bodyWalk(target,approach,{countProbes:false}).allowed)return;
          placeBindings.addAnchor(h.objectId,{id:h.id+':observation',role:'observation',world:target,approach,
            owner:entry.key,public:true,defaultDestination:true,connectionId:null,positionContext:'outdoor-ground',
            source:{basis:h.observation.source,graphNode:h.observation.graphNode,estimated:true},sourceVersion:HERITAGE_ASSEMBLY_VERSION});
          const placeId=soundPlaceId(h.poiId);
          if(placeId)(entry.observationSoundAnchors??=[]).push({...target,placeId});
          return;
        }
        if(Number.isFinite(y))placeBindings.addAnchor(h.objectId,{id:h.id+':observation',role:'observation',world:{...world,y},owner:entry.key,public:Boolean(standingSupport({...world,y})),connectionId:null,source:{basis:h.observation.source,estimated:true},sourceVersion:HERITAGE_ASSEMBLY_VERSION,positionContext:'outdoor-ground'});
      }
    };
    if(entry.heritageRoots)entry.heritageRoots.forEach(registerHeritage);
    else entry.group.traverse(registerHeritage);
    if(!entry.preparedBindings)registerSourceComponents(entry,placeBindings);
    for(const goal of PHOTO_LOOKOUTS){if(!goal.observationWorld||goal.objectIds.length!==1)continue;const object=placeBindings.get(goal.objectIds[0]);if(!object||![...object.roots.values()].some(b=>b.owner===entry.key))continue;
      const world=goal.observationWorld,y=sampleTerrain(findEntry(world.x,world.z),world.x,world.z);if(!Number.isFinite(y))continue;
      const record=entry.walkConnections?.find(c=>c.objectId===object.objectId&&c.anchorRole==='entrance'&&Math.hypot(c.points[0].x-world.x,c.points[0].z-world.z)<.25);
      placeBindings.addAnchor(object.objectId,{id:goal.id+':observation',role:'observation',world:{...world,y},owner:entry.key,public:Boolean(standingSupport({...world,y})),connectionId:record?.id??null,spaceId:record?.spaceId??null,positionContext:'outdoor-ground',source:{basis:goal.observationSource,estimated:true},sourceVersion:'R101'});
    }
    registerScenicPlaces(entry,placeBindings,p=>standingSupport(p));
    registerAssembledLandmarkGuides(entry);
    registerCityScenicPlaces(entry,placeBindings,standingSupportAt,(a,b)=>bodyWalk(a,b,{countProbes:false}));
  }
  function photoSubjects(framing=camera){return visibleObjectSubjects(placeBindings.subjects(),framing,worldRoot,{maxDistance:scene.fog?.far??Infinity,includeDecorativeOccluders:true});}
  function currentPlace(surface=authoredSurface(player.x,player.z,player.groundY)){
    const place=surfacePlaceBinding(surface);return place?{...place,poiIds:[...placeBindings.get(place.objectId)?.poiIds??[]]}:null;
  }
  let reliefUnitBox = null;
  function initChunkEntry(data,ix,iz,key){
    if (!data || typeof data !== 'object') throw new Error(`Chunk ${key} has no JSON object`);
    const terrain = terrainValues(data.terrain);
    if (!terrain) throw new Error(`Chunk ${key} has invalid terrain grid; movement remains blocked`);
    if (data.key && data.key !== key) throw new Error(`Chunk key mismatch: expected ${key}, received ${data.key}`);
    terrain.heights=gradeTerrainGrid(terrain,ix,iz,size,gradeGround,manifest.terrain?.sourceResolution??17);
    const entry = {
      key, ix, iz, originX: ix * size, originZ: iz * size, terrain, batchBuildingVolumes:true,
      instanceWuyiRelief:visualDetails.wuyiReliefInstancing!==false,
      useOpeningGrid:visualDetails.useOpeningGrid,
      terrainCellBounds:visualDetails.terrainCellBounds,
      terrainSubcellWindow:visualDetails.terrainSubcellWindow,
      fastBuildingWallSpan:visualDetails.fastBuildingWallSpan,
      group: new THREE.Group(), roads: [], water: [], buildings: [], surfaceEvidence: [], lastUsed: performance.now(),
    };
    entry.group.position.set(entry.originX, 0, entry.originZ);
    return entry;
  }
  function finishChunkBuild(entry,data){
    entry.ambienceRegions=createAmbienceRegions(entry,data);
    entry.worldBounds = new THREE.Box3();
    if(!entry.pendingMounts)entry.worldBounds.setFromObject(entry.group);
  }
  function discardChunkBuild(entry){
    pendingStreetCornerChunks.delete(entry);
    entry.streetCornersMounted=false;
    streetCorners?.release(entry);
    disposePreMergeWalkSurfaces(entry);
    entry.ambienceRegions?.dispose();entry.walkSurfaceIndex?.dispose();buildingDirectory.evictChunk(entry.key);placeBindings.release(entry.key);
    metroNightGlowUpdaters.delete(entry.key);
    wuyiKit.releaseEntry(entry);sourceModelKit.releaseEntry(entry);nonGeoPropKit.releaseEntry(entry);streetLife.releaseChunk(entry.key);disposeChunkOsmSigns(entry);emotePisBridge.unmountChunkTransit(entry.key);
    disposeTree(entry.group,(_kind,id,release)=>{
      if(!entry.pipelineResources?.has(id)&&!entry.pooledGeometries?.has(id))release();
    });
    entry.group.clear();
    entry.pipelineResources?.clear();
    entry.pipelineResources=null;
    if(!entries.has(entry.key)){
      exteriorResolver?.evictChunk?.(entry.key);
      heightEvidenceResolver?.evictChunk?.(entry.key);
    }
    entry.facadeRelief=entry.facadeReliefPlans=null;
    entry.neonTrim=null;
    for(const id of entry.pooledGeometries??[])resourcePool.release('geometry',id.uuid,{owner:entry});
    if(entry.pooledGeometries?.size)queuePoolEvictions();
    entry.pooledGeometries?.clear();
    entry.pageSourceGeometries?.clear();
  }
  function startChunkBuild({key,staged,decoded,trackResource,setKind}){
    if(!canCommitChunk(key))return 'cancel';
    const [ix,iz]=key.split('_').map(Number);
    const entry=initChunkEntry(decoded.parsed,ix,iz,key);
    entry.pendingMounts=[];
    staged.entry=entry;
    staged.trackResource=trackResource;
    staged.build=buildTerrain(entry,decoded.parsed,decoded.stats.terrain);
    setKind('chunk-build');
  }
  function chunkSliceDeadline(entry,now,sliceDeadline){
    // A scheduler grant can arrive after its nominal deadline. While stopped,
    // let the admitted build or publication slice make bounded progress.
    if(mobile&&restorePins.has(entry.key))return Math.max(sliceDeadline,now()+4);
    const idle=!welcomePreview&&!autoWalk&&!riding()&&moveVelocity.x**2+moveVelocity.z**2<.04;
    return idle?Math.max(sliceDeadline,now()+3.5):sliceDeadline;
  }
  function advanceChunkBuild({staged,decoded,now,sliceDeadline,setKind}){
    const {entry,build}=staged;
    if(isStaleScenicChunk(entry)){
      throw new DOMException('Scenic compounds changed before build completed','AbortError');
    }
    const deadline=chunkSliceDeadline(entry,now,sliceDeadline);
    const phaseMaxMs=entry.phaseMaxMs??={buildNext:0,finishChunkBuild:0,preparePublish:0,upload:0,publish:0};
    buildingEntry=entry;
    try{
      if(staged.buildDone){
        const tf0=now();
        finishChunkBuild(entry,decoded.parsed);
        const dtf=now()-tf0;
        if(dtf>phaseMaxMs.finishChunkBuild)phaseMaxMs.finishChunkBuild=dtf;
        staged.build=null;
        staged.buildDone=false;
        setKind('chunk-preparePublish');
        return 'done';
      }
      do{
        const t0=now();
        const step=build.next();
        const dt=now()-t0;
        if(dt>phaseMaxMs.buildNext)phaseMaxMs.buildNext=dt;
        if(step.done){
          staged.build=null;
          staged.buildDone=true;
          if(useSlicedPipeline&&now()>=deadline){
            return 'continue';
          }
          const tf0=now();
          finishChunkBuild(entry,decoded.parsed);
          const dtf=now()-tf0;
          if(dtf>phaseMaxMs.finishChunkBuild)phaseMaxMs.finishChunkBuild=dtf;
          staged.buildDone=false;
          setKind('chunk-preparePublish');
          return 'done';
        }
      }while(!useSlicedPipeline||now()<deadline);
      return 'continue';
    }finally{buildingEntry=undefined;}
  }
  function makeEntry(data, ix, iz, key) {
    const entry=initChunkEntry(data,ix,iz,key);
    const previousGrading=gradingModels.get(key);
    try{
      makeTerrain(entry,data);
      finishChunkBuild(entry,data);
    }catch(error){
      discardChunkBuild(entry);
      if(gradingModels.get(key)!==previousGrading){
        if(previousGrading)gradingModels.set(key,previousGrading);else gradingModels.delete(key);
        gradingRevision++;
      }
      throw error;
    }
    return entry;
  }

  function notifyState(force = false) {
    if (!onState) return;
    const now = performance.now();
    if (!force && now - lastStateEmit < 100) return;
    lastStateEmit = now;
    if (!Number.isFinite(player.x)) return;
    let nearestPoi = null, nearestDistance = Infinity;
    for (const poi of pois) {
      if (!poi?.world || !finite(poi.world.x) || !finite(poi.world.z)) continue;
      const d = Math.hypot(Number(poi.world.x) - player.x, Number(poi.world.z) - player.z);
      if (d < nearestDistance) { nearestDistance = d; nearestPoi = { id: poi.id ?? null, name: poi.name ?? '', distance: d }; }
    }
    const state = {
      ...getJourney(),x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch,
      distanceWalked: player.distanceWalked,questPassageSpaceId:questPassageSpaceId(),bodyYaw:playerMade.root.rotation.y,velocity:{...moveVelocity}, activeChunks: entries.size, npcCount: npcs.length,
      nearestPoi, loading: inflight.size > 0, blocked: blocked ? { ...blocked } : null,
      mobility:mobilityState(),cameraMode, photoMode, autoWalk, time:timeMode, clock:getClockState(), weather,
    };
    try { onState?.(state); } catch { /* consumer callback */ }
  }

  function loadChunkKey(key,explicit=false) {
    const entry=entries.get(key);
    let replace=false;
    if(entry){
      if((entry.welcomeLite&&!welcomePreview)||isStaleScenicChunk(entry)){
        replace=true;
      }else{
        entry.lastUsed=performance.now();
        return Promise.resolve(entry);
      }
    }
    if(typeof chunkSources[key]==='string'&&shouldShortCircuitOfflineChunkLoad(globalThis.navigator))return Promise.resolve(null);
    if(failed.blocked(key,explicit))return Promise.resolve(null);
    if(memoryGovernor?.getSnapshot().stopPrefetch&&!explicit&&!pinned(key)&&
      !bikeAhead.has(key)&&key!==keyAt(player.x,player.z))return Promise.resolve(null);
    if(WUYI_DISTRICT_CHUNKS.has(key)&&!realWuyiKit&&(!welcomePreview||inWuyi(player.x,player.z))){
      void ensureWuyiKitLoaded().catch(()=>{});
    }
    return frameScheduler&&replace
      ? inflight.request(key,explicit,{replace:true})
      : inflight.request(key,explicit);
  }

  function pumpStreaming(deadline){
    if(venues.instance)return;
    return streaming.pump(deadline);
  }

  function chunkBoundary(key){
    if(!chunkSources[key])return {code:'missing-chunk',key,message:`前方分块 ${key} 暂无地理数据。`};
    if(shouldShortCircuitOfflineChunkLoad(globalThis.navigator)||failed.has(key))return {code:'chunk-unavailable',key,message:'前方地图暂不可用。连接恢复后可继续前行。'};
    return {code:'chunk-loading',key,message:'前方地面正在加载。'};
  }

  function retryStreaming(){
    failed.reconnect();
    if(mobileWelcomeSkylineState.status!=='loaded'&&!inflight.has(welcomeDirectorConfig.mobileSkylineChunk)){
      resetMobileWelcomeSkylineState({resetAttempts:true});
    }
    rideLookahead=null;
    lastNeighborhood='';
    requestNeighborhood();
    updateBikeAhead();
  }

  function retireDepartingChunks(key) {
    if(!trimFoggedHistory || !restorePins.has(key) || !Number.isFinite(player.y))return;
    const [ix,iz]=key.split('_').map(Number),[cx,cz]=toIndex(player.x,player.z);
    if(Math.max(Math.abs(ix-cx),Math.abs(iz-cz))<=2)return;
    const keep=new Set([...neighborhood,keyAt(player.x,player.z),...compoundSupportOwners(findEntry(player.x,player.z),player.x,player.z)]);
    for(const owner of supportOwners(player.x,player.z,ACTOR_BODY.radius+ACTOR_BODY.gap))keep.add(owner.key);
    for(const entry of entries.values()){
      if(pinned(entry.key)||bikeAhead.has(entry.key)||Math.max(Math.abs(entry.ix-ix),Math.abs(entry.iz-iz))<=1||
         (riding()&&rideBodyPoints(player,mobility.heading,mobility.vehicleKind).some(p=>playerChunkTouches(p,entry.key))))keep.add(entry.key);
    }
    for(const retained of keep){
      for(const site of entries.get(retained)?.heritageSites??[])keep.add(site.owner);
    }
    for(const entry of entries.values())if(!keep.has(entry.key))releaseChunk(entry);
    renderer.renderLists?.dispose();
  }

  function commitChunk(key,data){
    // A speculative owner may finish after the working set has filled the cache.
    if(!canCommitChunk(key))return null;
    let workerGeometryPayload=null;
    if(data instanceof ArrayBuffer){
      const useWorkerGeo=typeof Worker!=='undefined';
      const decoder=createChunkDecodeStepper(data,{key,buildGeometry:useWorkerGeo});
      let decoded;
      while(!(decoded=decoder.step())){}
      if(!decoded.ok)throw new Error(decoded.error);
      data=decoded.parsed;
      if(decoded.geometryPayload)workerGeometryPayload=decoded.geometryPayload;
    }
    retireDepartingChunks(key);
    evictChunks(key,true,1);
    const [ix,iz]=key.split('_').map(Number),entry=makeEntry(data,ix,iz,key);
    if(workerGeometryPayload)entry.workerGeometryPayload=workerGeometryPayload;
    publishChunk(key,entry);
    evictChunks(key);
    return entry;
  }

  function canCommitChunk(key){
    return neighborhood.size<maxCache||neighborhood.has(key)||pinned(key)||bikeAhead.has(key)||key===keyAt(player.x,player.z)||isMobileWelcomeSkylineRetained(key);
  }

  function* prepareStaticShell(entry,detached=false){
    const items=[], sources=[], separateCasters=[];
    const retailLevels=new Set(entry.retailRenderLevels?.map(level=>level.group));
    const inverseWorldOrigin=entry.group.parent?new THREE.Matrix4().makeTranslation(renderOriginX,0,renderOriginZ):new THREE.Matrix4();
    function collect(mesh){
      if(!mesh.isMesh||!isStaticShell(mesh)||mesh.children.length) return;
      for(let parent=mesh.parent;parent!==entry.group;parent=parent.parent){
        if(retailLevels.has(parent))return;
      }
      // Keep shader-backed shells in their original draw batches. Only stock
      // materials qualify for geometry batching across 64 m pages.
      const {geometry,material}=mesh;
      const matrix=new THREE.Matrix4().multiplyMatrices(inverseWorldOrigin,mesh.matrixWorld);
      if(mesh.layers.mask!==1||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.isBatchedMesh||
          mesh.animations.length||mesh.morphTargetInfluences||Array.isArray(material)||
          material.transparent||material.transmission||
          material.blending!==THREE.NormalBlending||!material.depthWrite||
          mesh.customDepthMaterial||mesh.customDistanceMaterial||!mesh.frustumCulled||mesh.renderOrder||
          mesh.onBeforeRender!==THREE.Object3D.prototype.onBeforeRender||
          mesh.onAfterRender!==THREE.Object3D.prototype.onAfterRender||
          mesh.onBeforeShadow!==THREE.Object3D.prototype.onBeforeShadow||
          mesh.onAfterShadow!==THREE.Object3D.prototype.onAfterShadow||
          geometry.isInstancedBufferGeometry||Object.keys(geometry.morphAttributes).length) return;
      if(material.isShaderMaterial||(material.onBeforeCompile!==THREE.Material.prototype.onBeforeCompile&&material.userData?.renderPageBatchable!==true)){
        if(mesh.castShadow)separateCasters.push({root:mesh,version:`mesh-${mesh.id}`,castShadow:true});
        return;
      }
      if(!geometry.boundingBox)geometry.computeBoundingBox();
      if(geometry.boundingBox.isEmpty())return;
      const {x,z}=geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(matrix);
      matrix.elements[12]-=x;
      matrix.elements[14]-=z;
      items.push({domain:'static-shell',x,z,matrix,geometry,material,materialSignature:material.uuid,
        castShadow:mesh.castShadow,receiveShadow:mesh.receiveShadow,sourceMesh:mesh});
      sources.push(mesh);
    }
    for(const mesh of sceneNodes(entry.group,true)){
      collect(mesh);
      yield;
    }
    entry.renderPageItems=items;
    entry.separateCasters=separateCasters;
    entry.showPages=yield* renderPages.prepareStaticOwner(items,item=>{
      if(item.sourceMesh.castShadow)separateCasters.push({root:item.sourceMesh,version:`mesh-${item.sourceMesh.id}`,castShadow:true});
    },detached?(draw,x,z)=>{
      draw.position.set(x-entry.originX,0,z-entry.originZ);
      entry.group.add(draw);
      draw.updateWorldMatrix(false,false);
      draw.matrixAutoUpdate=false;
      sources.push(draw);
    }:undefined);
    entry.pageSourceGeometries=new Map(sources.filter(mesh=>mesh.layers.isEnabled(0)).map(mesh=>[mesh.geometry,mesh]));
  }

  function showStaticShell(entry){
    entry.showPages(entry);
    independentShells.set(entry.key,entry.separateCasters);
    if(!frameScheduler)renderPages.commitDirtyPages();
  }

  function queuePoolEvictions(){
    if(!frameScheduler||poolEvictionQueued||disposed)return;
    frameScheduler.enqueueTask({
      id:poolEvictionTask,kind:'chunk-pool-eviction',priority:'dispose',estimatedMs:.25,
      onCancel(){poolEvictionQueued=false;},
      step(ctx){
        const now=ctx?.now??(()=>performance.now());
        const budgetEnd=Math.min(ctx?.deadline??Infinity,now()+1.5);
        for(let i=0;i<32;i++){
          if(!resourcePool.drainEvictions(1))break;
          if(now()>=budgetEnd)break;
        }
        const {coldCount,pendingCount}=resourcePool.getStats();
        if(coldCount||pendingCount)return 'continue';
        poolEvictionQueued=false;
        return 'done';
      },
    });
    poolEvictionQueued=true;
  }

  function chunkResourceVisitor(entry,trackResource){
    entry.pipelineResources=new Set();
    entry.pooledGeometries=new Set();
    if(mobile)entry.ownedTextures=new Set();
    return resourceVisitor((kind,id,release)=>{
      if(mobile&&kind==='texture')entry.ownedTextures.add(id);
      const source=kind==='geometry'&&entry.pageSourceGeometries?.get(id);
      if(source){
        resourcePool.acquire(kind,id.uuid,()=>id,{owner:entry,bytes:chunkGeometryBytes(source,[])});
        entry.pooledGeometries.add(id);
      }else if(trackResource){
        trackResource({kind,id,release});
        entry.pipelineResources.add(id);
      }
    });
  }

  function queueMeshUpload(mesh,queueUpload,seen){
    if(!mesh.geometry||!mesh.layers.isEnabled(0))return;
    if(!mesh.userData.sharedGeometry)bufferUploads.queueGeometry(mesh.geometry,queueUpload);
    if(mesh.isInstancedMesh)bufferUploads.queueInstances(mesh,queueUpload);
    queueMeshPrograms(mesh,queueUpload,seen);
  }

  function currentSceneRevision(){
    return (((spatialRevision*31+shadowPageVersion)*31+routeVersion)*31+sceneMountRevision);
  }

  function shaderWarmupOptions(){
    return {
      ...bloomOptions(),
      toneMapping:selectedToneMapping(),
      lutEnabled,
      taaActive:g4TaaTiltShift.wantsMsaaDisabled(),
      sample:clockSample??{hour:clock.hour,time:timeMode,weather},
      artProfileConfig:activeArtProfileConfig(),
    };
  }

  function shaderTargetSuffix(options){
    const hdr=Boolean(selectiveBloom.willUseHdrTarget?.(options));
    const shadowCascades=renderer.shadowMap?.enabled
      ?(sun.castShadow?1:0)+cascades.farLights.reduce((n,light)=>n+(light.castShadow?1:0),0)
      :0;
    const curve=hdr?'hdr':`direct:${options.toneMapping??selectedToneMapping()}:${options.lutEnabled?1:0}`;
    return `/${curve}/s${shadowCascades}`;
  }

  function compileMaterialVariant(mesh,material,side,variant,trackPending=false,warmupOptions=null,targetScene=scene){
    const options=warmupOptions??shaderWarmupOptions();
    const runCompile=()=>{
      if(compiledMaterials.get(material)?.has(variant))return false;
      const sample=Object.assign(Object.create(mesh),{material,children:[]});
      const previousSide=material.side;
      let pendingPromise=null;
      let compiledOk=false;
      try{
        material.side=side;
        if(typeof renderer.compileAsync==='function'&&renderer.extensions?.has?.('KHR_parallel_shader_compile')){
          pendingPromise=Promise.resolve(renderer.compileAsync(sample,camera,targetScene)).catch(()=>{
            compiledMaterials.get(material)?.delete(variant);
          });
          compiledOk=true;
        }else if(typeof renderer.compile==='function'){
          renderer.compile(sample,camera,targetScene);
          compiledOk=true;
        }
      }catch{
        compiledOk=false;
      }finally{material.side=previousSide;}
      if(!compiledOk)return false;
      if(!compiledMaterials.has(material))compiledMaterials.set(material,new Set());
      compiledMaterials.get(material).add(variant);
      if(trackPending&&pendingPromise){
        pendingWelcomeShaderCompiles.add(pendingPromise);
        void pendingPromise.finally(()=>{
          if(disposed)return;
          pendingWelcomeShaderCompiles.delete(pendingPromise);
        });
      }
      return true;
    };
    if(typeof selectiveBloom.withWarmupTarget==='function'){
      return selectiveBloom.withWarmupTarget({...options,material,scene:targetScene},runCompile);
    }
    return runCompile();
  }

  function warmSceneMaterialsParallel(warmupOptions=null){
    if(disposed||typeof renderer.compileAsync!=='function'||!renderer.extensions?.has?.('KHR_parallel_shader_compile'))return 0;
    const options=warmupOptions??shaderWarmupOptions();
    selectiveBloom.warmupScreenPasses?.(options);
    const targetSuffix=shaderTargetSuffix(options);
    const roots=farAtmosphere?.scene ? [scene,farAtmosphere.scene] : [scene];
    const seen=new Map();
    let submitted=0;
    const runAll=()=>{
      for(const root of roots){
        const isFarRoot=root===farAtmosphere?.scene;
        const stack=[root];
        while(stack.length){
          const node=stack.pop();
          if(!node||node.visible===false)continue;
          const renderable=(node.isMesh||node.isPoints||node.isLine||node.isSprite)&&node.geometry;
          if(renderable&&(isFarRoot||node.layers?.isEnabled?.(0))){
            for(const material of Array.isArray(node.material)?node.material:[node.material]){
              if(!material||material.visible===false)continue;
              const shape=materialVariantShape(node,material,root);
              const sides=material.transparent&&material.side===THREE.DoubleSide&&!material.forceSinglePass
                ?[THREE.BackSide,THREE.FrontSide]:[material.side];
              for(const side of sides){
                const variant=shape+'/'+side+targetSuffix;
                if(seen.get(material)?.has(variant)||compiledMaterials.get(material)?.has(variant))continue;
                if(!seen.has(material))seen.set(material,new Set());
                seen.get(material).add(variant);
                const sample=Object.assign(Object.create(node),{material,children:[]});
                const previousSide=material.side;
                let compiledOk=false;
                try{
                  material.side=side;
                  void Promise.resolve(renderer.compileAsync(sample,camera,root)).catch(()=>{
                    compiledMaterials.get(material)?.delete(variant);
                  });
                  compiledOk=true;
                }catch{
                  compiledOk=false;
                }finally{material.side=previousSide;}
                if(compiledOk){
                  if(!compiledMaterials.has(material))compiledMaterials.set(material,new Set());
                  compiledMaterials.get(material).add(variant);
                  submitted++;
                }
              }
            }
          }
          if(node.children?.length){
            for(let i=node.children.length-1;i>=0;i--)stack.push(node.children[i]);
          }
        }
      }
    };
    if(typeof selectiveBloom.withWarmupTarget==='function'){
      selectiveBloom.withWarmupTarget({...options,scene,sceneRevision:currentSceneRevision()},runAll);
    }else{
      runAll();
    }
    return submitted;
  }

  function materialVariantShape(node,material,targetScene=scene){
    return [material.version,node.type,Boolean(node.isInstancedMesh),Boolean(node.instanceColor),
      Object.keys(node.geometry.attributes).join(','),Object.keys(node.geometry.morphAttributes).join(','),
      node.receiveShadow,node.geometry.attributes.color?.itemSize,
      Boolean(material.envMap),Boolean(targetScene.environment),Boolean(targetScene.fog)].join('/');
  }

  function warmWelcomeShadowStage(nowMs){
    syncVenueFront();
    syncDealerships();
    syncRealtimeClock(nowMs);
    if(routeLine)routeLine.visible=!photoMode;
    if(deliveryPickupMarker)deliveryPickupMarker.visible=!photoMode&&Boolean(deliveryPickupMarkerTarget);
    prepareFrame(true);
    if(renderer.shadowMap?.enabled && typeof renderer.shadowMap.render==='function'){
      const shadowLights=[];
      scene.traverse(obj=>{
        if(obj.isLight && obj.visible && obj.castShadow) shadowLights.push(obj);
      });
      if(shadowLights.length){
        const prevNeedsUpdate=renderer.shadowMap.needsUpdate;
        renderer.shadowMap.needsUpdate=true;
        let shadowRendered=false;
        try{
          renderer.shadowMap.render(shadowLights,scene,camera);
          shadowRendered=true;
        }finally{
          if(shadowRendered){
            renderer.shadowMap.needsUpdate=false;
          }else{
            shadowDirty=true;
            renderer.shadowMap.needsUpdate=true;
          }
        }
        if(prevNeedsUpdate && shadowRendered) shadowDirty=false;
      }
    }
  }

  function warmWelcomePlanarStage(){
    const options=bloomOptions();
    const mobileWelcomeReflection=Boolean(welcomePreview&&mobile);
    const supportsFloatRender=Boolean(renderer.extensions?.has?.('EXT_color_buffer_float')||renderer.extensions?.has?.('EXT_color_buffer_half_float'));
    const reflections=!hdrReflectionsUnavailable&&!options.interior&&supportsFloatRender&&((reflectionTier(options.quality)&&!options.weak)||mobileWelcomeReflection);
    const river=reflections?riverVisibility(camera,entries.values(),renderOriginX,renderOriginZ):{coverage:0,waterY:0};
    riverReflection.prepare({...river,quality:reflections?options.quality:'low',mobileWelcome:mobileWelcomeReflection,originX:renderOriginX,originZ:renderOriginZ,sceneRevision:spatialRevision});
    const directPlanarReflection=Boolean(mobileWelcomeReflection&&reflections&&river.coverage>0&&(options.quality==='low'||options.weak||!renderer.extensions?.has?.('EXT_color_buffer_float')));
    if (reflections && river.coverage>0 && !directPlanarReflection) removePlanarPass??=selectiveBloom.addPass('afterScene',riverReflection.pass,'planarReflection');
    else if (removePlanarPass) {removePlanarPass();removePlanarPass=undefined;if(!directPlanarReflection)riverReflection.release();}
    const wet=cityWeather.roadWetness.wetness>0.05;
    const ssrAllowed=Boolean(qualityGovernor.getTierConfig(options.quality)?.ssr?.enabled);
    const ssr=screenReflections.prepare(options.quality,reflections&&ssrAllowed&&(wet||river.coverage>0));
    if (ssr && !removeSSRPass) {
      const removeTrace=selectiveBloom.addPass('beforeBloom',screenReflections.pass,'ssr');
      const removeComposite=selectiveBloom.addPass('afterBloom',screenReflections.compositePass,'ssrComposite');
      removeSSRPass=()=>{removeTrace();removeComposite();};
    }
    else if (!ssr && removeSSRPass) {removeSSRPass();removeSSRPass=undefined;}
    cityWeather.roadWetness.setScreenReflections(ssr && wet);
    cityWater.uniforms.uWaterSSR.value=Number(ssr && river.coverage>0);
    syncG4Environment(0);
    const taaActive=g4TaaTiltShift.wantsMsaaDisabled();
    selectiveBloom.setTaaActive(taaActive);
    if (typeof renderer.getDrawingBufferSize === 'function') {
      renderer.getDrawingBufferSize(g4DrawSize);
    } else if (typeof renderer.getSize === 'function') {
      renderer.getSize(g4DrawSize);
    } else {
      g4DrawSize.set(
        Math.max(1, Number(renderer.domElement?.width) || 1280),
        Math.max(1, Number(renderer.domElement?.height) || 720),
      );
    }
    if (reflections && river.coverage>0) {
      riverReflection.pass({renderer,scene,camera,resolution:g4DrawSize,force:true});
    }
  }

  function pumpWelcomeShaderWarmup(maxSubmit=mobile?3:6,nowMs=performance.now()){
    if(!renderer.compile || welcomePrewarmStage==='ready'){
      welcomePrewarmStage='ready';
      welcomeShadersReady=true;
      return true;
    }
    if(welcomeShaderWarmupStartedMs===null){
      welcomeShaderWarmupStartedMs=nowMs;
    }
    if(nowMs-welcomeShaderWarmupStartedMs>=WELCOME_SHADER_WARMUP_TIMEOUT_MS){
      welcomeShaderWarmupTimeoutReason=`timeout-${WELCOME_SHADER_WARMUP_TIMEOUT_MS}ms-stage-${welcomePrewarmStage}-pending-${pendingWelcomeShaderCompiles.size}`;
      welcomePrewarmStage='ready';
      welcomeShadersReady=true;
      return true;
    }
    if(welcomePrewarmStage==='materials'){
      try{
        if(!welcomeEnvWarmed){
          if(typeof lighting.warmEnvironmentStep==='function'){
            const done=lighting.warmEnvironmentStep();
            if(!done){
              welcomeShadersReady=false;
              return false;
            }
          }
          welcomeEnvWarmed=true;
          if(deferredEnvTimer!==null){
            clearTimeout(deferredEnvTimer);
            deferredEnvTimer=null;
          }
        }
        if(!welcomePrewarmPrepDone){
          welcomePrewarmPrepDone=true;
          syncRealtimeClock(nowMs);
          if(routeLine)routeLine.visible=!photoMode;
    if(deliveryPickupMarker)deliveryPickupMarker.visible=!photoMode&&Boolean(deliveryPickupMarkerTarget);
          prepareFrame(false);
          syncG4Environment(0);
        }
        const warmupOptions={...shaderWarmupOptions(),lutEnabled};
        const screenWarmupPromise=selectiveBloom.warmupScreenPasses?.(warmupOptions);
        if(screenWarmupPromise){
          pendingWelcomeShaderCompiles.add(screenWarmupPromise);
          void screenWarmupPromise.finally(()=>{
            if(disposed)return;
            pendingWelcomeShaderCompiles.delete(screenWarmupPromise);
          });
        }
        const targetSuffix=shaderTargetSuffix(warmupOptions);
        let submitted=0;
        let hasRemaining=false;
        const roots=farAtmosphere?.scene ? [scene,farAtmosphere.scene] : [scene];
        for(const root of roots){
          const isFarRoot=root===farAtmosphere?.scene;
          const stack=[root];
          while(stack.length){
            const node=stack.pop();
            if(!node||node.visible===false)continue;
            const renderable=(node.isMesh||node.isPoints||node.isLine||node.isSprite)&&node.geometry;
            if(renderable&&(isFarRoot||node.layers?.isEnabled?.(0))){
              for(const material of Array.isArray(node.material)?node.material:[node.material]){
                if(!material||material.visible===false)continue;
                const shape=materialVariantShape(node,material,root);
                const sides=material.transparent&&material.side===THREE.DoubleSide&&!material.forceSinglePass
                  ?[THREE.BackSide,THREE.FrontSide]:[material.side];
                for(const side of sides){
                  const variant=shape+'/'+side+targetSuffix;
                  if(compiledMaterials.get(material)?.has(variant))continue;
                  if(submitted<maxSubmit){
                    compileMaterialVariant(node,material,side,variant,true,warmupOptions,root);
                    submitted++;
                  }else{
                    hasRemaining=true;
                    break;
                  }
                }
                if(hasRemaining)break;
              }
              if(hasRemaining)break;
            }
            if(node.children?.length){
              for(let i=node.children.length-1;i>=0;i--)stack.push(node.children[i]);
            }
          }
          if(hasRemaining)break;
        }
        if(submitted===0&&!hasRemaining&&pendingWelcomeShaderCompiles.size===0){
          welcomePrewarmStage='shadow';
        }
      }catch{
        welcomePrewarmFallbackReason='materials-error';
        pendingWelcomeShaderCompiles.clear();
        welcomePrewarmStage='shadow';
      }
      welcomeShadersReady=false;
      return false;
    }
    if(welcomePrewarmStage==='shadow'){
      try{
        warmWelcomeShadowStage(nowMs);
      }catch{
        welcomePrewarmFallbackReason='shadow-error';
        shadowDirty=true;
        if(renderer.shadowMap)renderer.shadowMap.needsUpdate=true;
      }
      welcomePrewarmStage='planar';
      welcomeShadersReady=false;
      return false;
    }
    if(welcomePrewarmStage==='planar'){
      try{
        warmWelcomePlanarStage();
      }catch{
        welcomePrewarmFallbackReason='planar-error';
      }
      welcomePrewarmStage='post';
      welcomeShadersReady=false;
      return false;
    }
    if(welcomePrewarmStage==='post'){
      let postDone=true;
      try{
        const options=bloomOptions();
        postDone=selectiveBloom.warmupPostPassesStep?.(scene,camera,{
          ...options,
          toneMapping:selectedToneMapping(),
          lutEnabled,
          taaActive:g4TaaTiltShift.wantsMsaaDisabled(),
          sample:clockSample??{hour:clock.hour,time:timeMode,weather},
          artProfileConfig:activeArtProfileConfig(),
          skipPlanarReflection:true,
        },2) ?? true;
      }catch{
        welcomePrewarmFallbackReason='post-error';
        postDone=true;
      }
      if(postDone){
        welcomePrewarmStage='ready';
        welcomeShadersReady=true;
      }else{
        welcomeShadersReady=false;
      }
      return false;
    }
    welcomePrewarmStage='ready';
    welcomeShadersReady=true;
    return true;
  }

  function queueMeshPrograms(mesh,queueUpload,seen){
    if(!renderer.compile)return;
    const warmupOptions=shaderWarmupOptions();
    const targetSuffix=shaderTargetSuffix(warmupOptions);
    for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
      if(!material||material.visible===false)continue;
      const shape=materialVariantShape(mesh,material);
      const sides=material.transparent&&material.side===THREE.DoubleSide&&!material.forceSinglePass
        ?[THREE.BackSide,THREE.FrontSide]:[material.side];
      for(const side of sides){
        const variant=shape+'/'+side+targetSuffix;
        if(seen.get(material)?.has(variant)||compiledMaterials.get(material)?.has(variant))continue;
        if(!seen.has(material))seen.set(material,new Set());
        seen.get(material).add(variant);
        queueUpload({materialVariants:1,upload(){
          compileMaterialVariant(mesh,material,side,variant,Boolean(welcomePreview&&!welcomeCoverRevealed));
        }});
      }
    }
  }

  function* prepareDetachedChunk(entry,trackResource,queueUpload){
    const local=createPlaceBindings(),records=entry.preparedBindings=new Set();
    const bindings={
      register(...args){records.add(local.register(...args));},
      registerSpace(surface,owner){
        const binding=surfacePlaceBinding(surface);
        if(!binding?.objectId)return;
        local.registerSpace(surface,owner);
        records.add(local.get(binding.objectId));
      },
    };
    for(const mount of entry.pendingMounts){mount(bindings);yield;}
    entry.pendingMounts=null;
    entry.heritageRoots=[];
    const bounds=new THREE.Box3();
    for(const node of sceneNodes(entry.group)){
      node.updateWorldMatrix(false,false);
      node.matrixAutoUpdate=false;
      if(node.geometry){
        const target=node.boundingBox!==undefined?node:node.geometry;
        if(!target.boundingBox)target.computeBoundingBox();
        entry.worldBounds.union(bounds.copy(target.boundingBox).applyMatrix4(node.matrixWorld));
      }
      if(node.userData.heritage)entry.heritageRoots.push(node);
      if(node.userData.sourceComponent)bindings.register(node.userData.sourceComponent,node,{owner:entry.key});
      if(scenicStaticBatching&&node.isGroup)yield* batchDetachedGroup(node);
      yield;
    }
    if(renderPagesEnabled)yield* prepareStaticShell(entry,true);
    const visit=chunkResourceVisitor(entry,trackResource);
    const seenMaterials=new Map();
    for(const node of sceneNodes(entry.group)){
      visit(node);
      if(node.geometry){
        if(canopyFoliage&&node.geometry.hasAttribute('instanceCrown'))canopyFoliage.apply(node.material);
        heightRiverFog.attach({traverse:fn=>fn(node)});
      }
      yield;
    }
    for(const node of sceneNodes(entry.group,true)){
      queueMeshUpload(node,queueUpload,seenMaterials);
      yield;
    }
    if(trimFoggedHistory||mobile)entry.geometryBytes=chunkGeometryBytes(entry.group,entry.cameraOccluders);
  }

  function* batchDetachedGroup(group){
    const children=group.children, count=children.length;
    const drawSize=node=>node.geometry?.index?.count??node.geometry?.attributes.position?.count??0;
    let batch=[],vertices=0;
    function flush(){
      if(!vertices)return;
      // Only the detached group's original siblings participate. The batching
      // utility keeps their parent identity, local transforms and query meshes.
      const length=batch.length;
      group.children=batch;
      try{
        batchScenicStaticMeshes({traverse:visit=>visit(group)},{includeRetailDetails:streamingRenderDetails});
      }finally{
        group.children=children;
        for(let i=length;i<batch.length;i++)children.push(batch[i]);
      }
    }
    for(let i=0;i<count;i++){
      const child=children[i];
      const flatten=streamingRenderDetails&&child.isGroup&&
        (child.userData.plantingBed||group.userData.retailFrontage&&child.userData.floorAnchor);
      const cost=flatten?child.children.reduce((sum,node)=>sum+drawSize(node),0):drawSize(child);
      if(vertices+cost>8192||batch.length>=128){
        flush();batch=[];vertices=0;
        yield;
      }
      if(cost<=8192){batch.push(child);vertices+=cost;}
    }
    flush();
  }

  function prepareChunkPublication({staged,trackResource,queueUpload,now,sliceDeadline}){
    if(isStaleScenicChunk(staged.entry)){
      throw new DOMException('Scenic compounds changed before upload','AbortError');
    }
    if(!staged.preparationDone){
      const deadline=chunkSliceDeadline(staged.entry,now,sliceDeadline);
      staged.preparation??=prepareDetachedChunk(staged.entry,trackResource,queueUpload);
      do{
        if(staged.preparation.next().done){
          staged.preparation=null;
          staged.preparationDone=true;
          break;
        }
      }while(now()<deadline);
      if(!staged.preparationDone)return 'continue';
    }
    return 'done';
  }

  function publishChunk(key,entry,trackResource){
    const publishStart=performance.now();
    const previousEntry=entries.get(key);
    const previousGrading=gradingModels.get(key);
    const isIdleForSecondary=()=>welcomePreview||((moveVelocity.x*moveVelocity.x+moveVelocity.z*moveVelocity.z)<0.04&&!autoWalk);
    const scheduleSecondaryMount=(label,fn,{deferWhileMoving=false,priority='visible'}={})=>{
      if(!frameScheduler){
        fn();
        return;
      }
      const taskId=`publish-mount:${key}:${label}`;
      frameScheduler.cancelTask(taskId);
      frameScheduler.enqueueTask({
        id:taskId,
        stage:'chunks',
        priority,
        kind:`chunk-mount:${label}`,
        estimatedMs:0.5,
        ...(deferWhileMoving?{runnable:isIdleForSecondary}:{}),
        step(){
          if(disposed||entries.get(key)!==entry)return 'done';
          fn();
          return 'done';
        },
      });
    };
    try{
      if(entry.preparedBindings){
        if(entry.siteGrading.fields.length){gradingModels.set(key,entry.siteGrading);gradingRevision++;}
        for(const record of entry.preparedBindings){
          const shared=placeBindings.ensure(record);
          for(const source of record.sources)placeBindings.ensure({objectId:record.objectId,source});
          for(const [id,value] of record.roots)shared.roots.set(id,value);
          for(const [id,value] of record.spaces)shared.spaces.set(id,value);
        }
      }else freezeStaticGroup(entry.group);
      entries.set(key,entry);
      buildingDirectory.indexChunk(key,entry.buildings);
      const chunkWaterBounds=extractChunkWaterBounds(entry);
      if(chunkWaterBounds)atmosphereController.setChunkWaterBounds(key,chunkWaterBounds);
      else atmosphereController.removeChunkWaterBounds(key);
      spatialRevision++;invalidateCorridorsNear(entry);walkingGraphCache=null;lightEmittersDirty=true;shadowDirty=true;
      worldRoot.add(entry.group);
      freezeStaticGroup(entry.group);
      registerSceneSources(entry);
      entry.publishGroundReadyMs=Number((performance.now()-publishStart).toFixed(2));
      const finalizeVisualExtras=()=>{
        if(!entry.preparedBindings&&scenicStaticBatching){
          if(streamingRenderDetails)batchScenicStaticMeshes(entry.group,{includeRetailDetails:true});
          else batchScenicStaticMeshes(entry.group);
        }
        if(renderPagesEnabled){
          if(!entry.showPages){
            entry.group.updateWorldMatrix(true,true);
            for(const _ of prepareStaticShell(entry)){}
          }
          showStaticShell(entry);
        }
        heightRiverFog.observeWater(entry.water);
        if (!entry.preparedBindings&&canopyFoliage) entry.group.traverse(({ geometry, material }) => {
          if (geometry?.hasAttribute('instanceCrown')) canopyFoliage.apply(material);
        });
        if(!entry.preparedBindings)heightRiverFog.attach(entry.group);
      };
      if(frameScheduler&&!entry.preparedBindings){
        scheduleSecondaryMount('visual-extras',finalizeVisualExtras,{priority:'visible'});
      }else{
        finalizeVisualExtras();
      }
      if(!entry.welcomeLite){
        bvhSceneSeeded=false;bvhSeedQueue=null;
        scheduleSecondaryMount('npcs',()=>{
          spawnNpcs(entry);
        });
        const contacts=[...entry.staticContacts,...entry.streetscape.treeContacts];
        scheduleSecondaryMount('contact-shadows',()=>{
          contactShadows.register(key,entry.group,contacts);
        });
        if(trafficEnabled){
          const tRoads=entry.trafficRoads,tSignals=streetPresence?entry.streetscape.eyeLevel.signals:[];
          scheduleSecondaryMount('traffic',()=>{
            traffic.register(key,tRoads,tSignals);
          });
        }
      }
      if(!entry.preparedBindings&&(mobile||entry.pageSourceGeometries?.size))entry.group.traverse(chunkResourceVisitor(entry));
      entry.preparedBindings=null;
      entry.heritageRoots=null;
      if(!entry.welcomeLite&&entry.streetCorners?.length&&streetCorners&&!entry.streetCornersMounted){
        entry.streetCornersMounted=true;
        const corners=entry.streetCorners;
        scheduleSecondaryMount('street-corners',()=>{
          streetCorners.mount(entry,corners);
        });
      }
      if(!entry.welcomeLite&&entry.r8SquareSource){
        const r8Source=entry.r8SquareSource;
        entry.r8SquareSource=null;
        scheduleSecondaryMount('square-foreground',()=>{
          squareForegroundKit.mountChunk(entry,r8Source,sampleTerrain);
        });
      }
      if(frameScheduler&&typeof artLayerHost.onChunkLoadedSteps==='function'){
        const taskId=`publish-mount:${key}:art-layer`;
        frameScheduler.cancelTask(taskId);
        let artIter=null;
        frameScheduler.enqueueTask({
          id:taskId,
          stage:'chunks',
          priority:'visible',
          kind:'chunk-mount:art-layer',
          estimatedMs:2.0,
          step(){
            if(disposed||entries.get(key)!==entry)return 'done';
            artIter??=artLayerHost.onChunkLoadedSteps({ key, entry });
            return artIter.next().done?'done':'continue';
          },
        });
      }else{
        scheduleSecondaryMount('art-layer',()=>{
          artLayerHost.onChunkLoaded({ key, entry });
        });
      }
      if(previousEntry&&previousEntry!==entry){
        detachChunk(previousEntry);
      }
    }catch(error){
      if(gradingModels.get(key)!==previousGrading){
        if(previousGrading)gradingModels.set(key,previousGrading);else gradingModels.delete(key);
        gradingRevision++;
      }
      if(!trackResource){
        if(entries.get(key)===entry)releaseChunk(entry);else discardChunkBuild(entry);
      }
      throw error;
    }
    const publishMs=performance.now()-publishStart;
    if(entry.phaseMaxMs&&publishMs>(entry.phaseMaxMs.publish??0))entry.phaseMaxMs.publish=publishMs;
    if(trimFoggedHistory||mobile){
      entry.geometryBytes??=chunkGeometryBytes(entry.group,entry.cameraOccluders);
      residentGeometryBytes+=entry.geometryBytes;
    }
    if(!(welcomePreview&&canUseWelcomeDirector())||entries.has(WELCOME_DIRECTOR_CONFIG.requiredChunk)){
      for(const owner of new Set((entry.heritageSites??[]).map(s=>s.owner))){
        if(owner&&owner!==key)void loadChunkKey(owner);
      }
    }
    failed.delete(key);
    if(key===welcomeDirectorConfig.mobileSkylineChunk){
      mobileWelcomeSkylineState.status='loaded';
      mobileWelcomeSkylineState.attempts=0;
      mobileWelcomeSkylineState.nextRetryAt=0;
    }
    if(welcomePreview&&canUseWelcomeDirector()){
      syncWelcomeDirectorReadiness();
      if(key===WELCOME_DIRECTOR_CONFIG.requiredChunk){
        requestNeighborhood();
      }
    }
  }

  function spawnNpcs(entry) {
    if(!Number.isFinite(player.y)||entry.npcBuild)return;
    const build=buildNpcs(entry);
    if(!frameScheduler){
      for(const _ of build){}
      return;
    }
    entry.npcBuild=build;
    frameScheduler.enqueueTask({id:entry,kind:'actors',priority:'visible',estimatedMs:.25,
      onCancel(){build.return();entry.npcBuild=null;},
      step({now,deadline}){
        const end=Math.min(deadline,now()+.5);
        do{
          if(build.next().done){entry.npcBuild=null;return 'done';}
        }while(now()<end);
        return 'continue';
      },
    });
  }

  function* buildNpcs(entry) {
    if(!Number.isFinite(player.y))return;
    const anchor=player;
    for(const npc of storyCast){
      yield;
      const {x,y,z,spaceId,bind,source}=npc.anchor;
      const id=namedNpcStoryKey(npc.id);
      if(keyAt(x,z)!==entry.key||Math.hypot(x-anchor.x,z-anchor.z)>250)continue;
      if(!hasNpcSpawnSlot(npcs.length,0,{named:true})||npcs.some(n=>npcId(n)===id))continue;
      const support=standingSupport({x,y,z,bind});
      if(!support||(spaceId&&authoredSurface(x,z,support.y)?.spaceId!==spaceId))continue;
      if(Math.abs(anchor.y-support.y)<ACTOR_BODY.height&&Math.hypot(anchor.x-x,anchor.z-z)<1)continue;
      const citizen=citizens.get(id)??createCitizenState(id);
      citizen.activity.kind='idle';
      const person=makeBlockPerson(true,npc.shirt,citizen.profile.seed,{surfaces,appearance:citizen.profile.appearance});
      const parts=[];
      person.root.traverse(o=>{if(o.isMesh){parts.push(o);o.visible=false;}});
      person.root.position.set(x,support.y,z);
      freezeNpcRootMatrix(person.root);
      npcRigPool.add(person.root);citizens.set(id,citizen);
      registerNpc({...person,parts,citizen,namedNpc:npc,entryKey:entry.key,roadId:source,road:{},path:[],
        pathDistance:0,direction:1,speed:0,locomotion:'idle',name:npc.name.zh});
    }
    const namedCount=npcs.filter(npc=>npc.namedNpc).length;
    const forwardX=Math.sin(anchor.yaw),forwardZ=-Math.cos(anchor.yaw);
    const roads=[...(entry.pedestrianPaths||[]),...entry.roads];
    const nearby=[];
    const waterBoxes=(entry.water||[]).map(wb=>{
      const pts=wb?.polygon;if(!Array.isArray(pts)||!pts.length)return null;
      let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
      for(const pt of pts){
        const px=Array.isArray(pt)?pt[0]:pt.x,pz=Array.isArray(pt)?pt[1]:pt.z;
        if(px<minX)minX=px;if(px>maxX)maxX=px;if(pz<minZ)minZ=pz;if(pz>maxZ)maxZ=pz;
      }
      return {minX,maxX,minZ,maxZ};
    }).filter(Boolean);
    const shopAnchors=[
      ...VENUES.map(v=>v?.door).filter(d=>d&&Number.isFinite(d.x)&&Number.isFinite(d.z)),
      ...(streetLife.findNearbyStreetLife(anchor.x,anchor.z,180)||[]),
    ];
    for(const road of roads){
      if(!road.areaSpine&&road.walkable!==false&&!/motorway|trunk|construction|proposed/.test(road.kind||'')){
        let near=Infinity,nearPt=null;
        for(const p of road.points){
          const d=Math.hypot(p.x-anchor.x,p.z-anchor.z);
          if(d<near){near=d;nearPt=p;}
        }
        if(near<250&&nearPt){
          const dx=nearPt.x-anchor.x,dz=nearPt.z-anchor.z;
          const visibleCorner=(dx*forwardX+dz*forwardZ)>0&&near>=10&&near<=85&&nearViewCone(dx,dz,forwardX,forwardZ,85,.65);
          const nearShop=shopAnchors.some(s=>Math.hypot(nearPt.x-s.x,nearPt.z-s.z)<=30);
          const nearRiver=waterBoxes.some(b=>{
            const wx=nearPt.x<b.minX?b.minX-nearPt.x:nearPt.x>b.maxX?nearPt.x-b.maxX:0;
            const wz=nearPt.z<b.minZ?b.minZ-nearPt.z:nearPt.z>b.maxZ?nearPt.z-b.maxZ:0;
            return wx*wx+wz*wz<=45*45;
          });
          const priorityScore=(road.authored?40:0)+(visibleCorner?28:0)+(nearShop?22:0)+(nearRiver?18:0)-near*0.25;
          nearby.push({road,near,priorityScore,nearShop,nearRiver,visibleCorner});
        }
      }
      yield;
    }
    nearby.sort((a,b)=>b.priorityScore-a.priorityScore||a.near-b.near);
    let anchorForwardPlaced=0;
    for(const {road:sourceRoad,nearShop,nearRiver,visibleCorner}of nearby){
      const spaceId=wuyiTransitRoomForPath(sourceRoad)?.id??sourceRoad.spaceId;
      if(!hasNpcSpawnSlot(npcs.length,namedCount))break;
      if(!hasNpcSpawnSlot(npcs.length,namedCount,{spaceId}))continue;
      const road=pedestrianExecution(entry,sourceRoad);if(!road)continue;
      const corridor=corridorFor(road);
      const copies=road.authored?3:Math.max(1,road.crossSection?.bands.filter(b=>b.role==='sidewalk').length??0);
      const routeSignature=JSON.stringify({kind:road.kind,width:road.width,points:road.points,frames:road.frames,bands:road.crossSection?.bands});
      for(let copy=0;copy<copies;copy++){
        yield;
        const id=`${entry.key}:${road.id}:${copy}`;
        if(!hasNpcSpawnSlot(npcs.length,namedCount))break;
        if(npcs.some(n=>npcId(n)===id))continue;
        if(road.points.length<2)continue;
        const citizen=citizens.get(id)??createCitizenState(id);
        const cached=citizen.travel?.routeSignature===routeSignature?citizen.travel:null;
        let best=Infinity,along=0,startDistance=0;
        for(let i=1;i<road.points.length;i++){const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz),t=clamp(((anchor.x-a.x)*dx+(anchor.z-a.z)*dz)/(len*len||1),0,1),d=Math.hypot(a.x+dx*t-anchor.x,a.z+dz*t-anchor.z);if(d<best){best=d;startDistance=along+t*len;}along+=len;}
        const index=npcs.length;
        // Distribute along the actual path rather than clustering every path at its nearest point.
        if(along<ACTOR_BODY.radius*2)continue;
        const companion=streetPresence&&copy===1&&road.authored?npcs.find(n=>n.entryKey===entry.key&&n.roadId===road.id&&n.copy===0):null;
        const pairedStation=companion?.pathWidth>=3.8?companion.pathDistance-companion.direction*.7:null;
        const isAnchorChunk=entry.key===keyAt(anchor.x,anchor.z);
        const rawOffsets=isAnchorChunk?[16,22,28,-22,30+index%5*11,-30-index%4*13,60,-60]:[30+index%5*11,-30-index%4*13,60,-60];
        const candidates=cached?[clamp(cached.distance,ACTOR_BODY.radius,along-ACTOR_BODY.radius)]:rawOffsets.map(delta=>clamp(startDistance+delta,ACTOR_BODY.radius,along-ACTOR_BODY.radius));
        if(pairedStation>ACTOR_BODY.radius&&pairedStation<along-ACTOR_BODY.radius&&!cached)candidates.unshift(pairedStation);
        let spawnDistance=null,spawnPoint=null,spawnLayout=null,paired=false,spawnInForwardVisible=false;
        for(const distance of candidates){
          const layout=corridor?corridor.layout(distance,copy,cached?.lane):npcPathLayout(road,copy);if(!layout.usable)continue;
          const pairing=distance===pairedStation&&layout.pathWidth>=3.8;
          const companionLane=companion?.currentLane??0;
          const pairLane=companionLane+(companionLane+1.25<=layout.maxLane?1.25:-1.25);
          const initialLane=cached?clamp(cached.lane,layout.minLane,layout.maxLane):pairing?clamp(pairLane,layout.minLane,layout.maxLane):layout.laneOffset;
          if(corridor&&!corridor.allows(distance,initialLane))continue;
          const at=roadStation(road.points,road.frames,distance),x=at.x+at.nx*initialLane,z=at.z+at.nz*initialLane;
          const spawnEntry=findEntry(x,z),spawnY=walkingSurface(spawnEntry,x,z,cached?.position.y??at.y);if(!spawnEntry||spawnY==null||!standingSupport({x,y:spawnY,z},{resolvedY:spawnY}))continue;
          // A source road may run underneath its authored public deck. Keep
          // the remaining native route, but let the real deck own population
          // at its covered stations instead of spawning both route families.
          const spawnSupport=authoredSurface(x,z,spawnY);
          if(!road.authored&&spawnSupport?.public!==false&&spawnSupport?.kind==='elevated-walkway')continue;
          const separation=cached?ACTOR_BODY.radius*2+ACTOR_BODY.gap+.001:2.5;
          const dx=x-anchor.x,dz=z-anchor.z,distSq=dx*dx+dz*dz;
          const sameLevel=Math.abs(spawnY-anchor.y)<ACTOR_BODY.height;
          if(isAnchorChunk){
            if(sameLevel&&distSq<6*6)continue;
          }else if(sameLevel&&(distSq<16*16||nearViewCone(dx,dz,forwardX,forwardZ,24,.75)))continue;
          // Prevent local crowding around corners, storefronts, and narrow paths.
          let localClusterCount=0;
          let tooClose=false;
          for(const n of npcs){
            if(Math.abs(n.root.position.y-spawnY)>=ACTOR_BODY.height)continue;
            const nd=Math.hypot(n.root.position.x-x,n.root.position.z-z);
            if(nd<(pairing&&n===companion?1.2:separation)){tooClose=true;break;}
            if(nd<6.5)localClusterCount++;
          }
          if(tooClose||localClusterCount>=3)continue;
          const nextLayout={...layout,laneOffset:cached?.preferredLane??(pairing?initialLane:layout.laneOffset),initialLane};
          const inForwardVisible=isAnchorChunk&&!cached&&sameLevel&&distSq>=12*12&&distSq<=32*32&&(dx*forwardX+dz*forwardZ)>0&&nearViewCone(dx,dz,forwardX,forwardZ,32,.6);
          if(inForwardVisible){
            spawnDistance=distance;spawnPoint={x,z,y:spawnY};spawnLayout=nextLayout;paired=pairing;spawnInForwardVisible=true;break;
          }
          if(spawnDistance===null){
            spawnDistance=distance;spawnPoint={x,z,y:spawnY};spawnLayout=nextLayout;paired=pairing;
            if(!isAnchorChunk||anchorForwardPlaced>=2)break;
          }
        }
        if(spawnDistance===null)continue;
        if(!cached&&(nearShop||nearRiver||visibleCorner)&&(citizen.profile.seed%3===0)){
          citizen.activity={kind:'idle',remaining:4+(citizen.profile.seed%5),timer:0};
        }
        const {laneOffset,pathWidth,minLane,maxLane,initialLane}=spawnLayout;
        const {seed,shirt,name,speed,appearance}=citizen.profile;
        const person=makeBlockPerson(true,shirt,seed,{surfaces,appearance:citizenAppearance(seed,{bag:appearance.bag,outerwear:appearance.outerwear,
          umbrellaColor:appearance.umbrellaColor,nightGlow:appearance.nightGlow})});
        const parts=[];person.root.traverse(o=>{if(o.isMesh){parts.push(o);o.visible=false;}});
        person.root.position.set(spawnPoint.x,spawnPoint.y,spawnPoint.z);
        person.root.rotation.y=cached?.heading??0;
        freezeNpcRootMatrix(person.root);
        npcRigPool.add(person.root);
        citizens.set(id,citizen);
        if(paired)companion.companionId=id;
        const companionId=paired?npcId(companion):cached?.companionId??null;
        registerNpc({...person,parts,citizen,companionId,routeSignature,entryKey:entry.key,roadId:road.id,road,copy,path:road.points,pathFrames:road.frames,pathWidth,minLane,maxLane,pathDistance:spawnDistance,laneOffset,currentLane:initialLane,direction:cached?.direction??(paired?companion.direction:seed%2?1:-1),speed,behavior:citizenActivity(citizen).kind,phase:citizen.phase,gaitPhase:cached?.gaitPhase??0,name});
        if(isAnchorChunk&&spawnInForwardVisible)anchorForwardPlaced++;
      }
    }
    updateNpcs(0,false,undefined,false);
  }

  function citizenTravel(npc){return{routeSignature:npc.routeSignature,distance:npc.pathDistance,direction:npc.direction,lane:npc.currentLane??npc.laneOffset,preferredLane:npc.laneOffset,companionId:npc.companionId??null,gaitPhase:npc.gaitPhase??0,heading:npc.root.rotation.y,position:{x:npc.root.position.x,y:npc.root.position.y,z:npc.root.position.z}};}
  function parkNpc(index){
    const npc=npcs[index],id=npcId(npc);npc.citizen.travel=citizenTravel(npc);
    unindexNpc(npc);
    releaseCitizenActivity(npc.citizen,'conversation');releaseCitizenActivity(npc.citizen,'photo');
    if(activeConversation===id)activeConversation=null;
    if(photoOptions.companionId===id)photoOptions.companionId=null;
    npcRigPool.remove(npc.root);disposeTree(npc.root);npcs.splice(index,1);peopleDirty=true;
  }
  function citizenSnapshot(id){
    const citizen=citizens.get(id);if(!citizen)return null;
    const npc=npcs.find(n=>npcId(n)===id);
    return{...structuredClone(citizen),active:Boolean(npc),travel:npc?citizenTravel(npc):structuredClone(citizen.travel)};
  }

  function releaseChunk(entry){
    if(frameScheduler){
      void inflight.retire(entry.key).catch(()=>{});
    }else detachChunk(entry);
  }

  function detachChunk(entry){
    const isCurrent=entries.get(entry.key)===entry;
    frameScheduler?.cancelTask(entry);
    if(isCurrent){
      if(streetSeat?.chunkKey===entry.key||streetSpot&&keyAt(streetSpot.x,streetSpot.z)===entry.key)exitStreetPlay();
      else if(fishingCast&&keyAt(fishingCast.water.x,fishingCast.water.z)===entry.key)cancelFishing();
      seats.releaseChunk(entry.key);
      streetToys.releaseChunk(entry.key);
      streetLife.releaseChunk(entry.key);
      emotePisBridge.unmountChunkTransit(entry.key);
      pendingStreetCornerChunks.delete(entry);
      entry.streetCornersMounted=false;
      streetCorners?.release(entry);
      if (!disposed) artLayerHost.onChunkDisposed(entry.key);
      traffic.unregister(entry.key);
      contactShadows.unregister(entry.key);
    }else{
      pendingStreetCornerChunks.delete(entry);
      entry.streetCornersMounted=false;
    }
    renderPages.removeOwner(entry);
    if(!frameScheduler)renderPages.commitDirtyPages();
    if(isCurrent)independentShells.delete(entry.key);
    let pagesReleased=false;
    renderPages.afterLastPage(entry,()=>{
      for(const geometry of entry.pooledGeometries??[])resourcePool.release('geometry',geometry.uuid,{owner:entry});
      if(entry.pooledGeometries?.size)queuePoolEvictions();
      entry.pooledGeometries?.clear();
      entry.pageSourceGeometries?.clear();
      entry.renderPageItems=null;
      entry.separateCasters=null;
      entry.showPages=null;
      pagesReleased=true;
    });
    residentGeometryBytes-=entry.geometryBytes??0;
    if(isCurrent){
      ownedTextureBytes.delete(entry.key);
      entries.delete(entry.key);if(entry.key===spawnCameraWarmupKey)cancelSpawnCameraWarmup();atmosphereController.removeChunkWaterBounds(entry.key);spatialRevision++;invalidateCorridorsNear(entry);walkingGraphCache=null;lightEmittersDirty=true;shadowDirty=true;
      if(gradingModels.get(entry.key)===entry.siteGrading){gradingModels.delete(entry.key);gradingRevision++;}
      if(entry.key===welcomeDirectorConfig.mobileSkylineChunk&&!disposed&&mobileWelcomeSkylineState.status==='loaded'){
        mobileWelcomeSkylineState.status='idle';
        mobileWelcomeSkylineState.nextRetryAt=0;
      }
      metroNightGlowUpdaters.delete(entry.key);
    }
    disposePreMergeWalkSurfaces(entry);
    entry.ambienceRegions?.dispose();entry.walkSurfaceIndex?.dispose();
    if(isCurrent){
      buildingDirectory.evictChunk(entry.key);exteriorResolver?.evictChunk?.(entry.key);heightEvidenceResolver?.evictChunk?.(entry.key);placeBindings.release(entry.key);wuyiKit.releaseEntry(entry);sourceModelKit.releaseEntry(entry);nonGeoPropKit.releaseEntry(entry);
    }
    squareForegroundKit.releaseEntry(entry);
    disposeChunkOsmSigns(entry);
    entry.r8SquareSource=null;
    worldRoot.remove(entry.group);
    if(!frameScheduler||!entry.pipelineResources)disposeTree(entry.group,(_kind,id,release)=>{
      if(!entry.pipelineResources?.has(id)&&!entry.pooledGeometries?.has(id))release();
    });
    entry.facadeRelief=null;
    entry.neonTrim=null;
    entry.furnitureIndex=null;entry.furniture.length=0;entry.streetscape=null;
    entry.retailRenderLevels?.splice(0);
    entry.cameraOccluders?.splice(0);
    entry.group.clear();
    entry.pipelineResources?.clear();entry.pipelineResources=null;
    entry.siteGrading?.clearSamples();
    entry.roads.length=0;entry.water.length=0;entry.buildings.length=0;entry.surfaceEvidence.length=0;
    entry.buildingBases?.clear?.();entry.buildingBases=null;
    entry.staticContacts=null;entry.trafficRoads=null;entry.dryGroundRegions=null;entry.waterIndex=null;
    entry.groundCover=null;entry.groundOpenings=null;entry.heritageSites=null;
    entry.heritageRoots=null;entry.elevatedPublicAreas=null;entry.refinedLandmarks=null;
    entry.streetCorners=null;entry.ownedTextures?.clear?.();
    if(isCurrent)for(let i=npcs.length-1;i>=0;i--)if(npcs[i].entryKey===entry.key)parkNpc(i);
    return ()=>pagesReleased;
  }

  let lastChunkLodSyncAt=-Infinity,lastChunkLodX=NaN,lastChunkLodZ=NaN,lastChunkLodRevision=-1,lastChunkLodQuality='';
  function syncChunkVisibility() {
    const fog = scene.fog;
    const hasLinearFog = fog?.isFog && Number.isFinite(fog.far);
    const cull = fogCullHistoryChunks && hasLinearFog;
    const limit = hasLinearFog ? fog.far + fogCullMargin : Infinity;
    const fullFar = QUALITY_PRESETS[qualityMode].cameraFar;
    const far = qualityMode === 'low' ? Math.min(fullFar, limit) : fullFar;
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    const x=camera.position.x+renderOriginX,y=camera.position.y,z=camera.position.z+renderOriginZ;
    const hlodBudget = qualityGovernor.getTierConfig();
    const shadowCullRadiusByTier = { ultra: 640, high: 580, medium: 540, low: 450 };
    const farShadowCutoff = (isModernArtProfile(activeArtProfileConfig().profileId) && hlodBudget?.hlodEnabled)
      ? (shadowCullRadiusByTier[hlodBudget.tier] ?? 540)
      : Infinity;
    const reliefNightWeight=clockSample?.glow.facade??({day:0,sunset:.48,night:1}[timeMode]??0);
    const nightWeightChanged=reliefNightWeight!==lastFacadeReliefNightWeight;
    if(nightWeightChanged){
      lastFacadeReliefNightWeight=reliefNightWeight;
      for(const entry of entries.values()) entry.facadeRelief?.setNightWeight?.(reliefNightWeight);
    }
    const lodNow=performance.now();
    const lodMoved=!Number.isFinite(lastChunkLodX)||(x-lastChunkLodX)*(x-lastChunkLodX)+(z-lastChunkLodZ)*(z-lastChunkLodZ)>=2.25;
    const runLodSync=nightWeightChanged||lodMoved||lastChunkLodRevision!==spatialRevision||lastChunkLodQuality!==qualityMode||(lodNow-lastChunkLodSyncAt)>=150;
    if(runLodSync){
      lastChunkLodSyncAt=lodNow;lastChunkLodX=x;lastChunkLodZ=z;lastChunkLodRevision=spatialRevision;lastChunkLodQuality=qualityMode;
      const neonHour=clockSample?.hour??clock.hour;
      const neonReducedMotion=Boolean(visualDetails.reducedMotion||motionPreference?.matches);
      const neonGlow=reliefNightWeight>0?facadeGlowCurrent:0;
      const wuyiDist = Math.hypot(x - wuyiStart.x, z - wuyiStart.z);
      squareForegroundKit.syncVisibility(x, z);
      for(const entry of entries.values()){
        if (entry.wuyiGroup) {
          const shouldShowWuyi = welcomePreview ? true : (entry.wuyiGroup.visible ? wuyiDist <= 565 : wuyiDist <= 535);
          if (entry.wuyiGroup.visible !== shouldShowWuyi) {
            entry.wuyiGroup.visible = shouldShowWuyi;
            shadowDirty = true;
          }
        }
        if(cityBuildingKit.syncRelief(entry.facadeRelief,x,z))shadowDirty=true;
        entry.neonTrim?.sync(x,z,qualityMode,neonGlow,{hour:neonHour});
        entry.neonTrim?.updateRhythm?.(stepClock,{hour:neonHour,reducedMotion:neonReducedMotion});
        if (Number.isFinite(farShadowCutoff) && entry.group?.visible && entry.worldBounds && !entry.worldBounds.isEmpty()) {
          const dx = x < entry.originX ? entry.originX - x : x > entry.originX + size ? x - (entry.originX + size) : 0;
          const dz = z < entry.originZ ? entry.originZ - z : z > entry.originZ + size ? z - (entry.originZ + size) : 0;
          const chunkDist = Math.hypot(dx, dz);
          const shouldCastFar = chunkDist <= farShadowCutoff;
          if (entry._farShadowAllowed !== shouldCastFar) {
            entry._farShadowAllowed = shouldCastFar;
            entry.group.traverse((obj) => {
              if (!obj.isMesh || obj.userData.facadeRelief) return;
              if (obj.userData._origCastShadow === undefined) {
                obj.userData._origCastShadow = obj.castShadow;
              }
              if (obj.userData._origCastShadow) {
                obj.castShadow = shouldCastFar;
              }
            });
            shadowDirty = true;
          }
        } else if (!Number.isFinite(farShadowCutoff) && entry._farShadowAllowed === false && entry.group) {
          entry._farShadowAllowed = true;
          entry.group.traverse((obj) => {
            if (!obj.isMesh || obj.userData._origCastShadow === undefined) return;
            obj.castShadow = obj.userData._origCastShadow;
          });
          shadowDirty = true;
        }
      }
    }
    if (visibilityRevision===spatialRevision && visibilityNeighborhood===lastNeighborhood &&
        visibilityLimit===limit && visibilityCull===cull &&
        (!cull || (fogCameraWorld.x===x && fogCameraWorld.y===y && fogCameraWorld.z===z))) return;
    visibilityRevision=spatialRevision;
    visibilityNeighborhood=lastNeighborhood;
    visibilityLimit=limit;
    visibilityCull=cull;
    fogCameraWorld.set(x,y,z);
    if (cull) collectNeighborhoodOwners(nearbyOwners);
    let pagesChanged=false;
    for (const entry of entries.values()) {
      const {key,group,worldBounds,renderPageItems}=entry;
      const visible = !cull || neighborhood.has(key) || nearbyOwners.has(key) ||
        worldBounds.isEmpty() || !(worldBounds.distanceToPoint(fogCameraWorld) > limit);
      if (group.visible !== visible) {
        group.visible = visible;
        shadowDirty = true;
        if(renderPageItems?.length){
          if(visible)showStaticShell(entry);
          else{
            renderPages.removeOwner(entry);
            independentShells.delete(key);
          }
          pagesChanged=true;
        }
      }
    }
    if(pagesChanged&&!frameScheduler)renderPages.commitDirtyPages();
  }

  function evictChunks(protectedKey,pruneFogged=true,reserved=0) {
    const limit=maxCache-reserved;
    inflight.cancelStale();
    const pruneHistory=pruneFogged&&trimFoggedHistory&&scene.fog?.isFog&&Number.isFinite(player.x)&&Number.isFinite(player.y);
    const currentKey = Number.isFinite(player.x) ? keyAt(player.x, player.z) : null;
    if(memoryGovernor){
      const pins=new Set([currentKey,protectedKey]);
      // Keep the streaming working set resident under memory pressure, matching
      // canCommitChunk and the fallback eviction pass below.
      for(const key of neighborhood)pins.add(key);
      if(currentKey)for(const key of supportChunkKeys(player.x,player.z))pins.add(key);
      const ridePoints=riding()?rideBodyPoints(player,mobility.heading,mobility.vehicleKind):[];
      for(const {key} of entries.values()){
        if(pinned(key)||isMobileWelcomeSkylineRetained(key)||ridePoints.some(point=>playerChunkTouches(point,key)))pins.add(key);
      }
      const {coldBytes,pendingBytes}=resourcePool.getStats();
      const plan=memoryGovernor.planEviction({
        chunks:[...entries.values()].map(entry=>({key:entry.key,visible:entry.group.visible,
          distance:entry.worldBounds.distanceToPoint(player),lastUsed:entry.lastUsed,
          geometryBytes:entry.geometryBytes??0,textureBytes:ownedTextureBytes.get(entry.key)??0})),
        reclaimable:[{key:'cold-pool',geometryBytes:coldBytes+pendingBytes}],
        fixedBytes:{textureBytes:fixedTextureBytes},pinnedKeys:pins,
      });
      frameScheduler?.setMemoryPressure?.(plan.stopPrefetch);
      if(plan.stopPrefetch)inflight.cancelStale();
      if(plan.releaseKeys.length)resourcePool.drainEvictions();
      for(const key of plan.evictKeys)releaseChunk(entries.get(key));
      if(plan.evictKeys.length)resourcePool.drainEvictions();
    }
    if (entries.size <= limit&&!pruneHistory) return;
    const candidates=evictionCandidates;
    candidates.length=0;
    const ridePoints=riding()?rideBodyPoints(player,mobility.heading,mobility.vehicleKind):null;
    for(const entry of entries.values()){
      const {key}=entry;
      if(neighborhood.has(key)||key===currentKey||key===protectedKey||pinned(key)||bikeAhead.has(key)||isMobileWelcomeSkylineRetained(key))continue;
      if(ridePoints?.some(p=>playerChunkTouches(p,key)))continue;
      candidates.push(entry);
    }
    candidates.sort(byLastUsed);
    if(pruneHistory){
      const owners=evictionOwners;
      collectNeighborhoodOwners(owners);
      const far=QUALITY_PRESETS[qualityMode].fogFar+fogCullMargin;
      for(let i=candidates.length-1;i>=0;i--){
        const entry=candidates[i];
        if(neighborhood.has(entry.key)||owners.has(entry.key)||entry.worldBounds.isEmpty()||
          entry.worldBounds.distanceToPoint(player)<=far)continue;
        releaseChunk(entry);
        candidates[i]=null;
      }
      // A dense district can exhaust the history budget before its slot
      // limit. Preserve the working neighborhood and its source owners.
      for(let i=0;i<candidates.length&&residentGeometryBytes>geometryBudget;i++){
        const entry=candidates[i];
        if(!entry||neighborhood.has(entry.key)||owners.has(entry.key))continue;
        releaseChunk(entry);
        candidates[i]=null;
      }
    }
    for(let i=0;i<candidates.length&&entries.size>limit;i++){
      if(candidates[i])releaseChunk(candidates[i]);
    }
    candidates.length=0;
    inflight.cancelStale();
  }

  const evictionCandidates = [], evictionOwners = new Set();
  const byLastUsed = (a,b) => a.lastUsed-b.lastUsed;

  function collectNeighborhoodOwners(owners) {
    owners.clear();
    for (const key of neighborhood) {
      const sites = entries.get(key)?.heritageSites;
      if (sites) for (const site of sites) owners.add(site.owner);
    }
  }

  function maybeLoadMobileWelcomeSkyline() {
    if (disposed || !mobile || !welcomePreview || !canUseWelcomeDirector()) return false;
    const skylineChunk = welcomeDirectorConfig.mobileSkylineChunk;
    const lowMemory = Boolean(memoryGovernor?.getSnapshot().stopPrefetch);
    const plan = getWelcomeChunkPlan();
    const parallelAllowed = !lowMemory && (plan.keepKeys.includes(skylineChunk) || inflight.has(welcomeDirectorConfig.requiredChunk) || entries.has(welcomeDirectorConfig.requiredChunk));
    if (!parallelAllowed || !chunkSources[skylineChunk]) {
      return false;
    }
    if (entries.has(skylineChunk)) {
      mobileWelcomeSkylineState.status = 'loaded';
      mobileWelcomeSkylineState.attempts = 0;
      mobileWelcomeSkylineState.nextRetryAt = 0;
      return false;
    }
    if (mobileWelcomeSkylineState.status === 'inflight' || inflight.has(skylineChunk)) {
      return false;
    }
    if (
      mobileWelcomeSkylineState.status === 'exhausted'
      || mobileWelcomeSkylineState.attempts >= MOBILE_WELCOME_SKYLINE_MAX_RETRIES
    ) {
      return false;
    }
    if (mobileWelcomeSkylineState.nextRetryAt > 0 && performance.now() < mobileWelcomeSkylineState.nextRetryAt) {
      return false;
    }
    if (failed.blocked(skylineChunk, false)) {
      return false;
    }
    const requestGen = ++mobileWelcomeSkylineState.generation;
    const directorGen = welcomeDirector.getReadinessSnapshot().generation;
    mobileWelcomeSkylineState.status = 'inflight';
    void Promise.resolve(loadChunkKey(skylineChunk, false)).then((entry) => {
      if (disposed || requestGen !== mobileWelcomeSkylineState.generation) return;
      if (entry || entries.has(skylineChunk)) {
        mobileWelcomeSkylineState.status = 'loaded';
        mobileWelcomeSkylineState.attempts = 0;
        mobileWelcomeSkylineState.nextRetryAt = 0;
        syncWelcomeDirectorReadiness();
        return;
      }
      const activeWelcome = welcomePreview
        && canUseWelcomeDirector()
        && welcomeDirector.getReadinessSnapshot().generation === directorGen;
      const lowMemory = Boolean(memoryGovernor?.getSnapshot().stopPrefetch);
      if (!activeWelcome || lowMemory) {
        mobileWelcomeSkylineState.status = 'idle';
        mobileWelcomeSkylineState.nextRetryAt = 0;
        return;
      }
      mobileWelcomeSkylineState.attempts += 1;
      if (mobileWelcomeSkylineState.attempts >= MOBILE_WELCOME_SKYLINE_MAX_RETRIES) {
        mobileWelcomeSkylineState.status = 'exhausted';
        mobileWelcomeSkylineState.nextRetryAt = Infinity;
      } else {
        mobileWelcomeSkylineState.status = 'idle';
        const baseBackoffMs = Number.isFinite(visualDetails.mobileSkylineRetryBackoffMs)
          ? Math.max(0, visualDetails.mobileSkylineRetryBackoffMs)
          : MOBILE_WELCOME_SKYLINE_BASE_BACKOFF_MS;
        mobileWelcomeSkylineState.nextRetryAt = performance.now() + baseBackoffMs * (2 ** (mobileWelcomeSkylineState.attempts - 1));
      }
      syncWelcomeDirectorReadiness();
    }, () => {
      if (disposed || requestGen !== mobileWelcomeSkylineState.generation) return;
      mobileWelcomeSkylineState.status = 'idle';
    });
    return true;
  }

  function requestNeighborhood(fx = 0, fz = 0) {
    if (welcomePreview && canUseWelcomeDirector()) {
      const plan = getWelcomeChunkPlan();
      const reqChunk = welcomeDirectorConfig.requiredChunk;
      const targets = mobile
        ? (chunkSources[reqChunk] ? [reqChunk] : [])
        : plan.keepKeys.filter(key => Boolean(chunkSources[key]));
      const signature = `welcome_${targets.join(',')}`;
      const changed = signature !== lastNeighborhood;
      if (changed) {
        lastNeighborhood = signature;
        neighborhood.clear();
        for (const key of targets) {
          neighborhood.add(key);
        }
        evictChunks();
      }
      for (const key of targets) {
        if (!entries.has(key) && (changed || !inflight.has(key))) {
          void loadChunkKey(key, false);
        }
      }
      maybeLoadMobileWelcomeSkyline();
      return;
    }
    if (!Number.isFinite(player.x)) return;
    const [cx, cz] = toIndex(player.x, player.z);
    const octant=Math.round(Math.atan2(fz,fx)/(Math.PI/4))*(Math.PI/4);
    const dx=fx||fz?Math.round(Math.cos(octant)):0;
    const dz=fx||fz?Math.round(Math.sin(octant)):0;
    const signature = `${cx}_${cz}_${dx}_${dz}`;
    if(signature===lastNeighborhood){
      for(const key of neighborhood)if(!entries.has(key)&&!inflight.has(key))void loadChunkKey(key);
      return;
    }
    lastNeighborhood=signature;
    forwardX=dx;forwardZ=dz;
    neighborhood.clear();
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const key=`${cx+dx}_${cz+dz}`;
      if(chunkSources[key])neighborhood.add(key);
    }
    evictChunks();
    for(const key of neighborhood)if(!entries.has(key)&&!inflight.has(key))void loadChunkKey(key);
  }

  function playerChunkTouches(point,key){
    const [ix,iz]=key.split('_').map(Number), radius=point.radius??vehicleProfile(mobility.vehicleKind).collision.radius;
    return point.x+radius>=ix*size&&point.x-radius<=(ix+1)*size&&point.z+radius>=iz*size&&point.z-radius<=(iz+1)*size;
  }

  const bikeGeometry={
    supportOwners,inWuyiApron,isGroundPatch,wuyiApronRide,pointInPolygon,waterHeightAt,clamp,
    findEntry,withinBounds,bounds,chunkBoundary,keyAt,
    sweepActors,entries,segmentHitsFurniture,buildingAt,traceWalk,walkStep,ACTOR_HEIGHT,ACTOR_BODY,bodyHeading,
  };
  const {bikeSite,bikeProbe,bikeLanding,resetBike:resetVehicle,mountBike,requestBikeDismount:dismountBike,stopMovement:stopVehicle,ringBikeBell,updateBikeAhead,updateBike}=createWorldBike({
    ...bikeGeometry,bodyFootprintFits,mobility,stepRide:stepLegacyRide,
    emitNotice:(message,details)=>emitNotice(details.code==='bike-mount'&&mobility.vehicleKind==='scooter'?
      '滴，电驴已启动':message,details),
    player,refreshActorBodies:()=>refreshActorBodies(),standingSupport,
    bike:vehicleVisual,bikeAhead,inflight,stride,footsteps,setAutoWalk,playerMade,
    onPositionReset:vehiclePositionReset,notifyState,riding,size,chunkSources,loadChunkKey,
  bikeState:{
    get afterDismount(){return afterDismount;},set afterDismount(value){afterDismount=value;},get rideLookahead(){return rideLookahead;},set rideLookahead(value){rideLookahead=value;},get moveVelocity(){return moveVelocity;},set moveVelocity(value){moveVelocity=value;},
    get photoMode(){return photoMode;},get activeConversation(){return activeConversation;},get blocked(){return blocked;},set blocked(value){blocked=value;},
    get suppressJump(){return suppressJump;},set suppressJump(value){suppressJump=value;},get bellAt(){return bellAt;},set bellAt(value){bellAt=value;},get facadeGlowCurrent(){return facadeGlowCurrent;},
    get spatialRevision(){return spatialRevision;},get weather(){return weather;},
    get roadWetness(){return cityWeather.roadWetness.wetness;}
  }
  });
  let rideLookahead=null;
  function resetBike(){
    resetVehicle();
    releaseUniversalVehicle();
    sharedScooter=false;
    mountedFrameId=null;
    mobility.vehicleKind='bike';
    clearRideTiming();
  }
  function stopMovement(options){
    player.jumpBufferTimer = 0;
    stopVehicle(options);
    clearRideTiming();
  }

  function staticOccupancy(entry,x,z,groundY,owners,obstacles=owners){
    if(furnitureAt(x,z,groundY,obstacles))return {code:'street-furniture'};
    if(buildingsAt(x,z,groundY,obstacles))return {code:'building-collision',message:'前方建筑不可穿行。'};
    if(waterAt(entry,x,z,groundY,owners))return {code:'water-collision',message:'前方是水域，请沿真实桥梁或道路通行。'};
    return null;
  }
  function collisionReason(x, z, jumpAllowed, referenceHeight = player.groundY,from=player,{loadMissing=true,resolvedY=undefined,query=null,owners}={}) {
    if (!withinBounds(x, z, bounds)) return { code: 'outside-bounds', message: '已到当前城市数据边界，前方地图尚未开放。' };
    const entry = findEntry(x, z);
    if (!entry) {
      const [ix, iz] = toIndex(x, z); if(loadMissing)void loadChunkKey(`${ix}_${iz}`,mobile);
      return chunkBoundary(`${ix}_${iz}`);
    }
    const groundY = resolvedY===undefined?(query?query.surfaceAt(x,z,referenceHeight):walkingSurface(entry,x,z,referenceHeight)):resolvedY;
    if (groundY == null) return { code: 'missing-terrain', key: entry.key, message: '前方地形采样不可用，已停止移动。' };
    const delta = groundY - referenceHeight;
    if(delta<-.72&&(entry.groundOpenings??wuyiKit.surfaceOpenings).at(x,z))return {code:'unsafe-ledge',message:'请沿台阶逐级下行。'};
    if(delta<-.72&&authoredSurface(from.x,from.z,referenceHeight,owners))return {code:'unsafe-ledge',message:'请沿楼梯或扶梯下行。'};
    if (delta > (jumpAllowed ? 1.2 : 0.72)) return { code: 'steep-step', message: '前方落差过大，已停止移动。', fromY:referenceHeight, nextY:groundY, roadId:nearestRoadSurface(entry,x,z,referenceHeight)?.id };
    return query?query.occupancyAt(x,z,groundY):staticOccupancy(entry,x,z,groundY,owners);
  }

  function stepContact(from,to,baseY=from.y,checks=null,owners,acceptLanding=()=>true){
     const dry=landing=>!waterAt(findEntry(to.x,to.z),to.x,to.z,landing.y,owners);
     return walkStepContact(owners??entries.values(),from,to,{radius:ACTOR_BODY.radius+ACTOR_BODY.gap/2,baseY,onCandidate:checks?row=>checks.push(row):null,clearSweep:(landing,allowedCaps)=>acceptLanding(landing)&&clearStepSweep(owners??entries.values(),from,landing,allowedCaps,ACTOR_BODY,baseY)&&dry(landing),clearDescent:landing=>acceptLanding(landing)&&clearStepDescent(owners??entries.values(),from,landing)&&dry(landing)});
  }
  function walkStep(from,to,{jump=false,loadMissing=false,query=null}={}){
    const support=query?null:authoredSurface(to.x,to.z,from.y);
    let y=query?query.surfaceAt(to.x,to.z,from.y):walkingSurface(findEntry(to.x,to.z),to.x,to.z,from.y,support);
    if(!query&&(!support||support.kind==='native-public-area')&&Number.isFinite(y)&&Math.abs(y-from.y)>.25){
      const prior=nearestRoadSurface(findEntry(from.x,from.z),from.x,from.z,from.y);
      if(prior?.bridge&&Math.abs(prior.y-from.y)<.15){
        const next=nearestRoadSurface(findEntry(to.x,to.z),to.x,to.z,from.y);
        if(next&&next.sourceKey===prior.sourceKey&&next.role===prior.role&&next.side===prior.side&&
          Math.abs(next.y-from.y)<=.72&&Math.hypot(to.x-from.x,to.z-from.z)<=1)y=next.y;
      }
    }
    const issue=collisionReason(to.x,to.z,jump,from.y,from,{loadMissing,resolvedY:y,query});
    const swept=!issue&&furnitureAcross(from,{...to,y},from.y,query),obstruction=issue??(swept?{code:'street-furniture'}:null);
    if(obstruction){
      const contact=obstruction.code==='street-furniture'&&Number.isFinite(y)?stepContact(from,to,y):null;
      if(contact)return{y:contact.y,blocked:false,stepContact:contact.solidId,supportReferenceY:contact.supportReferenceY,support};
      return {y,blocked:true,reason:obstruction.code,issue:obstruction};
    }
    return {y,blocked:false,support};
  }
  function staticWalk(from,to,query=null){return traceWalk(from,to,{probeStep:query?(a,b)=>walkStep(a,b,{query}):walkStep});}
  function blockingVehiclesAt(x,z,y){
    return traffic.queryVehicleObstacles(x,z,y,ACTOR_BODY.radius).filter(v=>v.minY<y+ACTOR_BODY.height&&v.maxY>y);
  }
  function vehicleAt(x,z,y){
    return blockingVehiclesAt(x,z,y).length>0;
  }
  function vehicleStepBlocked(from,to,toY){
    const hitsTo=blockingVehiclesAt(to.x,to.z,toY);
    if(!hitsTo.length)return false;
    const fromY=Number.isFinite(from?.y)?from.y:toY;
    for(const v of hitsTo){
      const penFrom=vehicleObstaclePenetration(v,from.x,from.z,fromY,ACTOR_BODY.radius);
      const penTo=vehicleObstaclePenetration(v,to.x,to.z,toY,ACTOR_BODY.radius);
      if(penFrom<=1e-4||penTo>=penFrom-1e-4)return true;
    }
    return false;
  }
  function supportedWalkStep(from,to,options){
    const step=walkStep(from,to,options);
    const checkVehicle=pose=>{
      if(!(options.loadMissing||options.checkVehicles)||!vehicleStepBlocked(from,to,pose.y))return pose;
      const issue={code:'vehicle-collision',message:'前方有车辆，请稍候。'};
      return {...pose,blocked:true,reason:issue.code,issue};
    };
    // A regular step already checked occupancy at these exact feet
    // coordinates. A tread contact may have changed the height.
    if(step.blocked)return step;
    if(acceptedActorSupport(from,to,step,(pose,supportOptions)=>
      standingSupport(pose,{...supportOptions,endpointClear:!step.stepContact})))return checkVehicle(step);
    // The centre can still resolve the lower deck while the leading foot
    // touches its raised kerb. Search the existing swept tread contacts, and
    // require the same complete standing footprint for the chosen height.
    const baseY=step.supportReferenceY??step.y;
    const contact=stepContact(from,to,baseY,null,undefined,pose=>
      acceptedActorSupport(from,to,{y:pose.y,supportReferenceY:baseY},standingSupport));
    if(contact)return checkVehicle({...step,y:contact.y,stepContact:contact.solidId,supportReferenceY:contact.supportReferenceY});
    const key=options.loadMissing&&[...supportChunkKeys(to.x,to.z)].find(key=>chunkSources[key]&&!entries.has(key));
    if(key){
      void loadChunkKey(key,mobile);
      const issue=chunkBoundary(key);
      return {y:step.y,blocked:true,reason:issue.code,issue};
    }
    return {y:step.y,blocked:true,reason:'incomplete-body-support'};
  }

  function checkVenueLanding(candidate){
    const {x,z}=candidate,y=candidate.y??player.groundY;
    if(!withinBounds(x,z,bounds)||!entries.has(keyAt(x,z)))return null;
    const support=standingSupport({x,y,z},{maxVertical:.35});
    if(!support||waterAt(findEntry(x,z),x,z,support.y)||vehicleAt(x,z,support.y))return null;
    if(refreshActorBodies().some(actor=>actor.id!=='player'&&
      Math.abs(actor.y-support.y)<ACTOR_BODY.height&&
      Math.hypot(actor.x-x,actor.z-z)<ACTOR_BODY.radius+(actor.radius??ACTOR_BODY.radius)+ACTOR_BODY.gap))return null;
    return {x,y:support.y,z};
  }

  function canUseVenuePortal(venue,position){
    if(disposed||riding()||passengerView||photoMode||player.jumpOffset||player.jumpVelocity||
      activeConversation||streetSeat||streetSpot||streetOrders.getState().phase!=='idle')return false;
    const {x,z,yaw}=venue.door;
    const floor=walkingSurface(findEntry(x,z),x,z);
    if(!Number.isFinite(floor)||Math.abs(floor-position.y)>.6)return false;
    const front={x:x+Math.sin(yaw)*.45,z:z+Math.cos(yaw)*.45};
    return bodyWalk(position,front,{countProbes:false,checkVehicles:true}).allowed;
  }

  function blocksVehicleOrTravel(){
    return Boolean(venues.instance||fishingV2&&streetKind(streetSpot)==='river-fishing');
  }

  function findNearbyStaticVenue(at={x:player.x,y:player.groundY,z:player.z}){
    const candidates=VENUES.filter(entry=>{
      const {s,u}=doorCoordinates(entry.door,at);
      return s>=-.65&&s<=2.8&&Math.abs(u)<=1.3;
    });
    return stableVenueDoor(candidates,at,shownVenue);
  }

  function walkThroughStaticDoor(before,dt){
    const at={x:player.x,y:player.groundY,z:player.z};
    const nowSec=performance.now()/1000;
    // The rearm boundary extends beyond the candidate window.
    if(!outdoorDoor.armed&&outdoorDoor.lastDoor&&
      rearmStaticDoor(outdoorDoor,doorCoordinates(outdoorDoor.lastDoor,at),nowSec)){
      outdoorDoor.armed=true;
      outdoorDoor.lastDoor=null;
    }
    if(before.x===at.x&&before.z===at.z)return false;
    const entry=findNearbyStaticVenue(at);
    if(entry){
      // Use only this walk step, never a cached sample from before a teleport or exit.
      const prevS=doorCoordinates(entry.door,before).s;
      if(crossedStaticDoor('static-authored',outdoorDoor,nowSec,prevS,doorCoordinates(entry.door,at),dt)
        &&enterVenue(entry.portalId))return true;
    }
    // Stable facade-anchored OSM shop doors share the same threshold crossing rules.
    const osm=findNearbyOsmVenueCandidate(at);
    if(!osm?.stableAnchor||!canUseVenuePortal(osm.venue,at))return false;
    const prevS=doorCoordinates(osm.venue.door,before).s;
    return crossedStaticDoor(true,outdoorDoor,nowSec,prevS,doorCoordinates(osm.venue.door,at),dt)
      &&enterVenue(osm.venue,osm.building);
  }

  function resolveOsmBuildingArchetype(building){
    if(building?.enterable===false)return null;
    const tags=building?.tags??{};
    const shop=String(tags.shop??'').toLowerCase(),amenity=String(tags.amenity??'').toLowerCase();
    const bld=String(tags.building??'').toLowerCase(),residential=String(tags.residential??'').toLowerCase();
    const access=String(tags.access??'').toLowerCase();
    if(/^(no|private)$/.test(access))return null;
    if(/^(no|ruins|roof|shed|bridge|transformer_tower|substation|garages?|carport|wall|construction)$/.test(bld))return null;
    const office=String(tags.office??'').toLowerCase(),brand=String(tags.brand??''),name=String(building?.name??'');
    const label=`${name} ${brand}`;
    const width=Number.isFinite(Number(building?.footprintWidthM))?Number(building.footprintWidthM):10;
    const depth=Number.isFinite(Number(building?.footprintDepthM))?Number(building.footprintDepthM):8;
    const area=width*depth;
    const retailInfo=classifyRetail({name,tags,footprintWidthM:width,footprintDepthM:depth});
    // Explicit OSM convenience / supermarket formats reuse classifyRetail archetypeId (never promoted to mall concourse).
    if(shop==='convenience'||(retailInfo.explicitShopTag&&(retailInfo.retailClass==='convenience'||retailInfo.retailClass==='supermarket')))return retailInfo.archetypeId;
    // Mall / department store keep the public commercial entry space.
    if(retailInfo.retailClass==='mall'||retailInfo.retailClass==='department_store')return retailInfo.archetypeId;
    if(/^(hairdresser|barber|beauty|salon)$/.test(shop)||/^(barber|hairdresser)$/.test(amenity)||/理发|美发|发廊|造型|剪发|barber|salon/i.test(label))return 'shop-street-barber';
    if(/^(tea|coffee|beverages|bubble_tea|drinks?)$/.test(shop)||/^(cafe|tea_house|bubble_tea)$/.test(amenity)||/茶颜|奶茶|茶饮|茶局|饮品|果茶|咖啡|星巴克|瑞幸|蜜雪|古茗|霸王茶姬|喜茶|奈雪|茶百道|\b(?:tea|cafe|coffee)\b/i.test(label))return 'shop-milktea-bar';
    if(/^(restaurant|fast_food|food_court|pub|bar|biergarten|ice_cream)$/.test(amenity)||/^(bakery|pastry|deli|food|butcher|seafood|confectionery|pasta)$/.test(shop)||/粉馆|米粉|面馆|饭店|餐馆|餐厅|小吃|烧烤|龙虾|臭豆腐|糖油粑粑|火锅|湘菜|土菜|煲仔|酒家|酒楼|大排档|夜宵|noodle|restaurant/i.test(label))return 'shop-noodle-house';
    // Name-derived convenience / supermarket (including shop=yes + 便利店) matches classifyRetail before generic shop fallback.
    if(retailInfo.retailClass==='convenience'||retailInfo.retailClass==='supermarket')return retailInfo.archetypeId;
    if(/便利店|便利超市|小卖部|便民商店|罗森|全家|7-?11|美宜佳|芙蓉兴盛/i.test(label))return 'shop-convenience-mart';
    // Other explicit shop tags and generic retail podiums share the public commercial entrance concourse.
    if(shop||bld==='retail')return 'commercial-public-entry';
    if(office)return 'office-tower-lobby';
    if(isMedicalBuilding({building:bld,amenity,name}))return 'hospital-lobby';
    const isResidential=Boolean(residential)||/^(apartments|residential|house|detached|terrace|dormitory|semidetached_house|bungalow)$/.test(bld)
      ||(!/^(office|commercial|retail|hotel|public|civic|government|hospital|university|college|school|industrial|warehouse)$/.test(bld)
        &&/小区|家园|雅苑|公馆|花苑|花园|公寓|住宅|宿舍|新村|山庄|华府|御府|江湾|江畔|滨江|大平层|天玺|名邸|一品|家属院|老街/.test(name));
    if(isResidential){
      if(/江景|临江|滨江|湘江|江畔|江湾|大平层|天玺|御江|江府|江悦|江山|riverview/i.test(name)||(area>=220&&Math.max(width,depth)>=16))return 'changsha-riverview-flat';
      if(/^(house|detached|terrace|dormitory|semidetached_house|bungalow)$/.test(bld)||/^(walkup|old|historic|rural|single_family)$/.test(residential)||/老小区|步梯|宿舍|家属院|新村|老街|[里巷村院]$/.test(name)||(area<=110&&Math.max(width,depth)<=11.5))return 'changsha-old-walkup-2br';
      return 'changsha-modern-highrise-3br';
    }
    if(/^(office|commercial|retail|hotel|public|civic|government|hospital|university|college|school|train_station|transportation|industrial|warehouse)$/.test(bld)
      ||/^(bank|post_office|police|townhall|courthouse|hospital|clinic|library|cinema|theatre|community_centre|arts_centre|university|school|college)$/.test(amenity)
      ||/大厦|中心|写字楼|办公楼|广场|商务|金融|银行|酒店|宾馆|医院|学院|大学|大楼|国际|tower|plaza|office|hotel/i.test(label))return 'office-tower-lobby';
    return area>=240?'office-tower-lobby':area>110?'changsha-modern-highrise-3br':'changsha-old-walkup-2br';
  }

  function resolveOsmBuildingDoorWorld(position){
    // Deterministic cardinal orientations only: never reads player.yaw.
    for(const yaw of [0,Math.PI/2,Math.PI,-Math.PI/2]){
      const sin=Math.sin(yaw),cos=Math.cos(yaw);
      for(const dist of [0.45,0.2,0.05,0]){
        const x=position.x-sin*dist,z=position.z-cos*dist,floor=walkingSurface(findEntry(x,z),x,z);
        if(Number.isFinite(floor)&&Math.abs(floor-position.y)<=.6&&canUseVenuePortal({door:{x,z,yaw}},position))return {x,y:floor,z,yaw};
      }
    }
    return null;
  }

  function buildOsmBuildingVenueSpec(building,position,archetypeOverride=null,doorWorldOverride=null){
    const doorWorld=doorWorldOverride||resolveStableOsmDoorWorld(building,position);
    if(!doorWorld)return null;
    const archetypeId=archetypeOverride||resolveOsmBuildingArchetype(building);
    const rawKey=String(building.sourceKey||building.id||archetypeId).replace(/[^a-zA-Z0-9_-]+/g,'-');
    return createOsmBuildingVenueSpec({
      id:`osm-${rawKey}`,buildingName:building.name||'',communityName:building.tags?.brand||building?.assetSource?.tags?.brand||'',
      archetypeId,footprintWidthM:building.footprintWidthM,footprintDepthM:building.footprintDepthM,doorWorld,
      tags:building?.tags??building?.assetSource?.tags??null,
    });
  }

  // Find the full chunk building record (which carries the outer polygon; queryNearby items do not).
  function findOsmBuildingPolygonRecord(building){
    if(!building)return null;
    if(Array.isArray(building.polygon)&&building.polygon.length>=3){
      return {fullBuilding:building,chunkEntry:entries.get(building.chunkKey)??null};
    }
    const idStr=building.id!=null?String(building.id):null;
    const keyStr=building.sourceKey??building.assetSource?.key??null;
    if(!idStr&&!keyStr)return null;
    const pools=[];
    if(building.chunkKey&&entries.get(building.chunkKey))pools.push(entries.get(building.chunkKey));
    for(const entry of entries.values())if(!pools.includes(entry))pools.push(entry);
    for(const entry of pools){
      if(!Array.isArray(entry?.buildings))continue;
      const item=entry.buildings.find(b=>b&&Array.isArray(b.polygon)&&b.polygon.length>=3&&(
        (idStr&&String(b.id)===idStr)||(keyStr&&(b.sourceKey??b.assetSource?.key)===keyStr)));
      if(item)return {fullBuilding:item,chunkEntry:entry};
    }
    return null;
  }

  // Road/facade-derived fixed entrance from computeBuildingEntrance (yaw- and position-orientation independent).
  // Uses only the owning chunk's static roads/buildings so the anchor is reproducible and never drifts.
  // Cached per spatialRevision so a building's door never moves as the player walks around it.
  const osmFrontageDoorCache=new Map();
  let osmFrontageDoorCacheRevision=-1;
  function resolveFrontageOsmDoorAnchor(building){
    if(!building)return null;
    if(osmFrontageDoorCacheRevision!==spatialRevision){
      osmFrontageDoorCache.clear();
      osmFrontageDoorCacheRevision=spatialRevision;
    }
    const cacheKey=(building.sourceKey||building.id)!=null?String(building.sourceKey||building.id):building;
    if(osmFrontageDoorCache.has(cacheKey))return osmFrontageDoorCache.get(cacheKey);
    const found=findOsmBuildingPolygonRecord(building);
    if(!found)return null;
    let entrance=null;
    try{
      entrance=computeBuildingEntrance(found.fullBuilding,{roads:found.chunkEntry?.roads??[],buildings:found.chunkEntry?.buildings??[]});
    }catch{ osmFrontageDoorCache.set(cacheKey,null);return null; }
    if(!entrance?.doorCenter||!entrance?.outwardNormal){
      osmFrontageDoorCache.set(cacheKey,null);
      return null;
    }
    const nx=entrance.outwardNormal.x,nz=entrance.outwardNormal.z;
    const x=entrance.doorCenter.x+nx*.85,z=entrance.doorCenter.z+nz*.85;
    const floor=walkingSurface(findEntry(x,z),x,z);
    const y=Number.isFinite(floor)?floor:(Number.isFinite(entrance.doorCenter.y)?entrance.doorCenter.y:0);
    const result={door:{x,y,z,yaw:entrance.yaw},frontage:entrance};
    osmFrontageDoorCache.set(cacheKey,result);
    return result;
  }

  function resolveStableOsmDoorWorld(building,position){
    const frontage=resolveFrontageOsmDoorAnchor(building);
    if(frontage)return frontage.door;
    const fallback=resolveStableOsmDoorAnchor(building);
    if(fallback)return fallback.door;
    return resolveOsmBuildingDoorWorld(position);
  }

  // Deterministic geometry-only fallback door anchor for buildings without a frontage/road derivation.
  // NEVER uses the player position to pick a wall: picks the longest exterior wall of the building polygon
  // so the door is a fixed world anchor and never opens on an arbitrary wall near the player.
  // Outward offset 0.85 m keeps the crossing plane (s = -0.20) clear of the 0.47 m player body radius.
  function resolveStableOsmDoorAnchor(building){
    const found=findOsmBuildingPolygonRecord(building);
    const idStr=String(building?.id??'');
    const polygons=[];
    if(found?.fullBuilding?.polygon?.length>=3)polygons.push(found.fullBuilding.polygon);
    if(!polygons.length&&Array.isArray(building?.polygon)&&building.polygon.length>=3)polygons.push(building.polygon);
    if(!polygons.length&&idStr){
      for(const entry of entries.values()){
        if(!Array.isArray(entry?.buildings))continue;
        for(const item of entry.buildings){
          if(String(item.id)===idStr&&Array.isArray(item.polygon)&&item.polygon.length>=3)polygons.push(item.polygon);
        }
        if(polygons.length)break;
      }
    }
    if(!polygons.length)return null;
    let best=null;
    for(const poly of polygons){
      for(let i=0,j=poly.length-1;i<poly.length;j=i++){
        const a=poly[j],b=poly[i];
        if(!Array.isArray(a)||!Array.isArray(b))continue;
        const ax=Number(a[0]),az=Number(a[1]),bx=Number(b[0]),bz=Number(b[1]);
        if(!Number.isFinite(ax)||!Number.isFinite(az)||!Number.isFinite(bx)||!Number.isFinite(bz))continue;
        const dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz);
        if(len<0.5)continue;
        const qx=(ax+bx)*.5,qz=(az+bz)*.5;
        let nx=dz/len,nz=-dx/len;
        for(const probe of [0.6,0.25]){
          if(!pointInPolygon(qx+nx*probe,qz+nz*probe,poly)&&pointInPolygon(qx-nx*probe,qz-nz*probe,poly))break;
          nx=-nx;nz=-nz;
        }
        if(pointInPolygon(qx+nx*0.6,qz+nz*0.6,poly)&&!pointInPolygon(qx-nx*0.6,qz-nz*0.6,poly))continue;
        const tieKey=`${Math.round(qx*1000)}:${Math.round(qz*1000)}`;
        if(!best||len>best.len+1e-6||(Math.abs(len-best.len)<=1e-6&&tieKey<best.tieKey)){
          best={len,tieKey,qx,qz,nx,nz};
        }
      }
    }
    if(!best)return null;
    const x=best.qx+best.nx*.85,z=best.qz+best.nz*.85,yaw=Math.atan2(best.nx,best.nz);
    const floor=walkingSurface(findEntry(x,z),x,z);
    const baseY=Number.isFinite(building?.groundY)?building.groundY:0;
    return {door:{x,y:Number.isFinite(floor)?floor:baseY,z,yaw}};
  }

  const venueOpts=venueSessionOptions&&typeof venueSessionOptions==='object'?venueSessionOptions:null;
  const venueEnterRadiusM=Number.isFinite(venueOpts?.enterRadiusM)&&venueOpts.enterRadiusM>0?venueOpts.enterRadiusM:18;
  let activeVenueLease=null,pendingVenueLease=null,venueSessionChain=Promise.resolve();
  let osmVenueCache=null,venueEntryYaw=null;
  function collectVenueSupportChunks(venue,position){
    const keys=new Set();
    for(const point of [position,venue?.door,...(venue?.outdoorReturnPoints??[])]){
      if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.z))continue;
      for(const key of supportChunkKeys(point.x,point.z))if(entries.has(key)||chunkSources[key])keys.add(key);
    }
    return [...keys];
  }
  function acquireLocalVenueLease(chunkKeys){
    const keys=[...new Set(chunkKeys)].filter(key=>entries.has(key));
    for(const key of keys)venueSupportRefs.set(key,(venueSupportRefs.get(key)??0)+1);
    let released=false;
    return {chunkKeys:keys,release(){
      if(released)return;
      released=true;
      for(const key of keys){
        const next=(venueSupportRefs.get(key)??1)-1;
        if(next<=0)venueSupportRefs.delete(key);else venueSupportRefs.set(key,next);
      }
    }};
  }
  const venueSession=createVenueSession({
    enterRadiusM:venueEnterRadiusM,
    findStaticVenue:ctx=>ctx.venue?(ctx.isDynamic?null:ctx.venue):(venueOpts?.findStaticVenue?venueOpts.findStaticVenue(ctx):findNearbyStaticVenue(ctx.position)),
    queryNearbyBuildings:ctx=>ctx.venue&&ctx.isDynamic?[ctx.building??{id:ctx.venue.id,x:ctx.x,z:ctx.z}]:(venueOpts?.queryNearbyBuildings?venueOpts.queryNearbyBuildings(ctx):getNearbyBuildingDirectory(ctx.x,ctx.z,ctx.radiusM,1)),
    resolveArchetype:(building,ctx)=>ctx.venue&&ctx.isDynamic?(ctx.venue.archetypeId??resolveOsmBuildingArchetype(building)):(venueOpts?.resolveArchetype?venueOpts.resolveArchetype(building,ctx):resolveOsmBuildingArchetype(building)),
    buildDynamicVenueSpec:arg=>arg.context?.venue&&arg.context.isDynamic?arg.context.venue:(venueOpts?.buildDynamicVenueSpec?venueOpts.buildDynamicVenueSpec(arg):buildOsmBuildingVenueSpec(arg.building,arg.position,arg.archetype)),
    resolveSupportChunks:arg=>venueOpts?.resolveSupportChunks?venueOpts.resolveSupportChunks(arg):collectVenueSupportChunks(arg.venue,arg.position),
    acquireSupportLease:async(keys,ctx)=>{
      const local=pendingVenueLease??acquireLocalVenueLease(keys);
      pendingVenueLease=null;
      const ext=venueOpts?.acquireSupportLease?await venueOpts.acquireSupportLease(keys,ctx):null;
      return {chunkKeys:local.chunkKeys,release(){local.release();if(typeof ext==='function')ext();else ext?.release?.();}};
    },
    resolveLanding:arg=>arg.context?.landing??(venueOpts?.resolveLanding?venueOpts.resolveLanding(arg):arg.venue?.outdoorReturnPoints?.[0]??arg.venue?.door??arg.entryPosition),
    onEnter:venueOpts?.onEnter??null,
    onExit:venueOpts?.onExit??null,
  });

  function findNearbyOsmVenueCandidate(position={x:player.x,y:player.groundY,z:player.z}){
    if(disposed||venues.instance||riding()||passengerView||photoMode||player.jumpOffset||player.jumpVelocity||
      activeConversation||streetSeat||streetSpot||streetOrders.getState().phase!=='idle'||
      vehicleCandidate()||streetCandidate())return null;
    const queryCtx={position,x:position.x,y:position.y,z:position.z,radiusM:venueEnterRadiusM,maxDistanceM:venueEnterRadiusM};
    if(venueOpts?.findStaticVenue&&venueOpts.findStaticVenue(queryCtx))return null;
    const rawBuildings=venueOpts?.queryNearbyBuildings
      ?venueOpts.queryNearbyBuildings(queryCtx)
      :getNearbyBuildingDirectory(position.x,position.z,venueEnterRadiusM,6);
    const list=Array.isArray(rawBuildings)?rawBuildings.filter(Boolean).slice(0,6):[];
    if(!list.length)return null;

    // Reuse a previously locked facade door while the player stays in its approach zone.
    // The lock never depends on player.yaw, so turning the camera cannot make the door drift.
    if(!venueOpts?.buildDynamicVenueSpec&&osmVenueCache?.stableAnchor&&osmVenueCache.spatialRevision===spatialRevision){
      const {door}=osmVenueCache.venue;
      const {s,u}=doorCoordinates(door,position);
      if(s>=-1.2&&s<=8.5&&Math.abs(u)<=3.2&&Math.abs(position.y-door.y)<=1.5){
        const cacheKey=osmVenueCache.key;
        const matched=list.find(b=>`${b.sourceKey||b.id||''}:${resolveOsmBuildingArchetype(b)}`===cacheKey)
          ||list.find(b=>`${b.sourceKey||b.id||''}`===osmVenueCache.rawKey);
        if(matched)return {venue:osmVenueCache.venue,building:matched,stableAnchor:true};
      }
    }

    let best=null;
    for(const building of list){
      const resolvedArchetype=venueOpts?.resolveArchetype?venueOpts.resolveArchetype(building,queryCtx):undefined;
      const archetypeId=resolvedArchetype===undefined?resolveOsmBuildingArchetype(building):resolvedArchetype;
      if(!archetypeId)continue;
      // Fixed frontage door is ALWAYS primary; never project a door onto the nearest wall next to the player.
      const frontage=resolveFrontageOsmDoorAnchor(building);
      const stable=frontage||resolveStableOsmDoorAnchor(building);
      const doorX=stable?stable.door.x:(finite(building.cx)?building.cx:building.x);
      const doorZ=stable?stable.door.z:(finite(building.cz)?building.cz:building.z);
      const dist=Number.isFinite(doorX)&&Number.isFinite(doorZ)?Math.hypot(position.x-doorX,position.z-doorZ):Infinity;
      const score=(frontage?0:stable?10:100)+dist;
      if(!best||score<best.score)best={building,archetypeId,stable,score};
    }
    if(!best)return null;
    const {building,archetypeId,stable}=best;
    const cacheKey=`${building.sourceKey||building.id||''}:${archetypeId}`;
    let venue=null,stableAnchor=false;
    if(venueOpts?.buildDynamicVenueSpec){
      venue=venueOpts.buildDynamicVenueSpec({building,archetype:archetypeId,position,context:queryCtx});
      stableAnchor=Boolean(stable)&&Boolean(venue);
    }else if(stable){
      venue=buildOsmBuildingVenueSpec(building,position,archetypeId,stable.door);
      stableAnchor=Boolean(venue);
      if(venue)osmVenueCache={key:cacheKey,rawKey:String(building.sourceKey||building.id||''),spatialRevision,venue,stableAnchor:true};
    }else{
      venue=buildOsmBuildingVenueSpec(building,position,archetypeId);
    }
    if(!venue||!venue.portalId||!venue.door)return null;
    return {venue,building,stableAnchor};
  }

  function tryEnterNearbyOsmBuilding(){
    const candidate=findNearbyOsmVenueCandidate();
    if(!candidate||!enterVenue(candidate.venue,candidate.building))return null;
    return {
      found:false,venueEntered:true,venue:candidate.venue,building:candidate.building,
      archetypeId:candidate.venue.archetypeId,portalId:candidate.venue.portalId,placeCandidate:null,message:`已进入「${candidate.venue.name}」`,
    };
  }

  function isIndoorPathBlockedByWall(venue, fromPos, toPos) {
    if (!venue?.roomLayout?.rooms?.length || !fromPos || !toPos) return false;
    const layout = venue.roomLayout;
    if (layout.openHall) return false;
    const width = layout?.footprint?.widthM ?? venue?.interior?.width ?? 0;
    const depth = layout?.footprint?.depthM ?? venue?.interior?.depth ?? 0;
    if (!(width > 0 && depth > 0)) return false;
    const halfW = width / 2, halfD = depth / 2;
    const rooms = layout.rooms;
    const inBox = (lx, lz, b) => b && (lx + halfW) >= b.x - 0.05 && (lx + halfW) <= b.x + b.width + 0.05
      && (lz + halfD) >= b.z - 0.05 && (lz + halfD) <= b.z + b.depth + 0.05;
    const steps = Math.max(4, Math.ceil(Math.hypot(toPos.x - fromPos.x, toPos.z - fromPos.z) / 0.35));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = fromPos.x + (toPos.x - fromPos.x) * t;
      const sz = fromPos.z + (toPos.z - fromPos.z) * t;
      if (!rooms.some(r => inBox(sx, sz, r?.bounds))) return true;
      if (typeof venues?.containsLocalPoint === 'function' && !venues.containsLocalPoint(sx, sz)) return true;
    }
    return false;
  }

  function findPrimaryVenueCounter(venue, instance) {
    const stations = instance?.stations ?? venue?.stations ?? [];
    const orderStation = stations.find(s => s && (s.id === 'order' || s.kind === 'order') && Number.isFinite(s.position?.x) && Number.isFinite(s.position?.z))
      ?? stations.find(s => s && Number.isFinite(s.position?.x) && Number.isFinite(s.position?.z))
      ?? null;
    if (orderStation) {
      return {
        station: orderStation,
        position: orderStation.position,
        radius: SERVICE_COUNTER_MAX_DIST,
      };
    }
    const counter = instance?.counterShowcase?.counter;
    if (counter && Number.isFinite(counter.x) && Number.isFinite(counter.z)) {
      return { station: null, position: { x: counter.x, z: counter.z }, radius: SERVICE_COUNTER_MAX_DIST };
    }
    return null;
  }

  function getVenueInteraction(){
    if(disposed)return null;
    const {instance,position}=venues;
    if(instance){
      const venue=getVenue(instance.venueId)??activeVenueSpec;
      const primaryCounter=findPrimaryVenueCounter(venue,instance);
      const rawStations=instance.stations??venue?.stations??[];
      const allStations=rawStations.length>0
        ?rawStations
        :(primaryCounter?.position?[{id:'concierge',label:'服务前台',position:primaryCounter.position}]:[]);
      const picked=selectNearestServiceStation(position,allStations,{
        maxDistance:SERVICE_COUNTER_MAX_DIST,
        isBlockedByWall:(fromPos,toPos)=>isIndoorPathBlockedByWall(venue,fromPos,toPos),
      });
      const fallbackRaw=picked.station??instance.findStation(position);
      const exitDist=Math.hypot(position.x-instance.entrance.x,position.z-instance.entrance.z);
      const counterPos=fallbackRaw?.position??primaryCounter?.position??null;
      const counterDist=counterPos?Math.hypot(counterPos.x-position.x,counterPos.z-position.z):Infinity;
      const counterDirection=counterPos&&Number.isFinite(counterDist)?{
        x:counterDist>1e-5?(counterPos.x-position.x)/counterDist:0,
        z:counterDist>1e-5?(counterPos.z-position.z)/counterDist:-1,
        yaw:Math.atan2(counterPos.x-position.x,-(counterPos.z-position.z)),
        distance:Number(counterDist.toFixed(3)),
        position:{x:counterPos.x,z:counterPos.z},
      }:null;
      const serviceBlockedByWall=Boolean(fallbackRaw?.position&&isIndoorPathBlockedByWall(venue,position,fallbackRaw.position));
      const station=picked.station??(serviceBlockedByWall?null:fallbackRaw);
      const rawDist=station?.position?Math.hypot(position.x-station.position.x,position.z-station.position.z):Infinity;
      const stationDist=Number.isFinite(rawDist)?Number(rawDist.toFixed(3)):null;
      const exitOverlap=exitDist<=1.4&&Boolean(station);
      // Prefer valid non-wall-occluded counter service (<= 3.5m) over exit overlap.
      const atStation=Boolean(station)&&!serviceBlockedByWall&&rawDist<=SERVICE_COUNTER_MAX_DIST;
      const isYuefangTea=isYuefangTeaVenue(venue);
      const hasDiscoverableCounter=Boolean(primaryCounter)||(isYuefangTea&&Boolean(instance.counterShowcase?.counter));
      const counterHint=Boolean(hasDiscoverableCounter&&!atStation);
      return {
        venue,inside:true,position,
        station:atStation?station:null,
        atExit:exitDist<=1.4&&!atStation,
        counterHint,
        exitDist:Number(exitDist.toFixed(3)),
        stationDist:Number.isFinite(stationDist)?Number(stationDist.toFixed(3)):null,
        exitOverlap,
        serviceBlockedByWall,
        counterDirection,
        // Normal indoor exit is walking out through the doorway; only surface a button on reload fallback.
        exitButtonVisible:Boolean(blocked?.code==='venue-exit-chunk-reloading'),
        entryDiagnostics:venueEntryDiagnostics?{...venueEntryDiagnostics}:null,
      };
    }
    const at={x:player.x,y:player.groundY,z:player.z};
    const venue=findNearbyStaticVenue(at);
    if(venue)return outdoorVenueInteraction(venue,'static-authored',outdoorDoor,performance.now()/1000,
      doorCoordinates(venue.door,at),canUseVenuePortal(venue,at));
    const osm=findNearbyOsmVenueCandidate(at);
    if(!osm)return null;
    const osmCoords=doorCoordinates(osm.venue.door,at);
    if(osm.stableAnchor){
      if(osmCoords.s<-.9||osmCoords.s>3.4||Math.abs(osmCoords.u)>1.5)return null;
      const passable=canUseVenuePortal(osm.venue,at);
      return {...outdoorVenueInteraction(osm.venue,true,outdoorDoor,performance.now()/1000,osmCoords,passable),building:osm.building};
    }
    if(venueOpts?.buildDynamicVenueSpec||venueOpts?.queryNearbyBuildings){
      return {...outdoorVenueInteraction(osm.venue,'osm-dynamic',outdoorDoor,performance.now()/1000,osmCoords,false),building:osm.building};
    }
    return null;
  }

  function syncVenueFront(){
    const distance=venue=>Math.hypot(venue.door.x-player.x,venue.door.z-player.z);
    const nearby=stableVenueDoor(VENUES.filter(venue=>distance(venue)<=24),player,shownVenue);
    const venue=nearby??(shownVenue&&distance(shownVenue)<=36?shownVenue:null);
    shownVenue=venue;
    const door=venue?.door;
    const y=door&&walkingSurface(findEntry(door.x,door.z),door.x,door.z);
    venueFront.visible=Number.isFinite(y)&&Math.abs(y-player.groundY)<1.7;
    if(venueFront.visible){
      const behindX=door.x-.18*Math.sin(door.yaw),behindZ=door.z-.18*Math.cos(door.yaw);
      const supported=buildingAt(findEntry(behindX,behindZ),behindX,behindZ,y+1);
      const stall=!supported&&streetLife.findNearbyStreetLife(door.x,door.z,12)
        .find(s=>s.id===venue.anchorId&&Math.abs(s.y-y)<.6&&['tea','tofu','noodles'].includes(s.kind));
      if(!supported&&!stall){venueFront.visible=false;return;}
      doorAwning.visible=Boolean(stall);
      if(stall){
        const dx=stall.x-door.x,dz=stall.z-door.z;
        const along=dx*Math.cos(door.yaw)-dz*Math.sin(door.yaw);
        const across=dx*Math.sin(door.yaw)+dz*Math.cos(door.yaw);
        const canopyY=stall.y-y+2.56+stall.depth*.13;
        const rise=canopyY-2.53;
        doorAwning.position.set(along/2,2.53+rise/2,across/2);
        doorAwning.rotation.z=Math.atan(rise/(along||1));
        doorAwning.scale.set(Math.hypot(along,rise)+1.65,.12,Math.abs(across)+.65);
      }
      venueFront.position.set(door.x-renderOriginX,y,door.z-renderOriginZ);
      venueFront.rotation.y=door.yaw;
    }
  }

  function clampIndoorCameraPosition(pos,venue,clearance=0.28){
    const safeClearance=Math.max(0.18,Number.isFinite(clearance)?clearance:0.28);
    let x=finite(pos?.x)?pos.x:0;
    let z=finite(pos?.z)?pos.z:0;
    const layout=venue?.roomLayout;
    const width=layout?.footprint?.widthM??venue?.interior?.width??0;
    const depth=layout?.footprint?.depthM??venue?.interior?.depth??0;
    if(width>safeClearance*2&&depth>safeClearance*2){
      const halfW=width/2-safeClearance;
      const halfD=depth/2-safeClearance;
      x=clamp(x,-halfW,halfW);
      z=clamp(z,-halfD,halfD);
      const rooms=Array.isArray(layout?.rooms)?layout.rooms:[];
      if(rooms.length && !layout.openHall){
        const rawX=pos.x+width/2,rawZ=pos.z+depth/2;
        const room=rooms.find(r=>r?.bounds&&rawX>=r.bounds.x-0.05&&rawX<=r.bounds.x+r.bounds.width+0.05&&rawZ>=r.bounds.z-0.05&&rawZ<=r.bounds.z+r.bounds.depth+0.05);
        if(room?.bounds&&room.bounds.width>safeClearance*2&&room.bounds.depth>safeClearance*2){
          const minX=room.bounds.x+safeClearance-width/2;
          const maxX=room.bounds.x+room.bounds.width-safeClearance-width/2;
          const minZ=room.bounds.z+safeClearance-depth/2;
          const maxZ=room.bounds.z+room.bounds.depth-safeClearance-depth/2;
          x=clamp(x,minX,maxX);
          z=clamp(z,minZ,maxZ);
        }
      }
    }
    return {x,z};
  }

  // Horizontal ray vs yawed indoor collider boxes (same local axes convention as venue-runtime sweepBox).
  function raycastIndoorDistance(colliders,ox,oz,dirX,dirZ,maxDist,pad=0.16){
    const len=Math.hypot(dirX,dirZ);
    if(!(len>1e-6))return 0;
    const nx=dirX/len,nz=dirZ/len;
    let best=maxDist;
    for(const box of colliders||[]){
      if(!Number.isFinite(box?.halfX)||!Number.isFinite(box?.halfZ)||!Number.isFinite(box.cos)||!Number.isFinite(box.sin))continue;
      const px=ox-box.x,pz=oz-box.z;
      const lx=px*box.cos-pz*box.sin,lz=px*box.sin+pz*box.cos;
      const vx=nx*box.cos-nz*box.sin,vz=nx*box.sin+nz*box.cos;
      const hx=box.halfX+pad,hz=box.halfZ+pad;
      let tMin=0,tMax=best,hit=true;
      for(const [p,d,ext] of [[lx,vx,hx],[lz,vz,hz]]){
        if(Math.abs(d)<1e-9){if(Math.abs(p)>ext){hit=false;break;}continue;}
        const a=(-ext-p)/d,b=(ext-p)/d;
        tMin=Math.max(tMin,Math.min(a,b));
        tMax=Math.min(tMax,Math.max(a,b));
        if(tMin>tMax){hit=false;break;}
      }
      if(hit&&tMax>=0&&tMin<best)best=Math.max(0,tMin);
    }
    return best;
  }

  function isIndoorStanceClear(inst,pos,radius=0.38){
    if(!inst||!Number.isFinite(pos?.x)||!Number.isFinite(pos?.z))return false;
    for(const box of inst.colliders||[]){
      if(!Number.isFinite(box?.halfX))continue;
      const px=pos.x-box.x,pz=pos.z-box.z;
      const lx=px*box.cos-pz*box.sin,lz=px*box.sin+pz*box.cos;
      if(Math.abs(lx)<box.halfX+radius&&Math.abs(lz)<box.halfZ+radius)return false;
    }
    return true;
  }

  let previousVenueBoom=null;
  let venueCamOffsetX=0,venueCamOffsetZ=0;
  function syncVenueCamera(){
    const {x,y,z}=venues.position;
    const activeVenue=getVenue(venues.instance?.venueId)??activeVenueSpec;
    const inst=venues.instance;
    if(cameraMode!=='first'){
      // Third person: boom back along -forward from the avatar with indoor collider + room bounds clamping.
      venueCamOffsetX=0;venueCamOffsetZ=0;
      const fx=Math.sin(venueYaw),fz=-Math.cos(venueYaw);
      const height=activeVenue?.interior?.height ?? 3;
      const reach=indoorFraming(height,venueCamera.aspect).boom;
      const clearBoom=raycastIndoorDistance(inst?.colliders,x,z,-fx,-fz,reach,0.2);
      const raw={x:x-fx*clearBoom,z:z-fz*clearBoom};
      const clamped=clampIndoorCameraPosition(raw,activeVenue,0.28);
      let dx=clamped.x-x,dz=clamped.z-z;
      const rawLen=Math.hypot(dx,dz);
      if(rawLen>1e-6){
        const proj=clamp((dx*(-fx)+dz*(-fz)),0,reach);
        const ray=raycastIndoorDistance(inst?.colliders,x,z,-fx,-fz,proj+0.01,0.16);
        const limit=Math.min(proj,ray);
        const recovery=1-Math.exp(-10*Math.max(0,venueAvatarDt));
        const boom=previousVenueBoom==null || limit<=previousVenueBoom
          ? limit : previousVenueBoom+(limit-previousVenueBoom)*recovery;
        dx=-fx*boom;dz=-fz*boom;
      }else{dx=0;dz=0;}
      const camX=x+dx,camZ=z+dz;
      const boomLen=Math.hypot(dx,dz);
      previousVenueBoom=boomLen;
      const frame=indoorFraming(height,venueCamera.aspect,boomLen);
      venueCamera.position.set(camX,y+frame.eye,camZ);
      venueCamera.rotation.set(venuePitch-frame.tilt,-venueYaw,0,'YXZ');
      const showAvatar=boomLen>=0.5;
      venueCamera.userData.indoorThirdPerson=true;
      venueCamera.userData.indoorBoomLength=Number(boomLen.toFixed(3));
      inst?.syncPlayerAvatar?.({position:venues.position,yaw:venueAvatarYaw,moving:venueAvatarMoving,dt:venueAvatarDt,visible:showAvatar});
      return;
    }
    const clamped=clampIndoorCameraPosition({x,z},activeVenue,0.28);
    const targetOX=clamped.x-x;
    const targetOZ=clamped.z-z;
    // Clamp immediately when pressed toward a wall; smoothly recover when moving away.
    const blendX=Math.abs(targetOX)>Math.abs(venueCamOffsetX)?1:0.25;
    const blendZ=Math.abs(targetOZ)>Math.abs(venueCamOffsetZ)?1:0.25;
    venueCamOffsetX+=(targetOX-venueCamOffsetX)*blendX;
    venueCamOffsetZ+=(targetOZ-venueCamOffsetZ)*blendZ;
    venueCamera.position.set(x+venueCamOffsetX,y+1.58,z+venueCamOffsetZ);
    venueCamera.rotation.set(venuePitch,-venueYaw,0,'YXZ');
    previousVenueBoom=null;
    venueCamera.userData.indoorThirdPerson=false;
    venueCamera.userData.indoorBoomLength=0;
    inst?.syncPlayerAvatar?.({position:venues.position,yaw:venueAvatarYaw,moving:venueAvatarMoving,dt:venueAvatarDt,visible:false});
  }

  function computeVenueEntryYaw(venue,pos){
    const layout=venue?.roomLayout;
    const width=layout?.footprint?.widthM??venue?.interior?.width??0;
    const depth=layout?.footprint?.depthM??venue?.interior?.depth??0;
    const halfW=width/2,halfD=depth/2;
    const px=finite(pos?.x)?pos.x:0;
    const pz=finite(pos?.z)?pos.z:0;
    const rooms=Array.isArray(layout?.rooms)?layout.rooms:[];
    const pointInBounds=(x,z,b)=>b&&x>=b.x-0.05&&x<=b.x+b.width+0.05&&z>=b.z-0.05&&z<=b.z+b.depth+0.05;
    const isInteriorLocal=(lx,lz)=>{
      if(rooms.length&&!rooms.some(room=>pointInBounds(lx+halfW,lz+halfD,room?.bounds)))return false;
      if(typeof venues?.containsLocalPoint==='function'&&!venues.containsLocalPoint(lx,lz))return false;
      return true;
    };
    const isTargetValid=(lx,lz)=>isInteriorLocal(lx,lz)&&isInteriorLocal((px+lx)/2,(pz+lz)/2);
    const edge=layout?.entryPoint?.edge;
    const inwardX=edge==='west'?1:edge==='east'?-1:0;
    const inwardZ=edge==='north'?1:edge==='south'?-1:0;
    let tx=0,tz=0;
    if(rooms.length){
      const spawnRoom=rooms.find(room=>pointInBounds(px+halfW,pz+halfD,room?.bounds));
      if(spawnRoom?.bounds){
        const b=spawnRoom.bounds;
        const scx=b.x+b.width/2-halfW;
        const scz=b.z+b.depth/2-halfD;
        if(Math.hypot(scx-px,scz-pz)>=0.4&&isTargetValid(scx,scz)){
          tx=scx;
          tz=scz;
        }else if(inwardX||inwardZ){
          tx=px+inwardX*2;
          tz=pz+inwardZ*2;
        }
      }
      if(Math.hypot(tx-px,tz-pz)<0.4&&!isTargetValid(0,0)){
      let best=null,bestScore=-Infinity;
      let bestFallback=null,bestFallbackScore=-Infinity;
      for(const room of rooms){
        const b=room?.bounds;
        if(!b)continue;
        const area=Math.max(0,b.width)*Math.max(0,b.depth);
        const cx=b.x+b.width/2-halfW;
        const cz=b.z+b.depth/2-halfD;
        if(area>bestFallbackScore){bestFallbackScore=area;bestFallback={cx,cz};}
        if(isTargetValid(cx,cz)&&area>bestScore){bestScore=area;best={cx,cz};}
      }
      if(best){
        tx=best.cx;
        tz=best.cz;
      }else{
        let stepped=false;
        if(inwardX||inwardZ){
          for(const d of [1.2,0.8,0.5]){
            const sx=px+inwardX*d,sz=pz+inwardZ*d;
            if(isTargetValid(sx,sz)){tx=sx;tz=sz;stepped=true;break;}
          }
        }
        if(!stepped&&bestFallback&&isInteriorLocal(bestFallback.cx,bestFallback.cz)){
          tx=bestFallback.cx;
          tz=bestFallback.cz;
        }else if(!stepped){
          tx=px;
          tz=pz;
        }
      }
      }
    }
    let dx=tx-px,dz=tz-pz;
    if(Math.hypot(dx,dz)<0.05){
      const edge=layout?.entryPoint?.edge;
      if(edge==='north'){dx=0;dz=1;}
      else if(edge==='south'){dx=0;dz=-1;}
      else if(edge==='west'){dx=1;dz=0;}
      else if(edge==='east'){dx=-1;dz=0;}
      else{dx=0;dz=-1;}
    }
    const yaw=Math.atan2(dx,-dz);
    return Number.isFinite(yaw)?yaw:0;
  }

  function enterVenue(portalIdOrVenue,building=null){
    const position={x:player.x,y:player.groundY,z:player.z};
    let dynamicVenue=portalIdOrVenue&&typeof portalIdOrVenue==='object'?portalIdOrVenue:null;
    let resolvedBuilding=building;
    const portalId=dynamicVenue?dynamicVenue.portalId:portalIdOrVenue;
    if(!dynamicVenue&&typeof portalId==='string'&&!VENUES.some(v=>v.portalId===portalId)){
      const osm=findNearbyOsmVenueCandidate(position);
      if(osm&&osm.venue.portalId===portalId){
        dynamicVenue=osm.venue;
        resolvedBuilding=resolvedBuilding??osm.building;
      }
    }
    // The transition controller stores a street-side return point and checks it twice.
    // Verify the actual crossing to that point before supplying it as the return anchor.
    let returnPoint=position;
    const authored=!dynamicVenue&&VENUES.find(v=>v.portalId===portalId);
    if(authored){
      const {s,u}=doorCoordinates(authored.door,position);
      if(s<-.65||s>2.8||Math.abs(u)>1.3||!canUseVenuePortal(authored,position))return false;
      if(s<0){
        const {x,z,yaw}=authored.door;
        returnPoint={x:x+.45*Math.sin(yaw),y:position.y,z:z+.45*Math.cos(yaw)};
      }
    }else if(dynamicVenue){
      const {s,u}=doorCoordinates(dynamicVenue.door,position);
      if(s<0&&Math.abs(u)<=1.25){
        const {x,z,yaw}=dynamicVenue.door;
        returnPoint={x:x+.55*Math.sin(yaw)+u*Math.cos(yaw),y:position.y,z:z+.55*Math.cos(yaw)-u*Math.sin(yaw)};
      }
    }
    const ticket=venues.beginEnter(dynamicVenue
      ?{portalId,venue:dynamicVenue,position:returnPoint,active:true}
      :{portalId,position:returnPoint,active:true});
    if(!ticket)return false;
    try{
      const instance=createVenueInstance(THREE,{...(dynamicVenue?{venue:dynamicVenue}:{venueId:ticket.venueId}),quality:qualityMode,playerAppearance:playerLook});
      if(!venues.completeEnter(ticket,instance,returnPoint))return false;
    }catch(error){
      venues.cancelEnter(ticket);
      console.warn('Venue preparation failed',error);
      return false;
    }
    const resolvedVenue=dynamicVenue??getVenue(ticket.venueId);
    activeVenueSpec=resolvedVenue;
    spawnChunkHydrated=true;
    spawnChunkHydratePromise=null;
    travelVersion++;
    cancelSpawnCameraWarmup();
    activeVenueLease?.release();
    const supportChunks=collectVenueSupportChunks(resolvedVenue,position);
    activeVenueLease=acquireLocalVenueLease(supportChunks);
    const queuedLease=activeVenueLease;
    const enterArgs={position,venue:resolvedVenue,isDynamic:Boolean(dynamicVenue),building:resolvedBuilding,supportChunks};
    venueSessionChain=venueSessionChain.then(async()=>{
      if(disposed)return;
      const st=venueSession.getSnapshot().state;
      if(st==='entering')venueSession.cancel();
      else if(st==='inside')await venueSession.exit({venue:resolvedVenue}).catch(()=>{});
      if(disposed||activeVenueSpec!==resolvedVenue||activeVenueLease!==queuedLease)return;
      pendingVenueLease=queuedLease;
      await venueSession.enter(enterArgs);
    }).catch(()=>{});
    stopMovement();
    setAutoWalk(false);
    pendingCameraPortalTransition=true;
    cancelSpawnCameraWarmup();
    venueEntryYaw=finite(player.yaw)?player.yaw:0;
    osmVenueCache=null;
    const teaEntry=isYuefangTeaVenue(resolvedVenue)
      ?resolveTeaEntry({venue:resolvedVenue,instance:venues.instance,position:venues.position})
      :null;
    previousVenueBoom=null;
    const hall=resolvedVenue?.roomLayout?.openHall;
    venueCamera.far=hall ? Math.ceil(Math.hypot(resolvedVenue.interior.width,resolvedVenue.interior.depth))+2 : 35;
    venueCamera.updateProjectionMatrix();
    const initialSpawn={x:venues.position.x,z:venues.position.z};
    if(teaEntry&&Number.isFinite(teaEntry.x)&&Number.isFinite(teaEntry.z)){
      const clamped=clampIndoorCameraPosition({x:teaEntry.x,z:teaEntry.z},resolvedVenue,0.28);
      venues.setIndoorPosition?.(clamped);
      venueYaw=Number.isFinite(teaEntry.yaw)?teaEntry.yaw:computeVenueEntryYaw(resolvedVenue,venues.position);
      venuePitch=Number.isFinite(teaEntry.pitch)?clamp(teaEntry.pitch,-0.35,0.25):0;
    }else{
      venueYaw=computeVenueEntryYaw(resolvedVenue,venues.position);
      venuePitch=0;
    }
    // Separate indoor spawn stance from the exit trigger zone along a clear interior aisle toward the counter.
    const inst=venues.instance;
    const entrance=inst?.entrance;
    const primaryCounter=findPrimaryVenueCounter(resolvedVenue,inst);
    let spawnExitDist=entrance?Math.hypot(venues.position.x-entrance.x,venues.position.z-entrance.z):Infinity;
    const initialExitOverlap=spawnExitDist<=1.45;
    let stanceAdjusted=false;
    if(initialExitOverlap&&entrance){
      const aimTarget=primaryCounter?.position??{
        x:venues.position.x+Math.sin(venueYaw)*2.2,
        z:venues.position.z-Math.cos(venueYaw)*2.2,
      };
      const dx=aimTarget.x-venues.position.x,dz=aimTarget.z-venues.position.z,dist=Math.hypot(dx,dz);
      if(dist>0.1){
        const ux=dx/dist,uz=dz/dist;
        for(const advance of [1.65,1.25,0.9,0.55]){
          const stepLen=Math.min(advance,Math.max(0,dist-0.85));
          if(stepLen<0.35)continue;
          const cand=clampIndoorCameraPosition({x:venues.position.x+ux*stepLen,z:venues.position.z+uz*stepLen},resolvedVenue,0.32);
          if(isIndoorPathBlockedByWall(resolvedVenue,venues.position,cand))continue;
          const candExitDist=Math.hypot(cand.x-entrance.x,cand.z-entrance.z);
          if(candExitDist>spawnExitDist+0.25){
            if(!authored)venues.setIndoorPosition?.(cand);
            spawnExitDist=candExitDist;
            stanceAdjusted=true;
            break;
          }
        }
      }
      if(primaryCounter?.position&&!isIndoorPathBlockedByWall(resolvedVenue,venues.position,primaryCounter.position)){
        const cdx=primaryCounter.position.x-venues.position.x,cdz=primaryCounter.position.z-venues.position.z;
        if(Math.hypot(cdx,cdz)>0.1)venueYaw=Math.atan2(cdx,-cdz);
      }
    }
    venueYaw=resolveHospitalEntryYaw(venues.instance,venueYaw);
    // Ensure indoor landing stance clears furniture and lies outside the exit rearm trigger while facing clear main space.
    // Dynamic OSM layouts place entrance on a template boundary; nudge those spawns clear of colliders/exit overlap.
    // Authored venues use their curated interior.entrance directly (entry-bounce guard handles threshold overlap).
    if(entrance&&inst&&!authored){
      const edge=resolvedVenue?.roomLayout?.entryPoint?.edge;
      const inwardYaw=edge==='north'?Math.PI:edge==='east'?-Math.PI/2:edge==='west'?Math.PI/2:0;
      if(hall){
        const fx=Math.sin(inwardYaw),fz=-Math.cos(inwardYaw);
        const reach=indoorFraming(resolvedVenue.interior.height,venueCamera.aspect).boom;
        const advance=raycastIndoorDistance(inst.colliders,entrance.x,entrance.z,fx,fz,reach,0.4);
        if(advance>1.5){
          venues.setIndoorPosition({x:entrance.x+fx*advance,z:entrance.z+fz*advance});
          spawnExitDist=advance;
          stanceAdjusted=true;
        }
      }
      const ray=(yaw,max,pad=0.28)=>raycastIndoorDistance(inst.colliders,venues.position.x,venues.position.z,Math.sin(yaw),-Math.cos(yaw),max,pad);
      if(spawnExitDist<=1.45||!isIndoorStanceClear(inst,venues.position,0.36)){
        const dirs=[];
        if(primaryCounter?.position)dirs.push({x:primaryCounter.position.x-venues.position.x,z:primaryCounter.position.z-venues.position.z});
        dirs.push({x:Math.sin(venueYaw),z:-Math.cos(venueYaw)},{x:Math.sin(inwardYaw),z:-Math.cos(inwardYaw)});
        let placed=false;
        for(const d of dirs){
          if(placed)break;
          const len=Math.hypot(d.x,d.z);
          if(len<0.05)continue;
          for(const adv of [2.1,1.7,1.3,0.9]){
            const cand=clampIndoorCameraPosition({x:venues.position.x+d.x/len*adv,z:venues.position.z+d.z/len*adv},resolvedVenue,0.36);
            const candDist=Math.hypot(cand.x-entrance.x,cand.z-entrance.z);
            if(candDist<=Math.max(1.5,spawnExitDist-0.1)&&spawnExitDist<=1.45)continue;
            if(isIndoorPathBlockedByWall(resolvedVenue,venues.position,cand)||!isIndoorStanceClear(inst,cand,0.38))continue;
            venues.setIndoorPosition?.(cand);
            spawnExitDist=candDist;stanceAdjusted=true;placed=true;
            break;
          }
        }
      }
      if(!teaEntry&&(hall||ray(venueYaw,4.5)<1.6)){
        const rooms=Array.isArray(resolvedVenue?.roomLayout?.rooms)?resolvedVenue.roomLayout.rooms:[];
        const width=resolvedVenue?.roomLayout?.footprint?.widthM??resolvedVenue?.interior?.width??0;
        const depth=resolvedVenue?.roomLayout?.footprint?.depthM??resolvedVenue?.interior?.depth??0;
        const largest=[...rooms].sort((a,b)=>(b?.bounds?.width??0)*(b?.bounds?.depth??0)-(a?.bounds?.width??0)*(a?.bounds?.depth??0))[0];
        const candidates=[inwardYaw];
        if(primaryCounter?.position){
          const cdx=primaryCounter.position.x-venues.position.x,cdz=primaryCounter.position.z-venues.position.z;
          if(Math.hypot(cdx,cdz)>0.2)candidates.push(Math.atan2(cdx,-cdz));
        }
        if(largest?.bounds){
          const lx=largest.bounds.x+largest.bounds.width/2-width/2,lz=largest.bounds.z+largest.bounds.depth/2-depth/2;
          if(Math.hypot(lx-venues.position.x,lz-venues.position.z)>0.3)candidates.push(Math.atan2(lx-venues.position.x,-(lz-venues.position.z)));
        }
        for(let k=0;k<8;k++)candidates.push(venueYaw+k*Math.PI/4);
        let bestYaw=venueYaw,bestScore=indoorSightScore(venueYaw,inwardYaw,ray);
        for(const y of candidates){
          const score=indoorSightScore(y,inwardYaw,ray);
          if(score>bestScore){bestScore=score;bestYaw=y;}
        }
        if(bestYaw!==venueYaw){venueYaw=bestYaw;venuePitch=0;}
      }
    }
    venueAvatarYaw=venueYaw;
    venueAvatarMoving=false;
    venueAvatarDt=0;
    Object.assign(outdoorDoor,{armed:false,cooldownUntilSec:performance.now()/1000+1.2,lastDoor:resolvedVenue?.door??outdoorDoor.lastDoor});
    const finalCounterDist=primaryCounter?.position
      ?Math.hypot(primaryCounter.position.x-venues.position.x,primaryCounter.position.z-venues.position.z)
      :null;
    if(entrance)spawnExitDist=Math.hypot(venues.position.x-entrance.x,venues.position.z-entrance.z);
    if(!authored&&initialExitOverlap)stanceAdjusted=true;
    venueEntryDiagnostics={
      venueId:resolvedVenue?.id??inst?.venueId??null,
      entryYaw:Number(venueYaw.toFixed(4)),
      initialSpawn,
      spawnPosition:{x:Number(venues.position.x.toFixed(3)),z:Number(venues.position.z.toFixed(3))},
      entrance:entrance?{x:entrance.x,z:entrance.z}:null,
      counterPosition:primaryCounter?.position?{x:primaryCounter.position.x,z:primaryCounter.position.z}:null,
      counterReachableRadius:primaryCounter?.radius??null,
      counterDistance:finalCounterDist!=null?Number(finalCounterDist.toFixed(3)):null,
      initialExitOverlap,
      exitOverlap:spawnExitDist<=1.4,
      stanceAdjusted,
    };
    venueThresholdState=entrance
      ?{armed:Boolean(evaluateThresholdExit({armed:false},entrance,venues.position).armed)}
      :{armed:false};
    if(deliveryPickupMarker)deliveryPickupMarker.visible=false;
    syncVenueCamera();
    return true;
  }

  function exitVenue({explicit=false,natural=false}={}){
    if(venues.state!=='inside')return false;
    const landing=venues.exit({active:true,explicit:Boolean(explicit)});
    if(!landing){
      // If outdoor support chunks were evicted while inside, trigger reload without destroying the indoor session.
      const reloadPoints=[activeVenueSpec?.door,...(activeVenueSpec?.outdoorReturnPoints??[])];
      let reloadingChunk=false;
      for(const pt of reloadPoints){
        if(!pt||!Number.isFinite(pt.x)||!Number.isFinite(pt.z))continue;
        for(const key of supportChunkKeys(pt.x,pt.z)){
          if(!entries.has(key)&&chunkSources[key]){
            reloadingChunk=true;
            void loadChunkKey(key,true);
          }
        }
      }
      if(reloadingChunk){
        blocked={
          code:'venue-exit-chunk-reloading',
          reason:'venue-exit-chunk-reloading',
          recoverable:true,
          message:'室外地块正在重载复验，请稍候再次点击出门。',
        };
      }
      return false;
    }
    const exitingVenue=activeVenueSpec;
    const door=exitingVenue?.door;
    const {x:nx,z:nz}=door?.normal??{};
    const normalLength=Number.isFinite(nx)&&Number.isFinite(nz)?Math.hypot(nx,nz):0;
    const hasNormal=Number.isFinite(normalLength)&&normalLength>1e-4;
    const walkOut=natural&&exitingVenue?.portalId?.startsWith('venue:osm-');
    let exitLanding=landing,exitYaw;
    if(walkOut&&(hasNormal||Number.isFinite(door?.yaw))){
      // Positive s in doorCoordinates points from the threshold toward the street.
      const ux=hasNormal?nx/normalLength:Math.sin(door.yaw);
      const uz=hasNormal?nz/normalLength:Math.cos(door.yaw);
      // Leave room for the camera only where the entire step out is walkable.
      let fallbackLanding,probeCamera,probeRig,probePassage;
      exitYaw=Math.atan2(ux,-uz);
      for(const distance of [1.6,2.0,2.5,3.0,3.5,4.0,1.2,.8,.4]){
        const target={x:landing.x+ux*distance,z:landing.z+uz*distance};
        const path=bodyWalk(landing,target,{countProbes:false,checkVehicles:true});
        if(!path.allowed||!standingSupport(path.last,{endpointClear:true}))continue;
        if(nearestRoadSurface(findEntry(target.x,target.z),target.x,target.z,path.last.y)?.role==='carriageway')continue;
        const candidate={...landing,x:target.x,y:path.last.y,z:target.z};
        fallbackLanding??=candidate;
        exitLanding=fallbackLanding;
        if(cameraMode!=='third')break;

        // Probe a fresh outdoor frame without moving the live camera or its children.
        probeCamera??=new THREE.PerspectiveCamera();
        probeCamera.copy(camera,false);
        probeRig??=createThirdPersonRig(probeCamera);
        probeRig.reset();
        probePassage??=createPassageCameraClearance(probeCamera);
        const {eyeY,shoulderY}=playerMade.getBodyAnchors?.()??CHARACTER_BODY;
        const occluders=cameraOccludersAt({...target,y:candidate.y+eyeY},orbitDistance+4);
        const x=target.x-renderOriginX,z=target.z-renderOriginZ;
        const support=inWuyi(target.x,target.z)?authoredSurface(target.x,target.z,candidate.y):null;
        const passage=isCameraPassage(support);
        const passageEyeY=passage?probePassage.eyeY({x,z,supportY:support.y,feetY:candidate.y,
          eyeOffset:eyeY-WALKING_EYE_HEIGHT,occluders}):null;
        probePassage.setNear(0,passage?{thirdPerson:true,occluders}:undefined);
        const view=probeRig.update({
          x,y:candidate.y,z,yaw:exitYaw,passageEyeY,
          pitch:clampCameraPitch(candidate.pitch??player.pitch),dt:0,occluders,portalTransition:true,
          orbitMeters:orbitDistance,anchorHeight:eyeY,eyeHeight:eyeY,targetHeight:shoulderY,
          portraitAdaptive:!passage,cinematicShoulder:passage||(camera.aspect>0&&camera.aspect<.75)?0:.26,
          livingFeel:resolveCameraLivingFeel(0).params,baseFov,
          groundAt:(x,z)=>sampleAt(x+renderOriginX,z+renderOriginZ),
        });
        if(view.planarDistance>=1.8&&view.hideAvatar===false&&view.finalCornerHits===0){
          exitLanding=candidate;
          break;
        }
      }
    }
    Object.assign(outdoorDoor,{armed:false,cooldownUntilSec:performance.now()/1000+1.2,lastDoor:exitingVenue?.door??outdoorDoor.lastDoor});
    venueAvatarMoving=false;
    activeVenueSpec=null;
    venueThresholdState={armed:false};
    pendingVenueLease=null;
    osmVenueCache=null;
    venueSessionChain=venueSessionChain.then(async()=>{
      if(disposed)return;
      const st=venueSession.getSnapshot().state;
      if(st==='entering')venueSession.cancel();
      else if(st==='inside')await venueSession.exit({venue:exitingVenue,landing:exitLanding});
    }).catch(()=>{});
    activeVenueLease?.release();
    activeVenueLease=null;
    clockSuspended=false;
    blocked=null;
    renderer.renderLists?.dispose();
    Object.assign(player,{...exitLanding,groundY:exitLanding.y,safe:{...exitLanding}});
    if(finite(exitYaw)){
      player.yaw=exitYaw;
      playerMade.root.rotation.y=-player.yaw;
    }else if(finite(venueEntryYaw)){
      player.yaw=venueEntryYaw;
    }
    venueEntryYaw=null;
    playerMade.root.position.set(exitLanding.x,exitLanding.y,exitLanding.z);
    stopMovement();
    stride.reset();
    cameraRig.reset();
    pendingCameraPortalTransition=true;
    rebaseIfNeeded();
    requestNeighborhood();
    updateCamera();
    return true;
  }

  function venueServicePosition(token){
    if(!venues.validateServiceToken(token))return null;
    const venue=getVenue(token.venueId)??activeVenueSpec;
    if(!venue?.anchorId)return null;
    return streetLife.findNearbyStreetLife(venue.door.x,venue.door.z,40)
      .find(spot=>spot.id===venue.anchorId&&Math.abs(spot.y-player.groundY)<1.2)??null;
  }
  function bodyWalk(from,to,{countProbes=true,spacing=.14,checkVehicles=false}={}){
    return traceWalk(from,to,{spacing,probeStep:(a,b)=>{
      if(countProbes)autoSteering.probes++;
      return supportedWalkStep(a,b,{loadMissing:false,checkVehicles});
    }});
  }
  async function walkingNetwork(roads,{isCurrent=()=>true}={}){
    const checkRequest=()=>{if(!isCurrent())throw new Error('navigation-cancelled');};checkRequest();
    if(walkingGraphCache?.roads===roads&&walkingGraphCache.revision===spatialRevision)return walkingGraphCache;
    if(pendingWalkingNetwork?.roads===roads&&pendingWalkingNetwork.revision===spatialRevision&&pendingWalkingNetwork.isCurrent())return pendingWalkingNetwork.promise;
    const revision=spatialRevision;
    // Scope the broad phase to this immutable build. Use the actual bounds of
    // each owner's index, including geometry spanning neighbouring tile edges.
    // Keep all support owners for water and bridge tests.
    const cells=new Map(),pad=1+ACTOR_BODY.radius;
    const obstacleOwners=(x,z)=>{
      const left=Math.floor(x/32)*32,top=Math.floor(z/32)*32;
      let row=cells.get(top);
      if(!row)cells.set(top,row=new Map());
      if(row.has(left))return row.get(left);
      const possible=(index,items)=>items?.length&&(!index?.isCurrent(items)||
        !index.overlaps||index.overlaps(left-pad,top-pad,left+32+pad,top+32+pad));
      const owners=[];
      for(const owner of entries.values()){
        if(possible(owner.furnitureIndex,owner.furniture)||possible(owner.buildingIndex,owner.buildings))owners.push(owner);
      }
      row.set(left,owners);
      return owners;
    };
    const query=createWalkQuery({
      surfaceAt:(x,z,y)=>walkingSurface(findEntry(x,z),x,z,y),
      occupancyAt:(x,z,y)=>staticOccupancy(findEntry(x,z),x,z,y,undefined,obstacleOwners(x,z)),
      isCurrent:()=>{checkRequest();return !disposed&&spatialRevision===revision;},
    });
    query.obstacleOwners=obstacleOwners;
    const footwayElevations=scenicFootwayElevations(entries.values());
    const roadHeight=p=>walkingSurface(findEntry(p.x,p.z),p.x,p.z,footwayElevations.get(p.id)??p.y);
    const {nativeAreaEdges,nativeAreaNodes}=sourceAreaBindings([...entries.values()].flatMap(entry=>entry.elevatedPublicAreas??[]));
    const loadedRoads=[...entries.values()].flatMap(e=>e.roads);
    const roadsideQuery={
      surfaceAt:p=>{
        const entry=findEntry(p.x,p.z);
        if(!entry||!Number.isFinite(p?.y))return null;
        const y=query.surfaceAt(p.x,p.z,p.y);
        return Number.isFinite(y)?y:null;
      },
      occupancyAt:p=>{
        const entry=findEntry(p.x,p.z);
        if(!entry)return {code:'unloaded-terrain'};
        return query.occupancyAt(p.x,p.z,p.y)??null;
      },
      isWater:p=>{
        const entry=findEntry(p.x,p.z);
        return entry?Boolean(waterAt(entry,p.x,p.z,p.y)):false;
      },
      isBlocked:p=>{
        const entry=findEntry(p.x,p.z);
        return entry?Boolean(buildingsAt(p.x,p.z,p.y,obstacleOwners(p.x,p.z))):false;
      },
      segmentClear:(a,b)=>staticWalk(a,b,query).allowed,
    };
    const task=buildWalkNetwork(roads,fittedConnections(),{loadedRoads,roadsideQuery,nativeAreaEdges,nativeAreaNodes,sourceFootways:scenicSourceFootways,bodyTrace:(a,b)=>bodyWalk(a,b,{countProbes:false}),
      bridgeContactTrace:(a,b)=>bodyWalk(a,b,{countProbes:false,spacing:.07}),
      prepareConnections:(records,{checkpoint,trace})=>fitSourceConnections(records,{checkpoint,trace,supportAt:(record,p)=>{
        if(record.layoutPolicy==='source-interface')return connectionStanding(record,p,{query,maxVertical:.2});
        const footprint=sourceFootprintFor(record,p.level);return footprint?standingSupport(p,{query,footprint,maxVertical:.2,maxStep:.2}):null;
      }}).then(result=>({...result,connections:result.connections.map(c=>bindConnectionPlaces(c,p=>authoredSurface(p.x,p.z,p.y))),evidence:{...result.evidence,supportCompilations:sourceFootprintEvidence()}})),
      trace:(a,b)=>staticWalk(a,b,query),standingAt:(p,record)=>connectionStanding(record,p,{query,maxVertical:.2}),roadHeight,isCurrent:()=>{checkRequest();return !disposed&&spatialRevision===revision;},
    }).then(value=>{checkRequest();if(disposed||spatialRevision!==revision)throw new Error('navigation-environment-changed');const sampling=query.evidence();query.dispose();value.evidence.sampling={...query.evidence(),retainedBeforeRelease:sampling.retained,released:true};walkingGraphCache={...value,loadedRoads,routeChecks:new Map(),roads,revision};return walkingGraphCache;}).finally(()=>{query.dispose();if(pendingWalkingNetwork?.promise===task)pendingWalkingNetwork=null;});
    pendingWalkingNetwork={roads,revision,isCurrent:()=>!disposed&&spatialRevision===revision&&isCurrent(),promise:task};return task;
  }
  function atRoadNode(candidate,id){
    return candidate.edge.network==='road'&&(candidate.edge.fromId===id||candidate.edge.toId===id)&&candidate.horizontalDistance<1e-6;
  }
  function pendingRouteChunks(route){
    const keys=new Set();
    for(const item of route.physicalValidation.deferred){
      const segment=item.from&&item.to?item:route.segments.find(s=>s.edgeId===item.edgeId&&s.fromT===item.fromT&&s.toT===item.toT)??route.segments.find(s=>s.edgeId===item.edgeId);
      if(!segment)continue;
      const {from,to}=segment;
      for(const {fromT,toT} of item.ranges){
        const t=(fromT+toT)/2,x=from.x+(to.x-from.x)*t,z=from.z+(to.z-from.z)*t;
        for(const key of supportChunkKeys(x,z))if(chunkSources[key]&&!entries.has(key))keys.add(key);
      }
    }
    return [...keys];
  }
  function quantizeDirectedSegmentKey(a,b){
    const q=v=>Math.round((Number(v)||0)*2);
    return `${q(a?.x)},${q(a?.z)}->${q(b?.x)},${q(b?.z)}`;
  }
  function pruneExpiredBlockedSegments(){
    for(const [k,entry] of blockedSegments){
      if(entry.expiresAt<=autoWalkClockSec)blockedSegments.delete(k);
    }
  }
  function recordBlockedSegment(fromPt,toPt,blockedAt,kind='static',segmentIndex=routeIndex){
    if(!fromPt||!toPt)return null;
    const dirKey=quantizeDirectedSegmentKey(fromPt,toPt);
    const dx=toPt.x-fromPt.x,dz=toPt.z-fromPt.z,len=Math.hypot(dx,dz)||1;
    const entry={
      dirKey,
      from:{x:fromPt.x,y:fromPt.y??player.groundY,z:fromPt.z},
      to:{x:toPt.x,y:toPt.y??player.groundY,z:toPt.z},
      ux:dx/len,uz:dz/len,
      blockedAt:{x:blockedAt?.x??fromPt.x,y:blockedAt?.y??player.groundY,z:blockedAt?.z??fromPt.z},
      radius:kind==='vehicle'?2.0:2.4,
      kind,
      segmentIndex,
      recordedAt:autoWalkClockSec,
      expiresAt:kind==='vehicle'?autoWalkClockSec+VEHICLE_BLOCK_TTL_SEC:Infinity,
    };
    const prev=blockedSegments.get(dirKey);
    if(prev&&prev.kind==='static'&&kind==='vehicle')return prev;
    if(!prev&&blockedSegments.size>=64){
      const oldestKey=blockedSegments.keys().next().value;
      if(oldestKey!==undefined)blockedSegments.delete(oldestKey);
    }
    blockedSegments.set(dirKey,entry);
    return entry;
  }
  function pointToSegmentDist2D(px,pz,ax,az,bx,bz){
    const dx=bx-ax,dz=bz-az,len2=dx*dx+dz*dz;
    if(len2<=1e-9)return Math.hypot(px-ax,pz-az);
    const t=clamp(((px-ax)*dx+(pz-az)*dz)/len2,0,1);
    return Math.hypot(px-(ax+dx*t),pz-(az+dz*t));
  }
  function segmentHitsBlockedZone(segFrom,segTo,entriesList){
    if(!entriesList?.length||!segFrom||!segTo)return false;
    const dx=segTo.x-segFrom.x,dz=segTo.z-segFrom.z,len=Math.hypot(dx,dz);
    if(len<=1e-6)return false;
    const ux=dx/len,uz=dz/len;
    const segKey=quantizeDirectedSegmentKey(segFrom,segTo);
    for(const entry of entriesList){
      if(entry.expiresAt<=autoWalkClockSec)continue;
      // Preserve bidirectional edges: only reject segments heading in the same direction (dot > 0.2).
      const dot=ux*entry.ux+uz*entry.uz;
      if(dot<=0.2)continue;
      if(segKey===entry.dirKey)return true;
      const d=pointToSegmentDist2D(entry.blockedAt.x,entry.blockedAt.z,segFrom.x,segFrom.z,segTo.x,segTo.z);
      if(d<=entry.radius)return true;
    }
    return false;
  }
  // The service marker stays fixed. Only a loaded, body-clear entrance can
  // become an execution endpoint, including after a manual or vehicle replan.
  async function planPoiAccess(roads,originalTarget,options,access){
    const {interactionRadius,isCurrent,targetId}=options;
    const {streetAnchorId,entrances=[],metro}=access;
    const entry=findEntry(originalTarget.x,originalTarget.z);
    const rack=streetAnchorId&&entry?.furniture?.find(f=>f.kind==='street-life'&&f.id===streetAnchorId&&
      f.x===originalTarget.x&&f.z===originalTarget.z);
    const reject=reason=>({reachable:false,reason,targetId,originalTarget,points:[],distance:0,withinServiceRange:false});
    if(!entry)return {...reject('target-chunk-unloaded'),targetChunkUnloaded:true,pendingChunks:[keyAt(originalTarget.x,originalTarget.z)]};
    if(access.requireDock&&!rack)return reject('target-access-rejected');
    if(rack&&Number.isFinite(originalTarget.y)&&Math.abs(originalTarget.y-(rack.minY+.2))>.65)return reject('unreachable-target-layer');
    const refY=Number.isFinite(originalTarget.y)?originalTarget.y:
      rack?rack.minY+.2:walkingSurface(entry,originalTarget.x,originalTarget.z,player.groundY);
    if(!Number.isFinite(refY)&&!metro)return reject('unreachable-target-layer');
    const candidates=[];
    const gap=p=>Math.hypot(p.x-originalTarget.x,p.z-originalTarget.z);
    const add=(point,kind,connectionId=null)=>{
      if(!point||![point.x,point.z].every(Number.isFinite)||gap(point)>interactionRadius)return;
      const owner=findEntry(point.x,point.z);
      if(!owner)return;
      const y=Number.isFinite(point.y)?point.y:refY??walkingSurface(owner,point.x,point.z,player.groundY);
      if(!Number.isFinite(y)||Number.isFinite(refY)&&Math.abs(y-refY)>.65)return;
      const support=standingSupport({x:point.x,y,z:point.z},{maxVertical:0.65,endpointClear:true});
      if(!support||Number.isFinite(refY)&&Math.abs(support.y-refY)>.65)return;
      const pose={x:point.x,y:support.y,z:point.z};
      if(collisionReason(pose.x,pose.z,false,pose.y,pose,{loadMissing:false,resolvedY:pose.y}))return;
      candidates.push({pose,kind,connectionId});
    };
    add(originalTarget,'center',options.connectionId);
    for(const ent of Array.isArray(entrances)?entrances:[])add(ent?.world??ent,'declared-entrance',ent?.connectionId);
    if(metro){
      for(const along of [-metro.profile.approach,-metro.profile.approach/2]){
        add(entrancePoint(metro,along),'declared-entrance');
      }
    }
    if(rack){
      // Sample the actual oriented collider faces, never an arbitrary ring
      // across a wall. Check the remaining space up to the service face.
      const faces=[];
      for(const sign of [-1,1])for(const [dx,dz,half] of [
        [rack.alongX,rack.alongZ,rack.halfAlong],[-rack.alongZ,rack.alongX,rack.halfAcross],
      ]){
        const offset=half+ACTOR_BODY.radius+ACTOR_BODY.gap/2+.15;
        const p={x:rack.x+sign*dx*offset,z:rack.z+sign*dz*offset,y:refY};
        if(gap(p)>interactionRadius)continue;
        const face={x:rack.x+sign*dx*half,z:rack.z+sign*dz*half,y:refY};
        const r=ACTOR_BODY.radius;
        const blocked=[...entries.values()].some(e=>{
          const nearby=e.furnitureIndex?.query(Math.min(p.x,face.x)-r,Math.min(p.z,face.z)-r,
            Math.max(p.x,face.x)+r,Math.max(p.z,face.z)+r)??e.furniture??[];
          return segmentHitsFurniture({furniture:nearby.filter(f=>f!==rack)},p,face,null,ACTOR_BODY);
        });
        if(blocked||buildingsAt(face.x,face.z,refY))continue;
        faces.push(p);
      }
      faces.sort((a,b)=>Math.hypot(a.x-player.x,a.z-player.z)-Math.hypot(b.x-player.x,b.z-player.z));
      for(const p of faces)add(p,'verified-perimeter');
    }
    if(!rack&&!metro&&!options.connectionId&&candidates.some(c=>c.kind==='center')){
      // A short bend may avoid an obstruction on the straight road-to-POI
      // segment. The service side must itself remain reachable from the bend.
      const radius=Math.min(interactionRadius,2.5);
      for(let i=0;i<8;i++){
        const a=i*Math.PI/4;
        const p={x:originalTarget.x+Math.sin(a)*radius,z:originalTarget.z-Math.cos(a)*radius};
        add(p,'verified-perimeter');
      }
    }
    const candidateAttempts=[];
    let failure;
    const revision=spatialRevision;
    for(const {pose,kind,connectionId} of candidates.slice(0,10)){
      if(kind==='verified-perimeter'&&!rack&&!bodyWalk(pose,{...originalTarget,y:refY},{countProbes:false}).allowed)continue;
      const route=await planWalkingRoute(roads,pose,{...options,connectionId,requireClearEnd:true});
      if(!isCurrent()||disposed)throw new Error('navigation-cancelled');
      if(revision!==spatialRevision)throw new Error('navigation-environment-changed');
      candidateAttempts.push({kind,...pose,reachable:route.reachable,reason:route.reason});
      if(!route.reachable){
        if(['off-road-start','start-no-support','start-chunk-unloaded','unreachable-start-layer'].includes(route.reason))return route;
        failure??=route;continue;
      }
      const approachPoint=route.points.at(-1),distance=gap(approachPoint);
      if(distance>interactionRadius||Math.hypot(approachPoint.x-pose.x,approachPoint.z-pose.z)>.05||
         Math.abs(approachPoint.y-pose.y)>.2)continue;
      const meta=routePlanMeta.get(route);
      meta.target={...originalTarget};
      meta.originalTarget=meta.target;
      meta.approachPoint={...approachPoint};
      meta.options={...meta.options,connectionId:options.connectionId,poiAccess:access};
      return {...route,originalTarget,approachPoint,approachKind:kind,candidateAttempts,
        targetGapMeters:distance,lastReachableDistance:distance,exactTargetReached:distance<=.25,withinServiceRange:true};
    }
    return {...(failure??reject('target-access-rejected')),originalTarget,candidateAttempts};
  }

  async function planWalkingRoute(roads,target,{anchorId=null,targetId=null,streetAnchorId=null,poiAccess=null,requireClearEnd=false,connectionId=null,roadNodeId=null,departure=null,nearbyScenic=false,verifyTargetReachable=false,maxTargetSnapDistance=Infinity,interactionRadius=3,avoidBlockedSegments=null,isCurrent=()=>true}={}){
    const requestTravelVersion=travelVersion;
    // Scene-derived curb coordinates are already the interaction point. A graph
    // node inherited from the original OSM source must not snap it back.
    if(target?.positioning==='scene-derived'&&target.surface==='sidewalk'){
      roadNodeId=null;
      connectionId=null;
      verifyTargetReachable=true;
    }
    const resolvedTargetId=targetId??anchorId??null;
    const isStillCurrent=()=>!disposed&&isCurrent();
    const from=departure?.approach??{x:player.x,y:player.groundY,z:player.z};
    const startKey=keyAt(from.x,from.z);
    const startEntry=findEntry(from.x,from.z);
    if(!startEntry&&chunkSources[startKey]){
      return {
        points:[],distance:0,reachable:false,reason:'start-chunk-unloaded',
        pendingChunks:[startKey],lastReachablePoint:null,lastReachableDistance:null,
        networkRevision:spatialRevision,targetId:resolvedTargetId,travelVersion:requestTravelVersion,
      };
    }
    if(startEntry&&!departure&&!standingSupport(from,{maxVertical:.65})){
      return {
        points:[],distance:0,reachable:false,reason:'start-no-support',
        lastReachablePoint:null,lastReachableDistance:null,
        networkRevision:spatialRevision,targetId:resolvedTargetId,travelVersion:requestTravelVersion,
      };
    }
    const activeAvoidance=Array.isArray(avoidBlockedSegments)&&avoidBlockedSegments.length
      ?pruneDynamicBlockedZones(avoidBlockedSegments,autoWalkClockSec)
      :null;
    const nearTarget=Math.hypot(target.x-from.x,target.z-from.z)<=400;
    const isSharedDockTarget=String(resolvedTargetId).startsWith('shared-dock:');
    const spotId=streetAnchorId??String(resolvedTargetId).match(/^(?:street|shared-dock):(.+)$/)?.[1];
    const spot=spotId&&streetLifeCatalog?.spots?.find(s=>s.id===spotId&&s.x===target.x&&s.z===target.z);
    const requireDock=Boolean(poiAccess?.requireDock||isSharedDockTarget||(spot&&sharedDockKind(spot)));
    const resolvedAccess=(verifyTargetReachable&&!requireClearEnd)
      ?(poiAccess??(spot?{streetAnchorId:spot.id,requireDock,fallbackOnly:!requireDock}:null))
      :null;
    // A catalog dock is not scannable until its physical rack is loaded.
    // Only actively load when a nearby dock target's chunk is missing; distant
    // or non-dock unloaded POIs fast-return via targetChunkUnloaded / pendingFinalLeg.
    if(verifyTargetReachable&&requireDock&&nearTarget){
      const dockKey=keyAt(target.x,target.z);
      if(chunkSources[dockKey]&&!findEntry(target.x,target.z)){
        await loadChunkKey(dockKey,true);
        if(!isStillCurrent())throw new Error('navigation-cancelled');
        if(isSharedDockTarget&&!findEntry(target.x,target.z))throw new Error('navigation-destination-unavailable');
      }
    }
    const runStrictPoiAccess=async access=>{
      for(let attempt=0;;attempt++){
        try{
          return await planPoiAccess(roads,target,{anchorId,targetId:resolvedTargetId,streetAnchorId,connectionId,verifyTargetReachable,
            maxTargetSnapDistance,interactionRadius,avoidBlockedSegments,isCurrent},access);
        }catch(error){
          if(error?.message!=='navigation-environment-changed'||attempt>=2||!isStillCurrent())throw error;
        }
      }
    };
    if(resolvedAccess&&!resolvedAccess.fallbackOnly&&findEntry(target.x,target.z)){
      if(!isStillCurrent())throw new Error('navigation-cancelled');
      return await runStrictPoiAccess(resolvedAccess);
    }
    const startFailureReasons=new Set(['off-road-start','start-no-support','start-chunk-unloaded','unreachable-start-layer']);
    const maybeFallbackPoiAccess=async(route,{finalLegReason=null,targetEntry=null,resolvedTargetY=undefined}={})=>{
      if(!resolvedAccess?.fallbackOnly||!targetEntry||!findEntry(target.x,target.z)||!isStillCurrent())return route;
      let shouldFallback=!route.reachable&&!startFailureReasons.has(route.reason);
      if(!shouldFallback&&route.reachable){
        if(finalLegReason==='building-collision'){
          shouldFallback=true;
        }else{
          const end=route.points?.at(-1);
          if(end){
            const targetY=Number.isFinite(resolvedTargetY)?resolvedTargetY:end.y;
            const wallCheck=bodyWalk(end,{x:target.x,y:targetY,z:target.z},{countProbes:false});
            if(!wallCheck.allowed&&wallCheck.reason==='building-collision')shouldFallback=true;
          }
        }
      }
      if(!shouldFallback)return route;
      return await runStrictPoiAccess({...resolvedAccess,fallbackOnly:false});
    };
    const maxRevisionRetries=2;
    for(let attempt=0;attempt<=maxRevisionRetries;attempt++){
      let network;
      try{
        network=await walkingNetwork(roads,{isCurrent:isStillCurrent});
      }catch(error){
        if(error?.message==='navigation-environment-changed'&&attempt<maxRevisionRetries&&isStillCurrent())continue;
        throw error;
      }
      if(!isStillCurrent())throw new Error('navigation-cancelled');
      if(network.revision!==spatialRevision){
        if(attempt<maxRevisionRetries)continue;
        throw new Error('navigation-environment-changed');
      }
      const effectiveMaxTargetSnap=Number.isFinite(maxTargetSnapDistance)
        ?maxTargetSnapDistance
        :(verifyTargetReachable?Math.max(12,interactionRadius+4):Infinity);
      const traceBody=(a,b)=>bodyWalk(a,b,{countProbes:false});
      const traceLoaded=(a,b)=>traceLoadedWalk(a,b,{trace:traceBody,chunkSize:size,supportRadius:actorSupportReach,
        isLoaded:p=>Boolean(findEntry(p.x,p.z))||!chunkSources[keyAt(p.x,p.z)],
        heightAt:p=>walkingSurface(findEntry(p.x,p.z),p.x,p.z,p.y)});
      const departures=new Map(),arrivals=new Map(),endProofs=new Map();
      const qualify=(cache,point,check)=>{
        const key=JSON.stringify([point.x,point.y,point.z]);
        if(!cache.has(key))cache.set(key,check());
        return cache.get(key);
      };
      let result;
      let targetEntry=findEntry(target.x,target.z);
      const targetChunkKey=keyAt(target.x,target.z);
      if(!targetEntry&&chunkSources[targetChunkKey]&&verifyTargetReachable&&requireDock&&nearTarget){
        requestNeighborhood();
        await Promise.race([
          loadChunkKey(targetChunkKey,true),
          new Promise(resolve=>setTimeout(resolve,1500)),
        ]);
        if(!isStillCurrent())throw new Error('navigation-cancelled');
        targetEntry=findEntry(target.x,target.z);
      }
      const targetChunkUnloaded=Boolean(!targetEntry&&targetChunkKey&&chunkSources[targetChunkKey]);
      const resolvedTargetY=Number.isFinite(target?.y)
        ?Number(target.y)
        :(targetEntry?walkingSurface(targetEntry,target.x,target.z,from.y):undefined);
      const queryTarget=Number.isFinite(resolvedTargetY)
        ?{...target,y:resolvedTargetY}
        :target;
      const targetVerticalLimit=roadNodeId!=null ? .2 : routeTargetVerticalLimit(queryTarget,connectionId);
      const isWalkNetworkEdge=edge=>edge.network==='local'||['bridge-sidewalk','source-ground-road','sidewalk','walkway','derived-roadside','sidewalk-continuation','band-crossing'].includes(edge.kind);
      const activeLoadedRoads=network.loadedRoads??[...entries.values()].flatMap(e=>e.roads);
      const traceEndSafe=(endPoint,targetPos)=>{
        if(segmentOverlapsCarriagewayLongitudinally(endPoint,targetPos,activeLoadedRoads)){
          return {allowed:false,reason:'carriageway-longitudinal-shortcut',last:endPoint};
        }
        return traceBody(endPoint,targetPos);
      };
      try{
        result=await findWalkRoute(network.graph,from,queryTarget,{
          // Fixed scoreWalkRouteEdge weights. Keep dynamic avoidance on full search.
          [stableWalkPolicy]:!activeAvoidance,
          isCurrent:()=>{if(!isStillCurrent())throw new Error('navigation-cancelled');return network.revision===spatialRevision;},cache:network.routeChecks,anchorId,
          ...(activeAvoidance?{segmentAccept:(edge,fromT,toT)=>{
            const a=edge.from,b=edge.to;
            if(!a||!b)return true;
            const segFrom={x:a.x+(b.x-a.x)*fromT,z:a.z+(b.z-a.z)*fromT};
            const segTo={x:a.x+(b.x-a.x)*toT,z:a.z+(b.z-a.z)*toT};
            return !segmentHitsBlockedZone(segFrom,segTo,activeAvoidance);
          }}:{}),
          trace:(a,b,segment)=>{
            const graphEdge=segment?.edgeId!=null?network.graph.edges[segment.edgeId]:null;
            const isCrossing=graphEdge?.crossing===true||segment?.crossing===true;
            if(segment.network!=='road'){
              // Body-only traces prove collision freedom, not lane safety: local
              // ground/connector segments must never run longitudinally down a
              // motorized carriageway (perpendicular band-crossings excepted).
              const needsLaneCheck=!isCrossing||graphEdge?.curbAccess===true;
              if(needsLaneCheck&&segmentOverlapsCarriagewayLongitudinally(a,b,activeLoadedRoads)){
                return {allowed:false,reason:'carriageway-longitudinal-shortcut',last:a};
              }
              return traceBody(a,b);
            }
            const forward=traceLoaded(a,b);
            if(!forward.allowed||roads.edges[segment.sourceEdge]?.reverse===false)return forward;
            const reverse=traceLoaded(b,a);
            return reverse.allowed?{...forward,reverseProof:reverse}:reverse;
          },
          maxTargetVertical:targetVerticalLimit,
          maxStartDistance:departure&&!nearbyScenic ? .01 : 24,targetRadius:roadNodeId!=null ? .01 : connectionId ? 4 : nearbyScenic ? 24 : roads.snapRadius,
          maxTargetSnapDistance:effectiveMaxTargetSnap,
          ...(verifyTargetReachable&&!targetChunkUnloaded&&Number.isFinite(interactionRadius)?{interactionRadius}:{}),
          ...((verifyTargetReachable||(!roadNodeId&&!connectionId))&&targetEntry&&Number.isFinite(resolvedTargetY)?{
            requireClearEnd,
            targetEndTrace:(endPoint,targetPos)=>qualify(endProofs,endPoint,()=>
              traceEndSafe(endPoint,{x:targetPos.x,y:resolvedTargetY,z:targetPos.z})),
          }:{}),
          ...(roadNodeId==null&&!connectionId?{
            edgeCost:(edge,dist)=>scoreWalkRouteEdge(edge,dist),
          }:{}),
          allStarts:!departure||nearbyScenic,
          compareByTotalDistance:roadNodeId==null&&!connectionId,
          startAccept:c=>(!departure||nearbyScenic||atRoadNode(c,departure.source.graphNode))&&
            !segmentOverlapsCarriagewayLongitudinally(from,c.point,activeLoadedRoads)&&
            qualify(departures,c.point,()=>traceBody(from,c.point).allowed),
          targetAccept:c=>{
            if(roadNodeId!=null)return atRoadNode(c,roadNodeId);
            if(connectionId)return c.edge.record===connectionId&&qualify(arrivals,c.point,()=>traceBody(c.point,queryTarget).allowed);
            if(nearbyScenic)return qualify(arrivals,c.point,()=>traceBody(c.point,queryTarget).allowed&&traceBody(queryTarget,c.point).allowed);
            if(segmentOverlapsCarriagewayLongitudinally(c.point,queryTarget,activeLoadedRoads))return false;
            return isWalkNetworkEdge(c.edge)||c.edge.network==='road';
          },
        });
      }catch(error){
        if(error?.message==='navigation-environment-changed'&&attempt<maxRevisionRetries&&isStillCurrent())continue;
        throw error;
      }
      if(!isStillCurrent())throw new Error('navigation-cancelled');
      if(network.revision!==spatialRevision&&attempt<maxRevisionRetries)continue;
      result.networkRevision=network.revision;
      result.targetId=resolvedTargetId;
      result.travelVersion=requestTravelVersion;
      const buildDiagnostics=(routeObj,mode='primary')=>{
        const pts=Array.isArray(routeObj.points)?routeObj.points:[];
        const segLengths=[];
        for(let i=1;i<pts.length;i++){
          segLengths.push(Number(Math.hypot(pts[i].x-pts[i-1].x,pts[i].y-pts[i-1].y,pts[i].z-pts[i-1].z).toFixed(3)));
        }
        return {
          mode,
          requestStart:{x:from.x,y:from.y,z:from.z},
          requestTarget:{x:Number(target.x),y:Number.isFinite(resolvedTargetY)?resolvedTargetY:null,z:Number(target.z)},
          anchorId,
          targetId:resolvedTargetId,
          startProjection:routeObj.startRoadPosition??null,
          targetProjection:routeObj.targetRoadPosition??null,
          startSnapDistance:routeObj.startSnapDistance??null,
          targetSnapDistance:routeObj.targetSnapDistance??null,
          pendingChunks:routeObj.pendingChunks??[],
          executionPoints:pts.map(pt=>({x:pt.x,y:pt.y,z:pt.z})),
          segmentLengths:segLengths,
          totalLength:Number((routeObj.distance??0).toFixed(3)),
          routeGraphStats:routeObj.routeDiagnostics??null,
        };
      };
      let finalLegReason=null;
      if(result.reachable){
        const p=result.points[0];
        if(Math.hypot(from.x-p.x,from.y-p.y,from.z-p.z)>1e-6){result.points.unshift(from);result.distance+=Math.hypot(from.x-p.x,from.y-p.y,from.z-p.z);}
        const endPoint=result.points.at(-1);
        const endGap=Math.hypot(target.x-endPoint.x,target.z-endPoint.z);
        result.lastReachablePoint=endPoint;
        result.lastReachableDistance=endGap;
        result.targetGapMeters=endGap;
        result.pendingChunks=pendingRouteChunks(result);
        if(verifyTargetReachable&&Number.isFinite(effectiveMaxTargetSnap)&&endGap>effectiveMaxTargetSnap){
          const rejected={
            ...result,
            points:[],
            distance:0,
            reachable:false,
            reason:'target-off-road-unreachable',
            lastReachablePoint:endPoint,
            alternativePoint:endPoint,
            lastReachableDistance:endGap,
            remainingDistance:endGap,
            partialPoints:result.points,
            exactTargetReached:false,
            withinServiceRange:false,
          };
          rejected.diagnostics=buildDiagnostics(rejected,'nearest-reachable');
          return await maybeFallbackPoiAccess(rejected,{targetEntry,resolvedTargetY});
        }
        if((requireClearEnd||endGap>0.25)&&targetEntry){
          const targetPt={x:target.x,y:Number.isFinite(resolvedTargetY)?resolvedTargetY:endPoint.y,z:target.z};
          const finalLeg=qualify(endProofs,endPoint,()=>traceEndSafe(endPoint,targetPt));
          if(!finalLeg.allowed)finalLegReason=finalLeg.reason??null;
          const reachedPt=finalLeg.last&&Number.isFinite(finalLeg.last.x)&&Number.isFinite(finalLeg.last.z)?finalLeg.last:endPoint;
          const reachedGap=Math.hypot(target.x-reachedPt.x,target.z-reachedPt.z);
          const withinReachableRadius=!requireClearEnd&&finalLeg.reason!=='building-collision'&&reachedGap<=Math.max(interactionRadius,0.25);
          result.targetDirectAccess=Boolean(finalLeg.allowed||withinReachableRadius);
          if((finalLeg.allowed||withinReachableRadius)&&finalLeg.last){
            const lastLegDist=Math.hypot(reachedPt.x-endPoint.x,reachedPt.y-endPoint.y,reachedPt.z-endPoint.z);
            if(lastLegDist>0.05){
              result.points.push({x:reachedPt.x,y:reachedPt.y,z:reachedPt.z});
              result.distance+=lastLegDist;
              result.lastReachablePoint=reachedPt;
              result.lastReachableDistance=reachedGap;
              result.targetGapMeters=reachedGap;
              result.finalLegAppended=true;
            }
          }else if(verifyTargetReachable&&(!finalLeg.allowed||reachedGap>Math.max(interactionRadius,0.25))){
            const rem=reachedGap;
            const rejected={
              ...result,
              points:[],
              distance:0,
              reachable:false,
              reason:finalLeg.allowed?'target-outside-interaction-range':(finalLeg.reason??'target-final-leg-blocked'),
              lastReachablePoint:reachedPt,
              alternativePoint:reachedPt,
              lastReachableDistance:rem,
              remainingDistance:rem,
              partialPoints:result.points,
              exactTargetReached:false,
              withinServiceRange:false,
            };
            rejected.diagnostics=buildDiagnostics(rejected,'nearest-reachable');
            return await maybeFallbackPoiAccess(rejected,{finalLegReason,targetEntry,resolvedTargetY});
          }
        }
        if(targetChunkUnloaded){
          result.targetChunkUnloaded=true;
          if(targetChunkKey&&!result.pendingChunks.includes(targetChunkKey))result.pendingChunks.push(targetChunkKey);
          result.withinServiceRange=(result.targetGapMeters??endGap)<=Math.max(interactionRadius,0.25);
          result.pendingFinalLeg=Boolean(verifyTargetReachable||!result.withinServiceRange);
        }else{
          result.withinServiceRange=(result.targetGapMeters??endGap)<=Math.max(interactionRadius,0.25);
          if(!result.withinServiceRange){
            result.exactTargetReached=false;
            if(verifyTargetReachable){
              const rejected={
                ...result,
                points:[],
                distance:0,
                reachable:false,
                reason:'target-off-road-unreachable',
                lastReachablePoint:result.lastReachablePoint??endPoint,
                alternativePoint:result.lastReachablePoint??endPoint,
                lastReachableDistance:result.targetGapMeters??endGap,
                remainingDistance:result.targetGapMeters??endGap,
                partialPoints:result.points,
                exactTargetReached:false,
                withinServiceRange:false,
              };
              rejected.diagnostics=buildDiagnostics(rejected,'nearest-reachable');
              return await maybeFallbackPoiAccess(rejected,{finalLegReason,targetEntry,resolvedTargetY});
            }
          }
        }
        result.accessBasis='source roads plus modeled connections; all loaded route intervals physically verified';
        result.targetKind=connectionId?'modeled-connection':'road-vicinity';
        result.diagnostics=buildDiagnostics(result,'primary');
        const planMeta={roads,target:{...target},pendingFinalLeg:Boolean(result.pendingFinalLeg),options:{anchorId,targetId:resolvedTargetId,streetAnchorId,poiAccess,connectionId,roadNodeId,nearbyScenic,verifyTargetReachable,maxTargetSnapDistance,interactionRadius}};
        routePlanMeta.set(result,planMeta);
        if(Array.isArray(result.points))routePlanMeta.set(result.points,planMeta);
      }else{
        const targetKey=Number.isFinite(target?.x)&&Number.isFinite(target?.z)?keyAt(target.x,target.z):null;
        if(targetKey&&chunkSources[targetKey]&&!targetEntry){
          result.targetChunkUnloaded=true;
          result.pendingChunks=[targetKey];
        }
        const directRem=Math.hypot(target.x-from.x,target.z-from.z);
        result.remainingDistance=Number.isFinite(result.lastReachableDistance)?result.lastReachableDistance:directRem;
        const moved=result.lastReachablePoint?Math.hypot(result.lastReachablePoint.x-from.x,result.lastReachablePoint.z-from.z):0;
        const zeroProgress=!result.lastReachablePoint||moved<0.5||result.remainingDistance>=directRem-0.5;
        result.zeroProgress=zeroProgress;
        result.nearestPointDisabled=zeroProgress;
        result.withinServiceRange=false;
        result.diagnostics=buildDiagnostics(result,'nearest-reachable');
      }
      return await maybeFallbackPoiAccess(result,{finalLegReason,targetEntry,resolvedTargetY});
    }
    throw new Error('navigation-environment-changed');
  }
  async function planPlaceRoute(roads,poi,{verifyTargetReachable=false,maxTargetSnapDistance=Infinity,interactionRadius=3,isCurrent=()=>true}={}){
    pendingPlacePlans++;
    try{return await destinationReadiness.run(poi,async retain=>{
    // Map-only exits are absent from placeBindings. A zero Y in a search
    // entry is a placeholder only when the matching source has no elevation.
    const metro=poi.sourceKind==='metro-exit'&&SURFACE_METRO_EXITS.find(e=>
      poi.id==='metro-exit:'+e.id&&e.x===poi.world?.x&&e.z===poi.world?.z);
    if(metro){
      const target={...poi.world};
      if(target.y===0&&!Number.isFinite(metro.y))delete target.y;
      const route=await planWalkingRoute(roads,target,{targetId:poi.id,anchorId:poi.id,poiAccess:{metro},
        verifyTargetReachable:true,maxTargetSnapDistance,interactionRadius,isCurrent});
      return {...route,destination:poi};
    }
    const network=await walkingNetwork(roads,{isCurrent}),destination=scenicDestination(poi,player,placeBindings)??placeBindings.destination(poi,{records:network.connections,from:player});
    if(poi.itineraryStopKey && (destination?.id!==poi.itineraryStopKey || destination.public!==true))
      return {reachable:false,reason:'scenic-anchor-unavailable'};
    if(!destination)return{reachable:false,reason:'place-position-unavailable'};
    const planDestination=async destination=>{
    const {approach,world}=destination;
    const plan=async(target,options)=>{
      while(true){
        const route=await planWalkingRoute(roads,target,{...options,anchorId:destination.id,isCurrent});
        if(!poi.itineraryStopKey||!route.reachable||!route.physicalValidation.deferred.length)return route;
        const missing=pendingRouteChunks(route);
        if(!missing.length||!await retain(missing,{fitBudget:true}))return route;
      }
    };
    if(approach){
      const roadNodeId=destination.source.graphNode,node=roads.nodes.get(roadNodeId);
      if(!node||node.x!==approach.x||node.z!==approach.z||!bodyWalk(approach,world,{countProbes:false}).allowed)
        return {reachable:false,reason:'scenic-anchor-unavailable'};
      const playerPosition={x:player.x,y:player.groundY,z:player.z};
      const departure=cityScenicDeparture(playerPosition,placeBindings,(a,b)=>bodyWalk(a,b,{countProbes:false}).allowed);
      let result=await plan(approach,{roadNodeId,departure,interactionRadius});
      if(!result.reachable)
        result=await plan(approach,{nearbyScenic:true,departure,interactionRadius});
      if(result.reachable){
        if(departure)for(const point of [departure.world,playerPosition]){
          const next=result.points[0],metres=Math.hypot(point.x-next.x,point.y-next.y,point.z-next.z);
          if(metres>1e-6){result.points.unshift({...point});result.distance+=metres;}
        }
        const from=result.points.at(-1),metres=Math.hypot(world.x-from.x,world.y-from.y,world.z-from.z);
        if(!bodyWalk(from,world,{countProbes:false}).allowed)return {reachable:false,reason:'scenic-anchor-unavailable'};
        if(metres>1e-6){result.points.push({...world});result.distance+=metres;}
        result.targetKind='scenic-observation';
      }
      return {...result,destination};
    }
    const serviceTarget=destination.role==='representative'&&Number.isFinite(poi.world?.y)
      ?{...world,y:poi.world.y}:world;
    const route=await plan(serviceTarget,{
      connectionId:destination.connectionId,
      poiAccess:{entrances:destination.entrances??poi.entrances,fallbackOnly:true},
      verifyTargetReachable,maxTargetSnapDistance,interactionRadius,
    });
    return {...route,destination};
    };
    let failure;
    const best=await scenicDestination(poi,player,placeBindings,async anchor=>{
      const route=await planDestination(anchor);
      if(!route.reachable)failure=route;
      return route;
    });
    return best?.route??failure??planDestination(destination);
    },{isCurrent:()=>!disposed&&isCurrent()});
    }finally{pendingPlacePlans--;}
  }

  function canReachApproach(from){
    const {originalTarget,approachPoint,options}=activeRouteMeta;
    if(Math.hypot(from.x-approachPoint.x,from.z-approachPoint.z)>options.interactionRadius)return false;
    const entry=findEntry(originalTarget.x,originalTarget.z);
    if(!entry)return false;
    if(options.poiAccess.requireDock&&!entry.furniture.some(f=>f.kind==='street-life'&&
      f.id===options.poiAccess.streetAnchorId&&f.x===originalTarget.x&&f.z===originalTarget.z))return false;
    return bodyWalk(from,approachPoint,{countProbes:false}).allowed;
  }

  function interactionEndpoint(fallback){
    if(activeRouteMeta?.approachPoint)return activeRouteMeta.approachPoint;
    const target=activeRouteMeta?.target;
    if(target&&String(routeTargetId).startsWith('shared-dock:')){
      return {...target,y:target.y??fallback.y};
    }
    return target?.positioning==='scene-derived'&&target.surface==='sidewalk'?target:fallback;
  }

  function updateManualProgress(nowMs){
    if(autoWalk||!routePoints.length||venues.instance){
      manualProgress=null;
      manualRequest=null;
      return;
    }
    const pose={x:player.x,y:player.groundY,z:player.z};
    manualProgress=matchProgress({points:routePoints,suffix:routeSuffix,index:routeIndex,
      version:routeVersion,targetId:routeTargetId},pose,manualProgress,nowMs);
    if(!manualProgress.replan){
      manualRequest=null;
      routeIndex=manualProgress.index;
      return;
    }
    const meta=activeRouteMeta;
    if(manualRequest||nowMs<manualRetryAt||!meta?.roads||!meta.target)return;
    if(routePoints.some((p,i)=>i>=routeIndex&&i<routePoints.length-1&&p.required&&!p.confirmed)){
      manualRetryAt=nowMs+1500;
      return;
    }
    const request=manualRequest={version:routeVersion,travel:travelVersion,points:routePoints};
    const isCurrent=()=>!disposed&&!autoWalk&&!venues.instance&&manualRequest===request&&
      request.version===routeVersion&&request.travel===travelVersion&&request.points===routePoints;
    manualRetryAt=nowMs+1500;
    planWalkingRoute(meta.roads,meta.target,{...meta.options,isCurrent}).then(next=>{
      if(isCurrent()&&next?.reachable&&next.points?.length>=2&&next.targetId===routeTargetId)setRoute(next);
    }).catch(()=>{/* Keep the existing route available for the next retry. */})
      .finally(()=>{if(manualRequest===request)manualRequest=null;});
  }

  // Movement consumers can sample a frame without recomputing nearby visits.
  function getJourney(){
    const hasRoute=routePoints.length>0;
    const end=routePoints[routeIndex],start=routePoints[routeIndex-1];
    let remainingMeters=hasRoute?(end?routeSuffix[routeIndex]:0):null;
    if(hasRoute&&end&&start){
      const dx=end.x-start.x,dz=end.z-start.z;
      const t=clamp(((player.x-start.x)*dx+(player.z-start.z)*dz)/(dx*dx+dz*dz||1),0,1);
      remainingMeters+=(1-t)*Math.hypot(dx,end.y-start.y,dz);
    }else if(hasRoute&&end)remainingMeters+=Math.hypot(player.x-end.x,player.z-end.z);
    const progress=!autoWalk&&manualProgress?.points===routePoints?manualProgress:null;
    if(progress)remainingMeters=progress.remainingMeters;
    else if(manualProgress?.replan)remainingMeters=null;
    const stopReason=blocked&&hasRoute?{...blocked,recoverable:blocked.recoverable??true,recoveryActions:blocked.recoveryActions??['manual-steer','recover-nearby']}:null;
    const finalTarget=hasRoute?interactionEndpoint(routePoints.at(-1)):null;
    const finalChunkKey=finalTarget?keyAt(finalTarget.x,finalTarget.z):null;
    const finalChunkLoaded=(!finalChunkKey||!chunkSources[finalChunkKey]||entries.has(finalChunkKey))&&!(activeRouteMeta?.pendingChunks?.length);
    const endpointVerdict=hasRoute&&(!end||progress&&!progress.replan&&routeIndex===routePoints.length-1)?resolveWalkEndpoint({
      from:{x:player.x,y:player.y,z:player.z},
      target:finalTarget?{x:finalTarget.x,y:finalTarget.y,z:finalTarget.z,id:routeTargetId}:null,
      routeTargetId,
      targetId:activeRouteMeta?.target?.id??routeTargetId,
      originalTarget:activeRouteMeta?.originalTarget,
      interactionRadius:activeRouteMeta?.options?.interactionRadius??3,
      verticalLimit:1.2,
      finalChunkLoaded,
      pendingFinalLeg:Boolean(activeRouteMeta?.pendingFinalLeg),
      pathAllowed:(!activeRouteMeta?.approachPoint||canReachApproach({x:player.x,y:player.groundY,z:player.z}))&&
        !(blocked&&['vehicle-collision','actor-collision','wall-collision','chunk-unavailable'].includes(blocked.code)),
      businessEligible:true,
    }):null;
    const arrived=Boolean(endpointVerdict?.arrived);
    if(arrived)remainingMeters=0;
    if(hasRoute&&!arrived&&Number.isFinite(remainingMeters)&&remainingMeters<1){
      remainingMeters=1;
    }
    const phase=!hasRoute?'idle':arrived?'arrived':stopReason?'blocked':autoWalk?'walking':'ready';
    return {routeVersion,index:routeIndex,projection:progress?.projection?{...progress.projection}:null,
      offset:progress?.offsetMeters??null,offsetMeters:progress?.offsetMeters??null,
      replan:Boolean(manualProgress?.replan),status:manualProgress?.replan?'off-route':phase,
      directMeters:finalTarget?Math.hypot(player.x-finalTarget.x,player.z-finalTarget.z):null,
      remainingMeters,estimatedSeconds:remainingMeters==null?null:remainingMeters/AUTO_WALK_SPEED,stopReason,targetId:routeTargetId,arrived,
      endpointReason:endpointVerdict?.reason??null,
      phase};
  }
  function getTravelState() {
    return {...getJourney(),x:player.x,y:player.y,z:player.z,yaw:player.yaw,loading:inflight.size>0,
      blocked:blocked?{...blocked}:null,mobility:mobilityState(),autoWalk,routeIndex,
      autoSteering:{...autoSteering,active:Boolean(autoBypass),actorId:autoBypass?.actorId??null,
        waypoints:autoBypass?.points.length??0,candidateSpeed:autoBypass?.speed??null,
        mode:autoBypass?.type??(autoBypass?'bypass':null),stallTime,noProgressSec:Number(autoNoProgressSec.toFixed(2)),
        vehicleYieldSec:Number(autoVehicleYieldSec.toFixed(2)),recoveryAttempts:autoRecoveryAttempts}};
  }

  function questPassageSpaceId(surface){
    if(riding()||player.jumpOffset)return null;
    const support=surface===undefined?authoredSurface(player.x,player.z,player.groundY):surface;
    return storyPassageSpaceAt(player.x,player.z,support);
  }

  function getScenicArrival(poi) {
    const anchor=scenicDestination(poi,player,placeBindings);
    if (!anchor || anchor.id!==poi.destinationAnchorId) return null;
    const {x,z,groundY:y}=player;
    if (!isScenicArrival({x,y,z},anchor,(a,b)=>bodyWalk(a,b,{countProbes:false}).allowed)) return null;
    return {anchorId:anchor.id,role:anchor.role,sourceVersion:anchor.sourceVersion};
  }

  function rebaseIfNeeded() {
    if (Math.hypot(player.x - renderOriginX, player.z - renderOriginZ) < 2048) return;
    const oldX=renderOriginX,oldZ=renderOriginZ;
    renderOriginX = Math.floor(player.x / size) * size;
    renderOriginZ = Math.floor(player.z / size) * size;
    rebaseCameraPosition(camera,oldX,oldZ,renderOriginX,renderOriginZ);
    worldRoot.position.set(-renderOriginX, 0, -renderOriginZ);
    worldRoot.updateMatrix();
    npcRigPool.position.copy(worldRoot.position);
    npcRigPool.updateMatrix();
    renderPages.setOriginOffset(renderOriginX,renderOriginZ);
    renderPages.root.__staticMatrixDirty = true;
    cityWeather.roadWetness.setOrigin(renderOriginX,renderOriginZ);
    cityBuildingKit.setOrigin(renderOriginX,renderOriginZ);
    worldRoot.updateMatrixWorld(true);
    npcRigPool.updateMatrixWorld(true);
    shadowDirty = true;
  }

  function syncWeatherShelter(force = false) {
    if (!Number.isFinite(player.x)) return;
    const now = performance.now();
    if (!force && now - lastShelterAt < 100) return;
    lastShelterAt = now;
    const eye = { x: camera.position.x + renderOriginX, y: camera.position.y, z: camera.position.z + renderOriginZ };
    const cameraSupport = authoredSurface(eye.x, eye.z, eye.y - playerAnchors.eyeY);
    if (weather !== 'rain') {
      cameraShelter = cameraSupport?.acoustics?.enclosure === 'interior' ? 'interior' : 'outdoor';
      return;
    }
    cameraShelter = rainShelter(eye, cameraSupport, entries.values());
    const playerSupport = authoredSurface(player.x, player.z, player.groundY);
    playerUnderBridge = rainShelter({ x: player.x, y: player.y + playerAnchors.eyeY, z: player.z }, playerSupport, entries.values()) === 'bridge';
  }

  const vehicleOccluderGeo=new THREE.BoxGeometry(1,1,1);
  vehicleOccluderGeo.computeBoundingBox();
  const vehicleOccluderMat=new THREE.MeshBasicMaterial({color:0x000000});
  const vehicleOccluderPool=[];
  function ensureVehicleOccluderMesh(index){
    while(vehicleOccluderPool.length<=index){
      const mesh=new THREE.Mesh(vehicleOccluderGeo,vehicleOccluderMat);
      mesh.name='traffic-camera-occluder';
      mesh.userData.isVehicleOccluder=true;
      mesh.visible=true;
      vehicleOccluderPool.push(mesh);
    }
    return vehicleOccluderPool[index];
  }

  function cameraOccludersAt({x,y,z},radius,{includeVehicles=true}={}) {
    const occluders=[];
    for(const entry of entries.values()) {
      const dx=x-clamp(x,entry.originX,entry.originX+size),dz=z-clamp(z,entry.originZ,entry.originZ+size);
      if(Math.hypot(dx,dz)>radius)continue;
      // The query shapes are frozen in chunk-local coordinates before batching.
      entry.group.updateWorldMatrix(true,false);
      occluders.push(...nearCameraOccluders(entry.cameraOccluders,entry.group.matrixWorld,{x:x-entry.originX,y,z:z-entry.originZ},radius));
    }
    if(includeVehicles&&Number.isFinite(player.groundY)){
      const vehicles=traffic.queryVehicleObstacles(x,z,player.groundY,radius)
        .filter(v=>v.maxY>=y-radius&&v.minY<=y+radius)
        .sort((a,b)=>((a.x-x)**2+(a.z-z)**2)-((b.x-x)**2+(b.z-z)**2));
      const count=Math.min(vehicles.length,16);
      for(let i=0;i<count;i++){
        const v=vehicles[i];
        const mesh=ensureVehicleOccluderMesh(i);
        const height=Math.max(0.25,v.maxY-v.minY);
        mesh.position.set(v.x-renderOriginX,(v.minY+v.maxY)*0.5,v.z-renderOriginZ);
        mesh.rotation.set(-Math.atan(v.grade??0),v.yaw,0,'YXZ');
        mesh.scale.set(v.halfWidth*2,height,v.halfLength*2);
        mesh.updateMatrix();
        mesh.matrixWorld.copy(mesh.matrix);
        occluders.push(mesh);
      }
    }
    return occluders;
  }

  const wetReflectionRay=new THREE.Raycaster();
  wetReflectionRay.layers.enable(SCENIC_QUERY_LAYER);
  const wetReflectionVector=new THREE.Vector3();
  const wetReflectionSight=new WeakMap();
  const wetReflectionMovingSight=new Map();
  const WET_MOVING_SIGHT_TTL_MS=200;
  const WET_MAX_RAYS_PER_FRAME=4;
  const wetRayOptions={staticSnapshot:true,anyHit:true};
  let wetReflectionOccludersCache=null;
  function getWetStaticOccluders(cameraWorld,range){
    if(wetReflectionOccludersCache&&
      wetReflectionOccludersCache.revision===spatialRevision&&
      wetReflectionOccludersCache.range===range&&
      wetReflectionOccludersCache.originX===renderOriginX&&wetReflectionOccludersCache.originZ===renderOriginZ&&
      (wetReflectionOccludersCache.x-cameraWorld.x)**2+
      (wetReflectionOccludersCache.y-cameraWorld.y)**2+
      (wetReflectionOccludersCache.z-cameraWorld.z)**2<=1.5**2){
      return wetReflectionOccludersCache.occluders;
    }
    const occluders=cameraOccludersAt(cameraWorld,range,{includeVehicles:false});
    wetReflectionOccludersCache={
      revision:spatialRevision,range,originX:renderOriginX,originZ:renderOriginZ,
      x:cameraWorld.x,y:cameraWorld.y,z:cameraWorld.z,
      occluders,
    };
    return occluders;
  }
  function syncWetReflections(cameraWorld) {
    const road=cityWeather.roadWetness;
    const night=cameraShelter==='interior'?0:
      Math.max(clockSample?.glow.facade??0,clockSample?.glow.lamp??0);
    if(!night||!road.wetness||!road.emitterLimit)return road.syncEmitters(cameraWorld,player.groundY,0,[]);
    const range=road.reflectionRange;
    const supportY=player.groundY;
    const nowMs=(typeof performance!=='undefined'&&typeof performance.now==='function')?performance.now():Date.now();
    if(wetReflectionMovingSight.size>256){
      for(const [k,v] of wetReflectionMovingSight){
        if(nowMs-v.checkedAtMs>2000)wetReflectionMovingSight.delete(k);
      }
    }
    function* nearbyEmitters(){
      yield* wetEmittersCache;
      if(!road.reflectsVehicles||timeMode==='day')return;
      for(const vehicle of traffic.queryVehicleObstacles(cameraWorld.x,cameraWorld.z,supportY,range)){
        const {length,lampY,width}=VEHICLE_MODELS[vehicle.type];
        const dx=Math.sin(vehicle.yaw),dz=Math.cos(vehicle.yaw);
        const vehicleKey=vehicle.id??`${vehicle.type}:${Math.round(vehicle.x)}:${Math.round(vehicle.z)}`;
        for(const end of [1,-1]){
          const offset=end*(length*.5-.0125);
          const surfaceY=vehicle.roadY+vehicle.grade*offset;
          yield {x:vehicle.x+dx*offset,y:surfaceY+lampY,z:vehicle.z+dz*offset,surfaceY,
            facingX:dx*end,facingZ:dz*end,moving:true,movingKey:`${vehicleKey}:${end}`,width:width*.42,
            color:end===1?0xffdcaa:0xff3030,gain:end===1?1.05:.78};
        }
      }
    }
    let occluders;
    // Spread visibility refreshes over frames. Never invent a clear line of
    // sight for an untested light or reuse visibility across spatial revisions.
    let raysUsed=0;
    road.syncEmitters(cameraWorld,supportY,night,nearbyEmitters(),emitter=>{
      if(emitter.moving){
        const key=emitter.movingKey;
        const cached=key!=null?wetReflectionMovingSight.get(key):null;
        if(cached?.revision===spatialRevision&&
          (nowMs-cached.checkedAtMs)<WET_MOVING_SIGHT_TTL_MS&&
          (cached.x-cameraWorld.x)**2+(cached.y-cameraWorld.y)**2+(cached.z-cameraWorld.z)**2<1.5**2){
          return cached.visible;
        }
        if(raysUsed>=WET_MAX_RAYS_PER_FRAME)return cached?.revision===spatialRevision&&cached.visible;
        const direction=wetReflectionVector.set(emitter.x-cameraWorld.x,emitter.y-cameraWorld.y,emitter.z-cameraWorld.z);
        const distance=direction.length();
        if(distance<.2){
          if(key!=null)wetReflectionMovingSight.set(key,{x:cameraWorld.x,y:cameraWorld.y,z:cameraWorld.z,revision:spatialRevision,checkedAtMs:nowMs,visible:true});
          return true;
        }
        raysUsed++;
        wetReflectionRay.set(camera.position,direction.divideScalar(distance));
        wetReflectionRay.near=.05;
        wetReflectionRay.far=distance-.10;
        occluders??=getWetStaticOccluders(cameraWorld,range);
        const visible=!findFirstOpaqueHit(wetReflectionRay,occluders,wetRayOptions);
        if(key!=null)wetReflectionMovingSight.set(key,{x:cameraWorld.x,y:cameraWorld.y,z:cameraWorld.z,revision:spatialRevision,checkedAtMs:nowMs,visible});
        return visible;
      }
      const cached=wetReflectionSight.get(emitter);
      if(cached?.revision===spatialRevision&&
        (cached.x-cameraWorld.x)**2+(cached.y-cameraWorld.y)**2+(cached.z-cameraWorld.z)**2<.65**2){
        return cached.visible;
      }
      if(raysUsed>=WET_MAX_RAYS_PER_FRAME)return cached?.revision===spatialRevision&&cached.visible;
      const direction=wetReflectionVector.set(emitter.x-cameraWorld.x,emitter.y-cameraWorld.y,emitter.z-cameraWorld.z);
      const distance=direction.length();
      if(distance<.2)return true;
      raysUsed++;
      wetReflectionRay.set(camera.position,direction.divideScalar(distance));
      wetReflectionRay.near=.05;
      wetReflectionRay.far=distance-.10;
      occluders??=getWetStaticOccluders(cameraWorld,range);
      const visible=!findFirstOpaqueHit(wetReflectionRay,occluders,wetRayOptions);
      wetReflectionSight.set(emitter,{...cameraWorld,revision:spatialRevision,visible});
      return visible;
    });
  }

  function streetKind(spot){
    return spot?.interactionKind??(spot?.kind==='tea'?'tea-kiosk':null);
  }

  function vehicleCandidate(mode=null,id=null){
    if(riding()||photoMode||player.jumpOffset>0)return null;
    const parked=mobility.parked;
    if(parked&&!mode&&!id&&Math.abs(parked.y-player.groundY)<1.2&&Math.hypot(parked.x-player.x,parked.z-player.z)<=3){
      return {...parked,id:'parked-vehicle',label:'停放的车辆',interactionKind:'parked-vehicle',
        vehicleKind:parked.vehicleKind??'bike',shared:sharedScooter,prompt:'按 E 扫码骑走'};
    }
    const dock=scanSharedDock(streetLife.findNearbyStreetLife(player.x,player.z,3),player.groundY,mode,id);
    return dock?{...dock,prompt:'按 E 扫码骑走'}:null;
  }

  function compassDirection(dx,dz){
    const angle=Math.atan2(dx,-dz);
    const dirs=['北','东北','东','东南','南','西南','西','西北'];
    return dirs[Math.round(angle/(Math.PI/4)+8)%8];
  }

  function getNearestVehicle(maxRadius=250,vehicleKind=null){
    const searchRadius=Math.max(Number.isFinite(maxRadius)?maxRadius:250,2000);
    const activeDocks=(streetLife.findNearbyStreetLife?.(player.x,player.z,searchRadius)??[])
      .filter(spot=>(streetKind(spot)==='scooter-dock'||streetKind(spot)==='bike-dock')&&Math.abs((spot.y??player.groundY)-player.groundY)<12)
      .map(spot=>({...spot,kind:streetKind(spot),name:spot.name??spot.label??(streetKind(spot)==='bike-dock'?'共享单车停放点':'共享电驴停放点')}));
    const catalogDocks=(Array.isArray(streetLifeCatalog?.spots)?streetLifeCatalog.spots:[])
      .filter(spot=>spot?.kind==='scooter-dock'||spot?.kind==='bike-dock');
    const nearest=findNearestSharedDock({
      from:player,
      activeDocks,
      catalogDocks,
      maxRadius:Infinity,
      vehicleKind,
    });
    if(!nearest)return null;
    const canScan=Boolean(vehicleCandidate(nearest.vehicleKind,nearest.id));
    const dx=nearest.x-player.x;
    const dz=nearest.z-player.z;
    const hasRelative=Number.isFinite(dx)&&Number.isFinite(dz)&&Number.isFinite(player.yaw)&&Math.hypot(dx,dz)>1e-6;
    const relativeDirection=hasRelative?classifyRelativeDirection(dx,dz,player.yaw):'';
    return {
      id:nearest.id,dockId:nearest.id,canScan,reason:canScan?null:nearest.distance>3?'too-far':'unavailable',
      label:nearest.name,
      distance:nearest.distance,
      direction:nearest.direction,
      relativeDirection,
      source:nearest.source,
      vehicleKind:nearest.vehicleKind,
      rateText:nearest.rateText,
      shared:true,
      x:nearest.x,
      z:nearest.z,
    };
  }

  let streetCandidateListCache={key:null,value:[]},lastStreetCandidateId=null;
  function streetCandidateList(){
    if(riding()||photoMode||player.jumpOffset>0)return [];
    const key=`${stepClock}|${spatialRevision}|${player.x}|${player.z}|${player.groundY}|${player.yaw}`;
    if(streetCandidateListCache.key===key)return streetCandidateListCache.value;
    const from={x:player.x,y:player.groundY,z:player.z};
    const value=collectStreetInteractionCandidates({
      from,
      streetSpots:streetLife.findNearbyStreetLife(player.x,player.z,RIVER_FISHING_RANGE_M),
      yaw:player.yaw,
      maxDistance:RIVER_FISHING_RANGE_M,
      foodMaxDistance:FOOD_PLAY_RADIUS,
      maxLevelDifference:1.2,
      canReach:(_spot,approach)=>bodyWalk(from,approach,{countProbes:false}).allowed,
    });
    streetCandidateListCache={key,value};
    return value;
  }

  const streetViewDir=new THREE.Vector3();
  function streetViewDirection(){
    const {x,z}=camera.getWorldDirection(streetViewDir);
    return Object.freeze({x,z});
  }
  Object.defineProperty(getStreetPlayState,'viewDirection',{value:streetViewDirection});
  function streetCandidate(){
    if(riding()||photoMode||player.jumpOffset>0)return null;
    const vehicle=vehicleCandidate();
    if(vehicle)return vehicle;
    const candidates=streetCandidateList();
    const viewDir=candidates.length>1?streetViewDirection():null;
    const chosen=selectPrimaryStreetCandidate(candidates,{previousId:lastStreetCandidateId,viewDir});
    lastStreetCandidateId=chosen?.id??null;
    return chosen;
  }

  function findStreetCandidateById(value){
    if(typeof value!=='string'||!value.trim())return null;
    const id=value.startsWith('street:')?value.slice(7):value;
    return streetCandidateList().find(spot=>spot.id===id)??null;
  }

  function holdStreetItem(visual,kind,options){
    streetHeld=visual?Object.freeze({visual,kind}):null;
    playerMade.setStreetProp(visual,options);
    setStreetProp(streetHandView,visual,options);
  }

  function streetSeated(){
    return Boolean(streetSeat)||streetKind(streetSpot)==='river-bench';
  }

  function publishStreetPresentation(state=streetToys.getState()){
    onStreetToyEvent?.({type:'presentation',state:{...state,seatId:streetSeat?.seatId??null}});
  }

  function standStreetSeat(){
    if(!streetSeat)return false;
    seats.standUp('self');
    streetSeat=null;
    playerMade.root.position.set(player.x,player.y,player.z);
    playerMade.pose();
    publishStreetPresentation();
    return true;
  }

  function sitStreetSeat(seatId){
    if(player.jumpOffset>0)return false;
    const from={x:player.x,y:player.y,z:player.z};
    const places=[...loadedInteractionPlaces(entries.values(),from,{standingAt:standingSupportAt,bodyRadius:ACTOR_BODY.radius})]
      .filter(place=>place.kind==='plastic-stool')
      .map(place=>seatId?{...place,anchors:place.anchors.filter(anchor=>anchor.seatId===seatId)}:place);
    const actors=refreshActorBodies();
    const seat=findPlaceInteraction(from,places,{actorId:'self',isSeatOccupied:seats.isOccupied,
      canReach:(a,b)=>bodyWalk(a,b,{countProbes:false,checkVehicles:true}).allowed&&!sweepActors(a,b,actors,'player')})?.anchor;
    if(!seat)return false;
    if(streetSeat?.seatId===seat.seatId)return true;
    exitStreetPlay();
    if(!seats.sit(seat.seatId,'self',seat).ok)return false;
    streetSeat=seat;
    const {x,y,z}=seat;
    Object.assign(player,{x,y,z,groundY:y,safe:{x,y,z}});
    moveVelocity={x:0,z:0};
    setAutoWalk(false);
    poseStreetSeat();
    playerMade.pose({mode:'seated'});
    publishStreetPresentation();
    updateCamera();
    notifyState(true);
    return true;
  }

  function poseStreetSeat(){
    const seat=streetSeat??streetSpot;
    playerMade.root.position.set(seat.x,seat.y-(streetSeat?.16:.12),seat.z);
    playerMade.root.rotation.y=bodyHeading(Math.sin(seat.yaw),Math.cos(seat.yaw));
  }

  function streetToyContext(){
    const support=Number.isFinite(player.x)?authoredSurface(player.x,player.z,player.groundY):null;
    const interior=support?.acoustics?.enclosure==='interior';
    const position=streetSeat??player;
    streetToys.setView({x:position.x,y:position.y,z:position.z,yaw:player.yaw},{
      blocked:riding()||photoMode||interior,first:!photoMode&&cameraMode==='first',
    });
    return interior;
  }

  // Ownership and rentals are resolved by the ledger before applying this loadout.
  function normalizedWorldLoadout(loadout){
    if(vehicleSpec(loadout?.modelId)&&!VEHICLE_KINDS.includes(loadout.modelId)){
      return {...normalizeVehicleLoadout(),modelId:loadout.modelId,paint:loadout.paint??null};
    }
    return normalizeVehicleLoadout(loadout);
  }
  function setVehicleLoadout(loadout,delivery){
    if(delivery!==undefined){
      deliveryCargoWeightKg=delivery?.status==='active'&&Number.isFinite(delivery.cargoWeightKg)
        ?Math.max(0,delivery.cargoWeightKg):0;
    }
    vehicleLoadout=normalizedWorldLoadout(loadout);
    if(vehicleLoadout.modelId==='scooter'){
      scooterLoadout=vehicleLoadout;
      scooter.setLoadout(scooterLoadout);
    }
    return {...vehicleLoadout};
  }
  function stepLegacyRide(kind,state,command,dt,env){
    if(kind==='bike')return stepBike(state,command,dt,env);
    if(!deliveryCargoWeightKg&&!(env.wet&&scooterLoadout.tire)&&!scooterLoadout.suspension){
      return stepScooter(state,command,dt,env);
    }
    return stepUniversalVehicle({...state,vehicleId:kind,remainder:0},command,dt,
      {...env,loadout:scooterLoadout,cargoWeightKg:deliveryCargoWeightKg});
  }
  function vehicleMountRestriction(kind,loadout=vehicleLoadout,shared=false){
    if(disposed||!vehicleSpec(kind))return 'invalid-vehicle';
    if(riding())return 'already-riding';
    if(kind!=='bike'&&!shared&&loadout.modelId!==kind)return 'vehicle-unavailable';
    if(kind!=='bike'&&streetKind(streetSpot)==='river-fishing')return 'ride-restricted';
    return null;
  }
  function canMountVehicle(kind='bike',loadout=vehicleLoadout,shopId){
    if(blocksVehicleOrTravel())return {accepted:false,reason:'activity_busy'};
    const reason=vehicleMountRestriction(kind,normalizedWorldLoadout(loadout));
    if(reason)return {accepted:false,reason};
    if(shopId)return Boolean(findDealerDeparture(shopId,kind))
      ?{accepted:true}:{accepted:false,reason:'ride-restricted'};
    if(!VEHICLE_KINDS.includes(kind)){
      const site=universalMountSite(kind,player.yaw);
      return site.reason?{accepted:false,reason:site.reason}:{accepted:true};
    }

    // Run the existing mount path on local state, with no live presentation or callbacks.
    const previewMobility={...mobility,vehicleKind:kind};
    const actors=npcs.map(npc=>{
      const {x,y,z}=npc.root.position;
      return {id:npcId(npc),x,y,z};
    });
    const fitBody=createBodyFootprintQuery();
    const noop=()=>{};
    const preview=createWorldBike({
      ...bikeGeometry,bodyFootprintFits:fitBody,
      standingSupport:(point,options)=>standingSupport(point,{...options,fitBody}),
      player:{...player},mobility:previewMobility,riding:()=>previewMobility.mode!=='walk',
      refreshActorBodies:()=>actors,
      bikeState:{photoMode,activeConversation,moveVelocity:{...moveVelocity},facadeGlowCurrent},
      bike:{root:{position:{set:noop},rotation:{}},unpark:noop,update:noop},
      playerMade:{root:{position:{copy:noop},rotation:{}},pose:noop},
      stride:{reset:noop},footsteps:[],emitNotice:noop,setAutoWalk:noop,
    });
    const result=preview.requestBikeToggle();
    return result.accepted?{accepted:true}:{accepted:false,reason:result.reason};
  }
  function nearbyDockForNotice(radius,mode){
    const dock=getNearestVehicle(radius,mode);
    if(!dock||dock.distance>radius)return null;
    const matches=spot=>spot.id===dock.id&&spot.x===dock.x&&spot.z===dock.z&&sharedDockKind(spot)===mode;
    if(dock.source==='active'){
      const rack=streetLife.findNearbyStreetLife(player.x,player.z,radius).find(matches);
      return {...dock,y:rack?.y};
    }
    // At spawn the central court can still be streaming. Only its authored public
    // ground is identifiable before placement. Never infer a floor for other rows.
    const spot=streetLifeCatalog?.spots?.find(matches);
    if(spot?.surface!=='wuyi-central-court'||!inCentralCourt(spot.x,spot.z,-.3)||
      findEntry(spot.x,spot.z)||!inWuyi(player.x,player.z))return null;
    return {...dock,y:gradeGround(spot.x,spot.z,player.groundY)};
  }
  function requestVehicleMount(kind,{fromDock=false,shopId}={}){
    if(blocksVehicleOrTravel())
      return {accepted:false,mode:mobility.mode,reason:'activity_busy'};
    const candidate=fromDock?null:vehicleCandidate();
    const target=sharedDockKind(candidate)?{...candidate,vehicleKind:resolveRidePhysicsKind(candidate.vehicleKind)}:candidate;
    if(kind==='shared-bike'||kind==='shared-ebike')kind=resolveRidePhysicsKind(kind);
    const reason=vehicleMountRestriction(kind,vehicleLoadout,target?.shared&&target.vehicleKind===kind);
    if(!fromDock&&(!target||target.vehicleKind!==kind)&&(!reason||reason==='vehicle-unavailable')){
      const message=rideDenialNotice(kind,wuyiBelowGroundSupport(player)?null:player.groundY,nearbyDockForNotice);
      emitNotice(message,{code:'bike-mount-denied'});
      return {accepted:false,mode:mobility.mode,reason:'vehicle-not-nearby'};
    }
    if(reason)return {accepted:false,mode:mobility.mode,reason};
    const previous={x:player.x,y:player.y,z:player.z,groundY:player.groundY};
    const departure=shopId?findDealerDeparture(shopId,kind):null;
    let sites=shopId?(departure?[departure]:[]):[{x:player.x,y:player.groundY,z:player.z,heading:player.yaw}];
    if(target?.interactionKind==='parked-vehicle')sites=[target];
    if(sharedDockKind(target)){
      // Board from the nearest clear departure space beside the static rack.
      const {x,y,z,yaw,width,depth}=target;
      const end=width/2+1.15,side=depth/2+.85;
      const offsets=[[0,side],[0,-side],[0,2.2],[0,-2.2],
        [end,0],[-end,0],[end,side],[-end,side],[end,-side],[-end,-side]];
      sites=offsets.map(([along,across])=>({
        x:x+Math.cos(yaw)*along+Math.sin(yaw)*across,y,
        z:z-Math.sin(yaw)*along+Math.cos(yaw)*across,
        heading:Math.PI/2-yaw,
      })).sort((a,b)=>Math.hypot(a.x-player.x,a.z-player.z)-Math.hypot(b.x-player.x,b.z-player.z));
    }
    const previousKind=mobility.vehicleKind;
    let failure='ride-restricted';
    for(const site of sites){
      const approach=target&&bodyWalk({x:previous.x,y:previous.groundY,z:previous.z},site,{countProbes:false});
      if(approach&&!approach.allowed)continue;
      const y=approach?.last.y??site.y;
      Object.assign(player,{x:site.x,y,z:site.z,groundY:y});
      const mountFailure=mountVehicleAt(kind,site.heading);
      if(!mountFailure){
        sharedScooter=Boolean(target?.shared);
        if(shopId){
          dealerDeliveries.get(shopId)?.dispose();
          dealerDeliveries.delete(shopId);
        }
        if(target||shopId)vehiclePositionReset();
        return {accepted:true,mode:mobility.mode,reason:null};
      }
      failure=mountFailure;
      Object.assign(player,previous);
      mobility.vehicleKind=previousKind;
    }
    const road=sharedDockKind(target)&&findEntry(target.x,target.z)?.roads
      .find(road=>(road.sourceKey??'way/'+road.id)===target.surface);
    emitNotice(road?.sourceTags?.bicycle==='dismount'
      ?'该路段需下车推行，请前往其他停放点':'这里没有安全的上车位置',{code:'bike-mount-denied'});
    return {accepted:false,mode:mobility.mode,reason:failure};
  }

  function syncDealerships(){
    for(const [shopId,{slots,deliveryBay}] of Object.entries(DEALERSHIP_LAYOUTS)){
      const near=Math.hypot(player.x-deliveryBay.x,player.z-deliveryBay.z)<48;
      const delivery=dealerDeliveries.get(shopId);
      if(delivery)delivery.root.visible=near;
      const existing=dealerships.get(shopId);
      if(existing){existing.root.visible=near;continue;}
      if(!near||dealershipRevisions.get(shopId)===spatialRevision)continue;
      dealershipRevisions.set(shopId,spatialRevision);
      const heightAt=(x,z)=>walkingSurface(findEntry(x,z),x,z);
      if(![...slots,deliveryBay].every(({x,z})=>Number.isFinite(heightAt(x,z))))continue;
      const showcase=createDealershipShowcase(THREE,{shopId,heightAt});
      dealerships.set(shopId,showcase);
      worldRoot.add(showcase.root);
    }
  }

  function dealerMountSites(shopId){
    const bay=getDeliveryBay(shopId);
    if(!bay)return [];
    const {x,z,yaw}=bay;
    return [[0,0],[0,2],[0,-2],[0,4],[0,-4],[2,0],[-2,0],[4,0],[-4,0],[6,0],[-6,0]].flatMap(([side,offset])=>{
      const px=x+side*Math.cos(yaw)+offset*Math.sin(yaw),pz=z-side*Math.sin(yaw)+offset*Math.cos(yaw);
      const y=walkingSurface(findEntry(px,pz),px,pz,player.groundY);
      return Number.isFinite(y)?[{x:px,y,z:pz,heading:-yaw}]:[];
    });
  }

  function findDealerDeparture(shopId,kind){
    const bay=getDeliveryBay(shopId);
    if(!bay||!supportsDealerVehicle(shopId,kind))return null;
    return findVehicleDeparture(bay,kind,dealerMountSites(shopId));
  }

  function findVehicleDeparture(bay,kind,sites=[]){
    const actors=refreshActorBodies();
    const fitBody=createBodyFootprintQuery();
    const clear=site=>standingSupport(site,{maxVertical:.16,fitBody})&&
      !universalRideSite(kind,site,site,site.heading,site.heading,actors).reason&&
      universalLanding(kind,site,site.heading,actors);
    const onBay=sites.find(clear);
    if(onBay)return onBay;

    // A display bay may be on a pedestrian forecourt. Start driving on the
    // nearest qualified carriageway instead of authoring through the kerb.
    const radius=150, candidates=[];
    for(const entry of entries.values()){
      if(!intersectsXZ(entry.walkBounds,bay.x,bay.z,radius))continue;
      for(const road of entry.roads){
        const band=road.crossSection?.bands.find(band=>band.role==='carriageway');
        if(!band||road.tunnel||universalBandAccess(kind,{allowed:true,road,section:band}))continue;
        for(let i=1;i<road.points.length;i++){
          const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
          if(length<.02)continue;
          const t=clamp(((bay.x-a.x)*dx+(bay.z-a.z)*dz)/(length*length),0,1);
          const x=a.x+dx*t,z=a.z+dz*t,distance=Math.hypot(x-bay.x,z-bay.z);
          if(distance>radius)continue;
          const y=walkingSurface(findEntry(x,z),x,z,a.y+(b.y-a.y)*t);
          if(!Number.isFinite(y)||Math.abs(y-player.groundY)>2.4)continue;
          const heading=Math.atan2(dx,-dz)+(String(road.sourceTags?.oneway)==='-1'?Math.PI:0);
          candidates.push({x,y,z,heading,distance});
        }
      }
    }
    candidates.sort((a,b)=>a.distance-b.distance);
    return candidates.find(clear)??null;
  }

  function supportsDealerVehicle(shopId,kind){
    const shop=RENTAL_SHOPS.find(item=>item.id===shopId);
    return Boolean(shop&&dealershipSupportsVehicle(shop,kind,DEALERSHIP_LAYOUTS[shopId]));
  }

  let garageDisplay, garageDisplayKey;
  function syncPrivateGarage(homeId,parkedVehicles){
    const anchor=housingSpec(homeId)?.anchor;
    const nearby=anchor&&Math.hypot(player.x-anchor.x,player.z-anchor.z)<24;
    const key=nearby?JSON.stringify([homeId,parkedVehicles]):null;
    if(key===garageDisplayKey)return;
    garageDisplay?.dispose();garageDisplay=null;garageDisplayKey=null;
    if(!nearby)return;
    const y=walkingSurface(findEntry(anchor.x,anchor.z),anchor.x,anchor.z,player.groundY);
    if(!Number.isFinite(y)||Math.abs(y-player.groundY)>2.4)return;
    garageDisplay=createGarageShowcase(THREE,{homeId,parkedVehicles});
    garageDisplay.root.position.set(anchor.x,y,anchor.z);
    garageDisplay.root.rotation.y=anchor.yaw;
    worldRoot.add(garageDisplay.root);
    garageDisplayKey=key;
  }

  function garageDeparture(homeId,kind){
    const anchor=housingSpec(homeId)?.anchor;
    if(!anchor||riding()||blocksVehicleOrTravel()||Math.hypot(player.x-anchor.x,player.z-anchor.z)>24)return null;
    return findVehicleDeparture(anchor,kind);
  }

  async function restoreHomeSpawn(homeId){
    const startedAt=performance.now();
    const anchor=housingSpec(homeId)?.anchor;
    if(!anchor){
      spawnTimingDiagnostics.lastRestoreHome={homeId,ok:false,candidateCount:0,totalMs:performance.now()-startedAt};
      return false;
    }
    const candidates=[[0,2],[0,-2],[2,0],[-2,0],[0,4],[0,-4],[4,0],[-4,0],[0,0]].map(([side,depth])=>{
      const x=anchor.x+side*Math.cos(anchor.yaw)+depth*Math.sin(anchor.yaw);
      const z=anchor.z-side*Math.sin(anchor.yaw)+depth*Math.cos(anchor.yaw);
      return {x,z,yaw:anchor.yaw};
    });
    const ok=await restore(candidates[0],{alternativeSpawns:candidates.slice(1)});
    spawnTimingDiagnostics.lastRestoreHome={
      homeId,
      ok:Boolean(ok),
      candidateCount:candidates.length,
      totalMs:performance.now()-startedAt,
      restore:spawnTimingDiagnostics.lastRestore,
    };
    return ok;
  }

  function mountGarageVehicle(kind,site){
    if(!site||riding()||blocksVehicleOrTravel())return false;
    const previous={x:player.x,y:player.y,z:player.z,groundY:player.groundY};
    Object.assign(player,{x:site.x,y:site.y,z:site.z,groundY:site.y});
    if(mountVehicleAt(kind,site.heading)){
      Object.assign(player,previous);
      return false;
    }
    sharedScooter=false;
    vehiclePositionReset();
    return true;
  }

  function getDriverMotion(dtSec){
    if(!universalVehicle)return null;
    const match=nearestDriverSegment(player,mobility.vehicleKind);
    if(!match)return null;
    return {x:player.x,z:player.z,speedMps:mobility.speed,dtSec,edgeId:match.id,
      fastTravelGen:positionRevision,vehicleId:mobility.vehicleKind};
  }

  function nearestDriverSegment(position,kind){
    const nearby=supportOwners(position.x,position.z,12);
    let nearest=null;
    for(const entry of nearby)for(const road of entry.roads){
      const bounds=road.sectionBounds;
      if(bounds&&(position.x<bounds.minX-12||position.x>bounds.maxX+12||
        position.z<bounds.minZ-12||position.z>bounds.maxZ+12))continue;
      const band=road.crossSection?.bands.find(band=>band.role==='carriageway');
      if(!band||road.tunnel||universalBandAccess(kind,{allowed:true,road,section:band}))continue;
      for(let i=1;i<road.points.length;i++){
        const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z;
        const lengthSq=dx*dx+dz*dz;
        if(lengthSq<.001)continue;
        const t=clamp(((position.x-a.x)*dx+(position.z-a.z)*dz)/lengthSq,0,1);
        const x=a.x+dx*t,z=a.z+dz*t,y=a.y+(b.y-a.y)*t;
        const distance=Math.hypot(position.x-x,position.z-z);
        if(distance>12||Math.abs((position.groundY??position.y)-y)>2.4||
          (nearest&&distance>=nearest.distance))continue;
        const stationA=road.stations?.[i-1],stationB=road.stations?.[i];
        const span=Number.isFinite(stationA)&&Number.isFinite(stationB)
          ?[Math.min(stationA,stationB),Math.max(stationA,stationB)].map(value=>Math.round(value*1000))
          :[a,b].map(point=>[point.x,point.z].map(value=>Math.round(value*100))).sort().flat();
        const id=`edge:${road.sourceKey??road.id}:${span.join(':')}`.replace(/[^a-zA-Z0-9._:-]/g,'_');
        nearest={distance,id:id.slice(0,120)};
      }
    }
    return nearest;
  }

  function findDealership(kind,position=getTravelState()){
    if(disposed)return null;
    return findDealershipAtPosition(kind,position,DEALERSHIP_LAYOUTS,(shop,{slots,deliveryBay})=>
      [shop,...slots,deliveryBay].some(({x,z})=>{
        const y=walkingSurface(findEntry(x,z),x,z);
        return Number.isFinite(y)&&Math.abs(y-position.y)<1.2;
      }));
  }

  function stageDealerVehicle(shopId,kind,loadout){
    if(disposed||!supportsDealerVehicle(shopId,kind))return false;
    const actors=refreshActorBodies();
    const site=dealerMountSites(shopId).find(point=>rideBodyPoints(point,point.heading,kind).every(body=>{
      const owner=findEntry(body.x,body.z);
      const y=walkingSurface(owner,body.x,body.z,point.y);
      return Number.isFinite(y)&&Math.abs(y-point.y)<.22&&!waterAt(owner,body.x,body.z,y)&&
        !vehicleAt(body.x,body.z,y)&&!buildingAt(owner,body.x,body.z,y,body)&&
        !hitsFurniture(owner,body.x,body.z,y,body)&&
        !actors.some(actor=>Math.abs(actor.y-y)<body.height&&
          Math.hypot(actor.x-body.x,actor.z-body.z)<body.radius+(actor.radius??ACTOR_BODY.radius));
    }));
    if(!site)return false;
    const display=createVehicleModel(kind,{loadout});
    display.root.traverse(node=>{node.userData.renderDomain='mutable-slot';});
    display.root.position.set(site.x,site.y,site.z);
    display.root.rotation.y=-site.heading;
    dealerDeliveries.get(shopId)?.dispose();
    dealerDeliveries.set(shopId,display);
    worldRoot.add(display.root);
    return true;
  }

  function openTaxiSession(onSettle){
    if(passengerView)restoreFromTaxiPassenger();
    taxiSession?.dispose();
    const rawSession=createTaxiRideSession({scene:worldRoot,onSettle,createVehicleModel:kind=>{
      const vehicle=createVehicleModel(kind);
      const exterior=[...vehicle.root.children];
      const {width,height,wheelbase,length}=vehicleSpec(kind).dimensions;
      const cabin=taxiCabin=new THREE.Group();
      const meshGeometry=new THREE.BoxGeometry();
      const trim=new THREE.MeshStandardMaterial({color:0x4a525c,emissive:0x1e2329,emissiveIntensity:.45,roughness:.85});
      const upholstery=new THREE.MeshStandardMaterial({color:kind==='luxury-sedan'?0x9c826c:0x8c929a,emissive:0x2a2d32,emissiveIntensity:.45,roughness:.9});
      const glass=new THREE.MeshStandardMaterial({color:0xa8d5e1,transparent:true,opacity:.12,depthWrite:false});
      const opaqueCabinMeshes=[];
      const partMeshes={};
      const box=(material,x,y,z,w,h,d,partName='cabin')=>{
        const mesh=new THREE.Mesh(meshGeometry,material);
        mesh.name=`taxi-cabin-${partName}`;
        mesh.userData.cabinPart=partName;
        mesh.position.set(x,y,z);mesh.scale.set(w,h,d);cabin.add(mesh);
        if(!material.transparent&&material.opacity>0)opaqueCabinMeshes.push(mesh);
        (partMeshes[partName]??=[]).push(mesh);
        return mesh;
      };
      box(trim,0,height*.28,0,width*.94,.12,wheelbase*.86,'floor');
      box(upholstery,0,height*.99,0,width*.9,.07,wheelbase*.77,'roof');
      box(trim,0,height*.61,-wheelbase*.38,width*.9,.19,.22,'dashboard');
      box(glass,0,height*.79,-wheelbase*.42,width*.87,height*.34,.025,'windshield').rotation.x=-.22;
      for(const side of [-1,1]){
        const x=side*width*.45;
        box(upholstery,x,height*.49,0,.09,height*.43,wheelbase*.84,'door');
        box(trim,x,height*.78,-wheelbase*.37,.07,height*.4,.10,'a-pillar');
        box(trim,x,height*.78,wheelbase*.04,.07,height*.4,.09,'b-pillar');
        box(glass,x,height*.81,0,.02,height*.29,wheelbase*.77,'side-window');
        box(upholstery,side*width*.23,height*.4,-wheelbase*.05,width*.38,.14,.42,'front-seat-cushion');
        box(upholstery,side*width*.23,height*.55,-wheelbase*.015,width*.36,height*.32,.10,'front-seat-backrest');
        box(trim,side*width*.23,height*.73,-wheelbase*.015,width*.19,.14,.09,'front-headrest');
      }
      cabin.userData.cabinMetrics={width,height,wheelbase,length,exterior,opaqueCabinMeshes,partMeshes};
      cabin.visible=false;
      vehicle.root.add(cabin);
      return {...vehicle,dispose(){
        cabin.removeFromParent();
        cabin.clear();meshGeometry.dispose();trim.dispose();upholstery.dispose();glass.dispose();
        if(taxiCabin===cabin)taxiCabin=null;
        vehicle.dispose();
      },update(pose){
        const showCabin=Boolean(passengerView)&&!taxiChaseFallback;
        cabin.visible=showCabin;
        for(const mesh of exterior)mesh.visible=!showCabin;
        vehicle.update(pose);
      }};
    }});
    taxiSession=Object.freeze({
      requestRide:rawSession.requestRide,
      step:rawSession.step,
      board:rawSession.board,
      requestPullOver:rawSession.requestPullOver,
      getPassengerCameraState:rawSession.getPassengerCameraState,
      settle:rawSession.settle,
      snapshot:rawSession.snapshot,
      cancel(){
        const result=rawSession.cancel();
        if(passengerView)restoreFromTaxiPassenger();
        return result;
      },
      dispose(){
        if(passengerView)restoreFromTaxiPassenger();
        rawSession.dispose();
      },
      get vehicleRoot(){return rawSession.vehicleRoot;},
    });
    return taxiSession;
  }

  function pickClearLandingYaw(landing, baseYaw){
    const startYaw=Number.isFinite(baseYaw)?baseYaw:0;
    const occluders=cameraOccludersAt({x:landing.x,y:landing.y+CHARACTER_BODY.eyeY,z:landing.z},10);
    const taxiRoot=taxiSession?.vehicleRoot;
    const filtered=taxiRoot?occluders.filter(m=>{
      let p=m;while(p){if(p===taxiRoot)return false;p=p.parent;}return true;
    }):occluders;
    const eyeY=landing.y+CHARACTER_BODY.eyeY;
    const offsets=[0,Math.PI/2,-Math.PI/2,Math.PI,Math.PI/4,-Math.PI/4,3*Math.PI/4,-3*Math.PI/4];
    let bestYaw=startYaw,bestScore=-Infinity;
    for(const off of offsets){
      const yaw=startYaw+off;
      const fx=Math.sin(yaw),fz=-Math.cos(yaw);
      taxiTmpVecA.set(landing.x-renderOriginX,eyeY,landing.z-renderOriginZ);
      taxiTmpVecB.set(fx,0,fz).normalize();
      taxiRaycaster.set(taxiTmpVecA,taxiTmpVecB);
      taxiRaycaster.near=0.05;taxiRaycaster.far=6.0;
      const fwdHit=findFirstOpaqueHit(taxiRaycaster,filtered,{doubleSided:true});
      const fwdClear=fwdHit?fwdHit.distance:6.0;
      taxiTmpVecB.set(-fx,0,-fz).normalize();
      taxiRaycaster.set(taxiTmpVecA,taxiTmpVecB);
      taxiRaycaster.near=0.05;taxiRaycaster.far=3.2;
      const backHit=findFirstOpaqueHit(taxiRaycaster,filtered,{doubleSided:true});
      const backClear=backHit?backHit.distance:3.2;
      const score=Math.min(fwdClear,5.0)*2+Math.min(backClear,3.0)*2-Math.abs(off)*0.15;
      if(fwdClear>=4.5&&backClear>=2.4)return yaw;
      if(score>bestScore){bestScore=score;bestYaw=yaw;}
    }
    return bestYaw;
  }

  function restoreFromTaxiPassenger(){
    const wasRidingTaxi=Boolean(passengerView);
    passengerView=null;
    taxiChaseFallback=false;
    taxiCameraEvidence=null;
    if(taxiCabin){
      taxiCabin.visible=false;
      const root=taxiSession?.vehicleRoot;
      if(root){
        for(const mesh of root.children)mesh.visible=mesh!==taxiCabin;
      }else if(taxiCabin.userData?.cabinMetrics?.exterior){
        for(const mesh of taxiCabin.userData.cabinMetrics.exterior)mesh.visible=true;
      }
    }
    if(!wasRidingTaxi)return;
    if(passengerLanding){
      const {x,y,z}=passengerLanding;
      const clearYaw=pickClearLandingYaw(passengerLanding,player.yaw);
      Object.assign(player,{x,y,z,groundY:y,yaw:clearYaw,safe:{x,y,z},jumpOffset:0,jumpVelocity:0,jumpBufferTimer:0});
      playerMade.root.position.set(x,y,z);
      playerMade.root.rotation.y=-clearYaw;
    }else{
      player.yaw=pickClearLandingYaw({x:player.x,y:player.groundY,z:player.z},player.yaw);
      playerMade.root.rotation.y=-player.yaw;
    }
    passengerLanding=null;
    if(!photoMode&&Number.isFinite(baseFov)&&camera.fov!==baseFov){
      camera.fov=baseFov;
    }
    passageCamera.setNear(0,{reset:true});
    camera.updateProjectionMatrix();
    cameraRig.reset();
    pendingCameraPortalTransition=true;
    if(!manualPitchTouched&&camera.aspect<0.75){
      const portraitPitch=resolvePortraitInitialPitch(camera,{basePitch:player.pitch,orbitMeters:orbitDistance,eyeHeight:playerAnchors.eyeY,targetHeight:playerAnchors.shoulderY});
      if(portraitPitch.adjusted)player.pitch=portraitPitch.pitch;
    }
    playerMade.pose();
    requestNeighborhood();rebaseIfNeeded();updateCamera(0,true);
    vehiclePositionReset();
  }

  function syncTaxiPassenger(view,ride){
    if(!view){
      restoreFromTaxiPassenger();
      return;
    }
    const {position,yaw}=ride;
    if(!passengerView){
      passengerLanding={x:player.x,y:player.groundY,z:player.z};
      exitStreetPlay();stopMovement();stride.reset();footsteps.length=0;
    }
    passengerView=view;
    taxiChaseFallback=false;
    Object.assign(player,{...position,groundY:position.y,yaw:-yaw,pitch:0,jumpOffset:0,jumpVelocity:0,jumpBufferTimer:0});
    if(taxiCabin&&!taxiCabin.visible&&taxiSession?.vehicleRoot){
      for(const mesh of taxiSession.vehicleRoot.children)mesh.visible=mesh===taxiCabin;
    }
    requestNeighborhood(Math.sin(-yaw),-Math.cos(yaw));
  }

  function setTaxiLanding(ride){
    const {position,yaw}=ride;
    const heading=-yaw;
    const actors=refreshActorBodies();
    const landing=universalLanding(ride.vehicleId,position,heading,actors);
    if(landing&&nearestRoadSurface(findEntry(landing.x,landing.z),landing.x,landing.z,landing.y)?.role!=='carriageway'){
      passengerLanding=landing;return;
    }
    for(const side of [1,-1])for(const distance of [2,4,6,9,13]){
      const x=position.x+side*distance*Math.cos(heading),z=position.z+side*distance*Math.sin(heading);
      const from={...position,y:walkingSurface(findEntry(position.x,position.z),position.x,position.z,position.y)??position.y};
      const path=bodyWalk(from,{x,z},{countProbes:false,checkVehicles:true});
      if(!path.allowed||!standingSupport(path.last,{endpointClear:true}))continue;
      if(nearestRoadSurface(findEntry(x,z),x,z,path.last.y)?.role==='carriageway')continue;
      passengerLanding=path.last;
      return;
    }
  }

  const SHARED_DOCK_LANDING_OPTIONS=Object.freeze({maxVertical:.35,maxStepDelta:.35,standingMaxVertical:.35});
  let sharedMountLandingOptions=null;

  function mountVehicleAt(kind,heading){
    if(!VEHICLE_KINDS.includes(kind)){
      const site=universalMountSite(kind,heading);
      if(site.reason)return site.reason;
      mountUniversalVehicle(kind,heading,site);
      return null;
    }
    mobility.vehicleKind=kind;
    if(!mountBike(heading,sharedMountLandingOptions))return 'ride-restricted';
    parkedUniversal?.dispose();
    parkedUniversal=null;
    clearRideTiming();
    exitStreetPlay({preserveToyHold:true});
    syncScooterVisual();
    ridePose();
    streetToyContext();
    return null;
  }

  let activeRidePrep=null;
  let ridePrepTokenSeq=0;
  function resolveRidePhysicsKind(kind,mode){
    if(kind==='shared-ebike'||kind==='ebike'||kind==='scooter')return 'scooter';
    if(kind==='shared-bike'||kind==='bike')return 'bike';
    if(kind&&vehicleSpec(kind))return kind;
    return mode==='shared-bike'?'bike':'scooter';
  }
  function createRideClearanceChecks(physicsKind,{sharedDock=false}={}){
    const actors=refreshActorBodies().filter(a=>a.id!=='parked-bike');
    const profile=vehicleProfile(physicsKind);
    const landingOptions=sharedDock?SHARED_DOCK_LANDING_OPTIONS:undefined;
    const supportMaxVertical=sharedDock?SHARED_DOCK_LANDING_OPTIONS.standingMaxVertical:.16;
    let lastAnchor=null;
    let lastPoint=null;
    const probe=(sample,d,heading,_kind,origin)=>{
      if(lastAnchor!==origin){
        lastAnchor=origin;
        const startSite=bikeSite(origin,heading,{kind:physicsKind,full:true,moving:false});
        if(startSite.reason)return {allowed:false,reason:startSite.reason};
        lastPoint={x:origin.x,y:startSite.y,z:origin.z};
      }
      const from=lastPoint??origin;
      const to={x:sample.x,y:from.y,z:sample.z};
      const res=bikeProbe(from,to,heading,heading,actors,profile,{full:true});
      if(res.reason)return {allowed:false,reason:res.reason};
      lastPoint={x:to.x,y:res.y??to.y,z:to.z};
      return {allowed:true,y:lastPoint.y};
    };
    const dismountCheck=(origin,heading)=>{
      const startSite=bikeSite(origin,heading,{kind:physicsKind,full:true,moving:false});
      if(startSite.reason)return false;
      const grounded={x:origin.x,y:startSite.y,z:origin.z};
      return Boolean(standingSupport(grounded,{maxVertical:supportMaxVertical})&&bikeLanding(grounded,heading,physicsKind,landingOptions));
    };
    return {probe,dismountCheck};
  }
  function rideCandidateDepartureSites(target,fallbackOrigin,fallbackHeading){
    const frameId=target?.id??null;
    const baseSites=[];
    if(sharedDockKind(target)){
      const {x,y,z,yaw,width,depth}=target;
      const end=(width??2)/2+1.15,side=(depth??1)/2+.85;
      const midAlong=end*.5,midAcross=side+.22;
      const primaryOffsets=[[0,side],[0,-side],[0,2.2],[0,-2.2],
        [end,0],[-end,0],[end,side],[-end,side],[end,-side],[-end,-side]];
      const extendedOffsets=[
        [midAlong,midAcross],[-midAlong,midAcross],[midAlong,-midAcross],[-midAlong,-midAcross],
        [0,1.85],[0,-1.85],[0,3.1],[0,-3.1],[end,2.2],[-end,2.2],[end,-2.2],[-end,-2.2],
        [end+.9,0],[-end-.9,0],[end+.9,side],[-end-.9,side],[end+.9,-side],[-end-.9,-side],
      ];
      const baseHeading=Math.PI/2-(yaw??0);
      const primaryHeadings=[baseHeading,baseHeading+Math.PI,baseHeading+Math.PI/2,baseHeading-Math.PI/2,player.yaw];
      const diagHeadings=[baseHeading+Math.PI/4,baseHeading-Math.PI/4,baseHeading+3*Math.PI/4,baseHeading-3*Math.PI/4];
      const toPoint=([along,across])=>({
        x:x+Math.cos(yaw??0)*along+Math.sin(yaw??0)*across,
        y:Number.isFinite(y)?y:player.groundY,
        z:z-Math.sin(yaw??0)*along+Math.cos(yaw??0)*across,
      });
      const byPlayerDist=(a,b)=>Math.hypot(a.x-player.x,a.z-player.z)-Math.hypot(b.x-player.x,b.z-player.z);
      const primarySorted=primaryOffsets.map(toPoint).sort(byPlayerDist);
      for(const pt of primarySorted){
        for(const h of primaryHeadings){
          baseSites.push({...pt,heading:h,frameId});
        }
      }
      const fallbackPts=[{x:player.x,y:player.groundY,z:player.z},...extendedOffsets.map(toPoint)].sort(byPlayerDist);
      for(const pt of [...primarySorted,...fallbackPts]){
        const headings=primarySorted.includes(pt)?diagHeadings:[...primaryHeadings,...diagHeadings];
        for(const h of headings){
          baseSites.push({...pt,heading:h,frameId});
        }
      }
      return baseSites;
    }
    if(target?.interactionKind==='parked-vehicle'){
      const baseH=finite(target.heading)?target.heading:(finite(target.yaw)?target.yaw:fallbackHeading);
      for(const h of [baseH,baseH+Math.PI,baseH+Math.PI/2,baseH-Math.PI/2]){
        baseSites.push({x:target.x,y:Number.isFinite(target.y)?target.y:player.groundY,z:target.z,heading:h,frameId});
      }
      return baseSites;
    }
    for(const h of [fallbackHeading,fallbackHeading+Math.PI,fallbackHeading+Math.PI/2,fallbackHeading-Math.PI/2,player.yaw]){
      baseSites.push({x:fallbackOrigin.x,y:fallbackOrigin.y,z:fallbackOrigin.z,heading:h,frameId});
    }
    return baseSites;
  }
  function prepareRide(candidate,{mode='shared-ebike',ttlMs=15_000}={}){
    if(blocksVehicleOrTravel()){
      return {ok:false,reason:'activity_busy',message:'当前无法上车，请先结束手头操作。'};
    }
    const rack=sharedDockKind(candidate);
    const target=candidate?.interactionKind==='parked-vehicle'?vehicleCandidate():
      vehicleCandidate(mode,candidate?.dockId??candidate?.id);
    if(!target||(rack&&rack!==mode)||(candidate?.id&&candidate.id!==target.id)||
      (target.shared&&resolveRidePhysicsKind(target.vehicleKind)!==resolveRidePhysicsKind(null,mode))){
      activeRidePrep=null;
      return {ok:false,reason:'vehicle-not-nearby'};
    }
    const origin=target?.position??(finite(target?.x)&&finite(target?.z)
      ?{x:target.x,y:finite(target.y)?target.y:player.groundY,z:target.z}
      :{x:player.x,y:player.groundY,z:player.z});
    const fallbackHeading=finite(target?.heading)?target.heading:(finite(target?.yaw)?target.yaw:player.yaw);
    const physicsKind=resolveRidePhysicsKind(target?.vehicleKind,mode);
    const isSharedDock=Boolean(sharedDockKind(target));
    const {probe,dismountCheck}=createRideClearanceChecks(physicsKind,{sharedDock:isSharedDock});
    const candidates=rideCandidateDepartureSites(target,origin,fallbackHeading);
    const selection=selectClearRidePose(candidates,{
      vehicleKind:physicsKind,
      frameId:target?.id??null,
      shared:Boolean(target?.shared),
      lookaheadM:5.0,
      nowMs:Date.now(),
      ttlMs,
      probe,
      dismountCheck,
      canApproach:(()=>{
        const approachCache=new Map();
        return (site)=>{
          if(!target)return {allowed:true,y:site.y};
          const key=`${site.x.toFixed(3)},${site.z.toFixed(3)}`;
          let cached=approachCache.get(key);
          if(!cached){
            const walk=bodyWalk({x:player.x,y:player.groundY,z:player.z},site,{countProbes:false});
            cached=walk.allowed?{allowed:true,y:walk.last.y}:{allowed:false,reason:'approach-blocked'};
            approachCache.set(key,cached);
          }
          return cached;
        };
      })(),
    });
    if(!selection.ok){
      activeRidePrep=null;
      return {
        ok:false,
        reason:selection.reason||'ride-blocked',
        clearDistance:selection.clearDistance,
        message:'当前车辆周围空间不足，暂时无法上车。',
      };
    }
    activeRidePrep=Object.freeze({...selection.token,tokenId:++ridePrepTokenSeq});
    return {
      ok:true,
      token:activeRidePrep,
      frameId:activeRidePrep.frameId,
      clearDistance:selection.clearDistance,
      vehicleKind:physicsKind,
      heading:activeRidePrep.heading,
      x:activeRidePrep.x,
      z:activeRidePrep.z,
      expiresAt:activeRidePrep.expiresAt,
    };
  }

  function commitRide(token){
    if(blocksVehicleOrTravel()){
      activeRidePrep=null;
      return {accepted:false,mode:mobility.mode,reason:'activity_busy'};
    }
    const expectedPrep=activeRidePrep;
    if(!expectedPrep){
      emitNotice('当前车辆周围空间不足，暂时无法上车。',{code:'bike-mount-denied'});
      return {accepted:false,mode:mobility.mode,reason:'token-consumed'};
    }
    if(token===undefined||token===null){
      emitNotice('当前车辆周围空间不足，暂时无法上车。',{code:'bike-mount-denied'});
      return {accepted:false,mode:mobility.mode,reason:'missing-token'};
    }
    const physicsKind=resolveRidePhysicsKind(expectedPrep.vehicleKind,'shared-ebike');
    if(expectedPrep.shared&&expectedPrep.frameId!=='parked-vehicle'&&
      !vehicleCandidate(physicsKind==='bike'?'shared-bike':'shared-ebike',expectedPrep.frameId)){
      activeRidePrep=null;
      return {accepted:false,mode:mobility.mode,reason:'vehicle-not-nearby'};
    }
    const isSharedDock=Boolean(expectedPrep.shared&&expectedPrep.frameId!=='parked-vehicle');
    const {probe,dismountCheck}=createRideClearanceChecks(physicsKind,{sharedDock:isSharedDock});
    const verified=verifyRidePrepToken(token,{
      expectedToken:expectedPrep,
      nowMs:Date.now(),
      lookaheadM:5.0,
      probe,
      dismountCheck,
    });
    if(!verified.ok){
      if(verified.reason!=='token-mismatch')activeRidePrep=null;
      emitNotice('当前车辆周围空间不足，暂时无法上车。',{code:'bike-mount-denied'});
      return {accepted:false,mode:mobility.mode,reason:verified.reason||'ride-blocked'};
    }
    const restriction=vehicleMountRestriction(physicsKind,vehicleLoadout,Boolean(expectedPrep.shared));
    if(restriction){
      activeRidePrep=null;
      return {accepted:false,mode:mobility.mode,reason:restriction};
    }
    const previous={x:player.x,y:player.y,z:player.z,groundY:player.groundY};
    const previousKind=mobility.vehicleKind;
    const approach=bodyWalk({x:previous.x,y:previous.groundY,z:previous.z},{x:expectedPrep.x,y:expectedPrep.y,z:expectedPrep.z},{countProbes:false});
    if(!approach.allowed){
      activeRidePrep=null;
      return {accepted:false,mode:mobility.mode,reason:'approach-blocked'};
    }
    const landingPose=approach.last??{x:expectedPrep.x,y:expectedPrep.y,z:expectedPrep.z};
    const landingCheck=verifyCommittedLandingPose(expectedPrep,landingPose,{maxHorizontalDrift:0.05,maxVerticalDrift:0.05});
    if(!landingCheck.ok){
      activeRidePrep=null;
      emitNotice('当前车辆周围空间不足，暂时无法上车。',{code:'bike-mount-denied'});
      return {accepted:false,mode:mobility.mode,reason:landingCheck.reason||'landing-height-drift'};
    }
    activeRidePrep=null;
    Object.assign(player,{x:expectedPrep.x,y:expectedPrep.y,z:expectedPrep.z,groundY:expectedPrep.y});
    const prevMountLanding=sharedMountLandingOptions;
    sharedMountLandingOptions=isSharedDock?SHARED_DOCK_LANDING_OPTIONS:null;
    let mountFailure;
    try{
      mountFailure=mountVehicleAt(physicsKind,expectedPrep.heading);
    }finally{
      sharedMountLandingOptions=prevMountLanding;
    }
    if(mountFailure){
      Object.assign(player,previous);
      mobility.vehicleKind=previousKind;
      return {accepted:false,mode:mobility.mode,reason:mountFailure};
    }
    sharedScooter=Boolean(expectedPrep.shared);
    mountedFrameId=expectedPrep.frameId??expectedPrep.candidateId??null;
    vehiclePositionReset();
    return {
      accepted:true,
      mode:mobility.mode,
      reason:null,
      frameId:mountedFrameId,
      heading:expectedPrep.heading,
      x:expectedPrep.x,
      z:expectedPrep.z,
    };
  }

  function requestBikeToggle(){
    if(blocksVehicleOrTravel())
      return {accepted:false,mode:mobility.mode,reason:'activity_busy'};
    if(!riding())return requestVehicleMount(vehicleCandidate()?.vehicleKind??'bike');
    const accepted=requestBikeDismount();
    streetToyContext();
    return {accepted,mode:mobility.mode,reason:accepted?null:mobility.stopReason};
  }

  function rideBodyPoints(point,heading,kind){
    if(!kind||VEHICLE_KINDS.includes(kind))return bikeBodyPoints(point,heading,kind);
    const {length,width,height}=vehicleSpec(kind).dimensions;
    // Three overlapping disks cover the rectangular body. NPC indexing expects
    // the centre disk at index one.
    const radius=Math.hypot(width/2,length/6);
    return [-length/3,0,length/3].map(offset=>({
      x:point.x+offset*Math.sin(heading),y:point.y,z:point.z-offset*Math.cos(heading),radius,
      height:Math.max(height,ACTOR_HEIGHT),
    }));
  }

  function universalBandAccess(kind,band){
    if(!band.allowed)return 'ride-restricted';
    const {road,section}=band;
    const tags=road?.sourceTags;
    if(vehicleSpec(kind).chassis!=='human-light'&&
       ['no','private'].some(value=>[tags?.vehicle,tags?.motor_vehicle].includes(value)))return 'ride-restricted';
    const roadKind=road?.kind??tags?.highway;
    const walkway=section?section.role!=='carriageway':band.basis==='outdoor-shared-path'||roadKind==='cycleway';
    const width=section?section.max-section.min:road?.crossSection?.width??road?.width;
    // Use the rendered cross-section. A six-metre carriageway can support two
    // three-metre lanes, while a passage under three metres is an alley.
    const roadClass=walkway?'alley':road?.roadClass??(width>=6?'avenue':width>=3?'street':'alley');
    return canEnterRoadClass(kind,roadClass,width).reason;
  }

  function universalRoadPatch(kind,x,z,reference){
    let best=null;
    for(const owner of supportOwners(x,z)){
      for(const {a,b,c,metadata} of owner.walkSurfaceIndex.footprintPatches(x,z,0,reference,.32)){
        const bands=metadata.rideBands??(metadata.rideBand?[metadata.rideBand]:null);
        if(!bands&&metadata.footprintOnly&&!metadata.steppedTread)continue;
        const dx=b[0]-a[0],dz=b[2]-a[2],ex=c[0]-a[0],ez=c[2]-a[2],den=dx*ez-dz*ex;
        if(!den)continue;
        const u=((x-a[0])*ez-(z-a[2])*ex)/den,v=(dx*(z-a[2])-dz*(x-a[0]))/den;
        if(Math.min(u,v,1-u-v)<-1e-5)continue;
        const y=a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]);
        const roadBand=Boolean(bands?.length);
        const reason=roadBand&&!metadata.steppedTread&&metadata.kind!=='stairs'?
          bands.map(band=>universalBandAccess(kind,band)).find(Boolean)??null:'ride-restricted';
        if(best&&Math.abs(y-best.y)<.008){
          if(best.roadBand&&!roadBand||best.roadBand===roadBand&&best.reason&&!reason)continue;
          if(best.roadBand===roadBand&&Boolean(best.reason)===Boolean(reason)&&Math.abs(y-reference)>=Math.abs(best.y-reference))continue;
        }else if(best&&Math.abs(y-reference)>=Math.abs(best.y-reference))continue;
        best={y,reason,roadBand,gx:((b[1]-a[1])*ez-dz*(c[1]-a[1]))/den,
          gz:(dx*(c[1]-a[1])-(b[1]-a[1])*ex)/den};
      }
    }
    return best??{reason:'ride-restricted'};
  }

  function universalRideSite(kind,from,to,heading,previousHeading,actors){
    const corners=vehicleFootprintPoints(kind,to.x,to.z,heading);
    const perimeter=corners.flatMap((corner,index)=>{
      const next=corners[(index+1)%corners.length];
      return [corner,{x:(corner.x+next.x)/2,z:(corner.z+next.z)/2}];
    });
    const fx=Math.sin(heading),fz=-Math.cos(heading);
    let center;
    for(const point of [to,...perimeter]){
      const {x,z}=point;
      if(!withinBounds(x,z,bounds))return {reason:'missing-chunk'};
      const entry=findEntry(x,z);
      if(!entry)return {reason:chunkBoundary(keyAt(x,z)).code};
      const patch=universalRoadPatch(kind,x,z,from.y);
      if(patch.reason)return patch;
      if(Math.abs(patch.gx*fx+patch.gz*fz)>.12+1e-6||
         Math.abs(-patch.gx*fz+patch.gz*fx)>.08+1e-6)return {reason:'ride-slope'};
      if(patch.y-from.y>.16+1e-5||from.y-patch.y>.24+1e-5)return {reason:'ride-ledge'};
      if(waterAt(entry,x,z,patch.y))return {reason:'ride-water'};
      if(!center)center=patch;
    }
    const start=rideBodyPoints(from,previousHeading,kind),end=rideBodyPoints({...to,y:center.y},heading,kind);
    for(let i=0;i<end.length;i++){
      const a=start[i],b=end[i];
      const occupied=actors.some(actor=>actor.id!=='player'&&actor.id!=='parked-bike'&&
        b.y<actor.y+(actor.height??ACTOR_HEIGHT)&&b.y+b.height>actor.y&&
        Math.hypot(b.x-actor.x,b.z-actor.z)<b.radius+(actor.radius??ACTOR_BODY.radius)+ACTOR_BODY.gap);
      if(occupied||sweepActors(a,b,actors,'player'))return {reason:'actor-collision'};
      for(const entry of entries.values()){
        if(segmentHitsFurniture(entry,a,b,null,b)||
           buildingAt(entry,(a.x+b.x)/2,(a.z+b.z)/2,Math.min(a.y,b.y),
             {radius:b.radius+Math.hypot(a.x-b.x,a.z-b.z)/2,height:b.height+Math.abs(a.y-b.y)})){
          return {reason:'bike-obstacle'};
        }
      }
    }
    return {y:center.y,slope:center.gx*fx+center.gz*fz};
  }

  function universalLanding(kind,from,heading,actors){
    const {width}=vehicleSpec(kind).dimensions,offset=width/2+ACTOR_BODY.radius+ACTOR_BODY.gap+.10;
    for(const side of [offset,-offset,offset+.25,-offset-.25]){
      const to={x:from.x+Math.cos(heading)*side,z:from.z+Math.sin(heading)*side};
      const trace=traceWalk(from,to,{probeStep:walkStep});
      if(!trace.allowed||Math.abs(trace.last.y-from.y)>.12||!standingSupport(trace.last,{maxVertical:.12})||
         sweepActors(from,trace.last,actors,'player'))continue;
      const {x,y,z}=trace.last;
      if(actors.some(actor=>actor.id!=='player'&&actor.id!=='parked-bike'&&Math.abs(actor.y-y)<ACTOR_HEIGHT&&
         Math.hypot(x-actor.x,z-actor.z)<ACTOR_BODY.radius+(actor.radius??ACTOR_BODY.radius)+ACTOR_BODY.gap))continue;
      return trace.last;
    }
    return null;
  }

  function universalMountSite(kind,heading){
    const from={x:player.x,y:player.groundY,z:player.z};
    if(photoMode||activeConversation||player.jumpOffset||player.jumpVelocity||Math.hypot(moveVelocity.x,moveVelocity.z)>.35||
       !standingSupport(from,{maxVertical:.16,fitBody:createBodyFootprintQuery()}))return {reason:'ride-restricted'};
    const actors=npcs.map(npc=>({id:npcId(npc),x:npc.root.position.x,y:npc.root.position.y,z:npc.root.position.z}));
    const site=universalRideSite(kind,from,from,heading,heading,actors);
    if(site.reason)return site;
    return universalLanding(kind,{...from,y:site.y},heading,actors)?site:{reason:'no-dismount'};
  }

  function syncUniversalVehicle(distance=0,dt=0,braking=false){
    const {root}=universalVehicle;
    root.visible=true;
    root.position.set(player.x,player.y,player.z);
    root.rotation.y=-mobility.heading;
    const road=nearestRoadSurface(findEntry(player.x,player.z),player.x,player.z,player.groundY);
    const onRoad=Boolean(road);
    const roadSurface=road?.kind??(onRoad?'road':'offroad');
    const wetness=cityWeather.roadWetness?.wetness??(weather==='rain'?1:0);
    universalVehicle.update({distance,dt,speed:mobility.speed,braking,steer:mobility.steer,lean:mobility.lean,
      pitch:mobility.pitch+mobility.groundPitch,nightWeight:facadeGlowCurrent,wetness,roadSurface,onRoad});
  }

  function mountUniversalVehicle(kind,heading,{y,slope}){
    const model=parkedUniversal?.vehicleId===kind?parkedUniversal:createVehicleModel(kind,{loadout:vehicleLoadout});
    if(model===parkedUniversal)parkedUniversal=null;
    resetBike();
    model.unpark();
    universalVehicle=model;
    worldRoot.add(model.root);
    Object.assign(mobility,createVehicleMotionState(kind),{
      mode:'ride',vehicleKind:kind,heading,phase:0,groundPitch:Math.atan(slope),
    });
    Object.assign(player,{y,groundY:y,safe:{x:player.x,y,z:player.z},jumpWasDown:false,jumpBufferTimer:0});
    blocked=null;
    setAutoWalk(false);
    stride.reset();footsteps.length=0;
    exitStreetPlay({preserveToyHold:true});
    syncUniversalVehicle();
    playerMade.root.position.copy(model.root.position);
    playerMade.root.rotation.y=bodyHeading(Math.sin(heading),-Math.cos(heading));
    ridePose();
    streetToyContext();
    emitNotice('载具已就绪',{code:'bike-mount'});
  }

  function finishUniversalDismount(){
    const callback=afterDismount;
    const from={x:player.x,y:player.groundY,z:player.z};
    const landing=universalLanding(mobility.vehicleKind,from,mobility.heading,refreshActorBodies());
    if(!landing){
      afterDismount=null;
      Object.assign(mobility,{mode:'ride',speed:0,stopReason:'no-dismount'});
      emitNotice('这里没有安全落脚点',{code:'no-dismount'});
      return false;
    }
    const vehicleKind=mobility.vehicleKind,heading=mobility.heading,model=universalVehicle;
    universalVehicle=null;
    resetBike();
    parkedUniversal=model;
    model.park();
    mobility.parked={...from,heading,vehicleKind};
    Object.assign(player,{...landing,groundY:landing.y,safe:{...landing},jumpVelocity:0,jumpOffset:0,jumpWasDown:false,jumpBufferTimer:0});
    suppressJump=true;
    playerMade.root.position.set(player.x,player.y,player.z);
    playerMade.pose();
    vehiclePositionReset();
    streetToyContext();
    notifyState(true);
    callback?.();
    return true;
  }

  function requestBikeDismount(callback=null){
    if(!universalVehicle)return dismountBike(callback);
    afterDismount=callback;
    mobility.mode='stopping';
    mobility.stopReason='dismount';
    return mobility.speed>.35||finishUniversalDismount();
  }

  function updateUniversalVehicle(dt,command,frame){
    if(frame===undefined||frame!==rideFrame){rideFrame=frame;rideFrameTime=0;}
    const allowed=Math.min(dt,Math.max(0,MAX_FRAME_DT-rideFrameTime));
    rideFrameTime+=allowed;
    scooterTime+=allowed;
    const steps=Math.floor((scooterTime+1e-10)/FIXED_PHYSICS_STEP);
    scooterTime=Math.max(0,scooterTime-steps*FIXED_PHYSICS_STEP);
    rideSampleMs=0;
    if(!steps)return;
    const kind=mobility.vehicleKind,wet=weather==='rain',stopping=mobility.mode==='stopping';
    const reducedMotion=Boolean(visualDetails.reducedMotion||motionPreference?.matches);
    const actors=refreshActorBodies();
    let from={x:player.x,y:player.groundY,z:player.z},distance=0,reason=null;
    for(let i=0;i<steps;i++){
      const next=stepUniversalVehicle(mobility,command,FIXED_PHYSICS_STEP,
        {wet,weather,stopping,slope:Math.tan(mobility.groundPitch),loadout:vehicleLoadout,cargoWeightKg:deliveryCargoWeightKg,reducedMotion});
      rideSampleMs+=FIXED_PHYSICS_STEP*1000;
      if(next.distance>0){
        const to={x:from.x+next.dx,z:from.z+next.dz};
        const site=universalRideSite(kind,from,to,next.heading,mobility.heading,actors);
        if(site.reason){
          mobility.speed=0;
          reason=site.reason;
          break;
        }
        from={...to,y:site.y};
        next.groundPitch=Math.atan(site.slope);
      }
      distance+=next.distance;
      if(next.pedaling)next.phase+=next.distance/.25;
      Object.assign(mobility,next);
      if(stopping&&mobility.speed<=.35)break;
    }
    mobility.distanceRidden+=distance;
    Object.assign(player,{...from,groundY:from.y,safe:{...from}});
    const travel=mobility.heading+mobility.slip;
    moveVelocity={x:Math.sin(travel)*mobility.speed,z:-Math.cos(travel)*mobility.speed};
    const braking=Boolean(command?.brake||stopping||(command?.throttle??0)<-0.05);
    syncUniversalVehicle(distance,rideSampleMs/1000,braking);
    updateBikeAhead();
    if(stopping){
      if(mobility.speed<=.35)finishUniversalDismount();
    }else if(reason||mobility.stopReason!=='no-dismount'){
      mobility.stopReason=reason;
    }
  }

  function applyStreetEconomyEffects(result){
    if(disposed)return false;
    streetToyContext();
    const changed=streetToys.applyEffects(result);
    if(changed)syncStreetEffects(!photoMode&&cameraMode==='first');
    return changed;
  }

  function reactToNightMarketFood(){
    if(disposed)return;
    bitePuff=.85;
    syncStreetEffects(cameraMode==='first');
  }

  function syncStreetPeer(actor,state){
    actor.root.getWorldPosition(streetPeerPosition);
    const x=streetPeerPosition.x+renderOriginX,y=streetPeerPosition.y,z=streetPeerPosition.z+renderOriginZ;
    const blocked=VEHICLE_KINDS.includes(actor.root.userData.pose);
    streetToys.setPeer(actor.id,actor.root,{x,y,z,yaw:-actor.root.parent?.rotation.y||0,blocked},state);
    if(state&&Object.hasOwn(state,'seatId')){
      if(!state.seatId)seats.standUp(actor.id);
      else{
        const seat=streetLife.findNearbyStools(x,z,1).find(stool=>stool.seatId===state.seatId&&Math.abs(stool.y-y)<.9);
        if(!blocked&&seat)seats.sit(seat.seatId,actor.id,seat);
      }
    }
    const occupied=seats.getActorSeat(actor.id);
    if(occupied&&(blocked||!streetLife.findNearbyStools(x,z,1.4).some(seat=>seat.seatId===occupied.seatId&&Math.abs(seat.y-y)<.9)))seats.standUp(actor.id);
  }

  // A room adapter forwards presentation and transient actions from its peers.
  // Neither endpoint can settle an activity or mutate the economy.
  function setStreetPeerPresentation(id,state){
    if(disposed||typeof id!=='string'||id==='self'||!state)return false;
    const actor=friends?.actors().find(peer=>peer.id===id);
    if(!actor)return false;
    streetToyContext();
    streetPeers.add(id);
    syncStreetPeer(actor,state);
    return true;
  }

  function removeStreetPeerPresentation(id){
    if(!streetPeers.delete(id))return false;
    seats.standUp(id);
    streetToys.removePeer(id);
    return true;
  }

  function showStreetLine(line){
    streetLine=line;
    streetLineTime=3.6;
  }

  function exitStreetPlay({preserveToyHold=false}={}){
    const hadSpot=Boolean(streetSpot);
    const hadSeat=standStreetSeat();
    const hadOrder=streetOrders.cancel();
    const hadTrick=streetTricks.cancel('exit');
    const hadToy=streetToys.exit({preserveHeld:preserveToyHold});
    if(hadSpot)foodPlay.exit();
    cancelFishing();
    riverPlay.exit();
    streetSpot=null;
    return hadSpot||hadSeat||hadOrder||hadTrick||hadToy;
  }

  function setFishingLoadout({rodSku,baitSku}={}){
    if(disposed||!Object.hasOwn(FISHING_RODS,rodSku)||!Object.hasOwn(FISHING_BAITS,baitSku))return false;
    fishingLoadout=Object.freeze({rodSku,baitSku});
    return true;
  }

  function findFishingWater(spot,distance){
    const dx=Math.sin(spot.yaw),dz=Math.cos(spot.yaw);
    const x=spot.x+dx*distance,z=spot.z+dz*distance;
    const water=findEntry(x,z)?.water.find(area=>regionContains(area,x,z));
    const y=water&&waterHeightAt(water,x,z);
    return Number.isFinite(y)?{x,y,z,...(fishingV2&&{bodyId:water.waterBodyId??water.sourceKey??water.id})}:null;
  }

  function playFishingCue(cue,options){
    cityAudio?.playFishingCue?.(cue,options);
  }

  function discardFishingReceipt(cast){
    if(!cast?.recorded||cast.pending)return;
    cast.recorded=false;
    // A discarded cast may still have a receipt, but it can never be kept by this session.
    void Promise.resolve().then(()=>onFishingAction('releaseCatch',{catchId:cast.id})).catch(()=>{});
  }

  function cancelFishing(){
    if(streetKind(streetSpot)!=='river-fishing')return false;
    const cast=fishingCast;
    fishingCast=null;
    streetSpot=null;
    riverPlay.act('stow');
    riverPlay.exit();
    if(streetHeld?.kind==='catch')holdStreetItem(null);
    fishingVisuals.hide('local');
    cityWater.clearRipples();
    discardFishingReceipt(cast);
    return true;
  }

  function submitFishingAction(cast,method,request,accept){
    cast.pending=method;
    const finish=ok=>{
      cast.pending=null;
      if(ok)cast.recorded=method==='beginFishingCast'&&Boolean(onFishingAction);
      if(disposed||cast!==fishingCast){
        discardFishingReceipt(cast);
        return;
      }
      if(ok)accept();
      else if(method==='beginFishingCast'){
        fishingCast=null;
        riverPlay.act('reset');
        syncStreetEffects(cameraMode==='first');
      }
    };
    if(!onFishingAction){
      finish(method!=='keepCatch'&&cast.loadout.baitSku===DEFAULT_FISHING_LOADOUT.baitSku
        &&cast.loadout.rodSku===DEFAULT_FISHING_LOADOUT.rodSku);
    }else{
      // The request owns this cast until its receipt settles. Exit can invalidate it.
      void Promise.resolve().then(()=>cast===fishingCast&&onFishingAction(method,request))
        .then(result=>finish(result===true||result?.ok===true),()=>finish(false));
    }
    return true;
  }

  function startFishingCast(river){
    const distance=8+8*(river.rod?.charge??0);
    const water=findFishingWater(streetSpot,distance);
    if(!water)return false;
    const loadout=fishingLoadout,id=`cast:${streetSession}:${++fishingSequence}`;
    const cast={id,water,distance,loadout,pending:null,recorded:false,held:null};
    fishingCast=cast;
    return submitFishingAction(cast,'beginFishingCast',{castId:id,...loadout,...(fishingV2&&{ruleVersion:2})},()=>{
      riverPlay.act('cast',{castId:id,waterBodyId:water.bodyId,rodEffects:FISHING_RODS[loadout.rodSku].effect,
        baitEffects:FISHING_BAITS[loadout.baitSku].effect});
      playFishingCue('cast',{eventId:`${id}:cast`});
      syncStreetEffects(cameraMode==='first');
    });
  }

  function actFishing(action,river){
    const cast=fishingCast;
    if(action==='stow'||action==='charge-cancel')return cancelFishing();
    if(cast?.pending)return false;
    if(action==='interact'){
      action={idle:'cast',charging:'cast',escaped:'cast',biting:'hook'}[river.phase];
    }
    if(!cast?.held&&['idle','charging','escaped'].includes(river.phase)){
      if(action==='cast')return startFishingCast(river);
      if(action==='charge-start'&&river.phase!=='charging'){
        riverPlay.act(action);
        syncStreetEffects(cameraMode==='first');
        return true;
      }
    }
    if((action==='hook'||action==='reel')&&river.phase==='biting'){
      riverPlay.act('hook');
      fishingPulse=0;
      return true;
    }
    if(river.phase==='fighting'&&(action==='reel-start'||action==='reel-stop')){
      riverPlay.act(action);
      return true;
    }
    if(action==='hold'&&river.catch){
      cast.held=river.catch;
      riverPlay.act(action);
      holdStreetItem(cast.held.heldVisual,'catch',cast.held);
      fishingVisuals.hide('local');
      return true;
    }
    const caught=river.catch??cast?.held;
    if(!caught||!['keep','release'].includes(action)||action==='keep'&&caught.kind==='souvenir')return false;
    const {catchId,id:speciesId,weightG,lengthCm}=caught;
    const request=action==='keep'?{catchId,speciesId,weightG,lengthCm}:{catchId};
    return submitFishingAction(cast,action==='keep'?'keepCatch':'releaseCatch',request,()=>{
      const next=riverPlay.act(action);
      riverPlay.act('stow');
      if(streetHeld?.kind==='catch')holdStreetItem(null);
      if(next.quip)showStreetLine(next.quip);
      fishingCast=null;
      fishingVisuals.hide('local');
      cityWater.clearRipples();
    });
  }

  function fishingSnapshot(river=riverPlay.getState()){
    if(streetKind(streetSpot)!=='river-fishing')return null;
    const caught=river.catch??fishingCast?.held;
    return {phase:caught?'caught':river.phase,rodSku:fishingCast?.loadout.rodSku??fishingLoadout.rodSku,
      bend:river.rod?.bend??0,tension:river.rod?.tension??0,castProgress:river.rod?.castProgress??0,
      fishId:caught?.id??null,weightG:caught?.weightG??null};
  }

  function actStreetPlay(action,value){
    if(disposed||venues.instance)return false;
    if(action==='exit')return exitStreetPlay();
    if(action==='stow'&&cancelFishing())return true;
    const interior=streetToyContext();
    if(riding()||photoMode||interior)return false;
    if(action==='sit')return sitStreetSeat(value);
    if(action==='stand')return standStreetSeat();
    if(action?.startsWith?.('toy-')){
      const changed=streetToys.act(action.slice(4),value);
      if(changed)syncStreetEffects(cameraMode==='first');
      return changed;
    }
    if(action==='order-start'){
      const requested=findStreetCandidateById(value);
      const spot=streetSpot&&streetKind(streetSpot).startsWith('food-')?streetSpot:requested??streetCandidate();
      if(!streetKind(spot)?.startsWith('food-')||streetOrders.getState().phase!=='idle')return false;
      exitStreetPlay();
      setAutoWalk(false);
      return streetOrders.accept(spot,player);
    }
    if(action==='order-select')return streetOrders.select(value);
    if(action==='order-noodles')return streetOrders.setNoodleStyle(value);
    if(action==='order-plate')return streetOrders.plate();
    if(action==='order-deliver')return streetOrders.deliver(player);
    if(action==='order-cancel')return streetOrders.cancel();
    if(action==='trick-start')return Boolean(value&&typeof value==='object'&&streetTricks.start(player,value));
    if(action==='trick-input'){const res=streetTricks.input(value,player);return Boolean(res?.ok);}
    if(action==='trick-cancel')return streetTricks.cancel(value||'manual');
    if(action==='interact'&&streetOrders.getState().phase!=='idle')return false;
    if(action==='stow'&&(streetHeld||foodPlay.getState().held)){
      if(foodPlay.getState().held)foodPlay.stow();
      if(streetHeld)holdStreetItem(null);
      riverPlay.act('stow');
      return true;
    }
    if(action==='bite'&&streetHeld?.kind==='food')return foodPlay.bite();
    if(!streetSpot&&(action==='interact'||action==='charge-start'||action==='cast')){
      const explicitStreet=action==='interact'&&typeof value==='string'&&value.trim()?value:null;
      const spot=explicitStreet
        ?(vehicleCandidate()?.id===explicitStreet?vehicleCandidate():findStreetCandidateById(explicitStreet))
        :streetCandidate();
      if(explicitStreet&&!spot)return false;
      if(action!=='interact'&&(streetSeat||streetKind(spot)!=='river-fishing'
        ||streetOrders.getState().phase!=='idle'))return false;
      if(!spot)return streetSeat?false:sitStreetSeat();
      if(spot.vehicleKind)return requestVehicleMount(spot.vehicleKind).accepted;
      streetSpot=spot;
      streetEntryYaw=player.yaw;
      streetLineTime=0;
      setAutoWalk(false);
      const kind=streetKind(spot);
      if(kind==='food-stinky-tofu')foodPlay.start(spot,player);
      if(kind.startsWith('river-')){
        const river=riverPlay.enter(spot,player);
        if(!river.spot){streetSpot=null;return false;}
        moveVelocity={x:0,z:0};
        if(kind==='river-fishing'&&action!=='interact')return actFishing(action,river);
      }
      return true;
    }
    if(!streetSpot)return false;
    const kind=streetKind(streetSpot);
    const food=foodPlay.getState(),river=riverPlay.getState();
    if(kind.startsWith('food-')){
      if(action==='noodles')return foodPlay.start(streetSpot,player,{noodleStyle:value});
      if(action==='select')return foodPlay.select(value);
      if(action==='serve'||(action==='interact'&&['seasoning','topping'].includes(food.phase))){
        if(foodPlay.serve())exitStreetPlay();
      }
    }else if(kind==='tea-kiosk'){
      if(action==='tea'||action==='interact'){
        holdStreetItem('tea-cup','tea');
        showStreetLine('捧杯热茶，慢慢逛。');
        exitStreetPlay();
      }
    }else if(kind==='river-bench'){
      if(action==='interact')exitStreetPlay();
    }else if(kind==='river-fishing'){
      return actFishing(action,river);
    }
    return true;
  }

  function getStreetPlayState(){
    const river=riverPlay.getState();
    const trickState=streetTricks.getState();
    const candidates=streetCandidateList();
    const candidate=streetSpot?null:(streetCandidate()??null);
    return {spot:streetSpot,candidate,candidates,
      food:foodPlay.getState(),river:{...river,castId:fishingCast?.id??river.castId,
        pending:fishingCast?.pending??null,water:fishingCast?{...fishingCast.water}:null},
      held:streetHeld,
      line:streetLineTime>0?streetLine:null,order:streetOrders.getState(),trick:trickState.phase==='idle'?null:trickState,
      seat:streetSeat?{...streetSeat}:null,seats:seats.getState(),toys:streetToys.getState()};
  }

  function updateStreetPlay(dt,command){
    streetFxTime+=dt;
    streetLineTime=Math.max(0,streetLineTime-dt);
    bitePuff=Math.max(0,bitePuff-dt);
    const interior=streetToyContext();
    streetToys.update(dt);
    if(riding()||photoMode||interior){
      if(streetSpot||streetSeat||streetOrders.getState().phase!=='idle')exitStreetPlay({preserveToyHold:true});
      return;
    }
    if(streetSeat&&(command.forward||command.right||command.jump))standStreetSeat();
    streetOrders.update(dt,player);
    streetTricks.update(dt,player);
    if(!streetSpot)return;
    const kind=streetKind(streetSpot);
    const distance=Math.hypot(player.x-streetSpot.x,player.z-streetSpot.z);
    const turn=Math.abs(Math.atan2(Math.sin(player.yaw-streetEntryYaw),Math.cos(player.yaw-streetEntryYaw)));
    const seated=kind==='river-bench';
    if(photoMode||riding()||distance>(kind.startsWith('river-')?RIVER_FISHING_RANGE_M:FOOD_PLAY_RADIUS)
      ||Math.abs(streetSpot.y-player.groundY)>1.2||(!seated&&turn>Math.PI*.52)
      ||(seated&&(command.forward||command.right||command.jump))){
      exitStreetPlay();
      return;
    }
    if(kind.startsWith('food-'))foodPlay.update(dt,player);
    if(kind==='river-bench')riverPlay.update(dt,{position:player,clockHour:clock.hour});
    if(kind!=='river-fishing')return;
    playerMade.root.rotation.y=bodyHeading(Math.sin(streetSpot.yaw),Math.cos(streetSpot.yaw));
    if(fishingCast?.pending)return;
    const previous=riverPlay.getState().phase;
    const river=riverPlay.update(dt,{position:player,clockHour:clock.hour});
    const cast=fishingCast;
    if(!cast||cast.held)return;
    let cue=null;
    if(river.phase==='waiting'&&previous!==river.phase)cue='splash';
    if(river.phase==='biting'&&previous!==river.phase)cue='bite';
    if(river.phase==='fighting'){
      cast.water=findFishingWater(streetSpot,Math.min(cast.distance,river.rod.lineLengthM))??cast.water;
      fishingPulse-=dt;
      if(fishingPulse<=0){cue='reel';fishingPulse=.45;}
    }
    if(river.phase==='caught'&&previous!==river.phase)cue='catch';
    if(river.phase==='escaped'&&previous!==river.phase){
      playFishingCue('snap',{eventId:`${cast.id}:snap`});
      discardFishingReceipt(cast);
      fishingCast=null;
      cityWater.clearRipples();
    }
    if(cue){
      cityWater.emitRipple({...cast.water,strength:cue==='reel'?.8:1});
      playFishingCue(cue,{tension:river.rod?.tension,eventId:cue==='reel'?undefined:`${cast.id}:${cue}`});
    }
    if(cue==='catch')onStreetFind?.('catch',river.catch.id);
  }

  function syncStreetEffects(firstPerson,dt=0){
    const food=foodPlay.getState(),river=riverPlay.getState();
    streetHandView.visible=firstPerson&&!riding()&&Boolean(streetHeld)&&!toyHandView.children.length;
    if(firstPerson&&(streetHandView.visible||toyHandView.children.length)){
      const halfWidth=.77*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*camera.aspect;
      streetHandView.position.x=Math.min(.27,halfWidth*.42);
      streetHandView.scale.setScalar(Math.min(1,halfWidth*2.45));
      toyHandView.position.copy(streetHandView.position);
      toyHandView.scale.copy(streetHandView.scale);
    }
    steam.visible=Boolean(streetSpot&&food.effects.steam)||bitePuff>0;
    if(steam.visible){
      const spot=streetSpot;
      const atStall=spot&&food.effects.steam>0;
      const steamCount=atStall?Math.ceil(3+5*food.effects.steam):0;
      const bubbles=atStall?Math.min(3,Math.ceil(food.effects.bubbleRate/3)):0;
      const puffs=bitePuff>0?12-steamCount-bubbles:0;
      steam.count=steamCount+bubbles+puffs;
      for(let i=0;i<steam.count;i++){
        const abovePot=i<steamCount,overOil=!abovePot&&i<steamCount+bubbles;
        const life=(streetFxTime*(overOil?1+food.effects.bubbleRate/8:.83)+i*.39)%1;
        const wobble=Math.sin(i*2.4+life*3);
        const extent=overOil?.18:.09+life*.12;
        steamPiece.rotation.y=i*.63;
        if(abovePot||overOil){
          steamPiece.position.set(spot.x-.52*Math.cos(spot.yaw)+wobble*extent,
            spot.y+1.27+life*(overOil?.16:.52),spot.z+.52*Math.sin(spot.yaw)+Math.cos(i*2)*extent);
        }else{
          steamPiece.position.set(player.x+Math.sin(player.yaw)*.7+wobble*extent,
            player.y+1.22+(.85-bitePuff)*.78,player.z-Math.cos(player.yaw)*.7+Math.cos(i*2)*extent);
        }
        steamPiece.scale.setScalar(overOil?.045*(1-life)+.014:.035+life*.06);
        steamPiece.updateMatrix();
        steam.setMatrixAt(i,steamPiece.matrix);
      }
      steam.instanceMatrix.needsUpdate=true;
    }
    if(streetKind(streetSpot)==='river-fishing'&&FISHING_ACTIVE_PHASES.includes(river.phase)){
      fishingVisuals.update({...river,origin:player,water:fishingCast?.water,
        rodSku:fishingCast?.loadout.rodSku??fishingLoadout.rodSku,
        facing:{x:Math.sin(streetSpot.yaw),z:Math.cos(streetSpot.yaw)}},dt);
    }else fishingVisuals.hide('local');
  }

  function measureCabinPartBounds(meshes){
    if(!meshes?.length)return null;
    let minY=Infinity,maxY=-Infinity,minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for(const mesh of meshes){
      if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
      taxiTmpBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      minX=Math.min(minX,taxiTmpBox.min.x);maxX=Math.max(maxX,taxiTmpBox.max.x);
      minY=Math.min(minY,taxiTmpBox.min.y);maxY=Math.max(maxY,taxiTmpBox.max.y);
      minZ=Math.min(minZ,taxiTmpBox.min.z);maxZ=Math.max(maxZ,taxiTmpBox.max.z);
    }
    return Number.isFinite(minY)?{minX,maxX,minY,maxY,minZ,maxZ}:null;
  }

  function updateTaxiCamera(dt) {
    const {position,target,yaw=0,seat='rear',localEye,vehicleDimensions,vehiclePosition}=passengerView;
    const vehicleRoot=taxiSession?.vehicleRoot??null;
    const metrics=taxiCabin?.userData?.cabinMetrics??null;
    if(vehicleRoot)vehicleRoot.updateWorldMatrix(true,true);
    const opaqueCabinMeshes=metrics?.opaqueCabinMeshes??[];
    const partMeshes=metrics?.partMeshes??{};
    const seatBounds=measureCabinPartBounds(partMeshes['front-seat-backrest']);
    const headrestBounds=measureCabinPartBounds(partMeshes['front-headrest']);
    const roofBounds=measureCabinPartBounds(partMeshes['roof']);
    const sinY=Math.sin(yaw),cosY=Math.cos(yaw);
    const forwardDir=taxiTmpVecC.set(-sinY,0,-cosY).normalize();
    const rightX=cosY,rightZ=-sinY;
    const probeDist=Math.max(2.5,(metrics?.wheelbase??vehicleDimensions?.wheelbase??2.6)*1.15);

    const probeCabinSightline=(eyeX,eyeY,eyeZ)=>{
      if(!opaqueCabinMeshes.length)return null;
      // Check center sightline + inner-center frustum rays so low roof / front
      // seat headrests intruding into the central viewport trigger repositioning.
      const offsets=[[0,0],[0.14,0],[-0.14,0],[0,0.12],[0,-0.12],[0.14,0.10],[-0.14,0.10],[0.14,-0.10],[-0.14,-0.10],[0,0.22],[0.26,-0.16],[-0.26,-0.16]];
      let firstHit=null;
      for(const [rx,ry] of offsets){
        taxiTmpVecA.set(eyeX-renderOriginX,eyeY,eyeZ-renderOriginZ);
        taxiTmpVecB.set(forwardDir.x+rightX*rx,ry,forwardDir.z+rightZ*rx).normalize();
        taxiRaycaster.set(taxiTmpVecA,taxiTmpVecB);
        taxiRaycaster.near=0.01;taxiRaycaster.far=probeDist;
        const hit=findFirstOpaqueHit(taxiRaycaster,opaqueCabinMeshes,{doubleSided:true});
        if(hit&&(!firstHit||hit.distance<firstHit.distance)){
          firstHit={part:hit.object?.userData?.cabinPart??hit.object?.name??'cabin',distance:hit.distance,point:{x:hit.point.x+renderOriginX,y:hit.point.y,z:hit.point.z+renderOriginZ}};
        }
      }
      return firstHit;
    };

    const nominalHit=probeCabinSightline(position.x,position.y,position.z);
    let chosenEye={x:position.x,y:position.y,z:position.z};
    let chosenTarget={x:target.x,y:target.y,z:target.z};
    let resolvedHit=nominalHit;
    let adjusted=false;
    let mode='cabin';

    if(nominalHit&&metrics){
      const basePos=vehiclePosition??{x:player.x,y:player.groundY,z:player.z};
      const w=metrics.width,h=metrics.height,wb=metrics.wheelbase;
      const baseLocalX=localEye?.x??(seat==='front'?w*0.20:w*0.17);
      const baseLocalY=localEye?.y??(position.y-basePos.y);
      const baseLocalZ=localEye?.z??(seat==='front'?-wb*0.18:wb*0.24);
      const roofClearY=roofBounds?Math.min(roofBounds.minY-0.08,basePos.y+h*0.92):basePos.y+h*0.90;
      const headrestClearY=headrestBounds?Math.max(position.y,headrestBounds.maxY+0.08):position.y;
      const liftedY=Math.min(roofClearY,headrestClearY);
      const windshieldY=Math.min(roofClearY,basePos.y+h*0.88);
      const localCandidates=[
        // Prefer lateral shift into clear center aisle while keeping exact nominal eye Y.
        {lx:0,wy:position.y,lz:baseLocalZ},
        {lx:w*0.06,wy:position.y,lz:baseLocalZ},
        {lx:-w*0.06,wy:position.y,lz:baseLocalZ},
        {lx:0,wy:liftedY,lz:baseLocalZ},
        {lx:baseLocalX*0.35,wy:liftedY,lz:baseLocalZ-0.14},
        // Panoramic front-windshield vantage: clears both front headrests and low roof.
        {lx:0,wy:windshieldY,lz:-wb*0.34},
        {lx:0,wy:windshieldY,lz:-wb*0.30},
        {lx:0,wy:liftedY,lz:-wb*0.22},
      ];
      for(const cand of localCandidates){
        const wx=basePos.x+cand.lx*cosY+cand.lz*sinY;
        const wz=basePos.z-cand.lx*sinY+cand.lz*cosY;
        const hit=probeCabinSightline(wx,cand.wy,wz);
        if(!hit){
          chosenEye={x:wx,y:cand.wy,z:wz};
          chosenTarget={x:wx+forwardDir.x*6,y:cand.wy+0.24,z:wz+forwardDir.z*6};
          resolvedHit=null;
          adjusted=true;
          break;
        }
      }
    }

    const basePos=vehiclePosition??{x:player.x,y:player.groundY,z:player.z};
    const currentChunkKey=keyAt(basePos.x,basePos.z);
    const chunkReady=Boolean(findEntry(basePos.x,basePos.z));
    const aheadChunkKey=keyAt(basePos.x+forwardDir.x*24,basePos.z+forwardDir.z*24);
    const pendingTaxiChunks=[];
    if(!chunkReady&&chunkSources[currentChunkKey]){
      pendingTaxiChunks.push(currentChunkKey);
      prefetchChunk(currentChunkKey);
    }
    if(!findEntry(aheadChunkKey?basePos.x+forwardDir.x*24:basePos.x,aheadChunkKey?basePos.z+forwardDir.z*24:basePos.z)&&chunkSources[aheadChunkKey]){
      if(!pendingTaxiChunks.includes(aheadChunkKey))pendingTaxiChunks.push(aheadChunkKey);
      prefetchChunk(aheadChunkKey);
    }
    const eyeEntry=findEntry(chosenEye.x,chosenEye.z);
    const eyeInsideBuilding=Boolean(eyeEntry&&buildingAt(eyeEntry,chosenEye.x,chosenEye.z,chosenEye.y,{radius:0.25,height:0.6}));
    let buildingHit=null;
    if(!resolvedHit){
      const envOccluders=cameraOccludersAt(chosenEye,8,{includeVehicles:false}).filter(m=>{
        if(!vehicleRoot)return true;
        let p=m;while(p){if(p===vehicleRoot)return false;p=p.parent;}return true;
      });
      if(envOccluders.length){
        taxiTmpVecA.set(chosenEye.x-renderOriginX,chosenEye.y,chosenEye.z-renderOriginZ);
        taxiRaycaster.set(taxiTmpVecA,forwardDir);
        taxiRaycaster.near=0.02;taxiRaycaster.far=2.2;
        const hit=findFirstOpaqueHit(taxiRaycaster,envOccluders,{doubleSided:true});
        if(hit)buildingHit={part:hit.object?.name||'building',distance:hit.distance};
      }
    }
    const needsEnvRelocate=eyeInsideBuilding||Boolean(buildingHit);

    if(resolvedHit||needsEnvRelocate){
      // Fallback: obstacle-avoiding rear-upper chase view with exterior synchronously shown.
      mode=needsEnvRelocate&&!resolvedHit?'building-avoid-chase':'chase-fallback';
      taxiChaseFallback=true;
      adjusted=true;
      if(taxiCabin){
        taxiCabin.visible=false;
        for(const mesh of metrics?.exterior??[])mesh.visible=true;
      }
      const vLen=metrics?.length??vehicleDimensions?.length??4.4;
      const vHeight=metrics?.height??vehicleDimensions?.height??1.5;
      const idealBack=vLen*0.85+2.2;
      const idealUp=vHeight+1.35;
      const anchorWorld={x:basePos.x,y:basePos.y+vHeight*0.95,z:basePos.z};
      const desiredChase={x:basePos.x-forwardDir.x*idealBack,y:basePos.y+idealUp,z:basePos.z-forwardDir.z*idealBack};
      const occluders=cameraOccludersAt(anchorWorld,idealBack+4).filter(m=>{
        if(!vehicleRoot)return true;
        let p=m;while(p){if(p===vehicleRoot)return false;p=p.parent;}return true;
      });
      taxiTmpVecA.set(anchorWorld.x-renderOriginX,anchorWorld.y,anchorWorld.z-renderOriginZ);
      taxiTmpVecB.set(desiredChase.x-anchorWorld.x,desiredChase.y-anchorWorld.y,desiredChase.z-anchorWorld.z);
      const chaseDist=taxiTmpVecB.length();
      let safeDist=chaseDist;
      if(chaseDist>1e-4&&occluders.length){
        taxiTmpVecB.divideScalar(chaseDist);
        taxiRaycaster.set(taxiTmpVecA,taxiTmpVecB);
        taxiRaycaster.near=0.1;taxiRaycaster.far=chaseDist+0.25;
        const envHit=findFirstOpaqueHit(taxiRaycaster,occluders,{doubleSided:true});
        if(envHit)safeDist=Math.max(1.2,envHit.distance-0.3);
      }
      const scale=chaseDist>1e-4?safeDist/chaseDist:1;
      chosenEye={
        x:anchorWorld.x+(desiredChase.x-anchorWorld.x)*scale,
        y:anchorWorld.y+(desiredChase.y-anchorWorld.y)*scale,
        z:anchorWorld.z+(desiredChase.z-anchorWorld.z)*scale,
      };
      chosenTarget={x:basePos.x+forwardDir.x*4.5,y:basePos.y+vHeight*0.75,z:basePos.z+forwardDir.z*4.5};
      if(camera.near!==0.10){camera.near=0.10;camera.updateProjectionMatrix();}
    }else{
      taxiChaseFallback=false;
      if(taxiCabin){
        taxiCabin.visible=true;
        for(const mesh of metrics?.exterior??[])mesh.visible=false;
      }
      if(camera.near>0.05){camera.near=0.05;camera.updateProjectionMatrix();}
    }

    camera.position.set(chosenEye.x-renderOriginX,chosenEye.y,chosenEye.z-renderOriginZ);
    camera.lookAt(chosenTarget.x-renderOriginX,chosenTarget.y,chosenTarget.z-renderOriginZ);
    camera.updateMatrixWorld();
    const occlusionCause=needsEnvRelocate
      ?'building'
      :resolvedHit
        ?'cabin'
        :(!chunkReady?'chunk-unloaded':'none');
    taxiCameraEvidence={
      mode,seat,adjusted,
      vehiclePosition:{x:basePos.x,y:basePos.y,z:basePos.z},
      seatBounds,headrestBounds,roofBounds,
      firstOpaqueHit:resolvedHit,
      nominalHit,
      buildingHit,
      eyeInsideBuilding,
      nearClip:camera.near,
      chunkKey:currentChunkKey,
      chunkReady,
      pendingChunks:pendingTaxiChunks,
      occlusionCause,
      eye:{...chosenEye},
      target:{...chosenTarget},
    };
    handlebars.visible=false;
    syncStreetEffects(false,dt);
    syncPlayerVisibility('first');
    syncWeatherShelter(false);
    syncChunkVisibility();
  }

  const WELCOME_DIRECTOR_CONFIG = {
    hour: 19.05,
    weather: 'clear',
    requiredChunk: welcomeDirectorConfig.requiredChunk,
    mobileSkylineChunk: welcomeDirectorConfig.mobileSkylineChunk,
    extraChunks: welcomeDirectorConfig.extraChunks,
    portraitAspectThreshold: 0.85,
    landscape: {
      position: { x: -3762, y: 46.5, z: 1408 },
      target: { x: -3670, y: 61, z: 1222 },
      fov: 45,
    },
    portrait: {
      position: { x: -3852, y: 46.5, z: 1465 },
      target: { x: -3640, y: 38, z: 1262 },
      fov: 74,
    },
  };
  let welcomeSavedState = null;
  let welcomeDirectorOverride = null;
  let welcomeDirectorElapsedSec = 0;
  let welcomeCoverRevealed = false;
  function setWelcomeCoverRevealed(revealed = true) {
    welcomeCoverRevealed = Boolean(revealed);
  }

  function canUseWelcomeDirector() {
    if (welcomeDirectorOverride?.position && welcomeDirectorOverride?.target) return true;
    return Boolean(chunkSources?.[WELCOME_DIRECTOR_CONFIG.requiredChunk]);
  }

  function resolveWelcomeDirectorShot() {
    if (welcomeDirectorOverride?.position && welcomeDirectorOverride?.target) {
      return welcomeDirectorOverride;
    }
    const aspect = Number.isFinite(camera?.aspect) && camera.aspect > 0 ? camera.aspect : (16 / 9);
    return aspect < WELCOME_DIRECTOR_CONFIG.portraitAspectThreshold
      ? computePortraitWelcomeShot(aspect, WELCOME_DIRECTOR_CONFIG.landscape, WELCOME_DIRECTOR_CONFIG.portrait)
      : WELCOME_DIRECTOR_CONFIG.landscape;
  }

  function applyWelcomeDirectorCamera(elapsedSec = welcomeDirectorElapsedSec) {
    if (!welcomePreview || !canUseWelcomeDirector()) return false;
    const shot = resolveWelcomeDirectorShot();
    const nextFov = Number.isFinite(shot.fov) ? shot.fov : baseFov;
    if (camera.fov !== nextFov) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
    cameraRig.reset();
    const reducedMotion = Boolean(
      motionPreference?.matches
      || shot.staticFrame
      || shot.reducedMotion
      || welcomeDirectorOverride?.staticFrame
      || welcomeDirectorOverride?.reducedMotion,
    );
    const safeElapsed = !reducedMotion && Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
    let posX = shot.position.x;
    let posY = shot.position.y;
    let posZ = shot.position.z;
    let targetX = shot.target.x;
    let targetY = shot.target.y;
    let targetZ = shot.target.z;
    if (safeElapsed > 0) {
      // 60s ultra-slow cinematic aerial glide across Xiangjiang, Du Fu Pavilion, and the skyline.
      const phase = (safeElapsed / 60) * Math.PI * 2;
      const dx = shot.target.x - shot.position.x;
      const dz = shot.target.z - shot.position.z;
      const distXZ = Math.hypot(dx, dz) || 1;
      const forwardX = dx / distXZ;
      const forwardZ = dz / distXZ;
      const rightX = -forwardZ;
      const rightZ = forwardX;
      const lateral = Math.sin(phase) * 18;
      const dolly = (1 - Math.cos(phase)) * 3;
      const lift = Math.sin(phase * 0.5) * 1.8;
      const targetLateral = Math.sin(phase) * 4.5;
      const targetLift = Math.sin(phase * 0.5) * 0.6;
      posX += rightX * lateral + forwardX * dolly;
      posY += lift;
      posZ += rightZ * lateral + forwardZ * dolly;
      targetX += rightX * targetLateral;
      targetY += targetLift;
      targetZ += rightZ * targetLateral;
    }
    camera.position.set(posX - renderOriginX, posY, posZ - renderOriginZ);
    camera.lookAt(targetX - renderOriginX, targetY, targetZ - renderOriginZ);
    camera.updateMatrixWorld();
    bike.root.visible = false;
    scooter.root.visible = false;
    handlebars.visible = false;
    return true;
  }

  function syncWelcomeDirectorState(active, options) {
    if (disposed) return;
    if (active) {
      welcomeDirectorElapsedSec = 0;
      if (options && typeof options === 'object') {
        welcomeDirectorOverride = options.shot ?? null;
      }
      if (!welcomeSavedState) {
        welcomeSavedState = {
          position: camera.position.clone(),
          quaternion: camera.quaternion.clone(),
          fov: camera.fov,
          near: camera.near,
          far: camera.far,
          cameraFeetY,
          orbitDistance,
          cruiseYaw,
          clock: getClockState({ roaming: true }),
          weather,
          facade: [facadeGlowCurrent, facadeGlowFrom, facadeGlowTarget, facadeGlowElapsed, facadeGlowDuration],
        };
      }
      const targetWeather = options?.weather ?? WELCOME_DIRECTOR_CONFIG.weather;
      const targetHour = Number.isFinite(options?.hour) ? options.hour : WELCOME_DIRECTOR_CONFIG.hour;
      if (isWeatherMode(targetWeather) && weather !== targetWeather) setWeather(targetWeather);
      setClockHour(targetHour, { playing: false, immediate: true });
      if (canUseWelcomeDirector()) {
        requestNeighborhood();
      }
      updateCamera(0, true);
      shadowDirty = true;
      return;
    }
    welcomeDirectorOverride = null;
    if (welcomeSavedState) {
      const saved = welcomeSavedState;
      welcomeSavedState = null;
      restoreClock({ ...saved.clock, weather: saved.weather }, { notify: false, facade: saved.facade });
      if (saved.clock?.kind === 'realtime') syncRealtimeClock(undefined, false);
      cameraFeetY = saved.cameraFeetY;
      orbitDistance = saved.orbitDistance;
      cruiseYaw = saved.cruiseYaw;
      camera.fov = saved.fov;
      camera.near = saved.near;
      camera.far = saved.far;
      camera.position.copy(saved.position);
      camera.quaternion.copy(saved.quaternion);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      updateCamera(0, true);
      shadowDirty = true;
      if (!options?.deferNeighborhoodReload) requestNeighborhood();
      else evictChunks();
      notifyState(true);
    } else if (!options?.deferNeighborhoodReload) {
      requestNeighborhood();
    } else {
      evictChunks();
    }
  }

  let playerIdleSec=0;
  function isPlayerNearWaterfront() {
    if(streetKind(streetSpot)==='river-bench'||fishingCast)return true;
    for(const entry of entries.values()){
      if(!entry.water?.length)continue;
      for(const wb of entry.water){
        const pts=wb?.polygon;
        if(!Array.isArray(pts)||!pts.length)continue;
        let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
        for(const pt of pts){
          const px=Array.isArray(pt)?pt[0]:pt.x;
          const pz=Array.isArray(pt)?pt[1]:pt.z;
          if(px<minX)minX=px; if(px>maxX)maxX=px;
          if(pz<minZ)minZ=pz; if(pz>maxZ)maxZ=pz;
        }
        const dx=player.x<minX?minX-player.x:player.x>maxX?player.x-maxX:0;
        const dz=player.z<minZ?minZ-player.z:player.z>maxZ?player.z-maxZ:0;
        if(dx*dx+dz*dz<=120*120)return true;
      }
    }
    return false;
  }

  function resolveCameraLivingFeel(dt=0) {
    const isRiding=riding();
    const speedMps=isRiding
      ?Math.abs(Number(mobility.speed)||0)
      :Math.hypot(moveVelocity.x,moveVelocity.z);
    if(dt>0){
      playerIdleSec=(!isRiding&&speedMps<0.15)?Math.min(60,playerIdleSec+dt):0;
    }
    let mode='walk';
    if(isRiding){
      const spec=universalVehicle?vehicleSpec(mobility.vehicleKind):null;
      if(spec?.chassis==='urban-four-wheel')mode='car';
      else if(mobility.vehicleKind==='bike'||mobility.vehicleKind==='folding-bike')mode='bike';
      else mode='ebike';
    }else if(speedMps>MOVE_SPEED*1.15){
      mode='run';
    }
    const reducedMotion=Boolean(visualDetails.reducedMotion||motionPreference?.matches);
    const nearWaterfront=isPlayerNearWaterfront();
    const params={
      speedMps,
      mode,
      idleSec:playerIdleSec,
      timeSec:stepClock,
      nearWaterfront,
      reducedMotion,
    };
    return {
      params,
      feel:evaluateCameraLivingFeel(params),
    };
  }

  function isCameraPassage(support) {
    return support && (support.id==='wuyi-court-lower'||support.id==='wuyi-court-gallery'||
      support.id==='south-grand-stair'||support.id==='north-commercial-stair'||
      support.kind==='stairs'||support.acoustics?.enclosure==='interior'||
      support.spaceId==='wuyi-station-ne'||support.spaceId==='wuyi-portal-6C'||support.spaceId==='wuyi-portal-6D');
  }

  function updateCamera(dt=0,forceShelter=true) {
    if (welcomePreview && typeof applyWelcomeDirectorCamera === 'function') {
      if (!welcomeCoverRevealed) {
        welcomeDirectorElapsedSec = 0;
      } else if (Number.isFinite(dt) && dt > 0) {
        welcomeDirectorElapsedSec += dt;
      }
      if (applyWelcomeDirectorCamera(welcomeDirectorElapsedSec)) {
        syncPlayerVisibility(photoMode?(photoOptions.view||'first'):cameraMode,null);
        syncWeatherShelter(forceShelter);
        syncChunkVisibility();
        return;
      }
    }
    const anchorMetrics=playerMade.getBodyAnchors?.()??CHARACTER_BODY;
    cameraFeetY=dt>0&&Number.isFinite(cameraFeetY)?cameraFeetY+(player.y-cameraFeetY)*(1-Math.exp(-18*dt)):player.y;
    const bench=streetKind(streetSpot)==='river-bench'?riverPlay.getState().bench:null;
    if(bench){
      benchCamera={yaw:Math.atan2(bench.camera.facing.x,-bench.camera.facing.z)+bench.camera.yawOffset,
        pitch:bench.camera.pitchOffset,x:streetSpot.x,z:streetSpot.z,ease:bench.camera.easeSeconds};
    }
    if(benchCamera&&dt>0)benchBlend+=((bench?1:0)-benchBlend)*(1-Math.exp(-dt*3/benchCamera.ease));
    if(photoMode)benchBlend=0;
    const delta=benchCamera?benchCamera.yaw-player.yaw:0;
    const aim=photoMode?photoAim:benchBlend>.001?{
      yaw:player.yaw+Math.atan2(Math.sin(delta),Math.cos(delta))*benchBlend,
      pitch:THREE.MathUtils.lerp(player.pitch,benchCamera.pitch,benchBlend),
    }:player;
    const mode=photoMode?(photoOptions.view||'first'):cameraMode;
    const cameraLiving=!welcomePreview&&!photoMode&&typeof resolveCameraLivingFeel==='function'?resolveCameraLivingFeel(dt):null;
    const vehicle=riding()?vehicleSpec(mobility.vehicleKind):null;
    const cruise=!photoMode&&mode==='third'&&vehicle?.chassis==='urban-four-wheel';
    if(!cruise)cruiseYaw=null;
    const seatOffset=streetSeat?.40:benchBlend*.62;
    const focusX=benchBlend?THREE.MathUtils.lerp(player.x,benchCamera.x,benchBlend):player.x;
    const focusZ=benchBlend?THREE.MathUtils.lerp(player.z,benchCamera.z,benchBlend):player.z;
    syncStreetEffects(mode==='first'&&!photoMode,dt);
    const fx=Math.sin(aim.yaw),fz=-Math.cos(aim.yaw);
    const support=inWuyi(player.x,player.z)?authoredSurface(player.x,player.z,player.groundY):null;
    const passage=support && (support.id==='wuyi-court-lower'||support.id==='wuyi-court-gallery'||
      support.id==='south-grand-stair'||support.id==='north-commercial-stair'||
      support.kind==='stairs'||support.acoustics?.enclosure==='interior'||
      support.spaceId==='wuyi-station-ne'||support.spaceId==='wuyi-portal-6C'||support.spaceId==='wuyi-portal-6D');
    const blend=dt>0?1-Math.exp(-dt/.25):1;
    if(dt>0&&!photoMode)orbitDistance+=(orbitTarget-orbitDistance)*(1-Math.exp(-12*dt));
    bikeView+=((riding()?1:0)-bikeView)*blend;
    if(!photoMode&&(mode==='first'||!cameraLiving)){
      const sprint=universalVehicle?vehicleSpec(mobility.vehicleKind).dynamics.boostSpeed:vehicleProfile(mobility.vehicleKind).speed.sprint;
      const speedFov=cruise?1.5:5;
      bikeFov+=((riding()?speedFov*Math.abs(mobility.speed)/sprint:0)-bikeFov)*blend;
      const fov=Math.min(85,baseFov+bikeFov);
      if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix();}
    }
    bike.root.visible=scooter.root.visible=false;
    activeVehicle().root.visible=riding()&&!photoMode&&mode!=='first';
    const riderEyeOffset=riding()
      ?playerEyes[0].getWorldPosition(riderEye).lerp(playerEyes[1].getWorldPosition(otherEye),.5).y-player.y
      :anchorMetrics.eyeY;
    handlebars.visible=riding()&&!universalVehicle&&!photoMode&&mode==='first';
    if(handlebars.visible){
      const scooterView=mobility.vehicleKind==='scooter';
      handlebars.position.z=scooterView?-.74:-.82;
      const frameHeight=-handlebars.position.z*Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
      handlebars.position.y=-.57*frameHeight;
      handlebars.scale.setScalar(Math.min(1,frameHeight/.50,frameHeight*camera.aspect/.40));
      handlebars.rotation.set(mobility.pitch,mobility.steer,mobility.lean);
      const paint=scooterView?scooterLoadout.paint:null;
      const barPaint=!scooterView?0x1eaaa2:paint===SCOOTER_PART_IDS.blue?0x2383af:
        paint===SCOOTER_PART_IDS.red?0xc73632:0xded1a8;
      if(handlebars.userData.paint!==barPaint){
        handlebars.setColorAt(4,barColor.setHex(barPaint));
        handlebars.setColorAt(5,barColor);
        handlebars.userData.paint=barPaint;
        handlebars.instanceColor.needsUpdate=true;
      }
    }
    if(mode==='first') {
      cameraRig.reset();
      const bob=stride.offset(!photoMode&&!riding()&&!visualDetails.reducedMotion&&!motionPreference?.matches);
      const eyeDepth=anchorMetrics.eyeDepth??.092;
      camera.position.set(focusX-renderOriginX+fx*eyeDepth+Math.cos(aim.yaw)*bob.lateral,
        cameraFeetY+anchorMetrics.eyeY+bob.vertical-seatOffset,
        focusZ-renderOriginZ+fz*eyeDepth+Math.sin(aim.yaw)*bob.lateral);
      if(riding())camera.position.copy(riderEye);
      const occluders=passage?cameraOccludersAt({x:player.x,y:support.y+anchorMetrics.eyeY,z:player.z},4):null;
      if(occluders)camera.position.y=passageCamera.eyeY({x:camera.position.x,z:camera.position.z,
        supportY:support.y,feetY:riding()?player.y:cameraFeetY,
        eyeOffset:riderEyeOffset-WALKING_EYE_HEIGHT+bob.vertical-seatOffset,occluders});
      passageCamera.setNear(dt,occluders?{yaw:aim.yaw,pitch:aim.pitch,occluders}:undefined);
      camera.lookAt(camera.position.x+fx*Math.cos(aim.pitch),camera.position.y+Math.sin(aim.pitch),camera.position.z+fz*Math.cos(aim.pitch));
      syncPlayerVisibility(mode,null);
    } else {
      const companion=photoMode&&mode==='selfie'?npcs.find(n=>npcId(n)===photoOptions.companionId):null;
      const anchor=companion?{x:(player.x+companion.root.position.x)/2,y:(cameraFeetY+companion.root.position.y)/2,z:(player.z+companion.root.position.z)/2}:{x:focusX,y:cameraFeetY-seatOffset,z:focusZ};
      const portrait=photoMode&&mode==='selfie'?photoAim.framing:null;
      const roof=cruise?vehicle.dimensions.height:0;
      const anchorHeight=cruise?roof+.45:riderEyeOffset;
      const orbitMeters=cruise?orbitDistance+1.4+vehicle.dimensions.length*.20:orbitDistance+.7*bikeView;
      const pitch=cruise?clamp(-.07+(aim.pitch+.12)*.33,-.29,.035):clampCameraPitch(aim.pitch-.10*bikeView);
      let yaw=aim.yaw-.43*bikeView;
      if(cruise){
        if(cruiseYaw===null||dt<=0)cruiseYaw=aim.yaw;
        else{
          const turn=aim.yaw-cruiseYaw;
          cruiseYaw+=Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-dt/.12));
        }
        yaw=cruiseYaw;
      }
      const radius=photoMode?Math.max(15,(portrait?.orbitMeters??PHOTO_ORBIT_METRES)+4):orbitMeters+4;
      const occluders=cameraOccludersAt({...anchor,y:anchor.y+anchorHeight},radius);
      const x=anchor.x-renderOriginX,z=anchor.z-renderOriginZ;
      const passageEyeY=passage?passageCamera.eyeY({x,z,supportY:support.y,feetY:anchor.y,
        eyeOffset:anchorHeight-WALKING_EYE_HEIGHT,occluders}):null;
      passageCamera.setNear(dt,passage?{thirdPerson:true,occluders}:undefined);
      const zoneKey=venues.instance
        ?`venue:${venues.instance.venueId}`
        :support?.spaceId
          ?`space:${support.spaceId}`
          :support?.id
            ?`surface:${support.id}`
            :`chunk:${keyAt(player.x,player.z)}`;
      const portalTransition=pendingCameraPortalTransition;
      pendingCameraPortalTransition=false;
      const rigState=cameraRig.update({x,y:anchor.y,z,yaw,
        pitch,photo:photoMode,dt,occluders,passageEyeY,portraitAdaptive:!photoMode&&!passage,
        cinematicShoulder:(!photoMode&&!passage&&!cruise&&!riding()&&!(camera.aspect>0&&camera.aspect<0.75))?0.26:0,
        zoneKey,portalTransition,
        ...(cameraLiving?{livingFeel:cameraLiving.params,baseFov}:{}),
        groundAt:(cameraX,cameraZ)=>sampleAt(cameraX+renderOriginX,cameraZ+renderOriginZ),
        ...(!photoMode?{orbitMeters,anchorHeight,eyeHeight:cruise?roof+.65:riderEyeOffset+.18*bikeView,
          targetHeight:cruise?roof+.12:THREE.MathUtils.lerp(anchorMetrics.shoulderY,riderEyeOffset-.20,bikeView),
          ...(cruise?{lookAhead:vehicle.dimensions.length/2+5}:{})}:{}),...portrait});
      if(!passage&&(rigState.blocked||rigState.nearClipProtected||rigState.underOverhead)){
        passageCamera.setNear(dt,{yaw,pitch,thirdPerson:true,occluders});
      }
      // 6C/6D & underground passage anti-occlusion: sweep shoulder-to-camera on the
      // current floor, pull in immediately on obstruction, smooth-recover when clear,
      // preserve exit heading and keep the avatar visible in third-person.
      if(passage){
        thirdPersonCameraEvidence=null;
        const isPortal6CD=support?.spaceId==='wuyi-portal-6C'||support?.spaceId==='wuyi-portal-6D'||support?.spaceId==='wuyi-station-ne';
        if(passageExitYaw===null)passageExitYaw=aim.yaw;
        const shoulderY=anchor.y+(anchorMetrics.shoulderY??1.42);
        const shoulderVec=taxiTmpVecA.set(x,shoulderY,z);
        const camDir=taxiTmpVecB.subVectors(camera.position,shoulderVec);
        const desiredArm=camDir.length();
        const floorMinY=anchor.y-0.5,floorMaxY=anchor.y+3.2;
        const floorOccluders=occluders.filter(m=>{
          const box=m?.geometry?.boundingBox;
          if(!box)return true;
          taxiTmpBox.copy(box).applyMatrix4(m.matrixWorld);
          return taxiTmpBox.max.y>=floorMinY&&taxiTmpBox.min.y<=floorMaxY;
        });
        let hitDist=Infinity;
        if(desiredArm>0.25&&floorOccluders.length){
          camDir.divideScalar(desiredArm);
          taxiRaycaster.set(shoulderVec,camDir);
          taxiRaycaster.near=0.12;taxiRaycaster.far=desiredArm+0.15;
          const hit=findFirstOpaqueHit(taxiRaycaster,floorOccluders,{doubleSided:true});
          if(hit)hitDist=Math.max(0.85,hit.distance-0.25);
        }
        const targetArm=Math.min(desiredArm,hitDist);
        if(passageArmDist===null||targetArm<passageArmDist){
          passageArmDist=targetArm;
        }else if(dt>0){
          passageArmDist+=(targetArm-passageArmDist)*(1-Math.exp(-dt*5.5));
        }else{
          passageArmDist=targetArm;
        }
        const appliedArm=Math.min(desiredArm,Math.max(0.85,passageArmDist));
        if(desiredArm>0.25&&Math.abs(appliedArm-desiredArm)>1e-3){
          camera.position.copy(shoulderVec).addScaledVector(camDir,appliedArm);
          camera.updateMatrixWorld();
        }
        if(isPortal6CD&&rigState.hideAvatar&&appliedArm>=0.85){
          rigState.hideAvatar=false;
        }
        passageCameraEvidence={
          spaceId:support?.spaceId??support?.id??null,
          floorY:Number(anchor.y.toFixed(3)),
          desiredArm:Number(desiredArm.toFixed(3)),
          appliedArm:Number(appliedArm.toFixed(3)),
          obstructed:Number.isFinite(hitDist)&&hitDist<desiredArm,
          exitYaw:Number(passageExitYaw.toFixed(4)),
          avatarVisible:!rigState.hideAvatar,
        };
      }else{
        passageArmDist=null;
        passageExitYaw=null;
        passageCameraEvidence=null;
        if(!photoMode&&mode==='third'&&!rigState.nearClipProtected){
          const shoulderY=anchor.y+(anchorMetrics.shoulderY??1.42);
          const shoulderVec=taxiTmpVecA.set(x,shoulderY,z);
          const camDir=taxiTmpVecB.subVectors(camera.position,shoulderVec);
          const currentArm=camDir.length();
          const staticOccluders=[];
          const vehicleOccluders=[];
          for(const m of occluders){
            if(m?.userData?.isVehicleOccluder)vehicleOccluders.push(m);
            else staticOccluders.push(m);
          }
          let staticHitDist=Infinity,vehicleHitDist=Infinity;
          if(currentArm>0.25){
            camDir.divideScalar(currentArm);
            taxiRaycaster.set(shoulderVec,camDir);
            taxiRaycaster.near=0.10;taxiRaycaster.far=Math.max(orbitMeters,currentArm)+0.25;
            if(staticOccluders.length){
              const sHit=findFirstOpaqueHit(taxiRaycaster,staticOccluders,{doubleSided:true});
              if(sHit)staticHitDist=sHit.distance;
            }
            if(vehicleOccluders.length){
              const vHit=findFirstOpaqueHit(taxiRaycaster,vehicleOccluders,{doubleSided:true});
              if(vHit)vehicleHitDist=vHit.distance;
            }
          }
          const avoid=resolveThirdPersonCameraAvoidance({
            anchorX:x,anchorY:anchor.y,anchorZ:z,
            shoulderY,
            camX:camera.position.x,camY:camera.position.y,camZ:camera.position.z,
            desiredArm:orbitMeters,
            minSafeArm:1.65,
            staticHitDist,
            vehicleHitDist,
            prevState:portalTransition?null:thirdPersonCameraState,
            dt,
            probeCandidate:(cx,cy,cz)=>{
              const pDir=taxiTmpVecB.set(cx-x,cy-shoulderY,cz-z);
              const pLen=pDir.length();
              if(!(pLen>0.2))return {distance:0};
              pDir.divideScalar(pLen);
              taxiRaycaster.set(shoulderVec,pDir);
              taxiRaycaster.near=0.10;taxiRaycaster.far=pLen+0.15;
              return findFirstOpaqueHit(taxiRaycaster,occluders,{doubleSided:true});
            },
          });
          thirdPersonCameraState=avoid.state;
          if(avoid.strategy!=='clear'||Math.hypot(avoid.x-camera.position.x,avoid.y-camera.position.y,avoid.z-camera.position.z)>1e-3){
            camera.position.set(avoid.x,avoid.y,avoid.z);
            camera.lookAt(x,anchor.y+(anchorMetrics.shoulderY??1.42)*0.85,z);
            camera.updateMatrixWorld();
          }
          if(rigState.hideAvatar&&avoid.appliedArm>=1.2){
            rigState.hideAvatar=false;
          }
          thirdPersonCameraEvidence={
            strategy:avoid.strategy,
            vehicleOccluded:avoid.vehicleOccluded,
            staticOccluded:avoid.staticOccluded,
            appliedArm:Number(avoid.appliedArm.toFixed(3)),
            headAndFeetVisible:avoid.headAndFeetVisible,
          };
        }else{
          thirdPersonCameraState=null;
          thirdPersonCameraEvidence=null;
        }
      }
      syncPlayerVisibility(mode,rigState);
      if(photoMode&&mode==='selfie') {
        playerMade.root.rotation.y=bodyHeading(camera.position.x+renderOriginX-player.x,camera.position.z+renderOriginZ-player.z);
        if(companion)companion.root.rotation.y=bodyHeading(camera.position.x+renderOriginX-companion.root.position.x,camera.position.z+renderOriginZ-companion.root.position.z);
      }
    }
    syncWeatherShelter(forceShelter);
    syncChunkVisibility();
  }

  function syncPlayerVisibility(mode,rigState) {
    const inCabin=universalVehicle&&vehicleSpec(mobility.vehicleKind).chassis==='urban-four-wheel';
    const visible=!inCabin && !welcomePreview && !passengerView && mode!=='first' && rigState && !rigState.hideAvatar;
    if(playerMade.root.visible!==Boolean(visible)){
      playerMade.root.visible=Boolean(visible);
      shadowDirty=true;
    }
  }

  let spawnCameraWarmupHandle = null;
  let spawnCameraWarmupKind = null;
  let spawnCameraWarmupVersion = -1;
  let spawnCameraWarmupKey = null;
  let spawnCameraWarmupGeneration = 0;

  function cancelSpawnCameraWarmup() {
    spawnCameraWarmupGeneration++;
    if (spawnCameraWarmupHandle != null) {
      if (spawnCameraWarmupKind === 'idle' && typeof globalThis.cancelIdleCallback === 'function') {
        globalThis.cancelIdleCallback(spawnCameraWarmupHandle);
      } else {
        globalThis.clearTimeout(spawnCameraWarmupHandle);
      }
    }
    spawnCameraWarmupHandle = null;
    spawnCameraWarmupKind = null;
    spawnCameraWarmupVersion = -1;
    spawnCameraWarmupKey = null;
  }

  function scheduleSpawnCameraWarmup() {
    if (disposed || venues.instance) return false;
    const key = keyAt(player.x, player.z);
    if (spawnCameraWarmupHandle != null && spawnCameraWarmupVersion === travelVersion && spawnCameraWarmupKey === key) {
      return true;
    }
    cancelSpawnCameraWarmup();
    const entry = entries.get(key);
    if (!entry) return false;
    const seen = new Set();
    const queue = [];
    const occluders = Array.isArray(entry.cameraOccluders) ? entry.cameraOccluders : [];
    for (const record of occluders) {
      const obj = record?.mesh;
      if (!obj || !canUseFastIndex(obj) || !hasOpaqueMaterial(obj)) continue;
      const geometry = obj.geometry;
      if (!geometry || seen.has(geometry)) continue;
      seen.add(geometry);
      queue.push({ geometry, isArrayMat: Array.isArray(obj.material) });
    }
    if (!queue.length) return false;
    const scheduledVersion = travelVersion;
    const scheduledEntry = entry;
    const scheduledGeneration = spawnCameraWarmupGeneration;
    spawnCameraWarmupVersion = scheduledVersion;
    spawnCameraWarmupKey = key;

    const scheduleNext = (fn) => {
      if (typeof globalThis.requestIdleCallback === 'function') {
        spawnCameraWarmupKind = 'idle';
        spawnCameraWarmupHandle = globalThis.requestIdleCallback(fn, { timeout: 200 });
      } else {
        spawnCameraWarmupKind = 'timeout';
        spawnCameraWarmupHandle = globalThis.setTimeout(() => fn({ timeRemaining: () => 4 }), 16);
      }
    };

    const runSlice = (deadline) => {
      spawnCameraWarmupHandle = null;
      spawnCameraWarmupKind = null;
      if (
        disposed ||
        spawnCameraWarmupGeneration !== scheduledGeneration ||
        travelVersion !== scheduledVersion ||
        entries.get(key) !== scheduledEntry ||
        venues.instance
      ) {
        cancelSpawnCameraWarmup();
        return;
      }
      let steps = 0;
      while (queue.length && steps < 4) {
        if (deadline && typeof deadline.timeRemaining === 'function' && deadline.timeRemaining() <= 1 && steps > 0) {
          break;
        }
        const item = queue[0];
        const state = getOrBuildMeshBvh(item.geometry, 32768, item.isArrayMat, 2.0);
        if (state.ready) queue.shift();
        steps++;
      }
      if (queue.length) {
        scheduleNext(runSlice);
      } else {
        spawnCameraWarmupVersion = -1;
        spawnCameraWarmupKey = null;
      }
    };

    scheduleNext(runSlice);
    return true;
  }

  function prefetchChunk(key, { priority = 'prefetch' } = {}) {
    if (disposed || typeof key !== 'string' || !chunkSources[key]) return Promise.resolve(null);
    if (entries.has(key)) return Promise.resolve(entries.get(key));
    return loadChunkKey(key, priority === 'underfoot' || priority === 'explicit');
  }
  function requestWuyiInteriorHydrate(reason = 'manual') {
    if (disposed) return Promise.resolve(null);
    const result = wuyiKit.requestInteriorHydrate?.(reason) ?? wuyiKit.hydrateInterior?.(reason) ?? null;
    return Promise.resolve(result);
  }
  let lastIndoorResidencyCheckMs = -Infinity;
  function updateIndoorResidencyThrottled(nowMs = performance.now()) {
    if (typeof wuyiKit.updateIndoorResidency !== 'function') return;
    if ((moveVelocity.x * moveVelocity.x + moveVelocity.z * moveVelocity.z) >= 0.04) return;
    if (nowMs - lastIndoorResidencyCheckMs < 250) return;
    lastIndoorResidencyCheckMs = nowMs;
    wuyiKit.updateIndoorResidency({ x: player.x, y: player.y, z: player.z }, nowMs);
  }
  let spawnChunkHydrated = true;
  let spawnChunkHydratePromise = null;
  let spawnChunkHydrateMeta = null;
  function clearSpawnHydrateCache() {
    spawnChunkHydratePromise = null;
    spawnChunkHydrateMeta = null;
  }
  function isSpawnChunkReady() {
    if (disposed || welcomePreview || !spawnChunkHydrated) return false;
    const key = keyAt(player.x, player.z);
    const entry = entries.get(key);
    return Boolean(
      entry
      && !entry.welcomeLite
      && !isStaleScenicChunk(entry)
      && entries.get(key) === entry
      && entry.group?.parent === worldRoot
      && sampleTerrain(entry, player.x, player.z) != null
    );
  }
  function hydrateSpawnChunk() {
    if (disposed) return Promise.resolve(true);
    if (spawnChunkHydrated && isSpawnChunkReady()) return Promise.resolve(true);
    const currentKey = keyAt(player.x, player.z);
    if (
      spawnChunkHydratePromise &&
      spawnChunkHydrateMeta?.version === travelVersion &&
      spawnChunkHydrateMeta?.key === currentKey
    ) {
      return spawnChunkHydratePromise;
    }
    const hydrateVersion = travelVersion;
    const hydrateInWelcome = welcomePreview;
    const key = currentKey;
    const hydrateStartedAt = performance.now();
    let chunkLoadMs = 0;
    let gameplayModulesMs = 0;
    const needsFullRetry = (entry) => Boolean(
      !disposed &&
      !welcomePreview &&
      !(spawnChunkHydrated && isSpawnChunkReady()) &&
      travelVersion === hydrateVersion &&
      keyAt(player.x, player.z) === key &&
      !failed.has(key) &&
      (!entry || entry.welcomeLite || isStaleScenicChunk(entry) || entries.get(key) !== entry || entry.group?.parent !== worldRoot)
    );
    const loadSpawnEntry = async () => {
      const t0 = performance.now();
      let entry = await loadChunkKey(key, true);
      if (needsFullRetry(entry)) {
        entry = await loadChunkKey(key, true);
      }
      chunkLoadMs = performance.now() - t0;
      return entry;
    };
    const loadGameplay = () => {
      const t0 = performance.now();
      return hydrateWorldGameplayModules()
        .catch(() => null)
        .finally(() => { gameplayModulesMs = performance.now() - t0; });
    };
    const selfPromise = (async () => {
      try {
        let [entry] = await Promise.all([loadSpawnEntry(), loadGameplay()]);
        if (needsFullRetry(entry)) {
          const tRetry = performance.now();
          entry = await loadChunkKey(key, true);
          chunkLoadMs += performance.now() - tRetry;
        }
        if (disposed || travelVersion !== hydrateVersion || keyAt(player.x, player.z) !== key) {
          if (spawnChunkHydratePromise === selfPromise) clearSpawnHydrateCache();
          spawnTimingDiagnostics.lastHydrate = {
            key, version: hydrateVersion, welcomePreview: hydrateInWelcome,
            chunkLoadMs, gameplayModulesMs, totalMs: performance.now() - hydrateStartedAt, ok: false, reason: 'stale',
          };
          return false;
        }
        if (spawnChunkHydrated && isSpawnChunkReady()) {
          if (spawnChunkHydratePromise === selfPromise) clearSpawnHydrateCache();
          spawnTimingDiagnostics.lastHydrate = {
            key, version: hydrateVersion, welcomePreview: hydrateInWelcome,
            chunkLoadMs, gameplayModulesMs, totalMs: performance.now() - hydrateStartedAt, ok: true, reason: null,
          };
          return true;
        }
        const groundY = sampleTerrain(entry, player.x, player.z);
        const isReadySpawnEntry = Boolean(
          entry
          && (!entry.welcomeLite || welcomePreview)
          && !isStaleScenicChunk(entry)
          && entries.get(key) === entry
          && entry.group?.parent === worldRoot
        );
        if (groundY == null || !isReadySpawnEntry) {
          if (groundY == null) {
            blocked = {
              code: chunkSources[key] ? 'start-chunk-invalid' : 'start-chunk-missing',
              key,
              message: chunkSources[key] ? '起点地形未能加载，无法安全移动。' : `起点分块 ${key} 不在 manifest 中，无法安全移动。`,
            };
            emitNotice(blocked.message, blocked);
          }
          if (spawnChunkHydratePromise === selfPromise) clearSpawnHydrateCache();
          spawnTimingDiagnostics.lastHydrate = {
            key, version: hydrateVersion, welcomePreview: hydrateInWelcome,
            chunkLoadMs, gameplayModulesMs, totalMs: performance.now() - hydrateStartedAt, ok: false, reason: groundY == null ? 'no-ground' : 'not-ready',
          };
          return false;
        }
        if (!welcomePreview) {
          spawnChunkHydrated = true;
        }
        if (spawnChunkHydratePromise === selfPromise) clearSpawnHydrateCache();
        blocked = null;
        player.y = groundY;
        player.groundY = groundY;
        player.groundSampledHit = true;
        player.safe = { x: player.x, y: groundY, z: player.z };
        if (inWuyi(player.x, player.z) && !manualPitchTouched) {
          const wuyiOrientation = resolveSpawnOrientation('wuyi', { yaw: wuyiStart.yaw, pitch: player.pitch });
          const baseYaw = wuyiOrientation?.adjusted ? wuyiOrientation.yaw : wuyiStart.yaw;
          const clearance = selectClearSpawnYaw(baseYaw, yaw => measureSpawnClearance({ x: player.x, y: groundY, z: player.z }, yaw, 5.0), { minClearanceMeters: 5.0 });
          player.yaw = clearance.yaw;
          spawnClearanceEvidence = clearance;
        }
        playerMade.root.position.set(player.x, player.y, player.z);
        playerMade.root.rotation.y = -player.yaw;
        spawnNpcs(entry);
        requestNeighborhood();
        streetToyContext();
        updateCamera(0, true);
        scheduleSpawnCameraWarmup();
        notifyState(true);
        spawnTimingDiagnostics.lastHydrate = {
          key, version: hydrateVersion, welcomePreview: hydrateInWelcome,
          chunkLoadMs, gameplayModulesMs, totalMs: performance.now() - hydrateStartedAt, ok: true, reason: null,
        };
        return true;
      } catch (error) {
        if (spawnChunkHydratePromise === selfPromise) clearSpawnHydrateCache();
        spawnTimingDiagnostics.lastHydrate = {
          key, version: hydrateVersion, welcomePreview: hydrateInWelcome,
          chunkLoadMs, gameplayModulesMs, totalMs: performance.now() - hydrateStartedAt, ok: false, reason: error?.message ?? 'error',
        };
        throw error;
      }
    })();
    spawnChunkHydratePromise = selfPromise;
    spawnChunkHydrateMeta = { version: hydrateVersion, key, welcomePreview: hydrateInWelcome };
    return selfPromise;
  }

  function setWelcomePreview(active, options = undefined) {
    const next=Boolean(active);
    const changed=next!==welcomePreview;
    if (!changed && !options?.retryScenicCompounds && !(next && (!welcomeSavedState || options))) {
      return;
    }
    welcomePreview=next;
    setScenicCompoundsDeferred(next);
    welcomeDirector.setMode(next ? 'welcome' : 'playing');
    if (changed) {
      resetMobileWelcomeSkylineState({ resetAttempts: true });
    }
    if((changed || (next && (!welcomeSavedState || options))) && typeof syncWelcomeDirectorState==='function'){
      syncWelcomeDirectorState(next, options);
    }
    if (next && !disposed && !mobile && canUseWelcomeDirector()) {
      const plan = getWelcomeChunkPlan();
      for (const key of plan.keepKeys) {
        if (chunkSources[key]) {
          void loadChunkKey(key, false);
        }
      }
    }
    if (next && !disposed && mobile && canUseWelcomeDirector()) {
      maybeLoadMobileWelcomeSkyline();
    }
    if (!next && changed && !disposed) {
      inflight.cancelWelcomeLite?.();
      inflight.cancelStale({ ignoreLookahead: true });
      if (!isSpawnChunkReady()) {
        spawnChunkHydrated = false;
        const playerKey = keyAt(player.x, player.z);
        if (
          spawnChunkHydrateMeta?.version !== travelVersion ||
          spawnChunkHydrateMeta?.key !== playerKey
        ) {
          clearSpawnHydrateCache();
        }
      }
    }
    if (!next && !disposed) {
      syncG4ProfileAndQuality();
      void ensureChangshaBuildingInteriors().catch(()=>{});
      const skipSpawnHydrate = Boolean(options?.skipSpawnHydrate);
      const deferNeighborhood = Boolean(options?.deferNeighborhoodReload);
      const playerKey = keyAt(player.x, player.z);
      const reloadKeys = [];
      for (const entry of [...entries.values()]) {
        if (entry.welcomeLite) {
          const key = entry.key;
          releaseChunk(entry);
          if (!deferNeighborhood && chunkSources[key] && (neighborhood.has(key) || key === playerKey)) {
            reloadKeys.push(key);
          }
        }
      }
      for (const key of reloadKeys) {
        void loadChunkKey(key, true);
      }
      if ((!spawnChunkHydrated || !isSpawnChunkReady()) && !skipSpawnHydrate) {
        void hydrateSpawnChunk().catch(()=>{});
      }
      const reloadMissingScenicChunks = () => {
        if (disposed || welcomePreview) return;
        const playerKey = keyAt(player.x, player.z);
        for (const key of new Set([...neighborhood, playerKey])) {
          if (!entries.has(key) && !inflight.has(key) && chunkSources[key]) {
            void loadChunkKey(key, false);
          }
        }
      };
      const reloadStaleScenicChunks = () => {
        if (disposed || welcomePreview) return;
        const playerKey = keyAt(player.x, player.z);
        for (const entry of [...entries.values()]) {
          if (isStaleScenicChunk(entry)) {
            const key = entry.key;
            if (chunkSources[key] && (neighborhood.has(key) || key === playerKey)) {
              void loadChunkKey(key, true);
            }
          }
        }
        reloadMissingScenicChunks();
      };
      if (isScenicCompoundsLoaded()) {
        scenicCompoundsLoadFailed = false;
        if (!deferNeighborhood || options?.retryScenicCompounds) reloadStaleScenicChunks();
      } else if (scenicCompoundsInflight || !scenicCompoundsLoadFailed || options?.retryScenicCompounds) {
        void ensureWorldScenicCompounds({ retry: Boolean(options?.retryScenicCompounds) }).then(loaded => {
          if (disposed || welcomePreview) return;
          if (deferNeighborhood && !options?.retryScenicCompounds) return;
          if (loaded) reloadStaleScenicChunks();
          else reloadMissingScenicChunks();
        });
      } else if (!deferNeighborhood) {
        reloadMissingScenicChunks();
      }
      void ensureExpansionBridgesLoaded().catch(()=>{});
      void hydrateWorldGameplayModules().catch(()=>{});
    }
    syncPlayerVisibility(photoMode?(photoOptions.view||'first'):cameraMode,cameraRig.getEvidence());
    playerMade.setNightWeight?.(lighting.facadeSkyUniforms.uCityNight.value);
  }

  function nearestPoi() {
    let chosen = null, dmin = Infinity;
    for (const poi of pois) if (poi?.world && finite(poi.world.x) && finite(poi.world.z)) {
      const d = Math.hypot(Number(poi.world.x) - player.x, Number(poi.world.z) - player.z);
      if (d < dmin) { dmin = d; chosen = poi; }
    }
    return chosen;
  }

  function stoppedVehicleDetour(from,target,actors,{maxSpeed=0.25}={}){
    const dx=target.x-from.x,dz=target.z-from.z,distance=Math.hypot(dx,dz);
    if(distance<.02)return null;
    const reach=Math.min(distance,1.6),ahead={x:from.x+dx*reach/distance,z:from.z+dz*reach/distance};
    const vehicle=traffic.queryVehicleObstacles(from.x,from.z,from.y,reach+ACTOR_BODY.radius+0.6)
      .find(v=>v.speed<=maxSpeed&&v.minY<from.y+ACTOR_BODY.height&&v.maxY>from.y&&
        (v.x-from.x)*dx+(v.z-from.z)*dz>0);
    if(!vehicle||bodyWalk(from,ahead,{checkVehicles:true}).reason!=='vehicle-collision')return null;
    const sin=Math.sin(vehicle.yaw),cos=Math.cos(vehicle.yaw);
    const clearance=ACTOR_BODY.radius+ACTOR_BODY.gap+.25;
    const length=vehicle.halfLength+clearance,width=vehicle.halfWidth+clearance;
    const corner=(longitudinal,lateral)=>({x:vehicle.x+longitudinal*sin+lateral*cos,
      z:vehicle.z+longitudinal*cos-lateral*sin});
    const corners=[corner(-length,-width),corner(-length,width),corner(length,width),corner(length,-width)];
    const gap=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
    const routes=[];
    for(let start=0;start<corners.length;start++){
      routes.push({points:[corners[start]],distance:gap(from,corners[start])+gap(corners[start],target)});
      for(const direction of [-1,1]){
        const points=[corners[start]];
        let travelled=gap(from,points[0]);
        for(let edge=1;edge<corners.length;edge++){
          const at=corners[(start+direction*edge+corners.length)%corners.length];
          travelled+=gap(points.at(-1),at);
          points.push(at);
          routes.push({points:[...points],distance:travelled+gap(at,target)});
        }
      }
    }
    routes.sort((a,b)=>a.distance-b.distance);
    for(const {points:route} of routes){
      const points=[];
      let at=from;
      for(const point of route){
        const trace=bodyWalk(at,point,{checkVehicles:true});
        if(!trace.allowed||actorPathBlocked(at,trace.last,actors,MOVE_SPEED))break;
        if(Math.hypot(trace.last.x-at.x,trace.last.z-at.z)>.02)points.push(trace.last);
        at=trace.last;
      }
      if(!points.length||Math.hypot(at.x-route.at(-1).x,at.z-route.at(-1).z)>.02)continue;
      const onward=Math.hypot(target.x-at.x,target.z-at.z);
      // Verify the whole departure past the vehicle. A short probe may
      // clear this corner and still cut back through the opposite bumper.
      const step=Math.min(onward,2*Math.hypot(length,width));
      if(onward>.02){
        const exit=bodyWalk(at,{x:at.x+(target.x-at.x)*step/onward,
          z:at.z+(target.z-at.z)*step/onward},{checkVehicles:true});
        if(!exit.allowed||actorPathBlocked(at,exit.last,actors,MOVE_SPEED))continue;
        points.push(exit.last);
      }
      return {type:'vehicle-detour',points,arrivalTolerance:.02};
    }
    // Dual-lane / multi-vehicle deadlock escape: when single-vehicle corners are
    // blocked on both sides (e.g. oncoming taxi + adjacent large vehicle), step
    // laterally to the sidewalk/safe side (with optional short retreat) and
    // advance parallel to the blocked corridor to break mutual yield deadlock.
    const ux=dx/distance,uz=dz/distance,rx=-uz,rz=ux;
    const nearbyVehicles=traffic.queryVehicleObstacles(from.x,from.z,from.y,9.0)
      .filter(v=>v.speed<=maxSpeed&&v.minY<from.y+ACTOR_BODY.height&&v.maxY>from.y);
    const minVehicleClearance=(pt)=>{
      let minClear=Infinity;
      for(const v of nearbyVehicles){
        const vs=Math.sin(v.yaw),vc=Math.cos(v.yaw);
        const relX=pt.x-v.x,relZ=pt.z-v.z;
        const localLon=Math.abs(relX*vs+relZ*vc)-v.halfLength;
        const localLat=Math.abs(relX*vc-relZ*vs)-v.halfWidth;
        const outside=Math.hypot(Math.max(0,localLon),Math.max(0,localLat));
        if(outside<minClear)minClear=outside;
      }
      return minClear;
    };
    const preferredSide=autoWalkClockSec<autoDetourSideLockUntil?autoDetourSide:autoSide;
    const sides=[preferredSide,-preferredSide];
    const advanceSteps=[Math.min(distance,vehicle.halfLength*2+2.6),4.0,2.2];
    let bestFull=null,bestEscape=null;
    for(const back of [0,-1.4,-2.8,-4.2]){
      let basePt=from;
      const prefix=[];
      if(back<0){
        const retreatTarget={x:from.x+ux*back,z:from.z+uz*back};
        const leg0=bodyWalk(from,retreatTarget,{checkVehicles:true});
        if(!leg0.allowed||actorPathBlocked(from,leg0.last,actors,MOVE_SPEED))continue;
        if(Math.hypot(leg0.last.x-from.x,leg0.last.z-from.z)<0.4)continue;
        basePt=leg0.last;
        prefix.push(leg0.last);
      }
      for(const lateralMag of [2.2,3.4,4.8,6.4,8.0]){
        for(const sign of sides){
          const sideTarget={x:basePt.x+rx*lateralMag*sign,z:basePt.z+rz*lateralMag*sign};
          const leg1=bodyWalk(basePt,sideTarget,{checkVehicles:true});
          if(!leg1.allowed||actorPathBlocked(basePt,leg1.last,actors,MOVE_SPEED))continue;
          const sidePt=leg1.last;
          const vClear=minVehicleClearance(sidePt);
          const sideSurf=nearestRoadSurface(findEntry(sidePt.x,sidePt.z),sidePt.x,sidePt.z,sidePt.y);
          const curbBonus=sideSurf?.role==='carriageway'?0:2.2;
          const hysteresisPenalty=sign===preferredSide?0:1.25;
          // Try advancing parallel to the road along the safe/sidewalk side.
          for(const adv of advanceSteps){
            if(adv<0.8)continue;
            const advTarget={x:sidePt.x+ux*adv,z:sidePt.z+uz*adv};
            const leg2=bodyWalk(sidePt,advTarget,{checkVehicles:true});
            if(!leg2.allowed||actorPathBlocked(sidePt,leg2.last,actors,MOVE_SPEED))continue;
            const advDist=Math.hypot(leg2.last.x-sidePt.x,leg2.last.z-sidePt.z);
            if(advDist<0.8)continue;
            const score=gap(leg2.last,target)-Math.min(vClear,3.0)*1.5-curbBonus+hysteresisPenalty+Math.abs(back)*0.8;
            if(!bestFull||score<bestFull.score){
              bestFull={score,points:[...prefix,sidePt,leg2.last],side:sign};
            }
            break;
          }
          // Fallback: at least step off the vehicle's nose onto the safe side to break mutual yield.
          if(!bestFull&&vClear>=ACTOR_BODY.radius+0.5){
            const score=gap(sidePt,target)-Math.min(vClear,3.0)*2.0-curbBonus+hysteresisPenalty+Math.abs(back)*0.6;
            if(!bestEscape||score<bestEscape.score){
              bestEscape={score,points:[...prefix,sidePt],side:sign};
            }
          }
        }
      }
      if(bestFull)break;
    }
    const chosen=bestFull??bestEscape;
    if(chosen){
      if(chosen.side){
        autoDetourSide=chosen.side;
        autoSide=chosen.side;
        autoDetourSideLockUntil=autoWalkClockSec+2.5;
      }
      return {type:'vehicle-detour',points:chosen.points,arrivalTolerance:.12,side:chosen.side};
    }
    // Single-step retreat onto the nearest non-carriageway sidewalk/pedestrian
    // surface when multi-step detour candidates are all blocked.
    let bestSidewalk=null;
    const probeAxes=[[rx,rz]];
    const vAlign=(cos*rx-sin*rz)<0?-1:1;
    const vRx=cos*vAlign,vRz=-sin*vAlign;
    if(Math.abs(vRx*rx+vRz*rz)<0.92)probeAxes.push([vRx,vRz]);
    for(const [ax,az] of probeAxes){
      for(const sign of sides){
        const hysteresisPenalty=sign===preferredSide?0:1.25;
        for(const stepMag of [0.9,1.5,2.2,3.0,4.0,5.2,6.6]){
          const probe={x:from.x+ax*stepMag*sign,z:from.z+az*stepMag*sign};
          const leg=bodyWalk(from,probe,{checkVehicles:true});
          if(!leg.allowed||actorPathBlocked(from,leg.last,actors,MOVE_SPEED))continue;
          const pt=leg.last;
          const moved=Math.hypot(pt.x-from.x,pt.z-from.z);
          if(moved<0.4)continue;
          const surf=nearestRoadSurface(findEntry(pt.x,pt.z),pt.x,pt.z,pt.y);
          if(surf?.role==='carriageway')continue;
          const vClear=minVehicleClearance(pt);
          const score=moved-Math.min(vClear,3.0)*1.2+hysteresisPenalty;
          if(!bestSidewalk||score<bestSidewalk.score){
            bestSidewalk={score,points:[pt],side:sign};
          }
          break;
        }
      }
    }
    if(bestSidewalk){
      if(bestSidewalk.side){
        autoDetourSide=bestSidewalk.side;
        autoSide=bestSidewalk.side;
        autoDetourSideLockUntil=autoWalkClockSec+2.5;
      }
      return {type:'vehicle-detour',points:bestSidewalk.points,arrivalTolerance:.12,side:bestSidewalk.side};
    }
    return null;
  }

  function planStallSideDetour(from,target,actors,{allowSlowVehicles=false}={}){
    const vehiclePlan=stoppedVehicleDetour(from,target,actors,{maxSpeed:allowSlowVehicles?2.5:0.25});
    if(vehiclePlan)return vehiclePlan;
    const dx=target.x-from.x,dz=target.z-from.z,dist=Math.hypot(dx,dz);
    if(dist<.05)return null;
    const ux=dx/dist,uz=dz/dist,rx=-uz,rz=ux;
    const preferredSide=autoWalkClockSec<autoDetourSideLockUntil?autoDetourSide:autoSide;
    const sides=[preferredSide,-preferredSide];
    let bestPlan=null;
    for(const lateralMag of [1.2,2.2,3.4,4.8]){
      for(const sign of sides){
        const lateral=lateralMag*sign;
        const hysteresisPenalty=sign===preferredSide?0:1.25;
        for(const forward of [0.6,1.5,2.4,3.5,-0.6,-1.2]){
          const sidePt={x:from.x+rx*lateral+ux*forward,z:from.z+rz*lateral+uz*forward};
          const leg1=bodyWalk(from,sidePt,{checkVehicles:true});
          if(!leg1.allowed||actorPathBlocked(from,leg1.last,actors,MOVE_SPEED))continue;
          const remDx=target.x-leg1.last.x,remDz=target.z-leg1.last.z,remDist=Math.hypot(remDx,remDz);
          const surf=nearestRoadSurface(findEntry(leg1.last.x,leg1.last.z),leg1.last.x,leg1.last.z,leg1.last.y);
          const sidewalkBonus=surf?.role==='carriageway'?0:2.5;
          if(remDist<.05){
            autoDetourSide=sign;autoSide=sign;autoDetourSideLockUntil=autoWalkClockSec+2.5;
            return {type:'stall-detour',points:[leg1.last],arrivalTolerance:.12,side:sign};
          }
          const probeDist=Math.min(remDist,2.2);
          const nextPt={x:leg1.last.x+remDx*probeDist/remDist,z:leg1.last.z+remDz*probeDist/remDist};
          const leg2=bodyWalk(leg1.last,nextPt,{checkVehicles:true});
          if(!leg2.allowed||actorPathBlocked(leg1.last,leg2.last,actors,MOVE_SPEED))continue;
          const score=Math.hypot(target.x-leg2.last.x,target.z-leg2.last.z)-sidewalkBonus+hysteresisPenalty+lateralMag*0.3;
          if(!bestPlan||score<bestPlan.score){
            bestPlan={score,type:'stall-detour',points:[leg1.last,leg2.last],arrivalTolerance:.12,side:sign};
          }
        }
      }
      if(bestPlan&&bestPlan.score<dist-0.5)break;
    }
    if(bestPlan?.side){
      autoDetourSide=bestPlan.side;
      autoSide=bestPlan.side;
      autoDetourSideLockUntil=autoWalkClockSec+2.5;
    }
    return bestPlan?{type:bestPlan.type,points:bestPlan.points,arrivalTolerance:bestPlan.arrivalTolerance,side:bestPlan.side}:null;
  }

  function planLocalRouteRecovery(from,actors,pointHeight){
    const activeBlocks=[...blockedSegments.values()].filter(e=>e.expiresAt>autoWalkClockSec);
    let maxLookahead=Math.min(routePoints.length-1,routeIndex+6);
    // Never skip an unsigned mandatory waypoint along the route.
    for(let idx=routeIndex;idx<=maxLookahead;idx++){
      if(isMandatoryRouteWaypoint(routePoints[idx])){
        maxLookahead=idx;
        break;
      }
    }
    // Must sweep strictly past the blocked segment (k > routeIndex) unless already on the final knot or a mandatory waypoint.
    const minK=(routeIndex<maxLookahead)?routeIndex+1:routeIndex;
    let bestRecovery=null;
    for(let k=maxLookahead;k>=minK;k--){
      const knot=routePoints[k];
      if(!knot||Math.abs(pointHeight(knot)-from.y)>.35)continue;
      const dist=Math.hypot(knot.x-from.x,knot.z-from.z);
      if(dist>20||dist<.1)continue;
      if(k>routeIndex){
        const direct=bodyWalk(from,knot,{checkVehicles:true});
        if(direct.allowed&&!actorPathBlocked(from,direct.last,actors,MOVE_SPEED)&&
           !segmentHitsBlockedZone(from,direct.last,activeBlocks)){
          return {type:'local-replan',points:[direct.last],targetKnotIndex:k,arrivalTolerance:.15};
        }
      }
      const ux=(knot.x-from.x)/dist,uz=(knot.z-from.z)/dist,rx=-uz,rz=ux;
      for(const lateral of [1.6*autoSide,-1.6*autoSide,2.8*autoSide,-2.8*autoSide,4.2*autoSide,-4.2*autoSide]){
        for(const shift of [0.4,-0.8]){
          const mid={x:from.x+rx*lateral+ux*shift,z:from.z+rz*lateral+uz*shift};
          const leg1=bodyWalk(from,mid,{checkVehicles:true});
          if(!leg1.allowed||actorPathBlocked(from,leg1.last,actors,MOVE_SPEED)||segmentHitsBlockedZone(from,leg1.last,activeBlocks))continue;
          const leg2=bodyWalk(leg1.last,knot,{checkVehicles:true});
          if(!leg2.allowed||actorPathBlocked(leg1.last,leg2.last,actors,MOVE_SPEED)||segmentHitsBlockedZone(leg1.last,leg2.last,activeBlocks))continue;
          const surf=nearestRoadSurface(findEntry(leg1.last.x,leg1.last.z),leg1.last.x,leg1.last.z,leg1.last.y);
          const sidewalkBonus=surf?.role==='carriageway'?0:4.0;
          const score=k*10+sidewalkBonus-Math.abs(lateral)*0.5;
          if(!bestRecovery||score>bestRecovery.score){
            bestRecovery={score,type:'local-replan',points:[leg1.last,leg2.last],targetKnotIndex:k,arrivalTolerance:.15};
          }
        }
      }
      if(bestRecovery)return {type:bestRecovery.type,points:bestRecovery.points,targetKnotIndex:bestRecovery.targetKnotIndex,arrivalTolerance:bestRecovery.arrivalTolerance};
    }
    // When the next knot on a long straight leg is >18m away, sample intermediate rejoin points
    // along the outgoing leg so a localized obstacle (bench/fence/rail) can be bypassed
    // without blacklisting the entire corridor or skipping any mandatory waypoint.
    const currKnot=routePoints[routeIndex],nextKnot=routePoints[routeIndex+1];
    if(currKnot&&nextKnot&&!isMandatoryRouteWaypoint(currKnot)){
      const sdx=nextKnot.x-currKnot.x,sdz=nextKnot.z-currKnot.z,slen=Math.hypot(sdx,sdz);
      if(slen>4){
        const sux=sdx/slen,suz=sdz/slen;
        for(const advance of [4,8,12]){
          if(advance>=slen-1)continue;
          const rejoin={x:currKnot.x+sux*advance,z:currKnot.z+suz*advance,y:currKnot.y+(nextKnot.y-currKnot.y)*(advance/slen)};
          const rdist=Math.hypot(rejoin.x-from.x,rejoin.z-from.z);
          if(rdist>18||rdist<1||Math.abs(pointHeight(rejoin)-from.y)>.35)continue;
          const direct=bodyWalk(from,rejoin,{checkVehicles:true});
          if(direct.allowed&&!actorPathBlocked(from,direct.last,actors,MOVE_SPEED)){
            return {type:'local-replan',points:[direct.last],targetKnotIndex:routeIndex+1,arrivalTolerance:.25};
          }
          const ux=(rejoin.x-from.x)/rdist,uz=(rejoin.z-from.z)/rdist,rx=-uz,rz=ux;
          for(const lateral of [1.8*autoSide,-1.8*autoSide,3.0*autoSide,-3.0*autoSide,4.5*autoSide,-4.5*autoSide]){
            const mid={x:from.x+rx*lateral,z:from.z+rz*lateral};
            const leg1=bodyWalk(from,mid,{checkVehicles:true});
            if(!leg1.allowed||actorPathBlocked(from,leg1.last,actors,MOVE_SPEED))continue;
            const leg2=bodyWalk(leg1.last,rejoin,{checkVehicles:true});
            if(!leg2.allowed||actorPathBlocked(leg1.last,leg2.last,actors,MOVE_SPEED))continue;
            return {type:'local-replan',points:[leg1.last,leg2.last],targetKnotIndex:routeIndex+1,arrivalTolerance:.25};
          }
        }
      }
    }
    return null;
  }

  function planVehicleRetreat(from,target,actors){
    const dx=target.x-from.x,dz=target.z-from.z,len=Math.hypot(dx,dz);
    if(len<.05)return null;
    for(const distance of [.8,1.6,2.4]){
      for(const side of [autoSide,-autoSide,0]){
        // Diagonally back towards either pavement, or straight back across a kerb.
        const scale=distance/(len*Math.hypot(1,side));
        const probe={x:from.x-(dx+side*dz)*scale,z:from.z+(side*dx-dz)*scale};
        const leg=bodyWalk(from,probe,{checkVehicles:true});
        if(!leg.allowed||!leg.last||actorPathBlocked(from,leg.last,actors,MOVE_SPEED))continue;
        const p=leg.last,surface=nearestRoadSurface(findEntry(p.x,p.z),p.x,p.z,p.y);
        if(!['sidewalk','walkway'].includes(surface?.role)||!Number.isFinite(surface.y)||Math.abs(surface.y-p.y)>.35)continue;
        return {type:'vehicle-retreat',points:[p],arrivalTolerance:.12};
      }
    }
    return null;
  }

  function vehicleBlocksLeg(from,to,actors){
    const dx=to.x-from.x,dz=to.z-from.z,len=Math.hypot(dx,dz),reach=Math.min(len,2.4);
    if(len<.05||!traffic.queryVehicleObstacles(from.x,from.z,from.y,reach+ACTOR_BODY.radius)
      .some(v=>v.minY<from.y+ACTOR_BODY.height&&v.maxY>from.y))return false;
    const probe={x:from.x+dx*reach/len,z:from.z+dz*reach/len};
    const hit=bodyWalk(from,probe,{checkVehicles:true});
    // A queue must be the only obstruction on this leg, even when a car
    // masks a wall farther along the same sweep.
    return hit.reason==='vehicle-collision'&&!actorPathBlocked(from,probe,actors,MOVE_SPEED)&&
      bodyWalk(from,probe,{countProbes:false}).allowed;
  }

  function applyReplannedRoute(newRoute,goalGen,{allowSinglePoint=false}={}){
    if(disposed||goalGen!==routeGoalGeneration||!autoWalk)return false;
    const minPoints=allowSinglePoint?1:2;
    if(!newRoute?.reachable||!Array.isArray(newRoute.points)||newRoute.points.length<minPoints)return false;
    if(routeLine){worldRoot.remove(routeLine);disposeTree(routeLine);routeLine=null;}
    const nextMeta=typeof routePlanMeta!=='undefined'?(routePlanMeta.get(newRoute)??(Array.isArray(newRoute.points)?routePlanMeta.get(newRoute.points):null)):null;
    if(nextMeta)activeRouteMeta=nextMeta;
    routeVersion++;manualProgress=null;manualRequest=null;
    routePoints=newRoute.points.map(point3).filter(p=>[p.x,p.y,p.z].every(Number.isFinite));
    routeSuffix=new Array(routePoints.length).fill(0);
    for(let i=routePoints.length-2;i>=0;i--){
      const a=routePoints[i],b=routePoints[i+1];
      routeSuffix[i]=routeSuffix[i+1]+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
    }
    routeIndex=0;autoBypass=null;autoRetry=0;autoYieldWait=0;stallTime=0;autoStallStage=0;autoRecoveryAttempts=0;
    trackedKnot=-1;bestKnotDistance=Infinity;autoBestRemainingMeters=Infinity;autoNoProgressSec=0;autoVehicleYieldSec=0;
    blocked=null;autoReplanCount++;
    autoReplanAttempts=0;
    autoProgressResetMeters=getJourney().remainingMeters;
    if(replanZone)replanZone.remaining=autoProgressResetMeters;
    if(routePoints.length>1){
      const geometry=new THREE.BufferGeometry().setFromPoints(routePoints.map(p=>new THREE.Vector3(p.x,p.y+.4,p.z)));
      routeLine=new THREE.Line(geometry,new THREE.LineBasicMaterial({color:0xdfa866,transparent:true,opacity:.9}));
      worldRoot.add(routeLine);
      heightRiverFog.attach(routeLine);
    }
    notifyState(true);
    return true;
  }

  function replanBudgetExhausted(){
    return autoReplanAttempts>=2||replanZone?.attempts>=3;
  }

  function triggerAsyncRouteReplan(vehicleBlocked=false,{forPendingFinalLeg=false}={}){
    if(replanInFlight||!activeRouteMeta?.roads||!activeRouteMeta?.target)return false;
    const meta=activeRouteMeta;
    if(forPendingFinalLeg){
      if(meta.finalLegReplanTried)return false;
      meta.finalLegReplanTried=true;
    }else{
      if(replanBudgetExhausted())return false;
      replanZone??={x:player.x,z:player.z,remaining:getJourney().remainingMeters,attempts:0};
      replanZone.attempts++;
      autoReplanAttempts++;
    }
    const goalGen=routeGoalGeneration,version=routeVersion;
    pruneExpiredBlockedSegments();
    const avoidList=forPendingFinalLeg?null:[...blockedSegments.values()];
    replanInFlight=true;
    planWalkingRoute(meta.roads,meta.target,{
      ...meta.options,
      avoidBlockedSegments:avoidList,
      isCurrent:()=>!disposed&&goalGen===routeGoalGeneration&&version===routeVersion&&autoWalk,
    }).then(newRoute=>{
      if(disposed||goalGen!==routeGoalGeneration)return;
      replanInFlight=false;
      if(!autoWalk||version!==routeVersion)return;
      const curRem=getJourney().remainingMeters;
      const frozenRem=Number.isFinite(meta.frozenRemainingMeters)?meta.frozenRemainingMeters:curRem;
      if(!Number.isFinite(meta.frozenRemainingMeters)&&Number.isFinite(curRem)&&curRem>0){
        meta.frozenRemainingMeters=curRem;
      }
      const absurdDetour=Boolean(
        newRoute?.pendingChunks?.length
        ||(!forPendingFinalLeg&&Number.isFinite(frozenRem)&&frozenRem>0&&Number.isFinite(newRoute?.distance)&&!isReplanWithinLimit(newRoute.distance,frozenRem))
      );
      const minPoints=forPendingFinalLeg?1:2;
      if(newRoute?.reachable&&newRoute.points?.length>=minPoints&&!absurdDetour){
        applyReplannedRoute(newRoute,goalGen,{allowSinglePoint:forPendingFinalLeg});
      }else if(absurdDetour&&!forPendingFinalLeg&&autoRecoveryAttempts<4){
        blockedSegments.clear();
        autoRecoveryAttempts++;
        stallTime=0;
        autoStallStage=0;
        autoRetry=0;
      }else if(vehicleBlocked){
        // The next tick rechecks occupancy, including after a failed async search.
        return;
      }else{
        stopAutoWalkStalled(newRoute?.reason??'route-no-path');
      }
    }).catch(()=>{
      if(goalGen===routeGoalGeneration)replanInFlight=false;
    });
    return true;
  }

  function stopAutoWalkStalled(failCode, stallCategory = null){
    const stalledSeconds=Number(Math.max(stallTime,autoNoProgressSec,vehicleQueue?.waiting?vehicleQueue.elapsed:0).toFixed(2));
    const category=stallCategory??classifyAutoWalkStall({
      waitingForChunk:['chunk-loading','chunk-unavailable'].includes(failCode),
      waitingForSignal:failCode==='signal-wait'||failCode==='curb-yield-wait',
      vehicleBlocked:failCode==='vehicle-collision',
      actorBlocked:failCode==='actor-collision',
      staticReason:failCode,
    });
    autoWalk=false;autoBypass=null;moveVelocity={x:0,z:0};
    blocked={
      code:failCode,
      reason:failCode,
      stallCategory:category,
      stalledSeconds,
      lastReachablePoint:{x:player.x,y:player.groundY,z:player.z},
      recoverable:true,
      manualControlPreserved:true,
      recoveryActions:['manual-steer','recover-nearby','replan-route'],
      message:failCode==='vehicle-collision'
        ?'前方车流受阻，自动寻路已停止，可手动绕行、使用安全脱困或重新规划路线。'
        :'自动寻路持续受阻且局部重算未找到通行路径，已停止自动行走，可手动绕行或使用安全脱困。',
    };
    notifyState(true);
  }

  function replanStalledLeg(from,target,vehicleBlocked){
    const segFrom=routePoints[Math.max(0,routeIndex-1)]??from;
    recordBlockedSegment(segFrom,target,from,vehicleBlocked||blocked?.code==='actor-collision'?'vehicle':'static',routeIndex);
    return triggerAsyncRouteReplan(vehicleBlocked);
  }

  function waitForVehicle(from,target,actors,dt){
    // Keep the queue clock across route replacement. A new polyline at the
    // same position is not evidence that the vehicle has moved.
    const queue=vehicleQueue??={elapsed:0,stoppedTried:false,sideTried:false,retreatTried:false,nextReplan:1.5};
    queue.elapsed+=dt;
    queue.waiting=true;
    autoVehicleYieldSec=queue.elapsed;
    moveVelocity={x:0,z:0};
    if(queue.elapsed>=5){
      stopAutoWalkStalled('vehicle-collision');
      return null;
    }
    let escape=null;
    if(!queue.stoppedTried){
      queue.stoppedTried=true;
      escape=stoppedVehicleDetour(from,target,actors,{maxSpeed:0.25});
    }
    if(!escape&&queue.elapsed>=.5&&!queue.sideTried){
      queue.sideTried=true;
      escape=planStallSideDetour(from,target,actors,{allowSlowVehicles:true});
    }
    if(!escape&&queue.elapsed>=1&&!queue.retreatTried){
      queue.retreatTried=true;
      escape=planVehicleRetreat(from,target,actors);
    }
    if(escape){
      autoBypass={...escape,revision:spatialRevision,index:routeIndex};
      autoSteering.plans++;
      stallTime=autoNoProgressSec=0;
    }else if(!replanInFlight&&queue.elapsed>=queue.nextReplan){
      queue.nextReplan+=1.25;
      if(!replanBudgetExhausted())replanStalledLeg(from,target,true);
    }
    autoSteering.waits++;
    return {forward:0,right:0,run:false,jump:false,dt,stallCategory:'dynamic-congestion'};
  }

  function autoDirection(dt, sprintMultiplier = 1) {
    if (photoMode || !autoWalk || !routePoints.length) return null;
    autoWalkClockSec+=Math.max(0,dt);
    pruneExpiredBlockedSegments();
    const from={x:player.x,y:player.groundY,z:player.z,vx:moveVelocity.x,vz:moveVelocity.z},actors=refreshActorBodies().slice(1);
    autoRetry=Math.max(0,autoRetry-dt);
    if(autoBypass&&(autoBypass.revision!==spatialRevision||autoBypass.index!==routeIndex))autoBypass=null;
    const pointHeight=p=>p.network==='road'?walkingSurface(findEntry(p.x,p.z),p.x,p.z,player.groundY)??p.y:p.y;
    while(routeIndex<routePoints.length){
      const knot=routePoints[routeIndex],next=routePoints[routeIndex+1];
      const gap=Math.hypot(knot.x-from.x,knot.z-from.z);
      const knotVerticalLimit=(next&&knot.network==='road')?0.72:0.35;
      if(gap>=.02){
        if(!next){
          const endpoint=interactionEndpoint(knot);
          const finalIr=Number.isFinite(activeRouteMeta?.options?.interactionRadius)?activeRouteMeta.options.interactionRadius:3;
          if(gap<=finalIr){
            const finalChunkKey=keyAt(knot.x,knot.z);
            const finalChunkLoaded=(!finalChunkKey||!chunkSources[finalChunkKey]||entries.has(finalChunkKey))&&!(activeRouteMeta?.pendingChunks?.length);
            const endVerdict=resolveWalkEndpoint({
              from:{x:from.x,y:from.y,z:from.z},
              target:{x:endpoint.x,y:pointHeight(endpoint),z:endpoint.z,id:routeTargetId},
              routeTargetId,
              targetId:activeRouteMeta?.target?.id??routeTargetId,
              originalTarget:activeRouteMeta?.originalTarget,
              interactionRadius:finalIr,
              verticalLimit:1.2,
              finalChunkLoaded,
              pendingFinalLeg:Boolean(activeRouteMeta?.pendingFinalLeg),
              pathAllowed:!activeRouteMeta?.approachPoint||canReachApproach(from),
              businessEligible:true,
            });
            if(endVerdict.arrived){routeIndex++;continue;}
          }
          break;
        }
        if(isMandatoryRouteWaypoint(knot)&&gap>.22)break;
        const dx=next.x-knot.x,dz=next.z-knot.z,length2=dx*dx+dz*dz;
        const progress=length2?((from.x-knot.x)*dx+(from.z-knot.z)*dz)/length2:0;
        const perpDist=Math.hypot(from.x-knot.x-dx*progress,from.z-knot.z-dz*progress);
        const passed=progress>0&&progress<1&&((gap<4&&perpDist<.35)||(knot.network==='road'&&gap<7.5&&perpDist<5.5));
        if((gap>.22&&!passed)||Math.abs(pointHeight(knot)-from.y)>knotVerticalLimit)break;
        const length=Math.hypot(next.x-knot.x,next.z-knot.z),t=Math.min(1,Math.max(0,progress)+.4/(length||1));
        const ahead={x:knot.x+(next.x-knot.x)*t,z:knot.z+(next.z-knot.z)*t};
        // Always validate shortcut/simplification with the exact same walking predicate.
        if(!bodyWalk(from,ahead,{countProbes:false,checkVehicles:true}).allowed)break;
      }
      if(Math.abs(pointHeight(routePoints[routeIndex])-player.groundY)>knotVerticalLimit){autoWalk=false;blocked={code:'route-level-mismatch',reason:'route-level-mismatch',recoverable:true,recoveryActions:['manual-steer','recover-nearby'],message:'路线接点与当前楼层未接通，已停止行走。'};return null;}routeIndex++;
    }
    if(autoBypass&&autoBypass.index!==routeIndex){if(autoBypass.type!=='follow')autoSteering.completed++;autoBypass=null;}
    if (routeIndex >= routePoints.length) {
      const finalKnot=routePoints.at(-1);
      const finalChunkKey=finalKnot?keyAt(finalKnot.x,finalKnot.z):null;
      if(finalChunkKey&&chunkSources[finalChunkKey]&&!entries.has(finalChunkKey)){
        routeIndex=Math.max(0,routePoints.length-1);
        void loadChunkKey(finalChunkKey,true);
        moveVelocity={x:0,z:0};
        const b=chunkBoundary(finalChunkKey);
        blocked={code:b.code,reason:b.code,stallCategory:'waiting-chunk',recoverable:b.code==='chunk-loading',message:b.code==='chunk-loading'?'前方地块正在加载，等待地面就绪后继续前行。':b.message};
        return {forward:0,right:0,run:false,jump:false,dt,stallCategory:'waiting-chunk'};
      }
      if(activeRouteMeta?.pendingFinalLeg&&activeRouteMeta?.target){
        const tgt=activeRouteMeta.target;
        const tgtKey=Number.isFinite(tgt.x)&&Number.isFinite(tgt.z)?keyAt(tgt.x,tgt.z):null;
        const tgtEntry=tgtKey?findEntry(tgt.x,tgt.z):null;
        if(tgtKey&&chunkSources[tgtKey]&&!tgtEntry){
          routeIndex=Math.max(0,routePoints.length-1);
          void loadChunkKey(tgtKey,true);
          moveVelocity={x:0,z:0};
          const b=chunkBoundary(tgtKey);
          blocked={code:b.code,reason:b.code,stallCategory:'waiting-chunk',recoverable:b.code==='chunk-loading',message:b.code==='chunk-loading'?'前方地块正在加载，等待地面就绪后继续前行。':b.message};
          return {forward:0,right:0,run:false,jump:false,dt,stallCategory:'waiting-chunk'};
        }
        if(tgtEntry){
          if(replanInFlight){
            routeIndex=Math.max(0,routePoints.length-1);
            moveVelocity={x:0,z:0};
            return {forward:0,right:0,run:false,jump:false,dt};
          }
          const tgtY=Number.isFinite(tgt.y)?Number(tgt.y):walkingSurface(tgtEntry,tgt.x,tgt.z,from.y);
          const finalLeg=Number.isFinite(tgtY)?bodyWalk(from,{x:tgt.x,y:tgtY,z:tgt.z},{countProbes:false}):{allowed:false,last:null};
          const reachedPt=finalLeg.last&&Number.isFinite(finalLeg.last.x)&&Number.isFinite(finalLeg.last.z)?finalLeg.last:null;
          const ir=Number.isFinite(activeRouteMeta.options?.interactionRadius)?Math.max(activeRouteMeta.options.interactionRadius,0.25):3;
          const reachedGap=reachedPt?Math.hypot(tgt.x-reachedPt.x,tgt.z-reachedPt.z):Infinity;
          const strictPoiAccessRequired=Boolean(activeRouteMeta.options?.poiAccess&&!activeRouteMeta.options.poiAccess.fallbackOnly);
          const directFinalLegClear=Boolean(
            !strictPoiAccessRequired&&reachedPt&&finalLeg.allowed
            &&(!activeRouteMeta.options?.verifyTargetReachable||reachedGap<=ir)
          );
          if(directFinalLegClear){
            activeRouteMeta.pendingFinalLeg=false;
            const legDist=Math.hypot(reachedPt.x-from.x,reachedPt.y-from.y,reachedPt.z-from.z);
            if(legDist>0.15){
              routeVersion++;
              routePoints.push({x:reachedPt.x,y:reachedPt.y,z:reachedPt.z});
              routeSuffix=new Array(routePoints.length).fill(0);
              for(let i=routePoints.length-2;i>=0;i--){
                const a=routePoints[i],b=routePoints[i+1];
                routeSuffix[i]=routeSuffix[i+1]+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
              }
              routeIndex=routePoints.length-1;
              blocked=null;
              return {forward:0,right:0,run:false,jump:false,dt};
            }
          }else{
            if(triggerAsyncRouteReplan(false,{forPendingFinalLeg:true})){
              routeIndex=Math.max(0,routePoints.length-1);
              moveVelocity={x:0,z:0};
              return {forward:0,right:0,run:false,jump:false,dt};
            }
            stopAutoWalkStalled(finalLeg?.reason??'target-final-leg-blocked');
            return null;
          }
        }
      }
      autoWalk = false; blocked = null; return null;
    }
    const nextKnotKey=keyAt(routePoints[routeIndex].x,routePoints[routeIndex].z);
    if(nextKnotKey&&chunkSources[nextKnotKey]&&!entries.has(nextKnotKey)){
      void loadChunkKey(nextKnotKey,true);
      moveVelocity={x:0,z:0};
      const b=chunkBoundary(nextKnotKey);
      blocked={code:b.code,reason:b.code,stallCategory:'waiting-chunk',recoverable:b.code==='chunk-loading',message:b.code==='chunk-loading'?'前方地块正在加载，等待地面就绪后继续前行。':b.message};
      return {forward:0,right:0,run:false,jump:false,dt,stallCategory:'waiting-chunk'};
    }
    if (routeIndex === 0 && Math.hypot(routePoints[0].x - player.x, routePoints[0].z - player.z) > 4 &&
        !autoBypass&&!vehicleBlocksLeg(from,routePoints[0],actors)) {
      // Off-road start: build a physically verified ground approach segment to the first road knot
      // instead of aborting immediately (no teleporting, no wall clipping, no snap inflation).
      const firstKnot=routePoints[0];
      const directApproach=bodyWalk(from,firstKnot,{countProbes:false,checkVehicles:true});
      let approachPrefix=null;
      if(directApproach.allowed&&directApproach.last&&Math.hypot(directApproach.last.x-firstKnot.x,directApproach.last.z-firstKnot.z)<=0.35){
        approachPrefix=[{x:from.x,y:from.y,z:from.z,network:'approach'}];
      }else{
        const adx=firstKnot.x-from.x,adz=firstKnot.z-from.z,adist=Math.hypot(adx,adz)||1;
        const arx=-adz/adist,arz=adx/adist;
        const midBaseX=(from.x+firstKnot.x)/2,midBaseZ=(from.z+firstKnot.z)/2;
        for(const lat of [1.8,-1.8,3.2,-3.2,4.8,-4.8]){
          const mid={x:midBaseX+arx*lat,z:midBaseZ+arz*lat};
          const leg1=bodyWalk(from,mid,{countProbes:false,checkVehicles:true});
          if(!leg1.allowed||!leg1.last)continue;
          const leg2=bodyWalk(leg1.last,firstKnot,{countProbes:false,checkVehicles:true});
          if(leg2.allowed&&leg2.last&&Math.hypot(leg2.last.x-firstKnot.x,leg2.last.z-firstKnot.z)<=0.35){
            approachPrefix=[{x:from.x,y:from.y,z:from.z,network:'approach'},{x:leg1.last.x,y:leg1.last.y,z:leg1.last.z,network:'approach'}];
            break;
          }
        }
      }
      if(approachPrefix){
        routeVersion++;
        routePoints.unshift(...approachPrefix);
        routeSuffix=new Array(routePoints.length).fill(0);
        for(let i=routePoints.length-2;i>=0;i--){
          const a=routePoints[i],b=routePoints[i+1];
          routeSuffix[i]=routeSuffix[i+1]+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
        }
        routeIndex=1;
        blocked=null;
      }else if(replanInFlight||triggerAsyncRouteReplan()){
        stallTime+=dt;
        if(stallTime>=5){
          stopAutoWalkStalled('route-start-off-road');
          return null;
        }
        moveVelocity={x:0,z:0};
        return {forward:0,right:0,run:false,jump:false,dt};
      }else{
        autoWalk = false; blocked = { code: 'route-start-off-road', reason: 'route-start-off-road', recoverable: true, recoveryActions: ['manual-steer', 'recover-nearby', 'replan-route'], message: '当前位置与真实道路节点不相连，自动行走已停止。' }; return null;
      }
    }
    // A public routing knot is not a reserved standing spot. Pass an occupied
    // intermediate knot only inside its arrival region with a real body-wide
    // connection to the next leg, preserving its level and original geometry.
    const knot=routePoints[routeIndex],next=routePoints[routeIndex+1];
    if(!isMandatoryRouteWaypoint(knot)&&canPassOccupiedKnot(from,{...knot,y:pointHeight(knot)},next,actors,{speed:MOVE_SPEED,trace:bodyWalk})){routeIndex++;autoBypass=null;autoSteering.passedOccupiedPoints++;}
    const target=routePoints[routeIndex],distance=Math.hypot(target.x-from.x,target.z-from.z),aheadDistance=Math.min(distance,5),ahead={x:from.x+(target.x-from.x)*aheadDistance/(distance||1),y:from.y+(target.y-from.y)*aheadDistance/(distance||1),z:from.z+(target.z-from.z)*aheadDistance/(distance||1)};

    // Monotonic net-progress watchdog: never reset by micro-oscillations, bypass replans, or knot jitter.
    const currentRemaining=getJourney().remainingMeters;
    const waitingForChunk=['chunk-loading','chunk-unavailable'].includes(blocked?.code);
    if(Number.isFinite(currentRemaining)){
      if(currentRemaining<autoBestRemainingMeters-0.45){
        autoBestRemainingMeters=currentRemaining;
        autoNoProgressSec=0;
        autoVehicleYieldSec=0;
      }else if(!waitingForChunk){
        autoNoProgressSec+=dt;
      }
      if(replanZone&&Number.isFinite(replanZone.remaining)&&replanZone.remaining-currentRemaining>=1.5&&
         Math.hypot(from.x-replanZone.x,from.z-replanZone.z)>=3){
        replanZone=null;
        vehicleQueue=null;
      }
      if(currentRemaining<=autoProgressResetMeters-1.5){
        autoProgressResetMeters=currentRemaining;
        autoRecoveryAttempts=0;
        autoReplanAttempts=0;
        autoStallStage=0;
      }
    }
    if(autoWalkTrace.length>=60)autoWalkTrace.shift();
    autoWalkTrace.push({
      t:Number(autoWalkClockSec.toFixed(2)),
      y:Number(from.y.toFixed(2)),
      colliderId:blocked?.actorId??blocked?.colliderId??blocked?.code??null,
      moveDist:Number(Math.hypot(from.vx,from.vz)*dt),
      remainingMeters:Number.isFinite(currentRemaining)?Number(currentRemaining.toFixed(2)):null,
      routeIndex,
      targetKnot:target?{x:Number(target.x.toFixed(2)),z:Number(target.z.toFixed(2))}:null,
      stallCategory:blocked?.stallCategory??null,
      reason:blocked?.code??null,
    });
    if(!waitingForChunk&&vehicleBlocksLeg(from,autoBypass?.points[0]??target,actors)){
      return waitForVehicle(from,target,actors,dt);
    }
    if(vehicleQueue?.waiting){
      // Time spent yielding must not trip the ordinary watchdog on the clear frame.
      vehicleQueue.waiting=false;
      stallTime=autoNoProgressSec=autoVehicleYieldSec=0;
    }else if(vehicleQueue&&!autoBypass&&autoNoProgressSec===0&&!waitingForChunk){
      vehicleQueue=null;
    }
    // The global watchdog re-routes after 3 s. Give a queue escape a chance
    // first, before replacing its side leg or blacklisting the departure.
    if(autoNoProgressSec>=1.5&&!waitingForChunk&&!replanInFlight&&autoStallStage===0&&
       (blocked?.code==='vehicle-collision'||autoVehicleYieldSec>=1||
        bodyWalk(from,ahead,{checkVehicles:true}).reason==='vehicle-collision')){
      autoStallStage=1;
      const recovery=autoRecoveryAttempts<2?planLocalRouteRecovery(from,actors,pointHeight):null;
      if(recovery){
        autoRecoveryAttempts++;
        routeIndex=recovery.targetKnotIndex;
        autoBypass={...recovery,revision:spatialRevision,index:routeIndex};
        autoSteering.plans++;
        moveVelocity={x:0,z:0};
        return {forward:0,right:0,run:false,jump:false,dt};
      }
      const escape=planStallSideDetour(from,target,actors,{allowSlowVehicles:true});
      if(escape){
        autoBypass={...escape,revision:spatialRevision,index:routeIndex};
        autoSteering.plans++;
      }
    }
    if(autoNoProgressSec>=3.0&&!waitingForChunk&&!replanInFlight){
      if(!replanBudgetExhausted()){
        if(replanStalledLeg(from,target,false)){
          autoNoProgressSec=0;
          moveVelocity={x:0,z:0};
          return {forward:0,right:0,run:false,jump:false,dt};
        }
      }else{
        stopAutoWalkStalled(blocked?.code??'route-stalled');
        return null;
      }
    }
    if(autoNoProgressSec>=8.0&&!waitingForChunk){
      stopAutoWalkStalled(blocked?.code??'route-stalled');
      return null;
    }

    // Yield at the curb when about to step into a carriageway with an oncoming vehicle
    // inside its predicted occupancy / braking corridor, or yield briefly to moving vehicles ahead.
    // While escaping a queue, yield along the actual next leg. Probing the
    // blocked original knot repeatedly stops a clear lateral escape.
    const steeringTarget=autoBypass?.points[0]??target;
    const forwardDistance=Math.hypot(steeringTarget.x-from.x,steeringTarget.z-from.z);
    const forwardReach=Math.min(forwardDistance,2.4);
    const forwardProbe=forwardReach>.05?{x:from.x+(steeringTarget.x-from.x)*forwardReach/forwardDistance,z:from.z+(steeringTarget.z-from.z)*forwardReach/forwardDistance}:steeringTarget;
    const currentRoadSurf=nearestRoadSurface(findEntry(from.x,from.z),from.x,from.z,from.y);
    const probeRoadSurf=nearestRoadSurface(findEntry(forwardProbe.x,forwardProbe.z),forwardProbe.x,forwardProbe.z,from.y);
    const enteringCarriageway=currentRoadSurf?.role!=='carriageway'&&probeRoadSurf?.role==='carriageway';
    const predictedVehicles=typeof traffic.queryPredictedVehicleObstacles==='function'
      ?traffic.queryPredictedVehicleObstacles(forwardProbe.x,forwardProbe.z,from.y,ACTOR_BODY.radius+0.7,1.2)
      :traffic.queryVehicleObstacles(from.x,from.z,from.y,forwardReach+ACTOR_BODY.radius+0.5);
    const oncomingInBrakingCorridor=enteringCarriageway&&predictedVehicles.some(v=>v.speed>0.8&&v.minY<from.y+ACTOR_BODY.height&&v.maxY>from.y);
    const movingVehicleAhead=traffic.queryVehicleObstacles(from.x,from.z,from.y,forwardReach+ACTOR_BODY.radius+0.5)
      .some(v=>v.speed>0.25&&v.minY<from.y+ACTOR_BODY.height&&v.maxY>from.y&&
        (v.x-from.x)*(steeringTarget.x-from.x)+(v.z-from.z)*(steeringTarget.z-from.z)>0);
    if(oncomingInBrakingCorridor){
      autoVehicleYieldSec+=dt;
      if(autoVehicleYieldSec<1.0){
        moveVelocity={x:0,z:0};
        autoSteering.waits++;
        return {forward:0,right:0,run:false,jump:false,dt,stallCategory:'waiting-signal'};
      }
      if(!autoBypass){
        const detour=stoppedVehicleDetour(from,target,actors,{maxSpeed:3.2});
        if(detour){autoBypass={...detour,revision:spatialRevision,index:routeIndex};autoSteering.plans++;}
      }
    }else if(movingVehicleAhead&&bodyWalk(from,forwardProbe,{checkVehicles:true}).reason==='vehicle-collision'){
      autoVehicleYieldSec+=dt;
      if(autoVehicleYieldSec<1.0){
        moveVelocity={x:0,z:0};
        autoSteering.waits++;
        return {forward:0,right:0,run:false,jump:false,dt,stallCategory:'dynamic-congestion'};
      }
      if(!autoBypass){
        const detour=stoppedVehicleDetour(from,target,actors,{maxSpeed:3.2});
        if(detour){autoBypass={...detour,revision:spatialRevision,index:routeIndex};autoSteering.plans++;}
      }
    }else if(blocked?.code!=='vehicle-collision'){
      autoVehicleYieldSec=Math.max(0,autoVehicleYieldSec-dt*2);
    }

    if(trackedKnot!==routeIndex||distance<bestKnotDistance-.08){
      trackedKnot=routeIndex;bestKnotDistance=distance;stallTime=0;
    }else if(!waitingForChunk){
      stallTime+=dt;
      if(stallTime>=2.0&&autoStallStage<1){
        autoStallStage=1;
        const segFrom=routePoints[Math.max(0,routeIndex-1)]??from;
        const obstacleKind=(blocked?.code==='vehicle-collision'||blocked?.code==='actor-collision'||autoVehicleYieldSec>=1.2||movingVehicleAhead||actorPathBlocked(from,ahead,actors,MOVE_SPEED))?'vehicle':'static';
        recordBlockedSegment(segFrom,target,from,obstacleKind,routeIndex);
        const detour=planStallSideDetour(from,target,actors,{allowSlowVehicles:autoVehicleYieldSec>=1.2});
        if(detour){
          autoBypass={...detour,revision:spatialRevision,index:routeIndex};
          if(detour.side){autoDetourSide=detour.side;autoSide=detour.side;autoDetourSideLockUntil=autoWalkClockSec+2.5;}
          autoSteering.plans++;
        }
      }
      if(stallTime>=4.5&&autoStallStage<2){
        autoStallStage=2;
        const segFrom=routePoints[Math.max(0,routeIndex-1)]??from;
        const obstacleKind=(blocked?.code==='vehicle-collision'||blocked?.code==='actor-collision'||autoVehicleYieldSec>=1.2||movingVehicleAhead||actorPathBlocked(from,ahead,actors,MOVE_SPEED))?'vehicle':'static';
        recordBlockedSegment(segFrom,target,from,obstacleKind,routeIndex);
        const recovery=autoRecoveryAttempts<2?planLocalRouteRecovery(from,actors,pointHeight):null;
        if(recovery){
          autoRecoveryAttempts++;
          if(recovery.targetKnotIndex>routeIndex){
            routeIndex=recovery.targetKnotIndex;
            trackedKnot=routeIndex;
            bestKnotDistance=Math.hypot(routePoints[routeIndex].x-from.x,routePoints[routeIndex].z-from.z);
          }
          autoBypass={type:recovery.type,points:recovery.points,arrivalTolerance:recovery.arrivalTolerance,revision:spatialRevision,index:routeIndex};
          autoSteering.plans++;
          stallTime=2.5;
          autoStallStage=1;
        }else if(triggerAsyncRouteReplan()){
          stallTime=3.0;
          return {forward:0,right:0,run:false,jump:false,dt};
        }else if(stallTime>=5.0){
          stopAutoWalkStalled(blocked?.code??'route-stalled');
          return null;
        }
      }else if(stallTime>=5.0&&!replanInFlight){
        stopAutoWalkStalled(blocked?.code??'route-stalled');
        return null;
      }
    }
    if((!autoBypass||blocked?.code==='vehicle-collision')&&autoRetry<=0){
      // The last collision can still describe the original leg on the first escape frame.
      const next=autoBypass?.points[0];
      if(!next||bodyWalk(from,next,{checkVehicles:true}).reason==='vehicle-collision'){
        const plan=stoppedVehicleDetour(from,target,actors,{maxSpeed:autoVehicleYieldSec>=1.2?2.5:0.25});
        if(blocked?.code==='vehicle-collision'||plan)autoRetry=.3;
        if(plan){
          autoBypass={...plan,revision:spatialRevision,index:routeIndex};
          autoSteering.plans++;
        }
      }
    }
    if(autoBypass?.type==='yield-wait'){
      autoBypass.age+=dt;const other=actors.find(a=>a.id===autoBypass.actorId),dx=target.x-from.x,dz=target.z-from.z,len=Math.hypot(dx,dz)||1;
      // The oncoming person keeps their own activity and movement. Resume only
      // after they have moved away or changed to the same direction of travel.
      const cleared=!other||Math.hypot(other.x-from.x,other.z-from.z)>5||((other.vx??0)*dx+(other.vz??0)*dz)/len>.1;
      if(autoBypass.age>=.5&&cleared||autoBypass.age>=2){
        autoBypass=null;autoRetry=0;
      }
      else return {forward:0,right:0,run:false,jump:false,dt};
    }
    if(autoBypass){
      if(autoBypass.type==='follow'){autoBypass.age+=dt;if(autoBypass.age>=.18)autoBypass=null;}
    }
    if(autoBypass){
      while(autoBypass.points.length&&Math.hypot(autoBypass.points[0].x-from.x,autoBypass.points[0].z-from.z)<autoBypass.arrivalTolerance&&Math.abs(autoBypass.points[0].y-from.y)<.25)autoBypass.points.shift();
      if(!autoBypass.points.length){
        if(autoBypass.type==='yield'){autoBypass={...autoBypass,type:'yield-wait',age:0};autoSteering.yieldWaits++;return {forward:0,right:0,run:false,jump:false,dt};}
        if(autoBypass.type!=='follow')autoSteering.completed++;autoBypass=null;
      }
      else if(actorPathBlocked(from,autoBypass.points[0],actors,autoBypass.speed??MOVE_SPEED)){autoBypass=null;autoRetry=0;}
    }
    if(!autoBypass&&actorPathBlocked(from,ahead,actors,MOVE_SPEED)){
      if(autoRetry<=0){
        const began=performance.now(),plan=planActorDetour(from,target,actors,{speed:MOVE_SPEED,trace:bodyWalk,preferredSide:autoSide});autoSteering.maxPlanMs=Math.max(autoSteering.maxPlanMs,performance.now()-began);autoRetry=.3;
        if(plan){autoBypass={...plan,revision:spatialRevision,index:routeIndex};autoSide=plan.side;autoSteering.plans++;}
      }
      if(!autoBypass){
        const began=performance.now(),step=sampleActorVelocity(from,target,actors,{speed:MOVE_SPEED,trace:bodyWalk,preferredSide:autoSide});autoSteering.maxPlanMs=Math.max(autoSteering.maxPlanMs,performance.now()-began);
        if(step){autoBypass={...step,revision:spatialRevision,index:routeIndex};autoSide=step.side;autoSteering.followSteps++;}
      }
      if(!autoBypass){
        autoYieldWait+=dt;
        if(autoYieldWait>=1.5&&stallTime<8){
          const retreat=planActorRetreat(from,target,actors,{speed:MOVE_SPEED,trace:bodyWalk,preferredSide:autoSide});autoYieldWait=0;
          if(retreat){autoBypass={...retreat,revision:spatialRevision,index:routeIndex};autoSteering.retreats++;}
        }
        if(!autoBypass){autoSteering.waits++;return {forward:0,right:0,run:false,jump:false,dt};}
      }else autoYieldWait=0;
    }else if(!autoBypass)autoYieldWait=0;
    if(!autoBypass&&routeIndex>0){
      const origin=routePoints[routeIndex-1],dx=target.x-origin.x,dz=target.z-origin.z,length=Math.hypot(dx,dz);
      if(length>0){
        const station=clamp(((from.x-origin.x)*dx+(from.z-origin.z)*dz)/length,0,length);
        const pointAt=d=>({x:origin.x+dx*d/length,z:origin.z+dz*d/length});
        const closest=pointAt(station);
        const lateral=Math.hypot(from.x-closest.x,from.z-closest.z);
        if(lateral>.025){
          const closestRoadSurf=nearestRoadSurface(findEntry(closest.x,closest.z),closest.x,closest.z,from.y);
          const stayParallelSafe=currentRoadSurf?.role!=='carriageway'&&closestRoadSurf?.role==='carriageway'&&length-station>3.5&&lateral<=6.5;
          if(stayParallelSafe){
            const parallelStep=Math.min(length-station-2.0,5.0);
            if(parallelStep>=1.0){
              const targetLatScale=lateral>4.0?(3.8/lateral):1;
              const parallelPt={
                x:closest.x+(from.x-closest.x)*targetLatScale+(dx/length)*parallelStep,
                z:closest.z+(from.z-closest.z)*targetLatScale+(dz/length)*parallelStep,
              };
              const pTrace=bodyWalk(from,parallelPt,{checkVehicles:true});
              if(pTrace.allowed&&!actorPathBlocked(from,pTrace.last,actors,MOVE_SPEED)){
                autoBypass={type:'rejoin',points:[pTrace.last],arrivalTolerance:.15,revision:spatialRevision,index:routeIndex};
              }
            }
          }
          if(!autoBypass){
            const rejoinOffsets=lateral>0.5?[Math.max(4,lateral*2.5),Math.max(2.5,lateral*1.5),4,2,1,.35,0]:[1,.35,0,2,4];
            for(const offset of rejoinOffsets){
              const point=pointAt(clamp(station+offset,0,length)),trace=bodyWalk(from,point,{checkVehicles:true});
              if(!trace.allowed||actorPathBlocked(from,trace.last,actors,MOVE_SPEED))continue;
              autoBypass={type:'rejoin',points:[trace.last],arrivalTolerance:.02,revision:spatialRevision,index:routeIndex};
              break;
            }
          }
          // A crowd can block every supported return point after a bypass.
          // Keep the current supported stance until a return can be checked.
          if(!autoBypass&&!bodyWalk(from,ahead,{checkVehicles:true}).allowed){
            moveVelocity={x:0,z:0};autoSteering.waits++;
            return {forward:0,right:0,run:false,jump:false,dt};
          }
        }
      }
    }
    const p=autoBypass?.points[0]??target,dx = p.x - player.x, dz = p.z - player.z;
    player.yaw = Math.atan2(dx, -dz);
    const baseSpeed=autoBypass?.speed??AUTO_WALK_SPEED;
    const speed=resolveAutoSprintSpeed(baseSpeed,{sprintMultiplier,maxSpeed:RUN_SPEED,bypassType:autoBypass?.type??null});
    return { forward: 1, right: 0, run: sprintMultiplier > 1.01, jump: false, speed,target:{x:p.x,z:p.z},dt };
  }

  const bodySlots=[],bodies=[],localNpcBodies=[];
  function queryNpcBodies(from,to,radius){
    if(!actorSpatialGrid.enabled)return bodies;
    const hits=actorSpatialGrid.querySwept(from.x,from.z,to.x,to.z,radius,frameContext.nearActors);
    localNpcBodies.length=0;
    // Preserve the original tie order: player, registered NPCs, then bike bodies.
    localNpcBodies.push(bodies[0]);
    for(const {data:npc} of hits)localNpcBodies.push(npc.actorBody);
    for(let i=npcs.length+1;i<bodies.length;i++)localNpcBodies.push(bodies[i]);
    hits.length=0;
    return localNpcBodies;
  }
  const {refreshActorBodies,npcEnvironment,photoPose,syncNpcPose,syncNpcVisibility,syncNpcPoses,updateNpcs,presentNpcPoses}=createWorldNpc({
    playerEyeHeight:()=>playerAnchors.eyeY,
    bodySlots,bodies,npcs,player,npcId,riding,
    BIKE_BODY:{get radius(){return universalVehicle?rideBodyPoints(player,mobility.heading,mobility.vehicleKind)[1].radius:
      vehicleProfile(mobility.vehicleKind).collision.radius;},
      get height(){return universalVehicle?Math.max(vehicleSpec(mobility.vehicleKind).dimensions.height,ACTOR_HEIGHT):
        vehicleProfile(mobility.vehicleKind).collision.height;}},
    ACTOR_BODY,bikeBodyPoints:(point,heading)=>rideBodyPoints(point,heading,
      point===player?mobility.vehicleKind:point.vehicleKind),mobility,keyAt,citizenScenery,entries,findEntry,
    streetPresence,isHistoricAlley,roadStation,authoredSurface,rainShelter,citizenActivity,citizenBehavior,
    npcGlowThreshold,camera,npcCameraDirection,nearViewCone,standingSupport,visualDetails,
    dampAngle,advanceCitizenActivity,corridorFor,companionPace,citizenSpeed,
    clamp,enqueueNpcWidth,pedestrianLane,walkStep,sweepActors,acceptedActorSupport,
    bodyHeading,scenicHeading,npcWidthTasks,queryNpcBodies,
  npcState:{
    get moveVelocity(){return moveVelocity;},get spatialRevision(){return spatialRevision;},get weather(){return weather;},
    get timeMode(){return timeMode;},get photoOptions(){return photoOptions;},get clockSample(){return clockSample;},
    get facadeGlowCurrent(){return facadeGlowCurrent;},get peopleDirty(){return peopleDirty;},set peopleDirty(value){peopleDirty=value;},get photoMode(){return photoMode;},
    get activeConversation(){return activeConversation;},get renderOriginX(){return renderOriginX;},get renderOriginZ(){return renderOriginZ;},
    get captureHidesNpcs(){return captureHidesNpcs;},
    get corridorRevision(){return corridorRevision;}
  }
  });








  let presentationDt = 0;
  let forceNpcPresentation=false;
  const lastNpcViewDirection=new THREE.Vector3();
  function update(dtSeconds, input = {}, advanceClock = true, frame, present = true) {
    if (disposed || !Number.isFinite(player.x)) return;
    beginCameraRayFrame();
    const dt = clamp(Number(dtSeconds) || 0, 0, 0.1);
    clockTransition = advanceWorldClock(clock, dt, {
      clockTransition,
      advanceClock,
      clockSuspended,
      photoMode,
      frame,
      syncRealtimeClock,
      applyClockLighting,
      wrapHourFn: wrapHour,
      advanceHourFn: advanceHour,
    }).clockTransition;
    if(venues.instance){
      venueYaw+=Number(input.yawDelta)||0;
      venuePitch=clamp(venuePitch+(Number(input.pitchDelta)||0),-.85,.7);
      const forward=Number(input.forward)||0,right=Number(input.right)||0;
      const step=dt*2.6/Math.max(1,Math.hypot(forward,right));
      const sin=Math.sin(venueYaw),cos=Math.cos(venueYaw);
      const moveDelta=(forward||right)?{x:(forward*sin+right*cos)*step,z:(right*sin-forward*cos)*step}:null;
      if(moveDelta){
        venues.moveIndoor(moveDelta,ACTOR_BODY.radius);
        venueAvatarYaw=Math.atan2(moveDelta.x,-moveDelta.z);
        venueAvatarMoving=true;
      }else venueAvatarMoving=false;
      venueAvatarDt=dt;
      venues.update(dt);
      if(venues.instance?.entrance){
        const nextExitState=evaluateThresholdExit(venueThresholdState,venues.instance.entrance,venues.position,moveDelta);
        venueThresholdState={armed:nextExitState.armed};
        if(nextExitState.shouldExit&&exitVenue({explicit:true,natural:true}))return;
      }
      syncVenueCamera();
      return;
    }
    canopyFoliage?.update(dt);
    updateIndoorResidencyThrottled(typeof frame?.now === 'number' ? frame.now : performance.now());
    streetscapeKit.updateSignals(dt);
    riverBoats.update(dt);
    let command = {
      forward: Number(input.forward) || 0, right: Number(input.right) || 0,
      analog: Boolean(input.analog),
      run: Boolean(input.run), jump: Boolean(input.jump), brake:Boolean(input.brake),wheelie:Boolean(input.wheelie),
    };
    const before={x:player.x,z:player.z,y:player.groundY};
    const grounded=player.jumpOffset===0;
    stepClock+=dt;
    const wasRiding=riding();
    rideSampleMs=dt*1000;
    if(!wasRiding&&suppressJump){
      player.jumpBufferTimer = 0;
      if(!command.jump)suppressJump=false;
      command.jump=false;
    }
    const clampedDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    if(passengerView||wasRiding||suppressJump){
      player.jumpBufferTimer = 0;
    }else{
      for(const down of input.jumpEdges??[command.jump]){
        if(down&&!player.jumpWasDown)player.jumpBufferTimer=JUMP_BUFFER_SECONDS;
        player.jumpWasDown=down;
      }
      if(player.jumpOffset===0&&player.jumpBufferTimer>0){
        player.jumpVelocity=7.0;
        player.jumpBufferTimer=0;
      }else if(player.jumpBufferTimer>0){
        player.jumpBufferTimer=Math.max(0,player.jumpBufferTimer-clampedDt);
      }
    }
    player.jumpWasDown = command.jump;
    const aim=photoMode?photoAim:player;
    if(input.orbitZoom&&input.orbitZoom!==lastOrbitZoom){
      // Actor substeps can replay the same sampled wheel event.
      lastOrbitZoom=input.orbitZoom;
      if(!photoMode&&cameraMode==='third')orbitTarget=clamp(orbitTarget*Math.exp(input.orbitZoom.pixels*.002),2.2,13);
    }
    const bikeHeadingBefore=mobility.heading;
    aim.yaw += Number(input.yawDelta)||0;
    const pitchDeltaValue=Number(input.pitchDelta)||0;
    if(!photoMode&&Math.abs(pitchDeltaValue)>1e-6)manualPitchTouched=true;
    aim.pitch=clampCameraPitch(aim.pitch+pitchDeltaValue,photoMode&&photoOptions.view==='selfie');
    if(passengerView){
      moveVelocity={x:0,z:0};
      playerMade.root.position.set(player.x,player.y,player.z);
    }else if(wasRiding){
      rideBrake=command.brake||command.jump||command.forward<0||mobility.mode==='stopping';
      rideThrottle=rideBrake?0:clamp(command.forward,0,1);
      if(universalVehicle){
        updateUniversalVehicle(dt,command,frame);
      }else if(mobility.vehicleKind==='scooter'){
        if(frame===undefined||frame!==rideFrame){rideFrame=frame;rideFrameTime=0;}
        const allowed=Math.min(dt,Math.max(0,MAX_FRAME_DT-rideFrameTime));
        rideFrameTime+=allowed;
        scooterTime+=allowed;
        const steps=Math.floor((scooterTime+1e-10)/FIXED_PHYSICS_STEP);
        const simulated=steps*FIXED_PHYSICS_STEP;
        scooterTime=Math.max(0,scooterTime-simulated);
        rideSampleMs=simulated*1000;
        if(steps){
          scooterVisualDt+=simulated;
          updateBike(simulated,command);
          if(frame===undefined)syncScooterVisual();
        }
      }else for(let remaining=dt;remaining>1e-8&&riding();remaining-=MAX_FRAME_DT){
        updateBike(Math.min(remaining,MAX_FRAME_DT),command);
      }
      playerMade.root.position.set(player.x,player.y,player.z);
      if(riding()){
        player.yaw+=mobility.heading-bikeHeadingBefore;
        playerMade.root.rotation.y=bodyHeading(Math.sin(mobility.heading),-Math.cos(mobility.heading));
        ridePose(dt);
      }
      requestNeighborhood(Math.sin(mobility.heading),-Math.cos(mobility.heading));
    }else{
    const jumpBlocked=(x,z,y)=>buildingsAt(x,z,y)?'building-collision':
      furnitureAt(x,z,y)?'street-furniture':null;
    const hasManualMoveInput=Math.abs(command.forward)>1e-4||Math.abs(command.right)>1e-4;
    if(autoWalk&&hasManualMoveInput)setAutoWalk(false);
    const autoSprintMult=Number.isFinite(input.sprintMultiplier)&&input.sprintMultiplier>1
      ?input.sprintMultiplier
      :(command.run?RUN_SPEED/MOVE_SPEED:1);
    const wasAuto=autoWalk,auto = autoDirection(dt, autoSprintMult);
    if(wasAuto&&!autoWalk&&blocked)moveVelocity={x:0,z:0};
    if (auto) command = auto;
    const moveDt = command.dt ?? dt;
    const forwardX = Math.sin(player.yaw), forwardZ = -Math.cos(player.yaw);
    const rightX = Math.cos(player.yaw), rightZ = Math.sin(player.yaw);
    let vx = forwardX * command.forward + rightX * command.right;
    let vz = forwardZ * command.forward + rightZ * command.right;
    const length = Math.hypot(vx, vz);
    if(length>0){vx/=length;vz/=length;}
    const walkBoost=Number.isFinite(input.walkSpeedBoost)?Math.max(0,input.walkSpeedBoost):0;
    const speed=auto?command.speed??AUTO_WALK_SPEED:command.run?
      RUN_SPEED*(command.analog?Math.min(1,length):1):
      Math.min(RUN_SPEED,(command.analog?analogMoveSpeed(length):WALK_SPEED)*(1+walkBoost));
    moveVelocity=auto&&command.target?arriveVelocity(moveVelocity,{x:command.target.x-player.x,z:command.target.z-player.z},moveDt,speed):dampVelocity(moveVelocity,{x:vx*speed,z:vz*speed},moveDt);
    let nx=player.x+moveVelocity.x*moveDt,nz=player.z+moveVelocity.z*moveDt;
    let moving=Math.hypot(moveVelocity.x,moveVelocity.z)>.01;
    if (moving) {
      const previousBlock=blocked;
      blocked = null;
      // Check the travelled segment as well as its endpoint: a fast frame must
      // not skip a thin rail or column. Keep each probe below 14 cm.
      let nextY;
      refreshActorBodies();
      const jumpAllowed = player.jumpOffset > 0 || command.jump;
      const moveIssue=(x,z)=>{
        let issue=null;
        const walk=traceWalk({x:player.x,y:player.groundY,z:player.z},{x,z},{probeStep:(from,to)=>{
          const result=supportedWalkStep(from,to,{jump:jumpAllowed,loadMissing:true});issue=result.issue;return result;
        }});
        if(!walk.allowed)return issue??{code:walk.reason,message:'前方通道暂不可通行。'};
        const from={x:player.x,y:player.y,z:player.z},to={x,y:walk.last.y+player.jumpOffset,z};
        const airCollision=player.jumpOffset>0&&jumpBlocked(x,z,to.y);
        if(airCollision)return {code:airCollision,airY:to.y};
        const actors=queryNpcBodies(from,to,2*ACTOR_BODY.radius+ACTOR_BODY.gap);
        const actor=sweepActors(from,to,actors,'player');
        if(actor)return{code:'actor-collision',actorId:actor.id};
        nextY=walk.last.y;return null;
      };
      let issue = moveIssue(nx, nz);
      if(issue&&auto&&['street-furniture','incomplete-body-support'].includes(issue.code)){
        for(const fraction of [.5,.25]){
          const x=player.x+(nx-player.x)*fraction,z=player.z+(nz-player.z)*fraction;
          if(Math.hypot(x-player.x,z-player.z)<=.002||moveIssue(x,z))continue;
          nx=x;nz=z;moveVelocity={x:(nx-player.x)/moveDt,z:(nz-player.z)/moveDt};issue=null;
          break;
        }
      }
      // Keep tangential motion along a wall, railing, pillar or actor, with the same collision
      // predicate checking each candidate. Steps, ledges, water and missing data never slide,
      // and head-on pushes stop cleanly without sideways drift.
      let residualSlideVelocity = null;
      if(issue&&!auto&&WALL_SLIDE_ALLOWED_CODES.has(issue.code)){
        const radius=ACTOR_BODY.radius,feet=issue.airY??player.groundY;
        let clearance=null;
        for(const entry of supportOwners(nx,nz,radius)){
          if(issue.code==='building-collision'){
            const hit=entry.buildings.find(b=>hitsBuilding(b,nx,nz,feet,ACTOR_BODY));
            if(hit){clearance=(x,z)=>regionClearance(hit,x,z);break;}
          }else if(issue.code==='street-furniture'){
            const hit=entry.furnitureIndex?.query(nx-radius,nz-radius,nx+radius,nz+radius)
              .find(b=>hitsFurniture({furniture:[b]},nx,nz,feet,ACTOR_BODY));
            if(hit){clearance=(x,z)=>footprintClearance(hit,x,z);break;}
          }
        }
        if(issue.actorId){
          const actor=bodies.find(a=>a.id===issue.actorId);
          if(actor)clearance=(x,z)=>Math.hypot(x-actor.x,z-actor.z);
        }
        const slide=resolveWallSlideStep({
          x:player.x,z:player.z,nx,nz,moveDt,issueCode:issue.code,clearance,moveIssue,
        });
        if(slide.slid){
          nx=slide.x;nz=slide.z;moveVelocity={x:slide.vx,z:slide.vz};issue=null;
        }else if(slide.reason==='blocked'&&(Math.abs(slide.vx)>1e-6||Math.abs(slide.vz)>1e-6)){
          residualSlideVelocity={x:slide.vx,z:slide.vz};
        }
      }
      if (issue) {
        moveVelocity=residualSlideVelocity??{x:0,z:0};moving=false;blocked=issue;
        if(['chunk-unavailable','missing-chunk','outside-bounds','missing-terrain'].includes(issue.code)&&
          (previousBlock?.code!==issue.code||previousBlock.key!==issue.key))emitNotice(issue.message,issue);
      }
      else {
        const from = {x:player.x,z:player.z};
        player.distanceWalked += Math.hypot(nx - player.x, nz - player.z);
        player.x = nx; player.z = nz; player.groundY = nextY;
        player.groundSampledHit = Number.isFinite(nextY);
        player.safe = { x: player.x, y: player.groundY, z: player.z };
        onWalkStep?.(from,{x:nx,z:nz},{questPassageSpaceId:questPassageSpaceId(),distanceWalked:player.distanceWalked});
      }
    }
    const prevJumpOffset = player.jumpOffset;
    if (dt>0 && (player.jumpVelocity !== 0 || prevJumpOffset > 0)) {
      const riseGravity=15.5, fallGravity=22.0;
      const v=player.jumpVelocity;
      // Split at the apex, including a frame that starts exactly at zero velocity.
      const rise=Math.min(dt,Math.max(0,v)/riseGravity);
      let peak=prevJumpOffset+rise*(v-.5*riseGravity*rise);
      let fall=dt-rise;
      if(rise>0&&jumpBlocked(player.x,player.z,player.groundY+peak)){
        let lo=prevJumpOffset,hi=peak;
        for(let i=0;i<12;i++){
          const mid=(lo+hi)/2;
          if(jumpBlocked(player.x,player.z,player.groundY+mid))hi=mid;
          else lo=mid;
        }
        peak=lo;
        fall=dt-(v-Math.sqrt(Math.max(0,v*v-2*riseGravity*(peak-prevJumpOffset))))/riseGravity;
      }
      const apexVelocity=fall>0?Math.min(v,0):v-riseGravity*rise;
      player.jumpOffset=Math.max(0,peak+fall*(apexVelocity-.5*fallGravity*fall));
      player.jumpVelocity=player.jumpOffset>0?apexVelocity-fallGravity*fall:0;
    }
    const justLanded = prevJumpOffset > 0 && player.jumpOffset === 0;
    player.landingTime=justLanded ? .14 : player.jumpOffset>0?0:Math.max(0,player.landingTime-dt);
    if (justLanded || (player.jumpOffset > 0 && !moving)) {
      const support = standingSupport({ x: player.x, y: player.groundY, z: player.z }, { maxVertical: 0.9, maxStep: 0.9 });
      if (support && Number.isFinite(support.y)) {
        player.groundY = support.y;
        player.groundSampledHit = true;
        player.safe = { x: player.x, y: player.groundY, z: player.z };
      }
    }
    player.y = player.groundY + player.jumpOffset;
    playerMade.root.position.set(player.x, player.y, player.z);
    if(moving)playerMade.root.rotation.y=dampAngle(playerMade.root.rotation.y,bodyHeading(moveVelocity.x,moveVelocity.z),dt,14);
    if(walkThroughStaticDoor(before,dt))return;
    const distanceMoved=Math.hypot(player.x-before.x,player.z-before.z);
    const gaitSpeed=moveDt>0?distanceMoved/moveDt:0;
    walkPhase=(walkPhase+playerMade.advanceGait(distanceMoved,gaitSpeed,command.run))%(2*Math.PI);
    idlePhase+=dt*2;
    updateStreetPlay(dt,command);
    const seated=streetSeated();
    if(seated)poseStreetSeat();
    playerMade.pose({mode:photoMode?photoPose():seated?'seated':player.jumpOffset>0?'jump':gaitSpeed>.01?'walk':'idle',phase:photoMode?performance.now()/1000:walkPhase,
      verticalVelocity:player.jumpVelocity,jumpHeight:player.jumpOffset,landing:Math.sin(Math.PI*player.landingTime/.14),
      speed:gaitSpeed,run:command.run,polish:!photoMode&&cameraMode==='third',idlePhase,dt});
    if(activeSocialEmote){
      activeSocialEmote.elapsedS+=Math.max(0,Number.isFinite(dt)?dt:0);
      if(!activeSocialEmote.emote.loop&&activeSocialEmote.elapsedS>=activeSocialEmote.emote.durationS){
        activeSocialEmote=null;
      }else{
        const emoteActivity=riding()?'driving':fishingCast?'fishing':seated?'seated':null;
        const blendIn=Math.min(1,Math.max(0.25,activeSocialEmote.elapsedS/0.16));
        const emotePose=sampleEmotePose(activeSocialEmote.id,activeSocialEmote.elapsedS,{
          base:readPlayerEmoteBasePose(),
          activity:emoteActivity,
          moving:gaitSpeed>.01,
          reducedMotion:isWave6ReducedMotion(),
          blendIn,
          lookTarget:activeSocialEmote.lookTarget,
        });
        applyEmotePose(playerMade,emotePose);
        activeSocialEmote.face=sampleFaceFrame(activeSocialEmote.id,activeSocialEmote.elapsedS,activeSocialEmote.seed);
      }
    }
    playerMade.setFaceExpression?.(activeSocialEmote?.face??null);
    playerMade.updateFace?.(stepClock);

    const hasDirection=vx!==0||vz!==0;
    const fx = hasDirection?vx:Math.sin(player.yaw), fz = hasDirection?vz:-Math.cos(player.yaw);
    requestNeighborhood(fx, fz);
    }
    if(wasRiding)updateStreetPlay(dt,command);
    if(!streetPresence||photoMode||wasRiding||riding()||!grounded||player.jumpOffset!==0)stride.reset();
    else stride.advance(Math.hypot(player.x-before.x,player.z-before.z),dt,(foot,fraction)=>{
      const position={x:THREE.MathUtils.lerp(before.x,player.x,fraction),
        y:THREE.MathUtils.lerp(before.y,player.groundY,fraction),z:THREE.MathUtils.lerp(before.z,player.z,fraction)};
      const ground=strideGround(position);
      const step={sequence:++stepSequence,at:stepClock,foot,material:ground.material,
        wet:weather==='rain'&&ground.shelter==='outdoor',enclosure:ground.enclosure};
      footsteps.push(step);
      if(footsteps.length>4)footsteps.shift();
      onFootstep?.(step);
    });
    const current = findEntry(player.x, player.z); if (current) current.lastUsed = performance.now();
    if (facadeGlowDuration > 0 && facadeGlowCurrent !== facadeGlowTarget) {
      facadeGlowElapsed += dt;
      const t = Math.min(1, facadeGlowElapsed / facadeGlowDuration);
      facadeGlowCurrent = facadeGlowFrom + (facadeGlowTarget - facadeGlowFrom) * (t * t * (3 - 2 * t));
      if (t >= 1) { facadeGlowCurrent = facadeGlowTarget; facadeGlowDuration = 0; }
      cityBuildingKit?.setNightGlow?.(facadeGlowCurrent);
    }
    rebaseIfNeeded();
    updateNpcs(dt,false,frame,false);
    // NPC collision updates already maintain these positions. Traffic copies
    // the positions immediately and does not need the actors' velocities.
    traffic.update(dt,{yieldActors:bodies});
    presentationDt += dt;
    forceNpcPresentation ||= input.forceImmediate===true;
    if(present){
      if(passengerView)updateTaxiCamera(presentationDt);
      else updateCamera(presentationDt,false);
      camera.getWorldDirection(npcCameraDirection);
      const cameraCut=lastNpcViewDirection.dot(npcCameraDirection)<Math.cos(Math.PI/12);
      lastNpcViewDirection.copy(npcCameraDirection);
      presentNpcPoses(presentationDt,forceNpcPresentation||cameraCut);
      forceNpcPresentation=false;
    }
    // Ripples can be spawned by a single simulation step, so age them per step.
    cityWater.advance(dt);
    g4ElapsedSec += Math.max(0, Number.isFinite(dt) ? dt : 0);
    syncG4Environment(dt);
    updateExpansionBridges(dt);
    if(present){
      cityWeather.advance(presentationDt);
      cityClouds.update(presentationDt,player.x,player.z,renderOriginX,renderOriginZ,player.groundY);
      updateWave6Systems(presentationDt);
      presentationDt=0;
    }
    evictChunks();
    updateManualProgress(performance.now());
    if(present)notifyState();
    if (performance.now() - lastNpcRefresh > 1200) {
      lastNpcRefresh = performance.now();
      for (let i = npcs.length - 1; i >= 0; i--) if (Math.hypot(npcs[i].root.position.x - player.x, npcs[i].root.position.z - player.z) > 300) {
        parkNpc(i);
      }
      // Loading completion order must not let distant chunks consume every
      // pedestrian slot before the player's actual place gets its crowd.
      const candidates=frameContext.candidates;
      candidates.length=0;
      for(const entry of entries.values()){
        if(Math.hypot(entry.originX+size/2-player.x,entry.originZ+size/2-player.z)<size*1.5)candidates.push(entry);
      }
      candidates.sort((a,b)=>Number(b.key===current?.key)-Number(a.key===current?.key)||Math.hypot(a.originX+size/2-player.x,a.originZ+size/2-player.z)-Math.hypot(b.originX+size/2-player.x,b.originZ+size/2-player.z));
      for(const entry of candidates)spawnNpcs(entry);
      candidates.length=0;
    }
  }

  let photoAspect = 16/9;
  function resize() {
    if(photoMode){const vw=win.innerWidth,vh=win.innerHeight,w=Math.min(vw,vh*photoAspect),h=w/photoAspect;Object.assign(canvas.style,{width:w+'px',height:h+'px',left:(vw-w)/2+'px',top:(vh-h)/2+'px'});}else{Object.assign(canvas.style,{width:'',height:'',left:'',top:''});}
    const rect = canvas.getBoundingClientRect?.();
    const width = Math.max(1, Math.round(rect?.width || canvas.clientWidth || canvas.width || 1));
    const height = Math.max(1, Math.round(rect?.height || canvas.clientHeight || canvas.height || 1));
    appliedMobileDprCap=memoryGovernor?.getSnapshot().maxDpr;
    const minDpr=resolveMobileMinDpr(mobileProfile);
    const nextRatio=memoryGovernor
      ?Math.min(Math.max(1,win.devicePixelRatio||1),appliedMobileDprCap,
        Math.max(minDpr,Math.sqrt(mobileProfile.maxPixels/(width*height))))
      :Math.min(win.devicePixelRatio||1,QUALITY_PRESETS[qualityMode].maxDpr);
    if(pixelRatio!==nextRatio){
      pixelRatio=nextRatio;
      renderer.setPixelRatio(pixelRatio);
    }
    renderer.setSize(width, height, false);selectiveBloom.resize();
    g4ContactShadows.resize(Math.max(1, Math.round(width * pixelRatio)), Math.max(1, Math.round(height * pixelRatio)));
    if (g4TaaTiltShift.wantsMsaaDisabled() || g4TaaTiltShift.evidence().tiltShiftEnabled) {
      // Keep both axes from one source and discard any stale render-pass dimensions.
      const validSize = () => Number.isFinite(g4DrawSize.x) && g4DrawSize.x > 0
        && Number.isFinite(g4DrawSize.y) && g4DrawSize.y > 0;
      g4DrawSize.set(0, 0);
      if (typeof renderer.getDrawingBufferSize === 'function') renderer.getDrawingBufferSize(g4DrawSize);
      if (!validSize() && typeof renderer.getSize === 'function') renderer.getSize(g4DrawSize.set(0, 0));
      if (!validSize()) g4DrawSize.set(renderer.domElement?.width, renderer.domElement?.height);
      if (!validSize()) g4DrawSize.set(width * pixelRatio, height * pixelRatio);
      const pixels = value => Number.isFinite(value) ? Math.max(1, Math.round(value)) : 1;
      g4TaaTiltShift.resize(pixels(g4DrawSize.x), pixels(g4DrawSize.y));
    }
    camera.aspect = width / height; camera.updateProjectionMatrix();
    if(!manualPitchTouched&&!photoMode&&!passengerView&&!welcomePreview&&camera.aspect<0.75){
      const portraitPitch=resolvePortraitInitialPitch(camera,{basePitch:player.pitch,orbitMeters:orbitDistance,eyeHeight:playerAnchors.eyeY,targetHeight:playerAnchors.shoulderY});
      if(portraitPitch.adjusted)player.pitch=portraitPitch.pitch;
    }
    venueCamera.aspect=camera.aspect;
    venueCamera.updateProjectionMatrix();
    if (welcomePreview && typeof applyWelcomeDirectorCamera === 'function') applyWelcomeDirectorCamera();
  }

  function syncShadowUpdate(force = false) {
    syncShadowPolicy();
    if (!renderer.shadowMap.enabled) return;
    const preset = QUALITY_PRESETS[qualityMode];
    const farUpdated = cascades.syncFar(shadowPageVersion);
    if (farUpdated) renderer.shadowMap.needsUpdate=true;
    const movingNow = (moveVelocity.x * moveVelocity.x + moveVelocity.z * moveVelocity.z) >= 0.04;
    const mustInitNearShadow = Boolean(shadowDirty && !sun.shadow.map);
    if ((force || !farUpdated || mustInitNearShadow) && shadowMode==='full'&&shouldRefreshShadow({force:force||mustInitNearShadow,dirty:shadowDirty,interval:preset.shadowIntervalMs,
      now:performance.now(),sun,eye:camera.position,castersChanged:movingNow?false:npcShadowDirty})) {
      sun.shadow.needsUpdate = true;
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = false;
      npcShadowDirty = false;
    }
  }
  function syncWeatherFog() {
    if (scene.fog?.isFog) {
      const range=resolveSceneFogRange({tier:qualityMode,weather,hour:clockSample?.hour??clock.hour});
      scene.fog.near=range.near;
      scene.fog.far=range.far;
    }
    syncChunkVisibility();
  }
  function syncShadowPolicy() {
    const qualityShadows=Boolean(QUALITY_PRESETS[qualityMode].shadows);
    const rawMode=!qualityShadows?'off':
      clockSample?.weather===weather?clockSample.shadowMode:cityShadowMode(timeMode,weather);
    const next=qualityShadows&&rawMode==='off'?'muted':rawMode;
    if (next===shadowMode) return;
    shadowMode=next;
    const enabled=cascades.setMode(next);
    renderer.shadowMap.enabled=enabled;
    if (!enabled||next==='muted') renderer.shadowMap.needsUpdate=false;
    shadowDirty=next!=='muted';
  }
  function setWeather(mode) {
    if (disposed || !isWeatherMode(mode) || mode === weather) return;
    weather = mode;
    syncShadowPolicy();
    if (clockSample) applyClockLighting();
    else {
      lighting.setTime(timeMode, weather);
      cityWater.setTime(timeMode, weather);
      cityClouds.setTime(timeMode, weather);
    }
    syncNightCraftLighting(true);
    refreshWeather();
    syncNpcPoses();notifyState(true);
  }
  function refreshWeather() {
    cameraShelter = 'outdoor';
    playerUnderBridge = false;
    cityWeather.setWeather(weather);
    riverBoats.setWeather(weather);
    syncWeatherFog();
    syncWeatherShelter(true);
    cityWeather.syncFrame(camera, renderOriginX, renderOriginZ, cameraShelter);
  }
  function syncG4ProfileAndQuality() {
    if (disposed) return;
    if (wasWelcomePreview && !welcomePreview) {
      wasWelcomePreview = false;
      governorWarmupUntilMs = performance.now() + 3500;
      lastGovernorFrame = undefined;
      if (!welcomeShadersReady) warmSceneMaterialsParallel();
    } else if (welcomePreview) {
      wasWelcomePreview = true;
    }
    const gen = ++g4SyncGen;
    const cfg = activeArtProfileConfig();
    const isGen4 = cfg.profileId === NEXT_GEN4_PROFILE_ID;
    const slots = cfg.nextGenSlots ?? {};
    const tier = qualityMode;
    gtao.setConfig({ profileId: cfg.profileId, contactBoost: 0.25 });

    // 1) G4-a Simplified GI (afterScene)
    const giSlot = slots.g4a_simplifiedGI ?? {};
    const giEnabled = Boolean(isGen4 && giSlot.active && g4Toggles.g4aSimplifiedGI);
    g4SimplifiedGI.setQuality(tier);
    g4SimplifiedGI.setConfig({
      enabled: giEnabled,
      bounces: giSlot.bounces ?? 1,
      probeSpacingMeters: giSlot.probeSpacingMeters ?? 12,
      skyBounceWeight: giSlot.skyBounceWeight ?? 0.34,
      temporalBlend: giSlot.temporalBlend ?? 0.88,
      compositeMode: 1,
    });

    // 2) G4-b Volumetric Atmosphere (afterScene)
    const volSlot = slots.g4b_volumetricAtmosphere ?? {};
    const volEnabled = Boolean(isGen4 && volSlot.active && g4Toggles.g4bVolumetricAtmosphere);
    g4VolumetricAtmosphere.setQuality(tier);
    g4VolumetricAtmosphere.setConfig({
      enabled: volEnabled,
      raymarchSteps: volSlot.raymarchSteps ?? 24,
      scatterAnisotropy: volSlot.scatterAnisotropy ?? 0.62,
      riverMistHeightMeters: volSlot.riverMistHeightMeters ?? 28,
      aerialPerspectiveStrength: volSlot.aerialPerspectiveStrength ?? 0.38,
      aerialStartMeters: volSlot.aerialStartMeters ?? 250,
    });

    // 3) D3 Cloud Shadows (afterScene)
    const cloudEnabled = Boolean(isGen4 && (tier === 'ultra' || tier === 'high') && g4Toggles.volumetricCloudShadows);
    g4CloudShadows.setQuality(tier);
    g4CloudShadows.setConfig({ enabled: cloudEnabled });

    // 3b) G4-g Contact Shadows (afterScene; allocated only when active)
    const csSlot = slots.g4g_contactShadows ?? {};
    const contactShadowsEnabled = Boolean(isGen4 && csSlot.active);
    g4ContactShadows.setQuality(tier);
    g4ContactShadows.setConfig({
      enabled: contactShadowsEnabled,
      ...(contactShadowsEnabled && csSlot.steps != null ? { steps: csSlot.steps } : {}),
      ...(contactShadowsEnabled && csSlot.scale != null ? { scale: csSlot.scale } : {}),
    });

    // 4) G4-c TAA & Tilt-Shift (beforeComposite)
    const taaSlot = slots.g4c_taaTiltShift ?? {};
    const taaEnabled = Boolean(isGen4 && taaSlot.active && g4Toggles.g4cTaa);
    const tiltShiftEnabled = Boolean(isGen4 && taaSlot.active && g4Toggles.tiltShiftDof);
    g4TaaTiltShift.setQuality(tier);
    g4TaaTiltShift.setConfig({
      taaEnabled,
      tiltShiftEnabled,
      historyClampGamma: taaSlot.historyClampGamma ?? 1.25,
      focusDistanceMeters: g4TiltShift.focusDistanceMeters,
      apertureFStop: g4TiltShift.apertureFStop,
      tiltShiftBlurPx: g4TiltShift.tiltShiftBlurPx,
      sharpenStrength: (tier === 'high' || tier === 'ultra')
        ? Math.max(0.35, Number(taaSlot.sharpenStrength) || 0)
        : (taaSlot.sharpenStrength ?? 0),
      tiltShiftMode: taaSlot.tiltShiftMode ?? 'photo-only',
      photoMode: Boolean(photoMode),
    });
    selectiveBloom.setTaaActive(g4TaaTiltShift.wantsMsaaDisabled());

    // 5) D1 Xiangjiang Water Micro-Detail (lazy dynamic import so welcome/route-b/legacy = 0 DC, 0 bytes)
    const waterActive = Boolean(!welcomePreview && isGen4 && tier !== 'low' && g4Toggles.xiangjiangMicroDetail);
    if (waterActive) {
      if (!g4WaterMicroDetail) {
        const loadWaterMod = g4WaterMicroDetailLoading ?? (
          g4WaterMicroDetailLoading = import('./g4-water-micro-detail.mjs').catch(() => null)
        );
        void loadWaterMod.then((mod) => {
          if (g4WaterMicroDetailLoading === loadWaterMod) g4WaterMicroDetailLoading = null;
          if (!mod || disposed || welcomePreview || gen !== g4SyncGen || g4WaterMicroDetail) return;
          const liveCfg = activeArtProfileConfig();
          const liveIsGen4 = liveCfg.profileId === NEXT_GEN4_PROFILE_ID;
          const liveTier = qualityMode;
          if (!liveIsGen4 || liveTier === 'low' || !g4Toggles.xiangjiangMicroDetail) return;
          g4WaterMicroDetail = mod.createG4WaterMicroDetail({ quality: liveTier });
          g4WaterMicroDetail.attach(worldRoot);
          g4WaterMicroRoot = worldRoot.getObjectByName('g4-water-micro-detail');
          sceneMountRevision++;
        });
      } else {
        g4WaterMicroDetail.setQuality(tier);
      }
    } else if (g4WaterMicroDetail) {
      g4WaterMicroDetail.dispose();
      g4WaterMicroDetail = null;
      g4WaterMicroRoot = null;
    }

    // 6) D2 City Life Micro-Detail (lazy dynamic import so welcome/route-b/legacy = 0 DC, 0 bytes)
    const cityLifeActive = Boolean(!welcomePreview && isGen4 && tier !== 'low');
    if (cityLifeActive) {
      if (!g4CityLifeMicro) {
        const loadCityLifeMod = g4CityLifeMicroLoading ?? (
          g4CityLifeMicroLoading = import('./g4-city-life-micro.mjs').catch(() => null)
        );
        void loadCityLifeMod.then((mod) => {
          if (g4CityLifeMicroLoading === loadCityLifeMod) g4CityLifeMicroLoading = null;
          if (!mod || disposed || welcomePreview || gen !== g4SyncGen || g4CityLifeMicro) return;
          const liveCfg = activeArtProfileConfig();
          const liveIsGen4 = liveCfg.profileId === NEXT_GEN4_PROFILE_ID;
          const liveTier = qualityMode;
          if (!liveIsGen4 || liveTier === 'low') return;
          g4CityLifeMicro = mod.createG4CityLifeMicro({ quality: liveTier });
          g4CityLifeMicro.attach(worldRoot);
          sceneMountRevision++;
        });
      } else {
        g4CityLifeMicro.setQuality(tier);
      }
    } else if (g4CityLifeMicro) {
      g4CityLifeMicro.dispose();
      g4CityLifeMicro = null;
    }

    // 7) Wave 7A aesthetic levers: grain / water glint / voxel edge / canopy / clouds
    const grainSlot = slots.g4d_materialGrain ?? {};
    const grainActive = Boolean(isGen4 && grainSlot.active);
    materialGrain.setAmplitude(grainActive ? (grainSlot.amplitude ?? 0) : 0);
    const glintSlot = slots.g4e_waterGlint ?? {};
    const glintActive = Boolean(isGen4 && glintSlot.active);
    waterGlintHandle.configure({ quality: tier });
    waterGlintHandle.setEnabled(glintActive);
    if (voxelEdgePatch) {
      const edgeSlot = slots.g4h_voxelEdgeRange ?? {};
      const edgeMode = isGen4 && edgeSlot.active && ['subtle','crisp','crisp-far'].includes(edgeSlot.mode) ? edgeSlot.mode : 'subtle';
      voxelEdgePatch.setStrengthMode(edgeMode);
      if (isGen4 && edgeSlot.active && Number.isFinite(edgeSlot.fadeEndMeters)) voxelEdgePatch.setFadeEnd(edgeSlot.fadeEndMeters);
    }
    canopyFoliage?.setShadeContrast?.(isGen4 ? 0.55 : 0);
    cityClouds.setCloudShadeContrast(isGen4 ? 0.85 : 0);
  }
  function syncG4Environment(dt = 0) {
    if (disposed || activeArtProfileConfig().profileId !== NEXT_GEN4_PROFILE_ID) return;
    g4SunDir.subVectors(sun.position, sun.target.position);
    if (g4SunDir.lengthSq() < 1e-6) g4SunDir.set(-180, 280, 120);
    g4SunDir.normalize();
    const atmo = atmosphereController.syncFrame({
      hour: Number.isFinite(clockSample?.hour) ? clockSample.hour : clock.hour,
      timeMode, weather,
      cameraPos: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      sunDir: { x: g4SunDir.x, y: g4SunDir.y, z: g4SunDir.z },
      originX: renderOriginX, originZ: renderOriginZ, dt,
      interior: Boolean(venues.instance) || cameraShelter === 'interior',
      quality: qualityMode,
    });
    const { hour, isNight, isRain, isRainNight, mistDensity, nearWater, sunElevationDeg, sunAzimuthDeg, worldCameraPos } = atmo;
    g4SunView.copy(g4SunDir).transformDirection(camera.matrixWorldInverse);
    g4ContactShadows.setConfig({ sunDirView: g4SunView, sunElevationDeg, hour, isNight });
    materialGrain.setSun(g4SunDir);
    waterGlintHandle.setSun(g4SunDir, sun.color, sun.intensity);
    waterGlintHandle.setWeather(weather);
    waterGlintHandle.setTime(g4ElapsedSec);
    canopyFoliage?.setSunDirection?.(g4SunDir);
    cityClouds.setSunDir(g4SunDir);
    g4VolumetricAtmosphere.setSunAndWeather({
      sunDir: g4SunDir, color: sun.color, mistDensity, isRainNight, weather, aerialStartMeters: 250,
    });
    g4CloudShadows.setEnvironment({
      time: timeMode, weather, hour, rainWeight: isRain ? 1 : 0, nightWeight: isNight ? 1 : 0,
      sunElevationDeg, sunAzimuthDeg,
      cloudRingCenter: cloudRingScratch.set(player.x - renderOriginX, player.z - renderOriginZ),
      cloudDriftAngle: cityClouds.mesh.rotation.y,
    });
    g4CloudShadows.setTime(g4ElapsedSec);
    if (g4WaterMicroDetail) {
      if (g4WaterMicroRoot) g4WaterMicroRoot.visible = nearWater;
      g4WaterMicroDetail.update(dt, {
        time: g4ElapsedSec, isRainNight, isNight, rainIntensity: isRain ? 1.0 : 0,
        cameraPos: worldCameraPos, qualityTier: qualityMode,
      });
    }
    if (g4CityLifeMicro) {
      g4CityLifeMicro.update(g4ElapsedSec, {
        timeOfDay: timeMode, weather, hour, interior: atmo.interior,
        originX: renderOriginX, originZ: renderOriginZ, reducedMotion: Boolean(visualDetails.reducedMotion),
      });
    }
  }
  const g4CinemaHud = (() => {
    let realHud = null;
    let loadPromise = null;
    let mountParent = null;
    let hudDisposed = false;
    let cinemaHudDesiredVisible = null;
    let pendingProfile = activeArtProfileConfig().profileId;
    let pendingQuality = qualityMode;
    let pendingToggles = { ...g4Toggles };
    const keyTarget = canvas.ownerDocument?.defaultView ?? win ?? null;
    function applyHudVisibility(hud, visible) {
      if (!hud) return;
      if (typeof hud.setVisible === 'function') hud.setVisible(visible);
      else if (visible) hud.show?.();
      else hud.hide?.();
    }
    function ensureLoaded() {
      if (hudDisposed || disposed) return Promise.resolve(null);
      if (realHud) {
        if (cinemaHudDesiredVisible !== null) applyHudVisibility(realHud, cinemaHudDesiredVisible);
        return Promise.resolve(realHud);
      }
      if (!loadPromise) {
        loadPromise = import('./g4-cinema-hud.mjs').then((mod) => {
          loadPromise = null;
          if (hudDisposed || disposed || typeof mod?.createG4CinemaHud !== 'function') return null;
          realHud = mod.createG4CinemaHud({
            hotkey: 'F8',
            initialArtProfile: pendingProfile,
            initialQualityTier: pendingQuality,
            initialToggles: pendingToggles,
            initialTiltShift: g4TiltShift,
            document: canvas.ownerDocument ?? null,
            keyTarget,
            onArtProfileChange(profileId) {
              if (syncingG4Hud || disposed) return;
              setArtProfile(profileId);
            },
            onQualityTierChange(tier) {
              if (syncingG4Hud || disposed) return;
              setQuality(tier);
            },
            onToggleChange(key, enabled) {
              if (syncingG4Hud || disposed) return;
              if (Object.hasOwn(g4Toggles, key)) {
                g4Toggles[key] = Boolean(enabled);
                syncG4ProfileAndQuality();
              }
            },
            onTiltShiftChange(nextTiltShift) {
              if (syncingG4Hud || disposed) return;
              Object.assign(g4TiltShift, nextTiltShift);
              g4TaaTiltShift.setConfig({
                focusDistanceMeters: g4TiltShift.focusDistanceMeters,
                apertureFStop: g4TiltShift.apertureFStop,
                tiltShiftBlurPx: g4TiltShift.tiltShiftBlurPx,
              });
            },
          });
          if (mountParent) realHud.mount(mountParent);
          if (cinemaHudDesiredVisible !== null) applyHudVisibility(realHud, cinemaHudDesiredVisible);
          return realHud;
        }).catch(() => { loadPromise = null; return null; });
      }
      return loadPromise;
    }
    const onLazyHotkey = (e) => {
      if (hudDisposed || disposed || realHud) return;
      if (e?.key === 'F8') {
        e.preventDefault?.();
        cinemaHudDesiredVisible = !(cinemaHudDesiredVisible ?? false);
        if (cinemaHudDesiredVisible) void ensureLoaded();
      }
    };
    keyTarget?.addEventListener?.('keydown', onLazyHotkey);
    return {
      mount(parent) { mountParent = parent; realHud?.mount?.(parent); },
      isVisible() { return Boolean(realHud?.isVisible?.()); },
      setVisible(v) {
        cinemaHudDesiredVisible = Boolean(v);
        if (realHud) applyHudVisibility(realHud, cinemaHudDesiredVisible);
        else if (cinemaHudDesiredVisible) void ensureLoaded();
      },
      toggle() {
        if (realHud) {
          realHud.toggle?.();
          cinemaHudDesiredVisible = Boolean(realHud.isVisible?.());
        } else {
          cinemaHudDesiredVisible = !(cinemaHudDesiredVisible ?? false);
          if (cinemaHudDesiredVisible) void ensureLoaded();
        }
      },
      setArtProfile(id) { pendingProfile = id; realHud?.setArtProfile?.(id); },
      setQualityTier(tier) { pendingQuality = tier; realHud?.setQualityTier?.(tier); },
      setToggles(t) { pendingToggles = { ...t }; realHud?.setToggles?.(t); },
      syncTelemetry(data) { realHud?.syncTelemetry?.(data); },
      dispose() {
        hudDisposed = true;
        cinemaHudDesiredVisible = null;
        keyTarget?.removeEventListener?.('keydown', onLazyHotkey);
        realHud?.dispose?.();
        realHud = null;
      },
    };
  })();
  g4CinemaHud.mount(canvas?.ownerDocument?.body ?? null);
  function setArtProfile(id, opts = {}) {
    if (disposed || !hasArtProfile(id)) return activeArtProfileConfig().profileId;
    const requestedTier = opts?.qualityTier;
    const nextTier = requestedTier && Object.hasOwn(QUALITY_PRESETS, requestedTier) ? requestedTier : qualityMode;
    if (nextTier !== qualityMode) {
      setQuality(nextTier, { artProfile: id });
      return activeArtProfileConfig().profileId;
    }
    artLayerHost.setProfile(id, { qualityTier: qualityMode });
    gtao.setAdaptiveProfile(activeArtProfileConfig().ao?.mode === 'multi-scale', qualityMode);
    lighting.setArtProfile(activeArtProfileConfig());
    syncG4ProfileAndQuality();
    g4TaaTiltShift.resetHistory();
    syncG4Environment(0);
    syncingG4Hud = true;
    try {
      g4CinemaHud.setArtProfile(activeArtProfileConfig().profileId);
    } finally {
      syncingG4Hud = false;
    }
    notifyState(true);
    return activeArtProfileConfig().profileId;
  }
  function setQuality(mode,{acesEnabled:aces,selectiveBloomEnabled:bloom,toneMapping:curve,lutEnabled:lut,artProfile,fromGovernor=false}={}) {
    if (disposed || !Object.hasOwn(QUALITY_PRESETS, mode)) return;
    const prevTone = toneMapping;
    const prevLut = lutEnabled;
    const prevBloom = selectiveBloomEnabled;
    const prevProfileId = artLayerHost.getProfile().id;
    const prevWarmupSuffix = shaderTargetSuffix(shaderWarmupOptions());
    if (typeof aces==='boolean') toneMapping=aces?'aces':'neutral';
    if (toneCurves.includes(curve)) toneMapping=curve;
    if (typeof lut==='boolean') lutEnabled=lut;
    if (typeof bloom==='boolean') selectiveBloomEnabled=bloom;
    const nextProfileId = typeof artProfile === 'string' && hasArtProfile(artProfile)
      ? artProfile
      : prevProfileId;
    const qualityChanged = mode !== qualityMode
      || toneMapping !== prevTone
      || lutEnabled !== prevLut
      || selectiveBloomEnabled !== prevBloom
      || nextProfileId !== prevProfileId;
    if (!qualityChanged) {
      if (!fromGovernor) {
        if (isArtBenchContext) {
          qualityGovernor.setArtBenchLock(true, mode);
        } else {
          qualityGovernor.setManualTier(mode);
        }
      }
      return;
    }
    const shadowQuality=qualityMode;
    if (qualityMode!==mode && mode==='low') selectiveBloom.releaseTargets?.();
    qualityMode = mode;
    if (atmosphereController.getQualityPreset(mode)) atmosphereController.setQuality(mode);
    const threeTierMode = mode === 'ultra' ? 'high' : mode;
    syncColourOutput();
    traffic.setQuality(threeTierMode);
    squareForegroundKit.setQuality(qualityMode);
    riverBoats.setQuality(threeTierMode);
    if (shadowQuality!==mode) {
      sceneryShadow.release();
      cascades.setQuality(mode);
    }
    gtao.setQuality(mode);
    artLayerHost.setProfile(nextProfileId, { qualityTier: mode });
    if (!fromGovernor) {
      if (isArtBenchContext) {
        qualityGovernor.setArtBenchLock(true, mode);
      } else {
        qualityGovernor.setManualTier(mode);
      }
    }
    gtao.setAdaptiveProfile(activeArtProfileConfig().ao?.mode === 'multi-scale', mode);
    lighting.setArtProfile(activeArtProfileConfig());
    syncG4ProfileAndQuality();
    g4TaaTiltShift.resetHistory();
    syncG4Environment(0);
    syncingG4Hud = true;
    try {
      g4CinemaHud.setQualityTier(mode);
      g4CinemaHud.setArtProfile(activeArtProfileConfig().profileId);
    } finally {
      syncingG4Hud = false;
    }
    syncShadowPolicy();
    syncWeatherFog();
    cityWater.setQuality(mode);
    cityWeather.setQuality(threeTierMode);
    weatherPrewarmed = false;
    weatherPrewarmSkipFrames = 0;
    cityBuildingKit.setQuality(threeTierMode);
    juzizhouFireworks.setQuality(mode);
    seasonalEcology.setQuality(mode);
    seasonalEcology.root.visible=isSeasonalEcologyEnabled();
    oldStreetVignettes.setQuality(mode);
    oldStreetStalls.setQuality(mode);
    ambientTransitBridge.setQuality(mode);
    shadowDirty = true;
    resize();
    if (!welcomePreview && entries.size > 0) {
      const nextWarmupOptions = shaderWarmupOptions();
      if (shaderTargetSuffix(nextWarmupOptions) !== prevWarmupSuffix) {
        warmSceneMaterialsParallel(nextWarmupOptions);
      }
    }
    notifyState(true);
  }
  function releaseShadowTargets(contextRestored=false) {
    if(contextRestored)sceneryShadow.contextRestored();
    else sceneryShadow.release();
    cascades.release();
  }
  function archRibEvidence(){
    const records=[...entries.values()].flatMap(entry=>entry.surfaceEvidence.filter(r=>r.role==='source-arch-bridge'));
    return Object.fromEntries(ARCH_BRIDGES.map(({id})=>{
      const loaded=records.filter(r=>r.id===id);
      return [id,{estimated:true,emissiveIntensity:archLighting.archRibMaterial.emissiveIntensity,
        loadedSpanCount:new Set(loaded.flatMap(r=>r.loadedSpans)).size,
        litRibCount:new Set(loaded.flatMap(r=>r.litRibs)).size}];
    }));
  }
  const contactSurfaceAt=(x,z,y)=>walkingSurface(findEntry(x,z),x,z,y);
  function syncContactShadows(){
    contactShadows.sync({npcs,player,playerRoot:playerMade.root,bikeRoot:activeVehicle().root,traffic,
      surfaceAt:contactSurfaceAt,surfaceRevision:spatialRevision,time:timeMode,weather,sunIntensity:sun.intensity,lightBlend:clockSample?.pmrem,
      directionalMatrix:shadowMode==='full'?sun.shadow.matrix:null});
  }
  function sampleAmbientSite(x, z, sky) {
    const entry = findEntry(x, z);
    const y = sampleTerrain(entry, x, z);
    if (!Number.isFinite(y)) return { y };
    const region = citizenScenery({ x, y, z }, [entry]).region;
    if (sky) {
      if (region !== 'street' || waterAt(entry, x, z, y, [entry])) return { y, open: true };
      // Mapped tree clusters also cover open green spaces without a park polygon.
      let nearbyTrees = 0;
      for (const tree of entry.trees ?? []) {
        if ((tree.x - x) ** 2 + (tree.z - z) ** 2 < 28 ** 2 && ++nearbyTrees >= 3) break;
      }
      return { y, open: nearbyTrees >= 3 && !buildingsAt(x, z, y + 21) };
    }
    return { y, green: region === 'park' || entry.trees?.some(tree =>
      (tree.x - x) ** 2 + (tree.z - z) ** 2 < 14 ** 2) };
  }
  const casterTransforms = new WeakMap();
  function trackShadowCaster(root) {
    let last = casterTransforms.get(root);
    if (!last) {
      last = { position: new THREE.Vector3(), rotation: new THREE.Quaternion(), visible: false };
      casterTransforms.set(root,last);
    }
    const changed = last.visible !== root.visible ||
      (root.visible && (!last.position.equals(root.position) || !last.rotation.equals(root.quaternion)));
    if (!changed) return;
    last.position.copy(root.position);
    last.rotation.copy(root.quaternion);
    last.visible = root.visible;
    npcShadowDirty = true;
  }
  let prepareFrameCount=0,lastRetailSightMs=-Infinity,lastRetailSightX=NaN,lastRetailSightZ=NaN,lastRetailSightRev=-1;
  function prepareFrame(forceShadow = false) {
    frameContext.beginFrame();
    prepareFrameCount++;
    const prepareNow=performance.now();
    const movingForPrepare=(moveVelocity.x*moveVelocity.x+moveVelocity.z*moveVelocity.z)>=0.04||autoWalk;
    const secondaryPrepareA=forceShadow||!movingForPrepare||(prepareFrameCount&1)===0;
    const secondaryPrepareB=forceShadow||!movingForPrepare||(prepareFrameCount&1)===1;
    syncScooterVisual();
    if(friends){
      const now=performance.now(),body=playerMade.root;
      friends.frame(now,{renderOriginX,renderOriginZ,x:player.x,z:player.z},()=>{
        const {x,y,z}=body.position;
        const fishing=fishingSnapshot();
        return {x,y,z,yaw:body.rotation.y,mode:riding()?'bike':streetSeated()?'sit':fishing?'fish':'walk',
          heldItem:fishing?.fishId?'fish-trophy':streetHeld?.visual??null,fishing,ride:getRideDisplay()};
      },riding()?null:playerMade,streetHeld?.visual);
      if(streetPeers.size){
        const visible=frameContext.friendMap;
        for(const actor of friends.actors())visible.set(actor.id,actor);
        for(const id of streetPeers){
          const actor=visible.get(id);
          if(actor)syncStreetPeer(actor);
          else removeStreetPeerPresentation(id);
        }
      }
    }
    syncChunkVisibility();
    syncWeatherShelter();
    syncNpcVisibility();
    syncPlayerVisibility(photoMode?(photoOptions.view||'first'):cameraMode,cameraRig.getEvidence());
    playerMade.setNightWeight?.(lighting.facadeSkyUniforms.uCityNight.value);
    const cameraWorld = { x:camera.position.x + renderOriginX, y:camera.position.y, z:camera.position.z + renderOriginZ };
    streetCorners?.setGlow(clockSample?.glow.facade??({day:0,sunset:.48,night:1}[timeMode]??0));
    streetCorners?.sync({cameraWorld,quality:qualityMode});
    const retailSightDue=forceShadow||lastRetailSightRev!==spatialRevision||prepareNow-lastRetailSightMs>=200||
      !Number.isFinite(lastRetailSightX)||Math.hypot(cameraWorld.x-lastRetailSightX,cameraWorld.z-lastRetailSightZ)>=1.5;
    if(retailSightDue){
      lastRetailSightMs=prepareNow;lastRetailSightX=cameraWorld.x;lastRetailSightZ=cameraWorld.z;lastRetailSightRev=spatialRevision;
      for(const entry of entries.values()){
        if(!entry.group.visible||!entry.retailRenderLevels)continue;
        let occluders;
        for(const level of entry.retailRenderLevels){
          const visible=indoorRetailVisible(level,player,cameraWorld,pointInPolygon,(eye,portal)=>
            retailPortalSight(eye,portal,renderOriginX,renderOriginZ,()=>
              occluders??=cameraOccludersAt(eye,34)));
          if(level.group.visible!==visible){level.group.visible=visible;shadowDirty=true;}
        }
      }
    }
    heightRiverFog.sync({...cameraWorld,time:timeMode,weather,blend:clockSample?.pmrem,hour:clockSample?.hour,interior:cameraShelter==='interior',
      sunDirection:lighting.facadeSkyUniforms.uCitySunDirection.value,
      night:lighting.facadeSkyUniforms.uCityNight.value,
      profileId:activeArtProfileConfig().profileId});
    cityClouds.update(0,player.x,player.z,renderOriginX,renderOriginZ,player.groundY);
    if(secondaryPrepareA){
      farSkyline?.sync(renderOriginX,renderOriginZ,entries.values(),
        lighting.atmosphereUniforms.horizon.value,lighting.facadeSkyUniforms.uCityNight.value);
      farSkyline?.setDayContrast(activeArtProfileConfig().profileId === NEXT_GEN4_PROFILE_ID ? 0.75 * (1 - lighting.facadeSkyUniforms.uCityNight.value) : 0);
      ambientLife.sync({...cameraWorld,originX:renderOriginX,originZ:renderOriginZ,seconds:stepClock,
        revision:spatialRevision,time:timeMode,weather,quality:qualityMode,interior:cameraShelter==='interior',
        reducedMotion:visualDetails.reducedMotion});
    }
    cityWeather.roadWetness.setTime(stepClock);
    canopyFoliage?.sync({originX:renderOriginX,originZ:renderOriginZ,time:timeMode,weather,
      blend:clockSample?.pmrem,reducedMotion:visualDetails.reducedMotion});
    const taxiExclude=taxiCameraEvidence?.eye?{x:taxiCameraEvidence.eye.x,y:taxiCameraEvidence.eye.y,z:taxiCameraEvidence.eye.z,radius:8.0}:null;
    traffic.sync({cameraWorld:welcomePreview?cameraWorld:player, renderOriginX, renderOriginZ, weather,signalSeconds:streetscapeKit.getSignalTime(),excludeVehicle:taxiExclude});
    if(secondaryPrepareB){
      riverBoats.sync({cameraWorld,renderOriginX,renderOriginZ,loadedEntries:entries});
      streetscapeKit.syncAccents(entries.values(),cameraWorld);
      streetscapeKit.syncEcology(entries.values(), {quality:qualityMode, cameraWorld, enabled:ecologyEnabled,
        camera,originX:renderOriginX,originZ:renderOriginZ,reducedMotion:visualDetails.reducedMotion||motionPreference?.matches});
      for(const entry of entries.values())if(entry.group.visible){
        for(const sync of entry.streetscape?.viewLimits??[])sync(cameraWorld.x-entry.originX,cameraWorld.z-entry.originZ,qualityMode);
      }
      cityWater.syncOrigin(renderOriginX, renderOriginZ, cameraWorld.x, cameraWorld.z);
      cityWater.syncSurfaceDetails(entries.values(),cameraWorld.x,cameraWorld.z,riverBoatHulls,riverReflectionSource);
      syncNightCraftLighting();
      cityWater.syncArchReflections(archLighting?.archRibMaterial, entries.values(), cameraWorld.x, cameraWorld.z);
    }
    cityWeather.syncFrame(camera, renderOriginX, renderOriginZ, cameraShelter);
    lighting.update(camera,welcomePreview?cameraWorld:player,renderOriginX,renderOriginZ);
    artLayerHost.update({
      time: timeMode,
      weather,
      hour: clockSample?.hour ?? clock.hour,
      qualityTier: qualityMode,
      camera,
      cameraWorld,
      cameraClearanceY: cameraWorld.y - (Number.isFinite(player.groundY) ? player.groundY : 0),
      inDenseUrbanCore: (findEntry(cameraWorld.x, cameraWorld.z)?.buildings?.length ?? 0) >= 40,
      nightFactor: lighting.facadeSkyUniforms.uCityNight.value,
      glow: clockSample?.glow.facade ?? ({ day: 0, sunset: 0.48, night: 1 }[timeMode] ?? 0),
      delta: 0,
      elapsed: stepClock,
      deterministicTime: stepClock,
    });
    if(secondaryPrepareA)streetLighting.update(player,getLightEmitters());
    syncWetReflections(cameraWorld);
    sun.updateWorldMatrix(true,false);
    sun.target.updateWorldMatrix(true,false);
    // The existing shadow texture still uses the last rendered transform
    // until the quality throttle admits a redraw.
    lastShadowMatrix.copy(sun.shadow.matrix);
    sun.shadow.updateMatrices(sun);
    syncNpcBatch(sun.shadow.getFrustum());
    trackShadowCaster(playerMade.root);
    trackShadowCaster(activeVehicle().root);
    if (parkedUniversal) trackShadowCaster(parkedUniversal.root);
    syncShadowUpdate(forceShadow);
    if (!sun.shadow.needsUpdate) sun.shadow.matrix.copy(lastShadowMatrix);
    if(secondaryPrepareB)syncContactShadows();
  }
  function bloomOptions(){
    const mobileBudget=memoryGovernor?.getSnapshot();
    return {quality:qualityMode,hour:clock.hour,mobile,weak:mobileProfile.weak,
      interior:Boolean(venues.instance)||cameraShelter==='interior',
      enabled:selectiveBloomEnabled&&!mobileBudget?.tier&&!mobileBudget?.stopPrefetch,
      glow:clockSample?.glow.facade??(timeMode==='night'?1:.35)};
  }
  function syncColourOutput(){
    configureCityColourOutput(renderer,{toneMapping:selectedToneMapping(),
      exposure:clockSample?.palette.exposure??resolveCityLighting(timeMode).exposure});
  }
  function colourEvidence(){
    const pipeline=selectiveBloom.evidence();
    return {...cityColourEvidence(renderer),selectiveBloom:pipeline,pipeline};
  }
  function renderOutdoor(){
    const options=bloomOptions();
    const mobileWelcomeReflection=Boolean(welcomePreview&&mobile);
    const supportsFloatRender=Boolean(renderer.extensions?.has?.('EXT_color_buffer_float')||renderer.extensions?.has?.('EXT_color_buffer_half_float'));
    const reflections=!hdrReflectionsUnavailable&&!options.interior&&supportsFloatRender&&((reflectionTier(options.quality)&&!options.weak)||mobileWelcomeReflection);
    const river=reflections?riverVisibility(camera,entries.values(),renderOriginX,renderOriginZ):{coverage:0,waterY:0};
    riverReflection.prepare({...river,quality:reflections?options.quality:'low',mobileWelcome:mobileWelcomeReflection,originX:renderOriginX,originZ:renderOriginZ,sceneRevision:spatialRevision});
    const directPlanarReflection=Boolean(mobileWelcomeReflection&&reflections&&river.coverage>0&&(options.quality==='low'||options.weak||!renderer.extensions?.has?.('EXT_color_buffer_float')));
    // The hook is installed only while a river surface is in the frustum.
    if (reflections && river.coverage>0 && !directPlanarReflection) removePlanarPass??=selectiveBloom.addPass('afterScene',riverReflection.pass,'planarReflection');
    else if (removePlanarPass) {removePlanarPass();removePlanarPass=undefined;if(!directPlanarReflection)riverReflection.release();}
    const wet=cityWeather.roadWetness.wetness>0.05;
    const ssrAllowed=Boolean(qualityGovernor.getTierConfig(options.quality)?.ssr?.enabled);
    const ssr=screenReflections.prepare(options.quality,reflections&&ssrAllowed&&(wet||river.coverage>0));
    if (ssr && !removeSSRPass) {
      const removeTrace=selectiveBloom.addPass('beforeBloom',screenReflections.pass,'ssr');
      const removeComposite=selectiveBloom.addPass('afterBloom',screenReflections.compositePass,'ssrComposite');
      removeSSRPass=()=>{removeTrace();removeComposite();};
    }
    else if (!ssr && removeSSRPass) {removeSSRPass();removeSSRPass=undefined;}
    cityWeather.roadWetness.setScreenReflections(ssr && wet);
    cityWater.uniforms.uWaterSSR.value=Number(ssr && river.coverage>0);
    syncG4Environment(0);
    const taaActive=g4TaaTiltShift.wantsMsaaDisabled();
    selectiveBloom.setTaaActive(taaActive);
    if (typeof renderer.getDrawingBufferSize === 'function') {
      renderer.getDrawingBufferSize(g4DrawSize);
    } else if (typeof renderer.getSize === 'function') {
      renderer.getSize(g4DrawSize);
    } else {
      g4DrawSize.set(
        Math.max(1, Number(renderer.domElement?.width) || 1280),
        Math.max(1, Number(renderer.domElement?.height) || 720),
      );
    }
    const jitter=taaActive ? g4TaaTiltShift.applyJitter(camera,g4DrawSize.x,g4DrawSize.y) : null;
    if (directPlanarReflection) {
      riverReflection.pass({renderer,scene,camera,resolution:g4DrawSize});
    }
    let post=false;
    try {
      post=farAtmosphere.draw(()=>selectiveBloom.render(scene,camera,{...options,toneMapping:selectedToneMapping(),lutEnabled,
        taaActive,jitter,sceneRevision:currentSceneRevision(),
        sample:clockSample??{hour:clock.hour,time:timeMode,weather},artProfileConfig:activeArtProfileConfig()},wuyiKit.setScreenBloom));
    } finally {
      if (taaActive) g4TaaTiltShift.restoreJitter(camera);
    }
    if (g4CinemaHud.isVisible()) {
      const pipeEv=selectiveBloom.evidence();
      const gpuFrameMs=pipeEv.gpuMs
        ? Object.values(pipeEv.gpuMs).reduce((sum,v)=>sum+(Number.isFinite(v)?v:0),0)
        : 0;
      g4CinemaHud.syncTelemetry({
        gpuFrameMs,
        drawCalls:renderer.info?.render?.calls??0,
        allocatedBytes:pipeEv.g4AllocatedBytes,
        pointLightCount:0,
      });
    }
    if (reflections && !directPlanarReflection && !post && selectiveBloom.evidence().reason==='unavailable') {
      hdrReflectionsUnavailable=true;
      screenReflections.release();
      riverReflection.release();
      cityWeather.roadWetness.setScreenReflections(false);
      cityWater.uniforms.uWaterSSR.value=0;
    }
  }
  function render(frame) {
    if (disposed || !Number.isFinite(player.x)) return;
    if(memoryGovernor&&restorePins.size){
      lastMobileRender=undefined;
      lastGovernorFrame=undefined;
      consecutiveSlowFrames=0;
      return;
    }
    if(memoryGovernor&&Number.isFinite(frame)){
      const interval=frame-(lastMobileRender??frame);
      memoryGovernor.sampleFrame(interval,{active:interval<500&&!canvas.ownerDocument?.hidden});
      lastMobileRender=frame;
      if(frame-lastTextureSample>=750){
        lastTextureSample=frame;
        sampleMobileTextures();
        evictChunks();
      }
      if(appliedMobileDprCap!==memoryGovernor.getSnapshot().maxDpr)resize();
    }
    if(venues.instance){
      lastGovernorFrame=undefined;
      consecutiveSlowFrames=0;
      selectiveBloom.release();
      renderer.render(venues.instance.scene,venueCamera);
      return;
    }
    if(welcomePreview&&!welcomeCoverRevealed){
      lastGovernorFrame=undefined;
      consecutiveSlowFrames=0;
      const nowMs=Number.isFinite(frame)?frame:performance.now();
      let prewarmReady=false;
      try{
        prewarmReady=pumpWelcomeShaderWarmup(mobile?3:6,nowMs);
      }catch{
        welcomePrewarmFallbackReason='warmup-error';
        welcomePrewarmStage='ready';
        welcomeShadersReady=true;
        prewarmReady=true;
      }
      if(!prewarmReady)return;
    }
    syncVenueFront();
    syncDealerships();
    if(!frameScheduler)resourcePool.drainEvictions(4);
    syncRealtimeClock(frame);
    if(routeLine)routeLine.visible=!photoMode;
    updateDeliveryPickupMarker(frame);
    const renderStartMs=Number.isFinite(frame)?performance.now():0;
    prepareFrame();renderOutdoor();
    renderFrameCount+=1;
    if(Number.isFinite(frame)){
      const hidden=Boolean(canvas.ownerDocument?.hidden||canvas.ownerDocument?.visibilityState==='hidden');
      if(welcomePreview||hidden||performance.now()<governorWarmupUntilMs){
        lastGovernorFrame=undefined;
        consecutiveSlowFrames=0;
        qualityGovernor.recordFrame(0,{active:false});
      }else if(lastGovernorFrame===undefined){
        lastGovernorFrame=frame;
        consecutiveSlowFrames=0;
      }else{
        const interval=frame-lastGovernorFrame;
        lastGovernorFrame=frame;
        const renderCpuMs=performance.now()-renderStartMs;
        const gpuMap=selectiveBloom.evidence().gpuMs;
        let gpuTotalMs=0;
        if(gpuMap){
          for(const v of Object.values(gpuMap)){
            if(Number.isFinite(v)&&v>0)gpuTotalMs+=v;
          }
        }
        const workMs=Math.max(renderCpuMs,gpuTotalMs);
        if(interval<=0||interval>=30000){
          consecutiveSlowFrames=0;
          qualityGovernor.recordFrame(0,{active:false});
        }else if(interval>250){
          consecutiveSlowFrames++;
          // Reject isolated single-frame tab-resume / OS-sleep / GC stalls AND throttled idle windows
          // so a healthy desktop never gets a false downgrade; still admit sustained weak-GPU slowdowns.
          const throttledIdleWindow=gpuTotalMs>0&&workMs<50;
          if(!throttledIdleWindow&&(consecutiveSlowFrames>=2||gpuTotalMs>=100)){
            const sampleMs=gpuTotalMs>0?(workMs>18.5?workMs:Math.min(interval,18.5)):interval;
            qualityGovernor.recordFrame(sampleMs,{nowMs:frame,dtMs:interval,active:true});
          }
        }else{
          consecutiveSlowFrames=0;
          // When hardware GPU timer queries are available, prevent 60Hz VSync quantization slips
          // or intentionally panel-throttled 30Hz frames from falsely downgrading a fast GPU.
          const sampleMs=gpuTotalMs>0
            ?(workMs>18.5?workMs:Math.min(interval,18.5))
            :interval;
          qualityGovernor.recordFrame(sampleMs,{nowMs:frame,dtMs:interval,active:true});
        }
      }
    }
    const playerIdle=(moveVelocity.x*moveVelocity.x+moveVelocity.z*moveVelocity.z)<0.04&&!autoWalk;
    if(!welcomePreview&&playerIdle&&!bvhSceneSeeded&&entries.size>0&&Number.isFinite(player.groundY)){
      if(!bvhSeedQueue){
        const nearObs=cameraOccludersAt({x:player.x,y:player.groundY+1.5,z:player.z},60);
        let instPrewarmed=false;
        for(let i=0;i<nearObs.length;i++){
          const obj=nearObs[i];
          if(obj?.isInstancedMesh&&prewarmInstancedMeshIndex(obj)){
            instPrewarmed=true;
            break;
          }
        }
        if(!instPrewarmed){
          const heavy=[];
          const seenGeo=new Set();
          for(let i=0;i<nearObs.length;i++){
            const obj=nearObs[i];
            if(!obj?.isMesh||obj.isInstancedMesh)continue;
            if(!canUseFastIndex(obj)||!hasOpaqueMaterial(obj))continue;
            const geo=obj.geometry;
            if(!geo||seenGeo.has(geo))continue;
            const pos=geo.attributes?.position;
            if(!pos)continue;
            const totalVerts=geo.index?geo.index.count:pos.count;
            if(totalVerts<2048*3)continue;
            seenGeo.add(geo);
            heavy.push({geo,isArrayMat:Array.isArray(obj.material),totalVerts});
          }
          heavy.sort((a,b)=>b.totalVerts-a.totalVerts);
          bvhSeedQueue=heavy.slice(0,12);
        }
      }
      if(bvhSeedQueue){
        const next=bvhSeedQueue.shift();
        if(next){
          getOrBuildMeshBvh(next.geo,0,next.isArrayMat,0);
        }
        if(bvhSeedQueue.length===0){
          bvhSceneSeeded=true;
          bvhSeedQueue=null;
        }
      }
    }
    if(playerIdle)pumpCameraRayBvhQueue(3.0, 65536);
    if(!weatherPrewarmed&&((welcomePreview&&welcomeCoverRevealed)||(!welcomePreview&&playerIdle&&entries.size>0))){
      if(weatherPrewarmSkipFrames>0){
        weatherPrewarmSkipFrames-=1;
      }else{
        const ssrReady=screenReflections.prewarm(renderer);
        weatherPrewarmed=Boolean(ssrReady&&cityWeather.prewarmStep({renderer,camera}));
        weatherPrewarmSkipFrames=0;
      }
    }
    streaming.markFirstFrameRendered();
  }

  function sampleMobileTextures(){
    const textures=new Set(),materialsSeen=new Set();
    const owners=new Map();
    for(const entry of entries.values())for(const texture of entry.ownedTextures??[]){
      owners.set(texture,owners.has(texture)?null:entry.key);
    }
    const visit=object=>{
      for(const material of Array.isArray(object.material)?object.material:[object.material]){
        if(!material||materialsSeen.has(material))continue;
        materialsSeen.add(material);
        for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
        for(const uniform of Object.values(material.uniforms??{}))if(uniform.value?.isTexture)textures.add(uniform.value);
      }
    };
    scene.traverse(visit);
    venues.instance?.scene.traverse(visit);
    ownedTextureBytes.clear();
    fixedTextureBytes=selectiveBloom.bytes;
    for(const texture of textures){
      const images=Array.isArray(texture.image)?texture.image:[texture.image];
      let bytes=0;
      for(const image of images){
        if(!image?.width||!image.height)continue;
        bytes+=image.data?.byteLength??image.width*image.height*(image.depth??1)*4;
      }
      if(texture.generateMipmaps)bytes*=4/3;
      const owner=owners.get(texture);
      if(owner)ownedTextureBytes.set(owner,(ownedTextureBytes.get(owner)??0)+bytes);
      else fixedTextureBytes+=bytes;
    }
  }

  const {syncRealtimeClock,resetRealtimeClock,getClockState,applyClockLighting,setTimeFlow,setTimeOfDay:setClockTimeOfDay,setClockHour:setClockHourInner,restoreClock,setTime:setClockTime}=createWorldClock({
    realtimeHourFromDate,lighting,cityWater,cityClouds,traffic,archLighting,riverBoats,
    heritageKit,sourceModelKit,nonGeoPropKit,streetscapeKit,wuyiKit,environmentKit,streetLighting,cityBuildingKit,
    entries,setLandmarkTime,syncNpcPoses,prepareFrame,renderer,scene,camera,
    notifyState,wrapHour,isWeatherMode,syncShadowPolicy,readClock,PRESET_HOURS,refreshWeather,
    presetClock,
  clockState:{
    get photoMode(){return photoMode;},get clock(){return clock;},set clock(value){clock=value;},get lastRealtimeFrame(){return lastRealtimeFrame;},set lastRealtimeFrame(value){lastRealtimeFrame=value;},
    get clockSample(){return clockSample;},set clockSample(value){clockSample=value;},get disposed(){return disposed;},get weather(){return weather;},set weather(value){weather=value;},
    get photoClock(){return photoClock;},get clockTransition(){return clockTransition;},set clockTransition(value){clockTransition=value;},get timeMode(){return timeMode;},set timeMode(value){timeMode=value;},
    get facadeGlowCurrent(){return facadeGlowCurrent;},set facadeGlowCurrent(value){facadeGlowCurrent=value;},get facadeGlowDuration(){return facadeGlowDuration;},set facadeGlowDuration(value){facadeGlowDuration=value;},get shadowDirty(){return shadowDirty;},set shadowDirty(value){shadowDirty=value;},
    get facadeGlowFrom(){return facadeGlowFrom;},set facadeGlowFrom(value){facadeGlowFrom=value;},get facadeGlowTarget(){return facadeGlowTarget;},set facadeGlowTarget(value){facadeGlowTarget=value;},get facadeGlowElapsed(){return facadeGlowElapsed;},set facadeGlowElapsed(value){facadeGlowElapsed=value;}
  }
  });
  function setTimeOfDay(hour) {
    setClockTimeOfDay(hour);
    syncNightCraftLighting(true);
  }
  function setClockHour(...args) {
    setClockHourInner(...args);
    syncNightCraftLighting(true);
  }
  function setTime(mode, notify = true, animate = true) {
    setClockTime(mode, notify, animate);
    syncNightCraftLighting(true);
  }


  function setCameraMode(mode) {
    if(mode!=='first'&&mode!=='third')return;
    forceNpcPresentation ||= cameraMode!==mode;
    cameraMode=mode;
    streetToyContext();
    updateCamera();
    notifyState(true);
  }
  const {setPhotoMode:changePhotoMode,setPhotoView,setPhotoAspect,fitPortrait,getLastCapture,capture}=createWorldPhoto({
    syncNpcPoses,worldRoot,npcs,npcId,playerMade,THREE,player,
    portraitFraming,camera,riding,interactionReachability,emitNotice,setTimeOfDay,syncRealtimeClock,
    stride,footsteps,getClockState,releaseCitizenActivity,citizenActivity,restoreClock,holdCitizenActivity,
    photoPose,resize,updateCamera,notifyState,SCENIC_QUERY_LAYER,entries,nearCameraOccluders,
    scene,peopleBatch,captureEvidenceByBlob,findEntry,
    renderer:{
      getPixelRatio:()=>renderer.getPixelRatio?.()??pixelRatio,
      setPixelRatio:ratio=>renderer.setPixelRatio(ratio),
      getSize:target=>renderer.getSize?.(target),
      setSize:(...args)=>renderer.setSize(...args),
      render:renderOutdoor,
    },prepareFrame,
    cityColourEvidence:colourEvidence,photoSubjects,currentPlace,placeBindings,canvas,render,applyPhotoFilter,
    friendActors:()=>friends?.actors()??[],
    normalizePhotoFilter,
  photoState:{
    get photoMode(){return photoMode;},set photoMode(value){photoMode=value;},get photoOptions(){return photoOptions;},set photoOptions(value){photoOptions=value;},get photoAim(){return photoAim;},set photoAim(value){photoAim=value;},
    get photoAspect(){return photoAspect;},set photoAspect(value){photoAspect=value;},get clockTransition(){return clockTransition;},get bikeFov(){return bikeFov;},set bikeFov(value){bikeFov=value;},
    get bikeView(){return bikeView;},set bikeView(value){bikeView=value;},get photoClock(){return photoClock;},set photoClock(value){photoClock=value;},get baseFov(){return baseFov;},
    get shadowDirty(){return shadowDirty;},set shadowDirty(value){shadowDirty=value;},get moveVelocity(){return moveVelocity;},set moveVelocity(value){moveVelocity=value;},get renderOriginX(){return renderOriginX;},
    get renderOriginZ(){return renderOriginZ;},get lastCaptureEvidence(){return lastCaptureEvidence;},set lastCaptureEvidence(value){lastCaptureEvidence=value;},get disposed(){return disposed;},
    get captureHidesNpcs(){return captureHidesNpcs;},set captureHidesNpcs(value){captureHidesNpcs=value;},get routeLine(){return routeLine;},get weather(){return weather;},
    get timeMode(){return timeMode;},get cameraMode(){return cameraMode;},get captureSequence(){return captureSequence;},set captureSequence(value){captureSequence=value;},
    get lastEncodedCapture(){return lastEncodedCapture;},set lastEncodedCapture(value){lastEncodedCapture=value;}
  }
  });

  function setPhotoMode(enabled,options){
    if(enabled&&venues.instance)return;
    if(enabled&&!photoMode&&!riding())exitStreetPlay({preserveToyHold:true});
    const result=changePhotoMode(enabled,options);
    qualityGovernor.setPhotoModeLock(Boolean(photoMode));
    updateDeliveryPickupMarker();
    g4TaaTiltShift.setConfig({ photoMode: Boolean(photoMode) });
    streetToyContext();
    syncStreetEffects(!photoMode&&cameraMode==='first');
    return result;
  }
  function endInteraction(){const npc=npcs.find(n=>npcId(n)===activeConversation);if(npc){releaseCitizenActivity(npc.citizen,'conversation');syncNpcPose(npc);}activeConversation=null;}

  function setRoute(route) {
    if (route && route.travelVersion != null && route.travelVersion < travelVersion) return;
    if (routeLine) { worldRoot.remove(routeLine); disposeTree(routeLine); routeLine = null; }
    disposeDeliveryPickupMarker();
    routeGoalGeneration++;
    replanZone=null;vehicleQueue=null;
    routeVersion++;manualProgress=null;manualRequest=null;manualRetryAt=0;
    replanInFlight=false;
    blockedSegments.clear();
    activeRouteMeta=route?(routePlanMeta.get(route)??(Array.isArray(route.points)?routePlanMeta.get(route.points):null)??null):null;
    routePoints = route?.reachable && Array.isArray(route.points) ? route.points.map(point3).filter((p) => [p.x, p.y, p.z].every(Number.isFinite)) : [];
    for(const [i,p] of routePoints.entries()){
      if(isMandatoryRouteWaypoint(p)||route.requiredIndices?.includes(i))p.required=true;
      if(route.confirmedIndices?.includes(i))p.confirmed=true;
    }
    routeTargetId = route ? (route.targetId ?? route.destination?.id ?? route.anchorId ?? null) : null;
    spawnChunkHydrated=true;
    spawnChunkHydratePromise=null;
    travelVersion++;
    cancelSpawnCameraWarmup();
    routeSuffix=new Array(routePoints.length).fill(0);
    for(let i=routePoints.length-2;i>=0;i--){
      const a=routePoints[i],b=routePoints[i+1];
      routeSuffix[i]=routeSuffix[i+1]+Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
    }
    routeIndex = 0; autoWalk = false;autoBypass=null;autoRetry=0;autoYieldWait=0;stallTime=0;autoStallStage=0;autoRecoveryAttempts=0;
    autoBestRemainingMeters=Infinity;autoProgressResetMeters=Infinity;autoNoProgressSec=0;autoVehicleYieldSec=0;autoReplanAttempts=0;autoDetourSideLockUntil=-Infinity;autoWalkTrace.length=0;
    const previewPts=Array.isArray(route?.points)?route.points:[];
    const previewFirstSegmentPreserved=previewPts.length<2||(routePoints.length>=2&&
      Math.hypot(routePoints[0].x-previewPts[0].x,routePoints[0].z-previewPts[0].z)<=0.05&&
      Math.hypot(routePoints[1].x-previewPts[1].x,routePoints[1].z-previewPts[1].z)<=0.05);
    const execSegmentLengths=[];
    for(let i=1;i<routePoints.length;i++){
      execSegmentLengths.push(Number(Math.hypot(routePoints[i].x-routePoints[i-1].x,routePoints[i].y-routePoints[i-1].y,routePoints[i].z-routePoints[i-1].z).toFixed(3)));
    }
    lastRouteDiagnostics=route?{
      ...(route.diagnostics??{}),
      reachable:Boolean(route.reachable),
      reason:route.reason??null,
      previewPointCount:previewPts.length,
      executionPointCount:routePoints.length,
      previewFirstSegmentPreserved,
      executionPoints:routePoints.map(pt=>({x:pt.x,y:pt.y,z:pt.z})),
      segmentLengths:execSegmentLengths,
    }:null;
    if (routePoints.length > 1) {
      const geometry = new THREE.BufferGeometry().setFromPoints(routePoints.map(p => new THREE.Vector3(p.x, p.y + .4, p.z)));
      routeLine = new THREE.Line(geometry, new THREE.LineBasicMaterial({color:0xdfa866,transparent:true,opacity:.9}));
      worldRoot.add(routeLine);
      heightRiverFog.attach(routeLine);
    }
    if (route && !route.reachable) {
      blocked = {
        code: route.reason ?? 'route-unavailable',
        reason: route.reason ?? 'route-unavailable',
        lastReachablePoint: route.lastReachablePoint ?? null,
        lastReachableDistance: Number.isFinite(route.lastReachableDistance) ? route.lastReachableDistance : null,
        recoverable: true,
        recoveryActions: ['manual-steer', 'recover-nearby', 'replan-route'],
        message: route.reason ?? '没有可用的真实道路路线。',
      };
    } else blocked = null;
    notifyState(true);
  }
  function setAutoWalk(enabled) {
    replanZone=null;vehicleQueue=null;
    trackedKnot=-1; stallTime=0; autoStallStage=0; autoRecoveryAttempts=0;
    autoBestRemainingMeters=Infinity; autoProgressResetMeters=Infinity; autoNoProgressSec=0; autoVehicleYieldSec=0; autoReplanAttempts=0; autoDetourSideLockUntil=-Infinity;
    autoWalk = Boolean(!riding() && enabled && routePoints.length > 1 && routeIndex < routePoints.length);
    if(autoWalk){manualProgress=null;manualRequest=null;}
    if(!autoWalk){autoBypass=null;autoRetry=0;}
    if (!autoWalk && blocked?.code === 'route-start-off-road') blocked = null;
    notifyState(true);
  }

  function vehicleClearanceAt(cx, cz, y, queryRadius = 4.5) {
    const vehicles = traffic.queryVehicleObstacles(cx, cz, y, queryRadius);
    let minClear = Infinity;
    for (const v of vehicles) {
      if (v.minY >= y + ACTOR_BODY.height || v.maxY <= y) continue;
      const sin = Math.sin(v.yaw), cos = Math.cos(v.yaw);
      const dx = cx - v.x, dz = cz - v.z;
      const along = Math.abs(dx * sin + dz * cos);
      const across = Math.abs(dx * cos - dz * sin);
      const ox = Math.max(0, along - v.halfLength);
      const oz = Math.max(0, across - v.halfWidth);
      const edgeDist = Math.hypot(ox, oz) - ACTOR_BODY.radius;
      if (edgeDist < minClear) minClear = edgeDist;
    }
    return minClear;
  }

  function validateSafeRecoveryPoint(cx, cz, refY, maxRadius = 18) {
    if (![cx, cz, refY].every(Number.isFinite)) return null;
    const dist = Math.hypot(cx - player.x, cz - player.z);
    if (dist > maxRadius || !withinBounds(cx, cz, bounds)) return null;
    const entry = findEntry(cx, cz);
    if (!entry) return null;
    const support = standingSupport({ x: cx, y: refY, z: cz }, { maxVertical: 0.65, endpointClear: true });
    if (!support || !Number.isFinite(support.y) || Math.abs(support.y - refY) > 0.65) return null;
    if (waterAt(entry, cx, cz, support.y)) return null;
    const issue = collisionReason(cx, cz, false, support.y, { x: cx, y: support.y, z: cz }, { loadMissing: false, resolvedY: support.y });
    if (issue) return null;
    if (traffic.queryVehicleObstacles(cx, cz, support.y, ACTOR_BODY.radius + 0.35).some(v => v.minY < support.y + ACTOR_BODY.height && v.maxY > support.y)) return null;
    if (refreshActorBodies().some(actor => actor.id !== 'player' &&
      Math.abs(actor.y - support.y) < ACTOR_BODY.height &&
      Math.hypot(actor.x - cx, actor.z - cz) < ACTOR_BODY.radius + (actor.radius ?? ACTOR_BODY.radius) + ACTOR_BODY.gap)) return null;
    return { x: cx, y: support.y, z: cz, distance: dist };
  }

  function evaluateRecoveryPoint(cx, cz, refY, maxRadius = 18, requiredExitMeters = 3.0) {
    const base = validateSafeRecoveryPoint(cx, cz, refY, maxRadius);
    if (!base) return null;
    const vehicleClearance = vehicleClearanceAt(base.x, base.z, base.y, 4.5);
    const predictedVehicles = typeof traffic.queryPredictedVehicleObstacles === 'function'
      ? traffic.queryPredictedVehicleObstacles(base.x, base.z, base.y, ACTOR_BODY.radius + 1.2, 1.5)
      : [];
    const predictedVehicleClearance = predictedVehicles.length
      ? Math.min(...predictedVehicles.map(v => v.corridorClearance))
      : Infinity;
    const origin = { x: base.x, y: base.y, z: base.z };
    let continuousExitCount = 0;
    let maxExitMeters = 0;
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI * 2) / 8;
      const stepTarget = {
        x: base.x + Math.sin(angle) * requiredExitMeters,
        y: base.y,
        z: base.z - Math.cos(angle) * requiredExitMeters,
      };
      const trace = bodyWalk(origin, stepTarget, { countProbes: false, checkVehicles: true });
      const achieved = trace.allowed
        ? requiredExitMeters
        : (trace.last ? Math.hypot(trace.last.x - base.x, trace.last.z - base.z) : 0);
      if (achieved > maxExitMeters) maxExitMeters = achieved;
      if (trace.allowed) continuousExitCount++;
    }
    const road = nearestRoadSurface(findEntry(base.x, base.z), base.x, base.z, base.y);
    const onCarriageway = Boolean(road?.role === 'carriageway' && Math.abs(road.y - base.y) < 0.6);
    const activeKnot = routePoints[routeIndex] ?? null;
    const finalGoal = routePoints.at(-1) ?? activeRouteMeta?.target ?? null;
    const routeDist = activeKnot ? Math.hypot(activeKnot.x - base.x, activeKnot.z - base.z) : null;
    const currentGoalDist = finalGoal ? Math.hypot(finalGoal.x - player.x, finalGoal.z - player.z) : null;
    const candidateGoalDist = finalGoal ? Math.hypot(finalGoal.x - base.x, finalGoal.z - base.z) : null;
    const goalAdvanceMeters = (currentGoalDist != null && candidateGoalDist != null) ? (currentGoalDist - candidateGoalDist) : 0;
    let exitConnectsToRoute = false;
    let connectKnotIndex = -1;
    let forwardProgressVerified = false;
    const activeBlocks = [...blockedSegments.values()].filter(e => e.expiresAt > autoWalkClockSec);
    if (routePoints.length > 0) {
      let maxCheck = Math.min(routePoints.length - 1, routeIndex + 5);
      // Never allow recovery to skip an unsigned mandatory waypoint or inflate order progress.
      for (let idx = routeIndex; idx <= maxCheck; idx++) {
        if (isMandatoryRouteWaypoint(routePoints[idx])) {
          maxCheck = idx;
          break;
        }
      }
      for (let k = maxCheck; k >= routeIndex; k--) {
        const knot = routePoints[k];
        if (!knot || Math.hypot(knot.x - base.x, knot.z - base.z) > 16) continue;
        const link = bodyWalk(origin, knot, { countProbes: false, checkVehicles: true });
        if (link.allowed && !segmentHitsBlockedZone(origin, knot, activeBlocks)) {
          exitConnectsToRoute = true;
          connectKnotIndex = k;
          const legDist = Math.hypot(knot.x - base.x, knot.z - base.z);
          if (legDist >= 0.8 || k > routeIndex) forwardProgressVerified = true;
          break;
        }
      }
    }
    if (!forwardProgressVerified && finalGoal) {
      const gdx = finalGoal.x - base.x, gdz = finalGoal.z - base.z, gd = Math.hypot(gdx, gdz);
      if (gd > 0.5) {
        const step = Math.min(gd, 2.5);
        const probe = { x: base.x + (gdx / gd) * step, y: base.y, z: base.z + (gdz / gd) * step };
        const t = bodyWalk(origin, probe, { countProbes: false, checkVehicles: true });
        if (t.allowed && !segmentHitsBlockedZone(origin, probe, activeBlocks)) {
          forwardProgressVerified = true;
        }
      }
    }
    const inBlockedZone = activeBlocks.some(b => Math.hypot(base.x - b.blockedAt.x, base.z - b.blockedAt.z) <= b.radius);
    return {
      ...base,
      vehicleClearance,
      predictedVehicleClearance,
      continuousExitCount,
      maxExitMeters,
      onCarriageway,
      routeDist,
      goalAdvanceMeters,
      exitConnectsToRoute,
      connectKnotIndex,
      forwardProgressVerified,
      inBlockedZone,
    };
  }

  function recoverNearby() {
    if (disposed || !Number.isFinite(player.x) || !Number.isFinite(player.z)) {
      return { ok: false, reason: 'world-not-ready' };
    }
    if (venues.instance) return { ok: false, reason: 'inside-venue' };
    if (riding() || passengerView) return { ok: false, reason: 'riding-vehicle' };
    if (streetOrders.getState().phase !== 'idle' || activeConversation) return { ok: false, reason: 'transaction-active' };
    if (fishingCast || streetKind(streetSpot) === 'river-fishing') return { ok: false, reason: 'activity-active' };
    if (photoMode) return { ok: false, reason: 'photo-mode' };

    const refY = Number.isFinite(player.groundY) ? player.groundY : player.y;
    const maxRadius = 18;
    const minRecoveryMove = 0.5;
    const requiredExitMeters = 3.0;
    const minSafeVehicleClearance = 1.2;
    const nowSec = stepClock;
    while (recoveryStuckHistory.length && nowSec - recoveryStuckHistory[0].t > 120) {
      recoveryStuckHistory.shift();
    }
    const currentEval = evaluateRecoveryPoint(player.x, player.z, refY, maxRadius, requiredExitMeters);
    const hasActiveBlock = Boolean(blocked);
    const lastStuck = recoveryStuckHistory.at(-1);
    const recentStuckAgeSec = lastStuck ? (nowSec - lastStuck.t) : Infinity;
    const safety = evaluateRecoverySafety(currentEval, {
      hasActiveBlock,
      recentStuckAgeSec,
      onlyBackwardClear: currentEval ? currentEval.continuousExitCount <= 1 : false,
      requiredExitMeters,
      minSafeVehicleClearance,
    });
    if (safety.status === 'already-safe') {
      setAutoWalk(false);
      blocked = null;
      return {
        ok: true,
        reason: 'already-safe',
        position: { x: player.x, y: currentEval.y, z: player.z },
        movedMeters: 0,
        vehicleClearanceMeters: Number.isFinite(currentEval.vehicleClearance) ? Number(currentEval.vehicleClearance.toFixed(2)) : null,
        continuousExitMeters: Number(currentEval.maxExitMeters.toFixed(2)),
        continuousExitCount: currentEval.continuousExitCount,
        exitConnectsToRoute: currentEval.exitConnectsToRoute,
      };
    }

    // Record current stuck position so repeated recoveries never bounce back within 1-2m.
    recoveryStuckHistory.push({ x: player.x, y: refY, z: player.z, t: nowSec });
    if (recoveryStuckHistory.length > 16) recoveryStuckHistory.shift();

    const candidates = [];
    const seenCandidateKeys = new Set();
    const collect = candidate => {
      if (!candidate) return;
      if (Math.abs(candidate.y - refY) > 0.65) return;
      const key = `${Math.round(candidate.x * 4)}_${Math.round(candidate.z * 4)}`;
      if (seenCandidateKeys.has(key)) return;
      seenCandidateKeys.add(key);
      candidates.push(candidate);
    };
    if (player.safe && [player.safe.x, player.safe.y, player.safe.z].every(Number.isFinite) &&
        Math.abs(player.safe.y - refY) <= 0.65) {
      collect(evaluateRecoveryPoint(player.safe.x, player.safe.z, refY, maxRadius, requiredExitMeters));
    }
    const baseYaw = Number.isFinite(player.yaw) ? player.yaw : 0;
    const radii = [1.5, 2.5, 3.8, 5.2, 7.0, 9.5, 12.5, 15.5, 18.0];
    for (const r of radii) {
      for (let i = 0; i < 16; i++) {
        const angle = baseYaw + (i * Math.PI * 2) / 16;
        collect(evaluateRecoveryPoint(player.x + Math.sin(angle) * r, player.z - Math.cos(angle) * r, refY, maxRadius, requiredExitMeters));
      }
      const quickRanked = rankRecoveryCandidates(candidates, {
        stuckHistory: recoveryStuckHistory,
        minExitMeters: requiredExitMeters,
        minSafeVehicleClearance,
        minRecoveryMove,
      });
      if (quickRanked.length && quickRanked[0].tier >= 4 && quickRanked[0].candidate.distance <= r) break;
    }
    const ranked = rankRecoveryCandidates(candidates, {
      stuckHistory: recoveryStuckHistory,
      minExitMeters: requiredExitMeters,
      minSafeVehicleClearance,
      minRecoveryMove,
    });
    const best = ranked[0]?.candidate ?? null;
    if (!best) {
      return {
        ok: false,
        reason: 'no-safe-spot-nearby',
        message: '附近暂未找到可继续前行 3 米以上的同层安全落点，请手动转向或重新规划路线。',
        manualControlPreserved: true,
      };
    }

    const hadRoute = routePoints.length > 1;
    let rebuiltFirstLeg = false;
    if (hadRoute && best.exitConnectsToRoute && best.connectKnotIndex >= 0 && best.connectKnotIndex < routePoints.length) {
      // Never advance past an unsigned mandatory waypoint during recovery.
      let safeKnotIndex = best.connectKnotIndex;
      for (let idx = routeIndex; idx < safeKnotIndex; idx++) {
        if (isMandatoryRouteWaypoint(routePoints[idx])) {
          safeKnotIndex = idx;
          break;
        }
      }
      const rebuilt = [{ x: best.x, y: best.y, z: best.z }, ...routePoints.slice(safeKnotIndex)];
      routeVersion++;manualProgress=null;manualRequest=null;
      routePoints = rebuilt;
      routeSuffix = new Array(routePoints.length).fill(0);
      for (let i = routePoints.length - 2; i >= 0; i--) {
        const a = routePoints[i], b = routePoints[i + 1];
        routeSuffix[i] = routeSuffix[i + 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      }
      routeIndex = 0;
      rebuiltFirstLeg = true;
      if (routeLine) { worldRoot.remove(routeLine); disposeTree(routeLine); routeLine = null; }
      if (routePoints.length > 1) {
        const geometry = new THREE.BufferGeometry().setFromPoints(routePoints.map(p => new THREE.Vector3(p.x, p.y + .4, p.z)));
        routeLine = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0xdfa866, transparent: true, opacity: .9 }));
        worldRoot.add(routeLine);
        heightRiverFog.attach(routeLine);
      }
    }
    setAutoWalk(false);
    interactionLatch.clear();
    moveVelocity = { x: 0, z: 0 };
    player.jumpOffset = 0;
    player.jumpVelocity = 0;
    player.jumpBufferTimer = 0;
    player.x = best.x;
    player.z = best.z;
    player.groundY = best.y;
    player.groundSampledHit = Number.isFinite(best.y);
    player.y = best.y;
    player.safe = { x: best.x, y: best.y, z: best.z };
    blocked = null;
    playerMade.root.position.set(best.x, best.y, best.z);
    stride.reset();
    pendingCameraPortalTransition = true;
    rebaseIfNeeded();
    updateCamera(0, true);
    notifyState(true);
    return {
      ok: true,
      reason: 'recovered',
      position: { x: best.x, y: best.y, z: best.z },
      movedMeters: Number(best.distance.toFixed(3)),
      vehicleClearanceMeters: Number.isFinite(best.vehicleClearance) ? Number(best.vehicleClearance.toFixed(2)) : null,
      predictedVehicleClearanceMeters: Number.isFinite(best.predictedVehicleClearance) ? Number(best.predictedVehicleClearance.toFixed(2)) : null,
      continuousExitMeters: Number(best.maxExitMeters.toFixed(2)),
      continuousExitCount: best.continuousExitCount,
      exitConnectsToRoute: best.exitConnectsToRoute,
      rebuiltFirstLeg,
      forwardProgressVerified: Boolean(best.forwardProgressVerified),
      manualControlPreserved: true,
    };
  }

  function interactionReachability(npc){
    return actorReachability(player,npc.root.position,{probeStep:({x,z,previous})=>{
      return walkStep(previous,{x,z});
    }});
  }
  function findInteractionNpc(){
    const radius=ACTOR_INTERACTION_RULES.radius;
    let candidates=npcs;
    if(actorSpatialGrid.enabled&&Number.isFinite(player.x)&&Number.isFinite(player.z)){
      actorBounds.minX=player.x-radius;
      actorBounds.minZ=player.z-radius;
      actorBounds.maxX=player.x+radius;
      actorBounds.maxZ=player.z+radius;
      const hits=actorSpatialGrid.queryInto(actorBounds,frameContext.nearActors);
      candidates=hits.map(entry=>entry.data);
      hits.length=0;
    }
    return candidates.filter(n=>Math.abs(n.root.position.y-player.y)<=ACTOR_INTERACTION_RULES.maxLevelDifference&&Math.hypot(n.root.position.x-player.x,n.root.position.z-player.z)<radius)
      .sort((a,b)=>Number(Boolean(b.namedNpc))-Number(Boolean(a.namedNpc))||
        Math.hypot(a.root.position.x-player.x,a.root.position.y-player.y,a.root.position.z-player.z)-Math.hypot(b.root.position.x-player.x,b.root.position.y-player.y,b.root.position.z-player.z))
      .find(n=>interactionReachability(n).allowed);
  }
  function canReachLatchedTarget(kind, target, pos) {
    if (kind === 'npc') {
      if (!target || !npcs.includes(target)) return false;
      return actorReachability(player, target.root.position, {
        radius: INTERACTION_STABILITY_RULES.releaseRadius,
        probeStep: ({ x, z, previous }) => walkStep(previous, { x, z }),
      }).allowed;
    }
    return Boolean(pos && bodyWalk({ x: player.x, y: player.groundY, z: player.z }, { x: pos.x, y: pos.y ?? player.groundY, z: pos.z }, { countProbes: false }).allowed);
  }
  function getInteractionCandidate(){
    if(riding()){interactionLatch.clear();return null;}
    const near=findInteractionNpc();
    const placeCandidate=getPlaceInteractionCandidate();
    const chosen=interactionLatch.resolve({
      nowSec:stepClock,from:player,yaw:player.yaw,npc:near,placeCandidate,canReach:canReachLatchedTarget,
    });
    if(chosen.kind!=='npc'||!chosen.npc)return null;
    return {id:npcId(chosen.npc),name:chosen.npc.name,x:chosen.npc.root.position.x,y:chosen.npc.root.position.y,z:chosen.npc.root.position.z};
  }
  function getPlaceInteractionCandidate() {
    if(riding())return null;
    const from={x:player.x,y:player.y,z:player.z};
    const support=authoredSurface(from.x,from.z,from.y);
    const transitSpaceId=wuyiUndergroundSoundscape(from,support)?support.spaceId:null;
    const places=loadedInteractionPlaces(entries.values(),from,{standingAt:standingSupportAt,bodyRadius:ACTOR_BODY.radius,transitSpaceId});
    return findPlaceInteraction(from,places,{actorId:'self',isSeatOccupied:seats.isOccupied,
      canReach:(a,b)=>bodyWalk(a,b,{countProbes:false}).allowed});
  }

  function wuyiBelowGroundSupport(from){
    if(!inWuyi(from.x,from.z))return null;
    const support=authoredSurface(from.x,from.z,from.y);
    if(!support||Math.abs(from.y-support.y)>.9)return null;
    if(wuyiUndergroundSoundscape(from,support))return {level:'underground',support};
    if(support.id==='wuyi-court-lower'||support.id==='wuyi-court-gallery')return {level:'sunken',support};
    if(GROUND_FLIGHTS.some(f=>f.id===support.id))return {level:'stairs',support};
    return null;
  }

  function createDeliveryPickupSignTexture() {
    const doc = canvas?.ownerDocument ?? globalThis.document;
    if (!doc || typeof doc.createElement !== 'function') return null;
    try {
      const el = doc.createElement('canvas');
      if (!el || typeof el.getContext !== 'function') return null;
      el.width = 256;
      el.height = 128;
      const ctx = el.getContext('2d');
      if (!ctx) return null;
      ctx.clearRect(0, 0, 256, 128);
      // High-contrast rounded pill with warm gold trim and teal core for 40m-80m legibility.
      ctx.fillStyle = '#0f2833';
      ctx.strokeStyle = '#ffd978';
      ctx.lineWidth = 8;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(10, 10, 236, 108, 26);
      else ctx.rect(10, 10, 236, 108);
      ctx.fill();
      ctx.stroke();
      // Parcel icon on left
      ctx.fillStyle = '#ffd978';
      ctx.fillRect(36, 38, 44, 48);
      ctx.fillStyle = '#0f2833';
      ctx.fillRect(54, 38, 8, 48);
      ctx.fillRect(36, 56, 44, 7);
      // Clear bold label on right
      ctx.fillStyle = '#fff6dc';
      ctx.font = 'bold 42px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('取货点', 158, 66);
      const tex = new THREE.CanvasTexture(el);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    } catch {
      return null;
    }
  }

  function ensureDeliveryPickupMarker() {
    if (deliveryPickupMarker) return deliveryPickupMarker;
    // Lazy-created, zero PointLight, depth-tested ground rings + 6.8m tapered beam + double-sided floating pickup sign.
    const group = new THREE.Group();
    group.name = 'delivery-pickup-marker';
    group.userData.decorativeVisual = true;
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x56d9ee,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfff4cc,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0xffd978,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    });

    // 6.8m tall semi-transparent vertical beam fading softly toward the top (zero PointLight).
    const beamHeight = 6.8;
    const beamGeo = new THREE.CylinderGeometry(0.32, 0.56, beamHeight, 16, 1, true);
    const beamPos = beamGeo.attributes.position;
    const beamColors = new Float32Array(beamPos.count * 3);
    for (let i = 0; i < beamPos.count; i++) {
      const yNorm = clamp((beamPos.getY(i) + beamHeight * 0.5) / beamHeight, 0, 1);
      // Warm-aqua gradient fading softly from strong base to subtle tip.
      const fade = 1 - yNorm * 0.72;
      beamColors[i * 3] = (0.38 + 0.52 * (1 - yNorm)) * fade;
      beamColors[i * 3 + 1] = (0.85 + 0.1 * (1 - yNorm)) * fade;
      beamColors[i * 3 + 2] = (0.94 - 0.18 * (1 - yNorm)) * fade;
    }
    beamGeo.setAttribute('color', new THREE.BufferAttribute(beamColors, 3));
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = beamHeight * 0.5;
    beam.name = 'delivery-pickup-beam';
    beam.raycast = () => {};
    beam.userData.decorativeVisual = true;

    // Double-sided floating pickup sign atop the 6.8m beam (y = 6.95m), readable from 40m-80m over railings.
    const signGroup = new THREE.Group();
    signGroup.name = 'delivery-pickup-sign';
    signGroup.position.y = 6.95;
    signGroup.userData.decorativeVisual = true;
    const signTex = createDeliveryPickupSignTexture();
    const signMat = new THREE.MeshBasicMaterial({
      color: signTex ? 0xffffff : 0xffd978,
      map: signTex ?? null,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    });
    const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.15), signMat);
    signBoard.name = 'delivery-pickup-sign-board';
    signBoard.raycast = () => {};
    signBoard.userData.decorativeVisual = true;
    const signFrameMat = new THREE.MeshBasicMaterial({
      color: 0x56d9ee,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    });
    const signFrame = new THREE.Mesh(new THREE.PlaneGeometry(2.44, 1.29), signFrameMat);
    signFrame.position.z = -0.01;
    signFrame.name = 'delivery-pickup-sign-frame';
    signFrame.raycast = () => {};
    signFrame.userData.decorativeVisual = true;
    signGroup.add(signFrame, signBoard);

    const outerRing = new THREE.Mesh(new THREE.RingGeometry(1.55, 1.95, 32), ringMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.name = 'delivery-pickup-outer-ring';
    outerRing.raycast = () => {};
    outerRing.userData.decorativeVisual = true;

    const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.68, 24), coreMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.01;
    innerRing.name = 'delivery-pickup-inner-ring';
    innerRing.raycast = () => {};
    innerRing.userData.decorativeVisual = true;

    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), beaconMat);
    beacon.position.y = 1.15;
    beacon.scale.set(0.85, 1.35, 0.85);
    beacon.name = 'delivery-pickup-beacon';
    beacon.raycast = () => {};
    beacon.userData.decorativeVisual = true;

    group.add(outerRing, innerRing, beacon, beam, signGroup);
    group.userData.parts = {
      outerRing,
      innerRing,
      beacon,
      beam,
      signGroup,
      beamMat,
      signMat,
      signFrameMat,
      beaconMat,
    };
    deliveryPickupMarker = group;
    return group;
  }

  function updateDeliveryPickupMarker(frameMs = performance.now()) {
    if (!deliveryPickupMarker) return;
    const visible = !photoMode && !venues.instance && Boolean(deliveryPickupMarkerTarget);
    deliveryPickupMarker.visible = visible;
    if (!visible) return;
    const parts = deliveryPickupMarker.userData.parts;
    if (!parts) return;
    const reduced = Boolean(visualDetails.reducedMotion || motionPreference?.matches);
    const t = reduced ? 0 : (Number.isFinite(frameMs) ? frameMs : performance.now()) * 0.001;
    const bob = reduced ? 0 : Math.sin(t * 2.1) * 0.16;
    parts.beacon.position.y = 1.15 + bob * 0.5;
    parts.beacon.rotation.y = reduced ? 0 : t * 1.1;
    parts.signGroup.position.y = 6.95 + bob;

    // Face camera horizontally so the top sign stays readable from any approach angle.
    const camWorldX = camera.position.x + renderOriginX;
    const camWorldZ = camera.position.z + renderOriginZ;
    const dxCam = camWorldX - deliveryPickupMarkerTarget.x;
    const dzCam = camWorldZ - deliveryPickupMarkerTarget.z;
    if (dxCam * dxCam + dzCam * dzCam > 1e-4) {
      parts.signGroup.rotation.y = Math.atan2(dxCam, dzCam);
    }

    // Fade tall beam and top sign near the 3m scan zone while keeping the ground ring crisp.
    const playerDist = Number.isFinite(player.x) && Number.isFinite(player.z)
      ? Math.hypot(player.x - deliveryPickupMarkerTarget.x, player.z - deliveryPickupMarkerTarget.z)
      : 40;
    const farFade = clamp((playerDist - 3.5) / 8.5, 0, 1);
    parts.beamMat.opacity = 0.34 * farFade;
    parts.beam.visible = farFade > 0.02;
    parts.signMat.opacity = 0.96 * farFade;
    parts.signFrameMat.opacity = 0.85 * farFade;
    parts.signGroup.visible = farFade > 0.02;
  }

  function setDeliveryPickupMarker(target) {
    const point = target?.point ?? target;
    const valid = Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.z));
    if (!valid) {
      deliveryPickupMarkerTarget = null;
      if (deliveryPickupMarker) {
        if (deliveryPickupMarker.parent === worldRoot) worldRoot.remove(deliveryPickupMarker);
        deliveryPickupMarker.visible = false;
        deliveryPickupMarker.userData.routeId = null;
      }
      return null;
    }
    const sampledY = sampleAt(point.x, point.z);
    const baseY = Number.isFinite(point.y)
      ? (Number.isFinite(sampledY) && Math.abs(sampledY - point.y) < 1.5 ? Math.max(sampledY, point.y) : point.y)
      : (Number.isFinite(sampledY) ? sampledY : player.groundY);
    const marker = ensureDeliveryPickupMarker();
    const radius = Number.isFinite(point.radius) && point.radius > 0 ? point.radius : 4;
    const ringScale = clamp(radius / 4, 0.5, 2.0);
    marker.position.set(point.x, baseY + 0.06, point.z);
    if (marker.children[0]) marker.children[0].scale.setScalar(ringScale);
    marker.userData.routeId = target?.routeId ?? null;
    marker.userData.worldPoint = { x: point.x, y: baseY + 0.06, z: point.z };
    deliveryPickupMarkerTarget = {
      routeId: target?.routeId ?? null,
      x: point.x,
      y: baseY + 0.06,
      z: point.z,
    };
    if (marker.parent !== worldRoot) worldRoot.add(marker);
    updateDeliveryPickupMarker();
    return deliveryPickupMarkerTarget;
  }

  function disposeDeliveryPickupMarker() {
    deliveryPickupMarkerTarget = null;
    if (!deliveryPickupMarker) return;
    if (deliveryPickupMarker.parent === worldRoot) worldRoot.remove(deliveryPickupMarker);
    disposeTree(deliveryPickupMarker);
    deliveryPickupMarker = null;
  }

  function getWuyiLocationAt(point){
    const current=wuyiBelowGroundSupport(point);
    return {level:current?.level??null,spaceId:current?.support.spaceId??null};
  }
  function getWuyiUndergroundMap(){
    const passages=[],exits=[];
    for(const entry of entries.values()){
      if(!entry.undergroundEvidence||!entry.walkSurfaceIndex)continue;
      for(const path of entry.pedestrianPaths??[]){
        const room=wuyiTransitRoomForPath(path);
        const passage=room&&entry.undergroundEvidence.passages.find(p=>p.id===room.id);
        if(!passage||!path.points.length||!path.points.every(p=>entry.walkSurfaceIndex.candidates(p.x,p.z)
          .some(surface=>Math.abs(surface.y-p.y)<=.2)))continue;
        const points=path.points.map(({x,y,z})=>({x,y,z}));
        passages.push({id:room.id,sourceFloor:room.sourceFloor,points,polygon:passage.polygon.map(p=>[...p])});
        if(room.portalId){
          const index=room.portalId==='6C'?0:points.length-1;
          exits.push({id:room.portalId,destination:WUYI_TRANSIT_EXITS[room.portalId],point:{...points[index]}});
        }
      }
    }
    return {...getWuyiLocationAt(player),estimated:true,passages,exits};
  }

  let wuyiReturnNetwork;
  async function planWuyiReturnToSurface(){
    const from={x:player.x,y:player.y,z:player.z};
    const current=wuyiBelowGroundSupport(from);
    if(!current||riding())return null;
    const revision=spatialRevision,isCurrent=()=>!disposed&&revision===spatialRevision;
    const trace=(a,b)=>bodyWalk(a,b,{countProbes:false});
    if(wuyiReturnNetwork?.revision!==revision){
      const records=[...entries.values()].flatMap(entry=>entry.walkConnections??[]).filter(r=>
        wuyiTransitRoomForPath(r)||['wuyi-sunken-commercial','wuyi-intermediate-gallery'].includes(r.id)||
        GROUND_FLIGHTS.some(f=>f.id===r.id));
      const byId=new Map(records.map(r=>[r.id,r]));
      // Explicit court joints keep the route on the 6C exit and the public stairs.
      const connections=records.map(record=>({...record,contactPolicy:'coincident-only',
        points:record.points.map(p=>({...p,roadAccess:false})),
        joins:(record.joins??[]).filter(j=>byId.has(j.targetRecord)&&j.id!=='6D:lower-court')
          .map(j=>({...j,targetSpaceId:byId.get(j.targetRecord).spaceId})),
      }));
      const promise=buildWalkNetwork({nodes:new Map(),edges:[],snapRadius:24},connections,{
        trace,standingAt:standingSupportAt,isCurrent,
      }).then(({graph})=>({graph,records,cache:new Map()}));
      wuyiReturnNetwork={revision,promise};
    }
    const task=wuyiReturnNetwork;
    try{
      const {graph,records,cache}=await task.promise;
      const {support,level}=current;
      const departureId=level==='underground'?records.find(r=>r.spaceId===support.spaceId)?.id:
        support.id==='wuyi-court-gallery'?'wuyi-intermediate-gallery':
        support.id==='wuyi-court-lower'?'wuyi-sunken-commercial':support.id;
      const routes=[];
      for(const {id} of GROUND_FLIGHTS){
        const top=records.find(r=>r.id===id)?.points[0],support=top&&standingSupportAt(top);
        if(!support)continue;
        const target={x:top.x,y:support.y,z:top.z};
        const result=await findWalkRoute(graph,from,target,{
          [stableWalkPolicy]:true,
          trace,cache,isCurrent,allStarts:true,maxStartDistance:24,maxStartVertical:.9,targetRadius:.01,maxTargetVertical:.01,
          startAccept:c=>c.edge.record===departureId&&trace(from,c.point).allowed,
          targetAccept:c=>c.edge.record===id&&trace(c.point,target).allowed,
        });
        if(!result.reachable)continue;
        const points=[from,...result.points,target].filter((p,i,list)=>!i||
          Math.hypot(p.x-list[i-1].x,p.y-list[i-1].y,p.z-list[i-1].z)>1e-6);
        const distance=points.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-points[i].x,p.y-points[i].y,p.z-points[i].z),0);
        routes.push({reachable:true,stairId:id,target,points,distance});
      }
      return isCurrent()?routes.sort((a,b)=>a.distance-b.distance)[0]??null:null;
    }catch(error){
      if(wuyiReturnNetwork===task)wuyiReturnNetwork=null;
      if(!isCurrent())return null;
      throw error;
    }
  }

  function interact({touch=false}={}) {
    if(riding()||vehicleCandidate()){interactionLatch.clear();return {found:false,vehicle:requestBikeToggle()};}
    const placeCandidate=getPlaceInteractionCandidate();
    const near=findInteractionNpc();
    const chosen=interactionLatch.resolve({
      nowSec:stepClock,from:player,yaw:player.yaw,npc:near,placeCandidate,canReach:canReachLatchedTarget,
    });
    if(chosen.kind==='place')return {found:false,placeCandidate:chosen.placeCandidate};
    const resolvedNpc=chosen.kind==='npc'?chosen.npc:null;
    if (!resolvedNpc) {
      if (!placeCandidate && !venues.instance && !findNearbyStaticVenue()) {
        const osmEntered = tryEnterNearbyOsmBuilding();
        if (osmEntered) return osmEntered;
      }
      const hintRadius=INTERACTION_HINT_MAX_DISTANCE;
      const wallCheckRadius=INTERACTION_STABILITY_RULES.hintWallCheckRadius;
      const fromPt={x:player.x,y:player.groundY,z:player.z};
      const nearbyHintNpcs=npcs.filter(n=>{
        const p=n?.root?.position;
        if(!p)return false;
        const d=Math.hypot(p.x-player.x,p.z-player.z);
        if(d>hintRadius||Math.abs(p.y-player.y)>2.5)return false;
        return d>wallCheckRadius||bodyWalk(fromPt,{x:p.x,y:p.y,z:p.z},{countProbes:false}).allowed;
      });
      const rawStreetSpots=typeof streetLife?.findNearbyStreetLife==='function'
        ?streetLife.findNearbyStreetLife(player.x,player.z,hintRadius)
        :[];
      const streetSpots=rawStreetSpots.filter(spot=>{
        const d=Math.hypot((spot.x??0)-player.x,(spot.z??0)-player.z);
        if(!Number.isFinite(d)||d>hintRadius)return false;
        return d>wallCheckRadius||bodyWalk(fromPt,{x:spot.x,y:spot.y??player.groundY,z:spot.z},{countProbes:false}).allowed;
      });
      return {found:false,placeCandidate,message:describeNearestInteractableHint({player,npcs:nearbyHintNpcs,streetSpots,touch,maxDistance:hintRadius})};
    }
    const targetNpc=resolvedNpc;
    if(activeConversation&&activeConversation!==npcId(targetNpc))endInteraction();
    activeConversation=npcId(targetNpc);holdCitizenActivity(targetNpc.citizen,'conversation',{kind:'talk',heading:bodyHeading(player.x-targetNpc.root.position.x,player.z-targetNpc.root.position.z)},targetNpc.root.rotation.y);targetNpc.behavior=citizenActivity(targetNpc.citizen).kind;
    const context=npcEnvironment(targetNpc),atWuyi=inWuyi(player.x,player.z);
    const greetings=['慢慢走咯，长沙的风景在路上。打开地图，可以看看附近的景点。', '我在沿街找长沙的老建筑，你今天去了哪儿？', '刚下班，沿这条路散散步就到家了。', '我得赶着送东西，先走一步咯。', '可以找个开阔的位置拍一张，街景有层次。', '晚上街灯亮起来，沿街走走蛮舒服。'];
    let message=greetings[targetNpc.citizen.profile.role];
    if(context.weather==='rain')message=context.shelter==='outdoor'
      ?'雨下起来了，沿街前面有地方可以避一避。'
      :'在这里避会儿雨吧，等雨小了再慢慢逛。';
    else if(context.time==='night'&&context.region!=='street')message=context.region==='waterfront'
      ?'晚上可以沿江走，水面上能看到对岸灯光。'
      :'夜里公园安静，沿有灯的步道走就好。';
    else if(atWuyi)message='这里是五一广场。南面是平和堂，东南方向能看到国金中心双塔。可以在广场边停下来取景，沿五一大道继续逛。';
    syncNpcPose(targetNpc);
    const npcPlace=representativePlace(targetNpc.root.position),playerPlace=representativePlace(player);
    const crossesLocalBoundary=npcPlace?.placeId!==playerPlace?.placeId&&
      (LOCAL_PLACES.has(npcPlace?.placeId)||LOCAL_PLACES.has(playerPlace?.placeId));
    return {found:true,npcId:npcId(targetNpc),npcSeed:targetNpc.citizen.profile.seed,inWuyi:atWuyi,
      representativePlace:crossesLocalBoundary?{placeId:null,weight:0}:npcPlace,
      role:targetNpc.name,place:atWuyi?'五一广场附近':'长沙街头',name:targetNpc.name,message,
      ...(targetNpc.namedNpc?{namedNpcId:targetNpc.namedNpc.id,namedNpcRole:targetNpc.namedNpc.role.zh,namedNpcName:targetNpc.name}:{})};
  }




  async function quickTravelTo(target,{isCurrent=()=>true,signal,timeoutMs=15000,onProgress}={}){
    if(blocksVehicleOrTravel())return {ok:false,reason:'activity_busy'};
    const version=++travelVersion;
    const timeoutController=new AbortController();
    const isAborted=()=>Boolean(signal?.aborted||timeoutController.signal.aborted);
    const current=()=>!disposed&&travelVersion===version&&!isAborted()&&isCurrent();
    clearSpawnHydrateCache();
    const poi=pois.find(p=>p.id===(target?.id??target));
    if(!poi)return {ok:false,reason:'unknown-place'};
    if(signal?.aborted)return {ok:false,reason:'navigation-cancelled'};
    const cancelReason=()=>timeoutController.signal.aborted?'timeout':'navigation-cancelled';
    const runBody=async ()=>{
      onProgress?.({stage:'hydrate',label:'正在准备场景模块…'});
      await hydrateWorldGameplayModules().catch(()=>null);
      if(!current()){
        if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
        return {ok:false,reason:cancelReason()};
      }
      onProgress?.({stage:'compounds',label:'正在加载片区建筑…'});
      if(!welcomePreview&&!isScenicCompoundsLoaded()&&!scenicCompoundsLoadFailed){
        await ensureWorldScenicCompounds();
        if(!current()){
          if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
          return {ok:false,reason:cancelReason()};
        }
      }
      const requested=target.itineraryStopKey??target.destinationAnchorId;
      const place=requested?{...poi,destinationAnchorId:requested}:poi;
      onProgress?.({stage:'chunks',label:'正在加载目的地周边…'});
      try{return await destinationReadiness.run(place,async retain=>{
        const anchor=scenicDestination(place,player,placeBindings)??placeBindings.destination(place,{records:fittedConnections(),from:player});
        if(!anchor?.public||!['entrance','observation'].includes(anchor.role)||requested&&anchor.id!==requested){
          if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
          return {ok:false,reason:'unverified-anchor'};
        }
        const {x,y,z}=anchor.world;
        await retain([...supportChunkKeys(x,z),...compoundSupportOwners(findEntry(x,z),x,z)].filter(k=>chunkSources[k]));
        if(!current()){
          if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
          return {ok:false,reason:cancelReason()};
        }
        onProgress?.({stage:'landing',label:'正在定位安全落点…'});
        const road=nearestRoadSurface(findEntry(x,z),x,z,y);
        const floor=standingSupport({x,y,z},{maxVertical:.2});
        if(!floor||road?.role==='carriageway'&&Math.abs(road.y-y)<.6){
          if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
          return {ok:false,reason:'unsafe-landing'};
        }
        const trafficFrame={renderOriginX,renderOriginZ,weather,signalSeconds:streetscapeKit.getSignalTime()};
        traffic.sync({...trafficFrame,cameraWorld:{x,y:floor.y,z}});
        const occupied=vehicleAt(x,z,floor.y);
        if(occupied||
          refreshActorBodies().some(a=>a.id!=='player'&&a.y<floor.y+ACTOR_BODY.height&&a.y+ACTOR_BODY.height>floor.y&&Math.hypot(a.x-x,a.z-z)<2*ACTOR_BODY.radius+ACTOR_BODY.gap)){
          traffic.sync({...trafficFrame,cameraWorld:player});
          if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
          return {ok:false,reason:'landing-occupied'};
        }
        const facingSculpture=(anchor.source?.observationId??anchor.id)==='orange-isle:sculpture:arrival';
        const subjectPoi=facingSculpture?pois.find(p=>p.id==='cs-prd-65a73941e5'):poi;
        const resolvedView=resolveQuickTravelView({x,y:floor.y,z},anchor,poi,target,player.yaw,subjectPoi);
        const spawnPresetId=target?.spawnPresetId??(facingSculpture?'orange-isle':null);
        const spawnOrientation=spawnPresetId?resolveSpawnOrientation(spawnPresetId,resolvedView):null;
        const yaw=spawnOrientation?.adjusted?spawnOrientation.yaw:resolvedView.yaw;
        let pitch=clampCameraPitch(spawnOrientation?.adjusted&&Number.isFinite(spawnOrientation.pitch)?spawnOrientation.pitch:resolvedView.pitch);
        if(!manualPitchTouched&&camera.aspect<0.75){
          const portraitPitch=resolvePortraitInitialPitch(camera,{basePitch:pitch,orbitMeters:orbitDistance,eyeHeight:playerAnchors.eyeY,targetHeight:playerAnchors.shoulderY});
          if(portraitPitch.adjusted)pitch=portraitPitch.pitch;
        }
        resetBike();endInteraction();interactionLatch.clear();moveVelocity={x:0,z:0};stride.reset();footsteps.length=0;
        Object.assign(player,{x,z,y:floor.y,groundY:floor.y,safe:{x,y:floor.y,z},yaw,pitch,jumpOffset:0,jumpVelocity:0,jumpWasDown:false,jumpBufferTimer:0});
      exitStreetPlay();
      playerMade.root.position.set(x,floor.y,z);playerMade.root.rotation.y=-yaw;
        playerMade.pose();
        vehiclePositionReset();rebaseIfNeeded();
        if(renderOriginX!==trafficFrame.renderOriginX||renderOriginZ!==trafficFrame.renderOriginZ)
          traffic.sync({...trafficFrame,renderOriginX,renderOriginZ,cameraWorld:player});
        pendingCameraPortalTransition=true;
        cameraRig.reset();requestNeighborhood();updateCamera();setRoute(null);
        spawnChunkHydrated=true;
        clearSpawnHydrateCache();
        return {ok:true,reason:null,anchorId:anchor.id};
      },{isCurrent:current,includeDeparture:false});}catch(error){
        if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
        return {ok:false,reason:timeoutController.signal.aborted?'timeout':error.message};
      }
    };
    const effectiveTimeoutMs=Number.isFinite(timeoutMs)&&timeoutMs>0?timeoutMs:0;
    let timeoutId=null,onAbort=null;
    const workPromise=runBody().catch(error=>{
      if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
      return {ok:false,reason:timeoutController.signal.aborted?'timeout':error.message};
    });
    const raceList=[workPromise];
    if(effectiveTimeoutMs){
      raceList.push(new Promise(resolve=>{
        timeoutId=setTimeout(()=>{
          timeoutController.abort();
          if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
          resolve({ok:false,reason:'timeout'});
        },effectiveTimeoutMs);
      }));
    }
    if(signal&&typeof signal.addEventListener==='function'){
      raceList.push(new Promise(resolve=>{
        onAbort=()=>{
          if(spawnChunkHydrateMeta?.version!==travelVersion)clearSpawnHydrateCache();
          resolve({ok:false,reason:'navigation-cancelled'});
        };
        signal.addEventListener('abort',onAbort,{once:true});
      }));
    }
    try{
      return await (raceList.length>1?Promise.race(raceList):workPromise);
    }finally{
      if(timeoutId!==null){clearTimeout(timeoutId);timeoutId=null;}
      if(onAbort&&signal&&typeof signal.removeEventListener==='function'){
        signal.removeEventListener('abort',onAbort);
      }
    }
  }
  async function restore(state,{alternativeSpawns=[]}={}) {
    const restoreStartedAt=performance.now();
    if(venues.instance){
      spawnTimingDiagnostics.lastRestore={ok:false,reason:'inside-venue',totalMs:performance.now()-restoreStartedAt};
      return false;
    }
    const gmStart=performance.now();
    await hydrateWorldGameplayModules().catch(()=>null);
    const gameplayModulesMs=performance.now()-gmStart;
    exitStreetPlay();
    holdStreetItem(null);
    streetLineTime=bitePuff=benchBlend=0;
    spawnChunkHydrated=true;
    clearSpawnHydrateCache();
    travelVersion++;
    cancelSpawnCameraWarmup();
    streaming.clearStartup();
    vehiclePositionReset();
    const saved=state?.mobility;
    mobility.distanceRidden=Number.isFinite(saved?.distanceRidden)&&saved.distanceRidden>=0?saved.distanceRidden:0;
    if (!state || ![state.x, state.z].every(finite)) {
      spawnTimingDiagnostics.lastRestore={ok:false,reason:'invalid-state',gameplayModulesMs,totalMs:performance.now()-restoreStartedAt};
      return false;
    }
    const held=new Set();
    let restored=false;
    let chosenCandidateIndex=-1;
    let chosenKey=null;
    let supportLoadMs=0;
    const retain=key=>{
      if(!held.has(key)){held.add(key);restorePins.set(key,(restorePins.get(key)??0)+1);}
      return loadChunkKey(key,true);
    };
    try{
    let landing;
    const allCandidates=[state,...alternativeSpawns];
    const loadStart=performance.now();
    for(let idx=0;idx<allCandidates.length;idx++){
      const candidate=allCandidates[idx];
      const x=Number(candidate.x),z=Number(candidate.z);
      if(![x,z].every(finite))continue;
      const candKey=keyAt(x,z);
      const entry=await retain(candKey);
      if(disposed)return false;
      if(!entry)continue;
      const owners=await Promise.all([...compoundSupportOwners(entry,x,z)].map(retain));
      if(disposed)return false;
      if(owners.some(owner=>!owner))continue;
      let y=walkingSurface(entry,x,z,finite(candidate.y)?Number(candidate.y):null);
      if(y!=null&&finite(candidate.y)&&Number(candidate.y)>y+.05){
        const contact=stepContact({x,y,z},{x,z});
        if(contact&&Math.abs(contact.y-Number(candidate.y))<.05)y=contact.y;
      }
      if(y==null||finite(candidate.y)&&Math.abs(y-Number(candidate.y))>1.25||
        collisionReason(x,z,false,y,{x,z},{resolvedY:y})||!standingSupport({x,y,z},{resolvedY:y}))continue;
      landing={x,y,z};
      chosenCandidateIndex=idx;
      chosenKey=candKey;
      break;
    }
    supportLoadMs=performance.now()-loadStart;
    if(!landing){
      spawnTimingDiagnostics.lastRestore={
        ok:false,reason:'no-landing',gameplayModulesMs,supportLoadMs,
        candidateCount:allCandidates.length,candidateIndex:-1,candidateKey:null,
        totalMs:performance.now()-restoreStartedAt,
      };
      return false;
    }
    const {x,y,z}=landing;
    vehiclePositionReset();
    stride.reset();footsteps.length=0;
    player.x = x; player.z = z; player.y = y; player.groundY = y;
    player.groundSampledHit = Number.isFinite(y);
    playerMade.root.position.set(x,y,z);
    player.jumpOffset = 0; player.jumpVelocity = 0; player.jumpWasDown = false; player.jumpBufferTimer = 0;moveVelocity={x:0,z:0};autoBypass=null;autoRetry=0;
    player.yaw = finite(state.yaw) ? Number(state.yaw) : 0;
    player.pitch = finite(state.pitch) ? clamp(Number(state.pitch), -0.85, 0.55) : -0.12;
    if (finite(state.pitch)) manualPitchTouched = true;
    resetBike();
    endInteraction();
    const savedSpec=vehicleSpec(saved?.vehicleKind),savedKind=savedSpec?.id??'bike';
    const savedSprint=VEHICLE_KINDS.includes(savedKind)?vehicleProfile(savedKind).speed.sprint:savedSpec.dynamics.boostSpeed;
    if(saved?.version===1&&['ride','stopping'].includes(saved.mode)&&Number.isFinite(saved.heading)&&
       Number.isFinite(saved.speed)&&saved.speed>=0&&saved.speed<=savedSprint&&
       Number.isFinite(saved.distanceRidden)&&saved.distanceRidden>=0){
      const kind=savedKind===vehicleLoadout.modelId?savedKind:'bike';
      if(VEHICLE_KINDS.includes(kind)){
        mobility.vehicleKind=kind;
        if(!mountBike(saved.heading))mobility.vehicleKind='bike';
      }else{
        const site=universalMountSite(kind,saved.heading);
        if(!site.reason)mountUniversalVehicle(kind,saved.heading,site);
      }
    }
    player.distanceWalked = Math.max(0, Number(state.distanceWalked) || 0);
    player.safe = {x,y:player.groundY,z};playerMade.root.position.set(x,player.y,z);
    playerMade.root.rotation.y=riding()?-mobility.heading:-player.yaw; blocked = null;
    if(riding()){syncScooterVisual();ridePose();}else playerMade.pose();
    for(const npc of npcs)npc.shelter=null;
    pendingCameraPortalTransition=true;
    shadowDirty=true;syncNpcPoses();rebaseIfNeeded(); requestNeighborhood(); streetToyContext(); updateCamera(); notifyState(true);
    restored=true;
    spawnTimingDiagnostics.lastRestore={
      ok:true,reason:null,gameplayModulesMs,supportLoadMs,
      candidateCount:allCandidates.length,candidateIndex:chosenCandidateIndex,candidateKey:chosenKey,
      totalMs:performance.now()-restoreStartedAt,
    };
    return true;
    }finally{
      for(const key of held){
        const count=restorePins.get(key)-1;
        if(count)restorePins.set(key,count);else restorePins.delete(key);
      }
      if(!disposed){
        if(!restored && trimFoggedHistory){
          for(const key of neighborhood)if(!entries.has(key))void loadChunkKey(key);
        }
        evictChunks(undefined,restored);
        if(restored&&!npcs.length)lastNpcRefresh=-Infinity;
      }
    }
  }

  function dispose() {
    if (disposed) return;
    cancelFishing();
    venues.dispose();
    activeVenueSpec=null;
    pendingVenueLease=null;
    activeVenueLease?.release();
    activeVenueLease=null;
    venueSession.dispose();
    venueSupportRefs.clear();
    venueFront.removeFromParent();
    venueFront.clear();
    doorGeometry.dispose();
    doorFrame.dispose();
    doorPanel.dispose();
    doorSign.dispose();
    disposed = true;
    pendingWelcomeShaderCompiles.clear();
    welcomePrewarmStage='ready';
    welcomePrewarmPrepDone=false;
    cancelSpawnCameraWarmup();
    if(passengerView)restoreFromTaxiPassenger();
    taxiSession?.dispose();
    for(const showcase of dealerships.values())showcase.dispose();
    for(const delivery of dealerDeliveries.values())delivery.dispose();
    dealerships.clear();dealerDeliveries.clear();
    canvas.ownerDocument?.defaultView?.removeEventListener?.('blur',cancelFishing);
    canvas.ownerDocument?.removeEventListener?.('visibilitychange',cancelHiddenFishing);
    g4CinemaHud.dispose();
    if (g4WaterMicroDetail) { g4WaterMicroDetail.dispose(); g4WaterMicroDetail = null; }
    g4WaterMicroRoot = null;
    atmosphereController.clearWaterBounds();
    atmosphereController.dispose();
    if (g4CityLifeMicro) { g4CityLifeMicro.dispose(); g4CityLifeMicro = null; }
    g4TaaTiltShift.dispose();
    g4CloudShadows.dispose();
    g4ContactShadows.dispose();
    g4VolumetricAtmosphere.dispose();
    g4SimplifiedGI.dispose();
    gtao.dispose();selectiveBloom.dispose();
    riverReflection.release();
    screenReflections.dispose();
    canvas.removeEventListener?.('webglcontextlost',onBloomContextLost);
    canvas.removeEventListener?.('webglcontextrestored',onContextRestored);
    for(const id of streetPeers)removeStreetPeerPresentation(id);
    friends?.dispose();friends=undefined;
    bike.dispose();
    scooter.dispose();
    releaseUniversalVehicle();
    camera.remove(streetHandView);disposeTree(streetHandView);
    fishingVisuals.dispose();
    worldRoot.remove(streetFx);disposeTree(streetFx);
    camera.remove(handlebars);handlebars.dispose();handlebars.geometry.dispose();handlebars.material.dispose();
    vehicleOccluderGeo.dispose();
    vehicleOccluderMat.dispose();
    vehicleOccluderPool.length=0;
    traffic.dispose();
    riverBoats.dispose();
    streetCornersDisposed=true;
    pendingStreetCornerChunks.clear();
    streetCorners?.dispose();
    metroNightGlowUpdaters.clear();
    archLighting?.dispose();
    streaming.dispose();
    buildingDirectory.clear();
    renderPages.dispose();
    inflight.dispose();
    for (const entry of entries.values()) {
      disposeChunkOsmSigns(entry);
      releaseChunk(entry);
    }
    artLayerHost.dispose();
    bufferUploads.reset();
    renderPages.root.removeFromParent();
    independentShells.clear();
    frameScheduler?.cancelTask(poolEvictionTask);
    resourcePool.disposeAll();
    streetToys.dispose();
    streetHorn.dispose();
    toyHandView.removeFromParent();
    streetLife.dispose();
    worldRoot.remove(juzizhouFireworks.root);juzizhouFireworks.dispose();
    worldRoot.remove(seasonalEcology.root);seasonalEcology.dispose();
    worldRoot.remove(oldStreetVignettes.root);oldStreetVignettes.dispose();
    worldRoot.remove(oldStreetStalls.root);oldStreetStalls.dispose();
    emotePisBridge.dispose();
    ambientTransitBridge.dispose();
    if(expansionBridges){
      disposeExpansionBridges(expansionBridges);
      expansionBridges=null;
    }
    expansionBridgesPromise=null;
    clearSpawnHydrateCache();
    if(deferredEnvTimer!==null){
      clearTimeout(deferredEnvTimer);
      deferredEnvTimer=null;
    }
    wave6TransitPisLive=null;wave6TransitPisLastRefreshS=-Infinity;
    gradingModels.clear();
    contactShadows.dispose();
    ambientLife.dispose();
    for (const npc of npcs) { unindexNpc(npc); npcRigPool.remove(npc.root); disposeTree(npc.root); }
    npcs.length = 0;citizens.clear();npcWidthTasks.clear();corridors.clear();
    bodies.length=0;localNpcBodies.length=0;frameContext.beginFrame();
    if (routeLine) { worldRoot.remove(routeLine); disposeTree(routeLine); routeLine = null; }
    disposeDeliveryPickupMarker();
    playerDecorations.dispose();
    playerMade.disposeFoodProps?.();
    worldRoot.remove(playerMade.root); disposeTree(playerMade.root);
    for (const material of [groundMat, bridgeMat, shoreMat, waterCutMat]) material.dispose();
    cityWeather.dispose();cityWater.dispose();environmentKit.dispose();streetLighting.dispose();streetscapeKit.dispose();cityClouds.dispose();coverArray.dispose();
    farSkyline?.dispose();farAtmosphere.dispose();
    for (const material of surfaceMaterials.values())material.dispose();
    for (const material of roadOffsetMaterials.values())material.dispose();
    roadOffsetMaterials.clear();
    materialGrain.dispose();
    reliefUnitBox?.dispose();reliefUnitBox=null;
    worldRoot.remove(peopleBatch.root);peopleBatch.dispose();cityBuildingKit.dispose();heritageKit.dispose();sourceModelKit.dispose();nonGeoPropKit.dispose();wuyiKit.dispose();squareForegroundKit.dispose();surfaces.dispose();materials.dispose();lighting.dispose();heightRiverFog.dispose();
    garageDisplay?.dispose();canopyFoliage?.dispose();sceneryShadow.dispose();cascades.release();renderer.dispose();
  }

  function measureSpawnClearance(origin, yaw, maxMeters = 5.0) {
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    const eyeY = origin.y + CHARACTER_BODY.eyeY;
    const occluders = cameraOccludersAt({ x: origin.x, y: eyeY, z: origin.z }, maxMeters + 3);
    taxiTmpVecA.set(origin.x - renderOriginX, eyeY, origin.z - renderOriginZ);
    taxiTmpVecB.set(fx, 0, fz).normalize();
    taxiRaycaster.set(taxiTmpVecA, taxiTmpVecB);
    taxiRaycaster.near = 0.05; taxiRaycaster.far = maxMeters;
    const hit = findFirstOpaqueHit(taxiRaycaster, occluders, { doubleSided: true });
    const centerHitDistance = hit ? hit.distance : Infinity;
    const targetPt = { x: origin.x + fx * maxMeters, y: origin.y, z: origin.z + fz * maxMeters };
    const walk = bodyWalk(origin, targetPt, { countProbes: false });
    const capsuleFirstHitDistance = walk.allowed
      ? Infinity
      : (walk.last ? Math.hypot(walk.last.x - origin.x, walk.last.z - origin.z) : 0);
    return { yaw, centerHitDistance, capsuleFirstHitDistance, clear: Math.min(centerHitDistance, capsuleFirstHitDistance) >= maxMeters };
  }

  syncG4ProfileAndQuality();
  syncShadowPolicy();
  heightRiverFog.attach(scene);
  resize();
  if (!Object.keys(chunkSources).length) {
    blocked = { code: 'manifest-empty', message: 'manifest 没有地理分块；未生成虚构长沙底图，当前无法行走。' };
    emitNotice(blocked.message, blocked);
  } else if (![start.x, start.z].every(finite)) {
    blocked = { code: 'invalid-start', message: 'manifest.start 缺少有效的世界坐标。' };
  } else {
    player.x = Number(start.x); player.z = Number(start.z);
    if(inWuyi(player.x,player.z)){
      const wuyiOrientation=resolveSpawnOrientation('wuyi',{yaw:wuyiStart.yaw,pitch:player.pitch});
      player.yaw=wuyiOrientation?.adjusted?wuyiOrientation.yaw:wuyiStart.yaw;
      if(wuyiOrientation?.adjusted&&Number.isFinite(wuyiOrientation.pitch)){
        player.pitch=clampCameraPitch(wuyiOrientation.pitch);
      }
    }
    if(!manualPitchTouched&&camera.aspect<0.75){
      const portraitPitch=resolvePortraitInitialPitch(camera,{basePitch:player.pitch,orbitMeters:orbitDistance,eyeHeight:playerAnchors.eyeY,targetHeight:playerAnchors.shoulderY});
      if(portraitPitch.adjusted)player.pitch=portraitPitch.pitch;
    }
    const [ix, iz] = toIndex(player.x, player.z);
    const startKey = `${ix}_${iz}`;
    const welcomeChunkKey = WELCOME_DIRECTOR_CONFIG.requiredChunk;
    if (welcomePreview && canUseWelcomeDirector() && chunkSources[welcomeChunkKey] && welcomeChunkKey !== startKey) {
      spawnChunkHydrated = false;
      const fallbackY = Number.isFinite(manifest?.origin?.y)
        ? Number(manifest.origin.y)
        : (Number.isFinite(start.y) ? Number(start.y) : 35);
      player.y = fallbackY;
      player.groundY = fallbackY;
      player.groundSampledHit = false;
      player.safe = { x: player.x, y: fallbackY, z: player.z };
      playerMade.root.position.set(player.x, player.y, player.z);
      playerMade.root.rotation.y = -player.yaw;
      const welcomeEntry = await loadChunkKey(welcomeChunkKey, true);
      if (!disposed) await yieldMacrotask();
      if (welcomeEntry && (frameScheduler || typeof startupWindow?.requestAnimationFrame === 'function')) {
        streaming.beginStartup(welcomeEntry.key);
      }
      requestNeighborhood(); streetToyContext(); updateCamera();
    } else {
      const entry = await loadChunkKey(startKey,true);
      const groundY = sampleTerrain(entry, player.x, player.z);
      if (groundY == null) {
        blocked = { code: chunkSources[startKey] ? 'start-chunk-invalid' : 'start-chunk-missing', key: startKey,
          message: chunkSources[startKey] ? '起点地形未能加载，无法安全移动。' : `起点分块 ${startKey} 不在 manifest 中，无法安全移动。` };
        emitNotice(blocked.message, blocked);
      } else {
        player.y = groundY; player.groundY = groundY; player.groundSampledHit = true; player.safe = { x: player.x, y: groundY, z: player.z };
        if(inWuyi(player.x,player.z)){
          const clearance=selectClearSpawnYaw(player.yaw,yaw=>measureSpawnClearance({x:player.x,y:groundY,z:player.z},yaw,5.0),{minClearanceMeters:5.0});
          player.yaw=clearance.yaw;
          spawnClearanceEvidence=clearance;
        }
        playerMade.root.position.set(player.x, player.y, player.z);
        spawnNpcs(entry);
        playerMade.root.rotation.y=-player.yaw;
        if(frameScheduler||typeof startupWindow?.requestAnimationFrame==='function')streaming.beginStartup(entry.key);
        requestNeighborhood(); streetToyContext(); updateCamera();
      }
    }
  }
  if (!welcomePreview) {
    void ensureExpansionBridgesLoaded().catch(()=>{});
    await ensureChangshaBuildingInteriors().catch(()=>{});
  }
  syncRealtimeClock(undefined, false);
  syncG4Environment(0);
  notifyState(true);
  if (initialWelcomePreview && !disposed && typeof lighting.warmEnvironmentStep === 'function') {
    const runDeferredEnvStep = () => {
      deferredEnvTimer = null;
      if (disposed) return;
      const done = lighting.warmEnvironmentStep();
      if (!done && !disposed) {
        deferredEnvTimer = setTimeout(runDeferredEnvStep, 0);
      }
    };
    deferredEnvTimer = setTimeout(runDeferredEnvStep, 0);
  }
  function setCameraFov(value){
    camera.fov=clamp(Number(value)||65,32,85);
    if(!photoMode)baseFov=camera.fov;
    camera.updateProjectionMatrix();
    if(photoMode){fitPortrait();updateCamera();}
  }
  function getStreamingStatus() {
    const neighborhoodReady = neighborhood.size > 0 && [...neighborhood].every(key => entries.has(key));
    const welcomeSnapshot = canUseWelcomeDirector() ? syncWelcomeDirectorReadiness() : null;
    const reqChunk = welcomeDirectorConfig.requiredChunk;
    const reqEntry = entries.get(reqChunk);
    const welcomeChunksReady = canUseWelcomeDirector()
      ? (welcomeSnapshot?.mode === 'welcome'
          ? welcomeSnapshot.requiredReady
          : Boolean(reqEntry && !reqEntry.welcomeLite && !isStaleScenicChunk(reqEntry) && !failed.has(reqChunk)))
      : neighborhoodReady;
    let welcomeHeroReady = neighborhoodReady;
    if (canUseWelcomeDirector() && welcomeSnapshot?.mode === 'welcome') {
      if (mobile) {
        const skylineChunk = welcomeDirectorConfig.mobileSkylineChunk;
        const lowMemory = Boolean(memoryGovernor?.getSnapshot().stopPrefetch);
        const hasSkylineAsset = Boolean(skylineChunk && chunkSources[skylineChunk]);
        if ((lowMemory && mobileWelcomeSkylineState.status !== 'inflight') || mobileWelcomeSkylineState.status === 'exhausted' || !hasSkylineAsset) {
          welcomeHeroReady = Boolean(welcomeSnapshot.requiredReady);
        } else {
          welcomeHeroReady = Boolean(welcomeSnapshot.requiredReady && entries.has(skylineChunk));
        }
      } else {
        welcomeHeroReady = Boolean(welcomeSnapshot.requiredReady && neighborhoodReady);
      }
    }
    const streamProgress = inflight.getProgress?.() ?? null;
    const cancelledStale = Number.isFinite(streamProgress?.cancelledStale) ? streamProgress.cancelledStale : null;
    const recentCancels = (inflight.getDiagnostics?.() ?? []).filter(d => d && d.cancelReason).slice(-30).map(d => ({ key: d.key, reason: d.cancelReason, consumers: d.consumers }));
    return {
      loadedChunks: entries.size,
      inflightChunks: inflight.size,
      failedChunks: failed.size,
      cancelledStale,
      recentCancels,
      neighborhoodReady,
      welcomeChunksReady,
      welcomeHeroReady,
      welcomeShadersReady: !renderer.compile || welcomeShadersReady || welcomeCoverRevealed || !welcomePreview,
      spawnTiming: {
        lastRestoreHome: spawnTimingDiagnostics.lastRestoreHome,
        lastHydrate: spawnTimingDiagnostics.lastHydrate,
        lastRestore: spawnTimingDiagnostics.lastRestore,
      },
    };
  }

  function restoreClockState(saved, options = undefined) {
    const result = restoreClock(saved, options);
    if (welcomeSavedState) {
      welcomeSavedState.clock = getClockState({ roaming: true });
      welcomeSavedState.weather = weather;
      welcomeSavedState.facade = [facadeGlowCurrent, facadeGlowFrom, facadeGlowTarget, facadeGlowElapsed, facadeGlowDuration];
    }
    return result;
  }

  function controls(){
    const api={ update, render, resize, pumpStreaming:pumpStreaming, retryStreaming, setWelcomePreview, hasBuiltNeighborhood:()=>neighborhood.size>0 && [...neighborhood].every(key=>entries.has(key)), quickTravelTo, setClockHour, resetRealtimeClock, setClockPlaying:setTimeFlow, setTimeMode:setTime, planWuyiReturnToSurface, getWuyiLocationAt, setDeliveryPickupMarker, prepareRide, commitRide, requestBikeToggle, ringBikeBell, requestBikeDismount, planWalkingRoute, planPlaceRoute, stopMovement, setCameraFov, setPhotoAspect, setTime, setTimeFlow, setTimeOfDay, restoreClock:restoreClockState, setClockSuspended(value){clockSuspended=Boolean(value);}, setWeather, setQuality, setCameraMode, setPhotoMode, setPhotoView, setPlayerAppearance, endInteraction, capture, setRoute, setAutoWalk, restore, interact, dispose };
    Object.defineProperty(api,'getExpansionBridges',{
      value:()=>expansionBridges,
      enumerable:false,
    });
    Object.defineProperty(api,'ensureExpansionBridgesLoaded',{
      value:ensureExpansionBridgesLoaded,
      enumerable:false,
    });
    Object.defineProperty(api,'ensureSpawnChunkHydrated',{
      value:hydrateSpawnChunk,
      enumerable:false,
    });
    Object.defineProperty(api,'prefetchChunk',{
      value:prefetchChunk,
      enumerable:false,
    });
    Object.defineProperty(api,'requestWuyiInteriorHydrate',{
      value:requestWuyiInteriorHydrate,
      enumerable:false,
    });
    Object.defineProperty(api,'setWelcomeCoverRevealed',{
      value:setWelcomeCoverRevealed,
      enumerable:false,
    });
    Object.defineProperty(api,'getNonGeoPropEvidence',{
      value:()=>nonGeoPropKit.evidence(),
      enumerable:false,
    });
    return api;
  }
  const apiControls=controls();
  const debugHost=exposeWorldDebug({}, {
    getScenicArrival,getTravelState,traffic,streetscapeKit,entries,player,
    getWuyiLocationAt,getWuyiUndergroundMap,get spatialRevision(){return spatialRevision;},npcs,bikeSite,riding,
    mobility,ambienceAtPlayer,placeBindings,registeredPlacesForMap,pois,fittedConnections,
    SCENIC_DATA,scenicDestination,get walkingGraphCache(){return walkingGraphCache;},walkingSurface,findEntry,stepContact,
    bodyWalk,staticWalk,standingSupportAt,walkCorridorEvidence,sourceFootprintEvidence,connectionPath,
    getInteractionCandidate,getPlaceInteractionCandidate,start,mobilityState,get weather(){return weather;},inflight,
    get blocked(){return blocked;},nearestPoi,authoredSurface,currentPlace,get visitConnectionRevision(){return visitConnectionRevision;},set visitConnectionRevision(v){visitConnectionRevision=v;},get visitConnections(){return visitConnections;},set visitConnections(v){visitConnections=v;},
    playerMade,get moveVelocity(){return moveVelocity;},questPassageSpaceId,poiObjectId,get cameraMode(){return cameraMode;},get photoMode(){return photoMode;},
    camera,get baseFov(){return baseFov;},get photoOptions(){return photoOptions;},get photoAim(){return photoAim;},get timeMode(){return timeMode;},getClockState,
    get routePoints(){return routePoints;},size,sourceModelKit,heritageKit,citizenSnapshot,npcId,
    sampleTerrain,buildingsAt,furnitureAt,waterAt,syncNpcBatch,riverBoats,
    archRibEvidence,ecologyEnabled,get routeLine(){return routeLine;},ACTOR_BODY,wuyiKit,peopleBatch,
    environmentKit,surfaces,cityBuildingKit,materials,cityColourEvidence:colourEvidence,renderer,
    lighting,cityWeather,scene,get playerUnderBridge(){return playerUnderBridge;},streetLighting,get renderOriginX(){return renderOriginX;},
    get renderOriginZ(){return renderOriginZ;},get cameraFeetY(){return cameraFeetY;},cameraRig,worldRoot,npcRigPool,THREE,SCENIC_QUERY_LAYER,
    isDecorativeVisual,vehicleRoots:[bike.root,scooter.root],nearestFootSurface,updateCamera,photoSubjects,get qualityMode(){return qualityMode;},
    getLastCapture
  });
  const baseGetRenderStats=()=>debugHost.getRenderStats();
  const extendedGetRenderStats=()=>{
    const base=baseGetRenderStats();
    const activeQuality=qualityGovernor?.getState?.()?.effectiveTier??qualityMode;
    const dpr=Number(typeof renderer.getPixelRatio==='function'?renderer.getPixelRatio():pixelRatio);
    const vehicleEvidence=typeof traffic.evidence==='function'?traffic.evidence():null;
    const vehicleCount=Number(vehicleEvidence?.activeVehicles??vehicleEvidence?.vehicles??0);
    const counts=Object.freeze({
      drawCalls:base.calls,
      triangles:base.triangles,
      pointLights:base.pointLights,
      visiblePointLights:base.visiblePointLights,
      activeChunks:base.activeChunks,
      npcs:npcs.length,
      vehicles:vehicleCount,
      geometries:Number(renderer.info?.memory?.geometries??0),
      textures:Number(renderer.info?.memory?.textures??0),
    });
    return Object.freeze({
      ...base,
      quality:activeQuality,
      activeQuality,
      dpr:Number.isFinite(dpr)?Number(dpr.toFixed(4)):1,
      frameIndex:renderFrameCount,
      counts,
    });
  };
  for(const key of Object.keys(debugHost))apiControls[key]=debugHost[key];
  const wrappedDebug=Object.create(debugHost.debug);
  Object.defineProperty(wrappedDebug,'getRenderStats',{
    value:extendedGetRenderStats,
    enumerable:false,
    writable:false,
    configurable:false,
  });
  Object.defineProperty(apiControls,'debug',{value:wrappedDebug});
  Object.defineProperty(apiControls,'getRenderStats',{
    value:extendedGetRenderStats,
    enumerable:false,
    writable:false,
    configurable:false,
  });
  const world=apiControls;
  Object.defineProperties(world.debug,{
    actorSpatialGridEnabled:{get:()=>actorSpatialGrid.enabled,set:enabled=>{actorSpatialGrid.enabled=enabled;}},
    inspectActorSpatialGrid:{value:bounds=>actorSpatialGrid.queryInto(bounds,[]).map(entry=>entry.id)},
    qualityGovernor:{get:()=>qualityGovernor},
    artLayerHost:{get:()=>artLayerHost},
    spawnTiming:{get:()=>({
      lastRestoreHome:spawnTimingDiagnostics.lastRestoreHome,
      lastHydrate:spawnTimingDiagnostics.lastHydrate,
      lastRestore:spawnTimingDiagnostics.lastRestore,
    })},
    squareForeground:{get:()=>squareForegroundKit.evidence()},
    g4CinemaHud:{get:()=>g4CinemaHud},
    g4:{get:()=>({
      simplifiedGI:g4SimplifiedGI,
      volumetricAtmosphere:g4VolumetricAtmosphere,
      cloudShadows:g4CloudShadows,
      taaTiltShift:g4TaaTiltShift,
      contactShadows:g4ContactShadows,
      materialGrain,
      waterGlint:waterGlintHandle,
      waterMicroDetail:g4WaterMicroDetail,
      cityLifeMicro:g4CityLifeMicro,
      cinemaHud:g4CinemaHud,
    })},
    wave6:{get:()=>({
      fireworks:juzizhouFireworks,
      seasonalEcology,
      oldStreetVignettes,
      oldStreetStalls,
      vignetteSites:OLD_STREET_VIGNETTE_SITES,
      getTransitPisLive:()=>wave6TransitPisLive,
      setDate:date=>{wave6DateOverride=date instanceof Date&&Number.isFinite(date.getTime())?new Date(date.getTime()):null;},
      setSeasonalEcologyEnabled:flag=>{seasonalEcologyExplicit=typeof flag==='boolean'?flag:null;seasonalEcology.root.visible=isSeasonalEcologyEnabled();},
      setReducedMotion:flag=>{
        wave6ReducedMotionOverride=typeof flag==='boolean'?flag:null;
        const rm=isWave6ReducedMotion();
        lastWave6ReducedMotion=rm;
        juzizhouFireworks.setReducedMotion(rm);
        seasonalEcology.setReducedMotion(rm);
        oldStreetVignettes.setReducedMotion(rm);
        oldStreetStalls.setReducedMotion(rm);
        wave6TransitPisLastRefreshS=-Infinity;
      },
    })},
  });
  function cancelHiddenFishing(){
    if(canvas.ownerDocument?.hidden)cancelFishing();
  }
  canvas.ownerDocument?.defaultView?.addEventListener?.('blur',cancelFishing);
  canvas.ownerDocument?.addEventListener?.('visibilitychange',cancelHiddenFishing);
  function getNearbyBuildingDirectory(x = player.x, z = player.z, maxDistanceM = 28, limit = 8) {
    const rawRadius = Number(maxDistanceM);
    const rawLimit = Number(limit);
    return buildingDirectory.queryNearby({
      x,
      z,
      maxDistanceM: Number.isFinite(rawRadius) && rawRadius > 0 ? rawRadius : 28,
      limit: Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 8,
    });
  }

  // Additional queries preserve the published enumerable control surface.
  return Object.defineProperties(world,{
    getNearbyBuildingDirectory:{value:getNearbyBuildingDirectory},
    getAtmosphereEvidence:{value:()=>atmosphereController.getEvidence()},
    getVenueSessionSnapshot:{value:()=>venueSession.getSnapshot()},
    setArtProfile:{value:setArtProfile},
    syncPrivateGarage:{value:syncPrivateGarage},
    garageDeparture:{value:garageDeparture},
    restoreHomeSpawn:{value:restoreHomeSpawn},
    mountGarageVehicle:{value:mountGarageVehicle},
    getGarageParkedVehicle:{value:()=>mobility.parked&&{...mobility.parked}},
    removeParkedGarageVehicle:{value:kind=>{
      if(riding()||mobility.parked?.vehicleKind!==kind)return;
      if(parkedUniversal?.vehicleId===kind){
        parkedUniversal.dispose();parkedUniversal=null;
      }else if(kind==='scooter')scooter.root.visible=false;
      mobility.parked=null;
    }},
    getDriverMotion:{value:getDriverMotion},
    getBetaRenderState:{value:()=>({dpr:pixelRatio,activeQuality:qualityMode,residentChunks:entries.size,...getStreamingStatus()})},
    getProductionVenues:{value:()=>VENUES.map(v=>({id:v.id,portalId:v.portalId,name:v.name,kind:v.kind,door:v.door?{...v.door}:null}))},
    insideVenue:{get:()=>Boolean(venues.instance)},
    getVenueInteraction:{value:getVenueInteraction},
    enterVenue:{value:enterVenue},
    exitVenue:{value:exitVenue},
    issueVenueServiceToken:{value:venues.issueServiceToken},
    venueServicePosition:{value:venueServicePosition},
    reactToNightMarketFood:{value:reactToNightMarketFood},
    getFishMarketPricing:{value:()=>({shopId:'dufu-fishing'})},
    setVehicleLoadout:{value:setVehicleLoadout},
    canMountVehicle:{value:canMountVehicle},
    requestVehicleMount:{value:requestVehicleMount},
    findDealership:{value:findDealership},
    stageDealerVehicle:{value:stageDealerVehicle},
    openTaxiSession:{value:openTaxiSession},
    syncTaxiPassenger:{value:syncTaxiPassenger},
    setTaxiLanding:{value:setTaxiLanding},
    getRideDisplay:{value:getRideDisplay},
    getDeliveryEvidence:{value:getDeliveryEvidence},
    getStreetLifeSpots:{value:streetLife.getStreetLifeSpots},
    findNearbyStreetLife:{value:streetLife.findNearbyStreetLife},
    applyBrandSlot:{value:streetLife.applyBrandSlot},
    getOsmSignSummary:{value:()=>{
      let signCount=0,triangleCount=0,chunkCount=0;
      const chunks=[];
      for(const entry of entries.values()){
        if(!entry.osmSigns||entry.osmSigns.count<=0)continue;
        chunkCount++;
        signCount+=entry.osmSigns.count;
        triangleCount+=entry.osmSigns.triangleCount??0;
        chunks.push({key:entry.key,count:entry.osmSigns.count,triangleCount:entry.osmSigns.triangleCount??0});
      }
      return {chunkCount,signCount,triangleCount,maxSignsPerChunk:CHUNK_OSM_SIGN_MAX,chunks};
    }},
    getStreetPlayState:{value:getStreetPlayState},
    getNearestVehicle:{value:getNearestVehicle},
    getSharedRideCandidate:{value:(mode,id)=>vehicleCandidate(mode,id)},
    foodPlay:{value:foodPlay},
    getFoodPlay:{value:()=>foodPlay},
    actStreetPlay:{value:actStreetPlay},
    exitStreetPlay:{value:exitStreetPlay},
    setFishingLoadout:{value:setFishingLoadout},
    setFishingAudio:{value:audio=>{cityAudio=audio;}},
    cancelFishing:{value:cancelFishing},
    applyStreetEconomyEffects:{value:applyStreetEconomyEffects},
    getStreetToyState:{value:streetToys.getState},
    restoreStreetToyEquipment:{value:streetToys.restoreEquipment},
    setStreetPeerPresentation:{value:setStreetPeerPresentation},
    applyStreetPeerToyAction:{value:streetToys.applyPeerAction},
    removeStreetPeerPresentation:{value:removeStreetPeerPresentation},
    attachFriends:{value:create=>{
      for(const id of streetPeers)removeStreetPeerPresentation(id);
      if(friends)cancelFishing();
      friends?.dispose();
      friends=create({scene,surfaces,onDisconnect:cancelFishing});
      return friends;
    }},
    inspectFriends:{value:()=>friends?.inspect()??[]},
    triggerSocialEmote:{value:triggerSocialEmote},
    getSocialEmoteState:{value:getSocialEmoteState},
    createPairEmoteConsent:{value:createPairConsent},
    getTransitPisSummary:{value:getTransitPisSummary},
    isSpawnChunkHydrated:{value:()=>isSpawnChunkReady()},
    scheduleSpawnCameraWarmup:{value:scheduleSpawnCameraWarmup},
    recoverNearby:{value:recoverNearby},
    getTaxiCameraEvidence:{value:()=>taxiCameraEvidence?{...taxiCameraEvidence}:null},
    getSpawnClearanceEvidence:{value:()=>spawnClearanceEvidence?{...spawnClearanceEvidence}:null},
    getBlockedSegmentsEvidence:{value:()=>({goalGeneration:routeGoalGeneration,replanCount:autoReplanCount,replanInFlight,entries:[...blockedSegments.values()].map(e=>({...e}))})},
    getRouteDiagnostics:{value:()=>lastRouteDiagnostics?{...lastRouteDiagnostics}:null},
    getPassageCameraEvidence:{value:()=>passageCameraEvidence?{...passageCameraEvidence}:null},
    getThirdPersonCameraEvidence:{value:()=>{
      const rig=cameraRig.getEvidence();
      if(!rig||cameraMode!=='third'||venues.instance||photoMode)return null;
      // Passage cameras bypass street avoidance. Measure framing after the final arm sweep.
      const evidence={...structuredClone(rig),...thirdPersonCameraEvidence};
      if(passageCameraEvidence){
        camera.updateWorldMatrix(true,false);
        const crownY=playerMade.getBodyAnchors?.().crownY??CHARACTER_BODY.crownY;
        evidence.headAndFeetVisible=playerMade.root.visible&&[0,crownY].every(height=>{
          const p=new THREE.Vector3(player.x-renderOriginX,player.y+height,player.z-renderOriginZ).project(camera);
          return Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=1;
        });
      }
      return {...evidence,
        matrixWorld:camera.matrixWorld.toArray(),projectionMatrix:camera.projectionMatrix.toArray()};
    }},
    getAutoWalkDiagnostics:{value:()=>({trace:autoWalkTrace.slice(),recoveryAttempts:autoRecoveryAttempts,stallTime,noProgressSec:Number(autoNoProgressSec.toFixed(2)),vehicleYieldSec:Number(autoVehicleYieldSec.toFixed(2))})},
    getVenueEntryDiagnostics:{value:()=>venueEntryDiagnostics?{...venueEntryDiagnostics}:null},
  });
}
