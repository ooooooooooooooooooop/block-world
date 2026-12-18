import { VIGNETTE_KINDS, evaluateOperatingIntensity } from './old-street-vignettes.mjs';

export const FIREWORK_EVENT_CUES = Object.freeze({
  boom: 'firework-boom',
  whistle: 'firework-whistle',
  crackle: 'firework-crackle',
});

export const UI_EVENT_CUES = Object.freeze({
  'coin-in': 'ui-coin-in',
  'coin-out': 'ui-coin-out',
  chip: 'ui-chip',
  'panel-open': 'ui-panel-open',
  'panel-close': 'ui-panel-close',
});

export const VIGNETTE_EVENT_CUES = Object.freeze(
  Object.fromEntries(VIGNETTE_KINDS.map((kind) => [kind, `vignette-${kind}`])),
);

export const VALID_STALL_CUES = Object.freeze([
  'tofu-sizzle',
  'noodles-simmer',
  'ladle-clink',
  'plate-serve',
]);

/**
 * Maps stall / food-play / noodle-shop / night-market event tokens to the four
 * frozen city-audio STALL_CUES keys.
 */
export const STALL_EVENT_CUE_MAP = Object.freeze({
  // Direct STALL_CUES keys (src/city-audio.mjs:66-71)
  'tofu-sizzle': 'tofu-sizzle',
  'noodles-simmer': 'noodles-simmer',
  'ladle-clink': 'ladle-clink',
  'plate-serve': 'plate-serve',

  // food-play.mjs sensory & lifecycle tokens (src/food-play.mjs:132,149,315,344,353,365-392)
  'oil-sizzle-start': 'tofu-sizzle',
  'oil-sizzle-crackle': 'tofu-sizzle',
  'oil-drain-crisp': 'ladle-clink',
  'broth-simmer-start': 'noodles-simmer',
  'broth-simmer-roll': 'noodles-simmer',
  'broth-lift-steam': 'ladle-clink',
  frying: 'tofu-sizzle',
  boiling: 'noodles-simmer',
  seasoning: 'ladle-clink',
  topping: 'ladle-clink',
  select: 'ladle-clink',
  ready: 'ladle-clink',
  serve: 'plate-serve',
  served: 'plate-serve',

  // noodle-shop.mjs station feedback cues (src/noodle-shop.mjs:77-98)
  'boil-scoop': 'noodles-simmer',
  'ladle-topping': 'ladle-clink',
  'serve-bowl': 'plate-serve',
  boil: 'noodles-simmer',
  top: 'ladle-clink',

  // night-market.mjs pickup states (src/night-market.mjs:279-282)
  pickup: 'plate-serve',
  picked_up: 'plate-serve',
});

export const DEFAULT_BRIDGE_LIMITS = Object.freeze({
  maxEventVoices: 8,
  maxPerSecond: 12,
  ambienceRadiusM: 60,
  uiDedupeMs: 80,
  ambienceFadeInSec: 1.2,
  ambienceFadeOutSec: 1.6,
  ambienceLoopIntervalSec: 4.0,
  thunderIntervalSec: 8.0,
  maxThunderDelayS: 18.0,
  pisCooldownSec: 15.0,
  gainScale: 1.0,
});

const CUE_ESTIMATED_DURATION_S = Object.freeze({
  'firework-boom': 2.4,
  'firework-whistle': 1.2,
  'firework-crackle': 3.0,
  'thunder-distant': 6.0,
  'pis-chime': 0.9,
});

const SPEED_OF_SOUND_MPS = 343;
const MAX_DEDUPE_ENTRIES = 512;

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function finiteOr(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function parsePosition(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    if (!Number.isFinite(raw[0])) return null;
    if (raw.length >= 3 && Number.isFinite(raw[2])) {
      return { x: raw[0], y: finiteOr(raw[1], 0), z: raw[2] };
    }
    if (raw.length >= 2 && Number.isFinite(raw[1])) {
      return { x: raw[0], y: 0, z: raw[1] };
    }
    return null;
  }
  if (typeof raw === 'object') {
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.z)) return null;
    return { x: raw.x, y: finiteOr(raw.y, 0), z: raw.z };
  }
  return null;
}

