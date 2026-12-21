import {DELIVERY_CONTRACT_VERSION} from './delivery-contract.mjs';
import {resolvePricingTimeBand} from './economy-catalog.mjs';
import {vehicleSpec} from './vehicle-contract.mjs';

export const DELIVERY_CARGO_TIERS = Object.freeze({
  single: Object.freeze({minCargoSlots:0, cargoWeightKg:0, rewardMultiplier:1}),
  batch: Object.freeze({minCargoSlots:3, cargoWeightKg:80, rewardMultiplier:2}),
  bulk: Object.freeze({minCargoSlots:6, cargoWeightKg:220, rewardMultiplier:4}),
});

const freightTimePremium = new Map([['evening', 8], ['late-night', 15]]);

export function canCarryDelivery(vehicleKind, cargoTier) {
  if (typeof cargoTier !== 'string' || !Object.hasOwn(DELIVERY_CARGO_TIERS, cargoTier)) return false;
  const {minCargoSlots, cargoWeightKg} = DELIVERY_CARGO_TIERS[cargoTier];
  if (minCargoSlots === 0) return true;
  const vehicle = vehicleSpec(vehicleKind);
  return !!vehicle && vehicle.cargoSlots >= minCargoSlots && vehicle.cargoWeightKg >= cargoWeightKg;
}

// Shared by the public route board and the ledger's verified world route.
export function quoteDeliveryRoute(route, {cargoTier = 'single', pricingContext} = {}) {
  if (!route || typeof cargoTier !== 'string' || !Object.hasOwn(DELIVERY_CARGO_TIERS, cargoTier)) return null;
  const {minCargoSlots, cargoWeightKg, rewardMultiplier} = DELIVERY_CARGO_TIERS[cargoTier];
  // Legacy single deliveries keep their fixed tariff. Freight pays a rain
  // premium for slower trips and an evening/night premium for scarce capacity.
  const premium = cargoTier === 'single' ? 0 :
    (freightTimePremium.get(resolvePricingTimeBand(pricingContext ?? {})) ?? 0) +
    (pricingContext?.weather === 'rain' ? 12 : 0);
  const reward = Math.round(route.reward * rewardMultiplier * (1 + premium / 100));
  if (!Number.isSafeInteger(reward) || reward <= 0) return null;
  return {routeId:route.routeId, cargoTier, minCargoSlots, cargoWeightKg, reward};
}

// Pickup and handoff are roadside zones on source graph nodes. Coordinates are
// copied from data/graph.json in world metres, with the source elevation datum.
function route({routeId, name, experience, roadId, chunkKeys, length, reward, auditSpeed, anchors, walkable = false, minRideMs = 20_000}) {
  const [pickup, ...checkpoints] = anchors.map(([id, sourceNodeId, x, y, z, radius]) =>
    Object.freeze({id, sourceNodeId, x, y, z, radius, verticalTolerance:1.25}));
  return Object.freeze({
    routeId, name, experience, version:DELIVERY_CONTRACT_VERSION,
    sourceNodeIds:Object.freeze(anchors.map(anchor => anchor[1])),
    roadIds:Object.freeze([roadId]), chunkKeys:Object.freeze(chunkKeys), length, reward, auditSpeed,
    cargoTier:'single',
    ...(walkable && {walkable:true}),
    pickup, checkpoints:Object.freeze(checkpoints),
    minRideDistance:Math.floor(length * .72), minRideMs,
    verifiedAt:'2026-12-15',
  });
}

