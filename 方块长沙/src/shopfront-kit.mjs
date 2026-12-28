// Procedural 3D shopfront kit planner for ground-floor commercial spans, plus
// real OSM POI-aligned 3D storefront signs and residential gate steles (WP-R6).
// Procedural kit dimensions/palettes are authored estimates; aligned OSM signs
// strictly use real named OSM POI records without fabricating names or coords.

import {
  STOREFRONT_PROVENANCE,
  buildAlignedStorefrontSigns,
  classifyStorefrontPalette,
  computeStorefrontEmissiveIntensity,
  hasVerifiedOsmSource,
} from './real-storefront-signs.mjs';
import { computeBuildingEntrance } from './world/retail-frontage.mjs';
import { classifyRetail } from './world/retail-classifier.mjs';

export const OSM_SIGN_TEXTURE_ANISOTROPY = 4;

const SEAT = 0.025; // Sink back face into the wall to avoid coplanar z-fighting.
const MIN_SPAN_LENGTH = 3.0;
const MIN_SHOP_WIDTH = 3.0;
const MAX_SHOP_WIDTH = 8.0;
const MAX_SHOPS_PER_SPAN = 3;
const GROUND_BOTTOM_TOLERANCE = 0.5;
const DOOR_CLEARANCE_HALF_WIDTH = 1.35;
const DOOR_CLEARANCE_HEIGHT = 2.5;
const MIN_AWNING_CLEARANCE = 2.5;
const MAX_AWNING_PROJECTION = 1.4;
const MIN_WALL_HEIGHT_FOR_SHOPFRONT = 3.7;

export const SHOPFRONT_KIT_KINDS = Object.freeze([
  'shop-fascia',
  'shop-glyph',
  'shop-fascia-trim',
  'awning-cloth',
  'awning-glass',
  'awning-rod',
  'awning-tin',
  'awning-rib',
  'blade-sign',
  'blade-bracket',
  'shutter-box',
  'shop-pier',
  'shop-ac-unit',
]);

export const SHOPFRONT_KIT_LIMITS = Object.freeze({
  perShop: 40,
  perBuilding: 120,
});

// Fallback per-kind hex colours (low-saturation authored estimates) for relief batches.
export const SHOPFRONT_KIT_DEFAULT_COLOURS = Object.freeze({
  'shop-fascia': 0xc8a472,
  'shop-glyph': 0x2f2b28,
  'shop-fascia-trim': 0x56595c,
  'awning-cloth': 0x9c4b3f,
  'awning-glass': 0x7e99a6,
  'awning-rod': 0x5c6268,
  'awning-tin': 0x5a6b73,
  'awning-rib': 0x454c52,
  'blade-sign': 0xd0b078,
  'blade-bracket': 0x4b5056,
  'shutter-box': 0x7d8286,
  'shop-pier': 0x8e867c,
  'shop-ac-unit': 0xb5b8b4,
});

// Low-saturation stylized palettes per shopfront style (each >= 4 colours, no brand replicas).
export const SHOPFRONT_STYLE_PALETTES = Object.freeze({
  'old-street': Object.freeze({
    estimated: true,
    provenance: 'authored-estimate',
    fascia: Object.freeze([0x6b322c, 0x5c362e, 0x764134, 0x4f352e]),
    trim: Object.freeze([0xb3945b, 0xa88a54, 0x9c7f4d, 0x8c7347]),
    glyph: Object.freeze([0xdcc99c, 0xd4be8e, 0x2c2420, 0x3b2c25]),
    awningA: Object.freeze([0x7b3b34, 0x4c5d58, 0x6b4d3e, 0x525d66]),
    awningB: Object.freeze([0xc6b89e, 0xbab09b, 0xc2b296, 0xb2aba0]),
    pier: Object.freeze([0x6e6258, 0x7a6d61, 0x635850, 0x837669]),
    shutter: Object.freeze([0x6b6864, 0x76726d, 0x5e5d5a, 0x817d77]),
    blade: Object.freeze([0x753830, 0x623b32, 0x824738, 0x573b34]),
  }),
  modern: Object.freeze({
    estimated: true,
    provenance: 'authored-estimate',
    fascia: Object.freeze([0xd4d0c7, 0xc7c9c6, 0xcfcac0, 0xbec2c4]),
    trim: Object.freeze([0x494d52, 0x55595e, 0x3e4247, 0x5f6368]),
    glyph: Object.freeze([0x33373c, 0x41464c, 0x2b2f33, 0x4b5057]),
    awningA: Object.freeze([0x5a6872, 0x677278, 0x505b63, 0x72787a]),
    awningB: Object.freeze([0xc4c7c5, 0xbac0c2, 0xcacbc6, 0xb4b8ba]),
    pier: Object.freeze([0x7c7e80, 0x8a8b89, 0x707375, 0x93928d]),
    shutter: Object.freeze([0x84888c, 0x787d82, 0x8e9194, 0x6d7278]),
    blade: Object.freeze([0xc9ccc8, 0xd2cec4, 0xbec4c6, 0xc6c3ba]),
  }),
  snack: Object.freeze({
    estimated: true,
    provenance: 'authored-estimate',
    fascia: Object.freeze([0xc99c57, 0xc7844d, 0xd0a864, 0xbe7b4a]),
    trim: Object.freeze([0x693a2c, 0x5c362a, 0x784433, 0x4d332b]),
    glyph: Object.freeze([0x3a261d, 0x4a2d21, 0x2d1f19, 0x573426]),
    awningA: Object.freeze([0x9e463b, 0x8f3e35, 0xa65242, 0x853b34]),
    awningB: Object.freeze([0xd2c3a4, 0xc9b998, 0xd6c8ac, 0xc1b08f]),
    pier: Object.freeze([0x8d7f70, 0x827466, 0x968978, 0x776a5e]),
    shutter: Object.freeze([0x7b7873, 0x86837d, 0x6f6d69, 0x8e8a83]),
    blade: Object.freeze([0xc99650, 0xc47e49, 0xd1a460, 0xbb7445]),
  }),
  service: Object.freeze({
    estimated: true,
    provenance: 'authored-estimate',
    fascia: Object.freeze([0x5a788c, 0x577c6e, 0x637f90, 0x5e8275]),
    trim: Object.freeze([0x50585e, 0x5b6469, 0x464f54, 0x666f74]),
    glyph: Object.freeze([0xd8dcd9, 0xcfd5d2, 0x2a3338, 0x2f3b36]),
    awningA: Object.freeze([0x4c687a, 0x4b6e62, 0x577182, 0x527468]),
    awningB: Object.freeze([0xc4cac8, 0xbac3c1, 0xc9cecb, 0xb4bdbb]),
    pier: Object.freeze([0x7f8486, 0x8b8f8e, 0x74797b, 0x929695]),
    shutter: Object.freeze([0x81878b, 0x767c80, 0x8b9094, 0x6e7478]),
    blade: Object.freeze([0x5e7d91, 0x5b8072, 0x678596, 0x618779]),
  }),
});

const STYLE_NAMES = Object.freeze(['old-street', 'modern', 'snack', 'service']);
const AWNING_TYPES = Object.freeze(['cloth', 'glass', 'tin']);

