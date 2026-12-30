export function createWorldDebug(context){
  const getRenderStats=()=>{
    let pointLights=0,visiblePointLights=0;
    if(typeof context.scene?.traverse==='function'){
      context.scene.traverse(obj=>{
        if(!obj||!obj.isPointLight)return;
        pointLights+=1;
        let visible=obj.visible!==false,parent=obj.parent;
        while(visible&&parent){
          if(parent.visible===false)visible=false;
          parent=parent.parent;
        }
        if(visible)visiblePointLights+=1;
      });
    }
    const px=Number(context.player?.x),pz=Number(context.player?.z);
    const entry=Number.isFinite(px)&&Number.isFinite(pz)&&typeof context.findEntry==='function'?context.findEntry(px,pz):null;
    let chunkKey=entry?.key??null;
    if(chunkKey===null&&Number.isFinite(px)&&Number.isFinite(pz)&&Number.isFinite(context.size)&&context.size>0){
      chunkKey=`${Math.floor(px/context.size)}_${Math.floor(pz/context.size)}`;
    }
    let groundY=Number.isFinite(context.player?.groundY)?context.player.groundY:null;
    if(groundY===null&&Number.isFinite(px)&&Number.isFinite(pz)){
      const sampled=typeof context.walkingSurface==='function'
        ? context.walkingSurface(entry,px,pz,context.player?.y)
        : (typeof context.sampleTerrain==='function'?context.sampleTerrain(entry,px,pz):null);
      if(Number.isFinite(sampled))groundY=sampled;
    }
    const cameraY=Number(context.camera?.position?.y);
    const cameraClearance=Number.isFinite(cameraY)&&Number.isFinite(groundY)?Number((cameraY-groundY).toFixed(4)):null;
    const weatherEvidence=typeof context.cityWeather?.evidence==='function'?context.cityWeather.evidence():null;
    const rainInstances=Number(weatherEvidence?.instances??weatherEvidence?.rainCount??0);
    return {
      calls:Number(context.renderer?.info?.render?.calls??0),
      triangles:Number(context.renderer?.info?.render?.triangles??0),
      pointLights,
      visiblePointLights,
      rainInstances,
      activeChunks:Number(context.entries?.size??0),
      chunkKey,
      groundY,
      cameraClearance,
    };
  };
  let cachedArrivalsKey = null;
  let cachedArrivalsAt = -Infinity;
  let cachedArrivals = [];
  const debug={
    getScenicArrival:context.getScenicArrival,
    getTravelState:context.getTravelState,
    getSignalTraffic:context.traffic.signalVehicles,
    getIntersectionSignalTime:context.streetscapeKit.getSignalTime,
    getEyeLevelStreetscape:()=>[...context.entries.values()].map(e=>({chunkKey:e.key,...e.streetscape?.eyeLevel})),
    getMapPose:()=>({x:context.player.x,z:context.player.z,yaw:context.player.yaw}),
    getWuyiLocationAt:context.getWuyiLocationAt,
    getWuyiUndergroundMap:context.getWuyiUndergroundMap,
    getLocalMapRevision:()=>context.spatialRevision,
    getNpcMapPositions:()=>context.npcs.filter(n=>n.root.visible).map(n=>({x:n.root.position.x,z:n.root.position.z})),
    inspectBikeSite:()=>context.bikeSite(context.player,context.riding()?context.mobility.heading:context.player.yaw),
    inspectVehicleMotion:()=>{const {stunt,stuntPhase,slip,recovery,wheelieHold,wheelieSpent,motionPitch,pitchRate}=context.mobility;
      return {stunt,stuntPhase,slip,recovery,wheelieHold,wheelieSpent,motionPitch,pitchRate};},
    getHistoricStreetsEvidence:()=>[...context.entries.values()].flatMap(e=>{
      const historic=e.streetscape?.historic;
      if(!historic?.drawCalls)return [];
      const {gates,memorials,colliders,drawCalls,mesh}=historic;
      return [{owner:e.key,gates,memorials,colliders,drawCalls,lanternGlow:mesh.material.emissiveIntensity}];
    }),
    getAmbience:context.ambienceAtPlayer,
    getPlaceBindings:()=>context.placeBindings.evidence(),
    getMapPlaces:()=>context.registeredPlacesForMap(context.pois,context.placeBindings.evidence(),context.fittedConnections({entrancesOnly:true})),
    getScenicRoutes:()=>context.SCENIC_DATA.areas,
    getScenicEvidence:()=>[...context.entries.values()].flatMap(e=>e.scenicArrivalEvidence??[]),
    getPlaceDestination:poi=>context.scenicDestination(poi,context.player,context.placeBindings)??context.placeBindings.destination(poi,{records:context.walkingGraphCache?.revision===context.spatialRevision?context.walkingGraphCache.connections:context.fittedConnections(),from:context.player}),
    inspectStepContact:(from,to)=>{const checks=[],baseY=context.walkingSurface(context.findEntry(to.x,to.z),to.x,to.z,from.y);return{baseY,contact:context.stepContact(from,to,baseY,checks),checks};},
    traceWalk:(a,b,options)=>options?.body?context.bodyWalk(a,b,{countProbes:false}):context.staticWalk(a,b),
    getStandingSupport:context.standingSupportAt,
    getWalkingSurfaceAt:p=>context.walkingSurface(context.findEntry(p.x,p.z),p.x,p.z,p.y),
    getVisibleSurfaceEvidence:()=>[...context.entries.values()].map(e=>({owner:e.key,...e.visibleSurfaceOwnership})),
    getWalkCorridorEvidence:context.walkCorridorEvidence,
    getWalkConnectionEvidence:()=>({revision:context.spatialRevision,supportCompilations:context.sourceFootprintEvidence(),records:(context.walkingGraphCache?.revision===context.spatialRevision?context.walkingGraphCache.connections:context.fittedConnections()).map(r=>({...r,corridorId:context.connectionPath(context.entries.get(r.owner),r.id)?.id??null})),network:context.walkingGraphCache?.revision===context.spatialRevision?context.walkingGraphCache.evidence:null}),
    getInteractionCandidate:context.getInteractionCandidate,
    getPlaceInteractionCandidate:context.getPlaceInteractionCandidate,
    getSurfaceEvidence:()=>[...context.entries.values()].flatMap(e=>e.surfaceEvidence),
    getState: () => {
    if (!Number.isFinite(context.player.x) || !Number.isFinite(context.player.groundY)) return { x: Number.isFinite(context.player.x) ? context.player.x : (Number(context.start.x) || 0), y: 0, z: Number.isFinite(context.player.z) ? context.player.z : (Number(context.start.z) || 0), groundHit: false, groundY: null, yaw: Number.isFinite(context.player.yaw) ? context.player.yaw : 0, pitch: Number.isFinite(context.player.pitch) ? context.player.pitch : -0.12, distanceWalked: 0,
      mobility:context.mobilityState(),weather:context.weather, activeChunks: context.entries.size, npcCount: context.npcs.length, nearestPoi: null, loading: context.inflight.size > 0, blocked: context.blocked ? { ...context.blocked } : null };
    const poi = context.nearestPoi(),surface=context.authoredSurface(context.player.x,context.player.z,context.player.groundY),place=context.currentPlace(surface);
    if(context.visitConnectionRevision!==context.spatialRevision){context.visitConnections=context.fittedConnections({entrancesOnly:true});context.visitConnectionRevision=context.spatialRevision;}
    const visitPosition={x:context.player.x,y:context.player.groundY,z:context.player.z};
    const arrNow=performance.now();
    const movingFast=Math.hypot(context.moveVelocity?.x??0,context.moveVelocity?.z??0)>0.25;
    const grid=movingFast?6:1;
    const ttl=movingFast?2500:500;
    const arrKey=`${Math.round(visitPosition.x/grid)}_${Math.round(visitPosition.z/grid)}_${context.spatialRevision}_${place?.objectId??''}`;
    let arrivals;
    if(arrKey===cachedArrivalsKey && arrNow-cachedArrivalsAt<ttl){
      arrivals=cachedArrivals;
    }else{
      arrivals=context.placeBindings.arrivals(visitPosition,{records:context.visitConnections,place,canReach:p=>context.bodyWalk(visitPosition,p,{countProbes:false}).allowed});
      cachedArrivalsKey=arrKey;
      cachedArrivalsAt=arrNow;
      cachedArrivals=arrivals;
    }
    const visitTargets=context.placeBindings.publicDestinations(visitPosition,{records:context.visitConnections});
    for(const area of context.SCENIC_DATA.areas){const target=context.scenicDestination({id:area.poiId},visitPosition,context.placeBindings);if(target)visitTargets[area.poiId]={world:target.world,pointRole:target.role,objectId:area.objectId,connectionId:target.connectionId,public:target.public};}
    return { ...context.getTravelState(), groundHit: context.player.groundSampledHit === true, groundY: context.player.groundY, pitch: context.player.pitch, distanceWalked: context.player.distanceWalked,bodyYaw:context.playerMade.root.rotation.y,velocity:{...context.moveVelocity},
      activeChunks: context.entries.size, npcCount: context.npcs.length,
      place,arrivals,visitTargets,questPassageSpaceId:context.questPassageSpaceId(surface),
      nearestPoi: poi ? { id: poi.id ?? null, name: poi.name ?? '',objectId:context.poiObjectId(poi),pointRole:'representative',eligibleVisit:!place?.objectId||place.objectId===context.poiObjectId(poi),distance: Math.hypot(Number(poi.world.x) - context.player.x, Number(poi.world.z) - context.player.z) } : null,
      cameraMode:context.cameraMode, cameraFov:context.photoMode?context.camera.fov:context.baseFov, photoMode:context.photoMode, photoView:context.photoOptions.view||null, photoAim:context.photoAim?{yaw:context.photoAim.yaw,pitch:context.photoAim.pitch}:null, time: context.timeMode, clock: context.getClockState(), weather:context.weather, routePointCount: context.routePoints.length };
  },
    getPublicElevatedAreaMap:()=>[...context.entries.values()].flatMap(e=>(e.elevatedPublicAreas??[]).map(({id,sourceKey,polygon,holes})=>({id,sourceKey,polygon,holes}))),
    getLocalMap:()=>{const local=[...context.entries.values()].filter(e=>Math.abs(e.originX+context.size/2-context.player.x)<context.size&&Math.abs(e.originZ+context.size/2-context.player.z)<context.size);return{roads:local.flatMap(e=>e.roads.filter(r=>!r.areaSpine)),areas:local.flatMap(e=>[...(e.publicAreas??[]),...(e.elevatedPublicAreas??[])]),water:local.flatMap(e=>e.water),buildings:local.flatMap(e=>[...e.buildings,...context.sourceModelKit.mapBuildings(e),...context.heritageKit.mapBuildings(e)])};},
    getCitizenState:context.citizenSnapshot,
    getNpcStates:()=>context.npcs.map(n=>({id:context.npcId(n),name:n.name,companionId:n.companionId??null,activity:{kind:n.citizen.activity.kind,remaining:n.citizen.activity.remaining,cycle:n.citizen.activity.cycle,heading:n.citizen.activity.heading,heldBy:Object.keys(n.citizen.interruptions)},direction:n.direction,profileSpeed:n.speed,identitySeed:n.citizen.profile.seed,heading:n.root.rotation.y,initialized:Boolean(n.surfaceInitialized),x:n.root.position.x,y:n.root.position.y,z:n.root.position.z,behavior:n.behavior,locomotion:n.locomotion,speed:Math.hypot(n.velocity?.x??0,n.velocity?.z??0),visible:n.root.visible,pathId:n.roadId,pathDistance:n.pathDistance,surfaceOffset:n.root.position.y-(context.sampleTerrain(context.findEntry(n.root.position.x,n.root.position.z),n.root.position.x,n.root.position.z)??n.root.position.y),groundError:Math.abs(n.root.position.y-(context.walkingSurface(context.findEntry(n.root.position.x,n.root.position.z),n.root.position.x,n.root.position.z,n.root.position.y)??n.root.position.y)),intersectsBuilding:context.buildingsAt(n.root.position.x,n.root.position.z,n.root.position.y),intersectsFurniture:context.furnitureAt(n.root.position.x,n.root.position.z,n.root.position.y),intersectsWater:context.waterAt(context.findEntry(n.root.position.x,n.root.position.z),n.root.position.x,n.root.position.z,n.root.position.y)})),
    getSourceModelEvidence:()=>context.sourceModelKit.evidence([...context.entries.values()]),
    getSceneEvidence:()=>{context.syncNpcBatch();return {traffic:context.traffic.evidence(),riverBoats:context.riverBoats.evidence(),archRibLighting:context.archRibEvidence(),streetEcology:{enabled:context.ecologyEnabled,...context.streetscapeKit.evidence().ecology},siteGrading:[...context.entries.values()].filter(e=>e.siteGrading?.fields.length).map(e=>({owner:e.key,...e.siteGrading.evidence()})),routeGuide:{present:Boolean(context.routeLine),visible:Boolean(context.routeLine?.visible)},collisionBody:{...context.ACTOR_BODY,staticClearance:'shared-body-cylinder',stepSolids:'standing-tread-profile'},ambience:context.ambienceAtPlayer(),ambienceRegions:[...context.entries.values()].map(e=>e.ambienceRegions?.evidence?.()??null),heritage:[...context.entries.values()].flatMap(e=>e.heritage??[]),heritageLibrary:context.heritageKit.evidence(),plantingBeds:[...context.entries.values()].flatMap(e=>e.plantingBeds??[]),surfaceOpenings:context.wuyiKit.surfaceOpenings.evidence(),walkSpaces:[...context.entries.values()].map(e=>({key:e.key,...(e.walkSurfaceIndex?.evidence?.()??{})})),indoorRetail:[...context.entries.values()].flatMap(e=>e.indoorRetail??[]),circulations:[...context.entries.values()].flatMap(e=>e.circulations??[]),retailFrontages:[...context.entries.values()].flatMap(e=>e.retailFrontages??[]),rejectedBuildings:[...context.entries.values()].flatMap(e=>e.rejectedBuildings||[]),cityFacades:[...context.entries.values()].flatMap(e=>e.facadeEvidence||[]),wuyiBuildings:[...context.wuyiKit.buildings.values()],npcRenderedParts:context.peopleBatch.evidence().count,npcExpectedParts:context.npcs.filter(n=>n.root.visible).reduce((sum,n)=>sum+n.parts.filter(m=>m.userData.renderEnabled!==false).length,0),npcCapacity:context.peopleBatch.evidence().capacity,npcBatches:context.peopleBatch.evidence().batches,environment:[...context.entries.values()].map(e=>({chunkKey:e.key,...e.environmentEvidence,wuyi:e.wuyiEnvironment,index:e.furnitureIndex?.evidence()})),environmentLibrary:context.environmentKit.evidence(),wuyiEnvironmentLibrary:context.wuyiKit.environmentEvidence(),pixelSurfaces:context.surfaces.evidence(),buildingMaterialPalette:context.cityBuildingKit.evidence(),cityFacadeBatches:[...context.entries.values()].flatMap(e=>e.group.children.filter(m=>m.material?.userData?.cityFacadeAtlas).map(m=>({vertices:m.geometry.attributes.position.count,paletteEntries:m.geometry.attributes.facadePalette?.count??0,paletteStorage:m.geometry.attributes.facadePalette?.array.constructor.name??null}))),materials:context.materials.evidence(),colourPipeline:context.cityColourEvidence(context.renderer),lighting:context.lighting.evidence(),weather:{...context.cityWeather.evidence(),fogNear:context.scene.fog?.near??null,fogFar:context.scene.fog?.far??null,playerUnderBridge:context.playerUnderBridge},streetLighting:context.streetLighting.evidence(),environmentEmitters:[...context.entries.values()].flatMap(e=>e.environmentLightEmitters??[]),cameraPose:{x:context.camera.position.x+context.renderOriginX,y:context.camera.position.y,z:context.camera.position.z+context.renderOriginZ,smoothedFeetY:context.cameraFeetY,rig:context.cameraRig.getEvidence()},renderCalls:context.renderer.info.render.calls,triangles:context.renderer.info.render.triangles,cameraFov:context.camera.fov,renderer:context.renderer.getContext().getParameter(context.renderer.getContext().RENDERER),unmaskedRenderer:(()=>{const gl=context.renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info');return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null;})(),furniture:[...context.entries.values()].flatMap(e=>e.furniture||[]),underground:[...context.entries.values()].flatMap(e=>e.undergroundEvidence?[e.undergroundEvidence]:[]),surfaceMetro:[...context.entries.values()].flatMap(e=>e.surfaceMetroEvidence||[]),surfaceModel:'Wuyi photo-informed grading with boundary blend; approximate, not surveyed'};},
    getRenderGroundContacts({includePlayer=false}={}){context.worldRoot.updateMatrixWorld(true);const ray=new context.THREE.Raycaster(),out=[];ray.layers.enable(context.SCENIC_QUERY_LAYER);for(const n of [...context.npcs,...(includePlayer?[{name:"player",root:context.playerMade.root,roadId:"player"}]:[])]){ray.set(new context.THREE.Vector3(n.root.position.x-context.renderOriginX,n.root.position.y+2.3,n.root.position.z-context.renderOriginZ),new context.THREE.Vector3(0,-1,0));ray.far=5;const hits=ray.intersectObject(context.worldRoot,true).filter(h=>{if(context.isDecorativeVisual(h.object)||context.peopleBatch.ownsMesh(h.object)||h.object.material?.transparent||h.face.normal.y<.5)return false;let o=h.object;while(o){if(o===context.playerMade.root||context.vehicleRoots.includes(o)||context.npcs.some(n=>n.root===o))return false;o=o.parent;}return true;});const h=context.nearestFootSurface(hits,n.root.position.y);out.push({name:n.name,x:n.root.position.x,z:n.root.position.z,feetY:n.root.position.y,path:n.roadId,visibleSurfaceY:h?.point.y??null,delta:h?h.point.y-n.root.position.y:null,material:h?.object.material?.color?.getHexString(),pixelSurface:h?.object.material?.map?.userData?.pixelSurface});}return out;},
    getPhotoSubjects({width=1920,height=1080}={}){context.updateCamera();const framing=context.camera.clone();framing.aspect=width/height;framing.updateProjectionMatrix();return context.photoSubjects(framing);},
    setReviewLabelsVisible:context.wuyiKit.setLabelsVisible,
    getClockState:context.getClockState,
    getQuality:()=>context.qualityMode,
    getPhotoResumeFov:()=>context.photoAim?.resumeFov??context.baseFov,
    getLastCapture:context.getLastCapture
  };
  Object.defineProperty(debug,'getRenderStats',{
    value:getRenderStats,
    enumerable:false,
    writable:false,
    configurable:false,
  });
  return debug;
}

export function exposeWorldDebug(controls,context){
  const debug=createWorldDebug(context);
  Object.defineProperty(debug,'getRoomTestContext',{
    value:()=>({Vector3:context.THREE.Vector3,Box3:context.THREE.Box3,scene:context.scene,npcRigPool:context.npcRigPool}),
  });
  Object.defineProperty(controls,'debug',{value:debug});
  Object.defineProperty(controls,'getRenderStats',{
    value:()=>debug.getRenderStats(),
    enumerable:false,
    writable:false,
    configurable:false,
  });
  // @deprecated Keep top-level aliases for one release, including the two legacy probes.
  for(const name of Object.keys(debug))controls[name]=(...args)=>debug[name](...args);
  return controls;
}
