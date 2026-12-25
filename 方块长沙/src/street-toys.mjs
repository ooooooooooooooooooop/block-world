import * as THREE from 'three';
import {PRODUCTS} from './economy-catalog.mjs';
import {createStreetToyVisuals,STREET_TOY_RANGE} from './street-toy-visuals.mjs';

export const STREET_HORN_COOLDOWN = 1.25;
const DRINKS = new Set(['hot-milk-tea','iced-drink']);
const SLOTS = ['head','wrist'];

export const LOCAL_STREET_TOY_PROPS = Object.freeze({
  'folding-stool': Object.freeze({
    sku: 'folding-stool',
    name: '折叠小马扎',
    priceYuan: 25,
    slot: 'hand',
    gesture: 'sit-stool',
    duration: 0.72,
    emissive: false,
    pointLightCount: 0,
    particleKind: null,
    statusEffect: null,
    description: '随身一折就坐，湘江边吹晚风、巷口排队嗦粉神器',
    parts: Object.freeze([
      Object.freeze([0, 0.08, 0, 0.16, 0.022, 0.14, 0x2d6cb5]),
      Object.freeze([-0.065, 0.038, 0.05, 0.018, 0.085, 0.018, 0xc8ced6]),
      Object.freeze([0.065, 0.038, 0.05, 0.018, 0.085, 0.018, 0xc8ced6]),
      Object.freeze([-0.065, 0.038, -0.05, 0.018, 0.085, 0.018, 0xc8ced6]),
      Object.freeze([0.065, 0.038, -0.05, 0.018, 0.085, 0.018, 0xc8ced6]),
    ]),
  }),
  'glow-wand': Object.freeze({
    sku: 'glow-wand',
    name: '荧光应援棒',
    priceYuan: 18,
    slot: 'hand',
    gesture: 'cheer-wave',
    duration: 0.78,
    emissive: true,
    pointLightCount: 0,
    particleKind: 'glow',
    statusEffect: null,
    description: '橘子洲烟花夜与解放西街头打 call 必备，自发光材质零点光源',
    parts: Object.freeze([
      Object.freeze([0, 0.04, 0, 0.026, 0.08, 0.026, 0x272a36]),
      Object.freeze([0, 0.15, 0, 0.028, 0.14, 0.028, 0x54fff0]),
      Object.freeze([0, 0.235, 0, 0.056, 0.042, 0.024, 0xff6be6]),
    ]),
  }),
  'mini-fan': Object.freeze({
    sku: 'mini-fan',
    name: '便携小风扇',
    priceYuan: 35,
    slot: 'hand',
    gesture: 'cool-breeze',
    duration: 0.85,
    emissive: false,
    pointLightCount: 0,
    particleKind: 'frost',
    statusEffect: Object.freeze({ kind: 'cool', durationMs: 25000 }),
    description: '长沙火炉夏日续命小风扇，手持一按清风扑面',
    parts: Object.freeze([
      Object.freeze([0, 0.045, 0, 0.026, 0.09, 0.026, 0xf2f6fa]),
      Object.freeze([0, 0.132, 0, 0.095, 0.095, 0.034, 0x72d7f0]),
      Object.freeze([0, 0.132, 0.008, 0.066, 0.02, 0.012, 0xffffff]),
      Object.freeze([0, 0.132, 0.008, 0.02, 0.066, 0.012, 0xffffff]),
    ]),
  }),
  'badminton-racket': Object.freeze({
    sku: 'badminton-racket',
    name: '街头羽毛球拍',
    priceYuan: 45,
    slot: 'hand',
    gesture: 'racket-swing',
    duration: 0.56,
    emissive: false,
    pointLightCount: 0,
    particleKind: null,
    statusEffect: null,
    description: '晚风微凉，小区楼下或操场边随时挥拍来一局',
    parts: Object.freeze([
      Object.freeze([0, 0.055, 0, 0.022, 0.11, 0.022, 0x222733]),
      Object.freeze([0, 0.175, 0, 0.012, 0.14, 0.012, 0xdce3ec]),
      Object.freeze([0, 0.295, 0, 0.125, 0.15, 0.016, 0xe84d5b]),
      Object.freeze([0, 0.295, 0, 0.095, 0.12, 0.008, 0xf7f9fc]),
    ]),
  }),
});

export function getLocalStreetToy(sku) {
  if (typeof sku !== 'string' || !Object.hasOwn(LOCAL_STREET_TOY_PROPS, sku)) return null;
  return LOCAL_STREET_TOY_PROPS[sku];
}

