import * as THREE from 'three';
import {CHARACTER_PART_BUDGET,CHARACTER_SURFACE_PART_LIMITS} from './character.mjs';
import {createDirtyRangeTracker} from './frame-context.mjs';
import {useInstancedSurfaceUV} from './pixel-surfaces.mjs';

// Render adapter only. NPC identity, movement, poses and interaction stay in the world.
export function createPeopleBatch({surfaces,maxPeople=40,idOf}={}) {
  const root=new THREE.Group();root.name='city-people';
  const batches=new Map();
  const batchList=[];
  const maxTotalParts=maxPeople*CHARACTER_PART_BUDGET;
  for(const [kind,parts] of Object.entries(CHARACTER_SURFACE_PART_LIMITS)) {
    const geometry=new THREE.BoxGeometry(1,1,1),capacity=maxPeople*parts;
    const glow=kind==='glow';
    const partSizeAttr=glow
      ? null
      : new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage);
    if(partSizeAttr)geometry.setAttribute('instancePartSize',partSizeAttr);
    const map=kind==='flat'||glow?null:surfaces.texture(kind);
    const material=glow
      ?new THREE.MeshBasicMaterial({color:0xffffff,fog:true,toneMapped:true})
      :new THREE.MeshLambertMaterial({color:0xffffff,map});
    if(map)useInstancedSurfaceUV(material,map.userData.repeatMetres);
    const mesh=new THREE.InstancedMesh(geometry,material,capacity);
    mesh.name=`people-${kind}`;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.count=0;
    mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage);
    mesh.visible=false;
    mesh.castShadow=mesh.receiveShadow=!glow;mesh.frustumCulled=glow;mesh.userData.instanceOwners=[];

    const matrixDirty=createDirtyRangeTracker();
    const sizeDirty=partSizeAttr?createDirtyRangeTracker():null;
    const colorDirty=createDirtyRangeTracker();
    mesh.instanceMatrix.onUpload(()=>{
      matrixDirty.reset();
      mesh.instanceMatrix.clearUpdateRanges();
    });
    if(partSizeAttr){
      partSizeAttr.onUpload(()=>{
        sizeDirty.reset();
        partSizeAttr.clearUpdateRanges();
      });
    }
    mesh.instanceColor.onUpload(()=>{
      colorDirty.reset();
      mesh.instanceColor.clearUpdateRanges();
    });

    const batch={
      kind,mesh,limit:parts,capacity,castShadow:!glow,frustumCulled:glow,
      matrixAttr:mesh.instanceMatrix,matrixArray:mesh.instanceMatrix.array,
      sizeAttr:partSizeAttr,sizeArray:partSizeAttr?partSizeAttr.array:null,
      colorAttr:mesh.instanceColor,colorArray:mesh.instanceColor.array,
      owners:mesh.userData.instanceOwners,
      matrixDirty,sizeDirty,colorDirty,boundsDirty:false,prevCount:0,
    };
    batches.set(kind,batch);
    batchList.push(batch);
    root.add(mesh);
  }

  const inverse=new THREE.Matrix4(),matrix=new THREE.Matrix4();
  const lastRootMatrix=new Float32Array(16);
  let hasLastRootMatrix=false;
  const actorCounts=Object.create(null);
  const actorSlots=[];
  const casterBoxes=new Map(),pendingShadowBounds=new Map(),shadowBox=new THREE.Box3();
  let generation=0;
  let count=0;

  function recordBounds(part,box){
    const pending=pendingShadowBounds.get(part);
    if(pending)pending.union(box);
    else pendingShadowBounds.set(part,box.clone());
  }

  function intersectsRootBox(frustum,box,rootIsTranslation,rx,ry,rz){
    if(rootIsTranslation){
      shadowBox.min.set(box.min.x+rx,box.min.y+ry,box.min.z+rz);
      shadowBox.max.set(box.max.x+rx,box.max.y+ry,box.max.z+rz);
      return frustum.intersectsBox(shadowBox);
    }
    return frustum.intersectsBox(shadowBox.copy(box).applyMatrix4(root.matrixWorld));
  }

  function updateCasterBoxFromMatrix(part,srcArr,base,frustum,alreadyDirty,isNew,rootIsTranslation,rx,ry,rz){
    let state=casterBoxes.get(part);
    if(!state){
      state={matrix:new Float32Array(16),box:new THREE.Box3(),seen:0};
      casterBoxes.set(part,state);
      isNew=true;
    }
    state.seen=generation;
    const values=state.matrix;
    for(let k=0;k<16;k++)values[k]=srcArr[base+k];
    if(!isNew){
      if(frustum)alreadyDirty||=intersectsRootBox(frustum,state.box,rootIsTranslation,rx,ry,rz);
      else recordBounds(part,state.box);
    }
    const x=(Math.abs(values[0])+Math.abs(values[4])+Math.abs(values[8]))*.5;
    const y=(Math.abs(values[1])+Math.abs(values[5])+Math.abs(values[9]))*.5;
    const z=(Math.abs(values[2])+Math.abs(values[6])+Math.abs(values[10]))*.5;
    state.box.min.set(values[12]-x,values[13]-y,values[14]-z);
    state.box.max.set(values[12]+x,values[13]+y,values[14]+z);
    if(!frustum){recordBounds(part,state.box);return alreadyDirty;}
    return alreadyDirty||intersectsRootBox(frustum,state.box,rootIsTranslation,rx,ry,rz);
  }

  function computePartMatrix(part,invIsTranslation,tx,ty,tz){
    const g=part.geometry.parameters;
    const w=g.width,h=g.height,d=g.depth;
    const pe=part.matrixWorld.elements,me=matrix.elements;
    if(invIsTranslation && pe[15]===1 && pe[3]===0 && pe[7]===0 && pe[11]===0){
      me[0]=pe[0]*w;me[1]=pe[1]*w;me[2]=pe[2]*w;me[3]=0;
      me[4]=pe[4]*h;me[5]=pe[5]*h;me[6]=pe[6]*h;me[7]=0;
      me[8]=pe[8]*d;me[9]=pe[9]*d;me[10]=pe[10]*d;me[11]=0;
      me[12]=pe[12]+tx;me[13]=pe[13]+ty;me[14]=pe[14]+tz;me[15]=1;
    }else{
      matrix.multiplyMatrices(inverse,part.matrixWorld);
      me[0]*=w;me[1]*=w;me[2]*=w;me[3]*=w;
      me[4]*=h;me[5]*=h;me[6]*=h;me[7]*=h;
      me[8]*=d;me[9]*=d;me[10]*=d;me[11]*=d;
    }
    return g;
  }

  function syncPartSize(batch,slot,part,g){
    const sizeArray=batch.sizeArray;
    if(!sizeArray)return;
    const pe=part.matrixWorld.elements;
    const sx=Math.fround(Math.sqrt(pe[0]*pe[0]+pe[1]*pe[1]+pe[2]*pe[2])*g.width);
    const sy=Math.fround(Math.sqrt(pe[4]*pe[4]+pe[5]*pe[5]+pe[6]*pe[6])*g.height);
    const sz=Math.fround(Math.sqrt(pe[8]*pe[8]+pe[9]*pe[9]+pe[10]*pe[10])*g.depth);
    const s3=slot*3;
    if(sizeArray[s3]!==sx||sizeArray[s3+1]!==sy||sizeArray[s3+2]!==sz){
      sizeArray[s3]=sx;
      sizeArray[s3+1]=sy;
      sizeArray[s3+2]=sz;
      batch.sizeDirty.mark(slot);
    }
  }

  function syncPartColor(batch,slot,part,forceColor){
    const col=part.material.color;
    const cr=Math.fround(col.r),cg=Math.fround(col.g),cb=Math.fround(col.b);
    const colorArray=batch.colorArray,c3=slot*3;
    if(forceColor||colorArray[c3]!==cr||colorArray[c3+1]!==cg||colorArray[c3+2]!==cb){
      colorArray[c3]=cr;
      colorArray[c3+1]=cg;
      colorArray[c3+2]=cb;
      batch.colorDirty.mark(slot);
      return true;
    }
    return false;
  }

  function flushDirtyAttribute(attr,tracker,stride,activeCount){
    if(!tracker.hasDirty||activeCount<=0)return;
    const min=tracker.minDirty;
    const max=Math.min(tracker.maxDirty,activeCount-1);
    if(max<min)return;
    attr.clearUpdateRanges();
    attr.addUpdateRange(min*stride,(max-min+1)*stride);
    attr.needsUpdate=true;
  }

  function takeShadowChanges(frustum){
    let dirty=false;
    for(const box of pendingShadowBounds.values())if(frustum.intersectsBox(shadowBox.copy(box).applyMatrix4(root.matrixWorld))){dirty=true;break;}
    pendingShadowBounds.clear();
    return dirty;
  }

  function update(actors,lightFrustum) {
    let changed=false;
    root.updateWorldMatrix(true,false);
    const rw=root.matrixWorld.elements;
    let rootMatrixChanged=!hasLastRootMatrix;
    for(let k=0;k<16;k++){
      const v=Math.fround(rw[k]);
      if(v!==lastRootMatrix[k]){rootMatrixChanged=true;lastRootMatrix[k]=v;}
    }
    hasLastRootMatrix=true;

    inverse.copy(root.matrixWorld).invert();
    const ie=inverse.elements;
    const invIsTranslation=
      ie[0]===1&&ie[5]===1&&ie[10]===1&&ie[15]===1&&
      ie[1]===0&&ie[2]===0&&ie[3]===0&&ie[4]===0&&
      ie[6]===0&&ie[7]===0&&ie[8]===0&&ie[9]===0&&ie[11]===0;
    const tx=ie[12],ty=ie[13],tz=ie[14];
    const rx=rw[12],ry=rw[13],rz=rw[14];

    let shadowChanged=lightFrustum?takeShadowChanges(lightFrustum):false;
    const actorCount=actors.length;

    // Fast check: has actor list, visibility, ownerId, or any dirty actor's enabled part topology changed?
    let topologyChanged=actorCount!==actorSlots.length;
    if(!topologyChanged){
      for(let a=0;a<actorCount;a++){
        const actor=actors[a],slotRec=actorSlots[a];
        const visible=Boolean(actor.root.visible);
        if(actor!==slotRec.actor||visible!==slotRec.visible||idOf(actor)!==slotRec.ownerId){
          topologyChanged=true;
          break;
        }
        if(!visible)continue;
        if(actor._batchDirty===false&&!rootMatrixChanged)continue;
        const parts=actor.parts,entries=slotRec.entries;
        let matched=0;
        for(let p=0,pLen=parts.length;p<pLen;p++){
          const part=parts[p];
          if(part.userData.renderEnabled===false)continue;
          const entry=entries[matched++];
          if(!entry||entry.part!==part||entry.kind!==part.material.userData.pixelSurface){
            topologyChanged=true;
            break;
          }
        }
        if(topologyChanged||matched!==entries.length){
          topologyChanged=true;
          break;
        }
      }
    }

    if(!topologyChanged){
      // Fast path: stable per-actor slots, skip clean actors in O(1), single-pass dirty matrix scan, color-on-change!
      for(let a=0;a<actorCount;a++){
        const actor=actors[a],slotRec=actorSlots[a];
        if(!slotRec.visible)continue;
        if(actor._batchDirty===false&&!rootMatrixChanged)continue;
        const entries=slotRec.entries;
        for(let e=0,eLen=entries.length;e<eLen;e++){
          const entry=entries[e];
          const part=entry.part,batch=entry.batch,slot=entry.slot;
          const g=computePartMatrix(part,invIsTranslation,tx,ty,tz);
          const dst=batch.matrixArray,src=matrix.elements,base=slot*16;
          let partChanged=false;
          for(let k=0;k<16;k++){
            const v=Math.fround(src[k]);
            if(v!==dst[base+k]){
              dst[base+k]=v;
              partChanged=true;
            }
          }
          if(partChanged){
            changed=true;
            batch.matrixDirty.mark(slot);
            batch.boundsDirty=true;
            syncPartSize(batch,slot,part,g);
            if(batch.castShadow){
              shadowChanged=updateCasterBoxFromMatrix(part,dst,base,lightFrustum,shadowChanged,false,invIsTranslation,rx,ry,rz);
            }
          }
          if(syncPartColor(batch,slot,part,false))changed=true;
        }
        if(actor._batchDirty===true)actor._batchDirty=false;
      }
    }else{
      // Topology changed (actor add/remove/visibility/prop toggle): compact slots cleanly.
      generation++;
      count=0;
      actorSlots.length=actorCount;
      for(let b=0;b<batchList.length;b++)batchList[b].mesh.count=0;

      try {
      for(let a=0;a<actorCount;a++){
        const actor=actors[a];
        const visible=Boolean(actor.root.visible);
        const ownerId=idOf(actor);
        const entries=[];
        actorSlots[a]={actor,ownerId,visible,entries};
        if(!visible){
          if(actor._batchDirty===true)actor._batchDirty=false;
          continue;
        }
        for(let b=0;b<batchList.length;b++)actorCounts[batchList[b].kind]=0;
        const parts=actor.parts;
        const skipCasterCompare=actor._batchDirty===false&&!rootMatrixChanged;
        for(let p=0,pLen=parts.length;p<pLen;p++){
          const part=parts[p];
          if(part.userData.renderEnabled===false)continue;
          if(++count>maxTotalParts)throw new Error('NPC visual budget exceeded');
          const kind=part.material.userData.pixelSurface,batch=batches.get(kind);
          if(!batch||++actorCounts[kind]>batch.limit||batch.mesh.count>=batch.capacity){
            throw new Error(`NPC ${kind} surface budget exceeded`);
          }
          const slot=batch.mesh.count++;
          entries.push({part,kind,batch,slot});
          const g=computePartMatrix(part,invIsTranslation,tx,ty,tz);
          const dst=batch.matrixArray,src=matrix.elements,base=slot*16;
          let slotMatrixChanged=false;
          for(let k=0;k<16;k++){
            const v=Math.fround(src[k]);
            if(v!==dst[base+k]){
              dst[base+k]=v;
              slotMatrixChanged=true;
            }
          }
          if(slotMatrixChanged){
            changed=true;
            batch.matrixDirty.mark(slot);
            batch.boundsDirty=true;
          }
          syncPartSize(batch,slot,part,g);
          if(syncPartColor(batch,slot,part,false))changed=true;
          batch.owners[slot]=ownerId;

          if(batch.castShadow){
            const caster=casterBoxes.get(part);
            if(!caster){
              shadowChanged=updateCasterBoxFromMatrix(part,dst,base,lightFrustum,shadowChanged,true,invIsTranslation,rx,ry,rz);
            }else if(skipCasterCompare){
              caster.seen=generation;
            }else{
              caster.seen=generation;
              const prevM=caster.matrix;
              let casterChanged=false;
              for(let k=0;k<16;k++){
                if(dst[base+k]!==prevM[k]){casterChanged=true;break;}
              }
              if(casterChanged){
                shadowChanged=updateCasterBoxFromMatrix(part,dst,base,lightFrustum,shadowChanged,false,invIsTranslation,rx,ry,rz);
              }
            }
          }
        }
        if(actor._batchDirty===true)actor._batchDirty=false;
      }
      } catch (err) {
        actorSlots.length=0;
        throw err;
      }

      // Retire shadow bounds only for casters removed during this topology change.
      for(const [part,state] of casterBoxes){
        if(state.seen!==generation){
          if(lightFrustum)shadowChanged||=intersectsRootBox(lightFrustum,state.box,invIsTranslation,rx,ry,rz);
          else recordBounds(part,state.box);
          casterBoxes.delete(part);
        }
      }
    }

    for(let b=0;b<batchList.length;b++){
      const batch=batchList[b],mesh=batch.mesh;
      const countChanged=mesh.count!==batch.prevCount;
      if(countChanged){
        changed=true;
        batch.boundsDirty=true;
      }
      if(batch.frustumCulled&&(batch.boundsDirty||countChanged)){
        mesh.boundingSphere=null;
        batch.boundsDirty=false;
      }
      flushDirtyAttribute(batch.matrixAttr,batch.matrixDirty,16,mesh.count);
      if(batch.sizeAttr)flushDirtyAttribute(batch.sizeAttr,batch.sizeDirty,3,mesh.count);
      flushDirtyAttribute(batch.colorAttr,batch.colorDirty,3,mesh.count);
      mesh.visible=mesh.count>0;
      batch.prevCount=mesh.count;
      batch.owners.length=mesh.count;
    }
    return lightFrustum?shadowChanged:changed;
  }

  return {
    root,update,takeShadowChanges,
    setGlowIntensity(value){batches.get('glow').mesh.material.color.setScalar(value);},
    rayHits(ray){
      const active=[];
      for(let i=0;i<batchList.length;i++){
        const batch=batchList[i];
        if(batch.mesh.count>0){
          if(batch.boundsDirty){
            batch.mesh.boundingSphere=null;
            batch.boundsDirty=false;
          }
          active.push(batch.mesh);
        }
      }
      return ray.intersectObjects(active,false).map(hit=>({...hit,ownerId:hit.object.userData.instanceOwners[hit.instanceId]}));
    },
    ownsMesh(mesh){return mesh.parent===root;},
    evidence(){
      return {
        count,
        capacity:batchList.reduce((sum,b)=>sum+b.capacity,0),
        batches:batchList.map(b=>({kind:b.kind,count:b.mesh.count,capacity:b.capacity,textured:Boolean(b.mesh.material.map)})),
      };
    },
    dispose(){
      for(const b of batchList){b.mesh.dispose();b.mesh.geometry.dispose();b.mesh.material.dispose();}
      root.clear();batches.clear();batchList.length=0;actorSlots.length=0;casterBoxes.clear();pendingShadowBounds.clear();
    },
  };
}
