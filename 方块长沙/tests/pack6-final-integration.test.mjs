import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PACK6_PORTRAIT_ROLES,
  pickAlbumCaption,
  resolveNpcPortrait,
  resolvePoiChronicle,
  resolveRouteBanner,
  validNpcDialoguesV2,
  validPack6Art,
  validPoiChronicles,
  validWalkStories,
} from '../src/city-stories.mjs';
import {
  OPUS_UNSUPPORTED_MESSAGE,
  createCityAudio,
} from '../src/city-audio.mjs';
import {
  createDialoguePicker,
  resolveDialogueZoneV2,
} from '../src/npc-dialogue.mjs';
import { SCENIC_DATA } from '../src/scenic-routes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function loadJson(relPath) {
  return JSON.parse(await readFile(path.join(ROOT, relPath), 'utf8'));
}

test('真实落盘的 4 份 manifest 全部通过对应 validator 且规模与清册一致', async () => {
  const [pack6Art, npcV2, walkStories, poiChronicles] = await Promise.all([
    loadJson('data/pack6-art.json'),
    loadJson('data/npc-dialogues-v2.json'),
    loadJson('data/walk-stories.json'),
    loadJson('data/poi-chronicles.json'),
  ]);

  assert.equal(validPack6Art(pack6Art), true);
  assert.equal(pack6Art.welcomeCover.path, 'assets/ui/welcome-cover.webp');
  assert.equal(pack6Art.banners.length, 6);
  assert.equal(Object.keys(pack6Art.portraitsByRole).length, 7);
  assert.equal(Object.values(pack6Art.portraitsByRole).flat().length, 14);

  assert.equal(validNpcDialoguesV2(npcV2), true);
  assert.equal(Object.keys(npcV2.byBucket).length, 165);
  assert.equal(npcV2.counts.readyDialogues, 660);
  assert.equal(npcV2.counts.readyAudio, 2640);

  assert.equal(validWalkStories(walkStories), true);
  assert.equal(walkStories.routes.length, 12);
  assert.equal(walkStories.counts.readyEpisodesTotal, 108);
  assert.equal(walkStories.counts.readyClipsTotal, 432);

  assert.equal(validPoiChronicles(poiChronicles), true);
  assert.equal(Object.keys(poiChronicles.byId).length, 503);
  assert.equal(Object.keys(poiChronicles.stopsById).length, 46);
  assert.equal(Object.keys(poiChronicles.lookoutsById).length, 2);
  assert.equal(poiChronicles.counts.readyTotal, 551);

  // 负向用例校验
  assert.equal(validPack6Art(null), false);
  assert.equal(validPack6Art({ ...pack6Art, schemaVersion: 2 }), false);
  assert.equal(validPack6Art({ ...pack6Art, banners: [] }), false);
  assert.equal(validNpcDialoguesV2({ ...npcV2, schemaVersion: 1 }), false);
  assert.equal(validNpcDialoguesV2({ ...npcV2, byBucket: {} }), false);
  assert.equal(validWalkStories({ ...walkStories, routes: [] }), false);
  assert.equal(validWalkStories({ ...walkStories, contentScope: 'wrong' }), false);
  assert.equal(validPoiChronicles({ ...poiChronicles, byId: [], stopsById: {}, lookoutsById: {} }), false);
});

