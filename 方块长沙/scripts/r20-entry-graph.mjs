import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DEFAULT_METAFILE_FILENAME,
  isLazyBundleChunk,
} from './lib/public-esm.mjs';

const MAP_DATA_PATTERN = /^(?:data\/(?:world-manifest|graph|map|far-skyline|pois(?:\.runtime)?|road-profiles|road-dimensions|bridge-elevations|water-bodies|public-areas|street-life|environment-objects|building-assets|building-exteriors(?:\.runtime|-index)?|building-height-evidence(?:\.runtime|-index)?)\.json|data\/(?:chunks|building-exteriors-chunks|building-height-evidence-chunks)\/[^/]+\.json|data\/[^/]+\.geojson)$/i;
const TEXTURE_ASSET_PATTERN = /^(?:assets\/(?:textures|ui)\/.+\.(?:webp|png|jpg|jpeg|ktx2|basis)|data\/texture-manifest\.json)$/i;

function normalizePath(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function uniqueSorted(items) {
  return [...new Set(items)].sort((a, b) => a.localeCompare(b));
}

function uniquePreserveOrder(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * Collect static import-statement closure from `roots` with full cycle safety,
 * deduplication, parent-edge recording, root attribution, and cycle detection.
 */
export function collectStaticClosure(files, roots = []) {
  const fileMap = files && typeof files === 'object' ? files : {};
  const normalizedRoots = uniquePreserveOrder(roots.map(normalizePath));
  const visited = new Set();
  const parentsByNode = new Map();
  const rootsByNode = new Map();
  const depthByNode = new Map();
  const missingTargets = new Set();
  const cycleKeys = new Set();
  const cycles = [];

  for (const root of normalizedRoots) {
    if (!Object.hasOwn(fileMap, root)) {
      missingTargets.add(root);
      continue;
    }

    const perRootVisited = new Set();
    const queue = [{ node: root, depth: 0 }];
    perRootVisited.add(root);
    visited.add(root);
    if (!rootsByNode.has(root)) rootsByNode.set(root, new Set());
    rootsByNode.get(root).add(root);
    if (!depthByNode.has(root) || 0 < depthByNode.get(root)) depthByNode.set(root, 0);
    if (!parentsByNode.has(root)) parentsByNode.set(root, new Set());

    while (queue.length > 0) {
      const { node, depth } = queue.shift();
      const imports = Array.isArray(fileMap[node]?.imports) ? fileMap[node].imports : [];
      for (const edge of imports) {
        if (edge?.kind !== 'import-statement') continue;
        const target = normalizePath(edge.path);
        if (!Object.hasOwn(fileMap, target)) {
          missingTargets.add(target);
          continue;
        }
        visited.add(target);
        if (!parentsByNode.has(target)) parentsByNode.set(target, new Set());
        parentsByNode.get(target).add(node);
        if (!rootsByNode.has(target)) rootsByNode.set(target, new Set());
        rootsByNode.get(target).add(root);
        const nextDepth = depth + 1;
        if (!depthByNode.has(target) || nextDepth < depthByNode.get(target)) {
          depthByNode.set(target, nextDepth);
        }
        if (!perRootVisited.has(target)) {
          perRootVisited.add(target);
          queue.push({ node: target, depth: nextDepth });
        }
      }
    }
  }

  // Deterministic DFS on visited subgraph to detect static import cycles.
  const color = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
  const stack = [];
  const stackIndex = new Map();
  const sortedVisited = [...visited].sort((a, b) => a.localeCompare(b));

  function detectDfs(u) {
    color.set(u, 1);
    stackIndex.set(u, stack.length);
    stack.push(u);

    const staticTargets = uniqueSorted(
      (fileMap[u]?.imports ?? [])
        .filter(edge => edge?.kind === 'import-statement')
        .map(edge => normalizePath(edge.path))
        .filter(target => visited.has(target)),
    );
    for (const v of staticTargets) {
      const state = color.get(v) ?? 0;
      if (state === 0) {
        detectDfs(v);
      } else if (state === 1) {
        const start = stackIndex.get(v);
        const loop = stack.slice(start);
        let minIdx = 0;
        for (let i = 1; i < loop.length; i++) {
          if (loop[i].localeCompare(loop[minIdx]) < 0) minIdx = i;
        }
        const canonical = [...loop.slice(minIdx), ...loop.slice(0, minIdx)];
        const key = canonical.join(' -> ');
        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          cycles.push({ key, chain: [...loop, v] });
        }
      }
    }

    stack.pop();
    stackIndex.delete(u);
    color.set(u, 2);
  }

  for (const node of sortedVisited) {
    if ((color.get(node) ?? 0) === 0) detectDfs(node);
  }

  const totalBytes = sortedVisited.reduce(
    (sum, node) => sum + Number(fileMap[node]?.bytes ?? 0),
    0,
  );

  return {
    roots: normalizedRoots,
    nodes: sortedVisited,
    count: sortedVisited.length,
    totalBytes,
    parentsByNode: Object.fromEntries(
      sortedVisited.map(node => [node, uniqueSorted([...(parentsByNode.get(node) ?? [])])]),
    ),
    rootsByNode: Object.fromEntries(
      sortedVisited.map(node => [node, uniqueSorted([...(rootsByNode.get(node) ?? [])])]),
    ),
    depthByNode: Object.fromEntries(
      sortedVisited.map(node => [node, depthByNode.get(node) ?? 0]),
    ),
    cycles: cycles.sort((a, b) => a.key.localeCompare(b.key)),
    missingTargets: [...missingTargets].sort((a, b) => a.localeCompare(b)),
  };
}

function extractOutputContributions(metafile, bundlePath) {
  const outputs = metafile?.outputs;
  if (!outputs || typeof outputs !== 'object') return [];
  const meta = outputs[bundlePath];
  if (!meta) return [];
  if (Array.isArray(meta.contributions)) {
    return meta.contributions
      .map(item => ({
        path: normalizePath(item.path),
        bytesInOutput: Number(item.bytesInOutput ?? 0),
        sourceBytes: Number(item.sourceBytes ?? metafile.inputs?.[item.path]?.bytes ?? 0),
      }))
      .sort((a, b) => b.bytesInOutput - a.bytesInOutput || a.path.localeCompare(b.path));
  }
  const inputs = meta.inputs;
  if (!inputs || typeof inputs !== 'object') return [];
  return Object.entries(inputs)
    .map(([srcPath, info]) => {
      const norm = normalizePath(srcPath);
      return {
        path: norm,
        bytesInOutput: Number(info?.bytesInOutput ?? 0),
        sourceBytes: Number(metafile.inputs?.[norm]?.bytes ?? metafile.inputs?.[srcPath]?.bytes ?? 0),
      };
    })
    .sort((a, b) => b.bytesInOutput - a.bytesInOutput || a.path.localeCompare(b.path));
}

function extractHtmlAssetRefs(indexHtml) {
  if (typeof indexHtml !== 'string' || !indexHtml) {
    return { fetchPreloads: [], heroImages: [] };
  }
  const fetchPreloads = [];
  for (const [tag] of indexHtml.matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel=["']preload["']/i.test(tag)) continue;
    const href = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1];
    if (href) fetchPreloads.push(normalizePath(href.split('?')[0]));
  }
  const heroImages = [];
  for (const [tag] of indexHtml.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    const ref = /\b(?:src|srcset)=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!ref) continue;
    const clean = normalizePath(ref.split(/\s+/)[0].split('?')[0]);
    if (TEXTURE_ASSET_PATTERN.test(clean)) heroImages.push(clean);
  }
  return {
    fetchPreloads: uniqueSorted(fetchPreloads),
    heroImages: uniqueSorted(heroImages),
  };
}

