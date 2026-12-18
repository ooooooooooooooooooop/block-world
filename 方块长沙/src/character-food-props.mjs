import * as THREE from 'three';

/**
 * Character-level handheld food props and deterministic eating/drinking action controller.
 * Consumes WP12-06 (`src/food-play.mjs`) frozen state/event snapshots read-only.
 * Never mutates wallet, bite counts, or external state; creates zero PointLights.
 */

export const FOOD_VISUAL_KEYS = Object.freeze([
  'tea-cup',
  'sugar-oil-baba',
  'spicy-crayfish',
  'tofu-cup',
  'noodle-bowl',
]);

/**
 * Explicit pose/hand priority from highest to lowest.
 * Higher-priority modes suspend food eating animations (and hide props when hands are occupied).
 */
export const FOOD_HAND_PRIORITY = Object.freeze([
  'cycling',
  'swimming',
  'jumping',
  'photographing',
  'street-toy',
  'food-action',
  'food-hold',
  'umbrella',
  'locomotion',
]);

export const MILK_TEA_CUP_PROFILES = Object.freeze({
  medium: Object.freeze({
    cupSize: 'medium',
    width: 0.068,
    height: 0.118,
    lidHeight: 0.016,
    strawHeight: 0.064,
    strawRadius: 0.0085,
    handle: false,
    tiltX: 0.16,
    mouthClearance: 0.028,
  }),
  large: Object.freeze({
    cupSize: 'large',
    width: 0.076,
    height: 0.146,
    lidHeight: 0.018,
    strawHeight: 0.072,
    strawRadius: 0.009,
    handle: false,
    tiltX: 0.14,
    mouthClearance: 0.030,
  }),
  bucket: Object.freeze({
    cupSize: 'bucket',
    width: 0.102,
    height: 0.158,
    lidHeight: 0.022,
    strawHeight: 0.076,
    strawRadius: 0.010,
    handle: true,
    tiltX: 0.09,
    mouthClearance: 0.036,
  }),
});

/**
 * Deterministic action timelines (in seconds) grounded in human eating/drinking cadence.
 */
export const FOOD_ACTION_TIMINGS = Object.freeze({
  'tea-cup': Object.freeze({
    'sip-first': Object.freeze([
      Object.freeze({ phase: 'raise', duration: 0.30 }),
      Object.freeze({ phase: 'sip', duration: 0.52 }),
      Object.freeze({ phase: 'lower', duration: 0.34 }),
    ]),
    sip: Object.freeze([
      Object.freeze({ phase: 'raise', duration: 0.28 }),
      Object.freeze({ phase: 'sip', duration: 0.48 }),
      Object.freeze({ phase: 'lower', duration: 0.32 }),
    ]),
    finish: Object.freeze([
      Object.freeze({ phase: 'raise', duration: 0.28 }),
      Object.freeze({ phase: 'sip', duration: 0.56 }),
      Object.freeze({ phase: 'lower', duration: 0.36 }),
    ]),
  }),
  'sugar-oil-baba': Object.freeze({
    'sticky-pull': Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.28 }),
      Object.freeze({ phase: 'to-mouth', duration: 0.32 }),
      Object.freeze({ phase: 'sticky-pull', duration: 0.48 }),
      Object.freeze({ phase: 'retract', duration: 0.34 }),
    ]),
    chew: Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.24 }),
      Object.freeze({ phase: 'to-mouth', duration: 0.30 }),
      Object.freeze({ phase: 'chew', duration: 0.40 }),
      Object.freeze({ phase: 'retract', duration: 0.30 }),
    ]),
    finish: Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.22 }),
      Object.freeze({ phase: 'to-mouth', duration: 0.30 }),
      Object.freeze({ phase: 'chew', duration: 0.36 }),
      Object.freeze({ phase: 'retract', duration: 0.32 }),
    ]),
  }),
  'spicy-crayfish': Object.freeze({
    peel: Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.26 }),
      Object.freeze({ phase: 'peel', duration: 0.72 }),
      Object.freeze({ phase: 'retract', duration: 0.34 }),
    ]),
    eat: Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.24 }),
      Object.freeze({ phase: 'to-mouth', duration: 0.34 }),
      Object.freeze({ phase: 'chew', duration: 0.36 }),
      Object.freeze({ phase: 'retract', duration: 0.30 }),
    ]),
    cleanup: Object.freeze([
      Object.freeze({ phase: 'cleanup', duration: 0.82 }),
      Object.freeze({ phase: 'retract', duration: 0.34 }),
    ]),
  }),
  'tofu-cup': Object.freeze({
    bite: Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.24 }),
      Object.freeze({ phase: 'to-mouth', duration: 0.32 }),
      Object.freeze({ phase: 'chew', duration: 0.34 }),
      Object.freeze({ phase: 'retract', duration: 0.30 }),
    ]),
    finish: Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.22 }),
      Object.freeze({ phase: 'to-mouth', duration: 0.32 }),
      Object.freeze({ phase: 'chew', duration: 0.34 }),
      Object.freeze({ phase: 'retract', duration: 0.32 }),
    ]),
  }),
  'noodle-bowl': Object.freeze({
    slurp: Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.26 }),
      Object.freeze({ phase: 'to-mouth', duration: 0.30 }),
      Object.freeze({ phase: 'slurp', duration: 0.42 }),
      Object.freeze({ phase: 'retract', duration: 0.32 }),
    ]),
    finish: Object.freeze([
      Object.freeze({ phase: 'pick', duration: 0.24 }),
      Object.freeze({ phase: 'to-mouth', duration: 0.30 }),
      Object.freeze({ phase: 'slurp', duration: 0.44 }),
      Object.freeze({ phase: 'retract', duration: 0.32 }),
    ]),
  }),
  deliver: Object.freeze({
    deliver: Object.freeze([
      Object.freeze({ phase: 'deliver', duration: 0.44 }),
      Object.freeze({ phase: 'retract', duration: 0.24 }),
    ]),
  }),
});

const FOOD_VISUAL_SET = new Set(FOOD_VISUAL_KEYS);
const DEFAULT_MAX_BITES = Object.freeze({
  'tea-cup': 3,
  'sugar-oil-baba': 3,
  'spicy-crayfish': 3,
  'tofu-cup': 3,
  'noodle-bowl': 3,
});
const MILK_TEA_MAX_SIPS = Object.freeze({ medium: 3, large: 4, bucket: 5 });

const ITEM_ID_TO_VISUAL = Object.freeze({
  'milk-tea': 'tea-cup',
  'sugar-oil-baba': 'sugar-oil-baba',
  'spicy-crayfish': 'spicy-crayfish',
  'stinky-tofu': 'tofu-cup',
  'rice-noodles': 'noodle-bowl',
});

export function isFoodVisual(candidate) {
  if (!candidate) return false;
  if (typeof candidate === 'string') return FOOD_VISUAL_SET.has(candidate);
  if (typeof candidate === 'object') {
    const key = candidate.heldVisual ?? ITEM_ID_TO_VISUAL[candidate.id] ?? null;
    return typeof key === 'string' && FOOD_VISUAL_SET.has(key);
  }
  return false;
}