export function listLocalStreetToys() {
  return Object.freeze(Object.values(LOCAL_STREET_TOY_PROPS));
}

const LOCAL_PROP_BY_GESTURE = Object.freeze(Object.fromEntries(
  Object.values(LOCAL_STREET_TOY_PROPS).map(prop => [prop.gesture, prop.sku]),
));

const GESTURES = {
  confetti:{kind:'gift',duration:.36}, bubble:{kind:'blow',duration:.65}, horn:{kind:'horn',duration:.58},
  wave:{kind:'wave',duration:.68}, nod:{kind:'nod',duration:.7}, sip:{kind:'sip',duration:.94},
  gift:{kind:'gift',duration:.63},
  'sit-stool':{kind:'sit-stool',duration:.72},
  'cheer-wave':{kind:'cheer-wave',duration:.78},
  'cool-breeze':{kind:'cool-breeze',duration:.85},
  'racket-swing':{kind:'racket-swing',duration:.56},
};

function isHoldable(sku) {
  return DRINKS.has(sku) || Object.hasOwn(LOCAL_STREET_TOY_PROPS, sku);
}

function equipmentOf(value) {
  return Object.fromEntries(SLOTS.flatMap(slot=>{
    const sku=value?.[slot];
    return Object.hasOwn(PRODUCTS,sku)&&PRODUCTS[sku].slot===slot?[[slot,sku]]:[];
  }));
}

