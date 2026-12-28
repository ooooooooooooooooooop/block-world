// A small 3D radius can still reach through a floor. Validate both the standing
// layer and the intervening walk; use this for hints, dialogs and invitations.
export const ACTOR_INTERACTION_RULES=Object.freeze({radius:5,maxLevelDifference:.9,probeSpacing:.25});
export const INTERACTION_STABILITY_RULES=Object.freeze({
  holdDurationSec:0.45,
  releaseRadius:6.2,
  switchHysteresisMeters:0.45,
  hintMaxDistance:24,
  hintWallCheckRadius:8,
});
export const INTERACTION_HINT_MAX_DISTANCE=INTERACTION_STABILITY_RULES.hintMaxDistance;
export function actorReachability(from,to,{radius=ACTOR_INTERACTION_RULES.radius,maxLevelDifference=ACTOR_INTERACTION_RULES.maxLevelDifference,probeSpacing=ACTOR_INTERACTION_RULES.probeSpacing,probeStep}={}){
  if(![from?.x,from?.y,from?.z,to?.x,to?.y,to?.z].every(Number.isFinite))return {allowed:false,reason:'invalid-position'};
  const distance=Math.hypot(to.x-from.x,to.y-from.y,to.z-from.z);
  if(distance>=radius)return {allowed:false,reason:'too-far',distance};
  if(Math.abs(to.y-from.y)>maxLevelDifference)return {allowed:false,reason:'different-standing-level',distance};
  if(typeof probeStep!=='function')throw new TypeError('Actor interaction requires a walkability probe');
  let previous={...from};const count=Math.max(1,Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/probeSpacing));
  for(let i=1;i<=count;i++){
    const t=i/count,x=from.x+(to.x-from.x)*t,z=from.z+(to.z-from.z)*t,result=probeStep({x,z,previous});
    if(!result||result.blocked||!Number.isFinite(result.y))return {allowed:false,reason:result?.reason??'blocked-walk',distance};
    previous={x,y:result.y,z};
  }
  if(Math.abs(previous.y-to.y)>.35)return {allowed:false,reason:'different-walk-surface',distance};
  return {allowed:true,reason:'same-reachable-standing-level',distance};
}

export function formatInteractionPrompt(message,{touch=false}={}){
  if(!message||!touch)return message??'';
  return String(message)
    .replace(/再按\s*E\s*/g,'点击互动')
    .replace(/按\s*E\s*/g,'点击互动')
    .replace(/\bpress\s+E\b/gi,'tap Interact');
}

function facingScore(from,target,yaw=0){
  if(!target||!Number.isFinite(from?.x)||!Number.isFinite(from?.z)||!Number.isFinite(target?.x)||!Number.isFinite(target?.z))return 0;
  const dx=target.x-from.x,dz=target.z-from.z,len=Math.hypot(dx,dz);
  if(len<1e-6)return 1;
  // Player forward in world.mjs uses yaw where 0 faces -Z: forwardX = Math.sin(yaw), forwardZ = -Math.cos(yaw)
  const fx=Math.sin(yaw),fz=-Math.cos(yaw);
  return (dx*fx+dz*fz)/len;
}

export function resolveInteractionTarget({from,yaw=0,npc=null,placeCandidate=null}={}){
  if(!npc&&!placeCandidate)return {kind:'none',npc:null,placeCandidate:null};
  if(!npc)return {kind:'place',npc:null,placeCandidate};
  if(!placeCandidate)return {kind:'npc',npc,placeCandidate:null};
  if(npc.namedNpc)return {kind:'npc',npc,placeCandidate:null};
  if(placeCandidate.place?.priorityOverNpc)return {kind:'place',npc:null,placeCandidate};
  const npcPos=npc.root?.position??npc;
  const placePos=placeCandidate.anchor??placeCandidate.place?.anchor??placeCandidate.place;
  const npcDist=Number.isFinite(npcPos?.x)&&Number.isFinite(from?.x)
    ?Math.hypot(npcPos.x-from.x,(npcPos.y??from.y)-from.y,npcPos.z-from.z):Infinity;
  const placeDist=Number.isFinite(placeCandidate.distance)?placeCandidate.distance
    :(Number.isFinite(placePos?.x)&&Number.isFinite(from?.x)
      ?Math.hypot(placePos.x-from.x,(placePos.y??from.y)-from.y,placePos.z-from.z):Infinity);
  const npcScore=npcDist-facingScore(from,npcPos,yaw)*1.2;
  const placeScore=placeDist-facingScore(from,placePos,yaw)*1.2;
  return placeScore<=npcScore
    ?{kind:'place',npc:null,placeCandidate}
    :{kind:'npc',npc,placeCandidate:null};
}