function safeHash(hashFn, ...ints) {
  let value;
  if (typeof hashFn === 'function') {
    value = hashFn(...ints);
  } else {
    // Deterministic fallback hash if caller omits ctx.hash
    let h = 2166136261 >>> 0;
    for (let i = 0; i < ints.length; i++) {
      h ^= (ints[i] | 0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    value = (h >>> 0) / 4294967296;
  }
  if (!Number.isFinite(value)) return 0;
  const frac = value % 1;
  return frac < 0 ? frac + 1 : frac;
}

function wallSeedId(wall) {
  if (!wall || typeof wall !== 'object') return 0;
  if (typeof wall.runId === 'number' && Number.isFinite(wall.runId)) return wall.runId | 0;
  if (typeof wall.runId === 'string') {
    let h = 0;
    for (let i = 0; i < wall.runId.length; i++) {
      h = (Math.imul(h, 31) + wall.runId.charCodeAt(i)) | 0;
    }
    return h;
  }
  if (Array.isArray(wall.a) && wall.a.length >= 2) {
    return (Math.round(wall.a[0] * 10) * 73856093) ^ (Math.round(wall.a[1] * 10) * 19349663);
  }
  return 0;
}

function pick(list, u) {
  const idx = Math.min(list.length - 1, Math.max(0, Math.floor(u * list.length)));
  return list[idx];
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Partition [from, to] into 1-3 shopfront bays of width [3m, 8m], aligning cuts
 * to bayStations where available.
 */
function partitionShops(from, to, bayStations, seed, wallId, hashFn) {
  const span = to - from;
  if (!(span >= MIN_SPAN_LENGTH)) return [];

  let count;
  if (span < MIN_SHOP_WIDTH * 2) {
    count = 1;
  } else if (span < MIN_SHOP_WIDTH * 3) {
    count = 2;
  } else if (span <= MAX_SHOP_WIDTH * 2) {
    count = safeHash(hashFn, seed, wallId, 11, 1) < 0.55 ? 3 : 2;
  } else {
    count = MAX_SHOPS_PER_SPAN;
  }

  // Clamp total covered width so every shop fits within [MIN_SHOP_WIDTH, MAX_SHOP_WIDTH].
  const maxCovered = count * MAX_SHOP_WIDTH;
  const usableSpan = Math.min(span, maxCovered);
  const start = from + (span - usableSpan) * 0.5;
  const end = start + usableSpan;

  if (count === 1) {
    return [[start, end]];
  }

  const stations = Array.isArray(bayStations)
    ? bayStations
      .filter((s) => Number.isFinite(s) && s > start + 0.1 && s < end - 0.1)
      .sort((a, b) => a - b)
    : [];

  const cuts = [start];
  let prev = start;
  for (let i = 1; i < count; i++) {
    const remaining = count - i;
    const minCut = Math.max(prev + MIN_SHOP_WIDTH, end - remaining * MAX_SHOP_WIDTH);
    const maxCut = Math.min(prev + MAX_SHOP_WIDTH, end - remaining * MIN_SHOP_WIDTH);
    const ideal = start + (usableSpan * i) / count;
    let chosen = Math.min(maxCut, Math.max(minCut, ideal));

    let bestDist = Infinity;
    for (let j = 0; j < stations.length; j++) {
      const s = stations[j];
      if (s < minCut - 1e-6 || s > maxCut + 1e-6) continue;
      const dist = Math.abs(s - ideal);
      if (dist < bestDist) {
        bestDist = dist;
        chosen = Math.min(maxCut, Math.max(minCut, s));
      }
    }
    cuts.push(chosen);
    prev = chosen;
  }
  cuts.push(end);

  const shops = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    if (b - a >= MIN_SHOP_WIDTH - 1e-6 && b - a <= MAX_SHOP_WIDTH + 1e-6) {
      shops.push([a, b]);
    }
  }
  return shops;
}

/**
 * Plan 3D ground-floor shopfront attachments (fascia lightbox, awning, blade sign,
 * shutter box, door piers, optional AC unit) for a single visible wall span.
 *
 * Pure function: does not mutate ctx and produces no Three.js Lights or scene objects.
 * Returns Box[]: { centre: [x, y, z], size: [w, h, d], yaw, kind, glow?: boolean, colour?: number }.
 */
export function planShopfrontKit(ctx) {
  if (!ctx || typeof ctx !== 'object') return [];
  if (ctx.storefront !== true) return [];
  if (typeof ctx.point !== 'function') return [];

  const {
    wall,
    from,
    to,
    wallTop,
    bottom,
    yaw,
    seed = 0,
    bayStations = [],
    hash,
    skipAwning = false,
  } = ctx;

  if (![from, to, wallTop, bottom, yaw].every(Number.isFinite)) return [];
  if (to - from < MIN_SPAN_LENGTH) return [];
  // Only generate on ground-floor spans.
  if (bottom < -GROUND_BOTTOM_TOLERANCE || bottom > GROUND_BOTTOM_TOLERANCE) return [];
  // Require enough vertical height above ground for fascia + shutter box.
  if (wallTop - bottom < MIN_WALL_HEIGHT_FOR_SHOPFRONT) return [];

  const wallId = wallSeedId(wall);
  const seedInt = Number.isFinite(seed) ? (seed | 0) : 0;
  const shops = partitionShops(from, to, bayStations, seedInt, wallId, hash);
  if (!shops.length) return [];

  const allBoxes = [];

  for (let shopIdx = 0; shopIdx < shops.length; shopIdx++) {
    if (allBoxes.length >= SHOPFRONT_KIT_LIMITS.perBuilding) break;

    const [shopFrom, shopTo] = shops[shopIdx];
    const shopWidth = shopTo - shopFrom;
    const shopMid = (shopFrom + shopTo) * 0.5;
    const shopBoxes = [];

    const h = (slot) => safeHash(hash, seedInt, wallId, shopIdx + 1, slot);

    const pushWallBox = (alongStart, alongEnd, yBottom, height, depthOut, kind, colour, glow = false) => {
      if (shopBoxes.length >= SHOPFRONT_KIT_LIMITS.perShop) return false;
      const a0 = Math.max(from, alongStart);
      const a1 = Math.min(to, alongEnd);
      const w = a1 - a0;
      if (!(w > 0.005) || !(height > 0.005) || !(depthOut > 0.005)) return false;
      const centre = ctx.point((a0 + a1) * 0.5, yBottom + height * 0.5, (depthOut - SEAT) * 0.5);
      if (!Array.isArray(centre) || centre.length !== 3 || !centre.every(Number.isFinite)) return false;
      const box = {
        centre,
        size: [w, height, depthOut + SEAT],
        yaw,
        kind,
        colour,
      };
      if (glow) box.glow = true;
      shopBoxes.push(box);
      return true;
    };

    const pushOffsetBox = (alongStart, alongEnd, yBottom, height, depthStart, depthEnd, kind, colour, glow = false) => {
      if (shopBoxes.length >= SHOPFRONT_KIT_LIMITS.perShop) return false;
      const a0 = Math.max(from, alongStart);
      const a1 = Math.min(to, alongEnd);
      const w = a1 - a0;
      const d = depthEnd - depthStart;
      if (!(w > 0.005) || !(height > 0.005) || !(d > 0.005)) return false;
      const centre = ctx.point((a0 + a1) * 0.5, yBottom + height * 0.5, (depthStart + depthEnd) * 0.5);
      if (!Array.isArray(centre) || centre.length !== 3 || !centre.every(Number.isFinite)) return false;
      const box = {
        centre,
        size: [w, height, d],
        yaw,
        kind,
        colour,
      };
      if (glow) box.glow = true;
      shopBoxes.push(box);
      return true;
    };

    // 1. Style & palette selection (independent per shopfront)
    const styleName = pick(STYLE_NAMES, h(1));
    const palette = SHOPFRONT_STYLE_PALETTES[styleName];
    const fasciaColour = pick(palette.fascia, h(2));
    const trimColour = pick(palette.trim, h(3));
    const glyphColour = pick(palette.glyph, h(4));
    const awningColourA = pick(palette.awningA, h(5));
    const awningColourB = pick(palette.awningB, h(6));
    const pierColour = pick(palette.pier, h(7));
    const shutterColour = pick(palette.shutter, h(8));
    const bladeColour = pick(palette.blade, h(9));

    // 2. Door piers & shutter box (respecting ±1.35m x 2.5m doorway clearance)
    // Estimated pier width 0.25m, narrowed only when shopWidth < 3.20m to preserve ±1.35m opening.
    const maxSafePierW = Math.max(0.10, shopWidth * 0.5 - DOOR_CLEARANCE_HALF_WIDTH);
    const pierW = Math.min(0.25, maxSafePierW);
    const pierH = 2.80; // Estimated ground-floor pier height
    const pierDepth = 0.14;
    if (shopMid - DOOR_CLEARANCE_HALF_WIDTH - shopFrom >= 0.10) {
      pushWallBox(shopFrom, shopFrom + pierW, bottom, pierH, pierDepth, 'shop-pier', pierColour);
      pushWallBox(shopTo - pierW, shopTo, bottom, pierH, pierDepth, 'shop-pier', pierColour);
    }

    // Shutter box sits above doorway clearance (bottom + 2.52m .. 2.80m)
    const shutterH = 0.28; // Estimated roller shutter housing height
    const shutterDepth = 0.30;
    const shutterBottom = bottom + DOOR_CLEARANCE_HEIGHT + 0.02;
    const shutterMargin = 0.04;
    pushWallBox(
      shopFrom + shutterMargin,
      shopTo - shutterMargin,
      shutterBottom,
      shutterH,
      shutterDepth,
      'shutter-box',
      shutterColour,
    );

    // 3. Fascia lightbox (shop-fascia, glow: true) + trim + pseudo-glyph blocks
    const fasciaH = lerp(0.75, 1.0, h(10));
    const fasciaDepth = lerp(0.22, 0.30, h(11));
    const rawFasciaBottom = bottom + lerp(3.0, 3.4, h(12));
    const maxFasciaBottom = wallTop - fasciaH - 0.08;
    const fasciaBottom = Math.max(bottom + 3.0, Math.min(rawFasciaBottom, maxFasciaBottom));
    const fasciaTop = fasciaBottom + fasciaH;
    const trimW = 0.06;
    const fasciaFrom = shopFrom + trimW + 0.02;
    const fasciaTo = shopTo - trimW - 0.02;
    const fasciaW = fasciaTo - fasciaFrom;

    if (fasciaTop <= wallTop - 0.02 && fasciaW >= 1.5) {
      pushWallBox(fasciaFrom, fasciaTo, fasciaBottom, fasciaH, fasciaDepth, 'shop-fascia', fasciaColour, true);

      // Left & right metallic trim frames
      const trimH = Math.min(fasciaH + 0.04, wallTop - fasciaBottom);
      const trimBottom = Math.max(bottom + 2.98, fasciaBottom - 0.02);
      pushWallBox(fasciaFrom - trimW, fasciaFrom, trimBottom, trimH, fasciaDepth + 0.02, 'shop-fascia-trim', trimColour);
      pushWallBox(fasciaTo, fasciaTo + trimW, trimBottom, trimH, fasciaDepth + 0.02, 'shop-fascia-trim', trimColour);

      // 3-6 evenly spaced pseudo-glyph blocks on fascia front (no real characters)
      const desiredGlyphs = 3 + Math.floor(h(13) * 4); // 3..6
      const glyphSide = Math.min(lerp(0.32, 0.45, h(14)), fasciaH - 0.16);
      const maxFitGlyphs = Math.max(3, Math.floor((fasciaW - 0.36) / (glyphSide + 0.12)));
      const glyphCount = Math.min(desiredGlyphs, Math.min(6, maxFitGlyphs));
      const glyphStep = Math.min(0.85, (fasciaW - 0.40) / glyphCount);
      const groupSpan = (glyphCount - 1) * glyphStep + glyphSide;
      const groupStart = (fasciaFrom + fasciaTo) * 0.5 - groupSpan * 0.5;
      const glyphY = fasciaBottom + (fasciaH - glyphSide) * 0.5;
      const glyphDepthStart = fasciaDepth - 0.005;
      const glyphDepthEnd = fasciaDepth + 0.02;

      for (let g = 0; g < glyphCount; g++) {
        const g0 = groupStart + g * glyphStep;
        const g1 = g0 + glyphSide;
        if (g0 < fasciaFrom + 0.05 || g1 > fasciaTo - 0.05) continue;
        pushOffsetBox(g0, g1, glyphY, glyphSide, glyphDepthStart, glyphDepthEnd, 'shop-glyph', glyphColour);
      }
    }

    // 4. Awning (3-way choice: cloth / glass / tin; skipped when ctx.skipAwning is truthy)
    if (!skipAwning) {
      const awningType = pick(AWNING_TYPES, h(20));
      const awningFrom = shopFrom + 0.10;
      const awningTo = shopTo - 0.10;
      const awningW = awningTo - awningFrom;

      if (awningW >= 2.0) {
        if (awningType === 'cloth') {
          // Striped cloth awning: 0.9-1.3m projection, 3 descending stepped bands + 0.18m front valance, alternating 2 colours.
          const proj = Math.min(MAX_AWNING_PROJECTION, lerp(0.9, 1.3, h(21)));
          const stripes = shopWidth >= 5.2 ? 4 : 3;
          const stripeW = awningW / stripes;
          const stepD = proj / 3;
          const bandThick = 0.05;
          const backTopY = Math.min(fasciaBottom - 0.02, bottom + 2.98);
          const frontBottomY = Math.max(bottom + MIN_AWNING_CLEARANCE + 0.20, backTopY - 0.24);
          const dropPerStep = (backTopY - frontBottomY) / 3;
          const valanceH = 0.18;
          const valanceBottom = Math.max(bottom + MIN_AWNING_CLEARANCE, frontBottomY - valanceH);

          for (let s = 0; s < stripes; s++) {
            const s0 = awningFrom + s * stripeW;
            const s1 = s0 + stripeW;
            const col = s % 2 === 0 ? awningColourA : awningColourB;
            for (let tier = 0; tier < 3; tier++) {
              const d0 = tier === 0 ? -SEAT : tier * stepD - 0.02;
              const d1 = (tier + 1) * stepD;
              const yBot = Math.max(bottom + MIN_AWNING_CLEARANCE, backTopY - (tier + 1) * dropPerStep);
              pushOffsetBox(s0, s1, yBot, bandThick, d0, d1, 'awning-cloth', col);
            }
            // Front hanging valance (0.18m tall)
            pushOffsetBox(s0, s1, valanceBottom, valanceH, proj - 0.04, proj, 'awning-cloth', col);
          }
        } else if (awningType === 'glass') {
          // Tempered glass canopy + 2-3 tension rods
          const proj = Math.min(MAX_AWNING_PROJECTION, lerp(0.95, 1.32, h(22)));
          const glassThick = 0.055;
          const glassY = Math.max(bottom + MIN_AWNING_CLEARANCE + 0.25, Math.min(fasciaBottom - 0.12, bottom + 2.86));
          pushWallBox(awningFrom, awningTo, glassY, glassThick, proj, 'awning-glass', SHOPFRONT_KIT_DEFAULT_COLOURS['awning-glass']);

          const rodCount = shopWidth >= 5.4 ? 3 : 2;
          const rodW = 0.04;
          const rodH = 0.04;
          const rodY = glassY + glassThick + 0.03;
          for (let r = 0; r < rodCount; r++) {
            const frac = rodCount === 2 ? (r === 0 ? 0.18 : 0.82) : (0.15 + r * 0.35);
            const rx = awningFrom + awningW * frac;
            // Upper tension rod running from wall anchor out toward glass canopy tip
            pushWallBox(rx - rodW * 0.5, rx + rodW * 0.5, rodY, rodH, proj * 0.88, 'awning-rod', trimColour);
          }
        } else {
          // Old-street corrugated tin canopy: 0.15m alternating light/dark corrugation ribs + support ribs every 1.2m
          const proj = Math.min(MAX_AWNING_PROJECTION, lerp(0.90, 1.20, h(23)));
          const pitch = 0.15;
          const strips = Math.max(4, Math.min(8, Math.floor(proj / pitch)));
          const actualProj = Math.min(MAX_AWNING_PROJECTION, strips * pitch);
          const tinDark = 0x4d5d65;
          const tinLight = 0x6c7c84;
          const backY = Math.min(fasciaBottom - 0.04, bottom + 2.94);
          const ribH = 0.07;
          const minStripY = bottom + MIN_AWNING_CLEARANCE + ribH + 0.04;
          const totalDrop = Math.min(0.18, Math.max(0.06, backY - minStripY));

          for (let k = 0; k < strips; k++) {
            const d0 = k === 0 ? -SEAT : k * pitch - 0.01;
            const d1 = (k + 1) * pitch;
            const yBot = Math.max(minStripY, backY - ((k + 1) / strips) * totalDrop);
            const ridgeOffset = k % 2 === 0 ? 0.014 : 0;
            const col = k % 2 === 0 ? tinLight : tinDark;
            pushOffsetBox(awningFrom, awningTo, yBot + ridgeOffset, 0.032, d0, d1, 'awning-tin', col);
          }

          // Support ribs every ~1.2m underneath the tin sheet
          const ribSpacing = 1.2;
          const ribCount = Math.max(2, Math.min(7, Math.floor(awningW / ribSpacing) + 1));
          const ribW = 0.05;
          const ribY = Math.max(bottom + MIN_AWNING_CLEARANCE, backY - totalDrop - ribH);
          for (let r = 0; r < ribCount; r++) {
            const rx = ribCount === 1
              ? shopMid
              : awningFrom + 0.08 + ((awningW - 0.16) * r) / (ribCount - 1);
            pushWallBox(rx - ribW * 0.5, rx + ribW * 0.5, ribY, ribH, actualProj - 0.04, 'awning-rib', SHOPFRONT_KIT_DEFAULT_COLOURS['awning-rib']);
          }
        }
      }
    }

    // 5. Vertical blade sign (every 2-3 shops, perpendicular to wall, glow: true)
    const bladeSide = h(31) < 0.5 ? 'left' : 'right';
    const wantBlade = shops.length === 1
      ? h(30) < 0.42
      : (shopIdx === ((Math.floor(h(30) * shops.length)) % shops.length) && h(32) < 0.85)
        || (shops.length === 3 && shopIdx === 2 && h(33) < 0.35);

    if (wantBlade && wallTop - bottom >= 4.75) {
      const bladeH = Math.min(lerp(1.4, 2.2, h(34)), wallTop - bottom - 3.32);
      if (bladeH >= 1.4) {
        const bladeW = lerp(0.45, 0.60, h(35)); // Perpendicular projection width
        const bladeThick = 0.12; // Along-wall thickness
        const maxBladeBottom = Math.min(bottom + 5.5 - bladeH, wallTop - bladeH - 0.12);
        const bladeBottom = Math.max(bottom + 3.2, lerp(bottom + 3.2, Math.max(bottom + 3.2, maxBladeBottom), h(36)));

        if (bladeBottom + bladeH <= wallTop - 0.05 && bladeBottom >= bottom + 3.2) {
          const bracketLen = 0.18;
          const bladeAlong = bladeSide === 'left'
            ? shopFrom + 0.16
            : shopTo - 0.16;
          const b0 = bladeAlong - bladeThick * 0.5;
          const b1 = bladeAlong + bladeThick * 0.5;

          if (b0 >= from && b1 <= to) {
            // Two mounting brackets
            const brH = 0.06;
            const brW = 0.06;
            const brY1 = bladeBottom + bladeH * 0.18;
            const brY2 = bladeBottom + bladeH * 0.82 - brH;
            pushWallBox(bladeAlong - brW * 0.5, bladeAlong + brW * 0.5, brY1, brH, bracketLen + 0.02, 'blade-bracket', trimColour);
            pushWallBox(bladeAlong - brW * 0.5, bladeAlong + brW * 0.5, brY2, brH, bracketLen + 0.02, 'blade-bracket', trimColour);

            // Blade lightbox (glow: true)
            pushOffsetBox(b0, b1, bladeBottom, bladeH, bracketLen, bracketLen + bladeW, 'blade-sign', bladeColour, true);

            // 2-4 pseudo-glyph blocks on side faces of the blade sign
            const sideGlyphCount = 2 + Math.floor(h(37) * 3); // 2..4
            const gSize = Math.min(0.28, bladeW - 0.12);
            const gStep = (bladeH - 0.24) / sideGlyphCount;
            const gDepth0 = bracketLen + (bladeW - gSize) * 0.5;
            const gDepth1 = gDepth0 + gSize;
            const faceOut0 = bladeSide === 'left' ? b1 - 0.004 : b0 - 0.02;
            const faceOut1 = bladeSide === 'left' ? b1 + 0.02 : b0 + 0.004;

            for (let g = 0; g < sideGlyphCount; g++) {
              const gy = bladeBottom + 0.12 + g * gStep + (gStep - gSize) * 0.5;
              pushOffsetBox(faceOut0, faceOut1, gy, gSize, gDepth0, gDepth1, 'shop-glyph', glyphColour);
            }
          }
        }
      }
    }

    // 6. Optional AC outdoor unit mounted above the fascia (30% chance, WP-A dimensions 0.80 x 0.55 x 0.28)
    const acW = 0.80;
    const acH = 0.55;
    const acDepth = 0.28;
    const acBottom = fasciaTop + 0.12;
    if (h(40) < 0.30 && acBottom + acH <= wallTop - 0.10 && shopWidth >= 3.0) {
      // Place opposite to blade-sign side so they never overlap
      const acCenter = bladeSide === 'left'
        ? shopTo - 0.65
        : shopFrom + 0.65;
      const ac0 = Math.max(shopFrom + 0.10, acCenter - acW * 0.5);
      const ac1 = ac0 + acW;
      if (ac1 <= shopTo - 0.10) {
        pushWallBox(ac0, ac1, acBottom, acH, acDepth, 'shop-ac-unit', SHOPFRONT_KIT_DEFAULT_COLOURS['shop-ac-unit']);
      }
    }

    // Enforce per-building cap when appending shop boxes
    const remainingBudget = SHOPFRONT_KIT_LIMITS.perBuilding - allBoxes.length;
    if (shopBoxes.length <= remainingBudget) {
      for (let i = 0; i < shopBoxes.length; i++) allBoxes.push(shopBoxes[i]);
    } else {
      for (let i = 0; i < remainingBudget; i++) allBoxes.push(shopBoxes[i]);
    }
  }

  return allBoxes;
}

// ---------------------------------------------------------------------------
// WP-R6: Real OSM POI-aligned 3D storefront signs & residential gate plaques
// ---------------------------------------------------------------------------

function clampNum(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function hashSignId(text) {
  let h = 2166136261 >>> 0;
  const str = String(text ?? '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function resolveGroundElevation(sampleGroundY, worldX, worldZ, fallbackY) {
  if (typeof sampleGroundY === 'function') {
    try {
      const sampled = sampleGroundY(worldX, worldZ);
      if (typeof sampled === 'number' && Number.isFinite(sampled)) {
        return sampled;
      }
    } catch {
      // Fallback to recipe elevation on terrain sampling failure.
    }
  }
  return Number.isFinite(fallbackY) ? fallbackY : 0;
}

function filterVerifiedOsmPois(pois) {
  const rawList = Array.isArray(pois)
    ? pois
    : (pois && Array.isArray(pois.records) ? pois.records : []);
  if (rawList.length === 0) return [];
  const verified = [];
  for (let i = 0; i < rawList.length; i++) {
    const poi = rawList[i];
    if (!hasVerifiedOsmSource(poi)) continue;
    if (typeof poi.name !== 'string' || poi.name.trim().length === 0) continue;
    verified.push(poi);
  }
  return verified;
}

function shadeHexColor(hex, factor) {
  if (typeof hex !== 'string') return '#1f3147';
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return hex;
  const num = parseInt(match[1], 16);
  const r = clampNum(Math.round(((num >> 16) & 0xff) * factor), 0, 255);
  const g = clampNum(Math.round(((num >> 8) & 0xff) * factor), 0, 255);
  const b = clampNum(Math.round((num & 0xff) * factor), 0, 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

function getPreResolvedAnchor(preResolvedAnchors, poiId) {
  if (!preResolvedAnchors || !poiId) return null;
  if (typeof preResolvedAnchors.get === 'function') {
    return preResolvedAnchors.get(poiId) || null;
  }
  if (typeof preResolvedAnchors === 'object' && Object.prototype.hasOwnProperty.call(preResolvedAnchors, poiId)) {
    return preResolvedAnchors[poiId] || null;
  }
  return null;
}

function polygonSignedArea2XZ(polygon) {
  let area2 = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const p1 = polygon[j];
    const p2 = polygon[i];
    if (!p1 || !p2) continue;
    const x1 = p1[0];
    const z1 = p1[1];
    const x2 = p2[0];
    const z2 = p2[1];
    if (!Number.isFinite(x1) || !Number.isFinite(z1) || !Number.isFinite(x2) || !Number.isFinite(z2)) continue;
    area2 += x1 * z2 - x2 * z1;
  }
  return area2;
}

/**
 * Resolves the 3D mount position and yaw for a real OSM storefront sign:
 * 1. Reuse `preResolvedAnchors` if present for `poiId`.
 * 2. Snap outward (+0.25m along exterior wall normal) to nearest building within 10m.
 * 3. Orient tangent to nearest road within 16m on a street pole.
 * 4. Fall back to deterministic cardinal yaw at the real POI coordinate.
 */
export function resolveOsmSignMount({
  recipe = null,
  poiId: rawPoiId,
  worldX: rawWorldX,
  worldZ: rawWorldZ,
  signForm: rawSignForm,
  buildings = null,
  roads = null,
  preResolvedAnchors = null,
} = {}) {
  const src = recipe && typeof recipe === 'object' ? recipe : null;
  const poiId = src?.poiId ?? rawPoiId ?? '';
  const worldX = Number.isFinite(src?.worldX) ? src.worldX : (Number.isFinite(rawWorldX) ? rawWorldX : 0);
  const worldZ = Number.isFinite(src?.worldZ) ? src.worldZ : (Number.isFinite(rawWorldZ) ? rawWorldZ : 0);
  const signForm = src?.palette?.signForm ?? src?.signForm ?? rawSignForm;
  const isStele = signForm === 'granite-stele';

  const cached = getPreResolvedAnchor(preResolvedAnchors, poiId);
  if (cached && typeof cached === 'object') {
    const cx = Number.isFinite(cached.worldX) ? cached.worldX : (Number.isFinite(cached.x) ? cached.x : worldX);
    const cz = Number.isFinite(cached.worldZ) ? cached.worldZ : (Number.isFinite(cached.z) ? cached.z : worldZ);
    const cyaw = Number.isFinite(cached.yaw)
      ? cached.yaw
      : ((hashSignId(poiId) & 1) === 0 ? 0 : Math.PI * 0.5);
    const mountKind = cached.mountKind || 'pre-resolved';
    return {
      worldX: cx,
      worldZ: cz,
      yaw: cyaw,
      mountKind,
      supportKind: cached.supportKind || (isStele ? 'stele-plinth' : (mountKind === 'wall' ? 'wall-bracket' : 'pole')),
      wallNormal: Array.isArray(cached.wallNormal) ? cached.wallNormal : null,
      distanceM: Number.isFinite(cached.distanceM) ? cached.distanceM : 0,
    };
  }

  // 1. Priority: snap +0.25m along exterior normal of nearest building wall within 10m
  if (Array.isArray(buildings) && buildings.length > 0) {
    let bestDist = 10;
    let bestSnap = null;
    for (let bIdx = 0; bIdx < buildings.length; bIdx++) {
      const building = buildings[bIdx];
      const poly = building?.polygon;
      if (!Array.isArray(poly) || poly.length < 3) continue;
      const area2 = polygonSignedArea2XZ(poly);
      if (Math.abs(area2) < 1e-6) continue;
      const outSign = area2 >= 0 ? 1 : -1;

      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[j];
        const b = poly[i];
        if (!a || !b) continue;
        const ax = a[0];
        const az = a[1];
        const bx = b[0];
        const bz = b[1];
        if (!Number.isFinite(ax) || !Number.isFinite(az) || !Number.isFinite(bx) || !Number.isFinite(bz)) continue;

        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-6) continue;
        const len = Math.sqrt(lenSq);
        const t = clampNum(((worldX - ax) * dx + (worldZ - az) * dz) / lenSq, 0, 1);
        const cx = ax + t * dx;
        const cz = az + t * dz;
        const dist = Math.hypot(worldX - cx, worldZ - cz);
        if (dist <= bestDist) {
          bestDist = dist;
          const nx = outSign * (dz / len);
          const nz = outSign * (-dx / len);
          bestSnap = {
            worldX: cx + nx * 0.25,
            worldZ: cz + nz * 0.25,
            yaw: Math.atan2(nx, nz),
            mountKind: 'wall',
            supportKind: isStele ? 'stele-plinth' : 'wall-bracket',
            wallNormal: [nx, nz],
            distanceM: dist,
          };
        }
      }
    }
    if (bestSnap) return bestSnap;
  }

  // 2. Secondary: orient tangent to nearest road within 16m on a street pole
  if (Array.isArray(roads) && roads.length > 0) {
    let bestRoadDist = 16;
    let bestRoadYaw = null;
    for (let rIdx = 0; rIdx < roads.length; rIdx++) {
      const pts = roads[rIdx]?.points;
      if (!Array.isArray(pts) || pts.length < 2) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (!a || !b) continue;
        const ax = a[0];
        const az = a.length >= 3 ? a[2] : a[1];
        const bx = b[0];
        const bz = b.length >= 3 ? b[2] : b[1];
        if (!Number.isFinite(ax) || !Number.isFinite(az) || !Number.isFinite(bx) || !Number.isFinite(bz)) continue;

        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-6) continue;
        const len = Math.sqrt(lenSq);
        const t = clampNum(((worldX - ax) * dx + (worldZ - az) * dz) / lenSq, 0, 1);
        const cx = ax + t * dx;
        const cz = az + t * dz;
        const dist = Math.hypot(worldX - cx, worldZ - cz);
        if (dist <= bestRoadDist) {
          bestRoadDist = dist;
          const tx = dx / len;
          const tz = dz / len;
          bestRoadYaw = Math.atan2(-tz, tx);
        }
      }
    }
    if (bestRoadYaw !== null) {
      return {
        worldX,
        worldZ,
        yaw: bestRoadYaw,
        mountKind: 'pole',
        supportKind: isStele ? 'stele-plinth' : 'pole',
        wallNormal: null,
        distanceM: bestRoadDist,
      };
    }
  }

  // 3. Fallback: deterministic cardinal street orientation at real POI coordinate
  const yawStep = hashSignId(poiId) & 1;
  return {
    worldX,
    worldZ,
    yaw: yawStep === 0 ? 0 : Math.PI * 0.5,
    mountKind: 'fallback',
    supportKind: isStele ? 'stele-plinth' : 'pole',
    wallNormal: null,
    distanceM: Infinity,
  };
}

export function createOsmSignCanvasTexture(THREE, displayName, palette, signWidthM, signHeightM, maxAnisotropy = null) {
  if (!THREE || typeof THREE.CanvasTexture !== 'function') return null;
  const safeName = typeof displayName === 'string' ? displayName.trim() : '';
  if (!safeName) return null;

  const doc = typeof globalThis !== 'undefined' ? globalThis.document : undefined;
  if (!doc || typeof doc.createElement !== 'function') return null;

  const safePalette = palette && typeof palette === 'object' ? palette : {};

  let canvas;
  let ctx;
  try {
    canvas = doc.createElement('canvas');
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    const aspect = clampNum(
      (Number.isFinite(signWidthM) && Number.isFinite(signHeightM) && signHeightM > 0)
        ? signWidthM / signHeightM
        : 3.6,
      2.0,
      6.0,
    );
    const height = aspect > 4.0 ? 512 : 256;
    const maxWidth = aspect > 4.0 ? 2048 : 1024;
    const width = Math.round(clampNum(height * aspect, 512, maxWidth) / 16) * 16;
    canvas.width = width;
    canvas.height = height;
    ctx = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!ctx) return null;

  const w = canvas.width;
  const h = canvas.height;
  const bgHex = safePalette.backgroundHex || '#1f3147';
  const textHex = safePalette.textHex || '#ece6da';
  const accentHex = safePalette.accentHex || '#b89452';
  const signForm = safePalette.signForm || 'civic-plaque';

  if ('imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';

  // 1. Backing fill with subtle vertical shading
  if (typeof ctx.createLinearGradient === 'function') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, shadeHexColor(bgHex, 1.14));
    grad.addColorStop(0.5, bgHex);
    grad.addColorStop(1, shadeHexColor(bgHex, 0.78));
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = bgHex;
  }
  ctx.fillRect(0, 0, w, h);

  // Subtle top highlight sheen for realistic fascia / stone depth
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fillRect(0, 0, w, Math.round(h * 0.42));

  // 2. Archetype-specific decorative frame (no fabricated logos or QR codes)
  const pad = Math.round(h * 0.08);
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = signForm === 'granite-stele' ? 6 : 5;
  ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

  if (signForm === 'guofeng-plaque' || signForm === 'granite-stele' || signForm === 'street-fascia') {
    // Traditional inner hairline border
    const inner = pad + 10;
    ctx.lineWidth = 2;
    ctx.strokeRect(inner, inner, w - inner * 2, h - inner * 2);
  } else if (signForm === 'clean-lightbox' || signForm === 'standard-lightbox') {
    // Clean top accent band
    ctx.fillStyle = accentHex;
    ctx.fillRect(pad, pad, w - pad * 2, 14);
  }

  // Subtle left/right corner accents for guofeng plaques & granite steles
  if (signForm === 'guofeng-plaque' || signForm === 'granite-stele') {
    ctx.fillStyle = accentHex;
    const cap = 16;
    ctx.fillRect(pad - 2, pad - 2, cap, cap);
    ctx.fillRect(w - pad - cap + 2, pad - 2, cap, cap);
    ctx.fillRect(pad - 2, h - pad - cap + 2, cap, cap);
    ctx.fillRect(w - pad - cap + 2, h - pad - cap + 2, cap, cap);
  }

  // 3. Antialiased Chinese typography auto-fitted inside frame
  const fontFamily = safePalette.fontFamily || '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const fontWeight = safePalette.fontWeight || 700;
  const maxTextW = Math.max(64, w - pad * 2 - 48);
  let fontSize = Math.round(h * 0.44);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  while (fontSize > 18) {
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    const measured = typeof ctx.measureText === 'function'
      ? ctx.measureText(safeName)?.width
      : safeName.length * fontSize;
    if (!Number.isFinite(measured) || measured <= maxTextW) break;
    fontSize = Math.max(18, Math.floor(fontSize * 0.88));
  }

  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;

  // Engraved shadow for contrast
  if ('shadowColor' in ctx) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 3;
  }
  ctx.fillStyle = textHex;
  ctx.fillText(safeName, w * 0.5, h * 0.52, maxTextW);

  if ('shadowColor' in ctx) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

  const texture = new THREE.CanvasTexture(canvas);
  if (THREE.LinearFilter !== undefined) {
    texture.magFilter = THREE.LinearFilter;
  }
  if (THREE.LinearMipmapLinearFilter !== undefined) {
    texture.minFilter = THREE.LinearMipmapLinearFilter;
  } else if (THREE.LinearFilter !== undefined) {
    texture.minFilter = THREE.LinearFilter;
  }
  texture.generateMipmaps = true;
  const resolvedAnisotropy = Number.isFinite(maxAnisotropy)
    ? Math.max(1, Math.min(OSM_SIGN_TEXTURE_ANISOTROPY, maxAnisotropy))
    : OSM_SIGN_TEXTURE_ANISOTROPY;
  texture.anisotropy = OSM_SIGN_TEXTURE_ANISOTROPY === resolvedAnisotropy
    ? OSM_SIGN_TEXTURE_ANISOTROPY
    : resolvedAnisotropy;
  if (THREE.SRGBColorSpace !== undefined) {
    texture.colorSpace = THREE.SRGBColorSpace;
  }
  texture.needsUpdate = true;
  return texture;
}

