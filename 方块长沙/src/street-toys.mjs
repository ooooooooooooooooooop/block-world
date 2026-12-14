import * as THREE from 'three';
import {PRODUCTS} from './economy-catalog.mjs';
import {createStreetToyVisuals,STREET_TOY_RANGE} from './street-toy-visuals.mjs';

export const STREET_HORN_COOLDOWN = 1.25;
const DRINKS = new Set(['hot-milk-tea','iced-drink']);
const SLOTS = ['head','wrist'];
const GESTURES = {
  confetti:{kind:'gift',duration:.36}, bubble:{kind:'blow',duration:.65}, horn:{kind:'horn',duration:.58},
  wave:{kind:'wave',duration:.68}, nod:{kind:'nod',duration:.7}, sip:{kind:'sip',duration:.94},
  gift:{kind:'gift',duration:.63},
};

function equipmentOf(value) {
  return Object.fromEntries(SLOTS.flatMap(slot=>{
    const sku=value?.[slot];
    return Object.hasOwn(PRODUCTS,sku)&&PRODUCTS[sku].slot===slot?[[slot,sku]]:[];
  }));
}

export function createStreetToys({parent,playerRoot,firstPersonMount,keyAt,resolveRecipient,onSound,onEvent,random}={}) {
  const visuals = createStreetToyVisuals(parent,{random});
  const actors = new Map();
  const local = register('self',playerRoot);
  const point = new THREE.Vector3(), offset = new THREE.Vector3();
  let viewer = {x:0,y:0,z:0}, elapsed=0, disposed=false, firstPerson=false;
  let windupEmitter=0;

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
    const mesh=visuals.makeModel(sku);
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
      const action=effect.type==='burst-confetti'?'confetti':effect.type==='blow-bubbles'?'bubble':
        effect.type==='play-street-sound'?'horn':'drink';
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
    if (action==='hold'&&DRINKS.has(sku)) {
      if (local.held===sku) return false;
      clearActor(local);
      local.held=sku;
      present(local);
      publish('presentation',{state:getState()});
      return true;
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
      actor.held=DRINKS.has(state.held)?state.held:null;
    }
    if (position.blocked) clearActor(actor,{held:false});
    present(actor);
    return true;
  }

  function applyPeerAction(id,{action,sku,target='self'}={}) {
    const product=Object.hasOwn(PRODUCTS,sku)?PRODUCTS[sku]:null;
    const expected={confetti:'burst-confetti',bubble:'blow-bubbles',horn:'play-street-sound',drink:'apply-drink-status'};
    if (action!=='wave'&&action!=='nod'&&(!product||product.effect.type!==expected[action])) return false;
    const actor=actors.get(id);
    if (!actor||actor===local) return false;
    const changed=animate(actor,action,sku,target==='self'?actor:target==='local'?local:actors.get(target)??null);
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

  function setView(position,{blocked=false,first=false}={}) {
    if (disposed) return;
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
