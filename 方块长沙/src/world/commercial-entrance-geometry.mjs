import * as THREE from 'three';
import {computeBuildingEntrance} from './retail-frontage.mjs';

// A visual estimate only. Do not register solids, walk surfaces or interaction targets.
export function commercialDoorPlan(building,entry) {
  const polygon=building?.polygon;
  if(!Array.isArray(polygon)||polygon.length<3||
    !polygon.every(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1])))return null;
  let area=0;
  for(let i=0;i<polygon.length;i++){
    const [x,z]=polygon[i],[u,v]=polygon[(i+1)%polygon.length];
    area+=x*v-z*u;
  }
  if(Math.abs(area)<1)return null;
  const anchor=computeBuildingEntrance(building,{roads:entry.roads,buildings:entry.buildings});
  const {doorCenter:c,outwardNormal:n,edge}=anchor;
  if(!edge||(!anchor.road&&anchor.estimated))return null;
  const distance=p=>Math.hypot(p.x-c.x,p.z-c.z);
  if(Math.abs(distance(edge.a)+distance(edge.b)-edge.lengthM)>.002)return null;
  const half=Math.min(2.25,distance(edge.a)-.1,distance(edge.b)-.1);
  if(!(half>=1.15))return null;
  return {anchor,half,yaw:Math.atan2(n.x,n.z)};
}

function appendPortal({anchor,half:h,yaw},entry,y,solid,glass){
  const c=anchor.doorCenter;
  const wall=new THREE.Matrix4().makeRotationY(yaw).setPosition(c.x-entry.originX,y,c.z-entry.originZ);
  const box=(color,x,bottom,z,w,height,d,batch=solid)=>{
    const local=new THREE.Matrix4().makeScale(w,height,d).setPosition(x,bottom+height/2,z);
    batch.push({matrix:local.premultiply(wall),color});
  };
  const bronze=0xaa8860,metal=0x34434a,stone=0xc4b9a6;
  // Recessed dark reveal masks the original painted wall behind the sliding leaves.
  box(0x172c37,0,.04,.035,2*h-.24,2.92,.05);
  // Transom and recessed rails remain visible through the tinted panes.
  box(0x52686e,0,2.42,.078,2*h-.44,.42,.022);
  box(bronze,0,2.36,.17,2*h-.42,.065,.085);
  box(metal,0,.08,.16,2*h-.44,.12,.075);
  box(stone,0,-.045,.39,2*h,.10,.78);
  box(metal,0,.054,.16,2*h-.28,.026,.24);
  box(metal,0,2.88,.18,2*h,.23,.38);
  box(bronze,0,3.10,.66,2*h,.10,1.34);
  box(0x47565b,0,3.20,.64,2*h,.055,1.30);
  box(0xe5d1aa,0,3.055,.86,2*h-.36,.045,.32);
  for(const sign of [-1,1]){
    box(0x435b62,sign*(h-.37),.20,.08,.24,2.16,.02);
    box(0x2e454c,sign*(h-.68),.20,.08,.36,2.16,.02);
    box(stone,sign*(h-.09),.05,.19,.18,2.84,.4);
    box(bronze,sign*(h-.20),.06,.22,.05,2.82,.30);
    box(0x679ca8,sign*(h-.22)/2,.08,.124,h-.23,2.78,.032,glass);
    box(metal,sign*.024,.08,.16,.042,2.8,.075);
    box(bronze,sign*.14,.84,.235,.036,.84,.052);
    for(const bottom of [.87,1.60])box(bronze,sign*.14,bottom,.19,.035,.035,.10);
    box(0xa4bcb9,sign*(h-.22)/2,1.36,.147,h-.27,.037,.01);
    box(metal,sign*(h-.28),2.97,.66,.07,.13,1.23);
  }
}

export function createCommercialEntrances(){
  const pending=new WeakMap(),active=new Map(),owners=new Set();
  const cube=new THREE.BoxGeometry();
  cube.userData.sharedGeometry=true;
  const solid=new THREE.MeshStandardMaterial({roughness:.62,metalness:.22});
  const glass=new THREE.MeshStandardMaterial({roughness:.18,transparent:true,opacity:.46,depthWrite:false});
  solid.userData.worldShared=glass.userData.worldShared=true;
  let disposed=false;
  function mount(entry,requests){
    if(disposed||active.has(entry))return;
    const opaque=[],panes=[],keys=[],meshes=[],waiting=new Set();
    for(const {id,sourceKey,y,sampleGround} of requests){
      const key=sourceKey||id;
      if(owners.has(key)){
        if(!keys.includes(key))waiting.add(key);
        continue;
      }
      const building=entry.buildings.find(b=>String(b.id)===id&&(!sourceKey||sourceKey===b.sourceKey));
      const plan=commercialDoorPlan(building,entry);
      if(!plan)continue;
      const c=plan.anchor.doorCenter;
      const ground=sampleGround?.(c.x,c.z);
      appendPortal(plan,entry,Number.isFinite(ground)?ground:y,opaque,panes);
      owners.add(key);
      keys.push(key);
    }
    for(const [parts,material] of [[opaque,solid],[panes,glass]]){
      if(!parts.length)continue;
      const mesh=new THREE.InstancedMesh(cube,material,parts.length);
      mesh.name='commercial-entrances';
      mesh.userData.sharedGeometry=true;
      parts.forEach(({matrix,color},i)=>{
        mesh.setMatrixAt(i,matrix);
        mesh.setColorAt(i,new THREE.Color(color));
      });
      entry.group.add(mesh);
      meshes.push(mesh);
    }
    const release=(handover=true)=>{
      entry.group.removeEventListener('removed',release);
      for(const mesh of meshes){mesh.removeFromParent();mesh.dispose();}
      for(const key of keys)owners.delete(key);
      active.delete(entry);
      if(handover&&!disposed){
        for(const [other,state] of [...active]){
          if(!keys.some(key=>state.waiting.has(key)))continue;
          state.release(false);
          mount(other,pending.get(other));
        }
      }
    };
    active.set(entry,{release,waiting});
    entry.group.addEventListener('removed',release);
  }
  return {
    register(entry,building,y,sampleGround){
      if(disposed||!entry.group?.isGroup||!Array.isArray(entry.buildings)||building.id==null||
        !Number.isFinite(y)||building.sourceFootprint||building.facadeFootprint)return;
      // Publication follows the complete footprint loop, including neighbouring buildings.
      if(!pending.has(entry)){
        const requests=[];
        pending.set(entry,requests);
        entry.group.addEventListener('added',()=>mount(entry,requests));
      }
      pending.get(entry).push({id:String(building.id),sourceKey:building.assetSource?.key,y,sampleGround});
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      for(const {release} of active.values())release();
      cube.dispose();solid.dispose();glass.dispose();
    }
  };
}