export const BUILDING_FACADE_SIGN_PROVENANCE = 'osm-building-facade';

function normalizeSignNameKey(name) {
  return String(name ?? '').replace(/\s+/g, '').toLowerCase();
}

function extractPoiWorldXZ(poi) {
  const wx = poi?.world?.x ?? poi?.x ?? poi?.position?.x;
  const wz = poi?.world?.z ?? poi?.z ?? poi?.position?.z;
  return Number.isFinite(Number(wx)) && Number.isFinite(Number(wz))
    ? { x: Number(wx), z: Number(wz) }
    : null;
}

function parseBuildingOsmIdentity(building) {
  const sourceKey = building?.sourceKey ?? building?.assetSource?.key ?? null;
  const match = typeof sourceKey === 'string' ? /^(node|way|relation)\/([1-9]\d*)$/.exec(sourceKey.trim()) : null;
  if (match) return { sourceKey: match[0], osmType: match[1], osmId: match[2] };
  const rawId = building?.id != null ? String(building.id).trim() : '';
  if (/^[1-9]\d*$/.test(rawId)) return { sourceKey: `way/${rawId}`, osmType: 'way', osmId: rawId };
  return { sourceKey: null, osmType: null, osmId: null };
}

/**
 * Builds storefront-sign candidates from real named OSM commercial buildings
 * (malls, department stores, supermarkets, retail buildings) whose names may not
 * appear in `pois.json`.
 *
 * - Reuses `computeBuildingEntrance` (src/world/retail-frontage.mjs) for a stable
 *   entrance anchor (`basis` + `entranceBasis` preserved verbatim, never claiming
 *   an estimated door is measured GPS).
 * - Deduplicates against real POIs by normalized name (within `dedupePoiRadiusM`,
 *   or sharing OSM id) and against other building candidates by normalized name
 *   and mount proximity, preventing stacked duplicate boards or swapped names.
 */