test('resolveNpcPortrait 与 resolveRouteBanner 稳定解析全部角色立绘与景区横幅，并在缺失时优雅降级', async () => {
  const pack6Art = await loadJson('data/pack6-art.json');

  for (const role of PACK6_PORTRAIT_ROLES) {
    const p0 = resolveNpcPortrait(pack6Art, role, 0);
    const p1 = resolveNpcPortrait(pack6Art, role, 1);
    const p0Again = resolveNpcPortrait(pack6Art, role, 0);
    assert.ok(p0 && p1, `角色 ${role} 应有 v1/v2 立绘`);
    assert.equal(p0.variant, 'v1');
    assert.equal(p1.variant, 'v2');
    assert.deepEqual(p0, p0Again);
    assert.match(p0.path, /^assets\/ui\/portraits\/[^/]+\.webp$/);
    assert.match(p1.path, /^assets\/ui\/portraits\/[^/]+\.webp$/);
  }

  // 兼容中文名与旧 v1 角色键
  assert.equal(resolveNpcPortrait(pack6Art, '茶饮店员', 0)?.role, 'shop-assistant');
  assert.equal(resolveNpcPortrait(pack6Art, { roleKey: 'student', role: '高校学生' }, 1)?.variant, 'v2');
  assert.equal(resolveNpcPortrait(pack6Art, 'unknown-role', 0), null);
  assert.equal(resolveNpcPortrait(null, 'student', 0), null);

  for (const area of SCENIC_DATA.areas) {
    const banner = resolveRouteBanner(pack6Art, area.id);
    assert.ok(banner, `缺少景区横幅：${area.id}`);
    assert.equal(banner.path, `assets/ui/banners/${area.id}.webp`);
  }
  // 也支持按景区主 POI ID 查找
  assert.equal(resolveRouteBanner(pack6Art, 'cs-prd-04272c9c79')?.routeId, 'orange-isle');
  assert.equal(resolveRouteBanner(pack6Art, 'non-existent'), null);
  assert.equal(resolveRouteBanner(null, 'orange-isle'), null);
});

test('resolvePoiChronicle 与 pickAlbumCaption 支持三时段切换、子站/观景点与动态题跋', async () => {
  const chronicles = await loadJson('data/poi-chronicles.json');
  const poiId = 'cs-a-2025-0022'; // 长沙天心阁

  const day = resolvePoiChronicle(chronicles, poiId, 'day');
  const sunset = resolvePoiChronicle(chronicles, poiId, 'sunset');
  const night = resolvePoiChronicle(chronicles, poiId, 'night');

  assert.ok(day && sunset && night);
  assert.equal(day.timeLabel, '晴日');
  assert.equal(sunset.timeLabel, '黄昏');
  assert.equal(night.timeLabel, '夜色');
  assert.equal(day.vignette, day.dayVignette);
  assert.equal(sunset.vignette, sunset.sunsetVignette);
  assert.equal(night.vignette, night.nightVignette);
  assert.notEqual(day.vignette, sunset.vignette);
  assert.notEqual(sunset.vignette, night.vignette);
  assert.ok(day.deepEssay.length > 50);

  // 子站与观景点同样可解析
  assert.equal(resolvePoiChronicle(chronicles, 'yuelu-mountain:south', 'sunset')?.sourceKind, 'scenic-stop');
  assert.equal(resolvePoiChronicle(chronicles, 'photo:heiwado', 'night')?.sourceKind, 'photo-lookout');
  assert.equal(resolvePoiChronicle(chronicles, 'missing-poi', 'day'), null);
  assert.equal(resolvePoiChronicle(null, poiId, 'day'), null);

  // 相册动态题跋按时段与初访选取
  assert.equal(pickAlbumCaption(chronicles, poiId, { timeMode: 'day', firstVisit: true }), day.albumCaptions.firstVisit);
  assert.equal(pickAlbumCaption(chronicles, poiId, { timeMode: 'sunset', firstVisit: false }), day.albumCaptions.goldenHour);
  assert.equal(pickAlbumCaption(chronicles, poiId, { timeMode: 'night', firstVisit: true }), day.albumCaptions.nightShot);
  assert.equal(pickAlbumCaption(null, poiId, { timeMode: 'day', firstVisit: true }), null);
});

