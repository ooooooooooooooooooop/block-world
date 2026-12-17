import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import {
  ART_BENCH_QUALITY_TIERS,
  parseArtBenchArgs,
  percentile,
  summarizeGpuSamples,
  summarizeMemoryEvidence,
} from '../scripts/art-bench.mjs';
import {
  DEFAULT_REPO_ROOT,
  GEN9_LOOP_DEFAULTS,
  GEN9_MASKS,
  GEN9_SHOTS,
  GEN9_SHOT_IDS,
  GEN9_STILL_VIEWPORT,
  assertExternalOutputDir,
  assertHardwareRenderer,
  buildFfmpegLoopArgs,
  buildGen9Manifest,
  buildShotScorecard,
  parseGen9Args,
  summarizeMemoryEvidence as summarizeGen9MemoryEvidence,
  withLoopFramesDir,
} from '../scripts/gen9-photo-loop.mjs';

test('6-card camera table defines H1/H2/R1/R2/R3/R4 with valid rigs and 2560x1440 still viewport', () => {
  assert.deepEqual(GEN9_SHOT_IDS, ['H1', 'H2', 'R1', 'R2', 'R3', 'R4']);
  assert.deepEqual(Object.keys(GEN9_SHOTS), ['H1', 'H2', 'R1', 'R2', 'R3', 'R4']);
  assert.deepEqual(GEN9_STILL_VIEWPORT, { width: 2560, height: 1440 });
  assert.equal(GEN9_LOOP_DEFAULTS.fps, 30);
  assert.equal(GEN9_LOOP_DEFAULTS.durationSec, 5.5);
  assert.equal(GEN9_LOOP_DEFAULTS.frames, 165);
  assert.equal(GEN9_LOOP_DEFAULTS.fileName, 'gen9-loop-5.5s.mp4');

  for (const id of GEN9_SHOT_IDS) {
    const shot = GEN9_SHOTS[id];
    assert.equal(shot.id, id);
    assert.ok(typeof shot.name === 'string' && shot.name.length > 0);
    assert.equal(shot.landing.length, 2);
    assert.ok(shot.landing.every(Number.isFinite));
    assert.equal(shot.eye.length, 3);
    assert.ok(shot.eye.every(Number.isFinite));
    assert.equal(shot.target.length, 3);
    assert.ok(shot.target.every(Number.isFinite));
    assert.ok(shot.fov > 20 && shot.fov < 100, `${id} fov out of bounds`);
    assert.ok(shot.hour >= 0 && shot.hour < 24, `${id} hour out of bounds`);
    assert.ok(['clear', 'rain'].includes(shot.weather), `${id} unexpected weather`);
    assert.ok(Number.isInteger(shot.ticks) && shot.ticks > 0);
    assert.ok(GEN9_MASKS[id]?.lit && GEN9_MASKS[id]?.shade, `${id} missing M2 mask`);
  }
});

test('art-bench.mjs CLI parser supports --art-profile and --quality with backward-compatible defaults', () => {
  assert.deepEqual(ART_BENCH_QUALITY_TIERS, ['ultra', 'high', 'medium', 'low']);

  // Backward-compatible defaults when new flags are omitted
  const defaults = parseArtBenchArgs(['after', 'H1,H2']);
  assert.equal(defaults.quality, 'high');
  assert.equal(defaults.artProfile, null);
  assert.deepEqual(defaults.positionals, ['after', 'H1,H2']);
  assert.equal(defaults.extended, false);

  // Explicit --art-profile and --quality (both space and = forms)
  const g4 = parseArtBenchArgs([
    'after',
    'H1,H2',
    '--art-profile',
    'next-gen4-preview',
    '--quality=ultra',
    '--tone-mapping',
    'agx',
    '--lut=on',
    '--bloom',
    'on',
  ]);
  assert.equal(g4.artProfile, 'next-gen4-preview');
  assert.equal(g4.quality, 'ultra');
  assert.deepEqual(g4.renderOptions, {
    toneMapping: 'agx',
    lutEnabled: true,
    selectiveBloomEnabled: true,
  });
  assert.equal(g4.extended, true);

  for (const tier of ['ultra', 'high', 'medium', 'low']) {
    assert.equal(parseArtBenchArgs(['after', '--quality', tier]).quality, tier);
  }

  // Reject invalid values and unknown options
  assert.throws(() => parseArtBenchArgs(['after', '--quality', 'extreme']), /Invalid quality tier/);
  assert.throws(() => parseArtBenchArgs(['after', '--art-profile']), /Missing value/);
  assert.throws(() => parseArtBenchArgs(['after', '--art-profile=--quality']), /Missing value/);
  assert.throws(() => parseArtBenchArgs(['after', '--unknown-flag', '1']), /Unknown option/);
});

