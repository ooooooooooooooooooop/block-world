import * as THREE from 'three';
import {makeBlockPerson} from './character.mjs';
import {applyCharacterV2Decorations, normalizeCharacterIdentityV2} from './character-creator-v2.mjs';
import {decodePlayerAppearance} from './player-appearance.mjs';
import {createBikeModel} from './bike-model.mjs';
import {createScooterModel} from './scooter-model.mjs';
import {vehicleSpec} from './vehicle-contract.mjs';
import {createVehicleModel} from './vehicle-models.mjs';
import {VEHICLE_PART_SLOTS} from './scooter-contract.mjs';
import {BUBBLE_PRESETS, FISHING_SNAPSHOT_TTL_MS, MAX_ROOM_PEERS, RIDE_SNAPSHOT_TTL_MS,
  SOCIAL_EFFECT_MS, staticRideDisplay} from './room-protocol.mjs';
import {HELD_ITEMS, POSE_DURATION_MS, STATE_INTERVAL_MS} from './multiplayer-client.mjs';
import {PRODUCTS} from './economy-catalog.mjs';
import {createStreetToyVisuals, STREET_TOY_RANGE} from './street-toy-visuals.mjs';
import {createFishingVisuals, FISHING_ACTIVE_PHASES} from './fishing-visuals.mjs';

const BUBBLE_DURATION_MS = 5000;
const DISPLAY_DISTANCE = 120;
const NAMEPLATE_OFFSET = .31;
const BUBBLE_OFFSET = .74;
const FISH_WEIGHT_OFFSET = 1.12;
const FISHING_DISPLAY_DISTANCE = 24;
const HORN_DISPLAY_MS = 450;
const poseProps = {'hold-bowl': 'noodle-bowl', 'raise-fish': 'fish-trophy'};
const toyFeedback = {
  'burst-confetti': {gesture: 'gift', particle: 'confetti', countKey: 'particleCount'},
  'blow-bubbles': {gesture: 'blow', particle: 'bubble', countKey: 'bubbleCount'},
  'play-street-sound': {gesture: 'horn'},
};

export function interpolatePeer(current, target, dt) {
  if (!current || Math.hypot(target.x - current.x, target.y - current.y, target.z - current.z) > 12) {
    return {x: target.x, y: target.y, z: target.z, yaw: target.yaw};
  }
  const alpha = 1 - Math.exp(-14 * dt);
  for (const axis of ['x', 'y', 'z']) current[axis] += (target[axis] - current[axis]) * alpha;
  const angle = target.yaw - current.yaw;
  current.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * alpha;
  return current;
}

export function carpoolSeatPose(driver, {vehicleId, seatIndex}) {
  const {category, dimensions: {width, wheelbase}} = vehicleSpec(vehicleId);
  const car = category === 'car';
  const side = car ? width * (seatIndex === 0 ? .23 : ((seatIndex - 1) % 3 - 1) * .25) : 0;
  const rear = car ? wheelbase * (seatIndex === 0 ? -.13 : .24 + .25 * Math.floor((seatIndex - 1) / 3)) : wheelbase * .3;
  const sin = Math.sin(driver.yaw), cos = Math.cos(driver.yaw);
  return {x: driver.x + side * cos + rear * sin, y: driver.y + (car ? .34 : .25),
    z: driver.z - side * sin + rear * cos, yaw: driver.yaw};
}

export function applyFriendPose(person, poseId, phase) {
  person.pose({mode: poseId === 'wave' ? 'wave' : 'stand', phase});
  const [left, right] = person.arms;
  if (poseId === 'wave' && right.rotation.z === 0) left.rotation.z = -2.35 - Math.sin(phase * 2) * .1;
  if (poseId === 'peace') left.rotation.z = -2.25;
  if (poseId === 'hold-bowl') {
    left.rotation.x = -1.1;
    right.rotation.x = -1.1;
  }
  if (poseId === 'raise-fish') right.rotation.z = 2.25;
  person.root.userData.pose = poseId;
}

