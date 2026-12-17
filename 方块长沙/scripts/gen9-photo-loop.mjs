import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withFishingBrowser } from '../tests/browser-fishing.mjs';
import { eraScorecard, imageMetrics, metricResolution, resizeMetricImage } from './lib/image-metrics.mjs';
import {
  ART_BENCH_QUALITY_TIERS,
  summarizeGpuSamples,
  summarizeMemoryEvidence,
} from './art-bench.mjs';

export { summarizeMemoryEvidence };

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, '../..');

export const GEN9_STILL_VIEWPORT = Object.freeze({ width: 2560, height: 1440 });
export const GEN9_LOOP_DEFAULTS = Object.freeze({
  fps: 30,
  durationSec: 5.5,
  frames: 165,
  width: 1920,
  height: 1080,
  fileName: 'gen9-loop-5.5s.mp4',
  codec: 'libx264',
  pixelFormat: 'yuv420p',
});

export const GEN9_SHOT_IDS = Object.freeze(['H1', 'H2', 'R1', 'R2', 'R3', 'R4']);

const shotDef = (id, name, landing, eye, target, fov, hour, weather = 'clear', ticks = 12, swayMeters = 1.2) =>
  Object.freeze({
    id,
    name,
    landing: Object.freeze([...landing]),
    eye: Object.freeze([...eye]),
    target: Object.freeze([...target]),
    fov,
    hour,
    weather,
    ticks,
    swayMeters,
  });

export const GEN9_SHOTS = Object.freeze({
  H1: shotDef('H1', 'river-aerial', [-4268, 105], [-4515, 261, -65], [-4240, 40, 85], 63, 8.5, 'clear', 12, 6.0),
  H2: shotDef('H2', 'wuyi-midnight', [-2863.980269607032, 124.30498019312871], [-2887, 95, 166], [-2925, 65, 84], 65, 0, 'rain', 180, 2.4),
  R1: shotDef('R1', 'river', [-3630, 1330], [-4084.95, 43.58153533935547, 1390.696], [-3684.95, 40.58153533935547, 1240.696], 42, 8.5, 'clear', 12, 3.0),
  R2: shotDef('R2', 'yuelu', [-6266.58, 1799.75], [-6327.486, 82.48946592695178, 1809.196], [-6357.486, 75.48946592695178, 1789.196], 58, 13, 'clear', 12, 1.8),
  R3: shotDef('R3', 'street', [-3321.514, -347.529], [-3316.014, 47.53106015624999, -357.529], [-3321.514, 47.131060156249994, -342.529], 62, 15.5, 'clear', 12, 0.8),
  R4: shotDef('R4', 'pozi-rain', [-3082.729, 727.908], [-3083.729, 53.957045781249995, 721.908], [-3081.479, 53.25704578124999, 729.908], 64, 19.25, 'rain', 90, 0.7),
});

export const GEN9_MASKS = Object.freeze({
  H1: { lit: [0.534, 0.025, 0.547, 0.054], shade: [0.506, 0.023, 0.516, 0.054], flat: [0.534, 0.025, 0.547, 0.054] },
  H2: { lit: [0.401, 0.24, 0.445, 0.39], shade: [0.516, 0.24, 0.560, 0.39], flat: [0.42, 0.77, 0.47, 0.80], neon: [0.395, 0.08, 0.708, 0.46] },
  R1: { lit: [0.129, 0.20, 0.143, 0.40], shade: [0.179, 0.12, 0.195, 0.38], flat: [0.125, 0.19, 0.141, 0.41] },
  R2: { lit: [0.539, 0.50, 0.554, 0.55], shade: [0.305, 0.52, 0.325, 0.56], flat: [0.04, 0.52, 0.11, 0.59] },
  R3: { lit: [0.018, 0.46, 0.12, 0.51], shade: [0.34, 0.46, 0.40, 0.51], flat: [0.14, 0.77, 0.34, 0.85] },
  R4: { lit: [0.72, 0.24, 0.77, 0.29], shade: [0.51, 0.25, 0.54, 0.30], flat: [0.16, 0.70, 0.30, 0.76], neon: [0.64, 0.34, 0.80, 0.40] },
});

const GEN9_VALUE_OPTIONS = Object.freeze([
  '--out',
  '--art-profile',
  '--quality',
  '--shots',
  '--loop-shot',
  '--fps',
  '--duration',
  '--still-width',
  '--still-height',
  '--loop-width',
  '--loop-height',
]);
const GEN9_BOOL_OPTIONS = Object.freeze(['--skip-loop', '--keep-frames']);

