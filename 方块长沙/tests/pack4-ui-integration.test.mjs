import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildStampWallEntries,
  isPhotoStamp,
  isPoiStampUnlocked,
  loadPoiVisuals,
  resolvePoiPostcard,
  resolvePoiSilhouette,
  resolvePoiStamp,
  resolvePoiStampState,
} from '../src/poi-visuals.mjs';
import { createGameHud } from '../src/game-hud.mjs';
import { PHOTO_LOOKOUTS } from '../src/city-experience.mjs';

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

test('loadPoiVisuals 正确加载与过滤可选 silhouettes，并向后兼容缺失字段', async () => {
  const legacy = await loadPoiVisuals(async () => ({ ok: true, json: async () => fixture }));
  assert.deepEqual(legacy.silhouettes, []);

  const withSilhouettes = await loadPoiVisuals(async () => ({
    ok: true,
    json: async () => ({
      ...fixture,
      silhouettes: [
        {
          id: 'place-a',
          name: '甲地',
          path: 'assets/ui/silhouettes/place-a.webp',
          width: 128,
          height: 128,
          bytes: 2048,
          sha256: 'abc123',
        },
        { id: 'bad-dir', name: '错目录', path: 'assets/ui/stamps/bad.webp', width: 128, height: 128 },
        { id: 'bad-ext', name: '错后缀', path: 'assets/ui/silhouettes/bad.png', width: 128, height: 128 },
        { id: 'bad-nest', name: '子目录', path: 'assets/ui/silhouettes/sub/bad.webp', width: 128, height: 128 },
        { id: '', name: '空ID', path: 'assets/ui/silhouettes/empty.webp', width: 128, height: 128 },
      ],
    }),
  }));
  assert.equal(withSilhouettes.silhouettes.length, 1);
  assert.equal(withSilhouettes.silhouettes[0].id, 'place-a');
  assert.equal(withSilhouettes.silhouettes[0].path, 'assets/ui/silhouettes/place-a.webp');

  const malformed = await loadPoiVisuals(async () => ({
    ok: true,
    json: async () => ({ ...fixture, silhouettes: 'not-an-array' }),
  }));
  assert.deepEqual(malformed.silhouettes, []);
});

test('resolvePoiSilhouette 支持直接 ID、POI 对象与 aliases 解析', () => {
  const visuals = {
    ...fixture,
    silhouettes: [
      { id: 'place-a', name: '甲地', path: 'assets/ui/silhouettes/place-a.webp', width: 128, height: 128 },
    ],
  };
  assert.equal(resolvePoiSilhouette(visuals, 'place-a')?.path, 'assets/ui/silhouettes/place-a.webp');
  assert.equal(resolvePoiSilhouette(visuals, { id: 'place-a' })?.id, 'place-a');
  assert.equal(resolvePoiSilhouette(visuals, 'old-place')?.path, 'assets/ui/silhouettes/place-a.webp');
  assert.equal(resolvePoiSilhouette(visuals, { id: 'old-place' })?.id, 'place-a');
  assert.equal(resolvePoiSilhouette(visuals, 'place-b'), null);
  assert.equal(resolvePoiSilhouette(fixture, 'place-a'), null);
  assert.equal(resolvePoiSilhouette(null, 'place-a'), null);
});

