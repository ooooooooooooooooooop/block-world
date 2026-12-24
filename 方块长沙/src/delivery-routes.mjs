import {DELIVERY_CONTRACT_VERSION} from './delivery-contract.mjs';
import {resolvePricingTimeBand} from './economy-catalog.mjs';
import {vehicleSpec} from './vehicle-contract.mjs';

export const DELIVERY_CARGO_TIERS = Object.freeze({
  single: Object.freeze({minCargoSlots:0, cargoWeightKg:0, rewardMultiplier:1}),
  batch: Object.freeze({minCargoSlots:3, cargoWeightKg:80, rewardMultiplier:2}),
  bulk: Object.freeze({minCargoSlots:6, cargoWeightKg:220, rewardMultiplier:4}),
});

const freightTimePremium = new Map([['evening', 8], ['late-night', 15]]);

export const DELIVERY_PRICING_EVIDENCE_POLICY = Object.freeze({
  city: '长沙',
  sourceDate: '2026-12-23',
  effectiveRange: '2026-12-15~2026-12-31',
  excludesConsumerFreightRate: true,
  legacyContractPreserved: true,
  freightPremiums: Object.freeze({
    eveningPct: 8,
    lateNightPct: 15,
    rainPct: 12,
    appliesToTiers: Object.freeze(['batch', 'bulk']),
  }),
});

export function canCarryDelivery(vehicleKind, cargoTier) {
  if (typeof cargoTier !== 'string' || !Object.hasOwn(DELIVERY_CARGO_TIERS, cargoTier)) return false;
  const {minCargoSlots, cargoWeightKg} = DELIVERY_CARGO_TIERS[cargoTier];
  if (minCargoSlots === 0) return true;
  const vehicle = vehicleSpec(vehicleKind);
  return !!vehicle && vehicle.cargoSlots >= minCargoSlots && vehicle.cargoWeightKg >= cargoWeightKg;
}

function buildPricingMeta({length, reward, walkable, experience}) {
  const roundedMeters = Math.round(length);
  if (walkable) {
    const pricingEvidence = Object.freeze({
      sourceDate: DELIVERY_PRICING_EVIDENCE_POLICY.sourceDate,
      effectiveRange: DELIVERY_PRICING_EVIDENCE_POLICY.effectiveRange,
      city: DELIVERY_PRICING_EVIDENCE_POLICY.city,
      distanceMeters: roundedMeters,
      cargoWeightKg: 0,
      expressTier: 'standard-short',
      riderIncomeRangeCny: Object.freeze([4, 12]),
      excludesConsumerFreightRate: true,
      evidenceStatus: 'verified-1to1',
      claimsOneToOne: true,
      legacyContractPreserved: true,
      auditNote: `长沙同城近距零工具短单（${roundedMeters}m），按骑手实得收入区间 4–12 元核定，未以消费者端运费替代骑手收入。`,
    });
    return Object.freeze({
      deliveryMode: 'foot-or-bike',
      deliveryModeLabel: '步行/骑行均可',
      cargoCategory: '街口轻食即时单',
      pricingStatus: 'verified-1to1',
      pricingBasis: `零工具门槛短距顺路单（约 ${roundedMeters} 米，${experience}），按 1:1 长沙同城近距跑腿费定价 ${reward} 元。`,
      tariffNote: '1:1 现实长沙近距跑腿价（4–12 元档）',
      pricingEvidence,
    });
  }
  const pricingEvidence = Object.freeze({
    sourceDate: DELIVERY_PRICING_EVIDENCE_POLICY.sourceDate,
    effectiveRange: DELIVERY_PRICING_EVIDENCE_POLICY.effectiveRange,
    city: DELIVERY_PRICING_EVIDENCE_POLICY.city,
    distanceMeters: roundedMeters,
    cargoWeightKg: 0,
    expressTier: 'short-vehicle-single',
    riderIncomeRangeCny: Object.freeze([8, 15]),
    consumerPaymentNote: '客户侧同城跑腿起步价含平台抽佣，本表仅计骑手实得基础到账，不混用客户支付价。',
    feeBreakdown: Object.freeze({
      basePayoutCny: reward,
      distanceMeters: roundedMeters,
      cargoMultiplier: 1,
      legacyInflatedTierRemoved: true,
    }),
    excludesConsumerFreightRate: true,
    evidenceStatus: 'pending-external-rider-income-audit',
    claimsOneToOne: false,
    legacyContractPreserved: true,
    auditNote: `载具短途单件参考基础价 ${reward} 元（${roundedMeters}m），已取消无依据的 61–80 元固定高价档及重复倍率叠加；多件/大宗按载具档位计价，外部同期长沙骑手实测收入凭据待补充核验（pending-tariff-review），旧已接单保留锁定金额且不重付。`,
  });
  return Object.freeze({
    deliveryMode: 'vehicle-required',
    deliveryModeLabel: '需载具骑行配送',
    cargoCategory: '商圈短途载具配送',
    pricingStatus: 'pending-tariff-review',
    pricingBasis: `载具短途路线（约 ${roundedMeters} 米，${experience}），单件按骑手实得口径校准为 ${reward} 元（取消无依据 61–80 元固定高价档），多件/大宗按载具档位另计；待补齐外部同城骑手实测收入凭据。`,
    tariffNote: '载具短途单件参考价（10–12 元档，多件/大宗按载具档位计价，待外证复核）',
    pricingEvidence,
  });
}

