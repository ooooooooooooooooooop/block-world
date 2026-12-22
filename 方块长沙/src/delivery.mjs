import {
  deriveDeliverySettlementId, normalizeDeliveryRun,
  validateAdvanceDeliveryInput, validateBeginDeliveryInput, validateCompleteDeliveryInput,
} from './delivery-contract.mjs';
import {canCarryDelivery, DELIVERY_CARGO_TIERS} from './delivery-routes.mjs';
import {vehicleSpec} from './vehicle-contract.mjs';

const MAX_WORLD_TICK_MS = 100;
const MIN_MOVE = 0.001;
const STOP_SPEED = 0.15;
const PARK_MS = 600;
const WALK_MAX_SPEED = 8.0;
const unavailable = new Set(['missing-chunk', 'chunk-loading', 'chunk-unavailable']);
const positionOK = point => [point?.x, point?.y, point?.z].every(Number.isFinite);
const inZone = (point, zone) => positionOK(point) &&
  Math.hypot(point.x - zone.x, point.z - zone.z) <= zone.radius &&
  Math.abs(point.y - zone.y) <= zone.verticalTolerance;

export function validateDeliveryOrderInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (!Object.hasOwn(input, 'cargoTier')) return validateBeginDeliveryInput(input);
  if (Reflect.ownKeys(input).length !== 3 || !Object.hasOwn(input, 'operationId') ||
      !Object.hasOwn(input, 'routeId')) return null;
  const {operationId, routeId, cargoTier} = input;
  if (typeof cargoTier !== 'string' || !Object.hasOwn(DELIVERY_CARGO_TIERS, cargoTier)) return null;
  const action = validateBeginDeliveryInput({operationId, routeId});
  return action && {...action, cargoTier};
}

export function normalizeDeliveryOrder(raw) {
  const run = normalizeDeliveryRun(raw);
  if (run.status === 'idle') return run;
  const {cargoTier, cargoWeightKg, lockedReward} = raw;
  if (typeof cargoTier === 'string' && Object.hasOwn(DELIVERY_CARGO_TIERS, cargoTier) &&
      cargoWeightKg === DELIVERY_CARGO_TIERS[cargoTier].cargoWeightKg &&
      Number.isSafeInteger(lockedReward) && lockedReward > 0) {
    return {...run, cargoTier, cargoWeightKg, lockedReward};
  }
  // Only saves predating order locks may use the legacy fixed single fare.
  if (run.status === 'active' &&
      ['cargoTier', 'cargoWeightKg', 'lockedReward'].some(field => Object.hasOwn(raw, field))) {
    return {...run, status:'expired'};
  }
  return run;
}

export function qualifyDeliveryPickup(route, position, operationId, {cargoTier, vehicleKind = 'bike'} = {}) {
  if (!route || !inZone(position, route.pickup) || !canCarryDelivery(vehicleKind, cargoTier ?? 'single')) return null;
  return validateDeliveryOrderInput({operationId, routeId:route.routeId,
    ...(cargoTier !== undefined && {cargoTier})});
}

