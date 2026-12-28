import streetLife from '../data/street-life.json' with { type: 'json' };
import { DEALERSHIP_LAYOUTS } from './dealership-world.mjs';
import { RENTAL_SHOPS } from './rental-shop.mjs';
import {
  classifyRetail,
  COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE,
} from './world/retail-classifier.mjs';

export const CHANGSHA_INTERIOR_PROVENANCE = 'changsha-typology-blueprint';

let cachedBuildChangshaRoomLayout = null;
let interiorsLoadPromise = null;

export function isChangshaBuildingInteriorsLoaded() {
  return typeof cachedBuildChangshaRoomLayout === 'function';
}

export function ensureChangshaBuildingInteriors() {
  if (typeof cachedBuildChangshaRoomLayout === 'function') {
    return Promise.resolve(cachedBuildChangshaRoomLayout);
  }
  if (!interiorsLoadPromise) {
    interiorsLoadPromise = import('./changsha-building-interiors.mjs')
      .then(mod => {
        cachedBuildChangshaRoomLayout = mod.buildChangshaRoomLayout;
        return cachedBuildChangshaRoomLayout;
      })
      .catch(error => {
        interiorsLoadPromise = null;
        throw error;
      });
  }
  return interiorsLoadPromise;
}

const point = (x, z) => Object.freeze({ x, y: 0, z });
const roundM = value => Math.round(value * 1000) / 1000;
const anchors = new Map(streetLife.spots.map(spot => [spot.id, spot]));

const MEDICAL_TAG_VALUES = new Set(['hospital', 'clinic', 'doctors', 'healthcare', 'medical']);
const MEDICAL_NAME_RE = /(?:医院|门诊部?|急诊|卫生院|卫生服务中心|诊所|保健院|中医院|口腔医院|眼科医院|骨科医院|妇幼)/;
const MEDICAL_NEG_RE = /(?:医院|诊所|门诊|卫生院)(?:路|街|巷|道|桥|站|口|门(?!诊)|旁|边|对面|附近|隔壁|楼下|北|南|东|西|中|公寓|小区|宿舍|便利店|超市|奶茶|茶饮|餐饮|饭店|小吃|米粉|咖啡|宾馆|酒店|网吧|停车场|药店)/;

export function isMedicalBuilding({ building = '', amenity = '', name = '' } = {}) {
  const b = typeof building === 'string' ? building.trim().toLowerCase() : '';
  const a = typeof amenity === 'string' ? amenity.trim().toLowerCase() : '';
  if (MEDICAL_TAG_VALUES.has(b) || MEDICAL_TAG_VALUES.has(a)) return true;
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n) return false;
  if (MEDICAL_NEG_RE.test(n)) return false;
  return MEDICAL_NAME_RE.test(n);
}

const ARCHETYPE_VENUE_KIND = Object.freeze({
  'changsha-old-walkup-2br': 'residential',
  'changsha-modern-highrise-3br': 'residential',
  'changsha-riverview-flat': 'residential',
  'shop-milktea-bar': 'tea',
  'shop-noodle-house': 'noodles',
  'shop-convenience-mart': 'convenience',
  'shop-street-barber': 'barber',
  'office-tower-lobby': 'office',
  'hospital-lobby': 'hospital',
  [COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE]: COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE,
});

