import { photoId } from './browser-crypto.mjs';
import { TAXI_TIERS, quoteTaxiFare } from './taxi-service.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';
import { createVehicleModel as buildVehicleModel } from './vehicle-models.mjs';

const TICK = 1 / 60;
const DISPATCH_TICKS = 36;
const BOARDING_TICKS = 48;
const STALL_THRESHOLD_SECONDS = 1.5;
const HAIL_ROADS = new Set(['avenue', 'street']);
const fail = code => ({ ok: false, code });
const horizontalDistance = (from, to) => Math.hypot(to.x - from.x, to.z - from.z);
const validPoint = point => Number.isFinite(point?.x) && Number.isFinite(point?.z) &&
  (point.y === undefined || Number.isFinite(point.y));

function polylineLength(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += horizontalDistance(points[i - 1], points[i]);
  }
  return total;
}

function remainingPathMeters(points, currentPos, nextIdx) {
  if (!Array.isArray(points) || !points.length || !currentPos) return 0;
  if (nextIdx >= points.length) return 0;
  let total = horizontalDistance(currentPos, points[nextIdx]);
  for (let i = nextIdx + 1; i < points.length; i += 1) {
    total += horizontalDistance(points[i - 1], points[i]);
  }
  return total;
}

function roadPoints(route) {
  const points = route?.points ?? route;
  if (route?.reachable === false || !Array.isArray(points) || points.length < 2) return null;
  const copy = [];
  for (const point of points) {
    if (!validPoint(point)) return null;
    if (!copy.length || horizontalDistance(copy.at(-1), point) > 0) {
      copy.push({ x: point.x, y: point.y ?? 0, z: point.z });
    }
  }
  return copy.length >= 2 ? copy : null;
}

function yawTo(from, to) {
  return Math.atan2(from.x - to.x, from.z - to.z);
}

function interpolate(from, to, fraction) {
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
    z: from.z + (to.z - from.z) * fraction,
  };
}