function readInteractionPosition(kind, target) {
  if (!target) return null;
  if (kind === 'npc') return target.root?.position ?? target.position ?? target;
  return target.anchor ?? target.place?.anchor ?? target.place ?? target.position ?? target;
}

function readInteractionId(kind, target) {
  if (!target) return null;
  if (kind === 'npc') return target.id ?? target.citizen?.profile?.seed ?? target.name ?? null;
  return target.place?.id ?? target.id ?? target.place?.name ?? null;
}

export function createInteractionTargetLatch({
  holdDurationSec = INTERACTION_STABILITY_RULES.holdDurationSec,
  releaseRadius = INTERACTION_STABILITY_RULES.releaseRadius,
  maxLevelDifference = ACTOR_INTERACTION_RULES.maxLevelDifference,
  switchHysteresisMeters = INTERACTION_STABILITY_RULES.switchHysteresisMeters,
} = {}) {
  let held = null;

  function clear() {
    held = null;
  }

  function isHeldStillValid(from, nowSec, canReach) {
    if (!held || !Number.isFinite(nowSec) || nowSec > held.heldUntilSec) return false;
    const pos = readInteractionPosition(held.kind, held.target);
    if (!pos || ![from?.x, from?.y, from?.z, pos.x, pos.y, pos.z].every(Number.isFinite)) return false;
    const dist = Math.hypot(pos.x - from.x, pos.y - from.y, pos.z - from.z);
    if (dist > releaseRadius || Math.abs(pos.y - from.y) > maxLevelDifference) return false;
    if (typeof canReach === 'function' && !canReach(held.kind, held.target, pos)) return false;
    return true;
  }

  function resolve({ nowSec = 0, from, yaw = 0, npc = null, placeCandidate = null, canReach = null } = {}) {
    const fresh = resolveInteractionTarget({ from, yaw, npc, placeCandidate });
    if (fresh.kind !== 'none') {
      const freshTarget = fresh.kind === 'npc' ? fresh.npc : fresh.placeCandidate;
      const freshId = readInteractionId(fresh.kind, freshTarget);
      if (held && held.kind === fresh.kind && held.id != null && held.id === freshId) {
        held.target = freshTarget;
        held.heldUntilSec = nowSec + holdDurationSec;
        return { ...fresh, latched: false };
      }
      if (held && isHeldStillValid(from, nowSec, canReach)) {
        const heldPos = readInteractionPosition(held.kind, held.target);
        const freshPos = readInteractionPosition(fresh.kind, freshTarget);
        const heldDist = Math.hypot(heldPos.x - from.x, heldPos.z - from.z);
        const freshDist = Math.hypot(freshPos.x - from.x, freshPos.z - from.z);
        const keepPriorityNpc = held.kind === 'npc' && held.target?.namedNpc && !(fresh.kind === 'npc' && fresh.npc?.namedNpc);
        const keepPriorityPlace = held.kind === 'place' && held.target?.place?.priorityOverNpc && !(fresh.kind === 'place' && fresh.placeCandidate?.place?.priorityOverNpc);
        if ((keepPriorityNpc || keepPriorityPlace || freshDist + switchHysteresisMeters > heldDist) &&
            !(fresh.kind === 'npc' && fresh.npc?.namedNpc) &&
            !(fresh.kind === 'place' && fresh.placeCandidate?.place?.priorityOverNpc)) {
          return held.kind === 'npc'
            ? { kind: 'npc', npc: held.target, placeCandidate: null, latched: true }
            : { kind: 'place', npc: null, placeCandidate: held.target, latched: true };
        }
      }
      held = { kind: fresh.kind, id: freshId, target: freshTarget, heldUntilSec: nowSec + holdDurationSec };
      return { ...fresh, latched: false };
    }
    if (isHeldStillValid(from, nowSec, canReach)) {
      return held.kind === 'npc'
        ? { kind: 'npc', npc: held.target, placeCandidate: null, latched: true }
        : { kind: 'place', npc: null, placeCandidate: held.target, latched: true };
    }
    held = null;
    return { kind: 'none', npc: null, placeCandidate: null, latched: false };
  }

  return {
    resolve,
    clear,
    getState: () => held ? { kind: held.kind, id: held.id, heldUntilSec: held.heldUntilSec } : null,
  };
}

