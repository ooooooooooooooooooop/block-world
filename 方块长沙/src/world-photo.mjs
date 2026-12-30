import {createPhotoRayQuery} from './scene-subjects.mjs';
import {registerPlayerPresentation} from './actor-presentation.mjs';

export function createWorldPhoto({
    syncNpcPoses,worldRoot,npcs,npcId,playerMade,THREE,player,
    portraitFraming,camera,riding,interactionReachability,emitNotice,setTimeOfDay,syncRealtimeClock,
    stride,footsteps,getClockState,releaseCitizenActivity,citizenActivity,restoreClock,holdCitizenActivity,
    photoPose,resize,updateCamera,notifyState,SCENIC_QUERY_LAYER,entries,nearCameraOccluders,
    scene,peopleBatch,captureEvidenceByBlob,findEntry,renderer,prepareFrame,
    cityColourEvidence,photoSubjects,currentPlace,placeBindings,canvas,render,applyPhotoFilter,
    normalizePhotoFilter,photoState,friendActors=()=>[]
}){
  registerPlayerPresentation(camera,weather=>{
    if(!photoState.disposed&&playerMade.presentWeather?.(weather))photoState.shadowDirty=true;
  },
    ()=>!photoState.disposed&&!photoState.photoMode&&!photoState.capturingActors&&photoState.cameraMode==='third'&&playerMade.root.visible&&!riding());
  function fitPortrait(aspect=photoState.photoAspect){
    syncNpcPoses();
    if(!photoState.photoMode||photoState.photoOptions.view!=='selfie'){if(photoState.photoAim)delete photoState.photoAim.framing;return;}
    worldRoot.updateMatrixWorld(true);
    const companion=npcs.find(n=>npcId(n)===photoState.photoOptions.companionId),actors=[playerMade.root,...(companion?[companion.root]:[])],box=new THREE.Box3();
    if(companion)companion.root.updateMatrixWorld(true);
    for(const actor of actors)box.union(new THREE.Box3().setFromObject(actor));
    const extent=box.getSize(new THREE.Vector3()),centre=box.getCenter(new THREE.Vector3()),yaw=photoState.photoAim.yaw;
    const rightX=Math.cos(yaw),rightZ=Math.sin(yaw),baseY=companion?(player.y+companion.root.position.y)/2:player.y;
    photoState.photoAim.framing=portraitFraming({width:Math.abs(rightX)*extent.x+Math.abs(rightZ)*extent.z+.35,height:extent.y+.4,
      depth:Math.abs(rightZ)*extent.x+Math.abs(rightX)*extent.z,fov:camera.fov,aspect,targetHeight:centre.y-baseY});
  }

  function setPhotoMode(enabled,options={}) {
    enabled=Boolean(enabled);
    if(enabled&&riding())return false;
    if(enabled&&options.companionId){const candidate=npcs.find(n=>npcId(n)===options.companionId);if(!candidate||!interactionReachability(candidate).allowed){options={...options,companionId:null};emitNotice('请走到同一处步道，再邀请路人合影。',{code:'companion-not-reachable'});}}
    if(enabled&&!photoState.photoMode){
      if (photoState.clockTransition) setTimeOfDay(photoState.clockTransition.to);
      syncRealtimeClock();
      stride.reset();footsteps.length=0;
      photoState.bikeFov=0;photoState.bikeView=0;
      photoState.photoClock = {state:getClockState()};
    }
    if(enabled&&!photoState.photoMode)photoState.photoAim={yaw:player.yaw,pitch:player.pitch,resumeFov:photoState.baseFov,resumeBodyYaw:playerMade.root.rotation.y};
    const previousCompanion=npcs.find(n=>npcId(n)===photoState.photoOptions.companionId);
    if(previousCompanion&&(!enabled||Object.hasOwn(options,'companionId')&&options.companionId!==photoState.photoOptions.companionId)){
      releaseCitizenActivity(previousCompanion.citizen,'photo');previousCompanion.behavior=citizenActivity(previousCompanion.citizen).kind;
    }
    if(!enabled&&photoState.photoMode){playerMade.pose();camera.fov=photoState.photoAim.resumeFov;camera.updateProjectionMatrix();playerMade.root.rotation.y=photoState.photoAim.resumeBodyYaw;photoState.photoAim=null;photoState.photoOptions={};}
    const previousView=photoState.photoOptions.view;
    if(photoState.photoMode!==enabled) photoState.shadowDirty=true;
    photoState.photoMode=enabled;
    if (!enabled && photoState.photoClock) {
      const {state} = photoState.photoClock;
      photoState.photoClock = null;
      restoreClock({kind:'realtime',weather:state.weather},{notify:false});
    }
    if(enabled){photoState.photoOptions={...photoState.photoOptions,...options};photoState.photoOptions.view??='first';
      const invited=npcs.find(n=>npcId(n)===photoState.photoOptions.companionId);
      if(invited){holdCitizenActivity(invited.citizen,'photo',{kind:'selfie'},invited.root.rotation.y);invited.behavior=citizenActivity(invited.citizen).kind;}
      if(photoState.photoOptions.view!==previousView){photoState.photoAim.yaw=player.yaw+(photoState.photoOptions.view==='selfie'?Math.PI:0);photoState.photoAim.pitch=photoState.photoOptions.view==='selfie'?.12:player.pitch;
        const companion=photoState.photoOptions.view==='selfie'?npcs.find(n=>npcId(n)===photoState.photoOptions.companionId):null;
        if(companion)photoState.photoAim.yaw=Math.atan2(companion.root.position.x-player.x,-(companion.root.position.z-player.z))+Math.PI/2;
      }
      photoState.moveVelocity={x:0,z:0};
      playerMade.pose({mode:photoPose(),photo:true});
    }
    fitPortrait();resize();updateCamera();notifyState(true);
  }

  function setPhotoView(view){if(photoState.photoMode&&['first','third','selfie'].includes(view))setPhotoMode(true,{view});}

  function setPhotoAspect(value){if([16/9,1,9/16].some(r=>Math.abs(r-value)<1e-6))photoState.photoAspect=value;fitPortrait();resize();}

  function photoPeople(framing=camera) {
    worldRoot.updateMatrixWorld(true);framing.updateMatrixWorld(true);
    for(const n of npcs)if(n.root.visible)n.root.updateMatrixWorld(true);
    const ray=new THREE.Raycaster(),origin=framing.getWorldPosition(new THREE.Vector3()),obstacles=[];
    ray.layers.enable(SCENIC_QUERY_LAYER);
    for(const entry of entries.values()){
      entry.group.updateWorldMatrix(true,true);
      obstacles.push(...nearCameraOccluders(entry.cameraOccluders,entry.group.matrixWorld,{x:origin.x+photoState.renderOriginX-entry.originX,y:origin.y,z:origin.z+photoState.renderOriginZ-entry.originZ},120));
    }
    const firstObstacle=createPhotoRayQuery(obstacles);
    const friends=friendActors();
    const actors=[...(playerMade.root.visible?[{id:'player',name:'我',root:playerMade.root}]:[]),...npcs.filter(n=>n.root.visible).map(n=>({id:npcId(n),name:n.name,root:n.root})),...friends];
    return actors.map(actor=>{
      let visibleSamples=0,faceVisible=false;
      const probes=['trouser-leg','shirt-body','neck','head'];
      for(const part of probes){
        const target=actor.root.getObjectByName(part).getWorldPosition(new THREE.Vector3()),ndc=target.clone().project(framing);
        if(Math.abs(ndc.x)>.96||Math.abs(ndc.y)>.96||ndc.z<-1||ndc.z>1)continue;
        const direction=target.clone().sub(origin),distance=direction.length();
        if(distance>(scene.fog?.far??Infinity))continue;
        ray.set(origin,direction.normalize());ray.near=framing.near;ray.far=distance+.02;
        const obstacle=firstObstacle(ray);
        const crowd=peopleBatch.rayHits(ray)[0];
        const avatar=playerMade.root.visible?ray.intersectObject(playerMade.root,true)
          .find(h=>h.object.visible&&h.object.userData.renderEnabled!==false):null;
        const hit=actor.remote?ray.intersectObject(actor.root,true).find(h=>h.object.visible&&h.object.userData.renderEnabled!==false):
          actor.id==='player'?avatar:crowd?.ownerId===actor.id?crowd:null;
        const otherDistance=actor.remote?Math.min(crowd?.distance??Infinity,avatar?.distance??Infinity):
          (actor.id==='player'?crowd:avatar)?.distance??Infinity;
        if(!hit||Math.min(obstacle?.distance??Infinity,otherDistance)<hit.distance-.005)continue;
        if(part==='head')faceVisible=true;else visibleSamples++;
      }
      return{id:actor.id,name:actor.name,visibleSamples,faceVisible,method:'frustum-and-geometry-rays'};
    }).filter(actor=>actor.visibleSamples>=2);
  }

  function getLastCapture(blob) {
    const evidence = arguments.length ? captureEvidenceByBlob.get(blob) : photoState.lastCaptureEvidence;
    return evidence ? structuredClone(evidence) : null;
  }

  async function capture({ width = 1920, height = 1080, hideNpcs = photoState.photoOptions.hideNpcs ?? false, filter } = {}) {
    if (photoState.disposed) throw new Error('World has been disposed');
    if (!Number.isFinite(player.x) || !findEntry(player.x, player.z)) throw new Error('当前地面未加载，不能拍摄空场景');
    const targetWidth = Math.max(1, Math.floor(Number(width) || 1920));
    const targetHeight = Math.max(1, Math.floor(Number(height) || 1080));
    let outputCanvas, captureEvidence, sequence;
    const previousRatio=renderer.getPixelRatio?.()??1;
    const previousSize=previousRatio!==1?renderer.getSize?.(new THREE.Vector2()):null;
    const previousCaptureVisibility=photoState.captureHidesNpcs;
    fitPortrait(targetWidth/targetHeight);
    try {
      if(photoState.routeLine)photoState.routeLine.visible=false;
      // Capture dimensions are physical pixels, including on high-DPR screens.
      if(previousRatio!==1)renderer.setPixelRatio(1);
      renderer.setSize(targetWidth, targetHeight, false);
      camera.aspect = targetWidth / targetHeight; camera.updateProjectionMatrix(); updateCamera();
      photoState.captureHidesNpcs = previousCaptureVisibility || hideNpcs;
      photoState.capturingActors=true;
      prepareFrame(true);renderer.render(scene, camera);
      const {kind,hour,phase} = getClockState();
      captureEvidence={weather:photoState.weather,time:photoState.timeMode,...(kind!=='preset'?{timeOfDay:{hour,phase}}:{}),routeGuide:{present:Boolean(photoState.routeLine),visible:Boolean(photoState.routeLine?.visible)},colourPipeline:cityColourEvidence(renderer),capturedAt:new Date().toISOString(),visibleSubjects:photoSubjects(camera),placeBinding:currentPlace()??placeBindings.observationAt({x:player.x,y:player.groundY,z:player.z}),visiblePeople:photoPeople(camera),companionId:photoState.photoOptions.companionId||null,photoView:photoState.photoOptions.view||photoState.cameraMode,yaw:photoState.photoAim?.yaw??player.yaw,pitch:photoState.photoAim?.pitch??player.pitch,fov:camera.fov};
      outputCanvas = canvas.ownerDocument.createElement('canvas');
      outputCanvas.width = targetWidth; outputCanvas.height = targetHeight;
      const context = outputCanvas.getContext('2d');
      if (!context) throw new Error('Could not create PNG capture canvas');
      context.drawImage(canvas, 0, 0, targetWidth, targetHeight);
      sequence = ++photoState.captureSequence;
    } finally {
      // Three's setPixelRatio implicitly resizes the current logical buffer.
      // Restore the viewport first so even the recovery path never allocates 4K.
      if(previousSize)renderer.setSize(previousSize.x,previousSize.y,false);
      if(previousRatio!==1)renderer.setPixelRatio(previousRatio);
      photoState.capturingActors=false;
      photoState.captureHidesNpcs = previousCaptureVisibility;
      syncNpcPoses();
      if (hideNpcs) photoState.shadowDirty = true;
      fitPortrait();resize();updateCamera();
      render();
    }
    const filteredCanvas = applyPhotoFilter(outputCanvas, filter);
    captureEvidence.filter = filteredCanvas === outputCanvas ? 'none' : normalizePhotoFilter(filter);
    const blob = await new Promise((resolve, reject) => filteredCanvas.toBlob((result) => result ? resolve(result) : reject(new Error('PNG capture returned an empty blob')), 'image/png'));
    if (!(blob instanceof Blob) || blob.size === 0 || blob.type !== 'image/png') throw new Error('PNG capture did not produce image data');
    captureEvidenceByBlob.set(blob, captureEvidence);
    if (sequence > photoState.lastEncodedCapture) {
      photoState.lastEncodedCapture = sequence;
      photoState.lastCaptureEvidence = captureEvidence;
    }
    return blob;
  }
  return {setPhotoMode,setPhotoView,setPhotoAspect,fitPortrait,getLastCapture,capture};
}