const METRIC_KEYS = ['edgeDensity', 'meanSaturation', 'oversaturatedGreenRatio', 'darkToneRatio', 'midToneRatio'];
const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|software|microsoft basic render/i;

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const metricProfile = (id) => (GEN9_SHOTS[id].hour >= 17.5 || GEN9_SHOTS[id].hour < 5.5 ? 'night' : 'day');

function normalizeForPlatform(p) {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function isInsideDir(candidate, root) {
  const rel = relative(normalizeForPlatform(root), normalizeForPlatform(candidate));
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}

async function resolveThroughExistingAncestor(targetPath) {
  let current = resolve(targetPath);
  const tail = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    tail.unshift(relative(parent, current));
    current = parent;
  }
  const realBase = existsSync(current) ? await realpath(current) : current;
  return tail.length ? join(realBase, ...tail) : realBase;
}

export async function assertExternalOutputDir(dir, { repoRoot = DEFAULT_REPO_ROOT, ensureDir = false } = {}) {
  assert.ok(typeof dir === 'string' && dir.trim().length > 0, 'Output directory must be a non-empty path');
  const resolvedRepo = existsSync(repoRoot) ? await realpath(repoRoot) : resolve(repoRoot);
  const resolvedTarget = resolve(dir);
  assert.ok(!isInsideDir(resolvedTarget, resolvedRepo), `Output directory must be outside repository: ${resolvedTarget}`);
  const realCandidate = await resolveThroughExistingAncestor(resolvedTarget);
  assert.ok(!isInsideDir(realCandidate, resolvedRepo), `Resolved output directory must be outside repository: ${realCandidate}`);
  if (ensureDir) {
    await mkdir(resolvedTarget, { recursive: true });
    const createdReal = await realpath(resolvedTarget);
    assert.ok(!isInsideDir(createdReal, resolvedRepo), `Created output directory must be outside repository: ${createdReal}`);
    return createdReal;
  }
  return resolvedTarget;
}

export function assertHardwareRenderer(gpuName) {
  assert.ok(typeof gpuName === 'string' && gpuName.trim().length > 0, 'WebGL2 unmasked renderer string is empty');
  assert.ok(!SOFTWARE_RENDERER_RE.test(gpuName), `Software renderer forbidden (requires native GPU): ${gpuName}`);
  return gpuName;
}

function parsePositiveInt(raw, label) {
  const num = Number(raw);
  assert.ok(Number.isInteger(num) && num > 0, `Invalid positive integer for ${label}: ${raw}`);
  return num;
}

function parsePositiveNumber(raw, label) {
  const num = Number(raw);
  assert.ok(Number.isFinite(num) && num > 0, `Invalid positive number for ${label}: ${raw}`);
  return num;
}