// The world calls sample immediately after each physics update, with the same
// simulated dt. Bind reset to onPositionReset and scene/visibility changes.
// The ledger owns persistence, checkpoint acknowledgements and coin settlement.
export function createDeliveryProgress(route, rawRun) {
  const run = normalizeDeliveryOrder(rawRun);
  if (run.status !== 'active' || run.routeId !== route?.routeId ||
      run.routeVersion !== route.version || run.nextCheckpoint > route.checkpoints.length) return null;
  let nextCheckpoint = run.nextCheckpoint, previous = null, pending = null;
  let rideMs = 0, ridden = 0, parkedMs = 0;
  let savedMs = run.activeRideMs, savedDistance = run.riddenDistance;
  // A reloaded run that already persisted all verified checkpoints and thresholds
  // may settle once the player is verified stationary in the final zone, while
  // an explicit position reset() still clears started to reject teleports.
  let started = nextCheckpoint === route.checkpoints.length &&
    savedMs >= route.minRideMs && savedDistance >= route.minRideDistance;
  let lastResetReason = null;

  function pause(reason = null) {
    previous = null;
    parkedMs = 0;
    if (reason) lastResetReason = reason;
  }

  function reset(reason = 'motion_reset') {
    previous = null;
    parkedMs = 0;
    started = false;
    lastResetReason = reason;
  }

  function tryQueueCheckpoint(state) {
    const checkpoint = route.checkpoints[nextCheckpoint];
    if (pending || !checkpoint || !inZone(state, checkpoint)) return false;
    const stepMs = Math.floor(rideMs);
    if (stepMs <= 0 || ridden <= 0) return false;
    const final = nextCheckpoint === route.checkpoints.length - 1;
    if (final && (savedMs + stepMs < route.minRideMs || savedDistance + ridden < route.minRideDistance)) {
      return false;
    }
    pending = validateAdvanceDeliveryInput({
      runId: run.runId,
      checkpointId: checkpoint.id,
      evidence: {activeRideMs: stepMs, riddenDistance: ridden},
    });
    return Boolean(pending);
  }

  function sample(state, dtMs, kind = 'bike') {
    const allowWalk = route.walkable === true;
    const isFoot = allowWalk && (kind === 'foot' || state.mobility?.mode === 'walk');
    const vehicle = vehicleSpec(kind);
    if (!positionOK(state) || (!vehicle && !isFoot) || !canCarryDelivery(kind, run.cargoTier ?? 'single') ||
        !Number.isFinite(dtMs) || dtMs <= 0 || unavailable.has(state.mobility?.stopReason) ||
        unavailable.has(state.blocked?.code)) {
      reset(unavailable.has(state.mobility?.stopReason) || unavailable.has(state.blocked?.code)
        ? 'chunk_unavailable'
        : !canCarryDelivery(kind, run.cargoTier ?? 'single') ? 'vehicle_capacity' : 'motion_reset');
      return;
    }
    // An occasional long render/sim frame must not wipe valid prior movement (`started`);
    // ignore the frame's delta and re-anchor `previous` cleanly instead.
    if (dtMs > MAX_WORLD_TICK_MS) {
      pause('long_frame');
      return;
    }
    const last = previous;
    const {mode, speed, distanceRidden} = state.mobility ?? {};
    const safeDistanceRidden = isFoot && !Number.isFinite(distanceRidden) ? 0 : distanceRidden;
    if (!Number.isFinite(speed) || speed < 0 || !Number.isFinite(safeDistanceRidden) || safeDistanceRidden < 0) {
      reset('motion_reset');
      return;
    }
    const sampleMode = isFoot ? 'walk' : mode;
    previous = {x:state.x, y:state.y, z:state.z, kind, mode:sampleMode, distanceRidden:safeDistanceRidden};
    if (!last || last.kind !== kind) {
      parkedMs = 0;
      return;
    }
    const displacement = Math.hypot(state.x - last.x, state.z - last.z);
    const rawDelta = safeDistanceRidden - last.distanceRidden;
    const delta = isFoot && rawDelta === 0 ? displacement : rawDelta;
    const maxSpeed = isFoot ? WALK_MAX_SPEED : (vehicle ? vehicle.dynamics.boostSpeed : 6.5);
    const maxDistance = maxSpeed * dtMs / 1000 + .01;
    if (delta < 0 || delta > maxDistance || displacement > maxDistance ||
        Math.abs(state.y - last.y) > .35 || (delta + .005 < displacement && mode === 'ride')) {
      reset('motion_reset');
      return;
    }
    lastResetReason = null;
    const movingModeOk = allowWalk
      ? (last.mode === 'ride' || last.mode === 'walk') && (sampleMode === 'ride' || sampleMode === 'walk')
      : last.mode === 'ride' && sampleMode === 'ride';
    if (movingModeOk && displacement >= MIN_MOVE && delta >= MIN_MOVE) {
      started = true;
      rideMs += dtMs;
      ridden += delta;
      tryQueueCheckpoint(state);
    }
    const parkModeOk = allowWalk ? (sampleMode === 'ride' || sampleMode === 'walk') : sampleMode === 'ride';
    const frameSpeed = displacement / (dtMs / 1000);
    const speedStopped = isFoot ? frameSpeed <= STOP_SPEED : speed <= STOP_SPEED;
    if (started && parkModeOk) {
      // Also allow queuing a checkpoint (e.g. final handoff after a late mid-street ack)
      // when already inside the zone with prior valid movement evidence, without leaving the zone.
      tryQueueCheckpoint(state);
    }
    if (started && parkModeOk && speedStopped && displacement < MIN_MOVE &&
        delta < MIN_MOVE && inZone(state, route.checkpoints.at(-1))) {
      parkedMs += dtMs;
    } else {
      parkedMs = 0;
    }
  }

  function acknowledge(raw) {
    const accepted = normalizeDeliveryOrder(raw);
    if (!pending || accepted.runId !== run.runId || accepted.routeId !== route.routeId ||
        accepted.routeVersion !== route.version || accepted.status !== 'active' ||
        accepted.nextCheckpoint !== nextCheckpoint + 1 ||
        accepted.activeRideMs < savedMs + pending.evidence.activeRideMs ||
        accepted.riddenDistance + 1e-6 < savedDistance + pending.evidence.riddenDistance) return false;
    nextCheckpoint = accepted.nextCheckpoint;
    savedMs = accepted.activeRideMs;
    savedDistance = accepted.riddenDistance;
    rideMs -= pending.evidence.activeRideMs;
    ridden = Math.max(0, ridden - pending.evidence.riddenDistance);
    pending = null;
    // If the player already reached the next/final zone while the previous ack was in flight,
    // immediately queue the next checkpoint using the already-accrued movement evidence.
    if (started && previous) {
      tryQueueCheckpoint(previous);
    }
    return true;
  }

  function getStageState() {
    const totalMs = savedMs + Math.floor(rideMs);
    const totalDistance = savedDistance + ridden;
    const remainingDistance = Number(Math.max(0, route.minRideDistance - totalDistance).toFixed(3));
    const remainingTimeMs = Math.max(0, route.minRideMs - totalMs);
    const remainingCheckpoints = Math.max(0, route.checkpoints.length - nextCheckpoint);
    const parkProgress = Number(Math.min(1, Math.max(0, parkedMs / PARK_MS)).toFixed(4));
    const finalCheckpoint = route.checkpoints.at(-1) ?? null;
    const currentCheckpoint = route.checkpoints[nextCheckpoint] ?? finalCheckpoint;
    const inCurrentZone = Boolean(previous && currentCheckpoint && inZone(previous, currentCheckpoint));
    const inFinalZone = Boolean(previous && finalCheckpoint && inZone(previous, finalCheckpoint));
    const remaining = Object.freeze({
      distanceMeters: remainingDistance,
      timeMs: remainingTimeMs,
      checkpoints: remainingCheckpoints,
    });

    if (nextCheckpoint === route.checkpoints.length && parkedMs >= PARK_MS) {
      return Object.freeze({deliveryStage: 'ready', reason: null, remaining, parkProgress});
    }
    if (pending) {
      return Object.freeze({
        deliveryStage: 'awaiting-ack',
        reason: 'checkpoint_ack_pending',
        remaining,
        parkProgress,
      });
    }
    if (nextCheckpoint === route.checkpoints.length) {
      if (!started) {
        return Object.freeze({
          deliveryStage: 'parking',
          reason: lastResetReason ?? 'motion_reset',
          remaining,
          parkProgress,
        });
      }
      return Object.freeze({
        deliveryStage: 'parking',
        reason: (!previous || inFinalZone) ? 'park_stabilizing' : 'out_of_zone',
        remaining,
        parkProgress,
      });
    }
    const atFinalPending = nextCheckpoint === route.checkpoints.length - 1 && inFinalZone;
    if (atFinalPending && (remainingDistance > 0 || remainingTimeMs > 0)) {
      return Object.freeze({
        deliveryStage: 'threshold-short',
        reason: remainingDistance > 0 ? 'min_distance_short' : 'min_time_short',
        remaining,
        parkProgress,
      });
    }
    if (inCurrentZone) {
      return Object.freeze({
        deliveryStage: 'at-checkpoint',
        reason: started ? null : (lastResetReason ?? 'motion_reset'),
        remaining,
        parkProgress,
      });
    }
    return Object.freeze({
      deliveryStage: 'enroute',
      reason: null,
      remaining,
      parkProgress,
    });
  }

  const workflow = {
    sample, pause, reset, acknowledge, getStageState,
    cargoWeightKg:run.cargoWeightKg ?? 0,
    getAdvanceInput: () => pending && structuredClone(pending),
    getProgress() {
      const targetCheckpoint = route.checkpoints[nextCheckpoint] ?? route.checkpoints.at(-1) ?? null;
      const nextCheckpointId = route.checkpoints[nextCheckpoint]?.id ?? null;
      const nextCheckpointDistance = previous && positionOK(targetCheckpoint)
        ? Number(Math.hypot(previous.x - targetCheckpoint.x, previous.z - targetCheckpoint.z).toFixed(3))
        : null;
      const parkStability = Number(Math.min(1, Math.max(0, parkedMs / PARK_MS)).toFixed(4));
      const inFinalZone = Boolean(previous && route.checkpoints.length > 0 && inZone(previous, route.checkpoints.at(-1)));
      const snapshot = {
        nextCheckpoint,
        activeRideMs: savedMs + Math.floor(rideMs),
        riddenDistance: savedDistance + ridden,
        parked: parkedMs >= PARK_MS,
      };
      Object.defineProperties(snapshot, {
        parkStability: {value: parkStability, enumerable: false, writable: false, configurable: false},
        parkedMs: {value: parkedMs, enumerable: false, writable: false, configurable: false},
        nextCheckpointDistance: {value: nextCheckpointDistance, enumerable: false, writable: false, configurable: false},
        nextCheckpointId: {value: nextCheckpointId, enumerable: false, writable: false, configurable: false},
        inFinalZone: {value: inFinalZone, enumerable: false, writable: false, configurable: false},
      });
      return Object.freeze(snapshot);
    },
    getCompleteInput() {
      if (nextCheckpoint !== route.checkpoints.length || parkedMs < PARK_MS) return null;
      return validateCompleteDeliveryInput({runId:run.runId, settlementId:deriveDeliverySettlementId(run.runId)});
    },
  };
  return {
    ...workflow,
    verifyCheckpoint(current, action) {
      return current.runId === run.runId && current.nextCheckpoint === nextCheckpoint && pending !== null &&
        action.runId === run.runId && action.checkpointId === pending.checkpointId &&
        action.evidence.activeRideMs === pending.evidence.activeRideMs &&
        action.evidence.riddenDistance === pending.evidence.riddenDistance;
    },
    canComplete(current) {
      return current.runId === run.runId && current.nextCheckpoint === nextCheckpoint &&
        workflow.getCompleteInput() !== null;
    },
  };
}