export function buildNamedCommercialBuildingSignCandidates({
  buildings = [],
  roads = null,
  pois = [],
  chunkBounds = null,
  dedupePoiRadiusM = 120,
  minMountSpacingM = 12,
} = {}) {
  const list = Array.isArray(buildings)
    ? buildings
    : (Array.isArray(buildings?.buildings) ? buildings.buildings : []);
  const rawPois = Array.isArray(pois) ? pois : (Array.isArray(pois?.records) ? pois.records : []);

  const poiEntries = [];
  const poiIds = new Set();
  const poiOsmKeys = new Set();
  for (const p of rawPois) {
    if (!p || typeof p !== 'object') continue;
    const coords = extractPoiWorldXZ(p);
    const nameKey = typeof p.name === 'string' ? normalizeSignNameKey(p.name) : '';
    if (nameKey || coords) poiEntries.push({ nameKey, coords });
    if (p.id != null && String(p.id).trim()) poiIds.add(String(p.id).trim());
    const osmId = p.position?.osmId ?? p.osmId;
    if (osmId != null && String(osmId).trim()) poiOsmKeys.add(String(osmId).trim());
  }

  const candidates = [];
  const preResolvedAnchors = new Map();
  const entranceByCandidateId = {};
  const seenNames = new Map(); // normalized name -> emitted door positions
  const skippedDuplicates = [];
  const skippedCount = { unnamed: 0, nonCommercial: 0, invalidGeometry: 0, duplicatePoi: 0, duplicateBuilding: 0, outOfBounds: 0 };

  // Deterministic candidate ordering independent of input array order.
  const ordered = list.slice().sort((a, b) => {
    const an = String(a?.name ?? ''), bn = String(b?.name ?? '');
    if (an !== bn) return an < bn ? -1 : 1;
    const ak = String(a?.sourceKey ?? a?.assetSource?.key ?? a?.id ?? '');
    const bk = String(b?.sourceKey ?? b?.assetSource?.key ?? b?.id ?? '');
    return ak < bk ? -1 : (ak > bk ? 1 : 0);
  });

  for (const building of ordered) {
    const name = typeof building?.name === 'string' ? building.name.trim() : '';
    if (!name || name === 'yes') { skippedCount.unnamed++; continue; }

    const retail = classifyRetail(building);
    if (!retail.isRetail) { skippedCount.nonCommercial++; continue; }

    const poly = building?.polygon;
    const hasPoly = Array.isArray(poly) && poly.length >= 3;
    const center = extractPoiWorldXZ({ x: building?.cx ?? building?.baseDatum?.x, z: building?.cz ?? building?.baseDatum?.z })
      ?? extractPoiWorldXZ({ x: building?.x, z: building?.z });
    if (!hasPoly && !center) { skippedCount.invalidGeometry++; continue; }

    const identity = parseBuildingOsmIdentity(building);

    // OSM identity / POI deduplication: never stack a building board over the same POI board.
    if ((identity.sourceKey && poiIds.has(identity.sourceKey)) || (identity.osmId && poiOsmKeys.has(identity.osmId))) {
      skippedCount.duplicatePoi++;
      skippedDuplicates.push(name);
      continue;
    }

    let entrance;
    try {
      entrance = computeBuildingEntrance(building, { roads, buildings: list });
    } catch {
      skippedCount.invalidGeometry++;
      continue;
    }

    const door = entrance.doorCenter;
    const refX = door.x, refZ = door.z;
    const normName = normalizeSignNameKey(name);

    if (chunkBounds && (
      refX < chunkBounds.minX || refX > chunkBounds.maxX ||
      refZ < chunkBounds.minZ || refZ > chunkBounds.maxZ
    )) {
      skippedCount.outOfBounds++;
      continue;
    }

    let dupPoi = false;
    for (const entry of poiEntries) {
      if (entry.nameKey !== normName) continue;
      // Same-name POI nearby (or without coords) already represents this storefront.
      if (!entry.coords || Math.hypot(entry.coords.x - refX, entry.coords.z - refZ) <= dedupePoiRadiusM) {
        dupPoi = true;
        break;
      }
    }
    if (dupPoi) {
      skippedCount.duplicatePoi++;
      skippedDuplicates.push(name);
      continue;
    }

    const priorSameNames = seenNames.get(normName);
    if (priorSameNames && priorSameNames.some(p => Math.hypot(p.x - refX, p.z - refZ) < dedupePoiRadiusM)) {
      skippedCount.duplicateBuilding++;
      skippedDuplicates.push(name);
      continue;
    }

    let tooClose = false;
    for (const prev of candidates) {
      const p = prev.entranceAnchor;
      if (Math.hypot(p.worldX - refX, p.worldZ - refZ) < minMountSpacingM) { tooClose = true; break; }
    }
    if (tooClose) {
      skippedCount.duplicateBuilding++;
      continue;
    }

    const nx = entrance.outwardNormal.x, nz = entrance.outwardNormal.z;
    const mountStandOff = 0.16;
    const anchorId = identity.sourceKey
      ? `osm-bldg:${identity.sourceKey}`
      : `osm-bldg:${refX.toFixed(2)}_${refZ.toFixed(2)}`;

    const anchor = {
      worldX: Math.round((door.x + nx * mountStandOff) * 10000) / 10000,
      worldZ: Math.round((door.z + nz * mountStandOff) * 10000) / 10000,
      x: Math.round((door.x + nx * mountStandOff) * 10000) / 10000,
      z: Math.round((door.z + nz * mountStandOff) * 10000) / 10000,
      yaw: entrance.yaw,
      mountKind: 'wall',
      supportKind: 'wall-bracket',
      wallNormal: [nx, nz],
      distanceM: 0,
      entranceBasis: entrance.basis,
      entranceEstimated: entrance.estimated,
    };
    preResolvedAnchors.set(anchorId, anchor);

    const candidate = Object.freeze({
      id: anchorId,
      name,
      category: retail.retailClass,
      tags: Object.freeze({ ...(building.tags ?? building.assetSource?.tags ?? {}), name }),
      ...(identity.osmType ? { osmType: identity.osmType, osmId: identity.osmId } : {}),
      ...(identity.sourceKey ? { assetSource: Object.freeze({ key: identity.sourceKey }) } : {}),
      world: Object.freeze({ x: door.x, y: door.y ?? 0, z: door.z }),
      signSource: BUILDING_FACADE_SIGN_PROVENANCE,
      provenance: BUILDING_FACADE_SIGN_PROVENANCE,
      entranceBasis: entrance.basis,
      entranceEstimated: entrance.estimated,
      entranceAnchor: Object.freeze({
        x: anchor.worldX,
        y: door.y ?? 0,
        z: anchor.worldZ,
        yaw: entrance.yaw,
        outwardNormal: Object.freeze({ x: nx, z: nz }),
        basis: entrance.basis,
        estimated: entrance.estimated,
      }),
    });
    candidates.push(candidate);
    if (!seenNames.has(normName)) seenNames.set(normName, []);
    seenNames.get(normName).push({ x: refX, z: refZ });
    entranceByCandidateId[anchorId] = entrance;
  }

  return Object.freeze({
    candidates: Object.freeze(candidates),
    preResolvedAnchors,
    entranceByCandidateId,
    stats: Object.freeze({ emitted: candidates.length, skippedDuplicates: Object.freeze(skippedDuplicates), ...skippedCount }),
  });
}