// Routes use world metres and may be arrays or routes.mjs results. Plan from a
// nearby road junction to the pickup, then start the passenger route there.
// onSettle must atomically debit fareYuan and journal settlementId, accepting
// the same ID on retry. The session keeps the receipt even on adapter failure.
export function createTaxiRideSession({ scene, createVehicleModel = buildVehicleModel, onSettle } = {}) {
  let status = 'idle';
  let elapsed = 0, phaseTicks = 0;
  let tier, hour, spec, model, position, yaw, passengerRoute, path, nextPoint, rideId;
  let distanceMeters = 0, pickupMeters = 0, fareYuan = 0;
  let pickupTotalMeters = 0, tripTotalMeters = 0;
  let walkRemainderMeters = 0, dropoffLabel = null;
  let currentSpeedMps = 0, smoothedSpeedMps = 0;
  let stalledSeconds = 0, stalled = false;
  let seat, pullingOver = false, pullOverEstimated = false, disposed = false;
  let receipt, pendingSettlement, settlementError, settlementCount = 0;

  function computeProgressState() {
    if (status === 'idle') {
      return {
        totalMeters: 0,
        traveledMeters: 0,
        remainingMeters: 0,
        progressRatio: 0,
        etaSeconds: null,
        etaStatus: 'idle',
      };
    }
    if (status === 'cancelled') {
      return {
        totalMeters: Math.round(tripTotalMeters * 10) / 10,
        traveledMeters: Math.round(distanceMeters * 10) / 10,
        remainingMeters: Math.round(Math.max(0, tripTotalMeters - distanceMeters) * 10) / 10,
        progressRatio: tripTotalMeters > 0 ? Math.min(1, distanceMeters / tripTotalMeters) : 0,
        etaSeconds: null,
        etaStatus: 'cancelled',
      };
    }
    if (status === 'settled' || receipt) {
      const doneMeters = Math.round(distanceMeters * 10) / 10;
      return {
        totalMeters: doneMeters,
        traveledMeters: doneMeters,
        remainingMeters: 0,
        progressRatio: 1,
        etaSeconds: 0,
        etaStatus: 'arrived',
      };
    }
    if (status === 'dispatching') {
      const rem = Math.round(pickupTotalMeters * 10) / 10;
      const eta = pickupTotalMeters > 0 ? Math.ceil(pickupTotalMeters / 8 + phaseTicks * TICK) : Math.ceil(phaseTicks * TICK);
      return {
        totalMeters: rem,
        traveledMeters: 0,
        remainingMeters: rem,
        progressRatio: 0,
        etaSeconds: eta,
        etaStatus: 'waiting',
      };
    }
    if (status === 'arriving') {
      const remRaw = remainingPathMeters(path, position, nextPoint);
      const totalRaw = pickupMeters + remRaw;
      const ratio = totalRaw > 0 ? Math.max(0, Math.min(1, pickupMeters / totalRaw)) : 0;
      const effectiveSpeed = smoothedSpeedMps > 0.5 ? smoothedSpeedMps : 8;
      const eta = stalled ? null : (remRaw <= 0 ? 0 : Math.max(1, Math.ceil(remRaw / effectiveSpeed)));
      return {
        totalMeters: Math.round(totalRaw * 10) / 10,
        traveledMeters: Math.round(pickupMeters * 10) / 10,
        remainingMeters: Math.round(remRaw * 10) / 10,
        progressRatio: Math.round(ratio * 10000) / 10000,
        etaSeconds: eta,
        etaStatus: stalled ? 'stalled' : 'moving',
      };
    }
    if (status === 'boarding') {
      const total = Math.round(tripTotalMeters * 10) / 10;
      return {
        totalMeters: total,
        traveledMeters: 0,
        remainingMeters: total,
        progressRatio: 0,
        etaSeconds: null,
        etaStatus: 'waiting',
      };
    }
    // status === 'riding'
    const remRaw = remainingPathMeters(path, position, nextPoint);
    const totalRaw = distanceMeters + remRaw;
    const ratio = totalRaw > 0 ? Math.max(0, Math.min(1, distanceMeters / totalRaw)) : 0;
    const nominalSpeed = pullingOver ? 4 : (spec?.dynamics?.cruiseSpeed ?? 10);
    const effectiveSpeed = smoothedSpeedMps > 0.5 ? smoothedSpeedMps : nominalSpeed;
    const eta = stalled ? null : (remRaw <= 0 ? 0 : Math.max(1, Math.ceil(remRaw / effectiveSpeed)));
    return {
      totalMeters: Math.round(totalRaw * 10) / 10,
      traveledMeters: Math.round(distanceMeters * 10) / 10,
      remainingMeters: Math.round(remRaw * 10) / 10,
      progressRatio: Math.round(ratio * 10000) / 10000,
      etaSeconds: eta,
      etaStatus: stalled ? 'stalled' : 'moving',
    };
  }

  function snapshot() {
    const progress = computeProgressState();
    return {
      status, tier, vehicleId: spec?.id, position: position && { ...position }, yaw,
      distanceKm: distanceMeters / 1000, fareYuan, pullingOver, pullOverEstimated,
      settlement: receipt, settlementError,
      ...progress,
      stalled,
      stalledSeconds: Math.round(stalledSeconds * 100) / 100,
      speedMps: Math.round(currentSpeedMps * 100) / 100,
      walkRemainderMeters,
      dropoffLabel,
      settlementCount,
    };
  }

  function setPath(points) {
    path = points;
    nextPoint = 1;
  }

  function requestRide({ method, tier: requestedTier = method === 'hail' ? 'taxi' : 'economy',
    hour: localHour, balance, pickupRoute, rideRoute, roadClass, seat: requestedSeat = 'rear',
    walkRemainderMeters: requestedWalkRemainder = 0, dropoffLabel: requestedDropoffLabel = null } = {}) {
    if (disposed || status !== 'idle') return fail('TAXI_RIDE_ACTIVE');
    if (!Object.hasOwn(TAXI_TIERS, requestedTier) ||
        (method !== undefined && method !== (requestedTier === 'taxi' ? 'hail' : 'app'))) {
      return fail('INVALID_TAXI_SERVICE');
    }
    if (requestedTier === 'taxi' && !HAIL_ROADS.has(roadClass)) return fail('TAXI_HAIL_ROAD_REQUIRED');
    if (!Number.isFinite(localHour) || localHour < 0 || localHour >= 24 ||
        (requestedSeat !== 'rear' && requestedSeat !== 'front')) return fail('INVALID_TAXI_TRIP');
    const approach = roadPoints(pickupRoute);
    const trip = roadPoints(rideRoute);
    if (!approach || !trip || horizontalDistance(approach.at(-1), trip[0]) > 0.01 ||
        Math.abs(approach.at(-1).y - trip[0].y) > 0.01) return fail('INVALID_TAXI_ROUTE');
    const startFare = quoteTaxiFare({ distanceMeters: 0, hour: localHour, tier: requestedTier });
    if (!Number.isSafeInteger(balance) || balance < startFare) return fail('INSUFFICIENT_FUNDS');
    if (typeof onSettle !== 'function') return fail('TAXI_LEDGER_REQUIRED');

    const chosenSpec = vehicleSpec(requestedTier === 'luxury' ? 'luxury-sedan' : TAXI_TIERS[requestedTier].vehicleId);
    rideId = `taxi:${photoId()}`;
    model = createVehicleModel(chosenSpec.id);
    model.root.traverse(node => { node.userData.renderDomain = 'dynamic-entity'; });
    spec = chosenSpec;
    tier = requestedTier;
    hour = localHour;
    seat = requestedSeat;
    passengerRoute = trip;
    pickupTotalMeters = polylineLength(approach);
    tripTotalMeters = polylineLength(trip);
    walkRemainderMeters = Number.isFinite(requestedWalkRemainder) && requestedWalkRemainder > 0
      ? Math.round(requestedWalkRemainder * 10) / 10
      : 0;
    dropoffLabel = typeof requestedDropoffLabel === 'string' && requestedDropoffLabel.trim()
      ? requestedDropoffLabel.trim()
      : null;
    currentSpeedMps = 0;
    smoothedSpeedMps = 0;
    stalledSeconds = 0;
    stalled = false;
    position = approach[0];
    yaw = yawTo(position, approach[1]);
    setPath(approach);
    syncModel(0, 0);
    scene?.add(model.root);
    status = 'dispatching';
    phaseTicks = DISPATCH_TICKS;
    return { ok: true, ride: snapshot() };
  }

  function board() {
    if (status !== 'boarding') return fail('TAXI_NOT_BOARDING');
    passengerRoute[0] = position;
    tripTotalMeters = polylineLength(passengerRoute);
    setPath(passengerRoute);
    currentSpeedMps = 0;
    smoothedSpeedMps = 0;
    stalledSeconds = 0;
    stalled = false;
    status = 'riding';
    fareYuan = quoteTaxiFare({ distanceMeters, hour, tier });
    return { ok: true, ride: snapshot() };
  }

  function syncModel(speed, distance) {
    model.root.position.set(position.x, position.y, position.z);
    model.root.rotation.y = yaw;
    model.update?.({ speed, distance });
  }

  function advance(speed, alreadyTraveled) {
    let budget = speed * TICK;
    let traveled = 0;
    while (budget > 0 && nextPoint < path.length) {
      const target = path[nextPoint];
      const remaining = horizontalDistance(position, target);
      if (remaining > 0) yaw = yawTo(position, target);
      const moved = Math.min(budget, remaining);
      if (moved === remaining) {
        position = target;
        nextPoint++;
      } else {
        position = interpolate(position, target, moved / remaining);
      }
      traveled += moved;
      budget -= moved;
    }
    syncModel(nextPoint < path.length ? speed : 0, alreadyTraveled + traveled);
    return traveled;
  }

  function removeVehicle() {
    if (!model) return;
    const current = model;
    model = null;
    current.dispose();
  }

  function settle() {
    if (status === 'settled' || settlementCount > 0) return Promise.resolve({ ok: true, settlement: receipt });
    if (pendingSettlement) return pendingSettlement;
    if (!receipt) return Promise.resolve(fail('TAXI_NOT_ARRIVED'));
    settlementError = undefined;
    pendingSettlement = Promise.resolve().then(async () => {
      const result = await onSettle(receipt);
      if (result !== undefined && result?.ok !== true) {
        settlementError = result?.code ?? 'TAXI_DEBIT_FAILED';
        return fail(settlementError);
      }
      settlementCount = 1;
      status = 'settled';
      currentSpeedMps = 0;
      stalled = false;
      stalledSeconds = 0;
      removeVehicle();
      return { ok: true, settlement: receipt };
    }).catch(() => {
      settlementError = 'TAXI_DEBIT_FAILED';
      return fail(settlementError);
    }).finally(() => { pendingSettlement = null; });
    return pendingSettlement;
  }

  function finish() {
    receipt ??= Object.freeze({ settlementId: rideId, fareYuan, distanceKm: distanceMeters / 1000,
      tier, vehicleId: spec.id });
    return settle();
  }

  function recordMotion(traveled) {
    if (traveled > 1e-4) {
      const instantSpeed = traveled / TICK;
      currentSpeedMps = instantSpeed;
      smoothedSpeedMps = smoothedSpeedMps > 0
        ? smoothedSpeedMps * 0.85 + instantSpeed * 0.15
        : instantSpeed;
      stalledSeconds = 0;
      stalled = false;
    } else {
      currentSpeedMps = 0;
      stalledSeconds += TICK;
      if (stalledSeconds >= STALL_THRESHOLD_SECONDS) {
        stalled = true;
      }
    }
  }

  function tick(motionOptions) {
    const blocked = Boolean(motionOptions?.blocked);
    const speedScale = Number.isFinite(motionOptions?.speedScale)
      ? Math.max(0, Math.min(2, motionOptions.speedScale))
      : 1;
    switch (status) {
      case 'dispatching':
        if (--phaseTicks === 0) status = 'arriving';
        break;
      case 'arriving': {
        const effectiveSpeed = blocked ? 0 : 8 * speedScale;
        const moved = advance(effectiveSpeed, pickupMeters);
        pickupMeters += moved;
        recordMotion(moved);
        if (nextPoint === path.length) {
          currentSpeedMps = 0;
          stalledSeconds = 0;
          stalled = false;
          status = 'boarding';
          phaseTicks = BOARDING_TICKS;
        }
        break;
      }
      case 'boarding':
        if (--phaseTicks === 0) board();
        break;
      case 'riding': {
        const baseSpeed = pullingOver ? 4 : spec.dynamics.cruiseSpeed;
        const effectiveSpeed = blocked ? 0 : baseSpeed * speedScale;
        const moved = advance(effectiveSpeed, pickupMeters + distanceMeters);
        distanceMeters += moved;
        recordMotion(moved);
        fareYuan = quoteTaxiFare({ distanceMeters: Math.round(distanceMeters * 1e6) / 1e6, hour, tier });
        if (nextPoint === path.length) finish();
        break;
      }
    }
  }

  // dt is elapsed seconds from the host simulation. No independent frame loop.
  function step(dt, motionOptions) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid taxi time step');
    if (disposed || status === 'idle' || status === 'cancelled' || receipt) return snapshot();
    elapsed += dt;
    while (elapsed >= TICK - 1e-12 && !receipt) {
      elapsed -= TICK;
      tick(motionOptions);
    }
    return snapshot();
  }

  // A vetted curb path can be supplied by the caller. For an authored route
  // without curb data, a short right-hand turnout is a gameplay estimate.
  function requestPullOver(curbRoute) {
    if (status !== 'riding' || receipt) return fail('TAXI_NOT_RIDING');
    if (pullingOver) return { ok: true, ride: snapshot() };
    let turnout;
    if (curbRoute !== undefined) {
      turnout = roadPoints(curbRoute);
      if (!turnout || horizontalDistance(position, turnout[0]) > 0.01 ||
          Math.abs(position.y - turnout[0].y) > 0.01) return fail('INVALID_TAXI_ROUTE');
      turnout[0] = position;
    } else {
      const target = path[nextPoint];
      const remaining = horizontalDistance(position, target);
      const from = remaining < 12 && nextPoint + 1 < path.length ? target : position;
      const to = from === target ? path[nextPoint + 1] : target;
      const length = horizontalDistance(from, to);
      const ahead = length ? interpolate(from, to, Math.min(1, 12 / length)) : to;
      const heading = length ? yawTo(from, to) : yaw;
      const curb = { ...ahead, x: ahead.x + 2 * Math.cos(heading), z: ahead.z - 2 * Math.sin(heading) };
      turnout = from === position ? [position, curb] : [position, from, curb];
    }
    setPath(turnout);
    pullingOver = true;
    pullOverEstimated = curbRoute === undefined;
    return { ok: true, ride: snapshot() };
  }

  function getPassengerCameraState({ roadBump = 0 } = {}) {
    if (status !== 'riding') return null;
    const { rideFeel, driveFeel, dimensions } = spec;
    // The current catalog stores suspension/isolation under driveFeel.
    const suspensionFilter = rideFeel.suspensionFilter ?? driveFeel.suspensionComfort;
    const cabinIsolation = rideFeel.cabinIsolation ?? driveFeel.cabinIsolation;
    const forward = seat === 'front' ? dimensions.wheelbase * 0.18
      : -dimensions.wheelbase * (rideFeel.seatView === 'executive-lounge' ? 0.31 : 0.24);
    const right = dimensions.width * (seat === 'front' ? 0.20 : 0.17);
    const bump = Number.isFinite(roadBump) ? roadBump * (1 - suspensionFilter) : 0;
    const eye = {
      x: position.x + right * Math.cos(yaw) - forward * Math.sin(yaw),
      y: position.y + dimensions.height * 0.81 + bump,
      z: position.z - right * Math.sin(yaw) - forward * Math.cos(yaw),
    };
    return { position: eye, yaw, seat, seatView: rideFeel.seatView, suspensionFilter, cabinIsolation,
      vehicleId: spec.id, vehiclePosition: { ...position }, vehicleDimensions: { ...dimensions },
      localEye: { x: right, y: dimensions.height * 0.81 + bump, z: -forward },
      target: { x: eye.x - 6 * Math.sin(yaw), y: eye.y, z: eye.z - 6 * Math.cos(yaw) },
      fareYuan, distanceKm: distanceMeters / 1000, tier, comfortScore: rideFeel.passengerComfort };
  }

  function cancel() {
    if (status === 'riding' || receipt) return finish();
    if (status !== 'settled') status = 'cancelled';
    removeVehicle();
    return { ok: true, ride: snapshot() };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancel();
    removeVehicle();
  }

  return Object.freeze({ requestRide, step, board, cancel, requestPullOver, getPassengerCameraState,
    settle, snapshot, dispose, get vehicleRoot() { return model?.root ?? null; } });
}