export function classifyAssetBuckets({
  manifest,
  staticNodes = [],
  distAssets = null,
  indexHtml = null,
}) {
  const files = manifest?.files ?? {};
  const staticSet = new Set(staticNodes.map(normalizePath));

  // 1. Worker bucket
  const workerPath = manifest?.worker ? normalizePath(manifest.worker) : null;
  const workerClosure = workerPath && Object.hasOwn(files, workerPath)
    ? collectStaticClosure(files, [workerPath])
    : null;
  const worker = {
    entry: workerPath,
    count: workerClosure?.count ?? 0,
    bytes: workerClosure?.totalBytes ?? 0,
    files: workerClosure
      ? workerClosure.nodes.map(path => ({ path, bytes: Number(files[path]?.bytes ?? 0) }))
      : [],
  };

  // 2. Dynamic modules bucket
  const dynamicImporters = new Map();
  for (const [fromPath, fileMeta] of Object.entries(files)) {
    const normFrom = normalizePath(fromPath);
    for (const edge of fileMeta?.imports ?? []) {
      if (edge?.kind !== 'dynamic-import') continue;
      const target = normalizePath(edge.path);
      if (!dynamicImporters.has(target)) dynamicImporters.set(target, new Set());
      dynamicImporters.get(target).add(normFrom);
    }
  }
  const dynamicTargets = [...dynamicImporters.keys()].sort((a, b) => a.localeCompare(b));
  const dynamicEntries = dynamicTargets.map(target => {
    const closure = Object.hasOwn(files, target) ? collectStaticClosure(files, [target]) : null;
    const exclusiveToDynamicBytes = closure
      ? closure.nodes
          .filter(node => !staticSet.has(node))
          .reduce((sum, node) => sum + Number(files[node]?.bytes ?? 0), 0)
      : 0;
    return {
      path: target,
      bytes: Number(files[target]?.bytes ?? 0),
      closureCount: closure?.count ?? 0,
      closureBytes: closure?.totalBytes ?? 0,
      deferredBytesOutsideEntry: exclusiveToDynamicBytes,
      inStaticEntryClosure: staticSet.has(target),
      isLazyChunk: isLazyBundleChunk(target) || isLazyBundleChunk('./' + target),
      importedBy: uniqueSorted([...dynamicImporters.get(target)]),
    };
  }).sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));

  const dynamicOnlyStaticClosure = collectStaticClosure(
    files,
    dynamicTargets.filter(target => Object.hasOwn(files, target)),
  );
  const deferredOnlyNodes = dynamicOnlyStaticClosure.nodes.filter(node => !staticSet.has(node));
  const dynamicModules = {
    entryCount: dynamicEntries.length,
    deferredUniqueCount: deferredOnlyNodes.length,
    deferredUniqueBytes: deferredOnlyNodes.reduce((sum, node) => sum + Number(files[node]?.bytes ?? 0), 0),
    entries: dynamicEntries,
  };

  // 3. Maps & Textures buckets (from real dist scan + index.html preloads)
  const assetSizeMap = new Map();
  if (distAssets && typeof distAssets === 'object') {
    const entries = distAssets instanceof Map ? [...distAssets.entries()] : Object.entries(distAssets);
    for (const [relPath, bytes] of entries) {
      assetSizeMap.set(normalizePath(relPath), Number(bytes ?? 0));
    }
  }
  const htmlRefs = extractHtmlAssetRefs(indexHtml);

  const mapFiles = [];
  const textureFiles = [];
  for (const [relPath, bytes] of assetSizeMap.entries()) {
    if (MAP_DATA_PATTERN.test(relPath)) mapFiles.push({ path: relPath, bytes });
    if (TEXTURE_ASSET_PATTERN.test(relPath)) textureFiles.push({ path: relPath, bytes });
  }
  mapFiles.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  textureFiles.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));

  const preloadedMaps = htmlRefs.fetchPreloads
    .filter(path => MAP_DATA_PATTERN.test(path))
    .map(path => ({
      path,
      bytes: assetSizeMap.has(path) ? assetSizeMap.get(path) : null,
    }));
  const heroTextures = htmlRefs.heroImages.map(path => ({
    path,
    bytes: assetSizeMap.has(path) ? assetSizeMap.get(path) : null,
  }));

  const maps = {
    preloadedCount: preloadedMaps.length,
    preloadedBytes: preloadedMaps.reduce((sum, item) => sum + Number(item.bytes ?? 0), 0),
    preloaded: preloadedMaps,
    totalCount: mapFiles.length,
    totalBytes: mapFiles.reduce((sum, item) => sum + item.bytes, 0),
    topFiles: mapFiles.slice(0, 10),
  };

  const textures = {
    heroCount: heroTextures.length,
    heroBytes: heroTextures.reduce((sum, item) => sum + Number(item.bytes ?? 0), 0),
    hero: heroTextures,
    totalCount: textureFiles.length,
    totalBytes: textureFiles.reduce((sum, item) => sum + item.bytes, 0),
    topFiles: textureFiles.slice(0, 10),
  };

  return { worker, dynamicModules, maps, textures };
}