const UNIFIED_INTERACTION_PRIORITY = Object.freeze({
  explicit: 100,
  delivery: 90,
  'taxi-board': 88,
  'venue-station': 85,
  'fishing-spot': 82,
  'venue-enter': 75,
  'venue-exit': 70,
  'street-stall': 60,
  'place-object': 50,
  npc: 40,
});

function finiteDistance3D(from, pos, fallback = Infinity) {
  if (Number.isFinite(fallback) && fallback >= 0) return fallback;
  if (!from || !pos || !Number.isFinite(from.x) || !Number.isFinite(from.z) || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) {
    return Infinity;
  }
  const dy = Number.isFinite(from.y) && Number.isFinite(pos.y) ? pos.y - from.y : 0;
  return Math.hypot(pos.x - from.x, dy, pos.z - from.z);
}

// Both static fashion shops and OSM convenience stores sell goods. The broader
// retail-shop category also includes tea and food counters.
const RETAIL_ENTRANCES = new Set(['fashion', 'convenience']);

function entranceScore(candidate, pos, from, view, length) {
  const dx = pos.x - from.x, dz = pos.z - from.z;
  const range = Math.hypot(dx, dz);
  if (!Number.isFinite(range) || range <= 1e-6) return null;
  const dot = (dx / range) * (view.x / length) + (dz / range) * (view.z / length);
  return candidate.distance - 1.7 * Math.max(0, Math.min(1, dot)) ** 6;
}

function rankEntrances(sorted, positions, from, venue, place, viewDir, previousTargetId, maxLevelDifference) {
  if (place.available === false || place.visible === false
      || place.place.available === false || place.place.visible === false) return null;
  const shop = sorted.findIndex(c => c.action === 'venue-enter');
  const metro = sorted.findIndex(c => c.action === 'place-interact');
  if (shop < 0 || metro < 0) return null;

  const door = venue.door;
  const anchor = positions.get(sorted[metro]);
  const sameLevel = y => y === undefined || (Number.isFinite(y) && Number.isFinite(from?.y)
    && Math.abs(y - from.y) <= maxLevelDifference);
  if (![from?.x, from?.z, door?.x, door?.z, anchor?.x, anchor?.z].every(Number.isFinite)
      || !sameLevel(anchor.y) || !sameLevel(venue.doorWorld?.y ?? door.y)) return null;

  const view = typeof viewDir === 'function' ? viewDir() : viewDir;
  if (![view?.x, view?.z].every(Number.isFinite) || (view.y !== undefined && !Number.isFinite(view.y))) return null;
  const length = Math.hypot(view.x, view.z);
  if (!Number.isFinite(length) || length <= 1e-6) return null;
  const shopScore = entranceScore(sorted[shop], door, from, view, length);
  const metroScore = entranceScore(sorted[metro], anchor, from, view, length);
  if (shopScore === null || metroScore === null) return null;

  // Exchange only these slots, preserving the existing stall vs. door comparison.
  const hold = INTERACTION_STABILITY_RULES.switchHysteresisMeters;
  const preferMetro = previousTargetId === sorted[metro].targetId ? metroScore < shopScore + hold
    : previousTargetId === sorted[shop].targetId ? metroScore + hold <= shopScore : metroScore < shopScore;
  if (preferMetro) [sorted[shop], sorted[metro]] = [sorted[metro], sorted[shop]];
  return shop === 0 ? Object.freeze({ x: from.x, y: from.y, z: from.z }) : null;
}

/**
 * Unifies keyboard, touch, and HUD interaction candidates for a single frame.
 * Every candidate carries { action, targetId, label, distance, reason, kind, priority, value, available }.
 * Priority: explicit selection > active task / counter / selected fishing spot > facing shop/stall > reachable NPC.
 */
