import { resolvePython } from './helpers/python.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectAudioGuideTargets } from '../scripts/lib/pack2-validator.mjs';
import {
  REFERENCE_DETAIL_HINTS,
  REFERENCE_PROMPT_SUFFIX,
  backendFlag,
  buildMagpieGenerateArgs,
  buildRawCandidateFilename,
  buildReferencePrompt,
  computeReferenceCacheKey,
  generateViaMagpie,
  parseFlags,
  parseMagpieImageResponse,
  resolveModelSpec,
  resolveReferenceImagesForItems,
  selectedRunItems,
} from '../scripts/generate-poi-visuals.mjs';
import {
  PILOT_POSTCARD_IDS,
  PILOT_STAMP_IDS,
  POI_VISUALS_CONTENT_SCOPE,
  POI_VISUALS_SCHEMA_VERSION,
  buildPoiVisualsCatalog,
} from '../scripts/lib/poi-visuals-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const records = JSON.parse(readFileSync(path.join(ROOT, 'data', 'pois.json'), 'utf8')).records;
const narratives = JSON.parse(readFileSync(path.join(ROOT, 'data', 'poi-narratives.json'), 'utf8')).byId;
const catalog = buildPoiVisualsCatalog(records, narratives);

test('pack4 清册精确 80 明信片 + 39 朱印，并与包 2 目标 ID 100% 对齐', () => {
  const targets = selectAudioGuideTargets(records, { limit: 80 });
  assert.equal(POI_VISUALS_SCHEMA_VERSION, 1);
  assert.equal(POI_VISUALS_CONTENT_SCOPE, 'expressive-visual-only');
  assert.equal(catalog.postcards.length, 80);
  assert.equal(catalog.stamps.length, 39);
  assert.deepEqual(catalog.postcards.map((item) => item.id), targets.map((item) => item.id));
  assert.deepEqual(catalog.stamps.map((item) => item.id), targets.slice(0, 39).map((item) => item.id));
  assert.equal(new Set(catalog.postcards.map((item) => item.safeId)).size, 80);
  assert.equal(new Set(catalog.stamps.map((item) => item.safeId)).size, 39);
  assert.ok(catalog.postcards.slice(0, 39).every((item) => item.tier === 1));
  assert.ok(catalog.postcards.slice(39).every((item) => item.tier === 2));
  assert.ok(catalog.stamps.every((item) => item.tier === 1));
  for (const id of PILOT_POSTCARD_IDS) assert.ok(catalog.postcards.some((item) => item.id === id), id);
  for (const id of PILOT_STAMP_IDS) assert.ok(catalog.stamps.some((item) => item.id === id), id);
});