function resolveListenerBasis(listenerPos) {
  // Default Three.js camera facing -Z, right +X
  let fx = 0;
  let fz = -1;
  if (listenerPos && typeof listenerPos === 'object' && !Array.isArray(listenerPos)) {
    const fwd = listenerPos.forward;
    if (fwd && typeof fwd === 'object' && Number.isFinite(fwd.x) && Number.isFinite(fwd.z)) {
      const len = Math.hypot(fwd.x, fwd.z);
      if (len > 1e-6) {
        fx = fwd.x / len;
        fz = fwd.z / len;
      }
    } else {
      const yaw = finiteOr(
        listenerPos.yaw ?? listenerPos.heading ?? listenerPos.facing ?? listenerPos.rotationY,
        NaN,
      );
      if (Number.isFinite(yaw)) {
        fx = -Math.sin(yaw);
        fz = -Math.cos(yaw);
      }
    }
  }
  // Right vector in XZ plane for Y-up right-handed coordinates: forward x up = (-fz, fx)
  const rx = -fz;
  const rz = fx;
  return { fx, fz, rx, rz };
}

function computeRelativePan(sourcePos, listenerPos) {
  const src = parsePosition(sourcePos);
  const lis = parsePosition(listenerPos);
  if (!src || !lis) return 0;
  const dx = src.x - lis.x;
  const dz = src.z - lis.z;
  const horiz = Math.hypot(dx, dz);
  if (horiz < 1e-6) return 0;
  const { fx, fz, rx, rz } = resolveListenerBasis(listenerPos);
  const forwardDot = dx * fx + dz * fz;
  const rightDot = dx * rx + dz * rz;
  const azimuth = Math.atan2(rightDot, forwardDot);
  return clamp(Math.sin(azimuth), -1, 1);
}

function computeDistance3D(sourcePos, listenerPos) {
  const src = parsePosition(sourcePos);
  const lis = parsePosition(listenerPos);
  if (!src || !lis) return null;
  return Math.hypot(src.x - lis.x, src.y - lis.y, src.z - lis.z);
}

function addBoundedKey(set, order, key) {
  if (set.has(key)) return false;
  set.add(key);
  order.push(key);
  while (order.length > MAX_DEDUPE_ENTRIES) {
    const oldest = order.shift();
    set.delete(oldest);
  }
  return true;
}

/**
 * Resolves an incoming stall / food-play / noodle-shop / night-market event
 * into one of the four frozen STALL_CUES keys, or null if unmapped.
 */
export function resolveStallCue(evt) {
  if (!evt) return null;
  if (typeof evt === 'string') {
    return Object.hasOwn(STALL_EVENT_CUE_MAP, evt) ? STALL_EVENT_CUE_MAP[evt] : null;
  }
  if (typeof evt !== 'object') return null;

  // Priority order: explicit sound/cue -> sensory.sizzleCue -> feedback.cue -> station -> action/status -> type/phase
  const candidates = [
    evt.sound,
    evt.cue,
    evt.sensory?.sizzleCue,
    evt.feedback?.cue,
    evt.station,
    evt.feedback?.station,
    evt.action,
    evt.status,
    evt.ticket?.status,
    evt.phase,
    evt.type,
  ];
  for (let i = 0; i < candidates.length; i++) {
    const token = candidates[i];
    if (typeof token === 'string' && Object.hasOwn(STALL_EVENT_CUE_MAP, token)) {
      return STALL_EVENT_CUE_MAP[token];
    }
  }
  return null;
}

function normalizeFireworkCue(rawType) {
  if (typeof rawType !== 'string') return null;
  const key = rawType.startsWith('firework-') ? rawType.slice('firework-'.length) : rawType;
  return Object.hasOwn(FIREWORK_EVENT_CUES, key) ? FIREWORK_EVENT_CUES[key] : null;
}

function normalizeUiKind(rawKind) {
  if (typeof rawKind !== 'string') return null;
  const key = rawKind.startsWith('ui-') ? rawKind.slice('ui-'.length) : rawKind;
  return Object.hasOwn(UI_EVENT_CUES, key) ? key : null;
}

function normalizePisPhase(rawPhase) {
  if (typeof rawPhase !== 'string') return null;
  const low = rawPhase.trim().toLowerCase();
  if (low === 'arriving' || low === 'approaching' || low === 'incoming') return 'arriving';
  if (low === 'arrived' || low === 'stopped' || low === 'boarding') return 'arrived';
  if (low === 'departing' || low === 'departed') return 'departing';
  return null;
}

