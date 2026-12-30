import { evaluateLeaseStatus, housingSpec } from './housing-catalog.mjs';

// Interior furniture is authored in interior-local metres: 1 Changsha Coin = 1 CNY,
// prices are Changsha retail references, and no GPS coordinates are fabricated.
export const FURNITURE_CATALOG_META = Object.freeze({
  interiorSource: 'authored-local',
  priceBasis: 'changsha-retail-1:1',
  priceUnit: 'changsha-coin',
  cnyPerCoin: 1,
  units: 'metres',
});

export const FURNITURE_INTERACTION_TYPES = Object.freeze(['sit', 'toggle', 'play', 'store']);
export const FURNITURE_PLACEMENT_MARGIN = 0.05;

const TAU = Math.PI * 2;
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const own = (record, key) => record && Object.hasOwn(record, key) ? record[key] : undefined;
const normalizeYaw = yaw => {
  const wrapped = yaw % TAU;
  return (wrapped < 0 ? wrapped + TAU : wrapped) || 0;
};

function interaction(type, label, states, defaultValue) {
  return Object.freeze({ type, label, states: Object.freeze(states), defaultValue });
}

function furniture(id, name, category, price, [width, depth, height], palette, interactions, options = {}) {
  return Object.freeze({
    id, name, category, price,
    currency: FURNITURE_CATALOG_META.priceUnit,
    priceBasis: FURNITURE_CATALOG_META.priceBasis,
    dimensions: Object.freeze({ width, depth, height }),
    mountElevation: options.mountElevation ?? 0,
    palette: Object.freeze({ ...palette }),
    interactions: Object.freeze(interactions.map(([type, label, states, defaultValue]) =>
      interaction(type, label, states, defaultValue))),
    interiorSource: FURNITURE_CATALOG_META.interiorSource,
  });
}

