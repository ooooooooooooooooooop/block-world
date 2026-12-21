import { gradeTerrainHeight } from './terrain-grading.mjs';

export const WUYI_SAMPLE_BOUNDS = Object.freeze({
  minX: -3320,
  maxX: -1930,
  minZ: -230,
  maxZ: 650,
});

export const WUYI_FEATURE_IDS = Object.freeze([
  '52072595',
  '87058059',
  '268748336',
  '273251507',
  '273260415',
  '273260769',
  '273260867',
  '527545435',
  '527545451',
  '527545453',
  '1552467172',
  '1552467173',
  '1552467174',
  '1552467175',
  '1552467176',
  '543405244',
  '543405242',
]);

export const WUYI_DISTRICT_CHUNKS = Object.freeze(new Set([
  '-3_0',
  '-2_0',
  '-3_-1',
  '-2_-1',
]));

export const inWuyi = (x, z, b = WUYI_SAMPLE_BOUNDS) =>
  x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;

// Public ground inside OSM park 268748336. Aim between the source tower footprints; camera placement is estimated.
export const wuyiStart = Object.freeze({
  x: -2790,
  z: 93,
  yaw: 2.53,
  pitch: 0.58,
});

// Coarse DEM contains rooftop/viaduct artifacts here. Photo-informed local grading
// is an authored approximation, not a surveyed elevation. Blend at its boundary.
const legacyGrade = [{
  type: 'rectangular-plane',
  bounds: WUYI_SAMPLE_BOUNDS,
  blend: 100,
  origin: [-2864, 124],
  targetY: 62.5,
  gradient: [0.0013, 0.0035],
}];

export function wuyiGround(x, z, sourceY, grading = null) {
  return gradeTerrainHeight(grading?.fields ?? legacyGrade, x, z, sourceY);
}
