import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectAudioGuideTargets } from '../scripts/lib/pack2-validator.mjs';
import {
  backendFlag,
  generateViaMagpie,
  parseMagpieImageResponse,
  resolveModelSpec,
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

test('Pillow 包 4 后处理 --self-test（含米白底抠图与非白角保护）离线执行成功', () => {
  const result = spawnSync('C:\\Users\\yexue\\anaconda3\\python.exe', ['scripts/process_poi_visuals.py', '--self-test'], {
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
