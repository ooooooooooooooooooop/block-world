import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  estimatePackGCostUsd,
  loadPackGCatalog,
  validatePackGDraft,
} from '../scripts/lib/packG-intl-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('包 G 目录精确包含 G1(279) + G2(108) + G3(503) = 890 条且预算低于 $21.87', () => {
  const catalog = loadPackGCatalog(ROOT);
  assert.equal(catalog.counts.G1, 279);
  assert.equal(catalog.counts.G2, 108);
  assert.equal(catalog.counts.G2Clips, 432);
  assert.equal(catalog.counts.G3, 503);
  assert.equal(catalog.counts.total, 890);
  assert.equal(catalog.counts.mergedGuidesEnTotal, 445);
  assert.equal(catalog.pilotKeys.length, 3);

  const est = estimatePackGCostUsd(catalog, { batch: true });
  assert.ok(est.total.totalUsd > 14 && est.total.totalUsd < 20, `总预算应落在 $14–$20，实际 $${est.total.totalUsd.toFixed(2)}`);
});

test('包 G 校验器对 G1/G2/G3 正向通过并拦截违规内容', () => {
  const catalog = loadPackGCatalog(ROOT);

  // G2 正向与负向
  const radioItem = catalog.byKey.get('radio-en:wuyi-old-street:ep01');
  const validRadio = {
    routeTitleEn: 'Wuyi Old Street Walk',
    title: 'Morning Light Along Old Alleys',
    summary: 'Lin Xi and Zhou Nan listen to slow footsteps and morning voices through historic lanes near Wuyi Square.',
    turns: [
      {
        voice: 'marin',
        text: 'Step off the broad avenue near Wuyi Square and the city immediately lowers its volume into cool stone paving, low timber eaves, and the unhurried rhythm of morning footsteps echoing softly between walls.',
        ttsInstructions: 'Warm conversational radio tone, crisp English diction, unhurried pace.',
      },
      {
        voice: 'cedar',
        text: 'That gentle shift is the real pulse of old Changsha, where weathered brick courtyards and shaded corners hold onto a slower neighborhood cadence right beside the lively downtown streets.',
        ttsInstructions: 'Grounded reflective co-host voice, relaxed natural rhythm.',
      },
      {
        voice: 'marin',
        text: 'Notice how morning sunlight angles across the dark roof tiles and leaves long warm stripes along the quiet lane before the afternoon crowd gathers around the wider plaza.',
        ttsInstructions: 'Bright observant tone with gentle warmth.',
      },
      {
        voice: 'cedar',
        text: 'Keep walking without rushing, listen to the small everyday sounds along the alley, and let the contrast between timber gables and distant skyline carry you naturally into the next block.',
        ttsInstructions: 'Calm closing cadence, inviting and unforced.',
      },
    ],
  };
  assert.equal(validatePackGDraft(radioItem, validRadio).ok, true);
  assert.equal(validatePackGDraft(radioItem, { ...validRadio, title: 'Welcome to Wuyi' }).ok, false);
  assert.equal(validatePackGDraft(radioItem, { ...validRadio, turns: validRadio.turns.slice(0, 2) }).ok, false);

  // G3 正向与负向
  const narrItem = catalog.byKey.get('narrative-en:cs-a-2025-0022');
  const validNarr = {
    englishName: 'Tianxin Pavilion',
    tagline: 'Timber eaves watching over old southern city walls',
    culturalIntro: 'Rising above the historic southern ridge of Tianxin District, Tianxin Pavilion pairs dark grey wall stones with layered wooden roofs. As a 4A landmark rooted in local memory, it anchors the quiet skyline where old alleys meet the modern city.',
    detail: 'Follow the gentle slope around the wall lines and watch the layered eaves against the sky.',
    stamp: 'Southern Wall Watch',
    stampNote: 'Pause beneath old timber eaves and trace the calm ridge of Changsha.',
    photoGuide: {
      visualFocus: 'Layered dark roof tiles, upturned eaves, and weathered stone wall textures',
      framing: 'Step back onto the open walkway to frame the full roofline against clear sky with trees anchoring one edge.',
      suggestedTime: 'sunset',
      timeReason: 'Low golden light warms the timber brackets and brings out stone relief.',
    },
  };
  assert.equal(validatePackGDraft(narrItem, validNarr).ok, true);
  assert.equal(validatePackGDraft(narrItem, { ...validNarr, detail: 'Buy tickets for 30 RMB and enter through the south gate.' }).ok, false);
});