function label(text, bubble = false) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '600 30px system-ui, sans-serif';
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width + 32);
  canvas.height = 52;
  ctx.fillStyle = bubble ? '#204947' : '#142a29';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#d2b77a';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff0c6';
  ctx.fillText(text, canvas.width / 2, 26);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({map, depthWrite: false, toneMapped: false}));
  sprite.scale.set(.31 * canvas.width / canvas.height, .31, 1);
  return sprite;
}

function disposeLabel(sprite) {
  if (!sprite) return;
  sprite.removeFromParent();
  sprite.material.map.dispose();
  sprite.material.dispose();
}

export function createMultiplayerPeers({scene, surfaces, getLocale, onRideHorn = () => {}}) {
  const peers = new Map();
  const crown = new THREE.Vector3();
  const particleSpace = new THREE.Group();
  let lastFrame, visuals, fishingVisuals;
  function clearHorn(peer) {
    peer.horn = null;
    disposeLabel(peer.hornSprite);
    peer.hornSprite = null;
  }
  function clearFishing(peer) {
    if (!peer.visibleFishing) return;
    fishingVisuals?.hide(peer.id);
    disposeLabel(peer.fishWeight);
    if (peer.visibleFishing.phase === 'caught') peer.person.setStreetProp(null);
    peer.fishWeight = null;
    peer.fishWeightText = null;
    peer.visibleFishing = null;
  }
  function remove(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    clearFishing(peer);
    peer.root.removeFromParent();
    disposeLabel(peer.nameplate);
    disposeLabel(peer.bubbleSprite);
    clearHorn(peer);
    peer.bike?.dispose();
    peer.scooter?.dispose();
    peer.vehicle?.dispose();
    for (const effect of peer.effects.values()) effect.model.removeFromParent();
    visuals?.clear(id);
    peer.decorations?.dispose();
    const materials = new Set();
    peer.person.root.traverse(part => {
      if (!part.isMesh) return;
      part.geometry.dispose();
      materials.add(part.material);
    });
    // The palette textures belong to the world.
    for (const material of materials) material.dispose();
  }
  function clear() {
    for (const id of peers.keys()) remove(id);
    visuals?.dispose();
    visuals = undefined;
    fishingVisuals?.dispose();
    fishingVisuals = undefined;
    particleSpace.removeFromParent();
    lastFrame = undefined;
  }
  function showEffect(peer, event, id, at) {
    const product = Object.hasOwn(PRODUCTS, id) ? PRODUCTS[id] : null;
    if (!product) return;
    const {effect} = product;
    const feedback = event === 'toy' ? toyFeedback[effect.type] :
      event === 'drink' && product.giftable ? {gesture: 'sip', particle: effect.status} : null;
    if (!feedback && !(event === 'wear' && product.kind === 'wearable')) return;
    if (!visuals) {
      scene.add(particleSpace);
      visuals = createStreetToyVisuals(particleSpace);
    }
    const slot = product.slot ?? 'hand';
    const model = visuals.makeModel(id);
    if (!model) return;
    peer.effects.get(slot)?.model.removeFromParent();
    peer.person.root.getObjectByName('street-toy-' + slot).add(model);
    const duration = SOCIAL_EFFECT_MS[event];
    peer.effects.set(slot, {id, model, start: at, expires: at + duration,
      gesture: feedback?.gesture, particle: feedback?.particle, count: effect[feedback?.countKey] ?? 8});
  }
  function receive(member, event, at, action) {
    let peer = peers.get(member.peerId);
    if (!peer && !member.state) return;
    if (!peer) {
      const root = new THREE.Group();
      root.name = 'room-peer';
      root.visible = false;
      const playerLook = normalizeCharacterIdentityV2(decodePlayerAppearance(member.avatar));
      const person = makeBlockPerson({surfaces, playerAppearance: playerLook, appearance: {bag: 0}});
      const decorations = applyCharacterV2Decorations(person.root, playerLook);
      person.root.traverse(part => { part.castShadow = false; });
      const nameplate = label(member.name);
      root.add(person.root, nameplate);
      scene.add(root);
      const headFrame = person.root.getObjectByName('head').parent;
      const {topY} = person.getBodyAnchors();
      person.root.updateMatrixWorld(true);
      const localTop = headFrame.worldToLocal(person.root.localToWorld(new THREE.Vector3(0, topY, 0)));
      peer = {id: member.peerId, name: member.name, avatar: member.avatar, root, person, decorations, nameplate,
        headFrame, topY: localTop.y, phase: 0, target: member.state, effects: new Map()};
      peers.set(peer.id, peer);
    }
    if (event === 'state') {
      if (Number.isSafeInteger(member.state.seq) && member.state.seq <= peer.stateSeq) return;
      peer.stateSeq = member.state.seq;
      peer.previousRide = peer.target.mode === 'bike' ? peer.renderedRide : null;
      peer.rideAt = at;
      peer.target = member.state;
      peer.fishingAt = at;
      peer.supportsFishing ||= Object.hasOwn(member.state, 'fishing');
    }
    if (event === 'ride_horn' && peer.target.mode === 'bike' && !peer.seatId && action.seq > (peer.hornSeq ?? -1)) {
      clearHorn(peer);
      peer.hornSeq = action.seq;
      peer.horn = {at, sku: peer.target.ride?.horn ?? null};
    }
    if (event === 'state' || event === 'seat') {
      peer.seatId = member.seatId ?? null;
      if (peer.seatId || peer.target.mode !== 'bike') clearHorn(peer);
      if (peer.seatId || peer.target.mode !== 'fish' || !FISHING_ACTIVE_PHASES.includes(peer.target.fishing?.phase)) {
        peer.fishingAt = undefined;
        clearFishing(peer);
      }
    }
    if (event === 'bubble') peer.bubble = {id: action.presetId, expires: at + BUBBLE_DURATION_MS};
    if (event === 'pose') peer.pose = {id: action.poseId, expires: at + POSE_DURATION_MS};
    if (event === 'toy' || event === 'wear') showEffect(peer, event, action.productId, at);
    if (event === 'drink') showEffect(peer, event, action.drinkId, at);
  }
  function rideMotion(peer, at) {
    const ride = peer.target.ride;
    if (!ride) return null;
    const age = at - peer.rideAt;
    if (age >= RIDE_SNAPSHOT_TTL_MS) return staticRideDisplay(ride);
    const from = peer.previousRide?.kind === ride.kind ? peer.previousRide : staticRideDisplay(ride);
    const t = THREE.MathUtils.clamp(age / STATE_INTERVAL_MS, 0, 1);
    const fade = THREE.MathUtils.clamp((RIDE_SNAPSHOT_TTL_MS - age) / STATE_INTERVAL_MS, 0, 1);
    const phase = from.stunt === ride.stunt ? THREE.MathUtils.lerp(from.phase, ride.phase, t) : ride.phase;
    return {...ride, phase, pitch: THREE.MathUtils.lerp(from.pitch, ride.pitch, t) * fade,
      lean: THREE.MathUtils.lerp(from.lean, ride.lean, t) * fade};
  }
  function renderRide(peer, riding, distance, dt, at) {
    const ride = peer.renderedRide = riding ? rideMotion(peer, at) : null;
    const kind = riding ? ride?.kind ?? 'bike' : null;
    if (kind === 'bike' && !peer.bike) {
      peer.bike = createBikeModel();
      peer.root.add(peer.bike.root);
    }
    if (kind === 'scooter') {
      if (!peer.scooter) {
        peer.scooter = createScooterModel();
        peer.root.add(peer.scooter.root);
      }
      if (VEHICLE_PART_SLOTS.some(slot => ride[slot] !== peer.scooterLoadout?.[slot])) {
        peer.scooter.setLoadout(ride);
        peer.scooterLoadout = ride;
      }
      peer.scooter.update({distance, speed: dt > 0 ? distance / dt : 0, dt, lean: ride.lean, pitch: ride.pitch});
    }
    if (peer.bike) {
      peer.bike.root.visible = kind === 'bike';
      if ((kind === 'bike' && (distance || ride)) || peer.bikeAnimated) {
        peer.bike.update(kind === 'bike' ? {distance, lean: ride?.lean, pitch: ride?.pitch} : {});
      }
      peer.bikeAnimated = kind === 'bike' && Boolean(ride?.lean || ride?.pitch);
    }
    if (peer.scooter) peer.scooter.root.visible = kind === 'scooter';
    if (kind && kind !== 'bike' && kind !== 'scooter') {
      if (peer.vehicle?.vehicleId !== kind) {
        peer.vehicle?.dispose();
        peer.vehicle = createVehicleModel(kind);
        peer.root.add(peer.vehicle.root);
      }
      peer.vehicle.update({distance, speed: dt > 0 ? distance / dt : 0, dt});
    }
    if (peer.vehicle) peer.vehicle.root.visible = peer.vehicle.vehicleId === kind;
    return kind;
  }
  function render(at, originX, originZ, x, z, carpool) {
    const dt = Math.min(.15, Math.max(0, (at - (lastFrame ?? at)) / 1000));
    lastFrame = at;
    particleSpace.position.set(-originX, 0, -originZ);
    for (const peer of peers.values()) peer.current = interpolatePeer(peer.current, peer.target, dt);
    for (const peer of peers.values()) {
      const oldX = peer.presented?.x, oldZ = peer.presented?.z;
      const state = peer.target;
      const seat = carpool?.getSeat(peer.id);
      const driver = seat?.driverId === carpool?.selfId ? carpool?.localDriver : peers.get(seat?.driverId)?.current;
      const passenger = Boolean(seat && driver);
      const position = passenger ? carpoolSeatPose(driver, seat) : peer.current;
      peer.presented = {...position};
      const distance = oldX === undefined ? 0 : Math.hypot(position.x - oldX, position.z - oldZ);
      const seated = passenger || Boolean(peer.seatId) || state.mode === 'sit';
      const riding = !seated && state.mode === 'bike';
      peer.root.position.set(position.x - originX, position.y, position.z - originZ);
      peer.root.rotation.y = position.yaw;
      const viewDistance = Math.hypot(position.x - x, position.z - z);
      peer.root.visible = viewDistance <= DISPLAY_DISTANCE;
      const fishing = !seated && state.mode === 'fish' && viewDistance <= FISHING_DISPLAY_DISTANCE &&
        at - peer.fishingAt < FISHING_SNAPSHOT_TTL_MS && FISHING_ACTIVE_PHASES.includes(state.fishing?.phase)
        ? state.fishing : null;
      if (fishing) {
        fishingVisuals ??= createFishingVisuals({parent: scene, maxActors: MAX_ROOM_PEERS - 1});
        fishingVisuals.update(peer.id, {origin: peer.root.position, yaw: position.yaw, fishing}, dt);
        peer.visibleFishing = fishing;
      } else clearFishing(peer);
      const catchInHand = fishing?.phase === 'caught' && fishing.fishId ? fishing : null;
      const pose = catchInHand ? 'raise-fish' :
        !fishing && !riding && !seated && peer.pose?.expires > at ? peer.pose.id : null;
      const weightText = catchInHand
        ? `${catchInHand.weightG} ${getLocale() === 'en' ? 'g' : '克'}` : null;
      if (peer.fishWeightText !== weightText) {
        disposeLabel(peer.fishWeight);
        peer.fishWeight = weightText ? label(weightText, true) : null;
        if (peer.fishWeight) peer.root.add(peer.fishWeight);
        peer.fishWeightText = weightText;
      }
      for (const [slot, effect] of peer.effects) {
        if (effect.expires <= at) {
          effect.model.removeFromParent();
          peer.effects.delete(slot);
        }
      }
      const bubble = peer.bubble?.expires > at ? BUBBLE_PRESETS.find(preset => preset.id === peer.bubble.id) : null;
      const text = bubble?.[getLocale() === 'en' ? 'en' : 'zh'];
      if (peer.bubbleText !== text) {
        disposeLabel(peer.bubbleSprite);
        peer.bubbleSprite = text ? label(text, true) : null;
        if (peer.bubbleSprite) peer.root.add(peer.bubbleSprite);
        peer.bubbleText = text;
      }
      if (!riding || viewDistance > STREET_TOY_RANGE || at - peer.horn?.at >= HORN_DISPLAY_MS) {
        clearHorn(peer);
      } else if (peer.horn && !peer.hornSprite) {
        peer.hornSprite = label('♪', true);
        peer.root.add(peer.hornSprite);
        onRideHorn({peerId: peer.id, sku: peer.horn.sku, position: {...position}});
      }
      if (!peer.root.visible) continue;
      const vehicle = renderRide(peer, riding, distance, dt, at);
      peer.phase += distance * (riding ? 4 : 2.2);
      const hand = peer.effects.get('hand');
      const gesture = !fishing && !riding && !seated && !pose && hand?.gesture && at - hand.start < 950;
      if (hand) hand.model.visible = Boolean(gesture);
      peer.person.root.userData.streetToyHand = Boolean(gesture);
      peer.person.root.userData.streetToyPose = gesture ? {kind: hand.gesture, progress: (at - hand.start) / 950} : null;
      if (hand?.particle && !hand.emitted) {
        hand.emitted = true;
        if (viewDistance <= STREET_TOY_RANGE) {
          visuals.emit(hand.particle, hand.count, {...position, y: position.y + (seated ? 1 : 1.45)},
            {owner: peer.id, yaw: position.yaw});
        }
      }
      const transmittedHeld = peer.supportsFishing && state.heldItem === 'fish-trophy' ? null : state.heldItem;
      const held = poseProps[pose] ?? (fishing ? null : transmittedHeld);
      peer.person.setStreetProp(HELD_ITEMS.includes(held) ? held : null, catchInHand ?? undefined);
      if (pose) applyFriendPose(peer.person, pose, at / 1000);
      else {
        peer.person.pose({mode: seated || peer.vehicle?.root.visible ? 'seated' : vehicle ?? (distance > .002 ? 'walk' : 'idle'), phase: peer.phase, dt,
          bikePitch: peer.renderedRide?.pitch, bikeLean: peer.renderedRide?.lean});
        if (fishing) {
          const {phase, bend, tension, castProgress} = fishing;
          peer.person.arms[1].rotation.x = phase === 'casting' ? -2.2 + 1.4 * castProgress :
            phase === 'charging' ? -2.2 : -1 - .65 * bend - .15 * tension;
          peer.person.root.userData.pose = phase;
        } else if (!peer.supportsFishing && !seated && !gesture && state.mode === 'fish') {
          peer.person.arms[1].rotation.x = -1;
          peer.person.root.userData.pose = 'fish';
        }
      }
      // The standing anchor is in head-frame coordinates. Follow the posed rig
      // while keeping both labels upright and vertically clear of the hair.
      crown.set(0, peer.topY, 0);
      peer.root.worldToLocal(peer.headFrame.localToWorld(crown));
      peer.nameplate.position.set(crown.x, crown.y + NAMEPLATE_OFFSET, crown.z);
      peer.bubbleSprite?.position.set(crown.x, crown.y + BUBBLE_OFFSET, crown.z);
      peer.fishWeight?.position.set(crown.x, crown.y + FISH_WEIGHT_OFFSET, crown.z);
      peer.hornSprite?.position.set(crown.x, crown.y + FISH_WEIGHT_OFFSET, crown.z);
    }
    visuals?.update(dt, {x, z});
  }
  const actors = () => [...peers.values()].filter(peer => peer.root.visible)
    .map(peer => ({id: peer.id, name: peer.name, root: peer.person.root, remote: true}));
  const inspect = () => [...peers.values()].map(peer => ({
    id: peer.id, name: peer.name, avatar: peer.avatar, visible: peer.root.visible, target: {...peer.target},
    local: peer.root.position.toArray(), global: peer.presented && {...peer.presented},
    bike: Boolean(peer.bike?.root.visible), held: peer.person.root.getObjectByName('street-life-hand')?.userData.visual,
    scooter: Boolean(peer.scooter?.root.visible), ride: peer.renderedRide && {...peer.renderedRide},
    bubble: peer.bubbleText, pose: peer.person.root.userData.pose,
    seatId: peer.seatId ?? null, socialEffects: [...peer.effects.values()].map(effect => effect.id),
    fishing: peer.visibleFishing ? {...peer.visibleFishing} : null,
  }));
  return {receive, remove, clear, render, actors, inspect, getPose: id => peers.get(id)?.current};
}
