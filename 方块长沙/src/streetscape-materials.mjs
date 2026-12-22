import * as THREE from 'three';

export const STREETSCAPE_MATERIAL_VERSION = 1;
export const DETAIL_TEXTURE_SIZE = 128;
export const PLAQUE_ATLAS_SLOT_WIDTH = 256;
export const PLAQUE_ATLAS_SLOT_HEIGHT = 64;

export const ACCENT_SURFACE = Object.freeze({
  DEFAULT: 0,
  BENCH_WOOD: 1,
  AWNING_CANVAS: 2,
  CAST_IRON: 3,
});

export const HISTORIC_SURFACE = Object.freeze({
  WOOD: 0,
  STONE: 1,
  GOLD: 2,
  LANTERN: 3,
  PLAQUE: 4,
  TILE: 5,
});

const GOLD_HEX_SET = new Set([0xc9a354, 0xd4af37, 0xd9a838, 0xbca371]);
const STONE_HEX_SET = new Set([0x85776a, 0xa9a59e, 0xb8b4ac]);
const TILE_HEX_SET = new Set([0x2f3437, 0x3d4545]);

function hashU32(x, y, seed = 0) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function hash01(x, y, seed = 0) {
  return hashU32(x, y, seed) / 4294967296;
}

function tileableValueNoise(x, y, periodX, periodY, seed) {
  const fx = ((x % periodX) + periodX) % periodX;
  const fy = ((y % periodY) + periodY) % periodY;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % periodX;
  const y1 = (y0 + 1) % periodY;
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const v00 = hash01(x0, y0, seed);
  const v10 = hash01(x1, y0, seed);
  const v01 = hash01(x0, y1, seed);
  const v11 = hash01(x1, y1, seed);
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}

/**
 * Deterministic 128x128 RGBA shared streetscape detail texture:
 * - R: anisotropic wood grain & plank fiber relief (benches, gate columns/beams, plaques)
 * - G: woven canvas warp/weft & silk rib micro-grain (awnings, lanterns)
 * - B: granite/stone mineral speckle & ceramic tile glaze grain (drum stones, trims, eaves)
 * - A: multi-scale dappled foliage cluster density (camphor canopies)
 */
const DETAIL_DATA_CACHE = new Map();

export function createStreetscapeDetailData(size = DETAIL_TEXTURE_SIZE) {
  const dim = Number.isInteger(size) && size >= 16 ? size : DETAIL_TEXTURE_SIZE;
  const cached = DETAIL_DATA_CACHE.get(dim);
  if (cached) return new Uint8Array(cached);
  const data = new Uint8Array(dim * dim * 4);
  for (let y = 0; y < dim; y++) {
    const v = y / dim;
    for (let x = 0; x < dim; x++) {
      const u = x / dim;
      const idx = (y * dim + x) * 4;

      // R: wood grain fibers stretched along U with subtle cathedral wave
      const warp = tileableValueNoise(u * 4, v * 8, 4, 8, 11) * 0.45;
      const rings = 0.5 + 0.5 * Math.sin((v * 14 + warp * 3.2) * Math.PI * 2);
      const fiber = tileableValueNoise(u * 6, v * 32, 6, 32, 17);
      const fineFiber = tileableValueNoise(u * 12, v * 64, 12, 64, 23);
      const wood = 0.30 * rings + 0.45 * fiber + 0.25 * fineFiber;

      // G: woven canvas cross-hatch (warp + weft threads) + slight weave irregularity
      const warpThread = 0.5 + 0.5 * Math.sin(u * 32 * Math.PI * 2);
      const weftThread = 0.5 + 0.5 * Math.sin(v * 32 * Math.PI * 2);
      const weave = 0.5 * warpThread + 0.5 * weftThread;
      const clothJitter = tileableValueNoise(u * 16, v * 16, 16, 16, 37);
      const canvas = 0.62 * weave + 0.38 * clothJitter;

      // B: granite / carved stone mineral speckle & ceramic micro-variation
      const stoneCoarse = tileableValueNoise(u * 8, v * 8, 8, 8, 53);
      const stoneMed = tileableValueNoise(u * 24, v * 24, 24, 24, 59);
      const stoneSpeck = hash01(x, y, 61);
      const stone = 0.32 * stoneCoarse + 0.40 * stoneMed + 0.28 * stoneSpeck;

      // A: multi-scale dappled camphor leaf-cluster density
      const clusterA = tileableValueNoise(u * 6, v * 6, 6, 6, 73);
      const clusterB = tileableValueNoise(u * 14, v * 14, 14, 14, 79);
      const leafMicro = tileableValueNoise(u * 28, v * 28, 28, 28, 83);
      const canopy = 0.36 * clusterA + 0.42 * clusterB + 0.22 * leafMicro;

      data[idx] = clampByte(wood);
      data[idx + 1] = clampByte(canvas);
      data[idx + 2] = clampByte(stone);
      data[idx + 3] = clampByte(canopy);
    }
  }
  DETAIL_DATA_CACHE.set(dim, new Uint8Array(data));
  return data;
}