test('gen9-photo-loop.mjs CLI parser handles defaults, custom options, and invalid inputs', () => {
  const defaults = parseGen9Args([], {});
  assert.deepEqual(defaults.shotIds, ['H1', 'H2', 'R1', 'R2', 'R3', 'R4']);
  assert.equal(defaults.quality, 'ultra');
  assert.equal(defaults.artProfile, 'next-gen4-preview');
  assert.equal(defaults.loopShot, 'H2');
  assert.equal(defaults.fps, 30);
  assert.equal(defaults.durationSec, 5.5);
  assert.equal(defaults.loopFrames, 165);
  assert.deepEqual(defaults.stillViewport, { width: 2560, height: 1440 });
  assert.equal(defaults.skipLoop, false);

  const customOut = join(tmpdir(), 'gen9-custom-out');
  const custom = parseGen9Args([
    '--out', customOut,
    '--art-profile=route-b-2024',
    '--quality', 'high',
    '--shots', 'H1,R1,R4',
    '--loop-shot=H1',
    '--fps', '30',
    '--duration', '5.5',
    '--skip-loop',
    '--keep-frames',
  ]);
  assert.equal(custom.outDir, customOut);
  assert.equal(custom.artProfile, 'route-b-2024');
  assert.equal(custom.quality, 'high');
  assert.deepEqual(custom.shotIds, ['H1', 'R1', 'R4']);
  assert.equal(custom.loopShot, 'H1');
  assert.equal(custom.skipLoop, true);
  assert.equal(custom.keepFrames, true);

  assert.throws(() => parseGen9Args(['--shots', 'H1,R5']), /Unknown shot/);
  assert.throws(() => parseGen9Args(['--shots', 'H1,H1']), /Duplicate shot/);
  assert.throws(() => parseGen9Args(['--quality', 'potato']), /Invalid quality tier/);
  assert.throws(() => parseGen9Args(['--fps', '0']), /Invalid positive integer/);
  assert.throws(() => parseGen9Args(['--duration', '-1']), /Invalid positive number/);
  assert.throws(() => parseGen9Args(['positional']), /Unexpected positional/);
});

test('path safety validation rejects repository paths and allows external scratch directories', async () => {
  const repoRoot = DEFAULT_REPO_ROOT;
  await assert.rejects(() => assertExternalOutputDir(repoRoot, { repoRoot }), /outside repository/);
  await assert.rejects(() => assertExternalOutputDir(join(repoRoot, '方块长沙'), { repoRoot }), /outside repository/);
  await assert.rejects(() => assertExternalOutputDir(join(repoRoot, '方块长沙', 'dist', 'gen9'), { repoRoot }), /outside repository/);
  await assert.rejects(() => assertExternalOutputDir(join(repoRoot, '研究资料', 'scratch'), { repoRoot }), /outside repository/);
  await assert.rejects(() => assertExternalOutputDir(resolve(repoRoot, '方块长沙', '..', '方块长沙', 'tmp'), { repoRoot }), /outside repository/);

  if (process.platform === 'win32') {
    const upperRepoSub = join(repoRoot.toUpperCase(), '方块长沙', 'out');
    await assert.rejects(() => assertExternalOutputDir(upperRepoSub, { repoRoot }), /outside repository/);
  }

  const externalScratch = join(tmpdir(), 'block-changsha-gen9-test-scratch');
  const validated = await assertExternalOutputDir(externalScratch, { repoRoot, ensureDir: false });
  assert.equal(resolve(validated), resolve(externalScratch));
});

