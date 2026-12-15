import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {CHARACTER_BIKE_CONTACTS,CHARACTER_BODY} from '../src/character.mjs';
import {createWorld} from '../src/world.mjs';
import {bindGameInput} from '../src/game-input.mjs';
import {runActorFrame,ACTOR_BODY} from '../src/actor-motion.mjs';
import {visibleObjectSubjects} from '../src/scene-subjects.mjs';
import {createVehicleModelBatch,vehicleParts,VEHICLE_MODELS} from '../src/voxel-vehicles.mjs';
import {fixture} from './helpers/city-route-world.mjs';
import {CITY_ITINERARIES} from '../src/itineraries.mjs';

test('opening clearance, jump and both cycling cameras on the real Wuyi scene',async t=>{
  const {options}=fixture(t);
  let scene,camera;
  const world=await createWorld({...options,rendererFactory:args=>({...options.rendererFactory(args),
    render(s,c){if(c.isPerspectiveCamera){scene=s;camera=c;}}})});
  t.after(world.dispose);
  const start=world.getState(),people=world.getNpcStates();
  assert.ok(people.length>0);
  assert.ok(people.every(n=>Math.abs(n.y-start.y)>=ACTOR_BODY.height||Math.hypot(n.x-start.x,n.z-start.z)>=12));
  world.setCameraMode('first');
  world.render();
  assert.ok(Math.abs(camera.position.y-start.y-CHARACTER_BODY.eyeY)<1e-8);
  world.setCameraMode('third');
  world.update(.05,{jump:true});
  world.render();
  const player=scene.children.flatMap(o=>o.children).find(o=>o.userData.pose==='jump');
  assert.ok(player);
  assert.ok(player.getObjectByName('leg-left').children.find(o=>o.isGroup).rotation.x<0);
  assert.ok(player.getObjectByName('arm-left').rotation.x>.4);
  assert.equal(camera.getObjectByName('first-person-bike-handlebars').visible,false);
  const walkDistance=camera.position.distanceTo(player.getWorldPosition(new THREE.Vector3()));
  const zoom={pixels:-200};
  runActorFrame([{dt:.10,input:{orbitZoom:zoom}}],(dt,input)=>world.update(dt,input));
  for(let i=0;i<12;i++)world.update(.05);
  world.render();
  assert.ok(camera.position.distanceTo(player.getWorldPosition(new THREE.Vector3()))<walkDistance);

  assert.ok(await world.restore({x:-2849,z:126,yaw:0,pitch:0}));
  assert.equal(world.inspectBikeSite().cruise,4,JSON.stringify(world.inspectBikeSite()));
  assert.equal(world.requestVehicleMount('bike',{fromDock:true}).accepted,true);
  world.update(.05,{forward:1});
  for(let i=0;i<12;i++)world.update(.05,{forward:1,run:true});
  for(let i=0;i<5;i++)world.update(.05,{forward:1,right:1,run:true});
  world.render();
  const bike=scene.getObjectByName('shared-bike');
  const bars=camera.getObjectByName('first-person-bike-handlebars');
  assert.ok(bike.visible&&!bars.visible);
  const offset=camera.position.clone().sub(bike.getWorldPosition(new THREE.Vector3()));
  const {heading}=world.getState().mobility;
  assert.ok(Math.hypot(offset.x,offset.z)>2.2);
  assert.ok(Math.abs(offset.x*Math.cos(heading)+offset.z*Math.sin(heading))>.85);
  assert.ok(Math.abs(bike.rotation.x)>.001&&Math.abs(bike.rotation.z)>.001);
  world.setCameraMode('first');
  world.render();
  assert.ok(bars.visible&&!bike.visible);
  assert.ok(bars.position.y<0&&bars.position.z<0&&bars.count>0);
  const {gripX,gripY,gripZ,steeringPivotZ}=CHARACTER_BIKE_CONTACTS;
  const eyes=[];
  player.traverse(node=>{if(node.name==='eye-white')eyes.push(node.getWorldPosition(new THREE.Vector3()));});
  assert.ok(camera.position.distanceTo(eyes[0].lerp(eyes[1],.5))<1e-8);
  assert.equal(bars.rotation.x,bike.rotation.x);
  assert.equal(bars.rotation.z,bike.rotation.z);
  assert.ok(bars.rotation.y!==0);
  for(const [side,name] of [[-1,'left'],[1,'right']]){
    const grip=new THREE.Vector3(side*gripX,gripY,gripZ).applyAxisAngle(new THREE.Vector3(0,1,0),bars.rotation.y);
    grip.z+=steeringPivotZ;
    const palm=player.getObjectByName('arm-'+name).getObjectByName('hand').parent;
    assert.ok(palm.getWorldPosition(new THREE.Vector3()).distanceTo(bike.localToWorld(grip))<.002);
  }
  assert.equal(world.requestBikeDismount(),true);
  for(let i=0;i<40&&world.getState().mobility.mode!=='walk';i++)world.update(.05);
  assert.equal(world.getState().mobility.mode,'walk');
  assert.equal(bars.visible,false);

  const destination=CITY_ITINERARIES.flatMap(i=>i.stops).find(s=>s.observationId==='dufu-pavilion:observation');
  const arrival=await world.quickTravelTo(destination.destination);
  assert.ok(arrival.ok,JSON.stringify(arrival));
  const after=world.getState();
  assert.ok(Math.hypot(after.x-start.x,after.z-start.z)>500);
  const traffic=scene.getObjectByName('traffic');
  const batch=traffic.children.find(o=>o.name==='traffic-body');
  assert.ok(batch?.count>0);
  const vehicle=new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(batch.instanceMatrix.array));
  assert.ok(Math.hypot(vehicle.x+traffic.position.x-after.x,vehicle.z+traffic.position.z-after.z)<400);
});