const TAXI_DISTRICTS = Object.freeze({
  wuyi: {
    zh: '五一商圈',
    en: 'Wuyi Square',
    spots: [
      {
        nameZh: '司门口老巷原汤粉店',
        nameEn: 'Simenkou Back-Alley Broth Noodle Shop',
        tipZh: '往司门口里头拐两步有家开了二十来年的粉店，原汤肉丝码子现炒，加勺酸豆角吃着最舒坦。',
        tipEn: 'Turn two steps into Simenkou alley for a twenty-year-old noodle shop—freshly stir-fried shredded pork over clear broth with pickled yardlong beans.',
      },
      {
        nameZh: '五一新村老式蒸菜馆',
        nameEn: 'Wuyi Xincun Old-Style Steamed Dish Eatery',
        tipZh: '五一新村居民楼底下那家蒸菜馆，腊味合蒸和豆豉排骨端上来直冒热气，本地街坊中午都往那儿钻。',
        tipEn: 'Under the residential blocks of Wuyi Xincun sits a steamed-dish diner—cured pork platter and black-bean ribs come out piping hot, packed with neighbors at lunch.',
      },
      {
        nameZh: '解放西后街老口子宵夜摊',
        nameEn: 'Jiefang West Back-Lane Late-Night Stall',
        tipZh: '别光看主街热闹，解放西后街拐角那家老摊子的紫苏桃子姜配铁板牛油，半夜拉完客我也常去整一碗。',
        tipEn: 'Skip the loud main drag—around the back corner off Jiefang West, the old stall does perilla-ginger peach and sizzling beef tallow skewers I grab after late shifts.',
      },
    ],
  },
  nanmenkou: {
    zh: '南门口',
    en: 'Nanmenkou',
    spots: [
      {
        nameZh: '长郡旁老式猪油拌粉摊',
        nameEn: 'Old Lard-Tossed Noodle Stall by Changjun',
        tipZh: '南门口下车顺着长郡那边老巷子走，猪油拌粉配一碗甜酒冲蛋，热乎乎下肚比啥都扎实。',
        tipEn: 'Hop out at Nanmenkou and stroll toward the old lane by Changjun—lard-tossed rice noodles with sweet rice-wine egg drop soup hits the spot every time.',
      },
      {
        nameZh: '南门口巷口老字号炸货铺',
        nameEn: 'Nanmenkou Alleyway Heritage Fried-Snack Stall',
        tipZh: '南门口巷口那家炸臭豆腐和糖油粑粑都是老油现炸，外脆里嫩，放学下班时候排的全是熟面孔。',
        tipEn: 'Right at the Nanmenkou alley mouth, the stinky tofu and sugar-oil rice cakes are fried to order—crisp outside, tender inside, always lined with familiar local faces.',
      },
      {
        nameZh: '书院路边老口子口味虾馆',
        nameEn: 'Shuyuan Road Old-Hand Spicy Crawfish Diner',
        tipZh: '往书院路挪几步有家老馆子，紫苏味焖虾汤汁收得浓，再下把清水面进去拌着吃，老长沙都认这个味。',
        tipEn: 'A few steps toward Shuyuan Road is an old diner whose perilla braised crawfish sauce is rich enough to toss plain noodles in—true Changsha regulars swear by it.',
      },
    ],
  },
  pozi: {
    zh: '坡子街',
    en: 'Pozi Street',
    spots: [
      {
        nameZh: '三王街夜间砂锅粉老店',
        nameEn: 'Sanwang Street Night Claypot Noodle Shop',
        tipZh: '坡子街往三王街岔口走几步，有家夜间砂锅粉店，骨头汤咕嘟咕嘟熬一宿，夜里吹完风来一锅最暖胃。',
        tipEn: 'Duck a few steps from Pozi Street into Sanwang Street for a claypot noodle shop simmering pork-bone broth all night—nothing warms you up better after an evening breeze.',
      },
      {
        nameZh: '坡子街侧巷老坛剁椒鱼头馆',
        nameEn: 'Pozi Side-Lane Pickled-Chili Fish Head Diner',
        tipZh: '主街人多就拐进坡子街侧巷，有家老馆子自己坛子腌的剁椒蒸雄鱼头，辣得鲜亮不呛嗓子。',
        tipEn: 'When the main street gets crowded, slip into a Pozi side lane for a diner using house-fermented chopped chilies over steamed fish head—bright heat without harshness.',
      },
      {
        nameZh: '西牌楼清晨老茶馆',
        nameEn: 'Xipailou Early-Morning Teahouse',
        tipZh: '要是明早起得早，坡子街边上西牌楼那家老茶馆，一壶茉莉花茶配两笼烧麦，坐着听街坊扯闲篇特安逸。',
        tipEn: 'If you are up early tomorrow, the old teahouse on Xipailou right off Pozi Street serves jasmine tea with steamed shaomai while neighbors trade morning gossip.',
      },
    ],
  },
  yuelu: {
    zh: '岳麓山',
    en: 'Yuelu Mountain',
    spots: [
      {
        nameZh: '麓山南路居民楼小炒馆',
        nameEn: 'Lushan South Road Walk-Up Stir-Fry Diner',
        tipZh: '爬完山腿发软就去麓山南路老居民楼底下那家小炒馆，现切辣椒炒肉配冬瓜汤，锅气足得很。',
        tipEn: 'When your legs feel heavy after the hill, head to the walk-up stir-fry diner on Lushan South Road—freshly sliced chili pork and winter melon soup packed with wok hei.',
      },
      {
        nameZh: '登高路老豆花糖水摊',
        nameEn: 'Denggao Road Old Tofu-Pudding Stall',
        tipZh: '登高路口那位娭毑的现磨热豆花，加勺红糖姜汁，爬完岳麓山下来歇口气吃一碗刚好。',
        tipEn: 'At the mouth of Denggao Road, an elderly auntie ladles freshly ground warm tofu pudding with brown-sugar ginger syrup—just right for catching your breath off Yuelu.',
      },
      {
        nameZh: '天马小区旁老卤粉店',
        nameEn: 'Tianma Quarter Braised Rice Noodle Shop',
        tipZh: '天马小区边上有家学生和附近住户吃了十几年的卤粉，卤水香而不咸，加个虎皮蛋十来块钱管饱。',
        tipEn: 'Beside Tianma Quarter is a braised noodle shop loved by students and neighbors for over a decade—fragrant savory sauce plus a blistered braised egg for a dozen yuan.',
      },
    ],
  },
  'south-station': {
    zh: '高铁南站',
    en: 'Changsha South Station',
    spots: [
      {
        nameZh: '黎托老街现炒盖码饭',
        nameEn: 'Lituo Old Street Stir-Fried Rice Bowl Diner',
        tipZh: '离发车还早的话，黎托老街口有家现炒盖码饭，酸辣鸡杂和青椒拆骨肉出锅快，赶车前吃顿热乎的不误事。',
        tipEn: 'If you have time before your train, the diner at Lituo Old Street turns out fast stir-fried toppings over rice—sour-spicy giblets or peppered pork rib meat, piping hot.',
      },
      {
        nameZh: '雨花亭深夜原汤肉丝粉',
        nameEn: 'Yuhuating Late-Night Clear-Broth Noodle Shop',
        tipZh: '去南站顺路过雨花亭，那边有家通宵亮灯的原汤肉丝粉，刚下高铁或者赶早班车的人常去垫肚子。',
        tipEn: 'On the way to South Station past Yuhuating, an all-night noodle shop keeps clear pork broth simmering for travelers catching early trains or just stepping off the rail.',
      },
      {
        nameZh: '香樟路现烤葱油粑粑铺',
        nameEn: 'Xiangzhang Road Fresh Scallion Oil Cake Stall',
        tipZh: '香樟路转角有家早上现炸的葱油粑粑和米发糕，买两个揣包里带上高铁，闻着那股葱香一路都馋人。',
        tipEn: 'On the corner of Xiangzhang Road, fresh scallion oil cakes and steamed rice cakes come out crisp every morning—tuck two in your bag for the train ride.',
      },
    ],
  },
});