export function createStreetscapeDetailTexture(size = DETAIL_TEXTURE_SIZE) {
  const dim = Number.isInteger(size) && size >= 16 ? size : DETAIL_TEXTURE_SIZE;
  const data = createStreetscapeDetailData(dim);
  const texture = new THREE.DataTexture(data, dim, dim, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  texture.userData = {
    worldShared: true,
    streetscapeMaterialVersion: STREETSCAPE_MATERIAL_VERSION,
    role: 'streetscape-detail-atlas',
    size: dim,
  };
  return texture;
}

const INVALID_PLAQUE_CHAR_RE = /[\u0000-\u001f\u007f-\u009f\uFFFD\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;

function hasLoneSurrogate(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
      } else {
        return true;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function hasInvalidPlaqueChar(str) {
  if (typeof str !== 'string') return true;
  if (typeof str.isWellFormed === 'function' ? !str.isWellFormed() : hasLoneSurrogate(str)) {
    return true;
  }
  return INVALID_PLAQUE_CHAR_RE.test(str);
}

/**
 * Validate and sanitize a plaque label strictly from existing source names.
 * Never fabricates historical place names and never drops individual characters
 * to form partial/mangled names; falls back cleanly to a readable ornamental
 * emblem state whenever any character is missing, invalid, or unrenderable.
 */
export function resolvePlaqueLabel(rawName, options = {}) {
  const canRenderChar = typeof options.isCharRenderable === 'function'
    ? options.isCharRenderable
    : (typeof options.canRenderChar === 'function' ? options.canRenderChar : null);
  const source = typeof rawName === 'string' ? rawName : '';
  const trimmed = source.trim();
  if (!trimmed || hasInvalidPlaqueChar(source)) {
    return {
      source,
      text: '',
      renderable: false,
      usedFallback: true,
      fallbackReason: 'empty-or-invalid',
      droppedCount: Array.from(trimmed).length,
    };
  }

  const chars = Array.from(trimmed);
  for (const ch of chars) {
    if (/\s/.test(ch)) continue;
    if (canRenderChar && !canRenderChar(ch)) {
      return {
        source,
        text: '',
        renderable: false,
        usedFallback: true,
        fallbackReason: 'missing-glyphs',
        droppedCount: chars.length,
      };
    }
  }

  return {
    source,
    text: trimmed,
    renderable: true,
    usedFallback: false,
    fallbackReason: null,
    droppedCount: 0,
  };
}

function drawPlaqueOrnamentCanvas(ctx, width, y0, height, hasText) {
  const padX = 10;
  const padY = 8;
  const innerX = padX + 5;
  const innerY = y0 + padY + 4;
  const innerW = width - innerX * 2;
  const innerH = height - (padY + 4) * 2;

  // Recessed lacquer backing with subtle vertical tone gradient
  const grad = ctx.createLinearGradient?.(0, y0, 0, y0 + height);
  if (grad) {
    grad.addColorStop(0, '#2a1c17');
    grad.addColorStop(0.5, '#1f1512');
    grad.addColorStop(1, '#160f0d');
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = '#221714';
  }
  ctx.fillRect(0, y0, width, height);

  // Outer & inner gilded borders
  ctx.strokeStyle = '#d4b26a';
  ctx.lineWidth = 2;
  ctx.strokeRect(padX, y0 + padY, width - padX * 2, height - padY * 2);
  ctx.strokeStyle = 'rgba(228, 201, 149, 0.72)';
  ctx.lineWidth = 1;
  ctx.strokeRect(innerX, innerY, innerW, innerH);

  // Four corner key-fret (回纹) brackets
  ctx.fillStyle = '#d9b974';
  const corner = 5;
  ctx.fillRect(innerX + 2, innerY + 2, corner, 2);
  ctx.fillRect(innerX + 2, innerY + 2, 2, corner);
  ctx.fillRect(innerX + innerW - corner - 2, innerY + 2, corner, 2);
  ctx.fillRect(innerX + innerW - 4, innerY + 2, 2, corner);
  ctx.fillRect(innerX + 2, innerY + innerH - 4, corner, 2);
  ctx.fillRect(innerX + 2, innerY + innerH - corner - 2, 2, corner);
  ctx.fillRect(innerX + innerW - corner - 2, innerY + innerH - 4, corner, 2);
  ctx.fillRect(innerX + innerW - 4, innerY + innerH - corner - 2, 2, corner);

  if (!hasText) {
    // Readable non-fabricated architectural plaque medallion when text is absent/unrenderable
    const cx = width * 0.5;
    const cy = y0 + height * 0.5;
    ctx.strokeStyle = '#e4c995';
    ctx.lineWidth = 2;
    ctx.beginPath?.();
    ctx.moveTo?.(cx - 28, cy);
    ctx.lineTo?.(cx, cy - 11);
    ctx.lineTo?.(cx + 28, cy);
    ctx.lineTo?.(cx, cy + 11);
    ctx.closePath?.();
    ctx.stroke?.();
    ctx.fillStyle = '#c9a354';
    ctx.fillRect(cx - 56, cy - 1, 20, 2);
    ctx.fillRect(cx + 36, cy - 1, 20, 2);
  }
}

function buildFallbackPlaqueDataTexture(entries) {
  const slotW = 128;
  const slotH = 32;
  const count = Math.max(1, entries.length);
  const width = slotW;
  const height = slotH * count;
  const data = new Uint8Array(width * height * 4);

  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = (y * width + x) * 4;
    data[idx] = r;
    data[idx + 1] = g;
    data[idx + 2] = b;
    data[idx + 3] = a;
  };

  for (let slot = 0; slot < count; slot++) {
    const entry = entries[slot] ?? { text: '', renderable: false };
    const yBase = (count - 1 - slot) * slotH;

    // Dark walnut/lacquer base with subtle vertical shading
    for (let ly = 0; ly < slotH; ly++) {
      const shade = 0.85 + 0.30 * (1 - Math.abs((ly / (slotH - 1)) * 2 - 1));
      const r = Math.round(34 * shade);
      const g = Math.round(23 * shade);
      const b = Math.round(19 * shade);
      for (let lx = 0; lx < slotW; lx++) {
        setPx(lx, yBase + ly, r, g, b, 255);
      }
    }

    // Gilded double border
    for (let lx = 4; lx < slotW - 4; lx++) {
      setPx(lx, yBase + 3, 212, 178, 106, 255);
      setPx(lx, yBase + slotH - 4, 212, 178, 106, 255);
      if (lx >= 7 && lx < slotW - 7) {
        setPx(lx, yBase + 6, 184, 152, 90, 255);
        setPx(lx, yBase + slotH - 7, 184, 152, 90, 255);
      }
    }
    for (let ly = 3; ly < slotH - 3; ly++) {
      setPx(4, yBase + ly, 212, 178, 106, 255);
      setPx(slotW - 5, yBase + ly, 212, 178, 106, 255);
      if (ly >= 6 && ly < slotH - 6) {
        setPx(7, yBase + ly, 184, 152, 90, 255);
        setPx(slotW - 8, yBase + ly, 184, 152, 90, 255);
      }
    }

    // Crisp gold-leaf character stroke bands (or ornamental diamond when fallback/empty)
    const chars = Array.from(entry.text || '');
    if (chars.length > 0) {
      const n = Math.min(chars.length, 10);
      const step = Math.min(14, Math.floor((slotW - 28) / Math.max(1, n)));
      const span = step * n;
      const startX = Math.floor((slotW - span) * 0.5);
      for (let c = 0; c < n; c++) {
        const code = chars[c].codePointAt(0) ?? 0x4e00;
        const gx0 = startX + c * step + 2;
        const gw = Math.max(5, step - 4);
        for (let py = 10; py < slotH - 10; py++) {
          for (let px = 0; px < gw; px++) {
            const bit = hashU32(px + (code & 31), py + ((code >>> 5) & 31), code) & 7;
            const isStroke = py === 11 || py === 16 || px === Math.floor(gw * 0.5) || bit > 3;
            if (isStroke) setPx(gx0 + px, yBase + py, 232, 205, 148, 255);
          }
        }
      }
    } else {
      const cx = Math.floor(slotW * 0.5);
      const cy = Math.floor(slotH * 0.5);
      for (let d = -12; d <= 12; d++) {
        const halfH = Math.max(1, Math.floor((12 - Math.abs(d)) * 0.45));
        setPx(cx + d, yBase + cy - halfH, 228, 201, 149, 255);
        setPx(cx + d, yBase + cy + halfH, 228, 201, 149, 255);
      }
    }
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function hasInkPixels(data) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 0) return true;
  }
  return false;
}

function pixelsEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function buildCanvasGlyphChecker(ctx, createCanvas, externalChecker) {
  const userCheck = typeof externalChecker === 'function' ? externalChecker : null;
  if (!ctx) return userCheck;

  const probeSize = 36;
  const probeFont = 'bold 28px "KaiTi", "STKaiti", "FangSong", "Noto Serif SC", serif';
  ctx.font = probeFont;

  let probeCtx = null;
  const probeCanvas = createCanvas?.();
  const maybeProbeCtx = probeCanvas?.getContext?.('2d', { willReadFrequently: true }) ?? null;
  if (
    maybeProbeCtx &&
    typeof maybeProbeCtx.getImageData === 'function' &&
    typeof maybeProbeCtx.clearRect === 'function' &&
    typeof maybeProbeCtx.fillText === 'function'
  ) {
    probeCanvas.width = probeSize;
    probeCanvas.height = probeSize;
    maybeProbeCtx.font = probeFont;
    maybeProbeCtx.textAlign = 'center';
    maybeProbeCtx.textBaseline = 'middle';
    maybeProbeCtx.fillStyle = '#ffffff';
    probeCtx = maybeProbeCtx;
  }

  const captureGlyph = (str) => {
    try {
      probeCtx.clearRect(0, 0, probeSize, probeSize);
      probeCtx.fillText(str, probeSize * 0.5, probeSize * 0.5);
      return probeCtx.getImageData(0, 0, probeSize, probeSize)?.data ?? null;
    } catch {
      return null;
    }
  };

  let fffdPixels = probeCtx ? captureGlyph('\uFFFD') : null;
  let notdefPixels = probeCtx ? captureGlyph('\u0378') : null;
  if (probeCtx && (!fffdPixels || !notdefPixels)) {
    probeCtx = null;
    fffdPixels = null;
    notdefPixels = null;
  }

  // Without either a working pixel probe or an explicit glyph checker callback,
  // Canvas2D cannot reliably distinguish missing/tofu glyphs from real glyphs
  // via measureText alone; conservatively fall back to ornamental plaques.
  if (!probeCtx && !userCheck) {
    return () => false;
  }

  const fffdHasInk = fffdPixels ? hasInkPixels(fffdPixels) : false;
  const notdefHasInk = notdefPixels ? hasInkPixels(notdefPixels) : false;
  const cache = new Map();

  return (ch) => {
    if (cache.has(ch)) return cache.get(ch);
    let ok = true;
    if (hasInvalidPlaqueChar(ch)) {
      ok = false;
    } else if (userCheck && !userCheck(ch)) {
      ok = false;
    } else if (typeof ctx.measureText === 'function') {
      const m = ctx.measureText(ch);
      if (!Number.isFinite(m?.width) || m.width <= 0.5) {
        ok = false;
      }
    }

    if (ok && probeCtx) {
      const glyphPixels = captureGlyph(ch);
      if (!glyphPixels) {
        if (!userCheck) ok = false;
      } else if (!hasInkPixels(glyphPixels)) {
        ok = false;
      } else if ((fffdHasInk && pixelsEqual(glyphPixels, fffdPixels)) || (notdefHasInk && pixelsEqual(glyphPixels, notdefPixels))) {
        ok = false;
      }
    }

    cache.set(ch, ok);
    return ok;
  };
}

/**
 * Create a single shared plaque atlas texture for all existing valid memorial & gate names.
 * Uses Canvas2D when available, with glyph validation and deterministic DataTexture fallback.
 */
export function createMemorialLabelAtlas(labels = [], options = {}) {
  const sourceLabels = Array.isArray(labels) ? labels : [];
  const createCanvas = typeof options.createCanvas === 'function'
    ? options.createCanvas
    : () => globalThis.document?.createElement?.('canvas') ?? null;
  const canvas = createCanvas();
  const ctx = canvas?.getContext?.('2d') ?? null;

  const externalChecker = typeof options.isCharRenderable === 'function'
    ? options.isCharRenderable
    : (typeof options.canRenderChar === 'function' ? options.canRenderChar : null);
  const canRenderChar = buildCanvasGlyphChecker(ctx, createCanvas, externalChecker);

  const entries = sourceLabels.map((name, index) => ({
    index: index + 1,
    ...resolvePlaqueLabel(name, { canRenderChar }),
  }));

  let texture;
  let mode;
  if (ctx && entries.length > 0) {
    canvas.width = PLAQUE_ATLAS_SLOT_WIDTH;
    canvas.height = PLAQUE_ATLAS_SLOT_HEIGHT * entries.length;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    entries.forEach((entry, i) => {
      const y0 = i * PLAQUE_ATLAS_SLOT_HEIGHT;
      const cy = y0 + PLAQUE_ATLAS_SLOT_HEIGHT * 0.5;
      drawPlaqueOrnamentCanvas(ctx, PLAQUE_ATLAS_SLOT_WIDTH, y0, PLAQUE_ATLAS_SLOT_HEIGHT, entry.renderable);

      if (entry.renderable) {
        const len = Array.from(entry.text).length;
        const fontSize = len <= 3 ? 30 : len <= 5 ? 24 : Math.max(15, Math.floor(196 / len));
        ctx.font = `bold ${fontSize}px "KaiTi", "STKaiti", "FangSong", "Noto Serif SC", sans-serif`;
        // Engraved dark drop shadow
        ctx.fillStyle = 'rgba(18, 10, 8, 0.82)';
        ctx.fillText(entry.text, PLAQUE_ATLAS_SLOT_WIDTH * 0.5 + 1.2, cy + 1.6, PLAQUE_ATLAS_SLOT_WIDTH - 42);
        // Gold-leaf primary lettering
        ctx.fillStyle = '#ead19a';
        ctx.fillText(entry.text, PLAQUE_ATLAS_SLOT_WIDTH * 0.5, cy, PLAQUE_ATLAS_SLOT_WIDTH - 42);
      }
    });

    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    mode = 'canvas';
  } else {
    texture = buildFallbackPlaqueDataTexture(entries);
    mode = 'data-texture-fallback';
  }

  const fallbackCount = entries.filter((e) => e.usedFallback).length;
  texture.userData = {
    worldShared: true,
    streetscapeMaterialVersion: STREETSCAPE_MATERIAL_VERSION,
    role: 'streetscape-memorial-label-atlas',
    mode,
    count: entries.length,
    fallbackCount,
  };

  return {
    texture,
    entries,
    count: entries.length,
    fallbackCount,
    mode,
  };
}

/**
 * Classify a historic gate / memorial item into a material partition for close-up shading.
 */
export function classifyHistoricItem(item) {
  if (!item || typeof item !== 'object') {
    return { kind: HISTORIC_SURFACE.WOOD, seed: 0 };
  }
  const x = Number.isFinite(item.x) ? Math.round(item.x * 10) : 0;
  const z = Number.isFinite(item.z) ? Math.round(item.z * 10) : 0;
  const y = Number.isFinite(item.y) ? Math.round(item.y * 10) : 0;
  const seed = hash01(x, z, y + 19);

  if (item.label > 0) return { kind: HISTORIC_SURFACE.PLAQUE, seed };
  if (item.glow > 0) return { kind: HISTORIC_SURFACE.LANTERN, seed };

  const hex = typeof item.color === 'number' ? (item.color & 0xffffff) : 0;
  if (GOLD_HEX_SET.has(hex)) return { kind: HISTORIC_SURFACE.GOLD, seed };
  if (STONE_HEX_SET.has(hex)) return { kind: HISTORIC_SURFACE.STONE, seed };
  if (TILE_HEX_SET.has(hex)) return { kind: HISTORIC_SURFACE.TILE, seed };

  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

  if (sat < 0.16 && lum >= 0.34) return { kind: HISTORIC_SURFACE.STONE, seed };
  if (sat < 0.18 && lum < 0.34) return { kind: HISTORIC_SURFACE.TILE, seed };
  return { kind: HISTORIC_SURFACE.WOOD, seed };
}

/**
 * Create the kit-level shared streetscape materials & texture controller.
 * All textures are shared across chunks, opaque (no transparent plane stacking),
 * zero PointLights, and disposed idempotently via dispose().
 */
export function createStreetscapeMaterials({ memorialLabels = [], createCanvas, canRenderChar, isCharRenderable } = {}) {
  const detailTexture = createStreetscapeDetailTexture(DETAIL_TEXTURE_SIZE);
  const labelAtlas = createMemorialLabelAtlas(memorialLabels, { createCanvas, canRenderChar, isCharRenderable });
  const labelSlots = Math.max(1, labelAtlas.count);
  let disposed = false;

  function applyHistoricMaterial(material) {
    if (!material) return material;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.memorialLabelMap = { value: labelAtlas.texture };
      shader.uniforms.uStreetDetailTex = { value: detailTexture };
      const varyings = [
        'varying float vLanternGlow;',
        'varying float vLanternShade;',
        'varying vec3 vMemorialLabel;',
        'varying vec2 vHistoricSurface;',
        'varying vec3 vHistoricLocalPos;',
        'varying vec3 vHistoricLocalNormal;',
        '',
      ].join('\n');

      shader.vertexShader =
        'attribute float lanternGlow; attribute float lanternShade; attribute float memorialLabel; attribute vec2 historicSurface;\n' +
        varyings +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vLanternGlow = lanternGlow;
vLanternShade = lanternShade;
vMemorialLabel = vec3(uv, abs(normal.z) > 0.5 ? memorialLabel : 0.0);
vHistoricSurface = historicSurface;
vHistoricLocalPos = transformed;
vHistoricLocalNormal = normal;`
        );

      shader.fragmentShader =
        'uniform sampler2D memorialLabelMap;\nuniform sampler2D uStreetDetailTex;\n' +
        varyings +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
{
  float hKind = floor(vHistoricSurface.x + 0.5);
  float hSeed = vHistoricSurface.y;
  vec2 faceUV = vMemorialLabel.xy;
  vec2 edgeDist = min(faceUV, 1.0 - faceUV);
  float minEdge = min(edgeDist.x, edgeDist.y);
  float borderMask = 1.0 - smoothstep(0.035, 0.085, minEdge);
  float bevelLight = mix(0.92, 1.08, smoothstep(-0.2, 0.8, vHistoricLocalNormal.y));
  vec4 detailSample = texture2D(uStreetDetailTex, faceUV * vec2(1.4, 2.2) + vec2(hSeed * 0.73, hSeed * 0.41));

  if (hKind < 0.5) {
    // Lacquered timber columns, beams & brackets: vertical wood grain + joinery edge AO
    float grain = (detailSample.r - 0.5) * 0.16;
    float jointSeam = 1.0 - smoothstep(0.015, 0.045, minEdge);
    float microTone = (hSeed - 0.5) * 0.06;
    diffuseColor.rgb *= (1.0 + grain + microTone - jointSeam * 0.11) * bevelLight;
  } else if (hKind < 1.5) {
    // Carved stone base / drum stone / stone trim: granite speckle + chiselled border bevel
    vec4 stoneTap = texture2D(uStreetDetailTex, faceUV * 2.4 + vec2(hSeed * 0.53, 0.19));
    float speckle = (stoneTap.b - 0.5) * 0.18;
    float chisel = borderMask * 0.10;
    float microTone = (hSeed - 0.5) * 0.05;
    diffuseColor.rgb *= (1.0 + speckle + microTone - chisel) * bevelLight;
  } else if (hKind < 2.5) {
    // Gilded bands, plaque borders & dougong highlights: brushed warm edge gleam
    float sheen = (detailSample.r - 0.5) * 0.10 + borderMask * 0.12;
    diffuseColor.rgb *= (1.0 + sheen) * mix(0.94, 1.10, smoothstep(-0.3, 0.8, vHistoricLocalNormal.y));
  } else if (hKind < 3.5) {
    // Silk lantern: woven silk texture + vertical bamboo-rib flutes
    float ribs = 0.5 + 0.5 * cos(faceUV.x * 6.0 * 6.2831853);
    float silk = (detailSample.g - 0.5) * 0.10;
    float ribShade = mix(0.86, 1.06, smoothstep(0.15, 0.85, ribs));
    diffuseColor.rgb *= (1.0 + silk) * ribShade;
  } else if (hKind < 4.5) {
    // Plaque board: lacquer grain backing + gilded inner bevel + shared label atlas
    float lacquerGrain = (detailSample.r - 0.5) * 0.09;
    diffuseColor.rgb *= (1.0 + lacquerGrain);
    if (vMemorialLabel.z > 0.5) {
      vec2 labelUV = vec2(vMemorialLabel.x, (vMemorialLabel.y + ${labelSlots}.0 - vMemorialLabel.z) / ${labelSlots}.0);
      vec4 ink = texture2D(memorialLabelMap, labelUV);
      diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb, ink.a);
    } else {
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.15 + vec3(0.08, 0.06, 0.02), borderMask * 0.5);
    }
  } else {
    // Ceramic drip tile / dark roof trim: fluted ceramic glaze + top ridge catch
    float flute = 0.5 + 0.5 * sin(faceUV.x * 3.0 * 6.2831853);
    float ceramic = (detailSample.b - 0.5) * 0.12;
    diffuseColor.rgb *= (0.92 + 0.14 * flute + ceramic) * bevelLight;
  }
}`
          )
          .replace(
            'vec3 totalEmissiveRadiance = emissive;',
            `float lanternShade = mix(0.85, 1.0, 1.0 - abs(2.0 * vMemorialLabel.y - 1.0));
vec3 totalEmissiveRadiance = emissive * (vLanternGlow * mix(1.0, lanternShade, vLanternShade));`
          );
    };
    material.customProgramCacheKey = () => 'historic-streetscape-materials-v1';
    material.userData.streetscapeEnhanced = 'historic';
    return material;
  }

  function applyGateEaveMaterial(material) {
    if (!material) return material;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uStreetDetailTex = { value: detailTexture };
      const varyings = 'varying vec3 vEaveLocalPos;\nvarying vec3 vEaveWorldNormal;\n';
      shader.vertexShader =
        varyings +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vEaveLocalPos = transformed;
vEaveWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
        );
      shader.fragmentShader =
        'uniform sampler2D uStreetDetailTex;\n' +
        varyings +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  vec2 tileCoord = vEaveLocalPos.xz * vec2(4.2, 2.8);
  vec2 fw = fwidth(tileCoord);
  float lodFade = 1.0 - smoothstep(0.22, 0.85, max(fw.x, fw.y));
  float flute = 0.5 + 0.5 * sin(tileCoord.x * 6.2831853);
  float lap = smoothstep(0.0, 0.18, fract(tileCoord.y));
  vec4 stoneTex = texture2D(uStreetDetailTex, vEaveLocalPos.xz * 0.65);
  float grain = (stoneTex.b - 0.5) * 0.14;
  float slopeLight = mix(0.76, 1.12, smoothstep(-0.35, 0.85, vEaveWorldNormal.y));
  float tileMod = 1.0 + lodFade * ((flute - 0.5) * 0.18 + (lap - 0.5) * 0.09 + grain);
  diffuseColor.rgb *= clamp(tileMod * slopeLight, 0.68, 1.24);
}`
        );
    };
    material.customProgramCacheKey = () => 'historic-gate-eave-tile-v1';
    material.userData.streetscapeEnhanced = 'gate-eave';
    return material;
  }

  function applyCanopyMaterial(material) {
    if (!material) return material;
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    const hasCustomKey = prevKey && prevKey !== THREE.Material.prototype.customProgramCacheKey;

    material.onBeforeCompile = function (shader, renderer) {
      if (typeof prevCompile === 'function') prevCompile.call(this, shader, renderer);
      shader.uniforms.uStreetDetailTex = { value: detailTexture };
      const varyings = 'varying vec2 vCanopyFaceUV;\nvarying vec3 vCanopyLocalPos;\nvarying vec3 vCanopyLocalNormal;\nvarying float vCanopySeed;\n';
      shader.vertexShader =
        varyings +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vCanopyFaceUV = uv;
vCanopyLocalPos = transformed;
vCanopyLocalNormal = normal;
#ifdef USE_INSTANCING
  vCanopySeed = fract(sin(dot(instanceMatrix[3].xyz, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
#else
  vCanopySeed = 0.5;
#endif`
        );
      shader.fragmentShader =
        'uniform sampler2D uStreetDetailTex;\n' +
        varyings +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  vec2 cUV = vCanopyFaceUV * 1.65 + vec2(vCanopySeed * 0.71, vCanopySeed * 0.37);
  vec2 cUV2 = vCanopyFaceUV * 3.35 + vec2(0.41 - vCanopySeed * 0.53, vCanopySeed * 0.83);
  float clusA = texture2D(uStreetDetailTex, cUV).a;
  float clusB = texture2D(uStreetDetailTex, cUV2).a;
  float foliageMottle = (mix(clusA, clusB, 0.42) - 0.5) * 0.24;
  vec2 edgeDist = min(vCanopyFaceUV, 1.0 - vCanopyFaceUV);
  float edgeCrevice = 1.0 - smoothstep(0.03, 0.14, min(edgeDist.x, edgeDist.y));
  float crownFacing = smoothstep(-0.6, 0.9, vCanopyLocalNormal.y);
  vec3 tintShift = mix(vec3(0.92, 0.96, 1.02), vec3(1.06, 1.04, 0.94), crownFacing);
  float instVar = (vCanopySeed - 0.5) * 0.08;
  diffuseColor.rgb *= clamp((1.0 + foliageMottle + instVar - edgeCrevice * 0.10), 0.78, 1.22) * tintShift;
}`
        );
    };
    material.customProgramCacheKey = function () {
      const base = hasCustomKey ? prevKey.call(this) : 'default';
      return `${base}-streetscape-canopy-detail-v1`;
    };
    material.userData.streetscapeEnhanced = 'canopy';
    return material;
  }

  function applyAccentMaterial(material, { applyGroundWind, signalAspect, accentGlow } = {}) {
    if (!material) return material;
    const isStandard = Boolean(material.isMeshStandardMaterial);
    material.onBeforeCompile = (shader) => {
      if (typeof applyGroundWind === 'function') applyGroundWind(shader, false);
      if (signalAspect) shader.uniforms.signalAspect = signalAspect;
      if (accentGlow) shader.uniforms.accentGlow = accentGlow;
      shader.uniforms.uStreetDetailTex = { value: detailTexture };

      const varyings = [
        'varying vec2 vStreetLight;',
        'varying vec2 vAccentSurface;',
        'varying vec2 vAccentFaceUV;',
        'varying vec3 vAccentLocalNormal;',
        '',
      ].join('\n');

      shader.vertexShader =
        'attribute vec2 streetLight; attribute vec2 accentSurface;\n' +
        varyings +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vStreetLight = streetLight;
vAccentSurface = accentSurface;
vAccentFaceUV = uv;
vAccentLocalNormal = normal;`
        );

      shader.fragmentShader =
        'uniform vec2 signalAspect; uniform float accentGlow; uniform sampler2D uStreetDetailTex;\n' +
        varyings +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  float aKind = floor(vAccentSurface.x + 0.5);
  float aSeed = vAccentSurface.y;
  vec2 fUV = vAccentFaceUV;
  vec2 edgeD = min(fUV, 1.0 - fUV);
  float borderD = min(edgeD.x, edgeD.y);

  if (aKind > 0.5 && aKind < 1.5) {
    // Wooden street bench: multi-slat planks, recessed dark gaps, anisotropic wood grain & warm edge catch
    float slatAxis = abs(vAccentLocalNormal.y) > 0.5 ? fUV.x : fUV.y;
    float slatCount = 4.0;
    float slatPhase = fract(slatAxis * slatCount);
    float slatId = floor(slatAxis * slatCount);
    float seamGap = 1.0 - smoothstep(0.04, 0.11, min(slatPhase, 1.0 - slatPhase));
    float slatBevel = smoothstep(0.08, 0.22, slatPhase) * smoothstep(0.08, 0.22, 1.0 - slatPhase);
    float grain = (texture2D(uStreetDetailTex, vec2(fUV.y * 1.8 + slatId * 0.19, fUV.x * 2.4 + aSeed * 0.67)).r - 0.5) * 0.22;
    float slatTint = (fract(sin(slatId * 12.7 + aSeed * 43.1) * 43758.5) - 0.5) * 0.08;
    float lightTier = mix(0.84, 1.08, smoothstep(-0.3, 0.85, vAccentLocalNormal.y));
    diffuseColor.rgb *= clamp((0.96 + grain + slatTint + slatBevel * 0.06 - seamGap * 0.30) * lightTier, 0.55, 1.24);
  } else if (aKind >= 1.5 && aKind < 2.5) {
    // Storefront awning: alternating woven canvas stripes, stitched seams & front valance trim
    float stripeFreq = mix(5.0, 8.0, step(0.5, aSeed));
    float stripePhase = fract(fUV.x * stripeFreq);
    float stripeBand = step(0.5, stripePhase);
    float stitchSeam = 1.0 - smoothstep(0.015, 0.045, min(stripePhase, 1.0 - stripePhase));
    float weave = (texture2D(uStreetDetailTex, fUV * vec2(4.5, 3.0) + vec2(aSeed * 0.51, 0.17)).g - 0.5) * 0.14;
    vec3 stripeColor = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(0.95, 0.92, 0.86), 0.42), stripeBand);
    // Front lip valance border & scallop hem contrast on outer vertical edge
    float frontFace = step(0.5, abs(vAccentLocalNormal.x));
    float hemBand = frontFace * (1.0 - smoothstep(0.14, 0.22, fUV.y));
    vec3 withTrim = mix(stripeColor, stripeColor * 0.72 + vec3(0.18, 0.15, 0.12), hemBand * 0.65);
    float shadeTier = mix(0.74, 1.10, smoothstep(-0.4, 0.85, vAccentLocalNormal.y));
    diffuseColor.rgb = withTrim * clamp((1.0 + weave - stitchSeam * 0.16) * shadeTier, 0.58, 1.22);
  } else if (aKind >= 2.5) {
    // Cast-iron bench frames, awning ribs & grates: brushed dark iron micro-grain & subtle bevel
    float ironGrain = (texture2D(uStreetDetailTex, fUV * 2.5 + vec2(aSeed * 0.39, 0.61)).b - 0.5) * 0.12;
    float edgeHighlight = (1.0 - smoothstep(0.03, 0.09, borderD)) * 0.08;
    float lightTier = mix(0.88, 1.08, smoothstep(-0.3, 0.85, vAccentLocalNormal.y));
    diffuseColor.rgb *= clamp((1.0 + ironGrain + edgeHighlight) * lightTier, 0.72, 1.20);
  }
}
float activeSignal = vStreetLight.y > 0.5 && (abs(vStreetLight.y - signalAspect.x) < 0.1 ||
    abs(vStreetLight.y - signalAspect.y) < 0.1) ? 1.0 : 0.0;