export function parseGen9Args(args = process.argv.slice(2), env = process.env) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    assert.ok(arg.startsWith('--'), `Unexpected positional argument: ${arg}`);
    const eqIndex = arg.indexOf('=');
    const key = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
    const inline = eqIndex === -1 ? undefined : arg.slice(eqIndex + 1);
    if (GEN9_BOOL_OPTIONS.includes(key)) {
      assert.ok(inline === undefined, `Boolean flag ${key} does not take a value`);
      flags[key] = true;
      continue;
    }
    assert.ok(GEN9_VALUE_OPTIONS.includes(key), `Unknown option ${key}`);
    const value = inline ?? args[++i];
    assert.ok(value !== undefined && value !== '' && !value.startsWith('--'), `Missing value for ${key}`);
    flags[key] = value;
  }

  const quality = flags['--quality'] ?? 'ultra';
  assert.ok(ART_BENCH_QUALITY_TIERS.includes(quality), `Invalid quality tier: ${quality}`);

  const artProfile = flags['--art-profile'] ?? 'next-gen4-preview';
  assert.ok(typeof artProfile === 'string' && artProfile.trim().length > 0, 'Invalid art profile');

  const rawShots = flags['--shots'] ?? GEN9_SHOT_IDS.join(',');
  const shotIds = rawShots.split(',').map((s) => s.trim()).filter(Boolean);
  assert.ok(shotIds.length > 0, 'At least one shot must be selected');
  assert.ok(shotIds.every((id) => Object.hasOwn(GEN9_SHOTS, id)), `Unknown shot in --shots: ${rawShots}`);
  assert.equal(new Set(shotIds).size, shotIds.length, `Duplicate shot in --shots: ${rawShots}`);

  const loopShot = flags['--loop-shot'] ?? 'H2';
  assert.ok(Object.hasOwn(GEN9_SHOTS, loopShot), `Unknown --loop-shot: ${loopShot}`);

  const fps = flags['--fps'] ? parsePositiveInt(flags['--fps'], '--fps') : GEN9_LOOP_DEFAULTS.fps;
  const durationSec = flags['--duration'] ? parsePositiveNumber(flags['--duration'], '--duration') : GEN9_LOOP_DEFAULTS.durationSec;
  const loopFrames = Math.round(fps * durationSec);
  assert.ok(loopFrames >= 1, 'Computed loop frame count must be >= 1');

  const stillWidth = flags['--still-width'] ? parsePositiveInt(flags['--still-width'], '--still-width') : GEN9_STILL_VIEWPORT.width;
  const stillHeight = flags['--still-height'] ? parsePositiveInt(flags['--still-height'], '--still-height') : GEN9_STILL_VIEWPORT.height;
  const loopWidth = flags['--loop-width'] ? parsePositiveInt(flags['--loop-width'], '--loop-width') : GEN9_LOOP_DEFAULTS.width;
  const loopHeight = flags['--loop-height'] ? parsePositiveInt(flags['--loop-height'], '--loop-height') : GEN9_LOOP_DEFAULTS.height;

  const defaultOut = env.GEN9_PHOTO_OUT || join(tmpdir(), 'block-changsha-gen9-photo-loop');
  const outDir = flags['--out'] ?? defaultOut;

  return {
    outDir,
    artProfile,
    quality,
    shotIds,
    loopShot,
    fps,
    durationSec,
    loopFrames,
    stillViewport: { width: stillWidth, height: stillHeight },
    loopViewport: { width: loopWidth, height: loopHeight },
    skipLoop: Boolean(flags['--skip-loop']),
    keepFrames: Boolean(flags['--keep-frames']),
  };
}

export function buildFfmpegLoopArgs({
  framesPattern,
  outputPath,
  fps = GEN9_LOOP_DEFAULTS.fps,
  durationSec = GEN9_LOOP_DEFAULTS.durationSec,
  frames,
} = {}) {
  assert.ok(typeof framesPattern === 'string' && framesPattern.length > 0, 'framesPattern is required');
  assert.ok(typeof outputPath === 'string' && outputPath.length > 0, 'outputPath is required');
  const totalFrames = frames ?? Math.round(fps * durationSec);
  assert.ok(Number.isInteger(totalFrames) && totalFrames > 0, 'totalFrames must be a positive integer');
  return [
    '-hide_banner',
    '-loglevel', 'error',
    '-y',
    '-framerate', String(fps),
    '-i', framesPattern,
    '-frames:v', String(totalFrames),
    '-an',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-profile:v', 'high',
    '-crf', '18',
    '-movflags', '+faststart',
    '-color_range', 'tv',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    outputPath,
  ];
}

export function buildShotScorecard({
  metrics,
  webglError,
  pointLights,
  gpuP50Ms,
  gpuP95Ms,
  memory,
}) {
  const webglErrorZero = webglError === 0;
  const pointLightsWithinBudget = Number.isFinite(pointLights) && pointLights <= 4;
  const eraGrade = metrics?.eraScorecard?.eraGrade ?? null;
  const clippingFlag = Boolean(metrics?.clipping?.flag);
  return {
    m2: metrics?.eraScorecard ?? null,
    g4: {
      webglErrorZero,
      pointLightsWithinBudget,
      clippingClean: !clippingFlag,
      gpuP50Ms: gpuP50Ms ?? null,
      gpuP95Ms: gpuP95Ms ?? null,
      pipelineBytes: memory?.pipelineBytes ?? null,
      g4AllocatedBytes: memory?.g4AllocatedBytes ?? {
        gi: null,
        volumetric: null,
        taa: null,
        cloudShadows: null,
        waterMicro: null,
        cityLife: null,
        total: null,
        measured: false,
      },
      g4BytesMeasured: memory?.g4BytesMeasured ?? Boolean(memory?.g4AllocatedBytes?.measured),
      totalPipelineBytes: memory?.totalPipelineBytes ?? null,
      totalPipelineBytesStatus: memory?.totalPipelineBytesStatus ?? (memory?.measured ? 'measured' : 'incomplete'),
      memoryMeasured: Boolean(memory?.measured),
      passed: webglErrorZero && pointLightsWithinBudget,
    },
    eraGrade,
  };
}

