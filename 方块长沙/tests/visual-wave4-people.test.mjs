import {citizenAppearance} from '../src/shared-people-visuals.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {makeBlockPerson, CHARACTER_SURFACE_PART_LIMITS} from '../src/character.mjs';
import {applyCharacterV2Decorations, CHARACTER_STYLE_PRESETS, CHARACTER_V2_OPTIONS,
  normalizeCharacterIdentityV2} from '../src/character-creator-v2.mjs';
import {PEOPLE_VISUALS, peopleVisual} from '../src/shared-people-visuals.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createPeopleBatch} from '../src/people-batch.mjs';
import {createCityWeather, rainShelter} from '../src/city-weather.mjs';
import {registerActorShelter, registerPlayerPresentation} from '../src/actor-presentation.mjs';
import {createContactShadows} from '../src/contact-shadows.mjs';

function meshes(root) {
  const list=[];
  root.traverse(part=>{if(part.isMesh)list.push(part);});
  return list;
}

function release(root) {
  const parts=meshes(root);
  for(const part of parts)part.geometry.dispose();
  for(const material of new Set(parts.map(part=>part.material)))material.dispose();
}

test('recipes are immutable, city neutral and explicit appearances keep their options',()=>{
  assert.ok(Object.isFrozen(PEOPLE_VISUALS));
  assert.equal(new Set(PEOPLE_VISUALS.map(recipe=>recipe.id)).size,4);
  for(const [seed,recipe] of PEOPLE_VISUALS.entries()){
    assert.ok(Object.isFrozen(recipe));
    assert.equal(peopleVisual({seed,city:'changsha'}),peopleVisual({seed}));
  }
  assert.deepEqual([1,5,3,6].map(top=>peopleVisual({top}).id),PEOPLE_VISUALS.map(recipe=>recipe.id));
});

test('all NPC materials fit their slots and 40 identical heavy actors fill only the original batches',t=>{
  const surfaces=createPixelPalette(), actors=[];
  const batch=createPeopleBatch({surfaces,idOf:actor=>actor.id});
  t.after(()=>{batch.dispose();for(const actor of actors)release(actor.root);surfaces.dispose();});
  let max=0, heavy;
  for(let variant=0;variant<4;variant++)for(let style=0;style<6;style++){
    for(let bag=0;bag<4;bag++)for(let outerwear=0;outerwear<3;outerwear++){
      const appearance={style,bag,outerwear,nightGlow:true};
      const person=makeBlockPerson({isNpc:true,variant,appearance,surfaces});
      const parts=meshes(person.root);
      for(const [kind,cap] of Object.entries(CHARACTER_SURFACE_PART_LIMITS)){
        assert.ok(parts.filter(part=>part.material.userData.pixelSurface===kind).length<=cap,kind);
      }
      if(parts.length>max){max=parts.length;heavy={variant,appearance};}
      release(person.root);
    }
  }
  for(let id=0;id<40;id++){
    const person=makeBlockPerson({isNpc:true,...heavy,surfaces});
    person.root.position.x=id;
    actors.push({...person,id,parts:meshes(person.root)});
  }
  for(const mode of ['walk','selfie','idle']){
    for(const actor of actors){
      actor.pose({mode,speed:1.4,phase:.9,umbrellaOpen:true,handGlow:true});
      actor.root.updateMatrixWorld(true);
    }
    batch.update(actors);
    assert.equal(batch.root.children.length,6);
    const expected=actors.flatMap(actor=>actor.parts.filter(part=>part.userData.renderEnabled!==false));
    for(const {kind,count,capacity} of batch.evidence().batches){
      const mesh=batch.root.getObjectByName(`people-${kind}`);
      assert.equal(count,expected.filter(part=>part.material.userData.pixelSurface===kind).length);
      assert.equal(capacity,40*CHARACTER_SURFACE_PART_LIMITS[kind]);
      assert.equal(mesh.userData.instanceOwners.length,count);
      assert.ok(count===0||mesh.userData.instanceOwners.includes(39));
    }
  }
});