const BRIDGE_BANTER_POOL = Object.freeze([
  {
    zh: '上橘子洲大桥喽，你看右前方湘江两岸这排灯火，水面上晃得跟碎金子似的，吹点江风最舒服。',
    en: 'Rolling onto Juzizhou Bridge now—look at the riverside lights shimmering across the Xiangjiang like scattered gold. Nothing beats that river breeze.',
  },
  {
    zh: '每天跑车我最喜欢过橘子洲大桥这段，江面一开阔，堵在城区里的那股闷气一下就散了。',
    en: 'Crossing Juzizhou Bridge is my favorite stretch of any shift—the moment the river opens up, all that downtown traffic stiffness melts right away.',
  },
  {
    zh: '刚过桥墩这边风大点但透亮，湘江水汽扑过来清清爽爽的，河东河西两边灯影一眼望穿。',
    en: 'The breeze picks up past the bridge piers, crisp with river air, and you get a clean sweep of lights on both the east and west banks.',
  },
]);

const WUYI_RUSH_BANTER_POOL = Object.freeze([
  {
    zh: '五一路这会儿晚高峰有点慢腾腾的，别急哈，前面绿灯放两波就顺了，咱吹着空调聊两句正好解闷。',
    en: 'Wuyi Avenue is crawling a bit for evening rush—no stress, two green-light cycles and it opens up. Let us keep the AC comfy and chat to pass the stretch.',
  },
  {
    zh: '晚高峰五一广场这一带天天都这么热闹，我走中间道稳着跟车，不急刹不晃人，你靠后座歇会儿。',
    en: 'Wuyi Square is always lively at evening rush. I will hold the middle lane steady—no jerky braking—so you can lean back and unwind.',
  },
  {
    zh: '五一路红绿灯密，这个点下班的、约晚饭的都挤一块儿了，等会儿拐进支路立马就松快不少。',
    en: 'The lights along Wuyi Avenue sit close together when commuters and dinner crowds overlap—once we turn onto the side street ahead it clears right up.',
  },
]);