export function resolveUnifiedInteractionFrame({
  from = null,
  yaw = 0,
  viewDir = null,
  previousTargetId = null,
  explicitSelection = null,
  delivery = null,
  venue = null,
  fishing = null,
  taxi = null,
  streetCandidate = null,
  streetCandidates = null,
  placeCandidate = null,
  npc = null,
  canReachNpc = null,
  maxNpcDistance = ACTOR_INTERACTION_RULES.radius,
  maxLevelDifference = ACTOR_INTERACTION_RULES.maxLevelDifference,
  nowSec = 0,
  ttlSec = 0.6,
} = {}) {
  const candidates = [];
  const candidatePositions = new Map();
  const expiresAtSec = Number.isFinite(nowSec) ? nowSec + ttlSec : ttlSec;
  const push = (entry) => {
    if (!entry || !entry.action || !entry.targetId) return;
    const candidate = Object.freeze({
      action: entry.action,
      targetId: String(entry.targetId),
      label: entry.label ?? '',
      distance: Number.isFinite(entry.distance) ? entry.distance : 0,
      reason: entry.reason ?? 'available',
      kind: entry.kind ?? 'generic',
      priority: entry.priority ?? 0,
      value: entry.value ?? null,
      available: entry.available !== false,
      expiresAtSec,
      ...(entry.spotId != null ? { spotId: String(entry.spotId) } : {}),
      ...(entry.serviceId !== undefined ? { serviceId: entry.serviceId } : {}),
    });
    candidates.push(candidate);
    if (entry.position) candidatePositions.set(candidate, entry.position);
  };

  const portal = String(venue?.venue?.portalId ?? venue?.venue?.id ?? venue?.venue?.name ?? "indoor");
  const venueId = portal.startsWith("venue:") ? portal : "venue:" + portal;
  if (!venue?.inside && delivery?.consume && delivery.action) {
    push({
      action: delivery.action === 'complete' ? 'delivery-complete' : 'delivery-begin',
      targetId: delivery.runId ?? delivery.routeId ?? 'delivery:active',
      label: delivery.label ?? (delivery.action === 'complete' ? '交货结算' : '取货接单'),
      distance: Number.isFinite(delivery.distance) ? delivery.distance : 0,
      reason: delivery.reason ?? 'active-delivery',
      kind: 'delivery',
      priority: UNIFIED_INTERACTION_PRIORITY.delivery,
      value: delivery.runId ?? delivery.routeId ?? null,
    });
  }

  if (venue?.inside) {
    if (venue.station) {
      push({
        action: 'venue-service',
        targetId: `${venueId}:station:${venue.station.id}`,
        label: venue.station.label ?? (venue.venue?.kind === 'tea' ? '点单' : '柜台服务'),
        distance: Number.isFinite(venue.station.distance) ? venue.station.distance : venue.stationDist ?? (Number.isFinite(venue.counterDistance) ? venue.counterDistance : 0),
        reason: 'venue-counter-in-range',
        kind: 'venue-station',
        priority: UNIFIED_INTERACTION_PRIORITY['venue-station'],
        value: venue.station.id,
      });
    }
    // Legacy branch when exitButtonVisible is omitted keeps baseline contract: allowIndependentExit !== false.
    const showVenueExit = venue.exitButtonVisible === true || (venue.exitButtonVisible === undefined && (venue.atExit || venue.allowIndependentExit !== false));
    if (showVenueExit) {
      push({
        action: 'venue-exit',
        targetId: `${venueId}:exit`,
        label: '出门',
        distance: venue.exitDist ?? venue.exitDistance ?? 0,
        reason: venue.atExit ? 'at-venue-exit' : 'independent-venue-exit',
        kind: 'venue-exit',
        priority: venue.atExit && !venue.station ? UNIFIED_INTERACTION_PRIORITY['venue-station'] : UNIFIED_INTERACTION_PRIORITY['venue-exit'],
        value: venue.venue?.portalId ?? null,
      });
    }
  } else if (venue?.venue && venue.visible !== false && venue.venue.visible !== false
      && venue.available !== false && venue.venue.available !== false) {
    push({
      action: 'venue-enter',
      targetId: venueId,
      label: `进店 · ${venue.venue.name ?? ''}`.trim(),
      distance: finiteDistance3D(from, venue.venue.door, venue.distance),
      reason: 'at-venue-door',
      kind: 'venue-enter',
      priority: UNIFIED_INTERACTION_PRIORITY['venue-enter'],
      value: venue.venue.portalId ?? null,
    });
  }

  if (!venue?.inside && fishing && (fishing.active || fishing.inCircle || fishing.selected)) {
    const hasGear = fishing.hasPaidGear !== false;
    push({
      action: hasGear ? 'fishing-cast' : 'fishing-rent-gear',
      targetId: `fishing:${fishing.spotId ?? fishing.id ?? 'river'}`,
      label: hasGear ? (fishing.label ?? '蓄力抛竿') : '租购鱼竿与饵料',
      distance: Number.isFinite(fishing.distance) ? fishing.distance : 0,
      reason: hasGear ? 'fishing-gear-ready' : 'fishing-paid-gear-required',
      kind: 'fishing-spot',
      priority: UNIFIED_INTERACTION_PRIORITY['fishing-spot'],
      value: fishing.spotId ?? fishing.id ?? null,
    });
  }

  if (!venue?.inside && taxi?.status === 'boarding') {
    push({
      action: 'taxi-board',
      targetId: `taxi:${taxi.rideId ?? 'boarding'}`,
      label: '上车',
      distance: Number.isFinite(taxi.distance) ? taxi.distance : 0,
      reason: 'taxi-arrived-at-pickup',
      kind: 'taxi-board',
      priority: UNIFIED_INTERACTION_PRIORITY['taxi-board'],
      value: taxi.rideId ?? null,
    });
  }

  if (!venue?.inside) {
    const streetPool = [];
    const seenStreetTargets = new Set();
    const collectStreet = spot => {
      if (!spot || spot.visible === false || spot.available === false || spot.interactionKind === 'river-fishing') return;
      const action = spot.vehicleKind ? 'vehicle-scan' : 'street-interact';
      const targetId = `street:${spot.id ?? spot.interactionKind ?? spot.label ?? 'spot'}`;
      const key = `${action}\u0000${targetId}`;
      if (seenStreetTargets.has(key)) return;
      seenStreetTargets.add(key);
      streetPool.push({ spot, action, targetId, pos: readInteractionPosition('place', spot) });
    };
    collectStreet(streetCandidate);
    if (Array.isArray(streetCandidates)) for (const spot of streetCandidates) collectStreet(spot);
    for (const item of streetPool) {
      const { spot, action, targetId, pos } = item;
      push({
        action,
        targetId,
        label: spot.label ?? spot.name ?? '街头互动',
        distance: finiteDistance3D(from, pos, spot.distance),
        reason: spot.vehicleKind ? 'within-3m-scan' : 'facing-street-stall',
        kind: 'street-stall',
        priority: UNIFIED_INTERACTION_PRIORITY['street-stall'],
        value: spot.id ?? null,
        spotId: spot.id ?? spot.spotId ?? null,
        serviceId: typeof spot.serviceId === 'string' && spot.serviceId ? spot.serviceId : null,
        position: pos,
      });
    }
  }

  if (!venue?.inside && placeCandidate?.place) {
    const pos = readInteractionPosition('place', placeCandidate);
    push({
      action: 'place-interact',
      targetId: `place:${placeCandidate.place.id ?? placeCandidate.place.name}`,
      label: placeCandidate.place.name ?? '查看地点',
      distance: finiteDistance3D(from, pos, placeCandidate.distance),
      reason: 'facing-place-object',
      kind: 'place-object',
      priority: UNIFIED_INTERACTION_PRIORITY['place-object'],
      value: placeCandidate.place.id ?? null,
      position: pos,
    });
  }

  if (!venue?.inside && npc) {
    const npcPos = readInteractionPosition('npc', npc);
    const dist = finiteDistance3D(from, npcPos, npc.distance);
    const levelOk = !from || !npcPos || !Number.isFinite(from.y) || !Number.isFinite(npcPos.y)
      || Math.abs(npcPos.y - from.y) <= maxLevelDifference;
    const reachOk = dist < maxNpcDistance && levelOk && (typeof canReachNpc !== 'function' || Boolean(canReachNpc(npc, npcPos)));
    if (reachOk) {
      const npcId = readInteractionId('npc', npc) ?? 'nearby';
      push({
        action: 'npc-talk',
        targetId: `npc:${npcId}`,
        label: npc.name ? `和${npc.name}聊聊` : '聊聊长沙',
        distance: dist,
        reason: 'same-reachable-standing-level',
        kind: 'npc',
        priority: npc.namedNpc ? UNIFIED_INTERACTION_PRIORITY['street-stall'] + 5 : UNIFIED_INTERACTION_PRIORITY.npc,
        value: npcId,
      });
    }
  }

  const explicitTargetId = explicitSelection?.targetId ? String(explicitSelection.targetId) : null;
  const explicitSpotId = explicitSelection?.spotId != null && explicitSelection.spotId !== ''
    ? String(explicitSelection.spotId) : null;
  const explicitAction = explicitSelection?.action ?? null;
  const hasExplicit = Boolean(explicitTargetId || explicitSpotId);
  const matches = c => (explicitTargetId ? c.targetId === explicitTargetId : c.spotId === explicitSpotId)
    && (!explicitAction || c.action === explicitAction);
  const competing = candidates.some(c => c.action === 'venue-enter')
    && candidates.some(c => c.action === 'street-interact');
  const rank = c => competing && c.action === 'street-interact'
    ? UNIFIED_INTERACTION_PRIORITY['venue-enter'] : c.priority;
  const facing = c => {
    if (!competing) return 0;
    const pos = c.action === 'venue-enter'
      ? venue.venue.door
      : candidatePositions.get(c) ?? readInteractionPosition('place', streetCandidate);
    return Math.round(facingScore(from, pos, yaw) * 1000);
  };
  const sorted = [...candidates].sort((a, b) =>
    Number(matches(b)) - Number(matches(a)) || rank(b) - rank(a)
    || facing(b) - facing(a) || a.distance - b.distance
    || (a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0));

  const entranceOrigin = !hasExplicit && !venue?.inside && placeCandidate?.place?.kind === 'metro'
    && venue?.visible !== false && RETAIL_ENTRANCES.has(venue?.venue?.kind)
    ? rankEntrances(sorted, candidatePositions, from, venue.venue, placeCandidate, viewDir, previousTargetId, maxLevelDifference)
    : null;

  // A separate exit button remains available anywhere. Only the world knows the physical threshold.
  const first = sorted[0];
  const primary = (hasExplicit && (!first || !matches(first) || nowSec > explicitSelection.expiresAtSec))
    || first?.reason === 'independent-venue-exit' ? null : first ?? null;
  const hasConflict = sorted.length > 1;
  return Object.freeze({
    nowSec,
    primary,
    ...(entranceOrigin ? { entranceOrigin } : {}),
    candidates: Object.freeze(sorted),
    hasConflict,
    switchableActions: Object.freeze(sorted.map(c => Object.freeze({
      action: c.action,
      targetId: c.targetId,
      label: c.label,
      distance: c.distance,
      reason: c.reason,
      kind: c.kind,
      value: c.value,
      ...(c.spotId !== undefined ? { spotId: c.spotId } : {}),
      ...(c.serviceId !== undefined ? { serviceId: c.serviceId } : {}),
      selected: primary?.targetId === c.targetId && primary?.action === c.action,
    }))),
  });
}