function mergePreResolvedAnchors(primary, secondary) {
  const out = new Map();
  const ingest = (src) => {
    if (!src) return;
    if (typeof src.forEach === 'function' && typeof src.get === 'function') {
      src.forEach((value, key) => { if (key != null) out.set(String(key), value); });
      return;
    }
    if (typeof src === 'object') {
      for (const [key, value] of Object.entries(src)) {
        if (value && typeof value === 'object') out.set(key, value);
      }
    }
  };
  ingest(secondary); // building entrance anchors first
  ingest(primary);   // explicit caller anchors take precedence for matching ids
  return out.size > 0 ? out : null;
}

/**
 * Creates a low-DrawCall Three.js Group of real OSM POI-aligned 3D storefront signs
 * and residential compound granite steles for a terrain/city chunk.
 *
 * Strictly preserves real OSM names & coordinates via `buildAlignedStorefrontSigns`
 * (zero fabricated shop names or coords, zero dynamic scene lights, zero animation loops).
 */
export function createAlignedOsmSignGroup({
  THREE,
  pois = [],
  chunkBounds = null,
  hour = 19,
  weather = 'clear',
  maxSigns = 32,
  originX = 0,
  originZ = 0,
  sampleGroundY = null,
  buildings = null,
  roads = null,
  preResolvedAnchors = null,
  maxAnisotropy = null,
  commercialBuildings = null,
} = {}) {
  if (!THREE || typeof THREE.Group !== 'function') {
    throw new TypeError('createAlignedOsmSignGroup requires a valid THREE namespace');
  }

  const safeOriginX = Number.isFinite(originX) ? originX : 0;
  const safeOriginZ = Number.isFinite(originZ) ? originZ : 0;
  const safeMaxSigns = Number.isFinite(maxSigns) ? Math.max(0, Math.floor(maxSigns)) : 32;

  const group = new THREE.Group();
  group.name = 'osm-aligned-storefront-signs';

  const verifiedPois = filterVerifiedOsmPois(pois);
  const buildingCandidateHandle = Array.isArray(commercialBuildings) && commercialBuildings.length > 0
    ? buildNamedCommercialBuildingSignCandidates({
        buildings: commercialBuildings,
        roads,
        pois: verifiedPois,
        chunkBounds,
      })
    : null;
  const buildingPois = buildingCandidateHandle ? buildingCandidateHandle.candidates : [];
  const mergedPois = buildingPois.length > 0 ? [...verifiedPois, ...buildingPois] : verifiedPois;
  const buildingCandidateIds = new Set(buildingPois.map(c => c.id));
  const effectiveAnchors = mergePreResolvedAnchors(preResolvedAnchors, buildingCandidateHandle?.preResolvedAnchors);

  const recipes = safeMaxSigns > 0 && mergedPois.length > 0
    ? buildAlignedStorefrontSigns({
        pois: mergedPois,
        chunkBounds,
        maxSigns: safeMaxSigns,
        hour,
        weather,
      })
    : [];

  const sharedGeometries = [];
  const sharedEdgeMaterials = new Map();
  const faceMaterials = [];
  const textures = [];
  const signEntries = [];
  const steleBases = [];
  const signSupports = [];
  let steleInstancedMesh = null;
  let supportInstancedMesh = null;
  let disposed = false;

  if (recipes.length > 0) {
    const unitBoardGeo = new THREE.BoxGeometry(1, 1, 1);
    sharedGeometries.push(unitBoardGeo);

    const getEdgeMaterial = (palette) => {
      const key = palette.id;
      let mat = sharedEdgeMaterials.get(key);
      if (!mat) {
        const isStele = palette.signForm === 'granite-stele';
        mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(isStele ? palette.backgroundHex : palette.accentHex),
          roughness: isStele ? 0.88 : 0.46,
          metalness: isStele ? 0.06 : 0.32,
        });
        sharedEdgeMaterials.set(key, mat);
      }
      return mat;
    };

    for (let i = 0; i < recipes.length; i++) {
      const recipe = recipes[i];
      const palette = recipe.palette || classifyStorefrontPalette({
        name: recipe.displayName,
        category: recipe.category,
      });
      const isStele = palette.signForm === 'granite-stele';
      const initialEmissive = computeStorefrontEmissiveIntensity({ hour, weather, palette });

      const texture = createOsmSignCanvasTexture(
        THREE,
        recipe.displayName,
        palette,
        recipe.signWidthM,
        recipe.signHeightM,
        maxAnisotropy,
      );
      if (texture) textures.push(texture);

      const faceMatOpts = {
        color: texture ? 0xffffff : new THREE.Color(palette.backgroundHex),
        emissive: new THREE.Color(palette.emissiveHex),
        emissiveIntensity: initialEmissive,
        roughness: isStele ? 0.82 : 0.42,
        metalness: isStele ? 0.08 : 0.14,
      };
      if (texture) {
        faceMatOpts.map = texture;
        faceMatOpts.emissiveMap = texture;
      }

      const faceMaterial = new THREE.MeshStandardMaterial(faceMatOpts);
      faceMaterials.push(faceMaterial);

      const edgeMaterial = getEdgeMaterial(palette);
      // 6-face BoxGeometry material slots: +X, -X, +Y, -Y use shared edge material; +Z, -Z show the Chinese sign face.
      const boardMaterials = [
        edgeMaterial,
        edgeMaterial,
        edgeMaterial,
        edgeMaterial,
        faceMaterial,
        faceMaterial,
      ];

      const boardDepth = isStele ? 0.34 : 0.18;
      const mesh = new THREE.Mesh(unitBoardGeo, boardMaterials);
      mesh.name = `osm-sign:${recipe.poiId}`;
      mesh.scale.set(recipe.signWidthM, recipe.signHeightM, boardDepth);

      const mount = resolveOsmSignMount({
        recipe,
        buildings,
        roads,
        preResolvedAnchors: effectiveAnchors,
      });
      const isBuildingSign = buildingCandidateIds.has(recipe.poiId);
      const signProvenance = isBuildingSign ? BUILDING_FACADE_SIGN_PROVENANCE : STOREFRONT_PROVENANCE;
      const entranceMeta = isBuildingSign ? buildingCandidateHandle.entranceByCandidateId[recipe.poiId] : null;
      const groundY = resolveGroundElevation(sampleGroundY, mount.worldX, mount.worldZ, recipe.worldY);
      const localX = mount.worldX - safeOriginX;
      const localZ = mount.worldZ - safeOriginZ;
      const localY = groundY + recipe.mountHeightM;

      mesh.position.set(localX, localY, localZ);
      const yaw = mount.yaw;
      mesh.rotation.y = yaw;
      mesh.castShadow = isStele;
      mesh.receiveShadow = true;

      mesh.userData = {
        poiId: recipe.poiId,
        displayName: recipe.displayName,
        paletteId: palette.id,
        signForm: palette.signForm,
        category: recipe.category,
        worldX: recipe.worldX,
        worldY: groundY,
        worldZ: recipe.worldZ,
        mountWorldX: mount.worldX,
        mountWorldZ: mount.worldZ,
        mountKind: mount.mountKind,
        supportKind: mount.supportKind,
        signWidthM: recipe.signWidthM,
        signHeightM: recipe.signHeightM,
        mountHeightM: recipe.mountHeightM,
        emissiveIntensity: initialEmissive,
        hasCanvasTexture: Boolean(texture),
        provenance: signProvenance,
        signSource: isBuildingSign ? 'osm-building-facade' : 'osm-poi',
        ...(entranceMeta ? {
          entranceBasis: entranceMeta.basis,
          entranceEstimated: entranceMeta.estimated,
          entranceDoorWorld: { x: entranceMeta.doorCenter.x, z: entranceMeta.doorCenter.z },
        } : {}),
      };

      group.add(mesh);

      signEntries.push({
        poiId: recipe.poiId,
        displayName: recipe.displayName,
        palette,
        paletteId: palette.id,
        category: recipe.category,
        worldX: recipe.worldX,
        worldY: groundY,
        worldZ: recipe.worldZ,
        signWidthM: recipe.signWidthM,
        signHeightM: recipe.signHeightM,
        mountHeightM: recipe.mountHeightM,
        emissiveIntensity: initialEmissive,
        provenance: signProvenance,
        mesh,
        faceMaterial,
        texture,
      });

      if (isStele) {
        const plinthH = Math.max(0.35, recipe.mountHeightM - recipe.signHeightM * 0.5);
        steleBases.push({
          x: localX,
          y: groundY + plinthH * 0.5,
          z: localZ,
          w: recipe.signWidthM + 0.28,
          h: plinthH,
          d: boardDepth + 0.22,
          yaw,
        });
      } else if (mount.mountKind === 'wall') {
        const bracketW = Math.min(0.32, recipe.signWidthM * 0.35);
        const bracketH = Math.min(0.24, recipe.signHeightM * 0.35);
        const bracketD = 0.34;
        signSupports.push({
          x: localX - Math.sin(yaw) * 0.16,
          y: localY,
          z: localZ - Math.cos(yaw) * 0.16,
          w: bracketW,
          h: bracketH,
          d: bracketD,
          yaw,
        });
      } else {
        const poleH = Math.max(0.35, recipe.mountHeightM - recipe.signHeightM * 0.5 + 0.05);
        signSupports.push({
          x: localX,
          y: groundY + poleH * 0.5,
          z: localZ,
          w: 0.14,
          h: poleH,
          d: 0.14,
          yaw,
        });
      }
    }

    // Batch all residential compound granite stele plinths into a single InstancedMesh (1 DrawCall).
    if (steleBases.length > 0 && typeof THREE.InstancedMesh === 'function') {
      const plinthGeo = new THREE.BoxGeometry(1, 1, 1);
      sharedGeometries.push(plinthGeo);
      const plinthMat = new THREE.MeshStandardMaterial({
        color: 0x3b3f46,
        roughness: 0.92,
        metalness: 0.04,
      });
      sharedEdgeMaterials.set('__stele-plinth__', plinthMat);

      steleInstancedMesh = new THREE.InstancedMesh(plinthGeo, plinthMat, steleBases.length);
      steleInstancedMesh.name = 'osm-residential-stele-plinths';
      steleInstancedMesh.castShadow = true;
      steleInstancedMesh.receiveShadow = true;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < steleBases.length; i++) {
        const b = steleBases[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        steleInstancedMesh.setMatrixAt(i, dummy.matrix);
      }
      if (steleInstancedMesh.instanceMatrix) {
        steleInstancedMesh.instanceMatrix.needsUpdate = true;
      }
      group.add(steleInstancedMesh);
    }

    // Batch all non-stele sign supports (wall brackets / street poles) into 1 InstancedMesh (<= 1 box per sign).
    if (signSupports.length > 0 && typeof THREE.InstancedMesh === 'function') {
      const supportGeo = new THREE.BoxGeometry(1, 1, 1);
      sharedGeometries.push(supportGeo);
      const supportMat = new THREE.MeshStandardMaterial({
        color: 0x43484f,
        roughness: 0.62,
        metalness: 0.42,
      });
      sharedEdgeMaterials.set('__sign-support__', supportMat);

      supportInstancedMesh = new THREE.InstancedMesh(supportGeo, supportMat, signSupports.length);
      supportInstancedMesh.name = 'osm-sign-supports';
      supportInstancedMesh.castShadow = false;
      supportInstancedMesh.receiveShadow = true;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < signSupports.length; i++) {
        const s = signSupports[i];
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.scale.set(s.w, s.h, s.d);
        dummy.updateMatrix();
        supportInstancedMesh.setMatrixAt(i, dummy.matrix);
      }
      if (supportInstancedMesh.instanceMatrix) {
        supportInstancedMesh.instanceMatrix.needsUpdate = true;
      }
      group.add(supportInstancedMesh);
    }
  }

  function updateLighting(nextHour = 19, nextWeather = 'clear') {
    if (disposed) {
      return { hour: nextHour, weather: nextWeather, count: 0, maxEmissiveIntensity: 0 };
    }
    let maxEmissiveIntensity = 0;
    for (let i = 0; i < signEntries.length; i++) {
      const entry = signEntries[i];
      const intensity = computeStorefrontEmissiveIntensity({
        hour: nextHour,
        weather: nextWeather,
        palette: entry.palette,
      });
      entry.faceMaterial.emissiveIntensity = intensity;
      entry.emissiveIntensity = intensity;
      if (entry.mesh && entry.mesh.userData) {
        entry.mesh.userData.emissiveIntensity = intensity;
      }
      if (intensity > maxEmissiveIntensity) {
        maxEmissiveIntensity = intensity;
      }
    }
    return {
      hour: nextHour,
      weather: nextWeather,
      count: signEntries.length,
      maxEmissiveIntensity,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    if (typeof group.removeFromParent === 'function') {
      group.removeFromParent();
    }

    for (let i = 0; i < textures.length; i++) {
      if (textures[i] && typeof textures[i].dispose === 'function') {
        textures[i].dispose();
      }
    }
    textures.length = 0;

    for (let i = 0; i < faceMaterials.length; i++) {
      if (faceMaterials[i] && typeof faceMaterials[i].dispose === 'function') {
        faceMaterials[i].dispose();
      }
    }
    faceMaterials.length = 0;

    for (const mat of sharedEdgeMaterials.values()) {
      if (mat && typeof mat.dispose === 'function') {
        mat.dispose();
      }
    }
    sharedEdgeMaterials.clear();

    for (let i = 0; i < sharedGeometries.length; i++) {
      if (sharedGeometries[i] && typeof sharedGeometries[i].dispose === 'function') {
        sharedGeometries[i].dispose();
      }
    }
    sharedGeometries.length = 0;

    if (steleInstancedMesh && typeof steleInstancedMesh.dispose === 'function') {
      steleInstancedMesh.dispose();
    }
    steleInstancedMesh = null;

    if (supportInstancedMesh && typeof supportInstancedMesh.dispose === 'function') {
      supportInstancedMesh.dispose();
    }
    supportInstancedMesh = null;

    if (typeof group.clear === 'function') {
      group.clear();
    }
    signEntries.length = 0;
  }

  const publicSigns = Object.freeze(signEntries.map((entry) => ({
    poiId: entry.poiId,
    displayName: entry.displayName,
    paletteId: entry.paletteId,
    category: entry.category,
    worldX: entry.worldX,
    worldY: entry.worldY,
    worldZ: entry.worldZ,
    signWidthM: entry.signWidthM,
    signHeightM: entry.signHeightM,
    mountHeightM: entry.mountHeightM,
    get emissiveIntensity() {
      return entry.emissiveIntensity;
    },
    provenance: entry.provenance,
    mesh: entry.mesh,
  })));
  const triangleCount = (publicSigns.length + steleBases.length + signSupports.length) * 12;

  group.userData = {
    provenance: STOREFRONT_PROVENANCE,
    signCount: publicSigns.length,
    triangleCount,
    updateLighting,
    dispose,
  };

  return {
    group,
    signs: publicSigns,
    count: publicSigns.length,
    triangleCount,
    provenance: STOREFRONT_PROVENANCE,
    updateLighting,
    dispose,
  };
}
