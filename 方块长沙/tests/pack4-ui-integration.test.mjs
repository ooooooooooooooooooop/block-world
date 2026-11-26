import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildStampWallEntries,
  loadPoiVisuals,
  resolvePoiPostcard,
  resolvePoiStamp,
} from '../src/poi-visuals.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = {
  schemaVersion: 1,
  contentScope: 'expressive-visual-only',
  factualSource: 'pois.json+PHOTO_LOOKOUTS',
  aliases: { 'old-place': 'place-a' },
  postcards: [
    { id: 'place-a', name: '甲地', path: 'assets/ui/postcards/place-a.webp', width: 640, height: 426 },
  ],
  stamps: [
    { id: 'place-a', name: '甲地', path: 'assets/ui/stamps/place-a.webp', width: 128, height: 128 },
    { id: 'place-b', name: '乙地', path: 'assets/ui/stamps/place-b.webp', width: 128, height: 128 },
  ],
};

test('静态服务声明 WebP MIME，构建对可选视觉清单执行结构与资产校验', async () => {
  const serve = await readFile(path.join(ROOT, 'scripts/serve.mjs'), 'utf8');
  const build = await readFile(path.join(ROOT, 'scripts/build.mjs'), 'utf8');
  assert.match(serve, /'\.webp':'image\/webp'/);
  assert.match(build, /readOptionalPack2\('poi-visuals\.json'\)/);
  assert.match(build, /visuals\.contentScope==='expressive-visual-only'/);
  assert.match(build, /Declared visual file is missing/);
  assert.match(build, /else await rm\(visualsOut,\{force:true\}\)/);
});

test('视觉清单正常加载，直接 ID 与 aliases 均可解析明信片和朱印', async () => {
  let requested;
  const visuals = await loadPoiVisuals(async url => {
    requested = url;
    return { ok: true, json: async () => fixture };
  });
  assert.equal(requested, './data/poi-visuals.json');
  assert.equal(visuals.postcards.length, 1);
  assert.equal(resolvePoiPostcard(visuals, 'place-a')?.name, '甲地');
  assert.equal(resolvePoiPostcard(visuals, 'old-place')?.id, 'place-a');
  assert.equal(resolvePoiStamp(visuals, 'old-place')?.path, 'assets/ui/stamps/place-a.webp');
  assert.equal(resolvePoiStamp(visuals, 'missing'), null);
});

test('404、网络失败、解析失败和结构错误均静默降级为空清单', async () => {
  for (const fetchImpl of [
    async () => ({ ok: false, status: 404 }),
    async () => { throw new Error('offline'); },
    async () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } }),
    async () => ({ ok: true, json: async () => ({ schemaVersion: 2 }) }),
  ]) {
    const visuals = await loadPoiVisuals(fetchImpl);
    assert.deepEqual(visuals.postcards, []);
    assert.deepEqual(visuals.stamps, []);
    assert.deepEqual(visuals.aliases, {});
  }
});

test('朱印陈列墙保持清册顺序，并兼容别名到访状态', () => {
  assert.deepEqual(buildStampWallEntries(fixture, new Set(['old-place'])), [
    { id: 'place-a', name: '甲地', path: 'assets/ui/stamps/place-a.webp', visited: true },
    { id: 'place-b', name: '乙地', path: 'assets/ui/stamps/place-b.webp', visited: false },
  ]);
  assert.deepEqual(buildStampWallEntries(null, ['place-a']), []);
  assert.ok(buildStampWallEntries(fixture, []).every(entry => !entry.visited));
});