// Wave 10 WP-PL7: Changsha zero-cost street delivery flavor & warm customer feedback.
const DELIVERY_DISTRICTS = Object.freeze({
  wuyi: Object.freeze({
    id: 'wuyi',
    zh: '五一广场',
    en: 'Wuyi Square',
    dropoffZh: '写字楼一楼外卖架/门卫室',
    dropoffEn: 'office lobby delivery rack or gatehouse',
  }),
  pozi: Object.freeze({
    id: 'pozi',
    zh: '坡子街',
    en: 'Pozi Street',
    dropoffZh: '老巷口保安亭或夜宵摊旁',
    dropoffEn: 'old-alley guard booth or supper lane corner',
  }),
  taiping: Object.freeze({
    id: 'taiping',
    zh: '太平老街',
    en: 'Taiping Old Street',
    dropoffZh: '青石巷口小店柜台旁',
    dropoffEn: 'bluestone alley shop counter',
  }),
  huangxing: Object.freeze({
    id: 'huangxing',
    zh: '黄兴步行街',
    en: 'Huangxing Pedestrian Street',
    dropoffZh: '临街商铺侧门取餐点',
    dropoffEn: 'streetfront shop side-door pickup point',
  }),
  xiangjiang: Object.freeze({
    id: 'xiangjiang',
    zh: '湘江风光带',
    en: 'Xiangjiang Riverside',
    dropoffZh: '江边社区南门门卫室',
    dropoffEn: 'riverside residential south gatehouse',
  }),
  hexi: Object.freeze({
    id: 'hexi',
    zh: '河西岳麓',
    en: 'Hexi Yuelu',
    dropoffZh: '宿舍楼下外卖柜/门卫室',
    dropoffEn: 'campus-side delivery locker or gatehouse',
  }),
  jiefangxi: Object.freeze({
    id: 'jiefangxi',
    zh: '解放西路',
    en: 'Jiefang West Road',
    dropoffZh: '大楼大堂前台外卖架',
    dropoffEn: 'building lobby front-desk delivery rack',
  }),
});