function venue(id, kind, name, anchorId, offsetX, offsetZ, {
  width, depth, serviceId, stationId, pickup = false, rentalShop,
}) {
  const anchor = anchors.get(anchorId);
  const { yaw } = anchor;
  // Outdoor locations are local offsets in world metres. The world supplies ground Y.
  function outdoor(x, z) {
    return Object.freeze({
      x: (rentalShop?.x ?? anchor.x) + x * Math.cos(yaw) + z * Math.sin(yaw),
      z: (rentalShop?.z ?? anchor.z) - x * Math.sin(yaw) + z * Math.cos(yaw),
    });
  }
  const counterZ = -depth / 2 + 1.7;
  const stations = [Object.freeze({
    id: stationId, position: point(-1.25, counterZ + 1.15), radius: 0.85,
  })];
  if (pickup) stations.push(Object.freeze({
    id: 'pickup', position: point(1.25, counterZ + 1.15), radius: 0.85,
  }));
  const layout = rentalShop && DEALERSHIP_LAYOUTS[rentalShop.id];
  return Object.freeze({
    id, kind, name, anchorId, serviceId, district: anchor.district,
    surface: anchor.surface, estimated: true, interiorSource: 'authored-local',
    portalId: `venue:${id}`,
    door: Object.freeze({ ...outdoor(offsetX, offsetZ), yaw }),
    outdoorReturnPoints: Object.freeze([
      outdoor(offsetX, offsetZ + 1.25),
      outdoor(offsetX - 1.25, offsetZ + 1.35),
      outdoor(offsetX + 1.25, offsetZ + 1.35),
      outdoor(offsetX, offsetZ + 2.3),
    ]),
    interior: Object.freeze({
      width, depth, height: kind === 'dealership' ? 4.4 : 3.3,
      counterZ, entrance: point(0, depth / 2 - 0.95),
    }),
    stations: Object.freeze(stations),
    clerk: Object.freeze({ position: point(0, counterZ - 0.85), yaw: 0 }),
    ...(layout && {
      deliveryBay: layout.deliveryBay,
      displayKinds: Object.freeze(layout.slots.slice(0, 2).map(slot => slot.kind)),
    }),
  });
}

export const VENUES = Object.freeze([
  venue('wuyi-fashion', 'fashion', '五一潮服馆', 'wuyi-tea', -3.25, 0.55, {
    width: 8, depth: 8, serviceId: 'wuyi-fashion', stationId: 'fitting-mirror',
  }),
  venue('xingcheng-barber', 'barber', '星城理发铺', 'taiping-noodles', 3, 0.5, {
    width: 7, depth: 7.8, serviceId: 'xingcheng-barber', stationId: 'barber-chair',
  }),
  venue('youlan-tea', 'tea', '幽兰茶局', 'wuyi-tea', 3.25, 0.55, {
    width: 7, depth: 7, serviceId: 'youlan', stationId: 'order', pickup: true,
  }),
  venue('pozi-noodles', 'noodles', '坡子街米粉铺', 'pozi-tofu', -2.9, 0.55, {
    width: 7.4, depth: 8.4, serviceId: 'pozi-noodles', stationId: 'order', pickup: true,
  }),
  ...RENTAL_SHOPS.map(shop => venue(
    shop.id.replace(/-rental$/, '-dealership'), 'dealership', shop.name, shop.anchorId,
    DEALERSHIP_LAYOUTS[shop.id].slots.at(-1).width + 3, 0.65,
    { width: 11, depth: 13.6, serviceId: shop.id, stationId: 'sales', rentalShop: shop },
  )),
]);

export const VENUE_REGISTRY = Object.freeze(Object.fromEntries(VENUES.map(entry => [entry.id, entry])));

export function getVenue(venueId) {
  return Object.hasOwn(VENUE_REGISTRY, venueId) ? VENUE_REGISTRY[venueId] : null;
}

