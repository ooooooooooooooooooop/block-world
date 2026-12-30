import * as THREE from 'three';
import { BUILDING_ASSETS } from './building-assets.mjs';

export const NOOP_RAYCAST = () => {};

// Daytime floor-rhythm grammar for distant HLOD proxies and the far skyline.
// This is authored presentation, NOT measured facade openings: floor heights
// reuse the existing building-assets floorHeight profiles read-only
// (residential 3.0 m .. office/civic 3.6 m; facade rule 3.5 m sits inside).
export const HLOD_DAY_FLOOR_HEIGHT = Object.freeze({
  minMeters: BUILDING_ASSETS.profiles.residential.floorHeight, // 3.0 m
  maxMeters: BUILDING_ASSETS.profiles.office.floorHeight, // 3.6 m
  defaultMeters: 3.3,
  source: 'building-assets.mjs floorHeight profiles (read-only)',
});

// Three-level daylight shading (neutral luminance only, no hue tint):
// window band (dark glass), pier / spandrel wall (light), floor slab line.
// Chosen so the area-weighted average equals ~1.0024 (near-neutral against HEAD).
const DAY_DETAIL = {
  floorLineTop: 0.06,
  windowBottom: 0.26,
  windowTop: 0.80,
  bayWidthMeters: 3.2,
  windowLeft: 0.20,
  windowRight: 0.82,
  floorLineShade: 0.92,
  windowBandShade: 0.66,
  pierShade: 1.20,
};
function computeDayAverageShade() {
  const lineFrac = DAY_DETAIL.floorLineTop;
  const winRowFrac = DAY_DETAIL.windowTop - DAY_DETAIL.windowBottom;
  const restFrac = 1 - lineFrac - winRowFrac;
  const winColFrac = DAY_DETAIL.windowRight - DAY_DETAIL.windowLeft;
  return lineFrac * DAY_DETAIL.floorLineShade +
    winRowFrac * (winColFrac * DAY_DETAIL.windowBandShade + (1 - winColFrac) * DAY_DETAIL.pierShade) +
    restFrac * DAY_DETAIL.pierShade;
}
export const HLOD_DAY_PATTERN = Object.freeze({
  ...DAY_DETAIL,
  averageShade: computeDayAverageShade(),
});

// Screen-derivative floor-line LOD: below 2.5 px per floor the detail fades
// completely to the average colour (anti-moiré); full detail at >= 4.5 px.
export const HLOD_FLOOR_LOD_MIN_PX = 2.5;
export const HLOD_FLOOR_LOD_FULL_PX = 4.5;

export function clampDayContrast(value) {
  return THREE.MathUtils.clamp(Number(value) || 0, 0, 1);
}

export function clampDayFloorHeight(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return HLOD_DAY_FLOOR_HEIGHT.defaultMeters;
  return THREE.MathUtils.clamp(numeric, HLOD_DAY_FLOOR_HEIGHT.minMeters, HLOD_DAY_FLOOR_HEIGHT.maxMeters);
}

export function computeHlodFloorLodFade(floorPixels) {
  const t = THREE.MathUtils.clamp(
    (Number(floorPixels) - HLOD_FLOOR_LOD_MIN_PX) / (HLOD_FLOOR_LOD_FULL_PX - HLOD_FLOOR_LOD_MIN_PX),
    0,
    1,
  );
  return t * t * (3 - 2 * t);
}

// Pure-JS mirror of the GLSL day-detail branch, kept for tests and tooling.
export function evaluateHlodDayFactor({
  localYMeters = 0,
  horizontalMeters = 0,
  floorPixels = Infinity,
  dayContrast = 1,
  floorHeight = HLOD_DAY_FLOOR_HEIGHT.defaultMeters,
  roofMask = 0,
} = {}) {
  const contrast = clampDayContrast(dayContrast);
  if (contrast <= 0 || roofMask > 0.5) return 1;
  const p = HLOD_DAY_PATTERN;
  const h = clampDayFloorHeight(floorHeight);
  const floorCoord = Number(localYMeters) / h;
  const fY = floorCoord - Math.floor(floorCoord);
  const bayCoord = Number(horizontalMeters) / p.bayWidthMeters;
  const fX = bayCoord - Math.floor(bayCoord);
  const onLine = fY <= p.floorLineTop;
  const inWinRow = fY >= p.windowBottom && fY <= p.windowTop;
  const inWinCol = fX >= p.windowLeft && fX <= p.windowRight;
  let detail = inWinRow && inWinCol ? p.windowBandShade : p.pierShade;
  if (onLine) detail = p.floorLineShade;
  const lodFade = computeHlodFloorLodFade(floorPixels);
  const faded = p.averageShade + (detail - p.averageShade) * lodFade;
  return 1 + contrast * (faded - 1);
}

function glslFloat(value) {
  const fixed = Number(value).toFixed(5).replace(/0+$/, '');
  return fixed.endsWith('.') ? `${fixed}0` : fixed;
}

export const WINDOW_BAND_STYLES = Object.freeze([
  Object.freeze({ id: 0, name: 'residential-warm', litRatio: 0.42, color: 0xffd28a }),
  Object.freeze({ id: 1, name: 'office-cool', litRatio: 0.58, color: 0xd8ecff }),
  Object.freeze({ id: 2, name: 'commercial-amber', litRatio: 0.62, color: 0xffb85c }),
  Object.freeze({ id: 3, name: 'mixed-urban', litRatio: 0.48, color: 0xffe4b0 }),
  Object.freeze({ id: 4, name: 'tower-crown', litRatio: 0.65, color: 0x9fd8ff }),
  Object.freeze({ id: 5, name: 'civic-soft', litRatio: 0.35, color: 0xfff0cc }),
  Object.freeze({ id: 6, name: 'historic-dim', litRatio: 0.24, color: 0xffc67a }),
  Object.freeze({ id: 7, name: 'landmark-accent', litRatio: 0.72, color: 0xffe099 }),
]);