export function createStreetToys(config = {}) {
  const safeConfig = config && typeof config === 'object' ? config : {};
  const {parent,playerRoot,firstPersonMount,keyAt,resolveRecipient,onSound,onEvent,random} = safeConfig;
  const visuals = createStreetToyVisuals(parent ?? new THREE.Group(),{random});
  const actors = new Map();
  const local = register('self',playerRoot);
  const point = new THREE.Vector3(), offset = new THREE.Vector3();
  const localScratch = new THREE.Object3D(), localColor = new THREE.Color();
  let localCube = null, localMatte = null, localEmissive = null;
  let viewer = {x:0,y:0,z:0}, elapsed=0, disposed=false, firstPerson=false;
  let windupEmitter=0;

  function makeLocalPropModel(sku) {
    const prop = getLocalStreetToy(sku);
    if (!prop) return null;
    localCube ??= new THREE.BoxGeometry(1,1,1);
    localMatte ??= new THREE.MeshLambertMaterial({color:0xffffff});
    localEmissive ??= new THREE.MeshStandardMaterial({color:0xffffff,emissive:0x54fff0,emissiveIntensity:0.85});
    const group = new THREE.Group();
    group.name = `street-toy-${sku}`;
    group.userData.localStreetToy = true;
    const mesh = new THREE.InstancedMesh(localCube, prop.emissive ? localEmissive : localMatte, prop.parts.length);
    mesh.userData.sharedGeometry = true;
    localScratch.rotation.set(0,0,0);
    for (const [i,[x,y,z,w,h,d,tint]] of prop.parts.entries()) {
      localScratch.position.set(x,y,z);
      localScratch.scale.set(w,h,d);
      localScratch.updateMatrix();
      mesh.setMatrixAt(i,localScratch.matrix);
      mesh.setColorAt(i,localColor.setHex(tint));
    }
    group.add(mesh);
    return group;
  }

  function register(id,root) {
    const actor={id,root,equipment:{},held:null,gesture:null,status:null,mounts:{},mounted:{},position:null,hornAt:-Infinity};
    for (const slot of ['head','wrist','hand']) actor.mounts[slot]=root?.getObjectByName(`street-toy-${slot}`);
    actors.set(id,actor);
    return actor;
  }

  function mount(actor,slot,sku) {
    const socket=slot==='view'?firstPersonMount:actor.mounts[slot];
    if (!socket||actor.mounted[slot]?.sku===sku) return;
    if (actor.mounted[slot]) visuals.removeModel(actor.mounted[slot].mesh);
    delete actor.mounted[slot];
    if (!sku) return;
    const mesh=visuals.makeModel(sku) ?? makeLocalPropModel(sku);
    if (!mesh) return;
    socket.add(mesh);
    actor.mounted[slot]={sku,mesh};
  }

  function present(actor) {
    const shown=actor.position&&actor.position.visible!==false
      &&Math.hypot(actor.position.x-viewer.x,actor.position.z-viewer.z)<=STREET_TOY_RANGE;
    const active=shown&&!actor.position.blocked;
    const hand=active?(actor.gesture?.sku??actor.held):null;
    for (const slot of SLOTS) mount(actor,slot,shown?actor.equipment[slot]:null);
    mount(actor,'hand',hand);
    if (actor===local) mount(actor,'view',firstPerson?hand:null);
    if (!actor.root) return;
    actor.root.userData.streetToyHand=Boolean(hand);
    const gesture=active?actor.gesture:null;
    actor.root.userData.streetToyPose=gesture?{kind:gesture.kind,progress:Math.min(1,(elapsed-gesture.start)/gesture.duration)}:null;
  }

  function clearActor(actor,{held=true}={}) {
    const changed=Boolean(actor.gesture||(held&&actor.held));
    if (held) actor.held=null;
    actor.gesture=null;
    visuals.clear(actor.id);
    present(actor);
    return changed;
  }

  function emitAt(kind,count,actor,{at,forward=false}={}) {
    const p=actor.position;
    if (!p||p.visible===false||Math.hypot(p.x-viewer.x,p.z-viewer.z)>STREET_TOY_RANGE) return;
    const yaw=p.yaw??0;
    const origin=at??{x:p.x+Math.sin(yaw)*.38,y:p.y+1.22,z:p.z-Math.cos(yaw)*.38};
    visuals.emit(kind,count,origin,{owner:actor.id,chunkKey:keyAt?.(p.x,p.z),floor:p.y-(kind==='glow'?1:0),yaw:forward?yaw:null});
  }

  function gesture(actor,id,sku) {
    actor.gesture={...GESTURES[id],sku,start:elapsed};
    present(actor);
  }

  function animate(actor,action,sku,target=actor) {
    if (!actor?.position||actor.position.blocked&&action!=='drink') return false;
    switch (action) {
      case 'confetti':
        gesture(actor,action,sku);
        emitAt('confetti',PRODUCTS[sku].effect.particleCount,actor,{forward:true});
        break;
      case 'bubble':
        gesture(actor,action,sku);
        emitAt('bubble',PRODUCTS[sku].effect.bubbleCount,actor,{forward:true});
        break;
      case 'horn':
        if (elapsed-actor.hornAt<STREET_HORN_COOLDOWN) return false;
        actor.hornAt=elapsed;
        gesture(actor,action,sku);
        if (Math.hypot(actor.position.x-viewer.x,actor.position.z-viewer.z)<=STREET_TOY_RANGE) onSound?.('novelty-horn',actor.position);
        break;
      case 'wave':
        if (actor.equipment.wrist!=='glow-bracelet') return false;
        gesture(actor,action);
        break;
      case 'nod':
        if (actor.equipment.head!=='bouncing-duck-hat') return false;
        gesture(actor,action);
        break;
      case 'drink': {
        if (actor.held===sku) actor.held=null;
        if (!actor.position.blocked) gesture(actor,target===actor?'sip':'gift',sku);
        if (target) {
          const {status,durationMs}=PRODUCTS[sku].effect;
          target.status={kind:status,until:elapsed+durationMs/1000};
          if (!target.position?.blocked) emitAt(status,8,target);
        }
        break;
      }
      case 'sit-stool':
      case 'cheer-wave':
      case 'cool-breeze':
      case 'racket-swing': {
        const expectedSku=LOCAL_PROP_BY_GESTURE[action];
        const resolvedSku=sku??expectedSku;
        const prop=getLocalStreetToy(resolvedSku);
        if (!prop||prop.gesture!==action) return false;
        actor.held=resolvedSku;
        gesture(actor,action,resolvedSku);
        if (prop.particleKind) emitAt(prop.particleKind,prop.particleKind==='glow'?4:6,actor,{forward:prop.particleKind==='frost'});
        if (prop.statusEffect) {
          actor.status={kind:prop.statusEffect.kind,until:elapsed+prop.statusEffect.durationMs/1000};
        }
        break;
      }
      default: return false;
    }
    return true;
  }

  function publish(type,details) {
    onEvent?.(Object.freeze({type,...details}));
  }

  function setEquipment(actor,value) {
    const next=equipmentOf(value);
    if (SLOTS.every(slot=>next[slot]===actor.equipment[slot])) return false;
    clearActor(actor,{held:false});
    actor.equipment=next;
    present(actor);
    return true;
  }

  // The caller supplies a committed result (or its effects array). No inventory
  // or balance changes occur here. Product definitions bound visuals for peers.
  function applyEffects(result) {
    if (disposed||(!Array.isArray(result)&&result?.ok!==true)) return false;
    const effects=Array.isArray(result)?result:result.effects;
    if (!Array.isArray(effects)) return false;
    let changed=false;
    for (const effect of effects) {
      const sku=effect?.sku,product=Object.hasOwn(PRODUCTS,sku)?PRODUCTS[sku]:null;
      if (effect?.type==='purchase-completed'&&DRINKS.has(sku)) {
        changed=act('hold',sku)||changed;
        continue;
      }
      if (!product||product.effect.type!==effect.type) continue;
      const target=effect.target??'self';
      if (target!=='self'&&!product.giftable) continue;
      if (product.slot) {
        if (setEquipment(local,{...local.equipment,[product.slot]:sku})) {
          changed=true;
          publish('presentation',{state:getState()});
        }
        continue;
      }
      const action=effect.type==='burst-confetti'?'confetti'
        :effect.type==='blow-bubbles'?'bubble'
        :effect.type==='play-street-sound'?'horn'
        :effect.type==='apply-drink-status'?'drink'
        :effect.type==='use-street-toy'?(effect.gesture??product.effect.gesture??getLocalStreetToy(sku)?.gesture??null)
        :null;
      if (!action) continue;
      const recipient=actors.get(target)??resolveRecipient?.(target)??null;
      if (animate(local,action,sku,recipient)) {
        changed=true;
        publish('action',{action,sku,target});
      }
    }
    if (changed) visuals.update(0,viewer);
    return changed;
  }

  function act(action,sku) {
    if (disposed) return false;
    if (action==='stow') {
      const changed=clearActor(local);
      if (changed) publish('presentation',{state:getState()});
      return changed;
    }
    if (action==='unequip') {
      if (!SLOTS.includes(sku)||!local.equipment[sku]) return false;
      const next={...local.equipment};
      delete next[sku];
      setEquipment(local,next);
      publish('presentation',{state:getState()});
      return true;
    }
    if (local.position?.blocked) return false;
    if (action==='hold'&&isHoldable(sku)) {
      if (local.held===sku) return false;
      clearActor(local);
      local.held=sku;
      present(local);
      publish('presentation',{state:getState()});
      return true;
    }
    if (action==='use-prop') {
      const resolvedSku=sku??local.held;
      const prop=getLocalStreetToy(resolvedSku);
      if (prop&&animate(local,prop.gesture,prop.sku)) {
        visuals.update(0,viewer);
        publish('action',{action:prop.gesture,sku:prop.sku});
        return true;
      }
      return false;
    }
    if (Object.hasOwn(LOCAL_PROP_BY_GESTURE,action)) {
      const resolvedSku=sku??LOCAL_PROP_BY_GESTURE[action];
      if (animate(local,action,resolvedSku)) {
        visuals.update(0,viewer);
        publish('action',{action,sku:resolvedSku});
        return true;
      }
      return false;
    }
    if ((action==='wave'||action==='nod')&&animate(local,action)) {
      publish('action',{action});
      return true;
    }
    return false;
  }

  function restoreEquipment(value) {
    if (disposed||!setEquipment(local,value)) return false;
    publish('presentation',{state:getState()});
    return true;
  }

  function setPeer(id,root,position,state) {
    if (disposed||typeof id!=='string'||!id||id==='self'||!root
      ||![position?.x,position?.y,position?.z].every(Number.isFinite)) return false;
    let actor=actors.get(id);
    if (actor?.root!==root) {
      removePeer(id);
      actor=register(id,root);
      const owners=root.parent?[root,root.parent]:[root];
      const removed=()=>removePeer(id);
      for (const owner of owners) owner.addEventListener('removed',removed);
      actor.onDetach=()=>{for (const owner of owners) owner.removeEventListener('removed',removed);};
    }
    actor.position=position;
    if (state) {
      setEquipment(actor,state.equipment);
      actor.held=isHoldable(state.held)?state.held:null;
    }
    if (position.blocked) clearActor(actor,{held:false});
    present(actor);
    return true;
  }

  function applyPeerAction(id,payload={}) {
    if (!payload||typeof payload!=='object') return false;
    const {action,sku,target='self'}=payload;
    const isLocalPropAction=Object.hasOwn(LOCAL_PROP_BY_GESTURE,action);
    const product=Object.hasOwn(PRODUCTS,sku)?PRODUCTS[sku]:null;
    const expected={confetti:'burst-confetti',bubble:'blow-bubbles',horn:'play-street-sound',drink:'apply-drink-status'};
    if (action!=='wave'&&action!=='nod'&&!isLocalPropAction&&(!product||product.effect.type!==expected[action])) return false;
    const actor=actors.get(id);
    if (!actor||actor===local) return false;
    const resolvedSku=isLocalPropAction?(sku??LOCAL_PROP_BY_GESTURE[action]):sku;
    const changed=animate(actor,action,resolvedSku,target==='self'?actor:target==='local'?local:actors.get(target)??null);
    if (changed) visuals.update(0,viewer);
    return changed;
  }

  function removePeer(id) {
    const actor=actors.get(id);
    if (!actor||actor===local) return false;
    actor.onDetach?.();
    actor.position=null;
    clearActor(actor);
    actors.delete(id);
    visuals.update(0,viewer);
    return true;
  }

  function setView(position,options={}) {
    if (disposed||!position||!Number.isFinite(position.x)||!Number.isFinite(position.y)||!Number.isFinite(position.z)) return;
    const {blocked=false,first=false}=options&&typeof options==='object'?options:{};
    const wasBlocked=local.position?.blocked;
    viewer=position;
    local.position={...position,blocked};
    firstPerson=first;
    if (blocked&&!wasBlocked) clearActor(local,{held:false});
    present(local);
  }

  function update(dt) {
    if (disposed||!Number.isFinite(dt)||dt<0) return;
    elapsed+=dt;
    windupEmitter+=dt;
    const emitCup=windupEmitter>=.11;
    if (emitCup) windupEmitter%=.11;
    for (const actor of actors.values()) {
      if (actor.gesture&&elapsed-actor.gesture.start>=actor.gesture.duration) actor.gesture=null;
      if (actor.status?.until<=elapsed) actor.status=null;
      present(actor);
      const prop=actor.mounted.view?.mesh??actor.mounted.hand?.mesh;
      if (emitCup&&prop&&DRINKS.has(actor.held)&&!actor.gesture) {
        parent.worldToLocal(prop.localToWorld(point.set(0,.151,0)));
        emitAt(actor.held==='hot-milk-tea'?'steam':'frost',1,actor,{at:point});
      }
      const bracelet=actor.mounted.wrist?.mesh;
      if (dt>0&&bracelet&&actor.gesture?.kind==='wave') {
        parent.worldToLocal(bracelet.localToWorld(offset.set(0,0,0)));
        emitAt('glow',1,actor,{at:offset});
      }
    }
    visuals.update(dt,viewer);
  }

  function getState() {
    return {equipment:{...local.equipment},held:local.held,status:local.status?.kind??null,
      statusRemainingMs:local.status?Math.max(0,Math.ceil((local.status.until-elapsed)*1000)):0,
      action:local.gesture?.kind??null,blocked:Boolean(local.position?.blocked),
      hornReady:elapsed-local.hornAt>=STREET_HORN_COOLDOWN,
      particles:visuals.getState()};
  }

  return {act,applyEffects,restoreEquipment,setView,update,setPeer,applyPeerAction,removePeer,getState,
    exit({preserveHeld=false}={}){
      if (disposed) return false;
      const changed=clearActor(local,{held:!preserveHeld});
      visuals.update(0,viewer);
      if (changed) publish('presentation',{state:getState()});
      return changed;
    },
    releaseChunk(key){visuals.clear(undefined,key);visuals.update(0,viewer);},
    dispose(){
      if (disposed) return;
      disposed=true;
      local.position=null;
      clearActor(local);
      for (const id of actors.keys()) removePeer(id);
      actors.clear();
      localCube?.dispose();
      localMatte?.dispose();
      localEmissive?.dispose();
      visuals.dispose();
    },
  };
}

export function createStreetHorn() {
  let context;
  return {
    play(){
      const Audio=globalThis.AudioContext??globalThis.webkitAudioContext;
      if (!Audio) return;
      try {
        context??=new Audio();
        if (context.state==='suspended') context.resume().catch(()=>{});
        const start=context.currentTime;
        const voice=context.createOscillator(),gain=context.createGain();
        voice.type='triangle';
        voice.frequency.setValueAtTime(410,start);
        voice.frequency.exponentialRampToValueAtTime(175,start+.21);
        gain.gain.setValueAtTime(.001,start);
        gain.gain.linearRampToValueAtTime(.12,start+.025);
        gain.gain.exponentialRampToValueAtTime(.001,start+.25);
        voice.connect(gain).connect(context.destination);
        voice.start(start);
        voice.stop(start+.25);
      } catch { /* Audio can be disabled by the browser. */ }
    },
    dispose(){context?.close().catch(()=>{});},
  };
}