export function explainDeliveryPricing(route, {cargoTier = 'single', pricingContext} = {}) {
  const target = typeof route === 'string' ? getDeliveryRoute(route) : route;
  const offer = quoteDeliveryRoute(target, {cargoTier, pricingContext});
  if (!offer || !target) return null;
  const base = target.pricingMeta ?? buildPricingMeta(target);
  const tierLabel = cargoTier === 'bulk' ? '大宗货车专送（4倍基价+时段/雨天溢价）'
    : cargoTier === 'batch' ? '批量三轮/货箱配货（2倍基价+时段/雨天溢价）'
    : base.cargoCategory;
  const evidence = base.pricingEvidence ? Object.freeze({
    ...base.pricingEvidence,
    cargoTier,
    cargoWeightKg: offer.cargoWeightKg,
    minCargoSlots: offer.minCargoSlots,
    rewardMultiplier: offer.rewardMultiplier,
    timePremiumPct: offer.timePremiumPct,
    weatherPremiumPct: offer.weatherPremiumPct,
    totalPremiumPct: offer.totalPremiumPct,
  }) : null;
  return Object.freeze({
    routeId: target.routeId,
    cargoTier,
    reward: offer.reward,
    baseReward: offer.baseReward,
    rewardMultiplier: offer.rewardMultiplier,
    timePremiumPct: offer.timePremiumPct,
    weatherPremiumPct: offer.weatherPremiumPct,
    totalPremiumPct: offer.totalPremiumPct,
    deliveryMode: base.deliveryMode,
    deliveryModeLabel: base.deliveryModeLabel,
    cargoCategory: tierLabel,
    pricingStatus: base.pricingStatus,
    pricingBasis: base.pricingBasis,
    tariffNote: base.tariffNote,
    sourceDate: evidence?.sourceDate ?? DELIVERY_PRICING_EVIDENCE_POLICY.sourceDate,
    effectiveRange: evidence?.effectiveRange ?? DELIVERY_PRICING_EVIDENCE_POLICY.effectiveRange,
    excludesConsumerFreightRate: evidence?.excludesConsumerFreightRate ?? true,
    claimsOneToOne: evidence?.claimsOneToOne ?? (base.pricingStatus === 'verified-1to1'),
    pricingEvidence: evidence,
  });
}