const DELIVERY_DISTRICT_ALIASES = Object.freeze({
  wuyi: 'wuyi',
  'wuyi-square': 'wuyi',
  '五一广场': 'wuyi',
  pozi: 'pozi',
  'pozi-street': 'pozi',
  '坡子街': 'pozi',
  taiping: 'taiping',
  'taiping-street': 'taiping',
  '太平街': 'taiping',
  '太平老街': 'taiping',
  huangxing: 'huangxing',
  'huangxing-road': 'huangxing',
  '黄兴路': 'huangxing',
  '黄兴步行街': 'huangxing',
  xiangjiang: 'xiangjiang',
  waterfront: 'xiangjiang',
  '湘江风光带': 'xiangjiang',
  hexi: 'hexi',
  yuelu: 'hexi',
  '河西': 'hexi',
  '河西岳麓': 'hexi',
  '岳麓山下': 'hexi',
  jiefangxi: 'jiefangxi',
  'jiefang-west': 'jiefangxi',
  '解放西': 'jiefangxi',
  '解放西路': 'jiefangxi',
});

const DELIVERY_TIME_SLOTS = Object.freeze({
  morning: Object.freeze({
    id: 'morning',
    labelZh: '清晨早点档',
    labelEn: 'Early Morning Breakfast',
    items: Object.freeze([
      Object.freeze({
        id: 'changsha-rice-noodle',
        nameZh: '长沙肉丝粉+现磨豆浆',
        nameEn: 'Changsha Shredded Pork Rice Noodles & Fresh Soy Milk',
        categoryZh: '清晨米粉豆浆',
        categoryEn: 'Morning Rice Noodles & Soy Milk',
        shopZh: '老巷子津市牛肉粉馆',
        shopEn: 'Old-Alley Changsha Rice Noodle Shop',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '多加一勺剁辣椒，不要香菜，热汤麻烦帮稳着点',
            en: 'Extra spoon of chopped chili, no cilantro, please keep the hot broth steady',
          }),
          Object.freeze({
            zh: '热汤麻烦帮稳着点，酸豆角多抓一把，放门卫室就行',
            en: 'Please keep the hot broth steady, extra pickled long beans, gatehouse drop-off is fine',
          }),
        ]),
      }),
      Object.freeze({
        id: 'beef-noodle-youtiao',
        nameZh: '麻辣牛肉扁粉+脆油条',
        nameEn: 'Spicy Beef Flat Rice Noodles & Fried Dough Stick',
        categoryZh: '清晨米粉豆浆',
        categoryEn: 'Morning Rice Noodles & Soy Milk',
        shopZh: '巷口老牌码子粉店',
        shopEn: 'Corner Braised-Topping Noodle House',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '热汤麻烦帮稳着点，粉和汤分开装，谢谢师傅',
            en: 'Please keep the hot broth steady with noodles packed separately, thank you',
          }),
          Object.freeze({
            zh: '多加一勺剁辣椒，不要香菜，到了放一楼外卖柜就行',
            en: 'Extra spoon of chopped chili, no cilantro, just leave it in the lobby locker',
          }),
        ]),
      }),
      Object.freeze({
        id: 'scallion-cake-egg-soup',
        nameZh: '葱油粑粑+甜酒冲蛋',
        nameEn: 'Scallion Oil Rice Cake & Sweet Fermented Rice Egg Soup',
        categoryZh: '清晨米粉豆浆',
        categoryEn: 'Morning Rice Noodles & Soy Milk',
        shopZh: '南门口早点铺',
        shopEn: 'Nanmenkou Morning Breakfast Stall',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '甜酒冲蛋热汤麻烦帮稳着点，葱油粑粑要炸脆点的',
            en: 'Please keep the hot sweet-rice egg soup steady, crispy scallion cake preferred',
          }),
          Object.freeze({
            zh: '趁热送就行，到了放保安亭，谢谢师傅大清早跑一趟',
            en: 'Just bring it warm and leave it at the guard booth—thanks for the early run',
          }),
        ]),
      }),
    ]),
  }),
  lunch: Object.freeze({
    id: 'lunch',
    labelZh: '午间写字楼高峰',
    labelEn: 'Midday Office Lunch Rush',
    items: Object.freeze([
      Object.freeze({
        id: 'chili-pork-bento',
        nameZh: '辣椒炒肉盖码饭+紫菜蛋汤',
        nameEn: 'Chili Stir-Fried Pork Rice Bowl & Seaweed Egg Soup',
        categoryZh: '午间写字楼盒饭',
        categoryEn: 'Office Lunch Bento',
        shopZh: '湘味现炒快餐馆',
        shopEn: 'Hunan Wok-Fired Express Kitchen',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '多加一勺剁辣椒，不要香菜，热汤麻烦帮稳着点',
            en: 'Extra spoon of chopped chili, no cilantro, please keep the hot soup steady',
          }),
          Object.freeze({
            zh: '午休开会不方便接电话，放一楼外卖架就行，辛苦师傅',
            en: 'In a noon meeting and cannot answer calls—leave on the lobby rack, thanks',
          }),
        ]),
      }),
      Object.freeze({
        id: 'yellow-beef-bento',
        nameZh: '小炒黄牛肉盒饭',
        nameEn: 'Stir-Fried Yellow Beef Bento',
        categoryZh: '午间写字楼盒饭',
        categoryEn: 'Office Lunch Bento',
        shopZh: '五一商圈湘菜小炒',
        shopEn: 'Wuyi Business District Hunan Bistro',
        fragile: false,
        notes: Object.freeze([
          Object.freeze({
            zh: '米饭多打半勺，多加一勺剁辣椒，不要香菜',
            en: 'Extra half-scoop of rice, extra chopped chili, no cilantro please',
          }),
          Object.freeze({
            zh: '写字楼电梯午高峰挤，放门卫室就行不用上楼',
            en: 'Elevators are packed at lunch—gatehouse drop-off is fine, no need to come up',
          }),
        ]),
      }),
      Object.freeze({
        id: 'gizzard-rice-bento',
        nameZh: '酸辣鸡杂盖码饭+冰豆奶',
        nameEn: 'Sour-Spicy Chicken Gizzard Rice & Iced Soy Milk',
        categoryZh: '午间写字楼盒饭',
        categoryEn: 'Office Lunch Bento',
        shopZh: '老长沙蒸菜盒饭铺',
        shopEn: 'Old Changsha Steamed & Stir-Fry Bento Shop',
        fragile: false,
        notes: Object.freeze([
          Object.freeze({
            zh: '少放点葱，辣度正常，到了发条消息我下楼拿',
            en: 'Light on scallions, regular spice—text when you arrive and I will head down',
          }),
          Object.freeze({
            zh: '饭盒帮放平点别漏油，放前台外卖柜就行谢谢啦',
            en: 'Please keep the lunchbox level so oil stays in—lobby locker is great, thanks',
          }),
        ]),
      }),
    ]),
  }),
  evening: Object.freeze({
    id: 'evening',
    labelZh: '傍晚奶茶点心档',
    labelEn: 'Evening Milk Tea & Snack Run',
    items: Object.freeze([
      Object.freeze({
        id: 'orchid-milktea-pair',
        nameZh: '茶颜幽兰拿铁+碧根果碎（两杯装）',
        nameEn: 'Orchid Latte Milk Tea & Pecan Crumble (2 Cups)',
        categoryZh: '傍晚茶颜奶茶',
        categoryEn: 'Evening Changsha Milk Tea',
        shopZh: '幽兰茶局街角店',
        shopEn: 'Orchid Tea House Corner Shop',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '奶油顶容易晃散，麻烦帮稳着点，放公司前台就行',
            en: 'Cream cap shakes easily—please keep it steady and leave at the front desk',
          }),
          Object.freeze({
            zh: '去冰三分糖，杯口封紧点，辛苦师傅傍晚还跑单',
            en: 'No ice, 30% sugar, tight lid please—thanks for riding during evening rush',
          }),
        ]),
      }),
      Object.freeze({
        id: 'oolong-milktea-snack',
        nameZh: '声声乌龙奶茶+糖油粑粑',
        nameEn: 'Shengsheng Oolong Milk Tea & Sugar Oil Rice Cakes',
        categoryZh: '傍晚茶颜奶茶',
        categoryEn: 'Evening Changsha Milk Tea',
        shopZh: '坡子街茶饮糖水铺',
        shopEn: 'Pozi Street Tea & Sweet Snack Shop',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '糖油粑粑趁热别压扁，奶茶麻烦帮稳着点，放门卫室就行',
            en: 'Keep the warm sugar rice cakes un-squished and tea steady—gatehouse is fine',
          }),
          Object.freeze({
            zh: '少冰半糖，下班高峰车多，师傅慢点骑不着急',
            en: 'Less ice, half sugar—heavy rush-hour traffic, ride slow and no rush',
          }),
        ]),
      }),
      Object.freeze({
        id: 'lemon-tea-combo',
        nameZh: '鸭屎香手打柠檬茶+桂花绿豆沙',
        nameEn: 'Hand-Pounded Dancong Lemon Tea & Osmanthus Mung Bean Slush',
        categoryZh: '傍晚茶颜奶茶',
        categoryEn: 'Evening Changsha Milk Tea',
        shopZh: '橘子洲风味茶铺',
        shopEn: 'Orange Isle Craft Tea Bar',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '冰饮麻烦帮稳着点别洒袋子里，放保安亭谢谢师傅',
            en: 'Please keep the iced drinks steady in the bag—guard booth drop-off, thanks',
          }),
          Object.freeze({
            zh: '五分糖正常冰，晚霞刚好不着急，路上注意看车',
            en: 'Half sugar, regular ice—no hurry at sunset, watch out for traffic',
          }),
        ]),
      }),
    ]),
  }),
  'late-night': Object.freeze({
    id: 'late-night',
    labelZh: '深夜坡子街夜宵档',
    labelEn: 'Late-Night Pozi Street Supper',
    items: Object.freeze([
      Object.freeze({
        id: 'pozi-crayfish-noodle',
        nameZh: '坡子街口味小龙虾+清水面',
        nameEn: 'Pozi Street Spicy Crayfish & Plain Noodles',
        categoryZh: '深夜坡子街小龙虾/烧烤',
        categoryEn: 'Late-Night Pozi Crayfish & BBQ',
        shopZh: '坡子街老字号夜宵大排档',
        shopEn: 'Pozi Street Night-Market Crayfish Stall',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '热汤麻烦帮稳着点，多加一勺剁辣椒，不要香菜',
            en: 'Please keep the hot spicy broth steady, extra chopped chili, no cilantro',
          }),
          Object.freeze({
            zh: '夜宵不急，师傅这么晚骑车注意看路安全第一',
            en: 'No rush for supper—watch the road and stay safe riding so late',
          }),
        ]),
      }),
      Object.freeze({
        id: 'charcoal-bbq-skewers',
        nameZh: '炭烤牛油+烤掌中宝+冰酸梅汤',
        nameEn: 'Charcoal Beef Tallow Skewers, Chicken Cartilage & Iced Plum Juice',
        categoryZh: '深夜坡子街小龙虾/烧烤',
        categoryEn: 'Late-Night Pozi Crayfish & BBQ',
        shopZh: '解放西炭火烧烤摊',
        shopEn: 'Jiefang West Charcoal BBQ Stand',
        fragile: false,
        notes: Object.freeze([
          Object.freeze({
            zh: '孜然辣椒面多撒点，不要香菜，挂门把手上就行',
            en: 'Extra cumin and chili powder, no cilantro—just hang on the doorknob',
          }),
          Object.freeze({
            zh: '深夜跑单辛苦啦，慢点骑不着急，放门卫室也可以',
            en: 'Thanks for working the late shift—take your time, gatehouse drop-off works too',
          }),
        ]),
      }),
      Object.freeze({
        id: 'stinky-tofu-supper',
        nameZh: '现炸臭豆腐+大香肠+凉拌毛豆',
        nameEn: 'Fresh Fried Stinky Tofu, Grilled Sausage & Chilled Edamame',
        categoryZh: '深夜坡子街小龙虾/烧烤',
        categoryEn: 'Late-Night Pozi Crayfish & BBQ',
        shopZh: '太平老街深夜小吃档',
        shopEn: 'Taiping Old Street Late-Night Snack Stall',
        fragile: true,
        notes: Object.freeze([
          Object.freeze({
            zh: '臭豆腐多浇一勺蒜蓉辣汤，热汤麻烦帮稳着点',
            en: 'Extra garlic chili broth on the stinky tofu—please keep the hot soup steady',
          }),
          Object.freeze({
            zh: '到了放楼下保安室就行，夜里风大骑车注意保暖',
            en: 'Leave at the downstairs guard room—chilly night wind, stay warm out there',
          }),
        ]),
      }),
    ]),
  }),
});