test('pack4 尺寸、双候选与禁文字 Prompt 约束完整，caption 不含事实服务信息', () => {
  for (const item of catalog.postcards) {
    assert.equal(item.size, '1536x1024');
    assert.equal(item.targetWidth, 640);
    assert.equal(item.targetHeight, 426);
    assert.equal(item.candidateHints.length, 2);
    assert.match(item.prompt, /cozy pixel-art watercolor travel postcard illustration/);
    assert.match(item.prompt, /严禁出现任何文字、字母、汉字、数字、水印、招牌文字/);
    assert.match(item.prompt, /严禁白边、画框、边框/);
    assert.match(item.prompt, /不宣称实景测绘/);
    assert.doesNotMatch(item.caption, /坐标|票价|门票|营业时间|开放时间|\d{1,2}[:：]\d{2}/);
  }
  for (const item of catalog.stamps) {
    assert.equal(item.size, '1024x1024');
    assert.equal(item.targetWidth, 128);
    assert.equal(item.targetHeight, 128);
    assert.equal(item.candidateHints.length, 2);
    assert.match(item.prompt, /#b93b2e/);
    assert.match(item.prompt, /#c84b31/);
    assert.match(item.prompt, /严格透明背景/);
    assert.match(item.prompt, /严禁任何汉字、字母、数字、书法文字、印文/);
    assert.match(item.prompt, /#1b302d/);
  }
});

test('pack4 叙事缺失时确定性降级，目标与提示约束不变', () => {
  const fallback = buildPoiVisualsCatalog(records);
  assert.deepEqual(fallback.postcards.map((item) => item.id), catalog.postcards.map((item) => item.id));
  assert.deepEqual(fallback.stamps.map((item) => item.id), catalog.stamps.map((item) => item.id));
  assert.ok(fallback.postcards.every((item) => item.prompt.includes('严禁出现任何文字')));
  assert.ok(fallback.stamps.every((item) => item.prompt.includes('严格透明背景')));
});

test('generate-poi-visuals --estimate 纯离线执行成功', () => {
  const result = spawnSync(process.execPath, ['scripts/generate-poi-visuals.mjs', '--estimate'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, OPENAI_API_KEY: '', NO_PROXY: '*', HTTP_PROXY: '', HTTPS_PROXY: '' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /80 张明信片 \+ 39 枚朱印/);
  assert.match(result.stdout, /gpt-image-2\t80\t39\t119/);
  assert.match(result.stdout, /gpt-image-2\.6-sunburst\t80\t39\t119/);
});

test('selectedRunItems 在 --kind all 配合 --ids 时同时返回明信片与朱印且不重复入队', () => {
  const shared = catalog.stamps[0];
  assert.ok(catalog.postcards.some((item) => item.id === shared.id));

  const bothDefault = selectedRunItems({ ids: shared.id });
  const bothExplicit = selectedRunItems({ kind: 'all', ids: shared.id });
  assert.equal(bothDefault.length, 2);
  assert.equal(bothExplicit.length, 2);
  assert.deepEqual(
    bothExplicit.map((item) => [item.id, item.size]),
    [[shared.id, '1536x1024'], [shared.id, '1024x1024']],
  );

  const deduped = selectedRunItems({ kind: 'all', ids: `${shared.id},${shared.safeId},${shared.id}` });
  assert.equal(deduped.length, 2);

  assert.deepEqual(
    selectedRunItems({ kind: 'postcards', ids: shared.id }).map((item) => item.size),
    ['1536x1024'],
  );
  assert.deepEqual(
    selectedRunItems({ kind: 'stamps', ids: shared.id }).map((item) => item.size),
    ['1024x1024'],
  );
});

test('Pillow 包 4 后处理 --self-test（含米白底抠图与非白角保护）离线执行成功', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const result = spawnSync(python, ['scripts/process_poi_visuals.py', '--self-test'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /全部通过/);
});

test('parseMagpieImageResponse 正确解析 inline base64、URL 回退、异步任务 ID 与错误响应', () => {
  const samplePngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');

  const inlineRes = parseMagpieImageResponse(JSON.stringify({
    isError: false,
    content: [
      { type: 'text', text: 'Generated image successfully.' },
      { type: 'image', data: samplePngBase64, mimeType: 'image/png' },
    ],
    _meta: {
      'usemagpie.ai/files': [{ url: 'http://127.0.0.1:3425/files/sample.png' }],
    },
  }));
  assert.equal(inlineRes.status, 'ready');
  assert.equal(inlineRes.source, 'base64');
  assert.equal(inlineRes.data, samplePngBase64);
  assert.equal(inlineRes.mimeType, 'image/png');
  assert.equal(inlineRes.url, 'http://127.0.0.1:3425/files/sample.png');

  const dataUrlRes = parseMagpieImageResponse({
    isError: false,
    content: [{ type: 'image', data: `data:image/png;base64,${samplePngBase64}`, mimeType: 'image/png' }],
  });
  assert.equal(dataUrlRes.status, 'ready');
  assert.equal(dataUrlRes.data, samplePngBase64);

  const urlFallbackRes = parseMagpieImageResponse(JSON.stringify({
    isError: false,
    content: [{ type: 'text', text: 'Image saved at local file endpoint.' }],
    _meta: {
      'usemagpie.ai/files': [{ url: 'http://127.0.0.1:3425/files/fallback.png', mimeType: 'image/png' }],
    },
  }));
  assert.equal(urlFallbackRes.status, 'ready');
  assert.equal(urlFallbackRes.source, 'url');
  assert.equal(urlFallbackRes.url, 'http://127.0.0.1:3425/files/fallback.png');

  const asyncFieldRes = parseMagpieImageResponse(JSON.stringify({
    isError: false,
    id: 'gen_field_001',
    content: [{ type: 'text', text: 'Still generating...' }],
  }));
  assert.equal(asyncFieldRes.status, 'pending');
  assert.equal(asyncFieldRes.id, 'gen_field_001');

  const asyncTextRes = parseMagpieImageResponse(JSON.stringify({
    isError: false,
    content: [{ type: 'text', text: 'Still generating. Call generation_result --id gen_text_002 to fetch it.' }],
  }));
  assert.equal(asyncTextRes.status, 'pending');
  assert.equal(asyncTextRes.id, 'gen_text_002');

  const asyncJsonTextRes = parseMagpieImageResponse(JSON.stringify({
    isError: false,
    content: [{ type: 'text', text: '{"generation_id":"gen_json_003","status":"running"}' }],
  }));
  assert.equal(asyncJsonTextRes.status, 'pending');
  assert.equal(asyncJsonTextRes.id, 'gen_json_003');

  const errorRes = parseMagpieImageResponse(JSON.stringify({
    isError: true,
    content: [{ type: 'text', text: 'invalid background: transparent is unsupported for this model' }],
  }));
  assert.equal(errorRes.status, 'error');
  assert.equal(errorRes.unsupportedBackground, true);
  assert.match(errorRes.message, /transparent/i);

  const genericErrorRes = parseMagpieImageResponse(JSON.stringify({
    isError: true,
    content: [{ type: 'text', text: 'gateway rate limit exceeded' }],
  }));
  assert.equal(genericErrorRes.status, 'error');
  assert.equal(genericErrorRes.unsupportedBackground, false);

  assert.throws(() => parseMagpieImageResponse('not-a-json-payload'), /合法 JSON/);
});

test('--backend magpie 模型映射与缓存目录复用规则正确', () => {
  assert.equal(backendFlag({}), 'openai');
  assert.equal(backendFlag({ backend: 'magpie' }), 'magpie');
  assert.throws(() => backendFlag({ backend: 'unknown' }), /仅支持 openai 或 magpie/);

  const implicitCodex = resolveModelSpec('gpt-image-2', { backend: 'magpie' });
  assert.equal(implicitCodex.providerModel, 'codex/gpt-image-2');
  assert.equal(implicitCodex.cacheModel, 'gpt-image-2');
  assert.equal(implicitCodex.cacheDirName, 'gpt-image-2');

  const explicitCodex = resolveModelSpec('codex/gpt-image-2', { backend: 'magpie' });
  assert.equal(explicitCodex.providerModel, 'codex/gpt-image-2');
  assert.equal(explicitCodex.cacheModel, 'codex/gpt-image-2');
  assert.equal(explicitCodex.cacheDirName, 'codex-gpt-image-2');

  const explicitWithCacheModel = resolveModelSpec('codex/gpt-image-2', {
    backend: 'magpie',
    cacheModel: 'gpt-image-2',
  });
  assert.equal(explicitWithCacheModel.providerModel, 'codex/gpt-image-2');
  assert.equal(explicitWithCacheModel.cacheModel, 'gpt-image-2');
  assert.equal(explicitWithCacheModel.cacheDirName, 'gpt-image-2');

  const openaiSpec = resolveModelSpec('gpt-image-2', { backend: 'openai' });
  assert.equal(openaiSpec.providerModel, 'gpt-image-2');
  assert.equal(openaiSpec.cacheModel, 'gpt-image-2');
  assert.equal(openaiSpec.cacheDirName, 'gpt-image-2');
});

test('generateViaMagpie 离线 mock 覆盖异步轮询、URL 回退、透明背景降级与重试', async () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
  const pngBase64 = pngBytes.toString('base64');

  // 1) 瞬时报错重试 + 异步 generation_result 轮询 + base64 返回
  const calls1 = [];
  let attempt1 = 0;
  const res1 = await generateViaMagpie({
    prompt: 'test postcard prompt',
    model: 'gpt-image-2',
    size: '1536x1024',
    quality: 'high',
    background: 'opaque',
    retryBaseDelayMs: 0,
    pollIntervalMs: 0,
    execMagpie: async (args) => {
      calls1.push(args);
      attempt1 += 1;
      if (attempt1 === 1) throw new Error('temporary gateway timeout');
      if (attempt1 === 2) {
        return JSON.stringify({
          isError: false,
          content: [{ type: 'text', text: 'Still running, check generation_result --id job_42' }],
        });
      }
      return JSON.stringify({
        isError: false,
        content: [{ type: 'image', data: pngBase64, mimeType: 'image/png' }],
      });
    },
  });
  assert.equal(res1.backend, 'magpie');
  assert.equal(res1.providerModel, 'codex/gpt-image-2');
  assert.equal(res1.transparentFallback, false);
  assert.deepEqual(res1.bytes, pngBytes);
  assert.equal(calls1[0][1], 'generate_image');
  assert.ok(calls1[0].includes('codex/gpt-image-2'));
  assert.deepEqual(calls1[2], ['tool', 'generation_result', '--id', 'job_42', '--json']);

  // 2) transparent 拒绝降级为 opaque + URL 回退下载
  const calls2 = [];
  const fetchedUrls = [];
  const res2 = await generateViaMagpie({
    prompt: 'test stamp prompt',
    model: 'codex/gpt-image-2',
    size: '1024x1024',
    quality: 'high',
    background: 'transparent',
    retryBaseDelayMs: 0,
    pollIntervalMs: 0,
    execMagpie: async (args) => {
      calls2.push(args);
      if (args.includes('transparent')) {
        return JSON.stringify({
          isError: true,
          content: [{ type: 'text', text: 'transparent background is not supported' }],
        });
      }
      return JSON.stringify({
        isError: false,
        content: [{ type: 'text', text: 'ready at url' }],
        _meta: {
          'usemagpie.ai/files': [{ url: 'http://127.0.0.1:3425/files/stamp.png' }],
        },
      });
    },
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      return { ok: true, status: 200, arrayBuffer: async () => pngBytes };
    },
  });
  assert.equal(res2.transparentFallback, true);
  assert.equal(res2.requestedBackground, 'transparent');
  assert.equal(res2.background, 'opaque');
  assert.deepEqual(res2.bytes, pngBytes);
  assert.deepEqual(fetchedUrls, ['http://127.0.0.1:3425/files/stamp.png']);
  assert.equal(calls2.length, 2);
  assert.ok(calls2[0].includes('transparent'));
  assert.ok(calls2[1].includes('opaque'));
});

test('generate-poi-visuals 参考图模式：参数解析、缺图报错、Prompt 拼装、SHA 缓存键与 magpie --reference_images', async () => {
  const parsed = parseFlags(['run', '--backend', 'magpie', '--ids', 'cs-prd-4bedd46839,photo:ifs-pair', '--reference-dir', '.openai-cache/pixel-iso-drafts']);
  assert.equal(parsed.positional, 'run');
  assert.equal(parsed.flags.backend, 'magpie');
  assert.equal(parsed.flags.ids, 'cs-prd-4bedd46839,photo:ifs-pair');
  assert.equal(parsed.flags['reference-dir'], '.openai-cache/pixel-iso-drafts');

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack4-ref-test-'));
  try {
    const targetItems = selectedRunItems({ kind: 'postcards', ids: 'cs-prd-4bedd46839,photo:ifs-pair' });
    assert.equal(targetItems.length, 2);
    assert.throws(
      () => resolveReferenceImagesForItems(targetItems, tmpDir),
      /缺少参考图/,
    );

    const ref1 = path.join(tmpDir, 'cs-prd-4bedd46839.png');
    const ref2 = path.join(tmpDir, 'photo-ifs-pair.png');
    writeFileSync(ref1, Buffer.from('synthetic-draft-1'));
    writeFileSync(ref2, Buffer.from('synthetic-draft-2'));

    const refMap = resolveReferenceImagesForItems(targetItems, tmpDir);
    assert.equal(refMap.size, 2);
    const expectedSha1 = createHash('sha256').update(Buffer.from('synthetic-draft-1')).digest('hex');
    assert.equal(refMap.get('cs-prd-4bedd46839').sha256, expectedSha1);

    const basePrompt = targetItems[0].prompt;
    const refPrompt = buildReferencePrompt(basePrompt, ref1);
    assert.ok(refPrompt.includes(REFERENCE_PROMPT_SUFFIX));
    assert.ok(!basePrompt.includes(REFERENCE_PROMPT_SUFFIX), '不得修改基础目录原 Prompt');

    const keyNoRef = computeReferenceCacheKey({ prompt: basePrompt, model: 'gpt-image-2', quality: 'high', background: 'opaque' });
    const keyWithRef = computeReferenceCacheKey({ prompt: refPrompt, model: 'gpt-image-2', quality: 'high', background: 'opaque', referenceSha256: expectedSha1 });
    assert.notEqual(keyNoRef, keyWithRef);

    const nameNoRef = buildRawCandidateFilename('photo-ifs-pair', 1, null);
    const nameWithRef = buildRawCandidateFilename('photo-ifs-pair', 1, expectedSha1);
    assert.equal(nameNoRef, 'photo-ifs-pair-c1.png');
    assert.equal(nameWithRef, `photo-ifs-pair-c1-ref-${expectedSha1.slice(0, 12)}.png`);

    const cliArgs = buildMagpieGenerateArgs({
      prompt: refPrompt,
      model: 'codex/gpt-image-2',
      size: '1536x1024',
      quality: 'high',
      background: 'opaque',
      referenceImage: ref1,
    });
    const refFlagIdx = cliArgs.indexOf('--reference_images');
    assert.ok(refFlagIdx >= 0 && cliArgs[refFlagIdx + 1] === ref1);

    const recorded = [];
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x09]);
    await generateViaMagpie({
      prompt: refPrompt,
      model: 'gpt-image-2',
      size: '1536x1024',
      quality: 'high',
      background: 'opaque',
      referenceImage: ref1,
      retryBaseDelayMs: 0,
      pollIntervalMs: 0,
      execMagpie: async (args) => {
        recorded.push(args);
        return JSON.stringify({
          isError: false,
          content: [{ type: 'image', data: pngBytes.toString('base64'), mimeType: 'image/png' }],
        });
      },
    });
    assert.equal(recorded.length, 1);
    assert.ok(recorded[0].includes('--reference_images'));
    assert.ok(recorded[0].includes(ref1));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('process_poi_visuals.py --ids 局部合并更新指定明信片，同时原样保留其余明信片、朱印与 silhouettes', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack4-partial-merge-'));
  try {
    const cacheDir = path.join(tmpDir, 'cache');
    const assetsDir = path.join(tmpDir, 'assets', 'ui');
    const previewDir = path.join(tmpDir, 'preview');
    const manifestFile = path.join(tmpDir, 'poi-visuals.json');
    const rawPostcardsDir = path.join(cacheDir, 'raw', 'postcards', 'gpt-image-2');
    mkdirSync(rawPostcardsDir, { recursive: true });
    mkdirSync(assetsDir, { recursive: true });

    const seedManifest = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      factualSource: 'pois.json+PHOTO_LOOKOUTS',
      aliases: { 'scene:osm:way/527545453': 'photo:ifs-pair' },
      postcards: [
        { id: 'cs-prd-4bedd46839', name: '爱晚亭', path: 'assets/ui/postcards/cs-prd-4bedd46839.webp', width: 640, height: 426, bytes: 12345, sha256: 'keep-postcard-sha' },
        { id: 'photo:ifs-pair', name: '国金双塔同框', path: 'assets/ui/postcards/photo-ifs-pair.webp', width: 640, height: 426, bytes: 11111, sha256: 'old-ifs-sha' },
      ],
      stamps: [
        { id: 'cs-a-2025-0022', name: '长沙天心阁', path: 'assets/ui/stamps/cs-a-2025-0022.webp', width: 128, height: 128, bytes: 4321, sha256: 'keep-stamp-sha' },
      ],
      silhouettes: [
        { id: 'cs-prd-4bedd46839', name: '爱晚亭', path: 'assets/ui/silhouettes/cs-prd-4bedd46839.webp', width: 128, height: 128, bytes: 1024, sha256: 'keep-silhouette-sha' },
      ],
    };
    writeFileSync(manifestFile, JSON.stringify(seedManifest, null, 2));

    // Use python Pillow to create a synthetic 1536x1024 ref candidate PNG inside tmpDir
    const genPng = spawnSync(python, [
      '-c',
      `from PIL import Image, ImageDraw; img = Image.new('RGB', (1536, 1024), '#c8a882'); d = ImageDraw.Draw(img); d.rectangle((200, 180, 1300, 920), fill='#3b6680'); img.save(r'''${path.join(rawPostcardsDir, 'photo-ifs-pair-c1-ref-abcdef123456.png')}''')`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(genPng.status, 0, genPng.stderr || genPng.stdout);

    const run = spawnSync(python, [
      'scripts/process_poi_visuals.py',
      '--pack',
      '--ids', 'photo:ifs-pair',
      '--postcard-model', 'gpt-image-2',
      '--cache-dir', cacheDir,
      '--assets-dir', assetsDir,
      '--manifest-file', manifestFile,
      '--preview-dir', previewDir,
    ], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);

    const updated = JSON.parse(readFileSync(manifestFile, 'utf8'));
    assert.deepEqual(updated.silhouettes, seedManifest.silhouettes);
    assert.deepEqual(updated.stamps, seedManifest.stamps);
    assert.deepEqual(updated.postcards[0], seedManifest.postcards[0]);

    const ifsEntry = updated.postcards[1];
    assert.equal(ifsEntry.id, 'photo:ifs-pair');
    assert.equal(ifsEntry.width, 640);
    assert.equal(ifsEntry.height, 426);
    assert.notEqual(ifsEntry.sha256, 'old-ifs-sha');
    const writtenWebp = readFileSync(path.join(assetsDir, 'postcards', 'photo-ifs-pair.webp'));
    assert.ok(writtenWebp.length <= 110 * 1024);
    assert.equal(ifsEntry.bytes, writtenWebp.length);
    assert.equal(ifsEntry.sha256, createHash('sha256').update(writtenWebp).digest('hex'));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('generate-pixel-iso.py --dump-ids 对齐 39 全套朱印地标与 6 游线横幅，--silhouettes 隔离写出 128x128 无损 WebP 并保留 manifest 既有字段', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const dump = spawnSync(python, ['scripts/generate-pixel-iso.py', '--dump-ids'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(dump.status, 0, dump.stderr || dump.stdout);
  const ids = JSON.parse(dump.stdout);
  assert.equal(ids.length, 39);
  const stampById = new Map(catalog.stamps.map((item) => [item.id, item]));
  assert.equal(new Set(ids.map((row) => row.id)).size, 39);
  for (const row of ids) {
    const match = stampById.get(row.id);
    assert.ok(match, `未知朱印地标 ID：${row.id}`);
    assert.equal(row.safeId, match.safeId);
    assert.equal(row.name, match.name);
  }

  const dumpBanners = spawnSync(python, ['scripts/generate-pixel-iso.py', '--dump-banners'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(dumpBanners.status, 0, dumpBanners.stderr || dumpBanners.stdout);
  const bannerIds = JSON.parse(dumpBanners.stdout);
  assert.deepEqual(
    bannerIds.map((row) => row.id),
    ['orange-isle', 'yuelu-mountain', 'yanghu-wetland', 'houhu-art-park', 'hunan-botanical', 'meixi-lake'],
  );

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pixel-iso-sil-test-'));
  try {
    const draftsDir = path.join(tmpDir, 'drafts');
    const silDir = path.join(tmpDir, 'silhouettes');
    const manifestFile = path.join(tmpDir, 'poi-visuals.json');
    const seed = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      factualSource: 'pois.json+PHOTO_LOOKOUTS',
      aliases: { a: 'b' },
      postcards: [{ id: 'keep-p', sha256: 'abc' }],
      stamps: [{ id: 'keep-s', sha256: 'def' }],
    };
    writeFileSync(manifestFile, JSON.stringify(seed, null, 2));

    const run = spawnSync(python, [
      'scripts/generate-pixel-iso.py',
      '--drafts-only',
      '--silhouettes',
      '--verify',
      '--drafts-dir', draftsDir,
      '--silhouettes-dir', silDir,
      '--manifest-file', manifestFile,
    ], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /drafts=46, silhouettes=39/);
    const merged = JSON.parse(readFileSync(manifestFile, 'utf8'));
    assert.deepEqual(merged.postcards, seed.postcards);
    assert.deepEqual(merged.stamps, seed.stamps);
    assert.deepEqual(merged.aliases, seed.aliases);
    assert.equal(merged.silhouettes.length, 39);
    for (const entry of merged.silhouettes) {
      assert.equal(entry.width, 128);
      assert.equal(entry.height, 128);
      assert.ok(entry.bytes <= 16 * 1024);
    }
    const generatedBanners = readdirSync(path.join(draftsDir, 'banners')).sort();
    assert.deepEqual(
      generatedBanners,
      bannerIds.map((row) => `${row.safeId}.png`).sort(),
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildReferencePrompt 对 4 个精修地标在参考图模式下追加细节提示，纯文生图模式与其他地标不受影响', () => {
  const expectedIds = ['cs-prd-7e7dbeef49', 'photo:ifs-pair', 'photo:heiwado', 'cs-prd-fccc3ef517'];
  assert.deepEqual(Object.keys(REFERENCE_DETAIL_HINTS).sort(), [...expectedIds].sort());

  const basePrompt = 'base pixel postcard prompt';
  const refPath = '/tmp/mock-draft.png';

  for (const id of expectedIds) {
    assert.equal(buildReferencePrompt(basePrompt, null, id), basePrompt, `纯文生图模式不得附加提示：${id}`);
    const refPrompt = buildReferencePrompt(basePrompt, refPath, id);
    assert.ok(refPrompt.includes(REFERENCE_PROMPT_SUFFIX), `缺少默认参考后缀：${id}`);
    assert.ok(refPrompt.includes(REFERENCE_DETAIL_HINTS[id]), `缺少精修细节提示：${id}`);
    assert.match(refPrompt, /NOT /);
  }

  // 向后兼容 2 参数签名与非 4 地标 ID
  assert.equal(buildReferencePrompt(basePrompt, refPath), `${basePrompt}\n${REFERENCE_PROMPT_SUFFIX}`);
  assert.equal(buildReferencePrompt(basePrompt, refPath, 'cs-prd-4bedd46839'), `${basePrompt}\n${REFERENCE_PROMPT_SUFFIX}`);
});

test('process_poi_visuals.py 带 --reference-dir 仅筛选匹配本次参考图 SHA 的候选原图，屏蔽高分旧批次图', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack4-ref-sha-filter-'));
  try {
    const cacheDir = path.join(tmpDir, 'cache');
    const assetsDir = path.join(tmpDir, 'assets', 'ui');
    const previewDir = path.join(tmpDir, 'preview');
    const refDir = path.join(tmpDir, 'refs');
    const manifestFile = path.join(tmpDir, 'poi-visuals.json');
    const rawPostcardsDir = path.join(cacheDir, 'raw', 'postcards', 'gpt-image-2');
    mkdirSync(rawPostcardsDir, { recursive: true });
    mkdirSync(path.join(assetsDir, 'postcards'), { recursive: true });
    mkdirSync(refDir, { recursive: true });

    const refBytes = Buffer.from('current-reference-draft-bytes-ifs-v2');
    const refSha12 = createHash('sha256').update(refBytes).digest('hex').slice(0, 12);
    writeFileSync(path.join(refDir, 'photo-ifs-pair.png'), refBytes);

    const sentinelWebp = Buffer.from('SENTINEL-OLD-IFS-WEBP');
    writeFileSync(path.join(assetsDir, 'postcards', 'photo-ifs-pair.webp'), sentinelWebp);
    const seedManifest = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      factualSource: 'pois.json+PHOTO_LOOKOUTS',
      aliases: { 'scene:osm:way/527545453': 'photo:ifs-pair' },
      postcards: [
        { id: 'photo:ifs-pair', name: '国金双塔同框', path: 'assets/ui/postcards/photo-ifs-pair.webp', width: 640, height: 426, bytes: sentinelWebp.length, sha256: 'old-ifs-sha' },
      ],
      stamps: [],
    };
    const seedManifestText = JSON.stringify(seedManifest, null, 2);
    writeFileSync(manifestFile, seedManifestText);

    // 放入高分旧批次纯文生图与旧参考图批次候选
    const makeOldCandidates = spawnSync(python, [
      '-c',
      `from PIL import Image, ImageDraw
img = Image.new('RGB', (1536, 1024), '#223344')
d = ImageDraw.Draw(img)
for i in range(0, 1536, 48):
    d.rectangle((i, 0, i + 24, 1024), fill='#e0b070')
for j in range(0, 1024, 48):
    d.rectangle((0, j, 1536, j + 16), fill='#447799')
img.save(r'''${path.join(rawPostcardsDir, 'photo-ifs-pair-c1.png')}''')
img.save(r'''${path.join(rawPostcardsDir, 'photo-ifs-pair-c1-ref-000000000000.png')}''')`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(makeOldCandidates.status, 0, makeOldCandidates.stderr || makeOldCandidates.stdout);

    // 1) 当新参考图 SHA 候选缺失时，必须报错退出且旧 WebP 与 manifest 纹丝不动
    const missingRun = spawnSync(python, [
      'scripts/process_poi_visuals.py',
      '--pack',
      '--ids', 'photo:ifs-pair',
      '--reference-dir', refDir,
      '--postcard-model', 'gpt-image-2',
      '--cache-dir', cacheDir,
      '--assets-dir', assetsDir,
      '--manifest-file', manifestFile,
      '--preview-dir', previewDir,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    assert.notEqual(missingRun.status, 0, '缺少当前参考图 SHA 候选时必须报错退出');
    assert.deepEqual(readFileSync(path.join(assetsDir, 'postcards', 'photo-ifs-pair.webp')), sentinelWebp);
    assert.equal(readFileSync(manifestFile, 'utf8'), seedManifestText);

    // 2) 写入低分但匹配当前参考图 SHA 的候选原图，必须只选中该新候选
    const newCandidateName = `photo-ifs-pair-c1-ref-${refSha12}.png`;
    const makeNewCandidate = spawnSync(python, [
      '-c',
      `from PIL import Image
img = Image.new('RGB', (1536, 1024), '#8a9a7b')
img.save(r'''${path.join(rawPostcardsDir, newCandidateName)}''')`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(makeNewCandidate.status, 0, makeNewCandidate.stderr || makeNewCandidate.stdout);

    const okRun = spawnSync(python, [
      'scripts/process_poi_visuals.py',
      '--pack',
      '--ids', 'photo:ifs-pair',
      '--reference-dir', refDir,
      '--postcard-model', 'gpt-image-2',
      '--cache-dir', cacheDir,
      '--assets-dir', assetsDir,
      '--manifest-file', manifestFile,
      '--preview-dir', previewDir,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);

    const metrics = JSON.parse(readFileSync(path.join(previewDir, 'partial-selection-metrics.json'), 'utf8'));
    assert.equal(metrics['postcards:photo:ifs-pair'].selected, newCandidateName);
    assert.deepEqual(
      metrics['postcards:photo:ifs-pair'].candidates.map((c) => c.candidate),
      [newCandidateName],
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('process_poi_visuals.py 多 ID 局部回写若第 2 张缺图则退出码非 0 且第 1 张原有 WebP 与 manifest 零脏写', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack4-atomic-rollback-'));
  try {
    const cacheDir = path.join(tmpDir, 'cache');
    const assetsDir = path.join(tmpDir, 'assets', 'ui');
    const previewDir = path.join(tmpDir, 'preview');
    const manifestFile = path.join(tmpDir, 'poi-visuals.json');
    const rawPostcardsDir = path.join(cacheDir, 'raw', 'postcards', 'gpt-image-2');
    mkdirSync(rawPostcardsDir, { recursive: true });
    mkdirSync(path.join(assetsDir, 'postcards'), { recursive: true });

    const originalFirstWebp = Buffer.from('ORIGINAL-FIRST-POSTCARD-WEBP-BYTES');
    const firstWebpPath = path.join(assetsDir, 'postcards', 'cs-prd-4bedd46839.webp');
    writeFileSync(firstWebpPath, originalFirstWebp);

    const seedManifest = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      factualSource: 'pois.json+PHOTO_LOOKOUTS',
      aliases: { 'scene:osm:way/527545453': 'photo:ifs-pair' },
      postcards: [
        { id: 'cs-prd-4bedd46839', name: '爱晚亭', path: 'assets/ui/postcards/cs-prd-4bedd46839.webp', width: 640, height: 426, bytes: originalFirstWebp.length, sha256: 'orig-first-sha' },
        { id: 'photo:ifs-pair', name: '国金双塔同框', path: 'assets/ui/postcards/photo-ifs-pair.webp', width: 640, height: 426, bytes: 22222, sha256: 'orig-second-sha' },
      ],
      stamps: [],
    };
    const seedManifestText = JSON.stringify(seedManifest, null, 2);
    writeFileSync(manifestFile, seedManifestText);

    // 仅提供第 1 张候选，第 2 张 photo:ifs-pair 故意缺图
    const genFirst = spawnSync(python, [
      '-c',
      `from PIL import Image, ImageDraw; img = Image.new('RGB', (1536, 1024), '#c8a882'); d = ImageDraw.Draw(img); d.rectangle((100, 100, 1400, 900), fill='#3b6680'); img.save(r'''${path.join(rawPostcardsDir, 'cs-prd-4bedd46839-c1.png')}''')`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(genFirst.status, 0, genFirst.stderr || genFirst.stdout);

    const run = spawnSync(python, [
      'scripts/process_poi_visuals.py',
      '--pack',
      '--ids', 'cs-prd-4bedd46839,photo:ifs-pair',
      '--postcard-model', 'gpt-image-2',
      '--cache-dir', cacheDir,
      '--assets-dir', assetsDir,
      '--manifest-file', manifestFile,
      '--preview-dir', previewDir,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });

    assert.notEqual(run.status, 0, '第 2 张缺图时必须返回非 0 退出码');
    assert.deepEqual(readFileSync(firstWebpPath), originalFirstWebp, '失败时第 1 张原有 WebP 字节不得被改写');
    assert.equal(readFileSync(manifestFile, 'utf8'), seedManifestText, '失败时 manifest 不得被改写');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('manifest replace failure restores every packed file byte for byte', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rollback-'));
  try {
    const original = new Map([
      [`assets/postcards/${catalog.postcards[0].safeId}.webp`, Buffer.from([0xff, 0, 0x80])],
      ['manifest.json', Buffer.from('{}\n')],
      ['catalog.json', Buffer.from('old catalog')],
      ['preview/postcards-contact-sheet.png', Buffer.from([0x80, 1])],
      ['preview/selection-metrics.json', Buffer.from('old metrics')],
    ]);
    for (const [name, bytes] of original) {
      const file = path.join(dir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    const result = spawnSync(python, ['-B', '-c', `
import json, os, sys
from pathlib import Path
from types import SimpleNamespace
from PIL import Image
from scripts import process_poi_visuals as p
root = Path(sys.argv[1])
catalog = json.load(sys.stdin.buffer)
paths = dict(assets_dir=root/"assets", preview_dir=root/"preview", manifest_file=root/"manifest.json", catalog_file=root/"catalog.json")
def candidate(*args, **kwargs):
    return dict(bytes=b"new webp", image=Image.new("RGB", (4, 4)), width=4, height=4), {}
p.selected_candidate = candidate
replace = os.replace
def deny_writes(event, args):
    if event == "open" and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC):
        raise OSError("injected rollback disk write failure")
def inject(src, dst):
    replace(src, dst)
    if dst == paths["manifest_file"] and Path(src).suffix == ".tmp":
        sys.addaudithook(deny_writes)
        raise OSError("injected manifest replacement failure")
os.replace = inject
p.pack_command(catalog, SimpleNamespace(ids=None, postcard_model="mock", stamp_model="mock"), **paths)
`, dir], { cwd: ROOT, input: JSON.stringify(catalog), encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /OSError: injected manifest replacement failure/);
    const files = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
    assert.deepEqual(files.sort(), [...original.keys()].sort());
    for (const [name, bytes] of original) {
      assert.deepEqual(readFileSync(path.join(dir, name)), bytes, name);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
