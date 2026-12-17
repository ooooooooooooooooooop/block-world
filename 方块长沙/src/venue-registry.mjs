import streetLife from '../data/street-life.json' with { type: 'json' };
import { DEALERSHIP_LAYOUTS } from './dealership-world.mjs';
import { RENTAL_SHOPS } from './rental-shop.mjs';

const point = (x, z) => Object.freeze({ x, y: 0, z });
const anchors = new Map(streetLife.spots.map(spot => [spot.id, spot]));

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
