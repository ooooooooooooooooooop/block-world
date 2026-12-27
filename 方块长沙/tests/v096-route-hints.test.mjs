import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { formatDestinationHint } from '../src/app/route-lifecycle.mjs';
import { EN } from '../src/i18n-en.mjs';
import { DEFAULT_LOCALE, localizedText, setLocale, t } from '../src/i18n.mjs';

const DEV_JARGON_RE = /已建|来源位置|来源地图点|snap|fallback|坐标|节点/i;

test('v0.9.6 WP-1: formatDestinationHint covers entrance, default, scenic-observation, surface-return, and walk-last-leg branches', () => {
  try {
    setLocale(DEFAULT_LOCALE);

    const entranceZh = formatDestinationHint({ destination: { role: 'entrance' } }, { t, localizedText });
    assert.equal(entranceZh, '终点就在公共入口处。');
    assert.doesNotMatch(entranceZh, DEV_JARGON_RE);

    const defaultZh = formatDestinationHint({}, { t, localizedText });
    assert.equal(defaultZh, '终点在附近街边。');
    assert.doesNotMatch(defaultZh, DEV_JARGON_RE);

    const nearSnapZh = formatDestinationHint({ targetSnapDistance: 4 }, { t, localizedText });
    assert.equal(nearSnapZh, '终点在附近街边。');

    const scenicZh = formatDestinationHint({ targetKind: 'scenic-observation' }, { t, localizedText });
    assert.equal(scenicZh, '终点位于该地点的公共步道上。');
    assert.doesNotMatch(scenicZh, DEV_JARGON_RE);

    const surfaceZh = formatDestinationHint({ targetKind: 'surface-return' }, { t, localizedText });
    assert.equal(surfaceZh, '沿现有通道与楼梯返回地面。');
    assert.doesNotMatch(surfaceZh, DEV_JARGON_RE);

    const walkIdleZh = formatDestinationHint({ targetSnapDistance: 12 }, { t, localizedText, alreadyWalking: false });
    assert.equal(walkIdleZh, '沿步道走到附近，最后一段请步行。');
    assert.doesNotMatch(walkIdleZh, DEV_JARGON_RE);

    const walkActiveZh = formatDestinationHint({ targetSnapDistance: 12 }, { t, localizedText, alreadyWalking: true });
    assert.equal(walkActiveZh, '余下最后一段请步行进入。');
    assert.doesNotMatch(walkActiveZh, DEV_JARGON_RE);

    setLocale('en');

    const entranceEn = formatDestinationHint({ destination: { role: 'entrance' } }, { t, localizedText });
    assert.equal(entranceEn, 'The route ends at the public entrance.');
    assert.doesNotMatch(entranceEn, /\p{Script=Han}/u);

    const defaultEn = formatDestinationHint({}, { t, localizedText });
    assert.equal(defaultEn, 'The route ends on the street nearby.');
    assert.doesNotMatch(defaultEn, /\p{Script=Han}/u);

    const scenicEn = formatDestinationHint({ targetKind: 'scenic-observation' }, { t, localizedText });
    assert.equal(scenicEn, 'The route ends on the public path at this location.');
    assert.doesNotMatch(scenicEn, /\p{Script=Han}/u);

    const surfaceEn = formatDestinationHint({ targetKind: 'surface-return' }, { t, localizedText });
    assert.equal(surfaceEn, 'Follow the existing passages and stairs to the surface.');
    assert.doesNotMatch(surfaceEn, /\p{Script=Han}/u);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('v0.9.6 WP-1: EN dictionary preserves legacy keys, adds 3 new keys without Han chars or duplicate keys', async () => {
  const legacyKeys = [
    '终点位于已建公共入口前。',
    '终点位于来源位置附近道路。',
  ];
  const newEntries = [
    ['终点就在公共入口处。', 'The route ends at the public entrance.'],
    ['终点在附近街边。', 'The route ends on the street nearby.'],
    ['搜索地点、美食、地铁、钓鱼…', 'Search places, food, metro, fishing…'],
  ];

  for (const key of legacyKeys) {
    assert.equal(Object.hasOwn(EN, key), true, `missing legacy EN key: ${key}`);
    assert.doesNotMatch(EN[key], /\p{Script=Han}/u, `Han char in legacy EN value: ${key}`);
  }

  for (const [key, expected] of newEntries) {
    assert.equal(Object.hasOwn(EN, key), true, `missing new EN key: ${key}`);
    assert.equal(EN[key], expected);
    assert.doesNotMatch(EN[key], /\p{Script=Han}/u, `Han char in new EN value: ${key}`);
  }

  const src = await readFile(new URL('../src/i18n-en.mjs', import.meta.url), 'utf8');
  const seen = new Set();
  const duplicates = [];
  for (const match of src.matchAll(/^\s*"((?:\\.|[^"\\])+)"\s*:/gm)) {
    const key = JSON.parse(`"${match[1]}"`);
    if (seen.has(key)) duplicates.push(key);
    seen.add(key);
  }
  assert.deepEqual(duplicates, [], `duplicate keys in src/i18n-en.mjs: ${duplicates.join(', ')}`);
});