test('npc-dialogue 兼容加载 v2 165 桶四轮有声对白，并在 v2 缺失时回退旧版 v1', async () => {
  const [npcV2, npcV1] = await Promise.all([
    loadJson('data/npc-dialogues-v2.json'),
    loadJson('data/npc-dialogues.json'),
  ]);

  const pickerV2 = createDialoguePicker(npcV2, npcV1);
  const picked = pickerV2.pick({ zoneId: 'wuyi', role: 'local-elder', time: 'day' });
  assert.ok(picked);
  assert.equal(picked.version, 2);
  assert.ok(picked.greeting.length > 0);
  assert.ok(picked.followUp.length > 0);
  assert.ok(picked.storyTurn.length > 0);
  assert.ok(picked.photoLine.length > 0);
  assert.match(picked.greetingAudioPath, /^assets\/audio\/npc\/wuyi__local-elder__day\/\d+-greeting\.ogg$/);
  assert.equal(picked.audioPath, picked.greetingAudioPath);

  // 即使请求被排除的组合（如夜间的 morning-elder），也能平滑降级到同片区夜间可用角色
  const degraded = pickerV2.pick({ zoneId: 'wuyi', role: 'morning-elder', time: 'night' });
  assert.ok(degraded);
  assert.equal(degraded.version, 2);
  assert.equal(degraded.time, 'night');

  // v2 缺失时自动回退 v1
  const pickerFallback = createDialoguePicker(null, npcV1);
  const v1Pick = pickerFallback.pick({ zoneId: 'wuyi', role: '摄影爱好者', time: 'day' });
  assert.ok(v1Pick);
  assert.equal(v1Pick.version, 1);
  assert.ok(v1Pick.greeting.length > 0);

  // v2 专用片区识别
  const martyrsPois = new Map([
    ['m1', { id: 'm1', name: '湖南烈士公园', category: '公园', world: { x: 100, y: 0, z: 200 } }],
  ]);
  assert.equal(resolveDialogueZoneV2({ x: 110, z: 210 }, martyrsPois), 'martyrs-park');
});

function fakeContext() {
  const ctx = { sampleRate: 100, currentTime: 0, state: 'suspended', destination: {} };
  const param = () => ({ value: 0, setTargetAtTime(v) { this.value = v; }, setValueAtTime(v) { this.value = v; }, cancelScheduledValues() {} });
  const node = () => ({ connect() { return this; }, disconnect() {} });
  ctx.createGain = () => ({ ...node(), gain: param() });
  ctx.createBiquadFilter = () => ({ ...node(), frequency: param(), Q: param() });
  ctx.createBufferSource = () => ({ ...node(), start() {}, stop() {} });
  ctx.createBuffer = (channels, length) => ({
    length,
    numberOfChannels: channels,
    getChannelData: () => new Float32Array(length),
  });
  ctx.resume = async () => { ctx.state = 'running'; };
  ctx.suspend = async () => { ctx.state = 'suspended'; };
  ctx.close = async () => { ctx.state = 'closed'; };
  return ctx;
}

class FakeAudio {
  constructor(canPlayOgg = 'probably') {
    this.canPlayOgg = canPlayOgg;
    this.listeners = new Map();
    this.paused = true;
    this.playCalls = 0;
    this.pauseCalls = 0;
    this.volume = 1;
    this.src = '';
  }
  canPlayType(type) { return type.includes('ogg') ? this.canPlayOgg : 'probably'; }
  addEventListener(name, listener) {
    const set = this.listeners.get(name) ?? new Set();
    set.add(listener);
    this.listeners.set(name, set);
  }
  emit(name) { for (const fn of this.listeners.get(name) ?? []) fn(); }
  play() { this.playCalls += 1; this.paused = false; this.emit('playing'); return Promise.resolve(); }
  pause() { this.pauseCalls += 1; this.paused = true; }
}

test('playVoiceClip 支持 Opus 检测、自动打断前一条短人声且不干扰背景底噪', async () => {
  const made = [];
  const audio = createCityAudio({
    contextFactory: () => fakeContext(),
    audioFactory: () => { const el = new FakeAudio('probably'); made.push(el); return el; },
  });
  await audio.setActive(true);
  await audio.setEnabled(true);
  assert.equal(audio.evidence().graph.duck, 1);

  const ok1 = await audio.playVoiceClip('assets/audio/npc/wuyi__local-elder__day/01-greeting.ogg');
  assert.equal(ok1, true);
  assert.equal(made.length, 1);
  assert.equal(made[0].src, '/assets/audio/npc/wuyi__local-elder__day/01-greeting.ogg');
  assert.equal(audio.voiceState().status, 'playing');
  // 不干扰背景底噪（duck 保持 1）
  assert.equal(audio.evidence().graph.duck, 1);

  // 第二条自动打断前一条短人声
  const ok2 = await audio.playVoiceClip('assets/audio/npc/wuyi__local-elder__day/01-photoLine.ogg');
  assert.equal(ok2, true);
  assert.equal(made.length, 2);
  assert.equal(made[0].paused, true);
  assert.equal(made[1].paused, false);
  made[1].emit('ended');
  assert.equal(audio.voiceState().status, 'idle');
  await audio.dispose();

  // 不支持 Opus 时优雅降级，不抛异常
  let unsupportedNotice = null;
  const legacyMade = [];
  const legacyAudio = createCityAudio({
    audioFactory: () => { const el = new FakeAudio(''); legacyMade.push(el); return el; },
  });
  const okLegacy = await legacyAudio.playVoiceClip('assets/audio/npc/wuyi__local-elder__day/01-greeting.ogg', {
    onUnsupported: (msg) => { unsupportedNotice = msg; },
  });
  assert.equal(okLegacy, false);
  assert.equal(legacyMade[0].playCalls, 0);
  assert.equal(unsupportedNotice, OPUS_UNSUPPORTED_MESSAGE);
  assert.equal(legacyAudio.voiceState().status, 'unsupported');
  await legacyAudio.dispose();
});

