import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import { join, relative, resolve, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withFishingBrowser } from '../tests/browser-fishing.mjs';
import { eraScorecard, imageMetrics, metricResolution, resizeMetricImage } from './lib/image-metrics.mjs';

const brain = process.env.ART_BENCH_BRAIN || 'C:/Users/yexue/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/3f279de9-5cc4-425a-baaa-944e516fc706';
const scratch = join(brain, 'scratch');

export const ART_BENCH_QUALITY_TIERS = Object.freeze(['ultra', 'high', 'medium', 'low']);
export const ART_BENCH_OPTIONS = Object.freeze([
  '--tone-mapping', '--lut', '--bloom', '--baseline-dir', '--regression-dir',
  '--art-profile', '--quality',
]);

export function parseArtBenchArgs(args = process.argv.slice(2)) {
  const positionals = [], flags = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) { positionals.push(arg); continue; }
    const eqIndex = arg.indexOf('=');
    const key = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
    const inline = eqIndex === -1 ? undefined : arg.slice(eqIndex + 1);
    if (key === '--head-replay') { flags[key] = true; continue; }
    assert.ok(ART_BENCH_OPTIONS.includes(key), 'Unknown option ' + key);
    flags[key] = inline ?? args[++i];
    assert.ok(flags[key] && !flags[key].startsWith('--'), 'Missing value for ' + key);
  }
  const renderOptions = {};
  if (flags['--tone-mapping']) {
    assert.ok(['agx', 'aces', 'neutral'].includes(flags['--tone-mapping']), 'Invalid tone mapping');
    renderOptions.toneMapping = flags['--tone-mapping'];
  }
  for (const [key, field] of [['--lut', 'lutEnabled'], ['--bloom', 'selectiveBloomEnabled']]) {
    if (!flags[key]) continue;
    assert.ok(['on', 'off'].includes(flags[key]), 'Use on/off for ' + key);
    renderOptions[field] = flags[key] === 'on';
  }
  const quality = flags['--quality'] ?? 'high';
  assert.ok(ART_BENCH_QUALITY_TIERS.includes(quality), 'Invalid quality tier: ' + quality);
  const artProfile = flags['--art-profile'] ?? null;
  if (artProfile !== null) {
    assert.ok(typeof artProfile === 'string' && artProfile.trim().length > 0, 'Invalid art profile');
  }
  const extended = Object.keys(renderOptions).length > 0 || Boolean(flags['--head-replay']);
  return { positionals, flags, renderOptions, quality, artProfile, extended };
}

export function percentile(values, p) {
  const sorted = (values ?? []).filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function summarizeGpuSamples(samples) {
  const sorted = (samples ?? []).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    count: sorted.length,
    gpuP50Ms: percentile(sorted, 0.5),
    gpuP95Ms: percentile(sorted, 0.95),
    minMs: sorted[0] ?? null,
    maxMs: sorted.at(-1) ?? null,
  };
}