test('HUD 集章墙与 POI 徽章在未解锁/已解锁及有无剪影时采用正确资源与样式类', async () => {
  const photoLookout = PHOTO_LOOKOUTS[0];
  const elements = new Map();
  const makeEl = () => {
    const el = {
      textContent: '',
      innerHTML: '',
      className: '',
      hidden: true,
      addEventListener() {},
      querySelectorAll() { return []; },
    };
    return el;
  };
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: true,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl());
      return elements.get(id);
    },
  };
  try {
    let snapshot = {
      distance: 0,
      distanceRidden: 0,
      photos: {},
      photoStamps: [],
      discoveries: {},
      encounters: {},
      trackedTarget: null,
    };
    const hud = createGameHud({
      world: { getState: () => ({ x: 0, z: 0, yaw: 0, distanceWalked: 0, time: 'day' }) },
      pois: [],
      getJourney: () => ({ observeDistance() {}, snapshot: () => snapshot }),
      experience: { nearby: () => [], tracked: () => null },
      onTrack() {},
      onPhoto() {},
    });
    hud.setPoiVisuals({
      ...fixture,
      stamps: [
        ...fixture.stamps,
        { id: photoLookout.id, name: photoLookout.short, path: `assets/ui/stamps/${photoLookout.id}.webp`, width: 128, height: 128 },
      ],
      silhouettes: [
        { id: 'place-a', name: '甲地', path: 'assets/ui/silhouettes/place-a.webp', width: 128, height: 128 },
        { id: photoLookout.id, name: photoLookout.short, path: `assets/ui/silhouettes/${photoLookout.id}.webp`, width: 128, height: 128 },
      ],
    });
    const state = { x: 0, z: 0, yaw: 0, distanceWalked: 0, time: 'day' };
    hud.update(state);
    const unvisitedHtml = elements.get('travel-stamps').innerHTML;
    assert.match(unvisitedHtml, /class="is-silhouette" data-fallback-src="\/assets\/ui\/stamps\/place-a\.webp" src="\/assets\/ui\/silhouettes\/place-a\.webp"/);
    assert.match(unvisitedHtml, /<img src="\/assets\/ui\/stamps\/place-b\.webp"/);
    assert.doesNotMatch(unvisitedHtml, /is-silhouette[^>]*place-b/);
    assert.match(unvisitedHtml, new RegExp(`class="is-silhouette" data-fallback-src="/assets/ui/stamps/${photoLookout.id}\\.webp" src="/assets/ui/silhouettes/${photoLookout.id}\\.webp"`));

    snapshot = {
      ...snapshot,
      discoveries: { 'place-a': { id: 'place-a', name: '甲地' } },
      photoStamps: [photoLookout.id],
    };
    hud.update(state);
    const visitedHtml = elements.get('travel-stamps').innerHTML;
    assert.match(visitedHtml, /<img src="\/assets\/ui\/stamps\/place-a\.webp"/);
    assert.doesNotMatch(visitedHtml, /assets\/ui\/silhouettes\/place-a\.webp/);
    assert.match(visitedHtml, new RegExp(`<img src="/assets/ui/stamps/${photoLookout.id}\\.webp"`));
    assert.doesNotMatch(visitedHtml, new RegExp(`assets/ui/silhouettes/${photoLookout.id}\\.webp`));
    hud.dispose();
  } finally {
    globalThis.document = prevDoc;
  }

  const appSrc = await readFile(path.join(ROOT, 'src/app.mjs'), 'utf8');
  const cssSrc = await readFile(path.join(ROOT, 'styles.css'), 'utf8');
  assert.match(appSrc, /resolvePoiSilhouette\(poiVisuals,poi\.id\)/);
  assert.match(appSrc, /image\.className='is-silhouette'/);
  assert.match(appSrc, /image\.classList\.remove\('is-silhouette'\)/);
  assert.match(cssSrc, /\.poi-stamp-badge\.unvisited img\.is-silhouette,\.stamp-wall-entry\.unvisited img\.is-silhouette\{image-rendering:pixelated;filter:none;opacity:\.92\}/);
});

test('build.mjs 校验逻辑兼容无 silhouettes 清册并约束有效 silhouettes 路径与 128x128 尺寸', async () => {
  const build = await readFile(path.join(ROOT, 'scripts/build.mjs'), 'utf8');
  assert.match(build, /if\(visuals\.silhouettes!==undefined\)/);
  assert.match(build, /if\(!Array\.isArray\(visuals\.silhouettes\)\)throw new Error\('Invalid data\/poi-visuals\.json silhouettes structure'\)/);
  assert.match(build, /\^assets\\\/ui\\\/silhouettes\\\/\[\^\/\]\+\\\.webp\$/);
  assert.match(build, /record\.width!==128\|\|record\.height!==128/);
});