const RAINY_NIGHT_BANTER_POOL = Object.freeze([
  {
    zh: '外头雨越下越大了，我把前挡空调除雾和暖风都调稳了，车里干爽些。待会儿下车记得撑好伞，路边积水深。',
    en: 'Rain is picking up outside—I have the windshield defogger and warm AC dialed in to keep the cabin dry. Remember your umbrella when you step out, and watch the curb puddles.',
  },
  {
    zh: '长沙这雨夜一刮风就容易起雾，空调除雾我一直开着，视野清清楚楚的。一会儿我尽量靠干燥檐口停，下车别忘带伞。',
    en: 'Windy rainy nights in Changsha fog the glass fast, so I keep the AC defogger humming for a clear view. I will pull close to a dry awning—grab your umbrella before stepping out.',
  },
  {
    zh: '雨夜打车就图个暖和省心，除雾暖风开起来玻璃不蒙水汽。待会儿到点了先在车里把伞撑开再迈脚，免得淋湿肩头。',
    en: 'Taking a cab on a rainy night is all about staying warm and dry—defogger is on so the glass stays clear. Pop your umbrella at the door before stepping out so your shoulders stay dry.',
  },
]);

const RAINY_DAY_BANTER_POOL = Object.freeze([
  {
    zh: '白天下雨路滑，我开着空调除雾稳稳开。下车前别忘了拿好伞，马路牙子那块容易溅水。',
    en: 'Daytime rain makes the asphalt slick, so I have the AC defogger on and am taking it smooth. Grab your umbrella before getting out—curb lanes splash easily.',
  },
  {
    zh: '湘江边一下雨湿气就重，前窗刚有点雾气我顺手把除雾打开了。待会儿下车记得撑伞，慢点踩稳。',
    en: 'Humidity rises fast by the river when it rains, so I switched the defogger on right away. Keep your umbrella handy and watch your footing at the curb.',
  },
  {
    zh: '这种阴雨天车里开点除雾清风最舒服，不闷也不潮。快到站了提醒你一声，伞拿在手里下车方便。',
    en: 'A touch of defogged airflow keeps the cabin crisp on a wet day like this. Just a friendly heads-up as we near your stop—keep your umbrella in hand.',
  },
]);