const RAINY_CUSTOMER_NOTES = Object.freeze([
  Object.freeze({
    zh: '雨天骑慢点安全第一，放门卫室就行',
    en: 'Ride slow in the rain, safety first—just leave it at the gatehouse',
  }),
  Object.freeze({
    zh: '外面雨大路滑，骑慢点安全第一，晚几分钟没关系',
    en: 'Slippery roads in this rain—ride slow, safety first, a few minutes late is totally fine',
  }),
  Object.freeze({
    zh: '雨天骑慢点安全第一，热汤麻烦帮稳着点，放一楼保安亭就行',
    en: 'Ride slow in the rain, safety first—keep the hot broth steady and leave at the guard booth',
  }),
]);

function normalizeDeliveryHour(hour) {
  if (!Number.isFinite(hour)) return 12;
  return ((Math.floor(hour) % 24) + 24) % 24;
}

function normalizeDeliveryWeather(weather) {
  if (typeof weather !== 'string') return 'clear';
  const raw = weather.trim().toLowerCase();
  if (!raw) return 'clear';
  if (['rain', 'rainy', 'drizzle', 'storm', 'shower', '雨', '小雨', '大雨', '暴雨'].includes(raw)) {
    return 'rainy';
  }
  if (['hot', 'heat', 'sunny-hot', '高温', '酷暑'].includes(raw)) return 'hot';
  if (['chilly', 'cold', 'windy', '阴冷', '冷风'].includes(raw)) return 'chilly';
  return 'clear';
}