export const DEFAULT_HLOD_CONFIG = Object.freeze({
  chunkSize: 128,
  superChunkSpan: 2,
  hlodDistance: 850,
  hysteresis: 40,
  minBuildingHeight: 3,
  minFootprintSpan: 2,
  rawDrawCallsPerBuilding: 1.35,
  rawTrianglesPerBuilding: 96,
  windowBandCount: WINDOW_BAND_STYLES.length,
  atlasWidth: 64,
  atlasHeight: 64,
});

// 5-face voxel prism (4 walls + 1 roof, bottom omitted = 10 triangles per building).
// Vertex color encodes roof luminance contrast and subtle cardinal facade shading
// so instanced buildings retain crisp voxel aesthetics under a single shared material.
function createUnitPrismGeometry() {
  // Unit box spanning x:[-0.5, 0.5], y:[0, 1], z:[-0.5, 0.5]
  const faces = [
    // +Z (south facade)
    {
      normal: [0, 0, 1],
      shade: 0.96,
      roofFlag: 0,
      corners: [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5]],
      uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    },
    // -Z (north facade)
    {
      normal: [0, 0, -1],
      shade: 0.78,
      roofFlag: 0,
      corners: [[0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5]],
      uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    },
    // +X (east facade)
    {
      normal: [1, 0, 0],
      shade: 0.88,
      roofFlag: 0,
      corners: [[0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5]],
      uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    },
    // -X (west facade)
    {
      normal: [-1, 0, 0],
      shade: 0.84,
      roofFlag: 0,
      corners: [[-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0.5], [-0.5, 1, -0.5]],
      uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    },
    // +Y (roof top — brighter top highlight, no window emissive)
    {
      normal: [0, 1, 0],
      shade: 1.0,
      roofFlag: 1,
      corners: [[-0.5, 1, 0.5], [0.5, 1, 0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5]],
      uvs: [[0, 0], [0, 0], [0, 0], [0, 0]],
    },
  ];

  const vertexCount = faces.length * 4;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const roofMask = new Float32Array(vertexCount);
  const indices = new Uint16Array(faces.length * 6);

  let vOffset = 0;
  let iOffset = 0;

  for (const face of faces) {
    const baseVertex = vOffset;
    for (let i = 0; i < 4; i++) {
      const [x, y, z] = face.corners[i];
      const [u, v] = face.uvs[i];
      positions[vOffset * 3] = x;
      positions[vOffset * 3 + 1] = y;
      positions[vOffset * 3 + 2] = z;

      normals[vOffset * 3] = face.normal[0];
      normals[vOffset * 3 + 1] = face.normal[1];
      normals[vOffset * 3 + 2] = face.normal[2];

      uvs[vOffset * 2] = u;
      uvs[vOffset * 2 + 1] = v;

      // Subtle vertical ground-to-sky AO gradient on walls, crisp roof luminance on top
      const verticalAo = face.roofFlag ? 1.0 : (y > 0.5 ? 1.0 : 0.86);
      const shade = face.shade * verticalAo;
      colors[vOffset * 3] = shade;
      colors[vOffset * 3 + 1] = shade;
      colors[vOffset * 3 + 2] = shade;

      roofMask[vOffset] = face.roofFlag;
      vOffset++;
    }

    indices[iOffset++] = baseVertex;
    indices[iOffset++] = baseVertex + 1;
    indices[iOffset++] = baseVertex + 2;
    indices[iOffset++] = baseVertex;
    indices[iOffset++] = baseVertex + 2;
    indices[iOffset++] = baseVertex + 3;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aRoofMask', new THREE.BufferAttribute(roofMask, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Generates a pure-JS procedural RGBA DataTexture atlas encoding horizontal
 * night window bands for each style index (one row band per style).
 */
export function createWindowBandAtlas({
  bandCount = DEFAULT_HLOD_CONFIG.windowBandCount,
  width = DEFAULT_HLOD_CONFIG.atlasWidth,
  height = DEFAULT_HLOD_CONFIG.atlasHeight,
  dayContrast = 0,
  dayFloorHeight = HLOD_DAY_FLOOR_HEIGHT.defaultMeters,
} = {}) {
  const safeBands = Math.max(1, Math.floor(bandCount));
  const safeW = Math.max(8, Math.floor(width));
  const safeH = Math.max(safeBands * 4, Math.floor(height));
  const dayContrastClamped = clampDayContrast(dayContrast);
  const dayFloorHeightClamped = clampDayFloorHeight(dayFloorHeight);
  const data = new Uint8Array(safeW * safeH * 4);
  const rowsPerBand = Math.max(1, Math.floor(safeH / safeBands));

  for (let band = 0; band < safeBands; band++) {
    const style = WINDOW_BAND_STYLES[band % WINDOW_BAND_STYLES.length];
    const baseColor = new THREE.Color(style.color);
    const rBase = Math.round(baseColor.r * 255);
    const gBase = Math.round(baseColor.g * 255);
    const bBase = Math.round(baseColor.b * 255);
    const litRatio = THREE.MathUtils.clamp(style.litRatio ?? 0.45, 0, 1);
    const yStart = band * rowsPerBand;
    const yEnd = band === safeBands - 1 ? safeH : Math.min(safeH, yStart + rowsPerBand);

    for (let y = yStart; y < yEnd; y++) {
      const localRow = y - yStart;
      // Leave dark floor-slab bands between lit window strips
      const isWindowRow = rowsPerBand <= 2 || localRow % 2 === 1;
      for (let x = 0; x < safeW; x++) {
        const idx = (y * safeW + x) * 4;
        // Deterministic pseudo-random window occupancy per cell
        const hash = ((x * 73856093) ^ (y * 19349663) ^ ((band + 1) * 83492791)) >>> 0;
        const norm = (hash % 1000) / 1000;
        const lit = isWindowRow && (x % 2 === 0) && norm < litRatio;
        if (lit) {
          const brightness = 0.65 + 0.35 * ((hash >>> 8) % 100) / 100;
          data[idx] = Math.min(255, Math.round(rBase * brightness));
          data[idx + 1] = Math.min(255, Math.round(gBase * brightness));
          data[idx + 2] = Math.min(255, Math.round(bBase * brightness));
          data[idx + 3] = 255;
        } else {
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 255;
        }
      }
    }
  }

  const texture = new THREE.DataTexture(data, safeW, safeH, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  texture.userData.bandCount = safeBands;
  texture.userData.dayContrast = dayContrastClamped;
  texture.userData.dayFloorHeight = dayFloorHeightClamped;
  texture.userData.evidence = {
    kind: 'hlod-window-band-atlas',
    colourSource: 'authored-default',
    interpretation: 'authored presentation window bands, not measured facade openings',
    dayContrast: dayContrastClamped,
    dayFloorHeight: dayFloorHeightClamped,
    floorHeightRangeMeters: [HLOD_DAY_FLOOR_HEIGHT.minMeters, HLOD_DAY_FLOOR_HEIGHT.maxMeters],
    lodMinPx: HLOD_FLOOR_LOD_MIN_PX,
    lodFullPx: HLOD_FLOOR_LOD_FULL_PX,
    textureBytes: safeW * safeH * 4,
    addedBytes: 0,
  };
  return texture;
}

function buildDayDetailGlsl() {
  const p = HLOD_DAY_PATTERN;
  return `if (uDayContrast > 0.0 && vRoofMask < 0.5) {
  float hlodFloorCoord = vHlodLocalYMeters / uDayFloorHeight;
  float hlodFloorPx = 1.0 / max(fwidth(hlodFloorCoord), 1e-5);
  float hlodLod = smoothstep(${glslFloat(HLOD_FLOOR_LOD_MIN_PX)}, ${glslFloat(HLOD_FLOOR_LOD_FULL_PX)}, hlodFloorPx);
  float hlodFy = fract(hlodFloorCoord);
  float hlodFx = fract(vHlodHorizontalMeters / ${glslFloat(p.bayWidthMeters)});
  float hlodLine = step(hlodFy, ${glslFloat(p.floorLineTop)});
  float hlodWinRow = step(${glslFloat(p.windowBottom)}, hlodFy) * step(hlodFy, ${glslFloat(p.windowTop)});
  float hlodWinCol = step(${glslFloat(p.windowLeft)}, hlodFx) * step(hlodFx, ${glslFloat(p.windowRight)});
  float hlodWin = hlodWinRow * hlodWinCol;
  float hlodDetail = mix(${glslFloat(p.pierShade)}, ${glslFloat(p.windowBandShade)}, hlodWin);
  hlodDetail = mix(hlodDetail, ${glslFloat(p.floorLineShade)}, hlodLine);
  float hlodShade = mix(${glslFloat(p.averageShade)}, mix(${glslFloat(p.averageShade)}, hlodDetail, hlodLod), uDayContrast);
  diffuseColor.rgb *= hlodShade;
}`;
}

function createSharedHlodMaterial(windowAtlas, {
  nightFactor = 0,
  dayContrast = 0,
  dayFloorHeight = HLOD_DAY_FLOOR_HEIGHT.defaultMeters,
} = {}) {
  const dayContrastClamped = clampDayContrast(dayContrast);
  const dayFloorHeightClamped = clampDayFloorHeight(dayFloorHeight);
  const uniforms = {
    uNightFactor: { value: THREE.MathUtils.clamp(nightFactor, 0, 1) },
    uWindowAtlas: { value: windowAtlas },
    uWindowBandCount: { value: windowAtlas.userData.bandCount || DEFAULT_HLOD_CONFIG.windowBandCount },
    uDayContrast: { value: dayContrastClamped },
    uDayFloorHeight: { value: dayFloorHeightClamped },
  };

  const material = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: windowAtlas,
    emissiveIntensity: THREE.MathUtils.clamp(nightFactor, 0, 1),
  });

  const evidence = {
    kind: 'hlod-window-day-detail',
    colourSource: 'authored-default',
    interpretation: 'authored floor rhythm, not measured facade openings',
    dayContrast: dayContrastClamped,
    dayFloorHeight: dayFloorHeightClamped,
    floorHeightRangeMeters: [HLOD_DAY_FLOOR_HEIGHT.minMeters, HLOD_DAY_FLOOR_HEIGHT.maxMeters],
    pattern: HLOD_DAY_PATTERN,
    lodMinPx: HLOD_FLOOR_LOD_MIN_PX,
    lodFullPx: HLOD_FLOOR_LOD_FULL_PX,
    addedBytes: 0,
    addedDrawCalls: 0,
    addedTriangles: 0,
  };

  material.userData.hlodProxy = true;
  material.userData.uniforms = uniforms;
  material.userData.colourSource = 'authored-default';
  material.userData.evidence = evidence;
  material.onBeforeCompile = shader => {
    shader.uniforms.uNightFactor = uniforms.uNightFactor;
    shader.uniforms.uWindowBandCount = uniforms.uWindowBandCount;
    shader.uniforms.uDayContrast = uniforms.uDayContrast;
    shader.uniforms.uDayFloorHeight = uniforms.uDayFloorHeight;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aRoofMask;
attribute vec2 aWindowBand;
attribute float aRoofShade;
varying float vRoofMask;
varying vec2 vWindowBand;
varying float vRoofShade;
varying float vHlodLocalYMeters;
varying float vHlodHorizontalMeters;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vRoofMask = aRoofMask;
vWindowBand = aWindowBand;
vRoofShade = aRoofShade;
#ifdef USE_INSTANCING
  float hlodInstH = length(instanceMatrix[1].xyz);
  vec3 hlodInstScale = vec3(length(instanceMatrix[0].xyz), hlodInstH, length(instanceMatrix[2].xyz));
  vHlodLocalYMeters = position.y * hlodInstH;
  vec3 hlodAbsNormal = abs(normal);
  vHlodHorizontalMeters = hlodAbsNormal.z >= hlodAbsNormal.x ? (position.x + 0.5) * hlodInstScale.x : (position.z + 0.5) * hlodInstScale.z;
#else
  vHlodLocalYMeters = position.y;
  vec3 hlodAbsNormal = abs(normal);
  vHlodHorizontalMeters = hlodAbsNormal.z >= hlodAbsNormal.x ? position.x + 0.5 : position.z + 0.5;
#endif`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNightFactor;
uniform float uWindowBandCount;
uniform float uDayContrast;
uniform float uDayFloorHeight;
varying float vRoofMask;
varying vec2 vWindowBand;
varying float vRoofShade;
varying float vHlodLocalYMeters;
varying float vHlodHorizontalMeters;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (vRoofMask > 0.5) {
  diffuseColor.rgb *= vRoofShade;
}
${buildDayDetailGlsl()}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#ifdef USE_EMISSIVEMAP
  float bandHeight = 1.0 / max(1.0, uWindowBandCount);
  vec2 hlodUv = vec2(vEmissiveMapUv.x, (vWindowBand.x + clamp(vEmissiveMapUv.y, 0.05, 0.95)) * bandHeight);
  vec4 emissiveColor = texture2D(emissiveMap, hlodUv);
  totalEmissiveRadiance *= emissiveColor.rgb * (1.0 - vRoofMask) * vWindowBand.y * uNightFactor;
#endif`
      );
  };

  return material;
}