function normalizeHour(hour) {
  if (!Number.isFinite(hour)) return 19;
  const wrapped = ((hour % 24) + 24) % 24;
  return Number.isFinite(wrapped) ? wrapped : 19;
}

function normalizeWeather(weather) {
  if (typeof weather !== 'string') return 'clear';
  const key = weather.trim().toLowerCase();
  if (key === 'thunderstorm' || key === 'storm' || key === 'heavy-rain') return 'storm';
  if (key === 'rain' || key === 'rainy' || key === 'shower') return 'rain';
  if (key === 'drizzle' || key === 'light-rain') return 'drizzle';
  if (key === 'fog' || key === 'mist' || key === 'haze') return 'fog';
  if (key === 'cloudy' || key === 'overcast') return 'cloudy';
  return 'clear';
}

function normalizeDistrict(destinationDistrict) {
  if (typeof destinationDistrict !== 'string') return 'wuyi';
  const raw = destinationDistrict.trim().toLowerCase();
  if (!raw) return 'wuyi';
  if (raw.includes('nanmenkou') || raw.includes('nmk') || raw.includes('南门口')) return 'nanmenkou';
  if (raw.includes('pozi') || raw.includes('坡子街')) return 'pozi';
  if (raw.includes('yuelu') || raw.includes('岳麓') || raw.includes('河西') || raw.includes('麓山')) return 'yuelu';
  if (raw.includes('south-station') || raw.includes('changsha-south') || raw.includes('rail') ||
      raw.includes('高铁') || raw.includes('南站')) return 'south-station';
  if (raw.includes('wuyi') || raw.includes('五一')) return 'wuyi';
  return 'wuyi';
}