/**
 * Analyze entry & preload static dependency graph from bundle-manifest.json and optional esbuild metafile.
 */
export function analyzeEntryGraph({
  manifest,
  metafile = null,
  distAssets = null,
  indexHtml = null,
  metafileSource = null,
}) {
  if (!manifest || typeof manifest !== 'object' || !manifest.files || typeof manifest.files !== 'object') {
    throw new Error('Invalid bundle-manifest: missing files object');
  }
  const files = manifest.files;
  const entries = manifest.entries && typeof manifest.entries === 'object' ? manifest.entries : {};
  const pageEntries = Array.isArray(manifest.pageEntries) ? manifest.pageEntries.map(normalizePath) : [];
  const preloads = Array.isArray(manifest.preloads) ? manifest.preloads.map(normalizePath) : [];
  const entryRoots = uniquePreserveOrder([...pageEntries, ...preloads]);

  const entrySourceByBundle = new Map();
  for (const [src, bundlePath] of Object.entries(entries)) {
    entrySourceByBundle.set(normalizePath(bundlePath), normalizePath(src));
  }

  const combined = collectStaticClosure(files, entryRoots);

  // Per-root closures and shared vs exclusive ownership
  const sharedNodes = [];
  const exclusiveByRoot = Object.fromEntries(entryRoots.map(root => [root, []]));
  for (const node of combined.nodes) {
    const owners = combined.rootsByNode[node] ?? [];
    if (owners.length >= 2) {
      sharedNodes.push(node);
    } else if (owners.length === 1 && Object.hasOwn(exclusiveByRoot, owners[0])) {
      exclusiveByRoot[owners[0]].push(node);
    }
  }

  const sharedBytes = sharedNodes.reduce((sum, node) => sum + Number(files[node]?.bytes ?? 0), 0);
  const rootsDetail = entryRoots.map(root => {
    const rootClosure = collectStaticClosure(files, [root]);
    const exclusiveNodes = exclusiveByRoot[root] ?? [];
    const exclusiveBytes = exclusiveNodes.reduce((sum, node) => sum + Number(files[node]?.bytes ?? 0), 0);
    const sharedWithOthersNodes = rootClosure.nodes.filter(node => (combined.rootsByNode[node]?.length ?? 0) >= 2);
    const sharedWithOthersBytes = sharedWithOthersNodes.reduce((sum, node) => sum + Number(files[node]?.bytes ?? 0), 0);
    const roles = [];
    if (pageEntries.includes(root)) roles.push('pageEntry');
    const preloadIndex = preloads.indexOf(root);
    if (preloadIndex >= 0) roles.push(`preload[${preloadIndex}]`);
    return {
      root,
      roles,
      preloadIndex: preloadIndex >= 0 ? preloadIndex : null,
      entrySource: entrySourceByBundle.get(root) ?? null,
      selfBytes: Number(files[root]?.bytes ?? 0),
      closureCount: rootClosure.count,
      closureBytes: rootClosure.totalBytes,
      exclusiveCount: exclusiveNodes.length,
      exclusiveBytes,
      exclusiveNodes,
      sharedWithOthersCount: sharedWithOthersNodes.length,
      sharedWithOthersBytes,
    };
  });

  // Aggregate source contributions across the entry static closure
  const hasMetafile = Boolean(metafile && typeof metafile === 'object' && metafile.outputs);
  const sourceTotals = new Map();
  const nodesDetail = combined.nodes.map(node => {
    const owners = combined.rootsByNode[node] ?? [];
    const ownership = owners.length >= 2 ? 'shared' : (owners.length === 1 ? 'exclusive' : 'unattributed');
    const contributions = hasMetafile ? extractOutputContributions(metafile, node) : [];
    for (const item of contributions) {
      const existing = sourceTotals.get(item.path) ?? {
        path: item.path,
        bytesInOutput: 0,
        sourceBytes: item.sourceBytes,
        bundles: [],
      };
      existing.bytesInOutput += item.bytesInOutput;
      if (item.sourceBytes > existing.sourceBytes) existing.sourceBytes = item.sourceBytes;
      existing.bundles.push({ path: node, bytesInOutput: item.bytesInOutput });
      sourceTotals.set(item.path, existing);
    }
    return {
      path: node,
      bytes: Number(files[node]?.bytes ?? 0),
      sharePct: combined.totalBytes > 0
        ? Number(((Number(files[node]?.bytes ?? 0) / combined.totalBytes) * 100).toFixed(2))
        : 0,
      entrySource: entrySourceByBundle.get(node) ?? null,
      depth: combined.depthByNode[node] ?? 0,
      parents: combined.parentsByNode[node] ?? [],
      roots: owners,
      ownership,
      exclusiveRoot: ownership === 'exclusive' ? owners[0] : null,
      topSources: contributions.slice(0, 5),
    };
  });

  const sortedByBytes = [...nodesDetail].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  const topSourceContributors = [...sourceTotals.values()]
    .map(item => ({
      path: item.path,
      bytesInOutput: item.bytesInOutput,
      sourceBytes: item.sourceBytes,
      sharePct: combined.totalBytes > 0
        ? Number(((item.bytesInOutput / combined.totalBytes) * 100).toFixed(2))
        : 0,
      bundleCount: item.bundles.length,
      bundles: item.bundles.sort((a, b) => b.bytesInOutput - a.bytesInOutput || a.path.localeCompare(b.path)),
    }))
    .sort((a, b) => b.bytesInOutput - a.bytesInOutput || a.path.localeCompare(b.path));

  // Diagnostic simulation: remove each of the first 3 preload roots one by one (by slot index, never hardcoded hash)
  const preloadRemovalDiagnostics = preloads.slice(0, 3).map((removedPath, index) => {
    const remainingPreloads = preloads.filter((_, i) => i !== index);
    const remainingRoots = uniquePreserveOrder([...pageEntries, ...remainingPreloads]);
    const remainingClosure = collectStaticClosure(files, remainingRoots);
    const removedOnlyCount = combined.count - remainingClosure.count;
    const removedOnlyBytes = combined.totalBytes - remainingClosure.totalBytes;
    const stillReachableFromOthers = remainingClosure.nodes.includes(removedPath);
    const entrySource = entrySourceByBundle.get(removedPath) ?? null;
    return {
      slotIndex: index,
      removedPreload: removedPath,
      entrySource,
      removedSelfBytes: Number(files[removedPath]?.bytes ?? 0),
      remainingPreloads,
      remainingClosureCount: remainingClosure.count,
      remainingClosureBytes: remainingClosure.totalBytes,
      staticBytesDropped: removedOnlyBytes,
      staticFilesDropped: removedOnlyCount,
      stillReachableFromOthers,
      note: stillReachableFromOthers
        ? 'Still statically reachable from remaining roots; removing modulepreload only changes browser fetch scheduling, not static closure bytes.'
        : 'Drops exclusively reachable static closure bytes from t=0 preload; validate end-to-end latency before keeping.',
    };
  });

  const assets = classifyAssetBuckets({
    manifest,
    staticNodes: combined.nodes,
    distAssets,
    indexHtml,
  });

  const totalExclusiveBytes = rootsDetail.reduce((sum, item) => sum + item.exclusiveBytes, 0);

  return {
    schemaVersion: 1,
    metafileAvailable: hasMetafile,
    metafileSource: metafileSource ?? (hasMetafile ? 'provided' : 'missing'),
    summary: {
      entryRootCount: entryRoots.length,
      pageEntries,
      preloads,
      staticFileCount: combined.count,
      staticTotalBytes: combined.totalBytes,
      sharedFileCount: sharedNodes.length,
      sharedBytes,
      exclusiveBytesSum: totalExclusiveBytes,
      bytesConserved: sharedBytes + totalExclusiveBytes === combined.totalBytes,
      cycleCount: combined.cycles.length,
      missingTargetCount: combined.missingTargets.length,
      allManifestBundleCount: Object.keys(files).length,
      allManifestBundleBytes: Object.values(files).reduce((sum, item) => sum + Number(item?.bytes ?? 0), 0),
    },
    topBundles: sortedByBytes.slice(0, 5),
    topSources: topSourceContributors.slice(0, 10),
    roots: rootsDetail,
    sharedSet: {
      count: sharedNodes.length,
      bytes: sharedBytes,
      nodes: sharedNodes.map(path => ({
        path,
        bytes: Number(files[path]?.bytes ?? 0),
        roots: combined.rootsByNode[path] ?? [],
      })),
    },
    preloadRemovalDiagnostics,
    cycles: combined.cycles,
    missingTargets: combined.missingTargets,
    assets,
    nodes: sortedByBytes,
  };
}