function parseChunkKey(chunkKey) {
  const parts = String(chunkKey).split('_');
  const cx = Number(parts[0]);
  const cz = Number(parts[1]);
  if (!Number.isFinite(cx) || !Number.isFinite(cz)) {
    throw new TypeError(`Invalid chunk key: ${String(chunkKey)}`);
  }
  return { cx, cz };
}

function superChunkCoordsFor(chunkKey, span) {
  const { cx, cz } = parseChunkKey(chunkKey);
  const sx = Math.floor(cx / span);
  const sz = Math.floor(cz / span);
  return { cx, cz, sx, sz, superKey: `${sx}_${sz}` };
}

function hashString(input) {
  const text = String(input ?? '');
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const DEFAULT_FACADE_PALETTE = Object.freeze([
  0xd8d2c6, 0xc9c2b6, 0xbec7cf, 0xd4c3b0, 0xc2b8ac, 0xb6bec6, 0xdfd9ce, 0xc7bfb2,
]);

const SCRATCH_HEX_COLOR = new THREE.Color();

function resolveColorHex(value, fallbackHex) {
  if (typeof value === 'number' && Number.isFinite(value)) return value >>> 0;
  if (typeof value === 'string' && value.trim()) {
    try {
      return SCRATCH_HEX_COLOR.set(value.trim()).getHex();
    } catch {
      return fallbackHex;
    }
  }
  if (value && typeof value === 'object' && typeof value.getHex === 'function') {
    return value.getHex();
  }
  return fallbackHex;
}

/**
 * Extracts a normalized box-prism proxy record from a raw chunk building object.
 * Supports polygon footprints (`[[x, z], ...]`), explicit bounds, or box fields.
 */
export function extractBuildingProxy(building, {
  minBuildingHeight = DEFAULT_HLOD_CONFIG.minBuildingHeight,
  minFootprintSpan = DEFAULT_HLOD_CONFIG.minFootprintSpan,
  windowBandCount = DEFAULT_HLOD_CONFIG.windowBandCount,
} = {}) {
  if (!building || typeof building !== 'object') return null;

  const height = Number(building.height ?? building.heightMeters ?? building.bodyHeightMeters ?? 0);
  if (!Number.isFinite(height) || height < minBuildingHeight) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  if (Array.isArray(building.polygon) && building.polygon.length >= 3) {
    for (const pt of building.polygon) {
      const px = Array.isArray(pt) ? Number(pt[0]) : Number(pt?.x);
      const pz = Array.isArray(pt) ? Number(pt[1]) : Number(pt?.z ?? pt?.y);
      if (!Number.isFinite(px) || !Number.isFinite(pz)) continue;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
  } else if (building.bounds && typeof building.bounds === 'object') {
    minX = Number(building.bounds.minX);
    maxX = Number(building.bounds.maxX);
    minZ = Number(building.bounds.minZ);
    maxZ = Number(building.bounds.maxZ);
  } else if (Number.isFinite(building.x) && Number.isFinite(building.z)) {
    const w = Math.max(minFootprintSpan, Number(building.width ?? 12));
    const d = Math.max(minFootprintSpan, Number(building.depth ?? 12));
    minX = building.x - w * 0.5;
    maxX = building.x + w * 0.5;
    minZ = building.z - d * 0.5;
    maxZ = building.z + d * 0.5;
  } else {
    return null;
  }

  if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) return null;

  const width = Math.max(minFootprintSpan, maxX - minX);
  const depth = Math.max(minFootprintSpan, maxZ - minZ);
  const x = (minX + maxX) * 0.5;
  const z = (minZ + maxZ) * 0.5;
  const baseY = Number.isFinite(building.baseY) ? building.baseY : (Number.isFinite(building.minHeight) ? building.minHeight : 0);
  const rotationY = Number.isFinite(building.rotationY) ? building.rotationY : 0;

  const seed = hashString(building.id ?? `${Math.round(x)}_${Math.round(z)}_${Math.round(height)}`);
  const fallbackColor = DEFAULT_FACADE_PALETTE[seed % DEFAULT_FACADE_PALETTE.length];
  const facadeColor = resolveColorHex(building.facadeColor ?? building.color ?? building.primaryColor, fallbackColor);

  // Roof top light/dark vertex shade factor (distinct light concrete vs dark parapet roofs)
  const explicitRoofShade = Number(building.roofShade);
  const roofShade = Number.isFinite(explicitRoofShade)
    ? THREE.MathUtils.clamp(explicitRoofShade, 0.55, 1.35)
    : (height >= 45 ? 0.82 : (seed % 3 === 0 ? 0.88 : 1.12));

  // Window-band texture index for night emissive skyline
  const explicitBand = Number(building.windowBandIndex ?? building.windowBand);
  let windowBandIndex;
  if (Number.isInteger(explicitBand) && explicitBand >= 0) {
    windowBandIndex = explicitBand % windowBandCount;
  } else if (height >= 80) {
    windowBandIndex = 4; // tower-crown
  } else if (height >= 36) {
    windowBandIndex = 1; // office-cool
  } else {
    windowBandIndex = seed % windowBandCount;
  }

  const explicitNight = Number(building.nightEmissive);
  const nightEmissive = Number.isFinite(explicitNight)
    ? THREE.MathUtils.clamp(explicitNight, 0, 1.5)
    : (height >= 60 ? 1.0 : 0.72);

  return {
    x,
    y: baseY,
    z,
    width,
    height,
    depth,
    rotationY,
    facadeColor,
    roofShade,
    windowBandIndex,
    nightEmissive,
  };
}

function normalizeLoadedChunks(loadedChunks) {
  if (!loadedChunks) return null;
  if (loadedChunks instanceof Set) return loadedChunks;
  if (loadedChunks instanceof Map) return new Set(loadedChunks.keys());
  if (Array.isArray(loadedChunks)) return new Set(loadedChunks);
  if (typeof loadedChunks[Symbol.iterator] === 'function') {
    return new Set(loadedChunks);
  }
  if (typeof loadedChunks === 'object') {
    const keys = new Set();
    for (const [k, v] of Object.entries(loadedChunks)) {
      if (v) keys.add(k);
    }
    return keys;
  }
  return null;
}

function resolveTierHlodSettings(tierConfig, defaults) {
  if (!tierConfig || typeof tierConfig !== 'object') {
    return {
      enabled: true,
      distance: defaults.hlodDistance,
      hysteresis: defaults.hysteresis,
    };
  }
  const nested = tierConfig.hlod && typeof tierConfig.hlod === 'object' ? tierConfig.hlod : null;
  const enabled = nested?.enabled ?? tierConfig.hlodEnabled ?? true;
  const rawDistance = nested?.distance ?? tierConfig.hlodDistance ?? defaults.hlodDistance;
  const rawHysteresis = nested?.hysteresis ?? tierConfig.hlodHysteresis ?? defaults.hysteresis;
  return {
    enabled: Boolean(enabled),
    distance: Number.isFinite(rawDistance) && rawDistance >= 0 ? rawDistance : defaults.hlodDistance,
    hysteresis: Number.isFinite(rawHysteresis) && rawHysteresis >= 0 ? rawHysteresis : defaults.hysteresis,
  };
}

export function createHlodProxyManager(options = {}) {
  const config = {
    chunkSize: Number.isFinite(options.chunkSize) && options.chunkSize > 0 ? options.chunkSize : DEFAULT_HLOD_CONFIG.chunkSize,
    superChunkSpan: Number.isInteger(options.superChunkSpan) && options.superChunkSpan >= 1
      ? options.superChunkSpan : DEFAULT_HLOD_CONFIG.superChunkSpan,
    hlodDistance: Number.isFinite(options.hlodDistance) && options.hlodDistance >= 0
      ? options.hlodDistance : DEFAULT_HLOD_CONFIG.hlodDistance,
    hysteresis: Number.isFinite(options.hysteresis) && options.hysteresis >= 0
      ? options.hysteresis : DEFAULT_HLOD_CONFIG.hysteresis,
    minBuildingHeight: Number.isFinite(options.minBuildingHeight) && options.minBuildingHeight > 0
      ? options.minBuildingHeight : DEFAULT_HLOD_CONFIG.minBuildingHeight,
    minFootprintSpan: Number.isFinite(options.minFootprintSpan) && options.minFootprintSpan > 0
      ? options.minFootprintSpan : DEFAULT_HLOD_CONFIG.minFootprintSpan,
    rawDrawCallsPerBuilding: Number.isFinite(options.rawDrawCallsPerBuilding) && options.rawDrawCallsPerBuilding > 0
      ? options.rawDrawCallsPerBuilding : DEFAULT_HLOD_CONFIG.rawDrawCallsPerBuilding,
    rawTrianglesPerBuilding: Number.isFinite(options.rawTrianglesPerBuilding) && options.rawTrianglesPerBuilding > 0
      ? options.rawTrianglesPerBuilding : DEFAULT_HLOD_CONFIG.rawTrianglesPerBuilding,
    windowBandCount: Number.isInteger(options.windowBandCount) && options.windowBandCount >= 1
      ? options.windowBandCount : DEFAULT_HLOD_CONFIG.windowBandCount,
    dayContrast: clampDayContrast(options.dayContrast),
    dayFloorHeight: clampDayFloorHeight(options.dayFloorHeight),
  };

  const root = new THREE.Group();
  root.name = 'hlod-proxy-root';
  root.raycast = NOOP_RAYCAST;
  root.userData.decorative = true;
  root.userData.decorativeVisual = true;
  root.userData.estimated = true;
  root.userData.hlodProxy = true;
  root.userData.colourSource = 'authored-default';

  const sharedGeometry = createUnitPrismGeometry();
  const trianglesPerProxy = (sharedGeometry.index?.count ?? 0) / 3;
  const windowAtlas = createWindowBandAtlas({
    bandCount: config.windowBandCount,
    dayContrast: config.dayContrast,
    dayFloorHeight: config.dayFloorHeight,
  });
  const sharedMaterial = createSharedHlodMaterial(windowAtlas, {
    nightFactor: options.nightFactor ?? 0,
    dayContrast: config.dayContrast,
    dayFloorHeight: config.dayFloorHeight,
  });
  const windowDetailEvidence = sharedMaterial.userData.evidence;
  root.userData.evidence = windowDetailEvidence;

  // chunkKey -> { superKey, proxies: [...] }
  const chunkStore = new Map();
  // superKey -> { superKey, sx, sz, centerX, centerZ, chunkKeys: Set, mesh: InstancedMesh | null, buildingCount, visible }
  const superChunks = new Map();
  const dirtySuperChunks = new Set();
  let rebuildCount = 0;

  const tempColor = new THREE.Color();

  let disposed = false;

  function assertAlive() {
    if (disposed) throw new Error('HLOD proxy manager has been disposed');
  }

  function releaseSuperChunkMesh(entry) {
    if (!entry?.mesh) return;
    const mesh = entry.mesh;
    root.remove(mesh);
    mesh.geometry?.dispose?.();
    if (typeof mesh.dispose === 'function') mesh.dispose();
    entry.mesh = null;
  }

  function rebuildSuperChunk(superKey) {
    const entry = superChunks.get(superKey);
    if (!entry) return;

    rebuildCount++;
    releaseSuperChunkMesh(entry);

    const proxies = [];
    for (const chunkKey of entry.chunkKeys) {
      const chunk = chunkStore.get(chunkKey);
      if (chunk?.proxies.length) {
        for (let i = 0; i < chunk.proxies.length; i++) proxies.push(chunk.proxies[i]);
      }
    }

    entry.buildingCount = proxies.length;
    if (proxies.length === 0) {
      if (entry.chunkKeys.size === 0) superChunks.delete(superKey);
      return;
    }

    // Wrap shared typed arrays in per-super-chunk BufferAttributes (zero byte copy)
    // so disposing one super-chunk geometry never evicts another super-chunk's VBOs.
    const instancedGeometry = new THREE.BufferGeometry();
    for (const [attrName, attr] of Object.entries(sharedGeometry.attributes)) {
      instancedGeometry.setAttribute(
        attrName,
        new THREE.BufferAttribute(attr.array, attr.itemSize, attr.normalized),
      );
    }
    if (sharedGeometry.index) {
      const idx = sharedGeometry.index;
      instancedGeometry.setIndex(new THREE.BufferAttribute(idx.array, idx.itemSize, idx.normalized));
    }

    const windowBandArray = new Float32Array(proxies.length * 2);
    const roofShadeArray = new Float32Array(proxies.length);

    const mesh = new THREE.InstancedMesh(instancedGeometry, sharedMaterial, proxies.length);
    mesh.name = `hlod-super-${superKey}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;
    mesh.raycast = NOOP_RAYCAST;
    mesh.userData.decorative = true;
    mesh.userData.decorativeVisual = true;
    mesh.userData.estimated = true;
    mesh.userData.hlodProxy = true;
    mesh.userData.colourSource = 'authored-default';
    mesh.userData.evidence = windowDetailEvidence;
    mesh.userData.superChunkKey = superKey;
    mesh.userData.buildingCount = proxies.length;

    const matArr = mesh.instanceMatrix.array;
    const colorArr = new Float32Array(proxies.length * 3);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colorArr, 3);

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < proxies.length; i++) {
      const p = proxies[i];
      const m = i * 16;
      const ry = p.rotationY;
      if (ry === 0) {
        matArr[m] = p.width;
        matArr[m + 5] = p.height;
        matArr[m + 10] = p.depth;
        matArr[m + 12] = p.x;
        matArr[m + 13] = p.y;
        matArr[m + 14] = p.z;
        matArr[m + 15] = 1;
      } else {
        const c = Math.cos(ry);
        const s = Math.sin(ry);
        matArr[m] = p.width * c;
        matArr[m + 2] = -p.width * s;
        matArr[m + 5] = p.height;
        matArr[m + 8] = p.depth * s;
        matArr[m + 10] = p.depth * c;
        matArr[m + 12] = p.x;
        matArr[m + 13] = p.y;
        matArr[m + 14] = p.z;
        matArr[m + 15] = 1;
      }

      tempColor.setHex(p.facadeColor);
      const c3 = i * 3;
      colorArr[c3] = tempColor.r;
      colorArr[c3 + 1] = tempColor.g;
      colorArr[c3 + 2] = tempColor.b;

      windowBandArray[i * 2] = p.windowBandIndex;
      windowBandArray[i * 2 + 1] = p.nightEmissive;
      roofShadeArray[i] = p.roofShade;

      const halfW = p.width * 0.5;
      const halfD = p.depth * 0.5;
      if (p.x - halfW < minX) minX = p.x - halfW;
      if (p.x + halfW > maxX) maxX = p.x + halfW;
      if (p.y < minY) minY = p.y;
      if (p.y + p.height > maxY) maxY = p.y + p.height;
      if (p.z - halfD < minZ) minZ = p.z - halfD;
      if (p.z + halfD > maxZ) maxZ = p.z + halfD;
    }

    instancedGeometry.setAttribute('aWindowBand', new THREE.InstancedBufferAttribute(windowBandArray, 2));
    instancedGeometry.setAttribute('aRoofShade', new THREE.InstancedBufferAttribute(roofShadeArray, 1));

    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;

    const bbox = new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ));
    mesh.boundingBox = bbox;
    mesh.boundingSphere = bbox.getBoundingSphere(new THREE.Sphere());
    mesh.visible = entry.visible;

    entry.mesh = mesh;
    root.add(mesh);
  }

  function flush() {
    if (disposed || dirtySuperChunks.size === 0) return 0;
    let rebuilt = 0;
    for (const superKey of dirtySuperChunks) {
      rebuildSuperChunk(superKey);
      rebuilt++;
    }
    dirtySuperChunks.clear();
    return rebuilt;
  }

  function registerChunkBuildings(chunkKey, buildings = []) {
    assertAlive();
    const { sx, sz, superKey } = superChunkCoordsFor(chunkKey, config.superChunkSpan);
    const proxies = [];
    if (Array.isArray(buildings)) {
      for (const building of buildings) {
        const proxy = extractBuildingProxy(building, config);
        if (proxy) proxies.push(proxy);
      }
    }

    chunkStore.set(chunkKey, { superKey, proxies });

    let entry = superChunks.get(superKey);
    if (!entry) {
      const superSize = config.chunkSize * config.superChunkSpan;
      entry = {
        superKey,
        sx,
        sz,
        centerX: (sx + 0.5) * superSize,
        centerZ: (sz + 0.5) * superSize,
        chunkKeys: new Set(),
        mesh: null,
        buildingCount: 0,
        visible: false,
      };
      superChunks.set(superKey, entry);
    }
    entry.chunkKeys.add(chunkKey);
    dirtySuperChunks.add(superKey);

    return { superKey, buildingCount: proxies.length };
  }

  function buildFromChunks(chunkMap) {
    assertAlive();
    const entries = chunkMap instanceof Map ? chunkMap.entries() : Object.entries(chunkMap ?? {});
    for (const [chunkKey, buildings] of entries) {
      const { sx, sz, superKey } = superChunkCoordsFor(chunkKey, config.superChunkSpan);
      const proxies = [];
      if (Array.isArray(buildings)) {
        for (const building of buildings) {
          const proxy = extractBuildingProxy(building, config);
          if (proxy) proxies.push(proxy);
        }
      }
      chunkStore.set(chunkKey, { superKey, proxies });
      let entry = superChunks.get(superKey);
      if (!entry) {
        const superSize = config.chunkSize * config.superChunkSpan;
        entry = {
          superKey,
          sx,
          sz,
          centerX: (sx + 0.5) * superSize,
          centerZ: (sz + 0.5) * superSize,
          chunkKeys: new Set(),
          mesh: null,
          buildingCount: 0,
          visible: false,
        };
        superChunks.set(superKey, entry);
      }
      entry.chunkKeys.add(chunkKey);
      dirtySuperChunks.add(superKey);
    }
    flush();
    return getStats();
  }

  function removeChunk(chunkKey) {
    assertAlive();
    const existing = chunkStore.get(chunkKey);
    if (!existing) return false;
    chunkStore.delete(chunkKey);
    const entry = superChunks.get(existing.superKey);
    if (entry) {
      entry.chunkKeys.delete(chunkKey);
      if (entry.chunkKeys.size === 0) {
        // Immediately release stale mesh & empty super-chunk so a register+remove
        // burst never allocates a throwaway mesh or leaves stale geometry in root.
        releaseSuperChunkMesh(entry);
        superChunks.delete(existing.superKey);
        dirtySuperChunks.delete(existing.superKey);
      } else {
        dirtySuperChunks.add(existing.superKey);
      }
    }
    return true;
  }

  function setNightFactor(factor) {
    if (disposed) return 0;
    const clamped = THREE.MathUtils.clamp(Number(factor) || 0, 0, 1);
    sharedMaterial.userData.uniforms.uNightFactor.value = clamped;
    sharedMaterial.emissiveIntensity = clamped;
    return clamped;
  }

  function setDayContrast(value) {
    if (disposed) return 0;
    const clamped = clampDayContrast(value);
    sharedMaterial.userData.uniforms.uDayContrast.value = clamped;
    windowDetailEvidence.dayContrast = clamped;
    return clamped;
  }

  function getWindowDetailEvidence() {
    return { ...windowDetailEvidence };
  }

  /**
   * Updates super-chunk visibility between near high-detail chunks and far HLOD
   * proxies with a symmetric hysteresis deadband to prevent edge flickering.
   */
  function updateVisibility(cameraPos, loadedChunks = null, tierConfig = null) {
    if (disposed) {
      return { visibleSuperChunks: 0, hiddenSuperChunks: 0, visibleBuildings: 0, activeDrawCalls: 0 };
    }
    if (dirtySuperChunks.size > 0) flush();

    const camX = Number(cameraPos?.x ?? 0);
    const camZ = Number(cameraPos?.z ?? 0);
    const loadedSet = normalizeLoadedChunks(loadedChunks);
    const { enabled, distance: hlodDistance, hysteresis } = resolveTierHlodSettings(tierConfig, config);
    const halfBand = hysteresis * 0.5;
    const showThreshold = hlodDistance + halfBand;
    const hideThreshold = Math.max(0, hlodDistance - halfBand);

    let visibleSuperChunks = 0;
    let hiddenSuperChunks = 0;
    let visibleBuildings = 0;
    let activeDrawCalls = 0;

    for (const entry of superChunks.values()) {
      if (!entry.mesh) {
        entry.visible = false;
        continue;
      }

      if (!enabled) {
        entry.visible = false;
      } else {
        let hasLoadedChunk = false;
        if (loadedSet && entry.chunkKeys.size > 0) {
          for (const key of entry.chunkKeys) {
            if (loadedSet.has(key)) {
              hasLoadedChunk = true;
              break;
            }
          }
        }

        if (hasLoadedChunk) {
          // Never overlay HLOD boxes onto any loaded & visible high-detail chunk.
          entry.visible = false;
        } else {
          const dx = entry.centerX - camX;
          const dz = entry.centerZ - camZ;
          const dist = Math.hypot(dx, dz);

          if (entry.visible) {
            if (dist <= hideThreshold) {
              entry.visible = false;
            }
          } else {
            if (dist >= showThreshold) {
              entry.visible = true;
            }
          }
        }
      }

      entry.mesh.visible = entry.visible;
      if (entry.visible) {
        visibleSuperChunks++;
        visibleBuildings += entry.buildingCount;
        activeDrawCalls += 1;
      } else {
        hiddenSuperChunks++;
      }
    }

    return { visibleSuperChunks, hiddenSuperChunks, visibleBuildings, activeDrawCalls };
  }

  function getStats() {
    if (!disposed && dirtySuperChunks.size > 0) flush();
    let buildingCount = 0;
    let visibleBuildings = 0;
    let hlodDrawCalls = 0;
    let visibleDrawCalls = 0;
    let visibleSuperChunks = 0;

    for (const entry of superChunks.values()) {
      if (!entry.mesh) continue;
      hlodDrawCalls += 1;
      buildingCount += entry.buildingCount;
      if (entry.visible) {
        visibleSuperChunks += 1;
        visibleDrawCalls += 1;
        visibleBuildings += entry.buildingCount;
      }
    }

    const estimatedRawDrawCalls = Math.round(buildingCount * config.rawDrawCallsPerBuilding);
    const savedDrawCalls = Math.max(0, estimatedRawDrawCalls - hlodDrawCalls);
    const hlodTriangles = buildingCount * trianglesPerProxy;
    const visibleTriangles = visibleBuildings * trianglesPerProxy;
    const estimatedRawTriangles = Math.round(buildingCount * config.rawTrianglesPerBuilding);
    const savedTriangles = Math.max(0, estimatedRawTriangles - hlodTriangles);

    return {
      superChunkCount: superChunks.size,
      visibleSuperChunks,
      chunkCount: chunkStore.size,
      buildingCount,
      visibleBuildings,
      hlodDrawCalls,
      visibleDrawCalls,
      estimatedRawDrawCalls,
      savedDrawCalls,
      hlodTriangles,
      visibleTriangles,
      estimatedRawTriangles,
      savedTriangles,
      drawCallReductionRatio: estimatedRawDrawCalls > 0 ? savedDrawCalls / estimatedRawDrawCalls : 0,
      triangleReductionRatio: estimatedRawTriangles > 0 ? savedTriangles / estimatedRawTriangles : 0,
      disposed,
    };
  }

  function getSuperChunks() {
    if (!disposed && dirtySuperChunks.size > 0) flush();
    return Array.from(superChunks.values(), entry => ({
      superKey: entry.superKey,
      sx: entry.sx,
      sz: entry.sz,
      centerX: entry.centerX,
      centerZ: entry.centerZ,
      chunkKeys: Array.from(entry.chunkKeys),
      buildingCount: entry.buildingCount,
      visible: entry.visible,
      mesh: entry.mesh,
    }));
  }

  function dispose() {
    if (disposed) return;
    dirtySuperChunks.clear();
    for (const entry of superChunks.values()) {
      releaseSuperChunkMesh(entry);
    }
    superChunks.clear();
    chunkStore.clear();
    sharedGeometry.dispose();
    sharedMaterial.dispose();
    windowAtlas.dispose();
    disposed = true;
  }

  return {
    root,
    config: Object.freeze({ ...config }),
    registerChunkBuildings,
    buildFromChunks,
    removeChunk,
    flush,
    getPendingDirtyCount: () => dirtySuperChunks.size,
    getRebuildCount: () => rebuildCount,
    setNightFactor,
    setDayContrast,
    getWindowDetailEvidence,
    updateVisibility,
    getStats,
    getSuperChunks,
    dispose,
  };
}
