import { resolvePython } from './helpers/python.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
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
  PACK6_REFERENCE_PROMPT_SUFFIX,
  PACK6_ROLES,
  PACK6_SCHEMA_VERSION,
  buildMagpieGenerateArgs,
  buildPack6ArtCatalog,
  buildRawCandidateFilename,
  buildReferencePrompt,
  candidatePrompt,
  computeReferenceCacheKey,
  estimatePack6Art,
  generateViaMagpie,
  parseFlags,
  parseMagpieImageResponse,
  resolveMagpieModelSpec,
  resolveReferenceImagesForItems,
  resolveWelcomeCoverReference,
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

test('Pillow 包 6 后处理 process_pack6_art.py --self-test 纯离线全绿且不污染工作区', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const result = spawnSync(python, ['scripts/process_pack6_art.py', '--self-test'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /全部通过/);
});

test('generate-pack6-art --only welcome-cover 与 --reference-image 校验、SHA 缓存键及 magpie 透传', async () => {
  const parsed = parseFlags(['run', '--only', 'welcome-cover', '--reference-image', '.openai-cache/pixel-iso-drafts/welcome-cover.png']);
  assert.equal(parsed.positional, 'run');
  assert.equal(parsed.flags.only, 'welcome-cover');

  const onlyCover = selectedRunItems({ only: 'welcome-cover' }, catalog);
  assert.equal(onlyCover.length, 1);
  assert.equal(onlyCover[0].id, 'welcome-cover');
  assert.throws(() => selectedRunItems({ only: 'non-existent-slot' }, catalog), /不存在/);

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack6-ref-test-'));
  try {
    const refFile = path.join(tmpDir, 'welcome-cover.png');
    assert.throws(
      () => resolveWelcomeCoverReference(onlyCover, refFile),
      /缺少参考图文件/,
    );

    writeFileSync(refFile, Buffer.from('synthetic-welcome-cover-draft'));
    assert.throws(
      () => resolveWelcomeCoverReference(selectedRunItems({ kind: 'banners' }, catalog), refFile),
      /仅可用于 welcome-cover/,
    );

    const resolved = resolveWelcomeCoverReference(onlyCover, refFile);
    const expectedSha = createHash('sha256').update(Buffer.from('synthetic-welcome-cover-draft')).digest('hex');
    assert.equal(resolved.sha256, expectedSha);

    const basePrompt = onlyCover[0].prompt;
    const refPrompt = buildReferencePrompt(basePrompt, resolved.path);
    assert.ok(refPrompt.includes(PACK6_REFERENCE_PROMPT_SUFFIX));
    assert.ok(!basePrompt.includes(PACK6_REFERENCE_PROMPT_SUFFIX), '不得修改欢迎封面原 Prompt');

    const keyNoRef = computeReferenceCacheKey({ prompt: basePrompt, providerModel: 'codex/gpt-image-2', quality: 'high', background: 'opaque' });
    const keyWithRef = computeReferenceCacheKey({ prompt: refPrompt, providerModel: 'codex/gpt-image-2', quality: 'high', background: 'opaque', referenceSha256: expectedSha });
    assert.notEqual(keyNoRef, keyWithRef);
    assert.equal(buildRawCandidateFilename('welcome-cover', 1, expectedSha), `welcome-cover-c1-ref-${expectedSha.slice(0, 12)}.png`);

    const cliArgs = buildMagpieGenerateArgs({
      prompt: refPrompt,
      model: 'codex/gpt-image-2',
      size: '1536x1024',
      quality: 'high',
      background: 'opaque',
      referenceImage: resolved.path,
    });
    const idx = cliArgs.indexOf('--reference_images');
    assert.ok(idx >= 0 && cliArgs[idx + 1] === resolved.path);

    const recorded = [];
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x07]);
    await generateViaMagpie({
      prompt: refPrompt,
      model: 'codex/gpt-image-2',
      size: '1536x1024',
      quality: 'high',
      background: 'opaque',
      referenceImage: resolved.path,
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
    assert.ok(recorded[0].includes(resolved.path));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('process_pack6_art.py --only welcome-cover 单项更新主封面并完整保留 banners 与 portraitsByRole', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack6-only-cover-'));
  try {
    const rawDir = path.join(tmpDir, 'raw');
    const assetsDir = path.join(tmpDir, 'assets', 'ui');
    const previewDir = path.join(tmpDir, 'preview');
    const manifestFile = path.join(tmpDir, 'pack6-art.json');
    mkdirSync(path.join(rawDir, 'banners'), { recursive: true });
    mkdirSync(assetsDir, { recursive: true });

    const seedManifest = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      factualSource: 'scenic-routes.mjs+PACKB_ROLES',
      welcomeCover: {
        id: 'welcome-cover',
        name: '星城长沙全景',
        path: 'assets/ui/welcome-cover.webp',
        width: 960,
        height: 540,
        bytes: 99999,
        sha256: 'old-welcome-cover-sha',
      },
      banners: [
        { id: 'orange-isle', name: '橘子洲', path: 'assets/ui/banners/orange-isle.webp', width: 768, height: 512, bytes: 54321, sha256: 'keep-banner-sha', routeId: 'orange-isle' },
      ],
      portraitsByRole: {
        'local-elder': [
          { id: 'local-elder-v1', role: 'local-elder', roleLabel: '老口子', variant: 'v1', name: '老口子 · 街坊老伯', path: 'assets/ui/portraits/local-elder-v1.webp', width: 128, height: 128, bytes: 4567, sha256: 'keep-portrait-sha' },
        ],
      },
    };
    writeFileSync(manifestFile, JSON.stringify(seedManifest, null, 2));

    const genPng = spawnSync(python, [
      '-c',
      `from PIL import Image, ImageDraw; img = Image.new('RGB', (1536, 1024), '#80a8c8'); d = ImageDraw.Draw(img); d.rectangle((120, 220, 1416, 900), fill='#4e94b5'); img.save(r'''${path.join(rawDir, 'banners', 'welcome-cover-c1-ref-123456abcdef.png')}''')`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(genPng.status, 0, genPng.stderr || genPng.stdout);

    const run = spawnSync(python, [
      'scripts/process_pack6_art.py',
      '--pack',
      '--only', 'welcome-cover',
      '--raw-dir', rawDir,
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
    assert.deepEqual(updated.banners, seedManifest.banners);
    assert.deepEqual(updated.portraitsByRole, seedManifest.portraitsByRole);
    assert.equal(updated.welcomeCover.width, 960);
    assert.equal(updated.welcomeCover.height, 540);
    assert.notEqual(updated.welcomeCover.sha256, 'old-welcome-cover-sha');
    const writtenWebp = readFileSync(path.join(assetsDir, 'welcome-cover.webp'));
    assert.ok(writtenWebp.length <= 180 * 1024);
    assert.equal(updated.welcomeCover.bytes, writtenWebp.length);
    assert.equal(updated.welcomeCover.sha256, createHash('sha256').update(writtenWebp).digest('hex'));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('process_pack6_art.py 带 --reference-image 仅选匹配本次参考图 SHA 的封面候选，屏蔽高分旧批次原图', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack6-ref-sha-filter-'));
  try {
    const rawDir = path.join(tmpDir, 'raw');
    const assetsDir = path.join(tmpDir, 'assets', 'ui');
    const previewDir = path.join(tmpDir, 'preview');
    const manifestFile = path.join(tmpDir, 'pack6-art.json');
    const refFile = path.join(tmpDir, 'welcome-cover-draft.png');
    mkdirSync(path.join(rawDir, 'banners'), { recursive: true });
    mkdirSync(assetsDir, { recursive: true });

    const refBytes = Buffer.from('welcome-cover-reference-draft-v2');
    const refSha12 = createHash('sha256').update(refBytes).digest('hex').slice(0, 12);
    writeFileSync(refFile, refBytes);

    const sentinelWebp = Buffer.from('SENTINEL-OLD-WELCOME-COVER');
    const coverPath = path.join(assetsDir, 'welcome-cover.webp');
    writeFileSync(coverPath, sentinelWebp);

    const seedManifest = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      factualSource: 'scenic-routes.mjs+PACKB_ROLES',
      welcomeCover: {
        id: 'welcome-cover',
        name: '星城长沙全景',
        path: 'assets/ui/welcome-cover.webp',
        width: 960,
        height: 540,
        bytes: sentinelWebp.length,
        sha256: 'old-welcome-cover-sha',
      },
      banners: [
        { id: 'orange-isle', name: '橘子洲', path: 'assets/ui/banners/orange-isle.webp', width: 768, height: 512, bytes: 54321, sha256: 'keep-banner-sha', routeId: 'orange-isle' },
      ],
      portraitsByRole: {
        'local-elder': [
          { id: 'local-elder-v1', role: 'local-elder', roleLabel: '老口子', variant: 'v1', name: '老口子 · 街坊老伯', path: 'assets/ui/portraits/local-elder-v1.webp', width: 128, height: 128, bytes: 4567, sha256: 'keep-portrait-sha' },
        ],
      },
    };
    const seedManifestText = JSON.stringify(seedManifest, null, 2);
    writeFileSync(manifestFile, seedManifestText);

    // 放入高分旧批次纯文生图与旧参考图候选
    const makeOld = spawnSync(python, [
      '-c',
      `from PIL import Image, ImageDraw
img = Image.new('RGB', (1536, 1024), '#1e2c3a')
d = ImageDraw.Draw(img)
for i in range(0, 1536, 48):
    d.rectangle((i, 0, i + 24, 1024), fill='#e5b878')
for j in range(0, 1024, 48):
    d.rectangle((0, j, 1536, j + 16), fill='#4a88aa')
img.save(r'''${path.join(rawDir, 'banners', 'welcome-cover-c1.png')}''')
img.save(r'''${path.join(rawDir, 'banners', 'welcome-cover-c1-ref-000000000000.png')}''')`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(makeOld.status, 0, makeOld.stderr || makeOld.stdout);

    // 1) 无匹配新参考图 SHA 候选时必须报错退出，且原封面与 manifest 零改动
    const missingRun = spawnSync(python, [
      'scripts/process_pack6_art.py',
      '--pack',
      '--only', 'welcome-cover',
      '--reference-image', refFile,
      '--raw-dir', rawDir,
      '--assets-dir', assetsDir,
      '--manifest-file', manifestFile,
      '--preview-dir', previewDir,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    assert.notEqual(missingRun.status, 0, '缺少匹配参考图 SHA 的封面候选时必须报错退出');
    assert.deepEqual(readFileSync(coverPath), sentinelWebp);
    assert.equal(readFileSync(manifestFile, 'utf8'), seedManifestText);

    // 2) 加入低分但匹配本次参考图 SHA 的新候选，必须只选中该新候选
    const newCandidateName = `welcome-cover-c1-ref-${refSha12}.png`;
    const makeNew = spawnSync(python, [
      '-c',
      `from PIL import Image
img = Image.new('RGB', (1536, 1024), '#6b8e78')
img.save(r'''${path.join(rawDir, 'banners', newCandidateName)}''')`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(makeNew.status, 0, makeNew.stderr || makeNew.stdout);

    const okRun = spawnSync(python, [
      'scripts/process_pack6_art.py',
      '--pack',
      '--only', 'welcome-cover',
      '--reference-image', refFile,
      '--raw-dir', rawDir,
      '--assets-dir', assetsDir,
      '--manifest-file', manifestFile,
      '--preview-dir', previewDir,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);

    const metrics = JSON.parse(readFileSync(path.join(previewDir, 'welcome-cover-selection-metrics.json'), 'utf8'));
    assert.equal(metrics['banners:welcome-cover'].selected, newCandidateName);
    assert.deepEqual(
      metrics['banners:welcome-cover'].candidates.map((c) => c.candidate),
      [newCandidateName],
    );
    const updated = JSON.parse(readFileSync(manifestFile, 'utf8'));
    assert.deepEqual(updated.banners, seedManifest.banners);
    assert.deepEqual(updated.portraitsByRole, seedManifest.portraitsByRole);
    assert.notEqual(updated.welcomeCover.sha256, 'old-welcome-cover-sha');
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
      [`assets/welcome-cover.webp`, Buffer.from([0xff, 0, 0x80])],
      ['manifest.json', Buffer.from('{}\n')],
      ['catalog.json', Buffer.from('old catalog')],
      ['preview/banners-contact-sheet.png', Buffer.from([0x80, 1])],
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
from scripts import process_pack6_art as p
root = Path(sys.argv[1])
catalog = json.load(sys.stdin.buffer)
paths = dict(assets_dir=root/"assets", preview_dir=root/"preview", manifest_file=root/"manifest.json", catalog_file=root/"catalog.json")
def candidate(*args, **kwargs):
    return dict(bytes=b"new webp", image=Image.new("RGB", (4, 4)), width=4, height=4), {}
p.select_candidate = candidate
replace = os.replace
def inject(src, dst):
    replace(src, dst)
    if dst == paths["manifest_file"]:
        raise OSError("injected manifest replacement failure")
os.replace = inject
p.pack_catalog(catalog, **paths)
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

test('generate-pack6-art --kind banners / --only banners 与 --reference-dir 缺图预检、SHA 文件名及 magpie 透传', () => {
  const parsed = parseFlags(['run', '--kind', 'banners', '--reference-dir', '.openai-cache/pixel-iso-drafts/banners']);
  assert.equal(parsed.positional, 'run');
  assert.equal(parsed.flags.kind, 'banners');
  assert.equal(parsed.flags['reference-dir'], '.openai-cache/pixel-iso-drafts/banners');

  const routeBanners = selectedRunItems({ only: 'banners' }, catalog);
  assert.equal(routeBanners.length, 6);
  assert.deepEqual(
    routeBanners.map((item) => item.id),
    SCENIC_DATA.areas.map((area) => area.id),
  );

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack6-banners-ref-test-'));
  try {
    assert.throws(
      () => resolveReferenceImagesForItems(selectedRunItems({ kind: 'portraits' }, catalog), tmpDir),
      /仅可用于 banners/,
    );
    assert.throws(
      () => resolveReferenceImagesForItems(routeBanners, tmpDir),
      /缺少参考图/,
    );

    const expectedShas = new Map();
    for (const item of routeBanners) {
      const content = Buffer.from(`synthetic-banner-draft-${item.id}`);
      const refPath = path.join(tmpDir, `${item.safeId}.png`);
      writeFileSync(refPath, content);
      expectedShas.set(item.safeId, createHash('sha256').update(content).digest('hex'));
    }

    const refMap = resolveReferenceImagesForItems(routeBanners, tmpDir);
    assert.equal(refMap.size, 6);
    for (const item of routeBanners) {
      const resolved = refMap.get(item.safeId);
      const expectedSha = expectedShas.get(item.safeId);
      assert.equal(resolved.sha256, expectedSha);
      assert.equal(
        buildRawCandidateFilename(item.safeId, 1, resolved.sha256),
        `${item.safeId}-c1-ref-${expectedSha.slice(0, 12)}.png`,
      );
      const refPrompt = buildReferencePrompt(item.prompt, resolved.path);
      assert.ok(refPrompt.includes(PACK6_REFERENCE_PROMPT_SUFFIX));
      assert.ok(!item.prompt.includes(PACK6_REFERENCE_PROMPT_SUFFIX), '不得修改基础目录原 Prompt');
      const cliArgs = buildMagpieGenerateArgs({
        prompt: refPrompt,
        model: 'codex/gpt-image-2',
        size: item.size,
        quality: 'high',
        background: 'opaque',
        referenceImage: resolved.path,
      });
      const idx = cliArgs.indexOf('--reference_images');
      assert.ok(idx >= 0 && cliArgs[idx + 1] === resolved.path);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('process_pack6_art.py --only banners --reference-dir 按 SHA 筛选、保留 welcomeCover/portraitsByRole 且故障回滚', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack6-only-banners-'));
  try {
    const rawDir = path.join(tmpDir, 'raw');
    const assetsDir = path.join(tmpDir, 'assets', 'ui');
    const previewDir = path.join(tmpDir, 'preview');
    const refDir = path.join(tmpDir, 'refs');
    const manifestFile = path.join(tmpDir, 'pack6-art.json');
    mkdirSync(path.join(rawDir, 'banners'), { recursive: true });
    mkdirSync(path.join(assetsDir, 'banners'), { recursive: true });
    mkdirSync(refDir, { recursive: true });

    const routeBanners = catalog.banners.filter((item) => item.slotType === 'route-banner');
    const sentinelById = new Map();
    const refSha12ById = new Map();
    for (const item of routeBanners) {
      const refBytes = Buffer.from(`banner-ref-v3-${item.id}`);
      writeFileSync(path.join(refDir, `${item.safeId}.png`), refBytes);
      refSha12ById.set(item.id, createHash('sha256').update(refBytes).digest('hex').slice(0, 12));

      const sentinel = Buffer.from(`SENTINEL-OLD-BANNER-${item.id}`);
      writeFileSync(path.join(assetsDir, 'banners', `${item.safeId}.webp`), sentinel);
      sentinelById.set(item.id, sentinel);
    }

    const seedManifest = {
      schemaVersion: 1,
      contentScope: 'expressive-visual-only',
      factualSource: 'scenic-routes.mjs+PACKB_ROLES',
      welcomeCover: {
        id: 'welcome-cover',
        name: '星城长沙全景',
        path: 'assets/ui/welcome-cover.webp',
        width: 960,
        height: 540,
        bytes: 88888,
        sha256: 'keep-welcome-cover-sha',
      },
      banners: routeBanners.map((item) => ({
        id: item.id,
        name: item.name,
        path: `assets/ui/banners/${item.safeId}.webp`,
        width: 768,
        height: 512,
        bytes: sentinelById.get(item.id).length,
        sha256: `old-${item.id}-sha`,
        routeId: item.routeId,
      })),
      portraitsByRole: {
        'local-elder': [
          { id: 'local-elder-v1', role: 'local-elder', roleLabel: '老口子', variant: 'v1', name: '老口子 · 街坊老伯', path: 'assets/ui/portraits/local-elder-v1.webp', width: 128, height: 128, bytes: 4567, sha256: 'keep-portrait-sha' },
        ],
      },
    };
    const seedManifestText = JSON.stringify(seedManifest, null, 2);
    writeFileSync(manifestFile, seedManifestText);

    // 1) 放入高分旧批次原图（无新 SHA 候选）：必须报错退出且原有横幅与 manifest 零改动
    const makeOld = spawnSync(python, [
      '-c',
      `from pathlib import Path
from PIL import Image, ImageDraw
raw = Path(r'''${path.join(rawDir, 'banners')}''')
for sid in ${JSON.stringify(routeBanners.map((i) => i.safeId))}:
    img = Image.new('RGB', (1536, 1024), '#1e2c3a')
    d = ImageDraw.Draw(img)
    for x in range(0, 1536, 48):
        d.rectangle((x, 0, x + 24, 1024), fill='#e5b878')
    img.save(raw / f"{sid}-c1.png")
    img.save(raw / f"{sid}-c1-ref-000000000000.png")`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(makeOld.status, 0, makeOld.stderr || makeOld.stdout);

    const missingRun = spawnSync(python, [
      'scripts/process_pack6_art.py',
      '--pack',
      '--only', 'banners',
      '--reference-dir', refDir,
      '--raw-dir', rawDir,
      '--assets-dir', assetsDir,
      '--manifest-file', manifestFile,
      '--preview-dir', previewDir,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    assert.notEqual(missingRun.status, 0, '缺少匹配参考图 SHA 的横幅候选时必须报错退出');
    assert.equal(readFileSync(manifestFile, 'utf8'), seedManifestText);
    for (const item of routeBanners) {
      assert.deepEqual(readFileSync(path.join(assetsDir, 'banners', `${item.safeId}.webp`)), sentinelById.get(item.id));
    }

    // 2) 放入匹配当前参考图 SHA 的 6 张新候选：精确选中新候选并完整保留 welcomeCover 与 portraitsByRole
    const expectedCandidates = routeBanners.map((item) => `${item.safeId}-c1-ref-${refSha12ById.get(item.id)}.png`);
    const makeNew = spawnSync(python, [
      '-c',
      `from pathlib import Path
from PIL import Image
raw = Path(r'''${path.join(rawDir, 'banners')}''')
for name in ${JSON.stringify(expectedCandidates)}:
    Image.new('RGB', (1536, 1024), '#6b8e78').save(raw / name)`,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
    assert.equal(makeNew.status, 0, makeNew.stderr || makeNew.stdout);

    const okRun = spawnSync(python, [
      'scripts/process_pack6_art.py',
      '--pack',
      '--only', 'banners',
      '--reference-dir', refDir,
      '--raw-dir', rawDir,
      '--assets-dir', assetsDir,
      '--manifest-file', manifestFile,
      '--preview-dir', previewDir,
    ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);

    const updated = JSON.parse(readFileSync(manifestFile, 'utf8'));
    assert.deepEqual(updated.welcomeCover, seedManifest.welcomeCover);
    assert.deepEqual(updated.portraitsByRole, seedManifest.portraitsByRole);
    assert.equal(updated.banners.length, 6);
    const metrics = JSON.parse(readFileSync(path.join(previewDir, 'banners-selection-metrics.json'), 'utf8'));
    for (let idx = 0; idx < routeBanners.length; idx += 1) {
      const item = routeBanners[idx];
      const entry = updated.banners[idx];
      assert.equal(entry.id, item.id);
      assert.equal(entry.width, 768);
      assert.equal(entry.height, 512);
      assert.ok(entry.bytes <= 140 * 1024);
      assert.notEqual(entry.sha256, `old-${item.id}-sha`);
      const written = readFileSync(path.join(assetsDir, 'banners', `${item.safeId}.webp`));
      assert.equal(entry.bytes, written.length);
      assert.equal(entry.sha256, createHash('sha256').update(written).digest('hex'));
      assert.equal(metrics[`banners:${item.id}`].selected, expectedCandidates[idx]);
      assert.deepEqual(metrics[`banners:${item.id}`].candidates.map((c) => c.candidate), [expectedCandidates[idx]]);
    }

    // 3) 提交故障注入回滚：替换 manifest 失败时，所有横幅 WebP 与 manifest 逐字节回滚
    const beforeManifestBytes = readFileSync(manifestFile);
    const beforeBanners = new Map(
      routeBanners.map((item) => [item.safeId, readFileSync(path.join(assetsDir, 'banners', `${item.safeId}.webp`))]),
    );
    const rollbackRun = spawnSync(python, ['-B', '-c', `
import json, os, sys
from pathlib import Path
from PIL import Image
from scripts import process_pack6_art as p
root = Path(sys.argv[1])
catalog = json.load(sys.stdin.buffer)
manifest_file = root / "pack6-art.json"
def fake_select(*args, **kwargs):
    return dict(bytes=b"CORRUPT-NEW-BANNER", image=Image.new("RGB", (768, 512)), width=768, height=512), {"selected": "fake"}
p.select_candidate = fake_select
orig_replace = os.replace
def inject(src, dst):
    orig_replace(src, dst)
    if Path(dst) == manifest_file:
        raise OSError("injected banners manifest failure")
os.replace = inject
p.pack_catalog(
    catalog,
    raw_dir=root / "raw",
    assets_dir=root / "assets" / "ui",
    manifest_file=manifest_file,
    preview_dir=root / "preview",
    only="banners",
    reference_dir=root / "refs",
)
`, tmpDir], { cwd: ROOT, input: JSON.stringify(catalog), encoding: 'utf8' });
    assert.notEqual(rollbackRun.status, 0);
    assert.match(rollbackRun.stderr, /OSError: injected banners manifest failure/);
    assert.deepEqual(readFileSync(manifestFile), beforeManifestBytes);
    for (const item of routeBanners) {
      assert.deepEqual(
        readFileSync(path.join(assetsDir, 'banners', `${item.safeId}.webp`)),
        beforeBanners.get(item.safeId),
        item.safeId,
      );
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('generate-pack6-art --kind banners --reference-dir 仅含 6 张横幅 PNG 目录通过预检且不含 welcome-cover', () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack6-6banners-only-ref-'));
  try {
    const expectedRouteIds = SCENIC_DATA.areas.map((area) => area.id);
    const expectedShas = new Map();
    for (const routeId of expectedRouteIds) {
      const content = Buffer.from(`six-banner-only-ref-${routeId}`);
      writeFileSync(path.join(tmpDir, `${routeId}.png`), content);
      expectedShas.set(routeId, createHash('sha256').update(content).digest('hex'));
    }

    assert.equal(readdirSync(tmpDir).length, 6);
    assert.ok(!readdirSync(tmpDir).includes('welcome-cover.png'));

    const parsed = parseFlags(['run', '--kind', 'banners', '--reference-dir', tmpDir]);
    const items = selectedRunItems(parsed.flags, catalog);
    assert.equal(items.length, 6);
    assert.deepEqual(items.map((item) => item.id), expectedRouteIds);
    assert.ok(items.every((item) => item.slotType === 'route-banner'));
    assert.ok(!items.some((item) => item.id === 'welcome-cover'));

    const refMap = resolveReferenceImagesForItems(items, parsed.flags['reference-dir']);
    assert.equal(refMap.size, 6);
    assert.ok(!refMap.has('welcome-cover'));
    for (const item of items) {
      const resolved = refMap.get(item.safeId);
      assert.ok(resolved);
      assert.equal(resolved.path, path.join(tmpDir, `${item.safeId}.png`));
      assert.equal(resolved.sha256, expectedShas.get(item.id));
    }

    assert.throws(
      () => resolveReferenceImagesForItems(selectedRunItems({ only: 'welcome-cover' }, catalog), tmpDir),
      /仅可用于 banners/,
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('process_pack6_art.py 事务回滚使用临时文件+os.replace，禁止原地截断且异常时不残留临时文件', (t) => {
  const python = resolvePython(t);
  if (!python) return;
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'pack6-atomic-rollback-'));
  try {
    const result = spawnSync(python, ['-B', '-c', `
import os, sys
from pathlib import Path
from scripts import process_pack6_art as p

root = Path(sys.argv[1])

dir1 = root / "case1"
dir1.mkdir(parents=True)
banner_a = dir1 / "orange-isle.webp"
banner_b = dir1 / "meixi-lake.webp"
manifest = dir1 / "pack6-art.json"
orig_a = b"ORIG-BANNER-A-PAYLOAD-0123456789"
orig_b = b"ORIG-BANNER-B-PAYLOAD-9876543210"
orig_m = b'{"banners":["a","b"]}\\n'
banner_a.write_bytes(orig_a)
banner_b.write_bytes(orig_b)
manifest.write_bytes(orig_m)

orig_write_bytes = Path.write_bytes
def forbid_write_bytes(self, data):
    raise AssertionError(f"forbidden in-place write_bytes on {self}")

orig_replace = os.replace
rollback_replaces = []
def deny_writes(event, args):
    if event == "open" and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC):
        raise OSError("injected rollback disk write failure")
def inject_manifest_fail(src, dst):
    src_path = Path(src)
    dst_path = Path(dst)
    if dst_path == manifest and src_path.suffix == ".tmp":
        sys.addaudithook(deny_writes)
        raise OSError("injected manifest replace failure")
    if src_path.suffix == ".bak":
        rollback_replaces.append((src_path.name, dst_path.name))
    return orig_replace(src, dst)

Path.write_bytes = forbid_write_bytes
os.replace = inject_manifest_fail
try:
    try:
        p._commit_staged_writes([
            (banner_a, b"NEW-A"),
            (banner_b, b"NEW-B"),
            (manifest, b'{"banners":["new"]}\\n'),
        ])
        raise AssertionError("expected OSError")
    except OSError as exc:
        assert "injected manifest replace failure" in str(exc)
        assert exc.__cause__ is None
finally:
    Path.write_bytes = orig_write_bytes
    os.replace = orig_replace

assert banner_a.read_bytes() == orig_a
assert banner_b.read_bytes() == orig_b
assert manifest.read_bytes() == orig_m
assert [dst for _, dst in rollback_replaces] == [banner_b.name, banner_a.name]
assert sorted(f.name for f in dir1.iterdir()) == ["meixi-lake.webp", "orange-isle.webp", "pack6-art.json"]

`, tmpDir], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