test('weather bridges isolate two cameras and preserve pose, occlusion and folded umbrella bounds',t=>{
  const worlds=Array.from({length:2},(_,index)=>{
    const surfaces=createPixelPalette(), person=makeBlockPerson({surfaces});
    const camera=new THREE.PerspectiveCamera(), scene=new THREE.Scene();
    const weather=createCityWeather(scene,{mobile:index===1});
    const state={cover:'outdoor',show:true};
    const bridge={walkSurfaceIndex:{candidates:()=>[{kind:'native-bridge',y:4}]}};
    registerActorShelter(camera,()=>rainShelter({x:0,y:1.6,z:0},
      state.cover==='interior'?{acoustics:{enclosure:'interior'}}:null,state.cover==='bridge'?[bridge]:[]));
    registerPlayerPresentation(camera,person.presentWeather,()=>state.show&&person.root.visible);
    t.after(()=>{weather.dispose();release(person.root);surfaces.dispose();});
    return {person,weather,camera,state,sync(cameraCover='outdoor'){weather.syncFrame(camera,0,0,cameraCover);},
      umbrella:()=>person.root.getObjectByName('player-umbrella')};
  });
  const [a,b]=worlds;
  const folded=new THREE.Box3().setFromObject(a.person.root);
  a.weather.setWeather('rain');a.weather.setQuality('high');a.sync('bridge');b.sync();
  assert.ok(a.umbrella().visible&&a.umbrella().castShadow);
  assert.equal(b.umbrella(),undefined);
  const openBox=new THREE.Box3().setFromObject(a.person.root);
  assert.ok(openBox.max.y>folded.max.y+.10);
  a.state.cover='bridge';a.sync();
  assert.ok(!a.umbrella().visible&&!a.umbrella().castShadow);
  assert.ok(new THREE.Box3().setFromObject(a.person.root).equals(folded));
  assert.deepEqual(new THREE.Raycaster(new THREE.Vector3(0,3,0),new THREE.Vector3(0,-1,0)).intersectObject(a.umbrella()),[]);
  a.state.cover='interior';a.sync();assert.equal(a.umbrella().visible,false);
  a.state.cover='outdoor';a.state.show=false;a.sync();assert.equal(a.umbrella().visible,false);
  a.state.show=true;
  for(const mode of ['jump','bike','scooter','seated','wave','selfie','photo','idle','walk']){
    a.person.pose({mode,phase:.4,speed:1.2});
    const legs=a.person.legs.map(leg=>leg.quaternion.clone());
    a.sync();
    assert.equal(a.umbrella().visible,mode==='idle'||mode==='walk',mode);
    assert.ok(legs.every((leg,i)=>leg.equals(a.person.legs[i].quaternion)));
  }
  a.person.setStreetProp('tea-cup');assert.equal(a.umbrella().visible,false);
  a.person.setStreetProp(null);assert.equal(a.umbrella().visible,true);
  a.weather.setQuality('low');a.sync();assert.ok(a.umbrella().visible&&!a.umbrella().castShadow);
  a.weather.setWeather('clear');a.sync();assert.equal(a.umbrella().visible,false);
  a.weather.setWeather('rain');a.sync();a.weather.dispose();assert.equal(a.umbrella().visible,false);
  b.weather.setQuality('high');b.weather.setWeather('rain');b.sync();
  assert.ok(b.umbrella().visible&&!b.umbrella().castShadow);
});

test('eight gait phases keep one heel planted and the mover footprint follows support',t=>{
  const surfaces=createPixelPalette(), person=makeBlockPerson({surfaces});
  const root=new THREE.Group();root.add(person.root);
  const shadows=createContactShadows(root,1), bikeRoot=new THREE.Group();bikeRoot.visible=false;
  const mover=root.getObjectByName('contact-shadow-movers'), matrix=new THREE.Matrix4();
  t.after(()=>{shadows.dispose();release(person.root);surfaces.dispose();});
  const sync=()=>shadows.sync({npcs:[],player:{groundY:0},playerRoot:person.root,bikeRoot,
    surfaceAt:(x,z)=>.12*x,time:'day',weather:'clear',sunIntensity:2,traffic:{forEachContact(){}}});
  const phases=[];
  for(let i=0;i<8;i++){
    person.pose({mode:'walk',speed:1.7,phase:i*Math.PI/4,quality:'high'});
    const feet=person.getContactPoints().feet;
    assert.ok(Math.min(...feet.map(foot=>foot.y))<.001);
    assert.ok(feet.every(foot=>foot.y>=-1e-7&&foot.y<=.06));
    for(const shoe of meshes(person.root).filter(mesh=>mesh.name==='shoe')){
      const {height,depth}=shoe.geometry.parameters;
      const toe=shoe.localToWorld(new THREE.Vector3(0,-height/2,-depth/2));
      assert.ok(toe.y>=-1e-7&&toe.y<=.06);
    }
    phases.push(feet);
    sync();mover.getMatrixAt(0,matrix);
    assert.equal(mover.count,1);
    assert.ok(Math.abs(matrix.elements[14]-(feet[0].z+feet[1].z)/2)<.12);
    assert.ok(matrix.elements[1]>0);
  }
  for(let i=0;i<4;i++)assert.ok(Math.abs(phases[i][0].z-phases[i+4][1].z)<1e-6);
  person.pose({mode:'walk',speed:1.7,phase:1,quality:'high',reducedMotion:true});
  assert.equal(person.root.getObjectByName('shirt-body').parent.rotation.y,0);
  person.root.position.y=.4;person.pose({mode:'jump'});
  sync();mover.getMatrixAt(0,matrix);assert.ok(matrix.elements[5]<.5);
  person.root.position.y=0;
  for(let i=0;i<60;i++)person.pose({mode:'idle',speed:0,dt:1/60,phase:1});
  assert.ok(person.getContactPoints().feet.every(foot=>Math.abs(foot.y)<1e-7&&Math.abs(foot.z+.058)<1e-7));
});