export function buildGen9Manifest({
  head,
  browser,
  config,
  shots,
  loop = null,
}) {
  const allWebglErrorZero = shots.every((s) => s.webglError === 0) && (!loop || loop.webglError === 0);
  const p50Values = shots.map((s) => s.gpuP50Ms).filter(Number.isFinite);
  const p95Values = shots.map((s) => s.gpuP95Ms).filter(Number.isFinite);
  const totalBytesValues = shots.map((s) => s.totalPipelineBytes).filter(Number.isFinite);
  const g4TotalValues = shots.map((s) => s.g4AllocatedBytes?.total).filter(Number.isFinite);
  return {
    schemaVersion: 'gen9-photo-loop-v1',
    head,
    browser,
    seed: 6251,
    nativeGpu: true,
    quality: config.quality,
    artProfile: config.artProfile,
    stillViewport: config.stillViewport,
    loopConfig: {
      shotId: config.loopShot,
      fps: config.fps,
      durationSec: config.durationSec,
      frames: config.loopFrames,
      viewport: config.loopViewport,
      fileName: GEN9_LOOP_DEFAULTS.fileName,
      codec: GEN9_LOOP_DEFAULTS.codec,
      pixelFormat: GEN9_LOOP_DEFAULTS.pixelFormat,
    },
    shots,
    loop,
    summary: {
      shotCount: shots.length,
      allWebglErrorZero,
      maxGpuP50Ms: p50Values.length ? Math.max(...p50Values) : null,
      maxGpuP95Ms: p95Values.length ? Math.max(...p95Values) : null,
      maxTotalPipelineBytes: totalBytesValues.length ? Math.max(...totalBytesValues) : null,
      maxG4AllocatedBytes: g4TotalValues.length ? Math.max(...g4TotalValues) : null,
      allMemoryMeasured: shots.every((s) => s.memory?.measured === true),
      allG4BytesMeasured: shots.every((s) => s.g4AllocatedBytes?.measured === true),
      eraGrades: Object.fromEntries(shots.map((s) => [s.id, s.scorecard?.eraGrade ?? null])),
    },
  };
}

async function resolveFfmpegPath() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  const mod = await import('ffmpeg-static');
  const bin = mod.default;
  assert.ok(typeof bin === 'string' && bin.length > 0, 'ffmpeg-static binary path unavailable');
  return bin;
}

async function decodeImageInPage(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function benchmarkReportInPage(frame, regions, profile, resolution, keys) {
  const native = window.benchMetric(frame, regions);
  const normalized = frame.width === resolution.width && frame.height === resolution.height
    ? native
    : window.benchMetric(window.benchResize(frame, resolution));
  const metrics = Object.fromEntries(keys.map((key) => [key, normalized[key]]));
  return { ...native, ...metrics, metricResolution: resolution, eraScorecard: window.benchScorecard(metrics, profile) };
}

const METRIC_SCRIPT = [
  `window.benchMetric = ${imageMetrics};`,
  `window.benchResize = ${resizeMetricImage};`,
  `window.benchScorecard = ${eraScorecard};`,
  `window.benchDecode = ${decodeImageInPage};`,
  `window.benchReport = ${benchmarkReportInPage};`,
].join('\n');

async function prepareCapturePage(browser, url, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (/Shader Error|VALIDATE_STATUS false|Chunk build failed|CONTEXT_LOST|GL_INVALID/.test(msg.text())) {
      errors.push(msg.text());
    }
  });
  await page.addInitScript({ content: METRIC_SCRIPT });
  await page.addInitScript(() => {
    let seed = 6251;
    Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  });
  await page.route('**/src/world.mjs', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const marker = 'function renderOutdoor(){';
    assert.equal(source.split(marker).length, 2, 'Missing or ambiguous renderOutdoor hook');
    const body = source.replace(
      marker,
      marker + 'globalThis.__gen9Refs={camera,scene,renderer};globalThis.__gen9RenderOutdoor=renderOutdoor;',
    );
    await route.fulfill({ response, body });
  });
  await page.route('**/src/app.mjs', async (route) => {
    const response = await route.fetch();
    let body = await response.text();
    for (const [from, to] of [
      ['manualSimulation=false;', 'manualSimulation=true;'],
      ['frameScheduler,useWorker:', 'frameScheduler:undefined,useWorker:'],
      ['if(!document.hidden && !routePanel &&', 'if(!window.benchManual && !document.hidden && !routePanel &&'],
    ]) {
      assert.equal(body.split(from).length, 2, 'Missing or ambiguous capture hook: ' + from);
      body = body.replace(from, to);
    }
    await route.fulfill({ response, body });
  });

  await page.goto(new URL('?debug=1', url).href, { waitUntil: 'domcontentloaded' });
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({ timeout: 120_000 });
  for (const selector of ['#start-button', '#character-next']) await page.locator(selector).click();
  await page.locator('#character-nickname').fill('Gen9Photo');
  await page.locator('#character-confirm').click();
  await page.locator('#topbar').waitFor();

  // Hide all DOM HUD overlays for clean HUD-free photography.
  await page.addStyleTag({
    content: 'body.gen9-hud-hidden > :not(#world) { display: none !important; visibility: hidden !important; }',
  });
  await page.evaluate(() => document.body.classList.add('gen9-hud-hidden'));
  return { page, errors };
}

