import * as THREE from 'three';
import {CHARACTER_PART_BUDGET,CHARACTER_SURFACE_PART_LIMITS} from './character.mjs';
import {useInstancedSurfaceUV} from './pixel-surfaces.mjs';

// Render adapter only. NPC identity, movement, poses and interaction stay in the world.
export function createPeopleBatch({surfaces,maxPeople=40,idOf}={}) {
  const root=new THREE.Group();root.name='city-people';const batches=new Map();
  for(const [kind,parts] of Object.entries(CHARACTER_SURFACE_PART_LIMITS)) {
    const geometry=new THREE.BoxGeometry(1,1,1),capacity=maxPeople*parts;
    if(kind!=='glow')geometry.setAttribute('instancePartSize',new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage));
    const glow=kind==='glow',map=kind==='flat'||glow?null:surfaces.texture(kind);
    const material=glow
      ?new THREE.MeshBasicMaterial({color:0xffffff,fog:true,toneMapped:true})
      :new THREE.MeshLambertMaterial({color:0xffffff,map});
    if(map)useInstancedSurfaceUV(material,map.userData.repeatMetres);
    const mesh=new THREE.InstancedMesh(geometry,material,capacity);
    mesh.name=`people-${kind}`;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.count=0;
    if(glow)mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage);
    mesh.visible=false;
    mesh.castShadow=mesh.receiveShadow=!glow;mesh.frustumCulled=glow;mesh.userData.instanceOwners=[];
    batches.set(kind,mesh);root.add(mesh);
  }
  const inverse=new THREE.Matrix4(),matrix=new THREE.Matrix4(),scale=new THREE.Vector3(),worldScale=new THREE.Vector3();
  const previousCounts=new Map();
  const actorCounts=Object.create(null);
  const casters=new Map(),pendingShadowBounds=new Map(),shadowBox=new THREE.Box3();
  let generation=0;
  function recordBounds(part,box){
    const pending=pendingShadowBounds.get(part);
    if(pending)pending.union(box);
    else pendingShadowBounds.set(part,box.clone());
  }
  function updateCaster(part,frustum,alreadyDirty){
    let state=casters.get(part);
    if(!state){
      state={matrix:new Float32Array(16),box:new THREE.Box3(),seen:0};
      casters.set(part,state);
    }
    const previous=state.seen;
    state.seen=generation;
    const e=matrix.elements,values=state.matrix;
    let changed=!previous;
    for(let j=0;j<16;j++){
      const value=Math.fround(e[j]);
      if(value!==values[j]){changed=true;values[j]=value;}
    }
    if(!changed)return alreadyDirty;
    if(previous){
      if(frustum)alreadyDirty||=frustum.intersectsBox(shadowBox.copy(state.box).applyMatrix4(root.matrixWorld));
      else recordBounds(part,state.box);
    }
    const x=(Math.abs(values[0])+Math.abs(values[4])+Math.abs(values[8]))*.5;
    const y=(Math.abs(values[1])+Math.abs(values[5])+Math.abs(values[9]))*.5;
    const z=(Math.abs(values[2])+Math.abs(values[6])+Math.abs(values[10]))*.5;
    state.box.min.set(values[12]-x,values[13]-y,values[14]-z);
    state.box.max.set(values[12]+x,values[13]+y,values[14]+z);
    if(!frustum){recordBounds(part,state.box);return alreadyDirty;}
    return alreadyDirty||frustum.intersectsBox(shadowBox.copy(state.box).applyMatrix4(root.matrixWorld));
  }
  function takeShadowChanges(frustum){
    let dirty=false;
    for(const box of pendingShadowBounds.values())if(frustum.intersectsBox(shadowBox.copy(box).applyMatrix4(root.matrixWorld))){dirty=true;break;}
    pendingShadowBounds.clear();
    return dirty;
  }
  let count=0;
  function update(actors,lightFrustum) {
    let changed=false;
    root.updateWorldMatrix(true,false);inverse.copy(root.matrixWorld).invert();count=0;generation++;
    let shadowChanged=lightFrustum?takeShadowChanges(lightFrustum):false;
    for(const mesh of batches.values())mesh.count=0;
    for(const actor of actors) {
      if(!actor.root.visible)continue;
      for(const kind of batches.keys())actorCounts[kind]=0;
      const ownerId=idOf(actor);
      for(const part of actor.parts) {
        if(part.userData.renderEnabled===false)continue;
        if(++count>maxPeople*CHARACTER_PART_BUDGET)throw new Error('NPC visual budget exceeded');
        const kind=part.material.userData.pixelSurface,mesh=batches.get(kind);
        if(!mesh||++actorCounts[kind]>CHARACTER_SURFACE_PART_LIMITS[kind]||mesh.count>=mesh.instanceMatrix.count){
          throw new Error(`NPC ${kind} surface budget exceeded`);
        }
        const i=mesh.count++,g=part.geometry.parameters;
        scale.set(g.width,g.height,g.depth);matrix.multiplyMatrices(inverse,part.matrixWorld).scale(scale);
        if(mesh.castShadow)shadowChanged=updateCaster(part,lightFrustum,shadowChanged);
        const dst=mesh.instanceMatrix.array,src=matrix.elements,base=i*16;
        let partChanged=false;
        for(let k=0;k<16;k++){
          if(Math.fround(src[k])!==dst[base+k]){partChanged=true;break;}
        }
        if(partChanged){
          changed=true;
          mesh.setMatrixAt(i,matrix);
          const partSize=mesh.geometry.attributes.instancePartSize;
          if(partSize){
            worldScale.setFromMatrixScale(part.matrixWorld).multiply(scale);
            partSize.setXYZ(i,worldScale.x,worldScale.y,worldScale.z);
          }
        }
        mesh.setColorAt(i,part.material.color);mesh.userData.instanceOwners[i]=ownerId;
      }
    }
    for(const [part,state] of casters)if(state.seen!==generation){
      if(lightFrustum)shadowChanged||=lightFrustum.intersectsBox(shadowBox.copy(state.box).applyMatrix4(root.matrixWorld));
      else recordBounds(part,state.box);
      casters.delete(part);
    }
    for(const mesh of batches.values())if(mesh.count!==(previousCounts.get(mesh)??0))changed=true;
    for(const mesh of batches.values()) {
      const countChanged=mesh.count!==(previousCounts.get(mesh)??0);
      if(changed||countChanged){
        mesh.boundingSphere=null;
        mesh.instanceMatrix.needsUpdate=true;
        if(mesh.geometry.attributes.instancePartSize)mesh.geometry.attributes.instancePartSize.needsUpdate=true;
        if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
      }
      mesh.visible=mesh.count>0;
      previousCounts.set(mesh,mesh.count);
      mesh.userData.instanceOwners.length=mesh.count;
    }
    return lightFrustum?shadowChanged:changed;
  }
  return {root,update,takeShadowChanges,
    setGlowIntensity(value){batches.get('glow').material.color.setScalar(value);},
    rayHits(ray){return ray.intersectObjects([...batches.values()].filter(mesh=>mesh.count>0),false).map(hit=>({...hit,ownerId:hit.object.userData.instanceOwners[hit.instanceId]}));},
    ownsMesh(mesh){return mesh.parent===root;},
    evidence(){return {count,capacity:[...batches.values()].reduce((sum,m)=>sum+m.instanceMatrix.count,0),batches:[...batches].map(([kind,m])=>({kind,count:m.count,capacity:m.instanceMatrix.count,textured:Boolean(m.material.map)}))};},
    dispose(){for(const m of batches.values()){m.dispose();m.geometry.dispose();m.material.dispose();}root.clear();batches.clear();previousCounts.clear();casters.clear();pendingShadowBounds.clear();},
  };
}
