import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChunkPipeline } from '../src/chunk-pipeline.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

test('Wave 25: chunk-pipeline unthrottles upload while coverHidden=true and restores 1-variant/frame when coverHidden=false', async () => {
  let nowMs = 0;
  let coverHidden = true;
  const scheduler = createFrameBudgetScheduler({ now: () => nowMs, frameBudgetMs: 16.6 });
  let uploadedCount = 0;
  const pipeline = createChunkPipeline({
    scheduler,
    useWorker: false,
    useSlicedPipeline: true,
    maxUploadBytesPerFrame: 1024,
    maxMaterialVariantsPerFrame: 1,
    isCoverHidden: () => coverHidden,
    stageSteps: [
      ({ staged, queueUpload }) => {
        for (let i = 0; i < 12; i++) {
          queueUpload({ bytes: 512, materialVariants: 1, upload: () => { uploadedCount++; } });
        }
        staged.entry = { key: '-4_1' };
        return 'done';
      },
    ],
    onPublish: (_key, staged) => staged.entry,
  });

  const p = pipeline.requestChunk(
    '-4_1',
    { key: '-4_1', terrain: { resolution: 2, size: 16, heights: [0, 0, 0, 0] } },
    { priority: 'visible' },
  );
  await Promise.resolve();
  await Promise.resolve();
  // One single frame budget drain should upload all 12 variants while coverHidden=true
  scheduler.beginFrame(nowMs);
  scheduler.drainBudget('chunks', { budgetMs: 40 });
  const result = await p;
  assert.equal(result.key, '-4_1');
  assert.equal(uploadedCount, 12);

  // Flip coverHidden=false and verify throttling (1 variant per frame) is restored
  coverHidden = false;
  uploadedCount = 0;
  const p2 = pipeline.requestChunk(
    '-4_0',
    { key: '-4_0', terrain: { resolution: 2, size: 16, heights: [0, 0, 0, 0] } },
    { priority: 'visible' },
  );
  await Promise.resolve();
  await Promise.resolve();
  nowMs += 16.6;
  scheduler.beginFrame(nowMs);
  scheduler.drainBudget('chunks', { budgetMs: 40 });
  assert.equal(uploadedCount, 1, 'When coverHidden=false, neighbor upload must be throttled to 1 variant/frame');
  // Drain remaining frames to finish cleanly
  for (let i = 0; i < 20 && uploadedCount < 12; i++) {
    nowMs += 16.6;
    scheduler.beginFrame(nowMs);
    scheduler.drainBudget('chunks', { budgetMs: 40 });
  }
  await p2;
  assert.equal(uploadedCount, 12);
});

test('Wave 25: index.html, public-esm, world.mjs and app.mjs eliminate welcome congestion & duplicate fetches', () => {
  const html = readFileSync(join(rootDir, 'index.html'), 'utf8');
  const esm = readFileSync(join(rootDir, 'scripts', 'lib', 'public-esm.mjs'), 'utf8');
  const world = readFileSync(join(rootDir, 'src', 'world.mjs'), 'utf8');
  const app = readFileSync(join(rootDir, 'src', 'app.mjs'), 'utf8');

  assert.doesNotMatch(html, /city-sans\.css"\s+media="print"\s+onload="this\.media='all'"/);
  assert.match(app, /ensureCityFontStylesheet\(\)/);
  assert.doesNotMatch(html, /rel="preload"\s+href="\.\/data\/pois\.runtime\.json"/);
  assert.doesNotMatch(html, /rel="preload"\s+href="\.\/data\/environment-objects\.json"/);
  assert.doesNotMatch(html, /rel="preload"\s+href="\.\/data\/texture-manifest\.json"/);
  assert.match(esm, /html\.includes\(styleTag\)/);
  assert.match(world, /isCoverHidden:\(\)=>Boolean\(welcomePreview&&!welcomeCoverRevealed\)/);
  assert.match(world, /if\(welcomePreview&&!welcomeCoverRevealed\)return;/);
  assert.match(world, /const ensureJuzizhouFireworks=\(\)=>\{\s*if\(welcomePreview\)return null;/);
  assert.doesNotMatch(app, /void fetch\('\.\/data\/far-skyline\.json'\)/);
  assert.match(app, /budgetController:createAdaptiveStartupBudget\(\{minBudgetMs:12,maxBudgetMs:16/);
  assert.match(app, /runAfterWelcomeReady\(\(\)=>\{[\s\S]*?queueBackgroundCatalogs\(\);/);
});