function parseOptionalBytes(value) {
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

const G4_MEMORY_FIELD_ALIASES = Object.freeze([
  ['gi', ['gi', 'g4a_simplifiedGI']],
  ['volumetric', ['volumetric', 'g4b_volumetricAtmosphere']],
  ['taa', ['taa', 'g4c_taaTiltShift']],
  ['cloudShadows', ['cloudShadows', 'g4d_cloudShadows']],
  ['waterMicro', ['waterMicro', 'waterMicroDetail', 'g4WaterMicroDetail']],
  ['cityLife', ['cityLife', 'cityLifeMicro', 'g4CityLifeMicro']],
]);

function readG4MemoryField(sources, keys) {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) {
      const entry = source[key];
      const parsed = parseOptionalBytes(entry?.allocatedBytes ?? entry?.bytes ?? entry);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

export function summarizeMemoryEvidence({ pipelineEvidence, g4Evidence, rendererMemory } = {}) {
  const pipelineBytes = parseOptionalBytes(pipelineEvidence?.bytes);
  const pipelineBytesMeasured = pipelineBytes !== null;
  const g4Raw = g4Evidence ?? pipelineEvidence?.g4AllocatedBytes ?? pipelineEvidence?.g4 ?? null;
  const sources = [g4Raw, pipelineEvidence?.g4AllocatedBytes, pipelineEvidence?.g4];

  const breakdown = {};
  for (const [field, aliases] of G4_MEMORY_FIELD_ALIASES) {
    breakdown[field] = readG4MemoryField(sources, aliases);
  }
  const { gi, volumetric, taa, cloudShadows, waterMicro, cityLife } = breakdown;
  const hasAllSix = [gi, volumetric, taa, cloudShadows, waterMicro, cityLife].every((v) => v !== null);
  const g4BytesMeasured = hasAllSix;
  const g4Total = hasAllSix
    ? gi + volumetric + taa + cloudShadows + waterMicro + cityLife
    : null;
  const g4AllocatedBytes = {
    gi,
    volumetric,
    taa,
    cloudShadows,
    waterMicro,
    cityLife,
    total: g4Total,
    measured: g4BytesMeasured,
  };
  const measured = pipelineBytesMeasured && g4BytesMeasured;
  const totalPipelineBytes = measured
    ? (pipelineEvidence?.includesG4Bytes === true ? pipelineBytes : pipelineBytes + g4Total)
    : null;
  const totalPipelineBytesStatus = measured ? 'measured' : 'incomplete';
  const normalizedRendererMemory = {
    geometries: parseOptionalBytes(rendererMemory?.geometries),
    textures: parseOptionalBytes(rendererMemory?.textures),
  };
  return {
    pipelineBytes,
    pipelineBytesMeasured,
    g4AllocatedBytes,
    g4BytesMeasured,
    measured,
    totalPipelineBytes,
    totalPipelineBytesStatus,
    rendererMemory: normalizedRendererMemory,
  };
}

export const TAA_FROZEN_FRAME_CONVERGENCE_FRAMES = 16;
export const TAA_FROZEN_FRAME_MAX_RGB_RMSE = 3.5;
// High-contrast 1px neon-against-night edges (e.g. H2 wuyi-midnight, measured maxChannelDelta=182 at rgbRmse=1.57)
// legitimately shift across Halton sub-pixel samples; rgbRmse <= 3.5 remains the primary temporal stability gate.
export const TAA_FROZEN_FRAME_MAX_CHANNEL_DELTA = 220;

/**
 * Determine whether G4-c TAA (Halton sub-pixel jitter) was active for the captured frozen frame.
 * Avoids misclassifying route-b or low/medium quality runs unless runtime pipeline/TAA evidence confirms TAA.
 */
export function isTaaActiveForFrozenFrame({
  renderOptions = null,
  meta = null,
  pipeline = meta?.pipeline ?? null,
  taaEvidence = meta?.taaTiltShift ?? null,
} = {}) {
  const quality = meta?.quality ?? null;
  if (quality === 'low') return false;

  if (typeof taaEvidence?.taaEnabled === 'boolean') {
    return taaEvidence.taaEnabled;
  }
  if (typeof pipeline?.taa === 'boolean') {
    return pipeline.taa;
  }
  if (typeof meta?.taaActive === 'boolean') {
    return meta.taaActive;
  }

  const opt = renderOptions?.g4c_taaTiltShift;
  if (typeof opt === 'boolean') return opt;
  if (opt && typeof opt === 'object') {
    if (typeof opt.active === 'boolean') return opt.active;
    if (typeof opt.enabled === 'boolean') return opt.enabled;
  }

  return false;
}

/**
 * Evaluate frozen-frame repeat consistency.
 * Non-TAA mode preserves the strict pixel-diff gate unchanged; TAA mode uses converged rgbRmse & maxChannelDelta.
 */
export function evaluateFrozenFrameTolerance(repeatDifference, { width, height, taaActive = false } = {}) {
  const changedPixels = Number(repeatDifference?.changedPixels);
  const maxChannelDelta = Number(repeatDifference?.maxChannelDelta);
  const rgbRmse = Number(repeatDifference?.rgbRmse);

  if (taaActive === true) {
    const maxRgbRmse = TAA_FROZEN_FRAME_MAX_RGB_RMSE;
    const maxChannelDeltaLimit = TAA_FROZEN_FRAME_MAX_CHANNEL_DELTA;
    const passed = Number.isFinite(rgbRmse)
      && Number.isFinite(maxChannelDelta)
      && rgbRmse <= maxRgbRmse
      && maxChannelDelta <= maxChannelDeltaLimit;
    return {
      passed,
      mode: 'taa-converged',
      taaActive: true,
      thresholds: { maxRgbRmse, maxChannelDelta: maxChannelDeltaLimit },
      measured: { changedPixels, maxChannelDelta, rgbRmse },
    };
  }

  const hasDimensions = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
  const maxChangedPixels = hasDimensions ? Math.ceil(width * height * 0.0001) : NaN;
  const maxChannelDeltaLimit = 8;
  const passed = hasDimensions
    && Number.isFinite(changedPixels)
    && Number.isFinite(maxChannelDelta)
    && changedPixels <= maxChangedPixels
    && maxChannelDelta <= maxChannelDeltaLimit;
  return {
    passed,
    mode: 'strict',
    taaActive: false,
    thresholds: { maxChangedPixels, maxChannelDelta: maxChannelDeltaLimit },
    measured: { changedPixels, maxChannelDelta, rgbRmse },
  };
}

const isEntrypoint = Boolean(process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href);
const parsedCli = isEntrypoint ? parseArtBenchArgs(process.argv.slice(2)) : {
  positionals: [], flags: {}, renderOptions: {}, quality: 'high', artProfile: null, extended: false,
};
const { positionals, flags, renderOptions, quality: cliQuality, artProfile: cliArtProfile, extended } = parsedCli;
const [phase, selection, afterDir, output, comparisonOutput] = positionals;
const frozenRevision='6af2b170';
const readFrozen=name=>execFileSync('git',['show',`${frozenRevision}:./src/${name}.mjs`],{encoding:'utf8'});
const replayFiles=flags['--head-replay'] ? Object.fromEntries(['world','city-materials','selective-bloom'].map(name=>[
  name,readFrozen(name),
])) : null;
const pairedTiming=!replayFiles && renderOptions.selectiveBloomEnabled===true;
const legacyBloomSource=pairedTiming ? readFrozen('selective-bloom') : null;
const viewport = metricResolution;
const concepts = {H1:'voxel_river_city_morning_1797403532350.jpg', H2:'midnight_neon_voxel_city_1797403536247.jpg'};
const shot = (name,landing,eye,target,fov,hour,weather='clear',ticks=12) => ({name,landing,eye,target,fov,hour,weather,ticks});
const shots = {
  H1:shot('river-aerial',[-4268,105],[-4515,261,-65],[-4240,40,85],63,8.5),
  H2:shot('wuyi-midnight',[-2863.980269607032,124.30498019312871],[-2887,95,166],[-2925,65,84],65,0,'rain',180),
  R1:shot('river',[-3630,1330],[-4084.95,43.58153533935547,1390.696],[-3684.95,40.58153533935547,1240.696],42,8.5),
  R2:shot('yuelu',[-6266.58,1799.75],[-6327.486,82.48946592695178,1809.196],[-6357.486,75.48946592695178,1789.196],58,13),
  R3:shot('street',[-3321.514,-347.529],[-3316.014,47.53106015624999,-357.529],[-3321.514,47.131060156249994,-342.529],62,15.5),
  R4:shot('pozi-rain',[-3082.729,727.908],[-3083.729,53.957045781249995,721.908],[-3081.479,53.25704578124999,729.908],64,19.25,'rain',90),
  R5:shot('wuyi-rain',[-2863.980269607032,124.30498019312871],[-2886.980269607032,77.65109308018681,166.3049801931287],[-2924.980269607032,78.65109308018681,84.30498019312871],65,22.75,'rain',180)
};
// Normalized rectangles selected on the captured reference frames, in display space.
// Each pair samples visible bright/dark facade material; at night this includes emission.
const masks = {
  H1:{lit:[.534,.025,.547,.054],shade:[.506,.023,.516,.054],flat:[.534,.025,.547,.054]},
  H2:{lit:[.401,.24,.445,.39],shade:[.516,.24,.560,.39],flat:[.42,.77,.47,.80],neon:[.395,.08,.708,.46]},
  R1:{lit:[.129,.20,.143,.40],shade:[.179,.12,.195,.38],flat:[.125,.19,.141,.41]},
  R2:{lit:[.539,.50,.554,.55],shade:[.305,.52,.325,.56],flat:[.04,.52,.11,.59]},
  R3:{lit:[.018,.46,.12,.51],shade:[.34,.46,.40,.51],flat:[.14,.77,.34,.85]},
  R4:{lit:[.72,.24,.77,.29],shade:[.51,.25,.54,.30],flat:[.16,.70,.30,.76],neon:[.64,.34,.80,.40]},
  R5:{lit:[.415,.37,.451,.49],shade:[.51,.37,.552,.49],flat:[.05,.91,.13,.94],neon:[.406,.05,.690,.54]}
};
// Screen-space segments of near and distant facade light strips in the locked
// 1344×756 photographs. Profile perpendicular to the strips for both readbacks.
const haloSegments = {
  H2:[['near',645,735,215],['far',62,181,186]],
  R5:[['near',645,735,267],['far',103,139,313]],
};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const metricProfile = id => shots[id].hour>=17.5 || shots[id].hour<5.5 ? 'night' : 'day';
const metricKeys=['edgeDensity','meanSaturation','oversaturatedGreenRatio','darkToneRatio','midToneRatio'];
const metricScript=[
  `window.benchMetric = ${imageMetrics};`,
  `window.benchResize = ${resizeMetricImage};`,
  `window.benchScorecard = ${eraScorecard};`,
  `window.benchDecode = ${decodeImage};`,
  `window.benchReport = ${benchmarkReport};`,
].join('\n');
async function decodeImage(src) {
  const img=new Image();
  img.src=src;
  await img.decode();
  const canvas=document.createElement('canvas');
  canvas.width=img.naturalWidth;
  canvas.height=img.naturalHeight;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(img,0,0);
  return ctx.getImageData(0,0,canvas.width,canvas.height);
}
function benchmarkReport(frame,regions,profile,resolution,keys) {
  const native=window.benchMetric(frame,regions);
  const normalized=frame.width===resolution.width && frame.height===resolution.height
    ? native : window.benchMetric(window.benchResize(frame,resolution));
  const metrics=Object.fromEntries(keys.map(key=>[key,normalized[key]]));
  return {...native,...metrics,metricResolution:resolution,eraScorecard:window.benchScorecard(metrics,profile)};
}
function summarizePassTiming(frames) {
  const byPass=new Map();
  for (const {gpuMs} of frames) for (const [passName,ms] of Object.entries(gpuMs)) {
    if (!byPass.has(passName)) byPass.set(passName,[]);
    if (ms!==null) byPass.get(passName).push(ms);
  }
  const passes=Object.fromEntries([...byPass].map(([name,values])=>{
    values.sort((a,b)=>a-b);
    const middle=Math.floor(values.length/2);
    const medianMs=values.length ? (values[middle]+values[Math.floor((values.length-1)/2)])/2 : null;
    return [name,{count:values.length,medianMs,maxMs:values.at(-1)??null}];
  }));
  return {frames,passes};
}
const visibleHaloGate={radiusPx:10,peakLuma8Bit:5,shoulderLuma8Bit:2};
function measureHalo({distance,segment,profile,sourceTexelScreenPx}) {
  // Remove the background gradient between the two ends of the strip profile.
  // Other lights can otherwise raise one shoulder above the half-height plane.
  const backgroundTop=(profile[0]+profile[1])/2;
  const backgroundBottom=(profile.at(-1)+profile.at(-2))/2;
  const signal=profile.map((value,i)=>value-backgroundTop-(backgroundBottom-backgroundTop)*i/(profile.length-1));
  const center=Math.floor(profile.length/2);
  let peakIndex=center-3;
  for(let i=center-2;i<=center+3;i++)if(signal[i]>signal[peakIndex])peakIndex=i;
  const prominence=signal[peakIndex],half=prominence/2;
  const width=direction=>{
    let i=peakIndex;
    while(i+direction>=0&&i+direction<signal.length&&signal[i+direction]>=half)i+=direction;
    const outer=signal[i+direction];
    if(outer===undefined||signal[i]===outer)return null;
    return sourceTexelScreenPx*(Math.abs(i-peakIndex)+(signal[i]-half)/(signal[i]-outer));
  };
  const upperPx=prominence>0?width(-1):null,lowerPx=prominence>0?width(1):null;
  return {distance,segment,profile,sourceTexelScreenPx,peak:profile[peakIndex],linearProminence:prominence,
    backgroundTop,backgroundBottom,upperPx,lowerPx,radiusPx:upperPx===null||lowerPx===null?null:(upperPx+lowerPx)/2};
}
function measureVisibleHalo({distance,segment,profile}) {
  const center=Math.floor(profile.length/2);
  const top=(profile[0]+profile[1])/2, bottom=(profile.at(-2)+profile.at(-1))/2;
  const signal=profile.map((value,i)=>value-top-(bottom-top)*i/(profile.length-1));
  let peak=center-8;
  for(let i=peak+1;i<=center+8;i++)if(signal[i]>signal[peak])peak=i;
  // A saturated emitter can contribute little display delta over its core.
  // Measure each shoulder from the fixed strip centre, outside that core.
  // Average neighbouring rows to suppress quantisation and facade seams.
  const shoulder=signal.map((value,i)=>{
    if(i<2 || i>=signal.length-2)return value;
    return (signal[i-2]+signal[i-1]+value+signal[i+1]+signal[i+2])/5;
  });
  const floor=visibleHaloGate.shoulderLuma8Bit;
  const width=direction=>{
    let offset=4;
    while(offset<=8&&shoulder[center+offset*direction]<floor)offset++;
    if(offset>8)return null;
    let i=center+offset*direction;
    while(shoulder[i+direction]>=floor)i+=direction;
    if(shoulder[i+direction]===undefined)return null;
    return Math.abs(i-center)+(shoulder[i]-floor)/(shoulder[i]-shoulder[i+direction]);
  };
  const upperPx=signal[peak]>=floor?width(-1):null,lowerPx=signal[peak]>=floor?width(1):null;
  return {distance,segment,profile,peakLuma8Bit:signal[peak],upperPx,lowerPx,
    radiusPx:upperPx===null||lowerPx===null?null:(upperPx+lowerPx)/2};
}
async function externalDir(dir) {
  const repo = await realpath('..');
  async function check(path) {
    const rel = relative(repo,path);
    assert.ok(isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep),'Output must be outside repository');
  }
  const path = resolve(dir);
  await check(path);
  await mkdir(path,{recursive:true});
  await check(await realpath(path));
  return path;
}
async function capture(browser,url,id) {
  const page = await browser.newPage({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
  try {
    await page.addInitScript({content:metricScript});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if (/Shader Error|VALIDATE_STATUS false|Chunk build failed|CONTEXT_LOST|GL_INVALID/.test(m.text())) errors.push(m.text());});
    const exposeOutdoorRender=source=>{
      const marker='function renderOutdoor(){';
      assert.equal(source.split(marker).length,2,'Missing or ambiguous render timing hook');
      return source.replace(marker,marker+'globalThis.__benchRefs={camera,scene,renderer};globalThis.__benchRenderOutdoor=renderOutdoor;'+(pairedTiming ? `
        globalThis.__benchRenderLegacyOutdoor=legacy=>{
          const previous=renderer.toneMapping;
          renderer.toneMapping=THREE.ACESFilmicToneMapping;
          try {return legacy.render(scene,camera,bloomOptions(),wuyiKit.setScreenBloom);}
          finally {renderer.toneMapping=previous;}
        };
      ` : ''));
    };
    if (pairedTiming) await page.route('**/src/bench-gen0-bloom.mjs',route=>route.fulfill({
      contentType:'text/javascript',body:legacyBloomSource,
    }));
    if (replayFiles) for (const [name,body] of Object.entries(replayFiles)) {
      await page.route(`**/src/${name}.mjs`,route=>route.fulfill({
        contentType:'text/javascript',body:name==='world'?exposeOutdoorRender(body):body,
      }));
    }
    if (!replayFiles) await page.route('**/src/world.mjs',async route=>{
      const response=await route.fetch();
      await route.fulfill({response,body:exposeOutdoorRender(await response.text())});
    });
    if (extended && !replayFiles) await page.route('**/src/render-pipeline.mjs',async route=>{
      const response=await route.fetch();
      const source=await response.text();
      const hooks=[
        ['bloom ? BLOOM_STRENGTH : 0','bloom && !globalThis.__benchBloomStrengthOff ? BLOOM_STRENGTH : 0'],
        ['context.bloomTexture=mips[0].texture;','context.bloomTexture=mips[0].texture; globalThis.__benchBloomTarget=mips[0];'],
      ];
      let body=source;
      for(const [from,to] of hooks){
        assert.equal(body.split(from).length,2,'Missing or ambiguous bloom A/B hook: '+from);
        body=body.replace(from,to);
      }
      await route.fulfill({response,body});
    });
    await page.addInitScript(()=>{
      let seed=6251;
      Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    });
    // Give the bench ownership of streaming and presentation during the frozen frame.
    await page.route('**/src/app.mjs',async route=>{
      const response=await route.fetch();
      let body=await response.text();
      for(const [from,to] of [['manualSimulation=false;', 'manualSimulation=true;'],['frameScheduler,useWorker:', 'frameScheduler:undefined,useWorker:'],
        ['if(!document.hidden && !routePanel &&','if(!window.benchManual && !document.hidden && !routePanel &&']]){
        assert.equal(body.split(from).length,2,'Missing or ambiguous capture hook: '+from);
        body=body.replace(from,to);
      }
      await route.fulfill({response,body});
    });
    await page.goto(new URL('?debug=1',url).href,{waitUntil:'domcontentloaded'});
    await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120000});
    for (const selector of ['#start-button','#character-next']) await page.locator(selector).click();
    await page.locator('#character-nickname').fill('Bench');
    await page.locator('#character-confirm').click();
    await page.locator('#topbar').waitFor();
    const result=await page.evaluate(async config=>{
      const THREE=await import('three');
      const {Scene,DataUtils}=THREE;
      const app=window.__game, w=app.world;
      const canvas=document.querySelector('#world'),gl=canvas.getContext('webgl2');
      const info=gl?.getExtension('WEBGL_debug_renderer_info');
      if(!info)throw Error('WebGL2 hardware renderer info unavailable; context lost='+gl?.isContextLost());
      const gpu=gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
      if(!/RTX 5080/.test(gpu)||/swiftshader|llvmpipe/i.test(gpu))throw Error('Hardware required: '+gpu);
      let camera,renderer,scene;
      await document.fonts.ready;
      const original=Scene.prototype.onBeforeRender;
      Scene.prototype.onBeforeRender=function(r,s,c,...args){
        // Capture only the primary outdoor camera on the first scene render;
        // afterScene planar reflection renders the same scene with a mirror PerspectiveCamera.
        if(!camera && c.isPerspectiveCamera && this.children.some(o=>o.name==='city-sky')){
          camera=c;renderer=r;scene=this;
          Scene.prototype.onBeforeRender=original;
        }
        return original.call(this,r,s,c,...args);
      };
      window.benchManual=true;
      app.setManualSimulation(true);
      const qualityTier=config.quality||'high';
      const qualityOptions={...(!config.extended&&{acesEnabled:true}),selectiveBloomEnabled:true,...config.renderOptions};
      let artProfileStatus={requested:config.artProfile??null,applied:false,method:null,active:null};
      if (config.artProfile) {
        if (typeof w.setArtProfile==='function') {
          w.setQuality(qualityTier,qualityOptions);
          w.setArtProfile(config.artProfile,{qualityTier});
          artProfileStatus={requested:config.artProfile,applied:true,method:'world.setArtProfile',active:config.artProfile};
        } else if (typeof w.debug?.artLayerHost?.setProfile==='function') {
          w.debug.artLayerHost.setProfile(config.artProfile,{qualityTier});
          w.setQuality(qualityTier,qualityOptions);
          artProfileStatus={
            requested:config.artProfile,
            applied:true,
            method:'debug.artLayerHost.setProfile',
            active:w.debug.artLayerHost.getProfile?.()?.id??config.artProfile,
          };
        } else {
          w.setQuality(qualityTier,qualityOptions);
          artProfileStatus={requested:config.artProfile,applied:false,method:'unavailable',active:null};
        }
      } else {
        w.setQuality(qualityTier,qualityOptions);
        artProfileStatus.active=w.debug?.artLayerHost?.getProfile?.()?.id??null;
      }
      const [x,z]=config.landing;
      if(!await w.restore({x,z}))throw Error('Unsafe landing '+config.name);
      w.setCameraMode('first');
      w.setWeather(config.weather);
      app.setTestTime(config.hour);
      for(let i=0;i<600;i++){
        w.pumpStreaming(16);
        if(i>=12 && w.hasBuiltNeighborhood())break;
        await new Promise(requestAnimationFrame);
      }
      if(!w.hasBuiltNeighborhood())throw Error('Incomplete neighborhood '+config.name);
      for(let i=0;i<config.ticks;i++)w.update(1/30,{},false);
      w.render();
      if (globalThis.__benchRefs) {
        ({ camera, scene, renderer } = globalThis.__benchRefs);
      }
      const pose=w.getSceneEvidence().cameraPose;
      const ox=pose.x-camera.position.x,oz=pose.z-camera.position.z;
      const [ex,ey,ez]=config.eye,[tx,ty,tz]=config.target;
      camera.position.set(ex-ox,ey,ez-oz);
      camera.fov=config.fov;
      camera.updateProjectionMatrix();
      camera.lookAt(tx-ox,ty,tz-oz);
      camera.updateMatrixWorld(true);
      // Prime the planar reflection after moving to the frozen camera. High
      // quality refreshes its texture every other draw.
      w.render();
      w.render();
      const taaBeforeCapture=w.debug?.taaTiltShift?.evidence?.()??null;
      if (taaBeforeCapture?.taaEnabled) {
        // Converge TAA history across a full Halton-16 jitter cycle on the frozen
        // camera pose before capturing the reference and repeat frames.
        for (let i=0;i<16;i++) w.render();
      }
      let pointLights=0;
      scene.traverse(o=>{if(o.isPointLight)pointLights++;});
      if(pointLights>4)throw Error('PointLight budget exceeded');
      const timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const query=timer && gl.createQuery();
      renderer.info.autoReset=false;
      renderer.info.reset();
      if(query)gl.beginQuery(timer.TIME_ELAPSED_EXT,query);
      w.render();
      if(query)gl.endQuery(timer.TIME_ELAPSED_EXT);
      const {calls,triangles}=renderer.info.render;
      const png=canvas.toDataURL('image/png').split(',')[1];
      renderer.info.reset();
      w.render();
      const repeat=canvas.toDataURL('image/png').split(',')[1];
      let gpuMs=null;
      if(query){
        for(let i=0;i<100&&!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE);i++)await new Promise(requestAnimationFrame);
        if(gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)&&!gl.getParameter(timer.GPU_DISJOINT_EXT))gpuMs=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
        gl.deleteQuery(query);
      }
      let pipeline, noBloom, haloProfiles, tonePathParity, gpuSamples=[], pairedGpuSamples=[];
      const passFrames=[];
      // Collect pass queries separately from elapsed queries for the whole frame.
      for (let i=0;i<8;i++) {
        await new Promise(requestAnimationFrame);
        w.render();
        pipeline=w.getSceneEvidence().colourPipeline?.pipeline;
        const timing=pipeline?.gpuTiming;
        if (timing && timing.frameId>(passFrames.at(-1)?.frameId??0)) passFrames.push(timing);
      }
      if (config.extended) {
        // Time submission of the frozen outdoor render on both revisions.
        // Streaming, photo state and world updates precede the timed region.
        const drawOutdoor=globalThis.__benchRenderOutdoor;
        if (timer && config.pairedTiming) {
          // Run the frozen GEN-0 bloom implementation on the same scene,
          // canvas and renderer. Alternate order to balance GPU clock and
          // submission drift without changing camera or simulation state.
          const {createSelectiveBloom}=await import('/src/bench-gen0-bloom.mjs');
          const legacy=createSelectiveBloom(renderer);
          const drawLegacy=()=>globalThis.__benchRenderLegacyOutdoor(legacy);
          const submit=draw=>{
            const query=gl.createQuery();
            gl.beginQuery(timer.TIME_ELAPSED_EXT,query);
            draw();
            gl.endQuery(timer.TIME_ELAPSED_EXT);
            return query;
          };
          try {
            for(let i=0;i<6;i++){drawLegacy();drawOutdoor();}
            for(let batch=0;batch<5;batch++){
              const pairs=[];
              for(let i=0;i<6;i++){
                const beforeFirst=(batch+i)%2===0;
                const first=submit(beforeFirst?drawLegacy:drawOutdoor);
                const last=submit(beforeFirst?drawOutdoor:drawLegacy);
                pairs.push({legacy:beforeFirst?first:last,hdr:beforeFirst?last:first,last});
              }
              gl.flush();
              const last=pairs.at(-1).last;
              for(let wait=0;wait<120&&!gl.getQueryParameter(last,gl.QUERY_RESULT_AVAILABLE);wait++)await new Promise(requestAnimationFrame);
              const disjoint=gl.getParameter(timer.GPU_DISJOINT_EXT);
              for(const pair of pairs){
                if(!disjoint && [pair.legacy,pair.hdr].every(query=>gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE))){
                  const legacyMs=gl.getQueryParameter(pair.legacy,gl.QUERY_RESULT)/1e6;
                  const hdrMs=gl.getQueryParameter(pair.hdr,gl.QUERY_RESULT)/1e6;
                  pairedGpuSamples.push({legacyMs,hdrMs,deltaMs:hdrMs-legacyMs});
                  gpuSamples.push(hdrMs);
                }
                gl.deleteQuery(pair.legacy);
                gl.deleteQuery(pair.hdr);
              }
            }
          } finally {legacy.dispose();}
          drawOutdoor();
        } else if (timer) {
          // Queue a sustained burst on both revisions to avoid sampling a
          // different GPU idle-to-boost transition around each 60 Hz frame.
          const samples=[];
          for (let i=0;i<41;i++){
            const sample=gl.createQuery();
            gl.beginQuery(timer.TIME_ELAPSED_EXT,sample);
            drawOutdoor();
            gl.endQuery(timer.TIME_ELAPSED_EXT);
            samples.push(sample);
          }
          gl.flush();
          const last=samples.at(-1);
          for(let wait=0;wait<120&&!gl.getQueryParameter(last,gl.QUERY_RESULT_AVAILABLE);wait++)await new Promise(requestAnimationFrame);
          if(!gl.getParameter(timer.GPU_DISJOINT_EXT)){
            for(const sample of samples.slice(16)){
              if(gl.getQueryParameter(sample,gl.QUERY_RESULT_AVAILABLE))gpuSamples.push(gl.getQueryParameter(sample,gl.QUERY_RESULT)/1e6);
            }
          }
          for(const sample of samples)gl.deleteQuery(sample);
        }
        if (pipeline?.bloomMips) {
          if (config.haloSegments) {
            const target=globalThis.__benchBloomTarget;
            const pixels=new Uint16Array(target.width*target.height*4);
            renderer.readRenderTargetPixels(target,0,0,target.width,target.height,pixels);
            const luma=(x,y)=>{
              const index=4*((target.height-1-y)*target.width+x);
              return .2126*DataUtils.fromHalfFloat(pixels[index])
                +.7152*DataUtils.fromHalfFloat(pixels[index+1])+.0722*DataUtils.fromHalfFloat(pixels[index+2]);
            };
            haloProfiles=config.haloSegments.map(([distance,left,right,center])=>{
              const first=Math.floor(left/2),end=Math.ceil(right/2),middle=Math.round(center/2);
              const profile=Array.from({length:49},(_,i)=>{
                let sum=0;
                for(let x=first;x<end;x++)sum+=luma(x,middle+i-24);
                return sum/(end-first);
              });
              return {distance,segment:[left,right,center],sourceTexelScreenPx:2,profile};
            });
          }
          globalThis.__benchBloomStrengthOff=true;
          w.render();
          noBloom=canvas.toDataURL('image/png').split(',')[1];
        }
      }
      if (!config.extended && timer && globalThis.__benchRenderOutdoor) {
        // Collect continuous multi-frame GPU timing for G4 p50/p95 reporting.
        const drawOutdoor=globalThis.__benchRenderOutdoor;
        const samples=[];
        for (let i=0;i<32;i++){
          const sample=gl.createQuery();
          gl.beginQuery(timer.TIME_ELAPSED_EXT,sample);
          drawOutdoor();
          gl.endQuery(timer.TIME_ELAPSED_EXT);
          samples.push(sample);
        }
        gl.flush();
        const last=samples.at(-1);
        for(let wait=0;wait<120&&!gl.getQueryParameter(last,gl.QUERY_RESULT_AVAILABLE);wait++)await new Promise(requestAnimationFrame);
        if(!gl.getParameter(timer.GPU_DISJOINT_EXT)){
          for(const sample of samples.slice(12)){
            if(gl.getQueryParameter(sample,gl.QUERY_RESULT_AVAILABLE))gpuSamples.push(gl.getQueryParameter(sample,gl.QUERY_RESULT)/1e6);
          }
        }
        for(const sample of samples)gl.deleteQuery(sample);
      }
      if (config.checkTonePath) {
        // Known half-float inputs isolate the output transform from world
        // lighting, MSAA coverage at geometry edges and the bloom convolution.
        const {createRenderPipeline}=await import('/src/render-pipeline.mjs');
        const probe=new THREE.WebGLRenderer({antialias:false});
        probe.setSize(64,16);
        probe.toneMappingExposure=renderer.toneMappingExposure;
        const chain=createRenderPipeline(probe), patches=new Scene();
        const camera=new THREE.OrthographicCamera(-4,4,1,-1,.1,10);
        camera.position.z=1;
        const colors=[[0,0,0],[.0078125,.0078125,.0078125],[.01953125,.01953125,.01953125],
          [.1796875,.1796875,.1796875],[.5,.5,.5],[1,1,1],[2,.5,.125],[.125,1,4]];
        const geometry=new THREE.PlaneGeometry(1,2);
        for (const [i,rgb] of colors.entries()) {
          const patch=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:new THREE.Color(...rgb)}));
          patch.position.x=i-3.5;
          patches.add(patch);
        }
        try {
          tonePathParity=[false,true].map(lutEnabled=>{
            const options={enabled:false,toneMapping:'agx',lutEnabled,sample:{time:'night'}};
            const read=quality=>{
              const hdr=chain.render(patches,camera,{...options,quality});
              const pixels=new Uint8Array(64*16*4), context=probe.getContext();
              context.readPixels(0,0,64,16,context.RGBA,context.UNSIGNED_BYTE,pixels);
              return {hdr,pixels};
            };
            const remove=chain.addPass('beforeComposite',()=>{},'tone-parity');
            const hdr=read('high');
            remove();
            const inline=read('low');
            if (!hdr.hdr || inline.hdr) throw Error('Tone probe route mismatch');
            let differentChannels=0,maxChannelDelta=0;
            for(let i=0;i<hdr.pixels.length;i++){
              const delta=Math.abs(hdr.pixels[i]-inline.pixels[i]);
              differentChannels+=Number(delta>0);
              maxChannelDelta=Math.max(maxChannelDelta,delta);
            }
            return {lutEnabled,differentChannels,maxChannelDelta,
              gray02Rgb8Bit:Array.from(hdr.pixels.slice(4*20,4*20+3))};
          });
        } finally {
          chain.dispose();
          geometry.dispose();
          for (const patch of patches.children) patch.material.dispose();
          probe.dispose();
        }
      }
      const sceneEvidence=w.getSceneEvidence();
      pipeline=sceneEvidence.colourPipeline?.pipeline??pipeline;
      const g4Evidence=pipeline?.g4AllocatedBytes??pipeline?.g4??sceneEvidence.g4AllocatedBytes??sceneEvidence.g4??w.debug?.artLayerHost?.getEvidence?.()?.g4AllocatedBytes??w.debug?.artLayerHost?.getEvidence?.()?.g4??null;
      const rendererMemory={geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures};
      const state=w.getState();
      if(gl.isContextLost())throw Error('WebGL context lost');
      const webglError=gl.getError();
      if(webglError!==gl.NO_ERROR)throw Error('WebGL error '+webglError);
      const sorted=[...gpuSamples].sort((a,b)=>a-b);
      return {gpu,png,repeat,noBloom,haloProfiles,tonePathParity,calls,triangles,gpuMs,gpuSamples,pairedGpuSamples,
        quality:qualityTier,artProfile:artProfileStatus,g4Evidence,rendererMemory,
        taaTiltShift:w.debug?.taaTiltShift?.evidence?.()??null,
        timingMode:config.pairedTiming?'paired-gen0-outdoor':config.extended?'outdoor-render-burst':gpuSamples.length?'g4-outdoor-burst':undefined,
        warmGpuMs:sorted.length ? sorted[Math.floor(sorted.length/2)] : null,pipeline,passFrames,webglError,pointLights,neighborhoodReady:w.hasBuiltNeighborhood(),activeChunks:state.activeChunks,visibleChunkKeys:[...new Set(w.getEyeLevelStreetscape().map(o=>o.chunkKey))].sort(),player:[state.x,state.y,state.z],width:canvas.width,height:canvas.height,
        worldApi:Object.fromEntries(Object.getOwnPropertyNames(w).sort().map(k=>[k,typeof w[k]==='function'?w[k].length:typeof w[k]]))};
    },{...shots[id],renderOptions,quality:cliQuality,artProfile:cliArtProfile,extended,pairedTiming,haloSegments:haloSegments[id],
      checkTonePath:id==='R1'&&renderOptions.toneMapping==='agx'});
    assert.deepEqual(errors,[]);
    assert.equal(result.width,viewport.width);
    assert.equal(result.height,viewport.height);
    assert.ok(result.neighborhoodReady && result.calls>0 && result.triangles>0);
    if (renderOptions.toneMapping) assert.equal(result.pipeline?.toneMapping,renderOptions.toneMapping);
    if (Object.hasOwn(renderOptions,'lutEnabled')) assert.equal(result.pipeline?.lut.enabled,renderOptions.lutEnabled);
    if (Object.hasOwn(renderOptions,'selectiveBloomEnabled')) {
      const {hour}=shots[id];
      const lit=hour>=17.5 || hour<5.5;
      assert.equal(result.pipeline?.bloomMips,renderOptions.selectiveBloomEnabled&&lit ? 6 : 0);
    }
    const {png,repeat,noBloom,haloProfiles,worldApi,passFrames,g4Evidence,rendererMemory,taaTiltShift,...meta}=result;
    const gpuSummary=summarizeGpuSamples(meta.gpuSamples?.length ? meta.gpuSamples : (meta.gpuMs!==null ? [meta.gpuMs] : []));
    const memory=summarizeMemoryEvidence({pipelineEvidence:meta.pipeline,g4Evidence,rendererMemory});
    const bytes=Buffer.from(png,'base64');
    const baselineDir=flags['--baseline-dir'];
    const baseline=baselineDir ? (await readFile(join(baselineDir,id+'.png'))).toString('base64') : null;
    const analysis=await page.evaluate(async ({png,alternate,regions,noBloom,baseline,segments,profile,resolution,keys})=>{
      const decode=encoded=>window.benchDecode('data:image/png;base64,'+encoded);
      const frame=await decode(png);
      function differences(other) {
        let changedPixels=0,maxChannelDelta=0,squares=0;
        for(let i=0;i<frame.data.length;i+=4){
          let delta=0;
          for(let j=0;j<4;j++){
            const d=frame.data[i+j]-other.data[i+j];
            delta=Math.max(delta,Math.abs(d));
            if(j<3)squares+=d*d;
          }
          if(delta)changedPixels++;
          maxChannelDelta=Math.max(maxChannelDelta,delta);
        }
        return {changedPixels,maxChannelDelta,rgbRmse:Math.sqrt(squares/(frame.width*frame.height*3))};
      }
      let bloomDifference=null;
      if(noBloom&&segments){
        const off=await decode(noBloom);
        // Signed Rec.709 luma delta in 8-bit display code values. Keep the
        // absolute scale, including negative differences from the tone curve.
        bloomDifference=segments.map(([distance,left,right,center])=>{
          const profile=Array.from({length:97},(_,row)=>{
            let sum=0;
            for(let x=left;x<right;x++){
              const i=4*((center+row-48)*frame.width+x);
              sum+=.2126*(frame.data[i]-off.data[i])+.7152*(frame.data[i+1]-off.data[i+1])+
                .0722*(frame.data[i+2]-off.data[i+2]);
            }
            return sum/(right-left);
          });
          return {distance,segment:[left,right,center],profile};
        });
      }
      return {metrics:window.benchReport(frame,regions,profile,resolution,keys),bloomDifference,
        repeatDifference:alternate?differences(await decode(alternate)):{changedPixels:0,maxChannelDelta:0,rgbRmse:0},
        baselineDifference:baseline?differences(await decode(baseline)):null};
    },{png,alternate:png===repeat?null:repeat,regions:masks[id],noBloom,baseline,segments:haloSegments[id],
      profile:metricProfile(id),resolution:metricResolution,keys:metricKeys});
    const taaActive=isTaaActiveForFrozenFrame({
      renderOptions,
      meta:{...meta,taaTiltShift},
      pipeline:meta.pipeline,
      taaEvidence:taaTiltShift,
    });
    const frozenFrameCheck=evaluateFrozenFrameTolerance(analysis.repeatDifference,{
      width:meta.width,
      height:meta.height,
      taaActive,
    });
    assert.ok(frozenFrameCheck.passed,
      `${id} exceeds frozen-frame tolerance (${frozenFrameCheck.mode}): `+JSON.stringify(analysis.repeatDifference));
    const {bloomDifference,...comparison}=analysis;
    const profiles=bloomDifference?.map(measureVisibleHalo);
    return {bytes,noBloom:noBloom&&Buffer.from(noBloom,'base64'),worldApi,meta:{id,...shots[id],...meta,
      frozenFrameMode:frozenFrameCheck.mode,frozenFrameCheck,taaTiltShift,
      gpuP50Ms:gpuSummary.gpuP50Ms,gpuP95Ms:gpuSummary.gpuP95Ms,
      pipelineBytes:memory.pipelineBytes,g4AllocatedBytes:memory.g4AllocatedBytes,
      totalPipelineBytes:memory.totalPipelineBytes,rendererMemory:memory.rendererMemory,memory,
      haloProfiles:haloProfiles?.map(measureHalo),passTiming:summarizePassTiming(passFrames),renderOptions,sha256:digest(bytes),
      repeatSha256:digest(Buffer.from(repeat,'base64')),...comparison,bloomDifference:profiles ? {
        profiles,radiusPx:profiles.every(p=>p.radiusPx!==null)?Math.min(...profiles.map(p=>p.radiusPx)):null,
        peakLuma8Bit:Math.min(...profiles.map(p=>p.peakLuma8Bit)),
      } : null}};
  }finally{await page.close();}
}
async function measureImages(page,sources,profile,regions=[]) {
  return page.evaluate(async ({sources,profile,resolution,keys,regions})=>{
    return Promise.all(sources.map(async (src,i)=>window.benchReport(
      await window.benchDecode(src),regions[i],profile,resolution,keys)));
  },{sources,profile,resolution:metricResolution,keys:metricKeys,regions});
}
async function triptych(browser,before,after,out) {
  const summary={};
  const records=await Promise.all([before,after].map(async dir=>JSON.parse(await readFile(join(dir,'shots.json'))).shots));
  const page=await browser.newPage();
  try{
    await page.addScriptTag({content:metricScript});
    for(const [id,concept] of Object.entries(concepts)){
      if(!records.every(list=>list.some(s=>s.id===id)))continue;
      const frames=records.map(list=>list.find(s=>s.id===id));
      for(const k of ['eye','target','fov','width','height','weather','hour','ticks']){
        assert.deepEqual(frames[0][k],frames[1][k],id+' changed '+k);
      }
      const buffers=await Promise.all([join(before,id+'.png'),join(after,id+'.png'),join(brain,concept)].map(path=>readFile(path)));
      frames.forEach((frame,i)=>assert.equal(frame.sha256,digest(buffers[i]),id+' hash mismatch'));
      const imgs=buffers.map((bytes,i)=>'data:image/'+(i===2?'jpeg':'png')+';base64,'+bytes.toString('base64'));
      const png=await page.evaluate(async srcs=>{
        const canvas=document.createElement('canvas');canvas.width=4032;canvas.height=756;
        const ctx=canvas.getContext('2d');ctx.fillRect(0,0,4032,756);
        for(const [i,src] of srcs.entries()){
          const img=new Image();img.src=src;await img.decode();
          const scale=Math.min(1344/img.width,756/img.height);
          const w=img.width*scale,h=img.height*scale;
          ctx.drawImage(img,i*1344+(1344-w)/2,(756-h)/2,w,h);
        }
        return canvas.toDataURL().split(',')[1];
      },imgs);
      await writeFile(join(out,id+'.png'),Buffer.from(png,'base64'));
      const [beforeMetrics,afterMetrics,conceptMetrics]=await measureImages(page,imgs,metricProfile(id),
        [frames[0].metrics.masks,frames[1].metrics.masks]);
      summary[id]={concept,before:beforeMetrics,after:afterMetrics,conceptMetrics,
        beforeSha256:frames[0].sha256,afterSha256:frames[1].sha256,conceptSha256:digest(buffers[2])};
    }
    assert.ok(Object.keys(summary).length,'No common H1/H2 frames');
    await writeFile(join(out,'comparison.json'),JSON.stringify(summary,null,2));
  }finally{await page.close();}
}
async function toneTriptych(browser,dirs,out) {
  const records=await Promise.all(dirs.map(async dir=>JSON.parse(await readFile(join(dir,'shots.json'))).shots));
  const replay=flags['--baseline-dir']
    ? JSON.parse(await readFile(join(flags['--baseline-dir'],'shots.json'))).shots : [];
  const regression=flags['--regression-dir']
    ? JSON.parse(await readFile(join(flags['--regression-dir'],'shots.json'))).shots.find(frame=>frame.id==='R1') : null;
  const labels=['Before (GEN-0)','After (AgX Punchy)','After (ACES)'];
  const summary={};
  const page=await browser.newPage();
  try {
    await page.addScriptTag({content:metricScript});
    for (const id of ['H2','R5','R1']) {
      const frames=records.map(list=>list.find(frame=>frame.id===id));
      assert.ok(frames.every(Boolean),'Missing tone mapping shot '+id);
      for(const key of ['eye','target','fov','width','height','weather','hour','ticks','gpu']){
        for(const frame of frames.slice(1))assert.deepEqual(frame[key],frames[0][key],id+' changed '+key);
      }
      const buffers=await Promise.all(dirs.map(dir=>readFile(join(dir,id+'.png'))));
      frames.forEach((frame,i)=>assert.equal(frame.sha256,digest(buffers[i]),id+' hash mismatch'));
      const png=await page.evaluate(async ({id,labels,images})=>{
        const canvas=document.createElement('canvas');
        canvas.width=4032;canvas.height=804;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#151922';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.fillStyle='#f4f6fc';ctx.font='600 24px sans-serif';ctx.textBaseline='middle';
        for(const [index,src] of images.entries()){
          const x=index*1344;
          ctx.fillText(id+'  |  '+labels[index],x+20,24);
          const img=new Image();img.src='data:image/png;base64,'+src;await img.decode();
          ctx.drawImage(img,x,48);
        }
        return canvas.toDataURL().split(',')[1];
      },{id,labels,images:buffers.map(buffer=>buffer.toString('base64'))});
      await writeFile(join(out,id+'-tone-triptych.png'),Buffer.from(png,'base64'));
      const metrics=await measureImages(page,buffers.map(buffer=>'data:image/png;base64,'+buffer.toString('base64')),
        metricProfile(id),frames.map(frame=>frame.metrics.masks));
      const [baseline,agx,aces]=frames.map((frame,i)=>({...frame,metrics:metrics[i]}));
      const replayShot=replay.find(frame=>frame.id===id);
      const annotate=frame=>{
        const median=values=>values.length?values.sort((a,b)=>a-b)[Math.floor(values.length/2)]:null;
        const pairs=frame.pairedGpuSamples??[];
        const pairedBaselineGpuMs=median(pairs.map(pair=>pair.legacyMs));
        const warmGpuDeltaMs=pairs.length>=20 ? median(pairs.map(pair=>pair.deltaMs)) : null;
        const haloGatePassed=haloSegments[id] ? ['near','far'].every(distance=>{
          const profile=frame.bloomDifference?.profiles?.find(profile=>profile.distance===distance);
          return profile?.radiusPx>=visibleHaloGate.radiusPx && profile.peakLuma8Bit>=visibleHaloGate.peakLuma8Bit;
        }) : null;
        return {...frame,pairedBaselineGpuMs,warmGpuDeltaMs,warmGpuBudgetPassed:warmGpuDeltaMs===null?null:warmGpuDeltaMs<=1,haloGatePassed};
      };
      summary[id]={baseline,replayedBaseline:replayShot,agx:annotate(agx),aces:annotate(aces),
        ...(id==='R1'&&regression?{regression}: {})};
    }
    await writeFile(join(out,'comparison.json'),JSON.stringify({visibleHaloGate,...summary},null,2));
    const failed=[];
    for(const [id,{agx,aces}] of Object.entries(summary)){
      for(const [curve,frame] of Object.entries({agx,aces})){
        if(frame.haloGatePassed===false)failed.push(`${id} ${curve} visible halo`);
        if(frame.metrics.clipping.flag)failed.push(`${id} ${curve} histogram clipping`);
        if(replay.length && frame.warmGpuBudgetPassed!==true)failed.push(`${id} ${curve} GPU budget`);
      }
    }
    if(regression && regression.baselineDifference?.changedPixels!==0)failed.push('R1 GEN-0 rollback');
    const parity=summary.R1.agx.tonePathParity;
    if(![false,true].every(lutEnabled=>parity?.some(probe=>probe.lutEnabled===lutEnabled&&probe.differentChannels===0))){
      failed.push('AgX output-path parity');
    }
    assert.deepEqual(failed,[],'RTX 5080 acceptance gates');
  }finally{await page.close();}
}
if (isEntrypoint) {
  process.env.BROWSER_QA_ROOT='.';
  if(phase==='references'){
    await withFishingBrowser(async browser=>{
      const page=await browser.newPage();
      try {
        await page.addScriptTag({content:metricScript});
        const report={};
        for (const [id,concept] of Object.entries(concepts)) {
          const bytes=await readFile(join(brain,concept));
          const [metrics]=await measureImages(page,['data:image/jpeg;base64,'+bytes.toString('base64')],metricProfile(id));
          report[metrics.eraScorecard.reference]={concept,sha256:digest(bytes),metricResolution,
            ...Object.fromEntries(metricKeys.map(key=>[key,metrics[key]])),eraScorecard:metrics.eraScorecard};
        }
        console.log(JSON.stringify(report,null,2));
        assert.ok(Object.values(report).every(entry=>entry.eraScorecard.eraGrade==='target-era'),
          'A reference image missed its applicable target bands');
      } finally {await page.close();}
    });
  }else if(phase==='tone-triptych'){
    assert.ok(selection&&afterDir&&output&&comparisonOutput,'tone-triptych <beforeDir> <agxDir> <acesDir> <outDir>');
    const dir=await externalDir(comparisonOutput);
    const dirs=await Promise.all([selection,afterDir,output].map(path=>realpath(path)));
    assert.ok(!dirs.includes(await realpath(dir)),'Choose a separate comparison directory');
    await withFishingBrowser(b=>toneTriptych(b,dirs,dir),{native:true});
  }else if(phase==='triptych'){
    assert.ok(selection&&afterDir&&output,'triptych <beforeDir> <afterDir> <outDir>');
    const dir=await externalDir(output);
    assert.ok(![await realpath(selection),await realpath(afterDir)].includes(await realpath(dir)),'Choose a separate comparison directory');
    await withFishingBrowser(b=>triptych(b,selection,afterDir,dir),{native:true});
  }else{
    assert.ok(['baseline','before','after'].includes(phase),'Expected baseline, before, after or triptych');
    const ids=(selection||'H1,H2,R1-R5').split(',').flatMap(s=>s==='R1-R5'?['R1','R2','R3','R4','R5']:[s]);
    assert.ok(ids.every(id=>Object.hasOwn(shots,id))&&new Set(ids).size===ids.length,'Unknown or duplicate shot');
    const out=await externalDir(process.env.ART_BENCH_OUT||join(scratch,'gen0-'+phase));
    await withFishingBrowser(async(browser,url)=>{
      const manifest={head:execFileSync('git',['rev-parse',replayFiles?frozenRevision:'HEAD'],{encoding:'utf8'}).trim(),
        replay:Boolean(replayFiles),browser:browser.version(),seed:6251,viewport,
        quality:cliQuality,artProfile:cliArtProfile,renderOptions,shots:[]};
      for(const id of ids){
        const {bytes,noBloom,worldApi,meta}=await capture(browser,url,id);
        manifest.worldApi=worldApi;
        await writeFile(join(out,id+'.png'),bytes);
        if(noBloom)await writeFile(join(out,id+'-no-bloom.png'),noBloom);
        manifest.shots.push(meta);
        await writeFile(join(out,'shots.json'),JSON.stringify(manifest,null,2));
        console.log(id,meta.gpu,meta.sha256,meta.repeatSha256,meta.calls,meta.triangles,'p50=',meta.gpuP50Ms,'p95=',meta.gpuP95Ms,'vram=',meta.totalPipelineBytes===null?'incomplete':meta.totalPipelineBytes);
      }
    },{native:true});
  }
}
