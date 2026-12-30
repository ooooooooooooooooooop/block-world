import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, posix, relative, resolve } from 'node:path';
import { build } from 'esbuild';

const bundleDir = 'assets/bundles';
const workerSource = 'src/chunk-worker.mjs';
export const DEFAULT_METAFILE_FILENAME = 'bundle-metafile.json';
export const MAX_CRITICAL_MODULEPRELOADS = 20;
export const MIN_CRITICAL_MODULEPRELOAD_BYTES = 4 * 1024;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export const LAZY_BUNDLE_MODULES = Object.freeze([
  // 区域专精模块
  'wuyi',
  'juzizhou-fireworks',
  'old-street-vignettes',
  'ambient-city-life',
  'g4-water-micro-detail',
  'g4-city-life-micro',
  'g4-cinema-hud',
  'i18n-en',
  'wuyi-circulation-plan',
  'wuyi-indoor-retail',
  'scenic-compounds-data',
  // 非欢迎页 UI / 玩法模块
  'lan-panel',
  'economy-ui',
  'npc-dialogue',
  'social-emotes',
  'food-play',
  'changsha-building-interiors',
  'city-stories',
  'audio-guide-v2',
  'story-quests',
  'photo-scoring',
  'delivery-routes',
  'housing-catalog',
  'poi-visuals',
  // 既有按需工具模块
  'app-album',
  'app-character-creator',
  'app-guide',
  'app-map',
  'custom-postcard',
  'postcard-zip',
]);

export const EXPANSION_LAZY_BUNDLE_MODULES = Object.freeze([
  'transit-ride-bridge',
  'home-living-bridge',
  'intercity-rail-bridge',
  'precinct-life-bridge',
  'expansion-panels-ui',
]);

export const lazyBundleChunkPattern = new RegExp(
  `/chunk-(${LAZY_BUNDLE_MODULES.join('|')})-[^/]+\\.js$`,
);
export const expansionLazyBundleChunkPattern = new RegExp(
  `/chunk-(${EXPANSION_LAZY_BUNDLE_MODULES.join('|')})-[^/]+\\.js$`,
);

export function isLazyBundleChunk(path) {
  if (typeof path !== 'string') return false;
  return lazyBundleChunkPattern.test(path) || expansionLazyBundleChunkPattern.test(path);
}