function normalizeStormWeatherToken(weatherState) {
  if (!weatherState) return null;
  const raw = typeof weatherState === 'string'
    ? weatherState
    : (typeof weatherState === 'object'
      ? (weatherState.weather ?? weatherState.kind ?? weatherState.state ?? weatherState.type ?? weatherState.condition ?? weatherState.id)
      : null);
  if (typeof raw !== 'string') return null;
  const low = raw.trim().toLowerCase();
  if (low === 'storm' || low === 'thunderstorm' || low === 'thunder') {
    return low;
  }
  return null;
}

function extractVignetteItems(vignetteState) {
  if (!vignetteState) return { items: [], defaultHour: null };
  if (Array.isArray(vignetteState)) {
    return { items: vignetteState, defaultHour: null };
  }
  if (typeof vignetteState === 'object') {
    const defaultHour = finiteOr(vignetteState.hour, null);
    if (Array.isArray(vignetteState.sites)) return { items: vignetteState.sites, defaultHour };
    if (Array.isArray(vignetteState.cues)) return { items: vignetteState.cues, defaultHour };
    if (Array.isArray(vignetteState.descriptors)) return { items: vignetteState.descriptors, defaultHour };
    if (typeof vignetteState.getAudioCues === 'function') {
      return { items: vignetteState.getAudioCues() ?? [], defaultHour };
    }
    if (typeof vignetteState.getInteractionDescriptors === 'function') {
      return { items: vignetteState.getInteractionDescriptors() ?? [], defaultHour };
    }
  }
  return { items: [], defaultHour: null };
}

