import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateBuildingHeightEvidence } from '../src/building-dimensions.mjs';
import { resolveWuyiHeight } from '../src/wuyi-heights.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const rounded = value => Math.round(value * 1000) / 1000;
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function hullHalf(points) {
  const half = [];
  for (const point of points) {
    while (half.length >= 2 && cross(half.at(-2), half.at(-1), point) <= 0) half.pop();
    half.push(point);
  }
  return half.slice(0, -1);
}

// A minimum-area enclosing rectangle has a side parallel to a convex hull edge.
export function footprintBox(polygon) {
  const points = [...polygon].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull = [...hullHalf(points), ...hullHalf(points.reverse())];
  if (hull.length < 3) return null;
  let bestArea = Infinity, best;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(angle), s = Math.sin(angle);
    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    for (const [x, z] of hull) {
      const u = x * c + z * s, v = -x * s + z * c;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const width = maxU - minU, depth = maxV - minV, area = width * depth;
    if (area >= bestArea) continue;
    const u = (minU + maxU) / 2, v = (minV + maxV) / 2;
    bestArea = area;
    best = { x: u * c - v * s, z: u * s + v * c, width, depth, angle };
  }
  return bestArea > 0 ? best : null;
}

async function runPool(items, concurrency, fn) {
  let next = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  async function worker() {
    while (next < items.length) {
      const index = next++;
      await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
}

export async function deriveFarSkyline(root, { collectChunkAssetKeys = false, concurrency = 32 } = {}) {
  const [manifestBytes, heightEvidenceBytes, assetsBytes, dimBytes, heightModBytes] = await Promise.all([
    readFile(resolve(root, 'data/world-manifest.json')),
    readFile(resolve(root, 'data/building-height-evidence.json')),
    readFile(resolve(root, 'data/building-assets.json')),
    readFile(resolve(root, 'src/building-dimensions.mjs')),
    readFile(resolve(root, 'src/wuyi-heights.mjs')),
  ]);
  const files = {
    'data/world-manifest.json': sha256(manifestBytes),
    'data/building-height-evidence.json': sha256(heightEvidenceBytes),
    'data/building-assets.json': sha256(assetsBytes),
    'src/building-dimensions.mjs': sha256(dimBytes),
    'src/wuyi-heights.mjs': sha256(heightModBytes),
  };
  const manifest = JSON.parse(manifestBytes);
  const heightEvidence = validateBuildingHeightEvidence(JSON.parse(heightEvidenceBytes));
  const assets = JSON.parse(assetsBytes);
  if (heightEvidence.sourceSha256 !== assets.sourceSha256) throw new Error('Skyline source snapshot mismatch');

  const sortedChunks = Object.entries(manifest.chunks).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  for (const [key, path] of sortedChunks) {
    if (!/^-?\d+_-?\d+$/.test(key) || path !== `data/chunks/${key}.json`) {
      throw new Error('Invalid skyline source chunk ' + path);
    }
  }

  const perChunk = new Array(sortedChunks.length);
  const terrainGradingDatum = manifest.terrain?.grading?.datum;
  await runPool(sortedChunks, concurrency, async ([key, path], index) => {
    const bytes = await readFile(resolve(root, path));
    const chunkSha = sha256(bytes);
    const text = bytes.toString('utf8');
    const chunk = JSON.parse(text);
    const records = [];
    let chunkMinBaseY = Infinity;
    for (const building of chunk.buildings) {
      const dimensions = resolveWuyiHeight(building, heightEvidence);
      const top = dimensions.geometryTopMeters ?? dimensions.heightMeters;
      if (top < 20) continue;
      const sourceKey = building.assetSource?.key;
      const footprint = building.sourceFootprint?.polygon ?? building.polygon;
      const box = footprintBox(footprint);
      const datum = building.baseDatum;
      const base = datum?.elevation + (datum?.terrainGrading?.correction ?? 0);
      if (!sourceKey || !box || !Number.isFinite(base)) throw new Error('Incomplete skyline evidence for ' + building.id);
      if (datum.terrainGrading && datum.terrainGrading.datum !== terrainGradingDatum) {
        throw new Error('Skyline terrain datum mismatch for ' + sourceKey);
      }
      const baseY = base + dimensions.minHeightMeters;
      const roofY = base + top;
      if (baseY < chunkMinBaseY) chunkMinBaseY = baseY;
      records.push({ sourceKey, x: box.x, z: box.z, baseY, roofY, width: box.width, depth: box.depth, angle: box.angle });
    }
    let assetKeys = null;
    if (collectChunkAssetKeys) {
      assetKeys = new Set();
      const re = /"key"\s*:\s*"((?:way|relation)\/\d+)"/g;
      for (let m; (m = re.exec(text)) !== null;) assetKeys.add(m[1]);
    }
    perChunk[index] = { key, chunkSha, records, chunkMinBaseY, assetKeys };
  });

  const rawRecords = [];
  let minBaseY = Infinity;
  const chunkHashes = createHash('sha256');
  const chunkAssetKeys = collectChunkAssetKeys ? new Set() : null;
  const chunkAssetKeysByChunk = collectChunkAssetKeys ? new Map() : null;
  for (let i = 0; i < perChunk.length; i++) {
    const item = perChunk[i];
    chunkHashes.update(item.key + ':' + item.chunkSha + '\n');
    if (item.chunkMinBaseY < minBaseY) minBaseY = item.chunkMinBaseY;
    for (let j = 0; j < item.records.length; j++) rawRecords.push(item.records[j]);
    if (collectChunkAssetKeys) {
      chunkAssetKeysByChunk.set(item.key, item.assetKeys);
      for (const k of item.assetKeys) chunkAssetKeys.add(k);
    }
  }
  // Extend foundation skirts uniformly down to -250m (well below river/horizon
  // sightlines from high aerial cameras) while preserving exact evidence roof elevation (roofY).
  const skirtFloorY = Math.min(-250, Number.isFinite(minBaseY) ? minBaseY - 250 : -250);
  const buildings = new Map();
  for (const rec of rawRecords) {
    const groundedBaseY = Math.min(rec.baseY, skirtFloorY);
    const groundedHeight = rec.roofY - groundedBaseY;
    const record = [rec.sourceKey, ...[
      rec.x, rec.z, groundedBaseY, rec.width, rec.depth, groundedHeight, rec.angle,
    ].map(rounded)];
    buildings.set(JSON.stringify(record), record);
  }
  const chunksSha256 = chunkHashes.digest('hex');
  if (chunksSha256 !== manifest.buildingExteriors?.chunksSha256) throw new Error('Skyline chunks differ from the exterior evidence snapshot');
  const result = {
    schemaVersion: 1,
    scope: manifest.productionScope.id,
    chunkSize: manifest.chunkSize,
    method: 'minimum-area footprint OBB; resolved evidence height; source DEM datum; derived and not surveyed',
    columns: ['sourceKey', 'x', 'z', 'baseY', 'width', 'depth', 'height', 'angle'],
    derivedFrom: {
      sourceSha256: assets.sourceSha256,
      chunksSha256,
      chunkCount: sortedChunks.length,
      files,
    },
    buildings: [...buildings.values()],
  };
  if (collectChunkAssetKeys) {
    return { data: result, chunkAssetKeys, chunkAssetKeysByChunk };
  }
  return result;
}

export async function buildFarSkyline(root, output, options = {}) {
  const derived = await deriveFarSkyline(root, options);
  const data = options.collectChunkAssetKeys ? derived.data : derived;
  const bytes = Buffer.from(JSON.stringify(data) + '\n');
  const gzipBytes = gzipSync(bytes, { level: 9 }).length;
  const triangles = data.buildings.length * 12;
  if (triangles > 400000 || gzipBytes > 4_000_000) throw new Error('Far skyline exceeds geometry or gzip budget');
  await writeFile(output, bytes);
  console.log(`Far skyline: ${data.buildings.length} boxes, 1 draw call, ${triangles} triangles, ${bytes.length} bytes / ${gzipBytes} gzip bytes`);
  return {
    boxes: data.buildings.length,
    triangles,
    bytes: bytes.length,
    gzipBytes,
    ...(options.collectChunkAssetKeys
      ? { chunkAssetKeys: derived.chunkAssetKeys, chunkAssetKeysByChunk: derived.chunkAssetKeysByChunk }
      : {}),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = process.cwd();
  await buildFarSkyline(root, resolve(root, 'data/far-skyline.json'));
}