// Every entry is a real, purchasable piece at 1:1 Changsha retail prices.
// Dimensions are interior-local metres: width along local x, depth along local z.
export const FURNITURE_CATALOG = Object.freeze({
  'fabric-sofa': furniture('fabric-sofa', '布艺三人沙发', 'seating', 2699, [2.1, 0.9, 0.82],
    { body: 0x8c9a86, accent: 0xe8dcc8 }, [
      ['sit', '坐下休息', ['vacant', 'seated'], 'vacant'],
    ]),
  'beanbag': furniture('beanbag', '懒人豆袋', 'seating', 499, [0.85, 0.85, 0.78],
    { body: 0xc97b5a, accent: 0xac6448 }, [
      ['sit', '陷进去歇一会儿', ['vacant', 'seated'], 'vacant'],
    ]),
  'ergonomic-chair': furniture('ergonomic-chair', '人体工学椅', 'seating', 1299, [0.65, 0.65, 1.15],
    { body: 0x4b5b68, accent: 0x252c33 }, [
      ['sit', '坐下办公 / 起身', ['vacant', 'seated'], 'vacant'],
    ]),
  'solid-wood-coffee-table': furniture('solid-wood-coffee-table', '实木茶几', 'table', 699, [1.1, 0.6, 0.42],
    { body: 0x8a5a3b, accent: 0xf3efe6 }, [
      ['store', '摆开 / 收起茶点', ['cleared', 'tea-display'], 'cleared'],
    ]),
  'dining-table': furniture('dining-table', '餐桌', 'table', 1599, [1.4, 0.8, 0.75],
    { body: 0x9b6b43, accent: 0xc0563c }, [
      ['store', '摆盘 / 收拾餐桌', ['empty', 'served'], 'empty'],
    ]),
  'desk': furniture('desk', '书桌', 'study', 899, [1.2, 0.6, 0.75],
    { body: 0xb08a5e, accent: 0x7d5a3a }, [
      ['store', '开合抽屉收纳', ['closed', 'open'], 'closed'],
    ]),
  'wardrobe': furniture('wardrobe', '衣柜', 'storage', 2199, [1.6, 0.6, 2.0],
    { body: 0x6e5848, accent: 0xd8c7a8 }, [
      ['store', '开合衣柜', ['closed', 'open'], 'closed'],
    ]),
  'nightstand': furniture('nightstand', '床头柜', 'storage', 349, [0.45, 0.4, 0.5],
    { body: 0x8a6a4f, accent: 0xd9c7a7 }, [
      ['store', '开合抽屉', ['closed', 'open'], 'closed'],
    ]),
  'bookshelf': furniture('bookshelf', '书架', 'storage', 599, [0.9, 0.3, 1.9],
    { body: 0x7a5c42, accent: 0xc0563c }, [
      ['store', '陈列 / 收纳书籍', ['sparse', 'filled'], 'sparse'],
    ]),
  'floor-lamp': furniture('floor-lamp', '落地灯', 'lighting', 259, [0.4, 0.4, 1.6],
    { body: 0x3b3b3b, accent: 0xffb45e }, [
      ['toggle', '开关暖光', ['off', 'on'], 'off'],
    ]),
  'oscillating-fan': furniture('oscillating-fan', '摇头风扇', 'appliance', 199, [0.45, 0.45, 1.25],
    { body: 0xd7dde0, accent: 0x4b8fbf }, [
      ['toggle', '开关摇头风', ['off', 'on'], 'off'],
    ]),
  'air-conditioner': furniture('air-conditioner', '壁挂空调', 'appliance', 2599, [0.9, 0.28, 0.3],
    { body: 0xf2f4f5, accent: 0x3d7fb8 }, [
      ['toggle', '开关制冷', ['off', 'cooling'], 'off'],
    ], { mountElevation: 1.6 }),
  'double-door-fridge': furniture('double-door-fridge', '双门冰箱', 'appliance', 3299, [0.7, 0.7, 1.85],
    { body: 0xdfe4e8, accent: 0xfff1c9 }, [
      ['toggle', '开合冰箱门', ['closed', 'open'], 'closed'],
    ]),
  'microwave': furniture('microwave', '微波炉', 'kitchen', 399, [0.5, 0.4, 0.3],
    { body: 0xd9dde0, accent: 0xffa24a }, [
      ['toggle', '加热 / 待机', ['idle', 'heating'], 'idle'],
    ]),
  'washing-machine': furniture('washing-machine', '滚筒洗衣机', 'appliance', 1999, [0.6, 0.6, 0.85],
    { body: 0xe6e9ec, accent: 0x4ea3d1 }, [
      ['toggle', '启动 / 暂停洗涤', ['idle', 'washing'], 'idle'],
    ]),
  'rice-cooker': furniture('rice-cooker', '电饭煲', 'kitchen', 299, [0.32, 0.32, 0.3],
    { body: 0xf0f0ee, accent: 0xff9e3d }, [
      ['toggle', '煮饭 / 保温', ['idle', 'cooking'], 'idle'],
    ]),
  'electric-kettle': furniture('electric-kettle', '电热水壶', 'kitchen', 99, [0.22, 0.22, 0.28],
    { body: 0xe9ecef, accent: 0xff7a3d }, [
      ['toggle', '烧水 / 断电', ['off', 'boiling'], 'off'],
    ]),
  'television': furniture('television', '平板电视', 'media', 2799, [1.45, 0.3, 0.85],
    { body: 0x1e2328, accent: 0x3d7ec2 }, [
      ['play', '开机 / 换台', ['off', 'news', 'variety', 'football'], 'off'],
    ]),
  'projector': furniture('projector', '家用投影仪', 'media', 1899, [0.32, 0.32, 0.14],
    { body: 0x2b3036, accent: 0xffe4a8 }, [
      ['play', '切换投影画面', ['off', 'cinema', 'gaming'], 'off'],
    ]),
  'bluetooth-speaker': furniture('bluetooth-speaker', '蓝牙音箱', 'media', 299, [0.24, 0.24, 0.34],
    { body: 0x32373d, accent: 0xff8a5c }, [
      ['play', '播放 / 切歌', ['paused', 'city-pop', 'folk', 'jazz'], 'paused'],
    ]),
  'tea-set': furniture('tea-set', '茶具套装', 'decor', 268, [0.5, 0.35, 0.22],
    { body: 0x5c3d2a, accent: 0x3f7d6a }, [
      ['store', '摆开 / 收起茶具', ['stowed', 'brewing'], 'stowed'],
    ]),
  'potted-plant': furniture('potted-plant', '绿植盆栽', 'decor', 159, [0.45, 0.45, 1.2],
    { body: 0x3f8a55, accent: 0xf2a65a }, [
      ['store', '收纳 / 搬到 C 位展示', ['corner', 'displayed'], 'corner'],
    ]),
  'wall-painting': furniture('wall-painting', '装饰挂画', 'decor', 199, [1.0, 0.06, 0.7],
    { body: 0x4a3a2c, accent: 0xf0c66a }, [
      ['store', '展示 / 罩上防尘布', ['displayed', 'covered'], 'displayed'],
    ], { mountElevation: 1.2 }),
  'carpet': furniture('carpet', '地毯', 'decor', 299, [1.6, 1.0, 0.02],
    { body: 0xb56a5a, accent: 0xe6c48f }, [
      ['store', '铺开 / 卷起收纳', ['unrolled', 'rolled'], 'unrolled'],
    ]),
  'drying-rack': furniture('drying-rack', '晾衣架', 'storage', 129, [1.4, 0.55, 1.45],
    { body: 0xb9c2c9, accent: 0x6d8fa8 }, [
      ['store', '晾衣 / 收起', ['empty', 'hanging'], 'empty'],
    ]),
  'gaming-console': furniture('gaming-console', '游戏机', 'media', 2499, [0.35, 0.25, 0.15],
    { body: 0x282c31, accent: 0x3ea6ff }, [
      ['play', '开机 / 切换游戏', ['off', 'racing', 'football'], 'off'],
    ]),
});

