import {createMetroEntranceNetwork} from './metro-entrance-profile.mjs';
const estimatedProfile = Object.freeze({
  width: 6.4,
  length: 14,
  depth: 3.6,
  approach: 2.4,
  topRise: 0.48,
  landingLength: 2.5,
  plinthSteps: 3,
  stairSteps: 32,
  boundaryBand: 0.7,
  dimensionsEstimated: true,
  source: '2025 entrance photographs; profile dimensions are visual estimates'
});

const records = [
  {
    id: '1',
    gcj02: [112.975158, 28.195143],
    wgs84: [112.96962481115216, 28.19858269316214],
    x: -2976.665,
    z: 157.598,
    dx: 1,
    dz: 0,
    source: 'https://ditu.amap.com/place/BT09909685',
    sourceKind: 'provider named POI, not surveyed',
    positionAccuracyProven: false,
    orientationBasis: 'road-aligned estimate using 2025 photographic context; not measured bearing',
    sourcePhoto: 'artifacts/wuyi-entrances-20261015/references/1-recent.png'
  },
  {
    id: '2',
    gcj02: [112.976086, 28.195045],
    wgs84: [112.97054974518376, 28.198482219294412],
    x: -2886.025,
    z: 168.77,
    dx: Math.SQRT1_2,
    dz: Math.SQRT1_2,
    source: 'https://ditu.amap.com/place/BX09909651',
    sourceKind: 'provider named POI, not surveyed',
    positionAccuracyProven: false,
    orientationBasis: '2025 renovation report documents northwest-facing mouth; exact bearing is approximated as 315 degrees',
    orientationSource: 'https://news.cjn.cn/zjzycsqpd/jtys/202505/t5136437.htm',
    sourcePhoto: 'artifacts/wuyi-polish-20261015/exit-references/2.png'
  },
  {
    id: '4',
    gcj02: [112.976627, 28.194954],
    wgs84: [112.97108895015909, 28.19838976687646],
    x: -2833.185,
    z: 179.05,
    dx: 0,
    dz: 1,
    source: 'https://ditu.amap.com/place/BT09909666',
    sourceKind: 'provider named POI, not surveyed',
    positionAccuracyProven: false,
    orientationBasis: 'road-aligned estimate using 2025 photographic context; not measured bearing',
    sourcePhoto: 'artifacts/wuyi-polish-20261015/exit-references/4.png'
  },
  {
    id: '8',
    gcj02: [112.975179, 28.195555],
    wgs84: [112.96964570899505, 28.19899464906183],
    x: -2974.618,
    z: 111.79,
    dx: 1,
    dz: 0,
    source: 'https://ditu.amap.com/place/BT09909673',
    sourceKind: 'provider named POI, not surveyed',
    positionAccuracyProven: false,
    orientationBasis: 'road-aligned estimate using 2025 photographic context; not measured bearing',
    sourcePhoto: 'artifacts/wuyi-polish-20261015/exit-references/8.png'
  },
  {
    id:'5',x:-2685,z:168.8,dx:-1,dz:0,
    source:'https://commons.wikimedia.org/wiki/File:Entrance_No._5_of_Wuyi_Square_Station,_Picture1_20250802.jpg',
    sourceKind:'photo-context reconstructed anchor, not a named provider or surveyed door',
    sourcePhoto:'artifacts/wuyi-polish-20261015/exit-references/5.png',
    photographerWgs84:[112.9726833,28.1984472],
    positionAccuracyProven:false,orientationBasis:'west-facing mouth inferred from New World/road context in the 2025-08-02 photo; photographer GPS is not used as door position',
    profile:Object.freeze({...estimatedProfile,width:8.4,length:16,topRise:.72,plinthSteps:6})
  },
  {
    id:'7',x:-2876.8,z:96,dx:0,dz:1,
    source:'https://commons.wikimedia.org/wiki/File:Entrance_No._7_of_Wuyi_Square_Station_20250802.jpg',
    sourceKind:'photo-context reconstructed anchor, not a named provider or surveyed door',
    sourcePhoto:'artifacts/wuyi-polish-20261015/exit-references/7.png',
    photographerWgs84:[112.9706389,28.1992306],
    positionAccuracyProven:false,orientationBasis:'south-facing mouth inferred from Heiwado left/7mall right in the 2025-08-02 photo; photographer GPS is not used as door position',
    profile:Object.freeze({...estimatedProfile,width:5.4,length:14,topRise:.72,plinthSteps:5})
  }

];

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

export const SURFACE_METRO_EXIT_PROFILE = estimatedProfile;

export const SURFACE_METRO_EXITS = Object.freeze(records.map((record) => deepFreeze({
  ...record,
  gcj02: record.gcj02?[...record.gcj02]:null,
  wgs84: record.wgs84?[...record.wgs84]:null,
  stationName:'五一广场站',lines:[{name:'1号线',color:'#ba3c42'},{name:'2号线',color:'#1689b5'}],
  sourceBuildingAtPoint: [],
  photoYear: 2025,
  orientationEstimated: true,
  dimensionsEstimated: true,
  surveyed: false,
  profile: record.profile??SURFACE_METRO_EXIT_PROFILE
})));

// First entry wins for duplicate ids, matching `exits.find(entry => entry.id === id)`.
export function buildMetroExitIndex(exits) {
  const byId = new Map();
  for (const exit of exits) {
    if (!exit || byId.has(exit.id)) continue;
    byId.set(exit.id, exit);
  }
  return byId;
}

// SURFACE_METRO_EXITS and its records are frozen at module load, so the id
// index is built once here instead of scanning the list on every map draw.
const SURFACE_METRO_EXIT_BY_ID = buildMetroExitIndex(SURFACE_METRO_EXITS);

export const surfaceMetroExitById = (id) => SURFACE_METRO_EXIT_BY_ID.get(id) ?? null;

// Wuyi is a data adapter; all six exits use the same reusable profile implementation.
export const WUYI_METRO_NETWORK=createMetroEntranceNetwork(SURFACE_METRO_EXITS);
export const surfaceExitAt=(x,z,margin=0)=>WUYI_METRO_NETWORK.at(x,z,margin);
export const surfaceExitOffset=(x,z)=>WUYI_METRO_NETWORK.offset(x,z);
export const surfaceExitPolygons=()=>WUYI_METRO_NETWORK.polygons();
export const surfaceExitBoundary=(x,z,referenceOffset)=>WUYI_METRO_NETWORK.boundary(x,z,referenceOffset);