async function captureStillShot(browser, url, shot, config) {
  const { page, errors } = await prepareCapturePage(browser, url, config.stillViewport);
  try {
    const result = await page.evaluate(async (cfg) => {
      const app = window.__game;
      const w = app.world;
      const canvas = document.querySelector('#world');
      const gl = canvas.getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      if (!info) throw Error('WebGL2 hardware renderer info unavailable; context lost=' + gl?.isContextLost());
      const gpu = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
      if (!gpu || /swiftshader|llvmpipe|software|microsoft basic render/i.test(gpu)) {
        throw Error('Hardware WebGL renderer required (SwiftShader/llvmpipe forbidden): ' + gpu);
      }

      await document.fonts.ready;
      window.benchManual = true;
      app.setManualSimulation(true);

      const qualityTier = cfg.quality || 'ultra';
      const qualityOptions = { selectiveBloomEnabled: true, toneMapping: 'agx', lutEnabled: true };
      let artProfileStatus = { requested: cfg.artProfile, applied: false, method: null, active: null };
      if (cfg.artProfile) {
        if (typeof w.setArtProfile === 'function') {
          w.setQuality(qualityTier, qualityOptions);
          w.setArtProfile(cfg.artProfile, { qualityTier });
          artProfileStatus = { requested: cfg.artProfile, applied: true, method: 'world.setArtProfile', active: cfg.artProfile };
        } else if (typeof w.debug?.artLayerHost?.setProfile === 'function') {
          w.debug.artLayerHost.setProfile(cfg.artProfile, { qualityTier });
          w.setQuality(qualityTier, qualityOptions);
          artProfileStatus = {
            requested: cfg.artProfile,
            applied: true,
            method: 'debug.artLayerHost.setProfile',
            active: w.debug.artLayerHost.getProfile?.()?.id ?? cfg.artProfile,
          };
        } else {
          w.setQuality(qualityTier, qualityOptions);
          artProfileStatus = { requested: cfg.artProfile, applied: false, method: 'unavailable', active: null };
        }
      } else {
        w.setQuality(qualityTier, qualityOptions);
      }
      w.resize();

      const [lx, lz] = cfg.shot.landing;
      if (!(await w.restore({ x: lx, z: lz }))) throw Error('Unsafe landing ' + cfg.shot.name);
      w.setCameraMode('first');
      w.setWeather(cfg.shot.weather);
      app.setTestTime(cfg.shot.hour);
      for (let i = 0; i < 600; i++) {
        w.pumpStreaming(16);
        if (i >= 12 && w.hasBuiltNeighborhood()) break;
        await new Promise(requestAnimationFrame);
      }
      if (!w.hasBuiltNeighborhood()) throw Error('Incomplete neighborhood ' + cfg.shot.name);
      for (let i = 0; i < cfg.shot.ticks; i++) w.update(1 / 30, {}, false);
      w.render();

      const { camera, scene, renderer } = globalThis.__gen9Refs;
      const pose = w.getSceneEvidence().cameraPose;
      const ox = pose.x - camera.position.x;
      const oz = pose.z - camera.position.z;
      const [ex, ey, ez] = cfg.shot.eye;
      const [tx, ty, tz] = cfg.shot.target;
      camera.position.set(ex - ox, ey, ez - oz);
      camera.fov = cfg.shot.fov;
      camera.updateProjectionMatrix();
      camera.lookAt(tx - ox, ty, tz - oz);
      camera.updateMatrixWorld(true);

      // Prime reflections & temporal history before readback.
      w.render();
      w.render();

      let pointLights = 0;
      scene.traverse((o) => { if (o.isPointLight) pointLights++; });
      if (pointLights > 4) throw Error('PointLight budget exceeded: ' + pointLights);

      const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const singleQuery = timer && gl.createQuery();
      renderer.info.autoReset = false;
      renderer.info.reset();
      if (singleQuery) gl.beginQuery(timer.TIME_ELAPSED_EXT, singleQuery);
      w.render();
      if (singleQuery) gl.endQuery(timer.TIME_ELAPSED_EXT);
      const { calls, triangles } = renderer.info.render;
      const png = canvas.toDataURL('image/png').split(',')[1];

      let gpuMs = null;
      if (singleQuery) {
        for (let i = 0; i < 100 && !gl.getQueryParameter(singleQuery, gl.QUERY_RESULT_AVAILABLE); i++) {
          await new Promise(requestAnimationFrame);
        }
        if (gl.getQueryParameter(singleQuery, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(timer.GPU_DISJOINT_EXT)) {
          gpuMs = gl.getQueryParameter(singleQuery, gl.QUERY_RESULT) / 1e6;
        }
        gl.deleteQuery(singleQuery);
      }

      const gpuSamples = [];
      if (timer && globalThis.__gen9RenderOutdoor) {
        const queries = [];
        for (let i = 0; i < 32; i++) {
          const q = gl.createQuery();
          gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
          globalThis.__gen9RenderOutdoor();
          gl.endQuery(timer.TIME_ELAPSED_EXT);
          queries.push(q);
        }
        gl.flush();
        const last = queries.at(-1);
        for (let wait = 0; wait < 120 && !gl.getQueryParameter(last, gl.QUERY_RESULT_AVAILABLE); wait++) {
          await new Promise(requestAnimationFrame);
        }
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
          for (const q of queries.slice(12)) {
            if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
              gpuSamples.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
            }
          }
        }
        for (const q of queries) gl.deleteQuery(q);
      }

      const sceneEvidence = w.getSceneEvidence();
      const pipeline = sceneEvidence.colourPipeline?.pipeline ?? null;
      const g4Evidence =
        pipeline?.g4AllocatedBytes
        ?? pipeline?.g4
        ?? sceneEvidence.g4AllocatedBytes
        ?? sceneEvidence.g4
        ?? w.debug?.artLayerHost?.getEvidence?.()?.g4AllocatedBytes
        ?? w.debug?.artLayerHost?.getEvidence?.()?.g4
        ?? null;
      const rendererMemory = {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      };
      if (gl.isContextLost()) throw Error('WebGL context lost');
      const webglError = gl.getError();
      if (webglError !== gl.NO_ERROR) throw Error('WebGL error ' + webglError);

      return {
        gpu,
        png,
        width: canvas.width,
        height: canvas.height,
        calls,
        triangles,
        pointLights,
        gpuMs,
        gpuSamples,
        pipeline,
        g4Evidence,
        rendererMemory,
        webglError,
        artProfile: artProfileStatus,
        quality: qualityTier,
      };
    }, { shot, quality: config.quality, artProfile: config.artProfile });

    assertHardwareRenderer(result.gpu);
    assert.deepEqual(errors, []);
    assert.equal(result.width, config.stillViewport.width);
    assert.equal(result.height, config.stillViewport.height);
    assert.equal(result.webglError, 0);

    const metrics = await page.evaluate(async ({ png, regions, profile, resolution, keys }) => {
      const frame = await window.benchDecode('data:image/png;base64,' + png);
      return window.benchReport(frame, regions, profile, resolution, keys);
    }, {
      png: result.png,
      regions: GEN9_MASKS[shot.id],
      profile: metricProfile(shot.id),
      resolution: metricResolution,
      keys: METRIC_KEYS,
    });

    const bytes = Buffer.from(result.png, 'base64');
    const gpuSummary = summarizeGpuSamples(result.gpuSamples.length ? result.gpuSamples : (result.gpuMs !== null ? [result.gpuMs] : []));
    const memory = summarizeMemoryEvidence({
      pipelineEvidence: result.pipeline,
      g4Evidence: result.g4Evidence,
      rendererMemory: result.rendererMemory,
    });
    const scorecard = buildShotScorecard({
      metrics,
      webglError: result.webglError,
      pointLights: result.pointLights,
      gpuP50Ms: gpuSummary.gpuP50Ms,
      gpuP95Ms: gpuSummary.gpuP95Ms,
      memory,
    });

    return {
      bytes,
      meta: {
        ...shot,
        file: `${shot.id}.png`,
        hudHidden: true,
        width: result.width,
        height: result.height,
        gpu: result.gpu,
        quality: result.quality,
        artProfile: result.artProfile,
        calls: result.calls,
        triangles: result.triangles,
        pointLights: result.pointLights,
        webglError: result.webglError,
        gpuMs: result.gpuMs,
        gpuP50Ms: gpuSummary.gpuP50Ms,
        gpuP95Ms: gpuSummary.gpuP95Ms,
        gpuSamples: result.gpuSamples,
        pipelineBytes: memory.pipelineBytes,
        g4AllocatedBytes: memory.g4AllocatedBytes,
        g4BytesMeasured: memory.g4BytesMeasured,
        totalPipelineBytes: memory.totalPipelineBytes,
        totalPipelineBytesStatus: memory.totalPipelineBytesStatus,
        rendererMemory: memory.rendererMemory,
        memory,
        metrics,
        scorecard,
        sha256: digest(bytes),
      },
    };
  } finally {
    await page.close();
  }
}