// Runtime URLs are relative to the emitting module, including inside a Worker.
// All emitted chunks live at the same depth, independent of the deployment URL.
function runtimeUrls(out, worker) {
  return {
    name: 'public-runtime-urls',
    setup(build) {
      build.onLoad({ filter: /\.mjs$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8');
        if (!source.includes('import.meta.url')) return;
        const module = relative(out, path).replaceAll('\\', '/');
        const contents = source.replace(/new URL\((['"`])(\.{1,2}\/[^'"`]+)\1,\s*import\.meta\.url\)/g,
          (_, quote, specifier) => {
            let target = posix.join(posix.dirname(module), specifier);
            if (target === workerSource) target = worker;
            const url = posix.relative(bundleDir, target);
            return `new URL(${quote}${url.startsWith('.') ? url : './' + url}${quote}, import.meta.url)`;
          });
        return { contents, loader: 'js' };
      });
    },
  };
}

function normalizeMetaPath(path) {
  const norm = String(path ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  if (norm.startsWith('../')) {
    const nmIdx = norm.indexOf('/node_modules/');
    if (nmIdx >= 0) return norm.slice(nmIdx + 1);
  }
  return norm;
}

export function mergeBuildMetafiles(workerMetafile, pageMetafile) {
  const inputs = {};
  const outputs = {};
  for (const meta of [workerMetafile, pageMetafile]) {
    if (!meta || typeof meta !== 'object') continue;
    for (const [key, value] of Object.entries(meta.inputs ?? {})) {
      const norm = normalizeMetaPath(key);
      if (!Object.hasOwn(inputs, norm)) {
        inputs[norm] = {
          bytes: Number(value?.bytes ?? 0),
          imports: Array.isArray(value?.imports)
            ? value.imports.map(edge => ({ path: normalizeMetaPath(edge.path), kind: edge.kind }))
            : [],
        };
      }
    }
    for (const [key, value] of Object.entries(meta.outputs ?? {})) {
      const norm = normalizeMetaPath(key);
      const outputInputs = {};
      for (const [src, info] of Object.entries(value?.inputs ?? {})) {
        outputInputs[normalizeMetaPath(src)] = { bytesInOutput: Number(info?.bytesInOutput ?? 0) };
      }
      outputs[norm] = {
        bytes: Number(value?.bytes ?? 0),
        entryPoint: value?.entryPoint ? normalizeMetaPath(value.entryPoint) : undefined,
        imports: Array.isArray(value?.imports)
          ? value.imports.map(edge => ({
              path: normalizeMetaPath(edge.path),
              kind: edge.kind,
              external: Boolean(edge.external),
            }))
          : [],
        inputs: outputInputs,
      };
    }
  }
  const sortedInputs = Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b)));
  const sortedOutputs = Object.fromEntries(Object.entries(outputs).sort(([a], [b]) => a.localeCompare(b)));
  return { inputs: sortedInputs, outputs: sortedOutputs };
}

export function buildBundleMetaSummary({ manifest, metafile, manifestFingerprint = null }) {
  const merged = mergeBuildMetafiles(metafile, null);
  const outputs = {};
  for (const [outPath, meta] of Object.entries(merged.outputs)) {
    const contributions = Object.entries(meta.inputs ?? {})
      .map(([srcPath, info]) => ({
        path: srcPath,
        bytesInOutput: Number(info?.bytesInOutput ?? 0),
        sourceBytes: Number(merged.inputs[srcPath]?.bytes ?? 0),
      }))
      .sort((a, b) => b.bytesInOutput - a.bytesInOutput || a.path.localeCompare(b.path));
    outputs[outPath] = {
      bytes: meta.bytes,
      ...(meta.entryPoint ? { entryPoint: meta.entryPoint } : {}),
      imports: meta.imports.filter(edge => !edge.external).map(({ path, kind }) => ({ path, kind })),
      inputs: meta.inputs,
      contributions,
    };
  }
  return {
    schemaVersion: 1,
    manifestFingerprint,
    entries: manifest?.entries ?? {},
    pageEntries: manifest?.pageEntries ?? [],
    preloads: manifest?.preloads ?? [],
    worker: manifest?.worker ?? null,
    inputs: merged.inputs,
    outputs,
  };
}

export function selectCriticalPreloads({
  files,
  entries = {},
  pageEntries = [],
  maxCriticalPreloads = MAX_CRITICAL_MODULEPRELOADS,
  minCriticalPreloadBytes = MIN_CRITICAL_MODULEPRELOAD_BYTES,
  excludePreloadIndices = [],
  excludeEntrySources = [],
}) {
  const critical = new Set();
  function visit(path) {
    if (!path || critical.has(path) || !Object.hasOwn(files, path)) return;
    critical.add(path);
    for (const edge of files[path].imports ?? []) {
      if (edge.kind === 'import-statement') visit(edge.path);
    }
  }
  pageEntries.forEach(visit);
  if (entries['src/app.mjs']) visit(entries['src/app.mjs']);

  const candidates = [...critical].filter(
    path => !pageEntries.includes(path) && !isLazyBundleChunk('./' + path) && !isLazyBundleChunk(path),
  );
  const baselinePreloads = [];
  if (entries['src/app.mjs'] && candidates.includes(entries['src/app.mjs']) && maxCriticalPreloads > 0) {
    baselinePreloads.push(entries['src/app.mjs']);
  }
  const ranked = candidates
    .filter(path => !baselinePreloads.includes(path))
    .sort((a, b) => (files[b]?.bytes ?? 0) - (files[a]?.bytes ?? 0) || a.localeCompare(b));
  const minBytes = Number.isFinite(minCriticalPreloadBytes) && minCriticalPreloadBytes > 0
    ? minCriticalPreloadBytes
    : 0;
  for (const path of ranked) {
    if (baselinePreloads.length >= maxCriticalPreloads) break;
    if ((files[path]?.bytes ?? 0) < minBytes) continue;
    baselinePreloads.push(path);
  }
  if (!baselinePreloads.length && maxCriticalPreloads > 0) {
    for (const path of ranked) {
      if (baselinePreloads.length >= maxCriticalPreloads) break;
      baselinePreloads.push(path);
    }
  }
  if (!baselinePreloads.length) baselinePreloads.push(...pageEntries);
  if (entries['src/app.mjs'] && !baselinePreloads.includes(entries['src/app.mjs']) && maxCriticalPreloads > 0) {
    baselinePreloads.unshift(entries['src/app.mjs']);
    if (baselinePreloads.length > maxCriticalPreloads) baselinePreloads.length = maxCriticalPreloads;
  }

  const excludedIndexSet = new Set(
    (excludePreloadIndices ?? []).filter(index => Number.isInteger(index) && index >= 0),
  );
  const excludedEntryTargets = new Set(
    (excludeEntrySources ?? [])
      .map(src => entries[normalizeMetaPath(src)])
      .filter(Boolean),
  );
  const excluded = [];
  const preloads = [];
  baselinePreloads.forEach((path, index) => {
    if (excludedIndexSet.has(index) || excludedEntryTargets.has(path)) {
      excluded.push({ index, path });
    } else {
      preloads.push(path);
    }
  });

  return {
    preloads,
    baselinePreloads,
    excluded,
    critical: [...critical].sort(),
  };
}

export async function bundlePublic(out, config = {}) {
  const htmlPath = resolve(out, 'index.html');
  let html = await readFile(htmlPath, 'utf8');
  const stylesheetHref = 'href="./styles.css"';
  if (html.split(stylesheetHref).length !== 2) throw Error('Expected one index.html stylesheet injection point');
  const scripts = [...html.matchAll(/<script\b[^>]*\btype=["']module["'][^>]*>/gi)];
  const sources = scripts.map(([tag]) => {
    const src = /\bsrc=["']\.\/(src\/[\w/-]+\.mjs)["']/.exec(tag)?.[1];
    if (!src) throw Error('Expected a project-relative public module entry: ' + tag);
    return src;
  });
  if (!sources.length) throw Error('Missing public HTML module entry');
  const options = {
    absWorkingDir: out, outdir: bundleDir, bundle: true, splitting: true, format: 'esm',
    platform: 'browser', target: 'es2022', minify: true, charset: 'utf8', metafile: true,
    entryNames: '[name]-[hash]', chunkNames: 'chunk-[name]-[hash]',
    // These imports belong to the CLI-only loadCityPack export, removed by tree shaking.
    external: ['node:fs/promises', 'node:path'],
  };
  // Compile the independent Worker first so its content hash is an input to its callers.
  const workerBuild = await build({ ...options, entryPoints: [workerSource] });
  const worker = Object.keys(workerBuild.metafile.outputs).find(path =>
    workerBuild.metafile.outputs[path].entryPoint === workerSource);
  const entryPoints = new Set(sources);
  if ((await readdir(resolve(out, 'src'))).includes('home-menu.mjs')) entryPoints.add('src/home-menu.mjs');
  const pageBuild = await build({ ...options, entryPoints: [...entryPoints], plugins: [runtimeUrls(out, worker)] });
  const outputs = { ...workerBuild.metafile.outputs, ...pageBuild.metafile.outputs };
  const files = {}, entries = {};
  for (const [path, meta] of Object.entries(outputs).sort(([a], [b]) => a.localeCompare(b))) {
    const imports = meta.imports.map(edge => {
      if (edge.external || !Object.hasOwn(outputs, edge.path)) throw Error('Unresolved browser dependency: ' + edge.path);
      return { path: edge.path, kind: edge.kind };
    });
    files[path] = { bytes: meta.bytes, sha256: sha256(await readFile(resolve(out, path))), imports };
    if (meta.entryPoint?.startsWith('src/')) entries[meta.entryPoint] = path;
  }
  const maxCriticalPreloads = Number.isInteger(config.maxCriticalPreloads) && config.maxCriticalPreloads >= 0
    ? config.maxCriticalPreloads
    : MAX_CRITICAL_MODULEPRELOADS;
  const minCriticalPreloadBytes = Number.isFinite(config.minCriticalPreloadBytes) && config.minCriticalPreloadBytes >= 0
    ? config.minCriticalPreloadBytes
    : MIN_CRITICAL_MODULEPRELOAD_BYTES;
  const pageEntries = sources.map(src => entries[src]);
  const critical = new Set();
  function visit(path) {
    if (critical.has(path)) return;
    critical.add(path);
    for (const edge of files[path].imports) if (edge.kind === 'import-statement') visit(edge.path);
  }
  pageEntries.forEach(visit);
  if (entries['src/app.mjs']) visit(entries['src/app.mjs']);
  const { preloads } = selectCriticalPreloads({
    files,
    entries,
    pageEntries,
    maxCriticalPreloads,
    minCriticalPreloadBytes,
    excludePreloadIndices: config.excludePreloadIndices,
    excludeEntrySources: config.excludeEntrySources,
  });
  for (const [index, [tag]] of scripts.entries()) {
    html = html.replace(tag, tag.replace('./' + sources[index], './' + pageEntries[index]));
  }
  const cssHash = sha256(await readFile(resolve(out, 'styles.css'))).slice(0, 8);
  const preloadTags = preloads.map(path => `<link rel="modulepreload" href="./${path}">`).join('\n');
  html = html.replace(stylesheetHref, `href="./styles.css?v=${cssHash}"`)
    .replace(/<script type="importmap">[^<]*<\/script>/, '');
  const styleTag = `<link rel="stylesheet" href="./styles.css?v=${cssHash}">`;
  html = html.includes(styleTag)
    ? html.replace(styleTag, `${styleTag}\n${preloadTags}`)
    : html.replace('</head>', preloadTags + '\n</head>');
  const manifest = { schemaVersion: 1, cssHash, entries, pageEntries, preloads, worker, files };
  const json = JSON.stringify(manifest, null, 2);
  const fingerprint = sha256(json);
  const mergedMetafile = mergeBuildMetafiles(workerBuild.metafile, pageBuild.metafile);
  const metafileSummary = buildBundleMetaSummary({
    manifest,
    metafile: mergedMetafile,
    manifestFingerprint: fingerprint,
  });
  await writeFile(resolve(out, 'bundle-manifest.json'), json);
  await writeFile(htmlPath, html);
  const resolvedOut = resolve(out);
  const defaultMetafilePath = basename(dirname(resolvedOut)) === 'build'
    ? resolve(dirname(resolvedOut), DEFAULT_METAFILE_FILENAME)
    : null;
  const metafileTarget = typeof config.metafilePath === 'string' && config.metafilePath
    ? resolve(config.metafilePath)
    : (config.writeMetafile === false ? null : defaultMetafilePath);
  if (metafileTarget) {
    await mkdir(dirname(metafileTarget), { recursive: true });
    await writeFile(metafileTarget, JSON.stringify(metafileSummary, null, 2));
  }
  // Only the staged src copy is retired; the Three.js license stays in vendor/.
  await rm(resolve(out, 'src'), { recursive: true });
  return { manifest, cssHash, fingerprint, metafile: metafileSummary };
}