export function furnitureSpec(furnitureId) {
  return typeof furnitureId === 'string' && Object.hasOwn(FURNITURE_CATALOG, furnitureId)
    ? FURNITURE_CATALOG[furnitureId] : null;
}

export function getFurnitureInteraction(specOrId, type) {
  const spec = typeof specOrId === 'string' ? furnitureSpec(specOrId) : specOrId;
  if (!isPlainObject(spec) || !Array.isArray(spec.interactions) || typeof type !== 'string') return null;
  return spec.interactions.find(entry => entry && entry.type === type) ?? null;
}

export function defaultFurnitureInteractions(specOrId) {
  const spec = typeof specOrId === 'string' ? furnitureSpec(specOrId) : specOrId;
  if (!isPlainObject(spec) || !Array.isArray(spec.interactions)) return null;
  return Object.fromEntries(spec.interactions.map(entry => [entry.type, entry.defaultValue]));
}

function orientedBox({ x, z, width, depth, yaw }) {
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const halfW = width * 0.5, halfD = depth * 0.5;
  const wx = halfW * cos, wz = -halfW * sin;
  const dx = halfD * sin, dz = halfD * cos;
  return {
    corners: [
      [x - wx - dx, z - wz - dz],
      [x + wx - dx, z + wz - dz],
      [x + wx + dx, z + wz + dz],
      [x - wx + dx, z - wz + dz],
    ],
    axes: [[cos, -sin], [sin, cos]],
    aabbHalfX: Math.abs(wx) + Math.abs(dx),
    aabbHalfZ: Math.abs(wz) + Math.abs(dz),
  };
}

function separatedOnAxis(a, b, ax, az) {
  let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
  for (let i = 0; i < 4; i++) {
    const p = a[i][0] * ax + a[i][1] * az;
    if (p < minA) minA = p;
    if (p > maxA) maxA = p;
  }
  for (let i = 0; i < 4; i++) {
    const p = b[i][0] * ax + b[i][1] * az;
    if (p < minB) minB = p;
    if (p > maxB) maxB = p;
  }
  return maxA <= minB + 1e-9 || maxB <= minA + 1e-9;
}

function boxesOverlap(a, b) {
  const a0 = a.axes[0], a1 = a.axes[1], b0 = b.axes[0], b1 = b.axes[1];
  if (separatedOnAxis(a.corners, b.corners, a0[0], a0[1])) return false;
  if (separatedOnAxis(a.corners, b.corners, a1[0], a1[1])) return false;
  if (separatedOnAxis(a.corners, b.corners, b0[0], b0[1])) return false;
  if (separatedOnAxis(a.corners, b.corners, b1[0], b1[1])) return false;
  return true;
}