test('playRadioEpisode 按 clips 顺序连播、支持切集与停止，不支持 Opus 时优雅降级', async () => {
  const walkStories = await loadJson('data/walk-stories.json');
  const ep1 = { ...walkStories.routes[0].episodes[0], routeId: walkStories.routes[0].routeId };
  const ep2 = { ...walkStories.routes[0].episodes[1], routeId: walkStories.routes[0].routeId };

  const made = [];
  const history = [];
  const audio = createCityAudio({
    contextFactory: () => fakeContext(),
    audioFactory: () => { const el = new FakeAudio('probably'); made.push(el); return el; },
  });
  await audio.setActive(true);
  await audio.setEnabled(true);

  const started = await audio.playRadioEpisode(ep1, {
    onStateChange: (state) => history.push(`${state.status}:${state.clipIndex}:${state.speaker}`),
  });
  assert.equal(started, true);
  assert.equal(ep1.clips.length, 4);
  assert.equal(made.length, 1);
  assert.equal(made[0].src, '/' + ep1.clips[0].audioPath);
  assert.equal(audio.radioState().clipIndex, 0);
  assert.equal(audio.evidence().graph.duck, 0.28);

  // 逐段触发 ended，自动连播全部 4 段直到 idle
  for (let i = 0; i < 4; i += 1) {
    assert.equal(audio.radioState().clipIndex, i);
    assert.equal(audio.radioState().speaker, ep1.clips[i].speaker);
    made[i].emit('ended');
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.equal(made.length, 4);
  assert.equal(audio.radioState().status, 'idle');
  assert.equal(audio.evidence().graph.duck, 1);
  assert.ok(history.some((item) => item.startsWith('playing:3:')));

  // 切集自动停止旧集并切换到新集，停止后归零
  await audio.playRadioEpisode(ep1);
  const oldElement = made[made.length - 1];
  await audio.playRadioEpisode(ep2);
  assert.equal(oldElement.paused, true);
  assert.equal(audio.radioState().key, ep2.key);
  audio.stopRadio();
  assert.equal(audio.radioState().status, 'idle');
  await audio.dispose();

  // 不支持 Opus 时优雅降级为 unsupported 并展开全集文稿
  const notices = [];
  const legacyAudio = createCityAudio({
    audioFactory: () => new FakeAudio(''),
    onGuideUnsupported: (msg) => notices.push(msg),
  });
  const okUnsupported = await legacyAudio.playRadioEpisode(ep1);
  assert.equal(okUnsupported, false);
  assert.equal(legacyAudio.radioState().status, 'unsupported');
  assert.ok(legacyAudio.radioState().transcript.includes(ep1.clips[0].text));
  assert.equal(notices[0], OPUS_UNSUPPORTED_MESSAGE);
  await legacyAudio.dispose();
});

test('build.mjs 完整校验 4 份新 manifest 及其引用的美术和音频资产', async () => {
  const build = await readFile(path.join(ROOT, 'scripts/build.mjs'), 'utf8');
  assert.match(build, /readOptionalPack2\('pack6-art\.json'\)/);
  assert.match(build, /readOptionalPack2\('npc-dialogues-v2\.json'\)/);
  assert.match(build, /readOptionalPack2\('walk-stories\.json'\)/);
  assert.match(build, /readOptionalPack2\('poi-chronicles\.json'\)/);
  assert.match(build, /validPack6Art/);
  assert.match(build, /validNpcDialoguesV2/);
  assert.match(build, /validWalkStories/);
  assert.match(build, /validPoiChronicles/);
});