/**
 * Re-verifies a queued/displayed candidate against a fresh frame before executing.
 * If expired/stale, refreshes candidates without silently falling through to a random NPC.
 */
export function reverifyUnifiedCandidate(candidate, freshFrame, { nowSec = 0 } = {}) {
  if (!candidate || !freshFrame) {
    return Object.freeze({ ok: false, stale: true, reason: 'missing-candidate-or-frame', refreshedCandidate: null });
  }
  const expired = Number.isFinite(candidate.expiresAtSec) && Number.isFinite(nowSec) && nowSec > candidate.expiresAtSec;
  const matched = !expired
    ? (freshFrame.candidates ?? []).find(c => c.targetId === candidate.targetId && c.action === candidate.action) ?? null
    : null;
  if (matched) {
    return Object.freeze({ ok: true, stale: false, reason: 'verified', candidate: matched, refreshedCandidate: matched });
  }
  // Never fall through from a stale candidate to a random NPC or a different stall.
  const staleStreet = candidate.kind === 'street-stall'
    || candidate.action === 'street-interact' || candidate.action === 'vehicle-scan';
  const nonNpcFallback = staleStreet
    ? null
    : candidate.kind !== 'npc'
      ? (freshFrame.candidates ?? []).find(c => c.kind !== 'npc' && c.kind !== 'street-stall') ?? null
      : (freshFrame.primary ?? null);
  return Object.freeze({
    ok: false,
    stale: true,
    reason: expired ? 'candidate-expired-refreshed' : 'candidate-changed-refreshed',
    refreshedCandidate: nonNpcFallback,
  });
}

/**
 * Prevents accidental instant exit/re-trigger when entering a venue while the interact key is held.
 */
export function createVenueEntryInputGuard() {
  let awaitRelease = false;
  let enteredAtMs = -Infinity;
  return {
    markEntered(nowMs = Date.now()) {
      awaitRelease = true;
      enteredAtMs = Number.isFinite(nowMs) ? nowMs : Date.now();
    },
    markInputReleased() {
      awaitRelease = false;
    },
    canAcceptInteract({ isRepeat = false } = {}) {
      if (isRepeat || awaitRelease) return false;
      return true;
    },
    reset() {
      awaitRelease = false;
      enteredAtMs = -Infinity;
    },
    getState: () => Object.freeze({ awaitRelease, enteredAtMs }),
  };
}