function formatBytes(bytes) {
  if (bytes == null || !Number.isFinite(bytes)) return 'n/a';
  return `${bytes.toLocaleString('en-US')} B (${(bytes / 1024).toFixed(1)} KiB)`;
}

export function formatGraphReport(analysis, { format = 'text' } = {}) {
  if (format === 'json') {
    return JSON.stringify(analysis, null, 2);
  }
  const s = analysis.summary;
  const lines = [];
  lines.push('=== R20 Entry Static Dependency Graph ===');
  lines.push(
    `Entry roots (pageEntries ∪ preloads): ${s.entryRootCount} ` +
    `(pageEntries=${s.pageEntries.length}, preloads=${s.preloads.length})`,
  );
  lines.push(
    `Static closure (import-statement deduped): ${s.staticFileCount} files, ${formatBytes(s.staticTotalBytes)} ` +
    `[shared=${s.sharedFileCount} files / ${formatBytes(s.sharedBytes)}, exclusiveSum=${formatBytes(s.exclusiveBytesSum)}, conserved=${s.bytesConserved}]`,
  );
  lines.push(
    `All manifest bundles: ${s.allManifestBundleCount} files, ${formatBytes(s.allManifestBundleBytes)} | ` +
    `metafile=${analysis.metafileAvailable ? analysis.metafileSource : 'missing'} | cycles=${s.cycleCount}`,
  );

  lines.push('');
  lines.push('--- Top 5 Static Entry Bundles ---');
  analysis.topBundles.forEach((item, idx) => {
    const ownerTag = item.ownership === 'shared'
      ? `shared(${item.roots.length})`
      : `exclusive(${item.exclusiveRoot})`;
    const topSrc = item.topSources[0]
      ? ` | topSrc=${item.topSources[0].path} (${formatBytes(item.topSources[0].bytesInOutput)})`
      : '';
    lines.push(
      `${idx + 1}. ${item.path} — ${formatBytes(item.bytes)} (${item.sharePct}%) | ` +
      `parents=${item.parents.length} | ${ownerTag}${topSrc}`,
    );
  });

  if (analysis.topSources.length > 0) {
    lines.push('');
    lines.push('--- Top 5 Source Contributors (esbuild metafile bytesInOutput) ---');
    analysis.topSources.slice(0, 5).forEach((src, idx) => {
      lines.push(
        `${idx + 1}. ${src.path} — ${formatBytes(src.bytesInOutput)} (${src.sharePct}%, bundles=${src.bundleCount})`,
      );
    });
  }

  lines.push('');
  lines.push('--- Root Closures (Shared vs Exclusive) ---');
  for (const r of analysis.roots) {
    const label = r.entrySource ? `${r.root} (${r.entrySource})` : r.root;
    lines.push(
      `• [${r.roles.join(',')}] ${label}: self=${formatBytes(r.selfBytes)}, ` +
      `closure=${r.closureCount} files / ${formatBytes(r.closureBytes)}, ` +
      `exclusive=${r.exclusiveCount} files / ${formatBytes(r.exclusiveBytes)}, ` +
      `shared=${r.sharedWithOthersCount} files / ${formatBytes(r.sharedWithOthersBytes)}`,
    );
  }

  if (analysis.preloadRemovalDiagnostics.length > 0) {
    lines.push('');
    lines.push('--- Preload Slot Removal Diagnostics (Top 3 Slots, Static Estimate Only) ---');
    for (const diag of analysis.preloadRemovalDiagnostics) {
      const tag = diag.entrySource ? `${diag.removedPreload} (${diag.entrySource})` : diag.removedPreload;
      lines.push(
        `• drop preload[${diag.slotIndex}] ${tag}: remaining=${diag.remainingClosureCount} files / ` +
        `${formatBytes(diag.remainingClosureBytes)}, staticDropped=${diag.staticFilesDropped} files / ` +
        `${formatBytes(diag.staticBytesDropped)}, stillReachable=${diag.stillReachableFromOthers}`,
      );
    }
  }

  lines.push('');
  lines.push('--- Separate Non-Static / Asset Buckets ---');
  lines.push(
    `• Worker: ${analysis.assets.worker.entry ?? 'none'} — ` +
    `${analysis.assets.worker.count} files, ${formatBytes(analysis.assets.worker.bytes)}`,
  );
  lines.push(
    `• Dynamic modules: ${analysis.assets.dynamicModules.entryCount} dynamic targets, ` +
    `${analysis.assets.dynamicModules.deferredUniqueCount} deferred-only bundles (${formatBytes(analysis.assets.dynamicModules.deferredUniqueBytes)})`,
  );
  lines.push(
    `• Maps (data): preloaded=${analysis.assets.maps.preloadedCount} (${formatBytes(analysis.assets.maps.preloadedBytes)}), ` +
    `total=${analysis.assets.maps.totalCount} (${formatBytes(analysis.assets.maps.totalBytes)})`,
  );
  lines.push(
    `• Textures (assets/ui & textures): hero=${analysis.assets.textures.heroCount} (${formatBytes(analysis.assets.textures.heroBytes)}), ` +
    `total=${analysis.assets.textures.totalCount} (${formatBytes(analysis.assets.textures.totalBytes)})`,
  );

  return lines.join('\n');
}