import { validPoiNarrativesEn, validWalkStoriesEn } from '../src/city-stories.mjs';
import { AUDIO_DIRECTORIES, AUDIO_MANIFESTS } from '../scripts/compress-audio-opus.mjs';

test('包 G 前端校验器 validWalkStoriesEn / validPoiNarrativesEn 与 Opus 压缩目录配置', () => {
  assert.ok(AUDIO_DIRECTORIES.includes('assets/audio/radio-en'));
  assert.ok(AUDIO_MANIFESTS.includes('data/walk-stories-en.json'));

  const mockRadioEn = {
    schemaVersion: 1,
    contentScope: 'expressive-stories-and-chronicles-only',
    lang: 'en',
    routes: [{
      routeId: 'wuyi-old-street',
      title: 'Wuyi Old Street Walk',
      poiIds: ['cs-a-2025-0022'],
      episodes: [{
        key: 'radio-en:wuyi-old-street:ep01',
        title: 'Morning Shoes',
        summary: 'A short walk through morning light.',
        clips: [{
          speaker: 'Lin Xi',
          voice: 'marin',
          text: 'Morning light falls across the square.',
          audioPath: 'assets/audio/radio-en/wuyi-old-street/ep01-01.ogg',
        }],
      }],
    }],
  };
  assert.equal(validWalkStoriesEn(mockRadioEn), true);
  assert.equal(validWalkStoriesEn({ ...mockRadioEn, lang: 'zh-CN' }), false);

  const mockNarrEn = {
    schemaVersion: 1,
    contentScope: 'expressive-narrative-only',
    lang: 'en',
    byId: {
      'cs-a-2025-0022': {
        id: 'cs-a-2025-0022',
        englishName: 'Tianxin Pavilion',
        tagline: 'Old eaves above the southern wall.',
        culturalIntro: 'A quiet timber pavilion watching over old southern Changsha.',
        detail: 'Walk slowly beside the wall.',
      },
    },
  };
  assert.equal(validPoiNarrativesEn(mockNarrEn), true);
  assert.equal(validPoiNarrativesEn({ ...mockNarrEn, lang: 'zh-CN' }), false);
});

import fs from 'node:fs';
import { readFile } from 'node:fs/promises';

test('包 G：真实落盘 walk-stories-en.json (108集/432段) 与 poi-narratives-en.json (503条) 全链通过', async () => {
  const radioEn = JSON.parse(await readFile(path.join(ROOT, 'data/walk-stories-en.json'), 'utf8'));
  assert.equal(validWalkStoriesEn(radioEn), true);
  assert.equal(radioEn.routes.length, 12);
  let episodes = 0;
  let clips = 0;
  for (const r of radioEn.routes) {
    for (const ep of r.episodes) {
      episodes += 1;
      for (const clip of ep.clips) {
        assert.equal(fs.existsSync(path.join(ROOT, ...clip.audioPath.split('/'))), true, `缺少英文电台音频：${clip.audioPath}`);
        clips += 1;
      }
    }
  }
  assert.equal(episodes, 108);
  assert.equal(clips, 432);

  const narrEn = JSON.parse(await readFile(path.join(ROOT, 'data/poi-narratives-en.json'), 'utf8'));
  assert.equal(validPoiNarrativesEn(narrEn), true);
  assert.equal(Object.keys(narrEn.byId).length, 503);
});