export async function withLoopFramesDir(outDir, { keepFrames = false } = {}, fn) {
  const framesDir = await mkdtemp(join(outDir, '.gen9-frames-'));
  try {
    return await fn(framesDir);
  } finally {
    if (!keepFrames) {
      await rm(framesDir, { recursive: true, force: true });
    }
  }
}

async function recordLoopVideo(browser, url, shot, config, outDir) {
  return withLoopFramesDir(outDir, { keepFrames: config.keepFrames }, async (framesDir) => {
    const { page, errors } = await prepareCapturePage(browser, url, config.loopViewport);
    try {
    const setup = await page.evaluate(async (cfg) => {
      const app = window.__game;
      const w = app.world;
      const canvas = document.querySelector('#world');
      const gl = canvas.getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      if (!info) throw Error('WebGL2 hardware renderer info unavailable');
      const gpu = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
      if (!gpu || /swiftshader|llvmpipe|software|microsoft basic render/i.test(gpu)) {
        throw Error('Hardware WebGL renderer required for loop recording: ' + gpu);
      }

      window.benchManual = true;
      app.setManualSimulation(true);
      const qualityTier = cfg.quality || 'ultra';
      const qualityOptions = { selectiveBloomEnabled: true, toneMapping: 'agx', lutEnabled: true };
      if (cfg.artProfile) {
        if (typeof w.setArtProfile === 'function') {
          w.setQuality(qualityTier, qualityOptions);
          w.setArtProfile(cfg.artProfile, { qualityTier });
        } else if (typeof w.debug?.artLayerHost?.setProfile === 'function') {
          w.debug.artLayerHost.setProfile(cfg.artProfile, { qualityTier });
          w.setQuality(qualityTier, qualityOptions);
        } else {
          w.setQuality(qualityTier, qualityOptions);
        }
      } else {
        w.setQuality(qualityTier, qualityOptions);
      }
      w.resize();

      const [lx, lz] = cfg.shot.landing;
      if (!(await w.restore({ x: lx, z: lz }))) throw Error('Unsafe landing for loop ' + cfg.shot.name);
      w.setCameraMode('first');
      w.setWeather(cfg.shot.weather);
      app.setTestTime(cfg.shot.hour);
      for (let i = 0; i < 600; i++) {
        w.pumpStreaming(16);
        if (i >= 12 && w.hasBuiltNeighborhood()) break;
        await new Promise(requestAnimationFrame);
      }
      if (!w.hasBuiltNeighborhood()) throw Error('Incomplete neighborhood for loop ' + cfg.shot.name);
      for (let i = 0; i < cfg.shot.ticks; i++) w.update(1 / 30, {}, false);
      w.render();

      const { camera } = globalThis.__gen9Refs;
      const pose = w.getSceneEvidence().cameraPose;
      const ox = pose.x - camera.position.x;
      const oz = pose.z - camera.position.z;
      const vx = cfg.shot.target[0] - cfg.shot.eye[0];
      const vz = cfg.shot.target[2] - cfg.shot.eye[2];
      const horiz = Math.hypot(vx, vz) || 1;
      globalThis.__gen9LoopRig = {
        ox,
        oz,
        eye: cfg.shot.eye,
        target: cfg.shot.target,
        fov: cfg.shot.fov,
        swayMeters: cfg.shot.swayMeters,
        sideX: -vz / horiz,
        sideZ: vx / horiz,
      };
      return { gpu, width: canvas.width, height: canvas.height };
    }, { shot, quality: config.quality, artProfile: config.artProfile });

    assertHardwareRenderer(setup.gpu);
    assert.equal(setup.width, config.loopViewport.width);
    assert.equal(setup.height, config.loopViewport.height);

    for (let i = 0; i < config.loopFrames; i++) {
      const jpgBase64 = await page.evaluate(({ index, total, fps }) => {
        const w = window.__game.world;
        const { camera } = globalThis.__gen9Refs;
        const rig = globalThis.__gen9LoopRig;
        const phase = (2 * Math.PI * index) / total;
        const sway = Math.sin(phase) * rig.swayMeters;
        w.update(1 / fps, {}, false);
        camera.position.set(
          rig.eye[0] - rig.ox + rig.sideX * sway,
          rig.eye[1],
          rig.eye[2] - rig.oz + rig.sideZ * sway,
        );
        camera.fov = rig.fov;
        camera.updateProjectionMatrix();
        camera.lookAt(rig.target[0] - rig.ox, rig.target[1], rig.target[2] - rig.oz);
        camera.updateMatrixWorld(true);
        w.render();
        return document.querySelector('#world').toDataURL('image/jpeg', 0.95).split(',')[1];
      }, { index: i, total: config.loopFrames, fps: config.fps });
      await writeFile(join(framesDir, String(i).padStart(4, '0') + '.jpg'), Buffer.from(jpgBase64, 'base64'));
    }

    const webglError = await page.evaluate(() => {
      const gl = document.querySelector('#world').getContext('webgl2');
      if (gl.isContextLost()) throw Error('WebGL context lost during loop recording');
      return gl.getError();
    });
    assert.equal(webglError, 0);
    assert.deepEqual(errors, []);

    const ffmpeg = await resolveFfmpegPath();
    const outputPath = join(outDir, GEN9_LOOP_DEFAULTS.fileName);
    const ffmpegArgs = buildFfmpegLoopArgs({
      framesPattern: join(framesDir, '%04d.jpg'),
      outputPath,
      fps: config.fps,
      durationSec: config.durationSec,
      frames: config.loopFrames,
    });
    execFileSync(ffmpeg, ffmpegArgs, { windowsHide: true });

    const mp4Info = await stat(outputPath);
    const mp4Bytes = await import('node:fs/promises').then((fs) => fs.readFile(outputPath));
    return {
      file: GEN9_LOOP_DEFAULTS.fileName,
      shotId: shot.id,
      fps: config.fps,
      durationSec: config.durationSec,
      frames: config.loopFrames,
      width: config.loopViewport.width,
      height: config.loopViewport.height,
      codec: GEN9_LOOP_DEFAULTS.codec,
      pixelFormat: GEN9_LOOP_DEFAULTS.pixelFormat,
      bytes: mp4Info.size,
      sha256: digest(mp4Bytes),
      webglError,
    };
    } finally {
      await page.close();
    }
  });
}