// Shared by the public route board and the ledger's verified world route.
export function quoteDeliveryRoute(route, {cargoTier = 'single', pricingContext} = {}) {
  if (!route || typeof cargoTier !== 'string' || !Object.hasOwn(DELIVERY_CARGO_TIERS, cargoTier)) return null;
  const {minCargoSlots, cargoWeightKg, rewardMultiplier} = DELIVERY_CARGO_TIERS[cargoTier];
  // Legacy single deliveries keep their fixed tariff. Freight pays a rain
  // premium for slower trips and an evening/night premium for scarce capacity.
  const timePremiumPct = cargoTier === 'single'
    ? 0
    : (freightTimePremium.get(resolvePricingTimeBand(pricingContext ?? {})) ?? 0);
  const weatherPremiumPct = cargoTier === 'single' ? 0 : (pricingContext?.weather === 'rain' ? 12 : 0);
  const totalPremiumPct = timePremiumPct + weatherPremiumPct;
  const baseReward = route.reward;
  const reward = Math.round(baseReward * rewardMultiplier * (1 + totalPremiumPct / 100));
  if (!Number.isSafeInteger(reward) || reward <= 0) return null;
  return {
    routeId: route.routeId,
    cargoTier,
    minCargoSlots,
    cargoWeightKg,
    baseReward,
    rewardMultiplier,
    timePremiumPct,
    weatherPremiumPct,
    totalPremiumPct,
    reward,
  };
}

export function resolveDeliverySettlementReward(route, run = null, {cargoTier = 'single', pricingContext} = {}) {
  if (run && Number.isSafeInteger(run.lockedReward) && run.lockedReward > 0) {
    return Object.freeze({
      reward: run.lockedReward,
      source: 'locked-contract',
      cargoTier: run.cargoTier ?? cargoTier,
    });
  }
  const offer = quoteDeliveryRoute(route, {cargoTier: run?.cargoTier ?? cargoTier, pricingContext});
  if (!offer) return null;
  return Object.freeze({
    reward: offer.reward,
    source: 'live-quote',
    cargoTier: offer.cargoTier,
  });
}

// Pickup and handoff are roadside zones on source graph nodes. Coordinates are
// copied from data/graph.json in world metres, with the source elevation datum.
function route({routeId, name, experience, roadId, chunkKeys, length, reward, auditSpeed, anchors, walkable = false, minRideMs = 20_000, minRideDistance = Math.floor(length * .72)}) {
  const [pickup, ...checkpoints] = anchors.map(([id, sourceNodeId, x, y, z, radius]) =>
    Object.freeze({id, sourceNodeId, x, y, z, radius, verticalTolerance:1.25}));
  const pricingMeta = buildPricingMeta({length, reward, walkable, experience});
  return Object.freeze({
    routeId, name, experience, version:DELIVERY_CONTRACT_VERSION,
    sourceNodeIds:Object.freeze(anchors.map(anchor => anchor[1])),
    roadIds:Object.freeze([roadId]), chunkKeys:Object.freeze(chunkKeys), length, reward, auditSpeed,
    cargoTier:'single',
    ...(walkable && {walkable:true}),
    pricingMeta,
    pickup, checkpoints:Object.freeze(checkpoints),
    minRideDistance, minRideMs,
    verifiedAt:'2026-12-15',
  });
}