test('100 V2 edits restore named meshes and release all replacement buffers and materials',t=>{
  const surfaces=createPixelPalette(),person=makeBlockPerson({surfaces,appearance:{bag:0}});
  person.presentWeather({open:true,quality:'low'});
  person.presentWeather({open:false,quality:'low'});
  const originals=meshes(person.root).map(mesh=>[mesh,mesh.geometry,mesh.material,mesh.visible]);
  const borrowed=new Set(originals.flatMap(([,geometry,material])=>[geometry,material]));
  const fields=Object.entries(CHARACTER_V2_OPTIONS);
  const cases=[...fields.flatMap(([key,options])=>options.map((_,value)=>({[key]:value}))),
    ...CHARACTER_STYLE_PRESETS.map(preset=>preset.appearance),Object.fromEntries(fields.map(([key,v])=>[key,v.length-1]))];
  t.after(()=>{release(person.root);surfaces.dispose();});
  const unique=new Set();
  for(let i=0;i<100;i++){
    const decoration=applyCharacterV2Decorations(person.root,normalizeCharacterIdentityV2(cases[i%cases.length]));
    let expected=0, disposed=0, geometryBytes=0;
    for(const [mesh,geometry,material] of originals){
      if(mesh.geometry!==geometry||mesh.name==='player-umbrella'){
        geometryBytes+=Object.values(mesh.geometry.attributes).reduce((bytes,attribute)=>bytes+attribute.array.byteLength,
          mesh.geometry.index?.array.byteLength??0);
      }
      for(const [actual,base] of [[mesh.geometry,geometry],[mesh.material,material]]){
        if(actual===base||borrowed.has(actual)||unique.has(actual))continue;
        unique.add(actual);expected++;actual.addEventListener('dispose',()=>disposed++);
      }
      if(mesh.name!=='player-umbrella')assert.ok(mesh.geometry.parameters?.height>0);
    }
    assert.ok(geometryBytes<=.125*1024**2);
    assert.equal(meshes(person.root).length,originals.length);
    person.pose({mode:'bike',steer:.18});
    assert.ok(person.getContactPoints().feet.every(foot=>Number.isFinite(foot.y)));
    decoration.dispose();decoration.dispose();
    assert.equal(disposed,expected);
    for(const [mesh,geometry,material,visible] of originals){
      assert.equal(mesh.geometry,geometry);assert.equal(mesh.material,material);assert.equal(mesh.visible,visible);
    }
  }
});

test('40 stable citizen appearances cover all six existing batch types without dropping slots',t=>{
  const surfaces=createPixelPalette(), actors=[];
  const bodyTuples=new Set(), hair=new Set(), frames=new Set();
  for(let i=0;i<40;i++){
    const seed=0x9e37*(i+1);
    const appearance=citizenAppearance(seed,{bag:i%4,outerwear:i%3,nightGlow:true});
    assert.deepEqual(appearance,citizenAppearance(seed,{bag:i%4,outerwear:i%3,nightGlow:true}));
    bodyTuples.add(JSON.stringify(appearance.bodyMorph));
    hair.add(appearance.customColors.hair);
    if(appearance.frames)frames.add(appearance.frames);
    const person=makeBlockPerson({isNpc:true,variant:seed,appearance,surfaces});
    const parts=meshes(person.root);
    const counts=Object.groupBy(parts,part=>part.material.userData.pixelSurface);
    for(const [kind,group] of Object.entries(counts)){
      assert.ok(group.length<=CHARACTER_SURFACE_PART_LIMITS[kind],String(seed)+': '+kind);
    }
    assert.ok(parts.length<=48);
    actors.push({...person,parts,id:i});
  }
  assert.ok(bodyTuples.size>=30&&hair.size>=5&&frames.size>=2);
  const batch=createPeopleBatch({surfaces,maxPeople:40,idOf:actor=>actor.id});
  for(const open of [false,true]){
    let visible=0;
    for(const actor of actors){
      actor.pose({mode:'walk',speed:1.2,phase:.9,umbrellaOpen:open,handGlow:open});
      actor.root.updateMatrixWorld(true);
      visible+=actor.parts.filter(part=>part.userData.renderEnabled!==false).length;
    }
    batch.update(actors);
    assert.equal(batch.root.children.length,6);
    assert.equal(batch.evidence().count,visible);
  }
  t.after(()=>{batch.dispose();for(const actor of actors)release(actor.root);surfaces.dispose();});
});
