// Procedural rooftop equipment kit for flat roofs.
// All dimensions, proportions, and material tints are authored estimates
// (estimated: true, provenance: 'authored-estimate'), not field measurements.
// No prices, brand logos, or QR codes appear on any generated pieces.

export const ROOF_EQUIPMENT_MAX_HEIGHT = 2.5;
export const ROOF_EQUIPMENT_MAX_PIECES = 36;
export const ROOF_EQUIPMENT_MARGIN = 0.35;

export const ROOF_EQUIPMENT_MODULES = Object.freeze({
  'cooling-tower': Object.freeze({
    id: 'cooling-tower',
    families: Object.freeze(['commercial', 'office']),
    maxHeight: 2.1,
    estimated: true,
    provenance: 'authored-estimate',
  }),
  'pv-array': Object.freeze({
    id: 'pv-array',
    families: Object.freeze(['office', 'civic', 'commercial']),
    probability: 0.25,
    maxHeight: 0.47,
    estimated: true,
    provenance: 'authored-estimate',
  }),
  'stilt-tank': Object.freeze({
    id: 'stilt-tank',
    families: Object.freeze(['residential']),
    maxHeight: 1.45,
    estimated: true,
    provenance: 'authored-estimate',
  }),
  'solar-heater': Object.freeze({
    id: 'solar-heater',
    families: Object.freeze(['residential']),
    maxLevels: 8,
    probability: 0.4,
    maxHeight: 1.5,
    estimated: true,
    provenance: 'authored-estimate',
  }),
  'roof-garden': Object.freeze({
    id: 'roof-garden',
    families: Object.freeze(['residential']),
    probability: 0.2,
    maxHeight: 0.44,
    estimated: true,
    provenance: 'authored-estimate',
  }),
  'lift-room': Object.freeze({
    id: 'lift-room',
    families: Object.freeze(['commercial', 'office', 'civic', 'residential']),
    minHeight: 24,
    maxHeight: 2.2,
    estimated: true,
    provenance: 'authored-estimate',
  }),
  'duct-run': Object.freeze({
    id: 'duct-run',
    families: Object.freeze(['commercial', 'office', 'civic', 'residential']),
    maxHeight: 0.3,
    estimated: true,
    provenance: 'authored-estimate',
  }),
});

const AVOID_GAP = 0.15;