const BASE_DELIVERY_ROUTES = Object.freeze([
  route({
    routeId:'fuqing-street', name:'福庆街', experience:'街巷连续弯',
    roadId:'1505242314', chunkKeys:['-4_-1'], length:256.42, reward:10, auditSpeed:4.1,
    anchors:[
      ['pickup', 1957172085, -3321.908619422354, 45.556566896868866, -718.7205205974649, 4],
      ['bend', 1957172359, -3262.1502878266197, 43.11787079146065, -575.5346157808676, 9],
      ['handoff', 13771849543, -3256.917268956206, 43.5636124688038, -477.20480633044656, 4],
    ],
  }),
  route({
    routeId:'yichang-street', name:'怡长街', experience:'老城长直道',
    roadId:'184960657', chunkKeys:['-3_0'], length:369.35, reward:12, auditSpeed:4.6,
    anchors:[
      ['pickup', 8655496247, -2948.972727780592, 63.378158540404456, 541.7424308976474, 4],
      ['mid-street', 1955253530, -2946.846201385156, 63.152390546302264, 341.16874517227495, 9],
      ['handoff', 13772527174, -2951.216850104291, 62.55639626102461, 172.50804747433781, 4],
    ],
  }),
  route({
    routeId:'xuetangpo-road', name:'学堂坡路', experience:'跨块坡道',
    roadId:'321958790', chunkKeys:['-5_0','-5_1'], length:371.98, reward:12, auditSpeed:4.6,
    anchors:[
      ['pickup', 690142088, -5033.154788391911, 37.244046535687716, 852.1879754018532, 4],
      ['chunk-crossing', 3935402117, -5074.254565813149, 37.04589793562406, 1085.453014715516, 9],
      ['handoff', 690142094, -5097.705154122892, 38.50143163424973, 1218.5201672311262, 4],
    ],
  }),
  route({
    routeId:'tongtai-street', name:'通泰街', experience:'湘江东岸老街上坡',
    roadId:'1014345884', chunkKeys:['-4_-2','-3_-2'], length:263.20, reward:10, auditSpeed:4.05,
    anchors:[
      ['pickup', 3924210891, -3294.6753620417594, 40.34110335348238, -1135.0126619760206, 4],
      ['grade', 6115565697, -3222.9026462978204, 43.23830800883608, -1122.7923226581581, 9],
      ['handoff', 9358287329, -3035.7291248976076, 46.0939499636351, -1087.9437845130162, 4],
    ],
  }),
  route({
    routeId:'maojiaqiao-alley', name:'毛家桥巷', experience:'城北住宅窄巷微起伏',
    roadId:'391300065', chunkKeys:['-3_-3'], length:296.95, reward:11, auditSpeed:4.35,
    anchors:[
      ['pickup', 1957100832, -2815.5111472597205, 38.67825207696238, -2564.2586257575713, 4],
      ['rise', 6115565702, -2781.770915104332, 40.416038114769194, -2688.685920538806, 9],
      ['handoff', 14245089565, -2754.33186484649, 39.24126962207427, -2853.4992684611325, 4],
    ],
  }),
  route({
    routeId:'dujiatang-road', name:'杜家塘路', experience:'河西低坡住宅支路',
    roadId:'659237846', chunkKeys:['-5_-1'], length:277.67, reward:11, auditSpeed:4.2,
    anchors:[
      ['pickup', 14122857416, -5071.050076728963, 36.375140454773025, -599.1190922982696, 4],
      ['bend', 11939060948, -4969.065006719333, 36.60771402768051, -510.2631036838451, 9],
      ['handoff', 11939060950, -4853.399610223071, 38.81588142097934, -427.23373727340555, 4],
    ],
  }),
  route({
    routeId:'wuyi-walk-starter', name:'五一广场街口短单', experience:'徒步可接·街口顺路',
    roadId:'wuyi-walk-starter', chunkKeys:['-3_0'], length:104.3, reward:8, auditSpeed:1.5,
    walkable:true, minRideMs:8_000,
    anchors:[
      ['pickup', 13892440175, -2777.3904667235797, 62.62506287941239, 127.56299604372543, 4],
      ['mid-street', 13892440174, -2732.851008358843, 62.698570404797195, 132.02191876105167, 9],
      ['handoff', 3924210919, -2673.337668282646, 62.78488895085595, 134.57940560668163, 4],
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

// Verified zero-cost starter routes for the 4 additional Changsha spawn presets
// (real data/graph.json road nodes, zero fabricated GPS coordinates). Merged
// directly into DELIVERY_ROUTES below so all 6 spawns have local walkable jobs.
export const SPAWN_ZERO_COST_STARTER_CANDIDATES = Object.freeze([
  Object.freeze({
    spawnId: 'dufu',
    spawnName: '杜甫江阁东广场',
    currentNearestRouteId: 'dufu-walk-starter',
    currentNearestDistanceMeters: 39.0,
    source: 'data/graph.json',
    gameSetting: true,
    note: '沿湘江风光带已验证步道节点的本地零成本短单（游戏设定，无虚构地标）',
    pickupDistanceFromSpawnMeters: 39.0,
    candidateRoute: route({
      routeId: 'dufu-walk-starter', name: '杜甫江阁沿江步道短单', experience: '徒步可接·江风步道顺路',
      roadId: 'dufu-walk-starter', chunkKeys: ['-4_1'], length: 151.0, reward: 8, auditSpeed: 1.5,
      walkable: true, minRideMs: 8_000,
      anchors: [
        ['pickup', 14144940789, -3582.657994155037, 35.69895243339716, 1271.1154401815318, 4],
        ['mid-street', 3925535468, -3568.330890055992, 40.28560096497755, 1204.654140725933, 9],
        ['handoff', 12097223064, -3563.9406420150167, 41.823584170187225, 1127.2067673432662, 4],
      ],
    }),
  }),
  Object.freeze({
    spawnId: 'orange-isle',
    spawnName: '橘子洲南端',
    currentNearestRouteId: 'orange-isle-walk-starter',
    currentNearestDistanceMeters: 17.3,
    source: 'data/graph.json',
    gameSetting: true,
    note: '橘子洲南端园区步道已验证节点的本地零成本短单（游戏设定，无虚构地标）',
    pickupDistanceFromSpawnMeters: 17.3,
    candidateRoute: route({
      routeId: 'orange-isle-walk-starter', name: '橘子洲南端步道短单', experience: '徒步可接·洲头步道顺路',
      roadId: 'orange-isle-walk-starter', chunkKeys: ['-5_1'], length: 156.9, reward: 9, auditSpeed: 1.5,
      walkable: true, minRideMs: 8_000,
      anchors: [
        ['pickup', 12779252842, -4297.602047936099, 32.52975818756083, 1164.212490044865, 4],
        ['mid-street', 12779252845, -4261.206107701124, 31.917923853868015, 1174.053254645575, 9],
        ['handoff', 1955397436, -4262.5290619108055, 33.80870860858132, 1055.018921255877, 4],
      ],
    }),
  }),
  Object.freeze({
    spawnId: 'yuelu',
    spawnName: '岳麓书院附近',
    currentNearestRouteId: 'yuelu-walk-starter',
    currentNearestDistanceMeters: 52.9,
    source: 'data/graph.json',
    gameSetting: true,
    note: '岳麓山脚已验证步道节点的本地零成本短单（游戏设定，无虚构地标）',
    pickupDistanceFromSpawnMeters: 52.9,
    candidateRoute: route({
      routeId: 'yuelu-walk-starter', name: '岳麓山脚步道短单', experience: '徒步可接·山脚书院顺路',
      roadId: 'yuelu-walk-starter', chunkKeys: ['-7_1'], length: 130.7, reward: 8, auditSpeed: 1.5,
      walkable: true, minRideMs: 8_000, minRideDistance: 84,
      anchors: [
        ['pickup', 14170541067, -6409.223158805261, 77.65004092895919, 1800.1371539007393, 4],
        ['mid-street', 14170541066, -6372.376434173501, 75.08643847766271, 1861.2388504888659, 9],
        ['handoff', 14170541061, -6330.424086261208, 67.23498480836173, 1854.8896114076017, 4],
      ],
    }),
  }),
  Object.freeze({
    spawnId: 'houhu',
    spawnName: '后湖艺术区',
    currentNearestRouteId: 'houhu-walk-starter',
    currentNearestDistanceMeters: 118.0,
    source: 'data/graph.json',
    gameSetting: true,
    note: '后湖湖畔已验证步道节点的本地零成本短单（游戏设定，无虚构地标）',
    pickupDistanceFromSpawnMeters: 118.0,
    candidateRoute: route({
      routeId: 'houhu-walk-starter', name: '后湖湖畔步道短单', experience: '徒步可接·湖边小路顺路',
      roadId: 'houhu-walk-starter', chunkKeys: ['-6_4'], length: 134.3, reward: 8, auditSpeed: 1.5,
      walkable: true, minRideMs: 8_000,
      anchors: [
        ['pickup', 10026147393, -6049.908795683211, 32.9, 4247.741020984975, 4],
        ['mid-street', 10026147390, -6110.088512693665, 32.9, 4274.283286636785, 9],
        ['handoff', 10026147388, -6174.423285887174, 32.9, 4271.681321759332, 4],
      ],
    }),
  }),
]);

export const DELIVERY_ROUTES = Object.freeze([
  ...BASE_DELIVERY_ROUTES,
  ...SPAWN_ZERO_COST_STARTER_CANDIDATES.map(item => item.candidateRoute),
]);

export const LEGACY_DELIVERY_ROUTE_SNAPSHOTS = Object.freeze({
  'wuyi-walk-starter:r12': route({
    routeId:'wuyi-walk-starter', name:'五一广场街口短单', experience:'徒步可接·街口顺路',
    roadId:'wuyi-walk-starter', chunkKeys:['-3_0'], length:135.1, reward:8, auditSpeed:1.5,
    walkable:true, minRideMs:8_000,
    anchors:[
      ['pickup', 3945060379, -2853.4260349200063, 62.420942698546256, 97.48472684064662, 4],
      ['mid-street', 14124364844, -2857.296900938449, 62.08568898319873, 3.1357012624906204, 9],
      ['handoff', 14124364845, -2816.589109948471, 62.13985449638505, 3.4915255194456796, 4],
    ],
  }),
});

export function getDeliveryRoute(routeId) {
  return DELIVERY_ROUTES.find(route => route.routeId === routeId) ?? null;
}

// Keep the graph catalogue intact for v1 saves and source audits. The curb
// point is local scene geometry on road 308723459, not a surveyed OSM node.
const wuyiSource = getDeliveryRoute('wuyi-walk-starter');
const curb = Object.freeze({...wuyiSource.pickup, x:-2777, y:62.91983634321111, z:120.4,
  sourceAnchor:wuyiSource.pickup, surface:'sidewalk', positioning:'scene-derived'});
const [mid, end] = wuyiSource.checkpoints;
const leg = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const curbLength = Math.round((leg(curb,mid)+leg(mid,end))*10)/10;
const wuyiCurb = Object.freeze({...wuyiSource, version:2, anchorRevision:'r17', pickup:curb,
  length:curbLength, minRideDistance:Math.floor(curbLength*.72),
  pricingMeta:buildPricingMeta({...wuyiSource,length:curbLength}),
  pickupDistanceFromSpawnMeters:30.3, verifiedAt:'2026-12-24'});

export function resolveDeliveryRouteForRun(routeId, run = null) {
  if (routeId !== wuyiSource.routeId) return getDeliveryRoute(routeId);
  if (run?.anchorRevision === 'r12') return LEGACY_DELIVERY_ROUTE_SNAPSHOTS['wuyi-walk-starter:r12'];
  if (!run || run.routeVersion === 2 || (run.routeVersion == null && run.anchorRevision === 'r17')) return wuyiCurb;
  return (run.routeVersion ?? 1) === 1 ? wuyiSource : null;
}

export const DELIVERY_INTERACTION_ROUTES = Object.freeze(
  DELIVERY_ROUTES.map(item => resolveDeliveryRouteForRun(item.routeId)));

export function quoteDeliveryOffer(routeId, options) {
  return quoteDeliveryRoute(getDeliveryRoute(routeId), options);
}

// 仅用于核查，不能交给 route() 生成已核价、已测绘节点的正式订单。
// 起点距原交单点尚有一段未核实的路口接驳。路径编号取自 wuyi-site，
// 控制点沿 OSM 公园与廊架轮廓按照片估放，绝对误差未知。
export const WUYI_RETURN_CANDIDATE = Object.freeze({
  routeId: 'wuyi-garden-return',
  positioning: 'scene-derived',
  source: 'src/wuyi-site.mjs + data/street-life.json#wuyi-tea',
  // 沿南侧步道向西，转花园主径至中央铺装西缘。索引为含首尾的控制点。
  legs: Object.freeze([
    Object.freeze({pathId:'south-promenade', from:7, to:3}),
    Object.freeze({pathId:'garden-spine', from:0, to:7}),
  ]),
  handoff: Object.freeze({x:-2781, z:-28, surface:'wuyi-central-court'}),
  pending: Object.freeze(['junction-access', 'runtime-clearance', 'rider-pay-evidence']),
});

const SPAWN_ZERO_COST_STARTER_BINDINGS = Object.freeze({
  wuyi: Object.freeze({ routeId: 'wuyi-walk-starter', pickupDistanceMeters: 36.8 }),
  pozi: Object.freeze({ routeId: 'pozi-walk-starter', pickupDistanceMeters: 79 }),
  dufu: Object.freeze({ routeId: 'dufu-walk-starter', pickupDistanceMeters: 39.0 }),
  'orange-isle': Object.freeze({ routeId: 'orange-isle-walk-starter', pickupDistanceMeters: 17.3 }),
  yuelu: Object.freeze({ routeId: 'yuelu-walk-starter', pickupDistanceMeters: 52.9 }),
  houhu: Object.freeze({ routeId: 'houhu-walk-starter', pickupDistanceMeters: 118.0 }),
});

export function auditSpawnZeroCostCoverage(spawnId) {
  if (typeof spawnId !== 'string' || !Object.hasOwn(SPAWN_ZERO_COST_STARTER_BINDINGS, spawnId)) {
    return null;
  }
  const binding = SPAWN_ZERO_COST_STARTER_BINDINGS[spawnId];
  const activeRoute = getDeliveryRoute(binding.routeId);
  const covered = Boolean(activeRoute && activeRoute.walkable === true);
  return Object.freeze({
    spawnId,
    covered,
    activeRouteId: covered ? activeRoute.routeId : null,
    pickupDistanceMeters: binding.pickupDistanceMeters,
    reward: covered ? activeRoute.reward : null,
    length: covered ? activeRoute.length : null,
    source: 'data/graph.json',
  });
}

export function auditDeliveryPricingCoverage(pricingContext = {hour: 12, weather: 'clear'}) {
  const tiers = Object.keys(DELIVERY_CARGO_TIERS);
  const items = [];
  let coveredCount = 0;
  let sameSourceCount = 0;
  let totalChecks = 0;
  for (const item of DELIVERY_ROUTES) {
    for (const cargoTier of tiers) {
      totalChecks += 1;
      const quote = quoteDeliveryRoute(item, {cargoTier, pricingContext});
      const explained = explainDeliveryPricing(item, {cargoTier, pricingContext});
      const hasEvidence = Boolean(
        explained?.pricingEvidence &&
        typeof explained.sourceDate === 'string' && explained.sourceDate.length > 0 &&
        typeof explained.effectiveRange === 'string' && explained.effectiveRange.length > 0 &&
        explained.excludesConsumerFreightRate === true &&
        (explained.pricingStatus === 'verified-1to1'
          ? explained.claimsOneToOne === true
          : explained.claimsOneToOne === false)
      );
      const sameSource = Boolean(quote && explained && quote.reward === explained.reward);
      if (hasEvidence) coveredCount += 1;
      if (sameSource) sameSourceCount += 1;
      items.push(Object.freeze({
        routeId: item.routeId,
        cargoTier,
        reward: quote?.reward ?? null,
        pricingStatus: explained?.pricingStatus ?? 'unknown',
        claimsOneToOne: explained?.claimsOneToOne ?? false,
        hasEvidence,
        sameSource,
      }));
    }
  }
  return Object.freeze({
    routeCount: DELIVERY_ROUTES.length,
    tierCount: tiers.length,
    totalChecks,
    coveredCount,
    sameSourceCount,
    coverageRatio: totalChecks > 0 ? coveredCount / totalChecks : 0,
    sameSourceRatio: totalChecks > 0 ? sameSourceCount / totalChecks : 0,
    items: Object.freeze(items),
  });
}