export function createAudioEventBridge({
  play = null,
  playStall = null,
  now = () => 0,
  limits = {},
} = {}) {
  const safeLimits = limits && typeof limits === 'object' ? limits : {};
  const maxEventVoices = Math.max(1, Math.floor(finiteOr(safeLimits.maxEventVoices, DEFAULT_BRIDGE_LIMITS.maxEventVoices)));
  const maxPerSecond = Math.max(1, Math.floor(finiteOr(safeLimits.maxPerSecond, DEFAULT_BRIDGE_LIMITS.maxPerSecond)));
  const ambienceRadiusM = Math.max(1, finiteOr(safeLimits.ambienceRadiusM, DEFAULT_BRIDGE_LIMITS.ambienceRadiusM));
  const uiDedupeSec = Math.max(0, finiteOr(safeLimits.uiDedupeMs, DEFAULT_BRIDGE_LIMITS.uiDedupeMs)) / 1000;
  const ambienceFadeInSec = Math.max(0.05, finiteOr(safeLimits.ambienceFadeInSec, DEFAULT_BRIDGE_LIMITS.ambienceFadeInSec));
  const ambienceFadeOutSec = Math.max(0.05, finiteOr(safeLimits.ambienceFadeOutSec, DEFAULT_BRIDGE_LIMITS.ambienceFadeOutSec));
  const ambienceLoopIntervalSec = Math.max(0.5, finiteOr(safeLimits.ambienceLoopIntervalSec, DEFAULT_BRIDGE_LIMITS.ambienceLoopIntervalSec));
  const defaultThunderIntervalSec = Math.max(1.0, finiteOr(safeLimits.thunderIntervalSec, DEFAULT_BRIDGE_LIMITS.thunderIntervalSec));
  const maxThunderDelayS = Math.max(1.0, finiteOr(safeLimits.maxThunderDelayS, DEFAULT_BRIDGE_LIMITS.maxThunderDelayS));
  const pisCooldownSec = Math.max(0, finiteOr(safeLimits.pisCooldownSec, DEFAULT_BRIDGE_LIMITS.pisCooldownSec));
  const baseGainScale = clamp(finiteOr(safeLimits.gainScale, DEFAULT_BRIDGE_LIMITS.gainScale), 0, 1);

  const playFn = typeof play === 'function' ? play : null;
  const playStallFn = typeof playStall === 'function' ? playStall : null;
  const nowFn = typeof now === 'function' ? now : () => 0;

  let disposed = false;

  // Rate & voice tracking
  const recentDispatchTimes = [];
  const activeVoices = []; // { start, end }
  const dedupeSet = new Set();
  const dedupeOrder = [];

  // UI per-kind last timestamp
  const uiLastAt = new Map();

  // PIS per-station chime dedupe & cooldown
  let lastPisStationKey = null;
  let lastPisStationName = null;
  const pisChimedPhases = new Set();
  const pisCooldownByKey = new Map();

  // Weather thunder deterministic state
  let lastThunderDispatchAt = -Infinity;
  let thunderStrikeSeq = 0;

  // Vignette per-kind ambience beds
  const vignetteBeds = new Map();
  for (let i = 0; i < VIGNETTE_KINDS.length; i++) {
    const kind = VIGNETTE_KINDS[i];
    vignetteBeds.set(kind, {
      kind,
      cueId: VIGNETTE_EVENT_CUES[kind],
      currentGain: 0,
      targetGain: 0,
      distanceM: Infinity,
      pan: 0,
      operatingIntensity: 0,
      active: false,
      nextLoopAt: -Infinity,
    });
  }

  // Counters
  let playedCount = 0;
  let stallPlayedCount = 0;
  let uiPlayedCount = 0;
  let vignetteTriggeredCount = 0;
  let droppedCount = 0;
  let droppedByRateCount = 0;
  let droppedByVoiceCount = 0;
  let dedupedCount = 0;

  function currentNowSec() {
    const t = nowFn();
    return Number.isFinite(t) ? t : 0;
  }

  function pruneRateWindow(nowSec) {
    const cutoff = nowSec - 1.0;
    while (recentDispatchTimes.length > 0 && recentDispatchTimes[0] <= cutoff) {
      recentDispatchTimes.shift();
    }
  }

  function pruneExpiredVoices(nowSec) {
    for (let i = activeVoices.length - 1; i >= 0; i--) {
      if (activeVoices[i].end <= nowSec) {
        activeVoices.splice(i, 1);
      }
    }
  }

  function countOverlappingVoices(startSec, endSec) {
    let count = 0;
    for (let i = 0; i < activeVoices.length; i++) {
      const v = activeVoices[i];
      if (v.start < endSec && startSec < v.end) {
        count++;
      }
    }
    return count;
  }

  function dispatchEventBatch(candidates, nowSec) {
    if (candidates.length === 0) return 0;
    pruneRateWindow(nowSec);
    pruneExpiredVoices(nowSec);

    const rateBudget = Math.max(0, maxPerSecond - recentDispatchTimes.length);
    let selected = candidates;

    if (candidates.length > rateBudget) {
      // Keep highest-gain events; drop lowest-gain events
      const ranked = candidates
        .map((c, idx) => ({ c, idx }))
        .sort((a, b) => (b.c.rawGain - a.c.rawGain) || (a.c.when - b.c.when) || (a.idx - b.idx));
      const kept = ranked.slice(0, rateBudget);
      const rateDropped = candidates.length - kept.length;
      droppedCount += rateDropped;
      droppedByRateCount += rateDropped;
      // Restore chronological/input order for kept events
      kept.sort((a, b) => a.idx - b.idx);
      selected = kept.map((entry) => entry.c);
    }

    // If voice limit is tighter than selected, again prefer higher-gain events
    selected.sort((a, b) => (b.rawGain - a.rawGain) || (a.when - b.when));

    let dispatched = 0;
    for (let i = 0; i < selected.length; i++) {
      const item = selected[i];
      const duration = CUE_ESTIMATED_DURATION_S[item.cueId] ?? 2.0;
      const overlapping = countOverlappingVoices(item.when, item.when + duration);
      if (overlapping >= maxEventVoices) {
        droppedCount++;
        droppedByVoiceCount++;
        continue;
      }

      // Crowd attenuation prevents clipping during fireworks climax
      const crowdScale = 1 / Math.sqrt(1 + overlapping * 0.25);
      const finalGain = Number(clamp(item.rawGain * baseGainScale * crowdScale, 0.01, 1.0).toFixed(4));
      const opts = {
        ...item.opts,
        gain: finalGain,
      };

      const ok = playFn ? Boolean(playFn(item.cueId, opts, item.when)) : false;
      if (ok) {
        recentDispatchTimes.push(nowSec);
        activeVoices.push({ start: item.when, end: item.when + duration });
        playedCount++;
        dispatched++;
      }
    }

    return dispatched;
  }

  function ingestFireworks(events, listenerPos = null) {
    if (disposed || !Array.isArray(events) || events.length === 0) return 0;
    const nowSec = currentNowSec();
    const candidates = [];

    for (let i = 0; i < events.length; i++) {
      const evt = events[i];
      if (!evt || typeof evt !== 'object') continue;
      const cueId = normalizeFireworkCue(evt.type);
      if (!cueId) continue;

      const pos = parsePosition(evt.position);
      const dedupeKey = evt.dedupeKey ?? evt.id ?? (
        `fw|${cueId}|${finiteOr(evt.at, 0).toFixed(3)}|${pos ? Math.round(pos.x) : 'n'}|${pos ? Math.round(pos.y) : 'n'}|${pos ? Math.round(pos.z) : 'n'}`
      );
      if (!addBoundedKey(dedupeSet, dedupeOrder, String(dedupeKey))) {
        dedupedCount++;
        continue;
      }

      const delayS = Math.max(0, finiteOr(evt.delayS, 0));
      const when = nowSec + delayS;
      const computedDist = computeDistance3D(pos, listenerPos);
      const distanceM = computedDist !== null ? computedDist : Math.max(0, delayS * SPEED_OF_SOUND_MPS);
      const pan = computeRelativePan(pos, listenerPos);
      const rawGain = clamp(finiteOr(evt.gain, 0.5), 0.01, 1.0);

      candidates.push({
        cueId,
        rawGain,
        when,
        opts: {
          distanceM: Number(distanceM.toFixed(2)),
          pan: Number(pan.toFixed(4)),
          intensity: rawGain,
          source: 'fireworks',
        },
      });
    }

    return dispatchEventBatch(candidates, nowSec);
  }

  function ingestEcology(events) {
    if (disposed || !Array.isArray(events) || events.length === 0) return 0;
    const nowSec = currentNowSec();
    const candidates = [];

    for (let i = 0; i < events.length; i++) {
      const evt = events[i];
      if (!evt || typeof evt !== 'object') continue;
      if (evt.type !== 'thunder' && evt.type !== 'thunder-distant') continue;

      const distanceM = Math.max(0, finiteOr(evt.distanceM, finiteOr(evt.delayS, 0) * SPEED_OF_SOUND_MPS));
      const delayS = Math.max(0, finiteOr(evt.delayS, distanceM / SPEED_OF_SOUND_MPS));
      const when = nowSec + delayS;
      const intensity = clamp(finiteOr(evt.intensity, 0.6), 0.05, 1.0);
      const azimuthRad = finiteOr(evt.azimuthRad, 0);
      const pan = clamp(Math.sin(azimuthRad), -1, 1);

      const dedupeKey = evt.dedupeKey ?? evt.id ?? (
        `eco|thunder|${finiteOr(evt.timestampS, 0).toFixed(3)}|${Math.round(distanceM)}|${evt.kind ?? ''}`
      );
      if (!addBoundedKey(dedupeSet, dedupeOrder, String(dedupeKey))) {
        dedupedCount++;
        continue;
      }

      const distAtten = 1 / (1 + distanceM * 0.00015);
      const rawGain = clamp(intensity * distAtten, 0.05, 1.0);

      candidates.push({
        cueId: 'thunder-distant',
        rawGain,
        when,
        opts: {
          distanceM: Number(distanceM.toFixed(2)),
          pan: Number(pan.toFixed(4)),
          intensity,
          kind: typeof evt.kind === 'string' ? evt.kind : 'intracloud',
          source: 'ecology',
        },
      });
    }

    return dispatchEventBatch(candidates, nowSec);
  }

  function ingestWeather(weatherState, listenerPos = null) {
    if (disposed || !weatherState) return 0;
    const stormToken = normalizeStormWeatherToken(weatherState);
    if (!stormToken) return 0;

    const nowSec = currentNowSec();
    const wsObj = typeof weatherState === 'object' ? weatherState : null;
    const intervalSec = clamp(finiteOr(wsObj?.intervalSec, defaultThunderIntervalSec), 1.0, 60.0);

    if (lastThunderDispatchAt !== -Infinity && nowSec - lastThunderDispatchAt < intervalSec) {
      return 0;
    }

    const strikePos = parsePosition(wsObj?.lightningPosition ?? wsObj?.strikePosition ?? wsObj?.position);
    const computedDist = strikePos ? computeDistance3D(strikePos, listenerPos) : null;
    const explicitDist = wsObj ? (wsObj.distanceM ?? wsObj.lightningDistanceM) : undefined;
    const deterministicDist = 686 + ((thunderStrikeSeq * 517) % 2401);
    const distanceM = computedDist !== null
      ? computedDist
      : Math.max(0, finiteOr(explicitDist, deterministicDist));

    const delayS = clamp(distanceM / SPEED_OF_SOUND_MPS, 0, maxThunderDelayS);
    const when = nowSec + delayS;

    let pan = 0;
    if (strikePos) {
      pan = computeRelativePan(strikePos, listenerPos);
    } else if (wsObj && Number.isFinite(wsObj.azimuthRad)) {
      pan = clamp(Math.sin(wsObj.azimuthRad), -1, 1);
    } else {
      pan = clamp(Math.sin(((thunderStrikeSeq * 1.7) % (Math.PI * 2)) - Math.PI) * 0.85, -1, 1);
    }

    const bucket = Math.floor(nowSec / intervalSec);
    const dedupeKey = wsObj?.dedupeKey ?? wsObj?.strikeId ?? (
      `weather|thunder|${stormToken}|${bucket}|${Math.round(distanceM)}`
    );
    if (!addBoundedKey(dedupeSet, dedupeOrder, String(dedupeKey))) {
      dedupedCount++;
      return 0;
    }

    const intensity = clamp(finiteOr(wsObj?.intensity ?? wsObj?.stormIntensity, 0.72), 0.05, 1.0);
    const distAtten = 1 / (1 + distanceM * 0.00015);
    const rawGain = clamp(intensity * distAtten, 0.05, 1.0);

    const dispatched = dispatchEventBatch([{
      cueId: 'thunder-distant',
      rawGain,
      when,
      opts: {
        distanceM: Number(distanceM.toFixed(2)),
        delayS: Number(delayS.toFixed(3)),
        pan: Number(pan.toFixed(4)),
        intensity,
        weather: stormToken,
        source: 'weather',
      },
    }], nowSec);

    if (dispatched > 0) {
      lastThunderDispatchAt = nowSec;
      thunderStrikeSeq++;
    }
    return dispatched;
  }

  function ingestVignettes(vignetteState, listenerPos = null, hour = undefined) {
    if (disposed) return 0;
    const { items, defaultHour } = extractVignetteItems(vignetteState);
    const explicitHour = finiteOr(hour, defaultHour);

    // Prepare best target per kind
    const bestByKind = new Map();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || typeof item !== 'object') continue;
      const kind = item.kind ?? item.vignetteKind;
      if (typeof kind !== 'string' || !vignetteBeds.has(kind)) continue;
      if (item.disabled === true) continue;

      const itemHour = explicitHour !== null ? explicitHour : finiteOr(item.hour, null);
      const opIntensity = itemHour !== null
        ? evaluateOperatingIntensity(kind, itemHour)
        : (Number.isFinite(item.scheduleIntensity) ? clamp(item.scheduleIntensity, 0, 1) : 1);

      let dist = computeDistance3D(item.position, listenerPos);
      if (dist === null && Number.isFinite(item.distance)) {
        dist = Math.max(0, item.distance);
      }
      if (dist === null) dist = Infinity;

      const radius = Math.min(
        ambienceRadiusM,
        Number.isFinite(item.maxDistance) && item.maxDistance > 0 ? item.maxDistance : ambienceRadiusM,
      );

      let targetGain = 0;
      if (opIntensity > 0 && dist < radius) {
        const u = clamp(1 - dist / radius, 0, 1);
        const smooth = u * u * (3 - 2 * u);
        targetGain = clamp(smooth * opIntensity, 0, 1);
      }

      const prev = bestByKind.get(kind);
      if (!prev || targetGain > prev.targetGain || (targetGain === prev.targetGain && dist < prev.distanceM)) {
        bestByKind.set(kind, {
          targetGain,
          distanceM: dist,
          pan: computeRelativePan(item.position, listenerPos),
          operatingIntensity: opIntensity,
        });
      }
    }

    let activeTargets = 0;
    for (const [kind, bed] of vignetteBeds.entries()) {
      const best = bestByKind.get(kind);
      if (best) {
        bed.targetGain = best.targetGain;
        bed.distanceM = best.distanceM;
        bed.pan = best.pan;
        bed.operatingIntensity = best.operatingIntensity;
      } else {
        bed.targetGain = 0;
        bed.distanceM = Infinity;
        bed.pan = 0;
        bed.operatingIntensity = 0;
      }
      if (bed.targetGain > 0) activeTargets++;
    }

    return activeTargets;
  }

  function ingestPis(summary) {
    if (disposed || !summary || typeof summary !== 'object') return false;
    const ann = summary.announcement && typeof summary.announcement === 'object'
      ? summary.announcement
      : summary;

    const rawPhase = normalizePisPhase(ann.phase ?? summary.phase);
    if (rawPhase === 'departing') return false;

    const etaSec = finiteOr(
      ann.etaSec ?? summary.etaSec ?? ann.etaS ?? summary.etaS ?? ann.countdownSec ?? summary.countdownSec,
      NaN,
    );
    const etaTriggered = Number.isFinite(etaSec) && etaSec >= 0 && etaSec <= 20;

    const lineId = String(ann.lineId ?? summary.lineId ?? summary.lineName ?? '');
    const platformId = String(ann.platformId ?? summary.platformId ?? ann.platform ?? summary.platform ?? '');
    const rawStation = rawPhase === 'arrived'
      ? (ann.currentStopId ?? summary.currentStopId ?? summary.stopId ?? summary.stationId ?? ann.currentStopName ?? summary.currentStopName ?? summary.stationName ?? '')
      : (ann.nextStopId ?? summary.nextStopId ?? ann.currentStopId ?? summary.currentStopId ?? summary.stopId ?? summary.stationId ?? ann.nextStopName ?? summary.nextStopName ?? ann.currentStopName ?? summary.currentStopName ?? summary.stationName ?? '');
    const stationName = String(
      ann.nextStopName ?? summary.nextStopName ?? ann.currentStopName ?? summary.currentStopName ?? ann.stationName ?? summary.stopName ?? rawStation ?? '',
    );
    const stationKey = `${lineId}|${platformId}|${String(rawStation || stationName || 'unknown')}`;

    const stationSwitched = (lastPisStationKey !== null && stationKey !== lastPisStationKey)
      || (lastPisStationName !== null && stationName !== '' && stationName !== lastPisStationName);

    if (stationKey !== lastPisStationKey) {
      lastPisStationKey = stationKey;
      pisChimedPhases.clear();
    }
    if (stationName !== '') {
      lastPisStationName = stationName;
    }

    let phase = rawPhase;
    if (phase !== 'arriving' && phase !== 'arrived') {
      if (etaTriggered || stationSwitched) {
        phase = 'arriving';
      } else {
        return false;
      }
    }

    if (pisChimedPhases.has(phase)) {
      dedupedCount++;
      return false;
    }

    const nowSec = currentNowSec();
    const cooldownKey = `${stationKey}|${phase}`;
    const lastChimeAt = pisCooldownByKey.get(cooldownKey);
    if (lastChimeAt !== undefined && nowSec - lastChimeAt < pisCooldownSec) {
      dedupedCount++;
      return false;
    }

    const dispatched = dispatchEventBatch([{
      cueId: 'pis-chime',
      rawGain: 0.75,
      when: nowSec,
      opts: {
        distanceM: 0,
        pan: 0,
        intensity: 0.75,
        phase,
        lineId,
        platformId,
        stationId: String(rawStation || stationName || 'unknown'),
        ...(Number.isFinite(etaSec) ? { etaSec } : {}),
        source: 'pis',
      },
    }], nowSec);

    if (dispatched > 0) {
      pisChimedPhases.add(phase);
      pisCooldownByKey.set(cooldownKey, nowSec);
      if (pisCooldownByKey.size > MAX_DEDUPE_ENTRIES) {
        const oldestKey = pisCooldownByKey.keys().next().value;
        if (oldestKey !== undefined) pisCooldownByKey.delete(oldestKey);
      }
      return true;
    }
    return false;
  }

  function ingestStall(evt) {
    if (disposed || !evt) return false;
    const cue = resolveStallCue(evt);
    if (!cue) return false;

    const rawId = typeof evt === 'object'
      ? (evt.eventId ?? evt.dedupeKey ?? evt.id ?? evt.operationId ?? null)
      : null;
    const eventId = rawId !== null && rawId !== '' ? String(rawId) : null;
    if (eventId) {
      const dedupeKey = `stall|${cue}|${eventId}`;
      if (!addBoundedKey(dedupeSet, dedupeOrder, dedupeKey)) {
        dedupedCount++;
        return false;
      }
    }

    const opts = {
      source: 'stall',
      ...(eventId ? { eventId } : {}),
      ...(typeof evt === 'object' && Number.isFinite(evt.intensity) ? { intensity: clamp(evt.intensity, 0.2, 1) } : {}),
      ...(typeof evt === 'object' && Number.isFinite(evt.heat) ? { heat: clamp(evt.heat, 0, 1) } : {}),
    };

    const ok = playStallFn ? Boolean(playStallFn(cue, opts)) : false;
    if (ok) {
      stallPlayedCount++;
    }
    return ok;
  }

  function ingestUi(kind) {
    if (disposed) return false;
    const normalized = normalizeUiKind(kind);
    if (!normalized) return false;

    const nowSec = currentNowSec();
    const prevAt = uiLastAt.get(normalized);
    if (prevAt !== undefined && nowSec - prevAt < uiDedupeSec) {
      dedupedCount++;
      return false;
    }

    const cueId = UI_EVENT_CUES[normalized];
    const ok = playFn
      ? Boolean(playFn(cueId, {
        gain: Number(clamp(0.7 * baseGainScale, 0.01, 1.0).toFixed(4)),
        distanceM: 0,
        pan: 0,
        intensity: 0.7,
        source: 'ui',
      }, nowSec))
      : false;

    if (ok) {
      uiLastAt.set(normalized, nowSec);
      playedCount++;
      uiPlayedCount++;
    }
    return ok;
  }

  function tick(dtSec) {
    if (disposed) return 0;
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    const nowSec = currentNowSec();

    pruneRateWindow(nowSec);
    pruneExpiredVoices(nowSec);

    let triggered = 0;
    for (const bed of vignetteBeds.values()) {
      if (dt > 0) {
        if (bed.targetGain > bed.currentGain) {
          bed.currentGain = Math.min(bed.targetGain, bed.currentGain + dt / ambienceFadeInSec);
        } else if (bed.targetGain < bed.currentGain) {
          bed.currentGain = Math.max(bed.targetGain, bed.currentGain - dt / ambienceFadeOutSec);
        }
        if (bed.currentGain < 1e-4 && bed.targetGain === 0) {
          bed.currentGain = 0;
        }
      }

      if (bed.currentGain > 0.005) {
        bed.active = true;
        if (nowSec >= bed.nextLoopAt) {
          const ok = playFn
            ? Boolean(playFn(bed.cueId, {
              gain: Number(clamp(bed.currentGain * baseGainScale, 0.005, 1.0).toFixed(4)),
              distanceM: Number.isFinite(bed.distanceM) ? Number(bed.distanceM.toFixed(2)) : ambienceRadiusM,
              pan: Number(bed.pan.toFixed(4)),
              intensity: Number(bed.operatingIntensity.toFixed(4)),
              loop: true,
              source: 'vignette',
            }, nowSec))
            : false;
          if (ok) {
            bed.nextLoopAt = nowSec + ambienceLoopIntervalSec;
            playedCount++;
            vignetteTriggeredCount++;
            triggered++;
          }
        }
      } else {
        bed.active = false;
        bed.nextLoopAt = -Infinity;
      }
    }

    return triggered;
  }

  function stats() {
    const nowSec = currentNowSec();
    if (!disposed) {
      pruneRateWindow(nowSec);
      pruneExpiredVoices(nowSec);
    }
    const vignettes = {};
    for (const [kind, bed] of vignetteBeds.entries()) {
      vignettes[kind] = {
        cueId: bed.cueId,
        currentGain: Number(bed.currentGain.toFixed(4)),
        targetGain: Number(bed.targetGain.toFixed(4)),
        distanceM: Number.isFinite(bed.distanceM) ? Number(bed.distanceM.toFixed(2)) : null,
        operatingIntensity: Number(bed.operatingIntensity.toFixed(4)),
        active: bed.active,
      };
    }
    return {
      played: playedCount,
      stallPlayed: stallPlayedCount,
      uiPlayed: uiPlayedCount,
      vignetteTriggered: vignetteTriggeredCount,
      dropped: droppedCount,
      droppedByRate: droppedByRateCount,
      droppedByVoice: droppedByVoiceCount,
      deduped: dedupedCount,
      activeVoices: activeVoices.length,
      recentPerSecond: recentDispatchTimes.length,
      disposed,
      vignettes,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    recentDispatchTimes.length = 0;
    activeVoices.length = 0;
    dedupeSet.clear();
    dedupeOrder.length = 0;
    uiLastAt.clear();
    pisChimedPhases.clear();
    pisCooldownByKey.clear();
    lastPisStationKey = null;
    lastPisStationName = null;
    lastThunderDispatchAt = -Infinity;
    thunderStrikeSeq = 0;
    for (const bed of vignetteBeds.values()) {
      bed.currentGain = 0;
      bed.targetGain = 0;
      bed.active = false;
      bed.nextLoopAt = -Infinity;
    }
  }

  return {
    ingestFireworks,
    ingestEcology,
    ingestWeather,
    ingestVignettes,
    ingestPis,
    ingestStall,
    ingestUi,
    tick,
    stats,
    dispose,
  };
}
