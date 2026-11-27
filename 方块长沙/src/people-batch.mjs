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
    mesh.castShadow=mesh.receiveShadow=!glow;mesh.frustumCulled=false;mesh.userData.instanceOwners=[];
    batches.set(kind,mesh);root.add(mesh);
  }
  const inverse=new THREE.Matrix4(),matrix=new THREE.Matrix4(),scale=new THREE.Vector3(),worldScale=new THREE.Vector3();
  const previousCounts=new Map();
  let count=0;
  function update(actors) {
    let changed=false;
    root.updateWorldMatrix(true,false);inverse.copy(root.matrixWorld).invert();count=0;
    for(const mesh of batches.values())mesh.count=0;
    for(const actor of actors) {
      if(!actor.root.visible)continue;
      for(const part of actor.parts) {
        if(part.userData.renderEnabled===false)continue;
        if(++count>maxPeople*CHARACTER_PART_BUDGET)throw new Error('NPC visual budget exceeded');
        const kind=part.material.userData.pixelSurface,mesh=batches.get(kind);
        if(!mesh||mesh.count>=mesh.instanceMatrix.count)throw new Error(`NPC ${kind} surface budget exceeded`);
        const i=mesh.count++,g=part.geometry.parameters;
        scale.set(g.width,g.height,g.depth);matrix.multiplyMatrices(inverse,part.matrixWorld).scale(scale);
        if(!changed)changed=matrix.elements.some((v,k)=>Math.fround(v)!==mesh.instanceMatrix.array[i*16+k]);
        mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,part.material.color);mesh.userData.instanceOwners[i]=idOf(actor);
        const partSize=mesh.geometry.attributes.instancePartSize;
        if(partSize){
          worldScale.setFromMatrixScale(part.matrixWorld).multiply(scale);
          partSize.setXYZ(i,worldScale.x,worldScale.y,worldScale.z);
        }
      }
    }
    for(const mesh of batches.values())if(mesh.count!==(previousCounts.get(mesh)??0))changed=true;
    for(const mesh of batches.values()) {
      if(changed)mesh.boundingSphere=null;
      mesh.visible=mesh.count>0;
      previousCounts.set(mesh,mesh.count);
      mesh.userData.instanceOwners.length=mesh.count;
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.geometry.attributes.instancePartSize)mesh.geometry.attributes.instancePartSize.needsUpdate=true;
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
    return changed;
  }
  return {root,update,
    setGlowIntensity(value){batches.get('glow').material.color.setScalar(value);},
    rayHits(ray){return ray.intersectObjects([...batches.values()].filter(mesh=>mesh.count>0),false).map(hit=>({...hit,ownerId:hit.object.userData.instanceOwners[hit.instanceId]}));},
    ownsMesh(mesh){return mesh.parent===root;},
    evidence(){return {count,capacity:[...batches.values()].reduce((sum,m)=>sum+m.instanceMatrix.count,0),batches:[...batches].map(([kind,m])=>({kind,count:m.count,capacity:m.instanceMatrix.count,textured:Boolean(m.material.map)}))};},
    dispose(){for(const m of batches.values()){m.dispose();m.geometry.dispose();m.material.dispose();}root.clear();batches.clear();previousCounts.clear();},
  };
}