function normalizeDeliveryDistrict(district) {
  if (typeof district !== 'string') return DELIVERY_DISTRICTS.wuyi;
  const trimmed = district.trim();
  const key = DELIVERY_DISTRICT_ALIASES[trimmed] ?? DELIVERY_DISTRICT_ALIASES[trimmed.toLowerCase()];
  return DELIVERY_DISTRICTS[key] ?? DELIVERY_DISTRICTS.wuyi;
}

function normalizeDeliverySeed(seed) {
  if (Number.isFinite(seed)) return Math.abs(Math.trunc(seed));
  if (typeof seed === 'string' && seed.length > 0) {
    let hash = 0;
    for (let i = 0; i < seed.length; i += 1) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
    return hash;
  }
  return 0;
}

function normalizeDeliveryDistance(distanceMeters) {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return 900;
  return Math.max(100, Math.min(6000, Math.round(distanceMeters)));
}

function resolveDeliveryTimeSlot(hour) {
  if (hour >= 5 && hour < 10) return 'morning';
  if (hour >= 10 && hour < 15) return 'lunch';
  if (hour >= 15 && hour < 20) return 'evening';
  return 'late-night';
}

function computeBaseDeliveryFeeYuan(distanceMeters) {
  // 1:1 Changsha street runner/delivery pay: strictly 4–12 yuan per order.
  if (distanceMeters <= 500) return 4;
  if (distanceMeters <= 800) return 5;
  if (distanceMeters <= 1100) return 6;
  if (distanceMeters <= 1500) return 7;
  if (distanceMeters <= 1900) return 8;
  if (distanceMeters <= 2300) return 9;
  if (distanceMeters <= 2800) return 10;
  if (distanceMeters <= 3400) return 11;
  return 12;
}