export function normalizeFoodPropSpec(input, options = {}) {
  if (!input) return null;
  const obj = typeof input === 'object' ? input : null;
  const opt = options && typeof options === 'object' ? options : {};
  const rawVisual = obj ? (obj.heldVisual ?? ITEM_ID_TO_VISUAL[obj.id] ?? null) : input;
  if (typeof rawVisual !== 'string' || !FOOD_VISUAL_SET.has(rawVisual)) return null;

  const milkTeaSrc = obj?.milkTea ?? opt.milkTea ?? null;
  const rawCupSize = milkTeaSrc?.cupSize ?? opt.cupSize ?? 'medium';
  const cupSize = Object.hasOwn(MILK_TEA_CUP_PROFILES, rawCupSize) ? rawCupSize : 'medium';
  const isHot = rawVisual === 'tea-cup'
    ? Boolean(milkTeaSrc ? (milkTeaSrc.isHot ?? milkTeaSrc.ice === 'hot') : (opt.isHot ?? opt.ice === 'hot'))
    : true;
  const rawSelections = obj?.selections ?? milkTeaSrc?.toppings ?? opt.selections ?? opt.toppings ?? [];
  const selections = Array.isArray(rawSelections)
    ? [...new Set(rawSelections.filter(s => typeof s === 'string'))].sort()
    : [];
  const noodleStyle = rawVisual === 'noodle-bowl'
    ? ((obj?.noodleStyle ?? opt.noodleStyle) === 'round' ? 'round' : 'flat')
    : null;
  const maxBites = rawVisual === 'tea-cup'
    ? (Number.isInteger(milkTeaSrc?.sipCount) && milkTeaSrc.sipCount > 0 ? milkTeaSrc.sipCount : MILK_TEA_MAX_SIPS[cupSize])
    : DEFAULT_MAX_BITES[rawVisual];
  const rawBites = obj?.biteCount ?? opt.biteCount;
  const biteCount = Number.isInteger(rawBites) && rawBites >= 0 ? Math.min(maxBites, rawBites) : maxBites;
  const steam = Number.isFinite(obj?.steam) ? Math.max(0, Math.min(1, obj.steam))
    : (rawVisual === 'tea-cup' ? (isHot ? biteCount / Math.max(1, maxBites) : 0) : biteCount / Math.max(1, maxBites));

  const milkTea = rawVisual === 'tea-cup'
    ? Object.freeze({
      cupSize,
      isHot,
      ice: typeof milkTeaSrc?.ice === 'string' ? milkTeaSrc.ice : (isHot ? 'hot' : 'less'),
      sweetness: typeof milkTeaSrc?.sweetness === 'string' ? milkTeaSrc.sweetness : 'half',
      toppings: Object.freeze(selections),
      sipCount: maxBites,
    })
    : null;

  const signature = [
    rawVisual,
    biteCount,
    maxBites,
    steam > 0.05 ? 1 : 0,
    noodleStyle ?? '',
    cupSize,
    isHot ? 'hot' : 'cold',
    selections.join(','),
  ].join('|');

  return Object.freeze({
    heldVisual: rawVisual,
    id: obj?.id ?? null,
    biteCount,
    maxBites,
    fillRatio: maxBites > 0 ? Math.max(0, Math.min(1, biteCount / maxBites)) : 0,
    steam,
    noodleStyle,
    selections: Object.freeze(selections),
    milkTea,
    signature,
  });
}

/**
 * Recursively disposes all geometries and materials owned by a prop container.
 * Safe against shared materials and never disposes shared textures.
 */
export function disposeObject3D(root) {
  if (!root) return 0;
  const geometries = new Set();
  const materials = new Set();
  root.traverse((node) => {
    if (node === root) return;
    if (node.isMesh) {
      if (node.geometry) geometries.add(node.geometry);
      if (Array.isArray(node.material)) {
        for (const mat of node.material) if (mat) materials.add(mat);
      } else if (node.material) {
        materials.add(node.material);
      }
    }
  });
  for (const child of [...root.children]) {
    root.remove(child);
  }
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  return geometries.size;
}