test('hardware renderer guard rejects SwiftShader/llvmpipe and script enforces native: true', async () => {
  assert.equal(
    assertHardwareRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 5080 Direct3D11 vs_5_0 ps_5_0)'),
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 5080 Direct3D11 vs_5_0 ps_5_0)',
  );
  assert.throws(() => assertHardwareRenderer('Google SwiftShader'), /Software renderer forbidden/);
  assert.throws(() => assertHardwareRenderer('llvmpipe (LLVM 15.0.7, 256 bits)'), /Software renderer forbidden/);
  assert.throws(() => assertHardwareRenderer(''), /empty/);

  const scriptSource = await readFile(new URL('../scripts/gen9-photo-loop.mjs', import.meta.url), 'utf8');
  assert.match(scriptSource, /withFishingBrowser\([\s\S]*?,\s*\{\s*native:\s*true\s*\}\)/);
});

test('GPU p50/p95 and itemized VRAM accounting produce complete shots.json fields', () => {
  const samples = [4.0, 4.2, 4.4, 4.6, 4.8, 5.0, 5.2, 5.4, 5.6, 8.0];
  const gpu = summarizeGpuSamples(samples);
  assert.equal(gpu.count, 10);
  assert.equal(gpu.gpuP50Ms, percentile(samples, 0.5));
  assert.equal(gpu.gpuP95Ms, percentile(samples, 0.95));
  assert.ok(Math.abs(gpu.gpuP50Ms - 4.9) < 1e-9);
  assert.ok(gpu.gpuP95Ms > 6.5 && gpu.gpuP95Ms < 8.0);
  assert.deepEqual(summarizeGpuSamples([]), { count: 0, gpuP50Ms: null, gpuP95Ms: null, minMs: null, maxMs: null });

  const mem = summarizeMemoryEvidence({
    pipelineEvidence: { bytes: 48_000_000 },
    g4Evidence: {
      gi: { allocatedBytes: 6_291_456 },
      volumetric: { allocatedBytes: 4_194_304 },
      taa: { allocatedBytes: 14_745_600 },
      cloudShadows: { allocatedBytes: 1_048_576 },
      waterMicro: { allocatedBytes: 524_288 },
      cityLife: { allocatedBytes: 262_144 },
    },
    rendererMemory: { geometries: 420, textures: 95 },
  });
  assert.equal(mem.pipelineBytes, 48_000_000);
  assert.equal(mem.pipelineBytesMeasured, true);
  assert.equal(mem.g4BytesMeasured, true);
  assert.equal(mem.measured, true);
  assert.deepEqual(mem.g4AllocatedBytes, {
    gi: 6_291_456,
    volumetric: 4_194_304,
    taa: 14_745_600,
    cloudShadows: 1_048_576,
    waterMicro: 524_288,
    cityLife: 262_144,
    total: 27_066_368,
    measured: true,
  });
  assert.equal(mem.totalPipelineBytes, 75_066_368);
  assert.equal(mem.totalPipelineBytesStatus, 'measured');
  assert.deepEqual(mem.rendererMemory, { geometries: 420, textures: 95 });

  // Compatible with future WP-G4-INT pipelineEvidence.g4AllocatedBytes + pipelineEvidence.bytes
  const memWpG4Int = summarizeMemoryEvidence({
    pipelineEvidence: {
      bytes: 75_066_368,
      includesG4Bytes: true,
      g4AllocatedBytes: {
        gi: 6_291_456,
        volumetric: 4_194_304,
        taa: 14_745_600,
        cloudShadows: 1_048_576,
        waterMicro: 524_288,
        cityLife: 262_144,
      },
    },
    rendererMemory: { geometries: 10, textures: 5 },
  });
  assert.equal(memWpG4Int.measured, true);
  assert.equal(memWpG4Int.g4BytesMeasured, true);
  assert.equal(memWpG4Int.totalPipelineBytes, 75_066_368);
  assert.equal(memWpG4Int.totalPipelineBytesStatus, 'measured');

  // Explicit 0 values are recorded as measured: true (not confused with missing)
  const memMeasuredZero = summarizeMemoryEvidence({
    pipelineEvidence: {
      bytes: 12_000_000,
      g4AllocatedBytes: {
        gi: 0,
        volumetric: 0,
        taa: 0,
        cloudShadows: 0,
        waterMicro: 0,
        cityLife: 0,
      },
    },
  });
  assert.equal(memMeasuredZero.pipelineBytes, 12_000_000);
  assert.equal(memMeasuredZero.g4BytesMeasured, true);
  assert.equal(memMeasuredZero.measured, true);
  assert.deepEqual(memMeasuredZero.g4AllocatedBytes, {
    gi: 0,
    volumetric: 0,
    taa: 0,
    cloudShadows: 0,
    waterMicro: 0,
    cityLife: 0,
    total: 0,
    measured: true,
  });
  assert.equal(memMeasuredZero.totalPipelineBytes, 12_000_000);
  assert.equal(memMeasuredZero.totalPipelineBytesStatus, 'measured');

  const memAllZero = summarizeMemoryEvidence({
    pipelineEvidence: { bytes: 0 },
    g4Evidence: { gi: 0, volumetric: 0, taa: 0, cloudShadows: 0, waterMicro: 0, cityLife: 0 },
  });
  assert.equal(memAllZero.pipelineBytes, 0);
  assert.equal(memAllZero.pipelineBytesMeasured, true);
  assert.equal(memAllZero.g4BytesMeasured, true);
  assert.equal(memAllZero.measured, true);
  assert.equal(memAllZero.totalPipelineBytes, 0);

  // Missing G4 fields must stay null and measured: false (never silently coerced to 0)
  const memMissingG4 = summarizeMemoryEvidence({ pipelineEvidence: { bytes: 12_000_000 } });
  assert.equal(memMissingG4.pipelineBytes, 12_000_000);
  assert.equal(memMissingG4.pipelineBytesMeasured, true);
  assert.equal(memMissingG4.g4BytesMeasured, false);
  assert.equal(memMissingG4.measured, false);
  assert.deepEqual(memMissingG4.g4AllocatedBytes, {
    gi: null,
    volumetric: null,
    taa: null,
    cloudShadows: null,
    waterMicro: null,
    cityLife: null,
    total: null,
    measured: false,
  });
  assert.equal(memMissingG4.totalPipelineBytes, null);
  assert.equal(memMissingG4.totalPipelineBytesStatus, 'incomplete');

  const memMissingAll = summarizeMemoryEvidence({});
  assert.equal(memMissingAll.pipelineBytes, null);
  assert.equal(memMissingAll.pipelineBytesMeasured, false);
  assert.equal(memMissingAll.g4BytesMeasured, false);
  assert.equal(memMissingAll.measured, false);
  assert.equal(memMissingAll.totalPipelineBytes, null);
  assert.equal(memMissingAll.totalPipelineBytesStatus, 'incomplete');

  const memPartialG4 = summarizeMemoryEvidence({
    pipelineEvidence: { bytes: 12_000_000 },
    g4Evidence: { gi: 1024 },
  });
  assert.equal(memPartialG4.g4AllocatedBytes.gi, 1024);
  assert.equal(memPartialG4.g4AllocatedBytes.volumetric, null);
  assert.equal(memPartialG4.g4AllocatedBytes.taa, null);
  assert.equal(memPartialG4.g4AllocatedBytes.total, null);
  assert.equal(memPartialG4.g4BytesMeasured, false);
  assert.equal(memPartialG4.totalPipelineBytes, null);
  assert.equal(memPartialG4.totalPipelineBytesStatus, 'incomplete');

  const memFirstThreeOnly = summarizeMemoryEvidence({
    pipelineEvidence: { bytes: 48_000_000 },
    g4Evidence: {
      gi: 6_291_456,
      volumetric: 4_194_304,
      taa: 14_745_600,
      total: 25_231_360,
    },
  });
  assert.equal(memFirstThreeOnly.g4AllocatedBytes.gi, 6_291_456);
  assert.equal(memFirstThreeOnly.g4AllocatedBytes.volumetric, 4_194_304);
  assert.equal(memFirstThreeOnly.g4AllocatedBytes.taa, 14_745_600);
  assert.equal(memFirstThreeOnly.g4AllocatedBytes.cloudShadows, null);
  assert.equal(memFirstThreeOnly.g4AllocatedBytes.waterMicro, null);
  assert.equal(memFirstThreeOnly.g4AllocatedBytes.cityLife, null);
  assert.equal(memFirstThreeOnly.g4AllocatedBytes.total, null);
  assert.equal(memFirstThreeOnly.g4AllocatedBytes.measured, false);
  assert.equal(memFirstThreeOnly.g4BytesMeasured, false);
  assert.equal(memFirstThreeOnly.measured, false);
  assert.equal(memFirstThreeOnly.totalPipelineBytes, null);
  assert.equal(memFirstThreeOnly.totalPipelineBytesStatus, 'incomplete');

  const scorecard = buildShotScorecard({
    metrics: { eraScorecard: { version: 2, eraGrade: 'target-era' }, clipping: { flag: false } },
    webglError: 0,
    pointLights: 2,
    gpuP50Ms: gpu.gpuP50Ms,
    gpuP95Ms: gpu.gpuP95Ms,
    memory: mem,
  });
  assert.equal(scorecard.g4.webglErrorZero, true);
  assert.equal(scorecard.g4.passed, true);
  assert.equal(scorecard.eraGrade, 'target-era');

  const manifest = buildGen9Manifest({
    head: '9ce18452',
    browser: '136.0.0.0',
    config: parseGen9Args([], {}),
    shots: [
      {
        id: 'H1',
        webglError: 0,
        gpuP50Ms: gpu.gpuP50Ms,
        gpuP95Ms: gpu.gpuP95Ms,
        pipelineBytes: mem.pipelineBytes,
        g4AllocatedBytes: mem.g4AllocatedBytes,
        g4BytesMeasured: mem.g4BytesMeasured,
        totalPipelineBytes: mem.totalPipelineBytes,
        totalPipelineBytesStatus: mem.totalPipelineBytesStatus,
        memory: mem,
        scorecard,
      },
    ],
    loop: {
      file: 'gen9-loop-5.5s.mp4',
      shotId: 'H2',
      fps: 30,
      durationSec: 5.5,
      frames: 165,
      webglError: 0,
    },
  });
  assert.equal(manifest.nativeGpu, true);
  assert.equal(manifest.summary.allWebglErrorZero, true);
  assert.equal(manifest.summary.maxTotalPipelineBytes, 75_066_368);
  assert.equal(manifest.summary.maxG4AllocatedBytes, 27_066_368);
  assert.equal(manifest.summary.allMemoryMeasured, true);
  assert.equal(manifest.summary.allG4BytesMeasured, true);
  assert.equal(manifest.summary.eraGrades.H1, 'target-era');

  // Manifest preserves null when memory is unmeasured
  const unmeasuredScorecard = buildShotScorecard({
    metrics: { eraScorecard: { version: 2, eraGrade: 'target-era' }, clipping: { flag: false } },
    webglError: 0,
    pointLights: 1,
    gpuP50Ms: 3.1,
    gpuP95Ms: 4.0,
    memory: memMissingG4,
  });
  assert.equal(unmeasuredScorecard.g4.g4BytesMeasured, false);
  assert.equal(unmeasuredScorecard.g4.totalPipelineBytes, null);
  assert.equal(unmeasuredScorecard.g4.totalPipelineBytesStatus, 'incomplete');
  const unmeasuredManifest = buildGen9Manifest({
    head: '9ce18452',
    browser: '136.0.0.0',
    config: parseGen9Args([], {}),
    shots: [
      {
        id: 'H1',
        webglError: 0,
        gpuP50Ms: 3.1,
        gpuP95Ms: 4.0,
        pipelineBytes: memMissingG4.pipelineBytes,
        g4AllocatedBytes: memMissingG4.g4AllocatedBytes,
        totalPipelineBytes: memMissingG4.totalPipelineBytes,
        memory: memMissingG4,
        scorecard: unmeasuredScorecard,
      },
    ],
  });
  assert.equal(unmeasuredManifest.summary.maxTotalPipelineBytes, null);
  assert.equal(unmeasuredManifest.summary.maxG4AllocatedBytes, null);
  assert.equal(unmeasuredManifest.summary.allMemoryMeasured, false);
  assert.equal(unmeasuredManifest.summary.allG4BytesMeasured, false);
});