function computeRainNightAllowance(weather, hour) {
  const isRainy = weather === 'rainy';
  const isLateNight = hour >= 22 || hour < 5;
  const isNight = hour >= 20 || hour < 6;
  if (isRainy && isNight) {
    return Object.freeze({
      allowanceYuan: isLateNight ? 3 : 2,
      reasonZh: isLateNight ? '雨夜深夜暖心津贴' : '雨夜出行暖心津贴',
      reasonEn: isLateNight ? 'Rainy Late-Night Warmth Allowance' : 'Rainy Evening Warmth Allowance',
    });
  }
  if (isRainy) {
    return Object.freeze({
      allowanceYuan: 2,
      reasonZh: '雨天湿滑暖心津贴',
      reasonEn: 'Rainy-Day Warmth Allowance',
    });
  }
  if (isLateNight) {
    return Object.freeze({
      allowanceYuan: 1,
      reasonZh: '深夜跑单夜宵津贴',
      reasonEn: 'Late-Night Runner Allowance',
    });
  }
  return Object.freeze({
    allowanceYuan: 0,
    reasonZh: '常规日间计价',
    reasonEn: 'Standard Daytime Tariff',
  });
}

export function buildDeliveryOrderFlavor(options = {}) {
  const input = options && typeof options === 'object' ? options : {};
  const hour = normalizeDeliveryHour(input.hour);
  const weather = normalizeDeliveryWeather(input.weather);
  const district = normalizeDeliveryDistrict(input.district);
  const distanceMeters = normalizeDeliveryDistance(input.distanceMeters);
  const seed = normalizeDeliverySeed(input.seed);

  const timeSlotId = resolveDeliveryTimeSlot(hour);
  const slot = DELIVERY_TIME_SLOTS[timeSlotId];
  const item = slot.items[seed % slot.items.length];
  const baseNote = item.notes[Math.floor(seed / slot.items.length) % item.notes.length];
  const isRainy = weather === 'rainy';
  const isLateNight = hour >= 22 || hour < 5;

  const rainyNote = RAINY_CUSTOMER_NOTES[seed % RAINY_CUSTOMER_NOTES.length];
  const customerNote = isRainy ? rainyNote.zh : baseNote.zh;
  const customerNoteEn = isRainy ? rainyNote.en : baseNote.en;

  const baseFeeYuan = computeBaseDeliveryFeeYuan(distanceMeters);
  const {allowanceYuan, reasonZh: allowanceReason, reasonEn: allowanceReasonEn} =
    computeRainNightAllowance(weather, hour);
  const totalFeeYuan = baseFeeYuan + allowanceYuan;

  const summaryLine = allowanceYuan > 0
    ? `${district.zh}·${item.nameZh}｜基础跑腿费 ${baseFeeYuan} 元 + ${allowanceReason} ${allowanceYuan} 元 = ${totalFeeYuan} 元`
    : `${district.zh}·${item.nameZh}｜跑腿费 ${totalFeeYuan} 元`;
  const summaryLineEn = allowanceYuan > 0
    ? `${district.en} · ${item.nameEn} | Base ${baseFeeYuan} CNY + ${allowanceReasonEn} ${allowanceYuan} CNY = ${totalFeeYuan} CNY`
    : `${district.en} · ${item.nameEn} | Delivery Fee ${totalFeeYuan} CNY`;

  return Object.freeze({
    hour,
    weather,
    isRainy,
    isLateNight,
    timeSlot: slot.id,
    timeSlotLabel: slot.labelZh,
    timeSlotLabelEn: slot.labelEn,
    districtId: district.id,
    districtName: district.zh,
    districtNameEn: district.en,
    distanceMeters,
    seed,
    zeroCostJob: true,
    itemId: item.id,
    itemName: item.nameZh,
    itemNameEn: item.nameEn,
    categoryLabel: item.categoryZh,
    categoryLabelEn: item.categoryEn,
    shopName: item.shopZh,
    shopNameEn: item.shopEn,
    fragile: item.fragile,
    dropoffHint: district.dropoffZh,
    dropoffHintEn: district.dropoffEn,
    customerNote,
    customerNoteEn,
    baseFeeYuan,
    allowanceYuan,
    totalFeeYuan,
    allowanceReason,
    allowanceReasonEn,
    summaryLine,
    summaryLineEn,
  });
}