export const DELIVERY_ROUTES = Object.freeze([
  route({
    routeId:'fuqing-street', name:'福庆街', experience:'街巷连续弯',
    roadId:'1505242314', chunkKeys:['-4_-1'], length:256.42, reward:61, auditSpeed:4.1,
    anchors:[
      ['pickup', 1957172085, -3321.908619422354, 45.556566896868866, -718.7205205974649, 4],
      ['bend', 1957172359, -3262.1502878266197, 43.11787079146065, -575.5346157808676, 9],
      ['handoff', 13771849543, -3256.917268956206, 43.5636124688038, -477.20480633044656, 4],
    ],
  }),
  route({
    routeId:'yichang-street', name:'怡长街', experience:'老城长直道',
    roadId:'184960657', chunkKeys:['-3_0'], length:369.35, reward:78, auditSpeed:4.6,
    anchors:[
      ['pickup', 8655496247, -2948.972727780592, 63.378158540404456, 541.7424308976474, 4],
      ['mid-street', 1955253530, -2946.846201385156, 63.152390546302264, 341.16874517227495, 9],
      ['handoff', 13772527174, -2951.216850104291, 62.55639626102461, 172.50804747433781, 4],
    ],
  }),
  route({
    routeId:'xuetangpo-road', name:'学堂坡路', experience:'跨块坡道',
    roadId:'321958790', chunkKeys:['-5_0','-5_1'], length:371.98, reward:80, auditSpeed:4.6,
    anchors:[
      ['pickup', 690142088, -5033.154788391911, 37.244046535687716, 852.1879754018532, 4],
      ['chunk-crossing', 3935402117, -5074.254565813149, 37.04589793562406, 1085.453014715516, 9],
      ['handoff', 690142094, -5097.705154122892, 38.50143163424973, 1218.5201672311262, 4],
    ],
  }),
  route({
    routeId:'tongtai-street', name:'通泰街', experience:'湘江东岸老街上坡',
    roadId:'1014345884', chunkKeys:['-4_-2','-3_-2'], length:263.20, reward:62, auditSpeed:4.05,
    anchors:[
      ['pickup', 3924210891, -3294.6753620417594, 40.34110335348238, -1135.0126619760206, 4],
      ['grade', 6115565697, -3222.9026462978204, 43.23830800883608, -1122.7923226581581, 9],
      ['handoff', 9358287329, -3035.7291248976076, 46.0939499636351, -1087.9437845130162, 4],
    ],
  }),
  route({
    routeId:'maojiaqiao-alley', name:'毛家桥巷', experience:'城北住宅窄巷微起伏',
    roadId:'391300065', chunkKeys:['-3_-3'], length:296.95, reward:66, auditSpeed:4.35,
    anchors:[
      ['pickup', 1957100832, -2815.5111472597205, 38.67825207696238, -2564.2586257575713, 4],
      ['rise', 6115565702, -2781.770915104332, 40.416038114769194, -2688.685920538806, 9],
      ['handoff', 14245089565, -2754.33186484649, 39.24126962207427, -2853.4992684611325, 4],
    ],
  }),
  route({
    routeId:'dujiatang-road', name:'杜家塘路', experience:'河西低坡住宅支路',
    roadId:'659237846', chunkKeys:['-5_-1'], length:277.67, reward:64, auditSpeed:4.2,
    anchors:[
      ['pickup', 14122857416, -5071.050076728963, 36.375140454773025, -599.1190922982696, 4],
      ['bend', 11939060948, -4969.065006719333, 36.60771402768051, -510.2631036838451, 9],
      ['handoff', 11939060950, -4853.399610223071, 38.81588142097934, -427.23373727340555, 4],
    ],
  }),
  route({
    routeId:'wuyi-walk-starter', name:'五一广场街口短单', experience:'徒步可接·街口顺路',
    roadId:'wuyi-walk-starter', chunkKeys:['-3_0'], length:135.1, reward:8, auditSpeed:1.5,
    walkable:true, minRideMs:8_000,
    anchors:[
      ['pickup', 3945060379, -2853.4260349200063, 62.420942698546256, 97.48472684064662, 4],
      ['mid-street', 14124364844, -2857.296900938449, 62.08568898319873, 3.1357012624906204, 9],
      ['handoff', 14124364845, -2816.589109948471, 62.13985449638505, 3.4915255194456796, 4],
    ],
  }),
  route({
    routeId:'pozi-walk-starter', name:'坡子街巷口短单', experience:'徒步可接·老街顺路',
    roadId:'pozi-walk-starter', chunkKeys:['-4_0'], length:182.0, reward:10, auditSpeed:1.5,
    walkable:true, minRideMs:10_000,
    anchors:[
      ['pickup', 1955253290, -3171.777815870923, 51.61061900123503, 708.9131145208198, 4],
      ['mid-street', 1955253561, -3094.1057043209216, 51.98897598511019, 723.924450352371, 9],
      ['handoff', 1955253527, -3118.212869904696, 52.66465890110585, 823.9333055141876, 4],
    ],
  }),
]);

export function getDeliveryRoute(routeId) {
  return DELIVERY_ROUTES.find(route => route.routeId === routeId) ?? null;
}

export function quoteDeliveryOffer(routeId, options) {
  return quoteDeliveryRoute(getDeliveryRoute(routeId), options);
}