function mulberry32(seed) {
  let state = (Math.floor(Number(seed) || 0) >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(seed, family) {
  let h = (Math.floor(Number(seed) || 0) ^ 0x811c9dc5) >>> 0;
  const text = String(family || 'residential');
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function normalizeFamily(family) {
  if (family === 'house') return 'residential';
  if (family === 'commercial' || family === 'office' || family === 'civic' || family === 'residential') {
    return family;
  }
  return 'residential';
}

function rectsOverlap(ax, az, aw, ad, bx, bz, bw, bd, pad = 0) {
  return (
    Math.abs(ax - bx) < (aw + bw) * 0.5 + pad - 1e-6 &&
    Math.abs(az - bz) < (ad + bd) * 0.5 + pad - 1e-6
  );
}

function fitsInside(cx, cz, w, d, limA, limB) {
  return (
    w > 0 &&
    d > 0 &&
    Math.abs(cx) + w * 0.5 <= limA + 1e-6 &&
    Math.abs(cz) + d * 0.5 <= limB + 1e-6
  );
}

function toLocalPiece(place, lx, lz, lw, ld, bottom, height, color, kind, top) {
  const rx = place.rotated ? -lz : lx;
  const rz = place.rotated ? lx : lz;
  const rw = place.rotated ? ld : lw;
  const rd = place.rotated ? lw : ld;
  const safeBottom = Math.max(top, bottom);
  const maxAllowedHeight = ROOF_EQUIPMENT_MAX_HEIGHT - (safeBottom - top);
  const safeHeight = Math.min(height, maxAllowedHeight);
  if (!(rw > 0 && rd > 0 && safeHeight > 0)) return null;
  const piece = {
    kind,
    x: place.cx + rx,
    z: place.cz + rz,
    width: rw,
    depth: rd,
    bottom: safeBottom,
    height: safeHeight,
    color,
  };
  if (
    !Number.isFinite(piece.x) ||
    !Number.isFinite(piece.z) ||
    !Number.isFinite(piece.width) ||
    !Number.isFinite(piece.depth) ||
    !Number.isFinite(piece.bottom) ||
    !Number.isFinite(piece.height)
  ) {
    return null;
  }
  return piece;
}

function tryPlaceRect(modW, modD, limA, limB, occupied, rng) {
  const orientations = rng() < 0.5
    ? [[modW, modD, false], [modD, modW, true]]
    : [[modD, modW, true], [modW, modD, false]];

  for (const [w, d, rotated] of orientations) {
    const spanX = limA - w * 0.5;
    const spanZ = limB - d * 0.5;
    if (spanX < -1e-6 || spanZ < -1e-6) continue;
    const usableX = Math.max(0, spanX);
    const usableZ = Math.max(0, spanZ);

    const stepX = Math.max(0.65, Math.min(1.4, w * 0.55));
    const stepZ = Math.max(0.65, Math.min(1.4, d * 0.55));
    const xs = [usableX, -usableX, 0];
    const zs = [usableZ, -usableZ, 0];
    for (let x = -usableX + stepX * 0.5; x < usableX; x += stepX) xs.push(x);
    for (let z = -usableZ + stepZ * 0.5; z < usableZ; z += stepZ) zs.push(z);

    // Deterministic quadrant bias from rng
    const dirX = rng() < 0.5 ? 1 : -1;
    const dirZ = rng() < 0.5 ? 1 : -1;
    const orderedX = xs
      .filter(v => Math.abs(v) <= usableX + 1e-6)
      .sort((a, b) => (b - a) * dirX);
    const orderedZ = zs
      .filter(v => Math.abs(v) <= usableZ + 1e-6)
      .sort((a, b) => (b - a) * dirZ);

    const startX = orderedX.length ? Math.floor(rng() * orderedX.length) : 0;
    const startZ = orderedZ.length ? Math.floor(rng() * orderedZ.length) : 0;

    for (let ix = 0; ix < orderedX.length; ix++) {
      const cx = orderedX[(startX + ix) % orderedX.length];
      for (let iz = 0; iz < orderedZ.length; iz++) {
        const cz = orderedZ[(startZ + iz) % orderedZ.length];
        if (!fitsInside(cx, cz, w, d, limA, limB)) continue;
        let blocked = false;
        for (const rect of occupied) {
          if (rectsOverlap(cx, cz, w, d, rect.x, rect.z, rect.w, rect.d, AVOID_GAP)) {
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          const placed = { cx, cz, w, d, rotated };
          occupied.push({ x: cx, z: cz, w, d });
          return placed;
        }
      }
    }
  }
  return null;
}

// a. Cooling tower row (commercial/office): 2-3 units, 1.6x1.6x1.9 + fan-shroud (0.2) + 3 louvers
function buildCoolingTower(place, top, count) {
  const out = [];
  const unitW = 1.6;
  const unitD = 1.6;
  const unitH = 1.9;
  const gap = 0.28;
  const totalW = count * unitW + (count - 1) * gap;
  const startX = -totalW * 0.5 + unitW * 0.5;
  for (let i = 0; i < count; i++) {
    const ux = startX + i * (unitW + gap);
    out.push(toLocalPiece(place, ux, 0, unitW, unitD, top, unitH, 0x9aa2a6, 'cooling-tower', top));
    out.push(toLocalPiece(place, ux, 0, 1.16, 1.16, top + unitH, 0.2, 0x3b4044, 'fan-shroud', top));
    for (let l = 0; l < 3; l++) {
      out.push(
        toLocalPiece(
          place,
          ux,
          unitD * 0.5 - 0.04,
          1.28,
          0.08,
          top + 0.34 + l * 0.38,
          0.14,
          0x4c5358,
          'cooling-louver',
          top,
        ),
      );
    }
  }
  return out.filter(Boolean);
}

// b. Rooftop PV array (office/civic/commercial): 3-6 rows, 3 stepped panels (0.05 thick, ~18 deg tilt) + silver frame
function buildPvArray(place, top, rows, rowWidth) {
  const out = [];
  const rowDepth = 1.08;
  const rowGap = 0.42;
  const totalD = rows * rowDepth + (rows - 1) * rowGap;
  const startZ = -totalD * 0.5 + rowDepth * 0.5;
  const stripD = 0.34;
  for (let r = 0; r < rows; r++) {
    const rz = startZ + r * (rowDepth + rowGap);
    for (let step = 0; step < 3; step++) {
      const sz = rz + (step - 1) * 0.34;
      const sb = top + 0.16 + step * 0.11; // ~18 deg stepped slope
      out.push(toLocalPiece(place, 0, sz, rowWidth, stripD, sb, 0.05, 0x1e2c3d, 'pv-array', top));
    }
    out.push(toLocalPiece(place, 0, rz - 0.46, rowWidth + 0.04, 0.06, top + 0.14, 0.06, 0xc3cbd0, 'pv-frame', top));
  }
  return out.filter(Boolean);
}

// c. Stainless steel stilt water tank (residential): 1.2x1.2x1.0 + 4 legs (0.08) + 2 base channels
function buildStiltTank(place, top) {
  const out = [];
  const legH = 0.37;
  const baseH = 0.08;
  out.push(toLocalPiece(place, 0, 0, 1.2, 1.2, top + baseH + legH, 1.0, 0xb8c0c6, 'stilt-tank', top));
  for (const sx of [-0.52, 0.52]) {
    for (const sz of [-0.52, 0.52]) {
      out.push(toLocalPiece(place, sx, sz, 0.08, 0.08, top + baseH, legH, 0x7c858c, 'stilt-tank-leg', top));
    }
  }
  for (const sz of [-0.52, 0.52]) {
    out.push(toLocalPiece(place, 0, sz, 1.28, 0.1, top, baseH, 0x626a70, 'stilt-tank-channel', top));
  }
  return out.filter(Boolean);
}

// d. Solar water heater (old residential <= 8 floors): 1.8x0.45x0.45 tank + 10-14 vacuum tubes (0.06 wide, stepped) + 3 brackets
function buildSolarHeater(place, top, tubeCount) {
  const out = [];
  const tankW = 1.8;
  const tankD = 0.45;
  const tankH = 0.45;
  // Horizontal insulated tank at rear top
  out.push(toLocalPiece(place, 0, -0.52, tankW, tankD, top + 1.05, tankH, 0xd0d6da, 'solar-heater', top));
  // 3 bracket members: 2 rear uprights + 1 front lower rail
  out.push(toLocalPiece(place, -0.72, -0.52, 0.07, 0.07, top, 1.05, 0x687076, 'solar-bracket', top));
  out.push(toLocalPiece(place, 0.72, -0.52, 0.07, 0.07, top, 1.05, 0x687076, 'solar-bracket', top));
  out.push(toLocalPiece(place, 0, 0.56, 1.72, 0.08, top, 0.34, 0x687076, 'solar-bracket', top));
  // 10-14 vacuum tubes (0.06m wide), arranged along tank width with stepped slope height
  const span = 1.62;
  const stepX = tubeCount > 1 ? span / (tubeCount - 1) : 0;
  for (let i = 0; i < tubeCount; i++) {
    const tx = -span * 0.5 + i * stepX;
    // Slight stepped descent along front/back tiers to read as sloped collector array
    const tier = i % 3;
    const tz = 0.08 + tier * 0.05;
    const tb = top + 0.64 - tier * 0.08;
    out.push(toLocalPiece(place, tx, tz, 0.06, 0.96, tb, 0.06, 0x253344, 'solar-tube', top));
  }
  return out.filter(Boolean);
}

// e. Rooftop vegetable garden (residential): 2-4 foam/planter boxes (0.6x0.4x0.3) + green tops + 1 blue bucket
function buildRoofGarden(place, top, boxCount, rng) {
  const out = [];
  const cols = 2;
  for (let i = 0; i < boxCount; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const bx = (col - 0.5) * 0.74 - 0.16;
    const bz = (row - (boxCount > 2 ? 0.5 : 0)) * 0.54;
    const boxColor = rng() < 0.55 ? 0xe2e4df : 0xa65b45;
    out.push(toLocalPiece(place, bx, bz, 0.6, 0.4, top, 0.3, boxColor, 'roof-garden', top));
    const leafColor = rng() < 0.5 ? 0x547c44 : 0x668f4e;
    out.push(toLocalPiece(place, bx, bz, 0.56, 0.36, top + 0.3, 0.14, leafColor, 'roof-garden-foliage', top));
  }
  out.push(toLocalPiece(place, 0.68, 0.14, 0.34, 0.34, top, 0.42, 0x2f6fa3, 'roof-garden-bucket', top));
  return out.filter(Boolean);
}

// f. Elevator machine room (building height > 24m): 2.4x2.0x2.2 + 2 louver bands + 3 ladder pieces
function buildLiftRoom(place, top) {
  const out = [];
  out.push(toLocalPiece(place, 0, 0, 2.4, 2.0, top, 2.2, 0x9b9890, 'lift-room', top));
  out.push(toLocalPiece(place, 0, 1.04, 1.6, 0.08, top + 1.44, 0.22, 0x4d5459, 'lift-louver', top));
  out.push(toLocalPiece(place, 0, 1.04, 1.6, 0.08, top + 1.76, 0.22, 0x4d5459, 'lift-louver', top));
  // 3 ladder members on side wall
  out.push(toLocalPiece(place, 1.24, -0.18, 0.06, 0.06, top, 2.1, 0x595f64, 'lift-ladder', top));
  out.push(toLocalPiece(place, 1.24, 0.18, 0.06, 0.06, top, 2.1, 0x595f64, 'lift-ladder', top));
  out.push(toLocalPiece(place, 1.24, 0, 0.06, 0.38, top + 0.25, 1.65, 0x595f64, 'lift-ladder', top));
  return out.filter(Boolean);
}

// g. Roof duct run: 1-2 low 0.3x0.3 duct segments hugging the roof between two equipment anchors
function buildDuctRun(anchors, top, limA, limB, avoidRects) {
  if (anchors.length < 2) return [];
  const a = anchors[0];
  const b = anchors[1];
  const ductSize = 0.3;
  const segments = [];

  const canPlaceSeg = (cx, cz, w, d) => {
    if (!(w >= 0.45 || d >= 0.45)) return false;
    if (!fitsInside(cx, cz, w, d, limA, limB)) return false;
    for (const r of avoidRects) {
      if (rectsOverlap(cx, cz, w, d, r.x, r.z, r.w, r.d, 0.02)) return false;
    }
    return true;
  };

  // Try L-shaped 1-2 orthogonal segments along X then Z
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const sx = Math.sign(dx) || 1;
  const sz = Math.sign(dz) || 1;

  // Segment 1 along X from edge of A toward b.x
  const xStart = a.x + sx * (a.w * 0.5 + 0.04);
  const xEnd = b.x;
  const lenX = Math.abs(xEnd - xStart);
  if (lenX >= 0.5) {
    const cx = (xStart + xEnd) * 0.5;
    const cz = a.z;
    if (canPlaceSeg(cx, cz, lenX, ductSize)) {
      segments.push({
        kind: 'duct-run',
        x: cx,
        z: cz,
        width: lenX,
        depth: ductSize,
        bottom: top,
        height: ductSize,
        color: 0x8c959b,
      });
    }
  }

  // Segment 2 along Z from a.z toward edge of B
  const zStart = a.z;
  const zEnd = b.z - sz * (b.d * 0.5 + 0.04);
  const lenZ = Math.abs(zEnd - zStart);
  if (lenZ >= 0.5) {
    const cx = b.x;
    const cz = (zStart + zEnd) * 0.5;
    if (canPlaceSeg(cx, cz, ductSize, lenZ)) {
      segments.push({
        kind: 'duct-run',
        x: cx,
        z: cz,
        width: ductSize,
        depth: lenZ,
        bottom: top,
        height: ductSize,
        color: 0x8c959b,
      });
    }
  }

  return segments.slice(0, 2);
}

/**
 * Plan deterministic procedural rooftop equipment boxes in local (u, v) roof coordinates.
 * Output items share the same parameter semantics as flatRoofDetails' box() helper.
 */
export function planRoofEquipment({
  halfA,
  halfB,
  top = 0,
  family = 'residential',
  seed = 0,
  area,
  avoid = [],
  levels,
  buildingHeight,
} = {}) {
  if (
    !Number.isFinite(halfA) ||
    !Number.isFinite(halfB) ||
    !Number.isFinite(top) ||
    halfA <= ROOF_EQUIPMENT_MARGIN + 0.5 ||
    halfB <= ROOF_EQUIPMENT_MARGIN + 0.5
  ) {
    return [];
  }

  const limA = halfA - ROOF_EQUIPMENT_MARGIN;
  const limB = halfB - ROOF_EQUIPMENT_MARGIN;
  const roofArea = Number.isFinite(area) ? area : 4 * halfA * halfB;
  if (roofArea < 30) return [];

  const normFamily = normalizeFamily(family);
  const effectiveHeight = Number.isFinite(buildingHeight) ? buildingHeight : top;
  const effectiveLevels = Number.isFinite(levels) ? levels : Math.max(1, Math.round(effectiveHeight / 3));
  const rng = mulberry32(hashSeed(seed, normFamily));

  const avoidRects = [];
  for (const r of avoid ?? []) {
    if (!r) continue;
    const rx = Number(r.x);
    const rz = Number(r.z);
    const rw = Number(r.w);
    const rd = Number(r.d);
    if (Number.isFinite(rx) && Number.isFinite(rz) && rw > 0 && rd > 0) {
      avoidRects.push({ x: rx, z: rz, w: rw, d: rd });
    }
  }
  const occupied = avoidRects.map(r => ({ ...r }));

  // Build ordered candidate module list based on family, height, levels, and seed probabilities
  const targetModules = 2 + Math.floor(rng() * 3); // 2-4 modules
  const candidates = [];

  if (normFamily === 'commercial' || normFamily === 'office') {
    if (effectiveHeight > 24 && rng() < 0.72) candidates.push('lift-room');
    if (rng() < 0.25) candidates.push('pv-array');
    candidates.push('cooling-tower');
    if (effectiveHeight > 24 && !candidates.includes('lift-room')) candidates.push('lift-room');
    if (!candidates.includes('pv-array') && rng() < 0.15) candidates.push('pv-array');
    candidates.push('duct-run');
  } else if (normFamily === 'civic') {
    if (rng() < 0.25) candidates.push('pv-array');
    if (effectiveHeight > 24 && rng() < 0.65) candidates.push('lift-room');
    candidates.push('cooling-tower');
    if (!candidates.includes('pv-array')) candidates.push('pv-array');
    candidates.push('duct-run');
  } else {
    // residential
    if (effectiveLevels <= 8 && rng() < 0.4) candidates.push('solar-heater');
    if (rng() < 0.2) candidates.push('roof-garden');
    if (effectiveHeight > 24 && rng() < 0.7) candidates.push('lift-room');
    candidates.push('stilt-tank');
    if (effectiveLevels <= 8 && !candidates.includes('solar-heater') && rng() < 0.25) {
      candidates.push('solar-heater');
    }
    if (!candidates.includes('roof-garden') && rng() < 0.12) {
      candidates.push('roof-garden');
    }
    candidates.push('duct-run');
  }

  const pieces = [];
  const anchors = [];
  let placedModules = 0;

  const appendChecked = items => {
    const valid = [];
    for (const item of items) {
      if (!item) continue;
      if (!fitsInside(item.x, item.z, item.width, item.depth, limA, limB)) continue;
      let hitsAvoid = false;
      for (const r of avoidRects) {
        if (rectsOverlap(item.x, item.z, item.width, item.depth, r.x, r.z, r.w, r.d, 0.01)) {
          hitsAvoid = true;
          break;
        }
      }
      if (hitsAvoid) continue;
      if (item.bottom < top - 1e-6 || item.bottom - top + item.height > ROOF_EQUIPMENT_MAX_HEIGHT + 1e-6) continue;
      valid.push(item);
    }
    if (!valid.length || pieces.length + valid.length > ROOF_EQUIPMENT_MAX_PIECES) return false;
    pieces.push(...valid);
    return true;
  };

  for (const modId of candidates) {
    if (placedModules >= targetModules || pieces.length >= ROOF_EQUIPMENT_MAX_PIECES) break;
    const remaining = ROOF_EQUIPMENT_MAX_PIECES - pieces.length;

    if (modId === 'duct-run') {
      if (remaining < 1) continue;
      const ductAnchors = anchors.length >= 2
        ? anchors
        : anchors.length === 1 && avoidRects.length >= 1
          ? [anchors[0], avoidRects[0]]
          : [];
      const segs = buildDuctRun(ductAnchors, top, limA, limB, avoidRects);
      if (segs.length && appendChecked(segs)) {
        placedModules++;
      }
      continue;
    }

    if (modId === 'cooling-tower') {
      const wantCount = rng() < 0.5 ? 2 : 3;
      const count = remaining >= wantCount * 5 ? wantCount : remaining >= 10 ? 2 : 0;
      if (count < 2) continue;
      const modW = count * 1.6 + (count - 1) * 0.28;
      const modD = 1.68;
      const place = tryPlaceRect(modW, modD, limA, limB, occupied, rng);
      if (place && appendChecked(buildCoolingTower(place, top, count))) {
        anchors.push({ x: place.cx, z: place.cz, w: place.w, d: place.d });
        placedModules++;
      }
    } else if (modId === 'pv-array') {
      const wantRows = 3 + Math.floor(rng() * 4); // 3-6 rows
      const maxRowsByBudget = Math.floor(remaining / 4);
      const rows = Math.min(wantRows, maxRowsByBudget);
      if (rows < 3) continue;
      const rowWidth = 2.0 + Math.floor(rng() * 3) * 0.2;
      const modD = rows * 1.08 + (rows - 1) * 0.42;
      const place = tryPlaceRect(rowWidth + 0.08, modD + 0.08, limA, limB, occupied, rng);
      if (place && appendChecked(buildPvArray(place, top, rows, rowWidth))) {
        anchors.push({ x: place.cx, z: place.cz, w: place.w, d: place.d });
        placedModules++;
      }
    } else if (modId === 'stilt-tank') {
      if (remaining < 7) continue;
      const place = tryPlaceRect(1.32, 1.28, limA, limB, occupied, rng);
      if (place && appendChecked(buildStiltTank(place, top))) {
        anchors.push({ x: place.cx, z: place.cz, w: place.w, d: place.d });
        placedModules++;
      }
    } else if (modId === 'solar-heater') {
      const wantTubes = 10 + Math.floor(rng() * 5); // 10-14 tubes
      const maxTubes = Math.min(wantTubes, remaining - 4);
      if (maxTubes < 10) continue;
      const place = tryPlaceRect(1.88, 1.56, limA, limB, occupied, rng);
      if (place && appendChecked(buildSolarHeater(place, top, maxTubes))) {
        anchors.push({ x: place.cx, z: place.cz, w: place.w, d: place.d });
        placedModules++;
      }
    } else if (modId === 'roof-garden') {
      const wantBoxes = 2 + Math.floor(rng() * 3); // 2-4 boxes
      const maxBoxes = Math.min(wantBoxes, Math.floor((remaining - 1) / 2));
      if (maxBoxes < 2) continue;
      const place = tryPlaceRect(1.9, maxBoxes > 2 ? 1.15 : 0.65, limA, limB, occupied, rng);
      if (place && appendChecked(buildRoofGarden(place, top, maxBoxes, rng))) {
        anchors.push({ x: place.cx, z: place.cz, w: place.w, d: place.d });
        placedModules++;
      }
    } else if (modId === 'lift-room') {
      if (remaining < 6) continue;
      const place = tryPlaceRect(2.62, 2.24, limA, limB, occupied, rng);
      if (place && appendChecked(buildLiftRoom(place, top))) {
        anchors.push({ x: place.cx, z: place.cz, w: place.w, d: place.d });
        placedModules++;
      }
    }
  }

  return pieces;
}