test('summarizeMemoryEvidence aggregates all 6 G4 providers consistently across art-bench.mjs and gen9-photo-loop.mjs', () => {
  const sixProviders = {
    gi: 6_291_456,
    volumetric: 4_194_304,
    taa: 14_745_600,
    cloudShadows: 1_048_576,
    waterMicro: 524_288,
    cityLife: 262_144,
  };
  const expectedG4Total =
    sixProviders.gi
    + sixProviders.volumetric
    + sixProviders.taa
    + sixProviders.cloudShadows
    + sixProviders.waterMicro
    + sixProviders.cityLife;

  const pipelineEvidence = {
    bytes: 48_000_000,
    includesG4Bytes: false,
    g4AllocatedBytes: { ...sixProviders, total: expectedG4Total },
  };
  const rendererMemory = { geometries: 420, textures: 95 };

  for (const summarize of [summarizeMemoryEvidence, summarizeGen9MemoryEvidence]) {
    const res = summarize({ pipelineEvidence, rendererMemory });
    assert.equal(res.pipelineBytes, 48_000_000);
    assert.equal(res.pipelineBytesMeasured, true);
    assert.equal(res.g4BytesMeasured, true);
    assert.equal(res.measured, true);
    assert.equal(res.totalPipelineBytes, 48_000_000 + expectedG4Total);
    assert.equal(res.totalPipelineBytesStatus, 'measured');
    assert.deepEqual(res.g4AllocatedBytes, {
      ...sixProviders,
      total: expectedG4Total,
      measured: true,
    });

    const partial = summarize({
      pipelineEvidence: {
        bytes: 48_000_000,
        includesG4Bytes: false,
        g4AllocatedBytes: {
          gi: sixProviders.gi,
          volumetric: sixProviders.volumetric,
          taa: sixProviders.taa,
          cloudShadows: sixProviders.cloudShadows,
        },
      },
    });
    assert.equal(partial.g4BytesMeasured, false);
    assert.equal(partial.measured, false);
    assert.equal(partial.g4AllocatedBytes.total, null);
    assert.equal(partial.totalPipelineBytes, null);
    assert.equal(partial.totalPipelineBytesStatus, 'incomplete');

    const allZeroSix = summarize({
      pipelineEvidence: {
        bytes: 0,
        includesG4Bytes: false,
        g4AllocatedBytes: {
          gi: 0,
          volumetric: 0,
          taa: 0,
          cloudShadows: 0,
          waterMicro: 0,
          cityLife: 0,
          total: 0,
        },
      },
    });
    assert.equal(allZeroSix.g4BytesMeasured, true);
    assert.equal(allZeroSix.measured, true);
    assert.equal(allZeroSix.g4AllocatedBytes.total, 0);
    assert.equal(allZeroSix.totalPipelineBytes, 0);
  }
});