// Pure placement check in slot-local metres: origin is the bay centre, width spans
// local x, length spans local z, and footprints keep a wall margin.
export function validateFurniturePlacement(input = {}) {
  if (!isPlainObject(input)) return { ok: false, code: 'invalid-input', error: 'invalid-input' };
  const {
    homeId, slotId, furnitureId, x, z, yaw = 0, placements = [], ignoreInstanceId = null,
  } = input;
  const home = housingSpec(homeId);
  if (!home) return { ok: false, code: 'unknown-home', error: 'unknown-home' };
  const slot = home.slots.find(candidate => candidate.id === slotId);
  if (!slot) return { ok: false, code: 'unknown-slot', error: 'unknown-slot' };
  const spec = furnitureSpec(furnitureId);
  if (!spec) return { ok: false, code: 'unknown-furniture', error: 'unknown-furniture' };
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(yaw)) {
    return { ok: false, code: 'invalid-pose', error: 'invalid-pose' };
  }
  if ((spec.mountElevation ?? 0) + spec.dimensions.height > slot.height + 1e-9) {
    return { ok: false, code: 'too-tall', error: 'too-tall' };
  }
  const box = orientedBox({ x, z, width: spec.dimensions.width, depth: spec.dimensions.depth, yaw });
  const halfW = slot.width / 2 - FURNITURE_PLACEMENT_MARGIN;
  const halfL = slot.length / 2 - FURNITURE_PLACEMENT_MARGIN;
  for (let i = 0; i < 4; i++) {
    const corner = box.corners[i];
    if (Math.abs(corner[0]) > halfW + 1e-9 || Math.abs(corner[1]) > halfL + 1e-9) {
      return { ok: false, code: 'out-of-bounds', error: 'out-of-bounds' };
    }
  }
  if (Array.isArray(placements)) {
    for (let i = 0; i < placements.length; i++) {
      const other = placements[i];
      if (!isPlainObject(other) || (ignoreInstanceId !== null && other.instanceId === ignoreInstanceId)) continue;
      if (other.slotId !== undefined && other.slotId !== slotId) continue;
      const otherSpec = furnitureSpec(other.furnitureId);
      if (!otherSpec || !Number.isFinite(other.x) || !Number.isFinite(other.z) || !Number.isFinite(other.yaw)) continue;
      const ow = otherSpec.dimensions.width, od = otherSpec.dimensions.depth;
      let otherHalfX, otherHalfZ;
      if (other.yaw === 0) {
        otherHalfX = ow * 0.5;
        otherHalfZ = od * 0.5;
      } else {
        const oc = Math.abs(Math.cos(other.yaw)), os = Math.abs(Math.sin(other.yaw));
        otherHalfX = (oc * ow + os * od) * 0.5;
        otherHalfZ = (os * ow + oc * od) * 0.5;
      }
      if (Math.abs(x - other.x) > box.aabbHalfX + otherHalfX + 1e-6 ||
          Math.abs(z - other.z) > box.aabbHalfZ + otherHalfZ + 1e-6) continue;
      const otherBox = orientedBox({
        x: other.x, z: other.z, width: ow, depth: od, yaw: other.yaw,
      });
      if (boxesOverlap(box, otherBox)) {
        return { ok: false, code: 'overlap', error: 'overlap', conflictId: other.instanceId ?? null };
      }
    }
  }
  return { ok: true, code: 'ok', corners: box.corners };
}

export function createFurnitureLedger(initial = {}) {
  const source = isPlainObject(initial) ? initial : {};
  const {
    balance = 0, housingOwnership = {}, housingLeases = {}, nowMs, lastSeenMs, ...rest
  } = source;
  const ledger = {
    ...rest,
    balance,
    housingOwnership: isPlainObject(housingOwnership) ? { ...housingOwnership } : {},
    housingLeases: isPlainObject(housingLeases) ? { ...housingLeases } : {},
    furnitureOwned: {},
    furniturePlacements: {},
    furnitureOperations: {},
  };
  if (nowMs !== undefined) ledger.nowMs = nowMs;
  if (lastSeenMs !== undefined) ledger.lastSeenMs = lastSeenMs;
  return ledger;
}

function hasHomeAccess(state, homeId) {
  if (own(state.housingOwnership, homeId) === true) return true;
  const lease = own(state.housingLeases, homeId);
  const observed = evaluateLeaseStatus(lease?.homeId === homeId ? lease : null, state.nowMs, state.lastSeenMs);
  return observed.canOccupy;
}