test('wheel input belongs to roaming and reaches the simulation alongside look input',()=>{
  const win=new EventTarget(),doc=new EventTarget(),canvas=new EventTarget();
  Object.assign(doc,{defaultView:win});
  Object.assign(canvas,{ownerDocument:doc,style:{}});
  let context={started:true,movement:true,look:true},modal=null;
  const input=bindGameInput({canvas,getContext:()=>context,getModal:()=>modal});
  const wheel=(target,deltaY=-3)=>{
    const event=Object.assign(new Event('wheel',{cancelable:true}),{deltaY,deltaMode:1});
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try{
    assert.equal(wheel(win),false);
    assert.equal(wheel(canvas),true);
    assert.deepEqual(input.consumeFrame(performance.now()-16,performance.now())[0].input.orbitZoom,{pixels:-48});
    assert.equal(input.sample().orbitZoom,undefined);
    modal={};assert.equal(wheel(canvas),false);
    modal=null;context={...context,movement:false};
    assert.equal(wheel(canvas),false);
    assert.equal(input.sample().orbitZoom,undefined);
  }finally{input.dispose();}
});

test('round wheels occupy the existing vehicle instance batch slots',t=>{
  const batch=createVehicleModelBatch(false,8,{value:0});
  t.after(()=>{batch.geometry.dispose();batch.material.dispose();batch.dispose();});
  assert.ok(batch.isInstancedMesh);
  for(const [i,[model,{width,height,length}]] of Object.entries(VEHICLE_MODELS).entries()){
    const parts=vehicleParts(model).filter(p=>p.color!==null);
    const wheel=parts.find(p=>p.role==='tire');
    const position=batch.geometry.getAttribute('variantPosition'+i);
    const start=parts.indexOf(wheel)*24,radial=new Set();
    for(let j=start;j<position.count;j++){
      const x=position.getX(j)*width,y=(position.getY(j)+.5)*height-wheel.y,z=position.getZ(j)*length-wheel.z;
      if(Math.abs(x-wheel.x)>wheel.sx/2+.001||Math.abs(Math.hypot(y,z)-wheel.sy/2)>.001)continue;
      radial.add(Math.round(y*1000)+','+Math.round(z*1000));
    }
    assert.equal(radial.size,12,model);
  }
});

test('photo subjects require a forward unobstructed view and share a stable canopy key',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(60,1,.1,100);
  const geometry=new THREE.BoxGeometry(2,2,1),material=new THREE.MeshBasicMaterial();
  try{
    const add=(objectId,name,x,z)=>{
      const mesh=new THREE.Mesh(geometry,material);mesh.position.set(x,0,z);scene.add(mesh);
      return {objectId,name,roots:[mesh]};
    };
    const building=add('site:front','新世界百货',0,-7);
    const rear=add('site:rear','平和堂',0,7);
    const roof=add('osm:way/1552467172','五一广场钢廊架',-3,-8);
    const roof2=add('osm:way/1552467173','五一广场钢廊架',3,-8);
    const occluded=add('site:hidden','被挡建筑',0,-12);
    const edge=add('site:edge','画面边缘',12,-21);
    const objects=[edge,roof,rear,building,occluded,roof2];
    const recognizable=visibleObjectSubjects(objects,camera,scene);
    assert.deepEqual(recognizable.map(o=>o.objectId),['site:front','site:wuyi-steel-canopy']);
    assert.equal(visibleObjectSubjects([roof2],camera,scene)[0].objectId,recognizable[1].objectId);
  }finally{geometry.dispose();material.dispose();}
});