export async function runGen9PhotoLoop(config) {
  const outDir = await assertExternalOutputDir(config.outDir, { ensureDir: true });
  process.env.BROWSER_QA_ROOT = '.';
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

  let manifest = null;
  await withFishingBrowser(async (browser, url) => {
    const shotRecords = [];
    for (const id of config.shotIds) {
      const { bytes, meta } = await captureStillShot(browser, url, GEN9_SHOTS[id], config);
      await writeFile(join(outDir, `${id}.png`), bytes);
      shotRecords.push(meta);
      manifest = buildGen9Manifest({ head, browser: browser.version(), config, shots: shotRecords, loop: null });
      await writeFile(join(outDir, 'shots.json'), JSON.stringify(manifest, null, 2));
      console.log(
        `[gen9-photo-loop] ${id} ${meta.width}x${meta.height} gpu=${meta.gpu} p50=${meta.gpuP50Ms}ms p95=${meta.gpuP95Ms}ms vram=${meta.totalPipelineBytes === null ? 'incomplete' : `${meta.totalPipelineBytes}B`} era=${meta.scorecard.eraGrade}`,
      );
    }

    let loopRecord = null;
    if (!config.skipLoop) {
      loopRecord = await recordLoopVideo(browser, url, GEN9_SHOTS[config.loopShot], config, outDir);
      console.log(
        `[gen9-photo-loop] loop ${loopRecord.file} shot=${loopRecord.shotId} ${loopRecord.frames}f@${loopRecord.fps}fps bytes=${loopRecord.bytes}`,
      );
    }

    manifest = buildGen9Manifest({ head, browser: browser.version(), config, shots: shotRecords, loop: loopRecord });
    await writeFile(join(outDir, 'shots.json'), JSON.stringify(manifest, null, 2));
  }, { native: true });

  return { outDir, manifest };
}

const isEntrypoint = Boolean(process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href);
if (isEntrypoint) {
  const config = parseGen9Args(process.argv.slice(2));
  await runGen9PhotoLoop(config);
}
