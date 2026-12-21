import { createHash } from 'node:crypto';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { posix, relative, resolve } from 'node:path';
import { build } from 'esbuild';

const bundleDir = 'assets/bundles';
const workerSource = 'src/chunk-worker.mjs';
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

export async function bundlePublic(out) {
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
  const MAX_CRITICAL_MODULEPRELOADS = 3;
  const pageEntries = sources.map(src => entries[src]);
  const critical = new Set();
  function visit(path) {
    if (critical.has(path)) return;
    critical.add(path);
    for (const edge of files[path].imports) if (edge.kind === 'import-statement') visit(edge.path);
  }
  pageEntries.forEach(visit);
  if (entries['src/app.mjs']) visit(entries['src/app.mjs']);
  const candidates = [...critical].filter(path => !pageEntries.includes(path) && !isLazyBundleChunk('./' + path) && !isLazyBundleChunk(path));
  const preloads = [];
  if (entries['src/app.mjs'] && candidates.includes(entries['src/app.mjs'])) {
    preloads.push(entries['src/app.mjs']);
  }
  const ranked = candidates
    .filter(path => !preloads.includes(path))
    .sort((a, b) => (files[b]?.bytes ?? 0) - (files[a]?.bytes ?? 0));
  for (const path of ranked) {
    if (preloads.length >= MAX_CRITICAL_MODULEPRELOADS) break;
    preloads.push(path);
  }
  // An independent menu may have no static dependencies. Preload its own entry and core app bundle so they download in parallel.
  if (!preloads.length) preloads.push(...pageEntries);
  if (entries['src/app.mjs'] && !preloads.includes(entries['src/app.mjs'])) {
    preloads.unshift(entries['src/app.mjs']);
    if (preloads.length > MAX_CRITICAL_MODULEPRELOADS) preloads.length = MAX_CRITICAL_MODULEPRELOADS;
  }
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
  await writeFile(resolve(out, 'bundle-manifest.json'), json);
  await writeFile(htmlPath, html);
  // Only the staged src copy is retired; the Three.js license stays in vendor/.
  await rm(resolve(out, 'src'), { recursive: true });
  return { manifest, cssHash, fingerprint: sha256(json) };
}