function validateLedgerBase(state) {
  if (!isPlainObject(state)) return false;
  if (!Number.isSafeInteger(state.balance) || state.balance < 0) return false;
  if (state.housingOwnership !== undefined && !isPlainObject(state.housingOwnership)) return false;
  if (state.housingLeases !== undefined && !isPlainObject(state.housingLeases)) return false;
  if (state.furnitureOwned !== undefined && !isPlainObject(state.furnitureOwned)) return false;
  if (state.furniturePlacements !== undefined && !isPlainObject(state.furniturePlacements)) return false;
  if (state.furnitureOperations !== undefined && !isPlainObject(state.furnitureOperations)) return false;
  return true;
}

function validatePlacementRecord(record, spec) {
  if (!isPlainObject(record) || !spec) return false;
  if (!Number.isFinite(record.x) || !Number.isFinite(record.z) || !Number.isFinite(record.yaw)) return false;
  if (!isPlainObject(record.interactions)) return false;
  if (Object.keys(record.interactions).length !== spec.interactions.length) return false;
  for (let i = 0; i < spec.interactions.length; i++) {
    const entry = spec.interactions[i];
    if (!Object.hasOwn(record.interactions, entry.type) ||
        !entry.states.includes(record.interactions[entry.type])) return false;
  }
  return true;
}

export function validateFurnitureLedger(state) {
  if (!validateLedgerBase(state)) return false;
  const owned = state.furnitureOwned ?? {};
  const placements = state.furniturePlacements ?? {};
  const operations = state.furnitureOperations ?? {};
  const ownedCounts = new Map();
  for (const [id, count] of Object.entries(owned)) {
    if (!furnitureSpec(id) || !Number.isSafeInteger(count) || count <= 0) return false;
    ownedCounts.set(id, count);
  }
  for (const [operationId, record] of Object.entries(operations)) {
    if (!isId(operationId) || !isPlainObject(record)) return false;
  }
  const placedCounts = new Map();
  const seenInstances = new Set();
  for (const [homeId, homePlacements] of Object.entries(placements)) {
    const home = housingSpec(homeId);
    if (!home || !isPlainObject(homePlacements)) return false;
    const priorBySlot = new Map();
    for (const [instanceId, record] of Object.entries(homePlacements)) {
      if (!isId(instanceId) || seenInstances.has(instanceId) || !isPlainObject(record)) return false;
      const spec = furnitureSpec(record.furnitureId);
      const slot = home.slots.find(candidate => candidate.id === record.slotId);
      if (!spec || !slot || !validatePlacementRecord(record, spec)) return false;
      let prior = priorBySlot.get(record.slotId);
      if (!prior) {
        prior = [];
        priorBySlot.set(record.slotId, prior);
      }
      const check = validateFurniturePlacement({
        homeId, slotId: record.slotId, furnitureId: record.furnitureId,
        x: record.x, z: record.z, yaw: record.yaw, placements: prior,
      });
      if (!check.ok) return false;
      prior.push({
        slotId: record.slotId, furnitureId: record.furnitureId,
        x: record.x, z: record.z, yaw: record.yaw,
      });
      seenInstances.add(instanceId);
      placedCounts.set(record.furnitureId, (placedCounts.get(record.furnitureId) ?? 0) + 1);
    }
  }
  for (const [id, count] of placedCounts) {
    if ((ownedCounts.get(id) ?? 0) < count) return false;
  }
  return true;
}

const fail = (snapshot, code, extra = {}) => ({ ok: false, code, error: code, snapshot, ...extra });
const succeed = (snapshot, details = {}) => ({ ok: true, code: 'ok', snapshot, ...details });

function operationBlocked(state, operationId) {
  if (!isId(operationId)) return 'invalid-operation';
  const operations = state.furnitureOperations ?? {};
  if (Object.hasOwn(operations, operationId)) return 'duplicate-operation';
  return null;
}

