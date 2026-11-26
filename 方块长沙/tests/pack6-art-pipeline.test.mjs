import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENIC_DATA } from '../src/scenic-routes.mjs';
import { PACKB_ROLES } from '../scripts/lib/packB-npc-catalog.mjs';
import {
  PACK6_BACKEND,
  PACK6_CONTENT_SCOPE,
  PACK6_DEFAULT_MODEL,
  PACK6_EXPECTED_BANNER_COUNT,
  PACK6_EXPECTED_PORTRAIT_COUNT,
  PACK6_EXPECTED_TOTAL_SLOTS,
  PACK6_ROLES,
  PACK6_SCHEMA_VERSION,
  buildPack6ArtCatalog,
  candidatePrompt,
  estimatePack6Art,
  generateViaMagpie,
  parseMagpieImageResponse,
  resolveMagpieModelSpec,
  selectedRunItems,
} from '../scripts/generate-pack6-art.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = buildPack6ArtCatalog();

test('pack6 清册精确为 7 横幅 + 14 头像 = 21 槽，且 6 条路线 ID 与 src/scenic-routes.mjs 完全一致', () => {
  assert.equal(PACK6_SCHEMA_VERSION, 1);
  assert.equal(PACK6_CONTENT_SCOPE, 'expressive-visual-only');
  assert.equal(PACK6_BACKEND, 'magpie');
  assert.equal(PACK6_DEFAULT_MODEL, 'codex/gpt-image-2');

  assert.equal(catalog.banners.length, PACK6_EXPECTED_BANNER_COUNT);
  assert.equal(catalog.portraits.length, PACK6_EXPECTED_PORTRAIT_COUNT);
  assert.equal(catalog.banners.length + catalog.portraits.length, PACK6_EXPECTED_TOTAL_SLOTS);

  const welcomeCover = catalog.banners[0];
  assert.equal(welcomeCover.id, 'welcome-cover');
  assert.equal(welcomeCover.slotType, 'welcome-cover');
  assert.equal(welcomeCover.targetWidth, 960);
  assert.equal(welcomeCover.targetHeight, 540);
  assert.equal(welcomeCover.outputPath, 'assets/ui/welcome-cover.webp');

  const routeBanners = catalog.banners.slice(1);
  assert.equal(routeBanners.length, 6);
  assert.deepEqual(
    routeBanners.map((item) => item.routeId),
    SCENIC_DATA.areas.map((area) => area.id),
  );
  assert.deepEqual(
    routeBanners.map((item) => item.name),
    SCENIC_DATA.areas.map((area) => area.name),
  );
  for (const item of routeBanners) {
    assert.equal(item.slotType, 'route-banner');
    assert.equal(item.targetWidth, 768);
    assert.equal(item.targetHeight, 512);
    assert.equal(item.outputPath, `assets/ui/banners/${item.routeId}.webp`);
  }

  assert.deepEqual(
    PACK6_ROLES.map((item) => item.role),
    PACKB_ROLES.map((item) => item.roleKey),
  );
  assert.deepEqual(
    PACK6_ROLES.map((item) => item.roleLabel),
    PACKB_ROLES.map((item) => item.role),
  );

  const expectedPortraitIds = PACK6_ROLES.flatMap((roleSpec) => [
    `${roleSpec.role}-v1`,
    `${roleSpec.role}-v2`,
  ]);
  assert.deepEqual(
    catalog.portraits.map((item) => item.id),
    expectedPortraitIds,
  );
  assert.equal(new Set(catalog.portraits.map((item) => item.safeId)).size, 14);
  for (const item of catalog.portraits) {
    assert.equal(item.slotType, 'npc-portrait');
    assert.equal(item.targetWidth, 128);
    assert.equal(item.targetHeight, 128);
    assert.equal(item.outputPath, `assets/ui/portraits/${item.role}-${item.variant}.webp`);
  }
});

test('pack6 尺寸、双候选与禁文字 Prompt 约束完整', () => {
  for (const item of catalog.banners) {
    assert.equal(item.size, '1536x1024');
    assert.equal(item.requestedBackground, 'opaque');
    assert.equal(item.candidateHints.length, 2);
    assert.match(item.prompt, /pixel-art watercolor/);
    assert.match(item.prompt, /严禁出现任何文字、字母、汉字、数字、水印/);
    assert.match(item.prompt, /严禁白边、画框、边框/);
    assert.match(item.prompt, /不宣称实景测绘/);
    assert.notEqual(candidatePrompt(item, 0), candidatePrompt(item, 1));
  }
  for (const item of catalog.portraits) {
    assert.equal(item.size, '1024x1024');
    assert.equal(item.requestedBackground, 'transparent');
    assert.equal(item.candidateHints.length, 2);
    assert.match(item.prompt, /半身立绘头像/);
    assert.match(item.prompt, /居中构图/);
    assert.match(item.prompt, /严格透明背景/);
    assert.match(item.prompt, /严禁出现任何文字、字母、汉字、数字、水印/);
    assert.notEqual(candidatePrompt(item, 0), candidatePrompt(item, 1));
  }
});