function normalizeSeed(seed) {
  if (!Number.isFinite(seed)) return 0;
  return Math.abs(Math.trunc(seed));
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

export function pickTaxiCabinBanter(input = {}) {
  const {
    destinationDistrict = 'wuyi',
    hour = 19,
    weather = 'clear',
    crossingRiver = false,
    seed = 0,
  } = input && typeof input === 'object' ? input : {};
  const safeHour = normalizeHour(hour);
  const safeWeather = normalizeWeather(weather);
  const district = normalizeDistrict(destinationDistrict);
  const safeSeed = normalizeSeed(seed);
  const onBridge = Boolean(crossingRiver);
  const isRainy = safeWeather === 'rain' || safeWeather === 'storm' || safeWeather === 'drizzle';
  const isNight = safeHour >= 19 || safeHour < 6;
  const isEveningRush = safeHour >= 17 && safeHour < 20;

  const districtInfo = TAXI_DISTRICTS[district];
  const spotIndex = safeSeed % districtInfo.spots.length;
  const localSpot = districtInfo.spots[spotIndex];

  let sceneKey = 'destination-local-tip';
  let driverTone = 'warm-chatty';
  let cabinAction = 'cruising-chat';
  let zh = '';
  let en = '';
  let seedIndex = spotIndex;

  if (isRainy) {
    const pool = isNight ? RAINY_NIGHT_BANTER_POOL : RAINY_DAY_BANTER_POOL;
    seedIndex = safeSeed % pool.length;
    sceneKey = isNight ? 'rainy-night-care' : 'rainy-day-care';
    driverTone = 'attentive-care';
    cabinAction = isNight ? 'defog-and-warm' : 'defog-dry';
    zh = pool[seedIndex].zh;
    en = pool[seedIndex].en;
  } else if (onBridge) {
    seedIndex = safeSeed % BRIDGE_BANTER_POOL.length;
    sceneKey = 'bridge-river-view';
    driverTone = 'river-proud';
    cabinAction = 'crack-window-breeze';
    zh = BRIDGE_BANTER_POOL[seedIndex].zh;
    en = BRIDGE_BANTER_POOL[seedIndex].en;
  } else if (isEveningRush && district === 'wuyi') {
    seedIndex = safeSeed % WUYI_RUSH_BANTER_POOL.length;
    sceneKey = 'wuyi-rush-chat';
    driverTone = 'rush-easygoing';
    cabinAction = 'steady-crawl';
    zh = WUYI_RUSH_BANTER_POOL[seedIndex].zh;
    en = WUYI_RUSH_BANTER_POOL[seedIndex].en;
  } else {
    sceneKey = 'destination-local-tip';
    driverTone = 'warm-chatty';
    cabinAction = 'cruising-chat';
    zh = `去${districtInfo.zh}是吧？顺嘴给你提一句，${localSpot.tipZh}`;
    en = `Heading to ${districtInfo.en}? Just a local tip—${localSpot.tipEn}`;
  }

  return Object.freeze({
    sceneKey,
    district,
    districtLabelZh: districtInfo.zh,
    districtLabelEn: districtInfo.en,
    driverTone,
    cabinAction,
    zh,
    en,
    localSpot: Object.freeze({ ...localSpot }),
    umbrellaReminder: isRainy,
    defogActive: isRainy,
    seedIndex,
  });
}

export function evaluateTaxiRideComfort(input = {}) {
  const {
    hour = 19,
    weather = 'clear',
    speedMps = 10,
    crossingRiver = false,
  } = input && typeof input === 'object' ? input : {};
  const safeHour = normalizeHour(hour);
  const safeWeather = normalizeWeather(weather);
  const safeSpeed = Number.isFinite(speedMps) ? Math.max(0, Math.min(40, speedMps)) : 10;
  const onBridge = Boolean(crossingRiver);
  const isRainy = safeWeather === 'rain' || safeWeather === 'storm' || safeWeather === 'drizzle';
  const isNight = safeHour >= 19 || safeHour < 6;
  const isHotAfternoon = safeHour >= 11 && safeHour < 17;

  let climateMode = 'fresh-vent';
  let climateLabelZh = '自然微风换气';
  let climateLabelEn = 'Gentle fresh cabin airflow';
  let defogLevel = 0;
  let windowCrack = 0.25;
  let cabinTempC = 23.5;

  if (isRainy && isNight) {
    climateMode = 'ac-defog-warm';
    climateLabelZh = '空调暖风除雾';
    climateLabelEn = 'Warm AC windshield defog';
    defogLevel = safeWeather === 'storm' ? 0.95 : safeWeather === 'rain' ? 0.82 : 0.62;
    windowCrack = 0;
    cabinTempC = 24.5;
  } else if (isRainy) {
    climateMode = 'ac-defog';
    climateLabelZh = '空调除雾干爽';
    climateLabelEn = 'Dry AC windshield defog';
    defogLevel = safeWeather === 'storm' ? 0.88 : safeWeather === 'rain' ? 0.72 : 0.52;
    windowCrack = 0;
    cabinTempC = 23.0;
  } else if (onBridge && safeSpeed <= 18) {
    climateMode = 'window-river-breeze';
    climateLabelZh = '开窗吹湘江江风';
    climateLabelEn = 'Cracked window for Xiangjiang river breeze';
    defogLevel = 0;
    windowCrack = clamp01(0.42 + Math.min(safeSpeed, 14) * 0.02);
    cabinTempC = isNight ? 22.5 : 23.5;
  } else if (isHotAfternoon) {
    climateMode = 'ac-cool';
    climateLabelZh = '车厢冷风空调';
    climateLabelEn = 'Cool cabin AC';
    defogLevel = 0;
    windowCrack = 0;
    cabinTempC = 22.0;
  } else if (safeHour >= 22 || safeHour < 6) {
    climateMode = 'ac-warm-gentle';
    climateLabelZh = '夜间柔和暖风';
    climateLabelEn = 'Gentle night warm air';
    defogLevel = safeWeather === 'fog' ? 0.35 : 0;
    windowCrack = 0.08;
    cabinTempC = 24.0;
  } else {
    climateMode = 'fresh-vent';
    climateLabelZh = '自然微风换气';
    climateLabelEn = 'Gentle fresh cabin airflow';
    defogLevel = safeWeather === 'fog' ? 0.3 : 0;
    windowCrack = safeSpeed <= 15 ? 0.28 : 0.1;
    cabinTempC = 23.5;
  }

  const speedFactor = clamp01(safeSpeed / 20);
  let raindropCadence = 0;
  let wiperCadence = 'off';
  if (safeWeather === 'drizzle') {
    raindropCadence = clamp01(0.24 + speedFactor * 0.26);
    wiperCadence = 'intermittent';
  } else if (safeWeather === 'rain') {
    raindropCadence = clamp01(0.54 + speedFactor * 0.3);
    wiperCadence = safeSpeed > 12 ? 'fast' : 'steady';
  } else if (safeWeather === 'storm') {
    raindropCadence = clamp01(0.78 + speedFactor * 0.22);
    wiperCadence = 'fast';
  }

  const visibilityFactor = safeWeather === 'storm'
    ? 0.64
    : safeWeather === 'rain'
      ? 0.76
      : safeWeather === 'fog'
        ? 0.68
        : safeWeather === 'drizzle'
          ? 0.86
          : safeWeather === 'cloudy'
            ? 0.94
            : 1.0;

  const baseVista = onBridge ? (isNight ? 0.96 : 0.92) : 0.36;
  const bridgeVistaOpenness = clamp01(baseVista * visibilityFactor);

  const riverBreezeFactor = onBridge && !isRainy
    ? clamp01(0.35 + windowCrack * 0.45 + Math.min(safeSpeed, 16) * 0.015)
    : clamp01(windowCrack * (0.2 + speedFactor * 0.25));

  let trafficFeel = 'steady';
  if (safeSpeed < 0.8) trafficFeel = 'stopped';
  else if (safeSpeed < 4.5) trafficFeel = 'crawling';
  else if (safeSpeed >= 12.5) trafficFeel = 'gliding';

  const smoothnessBonus = trafficFeel === 'gliding'
    ? 0.08
    : trafficFeel === 'steady'
      ? 0.05
      : trafficFeel === 'crawling'
        ? -0.05
        : -0.08;
  const weatherOffset = safeWeather === 'storm' ? -0.08 : safeWeather === 'rain' ? -0.03 : 0.02;
  const bridgeBonus = onBridge ? 0.07 : 0;
  const comfortScore = clamp01(0.76 + smoothnessBonus + weatherOffset + bridgeBonus + defogLevel * 0.03);

  let atmosphereZh = '车厢平稳安静，街景缓缓掠过车窗。';
  let atmosphereEn = 'The cabin glides smoothly as street scenes drift past the window.';
  if (isRainy && isNight) {
    atmosphereZh = '雨滴顺着车窗划出细密节奏，暖风除雾把车厢烘得干爽踏实。';
    atmosphereEn = 'Raindrops trace a steady rhythm across the glass while warm defogged air keeps the cabin cozy and dry.';
  } else if (isRainy) {
    atmosphereZh = '雨刷有节奏地摆动，空调除雾让前窗透亮，车里清清爽爽。';
    atmosphereEn = 'Wipers sweep in rhythm and AC defog keeps the glass clear and crisp inside.';
  } else if (onBridge) {
    atmosphereZh = '车上江桥视野豁然开朗，半降车窗迎着湘江风，两岸灯火尽收眼底。';
    atmosphereEn = 'The view opens wide across the river bridge as Xiangjiang breeze drifts through the cracked window.';
  } else if (trafficFeel === 'crawling' || trafficFeel === 'stopped') {
    atmosphereZh = '车流缓行不急不躁，空调风柔和，正好听师傅闲聊解闷。';
    atmosphereEn = 'Traffic eases along unhurriedly in soft cabin airflow, leaving room for relaxed driver chatter.';
  }

  return Object.freeze({
    climateMode,
    climateLabelZh,
    climateLabelEn,
    defogLevel: round3(defogLevel),
    windowCrack: round3(windowCrack),
    cabinTempC,
    raindropCadence: round3(raindropCadence),
    wiperCadence,
    bridgeVistaOpenness: round3(bridgeVistaOpenness),
    riverBreezeFactor: round3(riverBreezeFactor),
    trafficFeel,
    comfortScore: round3(comfortScore),
    atmosphereZh,
    atmosphereEn,
  });
}