export function buyFurniture(state, input = {}) {
  if (!validateLedgerBase(state)) return fail(state, 'invalid-ledger');
  if (!isPlainObject(input)) return fail(state, 'invalid-input');
  const { furnitureId, operationId } = input;
  const blocked = operationBlocked(state, operationId);
  if (blocked) return fail(state, blocked);
  const spec = furnitureSpec(furnitureId);
  if (!spec) return fail(state, 'unknown-furniture');
  const owned = state.furnitureOwned ?? {};
  const currentOwned = own(owned, furnitureId);
  if (currentOwned !== undefined && (!Number.isSafeInteger(currentOwned) || currentOwned <= 0)) {
    return fail(state, 'invalid-ledger');
  }
  if (state.balance < spec.price) return fail(state, 'insufficient-balance');
  const nextOwned = { ...owned, [furnitureId]: (currentOwned ?? 0) + 1 };
  const next = {
    ...state,
    balance: state.balance - spec.price,
    furnitureOwned: nextOwned,
    furniturePlacements: state.furniturePlacements ? { ...state.furniturePlacements } : {},
    furnitureOperations: { ...(state.furnitureOperations ?? {}), [operationId]: { action: 'buy', furnitureId } },
  };
  return succeed(next, {
    furnitureId, price: spec.price, owned: nextOwned[furnitureId], remainingBalance: next.balance,
  });
}

export function placeFurniture(state, input = {}) {
  if (!validateLedgerBase(state)) return fail(state, 'invalid-ledger');
  if (!isPlainObject(input)) return fail(state, 'invalid-input');
  const {
    homeId, slotId, furnitureId, instanceId, x, z, yaw = 0, operationId,
  } = input;
  const blocked = operationBlocked(state, operationId);
  if (blocked) return fail(state, blocked);
  const home = housingSpec(homeId);
  if (!home) return fail(state, 'unknown-home');
  if (!hasHomeAccess(state, homeId)) return fail(state, 'home-access-required');
  if (!home.slots.some(slot => slot.id === slotId)) return fail(state, 'unknown-slot');
  const spec = furnitureSpec(furnitureId);
  if (!spec) return fail(state, 'unknown-furniture');
  if (!isId(instanceId)) return fail(state, 'invalid-instance');
  const ownedCount = own(state.furnitureOwned, furnitureId);
  if (ownedCount !== undefined && (!Number.isSafeInteger(ownedCount) || ownedCount <= 0)) {
    return fail(state, 'invalid-ledger');
  }
  const placements = state.furniturePlacements ?? {};
  let placedOfKind = 0;
  const slotPlacements = [];
  for (const hId in placements) {
    if (!Object.hasOwn(placements, hId)) continue;
    const hp = placements[hId];
    if (!isPlainObject(hp)) return fail(state, 'invalid-ledger');
    if (Object.hasOwn(hp, instanceId)) return fail(state, 'instance-exists');
    const isTargetHome = hId === homeId;
    for (const id in hp) {
      if (!Object.hasOwn(hp, id)) continue;
      const rec = hp[id];
      if (!isPlainObject(rec)) return fail(state, 'invalid-ledger');
      if (rec.furnitureId === furnitureId) placedOfKind++;
      if (isTargetHome && rec.slotId === slotId) slotPlacements.push({ instanceId: id, ...rec });
    }
  }
  if ((ownedCount ?? 0) <= placedOfKind) {
    return fail(state, 'furniture-not-owned');
  }
  const check = validateFurniturePlacement({
    homeId, slotId, furnitureId, x, z, yaw,
    placements: slotPlacements,
  });
  if (!check.ok) return fail(state, check.code, check.conflictId !== undefined ? { conflictId: check.conflictId } : {});
  const record = {
    furnitureId, slotId, x, z, yaw: normalizeYaw(yaw),
    interactions: defaultFurnitureInteractions(spec),
  };
  const next = {
    ...state,
    furnitureOwned: { ...(state.furnitureOwned ?? {}) },
    furniturePlacements: {
      ...placements,
      [homeId]: { ...(placements[homeId] ?? {}), [instanceId]: record },
    },
    furnitureOperations: {
      ...(state.furnitureOperations ?? {}),
      [operationId]: { action: 'place', homeId, instanceId, furnitureId },
    },
  };
  return succeed(next, { instanceId, placement: record });
}