test('ffmpeg command builder produces H.264 yuv420p 30fps x 5.5s = 165 frames arguments', () => {
  const framesPattern = join(tmpdir(), 'frames', '%04d.jpg');
  const outputPath = join(tmpdir(), 'gen9-loop-5.5s.mp4');
  const args = buildFfmpegLoopArgs({ framesPattern, outputPath, fps: 30, durationSec: 5.5 });

  assert.equal(args[args.indexOf('-framerate') + 1], '30');
  assert.equal(args[args.indexOf('-i') + 1], framesPattern);
  assert.equal(args[args.indexOf('-frames:v') + 1], '165');
  assert.ok(args.includes('-an'));
  assert.equal(args[args.indexOf('-c:v') + 1], 'libx264');
  assert.equal(args[args.indexOf('-pix_fmt') + 1], 'yuv420p');
  assert.equal(args[args.indexOf('-colorspace') + 1], 'bt709');
  assert.equal(args.at(-1), outputPath);

  assert.throws(() => buildFfmpegLoopArgs({ framesPattern: '', outputPath }), /framesPattern/);
  assert.throws(() => buildFfmpegLoopArgs({ framesPattern, outputPath: '' }), /outputPath/);
});

test('withLoopFramesDir isolates per-run mkdtemp directory and never deletes pre-existing directories or files', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'gen9-frames-safety-'));
  const preExistingFramesDir = join(outDir, '_gen9-loop-frames');
  const preExistingFile = join(preExistingFramesDir, 'important.txt');
  const userFile = join(outDir, 'user-keep.txt');
  try {
    await mkdir(preExistingFramesDir, { recursive: true });
    await writeFile(preExistingFile, 'keep-me');
    await writeFile(userFile, 'do-not-delete');

    let capturedDir = null;
    await withLoopFramesDir(outDir, { keepFrames: false }, async (framesDir) => {
      capturedDir = framesDir;
      assert.equal(dirname(framesDir), outDir);
      assert.ok(basename(framesDir).startsWith('.gen9-frames-'));
      assert.notEqual(framesDir, preExistingFramesDir);
      await writeFile(join(framesDir, '0000.jpg'), 'frame-0');
    });
    assert.equal(existsSync(capturedDir), false);
    assert.equal(await readFile(preExistingFile, 'utf8'), 'keep-me');
    assert.equal(await readFile(userFile, 'utf8'), 'do-not-delete');

    let failedDir = null;
    await assert.rejects(
      () => withLoopFramesDir(outDir, { keepFrames: false }, async (framesDir) => {
        failedDir = framesDir;
        await writeFile(join(framesDir, '0000.jpg'), 'frame-0');
        throw new Error('simulated failure');
      }),
      /simulated failure/,
    );
    assert.equal(existsSync(failedDir), false);
    assert.equal(await readFile(preExistingFile, 'utf8'), 'keep-me');

    let keptDir = null;
    await withLoopFramesDir(outDir, { keepFrames: true }, async (framesDir) => {
      keptDir = framesDir;
      await writeFile(join(framesDir, '0000.jpg'), 'kept-frame');
    });
    assert.equal(existsSync(keptDir), true);
    assert.equal(await readFile(join(keptDir, '0000.jpg'), 'utf8'), 'kept-frame');

    const scriptSource = await readFile(new URL('../scripts/gen9-photo-loop.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(scriptSource, /_gen9-loop-frames/);
    assert.match(scriptSource, /mkdtemp\(join\(outDir,\s*'\.gen9-frames-'\)\)/);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