export function createOsmBuildingVenueSpec({
  id,
  venueId: explicitVenueId,
  displayName: explicitDisplayName,
  kind: explicitKind,
  buildingName = '',
  communityName = '',
  archetypeId,
  tags = null,
  footprintWidthM,
  footprintDepthM,
  floorNumber,
  doorWorld,
  roomLayout: providedRoomLayout = null,
  buildRoomLayout = null,
} = {}) {
  let effectiveArchetypeId = archetypeId;
  let retailInfo = null;
  if (tags && typeof tags === 'object') {
    retailInfo = classifyRetail({ name: buildingName, tags });
    // Explicit OSM retail format protects against stale/convenience archetype overrides.
    if (retailInfo.explicitShopTag && (retailInfo.retailClass === 'mall' || retailInfo.retailClass === 'department_store')) {
      effectiveArchetypeId = COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE;
    } else if (retailInfo.explicitShopTag && retailInfo.retailClass === 'convenience' && archetypeId === COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE) {
      effectiveArchetypeId = 'shop-convenience-mart';
    }
  }

  let roomLayout = providedRoomLayout;
  if (!roomLayout) {
    const builder = typeof buildRoomLayout === 'function'
      ? buildRoomLayout
      : cachedBuildChangshaRoomLayout;
    if (typeof builder !== 'function') {
      void ensureChangshaBuildingInteriors().catch(() => {});
      return null;
    }
    roomLayout = builder({
      archetypeId: effectiveArchetypeId,
      footprintWidthM,
      footprintDepthM,
      floorNumber,
      buildingName,
      communityName,
    });
  }

  const rawId = typeof id === 'string' && id.trim()
    ? id.trim()
    : (typeof explicitVenueId === 'string' && explicitVenueId.trim() ? explicitVenueId.trim() : '');
  const venueId = rawId || `osm-${roomLayout.archetypeId}`;
  const isPublicEntry = roomLayout.archetypeId === COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE;
  const defaultKind = isPublicEntry
    ? (retailInfo && (retailInfo.retailClass === 'mall' || retailInfo.retailClass === 'department_store')
        ? retailInfo.kind
        : ARCHETYPE_VENUE_KIND[roomLayout.archetypeId])
    : (ARCHETYPE_VENUE_KIND[roomLayout.archetypeId] ?? roomLayout.category ?? 'residential');
  let kind = explicitKind ?? defaultKind;
  if (isPublicEntry && kind === 'convenience') kind = defaultKind;
  const displayName = explicitDisplayName || roomLayout.buildingName || roomLayout.communityName || roomLayout.nameZh;

  const doorX = Number.isFinite(doorWorld?.x) ? doorWorld.x : 0;
  const doorZ = Number.isFinite(doorWorld?.z) ? doorWorld.z : 0;
  const doorYaw = Number.isFinite(doorWorld?.yaw) ? doorWorld.yaw : 0;
  const door = Object.freeze({ x: doorX, z: doorZ, yaw: doorYaw });
  const normalizedDoorWorld = Object.freeze(
    Number.isFinite(doorWorld?.y)
      ? { x: doorX, y: doorWorld.y, z: doorZ, yaw: doorYaw }
      : { x: doorX, z: doorZ, yaw: doorYaw },
  );

  function outdoor(localX, localZ) {
    return Object.freeze({
      x: doorX + localX * Math.cos(doorYaw) + localZ * Math.sin(doorYaw),
      z: doorZ - localX * Math.sin(doorYaw) + localZ * Math.cos(doorYaw),
    });
  }

  const width = roomLayout.footprint.widthM;
  const depth = roomLayout.footprint.depthM;
  const height = Math.max(...roomLayout.rooms.map(room => room.floorHeightM));
  const halfW = width / 2;
  const halfD = depth / 2;

  const entry = roomLayout.entryPoint;
  const entryRoom = roomLayout.rooms.find(room => room.id === entry.roomId) ?? roomLayout.rooms[0];
  const entrySpan = entry.edge === 'north' || entry.edge === 'south'
    ? entryRoom.bounds.depth
    : entryRoom.bounds.width;
  const inset = Math.min(0.85, Math.max(entrySpan >= 1.1 ? 0.55 : 0.42, entrySpan * 0.38));

  let ex = entry.x;
  let ez = entry.z;
  if (entry.edge === 'north') ez += inset;
  else if (entry.edge === 'south') ez -= inset;
  else if (entry.edge === 'west') ex += inset;
  else if (entry.edge === 'east') ex -= inset;

  const entrance = point(roundM(ex - halfW), roundM(ez - halfD));

  return Object.freeze({
    id: venueId,
    kind,
    category: roomLayout.category,
    archetypeId: roomLayout.archetypeId,
    name: displayName,
    buildingName: roomLayout.buildingName,
    communityName: roomLayout.communityName,
    floorNumber: roomLayout.floorNumber,
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    interiorSource: CHANGSHA_INTERIOR_PROVENANCE,
    estimated: true,
    portalId: `venue:${venueId}`,
    door,
    doorWorld: normalizedDoorWorld,
    outdoorReturnPoints: Object.freeze([
      outdoor(0, 1.25),
      outdoor(-1.25, 1.35),
      outdoor(1.25, 1.35),
      outdoor(0, 2.3),
    ]),
    interior: Object.freeze({
      width,
      depth,
      height,
      entrance,
    }),
    roomLayout,
    fidelityNote: roomLayout.fidelityNote ?? null,
    isReasonableSimplification: roomLayout.isReasonableSimplification === true,
    retailClass: retailInfo?.retailClass ?? (isPublicEntry ? 'retail' : null),
    stations: Object.freeze([]),
    clerk: null,
  });
}