diffuseColor.rgb *= vStreetLight.y > 0.5 && activeSignal < 0.5 ? 0.12 : 1.0;
totalEmissiveRadiance += diffuseColor.rgb * (accentGlow * vStreetLight.x + activeSignal * 1.15);`
        );

      if (isStandard) {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
{
  float aKindR = floor(vAccentSurface.x + 0.5);
  if (aKindR > 0.5 && aKindR < 1.5) roughnessFactor = 0.82;
  else if (aKindR >= 1.5 && aKindR < 2.5) roughnessFactor = 0.88;
  else if (aKindR >= 2.5) roughnessFactor = 0.48;
}`
          )
          .replace(
            '#include <metalnessmap_fragment>',
            `#include <metalnessmap_fragment>
{
  float aKindM = floor(vAccentSurface.x + 0.5);
  if (aKindM > 0.5 && aKindM < 2.5) metalnessFactor = 0.02;
  else if (aKindM >= 2.5) metalnessFactor = 0.36;
}`
          );
      }
    };
    material.customProgramCacheKey = () => `street-accent-materials-v1-${isStandard ? 'pbr' : 'lambert'}`;
    material.userData.streetscapeEnhanced = 'accent';
    return material;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    detailTexture.dispose();
    labelAtlas.texture.dispose();
  }

  function evidence() {
    return {
      version: STREETSCAPE_MATERIAL_VERSION,
      detailTextureSize: DETAIL_TEXTURE_SIZE,
      sharedTextureCount: 2,
      labelCount: labelAtlas.count,
      labelFallbackCount: labelAtlas.fallbackCount,
      labelMode: labelAtlas.mode,
      disposed,
      pointLightCount: 0,
    };
  }

  return {
    detailTexture,
    labelAtlas,
    applyHistoricMaterial,
    applyGateEaveMaterial,
    applyCanopyMaterial,
    applyAccentMaterial,
    dispose,
    evidence,
  };
}