export function evaluateDeliveryCompletionFeedback(options = {}) {
  const input = options && typeof options === 'object' ? options : {};
  const onTime = input.onTime === undefined ? true : Boolean(input.onTime);
  const intact = input.intact === undefined ? true : Boolean(input.intact);
  const fragile = input.fragile === undefined ? false : Boolean(input.fragile);
  const weather = normalizeDeliveryWeather(input.weather);
  const hour = normalizeDeliveryHour(input.hour);
  const isRainy = weather === 'rainy';
  const isLateNight = hour >= 22 || hour < 5;

  let tone = 'appreciative';
  let warmRainThanks = false;
  let rating = 5;
  let tipYuan = 0;
  let customerPraise = '';
  let customerPraiseEn = '';
  let safetyReminder = '';
  let safetyReminderEn = '';

  if (onTime && intact && isRainy) {
    tone = 'warm-gratitude';
    warmRainThanks = true;
    rating = 5;
    tipYuan = isLateNight ? 3 : 2;
    customerPraise = fragile
      ? '雨这么大还准时送到，热汤一点没洒，师傅辛苦了！真太感谢你了。'
      : '雨天路滑还准时稳稳送到，饭菜干干爽爽热乎着，师傅太辛苦了！';
    customerPraiseEn = fragile
      ? 'Right on time in this rain and not a drop of hot broth spilled—thank you so much!'
      : 'Right on time despite the rain, warm and dry—thank you for braving the weather!';
    safetyReminder = isLateNight
      ? '雨夜风凉，快找个屋檐擦干避避雨，早点收工喝口热的。'
      : '外面雨不小，记得避避雨擦擦车座，下一单骑慢点安全第一。';
    safetyReminderEn = isLateNight
      ? 'It is a chilly rainy night—find some cover, dry off, and grab a warm drink soon.'
      : 'Take a breather under cover, wipe the seat, and ride slow on your next run.';
  } else if (onTime && intact && isLateNight) {
    tone = 'warm-gratitude';
    rating = 5;
    tipYuan = 2;
    customerPraise = '大半夜还在跑单辛苦啦，夜宵还是滚烫喷香的，给你五星好评！';
    customerPraiseEn = 'Thanks for riding so late—supper arrived piping hot, easy five stars!';
    safetyReminder = '夜深车少路口也要留神，忙完早点回去休息。';
    safetyReminderEn = 'Watch the intersections late at night and get some good rest after your shift.';
  } else if (onTime && intact && fragile) {
    tone = 'warm-gratitude';
    rating = 5;
    tipYuan = 1;
    customerPraise = '稳稳当当一点没洒，热汤和杯盖都好好的，谢谢师傅一路护着！';
    customerPraiseEn = 'Steady hands—not a drop spilled and the lid held tight, thank you!';
    safetyReminder = '路上骑车注意安全，祝今天跑单顺顺利利。';
    safetyReminderEn = 'Stay safe out there and hope the rest of your runs go smoothly.';
  } else if (onTime && intact) {
    tone = 'appreciative';
    rating = 5;
    tipYuan = 0;
    customerPraise = '准时送到还热乎着呢，谢谢师傅！给你点个赞。';
    customerPraiseEn = 'Arrived right on time and still warm—thank you, thumbs up!';
    safetyReminder = weather === 'hot'
      ? '长沙天热记得多喝水避避晒，路上慢点骑。'
      : '路口人多慢慢骑，今天辛苦啦。';
    safetyReminderEn = weather === 'hot'
      ? 'Changsha heat is no joke—stay hydrated and ride easy.'
      : 'Busy streets ahead—take it easy and thanks for the run.';
  } else if (!onTime && intact) {
    tone = 'understanding';
    rating = isRainy ? 5 : 4;
    tipYuan = isRainy ? 1 : 0;
    customerPraise = isRainy
      ? '下雨路滑晚几分钟完全理解，东西完好无损还热乎着，辛苦师傅了！'
      : '高峰期路口堵车正常，饭菜完完整整送到了就好，谢谢师傅！';
    customerPraiseEn = isRainy
      ? 'Totally understand a few extra minutes in the rain—everything arrived intact and warm, thank you!'
      : 'Rush-hour traffic happens—everything arrived intact and warm, appreciate it!';
    safetyReminder = '不用为了赶时间冒险，平平安安最重要。';
    safetyReminderEn = 'Never rush at the expense of safety—getting there safe matters most.';
  } else if (onTime && !intact) {
    tone = 'understanding';
    rating = 4;
    tipYuan = 0;
    customerPraise = '虽然路上颠簸洒了一点汤，但准时送到已经很不容易了，擦擦照样香！';
    customerPraiseEn = 'A bit of soup spilled on the bumps, but getting here on time was not easy—still smells great!';
    safetyReminder = '老城青石路和减速带有点颠，下回过坎放慢点，人稳当就好。';
    safetyReminderEn = 'Old-town cobbles and speed bumps can be bouncy—take bumps slowly and stay steady.';
  } else {
    tone = 'understanding';
    rating = 4;
    tipYuan = 0;
    customerPraise = '今天路况确实不好跑，晚了点也晃洒了一点，没关系，人没事就好！';
    customerPraiseEn = 'Tough road conditions today—a little late and bumped around, no worries as long as you are safe!';
    safetyReminder = '路滑车多时歇口气再接单，安全永远排第一。';
    safetyReminderEn = 'Take a short breather when roads are rough—your safety always comes first.';
  }

  return Object.freeze({
    onTime,
    intact,
    fragile,
    weather,
    hour,
    isRainy,
    isLateNight,
    tone,
    warmRainThanks,
    rating,
    tipYuan,
    customerPraise,
    customerPraiseEn,
    safetyReminder,
    safetyReminderEn,
    fullFeedback: `${customerPraise}${safetyReminder}`,
    fullFeedbackEn: `${customerPraiseEn} ${safetyReminderEn}`,
  });
}


