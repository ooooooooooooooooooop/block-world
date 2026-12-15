import {DELIVERY_CONTRACT_VERSION} from './delivery-contract.mjs';

// Pickup and handoff are roadside zones on source graph nodes. Coordinates are
// copied from data/graph.json in world metres, with the source elevation datum.
function route({routeId, name, experience, roadId, chunkKeys, length, reward, auditSpeed, anchors}) {
  const [pickup, ...checkpoints] = anchors.map(([id, sourceNodeId, x, y, z, radius]) =>
    Object.freeze({id, sourceNodeId, x, y, z, radius, verticalTolerance:1.25}));
  return Object.freeze({
    routeId, name, experience, version:DELIVERY_CONTRACT_VERSION,
    sourceNodeIds:Object.freeze(anchors.map(anchor => anchor[1])),
    roadIds:Object.freeze([roadId]), chunkKeys:Object.freeze(chunkKeys), length, reward, auditSpeed,
    pickup, checkpoints:Object.freeze(checkpoints),
    minRideDistance:Math.floor(length * .72), minRideMs:20_000,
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
]);

export function getDeliveryRoute(routeId) {
  return DELIVERY_ROUTES.find(route => route.routeId === routeId) ?? null;
}