async function scanDistAssets(distDir) {
  const sizes = new Map();
  async function walk(relFolder) {
    const absFolder = relFolder ? join(distDir, relFolder) : distDir;
    let entries;
    try {
      entries = await readdir(absFolder, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const relPath = relFolder ? `${relFolder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(relPath);
      } else if (entry.isFile()) {
        const info = await stat(join(distDir, relPath));
        sizes.set(relPath, info.size);
      }
    }
  }
  await walk('data');
  await walk('assets');
  return sizes;
}

async function loadMatchingMetafile({ distDir, manifestText, explicitMetafilePath }) {
  const manifestFingerprint = createHash('sha256').update(manifestText).digest('hex');
  const candidates = explicitMetafilePath
    ? [resolve(explicitMetafilePath)]
    : [
        resolve(distDir, '..', 'build', DEFAULT_METAFILE_FILENAME),
        resolve(process.cwd(), 'build', DEFAULT_METAFILE_FILENAME),
        resolve(dirname(distDir), DEFAULT_METAFILE_FILENAME),
      ];
  const seen = new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    let raw;
    try {
      raw = await readFile(candidate, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const parsed = JSON.parse(raw);
    if (parsed?.manifestFingerprint && parsed.manifestFingerprint !== manifestFingerprint) {
      continue;
    }
    return { metafile: parsed, metafileSource: candidate };
  }
  return { metafile: null, metafileSource: 'missing' };
}

export async function runEntryGraphCli(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      dist: { type: 'string', default: 'dist' },
      metafile: { type: 'string' },
      format: { type: 'string', default: 'text' },
      json: { type: 'boolean', default: false },
    },
  });
  const format = values.json ? 'json' : values.format;
  if (!['text', 'json'].includes(format)) {
    throw new Error(`Unsupported --format value: ${format} (expected text or json)`);
  }
  const distDir = resolve(process.cwd(), values.dist);
  const manifestPath = join(distDir, 'bundle-manifest.json');
  const manifestText = await readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestText);
  let indexHtml = null;
  try {
    indexHtml = await readFile(join(distDir, 'index.html'), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const [distAssets, metaLoaded] = await Promise.all([
    scanDistAssets(distDir),
    loadMatchingMetafile({
      distDir,
      manifestText,
      explicitMetafilePath: values.metafile ?? null,
    }),
  ]);
  const analysis = analyzeEntryGraph({
    manifest,
    metafile: metaLoaded.metafile,
    metafileSource: metaLoaded.metafileSource,
    distAssets,
    indexHtml,
  });
  const output = formatGraphReport(analysis, { format });
  process.stdout.write(output + '\n');
  return analysis;
}

const isMainModule = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  await runEntryGraphCli();
}