test('留影朱印（photo:ifs-pair）按 photoStamps 判定解锁，不因普通到访误显示彩印', async () => {
  const visuals = {
    ...fixture,
    aliases: {
      ...fixture.aliases,
      'scene:osm:way/527545453': 'photo:ifs-pair',
    },
    stamps: [
      ...fixture.stamps,
      { id: 'photo:ifs-pair', name: '国金双塔同框', path: 'assets/ui/stamps/photo-ifs-pair.webp', width: 128, height: 128 },
    ],
    silhouettes: [
      { id: 'place-a', name: '甲地', path: 'assets/ui/silhouettes/place-a.webp', width: 128, height: 128 },
      { id: 'photo:ifs-pair', name: '国金双塔同框', path: 'assets/ui/silhouettes/photo-ifs-pair.webp', width: 128, height: 128 },
    ],
  };

  assert.equal(isPhotoStamp(resolvePoiStamp(visuals, 'photo:ifs-pair')), true);
  assert.equal(isPhotoStamp(resolvePoiStamp(visuals, 'place-a')), false);

  // 场景 1：仅普通到访、无留影回执 -> 必须显示未解锁剪影
  for (const poiId of ['photo:ifs-pair', 'scene:osm:way/527545453']) {
    const state = resolvePoiStampState(visuals, poiId, {
      visitedIds: new Set(['photo:ifs-pair', 'scene:osm:way/527545453']),
      photoStamps: [],
    });
    assert.equal(isPoiStampUnlocked(visuals, poiId, { visitedIds: new Set([poiId]), photoStamps: [] }), false);
    assert.equal(state.unlocked, false);
    assert.equal(state.badgeClass, 'unvisited');
    assert.equal(state.isSilhouette, true);
    assert.equal(state.imagePath, 'assets/ui/silhouettes/photo-ifs-pair.webp');
    assert.equal(state.labelKey, '待盖章');
  }

  // 场景 2：有留影回执、未普通到访 -> 必须显示已解锁彩印
  for (const poiId of ['photo:ifs-pair', 'scene:osm:way/527545453']) {
    const state = resolvePoiStampState(visuals, poiId, {
      visitedIds: new Set(),
      photoStamps: ['photo:ifs-pair'],
    });
    assert.equal(isPoiStampUnlocked(visuals, poiId, { visitedIds: new Set(), photoStamps: ['photo:ifs-pair'] }), true);
    assert.equal(state.unlocked, true);
    assert.equal(state.badgeClass, 'visited');
    assert.equal(state.isSilhouette, false);
    assert.equal(state.imagePath, 'assets/ui/stamps/photo-ifs-pair.webp');
    assert.equal(state.labelKey, '已盖章');
  }

  // 普通地标仍按到访态判定
  const regularVisited = resolvePoiStampState(visuals, 'old-place', {
    visitedIds: new Set(['place-a']),
    photoStamps: [],
  });
  assert.equal(regularVisited.unlocked, true);
  assert.equal(regularVisited.badgeClass, 'visited');
  assert.equal(regularVisited.isSilhouette, false);
  assert.equal(regularVisited.imagePath, 'assets/ui/stamps/place-a.webp');

  const regularUnvisited = resolvePoiStampState(visuals, 'place-a', {
    visitedIds: new Set(),
    photoStamps: ['place-a', 'photo:ifs-pair'],
  });
  assert.equal(regularUnvisited.unlocked, false);
  assert.equal(regularUnvisited.badgeClass, 'unvisited');
  assert.equal(regularUnvisited.isSilhouette, true);

  const appSrc = await readFile(path.join(ROOT, 'src/app.mjs'), 'utf8');
  assert.match(appSrc, /photoStamps=journeySnapshot\?\.photoStamps\?\?\[\]/);
  assert.match(appSrc, /isPoiStampUnlocked\(poiVisuals,poi,\{visitedIds,photoStamps\}\)/);
});