export function moveFurniture(state, input = {}) {
  if (!validateLedgerBase(state)) return fail(state, 'invalid-ledger');
  if (!isPlainObject(input)) return fail(state, 'invalid-input');
  const {
    homeId, instanceId, slotId, x, z, yaw = 0, operationId,
  } = input;
  const blocked = operationBlocked(state, operationId);
  if (blocked) return fail(state, blocked);
  const home = housingSpec(homeId);
  if (!home) return fail(state, 'unknown-home');
  if (!hasHomeAccess(state, homeId)) return fail(state, 'home-access-required');
  const placements = state.furniturePlacements ?? {};
  const rawHomePlacements = own(placements, homeId);
  if (rawHomePlacements !== undefined && !isPlainObject(rawHomePlacements)) {
    return fail(state, 'invalid-ledger');
  }
  const homePlacements = rawHomePlacements ?? {};
  if (!isId(instanceId) || !Object.hasOwn(homePlacements, instanceId)) {
    return fail(state, 'unknown-instance');
  }
  const record = homePlacements[instanceId];
  const spec = furnitureSpec(record?.furnitureId);
  if (!validatePlacementRecord(record, spec)) return fail(state, 'invalid-ledger');
  const targetSlotId = slotId ?? record.slotId;
  if (!home.slots.some(slot => slot.id === targetSlotId)) return fail(state, 'unknown-slot');
  const others = [];
  for (const otherId in homePlacements) {
    if (!Object.hasOwn(homePlacements, otherId) || otherId === instanceId) continue;
    const other = homePlacements[otherId];
    if (other?.slotId === targetSlotId) others.push({ instanceId: otherId, ...other });
  }
  const check = validateFurniturePlacement({
    homeId, slotId: targetSlotId, furnitureId: record.furnitureId, x, z, yaw, placements: others,
  });
  if (!check.ok) return fail(state, check.code, check.conflictId !== undefined ? { conflictId: check.conflictId } : {});
  const moved = { ...record, slotId: targetSlotId, x, z, yaw: normalizeYaw(yaw) };
  const next = {
    ...state,
    furnitureOwned: { ...(state.furnitureOwned ?? {}) },
    furniturePlacements: { ...placements, [homeId]: { ...homePlacements, [instanceId]: moved } },
    furnitureOperations: {
      ...(state.furnitureOperations ?? {}),
      [operationId]: { action: 'move', homeId, instanceId, slotId: targetSlotId },
    },
  };
  return succeed(next, { instanceId, placement: moved });
}

export function interactWithFurniture(state, input = {}) {
  if (!validateLedgerBase(state)) return fail(state, 'invalid-ledger');
  if (!isPlainObject(input)) return fail(state, 'invalid-input');
  const {
    homeId, instanceId, type, value, operationId,
  } = input;
  const blocked = operationBlocked(state, operationId);
  if (blocked) return fail(state, blocked);
  const home = housingSpec(homeId);
  if (!home) return fail(state, 'unknown-home');
  if (!hasHomeAccess(state, homeId)) return fail(state, 'home-access-required');
  const placements = state.furniturePlacements ?? {};
  const rawHomePlacements = own(placements, homeId);
  if (rawHomePlacements !== undefined && !isPlainObject(rawHomePlacements)) {
    return fail(state, 'invalid-ledger');
  }
  const homePlacements = rawHomePlacements ?? {};
  if (!isId(instanceId) || !Object.hasOwn(homePlacements, instanceId)) {
    return fail(state, 'unknown-instance');
  }
  const record = homePlacements[instanceId];
  const spec = furnitureSpec(record?.furnitureId);
  if (!validatePlacementRecord(record, spec)) return fail(state, 'invalid-ledger');
  const entry = getFurnitureInteraction(spec, type);
  if (!entry) return fail(state, 'unknown-interaction');
  const current = record.interactions[entry.type];
  let nextValue = value;
  if (value === undefined) {
    nextValue = entry.states[(entry.states.indexOf(current) + 1) % entry.states.length];
  } else if (!entry.states.includes(value)) {
    return fail(state, 'invalid-state');
  }
  const updated = {
    ...record,
    interactions: { ...record.interactions, [entry.type]: nextValue },
  };
  const next = {
    ...state,
    furnitureOwned: { ...(state.furnitureOwned ?? {}) },
    furniturePlacements: { ...placements, [homeId]: { ...homePlacements, [instanceId]: updated } },
    furnitureOperations: {
      ...(state.furnitureOperations ?? {}),
      [operationId]: { action: 'interact', homeId, instanceId, type: entry.type, value: nextValue },
    },
  };
  return succeed(next, {
    instanceId, placement: updated, interaction: { type: entry.type, value: nextValue },
  });
}