test('selectedRunItems 与 resolveMagpieModelSpec 过滤、去重和模型规范化正确', () => {
  assert.equal(selectedRunItems({ kind: 'all' }, catalog).length, 21);
  assert.equal(selectedRunItems({ kind: 'banners' }, catalog).length, 7);
  assert.equal(selectedRunItems({ kind: 'portraits' }, catalog).length, 14);

  const picked = selectedRunItems({ kind: 'all', ids: 'welcome-cover,orange-isle,local-elder-v1,orange-isle' }, catalog);
  assert.deepEqual(picked.map((item) => item.id), ['welcome-cover', 'orange-isle', 'local-elder-v1']);

  assert.throws(() => selectedRunItems({ kind: 'unknown' }, catalog), /仅支持 banners、portraits 或 all/);
  assert.throws(() => selectedRunItems({ kind: 'banners', ids: 'local-elder-v1' }, catalog), /ID 不在当前 --kind 清册/);

  assert.equal(resolveMagpieModelSpec('gpt-image-2').providerModel, 'codex/gpt-image-2');
  assert.equal(resolveMagpieModelSpec('codex/gpt-image-2').providerModel, 'codex/gpt-image-2');

  const estimate = estimatePack6Art({}, catalog);
  assert.equal(estimate.totalSlots, 21);
  assert.equal(estimate.totalImages, 42);
  assert.equal(estimate.estimatedCostUsd, 0);
});

test('generate-pack6-art --estimate 纯离线执行成功且费用为 $0.00', () => {
  const result = spawnSync(process.execPath, ['scripts/generate-pack6-art.mjs', '--estimate'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, OPENAI_API_KEY: '', NO_PROXY: '*', HTTP_PROXY: '', HTTPS_PROXY: '' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /codex\/gpt-image-2/);
  assert.match(result.stdout, /7 张全景横幅/);
  assert.match(result.stdout, /14 款路人像素立绘/);
  assert.match(result.stdout, /21 槽 × 2 抽 = 42 张免费原图/);
  assert.match(result.stdout, /\$0\.00/);
});

test('parseMagpieImageResponse 与 generateViaMagpie 离线 mock 覆盖轮询、URL 回退与透明背景降级', async () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x06]);
  const pngBase64 = pngBytes.toString('base64');

  const inline = parseMagpieImageResponse(JSON.stringify({
    isError: false,
    content: [{ type: 'image', data: `data:image/png;base64,${pngBase64}`, mimeType: 'image/png' }],
  }));
  assert.equal(inline.status, 'ready');
  assert.equal(inline.source, 'base64');
  assert.equal(inline.data, pngBase64);

  const calls1 = [];
  let attempt1 = 0;
  const res1 = await generateViaMagpie({
    prompt: 'test banner prompt',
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
          content: [{ type: 'text', text: 'Pending, call generation_result --id pack6_job_01' }],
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
  assert.equal(res1.costUsd, 0);
  assert.equal(res1.transparentFallback, false);
  assert.deepEqual(res1.bytes, pngBytes);
  assert.deepEqual(calls1[2], ['tool', 'generation_result', '--id', 'pack6_job_01', '--json']);

  const calls2 = [];
  const fetchedUrls = [];
  const res2 = await generateViaMagpie({
    prompt: 'test portrait prompt',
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
        content: [{ type: 'text', text: 'ready at file url' }],
        _meta: {
          'usemagpie.ai/files': [{ url: 'http://127.0.0.1:3425/files/portrait.png' }],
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
  assert.equal(res2.costUsd, 0);
  assert.deepEqual(res2.bytes, pngBytes);
  assert.deepEqual(fetchedUrls, ['http://127.0.0.1:3425/files/portrait.png']);
  assert.equal(calls2.length, 2);
});

test('Pillow 包 6 后处理 process_pack6_art.py --self-test 纯离线全绿且不污染工作区', () => {
  const result = spawnSync('C:\\Users\\yexue\\anaconda3\\python.exe', ['scripts/process_pack6_art.py', '--self-test'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /全部通过/);
});