function makePropBox(parent, name, w, h, d, x, y, z, color, extra = {}) {
  const geometry = new THREE.BoxGeometry(w, h, d);
  const material = new THREE.MeshLambertMaterial({
    color,
    transparent: Boolean(extra.transparent),
    opacity: extra.opacity ?? 1,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  if (extra.rotX) mesh.rotation.x = extra.rotX;
  if (extra.rotY) mesh.rotation.y = extra.rotY;
  if (extra.rotZ) mesh.rotation.z = extra.rotZ;
  parent.add(mesh);
  return mesh;
}

function buildMilkTeaProp(group, spec) {
  const cfg = spec.milkTea ?? { cupSize: 'medium', isHot: false, toppings: [], ice: 'less' };
  const profile = MILK_TEA_CUP_PROFILES[cfg.cupSize] ?? MILK_TEA_CUP_PROFILES.medium;
  const { width: w, height: h, lidHeight, strawHeight, strawRadius, handle } = profile;
  const fill = Math.max(0.18, spec.fillRatio);
  const isHot = Boolean(cfg.isHot);
  const toppings = cfg.toppings ?? [];

  // Cup base & body (bottom rests at y = 0 so it sits cleanly in palm)
  const cupBodyColor = isHot ? 0xf2e8d8 : 0xe4efe9;
  makePropBox(group, 'milk-tea-cup-body', w, h, w, 0, h / 2, 0, cupBodyColor, {
    transparent: !isHot,
    opacity: isHot ? 1 : 0.88,
  });

  // Liquid column inside cup reflecting remaining sips
  const liquidH = Math.max(0.02, (h - 0.018) * fill);
  const teaColor = toppings.includes('taro-paste') ? 0xc8b2cf : 0xd2a87a;
  makePropBox(group, 'milk-tea-liquid', w * 0.86, liquidH, w * 0.86, 0, 0.008 + liquidH / 2, 0, teaColor);

  // Hot insulated sleeve vs cold ice cubes
  if (isHot) {
    makePropBox(group, 'milk-tea-sleeve', w * 1.05, h * 0.42, w * 1.05, 0, h * 0.50, 0, 0xb97a52);
  } else if (cfg.ice !== 'no-ice') {
    const iceCount = cfg.ice === 'normal' ? 3 : 2;
    const iceY = 0.008 + liquidH - 0.012;
    for (let i = 0; i < iceCount; i += 1) {
      const ox = (i - (iceCount - 1) / 2) * (w * 0.22);
      const oz = (i % 2 === 0 ? -1 : 1) * (w * 0.14);
      makePropBox(group, 'milk-tea-ice', 0.016, 0.014, 0.016, ox, iceY, oz, 0xdff5ff);
    }
  }

  // Bottom toppings
  if (toppings.includes('brown-pearl')) {
    for (const [ox, oz] of [[-0.22, -0.18], [0.18, -0.15], [0, 0.20], [-0.15, 0.18]]) {
      makePropBox(group, 'milk-tea-pearl', 0.012, 0.012, 0.012, ox * w, 0.014, oz * w, 0x2b1d17);
    }
  }
  if (toppings.includes('crystal-boba')) {
    for (const [ox, oz] of [[-0.18, 0.05], [0.20, 0.12], [0.02, -0.22]]) {
      makePropBox(group, 'milk-tea-boba', 0.011, 0.011, 0.011, ox * w, 0.015, oz * w, 0xf2eee3);
    }
  }
  if (toppings.includes('taro-paste')) {
    makePropBox(group, 'milk-tea-taro', w * 0.88, 0.020, w * 0.88, 0, 0.018, 0, 0x9b7bb0);
  }
  if (toppings.includes('tea-jelly')) {
    makePropBox(group, 'milk-tea-jelly', w * 0.34, 0.018, w * 0.34, w * 0.14, 0.022, -w * 0.12, 0x8f5d2c);
  }

  // Cheese foam & pecan garnish at top of liquid
  if (toppings.includes('cheese-foam')) {
    makePropBox(group, 'milk-tea-foam', w * 0.90, 0.018, w * 0.90, 0, h - 0.010, 0, 0xfff8ea);
  }
  if (toppings.includes('pecan')) {
    for (const [ox, oz] of [[-0.18, -0.12], [0.16, 0.10], [0.04, -0.16]]) {
      makePropBox(group, 'milk-tea-pecan', 0.012, 0.008, 0.010, ox * w, h + 0.002, oz * w, 0x7c4928);
    }
  }

  // Lid & straw
  const lidY = h + lidHeight / 2;
  makePropBox(group, 'milk-tea-lid', w * 1.08, lidHeight, w * 1.08, 0, lidY, 0, isHot ? 0x3b3532 : 0xe8d4a2);
  const strawBaseY = h + lidHeight;
  const strawZ = -w * 0.14;
  makePropBox(
    group,
    'milk-tea-straw',
    strawRadius,
    strawHeight,
    strawRadius,
    0,
    strawBaseY + strawHeight / 2 - 0.006,
    strawZ,
    isHot ? 0xc95a3d : 0x3d8a72,
    { rotX: -0.12 },
  );

  // Bucket handle for jumbo bucket size
  if (handle) {
    makePropBox(group, 'milk-tea-bucket-handle-l', 0.010, 0.046, 0.010, -w * 0.56, h * 0.88, 0, 0x3e6a5c);
    makePropBox(group, 'milk-tea-bucket-handle-r', 0.010, 0.046, 0.010, w * 0.56, h * 0.88, 0, 0x3e6a5c);
    makePropBox(group, 'milk-tea-bucket-handle-top', w * 1.18, 0.010, 0.012, 0, h * 0.88 + 0.024, 0, 0x3e6a5c);
  }

  // Subtle hot steam wisps (no PointLight)
  if (isHot && spec.steam > 0.05) {
    makePropBox(group, 'milk-tea-steam-a', 0.012, 0.022, 0.012, 0.014, strawBaseY + 0.024, 0.010, 0xf7f7f5, {
      transparent: true,
      opacity: 0.55,
    });
  }

  const tipY = strawBaseY + strawHeight - 0.008;
  return {
    foodKind: 'tea-cup',
    cupSize: profile.cupSize,
    isHot,
    contactAnchor: new THREE.Vector3(0, tipY, strawZ - 0.008),
    halfDepth: w / 2,
    halfHeight: tipY / 2,
    tiltX: profile.tiltX,
    mouthClearance: profile.mouthClearance,
    twoHanded: false,
  };
}

function buildBabaProp(group, spec) {
  const glaze = spec.selections[0] ?? 'brown-sugar';
  const glazeColor = glaze === 'osmanthus' ? 0xd99b26 : glaze === 'sesame' ? 0x9b5523 : 0x7a3418;
  // Paper tray / shallow bowl
  makePropBox(group, 'baba-bowl-base', 0.118, 0.032, 0.118, 0, 0.016, 0, 0xd8b48a);
  makePropBox(group, 'baba-bowl-rim', 0.134, 0.014, 0.134, 0, 0.036, 0, 0xe8cca5);
  // Molten brown sugar glaze pool
  makePropBox(group, 'baba-syrup', 0.106, 0.008, 0.106, 0, 0.036, 0, glazeColor);

  const visiblePieces = Math.max(0, Math.min(3, spec.biteCount));
  const offsets = [
    [-0.028, 0.052, -0.012],
    [0.026, 0.052, -0.014],
    [0.000, 0.054, 0.024],
  ];
  for (let i = 0; i < visiblePieces; i += 1) {
    const [ox, oy, oz] = offsets[i];
    makePropBox(group, `baba-cake-${i}`, 0.040, 0.026, 0.040, ox, oy, oz, 0xc97c31);
    makePropBox(group, `baba-glaze-${i}`, 0.036, 0.007, 0.036, ox, oy + 0.014, oz, glazeColor);
    if (glaze === 'osmanthus') {
      makePropBox(group, `baba-osmanthus-${i}`, 0.012, 0.005, 0.012, ox + 0.006, oy + 0.019, oz - 0.005, 0xf6cf4c);
    } else if (glaze === 'sesame') {
      makePropBox(group, `baba-sesame-${i}`, 0.009, 0.005, 0.009, ox - 0.006, oy + 0.019, oz + 0.004, 0xf7efe0);
    }
  }
  // Resting bamboo skewer tucked on rim
  makePropBox(group, 'baba-skewer', 0.007, 0.115, 0.007, 0.038, 0.072, 0.018, 0xd8c28c, { rotZ: -0.35 });

  return {
    foodKind: 'sugar-oil-baba',
    contactAnchor: new THREE.Vector3(0, 0.068, 0),
    halfDepth: 0.068,
    halfHeight: 0.055,
    tiltX: 0.04,
    mouthClearance: 0.032,
    twoHanded: true,
  };
}

function buildCrayfishProp(group, spec) {
  const flavor = spec.selections[0] ?? 'shiso-spicy';
  const brothColor = flavor === 'garlic' ? 0xc79232 : flavor === 'braised' ? 0x8f2918 : 0xb82e1e;
  // Takeout tray box
  makePropBox(group, 'crayfish-box-base', 0.156, 0.044, 0.118, 0, 0.022, 0, 0x2d3036);
  makePropBox(group, 'crayfish-box-rim', 0.168, 0.012, 0.128, 0, 0.048, 0, 0x454a52);
  makePropBox(group, 'crayfish-broth', 0.144, 0.008, 0.106, 0, 0.044, 0, brothColor);

  const visibleCount = Math.max(0, Math.min(3, spec.biteCount));
  const spots = [
    [-0.036, 0.058, -0.016, 0.35],
    [0.032, 0.058, 0.010, -0.45],
    [-0.002, 0.062, 0.022, 0.12],
  ];
  for (let i = 0; i < visibleCount; i += 1) {
    const [ox, oy, oz, ry] = spots[i];
    makePropBox(group, `crayfish-body-${i}`, 0.026, 0.018, 0.052, ox, oy, oz, 0xc9351e, { rotY: ry });
    makePropBox(group, `crayfish-claw-${i}`, 0.014, 0.012, 0.020, ox + 0.014, oy + 0.004, oz - 0.022, 0xe24e30, { rotY: ry });
  }
  if (flavor === 'shiso-spicy') {
    makePropBox(group, 'crayfish-shiso', 0.028, 0.006, 0.022, 0.026, 0.056, -0.024, 0x3b6e3c);
  } else if (flavor === 'garlic') {
    makePropBox(group, 'crayfish-garlic', 0.034, 0.007, 0.028, -0.010, 0.054, -0.022, 0xe8c768);
  }

  return {
    foodKind: 'spicy-crayfish',
    contactAnchor: new THREE.Vector3(0, 0.064, 0),
    halfDepth: 0.066,
    halfHeight: 0.050,
    tiltX: 0.02,
    mouthClearance: 0.034,
    twoHanded: true,
  };
}

function buildTofuCupProp(group, spec) {
  makePropBox(group, 'tofu-cup-body', 0.106, 0.092, 0.106, 0, 0.046, 0, 0xb66b43);
  makePropBox(group, 'tofu-cup-rim', 0.122, 0.018, 0.122, 0, 0.094, 0, 0xe3b482);
  const pieces = Math.max(0, Math.min(3, spec.biteCount));
  const offsets = [[-0.022, 0.106, 0.012], [0.024, 0.108, -0.014], [-0.004, 0.112, -0.022]];
  for (let i = 0; i < pieces; i += 1) {
    const [ox, oy, oz] = offsets[i];
    makePropBox(group, `tofu-piece-${i}`, 0.042, 0.030, 0.042, ox, oy, oz, i % 2 === 0 ? 0x392521 : 0x4a3024);
  }
  if (spec.selections.includes('chili')) {
    makePropBox(group, 'tofu-chili', 0.024, 0.008, 0.024, 0.012, 0.124, -0.008, 0xc8371f);
  }
  if (spec.selections.includes('cilantro')) {
    makePropBox(group, 'tofu-cilantro', 0.022, 0.008, 0.020, -0.016, 0.124, 0.008, 0x458b42);
  }
  if (spec.selections.includes('garlic-water')) {
    makePropBox(group, 'tofu-garlic-broth', 0.088, 0.006, 0.088, 0, 0.096, 0, 0xc79d58);
  }
  return {
    foodKind: 'tofu-cup',
    contactAnchor: new THREE.Vector3(0, 0.118, 0),
    halfDepth: 0.062,
    halfHeight: 0.062,
    tiltX: 0.04,
    mouthClearance: 0.032,
    twoHanded: true,
  };
}

function buildNoodleBowlProp(group, spec) {
  makePropBox(group, 'noodle-bowl-base', 0.148, 0.056, 0.148, 0, 0.028, 0, 0x2f827f);
  makePropBox(group, 'noodle-bowl-rim', 0.184, 0.034, 0.184, 0, 0.066, 0, 0xe6dbb6);
  const brothY = 0.072 + 0.012 * spec.fillRatio;
  makePropBox(group, 'noodle-broth', 0.152, 0.012, 0.152, 0, brothY, 0, 0xc48143);
  const strandW = spec.noodleStyle === 'round' ? 0.014 : 0.024;
  const strandCount = Math.max(1, Math.min(3, spec.biteCount));
  for (let i = 0; i < strandCount; i += 1) {
    makePropBox(
      group,
      `noodle-strand-${i}`,
      0.110,
      0.012,
      strandW,
      (i - 1) * 0.012,
      brothY + 0.010,
      (i - 1) * 0.028,
      0xf6df9d,
    );
  }
  const topping = spec.selections[0] ?? 'plain';
  if (topping === 'chili-pork') {
    makePropBox(group, 'noodle-topping-chili-pork', 0.054, 0.016, 0.046, 0.020, brothY + 0.016, -0.016, 0xa83823);
  } else if (topping === 'shredded-pork') {
    makePropBox(group, 'noodle-topping-shredded-pork', 0.054, 0.014, 0.044, -0.018, brothY + 0.016, 0.012, 0xb87f56);
  } else if (topping === 'pickled-long-beans') {
    makePropBox(group, 'noodle-topping-beans', 0.052, 0.014, 0.044, 0.018, brothY + 0.016, 0.014, 0x7b8f3e);
  }
  return {
    foodKind: 'noodle-bowl',
    contactAnchor: new THREE.Vector3(0, brothY + 0.020, 0),
    halfDepth: 0.094,
    halfHeight: 0.050,
    tiltX: 0.03,
    mouthClearance: 0.038,
    twoHanded: true,
  };
}

export function buildFoodMainProp(mount, visualOrSpec, options = {}) {
  const spec = visualOrSpec?.signature ? visualOrSpec : normalizeFoodPropSpec(visualOrSpec, options);
  if (!spec) {
    disposeObject3D(mount);
    mount.userData.visual = null;
    mount.userData.propSignature = null;
    mount.userData.foodMeta = null;
    return null;
  }
  if (mount.userData.propSignature === spec.signature && mount.userData.visual === spec.heldVisual) {
    return mount.userData.foodMeta ?? null;
  }
  disposeObject3D(mount);
  const group = new THREE.Group();
  group.name = `food-prop-${spec.heldVisual}`;
  let meta;
  if (spec.heldVisual === 'tea-cup') meta = buildMilkTeaProp(group, spec);
  else if (spec.heldVisual === 'sugar-oil-baba') meta = buildBabaProp(group, spec);
  else if (spec.heldVisual === 'spicy-crayfish') meta = buildCrayfishProp(group, spec);
  else if (spec.heldVisual === 'tofu-cup') meta = buildTofuCupProp(group, spec);
  else meta = buildNoodleBowlProp(group, spec);

  mount.add(group);
  mount.userData.visual = spec.heldVisual;
  mount.userData.propSignature = spec.signature;
  mount.userData.foodMeta = meta;
  return meta;
}

/**
 * Builds or clears the off-hand utensil/bite prop (skewer+baba, crayfish, tissue, chopsticks, etc.).
 */
export function buildFoodOffHandProp(mount, offHandMode, spec, stickyStretch = 0) {
  if (!mount) return null;
  if (!offHandMode || offHandMode === 'none') {
    if (mount.children.length > 0) disposeObject3D(mount);
    mount.userData.offHandSignature = null;
    mount.userData.offHandMeta = null;
    mount.visible = false;
    return null;
  }
  const stretchBucket = Math.round(Math.max(0, Math.min(1, stickyStretch)) * 10);
  const sig = `${offHandMode}|${spec?.noodleStyle ?? ''}|${spec?.selections?.[0] ?? ''}|${stretchBucket}`;
  if (mount.userData.offHandSignature === sig && mount.children.length > 0) {
    mount.visible = true;
    return mount.userData.offHandMeta ?? null;
  }
  disposeObject3D(mount);
  const group = new THREE.Group();
  group.name = `food-offhand-${offHandMode}`;
  let contactAnchor = new THREE.Vector3(0, 0.085, -0.05);

  if (offHandMode === 'baba-skewer') {
    makePropBox(group, 'offhand-skewer-stick', 0.008, 0.130, 0.008, 0, 0.058, -0.018, 0xd8c28c, { rotX: -0.35 });
    makePropBox(group, 'offhand-baba-bite', 0.036, 0.026, 0.036, 0, 0.114, -0.044, 0xc97c31);
    if (stickyStretch > 0.05) {
      const len = 0.022 + 0.042 * stickyStretch;
      makePropBox(group, 'offhand-baba-sugar-thread', 0.007, 0.007, len, 0, 0.116, -0.058 - len / 2, 0xd88c34);
    }
    contactAnchor = new THREE.Vector3(0, 0.114, -0.052);
  } else if (offHandMode === 'crayfish-peel') {
    makePropBox(group, 'offhand-crayfish-shell', 0.028, 0.020, 0.054, 0, 0.028, -0.022, 0xc9351e);
    makePropBox(group, 'offhand-crayfish-claw', 0.014, 0.012, 0.022, 0.014, 0.032, -0.044, 0xe24e30);
    contactAnchor = new THREE.Vector3(0, 0.028, -0.026);
  } else if (offHandMode === 'crayfish-tail') {
    makePropBox(group, 'offhand-crayfish-meat', 0.022, 0.018, 0.036, 0, 0.042, -0.030, 0xf2b59a);
    makePropBox(group, 'offhand-crayfish-tail-tip', 0.018, 0.012, 0.014, 0, 0.042, -0.010, 0xd94526);
    contactAnchor = new THREE.Vector3(0, 0.044, -0.044);
  } else if (offHandMode === 'cleanup-tissue') {
    makePropBox(group, 'offhand-tissue', 0.056, 0.048, 0.014, 0, 0.034, -0.018, 0xf5f5f2);
    contactAnchor = new THREE.Vector3(0, 0.034, -0.020);
  } else if (offHandMode === 'tofu-skewer') {
    makePropBox(group, 'offhand-tofu-stick', 0.007, 0.124, 0.007, 0, 0.056, -0.018, 0xd8c28c, { rotX: -0.35 });
    makePropBox(group, 'offhand-tofu-bite', 0.036, 0.026, 0.036, 0, 0.110, -0.044, 0x392521);
    contactAnchor = new THREE.Vector3(0, 0.110, -0.050);
  } else if (offHandMode === 'noodle-chopsticks') {
    makePropBox(group, 'offhand-chopstick-a', 0.006, 0.155, 0.006, -0.007, 0.068, -0.022, 0xc9a36a, { rotX: -0.45 });
    makePropBox(group, 'offhand-chopstick-b', 0.006, 0.155, 0.006, 0.007, 0.068, -0.022, 0xc9a36a, { rotX: -0.40 });
    const strandW = spec?.noodleStyle === 'round' ? 0.014 : 0.022;
    makePropBox(group, 'offhand-noodle-bundle', strandW, 0.044, 0.014, 0, 0.112, -0.058, 0xf6df9d);
    contactAnchor = new THREE.Vector3(0, 0.122, -0.062);
  }

  mount.add(group);
  mount.visible = true;
  mount.userData.offHandSignature = sig;
  mount.userData.offHandMeta = { contactAnchor, mode: offHandMode };
  return mount.userData.offHandMeta;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function resolveTimeline(foodKind, stepKind) {
  if (foodKind === 'deliver') return FOOD_ACTION_TIMINGS.deliver.deliver;
  const group = FOOD_ACTION_TIMINGS[foodKind];
  if (!group) return null;
  if (stepKind && Object.hasOwn(group, stepKind)) return group[stepKind];
  const keys = Object.keys(group);
  return keys.length ? group[keys[0]] : null;
}

function defaultStepKindFor(foodKind, event) {
  if (event?.stepKind) return event.stepKind;
  if (foodKind === 'tea-cup') return event?.isLastBite ? 'finish' : 'sip';
  if (foodKind === 'sugar-oil-baba') return event?.isLastBite ? 'finish' : 'chew';
  if (foodKind === 'spicy-crayfish') return event?.isLastBite ? 'cleanup' : 'eat';
  if (foodKind === 'noodle-bowl') return event?.isLastBite ? 'finish' : 'slurp';
  return event?.isLastBite ? 'finish' : 'bite';
}

function phaseAt(timeline, elapsed) {
  let acc = 0;
  for (let i = 0; i < timeline.length; i += 1) {
    const seg = timeline[i];
    const nextAcc = acc + seg.duration;
    if (elapsed < nextAcc || i === timeline.length - 1) {
      return {
        phase: seg.phase,
        phaseProgress: Math.max(0, Math.min(1, (elapsed - acc) / Math.max(1e-6, seg.duration))),
        index: i,
      };
    }
    acc = nextAcc;
  }
  return { phase: 'idle', phaseProgress: 0, index: -1 };
}

/**
 * Deterministic controller for character food-holding and eating/drinking animations.
 */
export function createFoodActionController() {
  let heldSpec = null;
  let heldState = 'none';
  let activeAction = null;
  let handsMessy = false;
  let cleanedUp = false;
  let suspended = false;
  let suspendedReason = null;
  let lastInterrupted = null;

  function totalDurationOf(timeline) {
    return timeline.reduce((sum, seg) => sum + seg.duration, 0);
  }

  function clearAction() {
    activeAction = null;
  }

  function startAction(foodKind, stepKind, event = {}, snapshotSpec = null) {
    const timeline = resolveTimeline(foodKind, stepKind);
    if (!timeline) return false;
    const duration = totalDurationOf(timeline);
    activeAction = {
      foodKind,
      stepKind,
      timeline,
      duration,
      elapsed: 0,
      phase: timeline[0].phase,
      phaseProgress: 0,
      isLastBite: Boolean(event.isLastBite),
      slurpCue: event.slurpCue ?? null,
      actionCue: event.actionCue ?? null,
      propSpec: snapshotSpec ?? heldSpec,
    };
    if (event.handsMessy !== undefined) handsMessy = Boolean(event.handsMessy);
    if (event.cleanedUp !== undefined) {
      cleanedUp = Boolean(event.cleanedUp);
      if (cleanedUp) handsMessy = false;
    }
    return true;
  }

  function setHeld(held, nextHeldState = null) {
    const prevSpec = heldSpec;
    const normalized = normalizeFoodPropSpec(held);
    heldSpec = normalized;
    if (typeof nextHeldState === 'string') {
      heldState = nextHeldState;
    } else {
      heldState = normalized ? 'held' : 'none';
    }
    if (!normalized && (heldState === 'none' || heldState === 'stowed' || heldState === 'interrupted')) {
      if (heldState === 'interrupted') {
        lastInterrupted = prevSpec;
      }
      clearAction();
      handsMessy = false;
      cleanedUp = false;
    } else if (normalized && (heldState === 'held' || heldState === 'eating' || heldState === 'last-bite')) {
      // Restored or newly held item
      if (prevSpec && prevSpec.heldVisual !== normalized.heldVisual) {
        clearAction();
        handsMessy = false;
        cleanedUp = false;
      }
    }
    return getState();
  }

  function triggerEvent(event, heldOverride = undefined) {
    if (!event || typeof event !== 'object') return false;
    const type = event.type;
    const beforeSpec = heldOverride !== undefined
      ? (normalizeFoodPropSpec(heldOverride) ?? heldSpec)
      : heldSpec;

    if (type === 'interrupt') {
      lastInterrupted = beforeSpec;
      heldSpec = null;
      heldState = 'interrupted';
      clearAction();
      handsMessy = false;
      cleanedUp = false;
      return true;
    }
    if (type === 'stow') {
      heldSpec = null;
      heldState = 'stowed';
      clearAction();
      handsMessy = false;
      cleanedUp = false;
      return true;
    }
    if (type === 'deliver') {
      const deliverSpec = normalizeFoodPropSpec(event.deliveredItem ?? beforeSpec);
      heldSpec = null;
      heldState = 'delivered';
      handsMessy = false;
      cleanedUp = false;
      return startAction('deliver', 'deliver', event, deliverSpec);
    }
    if (type === 'serve' || type === 'hold' || type === 'restore') {
      const incoming = event.item !== undefined ? event.item : heldOverride;
      if (incoming === null) {
        heldSpec = null;
        heldState = 'none';
        clearAction();
        handsMessy = false;
        cleanedUp = false;
        return true;
      }
      if (incoming) {
        const nextSpec = normalizeFoodPropSpec(incoming);
        heldSpec = nextSpec;
        heldState = event.heldState ?? (nextSpec ? 'held' : 'none');
        clearAction();
        if (type === 'restore') lastInterrupted = null;
        return Boolean(nextSpec);
      }
      return false;
    }
    if (type === 'bite') {
      const visual = event.heldVisual ?? beforeSpec?.heldVisual;
      if (!visual || !FOOD_VISUAL_SET.has(visual)) return false;
      const stepKind = defaultStepKindFor(visual, event);
      // Keep a visual snapshot for the finishing bite so the prop stays visible during the final animation
      const actionSpec = beforeSpec ?? normalizeFoodPropSpec(visual, { biteCount: Math.max(1, (event.remainingBites ?? 0) + 1) });
      return startAction(visual, stepKind, event, actionSpec);
    }
    return false;
  }

  function sync(state, event = null) {
    const prevHeld = heldSpec;
    if (state && typeof state === 'object') {
      const nextSpec = normalizeFoodPropSpec(state.held);
      const nextState = typeof state.heldState === 'string'
        ? state.heldState
        : (nextSpec ? 'held' : 'none');
      // On last bite, food-play sets state.held = null and heldState = 'finished'.
      // We still want to play the final bite animation using prevHeld before clearing.
      heldSpec = nextSpec;
      heldState = nextState;
      if (nextState === 'interrupted' || nextState === 'stowed' || nextState === 'none') {
        if (nextState === 'interrupted') lastInterrupted = prevHeld;
        if (!event || (event.type !== 'bite' && event.type !== 'deliver')) {
          clearAction();
          handsMessy = false;
          cleanedUp = false;
        }
      }
    }
    if (event && typeof event === 'object') {
      if (event.type === 'bite') {
        const visual = event.heldVisual ?? prevHeld?.heldVisual ?? heldSpec?.heldVisual;
        const propSnapshot = prevHeld && prevHeld.heldVisual === visual
          ? prevHeld
          : (heldSpec ?? normalizeFoodPropSpec(visual, { biteCount: Math.max(1, (event.remainingBites ?? 0) + 1) }));
        triggerEvent(event, propSnapshot);
      } else if (event.type === 'deliver') {
        triggerEvent(event, event.deliveredItem ?? prevHeld);
      } else if (event.type === 'interrupt' || event.type === 'stow' || event.type === 'restore' || event.type === 'hold' || event.type === 'serve') {
        // State snapshot already applied above; only reset/clear action as needed
        if (event.type === 'interrupt') {
          lastInterrupted = prevHeld;
          clearAction();
          handsMessy = false;
          cleanedUp = false;
        } else if (event.type === 'stow') {
          clearAction();
          handsMessy = false;
          cleanedUp = false;
        } else if (event.type === 'restore' || event.type === 'hold' || event.type === 'serve') {
          clearAction();
          if (event.type === 'restore') lastInterrupted = null;
        }
      }
    }
    return getState();
  }

  function step(dt = 0, { suppressed: nextSuppressed = false, reason = null } = {}) {
    suspended = Boolean(nextSuppressed);
    suspendedReason = suspended ? (reason ?? 'suppressed') : null;
    if (suspended || !activeAction) return getState();
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (safeDt === 0) return getState();
    activeAction.elapsed += safeDt;
    if (activeAction.elapsed >= activeAction.duration) {
      if (activeAction.stepKind === 'cleanup') {
        handsMessy = false;
        cleanedUp = true;
      }
      clearAction();
      return getState();
    }
    const info = phaseAt(activeAction.timeline, activeAction.elapsed);
    activeAction.phase = info.phase;
    activeAction.phaseProgress = info.phaseProgress;
    return getState();
  }

  function getActivePropSpec() {
    if (activeAction?.propSpec) return activeAction.propSpec;
    return heldSpec;
  }

  function getOffHandMode() {
    if (!activeAction || suspended) return 'none';
    const { foodKind, stepKind, phase } = activeAction;
    if (foodKind === 'sugar-oil-baba') {
      return 'baba-skewer';
    }
    if (foodKind === 'spicy-crayfish') {
      if (stepKind === 'peel') return 'crayfish-peel';
      if (stepKind === 'eat') return 'crayfish-tail';
      if (stepKind === 'cleanup') return phase === 'cleanup' ? 'cleanup-tissue' : 'none';
    }
    if (foodKind === 'tofu-cup') return 'tofu-skewer';
    if (foodKind === 'noodle-bowl') return 'noodle-chopsticks';
    return 'none';
  }

  function getStickyStretch() {
    if (!activeAction || activeAction.foodKind !== 'sugar-oil-baba') return 0;
    if (activeAction.phase === 'sticky-pull') {
      return Math.sin(activeAction.phaseProgress * Math.PI);
    }
    return 0;
  }

  function isHoldingOrActing() {
    return Boolean(heldSpec || activeAction);
  }

  /**
   * Computes IK hand targets, wrist tilts, head nod, and facial expression for the current frame.
   * All coordinates are in character `rig` local space (character faces -Z).
   */
  function evaluatePose({ body, mouthLocalInRig, mainPropMeta, offHandPropMeta } = {}) {
    const propSpec = getActivePropSpec();
    if (!propSpec || suspended) {
      return {
        active: false,
        acting: false,
        rightTarget: null,
        leftTarget: null,
        rightWristEuler: null,
        leftWristEuler: null,
        headPitch: 0,
        expression: null,
        offHandMode: 'none',
        stickyStretch: 0,
      };
    }

    const shoulderY = body?.shoulderY ?? 1.42;
    const shoulderX = body?.shoulderX ?? 0.189;
    const chestDepth = body?.chestDepth ?? 0.231;
    const upperArm = body?.upperArm ?? 0.265;
    const forearm = body?.forearm ?? 0.305;
    const maxArmReach = (upperArm + forearm) * 0.94;
    const minArmReach = Math.abs(upperArm - forearm) + 0.05;

    const mouth = mouthLocalInRig
      ? mouthLocalInRig.clone()
      : new THREE.Vector3(0, (body?.crownY ?? 1.74) - 0.206, -(body?.headDepth ?? 0.181) * 0.51);

    // Safe front-of-chest hold anchor (never intersects torso)
    const propHalfDepth = mainPropMeta?.halfDepth ?? 0.06;
    const chestSafeZ = -(chestDepth * 0.5 + propHalfDepth + 0.09);
    const rightHoldPos = new THREE.Vector3(
      shoulderX * 0.62,
      shoulderY - 0.24,
      chestSafeZ,
    );

    const clampReach = (shoulderPos, targetPos) => {
      const delta = targetPos.clone().sub(shoulderPos);
      const len = delta.length();
      if (len > maxArmReach) {
        delta.multiplyScalar(maxArmReach / len);
        return shoulderPos.clone().add(delta);
      }
      if (len < minArmReach) {
        if (len < 1e-5) delta.set(0, -minArmReach, -0.05).normalize().multiplyScalar(minArmReach);
        else delta.multiplyScalar(minArmReach / len);
        return shoulderPos.clone().add(delta);
      }
      return targetPos;
    };

    const rightShoulder = new THREE.Vector3(shoulderX, shoulderY, 0);
    const leftShoulder = new THREE.Vector3(-shoulderX, shoulderY, 0);
    const streetHandOffset = new THREE.Vector3(0, 0.02, -0.043);
    const offHandOffset = new THREE.Vector3(0, 0.02, -0.043);

    // Idle holding pose (no active bite/sip/peel action)
    if (!activeAction) {
      return {
        active: true,
        acting: false,
        rightTarget: clampReach(rightShoulder, rightHoldPos),
        leftTarget: null,
        rightWristEuler: new THREE.Euler(mainPropMeta?.tiltX ? mainPropMeta.tiltX * 0.2 : 0.03, 0, 0),
        leftWristEuler: null,
        headPitch: 0,
        expression: null,
        offHandMode: 'none',
        stickyStretch: 0,
      };
    }

    const { foodKind, phase, phaseProgress, isLastBite } = activeAction;
    const offHandMode = getOffHandMode();
    const stickyStretch = getStickyStretch();

    // 1. Deliver handoff animation
    if (foodKind === 'deliver') {
      const k = phase === 'deliver' ? smoothstep(0, 1, phaseProgress) : 1 - smoothstep(0, 1, phaseProgress);
      const deliverPos = new THREE.Vector3(
        shoulderX * 0.40,
        shoulderY - 0.10,
        chestSafeZ - 0.22 * k,
      );
      return {
        active: true,
        acting: true,
        rightTarget: clampReach(rightShoulder, rightHoldPos.clone().lerp(deliverPos, k)),
        leftTarget: null,
        rightWristEuler: new THREE.Euler(0.05 * k, 0, 0),
        leftWristEuler: null,
        headPitch: -0.08 * k,
        expression: { eyes: 'happy', mouth: 'smile' },
        offHandMode: 'none',
        stickyStretch: 0,
      };
    }

    // 2. Milk tea (raise -> sip -> lower)
    if (foodKind === 'tea-cup') {
      const anchor = mainPropMeta?.contactAnchor ?? new THREE.Vector3(0, 0.19, -0.015);
      const clearance = mainPropMeta?.mouthClearance ?? 0.030;
      const cupTilt = mainPropMeta?.tiltX ?? 0.14;
      // Target point in rig space where straw tip / rim meets front of mouth safely (never penetrates face)
      const sipAnchorTarget = new THREE.Vector3(
        0.008,
        mouth.y - 0.004,
        mouth.z - clearance - 0.014,
      );
      // Compute palm target so that palm + streetHandOffset + anchor == sipAnchorTarget
      const sipPalmTarget = sipAnchorTarget.clone().sub(streetHandOffset).sub(anchor);
      // Guarantee cup body stays in front of nose/head
      const minSafePalmZ = mouth.z - (mainPropMeta?.halfDepth ?? 0.04) - 0.055;
      if (sipPalmTarget.z > minSafePalmZ) sipPalmTarget.z = minSafePalmZ;

      let blend = 0;
      let tilt = 0.03;
      let headPitch = 0;
      let expression = { eyes: 'neutral', mouth: 'neutral' };
      if (phase === 'raise') {
        blend = smoothstep(0, 1, phaseProgress);
        tilt = 0.03 + cupTilt * blend;
        headPitch = -0.06 * blend;
        expression = blend > 0.55 ? { eyes: 'neutral', mouth: 'o' } : { eyes: 'neutral', mouth: 'neutral' };
      } else if (phase === 'sip') {
        blend = 1;
        const sipWave = Math.sin(phaseProgress * Math.PI);
        tilt = cupTilt + (isLastBite ? 0.10 : 0.04) * sipWave;
        headPitch = isLastBite ? (0.08 * sipWave - 0.04) : (-0.06 - 0.03 * sipWave);
        expression = { eyes: isLastBite ? 'happy' : 'squint', mouth: 'slurp' };
      } else {
        blend = 1 - smoothstep(0, 1, phaseProgress);
        tilt = 0.03 + cupTilt * blend;
        headPitch = -0.06 * blend;
        expression = phaseProgress < 0.65 ? { eyes: 'happy', mouth: 'smile' } : { eyes: 'neutral', mouth: 'neutral' };
      }

      const rightTarget = clampReach(rightShoulder, rightHoldPos.clone().lerp(sipPalmTarget, blend));
      // For jumbo bucket, left hand gently steadies the lower side during raise/sip
      let leftTarget = null;
      if (mainPropMeta?.cupSize === 'bucket' && blend > 0.15) {
        const steadyPos = rightTarget.clone().add(new THREE.Vector3(-0.075, -0.015, 0.010));
        leftTarget = clampReach(leftShoulder, steadyPos);
      }
      return {
        active: true,
        acting: true,
        rightTarget,
        leftTarget,
        rightWristEuler: new THREE.Euler(tilt, 0, 0),
        leftWristEuler: leftTarget ? new THREE.Euler(0.05, 0, 0) : null,
        headPitch,
        expression,
        offHandMode: 'none',
        stickyStretch: 0,
      };
    }

    // 3. Two-handed street foods (baba, crayfish, tofu, noodles)
    const offAnchor = offHandPropMeta?.contactAnchor ?? new THREE.Vector3(0, 0.10, -0.048);
    const bowlHoldPos = new THREE.Vector3(
      shoulderX * 0.42,
      foodKind === 'noodle-bowl' ? shoulderY - 0.18 : shoulderY - 0.22,
      chestSafeZ - 0.02,
    );
    const leftRestPos = new THREE.Vector3(-shoulderX * 0.72, shoulderY - 0.30, chestSafeZ + 0.04);
    const pickTarget = bowlHoldPos.clone().add(new THREE.Vector3(-0.035, 0.055, -0.010));
    const eatMouthAnchor = new THREE.Vector3(
      -0.008,
      mouth.y - 0.006,
      mouth.z - (mainPropMeta?.mouthClearance ?? 0.032) - 0.014,
    );
    const eatPalmTarget = eatMouthAnchor.clone().sub(offHandOffset).sub(offAnchor);
    const minLeftPalmZ = mouth.z - 0.075;
    if (eatPalmTarget.z > minLeftPalmZ) eatPalmTarget.z = minLeftPalmZ;

    let rightPos = bowlHoldPos.clone();
    let leftPos = leftRestPos.clone();
    let rightTilt = 0.04;
    let leftTilt = 0.06;
    let leftYaw = 0;
    let headPitch = 0;
    let expression = { eyes: 'neutral', mouth: 'neutral' };

    if (phase === 'pick') {
      const k = smoothstep(0, 1, phaseProgress);
      leftPos.lerp(pickTarget, k);
      headPitch = -0.10 * k;
      leftTilt = 0.12 * k;
    } else if (phase === 'peel') {
      // Crayfish peeling: both hands meet safely in front of chest and twist gently
      const wave = Math.sin(phaseProgress * Math.PI * 3);
      const centerZ = chestSafeZ - 0.05;
      rightPos.set(0.055 + 0.012 * wave, shoulderY - 0.19, centerZ);
      leftPos.set(-0.055 - 0.012 * wave, shoulderY - 0.19 + 0.012 * Math.abs(wave), centerZ);
      rightTilt = 0.10 + 0.08 * wave;
      leftTilt = 0.10 - 0.08 * wave;
      leftYaw = 0.16 * wave;
      headPitch = -0.18;
      expression = { eyes: 'determined', mouth: 'flat' };
    } else if (phase === 'cleanup') {
      // Wiping spicy oil off fingers with tissue in front of chest
      const wipe = Math.sin(phaseProgress * Math.PI * 4);
      const centerZ = chestSafeZ - 0.04;
      rightPos.set(0.042, shoulderY - 0.21, centerZ);
      leftPos.set(-0.018 + 0.036 * wipe, shoulderY - 0.20, centerZ - 0.01);
      leftTilt = 0.10;
      headPitch = -0.12;
      expression = phaseProgress > 0.65 ? { eyes: 'happy', mouth: 'smile' } : { eyes: 'neutral', mouth: 'neutral' };
    } else if (phase === 'to-mouth') {
      const k = smoothstep(0, 1, phaseProgress);
      leftPos.copy(pickTarget).lerp(eatPalmTarget, k);
      if (foodKind === 'noodle-bowl') {
        rightPos.y += 0.04 * k;
      }
      leftTilt = 0.12 + 0.10 * k;
      headPitch = -0.10 + 0.04 * k;
      expression = k > 0.45 ? { eyes: 'neutral', mouth: 'open' } : { eyes: 'neutral', mouth: 'neutral' };
    } else if (phase === 'sticky-pull') {
      // Pull skewer forward gently while stretching caramel thread
      const pull = Math.sin(phaseProgress * Math.PI);
      leftPos.copy(eatPalmTarget).add(new THREE.Vector3(-0.012 * pull, -0.008 * pull, -0.048 * pull));
      leftTilt = 0.22 - 0.08 * pull;
      headPitch = 0.05 * pull;
      expression = { eyes: 'happy', mouth: pull > 0.35 ? 'slurp' : 'o' };
    } else if (phase === 'slurp') {
      const slurpWave = Math.sin(phaseProgress * Math.PI * 2);
      leftPos.copy(eatPalmTarget).add(new THREE.Vector3(0, 0.016 * Math.abs(slurpWave), -0.010));
      rightPos.y += 0.045;
      leftTilt = 0.20;
      headPitch = -0.08 + 0.04 * slurpWave;
      expression = { eyes: 'squint', mouth: 'slurp' };
    } else if (phase === 'chew') {
      const chewCycle = Math.sin(phaseProgress * Math.PI * 4);
      const drop = smoothstep(0, 0.35, phaseProgress);
      leftPos.copy(eatPalmTarget).lerp(pickTarget, 0.55 * drop);
      leftTilt = 0.14 * (1 - 0.4 * drop);
      headPitch = -0.04 + 0.03 * chewCycle;
      expression = {
        eyes: 'happy',
        mouth: chewCycle > 0 ? 'smile' : 'o',
      };
    } else if (phase === 'retract') {
      const k = smoothstep(0, 1, phaseProgress);
      leftPos.copy(pickTarget).lerp(leftRestPos, k);
      leftTilt = 0.10 * (1 - k);
      headPitch = -0.04 * (1 - k);
      expression = k < 0.55 ? { eyes: 'happy', mouth: 'smile' } : { eyes: 'neutral', mouth: 'neutral' };
    }

    return {
      active: true,
      acting: true,
      rightTarget: clampReach(rightShoulder, rightPos),
      leftTarget: clampReach(leftShoulder, leftPos),
      rightWristEuler: new THREE.Euler(rightTilt, 0, 0),
      leftWristEuler: new THREE.Euler(leftTilt, leftYaw, 0),
      headPitch,
      expression,
      offHandMode,
      stickyStretch,
    };
  }

  function getState() {
    const propSpec = getActivePropSpec();
    return Object.freeze({
      heldVisual: propSpec?.heldVisual ?? null,
      heldState,
      active: Boolean(propSpec && !suspended),
      acting: Boolean(activeAction && !suspended),
      suspended,
      suspendedReason,
      foodKind: activeAction?.foodKind ?? propSpec?.heldVisual ?? null,
      stepKind: activeAction?.stepKind ?? null,
      phase: activeAction ? activeAction.phase : (heldSpec ? 'hold' : 'idle'),
      phaseProgress: activeAction ? activeAction.phaseProgress : 0,
      elapsed: activeAction ? activeAction.elapsed : 0,
      duration: activeAction ? activeAction.duration : 0,
      isLastBite: activeAction ? activeAction.isLastBite : false,
      handsMessy,
      cleanedUp,
      offHandMode: getOffHandMode(),
      cupSize: propSpec?.milkTea?.cupSize ?? null,
      interruptedVisual: lastInterrupted?.heldVisual ?? null,
    });
  }

  return {
    sync,
    setHeld,
    triggerEvent,
    step,
    evaluatePose,
    getState,
    getActivePropSpec,
    getOffHandMode,
    getStickyStretch,
    isHoldingOrActing,
  };
}
